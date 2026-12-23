// tests/test-uniform-slip-codes.js — mã phiếu tự động + thu hồi/báo hỏng theo phiếu đã cấp (v32.65).
// Gọi HTTP thật vào routes/records.js, lưu trữ in-memory. Chạy: node tests/test-uniform-slip-codes.js
'use strict';
const assert = require('assert');
const path = require('path');
const http = require('http');
const express = require('express');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}
function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
}

const STORE = {};
const APP = {};
const TRASH = {};
const locks = [];
stubModule('lib/recordStore', {
  MIGRATED_COLLECTIONS: new Set(),
  getAllForCollection: async c => JSON.parse(JSON.stringify(STORE[c] || [])),
  getAllForCollectionCached: async c => JSON.parse(JSON.stringify(STORE[c] || [])),
  getTrashItems: async c => TRASH[c] || [],
  withAppLock: async (key, fn) => { locks.push(key); return fn(); },
  deleteRecordForCollection: async (c, id, guard) => { guard(STORE[c].find(x => x.id === id)); STORE[c] = STORE[c].filter(x => x.id !== id); },
  insertRecord: async (c, r) => { STORE[c].push(r); return r; },
  withLockedRecordForCollection: async (c, id, fn) => {
    const i = STORE[c].findIndex(x => x.id === id);
    STORE[c][i] = await fn(STORE[c][i]);
    return STORE[c][i];
  }
});
stubModule('lib/systemLogStore', { insertSystemLog: async e => e, querySystemLogs: async () => ({ items: [], total: 0 }) });
const A = 'Siêu Thị A', B = 'Siêu Thị B';
const USERS = [
  { username: 'gd_a', name: 'GĐ A', dept: A, perms: { uniformStoreManage: true }, active: true },
  { username: 'gd_b', name: 'GĐ B', dept: B, perms: { uniformStoreManage: true }, active: true },
  { username: 'BL2625', name: 'Chị Liên', dept: A, perms: {}, active: true },
  { username: 'qtri', name: 'Quản Trị', dept: B, perms: { admin: true }, active: true },
  { username: 'an.nv', name: 'Anh An', dept: A, perms: {}, active: true }
];
stubModule('lib/appData', {
  getAppDataValue: async k => APP[k] ?? null,
  getAllAppData: async () => ({ users: USERS }),
  withLockedAppDataValue: async (k, fn) => fn(null)
});
let CURRENT = 'gd_a';
stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const u = USERS.find(x => x.username === CURRENT);
    req.user = { username: u.username, name: u.name }; req.freshUser = u; req.allUsers = USERS; next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});
const recordRoutes = require('../routes/records');
const slipLib = require('../lib/uniformSlip');
const { computeUniformStock, computeUniformStockBreakdown, computeAllEmployeeUniformHoldings } = require('../lib/recordActions');
const { backfillUniformSlipCodes } = require('../jobs/uniformSlipCodeBackfill');

const T0 = Date.UTC(2026, 11, 20, 20, 0, 0); // 03:00 ngày 21/12/2026 giờ Việt Nam
const AO = { name: 'Áo nam', size: 'L' }, QUAN = { name: 'Quần', size: '32' };
function reset() {
  Object.assign(STORE, {
    uniformPeriods: [{ id: 1, allocations: [A, B].map((dept, i) => ({ id: i + 1, dept, status: 'CONFIRMED', items: [{ ...AO, qty: 100 }, { ...QUAN, qty: 100 }] })) }],
    uniformIssuances: [], uniformStockAdjustments: [], uniformTransfers: []
  });
  Object.assign(APP, { storeExternalCodes: { [A]: '004, 104', [B]: '010' }, employeeProfiles: [{ username: 'an.nv', employeeCode: 'BL0777' }] });
  delete TRASH.uniformIssuances; delete TRASH.uniformStockAdjustments;
  USERS.forEach(u => { u.active = true; });
  USERS[2].dept = A; CURRENT = 'gd_a';
}
const today = slipLib.slipDatePart(Date.now());

