// lib/shelfPriorSales.js — Phần số bán của các ngày ĐÃ QUA (từ sau lúc đếm tới hết hôm qua) đã trừ vào từng dòng Ghi Nhận.
// Phần bán HÔM NAY do lib/shelfSalesAllocation.js trừ tiếp lên số còn lại. Tính ở máy chủ, client chỉ nhận kết quả
// (GET /sales-quantity/history) nên không có bản sao phải sửa cùng lúc.
const { localIsoDate, countedAtOf, countDayOf } = require('./shelfRecordUpsert');
const { groupBySameProduct } = require('./shelfSalesAllocation');
const { getCompletedDays, getDailySalesForMaDiems } = require('./salesQuantityDailyStore');

const HISTORY_DAYS = 30;

function shiftDay(isoDay, delta) {
  const [y, m, d] = isoDay.split('-').map(Number);
  return localIsoDate(new Date(y, m - 1, d + delta));
}
function splitCodes(raw) {
  return [...new Set(String(raw || '').split(',').map(s => s.trim()).filter(Boolean))];
}

// Các lần đếm đã "giải thích" số bán của những ngày trước đó (xem trackShelfRecount): phần này không trừ vào dòng khác nữa.
// Dữ liệu trước v32.93 chưa có countDrops thì dựng lại từ dấu của lần đếm gần nhất.
function dropsOf(r) {
  if (Array.isArray(r.countDrops)) return r.countDrops.map(x => ({ from: x.f, to: x.t, left: x.q === null ? Infinity : Number(x.q) || 0 }));
  if (Number(r.quantity) > 0) return Number(r.qtyDropSum) > 0 && r.qtyDropDay ? [{ from: r.qtyDropDay, to: r.qtyDropDay, left: Number(r.qtyDropSum) }] : [];
  const to = countDayOf(r.soldOutAt);
  return to && Number(r.soldOutQty) > 0 ? [{ from: countDayOf(r.soldOutSince) || to, to, left: Number(r.soldOutQty) }] : [];
}

// records: các dòng của 1 siêu thị. days: Map(ngày 'YYYY-MM-DD' -> {maHang: số bán}), chỉ các ngày trước hôm nay.
// Trả về Map(id -> số đã trừ), tối đa bằng số lượng đã đếm. Mỗi ngày chia 1 lần theo thứ tự: các lần đếm đã nhận phần bán đó
// → dòng đếm trong chính ngày ấy (chỉ phần bán SAU lúc đếm, không biết mốc thì không trừ ngày đếm) → dòng cũ, hết hạn trước
// trừ trước.
function computePriorSold(records, days) {
  const result = new Map();
  const dayList = [...days.keys()].sort();
  if (!dayList.length) return result;
  const round = (n) => Math.round(n * 1000) / 1000;
  const byExpiry = (a, b) => {
    if (!a.r.expiryDate && !b.r.expiryDate) return String(a.r.createdAt || '').localeCompare(String(b.r.createdAt || ''));
    if (!a.r.expiryDate) return 1;
    if (!b.r.expiryDate) return -1;
    return new Date(a.r.expiryDate) - new Date(b.r.expiryDate);
  };
  for (const g of groupBySameProduct(records)) {
    const codes = [...new Set(g.records.map(r => r.maHang).filter(Boolean))];
    for (const code of codes) {
      // Nhiều mã hàng chung 1 mã vạch: mỗi mã chỉ trừ vào các dòng ghi đúng mã đó.
      const own = codes.length === 1 ? g.records : g.records.filter(r => r.maHang === code);
      const drops = own.flatMap(dropsOf).sort((a, b) => a.to.localeCompare(b.to));
      const lots = own.filter(r => Number(r.quantity) > 0).map(r => {
        const from = countDayOf(countedAtOf(r));
        const known = r.qtyDropDay === from && r.qtyCountBase !== undefined;
        return { r, from, base: known ? Number(r.qtyCountBase) || 0 : null, stock: Number(r.quantity) };
      }).filter(l => l.from).sort(byExpiry);
      if (!lots.length) continue;
      for (const day of dayList) {
        const sold = Math.max(0, Number(days.get(day)[code]) || 0);
        let left = sold;
        for (const c of drops) {
          if (left <= 0) break;
          if (c.from > day || c.to < day) continue;
          const take = Math.min(c.left, left);
          c.left -= take; left = round(left - take);
        }
        let afterCount = 0;
        const eat = (lot, max) => {
          const take = Math.max(0, Math.min(lot.stock, left, max));
          lot.stock = round(lot.stock - take); left = round(left - take);
          return take;
        };
        for (const lot of lots) if (lot.from === day && lot.base !== null) afterCount += eat(lot, sold - lot.base - afterCount);
        for (const lot of lots) if (lot.from < day) eat(lot, Infinity);
      }
      lots.forEach(l => result.set(l.r.id, round(Number(l.r.quantity) - l.stock)));
    }
  }
  return result;
}

// Số bán từng ngày (30 ngày qua, không gồm hôm nay) đã gộp theo siêu thị. deptCodes: Map(dept -> [Mã Điểm]).
// Trả về { byDept: Map(dept -> Map(ngày -> {maHang: số})), doneDays: Set } hoặc null nếu chưa có bảng/chưa có ngày nào.
async function loadDailySalesByDept(deptCodes) {
  const today = localIsoDate(new Date());
  const from = shiftDay(today, -HISTORY_DAYS), to = shiftDay(today, -1);
  const done = await getCompletedDays(from, to);
  if (!done || !done.size) return null;
  const all = [...new Set([...deptCodes.values()].flat())];
  const byCode = all.length ? await getDailySalesForMaDiems(all, from, to) : {};
  if (!byCode) return null;
  const byDept = new Map();
  for (const [dept, codes] of deptCodes) {
    const days = new Map([...done.keys()].map(d => [d, {}]));
    for (const code of codes) {
      (byCode[code] || new Map()).forEach((byMaHang, day) => {
        const sum = days.get(day);
        if (sum) for (const [maHang, qty] of Object.entries(byMaHang)) sum[maHang] = (sum[maHang] || 0) + (Number(qty) || 0);
      });
    }
    byDept.set(dept, days);
  }
  return { byDept, doneDays: new Set(done.keys()) };
}

module.exports = { computePriorSold, loadDailySalesByDept, splitCodes, shiftDay, localIsoDate, HISTORY_DAYS };
