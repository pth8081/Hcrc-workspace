// tests/test-shift-roster-import-ui.js — v32.97: giám đốc siêu thị tải mẫu, điền bằng Excel, up lên, xem trước, xác nhận. Bấm THẬT trên trình
// duyệt, route và file Excel THẬT. Đặt SHOT_DIR để lưu ảnh.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const RealDate = Date, NOW = new RealDate(2026, 11, 26, 10, 0).getTime(), offset = NOW - RealDate.now(), PORT = 9877;
const A = 'Siêu thị Sài Đồng', B = 'Siêu thị Minh Khai';
const u = (username, name, dept, posType, perms = {}) => ({ username, name, dept, posType, perms, active: true, totpEnabled: true });
const GD = u('gd', 'Trần Giám Đốc', A, 'STORE', { hrShiftRosterImport: true }), PC = u('pc', 'Lê Phân Ca', A, 'STORE', { hrShiftRosterManage: true }), HR = u('hr', 'Nhân Sự', 'Nhân Sự', 'HO', { hrAttendanceManage: true });
const NVS = ['Nguyễn Văn An', 'Phạm Thị Bình', 'Đỗ Minh Châu', 'Hoàng Thu Dung', 'Vũ Quốc Huy', 'Bùi Thị Lan'].map((n, i) => u(`nv${i}`, n, A, 'STORE'));
const users = [GD, PC, HR, ...NVS, u('nvb', 'Ngô Minh Khai', B, 'STORE')];
const employeeProfiles = users.map((x, i) => ({ id: i + 1, employeeCode: `BL${3001 + i}`, username: x.username, status: 'ACTIVE', fullName: x.name }));
const code = (n) => employeeProfiles.find(p => p.fullName === n).employeeCode;
const shiftTemplates = [{ id: 1, shiftCode: 'S', shiftName: 'Ca Sáng', startTime: '06:30', endTime: '14:00', isActive: true }, { id: 2, shiftCode: 'C', shiftName: 'Ca Chiều', startTime: '14:00', endTime: '22:00', isActive: true }, { id: 3, shiftCode: 'G', shiftName: 'Ca Gãy', startTime: '06:00', endTime: '10:00', startTime2: '16:00', endTime2: '20:00', punches: 4, isActive: true }];
(async () => {
  const state = createMockState({ depts: ['Nhân Sự'], stores: [A, B], users, employeeProfiles, shiftTemplates });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  page.setDefaultTimeout(8000);
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1500, height: 1000 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 2, mobile: false });
  await page.clock.setFixedTime(new RealDate(NOW));
  global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
  const w = require('./_attendanceBoardWorld')({ appData: { users, employeeProfiles, stores: [A, B], shiftTemplates, publicHolidays: [], attendanceHoConfig: {} }, collections: { shiftRoster: [], hrProcesses: [], leaveRequests: [], shiftSwapRequests: [], payrollPeriods: [], attendanceRecords: [] } });
  const lim = require.resolve('../lib/uploadRateLimiter'); require.cache[lim] = { id: lim, filename: lim, loaded: true, exports: (q, r, n) => n(), children: [], paths: [] };
  const express = require('express'), ExcelJS = require('exceljs');
  const app = express(); app.use(express.json()); app.use('/api/shift-roster', require('../routes/shiftRosterImport'));
  const api = http.createServer(app); await new Promise(r => api.listen(0, '127.0.0.1', r));
  let failNext = 0; // số lượt ghi giả lập mất mạng
  await page.exposeFunction('__roster', async (method, url, kind, body, name) => {
    if (url.includes('/apply') && failNext > 0) { failNext--; return null; }
    let opt = { method };
    if (kind === 'file') { const f = new FormData(); f.append('file', new Blob([Buffer.from(body, 'base64')]), name); opt.body = f; } else if (body) { opt.body = body; opt.headers = { 'Content-Type': 'application/json' }; }
    const r = await fetch(`http://127.0.0.1:${api.address().port}${url}`, opt);
    return { status: r.status, type: r.headers.get('content-type'), b64: Buffer.from(await r.arrayBuffer()).toString('base64') };
  });
  await page.evaluate(() => {
    const prev = window.fetch;
    window.fetch = async (url, opt = {}) => {
      if (!String(url).startsWith('/api/shift-roster')) return prev(url, opt);
      let kind = 'json', body = opt.body, name = '';
      if (body instanceof FormData) { const f = body.get('file'); kind = 'file'; name = f.name; body = btoa(String.fromCharCode(...new Uint8Array(await f.arrayBuffer()))); }
      const r = await window.__roster(opt.method || 'GET', String(url), kind, body, name);
      if (!r) throw new Error('mất mạng');
      return new Response(Uint8Array.from(atob(r.b64), c => c.charCodeAt(0)), { status: r.status, headers: { 'Content-Type': r.type } });
    };
  });
  const run = createRunner();
  const shot = async (n) => { if (process.env.SHOT_DIR) { await page.evaluate(() => document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren())); await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOT_DIR}/${n}.png` }); } };
  const login = async (user) => {
    w.user = user; state.myEmployeeCode = code(user.name);
    await page.evaluate(async (x) => { window.__resetCapture(); await proceedAfterAuth(x); await switchTab('hrAttendance'); setHrAttendanceView('ROSTER'); }, user); await page.waitForTimeout(300);
  };
  const text = (s) => page.evaluate(q => document.querySelector(q).innerText, s);
  const tmp = path.join(os.tmpdir(), `lich-${process.pid}.xlsx`);
  const editTemplate = async (fn, op = 'downloadHacRosterTemplate') => { // tải mẫu hoặc xuất file qua nút, sửa như người dùng Excel
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(`[data-op="${op}"]`)]); await d.saveAs(tmp);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(tmp); const s = wb.worksheets[0]; fn((name, i, v) => { s.eachRow(r => { if (r.getCell(2).value === name) r.getCell(3 + i).value = v; }); }, s); await wb.xlsx.writeFile(tmp);
  };
  const upload = async () => { await page.setInputFiles('#hacRosterFile', tmp); await page.waitForSelector('#hacRosterPreview:not(.hidden)'); };
  const roster = () => w.collections.shiftRoster.filter(r => r.status !== 'CANCELLED');

  await run.run('Giám đốc siêu thị: chỉ thấy siêu thị mình, có nút Tải Mẫu và Up Lịch, không có Phân Ca Mới', async () => {
    await login(GD); assert(await page.isVisible('#hacRosterImportBtns') && !(await page.isVisible('#btnHacRosterNew')) && !(await page.isVisible('#hacRosterStoreFilter')));
    assertEqual(await page.inputValue('#hacRosterFrom') + await page.inputValue('#hacRosterTo'), '2026-12-012026-12-31', 'mặc định tháng này');
    await page.fill('#hacRosterFrom', '2026-12-28'); await page.fill('#hacRosterTo', '2027-01-10'); await page.waitForTimeout(300);
    const t = await text('#hacRosterGrid'); assert(t.includes('Nguyễn Văn An') && !t.includes('Ngô Minh Khai') && !t.includes('Nhân Sự'), t);
  });
  await run.run('Tải mẫu 2 tuần, điền, up: xem trước chưa ghi; xác nhận mới ghi; bảng hiện đúng', async () => {
    const plan = ['S', 'S', 'S', 'C', 'C', 'OFF', 'S', 'C', 'C', 'S', 'S', 'G', 'OFF', 'S'];
    await editTemplate(set => { NVS.forEach((n, k) => plan.forEach((_, i) => set(n.name, i, plan[(i + k * 2) % 14]))); }); await upload();
    const p = await text('#hacRosterPreview'); assert(p.includes('Phân mới 72') && p.includes('Không đổi 12'), p); assertEqual(roster().length, 0); await shot('2-xem-truoc');
    await page.click('[data-op="confirmHacRosterImport"]'); await page.waitForFunction(() => document.querySelector('#hacRosterImportStatus').textContent.includes('Đã ghi 72')); assertEqual(roster().length, 72); assert(!(await page.isVisible('#hacRosterPreview')));
    await page.waitForFunction(() => document.querySelectorAll('#hacRosterGrid tbody td:not(.bg-gray-100):not(.bg-green-100) span[title]').length === 72); assertEqual(await page.locator('#hacRosterGrid [data-op="cancelHacRoster"]').count(), 0, 'không có quyền huỷ ca tay'); await shot('1-lich-phan-ca');
  });
  await run.run('Sửa lịch: file có lỗi, có ngày nghỉ phép đã duyệt; hiện rõ ô đổi, ô bỏ, ô bỏ qua', async () => {
    w.collections.leaveRequests = [{ id: 1, employeeCode: code('Hoàng Thu Dung'), fromDate: '2026-12-30', toDate: '2026-12-30', status: 'APPROVED', leaveType: 'ANNUAL' }];
    const dung = roster().find(r => r.employeeCode === code('Hoàng Thu Dung') && r.workDate === '2026-12-30'); if (dung) dung.status = 'CANCELLED';
    await editTemplate((set) => { set('Nguyễn Văn An', 0, 'C'); set('Nguyễn Văn An', 1, 'OFF'); set('Phạm Thị Bình', 0, 'X9'); set('Hoàng Thu Dung', 2, 'S'); set('Đỗ Minh Châu', 0, null); }, 'exportHacRoster'); await upload();
    const p = await text('#hacRosterPreview'); for (const x of ['Đổi ca 1', 'Bỏ ca 1', '1 lỗi', 'X9', '1 ô bỏ qua', 'đã có đơn nghỉ được duyệt', '1 ô để trống đang có ca']) assert(p.includes(x), x + ' ← ' + p); await shot('3-sua-lich');
  });
  await run.run('Xuất File: đổi ngày đầu sang kỳ sau rồi up, ra đúng lịch cũ ở ngày mới', async () => {
    const saved = JSON.stringify(w.collections.shiftRoster); const total = roster().length;
    await page.click('[data-op="cancelHacRosterImport"]');
    await editTemplate((set, s) => { for (let i = 0; i < 14; i++) { const d = new Date(RealDate.UTC(2027, 0, 11 + i)); s.getRow(1).getCell(3 + i).value = i ? { formula: `$C$1+${i}`, result: d } : d; } }, 'exportHacRoster'); await upload();
    const p = await text('#hacRosterPreview'); assert(p.includes(`Phân mới ${total}`) && p.includes('11/01/2027 đến 24/01/2027'), p); await shot('4-doi-ngay');
    await page.click('[data-op="confirmHacRosterImport"]'); await page.waitForFunction((n) => document.querySelector('#hacRosterImportStatus').textContent.includes(`Đã ghi ${n}`), total);
    assert(await page.isVisible('#hacRosterGrid')); assertEqual(await page.inputValue('#hacRosterFrom') + await page.inputValue('#hacRosterTo'), '2027-01-112027-01-24', 'bảng chuyển sang ngày vừa ghi'); await page.waitForFunction((n) => document.querySelectorAll('#hacRosterGrid tbody td:not(.bg-gray-100):not(.bg-green-100) span[title]').length === n, total);
    w.collections.shiftRoster = JSON.parse(saved); await page.fill('#hacRosterFrom', '2026-12-28'); await page.fill('#hacRosterTo', '2027-01-10'); await page.waitForTimeout(300);
    await editTemplate((set) => { set('Nguyễn Văn An', 0, 'C'); set('Nguyễn Văn An', 1, 'OFF'); }, 'exportHacRoster'); await upload();
  });
  await run.run('Mất mạng lúc ghi: báo lỗi, bấm lại ghi tiếp, không ghi trùng', async () => {
    failNext = 1; const before = w.collections.shiftRoster.length; await page.click('[data-op="confirmHacRosterImport"]'); await page.waitForFunction(() => document.querySelector('#hacRosterImportStatus').textContent.includes('Bấm Xác Nhận lại'));
    await page.click('[data-op="confirmHacRosterImport"]'); await page.waitForFunction(() => document.querySelector('#hacRosterImportStatus').textContent.includes('Đã ghi 2')); assertEqual(w.collections.shiftRoster.length, before); assertEqual(roster().find(r => r.employeeCode === code('Nguyễn Văn An') && r.workDate === '2026-12-28').shiftTemplateId, 2);
  });
  await run.run('File không đúng mẫu: báo lỗi, không hiện xem trước', async () => {
    const wb = new ExcelJS.Workbook(); wb.addWorksheet('x').addRow(['Tên', 'Ngày']); await wb.xlsx.writeFile(tmp); await page.setInputFiles('#hacRosterFile', tmp); await page.waitForFunction(() => document.querySelector('#hacRosterImportStatus').textContent.includes('Mã NV')); assert(!(await page.isVisible('#hacRosterPreview')));
  });
  await run.run('Người chỉ có quyền phân ca: thấy lịch, bấm vào ca để huỷ, không có nút up file', async () => {
    await login(PC); assert(!(await page.isVisible('#hacRosterImportBtns')) && await page.isVisible('#btnHacRosterNew')); await page.waitForSelector('#hacRosterGrid [data-op="cancelHacRoster"]');
  });
  await run.run('Nhân Sự: phải chọn siêu thị mới xem và up được', async () => {
    await login(HR); assert((await text('#hacRosterGrid')).includes('Chọn siêu thị')); await page.selectOption('#hacRosterStoreFilter', B); await page.waitForFunction(() => document.querySelector('#hacRosterGrid').innerText.includes('Ngô Minh Khai'));
  });
  await run.run('Màn hình điện thoại không tràn ngang; không có lỗi JavaScript', async () => {
    await login(GD); await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'tràn ngang'); assertEqual(pageErrors.join('|'), '');
  });
  fs.rmSync(tmp, { force: true }); w.server?.close(); api.close(); await browser.close(); server.close(); run.summary(); process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
