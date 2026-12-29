// v33.44 — quy tắc máy chủ: phiên bản tài liệu, nhận đồng phục thiếu hỏng, hao hụt kho trung tâm, giờ đã qua.
'use strict';
const assert = require('assert'), RA = require('../lib/recordActions'), UR = require('../lib/uniformCentralRegistration'), { pastStartError } = require('../lib/bookingTime');
const { validateAndPrepareCreate } = require('../lib/createValidation');
let ok = 0, bad = 0; const test = (n, fn) => { try { fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 5).join('\n')}`); } };
const AD = { username: 'ad', name: 'AD', dept: 'HC', perms: { admin: true } };
test('Tài liệu: bản cũ đang phát hành được tìm đúng họ, ngừng và giữ người xem cũ; không phát hành ngược bản cũ', () => {
  const docs = [{ id: 1, versionNumber: 1, ver: 'v1.0', published: true, publishScope: { ho: true } }, { id: 2, rootDocId: 1, versionNumber: 2, ver: 'v2.0', published: false }, { id: 3, rootDocId: 1, versionNumber: 3, ver: 'v3.0', published: true }, { id: 9, versionNumber: 1, published: true }];
  assert.deepStrictEqual(RA.olderPublished(docs[2], docs).map(d => d.id), [1]); assert.deepStrictEqual(RA.olderPublished(docs[0], docs), []);
  assert.throws(() => RA.assertNoNewerPublished(docs[1], docs), /v3\.0\) đang phát hành/); RA.assertNoNewerPublished(docs[2], docs);
  const old = RA.supersedeDoc(AD, docs[0], docs[2]); assert.strictEqual(old.published, false); assert.deepStrictEqual(old.lastPublishScope, { ho: true }); assert.strictEqual(old.publishScope, undefined); assert.match(old.history[0].comment, /v3\.0/);
});
const GD = { username: 'gd', name: 'GD', dept: 'ST', perms: { uniformStoreManage: true } }, HC = { username: 'hc', name: 'HC', dept: 'HC', perms: { uniformManage: true } };
const reg = (o = {}) => ({ id: 1, dept: 'ST', status: 'ALLOCATED', adjustedItems: [{ name: 'Áo', size: 'M', qty: 10 }, { name: 'Quần', size: 'L', qty: 4 }], ...o });
const stock = [{ name: 'Áo', size: 'M', qty: 20 }, { name: 'Quần', size: 'L', qty: 4 }], avail = (r, s = stock) => UR.computeUniformCentralStock(s, [r]).get('Áo|||M').available;
test('Đồng phục: nhận thiếu, hỏng chỉ cộng số tốt; Hành Chính trả về kho hoặc hao hụt', () => {
  const items = [{ name: 'Áo', size: 'M', received: 7, damaged: 1 }, { name: 'Quần', size: 'L', received: 4 }];
  assert.throws(() => UR.receiveUniformRegistration(GD, reg(), { items }), /ghi chú/); assert.throws(() => UR.receiveUniformRegistration(GD, reg(), { items: [{ name: 'Áo', size: 'M', received: 10, damaged: 1 }, items[1]], note: 'x' }), /vượt số cấp/);
  assert.throws(() => UR.receiveUniformRegistration(GD, reg(), { items: [items[0]], note: 'x' }), /Thiếu số nhận/); assert.throws(() => UR.receiveUniformRegistration(GD, reg(), { items: [{ ...items[0], received: -1 }, items[1]], note: 'x' }), /số nguyên/);
  const r = UR.receiveUniformRegistration(GD, reg(), { items, note: 'Thùng rách' });
  assert.deepStrictEqual(UR.receivedItemsOf(r).map(x => x.qty), [7, 4]); assert.deepStrictEqual(r.discrepancies, [{ name: 'Áo', size: 'M', damaged: 1, missing: 2 }]); assert.strictEqual(avail(r), 10, 'chưa xử lý thì chưa về kho');
  assert.throws(() => UR.resolveDiscrepancy(GD, r, {}), /Hành Chính/); assert.throws(() => UR.resolveDiscrepancy(HC, structuredClone(r), { items: [{ name: 'Áo', size: 'M', returned: 4 }] }), /từ 0 đến 3/);
  UR.resolveDiscrepancy(HC, r, { items: [{ name: 'Áo', size: 'M', returned: 2 }] }); assert.strictEqual(r.discrepancies[0].writtenOff, 1); assert.strictEqual(avail(r), 12); assert.throws(() => UR.resolveDiscrepancy(HC, r, {}), /đang chờ/);
  const full = UR.receiveUniformRegistration(GD, reg()); assert.strictEqual(full.discrepancies, undefined); assert.strictEqual(UR.receivedItemsOf(full), full.adjustedItems);
  const none = UR.receiveUniformRegistration(GD, reg(), { items: [{ name: 'Áo', size: 'M', received: 0 }, { name: 'Quần', size: 'L', received: 0 }], note: 'Mất cả thùng' }); assert.deepStrictEqual(UR.receivedItemsOf(none), []);
});
test('Đồng phục: gửi kèm số nhận giả lúc đăng ký thì bị bỏ; hai dòng trùng được gộp', () => {
  const user = { username: 'dk', name: 'DK', dept: 'ST', perms: { uniformRegister: true, uniformStoreManage: true } }, period = { id: 5, name: 'K', regStatus: 'OPEN', catalogItems: [{ name: 'Áo', size: 'M' }] };
  const fake = { receivedItems: [{ name: 'Áo', size: 'M', qty: 9999 }], discrepancies: [{ name: 'Áo', size: 'M', returned: 500 }], discrepancyStatus: 'OPEN' };
  const rec = validateAndPrepareCreate('uniformRegistrations', { periodId: 5, items: [{ name: 'Áo', size: 'M', qty: 2 }], ...structuredClone(fake) }, user, [], { uniformRegPeriods: [period], uniformCatalog: [{ name: 'Áo', sizes: ['M'] }] });
  for (const k of Object.keys(fake)) assert.strictEqual(rec[k], undefined, k);
  const r = UR.receiveUniformRegistration(GD, reg({ ...structuredClone(fake), adjustedItems: [{ name: 'Áo', size: 'M', qty: 2 }] }), {}); assert.deepStrictEqual(UR.receivedItemsOf(r).map(x => x.qty), [2]); assert.strictEqual(avail(r), 18);
  const dup = UR.receiveUniformRegistration(GD, reg({ adjustedItems: [{ name: 'Áo', size: 'M', qty: 5 }, { name: 'Áo', size: 'M', qty: 3 }] }), { items: [{ name: 'Áo', size: 'M', received: 8 }] }); assert.deepStrictEqual(UR.receivedItemsOf(dup).map(x => x.qty), [8]);
});
test('Đồng phục: ghi hao hụt kho trung tâm không quá số còn lại; xoá dòng nhập không làm âm kho', () => {
  const r = reg({ status: 'RECEIVED' }), loss = (qty, o = {}) => UR.buildCentralLoss(HC, { name: 'Áo', size: 'M', qty, reason: 'Mất', ...o }, stock, [r]);
  assert.throws(() => loss(11), /chỉ còn 10/); assert.throws(() => loss(1, { reason: 'x' }), /lý do/); assert.throws(() => loss(1, { reason: 'Khác' }), /ghi rõ/); assert.throws(() => loss(0), /lớn hơn 0/); assert.throws(() => UR.buildCentralLoss(GD, {}, stock, []), /quyền/);
  const l = loss(10); assert.strictEqual(l.qty, -10); const all = [...stock, l]; assert.strictEqual(avail(r, all), 0);
  assert.throws(() => UR.assertStockInDeletable(all[0], all, [r]), /Không thể xoá/); UR.assertStockInDeletable(l, all, [r]);
});
test('Giờ đã qua: cho trễ 15 phút; chặn lúc tạo, đổi giờ, gửi lại', () => {
  const at = m => new Date(Date.now() + (m + 7 * 60) * 60000).toISOString().slice(0, 16); // giờ Việt Nam
  assert.strictEqual(pastStartError(at(-10), 'Giờ'), null); assert.match(pastStartError(at(-20), 'Giờ'), /đã qua/); assert.strictEqual(pastStartError(at(60), 'Giờ'), null);
  const car = m => validateAndPrepareCreate('carRegs', { code: 'X', dept: 'HC', startTime: at(m), endTime: at(600), passengerCount: 1, routePoints: ['A', 'B'] }, AD, [], { users: [AD], formTemplates: {} });
  assert.ok(car(5)); assert.throws(() => car(-60), /Giờ xuất phát đã qua/);
  const draft = { creator: 'ad', status: 'DRAFT', startTime: at(-60), endTime: at(60) };
  assert.throws(() => RA.submitCarRegDraft(AD, { ...draft }), /gửi lại/); assert.throws(() => RA.editCarRegDraft({ startTime: at(-50) }, AD, { ...draft }, {}), /đã qua/);
  assert.ok(RA.editCarRegDraft({ purpose: 'x', startTime: draft.startTime }, AD, { ...draft }, {}), 'không đổi giờ thì sửa được'); assert.ok(RA.submitCarRegDraft(AD, { ...draft, startTime: at(30) }));
});
console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
