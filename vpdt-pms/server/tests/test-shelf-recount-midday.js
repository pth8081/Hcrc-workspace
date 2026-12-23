// tests/test-shelf-recount-midday.js — v32.73: đếm lại hàng giữa ngày thì chỉ trừ phần bán SAU lúc đếm.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
const { formatCreatedAt, trackShelfRecount, markShelfNewCount, soldAtCountOf } = require('../lib/shelfRecordUpsert');
const { computeShelfSalesAllocationByRecordId, isShelfRecordCreatedToday } = require('../lib/shelfSalesAllocation');
const { parseVNDateTime } = require('../lib/recordActions');

// Bản client: lấy đúng các hàm trong module-vanhanh.js ra chạy, để 2 bản không lệch nhau.
const src = fs.readFileSync(path.join(__dirname, '../public/js/module-vanhanh.js'), 'utf8');
const fnSrc = (name) => { const i = src.indexOf(`\nfunction ${name}(`); assert(i >= 0, name); return src.slice(i, src.indexOf('\n}\n', i) + 3); };
const ctx = { DB: {}, parseVNDateTime, isShelfRecordCreatedToday, getEffectiveShelfDept: () => 'X' };
vm.createContext(ctx);
vm.runInContext(['toShelfIsoDateOnly', 'shelfItemsForOwnStore', 'shelfSoldQtyOrNull', 'shelfSoldOutQtySince', 'groupShelfRecordsBySameProduct', 'sortShelfLotsForSales', 'allocateShelfLots', 'computeShelfSalesAllocationByRecordId', 'computeShelfReportSalesByRecordId'].map(fnSrc).join('\n'), ctx);

const admin = { username: 'a', name: 'A', perms: { admin: true } };
const OLD = '08:00:00 01/01/2026';
const lot = (id, quantity, exp = '2027-01-0' + id, extra) => ({ id, dept: 'X', maHang: 'M', maVach: '', quantity, expiryDate: exp, createdAt: OLD, lastScannedAt: OLD, ...extra });
const edit = (r, body, sold) => applyShelfRecordEdit(r, body, admin, [], sold === null ? null : { M: sold });
const alloc = (records, sold) => {
  const server = computeShelfSalesAllocationByRecordId(records, { M: sold });
  ctx.DB.shelfRecords = records;
  const client = ctx.computeShelfSalesAllocationByRecordId('X', { M: sold });
  assert.deepStrictEqual(JSON.stringify([...client]), JSON.stringify([...server]), 'client và server phải ra cùng kết quả');
  const report = ctx.computeShelfReportSalesByRecordId(new Map([['X', new Map([['M', sold]])]]));
  const sum = Math.round([...report.values()].reduce((a, b) => a + b, 0) * 1000) / 1000;
  assert.strictEqual(sum, Math.round(sold * 1000) / 1000, 'Báo Cáo: cộng các dòng phải bằng tổng bán');
  return Object.fromEntries([...server].map(([id, v]) => [id, `${v.soldToday}/${v.remainingToday}`]));
};
const SYSTEM = { username: 'system', name: 'S', perms: { admin: true } };
// Mô phỏng jobs/shelfAutoSoldOut.js: dòng còn hàng mà Còn Lại <= 0 thì ghi về 0.
const runJob = (recs, sold) => { const a = computeShelfSalesAllocationByRecordId(recs, { M: sold }); return recs.map(r => (r.quantity > 0 && a.get(r.id)?.remainingToday <= 0 ? applyShelfRecordEdit(r, { quantity: 0 }, SYSTEM, [], { M: sold }) : r)); };
const NOW = formatCreatedAt(new Date());
const fresh = (id, quantity, sold, exp) => { const r = lot(id, quantity, exp, { createdAt: NOW, lastScannedAt: NOW }); markShelfNewCount(r, sold === null ? undefined : sold); return r; };
let passed = 0, failed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log(`PASS: ${name}`); } catch (e) { failed++; console.log(`FAIL: ${name}\n  -> ${e.message}`); } };

