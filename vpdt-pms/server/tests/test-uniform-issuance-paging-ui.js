// tests/test-uniform-issuance-paging-ui.js — v33.73: chia trang Lịch Sử Cấp Phát Cho Nhân Viên. Bấm THẬT. SHOT_DIR để lưu ảnh.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 9939, A = 'Siêu thị Mẫu 1', B = 'Siêu thị Mẫu 2', HC = { username: 'hc', name: 'Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true }, active: true };
const issuances = Array.from({ length: 23 }, (_, i) => ({ id: i + 1, code: `CP-${i + 1}`, dept: i < 12 ? A : B, employeeUsername: `n${i}`, employeeName: `Nhân viên ${i + 1}`, items: [{ name: 'Áo đồng phục nam', size: 'L', qty: 1 }], createdAt: `08:00:${String(i).padStart(2, '0')} 20/12/2026`, creatorName: 'Giám đốc', ackStatus: i % 2 ? 'ACKNOWLEDGED' : 'PENDING_ACK' }));
(async () => {
  const server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, createMockState({ depts: ['Hành Chính'], stores: [A, B], users: [HC], uniformIssuances: issuances })), errors = []; page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(6000); await page.setViewportSize({ width: 1440, height: 900 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const run = createRunner(), codes = () => page.$$eval('#uniformIssuancesTableBody tr', l => l.map(r => r.children[1]?.innerText.trim() || r.innerText)), go = (n) => page.evaluate((p) => goToListPage('uniformIssued', p, 'renderUniformIssuancesTable'), n);
  await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); await switchTab('uniform'); setUniformSubTab('STORE'); setPane('uniform', 'ISSUED'); }, HC);
  await run.run('10 phiếu mỗi trang, mới nhất trước, trang cuối còn 3', async () => {
    const p1 = await codes(); assertEqual(p1.length, 10); assertEqual(p1[0], 'CP-23'); assert((await page.innerText('#uniformIssuedPage')).includes('23')); if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/5-lich-su-cap-phat.png` });
    await go(3); assertEqual((await codes()).join(), 'CP-3,CP-2,CP-1');
  });
  await run.run('Đang ở trang cuối mà đổi bộ lọc hoặc đi từ Tổng Quan sang thì về trang 1', async () => {
    await page.selectOption('#uniformIssueAck', 'WAIT'); assertEqual((await codes()).length, 10); assertEqual((await codes())[0], 'CP-23'); await page.selectOption('#uniformIssueAck', ''); await go(3);
    await page.fill('#uniformIssuancesStoreFilter', A); assertEqual((await codes())[0], 'CP-12'); assertEqual((await codes()).length, 10); await go(2); assertEqual((await codes()).length, 2);
    await page.evaluate((s) => goUniformStorePane('ISSUED', s), B); assertEqual((await codes())[0], 'CP-23'); assertEqual((await codes()).length, 10); assertEqual(errors.join(), '');
  });
  run.summary?.(); await browser.close(); server.close(); process.exit(run.failed ? 1 : process.exitCode || 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
