// tests/test-uniform-issuance-history-store-filter.js — "📋 Lịch Sử Cấp Phát Cho Nhân Viên" (Đồng Phục,
// tab "🏬 Xác Nhận/Cấp Phát") — Playwright THẬT, theo yêu cầu người dùng (12/2026): "Hành Chính muốn xem
// lịch sử cấp phát của TẤT CẢ siêu thị" (đã cấp uniformManage + uniformApprove nhưng chưa xem được).
//
// LỖI ĐÃ VÁ: renderUniformIssuancesTable() trước đây HARD-CODE lọc `x.dept === currentUser.dept`, bỏ phí
// toàn bộ dữ liệu server đã gửi đủ cho uniformManage (canViewUniformIssuance(), lib/recordViewScope.js —
// "Hành Chính xem hết"). Nay thêm ô lọc siêu thị CÙNG khuôn tab "📦 Kho" trong chính module này — mặc
// định GỘP TẤT CẢ siêu thị, gõ vào ô lọc để thu hẹp còn 1 siêu thị (theo đúng lựa chọn người dùng xác
// nhận). uniformStoreManage (không có uniformManage) GIỮ NGUYÊN hành vi cũ — chỉ xem đúng siêu thị mình,
// không thấy ô lọc.
'use strict';
const {
  startStaticServer, createMockState, launchPage, createRunner,
  assert, assertEqual
} = require('./testHarness');

const PORT = 8978;
const HC = { username: 'hc1', name: 'Nguyễn Văn Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true, uniformApprove: true }, active: true };
const GD_A = { username: 'gd_a', name: 'Giám Đốc Siêu Thị A', dept: 'Siêu Thị A', perms: { uniformStoreManage: true }, active: true };

const state = createMockState({
  depts: ['Hành Chính'],
  stores: ['Siêu Thị A', 'Siêu Thị B'],
  users: [HC, GD_A],
  uniformIssuances: [
    { id: 1, dept: 'Siêu Thị A', code: 'DP-A-001', employeeUsername: 'nv_a', employeeName: 'Nhân Viên A', items: [{ name: 'Áo', size: 'L', qty: 1 }], createdAt: '08:00:00 10/12/2026', creatorName: 'Giám Đốc Siêu Thị A', ackStatus: 'ACKNOWLEDGED' },
    { id: 2, dept: 'Siêu Thị B', code: 'DP-B-001', employeeUsername: 'nv_b', employeeName: 'Nhân Viên B', items: [{ name: 'Quần', size: '32', qty: 1 }], createdAt: '09:00:00 11/12/2026', creatorName: 'Giám Đốc Siêu Thị B', ackStatus: 'PENDING_ACK' }
  ]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); }, user);
}

