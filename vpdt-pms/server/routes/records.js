// routes/records.js — Bước 2b (phương án C bảo mật): sửa/xóa/giao hồ sơ đã tồn tại (Hợp đồng, Biên
// bản họp, Công việc) đi qua đường có xác minh ở server (xem lib/recordActions.js), thay cho ghi thẳng
// toàn bộ mảng qua POST /api/data/:key như trước đây.
const { readHoursBatch } = require('../lib/trainingHours');
const express = require('express');
const router = express.Router();
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { requireApprovalGrant } = require('../lib/approvalAuth');
const { HttpError } = require('../lib/httpErrors');
const recordActions = require('../lib/recordActions');
const docPublish = require('../lib/docPublish');
const employeeProfile = require('../lib/employeeProfile');
const rehire = require('../lib/rehire');
const laborContract = require('../lib/laborContract');
const laborContractImport = require('../lib/laborContractImport');
const laborContractCreateImport = require('../lib/laborContractCreateImport');
const { createOnboardingProcessRecord } = require('../lib/hrProcessOnboardingCreate');
const hrProcessCreateImport = require('../lib/hrProcessCreateImport');
const { validateAndPrepareCreate } = require('../lib/createValidation');
const uniformReg = require('../lib/uniformCentralRegistration');
const attendance = require('../lib/attendance');
const leaveTypes = require('../lib/leaveTypes');
const attendanceFlow = require('../lib/attendanceFlow');
const { warnSelfEdit } = require('../lib/attendanceSelfEdit');
const infoRequest = require('../lib/infoRequest');
const leaveEffects = require('../lib/leaveEffects');
const employmentEnd = require('../lib/employmentEnd');
const { notifyUsers } = require('../lib/notifications');
const annualLeave = require('../lib/annualLeave');
const { queryAttendance } = require('../lib/attendanceStore');
const { queryRoster } = require('../lib/rosterStore');
const { queryOvertime } = require('../lib/overtimeStore');
const { findLockedPayrollPeriodForDate, findLockedPayrollPeriodInRange } = require('../lib/payroll');
const { insertTask, withLockedTaskById, deleteTaskById, getAllTasks, migrateDirectiveTaskLinks, findTaskBySource } = require('../lib/taskStore');
const { getAllWorkItems, getWorkItemSource, getWorkItemsBySource, insertWorkItem, withLockedWorkItemById, withLockedWorkItemByIdForDelete, deleteWorkItemById, deleteWorkItemsByIds } = require('../lib/operationWorkItemStore');
const { withPaymentLimitContext } = require('../lib/paymentLimitContext');
const { isSourceFullyPaid } = require('../lib/paymentRules');
const { createForCollection, createForCollectionSerialized, insertRecord, withLockedRecordForCollection, withLockedRecordById, withLockedDedicatedRecordsByIds, deleteRecordForCollection, getAllForCollection, queryDedicatedRecords, getTrashItems, withAppLock, isUniqueConstraintViolation } = require('../lib/recordStore');
const uniformSlip = require('../lib/uniformSlip');
const { saveUniformSlipCode, getTrashedSlipCodes } = require('../jobs/uniformSlipCodeBackfill');
const { getAllAppData, getAppDataValue, getAppDataValueCached, withLockedAppDataValue } = require('../lib/appData');
const { assertPayloadFileUrlsOwnedByUser, collectFileUrlsDeep } = require('../lib/uploadedFiles');
// PDFDocument/fs/path/parseUploadsFileUrl/UPLOAD_DIR — CHỈ dùng cho 1 việc: tính lại SỐ TRANG THẬT của
// PDF mới khi "🔄 Thay Thế Tệp" tài liệu đào tạo (xem POST /trainingDocuments/:id/edit bên dưới), mirror
// ĐÚNG khuôn + lý do dùng `ignoreEncryption: true` đã có sẵn ở routes/create.js (đọc PDF lúc Tạo Mới).
const { PDFDocument } = require('pdf-lib');
const fs = require('fs');
const path = require('path');
const { parseUploadsFileUrl } = require('../lib/fileAuthz');
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
// sanitizeInternalPostCommentsForUser: cùng hàm mà routes/data.js dùng để lọc GET /api/data (qua
// filterInternalPostsForUser) — MỌI response trả về bản ghi internalPosts đã mutate ở file này cũng
// PHẢI đi qua nó, xem chú thích ở withInternalPostAction() bên dưới.
const { sanitizeInternalPostCommentsForUser, canViewInternalPost, assertNoManagerCycle, hasModuleAccessServer, canAccessItPriceApprovalModuleServer, canAccessHrFeedbackModuleServer, resolveEmployeeUsername, redactHrProcess } = require('../lib/recordViewScope');
const { insertSystemLog } = require('../lib/systemLogStore');
// MODULE_CONFIGS.operationOrders.resolveWfConfig: dùng LẠI đúng hàm resolveOperationOrderWorkflow() mà
// routes/create.js đã dùng để cảnh báo "chưa có người duyệt" lúc TẠO — xem chú thích đầy đủ ở route
// /operationOrders/:id/submit bên dưới (PHÁT HIỆN #9, đợt audit chuyên sâu 12 cụm).
const { MODULE_CONFIGS: WORKFLOW_MODULE_CONFIGS } = require('../lib/workflowEngine');
router.use(requireAuth, blockIfMustChangePassword);
// Bấm Duyệt là ký điện tử: các luồng duyệt không qua routes/workflow.js cũng theo mức xác thực mà người duyệt đã chọn.
router.post(['/licenses/:id/approve', '/budgetLines/:id/approve-proposal', '/budgetLines/:id/approve', '/uniformTransfers/:id/approve', '/tasks/:id/approve-extension', '/tasks/:id/approve-cancellation',
  '/trainingRegistrations/:id/approve-cancel', '/internalPosts/:id/approve', '/contracts/:id/approve-payment-type-change', '/leaveRequests/:id/approve', '/leaveRequests/approve-bulk', '/shiftSwapRequests/:id/approve',
  '/itSupportTickets/:id/approve-escalation', '/itPriceApprovals/:id/approve-emergency-reject'], requireApprovalGrant());

// PHÁT HIỆN theo yêu cầu người dùng (10/2026, "dữ liệu nhạy cảm nhân sự"): Hợp Đồng Lao Động trước đây
// không ghi gì vào "Nhật ký hệ thống" — cùng với việc bỏ nhánh admin ở lib/laborContract.js, thêm log
// SERVER-SIDE cho mọi thao tác quản lý (sửa/kích hoạt/bổ sung phụ lục/đổi trạng thái) để đối chiếu.
function logLaborContractAction(req, freshUser, actionType, targetObject, description) {
  insertSystemLog({
    username: freshUser.username, fullName: freshUser.name || freshUser.username, ipAddress: req.ip,
    module: 'LABOR_CONTRACT', actionType, targetObject, description, status: 'SUCCESS'
  }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (Hợp Đồng Lao Động):', e.message));
}

// requireAuth đã tự xác định lại CHÍNH XÁC người dùng hiện tại từ DB (kể cả trạng thái active) và gắn
// sẵn vào req.freshUser/req.allUsers — không cần đọc lại DB thêm 1 lần nữa cho cùng mục đích.
// Thao tác trên cùng hồ sơ Vận Hành hoặc cùng kỳ báo cáo chạy lần lượt (v33.46, lib/serialRoute.js).
const oneAtATime = require('../lib/serialRoute').makeSerialRoute((key, fn, opt) => withAppLock(key, fn, opt), (res, label, err) => handleError(res, label, err));
const idOf = (req) => { const id = Number(req.params.id); return Number.isFinite(id) ? id : null; };
const operationKey = (type, id) => (type && Number.isFinite(Number(id)) ? `operation_record:${type}:${Number(id)}` : null);
const repairKey = (req) => operationKey('OPERATION_REPAIR', idOf(req) ?? NaN), openingKey = (req) => operationKey('OPERATION_STORE_OPENING', idOf(req) ?? NaN);
const newWorkItemKey = (req) => (['OPERATION_REPAIR', 'OPERATION_STORE_OPENING'].includes(req.body?.sourceType) ? operationKey(req.body.sourceType, req.body.sourceId) : null);
const workItemKey = async (req) => { const id = idOf(req), s = id == null ? null : await getWorkItemSource(id); return s ? operationKey(s.sourceType, s.sourceId) : null; };
const periodKey = (req) => (idOf(req) == null ? null : `report_period:${idOf(req)}`);
const entryPeriodKey = async (req) => { const id = idOf(req), e = id == null ? null : (await queryDedicatedRecords('reportEntries', { where: { Id: id }, unordered: true })).items[0]; return e ? `report_period:${e.periodId}` : null; };
const executionPeriodKey = async (req) => { const p = (await getAllForCollection('operationExecutionPeriods')).find(x => x.id === idOf(req)); return p ? operationKey(p.sourceType, p.sourceId) : null; };
// Công & Phép: hồ sơ nhân sự kèm tài khoản chưa liên kết hồ sơ (lib/workIdentity.js).
const workPeople = async (req) => require('../lib/workIdentity').withAccounts(await getAppDataValue('employeeProfiles'), req.allUsers);
function getFreshUser(req) {
  return { freshUser: req.freshUser, users: req.allUsers };
}

function handleError(res, action, err) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(`POST /api/records/${action} lỗi:`, err.message);
  res.status(500).json({ error: 'Không thể xử lý yêu cầu' });
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Thấp): 3 route "Sửa & Gửi Lại" bên dưới (contracts/docs/
// submissions) cố ý đọc existingCollection TRƯỚC khi khoá bản ghi (không giữ khoá trong lúc chờ I/O
// khác — xem chú thích tại từng route) rồi tự sinh lại mã mới theo prefix mới nếu đổi dept/type. Khi 2
// hồ sơ KHÁC NHAU cùng đổi sang CÙNG dept/type gần như đồng thời, cả 2 có thể đọc cùng snapshot rồi
// cùng tính ra TRÙNG 1 mã mới — request xử lý sau bị UNIQUE INDEX ở tầng DB chặn (UX_*_Code, xem
// sql/schema.sql — không mất toàn vẹn dữ liệu) nhưng ném thẳng lỗi SQL thô ra ngoài thay vì tự phục
// hồi. `runFn` nhận snapshot MỚI mỗi lần gọi nên tự tính lại đúng mã không trùng ở lần thử thứ 2.
async function withCodeRegenRetry(fetchExisting, runFn) {
  try {
    return await runFn(await fetchExisting());
  } catch (err) {
    if (!isUniqueConstraintViolation(err)) throw err;
    return await runFn(await fetchExisting());
  }
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): route Duyệt/Từ chối chung (routes/workflow.js,
// assertWorkflowModuleAccess()) đã gác hasModuleAccessServer() cho contracts/docs/submissions/
// paymentRequests từ lâu — nhưng các route "tự sửa/tự xử lý hồ sơ CỦA CHÍNH MÌNH" ở FILE NÀY (edit/
// upload-signed/request-payment-type-change/start-payment cho contracts; update/submit cho docs/
// submissions; from-source/edit/submit/request-info/confirm-installment/confirm-lump-sum cho
// paymentRequests) lại KHÔNG hề gác — chỉ kiểm quyền theo bản ghi (creator===self, canManage*()...), độc
// lập với moduleAccess. Admin tắt hẳn 1 trong 4 module này cho 1 tài khoản (còn giữ creator/quyền chi
// tiết ở hồ sơ cũ) vẫn tự sửa/gửi lại/tải tài liệu ký/chuyển thanh toán được qua API trực tiếp — vô hiệu
// hoá đúng ý nghĩa "khoá cứng toàn module". 4 middleware DUY NHẤT chặn TRƯỚC TIÊN cho cả khối, mirror
// ĐÚNG khuôn router.use('/carRegs', ...) — dùng chung key với WORKFLOW_MODULE_ACCESS_KEYS
// (routes/workflow.js) để không lệch 2 nguồn cấu hình.
router.use('/contracts', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'contract')) {
    return res.status(403).json({ error: 'Module Hợp Đồng đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/docs', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'doc')) {
    return res.status(403).json({ error: 'Module Tài Liệu đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/submissions', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'submission')) {
    return res.status(403).json({ error: 'Module Văn Bản Trình đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// LỖI ĐÃ VÁ (re-audit lần 5, mức Trung Bình): gác nhầm key "office" (Mua Bán/Sửa Chữa) thay vì
// "payment" (Thanh Toán — module con RIÊNG của Tổng Hợp từ 10/2026) — xem chú thích đầy đủ tại
// MODULE_ACCESS_GATED_COLLECTIONS.payment (lib/recordViewScope.js). hasModuleAccessServer(user,'payment')
// đã tự cascade kiểm luôn cha 'office' (MODULE_ACCESS_PARENTS), nên đổi sang 'payment' vẫn giữ đúng
// hành vi "tắt Tổng Hợp cũng tắt Thanh Toán", chỉ THÊM đúng khả năng tắt RIÊNG Thanh Toán.
router.use('/paymentRequests', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'payment')) {
    return res.status(403).json({ error: 'Module Thanh Toán đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// POST /api/records/contracts/:id/edit — contracts đã chuyển sang bảng dbo.Records (Bước 6g, xem
// lib/recordStore.js), khoá đúng 1 dòng hợp đồng thay vì cả collection.
router.post('/contracts/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // AppData dùng cho 2 việc trong editContract(): dựng lại effectiveSteps/effectiveApprovers khi đổi
    // dept (chỉ hợp đồng gốc mới đổi được) VÀ đối chiếu trường bắt buộc của Biểu Mẫu (formTemplates) —
    // việc thứ 2 áp dụng cho CẢ phụ lục nên KHÔNG còn bỏ qua lượt đọc này khi isAddendum như trước.
    const appData = await getAllAppData();
    const result = await withCodeRegenRetry(
      () => getAllForCollection('contracts'),
      (allContracts) => {
        const hasAddenda = allContracts.some(c => c.isAddendum && c.rootContractId === itemId);
        const thisRecord = allContracts.find(c => c.id === itemId);
        const rootRecord = (thisRecord && thisRecord.isAddendum)
          ? allContracts.find(c => c.id === thisRecord.rootContractId)
          : undefined;
        const rootDept = rootRecord?.dept;
        const rootCustodianDept = rootRecord?.custodianDept;
        return withLockedRecordForCollection('contracts', itemId, async (item) => {
          // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu upload 10/2026, mức Trung bình — "giả mạo quyền sở hữu
          // file"): trước đây route này chỉ xác minh ĐÚNG KHUÔN URL (assertUploadedFileUrl trong
          // editContract()), không xác minh người sửa có thật sự là người vừa tải "Tệp hợp đồng" mới
          // lên hay không.
          // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Cao): chỉ kiểm `fileUrl` — customData ("Trường Bổ
          // Sung" kiểu Tải Tệp, admin cấu hình được cho BẤT KỲ modKey nào qua validateRequiredCustomData(),
          // xem lib/createValidation.js) bị BỎ SÓT, cho phép "mượn" fileUrl người khác đã tải lên gắn vào
          // customData của hồ sơ mình đang sửa nếu module này có cấu hình field Tải Tệp. Mirror ĐÚNG khuôn
          // carRegs/officeReqs/meetings đã vá: giữ nguyên URL customData CŨ trong exemptFileUrls.
          const exemptFileUrls = new Set(item.fileUrl ? [item.fileUrl] : []);
          collectFileUrlsDeep(item.customData, exemptFileUrls);
          const updated = recordActions.editContract(req.body, freshUser, item, hasAddenda, rootDept, appData, rootCustodianDept, allContracts);
          await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.fileUrl, customData: updated.customData }, freshUser, { exemptFileUrls });
          return updated;
        });
      }
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/edit`, err);
  }
});

// POST /api/records/contracts/:id/upload-signed — tải "Tài liệu ký" (xem lib/recordActions.js). Duyệt/
// từ chối hợp đồng gốc VÀ duyệt/từ chối Tài liệu ký giờ đều đi qua route generic
// POST /api/workflow/contracts/:id/approve|reject và POST /api/workflow/contractsSignedFile/:id/
// approve|reject (xem routes/workflow.js + lib/workflowEngine.js) — không còn 2 cặp route
// approve/reject riêng ở đây nữa (trước đây là flat-permission, không có khái niệm bước/phòng ban).
async function withContractAction(req, res, action, mutator) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('contracts', itemId, (item) => mutator(req.body, freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/${action}`, err);
  }
}

// uploadContractSignedFile() cần allPaymentRequests (v15.8, xem lib/recordActions.js) để biết nguồn có
// đề nghị thanh toán nào đang dở dang hay không — không dùng chung withContractAction() ở trên nữa (chữ
// ký mutator khác, cần thêm 1 tham số).
router.post('/contracts/:id/upload-signed', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const [appData, allPaymentRequests] = await Promise.all([getAllAppData(), getAllForCollection('paymentRequests')]);
    const result = await withLockedRecordForCollection('contracts', itemId, async (item) => {
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu upload 10/2026, mức Trung bình — "giả mạo quyền sở hữu file").
      const exemptFileUrls = item.signedFileUrl ? [item.signedFileUrl] : [];
      const updated = recordActions.uploadContractSignedFile(req.body, freshUser, item, allPaymentRequests, appData);
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.signedFileUrl }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/upload-signed`, err);
  }
});

// Đổi Hình Thức Thanh Toán sau khi hợp đồng đã APPROVED — qua phê duyệt lại bởi ĐÚNG nhóm người duyệt
// "Tài liệu ký" (contractManageDeptWorkflows[dept], xem isApproverForContractManageWorkflow() ở
// lib/recordActions.js). appData cần cho resolveContractManageWorkflow() (workflowEngine.js) tra cứu
// approvers theo dept + danh sách paymentRequests để chặn nếu hợp đồng đã có đề nghị thanh toán.
router.post('/contracts/:id/request-payment-type-change', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const [appData, allPaymentRequests] = await Promise.all([getAllAppData(), getAllForCollection('paymentRequests')]);
    const result = await withLockedRecordForCollection('contracts', itemId, (item) =>
      recordActions.requestContractPaymentTypeChange(freshUser, item, req.body, appData, allPaymentRequests));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/request-payment-type-change`, err);
  }
});

router.post('/contracts/:id/approve-payment-type-change', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('contracts', itemId, (item) =>
      recordActions.approveContractPaymentTypeChange(freshUser, item, appData));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/approve-payment-type-change`, err);
  }
});

router.post('/contracts/:id/reject-payment-type-change', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('contracts', itemId, (item) =>
      recordActions.rejectContractPaymentTypeChange(freshUser, item, req.body, appData));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/reject-payment-type-change`, err);
  }
});

// "Mỗi đợt tự đi hết quy trình riêng" (Thanh toán định kỳ/officeReqs/thủ công) — startContractPayment()/
// startOfficePayment() giờ có thể trả về 1 MẢNG bản ghi nháp (mỗi đợt 1 bản ghi riêng, cùng cycleGroupId,
// xem lib/recordActions.js splitPaymentDraftsByInstallment()) thay vì 1 object đơn (chỉ còn ONE_TIME giữ
// nguyên object đơn) — hàm dùng chung dưới đây tạo đủ N bản ghi, "id: Date.now() + i" tránh trùng id khi
// tạo nhiều bản ghi trong CÙNG 1 millisecond.
async function createPaymentRequestsFromDraft(draft) {
  const drafts = Array.isArray(draft) ? draft : [draft];
  const created = [];
  for (let i = 0; i < drafts.length; i++) {
    created.push(await createForCollection('paymentRequests', () => ({ ...drafts[i], id: Date.now() + i })));
  }
  return created;
}

// "Chuyển Sang Thanh Toán" KHÔNG dùng withContractAction() thường — mutatorFn trả về BẢN NHÁP đề nghị
// thanh toán (chưa lưu) thay vì bản ghi hợp đồng, PHẢI insert thêm vào collection paymentRequests
// ngay sau khi khoá hợp đồng nhả ra (cùng khuôn insertMinutesTasks() ở /minutes/:id/assign-tasks bên
// dưới) — 1 request duy nhất vừa cập nhật hợp đồng vừa sinh đề nghị thanh toán, không tách 2 lượt gọi
// API để tránh client tự ý bỏ qua bước tạo đề nghị.
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026): allPaymentRequests trước đây đọc TRƯỚC khi khoá hợp
// đồng/đề xuất nguồn — hasActiveRequestForSource() (lib/recordActions.js) chỉ chặn "đang có 1 chu kỳ
// thanh toán chưa PAID" dựa vào SNAPSHOT đã đọc từ trước, không có khoá nào bọc quanh toàn bộ
// đọc-kiểm tra-ghi (khác hẳn car_plate:/meeting_room:/vpp_dept_budget:/uniform_store: đã có ở nơi
// khác trong CHÍNH file này) — 2 request "Chuyển Sang Thanh Toán" cho CÙNG 1 nguồn gửi gần như đồng
// thời (double-click, hoặc 2 kế toán viên cùng bấm) đều đọc snapshot "chưa có đề nghị nào", đều qua
// được hasActiveRequestForSource()===false, đều tạo 1 đề nghị DRAFT riêng cùng trỏ về 1 nguồn — vi
// phạm bất biến "1 chu kỳ thanh toán/nguồn tại 1 thời điểm", rủi ro thanh toán trùng. Bọc
// withAppLock(`payment_source:<module>:<id>`, ...) quanh TOÀN BỘ đọc allPaymentRequests + khoá dòng
// nguồn + tạo bản ghi (đọc allPaymentRequests LẠI bên trong closure, sau khi đã có khoá) — cùng khuôn
// đã áp dụng cho car_plate:/meeting_room:/vpp_dept_budget:/uniform_store:.
router.post('/contracts/:id/start-payment', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    let result = null;
    const paymentRequests = await withAppLock(`payment_source:CONTRACT:${itemId}`, async () => {
      const allPaymentRequests = await getAllForCollection('paymentRequests');
      let draft = null;
      result = await withLockedRecordForCollection('contracts', itemId, (item) => {
        draft = recordActions.startContractPayment(freshUser, item, undefined, allPaymentRequests, appData);
        return item;
      });
      return createPaymentRequestsFromDraft(draft);
    });
    res.json({ ok: true, item: result, paymentRequest: paymentRequests[0], paymentRequests });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/start-payment`, err);
  }
});

// POST /api/records/officeReqs/:id/upload-signed + /start-payment — tải "Tài liệu ký" + chuyển đề xuất
// Mua Bán/Sửa Chữa/Đầu Tư (module "Tổng Hợp") đã duyệt xong sang "Chờ thanh toán" (xem
// lib/recordActions.js), cùng khuôn với contracts ở trên.
async function withOfficeReqAction(req, res, action, mutator) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('officeReqs', itemId, (item) => mutator(req.body, freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `officeReqs/${req.params.id}/${action}`, err);
  }
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Trung bình): route TẠO MỚI
// (routes/create.js, qua EXTRA_CREATE_MODULE_ACCESS_KEY) và DUYỆT/TỪ CHỐI (routes/workflow.js) của
// officeReqs đã gác Khối 0 đúng từ trước, nhưng các route TỰ PHỤC VỤ bên dưới (upload-signed/
// start-payment/delete/update/submit/cancel) thì KHÔNG — admin tắt module "Tổng Hợp" cho 1 tài khoản
// (còn giữ quyền tạo cũ) vẫn tự sửa/gửi lại/hủy/tải tài liệu ký/chuyển thanh toán hồ sơ của chính mình
// qua API trực tiếp. Mirror ĐÚNG khuôn router.use('/carRegs', ...).
router.use('/officeReqs', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'office')) {
    return res.status(403).json({ error: 'Module Tổng Hợp đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// uploadOfficeSignedFile() cần allPaymentRequests (v15.8, xem lib/recordActions.js) — không dùng chung
// withOfficeReqAction() ở trên nữa (chữ ký mutator khác, cần thêm 1 tham số).
router.post('/officeReqs/:id/upload-signed', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const allPaymentRequests = await getAllForCollection('paymentRequests');
    const result = await withLockedRecordForCollection('officeReqs', itemId, async (item) => {
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu upload 10/2026, mức Trung bình — "giả mạo quyền sở hữu file").
      const exemptFileUrls = item.signedFileUrl ? [item.signedFileUrl] : [];
      const updated = recordActions.uploadOfficeSignedFile(req.body, freshUser, item, allPaymentRequests);
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.signedFileUrl }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `officeReqs/${req.params.id}/upload-signed`, err);
  }
});

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026) — cùng race condition đã vá ở /contracts/:id/start-payment
// phía trên, xem chú thích đầy đủ tại đó.
router.post('/officeReqs/:id/start-payment', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    let result = null;
    const paymentRequests = await withAppLock(`payment_source:OFFICE:${itemId}`, async () => {
      const allPaymentRequests = await getAllForCollection('paymentRequests');
      let draft = null;
      result = await withLockedRecordForCollection('officeReqs', itemId, (item) => {
        draft = recordActions.startOfficePayment(freshUser, item, undefined, allPaymentRequests, appData);
        return item;
      });
      return createPaymentRequestsFromDraft(draft);
    });
    res.json({ ok: true, item: result, paymentRequest: paymentRequests[0], paymentRequests });
  } catch (err) {
    handleError(res, `officeReqs/${req.params.id}/start-payment`, err);
  }
});

// POST /api/records/paymentRequests/from-source — kế toán (paymentManage) tự khởi tạo đề nghị thanh
// toán NGAY TỪ module Thanh Toán, chọn "Loại Đề Nghị" (Hợp Đồng/Mua Sắm/Sửa Chữa/Đầu Tư) + đúng bản ghi
// nguồn còn CHUA_THANH_TOAN, có thể sửa lại đợt thanh toán/tên tham khảo từ nguồn trước khi gửi (xem
// startContractPayment()/startOfficePayment() ở lib/recordActions.js, tham số overrides). Cùng khuôn
// atomic "khoá nguồn -> xác thực + gắn CHO_THANH_TOAN -> insert paymentRequests" như 2 route
// /contracts/:id/start-payment và /officeReqs/:id/start-payment ở trên — chỉ khác gác cổng: ở đây gác
// bằng paymentManage (kế toán không nhất thiết thuộc đơn vị custodian của nguồn), 2 route kia vẫn gác
// bằng canManageContractPayment()/canManageOfficePayment() (đúng đơn vị custodian) như cũ.
router.post('/paymentRequests/from-source', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    if (!recordActions.canManagePaymentRequests(freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền tạo đề nghị thanh toán' });
    }
    const appData = await getAllAppData();
    const sourceModule = String(req.body?.sourceModule || '');
    const sourceId = Number(req.body?.sourceId);
    if (!Number.isFinite(sourceId)) return res.status(400).json({ error: 'sourceId không hợp lệ' });
    // LUÔN tạo NHÁP (xem startContractPayment()/startOfficePayment() ở lib/recordActions.js) — TRƯỚC ĐÂY
    // route này dùng overrides.createAsPending để tạo THẲNG PENDING, giờ BỎ HẲN: kế toán tự tạo đề nghị
    // có nguồn từ module Thanh Toán cũng phải qua "🗂️ Quản Lý Thanh Toán" đính kèm "Hồ Sơ Đề Nghị Thanh
    // Toán" (multi-file) rồi mới "Chuyển Xác Nhận Thanh Toán" được, cùng luật với mọi nguồn khác.
    const overrides = {
      title: req.body?.title,
      installments: req.body?.installments,
      requestFiles: req.body?.requestFiles,
      customData: req.body?.customData,
      skipManageGate: true,
      // "Nhóm Phê Duyệt Cuối" (10/2026) — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song): lựa chọn
      // client gửi từ "➕ Tạo Mới" (module Thanh Toán, chọn Loại Đề Nghị có nguồn) — xem
      // applyExtraApprovalSelectionForPaymentStart() ở lib/recordActions.js.
      approvalLevel: req.body?.approvalLevel,
      selectedExtraApprovalLayerKeys: req.body?.selectedExtraApprovalLayerKeys,
      selectedExtraApprovalLayerMembers: req.body?.selectedExtraApprovalLayerMembers
    };

    if (sourceModule !== 'CONTRACT' && !['MUA_BAN', 'SUA_CHUA'].includes(sourceModule)) {
      return res.status(400).json({ error: 'Loại đề nghị không hợp lệ' });
    }
    // Cùng khoá `payment_source:<CONTRACT|OFFICE>:<id>` với 2 route /contracts/:id/start-payment và
    // /officeReqs/:id/start-payment ở trên (LỖI ĐÃ VÁ, đợt rà soát chuyên sâu 10/2026, xem chú thích đầy
    // đủ tại /contracts/:id/start-payment) — BẮT BUỘC dùng chung tên khoá dù route khác nhau, vì cùng 1
    // nguồn (contract/officeReq) có thể được tạo đề nghị thanh toán từ CẢ 2 đường (route riêng của
    // module đó, hoặc route chung này do kế toán tự khởi tạo) — khoá khác tên sẽ không loại trừ lẫn nhau.
    const lockKey = sourceModule === 'CONTRACT' ? `payment_source:CONTRACT:${sourceId}` : `payment_source:OFFICE:${sourceId}`;
    let result = null;
    const paymentRequests = await withAppLock(lockKey, async () => {
      const allPaymentRequests = await getAllForCollection('paymentRequests');
      let draft = null;
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Cao — "from-source ghi requestFiles/
      // installments[].files client gửi mà không kiểm quyền sở hữu tệp"): route này là đường DUY NHẤT
      // tạo đề nghị thanh toán có nguồn còn hở lớp kiểm sở hữu tệp (POST /api/create/paymentRequests đã
      // qua routes/create.js:192) — 1 tài khoản paymentManage bất kỳ có thể gửi requestFiles/
      // installments[].files trỏ tới tệp nhạy cảm của hồ sơ BẤT KỲ khác, đề nghị vừa tạo sẽ trở thành
      // "hồ sơ sở hữu" tệp đó (findOwningRecord(), lib/fileAuthz.js), bypass luật "kế toán không tự động
      // xem dữ liệu HR nhạy cảm". Quét thẳng toàn bộ `draft` (object ONE_TIME hoặc mảng nhiều bản ghi/đợt
      // PERIODIC — xem splitPaymentDraftsByInstallment()) thay vì liệt kê tay từng field, vì
      // collectFileUrlsDeep() tự đệ quy qua cả mảng lẫn object lồng nhau. Không cần exemptFileUrls: đây
      // luôn là (các) bản ghi MỚI, chưa có tệp cũ nào cần giữ nguyên.
      if (sourceModule === 'CONTRACT') {
        result = await withLockedRecordForCollection('contracts', sourceId, async (item) => {
          draft = recordActions.startContractPayment(freshUser, item, overrides, allPaymentRequests, appData);
          await assertPayloadFileUrlsOwnedByUser(draft, freshUser);
          return item;
        });
      } else {
        result = await withLockedRecordForCollection('officeReqs', sourceId, async (item) => {
          draft = recordActions.startOfficePayment(freshUser, item, overrides, allPaymentRequests, appData);
          await assertPayloadFileUrlsOwnedByUser(draft, freshUser);
          return item;
        });
      }
      return createPaymentRequestsFromDraft(draft);
    });
    res.json({ ok: true, item: result, paymentRequest: paymentRequests[0], paymentRequests });
  } catch (err) {
    handleError(res, 'paymentRequests/from-source', err);
  }
});

// ===================== THANH TOÁN (module "Tổng Hợp" > "Thanh toán") =====================
async function withPaymentAction(req, res, action, mutator) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('paymentRequests', itemId, (item) => mutator(req.body, freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `paymentRequests/${req.params.id}/${action}`, err);
  }
}

router.post('/paymentRequests/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // appData — đối chiếu 'dept' MỚI với danh mục phòng ban/siêu thị thật (xem editPaymentRequest()).
    const appData = await getAllAppData();
    const result = await withPaymentLimitContext(itemId, ctx => withLockedRecordForCollection('paymentRequests', itemId, async (item) => {
      const exemptFileUrls = [
        ...(item.requestFiles || []).map(f => f?.fileUrl).filter(Boolean),
        ...(item.installments || []).flatMap(it => (it.files || []).map(f => f?.fileUrl).filter(Boolean)),
      ];
      const updated = recordActions.editPaymentRequest(req.body, freshUser, item, appData, ctx);
      await assertPayloadFileUrlsOwnedByUser({ requestFiles: updated.requestFiles, installments: updated.installments }, freshUser, { exemptFileUrls });
      return updated;
    }));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `paymentRequests/${req.params.id}/edit`, err); }
});

// "Chuyển Xác Nhận Thanh Toán" (DRAFT -> PENDING) — ĐÚNG thời điểm số tiền từng đợt bị bắt buộc > 0 (xem
// submitPaymentRequest() ở lib/recordActions.js). "Duyệt đề nghị" (PENDING -> APPROVED) KHÔNG còn route
// riêng ở đây nữa — đã chuyển hẳn sang generic POST /api/workflow/paymentRequests/:id/approve (xem
// routes/workflow.js + lib/workflowEngine.js MODULE_CONFIGS.paymentRequests), theo ĐÚNG quy trình duyệt
// theo bước/phòng ban thay cho quyền phẳng canManagePaymentRequests() cũ. Route bespoke cũ
// POST /paymentRequests/:id/approve (+ hàm recordActions.approvePaymentRequest() nó gọi) đã bị GỠ HẲN —
// route generic ở routes/workflow.js đã tự có lớp xác thực lại (mật khẩu/OTP/PIN theo
// perms.approverAuthLevel) cho MỌI module trong MODULE_CONFIGS, bao gồm paymentRequests, nên không mất
// lớp bảo vệ này khi gỡ route cũ.
// appData đọc sẵn ở đây (ngoài khoá bản ghi) — submitPaymentRequest() cần tra paymentDeptWorkflows để
// CHẶN gửi đề nghị vào ngõ cụt khi bước 1 của phòng ban không resolve ra người duyệt nào.
router.post('/paymentRequests/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData().catch(() => null);
    const result = await withPaymentLimitContext(itemId, ctx => withLockedRecordForCollection('paymentRequests', itemId, (item) =>
      recordActions.submitPaymentRequest(freshUser, item, appData, ctx && { ...ctx, overLimitReason: req.body?.overLimitReason })));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `paymentRequests/${req.params.id}/submit`, err); }
});

router.post('/paymentRequests/:id/request-info', async (req, res) => {
  const appData = await getAllAppData().catch(() => null); // tra người duyệt của bước hiện tại
  return withPaymentAction(req, res, 'request-info', (payload, user, item) => recordActions.requestPaymentInfo(payload, user, item, appData));
});

// Đề nghị thanh toán tới APPROVED thì bản ghi nguồn (Hợp đồng/officeReqs) đã bị startContractPayment()/
// tương đương chuyển sang paymentStatus=CHO_THANH_TOAN (xem confirm-installment ở dưới, ghi ngược
// DA_THANH_TOAN khi PAID) — xoá đề nghị ở PENDING/NEED_INFO/APPROVED trước đây để nguồn kẹt vĩnh viễn ở
// CHO_THANH_TOAN (contract.startContractPayment() chỉ cho chuyển từ CHUA_THANH_TOAN), không ai bấm lại
// được nút "Thanh toán" để tạo đề nghị mới. Trả nguồn về CHUA_THANH_TOAN khi xoá để có thể bắt đầu lại.
router.post('/paymentRequests/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    let deletedPr = null;
    await deleteRecordForCollection('paymentRequests', itemId, (item) => {
      recordActions.assertCanDeletePaymentRequest(freshUser, item);
      deletedPr = item;
    }, { username: freshUser.username, name: freshUser.name });
    let sourcePaymentStatus = null;
    if (deletedPr && deletedPr.sourceModule && deletedPr.sourceId != null) {
      // Đề nghị đã bị TÁCH theo lô (cycleGroupId) — chỉ trả nguồn về CHUA_THANH_TOAN khi CẢ lô đã hoàn tất
      // (không còn đợt anh em nào dang dở), tránh mở lại nguồn quá sớm trong khi các đợt khác của CÙNG chu
      // kỳ vẫn đang chờ duyệt/xác nhận (xem isCycleGroupFullyResolved() ở lib/recordActions.js).
      const allPrs = await getAllForCollection('paymentRequests');
      if (recordActions.isCycleGroupFullyResolved(deletedPr, allPrs)) {
        const sourceCollection = deletedPr.sourceModule === 'CONTRACT' ? 'contracts' : 'officeReqs';
        await withLockedRecordForCollection(sourceCollection, deletedPr.sourceId, (item) => {
          // v33.40: các đợt còn lại đã trả đủ giá trị thì nguồn là Đã thanh toán, không mở lại.
          if (item.paymentStatus === 'CHO_THANH_TOAN') {
            item.paymentStatus = isSourceFullyPaid(deletedPr.sourceModule, item, allPrs) ? 'DA_THANH_TOAN' : 'CHUA_THANH_TOAN';
          }
          sourcePaymentStatus = item.paymentStatus;
          return item;
        }).catch(() => {}); // nguồn có thể đã bị xoá — không chặn việc xoá đề nghị thanh toán hợp lệ
      }
    }
    res.json({ ok: true, sourcePaymentStatus });
  } catch (err) {
    handleError(res, `paymentRequests/${req.params.id}/delete`, err);
  }
});

// Xác nhận thanh toán (TỪNG ĐỢT — confirm-installment, hoặc TOÀN BỘ 1 LẦN — confirm-lump-sum, xem
// lib/recordActions.js confirmPaymentInstallment()/confirmPaymentRequestLumpSum()) — đủ hết các đợt (hay
// xác nhận lump-sum) thì tự chuyển PAID VÀ ghi ngược paymentStatus = DA_THANH_TOAN (hoặc CHUA_THANH_TOAN
// nếu nguồn là Hợp đồng "Thanh toán định kỳ") về đúng bản ghi nguồn (Hợp đồng/officeReqs), khớp yêu cầu
// "trả lại Đã thanh toán cho các module nguồn". Khoá TUẦN TỰ 2 collection (paymentRequests trước, bản ghi
// nguồn sau) trong CÙNG 1 request — không tách 2 lượt gọi để tránh trường hợp PAID rồi nhưng quên/lỗi
// bước ghi ngược. 2 route dùng CHUNG đúng 1 khối logic ghi ngược này (chỉ khác mutatorFn) — tách hàm dùng
// chung bên dưới thay vì chép lại y hệt 2 lần.
async function withPaymentConfirmAction(req, res, action, mutatorFn) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    let justCompleted = false;
    const result = await withLockedRecordForCollection('paymentRequests', itemId, (item) => {
      const outcome = mutatorFn(req.body, freshUser, item);
      justCompleted = outcome.justCompleted;
      return outcome.item;
    });
    // Đề nghị đã bị TÁCH theo lô (cycleGroupId) — CHỈ 1 đợt vừa PAID xong, KHÔNG có nghĩa cả chu kỳ đã
    // xong (các đợt anh em khác cùng cycleGroupId có thể còn đang DRAFT/PENDING/APPROVED) — ghi ngược
    // paymentStatus về nguồn CHỈ khi isCycleGroupFullyResolved() xác nhận không còn đợt nào dang dở (đề
    // nghị ONE_TIME/thủ công không có cycleGroupId luôn coi là đã hoàn tất, giữ nguyên hành vi cũ).
    const cycleResolved = justCompleted && (await getAllForCollection('paymentRequests').then(
      list => recordActions.isCycleGroupFullyResolved(result, list)));
    if (cycleResolved && result.sourceModule && result.sourceId != null) {
      const sourceCollection = result.sourceModule === 'CONTRACT' ? 'contracts' : 'officeReqs';
      await withLockedRecordForCollection(sourceCollection, result.sourceId, (item) => {
        // Hợp đồng "Thanh toán định kỳ" (paymentType === 'PERIODIC') — 1 chu kỳ hoàn tất KHÔNG khoá cứng
        // "Đã thanh toán" như "Thanh toán 1 lần" nữa, mà TRẢ VỀ "Chưa thanh toán" để mở lại nút "🧾 Lập
        // Thanh Toán" cho chu kỳ MỚI (khớp yêu cầu nghiệp vụ "năm sau lại thanh toán"). officeReqs KHÔNG
        // có field paymentType (module Mua Bán/Sửa Chữa không có khái niệm định kỳ) -> luôn rơi vào
        // nhánh else như hành vi gốc, hoàn toàn không đổi. Đề nghị lump-sum (ONE_TIME) luôn rơi vào
        // nhánh else (paymentType luôn khác 'PERIODIC') -> luôn DA_THANH_TOAN, khớp đúng "1 lần" khoá cứng.
        item.paymentStatus = (sourceCollection === 'contracts' && item.paymentType === 'PERIODIC')
          ? 'CHUA_THANH_TOAN' : 'DA_THANH_TOAN';
        return item;
      }).catch(() => {}); // nguồn có thể đã bị xoá — không chặn việc đề nghị thanh toán đã PAID hợp lệ
    }
    res.json({ ok: true, item: result, justCompleted });
  } catch (err) {
    handleError(res, `paymentRequests/${req.params.id}/${action}`, err);
  }
}

router.post('/paymentRequests/:id/confirm-installment', (req, res) =>
  withPaymentConfirmAction(req, res, 'confirm-installment', recordActions.confirmPaymentInstallment));

// "💰 Xác nhận thanh toán (toàn bộ)" — CHỈ dùng cho đề nghị nguồn Hợp đồng "Thanh toán 1 lần"
// (pr.sourcePaymentType === 'ONE_TIME', xem confirmPaymentRequestLumpSum() ở lib/recordActions.js — hàm
// đó TỰ chặn 409 nếu gọi nhầm trên đề nghị "Thanh toán định kỳ"/thủ công/nguồn khác, đây KHÔNG phải lớp
// gác cổng DUY NHẤT, chỉ là route mirror đúng khuôn confirm-installment ở trên).
router.post('/paymentRequests/:id/confirm-lump-sum', (req, res) =>
  withPaymentConfirmAction(req, res, 'confirm-lump-sum', recordActions.confirmPaymentRequestLumpSum));

// Lập/sửa biên bản họp KHÔNG còn tự suy ra Công việc ngay khi lưu nữa — Công việc chỉ được tạo khi
// người dùng chủ động bấm "Giao việc" (xem POST /minutes/:id/assign-tasks bên dưới), sau đó biên bản
// bị khoá sửa. insertMinutesTasks() dùng chung cho endpoint đó (PHẢI tính created bên trong mutatorFn
// của dispatch, không phải sau khi dispatch đã trả về, để cờ "đã tạo việc" trên từng dòng chỉ đạo
// (directive.taskCreated) được LƯU LẠI đúng cùng bản ghi — tính sau khi đã lưu thì lần đọc lại từ CSDL
// sẽ không thấy cờ này và có thể tạo trùng việc).
async function insertMinutesTasks(createdTasks) {
  for (const c of createdTasks) await insertTask(c.item);
}

// LỖI ĐÃ VÁ (re-audit lần 5, mức Cao): TOÀN BỘ route /minutes/... bên dưới (lập mới, sửa, giao việc,
// xoá) trước đây KHÔNG gác hasModuleAccessServer() ("Khối 0") — admin tắt hẳn moduleAccess.minutes cho
// 1 tài khoản chỉ ẩn được tab ở giao diện (canAccessMeetingMinutesModule() client đã đúng), gọi thẳng
// API vẫn lập/sửa/xoá biên bản họp được. meetingMinutes KHÔNG đi qua routes/create.js (route tạo mới
// nằm ngay dưới, dùng createForCollection() trực tiếp) nên COLLECTION_TO_MODULE_ACCESS_KEY tự suy diễn
// từ MODULE_ACCESS_GATED_COLLECTIONS.minutes (lib/recordViewScope.js, đã vá cùng đợt) KHÔNG áp dụng
// được ở khâu tạo mới — phải gác tay riêng. Mirror ĐÚNG khuôn router.use('/carRegs', ...) ở trên.
router.use('/minutes', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'minutes')) {
    return res.status(403).json({ error: 'Module Biên Bản Họp đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});

// POST /api/records/minutes — lập biên bản họp mới
router.post('/minutes', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    const { formTemplates } = await getAllAppData();
    // LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính", mức Thấp — phòng thủ chiều sâu): trường "Tải
    // tệp" (customData, Biểu Mẫu > Biên Bản Họp) trước đây CHƯA đối chiếu quyền sở hữu file — mirror
    // ĐÚNG khuôn 14 route khác đã có assertPayloadFileUrlsOwnedByUser() (VD contracts/:id/edit ở trên).
    // Bản ghi mới nên KHÔNG có exemptFileUrls nào (chưa có tệp cũ để giữ nguyên).
    const minutesItem = await createForCollection('meetingMinutes', async (list) => {
      const record = recordActions.createMinutes(req.body, freshUser, list, formTemplates);
      await assertPayloadFileUrlsOwnedByUser({ customData: record.customData }, freshUser);
      return record;
    });
    res.json({ ok: true, item: minutesItem });
  } catch (err) {
    handleError(res, 'minutes (tạo mới)', err);
  }
});

// POST /api/records/minutes/:id/edit
router.post('/minutes/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // editMinutes() trả kèm "directiveIdMigrations" (không thuộc bản ghi biên bản) khi 1 dòng chỉ đạo
    // cũ (biên bản tạo trước tính năng id ổn định) lần đầu được bù id trong khi ĐÃ có Công Việc tham
    // chiếu theo vị trí — tách field này ra trước khi coi phần còn lại là bản ghi cần lưu, rồi đồng bộ
    // lại Task NGAY SAU khi lưu biên bản thành công (2 bảng khác nhau nên không chung 1 giao dịch được).
    let directiveIdMigrations = [];
    const result = await withLockedRecordForCollection('meetingMinutes', itemId, async (item) => {
      // LỖI ĐÃ VÁ (rà soát chuyên sâu 2, mức Thấp — phòng thủ chiều sâu): xem chú thích ở POST /minutes
      // ngay trên — exemptFileUrls = tệp ĐÃ có sẵn trên customData TRƯỚC khi sửa (giữ nguyên không đổi
      // thì không cần soát lại quyền sở hữu).
      const exemptFileUrls = new Set();
      collectFileUrlsDeep(item.customData, exemptFileUrls);
      const { directiveIdMigrations: migrations, ...updated } = recordActions.editMinutes(req.body, freshUser, item);
      directiveIdMigrations = migrations;
      await assertPayloadFileUrlsOwnedByUser({ customData: updated.customData }, freshUser, { exemptFileUrls });
      return updated;
    });
    if (directiveIdMigrations.length) {
      await migrateDirectiveTaskLinks(result.code, directiveIdMigrations);
    }
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `minutes/${req.params.id}/edit`, err);
  }
});

// POST /api/records/minutes/:id/assign-tasks — "Giao việc" thủ công (nút ở danh sách biên bản họp):
// tạo Công việc hàng loạt cho mọi chỉ đạo đã gán người thực hiện, rồi khoá biên bản (tasksAssigned).
router.post('/minutes/:id/assign-tasks', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    // users: cần cho assignMinutesTasks() xác minh username khai ở "Thành phần tham dự" là tài khoản
    // hệ thống đang hoạt động TRƯỚC khi biến người đó thành người nhận việc (xem
    // resolveDirectiveAttendeeServer() ở lib/recordActions.js) — cùng khuôn danh sách user mà
    // routes/workflow.js truyền vào applyWorkflowAction() để tra lái xe khi duyệt phiếu xe.
    const { freshUser, users } = await getFreshUser(req);
    let createdTasks = [];
    const result = await withLockedRecordForCollection('meetingMinutes', itemId, (item) => {
      createdTasks = recordActions.assignMinutesTasks(freshUser, item, users);
      return item;
    });
    await insertMinutesTasks(createdTasks);
    res.json({ ok: true, item: result, createdTasks });
  } catch (err) {
    handleError(res, `minutes/${req.params.id}/assign-tasks`, err);
  }
});

// POST /api/records/minutes/:id/delete
router.post('/minutes/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    await deleteRecordForCollection('meetingMinutes', itemId, (item) => recordActions.assertCanDeleteMinutes(freshUser, item), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `minutes/${req.params.id}/delete`, err);
  }
});

// Bước 6j — Truyền thông nội bộ: tương tác (đánh dấu đã đọc/thích/bình luận/đăng ký đào tạo) mở cho
// MỌI người dùng đã đăng nhập (khớp canCreateInternalPost() ở index.html — chỉ ĐĂNG bài mới cần quyền
// riêng theo type, xem/tương tác với bài đã đăng thì không) — cùng khuôn "khoá đúng 1 bài, gọi hàm xác
// minh + mutate ở lib/recordActions.js" như withTaskAction() bên dưới.
// assertCanViewInternalPost: CÙNG hàm canViewInternalPost() mà GET /api/data dùng để lọc danh sách bài
// (filterInternalPostsForUser) — mọi action ở dưới đều nạp bài THEO ID rồi trả NGUYÊN VĂN bài đó về
// client, nên nếu không kiểm tra quyền XEM trước khi mutate thì bất kỳ ai đã đăng nhập chỉ cần đoán id
// và gọi mark-read/like/comment/register-training là đọc trọn nội dung bài đang PENDING/REJECTED/
// NEED_INFO/HIDDEN (hoặc bài NEWS chưa tới publishAt) — vô hiệu hoá toàn bộ hàng rào ở phía GET.
// sanitizeInternalPostCommentsForUser() KHÔNG che được việc này (nó chỉ lọc metadata cờ bình luận).
function assertCanViewInternalPost(user, post) {
  if (!canViewInternalPost(user, post)) throw new HttpError(403, 'Bạn không có quyền xem bài viết này');
}
// LỖI ĐÃ VÁ (rà soát chuyên sâu lần 2 trước go-live, 11/2026, mức Trung Bình): internalPosts có mặt
// đúng ở MODULE_ACCESS_GATED_COLLECTIONS (GET /api/data đã zero-out đúng khi moduleAccess.internal=false)
// nhưng KHÔNG route tự phục vụ nào dưới đây (đọc/ghi trực tiếp bằng id, không qua GET đã zero-out) từng
// kiểm Khối 0 — admin tắt hẳn module Truyền Thông Nội Bộ cho 1 tài khoản vẫn tương tác (thích/đánh dấu
// đã đọc/bình luận/đăng ký đào tạo/duyệt...) với bài bất kỳ qua API trực tiếp. Gác NGAY ở router.use
// (TRƯỚC khi chạm DB, mirror đúng khuôn router.use('/carRegs'|'/vppRegistrations'|hrAttendance cluster,
// ...) ở trên) thay vì nhúng vào assertCanViewInternalPost() — hàm đó cần đọc ĐÚNG bản ghi để xét quyền
// xem theo nội dung bài (dept/trạng thái), không thể gác Khối 0 (chỉ phụ thuộc moduleAccess, không phụ
// thuộc bản ghi nào) sớm hơn nếu nhúng chung.
router.use('/internalPosts', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'internal')) {
    return res.status(403).json({ error: 'Module Truyền Thông Nội Bộ đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});

async function withInternalPostAction(req, res, action, mutator) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('internalPosts', itemId, (item) => {
      assertCanViewInternalPost(freshUser, item);
      return mutator(req.body, freshUser, item);
    });
    // Bản ghi vừa mutate được trả NGUYÊN VĂN về client (client tự thay vào DB.internalPosts, không tải
    // lại GET /api/data) — trước đây bỏ qua hoàn toàn bước lọc kiểm duyệt bình luận mà GET /api/data đã
    // làm rất kỹ: các action ở đây MỞ CHO MỌI NGƯỜI đã đăng nhập (mark-read/like/comment-like/đăng ký
    // đào tạo), nên bất kỳ ai chỉ cần bấm "Thích" 1 bài đang có bình luận bị gắn cờ/đang chờ kiểm duyệt
    // là đọc được nguyên nội dung bình luận đó cùng toàn bộ metadata cờ (flagged/flagCategories/
    // flagTerms/flagDismissedBy) — đúng loại dữ liệu chỉ người kiểm duyệt được thấy. Lọc lại bằng CHÍNH
    // hàm GET /api/data dùng, không tự đoán lại luật (người có quyền duyệt vẫn nhận đủ như trước).
    res.json({ ok: true, item: sanitizeInternalPostCommentsForUser(result, freshUser) });
  } catch (err) {
    handleError(res, `internalPosts/${req.params.id}/${action}`, err);
  }
}

// POST /api/records/internalPosts/:id/mark-read
router.post('/internalPosts/:id/mark-read', (req, res) =>
  withInternalPostAction(req, res, 'mark-read', (payload, user, item) => recordActions.markInternalPostRead(user, item)));

// POST /api/records/internalPosts/:id/like
router.post('/internalPosts/:id/like', (req, res) =>
  withInternalPostAction(req, res, 'like', (payload, user, item) => recordActions.toggleInternalPostLike(user, item)));

// POST /api/records/internalPosts/:id/comment — đọc sẵn danh sách từ khoá nhạy cảm (DB.sensitiveKeywords)
// TRƯỚC khi khoá+ghi, truyền vào addInternalPostComment() để tự gắn cờ nếu khớp (xem
// lib/recordActions.js scanCommentForSensitiveContent()) — không dùng withInternalPostAction() chung
// vì cần đọc thêm AppData, khác các action còn lại chỉ cần đúng post đang khoá.
router.post('/internalPosts/:id/comment', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const sensitiveKeywords = (await getAppDataValue('sensitiveKeywords')) || [];
    const result = await withLockedRecordForCollection('internalPosts', itemId, (item) => {
      // Cùng lý do như assertCanViewInternalPost() ở withInternalPostAction() — route này tự khoá bản
      // ghi nên phải tự chặn người không có quyền xem bài (bình luận vào bài đang chờ duyệt = đọc bài).
      assertCanViewInternalPost(freshUser, item);
      return recordActions.addInternalPostComment(req.body, freshUser, item, sensitiveKeywords);
    });
    // Cùng lý do như withInternalPostAction() ở trên — route này không dùng helper chung nên phải lọc
    // riêng tại đây. Bình luận CỦA CHÍNH người vừa gửi vẫn được giữ lại kể cả khi bị đưa vào hàng chờ
    // kiểm duyệt (xem sanitizeInternalPostCommentsForUser), nên client vẫn hiển thị đúng bình luận họ
    // vừa viết + trạng thái "chờ kiểm duyệt" của nó.
    res.json({ ok: true, item: sanitizeInternalPostCommentsForUser(result, freshUser) });
  } catch (err) {
    handleError(res, `internalPosts/${req.params.id}/comment`, err);
  }
});

// POST /api/records/internalPosts/:id/comment/:commentId/dismiss-flag — người kiểm duyệt xem xét thấy
// bình luận không có vấn đề gì, chỉ gỡ cờ (không xoá). POST .../delete-comment — xoá hẳn bình luận vi
// phạm. Cả 2 chỉ dành cho canApproveInternalPost (kiểm tra ở lib/recordActions.js).
router.post('/internalPosts/:id/comment/:commentId/dismiss-flag', (req, res) =>
  withInternalPostAction(req, res, 'comment-dismiss-flag', (payload, user, item) =>
    recordActions.dismissInternalCommentFlag(user, item, Number(req.params.commentId))));

router.post('/internalPosts/:id/comment/:commentId/delete-comment', (req, res) =>
  withInternalPostAction(req, res, 'comment-delete', (payload, user, item) =>
    recordActions.deleteInternalPostComment(user, item, Number(req.params.commentId))));

// POST /api/records/internalPosts/:id/comment/:commentId/edit — tác giả tự sửa nội dung bình luận của
// CHÍNH MÌNH (recordActions.editInternalPostComment() tự kiểm tra comment.username === user.username).
// Cần đọc thêm sensitiveKeywords để quét lại nội dung mới — cùng lý do route .../comment không dùng
// withInternalPostAction() chung ở trên.
router.post('/internalPosts/:id/comment/:commentId/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const sensitiveKeywords = (await getAppDataValue('sensitiveKeywords')) || [];
    const result = await withLockedRecordForCollection('internalPosts', itemId, (item) => {
      assertCanViewInternalPost(freshUser, item);
      return recordActions.editInternalPostComment(req.body, freshUser, item, Number(req.params.commentId), sensitiveKeywords);
    });
    res.json({ ok: true, item: sanitizeInternalPostCommentsForUser(result, freshUser) });
  } catch (err) {
    handleError(res, `internalPosts/${req.params.id}/comment/${req.params.commentId}/edit`, err);
  }
});

// POST /api/records/internalPosts/:id/comment/:commentId/like — reaction cấp bình luận (Đợt 1 Nhịp
// Sống HCRC, dùng để xếp hạng "3-5 bình luận nổi bật" ở client), mở cho mọi người đã đăng nhập như
// like cấp bài viết ở trên.
router.post('/internalPosts/:id/comment/:commentId/like', (req, res) =>
  withInternalPostAction(req, res, 'comment-like', (payload, user, item) =>
    recordActions.toggleInternalPostCommentLike(user, item, Number(req.params.commentId))));

// POST /api/records/internalPosts/:id/register-training
router.post('/internalPosts/:id/register-training', (req, res) =>
  withInternalPostAction(req, res, 'register-training', (payload, user, item) => recordActions.registerInternalPostTraining(user, item)));

// POST /api/records/internalPosts/:id/unregister-training
router.post('/internalPosts/:id/unregister-training', (req, res) =>
  withInternalPostAction(req, res, 'unregister-training', (payload, user, item) => recordActions.unregisterInternalPostTraining(user, item)));

// POST /api/records/internalPosts/:id/approve|reject — duyệt/từ chối bài "Góc chia sẻ" (status PENDING
// gán sẵn khi tạo, xem lib/createValidation.js). Khác 5 hành động ở trên (mở cho mọi người), 2 hành
// động này cần quyền internalPostApprove/admin — kiểm tra ở lib/recordActions.js.
router.post('/internalPosts/:id/approve', (req, res) =>
  withInternalPostAction(req, res, 'approve', (payload, user, item) => recordActions.approveInternalPost(user, item)));

router.post('/internalPosts/:id/reject', (req, res) =>
  withInternalPostAction(req, res, 'reject', recordActions.rejectInternalPost));

// POST /api/records/internalPosts/:id/request-info — "Yêu cầu bổ sung" cho Góc Chia Sẻ (PENDING ->
// NEED_INFO), cùng khuôn Thanh Toán (requestPaymentInfo). Chỉ canApproveInternalPost (kiểm tra ở
// lib/recordActions.js).
router.post('/internalPosts/:id/request-info', (req, res) =>
  withInternalPostAction(req, res, 'request-info', recordActions.requestInternalPostInfo));

// POST /api/records/internalPosts/:id/hide|unhide — Admin chủ động ẩn/hiện lại bài đã đăng (APPROVED
// <-> HIDDEN, khác PENDING/REJECTED vốn là kết quả duyệt nội dung).
router.post('/internalPosts/:id/hide', (req, res) =>
  withInternalPostAction(req, res, 'hide', (payload, user, item) => recordActions.hideInternalPost(user, item)));

router.post('/internalPosts/:id/unhide', (req, res) =>
  withInternalPostAction(req, res, 'unhide', (payload, user, item) => recordActions.unhideInternalPost(user, item)));

// POST /api/records/internalPosts/:id/unpin — Gỡ Ghim (phát hiện #11, rà soát chuyên sâu vòng 2, 9/2026):
// trước đây chỉ có đường ghim lúc TẠO (pinDurationDays), không có đường gỡ ghim mà không phải Ẩn hẳn cả
// bài. Cùng quyền internalPostApprove/admin, kiểm tra lại ở lib/recordActions.js.
router.post('/internalPosts/:id/unpin', (req, res) =>
  withInternalPostAction(req, res, 'unpin', (payload, user, item) => recordActions.unpinInternalPost(user, item)));

// POST /api/records/internalPosts/:id/edit — sửa bài Nháp/bài "Yêu cầu bổ sung" (NEED_INFO) rồi tự gửi
// lại theo đúng luật gán status lúc tạo (chỉ tác giả/admin, kiểm tra ở lib/recordActions.js).
// appData: đối chiếu lại postCategory theo danh mục + customData bắt buộc, cùng khuôn /docs/:id/update —
// PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 3 (xem chú thích editInternalPost() ở lib/recordActions.js).
router.post('/internalPosts/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('internalPosts', itemId, async (item) => {
      assertCanViewInternalPost(freshUser, item);
      // PHÁT HIỆN NGHIÊM TRỌNG (đợt audit chuyên sâu 12 cụm, 9/2026): route này là route SỬA DUY NHẤT còn
      // thiếu assertPayloadFileUrlsOwnedByUser() (khác 13 route sửa khác đã vá cùng lớp — xem
      // lib/uploadedFiles.js). Bài Nháp "Góc Chia Sẻ" mở cho MỌI tài khoản sửa attachment.fileUrl trỏ tới
      // file THẬT của người khác (HĐLĐ, Quyết định lương, chứng từ thanh toán, CV ứng viên...) rồi tự đọc
      // được trọn vẹn — internalPosts là checker thứ 6 trong findOwningRecord() (lib/fileAuthz.js), thắng
      // trước nhiều checker khác đứng sau. exemptFileUrls giữ nguyên tệp ĐANG CÓ trước khi sửa.
      const exemptFileUrls = item.attachment?.fileUrl ? [item.attachment.fileUrl] : [];
      const updated = recordActions.editInternalPost(req.body, freshUser, item, appData);
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.attachment?.fileUrl }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: sanitizeInternalPostCommentsForUser(result, freshUser) });
  } catch (err) {
    handleError(res, `internalPosts/${req.params.id}/edit`, err);
  }
});

// POST /api/records/internalPosts/:id/delete (BỔ SUNG — phát hiện #12, rà soát chuyên sâu vòng 2,
// 9/2026): trước đây internalPosts hoàn toàn KHÔNG có route xoá nào — hideInternalPost() chỉ nhận
// status==='APPROVED' nên bài NHÁP/ĐÃ TỪ CHỐI/spam (PENDING/REJECTED/NEED_INFO/DRAFT) không có cách nào
// dọn khỏi hệ thống ngoài để mãi. Cùng khuôn "xóa = quyền tối cao, chỉ Admin" của mọi collection khác
// (deleteAdminOnly() — vào Thùng Rác, khôi phục được), không giới hạn theo status (Admin được xoá bất kỳ
// bài nào, kể cả APPROVED, nếu cần — cùng quyền admin đã có ở hideInternalPost()/canApproveInternalPost()).
//
// MỞ RỘNG CÓ CHỦ Ý (11/2026, theo yêu cầu người dùng "thêm quyền sửa xóa bài đăng Nhịp Sống HCRC cho
// người quản lý"): quyền MỚI internalNewsManage (xem checkbox pInternalNewsManage, systemSection.html)
// cho xoá bài type NEWS bất kỳ trạng thái mà KHÔNG cần thêm admin — CHỈ áp dụng cho NEWS (Nhịp Sống
// HCRC), KHÔNG áp dụng cho SHARE (Góc Chia Sẻ, đã có cơ chế quyền riêng qua internalPostApprove) hay
// TRAINING (đã tách riêng ở mục Đào Tạo, trainingManage) — người không có internalNewsManage hoặc bài
// không phải NEWS vẫn rơi về đúng assertAdminForDelete() như cũ.
router.post('/internalPosts/:id/delete', (req, res) => deleteWithGuard(req, res, 'internalPosts', (freshUser, item) => {
  if (item?.type === 'NEWS' && freshUser.perms?.internalNewsManage) return;
  assertAdminForDelete(freshUser);
}));

// Bước 3 — Công việc có nhiều action cùng khuôn "tìm việc trong collection, khoá, gọi hàm xác minh +
// mutate ở lib/recordActions.js, trả về bản ghi mới" — gom vào 1 helper dùng chung thay vì lặp lại
// nguyên khối try/withLockedAppDataValue cho từng action (assign/edit/accept/status/gia hạn/huỷ việc...).
// Module Công Việc bị khoá thì mọi thao tác /tasks đều chặn (v33.45), giống các module khác.
router.use('/tasks', (req, res, next) => (hasModuleAccessServer(req.freshUser, 'task') ? next() : res.status(403).json({ error: 'Module Công Việc đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' })));
async function withTaskAction(req, res, action, mutator) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedTaskById(itemId, (task) => mutator(req.body, freshUser, task, users));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `tasks/${req.params.id}/${action}`, err);
  }
}

// POST /api/records/tasks — giao việc thủ công qua modal (khác việc tự động sinh từ chỉ đạo biên bản
// ở trên, không dùng chung route vì gate quyền khác nhau — xem lib/recordActions.js createTask()).
router.post('/tasks', async (req, res) => {
  try {
    const { freshUser, users } = await getFreshUser(req);
    // Khối 0: "tasks" không đi qua routes/create.js (không có CREATE_MODULE_CONFIGS entry, xem chú thích
    // ở đó) nên phải tự chặn ở đây — cùng lỗi PQ-01 phát hiện đợt test chuyên sâu 9/2026 (tắt
    // moduleAccess.task cho 1 user trước đây không cản được họ vẫn tạo Công Việc mới).
    if (!hasModuleAccessServer(freshUser, 'task')) {
      return res.status(403).json({ error: 'Bạn không có quyền truy cập module này' });
    }
    const formTemplates = await getAppDataValue('formTemplates');
    const result = recordActions.createTask(req.body, freshUser, users, formTemplates);
    // LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính", mức Thấp — phòng thủ chiều sâu): trường "Tải
    // tệp" (customData, Biểu Mẫu > Công Việc) trước đây CHƯA đối chiếu quyền sở hữu file — mirror ĐÚNG
    // khuôn 14 route khác đã có assertPayloadFileUrlsOwnedByUser(). Bản ghi mới nên KHÔNG có
    // exemptFileUrls nào.
    await assertPayloadFileUrlsOwnedByUser({ customData: result.customData }, freshUser);
    await insertTask(result);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, 'tasks (tạo mới)', err);
  }
});

// POST /api/records/tasks/:id/assign — payload.assignedTo có thể là mảng nhiều username (Văn bản
// trình chỉ đạo giao cho nhiều người thực hiện cùng lúc). Không dùng withTaskAction() vì assignTask()
// giờ trả về { item, extraTasks } thay vì thẳng bản ghi — người đầu tiên gán vào task hiện có (trong
// khoá), những người còn lại là bản sao (extraTasks) được insertTask() SAU KHI khoá bản ghi gốc đã nhả
// (cùng khuôn draft-phụ đã dùng cho paymentRequests ở /contracts/:id/start-payment).
router.post('/tasks/:id/assign', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    let extraTasks = [];
    const result = await withLockedTaskById(itemId, (task) => {
      const outcome = recordActions.assignTask(req.body, freshUser, task, users);
      extraTasks = outcome.extraTasks || [];
      return outcome.item;
    });
    const createdExtra = [];
    for (const t of extraTasks) createdExtra.push(await insertTask(t));
    res.json({ ok: true, item: result, extraItems: createdExtra });
  } catch (err) {
    handleError(res, `tasks/${req.params.id}/assign`, err);
  }
});

// POST /api/records/tasks/:id/edit — KHÔNG dùng withTaskAction() chung ở trên nữa (LỖI ĐÃ VÁ, rà soát
// chuyên sâu 2, cụm "Hành Chính", mức Thấp — phòng thủ chiều sâu): cần thêm bước
// assertPayloadFileUrlsOwnedByUser() cho trường "Tải tệp" (customData, Biểu Mẫu > Công Việc), mirror
// ĐÚNG khuôn POST /minutes/:id/edit ở trên — exemptFileUrls = tệp ĐÃ có sẵn TRƯỚC khi sửa.
router.post('/tasks/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedTaskById(itemId, async (task) => {
      const exemptFileUrls = new Set();
      collectFileUrlsDeep(task.customData, exemptFileUrls);
      const updated = recordActions.editTask(req.body, freshUser, task, users);
      await assertPayloadFileUrlsOwnedByUser({ customData: updated.customData }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `tasks/${req.params.id}/edit`, err);
  }
});

// POST /api/records/tasks/:id/accept — gộp acceptTask + acceptTaskOnBehalf (payload.onBehalf)
router.post('/tasks/:id/accept', (req, res) => withTaskAction(req, res, 'accept', recordActions.acceptTask));

// POST /api/records/tasks/:id/confirm-collaborator — gộp bản thân + xác nhận thay (payload.externalName)
router.post('/tasks/:id/confirm-collaborator', (req, res) => withTaskAction(req, res, 'confirm-collaborator', recordActions.confirmCollaboratorParticipation));

// POST /api/records/tasks/:id/status — "Cập nhật tiến độ" (payload: {newStatus, note})
router.post('/tasks/:id/status', (req, res) => withTaskAction(req, res, 'status', recordActions.updateTaskStatusAction));

// POST /api/records/tasks/:id/request-extension
// Người giao trả lại việc đã báo xong (trong 7 ngày) và đổi người giao việc (v33.45).
router.post('/tasks/:id/return', (req, res) => withTaskAction(req, res, 'return', recordActions.returnTask));
router.post('/tasks/:id/change-assigner', (req, res) => withTaskAction(req, res, 'change-assigner', recordActions.changeTaskAssigner));
router.post('/tasks/:id/request-extension', (req, res) => withTaskAction(req, res, 'request-extension', recordActions.requestExtension));

// POST /api/records/tasks/:id/approve-extension | reject-extension — dùng chung 1 engine duyệt/từ chối
router.post('/tasks/:id/approve-extension', (req, res) =>
  withTaskAction(req, res, 'approve-extension', (payload, user, task) => recordActions.resolvePendingTaskAction('extension', 'approve', user, task)));
router.post('/tasks/:id/reject-extension', (req, res) =>
  withTaskAction(req, res, 'reject-extension', (payload, user, task) => recordActions.resolvePendingTaskAction('extension', 'reject', user, task, payload)));

// POST /api/records/tasks/:id/cancel — huỷ ngay (người giao việc/admin) hoặc gửi yêu cầu (người nhận/phối hợp)
router.post('/tasks/:id/cancel', (req, res) => withTaskAction(req, res, 'cancel', recordActions.cancelOrRequestCancelTask));

// POST /api/records/tasks/:id/approve-cancellation | reject-cancellation — cùng engine duyệt/từ chối trên
router.post('/tasks/:id/approve-cancellation', (req, res) =>
  withTaskAction(req, res, 'approve-cancellation', (payload, user, task) => recordActions.resolvePendingTaskAction('cancellation', 'approve', user, task)));
router.post('/tasks/:id/reject-cancellation', (req, res) =>
  withTaskAction(req, res, 'reject-cancellation', (payload, user, task) => recordActions.resolvePendingTaskAction('cancellation', 'reject', user, task, payload)));

// POST /api/records/tasks/:id/add-subtask | toggle-subtask | delete-subtask — công việc nhỏ tự chia
// trong "Cập Nhật Tiến Độ" (chỉ chính người nhận việc/admin, xem lib/recordActions.js canManageSubtasks()).
router.post('/tasks/:id/add-subtask', (req, res) => withTaskAction(req, res, 'add-subtask', recordActions.addSubtask));
router.post('/tasks/:id/toggle-subtask', (req, res) => withTaskAction(req, res, 'toggle-subtask', recordActions.toggleSubtask));
router.post('/tasks/:id/delete-subtask', (req, res) => withTaskAction(req, res, 'delete-subtask', recordActions.deleteSubtask));
router.post('/tasks/:id/edit-subtask', (req, res) => withTaskAction(req, res, 'edit-subtask', recordActions.editSubtask));

// Xoá công việc giao từ biên bản họp (v33.45): dòng chỉ đạo nguồn được giao lại, trừ khi còn việc khác của cùng dòng đó.
async function reopenDirectiveOfDeletedTask(task) {
  if (task?.sourceType !== 'MEETING_MINUTES' || !task.sourceCode) return;
  try {
    if (await findTaskBySource('MEETING_MINUTES', task.sourceCode, task.sourceDirectiveId)) return;
    const minutes = (await getAllForCollection('meetingMinutes')).find(m => m.code === task.sourceCode); if (!minutes) return;
    await withLockedRecordForCollection('meetingMinutes', minutes.id, (m) => {
      const d = (m.directives || []).find((x, i) => (x.id != null ? x.id : i) === task.sourceDirectiveId);
      if (d) d.taskCreated = false;
      return m;
    });
  } catch (err) { console.error(`⛔ Xoá công việc ${task.id}: không gỡ được dấu đã giao ở biên bản ${task.sourceCode} —`, err.message); }
}

// POST /api/records/tasks/:id/delete
router.post('/tasks/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const removed = await deleteTaskById(itemId, () => recordActions.assertCanDeleteTask(freshUser));
    await reopenDirectiveOfDeletedTask(removed);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `tasks/${req.params.id}/delete`, err);
  }
});

// ===================== XÓA "QUYỀN TỐI CAO" (chỉ Admin) =====================
// Tài liệu/Văn bản trình/Hợp đồng/Mua Bán-Sửa Chữa-Đầu Tư/Đăng Ký Xe trước đây KHÔNG có chức năng xóa
// nào cả (không nút, không route) — giờ thêm, nhưng CHỈ Admin mới xóa được (đúng yêu cầu nghiệp vụ:
// người dùng thường bị khóa xóa hoàn toàn ở các module này, quyền xóa dồn hết về 1 "quyền tối cao").
// Dùng chung deleteRecordForCollection() (5 collection này đều đã ở dbo.Records, xem lib/recordStore.js).
function assertAdminForDelete(user) {
  if (!user.perms?.admin) throw new HttpError(403, 'Chỉ Quản Trị Viên mới có quyền xóa dữ liệu ở module này');
}
// LỖI ĐÃ VÁ (re-audit lần 5, mức Cao): Xoá quy trình Onboarding/Offboarding (hrProcesses) trước đây
// CHỈ gác đúng assertAdminForDelete() ở trên — như MỌI collection khác dùng hàm này — nhưng xoá ở ĐÂY
// không đơn thuần là xoá dữ liệu: cascadeCleanupLaborContractOnOnboardingClosed() ngay dưới tự TERMINATE
// Hợp Đồng Lao Động ACTIVE liên kết (hành động nhân sự THẬT, không thể hoàn tác qua UI thường), và
// cleanupDraftProfileOnOnboardingClosed()/cleanupItTicketsOnHrProcessClosed() cũng cascade sang dữ liệu
// nhạy cảm khác. canActOnHrTask()/canCreateHrProcess()/canManageHrProcess() (lib/recordActions.js) đã
// CỐ Ý bỏ hẳn admin bypass cho MỌI hành động khác trên module này từ đợt "mở rộng Nhân Sự" (11/2026,
// comment "KHÔNG còn admin bypass") — chỉ riêng route XOÁ này bị bỏ sót, vẫn cho 1 admin hệ thống chung
// (VD IT/Sys admin không có bất kỳ quyền Nhân Sự nào) tự ý xoá + kéo theo chấm dứt hợp đồng lao động
// của người khác. Gác THÊM đúng quyền Nhân Sự phù hợp (hrProcessManage/hrOnboardingManage/
// hrOffboardingManage theo processType, mirror canManageHrProcess()).
//
// ĐỔI (11/2026, theo yêu cầu người dùng "tách Onboarding/Offboarding thành 2 nhóm quyền riêng, người có
// quyền được toàn quyền sửa xóa quy trình/hồ sơ của ĐÚNG loại mình quản lý"): bỏ HẲN yêu cầu
// assertAdminForDelete() — có ĐỦ quyền Nhân Sự phù hợp (đúng hrOnboardingManage/hrOffboardingManage/
// hrOnboardingProcessManage/hrOffboardingProcessManage theo processType) là XOÁ ĐƯỢC NGAY, không cần
// thêm admin hệ thống (trước đây dù được cấp hrOnboardingManage/hrOffboardingManage riêng, bộ phận Tuyển
// Dụng/Nhân Sự vẫn không tự xoá được hồ sơ của chính mảng mình phụ trách nếu không có thêm quyền Admin
// chung — mâu thuẫn với chủ đích tách quyền). QUAN TRỌNG: KHÔNG rơi về assertAdminForDelete() như 1 lối
// thoát dự phòng khi thiếu quyền Nhân Sự — nếu làm vậy sẽ MỞ LẠI đúng lỗ hổng gốc (re-audit lần 5) mà
// bản vá này từng chặn: 1 admin hệ thống chung (VD IT/Sys admin, KHÔNG có bất kỳ quyền Nhân Sự nào) phải
// tiếp tục bị chặn tuyệt đối, không có đường vòng nào khác. LƯU Ý: đây là quyết định CÓ CHỦ Ý CHỈ áp
// dụng cho riêng hrProcesses theo đúng yêu cầu người dùng — KHÔNG áp dụng chung "xóa = quyền tối cao"
// cho các collection khác trong file này (vẫn giữ nguyên admin-only như trước, xem assertAdminForDelete()
// ở trên).
// ĐỔI TIẾP (11/2026, lượt phản hồi 2): hrProcessManage (gộp cả 2 loại) đã XOÁ HẲN — thay bằng
// hrOnboardingProcessManage/hrOffboardingProcessManage TÁCH RIÊNG theo processType, mirror ĐÚNG
// canManageHrProcess()/canActOnHrTask() (lib/recordActions.js).
// LỖI ĐÃ VÁ (rà soát admin-bypass toàn hệ thống, 11/2026): route XOÁ bị bỏ sót khi canActOnHrTask()/
// canManageHrProcess() (lib/recordActions.js) đã chặn TUYỆT ĐỐI tự xử lý quy trình OFFBOARDING của
// CHÍNH MÌNH từ re-audit lần 8 — đây là route DUY NHẤT còn thiếu check đó, cho phép người có
// hrOffboardingManage/hrOffboardingProcessManage tự xoá quy trình nghỉ việc của chính mình (hồ sơ vào
// Thùng Rác, các hiệu ứng hoàn tất như khoá tài khoản/đồng bộ công-phép/chấm dứt HĐLĐ không chạy).
function assertHrProcessDeletePermission(user, item) {
  if (item?.processType === 'OFFBOARDING' && item.employeeUsername && item.employeeUsername === user.username) {
    throw new HttpError(403, 'Bạn không thể tự xoá quy trình nghỉ việc của chính mình');
  }
  const hasHrAuthority = !!(
    (item?.processType === 'ONBOARDING' ? user.perms?.hrOnboardingProcessManage : user.perms?.hrOffboardingProcessManage) ||
    (item?.processType === 'ONBOARDING' ? user.perms?.hrOnboardingManage : user.perms?.hrOffboardingManage)
  );
  if (!hasHrAuthority) {
    throw new HttpError(403, 'Cần có quyền Nhân Sự phù hợp (hrOnboardingManage/hrOffboardingManage/hrOnboardingProcessManage/hrOffboardingProcessManage) mới được xoá quy trình này — quyền Quản Trị Viên chung không đủ');
  }
}
// MỞ RỘNG CÓ CHỦ Ý (11/2026, theo yêu cầu người dùng "thêm quyền sửa xóa tin tuyển dụng cho người quản
// lý"): internalRecruitmentCreate đã là 1 "hộp thư chung" toàn quyền của đội Tuyển Dụng từ trước — sửa/
// đóng/ghim MỌI tin đăng không giới hạn theo người tạo (xem canManageRecruitment(), lib/recordActions.js)
// — chỉ riêng route XOÁ còn sót lại đòi thêm quyền Admin hệ thống, không nhất quán với phần còn lại của
// quyền này. Cho phép internalRecruitmentCreate tự xoá được luôn, không cần thêm admin; vẫn rơi về
// assertAdminForDelete() nếu KHÔNG có quyền này (giữ đúng khuôn "quyền tối cao" cho người không thuộc
// đội Tuyển Dụng).
function assertRecruitmentJobDeletePermission(user) {
  if (user.perms?.internalRecruitmentCreate) return;
  assertAdminForDelete(user);
}
// Chặn xoá Hợp đồng/Mua Bán-Sửa Chữa-Đầu Tư nếu còn Đề nghị thanh toán tham chiếu tới hồ sơ này (xem
// startContractPayment()/startOfficePayment() ở lib/recordActions.js, gắn sourceModule/sourceId khi
// tạo) — trước đây không kiểm tra: xoá xong, đề nghị thanh toán vẫn còn nguyên nhưng sourceId không
// còn trỏ tới bản ghi sống nào, liên kết "xem hồ sơ nguồn" treo tới khi khôi phục từ Thùng Rác. Khớp
// đúng tinh thần assertCanDeleteMinutes() (chặn xoá Biên bản họp khi còn Công việc tham chiếu).
async function assertNoReferencingPaymentRequests(sourceModule, itemId, label) {
  const paymentRequests = await getAllForCollection('paymentRequests');
  const referencing = paymentRequests.filter(pr => pr.sourceModule === sourceModule && pr.sourceId === itemId);
  if (referencing.length) {
    throw new HttpError(409, `Không thể xóa ${label} này vì còn ${referencing.length} đề nghị thanh toán đang tham chiếu tới. Vui lòng xử lý/xóa các đề nghị thanh toán liên quan trước.`);
  }
}
async function deleteAdminOnly(req, res, collection) {
  return deleteWithGuard(req, res, collection, (freshUser) => assertAdminForDelete(freshUser));
}
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao): laborContracts trước đây xoá qua deleteAdminOnly()
// (gác bằng cờ chung user.perms.admin) — nhưng Hợp Đồng Lao Động là 1 trong 3 mảng dữ liệu nhân sự nhạy
// cảm được người dùng xác nhận CHẶN HẲN quyền admin mặc định (xem canManageContracts()/
// assertContractManage() ở dưới — mọi route sửa/kích hoạt/bổ sung phụ lục/đổi trạng thái của
// laborContracts ĐÃ gác đúng bằng hrContractManage, CHỈ riêng route xoá bị sót lại dùng cờ admin cũ) —
// 1 admin thường KHÔNG được cấp hrContractManage (theo đúng chủ đích "3 ngoại lệ" ở trên) vẫn xoá được
// hợp đồng lao động, ngược hẳn với việc họ bị chặn mọi thao tác sửa/kích hoạt khác trên CÙNG hồ sơ đó.
// Tách hàm chung deleteWithGuard() (nhận thẳng guard tuỳ ý thay vì luôn hardcode assertAdminForDelete)
// để dùng lại được TOÀN BỘ logic xoá (log/kiểm tra tham chiếu...) mà không phải chép lại.
async function deleteWithGuard(req, res, collection, guardFn) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // LỖI ĐÃ VÁ (re-audit lần 8, mức Cao — "laborContracts: HR Contract Manager tự sửa/kích hoạt/chấm
    // dứt HĐLĐ của chính mình"): trước đây guardFn chỉ nhận freshUser, không nhận item — route xoá
    // laborContracts không thể tự kiểm assertNotSelfDecidingLaborContract(freshUser, item). Truyền thêm
    // `item` cho guardFn (tham số thứ 2) — vô hại với các guardFn khác hiện có (chỉ nhận freshUser, bỏ
    // qua tham số thừa).
    await deleteRecordForCollection(collection, itemId, (item) => guardFn(freshUser, item), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `${collection}/${req.params.id}/delete`, err);
  }
}
// Xóa 1 "họ" tài liệu (Tài liệu gốc + toàn bộ version con) khi xóa tài liệu GỐC — trước đây xóa tài
// liệu gốc chỉ xóa đúng 1 dòng qua deleteAdminOnly() chung, để lại các version con với rootDocId trỏ
// vào 1 id không còn tồn tại (mồ côi): getDocFamily()/getDocFamilyLatest() ở client vẫn lọc theo
// rootDocId nên hiện ra lẫn lộn, và nhánh "Cập nhật" (lib/createValidation.js docs.extraValidate) sẽ
// luôn báo "Tài liệu gốc không tồn tại" cho họ tài liệu đó. Xóa 1 version CON (không phải gốc) thì
// không cần cascade gì thêm — các version khác trong họ không phụ thuộc vào nó.
router.post('/docs/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const preDocs = await getAllForCollection('docs');
    const preTarget = preDocs.find(d => d.id === itemId);
    if (!preTarget) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    // Khoá theo ID GỐC của cả "họ" (không phải id đang xoá) — CÙNG khoá mà routes/create.js dùng khi
    // tạo version mới (doc_family:<rootDocId>) — chặn race giữa "tạo version mới" và "xoá cả family"
    // chạy đan xen (xem giải thích ở routes/create.js). Đọc lại family BÊN TRONG khoá để cascade đúng
    // theo trạng thái mới nhất, kể cả khi có 1 version vừa được tạo xong ngay trước khi giành được khoá.
    const familyRootId = preTarget.rootDocId == null ? itemId : preTarget.rootDocId;
    await withAppLock(`doc_family:${familyRootId}`, async () => {
      const docs = await getAllForCollection('docs');
      const target = docs.find(d => d.id === itemId);
      if (!target) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      const memberIds = target.rootDocId == null
        ? docs.filter(d => d.id === itemId || d.rootDocId === itemId).map(d => d.id)
        : [itemId];
      for (const id of memberIds) {
        await deleteRecordForCollection('docs', id, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
      }
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `docs/${req.params.id}/delete`, err);
  }
});
// PHÁT HIỆN mức Trung Bình (re-audit lần 4): xoá Văn Bản Trình không đóng lại Công Việc tự sinh từ chỉ
// đạo ở bước duyệt CUỐI CÙNG (buildTaskFromSubmissionComment(), lib/recordActions.js —
// sourceType='SUBMISSION', sourceCode=mã tờ trình) — Công Việc còn TODO/DOING vẫn "sống" vĩnh viễn dù
// tờ trình nguồn đã bị xoá. Cùng khuôn cleanupItTicketsOnHrProcessClosed() ở dưới (closeTaskOnSubmissionDeleted()
// tự huỷ, idempotent — bỏ qua nếu đã DONE/CANCELLED).
async function cleanupTasksOnSubmissionDeleted(submission, actorUser, req) {
  if (!submission) return false;
  try {
    const tasks = await getAllTasks();
    const openTasks = (tasks || []).filter(t =>
      t.sourceType === 'SUBMISSION' && t.sourceCode === submission.code && t.status !== 'DONE' && t.status !== 'CANCELLED');
    for (const t of openTasks) {
      await withLockedTaskById(t.id, (task) => recordActions.closeTaskOnSubmissionDeleted(task, submission));
      insertSystemLog({
        username: actorUser?.username || 'system', fullName: actorUser?.name || 'system', ipAddress: req?.ip || '',
        module: 'SUBMISSION', actionType: 'AUTO_CANCEL_TASK', targetObject: String(t.id),
        description: `Tự huỷ Công Việc #${t.id} (${t.status}) khi Văn Bản Trình nguồn [${submission.code || submission.id}] bị xoá`,
        status: 'SUCCESS'
      }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (tự huỷ Công Việc mồ côi):', e.message));
    }
    return openTasks.length > 0;
  } catch (err) {
    console.error('submissions/:id/delete: lỗi dọn Công Việc khi xoá Văn Bản Trình:', err.message);
    return false;
  }
}
router.post('/submissions/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    let deletedSubmission = null;
    await deleteRecordForCollection('submissions', itemId, (item) => {
      assertAdminForDelete(freshUser);
      deletedSubmission = item;
    }, { username: freshUser.username, name: freshUser.name });
    await cleanupTasksOnSubmissionDeleted(deletedSubmission, freshUser, req);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `submissions/${req.params.id}/delete`, err);
  }
});
// Xóa hợp đồng GỐC kèm cascade toàn bộ phụ lục của nó — trước đây chỉ xóa đúng 1 dòng qua
// deleteAdminOnly() chung, để lại phụ lục với rootContractId trỏ vào 1 id không còn tồn tại (hiển thị
// mã hợp đồng gốc là "?" ở Chi tiết). Xóa 1 PHỤ LỤC (không phải gốc) thì không cần cascade gì thêm.
router.post('/contracts/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const preContracts = await getAllForCollection('contracts');
    const preTarget = preContracts.find(c => c.id === itemId);
    if (!preTarget) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    // Cùng cơ chế/lý do với docs ở trên — khoá theo ID GỐC của cả family (khớp
    // contract_family:<rootContractId> mà routes/create.js dùng khi tạo phụ lục mới), đọc lại family
    // bên trong khoá để cascade đúng theo trạng thái mới nhất.
    const familyRootId = preTarget.isAddendum ? preTarget.rootContractId : itemId;
    await withAppLock(`contract_family:${familyRootId}`, async () => {
      const contracts = await getAllForCollection('contracts');
      const target = contracts.find(c => c.id === itemId);
      if (!target) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      const memberIds = !target.isAddendum
        ? contracts.filter(c => c.id === itemId || c.rootContractId === itemId).map(c => c.id)
        : [itemId];
      for (const id of memberIds) {
        await assertNoReferencingPaymentRequests('CONTRACT', id, 'hợp đồng/phụ lục');
      }
      for (const id of memberIds) {
        await deleteRecordForCollection('contracts', id, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
      }
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `contracts/${req.params.id}/delete`, err);
  }
});
// Không dùng deleteAdminOnly() chung — cần đọc lại hồ sơ TRƯỚC để biết subType (Mua Bán/Sửa Chữa/Đầu
// Tư — đây chính là sourceModule startOfficePayment() ghi vào paymentRequests khi tạo) rồi mới kiểm
// tra tham chiếu, cùng lý do/cơ chế với contracts/:id/delete ở trên.
router.post('/officeReqs/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const officeReqs = await getAllForCollection('officeReqs');
    const target = officeReqs.find(r => r.id === itemId);
    if (!target) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    await assertNoReferencingPaymentRequests(target.subType, itemId, 'đề xuất');
    await deleteRecordForCollection('officeReqs', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `officeReqs/${req.params.id}/delete`, err);
  }
});
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Trung bình): TOÀN BỘ route /carRegs/... bên dưới (busy-
// slots, confirm-driver, end-trip, evaluate, cancel, reassign, change-route, update, submit) trước đây
// KHÔNG gác hasModuleAccessServer() ("Khối 0") — admin tắt hẳn module "Xe" cho 1 tài khoản chỉ ẩn được
// tab ở giao diện, gọi thẳng API vẫn thao tác/xem được dữ liệu chiếm chỗ (busy-slots không đòi bất kỳ
// quyền nào ngoài requireAuth, lộ lịch trình/tên tài khoản lái xe xuyên phòng ban cho BẤT KỲ ai đã đăng
// nhập, kể cả tài khoản đã bị khoá module này). Mirror ĐÚNG khuôn router.use('/budgetLines', ...) đã vá
// trước đó — 1 middleware DUY NHẤT chặn TRƯỚC TIÊN cho cả khối /carRegs, khớp mọi route bên dưới.
router.use('/carRegs', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'car')) {
    return res.status(403).json({ error: 'Module Đăng Ký Xe đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// GET /api/records/carRegs/busy-slots — LỖI ĐÃ VÁ (rà soát chuyên sâu 2, cụm "Hành Chính", mức Trung
// bình): lưới "Lịch Xe" (computeCarDaySummary()/renderCarScheduleCalendarDayView() ở
// public/js/module-dangkyxe.js, cả view Ngày/Tuần/Tháng) trước đây đọc THẲNG DB.carRegs — vốn đã bị GET
// /api/data lọc theo carView (mặc định hẹp theo phòng ban). Người dùng phạm vi hẹp vì thế thấy lái xe
// "Trống" giả ở đúng những khung giờ phòng ban khác đã đăng ký — mirror ĐÚNG lý do/khuôn GET
// /api/meetings/busy-slots (routes/meetingActions.js) đã vá cho Phòng Họp ở đợt trước, module Xe khi đó
// bị bỏ sót. Trả về CHỈ dữ liệu CHIẾM CHỖ (id/lái xe được phân công/khung giờ/trạng thái) của MỌI phiếu
// carRegs chưa bị từ chối/huỷ, KHÔNG kèm điểm đến/mã phiếu/phòng ban/người đăng ký (chi tiết chuyến đi
// của phòng ban khác vẫn phải đi qua GET /api/data với đúng phạm vi carView cũ, không nới thêm gì) —
// `id` chỉ để client ghép lại với chính những phiếu mình ĐÃ được phép xem (hiện chi tiết đầy đủ).
router.get('/carRegs/busy-slots', async (req, res) => {
  try {
    const all = await getAllForCollection('carRegs');
    const items = (all || [])
      .filter(c => c && c.status !== 'REJECTED' && c.status !== 'CANCELLED' && c.assignedDriverUsername)
      .map(c => ({ id: c.id, assignedDriverUsername: c.assignedDriverUsername, startTime: c.startTime, endTime: c.endTime, status: c.status }));
    res.json({ ok: true, items });
  } catch (err) {
    handleError(res, 'carRegs/busy-slots', err);
  }
});

router.post('/carRegs/:id/delete', (req, res) => deleteAdminOnly(req, res, 'carRegs'));

// Lái xe được phân công (assignedDriverUsername, gán lúc duyệt — xem routes/workflow.js) tự xác nhận
// đúng chuyến của mình ở sub-tab "Lái Xe" — chỉ đúng tài khoản được gán mới gọi được (kiểm tra trong
// confirmCarDriverAssignment()), không cần quyền admin/carView riêng gì thêm.
// Xác nhận THEO NHÓM (11/2026, xem confirmCarDriverAssignmentGroup() ở lib/recordActions.js): nếu phiếu
// thuộc 1 nhóm "Ghép Xe Chung" (tripGroupId), khoá+xác nhận LUÔN mọi phiếu khác cùng nhóm + cùng tài xế
// trong CÙNG giao dịch — đọc existingCarRegs TRƯỚC chỉ để xác định TẬP id cần khoá (mọi kiểm tra thật
// chạy lại dưới khoá, cùng khuôn route /carRegs/combine ngay trên).
router.post('/carRegs/:id/confirm-driver', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const existingCarRegs = await getAllForCollection('carRegs');
    const peek = existingCarRegs.find(c => c.id === itemId);
    if (!peek) return res.status(404).json({ error: 'Không tìm thấy hồ sơ' });
    const groupIds = peek.tripGroupId
      ? existingCarRegs.filter(c => c.tripGroupId === peek.tripGroupId && c.assignedDriverUsername === peek.assignedDriverUsername).map(c => c.id)
      : [itemId];
    const resultById = await withLockedDedicatedRecordsByIds('carRegs', groupIds, (itemsById) =>
      recordActions.confirmCarDriverAssignmentGroup(freshUser, itemId, itemsById).itemsById);
    res.json({ ok: true, item: resultById.get(itemId), items: [...resultById.values()] });
  } catch (err) {
    handleError(res, `carRegs/${req.params.id}/confirm-driver`, err);
  }
});

// "Kết Thúc Chuyến" — lái xe được phân công (đã "Xác Nhận Đăng Ký" trước đó), HOẶC với phiếu đi Taxi
// (không có tài xế hệ thống) là người đăng ký/Người Điều Hành Xe — nhập số km đã đi -> chuyển
// AWAITING_EVALUATION, xem endCarTrip()/isTaxiCarReg() ở lib/recordActions.js. carVehicleTypes đọc ở
// đây (danh mục "Loại Xe Cụ Thể", cờ isTaxi) rồi truyền xuống, cùng khuôn route .../reassign bên dưới.
router.post('/carRegs/:id/end-trip', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const carVehicleTypes = await getAppDataValue('carVehicleTypes');
    const result = await withLockedRecordForCollection('carRegs', itemId, (item) =>
      recordActions.endCarTrip(freshUser, item, req.body || {}, carVehicleTypes));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `carRegs/${req.params.id}/end-trip`, err);
  }
});

// "Đánh Giá" — người đăng ký phiếu (creator; riêng phiếu Taxi thêm Người Điều Hành Xe/admin, xem
// canEvaluateCarTrip()), bắt buộc để phiếu hoàn thành, cho phép chỉnh lại km đã nhập -> chuyển
// COMPLETED, xem evaluateCarTrip() ở lib/recordActions.js.
router.post('/carRegs/:id/evaluate', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const carVehicleTypes = await getAppDataValue('carVehicleTypes');
    const carEvaluationIssues = await getAppDataValue('carEvaluationIssues');
    // users: LỖI ĐÃ VÁ (rà soát chuyên sâu 2) — cần để evaluateCarTrip() tra creator.active, mở lối thoát
    // cho admin/carDispatch đánh giá hộ phiếu ĐỘI NHÀ khi người đăng ký đã nghỉ việc/khoá tài khoản.
    const result = await withLockedRecordForCollection('carRegs', itemId, (item) =>
      recordActions.evaluateCarTrip(freshUser, item, req.body || {}, carVehicleTypes, users, carEvaluationIssues));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `carRegs/${req.params.id}/evaluate`, err);
  }
});

// "Hủy chuyến" — hồ sơ đang PENDING bước 1 (chưa ai duyệt), APPROVED, hoặc IN_PROGRESS (Fix 4, đợt rà
// soát nghiệp vụ: trước đây phiếu đã duyệt là NGÕ CỤT, chỉ admin xoá cứng được; mục 1/2 đợt 9/2026 mở
// rộng thêm cho cả trước-duyệt và sau-khi-lái-xe-xác-nhận) — mirror POST /api/meetings/:id/cancel
// (routes/meetingActions.js): tự huỷ được chuyến của chính mình HOẶC carDispatch/admin huỷ được của
// bất kỳ ai, xem canCancelCarReg()/cancelCarReg() ở lib/recordActions.js.
router.post('/carRegs/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('carRegs', itemId, (item) =>
      recordActions.cancelCarReg(freshUser, item, req.body || {}));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `carRegs/${req.params.id}/cancel`, err);
  }
});

// "Đổi tài xế-xe" — CHỈ Người Điều Hành Xe (carDispatch)/admin, hồ sơ đang APPROVED hoặc IN_PROGRESS — reassignCarDispatch()
// (lib/recordActions.js) cần đọc TOÀN BỘ carRegs hiện có để tái kiểm tra trùng biển số (mirror đúng
// applyWorkflowAction() ở lib/workflowEngine.js/findCarPlateConflict()) + danh sách users để đối chiếu
// tài khoản lái xe mới — đọc TRƯỚC khi khoá bản ghi (cùng khuôn allMeetings ở routes/meetingActions.js).
// PHÁT HIỆN ở đợt audit chuyên sâu: nhánh APPROVE (routes/workflow.js) đã bọc
// withAppLock(`car_plate:<biển số>`, ...) quanh TOÀN BỘ đọc-kiểm tra-ghi để chặn race condition (2 người
// cùng gán 1 biển số trùng khung giờ trong lúc đọc snapshot existingCarRegs gần như đồng thời) — nhánh
// REASSIGN này lại đọc existingCarRegs TRƯỚC khi khoá bản ghi, và hoàn toàn KHÔNG khoá theo biển số, nên
// findCarPlateConflict() vẫn có thể đọc trúng snapshot CŨ nếu 2 yêu cầu reassign (hoặc 1 reassign + 1
// approve) sang CÙNG 1 biển số chạy gần như đồng thời — đúng race condition đã vá ở nhánh kia nhưng bỏ
// sót ở đây. Bọc withAppLock CÙNG khoá `car_plate:<biển số>` quanh TOÀN BỘ đọc+ghi (đọc existingCarRegs
// lại BÊN TRONG closure, sau khi đã có khoá) để khớp đúng mẫu đã dùng cho APPROVE.
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, 2 điểm):
//   1. `newPlate` ở đây trước đây đọc THẲNG req.body.assignedPlate KHÔNG trim — trong khi
//      reassignCarDispatch() (lib/recordActions.js) tự trim giá trị thật trước khi so sánh/lưu, nên 2
//      biển số thật giống hệt nhau nhưng lệch khoảng trắng (VD "51A-111.11" vs " 51A-111.11") dựng ra 2
//      khoá withAppLock KHÁC NHAU → mất tác dụng mutex, đúng lớp lỗi đã công bố "đã vá" ở nhánh APPROVE
//      (routes/workflow.js) nhưng bỏ sót đúng chỗ này. Trim ngay tại đây để khớp giá trị dùng dựng khoá.
//   2. reassignCarDispatch() giờ đã kiểm tra trùng TÀI XẾ (findCarDriverConflict()) — khoá thêm theo
//      GIÁ TRỊ TÀI XẾ đang gán (cùng lý do/cùng khuôn khoá biển số ở trên).
router.post('/carRegs/:id/reassign', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const newPlate = String(req.body?.assignedPlate || '').trim() || null;
    const newDriverUsername = String(req.body?.assignedDriverUsername || '').trim() || null;
    const lockKeys = [];
    if (newPlate) lockKeys.push(`car_plate:${newPlate}`);
    if (newDriverUsername) lockKeys.push(`car_driver:${newDriverUsername}`);
    const runReassign = async () => {
      const existingCarRegs = await getAllForCollection('carRegs');
      const [carVehicleTypes, carTaxiCompanies] = await Promise.all([
        getAppDataValue('carVehicleTypes'), getAppDataValue('carTaxiCompanies')
      ]);
      return withLockedRecordForCollection('carRegs', itemId, (item) =>
        recordActions.reassignCarDispatch(freshUser, item, req.body || {}, existingCarRegs, users, carVehicleTypes, carTaxiCompanies));
    };
    const result = lockKeys.length ? await withAppLock(lockKeys, runReassign) : await runReassign();
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `carRegs/${req.params.id}/reassign`, err);
  }
});

// "Ghép Xe Chung" (yêu cầu nghiệp vụ 11/2026 — xem combineCarTrips() ở lib/recordActions.js) — CHỈ Người
// Điều Hành Xe (carDispatch)/admin, GÁN CÙNG 1 xe/tài xế cho phiếu carRegs idA + idB KHÁC NHAU trong
// CÙNG 1 request. Mô hình NHÓM (tripGroupId, xem chú thích đầy đủ tại combineCarTrips()): nếu A hoặc B
// ĐÃ thuộc 1 nhóm ghép khác từ trước, phải HỢP NHẤT (ghi lại) TOÀN BỘ thành viên của (các) nhóm cũ đó
// trong CÙNG giao dịch này — không chỉ 2 bản ghi A/B — nếu không sẽ để sót thành viên "mồ côi" (đúng lỗ
// hổng đợt audit chéo 11/2026 phát hiện ở bản 1-1 trước đây). Đọc existingCarRegs TRƯỚC (chỉ để xác định
// TẬP id cần khoá — mọi kiểm tra nghiệp vụ thật chạy LẠI bên trong, dưới khoá, cùng khuôn mọi route
// carRegs khác), rồi khoá+ghi ĐỒNG THỜI toàn bộ tập đó qua withLockedDedicatedRecordsByIds() (lib/
// recordStore.js), tránh half-commit. Khoá thêm theo GIÁ TRỊ biển số/tài xế SẮP GÁN (mirror đúng khuôn
// race-condition đã vá ở /carRegs/:id/reassign ngay trên).
router.post('/carRegs/combine', async (req, res) => {
  const idA = Number(req.body?.idA);
  const idB = Number(req.body?.idB);
  if (!Number.isFinite(idA) || !Number.isFinite(idB)) return res.status(400).json({ error: 'idA/idB không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const newPlate = String(req.body?.assignedPlate || '').trim() || null;
    const newDriverUsername = String(req.body?.assignedDriverUsername || '').trim() || null;
    const lockKeys = [];
    if (newPlate) lockKeys.push(`car_plate:${newPlate}`);
    if (newDriverUsername) lockKeys.push(`car_driver:${newDriverUsername}`);
    const runCombine = async () => {
      const existingCarRegs = await getAllForCollection('carRegs');
      const peekA = existingCarRegs.find(c => c.id === idA);
      const peekB = existingCarRegs.find(c => c.id === idB);
      if (!peekA || !peekB) throw new HttpError(404, 'Không tìm thấy 1 trong 2 hồ sơ');
      const groupIdsToLock = new Set([idA, idB]);
      for (const c of existingCarRegs) {
        if ((peekA.tripGroupId && c.tripGroupId === peekA.tripGroupId) || (peekB.tripGroupId && c.tripGroupId === peekB.tripGroupId)) {
          groupIdsToLock.add(c.id);
        }
      }
      const [carVehicleTypes, carTaxiCompanies] = await Promise.all([
        getAppDataValue('carVehicleTypes'), getAppDataValue('carTaxiCompanies')
      ]);
      return withLockedDedicatedRecordsByIds('carRegs', [...groupIdsToLock], (itemsById) =>
        recordActions.combineCarTrips(freshUser, idA, idB, itemsById, req.body || {}, existingCarRegs, users, carVehicleTypes, carTaxiCompanies));
    };
    const resultById = lockKeys.length ? await withAppLock(lockKeys, runCombine) : await runCombine();
    res.json({ ok: true, items: [...resultById.values()] });
  } catch (err) {
    handleError(res, 'carRegs/combine', err);
  }
});

// "Đổi Lộ Trình" — CHÍNH người đăng ký (creator)/admin, hồ sơ đang PENDING/APPROVED/IN_PROGRESS — mirror
// khuôn route /cancel ngay trên (không cần đọc thêm existingCarRegs/users như /reassign vì hàm này chỉ
// XOÁ phần phân công xe/lái xe cũ chứ không gán mới, nên không cần tái kiểm tra trùng biển số/tài xế —
// xem changeCarRegRoute() ở lib/recordActions.js).
router.post('/carRegs/:id/change-route', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('carRegs', itemId, (item) =>
      recordActions.changeCarRegRoute(freshUser, item, req.body || {}));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `carRegs/${req.params.id}/change-route`, err);
  }
});
// LỖI ĐÃ VÁ (rà soát chuyên sâu lần 2 trước go-live, 11/2026, mức Trung Bình): vppPeriods (kỳ đăng ký
// CHA, khác vppRegistrations — hồ sơ đăng ký CON đã gác đúng Khối 0 ở router.use ngay dưới) hoàn toàn
// chưa có lớp Khối 0 ở tầng hành động — admin tắt moduleAccess.vpp cho 1 tài khoản (còn giữ vppManage)
// vẫn xoá/đóng kỳ VPP qua API trực tiếp. Mirror ĐÚNG khuôn router.use('/vppRegistrations', ...) ngay dưới.
router.use('/vppPeriods', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'vpp')) {
    return res.status(403).json({ error: 'Module Văn Phòng Phẩm đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Thấp): trước đây dùng thẳng deleteAdminOnly() nên xoá được VÔ
// ĐIỀU KIỆN 1 kỳ VPP dù đang có vppRegistrations trỏ periodId vào nó — mồ côi dữ liệu (đơn đăng ký cũ
// không còn tra được kỳ/quỹ ngân sách gốc), cùng khuôn checklistTemplates/:id/delete (routes/checklist.js).
router.post('/vppPeriods/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const registrations = await getAllForCollection('vppRegistrations');
    const referencing = registrations.filter(r => r.periodId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa kỳ Văn Phòng Phẩm này vì còn ${referencing.length} đơn đăng ký gắn với nó. Vui lòng xử lý/xoá các đơn đăng ký đó trước.`);
    }
    await deleteRecordForCollection('vppPeriods', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `vppPeriods/${req.params.id}/delete`, err);
  }
});
// LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Trung bình): route TẠO MỚI
// (routes/create.js, qua EXTRA_CREATE_MODULE_ACCESS_KEY) và DUYỆT/TỪ CHỐI (routes/workflow.js) của VPP
// đã gác Khối 0 đúng từ trước, nhưng các route TỰ PHỤC VỤ bên dưới (submit/update/cancel/delete) thì
// KHÔNG — admin tắt module "Văn Phòng Phẩm" cho 1 tài khoản (còn giữ quyền tạo cũ) vẫn tự sửa/gửi lại/
// hủy đăng ký nháp của chính mình qua API trực tiếp. Mirror ĐÚNG khuôn router.use('/carRegs', ...).
router.use('/vppRegistrations', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'vpp')) {
    return res.status(403).json({ error: 'Module Văn Phòng Phẩm đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Trung bình): TOÀN BỘ route
// hành động /reportPeriods|reportEntries/... bên dưới (đóng/mở kỳ, tổng hợp, công bố/hủy công bố, nhập/
// sửa báo cáo...) trước đây KHÔNG gác Khối 0 — admin tắt module "Báo Cáo Định Kỳ" cho 1 tài khoản còn
// giữ quyền chi tiết (reportManage/reportAggregate) vẫn thao tác đầy đủ qua API trực tiếp. Mirror ĐÚNG
// khuôn router.use('/carRegs', ...). 2 path prefix riêng (reportPeriods/reportEntries) nên 2 middleware.
router.use('/reportPeriods', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'periodicReport')) {
    return res.status(403).json({ error: 'Module Báo Cáo Định Kỳ đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/reportEntries', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'periodicReport')) {
    return res.status(403).json({ error: 'Module Báo Cáo Định Kỳ đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.post('/vppRegistrations/:id/delete', (req, res) => deleteAdminOnly(req, res, 'vppRegistrations'));
// LỖI ĐÃ VÁ (re-audit lần 4, mức TB): trước đây dùng thẳng deleteAdminOnly() nên xoá được VÔ ĐIỀU KIỆN
// 1 kỳ Báo Cáo Định Kỳ dù đang có reportEntries trỏ periodId vào nó — mồ côi dữ liệu (báo cáo NHÁP/đã
// nộp không còn tra được kỳ gốc, kẹt vĩnh viễn ở submit/update), cùng khuôn vppPeriods/budgetPeriods
// ngay trên (2 route "liền kề" đã có đúng check này, riêng reportPeriods bị bỏ sót).
router.post('/reportPeriods/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const entries = await getAllForCollection('reportEntries');
    const referencing = entries.filter(e => e.periodId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa kỳ Báo Cáo Định Kỳ này vì còn ${referencing.length} báo cáo gắn với nó. Vui lòng xử lý/xoá các báo cáo đó trước.`);
    }
    await deleteRecordForCollection('reportPeriods', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/delete`, err);
  }
});
router.post('/reportEntries/:id/delete', (req, res) => deleteAdminOnly(req, res, 'reportEntries'));
// LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Cao): trước đây dùng thẳng deleteAdminOnly() nên xoá được VÔ
// ĐIỀU KIỆN 1 kỳ ngân sách dù đang có budgetEntries trỏ periodId vào nó — không chỉ mồ côi dữ liệu (hồ sơ
// NHÁP không còn tra ra được kỳ, kẹt vĩnh viễn ở submit/update/manager-edit), mà còn NGHIÊM TRỌNG HƠN:
// blockApproveIf() (lib/workflowEngine.js) tính `period && isBudgetPeriodClosed(period)` — khi period đã
// bị xoá (undefined), biểu thức short-circuit về falsy, KHÔNG chặn duyệt nữa — xoá hẳn kỳ còn "mở khoá"
// việc duyệt hơn cả việc "đóng kỳ" (đúng lỗ hổng đóng kỳ vốn phải chặn). Mirror ĐÚNG khuôn vppPeriods/
// budgetTemplates ở trên.
router.post('/budgetPeriods/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const entries = await getAllForCollection('budgetEntries');
    const referencing = entries.filter(e => e.periodId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa kỳ ngân sách này vì còn ${referencing.length} đề xuất ngân sách gắn với nó. Vui lòng xử lý/xoá các đề xuất đó trước.`);
    }
    await deleteRecordForCollection('budgetPeriods', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `budgetPeriods/${req.params.id}/delete`, err);
  }
});
router.post('/budgetEntries/:id/delete', (req, res) => deleteAdminOnly(req, res, 'budgetEntries'));
// Không dùng deleteAdminOnly() chung — chặn xoá mẫu ngân sách còn đang được 1 kỳ ngân sách tham chiếu
// (budgetPeriod.templateId). Trước đây xoá được vô điều kiện: getBudgetTemplateCustomFields() (xem
// lib/createValidation.js) không tìm thấy template sẽ âm thầm fallback về 4 cột lõi mặc định — lần
// sửa/lưu NHÁP tiếp theo (sanitizeBudgetLines) tính lại "extra" theo bộ cột rỗng đó, xoá sạch dữ liệu
// cột tuỳ biến phòng ban đã nhập mà không có cảnh báo nào.
router.post('/budgetTemplates/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const periods = await getAllForCollection('budgetPeriods');
    const referencing = periods.filter(p => p.templateId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa mẫu ngân sách này vì còn ${referencing.length} kỳ ngân sách đang sử dụng. Vui lòng đổi mẫu cho các kỳ đó trước.`);
    }
    await deleteRecordForCollection('budgetTemplates', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `budgetTemplates/${req.params.id}/delete`, err);
  }
});

// ===================== VẬN HÀNH (operationOrders / operationStoreOpenings / operationRepairs) =====================
// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): "Khối 0" (moduleAccess.vanHanh) trước đây chỉ được kiểm ở
// đúng 2 route (receive-goods/cancel-receipt) — toàn bộ phần còn lại (update/submit/estimate/confirm-use
// và MỌI route operationWorkItems bên dưới) coi như Khối 0 không tồn tại: admin tắt module Vận Hành cho
// 1 tài khoản (còn sót quyền chi tiết operationOrderCreate/operationRecordManageAll...) vẫn thao tác
// được gần như toàn bộ nghiệp vụ Vận Hành qua API trực tiếp. Mirror ĐÚNG khuôn router.use('/budgetLines',
// ...)/('/carRegs', ...) đã vá trước đó — 4 middleware chặn TRƯỚC TIÊN cho từng khối, khớp MỌI route bên
// dưới (kể cả 2 route đã tự kiểm riêng — gọi lại hasModuleAccessServer() lần 2 vô hại).
router.use('/operationOrders', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'vanHanh')) {
    return res.status(403).json({ error: 'Module Vận Hành đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/operationStoreOpenings', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'vanHanh')) {
    return res.status(403).json({ error: 'Module Vận Hành đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/operationRepairs', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'vanHanh')) {
    return res.status(403).json({ error: 'Module Vận Hành đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/operationWorkItems', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'vanHanh')) {
    return res.status(403).json({ error: 'Module Vận Hành đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Trung bình — phát hiện #10): Không dùng deleteAdminOnly()
// thẳng nữa — jobs/operationOrderApiSync.js CHỈ có đường GỬI/CẬP NHẬT đơn hàng ra hệ thống ngoài
// "dsmart16" (POST baseUrl do admin cấu hình, không theo quy ước REST cố định — không có endpoint HỦY/
// XOÁ nào được cấu hình sẵn để job tự gọi an toàn, xem chú thích đầu jobs/operationOrderApiSync.js), nên
// xoá 1 đơn đã dsmart16Synced=true để lại bản ghi MỒ CÔI phía dsmart16 (hệ thống ngoài vẫn giữ nguyên đơn
// đó, không hề biết đã bị xoá bên này) mà không có cảnh báo gì. Giải pháp AN TOÀN không phá vỡ nếu API
// ngoài chưa có cơ chế huỷ: đọc lại hồ sơ TRƯỚC khi xoá, nếu đã dsmart16Synced=true thì ghi 1 dòng Nhật
// Ký Hệ Thống mức WARNING rõ ràng (kèm poNumber) để admin biết cần xử lý thủ công bên hệ thống dsmart16,
// KHÔNG chặn việc xoá (đơn vẫn xoá bình thường như trước, chỉ thêm cảnh báo).
router.post('/operationOrders/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const all = await getAllForCollection('operationOrders');
    const target = all.find(o => o.id === itemId);
    if (target?.dsmart16Synced === true) {
      await insertSystemLog({
        username: freshUser.username, fullName: freshUser.name, ipAddress: req.ip || '',
        module: 'OPERATION_ORDER', actionType: 'DELETE_SYNCED_ORPHAN_WARNING',
        targetObject: target.code || target.poNumber || String(target.id),
        description: `Đã xoá đơn hàng "${target.title || target.code || itemId}" (PO: ${target.poNumber || 'chưa có'}) ĐÃ từng đồng bộ ra hệ thống ngoài dsmart16 — hệ thống dsmart16 KHÔNG tự động biết đơn này đã bị xoá (chưa có API huỷ), cần xử lý thủ công bên đó.`,
        status: 'WARNING'
      });
    }
    await deleteRecordForCollection('operationOrders', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `operationOrders/${req.params.id}/delete`, err);
  }
});
// "Hồ sơ Mở Mới/Sửa Chữa Siêu Thị sau khi lập xong KHÔNG được xoá" — yêu cầu người dùng, đợt "Danh Mục
// Đầu Tư + bỏ Tạo Kỳ". TRƯỚC ĐÂY route này cho admin xoá CASCADE (kèm operationExecutionPeriods + cây
// dbo.OperationWorkItems) — nay chặn HẲN, không còn ngoại lệ nào (kể cả admin), khác mọi collection khác
// trong hệ thống vẫn giữ deleteAdminOnly(). Chặn ở ĐÚNG route này (không chỉ ẩn nút ở client) vì đây là
// nơi thật sự ghi CSDL — 1 request tự soạn bỏ qua UI trước đây vẫn xoá được nếu biết id.
function rejectOperationDelete(req, res) {
  return res.status(403).json({ error: 'Hồ sơ Mở mới/Sửa chữa siêu thị sau khi đã lập không được phép xoá.' });
}
router.post('/operationStoreOpenings/:id/delete', rejectOperationDelete);
router.post('/operationRepairs/:id/delete', rejectOperationDelete);

// ===================== ĐÀO TẠO (module con "Truyền Thông Nội Bộ" > Đào tạo) — tạm thời, MVP =====================
// LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #6 cụm Truyền Thông Nội Bộ/Đào Tạo): 2 route
// dưới đây trước đây dùng thẳng deleteAdminOnly() nên xoá được VÔ ĐIỀU KIỆN — đúng khuôn đã vá vòng 1
// cho trainingTests/trainingCourses/careerPaths ở trên (kiểm tham chiếu TRƯỚC khi xoá, báo lỗi rõ số
// lượng). trainingClasses: chặn xoá nếu còn BẤT KỲ trainingRegistrations nào (mọi trạng thái, không chỉ
// PASSED — an toàn hơn, vì xoá lớp đã có đăng ký PASSED làm nhân viên mất điều kiện "Đạt" đã thi thật mà
// không có đường khôi phục ngoài Thùng Rác của CHÍNH lớp đó, còn đăng ký REGISTERED/CANCELLED cũng mồ
// côi luôn nếu xoá). trainingDocuments: chặn xoá nếu còn nằm trong documentIds của bất kỳ lớp ONLINE nào
// CHƯA kết thúc (dùng đúng cách tính getTrainingClassSessionState() đã mirror ở createValidation.js
// trainingRegistrations.extraValidate) — lớp ONLINE đã kết thúc thì tài liệu không còn khoá được ai nữa
// nên không cần chặn.
// POST /api/records/trainingDocuments/:id/edit (10/2026 — thêm nút "✏️ Sửa", trước đây chỉ có Xoá) — sửa
// PHẦN METADATA (tên/loại đào tạo/Bắt Buộc Hoàn Thành/Chương Trình gắn kèm + link+thời lượng nếu là
// VIDEO), CỐ Ý KHÔNG cho đổi docType trực tiếp (xem chú thích đầy đủ tại editTrainingDocument(),
// lib/recordActions.js). Đọc kèm trainingCourses (kiểm tra courseId mới nếu có đổi).
// 🔄 "Thay Thế Tệp" (12/2026): khi payload.replaceFile === true, editTrainingDocument() đã gán
// fileUrl/fileName/fileType/thumbnail MỚI + xoá sạch trainingDocumentProgress cũ — 2 việc CÒN LẠI chỉ
// route này (có quyền truy cập hệ thống tệp + DB owner-check) mới làm được:
//  1. assertPayloadFileUrlsOwnedByUser() — mirror ĐÚNG khuôn 20+ route "Sửa" khác nhận fileUrl từ
//     client (chặn giả mạo fileUrl/thumbnailUrl của người khác), exemptFileUrls giữ nguyên tệp CŨ (nếu
//     người dùng KHÔNG thay thế lần này, fileUrl/thumbnailUrl không đổi nên không cần soát lại).
//  2. Tính lại SỐ TRANG THẬT của PDF mới (mirror ĐÚNG khuôn lúc Tạo Mới ở routes/create.js — cùng lý do
//     dùng `ignoreEncryption: true`) — editTrainingDocument() chỉ reset pageCount về null vì KHÔNG có
//     quyền truy cập hệ thống tệp.
router.post('/trainingDocuments/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    appData.trainingCourses = await getAllForCollection('trainingCourses');
    const result = await withLockedRecordForCollection('trainingDocuments', itemId, async (item) => {
      const exemptFileUrls = new Set();
      if (item.fileUrl) exemptFileUrls.add(item.fileUrl);
      if (item.thumbnailUrl) exemptFileUrls.add(item.thumbnailUrl);
      const updated = await recordActions.editTrainingDocument(req.body, freshUser, item, appData);
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.fileUrl, thumbnailUrl: updated.thumbnailUrl }, freshUser, { exemptFileUrls });
      if (req.body?.replaceFile === true && updated.docType === 'DOCUMENT' && /\.pdf$/i.test(updated.fileName || '')) {
        try {
          const fname = parseUploadsFileUrl(updated.fileUrl);
          if (fname) {
            const bytes = fs.readFileSync(path.join(UPLOAD_DIR, fname));
            const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
            updated.pageCount = pdfDoc.getPageCount();
          }
        } catch (err) {
          console.warn(`[trainingDocuments] Không đọc được số trang PDF thật khi Thay Thế Tệp (pageCount giữ null): ${err.message}`);
        }
      }
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingDocuments/${req.params.id}/edit`, err);
  }
});
// LỖI THẬT đã vá (12/2026, phản hồi TRỰC TIẾP người dùng: "đã phân quyền full quyền cho module đào tạo,
// nhưng các bạn không có quyền sửa, không có quyền xóa tài liệu đâu" — rồi xác nhận tiếp "cả quyền xóa
// cho bên đào tạo đó nhá, chung vào quyền người quản lý đào tạo ấy"): 6 route XOÁ danh mục Đào Tạo dưới
// đây (Tài Liệu/Lớp Học/Lộ Trình Thăng Tiến/Ngân Hàng Câu Hỏi/Chương Trình/Lộ Trình Tân Binh) TRƯỚC ĐÂY
// CÙNG dùng chung assertAdminForDelete() — đúng quy ước "quyền xoá tối cao" của cụm Tài liệu/Văn bản
// trình/Hợp đồng/Mua Bán-Sửa Chữa-Đầu Tư/Đăng Ký Xe (xem chú thích assertAdminForDelete() ở trên) — nhưng
// nhóm quyền "🎓 Quản lý Đào Tạo (toàn quyền)" (trainingManage) đã ĐƯỢC QUẢNG CÁO là TOÀN QUYỀN quản lý
// Đào Tạo (SỬA mọi collection này đều dùng ĐÚNG canManageTraining(), xem editTrainingDocument()/
// editOnboardingPath()/editCareerPath() ở lib/recordActions.js), riêng XOÁ lại bị khoá về đúng admin hệ
// thống chung — không khớp kỳ vọng "toàn quyền" của nhóm này. Gộp CHUNG 1 helper
// assertCanDeleteTraining() (trainingManage HOẶC admin) cho cả 6 route — CHỈ áp dụng ĐÚNG 6 route Đào
// Tạo này, KHÔNG đụng assertAdminForDelete() dùng chung cho 4 module khác không liên quan.
//
// CỐ Ý KHÔNG áp dụng cho trainingPlans/:id/delete (ở dưới xa, vẫn admin-only CÓ CHỦ ĐÍCH — xem chú thích
// riêng tại route đó: Kế Hoạch Đào Tạo chỉ là số dự kiến, không có dữ liệu nghiệp vụ nào phụ thuộc vào
// việc nó còn tồn tại hay không, nên giữ nguyên "quyền tối cao" admin-only như trước).
// CỐ Ý KHÔNG mở rộng cho trainingInstruct (giảng viên chỉ quản lý được roster/kết quả của lớp MÌNH được
// gán, xem canManageTrainingClass()) — yêu cầu gốc chỉ nói "quyền quản lý đào tạo" (trainingManage); xoá
// là hành động nặng hơn sửa, giữ đúng ở quyền trainingManage/admin, không nới cho trainingInstruct.
function assertCanDeleteTraining(user) {
  if (!recordActions.canManageTraining(user) && !user.perms?.admin) {
    throw new HttpError(403, 'Bạn không có quyền xóa dữ liệu đào tạo');
  }
}
router.post('/trainingDocuments/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertCanDeleteTraining(freshUser);
    const classes = await getAllForCollection('trainingClasses');
    const referencing = classes.filter(c => {
      if (c.mode !== 'ONLINE') return false;
      const docIds = Array.isArray(c.documentIds) ? c.documentIds : [];
      if (!docIds.includes(itemId)) return false;
      const ended = !!(c.endTime && new Date() > new Date(c.endTime));
      return !ended;
    });
    if (referencing.length) {
      const names = referencing.map(c => c.title || c.code || `#${c.id}`).join(', ');
      throw new HttpError(409, `Không thể xóa tài liệu này vì còn nằm trong giáo trình bắt buộc của ${referencing.length} lớp ONLINE chưa kết thúc (${names}). Vui lòng gỡ tài liệu khỏi các lớp đó trước.`);
    }
    // PHÁT HIỆN mức Thấp (re-audit lần 5, #146 "Xoá lớp/tài liệu đào tạo không kiểm onboardingPaths tham
    // chiếu"): onboardingPaths.stage1DocIds/stage2DocIds (xem normalizeOnboardingPathFields(), lib/
    // createValidation.js — thêm từ đợt "10/2026 sau", KHÁC hẳn requiredCourseIds đã bỏ hẳn trước đó) có
    // thể trỏ tới ĐÚNG tài liệu này — xoá hẳn mà không kiểm để lại tham chiếu mồ côi, lộ trình tân binh
    // "biến mất" tài liệu tham khảo mà không ai biết. Cùng khuôn chặn 409 kiểm tham chiếu đã áp dụng cho
    // trainingClasses ngay trên.
    const onboardingPaths = await getAllForCollection('onboardingPaths');
    const referencingPaths = onboardingPaths.filter(p =>
      (Array.isArray(p.stage1DocIds) && p.stage1DocIds.includes(itemId)) ||
      (Array.isArray(p.stage2DocIds) && p.stage2DocIds.includes(itemId)));
    if (referencingPaths.length) {
      const names = referencingPaths.map(p => p.name || `#${p.id}`).join(', ');
      throw new HttpError(409, `Không thể xóa tài liệu này vì còn gắn kèm trong ${referencingPaths.length} lộ trình đào tạo tân binh (${names}). Vui lòng gỡ tài liệu khỏi lộ trình đó trước.`);
    }
    await deleteRecordForCollection('trainingDocuments', itemId, () => assertCanDeleteTraining(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `trainingDocuments/${req.params.id}/delete`, err);
  }
});
router.post('/trainingClasses/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertCanDeleteTraining(freshUser);
    const regs = await getAllForCollection('trainingRegistrations');
    const referencing = regs.filter(r => r.classId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa lớp học này vì còn ${referencing.length} đăng ký gắn với nó (kể cả đã huỷ/đã có kết quả). Vui lòng xử lý/xoá các đăng ký đó trước.`);
    }
    // PHÁT HIỆN mức Thấp (re-audit lần 5, #146): xem chú thích đầy đủ tại route xoá trainingDocuments ở
    // trên — onboardingPaths.linkedClassId (THAM KHẢO kết quả thi thật ở đúng lớp này, xem module-
    // internalcomms-daotao.js) có thể trỏ tới ĐÚNG lớp này.
    const onboardingPaths = await getAllForCollection('onboardingPaths');
    const referencingPaths = onboardingPaths.filter(p => p.linkedClassId === itemId);
    if (referencingPaths.length) {
      const names = referencingPaths.map(p => p.name || `#${p.id}`).join(', ');
      throw new HttpError(409, `Không thể xóa lớp học này vì còn được liên kết tham khảo trong ${referencingPaths.length} lộ trình đào tạo tân binh (${names}). Vui lòng gỡ liên kết khỏi lộ trình đó trước.`);
    }
    await deleteRecordForCollection('trainingClasses', itemId, () => assertCanDeleteTraining(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/delete`, err);
  }
});
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 9/2026, mức Trung bình — cụm Đào Tạo): 3 route xoá DANH MỤC dưới đây
// (Lộ Trình Thăng Tiến / Ngân Hàng Câu Hỏi / Chương Trình Đào Tạo) trước đây dùng thẳng deleteAdminOnly()
// nên xoá được VÔ ĐIỀU KIỆN dù đang có hồ sơ khác trỏ tới — hậu quả không phải chỉ "mất dữ liệu hiển
// thị" mà là KHOÁ CỨNG luồng nghiệp vụ đang chạy:
//   - xoá 1 bài test đang gán cho lớp (cls.testId) -> route submit-test không tìm thấy đề, học viên
//     không nộp được bài, mà setTrainingRegistrationResult() cũng chặn chấm tay vì cls.testId != null;
//   - xoá 1 chương trình đang là điều kiện bắt buộc của careerPaths/onboardingPaths (requiredCourseIds)
//     -> confirmCareerPathForEmployee()/confirmOnboardingStage() không bao giờ đủ điều kiện xác nhận nữa;
//   - xoá 1 lộ trình thăng tiến đã có mốc xác nhận (careerPathConfirmations.pathId) -> mốc mồ côi.
// Khuôn chặn 409 copy đúng từ /budgetTemplates/:id/delete ở trên (kiểm tham chiếu TRƯỚC khi xoá, thông
// báo nêu rõ số lượng + cách xử lý).
// POST /api/records/careerPaths/:id/edit — sửa 1 Lộ Trình Thăng Tiến đã tạo (tên + stages[]), cùng
// khuôn onboardingPaths/:id/edit ở trên. getAllAppData() đọc sẵn trainingCourses để đối chiếu lại
// requiredCourseIds của stages nếu có đổi (normalizeCareerPathFields()).
router.post('/careerPaths/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const existingConfirmations = await getAllForCollection('careerPathConfirmations');
    const result = await withLockedRecordForCollection('careerPaths', itemId, (item) =>
      recordActions.editCareerPath(req.body, freshUser, item, appData, existingConfirmations));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `careerPaths/${req.params.id}/edit`, err);
  }
});
router.post('/careerPaths/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertCanDeleteTraining(freshUser);
    const confirmations = await getAllForCollection('careerPathConfirmations');
    const referencing = confirmations.filter(c => c.pathId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa lộ trình thăng tiến này vì đã có ${referencing.length} mốc xác nhận hoàn thành của nhân viên gắn với nó. Vui lòng thu hồi các mốc xác nhận đó trước.`);
    }
    await deleteRecordForCollection('careerPaths', itemId, () => assertCanDeleteTraining(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `careerPaths/${req.params.id}/delete`, err);
  }
});
// POST /api/records/trainingTests/:id/edit (10/2026 — thêm nút "✏️ Sửa", trước đây chỉ có Xoá — sửa 1
// câu hỏi/đáp án sai phải xoá tạo lại TOÀN BỘ bài test, mất luôn liên kết trainingClasses.testId đang
// trỏ vào bài test đó) — tái dùng ĐÚNG 1 luật chuẩn hoá/kiểm tra dùng chung với lúc TẠO
// (normalizeTrainingTestFields(), lib/createValidation.js), KHÔNG đổi id (giữ nguyên liên kết).
router.post('/trainingTests/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Cao): sửa bài test TRƯỚC ĐÂY không hề kiểm tra bài test
    // này có đang gán cho lớp nào (trainingClasses.testId) hoặc đã có bài nộp nào (trainingTestSubmissions,
    // kể cả đang PENDING_ESSAY_GRADING chờ chấm Nghị Luận) hay không — sửa cấu trúc câu hỏi/điểm/đáp án
    // đúng giữa lúc đang có bài nộp có thể làm route grade-essay không còn thấy câu ESSAY nào (kẹt vĩnh
    // viễn ở PENDING_ESSAY_GRADING) hoặc tính sai % điểm (totalPoints cũ không khớp cấu trúc câu hỏi mới).
    // Mirror ĐÚNG khuôn route XOÁ cùng collection (chặn khi còn lớp gán).
    //
    // 10/2026 (theo yêu cầu người dùng): "đã có bài nộp" KHÔNG còn chặn cứng nữa — chỉ chặn khi thay đổi
    // thật sự làm SAI LỆCH ĐIỂM ĐÃ CHẤM (xem editTrainingTest()/assertTrainingTestGradingStructureUnchanged(),
    // hasSubmissions truyền xuống để hàm đó tự so sánh cấu trúc cũ/mới). "Còn lớp đang gán" (referencingClasses)
    // VẪN chặn cứng như cũ (KHÔNG đổi) — lớp đang mở cho học viên đăng ký/tự học thì không sửa đề giữa
    // chừng, khác hẳn bài nộp đã chốt điểm chỉ cần giữ nguyên cấu trúc chấm là an toàn.
    const [trainingClasses, trainingTestSubmissions] = await Promise.all([
      getAllForCollection('trainingClasses'),
      getAllForCollection('trainingTestSubmissions')
    ]);
    const referencingClasses = trainingClasses.filter(c => c.testId === itemId);
    if (referencingClasses.length) {
      throw new HttpError(409, `Không thể sửa bài test này vì còn ${referencingClasses.length} lớp học đang gán nó. Vui lòng gỡ bài test khỏi các lớp đó trước (sửa lớp).`);
    }
    const hasSubmissions = trainingTestSubmissions.some(s => s.testId === itemId || (s.attempts || []).some(a => a.testId === itemId));
    const result = await withLockedRecordForCollection('trainingTests', itemId, (item) =>
      recordActions.editTrainingTest(req.body, freshUser, item, appData, hasSubmissions));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingTests/${req.params.id}/edit`, err);
  }
});
router.post('/trainingTests/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertCanDeleteTraining(freshUser);
    const classes = await getAllForCollection('trainingClasses');
    const referencing = classes.filter(c => c.testId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa bài test này vì còn ${referencing.length} lớp học đang gán nó. Vui lòng gỡ bài test khỏi các lớp đó trước (sửa lớp).`);
    }
    await deleteRecordForCollection('trainingTests', itemId, () => assertCanDeleteTraining(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `trainingTests/${req.params.id}/delete`, err);
  }
});
// POST /api/records/trainingCourses/:id/edit (10/2026 — thêm nút "✏️ Sửa", trước đây chỉ có Xoá) — sửa
// tên/loại đào tạo/mô tả 1 Chương Trình đã tạo, KHÔNG đổi id (giữ nguyên liên kết trainingClasses/
// trainingDocuments/trainingPlans.courseId đang trỏ tới), cùng khuôn trainingPlans/:id/edit ở dưới xa
// hơn trong file này.
router.post('/trainingCourses/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('trainingCourses', itemId, (item) =>
      recordActions.editTrainingCourse(req.body, freshUser, item, appData));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingCourses/${req.params.id}/edit`, err);
  }
});
// Đợt 4: trainingCourses — xoá cùng khuôn "xóa = quyền tối cao, chỉ Admin" của mọi collection Đào Tạo
// khác ở trên, BỔ SUNG kiểm tham chiếu (lớp học/kế hoạch đào tạo/lộ trình thăng tiến).
//
// LỖI ĐÃ VÁ (10/2026): bỏ hẳn kiểm tham chiếu onboardingPaths ở đây — Lộ Trình Tân Binh không còn
// tham chiếu trainingCourses nữa (Giai đoạn 1/2 đã đổi sang nội dung nhập tay, xem
// normalizeOnboardingPathFields(), lib/createValidation.js).
router.post('/trainingCourses/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertCanDeleteTraining(freshUser);
    const [classes, plans, careerPaths] = await Promise.all([
      getAllForCollection('trainingClasses'),
      getAllForCollection('trainingPlans'),
      getAllForCollection('careerPaths')
    ]);
    const refs = [];
    const classCount = classes.filter(c => c.courseId === itemId).length;
    if (classCount) refs.push(`${classCount} lớp học`);
    const planCount = plans.filter(p => p.courseId === itemId).length;
    if (planCount) refs.push(`${planCount} dòng kế hoạch đào tạo`);
    const careerCount = careerPaths.filter(p => (Array.isArray(p.stages) ? p.stages : [])
      .some(s => (Array.isArray(s?.requiredCourseIds) ? s.requiredCourseIds : []).includes(itemId))).length;
    if (careerCount) refs.push(`${careerCount} lộ trình thăng tiến`);
    if (refs.length) {
      throw new HttpError(409, `Không thể xóa chương trình đào tạo này vì đang được ${refs.join(', ')} sử dụng. Vui lòng gỡ/đổi chương trình ở các hồ sơ đó trước.`);
    }
    await deleteRecordForCollection('trainingCourses', itemId, () => assertCanDeleteTraining(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `trainingCourses/${req.params.id}/delete`, err);
  }
});

// POST /api/records/trainingPlans/:id/edit (Đợt 5: Kế Hoạch Đào Tạo) — sửa 1 dòng kế hoạch đã lập. Đọc
// kèm appData (depts/stores có sẵn, dùng để kiểm tra targetDept) + trainingCourses (kiểm tra courseId
// mới nếu có đổi) TRƯỚC khi khoá đúng 1 dòng trainingPlans để sửa — cùng khuôn trainingClasses/:id/edit
// ở dưới xa hơn trong file này.
router.post('/trainingPlans/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    appData.trainingCourses = await getAllForCollection('trainingCourses');
    const result = await withLockedRecordForCollection('trainingPlans', itemId, (item) =>
      recordActions.editTrainingPlan(req.body, freshUser, item, appData));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingPlans/${req.params.id}/edit`, err);
  }
});
// Xoá kế hoạch — cùng khuôn "xóa = quyền tối cao, chỉ Admin" như trainingCourses ở trên (KHÔNG chỉ
// trainingManage — số thực tế đối chiếu vẫn tính sống từ trainingClasses/trainingRegistrations, không
// phụ thuộc gì vào việc kế hoạch còn tồn tại hay không, nên xoá nhầm không làm mất dữ liệu đã phát sinh).
router.post('/trainingPlans/:id/delete', (req, res) => deleteAdminOnly(req, res, 'trainingPlans'));

// ===================== ĐÀO TẠO TÂN BINH =====================
// POST /api/records/onboardingPaths/:id/edit — sửa 1 Lộ Trình đã tạo.
//
// LỖI ĐÃ VÁ (10/2026): trước đây phải tự đọc thêm trainingCourses (MIGRATED_COLLECTION) rồi gắn vào
// appData để normalizeOnboardingPathFields() kiểm tra stage{1,2}RequiredCourseIds — nay Giai đoạn 1/2
// đã đổi hẳn sang nội dung nhập tay (stage1Criteria/stage2Criteria), không còn tham chiếu
// trainingCourses nữa nên bỏ hẳn bước đọc/gắn appData này.
// Đợt sau (10/2026): đọc LẠI appData (getAllAppData(), toàn bộ dataset — KHÔNG lặp lại việc tự ghép
// riêng 1 collection như trainingCourses cũ) để normalizeOnboardingPathFields() xác minh
// stage1DocIds/stage2DocIds (trainingDocuments) và linkedClassId (trainingClasses) mới thêm — 2 tham
// chiếu này khác hẳn bản chất courseId đã bỏ, xem chú thích đầy đủ ở lib/createValidation.js.
router.post('/onboardingPaths/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('onboardingPaths', itemId, (item) =>
      recordActions.editOnboardingPath(req.body, freshUser, item, appData));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `onboardingPaths/${req.params.id}/edit`, err);
  }
});
// Xoá Lộ Trình — "xóa = quyền tối cao, chỉ Admin" như mọi catalog Đào Tạo khác ở trên.
//
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): trước đây xoá được VÔ ĐIỀU
// KIỆN, chỉ chấp nhận "đánh đổi" là các onboardingProgress đang theo lộ trình đó mất tham chiếu gốc —
// lộ trình bị xoá thì MỌI hồ sơ tân binh đang dở dang theo lộ trình đó KẸT VĨNH VIỄN, không xác nhận
// tiếp giai đoạn nào được nữa (không có đường sửa/chuyển lộ trình khác). Chặn xoá khi còn hồ sơ tham
// chiếu, đúng khuôn budgetTemplates ở trên (409 kèm số lượng, để admin tự xử lý các hồ sơ đó trước).
router.post('/onboardingPaths/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertCanDeleteTraining(freshUser);
    const progressList = await getAllForCollection('onboardingProgress');
    const referencing = progressList.filter(p => Number(p.pathId) === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xoá lộ trình này vì còn ${referencing.length} hồ sơ Đào Tạo Tân Binh đang theo lộ trình (xoá đi sẽ khiến các hồ sơ đó không xác nhận tiếp giai đoạn nào được nữa). Vui lòng xử lý/xoá các hồ sơ liên quan trước.`);
    }
    await deleteRecordForCollection('onboardingPaths', itemId, () => assertCanDeleteTraining(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `onboardingPaths/${req.params.id}/delete`, err);
  }
});

// POST /api/records/onboardingProgress/:id/confirm-stage — Nhân Sự (trainingManage/admin) xác nhận nhân
// viên đã hoàn thành Giai đoạn 1/2 (Đợt 8). Kết quả ghi THẲNG vào đúng 1 dòng onboardingProgress đang
// khoá, không cần insert thêm collection phụ nào khác.
//
// LỖI ĐÃ VÁ (10/2026): trước đây còn đọc kèm trainingRegistrations/trainingClasses để tra "đã Đạt đủ
// chương trình bắt buộc của giai đoạn chưa" (stage{1,2}RequiredCourseIds) — Giai đoạn 1/2 giờ là nội
// dung nhập tay (stage1Criteria/stage2Criteria), Nhân Sự tự theo dõi thực tế rồi xác nhận, không còn
// đối chiếu gì với trainingClasses/trainingRegistrations nữa nên bỏ hẳn 2 lượt đọc này.
router.post('/onboardingProgress/:id/confirm-stage', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const paths = await getAllForCollection('onboardingPaths');
    const result = await withLockedRecordForCollection('onboardingProgress', itemId, (item) => {
      const path = paths.find(p => p.id === item.pathId);
      return recordActions.confirmOnboardingStage(req.body, freshUser, item, path);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `onboardingProgress/${req.params.id}/confirm-stage`, err);
  }
});
// POST /api/records/onboardingProgress/:id/evaluate-stage3 — quản lý CÙNG phòng ban/siêu thị với nhân
// viên được phân công (onboardingEvaluate) đánh giá Giai đoạn 3. Cần req.allUsers (dept THẬT hiện tại
// của nhân viên, đọc sống — xem canEvaluateOnboardingStage3(), lib/recordActions.js) — getFreshUser() đã
// có sẵn từ requireAuth, không cần đọc DB thêm lần nào nữa.
router.post('/onboardingProgress/:id/evaluate-stage3', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('onboardingProgress', itemId, (item) =>
      recordActions.evaluateOnboardingStage3(req.body, freshUser, item, users));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `onboardingProgress/${req.params.id}/evaluate-stage3`, err);
  }
});
// POST /api/records/onboardingProgress/:id/reevaluate-stage3 (9/2026, vá đợt audit chuyên sâu) — đánh
// giá LẠI 1 Giai đoạn 3 đã "Không đạt" (ngõ cụt vĩnh viễn trước đây: không cấp được chứng chỉ, cũng
// không có đường đánh giá lại). Cùng gác quyền + cùng tham số với route evaluate-stage3 ngay trên, chỉ
// khác mutator (xem reevaluateOnboardingStage3(), lib/recordActions.js).
router.post('/onboardingProgress/:id/reevaluate-stage3', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('onboardingProgress', itemId, (item) =>
      recordActions.reevaluateOnboardingStage3(req.body, freshUser, item, users));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `onboardingProgress/${req.params.id}/reevaluate-stage3`, err);
  }
});
// POST /api/records/onboardingProgress/:id/issue-certificate — trainingManage/admin cấp Chứng Chỉ Hoàn
// Thành sau khi cả 3 giai đoạn đã Đạt. Server CHỈ đánh dấu certificateIssued/issuedAt/issuedBy — PDF
// dựng lại hoàn toàn ở client (xem lib/recordActions.js issueOnboardingCertificate()).
router.post('/onboardingProgress/:id/issue-certificate', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('onboardingProgress', itemId, (item) =>
      recordActions.issueOnboardingCertificate(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `onboardingProgress/${req.params.id}/issue-certificate`, err);
  }
});
// Xoá 1 dòng Phân Công — cùng khuôn "xóa = quyền tối cao, chỉ Admin" như mọi collection Đào Tạo khác.
router.post('/onboardingProgress/:id/delete', (req, res) => deleteAdminOnly(req, res, 'onboardingProgress'));

async function withTrainingRegAction(req, res, action, mutator) {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('trainingRegistrations', itemId, (item) => mutator(req.body, freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingRegistrations/${req.params.id}/${action}`, err);
  }
}
router.post('/trainingRegistrations/:id/cancel', (req, res) =>
  withTrainingRegAction(req, res, 'cancel', recordActions.cancelTrainingRegistration));
// Đợt 9 — duyệt/từ chối yêu cầu huỷ (chỉ trainingManage/admin, gác ngay trong
// approveCancelTrainingRegistration()/rejectCancelTrainingRegistration() — không cần đọc kèm
// trainingClasses nên dùng chung được withTrainingRegAction() như 'cancel' ở trên).
router.post('/trainingRegistrations/:id/approve-cancel', (req, res) =>
  withTrainingRegAction(req, res, 'approve-cancel', recordActions.approveCancelTrainingRegistration));
router.post('/trainingRegistrations/:id/reject-cancel', (req, res) =>
  withTrainingRegAction(req, res, 'reject-cancel', recordActions.rejectCancelTrainingRegistration));
// Loại học viên đăng ký nhầm khỏi lớp (v33.75). Cùng khoá lớp với tự đăng ký và thêm hàng loạt.
router.post('/trainingRegistrations/:id/remove', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const found = (await getAllForCollection('trainingRegistrations')).find(r => r.id === itemId);
    if (!found) throw new HttpError(404, 'Không tìm thấy đăng ký');
    const out = await withAppLock(`training_registration:${found.classId}`, async () => {
      const item = await withLockedRecordForCollection('trainingRegistrations', itemId, (it) => recordActions.removeTrainingRegistration(req.body, freshUser, it));
      const cls = (await getAllForCollection('trainingClasses')).find(c => c.id === item.classId);
      // Danh sách chỉ còn đúng người này thì giữ nguyên: danh sách rỗng nghĩa là mở cho mọi người. Người bị loại vẫn bị chặn theo removed.block.
      if (!item.removed.block || !cls || !(cls.inviteList || []).some(u => u !== item.creator) || !cls.inviteList.includes(item.creator)) return { item };
      const updated = await withLockedRecordForCollection('trainingClasses', cls.id, (c) => { const left = (c.inviteList || []).filter(u => u !== item.creator); if (left.length) c.inviteList = left; return c; });
      return { item, cls: updated };
    });
    notifyUsers([out.item.creator], 'TRAINING', 'Bạn được đưa ra khỏi lớp học', `Lớp ${out.item.className || out.item.classCode || ''}. Lý do: ${out.item.removed.reason}. Người thực hiện: ${freshUser.name || freshUser.username}.`, '/tab/internal').catch(e => console.error('⛔ [Đào Tạo] Không gửi được thông báo loại khỏi lớp:', e.message));
    res.json({ ok: true, ...out });
  } catch (err) {
    handleError(res, `trainingRegistrations/${req.params.id}/remove`, err);
  }
});

// Đợt 9 — đánh dấu đã xem 1 tài liệu giáo trình bắt buộc (lớp ONLINE) — cần đọc kèm trainingClasses để
// biết cls.documentIds (danh sách tài liệu bắt buộc thật sự của lớp), không dùng chung được
// withTrainingRegAction() ở trên (không có cls sẵn), cùng lý do set-result ngay dưới đây.
router.post('/trainingRegistrations/:id/mark-document-viewed', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const regs = await getAllForCollection('trainingRegistrations');
    const reg = regs.find(r => r.id === itemId);
    if (!reg) throw new HttpError(404, 'Không tìm thấy đăng ký');
    const classes = await getAllForCollection('trainingClasses');
    const cls = classes.find(c => c.id === reg.classId);
    const result = await withLockedRecordForCollection('trainingRegistrations', itemId, (item) =>
      recordActions.markTrainingDocumentViewed(req.body, freshUser, item, cls));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingRegistrations/${req.params.id}/mark-document-viewed`, err);
  }
});

// "Bắt Buộc Hoàn Thành" có logic thật (video/PDF) — POST /api/records/trainingDocuments/:id/track-progress.
// Bất kỳ ai đã đăng nhập cũng gọi được (trainingDocuments công khai toàn công ty, cùng tinh thần
// mark-document-viewed ở trên) — route TỰ suy ra "kind" (VIDEO/PDF) từ doc.docType thật, KHÔNG tin
// payload.kind client gửi (chặn 1 request tự soạn báo khống "đã xem hết PDF" cho 1 tài liệu video, hay
// ngược lại). Khoá theo docId+username TRONG SUỐT đọc-hợp nhất-ghi (video/PDF poll tiến độ mỗi vài giây,
// cùng 1 người có thể gửi gần như đồng thời — cùng lý do training_test_submission ở submit-test).
router.post('/trainingDocuments/:id/track-progress', async (req, res) => {
  const docId = Number(req.params.id);
  if (!Number.isFinite(docId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withAppLock(`training_doc_progress:${docId}:${freshUser.username}`, async () => {
      const docs = await getAllForCollection('trainingDocuments');
      const doc = docs.find(d => d.id === docId);
      if (!doc) throw new HttpError(404, 'Không tìm thấy tài liệu');
      const isPdfDoc = doc.docType === 'DOCUMENT' && /\.pdf$/i.test(doc.fileName || '');
      if (doc.docType !== 'VIDEO' && !isPdfDoc) {
        throw new HttpError(400, 'Tài liệu này không thuộc loại được theo dõi tiến độ (chỉ video/PDF)');
      }
      const kind = doc.docType === 'VIDEO' ? 'VIDEO' : 'PDF';

      const progressList = await getAllForCollection('trainingDocumentProgress');
      const existing = progressList.find(p => p.docId === docId && p.username === freshUser.username);
      // LỖI ĐÃ VÁ (rà soát chuyên sâu vòng 2, 9/2026, phát hiện #7 cụm Truyền Thông Nội Bộ/Đào Tạo):
      // trước đây durationSeconds/pageCount (MẪU SỐ hoàn thành) lấy nguyên từ req.body — request giả
      // {furthestSeconds:1, durationSeconds:1} hoàn tất ngay. Ép LUÔN 2 field này về đúng giá trị THẬT đã
      // chốt sẵn trên bản ghi trainingDocuments (durationSeconds: trainingManage/admin nhập tay lúc thêm
      // VIDEO; pageCount: server tự tính bằng pdf-lib lúc tải PDF lên, xem createValidation.js/
      // routes/create.js) — payload người xem CHỈ còn được dùng làm TIẾN ĐỘ (furthestSeconds/viewedPages),
      // không còn ảnh hưởng gì tới mẫu số nữa.
      const trustedPayload = { ...req.body, kind, durationSeconds: doc.durationSeconds, pageCount: doc.pageCount };
      const { fields, completedNow } = recordActions.computeTrainingDocumentProgressUpdate(existing, trustedPayload);

      const progressRow = existing
        ? await withLockedRecordForCollection('trainingDocumentProgress', existing.id, (item) => Object.assign(item, fields))
        : await insertRecord('trainingDocumentProgress', {
            id: Date.now(), docId, username: freshUser.username, name: freshUser.name, dept: freshUser.dept, ...fields
          });

      // Hoàn thành LẦN ĐẦU (completedNow) -> tự động đánh dấu "đã xem" cho MỌI đăng ký (lớp ONLINE) đang
      // coi tài liệu này là giáo trình bắt buộc — thay hẳn cú click thủ công của
      // markTrainingDocumentViewed() cho đúng 2 loại có tín hiệu khách quan này (KHÔNG đổi gì ở hàm đó —
      // IMAGE/tài liệu không phải PDF vẫn dùng cú click thủ công như trước).
      const updatedRegistrations = [];
      if (completedNow) {
        const classes = await getAllForCollection('trainingClasses');
        const relevantClassIds = new Set(classes
          .filter(c => c.mode === 'ONLINE' && Array.isArray(c.documentIds) && c.documentIds.includes(docId))
          .map(c => c.id));
        if (relevantClassIds.size) {
          const regs = await getAllForCollection('trainingRegistrations');
          const myRegs = regs.filter(r => r.creator === freshUser.username && r.result !== 'CANCELLED' && relevantClassIds.has(r.classId));
          for (const reg of myRegs) {
            const cls = classes.find(c => c.id === reg.classId);
            const updatedReg = await withLockedRecordForCollection('trainingRegistrations', reg.id, (item) =>
              recordActions.markTrainingDocumentViewed({ documentId: docId }, freshUser, item, cls));
            updatedRegistrations.push(updatedReg);
          }
        }
      }

      return { progress: progressRow, updatedRegistrations };
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handleError(res, `trainingDocuments/${req.params.id}/track-progress`, err);
  }
});

// set-result (Đợt 3) cần đọc kèm trainingClasses — quyền ghi giờ so theo canManageTrainingClass()
// (trainingManage quản lý MỌI lớp, trainingInstruct chỉ đúng lớp mình được gán làm giảng viên, xem
// lib/recordActions.js), không còn so trực tiếp reg.classCreator như trước Đợt 3 nên không dùng chung
// được withTrainingRegAction() ở trên nữa (không có cls sẵn).
router.post('/trainingRegistrations/:id/set-result', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const regs = await getAllForCollection('trainingRegistrations');
    const reg = regs.find(r => r.id === itemId);
    if (!reg) throw new HttpError(404, 'Không tìm thấy đăng ký');
    const classes = await getAllForCollection('trainingClasses');
    const cls = classes.find(c => c.id === reg.classId);
    if (!cls) throw new HttpError(404, 'Không tìm thấy lớp học của đăng ký này');
    const result = await withLockedRecordForCollection('trainingRegistrations', itemId, (item) =>
      recordActions.setTrainingRegistrationResult(req.body, freshUser, item, cls));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingRegistrations/${req.params.id}/set-result`, err);
  }
});

// Bài thi quá giờ hoặc không rõ giờ bắt đầu: người quản lý lớp công nhận hay không công nhận (v33.24).
router.post('/trainingRegistrations/:id/review-time', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req), reg = (await getAllForCollection('trainingRegistrations')).find(r => r.id === itemId), cls = reg && (await getAllForCollection('trainingClasses')).find(c => c.id === reg.classId);
    if (!cls) throw new HttpError(404, 'Không tìm thấy đăng ký hoặc lớp học');
    res.json({ ok: true, item: await withLockedRecordForCollection('trainingRegistrations', itemId, (item) => recordActions.reviewTrainingTime(req.body, freshUser, item, cls)) });
  } catch (err) { handleError(res, `trainingRegistrations/${req.params.id}/review-time`, err); }
});

// POST /api/records/trainingClasses/:id/bulk-register — nhân sự (người tạo lớp) hoặc Admin thêm HÀNG
// LOẠT học viên vào 1 lớp cùng lúc (dropdown chọn từng người, hoặc theo danh sách đọc từ file Excel —
// cả 2 cách client đều gửi lên đúng { usernames: [...] }). Khoá theo classId trong SUỐT lúc đọc-kiểm
// tra-ghi (khác withLockedRecordForCollection chỉ khoá đúng 1 dòng) vì ở đây ghi NHIỀU bản ghi mới cùng
// lúc, cần đọc "ảnh chụp" trainingRegistrations hiện có ổn định suốt quá trình kiểm tra trùng/còn chỗ.
// LỖI ĐÃ VÁ (rà soát chuyên sâu Truyền Thông Nội Bộ, 9/2026): trước đây dùng khoá RIÊNG
// `training_class_roster:<id>` — khác hẳn namespace `training_registration:<id>` mà luồng học viên TỰ
// đăng ký dùng (lib/createValidation.js, getLockKey của trainingRegistrations — đã có comment giải
// thích rõ đây là fix cho race "2 người cùng giữ chỗ trống cuối cùng"). withAppLock() chỉ loại trừ lẫn
// nhau giữa các request dùng CÙNG 1 chuỗi khoá — 2 namespace khác tên khiến "1 học viên tự đăng ký" và
// "HR bấm Thêm Học Viên hàng loạt" chạy gần như đồng thời vào đúng lớp gần đầy hoàn toàn KHÔNG loại trừ
// nhau, lớp có thể vượt sĩ số dù capacity đã cấu hình. Đổi về ĐÚNG CÙNG namespace để 2 luồng ghi cùng 1
// tài nguyên (số đăng ký active của classId) luôn xếp hàng chờ chung 1 khoá.
router.post('/trainingClasses/:id/bulk-register', async (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isFinite(classId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withAppLock(`training_registration:${classId}`, async () => {
      const classes = await getAllForCollection('trainingClasses');
      const cls = classes.find(c => c.id === classId);
      if (!cls) throw new HttpError(404, 'Không tìm thấy lớp học');
      const existingRegs = await getAllForCollection('trainingRegistrations');
      const { added, skipped } = recordActions.bulkRegisterTrainingClass(req.body, freshUser, cls, existingRegs, users);
      const inviteList = recordActions.inviteListAfterRoster(cls, existingRegs, added, req.body?.restrict === true);
      const inserted = [], updatedCls = inviteList ? await withLockedRecordForCollection('trainingClasses', classId, (c) => { c.inviteList = inviteList; return c; }) : null;
      for (let i = 0; i < added.length; i++) {
        inserted.push(await insertRecord('trainingRegistrations', { ...added[i], id: Date.now() + i }));
      }
      // Tự động "Phân Công" Lộ Trình Tân Binh cho từng học viên vừa thêm (12/2026) — xem chú thích đầy
      // đủ ở autoAssignOnboardingProgressForClassRegistration() (lib/recordActions.js). Chỉ đọc
      // onboardingPaths 1 LẦN DUY NHẤT cho cả lượt thêm hàng loạt (không đổi trong lúc vòng lặp chạy).
      if (inserted.length) {
        const onboardingPaths = await getAllForCollection('onboardingPaths');
        for (const reg of inserted) {
          // Phòng vệ KÉP (agent review độc lập khuyến nghị, 12/2026) — xem chú thích tương ứng ở
          // routes/create.js. inserted[] (học viên vừa thêm) đã ghi xong DB ở trên rồi, tuyệt đối không
          // để lỗi ở bước tự động PHỤ này làm hỏng response thành công của việc thêm học viên hàng loạt.
          try {
            await recordActions.autoAssignOnboardingProgressForClassRegistration(cls, reg.creator, { onboardingPaths, users });
          } catch (err) {
            console.error(`[bulk-register] autoAssignOnboardingProgressForClassRegistration lỗi cho ${reg.creator} (đã nuốt):`, err.message);
          }
        }
      }
      return { added: inserted, skipped, ...(updatedCls && { cls: updatedCls }) };
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/bulk-register`, err);
  }
});

// POST /api/records/trainingClasses/all/actual-hours (v33.77) — khai Giờ Học Thực Tế cho nhiều lớp Online một lần, kể cả lớp đã đóng.
router.post('/trainingClasses/all/actual-hours', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    const hours = readHoursBatch(req.body, freshUser, await getAllForCollection('trainingClasses')), items = [];
    let lastErr = null;
    // Từng lớp ghi riêng: một lớp lỗi thì các lớp khác vẫn lưu, màn hình báo số lớp chưa lưu.
    for (const [id, actualHours] of hours) {
      try { await withLockedRecordForCollection('trainingClasses', id, (c) => { c.actualHours = actualHours; return c; }); items.push({ id, actualHours }); } catch (err) { lastErr = err; console.error(`trainingClasses/all/actual-hours: lớp ${id} —`, err.message); }
    }
    if (!items.length) throw lastErr || new HttpError(404, 'Các lớp này không còn tồn tại. Vui lòng tải lại trang');
    res.json({ ok: true, items });
  } catch (err) {
    handleError(res, 'trainingClasses/all/actual-hours', err);
  }
});

// POST /api/records/trainingClasses/:id/edit (Đợt 3) — sửa nội dung/lịch lớp học đã tạo. Đọc kèm
// trainingTests (kiểm tra testId mới nếu có đổi, cùng lý do routes/create.js) + req.allUsers (resolve
// lại instructorUsername nếu có đổi giảng viên) + trainingCourses (Đợt 4: kiểm tra courseId mới nếu có
// đổi) TRƯỚC khi khoá đúng 1 dòng trainingClasses để sửa.
router.post('/trainingClasses/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const tests = await getAllForCollection('trainingTests');
    const courses = await getAllForCollection('trainingCourses');
    const existingRegs = await getAllForCollection('trainingRegistrations');
    const result = await withLockedRecordForCollection('trainingClasses', itemId, (item) =>
      recordActions.editTrainingClass(req.body, freshUser, item, tests, users, courses, existingRegs));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/edit`, err);
  }
});

// POST /api/records/trainingClasses/:id/start-session và .../end-session (Đợt 3) — vòng đời trạng thái
// buổi học THỦ CÔNG cho lớp OFFLINE ("Bắt Đầu Lớp"/"Kết Thúc Lớp"), KHÁC hẳn "status" (còn mở/đóng đăng
// ký). Lớp ONLINE không có 2 action này (tính sống theo giờ, xem createValidation.js/index.html).
router.post('/trainingClasses/:id/start-session', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('trainingClasses', itemId, (item) =>
      recordActions.startOfflineTrainingClass(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/start-session`, err);
  }
});
router.post('/trainingClasses/:id/end-session', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('trainingClasses', itemId, (item) =>
      recordActions.endOfflineTrainingClass(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/end-session`, err);
  }
});

// POST /api/records/trainingClasses/:id/close-registration và .../reopen-registration (9/2026, vá đợt
// audit chuyên sâu) — đổi cls.status OPEN <-> CLOSED ("còn nhận đăng ký hay không"), KHÁC hẳn 2 route
// start-session/end-session ngay trên (vòng đời BUỔI HỌC của lớp OFFLINE). Trước đây status gán cứng
// 'OPEN' lúc tạo và không có đường đổi, khiến 2 nhánh chặn "Lớp học này đã đóng đăng ký" trong
// createValidation.js/bulkRegisterTrainingClass() là code chết. Gác quyền ngay trong mutator
// (canManageTrainingClass) nên dùng chung khuôn withLockedRecordForCollection như 2 route kia.
router.post('/trainingClasses/:id/close-registration', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('trainingClasses', itemId, (item) =>
      recordActions.closeTrainingClassRegistration(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/close-registration`, err);
  }
});
router.post('/trainingClasses/:id/reopen-registration', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('trainingClasses', itemId, (item) =>
      recordActions.reopenTrainingClassRegistration(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/reopen-registration`, err);
  }
});

// POST /api/records/trainingClasses/:id/start-test — học viên MỞ đề (client gọi ngay trong
// openTakeTestModal(), public/index.html): ghi mốc bắt đầu Ở SERVER lên đúng dòng đăng ký của người đó
// để submit-test bên dưới đối chiếu được thời gian làm bài thật, thay vì chỉ tin đồng hồ đếm ngược ở
// client (xem startTrainingTestAttempt() ở lib/recordActions.js). Chỉ ghi LẦN ĐẦU, mở lại không làm mới.
router.post('/trainingClasses/:id/start-test', async (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isFinite(classId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const classes = await getAllForCollection('trainingClasses');
    const cls = classes.find(c => c.id === classId);
    if (!cls) throw new HttpError(404, 'Không tìm thấy lớp học');
    if (cls.testId == null) throw new HttpError(400, 'Lớp học này chưa được gán bài test');

    const regs = await getAllForCollection('trainingRegistrations');
    const reg = regs.find(r => r.classId === classId && r.creator === freshUser.username && r.result !== 'CANCELLED');
    if (!reg) throw new HttpError(403, 'Bạn chưa đăng ký lớp học này nên không thể làm bài test');

    const last = (await getAllForCollection('trainingTestSubmissions')).find(s => s.classId === classId && s.username === freshUser.username);
    // Bài đã nộp mà kết quả chưa vào đăng ký thì ghi bù trước. fixOnly: màn hình chỉ nhờ ghi bù, học viên chưa bấm làm bài nên không ghi giờ.
    const result = await withLockedRecordForCollection('trainingRegistrations', reg.id, (item) => {
      if (last && last.gradingStatus !== 'PENDING_ESSAY_GRADING' && recordActions.resultBehind(item, last)) recordActions.applySubmissionResult(item, last);
      return req.body?.fixOnly === true ? item : recordActions.startTrainingTestAttempt(freshUser, item, last);
    });
    res.json({ ok: true, item: result, employeeCode: await trainingEmployeeCode(freshUser.username) });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/start-test`, err);
  }
});

// Mã nhân viên để ghi rõ đang làm bài, đã nộp bài với tên ai. Không tra được thì bỏ trống, không làm hỏng việc làm bài, nộp bài.
async function trainingEmployeeCode(username) {
  try { return (await getAppDataValueCached('employeeProfiles')).find(p => p.username === username)?.employeeCode || null; } catch (err) { console.warn('[training-test] Không tra được mã nhân viên:', err.message); return null; }
}

// Mã nhân viên của chính người đang đăng nhập, cho bước hỏi đúng người trước khi mở bài test (v33.83). Không ghi gì, chưa tính giờ làm bài.
router.get('/trainingClasses/all/my-code', async (req, res) => {
  try { const { freshUser } = await getFreshUser(req); res.json({ employeeCode: await trainingEmployeeCode(freshUser.username) }); } catch (err) { handleError(res, 'trainingClasses/all/my-code', err); }
});

// POST /api/records/trainingClasses/:id/submit-test — nộp bài test của lớp học (đăng nhập bắt buộc qua
// requireAuth ở đầu file, đúng yêu cầu "cần đăng nhập để tránh làm hộ"). Khoá theo classId+username
// TRONG SUỐT lúc đọc-kiểm tra-chấm-ghi (đọc trainingTestSubmissions để chặn nộp lần 2, đọc/khoá riêng
// đúng 1 dòng trainingRegistrations để ghi kết quả) — chặn đúng race 2 request nộp bài cùng lúc của
// CHÍNH người đó (vd double-click nút Nộp Bài).
router.post('/trainingClasses/:id/submit-test', async (req, res) => {
  const classId = Number(req.params.id);
  if (!Number.isFinite(classId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withAppLock(`training_test_submission:${classId}:${freshUser.username}`, async () => {
      const classes = await getAllForCollection('trainingClasses');
      const cls = classes.find(c => c.id === classId);
      if (!cls) throw new HttpError(404, 'Không tìm thấy lớp học');
      if (cls.testId == null) throw new HttpError(400, 'Lớp học này chưa được gán bài test');

      const tests = await getAllForCollection('trainingTests');
      const test = tests.find(t => t.id === cls.testId);
      if (!test) throw new HttpError(404, 'Không tìm thấy bài test được gán cho lớp học này');

      const existingSubs = await getAllForCollection('trainingTestSubmissions');
      const existing = existingSubs.find(s => s.classId === classId && s.username === freshUser.username);

      const regs = await getAllForCollection('trainingRegistrations');
      let reg = regs.find(r => r.classId === classId && r.creator === freshUser.username && r.result !== 'CANCELLED');
      if (!reg) throw new HttpError(403, 'Bạn chưa đăng ký lớp học này nên không thể làm bài test');
      if (existing && existing.gradingStatus !== 'PENDING_ESSAY_GRADING' && recordActions.resultBehind(reg, existing)) reg = await withLockedRecordForCollection('trainingRegistrations', reg.id, (item) => recordActions.applySubmissionResult(item, existing));
      // Làm lại (v33.88). attempt: lần thứ mấy theo màn hình; lệch nghĩa là bấm Nộp hai lần hoặc mở ở hai nơi, không được tính thành một lần làm nữa.
      if (existing) {
        const why = recordActions.trainingRetakeBlock(existing, reg); if (why) throw new HttpError(409, why);
        if (Number(req.body?.attempt) !== recordActions.attemptNo(existing) + 1) throw new HttpError(409, 'Bài này đã được nộp trước đó. Vui lòng tải lại trang để xem kết quả');
      } else if (reg.result !== 'REGISTERED') throw new HttpError(409, 'Lớp học này đã có kết quả do giảng viên ghi nên không làm bài test nữa');

      // Đợt 9 — "học xong mới thi", áp dụng khác nhau theo kiểu lớp: OFFLINE phải chờ giảng viên bấm
      // "Kết Thúc Lớp" (cls.sessionState chuyển ENDED, xem endOfflineTrainingClass()). ONLINE phải xem hết
      // giáo trình bắt buộc (cls.documentIds, đánh dấu qua markTrainingDocumentViewed()) nếu lớp có gán
      // giáo trình — lớp không gán giáo trình nào thì không có gì để gác thêm.
      //
      // LỖI ĐÃ VÁ (10/2026, phản ánh người dùng): bản trước (từ đợt rà soát vòng 2, 9/2026) còn bắt buộc
      // nhánh ONLINE phải có VÀ đã qua cls.endTime mới cho nộp bài — nghĩa là dù học viên đã xem xong 100%
      // giáo trình bắt buộc (video 95% + PDF 95%), bài test vẫn bị khoá tới đúng giờ kết thúc LỊCH lớp học
      // mới mở ra, không liên quan gì tới việc đã học xong hay chưa. Bỏ hẳn điều kiện endTime này — nhánh
      // ONLINE giờ CHỈ còn đúng 1 điều kiện: xem hết giáo trình bắt buộc (nếu có) là được thi ngay, không
      // cần đợi tới giờ/ngày nào trong cấu hình lớp.
      if (existing) { /* làm lại: đã học xong từ lần đầu */ } else if (cls.mode === 'OFFLINE') {
        if (cls.sessionState !== 'ENDED') {
          throw new HttpError(409, 'Buổi học chưa kết thúc — giảng viên cần bấm "Kết Thúc Lớp" trước khi học viên làm bài test');
        }
      } else {
        const requiredDocIds = Array.isArray(cls.documentIds) ? cls.documentIds : [];
        const viewedIds = Array.isArray(reg.viewedDocumentIds) ? reg.viewedDocumentIds : [];
        if (requiredDocIds.length && !requiredDocIds.every(id => viewedIds.includes(id))) {
          throw new HttpError(409, 'Bạn cần xem hết tài liệu giáo trình bắt buộc của lớp học trước khi làm bài test');
        }
      }

      const graded = recordActions.gradeTrainingTestSubmission(req.body?.answers, test, cls.passScore);

      // Giới hạn thời gian (cls.testSecondsPerQuestion) — đối chiếu với mốc reg.testStartedAt do route
      // .../start-test ghi lại. CỐ Ý chỉ GẮN CỜ + ghi log, KHÔNG chặn nộp bài: xem giải thích đầy đủ ở
      // evaluateTrainingTestTiming() (lib/recordActions.js) — luồng hợp lệ hiện tại cho phép thoát giữa
      // chừng rồi vào làm lại từ đầu nên chặn cứng sẽ khoá oan học viên làm thật. Bản ghi nộp bài từ nay
      // luôn kèm số giây thực tế để người quản lý đào tạo tự rà.
      const timing = recordActions.evaluateTrainingTestTiming(recordActions.staleStart(existing, reg) ? null : reg, cls, test);
      if (timing?.overTimeLimit) {
        console.warn(`[training-test] Nộp bài QUÁ GIỜ: lớp ${cls.code || cls.id}, người nộp ${freshUser.username}, ` +
          `làm ${timing.elapsedSeconds}s / giới hạn ${timing.limitSeconds}s (+${timing.graceSeconds}s biên)`);
      }

      const submission = {
        id: Date.now(),
        testId: test.id, testTitle: test.title,
        classId: cls.id, className: cls.title, classCode: cls.code,
        username: freshUser.username, name: freshUser.name, dept: freshUser.dept,
        answers: graded.answers, score: graded.score, totalPoints: graded.totalPoints,
        percentage: graded.percentage, passed: graded.passed,
        // gradingStatus (Đợt 10 — câu hỏi Nghị Luận/ESSAY): 'COMPLETE' behaves y hệt trước Đợt 10 (không
        // có câu ESSAY nào — percentage/passed đã chốt ngay ở trên). 'PENDING_ESSAY_GRADING' nghĩa là bài
        // test có ≥1 câu ESSAY CHƯA được chấm tay — percentage/passed ở trên đang là null, KHÔNG được gọi
        // applyAutoGradedTestResult() ngay bên dưới (xem nhánh if), phải chờ
        // POST .../submissions/:id/grade-essay (recordActions.gradeTrainingTestEssayAnswers()) chốt lại.
        gradingStatus: graded.gradingStatus,
        // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): snapshot Điểm Đạt của lớp NGAY LÚC NỘP BÀI — nếu
        // bài có câu Nghị Luận (gradingStatus PENDING_ESSAY_GRADING), gradeTrainingTestEssayAnswers()
        // (chấm SAU, có thể vài ngày) dùng lại ĐÚNG giá trị này thay vì đọc cls.passScore SỐNG tại thời
        // điểm chấm (có thể đã bị sửa giữa chừng, xem lib/recordActions.js).
        passScoreAtSubmit: cls.passScore,
        essayGradedBy: null, essayGradedByName: null, essayGradedAt: null,
        startedAt: timing?.startedAt || null,
        elapsedSeconds: timing ? timing.elapsedSeconds : null,
        timeLimitSeconds: timing ? timing.limitSeconds : null,
        overTimeLimit: timing ? timing.overTimeLimit : null,
        submittedAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      };
      const insertedSubmission = existing
        ? await withLockedRecordForCollection('trainingTestSubmissions', existing.id, (cur) => recordActions.nextTrainingAttempt(cur, submission, reg))
        : await insertRecord('trainingTestSubmissions', submission);
      // Đợt 10 — CHỈ ghi kết quả Đạt/Không Đạt của LỚP HỌC ngay khi bài test KHÔNG có câu Nghị Luận nào
      // (gradingStatus 'COMPLETE', hành vi giữ NGUYÊN 100% như trước tính năng này). Có câu Nghị Luận thì
      // đăng ký (reg) GIỮ NGUYÊN 'REGISTERED' — chưa có kết quả — cho tới khi chấm tay xong (xem route
      // .../submissions/:id/grade-essay bên dưới, gọi applyAutoGradedTestResult() lúc đó).
      const updatedReg = await withLockedRecordForCollection('trainingRegistrations', reg.id, (item) => recordActions.applySubmissionResult(item, insertedSubmission));

      return { submission: recordActions.ownSubmissionView(insertedSubmission), registration: updatedReg };
    });
    res.json({ ok: true, ...result, employeeCode: await trainingEmployeeCode(result.submission.username) });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.id}/submit-test`, err);
  }
});

// POST /api/records/trainingClasses/:classId/submissions/:submissionId/grade-essay — Đợt 10: chấm tay
// PHẦN NGHỊ LUẬN (câu hỏi type ESSAY) của 1 bài đã nộp đang gradingStatus 'PENDING_ESSAY_GRADING' (xem
// gradeTrainingTestSubmission()/gradeTrainingTestEssayAnswers(), lib/recordActions.js). Khoá theo
// submissionId TRONG SUỐT lúc đọc-chấm-ghi (cùng nguyên tắc submit-test ở trên) — chặn race 2 giảng viên
// chấm cùng 1 bài cùng lúc. Body: { essayGrades: [{questionId, pointsAwarded}] } — PHẢI có đủ điểm cho
// MỌI câu ESSAY của bài test trong CÙNG 1 lượt gọi (không cho chấm dở dang, xem hàm mutator).
router.post('/trainingClasses/:classId/submissions/:submissionId/grade-essay', async (req, res) => {
  const classId = Number(req.params.classId);
  const submissionId = Number(req.params.submissionId);
  if (!Number.isFinite(classId) || !Number.isFinite(submissionId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withAppLock(`training_test_essay_grade:${submissionId}`, async () => {
      const classes = await getAllForCollection('trainingClasses');
      const cls = classes.find(c => c.id === classId);
      if (!cls) throw new HttpError(404, 'Không tìm thấy lớp học');

      // LỖI ĐÃ VÁ (rà soát chuyên sâu Truyền Thông Nội Bộ, 9/2026): trước đây tra đề theo cls.testId
      // (đề đang gán CHO LỚP tại thời điểm CHẤM) thay vì sub.testId (đề THẬT SỰ đã gán lúc học viên
      // NỘP BÀI, lưu sẵn trên chính bài nộp) — nếu ai đó đổi đề của lớp SAU khi học viên đã nộp nhưng
      // TRƯỚC khi giảng viên chấm, câu hỏi Nghị Luận tra ra thuộc đề MỚI trong khi câu trả lời
      // (sub.answers[].questionId) là của đề CŨ: hoặc bài nộp kẹt vĩnh viễn ở PENDING_ESSAY_GRADING
      // (đề mới không có câu Nghị Luận nào) hoặc điểm bị cộng sai lệch hoàn toàn theo questionId của đề
      // mới. Tra `tests` sau khi đã khoá đọc được đúng bản ghi nộp bài, dùng ĐÚNG sub.testId.
      const tests = await getAllForCollection('trainingTests');

      const regs = await getAllForCollection('trainingRegistrations'); let reg = null;
      const updatedSubmission = await withLockedRecordForCollection('trainingTestSubmissions', submissionId, (sub) => {
        if (sub.classId !== classId) throw new HttpError(404, 'Bài làm này không thuộc lớp học đang thao tác');
        const test = tests.find(t => t.id === sub.testId);
        if (!test) throw new HttpError(404, 'Không tìm thấy bài test tương ứng với bài làm này (đề có thể đã bị xoá)');
        const graded = recordActions.gradeTrainingTestEssayAnswers(freshUser, sub, test, cls, req.body?.essayGrades);
        // Không còn đăng ký thì không lưu điểm (v33.75): bài vẫn chờ chấm, học viên được thêm lại thì chấm tiếp được.
        reg = regs.find(r => r.classId === classId && r.creator === sub.username && r.result !== 'CANCELLED');
        if (!reg) throw new HttpError(409, 'Học viên này không còn trong lớp nên chưa chấm được. Nếu cần chấm, hãy thêm lại học viên vào lớp trước.');
        if (!recordActions.resultBehind(reg, sub)) throw new HttpError(409, 'Học viên này đã có kết quả từ trước nên không chấm nữa');
        return graded;
      });
      const updatedReg = await withLockedRecordForCollection('trainingRegistrations', reg.id, (item) =>
        recordActions.applySubmissionResult(item, updatedSubmission, { gradedByEssay: { username: freshUser.username, name: freshUser.name } }));

      return { submission: updatedSubmission, registration: updatedReg };
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    handleError(res, `trainingClasses/${req.params.classId}/submissions/${req.params.submissionId}/grade-essay`, err);
  }
});

// ===================== TUYỂN DỤNG (thay thế mục "Khen Thưởng" cũ) =====================
// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Thấp): trước đây dùng thẳng deleteAdminOnly() nên xoá được VÔ
// ĐIỀU KIỆN 1 tin tuyển dụng dù đang có recruitmentReferrals (giới thiệu ứng viên) trỏ jobId vào nó —
// mồ côi dữ liệu (màn Tuyển Dụng không còn tra được tin gốc của các lượt giới thiệu đã có), cùng khuôn
// các route xoá danh mục Đào Tạo/Lộ Trình ở trên (trainingCourses/trainingTests/trainingClasses/
// careerPaths/onboardingPaths).
router.post('/recruitmentJobs/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertRecruitmentJobDeletePermission(freshUser);
    const referrals = await getAllForCollection('recruitmentReferrals');
    const referencing = referrals.filter(r => r.jobId === itemId);
    if (referencing.length) {
      throw new HttpError(409, `Không thể xóa tin tuyển dụng này vì còn ${referencing.length} lượt giới thiệu ứng viên đang gắn với nó. Vui lòng xử lý/xoá các lượt giới thiệu đó trước.`);
    }
    await deleteRecordForCollection('recruitmentJobs', itemId, () => assertRecruitmentJobDeletePermission(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `recruitmentJobs/${req.params.id}/delete`, err);
  }
});

// POST /api/records/recruitmentJobs/:id/edit — sửa nội dung 1 tin tuyển dụng đã đăng (tiêu đề, mô tả,
// yêu cầu, số lượng, hạn nộp...), KHÔNG đụng status/filledBy (giữ nguyên vòng đời OPEN/FILLED/CLOSED
// hiện có — xem editRecruitmentJob() ở recordActions.js).
router.post('/recruitmentJobs/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('recruitmentJobs', itemId, (item) =>
      recordActions.editRecruitmentJob(req.body, freshUser, item, appData));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `recruitmentJobs/${req.params.id}/edit`, err);
  }
});

router.post('/recruitmentJobs/:id/close', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('recruitmentJobs', itemId, (item) =>
      recordActions.closeRecruitmentJob(req.body, freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `recruitmentJobs/${req.params.id}/close`, err);
  }
});

// POST /api/records/recruitmentJobs/:id/pin | /unpin — "🔥 Đẩy ưu tiên"/"Bỏ đẩy ưu tiên" (9/2026), cùng
// khuôn /close ở trên; quyền kiểm ở pinRecruitmentJob()/unpinRecruitmentJob() (canManageRecruitment —
// admin||internalRecruitmentCreate, không có permission key mới). pinnedBy/pinnedAt do server gán.
router.post('/recruitmentJobs/:id/pin', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('recruitmentJobs', itemId, (item) =>
      recordActions.pinRecruitmentJob(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `recruitmentJobs/${req.params.id}/pin`, err);
  }
});

router.post('/recruitmentJobs/:id/unpin', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('recruitmentJobs', itemId, (item) =>
      recordActions.unpinRecruitmentJob(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `recruitmentJobs/${req.params.id}/unpin`, err);
  }
});

// Đợt 2: Bản Tin Tuyển Dụng — "Xác Nhận Đã Tuyển Đủ" (OPEN -> FILLED), cùng khuôn /close ở trên.
router.post('/recruitmentJobs/:id/confirm-filled', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('recruitmentJobs', itemId, (item) =>
      recordActions.confirmRecruitmentJobFilled(req.body, freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `recruitmentJobs/${req.params.id}/confirm-filled`, err);
  }
});

router.post('/recruitmentReferrals/:id/set-status', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('recruitmentReferrals', itemId, (item) =>
      recordActions.setRecruitmentReferralStatus(req.body, freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `recruitmentReferrals/${req.params.id}/set-status`, err);
  }
});

// "Xác nhận" 1 nhân viên hoàn thành 1 CẤP BẬC (stageIndex) của lộ trình thăng tiến (Đợt 7) — cùng khuôn
// /contracts/:id/start-payment ở trên (mutatorFn vừa xác thực (đủ điều kiện PASSED hết các chương trình
// bắt buộc của ĐÚNG cấp bậc này + cấp trước đó đã được xác nhận) vừa trả bản NHÁP, PHẢI insert thêm vào
// collection careerPathConfirmations riêng ngay sau khi khoá careerPaths nhả ra).
router.post('/careerPaths/:id/confirm', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const targetUsername = String(req.body?.username || '').trim();
    const stageIndex = req.body?.stageIndex;
    // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): trước đây `existingConfirmations` đọc 1 LẦN
    // TRƯỚC KHI khoá (chỉ `withLockedRecordForCollection('careerPaths', ...)` khoá đúng 1 dòng catalog —
    // KHÔNG phải tài nguyên đang tranh chấp thật, đó là "đã xác nhận cấp này cho người này chưa" ở
    // collection careerPathConfirmations KHÁC), và bước ghi (`createForCollection`) hoàn toàn không có
    // lock key. 2 request "Xác nhận" gần như đồng thời cho CÙNG path+username+stageIndex đều đọc snapshot
    // "chưa có xác nhận" rồi cùng ghi thành công — tạo 2 bản ghi xác nhận trùng nhau (không có UNIQUE
    // INDEX nào ở DB chặn việc này). Bọc toàn bộ chuỗi đọc-kiểm tra-ghi trong withAppLock() theo đúng
    // path+username+stageIndex, đọc lại existingConfirmations BÊN TRONG khoá.
    const result = await withAppLock(`career_path_confirm:${itemId}:${targetUsername}:${stageIndex}`, async () => {
      const allRegs = await getAllForCollection('trainingRegistrations');
      const existingConfirmations = await getAllForCollection('careerPathConfirmations');
      // Cần tra cứu chéo classId -> courseId (stage.requiredCourseIds trỏ vào chương trình, không phải
      // lớp cụ thể — xem confirmCareerPathForEmployee()).
      const trainingClasses = await getAllForCollection('trainingClasses');
      let draft = null;
      const item = await withLockedRecordForCollection('careerPaths', itemId, (item) => {
        draft = recordActions.confirmCareerPathForEmployee(req.body, freshUser, item, allRegs, existingConfirmations, users, trainingClasses);
        return item;
      });
      const confirmation = await createForCollection('careerPathConfirmations', () => ({ ...draft, id: Date.now() }));
      return { item, confirmation };
    });
    res.json({ ok: true, item: result.item, confirmation: result.confirmation });
  } catch (err) {
    handleError(res, `careerPaths/${req.params.id}/confirm`, err);
  }
});

// POST /api/records/careerPathConfirmations/:id/revoke (9/2026, vá đợt audit chuyên sâu) — "Thu hồi xác
// nhận" 1 mốc Lộ Trình Thăng Tiến đã bấm nhầm (trước đây không có đường lùi nào: không sửa, không xoá,
// và còn chặn luôn việc xác nhận lại đúng người sau đó). Bản ghi đi vào Thùng Rác qua
// deleteRecordForCollection() (khôi phục được + ghi dấu người thu hồi) thay vì xoá hẳn — luật nghiệp vụ
// nằm ở assertCanRevokeCareerPathConfirmation() (lib/recordActions.js).
router.post('/careerPathConfirmations/:id/revoke', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const allConfirmations = await getAllForCollection('careerPathConfirmations');
    await deleteRecordForCollection('careerPathConfirmations', itemId,
      (item) => recordActions.assertCanRevokeCareerPathConfirmation(freshUser, item, allConfirmations),
      { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `careerPathConfirmations/${req.params.id}/revoke`, err);
  }
});

// POST /api/records/vppPeriods/:id/close — người quản lý VPP (hoặc admin) tự kết thúc kỳ sớm.
router.post('/vppPeriods/:id/close', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('vppPeriods', itemId, (item) =>
      recordActions.closeVppPeriod(freshUser, item)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `vppPeriods/${req.params.id}/close`, err);
  }
});

// POST /api/records/vppPeriods/:id/update — Sửa kỳ (chỉ khi ĐANG MỞ, xem recordActions.updateVppPeriod()).
router.post('/vppPeriods/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const formTemplates = await getAppDataValue('formTemplates');
    const result = await withLockedRecordForCollection('vppPeriods', itemId, (item) =>
      recordActions.updateVppPeriod(freshUser, item, req.body || {}, formTemplates)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `vppPeriods/${req.params.id}/update`, err);
  }
});

// POST /api/records/vppPeriods/:id/reopen — Mở lại kỳ ĐÃ ĐÓNG, CHỈ khi còn người đủ điều kiện chưa đăng
// ký (recordActions.reopenVppPeriod() tự tính lại + chặn thật, không chỉ ẩn nút ở UI).
router.post('/vppPeriods/:id/reopen', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const users = (await getAppDataValue('users')) || [];
    const registrations = await getAllForCollection('vppRegistrations');
    const excludedJobTitles = await getAppDataValue('vppExcludedJobTitles');
    const result = await withLockedRecordForCollection('vppPeriods', itemId, (item) =>
      recordActions.reopenVppPeriod(freshUser, item, req.body?.newEndDate, users, registrations, excludedJobTitles)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `vppPeriods/${req.params.id}/reopen`, err);
  }
});

// ===================== "BỔ SUNG" — sửa lại + gửi lại sau khi bị người duyệt yêu cầu bổ sung =====================
// Sau khi người duyệt bấm "Bổ Sung" (POST /api/workflow/<module>/:id/request-changes, xem
// lib/workflowEngine.js), hồ sơ về NHÁP — 4 cặp route dưới đây (update/submit) cùng khuôn
// vppRegistrations/budgetEntries phía dưới, chỉ khác: KHÔNG cần đọc thêm "kỳ" nào (docs/carRegs/
// officeReqs/submissions không có khái niệm kỳ đăng ký).
router.post('/docs/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // appData: chỉ để đối chiếu lại trường bắt buộc của Biểu Mẫu (formTemplates) đúng như lúc TẠO —
    // xem lib/recordActions.js editDocDraft(). Đọc TRƯỚC khi khoá bản ghi (cùng khuôn route
    // /submissions/:id/update bên dưới, không giữ khoá trong lúc chờ I/O khác).
    const appData = await getAllAppData();
    // allDocs — CHỈ dùng để sinh lại code/displayCode khi cat/dept của tài liệu GỐC đổi giá trị (xem
    // chú thích regenerateCode ở editDocDraft(), lib/recordActions.js). withCodeRegenRetry() đọc lại
    // allDocs MỚI nếu lần thử đầu đụng độ mã (xem chú thích tại withCodeRegenRetry() ở đầu file).
    const result = await withCodeRegenRetry(
      () => getAllForCollection('docs'),
      (allDocs) => withLockedRecordForCollection('docs', itemId, async (item) => {
        // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Cao — "giả mạo quyền sở hữu file qua customData"):
        // chỉ kiểm fileUrl, bỏ sót customData (Trường Bổ Sung kiểu Tải Tệp, admin cấu hình được cho MỌI
        // modKey) — mirror ĐÚNG khuôn carRegs/officeReqs/meetings đã vá.
        const exemptFileUrls = new Set(item.fileUrl ? [item.fileUrl] : []);
        collectFileUrlsDeep(item.customData, exemptFileUrls);
        const updated = recordActions.editDocDraft(req.body, freshUser, item, appData, allDocs);
        await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.fileUrl, customData: updated.customData }, freshUser, { exemptFileUrls });
        return updated;
      })
    );
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `docs/${req.params.id}/update`, err); }
});
router.post('/docs/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('docs', itemId, (item) => recordActions.submitDocDraft(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `docs/${req.params.id}/submit`, err); }
});

// "Phát Hành" tài liệu (10/2026, "6-module") — publishDoc()/unpublishDoc() (lib/recordActions.js) tự
// kiểm quyền docPublish + trạng thái APPROVED, xem chú thích đầy đủ ở đó.
// Phạm vi người xem (v33.25, lib/docPublish.js): body.scope không có hoặc { all: true } là toàn công ty.
async function docAudience(req, freshUser) {
  if (!docPublish.canPublish(freshUser)) throw new HttpError(403, 'Bạn không có quyền phát hành tài liệu');
  const appData = await getAllAppData(), byName = new Map((appData.users || []).map(u => [u.username, u]));
  return { scope: docPublish.cleanScope(req.body?.scope, docPublish.directory(appData)), nameOf: (n) => byName.get(n)?.name || n };
}
router.post('/docs/:id/publish-scope', async (req, res) => {
  const itemId = Number(req.params.id); if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req), { scope, nameOf } = await docAudience(req, freshUser);
    const result = await withLockedRecordForCollection('docs', itemId, (item) => recordActions.setDocAudience(freshUser, item, scope, nameOf));
    res.json({ ok: true, item: docPublish.forClient(freshUser, result) });
  } catch (err) { handleError(res, `docs/${req.params.id}/publish-scope`, err); }
});
router.post('/docs/:id/publish', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req), { scope, nameOf } = await docAudience(req, freshUser);
    const target = (await getAllForCollection('docs')).find(d => d.id === itemId);
    if (!target) return res.status(404).json({ error: 'Không tìm thấy tài liệu này' });
    // Khoá theo họ tài liệu: hai người phát hành hai phiên bản cùng lúc thì không để cả hai cùng hiện.
    const { result, replaced } = await withAppLock(`doc_publish:${target.rootDocId ?? target.id}`, async () => {
      const docs = await getAllForCollection('docs');
      const current = docs.find(d => d.id === itemId) || target;
      recordActions.assertNoNewerPublished(current, docs);
      // Lần trước phát hành xong bản mới rồi lỗi giữa chừng, bản cũ chưa ngừng: bấm lại thì làm nốt phần còn thiếu.
      const resume = current.published && docPublish.canPublish(freshUser) && recordActions.olderPublished(current, docs).length > 0;
      const published = resume ? current : await withLockedRecordForCollection('docs', itemId, (item) => recordActions.publishDoc(freshUser, item, scope, nameOf));
      const old = [];
      for (const d of recordActions.olderPublished(published, docs)) {
        try {
          old.push(await withLockedRecordForCollection('docs', d.id, (item) => recordActions.supersedeDoc(freshUser, item, published)));
        } catch (err) { if (err.status !== 404) throw err; } // bản cũ vừa bị xoá
      }
      return { result: published, replaced: old };
    });
    res.json({ ok: true, item: docPublish.forClient(freshUser, result), replaced: replaced.map(d => docPublish.forClient(freshUser, d)) });
  } catch (err) { handleError(res, `docs/${req.params.id}/publish`, err); }
});
router.post('/docs/:id/unpublish', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('docs', itemId, (item) => recordActions.unpublishDoc(freshUser, item));
    res.json({ ok: true, item: docPublish.forClient(freshUser, result) });
  } catch (err) { handleError(res, `docs/${req.params.id}/unpublish`, err); }
});

router.post('/carRegs/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData(); // formTemplates — xem route /docs/:id/update ở trên
    const result = await withLockedRecordForCollection('carRegs', itemId, async (item) => {
      // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao — "giả mạo quyền sở hữu file qua customData"): admin
      // có thể cấu hình Trường Bổ Sung kiểu file/multifile cho CAR — route này trước đây gán thẳng
      // customData không đối chiếu quyền sở hữu fileUrl, khác 14 route khác đã vá.
      const exemptFileUrls = new Set();
      collectFileUrlsDeep(item.customData, exemptFileUrls);
      const updated = recordActions.editCarRegDraft(req.body, freshUser, item, appData);
      await assertPayloadFileUrlsOwnedByUser({ customData: updated.customData }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `carRegs/${req.params.id}/update`, err); }
});
router.post('/carRegs/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('carRegs', itemId, (item) => recordActions.submitCarRegDraft(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `carRegs/${req.params.id}/submit`, err); }
});

router.post('/officeReqs/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData(); // formTemplates — xem route /docs/:id/update ở trên
    const result = await withLockedRecordForCollection('officeReqs', itemId, async (item) => {
      // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao — "giả mạo quyền sở hữu file qua customData").
      const exemptFileUrls = new Set();
      collectFileUrlsDeep(item.customData, exemptFileUrls);
      const updated = recordActions.editOfficeReqDraft(req.body, freshUser, item, appData);
      await assertPayloadFileUrlsOwnedByUser({ customData: updated.customData }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `officeReqs/${req.params.id}/update`, err); }
});
router.post('/officeReqs/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('officeReqs', itemId, (item) => recordActions.submitOfficeReqDraft(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `officeReqs/${req.params.id}/submit`, err); }
});
// "Hủy đề xuất" — hồ sơ đang PENDING bước 1 (chưa ai duyệt) — mirror POST /carRegs/:id/cancel, xem
// canCancelOfficeReq()/cancelOfficeReq() ở lib/recordActions.js (LỖI ĐÃ VÁ, rà soát chuyên sâu đợt 3, 9/2026).
router.post('/officeReqs/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('officeReqs', itemId, (item) =>
      recordActions.cancelOfficeReq(freshUser, item, req.body || {}));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `officeReqs/${req.params.id}/cancel`, err); }
});

// submissions: editSubmissionDraft() cần appData (dựng lại effectiveSteps/effectiveApprovers nếu loại/
// phòng ban/lớp phê duyệt bổ sung đổi khi sửa) — đọc 1 lần trước khi khoá bản ghi, cùng khuôn route
// /contracts/:id/edit ở trên.
router.post('/submissions/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): editSubmissionDraft() trước đây không sinh lại
    // mã (HCRC-<mã phòng>-VBT-<số>) khi đổi Phòng Ban lúc "Bổ Sung" — khác 2 hàm chị em editDocDraft()/
    // editContract() đã vá đúng lỗi này. Đọc existingCollection để tính lại số thứ tự theo prefix mới —
    // withCodeRegenRetry() đọc lại MỚI nếu lần thử đầu đụng độ mã (xem chú thích withCodeRegenRetry()).
    const result = await withCodeRegenRetry(
      () => getAllForCollection('submissions'),
      (existingCollection) => withLockedRecordForCollection('submissions', itemId, async (item) => {
        // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Cao — "giả mạo quyền sở hữu file qua customData"):
        // chỉ kiểm fileUrl/extraFiles, bỏ sót customData (Trường Bổ Sung kiểu Tải Tệp) — mirror ĐÚNG
        // khuôn carRegs/officeReqs/meetings đã vá.
        const exemptFileUrls = new Set([
          ...(item.fileUrl ? [item.fileUrl] : []),
          ...((item.extraFiles || []).map(f => f?.fileUrl).filter(Boolean)),
        ]);
        collectFileUrlsDeep(item.customData, exemptFileUrls);
        const updated = recordActions.editSubmissionDraft(req.body, freshUser, item, appData, existingCollection);
        await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.fileUrl, extraFiles: updated.extraFiles, customData: updated.customData }, freshUser, { exemptFileUrls });
        return updated;
      })
    );
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `submissions/${req.params.id}/update`, err); }
});
router.post('/submissions/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('submissions', itemId, (item) => recordActions.submitSubmissionDraft(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `submissions/${req.params.id}/submit`, err); }
});

// POST /api/records/vppRegistrations/:id/submit — "Gửi": NHÁP -> CHỜ DUYỆT (bắt đầu bước 1). Chỉ
// chính người tạo hồ sơ mới gửi được (xem lib/recordActions.js submitVppRegistration).
// TỪ v22.5: chặn ngân sách chuyển từ "theo từng người" sang "theo tổng quỹ CẢ PHÒNG BAN" — nhiều người
// CÙNG PHÒNG có thể bấm "Gửi" gần như đồng thời, cùng đọc thấy quỹ còn trống rồi cùng vượt quỹ nếu
// không khoá — bọc withAppLock('vpp_dept_budget:<periodId>:<dept>', ...) quanh TOÀN BỘ đọc-tính-ghi,
// cùng khuôn withAppLock('uniform_store:<dept>', ...) đã dùng cho tồn kho Đồng Phục. Đọc bản ghi 1 lần
// TRƯỚC (peek) chỉ để LẤY TÊN KHOÁ (periodId/dept) — mọi kiểm tra nghiệp vụ thật (kể cả đọc lại danh
// sách đăng ký cùng phòng) chạy LẠI bên trong, dưới khoá, vì bản ghi có thể đã bị xử lý bởi 1 request
// khác giữa 2 lần đọc.
router.post('/vppRegistrations/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const peekAll = await getAllForCollection('vppRegistrations');
    const peek = peekAll.find(r => r.id === itemId);
    if (!peek) return res.status(404).json({ error: 'Không tìm thấy đăng ký này' });

    // vppExcludedJobTitles ("Nhóm Không Cấp VPP") — kiểm lại NGAY LÚC GỬI, không chỉ lúc tạo nháp
    // (LỖI ĐÃ VÁ 10/2026, xem assertCanStillRegisterVpp() ở lib/recordActions.js).
    const excludedJobTitles = await getAppDataValue('vppExcludedJobTitles');
    const result = await withAppLock(`vpp_dept_budget:${peek.periodId}:${peek.dept}`, () =>
      withLockedRecordForCollection('vppRegistrations', itemId, async (item) => {
        const periods = await getAllForCollection('vppPeriods');
        const period = periods.find(p => p.id === item.periodId);
        const freshRegs = await getAllForCollection('vppRegistrations');
        const siblingRegs = freshRegs.filter(r =>
          r.id !== item.id && r.periodId === item.periodId && r.dept === item.dept &&
          (r.status === 'PENDING' || r.status === 'APPROVED'));
        return recordActions.submitVppRegistration(freshUser, item, period, siblingRegs, excludedJobTitles);
      })
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `vppRegistrations/${req.params.id}/submit`, err);
  }
});

// POST /api/records/vppRegistrations/:id/update — sửa lại mặt hàng/số lượng khi hồ sơ còn NHÁP. Cần
// đọc lại kỳ đăng ký (vppPeriods) để xác thực danh mục/thời hạn hiện tại — vppPeriods đã chuyển sang
// dbo.Records (không có sẵn trong appData chung) nên tự đọc riêng, giống routes/create.js đã làm cho
// tạo mới vppRegistrations.
router.post('/vppRegistrations/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const periods = await getAllForCollection('vppPeriods');
    // vppExcludedJobTitles: kiểm lại quyền đăng ký + "Nhóm Không Cấp VPP" ngay lúc SỬA nháp (LỖI ĐÃ VÁ
    // 10/2026) — mirror route .../submit ở trên.
    const excludedJobTitles = await getAppDataValue('vppExcludedJobTitles');
    // appData — LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình): updateVppRegistrationDraft()
    // giờ cũng xử lý lại lựa chọn "Nhóm Phê Duyệt Cuối" (approvalLevel/selectedExtraApprovalLayerKeys/
    // selectedExtraApprovalLayerMembers) khi sửa nháp, cần appData để gọi prepareExtraApprovalSelectionForCreate().
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('vppRegistrations', itemId, async (item) => {
      // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao — "giả mạo quyền sở hữu file qua customData").
      const exemptFileUrls = new Set();
      collectFileUrlsDeep(item.customData, exemptFileUrls);
      const period = periods.find(p => p.id === item.periodId);
      const updated = recordActions.updateVppRegistrationDraft(freshUser, item, req.body, period, excludedJobTitles, appData);
      await assertPayloadFileUrlsOwnedByUser({ customData: updated.customData }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `vppRegistrations/${req.params.id}/update`, err);
  }
});
// "Hủy đăng ký" — hồ sơ đang PENDING bước 1 (chưa ai duyệt) — mirror POST /officeReqs/:id/cancel, xem
// canCancelVppRegistration()/cancelVppRegistration() ở lib/recordActions.js (LỖI ĐÃ VÁ, rà soát chuyên
// sâu đợt 3, 9/2026).
router.post('/vppRegistrations/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('vppRegistrations', itemId, (item) =>
      recordActions.cancelVppRegistration(freshUser, item, req.body || {}));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `vppRegistrations/${req.params.id}/cancel`, err);
  }
});

// ===================== BÁO CÁO ĐỊNH KỲ =====================

// POST /api/records/reportPeriods/:id/close — người quản lý (reportManage/admin) tự đóng kỳ sớm.
router.post('/reportPeriods/:id/close', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) =>
      recordActions.closeReportPeriod(freshUser, item)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/close`, err);
  }
});

// Gia hạn hoặc mở lại kỳ (v33.45). Body: { endTime }.
router.post('/reportPeriods/:id/extend', oneAtATime(periodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    res.json({ ok: true, item: await withLockedRecordForCollection('reportPeriods', itemId, (item) => recordActions.extendReportPeriod(freshUser, item, req.body)) });
  } catch (err) { handleError(res, `reportPeriods/${req.params.id}/extend`, err); }
}));
// Yêu cầu bổ sung một báo cáo đã gửi (v33.45): báo cáo về lại Nháp, người nộp sửa rồi gửi lại. Body: { reason }.
router.post('/reportEntries/:id/return', oneAtATime(entryPeriodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req), periods = await getAllForCollection('reportPeriods');
    const item = await withLockedRecordForCollection('reportEntries', itemId, (e) => recordActions.returnReportEntry(freshUser, e, periods.find(p => p.id === e.periodId), req.body));
    await notifyUsers([item.creator], 'PERIODIC_REPORT', `Báo cáo "${item.title}" cần bổ sung`.slice(0, 200), `${freshUser.name}: ${item.returned.reason}`, '/tab/periodicReport').catch(e => console.error('⛔ Trả báo cáo: không gửi được thông báo —', e.message));
    res.json({ ok: true, item });
  } catch (err) { handleError(res, `reportEntries/${req.params.id}/return`, err); }
}));

// POST /api/records/reportPeriods/:id/merge — người có quyền reportAggregate/admin chọn + sắp thứ tự
// các báo cáo SUBMITTED của kỳ, dựng bản tổng hợp. Body: { entryIds: [id,...] } (đúng thứ tự đã chọn).
router.post('/reportPeriods/:id/merge', oneAtATime(periodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const entries = await getAllForCollection('reportEntries');
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) =>
      recordActions.mergeReportPeriod(freshUser, item, req.body?.entryIds, entries)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/merge`, err);
  }
}));

// POST /api/records/reportPeriods/:id/mergeByTasks — CÁCH THỨ 2 để dựng bản tổng hợp của kỳ, tự động
// từ module Công Việc (DB.tasks) thay vì các reportEntries do từng phòng gửi — body optional
// { status?, fromDate?, toDate? } lọc thêm/ghi đè mốc thời gian, mọi logic lọc phạm vi/thời gian nằm ở
// lib/recordActions.js (mergeReportPeriodByTasks).
router.post('/reportPeriods/:id/mergeByTasks', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const tasks = await getAllTasks();
    const allPeriods = await getAllForCollection('reportPeriods');
    let boundaryGapWarning = null;
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) => {
      const { period, warning } = recordActions.mergeReportPeriodByTasks(freshUser, item, tasks, users, allPeriods, req.body);
      boundaryGapWarning = warning;
      return period;
    });
    res.json({ ok: true, item: result, warning: boundaryGapWarning });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/mergeByTasks`, err);
  }
});

// POST /api/records/reportPeriods/:id/compilation — sửa slide (nội dung/thứ tự) khi bản tổng hợp còn
// đang MERGED (chưa phát hành). Body: { slides: [{kind, title, ...}, ...] } theo đúng thứ tự — field
// theo từng kind xem updateReportCompilation() ở lib/recordActions.js.
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Cao): route này TRƯỚC ĐÂY là route SỬA DUY NHẤT
// nhận fileUrl từ client (slides[].fileUrl, kind NUMBERS/OTHER/FILE) mà KHÔNG có assertPayloadFileUrlsOwnedByUser()
// như 20+ route sửa khác cùng lớp (xem lib/uploadedFiles.js) — 1 tài khoản chỉ có quyền reportAggregate
// (không phải admin/HR) có thể gắn fileUrl của BẤT KỲ hồ sơ nhạy cảm nào (HĐLĐ, chứng từ thanh toán, ảnh
// checklist, CV ứng viên...) vào slide rồi Phát Hành kỳ báo cáo — canSeeReportCompilation() (lib/
// recordViewScope.js) cho phép MỌI tài khoản đã đăng nhập xem 1 khi compilation.status==='PUBLISHED', và
// findOwningRecord() (lib/fileAuthz.js) nhận nhầm file đó "thuộc về" reportPeriods (đứng trước nhiều
// checker nhạy cảm hơn trong mảng checkers) — biến file riêng tư thành công khai toàn công ty. exemptFileUrls
// giữ nguyên các fileUrl ĐÃ CÓ trước khi sửa (đọc TRƯỚC khi gọi updateReportCompilation(), vì hàm đó mutate
// thẳng item.compilation.slides).
router.post('/reportPeriods/:id/compilation', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('reportPeriods', itemId, async (item) => {
      const exemptFileUrls = new Set();
      collectFileUrlsDeep(item.compilation?.slides, exemptFileUrls);
      const updated = recordActions.updateReportCompilation(freshUser, item, req.body?.slides);
      await assertPayloadFileUrlsOwnedByUser({ slides: updated.compilation.slides }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/compilation`, err);
  }
});

router.post('/reportPeriods/:id/publish', oneAtATime(periodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const entries = await getAllForCollection('reportEntries');
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) =>
      recordActions.publishReportPeriod(freshUser, item, entries)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/publish`, err);
  }
}));

router.post('/reportPeriods/:id/unpublish', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) =>
      recordActions.unpublishReportPeriod(freshUser, item)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/unpublish`, err);
  }
});

// ===== Tổng hợp/phát hành bằng GHÉP FILE PDF THẬT (reportEntries.entryType==='PDF') — 3 route SONG
// SONG với merge/compilation/publish/unpublish ở trên (dựng từ .pptx), xem chú thích đầu
// mergeReportPeriodPdf() ở lib/recordActions.js. =====
router.post('/reportPeriods/:id/mergePdf', oneAtATime(periodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // "Thay trang" (11/2026): pages[] có thể kèm replacement.fileUrl (PDF 1 trang tải lên riêng) — kiểm
    // quyền sở hữu TRƯỚC khi vào khoá (cùng khuôn mọi action route khác nhận fileUrl từ client, chặn giả
    // mạo fileUrl của người khác — xem assertPayloadFileUrlsOwnedByUser()/collectFileUrlsDeep() quét sâu
    // tự tìm field replacement.fileUrl mà không cần liệt kê tay).
    await assertPayloadFileUrlsOwnedByUser({ pages: req.body?.pages }, freshUser);
    const entries = await getAllForCollection('reportEntries');
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) =>
      recordActions.mergeReportPeriodPdf(freshUser, item, req.body?.entryIds, req.body?.pages, entries)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/mergePdf`, err);
  }
}));

// publish thật sự ghép byte PDF (đọc file/pdf-lib/đóng dấu) NGAY TRONG transaction khoá của
// withLockedRecordForCollection — collection này nằm trong MIGRATED_COLLECTIONS nên mutator chạy qua
// withLockedRecordById() (lib/recordStore.js), có `await mutatorFn(item)` trong 1 transaction SQL thật
// (UPDLOCK, HOLDLOCK) — mutator async ở đây an toàn, tự chặn race giữa 2 lượt merge/publish chồng nhau.
router.post('/reportPeriods/:id/publishPdf', oneAtATime(periodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const entries = await getAllForCollection('reportEntries');
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) =>
      recordActions.publishReportPeriodPdf(freshUser, item, entries)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/publishPdf`, err);
  }
}));

router.post('/reportPeriods/:id/unpublishPdf', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('reportPeriods', itemId, (item) =>
      recordActions.unpublishReportPeriodPdf(freshUser, item)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportPeriods/${req.params.id}/unpublishPdf`, err);
  }
});

// POST /api/records/reportEntries/:id/submit — "Gửi": NHÁP -> SUBMITTED, chốt hẳn.
router.post('/reportEntries/:id/submit', oneAtATime(entryPeriodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const periods = await getAllForCollection('reportPeriods');
    const result = await withLockedRecordForCollection('reportEntries', itemId, (item) => {
      const period = periods.find(p => p.id === item.periodId);
      return recordActions.submitReportEntry(freshUser, item, period);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportEntries/${req.params.id}/submit`, err);
  }
}));

// POST /api/records/reportEntries/:id/update — sửa tiêu đề/nội dung khi báo cáo còn NHÁP.
router.post('/reportEntries/:id/update', oneAtATime(entryPeriodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const periods = await getAllForCollection('reportPeriods');
    const result = await withLockedRecordForCollection('reportEntries', itemId, async (item) => {
      const period = periods.find(p => p.id === item.periodId);
      const exemptFileUrls = item.fileUrl ? [item.fileUrl] : [];
      const updated = recordActions.updateReportEntryDraft(freshUser, item, req.body, period);
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.fileUrl }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `reportEntries/${req.params.id}/update`, err);
  }
}));

// ===================== NGÂN SÁCH =====================

// LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Trung bình): module Ngân Sách "1.0" cũ (budgetEntries/
// budgetPeriods/budgetTemplates — đã ngưng dùng trên UI, chỉ còn là dữ liệu lịch sử, xem
// public/js/module-ngansach.js) hoàn toàn thiếu Khối 0 ở tầng hành động, khác hẳn budgetLines (khối
// router.use('/budgetLines', ...) ngay bên dưới đã vá đúng) — tắt moduleAccess.budget cho 1 tài khoản
// còn giữ budgetManage/budgetCreate vẫn đóng/mở lại kỳ, sửa/gửi/quản lý trực tiếp qua API. Mirror ĐÚNG
// khuôn router.use('/budgetLines', ...).
router.use(['/budgetPeriods', '/budgetEntries', '/budgetTemplates'], (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'budget')) {
    return res.status(403).json({ error: 'Module Ngân Sách đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// POST /api/records/budgetPeriods/:id/close — người quản lý (budgetManage/admin) tự đóng kỳ sớm.
router.post('/budgetPeriods/:id/close', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('budgetPeriods', itemId, (item) =>
      recordActions.closeBudgetPeriod(freshUser, item)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `budgetPeriods/${req.params.id}/close`, err);
  }
});

// POST /api/records/budgetPeriods/:id/reopen — mở lại kỳ đã đóng, bắt buộc body { endTime } (hạn chót mới).
router.post('/budgetPeriods/:id/reopen', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('budgetPeriods', itemId, (item) =>
      recordActions.reopenBudgetPeriod(freshUser, item, req.body?.endTime)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `budgetPeriods/${req.params.id}/reopen`, err);
  }
});

// POST /api/records/budgetEntries/:id/submit — "Gửi": NHÁP -> PENDING (bắt đầu duyệt Trưởng phòng).
router.post('/budgetEntries/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const periods = await getAllForCollection('budgetPeriods');
    const result = await withLockedRecordForCollection('budgetEntries', itemId, (item) => {
      const period = periods.find(p => p.id === item.periodId);
      return recordActions.submitBudgetEntry(freshUser, item, period);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `budgetEntries/${req.params.id}/submit`, err);
  }
});

// POST /api/records/budgetEntries/:id/update — sửa các dòng ngân sách khi bản còn NHÁP.
router.post('/budgetEntries/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const periods = await getAllForCollection('budgetPeriods');
    const templates = await getAllForCollection('budgetTemplates');
    const result = await withLockedRecordForCollection('budgetEntries', itemId, (item) => {
      const period = periods.find(p => p.id === item.periodId);
      return recordActions.updateBudgetEntryDraft(freshUser, item, req.body, period, templates);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `budgetEntries/${req.params.id}/update`, err);
  }
});

// POST /api/records/budgetEntries/:id/manager-edit — budgetManage/admin sửa TRỰC TIẾP 1 bản Ngân Sách
// Thực Hiện (entryKind='ACTUAL') BẤT KỂ trạng thái (không cần bản đang NHÁP, không giới hạn phòng ban
// của người sửa) — xem recordActions.updateApprovedActualBudgetEntry(). ACTUAL không còn qua phê duyệt
// Trưởng phòng nên đây là kênh DUY NHẤT để sửa lại số liệu sau khi đã ghi nhận.
router.post('/budgetEntries/:id/manager-edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const periods = await getAllForCollection('budgetPeriods');
    const templates = await getAllForCollection('budgetTemplates');
    const result = await withLockedRecordForCollection('budgetEntries', itemId, (item) => {
      const period = periods.find(p => p.id === item.periodId);
      return recordActions.updateApprovedActualBudgetEntry(freshUser, item, req.body, period, templates);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `budgetEntries/${req.params.id}/manager-edit`, err);
  }
});

// ===================== NGÂN SÁCH 2.0 (budgetLines — v23.0) =====
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Trung bình — phát hiện #14): toàn bộ 11 route hành động
// budgetLines/* bên dưới (sửa/xoá/duyệt/từ chối Đề Xuất+Phê Duyệt, sửa/xoá dòng cha+con Sử Dụng) TRƯỚC
// ĐÂY không gác hasModuleAccessServer() ("Khối 0") — admin tắt hẳn module "Ngân Sách" cho 1 tài khoản chỉ
// ẩn được tab ở giao diện, gọi thẳng API vẫn thao tác được bình thường nếu tài khoản đó vẫn còn quyền chi
// tiết liên quan (budgetCreate/budgetManage/budgetAggregate). Mirror ĐÚNG cách routes/workflow.js vừa vá
// (assertWorkflowModuleAccess) — 1 middleware DUY NHẤT chặn TRƯỚC TIÊN cho cả khối, khớp path
// "/budgetLines/..." (mọi route bên dưới đều nằm trong khối liền mạch này, không route budgetLines nào
// khác nằm ngoài).
router.use('/budgetLines', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'budget')) {
    return res.status(403).json({ error: 'Module Ngân Sách đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// POST /api/records/budgetLines/:id/update — sửa Đề Xuất/Phê Duyệt khi còn SUBMITTED.
// v33.40 — đề xuất gốc của một dòng Phê Duyệt, để biết ai đề xuất với các dòng chuyển từ trước bản này.
async function findBudgetProposal(id) {
  const lines = await getAllForCollection('budgetLines');
  const line = lines.find(l => l.id === id);
  return line?.promotedFromProposalId && !line.proposedBy ? lines.find(l => l.id === line.promotedFromProposalId) || null : null;
}
router.post('/budgetLines/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('budgetLines', itemId, (item) =>
      recordActions.updateBudgetLineDraft(freshUser, item, req.body, appData));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/update`, err); }
});

// POST /api/records/budgetLines/:id/delete — xoá Đề Xuất/Phê Duyệt còn SUBMITTED (khác dòng Sử Dụng,
// xem 2 route riêng /used-parent/delete + /children/:childId/delete bên dưới).
router.post('/budgetLines/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    await deleteRecordForCollection('budgetLines', itemId,
      (item) => recordActions.assertCanDeleteBudgetLineDraft(freshUser, item),
      { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/delete`, err); }
});

// POST /api/records/budgetLines/:id/approve-proposal — duyệt Đề Xuất TẠI CHỖ (không sinh gì thêm).
// Cần appData (budgetDeptWorkflows/users/workflows) để canDecideBudgetLineProposal() tra đúng approver
// theo phòng ban (xem lib/recordActions.js) — cùng khuôn approve/rejectContractPaymentTypeChange() ở trên.
router.post('/budgetLines/:id/approve-proposal', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('budgetLines', itemId, (item) =>
      recordActions.approveBudgetLineProposal(freshUser, item, appData));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/approve-proposal`, err); }
});
// POST /api/records/budgetLines/:id/reject-proposal
router.post('/budgetLines/:id/reject-proposal', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('budgetLines', itemId, (item) =>
      recordActions.rejectBudgetLineProposal(freshUser, item, req.body, appData));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/reject-proposal`, err); }
});

// POST /api/records/budgetLines/:id/approve — duyệt dòng Phê Duyệt -> tự sinh 1 dòng USED cha. 2 bước
// TÁCH RỜI (khoá+sửa dòng Phê Duyệt trước, rồi mới tạo dòng USED) vì withLockedRecordForCollection() chỉ
// mutate ĐÚNG 1 bản ghi đã khoá — chấp nhận rủi ro cực hiếm (server crash giữa 2 bước) đổi lấy code đơn
// giản, đúng tinh thần các thao tác "tạo kèm" khác trong hệ thống (không có transaction xuyên 2 bảng).
// Cần appData (budgetApprovedDeptWorkflows/users/workflows) để canDecideBudgetLineFinal() tra đúng
// approver theo phòng ban (xem lib/recordActions.js) — cùng khuôn /approve-proposal ở trên.
router.post('/budgetLines/:id/approve', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const proposal = await findBudgetProposal(itemId);
    const approved = await withLockedRecordForCollection('budgetLines', itemId, (item) =>
      recordActions.approveBudgetLine(freshUser, recordActions.fillBudgetProposer(item, proposal), appData));
    const usedItem = await createForCollection('budgetLines', () => ({
      ...recordActions.buildBudgetLineUsedRow(freshUser, approved), id: Date.now()
    }));
    res.json({ ok: true, item: approved, usedItem });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/approve`, err); }
});
// POST /api/records/budgetLines/:id/promote-to-approved — "Chuyển sang Phê Duyệt" (11/2026, theo yêu cầu
// người dùng): tạo 1 dòng Phê Duyệt MỚI từ 1 dòng Đề Xuất ĐÃ DUYỆT, sao chép dữ liệu, KHÔNG bỏ qua bước
// duyệt cuối (dòng mới vẫn SUBMITTED) — xem promoteBudgetLineProposalToApproved()/
// buildPromotedBudgetLineApprovedRow() (lib/recordActions.js). 3 bước tách rời (khoá dòng gốc kiểm quyền
// -> tạo dòng mới -> khoá dòng gốc lần 2 để đánh dấu đã chuyển) cùng tinh thần route /approve ngay trên
// (withLockedRecordForCollection() chỉ mutate ĐÚNG 1 bản ghi/lần, không có transaction xuyên nhiều bước).
router.post('/budgetLines/:id/promote-to-approved', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const source = await withLockedRecordForCollection('budgetLines', itemId, (item) =>
      recordActions.promoteBudgetLineProposalToApproved(freshUser, item));
    const newItem = await createForCollection('budgetLines', () => ({
      ...recordActions.buildPromotedBudgetLineApprovedRow(freshUser, source), id: Date.now()
    }));
    const updatedSource = await withLockedRecordForCollection('budgetLines', itemId, (item) => {
      item.promotedToApprovedId = newItem.id;
      return item;
    });
    res.json({ ok: true, item: updatedSource, newItem });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/promote-to-approved`, err); }
});
// POST /api/records/budgetLines/:id/reject
router.post('/budgetLines/:id/reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const proposal = await findBudgetProposal(itemId);
    const result = await withLockedRecordForCollection('budgetLines', itemId, (item) =>
      recordActions.rejectBudgetLine(freshUser, recordActions.fillBudgetProposer(item, proposal), req.body, appData));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/reject`, err); }
});

// POST /api/records/budgetLines/:id/used-parent-update — sửa Vị trí/Khối Phòng Ban/Ghi chú ở dòng cha
// Sử Dụng (:id = id dòng cha). Cùng khoá `budget_line_used_parent:<id cha>` với /children +
// /used-parent-delete ở trên/dưới — chặn race giữa "thêm dòng con" và "đổi Vị trí/Khối Phòng Ban dòng
// cha" (xem chú thích hasChildren ở lib/recordActions.js::updateBudgetLineUsedParent()).
router.post('/budgetLines/:id/used-parent-update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withAppLock(`budget_line_used_parent:${itemId}`, async () => {
      const all = await getAllForCollection('budgetLines');
      const hasChildren = all.some(l => l.parentId === itemId);
      return withLockedRecordForCollection('budgetLines', itemId, (item) =>
        recordActions.updateBudgetLineUsedParent(freshUser, item, req.body, appData, hasChildren));
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/used-parent-update`, err); }
});

// POST /api/records/budgetLines/:id/used-parent-delete — xoá dòng cha Sử Dụng (:id = id dòng cha), CHỈ
// khi chưa có mục con nào — xoá xong "mở khoá" lại dòng Phê Duyệt gốc (quay về SUBMITTED).
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, race condition): trước đây "hasChildren" đọc từ 1 snapshot
// KHÔNG khoá (`all`), rồi mới gọi deleteRecordForCollection() — giữa 2 bước đó, POST .../children (thêm
// mục con mới) có thể chen vào (route đó cũng đọc `all` KHÔNG khoá trước khi tạo con), khiến dòng con vừa
// tạo bị "mồ côi" (parentId trỏ vào dòng cha vừa bị xoá) mà route delete không hề biết để chặn lại. Bọc
// TOÀN BỘ đọc-kiểm tra-xoá bằng withAppLock cùng khoá `budget_line_used_parent:<id cha>` mà route
// /children bên dưới CŨNG dùng — 2 request chạm cùng 1 dòng cha giờ luôn tuần tự, không còn chen được.
router.post('/budgetLines/:id/used-parent-delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    await withAppLock(`budget_line_used_parent:${itemId}`, async () => {
      const all = await getAllForCollection('budgetLines');
      const parent = all.find(l => l.id === itemId);
      if (!parent) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      const hasChildren = all.some(l => l.parentId === itemId);
      if (hasChildren) throw new HttpError(409, 'Dòng này đã có mục con Sử Dụng — không xoá được nữa');
      await deleteRecordForCollection('budgetLines', itemId,
        (item) => recordActions.assertCanDeleteBudgetLineUsedParent(freshUser, item),
        { username: freshUser.username, name: freshUser.name });
      if (parent.sourceLineId) {
        await withLockedRecordForCollection('budgetLines', parent.sourceLineId, (item) =>
          recordActions.reopenBudgetLineAfterUsedParentDeleted(item));
      }
    });
    res.json({ ok: true });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/used-parent-delete`, err); }
});

// POST /api/records/budgetLines/:id/children — thêm 1 mục con Sử Dụng dưới dòng cha :id, rồi tính lại
// usageStatus của dòng cha ngay. Danh sách mục con dùng để tính lại được ĐỌC LẠI TỪ DB, NGAY TRONG cùng
// giao dịch đang khoá dòng cha (opts.childrenByColumn ở withLockedRecordForCollection, xem chú thích ở
// withLockedDedicatedRecordById/lib/recordStore.js) — KHÔNG dùng "all" (đọc trước khi khoá cha) nữa, vì
// 2 request thêm/sửa/xoá mục con CÙNG 1 dòng cha gần như đồng thời có thể khiến request khoá cha sau vẫn
// cầm 1 snapshot mục con đã cũ (chưa thấy mục vừa được request kia tạo/sửa/xoá xong), dẫn tới usageStatus
// sai cho tới lần thao tác con TIẾP THEO mới tự sửa lại đúng.
// Cùng khoá `budget_line_used_parent:<id cha>` với /used-parent-delete ở trên — xem chú thích tại đó
// (chặn race "thêm mục con" chen giữa lúc dòng cha đang bị xoá).
router.post('/budgetLines/:id/children', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const { child, parentAfter } = await withAppLock(`budget_line_used_parent:${itemId}`, async () => {
      const all = await getAllForCollection('budgetLines');
      const parent = all.find(l => l.id === itemId);
      if (!parent) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      const childRec = await createForCollection('budgetLines', () => ({
        ...recordActions.addBudgetLineChild(freshUser, parent, req.body), id: Date.now()
      }));
      const parentRec = await withLockedRecordForCollection('budgetLines', itemId, (item, children) =>
        recordActions.recomputeBudgetLineUsageStatus(item, children), { childrenByColumn: 'ParentId' });
      return { child: childRec, parentAfter: parentRec };
    });
    res.json({ ok: true, item: child, parentItem: parentAfter });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/children`, err); }
});

// POST /api/records/budgetLines/:id/child-update — sửa 1 mục con Sử Dụng (:id = id mục con), tính lại
// usageStatus dòng cha sau khi sửa (đọc lại danh sách con từ DB trong CÙNG giao dịch khoá cha, xem chú
// thích ở route /children ngay trên).
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026): trước đây route này KHÔNG bọc withAppLock, trong khi
// /children và /used-parent-delete cùng chạm dòng cha ĐÃ bọc — 1 request sửa/xoá mục con có thể chen
// giữa lúc /used-parent-delete đang xoá dòng cha (giữa bước kiểm tra hasChildren và bước xoá thật), khiến
// mục con vừa sửa xong trỏ vào 1 dòng cha vừa biến mất. Tra `parent.id` xong mới lấy khoá (khác /children
// vốn đã biết sẵn id cha từ params) rồi bọc TOÀN BỘ đọc-kiểm tra-sửa bằng cùng khoá
// `budget_line_used_parent:<id cha>` để luôn tuần tự với 3 route kia.
router.post('/budgetLines/:id/child-update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const all = await getAllForCollection('budgetLines');
    const child = all.find(l => l.id === itemId);
    if (!child || child.parentId == null) throw new HttpError(404, 'Không tìm thấy mục sử dụng');
    const parentId = child.parentId;
    const { updated, parentAfter } = await withAppLock(`budget_line_used_parent:${parentId}`, async () => {
      const allLocked = await getAllForCollection('budgetLines');
      const parent = allLocked.find(l => l.id === parentId);
      if (!parent) throw new HttpError(404, 'Không tìm thấy dòng Sử Dụng cha');
      const updatedItem = await withLockedRecordForCollection('budgetLines', itemId, (item) =>
        recordActions.updateBudgetLineChild(freshUser, item, parent, req.body));
      const parentItem = await withLockedRecordForCollection('budgetLines', parent.id, (item, children) =>
        recordActions.recomputeBudgetLineUsageStatus(item, children), { childrenByColumn: 'ParentId' });
      return { updated: updatedItem, parentAfter: parentItem };
    });
    res.json({ ok: true, item: updated, parentItem: parentAfter });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/child-update`, err); }
});

// POST /api/records/budgetLines/:id/child-delete — xoá 1 mục con Sử Dụng (:id = id mục con), tính lại
// usageStatus dòng cha sau khi xoá (đọc lại danh sách con từ DB trong CÙNG giao dịch khoá cha, xem chú
// thích ở route /children ngay trên).
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026): cùng lỗi thiếu khoá như /child-update ở trên — bọc lại theo
// cùng khoá `budget_line_used_parent:<id cha>`.
router.post('/budgetLines/:id/child-delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const all = await getAllForCollection('budgetLines');
    const child = all.find(l => l.id === itemId);
    if (!child || child.parentId == null) throw new HttpError(404, 'Không tìm thấy mục sử dụng');
    const parentId = child.parentId;
    const parentAfter = await withAppLock(`budget_line_used_parent:${parentId}`, async () => {
      const allLocked = await getAllForCollection('budgetLines');
      const parent = allLocked.find(l => l.id === parentId);
      if (!parent) throw new HttpError(404, 'Không tìm thấy dòng Sử Dụng cha');
      await deleteRecordForCollection('budgetLines', itemId,
        (item) => recordActions.assertCanDeleteBudgetLineChild(freshUser, item, parent),
        { username: freshUser.username, name: freshUser.name });
      return withLockedRecordForCollection('budgetLines', parent.id, (item, children) =>
        recordActions.recomputeBudgetLineUsageStatus(item, children), { childrenByColumn: 'ParentId' });
    });
    res.json({ ok: true, parentItem: parentAfter });
  } catch (err) { handleError(res, `budgetLines/${req.params.id}/child-delete`, err); }
});

// Vận Hành — cùng khuôn officeReqs/carRegs update+submit ở trên (chỉ người tạo sửa được lúc còn NHÁP,
// "Gửi" đẩy về PENDING bước 1).
router.post('/operationOrders/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Cao): route này TRƯỚC ĐÂY chỉ có assertUploadedFileUrl()
    // (khuôn URL) trong editOperationOrderDraft(), thiếu assertPayloadFileUrlsOwnedByUser() như 13 route sửa
    // khác cùng lớp (xem lib/uploadedFiles.js) — đơn bị "Yêu Cầu Bổ Sung" (status DRAFT) cho phép người tạo
    // POST fileUrl trỏ tới file THẬT của người khác (HĐLĐ/phiếu lương/chứng từ thanh toán/CV...) rồi tự đọc
    // được trọn vẹn vì operationOrders đứng trước các checker đó trong findOwningRecord() (lib/fileAuthz.js).
    // exemptFileUrls giữ nguyên tệp ĐANG CÓ trước khi sửa.
    const result = await withLockedRecordForCollection('operationOrders', itemId, async (item) => {
      const exemptFileUrls = item.fileUrl ? [item.fileUrl] : [];
      const updated = recordActions.editOperationOrderDraft(freshUser, item, req.body);
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.fileUrl }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationOrders/${req.params.id}/update`, err); }
});
router.post('/operationOrders/:id/submit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('operationOrders', itemId, (item) => recordActions.submitOperationOrderDraft(freshUser, item));
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Trung bình — phát hiện #9): cảnh báo "chưa có người
    // duyệt" (xem routes/create.js, nhánh moduleKey === 'operationOrders') TRƯỚC ĐÂY chỉ chạy lúc TẠO —
    // gửi lại sau "Yêu Cầu Bổ Sung" có thể đổi amount (đổi tier) mà không hề kiểm lại, đơn rơi vào 1 tier
    // KHÔNG có người duyệt vẫn im lặng như cũ. Kiểm lại ĐÚNG khuôn resolveOperationOrderWorkflow() ngay
    // sau khi resubmit thành công (item.amount/dept lúc này đã là giá trị MỚI NHẤT sau khi sửa).
    let warning = null;
    const resolved = WORKFLOW_MODULE_CONFIGS.operationOrders.resolveWfConfig(result, appData);
    const emptySteps = (resolved?.steps || []).filter(s => !((resolved?.approvers?.[s.order]) || []).length);
    if (emptySteps.length) {
      const stepsLabel = emptySteps.map(s => `Bước ${s.order}${s.name ? ` (${s.name})` : ''}`).join(', ');
      warning = result.orderLocationType === 'STORE'
        ? `Đơn hàng "${result.title}" đã gửi lại thành công nhưng CHƯA có người duyệt nào khớp đúng siêu thị "${result.dept}" ở ${stepsLabel} của mức giá trị hiện tại — vui lòng báo Quản Trị Viên cấu hình lại Người Duyệt (chỉ Admin duyệt được cho tới khi cấu hình đúng).`
        : `Đơn hàng "${result.title}" đã gửi lại thành công nhưng CHƯA có người duyệt nào được cấu hình ở ${stepsLabel} của mức giá trị hiện tại (Đặt Hàng Tại HO) — vui lòng báo Quản Trị Viên cấu hình lại Người Duyệt (chỉ Admin duyệt được cho tới khi cấu hình đúng).`;
      await insertSystemLog({
        username: freshUser.username, fullName: freshUser.name, ipAddress: req.ip || '',
        module: 'OPERATION_ORDER', actionType: 'RESUBMIT_NO_APPROVER_WARNING',
        targetObject: result.code || String(result.id),
        description: warning, status: 'WARNING'
      });
    }
    res.json({ ok: true, item: result, warning });
  } catch (err) { handleError(res, `operationOrders/${req.params.id}/submit`, err); }
});
// "Nhập Hàng"/"Hủy Nhập" (đợt "Báo Cáo + Nhập Hàng") — CHỈ nhận từ AWAITING_RECEIPT (giai đoạn
// applyWorkflowAction() ở lib/workflowEngine.js tự chuyển sang ngay sau khi duyệt xong bước cuối), hoàn
// toàn TÁCH RIÊNG khỏi route generic POST /api/workflow/operationOrders/:id/:action (route đó chỉ nhận
// PENDING, xem đầu applyWorkflowAction()) — không đụng gì tới quy trình duyệt phòng ban cũ. appData cần
// cho recordActions.isApproverForOperationOrderReceipt() tra lại đúng dept-workflow của hồ sơ.
// LỖI ĐÃ VÁ (đợt audit chuyên sâu 12 cụm, mức Trung bình — phát hiện #14): cả 2 route "Nhập Hàng"/"Hủy
// Nhập" bên dưới TRƯỚC ĐÂY không gác hasModuleAccessServer() ("Khối 0") — mirror ĐÚNG cách vừa vá ở
// routes/workflow.js (module "vanHanh").
router.post('/operationOrders/:id/receive-goods', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!hasModuleAccessServer(freshUser, 'vanHanh')) throw new HttpError(403, 'Module Vận Hành đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại');
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('operationOrders', itemId, (item) => recordActions.receiveOperationOrderGoods(freshUser, item, req.body, appData));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationOrders/${req.params.id}/receive-goods`, err); }
});
router.post('/operationOrders/:id/cancel-receipt', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!hasModuleAccessServer(freshUser, 'vanHanh')) throw new HttpError(403, 'Module Vận Hành đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại');
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('operationOrders', itemId, (item) => recordActions.cancelOperationOrderReceipt(freshUser, item, req.body, appData));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationOrders/${req.params.id}/cancel-receipt`, err); }
});
// operationStoreOpenings/operationRepairs KHÔNG còn route update/submit "Bổ Sung" (đã xoá cùng đợt bỏ
// hẳn phê duyệt Vận Hành > Siêu Thị — Mục H, 60c473b) — status của 2 collection này giờ đi thẳng
// APPROVED ngay lúc tạo, KHÔNG BAO GIỜ vào lại DRAFT nữa (migrateStuckOperationApprovalStatuses() ở
// seedDefaults.js đã quét sạch mọi bản ghi DRAFT còn sót từ trước Mục H mỗi lần khởi động), nên
// editOperationStoreOpeningDraft/submitOperationStoreOpeningDraft/editOperationRepairDraft/
// submitOperationRepairDraft (lib/recordActions.js) không còn đường gọi tới — đã xoá cùng route này.

// QUYẾT ĐỊNH THIẾT KẾ — quan hệ Danh mục đầu tư ↔ Công việc (yêu cầu người dùng: "danh mục đầu tư lập
// xong có thể sửa để thêm bớt công việc, tự động cập nhật sang nghiệm thu", không nói rõ cơ chế cụ thể):
// TRƯỚC ĐÂY (giữ nguyên lịch sử ở đây, đã ĐẢO NGƯỢC MỘT PHẦN — xem đoạn "11/2026" ngay dưới): CÂN NHẮC
// rồi CHỦ ĐÍCH KHÔNG tự tạo/xoá công việc Thực hiện theo từng hạng mục Danh mục đầu tư (dù đã thử — xem
// lịch sử commit — nhưng gây tác dụng phụ 2 chiều nguy hiểm: (1) hồ sơ CŨ đã có sẵn Danh mục đầu tư trước
// tính năng này, chỉ cần sửa nhỏ (thêm 1 hạng mục) cũng bất ngờ sinh ra công việc "ma" cho TOÀN BỘ hạng
// mục cũ; (2) "Danh mục đầu tư" (hạng mục ngân sách/chi phí) và "Công việc" (đầu việc thi công thực tế,
// có cây cha/con) thường khác NHAU về mức độ chi tiết — 1 hạng mục ngân sách có thể ứng với 0, 1, hay
// nhiều công việc, ép đúng 1-1 sẽ SAI với thực tế vận hành). "Tự động cập nhật" được hiểu là: MỌI thứ
// hiển thị suy ra từ Danh mục đầu tư (trạng thái vòng đời hiển thị ở operationRecordStageStatus()/
// computeOperationRecordStageStatus(), "Ngân sách còn lại") đều tính TRỰC TIẾP từ estimateItems/
// estimateStatus mỗi lần hiển thị — sửa danh mục xong là các số này tự đúng NGAY, không cần bước đồng bộ
// thủ công nào. Công việc (Thực hiện) tiếp tục là 1 cây độc lập, tự thêm/xoá tay như trước.
//
// 11/2026 — ĐẢO NGƯỢC CÓ CHỦ ĐÍCH (yêu cầu người dùng mới, rõ ràng hơn: "người được gán trong danh mục
// đầu tư sẽ tự động tạo ở mục việc gốc và việc con trong thực hiện... mặc định gán người đó là nghiệm
// thu"): tự động tạo Công Việc Gốc/Con TỪ hạng mục Danh mục đầu tư (xem
// recordActions.buildAutoWorkItemsFromEstimate() + autoCreateOperationWorkItemsAfterEstimateSave() ngay
// dưới) — NHƯNG xử lý đúng 2 rủi ro quyết định cũ từng nêu (đã xác nhận người dùng qua AskUserQuestion):
// (1) hồ sơ cũ KHÔNG bị ảnh hưởng — chỉ chạy SAU MỖI LẦN LƯU/SỬA thật (gắn liền hành động lưu, không phải
// quét nền/migration); (2) KHÔNG ép 1-1 cứng — chỉ tạo tự động ĐÚNG 1 LẦN cho mỗi hạng mục (idempotent
// qua estimateItemId), sau đó Công Việc đã tạo ĐỘC LẬP hoàn toàn với Danh mục đầu tư (sửa/xoá hạng mục
// sau đó không đụng gì Công Việc đã tạo) — admin vẫn tự thêm/xoá tay như trước cho trường hợp không map
// 1-1. Cây Công việc VẪN LÀ 1 cây độc lập về bản chất (KHÔNG đồng bộ 2 chiều liên tục) — chỉ thêm đúng 1
// "cú hích" tạo ban đầu, không phải liên kết sống.
//
// 11/2026 — VÁ LẠI phạm vi rủi ro (1) sau rà soát chéo nhiều agent trước merge: bản ĐẦU TIÊN của đảo
// ngược trên quét TOÀN BỘ estimateItems của hồ sơ mỗi lần lưu (dù chỉ lưu/sửa 1 phần), nên 1 hồ sơ CŨ đã
// có sẵn nhiều danh mục lớn gán người TỪ TRƯỚC tính năng này (assignedToUsernames có từ lâu, không phải
// field mới) vẫn bị quét trúng và tự sinh Công Việc cho TẤT CẢ — tái tạo đúng y nguyên rủi ro (1) đang cố
// tránh. Đã xác nhận lại với người dùng (AskUserQuestion lần 2): CHỈ tạo cho đúng hạng mục vừa thêm/sửa
// trong CHÍNH LẦN lưu đó (touchedItemIds, tính trong submitOperationEstimate() — xem chú thích ở đó) —
// hạng mục khác trong CÙNG hồ sơ không bị đụng tới thì bỏ qua, dù đã có người phụ trách từ trước.
//
// Vận Hành > "Siêu Thị" > Giai đoạn Danh mục đầu tư — lưu/lưu lại bảng hạng mục (KHÔNG còn qua duyệt,
// CÓ THỂ lưu lại nhiều lần kể cả sau khi đã APPROVED — xem lib/recordActions.js submitOperationEstimate()).
// recordActions.submitOperationEstimate dùng CHUNG cho cả 2 collection.
// autoCreateOperationWorkItemsAfterEstimateSave() — gọi NGAY SAU KHI submitOperationEstimate() lưu thành
// công (MỚI, 11/2026 — xem chú thích đầy đủ tại buildAutoWorkItemsFromEstimate(), lib/recordActions.js,
// cho lý do đảo ngược quyết định thiết kế cũ + 2 rủi ro đã được xử lý). CỐ Ý bỏ qua im lặng (không throw,
// không chặn response lưu Danh mục đầu tư — đây là hệ quả PHỤ, lỗi ở bước này không được phép làm hỏng
// thao tác lưu Danh mục đầu tư chính) nếu: hồ sơ đã useConfirmStatus==='CONFIRMED' (hết giai đoạn Thực
// hiện) — khớp đúng điều kiện chặn của createOperationWorkItem() lúc tạo tay. Công Việc Gốc PHẢI insert
// XONG (có id thật trong CSDL) trước khi insert Công Việc Con tương ứng — buildAutoWorkItemsFromEstimate()
// đã trả về ĐÚNG THỨ TỰ (gốc trước, con sau) nên chỉ cần insert tuần tự theo mảng trả về, KHÔNG insert
// song song (Promise.all) — con cần biết chắc gốc đã ghi xong trước khi query lại existingWorkItems ở
// lượt lưu kế tiếp (không ảnh hưởng gì ở lượt NÀY vì con đã tự cầm sẵn rootWorkItem.id từ bộ nhớ, nhưng
// giữ tuần tự cho an toàn/dễ debug nếu sau này đổi logic).
// Trả về MẢNG các work item vừa tạo (rỗng nếu không tạo gì) — route gọi hàm này PHẢI đính kèm kết quả vào
// response (field "autoCreatedWorkItems") để client tự merge vào DB.operationWorkItems ngay, KHÔNG đợi
// F5/đăng nhập lại mới thấy (DB.operationWorkItems chỉ tải 1 LẦN lúc initDatabase() — xem core.js — mọi
// route tạo/sửa/xoá work item khác đều tự cập nhật lại DB.operationWorkItems phía client ngay sau khi gọi
// API thành công, route NÀY cũng phải làm y hệt dù việc tạo xảy ra "ngầm" chứ không phải do người dùng
// chủ động bấm nút tạo Công Việc).
async function autoCreateOperationWorkItemsAfterEstimateSave(user, savedRecord, sourceType, touchedItemIds) {
  if (savedRecord.useConfirmStatus === 'CONFIRMED') return [];
  try {
    const existingWorkItems = await getWorkItemsBySource(sourceType, savedRecord.id);
    const toCreate = recordActions.buildAutoWorkItemsFromEstimate(user, savedRecord, sourceType, savedRecord.estimateItems || [], existingWorkItems, touchedItemIds);
    for (const w of toCreate) {
      w.sourceType = sourceType;
      w.sourceId = savedRecord.id;
      await insertWorkItem(w);
    }
    return toCreate;
  } catch (err) {
    console.error(`⛔ autoCreateOperationWorkItemsAfterEstimateSave (${sourceType}/${savedRecord.id}):`, err.message);
    return [];
  }
}
// LỖI ĐÃ VÁ (rà soát chéo nhiều agent, 11/2026 — "race condition/TOCTOU giữa 2 lượt lưu Danh mục đầu tư
// đồng thời cho ĐÚNG 1 hồ sơ có thể tạo trùng Công Việc Gốc/Con"): autoCreateOperationWorkItemsAfterEstimateSave()
// TRƯỚC ĐÂY được gọi SAU KHI withLockedRecordForCollection() đã commit xong (khoá UPDLOCK/HOLDLOCK trên
// dòng hồ sơ đã nhả) — đọc existingWorkItems + insertWorkItem() lúc đó KHÔNG còn được khoá bảo vệ nữa, 2
// request lưu cùng lúc (double-click nút Lưu, hoặc client tự động gửi lại khi mất mạng) đều có thể cùng
// đọc "chưa liên kết" trước khi bên nào insert xong -> tạo trùng. Fix: gọi NGAY TRONG callback mutatorFn
// (vẫn đang giữ khoá dòng hồ sơ) — request thứ 2 (cùng id) bị chặn ở chính bước SELECT...WITH(UPDLOCK,
// HOLDLOCK) của withLockedRecordForCollection() cho tới khi request thứ 1 COMMIT xong (tức đã insertWorkItem()
// xong, vì đợi await bên trong callback trước khi return) -> request thứ 2 mới được đọc lại existingWorkItems
// VÀ LUÔN thấy đúng trạng thái mới nhất, không còn tạo trùng. touchedItemIds thu hẹp phạm vi tạo — xem
// chú thích submitOperationEstimate()/buildAutoWorkItemsFromEstimate().
router.post('/operationStoreOpenings/:id/estimate/submit', oneAtATime(openingKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const outInfo = {};
    const result = await withLockedRecordForCollection('operationStoreOpenings', itemId, async (item) => {
      const saved = recordActions.submitOperationEstimate(freshUser, item, req.body, 'OPERATION_STORE_OPENING', users, outInfo);
      outInfo.autoCreatedWorkItems = await autoCreateOperationWorkItemsAfterEstimateSave(freshUser, saved, 'OPERATION_STORE_OPENING', outInfo.touchedItemIds);
      return saved;
    });
    res.json({ ok: true, item: result, autoCreatedWorkItems: outInfo.autoCreatedWorkItems || [] });
  } catch (err) { handleError(res, `operationStoreOpenings/${req.params.id}/estimate/submit`, err); }
}));
router.post('/operationRepairs/:id/estimate/submit', oneAtATime(repairKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const outInfo = {};
    const result = await withLockedRecordForCollection('operationRepairs', itemId, async (item) => {
      const saved = recordActions.submitOperationEstimate(freshUser, item, req.body, 'OPERATION_REPAIR', users, outInfo);
      outInfo.autoCreatedWorkItems = await autoCreateOperationWorkItemsAfterEstimateSave(freshUser, saved, 'OPERATION_REPAIR', outInfo.touchedItemIds);
      return saved;
    });
    res.json({ ok: true, item: result, autoCreatedWorkItems: outInfo.autoCreatedWorkItems || [] });
  } catch (err) { handleError(res, `operationRepairs/${req.params.id}/estimate/submit`, err); }
}));

// Vận Hành > "Siêu Thị" > Giai đoạn Dự toán — "Lập lại" sau khi bị Từ chối (REJECTED -> DRAFT), xem
// lib/recordActions.js resetOperationEstimateToDraft() (audit Đợt 5, Giai đoạn 4).
router.post('/operationStoreOpenings/:id/estimate/reset', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationStoreOpenings', itemId, (item) => recordActions.resetOperationEstimateToDraft(freshUser, item, 'OPERATION_STORE_OPENING'));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationStoreOpenings/${req.params.id}/estimate/reset`, err); }
});
router.post('/operationRepairs/:id/estimate/reset', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationRepairs', itemId, (item) => recordActions.resetOperationEstimateToDraft(freshUser, item, 'OPERATION_REPAIR'));
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationRepairs/${req.params.id}/estimate/reset`, err); }
});

// Vận Hành > "Siêu Thị" > Giai đoạn Thực hiện + Nghiệm thu — cây công việc đa cấp, bảng SQL RIÊNG
// (dbo.OperationWorkItems, xem lib/operationWorkItemStore.js) — KHÔNG đi qua createForCollection/
// withLockedRecordForCollection (đó là engine cho dbo.Records, dùng cho hồ sơ có quy trình duyệt).
const operationWorkItemSourceTypes = new Set(['OPERATION_STORE_OPENING', 'OPERATION_REPAIR']);

// Đệ quy tính lại trạng thái từng CẤP CHA lên tới gốc, ngay sau khi 1 công việc lá đổi trạng thái —
// mỗi cấp tự tính lại theo ĐÚNG con trực tiếp của mình (recordActions.computeParentWorkItemStatus),
// rồi tiếp tục lên cấp trên nếu trạng thái vừa tính có thay đổi. Dừng khi tới gốc (parentWorkItemId
// null) hoặc hết cha để tra.
async function syncOperationWorkItemAncestors(parentWorkItemId, sourceType, sourceId) {
  let currentParentId = parentWorkItemId;
  while (currentParentId != null) {
    const all = await getWorkItemsBySource(sourceType, sourceId);
    const parent = all.find(w => w.id === currentParentId);
    if (!parent) break;
    const children = all.filter(w => w.parentWorkItemId === currentParentId);
    const newStatus = recordActions.computeParentWorkItemStatus(children);
    if (newStatus === parent.status) break; // không đổi -> các cấp trên cũng không cần tính lại
    await withLockedWorkItemById(currentParentId, (item) => {
      item.status = newStatus;
      // Mirror updateOperationWorkItemProgress(): completedAt chỉ server tự set lúc chuyển
      // DANG_NGHIEM_THU (dùng tính "Dự Kiến Nghiệm Thu") — cha cascade tự động cũng cần mốc này, không
      // chỉ công việc lá tự tay Nộp Nghiệm Thu mới có.
      if (newStatus === 'DANG_NGHIEM_THU' && !item.completedAt) item.completedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      item.history = item.history || [];
      item.history.push({ action: `STATUS_${newStatus}`, by: 'system', byName: 'Hệ thống (tự động)', time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) });
      return item;
    });
    currentParentId = parent.parentWorkItemId;
  }
}

// VHST-5: khi xoá 1 (nhánh) công việc, dọn sạch id đã xoá khỏi dependsOnWorkItemIds[] của MỌI công việc
// KHÁC còn lại cùng hồ sơ có tham chiếu tới — tránh để lại tham chiếu "chết" (dù updateOperationWorkItemProgress()
// đã tự bỏ qua id không tìm thấy khi kiểm tra cổng chặn, xem chú thích ở đó, nhưng dữ liệu vẫn nên sạch —
// "🔗 Phụ thuộc: ..." hiển thị ở dòng công việc mà lỡ trỏ tới việc đã xoá sẽ trông như lỗi dữ liệu).
// deletedIds = TOÀN BỘ id vừa xoá (item gốc + toàn bộ con cháu, xem deleteWorkItemsByIds() ở route
// /delete ngay dưới) — sourceType/sourceId của item vừa xoá (cả nhánh xoá luôn CÙNG 1 hồ sơ, kế thừa từ
// cha, xem createOperationWorkItem()).
async function cleanupOperationWorkItemDependenciesOnDelete(deletedIds, sourceType, sourceId) {
  if (!deletedIds || !deletedIds.length) return;
  const deletedSet = new Set(deletedIds);
  const remaining = await getWorkItemsBySource(sourceType, sourceId);
  const affected = remaining.filter(w => Array.isArray(w.dependsOnWorkItemIds) && w.dependsOnWorkItemIds.some(id => deletedSet.has(id)));
  for (const w of affected) {
    await withLockedWorkItemById(w.id, (item) => {
      item.dependsOnWorkItemIds = (item.dependsOnWorkItemIds || []).filter(id => !deletedSet.has(id));
      return item;
    });
  }
}

function collectOperationWorkItemDescendantIds(all, rootId) {
  const result = [];
  const queue = all.filter(w => w.parentWorkItemId === rootId).map(w => w.id);
  while (queue.length) {
    const id = queue.shift();
    result.push(id);
    all.filter(w => w.parentWorkItemId === id).forEach(w => queue.push(w.id));
  }
  return result;
}

// Tra hồ sơ gốc (operationStoreOpenings/operationRepairs) đúng 1 work item — dùng CHUNG cho mọi route
// thao tác trên work item (edit/progress/accept/delete) cần đối chiếu "toàn quyền quản lý hồ sơ"
// (recordActions.assertCanManageOperationRecord()/canManageOperationRecord() — creator +
// operationStoreOpenCreate/operationRepairCreate, hoặc operationRecordManageAll/admin). KHÔNG cache —
// creator không đổi nhưng operationRecordManageAll/quyền người gọi có thể vừa đổi qua route sửa quyền.
async function getOperationWorkItemSourceRecord(item) {
  const sourceCollection = item.sourceType === 'OPERATION_REPAIR' ? 'operationRepairs' : 'operationStoreOpenings';
  const sourceRecords = await getAllForCollection(sourceCollection);
  return sourceRecords.find(r => r.id === item.sourceId);
}

router.post('/operationWorkItems', oneAtATime(newWorkItemKey, async (req, res) => {
  try {
    const { freshUser, users } = await getFreshUser(req);
    const { sourceType, sourceId } = req.body || {};
    if (!operationWorkItemSourceTypes.has(sourceType)) return res.status(400).json({ error: 'sourceType không hợp lệ' });
    const srcId = Number(sourceId);
    if (!Number.isFinite(srcId)) return res.status(400).json({ error: 'sourceId không hợp lệ' });
    const sourceCollection = sourceType === 'OPERATION_STORE_OPENING' ? 'operationStoreOpenings' : 'operationRepairs';
    const sourceRecords = await getAllForCollection(sourceCollection);
    const sourceRecord = sourceRecords.find(r => r.id === srcId);
    if (!sourceRecord) return res.status(404).json({ error: 'Không tìm thấy hồ sơ nguồn' });

    const siblings = await getWorkItemsBySource(sourceType, srcId);
    // Kỳ Thực Hiện đúng hồ sơ này — createOperationWorkItem() tự validate periodId (công việc gốc bắt
    // buộc chọn đúng kỳ đang "Đang thực hiện"), xem lib/createValidation.js operationExecutionPeriods.
    const allPeriods = await getAllForCollection('operationExecutionPeriods');
    const periodsForSource = allPeriods.filter(p => p.sourceType === sourceType && p.sourceId === srcId);
    const formTemplates = await getAppDataValue('formTemplates');
    const newItem = recordActions.createOperationWorkItem(freshUser, req.body, sourceRecord, siblings, periodsForSource, users, sourceType, formTemplates);
    newItem.sourceType = sourceType;
    newItem.sourceId = srcId;
    await insertWorkItem(newItem);
    // Audit nghiệp vụ (đợt 4): thêm việc CON mới vào 1 cha đang "Đang nghiệm thu" (cha CHƯA
    // DA_NGHIEM_THU nên createOperationWorkItem() vẫn cho phép, xem chú thích ở đó) làm cha bị "kẹt" sai
    // trạng thái — trước đây CHỈ /progress và /accept mới gọi syncOperationWorkItemAncestors(), route tạo
    // mới này thì không, nên cha không được tính lại dù tập hợp con vừa đổi. Gọi lại ngay sau khi tạo,
    // giống hệt 2 route kia — nếu không có cha (newItem.parentWorkItemId null) hàm tự no-op ở vòng lặp đầu.
    await syncOperationWorkItemAncestors(newItem.parentWorkItemId, sourceType, srcId);
    res.json({ ok: true, item: newItem });
  } catch (err) { handleError(res, 'operationWorkItems', err); }
}));

// POST /api/records/operationExecutionPeriods/:id/start — "Bắt Đầu Kỳ" (CHUA_BAT_DAU -> DANG_THUC_HIEN),
// mở khoá chọn kỳ này khi tạo công việc gốc — xem lib/recordActions.js startOperationExecutionPeriod().
router.post('/operationExecutionPeriods/:id/start', oneAtATime(executionPeriodKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): route này trước đây không gác hasModuleAccessServer()
    // — tắt moduleAccess.vanHanh cho 1 tài khoản (còn giữ operationRecordManageAll) vẫn "Bắt Đầu" được
    // Kỳ Thực Hiện qua API dù tab Vận Hành đã bị ẩn.
    if (!hasModuleAccessServer(freshUser, 'vanHanh')) {
      return res.status(403).json({ error: 'Module Vận Hành đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
    }
    // Cần đọc sẵn hồ sơ gốc (operationStoreOpenings/operationRepairs) để đối chiếu quyền "toàn quyền
    // quản lý hồ sơ" (assertCanManageOperationRecord() — creator + operationStoreOpenCreate/
    // operationRepairCreate, hoặc operationRecordManageAll/admin) — Kỳ Thực Hiện cũng có sẵn
    // sourceType/sourceId nên dùng lại ĐÚNG getOperationWorkItemSourceRecord() (tên hàm chung, không chỉ
    // riêng work item) thay vì lặp lại logic tra collection lần thứ 2.
    const result = await withLockedRecordForCollection('operationExecutionPeriods', itemId, async (item) => {
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      return recordActions.startOperationExecutionPeriod(freshUser, item, sourceRecord);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationExecutionPeriods/${req.params.id}/start`, err); }
}));

router.post('/operationWorkItems/:id/progress', oneAtATime(workItemKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const { status: newStatus, note } = req.body || {};
    let sourceType, sourceId;
    const result = await withLockedWorkItemById(itemId, async (item) => {
      sourceType = item.sourceType; sourceId = item.sourceId;
      const all = await getWorkItemsBySource(item.sourceType, item.sourceId);
      const children = all.filter(w => w.parentWorkItemId === item.id);
      // sourceRecord CHỈ dùng cho nhánh override "toàn quyền quản lý hồ sơ" — cơ chế chính assignedTo[]
      // (isOwner) không đổi, xem lib/recordActions.js updateOperationWorkItemProgress().
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      // VHST-5: truyền "all" (toàn bộ work item cùng hồ sơ, vừa đọc ở trên) làm itemsForSource cho cổng
      // chặn "🔗 Liên kết" (updateOperationWorkItemProgress() tự tra trạng thái từng công việc trong
      // item.dependsOnWorkItemIds[] qua tham số này).
      return recordActions.updateOperationWorkItemProgress(freshUser, item, children, newStatus, note, sourceRecord, all);
    });
    await syncOperationWorkItemAncestors(result.parentWorkItemId, sourceType, sourceId);
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationWorkItems/${req.params.id}/progress`, err); }
}));

// POST /api/records/operationWorkItems/:id/edit — sửa thông tin công việc (title/mô tả/người phụ
// trách[]/người nghiệm thu chỉ định/hạn/nghiệm thu ngay-sau N ngày) — xem lib/recordActions.js
// editOperationWorkItem(). Quyền sửa nay CHỈ theo "toàn quyền quản lý hồ sơ" (đã RÚT GỌN "Người Phụ
// Trách" khỏi vai trò cấp quyền) — cần load sourceRecord (KHÔNG cache vì quyền/creator có thể vừa đổi)
// để editOperationWorkItem() tự đối chiếu.
router.post('/operationWorkItems/:id/edit', oneAtATime(workItemKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedWorkItemById(itemId, async (item) => {
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      // hasChildren — cần cho editOperationWorkItem() đối chiếu Ngày bắt đầu/Tần suất cập nhật tiến độ
      // (VHST-4, CHỈ việc LÁ), cùng cách tính hasChildren dùng ở buildOperationWorkItemRows() client.
      const all = await getWorkItemsBySource(item.sourceType, item.sourceId);
      const hasChildren = all.some(w => w.parentWorkItemId === item.id);
      return recordActions.editOperationWorkItem(freshUser, item, req.body || {}, users, sourceRecord, hasChildren);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationWorkItems/${req.params.id}/edit`, err); }
}));

// POST /api/records/operationWorkItems/:id/dependencies — VHST-5: "🔗 Liên kết" công việc (chọn nhiều
// công việc LÁ khác cùng hồ sơ mà item này PHỤ THUỘC vào — dependsOnWorkItemIds) — route sub-endpoint
// RIÊNG (mirror /edit, /progress, /accept — mỗi route chỉ đổi đúng phần dữ liệu của thao tác đó), xem
// lib/recordActions.js setOperationWorkItemDependencies().
router.post('/operationWorkItems/:id/dependencies', oneAtATime(workItemKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedWorkItemById(itemId, async (item) => {
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      // itemsForSource/hasChildren — CÙNG cách tính dùng ở route /edit ngay trên (toàn bộ work item cùng
      // sourceType/sourceId, đối chiếu parentWorkItemId để biết item đang sửa có con hay không).
      const all = await getWorkItemsBySource(item.sourceType, item.sourceId);
      const hasChildren = all.some(w => w.parentWorkItemId === item.id);
      return recordActions.setOperationWorkItemDependencies(freshUser, item, req.body || {}, all, hasChildren, sourceRecord);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationWorkItems/${req.params.id}/dependencies`, err); }
}));

// POST /api/records/operationWorkItems/:id/contract — C2: "Giá trị hợp đồng" + tệp đính kèm hợp đồng
// (route sub-endpoint RIÊNG, mirror /dependencies — xem lib/recordActions.js updateOperationWorkItemContract()
// cho lý do tách riêng khỏi /edit: quyền mở rộng cho CẢ người phụ trách, không chỉ toàn quyền hồ sơ).
router.post('/operationWorkItems/:id/contract', oneAtATime(workItemKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedWorkItemById(itemId, async (item) => {
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      const exemptFileUrls = (item.contractAttachments || []).map(a => a?.fileUrl).filter(Boolean);
      const updated = recordActions.updateOperationWorkItemContract(freshUser, item, req.body || {}, sourceRecord);
      // LỖI ĐÃ VÁ (agent kiểm toán độc lập C2): thiếu assertPayloadFileUrlsOwnedByUser() — cùng lớp lỗ
      // hổng "giả mạo quyền sở hữu file" đã vá ở 14 route khác (VD hrProcesses/:id/attachments ngay
      // trên) — người có quyền sửa Giá Trị Hợp Đồng CỦA VIỆC NÀY (toàn quyền/phụ trách) có thể gửi
      // fileUrl THẬT của người khác ở module khác để "gắn" vào contractAttachments, rồi tải được qua
      // lib/fileAuthz.js checker mới thêm — exemptFileUrls giữ nguyên tệp cũ đã có sẵn, chỉ soát tệp
      // MỚI xuất hiện trong payload.
      await assertPayloadFileUrlsOwnedByUser({ contractAttachments: updated.contractAttachments }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationWorkItems/${req.params.id}/contract`, err); }
}));

// POST /api/records/operationWorkItems/:id/reassign — "🔁 Giao Lại" (MỚI, 11/2026 — route sub-endpoint
// RIÊNG, mirror /contract: quyền mở cho CẢ người phụ trách đang được gán VÀ toàn quyền quản lý hồ sơ, xem
// lib/recordActions.js reassignOperationWorkItem() cho lý do tách riêng khỏi /edit).
router.post('/operationWorkItems/:id/reassign', oneAtATime(workItemKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedWorkItemById(itemId, async (item) => {
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      return recordActions.reassignOperationWorkItem(freshUser, item, req.body || {}, users, sourceRecord);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationWorkItems/${req.params.id}/reassign`, err); }
}));

router.post('/operationWorkItems/:id/accept', oneAtATime(workItemKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    let sourceType, sourceId, parentWorkItemId;
    const result = await withLockedWorkItemById(itemId, async (item) => {
      sourceType = item.sourceType; sourceId = item.sourceId; parentWorkItemId = item.parentWorkItemId;
      const all = await getWorkItemsBySource(item.sourceType, item.sourceId);
      const children = all.filter(w => w.parentWorkItemId === item.id);
      // sourceRecord CHỈ dùng cho nhánh override "toàn quyền quản lý hồ sơ" — cơ chế chính
      // acceptorUsername (isOwner) không đổi, xem lib/recordActions.js acceptOperationWorkItem().
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      return recordActions.acceptOperationWorkItem(freshUser, item, children, req.body || {}, sourceRecord);
    });
    await syncOperationWorkItemAncestors(parentWorkItemId, sourceType, sourceId);
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationWorkItems/${req.params.id}/accept`, err); }
}));

// LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình): trước đây route này đọc item qua
// getAllWorkItems() THƯỜNG (không khoá) rồi mới xác thực + DELETE ở 2 bước tách rời, khác /progress và
// /accept (đều khoá xuyên suốt qua withLockedWorkItemById()) — 1 yêu cầu "Nghiệm thu" commit đúng lúc
// giữa 2 bước có thể khiến công việc ĐÃ NGHIỆM THU XONG vẫn bị xoá. Nay dùng withLockedWorkItemByIdForDelete()
// (lib/operationWorkItemStore.js) — khoá UPDLOCK/HOLDLOCK dòng gốc, đọc lại descendantIds/sourceRecord
// MỚI NHẤT bên trong, rồi DELETE cả nhánh NGAY TRONG CÙNG 1 giao dịch với bước đọc-kiểm tra.
// LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Trung bình — TOCTOU hẹp còn
// sót lại): `all` trước đây tự đọc qua getWorkItemsBySource() THƯỜNG (không khoá, không nằm trong cùng
// giao dịch với bước DELETE) — nay dùng thẳng `allLockedItems` (tham số thứ 2) mà
// withLockedWorkItemByIdForDelete() đã khoá UPDLOCK/HOLDLOCK NGAY TRONG transaction, xem chú thích đầy
// đủ tại đó — không còn đọc gì không khoá trước khi quyết định danh sách xoá nữa.
router.post('/operationWorkItems/:id/delete', oneAtATime(workItemKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    let capturedItem = null;
    const { idsDeleted } = await withLockedWorkItemByIdForDelete(itemId, async (item, allLockedItems) => {
      capturedItem = item;
      const descendantIds = collectOperationWorkItemDescendantIds(allLockedItems, itemId);
      const sourceRecord = await getOperationWorkItemSourceRecord(item);
      const descendants = allLockedItems.filter(w => descendantIds.includes(w.id));
      return recordActions.deleteOperationWorkItem(freshUser, item, descendantIds, sourceRecord, descendants);
    });
    // VHST-5: dọn sạch dependsOnWorkItemIds[] ở các công việc KHÁC còn lại có trỏ tới (nhánh) vừa xoá.
    await cleanupOperationWorkItemDependenciesOnDelete(idsDeleted, capturedItem.sourceType, capturedItem.sourceId);
    await syncOperationWorkItemAncestors(capturedItem.parentWorkItemId, capturedItem.sourceType, capturedItem.sourceId);
    res.json({ ok: true });
  } catch (err) { handleError(res, `operationWorkItems/${req.params.id}/delete`, err); }
}));

// POST /api/records/(operationStoreOpenings|operationRepairs)/:id/confirm-use — mốc CẤP HỒ SƠ "Xác
// Nhận Đưa Vào Sử Dụng" (chỉ mở khi TOÀN BỘ cây công việc đã "Đã nghiệm thu") — xem lib/recordActions.js
// confirmOperationUse().
router.post('/operationStoreOpenings/:id/confirm-use', oneAtATime(openingKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationStoreOpenings', itemId, async (item) => {
      const workItems = await getWorkItemsBySource('OPERATION_STORE_OPENING', itemId);
      return recordActions.confirmOperationUse(freshUser, item, workItems, 'OPERATION_STORE_OPENING');
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationStoreOpenings/${req.params.id}/confirm-use`, err); }
}));

router.post('/operationRepairs/:id/confirm-use', oneAtATime(repairKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationRepairs', itemId, async (item) => {
      const workItems = await getWorkItemsBySource('OPERATION_REPAIR', itemId);
      return recordActions.confirmOperationUse(freshUser, item, workItems, 'OPERATION_REPAIR');
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationRepairs/${req.params.id}/confirm-use`, err); }
}));

// POST /api/records/operationRepairs/:id/cancel — "🚫 Hủy" đề xuất (A2, 11/2026, yêu cầu QA) — đổi
// status sang CANCELLED, KHÔNG xoá vật lý (xem rejectOperationDelete() ngay trên, quyết định nghiệp vụ
// chặn xoá hồ sơ Sửa Chữa/Mở Mới vẫn giữ nguyên) — xem lib/recordActions.js cancelOperationRecord().
router.post('/operationRepairs/:id/cancel', oneAtATime(repairKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationRepairs', itemId, async (item) => {
      const workItems = await getWorkItemsBySource('OPERATION_REPAIR', itemId);
      return recordActions.cancelOperationRecord(freshUser, item, 'OPERATION_REPAIR', workItems);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationRepairs/${req.params.id}/cancel`, err); }
}));

// POST /api/records/operationRepairs/:id/update — "✏️ Sửa Đề Xuất" (A3, 11/2026, yêu cầu QA) — sửa
// Tiêu đề/Ngân sách/Mô tả/tệp đính kèm, xem lib/recordActions.js updateOperationRepairDetails() (tự
// chặn sửa Tiêu đề/Ngân sách khi hồ sơ đã có công việc triển khai).
router.post('/operationRepairs/:id/update', oneAtATime(repairKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationRepairs', itemId, async (item) => {
      const workItems = await getWorkItemsBySource('OPERATION_REPAIR', itemId);
      return recordActions.updateOperationRepairDetails(freshUser, item, req.body || {}, workItems);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationRepairs/${req.params.id}/update`, err); }
}));

// POST /api/records/operationStoreOpenings/:id/cancel — "🚫 Hủy" đề xuất (đối xứng A2 operationRepairs,
// phản hồi người dùng 11/2026 — "Mở Mới" trước đây thiếu hẳn route này dù modal chi tiết dùng chung đã
// có sẵn nút). cancelOperationRecord() đã generic theo sourceType, không cần hàm riêng.
router.post('/operationStoreOpenings/:id/cancel', oneAtATime(openingKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationStoreOpenings', itemId, async (item) => {
      const workItems = await getWorkItemsBySource('OPERATION_STORE_OPENING', itemId);
      return recordActions.cancelOperationRecord(freshUser, item, 'OPERATION_STORE_OPENING', workItems);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationStoreOpenings/${req.params.id}/cancel`, err); }
}));

// POST /api/records/operationStoreOpenings/:id/update — "✏️ Sửa Đề Xuất" (đối xứng A3 operationRepairs)
// — sửa Tên Siêu Thị/Địa Điểm/Diện Tích/Ngân Sách/Người Phụ Trách/Ghi Chú, xem lib/recordActions.js
// updateOperationStoreOpeningDetails() (tự chặn sửa field định danh/ngân sách khi đã có công việc triển khai).
router.post('/operationStoreOpenings/:id/update', oneAtATime(openingKey, async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('operationStoreOpenings', itemId, async (item) => {
      const workItems = await getWorkItemsBySource('OPERATION_STORE_OPENING', itemId);
      return recordActions.updateOperationStoreOpeningDetails(freshUser, item, req.body || {}, workItems, users);
    });
    res.json({ ok: true, item: result });
  } catch (err) { handleError(res, `operationStoreOpenings/${req.params.id}/update`, err); }
}));

// POST /api/records/budgetTemplates/:id/update — sửa tên/cột bổ sung 1 mẫu ngân sách đã tạo.
router.post('/budgetTemplates/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('budgetTemplates', itemId, (item) =>
      recordActions.updateBudgetTemplate(freshUser, item, req.body)
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `budgetTemplates/${req.params.id}/update`, err);
  }
});

// ===================== HỖ TRỢ IT =====================
router.post('/itPriceApprovals/:id/delete', (req, res) => deleteAdminOnly(req, res, 'itPriceApprovals'));

// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): 7 route hành động itPriceApprovals bên dưới
// (apply/claim-apply/release-apply-claim/request-info/submit-supplement/request-emergency-reject/
// approve-emergency-reject/deny-emergency-reject) trước đây chỉ gác bằng quyền cờ phẳng
// (itPriceSupport/itPriceEmergencyRejectApprove...), hoàn toàn bỏ qua "Khối 0"
// (canAccessItPriceApprovalModuleServer() — phân biệt module Mua Hàng/Vận Hành theo priceType, xem
// lib/recordViewScope.js) mà routes/workflow.js đã áp dụng đúng cho bước DUYỆT/TỪ CHỐI thường (xem
// assertWorkflowModuleAccess()). Admin tắt module Mua Hàng/Vận Hành cho 1 tài khoản (còn sót quyền chi
// tiết) vẫn thao tác được các route này qua API trực tiếp. Hàm dùng chung, gọi ngay SAU khi đã khoá+đọc
// được item (cần item.priceType, chưa có sẵn ở đầu route như các module khác).
function assertItPriceApprovalModuleAccess(user, item, appData) {
  if (!canAccessItPriceApprovalModuleServer(user, item.priceType, appData)) {
    throw new HttpError(403, 'Module này đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại');
  }
}

// "Xác nhận đã áp giá" — sau khi đề xuất đã APPROVED (qua POST /api/workflow/itPriceApprovals/:id/approve,
// dùng chung engine với docs/carRegs), người Hỗ Trợ IT áp giá vào hệ thống bán hàng ngoài app rồi bấm
// xác nhận NGAY TẠI ĐÂY — route riêng, không đi qua routes/workflow.js vì đây không phải 1 bước duyệt.
router.post('/itPriceApprovals/:id/apply', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      return recordActions.applyPriceApproval(freshUser, item);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/apply`, err);
  }
});

// "Tôi đang xử lý" — 1 người trong đội Hỗ Trợ IT khoá đề xuất này về mình trước khi áp giá, để
// chỉ chính người đó (hoặc admin) mới xác nhận hoàn thành được sau này (xem claimPriceApply()).
router.post('/itPriceApprovals/:id/claim-apply', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      return recordActions.claimPriceApply(freshUser, item);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/claim-apply`, err);
  }
});

// Huỷ nhận xử lý — trả đề xuất về hàng đợi chung cho người khác trong đội nhận lại (xem
// releasePriceApplyClaim()).
router.post('/itPriceApprovals/:id/release-apply-claim', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      return recordActions.releasePriceApplyClaim(freshUser, item);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/release-apply-claim`, err);
  }
});

// "Yêu Cầu Bổ Sung" từ đội Hỗ Trợ IT (sau khi đã APPROVED, trước khi áp giá) — dùng chung
// item.infoRequests với nhánh REQUEST_INFO của người duyệt phòng ban (POST /api/workflow/
// itPriceApprovals/:id/request-info, xem lib/workflowEngine.js).
router.post('/itPriceApprovals/:id/request-info', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      return recordActions.requestPriceInfoFromIt(freshUser, item, req.body);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/request-info`, err);
  }
});

// Người đề xuất SỬA LẠI TOÀN BỘ thông tin đề xuất để phản hồi 1 yêu cầu bổ sung đang chờ (từ CẢ 2
// nguồn approver/IT) — tệp bảng giá mới (nếu có gửi kèm) được THÊM VÀO, không thay thế tệp trước đó
// (xem submitPriceSupplementFile()). exemptFileUrls giờ gồm CẢ files/extraFiles/customData hiện có
// trên hồ sơ (bắt trước khi gọi hàm, vì hàm mutate thẳng `item`) — field nào người đề xuất GIỮ NGUYÊN
// (không đổi) không bị soát lại quyền sở hữu, chỉ field/tệp MỚI thêm/đổi mới cần soát (mirror đúng
// khuôn 14+ route "Sửa" khác đã có, xem assertPayloadFileUrlsOwnedByUser()).
router.post('/itPriceApprovals/:id/submit-supplement', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, async (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      const exemptFileUrls = new Set();
      collectFileUrlsDeep({ files: item.files, extraFiles: item.extraFiles, customData: item.customData }, exemptFileUrls);
      const updated = recordActions.submitPriceSupplementFile(freshUser, item, req.body, appData);
      await assertPayloadFileUrlsOwnedByUser({ files: updated.files, extraFiles: updated.extraFiles, customData: updated.customData }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/submit-supplement`, err);
  }
});

// "Từ chối khẩn cấp" — người đã duyệt bước cuối cùng đổi ý SAU khi đã duyệt (APPROVED), TRƯỚC khi IT
// áp giá thật — gửi yêu cầu cho người có quyền itPriceEmergencyRejectApproveWholesale/Retail (đúng
// priceType, tách riêng 10/2026) xét duyệt (xem
// requestItPriceEmergencyReject()/approveItPriceEmergencyReject()/denyItPriceEmergencyReject() ở
// lib/recordActions.js). Được duyệt -> hồ sơ REJECTED giống hệt bị từ chối bước thường.
router.post('/itPriceApprovals/:id/request-emergency-reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      return recordActions.requestItPriceEmergencyReject(freshUser, item, req.body);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/request-emergency-reject`, err);
  }
});

router.post('/itPriceApprovals/:id/approve-emergency-reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      return recordActions.approveItPriceEmergencyReject(freshUser, item);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/approve-emergency-reject`, err);
  }
});

router.post('/itPriceApprovals/:id/deny-emergency-reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    const result = await withLockedRecordForCollection('itPriceApprovals', itemId, (item) => {
      assertItPriceApprovalModuleAccess(freshUser, item, appData);
      return recordActions.denyItPriceEmergencyReject(freshUser, item, req.body);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itPriceApprovals/${req.params.id}/deny-emergency-reject`, err);
  }
});

// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): 7 route hành động /itSupportTickets/... bên dưới
// (claim/update-status/comment/cancel/escalate/approve-escalation/deny-escalation) trước đây KHÔNG gác
// Khối 0 — khác itPriceApprovals ngay phía trên đã có assertItPriceApprovalModuleAccess(). Mirror ĐÚNG
// khuôn router.use('/carRegs', ...).
router.use('/itSupportTickets', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'itSupport')) {
    return res.status(403).json({ error: 'Module Hỗ Trợ IT đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Thấp): ticket sinh ra từ 1 task nhãn IT trong quy trình Nhân
// Sự (sourceType==='HR_PROCESS_TASK', xem createItTicketForHrTask() ở lib/recordActions.js) ghi
// linkedTicketId lên ĐÚNG task đó để chặn tạo trùng ticket ("Việc này đã có ticket Hỗ Trợ IT liên kết
// rồi") — nhưng xoá hẳn ticket (Thùng Rác) trước đây KHÔNG dọn lại linkedTicketId trên task, khiến task
// vĩnh viễn không tạo lại ticket mới được dù ticket cũ đã không còn tồn tại. Dọn ngay sau khi xoá thành
// công (không dọn TRƯỚC delete để tránh mất đồng bộ nếu delete thất bại giữa chừng).
router.post('/itSupportTickets/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    let deletedItem = null;
    await deleteRecordForCollection('itSupportTickets', itemId, (item) => {
      assertAdminForDelete(freshUser);
      deletedItem = item;
    }, { username: freshUser.username, name: freshUser.name });
    if (deletedItem && deletedItem.sourceType === 'HR_PROCESS_TASK' && deletedItem.sourceId != null) {
      await withLockedRecordForCollection('hrProcesses', deletedItem.sourceId, (process) => {
        const task = (process.tasks || []).find(t => t.taskId === Number(deletedItem.sourceTaskId));
        if (task && task.linkedTicketId === itemId) task.linkedTicketId = null;
        return process;
      }).catch(() => {}); // quy trình Nhân Sự nguồn có thể đã bị xoá/không còn — không chặn việc xoá ticket vì lý do này
    }
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/delete`, err);
  }
});

router.post('/itSupportTickets/:id/claim', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itSupportTickets', itemId, (item) =>
      recordActions.claimItTicket(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/claim`, err);
  }
});

router.post('/itSupportTickets/:id/update-status', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itSupportTickets', itemId, (item) =>
      recordActions.updateItTicketStatus(freshUser, item, req.body));
    // Ticket sinh ra từ 1 task nhãn IT trong quy trình Nhân Sự > Onboarding/Offboarding (sourceType, xem
    // createItTicketForHrTask() ở lib/recordActions.js) vừa chuyển DONE -> ghi lại kết quả IT báo cáo
    // (resolutionNote) ngược về ĐÚNG task (qua sourceTaskId) đã sinh ra ticket này. update-status chỉ
    // chuyển DONE ĐÚNG 1 lần (chặn sửa tiếp sau DONE/CANCELLED, xem updateItTicketStatus()) nên nhánh
    // này không chạy lặp. KHÔNG BAO GIỜ GHI vào DB.users ở đây — chỉ ĐỌC (đã có sẵn `users` từ
    // getFreshUser() ở trên, không thêm truy vấn nào) để cổng người-kế-nhiệm trong
    // computeHrProcessProgress() (xem lib/recordActions.js) hoạt động đúng cả trên nhánh phụ này, phòng
    // trường hợp chính task IT (VD "Vô hiệu hoá tài khoản") lại là task cuối cùng khiến Offboarding đủ
    // điều kiện tự Hoàn Tất. Lỗi ở bước ghi ngược (hiếm — hồ sơ liên kết đã bị xoá...) KHÔNG làm hỏng
    // việc IT vừa hoàn tất ticket (đã commit xong ở bước trên) — chỉ log lại để tra cứu sau, cùng tinh
    // thần learnLicenseType() ở routes/create.js (tiện ích phụ không được phép làm hỏng thao tác chính
    // đã thành công).
    if (result.status === 'DONE' && result.sourceType && result.sourceId != null) {
      const linkedCollection = recordActions.HR_LIFECYCLE_TICKET_SOURCE_COLLECTION[result.sourceType];
      if (linkedCollection) {
        try {
          const linkedItem = await withLockedRecordForCollection(linkedCollection, result.sourceId, employmentEnd.withPlan((item) =>
            recordActions.applyItTicketCompletionToHrProcessTask(freshUser, item, result, users), freshUser));
          await syncEmployeeProfileOnHrCompletion(linkedItem, `itSupportTickets/${itemId}/update-status`);
          // Việc IT có thể là việc cuối cùng làm Offboarding hoàn tất: xử lý hồ sơ, hợp đồng, tài khoản như complete-task/skip-task.
          await employmentEnd.advance(linkedCollection, linkedItem);
        } catch (linkErr) {
          console.error(`itSupportTickets/${itemId}/update-status: lỗi ghi ngược hồ sơ ${linkedCollection}/${result.sourceId}:`, linkErr.message);
        }
      }
    }
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/update-status`, err);
  }
});

router.post('/itSupportTickets/:id/comment', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itSupportTickets', itemId, (item) =>
      recordActions.addItTicketComment(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/comment`, err);
  }
});

router.post('/itSupportTickets/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itSupportTickets', itemId, (item) =>
      recordActions.cancelItTicket(freshUser, item));
    // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "Huỷ ticket IT không gỡ linkedTicketId trên task HR"): ticket
    // sinh ra từ 1 task nhãn IT trong quy trình Onboarding/Offboarding (sourceType, xem
    // createItTicketForHrTask() ở lib/recordActions.js) vừa chuyển CANCELLED -> gỡ linkedTicketId trên
    // ĐÚNG task (qua sourceTaskId) để task đó tạo lại được ticket mới nếu cần — cùng khuôn nhánh ghi
    // ngược khi ticket chuyển DONE ở POST /itSupportTickets/:id/update-status ngay trên. Lỗi ở bước ghi
    // ngược (hiếm — hồ sơ liên kết đã bị xoá...) KHÔNG làm hỏng việc huỷ ticket (đã commit xong ở bước
    // trên) — chỉ log lại để tra cứu sau, cùng tinh thần nhánh update-status.
    if (result.status === 'CANCELLED' && result.sourceType && result.sourceId != null) {
      const linkedCollection = recordActions.HR_LIFECYCLE_TICKET_SOURCE_COLLECTION[result.sourceType];
      if (linkedCollection) {
        try {
          await withLockedRecordForCollection(linkedCollection, result.sourceId, (item) =>
            recordActions.clearLinkedTicketOnHrProcessTask(freshUser, item, result));
        } catch (linkErr) {
          console.error(`itSupportTickets/${itemId}/cancel: lỗi ghi ngược hồ sơ ${linkedCollection}/${result.sourceId}:`, linkErr.message);
        }
      }
    }
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/cancel`, err);
  }
});

// Leo thang phê duyệt (xem escalateItTicket() ở lib/recordActions.js) — cần usersList để xác thực
// approverUsername thực sự tồn tại/còn active, nên dùng getFreshUser(req).users (req.allUsers).
router.post('/itSupportTickets/:id/escalate', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itSupportTickets', itemId, (item) =>
      recordActions.escalateItTicket(freshUser, item, req.body, users));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/escalate`, err);
  }
});

// Đổi người duyệt khi đang chờ (v33.45). Body: { approverUsername }.
router.post('/itSupportTickets/:id/change-approver', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    res.json({ ok: true, item: await withLockedRecordForCollection('itSupportTickets', itemId, (item) => recordActions.changeItTicketApprover(freshUser, item, req.body, users)) });
  } catch (err) { handleError(res, `itSupportTickets/${req.params.id}/change-approver`, err); }
});

router.post('/itSupportTickets/:id/approve-escalation', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itSupportTickets', itemId, (item) =>
      recordActions.approveItTicketEscalation(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/approve-escalation`, err);
  }
});

router.post('/itSupportTickets/:id/deny-escalation', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itSupportTickets', itemId, (item) =>
      recordActions.denyItTicketEscalation(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itSupportTickets/${req.params.id}/deny-escalation`, err);
  }
});

// ===================== NHÂN SỰ ("HCRC Đồng Hành" — hỏi & đáp) =====================
// Câu hỏi được TẠO qua engine chung (POST /api/create/hrFeedback, xem lib/createValidation.js) — ở đây
// chỉ còn 2 hành động sau khi đã tồn tại: Nhân Sự trả lời, và nhân viên đánh dấu đã đọc phản hồi.
router.post('/hrFeedback/:id/delete', (req, res) => deleteAdminOnly(req, res, 'hrFeedback'));

// LỖI ĐÃ VÁ (đợt rà soát quyền phẳng/ownership toàn hệ thống, 10/2026): cả 3 route dưới đây trước đây
// KHÔNG gác hasModuleAccessServer() ("Khối 0") — khác với routes/employeeProfile.js/routes/payroll.js đã
// tự gác Mục 0 ngay đầu router. Quyền phẳng (nhanSuManage) + ownership (creator) vẫn đúng nên không mất
// toàn vẹn dữ liệu, nhưng admin tắt moduleAccess.internal/hr cho 1 tài khoản cụ thể trước đây không chặn
// được API gọi trực tiếp (chỉ ẩn đúng nút ở client) — mirror ĐÚNG canAccessHrFeedbackModuleServer() (lib/
// recordViewScope.js, đã OR 2 nhánh 'internal'/'hr' dùng cho khâu XEM) để dùng CHUNG 1 nguồn chân lý.
router.post('/hrFeedback/:id/respond', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!canAccessHrFeedbackModuleServer(freshUser)) {
      throw new HttpError(403, 'Module này đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại');
    }
    const result = await withLockedRecordForCollection('hrFeedback', itemId, (item) =>
      recordActions.respondToHrFeedback(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `hrFeedback/${req.params.id}/respond`, err);
  }
});

// Người hỏi tự rút lại câu hỏi của chính mình khi Nhân Sự CHƯA trả lời (canWithdrawHrFeedback() ở
// lib/recordActions.js) — mirror khuôn "Hủy khi PENDING" của officeReqs/carRegs/vppRegistrations/licenses.
router.post('/hrFeedback/:id/withdraw', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!canAccessHrFeedbackModuleServer(freshUser)) {
      throw new HttpError(403, 'Module này đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại');
    }
    const result = await withLockedRecordForCollection('hrFeedback', itemId, (item) =>
      recordActions.withdrawHrFeedback(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `hrFeedback/${req.params.id}/withdraw`, err);
  }
});

router.post('/hrFeedback/:id/mark-read', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!canAccessHrFeedbackModuleServer(freshUser)) {
      throw new HttpError(403, 'Module này đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại');
    }
    const result = await withLockedRecordForCollection('hrFeedback', itemId, (item) =>
      recordActions.markHrFeedbackRead(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `hrFeedback/${req.params.id}/mark-read`, err);
  }
});

// ===================== NHÂN SỰ > Onboarding / Offboarding (v2 — checklist theo giai đoạn) =====================
// Quy trình được TẠO qua engine chung (POST /api/create/hrProcesses, xem lib/createValidation.js) với
// tasks[] đã tự sinh sẵn — mọi thao tác VẬN HÀNH sau đó (hoàn thành/bỏ qua/giao lại task, huỷ quy
// trình, đính kèm file, tạo ticket IT cho 1 task) là các route dưới đây, đều khoá record qua
// withLockedRecordForCollection() rồi gọi đúng hàm tương ứng ở lib/recordActions.js.

// Hồ Sơ Nhân Sự (Phần C, đợt 1/4 module Nhân Sự) — computeHrProcessProgress() ở lib/recordActions.js tự
// chuyển item.status='COMPLETED' + push đúng 1 dòng history {action:'COMPLETED'} NGAY LÚC transition (từ
// bất kỳ đường nào dẫn tới đó: complete-task/skip-task/IT-ticket-hoàn-tất) — nên "dòng history cuối cùng
// là COMPLETED" là tín hiệu đáng tin để biết ĐÚNG LƯỢT GỌI NÀY vừa hoàn tất quy trình (không phải quy
// trình đã COMPLETED từ trước). Đây là 1 ghi có tác dụng phụ CHÉO COLLECTION (hrProcesses ->
// employeeProfiles, 2 khoá AppData/Records khác nhau, không atomic được với nhau) — cùng tinh thần
// learnLicenseType() ở routes/create.js: lỗi ở bước phụ này KHÔNG được phép làm hỏng thao tác chính đã
// commit xong, chỉ log lại để tra cứu sau.
async function syncEmployeeProfileOnHrCompletion(hrProcessItem, routeLabel) {
  if (hrProcessItem.processType === 'OFFBOARDING' || employeeProfile.probationFailed(hrProcessItem)) return; // lib/employmentEnd.js làm theo ngày làm việc cuối
  const last = (hrProcessItem.history || [])[hrProcessItem.history.length - 1];
  if (!last || last.action !== 'COMPLETED') return;
  try {
    // Đọc phụ lỗi thì chỉ bỏ qua việc gán bù chức vụ, không cản việc đổi trạng thái hồ sơ.
    const orgChartVersions = hrProcessItem.processType === 'ONBOARDING' ? await getAppDataValue('orgChartVersions').catch(() => null) : null;
    let moved = null; const users = hrProcessItem.rehire ? await getAppDataValue('users') : null;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      const arr = employeeProfile.applyProcessCompletion(list, hrProcessItem, users);
      if (orgChartVersions) {
        const { warning } = employeeProfile.fillMissingPositionFromOnboarding(arr.find(p => p.employeeCode === hrProcessItem.employeeCode), hrProcessItem, orgChartVersions, arr, 'system', 'Hệ thống');
        if (warning) console.error(`⚠️ ${routeLabel}: hồ sơ ${hrProcessItem.employeeCode} — ${warning}`);
      }
      moved = employeeProfile.findProfile(arr, hrProcessItem.employeeCode)?.username || null;
      return arr;
    });
    if (hrProcessItem.rehire) await rehire.syncContracts(hrProcessItem.employeeCode, moved);
  } catch (err) {
    console.error(`${routeLabel}: lỗi cập nhật trạng thái Hồ Sơ Nhân Sự khi hoàn tất quy trình:`, err.message);
  }
}

// Hợp Đồng Lao Động (Đợt 2/4 module Nhân Sự — xem lib/laborContract.js đầu file cho toàn bộ luật vòng
// đời) — 3 mốc TRONG checklist ONBOARDING tự động tạo/kích hoạt/đóng hợp đồng, gọi NGAY SAU khi
// complete-task/skip-task đã khoá + ghi xong hrProcesses. Cùng tinh thần syncEmployeeProfileOnHrCompletion
// ở trên: đây là ghi có tác dụng phụ CHÉO COLLECTION (hrProcesses -> laborContracts, khác khoá, không
// atomic được với nhau) — lỗi ở bước phụ này KHÔNG được phép làm hỏng thao tác chính đã commit xong (task
// đã DONE/quyết định đã ghi), chỉ log lại để tra cứu sau. Validate body.decision hợp lệ đã xảy ra TRƯỚC,
// trong CÙNG khoá với việc đánh dấu task DONE (xem recordActions.completeHrTask()) — ở đây chỉ đọc lại
// task.decision đã được ghi, không validate lại.
async function syncLaborContractOnHrTaskEvent(hrProcessItem, taskId, actorUser, routeLabel) {
  if (hrProcessItem.processType !== 'ONBOARDING') return;
  const task = (hrProcessItem.tasks || []).find(t => t.taskId === Number(taskId));
  if (!task || task.status !== 'DONE' || ![1, 7, 15].includes(task.templateId)) return;
  try {
    if (task.templateId === 1) {
      const list = await getAllForCollection('laborContracts');
      // employeeUsername: tra từ Hồ Sơ Nhân Sự theo employeeCode (hồ sơ có thể đã được liên kết tài
      // khoản trước mốc này nếu IT cấp tài khoản sớm) — xem chú thích buildProbationDraftPayload().
      const profileList = (await getAppDataValue('employeeProfiles')) || [];
      const linkedProfile = employeeProfile.findProfile(profileList, hrProcessItem.employeeCode);
      const draft = laborContract.buildProbationDraftPayload(hrProcessItem, list, linkedProfile?.username || null);
      if (draft) await createForCollection('laborContracts', () => draft);
    } else if (task.templateId === 7) {
      const list = await getAllForCollection('laborContracts');
      const contract = laborContract.findLatestContractForProcess(list, hrProcessItem.id);
      if (contract) {
        await withLockedRecordForCollection('laborContracts', contract.id, (item) => laborContract.applyActivateProbation(item, hrProcessItem));
      }
    } else if (task.templateId === 15 && task.decision) {
      const list = await getAllForCollection('laborContracts');
      const contract = laborContract.findProbationToDecide(list, hrProcessItem);
      if (!contract || (task.decision !== 'TERMINATE' && contract.status !== 'ACTIVE' && laborContract.findActiveContractByEmployeeCode(list, hrProcessItem.employeeCode))) return; // đã ký chính thức bằng tay từ trước
      let nextPayload = null;
      await withLockedRecordForCollection('laborContracts', contract.id, (item) => {
        const result = laborContract.applyPostProbationDecision(item, task.decision, list, actorUser?.username);
        nextPayload = result.nextContractPayload;
        return result.closedContract;
      });
      if (nextPayload) await createForCollection('laborContracts', () => nextPayload);
    }
  } catch (err) {
    console.error(`${routeLabel}: lỗi đồng bộ Hợp Đồng Lao Động:`, err.message);
    return 'Việc đã ghi xong nhưng hợp đồng lao động chưa cập nhật được. Vui lòng kiểm tra và làm tay ở màn Hợp Đồng Lao Động.';
  }
}

// Công & Phép (Đợt 3/4 module Nhân Sự — xem lib/attendance.js đầu file cho toàn bộ các điều chỉnh so
// với tài liệu gốc). ONBOARDING Stage=COMPLETED -> tạo LeaveBalance năm hiện tại (pro-rated theo
// startDate) cho employeeCode này — idempotent (ensureLeaveBalanceForYear không tạo trùng).
async function syncLeaveBalanceOnOnboardingCompletion(hrProcessItem, routeLabel) {
  if (hrProcessItem.processType !== 'ONBOARDING' || employeeProfile.probationFailed(hrProcessItem)) return;
  const last = (hrProcessItem.history || [])[hrProcessItem.history.length - 1];
  if (!last || last.action !== 'COMPLETED') return;
  try {
    // BUG THẬT phát hiện ở đợt audit chuyên sâu lần 2: leaveBalances là collection dbo.Records
    // (MIGRATED_COLLECTIONS, xem lib/recordStore.js), KHÔNG PHẢI dbo.AppData — dòng cũ gọi
    // withLockedAppDataValue('leaveBalances', ...) đọc/ghi nhầm bảng dbo.AppData (key không tồn tại ở
    // đó), khiến hàm này LUÔN ném lỗi bị catch âm thầm ở dưới — nhân viên mới hoàn tất Onboarding
    // KHÔNG BAO GIỜ được tự tạo LeaveBalance năm hiện tại. Sửa đúng khuôn POST /leaveRequests/:id/approve
    // ở trên (getAllForCollection() đọc + createForCollection() chỉ khi thật sự có bản ghi MỚI cần tạo —
    // ensureLeaveBalanceForYear() trả created=null nếu năm đó nhân viên đã có sẵn LeaveBalance).
    const year = new Date().getFullYear();
    const balanceList = await getAllForCollection('leaveBalances');
    const basis = rehire.leaveBasis(employeeProfile.findProfile((await getAppDataValue('employeeProfiles')) || [], hrProcessItem.employeeCode), hrProcessItem.startDate);
    const { created } = attendance.ensureLeaveBalanceForYear(balanceList, hrProcessItem.employeeCode, basis.start, year, annualLeave.resolvePolicy(await getAppDataValue(annualLeave.CONFIG_KEY)), basis.senior);
    if (created) await createForCollection('leaveBalances', () => created);
  } catch (err) {
    console.error(`${routeLabel}: lỗi tạo Phép Năm khi Onboarding hoàn tất:`, err.message);
  }
}

// Task SETTLEMENT "Tính lương, phép năm chưa nghỉ..." (templateId=25, defaults.js hrTaskTemplates)
// hoàn thành -> TÍNH VÀ GHI LẠI số tiền quy đổi phép chưa nghỉ tham khảo lên chính task đó (hiển thị ở
// UI Onboarding/Offboarding, xem module-hrlifecycle.js renderHrProcessDetail() dòng "💰 Quy đổi phép năm
// chưa nghỉ"). KHÔNG tự động tạo dòng lương thật — kế toán chủ động thêm số này vào phiếu lương kỳ cuối
// của nhân viên (component BONUS_OTHER, module Lương — lib/payroll.js) sau khi rà soát, vì: (1) kỳ lương
// tháng nghỉ việc có thể chưa được HR tạo tại thời điểm Offboarding hoàn tất, và (2) việc có thực sự chi
// trả khoản này hay không là quyết định của công ty/kế toán, không nên tự động ghi thẳng vào payslip.
// moved: { user } khi đổi ngày làm việc cuối của quy trình đã quyết toán. Khi đó không ghi đè số đã có nếu quỹ phép của năm mới chưa đủ dữ liệu, và trả câu nhắc cho người bấm.
async function syncLeavePayoutInfoOnSettlementTask(hrProcessItem, taskId, routeLabel, moved) {
  if (hrProcessItem.processType !== 'OFFBOARDING') return;
  const task = (hrProcessItem.tasks || []).find(t => t.taskId === Number(taskId));
  if (!task || task.status !== 'DONE' || task.templateId !== 25) return;
  try {
    const profileList = (await getAppDataValue('employeeProfiles')) || [];
    const profile = employeeProfile.findProfileByUsername(profileList, hrProcessItem.employeeUsername);
    if (!profile) return;
    const contractList = await getAllForCollection('laborContracts');
    const activeContract = laborContract.findActiveContractByEmployeeCode(contractList, profile.employeeCode);
    const usersList = (await getAppDataValue('users')) || [];
    const hrProcessesList = await getAllForCollection('hrProcesses');
    const info = attendance.resolveWorkModelForEmployeeCode(profile.employeeCode, { employeeProfiles: profileList, users: usersList, hrProcesses: hrProcessesList });
    const lastDay = hrProcessItem.lastWorkingDate || attendance.localDateStr(new Date()), year = Number(lastDay.slice(0, 4));
    const balanceList = await getAllForCollection('leaveBalances');
    const balance = balanceList.find(b => b.employeeCode === profile.employeeCode && b.year === year);
    if (moved && (!activeContract || !balance || (balance.carryDays === undefined && balanceList.some(b => b.employeeCode === profile.employeeCode && b.year === year - 1)))) return `Tiền quy đổi phép chưa nghỉ giữ nguyên ${Number(task.leavePayoutInfo?.amount || 0).toLocaleString('vi-VN')}đ vì ${!activeContract ? 'không có hợp đồng đang hiệu lực' : !balance ? `chưa có quỹ phép năm ${year}` : `quỹ phép năm ${year} chưa chuyển phép năm trước`}. Kế toán kiểm tra lại số này.`;
    // Phép cộng dần theo tháng: chỉ quy đổi phần đã được hưởng đến tháng nghỉ việc.
    const remainingDays = balance ? annualLeave.leftAtLeaving(balance, await getAllForCollection('leaveRequests'), { policy: annualLeave.resolvePolicy(await getAppDataValue(annualLeave.CONFIG_KEY)), publicHolidays: await getAppDataValue('publicHolidays'), day: lastDay }) : 0;
    const payout = attendance.computeLeavePayoutInfo(activeContract?.baseSalary, remainingDays, info?.workModel);
    await withLockedRecordForCollection('hrProcesses', hrProcessItem.id, (item) => {
      const t = (item.tasks || []).find(x => x.taskId === Number(taskId));
      if (moved && t && (t.leavePayoutInfo?.amount || 0) !== payout.amount) item.history = [...(item.history || []), { action: 'LEAVE_PAYOUT_UPDATED', detail: `Tiền quy đổi phép tính lại theo ngày làm việc cuối mới: ${Number(t.leavePayoutInfo?.amount || 0).toLocaleString('vi-VN')}đ thành ${payout.amount.toLocaleString('vi-VN')}đ`, actionBy: moved.user.username, actionByName: moved.user.name, actionAt: attendance.nowVN() }];
      if (t) t.leavePayoutInfo = payout;
      return item;
    });
  } catch (err) {
    console.error(`${routeLabel}: lỗi tính tiền phép năm chưa nghỉ khi Offboarding:`, err.message);
    if (moved) return 'Chưa tính lại được tiền quy đổi phép chưa nghỉ, kế toán kiểm tra lại số này.';
  }
}

// OFFBOARDING hoàn tất -> huỷ mọi đơn nghỉ phép PENDING + mọi dòng phân ca (ShiftRoster) SAU
// lastWorkingDate của nhân viên này (Phần F tài liệu thiết kế: khoá đơn nghỉ mới, cảnh báo Quản Lý Siêu
// Thị roster tương lai bị huỷ — ở đây chỉ tự huỷ dữ liệu, cảnh báo hiển thị phía client khi Quản Lý Siêu
// Thị mở màn Lịch Phân Ca thấy dòng bị huỷ ghi rõ lý do).
// Đợt 4 (vá Phần B, mục A.6 tài liệu thiết kế) — vừa chỉ định người kế nhiệm xong (assignHrSuccessor())
// -> chuyển NGAY managerUsername của mọi báo cáo trực tiếp hiện tại (managerUsername === employeeUsername
// đang nghỉ việc) sang người kế nhiệm. 2 bước khoá riêng (hrProcesses rồi users) — cùng khuôn
// lib/orgChart.js applyVersionInPlace()/computeManagerUsernameUpdates() ở routes/orgChart.js. KHÔNG tự
// đổi dept/jobTitle người kế nhiệm — đó là quyết định đề bạt riêng của HR (Sửa Người Dùng + "Đồng Bộ
// Quản Lý Trực Tiếp" ở Cơ Cấu Tổ Chức nếu người kế nhiệm cũng cần thay vị trí trong cây tổ chức).
async function syncManagerUsernameOnSuccessorAssigned(hrProcessItem, routeLabel) {
  if (!hrProcessItem || hrProcessItem.processType !== 'OFFBOARDING' || !hrProcessItem.successorUsername) return;
  try {
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình): TRƯỚC ĐÂY chỉ chuyển giao cấp
    // dưới đang có managerUsername === employeeUsername — gán lại người kế nhiệm LẦN 2 (sửa lựa chọn sai)
    // không cascade được cho cấp dưới đã bị chuyển sang NGƯỜI KẾ NHIỆM ĐẦU TIÊN ở lần gán trước (không
    // còn === employeeUsername nữa). Mirror ĐÚNG item.priorSuccessorUsernames vừa ghi ở assignHrSuccessor()
    // (lib/recordActions.js) — chuyển giao BẤT KỲ cấp dưới nào đang trỏ về employeeUsername GỐC hoặc BẤT
    // KỲ successor cũ nào đã từng gán trước đó.
    const staleManagerUsernames = new Set([hrProcessItem.employeeUsername, ...(hrProcessItem.priorSuccessorUsernames || [])]);
    await withLockedAppDataValue('users', (list) => {
      let changed = false;
      const updated = (list || []).map(u => {
        // PHÁT HIỆN ở đợt audit chuyên sâu lần 2: bulk reassign trước đây KHÔNG loại trừ CHÍNH người kế
        // nhiệm — nếu người kế nhiệm từng là direct report của người sắp nghỉ, họ bị gán managerUsername
        // = CHÍNH HỌ (vòng lặp quản lý 1 bước), và hàm này cũng chưa từng gọi assertNoManagerCycle() để
        // dò vòng lặp phức tạp hơn sau khi đổi hàng loạt — khớp đúng cách lib/orgChart.js đã dùng hàm đó
        // sau applyManagerUsernameUpdates(). Loại trừ successor khỏi diện bị đổi managerUsername + xác
        // thực lại TOÀN BỘ danh sách sau khi đổi.
        if (u.active !== false && u.username !== hrProcessItem.successorUsername && staleManagerUsernames.has(u.managerUsername)) {
          changed = true;
          return { ...u, managerUsername: hrProcessItem.successorUsername };
        }
        return u;
      });
      if (!changed) return list;
      assertNoManagerCycle(updated);
      return updated;
    });
  } catch (err) {
    console.error(`${routeLabel}: lỗi chuyển giao Quản Lý Trực Tiếp sang người kế nhiệm:`, err.message);
  }
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao): TOÀN BỘ route hành động /hrProcesses/... bên dưới
// (assign-successor/delete/complete-task/skip-task/reassign-task/cancel/edit/attachments/create-it-ticket)
// trước đây KHÔNG gác hasModuleAccessServer() ("Khối 0") — chỉ kiểm quyền chi tiết theo bản ghi
// (canActOnHrTask()/canManageHrProcess()...), khác 5 module con anh em (car/meeting/vpp/budget/vanHanh)
// đã có middleware này. Mirror ĐÚNG khuôn router.use('/carRegs', ...) ở trên ("edit" thêm sau, 11/2026,
// nằm SAU middleware này nên tự được gác — xem POST /hrProcesses/:id/edit/sync-draft-profile).
router.use('/hrProcesses', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrLifecycle')) {
    return res.status(403).json({ error: 'Module Onboarding/Offboarding đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.post('/hrProcesses/:id/assign-successor', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    let result = await withLockedRecordForCollection('hrProcesses', itemId, employmentEnd.withPlan((item) =>
      recordActions.assignHrSuccessor(freshUser, item, req.body, users), freshUser));
    await syncManagerUsernameOnSuccessorAssigned(result, `hrProcesses/${itemId}/assign-successor`);
    result = (await employmentEnd.advance('hrProcesses', result)).item; // chỉ định xong có thể là lúc Offboarding hoàn tất
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result) });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/assign-successor`, err);
  }
});

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): tạo 1 quy trình ONBOARDING
// luôn ĐẶT CHỖ trước 1 hồ sơ nhân sự DRAFT rỗng mang Mã NV tự sinh (routes/create.js) — nhưng khi quy
// trình đó bị HUỶ (ứng viên không tới nhận việc — rất phổ biến) hoặc bị XOÁ, hồ sơ DRAFT đó ở lại VĨNH
// VIỄN: không hiện ở màn nào có ý nghĩa, không đổi trạng thái tay được (assertValidManualStatusTransition()
// chặn hẳn DRAFT), không xoá được (employeeProfiles không có route xoá nào) — mã BLxxxx bị khoá cứng và
// tạo Onboarding lại cho đúng ứng viên đó cũng không dùng lại được mã. Dọn luôn hồ sơ DRAFT gắn với quy
// trình vừa đóng — CHỈ khi hồ sơ còn đúng trạng thái DRAFT (chưa từng hoàn tất Onboarding) VÀ processId
// trỏ đúng quy trình này (hoặc chưa gắn) — hồ sơ ACTIVE/ON_LEAVE/INACTIVE (VD luồng Tái Tuyển dùng lại
// mã cũ) TUYỆT ĐỐI không đụng tới. Ghi 1 dòng Nhật Ký Hệ Thống để luôn tra lại được (employeeProfiles là
// AppData, không đi qua Thùng Rác như các collection dbo.Records). Cùng tinh thần các hook chéo
// collection khác trong file này: lỗi ở bước phụ này không được làm hỏng thao tác chính đã ghi xong.
async function cleanupDraftProfileOnOnboardingClosed(hrProcessItem, actorUser, req, routeLabel) {
  if (!hrProcessItem || hrProcessItem.processType !== 'ONBOARDING' || !hrProcessItem.employeeCode) return false;
  try {
    let removed = null;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      const arr = Array.isArray(list) ? list : [];
      const idx = arr.findIndex(p => p.employeeCode === hrProcessItem.employeeCode);
      if (idx === -1) return arr;
      const profile = arr[idx];
      const prev = profile.pendingRehire?.prevProcessId ?? null;
      if (profile.pendingRehire && profile.processId === hrProcessItem.id) rehire.cancelPending(arr, profile);
      // Hồ sơ cũ dùng lại để tái tuyển: về đúng như trước khi lập quy trình, không còn chờ kích hoạt.
      if (profile.status === 'INACTIVE' && profile.processId === hrProcessItem.id) { if (hrProcessItem.rehire) profile.processId = prev; profile.onboardingQueueStatus = null; }
      if (profile.status !== 'DRAFT') return arr;
      if (profile.processId != null && profile.processId !== hrProcessItem.id) return arr;
      removed = profile;
      return [...arr.slice(0, idx), ...arr.slice(idx + 1)];
    });
    if (removed) {
      insertSystemLog({
        username: actorUser?.username || 'system', fullName: actorUser?.name || 'system', ipAddress: req?.ip || '',
        module: 'HR', actionType: 'DELETE_DRAFT_PROFILE', targetObject: removed.employeeCode,
        description: `Xoá hồ sơ nhân sự còn ở trạng thái Nháp [${removed.employeeCode}] khi quy trình Onboarding #${hrProcessItem.id} (${hrProcessItem.fullName || ''}) bị huỷ/xoá — giải phóng Mã Nhân Viên để dùng lại`,
        status: 'SUCCESS'
      }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (xoá hồ sơ DRAFT):', e.message));
      // LỖI ĐÃ VÁ (12/2026, người dùng báo 2 quy trình Onboarding của 2 người KHÁC NHAU cùng hiện 1 Mã
      // Nhân Viên — hoá ra quy trình trước đã bị Hủy, mã được giải phóng rồi cấp lại cho người sau đúng
      // như thiết kế ở trên, nhưng danh sách "Quy Trình" không hề báo hiệu gì nên nhìn như lỗi trùng mã
      // thật): đánh dấu employeeCodeReleased=true lên CHÍNH quy trình vừa đóng (chỉ còn ý nghĩa ở nhánh
      // HUỶ — nhánh XOÁ hẳn thì bản ghi không còn tồn tại để đánh dấu, bước dưới tự bỏ qua an toàn qua
      // 404 bắt ở catch chung của hàm này) để client hiện rõ "⚠️ Mã đã được dùng lại cho hồ sơ khác" bên
      // cạnh Mã Nhân Viên của quy trình CŨ — KHÔNG đổi giá trị employeeCode thật (tránh rủi ro phá bất kỳ
      // chỗ nào khác đang tra cứu theo đúng mã đó), chỉ thêm 1 cờ hiển thị thuần tuý.
      try {
        await withLockedRecordForCollection('hrProcesses', hrProcessItem.id, (item) =>
          Object.assign({}, item, { employeeCodeReleased: true }));
      } catch (err) {
        if (!(err instanceof HttpError) || err.status !== 404) throw err;
      }
    }
    return !!removed;
  } catch (err) {
    console.error(`${routeLabel}: lỗi dọn hồ sơ nhân sự Nháp khi đóng quy trình Onboarding:`, err.message);
    return false;
  }
}

// syncDraftProfileOnOnboardingEdited() (11/2026, cùng đợt "✏️ Sửa Quy Trình" — xem editHrProcess(),
// lib/recordActions.js) — gọi SAU KHI sửa thành công 1 quy trình ONBOARDING, đảm bảo hồ sơ nhân sự
// DRAFT đặt chỗ LUÔN khớp đúng employeeCode hiện tại của quy trình, dù:
//   (a) employeeCode vừa bị ĐỔI (gõ sai lúc tạo) — hồ sơ DRAFT cũ (nếu còn trỏ processId này) được GỠ
//       processId/onboardingQueueStatus (KHÔNG xoá — khác cleanupDraftProfileOnOnboardingClosed() ở
//       trên, giữ lại để tra soát nếu cần), rồi hồ sơ ở Mã MỚI được link/tạo lại vào hàng đợi PENDING.
//   (b) quy trình này TỪ TRƯỚC TỚI GIỜ chưa từng có hồ sơ DRAFT nào (VD do Nhập Excel hàng loạt cũ còn
//       cho điền tay Mã Nhân Viên — đã chặn ở đợt này, nhưng dữ liệu CŨ có thể vẫn ở tình trạng này) —
//       tự tạo bù 1 hồ sơ DRAFT mới, đưa vào hàng đợi PENDING, để HR cuối cùng cũng "Xác Nhận" được.
//
// LỖI ĐÃ VÁ (12/2026, báo cáo thật người dùng — 2 quy trình KHÁC NGƯỜI "Hoàng Văn Hiếu"/"Chu Thị Phương"
// cùng trùng Mã Nhân Viên BL3904; bấm "🔄 Đồng Bộ Hồ Sơ Nháp" ở quy trình Phương NHIỀU LẦN vẫn không sửa
// được Phòng Ban/Chức Danh hiển thị sai ở "🕐 Hồ Sơ Onboarding" — "Ko đổi được"): TRƯỚC ĐÂY hàm này luôn
// gán `profile.processId = hrProcessItem.id` VÔ ĐIỀU KIỆN, kể cả khi hồ sơ Nháp (1 Mã Nhân Viên = 1 hồ
// sơ DUY NHẤT) ĐANG giữ Chức Vụ/Phòng Ban CHÍNH THỨC (profile.dept/positionKey, đã gán qua Cơ Cấu Tổ
// Chức — xem applyPositionAssignment()) của 1 quy trình KHÁC — vì hrpfIdentitySnapshot() ưu tiên
// profile.dept/jobTitle TRƯỚC proc.employeeDept/employeeJobTitle (xem module-hrprofile.js), riêng đổi
// processId KHÔNG đổi được gì hiển thị cả — bấm "🔄 Đồng Bộ Hồ Sơ Nháp" bao nhiêu lần cũng vẫn hiện ĐÚNG
// dept/jobTitle của người CÒN LẠI, dù route vẫn báo "✅ Đã đồng bộ" (sai sự thật). Nay PHÁT HIỆN đúng
// tình huống này (hồ sơ đã có Chức Vụ/Phòng Ban CHÍNH THỨC, đang trỏ tới 1 quy trình khác hẳn quy trình
// đang đồng bộ) và CHẶN lại — trả `blocked: true` kèm lý do rõ ràng (tên/mã quy trình đang "chiếm" hồ sơ)
// thay vì âm thầm đổi processId gây hiểu lầm "đã sửa xong". Hướng xử lý ĐÚNG (nêu trong thông báo): đổi
// Mã Nhân Viên của 1 trong 2 quy trình sang mã KHÁC qua "✏️ Sửa Quy Trình" trước — khi đó quy trình đổi
// mã sẽ tự có hồ sơ DRAFT RIÊNG, SẠCH (dept/jobTitle trống, đúng nhánh (a) ở trên), rồi mới đồng bộ lại.
// Trả về {linked, blocked, blockedMessage} (KHÔNG còn boolean đơn — 2 route gọi hàm này tự rút gọn lại
// về đúng field `draftProfileSynced: boolean` hiện có, giữ nguyên hợp đồng JSON cũ cho client/test).
// Fire-and-forget, best-effort (không chặn response chính nếu lỗi — cùng khuôn mọi hàm cleanup* ở trên).
async function syncDraftProfileOnOnboardingEdited(hrProcessItem, actorUser, routeLabel) {
  if (!hrProcessItem || hrProcessItem.processType !== 'ONBOARDING' || !hrProcessItem.employeeCode) return { linked: false, blocked: false, blockedMessage: null };
  try {
    const orgChartVersions = await getAppDataValue('orgChartVersions').catch(() => null); // lỗi đọc phụ: vẫn gắn hồ sơ, chỉ bỏ qua gán chức vụ
    let position = { assigned: false, warning: null };
    let linked = false;
    let blockedMessage = null;
    await withLockedAppDataValue('employeeProfiles', async (list) => {
      const arr = Array.isArray(list) ? list : [];
      let profile = arr.find(p => p.employeeCode === hrProcessItem.employeeCode);
      // LỖI ĐÃ VÁ (12/2026, phát hiện thêm NGAY SAU đợt vá đầu — người dùng thử đổi qua đổi lại nhiều Mã
      // Nhân Viên giữa 2 quy trình (Hiếu/Phương), báo cáo "đổi về 3904 thì lại hiện Minh Khai"): điều
      // kiện CHẶN ban đầu chỉ xét `profile.processId` đang truthy (còn 1 quy trình SỐNG khác tranh chấp)
      // — bỏ sót đúng tình huống hồ sơ đã "mồ côi" (processId=null, do 1 lượt đổi mã TRƯỚC ĐÓ) nhưng VẪN
      // CÒN Chức Vụ/Phòng Ban CŨ — dùng lại đúng mã đó vẫn "thừa kế" nhầm dữ liệu, dù không còn ai khác
      // đang SỐNG tranh chấp cả. NHƯNG bỏ thẳng điều kiện `profile.processId &&` (không xét gì thêm) lại
      // CHẶN OAN đúng tình huống NGƯỢC LẠI: người sở hữu THẬT quay lại dùng đúng mã GỐC của chính mình
      // (VD Hiếu rời BL3905 quay lại BL3904 — hồ sơ Nháp mồ côi ở BL3904 đó CHÍNH LÀ dữ liệu thật của
      // Hiếu, không phải của ai khác) — chặn cả trường hợp hợp lệ này là sai.
      // Cách phân biệt ĐÚNG: so sánh Phòng Ban/Chức Danh ĐÃ CAM KẾT trên hồ sơ Nháp (profile.dept/
      // jobTitle) với CHÍNH Phòng Ban/Chức Danh quy trình đang đồng bộ tự khai (hrProcessItem.
      // employeeDept/employeeJobTitle, luôn có giá trị — bắt buộc nhập lúc tạo/sửa Onboarding) — KHỚP
      // thì chắc chắn là dữ liệu CỦA CHÍNH quy trình này (relink bình thường, kể cả hồ sơ đang mồ côi);
      // KHÔNG khớp (hoặc hồ sơ đang SỐNG, trỏ quy trình khác) thì chắc chắn là dữ liệu của NGƯỜI KHÁC,
      // chặn lại.
      //
      // LỖI ĐÃ VÁ (12/2026, theo yêu cầu TRỰC TIẾP người dùng, báo cáo thật kèm ảnh chụp — "mã này cũng
      // chưa thực sự có ai dùng mà": BL3900 hiện ĐANG hiện ✅ trong panel "♻️ Mã Đã Giải Phóng" (đúng,
      // trống thật), nhưng "🔄 Đồng Bộ Hồ Sơ Nháp" vẫn báo "đang gắn Chức Vụ CHÍNH THỨC KHÔNG KHỚP"): điều
      // kiện `belongsToOther` ở trên CHƯA biết tới khái niệm "mẩu ghi chú báo cáo" (hồ sơ Huỷ qua "✖ Hủy"
      // ở tab Hồ Sơ Onboarding, route .../onboarding-queue/cancel CỐ Ý giữ nguyên, KHÔNG xoá — xem
      // employeeProfile.cancelOnboardingQueueProfile()/isCancelledQueuePlaceholder(), đã áp dụng ở
      // createOnboardingProcessRecord()/GET released-codes nhưng BỊ BỎ SÓT ở đúng hàm này) — nên vẫn coi
      // dept/jobTitle CŨ của mẩu ghi chú đó (VD "Siêu thị C12 Thanh Xuân" của Mai Thị Trúc Quỳnh) là "dữ
      // liệu thật của người khác", chặn nhầm quy trình HOÀN TOÀN KHÁC muốn dùng lại mã đã trống thật.
      const isPlaceholder = employeeProfile.isCancelledQueuePlaceholder(profile);
      const belongsToOther = profile && !isPlaceholder && profile.processId !== hrProcessItem.id && (profile.positionKey || profile.dept)
        && (profile.dept !== hrProcessItem.employeeDept || profile.jobTitle !== hrProcessItem.employeeJobTitle);
      if (belongsToOther) {
        blockedMessage = `Mã Nhân Viên "${hrProcessItem.employeeCode}" đang gắn (hoặc từng gắn) Chức Vụ/Phòng Ban CHÍNH THỨC KHÔNG KHỚP với Phòng Ban/Chức Danh "${hrProcessItem.employeeDept || ''} — ${hrProcessItem.employeeJobTitle || ''}" của quy trình này${profile.processId ? ` (hồ sơ hiện đang thuộc quy trình #${profile.processId})` : ' (hồ sơ hiện không còn thuộc quy trình nào, nhưng vẫn còn dữ liệu Chức Vụ CŨ của người khác chưa dọn)'} — KHÔNG thể đồng bộ an toàn (sẽ hiện SAI Phòng Ban/Chức Danh cho "${hrProcessItem.fullName || ''}"). Vui lòng đổi Mã Nhân Viên của quy trình này (qua "✏️ Sửa Quy Trình") sang 1 mã KHÁC, CHƯA từng được gán Chức Vụ nào, rồi thử Đồng Bộ lại — KHÔNG dùng lại đúng mã này.`;
        return arr; // KHÔNG đổi gì — kể cả KHÔNG gỡ hồ sơ CŨ (xem lý do ở nhánh "stale" ngay dưới)
      }
      // Hồ sơ của người ĐANG LÀM VIỆC thuộc quy trình khác (trùng mã): không được chuyển sang quy trình này dù còn trống chức vụ.
      if (profile && !['DRAFT', 'INACTIVE'].includes(profile.status) && profile.processId != null && profile.processId !== hrProcessItem.id) {
        // Quy trình cũ đã huỷ và tạo lại cho đúng người đó thì vẫn cho nối.
        const oldProc = (await getAllForCollection('hrProcesses')).find(p => p.id === profile.processId);
        const nameKey = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
        const samePerson = oldProc?.status === 'CANCELLED' && !!nameKey(oldProc.fullName) && nameKey(oldProc.fullName) === nameKey(hrProcessItem.fullName);
        if (!samePerson) blockedMessage = `Mã Nhân Viên "${hrProcessItem.employeeCode}" là hồ sơ của 1 nhân viên ĐANG LÀM VIỆC thuộc quy trình khác (#${profile.processId}) — hai quy trình đang trùng mã. Vui lòng đổi Mã Nhân Viên của quy trình này qua "✏️ Sửa Quy Trình" rồi đồng bộ lại.`;
        if (blockedMessage) return arr;
      }
      // Chỉ gỡ hồ sơ Nháp CŨ (quy trình này vừa đổi SANG mã khác, bỏ lại mã trước) SAU KHI đã xác nhận
      // mã MỚI an toàn để relink — nếu bị chặn ở trên mà vẫn gỡ hồ sơ cũ trước thì quy trình này mất
      // luôn cả hồ sơ ĐÚNG đang có (tự làm xấu tình huống thay vì giữ nguyên hiện trạng khi bị chặn).
      const stale = arr.find(p => p.processId === hrProcessItem.id && p.employeeCode !== hrProcessItem.employeeCode && p.status === 'DRAFT');
      if (stale) {
        stale.processId = null; stale.onboardingQueueStatus = null;
        employeeProfile.clearBackfilledPosition(stale, actorUser.username, actorUser.name, 'quy trình đã đổi sang mã khác');
      }
      if (profile && isPlaceholder && profile.processId !== hrProcessItem.id) {
        // PHÒNG VỆ THÊM (theo khuyến nghị agent review độc lập, 12/2026): toàn bộ an toàn của nhánh xoá
        // này dựa vào 1 bất biến NGẦM ĐỊNH xuyên suốt codebase — "1 hồ sơ đã là mẩu ghi chú báo cáo
        // (onboardingQueueStatus=CANCELLED) không bao giờ còn processId trỏ tới 1 quy trình KHÁC đang
        // SỐNG (IN_PROGRESS)" (đúng ở MỌI đường đi hiện tại — xem cancelOnboardingQueueProfile() luôn
        // cascade huỷ hrProcess liên kết nếu còn IN_PROGRESS). Không phụ thuộc HOÀN TOÀN vào bất biến ngầm
        // đó — tự kiểm tra lại TRỰC TIẾP ngay tại đây trước khi xoá, phòng trường hợp về sau có 1 đường đi
        // MỚI (VD migrate dữ liệu thủ công) vô tình phá vỡ bất biến này mà quên cập nhật chỗ này theo.
        const oldLinkedProcess = profile.processId != null
          ? (await getAllForCollection('hrProcesses')).find(p => p.id === profile.processId)
          : null;
        if (oldLinkedProcess && oldLinkedProcess.status === 'IN_PROGRESS') {
          blockedMessage = `Mã Nhân Viên "${hrProcessItem.employeeCode}" đang gắn hồ sơ Nháp của 1 quy trình KHÁC (#${profile.processId}, "${oldLinkedProcess.fullName || ''}") ĐANG THỰC HIỆN — KHÔNG thể đồng bộ an toàn. Vui lòng đổi Mã Nhân Viên của quy trình này sang 1 mã KHÁC rồi thử lại.`;
          return arr;
        }
        // XOÁ HẲN (không mutate) mẩu ghi chú báo cáo cũ — mirror ĐÚNG cách createOnboardingProcessRecord()
        // xử lý tình huống này (splice rồi push hồ sơ MỚI SẠCH), tránh thừa kế nhầm dept/jobTitle/
        // positionKey/positionHistory CŨ của người KHÁC (đã Huỷ) sang quy trình hoàn toàn khác đang đồng
        // bộ — đúng lỗi "thừa kế nhầm dữ liệu" mà điều kiện belongsToOther ở trên vốn được tạo ra để chặn.
        const idx = arr.indexOf(profile);
        if (idx !== -1) arr.splice(idx, 1);
        profile = null;
      }
      if (!profile) {
        profile = employeeProfile.createDraftProfileForOnboarding(hrProcessItem.employeeCode, actorUser.username, actorUser.name);
        arr.push(profile);
      }
      profile.processId = hrProcessItem.id; rehire.redate(profile, hrProcessItem);
      if (profile.status === 'DRAFT') {
        profile.onboardingQueueStatus = 'PENDING';
        profile.onboardingQueueCancelReason = null; profile.onboardingQueueCancelledAt = null; profile.onboardingQueueCancelledBy = null;
        linked = true;
      }
      position = employeeProfile.syncPositionFromOnboarding(profile, hrProcessItem, orgChartVersions, arr, actorUser.username, actorUser.name);
      return arr;
    });
    if (blockedMessage) {
      insertSystemLog({
        username: actorUser?.username || 'system', fullName: actorUser?.name || 'system', ipAddress: '',
        module: 'HR', actionType: 'DRAFT_PROFILE_SYNC_BLOCKED', targetObject: hrProcessItem.employeeCode,
        description: `⛔ CHẶN "🔄 Đồng Bộ Hồ Sơ Nháp" cho quy trình #${hrProcessItem.id} (${hrProcessItem.fullName || ''}): ${blockedMessage}`,
        status: 'FAILURE'
      }).catch((e) => console.error('Lỗi ghi System Log (DRAFT_PROFILE_SYNC_BLOCKED):', e.message));
    }
    return { linked, blocked: !!blockedMessage, blockedMessage, positionAssigned: position.assigned, positionWarning: position.warning };
  } catch (err) {
    console.error(`${routeLabel}: lỗi đồng bộ hồ sơ nhân sự Nháp sau khi sửa Onboarding:`, err.message);
    return { linked: false, blocked: false, blockedMessage: null };
  }
}

// PHÁT HIỆN mức Cao (re-audit lần 3): huỷ/xoá quy trình Onboarding SAU khi hợp đồng thử việc đã tự sinh
// (templateId=1/7, xem syncLaborContractOnHrTaskEvent() ở trên) không hề đóng hợp đồng đó lại — xem
// applyOnboardingCancelTermination() ở lib/laborContract.js cho đầy đủ hậu quả (employeeCode tái sử
// dụng nhận nhầm hợp đồng ACTIVE "mồ côi" của người cũ). Tra MỌI hợp đồng theo hrProcessId (không theo
// employeeCode) còn ở DRAFT/ACTIVE và đóng lại — cùng khuôn cleanupDraftProfileOnOnboardingClosed() ở
// trên (ghi có tác dụng phụ chéo collection, lỗi KHÔNG được làm hỏng thao tác chính đã commit, chỉ log).
async function cleanupLaborContractOnOnboardingClosed(hrProcessItem, actorUser, req, routeLabel) {
  if (!hrProcessItem || hrProcessItem.processType !== 'ONBOARDING') return false;
  try {
    const list = await getAllForCollection('laborContracts');
    // Đang hẹn ngày nghỉ thì để lịch đó đóng hợp đồng, trừ khi hồ sơ nháp vừa bị xoá (mã có thể cấp cho người khác).
    const known = employeeProfile.findProfile((await getAppDataValue('employeeProfiles')) || [], hrProcessItem.employeeCode);
    const orphans = (list || []).filter(c => c.hrProcessId === hrProcessItem.id && (c.status === 'DRAFT' || c.status === 'ACTIVE') && !(known && c.endPlan?.state === 'WAIT_END'));
    for (const orphan of orphans) {
      await withLockedRecordForCollection('laborContracts', orphan.id, (item) =>
        laborContract.applyOnboardingCancelTermination(item, hrProcessItem));
      insertSystemLog({
        username: actorUser?.username || 'system', fullName: actorUser?.name || 'system', ipAddress: req?.ip || '',
        module: 'HR', actionType: 'AUTO_TERMINATE_CONTRACT', targetObject: orphan.code || String(orphan.id),
        description: `Tự đóng Hợp Đồng Lao Động [${orphan.code || orphan.id}] (${orphan.status}) khi quy trình Onboarding #${hrProcessItem.id} (${hrProcessItem.fullName || ''}) bị huỷ/xoá — tránh hợp đồng "mồ côi"`,
        status: 'SUCCESS'
      }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (tự đóng hợp đồng mồ côi):', e.message));
    }
    return orphans.length > 0;
  } catch (err) {
    console.error(`${routeLabel}: lỗi dọn Hợp Đồng Lao Động khi đóng quy trình Onboarding:`, err.message);
    return false;
  }
}

// PHÁT HIỆN mức Trung Bình (re-audit lần 3): huỷ/xoá quy trình Onboarding HOẶC Offboarding không hề
// đóng lại ticket Hỗ Trợ IT đã tự sinh từ 1 task nhãn IT của CHÍNH quy trình đó (createItTicketForHrTask(),
// sourceType==='HR_PROCESS_TASK' — xem lib/recordActions.js) — ticket còn TODO/DOING vẫn "sống" vĩnh
// viễn dù hồ sơ nhân sự liên quan đã không còn áp dụng. Áp dụng cho CẢ 2 processType (khác
// cleanupDraftProfileOnOnboardingClosed()/cleanupLaborContractOnOnboardingClosed() ở trên — CHỈ riêng
// ONBOARDING, vì labor contract/draft profile chỉ phát sinh ở nhánh đó; ticket IT thì cả Onboarding lẫn
// Offboarding đều tạo được, xem HR_ONBOARDING_STAGES/HR_OFFBOARDING_STAGES).
async function cleanupItTicketsOnHrProcessClosed(hrProcessItem, actorUser, req, routeLabel) {
  if (!hrProcessItem) return false;
  try {
    const list = await getAllForCollection('itSupportTickets');
    const openTickets = (list || []).filter(t =>
      t.sourceType === 'HR_PROCESS_TASK' && t.sourceId === hrProcessItem.id && t.status !== 'DONE' && t.status !== 'CANCELLED');
    for (const t of openTickets) {
      await withLockedRecordForCollection('itSupportTickets', t.id, (item) =>
        recordActions.closeItTicketOnHrProcessClosed(item, hrProcessItem));
      insertSystemLog({
        username: actorUser?.username || 'system', fullName: actorUser?.name || 'system', ipAddress: req?.ip || '',
        module: 'HR', actionType: 'AUTO_CANCEL_IT_TICKET', targetObject: String(t.id),
        description: `Tự huỷ ticket Hỗ Trợ IT #${t.id} (${t.status}) khi quy trình Nhân Sự #${hrProcessItem.id} (${hrProcessItem.fullName || ''}) liên kết bị huỷ/xoá`,
        status: 'SUCCESS'
      }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (tự huỷ ticket IT mồ côi):', e.message));
    }
    return openTickets.length > 0;
  } catch (err) {
    console.error(`${routeLabel}: lỗi dọn ticket Hỗ Trợ IT khi đóng quy trình Nhân Sự:`, err.message);
    return false;
  }
}

// PHÁT HIỆN mức Trung Bình (re-audit lần 5, #140): completeHrTask()/skipHrTask() ở trên đánh dấu 1 task
// DONE/SKIPPED TRỰC TIẾP (không qua chính ticket Hỗ Trợ IT đã tự sinh từ task đó —
// createItTicketForHrTask(), sourceType==='HR_PROCESS_TASK', sourceTaskId=task.taskId) nhưng KHÔNG đụng
// gì tới ticket đó — ticket còn TODO/DOING vẫn "sống" vĩnh viễn dù việc đã xong/bị bỏ qua qua đường
// khác (kể cả khi việc đó khiến TOÀN BỘ quy trình auto-chuyển COMPLETED qua computeHrProcessProgress() —
// auto-COMPLETED chỉ là hệ quả của từng task lần lượt được đánh DONE/SKIPPED, KHÔNG phải 1 nhánh riêng
// cần xử lý thêm: quét lại MỌI task DONE/SKIPPED của item sau MỖI lần complete-task/skip-task đã tự phủ
// đúng lúc quy trình auto-complete). Quét MỌI ticket của quy trình này mà TASK NGUỒN đã DONE/SKIPPED
// nhưng ticket vẫn còn mở — CHỈ đụng đúng những ticket đó (KHÔNG đụng ticket của task khác chưa xử lý
// xong). Cùng khuôn cleanupItTicketsOnHrProcessClosed() ở trên (ghi có tác dụng phụ chéo collection, lỗi
// KHÔNG được làm hỏng thao tác chính đã commit, chỉ log).
async function cleanupSettledTaskItTickets(hrProcessItem, actorUser, req, routeLabel) {
  if (!hrProcessItem) return false;
  try {
    const settledTasks = new Map(
      (hrProcessItem.tasks || []).filter(t => t.status === 'DONE' || t.status === 'SKIPPED').map(t => [t.taskId, t])
    );
    if (settledTasks.size === 0) return false;
    const list = await getAllForCollection('itSupportTickets');
    const openTickets = (list || []).filter(t =>
      t.sourceType === 'HR_PROCESS_TASK' && t.sourceId === hrProcessItem.id &&
      t.status !== 'DONE' && t.status !== 'CANCELLED' && settledTasks.has(t.sourceTaskId));
    for (const t of openTickets) {
      const task = settledTasks.get(t.sourceTaskId);
      await withLockedRecordForCollection('itSupportTickets', t.id, (item) =>
        recordActions.closeItTicketOnHrTaskSettled(item, task));
      insertSystemLog({
        username: actorUser?.username || 'system', fullName: actorUser?.name || 'system', ipAddress: req?.ip || '',
        module: 'HR', actionType: 'AUTO_CANCEL_IT_TICKET', targetObject: String(t.id),
        description: `Tự huỷ ticket Hỗ Trợ IT #${t.id} (${t.status}) khi việc "${task?.taskName || ''}" của quy trình Nhân Sự #${hrProcessItem.id} (${hrProcessItem.fullName || ''}) được đánh dấu ${task?.status === 'SKIPPED' ? 'bỏ qua' : 'hoàn thành'} trực tiếp`,
        status: 'SUCCESS'
      }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (tự huỷ ticket IT khi task xử lý trực tiếp):', e.message));
    }
    return openTickets.length > 0;
  } catch (err) {
    console.error(`${routeLabel}: lỗi dọn ticket Hỗ Trợ IT khi task được xử lý trực tiếp:`, err.message);
    return false;
  }
}

// Đang có lịch nghỉ việc mà xoá bản ghi thì mất luôn phần còn chờ (hồ sơ, tài khoản).
function assertNoEndPlan(item) {
  if (employmentEnd.isWaiting(item)) throw new HttpError(409, item.endPlan.state === 'WAIT_END' ? `Đang có lịch nghỉ việc ngày ${employmentEnd.vn(item.endPlan.lastDay)}. Rút lịch trước rồi mới xoá được` : `Đang chờ khoá tài khoản khi hết ngày ${employmentEnd.vn(item.endPlan.lastDay)}. Sau đó mới xoá được`);
}
router.post('/hrProcesses/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const contracts = await getAllForCollection('laborContracts'), profiles = (await getAppDataValue('employeeProfiles')) || [];
    const preList = await getAllForCollection('hrProcesses');
    const preItem = preList.find(p => p.id === itemId);
    await deleteRecordForCollection('hrProcesses', itemId, (item) => { assertHrProcessDeletePermission(freshUser, preItem); assertNoEndPlan(item); laborContract.assertCanDropOnboarding(contracts, item, profiles); }, { username: freshUser.username, name: freshUser.name });
    await cleanupDraftProfileOnOnboardingClosed(preItem, freshUser, req, `hrProcesses/${itemId}/delete`);
    if (preItem?.status === 'IN_PROGRESS') await employmentEnd.reopenIfLocked(preItem, freshUser.username, true);
    await cleanupLaborContractOnOnboardingClosed(preItem, freshUser, req, `hrProcesses/${itemId}/delete`);
    await cleanupItTicketsOnHrProcessClosed(preItem, freshUser, req, `hrProcesses/${itemId}/delete`);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/delete`, err);
  }
});

router.post('/hrProcesses/:id/complete-task', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const contracts = req.body?.decision ? await getAllForCollection('laborContracts') : [];
    let result = await withLockedRecordForCollection('hrProcesses', itemId, employmentEnd.withPlan((item) => {
      const done = recordActions.completeHrTask(freshUser, item, req.body, users);
      if (item.tasks.find(t => t.taskId === Number(req.body?.taskId))?.templateId === 15) laborContract.assertCanDecideProbation(contracts, done, req.body.decision);
      return done;
    }, freshUser));
    await syncEmployeeProfileOnHrCompletion(result, `hrProcesses/${itemId}/complete-task`);
    const contractError = await syncLaborContractOnHrTaskEvent(result, req.body?.taskId, freshUser, `hrProcesses/${itemId}/complete-task`);
    await syncLeaveBalanceOnOnboardingCompletion(result, `hrProcesses/${itemId}/complete-task`);
    await syncLeavePayoutInfoOnSettlementTask(result, req.body?.taskId, `hrProcesses/${itemId}/complete-task`);
    result = (await employmentEnd.advance('hrProcesses', result)).item;
    // Huỷ ticket Hỗ Trợ IT tự sinh còn mở của chính task vừa hoàn thành trực tiếp — xem
    // cleanupSettledTaskItTickets() ở trên.
    await cleanupSettledTaskItTickets(result, freshUser, req, `hrProcesses/${itemId}/complete-task`);
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result), warning: contractError || null });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/complete-task`, err);
  }
});

router.post('/hrProcesses/:id/skip-task', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    let result = await withLockedRecordForCollection('hrProcesses', itemId, employmentEnd.withPlan((item) =>
      recordActions.skipHrTask(freshUser, item, req.body, users), freshUser));
    await syncEmployeeProfileOnHrCompletion(result, `hrProcesses/${itemId}/skip-task`);
    result = (await employmentEnd.advance('hrProcesses', result)).item;
    // Huỷ ticket Hỗ Trợ IT tự sinh còn mở của chính task vừa bị bỏ qua trực tiếp — xem
    // cleanupSettledTaskItTickets() ở trên.
    await cleanupSettledTaskItTickets(result, freshUser, req, `hrProcesses/${itemId}/skip-task`);
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result) });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/skip-task`, err);
  }
});

// reassignHrTask() cần usersList để xác thực assignedToUsername thực sự tồn tại/còn active — cùng khuôn
// escalateItTicket() ở trên.
router.post('/hrProcesses/:id/reassign-task', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('hrProcesses', itemId, (item) =>
      recordActions.reassignHrTask(freshUser, item, req.body, users));
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result) });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/reassign-task`, err);
  }
});

router.post('/hrProcesses/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const contracts = await getAllForCollection('laborContracts'), profiles = (await getAppDataValue('employeeProfiles')) || [];
    const result = await withLockedRecordForCollection('hrProcesses', itemId, (item) => {
      const done = recordActions.cancelHrProcess(freshUser, item, req.body);
      laborContract.assertCanDropOnboarding(contracts, item, profiles);
      return done;
    }).then(x => employmentEnd.reopenIfLocked(x, freshUser.username));
    // Dọn hồ sơ nhân sự còn ở trạng thái Nháp đã đặt chỗ lúc tạo quy trình — xem
    // cleanupDraftProfileOnOnboardingClosed() ở trên.
    const draftProfileRemoved = await cleanupDraftProfileOnOnboardingClosed(result, freshUser, req, `hrProcesses/${itemId}/cancel`);
    // draftProfileRemoved=true -> cleanupDraftProfileOnOnboardingClosed() đã ghi employeeCodeReleased=true
    // lên ĐÚNG bản ghi này trong DB (xem hàm đó) — `result` ở đây là tham chiếu CŨ chụp TRƯỚC lượt ghi đó
    // (withLockedRecordForCollection() trả object MỚI, không mutate ngược `result`), nên phải tự vá lại
    // để response trả về cho client (và các action sau nếu trả thẳng `result`) phản ánh đúng ngay lập
    // tức, không cần client tự F5/gọi lại mới thấy cờ cảnh báo.
    if (draftProfileRemoved) result.employeeCodeReleased = true;
    // Đóng Hợp Đồng Lao Động tự sinh (DRAFT/ACTIVE) còn "mồ côi" khi huỷ quy trình — xem
    // cleanupLaborContractOnOnboardingClosed() ở trên.
    const laborContractClosed = await cleanupLaborContractOnOnboardingClosed(result, freshUser, req, `hrProcesses/${itemId}/cancel`);
    // Huỷ ticket Hỗ Trợ IT tự sinh còn mở (TODO/DOING) khi huỷ quy trình — xem
    // cleanupItTicketsOnHrProcessClosed() ở trên (áp dụng cho cả Onboarding/Offboarding).
    const itTicketsClosed = await cleanupItTicketsOnHrProcessClosed(result, freshUser, req, `hrProcesses/${itemId}/cancel`);
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result), draftProfileRemoved, laborContractClosed, itTicketsClosed });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/cancel`, err);
  }
});

// v33.49: đổi ngày vào làm thì hợp đồng thử việc còn nháp đi theo; đã ký hoặc đã kích hoạt thì không tự đổi, chỉ nhắc. → câu báo cho người sửa, hoặc null.
async function syncContractDatesOnProcessEdited(proc, oldTarget, actor) {
  if (proc.processType !== 'ONBOARDING') return null;
  try {
    proc = (await getAllForCollection('hrProcesses')).find(p => p.id === proc.id) || proc; // hai người sửa gần nhau: theo bản mới nhất
    const contract = laborContract.findLatestContractForProcess(await getAllForCollection('laborContracts'), proc.id); if (!contract || contract.contractType !== 'PROBATION') return null;
    const { moveDraftContract, vn } = require('../lib/hrProcessDates'), code = contract.code || `#${contract.id}`, sees = !!actor?.perms?.hrContractManage; // không quản lý hợp đồng thì chỉ báo chung, không kèm mã và ngày
    if (contract.status === 'DRAFT') {
      let moved = null; await withLockedRecordForCollection('laborContracts', contract.id, (cur) => { if (cur.status !== 'DRAFT') return cur; moved = moveDraftContract(cur, proc, oldTarget, actor, attendance.nowVN()); return moved; });
      if (!moved || moved.startDate === contract.startDate && moved.endDate === contract.endDate) return null;
      insertSystemLog({ username: actor.username, fullName: actor.name, ipAddress: 'SERVER', module: 'HR_CONTRACT', actionType: 'SYNC_PROBATION_DATES', targetObject: String(contract.id), description: `Hợp đồng thử việc nháp ${code} đổi thời hạn theo ngày vào làm mới của quy trình Onboarding #${proc.id}: ${vn(moved.startDate)} đến ${vn(moved.endDate)}`, status: 'SUCCESS' }).catch(err => console.error('Lỗi ghi nhật ký đổi ngày hợp đồng thử việc:', err.message));
      return sees ? `Hợp đồng thử việc nháp ${code} đã đổi theo: ${vn(moved.startDate)} đến ${vn(moved.endDate)}.` : 'Hợp đồng thử việc nháp đã đổi theo ngày mới.';
    }
    return contract.status === 'ACTIVE' && (contract.startDate !== proc.startDate || contract.endDate !== proc.targetEndDate) ? !sees ? 'Hợp đồng thử việc đã có hiệu lực nên không tự đổi. Vui lòng báo người quản lý hợp đồng kiểm tra.' : `Hợp đồng thử việc ${code} đã có hiệu lực nên không tự đổi, đang ghi ${vn(contract.startDate) || '?'} đến ${vn(contract.endDate) || '?'}. Vui lòng kiểm tra và sửa ở Hợp Đồng Lao Động nếu cần.` : null;
  } catch (err) { console.error(`hrProcesses/${proc.id}/edit: chưa cập nhật được hợp đồng thử việc —`, err.message); return 'Chưa cập nhật được hợp đồng thử việc theo ngày mới, vui lòng kiểm tra ở Hợp Đồng Lao Động.'; }
}
// POST /hrProcesses/:id/edit — "✏️ Sửa Quy Trình" (11/2026) — xem chú thích đầy đủ ở editHrProcess()
// (lib/recordActions.js). appData.hrProcesses/employeeProfiles đọc THÊM ở đây (KHÔNG có sẵn trong
// getAllAppData() — cả 2 đều là collection dbo.Records riêng, cùng lý do các nhánh cross-lookup khác ở
// routes/create.js) để editHrProcess() đối chiếu trùng Mã Nhân Viên với hồ sơ/quy trình khác.
router.post('/hrProcesses/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const appData = await getAllAppData();
    appData.hrProcesses = await getAllForCollection('hrProcesses');
    appData.employeeProfiles = await getAllForCollection('employeeProfiles');
    let before = null;
    const result = await withLockedRecordForCollection('hrProcesses', itemId, (item) => {
      before = { target: item.targetEndDate || null, due: JSON.stringify((item.tasks || []).map(t => [t.dueDate, t.status])), start: item.startDate };
      return recordActions.editHrProcess(freshUser, item, req.body, appData);
    }).then(x => employmentEnd.reopenIfLocked(x, freshUser.username));
    const syncResult = await syncDraftProfileOnOnboardingEdited(result, freshUser, `hrProcesses/${itemId}/edit`);
    const datesMoved = before.target !== (result.targetEndDate || null) || before.due !== JSON.stringify((result.tasks || []).map(t => [t.dueDate, t.status]));
    const contractNote = datesMoved || before.start !== result.startDate ? await syncContractDatesOnProcessEdited(result, before.target, freshUser) : null;
    res.json({ ok: true, datesMoved, contractNote, item: redactHrProcess(req.freshUser, result), draftProfileSynced: syncResult.linked, positionWarning: syncResult.blockedMessage || syncResult.positionWarning || null });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/edit`, err);
  }
});

// POST /hrProcesses/:id/sync-draft-profile — "🔄 Đồng Bộ Lại Hồ Sơ Nháp" (11/2026, theo yêu cầu người
// dùng — "Bạn xem ở trong phần onboarding tôi thấy là 4 hồ sơ đang xử lý, nhưng tôi vào chỗ hồ sơ... thì
// lại chỉ có 2 hồ sơ... 3882, 3883 thì không thấy", sau đó xác nhận "Cho nó thành 4 hồ sơ ở onboarding
// đi nhé"): 1 số quy trình ONBOARDING (dữ liệu cũ, hoặc do lỗi/thao tác nào đó trước đây) bị "mồ côi" —
// KHÔNG có hồ sơ employeeProfiles DRAFT liên kết, nên KHÔNG hiện trong hàng đợi "🕐 Hồ Sơ Onboarding" dù
// quy trình vẫn "Đang thực hiện" bình thường ở Danh Sách Quy Trình. "✏️ Sửa Quy Trình" (editHrProcess())
// CHỈ đồng bộ lại hồ sơ Nháp khi THỰC SỰ có field đổi (chặn lưu no-op) — nút RIÊNG này cho HR chủ động
// đồng bộ lại NGAY, không cần bịa 1 thay đổi giả để kích hoạt. KHÔNG mutate hrProcesses (chỉ đọc để kiểm
// tra quyền/trạng thái) — side effect DUY NHẤT là employeeProfiles, qua ĐÚNG hàm dùng chung
// syncDraftProfileOnOnboardingEdited() (xem ngay phía trên, cùng hàm route "/edit" gọi).
// Nhân viên rút đơn nghỉ khi Offboarding đã hoàn tất mà chưa tới ngày làm việc cuối: huỷ quy trình, người này làm việc tiếp.
router.post('/hrProcesses/:id/cancel-end-plan', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req), reason = String(req.body?.reason || '').trim().slice(0, 500);
    const result = await withLockedRecordForCollection('hrProcesses', itemId, (item) => {
      if (!recordActions.canManageHrProcess(freshUser, item)) throw new HttpError(403, 'Bạn không có quyền huỷ quy trình này');
      if (item.endPlan?.state !== 'WAIT_END') throw new HttpError(409, 'Quy trình này không còn lịch nghỉ đang chờ');
      if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do');
      return { ...item, status: 'CANCELLED', cancelReason: reason, endPlan: { ...item.endPlan, state: 'CANCELLED', note: reason }, history: [...(item.history || []), { action: 'CANCELLED', detail: `Rút lịch nghỉ việc, tiếp tục làm việc — Lý do: ${reason}`, actionBy: freshUser.username, actionByName: freshUser.name, actionAt: attendance.nowVN() }] };
    });
    // Hợp đồng có thể đang có lịch chấm dứt riêng.
    const other = laborContract.findContractsByEmployeeCode(await getAllForCollection('laborContracts'), result.endPlan.employeeCode).find(c => result.endPlan.employeeCode && c.endPlan?.state === 'WAIT_END');
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result), warning: other ? `Hợp đồng [${other.code || other.id}] vẫn đang hẹn chấm dứt sau ngày ${employmentEnd.vn(other.endPlan.lastDay)}. Muốn nhân viên làm tiếp thì bỏ cả lịch đó ở màn Hợp Đồng Lao Động.` : null });
  } catch (err) { handleError(res, `hrProcesses/${req.params.id}/cancel-end-plan`, err); }
});

// Đổi ngày làm việc cuối của Offboarding đã hoàn tất mà chưa tới ngày (v33.36), không phải rút lịch rồi làm lại quy trình.
router.post('/hrProcesses/:id/change-end-date', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    let result = await withLockedRecordForCollection('hrProcesses', itemId, (item) => {
      if (!recordActions.canManageHrProcess(freshUser, item)) throw new HttpError(403, 'Bạn không có quyền đổi ngày nghỉ của quy trình này');
      return employmentEnd.moveEndDate(item, req.body?.lastDay, req.body?.reason, freshUser);
    });
    // Tiền phép chưa nghỉ đã tính ở bước quyết toán thì tính lại theo ngày mới.
    const settled = (result.tasks || []).find(t => t.templateId === 25 && t.status === 'DONE');
    let payoutNote = '';
    if (settled) { payoutNote = await syncLeavePayoutInfoOnSettlementTask(result, settled.taskId, `hrProcesses/${itemId}/change-end-date`, { user: freshUser }) || ''; result = (await getAllForCollection('hrProcesses')).find(p => p.id === itemId) || result; }
    result = (await employmentEnd.advance('hrProcesses', result)).item;
    const other = laborContract.findContractsByEmployeeCode(await getAllForCollection('laborContracts'), result.endPlan?.employeeCode).find(c => result.endPlan?.employeeCode && c.endPlan?.state === 'WAIT_END' && c.endPlan.lastDay !== result.lastWorkingDate);
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result), warning: [payoutNote, other ? `Hợp đồng [${other.code || other.id}] đang hẹn chấm dứt riêng ngày ${employmentEnd.vn(other.endPlan.lastDay)}, khác ngày vừa đổi. Vui lòng bỏ hoặc hẹn lại lịch đó ở màn Hợp Đồng Lao Động.` : ''].filter(Boolean).join(' ') || null });
  } catch (err) { handleError(res, `hrProcesses/${req.params.id}/change-end-date`, err); }
});

router.post('/hrProcesses/:id/sync-draft-profile', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const hrProcesses = await getAllForCollection('hrProcesses');
    const item = hrProcesses.find((x) => x.id === itemId);
    if (!item) throw new HttpError(404, 'Không tìm thấy quy trình');
    if (!recordActions.canManageHrProcess(freshUser, item)) throw new HttpError(403, 'Bạn không có quyền đồng bộ hồ sơ của quy trình này');
    if (item.processType !== 'ONBOARDING') throw new HttpError(400, 'Chỉ áp dụng cho quy trình Onboarding');
    if (item.status !== 'IN_PROGRESS') throw new HttpError(409, 'Quy trình không còn ở trạng thái đang thực hiện');
    const syncResult = await syncDraftProfileOnOnboardingEdited(item, freshUser, `hrProcesses/${itemId}/sync-draft-profile`);
    if (syncResult.blocked) throw new HttpError(409, syncResult.blockedMessage);
    res.json({ ok: true, draftProfileSynced: syncResult.linked, positionAssigned: !!syncResult.positionAssigned, positionWarning: syncResult.positionWarning || null });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/sync-draft-profile`, err);
  }
});

router.post('/hrProcesses/:id/attachments', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('hrProcesses', itemId, async (item) => {
      const exemptFileUrls = (item.attachments || []).map(a => a?.fileUrl).filter(Boolean);
      const updated = recordActions.addHrProcessAttachment(freshUser, item, req.body);
      await assertPayloadFileUrlsOwnedByUser({ attachments: updated.attachments }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result) });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/attachments`, err);
  }
});

// Tạo ticket Hỗ Trợ IT cho 1 task nhãn IT — cùng khuôn "khoá A -> build bản nháp B -> insert B" như
// /contracts/:id/start-payment ở đầu file: id của B (ticketId) phải tự sinh TRƯỚC (Date.now()) rồi
// truyền vào cả 2 bước, vì A cần ghi lại task.linkedTicketId=ticketId NGAY TRONG lúc khoá A.
router.post('/hrProcesses/:id/create-it-ticket', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const ticketId = Date.now();
    // deptAbbrs/existingTickets (11/2026, theo yêu cầu người dùng — ticket tạo từ Onboarding/Offboarding
    // cũng cần "Mã Yêu Cầu") — đọc TRƯỚC khi khoá hrProcesses, cùng chỉ cần đúng 1 phần dữ liệu nhỏ (không
    // đọc nguyên appData), xem createItTicketForHrTask() (lib/recordActions.js) cho cách dùng.
    const deptAbbrs = await getAppDataValue('deptAbbrs');
    const existingTickets = await getAllForCollection('itSupportTickets');
    let draft = null;
    const result = await withLockedRecordForCollection('hrProcesses', itemId, (item) => {
      draft = recordActions.createItTicketForHrTask(freshUser, item, req.body, ticketId, { deptAbbrs }, existingTickets);
      return item;
    });
    const ticket = await createForCollection('itSupportTickets', () => ({ ...draft, id: ticketId }));
    res.json({ ok: true, item: redactHrProcess(req.freshUser, result), ticket });
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/create-it-ticket`, err);
  }
});

// ===================== ĐỒNG PHỤC =====================
// LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Cao): TOÀN BỘ route hành động
// bên dưới (4 collection uniformPeriods/uniformIssuances/uniformStockAdjustments/uniformTransfers)
// trước đây KHÔNG hề gác hasModuleAccessServer() — admin tắt module "Đồng Phục" cho 1 tài khoản (còn
// giữ uniformManage/uniformStoreManage/uniformApprove) vẫn tạo/duyệt/cấp phát/điều chuyển đồng phục đầy
// đủ qua API trực tiếp. 4 middleware DUY NHẤT chặn TRƯỚC TIÊN cho mỗi khối (4 path prefix khác nhau,
// không gộp được thành 1 router.use), mirror ĐÚNG khuôn router.use('/carRegs', ...).
router.use('/uniformPeriods', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Module Đồng Phục đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/uniformIssuances', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Module Đồng Phục đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/uniformStockAdjustments', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Module Đồng Phục đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/uniformTransfers', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Module Đồng Phục đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
// LỖI ĐÃ VÁ (re-audit lần 5, mức Trung Bình — "Xoá uniformPeriods không kiểm tham chiếu -> tồn kho
// âm"): trước đây dùng thẳng deleteAdminOnly() nên xoá được VÔ ĐIỀU KIỆN 1 kỳ cấp phát đồng phục dù đã
// có allocations[] ĐÃ XÁC NHẬN (status 'CONFIRMED' — kể cả "shadow period" do quy trình "Đăng Ký & Phân
// Bổ" tự tạo, xem POST /uniformRegistrations/:id/receive bên dưới) — computeUniformStock() (lib/recordActions.js)
// cộng "allocated" từ allocations CONFIRMED
// của MỌI kỳ (period.allocations[].items[], lọc theo dept+status), trong khi uniformIssuances/
// uniformStockAdjustments/uniformTransfers trừ kho khớp theo itemName/size/dept — KHÔNG hề tham chiếu
// periodId. Xoá kỳ đã CONFIRMED làm "nguồn cung" (allocated) biến mất khỏi phép tính nhưng phần đã cấp
// phát/điều chỉnh/điều chuyển dựa trên nguồn cung đó vẫn còn nguyên -> tồn kho tính lại ÂM cho đúng mặt
// hàng/size/siêu thị đó, không có cách quay lại (không có action "huỷ xác nhận phân bổ"). Mirror ĐÚNG
// khuôn reportPeriods/budgetPeriods ở trên (chặn 409 TRƯỚC khi xoá, không chặn kỳ CHƯA có allocation
// nào được xác nhận — vẫn xoá được như cũ).
router.post('/uniformPeriods/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const periods = await getAllForCollection('uniformPeriods');
    const period = periods.find(p => p.id === itemId);
    const confirmedCount = (period?.allocations || []).filter(a => a.status === 'CONFIRMED').length;
    if (confirmedCount) {
      throw new HttpError(409, `Không thể xóa kỳ cấp phát đồng phục này vì đã có ${confirmedCount} siêu thị xác nhận nhận hàng (đã cộng vào tồn kho) — xoá sẽ làm tồn kho tính sai (có thể âm). Chỉ xoá được kỳ chưa có siêu thị nào xác nhận.`);
    }
    await deleteRecordForCollection('uniformPeriods', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `uniformPeriods/${req.params.id}/delete`, err);
  }
});

// Các route tạo/sửa/duyệt-từ chối/xác nhận nhận (edit/approve/reject/confirm-allocation) của tab "Kỳ
// Cấp Phát" cũ đã XOÁ HẲN (12/2026, theo yêu cầu người dùng) — route "delete" ở trên vẫn giữ (dọn dẹp
// admin, không ảnh hưởng gì tới việc không còn tạo kỳ mới được nữa). Dữ liệu uniformPeriods CŨ vẫn còn
// nguyên trong CSDL (không xoá), chỉ không còn đường nào tạo/sửa/duyệt kỳ kiểu này qua app nữa — quy
// trình "📝 Đăng Ký & Phân Bổ" (lib/uniformCentralRegistration.js) đã thay thế hoàn toàn, tự tạo "shadow"
// uniformPeriods riêng (source:'REGISTRATION') khi siêu thị xác nhận nhận, xem POST
// /uniformRegistrations/:id/receive bên dưới — route đó vẫn dùng ĐÚNG computeUniformStock()/
// backfillUniformSkuCodes() không đổi.

// Cùng khoá 'uniform_store:<dept>' với cấp phát/thu hồi, để không có lần thu hồi nào chen vào giữa lúc kiểm tra và xóa.
router.post('/uniformIssuances/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const peek = (await getAllForCollection('uniformIssuances')).find(x => x.id === itemId);
    if (!peek) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    await withAppLock(`uniform_store:${peek.dept}`, async () => {
      const ofStore = async (collection) => (await getAllForCollection(collection)).filter(x => x.dept === peek.dept);
      const [issuances, adjustments] = [await ofStore('uniformIssuances'), await ofStore('uniformStockAdjustments')];
      uniformSlip.assertIssuanceDeletable(peek, issuances, adjustments);
      await deleteRecordForCollection('uniformIssuances', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `uniformIssuances/${req.params.id}/delete`, err);
  }
});

// Dữ liệu sinh mã phiếu (lib/uniformSlip.js) — gọi trong khoá 'uniform_store:<dept>'. Chưa khai Mã Điểm -> 400.
// Điền luôn mã cho phiếu cũ còn thiếu, để phiếu thu hồi có mã phiếu cấp gốc.
async function prepareUniformSlipCodes(dept, issuances, adjustments) {
  const [storeExternalCodes, employeeProfiles, trashedCodes] = await Promise.all([getAppDataValue('storeExternalCodes'), getAppDataValue('employeeProfiles'), getTrashedSlipCodes()]);
  const storeCode = uniformSlip.assertStoreSlipCode(storeExternalCodes, dept);
  await uniformSlip.fillMissingSlipCodes({ dept, issuances, adjustments, storeExternalCodes, employeeProfiles, trashedCodes, saveCode: saveUniformSlipCode });
  return { storeCode, employeeProfiles, usedCodes: [...issuances, ...adjustments].map(x => x.code).concat(trashedCodes).filter(Boolean) };
}

// Giám Đốc Siêu Thị cấp phát đồng phục cho nhân viên — tạo mới (không qua /api/create/ chung vì cần
// đọc chéo uniformPeriods + tính lại tồn kho + khoá theo TỪNG siêu thị, xem buildUniformIssuance() ở
// lib/recordActions.js). withAppLock('uniform_store:<dept>', ...) bọc quanh TOÀN BỘ đọc-tính-ghi để 2
// lượt cấp phát gần như đồng thời cùng 1 siêu thị không cùng đọc thấy tồn kho cũ rồi cùng vượt tồn.
router.post('/uniformIssuances/create', async (req, res) => {
  try {
    const { freshUser, users } = await getFreshUser(req);
    if (!recordActions.canManageUniformStore(freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền cấp phát đồng phục' });
    }
    const result = await withAppLock(`uniform_store:${freshUser.dept}`, async () => {
      // uniformStockAdjustments PHẢI đọc cùng lượt (giống uniformStockAdjustments/create bên dưới):
      // tồn kho lúc cấp phát trừ cả hàng hỏng/hủy/mất và cộng lại phần đã thu hồi từ nhân viên.
      const [allPeriods, allIssuances, allAdjustments, allTransfers, formTemplates] = await Promise.all([
        getAllForCollection('uniformPeriods'),
        getAllForCollection('uniformIssuances'),
        getAllForCollection('uniformStockAdjustments'),
        getAllForCollection('uniformTransfers'),
        getAppDataValue('formTemplates')
      ]);
      const slip = await prepareUniformSlipCodes(freshUser.dept, allIssuances, allAdjustments);
      const storeIssuances = allIssuances.filter(x => x.dept === freshUser.dept);
      const storeAdjustments = allAdjustments.filter(x => x.dept === freshUser.dept);
      const approvedTransfers = allTransfers.filter(t => t.status === 'APPROVED' || t.status === 'RECEIVED');
      const record = recordActions.buildUniformIssuance(freshUser, req.body, allPeriods, storeIssuances, storeAdjustments, users, approvedTransfers, formTemplates);
      // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao — "giả mạo quyền sở hữu file qua customData"): route
      // tạo mới này KHÔNG đi qua routes/create.js (không thừa hưởng check chung ở đó).
      await assertPayloadFileUrlsOwnedByUser({ customData: record.customData }, freshUser);
      record.code = uniformSlip.buildIssuanceCode({ issuance: record, ...slip });
      return insertRecord('uniformIssuances', record);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, 'uniformIssuances/create', err);
  }
});

// Nhân viên tự xác nhận đã nhận đúng phiếu cấp phát CỦA MÌNH — khoá theo bản ghi phiếu (mirror
// uniformPeriods/:id/approve ở trên). Quyền xác thực lại hoàn toàn ở server (acknowledgeUniformIssuance()),
// không tin cờ hiện/ẩn nút ở client.
router.post('/uniformIssuances/:id/acknowledge', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    // users: cần cho acknowledgeUniformIssuance() tra active của nhân viên nhận phiếu khi người gọi là
    // canManageUniformStore xác nhận HỘ (nhân viên đã nghỉ việc/khoá tài khoản) — xem chú thích ở đó.
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('uniformIssuances', itemId, (item) =>
      recordActions.acknowledgeUniformIssuance(freshUser, item, users));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformIssuances/${req.params.id}/acknowledge`, err);
  }
});

router.post('/uniformStockAdjustments/:id/delete', (req, res) => deleteAdminOnly(req, res, 'uniformStockAdjustments'));

// Nhân viên tự xác nhận ĐÃ TRẢ đúng mặt hàng bị thu hồi CỦA MÌNH — mirror CHÍNH XÁC
// uniformIssuances/:id/acknowledge ngay trên (cùng lý do: quyền xác thực lại hoàn toàn ở server qua
// acknowledgeUniformStockAdjustment(), không tin cờ hiện/ẩn nút ở client).
// Giám đốc tự xác nhận thay (lúc tạo phiếu v33.68, hoặc với phiếu đang chờ v33.73) thì báo cho nhân viên còn làm việc biết.
async function notifyUniformRecall(r, byName, users) {
  if (!r.selfConfirmed || !users.some(u => u.username === r.employeeUsername && u.active !== false)) return;
  await notifyUsers([r.employeeUsername], 'UNIFORM', 'Đồng phục của bạn đã được thu hồi', `${byName} đã xác nhận thu hồi ${r.itemName}${r.size ? ` size ${r.size}` : ''}, số lượng ${r.qty}, không chờ bạn xác nhận. Mã phiếu ${r.code || r.id}. Nếu không đúng, vui lòng báo lại siêu thị.`, '/tab/uniform')
    .catch(e => console.error('⛔ Đồng phục: không gửi được thông báo thu hồi —', e.message));
}
router.post('/uniformStockAdjustments/:id/acknowledge', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('uniformStockAdjustments', itemId, (item) =>
      recordActions.acknowledgeUniformStockAdjustment(freshUser, item, users));
    await notifyUniformRecall(result, freshUser.name, users);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformStockAdjustments/${req.params.id}/acknowledge`, err);
  }
});

// Giám Đốc Siêu Thị báo Hỏng/Hủy từ tồn kho hoặc thu hồi từ nhân viên — cùng khoá 'uniform_store:<dept>'
// với uniformIssuances/create vì cả 2 route cùng đọc-tính-ghi trên chung trạng thái tồn kho/số đang giữ
// của TỪNG siêu thị (không được để 2 thao tác chạy song song đọc cùng 1 số liệu cũ).
router.post('/uniformStockAdjustments/create', async (req, res) => {
  try {
    const { freshUser, users } = await getFreshUser(req);
    if (!recordActions.canManageUniformStore(freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền thao tác này' });
    }
    const result = await withAppLock(`uniform_store:${freshUser.dept}`, async () => {
      const [allPeriods, allIssuances, allAdjustments, allTransfers, formTemplates] = await Promise.all([
        getAllForCollection('uniformPeriods'),
        getAllForCollection('uniformIssuances'),
        getAllForCollection('uniformStockAdjustments'),
        getAllForCollection('uniformTransfers'),
        getAppDataValue('formTemplates')
      ]);
      const slip = await prepareUniformSlipCodes(freshUser.dept, allIssuances, allAdjustments);
      const storeIssuances = allIssuances.filter(x => x.dept === freshUser.dept);
      const storeAdjustments = allAdjustments.filter(x => x.dept === freshUser.dept);
      const approvedTransfers = allTransfers.filter(t => t.status === 'APPROVED' || t.status === 'RECEIVED');
      const record = recordActions.buildUniformStockAdjustment(freshUser, req.body, allPeriods, storeIssuances, storeAdjustments, users, approvedTransfers, formTemplates);
      // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình — "Trường Bổ Sung" cấu hình được nhưng dead
      // config): route tạo mới này KHÔNG đi qua routes/create.js (không thừa hưởng check chung ở đó).
      await assertPayloadFileUrlsOwnedByUser({ customData: record.customData }, freshUser);
      record.code = uniformSlip.buildAdjustmentCode({ adjustment: record, issuance: storeIssuances.find(x => x.id === record.issuanceId), ...slip });
      return insertRecord('uniformStockAdjustments', record);
    });
    // Giám đốc tự xác nhận thay thì báo cho nhân viên biết (v33.68).
    await notifyUniformRecall(result, result.creatorName, users);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, 'uniformStockAdjustments/create', err);
  }
});

router.post('/uniformTransfers/:id/delete', (req, res) => deleteAdminOnly(req, res, 'uniformTransfers'));

// Giám Đốc Siêu Thị NGUỒN yêu cầu điều chuyển (Phase 2) — cùng khoá 'uniform_store:<dept nguồn>' với 3
// route trên (đụng chung trạng thái tồn kho của ĐÚNG siêu thị nguồn lúc kiểm tra đủ hàng để chuyển).
router.post('/uniformTransfers/create', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    if (!recordActions.canManageUniformStore(freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền yêu cầu điều chuyển kho' });
    }
    const result = await withAppLock(`uniform_store:${freshUser.dept}`, async () => {
      const [allPeriods, allIssuances, allAdjustments, allTransfers, formTemplates, stores] = await Promise.all([
        getAllForCollection('uniformPeriods'),
        getAllForCollection('uniformIssuances'),
        getAllForCollection('uniformStockAdjustments'),
        getAllForCollection('uniformTransfers'),
        getAppDataValue('formTemplates'),
        getAppDataValue('stores')
      ]);
      const storeIssuances = allIssuances.filter(x => x.dept === freshUser.dept);
      const storeAdjustments = allAdjustments.filter(x => x.dept === freshUser.dept);
      const approvedTransfers = allTransfers.filter(t => t.status === 'APPROVED' || t.status === 'RECEIVED');
      const record = recordActions.buildUniformTransfer(freshUser, req.body, allPeriods, storeIssuances, storeAdjustments, approvedTransfers, formTemplates, stores);
      // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Cao — "giả mạo quyền sở hữu file qua customData"): route
      // tạo mới này KHÔNG đi qua routes/create.js (không thừa hưởng check chung ở đó).
      await assertPayloadFileUrlsOwnedByUser({ customData: record.customData }, freshUser);
      return insertRecord('uniformTransfers', record);
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, 'uniformTransfers/create', err);
  }
});

router.post('/uniformTransfers/:id/reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('uniformTransfers', itemId, (item) =>
      recordActions.rejectUniformTransfer(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformTransfers/${req.params.id}/reject`, err);
  }
});

// Duyệt điều chuyển (Phase 2, uniformApprove/admin) — ĐỤNG ĐỒNG THỜI 2 siêu thị (nguồn giảm/đích tăng
// tồn kho tính động cùng lúc, xem computeUniformStock() tham số allApprovedTransfers), nên PHẢI khoá CẢ
// 2 khoá 'uniform_store:<nguồn>' + 'uniform_store:<đích>' trong SUỐT lúc đọc-kiểm tra-duyệt — không chỉ
// khoá đúng 1 dòng uniformTransfers như withLockedRecordForCollection() thường làm (không đủ: 1 request
// khác đang cấp phát/báo hỏng/điều chuyển CHO ĐÚNG 1 trong 2 siêu thị này vẫn có thể đọc-ghi tồn kho
// song song, dẫn tới đọc thấy tồn "cũ" nếu không cùng khoá 'uniform_store:<dept>'). withAppLock() ở
// lib/recordStore.js nhận MẢNG khoá, tự sắp XẾP THEO BẢNG CHỮ CÁI trước khi giành lần lượt — 2 điều
// chuyển ngược chiều nhau giữa CÙNG 2 siêu thị (A->B và B->A) luôn giành khoá theo ĐÚNG 1 THỨ TỰ như
// nhau nên không bao giờ deadlock chờ chéo. Đọc bản ghi 1 lần TRƯỚC để biết chính xác 2 dept liên quan
// (chỉ để LẤY TÊN KHOÁ — mọi kiểm tra nghiệp vụ thật chạy LẠI bên trong, dưới khoá, vì bản ghi có thể đã
// bị xử lý bởi 1 request khác giữa 2 lần đọc).
router.post('/uniformTransfers/:id/approve', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!recordActions.canApproveUniformTransfer(freshUser)) {
      return res.status(403).json({ error: 'Bạn không có quyền duyệt điều chuyển kho' });
    }
    const peekAll = await getAllForCollection('uniformTransfers');
    const peek = peekAll.find(t => t.id === itemId);
    if (!peek) return res.status(404).json({ error: 'Không tìm thấy yêu cầu điều chuyển này' });

    const result = await withAppLock([`uniform_store:${peek.sourceDept}`, `uniform_store:${peek.targetDept}`], () =>
      withLockedRecordById('uniformTransfers', itemId, async (transfer) => {
        if (transfer.status !== 'PENDING_APPROVAL') {
          throw new HttpError(409, 'Yêu cầu điều chuyển này đã được xử lý trước đó');
        }
        const [allPeriods, allIssuances, allAdjustments, allTransfers] = await Promise.all([
          getAllForCollection('uniformPeriods'),
          getAllForCollection('uniformIssuances'),
          getAllForCollection('uniformStockAdjustments'),
          getAllForCollection('uniformTransfers')
        ]);
        const sourceIssuances = allIssuances.filter(x => x.dept === transfer.sourceDept);
        const sourceAdjustments = allAdjustments.filter(x => x.dept === transfer.sourceDept);
        const approvedTransfers = allTransfers.filter(t => (t.status === 'APPROVED' || t.status === 'RECEIVED') && t.id !== transfer.id);
        const sourceStock = recordActions.computeUniformStock(allPeriods, transfer.sourceDept, sourceIssuances, sourceAdjustments, approvedTransfers);
        return recordActions.approveUniformTransfer(freshUser, transfer, sourceStock);
      })
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformTransfers/${req.params.id}/approve`, err);
  }
});

// Giám Đốc Siêu Thị ĐÍCH xác nhận đã nhận hàng (mô hình "hàng đang vận chuyển" — xem
// receiveUniformTransfer() ở lib/recordActions.js) — CHỈ đụng kho ĐÍCH (kho nguồn đã trừ xong lúc
// duyệt), nên chỉ cần khoá riêng 'uniform_store:<targetDept>', không cần khoá kép như /approve.
router.post('/uniformTransfers/:id/receive', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const peekAll = await getAllForCollection('uniformTransfers');
    const peek = peekAll.find(t => t.id === itemId);
    if (!peek) return res.status(404).json({ error: 'Không tìm thấy yêu cầu điều chuyển này' });
    if (!recordActions.canConfirmUniformTransferReceipt(freshUser, peek)) {
      return res.status(403).json({ error: 'Bạn không có quyền xác nhận nhận hàng điều chuyển này (chỉ Giám Đốc Siêu Thị ĐÍCH mới xác nhận được)' });
    }
    const result = await withAppLock(`uniform_store:${peek.targetDept}`, () =>
      withLockedRecordById('uniformTransfers', itemId, (transfer) =>
        recordActions.receiveUniformTransfer(freshUser, transfer))
    );
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformTransfers/${req.params.id}/receive`, err);
  }
});

// "Hủy điều chuyển" — chỉ khi ĐANG APPROVED (đã duyệt, hàng "trên đường đi") nhưng CHƯA được siêu thị
// đích xác nhận nhận (LỖI ĐÃ VÁ, rà soát chuyên sâu đợt 3, 9/2026: trước đây không có cách nào huỷ,
// tồn kho nguồn bị "giam" vĩnh viễn) — xem canCancelUniformTransfer()/cancelUniformTransfer() ở
// lib/recordActions.js. KHÔNG cần khoá kép uniform_store như /approve: hành động này chỉ đổi status
// (CANCELLED), không tự đọc/tính lại tồn kho nào cả — computeUniformStock() ở nơi khác tự đọc status
// mới nhất mỗi lần gọi, không có state trung gian nào cần khoá thêm ở đây.
router.post('/uniformTransfers/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('uniformTransfers', itemId, (item) =>
      recordActions.cancelUniformTransfer(freshUser, item, req.body || {}));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformTransfers/${req.params.id}/cancel`, err);
  }
});

// ===================== ĐỒNG PHỤC — Quy Trình "Đăng Ký & Phân Bổ" (12/2026) =====================
// 3 collection MỚI (uniformStockIns/uniformRegPeriods/uniformRegistrations, lib/uniformCentralRegistration.js)
// — HOÀN TOÀN TÁCH BIỆT với 4 collection Đồng Phục cũ ở trên (không đổi route/hành vi nào của chúng).
// 3 middleware gác Khối 0 RIÊNG (mirror ĐÚNG khuôn 4 router.use('/uniformXxx', ...) ở đầu khối Đồng Phục).
router.use('/uniformStockIns', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Module Đồng Phục đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/uniformRegPeriods', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Module Đồng Phục đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.use('/uniformRegistrations', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'uniform')) {
    return res.status(403).json({ error: 'Module Đồng Phục đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});

// v33.44 — ghi hao hụt kho trung tâm (hỏng, mất, lệch kiểm kê): một dòng số âm trong cùng sổ nhập kho. Khoá cùng khoá với xác nhận
// cấp phát để không ghi quá số còn lại.
router.post('/uniformStockIns/loss', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    const item = await withAppLock('uniform_central_stock', async () => {
      const [stockIns, regs] = await Promise.all([getAllForCollection('uniformStockIns'), getAllForCollection('uniformRegistrations')]);
      return insertRecord('uniformStockIns', uniformReg.buildCentralLoss(freshUser, req.body, stockIns, regs));
    });
    res.json({ ok: true, item });
  } catch (err) { handleError(res, 'uniformStockIns/loss', err); }
});

// Xoá 1 dòng nhập kho trung tâm — chặn (409) nếu xoá sẽ làm tồn kho trung tâm của đúng (mặt hàng,size)
// đó tính ra ÂM so với những gì đã cam kết cấp cho siêu thị (ALLOCATED/RECEIVED), mirror ĐÚNG lớp chắn
// đã có ở uniformPeriods/:id/delete phía trên.
router.post('/uniformStockIns/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    // LỖI NGHIÊM TRỌNG TRUNG BÌNH đã vá (phát hiện qua review độc lập 12/2026): trước đây route này đọc-
    // kiểm-xoá KHÔNG giữ khoá 'uniform_central_stock' — trong khi 'confirm-allocation' (dưới đây) CÓ giữ
    // khoá đó. 2 request chạy GẦN NHƯ ĐỒNG THỜI (1 Hành Chính bấm "Xác Nhận Cấp Phát", 1 Admin xoá đúng
    // dòng nhập kho vừa dùng để đủ hàng) có thể xen kẽ: confirm-allocation đọc snapshot thấy đủ hàng ->
    // route này đọc snapshot CŨ (registration còn SUBMITTED, chưa tính "đã cam kết") nên cho xoá -> confirm-
    // allocation ghi tiếp ALLOCATED -> tồn kho trung tâm tính ra ÂM. Giữ CÙNG khoá GLOBAL
    // 'uniform_central_stock' như confirm-allocation để 2 thao tác này không bao giờ xen kẽ nhau.
    await withAppLock('uniform_central_stock', async () => {
      const [allStockIns, allRegs] = await Promise.all([
        getAllForCollection('uniformStockIns'),
        getAllForCollection('uniformRegistrations')
      ]);
      const stockIn = allStockIns.find(s => s.id === itemId);
      if (!stockIn) throw new HttpError(404, 'Không tìm thấy dòng nhập kho này');
      uniformReg.assertStockInDeletable(stockIn, allStockIns, allRegs);
      await deleteRecordForCollection('uniformStockIns', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `uniformStockIns/${req.params.id}/delete`, err);
  }
});

// Xoá 1 kỳ đăng ký — chặn (409) nếu đã có siêu thị nào được xác nhận cấp phát/nhận hàng (ALLOCATED/
// RECEIVED), mirror ĐÚNG lớp chắn đã có ở uniformPeriods/:id/delete phía trên (cùng lý do: xoá sẽ làm
// mất dấu vết cấp phát đã thật sự xảy ra).
router.post('/uniformRegPeriods/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const allRegs = await getAllForCollection('uniformRegistrations');
    const committedCount = allRegs.filter(r => r.periodId === itemId && (r.status === 'ALLOCATED' || r.status === 'RECEIVED')).length;
    if (committedCount) {
      throw new HttpError(409, `Không thể xóa kỳ đăng ký này vì đã có ${committedCount} siêu thị được xác nhận cấp phát/nhận hàng — xoá sẽ làm mất dấu vết đã cấp. Chỉ xoá được kỳ chưa có siêu thị nào được xác nhận cấp phát.`);
    }
    await deleteRecordForCollection('uniformRegPeriods', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `uniformRegPeriods/${req.params.id}/delete`, err);
  }
});

// Hành Chính đóng đăng ký SỚM (trước hạn regDeadline, hoặc kỳ không đặt hạn) — khoá theo bản ghi kỳ.
router.post('/uniformRegPeriods/:id/close', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('uniformRegPeriods', itemId, (item) =>
      uniformReg.closeUniformRegPeriod(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformRegPeriods/${req.params.id}/close`, err);
  }
});

// Mở lại kỳ đã đóng, body { newDeadline }; sửa kỳ đang mở, body { name, regDeadline, note, catalogItems } (v33.66).
router.post('/uniformRegPeriods/:id/reopen', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    res.json({ ok: true, item: await withLockedRecordForCollection('uniformRegPeriods', itemId, (item) => uniformReg.reopenUniformRegPeriod(freshUser, item, req.body?.newDeadline, req.body?.allowExtra)) });
  } catch (err) { handleError(res, `uniformRegPeriods/${req.params.id}/reopen`, err); }
});
router.post('/uniformRegPeriods/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const [catalog, all] = await Promise.all([getAppDataValue('uniformCatalog'), getAllForCollection('uniformRegistrations')]), regs = all.filter(r => r.periodId === itemId);
    let before = [];
    let item = await withLockedRecordForCollection('uniformRegPeriods', itemId, (p) => { before = p.catalogItems || []; return uniformReg.updateUniformRegPeriod(freshUser, p, req.body, catalog, regs); });
    // Siêu thị vừa đăng ký đúng mặt hàng bị bỏ trong lúc đang lưu: đưa mặt hàng đó trở lại kỳ.
    const has = (l, it) => l.some(x => x.name === it.name && (x.size || '') === (it.size || '')), gone = before.filter(it => !has(item.catalogItems, it));
    if (gone.length) { const now = (await getAllForCollection('uniformRegistrations')).filter(r => r.periodId === itemId).flatMap(r => r.items || []), back = gone.filter(it => has(now, it)); if (back.length) item = await withLockedRecordForCollection('uniformRegPeriods', itemId, (p) => ({ ...p, catalogItems: [...p.catalogItems, ...back.filter(it => !has(p.catalogItems, it))] })); }
    const registrations = []; // tên kỳ in trên phiếu của siêu thị đổi theo
    for (const r of regs) if (r.periodName !== item.name) registrations.push(await withLockedRecordById('uniformRegistrations', r.id, (x) => ({ ...x, periodName: item.name })));
    res.json({ ok: true, item, registrations });
  } catch (err) { handleError(res, `uniformRegPeriods/${req.params.id}/update`, err); }
});
// Phân bổ tiếp cho siêu thị còn thiếu, body { items: [{dept, name, size, qty}] } (v33.66). Cùng khoá kho trung tâm với xác nhận cấp phát.
router.post('/uniformRegPeriods/:id/allocate-more', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const registrations = await withAppLock('uniform_central_stock', async () => {
      const period = (await getAllForCollection('uniformRegPeriods')).find(p => p.id === itemId);
      if (!period) throw new HttpError(404, 'Không tìm thấy kỳ đăng ký');
      const [stockIns, regs] = await Promise.all([getAllForCollection('uniformStockIns'), getAllForCollection('uniformRegistrations')]), out = [];
      for (const rec of uniformReg.prepareMoreAllocation(freshUser, period, stockIns, regs, req.body?.items)) out.push(await insertRecord('uniformRegistrations', rec));
      return out;
    });
    res.json({ ok: true, registrations });
  } catch (err) { handleError(res, `uniformRegPeriods/${req.params.id}/allocate-more`, err); }
});

// Chốt không phân bổ thêm, hoặc cho phân bổ lại, body { depts, note, resume } (v33.70). Cùng khoá với phân bổ để số thiếu không đổi giữa chừng.
router.post('/uniformRegPeriods/:id/no-more', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const item = await withAppLock('uniform_central_stock', async () => {
      const regs = (await getAllForCollection('uniformRegistrations')).filter(r => r.periodId === itemId);
      return withLockedRecordForCollection('uniformRegPeriods', itemId, (p) => uniformReg.setNoMoreAllocation(freshUser, p, regs, req.body));
    });
    res.json({ ok: true, item });
  } catch (err) { handleError(res, `uniformRegPeriods/${req.params.id}/no-more`, err); }
});

// Hành Chính lưu lại số lượng đã điều chỉnh (tự động/sửa tay) cho NHIỀU siêu thị cùng lúc của 1 kỳ —
// body: { adjustments: { [dept]: [{name,size,qty}] } }. Khoá riêng 1 khoá cho cả kỳ (uniform_regperiod:
// <id>) để không ai VỪA lưu điều chỉnh VỪA xác nhận cấp phát cùng lúc trên CÙNG 1 kỳ.
router.post('/uniformRegPeriods/:id/save-adjustments', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withAppLock(`uniform_regperiod:${itemId}`, async () => {
      const periods = await getAllForCollection('uniformRegPeriods');
      const period = periods.find(p => p.id === itemId);
      if (!period) throw new HttpError(404, 'Không tìm thấy kỳ đăng ký');
      const allRegs = await getAllForCollection('uniformRegistrations');
      const regsOfPeriod = allRegs.filter(r => r.periodId === itemId);
      const toSave = uniformReg.prepareSaveAdjustments(freshUser, period, regsOfPeriod, req.body?.adjustments, req.body?.seen);
      const updated = [];
      for (const { registrationId, adjustedItems } of toSave) {
        const saved = await withLockedRecordById('uniformRegistrations', registrationId, (r) => {
          if (r.status !== 'SUBMITTED') return r; // đã bị xử lý bởi request khác — bỏ qua, không lỗi cả lượt
          if (JSON.stringify(r.items) !== JSON.stringify(regsOfPeriod.find(x => x.id === r.id).items)) return r; // siêu thị vừa sửa đăng ký đúng lúc này
          r.adjustedItems = adjustedItems;
          return r;
        });
        updated.push(saved);
      }
      return updated;
    });
    res.json({ ok: true, registrations: result });
  } catch (err) {
    handleError(res, `uniformRegPeriods/${req.params.id}/save-adjustments`, err);
  }
});

// Hành Chính xác nhận cấp phát (mọi đăng ký đang SUBMITTED cùng lúc, HOẶC chỉ ĐÚNG các siêu thị được
// chọn qua body.depts — xem chú thích prepareConfirmAllocation()/lib/uniformCentralRegistration.js, theo
// yêu cầu người dùng "phân bổ từng siêu thị hoặc toàn siêu thị, siêu thị thiếu hàng để đợt sau") — dùng
// đúng adjustedItems đã lưu sẵn, khoá GLOBAL 'uniform_central_stock' (tồn kho trung tâm là tài nguyên
// DÙNG CHUNG cho MỌI kỳ đăng ký, không chỉ riêng kỳ này) trong suốt lúc kiểm tra+ghi, mirror tinh thần
// khoá kép của uniformTransfers/:id/approve (đụng tài nguyên dùng chung thì phải khoá đúng phạm vi tài
// nguyên đó, không chỉ khoá 1 bản ghi). Chỉ GHI khi KHÔNG còn dòng nào thiếu hàng trong PHẠM VI ĐANG XÁC
// NHẬN (409 kèm chi tiết nếu còn thiếu).
router.post('/uniformRegPeriods/:id/confirm-allocation', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withAppLock('uniform_central_stock', async () => {
      const periods = await getAllForCollection('uniformRegPeriods');
      const period = periods.find(p => p.id === itemId);
      if (!period) throw new HttpError(404, 'Không tìm thấy kỳ đăng ký');
      const [allStockIns, allRegs] = await Promise.all([
        getAllForCollection('uniformStockIns'),
        getAllForCollection('uniformRegistrations')
      ]);
      const selectedDepts = Array.isArray(req.body?.depts) ? req.body.depts : undefined;
      const { toAllocate, shortages } = uniformReg.prepareConfirmAllocation(freshUser, period, allStockIns, allRegs, selectedDepts, { adjustments: req.body?.adjustments, seen: req.body?.seen });
      if (shortages.length) throw new HttpError(409, uniformReg.formatShortageMessage(shortages));
      const updatedRegs = [];
      for (const reg of toAllocate) {
        const saved = await withLockedRecordById('uniformRegistrations', reg.id, (r) => {
          if (r.status !== 'SUBMITTED') {
            throw new HttpError(409, `Đăng ký của siêu thị "${r.dept}" đã được xử lý trước đó (có thể do request khác) — vui lòng tải lại trước khi xác nhận tiếp.`);
          }
          // Kỳ còn mở nên siêu thị có thể sửa đăng ký đúng lúc này: không cấp theo số cũ.
          if (JSON.stringify(r.items) !== JSON.stringify(reg.items)) throw new HttpError(409, `Siêu thị "${r.dept}" vừa sửa đăng ký. Vui lòng bấm Làm Mới để xem số mới trước khi phân bổ.`);
          r.adjustedItems = reg.adjustedItems;
          r.status = 'ALLOCATED';
          r.allocatedBy = freshUser.username; r.allocatedByName = freshUser.name; r.allocatedAt = uniformReg.nowVN();
          return r;
        });
        updatedRegs.push(saved);
      }
      const updatedPeriod = await withLockedRecordById('uniformRegPeriods', period.id, (p) => {
        p.allocatedBy = freshUser.username; p.allocatedByName = freshUser.name; p.allocatedAt = uniformReg.nowVN();
        return p;
      });
      return { period: updatedPeriod, registrations: updatedRegs };
    });
    res.json({ ok: true, period: result.period, registrations: result.registrations });
  } catch (err) {
    handleError(res, `uniformRegPeriods/${req.params.id}/confirm-allocation`, err);
  }
});

// Siêu thị SỬA LẠI đăng ký của mình (CHƯA được Hành Chính xác nhận cấp phát, kỳ còn mở) — thay toàn bộ
// items (và đặt lại adjustedItems = items mới, vì mọi điều chỉnh đối soát trước đó — nếu có — không còn
// ý nghĩa với số liệu mới). Khoá theo bản ghi đăng ký.
router.post('/uniformRegistrations/:id/update', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const [periods, catalog] = await Promise.all([
      getAllForCollection('uniformRegPeriods'),
      getAppDataValue('uniformCatalog')
    ]);
    const result = await withLockedRecordById('uniformRegistrations', itemId, (reg) => {
      if (!uniformReg.canRegisterUniform(freshUser) || reg.dept !== freshUser.dept) {
        throw new HttpError(403, 'Bạn chỉ sửa được đăng ký của siêu thị mình');
      }
      if (reg.status !== 'SUBMITTED') {
        throw new HttpError(409, 'Đăng ký này đã được Hành Chính xác nhận cấp phát, không thể sửa lại nữa');
      }
      const period = periods.find(p => p.id === reg.periodId);
      if (!period) throw new HttpError(404, 'Không tìm thấy kỳ đăng ký của đăng ký này');
      if (uniformReg.isUniformRegPeriodClosed(period)) {
        throw new HttpError(409, 'Kỳ đăng ký này đã đóng, không thể sửa đăng ký nữa');
      }
      const items = uniformReg.sanitizeRegistrationItems(req.body?.items, catalog, period);
      reg.items = items;
      reg.adjustedItems = items.map(it => ({ ...it }));
      if (reg.extraRound && req.body?.extraReason !== undefined) reg.extraReason = uniformReg.cleanExtraReason(req.body.extraReason);
      return reg;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `uniformRegistrations/${req.params.id}/update`, err);
  }
});

// Siêu thị xác nhận ĐÃ NHẬN — chuyển ALLOCATED -> RECEIVED, rồi VẬT CHẤT HOÁ vào 1 bản ghi uniformPeriods
// "ẩn danh" (source:'REGISTRATION', tạo mới nếu chưa có cho đúng kỳ này) để computeUniformStock() (KHÔNG
// sửa) tự cộng đúng vào tồn kho siêu thị — xem chú thích đầu lib/uniformCentralRegistration.js. Khoá theo
// 'uniform_regperiod_shadow:<regPeriodId>' TRƯỚC (toàn bộ việc tìm/tạo "shadow period" + push dòng của
// đúng dept này phải nằm trong CÙNG 1 vùng khoá, tránh 2 siêu thị của CÙNG kỳ xác nhận nhận cùng lúc cùng
// tưởng chưa có shadow period nên cùng tạo mới 2 bản ghi trùng nhau), SAU ĐÓ mới khoá bản ghi đăng ký để
// đổi status — thứ tự này đảm bảo nếu có lỗi giữa chừng, lần gọi lại sau vẫn an toàn (push dòng vào
// shadow period là THAO TÁC IDEMPOTENT — kiểm tra đã có dept đó chưa trước khi thêm).
router.post('/uniformRegistrations/:id/receive', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    // LỖI NGHIÊM TRỌNG đã vá (phát hiện qua review độc lập 12/2026, "phantom allocation"): trước đây route
    // này ghi allocation CONFIRMED vào shadow period TRƯỚC KHI kiểm tra quyền/trạng thái của chính
    // registration (dept đúng chưa, đã ALLOCATED chưa) — nghĩa là 1 request bị từ chối (403/409) VẪN để
    // lại tác dụng phụ: tồn kho hiển thị của siêu thị đó đã bị cộng khống, kể cả khi registration còn
    // SUBMITTED (Hành Chính chưa duyệt, kho trung tâm chưa trừ) hoặc người gọi thuộc dept khác hoàn toàn —
    // và vì có chốt idempotent "đã có dept trong allocations thì bỏ qua" (chống ghi trùng khi retry hợp
    // lệ), lượt xác nhận THẬT SỰ hợp lệ sau đó lại bị bỏ qua luôn, tồn kho kẹt vĩnh viễn ở số liệu giả.
    // Sửa: chuyển registration sang RECEIVED (qua đủ mọi check quyền/dept/trạng thái của
    // receiveUniformRegistration()) TRƯỚC — route KHÔNG ghi bất kỳ tác dụng phụ nào ra ngoài cho tới khi
    // bước này THÀNH CÔNG THẬT SỰ (withLockedRecordById tự rollback nếu mutatorFn throw, xem
    // withLockedDedicatedRecordById() — lib/recordStore.js). Chỉ sau đó mới dùng CHÍNH `result` (đã xác
    // nhận đúng chủ/đúng trạng thái) để vật chất hoá vào shadow period, không còn dùng `peek` (chưa qua
    // kiểm tra) như trước.
    // Lượt trước đã đổi sang RECEIVED nhưng hàng chưa vào shadow period (lỗi CSDL giữa chừng) thì cho gọi
    // lại để ghi nốt, thay vì 409 làm mất hẳn số hàng đó khỏi tồn kho (client hiện lại nút cho ca này:
    // isUniformRegistrationAwaitingStock()).
    const isReceivedButNotStocked = async (reg) => reg.status === 'RECEIVED'
      && uniformReg.canManageUniformStore(freshUser) && reg.dept === freshUser.dept
      && !(await getAllForCollection('uniformPeriods')).some(p => p.source === 'REGISTRATION'
        && p.regPeriodId === reg.periodId && uniformReg.isStockedIn(p.allocations, reg));
    const result = await withLockedRecordById('uniformRegistrations', itemId, async (reg) =>
      (await isReceivedButNotStocked(reg)) ? reg : uniformReg.receiveUniformRegistration(freshUser, reg, req.body));

    const periods = await getAllForCollection('uniformRegPeriods');
    const regPeriod = periods.find(p => p.id === result.periodId);
    if (!regPeriod) throw new HttpError(404, 'Không tìm thấy kỳ đăng ký của đăng ký này');

    const shadowPeriod = await withAppLock(`uniform_regperiod_shadow:${regPeriod.id}`, async () => {
      const uniformPeriodsAll = await getAllForCollection('uniformPeriods');
      let shadow = uniformPeriodsAll.find(p => p.source === 'REGISTRATION' && p.regPeriodId === regPeriod.id);
      if (!shadow) {
        shadow = await insertRecord('uniformPeriods', {
          id: Date.now(),
          name: `[Đăng Ký] ${regPeriod.name}`,
          note: 'Tự động tạo từ Quy Trình "Đăng Ký & Phân Bổ" — không sửa/xoá thủ công, xem lib/uniformCentralRegistration.js.',
          source: 'REGISTRATION', regPeriodId: regPeriod.id,
          allocations: [],
          approvalStatus: 'APPROVED', approvedBy: freshUser.username, approvedByName: freshUser.name, approvedAt: uniformReg.nowVN(),
          creator: freshUser.username, creatorName: freshUser.name, createdAt: uniformReg.nowVN()
        });
      }
      if (uniformReg.isStockedIn(shadow.allocations, result)) return shadow; // đã vật chất hoá từ trước — idempotent, an toàn khi retry
      return withLockedRecordById('uniformPeriods', shadow.id, (p) => {
        if (uniformReg.isStockedIn(p.allocations, result)) return p;
        p.allocations = [...(p.allocations || []), {
          id: Date.now(), dept: result.dept, ...(uniformReg.hasOwnStockLine(result) ? { regId: result.id } : {}), items: uniformReg.receivedItemsOf(result), // chỉ cộng số nhận tốt (v33.44)
          status: 'CONFIRMED', confirmedBy: freshUser.username, confirmedByName: freshUser.name, confirmedAt: uniformReg.nowVN()
        }];
        return p;
      });
    });

    // Sinh/tái sử dụng Mã SKU cho ĐÚNG phần vừa xác nhận (12/2026 — dời từ route cũ
    // uniformPeriods/:id/confirm-allocation ĐÃ XOÁ khi gỡ tab "Kỳ Cấp Phát" cũ sang đây, vì đây giờ là
    // MỐC DUY NHẤT 1 siêu thị lần đầu xác nhận nhận 1 mặt hàng/size — y hệt ý nghĩa cũ "Giám Đốc Siêu Thị
    // xác nhận nhận lần đầu"). Cùng khuôn best-effort/khoá riêng đã dùng ở route cũ: khoá+lưu
    // uniformCatalog TÁCH RIÊNG khỏi khoá shadow period ở trên (2 khoá độc lập, gọi tuần tự, không lồng
    // nhau — không có nguy cơ deadlock), lỗi sinh SKU KHÔNG được chặn việc xác nhận đã ghi thành công.
    let updatedCatalog = null;
    try {
      updatedCatalog = await withLockedAppDataValue('uniformCatalog', (catalog) => {
        const list = Array.isArray(catalog) ? catalog : [];
        recordActions.backfillUniformSkuCodes(uniformReg.receivedItemsOf(result), list);
        return list;
      });
    } catch (skuErr) {
      console.error(`Lỗi sinh SKU đồng phục sau khi xác nhận đăng ký ${itemId} (không chặn xác nhận):`, skuErr.message);
    }
    // Trả kèm shadowPeriod (bản uniformPeriods vừa tạo/cập nhật) để client cập nhật NGAY DB.uniformPeriods
    // — không có dòng này, "📦 Tồn Kho" (computeUniformStockClient(), KHÔNG đổi) sẽ hiện SAI cho tới khi
    // tải lại trang. Trả kèm uniformCatalog mới (nếu sinh được) để client cập nhật NGAY DB.uniformCatalog,
    // mirror ĐÚNG cách route cũ từng làm — không có bước này giao diện không hiện được mã SKU vừa sinh
    // cho tới khi tải lại trang.
    const responseBody = { ok: true, item: result, shadowPeriod };
    if (updatedCatalog) responseBody.uniformCatalog = updatedCatalog;
    res.json(responseBody);
  } catch (err) {
    handleError(res, `uniformRegistrations/${req.params.id}/receive`, err);
  }
});

// v33.44 — Hành Chính xử lý hàng thiếu, hỏng siêu thị báo lúc nhận: trả về kho trung tâm hoặc ghi hao hụt.
router.post('/uniformRegistrations/:id/resolve-discrepancy', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const item = await withAppLock('uniform_central_stock', () =>
      withLockedRecordById('uniformRegistrations', itemId, (reg) => uniformReg.resolveDiscrepancy(freshUser, reg, req.body)));
    res.json({ ok: true, item });
  } catch (err) { handleError(res, `uniformRegistrations/${req.params.id}/resolve-discrepancy`, err); }
});

// Xoá 1 đăng ký (chỉ Admin) — chặn nếu đã ALLOCATED/RECEIVED (đã cam kết/vật chất hoá vào tồn kho).
router.post('/uniformRegistrations/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const allRegs = await getAllForCollection('uniformRegistrations');
    const reg = allRegs.find(r => r.id === itemId);
    if (reg && (reg.status === 'ALLOCATED' || reg.status === 'RECEIVED')) {
      throw new HttpError(409, 'Không thể xoá đăng ký đã được xác nhận cấp phát/nhận hàng — dữ liệu đã được dùng để tính tồn kho.');
    }
    await deleteRecordForCollection('uniformRegistrations', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `uniformRegistrations/${req.params.id}/delete`, err);
  }
});

// ===================== GIẤY PHÉP (module con của Hành Chính) =====================
// Xoá 1 "họ" giấy phép (bản gốc + toàn bộ phiên bản con) khi xoá bản GỐC — LỖI ĐÃ VÁ (đợt audit chuyên
// sâu cụm "…/Giấy Phép", mức Trung bình): licenses có versioning y hệt docs/contracts (rootLicenseId,
// xem licenses.extraValidate ở lib/createValidation.js) nhưng route xoá lại dùng deleteAdminOnly() PHẲNG
// — xoá bản gốc để lại các phiên bản con với rootLicenseId trỏ vào id không còn tồn tại (mồ côi:
// getLicenseFamily()/getLicenseFamilyLatest() ở client vẫn gom theo rootLicenseId, còn nhánh "Cập nhật"
// luôn báo "Giấy phép gốc không tồn tại" cho cả họ đó). Cùng khoá `license_family:<rootId>` mà
// routes/create.js dùng khi tạo phiên bản mới — chặn race "tạo phiên bản" đan xen "xoá cả họ".
// LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Cao): TOÀN BỘ 7 route hành
// động /licenses/... bên dưới (delete/approve/reject/cancel/set-renewing/revoke/unrevoke) trước đây
// KHÔNG gác hasModuleAccessServer() — admin tắt module "Giấy Phép" cho 1 tài khoản (còn giữ
// licenseCreate/licenseApprove/licenseView) vẫn thao tác đầy đủ qua API trực tiếp. Mirror ĐÚNG khuôn
// router.use('/carRegs', ...).
router.use('/licenses', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'license')) {
    return res.status(403).json({ error: 'Module Giấy Phép đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.post('/licenses/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertAdminForDelete(freshUser);
    const preLicenses = await getAllForCollection('licenses');
    const preTarget = preLicenses.find(l => l.id === itemId);
    if (!preTarget) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    const familyRootId = preTarget.rootLicenseId == null ? itemId : preTarget.rootLicenseId;
    await withAppLock(`license_family:${familyRootId}`, async () => {
      const licenses = await getAllForCollection('licenses');
      const target = licenses.find(l => l.id === itemId);
      if (!target) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      const memberIds = target.rootLicenseId == null
        ? licenses.filter(l => l.id === itemId || l.rootLicenseId === itemId).map(l => l.id)
        : [itemId];
      for (const id of memberIds) {
        await deleteRecordForCollection('licenses', id, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
      }
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `licenses/${req.params.id}/delete`, err);
  }
});

// Yêu Cầu Bổ Sung và Bổ Sung cho các luồng duyệt riêng (lib/infoRequestModules.js); đơn vẫn chờ duyệt như cũ.
const infoModules = require('../lib/infoRequestModules');
for (const [module, m] of Object.entries(infoModules.MODULES)) {
  const change = (id, fn) => (module === 'tasks' ? withLockedTaskById(id, fn) : withLockedRecordForCollection(module, id, fn));
  const tell = (to, title, message) => notifyUsers([to].filter(Boolean), 'INFO_REQUEST', title.slice(0, 200), message, `/tab/${m.tab}`).catch(e => console.error('⛔ Yêu cầu bổ sung: không gửi được thông báo —', e.message));
  for (const action of ['request-info', 'supplement']) router.post(`/${module}/:id/${action}`, async (req, res) => {
    const itemId = Number(req.params.id);
    if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
    try {
      const { freshUser } = await getFreshUser(req), appData = m.needsAppData && action === 'request-info' ? await getAllAppData() : null, at = attendance.nowVN();
      const item = await change(itemId, (r) => (action === 'request-info' ? infoModules.ask(module, freshUser, r, req.body?.comment, appData, at) : infoModules.answer(module, freshUser, r, req.body?.answer, at)));
      const last = m.holder(item).infoRequests.at(-1);
      if (action === 'request-info') await tell(m.owner(item), `Cần bổ sung. ${m.title(item)}`, `${last.name}: ${last.comment}`); else await tell(last.by, `Đã bổ sung. ${m.title(item)}`, last.answer);
      res.json({ ok: true, item });
    } catch (err) {
      handleError(res, `${module}/${req.params.id}/${action}`, err);
    }
  });
}

router.post('/licenses/:id/approve', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('licenses', itemId, (item) =>
      recordActions.approveLicense(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `licenses/${req.params.id}/approve`, err);
  }
});

router.post('/licenses/:id/reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('licenses', itemId, (item) =>
      recordActions.rejectLicense(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `licenses/${req.params.id}/reject`, err);
  }
});

// Người tải lên tự Hủy giấy phép lỡ gửi nhầm khi CÒN ĐANG chờ duyệt — mirror đúng khuôn
// officeReqs/carRegs/vppRegistrations/:id/cancel (canCancelLicense() ở lib/recordActions.js).
router.post('/licenses/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('licenses', itemId, (item) =>
      recordActions.cancelLicense(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `licenses/${req.params.id}/cancel`, err);
  }
});

router.post('/licenses/:id/set-renewing', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('licenses', itemId, (item) =>
      recordActions.setLicenseRenewing(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `licenses/${req.params.id}/set-renewing`, err);
  }
});

router.post('/licenses/:id/revoke', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('licenses', itemId, (item) =>
      recordActions.revokeLicense(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `licenses/${req.params.id}/revoke`, err);
  }
});

router.post('/licenses/:id/unrevoke', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('licenses', itemId, (item) =>
      recordActions.unrevokeLicense(freshUser, item));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `licenses/${req.params.id}/unrevoke`, err);
  }
});

// ===================== GIA HẠN DỊCH VỤ CNTT (module con của Hỗ Trợ IT — itServiceRenewalManage, 10/2026
// tách khỏi itManage thành quyền riêng) =====================
// LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): itServiceRenewals hoàn toàn không gác Khối 0 ở
// tầng route hành động — mirror ĐÚNG khuôn router.use('/carRegs', ...).
router.use('/itServiceRenewals', (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'itSupport')) {
    return res.status(403).json({ error: 'Module Hỗ Trợ IT đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});
router.post('/itServiceRenewals/:id/delete', (req, res) => deleteAdminOnly(req, res, 'itServiceRenewals'));

router.post('/itServiceRenewals/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itServiceRenewals', itemId, async (item) => {
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao — "giả mạo quyền sở hữu file"): cùng lý do
      // đã vá ở laborContracts/:id/edit — trước đây route này không xác minh ai thực sự tải tệp đính
      // kèm mới lên. exemptFileUrls giữ nguyên tệp ĐANG CÓ trước khi sửa.
      const exemptFileUrls = item.fileUrl ? [item.fileUrl] : [];
      const updated = recordActions.editItServiceRenewal(freshUser, item, req.body);
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: updated.fileUrl }, freshUser, { exemptFileUrls });
      return updated;
    });
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itServiceRenewals/${req.params.id}/edit`, err);
  }
});

router.post('/itServiceRenewals/:id/renew', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('itServiceRenewals', itemId, (item) =>
      recordActions.renewItServiceRenewal(freshUser, item, req.body));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `itServiceRenewals/${req.params.id}/renew`, err);
  }
});

// ===================== NHÂN SỰ > Hợp Đồng Lao Động (thao tác tay của HR) =====================
// Đa số bản ghi được HỆ THỐNG tự tạo/đóng qua sync*() ở trên — các route dưới đây phục vụ HR thao tác
// TAY: sửa field (điền lương/ngày hết hạn cho bản nháp tự tạo sau quyết định "Ký chính thức"), kích
// hoạt, bổ sung phụ lục/thay đổi, đóng tay, xoá (admin-only, cùng khuôn deleteAdminOnly() ở trên).
// LỖI ĐÃ VÁ (rà soát chuyên sâu lần 2 trước go-live, 11/2026, mức Cao): hrContract có mặt đúng ở
// MODULE_ACCESS_GATED_COLLECTIONS (GET /api/data đã zero-out đúng) nhưng KHÔNG route nào trong cụm
// laborContracts bên dưới (edit/apply-import/apply-create-import/activate/add-amendment/status/delete)
// từng kiểm Khối 0 — chỉ kiểm quyền chi tiết hrContractManage qua assertContractManage() này. Admin tắt
// moduleAccess.hrContract cho 1 tài khoản (còn giữ hrContractManage) vẫn sửa/kích hoạt/xoá hợp đồng lao
// động của bất kỳ ai qua API trực tiếp. Gộp kiểm tra NGAY TRONG hàm này (dùng chung cho mọi route gọi
// nó) thay vì thêm 7 chỗ router.use riêng — mirror đúng tinh thần router.use('/carRegs', ...).
function assertContractManage(freshUser) {
  if (!hasModuleAccessServer(freshUser, 'hrContract')) throw new HttpError(403, 'Module Hợp Đồng Lao Động đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại');
  if (!laborContract.canManageContracts(freshUser)) throw new HttpError(403, 'Bạn không có quyền quản lý Hợp Đồng Lao Động');
}

router.post('/laborContracts/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    // laborContractTypes (11/2026, danh mục "Loại HĐLĐ" tự cấu hình): đọc 1 lần, truyền id các loại TUỲ
    // BIẾN (không phải 3 mã hệ thống) vào applyManualEdit() để nó cũng chấp nhận — xem chú thích đầy đủ ở
    // đó.
    const laborContractTypesForEdit = await getAppDataValue('laborContractTypes');
    const result = await withLockedRecordForCollection('laborContracts', itemId, async (item) => {
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao — "giả mạo quyền sở hữu file"): trước đây
      // route này KHÔNG xác minh người sửa có thật sự là người vừa tải "Tệp hợp đồng" mới lên hay không
      // — cho phép tự đặt fileUrl = đường dẫn tệp THẬT của hồ sơ khác (đoán/thấy được) để gắn vào hợp
      // đồng lao động của người khác. exemptFileUrls giữ nguyên fileUrl ĐANG CÓ trước khi sửa (không bắt
      // xác minh lại tệp cũ đã qua đúng bước duyệt hồ sơ này rồi) — chỉ chặn khi gắn tệp MỚI thuộc về ai
      // khác.
      laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
      const exemptFileUrls = item.fileUrl ? [item.fileUrl] : [];
      laborContract.applyManualEdit(item, laborContract.guardStaleSalary(item, req.body), freshUser.username, freshUser.name, (laborContractTypesForEdit || []).map(t => t.id));
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: item.fileUrl }, freshUser, { exemptFileUrls });
      return item;
    });
    logLaborContractAction(req, freshUser, 'EDIT', result.code || String(itemId), `Sửa hợp đồng lao động [${result.code || itemId}]`);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `laborContracts/${req.params.id}/edit`, err);
  }
});

// POST /laborContracts/apply-import — áp dụng hàng loạt dòng Excel đã được HR xem trước + xác nhận
// (xem routes/laborContractImport.js::parse-import, KHÔNG tự ghi gì ở bước xem trước đó). Mỗi dòng ở
// đây được xử lý y hệt route /:id/edit đơn lẻ ở trên — tìm lại hợp đồng ACTIVE THEO employeeCode NGAY
// LÚC NÀY (không tin lại kết quả "xem trước" vì có thể đã đổi giữa lúc xem trước và lúc xác nhận, VD
// hợp đồng vừa bị đóng/kích hoạt hợp đồng khác) + applyManualEdit() validate lại từ đầu (Zero-Trust).
// 1 dòng lỗi KHÔNG chặn các dòng còn lại — trả về updated[]/skipped[] cùng khuôn bulk-import Hồ Sơ Nhân
// Sự (POST /api/hr-profile/bulk-import).
router.post('/laborContracts/apply-import', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: 'Thiếu danh sách dòng cần cập nhật' });
    if (items.length > laborContractImport.MAX_ROWS_PER_IMPORT) {
      return res.status(400).json({ error: `Vượt quá ${laborContractImport.MAX_ROWS_PER_IMPORT} dòng/lần — vui lòng chia nhỏ.` });
    }
    const laborContractTypesForImport = ((await getAppDataValue('laborContractTypes')) || []).map(t => t.id);
    const updated = [];
    const skipped = [];
    for (const row of items) {
      const employeeCode = String(row?.employeeCode || '').trim();
      if (!employeeCode) { skipped.push({ employeeCode: '', reason: 'Thiếu Mã Nhân Viên' }); continue; }
      try {
        const peekList = await getAllForCollection('laborContracts');
        const target = laborContract.findActiveContractByEmployeeCode(peekList, employeeCode);
        if (!target) { skipped.push({ employeeCode, reason: 'Không tìm thấy hợp đồng ĐANG HIỆU LỰC (ACTIVE) cho mã nhân viên này' }); continue; }
        const result = await withLockedRecordForCollection('laborContracts', target.id, (item) => {
          // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Thấp): bước "peek" ở trên đọc KHÔNG khoá —
          // giữa lúc peek và lúc khoá được bản ghi này, hợp đồng có thể vừa bị đóng (TERMINATED/
          // EXPIRED/SUPERSEDED) bởi 1 thao tác khác (VD HR đóng tay hợp đồng ở tab khác trong lúc đang
          // chạy import hàng loạt) — applyManualEdit() không tự kiểm trạng thái, nên phải xác nhận LẠI
          // NGAY TRONG KHOÁ (dữ liệu `item` ở đây luôn là bản mới nhất, không phải snapshot lúc peek)
          // rằng đây vẫn đúng là hợp đồng ACTIVE của đúng nhân viên trước khi áp dụng sửa đổi. So khớp
          // KHÔNG phân biệt hoa/thường (xem lib/employeeProfile.js::findProfile(), Thấp#7 cùng đợt) —
          // findActiveContractByEmployeeCode() ở trên đã match không phân biệt hoa/thường nên `target`
          // có thể khác HOA/THƯỜNG so với `employeeCode` gõ trong file Excel dù CÙNG 1 nhân viên.
          if (item.status !== 'ACTIVE' || String(item.employeeCode || '').trim().toLowerCase() !== employeeCode.toLowerCase()) {
            throw new HttpError(409, 'Hợp đồng không còn ở trạng thái ĐANG HIỆU LỰC (ACTIVE) — có thể đã bị đóng giữa lúc xem trước và lúc xác nhận, vui lòng tải lại và thử lại');
          }
          laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
          laborContract.applyManualEdit(item, laborContract.guardStaleSalary(item, row?.fields || {}), freshUser.username, freshUser.name, laborContractTypesForImport);
          return item;
        });
        logLaborContractAction(req, freshUser, 'EDIT', result.code || String(target.id), `Sửa hợp đồng lao động [${result.code || target.id}] qua Nhập Excel hàng loạt`);
        updated.push(result);
      } catch (rowErr) {
        skipped.push({ employeeCode, reason: rowErr.message || 'Lỗi không xác định' });
      }
    }
    res.json({ ok: true, updated, skipped });
  } catch (err) {
    handleError(res, 'laborContracts/apply-import', err);
  }
});

// POST /laborContracts/apply-create-import — áp dụng hàng loạt dòng Excel TẠO MỚI đã được HR xem trước
// (routes/laborContractImport.js::parse-create-import, KHÔNG tự ghi gì ở bước xem trước đó). Theo yêu
// cầu người dùng (10/2026, di trú 500 nhân viên chưa có hợp đồng nào trong hệ thống): khoá/match theo
// Mã Nhân Viên, employeeCode ĐÃ có hợp đồng ACTIVE thì HR tự chọn mỗi dòng action='add' (tạo mới — chỉ
// hợp lệ khi KHÔNG có hợp đồng ACTIVE, do lib/laborContract.js chỉ cho phép 1 hợp đồng ACTIVE/nhân viên
// — tạo mới quyền đụng độ là lỗi nghiệp vụ thật, không phải race condition), 'overwrite' (ghi đè đúng
// hợp đồng ACTIVE đó) hoặc 'skip' (bỏ qua, mặc định an toàn khi không chọn gì — xem rowToPreviewItem() ở
// lib/laborContractCreateImport.js và khuôn hành động module-hrprofile.js đã dùng trước đó).
// KHÔNG viết lại business rule nào mới: 'add' gọi lại ĐÚNG validateAndPrepareCreate()+
// createForCollectionSerialized() mà POST /api/create/laborContracts (tạo tay đơn lẻ, routes/create.js)
// dùng — renewalIndex/luật tối đa 2 lần gia hạn/sinh mã hợp đồng/employeeCode có thật trong Hồ Sơ Nhân
// Sự đều được bảo vệ y hệt; 'overwrite' gọi lại ĐÚNG applyManualEdit() mà route apply-import (sửa hàng
// loạt) ngay trên dùng. 1 dòng lỗi KHÔNG chặn các dòng còn lại — trả về created[]/updated[]/skipped[].
router.post('/laborContracts/apply-create-import', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: 'Thiếu danh sách dòng cần tạo' });
    if (items.length > laborContractCreateImport.MAX_ROWS_PER_IMPORT) {
      return res.status(400).json({ error: `Vượt quá ${laborContractCreateImport.MAX_ROWS_PER_IMPORT} dòng/lần — vui lòng chia nhỏ.` });
    }
    const laborContractTypesForCreateImport = ((await getAppDataValue('laborContractTypes')) || []).map(t => t.id);
    const created = [];
    const updated = [];
    const skipped = [];
    // LỖI ĐÃ VÁ (theo yêu cầu người dùng, 10/2026): UI xem trước (module-hopdonglaodong.js) đã chặn hẳn
    // lựa chọn "Tạo mới" cho dòng trùng mã NGAY TRONG FILE (duplicateInFile) — chỉ còn Huỷ. Dòng dưới
    // đây là lớp chặn THỨ 2 ở server (Zero-Trust, không tin riêng phía client): nếu vẫn có >=2 dòng
    // action='add' cùng employeeCode trong CÙNG 1 lần gửi (request bị sửa tay/console, hoặc UI có lỗi),
    // chỉ dòng ĐẦU được tạo — các dòng sau cùng mã bị skip với lý do rõ ràng, không tạo 2 hợp đồng DRAFT
    // trùng Mã Nhân Viên.
    const addedEmployeeCodesThisBatch = new Set();
    for (const row of items) {
      const employeeCode = String(row?.employeeCode || '').trim();
      const action = row?.action === 'overwrite' ? 'overwrite' : (row?.action === 'add' ? 'add' : 'skip');
      if (!employeeCode) { skipped.push({ employeeCode: '', reason: 'Thiếu Mã Nhân Viên' }); continue; }
      if (action === 'skip') { skipped.push({ employeeCode, reason: 'Bỏ qua theo lựa chọn của người dùng' }); continue; }
      // Thấp#7 (cùng đợt): so khớp "trùng trong cùng lần nhập" KHÔNG phân biệt hoa/thường — 2 dòng
      // "NV9001"/"nv9001" vẫn là CÙNG 1 nhân viên.
      if (action === 'add' && addedEmployeeCodesThisBatch.has(employeeCode.toLowerCase())) {
        skipped.push({ employeeCode, reason: 'Trùng Mã Nhân Viên với 1 dòng "Tạo mới" khác trong cùng lần nhập — chỉ dòng đầu được tạo' });
        continue;
      }
      try {
        if (action === 'overwrite') {
          const peekList = await getAllForCollection('laborContracts');
          const target = laborContract.findActiveContractByEmployeeCode(peekList, employeeCode);
          if (!target) { skipped.push({ employeeCode, reason: 'Không tìm thấy hợp đồng ĐANG HIỆU LỰC (ACTIVE) để ghi đè — có thể đã bị đóng giữa lúc xem trước và xác nhận' }); continue; }
          const result = await withLockedRecordForCollection('laborContracts', target.id, (item) => {
            // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Thấp) — xem chú thích đầy đủ ở route
            // apply-import ngay trên: peek không khoá nên phải xác nhận lại trạng thái NGAY TRONG khoá,
            // so khớp employeeCode KHÔNG phân biệt hoa/thường (Thấp#7 cùng đợt).
            if (item.status !== 'ACTIVE' || String(item.employeeCode || '').trim().toLowerCase() !== employeeCode.toLowerCase()) {
              throw new HttpError(409, 'Hợp đồng không còn ở trạng thái ĐANG HIỆU LỰC (ACTIVE) — có thể đã bị đóng giữa lúc xem trước và lúc xác nhận, vui lòng tải lại và thử lại');
            }
            laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
            laborContract.applyManualEdit(item, laborContract.guardStaleSalary(item, row?.fields || {}), freshUser.username, freshUser.name, laborContractTypesForCreateImport);
            return item;
          });
          logLaborContractAction(req, freshUser, 'EDIT', result.code || String(target.id), `Ghi đè hợp đồng lao động [${result.code || target.id}] qua Nhập Excel TẠO MỚI hàng loạt`);
          updated.push(result);
        } else {
          const trashedItems = await getTrashItems('laborContracts');
          // Thấp#7 (cùng đợt): khoá theo employeeCode đã CHUẨN HOÁ chữ thường — 2 dòng "NV9001"/
          // "nv9001" (cùng 1 nhân viên, khác hoa/thường) phải tranh chấp CHUNG 1 khoá, không được chạy
          // song song dưới 2 lockKey khác nhau (sẽ mở lại đúng race mà dupContract bên dưới định chặn).
          const result = await createForCollectionSerialized('laborContracts', `labor_contract_code:${employeeCode.toLowerCase()}`, async (list) => {
            // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Thấp): bước xem trước
            // (parseCreateImportBuffer(), routes/laborContractImport.js) chỉ cảnh báo
            // hasActiveContract — bỏ sót trường hợp employeeCode đã có 1 hợp đồng DRAFT (từ CHÍNH lần
            // chạy import trước đó chưa kích hoạt) nên nếu HR lỡ chạy lại CÙNG file/employeeCode với
            // action='add' (lần này preview không còn thấy "đã tồn tại" nên mặc định vẫn hiện action
            // 'add'), server sẽ âm thầm tạo THÊM 1 DRAFT trùng cho cùng 1 nhân viên. Chặn ở ĐÚNG route
            // batch này (không đụng route tạo tay đơn lẻ POST /api/create/laborContracts — nơi đó tạo 2
            // hợp đồng cho cùng nhân viên vẫn là hành vi được chủ ý cho phép, xem test-labor-contract-
            // code-race.js) vì đây là lỗi riêng của tính năng import hàng loạt, không phải quy tắc
            // nghiệp vụ chung. `list` ở đây đã được khoá THEO ĐÚNG employeeCode (lockKey ngay trên) nên
            // không có race giữa đọc-kiểm tra-ghi. So khớp KHÔNG phân biệt hoa/thường (Thấp#7 cùng đợt).
            const dupContract = (list || []).find(c => String(c.employeeCode || '').trim().toLowerCase() === employeeCode.toLowerCase() && (c.status === 'DRAFT' || c.status === 'ACTIVE'));
            if (dupContract) {
              throw new HttpError(409, `Nhân viên này đã có hợp đồng ${dupContract.status === 'DRAFT' ? 'Nháp chưa kích hoạt' : 'ĐANG HIỆU LỰC'} (mã ${dupContract.code || dupContract.id}) — có thể đã được tạo ở lần chạy import trước, vui lòng chọn "Ghi đè"/sửa trực tiếp hợp đồng đó thay vì tạo mới`);
            }
            const appData = await getAllAppData();
            const record = validateAndPrepareCreate('laborContracts', { ...(row?.fields || {}), employeeCode }, freshUser, list, appData, trashedItems);
            await assertPayloadFileUrlsOwnedByUser(record, freshUser);
            return record;
          });
          logLaborContractAction(req, freshUser, 'CREATE', result.code || employeeCode, `Tạo mới hợp đồng lao động [${result.code || employeeCode}] qua Nhập Excel TẠO MỚI hàng loạt`);
          created.push(result);
          addedEmployeeCodesThisBatch.add(employeeCode.toLowerCase());
        }
      } catch (rowErr) {
        skipped.push({ employeeCode, reason: rowErr.message || 'Lỗi không xác định' });
      }
    }
    res.json({ ok: true, created, updated, skipped });
  } catch (err) {
    handleError(res, 'laborContracts/apply-create-import', err);
  }
});

// POST /hrProcesses/apply-create-import — áp dụng hàng loạt dòng Excel TẠO MỚI quy trình Onboarding
// "Theo Quy Trình" đã được HR xem trước (routes/hrProcessImport.js::onboarding-parse-create-import,
// KHÔNG tự ghi gì ở bước xem trước đó). Theo yêu cầu người dùng (10/2026: "cho tôi nhập hàng loạt, có
// option theo quy trình hoặc bỏ qua quy trình"). Mỗi dòng action !== 'skip' đi qua ĐÚNG
// createOnboardingProcessRecord() (lib/hrProcessOnboardingCreate.js — hàm DÙNG CHUNG với route tạo tay
// đơn lẻ POST /api/create/hrProcesses) — không viết lại business rule nào mới, mỗi dòng vẫn nhận ĐỦ
// checklist tasks[] + hồ sơ employeeProfiles nháp PENDING ở hàng đợi Onboarding như tạo tay. 1 dòng lỗi
// KHÔNG chặn các dòng còn lại — trả về created[]/skipped[]. KHÔNG gộp chung 1 lock lớn (khác route sửa
// hàng loạt dùng createForCollectionSerialized theo 1 khoá cố định) vì mỗi dòng ở đây đã tự khoá đúng
// phạm vi riêng của nó bên trong createOnboardingProcessRecord() (khoá employeeProfiles lúc đặt chỗ Mã
// Nhân Viên, rồi khoá hrProcesses lúc tạo, rồi khoá employeeProfiles lần nữa lúc gắn hook) — chạy TUẦN
// TỰ (for...of, không Promise.all) để tránh N luồng cùng tranh chấp khoá employeeProfiles cùng lúc.
router.post('/hrProcesses/apply-create-import', async (req, res) => {
  try {
    const { freshUser } = await getFreshUser(req);
    if (!recordActions.canCreateHrProcess(freshUser, 'ONBOARDING')) {
      throw new HttpError(403, 'Bạn không có quyền tạo quy trình Onboarding');
    }
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: 'Thiếu danh sách dòng cần tạo' });
    if (items.length > hrProcessCreateImport.MAX_ROWS_PER_IMPORT) {
      return res.status(400).json({ error: `Vượt quá ${hrProcessCreateImport.MAX_ROWS_PER_IMPORT} dòng/lần — vui lòng chia nhỏ.` });
    }
    const created = [];
    const skipped = [];
    for (const row of items) {
      const fullName = String(row?.fullName || '').trim();
      if (row?.action === 'skip') { skipped.push({ fullName: fullName || '(thiếu Họ Tên)', reason: 'Bỏ qua theo lựa chọn của người dùng' }); continue; }
      // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "mã sinh tự động mà không được điền mã"): lớp chặn
      // THỨ 2 ở server (Zero-Trust, không tin riêng bước xem trước đã chặn ở rowToPreviewItem() —
      // lib/hrProcessCreateImport.js) — request có thể bị sửa tay/console để vẫn gửi employeeCode. Chặn
      // NGAY TẠI ĐÂY, không gọi tới createOnboardingProcessRecord() (hàm đó vẫn phải nhận employeeCode
      // cho đường tạo tay đơn lẻ/Tái Tuyển, không đổi gì ở đó).
      if (String(row?.fields?.employeeCode || '').trim()) {
        skipped.push({ fullName: fullName || '(thiếu Họ Tên)', reason: 'Mã Nhân Viên phải để trống ở Nhập Excel hàng loạt — hệ thống tự sinh mã' });
        continue;
      }
      try {
        const appData = await getAllAppData();
        const payload = { processType: 'ONBOARDING', ...(row?.fields || {}) };
        const record = await createOnboardingProcessRecord(payload, freshUser, appData);
        created.push(record);
      } catch (rowErr) {
        skipped.push({ fullName: fullName || '(thiếu Họ Tên)', reason: rowErr.message || 'Lỗi không xác định' });
      }
    }
    // Ghi 1 dòng NHẬT KÝ TỔNG HỢP sau khi xử lý xong (không ghi từng dòng để tránh spam log với file
    // nhiều dòng) — cùng quy ước POST /api/hr-profile/bulk-import (routes/employeeProfile.js).
    if (created.length) {
      insertSystemLog({
        username: freshUser.username, fullName: freshUser.name || freshUser.username, ipAddress: req.ip,
        module: 'HR_PROCESS', actionType: 'BULK_IMPORT',
        targetObject: '', description: `Nhập Excel Tạo Mới hàng loạt Onboarding: tạo mới ${created.length}, bỏ qua ${skipped.length} quy trình`, status: 'SUCCESS'
      }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (Onboarding Bulk Import):', e.message));
    }
    res.json({ ok: true, created, skipped });
  } catch (err) {
    handleError(res, 'hrProcesses/apply-create-import', err);
  }
});

// LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình): bước "kích hoạt" + bước "đóng hợp
// đồng ACTIVE KHÁC của CÙNG nhân viên" TRƯỚC ĐÂY là 2 lượt khoá bản ghi TÁCH RỜI (khoá-rồi-nhả, đọc lại
// toàn bộ collection, khoá tiếp) — không có khoá nào bọc quanh TOÀN BỘ chuỗi "đọc-kiểm tra-ghi" như
// car_plate:/meeting_room:/payment_source: đã áp dụng ở nơi khác. Kích hoạt gần như đồng thời 2 hợp đồng
// DRAFT khác nhau của CÙNG 1 nhân viên (VD nhân viên có 2 hợp đồng nháp do soạn nhầm) khiến mỗi request
// đọc snapshot "hợp đồng KIA vừa active xong" ở bước 2 của MÌNH rồi đóng NHẦM nó thành SUPERSEDED — có
// thể kết thúc với CẢ HAI hợp đồng đều SUPERSEDED, nhân viên mất hợp đồng ACTIVE (vỡ payroll/self-view).
// Bọc cả 2 bước trong 1 withAppLock() theo employeeCode để tuần tự hoá hoàn toàn giữa các lượt kích hoạt
// của cùng 1 nhân viên — đọc trước employeeCode (không cần khoá) chỉ để dựng đúng tên khoá.
router.post('/laborContracts/:id/activate', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    const peekList = await getAllForCollection('laborContracts');
    const peekTarget = peekList.find(c => c.id === itemId);
    if (!peekTarget) throw new HttpError(404, 'Không tìm thấy hợp đồng lao động');
    let dropped = null; // hợp đồng cũ đang hẹn chấm dứt
    let lost = []; // phụ lục đổi lương chưa tới tháng ở hợp đồng cũ: không chuyển sang hợp đồng mới, phải nhắc Nhân Sự
    const result = await withAppLock(`labor_contract_activate:${peekTarget.employeeCode}`, async () => {
      const activated = await withLockedRecordForCollection('laborContracts', itemId, (item) => {
        laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
        return laborContract.applyActivateManual(item, freshUser.username);
      });
      // Đóng hợp đồng ACTIVE KHÁC (nếu có, VD hợp đồng tạo tay hoàn toàn ngoài luồng Onboarding) của CÙNG
      // nhân viên thành SUPERSEDED — đảm bảo bất biến "chỉ 1 hợp đồng ACTIVE/nhân viên" cho cron cảnh báo
      // hết hạn (jobs/laborContractExpiryReminder.js) không bị nhầm lẫn nhiều hợp đồng active cùng lúc.
      const allContracts = await getAllForCollection('laborContracts');
      const otherActive = allContracts.find(c => c.id !== itemId && c.employeeCode === activated.employeeCode && c.status === 'ACTIVE');
      if (otherActive) {
        await withLockedRecordForCollection('laborContracts', otherActive.id, (item) => {
          item.status = 'SUPERSEDED'; dropped = employmentEnd.dropPlan(item);
          item.history.push({ action: 'SUPERSEDED', by: freshUser.username, byName: freshUser.name, time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }), detail: laborContract.closedBy(activated.code) });
          item.updatedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); item.updatedBy = freshUser.username;
          return item;
        });
      }
      const noted = await withLockedRecordForCollection('laborContracts', itemId, (item) => { item.activation = { supersededId: otherActive?.id ?? null }; return item; }); // để gỡ kích hoạt nhầm biết trả lại hợp đồng nào
      const before = allContracts.filter(c => c.id !== itemId && c.employeeCode === activated.employeeCode && ['ACTIVE', 'SUPERSEDED'].includes(c.status)).sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || ''))).at(-1); // chỉ hợp đồng ngay trước
      lost = (before?.salaryChanges || []).filter(x => !x.appliedAt);
      return noted;
    });
    if (lost.length) await require('../lib/salaryChangeNotice').onLost(result, lost, req.allUsers);
    logLaborContractAction(req, freshUser, 'ACTIVATE', result.code || String(itemId), `Kích hoạt hợp đồng lao động [${result.code || itemId}]`);
    res.json({ ok: true, item: result, warning: dropped ? `Hợp đồng cũ đang hẹn chấm dứt sau ngày ${employmentEnd.vn(dropped)}. Lịch đó đã bỏ vì hợp đồng mới có hiệu lực, nhân viên làm việc tiếp.` : null });
  } catch (err) {
    handleError(res, `laborContracts/${req.params.id}/activate`, err);
  }
});

// "↩️ Gỡ Kích Hoạt Nhầm" (v33.27): hợp đồng về Nháp, hợp đồng bị lần kích hoạt đó thay thế hiệu lực trở lại.
router.post('/laborContracts/:id/revert-activation', async (req, res) => {
  const itemId = Number(req.params.id); if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req); assertContractManage(freshUser); const reason = laborContract.revertReason(req.body?.reason);
    const peek = (await getAllForCollection('laborContracts')).find(c => c.id === itemId); if (!peek) throw new HttpError(404, 'Không tìm thấy hợp đồng lao động');
    let restored = null, other = false;
    const result = await withAppLock(`labor_contract_activate:${peek.employeeCode}`, async () => {
      const list = await getAllForCollection('laborContracts'), payslips = await getAllForCollection('payslips'), periods = await getAllForCollection('payrollPeriods');
      const active = list.some(c => c.id !== itemId && c.status === 'ACTIVE' && c.employeeCode === peek.employeeCode), previous = (other = active) ? null : laborContract.supersededByActivation(list.find(c => c.id === itemId) || peek, list);
      const reverted = await withLockedRecordForCollection('laborContracts', itemId, (item) => { laborContract.assertNotSelfDecidingLaborContract(freshUser, item); laborContract.assertCanRevertActivation(item, payslips, periods); return laborContract.applyRevertActivation(item, reason, freshUser); });
      if (previous) restored = await withLockedRecordForCollection('laborContracts', previous.id, (item) => laborContract.applyRestoreSuperseded(item, reverted.code, freshUser));
      // Kỳ lương còn Nháp đã tính cho người này: phải Tính Lương lại mới gửi duyệt được.
      const mine = new Set(payslips.filter(p => p.employeeCode === reverted.employeeCode).map(p => p.periodId));
      for (const p of periods) if (p.status === 'DRAFT' && mine.has(p.id)) await withLockedRecordForCollection('payrollPeriods', p.id, (cur) => (cur.status === 'DRAFT' ? { ...cur, leaveChangedAtMs: Date.now() } : cur));
      return reverted;
    });
    logLaborContractAction(req, freshUser, 'REVERT_ACTIVATION', result.code || String(itemId), `Gỡ kích hoạt nhầm hợp đồng [${result.code || itemId}]${restored ? `, hợp đồng [${restored.code}] hiệu lực trở lại` : ''}. Lý do: ${reason}`);
    const plan = restored?.endPlan?.state === 'CANCELLED' ? ` Trước đó hợp đồng này có hẹn chấm dứt ngày ${employmentEnd.vn(restored.endPlan.lastDay)}, lịch đó đã bỏ; cần thì hẹn lại.` : '';
    res.json({ ok: true, item: result, restored, warning: restored ? plan.trim() : other ? '' : 'Nhân viên hiện không có hợp đồng nào đang hiệu lực.' });
  } catch (err) { handleError(res, `laborContracts/${req.params.id}/revert-activation`, err); }
});
router.post('/laborContracts/:id/add-amendment', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    let amendment = null;
    const result = await withLockedRecordForCollection('laborContracts', itemId, async (item) => {
      laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
      amendment = laborContract.addAmendment(item, req.body, freshUser.username, freshUser.name); // có newBaseSalary thì đổi luôn lương cơ bản
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu upload 10/2026, mức Trung bình — "giả mạo quyền sở hữu file"):
      // mỗi phụ lục là 1 "Tệp quyết định" MỚI hoàn toàn (không có tệp cũ để giữ nguyên/exempt).
      await assertPayloadFileUrlsOwnedByUser({ fileUrl: amendment.fileUrl }, freshUser);
      return item;
    });
    logLaborContractAction(req, freshUser, 'ADD_AMENDMENT', result.code || String(itemId), `Bổ sung phụ lục hợp đồng [${result.code || itemId}]: ${amendment?.amendmentType || ''}${amendment?.salaryChange ? ', có đổi lương cơ bản' : ''}`);
    if (amendment?.salaryChange) await require('../lib/salaryChangeNotice').onAdded(result, result.salaryChanges.at(-1), req.allUsers);
    res.json({ ok: true, item: result, amendment });
  } catch (err) {
    handleError(res, `laborContracts/${req.params.id}/add-amendment`, err);
  }
});

router.post('/laborContracts/:id/cancel-salary-change', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    let change = null;
    const result = await withLockedRecordForCollection('laborContracts', itemId, (item) => {
      laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
      change = laborContract.cancelSalaryChange(item, String(req.body?.changeId || ''), req.body?.reason, freshUser.username, freshUser.name);
      return item;
    });
    logLaborContractAction(req, freshUser, 'CANCEL_SALARY_CHANGE', result.code || String(itemId), `Huỷ phụ lục đổi lương chưa áp dụng [${result.code || itemId}]`);
    await require('../lib/salaryChangeNotice').onCancelled(result, change, req.allUsers);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `laborContracts/${req.params.id}/cancel-salary-change`, err);
  }
});

router.post('/laborContracts/:id/status', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    // LỖI THẬT đã vá (báo cáo người dùng 12/2026, "hợp đồng Đã chấm dứt nhưng hồ sơ vẫn Đang làm việc, Tái
    // Tuyển tra CCCD không tìm thấy"): route này trước đây CHỈ đổi laborContracts.status khi HR chuyển tay
    // sang TERMINATED/EXPIRED — KHÁC applyProcessCompletion() (Offboarding hoàn tất) và
    // terminateProbationProfile() ("✏️ Chấm Dứt Thử Việc") ngay phía trên, cả 2 đều cascade sang
    // employeeProfiles, route NÀY thì không — hồ sơ kẹt vĩnh viễn "Đang làm việc" dù hợp đồng đã đóng.
    // Khoá theo employeeCode (phải peek contract TRƯỚC để biết, cùng khuôn handleTerminateProbation() ở
    // trên) vì giờ route đụng tới CẢ laborContracts LẪN employeeProfiles của cùng nhân viên.
    const peekList = await getAllForCollection('laborContracts');
    const peekTarget = peekList.find(c => c.id === itemId);
    if (!peekTarget) throw new HttpError(404, 'Không tìm thấy hợp đồng lao động');

    const result = await withAppLock(`labor_contract_status:${peekTarget.employeeCode}`, async () => {
      const contract = await withLockedRecordForCollection('laborContracts', itemId, (item) => {
        laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
        laborContract.assertValidManualStatusTransition(item.status, req.body?.status);
        // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Thấp): terminationDate trước đây
        // nhận NGUYÊN chuỗi client gửi, không validate gì — lưu được "abc"/"9999-12-31"/ngày TRƯỚC cả
        // ngày hiệu lực hợp đồng, làm hỏng mọi thống kê nghỉ việc/thâm niên đọc field này. Kiểm TRƯỚC KHI
        // chạm vào bản ghi (mọi assert phải chạy xong trước bước mutate đầu tiên).
        if (req.body?.status === 'TERMINATED') laborContract.assertValidTerminationDate(req.body?.terminationDate, item.startDate);
        const planned = req.body.status === 'TERMINATED' && String(req.body.terminationDate || '') > employmentEnd.today();
        if (planned) return employmentEnd.planContractEnd(item, String(req.body.terminationDate), req.body.terminationReason ? String(req.body.terminationReason).trim().slice(0, 300) : '', freshUser);
        item.status = req.body.status; delete item.endPlan;
        if (req.body.status === 'TERMINATED') {
          item.terminationDate = req.body.terminationDate || attendance.localDateStr(new Date());
          item.terminationReason = req.body.terminationReason ? String(req.body.terminationReason).trim().slice(0, 300) : null;
        }
        item.history.push({ action: req.body.status, by: freshUser.username, byName: freshUser.name, time: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }), detail: `Chuyển tay sang trạng thái ${req.body.status}` });
        item.updatedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); item.updatedBy = freshUser.username;
        if (['TERMINATED', 'EXPIRED'].includes(item.status)) item.endPlan = employmentEnd.planFor(item.status === 'TERMINATED' ? item.terminationDate : employmentEnd.today(), { employeeCode: item.employeeCode, reason: item.terminationReason || 'Hợp đồng hết hạn', by: freshUser.username, byName: freshUser.name });
        return item;
      });

      // Hồ sơ, đơn đang chờ, lịch ca, tài khoản: lib/employmentEnd.js. Còn hợp đồng khác đang hiệu lực thì người này vẫn đang làm.
      const ended = await employmentEnd.advance('laborContracts', contract);
      return { contract: ended.item, profile: ended.profile };
    });

    logLaborContractAction(req, freshUser, 'STATUS_CHANGE', result.contract.code || String(itemId), `Đổi trạng thái hợp đồng [${result.contract.code || itemId}] -> ${result.contract.status}`);
    // LỖI BẢO MẬT đã vá (phát hiện qua review độc lập 12/2026): route này chỉ gác bằng assertContractManage()
    // (quyền quản lý HỢP ĐỒNG) — KHÔNG phải quyền xem Hồ Sơ Nhân Sự (canManageProfiles()/canViewFullProfile(),
    // 2 hệ quyền HOÀN TOÀN TÁCH BIỆT). Trả NGUYÊN `result.profile` (object employeeProfiles đầy đủ) sẽ lộ
    // CCCD/số tài khoản ngân hàng/MST/kỷ luật/liên hệ khẩn cấp... cho bất kỳ ai CHỈ có hrContractManage —
    // đúng lớp lỗi "trả nguyên profile cho bất kỳ ai" đã từng bị vá 1 lần ở routes/employeeProfile.js (xem
    // chú thích tại đó). Client (closeHrContractManual(), module-hopdonglaodong.js) CHỈ đọc
    // result.profile.employeeCode để hiện alert — không cần gì khác, nên chỉ trả đúng 2 field tối thiểu.
    res.json({ ok: true, item: result.contract, profile: result.profile ? { employeeCode: result.profile.employeeCode, status: result.profile.status } : null });
  } catch (err) {
    handleError(res, `laborContracts/${req.params.id}/status`, err);
  }
});

// POST /laborContracts/:id/terminate-probation — "✏️ Chấm Dứt Thử Việc" (MỚI 11/2026, theo yêu cầu TRỰC
// TIẾP người dùng, xác nhận qua AskUserQuestion: 1 nút GỘP đặt ở CẢ 2 nơi — màn Hợp Đồng Lao Động VÀ màn
// Quy Trình Onboarding, xem #btnHrpTerminateProbation ở module-hrlifecycle.js tra lại đúng hợp đồng qua
// hrProcessId rồi gọi CHUNG route này). Dùng ĐƯỢC BẤT KỲ LÚC NÀO trong thời gian thử việc (KHÁC hẳn quyết
// định templateId=15 "Ra quyết định" chỉ đúng lúc Đánh Giá Thử Việc cuối kỳ) — phủ 2 lỗ hổng đã xác nhận
// với người dùng: "nghỉ ngang" giữa thử việc (chưa tới ngày review) + chấm dứt SỚM không cần đợi tới hạn.
// 3 bước, atomically theo đúng nghĩa "mỗi bước tự khoá đúng 1 collection, làm TUẦN TỰ, lỗi ở bước sau
// KHÔNG rollback bước trước" (đúng tinh thần toàn hệ thống — xem syncLaborContractOnHrTaskEvent() ở
// trên, KHÔNG có transaction chéo collection thật):
//   1) Đóng hợp đồng Thử Việc (terminateProbationContract(), lib/laborContract.js).
//   2) Huỷ quy trình Onboarding liên kết (qua hrProcessId lưu trên hợp đồng) NẾU còn "Đang thực hiện" —
//      tái dùng cancelHrProcess() (lib/recordActions.js, CÙNG hàm nút "Hủy Quy Trình" dùng, chỉ 1 nguồn
//      xử lý huỷ quy trình duy nhất). Quy trình đã Hoàn Tất/Đã Huỷ từ trước thì bỏ qua bước này.
//   3) Chuyển hồ sơ Hồ Sơ Nhân Sự sang "Đã nghỉ" NGAY (terminateProbationProfile(), lib/employeeProfile.js)
//      — KHÔNG đợi qua Offboarding (người có thể CHƯA TỪNG có tài khoản VPDT nếu bị loại sớm).
// Gác bằng assertContractManage() (CÙNG quyền mọi route /laborContracts/:id/* khác) — huỷ Onboarding/đổi
// Hồ Sơ Nhân Sự chỉ là HIỆU ỨNG PHỤ tất yếu của 1 sự kiện chấm dứt hợp đồng, không cần xin thêm quyền
// riêng (cùng tinh thần cancelOnboardingQueueProfile() cascade cancelHrProcess() mà không đòi thêm quyền
// Hợp Đồng Lao Động ở chiều ngược lại).
// handleTerminateProbation() — tách riêng khỏi route để dùng CHUNG cho CẢ 2 điểm vào ("✏️ Chấm Dứt Thử
// Việc" ở màn Hợp Đồng Lao Động, TRỰC TIẾP biết contractId; VÀ ở màn Quy Trình Onboarding, CHỈ biết
// hrProcessId — xem route POST /hrProcesses/:id/terminate-probation ngay dưới tự tra contractId trước
// khi gọi lại hàm này) — tránh lặp lại cùng 1 cascade 3 bước ở 2 route khác nhau (dễ lệch nhau dần theo
// thời gian, đúng bài học đã rút ra ở syncLaborContractOnHrTaskEvent()/cancelOnboardingQueueProfile()).
// Bỏ lịch chấm dứt hợp đồng chưa tới ngày.
router.post('/laborContracts/:id/cancel-end-plan', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    const result = await withLockedRecordForCollection('laborContracts', itemId, (item) => {
      laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
      if (item.status !== 'ACTIVE' || item.endPlan?.state !== 'WAIT_END') throw new HttpError(409, 'Hợp đồng này không còn lịch chấm dứt đang chờ');
      const by = { by: freshUser.username, byName: freshUser.name, time: attendance.nowVN() };
      return { ...item, endPlan: { ...item.endPlan, state: 'CANCELLED' }, history: [...(item.history || []), { action: 'END_PLAN_CANCELLED', ...by, detail: `Bỏ lịch chấm dứt ngày ${employmentEnd.vn(item.endPlan.lastDay)}` }], updatedAt: by.time, updatedBy: by.by };
    });
    logLaborContractAction(req, freshUser, 'CANCEL_END_PLAN', result.code || String(itemId), `Bỏ lịch chấm dứt hợp đồng [${result.code || itemId}]`);
    const profiles = (await getAppDataValue('employeeProfiles')) || [], other = (await getAllForCollection('hrProcesses')).find(p => p.processType === 'OFFBOARDING' && (p.status === 'IN_PROGRESS' || p.endPlan?.state === 'WAIT_END') && employmentEnd.leaverOf(p, profiles)?.employeeCode === result.employeeCode);
    res.json({ ok: true, item: result, warning: other ? `Nhân viên này còn quy trình Offboarding #${other.id}, ngày làm việc cuối ${employmentEnd.vn(other.lastWorkingDate)}. Muốn nhân viên làm tiếp thì huỷ hoặc rút lịch quy trình đó.` : null });
  } catch (err) { handleError(res, `laborContracts/${req.params.id}/cancel-end-plan`, err); }
});
async function handleTerminateProbation(req, res, contractId, logRouteLabel) {
  try {
    const { freshUser } = await getFreshUser(req);
    assertContractManage(freshUser);
    const reason = String(req.body?.reason || '').trim();
    if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do chấm dứt thử việc');

    const peekList = await getAllForCollection('laborContracts');
    const peekTarget = peekList.find(c => c.id === contractId);
    if (!peekTarget) throw new HttpError(404, 'Không tìm thấy hợp đồng lao động');

    const result = await withAppLock(`labor_contract_terminate_probation:${peekTarget.employeeCode}`, async () => {
      // Thử trên bản sao trước: hồ sơ Nháp hay đã nghỉ thì báo ngay, không để hợp đồng đóng mà hồ sơ không đổi.
      employeeProfile.terminateProbationProfile(structuredClone((await getAppDataValue('employeeProfiles')) || []), peekTarget.employeeCode, reason, freshUser.username, freshUser.name);
      const terminatedContract = await withLockedRecordForCollection('laborContracts', contractId, (item) => {
        laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
        const done = laborContract.terminateProbationContract(item, reason, freshUser.username);
        return { ...done, endPlan: employmentEnd.planFor(employmentEnd.today(), { employeeCode: item.employeeCode, reason, by: freshUser.username, byName: freshUser.name }) };
      });

      let cancelledHrProcess = null;
      if (terminatedContract.hrProcessId) {
        const hrList = await getAllForCollection('hrProcesses');
        const hrProcessItem = hrList.find(p => p.id === terminatedContract.hrProcessId);
        if (hrProcessItem && hrProcessItem.status === 'IN_PROGRESS') {
          // KHÔNG gọi recordActions.cancelHrProcess() ở đây — hàm đó TỰ kiểm canManageHrProcess() (đòi
          // hrOnboardingProcessManage/hrOnboardingManage/là creator), 1 QUYỀN KHÁC HẲN assertContractManage()
          // đã gác ở route này. Người CHỈ có hrContractManage (không có bất kỳ quyền Onboarding nào) vẫn
          // phải chấm dứt thử việc được — việc huỷ quy trình Onboarding liên kết chỉ là HIỆU ỨNG PHỤ của
          // 1 hành động đã được CHÍNH route này cấp quyền, không phải 1 "Huỷ Quy Trình" độc lập cần xin lại
          // quyền riêng (cùng tinh thần đã ghi ở chú thích handleTerminateProbation() phía trên) — mutate
          // trực tiếp, mirror ĐÚNG field cancelHrProcess() ghi (status/cancelReason/history).
          const cancelReasonText = `Chấm dứt thử việc — ${reason}`.slice(0, 500);
          cancelledHrProcess = await withLockedRecordForCollection('hrProcesses', hrProcessItem.id, (item) => {
            if (item.status === 'IN_PROGRESS') {
              item.status = 'CANCELLED';
              item.cancelReason = cancelReasonText;
              item.history.push({ action: 'CANCELLED', detail: `Huỷ quy trình — Lý do: ${cancelReasonText}`, actionBy: freshUser.username, actionByName: freshUser.name, actionAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) });
            }
            return item;
          });
        }
      }

      let updatedProfile = null;
      await withLockedAppDataValue('employeeProfiles', (list) => {
        updatedProfile = employeeProfile.terminateProbationProfile(list, terminatedContract.employeeCode, reason, freshUser.username, freshUser.name);
        return list;
      });

      const closed = (await employmentEnd.advance('laborContracts', terminatedContract)).item;
      return { contract: closed, cancelledHrProcess, profile: updatedProfile };
    });

    logLaborContractAction(req, freshUser, 'TERMINATE_PROBATION', result.contract.code || String(contractId), `Chấm dứt thử việc [${result.contract.code || contractId}] — Lý do: ${reason}`);
    // item = hợp đồng vừa chấm dứt (đích thật của route /laborContracts/:id/...) — hrProcess = quy trình
    // Onboarding vừa bị huỷ (nếu có, cascade) RIÊNG, để caller tự chọn đúng collection cần cập nhật ở
    // client (hrcApplyUpdate() dùng `item`; hrpApplyProcessUpdate() ở màn Onboarding dùng `hrProcess`,
    // KHÔNG được lẫn 2 thứ vào field "item" chung — khác collection hoàn toàn).
    // LỖI BẢO MẬT đã vá (phát hiện qua review độc lập 12/2026 cho route /status ở trên, CÙNG lớp lỗi tồn
    // tại SẴN ở đây — vá chung 1 đợt): route này cũng chỉ gác assertContractManage() (quyền Hợp Đồng),
    // KHÔNG phải quyền xem Hồ Sơ Nhân Sự — trả nguyên result.profile sẽ lộ CCCD/ngân hàng/MST/kỷ luật...
    // Cả 2 client gọi route này (closeHrContractManual() module-hopdonglaodong.js,
    // terminateProbationFromOnboarding() module-hrlifecycle.js) chỉ đọc profile.employeeCode để hiện
    // alert — chỉ cần trả đúng 2 field tối thiểu.
    res.json({ ok: true, item: result.contract, hrProcess: result.cancelledHrProcess, profile: result.profile ? { employeeCode: result.profile.employeeCode, status: result.profile.status } : null });
  } catch (err) {
    handleError(res, logRouteLabel, err);
  }
}

// POST /laborContracts/:id/terminate-probation — "✏️ Chấm Dứt Thử Việc" (MỚI 11/2026, theo yêu cầu TRỰC
// TIẾP người dùng, xác nhận qua AskUserQuestion: 1 nút GỘP đặt ở CẢ 2 nơi — màn Hợp Đồng Lao Động VÀ màn
// Quy Trình Onboarding). Dùng ĐƯỢC BẤT KỲ LÚC NÀO trong thời gian thử việc (KHÁC hẳn quyết định
// templateId=15 "Ra quyết định" chỉ đúng lúc Đánh Giá Thử Việc cuối kỳ) — phủ 2 lỗ hổng đã xác nhận với
// người dùng: "nghỉ ngang" giữa thử việc (chưa tới ngày review) + chấm dứt SỚM không cần đợi tới hạn.
// 3 bước, atomically theo đúng nghĩa "mỗi bước tự khoá đúng 1 collection, làm TUẦN TỰ, lỗi ở bước sau
// KHÔNG rollback bước trước" (đúng tinh thần toàn hệ thống — xem syncLaborContractOnHrTaskEvent() ở
// trên, KHÔNG có transaction chéo collection thật):
//   1) Đóng hợp đồng Thử Việc (terminateProbationContract(), lib/laborContract.js).
//   2) Huỷ quy trình Onboarding liên kết (qua hrProcessId lưu trên hợp đồng) NẾU còn "Đang thực hiện" —
//      tái dùng cancelHrProcess() (lib/recordActions.js, CÙNG hàm nút "Hủy Quy Trình" dùng, chỉ 1 nguồn
//      xử lý huỷ quy trình duy nhất). Quy trình đã Hoàn Tất/Đã Huỷ từ trước thì bỏ qua bước này.
//   3) Chuyển hồ sơ Hồ Sơ Nhân Sự sang "Đã nghỉ" NGAY (terminateProbationProfile(), lib/employeeProfile.js)
//      — KHÔNG đợi qua Offboarding (người có thể CHƯA TỪNG có tài khoản VPDT nếu bị loại sớm).
// Gác bằng assertContractManage() (CÙNG quyền mọi route /laborContracts/:id/* khác) — huỷ Onboarding/đổi
// Hồ Sơ Nhân Sự chỉ là HIỆU ỨNG PHỤ tất yếu của 1 sự kiện chấm dứt hợp đồng, không cần xin thêm quyền
// riêng (cùng tinh thần cancelOnboardingQueueProfile() cascade cancelHrProcess() mà không đòi thêm quyền
// Hợp Đồng Lao Động ở chiều ngược lại).
router.post('/laborContracts/:id/terminate-probation', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  await handleTerminateProbation(req, res, itemId, `laborContracts/${req.params.id}/terminate-probation`);
});

// POST /hrProcesses/:id/terminate-probation — ALIAS GỌN cho màn Quy Trình Onboarding (module-hrlifecycle.js,
// nút đặt NGAY TRONG Chi Tiết Quy Trình, xem renderHrProcessDetailBody()) — màn đó chỉ biết hrProcessId,
// không có sẵn DB.laborContracts (module-hopdonglaodong.js nạp lười RIÊNG, không cùng nhóm với hrlifecycle
// — xem MODULE_LOAD_GROUPS ở core.js) nên tự tra ĐÚNG hợp đồng Thử Việc đang gắn quy trình này
// (findLatestContractForProcess()) ở ĐÂY rồi gọi lại NGUYÊN VẸN handleTerminateProbation() ở trên — tránh
// lặp code cascade 3 bước.
router.post('/hrProcesses/:id/terminate-probation', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const hrList = await getAllForCollection('hrProcesses');
    const hrProcessItem = hrList.find(p => p.id === itemId);
    if (!hrProcessItem) throw new HttpError(404, 'Không tìm thấy quy trình');
    if (hrProcessItem.processType !== 'ONBOARDING') throw new HttpError(400, '"Chấm Dứt Thử Việc" chỉ áp dụng cho quy trình Onboarding');
    const contractList = await getAllForCollection('laborContracts');
    const contract = laborContract.findLatestContractForProcess(contractList, itemId);
    if (!contract) throw new HttpError(404, 'Không tìm thấy hợp đồng Thử Việc gắn với quy trình này');
    await handleTerminateProbation(req, res, contract.id, `hrProcesses/${req.params.id}/terminate-probation`);
  } catch (err) {
    handleError(res, `hrProcesses/${req.params.id}/terminate-probation`, err);
  }
});

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Cao): trước đây dùng deleteAdminOnly() (gác bằng cờ
// admin chung) — giờ gác bằng ĐÚNG assertContractManage()/hrContractManage như mọi route thao tác khác
// của laborContracts ở trên (edit/activate/add-amendment/status), xem chú thích đầy đủ ở deleteWithGuard().
router.post('/laborContracts/:id/delete', (req, res) => deleteWithGuard(req, res, 'laborContracts', (freshUser, item) => {
  assertContractManage(freshUser);
  laborContract.assertNotSelfDecidingLaborContract(freshUser, item);
  // Hợp đồng đã có hiệu lực là chứng từ của lương, thâm niên, báo cáo: không xoá (v33.24).
  if (item.status !== 'DRAFT') throw new HttpError(409, 'Chỉ xoá được hợp đồng Nháp. Hợp đồng đã có hiệu lực thì dùng "Đóng Hợp Đồng" hoặc sửa thông tin');
}));

// ===================== NHÂN SỰ > Công & Phép (Đợt 3/4 — xem lib/attendance.js) =====================

// LỖI ĐÃ VÁ (rà soát chuyên sâu lần 2 trước go-live, 11/2026, mức Cao): hrAttendance có mặt đúng ở
// MODULE_ACCESS_GATED_COLLECTIONS (GET /api/data đã zero-out đúng cho cả 5 collection dưới đây) nhưng
// TOÀN BỘ route tự phục vụ/duyệt (cancel/approve/reject/edit/adjust) chỉ kiểm quyền chi tiết
// (hrAttendanceManage...) hoặc Quy Trình Duyệt, ở
// lib/attendance.js — các hàm đó KHÔNG gọi hasModuleAccessServer(). Admin tắt moduleAccess.hrAttendance
// cho 1 tài khoản (còn giữ quyền chi tiết) vẫn duyệt/từ chối đơn nghỉ phép/đổi ca, điều chỉnh quỹ phép,
// sửa chấm công, huỷ lịch phân ca của bất kỳ ai qua API trực tiếp. Mirror ĐÚNG khuôn
// router.use('/carRegs', ...)/router.use('/vppRegistrations', ...). (Các cờ Mục 0 chi tiết hơn theo
// sub-tab — hrAttendanceManageTab/hrAttendanceRosterTab/hrAttendanceApproveTab, xem canSeeHacManageAll()
// ở lib/recordViewScope.js — vẫn giữ nguyên, không đổi; gate này chỉ thêm đúng 1 lớp Khối 0 tổng quát
// còn thiếu ở tầng hành động.)
router.use(['/leaveRequests', '/attendanceRecords', '/leaveBalances', '/shiftRoster', '/shiftSwapRequests'], (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendance')) {
    return res.status(403).json({ error: 'Module Công & Phép đã bị khoá cho tài khoản của bạn — liên hệ Quản Trị Viên nếu cần mở lại' });
  }
  next();
});

// Duyệt/từ chối/huỷ cùng một đơn nghỉ chạy lần lượt trong leaveEffects.withLeaveLock. Phần sau khi đổi trạng thái (trừ/hoàn phép, ngày công, ca) ở lib/leaveEffects.js:
// lỗi giữa chừng thì trạng thái đơn vẫn đúng, jobs/leaveEffectsRetry.js làm nốt.
async function finishLeave(item, label) {
  try { return await leaveEffects.finish(item); } catch (err) { console.error(`${label}: chưa cập nhật xong ngày công/phép, sẽ tự làm lại —`, err.message); return item; }
}
// leaveRequests: nhân viên tự huỷ đơn PENDING/APPROVED-chưa-tới-ngày của CHÍNH MÌNH. Đơn đã duyệt thì hoàn phép, trả lại ngày công và các ca đã huỷ vì đơn đó.
router.post('/leaveRequests/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const profileList = await workPeople(req);
    const profile = employeeProfile.findProfileByUsername(profileList, freshUser.username);
    const result = await leaveEffects.withLeaveLock(itemId, async () => finishLeave(await withLockedRecordForCollection('leaveRequests', itemId, (item) => {
      if (!profile || item.employeeCode !== profile.employeeCode) throw new HttpError(403, 'Bạn chỉ được huỷ đơn nghỉ phép của chính mình');
      const next = attendance.applyCancelLeaveRequest(item, freshUser.username);
      return item.status === 'APPROVED' ? { ...next, effects: true } : leaveEffects.closePending(next);
    }), `leaveRequests/${itemId}/cancel`));
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `leaveRequests/${req.params.id}/cancel`, err);
  }
});

// Quy Trình Duyệt (lib/attendanceFlow.js): các bước quản lý theo cấu hình, bước cuối Nhân Sự.
async function loadLeaveFlow(users, employeeProfiles) {
  const appData = { users, employeeProfiles, [attendanceFlow.CONFIG_KEY]: await getAppDataValue(attendanceFlow.CONFIG_KEY) };
  return { appData, ctx: attendanceFlow.context(appData[attendanceFlow.CONFIG_KEY], users) };
}
function assertLeaveApprover(freshUser, item, flow) {
  const act = attendanceFlow.canOpenApprove(freshUser) && attendanceFlow.leaveAction(freshUser, item, flow.appData, flow.ctx);
  if (!act) throw new HttpError(403, 'Bạn không có quyền duyệt đơn nghỉ phép này');
  return act;
}
const leaveView = (item, user, flow) => attendanceFlow.viewLeave(item, user, flow.appData, flow.ctx);
// Thông báo trong ứng dụng; lỗi ở đây không làm hỏng thao tác duyệt.
function notifyLeave(usernames, title, item) {
  const range = [item.fromDate, item.toDate].map(d => d.split('-').reverse().join('/'));
  return notifyUsers(usernames, 'LEAVE', title, `${range[0] === range[1] ? `Ngày ${range[0]}` : `${range[0]} – ${range[1]}`}${item.rejectReason ? `. Lý do: ${item.rejectReason}` : ''}`, '/hrAttendance')
    .catch(e => console.error('⛔ Nghỉ Phép: không gửi được thông báo —', e.message));
}

async function loadLeaveDayData(leave) {
  const [publicHolidays, attendanceHoConfig, shiftTemplates, shiftRoster] = await Promise.all([getAppDataValue('publicHolidays'), getAppDataValue('attendanceHoConfig'), getAppDataValue('shiftTemplates'), queryRoster({ from: leave.fromDate, to: leave.toDate, employeeCodes: [leave.employeeCode] })]);
  return { publicHolidays, attendanceHoConfig, shiftTemplates, shiftRoster };
}
// Tăng số giờ nghỉ bù của đơn: quỹ phải còn đủ vào ngày nghỉ, như lúc nộp (lib/createValidation.js leaveRequests).
async function assertCompEnough(leave, hours) {
  const ot = require('../lib/overtime'), credits = ot.creditsOf(await queryOvertime({ employeeCodes: [leave.employeeCode], settlement: 'COMP', allowMissing: true }), ot.openingOf(await getAllForCollection('leaveBalances'), leave.employeeCode)), debits = ot.debitsOf((await getAllForCollection('leaveRequests')).filter(l => l.employeeCode === leave.employeeCode), await getAppDataValue('publicHolidays')), day = attendance.localDateStr(new Date());
  if (ot.compBalance(credits, debits.map(d => (d.id === leave.id ? { ...d, hours } : d)), day).shortfall > ot.compBalance(credits, debits, day).shortfall) throw new HttpError(409, `Quỹ nghỉ bù không đủ ${String(hours).replace('.', ',')} giờ cho đơn này`);
}
// Các ngày của đơn để Nhân Sự xem và chọn lại trước khi duyệt.
router.get('/leaveRequests/:id/days', async (req, res) => {
  try {
    const { freshUser, users } = await getFreshUser(req), item = (await getAllForCollection('leaveRequests')).find(r => r.id === Number(req.params.id));
    if (!item) throw new HttpError(404, 'Không tìm thấy đơn nghỉ phép');
    const act = assertLeaveApprover(freshUser, item, await loadLeaveFlow(users, await workPeople(req)));
    if (!act.final || !freshUser.perms?.hrAttendanceManage || item.status !== 'PENDING' || !attendance.canReviewLeaveDays(item)) return res.json({ canReview: false });
    res.json({ canReview: true, days: attendance.leaveDayPlan(item, await loadLeaveDayData(item)) });
  } catch (err) { handleError(res, `leaveRequests/${req.params.id}/days`, err); }
});
// Duyệt một đơn nghỉ: dùng cho nút Duyệt từng đơn và duyệt nhiều đơn (v33.74). bulk: { seen } thì chỉ duyệt đúng bước của mình, đơn chưa đổi từ lúc xem.
// → { view, nextStep, owner }
async function approveOneLeave(req, itemId, body, profileList, flow, bulk) {
    const { freshUser, users } = await getFreshUser(req);
    const personOf = (item) => { const p = employeeProfile.findProfile(profileList, item.employeeCode); return p?.username ? users.find(u => u.username === p.username) || null : null; };
    const pass = (item) => (item.approval ? attendanceFlow.passStep(item.approval, freshUser, personOf(item), flow.ctx, attendance.nowVN(), item) : undefined);
    const out = await leaveEffects.withLeaveLock(itemId, async () => {
      let pendingItem = (await getAllForCollection('leaveRequests')).find(r => r.id === itemId);
      if (!pendingItem) throw new HttpError(404, 'Không tìm thấy đơn nghỉ phép');
      const act = assertLeaveApprover(freshUser, pendingItem, flow);
      if (pendingItem.status !== 'PENDING') throw new HttpError(400, 'Đơn nghỉ phép không còn ở trạng thái chờ duyệt');
      // Phần nghỉ cả ngày từ giải trình công: máy chấm nay báo có đi làm thì không duyệt.
      if (pendingItem.source === 'EXPLAIN' && pendingItem.unit === 'DAY') await require('./attendanceBoard').assertNotWorked(req, pendingItem);
      if (bulk) {
        if (act.substitute && !bulk.open) throw new HttpError(403, 'Đơn đang chờ người khác duyệt. Muốn duyệt thay thì mở riêng đơn này');
        if (infoRequest.openOf(pendingItem) && !bulk.open) throw new HttpError(409, 'Đơn đang chờ nhân viên bổ sung. Muốn duyệt luôn thì mở riêng đơn này');
        if (bulk.seen !== leaveStamp(pendingItem)) throw new HttpError(409, 'Đơn vừa thay đổi. Vui lòng Làm Mới rồi xem lại');
        // Nhân Sự duyệt cuối: lấy đúng các ngày hệ thống tính sẵn như khi mở từng đơn. Số tính lại khác số trên đơn thì phải mở riêng để xem.
        if (act.final && freshUser.perms?.hrAttendanceManage && attendance.canReviewLeaveDays(pendingItem)) {
          const on = attendance.leaveDayPlan(pendingItem, await loadLeaveDayData(pendingItem)).filter(d => d.on), sum = Math.round(on.reduce((s, d) => s + d.credit, 0) * 100) / 100;
          if (sum !== Number(pendingItem.daysCount)) throw new HttpError(409, `Đơn ghi ${String(pendingItem.daysCount).replace('.', ',')} ngày, hệ thống tính lại là ${String(sum).replace('.', ',')} ngày. Vui lòng mở riêng đơn này để xem`);
        }
      }
      if (!act.final) { // còn bước sau: chưa trừ phép, chưa ghi công
        const passed = await withLockedRecordForCollection('leaveRequests', itemId, (item) => {
          if (item.status !== 'PENDING' || assertLeaveApprover(freshUser, item, flow).final) throw new HttpError(409, 'Đơn này vừa thay đổi, vui lòng Làm Mới');
          return { ...infoRequest.settle(item, freshUser, attendance.nowVN()), approval: pass(item), updatedAt: attendance.nowVN() };
        });
        return { item: passed, nextStep: true };
      }
      // Nhân Sự chọn lại ngày nào tính nghỉ (v33.16).
      let review = null;
      if (Array.isArray(body?.days)) {
        if (!freshUser.perms?.hrAttendanceManage) throw new HttpError(403, 'Chỉ Nhân Sự được đổi ngày tính nghỉ');
        review = attendance.reviewLeaveDays(pendingItem, body.days, body.dayReason, freshUser, await loadLeaveDayData(pendingItem));
        if (review) {
          // Chọn thêm ngày làm đơn vượt mốc nghỉ dài ngày: đơn phải qua cấp duyệt thêm, không duyệt tắt ở đây.
          const c = flow.ctx.config, a = pendingItem.approval, who = personOf(pendingItem);
          if (a && !a.long && a.step1 !== false && who && review.daysCount > pendingItem.daysCount && (a.runDays || pendingItem.daysCount) - pendingItem.daysCount + review.daysCount > c.longDays) {
            const long = attendanceFlow.planOf(who, flow.ctx, true), seen = new Set([freshUser.username, ...(a.log || []).map(x => x.by)]);
            // Cấp thêm là chính người đang bấm hoặc người đã duyệt đơn này thì không cần duyệt lại.
            if (long.steps.slice(long.baseCount).some(x => x.users.length && !x.users.some(u => seen.has(u.username)))) throw new HttpError(409, `Chọn thêm ngày thì đơn thành ${String(review.daysCount).replace('.', ',')} ngày, trên ${c.longDays} ngày phải qua cấp duyệt thêm. Vui lòng giữ số ngày cũ và để nhân viên nộp thêm đơn cho ngày còn lại, hoặc từ chối để nộp lại đơn đủ ngày`);
          }
          if (review.compHours > (pendingItem.compHours || 0)) await assertCompEnough(pendingItem, review.compHours);
          pendingItem = { ...pendingItem, ...review };
        }
      }
      // Kỳ lương đã khoá thì không ghi thêm ngày công được.
      if (pendingItem.unit || !attendance.isHourlyLeave(pendingItem)) { // chỉ đơn nghỉ theo giờ cũ là không ảnh hưởng công, lương
        const locked = findLockedPayrollPeriodInRange(await getAllForCollection('payrollPeriods'), pendingItem.fromDate, pendingItem.toDate);
        if (locked) throw new HttpError(409, `Khoảng nghỉ (${pendingItem.fromDate} → ${pendingItem.toDate}) rơi vào kỳ lương "${locked.periodName}" đã ${locked.status === 'PUBLISHED' ? 'CÔNG BỐ' : 'CHỐT'} — không thể duyệt đơn ghi thêm dữ liệu chấm công cho kỳ đã khoá (liên hệ Kế Toán nếu cần mở lại kỳ lương)`);
      }
      // Kỳ lương đã duyệt, chưa chốt: không có đường quay về Nháp để tính lại, nên đơn làm đổi tiền lương phải chờ.
      if (attendance.leaveAffectsPay(pendingItem)) {
        const approvedPeriod = findLockedPayrollPeriodInRange(await getAllForCollection('payrollPeriods'), pendingItem.fromDate, pendingItem.toDate, new Set(['APPROVED']));
        if (approvedPeriod) throw new HttpError(409, `Kỳ lương "${approvedPeriod.periodName}" đã được duyệt nên không duyệt thêm đơn nghỉ làm thay đổi lương của tháng đó. Cần thì kế toán Chốt rồi Mở Lại kỳ lương để tính lại`);
      }
      // Trừ phép TRƯỚC khi đổi trạng thái: vượt quỹ thì đơn vẫn chờ duyệt, không có gì phải hoàn tác.
      await leaveEffects.changeBalance(pendingItem, leaveEffects.deduct);
      let approved;
      try {
        approved = await withLockedRecordForCollection('leaveRequests', itemId, (item) => {
          if (review) item = { ...item, ...review };
          if (!assertLeaveApprover(freshUser, item, flow).final) throw new HttpError(409, 'Đơn này vừa thay đổi, vui lòng Làm Mới');
          const approval = pass(item);
          return { ...attendance.applyApproveLeaveRequest(infoRequest.settle(item, freshUser, attendance.nowVN()), freshUser.username, freshUser.name, []).updated, ...(approval ? { approval } : {}), tracked: true, effects: true };
        });
      } catch (err) {
        await leaveEffects.changeBalance(pendingItem, leaveEffects.undoDeduct);
        throw err;
      }
      return { item: await finishLeave(approved, `leaveRequests/${itemId}/approve`) };
    });
    const view = leaveView(out.item, freshUser, flow), owner = employeeProfile.findProfile(profileList, out.item.employeeCode)?.username;
    if (out.nextStep) { if (!bulk || bulk.open) await notifyLeave(view.waitingUsernames, `Đơn nghỉ của ${view.employeeName || view.employeeCode} cần bạn duyệt`, out.item); } else if (owner) await notifyLeave([owner], 'Đơn nghỉ đã được duyệt', out.item);
    return { view, nextStep: !!out.nextStep };
}
const leaveStamp = (r) => String(r.updatedAt || r.createdAt || '');
router.post('/leaveRequests/:id/approve', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const profileList = await workPeople(req), out = await approveOneLeave(req, itemId, req.body, profileList, await loadLeaveFlow(req.allUsers, profileList));
    res.json({ ok: true, item: out.view, ...(out.nextStep ? { nextStep: true } : {}) });
  } catch (err) {
    handleError(res, `leaveRequests/${req.params.id}/approve`, err);
  }
});
// Duyệt nhiều đơn nghỉ một lần (v33.74), body { items: [{ id, seen }] }. Lần lượt từng đơn theo đúng quy tắc của nút Duyệt; đơn lỗi thì bỏ qua và báo ra. Người duyệt bước sau chỉ nhận một thông báo cho cả lượt.
const MAX_LEAVE_BULK = 50;
router.post('/leaveRequests/approve-bulk', async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) throw new HttpError(400, 'Chưa chọn đơn nào');
    if (items.length > MAX_LEAVE_BULK) throw new HttpError(400, `Mỗi lần duyệt tối đa ${MAX_LEAVE_BULK} đơn`);
    const profileList = await workPeople(req), flow = await loadLeaveFlow(req.allUsers, profileList), out = [], tell = new Map(), done = new Set();
    for (const x of items) {
      const id = Number(x?.id); if (!Number.isFinite(id) || done.has(id)) continue; done.add(id);
      try {
        const r = await approveOneLeave(req, id, {}, profileList, flow, { seen: String(x?.seen ?? '') }); out.push({ id, item: r.view, nextStep: r.nextStep });
        if (r.nextStep) for (const u of r.view.waitingUsernames || []) tell.set(u, [...(tell.get(u) || []), r.view.employeeName || r.view.employeeCode]);
      } catch (err) {
        if (!(err instanceof HttpError)) console.error(`⛔ Nghỉ Phép: lỗi duyệt nhiều đơn, đơn ${id} —`, err.message);
        out.push({ id, error: err instanceof HttpError ? err.message : 'Lỗi máy chủ, vui lòng thử lại' });
      }
    }
    for (const [u, names] of tell) await notifyUsers([u], 'LEAVE', names.length > 1 ? `${names.length} đơn nghỉ cần bạn duyệt` : `Đơn nghỉ của ${names[0]} cần bạn duyệt`, `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` và ${names.length - 5} người khác` : ''}`, '/hrAttendance').catch(e => console.error('⛔ Nghỉ Phép: không gửi được thông báo —', e.message));
    res.json({ items: out });
  } catch (err) { handleError(res, 'leaveRequests/approve-bulk', err); }
});

// seen: dấu của đơn lúc người duyệt xem (leaveStamp), đơn đã đổi thì không xử lý.
const assertSeen = (item, seen) => { if (seen !== undefined && seen !== leaveStamp(item)) throw new HttpError(409, 'Đơn vừa thay đổi. Vui lòng Làm Mới rồi xem lại'); };
async function rejectOneLeave(req, itemId, reason, seen) {
  const { freshUser, users } = await getFreshUser(req);
  const profileList = await workPeople(req), flow = await loadLeaveFlow(users, profileList);
  const result = await leaveEffects.withLeaveLock(itemId, async () => finishLeave(await withLockedRecordForCollection('leaveRequests', itemId, (item) => {
    assertLeaveApprover(freshUser, item, flow); assertSeen(item, seen);
    return leaveEffects.closePending(attendance.applyRejectLeaveRequest(item, freshUser.username, freshUser.name, reason));
  }), `leaveRequests/${itemId}/reject`));
  const owner = employeeProfile.findProfile(profileList, result.employeeCode)?.username;
  if (owner) await notifyLeave([owner], 'Đơn nghỉ bị từ chối', result);
  return leaveView(result, freshUser, flow);
}
async function askOneLeave(req, itemId, comment, seen) {
  const { freshUser, users } = await getFreshUser(req);
  const profileList = await workPeople(req), flow = await loadLeaveFlow(users, profileList);
  const result = await leaveEffects.withLeaveLock(itemId, () => withLockedRecordForCollection('leaveRequests', itemId, (item) => {
    if (item.status !== 'PENDING') throw new HttpError(409, 'Đơn nghỉ phép không còn ở trạng thái chờ duyệt');
    assertLeaveApprover(freshUser, item, flow); assertSeen(item, seen);
    return { ...infoRequest.ask(item, freshUser, comment, attendance.nowVN()), updatedAt: attendance.nowVN() };
  }));
  const owner = employeeProfile.findProfile(profileList, result.employeeCode)?.username;
  if (owner) await notifyLeave([owner], `Đơn nghỉ cần bổ sung: ${infoRequest.openOf(result).comment}`.slice(0, 200), result);
  return leaveView(result, freshUser, flow);
}
router.post('/leaveRequests/:id/reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    res.json({ ok: true, item: await rejectOneLeave(req, itemId, req.body?.reason) });
  } catch (err) {
    handleError(res, `leaveRequests/${req.params.id}/reject`, err);
  }
});

// Yêu Cầu Bổ Sung (lib/infoRequest.js): người đang tới lượt duyệt hỏi thêm, nhân viên trả lời; đơn vẫn chờ đúng bước đó.
router.post('/leaveRequests/:id/request-info', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    res.json({ ok: true, item: await askOneLeave(req, itemId, req.body?.comment) });
  } catch (err) {
    handleError(res, `leaveRequests/${req.params.id}/request-info`, err);
  }
});
router.post('/leaveRequests/:id/supplement', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req);
    const profileList = await workPeople(req), flow = await loadLeaveFlow(users, profileList), profile = employeeProfile.findProfileByUsername(profileList, freshUser.username);
    const result = await leaveEffects.withLeaveLock(itemId, () => withLockedRecordForCollection('leaveRequests', itemId, (item) => {
      if (!profile || item.employeeCode !== profile.employeeCode) throw new HttpError(403, 'Bạn chỉ được bổ sung đơn của chính mình');
      if (item.status !== 'PENDING') throw new HttpError(409, 'Đơn nghỉ phép không còn ở trạng thái chờ duyệt');
      return { ...infoRequest.answer(item, req.body?.answer, attendance.nowVN()), updatedAt: attendance.nowVN() };
    }));
    const view = leaveView(result, freshUser, flow), asked = result.infoRequests.at(-1).by;
    await notifyLeave([...new Set([asked, ...(view.waitingUsernames || [])])], `${freshUser.name || freshUser.username} đã bổ sung đơn nghỉ`, result);
    res.json({ ok: true, item: view });
  } catch (err) {
    handleError(res, `leaveRequests/${req.params.id}/supplement`, err);
  }
});

// attendanceRecords: HR sửa tay 1 bản ghi công (máy chấm công lỗi/thiếu quẹt thẻ).
router.post('/attendanceRecords/:id/edit', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!freshUser.perms?.admin && !freshUser.perms?.hrAttendanceManage) throw new HttpError(403, 'Bạn không có quyền sửa bản ghi chấm công');
    // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung bình): TRƯỚC ĐÂY route này KHÔNG kiểm
    // kỳ lương đã Chốt/Công bố — HR vẫn sửa được giờ vào/ra/loại bản ghi của 1 ngày đã tính lương xong.
    // applyManualAttendanceEdit() KHÔNG cho đổi workDate (chỉ recordType/checkInTime/checkOutTime/note)
    // nên đọc workDate TRƯỚC khi vào khoá là an toàn (không có race đổi ngày công giữa lúc đọc và lúc ghi).
    const payrollPeriods = await getAllForCollection('payrollPeriods');
    const savedTypes = await getAppDataValue(leaveTypes.CONFIG_KEY);
    const settledOvertime = req.body?.recordType === 'OVERTIME' ? await queryOvertime({ statuses: ['SETTLED'], allowMissing: true }) : [];
    const profiles = await workPeople(req); let own = false;
    const result = await withLockedRecordForCollection('attendanceRecords', itemId, (item) => {
      own = attendance.assertMayEditOwn(freshUser, item.employeeCode, profiles);
      attendance.assertNoSettledOvertime(settledOvertime, item.employeeCode, item.workDate);
      const lockedPeriod = findLockedPayrollPeriodForDate(payrollPeriods, item.workDate);
      if (lockedPeriod) {
        throw new HttpError(409, `Ngày ${item.workDate} thuộc kỳ lương "${lockedPeriod.periodName}" đã ${lockedPeriod.status === 'PUBLISHED' ? 'CÔNG BỐ' : 'CHỐT'} — không thể sửa bản ghi công này nữa`);
      }
      return attendance.applyManualAttendanceEdit(item, req.body, freshUser.username, { [leaveTypes.CONFIG_KEY]: savedTypes });
    });
    if (own) await warnSelfEdit(req, req.allUsers, result.workDate, 'sửa bản ghi công');
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `attendanceRecords/${req.params.id}/edit`, err);
  }
});
router.post('/attendanceRecords/:id/delete', (req, res) => deleteAdminOnly(req, res, 'attendanceRecords'));

// leaveBalances: HR điều chỉnh tay (carry-over, quyết định riêng của công ty).
router.post('/leaveBalances/:id/adjust', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    if (!freshUser.perms?.admin && !freshUser.perms?.hrAttendanceManage) throw new HttpError(403, 'Bạn không có quyền điều chỉnh phép năm');
    const totalDays = Number(req.body?.totalDays);
    if (!Number.isFinite(totalDays) || totalDays < 0 || totalDays > 60) throw new HttpError(400, 'Tổng số ngày phép không hợp lệ');
    const policy = annualLeave.resolvePolicy(await getAppDataValue(annualLeave.CONFIG_KEY)), profiles = await workPeople(req); let own = false;
    const result = await withLockedRecordForCollection('leaveBalances', itemId, (item) => {
      own = attendance.assertMayEditOwn(freshUser, item.employeeCode, profiles, 'phép');
      if (item.totalDays !== totalDays) item.baseDays = policy.baseDays; // số mới theo quy định hiện hành: phần vượt phép cơ bản là thâm niên
      item.totalDays = totalDays;
      for (const [k, label] of [['extraDays', 'Số ngày cộng thêm'], ['carryDays', 'Phép năm trước chuyển sang'], ['priorUsed', 'Số ngày đã nghỉ trước khi dùng phần mềm']]) {
        if (req.body?.[k] === undefined || req.body[k] === null) continue;
        const n = Number(req.body[k]);
        if (req.body[k] === '' || !Number.isFinite(n) || n < 0 || n > 60) throw new HttpError(400, `${label} phải từ 0 đến 60`);
        item[k] = n;
      }
      item.updatedAt = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      return item;
    });
    if (own) await warnSelfEdit(req, req.allUsers, String(result.year), `sửa phép năm thành ${result.totalDays} ngày`);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `leaveBalances/${req.params.id}/adjust`, err);
  }
});
// Quỹ còn khai giờ nghỉ bù thì phải ghi 0 trước: xoá thẳng làm mất giờ nhân viên đã đăng ký, khôi phục lại có thể thành khai hai lần.
router.post('/leaveBalances/:id/delete', (req, res) => deleteWithGuard(req, res, 'leaveBalances', (freshUser, item) => {
  assertAdminForDelete(freshUser);
  if (item?.compOpening?.hours > 0) throw new HttpError(409, `Quỹ phép này đang khai ${item.compOpening.hours} giờ nghỉ bù còn tồn. Vui lòng up file ghi 0 ở cột Giờ Nghỉ Bù Còn Tồn trước khi xoá`);
}));

// PHÁT HIỆN mức Trung Bình (re-audit lần 5, #141): xem chú thích đầy đủ tại
// autoRejectShiftSwapsForRemovedRoster() (lib/attendance.js) — huỷ/xoá 1 dòng shiftRoster không hề dọn
// các shiftSwapRequests PENDING tham chiếu đúng dòng đó, đơn kẹt vĩnh viễn trong hàng chờ duyệt dù duyệt
// lên chắc chắn bị chặn. Dùng CHUNG cho cả route /cancel (dưới) lẫn /delete (thay deleteAdminOnly() cũ —
// phải tách route riêng để có itemId SAU KHI xoá thành công, cùng khuôn hrProcesses/:id/delete).
async function cleanupShiftSwapRequestsOnRosterRemoved(rosterId, actorUser, req, routeLabel) {
  try {
    const list = await getAllForCollection('shiftSwapRequests');
    const pending = (list || []).filter(s => s.requesterRosterId === rosterId && s.status === 'PENDING');
    for (const s of pending) {
      await withLockedRecordForCollection('shiftSwapRequests', s.id, (item) =>
        attendance.autoRejectShiftSwapsForRemovedRoster([item], rosterId, actorUser?.username)[0]);
      insertSystemLog({
        username: actorUser?.username || 'system', fullName: actorUser?.name || 'system', ipAddress: req?.ip || '',
        module: 'HR', actionType: 'AUTO_REJECT_SHIFT_SWAP', targetObject: String(s.id),
        description: `Tự từ chối yêu cầu đổi ca #${s.id} khi dòng phân ca #${rosterId} liên kết bị huỷ/xoá`,
        status: 'SUCCESS'
      }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (tự từ chối đổi ca mồ côi):', e.message));
    }
    return pending.length > 0;
  } catch (err) {
    console.error(`${routeLabel}: lỗi dọn shiftSwapRequests khi huỷ/xoá dòng phân ca:`, err.message);
    return false;
  }
}

// shiftRoster: Quản Lý Siêu Thị/HR huỷ 1 dòng phân ca.
router.post('/shiftRoster/:id/cancel', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('shiftRoster', itemId, (item) => {
      if (!freshUser.perms?.admin && !freshUser.perms?.hrAttendanceManage
        && !(freshUser.perms?.hrShiftRosterManage && item.storeCode === freshUser.dept)) {
        throw new HttpError(403, 'Bạn không có quyền huỷ lịch phân ca này');
      }
      return attendance.applyCancelRoster(item, freshUser.username);
    });
    await cleanupShiftSwapRequestsOnRosterRemoved(itemId, freshUser, req, `shiftRoster/${itemId}/cancel`);
    // Bỏ ca đã qua của chính mình là làm mất ngày đi muộn, vắng: vẫn cho, nhưng báo.
    if (result.workDate <= attendance.localDateStr(new Date()) && resolveEmployeeUsername(result.employeeCode, await workPeople(req)) === freshUser.username) await warnSelfEdit(req, req.allUsers, result.workDate, 'huỷ ca của mình');
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `shiftRoster/${req.params.id}/cancel`, err);
  }
});
router.post('/shiftRoster/:id/delete', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    await deleteRecordForCollection('shiftRoster', itemId, () => assertAdminForDelete(freshUser), { username: freshUser.username, name: freshUser.name });
    await cleanupShiftSwapRequestsOnRosterRemoved(itemId, freshUser, req, `shiftRoster/${itemId}/delete`);
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `shiftRoster/${req.params.id}/delete`, err);
  }
});

// shiftSwapRequests: Quản Lý Siêu Thị (đúng siêu thị của ca liên quan) hoặc HR duyệt/từ chối đổi ca.
// assertShiftSwapApprover() ĐÃ CHUYỂN sang lib/attendance.js (re-audit lần 7, mức Thấp —
// "approvalAggregator 3 luồng mới (uniform/shiftSwap) thiếu loại trừ tự-liên-quan") để
// lib/approvalAggregator.js tái dùng được — gọi qua attendance.assertShiftSwapApprover() ở 2 route
// bên dưới, hành vi giữ nguyên 100% (xem lịch sử vá đầy đủ tại định nghĩa hàm ở lib/attendance.js).

const loadSwapCtx = async (users) => attendanceFlow.context(await getAppDataValue(attendanceFlow.CONFIG_KEY), users);
const swapManagersOf = (item, profiles, ctx) => attendanceFlow.swapManagers(ctx.users.find(u => u.username === item.creator), ctx, resolveEmployeeUsername(item.targetEmployeeCode, profiles));
router.post('/shiftSwapRequests/:id/approve', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req), swapCtx = await loadSwapCtx(users);
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Trung bình — race TOCTOU): rosterList TRƯỚC ĐÂY được
    // đọc 1 LẦN duy nhất trước khi vào withLockedRecordForCollection('shiftSwapRequests', ...) — khoá đó
    // chỉ khoá ĐÚNG 1 dòng shiftSwapRequests theo id, không khoá gì theo targetEmployeeCode. 2 đơn đổi ca
    // KHÁC NHAU nhưng cùng chọn 1 targetEmployeeCode cho cùng ngày, duyệt gần như đồng thời, đều đọc cùng
    // 1 snapshot rosterList "chưa trùng lịch" trước khi cái nào kịp ghi -> cả 2 cùng gán ca cho người đó,
    // double-booking dù assertNoRosterConflict() đã tồn tại. Bọc toàn bộ chuỗi đọc-kiểm tra-ghi trong
    // withAppLock theo targetEmployeeCode (đọc peek KHÔNG khoá chỉ để lấy targetEmployeeCode — field này
    // không đổi sau khi tạo đơn nên an toàn dùng làm khoá trước khi vào lock thật) — cùng khuôn
    // labor_contract_activate/car_plate đã áp dụng cho các trường hợp tương tự.
    const swapRequestsPeek = await getAllForCollection('shiftSwapRequests');
    const peekItem = swapRequestsPeek.find(s => s.id === itemId);
    if (!peekItem) return res.status(404).json({ error: 'Không tìm thấy yêu cầu đổi ca' });
    let swapTargetUsername = null;
    const result = await withAppLock(`shift_target:${peekItem.targetEmployeeCode}`, async () => {
      const rosterList = await queryRoster({ ids: [peekItem.requesterRosterId], employeeCodes: [peekItem.targetEmployeeCode] });
      // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Cao): duyệt đổi ca TRƯỚC ĐÂY không đối chiếu lại
      // targetEmployeeCode với employeeProfiles — nếu người nhận ca đã NGHỈ VIỆC (offboarding) SAU khi
      // đơn được tạo nhưng TRƯỚC khi được duyệt, ca vẫn bị gán cho mã đó, khiến ca "biến mất" (không ai
      // đứng ca). Đối chiếu lại NGAY LÚC DUYỆT, không chỉ lúc tạo.
      const employeeProfiles = await workPeople(req);
      let updatedRosterId = null, updatedRosterPatch = null;
      const swapResult = await withLockedRecordForCollection('shiftSwapRequests', itemId, (item) => {
        const targetRoster = rosterList.find(r => r.id === item.requesterRosterId);
        attendance.assertShiftSwapApprover(freshUser, targetRoster, item.creator, resolveEmployeeUsername(item.targetEmployeeCode, employeeProfiles), swapManagersOf(item, employeeProfiles, swapCtx));
        const targetProfile = employeeProfiles.find(p => p.employeeCode === item.targetEmployeeCode);
        if (!targetProfile || targetProfile.status !== 'ACTIVE') {
          throw new HttpError(400, `Nhân viên nhận ca (mã "${item.targetEmployeeCode}") không còn đang hoạt động — không thể duyệt đổi ca này`);
        }
        const { updatedSwap, updatedRoster } = attendance.applyApproveShiftSwap(infoRequest.settle(item, freshUser, attendance.nowVN()), targetRoster, rosterList, freshUser.username, freshUser.name);
        updatedRosterId = updatedRoster.id; updatedRosterPatch = updatedRoster;
        return updatedSwap;
      });
      if (updatedRosterId) await withLockedRecordForCollection('shiftRoster', updatedRosterId, () => updatedRosterPatch);
      swapTargetUsername = resolveEmployeeUsername(swapResult.targetEmployeeCode, employeeProfiles);
      return swapResult;
    });
    await notifySwap([result.creator], 'Yêu cầu đổi ca đã được duyệt', `${freshUser.name || freshUser.username} đã duyệt`);
    await notifySwap([swapTargetUsername], 'Bạn vừa nhận một ca đổi', 'Xem ở Công & Phép → Của Tôi → Lịch Làm Việc');
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `shiftSwapRequests/${req.params.id}/approve`, err);
  }
});

const notifySwap = (usernames, title, message) => notifyUsers(usernames.filter(Boolean), 'LEAVE', title, message, '/hrAttendance').catch(e => console.error('⛔ Đổi Ca: không gửi được thông báo —', e.message));
router.post('/shiftSwapRequests/:id/request-info', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req), swapCtx = await loadSwapCtx(users);
    const peek = (await getAllForCollection('shiftSwapRequests')).find(s => s.id === itemId);
    const [rosterList, employeeProfiles] = await Promise.all([queryRoster({ ids: [peek?.requesterRosterId] }), workPeople(req)]);
    const result = await withLockedRecordForCollection('shiftSwapRequests', itemId, (item) => {
      attendance.assertShiftSwapApprover(freshUser, rosterList.find(r => r.id === item.requesterRosterId), item.creator, resolveEmployeeUsername(item.targetEmployeeCode, employeeProfiles), swapManagersOf(item, employeeProfiles, swapCtx));
      if (item.status !== 'PENDING') throw new HttpError(409, 'Yêu cầu đổi ca không còn ở trạng thái chờ duyệt');
      return { ...infoRequest.ask(item, freshUser, req.body?.comment, attendance.nowVN()), updatedAt: attendance.nowVN() };
    });
    await notifySwap([result.creator], 'Yêu cầu đổi ca cần bổ sung', infoRequest.openOf(result).comment);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `shiftSwapRequests/${req.params.id}/request-info`, err);
  }
});
router.post('/shiftSwapRequests/:id/supplement', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser } = await getFreshUser(req);
    const result = await withLockedRecordForCollection('shiftSwapRequests', itemId, (item) => {
      if (item.creator !== freshUser.username) throw new HttpError(403, 'Bạn chỉ được bổ sung yêu cầu của chính mình');
      if (item.status !== 'PENDING') throw new HttpError(409, 'Yêu cầu đổi ca không còn ở trạng thái chờ duyệt');
      return { ...infoRequest.answer(item, req.body?.answer, attendance.nowVN()), updatedAt: attendance.nowVN() };
    });
    await notifySwap([result.infoRequests.at(-1).by], `${freshUser.name || freshUser.username} đã bổ sung yêu cầu đổi ca`, result.infoRequests.at(-1).answer);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `shiftSwapRequests/${req.params.id}/supplement`, err);
  }
});

router.post('/shiftSwapRequests/:id/reject', async (req, res) => {
  const itemId = Number(req.params.id);
  if (!Number.isFinite(itemId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    const { freshUser, users } = await getFreshUser(req), swapCtx = await loadSwapCtx(users);
    const peek = (await getAllForCollection('shiftSwapRequests')).find(s => s.id === itemId);
    const [rosterList, employeeProfiles] = await Promise.all([
      queryRoster({ ids: [peek?.requesterRosterId] }),
      workPeople(req)
    ]);
    const result = await withLockedRecordForCollection('shiftSwapRequests', itemId, (item) => {
      const targetRoster = rosterList.find(r => r.id === item.requesterRosterId);
      attendance.assertShiftSwapApprover(freshUser, targetRoster, item.creator, resolveEmployeeUsername(item.targetEmployeeCode, employeeProfiles), swapManagersOf(item, employeeProfiles, swapCtx));
      const reason = String(req.body?.reason || '').trim();
      if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
      return attendance.applyRejectShiftSwap(item, freshUser.username, freshUser.name, reason);
    });
    await notifySwap([result.creator], 'Yêu cầu đổi ca bị từ chối', `Lý do: ${result.rejectReason}`);
    res.json({ ok: true, item: result });
  } catch (err) {
    handleError(res, `shiftSwapRequests/${req.params.id}/reject`, err);
  }
});
router.post('/shiftSwapRequests/:id/delete', (req, res) => deleteAdminOnly(req, res, 'shiftSwapRequests'));

module.exports = router;
// Export riêng cho test (tests/test-operation-danhmuc-dautu-units.js) — xác nhận route xoá
// operationStoreOpenings/operationRepairs LUÔN từ chối, không phụ thuộc quyền/trạng thái người gọi.
// Duyệt đơn nghỉ sinh từ giải trình công ngay trên bảng công (routes/attendanceBoard.js decide-month): cùng một đường xử lý với màn Đơn Nghỉ Phép.
module.exports.leaveDesk = {
  stamp: leaveStamp, reject: rejectOneLeave, ask: askOneLeave,
  approve: async (req, id, seen) => { const profileList = await workPeople(req); return approveOneLeave(req, id, {}, profileList, await loadLeaveFlow(req.allUsers, profileList), { seen, open: true }); }
};
module.exports.rejectOperationDelete = rejectOperationDelete;
module.exports.assertHrProcessDeletePermission = assertHrProcessDeletePermission;
