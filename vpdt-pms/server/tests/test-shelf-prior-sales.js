// tests/test-shelf-prior-sales.js — v32.93: Còn Lại trừ số bán TỪ LÚC ĐẾM (lib/shelfPriorSales.js) + mốc ghi lúc đếm lại
// (countedAt, countDrops) + job lấy bù số bán từng ngày (jobs/salesQuantityDailySync.js).
'use strict';
const assert = require('assert');
const path = require('path');
const stub = (rel, exports) => { const p = require.resolve(path.join('..', rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
const fake = { done: new Map(), saved: [], deleted: [], tableMissing: false, calls: [], reply: () => [], creds: { baseUrl: 'http://x', apiKey: 'k' } };
stub('lib/salesQuantityDailyStore', {
  DONE_MARK: '*',
  getCompletedDays: async () => (fake.tableMissing ? null : new Map(fake.done)),
  getDailySalesForMaDiems: async () => ({}),
  saveDailySales: async (day, byMaDiem, at) => { fake.saved.push([day, byMaDiem]); fake.done.set(day, at); },
  deleteDailySalesBefore: async (day) => { fake.deleted.push(day); }
});
class Auth extends Error {}
stub('lib/salesQuantityApiClient', { SalesQuantityApiAuthError: Auth, SALES_QTY_FIELDS: '', fetchSalesQuantityReport: async (o) => { fake.calls.push(o.dateFrom); assert.strictEqual(o.dateFrom, o.dateTo); return { rows: fake.reply(o.dateFrom) }; } });
stub('jobs/inventorySync', { resolveInventoryApiCreds: async () => fake.creds });

const { computePriorSold, shiftDay, localIsoDate } = require('../lib/shelfPriorSales');
const { computeShelfSalesAllocationByRecordId } = require('../lib/shelfSalesAllocation');
const { formatCreatedAt, trackShelfRecount, markShelfNewCount } = require('../lib/shelfRecordUpsert');
const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');

const today = localIsoDate(new Date());
const D = (n) => shiftDay(today, -n);
const at = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(9, 0, 0, 0); return formatCreatedAt(d); };
const lot = (id, quantity, countedDaysAgo, extra) => ({ id, dept: 'X', maHang: 'M', maVach: '', quantity, expiryDate: '2027-01-0' + id, createdAt: at(countedDaysAgo), lastScannedAt: at(countedDaysAgo), ...extra });
const days = (o) => new Map(Object.entries(o).map(([n, v]) => [D(Number(n)), typeof v === 'number' ? { M: v } : v]));
const prior = (recs, d) => Object.fromEntries(computePriorSold(recs, days(d)));
let passed = 0, failed = 0;
const test = async (name, fn) => { try { await fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.message}`); } };

(async () => {
  await test('Chỉ trừ các ngày SAU ngày đếm; bán trước lúc đếm không tính', () => {
    assert.deepStrictEqual(prior([lot(1, 15, 4)], { 10: 40, 4: 9, 3: 2, 2: 2, 1: 2 }), { 1: 6 });
    assert.deepStrictEqual(prior([lot(1, 15, 0)], { 10: 40, 1: 9 }), { 1: 0 }, 'đếm sáng nay: không trừ gì');
  });
  await test('Biết số bán lúc đếm thì ngày đếm chỉ trừ phần bán sau đó', () => {
    assert.deepStrictEqual(prior([lot(1, 15, 2, { qtyDropDay: D(2), qtyDropSum: 0, qtyCountBase: 7, qtySettledFor: at(2), qtySettledBase: 7 })], { 2: 9, 1: 1 }), { 1: 3 });
  });
  await test('Không trừ quá số đã đếm; trả hàng (số âm) coi như 0; hàng cân không sai số', () => {
    assert.deepStrictEqual(prior([lot(1, 5, 9)], { 3: 4, 2: -3, 1: 4 }), { 1: 5 });
    assert.deepStrictEqual(prior([lot(1, 1, 9)], { 3: 0.1, 2: 0.2 }), { 1: 0.3 });
  });
  await test('Nhiều dòng cùng mã: hết hạn trước trừ trước, dòng mới đếm không gánh ngày trước đó', () => {
    assert.deepStrictEqual(prior([lot(1, 4, 9), lot(2, 26, 9), lot(3, 48, 9)], { 2: 5, 1: 5 }), { 1: 4, 2: 6, 3: 0 });
    assert.deepStrictEqual(prior([lot(1, 10, 2), lot(2, 26, 9)], { 5: 6, 1: 3 }), { 1: 3, 2: 6 });
  });
  await test('Đếm lại 10 → 3: phần 7 đã bán không bị trừ sang dòng khác', () => {
    const a = lot(1, 3, 5); trackShelfRecount(a, 10, 0);
    a.countDrops[0].t = D(2); delete a.countDrops[0].b; a.countedAt = a.lastScannedAt = at(2); delete a.qtyDropDay; // coi như đếm lại 2 ngày trước
    assert.strictEqual(a.countDrops[0].f, D(5)); assert.strictEqual(a.countDrops[0].q, 7);
    assert.deepStrictEqual(prior([a, lot(2, 20, 9)], { 4: 4, 3: 3, 1: 1 }), { 1: 1, 2: 0 });
  });
  await test('Dòng đã bán hết nhận phần của nó, dòng còn lại chỉ gánh phần dư', () => {
    const a = lot(1, 0, 5); trackShelfRecount(a, 10, 0, true);
    assert.deepStrictEqual(prior([a, lot(2, 20, 9)], { 3: 6, 2: 6 }), { 1: 10, 2: 2 });
  });
  await test('Dữ liệu cũ chưa có countDrops: dựng từ soldOutQty/soldOutAt', () => {
    const a = lot(1, 0, 3, { soldOutAt: at(3), soldOutQty: 6 });
    assert.deepStrictEqual(prior([a, lot(2, 20, 9)], { 3: 8, 2: 1 }), { 2: 3 });
  });
  await test('Đếm nhiều lần mỗi ngày trong nhiều ngày: không mất lần đếm nào', () => {
    const RealDate = Date, a = lot(1, 100, 10);
    for (let n = 10; n >= 1; n--) for (let i = 0; i < 3; i++) {
      const now = new RealDate(); now.setDate(now.getDate() - n); now.setHours(10 + i, 0, 0, 0);
      global.Date = class extends RealDate { constructor(...x) { super(...(x.length ? x : [now.getTime()])); } };
      try { const prev = a.quantity; a.quantity = prev - 2; trackShelfRecount(a, prev, i * 2 + 2); a.lastScannedAt = formatCreatedAt(new RealDate(now)); } finally { global.Date = RealDate; }
    }
    const sales = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, 6]));
    assert.strictEqual(prior([a, lot(2, 10, 11)], sales)[2], 0);
  });
  await test('Đếm lại hôm nay rồi bán hết (tự đánh dấu hoặc bấm tay): Còn Lại của dòng khác không đổi', () => {
    const left = (recs, sold) => computeShelfSalesAllocationByRecordId(recs, { M: sold }, computePriorSold(recs, days({ 1: 5 }))).get(2).remainingToday;
    for (const auto of [true, false]) {
      const a = lot(1, 5, 4); trackShelfRecount(a, 10, 0); a.lastScannedAt = formatCreatedAt(new Date());
      const b = lot(2, 9, 4), before = left([a, b], 6);
      const gone = { ...a, quantity: 0 }; trackShelfRecount(gone, 5, 6, auto);
      assert.strictEqual(left([gone, b], 6), before, 'auto=' + auto);
    }
    const c = lot(1, 0, 4); trackShelfRecount(c, 5, 4, false); // chưa đếm lại: 5 cái đã bán hôm qua
    assert.strictEqual(left([c, lot(2, 9, 4)], 4), 5);
  });
  await test('Hai mã hàng chung mã vạch: mỗi mã trừ đúng dòng của mình', () => {
    const a = lot(1, 9, 5, { maHang: 'A', maVach: 'V' }), b = lot(2, 9, 5, { maHang: 'B', maVach: 'V' });
    assert.deepStrictEqual(prior([a, b], { 2: { A: 2, B: 5 } }), { 1: 2, 2: 5 });
  });
  await test('Ghép với số bán hôm nay: dòng đã hết vì các ngày trước thì hôm nay sang dòng kế', () => {
    const recs = [lot(1, 4, 9), lot(2, 26, 9)];
    const p = computePriorSold(recs, days({ 1: 6 }));
    const a = computeShelfSalesAllocationByRecordId(recs, { M: 3 }, p);
    assert.deepStrictEqual([a.get(1).remainingToday, a.get(2).remainingToday], [0, 21]);
  });
  await test('Sửa hạn/ghi chú không phải đếm lại: vẫn trừ từ lúc đếm cũ; đếm lại thì trừ từ đầu', () => {
    const admin = { username: 'a', name: 'A', perms: { admin: true } };
    const note = applyShelfRecordEdit(lot(1, 15, 4), { quantity: 15, note: 'x', expiryDate: '2027-05-05' }, admin, [], { M: 1 });
    assert.strictEqual(note.countedAt, at(4)); assert.notStrictEqual(note.lastScannedAt, at(4));
    assert.deepStrictEqual(prior([note], { 2: 6 }), { 1: 6 });
    const again = applyShelfRecordEdit(note, { quantity: 15 }, admin, [], { M: 1 });
    assert.deepStrictEqual(prior([again], { 2: 6 }), { 1: 0 });
    const fresh = lot(1, 5, 0); markShelfNewCount(fresh, 3);
    assert.deepStrictEqual(prior([fresh], { 1: 6 }), { 1: 0 });
  });

  const { syncDailySalesHistory } = require('../jobs/salesQuantityDailySync');
  const RealDate = Date;
  let clock = new RealDate(2026, 11, 24, 10, 0).getTime();
  global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } };
  const rows = [{ maDiem: '001', maHang: 'M', soLuongBan: 2 }, { maDiem: '001', maHang: 'M', soLuongBan: 3 }, { maDiem: '268', maHang: 'N', soLuongBan: 1 }, null, { maDiem: '', maHang: 'Z' }];
  await test('Chưa chạy schema.sql → không gọi đối tác', async () => {
    fake.tableMissing = true; await syncDailySalesHistory(); fake.tableMissing = false;
    assert.strictEqual(fake.calls.length, 0);
  });
  await test('Lấy bù 30 ngày, gần nhất trước, 2 ngày mỗi lượt, mỗi ngày lấy đúng 1 lần, xong thì dừng', async () => {
    fake.reply = () => rows;
    await syncDailySalesHistory();
    assert.deepStrictEqual(fake.calls, ['2026-12-23', '2026-12-22']);
    assert.deepStrictEqual(fake.saved[0], ['2026-12-23', { '001': { M: 5 }, 268: { N: 1 } }]);
    for (let i = 0; i < 20; i++) { clock += 300000; await syncDailySalesHistory(); }
    assert.strictEqual(fake.calls.length, 30); assert.strictEqual(new Set(fake.calls).size, 30);
    assert.strictEqual(fake.calls.at(-1), '2026-11-24'); assert.deepStrictEqual(fake.deleted, ['2026-10-23']);
  });
  await test('Qua nửa đêm lấy hôm qua, sau 6h sáng lấy lại 1 lần cho đủ', async () => {
    fake.calls = []; clock = new RealDate(2026, 11, 25, 0, 5).getTime();
    await syncDailySalesHistory(); clock += 300000; await syncDailySalesHistory();
    assert.deepStrictEqual(fake.calls, ['2026-12-24']);
    clock = new RealDate(2026, 11, 25, 6, 5).getTime(); await syncDailySalesHistory(); clock += 300000; await syncDailySalesHistory();
    assert.deepStrictEqual(fake.calls, ['2026-12-24', '2026-12-24']);
  });
  await test('Đối tác trả rỗng → không ghi là đã đủ, thử lại sau; lỗi → nghỉ 30 phút', async () => {
    fake.calls = []; fake.saved = []; fake.done.delete('2026-12-20'); fake.reply = () => [];
    await syncDailySalesHistory(); clock += 300000; await syncDailySalesHistory();
    assert.deepStrictEqual(fake.calls, ['2026-12-20']); assert.strictEqual(fake.saved.length, 0);
    clock += 7 * 3600000; fake.reply = () => { throw new Auth('403'); };
    const err = console.error; console.error = () => {};
    await syncDailySalesHistory(); clock += 300000; await syncDailySalesHistory(); console.error = err;
    assert.strictEqual(fake.calls.length, 2);
    clock += 1800000; fake.reply = () => rows; await syncDailySalesHistory();
    assert.strictEqual(fake.saved[0][0], '2026-12-20');
  });
  global.Date = RealDate;
  console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed ====`);
  process.exit(failed ? 1 : 0);
})();
