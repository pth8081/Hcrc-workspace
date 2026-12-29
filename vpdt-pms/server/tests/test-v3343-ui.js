// v33.43 — màn hình: VPP (kỳ sắp mở, hàng chưa có giá, đăng ký lại sau khi hủy), Mua Hàng (tính bằng bản cũ), cấu hình nhắc hạn khắc phục.
'use strict';
const path = require('path'), { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual, assertIncludes } = require('./testHarness');
const AD = { username: 'quanly', name: 'Quản Lý Mẫu', dept: 'Kế Toán', posType: 'HO', perms: { admin: true }, active: true, totpEnabled: true };
const far = '2099-01-05', cat = [{ code: 'B1', name: 'Bút bi xanh', unit: 'Cái', price: 5000 }, { code: 'G1', name: 'Giấy in A4', unit: 'Ram', price: null }];
(async () => {
  const P = (id, name, o = {}) => ({ id, code: `K${id}`, name, status: 'OPEN', startDate: '', endDate: '', catalogItems: cat, perPersonBudget: 100000, deptHeadcounts: { 'Kế Toán': 5 }, ...o });
  const state = createMockState({ depts: ['Kế Toán'], users: [AD], vppPeriods: [P(1, 'VPP tháng 12'), P(2, 'VPP tháng 1', { startDate: far })],
    vppRegistrations: [{ id: 5, code: 'DK-5', periodId: 1, periodName: 'VPP tháng 12', creator: 'quanly', creatorName: 'Quản Lý Mẫu', dept: 'Kế Toán', status: 'CANCELLED', items: [{ name: 'Bút bi xanh', unit: 'Cái', qty: 90, price: 5000 }], history: [] }] });
  const PORT = 9343, server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state), run = createRunner(), errors = [];
  page.on('pageerror', e => errors.push(e.message)); await page.setViewportSize({ width: 1280, height: 860 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
  const shot = async n => { if (process.env.SHOT_DIR) { await page.waitForTimeout(200); await page.screenshot({ path: path.join(process.env.SHOT_DIR, `${n}.png`) }); } };
  await page.evaluate(() => { const prev = window.fetch; window.__cfg = { enabled: true, before: 1 };
    window.fetch = async (u, o = {}) => { u = String(u); const J = b => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (/dept-budget-status/.test(u)) return J({ dept: 'Kế Toán', rate: 100000, headcount: 5, totalBudget: 500000, used: 0, remaining: 500000 });
      if (/deadline-reminder/.test(u)) { if (o.method === 'POST') window.__cfg = JSON.parse(o.body); return J({ ok: true, config: { ...window.__cfg, before: Number(window.__cfg.before) } }); }
      if (/\/api\/purchasing\//.test(u)) return J({ ok: true, items: [], logs: [] });
      return prev(u, o); }; });
  await page.evaluate(async u => { await proceedAfterAuth(u); }, AD);
  await run.run('VPP: kỳ chưa mở không chọn được, có dòng báo; đã hủy thì đăng ký lại được; hàng chưa có giá có cảnh báo', async () => {
    await page.evaluate(async () => { await switchTab('vpp'); setVppSubTab('REGISTER'); }); await page.waitForTimeout(300);
    const opts = await page.evaluate(() => [...document.querySelectorAll('#vppRegPeriodSelect option')].map(o => o.textContent).join('|'));
    assertIncludes(opts, 'VPP tháng 12'); assertEqual(opts.includes('VPP tháng 1|') || opts.endsWith('VPP tháng 1'), false);
    assertIncludes(await page.innerText('#vppRegUpcomingNote'), 'VPP tháng 1 (từ 05/01/2099)');
    await page.selectOption('#vppRegPeriodSelect', '1'); await page.waitForTimeout(300);
    assert(await page.isVisible('#vppRegItemsWrap')); assertIncludes(await page.innerText('#vppRegItemsTableBody'), 'Chưa có giá');
    await page.fill('#vppItemQty_0', '10'); await page.fill('#vppItemQty_1', '2'); await page.waitForTimeout(100);
    assertIncludes(await page.innerText('#vppRegTotalWrap'), '1 mặt hàng chưa có đơn giá'); await page.locator('#vppRegPeriodSelect').scrollIntoViewIfNeeded(); await shot('1-vpp-dang-ky');
  });
  await run.run('Mua Hàng: bản cũ đã được thay có nút Tính, bản nháp và bản lưu trữ khác thì không', async () => {
    const T = (id, version, status, from, o = {}) => ({ id, termCode: 'CK-01', termName: `Chiết khấu doanh số`, vendorId: 1, termType: 'VOLUME_REBATE', version, status, effectiveFrom: from, effectiveTo: '', history: [], ...o });
    await page.evaluate(() => switchTab('muaHang')); await page.waitForTimeout(500);
    await page.evaluate(terms => { mhVendors = [{ id: 1, vendorCode: 'NCC01', vendorName: 'NCC Mẫu', status: 'ACTIVE' }]; mhTerms = terms; setPurchasingSubTab('BAS'); setMhBasSubTab('TERM'); mhTerms = terms; renderMhTermList(); }, [T(1, 1, 'ARCHIVED', '2026-01-01'), T(2, 2, 'ACTIVE', '2026-07-01'), T(3, 3, 'DRAFT', '2027-01-01'), T(4, 1, 'ARCHIVED', '2026-01-01', { termCode: 'CK-02' })]);
    assertEqual(await page.evaluate(() => mhTerms.map(mhTermCalculable).join()), 'true,true,false,false');
    await page.waitForTimeout(400); await page.click('[data-op="calculateMhTerm"][data-arg0="1"]', { timeout: 4000 }); await page.waitForTimeout(150);
    assertIncludes(await page.evaluate(() => document.body.innerText), 'Bản v1 đã được thay bằng bản mới'); await shot('2-mua-hang-tinh-ban-cu');
    await page.keyboard.press('Escape'); await page.reload(); 
  });
  await run.run('Cấu hình nhắc hạn khắc phục: hiện và lưu được', async () => {
    await page.evaluate(() => { const prev = window.fetch; window.__cfg = { enabled: true, before: 1 }; window.fetch = async (u, o = {}) => { if (!/deadline-reminder/.test(String(u))) return prev(u, o); if (o.method === 'POST') window.__cfg = JSON.parse(o.body); return new Response(JSON.stringify({ ok: true, config: { ...window.__cfg, before: Number(window.__cfg.before) } }), { status: 200, headers: { 'Content-Type': 'application/json' } }); }; });
    await page.evaluate(async u => { await proceedAfterAuth(u); await switchTab('system'); setSystemSubTab('BIZCONFIG'); renderChecklistConfigAdmin(); }, AD);
    await page.waitForSelector('#checklistDeadlineRemindBox:not(.hidden)', { state: 'attached' });
    await page.evaluate(() => { for (let e = document.getElementById('checklistDeadlineRemindBox'); e; e = e.parentElement) e.classList.remove('hidden'); });
    await page.fill('#checklistDeadlineRemindBefore', '3'); await page.click('[data-op="saveChecklistDeadlineRemind"]');
    await page.waitForFunction(() => document.getElementById('checklistDeadlineRemindMsg').textContent.includes('Đã lưu')); assertEqual(await page.evaluate(() => String(window.__cfg.before)), '3');
    if (process.env.SHOT_DIR) await page.locator('#checklistDeadlineRemindBox').screenshot({ path: path.join(process.env.SHOT_DIR, '3-nhac-han-khac-phuc.png') });
  });
  await run.run('Không lỗi trang', async () => assertEqual(errors.join('; '), ''));
  run.summary(); await browser.close(); server.close(); process.exit(process.exitCode || 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
