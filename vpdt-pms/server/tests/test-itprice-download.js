// tests/test-itprice-download.js — Kiểm thử hồi quy THUẦN NODE (không Playwright) cho phần SERVER của
// đợt "2 loại giá + giới hạn tải file + đánh dấu cột + khoá khẩn cấp" (module itPriceApprovals):
//
//   1. lib/fileAuthz.js (mode 'download', nhánh owning.itPrice) — CHỈ file khớp resolveApprovedFileUrl()
//      mới tải được; hồ sơ chưa APPROVED thì không file nào tải được; hồ sơ cũ APPROVED trước khi có
//      approvedFileId vẫn fallback đúng (hoặc đúng đắn từ chối khi từng có yêu cầu bổ sung từ IT sau
//      duyệt — khi đó fallback không còn tin cậy). mode 'view' KHÔNG bị giới hạn thêm.
//   2. routes/priceFile.js POST /:id/download-marked — tô đúng cột được chọn (cả header lẫn dữ liệu),
//      GIỮ NGUYÊN mọi cột/dòng khác, KHÔNG ghi đè file gốc trên đĩa, tự kiểm lại quyền xem + xác định
//      đúng "file đã duyệt" (không tin riêng client).
//   3. lib/workflowEngine.js::resolveItPriceDeptWorkflowConfig() — cấu hình phẳng CŨ (itPriceDeptWorkflows
//      chưa có nhánh RETAIL/WHOLESALE) vẫn resolve đúng thành RETAIL, WHOLESALE coi như chưa cấu hình,
//      không throw.
//
// Test THUẦN NODE: lib/recordStore + lib/appData được thay bằng bản giả cắm vào require.cache TRƯỚC
// khi require lib/fileAuthz/routes/priceFile (cùng khuôn tests/test-uploads-file-authz.js/
// tests/test-audit-round2-cluster6.js) — code nghiệp vụ THẬT (lib/fileAuthz.js, lib/recordActions.js,
// lib/workflowEngine.js, routes/priceFile.js) chạy nguyên bản, không phải bản chép lại gần giống.
//
// Chạy: node server/tests/test-itprice-download.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const ExcelJS = require('exceljs');

