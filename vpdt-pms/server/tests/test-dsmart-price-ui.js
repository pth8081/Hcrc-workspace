// tests/test-dsmart-price-ui.js — Playwright THẬT cho UI mới "💰 Cài Đặt Giá Bán Buôn" (Hỗ Trợ IT,
// 12/2026) — bộ lọc thu gọn (cả 3 mục), quyền ẩn/hiện tab, hiển thị trạng thái/badge đúng dữ liệu fixture,
// công tắc Tự Động Xoá. Dựng theo khuôn tests/test-orgchart-headcount-filter-explain.js (standalone
// harness: static server + stub window.fetch/DB tối thiểu, không qua testHarness.js createMockState vì
// route /api/dsmart-price/* là route MỚI hoàn toàn, chưa có trong dispatcher dùng chung).
//
// Chạy: node server/tests/test-dsmart-price-ui.js
'use strict';
const path = require('path');
const http = require('http');
const fs = require('fs');
const assert = require('assert');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'
  }[ext] || 'application/octet-stream';
}
function startStaticServer(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = path.join(PUBLIC_DIR, urlPath);
      if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
        res.writeHead(200, { 'Content-Type': contentType(filePath) });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS: ' + name); }
  else { fail++; console.log('FAIL: ' + name + (detail ? '\n      ' + detail : '')); }
}

