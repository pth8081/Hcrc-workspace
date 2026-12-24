// lib/shelfPriorSales.js — Phần số bán của các ngày ĐÃ QUA (từ sau lúc đếm tới hết hôm qua) đã trừ vào từng dòng Ghi Nhận.
// Phần bán HÔM NAY do lib/shelfSalesAllocation.js trừ tiếp lên số còn lại. Tính ở máy chủ, client chỉ nhận kết quả
// (GET /sales-quantity/history) nên không có bản sao phải sửa cùng lúc.
const { localIsoDate, countedAtOf, countDayOf, countDayBase, countDropsOf } = require('./shelfRecordUpsert');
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

// records: các dòng của 1 siêu thị. days: Map(ngày 'YYYY-MM-DD' -> {maHang: số bán}), chỉ các ngày trước hôm nay.
// Trả về Map(id -> số đã trừ), tối đa bằng số lượng đã đếm. Số bán mỗi ngày được cắt thành từng ĐOẠN tại các mốc đếm, mỗi đoạn
// chia 1 lần, giống allocateShelfLots() chia số bán hôm nay. PHẢI giống nhau: nếu khác, phần bán đã dùng để đánh dấu hết dòng này
// sẽ bị trừ lại vào dòng khác khi sang ngày mới. Trong mỗi đoạn:
// 1. Các lần đếm đã nhận phần bán đó (countDrops, xem lib/shelfRecordUpsert.js).
// 2. Các dòng đã đếm xong trước đoạn đó. Mốc của ngày đếm chưa chốt thì không trừ ngày đếm, vì số BRGMART về trễ sẽ trông như
//    bán sau lúc đếm.
// byCountBase: tính theo mốc LÚC ĐẾM thay vì mốc đã chốt. Số bán giữa 2 mốc không rõ là bán trước hay sau lúc đếm, nên job chỉ
// đánh dấu bán hết khi cả hai cách đều ra hết.
function computePriorSold(records, days, byCountBase) {
  const result = new Map();
  const dayList = [...days.keys()].sort();
  if (!dayList.length) return result;
  const today = localIsoDate(new Date());
  const round = (n) => Math.round(n * 1000) / 1000;
  // Trùng hạn thì theo id: thứ tự không được đổi khi 1 dòng chuyển sang đã bán hết.
  const byExpiry = (a, b) => expiryOrder(a, b) || a.r.id - b.r.id;
  const expiryOrder = (a, b) => {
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
      const marks = own.flatMap(r => countDropsOf(r).map(x => ({ r, from: x.f, to: x.t, base: byCountBase && x.c !== undefined ? x.c : x.b, end: x.e, stock: x.q === null ? Infinity : Number(x.q) || 0, size: Number(x.q) || 0, auto: !!x.z })));
      const drops = marks.filter(m => !m.auto).sort((a, b) => a.to.localeCompare(b.to));
      const live = own.filter(r => Number(r.quantity) > 0).map(r => {
        const { base, settled } = countDayBase(r);
        return { r, from: countDayOf(countedAtOf(r)), to: '9999', base: byCountBase && base !== undefined ? Number(r.qtyCountBase) || 0 : settled ? base : undefined, stock: Number(r.quantity), size: Number(r.quantity) };
      }).filter(l => l.from);
      const lots = [...live, ...marks.filter(m => m.auto)].sort(byExpiry);
      if (!lots.length) continue;
      for (const day of dayList) {
        const sold = Math.max(0, Number(days.get(day)[code]) || 0);
        let left = 0;
        const eat = (x) => {
          const take = Math.min(x.stock, left);
          x.stock = round(x.stock - take); left = round(left - take);
        };
        const active = (x) => x.from <= day && x.to >= day;
        // Trong ngày bắt đầu: không biết mốc thì không nhận gì, trừ khi đếm 2 lần cùng ngày (phần chênh chắc chắn bán hôm đó).
        const startOf = (x) => (x.from < day ? 0 : x.base !== undefined ? x.base : x.from === x.to && !x.auto ? 0 : Infinity);
        const endOf = (x) => (x.to === day && x.end !== undefined ? x.end : Infinity);
        const inDay = drops.filter(active);
        // Dòng đếm trong ngày trước, dòng cũ sau; mỗi nhóm hết hạn trước trừ trước — như allocateShelfLots().
        const lotsInDay = [...lots.filter(l => active(l) && l.from === day), ...lots.filter(l => active(l) && l.from < day)];
        const cuts = [...new Set([0, ...[...inDay, ...lotsInDay].flatMap(x => [startOf(x), endOf(x)])])].filter(m => m < sold).sort((x, y) => x - y);
        cuts.forEach((start, k) => {
          left = round((cuts[k + 1] ?? sold) - start);
          for (const x of [...inDay, ...lotsInDay]) if (startOf(x) <= start && endOf(x) > start) eat(x);
        });
      }
      live.forEach(l => result.set(l.r.id, round(l.size - l.stock)));
      // Dòng bán hết HÔM NAY: phần soldOutStock đã nhận ở các ngày trước không được nhận lại vào số bán hôm nay. Bấm Bán Hết tay thì
      // các lần đếm trước đó trong ngày nhận trước, chỉ phần dư mới thuộc soldOutStock.
      own.filter(r => !(Number(r.quantity) > 0)).forEach(r => {
        const mine = marks.filter(m => m.r === r && m.to === today && m.stock !== Infinity);
        const last = mine.filter(m => m.auto).at(-1);
        const stock = Number(r.soldOutStock) || 0;
        const taken = last ? last.size - last.stock : mine.reduce((n, m) => n + m.size - m.stock, 0) - Math.max(0, mine.reduce((n, m) => n + m.size, 0) - stock);
        if (taken > 0) result.set(r.id, round(Math.min(stock, taken)));
      });
    }
  }
  return result;
}

