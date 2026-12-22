// server/tests/test-uniform-dashboard-stockin-ui.js
//
// Đồng Phục trên trình duyệt thật: thứ tự tab, Tiến độ kỳ đăng ký ở Tổng Quan, nhập kho bằng file.
//
// Chạy: node server/tests/test-uniform-dashboard-stockin-ui.js
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8973;
const STORES = ['ST A', 'ST B', 'ST C', 'ST D', 'ST E'];
const HC = { username: 'hc', name: 'HC', dept: 'Hành Chính', perms: { uniformManage: true }, active: true };
const GD = { username: 'gd', name: 'GĐ', dept: 'ST B', perms: { uniformStoreManage: true }, active: true };
const AP = { username: 'ap', name: 'Duyệt', dept: 'Hành Chính', perms: { uniformApprove: true }, active: true };
const L = [{ name: 'Áo Polo', size: 'L', qty: 2 }];
const reg = (id, dept, status, periodId = 10) => ({ id, periodId, periodName: 'K', dept, status, items: L, adjustedItems: L, createdAt: '08:00:00 20/12/2026' });
const state = createMockState({
  depts: ['Hành Chính'], stores: STORES, users: [HC, GD, AP], uniformCatalog: [{ id: 1, name: 'Áo Polo', sizes: ['L'] }],
  uniformRegPeriods: [
    { id: 9, name: 'Kỳ cũ', regStatus: 'CLOSED', catalogItems: [], createdAt: '08:00:00 01/11/2026' },
    { id: 10, name: 'Kỳ mới', regStatus: 'CLOSED', catalogItems: [], createdAt: '08:00:00 18/12/2026' }],
  uniformRegistrations: [reg(1, 'ST A', 'SUBMITTED'), reg(2, 'ST B', 'ALLOCATED'), reg(3, 'ST C', 'RECEIVED'), reg(4, 'ST D', 'SUBMITTED'), reg(5, 'ST A', 'RECEIVED', 9)],
  uniformStockIns: [{ id: 1, name: 'Áo Polo', size: 'L', qty: 10, createdAt: '08:00:00 18/12/2026' }]
});

