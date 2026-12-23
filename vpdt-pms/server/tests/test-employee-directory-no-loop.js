// tests/test-employee-directory-no-loop.js — danh bạ nhân viên rỗng hoặc máy chủ lỗi thì màn hình không được gọi
// máy chủ lặp vô hạn (Hợp Đồng Lao Động, Công & Phép); Báo Cáo Kỳ Kiểm Kê dùng được dữ liệu dự phòng (v32.81).
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8997;

(async () => {
  const HR = { username: 'hr1', name: 'Nhân Sự', dept: 'Nhân Sự', active: true, perms: { hrContractManage: true, hrAttendanceManage: true, hrLeaveApprove: true, hrOnboardingManage: true } };
  const state = createMockState({ users: [HR], laborContracts: [{ id: 301, employeeCode: 'FE001', code: 'HD001', contractType: 'INDEFINITE', status: 'ACTIVE', startDate: '2024-01-01', endDate: '' }] });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();
  // mode: ERR = máy chủ lỗi 500, EMPTY = danh bạ trống, OK = có dữ liệu. Chặn cứng ở 50 lần để lỗi lặp không treo test.
  const setMode = (m) => page.evaluate((mode) => {
    window.__realFetch = window.__realFetch || window.fetch;
    window.__dirCalls = 0;
    window.fetch = async (url, opts) => {
      if (!String(url).includes('/employee-directory')) return window.__realFetch(url, opts);
      if (++window.__dirCalls > 50) return new Promise(() => {});
      if (mode === 'ERR') return new Response('{"error":"lỗi"}', { status: 500 });
      return new Response(JSON.stringify({ directory: mode === 'OK' ? [{ employeeCode: 'FE001', fullName: 'Trần Thử Nghiệm' }] : [] }), { status: 200 });
    };
  }, m);
  const calls = async () => { await page.waitForTimeout(400); return page.evaluate(() => window.__dirCalls); };
  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); }, HR);
    for (const mode of ['ERR', 'EMPTY']) {
      await run.run(`Hợp Đồng Lao Động (${mode}): mở màn chỉ gọi danh bạ 1 lần, bảng vẫn hiện`, async () => {
        await setMode(mode);
        await page.evaluate(async () => { await switchTab('hrContract'); });
        assertEqual(await calls(), 1);
        await page.evaluate(() => { renderHrContractTable(); renderHrContractTable(); });
        assertEqual(await calls(), 1, 'vẽ lại bảng không được gọi thêm');
        assert((await page.textContent('#hrContractSection')).includes('HD001'), 'bảng hợp đồng vẫn phải hiện');
      });
    }
    await run.run('Hợp Đồng Lao Động: máy chủ hết lỗi, mở lại màn thì hiện được Họ Tên', async () => {
      await setMode('OK');
      await page.evaluate(async () => { await switchTab('hrContract'); });
      assertEqual(await calls(), 1);
      assert((await page.textContent('#hrContractSection')).includes('Trần Thử Nghiệm'), 'phải hiện Họ Tên');
    });
    for (const [view, input, render] of [['MANAGE', 'hacMgrFilterEmployeeCode', 'renderHacManageAttendanceTable'], ['APPROVE', 'hacApproveFilterKeyword', 'renderHacApproveView']]) {
      for (const mode of ['ERR', 'EMPTY']) {
        await run.run(`Công & Phép ${view} (${mode}): tìm kiếm chỉ gọi danh bạ 1 lần`, async () => {
          await page.evaluate(async ([v, id]) => {
            await switchTab('hrAttendance');
            document.getElementById(id).value = '';
            setHrAttendanceView(v);
            await new Promise(r => setTimeout(r, 200)); // lượt tải của tab trước xong hẳn
          }, [view, input]);
          await setMode(mode);
          await page.evaluate(([v, id, fn]) => {
            window.__viewNow = activeHrAttendanceView;
            document.getElementById(id).value = 'abc';
            window[fn](); window[fn]();
          }, [view, input, render]);
          assertEqual(await page.evaluate(() => window.__viewNow), view, 'phải mở đúng tab con');
          assertEqual(await calls(), 1);
        });
      }
    }
    await run.run('Công & Phép: đổi tab con trong lúc danh bạ đang tải thì tab mới vẫn tìm được theo tên', async () => {
      await page.evaluate(() => {
        DB.leaveRequests = [{ id: 1, status: 'PENDING', employeeCode: 'FE001', reason: 'Việc nhà', createdAt: '2026-12-20T08:00:00Z' }];
        document.getElementById('hacApproveFilterKeyword').value = ''; document.getElementById('hacMgrFilterEmployeeCode').value = '';
        setHrAttendanceView('MANAGE');
      });
      await setMode('OK');
      await page.evaluate(() => {
        document.getElementById('hacMgrFilterEmployeeCode').value = 'Trần';
        renderHacManageAttendanceTable();
        document.getElementById('hacApproveFilterKeyword').value = 'Trần Thử';
        setHrAttendanceView('APPROVE');
      });
      await calls();
      assert((await page.textContent('#hacApproveLeaveBody')).includes('Việc nhà'), 'phải lọc ra đơn của Trần Thử Nghiệm');
    });
    await run.run('Danh bạ đã tải được thì lượt tải lỗi sau đó không làm mất', async () => {
      await setMode('ERR');
      const r = await page.evaluate(async () => {
        await loadHrcEmployeeDirectory(); await loadHacEmployeeDirectory();
        return [hrcEmployeeDirectoryCache.length, hacEmployeeDirectoryCache.length];
      });
      assertEqual(r.join(), '1,1');
    });
    await run.run('Duyệt Nghỉ Phép: tải lỗi, máy chủ hồi phục, bấm Làm Mới thì tìm được theo tên', async () => {
      await setMode('ERR');
      await page.evaluate(() => { hacEmployeeDirectoryCache = []; setHrAttendanceView('APPROVE'); });
      assertEqual(await calls(), 1);
      await setMode('OK');
      await page.evaluate(() => refreshHacApproveView());
      assertEqual(await calls(), 1);
      assert((await page.textContent('#hacApproveLeaveBody')).includes('Việc nhà'), 'phải lọc ra đơn của Trần Thử Nghiệm');
    });
    await run.run('Báo Cáo Kỳ Kiểm Kê: API báo cáo lỗi thì dùng dữ liệu đã tải sẵn, không hỏng màn', async () => {
      await page.evaluate(async () => { await Promise.all(Object.keys(MODULE_LOAD_GROUPS).filter(k => MODULE_LOAD_GROUPS[k].files.includes('module-baocaoquantri.js')).map(k => loadModuleGroup(k))); });
      const r = await page.evaluate(async () => {
        delete DB.stocktakeSessions; // dữ liệu giả của harness nạp mọi key qua nhóm lazy, máy chủ thật thì không
        await initDatabase();
        const loaded = Array.isArray(DB.stocktakeSessions);
        DB.stocktakeSessions = [{ id: 1, dept: 'Siêu Thị A', createdAt: '08:00:00 20/12/2026' }, { id: 2, dept: 'Siêu Thị B', createdAt: '08:00:00 20/12/2026' }];
        const real = window.fetch;
        window.fetch = async () => new Response('{}', { status: 500 });
        try { return { loaded, ids: (await REPORT_MODULE_CONFIGS.stocktakeSessions.getRecords('Siêu Thị A', '', '')).map(x => x.id) }; } finally { window.fetch = real; }
      });
      assertEqual(r.loaded, true, 'DB.stocktakeSessions phải được nạp lúc đăng nhập');
      assertEqual(r.ids.join(), '1');
    });
    await run.run('Onboarding/Offboarding: tải lỗi 1 lần, mở lại màn thì tải lại được, tải được rồi thì không gọi nữa', async () => {
      await setMode('ERR');
      await page.evaluate(async () => { await switchTab('hrLifecycle'); });
      assertEqual(await calls(), 1);
      await page.evaluate(() => { renderHrProcessList(); renderHrProcessList(); });
      assertEqual(await calls(), 1, 'vẽ lại danh sách không được gọi thêm');
      await setMode('OK');
      await page.evaluate(async () => { await switchTab('hrLifecycle'); });
      await page.evaluate(() => { for (let i = 0; i < 5; i++) setHrLifecycleView('LIST'); }); // bấm liên tục lúc đang tải
      assertEqual(await calls(), 1);
      assertEqual(await page.evaluate(() => hrpDirectoryCache.length), 1);
      await page.evaluate(async () => { await switchTab('hrLifecycle'); });
      assertEqual(await calls(), 1);
    });
  } finally { await browser.close(); server.close(); }
  run.summary();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
