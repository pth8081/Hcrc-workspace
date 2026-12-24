// lib/shelfSalesAllocation.js — Phân bổ "Số Lượng Bán" vào từng dòng Ghi Nhận Trên Kệ (shelfRecords),
// ưu tiên trừ vào lô GHI NHẬN/CẬP NHẬT HÔM NAY trước khi tràn sang lô "quá khứ" (FEFO trong từng nhóm) —
// BẢN SAO SERVER-SIDE, THUẦN LOGIC (không DOM/DB.*, chỉ nhận mảng record + object sold-by-maHang) của
// computeShelfSalesAllocationByRecordId() (public/js/module-vanhanh.js) — dùng cho
// jobs/shelfAutoSoldOut.js (tự động đánh dấu "Đã bán hết" khi ước tính Còn Lại <= 0). HAI BẢN PHẢI SỬA
// ĐỒNG THỜI nếu đổi quy tắc phân bổ (cùng tinh thần lib/approvalOverdue.js mirror core.js, lib/payroll.js
// mirror index.html — xem chú thích tại các file đó).
//
// GIẢ ĐỊNH CẦN LƯU Ý (y hệt bản client): API đối tác chỉ trả TỔNG số lượng bán/ngày theo (Mã Điểm, Mã
// Hàng) — KHÔNG có giờ giấc/mã lô từng giao dịch — nên không có cách nào biết CHÍNH XÁC bán ra từ lô
// nào. Quy tắc "hôm nay trước, FEFO trong nhóm" là quy tắc NGHIỆP VỤ người dùng xác nhận (12/2026), không
// phải dữ liệu chính xác tuyệt đối — đây CHÍNH LÀ rủi ro người dùng đã được cảnh báo và chấp nhận khi
// dùng kết quả này để TỰ ĐỘNG ghi dữ liệu thật (jobs/shelfAutoSoldOut.js).
const { parseVNDateTime } = require('./recordActions');
const { localIsoDate } = require('./shelfRecordUpsert');

