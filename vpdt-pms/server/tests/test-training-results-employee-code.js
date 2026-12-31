// tests/test-training-results-employee-code.js — "Kết Quả Đào Tạo" > Xuất Excel thêm cột "Mã Nhân Viên"
// (12/2026, theo yêu cầu người dùng: "thêm phần mã nhân viên nhé, thì để cho bên đào tạo họ biết nhân
// viên nào đạt điểm bao nhiêu" — ảnh chụp màn hình modal "Kết Quả" thật của 1 lớp đào tạo).
//
// exportTrainingResultsExcel() (public/js/module-internalcomms-daotao.js) tra employeeCode theo username
// (r.creator) qua GET /api/hr-profile/employee-directory (route DÙNG CHUNG, gác quyền
// canReadEmployeeDirectory() — ĐÃ THÊM trainingManage/trainingInstruct, routes/employeeProfile.js) rồi
// gộp vào cột Excel đầu tiên "Mã Nhân Viên". Test harness ĐỘC LẬP (static server + stub window.fetch tối
// thiểu, cùng khuôn tests/test-dsmart-price-ui.js) — KHÔNG qua tests/_harness.js (mock backend chung
// chưa có nhánh cho /api/hr-profile/employee-directory, và tính năng này không cần tới độ thực tế đó —
// chỉ cần set thẳng DB.trainingClasses/trainingRegistrations rồi gọi đúng hàm export).
//
// Chạy: node server/tests/test-training-results-employee-code.js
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
  else { fail++; console.log('FAIL: ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}

async function main() {
  const PORT = 9870 + Math.floor(Math.random() * 100);
  const server = await startStaticServer(PORT);
  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message || err)));
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));

  await page.evaluate(() => {
    window.__alerts = [];
    window.alert = (m) => { window.__alerts.push(String(m)); };
    window.__exportXlsxCalls = [];
    window.fetch = async (url, opts) => {
      const u = String(url);
      // GET /api/hr-profile/employee-directory — danh bạ nhẹ employeeCode<->username (mirror ĐÚNG hình
      // dạng thật, xem routes/employeeProfile.js) — chỉ cần 2 nhân viên để test khớp/KHÔNG khớp.
      if (u === '/api/hr-profile/employee-directory') {
        return { ok: true, status: 200, json: async () => ({ ok: true, directory: [
          { employeeCode: 'BL001', fullName: 'Nguyễn Văn An', username: 'nv.an', dept: 'Phòng CNTT' },
          { employeeCode: 'BL002', fullName: 'Trần Thị Bình', username: 'nv.binh', dept: 'Phòng Kế Toán' }
        ] }) };
      }
      if (u === '/api/admin/export-xlsx' && (opts?.method || 'GET') === 'POST') {
        const body = JSON.parse(opts.body);
        window.__exportXlsxCalls.push(body);
        return { ok: true, status: 200, blob: async () => new Blob(['fake-xlsx']) };
      }
      return { ok: true, status: 200, json: async () => ([]) };
    };
  });

  // ===== Kịch bản chính: 3 học viên — 2 có hồ sơ liên kết (BL001/BL002), 1 KHÔNG có hồ sơ nào (username
  // lạ, mô phỏng tài khoản chưa liên kết Hồ Sơ Nhân Sự — cột Mã Nhân Viên phải để TRỐNG, không lỗi/crash). =====
  await page.evaluate(() => {
    DB.trainingClasses = [{ id: 1, code: 'LOP01', title: 'Lớp Test', instructorUsername: null }];
    DB.trainingRegistrations = [
      { id: 101, classId: 1, creator: 'nv.an', creatorName: 'Nguyễn Văn An', dept: 'Phòng CNTT', result: 'PASSED', score: 9, registeredAt: '2026-12-01T00:00:00.000Z', resultAt: '2026-12-05T00:00:00.000Z' },
      { id: 102, classId: 1, creator: 'nv.binh', creatorName: 'Trần Thị Bình', dept: 'Phòng Kế Toán', result: 'FAILED', score: 4, registeredAt: '2026-12-01T00:00:00.000Z', resultAt: '2026-12-05T00:00:00.000Z' },
      { id: 103, classId: 1, creator: 'nv.chua-lien-ket', creatorName: 'Lê Văn Chưa Liên Kết', dept: 'Phòng CNTT', result: 'PASSED', score: 8, registeredAt: '2026-12-01T00:00:00.000Z', resultAt: '2026-12-05T00:00:00.000Z' },
      // Đăng ký đã HUỶ (result='CANCELLED') — exportTrainingResultsExcel() phải LOẠI dòng này ra (giữ
      // nguyên hành vi gốc, không liên quan tới bản vá Mã Nhân Viên) — xác nhận không bị ảnh hưởng.
      { id: 104, classId: 1, creator: 'nv.an', creatorName: 'Nguyễn Văn An', dept: 'Phòng CNTT', result: 'CANCELLED', registeredAt: '2026-12-01T00:00:00.000Z' }
    ];
    trainingResultsModalClassId = 1;
  });
  await page.evaluate(() => exportTrainingResultsExcel());
  await page.waitForTimeout(100);

  const calls = await page.evaluate(() => window.__exportXlsxCalls);
  check('Gọi ĐÚNG 1 lần POST /api/admin/export-xlsx', calls.length === 1, calls);
  const call = calls[0] || {};
  check('Cột đầu tiên là "Mã Nhân Viên" (key maNV)', call.columns?.[0]?.header === 'Mã Nhân Viên' && call.columns?.[0]?.key === 'maNV', call.columns);
  check('Giữ nguyên đủ 6 cột cũ theo ĐÚNG thứ tự sau cột Mã Nhân Viên',
    JSON.stringify((call.columns || []).slice(1, 7).map(c => c.header)) === JSON.stringify(['Tên Học Viên', 'Phòng Ban', 'Trạng Thái', 'Điểm', 'Thời Gian Đăng Ký', 'Thời Gian Có Kết Quả']),
    call.columns);
  // v33.75: sau danh sách học viên có thêm các dòng tổng kết (không có Thời Gian Đăng Ký).
  const learners = (rows) => (rows || []).filter(r => r.dangKyLuc !== undefined), sums = (rows) => (rows || []).filter(r => r.hocVien && r.dangKyLuc === undefined).map(r => `${r.hocVien}: ${r.phongBan}`).join(', ');
  check('LOẠI đúng dòng CANCELLED (chỉ còn 3/4 dòng đăng ký)', learners(call.rows).length === 3, call.rows);
  check('Dòng tổng kết: người đã huỷ không tính, tỷ lệ làm tròn xuống', sums(call.rows) === 'Đã đăng ký: 3, Hoàn thành: 2/3 người, Tỷ lệ hoàn thành: 66%', sums(call.rows));
  const rowAn = (call.rows || []).find(r => r.hocVien === 'Nguyễn Văn An');
  const rowBinh = (call.rows || []).find(r => r.hocVien === 'Trần Thị Bình');
  const rowChua = (call.rows || []).find(r => r.hocVien === 'Lê Văn Chưa Liên Kết');
  check('Nguyễn Văn An (username nv.an, có hồ sơ liên kết) -> Mã Nhân Viên = BL001', rowAn?.maNV === 'BL001', rowAn);
  check('Trần Thị Bình (username nv.binh, có hồ sơ liên kết) -> Mã Nhân Viên = BL002', rowBinh?.maNV === 'BL002', rowBinh);
  check('Lê Văn Chưa Liên Kết (username KHÔNG có trong danh bạ) -> Mã Nhân Viên để TRỐNG, KHÔNG lỗi/crash', rowChua?.maNV === '', rowChua);
  check('Không có pageerror nào phát sinh', pageErrors.length === 0, pageErrors.join('\n'));

  // ===== Kịch bản phòng thủ: route /employee-directory lỗi/401 (VD hết quyền giữa chừng) -> export
  // VẪN chạy, chỉ để trống cột Mã Nhân Viên, KHÔNG được chặn luôn cả việc xuất 6 cột còn lại. =====
  await page.evaluate(() => {
    window.__exportXlsxCalls = [];
    window.fetch = async (url, opts) => {
      const u = String(url);
      if (u === '/api/hr-profile/employee-directory') return { ok: false, status: 403, json: async () => ({ error: 'Không có quyền' }) };
      if (u === '/api/admin/export-xlsx' && (opts?.method || 'GET') === 'POST') {
        const body = JSON.parse(opts.body);
        window.__exportXlsxCalls.push(body);
        return { ok: true, status: 200, blob: async () => new Blob(['fake-xlsx']) };
      }
      return { ok: true, status: 200, json: async () => ([]) };
    };
  });
  await page.evaluate(() => exportTrainingResultsExcel());
  await page.waitForTimeout(100);
  const callsAfterDenied = await page.evaluate(() => window.__exportXlsxCalls);
  check('Route employee-directory bị 403 -> vẫn xuất Excel đủ 3 dòng, không chặn/crash', callsAfterDenied.length === 1 && learners(callsAfterDenied[0].rows).length === 3, callsAfterDenied);
  check('Mọi dòng đều để trống Mã Nhân Viên khi không tra được danh bạ', learners(callsAfterDenied[0]?.rows).every(r => r.maNV === ''), callsAfterDenied[0]?.rows);
  check('Không có pageerror nào phát sinh ở kịch bản lỗi quyền', pageErrors.length === 0, pageErrors.join('\n'));

  await browser.close();
  await new Promise((r) => server.close(r));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err); process.exit(1); });
