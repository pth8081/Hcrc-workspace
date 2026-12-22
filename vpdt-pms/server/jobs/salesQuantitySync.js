// jobs/salesQuantitySync.js — Đồng bộ nền "Số Lượng Bán HÔM NAY" (API BRGMART, tài liệu 12/2026) cho
// "Kiểm Soát Hàng Hóa" (Vận Hành) — "📷 Ghi Nhận"/"📅 Hạn Sử Dụng"/"🔔 Ngưỡng Tồn" đọc snapshot này qua
// routes/shelfStock.js (GET /sales-quantity). Mirror ĐÚNG khuôn jobs/inventorySync.js (xem chú thích đầy
// đủ ở file đó) — KHÁC Ở 2 ĐIỂM:
//   1. TÁI DÙNG NGUYÊN resolveInventoryApiCreds() (cùng Base URL/API Key đã cấu hình cho Tồn Kho — tài
//      liệu đối tác xác nhận CÙNG 1 cổng `api.brgmart.vn/api/v1/reports/...`, chỉ khác đường dẫn báo cáo)
//      — KHÔNG có màn cấu hình/admin riêng cho Số Lượng Bán, cũng KHÔNG ghi trạng thái đồng bộ vào
//      AppData riêng (đơn giản hoá — tính năng phụ trợ, không cần màn "Cấu Hình" + nút "Đồng Bộ Ngay"
//      riêng như Tồn Kho).
//   2. Chu kỳ đồng bộ CỐ ĐỊNH 30 phút (KHÔNG cho admin tự cấu hình qua UI như Tồn Kho) — dùng 1 khoá
//      AppData riêng "salesQuantitySyncState" (chỉ {lastSyncAt}) qua withLockedAppDataValue() để "giành
//      chỗ" chống nhiều tiến trình PM2 cluster/nhiều request cùng gọi đối tác 1 lúc, mirror ĐÚNG cơ chế
//      race-safe của syncSystemInventory() — KHÔNG cần robust hơn vì đây chỉ là optimization tần suất
//      gọi, không phải dữ liệu join-critical.
const { fetchSalesQuantityReport, SalesQuantityApiAuthError, SALES_QTY_FIELDS } = require('../lib/salesQuantityApiClient');
const { replaceSalesQuantitySnapshot, getSalesQuantitySnapshotStats } = require('../lib/salesQuantitySnapshotStore');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { assertSafeExternalUrl } = require('../lib/ssrfGuard');
// TÁI DÙNG resolveInventoryApiCreds() — xem chú thích đầu file. Require TRỄ bên trong hàm sẽ không cần
// thiết ở đây (không có vòng lặp require giữa 2 file jobs/*.js) nên require thẳng ở top như các import
// khác.
const { resolveInventoryApiCreds } = require('./inventorySync');

const SYNC_INTERVAL_MS = 30 * 60 * 1000; // 30 phút: đối tác khuyến nghị không gọi dày hơn (tài liệu 1.1, mục 8).

let lastSyncAttemptAt = null;
let lastSyncSuccessAt = null;
let lastSyncError = null;

function localDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// normalizeNgay(value, fallback) — LỖI THẬT phát hiện ngay sau khi BRGMART cấp quyền thật (12/2026, xem
// Nhật Ký Lỗi Hệ Thống): cột `Ngay NVARCHAR(10)` (sql/schema.sql) chỉ chứa đúng "YYYY-MM-DD" (10 ký tự),
// nhưng field `row.ngay` đối tác trả về THỰC TẾ dài hơn 10 ký tự (VD kèm giờ, timezone) — truyền thẳng
// chuỗi DÀI HƠN khai báo `sql.NVarChar(10)` không bị SQL Server báo lỗi "truncate" thân thiện như bình
// thường, mà làm HỎNG LUÔN gói tin TDS (driver `mssql` tính sẵn độ dài byte theo ĐÚNG 10 ký tự khai báo,
// dữ liệu thật dài hơn làm lệch metadata) -> toàn bộ lượt ghi bị lỗi "Data type 0xE7 has an invalid data
// length", KHÔNG ghi được dòng nào, UI mãi hiện "—". Luôn chuẩn hoá về ĐÚNG 10 ký tự "YYYY-MM-DD" (hoặc
// fallback) trước khi đưa vào SQL — field này chỉ dùng để phát hiện dữ liệu "hôm qua" còn sót lại, không
// cần giữ nguyên định dạng gốc của đối tác.
function normalizeNgay(value, fallback) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return fallback;
}

