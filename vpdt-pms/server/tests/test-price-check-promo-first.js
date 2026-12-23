// tests/test-price-check-promo-first.js — Kiểm Tra Giá: khuyến mại trước, không có mới lấy giá thường (v32.79).
// Chạy THẬT route POST /api/shelf-stock/price-check + lib/priceCheckApiClient.js với 1 server HTTP giả lập BRGMART.
'use strict';
const http = require('http');
const path = require('path');
function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
}
const USER = { username: 'nva', name: 'NV A', dept: 'Siêu Thị A', perms: { shelfRecordCreate: true }, active: true };
const APP = { stores: ['Siêu Thị A'], storeExternalCodes: {}, inventoryApiConfig: null };
stubModule('lib/auth', {
  requireAuth: (req, res, next) => { req.user = USER; req.freshUser = USER; req.allUsers = [USER]; next(); },
  blockIfMustChangePassword: (req, res, next) => next()
});
const get = async (k) => (k in APP ? APP[k] : null);
stubModule('lib/appData', {
  getAppDataValue: get, getAppDataValueCached: get, setAppDataValue: async (k, v) => { APP[k] = v; },
  withLockedAppDataValue: async (k, fn) => (APP[k] = await fn(await get(k)))
});
const express = require('express');
const { createRunner, assert, assertEqual } = require('./testHarness');

let prices = {}; // Mã Điểm -> object trả về | mã HTTP lỗi
let asked = [];
const listen = (server) => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));

