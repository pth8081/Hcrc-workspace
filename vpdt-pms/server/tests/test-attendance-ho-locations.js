// tests/test-attendance-ho-locations.js — v32.94: Địa Điểm HO qua routes/data.js THẬT: chỉ Admin lưu, chặn trùng mã hai chiều với
// Mã Điểm siêu thị; khoá cấu hình CSDL máy chấm công không đọc/ghi được qua đường dữ liệu chung.
'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const { createRunner, assert, assertEqual } = require('./testHarness');
const appData = { users: [{ id: 1, username: 'admin', perms: { admin: true }, active: true }, { id: 2, username: 'hr', perms: { hrAttendanceManage: true }, active: true }], stores: ['Sài Đồng', 'Minh Khai'], storeExternalCodes: { 'Sài Đồng': '268', 'Minh Khai': '010, 011' }, hoLocationCodes: {}, attendanceSourceConfig: { host: 'h', passwordEnc: 'bimat' } };
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
const real = require('../lib/appData');
const get = async (k) => (k in appData ? JSON.parse(JSON.stringify(appData[k])) : null);
stub('lib/appData', { ...real, getAppDataValue: get, getAppDataValueCached: get, getAppDataValueWithVersion: async (k) => ({ value: await get(k), version: null }), setAppDataValue: async (k, v) => { appData[k] = v; }, setAppDataValueIfMatch: async (k, v) => { appData[k] = v; return { ok: true, version: '1' }; }, withLockedAppDataValue: async (k, fn) => { appData[k] = await fn(await get(k)); return appData[k]; } });
stub('lib/systemLogStore', { ...require('../lib/systemLogStore'), insertSystemLog: async () => {} });
let user = null;
stub('lib/auth', { ...require('../lib/auth'), requireAuth: (req, res, next) => { req.user = req.freshUser = user; req.allUsers = []; next(); }, blockIfMustChangePassword: (q, r, n) => n() });
const ADMIN = { username: 'admin', perms: { admin: true } }, HR = { username: 'hr', perms: { hrAttendanceManage: true } };

(async () => {
  const app = express(); app.use(express.json()); app.use('/api/data', require('../routes/data'));
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const api = async (u, method, key, body) => { user = u; const r = await fetch(`http://127.0.0.1:${server.address().port}/api/data/${key}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
  const run = createRunner();
  await run.run('Admin lưu được, mã được cắt khoảng trắng; người khác bị chặn', async () => {
    const r = await api(ADMIN, 'POST', 'hoLocationCodes', { ' Văn phòng HO ': ' HO01 ' }); assertEqual(r.status, 200, r.text);
    assertEqual(JSON.stringify(appData.hoLocationCodes), '{"Văn phòng HO":"HO01"}');
    assertEqual((await api(HR, 'POST', 'hoLocationCodes', { X: 'HO09' })).status, 403);
  });
  await run.run('Chặn mã trùng siêu thị (kể cả siêu thị nhiều mã), trùng nhau, để trống, sai kiểu', async () => {
    for (const v of [{ Kho: '268' }, { Kho: '011' }, { A: 'HO1', B: 'ho1' }, { Kho: '' }, ['x']]) assertEqual((await api(ADMIN, 'POST', 'hoLocationCodes', v)).status, 400, JSON.stringify(v));
    assertEqual(JSON.stringify(appData.hoLocationCodes), '{"Văn phòng HO":"HO01"}');
  });
  await run.run('Khai Mã Điểm siêu thị trùng mã HO cũng bị chặn; mã khác vẫn lưu bình thường', async () => {
    assertEqual((await api(ADMIN, 'POST', 'storeExternalCodes', { 'Sài Đồng': 'ho01' })).status, 400);
    const r = await api(ADMIN, 'POST', 'storeExternalCodes', { 'Sài Đồng': '268', 'Minh Khai': '010' }); assertEqual(r.status, 200, r.text);
  });
  await run.run('Cấu hình CSDL máy chấm công không đọc/ghi được qua /api/data', async () => {
    for (const k of ['attendanceSourceConfig', 'attendanceSyncState']) { const r = await api(ADMIN, 'GET', k); assert(r.status >= 400 && !r.text.includes('bimat'), k + r.text); assert((await api(ADMIN, 'POST', k, { a: 1 })).status >= 400); }
  });
  await run.run('Nhóm thứ 7: Quản lý chấm công lưu được, nhưng công chuẩn tháng (mẫu số lương) chỉ người Quản Lý Lương đổi/xoá được', async () => {
    const PAY = { username: 'kt', perms: { hrAttendanceManage: true, hrPayrollManage: true } }; const save = (u, ...saturdayGroups) => api(u, 'POST', 'attendanceHoConfig', { startTime: '08:00', endTime: '17:00', saturdayGroups }).then(r => r.status);
    const g = (o) => ({ id: 1, name: 'KT', depts: ['Kế Toán'], startTime: '08:00', endTime: '12:00', credit: 0.5, from: '2026-12-01', ...o });
    assertEqual(await save(HR, g()), 200); assertEqual(await save(HR, g({ standardDays: 24 })), 403); assertEqual(await save(ADMIN, g({ standardDays: 24 })), 403); assertEqual(await save(PAY, g({ standardDays: 2 })), 400);
    assertEqual(await save(PAY, g({ standardDays: 24 })), 200); assertEqual(await save(HR, g({ standardDays: 24, endTime: '11:30' })), 200, 'sửa giờ được'); assertEqual(await save(HR), 403, 'xoá nhóm'); assertEqual(await save(HR, g()), 403);
    assertEqual((await api(HR, 'POST', 'attendanceHoConfig', { startTime: '08:00' })).status, 403, 'bỏ hẳn khoá'); assertEqual(await save(PAY), 200);
  });
  server.close();
  run.summary();
  process.exit(process.exitCode || 0);
})();