async function shouldSyncNow(force) {
  if (force) return true;
  let should = false;
  try {
    // "Mồi" key lần đầu nếu CHƯA TỪNG tồn tại trong dbo.AppData (12/2026, LỖI THẬT phát hiện qua Nhật
    // Ký Lỗi Hệ Thống production — xảy ra LIÊN TỤC mỗi 5 phút, vô thời hạn): withLockedAppDataValue()
    // ĐÒI HỎI dòng đã CÓ SẴN (throw "Key không tồn tại" nếu chưa, xem lib/appData.js), KHÔNG tự tạo mới
    // — khác hẳn 'inventoryApiConfig' của Tồn Kho (jobs/inventorySync.js) vốn LUÔN đã được admin tạo sẵn
    // qua form Cấu Hình API TRƯỚC KHI job chạy tới. 'salesQuantitySyncState' là key NỘI BỘ của CHÍNH job
    // này — không có màn cấu hình nào seed nó trước, nên withLockedAppDataValue() thất bại VĨNH VIỄN
    // mỗi lần gọi kể từ khi tính năng ra đời. Hệ quả kép: (1) log lỗi rác liên tục, (2) chu kỳ 20 phút
    // KHÔNG BAO GIỜ có hiệu lực thật — luôn rơi vào should=true của catch bên dưới, gọi đối tác mỗi 5
    // phút/lần (đúng tick server.js) thay vì đúng 20 phút như thiết kế.
    // DÙNG setAppDataValueIfMissing() (INSERT-ONLY, KHÔNG phải setAppDataValue() upsert đầy đủ) — agent
    // review độc lập phát hiện: dùng upsert ở đây có thể để 1 tiến trình PM2 "mồi" CHẬM HƠN GHI ĐÈ mất
    // state tiến trình KIA vừa ghi xong qua withLockedAppDataValue() ngay sau, nếu 2 tiến trình cùng
    // thấy key null gần như đồng thời (route fire-and-forget ở routes/shelfStock.js không gate theo
    // isSchedulerInstance như tick nền server.js, nên CÓ THỂ rơi vào tiến trình PM2 khác). INSERT-ONLY
    // loại bỏ hẳn rủi ro này — tiến trình đến sau không còn cách nào ghi đè tiến trình đến trước.
    if ((await getAppDataValue('salesQuantitySyncState')) === null) {
      await setAppDataValueIfMissing('salesQuantitySyncState', {});
    }
    await withLockedAppDataValue('salesQuantitySyncState', (cur) => {
      const state = cur || {};
      const elapsedMs = state.lastSyncAt ? Date.now() - new Date(state.lastSyncAt).getTime() : Infinity;
      if (elapsedMs < SYNC_INTERVAL_MS) return state; // chưa tới chu kỳ — giữ nguyên, should = false
      should = true;
      return { ...state, lastSyncAt: new Date().toISOString() };
    });
  } catch (err) {
    // Lỗi đọc/khoá CSDL tạm thời — vẫn tiếp tục đồng bộ thay vì chặn hẳn job (cùng tinh thần
    // jobs/inventorySync.js::syncSystemInventory()).
    console.error('⛔ jobs/salesQuantitySync: không khoá được trạng thái chu kỳ, vẫn tiếp tục đồng bộ —', err.message);
    should = true;
  }
  return should;
}

// Ghi kết quả lượt gần nhất (OK/EMPTY/AUTH/ERROR) để màn hình nói được vì sao chưa có số bán. KHÔNG lưu nội dung
// lỗi vì trạng thái này hiện cho người dùng thường; chi tiết nằm ở Nhật Ký Lỗi Hệ Thống.
async function saveLastResult(status) {
  try {
    await withLockedAppDataValue('salesQuantitySyncState', (cur) => ({ ...(cur || {}), lastResult: { status, at: new Date().toISOString() } }));
  } catch (err) {
    console.error('⛔ jobs/salesQuantitySync: không ghi được kết quả đồng bộ —', err.message);
  }
}

// Số bán lưu có phải của hôm nay không: xét theo lúc LẤY về, vì field "ngay" của đối tác có thể lệch múi giờ.
function isFetchedToday(fetchedAt) {
  const d = fetchedAt ? new Date(fetchedAt) : null;
  return !!d && !isNaN(d.getTime()) && localDateStr(d) === localDateStr(new Date());
}

