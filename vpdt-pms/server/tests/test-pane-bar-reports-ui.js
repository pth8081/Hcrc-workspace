// tests/test-pane-bar-reports-ui.js — hàng tab con (PANE_GROUPS, core.js) ở module Báo Cáo, Mua Hàng → Báo Cáo,
// QLDA → Báo Cáo, Báo Cáo Nhân Sự và Cơ Cấu Tổ Chức → KPI (v32.69). Đặt SHOT_DIR để lưu ảnh.
// Chạy: node tests/test-pane-bar-reports-ui.js
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8996, SHOT = process.env.SHOT_DIR, WIDTH = Number(process.env.SHOT_WIDTH) || 1280;
const A = 'ST Sài Đồng', B = 'ST Phố Nối', HC = 'Phòng Hành Chính';
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const AD = { username: 'ad', name: 'Quản Trị', dept: HC, active: true, totpEnabled: true, email: 'ad@x.vn',
  perms: { admin: true, hrProfileManage: true, hrReportView: true, orgChartManage: true, rebateViewReport: true, operationRecordManageAll: true } };
const rec = (id, dept, status, extra) => ({ id, code: `HS-${id}`, dept, creator: 'ad', status, createdAt: '08:00:00 10/12/2026', history: [], ...extra });
const work = (id, sourceId, title, status, deadline) => ({ id, title, sourceType: 'OPERATION_STORE_OPENING', sourceId, parentWorkItemId: null, status, deadline: day(deadline), startDate: '', assignedTo: ['ad'], assignedToName: ['Quản Trị'], history: [] });
const state = createMockState({
  depts: [HC, A, B], stores: [A, B], users: [AD],
  docs: [rec(1, A, 'PENDING', { title: 'Quy trình nhập hàng' }), rec(2, B, 'APPROVED', { title: 'Nội quy' })],
  submissions: [rec(3, HC, 'APPROVED', { title: 'Tờ trình mua máy in' })],
  carRegs: [rec(4, A, 'APPROVED', { km: 40, startTime: '2026-12-10T08:00' })],
  officeReqs: [rec(5, B, 'APPROVED', { subType: 'MUA_BAN', amount: 12000000, title: 'Mua bàn ghế' })],
  contracts: [{ ...rec(6, HC), approvalStatus: 'APPROVED', amount: 90000000, endDate: day(200), title: 'Hợp đồng vệ sinh' }],
  tasks: [{ id: 7, title: 'Kiểm tra PCCC', status: 'DOING', sourceType: 'MANUAL', deadline: day(-2), createdAt: '08:00:00 10/12/2026', assignee: 'ad' }],
  operationStoreOpenings: [{ id: 91, code: 'MMST-91', storeName: 'Siêu Thị Long Biên', dept: HC, creator: 'ad', estimateStatus: 'APPROVED' }],
  operationWorkItems: [work(1, 91, 'Thi công điện nước', 'CHUA_BAT_DAU', -5), work(2, 91, 'Lắp kệ hàng', 'DANG_THUC_HIEN', 10)]
});
const MOCK = {
  '/api/purchasing/vendors': { items: [{ id: 1, vendorCode: 'NCC01', vendorName: 'Công ty Thực Phẩm Sạch' }] },
  '/api/purchasing/terms': { items: [{ id: 1, vendorId: 1, termCode: 'DK01', termType: 'VOLUME_REBATE', status: 'ACTIVE', includedInBas: true, tiers: [{ fromAmount: 100000000, ratePct: 1 }, { fromAmount: 900000000, ratePct: 2 }] }] },
  '/api/purchasing/calculations': { items: [
    { id: 2, termId: 1, vendorId: 1, termCode: 'DK01', periodStart: '2026-11-01', periodEnd: '2026-11-30', basisAmount: 500000000, rebateAmount: 5000000, calculatedByName: 'Quản Trị' },
    { id: 1, termId: 1, vendorId: 1, termCode: 'DK01', periodStart: '2026-10-01', periodEnd: '2026-10-31', basisAmount: 400000000, rebateAmount: 4000000, calculatedByName: 'Quản Trị' }] },
  '/api/purchasing/sync-logs': { items: [] },
  '/api/hr-profile/reports/dashboard': { totalActive: 320, byClassification: { HO: 60, STCH: 260 }, onLeave: 4, onboardingInProgress: 6, offboardingInProgress: 2, expiringSoonCount: 1, transfersInProbation: 3 },
  '/api/hr-profile/reports': { counts: { joiners: 1, leavers: 1, expiringSoon: 1 }, joiners: [{ employeeCode: 'BL3905', date: day(-3) }], leavers: [{ employeeCode: 'BL0252', date: day(-1) }],
    expiringSoon: [{ employeeCode: 'BL2625', code: 'HD-12', endDate: day(12) }], contractsByStatus: [{ employeeCode: 'BL2625', code: 'HD-12', status: 'ACTIVE' }] }
};

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  await page.evaluate((mock) => {
    const real = window.fetch;
    window.fetch = (u, o) => { const p = String(u).split('?')[0]; return mock[p] ? Promise.resolve(new Response(JSON.stringify(mock[p]))) : real(u, o); };
  }, MOCK);
  const open = async (tab, fn, arg) => {
    await page.evaluate(async ([u, t, f, a]) => {
      window.__resetCapture(); localStorage.removeItem('hws_panes'); paneRemembered = null;
      Object.values(PANE_GROUPS).forEach(g => { g.current = null; });
      await proceedAfterAuth(u); await switchTab(t); if (f) await window[f](a);
    }, [AD, tab, fn, arg]);
    await page.waitForTimeout(200);
  };
  const bar = id => page.$$eval(`#${id} button`, bs => bs.map(b => b.dataset.arg1 + (b.getAttribute('aria-current') ? '*' : '')).join(' '));
  const shown = root => page.$$eval(`#${root} [data-pane]`, els => [...new Set(els.filter(e => e.offsetParent).map(e => e.dataset.pane))].join(' '));
  const go = (group, k) => page.click(`[data-op="setPane"][data-arg0="${group}"][data-arg1="${k}"]`);
  const shot = async (sel, name) => {
    if (!SHOT) return;
    await page.evaluate(() => document.getElementById('approvalToastContainer')?.replaceChildren());
    await (await page.$(sel)).screenshot({ path: `${SHOT}/${name}.png` });
  };
  const walk = async (group, barId, root, keys, sel, name) => {
    assertEqual(await bar(barId), keys.map((k, i) => k + (i ? '' : '*')).join(' '), 'hàng tab con');
    for (const k of keys) {
      await go(group, k);
      assertEqual(await shown(root), k, `chỉ hiện khối ${k}`);
      await shot(sel, `${name}-${k}`);
    }
  };
  try {
    await run.run('Báo Cáo → Tổng Hợp: 4 tab con', async () => {
      await open('reports');
      await page.evaluate(() => selectReportsNavL1('SUMMARY'));
      await walk('reports', 'reportsPaneBar', 'reportsContent', ['OVERVIEW', 'APPROVAL', 'DEPT', 'FINANCE'], '#reportsSection', '1-tong-hop');
      await page.fill('#reportsFromDate', '2026-12-01');
      assertEqual(await shown('reportsContent'), 'FINANCE', 'đổi bộ lọc không nhảy tab con');
      await page.fill('#reportsFromDate', '');
    });
    await run.run('Báo Cáo từng module: tra cứu mở sẵn, đổi module giữ tab con, module không có phân tích riêng thì ẩn tab đó', async () => {
      const leaf = async k => { await page.evaluate(async x => { const l1 = REPORT_NAV_TREE.find(n => n.key === x || n.children?.some(c => c.key === x)); selectReportsNavL1(l1.key); if (l1.children) selectReportsNavL2(x); }, k); await page.waitForTimeout(150); };
      await leaf('contract');
      await walk('reports', 'reportsPaneBar', 'reportsContent', ['STATS', 'EXTRA', 'DETAIL'], '#reportsSection', '2-hop-dong');
      assert(await page.isVisible('#reportDetailResultsWrap'), 'bảng tra cứu mở sẵn');
      const n = await page.evaluate(async () => { // đặt lại bộ lọc rồi chuyển module ngay: dữ liệu về muộn không vẽ đè
        const c = REPORT_MODULE_CONFIGS.contract, real = c.getRecords; c.getRecords = async (...a) => { await new Promise(r => setTimeout(r, 150)); return real(...a); };
        resetReportDetailFilters('contract'); selectReportsNavL1('SUMMARY'); await new Promise(r => setTimeout(r, 300)); c.getRecords = real;
        return document.querySelectorAll('#reportsContent [data-pane="DETAIL"]').length;
      });
      assertEqual(n, 0, 'module cũ không vẽ đè lên Tổng Hợp');
      await leaf('contract'); await go('reports', 'DETAIL');
      await leaf('car');
      assertEqual(await bar('reportsPaneBar'), 'STATS DETAIL*');
      await go('reports', 'STATS');
      assertEqual(await shown('reportsContent'), 'STATS');
    });
    await run.run('Mua Hàng → Báo Cáo: 4 tab con, bộ lọc và thẻ tổng luôn hiện', async () => {
      await open('muaHang', 'setPurchasingSubTab', 'REPORT');
      await walk('mhReport', 'mhReportPaneBar', 'mhSubReport', ['DETAIL', 'BAS', 'TIER', 'TREND'], '#mhSubReport', '3-mua-hang');
      assert(await page.isVisible('#mhReportFrom') && await page.isVisible('#mhReportSummaryWrap'));
      assert((await page.innerText('#mhReportTrendWrap')).includes('01/11/2026 → 30/11/2026'), 'ngày dạng dd/mm/yyyy');
      await page.selectOption('#mhReportVendorFilter', '1');
      assertEqual(await shown('mhSubReport'), 'TREND', 'đổi bộ lọc không nhảy tab con');
    });
    await run.run('QLDA → Báo Cáo: 3 tab con', async () => {
      await open('vanHanh', 'setVanHanhSubTab', 'STORE');
      await page.evaluate(() => setOperationStoreSubTab('REPORT'));
      await walk('opStoreReport', 'opStoreReportPaneBar', 'opStoreReportPanel', ['OVERDUE', 'RECORDS', 'ITEMS'], '#opStoreReportPanel', '4-qlda');
      assert(await page.isVisible('[data-op="exportOperationStoreReportOverview"]'));
    });
    await run.run('Báo Cáo Nhân Sự → Tổng Quan: 3 tab con, bấm Xem lại giữ tab con; lỗi tải thì vẫn thấy thông báo', async () => {
      await open('hrReport');
      await walk('hrpfReport', 'hrpfReportPaneBar', 'hrpfReportSubOVERVIEW', ['OVERVIEW', 'STAFF', 'CONTRACT'], '#hrReportSection', '5-nhan-su');
      await page.click('[data-op="loadHrpfReports"]'); await page.waitForTimeout(100);
      assertEqual(await shown('hrpfReportSubOVERVIEW'), 'CONTRACT');
      await page.evaluate(async () => { const f = window.fetch; window.fetch = () => Promise.reject(new Error('mất mạng')); await loadHrpfReports(); window.fetch = f; });
      assert((await page.innerText('#hrpfReportSubOVERVIEW')).includes('⛔'), 'thấy lỗi');
    });
    await run.run('Cơ Cấu Tổ Chức → KPI: 2 tab con', async () => {
      await open('orgChart');
      await page.evaluate(() => { document.getElementById('orgChartSubTabsWrap').classList.remove('hidden'); setOrgChartSubTab('KPI'); });
      await walk('orgChartKpi', 'orgChartKpiPaneBar', 'orgChartKpiView', ['FLOWS', 'LOOKUP'], '#orgChartKpiView', '6-kpi');
    });
    await run.run('Mọi khối data-pane đều có tab con dẫn tới, không lỗi JS', async () => {
      const orphan = await page.evaluate(() => Object.entries(PANE_GROUPS).flatMap(([n, g]) => {
        const keys = Object.values(g.panes).flat().map(([k]) => k);
        return [...(document.getElementById(g.rootId)?.querySelectorAll('[data-pane]') || [])].filter(e => !e.dataset.pane.split(' ').every(k => keys.includes(k))).map(e => `${n}:${e.dataset.pane}`);
      }));
      assertEqual(orphan.length, 0, orphan.join());
      assertEqual(errs.length, 0, errs.join(' | '));
    });
  } finally { await browser.close(); server.close(); }
  const { failed } = run.summary() || {};
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
