// jobs/shelfAutoSoldOut.js — Tự động đánh dấu "Đã bán hết" (quantity=0, Y HỆT nút "✅ Bán Hết" thủ công)
// khi "Số Lượng Còn Lại" ƯỚC TÍNH (theo "Bán Hôm Nay" — Số Lượng Bán BRGMART, 12/2026) chạm 0 — theo yêu
// cầu TRỰC TIẾP của người dùng: "để đảm bảo người ta phải chọn ghi nhận liên tục... nếu mà ghi nhận ấy
// mà đã bán hết ấy, thì cái ghi nhận nó sẽ bằng 0" → chọn phương án "Tự động coi như đã bán hết" (đánh
// đổi RÕ RÀNG đã cảnh báo và người dùng CHẤP NHẬN: ghi dữ liệu thật dựa trên ƯỚC TÍNH — đối tác BRGMART
// có thể trễ dữ liệu, quy tắc phân bổ FEFO-ưu-tiên-hôm-nay (lib/shelfSalesAllocation.js) là GIẢ ĐỊNH
// nghiệp vụ, không phải số liệu lô chính xác tuyệt đối theo từng giao dịch).
//
// CHỈ DÙNG "Bán Hôm Nay" (snapshot dbo.SalesQuantityTodaySnapshots, đồng bộ bởi jobs/salesQuantitySync.js
// — CHẠY NGAY SAU job đó mỗi chu kỳ, xem server.js) — KHÔNG BAO GIỜ dùng "Tổng Bán" (khoảng ngày tuỳ
// người dùng chọn, GET /sales-quantity/report-range) để tự động ghi dữ liệu — đúng thiết kế đã thông báo
// với người dùng, "Tổng Bán" CHỈ là số XEM (Báo Cáo/Đối Chiếu), không gắn với bất kỳ hành động ghi nào.
//
// AN TOÀN DỮ LIỆU LỊCH SỬ (người dùng nhấn mạnh: "tất cả các báo cáo đối chiếu... phải giữ lại nguyên để
// biết... thời hạn của hàng hóa"): dùng lại Y HỆT applyShelfRecordEdit({quantity:0}) ở
// lib/shelfStockEdit.js — cơ chế "✅ Bán Hết" ĐÃ CÓ SẴN, KHÔNG BAO GIỜ xoá dòng, chỉ set quantity=0.
// expiryDate/maHang/maVach/shelfLocationId/creator/creatorName GIỮ NGUYÊN 100% — dòng vẫn hiện đủ ở
// "📊 Báo Cáo" (badge "⚪ Đã bán hết")/"📊 Đối Chiếu"/Xuất Excel, chỉ ẩn khỏi "⏰ Hạn Sử Dụng" MẶC ĐỊNH
// (có ô tick "Hiện cả dòng đã bán hết" để xem lại bất cứ lúc nào — không mất dữ liệu).
//
// v32.93 (người dùng chốt 24/12/2026): trừ cả số bán các ngày trước, từ lúc đếm; và CHỈ đánh dấu khi tồn kho hệ thống của mã
// đó cũng đã hết. Tồn kho còn, hoặc không biết, thì không ghi gì — Báo Cáo hiện "⚠️ Cần đếm lại".
//
// SYSTEM_USER (perms.admin=true) — bypass kiểm tra "item.dept !== user.dept" trong applyShelfRecordEdit()
// (job chạy NỀN, không có req.freshUser thật từ 1 phiên đăng nhập) — object GIẢ nội bộ, KHÔNG lưu/đăng
// nhập được qua bất kỳ route nào, chỉ dùng để TÁI DÙNG đúng logic ghi đã kiểm chứng kỹ (applyShelfRecordEdit)
// thay vì tự viết 1 đường ghi riêng kém an toàn hơn. lastEditedBy/lastEditedByName ghi lại đúng
// "system"/"Hệ thống (tự động — Số Lượng Bán)" để Lịch Sử/Báo Cáo PHÂN BIỆT được đây là hành động tự
// động, không phải người thao tác tay — không giả mạo thành 1 người dùng thật nào.
const { getAllForCollection, withLockedRecordForCollection } = require('../lib/recordStore');
const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
const { computeShelfSalesAllocationByRecordId, isShelfRecordCreatedToday } = require('../lib/shelfSalesAllocation');
const { localIsoDate } = require('../lib/shelfRecordUpsert');
const { parseVNDateTime } = require('../lib/recordActions');
const { getAppDataValue } = require('../lib/appData');
const { getSalesQuantityMapForMaDiems } = require('../lib/salesQuantitySnapshotStore');