(async () => {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();
  const login = (u) => page.evaluate(async (u) => {
    window.__resetCapture(); try { localStorage.clear(); } catch (e) {}
    activeUniformSubTab = null; await proceedAfterAuth(u); await switchTab('uniform');
  }, u);
  const tabs = () => page.$$eval('[data-op="setUniformSubTab"]:not(.hidden)', b => b.map(x => x.dataset.arg0).join());
  const cards = () => page.$$eval('#uniformRegProgressCards button', b => b.map(x => x.lastElementChild.textContent).join());
  try {
    await login(HC); await page.evaluate(() => loadModuleGroup('dongphuc'));
    await run.run('Đăng Ký & Phân Bổ đứng đầu, mở sẵn, Tổng Quan nằm trong tab này', async () => {
      await login(HC);
      assertEqual(await page.evaluate(() => activeUniformSubTab), 'REGISTRATION');
      assertEqual((await tabs()).split(',')[0], 'REGISTRATION');
      assert(!(await tabs()).includes('DASHBOARD'), 'Không còn nút Tổng Quan riêng');
      assert(await page.isVisible('#uniformDashStatStock'), 'Phải thấy Tổng Quan');
    });
    await run.run('Người chỉ có quyền duyệt (không vào được Đăng Ký): vẫn còn tab Tổng Quan', async () => {
      await login(AP);
      assert((await tabs()).includes('DASHBOARD'), await tabs());
      await page.click('#btnUniformSubDashboard');
      assert(await page.isVisible('#uniformDashStatStock'), 'Mở được'); assert(!(await page.isVisible('#uniformRegProgressWrap')), 'Tiến độ chỉ cho Hành Chính');
    });
    await run.run('Tiến độ kỳ: đúng số từng ô, bấm ô xem tên siêu thị, đổi kỳ thì đổi số', async () => {
      await login(HC);
      assertEqual(await cards(), '4,1,2,2,1,1', 'Đăng ký/chưa/chờ phân bổ/đã phân bổ/chờ xác nhận/đã xác nhận');
      await page.click('[data-arg0="WAIT_ALLOC"]');
      assert((await page.innerText('#uniformRegProgressList')).includes('ST A, ST D'), 'Danh sách siêu thị');
      await page.click('[data-arg0="WAIT_ALLOC"]');
      assert(!(await page.isVisible('#uniformRegProgressList')), 'Bấm lại thì đóng');
      await page.selectOption('#uniformRegProgressPeriod', '9');
      assertEqual(await cards(), '1,4,0,1,0,1');
    });
    await run.run('Chưa có kỳ nào: vẫn hiện đủ 6 ô bằng 0 kèm hướng dẫn, bấm ô không lỗi; có kỳ thì hiện số', async () => {
      await page.evaluate(() => { window.__p = DB.uniformRegPeriods; DB.uniformRegPeriods = []; renderUniformRegProgress(); });
      assertEqual(await cards(), '0,0,0,0,0,0');
      assert((await page.innerText('#uniformRegProgressWrap')).includes('Tạo Kỳ Đăng Ký'), 'Phải có hướng dẫn');
      await page.click('[data-arg0="NOT_REGISTERED"]'); await page.click('[data-arg0="NOT_REGISTERED"]');
      await page.evaluate(() => { DB.uniformRegPeriods = window.__p; renderUniformRegProgress(); });
      assertEqual(await cards(), '4,1,2,2,1,1');
    });
    await run.run('Lọc tồn kho theo siêu thị: chọn từ gợi ý, đúng tên không kéo theo tên gần giống, xoá thì về tất cả', async () => {
      await page.evaluate(() => {
        window.__keep = { s: DB.stores, p: DB.uniformPeriods };
        DB.stores = ['Số 1', 'Số 10', 'Số 2'];
        const a = (dept, qty) => ({ dept, status: 'CONFIRMED', items: [{ name: 'Áo Polo', size: 'L', qty }] });
        DB.uniformPeriods = [{ id: 1, status: 'APPROVED', allocations: [a('Số 1', 5), a('Số 10', 70)] }];
        renderUniformDashboard();
      });
      const view = () => page.evaluate(() => [document.getElementById('uniformDashStatStock').textContent, document.getElementById('uniformDashScopeLabel').textContent].join('|'));
      const progress = await cards();
      assertEqual(await view(), '75|cộng tất cả siêu thị');
      await page.click('#uniformDashStoreFilter');
      await page.click('#uniformDashStoreFilterDatalist >> text="Số 1"');
      assertEqual(await view(), '5|Số 1');
      await page.fill('#uniformDashStoreFilter', 'số');
      assertEqual(await view(), '75|cộng 3 siêu thị khớp');
      await page.fill('#uniformDashStoreFilter', 'Số 2'); assertEqual(await view(), '0|Số 2');
      await page.fill('#uniformDashStoreFilter', 'so 1'); assertEqual(await view(), '75|cộng 2 siêu thị khớp', 'Gõ không dấu');
      await page.evaluate(() => { DB.uniformTransfers = [{ id: 1, status: 'RECEIVED', sourceDept: 'Số 10', targetDept: 'Số 2', itemName: 'Áo Polo', size: 'L', qty: 4 }]; });
      await page.fill('#uniformDashStoreFilter', ''); assertEqual(await view(), '75|cộng tất cả siêu thị', 'Nơi chỉ nhận điều chuyển vẫn được cộng (5 + 66 + 4)');
      await page.evaluate(() => { document.getElementById('uniformStockStoreFilter').value = 'Số 1'; renderUniformStock(); });
      assertEqual(await page.$$eval('#uniformStockTableBody tr', t => t.map(x => x.children[0].textContent).join()), 'Số 1', 'Tab Kho cùng cách khớp');
      await page.evaluate(() => { DB.uniformTransfers = []; document.getElementById('uniformStockStoreFilter').value = ''; });
      await page.fill('#uniformDashStoreFilter', 'zzz'); assertEqual(await view(), '0|không có siêu thị nào khớp');
      assertEqual(await cards(), progress.replace(/^/, ''), 'Lọc tồn kho không đổi tiến độ kỳ');
      await page.fill('#uniformDashStoreFilter', ''); assertEqual(await view(), '75|cộng tất cả siêu thị');
      await page.evaluate(() => { DB.stores = window.__keep.s; DB.uniformPeriods = window.__keep.p; renderUniformDashboard(); });
    });
    await run.run('Siêu thị không thấy Tiến độ kỳ của toàn hệ thống', async () => {
      await login(GD); assert(!(await page.isVisible('#uniformRegProgressWrap')), 'Phải ẩn');
      assert(!(await page.isVisible('#uniformDashStoreFilter')), 'Siêu thị chỉ xem kho mình nên không có ô lọc');
      assertEqual(await page.innerText('#uniformDashScopeLabel'), 'ST B');
    });
    await run.run('Danh Mục thu gọn sẵn; bấm Thêm Mặt Hàng thì tự mở và thấy form', async () => {
      await login(HC);
      assert(!(await page.isVisible('#uniformCatalogListWrap')), 'Thu gọn sẵn');
      await page.click('#btnUniformCatalogNew'); assert(await page.isVisible('#uniformCatalogName'), 'Phải thấy form');
    });
    await run.run('Nhập kho bằng file: xem trước, xác nhận 1 lần, tồn kho cộng đúng; lỗi mạng thì giữ nguyên lượt để thử lại', async () => {
      await login(HC);
      await page.evaluate(() => {
        window.__applies = []; window.__fail = true; const real = window.fetch;
        window.fetch = async (u, o) => {
          if (String(u).endsWith('/uniform-stock-in/parse')) return new Response(JSON.stringify({ items: [{ name: 'Áo Polo', size: 'L', qty: 25, note: '<b>x</b>' }], errors: [{ row: 3, message: '<img src=x>' }], skipped: 1 }));
          if (String(u).endsWith('/uniform-stock-in/apply')) {
            const b = JSON.parse(o.body); window.__applies.push(b);
            if (window.__fail) throw new Error('mất mạng');
            return new Response(JSON.stringify({ ok: true, items: b.items.map((x, i) => ({ ...x, id: 900 + i, createdAt: '08:00:00 22/12/2026' })) }));
          }
          return real(u, o);
        };
      });
      await page.setInputFiles('#uniformStockInImportFile', { name: 'k.csv', mimeType: 'text/csv', buffer: Buffer.from('x') });
      await page.waitForSelector('[data-op="confirmUniformStockInImport"]');
      assertEqual(await page.$$eval('#uniformStockInImportPreview img, #uniformStockInImportPreview td b', e => e.length), 0, 'Nội dung file phải được escape');
      assertEqual(await page.innerText('#uniformCentralStockTableBody tr td:last-child'), '4', 'Chưa xác nhận thì chưa đổi tồn');
      await page.click('[data-op="confirmUniformStockInImport"]');
      await page.waitForFunction(() => document.getElementById('uniformStockInImportStatus').innerText.includes('mất mạng'));
      await page.evaluate(() => { window.__fail = false; const b = document.querySelector('[data-op="confirmUniformStockInImport"]'); b.click(); b.click(); });
      await page.waitForFunction(() => document.getElementById('uniformStockInImportStatus').innerText.includes('Đã nhập 1 dòng'));
      const ids = await page.evaluate(() => window.__applies.map(a => a.importId));
      assertEqual(ids.length, 2, 'Bấm đúp chỉ gửi 1 lần'); assertEqual(ids[0], ids[1], 'Thử lại phải cùng mã lượt nhập');
      assertEqual(await page.innerText('#uniformCentralStockTableBody tr td:last-child'), '29', '4 + 25');
      assert(!(await page.isVisible('#uniformStockInImportPreview')), 'Xong thì đóng xem trước');
    });
  } finally { await browser.close(); server.close(); }
  run.summary();
})().catch(e => { console.error(e); process.exit(1); });