function isShelfRecordCreatedToday(dateStr) {
  if (!dateStr) return false;
  const d = parseVNDateTime(dateStr) || new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

// Số lượng dòng này đang có lúc bị đánh dấu bán hết trong ngày. Phần đó của số bán đã được trừ rồi: nếu
// không tính, lượt chạy sau của job sẽ trừ lại TOÀN BỘ số bán trong ngày vào dòng kế tiếp.
function shelfSoldOutQtyToday(r) {
  return Number(r.quantity) <= 0 && isShelfRecordCreatedToday(r.soldOutAt) ? Math.max(0, Number(r.soldOutQty) || 0) : 0;
}

// Chia số bán của 1 mã vào các dòng (đã xếp đúng thứ tự trừ). Số bán cộng dồn trong ngày được cắt thành từng ĐOẠN tại các
// mốc đếm (qtyNewBase: lúc dòng được ghi nhận, qtyCountBase: lúc đếm gần nhất), mỗi đoạn chỉ chia MỘT lần:
// 1. Trước hết cho phần bán đã nằm trong các lần đếm (qtyDropSum/soldOutQty): dòng đó nhận, không trừ vào số vừa đếm.
//    Nhận trong khoảng [ghi nhận, lần đếm] trước; còn thiếu thì lấy tiếp ở đoạn sau, vì số BRGMART về trễ hơn lúc đếm.
// 2. Còn lại trừ lần lượt vào các dòng đã đếm xong trước đoạn đó. Dòng cũ chưa đếm lại thì tính từ đầu ngày.
// HAI BẢN PHẢI GIỐNG NHAU: allocateShelfLots() ở public/js/module-vanhanh.js.
// prior: phần đã bán các ngày trước, trừ khỏi số lượng trước khi chia số bán hôm nay.
function allocateShelfLots(lots, sold, prior) {
  const round = (n) => Math.round(n * 1000) / 1000;
  const today = localIsoDate(new Date());
  // Dòng bán hết hôm nay: phần số lượng vừa hết vẫn chia như hàng còn trên kệ, xem trackShelfRecount().
  const goneStock = (lot) => (Number(lot.quantity) > 0 ? 0 : Math.min(shelfSoldOutQtyToday(lot), Number(lot.soldOutStock) || 0));
  const counted = lots.map(lot => {
    const active = Number(lot.quantity) > 0;
    if (!active) return Math.max(0, shelfSoldOutQtyToday(lot) - goneStock(lot));
    return lot.qtyDropDay === today ? Math.max(0, Number(lot.qtyDropSum) || 0) : 0;
  });
  const claims = lots.map((lot, i) => {
    const tracked = lot.qtyDropDay === today;
    return { i, qty: counted[i], from: (tracked && lot.qtyNewBase) || 0, to: tracked && lot.qtyCountBase !== undefined ? lot.qtyCountBase : 0 };
  });
  const soldOf = lots.map(() => 0);
  const stock = lots.map(lot => Math.max(0, round((Math.max(0, Number(lot.quantity) || 0) || goneStock(lot)) - ((prior && prior.get(lot.id)) || 0))));
  const marks = [...new Set([0, ...claims.flatMap(c => [c.from, c.to])])].filter(m => m < sold).sort((a, b) => a - b);
  marks.forEach((start, k) => {
    let left = round((marks[k + 1] ?? sold) - start);
    const inWindow = claims.filter(c => c.from <= start && c.to > start).sort((a, b) => a.to - b.to);
    const late = claims.filter(c => c.from <= start && c.to <= start);
    for (const c of [...inWindow, ...late]) {
      const take = Math.min(c.qty, left);
      c.qty = round(c.qty - take); left = round(left - take); soldOf[c.i] = round(soldOf[c.i] + take);
    }
    for (const c of late) {
      const take = Math.min(stock[c.i], left);
      stock[c.i] = round(stock[c.i] - take); left = round(left - take); soldOf[c.i] = round(soldOf[c.i] + take);
    }
  });
  return new Map(lots.map((lot, i) => [lot.id, { soldToday: soldOf[i], remainingToday: Number(lot.quantity) > 0 ? stock[i] : 0 }]));
}

// Nhiều mã hàng chung 1 mã vạch: mỗi mã chỉ trừ vào các dòng ghi đúng mã đó. Lấy số bán của 1 mã đại diện
// cho cả nhóm sẽ đánh dấu bán hết nhầm mã chưa bán.
function splitGroupsByCode(groups) {
  return groups.flatMap(g => {
    const codes = [...new Set(g.records.map(r => r.maHang).filter(Boolean))];
    if (codes.length < 2) return [g];
    // Còn dòng không ghi mã hàng thì không biết nó thuộc mã nào: bỏ qua cả nhóm, không tự đánh dấu.
    // (Khác bản client: client vẫn chia theo mã để HIỂN THỊ.)
    if (g.records.some(r => !r.maHang)) return [];
    return codes.map(maHang => ({ maHang, records: g.records.filter(r => r.maHang === maHang) }));
  });
}

// Gom các dòng CÙNG sản phẩm (chung maHang HOẶC maVach, bắc cầu).
function groupBySameProduct(items) {
  const dsuParent = new Map();
  const dsuFind = (x) => { while (dsuParent.get(x) !== x) { dsuParent.set(x, dsuParent.get(dsuParent.get(x))); x = dsuParent.get(x); } return x; };
  const dsuUnion = (a, b) => { const ra = dsuFind(a), rb = dsuFind(b); if (ra !== rb) dsuParent.set(ra, rb); };
  const dsuEnsure = (x) => { if (!dsuParent.has(x)) dsuParent.set(x, x); };
  const recordNodeKey = (r) => `R:${r.id}`;
  items.forEach(r => {
    const rk = recordNodeKey(r);
    dsuEnsure(rk);
    if (r.maHang) { const hk = `H:${r.maHang}`; dsuEnsure(hk); dsuUnion(rk, hk); }
    if (r.maVach) { const vk = `V:${r.maVach}`; dsuEnsure(vk); dsuUnion(rk, vk); }
  });
  const groups = new Map(); // root -> { records: [...], maHang: '<đại diện>' }
  items.forEach(r => {
    const root = dsuFind(recordNodeKey(r));
    if (!groups.has(root)) groups.set(root, { records: [], maHang: '' });
    const g = groups.get(root);
    g.records.push(r);
    if (!g.maHang && r.maHang) g.maHang = r.maHang;
  });
  return [...groups.values()];
}

// records: mảng shelfRecords — CALLER lo lọc đúng 1 dept (hàm này KHÔNG tự lọc dept, để linh hoạt cho
// test/caller) — chỉ tự lọc dòng còn hàng + dòng vừa bán hết hôm nay (nhận trước phần đã bán).
// salesByMaHang: {maHang: soLuongBan} — CHỈ truyền snapshot "Bán Hôm Nay" khi dùng cho tự động hoá
// (jobs/shelfAutoSoldOut.js) — KHÔNG BAO GIỜ truyền "Tổng Bán" (khoảng ngày tuỳ chọn) vào mục đích ghi
// dữ liệu tự động, đúng thiết kế đã thống nhất với người dùng.
// Trả về Map(recordId -> {soldToday, remainingToday}).
// prior (tuỳ chọn): Map(id -> số đã bán các ngày trước, từ lúc đếm), xem lib/shelfPriorSales.js.
function computeShelfSalesAllocationByRecordId(records, salesByMaHang, prior) {
  const result = new Map();
  if (!salesByMaHang) return result;
  const items = (records || []).filter(r => r && (Number(r.quantity) > 0 || shelfSoldOutQtyToday(r) > 0));
  for (const g of splitGroupsByCode(groupBySameProduct(items))) {
    if (!g.maHang) continue;
    const soldQtyTotal = salesByMaHang[g.maHang];
    if (soldQtyTotal === undefined) continue;
    // Ưu tiên lô GHI NHẬN/CẬP NHẬT HÔM NAY trước (y hệt bản client — xem chú thích đầy đủ tại
    // computeShelfSalesAllocationByRecordId(), public/js/module-vanhanh.js). Trong CÙNG 1 nhóm (hôm nay
    // hoặc quá khứ), vẫn giữ FEFO: hết hạn sớm nhất lên đầu; lô KHÔNG có hạn sử dụng xếp SAU CÙNG trong
    // nhóm, tiebreak theo createdAt để kết quả ổn định.
    const sortedLots = [...g.records].sort((a, b) => {
      // Dòng do job tự đánh dấu bán hết giữ nguyên thứ tự lúc còn hàng (soldOutSince).
      const aDone = Number(a.quantity) > 0 || a.soldOutSince ? 1 : 0;
      const bDone = Number(b.quantity) > 0 || b.soldOutSince ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone; // dòng đã bán hết hôm nay nhận số bán trước
      const aToday = isShelfRecordCreatedToday(a.soldOutSince || a.lastScannedAt || a.createdAt) ? 0 : 1;
      const bToday = isShelfRecordCreatedToday(b.soldOutSince || b.lastScannedAt || b.createdAt) ? 0 : 1;
      if (aToday !== bToday) return aToday - bToday;
      if (!a.expiryDate && !b.expiryDate) return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
      if (!a.expiryDate) return 1;
      if (!b.expiryDate) return -1;
      return new Date(a.expiryDate) - new Date(b.expiryDate);
    });
    // soLuongBan có thể ÂM (trả hàng ròng trong ngày, tài liệu đối tác xác nhận) — clamp về 0, không
    // "cộng ngược" làm Còn Lại hiện CAO HƠN số đã ghi nhận.
    allocateShelfLots(sortedLots, Math.max(0, Number(soldQtyTotal) || 0), prior).forEach((v, id) => result.set(id, v));
  }
  return result;
}

module.exports = { groupBySameProduct, computeShelfSalesAllocationByRecordId, isShelfRecordCreatedToday };