async function openUniformStoreTab(page) {
  await page.evaluate(() => { switchTab('uniform'); setUniformSubTab('STORE'); });
  await page.waitForTimeout(250);
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();

  try {
    await run.run('Hành Chính (uniformManage) — ô lọc siêu thị HIỆN, mặc định GỘP cả 2 siêu thị (DP-A-001 + DP-B-001)', async () => {
      await loginAs(page, HC);
      await openUniformStoreTab(page);
      const wrapHidden = await page.evaluate(() => document.getElementById('uniformIssuancesStoreFilterWrap')?.classList.contains('hidden'));
      assert(wrapHidden === false, 'Hành Chính phải thấy ô lọc siêu thị');
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#uniformIssuancesTableBody tr')).map(tr => ({
        dept: tr.children[0]?.textContent.trim(), code: tr.children[1]?.textContent.trim()
      })));
      assert(rows.some(r => r.code === 'DP-A-001' && r.dept === 'Siêu Thị A'), `phải thấy phiếu Siêu Thị A, thực tế: ${JSON.stringify(rows)}`);
      assert(rows.some(r => r.code === 'DP-B-001' && r.dept === 'Siêu Thị B'), `phải thấy phiếu Siêu Thị B, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(rows.length, 2, 'mặc định phải gộp đủ cả 2 siêu thị');
    });

    await run.run('Hành Chính gõ "Siêu Thị A" vào ô lọc -> chỉ còn đúng 1 dòng của Siêu Thị A', async () => {
      await page.fill('#uniformIssuancesStoreFilter', 'Siêu Thị A');
      await page.dispatchEvent('#uniformIssuancesStoreFilter', 'input');
      await page.waitForTimeout(80);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#uniformIssuancesTableBody tr')).map(tr => tr.children[1]?.textContent.trim()));
      assertEqual(rows.length, 1, `phải lọc còn đúng 1 dòng, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(rows[0], 'DP-A-001');
    });

    await run.run('Xoá ô lọc -> trở lại gộp đủ cả 2 siêu thị (không bị kẹt ở lần lọc trước)', async () => {
      await page.fill('#uniformIssuancesStoreFilter', '');
      await page.dispatchEvent('#uniformIssuancesStoreFilter', 'input');
      await page.waitForTimeout(80);
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#uniformIssuancesTableBody tr')).map(tr => tr.children[1]?.textContent.trim()));
      assertEqual(rows.length, 2);
    });

    await run.run('Chọn 1 siêu thị ở ô lọc -> hiện tồn kho đúng siêu thị đó; gõ dở nhiều siêu thị thì nhắc chọn 1; xoá thì ẩn', async () => {
      await page.evaluate(() => {
        window.__p = DB.uniformPeriods;
        const a = (dept, qty) => ({ dept, status: 'CONFIRMED', items: [{ name: 'Áo Test', size: 'L', qty }] });
        DB.uniformPeriods = [{ id: 1, allocations: [a('Siêu Thị A', 9), a('Siêu Thị B', 50)] }];
        renderUniformIssuancesStoreFilterOptions();
      });
      const row = () => page.$$eval('#uniformIssuancesStoreStock tbody tr', t => t.filter(x => x.children[0].textContent === 'Áo Test').map(x => x.children[5].textContent).join());
      await page.click('#uniformIssuancesStoreFilter');
      await page.click('#uniformIssuancesStoresFilterDatalist >> text="Siêu Thị A"');
      assertEqual(await row(), '9'); assert((await page.innerText('#uniformIssuancesStoreStock')).includes('Siêu Thị A'), 'Phải ghi tên siêu thị');
      await page.fill('#uniformIssuancesStoreFilter', 'siêu thị');
      assert((await page.innerText('#uniformIssuancesStoreStock')).includes('Chọn đúng 1 siêu thị'), 'Phải nhắc chọn 1');
      await page.fill('#uniformIssuancesStoreFilter', '');
      assert(!(await page.isVisible('#uniformIssuancesStoreStock')), 'Để trống thì ẩn');
      await page.evaluate(() => { DB.uniformPeriods = window.__p; });
    });

    await run.run('Giám Đốc Siêu Thị A (chỉ uniformStoreManage, KHÔNG uniformManage) — KHÔNG thấy ô lọc, CHỈ thấy đúng phiếu của Siêu Thị A mình (hành vi cũ giữ nguyên)', async () => {
      await loginAs(page, GD_A);
      await openUniformStoreTab(page);
      const wrapHidden = await page.evaluate(() => document.getElementById('uniformIssuancesStoreFilterWrap')?.classList.contains('hidden'));
      assert(wrapHidden === true, 'Giám Đốc Siêu Thị (không uniformManage) KHÔNG được thấy ô lọc siêu thị');
      const rows = await page.evaluate(() => Array.from(document.querySelectorAll('#uniformIssuancesTableBody tr')).map(tr => tr.children[1]?.textContent.trim()));
      assertEqual(rows.length, 1, `chỉ được thấy đúng phiếu siêu thị mình, thực tế: ${JSON.stringify(rows)}`);
      assertEqual(rows[0], 'DP-A-001');
    });

    const jsErrors = [];
    page.on('console', (msg) => { if (msg.type() === 'error') jsErrors.push(msg.text()); });
    page.on('pageerror', (err) => jsErrors.push(String(err)));
    await run.run('Không có lỗi JS phát sinh trong suốt bài test', async () => {
      assertEqual(jsErrors.length, 0, 'Có lỗi JS: ' + jsErrors.join('\n'));
    });
  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => { console.error(err); process.exit(1); });
