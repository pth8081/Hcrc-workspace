// jobs/dsmartRetryStoreFanOutQueue.js — hàng đợi TỰ ĐỘNG THỬ LẠI fan-out xuống TỪNG siêu thị đã lỗi lúc
// Áp Giá Mới/Sửa/Xoá (tay hoặc tự động) — theo yêu cầu người dùng (12/2026): "trong quá trình mà xử lý
// xóa thì hoặc là áp giá ấy, thì có thể lỗi do mạng ấy, thì có bao giờ là bạn sẽ xử lý khi nó có kết nối
// trở lại". Chạy định kỳ (10 phút/lần — cùng nhịp 2 job tự động Áp Giá/Xoá Giá) — với MỖI dòng trong hàng
// đợi (dbo.DsmartStoreFanOutRetryQueue, xem lib/dsmartStoreFanOutRetryStore.js), thử lại ĐÚNG thao tác
// đó trên ĐÚNG siêu thị đó (lib/dsmartSqlClient.js::retryStoreFanOut()):
//   - Thành công -> xoá khỏi hàng đợi, gộp vào email thông báo "đồng bộ bổ sung thành công" (xem lib/
//     dsmartPriceNotify.js::notifyDsmartPriceRetryBatch(), 1 email DUY NHẤT/lượt chạy, không phải
//     1 email/siêu thị, tránh bão email nếu nhiều siêu thị cùng kết nối lại 1 lúc).
//   - Siêu thị đã bị XOÁ/TẮT trong lúc chờ -> dọn luôn dòng hàng đợi (không còn gì để thử lại).
//   - Vẫn lỗi (còn mất kết nối) -> GIỮ NGUYÊN trong hàng đợi, ghi lại lỗi gần nhất, tự thử lại ở lượt kế
//     tiếp — KHÔNG giới hạn số lần thử (giống cách 2 job tự động Áp Giá/Xoá Giá đang tự thử lại).
//
// KIỂM TRA LẠI ĐỦ ĐIỀU KIỆN TRƯỚC KHI THỬ LẠI (12/2026, người dùng nhắc lại sau khi nghe thiết kế ban
// đầu: "Bạn cần kiểm tra lại trước khi xóa đủ điều kiện... mã hàng, mã nhà cung cấp đúng thì mới xóa,
// cũng như là update giá mới mất mạng vậy") — dữ liệu ghi vào hàng đợi là 1 ẢNH CHỤP tại thời điểm lỗi,
// có thể đã LỖI THỜI nếu người dùng tiếp tục thao tác (Sửa/Xoá/Thêm lại) cho ĐÚNG cặp đó trước khi job
// này kịp chạy. revalidateQueueItem() đọc lại mirror MỚI NHẤT ngay trước khi thử:
//   - APPLY: entry tham chiếu (entryId) phải còn ACTIVE — nếu đã bị xoá/thay thế, BỎ (không ghi đè dữ
//     liệu cũ); nếu còn ACTIVE, LUÔN dùng giá/ngày MỚI NHẤT của entry (không dùng ảnh chụp cũ) — tự bắt
//     kịp nếu entry bị Sửa nhiều lần liên tiếp trong lúc siêu thị còn mất mạng.
//   - DELETE: nếu ĐÃ CÓ 1 dòng khác đang ACTIVE cho ĐÚNG cặp Mã Khách B2B/Mã Sản Phẩm này (người dùng
//     "Thêm Giá Mới"/"Dùng Lại" tạo lại dòng SAU KHI lượt xoá bị lỗi mạng) -> BỎ lượt xoá lỗi thời này,
//     tránh xoá NHẦM dòng giá MỚI hợp lệ khỏi siêu thị.
// Không đọc được mirror để kiểm tra lại (lỗi CSDL app) -> DỪNG CẢ LƯỢT CHẠY (an toàn hơn là thử mù theo
// ảnh chụp cũ có thể đã sai), tự thử lại ở lượt kế tiếp.
// AN TOÀN: lỗi xử lý 1 dòng KHÔNG làm hỏng các dòng khác trong cùng lượt chạy.
const { retryStoreFanOut } = require('../lib/dsmartSqlClient');
const { withLockedRecordForCollection, createForCollection } = require('../lib/recordStore');
const { getEntry, findPairEntries } = require('../lib/dsmartPriceEntryStore');
const retryQueueStore = require('../lib/dsmartStoreFanOutRetryStore');
const { notifyDsmartPriceRetryBatch } = require('../lib/dsmartPriceNotify');
const { insertSystemLog } = require('../lib/systemLogStore');