// Số bán từng ngày (30 ngày qua, không gồm hôm nay) đã gộp theo siêu thị. deptCodes: Map(dept -> [Mã Điểm]).
// records: chỉ gộp các mã có ghi nhận trên kệ của siêu thị đó (số bán cả siêu thị nhiều hơn hẳn).
// Trả về { byDept: Map(dept -> Map(ngày -> {maHang: số})), doneDays: Set } hoặc null nếu chưa có bảng/chưa có ngày nào.
async function loadDailySalesByDept(deptCodes, records) {
  const today = localIsoDate(new Date());
  const from = shiftDay(today, -HISTORY_DAYS), to = shiftDay(today, -1);
  const done = await getCompletedDays(from, to);
  if (!done || !done.size) return null;
  const all = [...new Set([...deptCodes.values()].flat())];
  const byCode = all.length ? await getDailySalesForMaDiems(all, from, to) : {};
  if (!byCode) return null;
  const wanted = new Map([...deptCodes.keys()].map(d => [d, new Set()]));
  for (const r of records) if (r.maHang && wanted.has(r.dept)) wanted.get(r.dept).add(String(r.maHang));
  const byDept = new Map();
  for (const [dept, codes] of deptCodes) {
    const days = new Map([...done.keys()].map(d => [d, {}]));
    for (const code of codes) {
      (byCode[code] || new Map()).forEach((byMaHang, day) => {
        const sum = days.get(day);
        if (sum) for (const maHang of wanted.get(dept)) if (byMaHang[maHang]) sum[maHang] = (sum[maHang] || 0) + (Number(byMaHang[maHang]) || 0);
      });
    }
    byDept.set(dept, days);
  }
  return { byDept, doneDays: new Set(done.keys()) };
}

module.exports = { computePriorSold, loadDailySalesByDept, splitCodes, shiftDay, localIsoDate, HISTORY_DAYS };