test('Kệ 10, bán 7, đếm lại còn 3: vẫn còn 3, bán thêm 2 thì còn 1', () => {
  const a = edit(lot(1, 10), { quantity: 3 }, 7);
  assert.deepStrictEqual(alloc([a], 7), { 1: '7/3' });
  assert.deepStrictEqual(alloc([a], 9), { 1: '9/1' });
  assert.deepStrictEqual(alloc([a], 10), { 1: '10/0' });
});
test('Số bán BRGMART trễ hơn lúc đếm: phần đã nằm trong lần đếm không bị trừ lại', () => {
  const a = edit(lot(1, 10), { quantity: 3 }, 5);
  assert.deepStrictEqual(alloc([a], 7), { 1: '7/3' });
});
test('Chưa có số bán lúc đếm: vẫn không trừ lại phần đã giảm', () => {
  const a = edit(lot(1, 10), { quantity: 3 }, null);
  assert.strictEqual('qtyCountBase' in a, false);
  assert.deepStrictEqual(alloc([a], 7), { 1: '7/3' });
});
test('v32.86 Ghi nhận MỚI 20 lúc đã bán 8, cuối ngày bán 13: còn 15', () => {
  const b = fresh(2, 20, 8);
  assert.deepStrictEqual(alloc([b], 8), { 2: '0/20' });
  assert.deepStrictEqual(alloc([b], 13), { 2: '5/15' });
});
test('v32.86 Có lô cũ: phần bán trước lúc ghi nhận trừ vào lô cũ', () => {
  assert.deepStrictEqual(alloc([lot(1, 10), fresh(2, 20, 8)], 13), { 1: '8/2', 2: '5/15' });
});
test('v32.86 Bán sau vượt số mới: hết dòng mới rồi mới trừ tiếp lô cũ', () => {
  assert.deepStrictEqual(alloc([lot(1, 10), fresh(2, 3, 2)], 9), { 1: '6/4', 2: '3/0' });
});
test('v32.86 Nhiều dòng mới cùng mã: phần bán sau lúc ghi nhận chỉ trừ một lần', () => {
  assert.deepStrictEqual(alloc([lot(1, 10, '2028-01-01'), fresh(2, 20, 8), fresh(3, 20, 8)], 13), { 1: '8/2', 2: '5/15', 3: '0/20' });
  assert.deepStrictEqual(alloc([lot(1, 10, '2028-01-01'), fresh(2, 5, 8), fresh(3, 5, 8)], 13), { 1: '8/2', 2: '5/0', 3: '0/5' });
  assert.deepStrictEqual(alloc([fresh(2, 5, 8), fresh(3, 5, 8)], 13), { 2: '5/0', 3: '0/5' });
});
test('v32.86 Hai dòng mới ghi nhận ở hai thời điểm', () => {
  assert.deepStrictEqual(alloc([lot(1, 10, '2028-01-01'), fresh(2, 10, 2, '2027-05-01'), fresh(3, 10, 6, '2027-02-01')], 9), { 1: '2/8', 2: '4/6', 3: '3/7' });
});
test('v32.86 Dòng mới được đếm lại: phần đã nằm trong lần đếm không trừ sang dòng mới khác', () => {
  const b = edit(fresh(2, 20, 8), { quantity: 15 }, 12);
  assert.strictEqual(alloc([b, fresh(3, 20, 8)], 12)[3], '0/20');
});
test('v32.86 Dòng mới giảm nhiều hơn số bán, hoặc bấm Bán Hết: phần bán trước lúc ghi nhận vẫn của dòng cũ', () => {
  assert.deepStrictEqual(alloc([lot(1, 10), edit(fresh(2, 20, 8), { quantity: 10 }, 12)], 12), { 1: '8/2', 2: '4/10' });
  assert.deepStrictEqual(alloc([lot(1, 10), edit(fresh(2, 20, 8), { quantity: 0 }, 10)], 13), { 1: '8/2', 2: '5/0' });
});
test('v32.86 Gửi lại từ hàng đợi mất mạng: dùng số bán lúc ĐẾM, không dùng lúc gửi', () => {
  const now = new Date().toISOString(), r = { maHang: 'M' };
  assert.strictEqual(soldAtCountOf(r, { M: 18 }, { queuedAt: now, soldAtCount: 3 }), 3);
  assert.strictEqual(soldAtCountOf(r, { M: 18 }, { queuedAt: now, soldAtCount: 99 }), 18);
  for (const off of [{ queuedAt: now, soldAtCount: null }, { queuedAt: now, soldAtCount: '3' }, { soldAtCount: 3 }, { queuedAt: '2026-01-01T05:00:00Z', soldAtCount: 3 }]) assert.strictEqual(soldAtCountOf(r, { M: 18 }, off), undefined);
  assert.strictEqual(soldAtCountOf(r, null, { queuedAt: now, soldAtCount: 3 }), undefined);
  assert.strictEqual(soldAtCountOf(r, { M: 18 }, null), 18);
});
test('v32.86 Job chạy lại với cùng số bán không xoá thêm dòng nào', () => {
  let r = [edit(lot(1, 6, '2027-01-01'), { quantity: 5 }, 4), fresh(2, 3, 6), lot(3, 10, '2027-09-01')];
  const first = alloc(r, 11); r = runJob(r, 11);
  assert.deepStrictEqual(alloc(r, 11), first);
  assert.deepStrictEqual(runJob(r, 11).map(x => x.quantity), r.map(x => x.quantity));
});
test('v32.86 Ghi nhận lại sau khi job đánh dấu bán hết: số vừa đếm không bị trừ phần cũ', () => {
  const [a] = runJob([lot(1, 5)], 7); assert.strictEqual(a.quantity, 0);
  assert.deepStrictEqual(alloc([edit(a, { quantity: 6 }, 7)], 9), { 1: '9/4' });
});
test('v32.86 Chưa có số bán lúc ghi nhận: tính như cũ (trừ cả ngày)', () => {
  const b = fresh(2, 20, null); assert.strictEqual('qtyCountBase' in b, false);
  assert.deepStrictEqual(alloc([b], 13), { 2: '13/7' });
});
test('v32.86 Dòng mới được đếm lại/bổ sung trong ngày: không nhận phần bán trước lúc ghi nhận', () => {
  const up = edit(fresh(2, 20, 8), { quantity: 25 }, 12);
  assert.deepStrictEqual(alloc([lot(1, 10), up], 13), { 1: '8/2', 2: '5/24' });
  const same = edit(fresh(2, 20, 8), { quantity: 20 }, 12);
  assert.deepStrictEqual(alloc([lot(1, 10), same], 12), { 1: '8/2', 2: '4/20' });
});
test('v32.86 Sang ngày sau: mốc hôm qua hết tác dụng', () => {
  const b = { ...fresh(2, 20, 8), qtyDropDay: '2026-01-01', createdAt: OLD, lastScannedAt: OLD };
  assert.deepStrictEqual(alloc([b], 5), { 2: '5/15' });
  const again = edit(b, { quantity: 18 }, 5); assert.strictEqual('qtyNewBase' in again, false);
});
test('Đếm lại ít giảm hơn số bán: phần chênh trừ sang dòng khác', () => {
  const a = edit(lot(1, 10), { quantity: 5 }, 7);
  assert.deepStrictEqual(alloc([a, lot(2, 6)], 7), { 1: '5/5', 2: '2/4' });
});
test('Bổ sung hàng (10 → 12 sau khi bán 7): giữ 12, không đổ số bán sang dòng khác', () => {
  const a = edit(lot(1, 10), { quantity: 12 }, 7);
  assert.deepStrictEqual(alloc([a, lot(2, 5)], 7), { 1: '7/12', 2: '0/5' });
  assert.deepStrictEqual(alloc([a, lot(2, 5)], 9), { 1: '9/10', 2: '0/5' });
});
test('Bán hết rồi nhập lại 8, bán thêm 4: còn 4', () => {
  const a = edit(edit(lot(1, 10), { quantity: 0 }, 10), { quantity: 8 }, 10);
  assert.deepStrictEqual(alloc([a], 14), { 1: '14/4' });
});
test('Đếm tăng khi đã bán vượt số cũ: không trừ nhầm sang dòng chưa đếm', () => {
  const a = edit(lot(1, 2), { quantity: 7 }, 5);
  assert.deepStrictEqual(alloc([a, lot(2, 3)], 5), { 1: '5/7', 2: '0/3' });
});
test('Xem khoảng "hôm nay → hôm nay" ra đúng như Bán Hôm Nay', () => {
  ctx.DB.shelfRecords = [edit(lot(1, 10), { quantity: 3 }, 7), lot(2, 5)];
  const today = ctx.toShelfIsoDateOnly(new Date());
  assert.strictEqual(JSON.stringify([...ctx.computeShelfSalesAllocationByRecordId('X', { M: 9 }, today)]), JSON.stringify([...ctx.computeShelfSalesAllocationByRecordId('X', { M: 9 })]));
});
test('Đếm nhiều lần trong ngày', () => {
  const a = edit(edit(lot(1, 10), { quantity: 6 }, 4), { quantity: 3 }, 7);
  assert.deepStrictEqual(alloc([a], 8), { 1: '8/2' });
});
test('Chỉ sửa ghi chú/hạn dùng (form gửi kèm số lượng cũ) không tính là đếm lại', () => {
  const a = edit(lot(1, 10), { quantity: 10, expiryDate: '2027-01-01', note: 'x' }, 7);
  assert.strictEqual(a.qtyDropDay, undefined);
  assert.deepStrictEqual(alloc([a], 7), { 1: '7/3' });
});
test('Bấm Cập Nhật đúng số cũ = xác nhận còn đủ', () => {
  const a = edit(lot(1, 10), { quantity: 10 }, 7);
  assert.deepStrictEqual(alloc([a], 7), { 1: '7/10' });
});
test('Dấu đếm của hôm qua không ảnh hưởng hôm nay; chưa đếm lại thì tính như cũ', () => {
  const a = lot(1, 10, '2027-01-01', { qtyDropDay: '2026-01-01', qtyDropSum: 50, qtyCountBase: 40 });
  assert.deepStrictEqual(alloc([a], 7), { 1: '7/3' });
  assert.deepStrictEqual(alloc([lot(1, 4), lot(2, 26)], 6), { 1: '4/0', 2: '2/24' });
});
test('Ngẫu nhiên 3.000 ca: hai bản khớp, tổng Báo Cáo đúng, Còn Lại không âm và không vượt số ghi nhận', () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 3000; i++) {
    let recs = Array.from({ length: 1 + rnd(4) }, (_, k) => (rnd(3) ? lot(k + 1, rnd(12)) : fresh(k + 1, rnd(12), 0)));
    let sold = 0;
    for (let s = 0; s < 4; s++) { sold += rnd(6) / (rnd(3) ? 1 : 4); const k = rnd(recs.length); if (!rnd(4)) recs.push(fresh(recs.length + 1, rnd(12), sold)); if (rnd(2)) recs[k] = edit(recs[k], { quantity: rnd(12) }, rnd(5) ? sold : null); }
    const before = alloc(recs, sold), done = runJob(recs, sold), after = alloc(done, sold);
    assert.deepStrictEqual(after, before, 'job chạy xong mà cách chia đổi: ' + JSON.stringify([recs, sold]));
    if (rnd(2)) recs = done;
    sold += rnd(5);
    const out = alloc(recs, sold);
    recs.filter(r => r.qtyNewBase !== undefined).forEach(({ qtyNewBase: b }) => { // không phần bán nào bị trừ hai lần
      const taken = recs.filter(r => r.qtyNewBase >= b && out[r.id]).reduce((n, r) => n + Number(out[r.id].split('/')[0]), 0);
      assert(taken <= sold - b + 0.002, `mốc ${b}: ` + JSON.stringify([recs, sold, out]));
    });
    recs.forEach(r => { if (out[r.id]) { const rem = Number(out[r.id].split('/')[1]); assert(rem >= 0 && rem <= r.quantity, JSON.stringify([recs, sold, out])); } });
  }
});
test('Ghi Nhận lại qua form (upsert) dùng cùng cách tính', () => {
  const r = lot(1, 3); trackShelfRecount(r, 10, 7);
  assert.deepStrictEqual(alloc([r], 7), { 1: '7/3' });
  assert.ok(formatCreatedAt(new Date()));
});
console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed${failed ? `, ${failed} FAILED` : ''} ====`);
process.exit(failed ? 1 : 0);
