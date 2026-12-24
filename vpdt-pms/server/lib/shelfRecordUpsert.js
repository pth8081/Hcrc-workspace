// lib/shelfRecordUpsert.js — "Ghi Nhận Theo Lô" (Kiểm Soát Hàng Hóa, 11/2026, theo yêu cầu người dùng
// sau khi dùng thử bản ghi-nhận-cộng-dồn cũ: "scan lại nếu bán hết phải tự điều chỉnh về đúng số thực
// tế, không phải cộng dồn mãi"). TÁCH RIÊNG khỏi lib/createValidation.js/routes/create.js — route generic
// POST /api/create/shelfRecords (và toàn bộ hàng đợi đồng bộ offline dựa trên clientRecordId dedupe, xem
// trySyncPendingShelfRecords() ở module-vanhanh.js) GIỮ NGUYÊN 100% hành vi CŨ (luôn CHÈN bản ghi mới,
// không bao giờ cập nhật) — đổi route đó sang "có thể vừa chèn vừa sửa" sẽ phá vỡ giả định offline-sync
// 1-payload-offline = 1-bản-ghi-mới mà cơ chế clientRecordId dedupe đang dựa vào. Route MỚI
// (POST /api/shelf-stock/records/upsert, routes/shelfStock.js) chỉ dùng cho lượt Ghi Nhận THẬT SỰ ONLINE
// (không phải lượt đồng bộ lại hàng đợi offline) — xem submitShelfRecord() (module-vanhanh.js).
//
// "CÙNG LÔ" (ghi đè số lượng, không cộng dồn) = CÙNG dept + CÙNG shelfLocationId + CÙNG mã sản phẩm
// (khớp maHang HOẶC maVach — dung nạp đúng kiểu người ghi nhận chỉ gõ 1 trong 2, giống hệt cách
// jobs/shelfStockThresholdAlert.js::sumTodaySkuQuantity() đối chiếu) + CÙNG NGUYÊN VĂN expiryDate (kể cả
// cùng rỗng) + bản ghi đang CÒN ĐƯỢC THEO DÕI (quantity > 0). Một dòng đã "Ngừng theo dõi" (quantity=0,
// đã bán hết) KHÔNG được 1 lượt scan mới âm thầm "hồi sinh" — khớp thêm điều kiện quantity>0 vào đây là
// CỐ Ý, để nhập lô mới sau khi bán hết luôn tạo dòng MỚI tinh (lịch sử dòng cũ vẫn nguyên vẹn, tách bạch).
'use strict';
const { HttpError } = require('./httpErrors');

const MAX_CODE_LEN = 20; // khớp đúng maHang/maVach.slice(0,20) ở lib/createValidation.js shelfRecords

// Dùng chung bởi route /records/upsert — validate + chuẩn hoá field, KHÔNG đụng gì tới dept/id/createdAt/
// creator (route tự gán sau khi biết là chèn mới hay cập nhật bản ghi đã khoá).
function normalizeShelfRecordPayload(payload, user, appData) {
  const shelfLocationId = Number(payload?.shelfLocationId);
  const shelfLocation = (appData?.shelfLocations || []).find(s => s.id === shelfLocationId);
  if (!shelfLocation || shelfLocation.dept !== user.dept || shelfLocation.active === false) {
    throw new HttpError(400, 'Quầy kệ không hợp lệ hoặc không thuộc siêu thị của bạn');
  }
  const productName = String(payload?.productName || '').trim();
  if (!productName) throw new HttpError(400, 'Vui lòng nhập Tên Sản Phẩm');
  const quantity = Number(payload?.quantity);
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new HttpError(400, 'Số lượng không hợp lệ (phải là số không âm)');
  }
  let expiryDate = '';
  if (payload?.expiryDate) {
    const d = new Date(payload.expiryDate);
    if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Hạn sử dụng không hợp lệ');
    expiryDate = d.toISOString();
  }
  return {
    shelfLocationId, shelfLocationCode: shelfLocation.code, shelfLocationName: shelfLocation.name,
    productName, quantity, expiryDate,
    note: String(payload?.note || '').trim(),
    maHang: String(payload?.maHang || '').trim().slice(0, MAX_CODE_LEN),
    maVach: String(payload?.maVach || '').trim().slice(0, MAX_CODE_LEN),
    customData: payload?.customData
  };
}

function findMatchingActiveShelfRecord(records, { dept, shelfLocationId, maHang, maVach, expiryDate }) {
  return (records || []).find(r => {
    if (!r || r.dept !== dept || r.shelfLocationId !== shelfLocationId) return false;
    if (!(Number(r.quantity) > 0)) return false; // dòng đã ngừng theo dõi -> KHÔNG khớp, xem chú thích đầu file
    const matchesCode = (maHang && r.maHang === maHang) || (maVach && r.maVach === maVach);
    if (!matchesCode) return false;
    return String(r.expiryDate || '') === String(expiryDate || '');
  }) || null;
}

