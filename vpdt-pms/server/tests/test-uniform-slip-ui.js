// tests/test-uniform-slip-ui.js — bấm thật form Cấp / Thu Hồi / Báo Hỏng theo phiếu đã cấp (v32.65).
// Đặt SHOT_DIR để lưu ảnh từng bước. Chạy: node tests/test-uniform-slip-ui.js
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual, assertIncludes } = require('./testHarness');
const PORT = 8997;
const SHOT = process.env.SHOT_DIR;
const WIDTH = Number(process.env.SHOT_WIDTH) || 1280;
const A = 'ST Sài Đồng', B = 'ST Phố Nối';
const u = (username, name, dept, extra) => ({ username, name, dept, perms: {}, active: true, ...extra });
const GD = u('gd_sd', 'Nguyễn Văn Giám Đốc', A, { perms: { uniformStoreManage: true } });
const AO = { name: 'Áo đồng phục nữ', size: 'M' }, QUAN = { name: 'Quần đồng phục', size: 'L' };
const T = Date.UTC(2026, 11, 10, 2);
const slip = (id, code, emp, items) => ({ id, code, dept: A, employeeUsername: emp.username, employeeName: emp.name, items, createdAt: `09:00:00 ${code.slice(16, 18)}/12/2026`, creatorName: GD.name, creator: GD.username, ackStatus: 'ACKNOWLEDGED', ackAt: '10:00:00 10/12/2026' });
const LIEN = u('BL2625', 'Đặng Quỳnh Liên', A), NGHI = u('BL1001', 'Trần Đã Nghỉ', A, { active: false }), CHUYEN = u('BL1002', 'Lê Đã Chuyển', B);
const state = createMockState({
  depts: [A, B], stores: [A, B], users: [GD, LIEN, NGHI, CHUYEN], storeExternalCodes: { [A]: '004', [B]: '010' },
  uniformCatalog: [{ id: 1, name: AO.name, sizes: ['M'], codesBySize: {} }, { id: 2, name: QUAN.name, sizes: ['L'], codesBySize: {} }],
  uniformPeriods: [{ id: 1, name: 'Kỳ', approvalStatus: 'APPROVED', allocations: [{ id: 1, dept: A, status: 'CONFIRMED', items: [{ ...AO, qty: 30 }, { ...QUAN, qty: 30 }] }] }],
  uniformIssuances: [
    slip(T, 'HCRC_004_BL2625_10122026_CP1', LIEN, [{ ...AO, qty: 2 }, { ...QUAN, qty: 2 }]),
    slip(T + 5 * 86400000, 'HCRC_004_BL2625_15122026_CP1', LIEN, [{ ...AO, qty: 1 }]),
    slip(T + 1, 'HCRC_004_BL1001_10122026_CP1', NGHI, [{ ...AO, qty: 1 }]),
    slip(T + 2, 'HCRC_004_BL1002_10122026_CP1', CHUYEN, [{ ...QUAN, qty: 1 }])
  ]
});

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.setViewportSize({ width: WIDTH, height: 1000 });
  const shot = async (sel, name) => { if (SHOT) await (await page.$(sel)).screenshot({ path: `${SHOT}/${name}.png` }); };
  const visible = sel => page.isVisible(sel);
  const pick = async (sel, text) => { await page.fill(sel, ''); await page.type(sel, text); };
  const closeSlip = () => page.evaluate(() => closeViewDocModal());
  try {
    await page.evaluate(async x => { window.__resetCapture(); await proceedAfterAuth(x); await switchTab('uniform'); setUniformSubTab('STORE'); }, GD);

    await run.run('3 nút chỉ mở 1 khung một lúc; form Cấp không còn ô nhập mã phiếu', async () => {
      await page.click('#btnUniformIssueNew');
      assert(await visible('#uniformIssueFormWrap'), 'mở form cấp');
      assertEqual(await page.$('#uniformIssueCode'), null);
      await page.click('#btnUniformAdjEmpNew');
      assert(!(await visible('#uniformIssueFormWrap')) && await visible('#uniformAdjEmpFormWrap'), 'chỉ còn form thu hồi');
      await page.click('#btnUniformAdjStockNew');
      assert(await visible('#uniformDamageSourceWrap') && await visible('#uniformAdjEmpFormWrap') && await visible('#uniformAdjEmpOutcomeWrap'), 'báo hỏng theo phiếu');
      await page.click('#btnUniformDamageStock');
      assert(await visible('#uniformAdjStockFormWrap') && !(await visible('#uniformAdjEmpFormWrap')), 'chuyển sang hàng trong kho');
    });

    await run.run('Cấp phát: mã tự sinh _CP1 và mở ngay phiếu', async () => {
      await page.click('#btnUniformIssueNew');
      await pick('#uniformIssueEmployee', 'BL2625');
      await page.click('#uniformStoreEmployeesDatalist [data-sdd-idx="0"]');
      await page.selectOption('#uniformIssueItemsWrap select', `${AO.name}|||${AO.size}`);
      await page.fill('#uniformIssueItemsWrap input[type=number]', '1');
      await shot('#uniformIssueFormWrap', '1-cap-phat');
      await page.click('[data-op="submitUniformIssuance"]');
      await page.waitForSelector('#viewDocModal:not(.hidden)');
      const text = await page.innerText('#viewModalContent');
      assert(/HCRC_004_BL2625_\d{8}_CP1/.test(text), text.slice(0, 300));
      await shot('#viewModalContent', '2-phieu-cap');
      await closeSlip();
    });

    await run.run('Thu hồi: gõ tên đăng nhập (chữ thường) ra ngay các phiếu còn giữ; chọn phiếu, trả 2 món, ra phiếu _TH1', async () => {
      await page.click('#btnUniformAdjEmpNew');
      await pick('#uniformAdjEmpEmployee', 'bl2625');
      assertEqual(await page.locator('input[name="uniformAdjEmpSlip"]').count(), 3);
      await page.click('#uniformAdjEmpTitle');
      await page.locator('label:has-text("HCRC_004_BL2625_10122026_CP1") input').check();
      const inputs = page.locator('#uniformAdjEmpSlipsWrap input[type=number]');
      assertEqual(await inputs.count(), 2);
      await inputs.nth(0).fill('1'); await inputs.nth(1).fill('2');
      await page.fill('#uniformAdjEmpReason', 'Đổi size');
      await shot('#uniformAdjEmpFormWrap', '3-thu-hoi');
      await page.click('#btnUniformAdjEmpSubmit');
      await page.waitForSelector('#viewDocModal:not(.hidden)');
      const text = await page.innerText('#viewModalContent');
      assertIncludes(text, 'HCRC_004_BL2625_10122026_CP1_TH1');
      assertIncludes(text, QUAN.name);
      await shot('#viewModalContent', '4-phieu-thu-hoi');
      await closeSlip();
      const a = await page.evaluate(() => DB.uniformStockAdjustments[0]);
      assertEqual(a.outcome, 'TON'); assertEqual(a.items.length, 2);
      const c = await page.evaluate(d => {
        const key = 'Quần đồng phục|||L', pool = computeUniformStockBreakdownClient(d).get(key);
        return { stock: computeUniformStockClient(d).get(key).stock, sum: pool.newStock + pool.usedStock, used: pool.usedStock,
          held: computeAllEmployeeUniformHoldingsClient(new Set([d])).filter(h => h.employeeUsername === 'BL2625').map(h => `${h.name}:${h.held}`).join() };
      }, A);
      assertEqual(JSON.stringify(c), JSON.stringify({ stock: 29, sum: 29, used: 2, held: 'Áo đồng phục nữ:3' }));
    });

    await run.run('Đổi phiếu thì xoá số lượng đã nhập của phiếu trước; phiếu đã trả hiện đúng còn giữ; trả quá số bị chặn', async () => {
      await page.click('#btnUniformAdjEmpNew');
      await pick('#uniformAdjEmpEmployee', 'BL2625');
      await page.click('#uniformAdjEmpTitle');
      await page.locator('label:has-text("15122026") input').check();
      await page.click('[data-op="fillUniformAdjEmpQty"]');
      assertEqual(await page.inputValue('#uniformAdjEmpSlipsWrap input[type=number]'), '1');
      await page.locator('label:has-text("10122026_CP1") input').check();
      assertEqual(await page.locator('#uniformAdjEmpSlipsWrap input[type=number]').count(), 1, 'quần đã trả hết, chỉ còn áo');
      assertEqual(await page.inputValue('#uniformAdjEmpSlipsWrap input[type=number]'), '');
      await page.fill('#uniformAdjEmpSlipsWrap input[type=number]', '5');
      await page.fill('#uniformAdjEmpReason', 'x');
      await page.evaluate(() => window.__resetCapture());
      await page.click('#btnUniformAdjEmpSubmit');
      await page.waitForFunction(() => String(window.__alerts).includes('chỉ còn giữ 1'));
    });

    await run.run('Báo hỏng theo phiếu: mặc định Hỏng, ra phiếu _HH1', async () => {
      await page.click('#btnUniformAdjStockNew');
      await pick('#uniformAdjEmpEmployee', 'BL2625');
      await page.click('#uniformAdjEmpTitle');
      await page.locator('label:has-text("15122026") input').check();
      await page.click('[data-op="fillUniformAdjEmpQty"]');
      await page.check('input[name="uniformAdjEmpOutcome"][value="MAT"]');
      await page.fill('#uniformAdjEmpReason', 'Nhân viên làm mất');
      await shot('#uniformSubStore', '5-bao-hong');
      await page.click('#btnUniformAdjEmpSubmit');
      await page.waitForSelector('#viewDocModal:not(.hidden)');
      assertIncludes(await page.innerText('#viewModalContent'), 'HCRC_004_BL2625_15122026_CP1_HH1');
      await shot('#viewModalContent', '6-phieu-bao-hong');
      await closeSlip();
      assertEqual(await page.evaluate(() => DB.uniformStockAdjustments[0].outcome), 'MAT');
      await page.click('#btnUniformAdjStockNew');
      assert(await page.isChecked('input[name="uniformAdjEmpOutcome"][value="HONG"]'), 'mở lại phải về Hỏng, không dính "Mất" lần trước');
    });

    await run.run('Báo hỏng hàng trong kho: ra phiếu KHO_..._HH1', async () => {
      await page.click('#btnUniformAdjStockNew');
      await page.click('#btnUniformDamageStock');
      await page.selectOption('#uniformAdjStockItemSize', `${QUAN.name}|||${QUAN.size}`);
      await page.fill('#uniformAdjStockQty', '1');
      await page.fill('#uniformAdjStockReason', 'Rách');
      await page.click('[data-op="submitUniformStockAdjustment"][data-arg0="STOCK"]');
      await page.waitForSelector('#viewDocModal:not(.hidden)');
      assert(/HCRC_004_KHO_\d{8}_HH1/.test(await page.innerText('#viewModalContent')), 'mã KHO');
      await closeSlip();
    });

    await run.run('Nhân viên đã khoá tài khoản / đã chuyển siêu thị vẫn tìm và thu hồi được; phiếu duy nhất tự chọn sẵn', async () => {
      for (const x of [NGHI, CHUYEN]) {
        await page.click('#btnUniformAdjEmpNew');
        await pick('#uniformAdjEmpEmployee', x.username);
        await page.click('#uniformAdjEmpTitle');
        assert(await page.isChecked('input[name="uniformAdjEmpSlip"]'), 'tự chọn phiếu duy nhất');
        await page.click('[data-op="fillUniformAdjEmpQty"]');
        await page.fill('#uniformAdjEmpReason', 'Nghỉ việc');
        await page.click('#btnUniformAdjEmpSubmit');
        await page.waitForSelector('#viewDocModal:not(.hidden)');
        assertIncludes(await page.innerText('#viewModalContent'), `HCRC_004_${x.username}_10122026_CP1_TH1`);
        await closeSlip();
      }
    });

    await run.run('Nút nhanh ở bảng Đang Giữ điền sẵn nhân viên, phiếu, số lượng và kết quả', async () => {
      await page.click('[data-op="setPane"][data-arg1="HOLDING"]');
      await page.locator('#uniformHoldingsTableBody tr:has-text("Liên") button:has-text("Báo Hỏng")').first().click();
      assertEqual(await page.inputValue('#uniformAdjEmpEmployeeUsername'), 'BL2625');
      assertEqual(await page.inputValue('#uniformAdjEmpSlipsWrap input[type=number]'), '1');
      assert(await page.isChecked('input[name="uniformAdjEmpOutcome"][value="HONG"]'), 'kết quả Hỏng');
      await page.click('[data-op="closeUniformAdjEmpForm"]');
      assert(!(await visible('#uniformDamageSourceWrap')), 'Thu Gọn đóng cả ô chọn nguồn');
      await page.click('[data-op="setPane"][data-arg1="RETURNED"]');
      assert(await visible('#uniformAdjustmentsCardBody'), 'lịch sử hỏng/thu hồi');
    });
    assertEqual(errs.join('\n'), '');
  } finally { await browser.close(); server.close(); }
  run.summary();
}
main().catch(e => { console.error(e); process.exit(1); });