(async () => {
  const partner = http.createServer((req, res) => {
    const code = new URL(req.url, 'http://x').searchParams.get('maDiem');
    asked.push(code);
    const hit = prices[code] === undefined ? 404 : prices[code];
    if (hit === 'HANG') return; // treo, không trả lời
    res.writeHead(typeof hit === 'number' ? hit : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(typeof hit === 'number' ? { error: 'lỗi' } : { maHang: '1001333876', tenHang: 'Kiwi', ...hit }));
  });
  process.env.BRGMART_INVENTORY_API_KEY = 'k';
  process.env.BRGMART_INVENTORY_API_BASE_URL = `http://127.0.0.1:${await listen(partner)}`;
  const app = express();
  app.use(express.json());
  app.use('/api/shelf-stock', require('../routes/shelfStock'));
  const server = http.createServer(app);
  const port = await listen(server);
  const check = async (maDiem, mock) => {
    APP.storeExternalCodes = { 'Siêu Thị A': maDiem }; prices = mock; asked = [];
    const res = await fetch(`http://127.0.0.1:${port}/api/shelf-stock/price-check`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ maHang: '1001333876' }) });
    return { status: res.status, ...(await res.json()) };
  };
  const run = createRunner();
  const KM = { giaThuong: 200000, giaKhuyenMai: 175900, coKhuyenMai: true };
  const THUONG = { giaThuong: 200000, giaKhuyenMai: null, coKhuyenMai: false };
  try {
    await run.run('Đúng tài liệu đối tác: có khuyến mại -> lấy khuyến mại', async () => {
      const r = await check('217', { 217: KM });
      assertEqual(r.coKhuyenMai, true); assertEqual(r.giaKhuyenMai, 175900); assertEqual(r.giaThuong, 200000);
    });
    await run.run('Giá gửi dạng chuỗi vẫn nhận', async () => {
      const r = await check('217', { 217: { giaThuong: '200000.00', giaKhuyenMai: '175900', coKhuyenMai: 'true' } });
      assertEqual(r.coKhuyenMai, true); assertEqual(r.giaKhuyenMai, 175900); assertEqual(r.giaThuong, 200000);
    });
    await run.run('Có giá khuyến mại nhưng thiếu cờ -> vẫn là khuyến mại', async () => {
      assertEqual((await check('217', { 217: { giaThuong: 200000, giaKhuyenMai: 175900 } })).coKhuyenMai, true);
    });
    await run.run('Đối tác nói rõ không khuyến mại, hoặc giá khuyến mại rỗng/0 -> giá thường', async () => {
      for (const m of [THUONG, { ...KM, coKhuyenMai: false }, { ...KM, coKhuyenMai: 'false' }, { ...KM, coKhuyenMai: 0 }, { ...KM, coKhuyenMai: '0' }, { ...KM, giaKhuyenMai: '175.900' }, { ...KM, giaKhuyenMai: 0 }, { ...KM, giaKhuyenMai: '' }, { ...KM, giaKhuyenMai: null }]) {
        const r = await check('217', { 217: m });
        assertEqual(r.coKhuyenMai, false, JSON.stringify(m)); assertEqual(r.giaThuong, 200000);
      }
    });
    await run.run('Tài liệu 1.4: coKhuyenMai là số 1/0, có giaApDung', async () => {
      let r = await check('217', { 217: { giaThuong: 24000, giaKhuyenMai: 21500, coKhuyenMai: 1, giaApDung: 21500 } });
      assertEqual(r.coKhuyenMai, true); assertEqual(r.giaKhuyenMai, 21500); assertEqual(r.giaThuong, 24000);
      r = await check('217', { 217: { giaThuong: 24000, giaKhuyenMai: null, coKhuyenMai: 0, giaApDung: 24000 } });
      assertEqual(r.coKhuyenMai, false); assertEqual(r.giaThuong, 24000);
    });
    await run.run('Tài liệu 1.5: có đơn vị tính thì trả về; thiếu, null hoặc rỗng thì null, giá không đổi (v32.90)', async () => {
      const out = [];
      for (const d of [{ donViTinh: ' Hộp ' }, { donViTinh: null }, { donViTinh: '  ' }, { donViTinh: { ten: 'Hộp' } }, {}]) { const r = await check('217', { 217: { ...KM, coKhuyenMai: 1, giaApDung: 175900, ...d } }); out.push(r.donViTinh, r.giaKhuyenMai); }
      assertEqual(JSON.stringify(out), JSON.stringify(['Hộp', 175900, null, 175900, null, 175900, null, 175900, null, 175900]));
    });
    await run.run('Các trường lệch nhau -> theo giaApDung (giá tính tiền chính thức)', async () => {
      let r = await check('217', { 217: { giaThuong: 24000, giaKhuyenMai: null, coKhuyenMai: 0, giaApDung: 21500 } });
      assertEqual(r.coKhuyenMai, true); assertEqual(r.giaKhuyenMai, 21500);
      r = await check('217', { 217: { giaThuong: 24000, giaKhuyenMai: 21500, coKhuyenMai: 1, giaApDung: 24000 } });
      assertEqual(r.coKhuyenMai, false);
      r = await check('217', { 217: { giaThuong: 24000, giaKhuyenMai: 21500, coKhuyenMai: 1, giaApDung: null } });
      assertEqual(r.giaKhuyenMai, 21500);
    });
    await run.run('giaApDung không thấp hơn giá thường, hoặc thiếu giá thường -> là giá thường, không gắn nhãn khuyến mại (v32.85)', async () => {
      for (const [m, gia] of [[{ giaThuong: 24000, giaApDung: 30000 }, 30000], [{ giaApDung: 24000 }, 24000], [{ giaThuong: '24000.0000', giaApDung: 24000 }, 24000]]) {
        const r = await check('217', { 217: m });
        assertEqual(r.coKhuyenMai, false, JSON.stringify(m)); assertEqual(r.giaThuong, gia);
      }
    });
    await run.run('Nhiều Mã Điểm: mã đầu giá thường, mã sau có khuyến mại -> lấy khuyến mại', async () => {
      const r = await check('217,305', { 217: THUONG, 305: KM });
      assertEqual(r.coKhuyenMai, true); assertEqual(r.giaKhuyenMai, 175900); assertEqual(r.chuaHoiDu, undefined);
    });
    await run.run('Nhiều Mã Điểm: mã đầu có khuyến mại -> lấy mã đầu', async () => {
      assertEqual((await check('217,305', { 217: KM, 305: THUONG })).coKhuyenMai, true);
    });
    await run.run('Nhiều Mã Điểm: không mã nào khuyến mại -> giá thường của mã đầu tiên có giá', async () => {
      assertEqual((await check('217,305', { 217: THUONG, 305: { ...THUONG, giaThuong: 210000 } })).giaThuong, 200000);
      assertEqual((await check('217,305', { 305: { ...THUONG, giaThuong: 210000 } })).giaThuong, 210000);
    });
    await run.run('3 Mã Điểm: mã giữa không có giá hoặc bị lỗi, mã cuối có khuyến mại -> vẫn lấy khuyến mại', async () => {
      for (const e of [404, 403, 500]) assertEqual((await check('217,305,400', { 217: THUONG, 305: e, 400: KM })).giaKhuyenMai, 175900, String(e));
    });
    await run.run('Mã đầu trả về nhưng không có giá -> lấy giá thường của mã sau', async () => {
      assertEqual((await check('217,305', { 217: { ...THUONG, giaThuong: null }, 305: THUONG })).giaThuong, 200000);
    });
    await run.run('Mã sau lỗi máy chủ/quá tần suất/treo -> trả giá thường trong 6 giây, báo chưa hỏi đủ', async () => {
      for (const e of [500, 429, 'HANG']) {
        const t = Date.now(), r = await check('217,305', { 217: THUONG, 305: e });
        assertEqual(r.giaThuong, 200000, String(e)); assertEqual(r.chuaHoiDu, true, String(e)); assert(Date.now() - t < 6000, `${e}: ${Date.now() - t}ms`);
      }
      assertEqual((await check('217,305', { 217: THUONG })).chuaHoiDu, undefined, '404 là câu trả lời rõ ràng');
    });
    await run.run('Mã sau lỗi (404/403) thì vẫn trả giá thường của mã trước; cả hai 404 -> 404', async () => {
      for (const e of [404, 403]) { const r = await check('217,305', { 217: THUONG, 305: e }); assertEqual(r.status, 200); assertEqual(r.giaThuong, 200000); }
      const r = await check('217,305', {}); assertEqual(r.status, 404); assert(r.error);
    });
  } finally { partner.closeAllConnections(); server.close(); partner.close(); }
  run.summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
