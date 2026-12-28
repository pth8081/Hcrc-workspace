// tests/test-roster-auto-ui.js — v33.32: quản lý siêu thị phân ca tự động, sửa nháp, kiểm tra, lưu & sử dụng; Nhân Sự khai ca theo siêu thị. Bấm THẬT, route THẬT. SHOT_DIR để lưu ảnh.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const RealDate = Date, NOW = new RealDate(2026, 11, 28, 10, 0).getTime(), offset = NOW - RealDate.now(), PORT = 8794, SHOT = process.env.SHOT_DIR;
(async () => {
  const world = require('./_rosterAutoWorld')(), { w, A, B, QL, HR, users, leave, code } = world, d = w.appData;
  const state = createMockState({ depts: ['Nhân Sự'], stores: d.stores, users, employeeProfiles: d.employeeProfiles, shiftTemplates: d.shiftTemplates }), server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state);
  page.setDefaultTimeout(6000); const errors = []; page.on('pageerror', e => errors.push(String(e.message || e)));
  page.on('dialog', x => x.accept().catch(() => {}));
  await page.setViewportSize({ width: 1560, height: 1000 }); await page.clock.setFixedTime(new RealDate(NOW));
  global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [RealDate.now() + offset])); } static now() { return RealDate.now() + offset; } };
  leave(code('Đỗ Minh Châu'), '2027-01-12', '2027-01-13'); leave(code('Lê Văn Hải'), '2027-01-21', '2027-01-21', 'COMP'); leave(code('Hồ Văn Sơn'), '2027-01-06', '2027-01-06', 'SICK', { pay: 'BHXH' }); leave(code('Mai Thị Lan'), '2027-01-19', '2027-01-19', 'ANNUAL', { unit: 'HALF' });
  const port = await w.startRoster(); let fail = false, cut = false, off = false; // fail: ghi xong mà mất phản hồi; cut: rồi mất mạng hẳn
  await page.exposeFunction('__roster', async (method, url, body) => { if (off) return null; const lose = fail && url.includes('/apply'); const r = await fetch(`http://127.0.0.1:${port}${url}`, { method, body, headers: body ? { 'Content-Type': 'application/json' } : {} }); if (lose) { fail = false; if (cut) off = true; return null; } return [r.status, await r.text()]; });
  await page.evaluate(() => { const prev = window.fetch; window.fetch = async (url, opt = {}) => { if (!String(url).startsWith('/api/shift-roster')) return prev(url, opt); const r = await window.__roster(opt.method || 'GET', String(url), opt.body); if (!r) throw new Error('mất mạng'); return new Response(r[1], { status: r[0], headers: { 'Content-Type': 'application/json' } }); }; });
  const runner = createRunner(), run = runner.run, shot = async (sel, n) => { if (!SHOT) return; await page.evaluate(() => document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren())); await page.evaluate(() => { const t = document.getElementById('hacAutoTable'); if (t) t.classList.remove('max-h-[70vh]'); }); await page.locator(sel).screenshot({ path: `${SHOT}/${n}.png` }); };
  const login = async (user, view) => { w.user = user; await page.evaluate(async ([u, v]) => { window.__resetCapture(); await proceedAfterAuth(u); await switchTab('hrAttendance'); setHrAttendanceView(v); }, [user, view]); await page.waitForTimeout(250); };
  const text = (s) => page.evaluate(q => document.querySelector(q).innerText, s), op = (n) => page.click(`#hacAutoBox [data-op="${n}"]`);
  const month = async () => { await page.fill('#hacRosterFrom', '2027-01-01'); await page.fill('#hacRosterTo', '2027-01-31'); };

  await login(QL, 'ROSTER');
  await run('Quản lý siêu thị thấy nút Tự Động Phân Ca; tiêu chí có đủ vị trí, gợi ý sẵn số người', async () => {
    await month(); await page.click('#btnHacAutoRoster'); await page.waitForSelector('#hacAutoRunBtn');
    const t = await text('#hacAutoBox'); for (const x of ['Bán hàng', 'Thu ngân', 'Nhân viên kho', 'Cửa hàng trưởng', 'Cần 248 lượt ca']) assert(t.includes(x), x);
    assertEqual(await page.inputValue('#hacAutoTarget'), '26'); assert(!(await page.isVisible('#hacRosterGrid')), 'ẩn bảng lịch');
    await page.selectOption('#hacAutoMode_3', 'FIXED'); await page.waitForSelector('#hacAutoShift_3'); await shot('#hacAutoBox', '1-tieu-chi');
  });
  await run('Đổi số người cần thì báo đủ, thiếu ngay', async () => {
    await page.fill('#hacAutoNeed_2_1_0', '3'); await page.locator('#hacAutoNeed_2_1_0').blur(); await page.waitForFunction(() => document.getElementById('hacAutoEnough_2').innerText.includes('chỉ có'));
    await page.fill('#hacAutoNeed_2_1_0', '1'); await page.locator('#hacAutoNeed_2_1_0').blur(); await page.waitForFunction(() => document.getElementById('hacAutoEnough_2').innerText.includes('✅'));
  });
  await run('Tạo bản nháp: đủ công, có ký hiệu OFF, P, B, Ô, ½ và phần chú thích', async () => {
    await op('runHacAuto'); await page.waitForSelector('#hacAutoTable', { timeout: 30000 });
    const t = await text('#hacAutoBox'); assert(/17\/17 người/.test(t), t.slice(0, 600)); for (const x of ['OFF', 'Nghỉ tuần theo lịch', 'Nghỉ phép năm', 'Nghỉ bù', 'Nghỉ ốm', 'Thai sản', 'Nghỉ không lương']) assert(t.includes(x), x);
    const row = (n) => page.evaluate((name) => [...document.querySelectorAll('#hacAutoTable tr')].find(r => r.innerText.includes(name)).innerText, n);
    assert((await row('Đỗ Minh Châu')).match(/\bP\b/g).length >= 2, 'P'); assert((await row('Hồ Văn Sơn')).includes('Ô')); assert((await row('Mai Thị Lan')).includes('½')); await shot('#hacAutoBox', '2-ban-nhap');
    assertEqual(w.collections.shiftRoster.length, 0, 'chưa ghi lịch thật');
  });
  await run('Sửa một ô qua menu; làm liền quá 6 ngày thì Kiểm Tra báo lỗi kèm gợi ý, chặn Lưu & Sử Dụng', async () => {
    const days = await page.evaluate(() => { const p = hacAuto.w.byCode.get('BL3101'), g = hacAuto.w.grid[p]; return Array.from({ length: 31 }, (_, i) => hacAuto.w.from + i).filter(d => !g[d]).slice(0, 2).map(d => [p, d]); });
    for (const [p, i] of days) { await page.click(`#hacAutoTable [data-arg0="${p}"][data-arg1="${i}"]`); await page.waitForSelector('#hacAutoMenu'); await page.locator('#hacAutoMenu button').first().click(); await page.waitForSelector('#hacAutoMenu', { state: 'detached' }); }
    await op('checkHacAuto'); const t = await text('#hacAutoBox'); assert(t.includes('Nguyễn Văn An: làm liền') && t.includes('Gợi ý:'), t.slice(0, 900)); await shot('#hacAutoBox', '3-kiem-tra');
    await page.evaluate(() => { window.__al = ''; window.alert = (x) => { window.__al = x; }; }); await op('useHacAuto'); await page.waitForTimeout(150); assert((await page.evaluate(() => window.__al)).includes('lỗi phải sửa'), 'phải chặn'); assertEqual(w.collections.shiftRoster.length, 0);
  });
  await run('Áp dụng mọi gợi ý thì hết lỗi', async () => {
    if (await page.isVisible('#hacAutoBox [data-op="fixAllHacAuto"]')) await op('fixAllHacAuto'); else await page.locator('#hacAutoBox [data-op="fixHacAuto"]').first().click();
    assertEqual(await page.evaluate(() => hacAuto.issues.filter(i => i.level === 'E').length), 0);
  });
  await run('Lưu nháp, đóng, mở lại y nguyên', async () => {
    await op('saveHacAutoDraft'); await page.waitForFunction(() => document.getElementById('hacAutoProgress').innerText.includes('Đã lưu nháp')); const before = await page.evaluate(() => JSON.stringify(RosterCore.toRows(hacAuto.w)));
    await op('closeHacAuto'); await page.waitForSelector('#hacRosterGrid table'); await page.click('#btnHacAutoRoster'); await page.waitForSelector('#hacAutoBox [data-op="openHacAutoDraft"]'); await op('openHacAutoDraft'); await page.waitForSelector('#hacAutoTable');
    assertEqual(await page.evaluate(() => JSON.stringify(RosterCore.toRows(hacAuto.w))), before);
  });
  await run('Mất mạng lúc ghi thì bản nháp còn nguyên, bấm lại ghi xong; bảng lịch hiện ca mới, OFF, ký hiệu nghỉ và chú thích', async () => {
    fail = cut = true; await op('useHacAuto'); await page.waitForFunction(() => document.getElementById('hacAutoProgress')?.innerText.includes('Chưa tải lại được'));
    assertEqual(w.collections.shiftRoster.length > 100, true, 'máy chủ đã ghi một phần'); assert(!(await page.isVisible('#hacAutoBox [data-op="useHacAuto"]')), 'chưa tải lại thì chưa cho sửa');
    off = cut = false; await op('openHacAutoDraft'); await page.waitForSelector('#hacAutoBox [data-op="useHacAuto"]');
    // Sửa đúng một ô đã được ghi ở lượt lỗi: phải được tôn trọng.
    const first = await page.evaluate(() => { const { w: x } = hacAuto; for (let p = 0; p < x.people.length; p++) for (let d = x.from; d < x.to; d++) if (!x.lock[p][d] && x.grid[p][d] && x.orig[p][d] === x.grid[p][d]) return [p, d, x.people[p].code, x.all[d]]; });
    await page.click(`#hacAutoTable [data-arg0="${first[0]}"][data-arg1="${first[1]}"]`); await page.locator('#hacAutoMenu button').last().click(); await op('useHacAuto'); await page.waitForFunction(() => document.getElementById('hacRosterImportStatus').innerText.includes('Đã dùng lịch mới'), null, { timeout: 15000 }); await page.waitForSelector('#hacRosterGrid table');
    assert(!w.collections.shiftRoster.some(r => r.employeeCode === first[2] && r.workDate === first[3] && r.status !== 'CANCELLED'), 'ô vừa cho nghỉ phải là nghỉ');
    assert(w.collections.shiftRoster.length > 400, String(w.collections.shiftRoster.length)); assertEqual(w.bells.length, 1); const t = await text('#hacRosterGrid'); for (const x of ['OFF', 'P', 'Ô', 'Chú thích ký hiệu']) assert(t.includes(x), x); await shot('#hacRosterManageWrap', '4-lich-dang-dung');
  });
  await run('Đang mở bản nháp: nút Tự Động Phân Ca ẩn đi, làm mới màn hình không mất nháp', async () => {
    await page.click('#btnHacAutoRoster'); await page.waitForSelector('#hacAutoRunBtn'); await op('runHacAuto'); await page.waitForSelector('#hacAutoTable', { timeout: 30000 }); assert(!(await page.isVisible('#btnHacAutoRoster')), 'ẩn nút');
    await page.evaluate(() => { openHacAutoRoster(); renderHacRosterView(); }); await page.waitForTimeout(200); assert(await page.isVisible('#hacAutoTable'), 'nháp còn'); await op('closeHacAuto'); await page.waitForSelector('#hacRosterGrid table'); assert(await page.isVisible('#btnHacAutoRoster'));
  });
  await run('Có nhân viên mới sau lúc lưu nháp: mở lại báo rõ, dùng được ngay, không bị kẹt', async () => {
    await page.click('#btnHacAutoRoster'); await page.waitForSelector('#hacAutoRunBtn'); await op('runHacAuto'); await page.waitForSelector('#hacAutoTable', { timeout: 30000 }); await op('saveHacAutoDraft'); await page.waitForFunction(() => document.getElementById('hacAutoProgress').innerText.includes('Đã lưu nháp')); await op('closeHacAuto');
    d.users.push({ username: 'moi1', name: 'Người Mới', dept: A, posType: 'STORE', jobTitle: 'Bán hàng', perms: {}, active: true }); d.employeeProfiles.push({ id: 99, employeeCode: 'MOI1', username: 'moi1', status: 'ACTIVE', fullName: 'Người Mới' });
    await page.click('#btnHacAutoRoster'); await page.waitForSelector('#hacAutoBox [data-op="openHacAutoDraft"]'); await op('openHacAutoDraft'); await page.waitForFunction(() => document.getElementById('hacAutoProgress')?.innerText.includes('1 nhân viên mới'));
    await op('useHacAuto'); await page.waitForFunction(() => document.getElementById('hacRosterImportStatus').innerText.includes('Đã dùng lịch mới'), null, { timeout: 15000 });
  });
  await run('Quản lý siêu thị không thấy phần khai Mẫu Ca', async () => { assert(!(await page.isVisible('[data-op="openHacShiftTemplateModal"]')), 'ẩn'); });
  await run('Nhân Sự khai ca riêng cho siêu thị: tìm và chọn siêu thị, báo rõ siêu thị còn ca nào, bảng ghi phạm vi', async () => {
    await login(HR, 'CONFIG'); await page.evaluate(() => { setPane('hrManage', 'SHIFT'); renderHacShiftTemplateTable(); openHacShiftTemplateModal(); });
    for (const [i, v] of Object.entries({ hacStShiftCode: 'SD1', hacStShiftName: 'Ca sáng sớm', hacStStartTime: '05:30', hacStEndTime: '13:30', hacStStandardHours: '8' })) await page.fill(`#${i}`, v);
    await page.check('#hacStScopeSome'); await page.fill('#hacStStores [data-pms-search]', 'sài đ'); await page.locator('#hacStStores [data-pms-dropdown] [data-op="gmsAdd"]').first().click();
    assert((await text('#hacStScopeNote')).includes(`${B} có ca SD1`), await text('#hacStScopeNote')); await page.evaluate(() => document.querySelector('#hacStStores [data-pms-dropdown]').classList.add('hidden')); await shot('#hacShiftTemplateModal > div', '5-mau-ca');
    await page.click('#hacShiftTemplateForm button[type=submit]'); await page.waitForFunction(() => DB.shiftTemplates.length === 3); assertEqual(JSON.stringify(await page.evaluate(() => DB.shiftTemplates[2].stores)), JSON.stringify([B]));
    const t = await page.evaluate(() => document.getElementById('hacShiftTemplateBody').textContent); assert(t.includes('Trừ 1 siêu thị có ca riêng') && t.includes('1 siêu thị'), t);
  });
  await run('Phân ca tay: danh sách ca đổi theo siêu thị', async () => {
    const list = (s) => page.evaluate((x) => { openHacRosterModal(); document.getElementById('hacRosterStoreCode').value = x; onHacRosterStoreChange(); const r = [...document.getElementById('hacRosterShiftTemplateId').options].map(o => o.text.split(' ')[0]).join(); closeHacRosterModal(); return r; }, s);
    assertEqual(await list(A), 'S,C'); assertEqual(await list(B), 'SD1');
  });
  await run('Không có lỗi trang', async () => assertEqual(errors.join('; '), ''));
  runner.summary(); await browser.close(); server.close(); w.api.close(); process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
