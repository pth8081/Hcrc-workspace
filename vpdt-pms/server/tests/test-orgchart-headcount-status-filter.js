// tests/test-orgchart-headcount-status-filter.js — Playwright THẬT cho bộ lọc "📋 Báo Cáo Định Biên Nhân
// Sự" (ocHeadcountFilteredReport(), module-orgchart.js), qua 2 đợt yêu cầu người dùng:
//
// ĐỢT 1 (12/2026, kèm ảnh chụp màn hình thật): "khi nhân sự filter lấy theo trạng thái nào thì tất cả
// các dòng tổng sẽ là sub total có nghĩa là chỉ tính tổng trên trạng thái lọc. Ví dụ lọc học việc thì
// tổng các dòng cũng chỉ tính học việc thôi" -> thêm ô "Trạng Thái Nhân Sự" (#ocHeadcountFilterStatus).
//
// ĐỢT 2 (12/2026, SAU khi xem demo đợt 1, kèm ảnh chụp thật): "Filter theo chức danh và phòng ban đang
// không hiện sub total mà vẫn hiện tất cả. Filter theo trạng thái nhân sự đã hiện subtotal nhưng vẫn
// hiện các phòng/ban/siêu thị không có vị trí này... Filter theo mỗi ô ở trên thì chỉ tính sub total
// theo filter. Các phòng ban và siêu thị không có nội dung trong filter thì ẩn đi. Cả định biên và thực
// tế chỉ hiện thị phần lọc thay vì hiển thị all như hiện tại" -> MỞ RỘNG CẢ 4 Ô LỌC (Tìm Kiếm Nhanh/
// Phòng Ban/Vị Trí/Trạng Thái Nhân Sự) theo ĐÚNG 2 quy tắc:
//   (a) Vị trí KHÔNG khớp bộ lọc đang bật bị ẨN HẲN (kể cả khi statusKey đang lọc mà vị trí đó có số 0 ở
//       ĐÚNG trạng thái đang lọc — KHÁC hẳn đợt 1 vốn vẫn hiện dòng "0"); nhóm GROUP1/GROUP2 không còn vị
//       trí con nào khớp cũng ẨN HẲN (giữ nguyên từ đợt 1).
//   (b) Định Biên + Thực Tế (+ Chênh Lệch + mọi cột breakdown khác) ở MỌI dòng tổng (GROUP1/GROUP2/Công
//       Ty) được CỘNG DỒN LẠI chỉ từ các vị trí CÒN HIỂN THỊ sau lọc — không còn giữ nguyên tổng ĐẦY ĐỦ
//       chưa lọc như đợt 1 (đợt 1 chỉ đổi NỘI DUNG cột Thực Tế/Chênh Lệch, chưa đổi PHẠM VI cộng dồn).
//
// Dựng theo ĐÚNG khuôn tests/test-orgchart-headcount-filter-explain.js (standalone harness, stub
// window.fetch + DB tối thiểu) — report fixture có đủ breakdown fields NHẤT QUÁN giữa lá/GROUP1/GROUP2/
// root (tổng con = tổng cha, đúng cách lib/headcountReport.js thật cộng dồn), và CỐ TÌNH có vài vị trí
// với trạng thái/quota = 0 để kiểm được đúng việc ẨN.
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

  // REPORT fixture — breakdown NHẤT QUÁN theo cây (giống cách lib/headcountReport.js thật cộng dồn).
  // "Trưởng Khối" CỐ TÌNH có probation=0 (đang làm chính thức, không thử việc) -> phải bị ẨN khi lọc
  // "Đang thử việc", kéo theo Định Biên/Thực Tế subtotal của GROUP1 "Khối Vận Hành" + root KHÔNG được
  // cộng quota=1 của nó nữa.
  //   root: quota=100 actualTotal=90 probation=10(0+2+4+4) secondary=5 offboarding=3 onLeave=2 fullTime=70 partTime=10
  //   I  Khối Vận Hành: quota=50 actualTotal=45 probation=6(0+2+4)
  //     - Trưởng Khối: quota=1 actualTotal=1 probation=0 fullTime=1
  //     I.1 Phòng Kế Toán: quota=10 actualTotal=9 probation=2
  //       - Kế Toán Viên: quota=10 actualTotal=9 probation=2 secondary=1 fullTime=7
  //     I.2 Phòng Kinh Doanh: quota=39 actualTotal=35 probation=4
  //       - Nhân Viên Kinh Doanh: quota=39 actualTotal=35 probation=4 secondary=2 offboarding=2 onLeave=1 fullTime=27 partTime=4
  //   II Khối Hành Chính: quota=50 actualTotal=45 probation=4
  //     II.1 Phòng Nhân Sự: quota=50 actualTotal=45 probation=4
  //       - Chuyên Viên Nhân Sự: quota=50 actualTotal=45 probation=4 secondary=2 offboarding=1 onLeave=1 fullTime=35 partTime=6
  //   III Ban TGĐ (headcountSelfOnly=true — MỚI, theo lỗi agent review độc lập phát hiện: quota=1, CHỈ
  //     tính Vị Trí "Tổng Giám Đốc" trực thuộc, KHÔNG được cộng cả "Ban Con" (GROUP2 con, quota=5) dù Ban
  //     Con đang hiển thị khớp bộ lọc — đúng NHƯ server lib/headcountReport.js::ownAgg)
  //     - Tổng Giám Đốc: quota=1 actualTotal=1 probation=1 fullTime=1
  //     III.1 Ban Con (KHÔNG selfOnly): quota=5 actualTotal=5 probation=5
  //       - NV Ban Con: quota=5 actualTotal=5 probation=5 fullTime=5
  //   root CỘNG DỒN ĐẦY ĐỦ bất kể selfOnly (giống "agg" ở server, không phải "displayAgg"): +1(TGĐ)+5(NV
  //   Ban Con) so với 3 khối trên -> quota=106 actualTotal=96 probation=16 fullTime=76
  const REPORT = {
    rootLabel: 'Công Ty',
    rootStats: { quota: 106, actualTotal: 96, variance: 10, secondary: 5, offboarding: 3, onLeave: 2, fullTime: 76, partTime: 10, probation: 16 },
    rows: [
      { kind: 'GROUP1', sttLabel: 'I', label: 'Khối Vận Hành', quota: 50, actualTotal: 45, variance: 5, secondary: 3, offboarding: 2, onLeave: 1, fullTime: 35, partTime: 4, probation: 6 },
      { stt: 1, banPhong: 'Khối Vận Hành', banPhongBoPhan: 'Khối Vận Hành', boPhanNhom: '', chucDanh: 'Trưởng Khối', capBac: 'TK', maViTri: 'VT1', quota: 1, actualTotal: 1, variance: 0, secondary: 0, offboarding: 0, onLeave: 0, fullTime: 1, partTime: 0, probation: 0 },
      { kind: 'GROUP2', sttLabel: 'I.1', label: 'Phòng Kế Toán', quota: 10, actualTotal: 9, variance: 1, secondary: 1, offboarding: 0, onLeave: 0, fullTime: 7, partTime: 0, probation: 2 },
      { stt: 1, banPhong: 'Khối Vận Hành', banPhongBoPhan: 'Phòng Kế Toán', boPhanNhom: '', chucDanh: 'Kế Toán Viên', capBac: 'NV', maViTri: 'VT2', quota: 10, actualTotal: 9, variance: 1, secondary: 1, offboarding: 0, onLeave: 0, fullTime: 7, partTime: 0, probation: 2 },
      { kind: 'GROUP2', sttLabel: 'I.2', label: 'Phòng Kinh Doanh', quota: 39, actualTotal: 35, variance: 4, secondary: 2, offboarding: 2, onLeave: 1, fullTime: 27, partTime: 4, probation: 4 },
      { stt: 1, banPhong: 'Khối Vận Hành', banPhongBoPhan: 'Phòng Kinh Doanh', boPhanNhom: '', chucDanh: 'Nhân Viên Kinh Doanh', capBac: 'NV', maViTri: 'VT3', quota: 39, actualTotal: 35, variance: 4, secondary: 2, offboarding: 2, onLeave: 1, fullTime: 27, partTime: 4, probation: 4 },
      { kind: 'GROUP1', sttLabel: 'II', label: 'Khối Hành Chính', quota: 50, actualTotal: 45, variance: 5, secondary: 2, offboarding: 1, onLeave: 1, fullTime: 35, partTime: 6, probation: 4 },
      { kind: 'GROUP2', sttLabel: 'II.1', label: 'Phòng Nhân Sự', quota: 50, actualTotal: 45, variance: 5, secondary: 2, offboarding: 1, onLeave: 1, fullTime: 35, partTime: 6, probation: 4 },
      { stt: 1, banPhong: 'Khối Hành Chính', banPhongBoPhan: 'Phòng Nhân Sự', boPhanNhom: '', chucDanh: 'Chuyên Viên Nhân Sự', capBac: 'NV', maViTri: 'VT4', quota: 50, actualTotal: 45, variance: 5, secondary: 2, offboarding: 1, onLeave: 1, fullTime: 35, partTime: 6, probation: 4 },
      { kind: 'GROUP1', sttLabel: 'III', label: 'Ban TGĐ', quota: 1, actualTotal: 1, variance: 0, secondary: 0, offboarding: 0, onLeave: 0, fullTime: 1, partTime: 0, probation: 1, selfOnly: true },
      { stt: 1, banPhong: 'Ban TGĐ', banPhongBoPhan: 'Ban TGĐ', boPhanNhom: '', chucDanh: 'Tổng Giám Đốc', capBac: 'TGĐ', maViTri: 'VT5', quota: 1, actualTotal: 1, variance: 0, secondary: 0, offboarding: 0, onLeave: 0, fullTime: 1, partTime: 0, probation: 1 },
      { kind: 'GROUP2', sttLabel: 'III.1', label: 'Ban Con', quota: 5, actualTotal: 5, variance: 0, secondary: 0, offboarding: 0, onLeave: 0, fullTime: 5, partTime: 0, probation: 5, selfOnly: false },
      { stt: 1, banPhong: 'Ban TGĐ', banPhongBoPhan: 'Ban Con', boPhanNhom: '', chucDanh: 'NV Ban Con', capBac: 'NV', maViTri: 'VT6', quota: 5, actualTotal: 5, variance: 0, secondary: 0, offboarding: 0, onLeave: 0, fullTime: 5, partTime: 0, probation: 5 }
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
  async function fullBodyText() { return page.textContent('#orgChartHeadcountTableBody'); }
  function lastN(cells, n) { return cells.slice(cells.length - n); }

  // ===== 1) CHƯA lọc gì -> Định Biên/Thực Tế/Chênh Lệch mặc định (hành vi gốc, không đổi gì), đủ MỌI
  // dòng kể cả "Trưởng Khối" (probation=0) =====
  let bodyText = await fullBodyText();
  check('CHƯA lọc gì -> đủ cả 4 vị trí (kể cả "Trưởng Khối" dù probation=0)',
    ['Trưởng Khối', 'Kế Toán Viên', 'Nhân Viên Kinh Doanh', 'Chuyên Viên Nhân Sự'].every(s => bodyText.includes(s)));
  const rootCellsBefore = await getRowCells('Công Ty');
  const [quotaB, actualB, , , , , , , varianceB] = lastN(rootCellsBefore, 9);
  check('CHƯA lọc gì: dòng Công Ty hiện ĐÚNG Định Biên/Thực Tế/Chênh Lệch mặc định (106/96/10)',
    quotaB === '106' && actualB === '96' && varianceB === '10', `quota=${quotaB} actual=${actualB} variance=${varianceB}`);
  check('Banner cảnh báo lọc trạng thái CHƯA hiện (chưa chọn gì)', (await page.isVisible('#orgChartHeadcountStatusFilterNote')) === false);

  // ===== 2) Lọc "Đang thử việc" (probation) -> ĐÚNG ví dụ người dùng nêu ở ĐỢT 1 ("lọc học việc thì tổng
  // các dòng cũng chỉ tính học việc thôi") VÀ bổ sung ĐỢT 2 ("các phòng ban/siêu thị không có nội dung
  // trong filter thì ẩn đi" + "định biên cũng chỉ hiện phần lọc"):
  //   - "Trưởng Khối" (probation=0) phải ẨN HẲN (không còn hiện dòng "0" như đợt 1).
  //   - Định Biên subtotal của GROUP1 "Khối Vận Hành" KHÔNG còn cộng quota=1 của "Trưởng Khối" nữa
  //     (50 -> 49), root cũng giảm tương ứng (100 -> 99).
  await page.selectOption('#ocHeadcountFilterStatus', 'probation');
  await page.waitForTimeout(150);

  bodyText = await fullBodyText();
  check('Lọc "Đang thử việc" -> "Trưởng Khối" (probation=0) bị ẨN HẲN (ĐỢT 2, khác đợt 1 vẫn hiện dòng 0)',
    !bodyText.includes('Trưởng Khối'));
  check('Lọc "Đang thử việc" -> 3 vị trí CÓ probation>0 vẫn hiện đủ',
    ['Kế Toán Viên', 'Nhân Viên Kinh Doanh', 'Chuyên Viên Nhân Sự'].every(s => bodyText.includes(s)));

  const bannerVisible = await page.isVisible('#orgChartHeadcountStatusFilterNote');
  const bannerText = await page.textContent('#orgChartHeadcountStatusFilterNote');
  check('CÓ lọc "Đang thử việc" -> banner cảnh báo hiện ra, đúng nội dung (nhắc rõ CẢ ẨN vị trí không khớp)',
    bannerVisible && bannerText.includes('Đang thử việc') && bannerText.includes('ẩn'),
    `visible=${bannerVisible} text=${bannerText}`);

  const rootCellsAfter = await getRowCells('Công Ty');
  const [quotaA, actualA, , , , , , , varianceA] = lastN(rootCellsAfter, 9);
  check('Lọc "Đang thử việc": dòng Công Ty (root) -> Định Biên subtotal CHỈ cộng 5 vị trí còn hiển thị, CẢ nhánh "Ban TGĐ" (10+39+50+1+5=105, KHÔNG cộng quota=1 của "Trưởng Khối" đã ẩn), Thực Tế = tổng probation (2+4+4+1+5=16), Chênh Lệch = 105-16 = 89',
    quotaA === '105' && actualA === '16' && varianceA === '89', `quota=${quotaA} actual=${actualA} variance=${varianceA}`);

  const g1Cells = await getRowCells('Khối Vận Hành');
  const [g1Quota, g1Actual, , , , , , , g1Variance] = lastN(g1Cells, 9);
  check('Lọc "Đang thử việc": dòng nhóm GROUP1 "Khối Vận Hành" -> Định Biên subtotal CHỈ cộng Kế Toán Viên+Nhân Viên Kinh Doanh (10+39=49, KHÔNG cộng quota=1 của "Trưởng Khối" đã ẩn, KHÔNG phải 50 như trước), Thực Tế = 6 (2+4), Chênh Lệch = 49-6 = 43',
    g1Quota === '49' && g1Actual === '6' && g1Variance === '43', `quota=${g1Quota} actual=${g1Actual} variance=${g1Variance}`);

  const g2Cells = await getRowCells('Phòng Kế Toán');
  const [g2Quota, g2Actual, , , , , , , g2Variance] = lastN(g2Cells, 9);
  check('Lọc "Đang thử việc": dòng nhóm GROUP2 "Phòng Kế Toán" (chỉ 1 vị trí con, không bị ẩn gì) -> Định Biên=10 (không đổi), Thực Tế đổi thành 2 (không phải 9), Chênh Lệch = 10-2 = 8',
    g2Quota === '10' && g2Actual === '2' && g2Variance === '8', `quota=${g2Quota} actual=${g2Actual} variance=${g2Variance}`);

  const leafCells = await getRowCells('Kế Toán Viên');
  const [leafQuota, leafActual, , , , , , , leafVariance] = lastN(leafCells, 9);
  check('Lọc "Đang thử việc": dòng LÁ "Kế Toán Viên" -> Định Biên=10 (không đổi, số của riêng nó), Thực Tế đổi thành 2 (không phải 9), Chênh Lệch = 10-2 = 8',
    leafQuota === '10' && leafActual === '2' && leafVariance === '8', `quota=${leafQuota} actual=${leafActual} variance=${leafVariance}`);

  // ===== 3) Chọn lại "Tất cả" -> trở về ĐÚNG hành vi gốc (không ẩn gì, số liệu đầy đủ ban đầu) =====
  await page.selectOption('#ocHeadcountFilterStatus', '');
  await page.waitForTimeout(150);
  check('Chọn lại "Tất cả" -> banner cảnh báo ẨN lại', (await page.isVisible('#orgChartHeadcountStatusFilterNote')) === false);
  bodyText = await fullBodyText();
  check('Chọn lại "Tất cả" -> "Trưởng Khối" hiện LẠI (không còn bị ẩn)', bodyText.includes('Trưởng Khối'));
  const rootCellsReset = await getRowCells('Công Ty');
  const [quotaReset, actualReset, , , , , , , varianceReset] = lastN(rootCellsReset, 9);
  check('Chọn lại "Tất cả" -> dòng Công Ty TRỞ VỀ ĐÚNG Định Biên/Thực Tế/Chênh Lệch mặc định (106/96/10)',
    quotaReset === '106' && actualReset === '96' && varianceReset === '10', `quota=${quotaReset} actual=${actualReset} variance=${varianceReset}`);

  // ===== 4) ĐỢT 2: Lọc theo Phòng Ban = "Kế Toán" -> CHỈ còn "Kế Toán Viên" + nhóm cha "Khối Vận Hành"/
  // "Phòng Kế Toán", ẩn HẲN "Khối Hành Chính"/"Phòng Kinh Doanh" (rỗng sau lọc) -> Định Biên/Thực Tế của
  // "Khối Vận Hành" phải đổi thành ĐÚNG số của "Kế Toán Viên" (10/9), KHÔNG còn giữ nguyên tổng ĐẦY ĐỦ
  // 50/45 của cả khối như hành vi CŨ (lỗi người dùng báo lại) =====
  await page.fill('#ocHeadcountFilterDept', 'Kế Toán');
  await page.waitForTimeout(200);
  bodyText = await fullBodyText();
  check('Lọc Phòng Ban "Kế Toán" -> ẩn "Khối Hành Chính" (rỗng sau lọc)', !bodyText.includes('Khối Hành Chính'));
  check('Lọc Phòng Ban "Kế Toán" -> ẩn "Trưởng Khối"/"Nhân Viên Kinh Doanh" (không khớp từ khoá)',
    !bodyText.includes('Trưởng Khối') && !bodyText.includes('Nhân Viên Kinh Doanh'));
  const g1DeptFilterCells = await getRowCells('Khối Vận Hành');
  const [g1dQuota, g1dActual, , , , , , , g1dVariance] = lastN(g1DeptFilterCells, 9);
  check('Lọc Phòng Ban "Kế Toán": dòng "Khối Vận Hành" -> Định Biên/Thực Tế subtotal ĐỔI THÀNH đúng số "Kế Toán Viên" (10/9), KHÔNG còn giữ nguyên tổng đầy đủ cả khối (50/45) như hành vi CŨ',
    g1dQuota === '10' && g1dActual === '9' && g1dVariance === '1', `quota=${g1dQuota} actual=${g1dActual} variance=${g1dVariance}`);
  const rootDeptFilterCells = await getRowCells('Công Ty');
  const [rootdQuota, rootdActual] = lastN(rootDeptFilterCells, 9);
  check('Lọc Phòng Ban "Kế Toán": dòng Công Ty (root) -> Định Biên/Thực Tế subtotal cũng CHỈ còn đúng số "Kế Toán Viên" (10/9), không phải tổng toàn công ty (100/90)',
    rootdQuota === '10' && rootdActual === '9', `quota=${rootdQuota} actual=${rootdActual}`);
  await page.fill('#ocHeadcountFilterDept', '');
  await page.waitForTimeout(150);

  // ===== 5) ĐỢT 2: Kết hợp CẢ Phòng Ban + Trạng Thái cùng lúc — lọc Phòng Ban "Khối Vận Hành" (khớp cả 3
  // vị trí trong khối) + Trạng Thái "Đang thử việc" (ẩn thêm "Trưởng Khối" vì probation=0) -> chỉ còn
  // đúng "Kế Toán Viên" + "Nhân Viên Kinh Doanh", Định Biên subtotal = 10+39 = 49 =====
  await page.fill('#ocHeadcountFilterDept', 'Khối Vận Hành');
  await page.selectOption('#ocHeadcountFilterStatus', 'probation');
  await page.waitForTimeout(200);
  bodyText = await fullBodyText();
  check('Kết hợp lọc Phòng Ban "Khối Vận Hành" + Trạng Thái "Đang thử việc" -> còn đúng 2 vị trí (Kế Toán Viên + Nhân Viên Kinh Doanh), ẩn "Trưởng Khối" (probation=0) + ẩn "Chuyên Viên Nhân Sự" (khác phòng ban)',
    bodyText.includes('Kế Toán Viên') && bodyText.includes('Nhân Viên Kinh Doanh')
    && !bodyText.includes('Trưởng Khối') && !bodyText.includes('Chuyên Viên Nhân Sự'));
  const g1ComboCells = await getRowCells('Khối Vận Hành');
  const [g1cQuota, g1cActual] = lastN(g1ComboCells, 9);
  check('Kết hợp 2 bộ lọc: "Khối Vận Hành" -> Định Biên subtotal = 49 (10+39, đúng CẢ 2 điều kiện), Thực Tế = 6 (2+4)',
    g1cQuota === '49' && g1cActual === '6', `quota=${g1cQuota} actual=${g1cActual}`);
  await page.fill('#ocHeadcountFilterDept', '');
  await page.selectOption('#ocHeadcountFilterStatus', '');
  await page.waitForTimeout(150);

  // ===== 5b) HỒI QUY (do agent review độc lập phát hiện): lọc Phòng Ban = "Ban" khớp ĐỦ cả 2 vị trí dưới
  // "Ban TGĐ" (headcountSelfOnly=true) VÀ "Ban Con" (GROUP2 con, KHÔNG selfOnly) — nghĩa là bộ lọc này
  // KHÔNG loại bỏ vị trí nào trong nhánh "Ban TGĐ" cả. Dòng tổng "Ban TGĐ" (selfOnly) PHẢI VẪN giữ ĐÚNG
  // Định Biên=1 (CHỈ Tổng Giám Đốc, không được cộng thêm quota=5 của "Ban Con" dù đang hiển thị khớp) —
  // lỗi cũ (trước khi sửa field selfOnly) làm số này nhảy sai thành 6 (1+5). "Ban Con" (không selfOnly)
  // vẫn đúng Định Biên=5 như bình thường (chỉ có 1 vị trí con, không bị ảnh hưởng gì) =====
  await page.fill('#ocHeadcountFilterDept', 'Ban');
  await page.waitForTimeout(200);
  bodyText = await fullBodyText();
  check('Lọc Phòng Ban "Ban" -> khớp ĐỦ cả "Tổng Giám Đốc" + "NV Ban Con" (không loại vị trí nào trong nhánh Ban TGĐ)',
    bodyText.includes('Tổng Giám Đốc') && bodyText.includes('NV Ban Con'));
  const banTgdCells = await getRowCells('Ban TGĐ');
  const [banTgdQuota, banTgdActual] = lastN(banTgdCells, 9);
  check('HỒI QUY headcountSelfOnly: dòng "Ban TGĐ" (selfOnly=true) VẪN giữ ĐÚNG Định Biên=1/Thực Tế=1 (CHỈ Tổng Giám Đốc trực thuộc), KHÔNG được cộng thêm quota=5 của "Ban Con" dù đang hiển thị khớp bộ lọc (lỗi cũ sẽ ra 6)',
    banTgdQuota === '1' && banTgdActual === '1', `quota=${banTgdQuota} actual=${banTgdActual}`);
  const banConCells = await getRowCells('Ban Con');
  const [banConQuota, banConActual] = lastN(banConCells, 9);
  check('Dòng "Ban Con" (GROUP2, KHÔNG selfOnly) -> Định Biên=5/Thực Tế=5 như bình thường, không bị ảnh hưởng',
    banConQuota === '5' && banConActual === '5', `quota=${banConQuota} actual=${banConActual}`);
  await page.fill('#ocHeadcountFilterDept', '');
  await page.waitForTimeout(150);

  // ===== 6) Lọc ra 0 kết quả (status) -> thông báo rõ ràng, không phải bảng trống im lặng =====
  // Dùng Vị Trí "Không Tồn Tại" để chắc chắn 0 kết quả bất kể statusKey.
  await page.fill('#ocHeadcountFilterPosition', 'Không Tồn Tại Vị Trí Nào Như Vậy');
  await page.waitForTimeout(200);
  bodyText = await fullBodyText();
  check('Lọc Vị Trí không khớp gì -> hiện thông báo rõ ràng "Không có vị trí nào khớp"', bodyText.includes('Không có vị trí nào khớp'));
  await page.fill('#ocHeadcountFilterPosition', '');
  await page.waitForTimeout(150);

  // ===== 7) Đóng rồi mở lại modal -> ô "Trạng Thái Nhân Sự" tự reset về "Tất cả" (rỗng), không giữ lựa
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