function formatCreatedAt(date) {
  return date.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function soldSoFarOf(item, salesByMaHang) {
  return salesByMaHang && item.maHang ? (salesByMaHang[item.maHang] ?? 0) : undefined;
}
// Ghi nhận xếp hàng lúc mất mạng gửi lên sau: số bán lúc GỬI không phải lúc ĐẾM. offline = { queuedAt, soldAtCount } do máy
// quét chụp lại lúc đếm; không có số đó, hoặc đếm từ hôm trước, thì coi như chưa biết (undefined) = trừ cả ngày.
function soldAtCountOf(item, salesByMaHang, offline) {
  const now = soldSoFarOf(item, salesByMaHang);
  if (!offline) return now;
  const at = new Date(offline.queuedAt), sold = offline.soldAtCount;
  if (now === undefined || typeof sold !== 'number' || !Number.isFinite(sold) || isNaN(at.getTime()) || localIsoDate(at) !== localIsoDate(new Date())) return undefined;
  return Math.min(Math.max(0, sold), Math.max(0, now));
}
function localIsoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Lúc ĐẾM thật của dòng. lastScannedAt còn đổi khi chỉ sửa hạn/ghi chú (không đếm lại), nên từ v32.93 có countedAt riêng.
function countedAtOf(r) { return r.countedAt || r.lastScannedAt || r.createdAt; }
// 'HH:mm:ss DD/MM/YYYY' (hoặc ISO) → 'YYYY-MM-DD'; '' nếu không đọc được.
function countDayOf(text) {
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(text || ''));
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = text ? new Date(text) : null;
  return d && !isNaN(d.getTime()) ? localIsoDate(d) : '';
}
// countDrops: số bán mà các lần đếm đã nhận — để lib/shelfPriorSales.js không trừ phần đó sang dòng khác. Mỗi phần tử:
// - f, t: ngày đếm lần trước, ngày đếm lần này. q: số đã bán giữa 2 lần; null = đếm tăng (có bổ sung hàng), nhận trọn.
// - b: số bán của ngày f lúc đếm lần trước. Phần bán trước mốc đó không thuộc dòng này; không có b thì không nhận gì ở ngày f.
// - e: số bán của ngày t lúc đếm tăng: phần nhận trọn dừng ở đó, bán sau lần đếm thì trừ vào số vừa đếm.
// - z = 1: hệ thống tự đánh dấu bán hết. Phân bổ coi như dòng còn q hàng tới hết ngày t, để dòng khác không bị trừ thêm.
//   c: mốc lúc đếm (b là mốc đã chốt), xem byCountBase ở computePriorSold().
const COUNT_DROP_KEEP_DAYS = 35;
// Mốc số bán của ngày đếm: qtySettledBase (đã tính số BRGMART về trễ, jobs/shelfAutoSoldOut.js) nếu có, không thì số lúc đếm.
function countDayBase(r) {
  if (r.qtyDropDay !== countDayOf(countedAtOf(r)) || r.qtyCountBase === undefined) return { base: undefined, settled: false };
  const settled = !!r.qtySettledFor && r.qtySettledFor === (r.lastScannedAt || r.createdAt) && countDayOf(r.qtySettledFor) === r.qtyDropDay;
  return { base: Math.max(Number(r.qtyCountBase) || 0, settled ? Number(r.qtySettledBase) || 0 : 0), settled };
}
// Dòng có từ trước v32.93 chưa có countDrops: dựng từ dấu của lần đếm gần nhất.
function countDropsOf(r, quantity = r.quantity) {
  if (Array.isArray(r.countDrops)) return r.countDrops;
  if (Number(quantity) > 0) return Number(r.qtyDropSum) > 0 && r.qtyDropDay ? [{ f: r.qtyDropDay, t: r.qtyDropDay, q: Number(r.qtyDropSum) }] : [];
  const t = countDayOf(r.soldOutAt);
  if (!t || !(Number(r.soldOutQty) > 0)) return [];
  const f = countDayOf(r.soldOutSince) || t;
  return [{ f, t, q: Number(r.soldOutQty) }];
}
function pushCountDrop(next, prev, quantity, now, auto, soldNow) {
  const t = localIsoDate(now);
  const oldest = localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - COUNT_DROP_KEEP_DAYS));
  const list = countDropsOf(next, prev).filter(x => x && x.t >= oldest).map(x => ({ ...x }));
  if (prev > 0) {
    const { base, settled } = countDayBase(next);
    const drop = { f: countDayOf(countedAtOf(next)) || t, t, q: quantity > prev ? null : quantity === prev ? prev : Math.round((prev - quantity) * 1000) / 1000 };
    // Đếm tay: dùng mốc LÚC ĐẾM. Lần đếm này đã cho biết phần chênh là của dòng này, kể cả phần BRGMART báo về trễ.
    if (base !== undefined && (settled || !auto)) drop.b = auto ? base : Number(next.qtyCountBase) || 0;
    if (auto) { drop.z = 1; if (next.qtyCountBase !== undefined && base !== undefined) drop.c = Number(next.qtyCountBase) || 0; }
    if (drop.q === null && soldNow !== null) drop.e = soldNow;
    // Đếm nhiều lần trong ngày: gộp lại, giữ mốc của lần đầu.
    const same = !auto && list.find(x => !x.z && x.f === drop.f && x.t === t);
    if (same) {
      same.q = same.q === null || drop.q === null ? null : Math.round((same.q + drop.q) * 1000) / 1000;
      if (same.q === null && soldNow !== null) same.e = soldNow; else delete same.e;
    }
    else list.push(drop);
  }
  next.countDrops = list;
}
// Gọi ở MỌI đường ĐẾM LẠI số lượng của dòng có sẵn (sửa, bán hết, ghi nhận lại). Số vừa đếm đã trừ sẵn phần
// bán trước đó, nên ghi nhớ để phân bổ số bán (lib/shelfSalesAllocation.js) không trừ lần nữa:
// - qtyDropSum: phần bán trong ngày đã nằm trong các lần đếm của dòng này. Đếm giảm: cộng phần giảm (10 → 3 là
//   7). Đếm bằng hoặc tăng (vừa bổ sung hàng): coi số đã bán tới lúc này là của dòng này, tối đa bằng số lượng cũ.
// - qtyCountBase: số bán của mã hàng lúc đếm; chỉ phần bán vượt mốc này mới trừ vào số vừa đếm. Không có nếu
//   chưa biết số bán.
// Về 0 (bán hết): GIỮ NGUYÊN các mốc trên, chỉ nhớ soldOutStock = số lượng vừa hết, để phân bổ y như khi dòng còn hàng.
// Đổi mốc ở đây thì job tự đánh dấu bán hết chạy lại với cùng số bán sẽ ra kết quả khác và xoá nhầm dòng khác.
// auto: job tự đánh dấu, nhớ thêm soldOutSince (lần quét trước đó) để giữ đúng thứ tự trừ.
function trackShelfRecount(next, prevQuantity, soldSoFar, auto) {
  const now = new Date();
  const day = localIsoDate(now);
  const prev = Number(prevQuantity) || 0;
  const quantity = Number(next.quantity) || 0;
  const known = soldSoFar !== undefined && soldSoFar !== null && Number.isFinite(Number(soldSoFar));
  const base = known ? Math.max(0, Number(soldSoFar)) : null;
  const round = (n) => Math.round(n * 1000) / 1000;
  if (prev > 0 || quantity > 0) pushCountDrop(next, prev, Math.max(0, quantity), now, auto, base);
  if (quantity > 0) next.countedAt = formatCreatedAt(now);
  const sameDay = next.qtyDropDay === day;
  const used = sameDay ? round((Number(next.qtyDropSum) || 0) + (Number(next.soldOutStock) || 0)) : 0;
  if (quantity <= 0) {
    if (prev <= 0) return;
    if (!sameDay) { next.qtyDropDay = day; next.qtyDropSum = 0; delete next.qtyCountBase; delete next.qtyNewBase; }
    next.soldOutStock = prev;
    next.soldOutQty = round(used + prev);
    next.soldOutAt = formatCreatedAt(now);
    if (auto) next.soldOutSince = next.lastScannedAt || next.createdAt; else delete next.soldOutSince;
    return;
  }
  // Đếm TĂNG: chắc chắn có bổ sung hàng, dòng này có thể đã bán nhiều hơn số cũ nên nhận trọn phần đã bán,
  // nếu chặn ở số cũ thì phần dư bị trừ nhầm sang dòng chưa đếm.
  // Phần bán trước khi dòng này được ghi nhận (qtyNewBase) thuộc các dòng cũ, không phải của nó.
  if (next.qtyDropDay !== day) delete next.qtyNewBase;
  const soldBefore = Math.max(0, (base || 0) - used - (next.qtyNewBase || 0));
  const add = quantity < prev ? prev - quantity : quantity > prev ? soldBefore : Math.min(prev, soldBefore);
  next.qtyDropDay = day;
  next.qtyDropSum = round(used + add);
  if (known) next.qtyCountBase = base; else delete next.qtyCountBase;
  ['soldOutQty', 'soldOutAt', 'soldOutStock', 'soldOutSince'].forEach(k => delete next[k]);
}

// Dòng ghi nhận MỚI trong ngày: số vừa đếm không còn gồm hàng đã bán trước đó, nên chỉ trừ phần bán SAU lúc ghi nhận
// (người dùng chốt 23/12/2026). Chưa biết số bán lúc này thì không đánh dấu, tính như trước: trừ cả ngày.
function markShelfNewCount(rec, soldSoFar) {
  if (soldSoFar === undefined || soldSoFar === null || !Number.isFinite(Number(soldSoFar))) return;
  rec.qtyDropDay = localIsoDate(new Date());
  rec.qtyDropSum = 0;
  rec.qtyCountBase = rec.qtyNewBase = Math.max(0, Number(soldSoFar));
}

module.exports = { trackShelfRecount, markShelfNewCount, countedAtOf, countDayOf, countDayBase, countDropsOf, soldSoFarOf, soldAtCountOf, localIsoDate, normalizeShelfRecordPayload, findMatchingActiveShelfRecord, formatCreatedAt, MAX_CODE_LEN };
