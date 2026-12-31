// server/tests/test-user-password-reset-bulk.js
//
// Regression test cho "Đặt Lại Mật Khẩu Hàng Loạt" (11/2026, theo yêu cầu người dùng: vừa Nhập Excel
// 500+ tài khoản, cần sửa mật khẩu hàng loạt cho tài khoản ĐÃ CÓ sẵn, không mở "Sửa" từng người) — xem
// lib/userPasswordResetImport.js + 2 route mới ở routes/adminExport.js + module-admin-userstaging.js.
//
//   PHẦN A (thuần, require trực tiếp lib/userPasswordResetImport.js):
//     1. buildPasswordResetTemplateWorkbook() sinh đúng sheet 2 cột.
//     2. parsePasswordResetImportBuffer(): username khớp tài khoản có thật + mật khẩu đủ mạnh -> valid.
//     3. parsePasswordResetImportBuffer(): username KHÔNG có trong hệ thống -> báo lỗi dòng đó.
//     4. parsePasswordResetImportBuffer(): mật khẩu yếu/rỗng -> báo lỗi dòng đó.
//     5. parsePasswordResetImportBuffer(): 2 dòng cùng username -> dòng 2 bị đánh dấu duplicateInFile.
//     6. parsePasswordResetImportBuffer(): username không phân biệt hoa/thường vẫn khớp đúng tài khoản.
//
//   PHẦN B (HTTP thật — routes/adminExport.js):
//     7. GET .../password-reset-template + POST .../password-reset-parse-import — chặn người không phải
//        Quản Trị Viên (403), người KHÔNG đăng nhập (401 qua requireAuth thật không stub ở đây).
//
//   PHẦN C (HTTP thật, mirror ĐÚNG confirmUserPasswordReset() — gán "pass" thô lên user khớp trong mảng
//   rồi POST NGUYÊN mảng lên /api/data/users, cùng khuôn test-user-import-login-e2e.js):
//     8. Đặt lại mật khẩu -> đăng nhập được bằng mật khẩu MỚI, mật khẩu CŨ không còn dùng được.
//     9. Sau khi đặt lại, tài khoản có mustChangePassword=true (bắt đổi lại ngay lần đăng nhập đầu).
//
// Chạy: node server/tests/test-user-password-reset-bulk.js
'use strict';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-for-password-reset-bulk-only';
const http = require('http');
const path = require('path');
const assert = require('assert');
const express = require('express');
const multer = require('multer');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = {
    id: full, filename: full, path: path.dirname(full),
    loaded: true, exports: exportsObj, children: [], paths: []
  };
  return exportsObj;
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); passed++; }
  catch (err) { console.log(`  ❌ ${name}\n     ${err.message}`); failed++; }
}