// markEntryStoreFixedByRetry()/recordDsmartPriceRetrySuccessLog() (12/2026, theo yêu cầu người dùng: khi
// hàng đợi tự thử lại THÀNH CÔNG sau này, "Báo Cáo"/"Lịch Sử Thao Tác" + dữ liệu riêng của dòng giá (dùng
// ở "2. Quản Lý Giá Đã Hết Hạn") đang KHÔNG hề được cập nhật lại — trước đây CHỈ gửi email, số liệu cũ
// (VD "31/34 siêu thị") bị "đóng băng" mãi mãi dù thực tế đã lên đủ. Đã hỏi lại người dùng: GIỮ NGUYÊN số
// liệu lịch sử CŨ (đúng sự thật tại thời điểm đó), chỉ THÊM 1 dòng MỚI ghi nhận đợt đồng bộ bổ sung —
// KHÔNG sửa đè lịch sử cũ (đúng tinh thần "lịch sử là nhật ký" đã áp dụng xuyên suốt hệ thống).

// markEntryStoreFixedByRetry(): cập nhật storeResults ở history MỚI NHẤT của ĐÚNG entry đã lỗi, đánh dấu
// ĐÚNG siêu thị này giờ đã ok — phục vụ "2. Quản Lý Giá Đã Hết Hạn" hiện đúng trạng thái đồng bộ hiện tại
// của TỪNG dòng giá (không phải để quyết định job Tự Động Xoá xoá ở đâu — job đó LUÔN thử đủ
// targetStoreIds đã cấu hình, không đọc storeResults cũ, nên không có rủi ro mất đồng bộ nếu bước này lỡ
// thất bại). Lỗi (entry đã bị dọn/không còn history hợp lệ) KHÔNG được chặn các dòng khác trong cùng lượt
// chạy — dữ liệu CSPRICE thật đã ghi đúng rồi, bước này CHỈ ảnh hưởng hiển thị.
// historyIdx: lần thao tác đang chờ đồng bộ lúc job đọc dữ liệu. Ghi dấu có thể muộn, không được ghi nhầm vào lần
// sửa giá mới phát sinh trong lúc chờ.
async function markEntryStoreFixedByRetry(entryId, storeId, storeCode, storeName, historyIdx) {
  if (entryId == null) return true;
  try {
    await withLockedRecordForCollection('dsmartWholesalePriceEntries', entryId, (entry) => {
      if (!entry || !Array.isArray(entry.history) || !entry.history.length) return entry;
      const lastIdx = historyIdx >= 0 ? historyIdx : entry.history.length - 1;
      const last = entry.history[lastIdx];
      if (!last || !Array.isArray(last.storeResults)) return entry;
      let changed = false;
      const storeResults = last.storeResults.map((sr) => {
        if (sr.storeId !== storeId || sr.ok) return sr;
        changed = true;
        return { storeId: sr.storeId, storeCode: storeCode || sr.storeCode, storeName: storeName || sr.storeName, ok: true, fixedByAutoRetryAt: new Date().toISOString() };
      });
      if (!changed) return entry;
      const history = entry.history.slice();
      history[lastIdx] = { ...last, storeResults };
      return { ...entry, history };
    });
    return true;
  } catch (err) {
    // CSDL phản hồi chậm/bận: trả false để cuối lượt chạy ghi lại, không mất dấu "đã đồng bộ".
    if (['ETIMEOUT', 'EREQUEST'].includes(err.code) && (err.code === 'ETIMEOUT' || [1205, 1222].includes(err.number))) return false;
    console.error(`⚠️ jobs/dsmartRetryStoreFanOutQueue: không cập nhật được history của entry ${entryId} sau khi retry thành công (có thể đã bị dọn) —`, err.message);
    return true;
  }
}

