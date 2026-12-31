// server/tests/testHarness.js
//
// Kiến trúc dùng chung cho toàn bộ test Playwright của bộ này (test-uniform.js, test-it-support.js,
// test-periodic-report.js). Không có SQL Server thật trong sandbox nên KHÔNG chạy được server.js thật
// (db.js require('mssql') + kết nối thật) — thay vào đó:
//
//   1. Phục vụ server/public/index.html qua 1 http.createServer tĩnh (chỉ đọc file, không route API
//      thật nào).
//   2. Chạy các module logic THẬT của server (lib/recordActions.js, lib/createValidation.js) ngay
//      trong tiến trình Node của bài test — 2 file này KHÔNG đụng DB (đọc kỹ đầu file lib/recordActions.js:
//      "file này không tự đọc DB, giữ đúng nguyên tắc chung"), toàn bộ tham số (user, item, danh sách
//      liên quan) đều do CALLER (ở đây là dispatcher bên dưới, thay cho routes/create.js + routes/
//      records.js thật) tự đọc rồi truyền vào — nên gọi thẳng được mà không cần DB thật.
//   3. Một "mock backend" giữ state (collections) trong bộ nhớ Node, lộ ra cho trang qua
//      page.exposeFunction('__apiDispatch', ...) — override window.fetch trong trang gọi thẳng hàm này
//      thay vì gọi mạng thật. Nhờ vậy toàn bộ luồng nghiệp vụ (quyền hạn, validate, state machine...)
//      chạy ĐÚNG code thật của server, chỉ có tầng lưu trữ là giả lập.
//
// Việc này khớp đúng NGUYÊN TẮC đã ghi trong lib/recordActions.js/lib/createValidation.js: các hàm ở
// đó vốn được thiết kế KHÔNG phụ thuộc DB, chỉ nhận dữ liệu qua tham số — nên dùng lại y nguyên để test
// là an toàn và trung thực với hành vi thật, không phải tự đoán lại logic nghiệp vụ.

const fs = require('fs');
const http = require('http');
const path = require('path');

const { HttpError } = require('../lib/httpErrors');
const uniformSlip = require('../lib/uniformSlip');
// Mock không khai Mã Điểm thì dùng '001' (server thật trả 400 — xem test-uniform-slip-codes.js).
const mockUniformSlipCtx = (state, dept) => ({
  storeCode: uniformSlip.resolveStoreSlipCode(state.storeExternalCodes, dept) || '001', employeeProfiles: state.employeeProfiles || [],
  usedCodes: [...state.uniformIssuances, ...state.uniformStockAdjustments].map(x => x.code).filter(Boolean)
});
const recordActions = require('../lib/recordActions');
const uniformReg = require('../lib/uniformCentralRegistration');
const { CREATE_MODULE_CONFIGS, validateAndPrepareCreate } = require('../lib/createValidation');
const { MODULE_CONFIGS: WF_MODULE_CONFIGS, applyWorkflowAction } = require('../lib/workflowEngine');
const { filterHrFeedbackForUser, sanitizeReportPeriodsForUser, filterHrProcessesForUser, filterOperationStoreOpeningsForUser, filterOperationRepairsForUser, filterUniformPeriodsForUser, filterUniformIssuancesForUser, filterUniformStockAdjustmentsForUser, filterUniformTransfersForUser, filterKiemKeShelfLocationsForUser, hasModuleAccessServer, MODULE_ACCESS_GATED_COLLECTIONS } = require('../lib/recordViewScope');
// Khối 0 cho đường tạo mới CHUNG (POST /api/create/:moduleKey) — mirror ĐÚNG
// COLLECTION_TO_MODULE_ACCESS_KEY thật (routes/create.js, đảo ngược MODULE_ACCESS_GATED_COLLECTIONS).
// LỖI MOCK đã vá (phát hiện khi viết test-uniform-registration-flow.js, kịch bản "Khối 0: tắt
// moduleAccess.uniform -> POST uniformStockIns/create bị chặn 403"): route generic '/api/create/:moduleKey'
// bên dưới trước đây gọi THẲNG validateAndPrepareCreate(), KHÔNG hề áp lớp chặn Khối 0 này như route
// thật — khiến MỌI test Khối 0 qua đường tạo mới chung (không riêng Đồng Phục) đều "giả pass"/"giả fail"
// (không phản ánh đúng việc route thật có chặn hay không). Route thật/production KHÔNG bị ảnh hưởng, đây
// thuần là lỗ hổng ở HARNESS TEST.
const COLLECTION_TO_MODULE_ACCESS_KEY_MOCK = Object.entries(MODULE_ACCESS_GATED_COLLECTIONS).reduce(
  (acc, [moduleAccessKey, collections]) => { for (const c of collections) acc[c] = moduleAccessKey; return acc; }, {}
);
const { aggregateSystemInventoryRowsByMaHang } = require('../lib/shelfInventoryAggregate');
const { computeEligibleUnregisteredUsers: computeVppEligibleUnregisteredUsers } = require('../lib/vppCatalog');

const WF_ACTION_MAP = { approve: 'APPROVE', reject: 'REJECT', 'request-info': 'REQUEST_INFO', 'request-changes': 'REQUEST_CHANGES' };

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// ===================== 1) Static server cho public/index.html =====================
function startStaticServer(preferredPort) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = path.join(PUBLIC_DIR, urlPath);
      if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('Forbidden'); }
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); return res.end('Not found'); }
        const ext = path.extname(filePath).toLowerCase();
        // .mjs/.wasm: thêm cho đợt "Đọc PDF Đơn Hàng tự động điền form" — demo/test cần nạp
        // public/vendor/pdfjs/pdf.mjs qua <script type="module"> thật (renderPdfProtected() cũng dùng),
        // trình duyệt ép kiểm tra MIME type nghiêm ngặt cho module script nên PHẢI đúng "text/javascript"
        // (application/octet-stream mặc định trước đây làm import thất bại) — thuần bổ sung, không đổi
        // hành vi mọi extension khác đã dùng trước đây.
        const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' }[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(preferredPort, '127.0.0.1', () => resolve(server));
  });
}

// ===================== 2) Mock backend (thay cho routes/create.js + routes/records.js thật) =====================
// state: toàn bộ "bảng" liên quan tới 3 module test (đủ field để lib/recordActions.js +
// lib/createValidation.js chạy đúng) — mỗi test file tự seed phần state nó cần, phần không dùng để
// mảng/obj rỗng cho an toàn (populateDropdowns()/renderXxx() ở client không vỡ vì undefined).
function createMockState(seed) {
  return Object.assign({
    depts: [], stores: [], cats: [], deptAbbrs: {}, jobTitles: [], permGroups: [], users: [],
    itPriceMasterLists: [], itPriceDeptWorkflows: {}, itPriceTierWorkflows: {}, itPriceWholesaleStoreMixedApprovalRules: [], nganhHangCatalog: [], workflows: [],
    uniformPeriods: [], uniformIssuances: [], uniformStockAdjustments: [], uniformTransfers: [], uniformCatalog: [],
    uniformStockIns: [], uniformRegPeriods: [], uniformRegistrations: [],
    itPriceApprovals: [], itSupportTickets: [], reportPeriods: [], reportEntries: [],
    // itTicketCategories: "Danh Mục" của #itTicketCategory (CORE_FIELD_MANIFEST.IT_TICKET, optionsKey) —
    // TRƯỚC ĐÂY <option> gõ cứng nên mock không cần seed gì, giờ đổ động từ đây (populateDropdowns() ->
    // populateItTicketCategorySelect()) nên PHẢI seed đủ else các test set `.value = 'HARDWARE'`/... sẽ
    // không khớp <option> nào (select rỗng), cùng đúng 5 giá trị mặc định ở defaults.js.
    itTicketCategories: [
      { key: 'HARDWARE', label: '🖥️ Phần cứng' }, { key: 'SOFTWARE', label: '💿 Phần mềm' },
      { key: 'NETWORK', label: '🌐 Mạng / Internet' }, { key: 'ACCOUNT', label: '🔑 Tài khoản / Đăng nhập' },
      { key: 'OTHER', label: '❓ Khác' }
    ],
    tasks: [],
    budgetTemplates: [], budgetPeriods: [], budgetEntries: [], budgetDeptWorkflows: {},
    licenses: [], licenseTypes: [],
    itServiceRenewals: [], itRenewalCategories: [],
    hrFeedback: [],
    // hrFeedbackCategories: "Chủ Đề" của hrFeedback.category (CORE_FIELD_MANIFEST.HR_FEEDBACK, optionsKey) —
    // TRƯỚC ĐÂY <option> gõ cứng nên mock không cần seed gì, giờ đổ động từ đây (populateDropdowns() ->
    // populateHrFeedbackCategorySelect()) nên PHẢI seed đủ else các test set `.value = 'BENEFITS'`/... sẽ
    // không khớp <option> nào (select rỗng), cùng đúng 4 giá trị mặc định ở defaults.js.
    hrFeedbackCategories: [
      { key: 'OTHER', label: '❓ Khác' }, { key: 'BENEFITS', label: '🎁 Chế độ / Phúc lợi' },
      { key: 'POLICY', label: '📋 Chính sách / Quy định' }, { key: 'SALARY', label: '💰 Lương / Thưởng' }
    ],
    // submissionPriorities/carPurposes/meetingRooms: 3 danh mục còn lại của đợt audit "form-fields-6" —
    // không module nào trong 3 module test dùng testHarness.js (Đồng Phục/Hỗ Trợ IT/Báo Cáo Định Kỳ)
    // chạm tới field liên quan, seed rỗng cho an toàn (khớp lý do "phần không dùng" ở đầu hàm).
    submissionPriorities: [], carPurposes: [], meetingRooms: [],
    // priceZones: "Vùng Giá Áp Dụng" (#itPriceRetailZone, Phê Duyệt Giá sub-tab Bán Lẻ) — bắt buộc chọn
    // khi RETAIL (đợt sau v21.5), PHẢI seed thật (khác carPurposes/meetingRooms ở trên) vì
    // test-it-support.js DÙNG testHarness.js NÀY và gọi submitItPriceApproval() thật cho sub-tab Bán Lẻ
    // rất nhiều lần — seed đúng 3 giá trị mặc định ở defaults.js để các kịch bản đó chọn được.
    priceZones: ['Miền Bắc', 'Miền Trung', 'Miền Nam'],
    operationOrders: [], operationOrderStoreTierWorkflows: {}, operationOrderHOTierWorkflows: {},
    operationStoreOpenings: [], operationStoreOpenDeptWorkflows: {},
    operationRepairs: [], operationRepairDeptWorkflows: {},
    operationWorkItems: [], operationExecutionPeriods: [],
    // hrProcesses/hrTaskTemplates (Nhân Sự > Onboarding/Offboarding v2) + storeJobTitles (nguồn tra cứu
    // employeeJobTitle khi employeePosType==='STORE') — xem lib/createValidation.js/lib/recordActions.js.
    hrProcesses: [], hrTaskTemplates: [], storeJobTitles: [],
    // stocktakeSessions ("📋 Kiểm Kê" Tab 1 "Kỳ Kiểm Kê", Phase 1 MVP 11/2026) — cùng khuôn
    // shelfLocations/shelfRecords (không có trong danh sách này, seed trực tiếp qua `seed` ở từng test
    // dùng tới) nhưng seed rỗng SẴN ở đây để test KHÔNG cần tự khai báo khi không liên quan, tránh lặp
    // lại đúng bug "key chưa seed" đã gặp ở defaults.js thật (shelfLocations/shelfRecords/
    // shelfStockThresholds).
    stocktakeSessions: [],
    // stocktakeUserAccess (Tab 8 Cấu Hình Người Dùng) / stocktakeCounts (Tab 2/3/4) — CÙNG lý do
    // stocktakeSessions ngay trên.
    stocktakeUserAccess: [], stocktakeCounts: [], stocktakeShelfConfirmations: [],
    // stocktakeShelfKiemSoatConfirmations (Tab 6 Xác Nhận Kiểm Soát riêng, 12/2026) — CÙNG lý do.
    stocktakeShelfKiemSoatConfirmations: [],
    // stocktakeShelfGomMaConfirmations (Tab 6 Xác Nhận Gom Mã riêng, MỚI 12/2026) — CÙNG lý do.
    stocktakeShelfGomMaConfirmations: [],
    // kiemKeShelfLocations (Tab 5, MỚI 12/2026 — danh mục quầy kệ RIÊNG của Kiểm Kê, tách khỏi
    // shelfLocations dùng chung Kiểm Soát Hàng Hóa) — seed rỗng SẴN (khác shelfLocations ở trên vốn CỐ Ý
    // không seed vì dùng chung 2 module) để test không liên quan không cần tự khai báo.
    kiemKeShelfLocations: [],
    // orgChartVersions — (11/2026, Onboarding Phòng Ban/Chức Danh ĐỔI SANG lấy từ Cơ Cấu Tổ Chức, xem
    // lib/createValidation.js/lib/recordActions.js) — mặc định rỗng (không có bản APPLIED nào) để test
    // không liên quan không cần tự khai báo; test nào có tạo/sửa Onboarding PHẢI tự seed qua
    // buildOrgChartFixture() (export cuối file) đúng {dept, jobTitle} dùng ở fixture, nếu không
    // extraValidate() mới sẽ luôn chặn "Không tìm thấy Vị Trí..." (không có bản APPLIED nào để khớp).
    orgChartVersions: []
  }, seed || {});
}

// buildOrgChartFixture(pairs) — (11/2026, hỗ trợ test Onboarding org-chart hard-block MỚI) — dựng 1 bản
// APPLIED tối giản gồm đúng các node DEPARTMENT/POSITION cần cho từng {dept, jobTitle} trong `pairs`, để
// orgChart.findPositionNodeForUser() khớp được — mirror đúng field thật addNode() sinh ra (xem
// lib/orgChart.js), KHÔNG cần gọi qua route admin thật. Mỗi dept lặp lại dùng CHUNG 1 node DEPARTMENT
// (dedupe theo dept, departmentRef = chính tên dept), mỗi {dept, jobTitle} có đúng 1 node POSITION riêng
// (requiresDept: true — Onboarding luôn cần đúng 1 Phòng Ban, khớp listOnboardingPositionOptions()).
function buildOrgChartFixture(pairs) {
  const nodes = [];
  let nextId = 1;
  const deptNodeIdByName = new Map();
  for (const { dept, jobTitle } of pairs) {
    if (!deptNodeIdByName.has(dept)) {
      const deptNodeId = nextId++;
      nodes.push({
        nodeId: deptNodeId, parentNodeId: null, nodeType: 'DEPARTMENT',
        nodeName: dept, departmentRef: dept, posType: null, jobTitle: null,
        requiresDept: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: false,
        positionKey: null, displayOrder: 0
      });
      deptNodeIdByName.set(dept, deptNodeId);
    }
    const posNodeId = nextId++;
    nodes.push({
      nodeId: posNodeId, parentNodeId: deptNodeIdByName.get(dept), nodeType: 'POSITION',
      nodeName: null, departmentRef: null, jobTitle, requiresDept: true, posType: null,
      jobGrade: null, headcountQuota: null, headcountSelfOnly: null,
      positionKey: `test-pos-${posNodeId}`, displayOrder: 0
    });
  }
  return { id: 'test-applied-v1', status: 'APPLIED', nodes };
}

// Bản mock của validateAndPrepareCreate()'s "appData" tham số — khớp đúng cách routes/create.js tự
// đọc thêm collection chéo tuỳ moduleKey (xem đầu file đó).
function buildAppDataForCreate(moduleKey, state) {
  const base = {
    stores: state.stores,
    itPriceMasterLists: state.itPriceMasterLists,
    itPriceDeptWorkflows: state.itPriceDeptWorkflows,
    // itPriceTierWorkflows: Bán Buôn (WHOLESALE) — bỏ quy trình theo phòng ban, chuyển theo 1 trong 4
    // mức Margin/Chiết Khấu cố định (mục B đợt sau) — resolveWfConfig() (lib/workflowEngine.js) đọc
    // thẳng map này qua appData khi item.priceType === 'WHOLESALE', y hệt cách itPriceDeptWorkflows
    // được đọc cho RETAIL ở trên.
    itPriceTierWorkflows: state.itPriceTierWorkflows,
    // itPriceWholesaleStoreMixedApprovalRules ("🏪 QT Giá Bán Buôn (Siêu Thị)", 10/2026) — CÙNG LÝ DO
    // operationOrderStoreMixedApprovalRules ngay dưới: thiếu field này ở whitelist appData sẽ khiến
    // resolveItPriceWholesaleStoreMixedApprovers() (lib/workflowEngine.js) luôn nhận undefined ->
    // approvers[] rỗng cho MỌI đề xuất WHOLESALE, dù state có seed đúng rule nào cũng vô tác dụng.
    itPriceWholesaleStoreMixedApprovalRules: state.itPriceWholesaleStoreMixedApprovalRules,
    // nganhHangCatalog ("Ngành Hàng Áp Dụng", đợt sau) — itPriceApprovals.extraValidate() đối chiếu
    // payload.nganhHang (WHOLESALE) với danh mục hệ thống này — thiếu field này ở whitelist sẽ khiến MỌI
    // đề xuất WHOLESALE bị chặn 400 "chưa chọn ngành hàng áp dụng hợp lệ" dù client đã chọn đúng.
    nganhHangCatalog: state.nganhHangCatalog,
    // priceZones: "Vùng Giá Áp Dụng" (RETAIL, đợt sau) — itPriceApprovals.extraValidate() đối chiếu
    // payload.priceZone với danh mục hệ thống này (mirror routes/create.js: getAllAppData() thật LUÔN có
    // sẵn mọi key AppData, ở đây liệt kê tường minh những gì module cần).
    priceZones: state.priceZones,
    workflows: state.workflows,
    uniformCatalog: state.uniformCatalog,
    // itTicketCategories: nguồn hợp lệ cho itSupportTickets.category (CORE_FIELD_MANIFEST.IT_TICKET,
    // optionsKey) — xem itSupportTickets.extraValidate ở lib/createValidation.js.
    itTicketCategories: state.itTicketCategories,
    // hrFeedbackCategories: nguồn hợp lệ cho hrFeedback.category (CORE_FIELD_MANIFEST.HR_FEEDBACK,
    // optionsKey, đợt audit "form-fields-6") — xem hrFeedback.extraValidate ở lib/createValidation.js.
    hrFeedbackCategories: state.hrFeedbackCategories,
    // Vận Hành > Siêu Thị > Danh mục đầu tư — ĐÃ BỎ HẲN phê duyệt (chủ ứng dụng xác nhận không có bước
    // duyệt nào ở đây, kể cả Dự toán) — MODULE_CONFIGS.operationStoreOpeningEstimate/operationRepairEstimate
    // đã xoá khỏi lib/workflowEngine.js, không còn 2 map cấu hình này nữa.
    // Vận Hành > Đơn Hàng (đợt "Tách Đơn Hàng Siêu Thị/HO") — resolveWfConfig() (MODULE_CONFIGS.operationOrders,
    // lib/workflowEngine.js) đọc thẳng 2 map này qua appData theo item.orderLocationType khi xử lý
    // /api/workflow/operationOrders/:id/:action (quy trình duyệt theo MỨC GIÁ TRỊ, TÁCH RIÊNG Siêu Thị/
    // HO — đã thay hẳn cho operationOrderDeptWorkflows theo phòng ban trước đây) VÀ khi
    // lib/recordActions.js isApproverForOperationOrderReceipt() tra lại đúng approver để gác "Nhập
    // Hàng"/"Hủy Nhập".
    operationOrderStoreTierWorkflows: state.operationOrderStoreTierWorkflows,
    operationOrderHOTierWorkflows: state.operationOrderHOTierWorkflows,
    // operationOrderStoreMixedApprovalRules (Quy Trình Hỗn Hợp, commit 2b7b569) — BUG THẬT đã sửa: thiếu
    // hẳn field này khiến resolveOperationOrderWorkflow() (lib/workflowEngine.js) luôn nhận
    // appData.operationOrderStoreMixedApprovalRules === undefined -> approvers[] rỗng cho MỌI đơn STORE,
    // dù test có seed đúng rule nào ở state cũng vô tác dụng (server luôn chặn 403 "Bạn không có quyền").
    // HO không dùng field này (giữ nguyên cơ chế tier cũ, đọc thẳng operationOrderHOTierWorkflows).
    operationOrderStoreMixedApprovalRules: state.operationOrderStoreMixedApprovalRules,
    // users — operationStoreOpenings/operationRepairs.extraValidate() cần để resolve "Người Phụ Trách"
    // qua resolveOperationPersonInChargeUsername() (Mục C); cũng chính là nguồn tra cứu
    // hrProcesses.extraValidate() dùng để xác thực employeeUsername (Nhân Sự > Offboarding v2) VÀ
    // directManagerUsername (cả 2 loại quy trình).
    users: state.users,
    // depts/jobTitles/storeJobTitles — hrProcesses.extraValidate() (Nhân Sự > Onboarding v2) cần để
    // kiểm tra employeeDept/employeeJobTitle hợp lệ theo đúng cascading HO/Siêu Thị (mirror
    // routes/create.js: getAllAppData() thật LUÔN có sẵn mọi key AppData, ở đây liệt kê tường minh những
    // gì module cần).
    depts: state.depts, jobTitles: state.jobTitles, storeJobTitles: state.storeJobTitles,
    // hrTaskTemplates — hrProcesses.extraValidate() cần để tự sinh tasks[] từ danh mục checklist chuẩn
    // ĐANG BẬT đúng processType lúc tạo quy trình (xem lib/createValidation.js).
    hrTaskTemplates: state.hrTaskTemplates,
    // orgChartVersions — (11/2026) hrProcesses.extraValidate() (CẢ tạo mới LẪN editHrProcess(), dùng
    // chung appData này) đối chiếu employeeDept/employeeJobTitle với bản APPLIED qua
    // orgChart.findPositionNodeForUser() — mirror routes/create.js: getAllAppData() thật LUÔN có sẵn.
    orgChartVersions: state.orgChartVersions
  };
  if (moduleKey === 'reportEntries') base.reportPeriods = state.reportPeriods;
  // uniformRegistrations cần tra cứu chéo sang uniformRegPeriods (kỳ đăng ký còn mở/danh mục mặt hàng
  // hợp lệ của kỳ) — mirror routes/create.js nhánh moduleKey === 'uniformRegistrations'.
  if (moduleKey === 'uniformRegistrations') base.uniformRegPeriods = state.uniformRegPeriods;
  // operationExecutionPeriods — extraValidate() cần tra cứu chéo hồ sơ nguồn (operationStoreOpenings/
  // operationRepairs) để kiểm tra estimateStatus đã APPROVED chưa, cùng lý do reportEntries ở trên —
  // mirror routes/create.js nhánh moduleKey === 'operationExecutionPeriods'.
  if (moduleKey === 'operationExecutionPeriods') {
    base.operationStoreOpenings = state.operationStoreOpenings;
    base.operationRepairs = state.operationRepairs;
  }
  return base;
}

