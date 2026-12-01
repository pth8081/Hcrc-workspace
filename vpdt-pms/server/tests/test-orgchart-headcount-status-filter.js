// tests/test-orgchart-headcount-status-filter.js — Playwright THẬT cho tính năng MỚI (12/2026, theo yêu
// cầu người dùng kèm ảnh chụp màn hình thật: "khi nhân sự filter lấy theo trạng thái nào thì tất cả các
// dòng tổng sẽ là sub total có nghĩa là chỉ tính tổng trên trạng thái lọc. Ví dụ lọc học việc thì tổng
// các dòng cũng chỉ tính học việc thôi") ở modal "📋 Báo Cáo Định Biên Nhân Sự":
//   - Ô mới "Trạng Thái Nhân Sự" (#ocHeadcountFilterStatus) — chọn 1 trong 6 breakdown (Full Time/Part
//     Time/Đang Thử Việc/Kiêm Nhiệm/Đang Bàn Giao Nghỉ Việc/Thai Sản-Nghỉ Ốm) — KHÁC 3 ô lọc còn lại
//     (không ẩn/hiện dòng nào), chỉ đổi 2 cột "Thực Tế"/"Chênh Lệch" ở MỌI dòng (lá + nhóm GROUP1/GROUP2 +
//     dòng Công Ty gốc) sang đọc ĐÚNG field breakdown tương ứng (đã cộng dồn sẵn theo cây từ
//     lib/headcountReport.js — không tính lại gì mới, chỉ đổi cột hiển thị).
//   - Banner cảnh báo (#orgChartHeadcountStatusFilterNote) hiện rõ đang lọc theo trạng thái nào.
//   - Chọn lại "Tất cả" -> trở về ĐÚNG hành vi cũ (Thực Tế/Chênh Lệch mặc định).
//
// Dựng theo ĐÚNG khuôn tests/test-orgchart-headcount-filter-explain.js (standalone harness, stub
// window.fetch + DB tối thiểu) — report fixture có đủ breakdown fields NHẤT QUÁN giữa lá/GROUP1/GROUP2/
// root (tổng con = tổng cha, đúng cách lib/headcountReport.js thật cộng dồn).
//
// Chạy: node server/tests/test-orgchart-headcount-status-filter.js
'use strict';
const path = require('path');
const http = require('http');
const fs = require('fs');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'
  }[ext] || 'application/octet-stream';
}
function startStaticServer(port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = path.join(PUBLIC_DIR, urlPath);
      if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
        res.writeHead(200, { 'Content-Type': contentType(filePath) });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS: ' + name); }
  else { fail++; console.log('FAIL: ' + name + (detail ? '\n      ' + detail : '')); }
}

