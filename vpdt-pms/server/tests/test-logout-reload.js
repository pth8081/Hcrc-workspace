// tests/test-logout-reload.js — đăng xuất/hết phiên thì trang tải lại, dữ liệu người trước không còn (v32.84).
// Chạy trang THẬT từ đầu (không qua launchPage vì phải kiểm chính việc tải lại); máy chủ giả bằng page.route.
'use strict';
const { startStaticServer, createRunner, assert, assertEqual } = require('./testHarness');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const PORT = 8997;
const A = { username: 'nva', name: 'Người A', dept: 'Nhân Sự', active: true, perms: { hrContractManage: true } };
const B = { username: 'nvb', name: 'Người B', dept: 'Kinh Doanh', active: true, perms: {} };

(async () => {
  const server = await startStaticServer(PORT);
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage(); // service worker làm page.route không bắt được request
  let session = null, logoutMode = 'OK', loads = 0;
  const alerts = [], logs = [];
  page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
  page.on('load', () => { loads++; });
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.endsWith('/api/auth/me')) return session ? json(200, session) : json(401, { error: 'Chưa đăng nhập' });
    if (url.endsWith('/api/auth/logout')) {
      if (logoutMode === 'DOWN') return route.abort();
      if (logoutMode === '500') return json(500, { error: 'lỗi' });
      const { username } = route.request().postDataJSON() || {};
      if (username && session && session.username !== username) return json(200, { ok: true, skipped: true });
      session = null; return json(200, { ok: true });
    }
    if (url.endsWith('/api/log')) { logs.push(route.request().postDataJSON().actionType); return json(200, { ok: true }); }
    if (url.endsWith('/api/data')) return session ? json(200, { users: [A, B] }) : json(401, { error: 'x' });
    return json(200, {});
  });
  const waitLoads = async (n) => { for (let i = 0; i < 100 && loads < n; i++) await page.waitForTimeout(50); await page.waitForTimeout(300); };
  const state = () => page.evaluate(() => ({
    user: currentUser && currentUser.username, contracts: (DB.laborContracts || []).length, marker: !!window.__marker,
    login: !document.getElementById('loginSection').classList.contains('hidden'),
    modal: !document.getElementById('hrpfDetailModal').classList.contains('hidden')
  }));
  const openAs = async (user) => {
    session = user; logoutMode = 'OK'; loads = 0; alerts.length = 0;
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.waitForFunction((u) => currentUser && currentUser.username === u && dataReady, user.username);
    await page.evaluate(() => { window.__marker = 1; DB.laborContracts = [{ id: 1, baseSalary: 99 }]; document.getElementById('hrpfDetailModal').classList.remove('hidden'); });
    loads = 0;
  };
  const run = createRunner();
  try {
    await run.run('Bấm Đăng Xuất: trang tải lại 1 lần, về màn đăng nhập, không còn dữ liệu và cửa sổ của người trước', async () => {
      await openAs(A);
      await page.evaluate(() => logout());
      await waitLoads(1);
      assertEqual(loads, 1);
      assertEqual(JSON.stringify(await state()), JSON.stringify({ user: null, contracts: 0, marker: false, login: true, modal: false }));
    });
    await run.run('Hết phiên (401): báo 1 lần rồi tải lại', async () => {
      await openAs(A);
      session = null;
      await page.evaluate(() => { handleSessionExpired(); handleSessionExpired(); });
      await waitLoads(1);
      assertEqual(loads, 1); assertEqual(alerts.length, 1); assert(alerts[0].includes('hết hạn'));
      assertEqual((await state()).contracts, 0);
    });
    for (const mode of ['DOWN', '500']) {
      await run.run(`Đăng xuất không tới được máy chủ (${mode}): hiện màn đăng nhập, không tải lại; người sau đăng nhập thì trang tải lại, vào sạch`, async () => {
        await openAs(A);
        logoutMode = mode;
        await page.evaluate(() => { document.getElementById('txtPass').value = 'mat-khau-A'; document.getElementById('hrSection').classList.remove('hidden'); });
        await page.evaluate(() => logout());
        await page.waitForTimeout(500);
        let s = await state();
        assertEqual(loads, 0, 'tải lại lúc này sẽ tự đăng nhập lại người cũ hoặc ra trang lỗi');
        assertEqual(s.user, null); assertEqual(s.login, true); assertEqual(s.modal, false, 'cửa sổ đang mở phải đóng');
        assertEqual(await page.evaluate(() => document.getElementById('txtPass').value), '', 'không để lại mật khẩu người trước');
        assertEqual(await page.evaluate(() => [...document.querySelectorAll('[id$="Section"]')].filter(e => e.id !== 'loginSection' && e.offsetParent).map(e => e.id).join()), '', 'không màn nào còn hiện');
        session = B;
        logs.length = 0;
        await page.evaluate((u) => { logSystemAction('USER_MGM', 'LOGIN_SUCCESS', 'x', 'SUCCESS', u.username); proceedAfterAuth(u); }, B);
        await waitLoads(1);
        await page.waitForFunction(() => currentUser && dataReady);
        s = await state();
        assertEqual(loads, 1); assertEqual(s.user, 'nvb'); assertEqual(s.contracts, 0); assertEqual(s.marker, false);
        assert(logs.includes('LOGIN_SUCCESS'), 'nhật ký đăng nhập không được mất khi trang tải lại');
      });
    }
    await run.run('Đăng xuất lúc mất mạng, có mạng lại thì tự đăng xuất ở máy chủ rồi tải lại', async () => {
      await openAs(A);
      logoutMode = 'DOWN';
      await page.evaluate(() => logout());
      await page.waitForTimeout(300);
      assertEqual(session && session.username, 'nva');
      logoutMode = 'OK';
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitLoads(1);
      assertEqual(session, null); assertEqual(loads, 1); assertEqual((await state()).user, null);
    });
    await run.run('Đăng xuất lỗi máy chủ (500) thì tự gửi lại sau vài giây; tab khác đã đăng nhập người khác thì không đá người đó', async () => {
      await openAs(A);
      logoutMode = '500';
      await page.evaluate(() => logout());
      await page.waitForTimeout(300);
      logoutMode = 'OK';
      for (let i = 0; i < 70 && session; i++) await page.waitForTimeout(100);
      assertEqual(session, null, 'đã tự gửi lại'); await waitLoads(1);
      await openAs(A);
      logoutMode = 'DOWN';
      await page.evaluate(() => logout()); await page.waitForTimeout(300);
      session = B; logoutMode = 'OK';
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await waitLoads(1);
      assertEqual(session && session.username, 'nvb', 'phiên của B ở tab khác còn nguyên');
    });
    await run.run('Người sau đang gõ mật khẩu thì không tải lại giữa chừng', async () => {
      await openAs(A);
      logoutMode = 'DOWN';
      await page.evaluate(() => logout()); await page.waitForTimeout(200);
      await page.evaluate(() => { document.getElementById('txtPass').value = 'dang-go'; });
      logoutMode = 'OK';
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForTimeout(600);
      assertEqual(session, null); assertEqual(loads, 0);
      assertEqual(await page.evaluate(() => document.getElementById('txtPass').value), 'dang-go');
      session = A; // chính A đăng nhập lại ở tab khác
      await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(400);
      assertEqual(session && session.username, 'nva', 'đã đăng xuất xong thì không gửi lại, không làm văng tab kia');
    });
    await run.run('Tab khác đã đăng nhập người khác: tab này tự tải lại vào đúng người mới', async () => {
      await openAs(A);
      await page.evaluate(() => sessionKeepAlivePing());
      await page.waitForTimeout(300);
      assertEqual(loads, 0, 'cùng người thì không tải lại');
      session = B;
      await page.evaluate(() => { sessionKeepAlivePing(); });
      await waitLoads(1);
      await page.waitForFunction(() => currentUser && dataReady);
      const s = await state();
      assertEqual(s.user, 'nvb'); assertEqual(s.contracts, 0);
    });
    await run.run('Chưa đăng nhập mà gọi logout (switchTab lúc chưa có phiên) thì không tải lại, tránh lặp vô hạn', async () => {
      session = null; logoutMode = 'OK';
      await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
      await page.waitForTimeout(300);
      loads = 0;
      await page.evaluate(() => { switchTab('dashboard'); logout(); });
      await page.waitForTimeout(700);
      assertEqual(loads, 0);
      session = B;
      await page.evaluate((u) => { window.__marker = 1; proceedAfterAuth(u); }, B); // đăng nhập bình thường, không tải lại thừa
      await page.waitForTimeout(500);
      assertEqual(loads, 0); assertEqual((await state()).user, 'nvb');
    });
  } finally { await browser.close(); server.close(); }
  run.summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