async function main() {
  const app = express();
  app.use(express.json());
  app.use('/api/records', recordRoutes);
  const server = http.createServer(app);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const post = async (url, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/records/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const issue = (employeeUsername, items, extra) => post('uniformIssuances/create', { employeeUsername, items, ...extra });
  const adjust = body => post('uniformStockAdjustments/create', { source: 'EMPLOYEE', outcome: 'TON', reason: 'x', ...body });
  const stockOf = (dept, it) => computeUniformStock(STORE.uniformPeriods, dept, STORE.uniformIssuances, STORE.uniformStockAdjustments, []).get(`${it.name}|||${it.size}`).stock;

  try {
    await test('Mã cấp phát: HCRC_<Mã Điểm đầu tiên>_<mã NV>_<ngày>_CP<n>, đánh số riêng từng người, bỏ mã client gửi', async () => {
      reset();
      const r1 = await issue('BL2625', [{ ...AO, qty: 2 }], { code: 'TU-GO' });
      const r2 = await issue('BL2625', [{ ...AO, qty: 1 }]);
      const r3 = await issue('an.nv', [{ ...AO, qty: 1 }]);
      assert.strictEqual(r1.item.code, `HCRC_004_BL2625_${today}_CP1`);
      assert.strictEqual(r2.item.code, `HCRC_004_BL2625_${today}_CP2`);
      assert.strictEqual(r3.item.code, `HCRC_004_BL0777_${today}_CP1`, 'lấy mã nhân viên trong Hồ Sơ Nhân Sự');
      assert.ok(locks.includes(`uniform_store:${A}`));
    });
    await test('Siêu thị chưa khai Mã Điểm -> 400 rõ ràng, không ghi gì', async () => {
      reset(); APP.storeExternalCodes = {};
      const r = await issue('BL2625', [{ ...AO, qty: 1 }]);
      assert.strictEqual(r.status, 400); assert.match(r.error, /Mã Điểm/);
      assert.strictEqual(STORE.uniformIssuances.length, 0);
    });
    await test('Thu hồi nhiều món theo đúng phiếu -> 1 phiếu _TH1, trừ đúng phiếu, tồn kho cộng lại', async () => {
      reset();
      const p1 = (await issue('BL2625', [{ ...AO, qty: 3 }, { ...QUAN, qty: 2 }])).item;
      await new Promise(r => setTimeout(r, 3));
      const p2 = (await issue('BL2625', [{ ...AO, qty: 1 }])).item;
      const r = await adjust({ issuanceId: p2.id, items: [{ ...AO, qty: 1 }] });
      assert.strictEqual(r.item.code, `${p2.code}_TH1`);
      assert.strictEqual(r.item.issuanceCode, p2.code);
      const r2 = await adjust({ issuanceId: p1.id, items: [{ ...AO, qty: 1 }, { ...QUAN, qty: 2 }] });
      assert.strictEqual(r2.item.code, `${p1.code}_TH1`);
      assert.strictEqual(r2.item.items.length, 2); assert.strictEqual(r2.item.employeeName, 'Chị Liên');
      assert.strictEqual(r2.item.ackStatus, 'PENDING_ACK');
      assert.strictEqual((await adjust({ issuanceId: p1.id, items: [{ ...AO, qty: 1 }] })).item.code, `${p1.code}_TH2`);
      assert.strictEqual(stockOf(A, AO), 99); assert.strictEqual(stockOf(A, QUAN), 100);
      const over = await adjust({ issuanceId: p2.id, items: [{ ...AO, qty: 1 }] });
      assert.strictEqual(over.status, 409, 'phiếu 2 đã trả hết dù nhân viên còn giữ áo của phiếu 1');
    });
    await test('Báo hỏng/hủy/mất theo phiếu -> _HH; hàng trong kho -> KHO_..._HH; không nhập lại tồn', async () => {
      reset();
      const p = (await issue('BL2625', [{ ...AO, qty: 3 }])).item;
      assert.strictEqual((await adjust({ issuanceId: p.id, outcome: 'MAT', items: [{ ...AO, qty: 1 }] })).item.code, `${p.code}_HH1`);
      assert.strictEqual((await adjust({ issuanceId: p.id, outcome: 'HONG', items: [{ ...AO, qty: 1 }] })).item.code, `${p.code}_HH2`);
      assert.strictEqual(stockOf(A, AO), 97);
      const k = await adjust({ source: 'STOCK', outcome: 'HONG', itemName: AO.name, size: AO.size, qty: 2 });
      assert.strictEqual(k.item.code, `HCRC_004_KHO_${today}_HH1`);
      assert.strictEqual(stockOf(A, AO), 95);
    });
    await test('Dữ liệu sai bị chặn: dòng trùng cộng dồn vượt số giữ, số lượng 0/âm/lẻ <1, không có món, món lạ', async () => {
      reset();
      const p = (await issue('BL2625', [{ ...AO, qty: 3 }])).item;
      const st = async items => (await adjust({ issuanceId: p.id, items })).status;
      assert.strictEqual(await st([{ ...AO, qty: 2 }, { ...AO, qty: 2 }]), 409);
      assert.strictEqual(await st([{ ...AO, qty: 0 }]), 400);
      assert.strictEqual(await st([{ ...AO, qty: -1 }]), 400);
      assert.strictEqual(await st([{ ...AO, qty: 0.5 }]), 400);
      assert.strictEqual(await st([]), 400);
      assert.strictEqual(await st([{ name: 'Mũ', size: '', qty: 1 }]), 409);
      assert.strictEqual(STORE.uniformStockAdjustments.length, 0);
    });
    await test('Nhân viên đã khoá tài khoản hoặc đã chuyển siêu thị: siêu thị đã cấp vẫn thu hồi được', async () => {
      reset();
      const p = (await issue('BL2625', [{ ...AO, qty: 2 }])).item;
      USERS[2].active = false;
      assert.strictEqual((await adjust({ issuanceId: p.id, items: [{ ...AO, qty: 1 }] })).status, 200);
      USERS[2].active = true; USERS[2].dept = B;
      assert.strictEqual((await adjust({ issuanceId: p.id, items: [{ ...AO, qty: 1 }] })).status, 200);
    });
    await test('Siêu thị khác không thu hồi được phiếu không phải của mình; nhân viên thường bị 403', async () => {
      reset();
      const p = (await issue('BL2625', [{ ...AO, qty: 2 }])).item;
      CURRENT = 'gd_b';
      assert.strictEqual((await adjust({ issuanceId: p.id, items: [{ ...AO, qty: 1 }] })).status, 404);
      CURRENT = 'BL2625';
      assert.strictEqual((await adjust({ issuanceId: p.id, items: [{ ...AO, qty: 1 }] })).status, 403);
    });
    await test('Lần thu hồi CŨ không ghi phiếu: trừ phiếu sớm nhất trước', async () => {
      reset();
      const iss = (id, qty) => ({ id, dept: A, employeeUsername: 'BL2625', employeeName: 'Chị Liên', items: [{ ...AO, qty }] });
      const h = slipLib.computeSlipHoldings([iss(20, 3), iss(10, 2)], [{ id: 30, dept: A, source: 'EMPLOYEE', employeeUsername: 'BL2625', itemName: AO.name, size: AO.size, qty: 3 }], 'BL2625');
      assert.deepStrictEqual(h.map(s => [s.issuance.id, s.items[0].held, s.items[0].returned]), [[10, 0, 2], [20, 2, 1]]);
    });
    await test('Điền mã phiếu cũ lúc khởi động: giữ mã đã gõ tay, ngày theo giờ VN, không đổi gì khác; chạy lại không đổi; thiếu Mã Điểm thì bỏ qua', async () => {
      reset(); APP.storeExternalCodes = { [A]: '004' };
      const base = { employeeUsername: 'BL2625', employeeName: 'Chị Liên', items: [{ ...AO, qty: 2 }], ackStatus: 'ACKNOWLEDGED' };
      STORE.uniformIssuances = [{ id: T0 + 1, dept: A, code: '', ...base }, { id: T0, dept: A, code: '', ...base }, { id: T0 + 2, dept: A, code: 'CP-2026-001', ...base }, { id: T0 + 3, dept: B, code: '', ...base }];
      STORE.uniformStockAdjustments = [{ id: T0 + 5, dept: A, source: 'EMPLOYEE', outcome: 'HONG', employeeUsername: 'BL2625', itemName: AO.name, size: 'L', qty: 1 }, { id: T0 + 6, dept: A, source: 'STOCK', outcome: 'HUY', itemName: AO.name, size: 'L', qty: 1 }];
      const before = JSON.parse(JSON.stringify(STORE));
      assert.strictEqual(await backfillUniformSlipCodes(), 4);
      assert.deepStrictEqual(STORE.uniformIssuances.map(x => x.code), ['HCRC_004_BL2625_21122026_CP2', 'HCRC_004_BL2625_21122026_CP1', 'CP-2026-001', '']);
      assert.deepStrictEqual(STORE.uniformStockAdjustments.map(x => x.code), ['HCRC_004_BL2625_21122026_HH1', 'HCRC_004_KHO_21122026_HH1']);
      const noCode = s => JSON.parse(JSON.stringify(s, (k, v) => k === 'code' ? undefined : v));
      assert.deepStrictEqual(noCode(STORE), noCode(before));
      assert.strictEqual(await backfillUniformSlipCodes(), 0);
      const r = await adjust({ issuanceId: T0 + 2, items: [{ ...AO, qty: 1 }] });
      assert.strictEqual(r.item.code, 'CP-2026-001_TH1');
    });
    await test('Không thu hồi được quá TỔNG đang giữ, dù phiếu còn lại chưa từng bị trừ trực tiếp', async () => {
      reset();
      const p1 = (await issue('BL2625', [{ ...AO, qty: 5 }])).item;
      await new Promise(r => setTimeout(r, 3));
      const p2 = (await issue('BL2625', [{ ...AO, qty: 5 }])).item;
      await adjust({ issuanceId: p1.id, items: [{ ...AO, qty: 5 }] });
      assert.strictEqual((await adjust({ employeeUsername: 'BL2625', itemName: AO.name, size: AO.size, qty: 5 })).status, 200);
      assert.strictEqual((await adjust({ issuanceId: p2.id, items: [{ ...AO, qty: 1 }] })).status, 409);
      assert.strictEqual(stockOf(A, AO), 100);
    });
    await test('Phiếu nhiều món: tồn mới/cũ, bảng Đang Giữ và đường bản cũ đều tính đủ từng món', async () => {
      reset();
      const p = (await issue('BL2625', [{ ...AO, qty: 3 }, { ...QUAN, qty: 3 }])).item;
      await adjust({ issuanceId: p.id, items: [{ ...AO, qty: 1 }, { ...QUAN, qty: 2 }] });
      const pools = computeUniformStockBreakdown(STORE.uniformPeriods, A, STORE.uniformIssuances, STORE.uniformStockAdjustments, []);
      assert.deepStrictEqual([AO, QUAN].map(it => pools.get(`${it.name}|||${it.size}`)).map(x => [x.newStock, x.usedStock]), [[97, 1], [97, 2]]);
      assert.deepStrictEqual(computeAllEmployeeUniformHoldings(STORE.uniformIssuances, STORE.uniformStockAdjustments).map(h => [h.name, h.held]), [[AO.name, 2], [QUAN.name, 1]]);
      assert.strictEqual((await adjust({ employeeUsername: 'BL2625', itemName: QUAN.name, size: QUAN.size, qty: 2 })).status, 409);
    });
    await test('Cấp trùng món trên 2 dòng: gộp lại rồi mới so tồn kho', async () => {
      reset();
      assert.strictEqual((await issue('BL2625', [{ ...AO, qty: 60 }, { ...AO, qty: 60 }])).status, 409);
      const r = await issue('BL2625', [{ ...AO, qty: 60 }, { ...AO, qty: 40 }]);
      assert.deepStrictEqual(r.item.items, [{ ...AO, qty: 100 }]);
    });
    await test('Mã của phiếu trong Thùng Rác không bị cấp lại', async () => {
      reset();
      const p = (await issue('BL2625', [{ ...AO, qty: 1 }])).item;
      TRASH.uniformIssuances = [{ code: p.code, item: p }]; STORE.uniformIssuances = [];
      assert.strictEqual((await issue('BL2625', [{ ...AO, qty: 1 }])).item.code, `HCRC_004_BL2625_${today}_CP2`);
    });
    await test('Trình duyệt còn mở bản cũ (không gửi issuanceId) vẫn thu hồi được và có mã', async () => {
      reset();
      await issue('BL2625', [{ ...AO, qty: 2 }]);
      const r = await adjust({ employeeUsername: 'BL2625', itemName: AO.name, size: AO.size, qty: 2 });
      assert.strictEqual(r.status, 200); assert.strictEqual(r.item.code, `HCRC_004_BL2625_${today}_TH1`);
    });
    await test('Xóa phiếu cấp: đã có thu hồi/báo hỏng thì chặn, chưa có thì xóa được; chỉ quản trị', async () => {
      reset();
      const p1 = (await issue('BL2625', [{ ...AO, qty: 3 }])).item;
      await new Promise(r => setTimeout(r, 3));
      const p2 = (await issue('BL2625', [{ ...AO, qty: 2 }])).item;
      const back = (await adjust({ issuanceId: p2.id, employeeUsername: 'BL2625', items: [{ ...AO, qty: 1 }] })).item;
      assert.strictEqual((await post(`uniformIssuances/${p1.id}/delete`, {})).status, 403, 'giám đốc siêu thị không xóa được');
      CURRENT = 'qtri'; locks.length = 0;
      const before = stockOf(A, AO);
      const r = await post(`uniformIssuances/${p2.id}/delete`, {});
      assert.strictEqual(r.status, 409); assert.ok(r.error.includes(p2.code) && r.error.includes(back.code), r.error);
      assert.strictEqual(STORE.uniformIssuances.length, 2); assert.strictEqual(stockOf(A, AO), before);
      assert.deepStrictEqual(locks, [`uniform_store:${A}`], 'khoá đúng siêu thị của phiếu, không phải của quản trị');
      assert.strictEqual((await post(`uniformIssuances/${p1.id}/delete`, {})).status, 200);
      assert.strictEqual(stockOf(A, AO), before + 3, 'phiếu chưa trả gì: tồn kho cộng lại đúng số đã cấp');
      assert.strictEqual((await post('uniformIssuances/999/delete', {})).status, 404);
    });
    await test('Xóa phiếu cấp: lần thu hồi cũ không ghi phiếu gốc vẫn được tính vào phiếu sớm nhất', async () => {
      reset();
      const p1 = (await issue('BL2625', [{ ...AO, qty: 3 }])).item;
      STORE.uniformStockAdjustments.push({ id: p1.id + 5, dept: A, source: 'EMPLOYEE', outcome: 'TON', employeeUsername: 'BL2625', itemName: AO.name, size: AO.size, qty: 1 });
      CURRENT = 'qtri';
      assert.strictEqual((await post(`uniformIssuances/${p1.id}/delete`, {})).status, 409);
    });
  } finally { server.close(); }
  console.log(`\n== Kết quả: ${passed} passed, ${failed} failed ==`);
  process.exit(failed ? 1 : 0);
}
main();