const { getSnapshotMapForMaDiems } = require('../lib/inventorySnapshotStore');
const { computePriorSold, loadDailySalesByDept, splitCodes } = require('../lib/shelfPriorSales');

const SYSTEM_USER = Object.freeze({
  username: 'system',
  name: 'Hệ thống (tự động — Số Lượng Bán)',
  dept: null,
  perms: Object.freeze({ admin: true })
});

// Số bán BRGMART về trễ (30 phút một lượt): hàng bán TRƯỚC lúc đếm có thể nằm trong lượt về SAU lúc đếm, trông như vừa bán
// hết số vừa đếm. Vì vậy dòng đếm hôm nay phải "chốt mốc": lượt số bán đầu tiên lấy sau lúc đếm ít nhất SETTLE_MS được ghi
// làm mốc (qtySettledBase, đi kèm qtySettledFor = lúc đếm), chỉ phần bán THÊM sau mốc đó mới được dùng để tự đánh dấu bán
// hết. Chỉ job này dùng mốc; cột Còn Lại trên màn hình không đổi.
const SETTLE_MS = 10 * 60 * 1000;
const countedKey = (r) => r.soldOutSince || r.lastScannedAt || r.createdAt;
function needsSettle(r) {
  return Number(r.quantity) > 0 && !!r.maHang && isShelfRecordCreatedToday(countedKey(r)) && r.qtySettledFor !== countedKey(r);
}
// Bản sao để chia số bán theo cách thận trọng: phần bán trước mốc không trừ vào dòng vừa đếm; chưa có mốc thì chưa trừ gì.
function withSettledBase(r, sold) {
  if (!isShelfRecordCreatedToday(countedKey(r)) || (Number(r.quantity) <= 0 && !r.soldOutSince)) return r;
  const today = localIsoDate(new Date());
  // Dòng chỉ có mã vạch (chung mã vạch với dòng có mã hàng): không biết số bán riêng để chốt mốc nên không tự đánh dấu.
  const settled = !r.maHang ? Infinity : r.qtySettledFor === countedKey(r) ? Number(r.qtySettledBase) || 0 : sold;
  const marks = r.qtyDropDay === today ? r : { ...r, qtyDropDay: today, qtyDropSum: 0, qtyCountBase: undefined, qtyNewBase: undefined };
  return { ...marks, qtyCountBase: Math.max(Number(marks.qtyCountBase) || 0, settled) };
}

// Chạy khi có lượt số bán MỚI, bất kể ai lấy: màn hình đang mở cũng gọi đồng bộ và thường giành mất lượt 30 phút của tick
// nền, nên không dựa vào kết quả đồng bộ của chính tick đó. Chỉ gọi ở tiến trình lập lịch (server.js).
let lastHandledSync = null;
async function runShelfAutoSoldOutIfNewSales() {
  const last = ((await getAppDataValue('salesQuantitySyncState')) || {}).lastResult;
  if (!last || last.status !== 'OK' || last.at === lastHandledSync) return { skipped: true };
  lastHandledSync = last.at;
  return runShelfAutoSoldOut();
}

// Tồn kho hệ thống theo mã hàng; thiếu số của 1 Mã Điểm, hoặc số đã lấy quá 24 giờ, thì coi như không biết (Map rỗng).
const STOCK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
async function getStockByMaHang(codes) {
  const map = await getSnapshotMapForMaDiems(codes);
  const out = new Map();
  if (codes.some(c => !map[c] || !(Date.now() - new Date(map[c].fetchedAt).getTime() < STOCK_MAX_AGE_MS))) return out;
  for (const c of codes) for (const row of map[c].rows || []) if (row && row.maHang) out.set(String(row.maHang), (out.get(String(row.maHang)) || 0) + (Number(row.soLuongTon) || 0));
  return out;
}

