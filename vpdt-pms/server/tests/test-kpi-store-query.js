// tests/test-kpi-store-query.js — v33.35: lib/kpiReviewStore.js đọc phiếu và nhật ký trong một tháng: ít mã thì đưa vào câu lệnh, nhiều mã thì đọc cả tháng rồi lọc, kết quả như nhau. CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), asked = [], rows = Array.from({ length: 400 }, (_, i) => ({ employeeCode: `BL${i}`, month: '2027-01' }));
const dbFile = require.resolve('../db'), T = new Proxy(function () {}, { get: (_, k) => (k === 'MAX' ? 1 : T), apply: () => T });
require.cache[dbFile] = { id: dbFile, filename: dbFile, loaded: true, children: [], paths: [], exports: { sql: T, getPool: async () => ({ request: () => { const p = {}, r = { input: (n, t, v) => { p[n] = v; return r; }, query: async (text) => { const codes = Object.entries(p).filter(([k]) => /^c\d+$/.test(k)).map(([, v]) => v); asked.push({ text, params: Object.keys(p).length }); return { recordset: rows.filter(x => !text.includes('EmployeeCode IN') || codes.includes(x.employeeCode)).map(x => ({ Payload: JSON.stringify(x) })) }; } }; return r; } }) } };
const store = require('../lib/kpiReviewStore'), codes = (n) => Array.from({ length: n }, (_, i) => `BL${i * 2}`);
let ok = 0, bad = 0; const test = async (n, fn) => { asked.length = 0; try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack}`); } }, got = (l) => l.map(r => r.employeeCode).join();
(async () => {
  await test('Một tháng: 100 mã thì lọc trong câu lệnh, 150 mã thì đọc cả tháng rồi lọc; đúng người', async () => {
    for (const n of [1, 100, 150]) { assert.strictEqual(got(await store.queryReviews({ from: '2027-01', employeeCodes: codes(n) })), codes(n).join()); assert.strictEqual(got(await store.queryEvents({ from: '2026-12-25', to: '2027-01-24', employeeCodes: codes(n) })), codes(n).join()); }
    assert.deepStrictEqual(asked.map(a => a.text.includes('EmployeeCode IN')), [true, true, true, true, false, false]); assert(asked.at(-1).params <= 2); assert(asked.every(a => /WHERE/.test(a.text)), 'không bao giờ đọc cả bảng');
  });
  await test('Nhiều tháng hoặc không có tháng: vẫn lọc theo mã trong câu lệnh', async () => {
    await store.queryReviews({ from: '2026-07', to: '2027-01', employeeCodes: codes(150) }); await store.queryReviews({ employeeCodes: codes(150) }); await store.queryEvents({ from: '2020-01-01', to: '2100-12-31', employeeCodes: codes(150) }); assert(asked.every(a => a.text.includes('EmployeeCode IN')));
    assert.deepStrictEqual(await store.queryReviews({ from: '2027-01', employeeCodes: [] }), []); assert.strictEqual(asked.length, 3);
  });
  await test('Bảng tổng hợp chờ bản ký (33.99): bình thường đọc một câu, có bảng bị trả lại mới đọc thêm các bảng khác cùng tháng', async () => {
    const sums = require('../lib/kpiSummaryStore'), keep = rows.splice(0), sheet = (dept, status, sign, ...c) => ({ month: '2027-01', dept, status, sign, rows: c.map(code => ({ code })) }); rows.push(sheet('A', 'SIGN', true, 'x')); assert.deepStrictEqual([...await sums.held({ from: '2027-01' })], [['2027-01|x', 'A']]); assert.strictEqual(asked.length, 1); assert(asked[0].text.includes(`"sign":true`) && asked[0].params === 2);
    rows.splice(0, 1, sheet('A', 'RETURNED', true, 'x', 'y'), sheet('B', 'DONE', true, 'x')); assert.deepStrictEqual([...await sums.held({ from: '2027-01' })], [['2027-01|y', 'A']]); assert.strictEqual(asked.length, 3); assert(JSON.stringify(sheet('A', 'SIGN', true)).includes('"sign":true')); rows.splice(0, rows.length, ...keep);
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
