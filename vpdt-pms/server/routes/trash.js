// routes/trash.js — Thùng Rác: xem/khôi phục/xóa vĩnh viễn các hồ sơ đã bị admin xóa ở bất kỳ
// collection nào trong dbo.Records. Từ giờ "Xóa" ở mọi module nghiệp vụ (xem
// deleteRecordForCollection() ở lib/recordStore.js) không còn xóa thẳng nữa mà CHUYỂN vào
// dbo.TrashBin — route này là nơi DUY NHẤT thao tác với dữ liệu đã chuyển vào đó.
//
// Admin-only cho cả 3 hành động — khớp đúng phạm vi: chỉ Quản Trị Viên mới xóa được các hồ sơ này ngay
// từ đầu (xem assertAdminForDelete() ở routes/records.js), nên chỉ Quản Trị Viên mới cần/được xem lại
// Thùng Rác.
const express = require('express');
const router = express.Router();
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { HttpError } = require('../lib/httpErrors');
const { withPaymentLimitContext } = require('../lib/paymentLimitContext');
const { evaluatePaymentLimit } = require('../lib/paymentRules');
const { getTrashItems, getTrashItemCollection, restoreTrashItemWithFamily, permanentlyDeleteTrashItem, getAllForCollection, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const { consumeApprovalGrant } = require('../lib/approvalAuth');
const { insertSystemLog } = require('../lib/systemLogStore');
const recordActions = require('../lib/recordActions');
const { computeUniformCentralStock } = require('../lib/uniformCentralRegistration');

router.use(requireAuth, blockIfMustChangePassword);

function assertAdmin(user) {
  if (!user.perms?.admin) throw new HttpError(403, 'Chỉ Quản Trị Viên mới có quyền truy cập Thùng Rác');
}

// PHÁT HIỆN NGHIÊM TRỌNG (đợt audit chuyên sâu 12 cụm, 9/2026): assertAdmin() (chỉ cờ `admin`) từng là ĐỦ
// để xem/khôi phục/xoá vĩnh viễn TOÀN BỘ Thùng Rác, kể cả 5 collection cực nhạy cảm dưới đây — trong khi
// dữ liệu SỐNG của các collection này đã bị khoá theo ĐÚNG quyền chuyên biệt từ v23.28, KHÔNG còn admin tự
// bypass (xem canViewLaborContract() lib/recordViewScope.js:945, canViewFullProfile()
// lib/employeeProfile.js:380, canViewAllPayroll() lib/recordViewScope.js:1038). Một tài khoản chỉ có cờ
// `admin` (không có hrContractManage) xoá xong 1 HĐLĐ lại đọc được nguyên payload (lương cơ bản, lịch sử
// tăng lương ở amendments[]) qua GET /api/trash — bypass hoàn toàn luật đó, và restore còn trả nguyên item
// đó trong response. attendanceRecords CỐ Ý không có mặt trong map dưới đây — canViewAttendanceRecordsForUser()
// (lib/recordViewScope.js) bản thân đã cho phép `admin` xem (không thuộc nhóm "admin không tự bypass"
// như 4 collection còn lại), nên assertAdmin() ở trên là ĐỦ, giữ nguyên hành vi cũ cho collection này.
// LỖI ĐÃ VÁ (re-audit lần 5, mức Trung Bình — "Admin xoá+đọc lại dữ liệu riêng tư HR qua Thùng Rác"):
// 2 collection sau CÙNG LỚP LỖI với 4 collection ở trên nhưng bị bỏ sót khỏi map này — dữ liệu SỐNG của
// cả 2 đã khoá đúng, KHÔNG còn admin tự bypass (quyết định 11/2026 "mở rộng Nhân Sự"), nhưng Thùng Rác
// (chỉ gác đúng 1 lớp `admin`) vẫn cho 1 tài khoản CHỈ có cờ admin (không có nhanSuManage/hrViewAll/
// hrOnboardingManage/hrOffboardingManage) xoá rồi đọc lại NGUYÊN payload qua GET /api/trash:
//   - hrFeedback ("HCRC Đồng Hành"): canViewHrFeedback() (lib/recordViewScope.js) CHỈ cho nhanSuManage
//     (hoặc chính người hỏi) xem — đây là dữ liệu "RIÊNG TƯ theo đúng nghĩa hẹp nhất trong toàn hệ
//     thống" (câu hỏi/tâm sự cá nhân gửi riêng cho Nhân Sự, không có nhánh phòng ban nào khác thấy).
//   - hrProcesses (Onboarding/Offboarding): canViewHrProcess() CHỈ cho hrViewAll (hoặc
//     hrOnboardingManage/hrOffboardingManage đúng processType, hoặc creator/directManager/task-assignee
//     — không áp dụng được ở gate CẤP COLLECTION như Thùng Rác) xem TOÀN BỘ — chứa CCCD/SĐT/email/lý do
//     nghỉ việc của nhân viên.
const SENSITIVE_TRASH_COLLECTION_CHECKS = {
  laborContracts: (user) => !!user.perms?.hrContractManage,
  employeeProfiles: (user) => !!(user.perms?.hrProfileManage || user.perms?.hrProfileFullView || user.perms?.hrProfileEdit),
  payslips: (user) => !!(user.perms?.hrPayrollManage || user.perms?.hrPayrollApprove),
  payrollPeriods: (user) => !!(user.perms?.hrPayrollManage || user.perms?.hrPayrollApprove),
  hrFeedback: (user) => !!user.perms?.nhanSuManage,
  hrProcesses: (user) => !!(user.perms?.hrViewAll || user.perms?.hrOnboardingManage || user.perms?.hrOffboardingManage)
};

// Gọi SAU assertAdmin() — chỉ xiết THÊM cho 5 collection nhạy cảm, các collection khác giữ nguyên
// admin-only như trước.
function assertSensitiveTrashCollectionAllowed(user, collection) {
  const check = SENSITIVE_TRASH_COLLECTION_CHECKS[collection];
  if (check && !check(user)) {
    throw new HttpError(403, 'Bạn không có quyền quản lý riêng của dữ liệu nhân sự này (hrContractManage/hrProfileManage/hrPayrollManage/nhanSuManage/hrViewAll/hrOnboardingManage/hrOffboardingManage) nên không được thao tác với mục này trong Thùng Rác');
  }
}

function handleError(res, action, err) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(`Thùng Rác ${action} lỗi:`, err.message);
  res.status(500).json({ error: 'Không thể xử lý yêu cầu' });
}