// Khớp đúng ACTION_MAP các route POST /api/records/:module/:id/:action đã đọc ở routes/records.js —
// chỉ liệt kê đúng những action 3 module được giao dùng tới (Đồng Phục/Hỗ Trợ IT/Báo Cáo Định Kỳ).
function buildActionHandlers(state) {
  return {
    // ===== ĐỒNG PHỤC =====
    // (uniformPeriods:approve/reject/edit — tab "Kỳ Cấp Phát" cũ — đã GỠ HẲN cùng route thật, 12/2026)
    'uniformTransfers:reject': (u, item, body) => recordActions.rejectUniformTransfer(u, item, body),
    // Nhân viên tự xác nhận đã nhận đồng phục — mirror ĐÚNG routes/records.js POST
    // /uniformIssuances/:id/acknowledge, thiếu entry này khiến mock trả 400 "Mock chưa hỗ trợ hành động"
    // cho MỌI test có bước "nhân viên xác nhận nhận đồng phục" (phát hiện khi viết kịch bản đóng vai HC/
    // GD ST/NV end-to-end).
    'uniformIssuances:acknowledge': (u, item) => recordActions.acknowledgeUniformIssuance(u, item),
    // Nhân viên tự xác nhận đã TRẢ đồng phục bị thu hồi (12/2026, "Phiếu Thu Hồi Đồng Phục Từ Nhân
    // Viên") — mirror ĐÚNG entry uniformIssuances:acknowledge ngay trên.
    'uniformStockAdjustments:acknowledge': (u, item) => recordActions.acknowledgeUniformStockAdjustment(u, item, state.users),

    // ===== HỖ TRỢ IT — Phê Duyệt Giá =====
    'itPriceApprovals:apply': (u, item) => recordActions.applyPriceApproval(u, item),
    'itPriceApprovals:claim-apply': (u, item) => recordActions.claimPriceApply(u, item),
    'itPriceApprovals:release-apply-claim': (u, item) => recordActions.releasePriceApplyClaim(u, item),
    'itPriceApprovals:request-info': (u, item, body) => recordActions.requestPriceInfoFromIt(u, item, body),
    'itPriceApprovals:submit-supplement': (u, item, body) => recordActions.submitPriceSupplementFile(u, item, body, buildAppDataForCreate('itPriceApprovals', state)),
    'itPriceApprovals:request-emergency-reject': (u, item, body) => recordActions.requestItPriceEmergencyReject(u, item, body),
    'itPriceApprovals:approve-emergency-reject': (u, item) => recordActions.approveItPriceEmergencyReject(u, item),
    'itPriceApprovals:deny-emergency-reject': (u, item, body) => recordActions.denyItPriceEmergencyReject(u, item, body),

    // ===== HỖ TRỢ IT — Hỗ Trợ Yêu Cầu =====
    'itSupportTickets:claim': (u, item) => recordActions.claimItTicket(u, item),
    'itSupportTickets:update-status': (u, item, body) => recordActions.updateItTicketStatus(u, item, body),
    'itSupportTickets:comment': (u, item, body) => recordActions.addItTicketComment(u, item, body),
    'itSupportTickets:cancel': (u, item) => recordActions.cancelItTicket(u, item),
    'itSupportTickets:escalate': (u, item, body) => recordActions.escalateItTicket(u, item, body, state.users),
    'itSupportTickets:approve-escalation': (u, item) => recordActions.approveItTicketEscalation(u, item),
    'itSupportTickets:deny-escalation': (u, item, body) => recordActions.denyItTicketEscalation(u, item, body),

    // ===== BÁO CÁO ĐỊNH KỲ =====
    'reportPeriods:close': (u, item) => recordActions.closeReportPeriod(u, item),
    'reportPeriods:merge': (u, item, body) => recordActions.mergeReportPeriod(u, item, body && body.entryIds, state.reportEntries),
    'reportPeriods:mergeByTasks': (u, item, body) => recordActions.mergeReportPeriodByTasks(u, item, state.tasks, state.users, state.reportPeriods, body).period,
    'reportPeriods:compilation': (u, item, body) => recordActions.updateReportCompilation(u, item, body && body.slides),
    'reportPeriods:publish': (u, item) => recordActions.publishReportPeriod(u, item, state.reportEntries),
    'reportPeriods:extend': (u, item, body) => recordActions.extendReportPeriod(u, item, body),
    'reportEntries:return': (u, item, body) => recordActions.returnReportEntry(u, item, state.reportPeriods.find(p => p.id === item.periodId), body),
    // ===== CÔNG VIỆC (v33.45) =====
    'tasks:status': (u, item, body) => recordActions.updateTaskStatusAction(body, u, item),
    'tasks:return': (u, item, body) => recordActions.returnTask(body, u, item),
    'tasks:change-assigner': (u, item, body) => recordActions.changeTaskAssigner(body, u, item, state.users),
    'tasks:request-extension': (u, item, body) => recordActions.requestExtension(body, u, item),
    'itSupportTickets:change-approver': (u, item, body) => recordActions.changeItTicketApprover(u, item, body, state.users),
    'itSupportTickets:request-info': (u, item, body) => require('../lib/infoRequestModules').ask('itSupportTickets', u, item, body.comment, null, '10:00:00 29/12/2026'),
    'itSupportTickets:supplement': (u, item, body) => require('../lib/infoRequestModules').answer('itSupportTickets', u, item, body.answer, '10:05:00 29/12/2026'),
    'reportPeriods:unpublish': (u, item) => recordActions.unpublishReportPeriod(u, item),
    'reportEntries:submit': (u, item) => recordActions.submitReportEntry(u, item, state.reportPeriods.find(p => p.id === item.periodId)),
    'reportEntries:update': (u, item, body) => recordActions.updateReportEntryDraft(u, item, body, state.reportPeriods.find(p => p.id === item.periodId)),
    // Ghép file PDF thật (entryType==='PDF') — publishPdf THẬT SỰ đọc/ghi file dưới server/uploads/ (xem
    // lib/reportPdfMerge.js), hoạt động bình thường qua mock này vì đó là I/O đĩa trực tiếp (fs/path),
    // không phụ thuộc SQL Server — test-periodic-report-pdf.js tự chuẩn bị file PDF thật trong
    // server/uploads/ trước khi gọi các action này.
    'reportPeriods:mergePdf': (u, item, body) => recordActions.mergeReportPeriodPdf(u, item, body && body.entryIds, body && body.pages, state.reportEntries),
    'reportPeriods:publishPdf': (u, item) => recordActions.publishReportPeriodPdf(u, item, state.reportEntries),
    'reportPeriods:unpublishPdf': (u, item) => recordActions.unpublishReportPeriodPdf(u, item),

    // ===== GIẤY PHÉP =====
    'licenses:approve': (u, item) => recordActions.approveLicense(u, item),
    'licenses:reject': (u, item, body) => recordActions.rejectLicense(u, item, body),
    'licenses:set-renewing': (u, item, body) => recordActions.setLicenseRenewing(u, item, body),
    'licenses:revoke': (u, item, body) => recordActions.revokeLicense(u, item, body),
    'licenses:unrevoke': (u, item) => recordActions.unrevokeLicense(u, item),

    // ===== HỖ TRỢ IT — Gia Hạn Dịch Vụ CNTT =====
    'itServiceRenewals:edit': (u, item, body) => recordActions.editItServiceRenewal(u, item, body),
    'itServiceRenewals:renew': (u, item, body) => recordActions.renewItServiceRenewal(u, item, body),

    // ===== NHÂN SỰ — HCRC Đồng Hành (hỏi & đáp) =====
    'hrFeedback:respond': (u, item, body) => recordActions.respondToHrFeedback(u, item, body),
    'hrFeedback:mark-read': (u, item) => recordActions.markHrFeedbackRead(u, item),

    // ===== VẬN HÀNH > ĐƠN HÀNG > "Nhập Hàng"/"Hủy Nhập" (đợt "Báo Cáo + Nhập Hàng") — mirror ĐÚNG
    // routes/records.js POST /operationOrders/:id/receive-goods|cancel-receipt, gọi thẳng hàm thật ở
    // lib/recordActions.js (không tự đoán lại logic quyền/trạng thái nguồn) =====
    'operationOrders:receive-goods': (u, item) => recordActions.receiveOperationOrderGoods(u, item, buildAppDataForCreate('operationOrders', state)),
    'operationOrders:cancel-receipt': (u, item, body) => recordActions.cancelOperationOrderReceipt(u, item, body, buildAppDataForCreate('operationOrders', state)),

    // ===== NHÂN SỰ — Onboarding/Offboarding v2 (checklist theo giai đoạn) — mirror ĐÚNG
    // routes/records.js POST /hrProcesses/:id/complete-task|skip-task|reassign-task|cancel|attachments.
    // "edit" ("✏️ Sửa Quy Trình") KHÔNG nằm ở đây — xem registerHrProcessEditHandler() ngay dưới
    // buildActionHandlers() (cần side effect mutate state.employeeProfiles ngoài "item").
    // "create-it-ticket" KHÔNG nằm ở đây (xem nhánh riêng bên dưới trong dispatch chính) vì response cần
    // kèm thêm "ticket" vừa tạo, khác mọi action khác chỉ trả về đúng 1 "item".
    // (Đợt 4 — vá gap #1 Phần B) complete-task/skip-task giờ nhận thêm state.users để cổng người-kế-
    // nhiệm trong computeHrProcessProgress() hoạt động đúng trong test, cùng khuôn routes/records.js
    // thật (getFreshUser() luôn kèm sẵn users). "assign-successor" mirror ĐÚNG route mới cùng tên —
    // KHÔNG mô phỏng syncManagerUsernameOnSuccessorAssigned() ở đây (ghi vào state.users riêng, side
    // effect ngoài "item" — test nào cần kiểm tra managerUsername transfer tự gọi thẳng
    // recordActions.assignHrSuccessor() rồi áp dụng transfer thủ công, xem test-hr-lifecycle.js).
    'hrProcesses:complete-task': (u, item, body) => recordActions.completeHrTask(u, item, body, state.users),
    'hrProcesses:skip-task': (u, item, body) => recordActions.skipHrTask(u, item, body, state.users),
    'hrProcesses:reassign-task': (u, item, body) => recordActions.reassignHrTask(u, item, body, state.users),
    'hrProcesses:cancel': (u, item, body) => recordActions.cancelHrProcess(u, item, body),
    'hrProcesses:attachments': (u, item, body) => recordActions.addHrProcessAttachment(u, item, body),
    'hrProcesses:assign-successor': (u, item, body) => recordActions.assignHrSuccessor(u, item, body, state.users)
  };
}