const MARK_RETRY_DELAYS_MS = [5000, 15000, 30000];
async function retryPendingMarks(pending) {
  for (const delay of MARK_RETRY_DELAYS_MS) {
    if (!pending.length) return;
    await new Promise((resolve) => setTimeout(resolve, delay));
    const still = [];
    // Gặp timeout thì dừng ngay vòng này, chờ lượt sau (tránh nối đuôi nhiều lần chờ 15 giây).
    for (const args of pending) if (still.length || !(await markEntryStoreFixedByRetry(...args))) still.push(args);
    pending = still;
  }
  pending.forEach(([entryId, , storeCode]) => console.error(`⚠️ jobs/dsmartRetryStoreFanOutQueue: CSDL phản hồi chậm, chưa ghi được dấu đã đồng bộ của entry ${entryId} (siêu thị ${storeCode}) sau ${MARK_RETRY_DELAYS_MS.length + 1} lần thử. Giá ở siêu thị đã đúng.`));
}

// recordDsmartPriceRetrySuccessLog(): thêm 1 dòng MỚI vào dbo.DsmartPriceApplyLogs (CÙNG collection đã
// dùng cho "📊 Báo Cáo Cài Đặt Giá"/"3. Lịch Sử Thao Tác", xem recordDsmartPriceApplyLog(),
// routes/dsmartWholesalePrice.js) — sourceAction='AUTO_RETRY' để client tự phân biệt, hiện đúng nhãn
// riêng (xem dsmartPriceReportSourceLabel(), module-itsupport-dsmartprice-report.js). storeTotalCount/
// storeDoneCount = số SIÊU THỊ PHÂN BIỆT vừa được đồng bộ bổ sung thành công (luôn bằng nhau vì dòng này
// CHỈ ghi nhận các lượt ĐÃ THÀNH CÔNG — lượt vẫn lỗi tiếp tục nằm trong hàng đợi, không có gì để báo cáo
// thêm cho tới khi chính nó cũng thành công).
async function recordDsmartPriceRetrySuccessLog(succeededItems) {
  try {
    const distinctStoreIds = new Set(succeededItems.map((it) => it.storeId));
    await createForCollection('dsmartPriceApplyLogs', () => ({
      id: Date.now() + Math.floor(Math.random() * 1000),
      actor: 'SYSTEM', actorName: 'Hệ thống (tự động)',
      at: new Date().toISOString(),
      totalRows: succeededItems.length, successCount: succeededItems.length, failCount: 0,
      overwriteCount: 0, scheduledCount: 0,
      sourceFileName: null, sourceAction: 'AUTO_RETRY', applyBatchId: null,
      interrupted: false,
      storeTotalCount: distinctStoreIds.size, storeDoneCount: distinctStoreIds.size,
      failedRows: [],
      retryItems: succeededItems.map((it) => ({ action: it.action, storeCode: it.storeCode, storeName: it.storeName, custId: it.custId, skuId: it.skuId }))
    }));
  } catch (err) {
    console.error('Ghi báo cáo đợt tự động đồng bộ bổ sung lỗi:', err.message);
  }
}

function revalidateQueueItem(item, entries) {
  if (item.action === 'APPLY') {
    const entry = item.entryId != null ? entries.find(e => e.id === item.entryId) : null;
    if (!entry || entry.status !== 'ACTIVE') {
      return { proceed: false, reason: 'entry tham chiếu không còn ACTIVE (đã bị xoá/thay thế từ lúc lỗi mạng)' };
    }
    return { proceed: true, payload: { custId: entry.custId, skuId: entry.skuId, price: entry.price, frDate: entry.frDate, toDate: entry.toDate } };
  }
  if (item.action === 'DELETE') {
    const hasNewerActive = entries.some(e => e.custId === item.custId && e.skuId === item.skuId && e.status === 'ACTIVE');
    if (hasNewerActive) {
      return { proceed: false, reason: 'đã có dòng giá MỚI đang ACTIVE cho đúng cặp Mã Khách B2B/Mã Sản Phẩm này — bỏ lượt xoá đã lỗi thời' };
    }
    return { proceed: true, payload: item.payload };
  }
  return { proceed: true, payload: item.payload };
}