// Câu giải thích cho người dùng khi lượt đồng bộ gần nhất không lấy được số; '' nếu lượt gần nhất ổn.
async function getSalesQuantitySyncNote({ hasData = false } = {}) {
  const last = ((await getAppDataValue('salesQuantitySyncState')) || {}).lastResult;
  // Đang có số hôm nay thì lượt trả rỗng không có gì để báo.
  if (!last || last.status === 'OK' || (hasData && last.status === 'EMPTY')) return '';
  const d = new Date(last.at);
  const at = isNaN(d.getTime()) ? '' : ` lúc ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (last.status === 'EMPTY') return `BRGMART chưa có số bán hôm nay (hỏi${at}).`;
  if (last.status === 'AUTH') return `BRGMART từ chối quyền lấy số bán${at}. Báo quản trị hệ thống.`;
  return `Lần lấy số bán gần nhất${at} bị lỗi, hệ thống sẽ tự thử lại.`;
}

// force=true (gọi từ route khi có người mở tab) bỏ qua kiểm tra chu kỳ. force=false (tick nền server.js)
// tự so chu kỳ 30 phút qua shouldSyncNow().
async function syncTodaySalesQuantity({ force = false } = {}) {
  const creds = await resolveInventoryApiCreds();
  if (!creds) {
    console.warn('⚠️  jobs/salesQuantitySync: chưa cấu hình API đối tác (qua UI Cấu Hình API Tồn Kho lẫn .env) — Số Lượng Bán tạm vô hiệu hoá.');
    return { skipped: true };
  }
  if (!(await shouldSyncNow(force))) {
    return { ok: true, skipped: true, message: 'Chưa tới chu kỳ đồng bộ tiếp theo.' };
  }
  lastSyncAttemptAt = new Date();
  try {
    if (creds.source === 'ui') await assertSafeExternalUrl(creds.baseUrl, { allowPrivateRanges: true });

    const today = localDateStr(new Date());
    const { rows, pagesFetched } = await fetchSalesQuantityReport({
      baseUrl: creds.baseUrl, apiKey: creds.apiKey, dateFrom: today, dateTo: today, pageSize: 1000, fields: SALES_QTY_FIELDS
    });

    // Gộp theo Mã Điểm -> {maHang: soLuongBan} — CỘNG DỒN phòng trường hợp đối tác trả nhiều dòng cho
    // cùng maHang/maDiem/ngay (tài liệu khẳng định 1 dòng/tổ hợp, nhưng cộng dồn phòng thủ vẫn an toàn —
    // cùng tinh thần aggregateSystemInventoryRowsByMaHang(), lib/shelfInventoryAggregate.js).
    const byMaDiem = {};
    for (const row of rows) {
      // .slice(0, 50) phòng thủ cùng lớp với normalizeNgay() ở trên (12/2026, khuyến nghị agent review
      // độc lập sau hotfix cột Ngay) — cột MaDiem (PRIMARY KEY) là NVARCHAR(50), dữ liệu thô từ đối tác
      // về lý thuyết có thể dài hơn khai báo và dính đúng lớp lỗi TDS tương tự.
      const maDiem = row && row.maDiem ? String(row.maDiem).slice(0, 50) : '';
      const maHang = row && row.maHang ? String(row.maHang) : '';
      if (!maDiem || !maHang) continue;
      if (!byMaDiem[maDiem]) byMaDiem[maDiem] = { byMaHang: {}, ngay: normalizeNgay(row.ngay, today) };
      byMaDiem[maDiem].byMaHang[maHang] = (byMaDiem[maDiem].byMaHang[maHang] || 0) + (Number(row.soLuongBan) || 0);
    }
    // Đối tác trả RỖNG cả khi họ gặp sự cố nội bộ (tài liệu mục 4): giữ số đã có, không xoá trắng. skipped để
    // server.js không chạy tự động "Đã bán hết" trên số cũ.
    if (!Object.keys(byMaDiem).length) {
      await saveLastResult('EMPTY');
      lastSyncError = null;
      console.log('ℹ️  jobs/salesQuantitySync: đối tác trả về rỗng — giữ nguyên số đã lưu.');
      return { ok: true, skipped: true, empty: true, rowCount: rows.length, storeCount: 0, pagesFetched };
    }
    // Tải vắt qua nửa đêm: đây là số của NGÀY HÔM QUA, bỏ đi và cho lượt kế tiếp chạy ngay.
    if (localDateStr(new Date()) !== today) {
      await withLockedAppDataValue('salesQuantitySyncState', (cur) => ({ ...(cur || {}), lastSyncAt: null }));
      return { ok: true, skipped: true, message: 'Đã sang ngày mới trong lúc tải — bỏ kết quả của ngày cũ.' };
    }
    const fetchedAt = new Date();
    await replaceSalesQuantitySnapshot(byMaDiem, fetchedAt);
    await saveLastResult('OK');
    lastSyncSuccessAt = fetchedAt;
    lastSyncError = null;
    const storeCount = Object.keys(byMaDiem).length;
    console.log(`✅ jobs/salesQuantitySync: Đồng bộ thành công — ${rows.length} dòng, ${storeCount} siêu thị, ${pagesFetched} trang.`);
    return { ok: true, rowCount: rows.length, storeCount, pagesFetched };
  } catch (err) {
    lastSyncError = err.message;
    await saveLastResult(err instanceof SalesQuantityApiAuthError ? 'AUTH' : 'ERROR');
    if (err instanceof SalesQuantityApiAuthError) {
      console.error('⛔ jobs/salesQuantitySync: lỗi xác thực API (kiểm tra lại BRGMART đã bật quyền gọi báo cáo "san-luong-ban-sku" cho API Key chưa) —', err.message);
    } else {
      console.error('⛔ jobs/salesQuantitySync: lỗi đồng bộ (giữ nguyên cache cũ) —', err.message);
    }
    return { ok: false, error: err.message };
  }
}

async function getSalesQuantitySyncStatus() {
  const stats = await getSalesQuantitySnapshotStats();
  return {
    configured: !!(await resolveInventoryApiCreds()),
    lastSyncAttemptAt, lastSyncSuccessAt, lastSyncError,
    cachedStoreCount: stats.storeCount
  };
}

module.exports = { syncTodaySalesQuantity, getSalesQuantitySyncStatus, getSalesQuantitySyncNote, isFetchedToday };
