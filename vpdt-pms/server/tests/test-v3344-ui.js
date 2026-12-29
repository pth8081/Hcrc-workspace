// v33.44 — màn hình đồng phục: siêu thị nhận thiếu hỏng, Hành Chính xử lý, ghi hao hụt kho trung tâm; tài liệu bản cũ còn phát hành.
'use strict';
const path = require('path'), { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual, assertIncludes, withAutoPane } = require('./testHarness');
const ST = 'Siêu thị Mẫu', U = (username, name, dept, posType, perms) => ({ username, name, dept, posType, perms, active: true, totpEnabled: true });
const GD = U('gd', 'Giám Đốc Mẫu', ST, 'STORE', { uniformStoreManage: true, uniformRegister: true }), HC = U('hc', 'Hành Chính Mẫu', 'Hành Chính', 'HO', { admin: true });
(async () => {
  const items = [{ name: 'Áo thun', size: 'M', qty: 10 }, { name: 'Quần', size: 'L', qty: 4 }];
  const doc = (id, v, o = {}) => ({ id, code: `TL-1${v > 1 ? `-V${v}` : ''}`, displayCode: 'TL-1', title: 'Nội quy lao động', ver: `v${v}.0`, versionNumber: v, rootDocId: v > 1 ? 71 : null, dept: 'Hành Chính', cat: 'Nội quy', uploader: 'hc', uploaderName: 'Hành Chính Mẫu', status: 'APPROVED', published: true, currentStep: 1, history: [], createdAt: '08:00:00 01/12/2026', ...o });
  const state = createMockState({ depts: ['Hành Chính', ST], stores: [ST], users: [GD, HC], docs: [doc(71, 1), doc(72, 2)],
    uniformCatalog: [{ id: 1, name: 'Áo thun', sizes: ['M'] }, { id: 2, name: 'Quần', sizes: ['L'] }],
    uniformStockIns: [{ id: 1, name: 'Áo thun', size: 'M', qty: 30, createdAt: '08:00:00 01/12/2026', creatorName: 'Hành Chính Mẫu' }, { id: 2, name: 'Quần', size: 'L', qty: 10, createdAt: '08:00:00 01/12/2026', creatorName: 'Hành Chính Mẫu' }],
    uniformRegPeriods: [{ id: 5, name: 'Đồng phục quý 1', regStatus: 'CLOSED', catalogItems: items.map(({ name, size }) => ({ name, size })), createdAt: '08:00:00 01/12/2026' }],
    uniformRegistrations: [{ id: 6, periodId: 5, periodName: 'Đồng phục quý 1', dept: ST, status: 'ALLOCATED', items, adjustedItems: items, creator: 'gd', creatorName: GD.name, allocatedByName: HC.name, createdAt: '08:00:00 02/12/2026' }], uniformPeriods: [], uniformIssuances: [], uniformStockAdjustments: [], uniformTransfers: [] });
  const PORT = 9344, server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state), run = createRunner(), errors = []; withAutoPane(page);
  page.on('pageerror', e => errors.push(e.message)); await page.setViewportSize({ width: 1280, height: 860 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
  const shot = async n => { if (process.env.SHOT_DIR) { await page.waitForTimeout(150); await page.screenshot({ path: path.join(process.env.SHOT_DIR, `${n}.png`) }); } };
  const login = async (u) => { await page.evaluate(async x => { window.__resetCapture(); await proceedAfterAuth(x); await switchTab('uniform'); setUniformSubTab('REGISTRATION'); }, u); await page.waitForTimeout(300); };
  const okBtn = async () => { await page.click('#genericConfirmOkBtn'); await page.waitForTimeout(250); }, alerts = () => page.evaluate(() => window.__alerts.splice(0).join('|'));
  await run.run('Siêu thị: thiếu mà không ghi chú thì chặn; ghi chú rồi thì chỉ số nhận tốt vào kho', async () => {
    await login(GD); await page.click('[data-op="receiveUniformRegistrationAction"]'); await page.fill('#uniformGood_0', '7'); await page.fill('#uniformBad_0', '1');
    await okBtn(); assertIncludes(await alerts(), 'ghi chú');
    await page.click('[data-op="receiveUniformRegistrationAction"]'); await page.fill('#uniformGood_0', '7'); await page.fill('#uniformBad_0', '1'); await page.fill('#uniformReceiveNote', 'Thùng bị rách, thiếu 2 áo'); await shot('1-sieu-thi-nhan');
    await okBtn(); assertIncludes(await alerts(), 'đã gửi Hành Chính');
    assertEqual(await page.evaluate(() => [...computeUniformStockClient(currentUser.dept).values()].map(r => r.stock).join()), '7,4');
    assertIncludes(await page.innerText('#uniformReceiveListWrap'), 'thiếu 2, hỏng 1'); await shot('2-sieu-thi-sau-khi-nhan');
    const slip = await page.evaluate(() => buildUniformRegistrationSlipHTML(DB.uniformRegistrations[0])); assertIncludes(slip, 'Hàng Thiếu, Hỏng Lúc Nhận');
  });
  await run.run('Hành Chính: thấy hàng chờ xử lý, trả 2 về kho, 1 hao hụt; ghi hao hụt kho trung tâm', async () => {
    await login(HC); await page.evaluate(() => renderUniformCentralStockTable()); assert(await page.isVisible('#uniformDiscrepancyWrap')); await shot('3-hanh-chinh-kho');
    const row = () => page.evaluate(() => { const r = computeUniformCentralStockClient().get('Áo thun|||M'); return [r.stockedIn, r.lost, r.allocated, r.returned, r.available].join(); });
    assertEqual(await row(), '30,0,10,0,20');
    await page.click('[data-op="openUniformResolveDiscrepancy"]'); await page.fill('#uniformReturn_0', '2'); await shot('4-xu-ly'); await okBtn(); assertIncludes(await alerts(), 'Đã xử lý');
    assertEqual(await row(), '30,0,10,2,22'); assertEqual(await page.isVisible('#uniformDiscrepancyWrap'), false);
    await page.click('[data-op="openUniformCentralLoss"]'); await page.fill('#uniformLossQty', '3'); await page.selectOption('#uniformLossReason', 'Mất'); await shot('5-ghi-hao-hut'); await okBtn(); assertIncludes(await alerts(), 'Đã ghi hao hụt');
    assertEqual(await row(), '30,3,10,2,19');
    await page.click('[data-op="openUniformCentralLoss"]'); await page.fill('#uniformLossQty', '99'); await okBtn(); assertIncludes(await alerts(), 'chỉ còn 19');
  });
  await run.run('Tài liệu: bản cũ còn phát hành song song có nhãn nhắc, bản mới thì không', async () => {
    const r = await page.evaluate(async () => { await switchTab('doc'); return [71, 72].map(id => buildDocRowHTML(DB.docs.find(d => d.id === id)).includes('Bản cũ còn phát hành')).join(); });
    assertEqual(r, 'true,false');
  });
  await run.run('Không lỗi trang', async () => assertEqual(errors.join('; '), ''));
  run.summary(); await browser.close(); server.close(); process.exit(process.exitCode || 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