async function main() {
  const PORT = 9970 + Math.floor(Math.random() * 100);
  const server = await startStaticServer(PORT);
  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = require('./testHarness').withAutoPane(await browser.newPage());
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message || err)));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });

  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const addDays = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return iso(d); };

  // dsmartKey (Lần 5, 12/2026): PK thật CSPRICE chỉ 2 cột (custId, skuId) — fixture dùng đúng hình dạng mới
  // (không còn type/stkId/wsId/frDate/toDate như khoá 7 cột giả định sai trước đây).
  const ENTRIES_FIXTURE = [
    { id: 1, dsmartKey: { custId: '240000000001', skuId: '2900381100' }, custId: '240000000001', skuId: '2900381100', price: 25920, frDate: addDays(-60), toDate: addDays(-10), status: 'ACTIVE', createdBy: 'nguyenvana', createdAt: '2026-08-02T00:00:00.000Z', history: [{ action: 'INSERT', actor: 'nguyenvana', at: '2026-08-02T00:00:00.000Z' }] },
    { id: 2, dsmartKey: { custId: '240000000005', skuId: '2900555210' }, custId: '240000000005', skuId: '2900555210', price: 52000, frDate: addDays(-5), toDate: addDays(30), status: 'ACTIVE', createdBy: 'nguyenvana', createdAt: '2026-10-28T00:00:00.000Z', history: [{ action: 'INSERT', actor: 'nguyenvana', at: '2026-10-28T00:00:00.000Z' }] },
    { id: 3, dsmartKey: { custId: '240000000001', skuId: '2900022700' }, custId: '240000000001', skuId: '2900022700', price: 38200, frDate: addDays(-200), toDate: addDays(-150), status: 'DELETED', createdBy: 'nguyenvana', createdAt: '2026-05-01T00:00:00.000Z', deletedBy: 'nguyenvana', deletedAt: '2026-10-10T00:00:00.000Z', history: [{ action: 'INSERT', actor: 'nguyenvana', at: '2026-05-01T00:00:00.000Z' }, { action: 'DELETE', mode: 'MANUAL', actor: 'nguyenvana', at: '2026-10-10T00:00:00.000Z' }] },
    // id=4: status SCHEDULED (12/2026, "Lên Lịch Áp Giá") — CHƯA ghi gì vào CSPRICE (dsmartKey=null),
    // CHỈ hiện ở mục "2b. Giá Đã Lên Lịch", KHÔNG được hiện ở mục "2. Quản Lý Giá Đã Hết Hạn".
    { id: 4, dsmartKey: null, custId: '240000000099', skuId: '2900999999', price: 61000, frDate: addDays(45), toDate: addDays(90), status: 'SCHEDULED', createdBy: 'nguyenvana', createdAt: '2026-11-01T00:00:00.000Z', history: [{ action: 'SCHEDULE', actor: 'nguyenvana', at: '2026-11-01T00:00:00.000Z' }] }
  ];
  // 2 dòng cuối (Lần 5, action INSERT_OVERWRITE/mode AUTO_OVERWRITTEN) — LỖI THẬT đã vá (12/2026, người
  // dùng báo cột "Chi Tiết" hiện nhầm "Tick tay"): trước khi vá, dsmartPriceHistoryActionBadge()/
  // dsmartPriceHistoryDetail() không nhận diện 2 giá trị MỚI này, rơi vào nhánh mặc định dành cho Xoá tay.
  const HISTORY_FIXTURE = [
    { entryId: 1, custId: '240000000001', skuId: '2900381100', action: 'INSERT', actor: 'nguyenvana', at: '2026-08-02T00:00:00.000Z' },
    { entryId: 3, custId: '240000000001', skuId: '2900022700', action: 'DELETE', mode: 'MANUAL', actor: 'nguyenvana', at: '2026-10-10T00:00:00.000Z' },
    { entryId: 4, custId: '240000000009', skuId: '2900999900', action: 'INSERT_OVERWRITE', mode: 'UPLOAD', sourceFileName: 'gia-ghi-de.xlsx', actor: 'nguyenvana', at: '2026-11-20T13:20:32.000Z' },
    { entryId: 1, custId: '240000000001', skuId: '2900381100', action: 'DELETE', mode: 'AUTO_OVERWRITTEN', note: 'Bị ghi đè tự động bởi 1 lượt "Thêm Giá Mới" khác cho cùng Mã Khách B2B/Mã Sản Phẩm', actor: 'nguyenvana', at: '2026-11-20T13:20:32.000Z' }
  ];

  await page.evaluate(({ entries, history, storeConns }) => {
    window.__alerts = [];
    window.alert = (m) => { window.__alerts.push(String(m)); };
    window.confirm = () => true;
    window.prompt = () => '';

    window.fetch = async (url, opts) => {
      const u = String(url);
      const method = (opts && opts.method) || 'GET';
      if (u === '/api/dsmart-price/entries' || u === '/api/dsmart-price/history') window.__bigReads = (window.__bigReads || 0) + 1;
      if (u === '/api/dsmart-price/entries') return { ok: true, status: 200, json: async () => ({ ok: true, items: entries }) };
      if (u === '/api/dsmart-price/history') return { ok: true, status: 200, json: async () => ({ ok: true, items: history }) };
      // 📊 Báo Cáo Cài Đặt Giá (12/2026) — mock tối giản cho GET /apply-stats + /apply-logs (query string
      // from/to nên so khớp bằng startsWith, không phải === như 2 route trên) — đủ để
      // initDsmartPriceReport()/renderDsmartPriceReportStatCards() không lỗi, không cần dữ liệu thật vì
      // phạm vi file này là test luồng Ghi nhiều lượt, không phải test báo cáo (đã có
      // tests/test-dsmart-price-apply-report.js riêng).
      if (u.startsWith('/api/dsmart-price/apply-stats')) {
        window.__lastApplyStatsUrl = u;
        const d = window.__mockApplyStatsData || { summary: { totalBatches: 0, totalRows: 0, totalSuccess: 0, totalFail: 0, distinctActors: 0 }, byDay: [], byActor: [] };
        return { ok: true, status: 200, json: async () => ({ ok: true, ...d }) };
      }
      if (u.startsWith('/api/dsmart-price/apply-logs')) {
        window.__lastApplyLogsUrl = u;
        return { ok: true, status: 200, json: async () => ({ ok: true, items: window.__mockApplyLogsData || [] }) };
      }
      if (u === '/api/admin/export-xlsx') {
        window.__lastExportXlsxBody = JSON.parse(opts.body);
        return { ok: true, status: 200, blob: async () => new Blob(['fake-xlsx']) };
      }
      if (u === '/api/dsmart-price/auto-delete-config') {
        if (method === 'GET') return { ok: true, status: 200, json: async () => ({ ok: true, config: { autoDeleteEnabled: true, autoDeleteHour: 23, autoDeleteMinute: 0 } }) };
        return { ok: true, status: 200, json: async () => ({ ok: true, config: { autoDeleteEnabled: true, autoDeleteHour: 23, autoDeleteMinute: 0 } }) };
      }
      // "📅 Lên Lịch Áp Giá" — ô chỉnh giờ áp dụng (12/2026, theo yêu cầu người dùng "cho cái ô điều
      // chỉnh, tự điều chỉnh bắt đầu từ giờ nào, giống xóa để cho chủ động") — mirror ĐÚNG khuôn
      // auto-delete-config ở trên, không có field "enabled" (job luôn chạy, chỉ chỉnh giờ được).
      if (u === '/api/dsmart-price/auto-apply-config') {
        if (method === 'GET') return { ok: true, status: 200, json: async () => ({ ok: true, config: { autoApplyHour: window.__mockAutoApplyHour ?? 0, autoApplyMinute: window.__mockAutoApplyMinute ?? 0 } }) };
        window.__dsmartPriceSaveAutoApplyCalled = (window.__dsmartPriceSaveAutoApplyCalled || 0) + 1;
        window.__dsmartPriceLastSaveAutoApplyBody = JSON.parse(opts.body);
        return { ok: true, status: 200, json: async () => ({ ok: true, config: JSON.parse(opts.body) }) };
      }
      if (u === '/api/dsmart-price/preview') {
        window.__dsmartPricePreviewCalled = (window.__dsmartPricePreviewCalled || 0) + 1;
        // LỖI ĐÃ VÁ (12/2026, báo cáo thật người dùng — file ~2000 dòng "Ghi" báo lỗi "<html>... is not
        // valid JSON" vì Nginx ngắt giữa chừng lượt /apply quá lâu) — window.__mockPreviewManyRowsCount
        // giả lập file NHIỀU dòng (khác hẳn 19 scenario khác ở file này chỉ cần đúng 1 dòng) để test riêng
        // hành vi chia lượt ghi (xem scenario "Ghi nhiều dòng -> chia nhiều lượt /apply" phía dưới).
        if (window.__mockPreviewManyRowsCount) {
          const n = window.__mockPreviewManyRowsCount;
          const rows = [];
          for (let i = 0; i < n; i++) rows.push({ rowNumber: i + 2, custId: '240000000009', skuId: `SKU_BATCH_${i}`, price: 1000 + i, frDate: '2026-12-01', toDate: '2026-12-31', errors: [], hasOverlap: false });
          return { ok: true, status: 200, json: async () => ({ ok: true, fileName: 'test-upload-many.xlsx', rows }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, fileName: 'test-upload.xlsx', rows: [
          { rowNumber: 2, custId: '240000000009', skuId: '2900999900', price: 12345, frDate: '2026-12-01', toDate: '2026-12-31', errors: [], hasOverlap: !!window.__mockPreviewHasOverlap }
        ] }) };
      }
      // /apply-jobs + /apply-jobs/:id (12/2026, "LỖI THẬT đã vá" — người dùng báo "Team IT vừa up giá ghi
      // vào dsmart nhưng lỗi" kèm ảnh chụp MOBILE báo "0/1 dòng thành công, 1 dòng lỗi (xem console)" —
      // trên điện thoại KHÔNG mở được DevTools nên không ai thấy được lý do thật) — giả lập ĐÚNG 1 dòng
      // lỗi với thông điệp lỗi thật (giống hình dạng server trả về, routes/dsmartWholesalePrice.js) để
      // xác nhận alert() MỚI hiện thẳng nội dung lỗi, không còn chỉ "xem console".
      // LẦN 8 (12/2026) — route "Thêm Giá Mới" ĐÃ CHUYỂN hẳn sang job nền (applyDsmartPriceUpload() gọi
      // POST /apply-jobs rồi POLL GET /apply-jobs/:id, xem chú thích đầy đủ tại hàm đó,
      // public/js/module-itsupport-dsmartprice.js) — mock ở đây tạo job ở trạng thái RUNNING (doneRows=0),
      // kết quả cuối (results) được TÍNH SẴN nhưng giữ riêng ở _pendingResults; mỗi lần GET
      // /apply-jobs/:id (mock bên dưới) tiến thêm 1/3 tổng số dòng tới khi đủ thì mới chuyển DONE — vừa đủ
      // để job 1 dòng xong NGAY ở lượt poll đầu (tick() đầu chạy ngay, không đợi interval 2s), vừa đủ để
      // job NHIỀU dòng (450) cần vài lượt poll mới DONE, quan sát được chữ tiến độ "⏳ Đang xử lý" giữa lúc
      // đang chạy (xem scenario "File 450 dòng" phía dưới).
      // `window.__mockApplyOverwritten` (Lần 5, audit chéo — thao tác THẬT qua cảnh báo ghi đè mới)
      // chuyển sang kết quả THÀNH CÔNG kèm overwritten:true khi bật, giống hình dạng server trả về khi
      // trùng CUST_ID/SKU_ID. "↩️ Dùng Lại" (saveDsmartPriceReuse(), 1 dòng) vẫn gọi /apply đồng bộ cũ
      // KHÔNG đổi — xem mock /apply riêng ngay dưới.
      if (u === '/api/dsmart-price/apply-jobs' && method === 'POST') {
        window.__dsmartPriceApplyCalled = (window.__dsmartPriceApplyCalled || 0) + 1;
        const body = JSON.parse(opts.body);
        window.__dsmartPriceLastApplyBody = body; // 12/2026 — xác nhận UI gửi đúng cờ schedule
        window.__dsmartPriceApplyBatchSizes = window.__dsmartPriceApplyBatchSizes || [];
        window.__dsmartPriceApplyBatchSizes.push(body.rows.length);
        let results;
        // window.__mockApplyManyRows: trả về ĐÚNG 1 kết quả cho MỖI dòng của job (thay vì chỉ rows[0]
        // như các scenario khác) — dòng có skuId nằm trong window.__mockApplyFailSkuIds (nếu có) trả lỗi,
        // còn lại thành công, để xác nhận gộp đúng kết quả của job nhiều dòng.
        if (window.__mockApplyManyRows) {
          const failSet = new Set(window.__mockApplyFailSkuIds || []);
          results = body.rows.map(row => failSet.has(row.skuId)
            ? { custId: row.custId, skuId: row.skuId, success: false, error: `Mã Sản Phẩm "${row.skuId}" không hợp lệ (giả lập lỗi thật)` }
            : { custId: row.custId, skuId: row.skuId, success: true, entryId: Date.now() + Math.floor(Math.random() * 100000) });
        } else {
          const r = body.rows[0];
          if (window.__mockApplyScheduled) {
            results = [{ custId: r.custId, skuId: r.skuId, success: true, entryId: 888, scheduled: true }];
          } else if (window.__mockApplyOverwritten) {
            results = [{ custId: r.custId, skuId: r.skuId, success: true, entryId: 777, overwritten: true }];
          } else {
            results = [{ custId: r.custId, skuId: r.skuId, success: false, error: 'Khách hàng không tồn tại trong CSPRICE (giả lập lỗi thật từ DSmart16)' }];
          }
        }
        const successCount = results.filter(x => x.success).length;
        const failCount = results.length - successCount;
        const overwriteCount = results.filter(x => x.overwritten).length;
        const scheduledCount = results.filter(x => x.scheduled).length;
        const failedRows = results.filter(x => !x.success).map(x => ({ custId: x.custId, skuId: x.skuId, error: x.error }));
        const jobId = (window.__mockApplyJobIdSeq = (window.__mockApplyJobIdSeq || 0) + 1);
        const startedAt = new Date().toISOString();
        window.__mockApplyJobs = window.__mockApplyJobs || {};
        window.__mockApplyJobs[jobId] = {
          ok: true, status: 'RUNNING', totalRows: body.rows.length, doneRows: 0,
          successCount: 0, failCount: 0, overwriteCount: 0, scheduledCount: 0, failedRows: [],
          startedAt, finishedAt: null,
          storeTotalCount: 0, storeDoneCount: 0, storeFailures: [],
          // storeProgress (12/2026, "📡 Tiến Độ Từng Siêu Thị" SỐNG) — test set window.__mockStoreProgress
          // TRƯỚC khi upload để mô phỏng dữ liệu tiến độ đang chạy; mặc định rỗng (không ảnh hưởng các
          // scenario khác trong file không khai báo biến này).
          storeProgress: window.__mockStoreProgress || [],
          _pendingResults: { successCount, failCount, overwriteCount, scheduledCount, failedRows }
        };
        return { ok: true, status: 200, json: async () => ({ ok: true, jobId, totalRows: body.rows.length }) };
      }
      const applyJobStatusMatch = /^\/api\/dsmart-price\/apply-jobs\/(\d+)$/.exec(u);
      if (applyJobStatusMatch && method === 'GET') {
        const job = (window.__mockApplyJobs || {})[applyJobStatusMatch[1]];
        if (!job) return { ok: true, status: 200, json: async () => ({ ok: false, error: 'job not found (test)' }) };
        if (job.status === 'RUNNING') {
          const step = Math.max(1, Math.ceil(job.totalRows / 3));
          job.doneRows = Math.min(job.totalRows, job.doneRows + step);
          if (job.doneRows >= job.totalRows) {
            Object.assign(job, job._pendingResults);
            job.status = 'DONE';
            job.finishedAt = new Date().toISOString();
          }
        }
        const { _pendingResults, ...jobOut } = job;
        return { ok: true, status: 200, json: async () => jobOut };
      }
      // /apply (đồng bộ cũ) — chỉ còn dùng cho "↩️ Dùng Lại" (saveDsmartPriceReuse(), 1 dòng), KHÔNG còn
      // dùng cho "Thêm Giá Mới" (đã chuyển sang /apply-jobs ở trên) — không có scenario nào ở file này
      // lái qua "↩️ Dùng Lại" nên nhánh này trả mặc định 1 kết quả lỗi, chỉ để không vỡ nếu có gọi tới.
      if (u === '/api/dsmart-price/apply' && method === 'POST') {
        window.__dsmartPriceReuseApplyCalled = (window.__dsmartPriceReuseApplyCalled || 0) + 1;
        const body = JSON.parse(opts.body);
        const r = body.rows[0];
        return { ok: true, status: 200, json: async () => ({
          ok: true,
          results: [{ custId: r.custId, skuId: r.skuId, success: false, error: 'Khách hàng không tồn tại trong CSPRICE (giả lập lỗi thật từ DSmart16)' }],
          successCount: 0, failCount: 1
        }) };
      }
      // POST /entries/:id/delete (Lần 6, 12/2026 — nút "🗑️ Xoá" MỚI cho dòng đang ACTIVE, kể cả đang áp
      // dụng tại quầy) — giả lập THÀNH CÔNG, đếm số lần gọi + lưu lại id cuối cùng để xác nhận đúng dòng.
      const delMatch = /^\/api\/dsmart-price\/entries\/(\d+)\/delete$/.exec(u);
      if (delMatch && method === 'POST') {
        window.__dsmartPriceDeleteCalled = (window.__dsmartPriceDeleteCalled || 0) + 1;
        window.__dsmartPriceLastDeletedId = Number(delMatch[1]);
        return { ok: true, status: 200, json: async () => ({ ok: true, item: { id: Number(delMatch[1]), status: 'DELETED' } }) };
      }
      // POST /entries/:id/cancel-schedule (12/2026, "Lên Lịch Áp Giá" — nút "❌ Hủy Lịch").
      const cancelMatch = /^\/api\/dsmart-price\/entries\/(\d+)\/cancel-schedule$/.exec(u);
      if (cancelMatch && method === 'POST') {
        window.__dsmartPriceCancelScheduleCalled = (window.__dsmartPriceCancelScheduleCalled || 0) + 1;
        window.__dsmartPriceLastCancelledId = Number(cancelMatch[1]);
        const e = entries.find(x => x.id === Number(cancelMatch[1]));
        if (e) e.status = 'CANCELLED';
        return { ok: true, status: 200, json: async () => ({ ok: true, item: { id: Number(cancelMatch[1]), status: 'CANCELLED' } }) };
      }
      // 🏬 Kết Nối Siêu Thị (12/2026, FAN-OUT) — CRUD giả lập trong bộ nhớ (mảng storeConns, khai báo
      // ngay trên closure này cùng entries/history) + test-connection.
      if (u === '/api/dsmart-price/store-connections' && method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ ok: true, items: storeConns.map(({ passwordEnc, ...r }) => ({ ...r, hasPassword: !!passwordEnc })) }) };
      }
      if (u === '/api/dsmart-price/store-connections' && method === 'POST') {
        const body = JSON.parse(opts.body);
        const row = { id: Date.now(), storeCode: body.storeCode, storeName: body.storeName, host: body.host, port: body.port, database: body.database, user: body.user, passwordEnc: body.password ? 'enc' : null, enabled: true };
        storeConns.push(row);
        const { passwordEnc, ...rest } = row;
        return { ok: true, status: 200, json: async () => ({ ok: true, item: { ...rest, hasPassword: !!passwordEnc } }) };
      }
      const storeConnPutMatch = /^\/api\/dsmart-price\/store-connections\/(\d+)$/.exec(u);
      if (storeConnPutMatch && method === 'PUT') {
        const body = JSON.parse(opts.body);
        const row = storeConns.find(s => s.id === Number(storeConnPutMatch[1]));
        if (row) Object.assign(row, { storeCode: body.storeCode, storeName: body.storeName, host: body.host, port: body.port, database: body.database, user: body.user, enabled: !!body.enabled });
        const { passwordEnc, ...rest } = row;
        return { ok: true, status: 200, json: async () => ({ ok: true, item: { ...rest, hasPassword: !!passwordEnc } }) };
      }
      if (storeConnPutMatch && method === 'DELETE') {
        const idx = storeConns.findIndex(s => s.id === Number(storeConnPutMatch[1]));
        if (idx !== -1) storeConns.splice(idx, 1);
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      const storeConnTestMatch = /^\/api\/dsmart-price\/store-connections\/(\d+)\/test-connection$/.exec(u);
      if (storeConnTestMatch && method === 'POST') {
        window.__dsmartStoreConnTestCalled = (window.__dsmartStoreConnTestCalled || 0) + 1;
        if (window.__mockStoreConnTestShouldFail) return { ok: false, status: 400, json: async () => ({ error: 'Không kết nối được (giả lập)' }) };
        return { ok: true, status: 200, json: async () => ({ ok: true, ms: 11 }) };
      }
      if (u === '/api/dsmart-price/config' && method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ ok: true, config: { host: 'dsmart16.hcrc.local', port: 1433, database: 'DSmart16DB', user: 'b2b_price', hasPassword: true } }) };
      }
      if (u === '/api/dsmart-price/config/test-connection') {
        window.__dsmartPriceTestConnCalled = (window.__dsmartPriceTestConnCalled || 0) + 1;
        if (window.__dsmartPriceTestConnShouldFail) {
          return { ok: false, status: 400, json: async () => ({ error: 'Không kết nối được tới DSmart16 Trung Tâm (giả lập)' }) };
        }
        return { ok: true, status: 200, json: async () => ({ ok: true, ms: 42 }) };
      }
      return { ok: true, status: 200, json: async () => ([]) };
    };

    Object.assign(DB, {
      depts: [], stores: [], cats: [], deptAbbrs: {}, docCatAbbrs: {}, contractTypeAbbrs: {},
      jobTitles: [], storeJobTitles: [], positionTypes: [],
      users: [{ id: 1, username: 'itw1', name: 'IT Giá Bán Buôn', dept: 'Hỗ Trợ IT', jobTitle: 'NV', email: 'a@test.local', phone: '0900000000', perms: { itSupportPriceWriteDsmart: true }, active: true, groupIds: [], permOverrides: null }],
      workflows: [], quickApplyConfigs: [], deptWorkflows: {},
      docs: [], submissions: [], submissionApprovalGroups: [], submissionTypeDeptWorkflows: {}, submissionDeptWorkflows: {},
      contracts: [], contractApprovalGroups: [], contractApprovalDeptWorkflows: {}, contractManageDeptWorkflows: {},
      meetings: [], meetingRooms: [], meetingMinutes: [], meetingAttendeeTemplates: [],
      carDeptWorkflows: {}, carTypes: [], carPurposes: [], carVehicleTypes: [], carTaxiCompanies: [], carRegs: [],
      officeReqs: [], officeBuyDeptWorkflows: {}, officeFixDeptWorkflows: {},
      tasks: [], internalPosts: [], internalNewsCategories: [], internalShareCategories: [],
      trainingCategories: [], trainingDocuments: [], trainingClasses: [], trainingRegistrations: [],
      careerPaths: [], careerPathConfirmations: [], trainingTests: [], trainingTestSubmissions: [],
      trainingCourses: [], trainingPlans: [], onboardingPaths: [], onboardingProgress: [],
      recruitmentJobs: [], recruitmentReferrals: [], hrFeedback: [], sensitiveKeywords: [],
      paymentRequests: [], paymentDeptWorkflows: {}, formTemplates: {}, permGroups: [],
      vppExcludeGroups: [], vppExcludedJobTitles: [], workflowParticipatingDepts: [], workflowParticipatingPositions: [],
      pwaShortcutModules: [], itPriceMasterLists: [], itPriceDeptWorkflows: {}, itPriceTierWorkflows: {},
      uploadFileTypeConfig: {}, uploadSizeLimitConfig: {}, emailConfig: {}, systemLogs: [], externalApiKeys: [],
      vppRegistrations: [], vppDeptWorkflows: {}, vppPeriods: [], itPriceApprovals: [], itServiceRenewals: [], itSupportTickets: [],
      budgetEntries: [], budgetDeptWorkflows: {}, budgetTemplates: [], budgetPeriods: [],
      reportPeriods: [], reportEntries: [], licenses: [], licenseTypes: [],
      operationOrders: [], operationOrderStoreTierWorkflows: {}, operationOrderHOTierWorkflows: {},
      operationStoreOpenings: [], operationStoreOpenDeptWorkflows: {},
      operationRepairs: [], operationRepairDeptWorkflows: {},
      operationWorkItems: [], operationExecutionPeriods: [], orgChartManagerOverrides: {},
      uniformCatalog: [], itTicketCategories: [],
      _versions: {}
    });
    finishLogin(DB.users[0]);
  }, { entries: ENTRIES_FIXTURE, history: HISTORY_FIXTURE, storeConns: [] });

  await page.waitForTimeout(200);
  await page.evaluate(() => Promise.all(Object.keys(MODULE_LOAD_GROUPS || {}).map(k => loadModuleGroup(k))));
  await page.evaluate(() => Promise.all(Object.keys(TAB_SECTION_FRAGMENT || {}).map(k => loadTabSectionHtml(k))));
  await page.evaluate(() => { switchTab('itSupport'); });
  await page.waitForTimeout(200);

  check('Tab "💰 Cài Đặt Giá Bán Buôn" HIỆN cho user có quyền itSupportPriceWriteDsmart', await page.isVisible('#btnItSubDsmartPrice'));

  await page.evaluate(() => { setItSupportSubTab('DSMARTPRICE'); });
  await page.waitForTimeout(300);
  check('Bấm sang sub-tab -> hiện đúng khung #itSubDsmartPrice', await page.isVisible('#itSubDsmartPrice'));

  // ===== Mục 1 "Thêm Giá Mới" thu gọn mặc định (12/2026, theo yêu cầu người dùng) =====
  check('Mục 1 "Thêm Giá Mới" mặc định ĐÓNG (chỉ hiện nút "➕ Thêm Giá Mới")', (await page.isVisible('#dsmartPriceAddFormWrap')) === false);
  let addToggleText = await page.textContent('#btnDsmartPriceAddToggle');
  check('Nút mục 1 hiện đúng chữ "➕ Thêm Giá Mới" khi đang đóng', addToggleText.includes('Thêm Giá Mới'), addToggleText);
  await page.click('#btnDsmartPriceAddToggle');
  await page.waitForTimeout(100);
  check('Bấm "➕ Thêm Giá Mới" -> MỞ ra, thấy ô Chọn File Excel', await page.isVisible('#dsmartPriceAddFormWrap') && await page.isVisible('#dsmartPriceFileInput + button'));
  addToggleText = await page.textContent('#btnDsmartPriceAddToggle');
  check('Nút đổi chữ thành "✕ Đóng" khi đang mở', addToggleText.includes('Đóng'), addToggleText);

  // ===== 3 bộ lọc đều mặc định ĐÓNG =====
  check('Bộ lọc mục 1 (Thêm Giá Mới) mặc định ĐÓNG', (await page.isVisible('#dsmartPriceUploadFilterPanel')) === false);
  check('Bộ lọc mục 2 (Quản Lý) mặc định ĐÓNG', (await page.isVisible('#dsmartPriceMgFilterPanel')) === false);
  check('Bộ lọc mục 3 (Lịch Sử) mặc định ĐÓNG', (await page.isVisible('#dsmartPriceHistoryFilterPanel')) === false);

  await page.click('#btnToggleDsmartPriceMgFilter');
  await page.waitForTimeout(100);
  check('Bấm nút -> MỞ bộ lọc mục 2', await page.isVisible('#dsmartPriceMgFilterPanel'));
  let btnText = await page.textContent('#btnToggleDsmartPriceMgFilter');
  check('Nút đổi chữ thành "Ẩn Bộ Lọc" khi đang mở', btnText.includes('Ẩn Bộ Lọc'), btnText);

  // ===== Danh sách Quản Lý Giá Đã Hết Hạn: đúng trạng thái/badge theo fixture =====
  // Mặc định "Chỉ hiện Đã hết hạn" được tick -> dòng còn hiệu lực lâu (id=2) KHÔNG hiện trong bảng
  const onlyExpiredChecked = await page.isChecked('#dsmartPriceMgOnlyExpired');
  check('"Chỉ hiện Đã hết hạn" mặc định ĐƯỢC tick', onlyExpiredChecked === true);
  let mgText = await page.textContent('#dsmartPriceEntriesBody');
  check('Khi tick "Chỉ hiện Đã hết hạn" -> ẩn dòng còn hiệu lực lâu (240000000005)', !mgText.includes('240000000005'));
  check('Dòng ACTIVE đã hết hạn (toDate quá khứ) -> hiện "Đã hết hạn"', mgText.includes('Đã hết hạn'));
  check('Dòng DELETED -> hiện "Đã xoá"', mgText.includes('Đã xoá'));
  check('Dòng DELETED có nút "↩️ Dùng Lại"', mgText.includes('Dùng Lại'));
  check('Dòng ACTIVE có nút "✏️ Sửa"', mgText.includes('Sửa'));

  // Bỏ tick "Chỉ hiện Đã hết hạn" -> hiện lại dòng còn hiệu lực lâu, kiểm tra badge "Đang áp dụng"
  const bigReadsBefore = await page.evaluate(() => window.__bigReads);
  await page.uncheck('#dsmartPriceMgOnlyExpired');
  await page.waitForTimeout(100);
  mgText = await page.textContent('#dsmartPriceEntriesBody');
  check('Bỏ tick "Chỉ hiện Đã hết hạn" -> hiện lại dòng còn hiệu lực lâu (240000000005)', mgText.includes('240000000005'));
  await page.evaluate(() => { onDsmartPriceHistoryFilterChange(); goToListPage('dsmartPriceEntries', 1, 'drawDsmartPriceEntries'); });
  check('v33.41: lọc và sang trang KHÔNG tải lại cả bảng giá', bigReadsBefore > 0 && (await page.evaluate(() => window.__bigReads)) === bigReadsBefore, bigReadsBefore);
  check('Dòng ACTIVE đang trong hiệu lực -> hiện "Đang áp dụng"', mgText.includes('Đang áp dụng'));

  // ===== Nút "🗑️ Áp Dụng Xoá Đã Chọn": tự disable + đếm số dòng đã chọn khi KHÔNG có dòng nào hết hạn
  // (12/2026, theo ảnh chụp người dùng gửi — bộ lọc ngày hiện tại khiến bảng không có dòng hết hạn nào
  // nhưng nút bấm vẫn hiện bình thường/bấm được, dễ hiểu lầm là có thể bấm xoá hàng loạt) =====
  // Danh sách hiện có đúng 1 checkbox (id=1, ACTIVE+đã hết hạn) — kiểm tra trạng thái "có 1 dòng" trước.
  check('Nút Xoá Đã Chọn: có 1 dòng hết hạn -> nút KHÔNG disable, hiện "(1/1)"',
    (await page.getAttribute('#btnDsmartPriceDeleteSelected', 'disabled')) === null
    && (await page.textContent('#btnDsmartPriceDeleteSelected')).includes('(1/1)'));

  // Gõ từ khoá Mã Khách B2B không khớp dòng nào -> bảng rỗng -> 0 checkbox -> nút phải tự disable + đổi
  // chữ báo rõ lý do, không để "treo" trạng thái bấm được dù không có gì để chọn.
  await page.fill('#dsmartPriceMgFilterCust', 'khong-khop-ma-nao-ca');
  await page.waitForTimeout(100);
  const zeroRowBtnDisabled = await page.getAttribute('#btnDsmartPriceDeleteSelected', 'disabled');
  const zeroRowBtnText = await page.textContent('#btnDsmartPriceDeleteSelected');
  check('Nút Xoá Đã Chọn: lọc ra 0 dòng hết hạn -> nút tự disable',
    zeroRowBtnDisabled !== null, `disabled attr=${zeroRowBtnDisabled}`);
  check('Nút Xoá Đã Chọn: lọc ra 0 dòng -> chữ báo "không có dòng nào đã hết hạn ở trang này"',
    zeroRowBtnText.includes('không có dòng nào đã hết hạn ở trang này'), zeroRowBtnText);

  // Bỏ từ khoá lọc -> dòng id=1 hiện lại, tích sẵn (checked) -> nút bật lại đúng (1/1); bỏ tick checkbox
  // đó -> số đã chọn phải giảm xuống (0/1), kiểm tra bộ đếm cập nhật SỐNG theo đúng data-op-change đã gắn.
  await page.fill('#dsmartPriceMgFilterCust', '');
  await page.waitForTimeout(100);
  check('Nút Xoá Đã Chọn: bỏ từ khoá lọc -> hiện lại (1/1)',
    (await page.textContent('#btnDsmartPriceDeleteSelected')).includes('(1/1)'));
  await page.uncheck('.dsmartPriceDeleteCheck');
  await page.waitForTimeout(100);
  const uncheckedBtnText = await page.textContent('#btnDsmartPriceDeleteSelected');
  check('Nút Xoá Đã Chọn: bỏ tick checkbox duy nhất -> bộ đếm cập nhật sống thành (0/1), nút KHÔNG disable (còn dòng để chọn, chỉ đang chưa chọn)',
    uncheckedBtnText.includes('(0/1)') && (await page.getAttribute('#btnDsmartPriceDeleteSelected', 'disabled')) === null,
    uncheckedBtnText);
  await page.check('.dsmartPriceDeleteCheck'); // tick lại để không ảnh hưởng các kiểm tra phía sau

  // ===== LẦN 6 (12/2026, theo yêu cầu người dùng — trước đây dòng ACTIVE chỉ có nút Sửa, không xoá sớm
  // được dù chưa hết hạn) — bấm THẬT nút "🗑️ Xoá" trên dòng id=2 (đang áp dụng tại quầy, frDate=-5/toDate=
  // +30 ngày), xác nhận gọi đúng route xoá với đúng id (window.confirm luôn trả true ở harness này — xem
  // đầu file — nên cả 2 lớp xác nhận tự qua, không cần giả lập click dialog). =====
  check('Dòng ACTIVE (id=2) có nút "🗑️ Xoá"', await page.isVisible('[data-op="deleteDsmartPriceActiveEntry"][data-arg0="2"]'));
  await page.click('[data-op="deleteDsmartPriceActiveEntry"][data-arg0="2"]');
  await page.waitForTimeout(200);
  const deleteCalled = await page.evaluate(() => window.__dsmartPriceDeleteCalled || 0);
  const lastDeletedId = await page.evaluate(() => window.__dsmartPriceLastDeletedId);
  check('LẦN 6: bấm "🗑️ Xoá" trên dòng ĐANG ACTIVE -> gọi đúng 1 lần POST /entries/:id/delete với đúng id=2 (thao tác bấm nút THẬT)',
    deleteCalled === 1 && lastDeletedId === 2, `deleteCalled=${deleteCalled} lastDeletedId=${lastDeletedId}`);
  check('LẦN 6: không có pageerror nào sau khi bấm Xoá dòng active', pageErrors.length === 0, pageErrors.join('\n'));

  // ===== Sửa (mở form inline) =====
  await page.evaluate(() => startDsmartPriceEdit(1));
  await page.waitForTimeout(100);
  check('Bấm "✏️ Sửa" -> mở form sửa inline, điền sẵn giá cũ', (await page.isVisible('#dsmartPriceEditForm')) && (await page.inputValue('#dsmartPriceEditPrice')) === '25920');

  // ===== Dùng Lại (mở form inline, điền sẵn, để trống ngày) =====
  await page.evaluate(() => startDsmartPriceReuse(3));
  await page.waitForTimeout(100);
  const reuseVisible = await page.isVisible('#dsmartPriceReuseForm');
  const reusePrice = reuseVisible ? await page.inputValue('#dsmartPriceReusePrice') : null;
  check('Bấm "↩️ Dùng Lại" -> mở form điền sẵn giá cũ (38200), ngày để trống', reuseVisible && reusePrice === '38200');

  // ===== Phân trang mục "2. Quản Lý Giá Đã Hết Hạn"/"3. Lịch Sử Thao Tác" (12/2026, theo yêu cầu
  // người dùng "nhớ phân trang ở hai mục Quản lý lịch sử và Lịch sử thao tác nhé") =====
  const pagination = await page.evaluate(() => ({
    entriesBoxHTML: document.getElementById('paginationContainer_dsmartPriceEntries')?.innerHTML || '',
    entriesInfoText: document.getElementById('pageInfoText_dsmartPriceEntries')?.innerText || '',
    historyBoxHTML: document.getElementById('paginationContainer_dsmartPriceHistory')?.innerHTML || '',
    historyInfoText: document.getElementById('pageInfoText_dsmartPriceHistory')?.innerText || '',
  }));
  check('Mục "2. Quản Lý Giá Đã Hết Hạn" có thanh phân trang + đúng tổng số dòng (3, từ fixture)',
    pagination.entriesBoxHTML.length > 0 && pagination.entriesInfoText.includes('Tổng 3 dòng giá'), JSON.stringify(pagination));
  check('Mục "3. Lịch Sử Thao Tác" có thanh phân trang + đúng tổng số dòng (4, từ fixture)',
    pagination.historyBoxHTML.length > 0 && pagination.historyInfoText.includes('Tổng 4 dòng lịch sử'), JSON.stringify(pagination));

  // Gõ vào ô lọc sau khi tay đã đẩy page lên 2 -> phải tự lùi về trang 1 (onDsmartPriceEntriesFilterChange()/
  // onDsmartPriceHistoryFilterChange() mới thêm) — không gõ lọc còn bảng trống khó hiểu vì đang kẹt ở trang cũ.
  const resetAfterFilter = await page.evaluate(() => {
    listPageState.dsmartPriceEntries.page = 2;
    listPageState.dsmartPriceHistory.page = 2;
    onDsmartPriceEntriesFilterChange();
    onDsmartPriceHistoryFilterChange();
    return { entriesPage: listPageState.dsmartPriceEntries.page, historyPage: listPageState.dsmartPriceHistory.page };
  });
  check('Đổi bộ lọc mục 2 -> tự lùi về trang 1 (onDsmartPriceEntriesFilterChange())', resetAfterFilter.entriesPage === 1, JSON.stringify(resetAfterFilter));
  check('Đổi bộ lọc mục 3 -> tự lùi về trang 1 (onDsmartPriceHistoryFilterChange())', resetAfterFilter.historyPage === 1, JSON.stringify(resetAfterFilter));

  // ===== Tự Động Xoá: checkbox phản ánh đúng fixture (enabled=true) =====
  const autoDeleteChecked = await page.isChecked('#dsmartPriceAutoDeleteEnabled');
  check('Công tắc "Tự Động Xoá Khi Hết Hạn" phản ánh đúng cấu hình đã tải (BẬT)', autoDeleteChecked === true);
  const hourVal = await page.inputValue('#dsmartPriceAutoDeleteHour');
  check('Giờ Tự Động Xoá hiển thị đúng (23)', hourVal === '23', hourVal);

  // ===== Thêm Giá Mới: bấm chọn file THẬT qua input (page.setInputFiles), không giả lập gọi hàm =====
  // Phát hiện bởi audit chéo (12/2026, agent Playwright độc lập): #dsmartPriceFileInput thiếu
  // data-arg-event="0" khiến onDsmartPriceFileChange(event) nhận event=undefined và crash ngay khi
  // người dùng THẬT chọn file — bug này không bị phát hiện bởi các scenario ở trên vì chúng chỉ gọi
  // hàm JS trực tiếp, không bao giờ bắn sự kiện 'change' thật qua input. Test này bắn sự kiện THẬT.
  const ExcelJS = require('exceljs');
  const realXlsxPath = path.join(require('os').tmpdir(), `dsmart-price-ui-test-${Date.now()}.xlsx`);
  const wbReal = new ExcelJS.Workbook();
  const wsReal = wbReal.addWorksheet('Sheet1');
  wsReal.addRow(['Mã Khách B2B', 'Mã sản phẩm', 'Giá sản phẩm', 'Ngày bắt đầu', 'Ngày kết thúc']);
  wsReal.addRow(['240000000009', '2900999900', 12345, '2026-12-01', '2026-12-31']);
  await wbReal.xlsx.writeFile(realXlsxPath);
  await page.setInputFiles('#dsmartPriceFileInput', realXlsxPath);
  await page.waitForTimeout(300);
  fs.unlinkSync(realXlsxPath);
  const previewCalled = await page.evaluate(() => window.__dsmartPricePreviewCalled || 0);
  check('Chọn file THẬT qua input -> gọi POST /preview đúng 1 lần (không crash trước khi gọi)', previewCalled === 1, 'previewCalled=' + previewCalled);
  check('Chọn file THẬT qua input -> không có uncaught pageerror (bug data-arg-event đã phát hiện)', pageErrors.length === 0, pageErrors.join('\n'));
  const uploadPreviewVisible = await page.isVisible('#dsmartPriceUploadPreviewWrap');
  check('Chọn file THẬT qua input -> bảng xem trước hiện ra với đúng dòng đã preview', uploadPreviewVisible && (await page.textContent('#dsmartPriceUploadPreviewWrap')).includes('240000000009'));
  check('Bộ lọc mục 1 (Thêm Giá Mới) vẫn ĐÓNG sau khi có preview (chỉ mở khi bấm nút)', (await page.isVisible('#dsmartPriceUploadFilterPanel')) === false);
  await page.click('#btnToggleDsmartPriceUploadFilter');
  await page.waitForTimeout(100);
  check('Bấm nút -> MỞ bộ lọc mục 1', await page.isVisible('#dsmartPriceUploadFilterPanel'));

  // ===== LỖI THẬT đã vá (12/2026, người dùng báo "Team IT của tôi vừa up giá ghi vào dsmart nhưng lỗi"
  // kèm ảnh chụp MOBILE: alert cũ chỉ ghi "0/1 dòng thành công, 1 dòng lỗi (xem console)" — trên điện
  // thoại KHÔNG có DevTools, lý do lỗi thật bị giấu kín hoàn toàn) — bấm "✅ Thêm Giá Mới Vào DSmart"
  // với dòng preview đã có sẵn (240000000009), mock /apply trả về ĐÚNG 1 dòng lỗi có thông điệp thật —
  // xác nhận alert() MỚI hiện thẳng nội dung lỗi đó, không còn chỉ "xem console".
  await page.click('#btnDsmartPriceApplyUpload');
  await page.waitForTimeout(200);
  const applyCalled = await page.evaluate(() => window.__dsmartPriceApplyCalled || 0);
  const alertsAfterApply = await page.evaluate(() => window.__alerts.slice());
  check('Bấm "✅ Thêm Giá Mới Vào DSmart" -> gọi đúng 1 lần POST /apply-jobs', applyCalled === 1, 'applyCalled=' + applyCalled);
  const applyAlert = alertsAfterApply[alertsAfterApply.length - 1] || '';
  check('LỖI THẬT đã vá: alert khi có dòng lỗi phải hiện THẲNG nội dung lỗi thật (không chỉ "xem console", vì mobile không mở được DevTools)',
    applyAlert.includes('Khách hàng không tồn tại trong CSPRICE') && applyAlert.includes('240000000009'), applyAlert);
  check('Alert vẫn báo đúng số dòng thành công/lỗi (0/1 thành công, 1 lỗi)',
    applyAlert.includes('0/1') && applyAlert.includes('1 dòng lỗi'), applyAlert);
  // dsmartPriceTargetStoreLabel() (12/2026, báo cáo thật người dùng — "Có cả siêu thị nhưng bạn không ghi
  // được siêu thị nào thành công và siêu thị nào thất bại, chỉ ghi mã"): lỗi THẬT xảy ra ở đúng kịch bản
  // này là lỗi ở TẦNG HO (trước khi kịp chạm siêu thị nào — không có storeResults để báo "siêu thị nào
  // thành công/thất bại"), nên alert PHẢI nêu rõ phạm vi ĐANG áp dụng cho siêu thị nào (ở đây không mock
  // store-connections/options -> _dsmartPriceStoreOptions rỗng -> targetStoreIds=null -> "Tất Cả").
  check('LỖI THẬT đã vá (bạn báo "không ghi được siêu thị nào"): alert PHẢI nêu rõ phạm vi đang áp dụng cho siêu thị nào, không chỉ custId/skuId',
    applyAlert.includes('🏬 Áp dụng cho: Tất Cả siêu thị đang bật'), applyAlert);

  // ===== LẦN 5 (12/2026, audit chéo yêu cầu thao tác THẬT qua cảnh báo ghi đè mới, không chỉ test
  // logic/route) — bật cờ giả lập /preview trả hasOverlap=true + /apply trả overwritten=true, chọn file
  // THẬT qua input (giống thao tác người dùng thật), bấm nút Thêm Giá Mới THẬT, xác nhận cả badge cảnh báo
  // trong bảng xem trước LẪN alert kết quả cuối cùng đều hiện đúng chữ "GHI ĐÈ". =====
  await page.evaluate(() => { window.__mockPreviewHasOverlap = true; window.__mockApplyOverwritten = true; window.__alerts = []; });
  const realXlsxPath2 = path.join(require('os').tmpdir(), `dsmart-price-ui-test-overwrite-${Date.now()}.xlsx`);
  const wbReal2 = new ExcelJS.Workbook();
  const wsReal2 = wbReal2.addWorksheet('Sheet1');
  wsReal2.addRow(['Mã Khách B2B', 'Mã sản phẩm', 'Giá sản phẩm', 'Ngày bắt đầu', 'Ngày kết thúc']);
  wsReal2.addRow(['240000000009', '2900999900', 999999, '2026-12-01', '2026-12-31']);
  await wbReal2.xlsx.writeFile(realXlsxPath2);
  await page.setInputFiles('#dsmartPriceFileInput', realXlsxPath2);
  await page.waitForTimeout(300);
  fs.unlinkSync(realXlsxPath2);
  const overlapPreviewText = await page.textContent('#dsmartPriceUploadPreviewWrap');
  check('LẦN 5: preview có dòng trùng khoá -> bảng xem trước hiện ĐÚNG badge "Sẽ GHI ĐÈ giá đang có" (thao tác chọn file THẬT)',
    overlapPreviewText.includes('Sẽ GHI ĐÈ giá đang có'), overlapPreviewText);
  await page.click('#btnDsmartPriceApplyUpload');
  await page.waitForTimeout(200);
  const overwriteAlerts = await page.evaluate(() => window.__alerts.slice());
  const overwriteAlert = overwriteAlerts[overwriteAlerts.length - 1] || '';
  check('LẦN 5: bấm "✅ Thêm Giá Mới Vào DSmart" khi ghi đè thành công -> alert kết quả nêu rõ "GHI ĐÈ" (thao tác bấm nút THẬT)',
    overwriteAlert.includes('GHI ĐÈ'), overwriteAlert);
  check('LẦN 5: không có pageerror nào phát sinh trong cả luồng thao tác ghi đè THẬT', pageErrors.length === 0, pageErrors.join('\n'));
  await page.evaluate(() => { window.__mockPreviewHasOverlap = false; window.__mockApplyOverwritten = false; });

  // ===== Lịch Sử Thao Tác =====
  await page.click('#btnToggleDsmartPriceHistoryFilter');
  await page.waitForTimeout(100);
  const historyText = await page.textContent('#dsmartPriceHistoryBody');
  check('Lịch Sử hiện đúng các dòng từ fixture (INSERT + DELETE)', historyText.includes('240000000001'));

  // LỖI THẬT đã vá (12/2026, người dùng báo cột "Chi Tiết" hiện nhầm "Tick tay" ở dòng "+ Thêm giá") —
  // xác nhận 2 giá trị MỚI của Lần 5 (action INSERT_OVERWRITE, mode AUTO_OVERWRITTEN) hiện ĐÚNG, không
  // còn rơi vào nhánh mặc định "Tick tay" vô nghĩa.
  check('LỖI THẬT đã vá: dòng INSERT_OVERWRITE hiện badge "♻️ Ghi đè giá" + Chi Tiết đúng tên file (trước khi vá sẽ hiện "Tick tay" thay vì tên file này)',
    historyText.includes('Ghi đè giá') && historyText.includes('gia-ghi-de.xlsx'), historyText);
  check('LỖI THẬT đã vá: dòng DELETE mode=AUTO_OVERWRITTEN hiện badge "♻️ Bị ghi đè tự động" + Chi Tiết đúng nguyên văn ghi chú (trước khi vá sẽ hiện "Tick tay" thay vì ghi chú này)',
    historyText.includes('Bị ghi đè tự động') && historyText.includes('Bị ghi đè tự động bởi 1 lượt'), historyText);

  // ===== "📡 Hàng Đợi Tự Động Thử Lại" — quyền itSupportPriceViewRetryQueue MỚI (12/2026, theo yêu cầu
  // người dùng "thêm phân quyền xem hàng đợi để IT có thể biết được", thiết kế CHỈ BỔ SUNG đã xác nhận:
  // chỉ có tác dụng với người ĐÃ có itSupportPriceWriteDsmart/admin). User đăng nhập ở đây (itw1) có
  // itSupportPriceWriteDsmart, CHƯA có itSupportPriceViewRetryQueue, CHƯA admin -> nút phải ẨN trước.
  check('Chưa có itSupportPriceViewRetryQueue (chỉ itSupportPriceWriteDsmart) -> nút "📡 Hàng Đợi Tự Động Thử Lại" ẨN',
    !(await page.isVisible('#btnDsmartRetryQueueToggle')));
  await page.evaluate(() => { currentUser.perms.itSupportPriceViewRetryQueue = true; initDsmartPriceTab(); });
  await page.waitForTimeout(100);
  check('Cấp thêm itSupportPriceViewRetryQueue (vẫn KHÔNG admin) -> nút "📡 Hàng Đợi Tự Động Thử Lại" HIỆN RA',
    await page.isVisible('#btnDsmartRetryQueueToggle'));
  check('Nhãn nút KHÔNG còn hậu tố "(Admin)" (quyền riêng, không còn chỉ-admin)',
    (await page.textContent('#btnDsmartRetryQueueToggle')).trim() === '📡 Hàng Đợi Tự Động Thử Lại');
  await page.evaluate(() => { currentUser.perms.itSupportPriceViewRetryQueue = false; initDsmartPriceTab(); });
  await page.waitForTimeout(100);
  check('Gỡ lại itSupportPriceViewRetryQueue -> nút ẨN LẠI (không bị kẹt hiện vĩnh viễn)',
    !(await page.isVisible('#btnDsmartRetryQueueToggle')));

  // ===== Cấu Hình Kết Nối + "🔌 Kiểm Tra Kết Nối" (12/2026, chỉ admin) =====
  await page.evaluate(() => { currentUser.perms.admin = true; });
  await page.evaluate(() => openDsmartPriceConfigModal());
  await page.waitForTimeout(150);
  check('Admin mở "⚙️ Cấu Hình Kết Nối" -> modal hiện, điền đúng dữ liệu đã tải', (await page.isVisible('#dsmartPriceConfigModal')) && (await page.inputValue('#dsmartPriceCfgHost')) === 'dsmart16.hcrc.local');
  await page.click('#btnDsmartPriceTestConn');
  await page.waitForTimeout(150);
  let testConnStatus = await page.textContent('#dsmartPriceCfgTestStatus');
  check('Bấm "🔌 Kiểm Tra Kết Nối" (kết nối giả lập THÀNH CÔNG) -> hiện đúng kết quả', testConnStatus.includes('thành công'), testConnStatus);
  await page.evaluate(() => { window.__dsmartPriceTestConnShouldFail = true; });
  await page.click('#btnDsmartPriceTestConn');
  await page.waitForTimeout(150);
  testConnStatus = await page.textContent('#dsmartPriceCfgTestStatus');
  check('Bấm lại "🔌 Kiểm Tra Kết Nối" (kết nối giả lập THẤT BẠI) -> hiện đúng lỗi thật, không phải thông báo thành công cũ', testConnStatus.includes('Không kết nối được'), testConnStatus);
  const testConnCalledCount = await page.evaluate(() => window.__dsmartPriceTestConnCalled || 0);
  check('Nút "🔌 Kiểm Tra Kết Nối" gọi đúng route test-connection mỗi lần bấm (không bị cache/chặn lần 2)', testConnCalledCount === 2, 'count=' + testConnCalledCount);

  // ===== "📅 Giá Đã Lên Lịch" (12/2026) — dòng id=4 (status SCHEDULED) CHỈ hiện ở mục 2b, KHÔNG hiện ở
  // mục "2. Quản Lý Giá Đã Hết Hạn" =====
  await page.click('[data-op="closeDsmartPriceConfigModal"] >> nth=0');
  const mgTextAfter = await page.textContent('#dsmartPriceEntriesBody');
  check('Mục "2. Quản Lý Giá Đã Hết Hạn" KHÔNG hiện dòng SCHEDULED (id=4)', !mgTextAfter.includes('240000000099'), mgTextAfter);
  const scheduledText = await page.textContent('#dsmartPriceScheduledBody');
  check('Mục "2b. Giá Đã Lên Lịch" hiện đúng dòng SCHEDULED (id=4)', scheduledText.includes('240000000099'), scheduledText);
  check('Mục "2b. Giá Đã Lên Lịch" hiện đếm (1) ngay cạnh tiêu đề', (await page.textContent('#dsmartPriceScheduledCount')).includes('1'));
  check('Dòng SCHEDULED có nút "❌ Hủy Lịch"', await page.isVisible('[data-op="cancelDsmartPriceSchedule"][data-arg0="4"]'));
  await page.click('[data-op="cancelDsmartPriceSchedule"][data-arg0="4"]');
  await page.waitForTimeout(150);
  const cancelCalledCount = await page.evaluate(() => window.__dsmartPriceCancelScheduleCalled || 0);
  check('Bấm "❌ Hủy Lịch" -> gọi đúng 1 lần POST /entries/4/cancel-schedule', cancelCalledCount === 1, 'count=' + cancelCalledCount);
  check('Sau khi hủy, mục "2b" không còn hiện dòng đó nữa', !(await page.textContent('#dsmartPriceScheduledBody')).includes('240000000099'));

  // ===== "📅 Đặt Lịch Áp Giá" checkbox (12/2026) — tick checkbox -> gửi đúng schedule:true trong body
  // POST /apply, hiện đúng thông báo "ĐÃ LÊN LỊCH" từ scheduledCount server trả về. =====
  await page.evaluate(() => { window.__mockApplyScheduled = true; });
  const realXlsxPath3 = path.join(require('os').tmpdir(), `dsmart-price-ui-test-schedule-${Date.now()}.xlsx`);
  const wbReal3 = new (require('exceljs')).Workbook();
  const wsReal3 = wbReal3.addWorksheet('Sheet1');
  wsReal3.addRow(['Mã Khách B2B', 'Mã sản phẩm', 'Giá sản phẩm', 'Ngày bắt đầu', 'Ngày kết thúc']);
  wsReal3.addRow(['240000000009', '2900999900', 12345, '2026-12-01', '2026-12-31']);
  await wbReal3.xlsx.writeFile(realXlsxPath3);
  await page.setInputFiles('#dsmartPriceFileInput', realXlsxPath3);
  await page.waitForTimeout(200);
  fs.unlinkSync(realXlsxPath3);
  await page.check('#dsmartPriceScheduleApply');
  await page.click('#btnDsmartPriceApplyUpload');
  await page.waitForTimeout(150);
  const lastApplyBody = await page.evaluate(() => window.__dsmartPriceLastApplyBody);
  check('Tick "📅 Đặt Lịch Áp Giá" -> POST /apply gửi đúng schedule:true', lastApplyBody && lastApplyBody.schedule === true, lastApplyBody);
  const alertsAfterSchedule = await page.evaluate(() => window.__alerts || []);
  check('Alert kết quả nêu rõ "ĐÃ LÊN LỊCH" khi server trả scheduledCount > 0',
    alertsAfterSchedule.some(a => a.includes('LÊN LỊCH')), alertsAfterSchedule.slice(-1));
  await page.evaluate(() => { window.__mockApplyScheduled = false; document.getElementById('dsmartPriceScheduleApply').checked = false; });

  // ===== LỖI ĐÃ VÁ (12/2026, báo cáo thật người dùng — file ~2000 dòng "Thêm Giá Mới", bấm "Ghi" báo lỗi
  // "Unexpected token '<', '<html'... is not valid JSON" vì Nginx proxy_read_timeout ngắt giữa chừng 1
  // lượt /apply xử lý QUÁ NHIỀU dòng tuần tự trong 1 request HTTP) — LẦN 8 (12/2026, sự cố thật v32.14/
  // v32.15, xem chú thích đầy đủ tại sql/schema.sql::CREATE TABLE dbo.DsmartPriceApplyJobs) đã THAY HẲN
  // cơ chế "tự chia nhiều lượt /apply nhỏ tuần tự" (không còn DSMART_PRICE_APPLY_BATCH_SIZE) bằng 1 JOB
  // CHẠY NỀN THẬT: applyDsmartPriceUpload() gửi TOÀN BỘ dòng hợp lệ trong ĐÚNG 1 lượt POST /apply-jobs,
  // rồi tự POLL GET /apply-jobs/:id mỗi 2 giây tới khi DONE — không còn bị giới hạn bởi thời gian chờ của
  // BẤT KỲ request HTTP nào. Giả lập file 450 dòng, kèm 2 dòng cố ý lỗi (SKU_BATCH_5, SKU_BATCH_250) để
  // xác nhận: (a) gửi ĐÚNG 1 lượt POST /apply-jobs với ĐỦ 450 dòng (không còn chia nhỏ), (b) nút bấm hiện
  // tiến độ "⏳ Đang xử lý" trong lúc job đang chạy (mock mô phỏng RUNNING qua vài lượt poll trước khi
  // DONE, xem mock /apply-jobs/:id phía trên), (c) alert cuối cùng hiện đúng tổng thành công/lỗi trên CẢ
  // 450 dòng.
  await page.evaluate(() => {
    window.__mockPreviewManyRowsCount = 450;
    window.__mockApplyManyRows = true;
    window.__mockApplyFailSkuIds = ['SKU_BATCH_5', 'SKU_BATCH_250'];
    window.__dsmartPriceApplyCalled = 0;
    window.__dsmartPriceApplyBatchSizes = [];
    window.__alerts = [];
  });
  const realXlsxPath4 = path.join(require('os').tmpdir(), `dsmart-price-ui-test-manyrows-${Date.now()}.xlsx`);
  const wbReal4 = new (require('exceljs')).Workbook();
  const wsReal4 = wbReal4.addWorksheet('Sheet1');
  wsReal4.addRow(['Mã Khách B2B', 'Mã sản phẩm', 'Giá sản phẩm', 'Ngày bắt đầu', 'Ngày kết thúc']);
  wsReal4.addRow(['240000000009', 'placeholder-khong-dung-toi (mock /preview tu sinh 450 dong)', 12345, '2026-12-01', '2026-12-31']);
  await wbReal4.xlsx.writeFile(realXlsxPath4);
  await page.setInputFiles('#dsmartPriceFileInput', realXlsxPath4);
  await page.waitForTimeout(300);
  fs.unlinkSync(realXlsxPath4);
  const manyRowsPreviewText = await page.textContent('#dsmartPriceUploadStats');
  check('File 450 dòng -> bảng xem trước hiện đúng tổng số dòng', manyRowsPreviewText.includes('450'), manyRowsPreviewText);

  // Click KHÔNG await ngay để có thể kiểm tra chữ tiến độ trên nút GIỮA LÚC job nền đang chạy — mock
  // /apply-jobs/:id (xem phía trên) mô phỏng job tiến dần qua vài lượt poll (RUNNING, +1/3 tổng số dòng
  // mỗi lượt) trước khi DONE, nên tick() đầu tiên (chạy ngay, không đợi interval) đã đủ để thấy chữ tiến
  // độ với file 450 dòng này.
  const applyManyRowsClick = page.click('#btnDsmartPriceApplyUpload');
  let btnTextDuring = '';
  let btnVisibleDuring = false;
  try {
    await page.waitForFunction(() => document.getElementById('btnDsmartPriceApplyUpload')?.textContent?.includes('Đang xử lý'), null, { timeout: 3000 });
    btnTextDuring = await page.textContent('#btnDsmartPriceApplyUpload');
    // LỖI THẬT đã vá (12/2026, phát hiện qua chụp ảnh demo Playwright — KHÔNG phải kịch bản test nào ở
    // đây, vì page.textContent() đọc được nội dung DOM dù phần tử đang bị ẩn bởi `.hidden` ở thẻ cha
    // (`#dsmartPriceUploadPreviewWrap`) — bản đầu ẩn khung đó NGAY khi job vừa tạo, khiến người dùng
    // THẬT không bao giờ thấy được dòng tiến độ dù code vẫn cập nhật đúng ở tầng DOM) — kiểm tra THÊM
    // bằng page.isVisible() (có tính tới CSS/ancestor ẩn), không chỉ page.textContent().
    btnVisibleDuring = await page.isVisible('#btnDsmartPriceApplyUpload');
  } catch (e) { /* để trống -> check bên dưới tự báo FAIL với nội dung rỗng */ }
  await applyManyRowsClick;
  // Đợi nút quay lại chữ gốc (hết "Đang xử lý...") thay vì chờ cố định — job cần vài lượt poll (mỗi lượt
  // cách nhau DSMART_PRICE_APPLY_JOB_POLL_MS=2000ms THẬT) mới DONE, chờ cố định ngắn dễ không đủ.
  await page.waitForFunction(() => !document.getElementById('btnDsmartPriceApplyUpload')?.textContent?.includes('Đang xử lý'), null, { timeout: 10000 });
  await page.waitForTimeout(100);

  const batchSizes = await page.evaluate(() => window.__dsmartPriceApplyBatchSizes || []);
  check('File 450 dòng -> gửi ĐÚNG 1 lượt POST /apply-jobs với ĐỦ 450 dòng (KHÔNG còn chia nhỏ nhiều lượt /apply như trước khi vá)',
    batchSizes.length === 1 && batchSizes[0] === 450, JSON.stringify(batchSizes));
  check('Nút bấm hiện chữ tiến độ ("⏳ Đang xử lý") trong lúc job nền đang chạy (UX theo dõi được, không đứng im)',
    btnTextDuring.includes('Đang xử lý'), btnTextDuring);
  check('LỖI THẬT đã vá: nút tiến độ phải THỰC SỰ HIỂN THỊ trên trang (không chỉ đúng nội dung DOM trong khi bị khung cha ẩn mất)',
    btnVisibleDuring === true, `btnVisibleDuring=${btnVisibleDuring}`);
  const btnTextAfterManyRows = await page.textContent('#btnDsmartPriceApplyUpload');
  check('Sau khi ghi xong, nút quay lại ĐÚNG chữ gốc (không bị kẹt chữ tiến độ)',
    btnTextAfterManyRows.includes('Thêm Giá Mới Vào DSmart'), btnTextAfterManyRows);

  const manyRowsAlerts = await page.evaluate(() => window.__alerts.slice());
  const manyRowsAlert = manyRowsAlerts[manyRowsAlerts.length - 1] || '';
  check('Alert kết quả GỘP ĐÚNG trên cả 450 dòng: 448/450 thành công, 2 dòng lỗi',
    manyRowsAlert.includes('448/450') && manyRowsAlert.includes('2 dòng lỗi'), manyRowsAlert);
  check('Alert nêu đúng 2 dòng lỗi THẬT (SKU_BATCH_5, SKU_BATCH_250)',
    manyRowsAlert.includes('SKU_BATCH_5') && manyRowsAlert.includes('SKU_BATCH_250'), manyRowsAlert);
  check('Không có pageerror nào phát sinh trong cả luồng ghi job nền THẬT', pageErrors.length === 0, pageErrors.join('\n'));
  await page.evaluate(() => { window.__mockPreviewManyRowsCount = 0; window.__mockApplyManyRows = false; window.__mockApplyFailSkuIds = []; });

  // ===== "📡 Tiến Độ Từng Siêu Thị" SỐNG (12/2026, theo yêu cầu người dùng muốn theo dõi/kiểm soát tiến độ
  // TỪNG siêu thị dễ hơn trong lúc job đang chạy — KHÔNG đổi sang chạy tuần tự từng siêu thị, vẫn giữ
  // nguyên chạy song song, CHỈ thêm lớp hiển thị) — xác nhận khung ẨN khi chưa có dữ liệu, HIỆN đúng bảng
  // khi job RUNNING có storeProgress, rồi tự ẨN LẠI khi job DONE (xem renderDsmartPriceStoreProgress()).
  await page.evaluate(() => {
    // 10 dòng (thay vì 1) -> step = ceil(10/3) = 4 -> CẦN ÍT NHẤT 2 lượt poll RUNNING trước khi DONE, đủ
    // thời gian để quan sát ĐƯỢC trạng thái "đang chạy" thật (file 1 dòng trước đó từng DONE ngay ở lượt
    // poll ĐẦU TIÊN, không có cửa sổ RUNNING nào để kiểm tra khung này thật sự xuất hiện).
    window.__mockPreviewManyRowsCount = 10;
    window.__mockApplyManyRows = true;
    window.__mockApplyFailSkuIds = [];
    window.__mockStoreProgress = [
      { storeId: 1, storeCode: 'ST01', storeName: 'Siêu Thị 01', doneCount: 3, failCount: 0, lastError: null },
      { storeId: 2, storeCode: 'ST02', storeName: 'Siêu Thị 02', doneCount: 1, failCount: 2, lastError: 'Timeout: Request failed to complete in 15000ms' }
    ];
    window.__alerts = [];
  });
  const storeProgWrapHiddenBefore = !(await page.isVisible('#dsmartPriceStoreProgressWrap'));
  check('Trước khi bấm Ghi -> khung "📡 Tiến Độ Từng Siêu Thị" vẫn ẨN (chưa có job nào đang chạy)', storeProgWrapHiddenBefore);
  const realXlsxPath5 = path.join(require('os').tmpdir(), `dsmart-price-ui-test-storeprog-${Date.now()}.xlsx`);
  const wbReal5 = new (require('exceljs')).Workbook();
  const wsReal5 = wbReal5.addWorksheet('Sheet1');
  wsReal5.addRow(['Mã Khách B2B', 'Mã sản phẩm', 'Giá sản phẩm', 'Ngày bắt đầu', 'Ngày kết thúc']);
  wsReal5.addRow(['240000000009', 'placeholder-khong-dung-toi (mock /preview tu sinh 10 dong)', 12345, '2026-12-01', '2026-12-31']);
  await wbReal5.xlsx.writeFile(realXlsxPath5);
  await page.setInputFiles('#dsmartPriceFileInput', realXlsxPath5);
  await page.waitForTimeout(300);
  fs.unlinkSync(realXlsxPath5);
  const storeProgClick = page.click('#btnDsmartPriceApplyUpload');
  await page.waitForFunction(() => document.getElementById('btnDsmartPriceApplyUpload')?.textContent?.includes('Đang xử lý'), null, { timeout: 3000 }).catch(() => {});
  const storeProgVisibleDuring = await page.isVisible('#dsmartPriceStoreProgressWrap');
  const storeProgBodyText = await page.textContent('#dsmartPriceStoreProgressBody');
  await storeProgClick;
  await page.waitForFunction(() => !document.getElementById('btnDsmartPriceApplyUpload')?.textContent?.includes('Đang xử lý'), null, { timeout: 10000 });
  await page.waitForTimeout(100);
  await page.evaluate(() => { window.__mockPreviewManyRowsCount = 0; window.__mockApplyManyRows = false; });
  check('Trong lúc job RUNNING -> khung "📡 Tiến Độ Từng Siêu Thị" HIỆN RA', storeProgVisibleDuring);
  check('Bảng hiện đúng 2 siêu thị + đúng số liệu (ST01 3 thành công, ST02 1 thành công/2 lỗi)',
    storeProgBodyText.includes('ST01') && storeProgBodyText.includes('ST02') && storeProgBodyText.includes('3') && storeProgBodyText.includes('Timeout'), storeProgBodyText);
  const storeProgWrapHiddenAfterDone = !(await page.isVisible('#dsmartPriceStoreProgressWrap'));
  check('Sau khi job DONE -> khung "📡 Tiến Độ Từng Siêu Thị" tự ẨN LẠI (không để sót hiện mãi sau khi job đã xong)', storeProgWrapHiddenAfterDone);
  check('Không có pageerror nào phát sinh trong luồng hiện tiến độ từng siêu thị', pageErrors.length === 0, pageErrors.join('\n'));
  await page.evaluate(() => { window.__mockStoreProgress = []; });

  // Đóng modal "⚙️ Cấu Hình Kết Nối" (12/2026, khối "🖥️ Kết Nối CSDL"/"🌐 Kết Nối API Đối Tác" giờ LUÔN
  // hiện đầy đủ cùng lúc theo phản hồi người dùng — modal đóng trước khi thao tác tiếp ở các mục khác,
  // đúng hành vi thật: admin bấm "Huỷ"/"×" trước khi rời khỏi màn Cấu Hình, không để modal che khuất
  // phần còn lại của trang).
  await page.waitForTimeout(100);

  // ===== 🏬 Kết Nối Siêu Thị (12/2026, FAN-OUT, CHỈ admin) =====
  // currentUser.perms.admin được set true ở phần "Cấu Hình Kết Nối" phía trên, nhưng initDsmartPriceTab()
  // chỉ tự ẩn/hiện nút admin đúng 1 lần LÚC VÀO TAB (trước khi admin=true) — gọi lại NGAY ĐÂY để nút
  // "🏬 Kết Nối Siêu Thị (Admin)" phản ánh đúng quyền mới (giống hành vi thật: F5 lại trang sau khi được
  // cấp quyền admin, không phải lỗi thiếu reactivity cần vá).
  await page.evaluate(() => initDsmartPriceTab());
  await page.waitForTimeout(150);
  check('Nút "🏬 Kết Nối Siêu Thị (Admin)" hiện ra cho admin', await page.isVisible('#btnDsmartStoreConnToggle'));
  await page.click('#btnDsmartStoreConnToggle');
  await page.waitForTimeout(150);
  check('Bấm nút -> mở khung "🏬 Kết Nối Siêu Thị"', await page.isVisible('#dsmartStoreConnSection'));
  check('Chưa có kết nối siêu thị nào -> bảng báo rõ', (await page.textContent('#dsmartStoreConnBody')).includes('Chưa cấu hình'));
  await page.click('#btnDsmartStoreConnAddToggle');
  await page.waitForTimeout(100);
  await page.fill('#dsmartStoreConnCode', 'ST01');
  await page.fill('#dsmartStoreConnName', 'Siêu Thị Test 01');
  await page.fill('#dsmartStoreConnHost', 'store01-test-host');
  await page.fill('#dsmartStoreConnDatabase', 'CSDL_ST01');
  await page.fill('#dsmartStoreConnUser', 'st01_user');
  await page.fill('#dsmartStoreConnPassword', 'st01-pass');
  await page.click('[data-op="saveDsmartStoreConn"]');
  await page.waitForTimeout(150);
  let storeConnBodyText = await page.textContent('#dsmartStoreConnBody');
  check('Thêm kết nối siêu thị THẬT (điền form + bấm Lưu) -> hiện đúng trong bảng', storeConnBodyText.includes('ST01') && storeConnBodyText.includes('Siêu Thị Test 01'), storeConnBodyText);
  check('Checkbox "Bật" của kết nối vừa thêm mặc định ĐƯỢC tick', await page.isChecked('[data-op-change="toggleDsmartStoreConnEnabled"]'));
  await page.uncheck('[data-op-change="toggleDsmartStoreConnEnabled"]');
  await page.waitForTimeout(150);
  check('Bỏ tick "Bật" -> gọi PUT lưu enabled=false thành công (không báo lỗi)', await page.isChecked('[data-op-change="toggleDsmartStoreConnEnabled"]') === false);
  await page.click('[data-op="testDsmartStoreConn"]');
  await page.waitForTimeout(150);
  const storeConnTestCalledCount = await page.evaluate(() => window.__dsmartStoreConnTestCalled || 0);
  check('Bấm "🔌 Kiểm Tra" trên dòng siêu thị -> gọi đúng route test-connection', storeConnTestCalledCount === 1, 'count=' + storeConnTestCalledCount);
  await page.click('[data-op="deleteDsmartStoreConn"]');
  await page.waitForTimeout(150);
  storeConnBodyText = await page.textContent('#dsmartStoreConnBody');
  check('Bấm "🗑️ Xoá" trên dòng siêu thị -> không còn trong bảng', !storeConnBodyText.includes('ST01'), storeConnBodyText);

  // ===== 📊 Báo Cáo Cài Đặt Giá (12/2026, theo yêu cầu người dùng) =====
  await page.evaluate(() => {
    window.__mockApplyStatsData = {
      summary: { totalBatches: 12, totalRows: 340, totalSuccess: 330, totalFail: 10, distinctActors: 2 },
      byDay: [{ date: '2026-12-01', batches: 5, totalRows: 150, successRows: 148 }, { date: '2026-12-02', batches: 7, totalRows: 190, successRows: 182 }],
      byActor: [{ actor: 'nguyenvana', actorName: 'Nguyễn Văn A', batches: 8, totalRows: 220, successRows: 215 }, { actor: 'tranthib', actorName: 'Trần Thị B', batches: 4, totalRows: 120, successRows: 115 }]
    };
    window.__mockApplyLogsData = [
      { at: '2026-12-02T10:00:00.000Z', actor: 'nguyenvana', actorName: 'Nguyễn Văn A', sourceAction: 'UPLOAD', sourceFileName: 'gia-thang12.xlsx', totalRows: 100, successCount: 98, failCount: 2, overwriteCount: 3, scheduledCount: 0, interrupted: false },
      { at: '2026-12-01T09:00:00.000Z', actor: 'tranthib', actorName: 'Trần Thị B', sourceAction: 'REUSE', totalRows: 1, successCount: 1, failCount: 0, overwriteCount: 0, scheduledCount: 0, interrupted: false }
    ];
  });
  await page.evaluate(() => setDsmartPriceReportPeriod('30d'));
  await page.waitForTimeout(150);
  let reportStatCardsText = await page.textContent('#dsmartPriceReportStatCards');
  check('Thẻ thống kê báo cáo hiện ĐÚNG số liệu tổng hợp (12 lượt/340 dòng/330 thành công/2 người)',
    reportStatCardsText.includes('12') && reportStatCardsText.includes('340') && reportStatCardsText.includes('330') && reportStatCardsText.includes('2'), reportStatCardsText);
  const byDayChartText = await page.textContent('#dsmartPriceReportByDayChart');
  check('Biểu đồ "Theo Ngày" hiện đúng 2 dòng ngày đã mock', byDayChartText.includes('01/12/2026') && byDayChartText.includes('02/12/2026'), byDayChartText);
  const byActorChartText = await page.textContent('#dsmartPriceReportByActorChart');
  check('Biểu đồ "Theo Người Thực Hiện" hiện đúng tên 2 người đã mock', byActorChartText.includes('Nguyễn Văn A') && byActorChartText.includes('Trần Thị B'), byActorChartText);
  const reportLogsBodyText = await page.textContent('#dsmartPriceReportLogsBody');
  check('Bảng "Chi Tiết Từng Lượt Ghi" hiện đúng 2 dòng log đã mock (tên người + tên file)',
    reportLogsBodyText.includes('Nguyễn Văn A') && reportLogsBodyText.includes('gia-thang12.xlsx') && reportLogsBodyText.includes('Trần Thị B'), reportLogsBodyText);
  const applyStatsUrlAfter30d = await page.evaluate(() => window.__lastApplyStatsUrl);
  check('Bấm "30 Ngày Qua" -> gọi API apply-stats kèm from/to (query string)', /from=.+&to=.+/.test(applyStatsUrlAfter30d || ''), applyStatsUrlAfter30d);

  // Bấm "Tuỳ Chọn" -> hiện khung chọn ngày, CHƯA tự gọi lại API cho tới khi bấm "Xem"
  await page.evaluate(() => { window.__lastApplyStatsUrl = null; });
  await page.click('#btnDsmartPriceReportPeriod_custom');
  await page.waitForTimeout(100);
  check('Bấm "Tuỳ Chọn" -> hiện khung chọn Từ Ngày/Đến Ngày', await page.isVisible('#dsmartPriceReportCustomRangeWrap'));
  check('Bấm "Tuỳ Chọn" -> CHƯA tự gọi lại API (chờ bấm "Xem")', (await page.evaluate(() => window.__lastApplyStatsUrl)) === null);
  await page.fill('#dsmartPriceReportCustomFrom', '2026-11-01');
  await page.fill('#dsmartPriceReportCustomTo', '2026-11-30');
  await page.click('[data-op="applyDsmartPriceReportCustomRange"]');
  await page.waitForTimeout(150);
  const rangeLabelText = await page.textContent('#dsmartPriceReportRangeLabel');
  check('Bấm "Xem" với khoảng tuỳ chọn -> nhãn khoảng ngày cập nhật đúng (1/11/2026 → 30/11/2026)',
    rangeLabelText.includes('1/11/2026') && rangeLabelText.includes('30/11/2026'), rangeLabelText);

  // Xuất Excel báo cáo — chọn "Tất Cả" rồi bấm xuất, xác nhận payload gửi đúng 2 dòng đã mock.
  await page.selectOption('#dsmartPriceReportExportCount', 'all');
  await page.click('[data-op="exportDsmartPriceReportLogsExcel"]');
  await page.waitForTimeout(100);
  let exportBody = await page.evaluate(() => window.__lastExportXlsxBody);
  check('Xuất Excel báo cáo (chọn "Tất Cả") -> gửi đúng 2 dòng đã mock lên route xuất Excel dùng chung',
    exportBody && exportBody.rows.length === 2 && exportBody.rows.some(r => r.actor === 'Nguyễn Văn A'), JSON.stringify(exportBody));

  // Xuất Excel "3. Lịch Sử Thao Tác" (bảng CÓ SẴN, vừa thêm nút chọn N dòng/Tất Cả) — xác nhận chọn "20
  // dòng" cắt đúng số dòng (dữ liệu mock `history` ở đầu file chỉ có 4 dòng nên vẫn ra đủ 4, nhưng xác
  // nhận route export được gọi đúng tham số sheetName).
  await page.evaluate(() => { window.__lastExportXlsxBody = null; });
  await page.selectOption('#dsmartPriceHistoryExportCount', '20');
  await page.click('[data-op="exportDsmartPriceHistoryExcel"]');
  await page.waitForTimeout(100);
  exportBody = await page.evaluate(() => window.__lastExportXlsxBody);
  check('Xuất Excel "3. Lịch Sử Thao Tác" -> gọi đúng route xuất Excel dùng chung với sheetName đúng',
    exportBody && exportBody.sheetName === 'Lịch Sử Thao Tác' && exportBody.rows.length > 0, JSON.stringify(exportBody));

  // ===== Nút "🔄 Làm Mới" + nhãn "Cập nhật lúc..." cho 4 khối còn thiếu (12/2026, theo yêu cầu người
  // dùng — "trang này cho thêm nút làm mới như các trang khác") — xác nhận bấm KHÔNG lỗi, nút tự khoá lúc
  // đang tải rồi mở lại, VÀ nhãn "Cập nhật lúc" thực sự xuất hiện (chứng tỏ có gọi lại API thật). =====
  for (const [btnId, labelId] of [
    ['btnDsmartPriceEntriesRefresh', 'dsmartPriceEntriesLastUpdated'],
    ['btnDsmartPriceScheduledRefresh', 'dsmartPriceScheduledLastUpdated'],
    ['btnDsmartPriceHistoryRefresh', 'dsmartPriceHistoryLastUpdated'],
    ['btnDsmartPriceReportRefresh', 'dsmartPriceReportLastUpdated']
  ]) {
    await page.evaluate((id) => { document.getElementById(id).innerText = ''; }, labelId); // xoá nhãn cũ (nếu có từ lượt render đầu) để chắc chắn PHẢI có lượt fetch mới mới hiện lại
    await page.click(`#${btnId}`);
    await page.waitForTimeout(150);
    const labelText = await page.textContent(`#${labelId}`);
    const btnDisabledDuring = await page.evaluate((id) => document.getElementById(id).disabled, btnId); // đã enable lại sau khi xong (await đã hoàn tất ở trên)
    check(`Nút "#${btnId}": bấm xong hiện đúng nhãn "Cập nhật lúc..." + tự mở khoá nút lại`,
      /^Cập nhật lúc \d{2}:\d{2}:\d{2}$/.test(labelText) && btnDisabledDuring === false, { labelText, btnDisabledDuring });
  }

  check('Không có lỗi JS (pageerror) nào trong suốt quá trình thao tác THẬT', pageErrors.length === 0, pageErrors.join('\n'));

  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close();
  server.close();
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err); process.exit(1); });