async function main() {
  const PORT = 9960 + Math.floor(Math.random() * 100);
  const server = await startStaticServer(PORT);

  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err && err.message || err)));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });

  // REPORT fixture — breakdown NHẤT QUÁN theo cây (giống cách lib/headcountReport.js thật cộng dồn):
  // root = GROUP1("Khối Vận Hành") + GROUP1("Khối Hành Chính"); GROUP1("Khối Vận Hành") = leaf("Trưởng
  // Khối") + GROUP2("Phòng Kế Toán") + GROUP2("Phòng Kinh Doanh"); mỗi GROUP2 chỉ có đúng 1 leaf con nên
  // GROUP2 = leaf con của nó.
  const REPORT = {
    rootLabel: 'Công Ty',
    rootStats: { quota: 100, actualTotal: 90, variance: 10, secondary: 5, offboarding: 3, onLeave: 2, fullTime: 70, partTime: 10, probation: 10 },
    rows: [
      { kind: 'GROUP1', sttLabel: 'I', label: 'Khối Vận Hành', quota: 50, actualTotal: 45, variance: 5, secondary: 3, offboarding: 2, onLeave: 1, fullTime: 35, partTime: 4, probation: 6 },
      { stt: 1, banPhong: 'Khối Vận Hành', banPhongBoPhan: 'Khối Vận Hành', boPhanNhom: '', chucDanh: 'Trưởng Khối', capBac: 'TK', maViTri: 'VT1', quota: 1, actualTotal: 1, variance: 0, secondary: 0, offboarding: 0, onLeave: 0, fullTime: 1, partTime: 0, probation: 0 },
      { kind: 'GROUP2', sttLabel: 'I.1', label: 'Phòng Kế Toán', quota: 10, actualTotal: 9, variance: 1, secondary: 1, offboarding: 0, onLeave: 0, fullTime: 7, partTime: 0, probation: 2 },
      { stt: 1, banPhong: 'Khối Vận Hành', banPhongBoPhan: 'Phòng Kế Toán', boPhanNhom: '', chucDanh: 'Kế Toán Viên', capBac: 'NV', maViTri: 'VT2', quota: 10, actualTotal: 9, variance: 1, secondary: 1, offboarding: 0, onLeave: 0, fullTime: 7, partTime: 0, probation: 2 },
      { kind: 'GROUP2', sttLabel: 'I.2', label: 'Phòng Kinh Doanh', quota: 39, actualTotal: 35, variance: 4, secondary: 2, offboarding: 2, onLeave: 1, fullTime: 27, partTime: 4, probation: 4 },
      { stt: 1, banPhong: 'Khối Vận Hành', banPhongBoPhan: 'Phòng Kinh Doanh', boPhanNhom: '', chucDanh: 'Nhân Viên Kinh Doanh', capBac: 'NV', maViTri: 'VT3', quota: 39, actualTotal: 35, variance: 4, secondary: 2, offboarding: 2, onLeave: 1, fullTime: 27, partTime: 4, probation: 4 },
      { kind: 'GROUP1', sttLabel: 'II', label: 'Khối Hành Chính', quota: 50, actualTotal: 45, variance: 5, secondary: 2, offboarding: 1, onLeave: 1, fullTime: 35, partTime: 6, probation: 4 },
      { kind: 'GROUP2', sttLabel: 'II.1', label: 'Phòng Nhân Sự', quota: 50, actualTotal: 45, variance: 5, secondary: 2, offboarding: 1, onLeave: 1, fullTime: 35, partTime: 6, probation: 4 },
      { stt: 1, banPhong: 'Khối Hành Chính', banPhongBoPhan: 'Phòng Nhân Sự', boPhanNhom: '', chucDanh: 'Chuyên Viên Nhân Sự', capBac: 'NV', maViTri: 'VT4', quota: 50, actualTotal: 45, variance: 5, secondary: 2, offboarding: 1, onLeave: 1, fullTime: 35, partTime: 6, probation: 4 }
    ]
  };

  await page.evaluate((reportFixture) => {
    window.alert = () => {};
    window.confirm = () => true;
    window.prompt = () => '';

    const FAKE_VERSION = {
      id: 1, status: 'APPLIED', versionName: 'v1',
      nodes: [{ nodeId: 1, parentNodeId: null, nodeType: 'COMPANY', nodeName: 'Công Ty', displayOrder: 0 }]
    };
    window.fetch = async (url) => {
      const u = String(url);
      if (u === '/api/org-chart/versions') {
        return { ok: true, status: 200, json: async () => ({ versions: [{ id: 1, status: 'APPLIED', versionName: 'v1' }] }) };
      }
      if (u === '/api/org-chart/versions/1') {
        return { ok: true, status: 200, json: async () => ({ version: FAKE_VERSION }) };
      }
      if (/\/headcount-report$/.test(u)) {
        return { ok: true, status: 200, json: async () => reportFixture };
      }
      if (u === '/api/org-chart/kpi-flow') {
        return { ok: true, status: 200, json: async () => ({ rows: [] }) };
      }
      return { ok: true, status: 200, json: async () => ([]) };
    };

    Object.assign(DB, {
      depts: [], stores: [], cats: [], deptAbbrs: {}, docCatAbbrs: {}, contractTypeAbbrs: {},
      jobTitles: [], storeJobTitles: [], positionTypes: [], users: [
        { id: 1, username: 'admin', name: 'Quản Trị Viên Test', dept: 'Ban Giám Đốc', jobTitle: 'Admin', email: 'a@test.local', phone: '0900000000', perms: { admin: true, orgChartManage: true }, active: true, groupIds: [], permOverrides: null }
      ],
      workflows: [], quickApplyConfigs: [], deptWorkflows: {},
      docs: [], submissions: [], submissionApprovalGroups: [], submissionTypeDeptWorkflows: {}, submissionDeptWorkflows: {},
      contracts: [], contractApprovalGroups: [], contractApprovalDeptWorkflows: {}, contractManageDeptWorkflows: {},
      meetings: [], meetingRooms: [], meetingMinutes: [], meetingAttendeeTemplates: [],
      carDeptWorkflows: {}, carTypes: [], carPurposes: [], carVehicleTypes: [], carTaxiCompanies: [], carRegs: [],
      officeReqs: [], officeBuyDeptWorkflows: {}, officeFixDeptWorkflows: {},
      tasks: [], internalPosts: [], internalNewsCategories: [], internalShareCategories: [],
      trainingCategories: [], trainingDocuments: [], trainingClasses: [], trainingRegistrations: [],
      careerPaths: [], careerPathConfirmations: [], trainingTests: [], trainingTestSubmissions: [],
      trainingCourses: [], trainingPlans: [], onboardingPaths: [], onboardingProgress: [],
      recruitmentJobs: [], recruitmentReferrals: [], hrFeedback: [], sensitiveKeywords: [],
      paymentRequests: [], paymentDeptWorkflows: {}, formTemplates: {}, permGroups: [],
      vppExcludeGroups: [], vppExcludedJobTitles: [], workflowParticipatingDepts: [], workflowParticipatingPositions: [],
      pwaShortcutModules: [], itPriceMasterLists: [], itPriceDeptWorkflows: {}, itPriceTierWorkflows: {},
      uploadFileTypeConfig: {}, uploadSizeLimitConfig: {}, emailConfig: {}, systemLogs: [], externalApiKeys: [],
      vppRegistrations: [], vppDeptWorkflows: {}, vppPeriods: [], itPriceApprovals: [], itServiceRenewals: [], itSupportTickets: [],
      budgetEntries: [], budgetDeptWorkflows: {}, budgetTemplates: [], budgetPeriods: [],
      reportPeriods: [], reportEntries: [], licenses: [], licenseTypes: [],
      operationOrders: [], operationOrderStoreTierWorkflows: {}, operationOrderHOTierWorkflows: {},
      operationStoreOpenings: [], operationStoreOpenDeptWorkflows: {},
      operationRepairs: [], operationRepairDeptWorkflows: {},
      operationWorkItems: [], operationExecutionPeriods: [], orgChartManagerOverrides: {},
      uniformCatalog: [], itTicketCategories: [],
      _versions: {}
    });

    finishLogin(DB.users[0]);
  }, REPORT);

  await page.waitForTimeout(200);
  await page.evaluate(() => { switchTab('orgChart'); });
  await page.waitForTimeout(200);

  await page.evaluate(() => document.getElementById('btnOrgChartHeadcountReport').click());
  await page.waitForTimeout(300);
  check('Bấm nút mở được modal Báo Cáo Định Biên', await page.isVisible('#orgChartHeadcountModal'));

  await page.click('#btnToggleOrgChartHeadcountFilter');
  await page.waitForTimeout(100);
  check('Mở panel bộ lọc -> thấy ô "Trạng Thái Nhân Sự" mới', await page.isVisible('#ocHeadcountFilterStatus'));

  // getRowCells(needle) — trả về mảng text từng <td> của dòng khớp needle. Cấu trúc bảng: dòng
  // GROUP1/GROUP2/root dùng colspan="2" (15 <td>), dòng lá KHÔNG dùng colspan (16 <td>) — nhưng 9 cột
  // CUỐI (Định Biên, Thực Tế, Kiêm Nhiệm, Đang Bàn Giao, Thai Sản, Full Time, Part Time, Đang Thử Việc,
  // Chênh Lệch) LUÔN ở ĐÚNG 9 vị trí cuối bất kể loại dòng nào — dùng length-9 cho an toàn thay vì chỉ
  // số cố định.
  async function getRowCells(needle) {
    return page.evaluate((n) => {
      const rows = [...document.querySelectorAll('#orgChartHeadcountTableBody tr')];
      const row = rows.find(tr => tr.textContent.includes(n));
      if (!row) return null;
      return [...row.querySelectorAll('td')].map(td => td.textContent.trim());
    }, needle);
  }
  function lastN(cells, n) { return cells.slice(cells.length - n); }

  // ===== 1) CHƯA lọc trạng thái -> Thực Tế/Chênh Lệch mặc định (hành vi cũ, không đổi gì) =====
  const rootCellsBefore = await getRowCells('Công Ty');
  const [quotaB, actualB, , , , , , , varianceB] = lastN(rootCellsBefore, 9);
  check('CHƯA lọc trạng thái: dòng Công Ty hiện ĐÚNG Thực Tế mặc định (90) + Chênh Lệch mặc định (10)',
    actualB === '90' && varianceB === '10', `actual=${actualB} variance=${varianceB}`);
  check('Banner cảnh báo lọc trạng thái CHƯA hiện (chưa chọn gì)', (await page.isVisible('#orgChartHeadcountStatusFilterNote')) === false);

  // ===== 2) Lọc "Đang thử việc" (probation) -> ĐÚNG ví dụ người dùng nêu: "lọc học việc thì tổng các
  // dòng cũng chỉ tính học việc thôi" — Thực Tế của MỌI dòng tổng (root/GROUP1/GROUP2) + dòng lá đều đổi
  // sang đúng số "Đang thử việc" tương ứng, Chênh Lệch tính lại = Định Biên - số đó =====
  await page.selectOption('#ocHeadcountFilterStatus', 'probation');
  await page.waitForTimeout(150);

  const bannerVisible = await page.isVisible('#orgChartHeadcountStatusFilterNote');
  const bannerText = await page.textContent('#orgChartHeadcountStatusFilterNote');
  check('CÓ lọc "Đang thử việc" -> banner cảnh báo hiện ra, đúng nội dung',
    bannerVisible && bannerText.includes('Đang thử việc') && bannerText.includes('MỌI dòng'),
    `visible=${bannerVisible} text=${bannerText}`);

  const rootCellsAfter = await getRowCells('Công Ty');
  const [quotaA, actualA, , , , , , , varianceA] = lastN(rootCellsAfter, 9);
  check('Lọc "Đang thử việc": dòng Công Ty (root) -> Thực Tế đổi thành 10 (= probation gốc), Chênh Lệch = 100-10 = 90',
    quotaA === '100' && actualA === '10' && varianceA === '90', `quota=${quotaA} actual=${actualA} variance=${varianceA}`);

  const g1Cells = await getRowCells('Khối Vận Hành');
  const [, g1Actual, , , , , , , g1Variance] = lastN(g1Cells, 9);
  check('Lọc "Đang thử việc": dòng nhóm GROUP1 "Khối Vận Hành" -> Thực Tế đổi thành 6 (sub total CHỈ probation của nhóm này, không phải 45), Chênh Lệch = 50-6 = 44',
    g1Actual === '6' && g1Variance === '44', `actual=${g1Actual} variance=${g1Variance}`);

  const g2Cells = await getRowCells('Phòng Kế Toán');
  const [, g2Actual, , , , , , , g2Variance] = lastN(g2Cells, 9);
  check('Lọc "Đang thử việc": dòng nhóm GROUP2 "Phòng Kế Toán" -> Thực Tế đổi thành 2 (không phải 9), Chênh Lệch = 10-2 = 8',
    g2Actual === '2' && g2Variance === '8', `actual=${g2Actual} variance=${g2Variance}`);

  const leafCells = await getRowCells('Kế Toán Viên');
  const [, leafActual, , , , , , , leafVariance] = lastN(leafCells, 9);
  check('Lọc "Đang thử việc": dòng LÁ "Kế Toán Viên" -> Thực Tế đổi thành 2 (không phải 9), Chênh Lệch = 10-2 = 8',
    leafActual === '2' && leafVariance === '8', `actual=${leafActual} variance=${leafVariance}`);

  // ===== 3) Chọn lại "Tất cả" -> trở về ĐÚNG hành vi cũ =====
  await page.selectOption('#ocHeadcountFilterStatus', '');
  await page.waitForTimeout(150);
  check('Chọn lại "Tất cả" -> banner cảnh báo ẨN lại', (await page.isVisible('#orgChartHeadcountStatusFilterNote')) === false);
  const rootCellsReset = await getRowCells('Công Ty');
  const [, actualReset, , , , , , , varianceReset] = lastN(rootCellsReset, 9);
  check('Chọn lại "Tất cả" -> dòng Công Ty TRỞ VỀ ĐÚNG Thực Tế mặc định (90) + Chênh Lệch mặc định (10)',
    actualReset === '90' && varianceReset === '10', `actual=${actualReset} variance=${varianceReset}`);

  // ===== 4) Mở lại modal (giả lập đóng/mở lại) -> ô Trạng Thái phải reset về "Tất cả", KHÔNG giữ lựa
  // chọn lần trước (đúng quy ước reset bộ lọc mỗi lần MỞ LẠI modal đã có sẵn cho 3 ô kia) =====
  await page.selectOption('#ocHeadcountFilterStatus', 'fullTime');
  await page.waitForTimeout(100);
  await page.click('[data-op="closeOrgChartHeadcountModal"]');
  await page.waitForTimeout(100);
  await page.evaluate(() => document.getElementById('btnOrgChartHeadcountReport').click());
  await page.waitForTimeout(300);
  const statusValueAfterReopen = await page.inputValue('#ocHeadcountFilterStatus');
  check('Đóng rồi mở lại modal -> ô "Trạng Thái Nhân Sự" tự reset về "Tất cả" (rỗng), không giữ lựa chọn lần trước',
    statusValueAfterReopen === '', `value=${statusValueAfterReopen}`);

  check('KHÔNG có lỗi JS (pageerror) nào trong suốt quá trình thao tác THẬT', pageErrors.length === 0, JSON.stringify(pageErrors));

  await browser.close();
  server.close();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
}

main().catch(e => { console.error('💥 Lỗi test:', e); process.exitCode = 1; });