// GET /api/trash?collection=xxx (collection tuỳ chọn, không truyền = liệt kê MỌI collection)
router.get('/', async (req, res) => {
  try {
    assertAdmin(req.freshUser);
    const collection = req.query.collection || null;
    if (collection) {
      assertSensitiveTrashCollectionAllowed(req.freshUser, collection);
      const items = await getTrashItems(collection);
      return res.json({ items });
    }
    // Không lọc theo 1 collection cụ thể -> liệt kê MỌI collection, nhưng phải TỰ LỌC BỚT các collection
    // nhạy cảm mà người gọi không đủ quyền chuyên biệt (xem SENSITIVE_TRASH_COLLECTION_CHECKS ở trên) —
    // không để lẫn vào danh sách chung "mọi collection".
    const items = await getTrashItems(null);
    const allowedItems = items.filter(it => {
      const check = SENSITIVE_TRASH_COLLECTION_CHECKS[it.collection];
      return !check || check(req.freshUser);
    });
    res.json({ items: allowedItems });
  } catch (err) {
    handleError(res, 'GET /', err);
  }
});

// POST /api/trash/:id/restore — khôi phục lại ĐÚNG Id/Collection gốc. Chặn (409) nếu Code đã bị 1 hồ
// sơ ĐANG HOẠT ĐỘNG khác dùng lại kể từ lúc xóa (xem restoreTrashItem() ở lib/recordStore.js) — không
// tự động đổi mã bên nào, để admin tự xử lý.
//
// docs/contracts: khi mục được khôi phục thuộc 1 "họ" (phiên bản/phụ lục), TỰ ĐỘNG cố khôi phục luôn
// mọi thành viên còn lại của họ đó đang còn trong Thùng Rác (đối xứng với việc XOÁ đã cascade cả họ
// vào Thùng Rác cùng lúc) — trước đây phải tự khôi phục từng phiên bản 1, dễ bỏ sót và để tài liệu
// hiện ra với lịch sử phiên bản bị đứt quãng. restoredFamilyMembers/familyRestoreErrors: best-effort,
// không làm hỏng lượt khôi phục mục CHÍNH nếu 1 thành viên phụ không khôi phục được (xem
// restoreTrashItemWithFamily() ở lib/recordStore.js).
router.post('/:id/restore', async (req, res) => {
  const trashId = Number(req.params.id);
  if (!Number.isFinite(trashId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    assertAdmin(req.freshUser);
    const collection = await getTrashItemCollection(trashId);
    if (collection) assertSensitiveTrashCollectionAllowed(req.freshUser, collection);
    let restore = () => restoreTrashItemWithFamily(trashId);
    // v33.66: siêu thị đã đăng ký lại kỳ đó rồi thì không khôi phục đăng ký cũ, mỗi siêu thị chỉ một đăng ký gốc trong một kỳ.
    if (collection === 'uniformRegistrations') {
      const old = (await getTrashItems('uniformRegistrations')).find(t => t.trashId === trashId)?.item;
      // Cùng khoá với lúc siêu thị gửi đăng ký (createValidation.js uniformRegistrations.getLockKey), để không có hai phiếu cùng chờ phân bổ.
      if (old) restore = () => withAppLock(`uniform_registration:${old.periodId}:${old.dept}`, async () => {
        if (require('../lib/uniformCentralRegistration').clashOnRestore(old, await getAllForCollection('uniformRegistrations'))) throw new HttpError(409, `Không khôi phục được: ${old.dept} đã có đăng ký khác trong kỳ này`);
        return restoreTrashItemWithFamily(trashId);
      });
    }
    // v33.44: khôi phục dòng hao hụt đồng phục (số âm) mà hàng đã cấp đi rồi thì kho trung tâm thành âm, nên chặn.
    const result = collection === 'uniformStockIns' ? await withAppLock('uniform_central_stock', async () => {
      const row = (await getTrashItems('uniformStockIns')).find(t => t.trashId === trashId)?.item;
      if (row?.qty < 0) {
        const [stockIns, regs] = await Promise.all([getAllForCollection('uniformStockIns'), getAllForCollection('uniformRegistrations')]);
        const left = computeUniformCentralStock(stockIns, regs).get(`${row.name}|||${row.size || ''}`)?.available || 0;
        if (left + row.qty < 0) throw new HttpError(409, `Không khôi phục được: kho trung tâm chỉ còn ${left} "${row.name}", dòng hao hụt này là ${-row.qty}`);
      }
      return restoreTrashItemWithFamily(trashId);
    }) : await restore();
    // v33.44: phiên bản cũ của tài liệu được khôi phục mà bản mới hơn đang phát hành thì ngừng phát hành bản cũ.
    if (result.collection === 'docs' && result.item) {
      try {
        for (const restored of [result.item, ...(result.restoredFamilyMembers || [])]) {
          const docs = await getAllForCollection('docs'), newer = restored.published && recordActions.newerPublished(restored, docs);
          if (newer) Object.assign(restored, await withLockedRecordForCollection('docs', restored.id, (item) => recordActions.supersedeDoc(req.freshUser, item, newer)));
        }
      } catch (e) { console.error(`${trashId}/restore: lỗi ngừng phát hành phiên bản cũ vừa khôi phục:`, e.message); }
    }
    // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "Thùng Rác khôi phục không đồng bộ lại liên kết chéo module"):
    // khôi phục 1 quy trình Nhân Sự (hrProcesses) không đồng bộ lại linkedTicketId trên các task với
    // itSupportTickets — xem chú thích đầy đủ tại resyncHrProcessLinkedTicketsOnRestore() (lib/
    // recordActions.js). Gỡ ngay sau khi khôi phục thành công, best-effort (lỗi ở bước này không làm
    // hỏng lượt khôi phục đã commit — chỉ log lại, cùng tinh thần mọi cleanup chéo collection khác).
    // v33.40: khôi phục đề nghị thanh toán mà nguồn đã có đề nghị khác, cộng lại vượt giá trị đã duyệt: đưa về
    // Nháp để phải gửi duyệt lại (và bị kiểm số tiền), không để hai đề nghị cùng được chi.
    if (result.collection === 'paymentRequests' && result.item) {
      try {
        result.item = await withPaymentLimitContext(result.item.id, ctx => withLockedRecordForCollection('paymentRequests', result.item.id, (item) => {
          const r = ctx && item.status !== 'PAID' && evaluatePaymentLimit(item, ctx.source, ctx.allPaymentRequests);
          if (r && r.kind === 'BLOCK' && r.over) { item.status = 'DRAFT'; item.currentStep = 0; item.history = []; }
          return item;
        }));
      } catch (e) {
        console.error(`${trashId}/restore: lỗi đối chiếu số tiền đề nghị thanh toán vừa khôi phục:`, e.message);
      }
    }
    if (result.collection === 'hrProcesses' && result.item) {
      try {
        const tickets = await getAllForCollection('itSupportTickets');
        result.item = await withLockedRecordForCollection('hrProcesses', result.item.id, (item) =>
          recordActions.resyncHrProcessLinkedTicketsOnRestore(item, tickets));
      } catch (e) {
        console.error(`${trashId}/restore: lỗi đồng bộ lại linkedTicketId sau khôi phục hrProcesses:`, e.message);
      }
    }
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu cụm "Hệ Thống/Admin/Cấu Hình", mức Thấp): khôi phục 1 hồ sơ từ
    // Thùng Rác KHÔNG để lại dấu vết nào ở Nhật ký hệ thống (client cũng không tự ghi) — 1 hồ sơ đã bị
    // xoá bỗng xuất hiện trở lại mà không ai truy được ai khôi phục, lúc nào. Ghi log SERVER-SIDE ngay
    // tại đây (fire-and-forget, không làm hỏng lượt khôi phục đã thành công nếu ghi log lỗi).
    insertSystemLog({
      username: req.freshUser?.username || req.user?.username, fullName: req.freshUser?.name || req.user?.username, ipAddress: req.ip,
      module: 'SYSTEM', actionType: 'TRASH_RESTORE',
      targetObject: `${result.collection}#${result.item?.id ?? trashId}`,
      description: `Khôi phục từ Thùng Rác: ${result.collection} [${result.item?.code || result.item?.title || result.item?.id || trashId}]`
        + (result.restoredFamilyMembers?.length ? ` (kèm ${result.restoredFamilyMembers.length} bản ghi cùng họ)` : '')
        + (result.familyRestoreErrors?.length ? ` — ${result.familyRestoreErrors.length} bản ghi cùng họ KHÔNG khôi phục được` : ''),
      status: result.familyRestoreErrors?.length ? 'WARNING' : 'SUCCESS'
    }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (khôi phục Thùng Rác):', e.message));
    res.json({
      ok: true, collection: result.collection, item: result.item,
      restoredFamilyMembers: result.restoredFamilyMembers,
      familyRestoreErrors: result.familyRestoreErrors
    });
  } catch (err) {
    handleError(res, `${trashId}/restore`, err);
  }
});

// DELETE /api/trash/:id — xóa vĩnh viễn, KHÔNG THỂ HOÀN TÁC. Bắt buộc "phiếu xác thực lại" giống hệt
// cơ chế duyệt (mật khẩu/OTP/PIN/vân tay tuỳ approverAuthLevel — xem routes/workflow.js
// APPROVAL_REAUTH_MODULES/consumeApprovalGrant() và withApprovalAuth() ở client) — khớp mức độ nghiêm
// trọng của 1 hành động không có đường lùi.
router.delete('/:id', async (req, res) => {
  const trashId = Number(req.params.id);
  if (!Number.isFinite(trashId)) return res.status(400).json({ error: 'id không hợp lệ' });
  try {
    assertAdmin(req.freshUser);
    const collection = await getTrashItemCollection(trashId);
    if (collection) assertSensitiveTrashCollectionAllowed(req.freshUser, collection);
    const level = req.freshUser.perms?.approverAuthLevel || 'NONE';
    if (level !== 'NONE' && !(await consumeApprovalGrant(req.freshUser.username))) {
      return res.status(403).json({ error: 'Cần xác thực lại (mật khẩu/OTP/PIN/vân tay) trước khi xóa vĩnh viễn' });
    }
    const deleted = await permanentlyDeleteTrashItem(trashId);
    // LỖI ĐÃ VÁ (đợt audit chuyên sâu 9/2026, cụm Hệ Thống/Admin/Cấu Hình, mức Cao): xoá VĨNH VIỄN
    // (không có đường lùi, khác restore ở trên đã có log từ trước) TRƯỚC ĐÂY không ghi Nhật Ký Hệ Thống
    // ở server — chỉ có log phía CLIENT (dễ bỏ qua/không đáng tin, và chỉ ghi "id=<trashId>" trơ trụi,
    // không rõ collection/mã hồ sơ). Ghi log SERVER-SIDE ngay tại đây, mô tả bao gồm collection + mã hồ
    // sơ (deleted.code/originalId, từ permanentlyDeleteTrashItem() trả về) — cùng khuôn TRASH_RESTORE ở
    // trên (fire-and-forget, không làm hỏng lượt xoá đã thành công nếu ghi log lỗi).
    insertSystemLog({
      username: req.freshUser?.username || req.user?.username, fullName: req.freshUser?.name || req.user?.username, ipAddress: req.ip,
      module: 'SYSTEM', actionType: 'TRASH_PERMANENT_DELETE',
      targetObject: `${deleted.collection}#${deleted.originalId}`,
      description: `Xoá VĨNH VIỄN khỏi Thùng Rác: ${deleted.collection} [${deleted.code || deleted.title || deleted.originalId}] (trashId=${trashId})`,
      status: 'SUCCESS'
    }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (xoá vĩnh viễn Thùng Rác):', e.message));
    res.json({ ok: true });
  } catch (err) {
    handleError(res, `${trashId}/delete`, err);
  }
});

module.exports = router;