async function runDsmartRetryStoreFanOutQueue() {
  let items;
  try {
    items = await retryQueueStore.listAll();
  } catch (err) {
    console.error('⛔ jobs/dsmartRetryStoreFanOutQueue: không đọc được hàng đợi —', err.message);
    return { skipped: true, reason: 'queue-read-error' };
  }
  if (!items.length) return { skipped: true, reason: 'empty' };

  let succeededCount = 0, failedCount = 0, skippedCount = 0, staleCount = 0;
  const succeededItems = [];
  const pendingMarks = [];
  for (const item of items) {
    // Đọc đúng dòng liên quan, ngay trước khi thử. Không đọc được thì để nguyên trong hàng đợi, lượt sau thử lại.
    let entries;
    try {
      if (item.action === 'APPLY') { const e = item.entryId != null ? await getEntry(item.entryId) : null; entries = e ? [e] : []; }
      else entries = await findPairEntries(item.custId, item.skuId);
    } catch (err) {
      console.error('⛔ jobs/dsmartRetryStoreFanOutQueue: không đọc được mirror để kiểm tra lại trước khi thử —', err.message);
      if (!succeededCount && !failedCount && !staleCount) return { skipped: true, reason: 'entries-read-error' };
      break;
    }
    const { proceed, payload, reason } = revalidateQueueItem(item, entries);
    if (!proceed) {
      // Lượt thử này đã LỖI THỜI (không còn đúng điều kiện nữa) -> dọn khỏi hàng đợi, KHÔNG ghi gì xuống
      // siêu thị — xem chú thích revalidateQueueItem() ở trên.
      await retryQueueStore.removeById(item.id).catch(() => {});
      staleCount++;
      console.log(`ℹ️ jobs/dsmartRetryStoreFanOutQueue: bỏ 1 lượt thử lỗi thời (storeId=${item.storeId}, ${item.action}, CustId=${item.custId}/SkuId=${item.skuId}) — ${reason}`);
      continue;
    }
    try {
      const result = await retryStoreFanOut(item.storeId, item.action, payload);
      if (result.skipped) {
        // Siêu thị đã bị xoá/tắt trong lúc chờ -> dọn luôn, không còn gì để thử lại nữa.
        await retryQueueStore.removeById(item.id);
        skippedCount++;
        continue;
      }
      await retryQueueStore.removeById(item.id);
      succeededCount++;
      succeededItems.push({ action: item.action, storeCode: result.storeCode, storeName: result.storeName, custId: item.custId, skuId: item.skuId, storeId: item.storeId, entryId: item.entryId });
      const markArgs = [item.entryId, item.storeId, result.storeCode, result.storeName, (entries.find(e => e.id === item.entryId)?.history || []).length - 1];
      if (!(await markEntryStoreFixedByRetry(...markArgs))) pendingMarks.push(markArgs);
    } catch (err) {
      failedCount++;
      try { await retryQueueStore.markTried(item.id, err.message || 'Lỗi không xác định'); } catch (_) { /* phớt lờ lỗi ghi lại trạng thái, không chặn các dòng khác */ }
    }
  }

  if (succeededItems.length) {
    await notifyDsmartPriceRetryBatch({ items: succeededItems }).catch(() => {});
    await recordDsmartPriceRetrySuccessLog(succeededItems);
  }
  await retryPendingMarks(pendingMarks);

  if (succeededCount || failedCount || staleCount) {
    insertSystemLog({
      username: 'SYSTEM', fullName: 'Hệ thống (tự động)', ipAddress: null, module: 'IT_SUPPORT',
      actionType: 'RETRY_DSMART_STORE_FANOUT', targetObject: 'dsmartStoreFanOutRetryQueue',
      description: `Tự động thử lại đồng bộ giá xuống siêu thị: ${succeededCount} thành công, ${failedCount} vẫn lỗi (giữ trong hàng đợi)${skippedCount ? `, ${skippedCount} bỏ qua (siêu thị đã xoá/tắt)` : ''}${staleCount ? `, ${staleCount} bỏ (đã lỗi thời, dữ liệu đã thay đổi)` : ''}`,
      status: failedCount && !succeededCount ? 'WARNING' : 'SUCCESS'
    }).catch(() => {});
  }
  return { skipped: false, succeededCount, failedCount, skippedCount, staleCount, checked: items.length };
}

module.exports = { runDsmartRetryStoreFanOutQueue, MARK_RETRY_DELAYS_MS };