let passed = 0, failed = 0;
async function run(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n      ${err && err.stack ? err.stack : err}`);
  }
}

function stubModule(relPath, exportsObj) {
  const resolved = require.resolve(relPath);
  require.cache[resolved] = {
    id: resolved, filename: resolved, loaded: true, children: [], paths: [], exports: exportsObj
  };
  return resolved;
}

// ===================== Người dùng =====================
const DEPT = 'Kinh Doanh';
const CREATOR = { username: 'staff_kd', name: 'Người Đề Xuất', dept: DEPT, perms: { itPriceProposeCreateWholesale: true, itPriceProposeCreateRetail: true } };
// itPriceSupport (10/2026, tách khỏi itManage): quyền xem/tải file itPriceApprovals đã duyệt giờ do
// itPriceSupport quyết định, itManage một mình không còn đủ (xem canViewItPriceApproval() ở
// lib/recordViewScope.js).
const IT_MANAGER = { username: 'it_mgr', name: 'Đội Hỗ Trợ IT', dept: 'IT', perms: { itManage: true, itPriceSupport: true } };
const APPROVER = { username: 'approver1', name: 'Người Duyệt', dept: 'Ban Giám Đốc', perms: {} };
const OUTSIDER = { username: 'outsider', name: 'Người Ngoài', dept: 'Marketing', perms: {} };

// itPriceDeptWorkflows CŨ, PHẲNG (chưa có nhánh RETAIL/WHOLESALE) — bằng chứng tương thích ngược mục 6.
const APP_DATA = {
  itPriceDeptWorkflows: { [DEPT]: { workflowId: 'wf1', approvers: { 1: [APPROVER.username] } } }
};

// ===================== Cắm bản giả cho recordStore + appData =====================
let ITEMS = [];
stubModule('../lib/recordStore', {
  getAllForCollection: async (name) => (name === 'itPriceApprovals' ? ITEMS : []),
  // getAllForCollectionCached: findOwningRecord() (lib/fileAuthz.js) đổi sang bản *Cached() (đợt rà soát
  // chuyên sâu upload 10/2026, mức Thấp — vá N+1) — test không cần cache thật, trỏ thẳng về cùng hàm trên.
  getAllForCollectionCached: async (name) => (name === 'itPriceApprovals' ? ITEMS : []),
  getAllTrashItemsCached: async () => []
});
stubModule('../lib/appData', {
  getAllAppData: async () => APP_DATA,
  getAppDataValue: async () => ({}),
  getAppDataValueCached: async () => ({})
});
// operationWorkItems (cây công việc Thực hiện/Nghiệm thu Vận Hành) — lib/fileAuthz.js tra thêm
// collection này (đợt rà soát chuyên sâu 9/2026) qua lib/operationWorkItemStore.js, module ĐỌC THẲNG
// DB thật (không qua lib/recordStore), nên phải stub riêng — thiếu bước này khiến MỌI lời gọi
// authorizeFileAccess() ở dưới cố nối SQL Server thật và lỗi ngay (không có SQL Server khi chạy test),
// cùng khuôn đã áp dụng ở tests/test-internal-media-server.js.
stubModule('../lib/operationWorkItemStore', { getAllWorkItems: async () => [], getAllWorkItemsCached: async () => [], getWorkItemsBySource: async () => [] });

require('./_attendanceStoreStub')();
const { authorizeFileAccess } = require('../lib/fileAuthz');
const { resolveApprovedFileId, resolveApprovedFileUrl } = require('../lib/recordActions');
const { resolveItPriceDeptWorkflowConfig, MODULE_CONFIGS, applyWorkflowAction } = require('../lib/workflowEngine');

function baseItem(overrides) {
  return Object.assign({
    id: 1, code: 'ITP-1', dept: DEPT, creator: CREATOR.username, creatorName: CREATOR.name,
    status: 'PENDING', currentStep: 1, history: [], infoRequests: [],
    applied: false, applyClaimedBy: null,
    files: [{ id: 100, fileUrl: '/uploads/file-goc.xlsx', fileName: 'file-goc.xlsx', columnLabels: [{ key: 'c0', label: 'Mã hàng' }], items: [] }]
  }, overrides);
}

async function withServer(app, fn) {
  const server = await new Promise(res => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(res => server.close(res));
  }
}

async function main() {
  // ###############################################################################################
  // # 1. lib/fileAuthz.js mode 'download' — chỉ file đã phê duyệt mới tải được
  // ###############################################################################################

  // LƯU Ý (sửa 11/2026, phát hiện khi sửa lỗi stub operationWorkItemStore thiếu khiến bài test này
  // không chạy được vì cố nối SQL Server thật): từ đợt "thêm nút tải file từ bước người phê duyệt"
  // (10/2026, xem chú thích đầy đủ tại nhánh owning.itPrice ở lib/fileAuthz.js), NGƯỜI DUYỆT đúng bước
  // hiện tại ĐƯỢC PHÉP tải file MỚI NHẤT khi hồ sơ còn PENDING (để xem trước khi quyết định) — đây là
  // hành vi CÓ CHỦ Ý, không phải lỗ hổng. Người đề xuất/IT (không phải approver bước này) vẫn chỉ xem
  // được như cũ. Bài test trước đây (viết trước đợt 10/2026) khẳng định "không ai tải được" đã lỗi thời
  // so với code thật — sửa lại đúng kỳ vọng hiện tại, KHÔNG sửa code sản phẩm.
  await run('[1] Hồ sơ CHƯA APPROVED (PENDING): người đề xuất/IT không tải được, CHỈ người duyệt đúng bước hiện tại tải được (xem file trước khi quyết định)', async () => {
    ITEMS = [baseItem({ status: 'PENDING' })];
    for (const user of [CREATOR, IT_MANAGER]) {
      assert.strictEqual(await authorizeFileAccess(user, '/uploads/file-goc.xlsx', 'download'), false, `${user.username} không được tải file khi hồ sơ chưa duyệt`);
    }
    assert.strictEqual(await authorizeFileAccess(APPROVER, '/uploads/file-goc.xlsx', 'download'), true, 'approver1 là người duyệt đúng bước 1 hiện tại -> được tải file mới nhất dù hồ sơ còn PENDING');
  });

  await run('[1] Hồ sơ PENDING: người duyệt KHÔNG đúng bước hiện tại (hoặc hồ sơ chưa cấu hình người duyệt) vẫn KHÔNG tải được', async () => {
    ITEMS = [baseItem({ status: 'PENDING', currentStep: 2 })];
    assert.strictEqual(await authorizeFileAccess(APPROVER, '/uploads/file-goc.xlsx', 'download'), false, 'approver1 chỉ được cấu hình cho bước 1, hồ sơ đang ở bước 2 -> không được tải');
  });

  // LỖI ĐÃ VÁ (11/2026, yêu cầu người dùng: "người phê duyệt phải xem được file ở bước họ phê duyệt ngay
  // cả khi họ đã ấn phê duyệt"): trước đây ngoại lệ "người duyệt bước hiện tại" ở trên hết hiệu lực NGAY
  // khi hồ sơ qua bước tiếp theo — approver1 vừa duyệt xong bước 1 (hồ sơ sang bước 2, còn PENDING) lại
  // KHÔNG tải được nữa, dù "👁️ Xem" họ vẫn luôn mở được. Nay ai đã TỪNG duyệt (action APPROVED, không
  // invalidated) ở BẤT KỲ bước nào của CHÍNH hồ sơ đó thì giữ quyền tải file MỚI NHẤT vĩnh viễn.
  await run('[2] (PA1 11/2026) Người ĐÃ TỪNG duyệt 1 bước (dù không còn là approver bước hiện tại) vẫn tải được file mới nhất', async () => {
    ITEMS = [baseItem({
      status: 'PENDING', currentStep: 2,
      history: [{ step: 1, stepName: 'Duyệt', approver: APPROVER.name, username: APPROVER.username, action: 'APPROVED', comment: '', time: 'x' }]
    })];
    assert.strictEqual(await authorizeFileAccess(APPROVER, '/uploads/file-goc.xlsx', 'download'), true, 'approver1 đã duyệt bước 1 -> vẫn tải được file mới nhất dù hồ sơ đã sang bước 2');
    assert.strictEqual(await authorizeFileAccess(CREATOR, '/uploads/file-goc.xlsx', 'download'), false, 'ĐỐI CHỨNG: người chưa từng duyệt bước nào (creator) vẫn KHÔNG được tải — không nới lỏng quá tay');
  });

  await run('[2] (PA1 11/2026) Người đã từng duyệt 1 bước vẫn tải được file mới nhất kể cả khi hồ sơ SAU ĐÓ bị TỪ CHỐI ở bước khác (không bao giờ có file "chính thức đã duyệt")', async () => {
    ITEMS = [baseItem({
      status: 'REJECTED', currentStep: 2,
      history: [
        { step: 1, stepName: 'Duyệt', approver: APPROVER.name, username: APPROVER.username, action: 'APPROVED', comment: '', time: 'x' },
        { step: 2, stepName: 'Duyệt', approver: 'Khác', username: 'khac', action: 'REJECTED', comment: '', time: 'y' }
      ]
    })];
    assert.strictEqual(await authorizeFileAccess(APPROVER, '/uploads/file-goc.xlsx', 'download'), true, 'approver1 vẫn tải được file họ đã duyệt dù hồ sơ sau đó bị từ chối ở bước khác');
  });

  await run('[2] (PA1 11/2026) Lượt duyệt bị invalidated KHÔNG tính — không mở lại quyền tải cho người đã bị huỷ hiệu lực lượt duyệt', async () => {
    ITEMS = [baseItem({
      status: 'PENDING', currentStep: 2,
      history: [{ step: 1, stepName: 'Duyệt', approver: APPROVER.name, username: APPROVER.username, action: 'APPROVED', comment: '', time: 'x', invalidated: true }]
    })];
    assert.strictEqual(await authorizeFileAccess(APPROVER, '/uploads/file-goc.xlsx', 'download'), false, 'lượt duyệt đã invalidated -> không còn tính là "đã từng duyệt"');
  });

  await run('[1] Hồ sơ CHƯA APPROVED vẫn XEM được (mode view không bị giới hạn thêm)', async () => {
    ITEMS = [baseItem({ status: 'PENDING' })];
    assert.strictEqual(await authorizeFileAccess(CREATOR, '/uploads/file-goc.xlsx', 'view'), true, 'mode view chỉ theo canViewItPriceApproval, không giới hạn theo file đã duyệt');
  });

  await run('[1] Hồ sơ APPROVED có approvedFileId: CHỈ đúng file đó tải được, file khác (bản gốc/bổ sung) bị chặn — cho cả IT lẫn người duyệt', async () => {
    ITEMS = [baseItem({
      status: 'APPROVED', approvedFileId: 200,
      files: [
        { id: 100, fileUrl: '/uploads/file-goc.xlsx', fileName: 'file-goc.xlsx', columnLabels: [] },
        { id: 200, fileUrl: '/uploads/file-duyet.xlsx', fileName: 'file-duyet.xlsx', columnLabels: [] }
      ]
    })];
    for (const user of [IT_MANAGER, APPROVER]) {
      assert.strictEqual(await authorizeFileAccess(user, '/uploads/file-duyet.xlsx', 'download'), true, `${user.username} phải tải được ĐÚNG file đã duyệt`);
      assert.strictEqual(await authorizeFileAccess(user, '/uploads/file-goc.xlsx', 'download'), false, `${user.username} KHÔNG được tải file khác (chưa/không phải file đã duyệt)`);
    }
  });

  await run('[1] Người ngoài phạm vi (không phải creator/IT/approver) bị chặn hoàn toàn, kể cả file đã duyệt', async () => {
    ITEMS = [baseItem({ status: 'APPROVED', approvedFileId: 200, files: [{ id: 200, fileUrl: '/uploads/file-duyet.xlsx', fileName: 'x', columnLabels: [] }] })];
    assert.strictEqual(await authorizeFileAccess(OUTSIDER, '/uploads/file-duyet.xlsx', 'download'), false, 'canViewItPriceApproval() phải chặn trước khi tới bước kiểm file đã duyệt');
  });

  // Chuyển Tiếp Xin Ý Kiến (forwardThreads[], 11/2026 — nhân rộng mô hình submissions/contracts sang
  // itPriceApprovals, theo yêu cầu người dùng "chuyên viên có thể nhìn thấy file áp giá để kiểm tra").
  await run('[1] Chuyển Tiếp: người ngoài phạm vi NHƯNG là forwardThreads participant (forwardedTo) -> XEM được hồ sơ (mode view)', async () => {
    ITEMS = [baseItem({ status: 'PENDING', forwardThreads: [{ id: 'n1', step: 1, parentNodeId: null, forwardedBy: APPROVER.username, forwardedTo: OUTSIDER.username, reply: null }] })];
    assert.strictEqual(await authorizeFileAccess(OUTSIDER, '/uploads/file-goc.xlsx', 'view'), true, 'canViewItPriceApproval() phải OR isForwardThreadParticipant()');
  });
  await run('[1] Chuyển Tiếp: người được chuyển tiếp tải được ĐÚNG file mới nhất đang chờ duyệt (PENDING), dù không phải approver bước hiện tại', async () => {
    ITEMS = [baseItem({ status: 'PENDING', forwardThreads: [{ id: 'n1', step: 1, parentNodeId: null, forwardedBy: APPROVER.username, forwardedTo: OUTSIDER.username, reply: null }] })];
    assert.strictEqual(await authorizeFileAccess(OUTSIDER, '/uploads/file-goc.xlsx', 'download'), true, 'người được chuyển tiếp phải tải được file đang chờ duyệt để kiểm tra trước khi cho ý kiến');
  });
  await run('[1] Chuyển Tiếp: forwardedBy (người chủ động chuyển tiếp) cũng được xem+tải như forwardedTo (cả 2 phía của 1 cạnh đều là participant)', async () => {
    ITEMS = [baseItem({ status: 'PENDING', currentStep: 2, forwardThreads: [{ id: 'n1', step: 1, parentNodeId: null, forwardedBy: OUTSIDER.username, forwardedTo: CREATOR.username, reply: null }] })];
    assert.strictEqual(await authorizeFileAccess(OUTSIDER, '/uploads/file-goc.xlsx', 'download'), true, 'OUTSIDER ở đây là forwardedBy của cạnh — vẫn là participant');
  });
  await run('[1] Chuyển Tiếp: hồ sơ KHÔNG còn PENDING (đã APPROVED, file này không phải file đã duyệt) -> người được chuyển tiếp KHÔNG tải được (ngoại lệ chỉ áp dụng khi còn PENDING)', async () => {
    ITEMS = [baseItem({
      status: 'APPROVED', approvedFileId: 200,
      files: [{ id: 100, fileUrl: '/uploads/file-goc.xlsx', fileName: 'a', columnLabels: [] }, { id: 200, fileUrl: '/uploads/file-duyet.xlsx', fileName: 'b', columnLabels: [] }],
      forwardThreads: [{ id: 'n1', step: 1, parentNodeId: null, forwardedBy: APPROVER.username, forwardedTo: OUTSIDER.username, reply: null }]
    })];
    assert.strictEqual(await authorizeFileAccess(OUTSIDER, '/uploads/file-goc.xlsx', 'download'), false, 'file-goc không phải file đã duyệt, hồ sơ không còn PENDING -> ngoại lệ forward không áp dụng');
    assert.strictEqual(await authorizeFileAccess(OUTSIDER, '/uploads/file-duyet.xlsx', 'download'), true, 'nhưng file ĐÃ DUYỆT thì ai xem được hồ sơ cũng tải được như bình thường (không cần ngoại lệ forward)');
  });
  await run('[1] Người hoàn toàn KHÔNG liên quan (không phải forwardedBy/forwardedTo của BẤT KỲ cạnh nào) vẫn bị chặn như cũ', async () => {
    const thirdParty = { username: 'khong_lien_quan', name: 'Không Liên Quan', dept: 'Marketing', perms: {} };
    ITEMS = [baseItem({ status: 'PENDING', forwardThreads: [{ id: 'n1', step: 1, parentNodeId: null, forwardedBy: APPROVER.username, forwardedTo: OUTSIDER.username, reply: null }] })];
    assert.strictEqual(await authorizeFileAccess(thirdParty, '/uploads/file-goc.xlsx', 'view'), false, 'không phải participant của cạnh forward nào -> vẫn bị chặn');
  });

  await run('[1] Hồ sơ cũ APPROVED, KHÔNG có approvedFileId, CHƯA từng có yêu cầu bổ sung từ IT -> fallback file cuối cùng tải được', async () => {
    ITEMS = [baseItem({
      status: 'APPROVED', approvedFileId: undefined, infoRequests: [],
      files: [
        { id: 100, fileUrl: '/uploads/file-goc.xlsx', fileName: 'a', columnLabels: [] },
        { id: 101, fileUrl: '/uploads/file-cuoi.xlsx', fileName: 'b', columnLabels: [] }
      ]
    })];
    assert.strictEqual(resolveApprovedFileId(ITEMS[0]), 101, 'phải fallback đúng file CUỐI CÙNG');
    assert.strictEqual(await authorizeFileAccess(IT_MANAGER, '/uploads/file-cuoi.xlsx', 'download'), true);
    assert.strictEqual(await authorizeFileAccess(IT_MANAGER, '/uploads/file-goc.xlsx', 'download'), false);
  });

  await run('[1] Hồ sơ cũ APPROVED, KHÔNG có approvedFileId, ĐÃ từng có yêu cầu bổ sung từ IT -> fallback KHÔNG áng tin cậy, chặn tất cả', async () => {
    ITEMS = [baseItem({
      status: 'APPROVED', approvedFileId: undefined,
      infoRequests: [{ id: 1, byRole: 'it', reason: 'x', response: 'đã bổ sung' }],
      files: [{ id: 100, fileUrl: '/uploads/file-goc.xlsx', fileName: 'a', columnLabels: [] }]
    })];
    assert.strictEqual(resolveApprovedFileId(ITEMS[0]), null, 'không còn cơ sở tin cậy để suy luận file đã duyệt');
    assert.strictEqual(await authorizeFileAccess(IT_MANAGER, '/uploads/file-goc.xlsx', 'download'), false);
  });

  await run('[1] resolveApprovedFileUrl() trả null cho hồ sơ REJECTED/DRAFT dù có files', async () => {
    ITEMS = [baseItem({ status: 'REJECTED' })];
    assert.strictEqual(resolveApprovedFileUrl(ITEMS[0]), null);
  });

  // ###############################################################################################
  // # 2. lib/workflowEngine.js::resolveItPriceDeptWorkflowConfig() — tương thích ngược cấu hình PHẲNG
  // ###############################################################################################

  await run('[2] Cấu hình phẳng CŨ (chưa có RETAIL/WHOLESALE) -> resolve đúng thành RETAIL', async () => {
    const flatCfg = { workflowId: 'wf1', approvers: { 1: ['approver1'] } };
    const map = { [DEPT]: flatCfg };
    assert.deepStrictEqual(resolveItPriceDeptWorkflowConfig(map, DEPT, 'RETAIL'), flatCfg);
  });

  await run('[2] Cấu hình phẳng CŨ -> WHOLESALE coi như CHƯA cấu hình (null, không throw)', async () => {
    const map = { [DEPT]: { workflowId: 'wf1', approvers: { 1: ['approver1'] } } };
    assert.strictEqual(resolveItPriceDeptWorkflowConfig(map, DEPT, 'WHOLESALE'), null);
  });

  await run('[2] Phòng ban chưa cấu hình gì -> null cho cả 2 loại giá, không throw', async () => {
    assert.strictEqual(resolveItPriceDeptWorkflowConfig({}, 'Không Tồn Tại', 'RETAIL'), null);
    assert.strictEqual(resolveItPriceDeptWorkflowConfig({}, 'Không Tồn Tại', 'WHOLESALE'), null);
  });

  await run('[2] Cấu hình MỚI (đã lồng RETAIL/WHOLESALE) -> đọc đúng nhánh, priceType thiếu mặc định RETAIL', async () => {
    const retailCfg = { workflowId: 'wf-r', approvers: { 1: ['a'] } };
    const wholesaleCfg = { workflowId: 'wf-w', approvers: { 1: ['b'] } };
    const map = { [DEPT]: { RETAIL: retailCfg, WHOLESALE: wholesaleCfg } };
    assert.deepStrictEqual(resolveItPriceDeptWorkflowConfig(map, DEPT, 'RETAIL'), retailCfg);
    assert.deepStrictEqual(resolveItPriceDeptWorkflowConfig(map, DEPT, 'WHOLESALE'), wholesaleCfg);
    assert.deepStrictEqual(resolveItPriceDeptWorkflowConfig(map, DEPT), retailCfg, 'priceType thiếu/undefined phải mặc định RETAIL, không throw');
  });

  await run('[2] applyWorkflowAction() qua MODULE_CONFIGS.itPriceApprovals thật: hồ sơ thiếu priceType vẫn duyệt được theo cấu hình phẳng cũ (RETAIL)', async () => {
    const item = { id: 5, dept: DEPT, status: 'PENDING', currentStep: 1, history: [] }; // KHÔNG có priceType
    const outcome = applyWorkflowAction({
      moduleKey: 'itPriceApprovals', item, action: 'APPROVE', user: APPROVER, comment: '',
      appData: APP_DATA, existingCollection: null, users: []
    });
    assert.strictEqual(outcome.item.status, 'APPROVED', 'phải duyệt được — resolveWfConfig() phải tự fallback RETAIL cho hồ sơ thiếu priceType, khớp cấu hình phẳng cũ');
  });

  // ###############################################################################################
  // # 3. routes/priceFile.js POST /:id/download-marked — route thật, file thật trên đĩa
  // ###############################################################################################

  let CURRENT_USER = null;
  stubModule('../lib/auth', {
    requireAuth: (req, _res, next) => { req.freshUser = CURRENT_USER; next(); },
    blockIfMustChangePassword: (_req, _res, next) => next()
  });
  const priceFileRouter = require('../routes/priceFile');
  const app = express();
  app.use(express.json());
  app.use('/api/it-price', priceFileRouter);

  const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });

  async function buildPriceXlsx() {
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Sheet1');
    sheet.addRow(['Mã hàng', 'Tên mặt hàng', 'Giá mới']);
    sheet.addRow(['SP001', 'Mì gói Hảo Hảo', '5500']);
    sheet.addRow(['SP002', 'Bánh Chocopie', '11000']);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  const COLUMN_LABELS = [{ key: 'code', label: 'Mã hàng' }, { key: 'name', label: 'Tên mặt hàng' }, { key: 'price', label: 'Giá mới' }];
  const MARK_FILL_ARGB = 'FFBFDFF5';

  await run('[3] download-marked: tô đúng cột được chọn, GIỮ NGUYÊN mọi cột/dòng khác, KHÔNG ghi đè file gốc trên đĩa', async () => {
    const fileName = `test-itprice-mark-${crypto.randomBytes(6).toString('hex')}.xlsx`;
    const filePath = path.join(UPLOAD_DIR, fileName);
    const originalBuffer = await buildPriceXlsx();
    fs.writeFileSync(filePath, originalBuffer);
    const originalHash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

    ITEMS = [baseItem({
      id: 7, status: 'APPROVED', approvedFileId: 700,
      files: [{ id: 700, fileUrl: `/uploads/${fileName}`, fileName, columnLabels: COLUMN_LABELS, items: [] }]
    })];

    CURRENT_USER = IT_MANAGER;
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/it-price/7/download-marked`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ columnKeys: ['name'] }) // chỉ đánh dấu cột "Tên mặt hàng"
      });
      assert.strictEqual(res.status, 200, 'phải trả về 200 kèm file đã đánh dấu');
      const buf = Buffer.from(await res.arrayBuffer());

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      const sheet = wb.worksheets[0];
      assert.strictEqual(sheet.rowCount, 3, 'KHÔNG được mất dòng nào (1 header + 2 dữ liệu)');
      assert.strictEqual(sheet.getRow(1).cellCount >= 3, true, 'KHÔNG được mất cột nào');

      // Cột 2 ("Tên mặt hàng") phải được tô — cả header lẫn 2 dòng dữ liệu.
      for (const r of [1, 2, 3]) {
        const cell = sheet.getCell(r, 2);
        assert.strictEqual(cell.fill?.fgColor?.argb, MARK_FILL_ARGB, `Cột đã đánh dấu (dòng ${r}) phải có màu tô đúng`);
      }
      // Cột 1 và 3 KHÔNG được tô.
      for (const c of [1, 3]) {
        for (const r of [1, 2, 3]) {
          const cell = sheet.getCell(r, c);
          assert.notStrictEqual(cell.fill?.fgColor?.argb, MARK_FILL_ARGB, `Cột KHÔNG được chọn (cột ${c}, dòng ${r}) không được tô`);
        }
      }
      // Dữ liệu GIỮ NGUYÊN — không mất/đổi nội dung ô nào.
      assert.strictEqual(String(sheet.getCell(2, 1).value), 'SP001');
      assert.strictEqual(String(sheet.getCell(3, 2).value), 'Bánh Chocopie');
      assert.strictEqual(String(sheet.getCell(3, 3).value), '11000');
    });

    // File GỐC trên đĩa phải giữ NGUYÊN — route chỉ đọc, không bao giờ ghi đè filePath.
    const afterHash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
    assert.strictEqual(afterHash, originalHash, 'File gốc trên đĩa KHÔNG được thay đổi sau khi tải bản đánh dấu');

    fs.unlinkSync(filePath);
  });

  // LỖI ĐÃ VÁ (11/2026, yêu cầu người dùng "team IT đối chiếu lại sau này biết file này cập nhật từ mã
  // phiếu nào"): tên file TẢI VỀ (Content-Disposition) phải cộng thêm "mã phiếu" (item.code) đằng trước —
  // trước đây chỉ có <tên file gốc>-danh-dau.xlsx, không có cách nào biết file này thuộc đề xuất nào nếu
  // đã đổi tên/di chuyển khỏi hệ thống.
  await run('[3] download-marked: tên file TẢI VỀ (Content-Disposition) cộng thêm mã phiếu đằng trước', async () => {
    const fileName = `test-itprice-mark-code-${crypto.randomBytes(6).toString('hex')}.xlsx`;
    const filePath = path.join(UPLOAD_DIR, fileName);
    fs.writeFileSync(filePath, await buildPriceXlsx());

    ITEMS = [baseItem({
      id: 13, code: 'ITP-0099', status: 'APPROVED', approvedFileId: 1300,
      files: [{ id: 1300, fileUrl: `/uploads/${fileName}`, fileName, columnLabels: COLUMN_LABELS, items: [] }]
    })];

    CURRENT_USER = IT_MANAGER;
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/it-price/13/download-marked`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ columnKeys: ['name'] })
      });
      assert.strictEqual(res.status, 200, 'phải trả về 200 kèm file đã đánh dấu');
      const cd = res.headers.get('content-disposition') || '';
      assert.ok(cd.includes('ITP-0099'), `Content-Disposition phải chứa mã phiếu "ITP-0099" — nhận được: ${cd}`);
      assert.ok(cd.includes(encodeURIComponent('ITP-0099 - ')), `tên file UTF-8 (filename*=) phải có dạng "ITP-0099 - <tên gốc>" — nhận được: ${cd}`);
    });

    fs.unlinkSync(filePath);
  });

  // Tái hiện lỗi thật ngoài production: file .xlsx thật có 1 dòng trống/tiêu đề phụ phía TRÊN dòng tiêu đề
  // cột thật (VD dòng tên công ty/tiêu đề bảng để trống ở cột A) — dòng tiêu đề cột không nằm ở dòng 1 vật
  // lý. lib/priceFileParser.js (qua streamFirstSheetRows, includeEmpty:false) đã coi dòng KHÔNG-TRỐNG ĐẦU
  // TIÊN là tiêu đề khi parse ban đầu — route download-marked phải dò lại ĐÚNG quy ước đó, không được giả
  // định cứng dòng 1 (nếu không sẽ báo "Không khớp được cột nào cần đánh dấu với tệp gốc trên đĩa" dù cột
  // đã chọn tồn tại thật trong file).
  await run('[3] download-marked: file thật có dòng trống phía trên dòng tiêu đề (không phải dòng 1) vẫn dò đúng cột', async () => {
    const fileName = `test-itprice-mark-offset-${crypto.randomBytes(6).toString('hex')}.xlsx`;
    const filePath = path.join(UPLOAD_DIR, fileName);
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Sheet1');
    sheet.addRow([]); // dòng 1: trống hoàn toàn (mô phỏng dòng tiêu đề phụ/khoảng trắng của file thật)
    sheet.addRow(['Mã hàng', 'Tên mặt hàng', 'Giá mới']); // dòng 2: tiêu đề cột THẬT
    sheet.addRow(['SP001', 'Mì gói Hảo Hảo', '5500']);
    sheet.addRow(['SP002', 'Bánh Chocopie', '11000']);
    fs.writeFileSync(filePath, Buffer.from(await wb.xlsx.writeBuffer()));

    ITEMS = [baseItem({
      id: 12, status: 'APPROVED', approvedFileId: 1200,
      files: [{ id: 1200, fileUrl: `/uploads/${fileName}`, fileName, columnLabels: COLUMN_LABELS, items: [] }]
    })];

    CURRENT_USER = IT_MANAGER;
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/it-price/12/download-marked`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ columnKeys: ['name'] })
      });
      assert.strictEqual(res.status, 200, 'phải trả về 200 dù dòng tiêu đề cột nằm ở dòng 2, không phải dòng 1');
      const buf = Buffer.from(await res.arrayBuffer());
      const outWb = new ExcelJS.Workbook();
      await outWb.xlsx.load(buf);
      const outSheet = outWb.worksheets[0];

      // Cột "Tên mặt hàng" (cột 2) phải được tô đúng từ dòng tiêu đề THẬT (dòng 2) trở xuống.
      for (const r of [2, 3, 4]) {
        const cell = outSheet.getCell(r, 2);
        assert.strictEqual(cell.fill?.fgColor?.argb, MARK_FILL_ARGB, `Cột đã đánh dấu (dòng ${r}) phải có màu tô đúng`);
      }
      // Dòng 1 (trống, phía trên tiêu đề thật) KHÔNG được tô nhầm.
      assert.notStrictEqual(outSheet.getCell(1, 2).fill?.fgColor?.argb, MARK_FILL_ARGB, 'Dòng trống phía trên tiêu đề thật không được tô nhầm');
      // Dữ liệu vẫn giữ nguyên, không mất dòng nào.
      assert.strictEqual(String(outSheet.getCell(3, 1).value), 'SP001');
      assert.strictEqual(String(outSheet.getCell(4, 2).value), 'Bánh Chocopie');
    });

    fs.unlinkSync(filePath);
  });

  await run('[3] download-marked: cả IT lẫn người duyệt phòng ban đều gọi được (cùng phạm vi mục 2/3 kế hoạch)', async () => {
    const fileName = `test-itprice-mark2-${crypto.randomBytes(6).toString('hex')}.xlsx`;
    const filePath = path.join(UPLOAD_DIR, fileName);
    fs.writeFileSync(filePath, await buildPriceXlsx());
    ITEMS = [baseItem({
      id: 8, status: 'APPROVED', approvedFileId: 800,
      files: [{ id: 800, fileUrl: `/uploads/${fileName}`, fileName, columnLabels: COLUMN_LABELS, items: [] }]
    })];

    CURRENT_USER = APPROVER; // người duyệt phòng ban (isApproverForApproversMap qua itPriceDeptWorkflows)
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/it-price/8/download-marked`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ columnKeys: ['code'] })
      });
      assert.strictEqual(res.status, 200, 'người duyệt phòng ban phải tải được file đã đánh dấu của hồ sơ mình duyệt');
    });
    fs.unlinkSync(filePath);
  });

  await run('[3] download-marked: người ngoài phạm vi bị chặn 403, không có file nào được sinh ra', async () => {
    const fileName = `test-itprice-mark3-${crypto.randomBytes(6).toString('hex')}.xlsx`;
    const filePath = path.join(UPLOAD_DIR, fileName);
    fs.writeFileSync(filePath, await buildPriceXlsx());
    ITEMS = [baseItem({
      id: 9, status: 'APPROVED', approvedFileId: 900,
      files: [{ id: 900, fileUrl: `/uploads/${fileName}`, fileName, columnLabels: COLUMN_LABELS, items: [] }]
    })];

    CURRENT_USER = OUTSIDER;
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/it-price/9/download-marked`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ columnKeys: ['code'] })
      });
      assert.strictEqual(res.status, 403, 'người ngoài phạm vi (không phải creator/IT/approver) phải bị chặn');
    });
    fs.unlinkSync(filePath);
  });

  await run('[3] download-marked: hồ sơ CHƯA APPROVED -> 403 (chưa có file nào được coi là "đã duyệt")', async () => {
    ITEMS = [baseItem({ id: 10, status: 'PENDING' })];
    CURRENT_USER = IT_MANAGER;
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/it-price/10/download-marked`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ columnKeys: ['code'] })
      });
      assert.strictEqual(res.status, 403);
      const body = await res.json();
      assert.ok(/chưa có tệp đã được phê duyệt/i.test(body.error || ''));
    });
  });

  await run('[3] download-marked: thiếu columnKeys hợp lệ -> 400, không sinh file', async () => {
    const fileName = `test-itprice-mark4-${crypto.randomBytes(6).toString('hex')}.xlsx`;
    const filePath = path.join(UPLOAD_DIR, fileName);
    fs.writeFileSync(filePath, await buildPriceXlsx());
    ITEMS = [baseItem({
      id: 11, status: 'APPROVED', approvedFileId: 1100,
      files: [{ id: 1100, fileUrl: `/uploads/${fileName}`, fileName, columnLabels: COLUMN_LABELS, items: [] }]
    })];
    CURRENT_USER = IT_MANAGER;
    await withServer(app, async (base) => {
      const res = await fetch(`${base}/api/it-price/11/download-marked`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ columnKeys: ['khong-ton-tai'] })
      });
      assert.strictEqual(res.status, 400);
    });
    fs.unlinkSync(filePath);
  });

  console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed ====`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-itprice-download.js:', err);
  process.exitCode = 1;
});
