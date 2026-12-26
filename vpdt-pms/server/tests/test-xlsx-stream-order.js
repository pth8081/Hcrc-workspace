// tests/test-xlsx-stream-order.js — v32.97: file .xlsx xếp sheet TRƯỚC bảng chuỗi (đúng kiểu Excel lưu), nhiều sheet. Đọc nhiều lần phải luôn ra cùng
// nội dung và không phát sinh lỗi không ai bắt (trước đây: sai/thiếu ô vài % số lần, và ENOENT làm thoát tiến trình).
'use strict';
const assert = require('assert'), ExcelJS = require('exceljs'), JSZip = require('jszip');
const { streamFirstSheetRows, streamAllSheetsRows } = require('../lib/xlsxSafeRead');
const uncaught = []; process.on('uncaughtException', e => uncaught.push(e.message));
const reorder = async (buf, drop = []) => {
  const z = await JSZip.loadAsync(buf), names = Object.keys(z.files).filter(n => !z.files[n].dir && !drop.includes(n)), o = new JSZip();
  const first = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', ...names.filter(n => /worksheets\/sheet/.test(n))];
  for (const n of [...first, ...names.filter(x => !first.includes(x))]) o.file(n, await z.files[n].async('nodebuffer'));
  return o.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
};
let ok = 0, bad = 0;
const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.message.slice(0, 400)}`); } };
(async () => {
  const wb = new ExcelJS.Workbook(); const day = new Date(Date.UTC(2026, 11, 28));
  for (const s of ['Một', 'Hai', 'Ba']) { const ws = wb.addWorksheet(s); for (let i = 1; i <= 40; i++) { const r = ws.addRow([`${s} ${i}`, i, day, { formula: 'B1+1', result: i + 1 }, `chữ ${i % 7}`]); r.getCell(3).numFmt = 'dd/mm/yyyy'; } }
  const excel = await reorder(Buffer.from(await wb.xlsx.writeBuffer()));
  await test('Sheet đầu: 300 lần đọc ra đúng y nhau, đúng chuỗi, số, ngày, công thức', async () => {
    for (let n = 0; n < 300; n++) { const rows = []; await streamFirstSheetRows(excel, (c) => { rows.push(c); }, { raw: true }); assert.strictEqual(rows.length, 40); rows.forEach((c, i) => { assert.strictEqual(c[0], `Một ${i + 1}`); assert.strictEqual(c[1], i + 1); assert.strictEqual(c[2].toISOString(), day.toISOString()); assert.strictEqual(c[3].result, i + 2); assert.strictEqual(c[4], `chữ ${(i + 1) % 7}`); }); }
  });
  await test('Mọi sheet: 100 lần, đủ tên sheet và số dòng; bỏ qua sheet không cần', async () => {
    for (let n = 0; n < 100; n++) { const seen = {}; await streamAllSheetsRows(excel, (s, c) => { seen[s] = (seen[s] || 0) + 1; assert(c[0].startsWith(s)); }); assert.deepStrictEqual(seen, { 'Một': 40, 'Hai': 40, 'Ba': 40 }); }
    const only = new Set(); await streamAllSheetsRows(excel, (s) => { only.add(s); }, { shouldCollectSheet: s => s === 'Ba' }); assert.deepStrictEqual([...only], ['Ba']);
  });
  await test('Kiểu LibreOffice: sheet1 nằm cuối gói vẫn đọc đúng sheet đầu, đúng thứ tự mọi sheet', async () => {
    const z = await JSZip.loadAsync(excel), names = Object.keys(z.files).filter(n => !z.files[n].dir), o = new JSZip(), order = ['xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml', ...names.filter(n => !/worksheets\/sheet/.test(n)), 'xl/worksheets/sheet1.xml'];
    for (const n of order) o.file(n, await z.files[n].async('nodebuffer')); const lo = await o.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    for (let n = 0; n < 50; n++) { const rows = []; await streamFirstSheetRows(lo, (c) => { rows.push(c[0]); }); assert.strictEqual(rows[0], 'Một 1'); assert.strictEqual(rows.length, 40); }
    const seen = new Set(); await streamAllSheetsRows(lo, (s) => { seen.add(s); }); assert.deepStrictEqual([...seen], ['Một', 'Hai', 'Ba']);
  });
  await test('File lớn: đọc từng phần, không làm đứng tiến trình', async () => {
    const big = new ExcelJS.Workbook(), ws = big.addWorksheet('x'); for (let i = 0; i < 6000; i++) ws.addRow(Array.from({ length: 30 }, (_, k) => i * 1000 + k)); const buf = Buffer.from(await big.xlsx.writeBuffer());
    let last = Date.now(), max = 0; const t = setInterval(() => { max = Math.max(max, Date.now() - last); last = Date.now(); }, 5); last = Date.now(); let n = 0; await streamFirstSheetRows(buf, () => { n++; }); clearInterval(t); assert.strictEqual(n, 6000); assert(max < 1000, `đứng ${max}ms`);
  });
  await test('File không có bảng chuỗi (chuỗi ghi thẳng trong ô) và file chỉ có số', async () => {
    const n = new ExcelJS.Workbook(); n.addWorksheet('x').addRow([1, 2]); const out = []; await streamFirstSheetRows(await reorder(Buffer.from(await n.xlsx.writeBuffer()), ['xl/sharedStrings.xml']), (c) => { out.push(c); }, { raw: true }); assert.deepStrictEqual(out, [[1, 2]]);
  });
  await new Promise(r => setTimeout(r, 200)); await test('Không có lỗi nào lọt ra ngoài', async () => assert.deepStrictEqual(uncaught, []));
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
