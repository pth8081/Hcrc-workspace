// tests/test-roster-sql.js — v32.97: câu SQL của lib/rosterStore.js (CSDL giả ghi lại câu lệnh + tham số). Cú pháp T-SQL chỉ kiểm được trên
// máy chủ thật; ở đây chặn sai tên cột, quét cả bảng và chèn chuỗi thẳng vào câu lệnh.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), fs = require('fs'), path = require('path');
const { sql } = require('../db');
const log = [], tx = []; let answer = () => [];
class Req { constructor() { this.p = {}; } input(n, t, v) { this.p[n] = v === undefined ? t : v; return this; } async query(q) { log.push({ q: q.replace(/\s+/g, ' ').trim(), p: this.p }); return { recordset: answer(q, this.p) || [], rowsAffected: [1] }; } }
sql.Request = Req; sql.Transaction = class { async begin() { tx.push('begin'); } async commit() { tx.push('commit'); } async rollback() { tx.push('rollback'); } };
require('../db').getPool = async () => ({ request: () => new Req() });
const store = require('../lib/rosterStore');
const ddl = fs.readFileSync(path.join(__dirname, '../sql/schema.sql'), 'utf8').match(/CREATE TABLE dbo\.ShiftRoster \(([\s\S]*?)\n    \);/)[1];
const columns = new Set([...ddl.matchAll(/^\s+([A-Z]\w+)\s/gm)].map(m => m[1]));
let ok = 0, bad = 0;
const test = async (n, fn) => { log.length = 0; tx.length = 0; try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.message}`); } };
(async () => {
  await test('Đọc theo ngày, siêu thị, mã nhân viên, Id: có WHERE, giá trị đi bằng tham số', async () => {
    await store.queryRoster({ from: '2026-12-01', to: '2026-12-31', storeCode: "A'; --", employeeCodes: ["BL1'"], ids: [5, 'x', 6] });
    const { q, p } = log[0]; assert.deepStrictEqual(p, { from: '2026-12-01', to: '2026-12-31', store: "A'; --", c0: "BL1'" });
    assert(q.endsWith('WHERE WorkDate >= CONVERT(date, @from, 23) AND WorkDate <= CONVERT(date, @to, 23) AND StoreCode = @store AND (Id IN (5,6) OR EmployeeCode IN (@c0))'), q);
    for (const c of ['WorkDate', 'StoreCode', 'EmployeeCode', 'Id', 'Payload', 'Status']) assert(columns.has(c), c);
  });
  await test('Không có điều kiện nào thì báo lỗi; danh sách rỗng thì không hỏi CSDL; quá nhiều mã thì lọc lại ở ứng dụng', async () => {
    await assert.rejects(store.queryRoster({})); assert.deepStrictEqual(await store.queryRoster({ ids: [], employeeCodes: [] }), []); assert.deepStrictEqual(await store.queryRoster({ ids: [undefined] }), []); assert.strictEqual(log.length, 0);
    answer = () => [{ Payload: '{"id":1,"employeeCode":"M0"}' }, { Payload: '{"id":2,"employeeCode":"Z"}' }, { Payload: '{"id":9,"employeeCode":"Z"}' }];
    const r = await store.queryRoster({ from: '2026-12-01', employeeCodes: Array.from({ length: 600 }, (_, i) => `M${i}`), ids: [9] }); assert.deepStrictEqual(r.map(x => x.id), [1, 9]); assert(!log[0].q.includes(' IN '), log[0].q); answer = () => [];
  });
  await test('Ghi nhiều dòng: một giao dịch, tối đa 200 dòng một câu, Id khác nhau; trùng Id thì cấp lại; lỗi khác thì hoàn tác', async () => {
    const rows = () => Array.from({ length: 450 }, (_, i) => ({ employeeCode: `BL${i}`, workDate: '2026-12-01', storeCode: 'A', status: 'SCHEDULED', shiftTemplateId: 1 }));
    const saved = await store.insertRosterBatch(rows()); assert.strictEqual(log.length, 3); assert.deepStrictEqual(tx, ['begin', 'commit']); assert.strictEqual(new Set(saved.map(r => r.id)).size, 450); assert(saved.every(r => Number.isSafeInteger(r.id)));
    assert(Math.max(...log.map(l => Object.keys(l.p).length)) < 2100, 'giới hạn tham số của SQL Server'); assert(log[0].q.startsWith('INSERT INTO dbo.ShiftRoster (Id, EmployeeCode, WorkDate, StoreCode, Status, Payload)')); assert.strictEqual(JSON.parse(log[0].p.p0).id, log[0].p.i0);
    let n = 0; answer = () => { if (n++ === 0) throw Object.assign(new Error('dup'), { number: 2627 }); }; tx.length = 0; await store.insertRosterBatch(rows().slice(0, 1)); assert.deepStrictEqual(tx, ['begin', 'rollback', 'begin', 'commit']);
    answer = () => { throw new Error('hỏng'); }; tx.length = 0; await assert.rejects(store.insertRosterBatch(rows().slice(0, 1))); assert.deepStrictEqual(tx, ['begin', 'rollback']); answer = () => [];
  });
  await test('Đếm mẫu ca đang dùng: đúng mã, không lẫn 5 với 55', async () => {
    answer = () => [{ N: 3 }]; assert.deepStrictEqual(await store.countRosterByTemplate([5, 'x']), [{ shiftTemplateId: 5, count: 3 }]); assert(log[0].q.includes(`LIKE N'%"shiftTemplateId":5[,}]%'`), log[0].q); assert.strictEqual(log.length, 1);
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
