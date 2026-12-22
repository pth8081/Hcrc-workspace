// tests/test-partner-api-cut-connection.js — đối tác ngắt kết nối giữa chừng thì phải báo lỗi, không treo (v32.68).
// Chạy: node tests/test-partner-api-cut-connection.js
'use strict';
const net = require('net');
const { checkPrice } = require('../lib/priceCheckApiClient');
const inventory = require('../lib/inventoryApiClient');
const sales = require('../lib/salesQuantityApiClient');
const server = net.createServer((s) => {
  s.on('error', () => {});
  s.once('data', () => { s.write('HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\n{"maHang":'); setTimeout(() => s.destroy(), 50); });
});
server.listen(0, '127.0.0.1', async () => {
  const c = { baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'k' };
  const calls = {
    'Giá Bán': () => checkPrice({ ...c, maHang: '1', maDiem: '1' }),
    'Tồn Kho': () => Object.values(inventory).find(f => /^fetch/.test(f.name))(c),
    'Số Lượng Bán': () => Object.values(sales).find(f => /^fetch/.test(f.name))({ ...c, tuNgay: '2026-12-01', denNgay: '2026-12-01' })
  };
  let failed = 0;
  for (const [name, call] of Object.entries(calls)) {
    const out = await Promise.race([call().then(() => 'có kết quả', e => e.message), new Promise(r => setTimeout(r, 5000, 'TREO'))]);
    const ok = /ngắt kết nối|aborted/i.test(out); if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}: ${name} — ${out}`);
  }
  process.exit(failed ? 1 : 0);
});