const ADMIN = { id: 1, username: 'admin', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', perms: { admin: true }, active: true };
const EMP = { id: 2, username: 'nv.ketoan1', name: 'Phạm Thị Viên', dept: 'Phòng Kế Toán', pass: null, perms: {}, active: true };
const NON_ADMIN = { id: 3, username: 'thuong1', name: 'Nhân Viên Thường', dept: 'Phòng Kế Toán', perms: {}, active: true };

async function partA() {
  console.log('\n== Phần A: lib/userPasswordResetImport.js (thuần) ==');
  const importLib = require('../lib/userPasswordResetImport');
  const { hashPassword } = require('../lib/auth');
  const users = [ADMIN, { ...EMP, pass: await hashPassword('MatKhauCu@2024') }];

  await test('buildPasswordResetTemplateWorkbook() sinh đúng sheet 2 cột', () => {
    const wb = importLib.buildPasswordResetTemplateWorkbook();
    const sheet = wb.getWorksheet('Đặt Lại Mật Khẩu');
    assert.ok(sheet, 'phải có sheet Đặt Lại Mật Khẩu');
    const headers = sheet.getRow(1).values.filter(Boolean);
    assert.ok(headers.some(h => /Mã Nhân Viên/.test(h)));
    assert.ok(headers.some(h => /Mật Khẩu Mới/.test(h)));
  });

  async function buildBufferWithRows(rows) {
    const wb = importLib.buildPasswordResetTemplateWorkbook();
    const sheet = wb.getWorksheet('Đặt Lại Mật Khẩu');
    // File mẫu cũ (trước v33.81) có cột Tên Đăng Nhập: vẫn phải dùng được.
    if (rows.some(r => r.username)) sheet.getCell('A1').value = 'Tên Đăng Nhập (*)';
    rows.forEach(r => sheet.addRow([r.code || r.username, r.pass]));
    return wb.xlsx.writeBuffer();
  }

  await test('parsePasswordResetImportBuffer(): username khớp tài khoản thật + mật khẩu đủ mạnh -> valid', async () => {
    const buffer = await buildBufferWithRows([{ username: 'nv.ketoan1', pass: 'MatKhauMoi@2026' }]);
    const items = await importLib.parsePasswordResetImportBuffer(buffer, { users });
    assert.strictEqual(items.length, 1);
    assert.strictEqual(items[0].valid, true, JSON.stringify(items[0].errors));
    assert.strictEqual(items[0].username, 'nv.ketoan1');
    assert.strictEqual(items[0].pass, 'MatKhauMoi@2026');
  });

  await test('parsePasswordResetImportBuffer(): username KHÔNG có trong hệ thống -> báo lỗi dòng đó', async () => {
    const buffer = await buildBufferWithRows([{ username: 'khong-ton-tai', pass: 'MatKhauMoi@2026' }]);
    const items = await importLib.parsePasswordResetImportBuffer(buffer, { users });
    assert.strictEqual(items[0].valid, false);
    assert.ok(items[0].errors.some(e => /Không có tên đăng nhập này/.test(e)), JSON.stringify(items[0].errors));
  });

  await test('parsePasswordResetImportBuffer(): mật khẩu yếu -> báo lỗi dòng đó; để trống -> hệ thống tự tạo', async () => {
    const buffer = await buildBufferWithRows([
      { username: 'nv.ketoan1', pass: '123' },
      { username: 'admin', pass: '' }
    ]);
    const items = await importLib.parsePasswordResetImportBuffer(buffer, { users });
    assert.strictEqual(items[0].valid, false);
    assert.deepStrictEqual([items[1].valid, items[1].auto, items[1].notes.join()], [true, true, 'Quản trị viên']);
  });

  await test('parsePasswordResetImportBuffer(): 2 dòng cùng username -> dòng 2 bị bỏ qua, ghi rõ trùng dòng nào', async () => {
    const buffer = await buildBufferWithRows([
      { username: 'nv.ketoan1', pass: 'MatKhauMoi@2026' },
      { username: 'NV.KETOAN1', pass: 'MatKhauKhac@2026' }
    ]);
    const items = await importLib.parsePasswordResetImportBuffer(buffer, { users });
    assert.deepStrictEqual([items[0].valid, items[1].valid, items[1].errors.join()], [true, false, 'Trùng với dòng 2, bỏ qua']);
  });

  await test('parsePasswordResetImportBuffer(): username không phân biệt hoa/thường vẫn khớp đúng tài khoản', async () => {
    const buffer = await buildBufferWithRows([{ username: 'NV.Ketoan1', pass: 'MatKhauMoi@2026' }]);
    const items = await importLib.parsePasswordResetImportBuffer(buffer, { users });
    assert.strictEqual(items[0].valid, true, JSON.stringify(items[0].errors));
    assert.strictEqual(items[0].username, 'nv.ketoan1', 'phải trả về username CANONICAL đã lưu (giữ nguyên hoa/thường gốc)');
  });

  await test('Theo mã nhân viên: hồ sơ gắn tài khoản, chưa gắn, chưa có hồ sơ mà tên đăng nhập trùng mã, mã lạ, chính mình', async () => {
    const people = { me: ADMIN, users: [ADMIN, EMP, { username: 'BL009', name: 'Chín', dept: 'ST 9', perms: {}, active: false }], profiles: [{ employeeCode: 'BL002', username: 'nv.ketoan1' }, { employeeCode: 'BL005', username: null, processId: 7 }, { employeeCode: 'BL001', username: 'admin' }], hrProcesses: [{ id: 7, fullName: 'Người Năm', employeeDept: 'Kế Toán' }] };
    const it = await importLib.parsePasswordResetImportBuffer(await buildBufferWithRows(['bl002', 'BL005', 'BL009', 'BL999', 'BL001', 'BL002'].map(code => ({ code }))), people);
    assert.deepStrictEqual(it.map(x => [x.row, x.code, x.username, x.name, x.valid, x.errors.concat(x.notes).join('; ')]), [[2, 'BL002', 'nv.ketoan1', 'Phạm Thị Viên', true, ''], [3, 'BL005', '', 'Người Năm', false, 'Có hồ sơ nhưng chưa gắn tài khoản'], [4, 'BL009', 'BL009', 'Chín', true, 'Khớp theo tên đăng nhập, chưa gắn hồ sơ; Tài khoản đang bị khoá'], [5, 'BL999', '', '', false, 'Không có mã nhân viên này'], [6, 'BL001', 'admin', 'Quản Trị Viên', false, 'Tài khoản của chính bạn: đổi ở Cá Nhân Hóa → Đổi Mật Khẩu; Quản trị viên'], [7, 'BL002', 'nv.ketoan1', 'Phạm Thị Viên', false, 'Trùng với dòng 2, bỏ qua']]);
  });
  await test('Không khớp nhầm người: tài khoản trùng tên với mã nhưng đang gắn hồ sơ khác, hồ sơ đã nghỉ, trùng mã, hai hồ sơ một tài khoản', async () => {
    const usr = (username, name) => ({ username, name, dept: 'ST', perms: {}, active: true }), P = (employeeCode, username, status = 'ACTIVE') => ({ employeeCode, username, status }), people = { users: [usr('BL005', 'Người B'), usr('BL777', 'Người C'), usr('thu', 'Thu'), usr('cu', 'Cũ'), usr('hai', 'Hai'), usr('trung', 'Trùng')], profiles: [P('BL005', null), P('BL900', 'BL005'), P('BL901', 'BL777'), P('BL010', 'thu', 'INACTIVE'), P('BL011', 'thu'), P('BL012', 'cu', 'INACTIVE'), P('BL020', 'hai'), P('BL021', 'hai'), P('BL030', 'trung'), P('bl030', null), P('BL040', 'mat')] };
    const it = await importLib.parsePasswordResetImportBuffer(await buildBufferWithRows(['BL005', 'BL777', 'BL010', 'BL011', 'BL012', 'BL020', 'BL030', 'BL040', 'BL900'].map(code => ({ code }))), people), by = Object.fromEntries(it.map(x => [x.code.toUpperCase(), x]));
    assert.match(by.BL005.errors.join(), /đang gắn với mã BL900/); assert.match(by.BL777.errors.join(), /đang gắn với mã BL901/); assert.match(by.BL010.errors.join(), /đang gắn với mã BL011/); assert.deepStrictEqual([by.BL011.valid, by.BL011.notes.join()], [true, '']); assert.deepStrictEqual([by.BL012.valid, by.BL012.notes.join()], [true, 'Hồ sơ đã nghỉ việc']); assert.match(by.BL020.errors.join(), /đang gắn với mã BL021/); assert.match(by.BL030.errors.join(), /nhiều hồ sơ/); assert.match(by.BL040.errors.join(), /không còn tồn tại/); assert.deepStrictEqual([by.BL900.valid, by.BL900.username], [true, 'BL005']);
    const names = await importLib.parsePasswordResetImportBuffer(await buildBufferWithRows([{ username: 'thu' }, { username: 'hai' }]), people); assert.deepStrictEqual([names[0].valid, names[0].code, names[1].valid], [true, 'BL011', false]);
  });
  await test('Ô công thức, chữ định dạng, mã dạng số vẫn đọc đúng', async () => {
    const X = require('exceljs'), wb = new X.Workbook(), s = wb.addWorksheet('x'); s.addRow(['Mã Nhân Viên']); s.addRow([{ formula: '"BL"&"002"', result: 'BL002' }]); s.addRow([{ richText: [{ text: 'BL' }, { text: '003', font: { bold: true } }] }]); s.addRow([12345]);
    const it = await importLib.parsePasswordResetImportBuffer(await wb.xlsx.writeBuffer(), { users: ['BL002', 'BL003', '12345'].map(username => ({ username, name: username, perms: {} })) }); assert.deepStrictEqual(it.map(x => [x.username, x.valid]), [['BL002', true], ['BL003', true], ['12345', true]]);
  });
  await test('File sai cột, file trống, mã và tên đăng nhập không cùng một người: báo rõ', async () => {
    const X = require('exceljs'), make = async (...rows) => { const wb = new X.Workbook(), s = wb.addWorksheet('x'); rows.forEach(r => s.addRow(r)); return wb.xlsx.writeBuffer(); }, go = async (...rows) => importLib.parsePasswordResetImportBuffer(await make(...rows), { users, profiles: [{ employeeCode: 'BL002', username: 'nv.ketoan1' }] });
    await assert.rejects(go(['Họ Tên'], ['A']), /Mã Nhân Viên/); await assert.rejects(go(['Mã NV']), /không có dòng nào/); assert.match((await go(['Mã NV', 'Tên Đăng Nhập'], ['BL002', 'admin']))[0].errors[0], /thuộc tài khoản "nv.ketoan1"/); assert.strictEqual((await go(['Mã Nhân Viên', 'Mật Khẩu Mới'], ['', 'Abc@12345']))[0].errors[0], 'Thiếu mã nhân viên');
  });
}

async function partBC() {
  console.log('\n== Phần B+C: HTTP thật — routes/adminExport.js + routes/data.js + routes/auth.js ==');

  let APP_DATA;
  function resetData() {
    APP_DATA = { users: JSON.parse(JSON.stringify([ADMIN, EMP, NON_ADMIN])), permGroups: [], employeeProfiles: [{ employeeCode: 'BL002', username: 'nv.ketoan1' }] };
  }
  resetData();

  stubModule('lib/appData', {
    getAppDataValue: async (key) => APP_DATA[key],
    getAppDataValueCached: async (key) => APP_DATA[key],
    getAppDataValueWithVersion: async (key) => ({ value: APP_DATA[key], version: '1' }),
    getAllAppDataWithVersionsCached: async () => ({ data: APP_DATA, versions: {} }),
    setAppDataValue: async (key, value) => { APP_DATA[key] = value; },
    setAppDataValueIfVersionMatches: async (key, value) => { APP_DATA[key] = value; return { conflict: false, version: '2' }; },
    withLockedAppDataValue: async (key, fn) => { const result = await fn(APP_DATA[key]); APP_DATA[key] = result; return result; }
  });
  stubModule('lib/adminAuth', { isCurrentlyAdmin: async () => true, isCurrentlyAdminOrUniformManage: async () => true });
  // cascadeUsernameChangesToTaskAssignedBy() (re-audit lần 9, lib/taskStore.js) gọi hàm này khi lưu
  // 'users' có đổi tên/xoá username — không liên quan tới bài test này, no-op để không vỡ route thật.
  stubModule('lib/taskStore', { getAllTasksCached: async () => [], cascadeUsernameChangesToTaskAssignedBy: async () => 0 });
  stubModule('lib/operationWorkItemStore', { getAllWorkItemsCached: async () => [], cascadeUsernameChangesToWorkItemAssignment: async () => 0 });
  stubModule('lib/recordStore', { MIGRATED_COLLECTIONS: new Set(), getAllForCollection: async () => [], getAllForCollectionCached: async () => [], getForCollectionByDeptCached: async () => [], getForCollectionByUsernameCached: async () => [], getForCollectionByColumnCached: async () => [] });
  const LOGS = []; stubModule('lib/systemLogStore', { insertSystemLog: async (l) => { LOGS.push(l); } });

  let CURRENT_USERNAME = 'admin';
  const realAuth = require('../lib/auth');
  stubModule('lib/auth', {
    ...realAuth,
    requireAuth: (req, res, next) => {
      const fresh = APP_DATA.users.find(u => u.username === CURRENT_USERNAME);
      if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
      req.user = { username: fresh.username }; req.freshUser = fresh; next();
    },
    blockIfMustChangePassword: (req, res, next) => next()
  });

  const adminExportRoutes = require('../routes/adminExport');
  const dataRoutes = require('../routes/data');
  const authRoutes = require('../routes/auth');
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminExportRoutes);
  app.use('/api/data', dataRoutes);
  app.use('/api/auth', authRoutes);
  const server = http.createServer(app);
  const port = await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
  const base = `http://127.0.0.1:${port}`;

  async function uploadXlsx(urlPath, username, buffer) {
    CURRENT_USERNAME = username;
    // FormData/Blob gốc của Node (18+) — KHÔNG cần gói "form-data" ngoài (chưa cài trong node_modules).
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'test.xlsx');
    const res = await fetch(`${base}${urlPath}`, { method: 'POST', body: form });
    let json = null; try { json = await res.json(); } catch (e) {}
    return { status: res.status, json };
  }

  try {
    await test('GET /password-reset-template: không phải Quản Trị Viên -> 403', async () => {
      CURRENT_USERNAME = 'thuong1';
      const res = await fetch(`${base}/api/admin/users/password-reset-template`);
      assert.strictEqual(res.status, 403);
    });

    await test('GET /password-reset-template: Quản Trị Viên -> 200, trả về file .xlsx thật', async () => {
      CURRENT_USERNAME = 'admin';
      const res = await fetch(`${base}/api/admin/users/password-reset-template`);
      assert.strictEqual(res.status, 200);
      assert.ok((res.headers.get('content-type') || '').includes('spreadsheetml'));
    });

    await test('POST /password-reset-parse-import: không phải Quản Trị Viên -> 403', async () => {
      const importLib = require('../lib/userPasswordResetImport');
      const wb = importLib.buildPasswordResetTemplateWorkbook();
      const sheet = wb.getWorksheet('Đặt Lại Mật Khẩu');
      sheet.addRow(['BL002', 'MatKhauMoi@2026']);
      const buffer = await wb.xlsx.writeBuffer();
      const r = await uploadXlsx('/api/admin/users/password-reset-parse-import', 'thuong1', buffer);
      assert.strictEqual(r.status, 403, JSON.stringify(r.json));
    });

    await test('POST /password-reset-parse-import: Quản Trị Viên, file thật -> đọc đúng, khớp tài khoản thật', async () => {
      const importLib = require('../lib/userPasswordResetImport');
      const wb = importLib.buildPasswordResetTemplateWorkbook();
      const sheet = wb.getWorksheet('Đặt Lại Mật Khẩu');
      sheet.addRow(['BL002', 'MatKhauMoi@2026']);
      const buffer = await wb.xlsx.writeBuffer();
      const r = await uploadXlsx('/api/admin/users/password-reset-parse-import', 'admin', buffer);
      assert.strictEqual(r.status, 200, JSON.stringify(r.json));
      assert.strictEqual(r.json.items.length, 1);
      assert.strictEqual(r.json.items[0].valid, true, JSON.stringify(r.json.items[0]));
    });

    const post = async (as, url, body) => { CURRENT_USERNAME = as; const r = await fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, cache: r.headers.get('cache-control'), json: await r.json().catch(() => null) }; };
    const apply = (items, as = 'admin') => post(as, '/api/admin/users/password-reset-apply', { items }), login = async (username, password) => (await post(CURRENT_USERNAME, '/api/auth/login', { username, password })).status, find = (n) => APP_DATA.users.find(u => u.username === n);

    await test('Đặt lại theo file: vào được bằng mật khẩu mới, mật khẩu cũ hết dùng, phải đổi lại, mọi phiên cũ bị đăng xuất, hết khoá do nhập sai', async () => {
      resetData(); Object.assign(find('nv.ketoan1'), { pass: await realAuth.hashPassword('MatKhauCu@2024'), sessionVersion: 3, failedLoginAttempts: 5, lockedUntil: new Date(Date.now() + 60000).toISOString() });
      const r = await apply([{ username: 'nv.ketoan1', pass: 'MatKhauMoi@2026' }]); assert.strictEqual(r.status, 200, JSON.stringify(r.json)); assert.deepStrictEqual(r.json.results, [{ username: 'nv.ketoan1', ok: true }], 'mật khẩu theo file không trả ngược lại'); assert.strictEqual(r.cache, 'no-store');
      const u = find('nv.ketoan1'); assert.deepStrictEqual([u.mustChangePassword, u.sessionVersion, u.failedLoginAttempts, u.lockedUntil], [true, 4, undefined, undefined]); assert.strictEqual(await login('nv.ketoan1', 'MatKhauCu@2024'), 401); assert.strictEqual(await login('nv.ketoan1', 'MatKhauMoi@2026'), 200);
    });
    await test('Để trống mật khẩu: tự tạo, mỗi người một mã khác nhau, đủ mạnh, trả về một lần; CSDL và nhật ký không có mật khẩu', async () => {
      resetData(); LOGS.length = 0; const r = await apply([{ username: 'nv.ketoan1', pass: '' }, { username: 'THUONG1' }]), [a, b] = r.json.results; const { validatePasswordStrength } = require('../lib/passwordPolicy'); assert(a.pass && b.pass && a.pass !== b.pass); for (const x of [a, b]) assert.strictEqual(validatePasswordStrength(x.pass), null); assert.strictEqual(b.username, 'thuong1'); assert.strictEqual(await login('thuong1', b.pass), 200);
      assert(!JSON.stringify(APP_DATA).includes(a.pass)); assert.strictEqual(LOGS.filter(l => l.actionType === 'BULK_RESET_PASSWORD').length, 1); assert(!JSON.stringify(LOGS).includes(a.pass) && LOGS[0].description.includes('nv.ketoan1, thuong1'));
      const { generateTempPassword } = require('../lib/userPasswordResetImport'), many = new Set(Array.from({ length: 2000 }, generateTempPassword)); assert(many.size > 1990); for (const p of many) assert.strictEqual(validatePasswordStrength(p), null, p);
    });
    await test('Chặn: không phải Quản Trị Viên, tự đặt lại cho mình, mật khẩu yếu, trùng, quá 100 người, dữ liệu lạ; không ai bị đổi', async () => {
      resetData(); const before = JSON.stringify(APP_DATA.users); assert.strictEqual((await apply([{ username: 'nv.ketoan1' }], 'thuong1')).status, 403);
      for (const items of [[{ username: 'admin' }], [{ username: 'ADMIN' }], [{ username: 'nv.ketoan1', pass: '123' }], [{ username: 'nv.ketoan1' }, { username: 'NV.ketoan1' }], [], null, 'x', [null], [{ username: { a: 1 } }], Array.from({ length: 101 }, (_, i) => ({ username: `u${i}` }))]) assert.strictEqual((await apply(items)).status, 400, JSON.stringify(items)?.slice(0, 80)); assert.strictEqual(JSON.stringify(APP_DATA.users), before);
      const r = await apply([{ username: 'khong-co' }, { username: 'nv.ketoan1' }]); assert.deepStrictEqual(r.json.results.map(x => x.ok), [false, true]); assert(!r.json.results[0].pass);
    });
  } finally {
    server.close();
  }
}

async function main() {
  await partA();
  await partBC();
  console.log(failed ? `\n${failed} FAILED` : '\nAll passed');
  if (failed > 0) process.exitCode = 1;
}

main().catch(err => { console.error('FATAL:', err && err.stack || err); process.exitCode = 1; });
