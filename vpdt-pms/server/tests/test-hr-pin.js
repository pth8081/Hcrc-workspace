// tests/test-hr-pin.js — v33.78: mã PIN cá nhân, phần máy chủ. Chạy route và đăng nhập THẬT (JWT, cookie, bcrypt), chỉ giả lập nơi lưu.
'use strict';
process.env.JWT_SECRET = 'khoa-thu-nghiem'; process.env.COOKIE_SECURE = 'false';
const http = require('http'), path = require('path'), { createRunner, assert, assertEqual } = require('./testHarness');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
const loose = (known) => new Proxy(known, { get: (t, k) => (k in t ? t[k] : async () => []) });
const bcrypt = require('bcryptjs'), PASS = bcrypt.hashSync('matkhau1', 4), u = (username, perms = {}, o = {}) => ({ username, name: `Mẫu ${username}`, dept: 'Phòng A', perms, active: true, pass: PASS, sessionVersion: 1, activeSessions: [{ jti: `j-${username}` }, { jti: `k-${username}` }], ...o });
let DATA, stale = null, writes = 0; const LOGS = [], clone = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x))); let chain = Promise.resolve();
const reset = () => { stale = null; DATA = { users: [u('nv'), u('nv2'), u('tp', { hrProfileView: true }), u('hr', { hrProfileManage: true }), u('ad', { admin: true }, { totpEnabled: true }), u('kt', { hrPayrollApprove: true })], employeeProfiles: [{ employeeCode: 'BL1', username: 'nv', status: 'ACTIVE', nationalId: '0123' }, { employeeCode: 'BL2', username: 'nv2', status: 'ACTIVE' }] }; };
reset();
stub('lib/appData', loose({ getAppDataValue: async (k) => clone(DATA[k]), getAppDataValueCached: async (k) => clone(stale && k in stale ? stale[k] : DATA[k]), getAllAppData: async () => clone(DATA), getAllAppDataWithVersionsCached: async () => ({ data: clone(DATA), versions: {} }), setAppDataValueIfMissing: async (k, v) => { if (DATA[k] === undefined) DATA[k] = v; },
  withLockedAppDataValue: (k, fn) => { const run = chain.then(async () => { DATA[k] = clone(await fn(clone(DATA[k]))); writes++; return DATA[k]; }); chain = run.catch(() => {}); return run; } }));
