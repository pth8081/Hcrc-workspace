// tests/test-uniform-reopen-allocate-ui.js — v33.66: mở lại kỳ đăng ký đồng phục, phân bổ khi kỳ đang mở, phân bổ tiếp cho siêu thị còn thiếu. Bấm THẬT. SHOT_DIR để lưu ảnh.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 9933, A = 'Siêu thị Mẫu 1', B = 'Siêu thị Mẫu 2', C = 'Siêu thị Mẫu 3', u = (username, name, dept, perms, posType = 'STORE') => ({ username, name, dept, perms, posType, active: true });
const HC = u('hc', 'Nguyễn Hành Chính', 'Hành Chính', { uniformManage: true }, 'HO'), GA = u('ga', 'Giám đốc Mẫu 1', A, { uniformStoreManage: true }), GB = u('gb', 'Giám đốc Mẫu 2', B, { uniformStoreManage: true }), GC = u('gc', 'Giám đốc Mẫu 3', C, { uniformStoreManage: true });
const at = '08:00:00 20/12/2026', AO = { name: 'Áo đồng phục nam', size: 'L' }, reg = (id, dept, qty, given, status) => ({ id, periodId: 1, periodName: 'Cấp phát đồng phục 2027', dept, items: [{ ...AO, qty }], adjustedItems: [{ ...AO, qty: given }], status, creator: 'x', creatorName: 'Giám đốc ' + dept.slice(-1), createdAt: at });
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const state = createMockState({
  depts: ['Hành Chính'], stores: [A, B, C], users: [HC, GA, GB, GC], uniformCatalog: [{ id: 1, name: AO.name, sizes: ['L', 'M'] }], uniformStockIns: [{ id: 1, ...AO, qty: 100, createdAt: at, creatorName: 'HC' }],
  uniformRegPeriods: [{ id: 1, name: 'Cấp phát đồng phục 2027', catalogItems: [AO], regStatus: 'CLOSED', regDeadline: '', createdAt: at, allocatedAt: at }], uniformRegistrations: [reg(11, A, 50, 30, 'ALLOCATED')]
});
(async () => {
  const server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state); require('./testHarness').withAutoPane(page); const errors = []; page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(6000); await page.setViewportSize({ width: 1440, height: 900 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const run = createRunner(), shot = async (n, y = 0) => { if (process.env.SHOT_DIR) { await page.evaluate(() => { document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren()); }); await page.evaluate(t => scrollTo({ top: t, behavior: 'instant' }), y); await page.waitForTimeout(250); await page.screenshot({ path: `${process.env.SHOT_DIR}/${n}.png` }); } };
  const login = (x, pane) => page.evaluate(async ([y, p]) => { window.__resetCapture(); try { localStorage.clear(); } catch { /* không sao */ } activeUniformSubTab = null; delete _loadedDataGroups.uniform; _settledDataGroups.delete('uniform'); await proceedAfterAuth(y); await switchTab('uniform'); setUniformSubTab('REGISTRATION'); setPane('uniform', p); }, [x, pane]);
  const text = (s) => page.evaluate(q => document.querySelector(q).innerText, s), regs = () => state.uniformRegistrations;
  const modal = async (label) => { assertEqual((await text('#genericConfirmOkBtn')).trim(), label); await page.click('#genericConfirmOkBtn'); await page.waitForTimeout(150); };

  await run.run('Kỳ đã đóng: có nút Mở Lại Kỳ, báo rõ ai đã phân bổ, ai chưa đăng ký; mở xong kỳ nhận đăng ký tiếp', async () => {
    await login(HC, 'PERIOD'); const t = await text('#uniformRegPeriodsListWrap'); assert(t.includes('Đã đóng') && t.includes('1 đã phân bổ') && t.includes('1 còn thiếu hàng'), t); await shot('1-ky-da-dong');
    await page.click('[data-op=reopenUniformRegPeriodAction]'); await page.waitForSelector('#uniformReopenDeadline'); assertEqual(await page.inputValue('#uniformReopenDeadline'), day(7)); await shot('2-mo-lai-ky'); await modal('Mở Lại Kỳ');
    assertEqual([state.uniformRegPeriods[0].regStatus, state.uniformRegPeriods[0].regDeadline].join(), `OPEN,${day(7)}`); assert((await text('#uniformRegPeriodsListWrap')).includes('Đang mở')); assertEqual(regs()[0].status, 'ALLOCATED', 'siêu thị đã phân bổ giữ nguyên');
  });
  await run.run('Sửa kỳ đang mở: đổi tên thì phiếu đổi theo, thêm mặt hàng được, bỏ mặt hàng đã có người đăng ký thì chặn', async () => {
    await page.click('[data-op=editUniformRegPeriodAction]'); assertEqual(await page.inputValue('#uniformRegPeriodName'), 'Cấp phát đồng phục 2027'); await page.fill('#uniformRegPeriodName', 'Cấp phát 2027'); const pick = (s) => page.click(`#uniformRegPeriodCatalogPicker input[data-arg0="${AO.name}|||${s}"]`); await pick('M'); await pick('L'); await page.click('#btnUniformRegPeriodSubmit'); await page.waitForTimeout(150);
    assert((await page.evaluate(() => window.__alerts.join())).includes('đã đăng ký')); assertEqual(state.uniformRegPeriods[0].catalogItems.length, 1); await pick('L'); await page.click('#btnUniformRegPeriodSubmit'); await page.waitForTimeout(150); assertEqual(state.uniformRegPeriods[0].catalogItems.length, 2); assertEqual(regs()[0].periodName, 'Cấp phát 2027');
  });
  await run.run('Kỳ đang mở: hai siêu thị đăng ký thêm, Hành Chính phân bổ một siêu thị, siêu thị kia để sau', async () => {
    for (const [g, q] of [[GB, 40], [GC, 20]]) { await login(g, 'REGISTER'); await page.selectOption('#uniformRegisterPeriodSelect', '1'); await page.fill(`#uniformRegisterFormBody input[data-arg0="${AO.name}|||L"]`, String(q)); await page.click('[data-op=submitUniformRegistration]'); await page.waitForTimeout(100); }
    await login(HC, 'PERIOD'); await page.click('[data-op=goUniformReconcile]'); { const o = await page.evaluate(() => document.querySelector('#uniformReconcilePeriodSelect').selectedOptions[0].textContent); assert(o.includes('đang mở, 2 chờ phân bổ, 1 còn thiếu'), o); } const t = await text('#uniformReconcileBody'); assert(/Đã phân bổ, còn thiếu \(1\)\s*Siêu thị Mẫu 1/.test(t) && /Chờ phân bổ \(2\)/.test(t) && t.includes('Kỳ này đã phân bổ cho 1 siêu thị'), t);
    await page.click(`#uniformReconcileBody input[data-arg0="${C}"][type=checkbox]`); assert((await text('#uniformReconcileBody')).includes('1/2 siêu thị')); { const q = page.locator(`#uniformReconcileBody input[data-arg0="${B}"][type=number]`).first(); await q.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('15'); assertEqual(await q.inputValue(), '15', 'gõ liền hai chữ số không mất chỗ'); await page.keyboard.press('Control+A'); await page.keyboard.type('40'); assertEqual(await q.inputValue(), '40'); } await shot('3-doi-soat-khi-ky-dang-mo'); await page.click('[data-op=confirmUniformReconcileAllocation]'); await page.waitForTimeout(150); await modal('Xác Nhận Cấp Phát');
    assertEqual(regs().map(r => `${r.dept.slice(-1)}:${r.status}`).join(), '1:ALLOCATED,2:ALLOCATED,3:SUBMITTED'); assertEqual(state.uniformRegPeriods[0].regStatus, 'OPEN', 'kỳ vẫn mở'); assert((await text('#uniformReconcileBody')).includes('Đã phân bổ đủ (1)'));
  });
  await run.run('Siêu thị sửa đăng ký trong lúc Hành Chính đang xem: không cấp theo số cũ; Làm Mới thì thấy số mới', async () => {
    const r = regs().find(x => x.dept === C); r.items = [{ ...AO, qty: 25 }]; r.adjustedItems = [{ ...AO, qty: 25 }]; await page.evaluate(() => { window.__alerts.length = 0; }); await page.click('[data-op=confirmUniformReconcileAllocation]'); await page.waitForTimeout(150); await modal('Xác Nhận Cấp Phát');
    assert((await page.evaluate(() => window.__alerts.join())).includes('vừa sửa đăng ký')); assertEqual(r.status, 'SUBMITTED'); await page.click('[data-op=refreshUniformReconcile]'); await page.waitForFunction(() => document.querySelector('#uniformReconcileBody input[data-op-input=updateUniformReconcileQty]')?.value === '25');
  });
  await run.run('Phân bổ tiếp: chỉ cấp tối đa số còn thiếu, chọn dòng nào cấp dòng đó, siêu thị có phiếu mới để nhận', async () => {
    const box = page.locator('input.uniform-more'); assertEqual(await box.count(), 1); await box.click(); await page.keyboard.press('Control+A'); await page.keyboard.type('12'); assertEqual(await box.inputValue(), '12', 'gõ liền không mất chỗ'); await shot('4-phan-bo-tiep', 9999); await page.click('[data-op=confirmUniformMore]'); await page.waitForTimeout(150); await shot('5-xac-nhan-phan-bo-tiep'); await modal('Phân Bổ Tiếp');
    const more = regs().find(x => x.supplementOf); assertEqual([more.dept, more.round, more.status, more.adjustedItems[0].qty, more.items[0].qty].join(), `${A},2,ALLOCATED,12,20`); assert((await text('#uniformReconcileBody')).includes('42')); // 30 + 12
    await page.evaluate(() => { window.__alerts.length = 0; }); await page.click('[data-op=fillUniformMore]'); assertEqual(await box.inputValue(), '8'); // còn thiếu 8, kho còn 18
  });
  await run.run('Siêu thị nhận cả phiếu gốc lẫn phiếu phân bổ tiếp: kho siêu thị cộng đủ, tiến độ không đếm trùng', async () => {
    await login(GA, 'RECEIVE'); assert((await text('#uniformReceiveListWrap')).includes('phân bổ tiếp đợt 2')); await shot('6-sieu-thi-nhan-phieu-tiep');
    for (let i = 0; i < 2; i++) { await page.locator('[data-op=receiveUniformRegistrationAction]').first().click(); await page.waitForTimeout(150); await modal('Xác Nhận'); }
    assertEqual(await page.locator('[data-op=receiveUniformRegistrationAction]').count(), 0); assertEqual(await page.evaluate((d) => [...computeUniformStockClient(d).values()][0].allocated, A), 42);
    await login(HC, 'OVERVIEW'); assertEqual(await page.evaluate(() => computeUniformRegProgress(1).map(c => c.depts.length).join()), '3,0,1,2,1,1'); await page.setViewportSize({ width: 390, height: 844 }); await login(HC, 'RECONCILE'); await page.selectOption('#uniformReconcilePeriodSelect', '1'); assert(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1); assertEqual(errors.join(), '');
  });
  run.summary?.(); await browser.close(); server.close(); process.exit(run.failed ? 1 : process.exitCode || 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