// "✏️ Sửa Quy Trình" (MỚI, 11/2026, theo yêu cầu người dùng "hủy như này nó bị rác hồ sơ... có cho phép
// sửa để nó chạy tiếp đến lúc hoàn thành thì thôi") — mirror ĐÚNG routes/records.js POST
// /hrProcesses/:id/edit: gọi recordActions.editHrProcess() rồi tự đồng bộ employeeProfiles DRAFT đặt chỗ
// ngay trong state (mirror syncDraftProfileOnOnboardingEdited(), routes/records.js), vì side effect đó
// NẰM NGOÀI "item" — actionHandlers chung (dispatch chính) chỉ trả về đúng 1 "item" nên không gọi hàm
// thật của route được, phải tự mutate state.employeeProfiles trực tiếp ở đây (closure qua buildActionHandlers(state),
// cùng khuôn operationWorkItems:progress/accept ở trên).
// syncDraftProfileOnOnboardingEdited() (routes/records.js) — dùng chung cho CẢ 2 action
// "edit"/"sync-draft-profile" ngay dưới (route thật cũng gọi đúng 1 hàm này cho cả 2 route). Trả về
// {linked, blocked, blockedMessage} (khớp ĐÚNG hợp đồng hàm thật từ 12/2026 — xem chú thích
// LỖI ĐÃ VÁ ở routes/records.js::syncDraftProfileOnOnboardingEdited()): `linked` true nếu có
// backfill/relink hồ sơ Nháp (khớp "draftProfileSynced" route thật trả về); `blocked` true nếu hồ sơ
// Nháp (1 Mã Nhân Viên = 1 hồ sơ DUY NHẤT) ĐÃ có Chức Vụ/Phòng Ban CHÍNH THỨC của 1 quy trình KHÁC —
// mirror ĐÚNG lớp chắn mới, để test "real click"/HTTP mô phỏng qua harness này (không gọi HTTP thật)
// cũng bắt được regression nếu lớp chắn đó bị tắt/sai, không âm thầm cho qua như hành vi lỗi cũ.
function mockSyncDraftProfileOnOnboardingEdited(updated, u, state) {
  if (updated.processType !== 'ONBOARDING' || !updated.employeeCode) return { linked: false, blocked: false, blockedMessage: null };
  const employeeProfile = require('../lib/employeeProfile');
  state.employeeProfiles = state.employeeProfiles || [];
  const arr = state.employeeProfiles;
  let profile = arr.find(p => p.employeeCode === updated.employeeCode);
  // Mirror ĐÚNG lớp chắn thật (routes/records.js, đợt vá thứ 2) — chặn CẢ khi hồ sơ đã "mồ côi"
  // (processId=null) nhưng Phòng Ban/Chức Danh ĐÃ CAM KẾT (profile.dept/jobTitle) KHÔNG KHỚP với chính
  // Phòng Ban/Chức Danh quy trình đang đồng bộ tự khai (updated.employeeDept/employeeJobTitle) — phân
  // biệt đúng "dữ liệu của CHÍNH quy trình này" (khớp, relink bình thường kể cả hồ sơ mồ côi) với "dữ
  // liệu của NGƯỜI KHÁC" (không khớp, chặn), KHÔNG chặn oan người sở hữu thật quay lại đúng mã gốc.
  const belongsToOther = profile && profile.processId !== updated.id && (profile.positionKey || profile.dept)
    && (profile.dept !== updated.employeeDept || profile.jobTitle !== updated.employeeJobTitle);
  if (belongsToOther) {
    const blockedMessage = `Mã Nhân Viên "${updated.employeeCode}" đang gắn (hoặc từng gắn) Chức Vụ/Phòng Ban CHÍNH THỨC KHÔNG KHỚP với Phòng Ban/Chức Danh "${updated.employeeDept || ''} — ${updated.employeeJobTitle || ''}" của quy trình này${profile.processId ? ` (hồ sơ hiện đang thuộc quy trình #${profile.processId})` : ' (hồ sơ hiện không còn thuộc quy trình nào, nhưng vẫn còn dữ liệu Chức Vụ CŨ của người khác chưa dọn)'} — KHÔNG thể đồng bộ an toàn (sẽ hiện SAI Phòng Ban/Chức Danh cho "${updated.fullName || ''}"). Vui lòng đổi Mã Nhân Viên của quy trình này (qua "✏️ Sửa Quy Trình") sang 1 mã KHÁC, CHƯA từng được gán Chức Vụ nào, rồi thử Đồng Bộ lại — KHÔNG dùng lại đúng mã này.`;
    return { linked: false, blocked: true, blockedMessage };
  }
  const stale = arr.find(p => p.processId === updated.id && p.employeeCode !== updated.employeeCode && p.status === 'DRAFT');
  if (stale) { stale.processId = null; stale.onboardingQueueStatus = null; }
  if (!profile) {
    profile = employeeProfile.createDraftProfileForOnboarding(updated.employeeCode, u.username, u.name);
    arr.push(profile);
  }
  profile.processId = updated.id;
  if (profile.status === 'DRAFT') {
    profile.onboardingQueueStatus = 'PENDING';
    profile.onboardingQueueCancelReason = null; profile.onboardingQueueCancelledAt = null; profile.onboardingQueueCancelledBy = null;
    return { linked: true, blocked: false, blockedMessage: null };
  }
  return { linked: false, blocked: false, blockedMessage: null };
}

function registerHrProcessEditHandler(actionHandlers, state) {
  actionHandlers['hrProcesses:edit'] = (u, item, body) => {
    const appData = buildAppDataForCreate('hrProcesses', state);
    appData.hrProcesses = state.hrProcesses;
    appData.employeeProfiles = state.employeeProfiles || [];
    const updated = recordActions.editHrProcess(u, item, body, appData);
    mockSyncDraftProfileOnOnboardingEdited(updated, u, state); // fire-and-forget, cùng khuôn route thật
    return updated;
  };
}


// Mirror ĐÚNG syncOperationWorkItemAncestors() (routes/records.js) — đệ quy tính lại trạng thái từng
// cấp cha lên tới gốc ngay trong state.operationWorkItems (mock không có SQL Server thật để lock/đọc
// lại như route thật, nhưng cùng logic recordActions.computeParentWorkItemStatus()).
function syncOperationWorkItemAncestorsInState(state, parentWorkItemId) {
  let currentParentId = parentWorkItemId;
  while (currentParentId != null) {
    const parent = state.operationWorkItems.find(w => w.id === currentParentId);
    if (!parent) break;
    const children = state.operationWorkItems.filter(w => w.parentWorkItemId === currentParentId);
    const newStatus = recordActions.computeParentWorkItemStatus(children);
    if (newStatus === parent.status) break;
    parent.status = newStatus;
    // Mirror routes/records.js syncOperationWorkItemAncestors() — completedAt cho cha cascade tự động
    // (đợt sửa theo phản hồi người dùng, correction 1 — cha "hoàn thành" cũng cần mốc này).
    if (newStatus === 'DANG_NGHIEM_THU' && !parent.completedAt) parent.completedAt = new Date().toLocaleString('vi-VN');
    currentParentId = parent.parentWorkItemId;
  }
}

// dispatch(method, url, bodyStr, username) -> { status, body } — khớp hình dạng { ok, item?, error? }
// mà index.html thật sự đọc lại (callCreateAction()/callRecordAction() ở public/index.html).
function createDispatcher(state) {
  const actionHandlers = buildActionHandlers(state);
  registerHrProcessEditHandler(actionHandlers, state);
  // Overhaul quyền Vận Hành > Siêu Thị: tra sourceRecord (operationStoreOpenings/operationRepairs) đúng
  // 1 work item — mirror getOperationWorkItemSourceRecord() (routes/records.js) — dùng CHUNG cho
  // progress/accept (override "toàn quyền quản lý hồ sơ") mà KHÔNG cache, cùng lý do route thật.
  function sourceRecordForWorkItem(item) {
    const sourceCollection = item.sourceType === 'OPERATION_REPAIR' ? 'operationRepairs' : 'operationStoreOpenings';
    return (state[sourceCollection] || []).find(r => r.id === item.sourceId);
  }
  actionHandlers['operationWorkItems:progress'] = (u, item, body) => {
    const children = state.operationWorkItems.filter(w => w.parentWorkItemId === item.id);
    const sourceRecord = sourceRecordForWorkItem(item);
    // VHST-5: itemsForSource (toàn bộ work item cùng sourceType/sourceId) — mirror route thật (routes/
    // records.js POST /operationWorkItems/:id/progress truyền "all") cho cổng chặn "🔗 Liên kết" ở
    // updateOperationWorkItemProgress().
    const itemsForSource = state.operationWorkItems.filter(w => w.sourceType === item.sourceType && w.sourceId === item.sourceId);
    const updated = recordActions.updateOperationWorkItemProgress(u, item, children, body && body.status, body && body.note, sourceRecord, itemsForSource);
    syncOperationWorkItemAncestorsInState(state, updated.parentWorkItemId);
    return updated;
  };
  // VHST-5: "🔗 Liên kết" — mirror ĐÚNG route thật (routes/records.js POST /operationWorkItems/:id/dependencies).
  actionHandlers['operationWorkItems:dependencies'] = (u, item, body) => {
    const sourceRecord = sourceRecordForWorkItem(item);
    const itemsForSource = state.operationWorkItems.filter(w => w.sourceType === item.sourceType && w.sourceId === item.sourceId);
    const hasChildren = state.operationWorkItems.some(w => w.parentWorkItemId === item.id);
    return recordActions.setOperationWorkItemDependencies(u, item, body || {}, itemsForSource, hasChildren, sourceRecord);
  };
  actionHandlers['operationWorkItems:accept'] = (u, item, body) => {
    const children = state.operationWorkItems.filter(w => w.parentWorkItemId === item.id);
    const sourceRecord = sourceRecordForWorkItem(item);
    const updated = recordActions.acceptOperationWorkItem(u, item, children, body || {}, sourceRecord);
    if (updated.status === 'DA_NGHIEM_THU') syncOperationWorkItemAncestorsInState(state, updated.parentWorkItemId);
    return updated;
  };
  // startOperationExecutionPeriod() nay cần sourceRecord (Overhaul quyền — canManageOperationRecord())
  // — mirror route thật (routes/records.js POST /operationExecutionPeriods/:id/start).
  actionHandlers['operationExecutionPeriods:start'] = (u, item) => {
    const sourceCollection = item.sourceType === 'OPERATION_REPAIR' ? 'operationRepairs' : 'operationStoreOpenings';
    const sourceRecord = (state[sourceCollection] || []).find(r => r.id === item.sourceId);
    return recordActions.startOperationExecutionPeriod(u, item, sourceRecord);
  };
  // editOperationWorkItem() nhận thêm users (resolve assignedTo[]) + sourceRecord (Overhaul quyền: toàn
  // quyền quản lý hồ sơ, KHÔNG còn mở rộng theo "Người Phụ Trách" nữa) — mirror ĐÚNG route thật
  // (routes/records.js POST /operationWorkItems/:id/edit, tự tra sourceRecord qua item.sourceType/sourceId).
  // hasChildren (VHST-4, Ngày bắt đầu/Tần suất cập nhật tiến độ — CHỈ việc LÁ) — mirror ĐÚNG route thật
  // (routes/records.js POST /operationWorkItems/:id/edit, tự đối chiếu parentWorkItemId của toàn bộ
  // work item cùng nguồn với item.id).
  actionHandlers['operationWorkItems:edit'] = (u, item, body) => {
    const sourceRecord = sourceRecordForWorkItem(item);
    const hasChildren = state.operationWorkItems.some(w => w.parentWorkItemId === item.id);
    return recordActions.editOperationWorkItem(u, item, body || {}, state.users, sourceRecord, hasChildren);
  };
  // "🔁 Giao Lại" (MỚI, 11/2026) — mirror ĐÚNG route thật (routes/records.js POST
  // /operationWorkItems/:id/reassign), xem lib/recordActions.js reassignOperationWorkItem().
  actionHandlers['operationWorkItems:reassign'] = (u, item, body) => {
    const sourceRecord = sourceRecordForWorkItem(item);
    return recordActions.reassignOperationWorkItem(u, item, body || {}, state.users, sourceRecord);
  };
  // "💰 Giá trị đầu tư/hợp đồng" (C2) — mirror ĐÚNG route thật (routes/records.js POST
  // /operationWorkItems/:id/contract), xem lib/recordActions.js updateOperationWorkItemContract(). Thiếu
  // handler này (cùng lớp gap với operationRepairs:update ở trên) khiến test-operation-vhst-uibugfix.js/
  // test-operation-repair-edit-modal-and-title.js không thể viết kịch bản bấm nút thật cho "💰" trước đây.
  actionHandlers['operationWorkItems:contract'] = (u, item, body) => {
    const sourceRecord = sourceRecordForWorkItem(item);
    return recordActions.updateOperationWorkItemContract(u, item, body || {}, sourceRecord);
  };
  // operationStoreOpenings/operationRepairs:update (cơ chế "Sửa & Gửi Lại Bổ Sung" CŨ, editOperationStoreOpeningDraft()/
  // editOperationRepairDraft()) ĐÃ BỊ XOÁ khỏi đây — không còn tồn tại cho 2 collection này (Mục H, 60c473b).
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "ấn nút lưu... ko khả dụng": root cause THẬT là CSP-delegation,
  // nhưng lúc điều tra bằng Playwright phát hiện THÊM 1 gap: action "update" đã được TÁI SỬ DỤNG cho A3
  // "✏️ Sửa Đề Xuất" (updateOperationRepairDetails(), KHÁC HẲN cơ chế DRAFT cũ đã xoá ở trên — route thật
  // POST /operationRepairs/:id/update, routes/records.js) nhưng CHƯA TỪNG được mirror vào đây, khiến MỌI
  // test Playwright thật đi qua nút "💾 Lưu Thay Đổi" đều gặp lỗi mock "Mock chưa hỗ trợ hành động" dù
  // code thật (route + CSP delegation) đã đúng — xem test-operation-repair-edit-modal-and-title.js.
  actionHandlers['operationRepairs:update'] = (u, item, body) => {
    const workItems = state.operationWorkItems.filter(w => w.sourceType === 'OPERATION_REPAIR' && w.sourceId === item.id);
    return recordActions.updateOperationRepairDetails(u, item, body || {}, workItems);
  };
  // A2 mirror cho operationStoreOpenings ("Mở Mới", 11/2026) + operationRepairs:cancel (gap TRƯỚC ĐÓ
  // chưa từng mirror — cancelOperationRecord() đã generic theo sourceType từ lâu, chỉ thiếu wiring vào
  // mock này) — mirror ĐÚNG route thật (routes/records.js POST /operation<Repairs|StoreOpenings>/:id/cancel).
  actionHandlers['operationRepairs:cancel'] = (u, item) => {
    const workItems = state.operationWorkItems.filter(w => w.sourceType === 'OPERATION_REPAIR' && w.sourceId === item.id);
    return recordActions.cancelOperationRecord(u, item, 'OPERATION_REPAIR', workItems);
  };
  actionHandlers['operationStoreOpenings:cancel'] = (u, item) => {
    const workItems = state.operationWorkItems.filter(w => w.sourceType === 'OPERATION_STORE_OPENING' && w.sourceId === item.id);
    return recordActions.cancelOperationRecord(u, item, 'OPERATION_STORE_OPENING', workItems);
  };
  // E3 (11/2026, "Mở Mới" Sửa Đề Xuất) — mirror ĐÚNG route thật (routes/records.js POST
  // /operationStoreOpenings/:id/update), xem lib/recordActions.js updateOperationStoreOpeningDetails().
  actionHandlers['operationStoreOpenings:update'] = (u, item, body) => {
    const workItems = state.operationWorkItems.filter(w => w.sourceType === 'OPERATION_STORE_OPENING' && w.sourceId === item.id);
    return recordActions.updateOperationStoreOpeningDetails(u, item, body || {}, workItems, state.users);
  };
  // confirmOperationUse() nay nhận thêm sourceType tường minh (Overhaul quyền — canManageOperationRecord()
  // không tự suy luận ngược từ sourceRecord) — mirror ĐÚNG route thật.
  actionHandlers['operationStoreOpenings:confirm-use'] = (u, item) => {
    const items = state.operationWorkItems.filter(w => w.sourceType === 'OPERATION_STORE_OPENING' && w.sourceId === item.id);
    return recordActions.confirmOperationUse(u, item, items, 'OPERATION_STORE_OPENING');
  };
  actionHandlers['operationRepairs:confirm-use'] = (u, item) => {
    const items = state.operationWorkItems.filter(w => w.sourceType === 'OPERATION_REPAIR' && w.sourceId === item.id);
    return recordActions.confirmOperationUse(u, item, items, 'OPERATION_REPAIR');
  };

  // VPP — "✏️ Sửa Kỳ" + "🔓 Mở Lại Kỳ" (12/2026) — mirror ĐÚNG 2 route thật (routes/records.js POST
  // /vppPeriods/:id/update|reopen), xem lib/recordActions.js updateVppPeriod()/reopenVppPeriod().
  actionHandlers['vppPeriods:close'] = (u, item) => recordActions.closeVppPeriod(u, item);
  actionHandlers['vppPeriods:update'] = (u, item, body) => recordActions.updateVppPeriod(u, item, body || {}, state.formTemplates);
  actionHandlers['vppPeriods:reopen'] = (u, item, body) => recordActions.reopenVppPeriod(
    u, item, body && body.newEndDate, state.users, state.vppRegistrations || [], state.vppExcludedJobTitles || []
  );

  function buildDataPayload(username) {
    // Khớp đúng field mà initDatabase() (public/index.html) gán từ GET /api/data — chỉ liệt kê những
    // field 3 module test này thực sự đọc, phần còn lại initDatabase() tự "|| []"/"|| {}" nên an toàn.
    const data = { ...state };
    // hrFeedback (Nhân Sự — HCRC Đồng Hành): collection DUY NHẤT trong mock này phải tái hiện đúng
    // bước LỌC QUYỀN XEM phía server (routes/data.js) — tính riêng tư "chỉ chính người hỏi + Nhân Sự
    // đọc được" là yêu cầu nghiệp vụ CỐT LÕI, không thể chỉ dựa vào bộ lọc ở giao diện. Dùng chính hàm
    // thật lib/recordViewScope.js filterHrFeedbackForUser(), không tự đoán lại luật.
    const viewer = (state.users || []).find(u => u.username === username);
    if (viewer) {
      data.hrFeedback = filterHrFeedbackForUser(state.hrFeedback, viewer);
      // hrProcesses (Onboarding/Offboarding v2): cùng phạm vi riêng tư như hrFeedback ở trên — xem
      // lib/recordViewScope.js canViewHrProcess().
      data.hrProcesses = filterHrProcessesForUser(state.hrProcesses, viewer);
      // reportPeriods: ẩn compilation/taskCompilation khỏi người không đủ quyền — cùng lý do hrFeedback ở
      // trên, tái hiện đúng bước lọc thật của server (routes/data.js) thay vì tự đoán lại luật.
      data.reportPeriods = sanitizeReportPeriodsForUser(state.reportPeriods, viewer);
      // operationStoreOpenings/operationRepairs: audit đợt 4 (fix mục 7) — mirror ĐÚNG bước lọc thật
      // routes/data.js (filterOperationStoreOpeningsForUser/filterOperationRepairsForUser), không tự
      // đoán lại luật. Trước đây mock trả nguyên state không lọc, khiến test không thể phát hiện lỗ hổng
      // canViewOperationStoreOpening()/canViewOperationRepair() chỉ check admin (đã fix trong đợt này).
      data.operationStoreOpenings = filterOperationStoreOpeningsForUser(state.operationStoreOpenings, viewer, data);
      data.operationRepairs = filterOperationRepairsForUser(state.operationRepairs, viewer, data);
      // Đồng Phục — mirror ĐÚNG bước lọc thật routes/data.js (filterUniformPeriodsForUser/
      // filterUniformIssuancesForUser/filterUniformStockAdjustmentsForUser/filterUniformTransfersForUser),
      // cùng lý do các collection ở trên: trước đây mock trả nguyên state không lọc, khiến test đóng vai
      // (HC/GD ST/nhân viên) không thể phát hiện thật sự có bị lộ dữ liệu ngoài phạm vi phòng ban/siêu thị
      // qua GET /api/data hay không.
      data.uniformPeriods = filterUniformPeriodsForUser(state.uniformPeriods, viewer);
      data.uniformIssuances = filterUniformIssuancesForUser(state.uniformIssuances, viewer);
      data.uniformStockAdjustments = filterUniformStockAdjustmentsForUser(state.uniformStockAdjustments, viewer);
      data.uniformTransfers = filterUniformTransfersForUser(state.uniformTransfers, viewer);
      // Quy Trình "Đăng Ký & Phân Bổ" (12/2026, lib/uniformCentralRegistration.js) — cùng lý do ở trên.
      data.uniformStockIns = uniformReg.canManageUniform(viewer) ? (state.uniformStockIns || []) : [];
      data.uniformRegPeriods = state.uniformRegPeriods || [];
      data.uniformRegistrations = (state.uniformRegistrations || []).filter(r =>
        viewer?.perms?.admin || viewer?.perms?.uniformManage ||
        (r.dept === viewer?.dept && (viewer?.perms?.uniformStoreManage || viewer?.perms?.uniformRegister)));
      // kiemKeShelfLocations (Tab 5, 12/2026) — cùng lý do các collection ở trên: mirror ĐÚNG bước lọc
      // thật routes/data.js (filterKiemKeShelfLocationsForUser()), không tự đoán lại luật — trước đây mock
      // trả nguyên state không lọc, không thể phát hiện lỗ hổng/thiếu sót ở canViewKiemKeShelfLocation()
      // (VD đợt 12/2026 mở rộng thêm nhánh kiemKeShelfLockManage/kiemKeConfirmDo theo siêu thị).
      if (data.kiemKeShelfLocations) data.kiemKeShelfLocations = filterKiemKeShelfLocationsForUser(state.kiemKeShelfLocations, viewer, data);
    }
    return data;
  }

  return async function dispatch(method, url, bodyStr, username) {
    let body = {};
    try { body = bodyStr ? JSON.parse(bodyStr) : {}; } catch (e) { body = {}; }
    const pathName = url.split('?')[0];

    try {
      if (method === 'GET' && pathName === '/api/data') {
        return { status: 200, body: buildDataPayload(username) };
      }
      // GET /api/data/lazy/:groupKey (Lớp 3a, task #188/191) — core.js loadDataGroup() gọi endpoint này
      // khi mở tab có TAB_DATA_GROUPS (uniform/budget/checklist/hrAttendance/hrPayroll/hrContract/
      // itSupport/internal/hr...) lần đầu trong phiên. Mock KHÔNG cần tách đúng field theo từng nhóm
      // như route thật (đã có test riêng cho việc đó, xem test-lazy-data-groups.js) — trả NGUYÊN
      // buildDataPayload(username) cho MỌI groupKey là đủ (đã lọc quyền xem đúng theo viewer ở trên),
      // vì loadDataGroup() chỉ gán field theo tên key sẵn có, dư field không liên quan không gây hại.
      // Thiếu handler này khiến MỌI switchTab() tới tab có TAB_DATA_GROUPS rơi vào nhánh lỗi 404 (bắt ở
      // core.js) → alert + dừng render, hỏng hàng loạt bài test dùng chung harness này (test-hr-feedback.js/
      // test-training-*.js...).
      if (method === 'GET' && pathName.startsWith('/api/data/lazy/')) {
        return { status: 200, body: buildDataPayload(username) };
      }
      // Mã PIN cá nhân (v33.78): mặc định như người được miễn; test riêng tự giả lập trong tests/test-hr-pin-ui.js.
      if (pathName.startsWith('/api/hr-pin/')) return { status: 200, body: { ok: true, exempt: true, hasPin: false, open: true, idleMinutes: 10 } };
      if (method === 'GET' && pathName === '/api/auth/me') {
        return { status: 200, body: { ok: true } };
      }

      // requireAuth thật tra lại user từ DB theo cookie phiên — mock tương đương: tra theo username mà
      // trang test truyền kèm (xem __mockCurrentUsername trong browser bootstrap bên dưới), KHÔNG tin
      // bất kỳ field quyền nào trang tự gửi lên (đúng nguyên tắc "server tự xác minh lại" của cả hệ thống).
      const freshUser = state.users.find(u => u.username === username);
      if (!freshUser) return { status: 401, body: { error: 'Chưa đăng nhập' } };

      // GET /api/vpp/eligible-counts (12/2026, "Mở Lại Kỳ") — mirror ĐÚNG route thật
      // routes/vppCatalog.js, dùng CHÍNH computeEligibleUnregisteredUsers() thật (lib/vppCatalog.js) với
      // danh sách users CHƯA bị sanitize (khớp đúng lý do route thật phải tách riêng — xem chú thích tại
      // route đó + refreshVppEligibleCounts() ở module-vpp.js).
      if (method === 'GET' && pathName === '/api/vpp/eligible-counts') {
        if (!freshUser.perms?.admin && !freshUser.perms?.vppManage) {
          return { status: 403, body: { error: 'Chỉ người có quyền quản lý Văn phòng phẩm mới được xem số liệu này' } };
        }
        const counts = {};
        for (const p of (state.vppPeriods || [])) {
          counts[p.id] = computeVppEligibleUnregisteredUsers(state.users, state.vppRegistrations, p.id, state.vppExcludedJobTitles).length;
        }
        return { status: 200, body: { counts } };
      }

      // ===== "🏷️ Gán Vị Trí Kiêm Nhiệm" (quyền riêng hrSecondaryPositionManage, 11/2026) — mirror ĐÚNG
      // 3 route thật ở routes/employeeProfile.js, dùng cho demo-hr-secondary-position-manage.js. =====
      if (method === 'GET' && pathName === '/api/hr-profile/linked-usernames') {
        const usernames = [...new Set((state.employeeProfiles || []).filter(p => p.username).map(p => p.username))];
        return { status: 200, body: { usernames } };
      }
      // "🕐 Hồ Sơ Onboarding" (hàng đợi) — mirror ĐÚNG GET /api/hr-profile/onboarding-queue thật
      // (routes/employeeProfile.js): lọc đúng 3 trạng thái PENDING/CANCELLED/CONFIRMED, KHÔNG strip hết
      // field như stripForList() thật (test/demo ở đây không cần tối giản payload) — dùng cho
      // demo-hr-process-sync-draft-profile-11-2026.js chụp ảnh hàng đợi TRƯỚC/SAU khi đồng bộ.
      if (method === 'GET' && pathName === '/api/hr-profile/onboarding-queue') {
        if (!freshUser.perms?.hrOnboardingManage && !freshUser.perms?.hrOnboardingProcessManage) {
          return { status: 403, body: { error: 'Bạn không có quyền quản lý Onboarding' } };
        }
        const queue = (state.employeeProfiles || []).filter(p => ['PENDING', 'CANCELLED', 'CONFIRMED'].includes(p.onboardingQueueStatus));
        return { status: 200, body: { profiles: queue } };
      }
      // GET /api/hr-profile/employee-directory — mirror ĐÚNG route thật (routes/employeeProfile.js):
      // danh sách CỰC NHẸ, chỉ field KHÔNG nhạy cảm (employeeCode/fullName/username/dept/jobTitle/
      // joinDateAtHcrc/workEmail/contactPhone/employmentType/latestContractStatus — KHÔNG personalEmail).
      // Dùng cho autoFillStartDateFromOnboarding()/autoFillContactFromHrProfile()
      // (module-admin-submissiongroups.js) + bộ lọc Hình Thức Làm Việc/Tình Trạng HĐ ở Onboarding/
      // Offboarding (module-hrlifecycle.js, 12/2026).
      if (method === 'GET' && pathName === '/api/hr-profile/employee-directory') {
        // KHÔNG có vế admin bypass — mirror ĐÚNG canFullViewProfiles()/canManageContracts()/4 quyền
        // Onboarding-Offboarding thật (xem canReadEmployeeDirectory(), routes/employeeProfile.js): CHỈ
        // đúng các quyền cụ thể, admin KHÔNG tự động qua được route này nếu chưa tick quyền tương ứng
        // (chủ đích, dữ liệu Nhân Sự nhạy cảm).
        const canFullView = !!(freshUser.perms?.hrProfileManage || freshUser.perms?.hrProfileFullView || freshUser.perms?.hrProfileEdit);
        const canManageContracts = !!freshUser.perms?.hrContractManage;
        const canReadForLifecycle = !!(freshUser.perms?.hrOnboardingProcessManage || freshUser.perms?.hrOnboardingManage
          || freshUser.perms?.hrOffboardingProcessManage || freshUser.perms?.hrOffboardingManage);
        const namesOnly = !canFullView && !canManageContracts && !canReadForLifecycle && !!freshUser.perms?.hrAttendanceManage;
        if (!canFullView && !canManageContracts && !canReadForLifecycle && !namesOnly) return { status: 403, body: { error: 'Bạn không có quyền tra cứu danh sách nhân viên từ Hồ Sơ Nhân Sự' } };
        // latestContractByEmployeeCode — mirror ĐÚNG route thật (hợp đồng MỚI TẠO GẦN NHẤT, id lớn nhất).
        const latestContractByEmployeeCode = {};
        for (const c of (state.laborContracts || [])) {
          if (!c.employeeCode) continue;
          const cur = latestContractByEmployeeCode[c.employeeCode];
          if (!cur || (c.id || 0) > (cur.id || 0)) latestContractByEmployeeCode[c.employeeCode] = c;
        }
        const directory = (state.employeeProfiles || []).filter(p => p.status !== 'INACTIVE').map(p => {
          const linkedUser = p.username ? (state.users || []).find(u => u.username === p.username) : null;
          return {
            employeeCode: p.employeeCode,
            fullName: linkedUser?.name || p.fullName || p.employeeCode,
            username: p.username || null,
            dept: p.dept || null,
            jobTitle: p.jobTitle || null,
            joinDateAtHcrc: p.joinDateAtHcrc || null,
            workEmail: p.workEmail || null,
            contactPhone: p.contactPhone || null,
            employmentType: p.employmentType || null,
            latestContractStatus: latestContractByEmployeeCode[p.employeeCode]?.status || null
          };
        });
        // Người chỉ có quyền Công & Phép: route thật chỉ trả mã + họ tên.
        if (namesOnly) return { status: 200, body: { directory: directory.map(({ employeeCode, fullName }) => ({ employeeCode, fullName })) } };
        return { status: 200, body: { directory } };
      }
      // GET /api/hr-profile — "📋 Quản Lý Hồ Sơ" (danh sách nhẹ) — mirror ĐÚNG stripForList()
      // (routes/employeeProfile.js), BỔ SUNG 12/2026: employmentType/nationalId/tenureBaseDate/
      // joinDateAtPredecessorUnit/joinDateAtHcrc cho bộ lọc Hình Thức Làm Việc/Căn Cước Công Dân/Khoảng
      // Ngày Vào Làm Việc (module-hrprofile.js).
      if (method === 'GET' && pathName === '/api/hr-profile') {
        const canFullView = !!(freshUser.perms?.hrProfileManage || freshUser.perms?.hrProfileFullView || freshUser.perms?.hrProfileEdit);
        if (!canFullView) return { status: 403, body: { error: 'Bạn không có quyền xem danh sách Hồ Sơ Nhân Sự' } };
        const isRealHrEditor = !!(freshUser.perms?.hrProfileManage || freshUser.perms?.hrProfileEdit);
        const managed = (state.employeeProfiles || []).filter(p => p.onboardingQueueStatus !== 'CANCELLED' && (p.onboardingQueueStatus !== 'PENDING' || isRealHrEditor));
        const profiles = managed.map(p => ({
          employeeCode: p.employeeCode, username: p.username, status: p.status,
          createdAt: p.createdAt, updatedAt: p.updatedAt,
          dept: p.dept, jobTitle: p.jobTitle, positionLabel: p.positionLabel,
          jobGrade: p.jobGrade || null, processId: p.processId,
          onboardingQueueStatus: p.onboardingQueueStatus || null,
          onboardingQueueCancelReason: p.onboardingQueueCancelReason || null,
          onboardingQueueCancelledAt: p.onboardingQueueCancelledAt || null,
          employmentType: p.employmentType || null, nationalId: p.nationalId || null,
          tenureBaseDate: p.tenureBaseDate || null,
          joinDateAtPredecessorUnit: p.joinDateAtPredecessorUnit || null,
          joinDateAtHcrc: p.joinDateAtHcrc || null
        }));
        return { status: 200, body: { profiles } };
      }
      function canManageSecondaryPositionsOnlyMock(user) {
        return !!(user?.perms?.hrProfileManage || user?.perms?.hrProfileEdit || user?.perms?.hrSecondaryPositionManage);
      }
      // buildWorkflowParticipatingPositionPairsMock() — mirror ĐÚNG buildWorkflowParticipatingPositionPairs()
      // thật (routes/employeeProfile.js, 11/2026): ưu tiên state.workflowParticipatingPositions, rỗng thì
      // fallback tích chéo jobTitles×depts + storeJobTitles×stores + positionTypes tự thêm. Sửa 1 bên
      // PHẢI sửa cả 2 bên — xem chú thích đầy đủ ở hàm thật.
      function buildWorkflowParticipatingPositionPairsMock() {
        const catalog = Array.isArray(state.workflowParticipatingPositions) ? state.workflowParticipatingPositions : [];
        if (catalog.length) return catalog.filter(p => p && p.jobTitle).map(p => ({ jobTitle: p.jobTitle, dept: p.dept || '' }));
        const pairs = [];
        (state.jobTitles || []).forEach(jt => { (state.depts || []).forEach(d => pairs.push({ jobTitle: jt, dept: d })); });
        (state.storeJobTitles || []).forEach(t => { if (t && t.label) (state.stores || []).forEach(s => pairs.push({ jobTitle: t.label, dept: s })); });
        (state.positionTypes || []).filter(t => t && !t.builtin).forEach(t => {
          (t.jobTitles || []).forEach(jt => { (t.locations || []).forEach(d => pairs.push({ jobTitle: jt, dept: d })); });
        });
        return pairs;
      }
      if (method === 'GET' && pathName === '/api/hr-profile/secondary-position-options') {
        if (!canManageSecondaryPositionsOnlyMock(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền gán Vị Trí Kiêm Nhiệm' } };
        const targetUsername = new URL('http://x' + url).searchParams.get('username') || '';
        const targetUser = (state.users || []).find(u => u.username === targetUsername);
        if (!targetUser) return { status: 404, body: { error: 'Không tìm thấy tài khoản này' } };
        const positions = buildWorkflowParticipatingPositionPairsMock();
        const current = (targetUser.secondaryPositions || []).filter(sp => sp && sp.jobTitle).map(sp => ({ jobTitle: sp.jobTitle, dept: sp.dept || '' }));
        return { status: 200, body: { positions, current } };
      }
      if (method === 'POST' && pathName === '/api/hr-profile/secondary-positions') {
        if (!canManageSecondaryPositionsOnlyMock(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền gán Vị Trí Kiêm Nhiệm' } };
        const targetUsername = String(body?.username || '').trim();
        const items = Array.isArray(body?.secondaryPositions) ? body.secondaryPositions : [];
        const seenKeys = new Set();
        let resolved;
        try {
          resolved = items.map(item => {
            if (!item || typeof item.jobTitle !== 'string' || !item.jobTitle.trim()) throw new HttpError(400, 'Thiếu Chức Danh');
            const jobTitle = item.jobTitle.trim().slice(0, 200);
            const dept = typeof item.dept === 'string' ? item.dept.trim().slice(0, 200) : '';
            const dedupeKey = `${jobTitle}\u0000${dept}`;
            if (seenKeys.has(dedupeKey)) throw new HttpError(400, 'Trùng lặp vị trí');
            seenKeys.add(dedupeKey);
            return { jobTitle, dept, source: 'ADMIN_QUICK_EDIT' };
          });
        } catch (e) { return { status: e.status || 400, body: { error: e.message } }; }
        const idx = (state.users || []).findIndex(u => u.username === targetUsername);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy tài khoản này' } };
        state.users[idx] = { ...state.users[idx], secondaryPositions: resolved };
        return { status: 200, body: { ok: true, secondaryPositions: resolved } };
      }

      let m;
      if ((m = pathName.match(/^\/api\/create\/([^/]+)$/)) && method === 'POST') {
        const moduleKey = m[1];
        const config = CREATE_MODULE_CONFIGS[moduleKey];
        if (!config) return { status: 400, body: { error: `Module không hợp lệ: ${moduleKey}` } };
        // Khối 0 (mirror ĐÚNG routes/create.js — xem chú thích COLLECTION_TO_MODULE_ACCESS_KEY_MOCK ở
        // đầu file): KHÔNG áp cho itPriceApprovals ở đây (route thật rẽ nhánh riêng
        // canAccessItPriceApprovalModuleServer() theo priceType — 3 module test dùng harness này không
        // chạm tới itPriceApprovals qua đường generic create, nên không cần mirror thêm nhánh đó).
        const moduleAccessKeyMock = COLLECTION_TO_MODULE_ACCESS_KEY_MOCK[moduleKey];
        if (moduleAccessKeyMock && !hasModuleAccessServer(freshUser, moduleAccessKeyMock)) {
          return { status: 403, body: { error: 'Bạn không có quyền truy cập module này' } };
        }
        if (!state[config.dbKey]) state[config.dbKey] = [];
        const list = state[config.dbKey];
        const appData = buildAppDataForCreate(moduleKey, state);
        const record = validateAndPrepareCreate(moduleKey, body, freshUser, list, appData);
        list.push(record);
        return { status: 200, body: { ok: true, item: record } };
      }

      if (pathName === '/api/records/uniformIssuances/create' && method === 'POST') {
        if (!recordActions.canManageUniformStore(freshUser)) {
          return { status: 403, body: { error: 'Bạn không có quyền cấp phát đồng phục' } };
        }
        const storeIssuances = state.uniformIssuances.filter(x => x.dept === freshUser.dept);
        const storeAdjustments = (state.uniformStockAdjustments || []).filter(x => x.dept === freshUser.dept);
        const approvedTransfers = state.uniformTransfers.filter(t => t.status === 'APPROVED' || t.status === 'RECEIVED');
        const record = recordActions.buildUniformIssuance(freshUser, body, state.uniformPeriods, storeIssuances, storeAdjustments, state.users, approvedTransfers);
        record.code = uniformSlip.buildIssuanceCode({ issuance: record, ...mockUniformSlipCtx(state, freshUser.dept) });
        state.uniformIssuances.push(record);
        return { status: 200, body: { ok: true, item: record } };
      }

      if (pathName === '/api/records/uniformStockAdjustments/create' && method === 'POST') {
        if (!recordActions.canManageUniformStore(freshUser)) {
          return { status: 403, body: { error: 'Bạn không có quyền thao tác này' } };
        }
        const storeIssuances = state.uniformIssuances.filter(x => x.dept === freshUser.dept);
        const storeAdjustments = state.uniformStockAdjustments.filter(x => x.dept === freshUser.dept);
        const approvedTransfers = state.uniformTransfers.filter(t => t.status === 'APPROVED' || t.status === 'RECEIVED');
        const record = recordActions.buildUniformStockAdjustment(freshUser, body, state.uniformPeriods, storeIssuances, storeAdjustments, state.users, approvedTransfers);
        record.code = uniformSlip.buildAdjustmentCode({ adjustment: record, issuance: storeIssuances.find(x => x.id === record.issuanceId), ...mockUniformSlipCtx(state, freshUser.dept) });
        state.uniformStockAdjustments.push(record);
        return { status: 200, body: { ok: true, item: record } };
      }

      // ===== Quy Trình "Đăng Ký & Phân Bổ" (12/2026, lib/uniformCentralRegistration.js) =====
      // (Tab "Kỳ Cấp Phát" cũ cùng route /uniformPeriods/:id/confirm-allocation + approve/reject/edit
      // đã GỠ HẲN khỏi routes/records.js — mock tương ứng cũng đã gỡ theo, không còn dùng tới.)
      if ((m = pathName.match(/^\/api\/records\/uniformRegPeriods\/(\d+)\/close$/)) && method === 'POST') {
        const id = Number(m[1]);
        const period = state.uniformRegPeriods.find(p => p.id === id);
        if (!period) return { status: 404, body: { error: 'Không tìm thấy kỳ đăng ký' } };
        const updated = uniformReg.closeUniformRegPeriod(freshUser, period);
        return { status: 200, body: { ok: true, item: updated } };
      }

      if ((m = pathName.match(/^\/api\/records\/uniformRegPeriods\/(\d+)\/(reopen|update|allocate-more|no-more)$/)) && method === 'POST') {
        const period = state.uniformRegPeriods.find(p => p.id === Number(m[1])), regs = state.uniformRegistrations.filter(r => r.periodId === Number(m[1]));
        try {
          if (m[2] === 'no-more') { uniformReg.setNoMoreAllocation(freshUser, period, state.uniformRegistrations.filter(r => r.periodId === period.id), body); return { status: 200, body: { ok: true, item: period } }; }
          if (m[2] === 'allocate-more') { const made = uniformReg.prepareMoreAllocation(freshUser, period, state.uniformStockIns, state.uniformRegistrations, body?.items); state.uniformRegistrations.push(...made); return { status: 200, body: { ok: true, registrations: made } }; }
          if (m[2] === 'reopen') return { status: 200, body: { ok: true, item: uniformReg.reopenUniformRegPeriod(freshUser, period, body?.newDeadline, body?.allowExtra) } };
          uniformReg.updateUniformRegPeriod(freshUser, period, body, state.uniformCatalog, regs); regs.forEach(r => { r.periodName = period.name; }); return { status: 200, body: { ok: true, item: period, registrations: regs } };
        } catch (err) { return { status: err.status || 400, body: { error: err.message } }; }
      }

      if ((m = pathName.match(/^\/api\/records\/uniformRegPeriods\/(\d+)\/save-adjustments$/)) && method === 'POST') {
        const id = Number(m[1]);
        const period = state.uniformRegPeriods.find(p => p.id === id);
        if (!period) return { status: 404, body: { error: 'Không tìm thấy kỳ đăng ký' } };
        const regsOfPeriod = state.uniformRegistrations.filter(r => r.periodId === id);
        const toSave = uniformReg.prepareSaveAdjustments(freshUser, period, regsOfPeriod, body?.adjustments, body?.seen);
        const updated = [];
        for (const { registrationId, adjustedItems } of toSave) {
          const idx = state.uniformRegistrations.findIndex(r => r.id === registrationId);
          if (idx === -1 || state.uniformRegistrations[idx].status !== 'SUBMITTED') continue;
          state.uniformRegistrations[idx] = { ...state.uniformRegistrations[idx], adjustedItems };
          updated.push(state.uniformRegistrations[idx]);
        }
        return { status: 200, body: { ok: true, registrations: updated } };
      }

      if ((m = pathName.match(/^\/api\/records\/uniformRegPeriods\/(\d+)\/confirm-allocation$/)) && method === 'POST') {
        const id = Number(m[1]);
        const period = state.uniformRegPeriods.find(p => p.id === id);
        if (!period) return { status: 404, body: { error: 'Không tìm thấy kỳ đăng ký' } };
        const selectedDepts = Array.isArray(body?.depts) ? body.depts : undefined;
        const { toAllocate, shortages } = uniformReg.prepareConfirmAllocation(freshUser, period, state.uniformStockIns, state.uniformRegistrations, selectedDepts, { adjustments: body?.adjustments, seen: body?.seen });
        if (shortages.length) return { status: 409, body: { error: uniformReg.formatShortageMessage(shortages) } };
        const updatedRegs = [];
        for (const reg of toAllocate) {
          const idx = state.uniformRegistrations.findIndex(r => r.id === reg.id);
          state.uniformRegistrations[idx] = { ...reg, status: 'ALLOCATED', allocatedBy: freshUser.username, allocatedByName: freshUser.name, allocatedAt: uniformReg.nowVN() };
          updatedRegs.push(state.uniformRegistrations[idx]);
        }
        const pIdx = state.uniformRegPeriods.findIndex(p => p.id === id);
        state.uniformRegPeriods[pIdx] = { ...period, allocatedBy: freshUser.username, allocatedByName: freshUser.name, allocatedAt: uniformReg.nowVN() };
        return { status: 200, body: { ok: true, period: state.uniformRegPeriods[pIdx], registrations: updatedRegs } };
      }

      if ((m = pathName.match(/^\/api\/records\/uniformRegistrations\/(\d+)\/update$/)) && method === 'POST') {
        const id = Number(m[1]);
        const idx = state.uniformRegistrations.findIndex(r => r.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy đăng ký này' } };
        const reg = state.uniformRegistrations[idx];
        if (!uniformReg.canRegisterUniform(freshUser) || reg.dept !== freshUser.dept) {
          return { status: 403, body: { error: 'Bạn chỉ sửa được đăng ký của siêu thị mình' } };
        }
        if (reg.status !== 'SUBMITTED') return { status: 409, body: { error: 'Đăng ký này đã được Hành Chính xác nhận cấp phát, không thể sửa lại nữa' } };
        const period = state.uniformRegPeriods.find(p => p.id === reg.periodId);
        if (!period) return { status: 404, body: { error: 'Không tìm thấy kỳ đăng ký của đăng ký này' } };
        if (uniformReg.isUniformRegPeriodClosed(period)) return { status: 409, body: { error: 'Kỳ đăng ký này đã đóng, không thể sửa đăng ký nữa' } };
        const items = uniformReg.sanitizeRegistrationItems(body?.items, state.uniformCatalog, period);
        state.uniformRegistrations[idx] = { ...reg, items, adjustedItems: items.map(it => ({ ...it })), ...(reg.extraRound && body?.extraReason !== undefined ? { extraReason: uniformReg.cleanExtraReason(body.extraReason) } : {}) };
        return { status: 200, body: { ok: true, item: state.uniformRegistrations[idx] } };
      }

      if ((m = pathName.match(/^\/api\/records\/uniformRegistrations\/(\d+)\/resolve-discrepancy$/)) && method === 'POST') {
        const idx = state.uniformRegistrations.findIndex(r => r.id === Number(m[1]));
        try { state.uniformRegistrations[idx] = uniformReg.resolveDiscrepancy(freshUser, { ...state.uniformRegistrations[idx] }, body); } catch (err) { return { status: err.status || 400, body: { error: err.message } }; }
        return { status: 200, body: { ok: true, item: state.uniformRegistrations[idx] } };
      }
      if (/^\/api\/records\/uniformStockIns\/loss\/?$/.test(pathName) && method === 'POST') {
        try { const item = uniformReg.buildCentralLoss(freshUser, body, state.uniformStockIns, state.uniformRegistrations); state.uniformStockIns.unshift(item); return { status: 200, body: { ok: true, item } }; } catch (err) { return { status: err.status || 400, body: { error: err.message } }; }
      }

      // Xác nhận ĐÃ NHẬN — vật chất hoá vào 1 "shadow" uniformPeriods (source:'REGISTRATION') để
      // recordActions.computeUniformStock() (KHÔNG đổi) tự cộng đúng vào tồn kho siêu thị, mirror ĐÚNG
      // routes/records.js POST /uniformRegistrations/:id/receive.
      if ((m = pathName.match(/^\/api\/records\/uniformRegistrations\/(\d+)\/receive$/)) && method === 'POST') {
        const id = Number(m[1]);
        const idx = state.uniformRegistrations.findIndex(r => r.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy đăng ký này' } };
        const reg = state.uniformRegistrations[idx];
        // LỖI NGHIÊM TRỌNG đã vá (phát hiện qua review độc lập 12/2026, "phantom allocation") — mirror
        // ĐÚNG thứ tự đã sửa ở route thật (routes/records.js POST /uniformRegistrations/:id/receive):
        // PHẢI chuyển registration sang RECEIVED (qua đủ check quyền/dept/trạng thái của
        // receiveUniformRegistration()) TRƯỚC, mock KHÔNG được ghi bất kỳ gì vào shadow period cho tới
        // khi bước này ném lỗi hay không — nếu throw (403/409), return luôn, KHÔNG chạm gì tới
        // state.uniformPeriods/state.uniformRegistrations[idx] (trước đây mock ghi shadow TRƯỚC bước này,
        // y hệt lỗi route thật).
        let updated;
        try {
          updated = uniformReg.receiveUniformRegistration(freshUser, { ...reg }, body);
        } catch (err) {
          return { status: err.status || 400, body: { error: err.message } };
        }
        const regPeriod = state.uniformRegPeriods.find(p => p.id === updated.periodId);
        if (!regPeriod) return { status: 404, body: { error: 'Không tìm thấy kỳ đăng ký của đăng ký này' } };
        let shadow = state.uniformPeriods.find(p => p.source === 'REGISTRATION' && p.regPeriodId === regPeriod.id);
        if (!shadow) {
          shadow = {
            id: Date.now(), name: `[Đăng Ký] ${regPeriod.name}`,
            note: 'Tự động tạo từ Quy Trình "Đăng Ký & Phân Bổ".',
            source: 'REGISTRATION', regPeriodId: regPeriod.id, allocations: [],
            approvalStatus: 'APPROVED', approvedBy: freshUser.username, approvedByName: freshUser.name, approvedAt: uniformReg.nowVN(),
            creator: freshUser.username, creatorName: freshUser.name, createdAt: uniformReg.nowVN()
          };
          state.uniformPeriods.push(shadow);
        }
        if (!uniformReg.isStockedIn(shadow.allocations, updated)) {
          shadow.allocations = [...(shadow.allocations || []), {
            id: Date.now(), dept: updated.dept, ...(uniformReg.hasOwnStockLine(updated) ? { regId: updated.id } : {}), items: uniformReg.receivedItemsOf(updated),
            status: 'CONFIRMED', confirmedBy: freshUser.username, confirmedByName: freshUser.name, confirmedAt: uniformReg.nowVN()
          }];
        }
        state.uniformRegistrations[idx] = updated;
        // Sinh/tái sử dụng Mã SKU (12/2026, dời từ route cũ đã xoá uniformPeriods/:id/confirm-allocation)
        // — mirror ĐÚNG routes/records.js POST /uniformRegistrations/:id/receive.
        recordActions.backfillUniformSkuCodes(updated.adjustedItems, state.uniformCatalog);
        return { status: 200, body: { ok: true, item: updated, shadowPeriod: shadow, uniformCatalog: state.uniformCatalog } };
      }

      // ===== ĐIỀU CHUYỂN KHO GIỮA CÁC SIÊU THỊ (uniformTransfers, Phase 2) =====
      if (pathName === '/api/records/uniformTransfers/create' && method === 'POST') {
        if (!recordActions.canManageUniformStore(freshUser)) {
          return { status: 403, body: { error: 'Bạn không có quyền yêu cầu điều chuyển kho' } };
        }
        const storeIssuances = state.uniformIssuances.filter(x => x.dept === freshUser.dept);
        const storeAdjustments = state.uniformStockAdjustments.filter(x => x.dept === freshUser.dept);
        const approvedTransfers = state.uniformTransfers.filter(t => t.status === 'APPROVED' || t.status === 'RECEIVED');
        const record = recordActions.buildUniformTransfer(freshUser, body, state.uniformPeriods, storeIssuances, storeAdjustments, approvedTransfers, state.formTemplates, state.stores);
        state.uniformTransfers.push(record);
        return { status: 200, body: { ok: true, item: record } };
      }

      // Duyệt điều chuyển — mock KHÔNG có 2 khoá SQL thật (không có SQL Server trong sandbox), nhưng vẫn
      // tái hiện ĐÚNG bước kiểm tra lại tồn kho nguồn tại thời điểm duyệt (recordActions.approveUniformTransfer
      // tự chặn nếu vượt), khớp routes/records.js.
      if ((m = pathName.match(/^\/api\/records\/uniformTransfers\/(\d+)\/approve$/)) && method === 'POST') {
        const id = Number(m[1]);
        const transfer = state.uniformTransfers.find(t => t.id === id);
        if (!transfer) return { status: 404, body: { error: 'Không tìm thấy yêu cầu điều chuyển này' } };
        if (!recordActions.canApproveUniformTransfer(freshUser)) {
          return { status: 403, body: { error: 'Bạn không có quyền duyệt điều chuyển kho' } };
        }
        const sourceIssuances = state.uniformIssuances.filter(x => x.dept === transfer.sourceDept);
        const sourceAdjustments = state.uniformStockAdjustments.filter(x => x.dept === transfer.sourceDept);
        const approvedTransfers = state.uniformTransfers.filter(t => (t.status === 'APPROVED' || t.status === 'RECEIVED') && t.id !== transfer.id);
        const sourceStock = recordActions.computeUniformStock(state.uniformPeriods, transfer.sourceDept, sourceIssuances, sourceAdjustments, approvedTransfers);
        const updated = recordActions.approveUniformTransfer(freshUser, transfer, sourceStock);
        return { status: 200, body: { ok: true, item: updated } };
      }

      // Xác nhận đã nhận hàng (mô hình "hàng đang vận chuyển") — mirror routes/records.js
      // /uniformTransfers/:id/receive.
      if ((m = pathName.match(/^\/api\/records\/uniformTransfers\/(\d+)\/receive$/)) && method === 'POST') {
        const id = Number(m[1]);
        const transfer = state.uniformTransfers.find(t => t.id === id);
        if (!transfer) return { status: 404, body: { error: 'Không tìm thấy yêu cầu điều chuyển này' } };
        if (!recordActions.canConfirmUniformTransferReceipt(freshUser, transfer)) {
          return { status: 403, body: { error: 'Bạn không có quyền xác nhận nhận hàng điều chuyển này (chỉ Giám Đốc Siêu Thị ĐÍCH mới xác nhận được)' } };
        }
        const updated = recordActions.receiveUniformTransfer(freshUser, transfer);
        return { status: 200, body: { ok: true, item: updated } };
      }

      // POST /api/data/uniformCatalog (Phase 2) — mirror ĐÚNG gate isCurrentlyAdminOrUniformManage() ở
      // routes/data.js (mở rộng ADMIN_ONLY_KEYS riêng cho key này). KHÔNG mô phỏng toàn bộ generic
      // POST /api/data/:key (If-Match/version...) — bộ test này chỉ cần đúng uniformCatalog.
      if (pathName === '/api/data/uniformCatalog' && method === 'POST') {
        if (!(freshUser.perms?.admin || freshUser.perms?.uniformManage)) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.uniformCatalog = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/hrTaskTemplates — mirror ĐÚNG gate NON_ADMIN_GATED_KEYS['hrTaskTemplates'] ở
      // routes/data.js (admin || hrTaskTemplateManage) — cùng lý do KHÔNG mô phỏng toàn bộ generic
      // POST /api/data/:key như nhánh uniformCatalog ở trên.
      if (pathName === '/api/data/hrTaskTemplates' && method === 'POST') {
        if (!(freshUser.perms?.admin || freshUser.perms?.hrTaskTemplateManage)) {
          return { status: 403, body: { error: 'Chỉ người có quyền Quản Lý Checklist Mẫu (Nhân Sự) mới được sửa danh mục này' } };
        }
        state.hrTaskTemplates = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/publicHolidays — mirror ĐÚNG gate NON_ADMIN_GATED_KEYS['publicHolidays'] ở
      // routes/data.js (admin || hrAttendanceManage) — cùng lý do KHÔNG mô phỏng toàn bộ generic
      // POST /api/data/:key như nhánh uniformCatalog ở trên.
      if (pathName === '/api/data/publicHolidays' && method === 'POST') {
        if (!(freshUser.perms?.admin || freshUser.perms?.hrAttendanceManage)) {
          return { status: 403, body: { error: 'Chỉ người có quyền Quản Lý Chấm Công (Nhân Sự) mới được sửa danh mục ngày lễ' } };
        }
        state.publicHolidays = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/shiftTemplates — mirror ĐÚNG gate NON_ADMIN_GATED_KEYS['shiftTemplates'] ở
      // routes/data.js (admin || hrAttendanceManage || hrShiftRosterManage) — dùng cho nút "✏️ Sửa" Mẫu Ca
      // (test-conghop-shift-template-edit-ui.js), cùng lý do nhánh publicHolidays ở trên.
      if (pathName === '/api/data/shiftTemplates' && method === 'POST') {
        if (!(freshUser.perms?.admin || freshUser.perms?.hrAttendanceManage || freshUser.perms?.hrShiftRosterManage)) {
          return { status: 403, body: { error: 'Chỉ người có quyền Quản Lý Chấm Công/Lịch Phân Ca mới được sửa danh mục ca làm việc' } };
        }
        state.shiftTemplates = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/deptViewScopeConfig (10/2026) — mirror ĐÚNG gate ADMIN_ONLY_KEYS ở routes/data.js
      // (chỉ Admin mới sửa được map tắt/bật "cùng phòng tự động xem") — cùng lý do KHÔNG mô phỏng toàn bộ
      // generic POST /api/data/:key như các nhánh uniformCatalog/hrTaskTemplates ở trên.
      if (pathName === '/api/data/deptViewScopeConfig' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.deptViewScopeConfig = body;
        return { status: 200, body: {} };
      }
      // POST /api/data/carDeptWorkflows (11/2026, cần cho demo/test màn "Quy Trình & Phê Duyệt" lưu cấu
      // hình thật qua syncStorage()) — mirror ĐÚNG gate ADMIN_ONLY_KEYS ở routes/data.js (chỉ Admin mới
      // sửa quy trình phê duyệt theo phòng ban), cùng khuôn nhánh deptViewScopeConfig ngay trên.
      if (pathName === '/api/data/carDeptWorkflows' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.carDeptWorkflows = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/shelfThresholdDigestSchedule (Báo Cáo Ngưỡng Tồn, thiết kế lại lần 2, 11/2026) —
      // mirror ĐÚNG gate ADMIN_ONLY_KEYS + assertShelfThresholdDigestScheduleSafeToSave() ở routes/data.js
      // (chỉ Admin mới sửa lịch gửi) — cùng lý do KHÔNG mô phỏng toàn bộ generic POST /api/data/:key như
      // các nhánh uniformCatalog/hrTaskTemplates ở trên.
      if (pathName === '/api/data/shelfThresholdDigestSchedule' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.shelfThresholdDigestSchedule = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/shelfReconDigestSchedule (📊 Báo Cáo Đối Chiếu, 11/2026) — mirror ĐÚNG gate
      // ADMIN_ONLY_KEYS + assertShelfReconDigestScheduleSafeToSave() ở routes/data.js, cùng khuôn nhánh
      // shelfThresholdDigestSchedule ở trên (2 lịch gửi TÁCH RIÊNG).
      if (pathName === '/api/data/shelfReconDigestSchedule' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.shelfReconDigestSchedule = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/priceZones — mirror ĐÚNG gate ADMIN_ONLY_KEYS ở routes/data.js (priceZones chỉ
      // Admin mới ghi được, xem chú thích tại đó) — cùng lý do KHÔNG mô phỏng toàn bộ generic
      // POST /api/data/:key như 2 nhánh uniformCatalog/hrTaskTemplates ở trên.
      if (pathName === '/api/data/priceZones' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.priceZones = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/itPriceMasterLists — mirror ĐÚNG gate ADMIN_ONLY_KEYS ở routes/data.js (Mẫu Giá
      // chỉ Admin mới sửa/xoá được) — cùng lý do KHÔNG mô phỏng toàn bộ generic POST /api/data/:key như
      // 3 nhánh uniformCatalog/hrTaskTemplates/priceZones ở trên.
      if (pathName === '/api/data/itPriceMasterLists' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.itPriceMasterLists = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/itTicketCategories — mirror ĐÚNG gate ADMIN_ONLY_KEYS ở routes/data.js (Danh Mục
      // của ô Yêu Cầu Hỗ Trợ IT chỉ Admin mới sửa/xoá được, xem CORE_FIELD_MANIFEST.IT_TICKET) — cùng lý
      // do KHÔNG mô phỏng toàn bộ generic POST /api/data/:key như các nhánh ở trên.
      if (pathName === '/api/data/itTicketCategories' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.itTicketCategories = body;
        return { status: 200, body: {} };
      }

      // POST /api/data/quickApplyConfigs — mirror ĐÚNG gate ADMIN_ONLY_KEYS ở routes/data.js (cấu hình
      // "⚡ Áp Dụng Nhanh" chỉ Admin mới sửa/xoá được, xem routes/data.js ADMIN_ONLY_KEYS) — cần cho
      // test-collapse-admin-small-forms.js (saveQuickApplyConfig() lưu thật qua UI), cùng lý do KHÔNG mô
      // phỏng toàn bộ generic POST /api/data/:key như các nhánh ở trên.
      if (pathName === '/api/data/quickApplyConfigs' && method === 'POST') {
        if (!freshUser.perms?.admin) {
          return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền sửa dữ liệu này' } };
        }
        state.quickApplyConfigs = body;
        return { status: 200, body: {} };
      }

      // POST /api/workflow/:module/:id/:action — mirror routes/workflow.js's generic dept-workflow
      // approve/reject route (dùng chung lib/workflowEngine.js's MODULE_CONFIGS + applyWorkflowAction()
      // thật, KHÔNG tự đoán lại logic duyệt). Cần cho các module bỏ auto-approve (vd itPriceApprovals
      // sau khi Mẫu Giá chỉ còn là khuôn cột — xem lib/createValidation.js) mà test vẫn cần đưa hồ sơ
      // tới APPROVED qua đúng bước duyệt phòng ban thật trước khi kiểm thử các bước tiếp theo.
      if ((m = pathName.match(/^\/api\/workflow\/([^/]+)\/(\d+)\/([^/]+)$/)) && method === 'POST') {
        const moduleKey = m[1];
        const id = Number(m[2]);
        const config = WF_MODULE_CONFIGS[moduleKey];
        if (!config) return { status: 400, body: { error: `Module không hợp lệ: ${moduleKey}` } };
        const action = WF_ACTION_MAP[m[3]];
        if (!action) return { status: 400, body: { error: `Hành động không hợp lệ: ${m[3]}` } };
        const list = state[config.dbKey] || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        const appData = buildAppDataForCreate(moduleKey, state);
        const outcome = applyWorkflowAction({
          moduleKey, item: list[idx], action, user: freshUser,
          comment: body.comment, extraFields: body.extraFields, appData, existingCollection: null, users: state.users
        });
        list[idx] = outcome.item;
        return { status: 200, body: { ok: true, item: outcome.item, transition: outcome.transition } };
      }

      // Vận Hành > Siêu Thị > Danh mục đầu tư — 2 segment action (estimate/submit), không khớp regex
      // generic 1-action bên dưới. Mirror ĐÚNG routes/records.js '/operationStoreOpenings|
      // operationRepairs/:id/estimate/submit' — 11/2026: SAU KHI lưu thành công, tự động tạo Công Việc
      // Gốc/Con từ các hạng mục có Người Phụ Trách (xem buildAutoWorkItemsFromEstimate(),
      // lib/recordActions.js + autoCreateOperationWorkItemsAfterEstimateSave(), routes/records.js — mirror
      // ĐÚNG, KHÔNG viết lại logic riêng).
      if ((m = pathName.match(/^\/api\/records\/(operationStoreOpenings|operationRepairs)\/(\d+)\/estimate\/submit$/)) && method === 'POST') {
        const moduleKey = m[1];
        const id = Number(m[2]);
        const list = state[moduleKey] || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        // sourceType tường minh (Overhaul quyền — canManageOperationRecord() không tự suy luận ngược từ
        // sourceRecord) — mirror ĐÚNG route thật.
        const sourceType = moduleKey === 'operationRepairs' ? 'OPERATION_REPAIR' : 'OPERATION_STORE_OPENING';
        const outInfo = {};
        const updated = recordActions.submitOperationEstimate(freshUser, list[idx], body, sourceType, state.users, outInfo);
        list[idx] = updated;
        let autoCreatedWorkItems = [];
        if (updated.useConfirmStatus !== 'CONFIRMED') {
          const existingWorkItems = state.operationWorkItems.filter(w => w.sourceType === sourceType && w.sourceId === id);
          autoCreatedWorkItems = recordActions.buildAutoWorkItemsFromEstimate(freshUser, updated, sourceType, updated.estimateItems || [], existingWorkItems, outInfo.touchedItemIds);
          for (const w of autoCreatedWorkItems) {
            w.sourceType = sourceType; w.sourceId = id;
            state.operationWorkItems.push(w);
          }
        }
        // autoCreatedWorkItems trong response — mirror ĐÚNG route thật (routes/records.js), client
        // (submitOperationEstimateForApproval(), module-vanhanh.js) tự đẩy vào DB.operationWorkItems ngay,
        // không cần F5 mới thấy Công Việc vừa tự tạo.
        return { status: 200, body: { ok: true, item: updated, autoCreatedWorkItems } };
      }

      // Vận Hành > Siêu Thị > Thực hiện — POST /api/records/operationWorkItems (tạo mới, không có id/
      // action nên không khớp regex generic bên dưới). Mirror ĐÚNG routes/records.js.
      if (pathName === '/api/records/operationWorkItems' && method === 'POST') {
        const { sourceType, sourceId } = body || {};
        const sourceCollection = sourceType === 'OPERATION_STORE_OPENING' ? 'operationStoreOpenings' : 'operationRepairs';
        const srcId = Number(sourceId);
        const sourceRecord = (state[sourceCollection] || []).find(r => r.id === srcId);
        if (!sourceRecord) return { status: 404, body: { error: 'Không tìm thấy hồ sơ nguồn' } };
        const siblings = state.operationWorkItems.filter(w => w.sourceType === sourceType && w.sourceId === srcId);
        const periodsForSource = (state.operationExecutionPeriods || []).filter(p => p.sourceType === sourceType && p.sourceId === srcId);
        // sourceType tường minh làm đối số cuối (Overhaul quyền + thay __workItemSourceType tạm đã bỏ)
        // — mirror ĐÚNG route thật (routes/records.js POST /operationWorkItems).
        const newItem = recordActions.createOperationWorkItem(freshUser, body, sourceRecord, siblings, periodsForSource, state.users, sourceType);
        newItem.sourceType = sourceType;
        newItem.sourceId = srcId;
        state.operationWorkItems.push(newItem);
        // Audit nghiệp vụ (đợt 4): mirror ĐÚNG fix routes/records.js POST /operationWorkItems — tính lại
        // cascade cha ngay sau khi tạo (trước đây chỉ /progress và /accept mới gọi, khiến cha "kẹt" sai
        // trạng thái khi thêm con mới lúc cha đang DANG_NGHIEM_THU).
        syncOperationWorkItemAncestorsInState(state, newItem.parentWorkItemId);
        return { status: 200, body: { ok: true, item: newItem } };
      }

      // POST /api/records/operationWorkItems/:id/delete — route RIÊNG (không phải collection dbo.Records
      // generic bên dưới, khác cascade admin-only mirror ở đó) — mirror ĐÚNG routes/records.js: quyền
      // qua recordActions.deleteOperationWorkItem() (Overhaul quyền: canManageOperationRecord() — admin/
      // operationRecordManageAll/creator-scoped, KHÔNG mở cho personInCharge nữa), xoá cascade toàn bộ
      // hậu duệ + đồng bộ lại trạng thái cha.
      if ((m = pathName.match(/^\/api\/records\/operationWorkItems\/(\d+)\/delete$/)) && method === 'POST') {
        const id = Number(m[1]);
        const item = state.operationWorkItems.find(w => w.id === id);
        if (!item) return { status: 404, body: { error: 'Không tìm thấy công việc' } };
        const descendantIds = [];
        const queue = state.operationWorkItems.filter(w => w.parentWorkItemId === id).map(w => w.id);
        while (queue.length) {
          const wid = queue.shift();
          descendantIds.push(wid);
          state.operationWorkItems.filter(w => w.parentWorkItemId === wid).forEach(w => queue.push(w.id));
        }
        const idsToDelete = recordActions.deleteOperationWorkItem(freshUser, item, descendantIds, sourceRecordForWorkItem(item));
        state.operationWorkItems = state.operationWorkItems.filter(w => !idsToDelete.includes(w.id));
        // VHST-5: dọn sạch dependsOnWorkItemIds[] ở các công việc KHÁC còn lại có trỏ tới (nhánh) vừa xoá
        // — mirror ĐÚNG cleanupOperationWorkItemDependenciesOnDelete() (routes/records.js).
        const deletedSet = new Set(idsToDelete);
        state.operationWorkItems.filter(w => Array.isArray(w.dependsOnWorkItemIds) && w.dependsOnWorkItemIds.some(x => deletedSet.has(x)))
          .forEach(w => { w.dependsOnWorkItemIds = w.dependsOnWorkItemIds.filter(x => !deletedSet.has(x)); });
        syncOperationWorkItemAncestorsInState(state, item.parentWorkItemId);
        return { status: 200, body: { ok: true } };
      }

      // "🔄 Đồng Bộ Hồ Sơ Nháp" (MỚI, 11/2026, theo yêu cầu người dùng — quy trình Onboarding "mồ côi"
      // KHÔNG hiện trong hàng đợi "🕐 Hồ Sơ Onboarding" dù vẫn đang thực hiện bình thường) — mirror ĐÚNG
      // routes/records.js POST /hrProcesses/:id/sync-draft-profile: KHÔNG mutate hrProcesses (chỉ validate
      // quyền/trạng thái), side effect DUY NHẤT là employeeProfiles qua
      // mockSyncDraftProfileOnOnboardingEdited() ở trên — TÁCH KHỎI actionHandlers chung (cùng lý do
      // "create-it-ticket" ngay dưới: response cần "draftProfileSynced" thay vì "item").
      if ((m = pathName.match(/^\/api\/records\/(hrProcesses)\/(\d+)\/sync-draft-profile$/)) && method === 'POST') {
        const id = Number(m[2]);
        const list = state.hrProcesses || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        const item = list[idx];
        if (!recordActions.canManageHrProcess(freshUser, item)) return { status: 403, body: { error: 'Bạn không có quyền đồng bộ hồ sơ của quy trình này' } };
        if (item.processType !== 'ONBOARDING') return { status: 400, body: { error: 'Chỉ áp dụng cho quy trình Onboarding' } };
        if (item.status !== 'IN_PROGRESS') return { status: 409, body: { error: 'Quy trình không còn ở trạng thái đang thực hiện' } };
        const syncResult = mockSyncDraftProfileOnOnboardingEdited(item, freshUser, state);
        if (syncResult.blocked) return { status: 409, body: { error: syncResult.blockedMessage } };
        return { status: 200, body: { ok: true, draftProfileSynced: syncResult.linked } };
      }

      // NHÂN SỰ > Onboarding/Offboarding v2 — "Tạo Ticket IT" cho 1 task nhãn IT cụ thể trong 1 quy
      // trình, mirror ĐÚNG routes/records.js POST /hrProcesses/:id/create-it-ticket: build bản nháp qua
      // đúng hàm thật (mutates task.linkedTicketId ngay trong lúc build), rồi push ticket thật vào
      // state.itSupportTickets — TÁCH KHỎI actionHandlers chung ở trên vì response cần kèm thêm "ticket"
      // vừa tạo (khác mọi action khác chỉ trả về đúng 1 "item").
      if ((m = pathName.match(/^\/api\/records\/(hrProcesses)\/(\d+)\/create-it-ticket$/)) && method === 'POST') {
        const id = Number(m[2]);
        const list = state.hrProcesses || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        const ticketId = Date.now() + Math.floor(Math.random() * 100000);
        // deptAbbrs/existingTickets (11/2026, theo yêu cầu người dùng — ticket tạo từ Onboarding/
        // Offboarding cũng cần "Mã Yêu Cầu") — mirror ĐÚNG routes/records.js thật, truyền thêm 2 tham số
        // mới để createItTicketForHrTask() tự sinh code qua recordCodeGen.generateHcrcCode().
        const draft = recordActions.createItTicketForHrTask(freshUser, list[idx], body, ticketId, { deptAbbrs: state.deptAbbrs }, state.itSupportTickets || []); // mutates task.linkedTicketId = ticketId
        const ticket = Object.assign({}, draft, { id: ticketId });
        state.itSupportTickets = state.itSupportTickets || [];
        state.itSupportTickets.push(ticket);
        return { status: 200, body: { ok: true, item: list[idx], ticket } };
      }

      if ((m = pathName.match(/^\/api\/records\/([^/]+)\/(\d+)\/([^/]+)$/)) && method === 'POST') {
        const moduleKey = m[1];
        const id = Number(m[2]);
        const action = m[3];
        if (!state[moduleKey]) state[moduleKey] = [];
        const list = state[moduleKey];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        // "Hồ sơ Mở Mới/Sửa Chữa Siêu Thị sau khi lập xong không được xoá" — mirror ĐÚNG
        // rejectOperationDelete() ở routes/records.js: KHÔNG còn ngoại lệ nào (kể cả admin), khác hẳn
        // nhánh admin-only chung ngay dưới đây.
        if (action === 'delete' && (moduleKey === 'operationStoreOpenings' || moduleKey === 'operationRepairs')) {
          return { status: 403, body: { error: 'Hồ sơ Mở mới/Sửa chữa siêu thị sau khi đã lập không được phép xoá.' } };
        }
        // Xóa admin-only (mirrors routes/records.js deleteAdminOnly()/assertAdminForDelete() — dùng
        // CHUNG cho mọi collection đã ở dbo.Records, không có handler riêng trong actionHandlers).
        if (action === 'delete') {
          if (!freshUser.perms?.admin) return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới có quyền xóa dữ liệu ở module này' } };
          list.splice(idx, 1);
          return { status: 200, body: { ok: true } };
        }
        const handler = actionHandlers[`${moduleKey}:${action}`];
        if (!handler) return { status: 400, body: { error: `Mock chưa hỗ trợ hành động: ${moduleKey}/${action}` } };
        const hrTarget = list[idx].targetEndDate; // hrProcesses:edit — route thật trả thêm datesMoved
        const updated = await handler(freshUser, list[idx], body);
        list[idx] = updated;
        // Ticket sinh ra từ 1 task Onboarding/Offboarding (v2, xem hrProcesses:create-it-ticket) vừa
        // chuyển DONE -> ghi ngược kết quả IT báo cáo vào ĐÚNG task đã sinh ra ticket này (dùng
        // sourceTaskId để phân biệt task nào trong process, vì 1 process có thể có NHIỀU ticket) — mirror
        // ĐÚNG routes/records.js POST /itSupportTickets/:id/update-status (đoạn gọi
        // applyItTicketCompletionToHrProcessTask() NGAY SAU updateItTicketStatus() thành công). KHÔNG BAO
        // GIỜ đụng tới state.users ở đây.
        if (moduleKey === 'itSupportTickets' && action === 'update-status' && updated.status === 'DONE' && updated.sourceType && updated.sourceId != null) {
          const linkedCollection = recordActions.HR_LIFECYCLE_TICKET_SOURCE_COLLECTION[updated.sourceType];
          if (linkedCollection) {
            const linkedList = state[linkedCollection] || [];
            const linkedIdx = linkedList.findIndex(x => x.id === updated.sourceId);
            if (linkedIdx !== -1) linkedList[linkedIdx] = recordActions.applyItTicketCompletionToHrProcessTask(freshUser, linkedList[linkedIdx], updated);
          }
        }
        return { status: 200, body: { ok: true, item: updated, ...(moduleKey === 'hrProcesses' && action === 'edit' ? { datesMoved: hrTarget !== updated.targetEndDate, contractNote: null } : {}) } };
      }

      // ===== "📋 Kiểm Kê" Tab 1 "Kỳ Kiểm Kê" (Phase 1 MVP, 11/2026) — mirror ĐÚNG routes/stocktake.js
      // bằng CHÍNH các hàm thật lib/stocktakeEngine.js (không tự đoán lại logic state-machine/quyền),
      // cùng triết lý mọi nhánh khác trong file này. =====
      if (pathName === '/api/stocktake/sessions' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        const { canCloseStocktakePeriodForDept, canReopenStocktakePeriodForDept, canConfirmStocktake, canConfirmStocktakeForDept, resolveKiemKeInventoryDepts, sameDept } = require('../lib/stocktakeEngine');
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        const qs = new URL(url, 'http://x').searchParams;
        let allowedDepts = null;
        let dept = freshUser.dept;
        // scope=manage-all (MỚI, 12/2026, mirror ĐÚNG routes/stocktake.js — "🌐 Xem Tất Cả Siêu Thị" ở
        // Tab 1, CHỈ Admin) — trả THẲNG mọi kỳ, không lọc dept.
        let allDepts = false;
        if (qs.get('scope') === 'manage-all') {
          if (!freshUser.perms?.admin) return { status: 403, body: { error: 'Chỉ Admin được xem Kỳ Kiểm Kê của TẤT CẢ siêu thị cùng lúc' } };
          allDepts = true;
        } else if (qs.get('scope') === 'report') {
          // scope=report (12/2026, mirror ĐÚNG routes/stocktake.js — Tab 7 "📊 Báo Cáo" multi-store
          // picker ĐỘC LẬP với Tab 1/5, xem chú thích đầy đủ ở route thật) — trả thêm allowedDepts.
          allowedDepts = resolveKiemKeInventoryDepts(freshUser, state.stores || [], state.stocktakeUserAccess || []);
        } else {
          const qsDept = qs.get('dept');
          if (qsDept && qsDept !== freshUser.dept) {
            const allowed = freshUser.perms?.admin || canCloseStocktakePeriodForDept(freshUser, qsDept) || canReopenStocktakePeriodForDept(freshUser, qsDept)
              || (canConfirmStocktake(freshUser) && canConfirmStocktakeForDept(freshUser, qsDept));
            if (allowed) dept = qsDept;
          }
        }
        const filtered = allDepts ? (state.stocktakeSessions || [])
          : allowedDepts ? (state.stocktakeSessions || []).filter(s => allowedDepts.some(d => sameDept(d, s.dept)))
          : (state.stocktakeSessions || []).filter(s => sameDept(s.dept, dept));
        // batchSiblingCount — mirror ĐÚNG routes/stocktake.js (xem chú thích ở đó, 12/2026).
        const batchCounts = new Map();
        for (const s of (state.stocktakeSessions || [])) {
          if (s.batchId) batchCounts.set(s.batchId, (batchCounts.get(s.batchId) || 0) + 1);
        }
        // hasData — mirror ĐÚNG routes/stocktake.js (xem chú thích ở đó) để test Playwright xác nhận
        // được đúng nút "🗑️ Xoá" hiện/ẩn theo dữ liệu thật, không chỉ theo trạng thái.
        const sessionIdsWithData = new Set((state.stocktakeCounts || []).map(c => c.sessionId));
        const items = filtered.map(s => {
          let out = s;
          if (s.batchId && batchCounts.get(s.batchId) > 1) out = { ...out, batchSiblingCount: batchCounts.get(s.batchId) };
          if (s.trangThai === 'DANG_HOAT_DONG') out = { ...out, hasData: sessionIdsWithData.has(s.id) };
          return out;
        });
        return { status: 200, body: allowedDepts ? { items, allowedDepts } : { items } };
      }
      if (pathName === '/api/stocktake/sessions/open-depts' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        const { canManageStocktakePeriod, listOpenSessionsByLoaiKy, LOAI_KY } = require('../lib/stocktakeEngine');
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        if (!canManageStocktakePeriod(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý Kỳ Kiểm Kê' } };
        const loaiKy = new URL(url, 'http://x').searchParams.get('loaiKy') || '';
        if (![LOAI_KY.GOM_MA, LOAI_KY.THONG_KE].includes(loaiKy)) return { status: 400, body: { error: 'Loại kỳ không hợp lệ (phải là Gom Mã hoặc Kiểm Kê)' } };
        const items = listOpenSessionsByLoaiKy(state.stocktakeSessions || [], loaiKy).map(s => ({ dept: s.dept, tenKy: s.tenKy, trangThai: s.trangThai }));
        return { status: 200, body: { items } };
      }
      if (pathName === '/api/stocktake/sessions' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        const { canManageStocktakePeriod, buildNewSession } = require('../lib/stocktakeEngine');
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        if (!canManageStocktakePeriod(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý Kỳ Kiểm Kê' } };
        try {
          const dept = (freshUser.perms?.admin && body?.dept) ? String(body.dept).trim() : freshUser.dept;
          const batchId = (freshUser.perms?.admin && body?.batchId) ? String(body.batchId).trim() : null;
          if (!state.stocktakeSessions) state.stocktakeSessions = [];
          const item = buildNewSession({ ...body, dept, batchId }, freshUser, state.stocktakeSessions);
          state.stocktakeSessions.unshift(item);
          return { status: 200, body: { item } };
        } catch (err) {
          return { status: err.status || 500, body: { error: err.message } };
        }
      }
      // kkTransitionMatch (12/2026, mirror ĐÚNG routes/stocktake.js handleSessionTransition() sau khi
      // thêm batch-activate + Đóng Kỳ/Mở Lại theo phạm vi siêu thị kiemKePeriodCloseManage/kiemKePeriodReopenManage) — Kích
      // Hoạt dùng activateSessionBatch() (kích hoạt luôn các kỳ cùng batchId), Đóng/Mở Lại dùng đúng
      // canCloseStocktakePeriodForDept()/canReopenStocktakePeriodForDept() thay vì check cứng own-dept.
      const kkTransitionMatch = pathName.match(/^\/api\/stocktake\/sessions\/(\d+)\/(activate|close|reopen)$/);
      if (kkTransitionMatch && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        const {
          canManageStocktakePeriod, canCloseStocktakePeriodAtAll, canReopenStocktakePeriodAtAll,
          canCloseStocktakePeriodForDept, canReopenStocktakePeriodForDept,
          activateSessionBatch, closeSessionBatch, reopenSessionBatch
        } = require('../lib/stocktakeEngine');
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        const id = Number(kkTransitionMatch[1]);
        const action = kkTransitionMatch[2];
        const checkPermMap = { activate: canManageStocktakePeriod, close: canCloseStocktakePeriodAtAll, reopen: canReopenStocktakePeriodAtAll };
        if (!checkPermMap[action](freshUser)) return { status: 403, body: { error: 'Bạn không có quyền thực hiện thao tác này trên Kỳ Kiểm Kê' } };
        try {
          const arr = state.stocktakeSessions || [];
          const item = arr.find(s => s.id === id);
          if (!item) return { status: 404, body: { error: 'Không tìm thấy kỳ kiểm kê' } };
          const itemAccessFnMap = {
            activate: () => !!(freshUser.perms?.admin || item.dept === freshUser.dept),
            close: () => canCloseStocktakePeriodForDept(freshUser, item.dept),
            reopen: () => canReopenStocktakePeriodForDept(freshUser, item.dept)
          };
          if (!itemAccessFnMap[action]()) return { status: 403, body: { error: 'Kỳ kiểm kê không thuộc phạm vi siêu thị bạn được phép thao tác' } };
          // closeSessionBatch/reopenSessionBatch — mirror ĐÚNG routes/stocktake.js (12/2026, "tôi chốt
          // không đóng kỳ riêng lẻ siêu thị mà đóng cả kỳ là đóng hết các st trong kỳ đó").
          const batchFnMap = { activate: activateSessionBatch, close: closeSessionBatch, reopen: reopenSessionBatch };
          const result = batchFnMap[action](arr, id, freshUser);
          return { status: 200, body: { item: result.item, siblings: result.siblings } };
        } catch (err) {
          return { status: err.status || 500, body: { error: err.message } };
        }
      }
      // PATCH/DELETE /sessions/:id (MỚI, 12/2026 — Sửa/Xoá kỳ; MỞ RỘNG sau đó theo "Sửa, xóa, kích hoạt
      // cho kỳ và ảnh hưởng all st thuộc kỳ đó" — dùng editSessionMetaBatch()/deleteDraftSessionBatch()
      // CÙNG khuôn Kích Hoạt/Đóng/Mở Lại ở trên) — cùng gate canManageStocktakePeriod + own-dept cho DÒNG
      // VỪA BẤM như Kích Hoạt (xem routes/stocktake.js); quyền cho từng sibling nằm BÊN TRONG 2 hàm Batch.
      const kkSessionIdMatch = pathName.match(/^\/api\/stocktake\/sessions\/(\d+)$/);
      if (kkSessionIdMatch && (method === 'PATCH' || method === 'DELETE')) {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        const { canManageStocktakePeriod, editSessionMetaBatch, deleteDraftSessionBatch } = require('../lib/stocktakeEngine');
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        if (!canManageStocktakePeriod(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền thực hiện thao tác này trên Kỳ Kiểm Kê' } };
        const id = Number(kkSessionIdMatch[1]);
        try {
          const arr = state.stocktakeSessions || [];
          const item = arr.find(s => s.id === id);
          if (!item) return { status: 404, body: { error: 'Không tìm thấy kỳ kiểm kê' } };
          if (!(freshUser.perms?.admin || item.dept === freshUser.dept)) return { status: 403, body: { error: 'Kỳ kiểm kê không thuộc phạm vi siêu thị bạn được phép thao tác' } };
          if (method === 'PATCH') {
            const result = editSessionMetaBatch(arr, id, freshUser, body);
            return { status: 200, body: { item: result.item, siblings: result.siblings } };
          }
          // DELETE — mirror route thật: tra TOÀN BỘ batch (không chỉ id được bấm) để biết sibling nào đã
          // có dữ liệu quét trước khi gọi deleteDraftSessionBatch() (xem chú thích đầy đủ ở route thật).
          const batchSessionIds = item.batchId ? arr.filter(s => s.batchId === item.batchId).map(s => s.id) : [id];
          const counts = (state.stocktakeCounts || []).filter(c => batchSessionIds.includes(c.sessionId));
          const result = deleteDraftSessionBatch(arr, id, freshUser, counts);
          return { status: 200, body: { item: result.item, siblings: result.siblings } };
        } catch (err) {
          return { status: err.status || 500, body: { error: err.message } };
        }
      }

      // ===== "📋 Kiểm Kê" Tab 8 Cấu Hình Người Dùng + Tab 2/3/4 Gom Mã/Kiểm Đếm/Kiểm Soát (12/2026) —
      // mirror ĐÚNG routes/stocktake.js bằng CHÍNH các hàm thật lib/stocktakeEngine.js, kể cả 3-LỚP kiểm
      // tra (quyền tab / allowlist theo quầy kệ / kỳ đang hoạt động đúng loại) — xem assertStocktakeScanAllowed()
      // (routes/stocktake.js, không export được nên lặp lại ĐÚNG logic ở đây bằng các hàm thật đã export).
      const stockEngine2 = () => require('../lib/stocktakeEngine');
      function kkAssertScanAllowedMock(freshUser, mode, shelfLocationId, sessionId, opts) {
        const { canDoStocktakeGomMa, canDoStocktakeKiemDem, canDoStocktakeKiemSoat, canUserDoStocktakeOnShelf, findActiveSession, isShelfConfirmed, LOAI_KY } = stockEngine2();
        const checkFn = { GOM_MA: canDoStocktakeGomMa, KIEM_DEM: canDoStocktakeKiemDem, KIEM_SOAT: canDoStocktakeKiemSoat }[mode];
        if (!checkFn) { const e = new Error('Hành động không hợp lệ'); e.status = 400; throw e; }
        if (!checkFn(freshUser)) { const e = new Error('Bạn không có quyền thực hiện hành động này (Lớp 1 — quyền tab)'); e.status = 403; throw e; }
        const loc = (state.kiemKeShelfLocations || []).find(l => l.id === shelfLocationId);
        if (!loc) { const e = new Error('Không tìm thấy quầy kệ'); e.status = 404; throw e; }
        // Khoá Quầy Kệ (MỚI, 12/2026) — mirror ĐÚNG nhánh mới ở assertStocktakeScanAllowed() thật
        // (routes/stocktake.js): admin bypass, chặn TRƯỚC Lớp 2 allowlist.
        if (loc.kiemKeLocked && !freshUser?.perms?.admin) {
          const e = new Error('Quầy kệ này đang bị KHOÁ bởi IT/Quản lý — liên hệ để được Mở Khoá trước khi thao tác Gom Mã/Kiểm Đếm/Kiểm Soát.'); e.status = 409; throw e;
        }
        const access = state.stocktakeUserAccess || [];
        if (!canUserDoStocktakeOnShelf(access, freshUser.username, loc.dept, shelfLocationId, mode)) {
          const e = new Error('Bạn chưa được cấp quyền thao tác hành động này trên quầy kệ này (Lớp 2 — Cấu Hình Người Dùng)'); e.status = 403; throw e;
        }
        const requiredLoaiKy = mode === 'GOM_MA' ? LOAI_KY.GOM_MA : LOAI_KY.THONG_KE;
        const activeSession = findActiveSession(state.stocktakeSessions || [], loc.dept, requiredLoaiKy);
        if (!activeSession) { const e = new Error(`Siêu thị "${loc.dept}" chưa có kỳ ${requiredLoaiKy === LOAI_KY.GOM_MA ? 'Gom Mã' : 'Kiểm Kê'} đang hoạt động (Lớp 3 — Kỳ Kiểm Kê)`); e.status = 409; throw e; }
        if (activeSession.id !== sessionId) { const e = new Error('Kỳ kiểm kê đã đổi (không còn đúng kỳ đang hoạt động) — vui lòng tải lại trang'); e.status = 409; throw e; }
        if (mode === 'KIEM_DEM' && !opts?.skipConfirmedCheck) {
          const confirmations = state.stocktakeShelfConfirmations || [];
          if (isShelfConfirmed(confirmations, sessionId, shelfLocationId)) {
            const e = new Error('Quầy kệ này đã được Xác Nhận ở Tab "Xác Nhận" — không thể Kiểm Đếm tiếp (cần gỡ Xác Nhận trước nếu cần sửa)'); e.status = 409; throw e;
          }
        }
        if (mode === 'KIEM_SOAT' && !opts?.skipConfirmedCheck) {
          const soatConfirmations = state.stocktakeShelfKiemSoatConfirmations || [];
          if (isShelfConfirmed(soatConfirmations, sessionId, shelfLocationId)) {
            const e = new Error('Quầy kệ này đã được Xác Nhận Kiểm Soát ở Tab "Xác Nhận" — không thể Kiểm Soát tiếp (cần gỡ Xác Nhận Kiểm Soát trước nếu cần sửa)'); e.status = 409; throw e;
          }
        }
        // mode === 'GOM_MA' (MỚI, 12/2026) — CÙNG khuôn KIEM_SOAT ngay trên, collection riêng.
        if (mode === 'GOM_MA' && !opts?.skipConfirmedCheck) {
          const gomMaConfirmations = state.stocktakeShelfGomMaConfirmations || [];
          if (isShelfConfirmed(gomMaConfirmations, sessionId, shelfLocationId)) {
            const e = new Error('Quầy kệ này đã được Xác Nhận Gom Mã ở Tab "Xác Nhận" — không thể Gom Mã tiếp (cần gỡ Xác Nhận Gom Mã trước nếu cần sửa)'); e.status = 409; throw e;
          }
        }
        return loc;
      }

      if (pathName === '/api/stocktake/user-access' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        const { canManageStocktakeUserAccess } = stockEngine2();
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        if (!canManageStocktakeUserAccess(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý Cấu Hình Người Dùng của Kiểm Kê' } };
        return { status: 200, body: { items: state.stocktakeUserAccess || [] } };
      }
      if (pathName === '/api/stocktake/user-access' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        const { canManageStocktakeUserAccess, upsertUserAccessRows } = stockEngine2();
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        if (!canManageStocktakeUserAccess(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý Cấu Hình Người Dùng của Kiểm Kê' } };
        try {
          const { access } = upsertUserAccessRows(state.stocktakeUserAccess || [], body, freshUser);
          state.stocktakeUserAccess = access;
          return { status: 200, body: { items: access } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      const kkUserAccessDelMatch = pathName.match(/^\/api\/stocktake\/user-access\/(\d+)$/);
      if (kkUserAccessDelMatch && method === 'DELETE') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canManageStocktakeUserAccess, removeUserAccessRow } = stockEngine2();
        if (!canManageStocktakeUserAccess(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý Cấu Hình Người Dùng của Kiểm Kê' } };
        try {
          state.stocktakeUserAccess = removeUserAccessRow(state.stocktakeUserAccess || [], Number(kkUserAccessDelMatch[1]));
          return { status: 200, body: { ok: true } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      if (pathName === '/api/stocktake/assignable-users' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canManageStocktakeUserAccess } = stockEngine2();
        if (!canManageStocktakeUserAccess(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý Cấu Hình Người Dùng của Kiểm Kê' } };
        return { status: 200, body: { items: (state.users || []).filter(u => u.active !== false).map(u => ({ username: u.username, name: u.name, dept: u.dept })) } };
      }
      if (pathName === '/api/stocktake/my-shelf-locations' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canDoStocktakeGomMa, canDoStocktakeKiemDem, canDoStocktakeKiemSoat, MODE_ACCESS_FIELD } = stockEngine2();
        const mode = new URL(url, 'http://x').searchParams.get('mode');
        const checkFn = { GOM_MA: canDoStocktakeGomMa, KIEM_DEM: canDoStocktakeKiemDem, KIEM_SOAT: canDoStocktakeKiemSoat }[mode];
        if (!checkFn) return { status: 400, body: { error: 'Hành động không hợp lệ' } };
        if (!checkFn(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền thực hiện hành động này' } };
        const allowedIds = new Set((state.stocktakeUserAccess || []).filter(a => a.username === freshUser.username && a[MODE_ACCESS_FIELD[mode]] === true).map(a => a.shelfLocationId));
        const items = (state.kiemKeShelfLocations || []).filter(l => allowedIds.has(l.id) && l.active !== false);
        return { status: 200, body: { items } };
      }
      if (pathName === '/api/stocktake/active-session-for-shelf' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canDoStocktakeGomMa, canDoStocktakeKiemDem, canDoStocktakeKiemSoat, canUserDoStocktakeOnShelf, findActiveSession, LOAI_KY } = stockEngine2();
        const q = new URL(url, 'http://x').searchParams;
        const shelfLocationId = Number(q.get('shelfLocationId'));
        const mode = q.get('mode');
        const checkFn = { GOM_MA: canDoStocktakeGomMa, KIEM_DEM: canDoStocktakeKiemDem, KIEM_SOAT: canDoStocktakeKiemSoat }[mode];
        if (!checkFn) return { status: 400, body: { error: 'Hành động không hợp lệ' } };
        if (!checkFn(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền thực hiện hành động này' } };
        const loc = (state.kiemKeShelfLocations || []).find(l => l.id === shelfLocationId);
        if (!loc) return { status: 404, body: { error: 'Không tìm thấy quầy kệ' } };
        if (!canUserDoStocktakeOnShelf(state.stocktakeUserAccess || [], freshUser.username, loc.dept, shelfLocationId, mode)) {
          return { status: 403, body: { error: 'Bạn chưa được cấp quyền thao tác hành động này trên quầy kệ này' } };
        }
        const requiredLoaiKy = mode === 'GOM_MA' ? LOAI_KY.GOM_MA : LOAI_KY.THONG_KE;
        const activeSession = findActiveSession(state.stocktakeSessions || [], loc.dept, requiredLoaiKy);
        // shelfConfirmed (11/2026, vá lỗi UX thật phát hiện qua audit chéo — mirror ĐÚNG routes/
        // stocktake.js: CHỈ mode KIEM_DEM mới kiểm tra Lớp 4, để client khoá/báo ngay lúc chọn quầy kệ
        // thay vì đợi tới lúc quét mới biết đã bị Xác Nhận).
        let shelfConfirmed = false;
        let shelfKiemSoatConfirmed = false;
        let shelfGomMaConfirmed = false;
        if (mode === 'KIEM_DEM' && activeSession) {
          const { isShelfConfirmed } = stockEngine2();
          shelfConfirmed = isShelfConfirmed(state.stocktakeShelfConfirmations || [], activeSession.id, shelfLocationId);
        }
        if (mode === 'KIEM_SOAT' && activeSession) {
          const { isShelfConfirmed } = stockEngine2();
          shelfKiemSoatConfirmed = isShelfConfirmed(state.stocktakeShelfKiemSoatConfirmations || [], activeSession.id, shelfLocationId);
        }
        if (mode === 'GOM_MA' && activeSession) {
          const { isShelfConfirmed } = stockEngine2();
          shelfGomMaConfirmed = isShelfConfirmed(state.stocktakeShelfGomMaConfirmations || [], activeSession.id, shelfLocationId);
        }
        // shelfLocked (MỚI, 12/2026) — mirror ĐÚNG route thật.
        const shelfLocked = !!(loc.kiemKeLocked && !freshUser?.perms?.admin);
        return { status: 200, body: { session: activeSession || null, shelfConfirmed, shelfKiemSoatConfirmed, shelfGomMaConfirmed, shelfLocked, loc: { id: loc.id, code: loc.code, name: loc.name, dept: loc.dept } } };
      }
      // Khoá/Mở Khoá Quầy Kệ (MỚI, 12/2026) — mirror ĐÚNG 2 route thật POST /api/stocktake/shelf-locations/
      // lock|unlock (routes/stocktake.js).
      const kkShelfLockMatch = pathName.match(/^\/api\/stocktake\/shelf-locations\/(lock|unlock)$/);
      if (kkShelfLockMatch && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canManageStocktakeShelfLock, canManageStocktakeShelfLockForDept } = stockEngine2();
        if (!canManageStocktakeShelfLock(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền Khoá/Mở Khoá Quầy Kệ' } };
        const locked = kkShelfLockMatch[1] === 'lock';
        const ids = Array.isArray(body?.shelfLocationIds) ? body.shelfLocationIds.map(Number).filter(Number.isFinite) : [];
        if (!ids.length) return { status: 400, body: { error: 'Thiếu danh sách quầy kệ' } };
        const idSet = new Set(ids);
        for (const loc of (state.kiemKeShelfLocations || [])) {
          if (!idSet.has(loc.id)) continue;
          if (!canManageStocktakeShelfLockForDept(freshUser, loc.dept)) return { status: 403, body: { error: `Quầy kệ "${loc.code}" không thuộc phạm vi siêu thị bạn được phép Khoá/Mở Khoá` } };
          loc.kiemKeLocked = locked;
          if (locked) { loc.kiemKeLockedBy = freshUser.username; loc.kiemKeLockedByName = freshUser.name || freshUser.username; loc.kiemKeLockedAt = new Date().toISOString(); }
          else { delete loc.kiemKeLockedBy; delete loc.kiemKeLockedByName; delete loc.kiemKeLockedAt; }
        }
        const items = (state.kiemKeShelfLocations || []).filter(l => idSet.has(l.id));
        return { status: 200, body: { items } };
      }
      // CRUD kiemKeShelfLocations (MỚI, 12/2026 — danh mục quầy kệ RIÊNG của Kiểm Kê, tách khỏi
      // shelfLocations dùng chung Kiểm Soát Hàng Hóa) — mirror ĐÚNG routes/stocktake.js
      // POST/PATCH/DELETE /api/stocktake/shelf-locations[/:id].
      if (pathName === '/api/stocktake/shelf-locations' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canManageStocktakeShelfConfig } = stockEngine2();
        if (!canManageStocktakeShelfConfig(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền Cấu Hình Quầy Kệ' } };
        const dept = String(body?.dept || '').trim();
        const code = String(body?.code || '').trim();
        const name = String(body?.name || '').trim();
        if (!dept) return { status: 400, body: { error: 'Vui lòng chọn siêu thị' } };
        if (!code) return { status: 400, body: { error: 'Vui lòng nhập mã quầy kệ' } };
        if (!name) return { status: 400, body: { error: 'Vui lòng nhập tên quầy kệ' } };
        if (!freshUser.perms?.admin && dept !== freshUser.dept) return { status: 403, body: { error: 'Chỉ tạo được quầy kệ cho siêu thị của bạn' } };
        state.kiemKeShelfLocations = state.kiemKeShelfLocations || [];
        if (state.kiemKeShelfLocations.some(l => l.dept === dept && String(l.code).toLowerCase() === code.toLowerCase())) {
          return { status: 409, body: { error: `Siêu thị "${dept}" đã có quầy kệ mã "${code}"` } };
        }
        const created = { id: Date.now() + Math.floor(Math.random() * 100000), dept, code, name, active: true };
        state.kiemKeShelfLocations.push(created);
        return { status: 200, body: { item: created } };
      }
      const kkShelfCrudMatch = pathName.match(/^\/api\/stocktake\/shelf-locations\/(\d+)$/);
      if (kkShelfCrudMatch && (method === 'PATCH' || method === 'DELETE')) {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canManageStocktakeShelfConfig } = stockEngine2();
        if (!canManageStocktakeShelfConfig(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền Cấu Hình Quầy Kệ' } };
        const id = Number(kkShelfCrudMatch[1]);
        state.kiemKeShelfLocations = state.kiemKeShelfLocations || [];
        const idx = state.kiemKeShelfLocations.findIndex(l => l.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy quầy kệ' } };
        const loc = state.kiemKeShelfLocations[idx];
        if (!freshUser.perms?.admin && loc.dept !== freshUser.dept) return { status: 403, body: { error: 'Quầy kệ không thuộc siêu thị của bạn' } };
        if (method === 'DELETE') {
          state.kiemKeShelfLocations.splice(idx, 1);
          return { status: 200, body: { ok: true } };
        }
        if (body?.code !== undefined) {
          const newCode = String(body.code).trim();
          if (!newCode) return { status: 400, body: { error: 'Mã quầy kệ không được để trống' } };
          if (state.kiemKeShelfLocations.some(l => l.id !== id && l.dept === loc.dept && String(l.code).toLowerCase() === newCode.toLowerCase())) {
            return { status: 409, body: { error: `Siêu thị "${loc.dept}" đã có quầy kệ mã "${newCode}"` } };
          }
          loc.code = newCode;
        }
        if (body?.name !== undefined) {
          const newName = String(body.name).trim();
          if (!newName) return { status: 400, body: { error: 'Tên quầy kệ không được để trống' } };
          loc.name = newName;
        }
        if (body?.active !== undefined) loc.active = !!body.active;
        return { status: 200, body: { item: loc } };
      }
      if (pathName === '/api/stocktake/counts' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const q = new URL(url, 'http://x').searchParams;
        const sessionId = Number(q.get('sessionId'));
        const shelfLocationId = q.has('shelfLocationId') ? Number(q.get('shelfLocationId')) : null;
        const items = (state.stocktakeCounts || []).filter(c => c.sessionId === sessionId && (shelfLocationId === null || c.shelfLocationId === shelfLocationId));
        return { status: 200, body: { items } };
      }
      if (pathName === '/api/stocktake/counts/scan' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        try {
          const sessionId = Number(body?.sessionId);
          const shelfLocationId = Number(body?.shelfLocationId);
          const mode = String(body?.mode || '').trim();
          const loc = kkAssertScanAllowedMock(freshUser, mode, shelfLocationId, sessionId);
          const { upsertScanCount } = stockEngine2();
          const arr = state.stocktakeCounts || (state.stocktakeCounts = []);
          const clientScanId = body?.clientScanId ? String(body.clientScanId).trim().slice(0, 100) : '';
          const row = upsertScanCount(arr, body, { dept: loc.dept, shelfLocationLabel: `${loc.code} — ${loc.name}`, maVach: body?.maVach, tenHang: body?.tenHang }, freshUser, clientScanId);
          return { status: 200, body: { item: row } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      const kkCountMatch = pathName.match(/^\/api\/stocktake\/counts\/(\d+)$/);
      if (kkCountMatch && (method === 'PUT' || method === 'DELETE')) {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const id = Number(kkCountMatch[1]);
        try {
          const existingRow = (state.stocktakeCounts || []).find(c => c.id === id);
          if (!existingRow) return { status: 404, body: { error: 'Không tìm thấy dòng kiểm kê' } };
          const mode = method === 'PUT' ? String(body?.mode || '').trim() : String(new URL(url, 'http://x').searchParams.get('mode') || '').trim();
          kkAssertScanAllowedMock(freshUser, mode, existingRow.shelfLocationId, existingRow.sessionId);
          if (method === 'PUT') {
            const { editCountValue } = stockEngine2();
            const updated = editCountValue(state.stocktakeCounts, id, mode, body?.qty, freshUser);
            return { status: 200, body: { item: updated } };
          }
          const { deleteCountRow } = stockEngine2();
          state.stocktakeCounts = deleteCountRow(state.stocktakeCounts, id);
          return { status: 200, body: { ok: true } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }

      // ===== Tab 6 "Xác Nhận" (12/2026) — mirror ĐÚNG routes/stocktake.js bằng CHÍNH các hàm thật
      // lib/stocktakeEngine.js, cùng khuôn Tab 2/3/4 ngay trên. =====
      if (pathName === '/api/stocktake/shelf-confirmations' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const sessionId = Number(new URL(url, 'http://x').searchParams.get('sessionId'));
        const items = (state.stocktakeShelfConfirmations || []).filter(c => c.sessionId === sessionId);
        return { status: 200, body: { items } };
      }
      if (pathName === '/api/stocktake/shelf-confirmations' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        try {
          const sessionId = Number(body?.sessionId);
          const shelfLocationId = Number(body?.shelfLocationId);
          const loc = kkAssertScanAllowedMock(freshUser, 'KIEM_DEM', shelfLocationId, sessionId, { skipConfirmedCheck: true });
          const { confirmShelf } = stockEngine2();
          const arr = state.stocktakeShelfConfirmations || (state.stocktakeShelfConfirmations = []);
          const row = confirmShelf(arr, { sessionId, shelfLocationId, dept: loc.dept, shelfLocationLabel: `${loc.code} — ${loc.name}` }, freshUser);
          return { status: 200, body: { item: row } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      const kkShelfConfirmDelMatch = pathName.match(/^\/api\/stocktake\/shelf-confirmations\/(\d+)$/);
      if (kkShelfConfirmDelMatch && method === 'DELETE') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const id = Number(kkShelfConfirmDelMatch[1]);
        try {
          const existingRow = (state.stocktakeShelfConfirmations || []).find(c => c.id === id);
          if (!existingRow) return { status: 404, body: { error: 'Không tìm thấy xác nhận quầy kệ này' } };
          kkAssertScanAllowedMock(freshUser, 'KIEM_DEM', existingRow.shelfLocationId, existingRow.sessionId, { skipConfirmedCheck: true });
          const { unconfirmShelf } = stockEngine2();
          state.stocktakeShelfConfirmations = unconfirmShelf(state.stocktakeShelfConfirmations, id);
          return { status: 200, body: { ok: true } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      // Xác Nhận Kiểm Soát từng quầy kệ (12/2026) — mirror NGUYÊN 3 route Kiểm Đếm ngay trên, chỉ khác
      // collection `stocktakeShelfKiemSoatConfirmations` + mode 'KIEM_SOAT'.
      if (pathName === '/api/stocktake/shelf-kiem-soat-confirmations' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const sessionId = Number(new URL(url, 'http://x').searchParams.get('sessionId'));
        const items = (state.stocktakeShelfKiemSoatConfirmations || []).filter(c => c.sessionId === sessionId);
        return { status: 200, body: { items } };
      }
      if (pathName === '/api/stocktake/shelf-kiem-soat-confirmations' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        try {
          const sessionId = Number(body?.sessionId);
          const shelfLocationId = Number(body?.shelfLocationId);
          const loc = kkAssertScanAllowedMock(freshUser, 'KIEM_SOAT', shelfLocationId, sessionId, { skipConfirmedCheck: true });
          const { confirmShelf } = stockEngine2();
          const arr = state.stocktakeShelfKiemSoatConfirmations || (state.stocktakeShelfKiemSoatConfirmations = []);
          const row = confirmShelf(arr, { sessionId, shelfLocationId, dept: loc.dept, shelfLocationLabel: `${loc.code} — ${loc.name}` }, freshUser);
          return { status: 200, body: { item: row } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      const kkSoatShelfConfirmDelMatch = pathName.match(/^\/api\/stocktake\/shelf-kiem-soat-confirmations\/(\d+)$/);
      if (kkSoatShelfConfirmDelMatch && method === 'DELETE') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const id = Number(kkSoatShelfConfirmDelMatch[1]);
        try {
          const existingRow = (state.stocktakeShelfKiemSoatConfirmations || []).find(c => c.id === id);
          if (!existingRow) return { status: 404, body: { error: 'Không tìm thấy xác nhận quầy kệ này' } };
          kkAssertScanAllowedMock(freshUser, 'KIEM_SOAT', existingRow.shelfLocationId, existingRow.sessionId, { skipConfirmedCheck: true });
          const { unconfirmShelf } = stockEngine2();
          state.stocktakeShelfKiemSoatConfirmations = unconfirmShelf(state.stocktakeShelfKiemSoatConfirmations, id);
          return { status: 200, body: { ok: true } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      // Xác Nhận Gom Mã từng quầy kệ (MỚI, 12/2026) — mirror NGUYÊN 3 route Kiểm Soát ngay trên, chỉ
      // khác collection `stocktakeShelfGomMaConfirmations` + mode 'GOM_MA'.
      if (pathName === '/api/stocktake/shelf-gom-ma-confirmations' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const sessionId = Number(new URL(url, 'http://x').searchParams.get('sessionId'));
        const items = (state.stocktakeShelfGomMaConfirmations || []).filter(c => c.sessionId === sessionId);
        return { status: 200, body: { items } };
      }
      if (pathName === '/api/stocktake/shelf-gom-ma-confirmations' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        try {
          const sessionId = Number(body?.sessionId);
          const shelfLocationId = Number(body?.shelfLocationId);
          const loc = kkAssertScanAllowedMock(freshUser, 'GOM_MA', shelfLocationId, sessionId, { skipConfirmedCheck: true });
          const { confirmShelf } = stockEngine2();
          const arr = state.stocktakeShelfGomMaConfirmations || (state.stocktakeShelfGomMaConfirmations = []);
          const row = confirmShelf(arr, { sessionId, shelfLocationId, dept: loc.dept, shelfLocationLabel: `${loc.code} — ${loc.name}` }, freshUser);
          return { status: 200, body: { item: row } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      const kkGomMaShelfConfirmDelMatch = pathName.match(/^\/api\/stocktake\/shelf-gom-ma-confirmations\/(\d+)$/);
      if (kkGomMaShelfConfirmDelMatch && method === 'DELETE') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const id = Number(kkGomMaShelfConfirmDelMatch[1]);
        try {
          const existingRow = (state.stocktakeShelfGomMaConfirmations || []).find(c => c.id === id);
          if (!existingRow) return { status: 404, body: { error: 'Không tìm thấy xác nhận quầy kệ này' } };
          kkAssertScanAllowedMock(freshUser, 'GOM_MA', existingRow.shelfLocationId, existingRow.sessionId, { skipConfirmedCheck: true });
          const { unconfirmShelf } = stockEngine2();
          state.stocktakeShelfGomMaConfirmations = unconfirmShelf(state.stocktakeShelfGomMaConfirmations, id);
          return { status: 200, body: { ok: true } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }
      const kkConfirmAllMatch = pathName.match(/^\/api\/stocktake\/sessions\/(\d+)\/confirm-all$/);
      if (kkConfirmAllMatch && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { canConfirmStocktake, closeSession, listUnconfirmedCountedShelfIds, listUnconfirmedSoatedShelfIds, LOAI_KY } = stockEngine2();
        if (!canConfirmStocktake(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền Xác Nhận Toàn Bộ Đợt Kiểm Kê' } };
        const id = Number(kkConfirmAllMatch[1]);
        const session = (state.stocktakeSessions || []).find(s => s.id === id);
        if (!session) return { status: 404, body: { error: 'Không tìm thấy kỳ kiểm kê' } };
        if (!freshUser.perms?.admin && session.dept !== freshUser.dept) return { status: 403, body: { error: 'Kỳ kiểm kê không thuộc siêu thị của bạn' } };
        if (session.loaiKy !== LOAI_KY.THONG_KE) return { status: 400, body: { error: 'Chỉ Xác Nhận Toàn Bộ Đợt được cho Kỳ Kiểm Kê' } };
        const unconfirmedIds = listUnconfirmedCountedShelfIds(state.stocktakeCounts || [], state.stocktakeShelfConfirmations || [], id);
        const unconfirmedSoatIds = listUnconfirmedSoatedShelfIds(state.stocktakeCounts || [], state.stocktakeShelfKiemSoatConfirmations || [], id);
        if (unconfirmedIds.length || unconfirmedSoatIds.length) {
          const labelOf = (sid) => { const loc = (state.kiemKeShelfLocations || []).find(l => l.id === sid); return loc ? `${loc.code} — ${loc.name}` : `#${sid}`; };
          const parts = [];
          if (unconfirmedIds.length) parts.push(`${unconfirmedIds.length} quầy kệ đã Kiểm Đếm nhưng CHƯA Xác Nhận: ${unconfirmedIds.map(labelOf).join(', ')}`);
          if (unconfirmedSoatIds.length) parts.push(`${unconfirmedSoatIds.length} quầy kệ đã Kiểm Soát nhưng CHƯA Xác Nhận Kiểm Soát: ${unconfirmedSoatIds.map(labelOf).join(', ')}`);
          return { status: 409, body: { error: `Còn ${parts.join('; ')}` } };
        }
        try {
          const updated = closeSession(state.stocktakeSessions, id, freshUser);
          return { status: 200, body: { item: updated } };
        } catch (err) { return { status: err.status || 500, body: { error: err.message } }; }
      }

      // ===== Tab 7 "📊 Báo Cáo" (11/2026, SỬA lại theo phản hồi người dùng: kỳ Thống Kê KHÔNG còn tự trộn
      // Gom Mã của 1 kỳ khác vào — mỗi kỳ có báo cáo riêng, độc lập; so sánh 2 kỳ bất kỳ dùng riêng tham
      // số compareSessionId, người dùng tự chọn) — mirror ĐƠN GIẢN HOÁ routes/stocktake.js GET /report
      // bằng CHÍNH finalCountQty()/LOAI_KY/TRANG_THAI/userHasAnyStocktakeAccessToDept() thật (lib/
      // stocktakeEngine.js), cùng tinh thần mock "__mockSystemInventoryRows" đã dùng cho /api/shelf-stock/
      // system-inventory ở trên — test tự seed state.__mockStocktakeReportInventoryByDept (dept -> rows
      // thô chưa gộp) khi cần kiểm chứng cột Tồn Kho Hệ Thống; không seed thì systemConfigured=false.
      if (pathName === '/api/stocktake/report' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser) return { status: 401, body: { error: 'Hết phiên làm việc' } };
        const { hasModuleAccessServer } = require('../lib/recordViewScope');
        if (!hasModuleAccessServer(freshUser, 'kiemKe')) return { status: 403, body: { error: 'Bạn không có quyền truy cập module Kiểm Kê' } };
        const { canViewStocktakeReport, finalCountQty, LOAI_KY, TRANG_THAI, userHasAnyStocktakeAccessToDept, buildPriceMapFromRows, computeValueBreakdown } = stockEngine2();
        if (!canViewStocktakeReport(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền "📊 Tab 7: Xem Báo Cáo" của Kiểm Kê' } };
        const qs = new URL(url, 'http://x').searchParams;
        const sessionId = Number(qs.get('sessionId'));
        if (!Number.isFinite(sessionId)) return { status: 400, body: { error: 'Thiếu sessionId' } };
        const sessions = state.stocktakeSessions || [];
        const session = sessions.find(s => s.id === sessionId);
        if (!session) return { status: 404, body: { error: 'Không tìm thấy kỳ kiểm kê' } };
        const assertCanView = (sess) => {
          if (freshUser.perms?.admin || sess.dept === freshUser.dept) return null;
          const access = state.stocktakeUserAccess || [];
          if (!userHasAnyStocktakeAccessToDept(access, freshUser.username, sess.dept)) {
            return { status: 403, body: { error: 'Kỳ kiểm kê không thuộc siêu thị của bạn' } };
          }
          return null;
        };
        const denied = assertCanView(session);
        if (denied) return denied;
        const { aggregateSystemInventoryRowsByMaHang } = require('../lib/shelfInventoryAggregate');
        const invByDept = state.__mockStocktakeReportInventoryByDept || {};
        const getSystemMap = (dept) => {
          const raw = invByDept[dept];
          if (!raw) return null;
          const rows = aggregateSystemInventoryRowsByMaHang(raw);
          const map = new Map();
          rows.forEach(r => { if (r.maHang) map.set(String(r.maHang), { soLuongTon: Number(r.soLuongTon) || 0, tenHang: r.tenHang || '', maVach: r.maVach || '' }); });
          return map;
        };
        const sumByMaHang = (sid, valueFn) => {
          const map = new Map();
          (state.stocktakeCounts || []).forEach(c => {
            if (c.sessionId !== sid || !c.maHang) return;
            const key = String(c.maHang);
            const existing = map.get(key) || { tenHang: c.tenHang || '', maVach: c.maVach || '', total: 0 };
            existing.total += valueFn(c);
            if (!existing.tenHang && c.tenHang) existing.tenHang = c.tenHang;
            if (!existing.maVach && c.maVach) existing.maVach = c.maVach;
            map.set(key, existing);
          });
          return map;
        };
        // computePrimaryRows(sess) -> { rows, finalMap } — ĐÚNG khuôn computeSessionPrimaryRows() thật,
        // dùng chung cho cả kỳ chính lẫn kỳ so sánh (compareSessionId).
        const computePrimaryRows = (sess) => {
          if (sess.loaiKy === LOAI_KY.THONG_KE) {
            const kiemDemMap = sumByMaHang(sess.id, c => Number(c.slKiemDem) || 0);
            const kiemSoatMap = sumByMaHang(sess.id, c => (typeof c.slKiemSoat === 'number' ? c.slKiemSoat : 0));
            const hasKiemSoat = new Map();
            (state.stocktakeCounts || []).forEach(c => { if (c.sessionId === sess.id && c.maHang && typeof c.slKiemSoat === 'number') hasKiemSoat.set(String(c.maHang), true); });
            const finalMap = sumByMaHang(sess.id, c => finalCountQty(c));
            const maHangSet = new Set([...kiemDemMap.keys(), ...kiemSoatMap.keys()]);
            const rows = [...maHangSet].map(maHang => {
              const kd = kiemDemMap.get(maHang), ks = kiemSoatMap.get(maHang), fin = finalMap.get(maHang);
              return {
                maHang, tenHang: (kd && kd.tenHang) || (ks && ks.tenHang) || '',
                maVach: (kd && kd.maVach) || (ks && ks.maVach) || '',
                kiemDemQty: kd ? kd.total : 0,
                kiemSoatQty: hasKiemSoat.get(maHang) ? (ks ? ks.total : 0) : null,
                finalQty: fin ? fin.total : 0
              };
            });
            return { rows, finalMap };
          }
          const gomMaMap = sumByMaHang(sess.id, c => Number(c.slGomMa) || 0);
          const rows = [...gomMaMap.entries()].map(([maHang, v]) => ({ maHang, tenHang: v.tenHang, maVach: v.maVach || '', finalQty: v.total }));
          return { rows, finalMap: gomMaMap };
        };
        const systemMap = getSystemMap(session.dept);
        const apiConfigured = !!invByDept[session.dept] || Object.keys(invByDept).length > 0;
        const { rows: baseRows, finalMap } = computePrimaryRows(session);
        const baseByMaHang = new Map(baseRows.map(r => [r.maHang, r]));
        const maHangSet = new Set(baseRows.map(r => r.maHang));
        if (systemMap) systemMap.forEach((_, k) => maHangSet.add(k));
        let rows = [...maHangSet].map(maHang => {
          const base = baseByMaHang.get(maHang);
          const sysEntry = systemMap ? systemMap.get(maHang) : null;
          return {
            maHang, tenHang: (base && base.tenHang) || (sysEntry && sysEntry.tenHang) || '',
            maVach: (base && base.maVach) || (sysEntry && sysEntry.maVach) || '',
            systemQty: sysEntry ? sysEntry.soLuongTon : null,
            kiemDemQty: base ? base.kiemDemQty : undefined,
            kiemSoatQty: base ? base.kiemSoatQty : undefined,
            finalQty: base ? base.finalQty : 0
          };
        }).sort((a, b) => a.maHang.localeCompare(b.maHang, 'vi'));
        // "💰 Giá Trị Thừa/Thiếu" — mirror ĐÚNG routes/stocktake.js (CHỈ Kỳ Kiểm Kê + siêu thị có cấu
        // hình Mã Điểm — dùng ĐÚNG cờ apiConfigured đã có ở trên làm proxy "đã cấu hình", KHÔNG gate
        // theo "đã có giá hay chưa": store cấu hình rồi nhưng CHƯA có giá nào vẫn phải tính ra 0đ/báo đủ
        // số mã thiếu giá, KHÔNG được null — test tự seed state.__mockStocktakeReportPriceByDept[dept] =
        // [{maHang, giaThuong}, ...] khi cần kiểm chứng có giá; không seed thì priceMap rỗng, vẫn tính.
        let valueReport = null;
        const priceByDept = state.__mockStocktakeReportPriceByDept || {};
        if (session.loaiKy === LOAI_KY.THONG_KE && apiConfigured) {
          const priceMap = buildPriceMapFromRows(priceByDept[session.dept]);
          const breakdown = computeValueBreakdown(rows, priceMap);
          rows = breakdown.rows;
          valueReport = { tongGiaTri: breakdown.tongGiaTri, soMaThieuGia: breakdown.soMaThieuGia, giaCapNhatLuc: null };
        }
        // compares (12/2026, N-way — mirror ĐÚNG routes/stocktake.js GET /report): compareSessionId nhận
        // danh sách id cách nhau bởi dấu phẩy, giữ nguyên tên param cũ, giới hạn cứng 6 kỳ/lượt.
        let compares = [];
        const compareSessionIdRaw = qs.get('compareSessionId');
        if (compareSessionIdRaw !== null && compareSessionIdRaw.trim() !== '') {
          const ids = compareSessionIdRaw.split(',').map(s => s.trim()).filter(Boolean).map(Number);
          if (!ids.length || ids.some(id => !Number.isFinite(id))) return { status: 400, body: { error: 'compareSessionId không hợp lệ' } };
          if (ids.length > 6) return { status: 400, body: { error: 'Chỉ so sánh tối đa 6 kỳ cùng lúc' } };
          for (const compareSessionId of ids) {
            const compareSession = sessions.find(s => s.id === compareSessionId);
            if (!compareSession) return { status: 404, body: { error: 'Không tìm thấy kỳ để so sánh' } };
            const deniedCompare = assertCanView(compareSession);
            if (deniedCompare) return deniedCompare;
            const { rows: compareRows } = computePrimaryRows(compareSession);
            compares.push({ session: compareSession, rows: compareRows });
          }
        }
        let storeComparison;
        if (freshUser.perms?.admin) {
          const allowedDepts = state.stores || [];
          const perDept = new Map();
          sessions.forEach(s => {
            if (s.loaiKy !== LOAI_KY.THONG_KE || !allowedDepts.includes(s.dept)) return;
            const existing = perDept.get(s.dept);
            const better = !existing || (s.trangThai === TRANG_THAI.DANG_HOAT_DONG && existing.trangThai !== TRANG_THAI.DANG_HOAT_DONG) || (s.trangThai === existing.trangThai && s.id > existing.id);
            if (better) perDept.set(s.dept, s);
          });
          storeComparison = [...perDept.values()].map(s => {
            const sMap = getSystemMap(s.dept);
            const systemQty = sMap ? [...sMap.values()].reduce((sum, v) => sum + v.soLuongTon, 0) : null;
            const fMap = sumByMaHang(s.id, c => finalCountQty(c));
            const finalQty = [...fMap.values()].reduce((sum, v) => sum + v.total, 0);
            // tongGiaTri/soMaThieuGia (storeComparison) KHÔNG BAO GIỜ null (khác valueReport của báo
            // cáo 1 siêu thị ở trên) — mirror ĐÚNG routes/stocktake.js: luôn tính, priceMap rỗng vẫn ra
            // 0đ/đếm đủ số mã thiếu giá, không gate theo "đã cấu hình" hay "đã có giá" gì cả.
            const storeMaHangSet = new Set([...(sMap ? sMap.keys() : []), ...fMap.keys()]);
            const storeRows = [...storeMaHangSet].map(maHang => ({
              maHang, systemQty: sMap && sMap.has(maHang) ? sMap.get(maHang).soLuongTon : null,
              finalQty: fMap.get(maHang)?.total || 0
            }));
            const priceMap = buildPriceMapFromRows(priceByDept[s.dept]);
            const { tongGiaTri, soMaThieuGia } = computeValueBreakdown(storeRows, priceMap);
            return { dept: s.dept, sessionId: s.id, sessionName: s.tenKy, trangThai: s.trangThai, systemQty, finalQty, tongGiaTri, soMaThieuGia };
          }).sort((a, b) => a.dept.localeCompare(b.dept, 'vi'));
        }
        return { status: 200, body: {
          session, compares,
          systemConfigured: apiConfigured, rows,
          totalSystemSkuCount: systemMap ? systemMap.size : null,
          countedSkuCount: [...finalMap.values()].filter(v => v.total > 0).length,
          storeComparison, valueReport
        } };
      }

      // ===== Ghi Nhận Theo Lô (Kiểm Soát Hàng Hóa, 11/2026) — mirror ĐÚNG routes/shelfStock.js
      // (POST /records/upsert, PATCH/DELETE /records/:id) bằng CHÍNH các hàm thật lib/shelfRecordUpsert.js/
      // lib/shelfStockEdit.js, không tự đoán lại logic nghiệp vụ — cùng triết lý mọi nhánh khác ở trên. =====
      if (pathName === '/api/shelf-stock/records/upsert' && method === 'POST') {
        const { normalizeShelfRecordPayload, findMatchingActiveShelfRecord, formatCreatedAt } = require('../lib/shelfRecordUpsert');
        const { canManageShelfRecords } = require('../lib/shelfStockEdit');
        if (!canManageShelfRecords(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền ghi nhận trên kệ' } };
        const normalized = normalizeShelfRecordPayload(body, freshUser, { shelfLocations: state.shelfLocations || [] });
        if (!state.shelfRecords) state.shelfRecords = [];
        const existing = findMatchingActiveShelfRecord(state.shelfRecords, {
          dept: freshUser.dept, shelfLocationId: normalized.shelfLocationId, maHang: normalized.maHang, maVach: normalized.maVach, expiryDate: normalized.expiryDate
        });
        let item, wasUpdate;
        if (existing) {
          const prevQty = existing.quantity;
          existing.quantity = normalized.quantity; existing.productName = normalized.productName; existing.note = normalized.note;
          const { trackShelfRecount, soldSoFarOf } = require('../lib/shelfRecordUpsert');
          trackShelfRecount(existing, prevQty, soldSoFarOf(existing, state.__mockSalesQuantityByMaHang));
          item = existing; wasUpdate = true;
        } else {
          item = { ...normalized, dept: freshUser.dept, id: Date.now() + Math.floor(Math.random() * 1000), createdAt: formatCreatedAt(new Date()), creator: freshUser.username, creatorName: freshUser.name, clientRecordId: '' };
          state.shelfRecords.unshift(item); wasUpdate = false;
        }
        return { status: 200, body: { item, wasUpdate } };
      }
      if ((m = pathName.match(/^\/api\/shelf-stock\/records\/(\d+)$/)) && method === 'PATCH') {
        const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
        const id = Number(m[1]);
        const list = state.shelfRecords || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        const updated = applyShelfRecordEdit(list[idx], body, freshUser, list, state.__mockSalesQuantityByMaHang);
        list[idx] = updated;
        return { status: 200, body: { item: updated } };
      }
      if ((m = pathName.match(/^\/api\/shelf-stock\/records\/(\d+)$/)) && method === 'DELETE') {
        // LỖI MOCK tự phát hiện (không phải do đợt sửa này gây ra): trước đây dùng nhầm
        // canManageShelfRecords() (= quyền TẠO) thay vì canManageShelfRecordEdits() (= quyền SỬA/XOÁ) như
        // routes/shelfStock.js thật đang dùng — mirror ĐÚNG lại cho khớp route thật.
        const { canManageShelfRecordEdits } = require('../lib/shelfStockEdit');
        const id = Number(m[1]);
        const list = state.shelfRecords || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        if (!canManageShelfRecordEdits(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền sửa/xóa Ghi Nhận Trên Kệ (cần quyền quản lý Quầy Kệ)' } };
        if (!freshUser.perms?.admin && list[idx].dept !== freshUser.dept) return { status: 403, body: { error: 'Ghi nhận này không thuộc siêu thị của bạn' } };
        list.splice(idx, 1);
        return { status: 200, body: { success: true } };
      }
      // PATCH/DELETE /api/shelf-stock/locations/:id (11/2026, "sửa cả mã kệ... thêm nút xoá hẳn") — mirror
      // ĐÚNG routes/shelfStock.js bằng CHÍNH applyShelfLocationEdit() thật (lib/shelfStockEdit.js), cùng
      // triết lý các nhánh shelf-stock khác ở trên; DELETE chỉ cần mô phỏng gọn 2 lớp gác quyền thật (gate +
      // dept) rồi xoá thẳng khỏi mảng mock, không cần toàn bộ cơ chế khoá/log thật của deleteRecordForCollection.
      if ((m = pathName.match(/^\/api\/shelf-stock\/locations\/(\d+)$/)) && method === 'PATCH') {
        const { applyShelfLocationEdit } = require('../lib/shelfStockEdit');
        const id = Number(m[1]);
        const list = state.shelfLocations || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        const updated = applyShelfLocationEdit(list[idx], body, freshUser, list);
        list[idx] = updated;
        return { status: 200, body: { item: updated } };
      }
      if ((m = pathName.match(/^\/api\/shelf-stock\/locations\/(\d+)$/)) && method === 'DELETE') {
        const { canManageShelfStock } = require('../lib/shelfStockEdit');
        const id = Number(m[1]);
        const list = state.shelfLocations || [];
        const idx = list.findIndex(x => x.id === id);
        if (idx === -1) return { status: 404, body: { error: 'Không tìm thấy hồ sơ' } };
        if (!canManageShelfStock(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý Danh Mục Quầy Kệ' } };
        if (!freshUser.perms?.admin && list[idx].dept !== freshUser.dept) return { status: 403, body: { error: 'Quầy kệ không thuộc siêu thị của bạn' } };
        list.splice(idx, 1);
        return { status: 200, body: { ok: true } };
      }
      // GET /api/shelf-stock/system-inventory — mock ĐƠN GIẢN HOÁ (state.__mockSystemInventoryRows, test tự
      // seed khi cần) vì store-scoping thật của route này (storeExternalCodes -> maDiem -> cache đối tác) đã
      // được kiểm riêng ở routes test khác — ở đây chỉ cần dữ liệu để test cột "Tồn Kho Hệ Thống" (Hạn Sử Dụng).
      if (pathName === '/api/shelf-stock/system-inventory' && method === 'GET') {
        if (!state.__mockSystemInventoryRows) return { status: 503, body: { error: 'Hệ thống chưa cấu hình kết nối API Tồn Kho đối tác' } };
        // maDiem (11/2026) — mirror ĐÚNG field mới routes/shelfStock.js trả thêm (xem chú thích ở đó);
        // test tự seed state.__mockSystemInventoryMaDiem khi cần kiểm riêng header "Đang đối chiếu...".
        let rows = state.__mockSystemInventoryRows;
        // Cộng gộp trùng mã hàng NGAY TỪ ĐÂY, áp dụng cho MỌI lượt gọi (11/2026) — mirror ĐÚNG
        // routes/shelfStock.js thật (đã chuyển từ "chỉ gộp ở scope=recon" sang "gộp luôn trước khi rẽ theo
        // scope", để picker/gõ 6 số cuối ở Ghi Nhận + Kiểm Tra Giá cũng không còn dính dòng trùng mã hàng
        // — xem lib/shelfInventoryAggregate.js).
        rows = aggregateSystemInventoryRowsByMaHang(rows);
        let totalSystemSkuCount, scannedTodayCount, scannedEverCount;
        // scope=recon (11/2026, mở rộng cùng tháng theo yêu cầu "thêm cột trên kệ quá khứ") — mirror ĐÚNG
        // logic lọc server thật: trả về mã ĐÃ TỪNG scan (hôm nay hoặc trước đây) của ĐÚNG siêu thị mình,
        // không chỉ "hôm nay" như bản cũ, xem routes/shelfStock.js.
        if (new URL(url, 'http://x').searchParams.get('scope') === 'recon') {
          const freshUser = state.users.find(u => u.username === username);
          totalSystemSkuCount = rows.length; // rows đã gộp theo maHang ở trên -> đúng số MÃ HÀNG duy nhất
          const now = new Date();
          const scannedMaHangToday = new Set();
          const scannedMaHangEver = new Set();
          for (const r of (state.shelfRecords || [])) {
            if (!r || r.dept !== freshUser.dept || !r.maHang) continue;
            scannedMaHangEver.add(String(r.maHang));
            const d = new Date(r.lastScannedAt || r.createdAt);
            if (!isNaN(d.getTime()) && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) {
              scannedMaHangToday.add(String(r.maHang));
            }
          }
          scannedTodayCount = scannedMaHangToday.size;
          scannedEverCount = scannedMaHangEver.size;
          // rows ĐÃ được gộp theo maHang ở trên — chỉ cần lọc theo tập mã đã scan, không gộp lại lần 2.
          rows = rows.filter(r => r.maHang && scannedMaHangEver.has(String(r.maHang)));
        }
        return { status: 200, body: { rows, capNhatLuc: new Date().toISOString(), maDiem: state.__mockSystemInventoryMaDiem || null, totalSystemSkuCount, scannedTodayCount, scannedEverCount } };
      }
      // GET /api/shelf-stock/system-inventory/report-all (11/2026, tab "📑 Báo Cáo" xem NHIỀU siêu thị) —
      // mirror ĐƠN GIẢN HOÁ CÙNG TINH THẦN block /system-inventory ở trên: test tự seed
      // state.__mockSystemInventoryByDept = { [dept]: rows[] } đúng phạm vi siêu thị mong muốn trả về
      // (phạm vi quyền thật — resolveShelfReportViewScope()/admin/shelfAnyStoreAccess — đã kiểm riêng ở
      // lib/recordViewScope.js, không lặp lại logic đó ở mock này).
      if (pathName === '/api/shelf-stock/system-inventory/report-all' && method === 'GET') {
        if (!state.__mockSystemInventoryByDept) return { status: 503, body: { error: 'Hệ thống chưa cấu hình kết nối API Tồn Kho đối tác' } };
        return { status: 200, body: { byDept: state.__mockSystemInventoryByDept } };
      }
      // GET /api/shelf-stock/sales-quantity (12/2026, "Số Lượng Bán" HÔM NAY đúng siêu thị mình — Ghi
      // Nhận/Hạn Sử Dụng/Ngưỡng Tồn) — mirror ĐƠN GIẢN HOÁ CÙNG TINH THẦN /system-inventory ở trên: test
      // tự seed state.__mockSalesQuantityByMaHang = {maHang: soLuongBan}.
      if (pathName === '/api/shelf-stock/sales-quantity' && method === 'GET') {
        if (!state.__mockSalesQuantityByMaHang) return { status: 503, body: { error: 'Hệ thống chưa cấu hình kết nối API đối tác' } };
        return { status: 200, body: { byMaHang: state.__mockSalesQuantityByMaHang, ngay: state.__mockSalesQuantityNgay || new Date().toISOString().slice(0, 10), fetchedAt: new Date().toISOString() } };
      }
      // GET /api/shelf-stock/sales-quantity/report-all (12/2026, "📑 Báo Cáo" xem NHIỀU siêu thị) — test
      // tự seed state.__mockSalesQuantityByDept = { [dept]: {maHang: soLuongBan} }.
      if (pathName === '/api/shelf-stock/sales-quantity/report-all' && method === 'GET') {
        if (!state.__mockSalesQuantityByDept) return { status: 503, body: { error: 'Hệ thống chưa cấu hình kết nối API đối tác' } };
        return { status: 200, body: { byDept: state.__mockSalesQuantityByDept } };
      }
      // /api/attendance-board/* (v32.94) — test gắn state.__attendanceBoard(method, url, body, user) (thường gọi thẳng route thật).
      if (pathName.startsWith('/api/attendance-board')) {
        if (state.__attendanceBoard) return state.__attendanceBoard(method, url, body, freshUser);
        return { status: 200, body: { rows: [], summary: { ok: 0, leave: 0, lateEarly: 0, absent: 0, need: 0, pending: 0 }, explainDays: 3, total: 0, page: 1, pages: 1, depts: [], config: null, state: { unmatched: [], unmatchedTotal: 0 } } };
      }
      // GET /api/shelf-stock/sales-quantity/history (v32.93) — test seed state.__mockSalesHistory = { ready, have6, have29, byDept }.
      if (pathName === '/api/shelf-stock/sales-quantity/history' && method === 'GET') {
        return { status: 200, body: state.__mockSalesHistory || { ready: false, byDept: {} } };
      }
      // GET /api/shelf-stock/sales-quantity/report-range (12/2026, "📑 Báo Cáo" khoảng ngày tuỳ chọn) —
      // test tự seed state.__mockSalesQuantityRangeByDept = { [dept]: {maHang: soLuongBan} } +
      // state.__mockSalesQuantityRangeDayCount (mặc định tính từ dateFrom/dateTo gửi lên).
      if (pathName === '/api/shelf-stock/sales-quantity/report-range' && method === 'GET') {
        if (!state.__mockSalesQuantityRangeByDept) return { status: 503, body: { error: 'Hệ thống chưa cấu hình kết nối API đối tác' } };
        const u = new URL(url, 'http://x');
        const dateFrom = u.searchParams.get('dateFrom') || '';
        const dateTo = u.searchParams.get('dateTo') || '';
        if (!dateFrom || !dateTo) return { status: 400, body: { error: 'Thiếu dateFrom/dateTo' } };
        const dayCount = state.__mockSalesQuantityRangeDayCount
          || Math.round((new Date(`${dateTo}T00:00:00Z`) - new Date(`${dateFrom}T00:00:00Z`)) / 86400000) + 1;
        return { status: 200, body: { byDept: state.__mockSalesQuantityRangeByDept, dayCount, dateFrom, dateTo } };
      }
      // GET /api/stocktake/system-inventory (11/2026, tab "📦 Tồn Kho" bên Kiểm Kê) — test tự seed
      // state.__mockKkInventoryByDept = { [dept]: { rows: [{maHang,tenHang,soLuongTon}], fetchedAt,
      // capNhatLuc } } với dữ liệu ĐẦY ĐỦ mọi siêu thị; mock này TỰ áp dụng ĐÚNG cửa quyền
      // canViewKkInventory() (403 nếu không admin/kiemKeInventoryView — SIẾT LẠI theo yêu cầu người dùng
      // SAU KHI xem demo bản đầu) RỒI MỚI áp dụng phạm vi resolveKiemKeInventoryDepts() (CÙNG 2 hàm
      // routes/stocktake.js thật gọi) để lọc byDept trả về — khác hẳn mock report-all (chỉ trả nguyên
      // seed, phạm vi kiểm riêng ở nơi khác) vì tab này CẦN demo đúng cảnh khác nhau giữa nhân viên
      // thường/người được gán quyền/Admin.
      if (pathName === '/api/stocktake/system-inventory' && method === 'GET') {
        if (!state.__mockKkInventoryByDept) return { status: 503, body: { error: 'Hệ thống chưa cấu hình kết nối API Tồn Kho đối tác (liên hệ quản trị hệ thống)' } };
        const { resolveKiemKeInventoryDepts, canViewKkInventory } = require('../lib/stocktakeEngine');
        const freshUser = state.users.find(u => u.username === username);
        if (!canViewKkInventory(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền xem Tồn Kho Hệ Thống ở Kiểm Kê' } };
        const allowedDepts = resolveKiemKeInventoryDepts(freshUser, state.stores || [], state.stocktakeUserAccess || []);
        const byDept = {};
        allowedDepts.forEach(dept => { if (state.__mockKkInventoryByDept[dept]) byDept[dept] = state.__mockKkInventoryByDept[dept]; });
        return { status: 200, body: { byDept } };
      }
      // POST /api/shelf-stock/price-check (11/2026, "💲 Kiểm Tra Giá") — mirror ĐƠN GIẢN HOÁ routes/
      // shelfStock.js thật: quyền canManageShelfRecords (CÙNG "Ghi Nhận") -> state.__mockPriceCheckConfigured
      // (giả lập resolveInventoryApiCreds() null/có cấu hình) -> storeExternalCodes[dept] -> maDiem (giống
      // HỆT system-inventory ở trên) -> tra state.__mockPriceCheckResults (map KEY -> {giaThuong,...} hoặc
      // {__error:{status,error}} để giả lập lỗi 404/503 từ API đối tác) — KEY là maHang NẾU body có maHang
      // (ưu tiên, đúng quy tắc API đối tác bản 1.1), còn không thì là maVach — test tự seed đúng key tương
      // ứng với mã client thật sự gửi. KHÔNG gọi HTTP thật ra ngoài (đúng tinh thần mirror).
      if (pathName === '/api/shelf-stock/price-check' && method === 'POST') {
        const { canManageShelfRecords } = require('../lib/shelfStockEdit');
        const freshUser = state.users.find(u => u.username === username);
        if (!canManageShelfRecords(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền kiểm tra giá trên Kiểm Soát Hàng Hóa' } };
        const maHang = String(body?.maHang || '').trim();
        const maVach = String(body?.maVach || '').trim();
        if (!maHang && !maVach) return { status: 400, body: { error: 'Vui lòng nhập/quét Mã Hàng hoặc Mã Vạch cần kiểm tra giá' } };
        if (!state.__mockPriceCheckConfigured) return { status: 503, body: { error: 'Hệ thống chưa cấu hình kết nối API đối tác (liên hệ quản trị hệ thống)' } };
        const storeExternalCodes = state.storeExternalCodes || {};
        const maDiem = storeExternalCodes[freshUser.dept];
        if (!maDiem) return { status: 404, body: { error: `Siêu thị "${freshUser.dept || ''}" chưa cấu hình Mã Điểm API — liên hệ quản trị hệ thống để cấu hình ở Danh Mục Siêu Thị` } };
        const results = state.__mockPriceCheckResults || {};
        const lookupKey = maHang || maVach;
        const hit = results[lookupKey];
        if (!hit) return { status: 404, body: { error: `Không tìm thấy giá cho mã "${lookupKey}" tại siêu thị của bạn` } };
        if (hit.__error) return { status: hit.__error.status || 500, body: { error: hit.__error.error || 'Lỗi không xác định' } };
        return { status: 200, body: { ...hit, maDiem } };
      }
      // GET /api/shelf-stock/price-catalog (12/2026, "💲 Kiểm Tra Giá" — bảng giá offline) — mirror ĐƠN
      // GIẢN HOÁ routes/shelfStock.js thật: quyền canManageShelfRecords (CÙNG /price-check) ->
      // storeExternalCodes[dept] -> maDiem -> trả state.__mockPriceCatalogByMaDiem[maDiem] (test tự seed
      // {rows, capNhatLuc, fetchedAt} để giả lập "đã đồng bộ ngầm xong từ trước") hoặc rỗng nếu chưa có.
      // KHÔNG mô phỏng việc kích hoạt đồng bộ nền thật (jobs/priceSync.js) — route thật fire-and-forget,
      // không ảnh hưởng gì tới response trả về test này đang kiểm.
      if (pathName === '/api/shelf-stock/price-catalog' && method === 'GET') {
        const { canManageShelfRecords } = require('../lib/shelfStockEdit');
        const freshUser = state.users.find(u => u.username === username);
        if (!canManageShelfRecords(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền xem bảng giá trên Kiểm Soát Hàng Hóa' } };
        const storeExternalCodes = state.storeExternalCodes || {};
        const maDiem = storeExternalCodes[freshUser.dept];
        if (!maDiem) return { status: 200, body: { rows: [], capNhatLuc: null, fetchedAt: null, maDiem: null } };
        const snapshot = (state.__mockPriceCatalogByMaDiem || {})[maDiem];
        return { status: 200, body: { rows: snapshot?.rows || [], capNhatLuc: snapshot?.capNhatLuc || null, fetchedAt: snapshot?.fetchedAt || null, maDiem } };
      }
      // GET/PUT /api/shelf-stock/recon-recipients (11/2026) — mirror ĐƠN GIẢN HOÁ routes/shelfStock.js
      // thật: map state.shelfReconExtraRecipients {dept: [username,...]}, CHỈ đọc/sửa ĐÚNG key = dept
      // người gọi — đủ để test UI picker ở màn "📊 Đối Chiếu" (gate quyền thật/validate username đã có
      // test riêng dạng regex nguồn ở tests/test-shelf-recon-digest.js, không lặp lại ở đây).
      if (pathName === '/api/shelf-stock/recon-recipients' && method === 'GET') {
        const { canManageShelfStock } = require('../lib/shelfStockEdit');
        const freshUser = state.users.find(u => u.username === username);
        if (!canManageShelfStock(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý người nhận email Đối Chiếu' } };
        const map = state.shelfReconExtraRecipients || {};
        return { status: 200, body: { extraRecipientUsernames: Array.isArray(map[freshUser.dept]) ? map[freshUser.dept] : [] } };
      }
      if (pathName === '/api/shelf-stock/recon-recipients' && method === 'PUT') {
        const { canManageShelfStock } = require('../lib/shelfStockEdit');
        const freshUser = state.users.find(u => u.username === username);
        if (!canManageShelfStock(freshUser)) return { status: 403, body: { error: 'Bạn không có quyền quản lý người nhận email Đối Chiếu' } };
        const wanted = Array.isArray(body.extraRecipientUsernames) ? [...new Set(body.extraRecipientUsernames.map(u => String(u || '').trim()).filter(Boolean))] : [];
        const invalid = wanted.find(un => {
          const u = state.users.find(x => x.username === un);
          return !u || u.active === false || u.dept !== freshUser.dept;
        });
        if (invalid) return { status: 400, body: { error: `Người nhận "${invalid}" không hợp lệ` } };
        state.shelfReconExtraRecipients = { ...(state.shelfReconExtraRecipients || {}), [freshUser.dept]: wanted };
        return { status: 200, body: { extraRecipientUsernames: wanted } };
      }
      // GET/DELETE /api/shelf-stock/recon-recipients-overview (11/2026, "👥 Người Nhận Tự Thêm") — mirror
      // ĐÚNG routes/shelfStock.js thật: gộp shelfReconExtraRecipients (map {dept:[username]}) +
      // shelfStockThresholds[].extraRecipientUsernames (đã seed generic qua createMockState), tính status
      // SỐNG theo state.users hiện tại. admin-only cả 2 route.
      if (pathName === '/api/shelf-stock/recon-recipients-overview' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser.perms?.admin) return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới xem được màn này' } };
        const usersByUsername = new Map(state.users.map(u => [u.username, u]));
        const computeStatus = (un, dept) => {
          const u = usersByUsername.get(un);
          if (!u) return { status: 'MISSING', currentDept: null };
          if (u.active === false) return { status: 'INACTIVE', currentDept: u.dept || null };
          if (u.dept !== dept) return { status: 'TRANSFERRED', currentDept: u.dept || null };
          return { status: 'OK', currentDept: u.dept || null };
        };
        const rows = [];
        for (const [dept, usernames] of Object.entries(state.shelfReconExtraRecipients || {})) {
          for (const un of (Array.isArray(usernames) ? usernames : [])) {
            const u = usersByUsername.get(un);
            const { status, currentDept } = computeStatus(un, dept);
            rows.push({ source: 'RECON', sourceLabel: '📊 Đối Chiếu', dept, username: un, name: u?.name || un, status, currentDept, thresholdId: null });
          }
        }
        for (const item of (state.shelfStockThresholds || [])) {
          const usernames = Array.isArray(item.extraRecipientUsernames) ? item.extraRecipientUsernames : [];
          if (!usernames.length) continue;
          const label = `🔔 Ngưỡng Tồn — ${item.maHang || item.maVach || item.category || `#${item.id}`}`;
          for (const un of usernames) {
            const u = usersByUsername.get(un);
            const { status, currentDept } = computeStatus(un, item.dept);
            rows.push({ source: 'THRESHOLD', sourceLabel: label, dept: item.dept, username: un, name: u?.name || un, status, currentDept, thresholdId: item.id });
          }
        }
        return { status: 200, body: { rows } };
      }
      if (pathName === '/api/shelf-stock/recon-recipients-overview' && method === 'DELETE') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser.perms?.admin) return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới gỡ được ở màn này' } };
        const { source, dept, username: un, thresholdId } = body || {};
        if (source === 'RECON') {
          const list = (state.shelfReconExtraRecipients || {})[dept];
          if (Array.isArray(list)) state.shelfReconExtraRecipients[dept] = list.filter(x => x !== un);
        } else if (source === 'THRESHOLD') {
          const item = (state.shelfStockThresholds || []).find(t => t.id === Number(thresholdId));
          if (item && Array.isArray(item.extraRecipientUsernames)) item.extraRecipientUsernames = item.extraRecipientUsernames.filter(x => x !== un);
        } else {
          return { status: 400, body: { error: 'source không hợp lệ' } };
        }
        return { status: 200, body: { ok: true } };
      }

      // POST /api/admin/export-xlsx (11/2026, cần để test THẬT nút "📥 Xuất Excel" ở Báo Cáo Kiểm Soát
      // Hàng Hóa) — mirror tinh thần __xlsxExports của tests/_mock-backend.js (harness KHÁC), nhưng ghi
      // vào state.__xlsxExports (không phải window toàn cục) — ĐÚNG khuôn dữ liệu test ở file này: state
      // sống bên Node (createDispatcher(state)), test đọc lại thẳng state.__xlsxExports sau khi click,
      // không cần page.evaluate() đọc window. KHÔNG tạo file .xlsx thật (đủ để xác nhận payload gửi đúng).
      if (pathName === '/api/admin/export-xlsx' && method === 'POST') {
        state.__xlsxExports = state.__xlsxExports || [];
        state.__xlsxExports.push(body);
        return { status: 200, body: {} };
      }

      // GET /api/admin/username-mapping + POST .../bulk-create-accounts (11/2026, demo "🆔 Mã NV ↔ Tài
      // Khoản") — mirror ĐÚNG routes/hrUsernameMapping.js thật: gác isCurrentlyAdmin() (ở đây là
      // user.perms?.admin, state KHÔNG có DB thật để gọi isCurrentlyAdmin() đọc lại), dùng ĐÚNG hàm thuần
      // lib/hrUsernameMapping.js (computeUsernameMappingReport/prepareBulkCreateAccounts/
      // linkCreatedAccountsToProfiles — KHÔNG viết lại logic) — chỉ phần ghi "users" là mock đơn giản hoá
      // (gắn mustChangePassword:true + tính perms qua recomputeEffectivePerms() thật, KHÔNG gọi
      // prepareUsersForSave() thật vì hàm đó đọc/ghi DB trực tiếp, không phù hợp state thuần ở mock này).
      if (pathName === '/api/admin/username-mapping' && method === 'GET') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser?.perms?.admin) return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới dùng được chức năng này' } };
        const { computeUsernameMappingReport, findWhitespaceIssues } = require('../lib/hrUsernameMapping');
        const mockAppData = { users: state.users, employeeProfiles: state.employeeProfiles || [], hrProcesses: state.hrProcesses || [] };
        const report = computeUsernameMappingReport(mockAppData);
        const whitespaceIssues = findWhitespaceIssues(mockAppData);
        return { status: 200, body: { ...report, whitespaceIssues } };
      }
      // POST /rename-employee-code (11/2026, demo "✏️ Sửa Mã NV" — xem umapSubmitFixEmployeeCode(),
      // module-hethong-tabs.js) — dùng ĐÚNG renameEmployeeCode() thuần (lib/employeeProfile.js) để đổi
      // employeeProfiles, rồi tự cascade sang các collection mock CÓ SẴN trong state (mirror tinh thần
      // cascadeEmployeeCodeRename() thật, lib/catalogRename.js — đơn giản hoá vì mock không qua
      // recordStore/SQL, chỉ cần đủ để test xác nhận ĐÚNG field nào được cascade).
      if (pathName === '/api/admin/username-mapping/rename-employee-code' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser?.perms?.admin) return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới dùng được chức năng này' } };
        const { renameEmployeeCode } = require('../lib/employeeProfile');
        const oldCode = String(body?.employeeCode || '').trim();
        const newCode = String(body?.newEmployeeCode || '').trim();
        let renamedCode;
        try {
          const profile = renameEmployeeCode(state.employeeProfiles || [], oldCode, newCode, username);
          renamedCode = profile.employeeCode;
        } catch (err) {
          return { status: err.status || 400, body: { error: err.message } };
        }
        const EMPLOYEE_CODE_FIELD_COLLECTIONS_MOCK = [
          ['laborContracts', ['employeeCode']], ['attendanceRecords', ['employeeCode']],
          ['leaveBalances', ['employeeCode']], ['leaveRequests', ['employeeCode']],
          ['shiftRoster', ['employeeCode']], ['shiftSwapRequests', ['requesterEmployeeCode', 'targetEmployeeCode']],
          ['payslips', ['employeeCode']], ['hrProcesses', ['employeeCode']]
        ];
        for (const [coll, fields] of EMPLOYEE_CODE_FIELD_COLLECTIONS_MOCK) {
          if (!Array.isArray(state[coll])) continue;
          state[coll] = state[coll].map(item => {
            let changed = false;
            const next = { ...item };
            for (const f of fields) { if (next[f] === oldCode) { next[f] = renamedCode; changed = true; } }
            return changed ? next : item;
          });
        }
        return { status: 200, body: { ok: true, employeeCode: renamedCode } };
      }
      if (pathName === '/api/admin/username-mapping/bulk-create-accounts' && method === 'POST') {
        const freshUser = state.users.find(u => u.username === username);
        if (!freshUser?.perms?.admin) return { status: 403, body: { error: 'Chỉ Quản Trị Viên mới dùng được chức năng này' } };
        const { prepareBulkCreateAccounts, linkCreatedAccountsToProfiles } = require('../lib/hrUsernameMapping');
        const { recomputeEffectivePerms } = require('../lib/permGroupMerge');
        const selections = Array.isArray(body?.selections) ? body.selections : [];
        const groupIds = Array.isArray(body?.groupIds) ? body.groupIds.filter(g => typeof g === 'string' && g.trim()) : [];
        const nextId = state.users.reduce((max, u) => Math.max(max, Number(u.id) || 0), 0) + 1;
        const prepared = prepareBulkCreateAccounts(selections, { users: state.users, employeeProfiles: state.employeeProfiles || [], hrProcesses: state.hrProcesses || [] }, nextId, groupIds);
        for (const u of prepared.toCreate) {
          u.active = true;
          u.mustChangePassword = true;
          const effective = recomputeEffectivePerms(u, state.permGroups || []);
          u.groupIds = effective.groupIds;
          u.jobTitleGroupIds = effective.jobTitleGroupIds;
          u.perms = effective.perms;
          state.users.push(u);
        }
        const linkFailures = prepared.toCreate.length ? linkCreatedAccountsToProfiles(state.employeeProfiles || [], prepared.toLinkCodes, username) : [];
        return { status: 200, body: { ok: true, created: prepared.toCreate.map(u => ({ employeeCode: u.username, name: u.name })), skipped: [...prepared.skipped, ...linkFailures.map(f => ({ employeeCode: f.employeeCode, name: f.employeeCode, reason: f.reason }))] } };
      }

      // POST /api/data/users (__patchUser, MỚI 11/2026 — demo "✏️ Sửa Mapping", xem umapSubmitFixMapping()
      // module-hethong-tabs.js, dùng lại ĐÚNG syncUserPatch() thật) — mock ĐƠN GIẢN HOÁ (KHÔNG mirror đủ
      // ~15 cascade thật của routes/data.js isUsersPatchMode, quá nhiều cho mock thuần state) — chỉ cần
      // đủ cascade employeeProfiles.username để demo thấy report tự cập nhật đúng sau khi đổi tên đăng
      // nhập (mirror cascadeUsernameChangesToProfiles() ở mức tối thiểu). Mảng cũ (Nhập Excel hàng
      // loạt...) KHÔNG cần cho demo này, trả lỗi rõ thay vì 404 mù mờ nếu lỡ gọi nhầm.
      if (pathName === '/api/data/users' && method === 'POST') {
        const patchUser = body?.__patchUser;
        if (!patchUser) return { status: 400, body: { error: 'Mock chỉ hỗ trợ patch-mode (__patchUser) cho /api/data/users ở harness này' } };
        const idx = state.users.findIndex(u => u.id === patchUser.id);
        const oldUser = idx !== -1 ? state.users[idx] : null;
        if (oldUser && oldUser.username !== patchUser.username) {
          if (state.users.some(u => u.id !== patchUser.id && u.username === patchUser.username)) {
            return { status: 400, body: { error: `Tên đăng nhập "${patchUser.username}" đã có người dùng khác` } };
          }
          (state.employeeProfiles || []).forEach(p => { if (p.username === oldUser.username) p.username = patchUser.username; });
        }
        if (idx === -1) state.users.push(patchUser); else state.users[idx] = patchUser;
        return { status: 200, body: { item: patchUser, usersVersion: `v-${Date.now()}` } };
      }

      return { status: 404, body: { error: `Mock chưa hỗ trợ route: ${method} ${pathName}` } };
    } catch (err) {
      if (err instanceof HttpError) return { status: err.status, body: { error: err.message } };
      return { status: 500, body: { error: err.message || 'Lỗi máy chủ không xác định' } };
    }
  };
}

// ===================== 3) Playwright bootstrap =====================
async function launchPage(port, state) {
  const { chromium } = require('/opt/node22/lib/node_modules/playwright');
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage();

  const dispatch = createDispatcher(state);
  await page.exposeFunction('__apiDispatch', async (method, url, bodyStr, username) => dispatch(method, url, bodyStr, username));

  page.on('pageerror', (err) => console.error('PAGE ERROR:', err && err.stack || err));
  page.on('console', (msg) => { if (msg.type() === 'error') console.error('CONSOLE ERROR:', msg.text()); });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
  // Ha tang: nap module theo cum, dot 7 (server/public/js/*.js) - test o day drive truc tiep ham
  // module-*.js qua page.evaluate() thay vi luon di qua switchTab() nhu nguoi dung that, nen chu dong nap
  // TOAN BO cum module ngay tu dau (gia lap 1 phien da tung mo het moi tab) - khong doi ket qua test nao.
  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  // Ha tang: nap lười KHUNG HTML theo tab (v23.10, core.js::TAB_SECTION_FRAGMENT/loadTabSectionHtml) —
  // CÙNG lý do như eager-load module JS ở TRÊN: nạp trước ngay từ đầu để switchTab() sau này luôn đi
  // đường ĐỒNG BỘ, giữ đúng giả định "gọi switchTab(x) rồi đọc DOM ngay sau đó không cần await".
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));

  // Seed các stub trình duyệt cần trước khi gọi finishLogin()/các hành động nghiệp vụ — chạy SAU khi
  // trang đã load xong (index.html là 1 script cổ điển, không phải module — mọi `let`/`const`/function
  // top-level của nó và của page.evaluate() dưới đây CHIA SẺ CHUNG 1 global lexical environment của
  // trang, y hệt cách DevTools console truy cập được biến top-level của trang — nên override
  // window.fetch tham chiếu thẳng biến `currentUser` (không phải window.currentUser, biến này là `let`
  // nên KHÔNG gắn vào window) vẫn đọc đúng giá trị mới nhất mỗi lần gọi, kể cả khi currentUser đổi sau
  // (vd chuyển user khác trong cùng 1 file test).
  await page.evaluate(() => {
    window.__alerts = [];
    window.__confirms = [];
    window.__prompts = [];
    // Trang thật tải lại sau đăng xuất (tests/test-logout-reload.js kiểm riêng); ở đây tải lại sẽ mất hết mock.
    const __realLogout = window.logout;
    window.logout = () => { __realLogout(); pageHasPreviousUserData = false; };
    window.__promptAnswer = 'test-supplement';

    window.alert = (msg) => { window.__alerts.push(String(msg)); };
    // __confirmAnswers (MỚI, 12/2026 — cần để test "nhắc nhở mềm" đổi quầy kệ Kiểm Kê, khi phải xác nhận
    // ĐÚNG hành vi khi người dùng bấm "Huỷ") — hàng đợi CÁC CÂU TRẢ LỜI test tự set trước (push(false) để
    // mô phỏng bấm Huỷ cho lần confirm() KẾ TIẾP) — RỖNG (mặc định, hành vi CŨ không đổi) thì vẫn luôn trả
    // `true` như trước, không ảnh hưởng bất kỳ test nào đang có đang ngầm định confirm() luôn đồng ý.
    window.__confirmAnswers = [];
    window.confirm = (msg) => { window.__confirms.push(String(msg)); return window.__confirmAnswers.length ? window.__confirmAnswers.shift() : true; };
    window.prompt = (msg) => { window.__prompts.push(String(msg)); return window.__promptAnswer; };
    // showApprovalToast() (core.js, 11/2026) thay alert() chặn thao tác cho kết quả Duyệt/Từ chối... —
    // ghi vào CÙNG window.__alerts để test cũ (assertIncludes(result.alerts, ...)) không cần sửa gì, ĐỒNG
    // THỜI vẫn gọi tiếp bản THẬT (giữ hành vi vẽ DOM/tự ẩn thật) để demo script nào cần chụp ảnh toast
    // thật vẫn hoạt động — không mất gì so với chỉ capture suông.
    const __realShowApprovalToast = window.showApprovalToast;
    window.showApprovalToast = (msg, tone) => {
      window.__alerts.push(String(msg));
      if (typeof __realShowApprovalToast === 'function') __realShowApprovalToast(msg, tone);
    };

    // POST /api/upload (multipart FormData) — File objects don't survive the exposeFunction() CDP
    // boundary to the Node side, so this is faked entirely in-page (mirrors tests/test-doc.js's inline
    // mock): returns a fake fileUrl derived from the real File's name/type/size, no Node round-trip.
    window.__uploadIdCounter = 1;
    async function fakeUploadResponse(opts) {
      const file = opts && opts.body && opts.body.get ? opts.body.get('file') : null;
      const fileName = file ? file.name : 'file.bin';
      const fileType = file ? file.type : '';
      const size = file ? file.size : 0;
      return {
        ok: true, status: 200,
        json: async () => ({ fileName, fileType, fileUrl: `/uploads/fake_${window.__uploadIdCounter++}_${fileName}`, size })
      };
    }

    window.fetch = async (url, opts) => {
      const method = (opts && opts.method) || 'GET';
      if (url === '/api/upload' && method === 'POST') return fakeUploadResponse(opts);
      const bodyStr = (opts && typeof opts.body === 'string') ? opts.body : null;
      const username = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.username : null;
      const result = await window.__apiDispatch(method, url, bodyStr, username);
      return {
        ok: result.status >= 200 && result.status < 300,
        status: result.status,
        json: async () => result.body,
        // blob() (11/2026, cần cho downloadXlsxFromServer()/core.js gọi res.blob() sau POST
        // /api/admin/export-xlsx) — mock không tạo file .xlsx thật, trả Blob rỗng là đủ để hàm gọi
        // URL.createObjectURL()/link.click() không throw; nội dung thật của payload export đã được
        // dispatcher lưu lại ở state.__xlsxExports (xem createDispatcher()) để test đọc lại kiểm tra.
        blob: async () => new Blob([])
      };
    };

    // showConfirmModal()/runConfirmedAction() (public/index.html) dựng 1 modal xác nhận TUỲ BIẾN
    // (không phải window.confirm() gốc) — người dùng thật bấm nút "Đồng Ý" mới chạy onConfirm(). Đây là
    // bản tương đương cho test: chờ ĐÚNG hành động đang chờ (_pendingConfirmAction, biến top-level của
    // trang) chạy xong (await) rồi mới coi bước "bấm Đồng Ý" là hoàn tất, thay vì gọi runConfirmedAction()
    // gốc (fire-and-forget, không await được từ ngoài).
    window.__confirmPending = async () => {
      const fn = (typeof _pendingConfirmAction !== 'undefined') ? _pendingConfirmAction : null;
      const modal = document.getElementById('genericConfirmModal');
      if (modal) modal.classList.add('hidden');
      _pendingConfirmAction = null;
      if (fn) return await fn();
    };

    window.__resetCapture = () => {
      window.__alerts = [];
      window.__confirms = [];
      window.__prompts = [];
      window.__confirmAnswers = [];
    };
  });

  return { browser, page };
}

// ===================== 4) PASS/FAIL runner =====================
function createRunner() {
  const results = [];
  return {
    async run(name, fn) {
      try {
        await fn();
        results.push({ name, ok: true });
        console.log(`PASS: ${name}`);
      } catch (err) {
        results.push({ name, ok: false, detail: err && err.stack || err });
        console.log(`FAIL: ${name}`);
        console.log(`  -> ${err && err.message ? err.message : err}`);
      }
    },
    summary() {
      const total = results.length;
      const passed = results.filter(r => r.ok).length;
      const failed = total - passed;
      console.log('');
      console.log(`==== ${passed}/${total} scenario(s) passed${failed ? `, ${failed} FAILED` : ''} ====`);
      if (failed > 0) process.exitCode = 1;
      return { total, passed, failed }; // bài nào tự gọi process.exit thì phải dựa vào số này
    }
  };
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'Assertion failed');
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message || 'Assertion failed'} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
  }
}

function assertIncludes(haystack, needle, message) {
  const arr = Array.isArray(haystack) ? haystack : [haystack];
  if (!arr.some(s => String(s).includes(needle))) {
    throw new Error(`${message || 'Assertion failed'} (expected something containing ${JSON.stringify(needle)}, got ${JSON.stringify(haystack)})`);
  }
}

// Các tab dài có hàng tab con (PANE_GROUPS, core.js). Test thao tác trên nhiều khối của cùng 1 tab gọi hàm này 1
// lần: trước mỗi click/fill/selectOption/isVisible, nếu phần tử nằm trong tab con đang ẩn thì BẤM THẬT nút tab con đó.
function withAutoPane(page) {
  const reveal = async (target) => {
    const el = typeof target === 'string' ? await page.$(target).catch(() => null) : null;
    const key = el && await el.evaluate(e => { const p = e.closest('[data-pane]'); return p && p.style.display === 'none' && !p.classList.contains('hidden') ? p.dataset.pane.split(' ')[0] : null; });
    if (key) await page.locator(`[data-op="setPane"][data-arg1="${key}"]`).click();
  };
  for (const fn of ['click', 'fill', 'check', 'selectOption', 'isVisible', 'waitForSelector']) {
    const orig = page[fn].bind(page);
    page[fn] = async (sel, ...rest) => { await reveal(sel); return orig(sel, ...rest); };
  }
  page.revealPane = reveal;
  return page;
}

module.exports = {
  withAutoPane,
  startStaticServer, createMockState, createDispatcher, launchPage, createRunner,
  buildOrgChartFixture,
  assert, assertEqual, assertIncludes
};