const CONTRACT = { id: 7, code: 'HD1', employeeCode: 'BL1', employeeUsername: 'nv', status: 'ACTIVE', fileUrl: '/uploads/hd1.pdf', amendments: [] }, SLIPS = [{ id: 1, periodId: 5, employeeCode: 'BL1', netPay: 12345000, periodMonth: 12, periodYear: 2026, viewedByEmployeeAt: 'x' }], PERIODS = [{ id: 5, status: 'PUBLISHED', periodName: 'Tháng 12/2026' }];
const rows = async (c) => clone({ laborContracts: [CONTRACT], payslips: SLIPS, payrollPeriods: PERIODS }[c] || []);
stub('lib/recordStore', loose({ MIGRATED_COLLECTIONS: new Set(), getAllForCollection: rows, getAllForCollectionCached: rows }));
const fakeReq = () => { const q = { input: () => q, query: async () => ({ recordset: [], recordsets: [[]], rowsAffected: [0] }) }; return q; }, realDb = require('../db'); stub('db.js', { ...realDb, getPool: async () => ({ request: fakeReq }) });
stub('lib/systemLogStore', { insertSystemLog: async (x) => { LOGS.push(x); }, getAllSystemLogsCached: async () => [] });
const auth = require('../lib/auth'), express = require('express'), app = express(); app.use(require('cookie-parser')(), express.json());
app.use('/api/hr-pin', require('../routes/hrPin')); app.use('/api/payroll', require('../routes/payroll')); app.use('/api/hr-profile', require('../routes/employeeProfile')); app.use('/api/data', require('../routes/data'));
const { authorizeFileAccess } = require('../lib/fileAuthz');
(async () => {
  const run = createRunner(), server = http.createServer(app); await new Promise(r => server.listen(0, r));
  // Một trình duyệt: giữ cookie qua các lượt gọi.
  const browser = (username, jti = `j-${username}`) => { const jar = { vpdt_token: auth.signToken(DATA.users.find(x => x.username === username), jti) }; const call = async (method, url, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json', Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body: body ? JSON.stringify(body) : undefined }); for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); if (v) jar[k] = decodeURIComponent(v); else delete jar[k]; if (k === 'hr_pin') call.lastCookie = c; } return { status: r.status, body: await r.json().catch(() => ({})) }; }; call.jar = jar; return call; };
  const SECRET = ['/api/payroll/my-payslips', '/api/payroll/my-payslips/5', '/api/hr-profile/me', '/api/hr-profile/my-contracts', '/api/hr-profile/by-code/BL1', '/api/hr-profile/by-username/nv'], codes = async (b) => { const out = []; for (const x of SECRET) out.push((await b('GET', x)).status); return out.join(); };

  await run.run('Chưa có mã: mọi đường xem lương, hồ sơ, hợp đồng đều bị khoá, không lộ dữ liệu; danh sách hợp đồng trả rỗng', async () => {
    const b = browser('nv'), st = (await b('GET', '/api/hr-pin/status')).body; assertEqual(JSON.stringify(st), JSON.stringify({ exempt: false, hasPin: false, open: false, idleMinutes: 10 })); assertEqual(await codes(b), '423,423,423,423,423,423'); assertEqual((await b('GET', SECRET[0])).body.code, 'HR_PIN_REQUIRED'); assertEqual((await b('PATCH', '/api/hr-profile/me', { currentAddress: 'x' })).status, 423); assertEqual((await b('GET', '/api/data/lazy/laborContract')).body.laborContracts.length, 0);
  });
  await run.run('Tạo mã: chặn mã sai kiểu, dễ đoán; tạo xong mở được cả ba; không tạo đè lần hai; mã lưu dạng băm', async () => {
    const b = browser('nv'); for (const pin of ['123', '12345', 'abcd', '1111', '1234', '9876', 1357, null, { a: 1 }]) assertEqual((await b('POST', '/api/hr-pin/setup', { pin })).status, 400); assertEqual((await b('POST', '/api/hr-pin/setup', { pin: '1357' })).status, 200);
    const c = await codes(b); assertEqual(c, '200,200,200,200,200,200'); assertEqual((await b('GET', '/api/data/lazy/laborContract')).body.laborContracts.length, 1); assert(/HttpOnly/i.test(b.lastCookie) && /SameSite=Strict/i.test(b.lastCookie)); assertEqual((await b('POST', '/api/hr-pin/setup', { pin: '2468' })).status, 409); assert(/^\$2/.test(DATA.hrPins.nv.hash)); assert(!JSON.stringify(DATA.users).includes('hrPin'));
  });
  await run.run('Trình duyệt khác của cùng người phải nhập lại; cookie của người khác, phiên khác hoặc bị sửa đều không dùng được', async () => {
    const a = browser('nv'), b = browser('nv', 'k-nv'), c = browser('nv2'); await a('POST', '/api/hr-pin/open', { pin: '1357' }); assertEqual((await b('GET', SECRET[0])).status, 423); b.jar.hr_pin = a.jar.hr_pin; assertEqual((await b('GET', SECRET[0])).status, 423); await c('POST', '/api/hr-pin/setup', { pin: '2580' }); c.jar.hr_pin = a.jar.hr_pin; assertEqual((await c('GET', SECRET[2])).status, 423);
    const [exp, sig] = a.jar.hr_pin.split('.'); for (const bad of [`${Number(exp) + 60000}.${sig}`, `${exp}.${'0'.repeat(64)}`, `${exp}`, '', 'x.y', `${exp}.${sig}00`]) { const d = browser('nv'); d.jar.hr_pin = bad; assertEqual((await d('GET', SECRET[0])).status, 423, bad); } const ok = browser('nv'); ok.jar.hr_pin = `${exp}.${sig}`; assertEqual((await ok('GET', SECRET[0])).status, 200);
  });
  await run.run('Nhập sai: báo số lần còn lại, sai 5 lần thì khoá 15 phút, mã đúng cũng không mở; tài khoản đăng nhập không bị khoá', async () => {
    const b = browser('nv'), say = []; for (let i = 0; i < 5; i++) say.push((await b('POST', '/api/hr-pin/open', { pin: '0852' })).body.error); assert(say[0].includes('Còn 4 lần') && say[3].includes('Còn 1 lần') && say[4].includes('khoá 15 phút'), say.join('|')); const r = await b('POST', '/api/hr-pin/open', { pin: '1357' }); assertEqual(r.status, 429); assert(r.body.error.includes('15 phút')); assertEqual((await b('GET', '/api/hr-pin/status')).status, 200); assertEqual(DATA.users[0].failedLoginAttempts, undefined); assert(LOGS.some(l => l.actionType === 'HR_PIN_LOCKED')); assertEqual((await b('POST', '/api/hr-pin/change', { currentPin: '1357', newPin: '2468' })).status, 429);
    DATA.hrPins.nv.lockedUntil = new Date(Date.now() - 1000).toISOString(); assertEqual((await b('POST', '/api/hr-pin/open', { pin: '0852' })).body.error.includes('Còn 4 lần'), true); assertEqual((await b('POST', '/api/hr-pin/open', { pin: '1357' })).status, 200); assertEqual(Object.keys(DATA.hrPins.nv).join(), 'hash');
  });
  await run.run('Gửi 20 lượt dò cùng lúc cũng chỉ được thử 5 lần', async () => {
    const b = browser('nv'), r = await Promise.all(Array.from({ length: 20 }, () => b('POST', '/api/hr-pin/open', { pin: '0852' }))); assertEqual(r.filter(x => /Mã PIN không đúng/.test(x.body.error)).length, 5); assertEqual(r.filter(x => /Nhập sai quá/.test(x.body.error)).length, 15);
  });
  await run.run('Quên mã: sai mật khẩu thì tính vào khoá đăng nhập; đúng thì tạo mã mới, mở khoá, máy khác đang mở bị khoá', async () => {
    DATA.hrPins.nv = { hash: DATA.hrPins.nv.hash }; const other = browser('nv', 'k-nv'), b = browser('nv'); await other('POST', '/api/hr-pin/open', { pin: '1357' }); assertEqual((await other('GET', SECRET[0])).status, 200); DATA.hrPins.nv.lockedUntil = new Date(Date.now() + 9e5).toISOString();
    assertEqual((await b('POST', '/api/hr-pin/reset', { password: 'sai', newPin: '2468' })).status, 400); assertEqual(DATA.users[0].failedLoginAttempts, 1); assertEqual((await b('POST', '/api/hr-pin/reset', { password: { $ne: 1 }, newPin: '2468' })).status, 400); assertEqual((await b('POST', '/api/hr-pin/reset', { password: 'matkhau1', newPin: '1234' })).status, 400); assertEqual((await b('POST', '/api/hr-pin/reset', { password: 'matkhau1', newPin: '2468' })).status, 200); assertEqual(DATA.users[0].failedLoginAttempts, undefined); assertEqual(await codes(b), '200,200,200,200,200,200'); assertEqual((await other('GET', SECRET[0])).status, 423);
  });
  await run.run('Đổi mã: phải đúng mã cũ; mã PIN phê duyệt không bị đụng tới', async () => {
    DATA.users[0].pinHash = 'giu-nguyen'; const b = browser('nv'); assertEqual((await b('POST', '/api/hr-pin/change', { currentPin: '1357', newPin: '3579' })).status, 400); assertEqual((await b('POST', '/api/hr-pin/change', { currentPin: '2468', newPin: '8520' })).status, 200); assertEqual((await b('GET', SECRET[0])).status, 200); assertEqual(DATA.users[0].pinHash, 'giu-nguyen'); assertEqual(DATA.users[0].sessionVersion, 1); const c = browser('nv'); assertEqual((await c('POST', '/api/hr-pin/open', { pin: '2468' })).status, 400); assertEqual((await c('POST', '/api/hr-pin/open', { pin: '8520' })).status, 200);
  });
  await run.run('Tự khoá: hết số phút thì khoá, gia hạn không mở lại được; còn hạn thì gia hạn; Khoá lại ngay', async () => {
    const b = browser('nv'), now = Date.now; await b('POST', '/api/hr-pin/open', { pin: '8520' }); const c1 = b.jar.hr_pin;
    try { Date.now = () => now() + 6 * 60000; assertEqual((await b('POST', '/api/hr-pin/touch', {})).status, 200); assert(b.jar.hr_pin !== c1); Date.now = () => now() + 15 * 60000; assertEqual((await b('GET', SECRET[0])).status, 200); assertEqual((await b('GET', SECRET[0])).status, 200); Date.now = () => now() + 26 * 60000; assertEqual((await b('GET', SECRET[0])).status, 423); assertEqual((await b('POST', '/api/hr-pin/touch', {})).status, 423); } finally { Date.now = now; }
    await b('POST', '/api/hr-pin/open', { pin: '8520' }); const kept = b.jar.hr_pin; await b('POST', '/api/hr-pin/lock', {}); assertEqual(b.jar.hr_pin, undefined); assertEqual((await b('GET', SECRET[0])).status, 423); b.jar.hr_pin = kept; assertEqual((await b('GET', SECRET[0])).status, 423, 'cookie giữ lại từ trước lúc khoá không dùng được'); assertEqual((await b('POST', '/api/hr-pin/open', { pin: '8520' })).status, 200); assertEqual((await b('GET', SECRET[0])).status, 200);
  });
  await run.run('Được miễn: Nhân Sự, kế toán lương, quản trị; trưởng phòng chỉ có quyền xem nhân viên thì vẫn cần mã', async () => {
    for (const x of ['hr', 'ad', 'kt']) { const b = browser(x); assertEqual((await b('GET', '/api/hr-pin/status')).body.exempt, true, x); assert((await b('GET', SECRET[2])).status !== 423, x); assertEqual((await b('POST', '/api/hr-pin/setup', { pin: '1357' })).status, 409); }
    assertEqual((await browser('hr')('GET', '/api/hr-profile/by-code/BL1')).status, 200); const tp = browser('tp'); assertEqual((await tp('GET', '/api/hr-pin/status')).body.exempt, false); assertEqual((await tp('GET', '/api/hr-profile/by-username/nv')).status, 423);
  });
  await run.run('Số phút tự khoá: chỉ Nhân Sự quản lý hồ sơ sửa được, từ 1 đến 120', async () => {
    assertEqual((await browser('nv')('PUT', '/api/hr-pin/config', { idleMinutes: 60 })).status, 403); assertEqual((await browser('ad')('PUT', '/api/hr-pin/config', { idleMinutes: 60 })).status, 403); const hr = browser('hr'); for (const n of [0, 121, 1.5, 'x', null]) assertEqual((await hr('PUT', '/api/hr-pin/config', { idleMinutes: n })).status, 400); assertEqual((await hr('PUT', '/api/hr-pin/config', { idleMinutes: 20 })).status, 200); assertEqual((await browser('nv')('GET', '/api/hr-pin/status')).body.idleMinutes, 20);
  });
  await run.run('Tệp hợp đồng: chưa nhập mã không tải được; Nhân Sự tải bình thường', async () => {
    const nv = DATA.users[0]; assertEqual([await authorizeFileAccess(nv, '/uploads/hd1.pdf', 'view'), await authorizeFileAccess(nv, '/uploads/hd1.pdf', 'download', async () => false), await authorizeFileAccess(nv, '/uploads/hd1.pdf', 'download', async () => true), await authorizeFileAccess(DATA.users[1], '/uploads/hd1.pdf', 'view', async () => true), await authorizeFileAccess(u('hc', { hrContractManage: true }), '/uploads/hd1.pdf', 'view')].join(), 'false,false,true,false,true');
  });
  await run.run('Tiến trình khác còn giữ dữ liệu cũ: vừa tạo mã xong không bị hỏi lại', async () => {
    delete DATA.hrPins.nv2; stale = { hrPins: {} }; const b = browser('nv2'); assertEqual((await b('POST', '/api/hr-pin/setup', { pin: '2580' })).status, 200); assertEqual((await b('GET', SECRET[2])).status, 200); assertEqual((await b('GET', '/api/hr-pin/status')).body.hasPin, true); stale = null;
  });
  await run.run('Nhập đúng từ lần đầu thì không ghi CSDL; đổi tên đăng nhập thì mã đi theo, xoá tài khoản thì xoá mã', async () => {
    const b = browser('nv'), before = writes; assertEqual((await b('POST', '/api/hr-pin/open', { pin: '8520' })).status, 200); assertEqual(writes, before); const { cascadeUsernameChangesToHrPins: go } = require('../lib/hrPin'), h = DATA.hrPins.nv.hash;
    await go([{ oldValue: 'nv', newValue: 'nv.moi' }], ['nv2']); assertEqual([DATA.hrPins['nv.moi'].hash === h, 'nv' in DATA.hrPins, 'nv2' in DATA.hrPins].join(), 'true,false,false'); await go([{ oldValue: 'nv.moi', newValue: 'nv' }], []); assertEqual(DATA.hrPins.nv.hash, h); const w = writes; await go([], ['khong-co']); assertEqual(writes, w);
  });
  await run.run('Tệp: thiếu mã thì báo cần nhập mã, không báo thiếu quyền', async () => { const pin = async () => false; await authorizeFileAccess(DATA.users[0], '/uploads/hd1.pdf', 'view', pin); assertEqual(pin.needed, true); const other = async () => false; await authorizeFileAccess(DATA.users[1], '/uploads/hd1.pdf', 'view', other); assertEqual(other.needed, undefined); });
  await run.run('Dữ liệu chung không trả mã PIN; không đọc, ghi được qua đường dữ liệu chung', async () => {
    const b = browser('nv'), r = await b('GET', '/api/data'); assertEqual(r.status, 200); assert(DATA.hrPins.nv.hash && !JSON.stringify(r.body).includes('hrPin') && !JSON.stringify(r.body).includes(DATA.hrPins.nv.hash)); for (const k of ['hrPins', 'hrPinConfig']) { assert((await browser('ad')('GET', `/api/data/${k}`)).status >= 400); assert((await browser('ad')('POST', `/api/data/${k}`, {})).status >= 400); }
  });
  server.close(); run.summary();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
