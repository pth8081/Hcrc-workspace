// tests/test-attendance-sql.js — v32.94: câu SQL của lib/attendanceStore.js, lib/attendanceSource.js, đổi mã nhân viên và dọn tệp mồ côi
// (CSDL giả ghi lại câu lệnh + tham số). Cú pháp T-SQL chỉ kiểm được trên máy chủ thật; ở đây chặn sai tên cột và quét cả bảng.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), fs = require('fs'), path = require('path');
const { sql } = require('../db');
const log = []; let answer = () => [];
class Req { constructor() { this.p = {}; } input(n, t, v) { this.p[n] = v === undefined ? t : v; return this; } async query(q) { log.push({ q: q.replace(/\s+/g, ' ').trim(), p: this.p }); return { recordset: answer(q, this.p) || [], rowsAffected: [1] }; } async execute() { return { returnValue: 0 }; } }
class Tx { async begin() {} async commit() {} async rollback() {} }
const pools = [];
class Pool { constructor(cfg) { this.cfg = cfg; pools.push(this); } on() {} async connect() { return this; } request() { return new Req(); } async close() { this.closed = true; } }
sql.Request = Req; sql.Transaction = Tx; sql.ConnectionPool = Pool;
require('../db').getPool = async () => ({ request: () => new Req() });
const appData = {};
const f = require.resolve('../lib/appData');
require.cache[f] = { id: f, filename: f, loaded: true, exports: { getAppDataValue: async k => appData[k] ?? null, getAppDataValueCached: async k => appData[k] ?? null, setAppDataValueIfMissing: async (k, v) => { appData[k] ??= v; }, withLockedAppDataValue: async (k, fn) => (appData[k] = await fn(appData[k])) }, children: [], paths: [] };
const store = require('../lib/attendanceStore'), source = require('../lib/attendanceSource'), recordStore = require('../lib/recordStore');
const ddl = fs.readFileSync(path.join(__dirname, '../sql/schema.sql'), 'utf8').match(/CREATE TABLE dbo\.AttendanceRecords \(([\s\S]*?)\n    \);/)[1];
const columns = new Set([...ddl.matchAll(/^\s+([A-Z]\w+)\s/gm)].map(m => m[1]));
let ok = 0, bad = 0;
const test = async (n, fn) => { log.length = 0; try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.message}`); } };
(async () => {
  await test('Đọc theo khoảng ngày + nhân viên: đúng cột trong schema.sql, giá trị đi bằng tham số, không quét cả bảng', async () => {
    await store.queryAttendance({ from: '2026-12-01', to: '2026-12-31', employeeCodes: ["BL1'; --", 'BL2'], pendingOnly: true });
    const { q, p } = log[0]; assert(q.includes('WHERE') && !q.includes("BL1'")); assert.deepStrictEqual(Object.values(p), ['2026-12-01', '2026-12-31', "BL1'; --", 'BL2']);
    for (const c of q.match(/\b(WorkDate|EmployeeCode|Payload|RecordType|Id)\b/g)) assert(columns.has(c), c);
    for (const c of ['WorkDate >=', 'WorkDate <=', 'EmployeeCode IN (@c0,@c1)', '"status":"PENDING"']) assert(q.includes(c), c + ' ← ' + q);
    await store.queryAttendance({ employeeCodes: [] }); assert.strictEqual(log.length, 1, 'không có mã nào thì không hỏi CSDL');
  });
  await test('Tệp đính kèm: chỉ quét nội dung 1 lần đầu, sau đó tra theo Id; bản ghi mới được nhớ', async () => {
    answer = (q) => (q.includes('SELECT Id') ? [{ Id: '5' }] : [{ Payload: JSON.stringify({ id: 5, f: '/uploads/a.pdf' }) }]);
    await store.getAttendanceWithFiles(); await store.rememberAttendanceFile({ id: 9, f: '/uploads/b.pdf' }); await store.rememberAttendanceFile({ id: 10 }); await store.getAttendanceWithFiles();
    assert.strictEqual(log.filter(x => x.q.includes('LIKE')).length, 1); assert(log.at(-1).q.endsWith('WHERE Id IN (5,9)'), log.at(-1).q);
  });
  await test('Dọn tệp mồ côi: tệp của bản ghi công còn dùng thì giữ; không LIKE trên bảng AttendanceRecords', async () => {
    const dir = path.join(__dirname, '../uploads'); fs.mkdirSync(dir, { recursive: true });
    const used = `test-att-${process.pid}-a.pdf`, orphan = `test-att-${process.pid}-b.pdf`; for (const n of [used, orphan]) fs.writeFileSync(path.join(dir, n), 'x');
    answer = (q) => (q.includes('Id IN') ? [{ Payload: JSON.stringify({ id: 5, f: `/uploads/${used}` }) }] : []);
    try { const r = await recordStore.unlinkUnreferencedUploads(new Set([`/uploads/${used}`, `/uploads/${orphan}`])); assert.deepStrictEqual([r.kept, r.removed], [[`/uploads/${used}`], [`/uploads/${orphan}`]]); assert(!log.some(x => x.q.includes('AttendanceRecords WHERE Payload LIKE'))); assert(log.some(x => x.q.includes('TrashBin'))); }
    finally { for (const n of [used, orphan]) fs.rmSync(path.join(dir, n), { force: true }); }
  });
  await test('Đổi mã nhân viên: chỉ đọc và khoá bản ghi công của mã cũ', async () => {
    answer = (q) => (q.includes('AttendanceRecords') && q.includes('SELECT') ? [{ Id: 1, Payload: JSON.stringify({ id: 1, employeeCode: 'BL1', workDate: '2026-12-01', recordType: 'WORK' }), Code: null }] : []);
    await require('../lib/catalogRename').cascadeEmployeeCodeRename('BL1', 'BL2');
    const read = log.find(x => x.q.includes('FROM dbo.AttendanceRecords')); assert(read.q.endsWith('WHERE EmployeeCode = @whereValue') && read.p.whereValue === 'BL1', read.q);
    const write = log.find(x => x.q.startsWith('UPDATE dbo.AttendanceRecords')); assert(JSON.parse(write.p.payload).employeeCode === 'BL2');
  });
  await test('CSDL đối tác: lọc ngày bằng tham số, tên bảng/cột trong ngoặc vuông, mã hoá theo cấu hình, luôn đóng kết nối', async () => {
    const cfg = source.buildSourceConfig({ enabled: true, encrypt: true, host: 'h', database: 'd', user: 'u', password: 'p', syncFrom: '2026-12-01', view: 'dbo.vw_ATTLOG_HR', colStore: 'StoreCode', colEmployee: 'EmployeeCode', colTime: 'PunchTime', colStatus: 'MappingStatus' }, {}, 'admin');
    answer = () => []; await source.fetchPunches(cfg, '2026-12-24', '2026-12-26');
    const { q, p } = log[0]; assert.deepStrictEqual(p, { from: '2026-12-24', to: '2026-12-26' });
    for (const x of ['FROM [dbo].[vw_ATTLOG_HR]', '[PunchTime] >= CONVERT(datetime, @from, 120)', '[PunchTime] < CONVERT(datetime, @to, 120)', 'CONVERT(varchar(19), [PunchTime], 120) AS PunchAt', 'ORDER BY PunchAt', '[StoreCode]', '[EmployeeCode]', '[MappingStatus]', 'GROUP BY']) assert(q.includes(x), x);
    assert(!/\b(INSERT|UPDATE|DELETE|EXEC)\b/i.test(q)); const pool = pools.at(-1); assert(pool.closed && pool.cfg.options.encrypt === true && pool.cfg.password === 'p');
    answer = () => { throw new Error('hỏng'); }; await assert.rejects(source.fetchPunches(cfg, '2026-12-24', '2026-12-26')); assert(pools.at(-1).closed, 'lỗi cũng phải đóng');
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
