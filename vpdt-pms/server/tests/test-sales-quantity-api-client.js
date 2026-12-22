// tests/test-sales-quantity-api-client.js — "Số Lượng Bán" (Kiểm Soát Hàng Hóa, API BRGMART
// "san-luong-ban-sku" v1.0, 18/12/2026). Test TRỰC TIẾP lib/salesQuantityApiClient.js (dựng server
// HTTP THẬT cục bộ, cùng khuôn tests/test-inventory-recon.js — không mock lại module lõi 'http') cho cả
// phần hành vi MIRROR từ lib/inventoryApiClient.js (phân trang, MAX_PAGES, 429/401/403/500) LẪN phần
// hành vi MỚI riêng của file này (tham số khoảng ngày `eventDate[from]/[to]`, pageSize tối đa 1000 theo
// tài liệu đối tác).
'use strict';
const http = require('http');
const assert = require('assert');
const { fetchSalesQuantityReport, SalesQuantityApiAuthError, MAX_PAGES } = require('../lib/salesQuantityApiClient');

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err.message}`); }
}
function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function main() {
  console.log('== lib/salesQuantityApiClient.js — fetchSalesQuantityReport() ==');

  await test('Phân trang 3 trang (pageSize=2) -> gọi đúng 3 lần, lấy đủ dữ liệu, dừng đúng lúc rows < pageSize', async () => {
    const allRows = [1, 2, 3, 4, 5].map(i => ({ maHang: `SKU${i}`, maDiem: '004', ngay: '2026-12-17', soLuongBan: i }));
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      const url = new URL(req.url, 'http://localhost');
      const page = Number(url.searchParams.get('page'));
      const pageSize = Number(url.searchParams.get('pageSize'));
      const slice = allRows.slice((page - 1) * pageSize, page * pageSize);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ reportId: 'san-luong-ban-sku', page, pageSize, columns: [], rows: slice }));
    });
    try {
      const port = server.address().port;
      const result = await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 2 });
      assert.strictEqual(result.rows.length, 5, 'phải lấy đủ 5 dòng qua 3 trang');
      assert.strictEqual(callCount, 3, 'phải dừng đúng sau 3 lượt gọi (trang 3 trả 1 dòng < pageSize=2)');
      assert.strictEqual(result.pagesFetched, 3);
    } finally { server.close(); }
  });

  await test('totalRows (bản 1.1): thiếu nhiều dòng -> báo lỗi; ít dòng mà lệch nhẹ hoặc số dòng tăng thêm -> vẫn nhận', async () => {
    let total = 100;
    const server = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ totalRows: total, rows: Array.from({ length: 96 }, (_, i) => ({ maHang: `S${i}`, maDiem: '004', soLuongBan: 1 })) }));
    });
    try {
      const args = { baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'test', pageSize: 1000 };
      assert.strictEqual((await fetchSalesQuantityReport(args)).rows.length, 96);
      total = 140; // thiếu 44 dòng: trong dung sai 50
      assert.strictEqual((await fetchSalesQuantityReport(args)).rows.length, 96);
      total = 90;
      assert.strictEqual((await fetchSalesQuantityReport(args)).rows.length, 96);
      total = 2000;
      await assert.rejects(() => fetchSalesQuantityReport(args), /thiếu dữ liệu: nhận 96\/2000/);
    } finally { server.close(); }
  });

  await test('MAX_PAGES mặc định = 5000 (cao hơn Tồn Kho 1000, theo cảnh báo "hàng chục nghìn dòng" của tài liệu đối tác)', () => {
    assert.strictEqual(MAX_PAGES, 5000);
  });

  await test('Trần maxPages: API luôn trả đủ pageSize dòng (giả lập lỗi đối tác) -> dừng đúng tại maxPages, báo lỗi rõ', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'X', maDiem: '004', soLuongBan: 1 }, { maHang: 'Y', maDiem: '004', soLuongBan: 1 }] }));
    });
    try {
      const port = server.address().port;
      await assert.rejects(
        () => fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 2, maxPages: 4 }),
        /đã lấy tới 4 trang/
      );
      assert.strictEqual(callCount, 4, 'phải dừng NGAY sau đúng 4 lượt gọi');
    } finally { server.close(); }
  });

  await test('429 -> tôn trọng Retry-After (giây), tự thử lại rồi thành công', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      if (callCount === 1) {
        res.writeHead(429, { 'Retry-After': '0' });
        res.end(JSON.stringify({ error: 'Qua tan suat' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'X', maDiem: '004', soLuongBan: 5 }] }));
    });
    try {
      const port = server.address().port;
      const result = await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 10 });
      assert.strictEqual(callCount, 2, 'phải gọi lại sau 429');
      assert.strictEqual(result.rows.length, 1);
    } finally { server.close(); }
  });

  await test('401 -> ném SalesQuantityApiAuthError (KHÔNG retry vô ích), đúng loại lỗi riêng (không trùng InventoryApiAuthError)', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Sai API key' }));
    });
    try {
      const port = server.address().port;
      let caught = null;
      try { await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'wrong', pageSize: 10 }); }
      catch (err) { caught = err; }
      assert.ok(caught instanceof SalesQuantityApiAuthError, 'phải là SalesQuantityApiAuthError');
      assert.strictEqual(callCount, 1, '401 không được retry');
    } finally { server.close(); }
  });

  await test('403 (key hợp lệ nhưng báo cáo chưa được BRGMART bật, mục 9 tài liệu) -> cũng ném SalesQuantityApiAuthError', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Report not enabled for this partner key' }));
    });
    try {
      const port = server.address().port;
      let caught = null;
      try { await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 10 }); }
      catch (err) { caught = err; }
      assert.ok(caught instanceof SalesQuantityApiAuthError);
      assert.match(caught.message, /403/);
    } finally { server.close(); }
  });

  await test('500 -> tự retry theo backoff rồi thành công (lỗi máy chủ tạm thời)', async () => {
    let callCount = 0;
    const server = await startServer((req, res) => {
      callCount++;
      if (callCount < 2) { res.writeHead(500); res.end(JSON.stringify({ error: 'Loi tam thoi' })); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'X', maDiem: '004', soLuongBan: 9 }] }));
    });
    try {
      const port = server.address().port;
      const result = await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 10 });
      assert.strictEqual(result.rows.length, 1);
      assert.ok(callCount >= 2, 'phải retry ít nhất 1 lần trước khi thành công');
    } finally { server.close(); }
  });

  console.log('\n== Tham số khoảng ngày eventDate[from]/[to] (riêng của API này, Tồn Kho không có) ==');

  await test('Có dateFrom+dateTo -> gửi đúng tham số eventDate[from]/eventDate[to] (bracket literal, URLSearchParams tự encode %5B/%5D)', async () => {
    let seenQuery = null;
    const server = await startServer((req, res) => {
      seenQuery = req.url;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [] }));
    });
    try {
      const port = server.address().port;
      await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 10, dateFrom: '2026-12-01', dateTo: '2026-12-17' });
      assert.ok(seenQuery.includes('eventDate%5Bfrom%5D=2026-12-01'), `phải có eventDate[from]=2026-12-01 (encoded), nhận: ${seenQuery}`);
      assert.ok(seenQuery.includes('eventDate%5Bto%5D=2026-12-17'), `phải có eventDate[to]=2026-12-17 (encoded), nhận: ${seenQuery}`);
    } finally { server.close(); }
  });

  await test('KHÔNG truyền dateFrom/dateTo -> KHÔNG gửi tham số eventDate[from]/[to] (đúng "để trống = không giới hạn" theo tài liệu)', async () => {
    let seenQuery = null;
    const server = await startServer((req, res) => {
      seenQuery = req.url;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [] }));
    });
    try {
      const port = server.address().port;
      await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 10 });
      assert.ok(!seenQuery.includes('eventDate'), `không được có tham số eventDate khi không truyền ngày, nhận: ${seenQuery}`);
    } finally { server.close(); }
  });

  await test('Response rows đúng hình dạng tài liệu đối tác (maHang/maDiem/ngay/soLuongBan) -> trả nguyên vẹn, không biến đổi', async () => {
    const row = { maHang: '1000012345', tenHang: 'Sua tuoi', maNganhHang: 'NH01', tenNganhHang: 'Sua', maKho: 'K01', maDiem: '004', tenSieuThi: 'Sieu thi 004', ngay: '2026-12-17', soLuongBan: 12 };
    const server = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [row] }));
    });
    try {
      const port = server.address().port;
      const result = await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 10 });
      assert.deepStrictEqual(result.rows[0], row);
    } finally { server.close(); }
  });

  await test('soLuongBan âm (trả hàng ròng trong ngày, tài liệu xác nhận có thể âm) -> không bị lọc/ép về 0', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ maHang: 'X', maDiem: '004', ngay: '2026-12-17', soLuongBan: -3 }] }));
    });
    try {
      const port = server.address().port;
      const result = await fetchSalesQuantityReport({ baseUrl: `http://127.0.0.1:${port}`, apiKey: 'test', pageSize: 10 });
      assert.strictEqual(result.rows[0].soLuongBan, -3);
    } finally { server.close(); }
  });

  await test('Thiếu baseUrl hoặc apiKey -> throw NGAY, không gọi HTTP', async () => {
    await assert.rejects(() => fetchSalesQuantityReport({ baseUrl: '', apiKey: 'x', pageSize: 10 }), /Thiếu baseUrl/);
    await assert.rejects(() => fetchSalesQuantityReport({ baseUrl: 'http://x', apiKey: '', pageSize: 10 }), /Thiếu baseUrl/);
  });

  console.log(`\n== Kết quả: ${passed} passed, ${failed} failed ==`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error('Lỗi không mong đợi:', err); process.exit(1); });
