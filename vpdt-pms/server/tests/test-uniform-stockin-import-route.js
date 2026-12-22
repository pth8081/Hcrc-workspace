// server/tests/test-uniform-stockin-import-route.js
//
// Nhập Kho Trung Tâm (Đồng Phục) bằng file: gọi ROUTE THẬT /api/uniform-stock-in (chỉ stub lưu trữ/đăng nhập).
//
// Chạy: node server/tests/test-uniform-stockin-import-route.js
'use strict';
const assert = require('assert');
const path = require('path');
const express = require('express');
const ExcelJS = require('exceljs');

function stub(rel, over) {
  const f = require.resolve(path.join('..', rel));
  const real = require(f);
  require.cache[f] = { id: f, filename: f, loaded: true, exports: { ...real, ...over }, children: [], paths: [] };
}
const HC = { username: 'hc', name: 'Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true } };
const catalog = [{ id: 1, name: 'Áo Polo', sizes: ['M', 'L'] }, { id: 2, name: 'Giày', sizes: ['39', '40'] }];
let cur, db, failInsert, inserts;
stub('lib/auth', { requireAuth: (req, res, next) => { req.user = { username: cur.username }; req.freshUser = cur; next(); }, blockIfMustChangePassword: (q, s, n) => n() });
stub('lib/appData', { getAllAppData: async () => ({ uniformCatalog: catalog }), getAppDataValue: async () => catalog });
stub('lib/uploadRateLimiter', {});
require.cache[require.resolve('../lib/uploadRateLimiter')].exports = (q, s, n) => n();
stub('lib/recordStore', {
  getAllForCollection: async () => [...db], withAppLock: async (k, fn) => fn(),
  insertRecordsBatch: async (c, r) => { inserts++; if (failInsert) throw new Error('SQL timeout'); db.push(...r); return r; }
});

const app = express().use(express.json({ limit: '5mb' })).use('/api/uniform-stock-in', require('../routes/uniformStockInImport'));
let base, passed = 0, failed = 0;
async function test(name, fn) {
  cur = HC; db = []; failInsert = false; inserts = 0;
  try { await fn(); passed++; console.log('PASS:', name); } catch (e) { failed++; console.log('FAIL:', name, '->', e.message); }
}
const template = async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await (await fetch(`${base}/template`)).arrayBuffer()));
  return wb;
};
const xlsx = async (rows, header = ['Tên Mặt Hàng', 'Size', 'Số Lượng Nhập', 'Ghi Chú']) => {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S'); ws.addRow(header); rows.forEach(r => ws.addRow(r));
  return wb.xlsx.writeBuffer();
};
async function parse(data, name = 'kho.xlsx') {
  const fd = new FormData(); fd.append('file', new Blob([data]), name);
  const r = await fetch(`${base}/parse`, { method: 'POST', body: fd });
  return { status: r.status, body: await r.json() };
}
async function apply(items, importId = 'luot-nhap-01') {
  const r = await fetch(`${base}/apply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items, importId }) });
  return { status: r.status, body: await r.json() };
}

const srv = app.listen(0, '127.0.0.1', async () => {
  base = `http://127.0.0.1:${srv.address().port}/api/uniform-stock-in`;
  await test('File mẫu có đủ mặt hàng — size; điền số rồi nhập lại đọc đúng, dòng trống bỏ qua', async () => {
    const wb = await template(); const ws = wb.worksheets[0];
    assert.strictEqual(ws.rowCount, 5);
    ws.getCell('C2').value = 10; ws.getCell('C4').value = 1000; ws.getCell('D4').value = 'Đợt 2'; ws.getCell('C5').value = 0;
    const { status, body } = await parse(await wb.xlsx.writeBuffer());
    assert.strictEqual(status, 200);
    assert.deepStrictEqual(body.items, [{ name: 'Áo Polo', size: 'M', qty: 10, note: '' }, { name: 'Giày', size: '39', qty: 1000, note: 'Đợt 2' }]);
    assert.strictEqual(body.skipped, 2); assert.strictEqual(body.errors.length, 0);
    assert.strictEqual(inserts, 0, 'đọc file không được ghi kho');
  });
  await test('Dòng sai bị báo đúng số dòng: 1.000, số âm, số lẻ, hàng lạ, size lạ, trùng dòng', async () => {
    const { body } = await parse(await xlsx([['Áo Polo', 'M', '1.000'], ['Áo Polo', 'M', -5], ['Áo Polo', 'M', 2.5], ['Mũ', 'M', 1], ['Áo Polo', 'XL', 1], [' áo  polo ', 'l', 7], ['Áo Polo', 'L', 3], ['Giày', '39', '00'], ['Giày', '39', { formula: 'A1/0', result: { error: '#DIV/0!' } }], ['Giày', '40', { formula: '1+1' }]]));
    assert.deepStrictEqual(body.items, [{ name: 'Áo Polo', size: 'L', qty: 7, note: '' }]);
    assert.deepStrictEqual(body.errors.map(e => e.row), [2, 3, 4, 5, 6, 8, 10, 11]);
    assert.strictEqual(body.skipped, 1, 'chỉ dòng 00 là bỏ qua');
  });
  await test('Thiếu cột Số Lượng: từ chối, báo rõ tên cột', async () => {
    const r = await parse(await xlsx([['Áo Polo', 'M']], ['Tên Mặt Hàng', 'Size']));
    assert.strictEqual(r.status, 400); assert(r.body.error.includes('Số Lượng Nhập'));
    assert.strictEqual((await parse(Buffer.from('Tên Mặt Hàng,Size,Số Lượng Nhập\nÁo Polo,M,1,000'), 'kho.csv')).status, 400, 'CSV không nhận');
  });
  await test('Danh mục có 2 tên chỉ khác hoa/thường: khớp đúng tên ghi trong file, không chắc thì báo lỗi', async () => {
    catalog.push({ id: 3, name: 'áo polo', sizes: ['M'] });
    try {
      const { body } = await parse(await xlsx([['Áo Polo', 'M', 5], ['áo polo', 'M', 6], ['ÁO POLO', 'M', 7]]));
      assert.deepStrictEqual(body.items.map(i => [i.name, i.qty]), [['Áo Polo', 5], ['áo polo', 6]]);
      assert.deepStrictEqual(body.errors.map(e => e.row), [4]);
    } finally { catalog.pop(); }
  });
  await test('Ghi kho: đủ dòng, id khác nhau, đúng người nhập', async () => {
    const r = await apply([{ name: 'Áo Polo', size: 'M', qty: 5, note: '' }, { name: 'Giày', size: '40', qty: 6, note: 'x' }]);
    assert.strictEqual(r.status, 200); assert.strictEqual(db.length, 2);
    assert.notStrictEqual(db[0].id, db[1].id); assert.strictEqual(db[1].creator, 'hc'); assert.strictEqual(db[1].qty, 6); assert(db[0].createdAt);
  });
  await test('Bấm lại cùng lượt nhập: không cộng kho 2 lần', async () => {
    const items = [{ name: 'Áo Polo', size: 'M', qty: 5 }];
    await apply(items); const r = await apply(items);
    assert.strictEqual(db.length, 1); assert.strictEqual(r.body.items.length, 1);
    await apply(items, 'luot-nhap-02'); assert.strictEqual(db.length, 2, 'lượt khác thì cộng thêm');
  });
  await test('Một dòng sai (sửa request): từ chối cả lô, không ghi gì', async () => {
    for (const bad of [{ name: 'Mũ', size: 'M', qty: 1 }, { name: 'Áo Polo', size: 'M', qty: -1 }, { name: 'Áo Polo', size: 'M', qty: '5' }, null]) {
      const r = await apply([{ name: 'Áo Polo', size: 'M', qty: 5 }, bad]);
      assert.strictEqual(r.status, 400);
    }
    assert.strictEqual((await apply([])).status, 400);
    assert.strictEqual((await apply([{ name: 'Áo Polo', size: 'M', qty: 5 }], '')).status, 400);
    assert.strictEqual(db.length, 0);
  });
  await test('Lỗi CSDL: báo lỗi, thử lại được', async () => {
    failInsert = true; assert.strictEqual((await apply([{ name: 'Áo Polo', size: 'M', qty: 5 }])).status, 500);
    failInsert = false; assert.strictEqual((await apply([{ name: 'Áo Polo', size: 'M', qty: 5 }])).status, 200); assert.strictEqual(db.length, 1);
  });
  await test('Không có quyền Hành Chính hoặc bị khoá module: chặn cả 3 route', async () => {
    for (const perms of [{ uniformStoreManage: true }, { uniformManage: true, moduleAccess: { uniform: false } }]) {
      cur = { ...HC, perms };
      assert.strictEqual((await fetch(`${base}/template`)).status, 403);
      assert.strictEqual((await parse(Buffer.from('a'), 'a.csv')).status, 403);
      assert.strictEqual((await apply([{ name: 'Áo Polo', size: 'M', qty: 5 }])).status, 403);
    }
    assert.strictEqual(db.length, 0);
  });
  console.log(`==== ${passed}/${passed + failed} scenario(s) passed ====`);
  srv.close(); process.exit(failed ? 1 : 0);
});
