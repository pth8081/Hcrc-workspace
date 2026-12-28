// server/tests/test-event-invite-ui.js — v33.31: ô Người Tham Gia ở form Đặt Phòng Họp và Đăng Ký Xe.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8793, SHOT = process.env.SHOT_DIR;
const U = (username, name, dept, perms = {}, x = {}) => ({ username, name, dept, role: 'STAFF', phone: '0900000001', email: `${username}@x.vn`, jobTitle: 'Nhân viên', perms, active: true, ...x });
const ME = U('BL1001', 'Nguyễn Văn An', 'Phòng Kinh Doanh', { meetingBook: true, carCreate: true });
const users = [ME, U('BL1002', 'Phạm Thị Bình', 'Phòng Kỹ Thuật'), U('BL1003', 'Đỗ Minh Châu', 'Phòng Nhân Sự'), U('BL1004', 'Hoàng Thu Dung', 'Phòng Kỹ Thuật'), U('BL1005', 'Đã Nghỉ', 'Phòng Kỹ Thuật', {}, { active: false })];
const eq = (a, b, m) => assertEqual(JSON.stringify(a), JSON.stringify(b), m);
(async () => {
  const state = createMockState({ depts: ['Phòng Kinh Doanh', 'Phòng Kỹ Thuật', 'Phòng Nhân Sự'], users, meetings: [], carRegs: [], meetingRooms: [{ id: 1, name: 'Phòng Họp Lớn A', short: 'A' }] });
  const server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state), runner = createRunner(), run = runner.run, errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(String(e.message || e))); page.on('dialog', d => d.accept().catch(() => {}));
  const pick = async (box, text) => { await page.fill(`${box} [data-pms-search]`, text); await page.locator(`${box} [data-pms-dropdown] [data-op="pmsAdd"]`).first().click(); };
  const shot = async (sel, name) => { if (SHOT) await page.locator(sel).screenshot({ path: `${SHOT}/${name}.png` }); };
  await page.evaluate(async (u) => { window.alert = (t) => { window.__alert = t; }; window.__resetCapture(); await proceedAfterAuth(u); await switchTab('meeting'); }, ME);
  await page.evaluate(() => { window.__sent = []; const o = callCreateAction; callCreateAction = async (k, p) => { window.__sent.push([k, p]); return { item: { ...p, id: window.__sent.length, creator: currentUser.username, creatorName: currentUser.name } }; }; });

  await run('Phòng họp: gõ mã, tên hoặc phòng để tìm; không hiện chính mình và người đã nghỉ; số người tự điền', async () => {
    await page.locator('[data-form-tabs="meeting"] button', { hasText: 'Tạo Mới' }).click();
    const list = (q) => page.evaluate((x) => { pmsFilter('meetingParticipants', x); return [...document.querySelectorAll('#meetingParticipants [data-op="pmsAdd"]')].map(e => e.dataset.arg1); }, q);
    eq([await list('BL1003'), await list('ky thuat'), await list('nguyen van an'), await list('da nghi')], [['BL1003'], ['BL1002', 'BL1004'], [], []], 'tìm');
    await pick('#meetingParticipants', 'bình'); await pick('#meetingParticipants', 'BL1003');
    eq(await page.inputValue('#meetingAttendees'), '3', 'số người');
    await page.fill('#meetingAttendees', '10'); await pick('#meetingParticipants', 'dung');
    eq(await page.inputValue('#meetingAttendees'), '10', 'đã tự sửa thì không ghi đè');
  });
  await run('Phòng họp: ô Người Tham Gia đứng ngay trước Nội Dung', async () => {
    const top = await page.evaluate(() => ['meetingEquipment', 'meetingParticipants', 'meetingAgenda'].map(i => Math.round(document.getElementById(i).getBoundingClientRect().top)));
    assert(top[0] < top[1] && top[1] < top[2], top.join());
  });
  await run('Phòng họp: gửi kèm danh sách, danh sách hiện tên người tham gia, form về trống', async () => {
    await page.selectOption('#meetingRoom', 'Phòng Họp Lớn A'); await page.fill('#meetingTitle', 'Giao ban tuần'); await page.fill('#meetingStartTime', '2027-01-05T14:00'); await page.fill('#meetingEndTime', '2027-01-05T15:00'); await page.fill('#meetingAgenda', 'Kế hoạch tuần');
    await page.evaluate(() => document.querySelector('#meetingParticipants [data-pms-dropdown]').classList.add('hidden')); await shot('#meetingForm', 'hop-form');
    await page.click('#meetingSubmitBtn'); await page.waitForFunction(() => window.__sent.length === 1);
    eq((await page.evaluate(() => window.__sent[0][1])).participants, ['BL1002', 'BL1003', 'BL1004'], 'payload');
    await page.waitForFunction(() => document.getElementById('meetingsTableBody')?.innerText.includes('Tham gia') || document.body.innerText.includes('Tham gia: Phạm Thị Bình'));
    eq(await page.evaluate(() => readEventPeople('meetingParticipants')), [], 'trống');
  });
  await run('Phòng họp: sửa lịch thì hiện lại đúng người đã chọn', async () => {
    await page.evaluate(() => editMeeting(DB.meetings[0].id));
    eq(await page.evaluate(() => readEventPeople('meetingParticipants')), ['BL1002', 'BL1003', 'BL1004'], 'người'); await page.evaluate(() => closeMeetingForm());
  });
  await run('Người được mời ở phòng khác thấy lịch trong danh sách, người ngoài thì không', async () => {
    const see = (u) => page.evaluate((x) => { const me = currentUser; currentUser = DB.users.find(z => z.username === x); renderMeetings(); const t = document.getElementById('meetingSection').innerText.includes('Giao ban tuần'); currentUser = me; renderMeetings(); return t; }, u);
    eq([await see('BL1002'), await see('BL1005')], [true, false], 'thấy');
  });
  await run('Biểu Mẫu đặt Người Tham Gia là bắt buộc thì để trống không gửi được', async () => {
    eq(await page.evaluate(() => { window.__alert = ''; const el = document.getElementById('meetingParticipants'); renderEventPeople('meetingParticipants', []); el.required = true; const r = eventPeopleMissing('meetingParticipants'); el.required = false; return [r, window.__alert.includes('Người Tham Gia')]; }), [true, true], 'chặn');
  });
  await run('Đăng ký xe: chọn người tham gia, số lượng tự điền, gửi kèm danh sách', async () => {
    await page.evaluate(async () => { await switchTab('car'); }); await page.locator('[data-form-tabs="car"] button', { hasText: 'Tạo Mới' }).click();
    await pick('#carParticipants', 'châu'); await pick('#carParticipants', 'BL1004');
    eq(await page.inputValue('#carPassengerCount'), '3', 'số lượng');
    const top = await page.evaluate(() => ['carRoutePointsWrap', 'carParticipants', 'carReason'].map(i => Math.round(document.getElementById(i).getBoundingClientRect().top)));
    assert(top[0] < top[1] && top[1] < top[2], top.join());
    await page.fill('#carPassengers', '3 người'); await page.fill('#carKm', '120'); await page.fill('#carStartTime', '2027-01-05T08:00'); await page.fill('#carEndTime', '2027-01-05T17:00'); await page.fill('#carReason', 'Đi khảo sát');
    const pts = page.locator('#carRoutePointsWrap input'); await pts.nth(0).fill('Hà Nội'); await pts.nth(1).fill('Hải Phòng');
    await page.evaluate(() => { document.querySelector('#carParticipants [data-pms-dropdown]').classList.add('hidden'); for (const i of ['carType', 'carPurpose']) { const s = document.getElementById(i); if (!s.value && s.options.length) s.selectedIndex = s.options.length - 1; if (!s.value) { s.innerHTML = '<option value="x">Xe 7 chỗ</option>'; } } }); await shot('#carForm', 'xe-form');
    await page.click('#carForm button[type=submit]'); await page.waitForFunction(() => window.__sent.length === 2);
    const [k, p] = await page.evaluate(() => window.__sent[1]); eq([k, p.participants, p.passengerCount], ['carRegs', ['BL1003', 'BL1004'], 3], 'payload');
  });
  await run('Bấm thông báo ở chuông thì mở đúng phân hệ', async () => {
    await page.evaluate(() => onClickNotifItem(1, '/meeting')); assert(await page.isVisible('#meetingRegisterTabContent'), 'mở phòng họp');
  });
  await run('Không có lỗi trang', async () => eq(errors, [], 'lỗi'));
  runner.summary(); await browser.close(); server.close(); process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
