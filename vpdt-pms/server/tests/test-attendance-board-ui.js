// tests/test-attendance-board-ui.js — v32.94: giao diện Bảng Công & Giải Trình + Kết Nối Máy Chấm Công + Địa Điểm HO, bấm THẬT trên
// trình duyệt, gọi vào routes/attendanceBoard.js THẬT (chỉ giả lập CSDL). Đặt SHOT_DIR để lưu ảnh từng màn.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const RealDate = Date;
const NOW = new RealDate(2026, 11, 25, 10, 0).getTime();
const offset = NOW - RealDate.now();
const PORT = 9874;

const u = (username, name, dept, posType, perms, extra) => ({ username, name, dept, posType, perms, active: true, totpEnabled: true, ...extra });
const NV = u('nva', 'Nguyễn Văn A', 'Marketing', 'HO', {}, { managerUsername: 'ql' });
const NV2 = u('ttb', 'Trần Thị B', 'Marketing', 'HO', {}, { managerUsername: 'ql' });
const QL = u('ql', 'Lê Quản Lý', 'Marketing', 'HO', { hrLeaveApprove: true });
const ST = u('pts', 'Phạm Thị S', 'Siêu thị Sài Đồng', 'STORE', {});
const HR = u('hr', 'Nhân Sự', 'Nhân Sự', 'HO', { hrAttendanceManage: true });
const ADMIN = u('admin', 'Quản Trị', 'IT', 'HO', { admin: true });
const ST2 = u('vvt', 'Vũ Văn T', 'Siêu thị Sài Đồng', 'STORE', {});
const users = [NV, NV2, QL, ST, ST2, HR, ADMIN];
const employeeProfiles = [['BL0101', 'nva'], ['BL0102', 'ttb'], ['BL0103', 'ql'], ['BL0104', 'pts'], ['BL0105', 'hr'], ['BL0106', 'vvt']].map(([employeeCode, username], i) => ({ id: i + 1, employeeCode, username, status: 'ACTIVE' }));
const hoConfig = { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5, explainDays: 3 };