async function runShelfAutoSoldOut() {
  let markedCount = 0;
  let errorCount = 0;
  try {
    const allRecords = await getAllForCollection('shelfRecords');
    const activeRecords = allRecords.filter(r => Number(r.quantity) > 0);
    if (!activeRecords.length) return { markedCount, errorCount };
    const storeExternalCodes = (await getAppDataValue('storeExternalCodes')) || {};
    const depts = [...new Set(activeRecords.map(r => r.dept))];
    // Không đọc được số bán ngày cũ thì chỉ trừ hôm nay (đánh dấu ít hơn, không nhầm).
    const history = await loadDailySalesByDept(new Map(depts.map(d => [d, splitCodes(storeExternalCodes[d])]).filter(([, c]) => c.length)), allRecords)
      .catch(err => { console.error('⛔ jobs/shelfAutoSoldOut: không đọc được số bán các ngày trước —', err.message); return null; });
    for (const dept of depts) {
      try {
        const raw = storeExternalCodes[dept];
        if (!raw) continue; // chưa cấu hình Mã Điểm -> không có dữ liệu Bán Hôm Nay cho siêu thị này
        const codes = [...new Set(String(raw).split(',').map(s => s.trim()).filter(Boolean))];
        if (!codes.length) continue;
        const map = await getSalesQuantityMapForMaDiems(codes);
        const day = localIsoDate(new Date());
        // Chỉ số lấy trong HÔM NAY: số hôm qua còn sót (siêu thị chưa bán gì hôm nay) không được trừ vào hôm nay.
        const entries = codes.map(c => map[c]).filter(e => e && e.fetchedAt && localIsoDate(new Date(e.fetchedAt)) === day);
        if (!entries.length) continue; // chưa có snapshot (vừa khởi động, hoặc chưa đồng bộ thành công lần nào)
        const fetchedAt = Math.min(...entries.map(e => new Date(e.fetchedAt).getTime()));
        const byMaHang = {};
        for (const e of entries) for (const [maHang, qty] of Object.entries(e.byMaHang || {})) byMaHang[maHang] = (byMaHang[maHang] || 0) + qty;

        const deptRecords = allRecords.filter(r => r.dept === dept);
        // snapshotQtyById — quantity ĐÚNG lúc tính allocation (xem lớp chắn race-condition ngay dưới).
        const snapshotQtyById = new Map(deptRecords.map(r => [r.id, Number(r.quantity) || 0]));
        const snapshotScanById = new Map(deptRecords.map(r => [r.id, r.lastScannedAt]));
        const soldOf = (r) => Math.max(0, Number(byMaHang[r.maHang]) || 0);
        for (const r of deptRecords.filter(needsSettle)) {
          const countedAt = parseVNDateTime(countedKey(r)) || new Date(countedKey(r));
          if (fetchedAt - countedAt.getTime() < SETTLE_MS) continue;
          try {
            await withLockedRecordForCollection('shelfRecords', r.id, (item) =>
              (needsSettle(item) && countedKey(item) === countedKey(r) ? { ...item, qtySettledFor: countedKey(r), qtySettledBase: soldOf(r) } : item));
          } catch (err) {
            errorCount++;
            console.error(`⛔ jobs/shelfAutoSoldOut: không ghi được mốc số bán (recordId=${r.id}, dept=${dept}) —`, err.message);
          }
        }
        if (localIsoDate(new Date()) !== day) continue; // sang ngày mới trong lúc ghi mốc: số bán này là của hôm qua
        const prior = history && history.byDept.has(dept) ? computePriorSold(deptRecords, history.byDept.get(dept)) : null;
        // Mã không bán hôm nay vẫn phải xét, vì có thể đã bán hết từ các ngày trước.
        const sales = prior ? { ...Object.fromEntries(deptRecords.filter(r => r.maHang).map(r => [r.maHang, 0])), ...byMaHang } : byMaHang;
        const allocation = computeShelfSalesAllocationByRecordId(deptRecords, sales, prior);
        // Chỉ đánh dấu khi MỌI cách chia đều ra hết hàng: phần bán trễ dồn sang dòng cũ cũng không được làm dòng cũ hết nhầm.
        const cautious = computeShelfSalesAllocationByRecordId(deptRecords.map(r => withSettledBase(r, soldOf(r))), sales, prior);
        const byCountBase = prior ? computeShelfSalesAllocationByRecordId(deptRecords, sales, computePriorSold(deptRecords, history.byDept.get(dept), true)) : allocation;
        const stock = await getStockByMaHang(codes);
        const codeById = new Map(deptRecords.map(r => [r.id, r.maHang]));
        for (const [recordId, { remainingToday }] of allocation) {
          if (remainingToday > 0 || cautious.get(recordId)?.remainingToday > 0 || byCountBase.get(recordId)?.remainingToday > 0 || !(snapshotQtyById.get(recordId) > 0)) continue; // còn hàng, hoặc đã bán hết từ trước
          if (!(stock.get(String(codeById.get(recordId))) <= 0)) continue; // tồn kho còn hoặc không biết: để người đếm lại
          try {
            // staleQuantity (closure) — tách biệt "giao dịch khoá chạy thành công" khỏi "THẬT SỰ có thay
            // đổi gì" — nếu không tách, markedCount/log sẽ nói sai số dòng được đánh dấu khi nhánh race-
            // guard ngay dưới được dùng tới (item đã đổi khác lúc khoá được, không có gì để sửa).
            let staleQuantity = false;
            await withLockedRecordForCollection('shelfRecords', recordId, (item) => {
              // VÁ RACE CONDITION (CONFIRMED qua agent review độc lập, 12/2026) — bản trước CHỈ kiểm tra
              // "item.quantity <= 0", nên nếu nhân viên "💾 Cập Nhật" sang 1 SỐ DƯƠNG KHÁC (VD đếm lại
              // còn 8, không phải Bán Hết) đúng vào khoảng giữa lúc job đọc snapshot (tính allocation ở
              // trên) và lúc job khoá được đúng dòng này, job vẫn ghi đè thẳng về 0 (mất số liệu tay vừa
              // đếm + xoá dấu vết ai cập nhật, vì lastEditedBy đổi thành "system"). Vá ĐÚNG gốc: so sánh
              // quantity TƯƠI đọc ngay trong giao dịch khoá với CHÍNH quantity đã dùng để TÍNH allocation
              // (snapshotQtyById, chụp NGAY lúc gọi computeShelfSalesAllocationByRecordId ở trên) — khác
              // nhau DÙ THEO HƯỚNG NÀO (không chỉ riêng "đã về 0") đều coi là dữ liệu đã đổi kể từ lúc
              // tính, bỏ qua NGAY, để lượt job kế tiếp (5-30 phút sau) tự tính lại với dữ liệu mới nhất —
              // không đoán/ghi đè dựa trên số liệu đã lỗi thời.
              // So cả lastScannedAt: bấm Cập Nhật đúng số cũ là xác nhận còn đủ, không được ghi đè về 0.
              if (Number(item.quantity) !== snapshotQtyById.get(recordId) || item.lastScannedAt !== snapshotScanById.get(recordId)) { staleQuantity = true; return item; }
              return applyShelfRecordEdit(item, { quantity: 0 }, SYSTEM_USER, allRecords, byMaHang);
            });
            if (!staleQuantity) markedCount++;
          } catch (err) {
            errorCount++;
            console.error(`⛔ jobs/shelfAutoSoldOut: lỗi đánh dấu "Đã bán hết" tự động (recordId=${recordId}, dept=${dept}) —`, err.message);
          }
        }
      } catch (err) {
        errorCount++;
        console.error(`⛔ jobs/shelfAutoSoldOut: lỗi xử lý siêu thị "${dept}" —`, err.message);
      }
    }
  } catch (err) {
    console.error('⛔ jobs/shelfAutoSoldOut: lỗi chung —', err.message);
  }
  if (markedCount > 0) {
    console.log(`✅ jobs/shelfAutoSoldOut: tự động đánh dấu "Đã bán hết" cho ${markedCount} dòng (số bán từ lúc đếm đã hết số ghi nhận, tồn kho hệ thống cũng hết).`);
  }
  return { markedCount, errorCount };
}

module.exports = { runShelfAutoSoldOut, runShelfAutoSoldOutIfNewSales, SYSTEM_USER };