async function main() {
  const state = createMockState({ depts: ['Marketing', 'Nhân Sự', 'IT'], stores: ['Siêu thị Sài Đồng'], users, employeeProfiles, attendanceHoConfig: hoConfig, storeExternalCodes: { 'Siêu thị Sài Đồng': '268' }, hoLocationCodes: { 'Văn phòng HO': 'HO01' } });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  page.setDefaultTimeout(6000);
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.setViewportSize({ width: 1500, height: 1000 });
  if (process.env.SHOT_DIR && !process.env.PHONE) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 2, mobile: false });
  await page.clock.setFixedTime(new RealDate(NOW));
  // Đồng hồ phía máy chủ chạy tiếp từ cùng thời điểm.
  global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
  const w = require('./_attendanceBoardWorld')({
    appData: { users, employeeProfiles, stores: ['Siêu thị Sài Đồng'], storeExternalCodes: { 'Siêu thị Sài Đồng': '268' }, hoLocationCodes: { 'Văn phòng HO': 'HO01' }, attendanceHoConfig: hoConfig, publicHolidays: [], shiftTemplates: [{ id: 1, shiftCode: 'CA1', shiftName: 'Ca Sáng', startTime: '06:30', endTime: '14:00' }] },
    collections: { shiftRoster: ['21', '22', '23', '24'].map((d, i) => ({ id: i + 1, employeeCode: 'BL0104', workDate: `2026-12-${d}`, shiftTemplateId: 1, status: 'SCHEDULED' })), leaveRequests: [{ id: 1, employeeCode: 'BL0101', leaveType: 'ANNUAL', status: 'APPROVED', fromDate: '2026-12-22', toDate: '2026-12-22' }], attendanceRecords: [] }
  });
  const p = (code, store, day, ...t) => t.forEach(x => w.punches.push({ code, store, at: `2026-12-${day} ${x}:00` }));
  for (const c of ['BL0101', 'BL0102', 'BL0103', 'BL0105']) for (const d of ['14', '15', '16', '17', '18', '21', '22', '23', '24']) if (!(c === 'BL0101' && ['18', '21', '22', '23', '24'].includes(d))) p(c, 'HO01', d, '07:5' + (Number(d) % 9), '17:3' + (Number(d) % 9));
  p('BL0101', 'HO01', '18', '08:02', '17:31'); p('BL0101', 'HO01', '21', '08:41', '17:35'); p('BL0101', 'HO01', '23', '07:55'); p('BL0101', 'HO01', '24', '08:17', '16:10');
  for (const d of ['21', '22', '23']) p('BL0104', '268', d, '06:22', '14:03');
  p('BL0106', '268', '24', '06:25', '14:02'); // máy ở siêu thị vẫn gửi dữ liệu
  p('BL9999', '268', '24', '08:00'); p('BL0105', '999', '14', '12:00');
  // Thuộc tính ẩn: GET /api/data của harness gửi nguyên state sang trình duyệt, hàm không gửi được.
  Object.defineProperty(state, '__attendanceBoard', { value: (method, url, body, user) => w.api(user, method, url, body) });
  await w.start();
  const run = createRunner();
  const shot = async (name) => { if (process.env.SHOT_DIR) { await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren()); }); await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }); } };
  // Điện thoại (v33.12): bảng thành thẻ, nút bấm nằm trong màn hình và đủ to. Đặt PHONE=1 cùng SHOT_DIR để lưu ảnh điện thoại.
  const phone = async (name, body, btn) => {
    if (process.env.SHOT_DIR && !process.env.PHONE) return;
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(350);
    const bad = await page.evaluate(([b, q]) => { const out = [], over = document.documentElement.scrollWidth - innerWidth; if (over > 0) out.push(`tràn ngang ${over}`); const list = [...document.querySelectorAll(`#${b} ${q}`)]; if (!list.length) out.push('không có nút'); list.forEach(x => { const c = x.getBoundingClientRect(); if (c.left < 0 || c.right > innerWidth || c.height < 34) out.push(`nút "${x.innerText}" ${Math.round(c.left)}-${Math.round(c.right)} cao ${Math.round(c.height)}`); }); const el = document.getElementById(b), wrap = (el.closest('table') || el.querySelector('table') || el).parentElement; if ([wrap, wrap.querySelector('table')].some(x => x && x.scrollWidth > x.clientWidth)) out.push('bảng phải vuốt ngang'); return out; }, [body, btn]);
    if (process.env.SHOT_DIR) { await page.evaluate(() => { scrollTo(0, 0); document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren()); [...document.querySelectorAll('p,div')].filter(e => !e.children.length && /Mock chưa hỗ trợ/.test(e.textContent)).forEach(e => { e.style.display = 'none'; }); }); await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true }); }
    await page.setViewportSize({ width: 1500, height: 1000 }); await page.waitForTimeout(200); assertEqual(bad.join('; '), '', name);
  };
  const login = async (user, view) => {
    state.myEmployeeCode = employeeProfiles.find(p => p.username === user.username)?.employeeCode || null; // máy chủ thật tính theo phiên đăng nhập
    await page.evaluate(async ([usr, v, code]) => { window.__resetCapture(); await proceedAfterAuth(usr); await switchTab('hrAttendance'); DB.myEmployeeCode = code; if (v) setHrAttendanceView(v); }, [user, view, state.myEmployeeCode]);
    await page.waitForTimeout(300);
  };
  const text = (sel) => page.evaluate(s => document.querySelector(s).innerText, sel);
  const alerts = () => page.evaluate(() => window.__alerts.splice(0));
  const pane = async (label) => { await page.evaluate(l => [...document.querySelectorAll('#hacViewManage button, #hacViewApprove button')].find(b => b.offsetParent && b.textContent.includes(l)).click(), label); await page.waitForTimeout(250); };

  await run.run('Admin khai kết nối: Kiểm Tra, Lưu, Đồng Bộ Ngay; danh sách lượt chưa khớp hiện lý do', async () => {
    await login(ADMIN, 'CONFIG'); await pane('Máy Chấm Công');
    assert(await page.isVisible('#hacSourceForm'), 'Admin thấy form');
    for (const [id, v] of Object.entries({ hacSrcHost: 'may-chu-cham-cong', hacSrcPort: '1433', hacSrcDatabase: 'CHAMCONG', hacSrcUser: 'hws_doc', hacSrcPassword: 'mk', hacSrcSyncFrom: '2026-12-14' })) await page.fill('#' + id, v);
    await page.check('#hacSrcEnabled'); await page.click('#hacSourceForm button[type=submit]'); await page.waitForTimeout(300);
    assert(w.appData.attendanceSourceConfig?.enabled, 'đã lưu: ' + (await alerts()).join('|'));
    assertEqual(await page.inputValue('#hacSrcPassword'), '', 'không hiện lại mật khẩu');
    await page.click('[data-op="syncHacSourceNow"]'); await page.waitForTimeout(800);
    const un = await text('#hacSrcUnmatchedBody'); assert(un.includes('BL9999') && un.includes('999'), un);
    await shot('5-ket-noi');
  });
  await run.run('Lượt Chấm Gốc: hiện tên nhân viên, nơi chấm; lọc lượt chưa khớp; báo tình trạng lưu', async () => {
    assert((await page.textContent('#hacSrcArchive')).includes('Đã lưu lượt chấm gốc từ'), await page.textContent('#hacSrcArchive'));
    await page.click('#btnHacViewManage'); await page.click('#hacManagePaneBar >> text=Lượt Chấm Gốc'); await page.fill('#hacPunchFrom', '2026-12-14'); await page.click('[data-op="reloadHacPunches"]'); await page.waitForFunction(() => document.querySelectorAll('#hacPunchBody tr').length === 50);
    const t = await page.textContent('#hacPunchBody'); assert(t.includes('Trần Thị B') && t.includes('Văn phòng HO'), t.slice(0, 300)); await page.click('[data-op="gotoHacPunchPage"]:not([disabled])'); await page.waitForFunction(() => document.querySelector('#hacPunchPager').textContent.includes('Trang 2/'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/7-luot-cham-goc.png` });
    await page.fill('#hacPunchQ', 'pham thi s'); await page.click('[data-op="reloadHacPunches"]'); await page.waitForFunction(() => { const r = [...document.querySelectorAll('#hacPunchBody tr')]; return r.length && r.every(x => x.textContent.includes('Phạm Thị S')); });
    await page.fill('#hacPunchQ', ''); await page.check('#hacPunchUnmatched'); await page.click('[data-op="reloadHacPunches"]'); await page.waitForFunction(() => { const r = [...document.querySelectorAll('#hacPunchBody tr')]; return r.length && r.every(x => x.lastElementChild.textContent.trim()); });
    await page.click('#hacManagePaneBar >> text=Bảng Công');
  });
  await run.run('Nhân Sự: không thấy thông tin máy chủ, vẫn xem được tình trạng đồng bộ', async () => {
    await login(HR, 'CONFIG'); await pane('Máy Chấm Công');
    assert(!(await page.isVisible('#hacSourceForm'))); assert((await text('#hacSrcState')).length > 5);
  });
  await run.run('Của Tôi: đúng tình trạng, ngày nghỉ phép tự điền giải trình, nút chỉ hiện ở ngày còn hạn', async () => {
    await login(NV, 'SELF'); await page.waitForSelector('#hacSelfAttendanceBody tr');
    const t = await text('#hacSelfAttendanceBody');
    for (const x of ['17 phút', '1 giờ 20 phút', 'Đi muộn, về sớm', 'Thiếu giờ về', 'Nghỉ phép năm', 'Tự động: đơn nghỉ phép năm', 'Chưa điền', 'Tự động theo đơn', 'Đủ công']) assert(t.includes(x), x + ' ← ' + t);
    assertEqual((await page.$$eval('#hacSelfBoardBox th', l => l.map(x => x.textContent))).slice(4).join('|'), 'Đi Muộn|Về Sớm|Tình Trạng|Lý Do|Nghỉ Từ – Đến|Số Giờ Nghỉ|Giải Thích Chi Tiết|Trạng Thái'); assertEqual(await page.$$eval('#hacSelfAttendanceBody tr', l => l.filter(x => x.cells[7].querySelector('select') && x.cells[10].querySelector('input[type=text]') && !x.cells[10].querySelector('select')).length), 3, 'ba ngày cần giải trình có ô nhập ngay trong bảng, hai cột riêng'); assertEqual(await page.locator('#hacSelfAttendanceBody [data-op="openHacExplainModal"]').count(), 0); assertEqual(await page.locator('#hacSelfAttendanceBody button:has-text("Sửa Giải Trình")').count(), 1); await shot('1-cua-toi'); await phone('dt-1-cua-toi', 'hacSelfAttendanceBody', 'button');
    assertEqual(await page.evaluate(() => getComputedStyle(document.querySelector('#hacSelfAttendanceBody tr')).display), 'table-row', 'máy tính vẫn là bảng');
    await page.evaluate(async () => { setHrAttendanceView('SELF'); setPane('hrSelf', 'LEAVE'); await switchTab('dashboard'); document.getElementById('hacSelfMonth').value = '2026-11'; await onClickNotifItem(0, '/hrAttendance/self?m=2026-12'); }); assertEqual(await page.inputValue('#hacSelfMonth'), '2026-12'); assert((await text('#hacSelfAttendanceBody')).includes('24/12/2026')); assert(await page.isVisible('#hacSelfAttendanceBody'), 'bấm thông báo mở đúng Bảng Công');
  });
  await run.run('Lịch tháng (v33.26): đủ 31 ngày, ngày cần giải trình màu đỏ ở lịch và bảng; lọc; đổi tháng; thu gọn được nhớ; bấm ngày đỏ mở giải trình', async () => {
    const cal = '#hacSelfCalendar [data-op=showHacSelfDay]', count = (q) => page.locator(q).count(); assertEqual([await count(cal), await count('#hacSelfAttendanceBody tr')].join(), '31,31'); const red = await count(`${cal}.bg-red-100`), need = await count('#hacSelfAttendanceBody tr.bg-red-100'); assert(red > 0); assertEqual(red, need); assert((await text('#hacSelfDeadline')).includes('đến hết 03/01/2027')); assert((await text('#hacSelfSummary')).includes(`Cần giải trình\n${need}`)); await shot('20-lich-cong'); if (process.env.SHOT_DIR) { await page.locator('#hacSelfFilter').evaluate(e => e.scrollIntoView()); await page.screenshot({ path: `${process.env.SHOT_DIR}/23-bang.png` }); }
    { const x = await page.evaluate(() => { const b = document.querySelector('#hacSelfBoardBox'), t = b.querySelector('table'), td = getComputedStyle(b.querySelector('tbody td')), off = [...document.querySelectorAll('#hacSelfAttendanceBody tr')].find(r => r.innerText.includes('Ngày nghỉ')); window.scrollTo(0, b.getBoundingClientRect().top + scrollY + 200); const head = Math.round(b.querySelector('th').getBoundingClientRect().top); window.scrollTo(0, 0); return { gap: Math.round(b.clientWidth - t.getBoundingClientRect().width), line: td.borderBottomColor, right: td.borderRightWidth, off: getComputedStyle(off).backgroundColor, cal: document.querySelectorAll('#hacSelfCalendar button.hac-tone-off').length, rows: [...document.querySelectorAll('#hacSelfAttendanceBody tr')].filter(r => r.innerText.includes('Ngày nghỉ')).length, head }; }); assert(x.gap <= 1, `bảng giãn hết khung: ${x.gap}`); if (process.env.SHOW_GAP) console.log('PASS: gap', x.gap); assertEqual([x.line, x.right, x.off, x.head].join('|'), 'rgb(203, 213, 225)|1px|rgb(226, 232, 240)|0'); assertEqual(x.cal, x.rows); }
    { // màn hẹp không tràn trang kể cả lý do dài liền một mạch; ngày lễ, ngày không có ca tô như ngày nghỉ
      const r = await page.evaluate(() => { const keep = JSON.stringify(hacSelfRows), need = hacSelfRows.find(x => x.result === 'NEED'), blank = hacSelfRows.filter(x => x.blank && !/Ngày nghỉ/.test(x.statusText)); need.oldDraft = { reason: 'x'.repeat(150) }; blank[0].statusText = 'Nghỉ lễ'; blank[1].statusText = 'Không có ca'; drawHacSelfTable(); const tone = blank.slice(0, 3).map(hacDayTone).join(); window.__keepRows = keep; return tone; }); assertEqual(r, 'off,off,none');
      for (const width of [768, 900, 1024, 1200, 1280, 1500]) { await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(80); const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert(over <= 0, `màn ${width} tràn ${over}px`); }
      await page.evaluate(() => { hacSelfRows = JSON.parse(window.__keepRows); drawHacSelfTable(); }); await page.setViewportSize({ width: 1500, height: 1000 });
    }
    await page.click('#hacSelfFilter button:has-text("Cần giải trình")'); assertEqual(await count('#hacSelfAttendanceBody tr'), need); assertEqual(await count(cal), 31); await page.click('#hacSelfFilter button:has-text("Tất cả ngày")');
    await page.click(`${cal}[data-arg0="'2026-12-23'"]`); assert(!(await page.isVisible('#hacExplainModal'))); assertEqual(await page.evaluate(() => [document.activeElement.closest('tr')?.dataset.day, document.activeElement.dataset.arg1].join()), '2026-12-23,reason', 'bấm ngày đỏ thì đặt con trỏ vào ô lý do');
    await page.click('#hacSelfCalBox summary'); await page.waitForTimeout(100); assert(!(await page.isVisible('#hacSelfCalendar'))); assertEqual(await page.evaluate(() => localStorage.getItem('hacSelfCalOpen')), '0'); await page.click('#hacSelfCalBox summary'); await page.waitForTimeout(100);
    await page.click('[data-op=moveHacSelfMonth][data-arg0="-1"]'); await page.waitForFunction(() => document.querySelectorAll('#hacSelfAttendanceBody tr').length === 30); assertEqual(await page.inputValue('#hacSelfMonth'), '2026-11'); assert((await text('#hacSelfDeadline')).includes('đã hết hạn giải trình')); assertEqual(await count('#hacSelfAttendanceBody tr.bg-red-100'), 0); await shot('21-thang-truoc');
    await page.click('[data-op=moveHacSelfMonth][data-arg0="1"]'); await page.waitForFunction(() => document.querySelectorAll('#hacSelfAttendanceBody tr').length === 31); await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(200); assert((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'điện thoại không tràn'); await shot('22-dien-thoai'); await page.setViewportSize({ width: 1400, height: 900 });
  });
  await run.run('Gửi giải trình: Quên chấm công phải có giờ; loại khác ẩn ô giờ; Lưu thì chưa gửi, Gửi Duyệt mới gửi một lần', async () => {
    const at = (d) => `#hacSelfAttendanceBody tr[data-day="${d}"]`, type = (d) => `${at(d)} select`, why = (d) => `${at(d)} input[type=text]`, time = (d, k) => `${at(d)} input[data-arg1=${k}]`, status = (d) => page.locator(`${at(d)} td`).last().innerText();
    assertEqual(await page.inputValue(type('2026-12-23')), 'FORGOT'); assert(await page.isVisible(time('2026-12-23', 'timeOut')), 'có ô giờ về'); assertEqual(await page.inputValue(time('2026-12-23', 'timeIn')), '07:55');
    await page.selectOption(type('2026-12-23'), 'BUSINESS'); assertEqual(await page.locator(time('2026-12-23', 'timeOut')).count(), 0); await page.selectOption(type('2026-12-23'), 'FORGOT');
    // Thiếu giờ về: báo ngay tại dòng, chưa lưu, bấm gửi thì bị chặn (cú bấm ngay sau khi gõ vẫn ăn).
    await page.fill(why('2026-12-23'), 'Quên chấm lúc về <b>x</b>'); await page.evaluate(() => { window.__said = ''; window.__a = window.alert; window.alert = (m) => { window.__said = m; }; }); await page.click('#hacSelfSendBtn'); await page.waitForFunction(() => window.__said.includes('23/12/2026: Nhập đủ giờ đến và giờ về')); await page.evaluate(() => { window.alert = window.__a; }); assert((await status('2026-12-23')).includes('Nhập đủ giờ đến')); assertEqual(w.drafts.map.size, 0);
    await page.fill(time('2026-12-23', 'timeOut'), '17:40'); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('Đã điền, chưa gửi'), at('2026-12-23')); assertEqual(w.drafts.map.size, 1, 'gõ xong tự lưu, không cần rời ô');
    assertEqual((await text('#hacSelfSendBtn')).trim(), '📨 Gửi Duyệt'); assert(!(await page.isVisible('#hacExplainModal')), 'không hiện hộp thoại'); assertEqual(w.collections.attendanceRecords.filter(r => r.explain).length, 0, 'Lưu thì chưa đụng bản ghi công'); assert((await text('#hacSelfSendBar')).includes('Đã điền 1/3 ngày'), await text('#hacSelfSendBar')); assertEqual(await page.locator('#hacSelfCalendar .hac-day-draft').count(), 2, 'ô trên lịch và ô chú thích'); assert((await text('#hacSelfSummary')).includes('Cần giải trình\n2'));
    // Lọc rồi quay lại: phần đã gõ còn nguyên và được thoát HTML. Xoá trắng lý do thì bỏ bản đã lưu.
    await page.click('#hacSelfFilter button:has-text("Đã duyệt")'); await page.click('#hacSelfFilter button:has-text("Tất cả ngày")'); assertEqual(await page.inputValue(why('2026-12-23')), 'Quên chấm lúc về <b>x</b>'); assertEqual(await page.locator('#hacSelfAttendanceBody td b b').count(), 0, 'lý do được thoát HTML');
    await page.fill(why('2026-12-21'), 'Tắc đường'); await page.press(why('2026-12-21'), 'Tab'); await page.waitForFunction(() => document.querySelector('#hacSelfSendBar').innerText.includes('Đã điền 2/3')); await page.fill(why('2026-12-21'), ''); await page.press(why('2026-12-21'), 'Tab'); await page.waitForFunction(() => document.querySelector('#hacSelfSendBar').innerText.includes('Đã điền 1/3')); assertEqual(w.drafts.map.size, 1); assert((await status('2026-12-21')).includes('Chưa điền'));
    // Đổi tháng ngay sau khi gõ: phần đang gõ được lưu trước.
    await page.selectOption(type('2026-12-24'), 'BUSINESS'); await page.fill(why('2026-12-24'), 'Gặp nhà cung cấp'); await page.evaluate(() => moveHacSelfMonth(-1)); await page.waitForFunction(() => document.querySelectorAll('#hacSelfAttendanceBody tr').length === 30); assertEqual(w.drafts.map.size, 2); await page.evaluate(() => moveHacSelfMonth(1)); await page.waitForFunction(() => document.querySelectorAll('#hacSelfAttendanceBody tr').length === 31); assertEqual(await page.inputValue(why('2026-12-24')), 'Gặp nhà cung cấp');
    // Mất mạng lúc lưu: giữ chữ, báo rõ, có mạng lại thì tự lưu, không phải sửa chữ.
    await page.evaluate(() => { window.__f = window.fetch; window.fetch = (u, o) => (String(u).includes('explain-draft') ? Promise.reject(new TypeError('Failed to fetch')) : window.__f(u, o)); }); await page.fill(why('2026-12-24'), 'Gặp nhà cung cấp A'); await page.press(why('2026-12-24'), 'Tab'); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('Mất kết nối. Chưa lưu'), at('2026-12-24')); await page.evaluate(() => { window.fetch = window.__f; return flushHacInline(); }); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('Đã điền, chưa gửi'), at('2026-12-24')); assert([...w.drafts.map.values()].some(x => x.reason === 'Gặp nhà cung cấp A')); await page.fill(why('2026-12-24'), 'Gặp nhà cung cấp'); await page.press(why('2026-12-24'), 'Tab'); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('Đã điền, chưa gửi'), at('2026-12-24'));
    // Gõ xong bấm thẳng nút Bỏ: cú bấm vẫn ăn, phần vừa gõ không được lưu lại sau khi bỏ.
    await page.fill(why('2026-12-21'), 'Tắc đường'); await page.press(why('2026-12-21'), 'Tab'); await page.waitForSelector(`${at('2026-12-21')} [data-op=clearHacDraft]`); await page.fill(why('2026-12-21'), 'Tắc đường lâu'); { await page.evaluate((q) => { window.confirm = () => true; document.querySelector(q).scrollIntoView({ block: 'center' }); }, at('2026-12-21')); const b = await page.locator(`${at('2026-12-21')} [data-op=clearHacDraft]`).boundingBox(); await page.mouse.move(b.x + 10, b.y + 10); await page.mouse.down(); await page.waitForTimeout(150); await page.mouse.up(); } await page.waitForFunction((q) => document.querySelector(q)?.innerText.includes('Chưa điền'), at('2026-12-21')); await page.waitForTimeout(300); assertEqual(w.drafts.map.size, 2, 'đã bỏ, không lưu lại');
    // Ngày đã tự điền theo đơn nghỉ: bấm Sửa thì ô nhập mở ngay trong bảng, bấm Thôi thì về như cũ.
    assert((await status('2026-12-22')).includes('Tự động theo đơn')); await page.click(`${at('2026-12-22')} button:has-text("Sửa Giải Trình")`); assert(await page.isVisible(why('2026-12-22'))); await page.click(`${at('2026-12-22')} button:has-text("Thôi")`); assertEqual(await page.locator(why('2026-12-22')).count(), 0);
    if (process.env.SHOT_DIR) { await page.evaluate((q) => { document.querySelector(q).value = 'Quên chấm lúc về'; }, why('2026-12-23')); await page.setViewportSize({ width: 1500, height: 1000 }); await page.locator(at('2026-12-16')).evaluate(e => { e.scrollIntoView(); scrollBy(0, -40); }); await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOT_DIR}/2-giai-trinh.png` }); await page.setViewportSize({ width: 390, height: 844 }); await page.locator(at('2026-12-23')).evaluate(e => { e.scrollIntoView(); scrollBy(0, -60); }); await page.waitForTimeout(200); await page.screenshot({ path: `${process.env.SHOT_DIR}/24-dien-thoai-dien.png` }); await page.setViewportSize({ width: 1400, height: 900 }); }
    await page.click('#hacSelfFilter button:has-text("Đã điền, chưa gửi")'); assertEqual(await page.locator('#hacSelfAttendanceBody tr').count(), 2); await shot('23-da-dien'); await phone('dt-3-gui-ca-thang', 'hacSelfSendBar', 'button'); await page.click('#hacSelfFilter button:has-text("Tất cả ngày")');
    // Tải lại trang vẫn còn; bỏ rồi điền lại được.
    await login(NV, 'SELF'); await page.waitForSelector('#hacSelfSendBtn'); assert((await text('#hacSelfSendBar')).includes('Đã điền 2/3 ngày'));
    await page.evaluate(() => { window.__ask = ''; window.confirm = (m) => { window.__ask = m; return false; }; }); await page.click('#hacSelfSendBtn'); const ask = await page.evaluate(() => window.__ask); assert(/Gửi 2 ngày: 23\/12, 24\/12/.test(ask) && /CHƯA ĐIỀN 1 ngày: 21\/12/.test(ask), ask); assertEqual(w.collections.attendanceRecords.filter(r => r.explain).length, 0, 'bấm Huỷ thì không gửi');
    await page.evaluate(() => { window.confirm = () => true; window.__f = window.fetch; window.fetch = async (u, o) => { if (String(u).includes('explain-month')) { window.__locked = [...document.querySelectorAll('#hacSelfAttendanceBody .hac-inline input, #hacSelfAttendanceBody .hac-inline select')].every(x => x.disabled); } return window.__f(u, o); }; }); await page.click('#hacSelfSendBtn'); await page.waitForFunction(() => document.querySelector('#hacSelfAttendanceBody').innerText.includes('Chờ duyệt')); assert(await page.evaluate(() => { window.fetch = window.__f; return window.__locked; }), 'đang gửi thì ô nhập khoá, không gõ mất chữ');
    assertEqual(w.collections.attendanceRecords.filter(r => r.explain?.status === 'PENDING').length, 2); assertEqual(w.drafts.map.size, 0); assert((await text('#hacSelfSendBar')).includes('Đã điền 0/1 ngày')); assert(await page.isDisabled('#hacSelfSendBtn'), JSON.stringify(await page.evaluate(() => [hacMonthSending, [...hacInline].map(([k, s]) => [k, s.dirty, s.reason])])));
  });
  w.collections.attendanceRecords.forEach(r => { if (r.explain) r.explain.reason = r.explain.reason.replace(' <b>x</b>', ''); }); // cho ảnh demo gọn
  await run.run('Người duyệt theo Quy Trình Duyệt: thấy 2 giải trình, duyệt 1, từ chối 1 có lý do', async () => {
    w.appData.attendanceFlow = { steps: { EXPLAIN: { step1: true, step2: false } }, personRules: [{ id: 1, people: ['nva'], levels: [{ usernames: ['ql'] }] }] }; w.collections.attendanceRecords.forEach(r => { if (r.explain) r.explain.approval.step2 = false; }); // hai bước: test-attendance-flow.js
    state.myAttendanceApprover = true; await login(QL, 'APPROVE'); await pane('Giải Trình, Đi Muộn');
    assertEqual([await page.locator('#hacExplainMonths [data-group]').count(), await page.locator('#hacExplainMonths tbody tr').count(), await page.isVisible('#hacPlanPendingWrap')].join(), '1,0,false', 'một người, chưa mở bảng công'); assert((await text('#hacExplainMonths')).includes('2 ngày chờ bạn duyệt')); await shot('3a-danh-sach');
    const row = (d) => `#hacExplainMonths tr[data-day="${d}"]`, btn = (a) => `#hacExplainMonths [data-op=decideHacMonth][data-arg1=${a}]`, sum = '#hacExplainMonths [data-sum]', all = '#hacExplainMonths thead input[type=checkbox]';
    await page.click('#hacExplainMonths button:has-text("Mở Bảng Công")'); await page.waitForSelector(row('2026-12-31')); assertEqual([await page.locator('#hacExplainMonths tbody tr').count(), await page.locator('#hacExplainMonths tr[data-wait]').count(), await page.locator('#hacExplainMonths tbody input[type=checkbox]').count()].join(), '31,2,2', 'đủ ngày trong tháng, chỉ ngày chờ duyệt có ô tích'); assert(await page.isDisabled(btn('APPROVE')), 'chưa tích thì chưa duyệt được'); assertEqual(await page.$eval(row('2026-12-24'), x => `${[4, 5, 6, 7].map(i => x.cells[i].innerText.trim()).join('|')}|${x.cells[10].innerText.split('\n')[0].trim()}`), '17 phút|1 giờ 20 phút|⏰ Đi muộn, về sớm|Công tác ngoài|Gặp nhà cung cấp');
    await phone('dt-2-duyet', 'hacExplainMonths', 'button');
    { const size = page.viewportSize(); for (const width of [768, 1024, 1280, 1500]) { await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(80); const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert(over <= 0, `màn duyệt rộng ${width} tràn ${over}px`); } await page.setViewportSize({ width: 768, height: 900 }); await page.evaluate(() => { document.querySelector('#hacExplainMonths .hac-grid').scrollLeft = 200; }); const box = `${row('2026-12-24')} input[type=checkbox]`; await page.evaluate((q) => document.querySelector(q).click(), box); assertEqual(await page.evaluate(() => document.querySelector('#hacExplainMonths .hac-grid').scrollLeft), 200, 'tích một ngày thì bảng đứng yên'); assertEqual(await page.evaluate(() => { const g = document.querySelector('#hacExplainMonths .hac-grid'), c = g.querySelector('tbody tr[data-wait] td'); return [Math.round(c.getBoundingClientRect().left - g.getBoundingClientRect().left) <= 1, getComputedStyle(c).backgroundColor !== 'rgba(0, 0, 0, 0)'].join(); }), 'true,true', 'cột Ngày đứng yên, không trong suốt'); await page.evaluate((q) => document.querySelector(q).click(), box); await page.setViewportSize(size); }
    // Chọn tất cả: hiện xác nhận từng dòng; bỏ lại từng dòng được.
    await page.click(all); assertEqual(await page.locator('#hacExplainMonths tbody >> text=✅ Xác nhận').count(), 2); assert((await text(sum)).includes('Đã chọn 2/2 ngày: 23/12, 24/12'), await text(sum)); assertEqual((await text(btn('APPROVE'))).trim(), '✅ Phê Duyệt (2)'); if (process.env.SHOT_DIR) { await page.locator(row('2026-12-14')).evaluate(e => { e.scrollIntoView(); scrollBy(0, -40); }); await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOT_DIR}/3-duyet.png` }); }
    await page.click(`${row('2026-12-24')} input[type=checkbox]`); assertEqual((await text(btn('APPROVE'))).trim(), '✅ Phê Duyệt (1)'); assert(!(await page.isChecked(all)));
    // Duyệt ngày 23 kèm ý kiến, ngày 24 từ chối có lý do; bỏ trống lý do thì hỏi, bấm Huỷ thì chưa làm gì.
    await page.fill(`${row('2026-12-23')} input[type=text]`, 'Lần sau nhớ <b>chấm</b>'); await page.click(btn('APPROVE')); await page.waitForFunction(() => document.querySelector('#hacExplainMonths').innerText.includes('1 ngày chờ bạn duyệt')); await page.waitForSelector(row('2026-12-31')); assertEqual(await page.locator('#hacExplainMonths tr[data-wait]').count(), 1); assert((await page.locator(row('2026-12-23')).innerText()).includes('Đã duyệt')); assert((await page.locator(row('2026-12-23')).innerText()).includes('Lần sau nhớ <b>chấm</b>'), 'ý kiến hiện lại, thoát HTML');
    await page.click(`${row('2026-12-24')} input[type=checkbox]`); await page.evaluate(() => { window.__p = window.prompt; window.prompt = (m) => { window.__asked = m; return null; }; }); await page.click(btn('REJECT')); assert((await page.evaluate(() => window.__asked)).includes('24/12')); assertEqual(w.collections.attendanceRecords.filter(r => r.explain?.status === 'PENDING').length, 1); await page.evaluate(() => { window.prompt = window.__p; });
    await page.fill(`${row('2026-12-24')} input[type=text]`, 'Chưa có xác nhận'); await page.click(btn('REJECT')); await page.waitForFunction(() => !document.querySelector('#hacExplainMonths [data-group]'));
    const rec = (d) => w.collections.attendanceRecords.find(r => r.employeeCode === 'BL0101' && r.workDate === d).explain;
    assertEqual(rec('2026-12-23').status, 'APPROVED'); assertEqual(rec('2026-12-24').rejectReason, 'Chưa có xác nhận'); assertEqual(await page.locator('#hacExplainMonths tbody tr').count(), 0);
  });
  await run.run('Nhân viên thấy kết quả: ngày được duyệt thành Đủ công, ngày bị từ chối gửi lại được', async () => {
    await login(NV, 'SELF'); await page.waitForSelector('#hacSelfAttendanceBody tr');
    const row = (d) => page.locator('#hacSelfAttendanceBody tr', { hasText: d }).innerText();
    const a = await row('23/12/2026'); assert(a.includes('17:40') && a.includes('Đủ công') && a.includes('Đã duyệt'), a);
    const b = await row('24/12/2026'); assert(b.includes('Chưa có xác nhận') && b.includes('Chưa điền'), b); assertEqual(await page.locator('#hacSelfAttendanceBody tr[data-day="2026-12-24"] input[type=text]').count(), 1, 'gửi lại được ngay trong bảng'); assert(a.includes('Lê Quản Lý: Lần sau nhớ <b>chấm</b>'), a);
  });
  await run.run('Toàn công ty: tổng hợp, lọc đơn vị/tình trạng/tên, mở form Sửa đúng bản ghi', async () => {
    await login(HR, 'MANAGE'); await pane('Bảng Công'); await page.fill('#hacMgrFrom', '2026-12-14'); await page.dispatchEvent('#hacMgrFrom', 'change'); await page.waitForTimeout(400);
    assert(await page.locator('#hacMgrAttendanceBody tr').count() > 20); await shot('4-toan-cong-ty');
    await page.selectOption('#hacMgrDept', 'Siêu thị Sài Đồng'); await page.waitForTimeout(300);
    const t = await text('#hacMgrAttendanceBody'); assert(t.includes('Phạm Thị S') && !t.includes('Trần Thị B')); assert(t.includes('Vắng, chưa có đơn'));
    await page.selectOption('#hacMgrDept', ''); await page.fill('#hacMgrFilterEmployeeCode', 'tran thi'); await page.click('#hacViewManage button:has-text("🔍 Xem")'); await page.waitForTimeout(300);
    assertEqual(await page.locator('#hacMgrAttendanceBody tr', { hasText: 'BL0102' }).count(), await page.locator('#hacMgrAttendanceBody tr').count());
    await page.locator('#hacMgrAttendanceBody [data-op="openHacEditAttendanceModal"]').first().click(); await page.waitForTimeout(200);
    assert(await page.evaluate(() => [...document.querySelectorAll('[id*="EditAttendance"]')].some(e => e.offsetParent && e.innerText.length > 20)), 'form sửa công mở ra');
  });
  // Ngày vắng: chọn được loại nghỉ như ở đơn nghỉ phép; gửi thì nộp thành đơn nghỉ thật, không tạo giải trình.
  const leaveReason = async () => {
    await page.evaluate(() => document.getElementById('hacEditAttendanceModal').classList.add('hidden'));
    const row = page.locator('#hacSelfAttendanceBody tr', { has: page.locator('option[value="LEAVE:ANNUAL"]') }).first(), day = await row.getAttribute('data-day'), at = `#hacSelfAttendanceBody tr[data-day="${day}"]`;
    const list = await page.$$eval(`${at} option`, l => l.map(o => o.textContent)); for (const x of ['-- Chọn lý do --', 'Phép năm', 'Nghỉ bù', 'Nghỉ không lương', 'Bản thân ốm', 'Quên chấm công', 'Công tác ngoài', 'Lý do khác']) assert(list.includes(x), `${x} ← ${list}`);
    await page.fill(`${at} input[type=text]`, 'Việc gia đình'); await page.press(`${at} input[type=text]`, 'Tab'); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('Vui lòng chọn lý do'), at); assertEqual(w.drafts.map.size, 0);
    await page.selectOption(`${at} select`, 'LEAVE:UNPAID'); await page.waitForFunction((q) => document.querySelector(q).innerText.includes('Đã điền, chưa gửi'), at); assertEqual([...w.drafts.map.values()].map(x => `${x.type},${x.leaveTypeId},${x.reason}`).join(), 'LEAVE,UNPAID,Việc gia đình'); if (process.env.SHOT_DIR) { await page.setViewportSize({ width: 1500, height: 1000 }); await page.locator(at).evaluate(e => { e.scrollIntoView({ block: 'center' }); }); await page.waitForTimeout(150); await page.screenshot({ path: `${process.env.SHOT_DIR}/2b-ly-do-nghi.png` }); }
    await login(ST, 'SELF'); await page.waitForSelector(`${at} select`); assertEqual(await page.inputValue(`${at} select`), 'LEAVE:UNPAID', 'tải lại vẫn đúng loại');
    // Cửa sổ khác vừa đổi ngày này sang loại khác: bấm gửi ở đây phải theo bản mới, không nộp đơn nghỉ đã bỏ.
    const [dk, dv] = [...w.drafts.map][0]; w.drafts.map.set(dk, { ...dv, leaveTypeId: 'ANNUAL' }); await page.evaluate(() => { window.confirm = (m) => { window.__ask = m; return false; }; }); await page.click('#hacSelfSendBtn'); await page.waitForFunction(() => /Xin nghỉ 1 lần[^]*Phép năm/.test(window.__ask || '')); w.drafts.map.set(dk, dv); await page.evaluate(() => loadHacSelfBoard());
    await page.evaluate(() => { window.confirm = () => true; window.__sent = []; window.__c = callCreateAction; callCreateAction = async (k, x) => { window.__sent.push([k, x]); return { item: { id: 1, ...x, waitingHr: true } }; }; }); const before = w.collections.attendanceRecords.filter(r => r.explain).length;
    await page.click('#hacSelfSendBtn'); await page.waitForFunction(() => window.__sent.length === 1 && !document.querySelector('#hacSelfSendBtn')?.textContent.includes('Đang gửi')); await page.waitForTimeout(300); assertEqual(JSON.stringify(await page.evaluate(() => { callCreateAction = window.__c; return window.__sent[0]; })), JSON.stringify(['leaveRequests', { typeId: 'UNPAID', leaveType: 'UNPAID', unit: 'DAY', fromDate: day, toDate: day, reason: 'Việc gia đình', fromExplain: true }])); assertEqual([w.drafts.map.size, w.collections.attendanceRecords.filter(r => r.explain).length].join(), `0,${before}`, 'không gửi thành giải trình');
  };
  await run.run('Nhân viên siêu thị: ngày có phân ca mà không chấm thì báo vắng, không thấy các mục quản lý', async () => {
    await login(ST, 'SELF'); await page.waitForSelector('#hacSelfAttendanceBody tr');
    assert((await text('#hacSelfAttendanceBody')).includes('Vắng, chưa có đơn')); await leaveReason(); assert(!(await page.isVisible('#btnHacViewManage')));
  });
  await run.run('Địa Điểm HO: hiện mã đã khai, chặn mã trùng siêu thị', async () => {
    await login(ADMIN);
    const r = await page.evaluate(async () => {
      renderHoLocationList(); const before = document.getElementById('hoLocationList').innerText;
      document.getElementById('txtHoLocationName').value = 'Kho'; document.getElementById('txtHoLocationCode').value = '268'; await saveHoLocation({ preventDefault() {} });
      return { before, alerts: window.__alerts.join('|'), codes: DB.hoLocationCodes };
    });
    if (process.env.SHOT_DIR) {
      await page.evaluate(async () => { closeHacEditAttendanceModal(); ['txtHoLocationName', 'txtHoLocationCode'].forEach(id => { document.getElementById(id).value = ''; }); await switchTab('system'); setAdminSubTab('CATALOG'); setPane('adminCatalog', 'ORG'); });
      await page.waitForTimeout(500);
      const box = page.locator('details:has(#hoLocationList)');
      if (await box.isVisible()) { await box.evaluate(e => { e.open = true; }); await box.scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await page.screenshot({ path: `${process.env.SHOT_DIR}/6-dia-diem-ho.png` }); } else console.log('ẢNH 6: chưa mở được', await page.evaluate(() => document.querySelector('#hoLocationList').closest('[id]').id));
    }
    assert((r.before + r.alerts).includes('268') && r.alerts.includes('Siêu thị Sài Đồng'), JSON.stringify(r)); assertEqual(r.codes?.Kho, undefined);
  });
  await run.run('Cấu hình: tắt, bật Nhắc giải trình mỗi sáng được lưu', async () => {
    await page.evaluate(() => closeHacEditAttendanceModal()); await login(ADMIN, 'CONFIG'); await pane('Giờ Hành Chính'); assert(await page.isChecked('#hacCfgExplainRemind'), 'mặc định bật'); await shot('8-nhac-giai-trinh'); await page.evaluate(() => { const prev = window.fetch; window.fetch = async (url, opt = {}) => { if (String(url) !== '/api/data/attendanceHoConfig' || opt.method !== 'POST') return prev(url, opt); window.__savedHo = JSON.parse(opt.body); return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }); }; }); await page.uncheck('#hacCfgExplainRemind'); await page.click('#hacViewManage form[data-op-submit="submitHacHoConfig"] button[type=submit]'); await page.waitForTimeout(400);
    const said = (await alerts()).join('|'), saved = await page.evaluate(() => window.__savedHo?.value || window.__savedHo); assert(said.includes('Đã lưu'), said || 'không báo gì'); assertEqual(saved.explainRemind, false); assertEqual(saved.explainDays, 3);
  });
  await run.run('Không có lỗi JavaScript nào trong suốt quá trình', async () => assertEqual(pageErrors.join('|'), ''));
  w.server.close(); await browser.close(); server.close();
  run.summary();
  process.exit(process.exitCode || 0);
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
