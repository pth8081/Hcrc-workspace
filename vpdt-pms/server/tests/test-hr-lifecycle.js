// server/tests/test-hr-lifecycle.js
//
// Regression test cho "Nhân Sự > Onboarding / Offboarding" v2 — mô hình quy trình có checklist theo
// giai đoạn (collection DUY NHẤT DB.hrProcesses, mỗi bản ghi tự chứa tasks[]/attachments[]/history[],
// checklist tự sinh từ danh mục admin-config DB.hrTaskTemplates lúc tạo — xem lib/createValidation.js/
// lib/recordActions.js/lib/recordViewScope.js). Thay hẳn bản v1 (2 collection hrOnboardingRequests/
// hrOffboardingRequests, "1 yêu cầu = 1 ticket Hỗ Trợ IT") — mirror ĐÚNG khuôn cầu nối Hỗ Trợ IT cũ
// nhưng chuyển sang "1 task nhãn IT = 1 ticket tuỳ chọn" (createItTicketForHrTask()/
// applyItTicketCompletionToHrProcessTask()) — KHÔNG BAO GIỜ tự tạo/khoá DB.users, IT vẫn tự tay xử lý
// NGOÀI hệ thống này rồi xác nhận hoàn thành ngược lại đây.
//
// Quyền tạo/quản lý quy trình: hrOnboardingManage/hrOffboardingManage (theo đúng processType) hoặc
// admin — TÁCH RIÊNG khỏi hrTaskTemplateManage (chỉ quản lý danh mục checklist chuẩn) và hrViewAll (chỉ
// xem toàn bộ, không được thao tác).
//
// Dùng chung testHarness.js (mirror ĐÚNG lib/createValidation.js/lib/recordActions.js/
// lib/recordViewScope.js thật, không tự đoán lại luật nghiệp vụ) — cùng khuôn test-hr-feedback.js.
//
// Chạy: node server/tests/test-hr-lifecycle.js
const {
  startStaticServer, createMockState, createDispatcher, launchPage, createRunner,
  buildOrgChartFixture,
  assert, assertEqual, assertIncludes
} = require('./testHarness');

const PORT = 8987;

const HR1 = { username: 'hr1', name: 'Chuyên Viên Nhân Sự', dept: 'Phòng Nhân Sự', perms: { hrOnboardingManage: true, hrOffboardingManage: true }, active: true };
// Cùng phòng Nhân Sự nhưng KHÔNG có quyền quản lý -> dùng để kiểm tra gác quyền phía SERVER (không chỉ ẩn ở UI).
const HR_NOPERM = { username: 'hr2', name: 'Nhân Viên Nhân Sự Khác', dept: 'Phòng Nhân Sự', perms: {}, active: true };
// hrViewAll: true — chỉ được XEM toàn bộ quy trình để theo dõi tiến độ, KHÔNG được thao tác task/huỷ quy
// trình (LỖI ĐÃ VÁ, rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao: TRƯỚC ĐÂY hrViewAll bypass CẢ thao
// tác ghi y hệt admin — đã tách ra hrProcessManage riêng, xem HR_PROCESS_MANAGER bên dưới).
const HR_VIEWER = { username: 'hr.viewer', name: 'Trưởng Phòng Nhân Sự (chỉ xem)', dept: 'Phòng Nhân Sự', perms: { hrViewAll: true }, active: true };
// hrOnboardingProcessManage/hrOffboardingProcessManage: true — Toàn Quyền Thao Tác Quy Trình (quyền GHI
// mới, tách ra khỏi hrViewAll ở đợt vá lỗi trên) — hoàn thành/bỏ qua BẤT KỲ task nào + huỷ/giao lại/chỉ
// định người kế nhiệm của MỌI quy trình ĐÚNG LOẠI processType của mình, không cần đúng
// hrOnboardingManage/hrOffboardingManage. ĐỔI (11/2026, lượt phản hồi 2 — theo yêu cầu người dùng "tách
// Onboarding/Offboarding thành 2 nhóm quyền riêng vì người dùng khác nhau là bộ phận Tuyển Dụng và bộ
// phận Nhân Sự"): hrProcessManage CŨ (gộp cả 2 loại) đã XOÁ HẲN — thay bằng 2 fixture TÁCH RIÊNG dưới
// đây, mỗi cái chỉ hiệu lực ĐÚNG 1 loại processType (xem 2 test mới "...TÁCH ĐÚNG theo processType" xác
// nhận cách ly, không còn rơi về hành vi gộp cũ).
const HR_ONBOARDING_PROCESS_MANAGER = { username: 'hr.procmgr.on', name: 'Điều Phối Toàn Quyền Quy Trình Onboarding', dept: 'Phòng Nhân Sự', perms: { hrOnboardingProcessManage: true }, active: true };
const HR_OFFBOARDING_PROCESS_MANAGER = { username: 'hr.procmgr.off', name: 'Điều Phối Toàn Quyền Quy Trình Offboarding', dept: 'Phòng Nhân Sự', perms: { hrOffboardingProcessManage: true }, active: true };
// Nhân viên RIÊNG cho 2 test cách ly processType ngay dưới (không dùng chung EMP/offboardId — tránh đụng
// state mà các test khác ở dưới còn phụ thuộc vào offboardId).
const EMP_ISO = { username: 'nv.cachly', name: 'Đỗ Thị Cách Ly', dept: 'Phòng Kế Toán', jobTitle: 'Nhân viên', perms: {}, active: true };
// hrTaskTemplateManage: true — chỉ được sửa danh mục checklist chuẩn, KHÔNG được tạo/quản lý quy trình.
const HR_TEMPLATE_ADMIN = { username: 'hr.tpl', name: 'Quản Lý Checklist Mẫu', dept: 'Phòng Nhân Sự', perms: { hrTaskTemplateManage: true }, active: true };
const IT1 = { username: 'it1', name: 'Nhân Viên IT', dept: 'Phòng CNTT', perms: { itManage: true }, active: true };
const FIN1 = { username: 'fin1', name: 'Nhân Viên Tài Chính', dept: 'Phòng Kế Toán', perms: { paymentManage: true }, active: true };
// Trưởng phòng làm "Quản lý trực tiếp" cho EMP — không có bất kỳ quyền phẳng nào khác.
const MANAGER1 = { username: 'mgr1', name: 'Trưởng Phòng Kế Toán', dept: 'Phòng Kế Toán', perms: {}, active: true };
// Nhân viên ĐANG active — nguồn tra cứu cho Offboarding (employeeUsername).
const EMP = { username: 'nv.ketoan', name: 'Nguyễn Văn Kế Toán', dept: 'Phòng Kế Toán', jobTitle: 'Nhân viên', email: 'ketoan@company.com', perms: {}, active: true };
const ADMIN = { username: 'admin', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', perms: { admin: true }, active: true, totpEnabled: true };
// 11/2026: dùng để test nhánh "CÓ" của canViewLinkedProfile() (hrProfileManage/hrProfileFullView/
// hrProfileEdit) — TRƯỚC ĐÂY test này login bằng ADMIN vì canViewLinkedProfile() còn bypass admin;
// nhánh bypass đó đã bị bỏ (xem module-hrlifecycle.js) nên phải có 1 tài khoản được cấp quyền THẬT.
// Cần CẢ hrOnboardingManage + hrOffboardingManage để canViewHrProcess() cho xem được cả 2 quy trình
// test (Onboarding NV0001 + Offboarding), không liên quan gì tới canViewLinkedProfile() đang test.
const HR_PROFILE_VIEWER = { username: 'hr.profileview', name: 'Nhân Sự Có Quyền Xem Hồ Sơ', dept: 'Phòng Nhân Sự', perms: { hrOnboardingManage: true, hrOffboardingManage: true, hrProfileFullView: true }, active: true };
// Đợt 4 (vá gap #1 Phần B, mục A.6 tài liệu thiết kế) — SUP_MGR đang là managerUsername của SUP_REPORT
// (còn active) -> Offboarding của SUP_MGR phải bị chặn tự động Hoàn Tất cho tới khi chỉ định người kế
// nhiệm. SUP_SUCCESSOR dùng làm người kế nhiệm hợp lệ.
const SUP_MGR = { username: 'nv.suptruong', name: 'Nguyễn Văn Trưởng Nhóm', dept: 'Phòng Kế Toán', jobTitle: 'Chuyên viên', email: 'suptruong@company.com', perms: {}, active: true };
const SUP_REPORT = { username: 'nv.baocao', name: 'Trần Thị Báo Cáo', dept: 'Phòng Kế Toán', jobTitle: 'Nhân viên', perms: {}, active: true, managerUsername: 'nv.suptruong' };
const SUP_SUCCESSOR = { username: 'nv.kenhiem', name: 'Lê Văn Kế Nhiệm', dept: 'Phòng Kế Toán', jobTitle: 'Chuyên viên', perms: {}, active: true };
// 2 nhân viên RIÊNG cho đợt test "OFFBOARDING bỏ chặn thiếu Phụ Trách" (12/2026) — không dùng chung
// offboardId để không đụng state các test khác còn phụ thuộc.
const EMP_OFFB_PARTIAL = { username: 'nv.gaprut1', name: 'Phạm Văn Gấp Rút', dept: 'Phòng Kế Toán', jobTitle: 'Nhân viên', perms: {}, active: true };
const EMP_OFFB_INVALID = { username: 'nv.gaprut2', name: 'Trần Thị Gấp Rút', dept: 'Phòng Kế Toán', jobTitle: 'Nhân viên', perms: {}, active: true };

// Danh mục checklist chuẩn tối giản — 1 việc/giai đoạn/loại, đủ để kiểm tra auto-generate + due-date +
// department gating + auto-progress qua từng giai đoạn mà không cần chép lại nguyên 28 dòng defaults.js.
const ONB_TEMPLATES = [
  { id: 1, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Chuẩn bị máy tính', department: 'IT', dueDaysOffset: -3, isRequired: true, displayOrder: 1, isActive: true },
  { id: 2, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Ký hợp đồng lao động', department: 'HR', dueDaysOffset: 0, isRequired: true, displayOrder: 2, isActive: true },
  { id: 3, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Giới thiệu quản lý trực tiếp', department: 'MANAGER', dueDaysOffset: 0, isRequired: false, displayOrder: 3, isActive: true },
  { id: 4, processType: 'ONBOARDING', stage: 'TRAINING', taskName: 'Đào tạo hội nhập', department: 'HR', dueDaysOffset: 7, isRequired: true, displayOrder: 4, isActive: true },
  { id: 5, processType: 'ONBOARDING', stage: 'PROBATION_REVIEW', taskName: 'Đánh giá kết thúc thử việc', department: 'MANAGER', dueDaysOffset: 60, isRequired: true, displayOrder: 5, isActive: true },
  // isActive=false — KHÔNG được sinh vào tasks[] của bất kỳ quy trình mới nào.
  { id: 6, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Việc đã tắt trong danh mục', department: 'HR', dueDaysOffset: 0, isRequired: true, displayOrder: 6, isActive: false }
];
const OFFB_TEMPLATES = [
  { id: 7, processType: 'OFFBOARDING', stage: 'NOTICE', taskName: 'Thông báo cho phòng ban', department: 'HR', dueDaysOffset: 0, isRequired: true, displayOrder: 1, isActive: true },
  { id: 8, processType: 'OFFBOARDING', stage: 'HANDOVER', taskName: 'Bàn giao công việc', department: 'MANAGER', dueDaysOffset: -2, isRequired: true, displayOrder: 2, isActive: true },
  { id: 9, processType: 'OFFBOARDING', stage: 'ASSET_REVOKE', taskName: 'Thu hồi thiết bị + khoá tài khoản', department: 'IT', dueDaysOffset: 0, isRequired: true, displayOrder: 3, isActive: true },
  { id: 10, processType: 'OFFBOARDING', stage: 'SETTLEMENT', taskName: 'Quyết toán lương/BHXH', department: 'FINANCE', dueDaysOffset: 5, isRequired: true, displayOrder: 4, isActive: true },
  { id: 11, processType: 'OFFBOARDING', stage: 'EXIT_INTERVIEW', taskName: 'Phỏng vấn nghỉ việc', department: 'HR', dueDaysOffset: 3, isRequired: false, displayOrder: 5, isActive: true }
];

const state = createMockState({
  depts: ['Phòng Nhân Sự', 'Phòng CNTT', 'Phòng Kế Toán', 'Ban Giám Đốc'],
  stores: ['Siêu Thị A'],
  jobTitles: ['Nhân viên', 'Chuyên viên'],
  storeJobTitles: [{ label: 'Nhân viên bán hàng' }],
  users: [HR1, HR_NOPERM, HR_VIEWER, HR_ONBOARDING_PROCESS_MANAGER, HR_OFFBOARDING_PROCESS_MANAGER, HR_TEMPLATE_ADMIN, IT1, FIN1, MANAGER1, EMP, EMP_ISO, ADMIN, HR_PROFILE_VIEWER, SUP_MGR, SUP_REPORT, SUP_SUCCESSOR, EMP_OFFB_PARTIAL, EMP_OFFB_INVALID],
  hrTaskTemplates: [...ONB_TEMPLATES, ...OFFB_TEMPLATES],
  // orgChartVersions — (11/2026, Onboarding Phòng Ban/Chức Danh ĐỔI SANG lấy từ Cơ Cấu Tổ Chức, hard-block
  // nếu không khớp vị trí thật — xem lib/createValidation.js) — 2 cặp dept/jobTitle DUY NHẤT file này
  // thật sự dùng để TẠO Onboarding (onboardHoPayload() mặc định + override STORE ở test "thiếu Email").
  orgChartVersions: [buildOrgChartFixture([
    { dept: 'Phòng Kế Toán', jobTitle: 'Nhân viên' },
    { dept: 'Siêu Thị A', jobTitle: 'Nhân viên bán hàng' }
  ])]
});

async function loginAs(page, user) {
  await page.evaluate(async (u) => {
    window.__resetCapture();
    await proceedAfterAuth(u);
  }, user);
}

function onboardHoPayload(overrides) {
  return Object.assign({
    processType: 'ONBOARDING',
    employeeCode: 'NV0001', fullName: 'Trần Văn Mới',
    employeePosType: 'HO', employeeDept: 'Phòng Kế Toán', employeeJobTitle: 'Nhân viên',
    email: '', phone: '0912345678', startDate: '2026-09-15', directManagerUsername: 'mgr1', note: ''
  }, overrides || {});
}

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner();
  const directDispatch = createDispatcher(state); // đọc lại GET /api/data theo ĐÚNG view-scope của 1 user cụ thể, không cần đổi currentUser của trang.

  let onboardId = null, offboardId = null, itTaskId = null, itTicketId = null;

  try {
    // ===================== LỖI ĐÃ VÁ (báo cáo người dùng 10/2026): ô "Quản Lý Trực Tiếp" (Onboarding)
    // trống ở lần bấm ĐẦU TIÊN trong phiên =====================
    // showHrCreateForm('OFFBOARDING') gọi populateSystemUsersDatalist() nhưng nhánh 'ONBOARDING' trước
    // đây thì KHÔNG — vì #systemUsersDatalist dùng CHUNG cho toàn hệ thống (nhiều module khác cũng tự
    // nạp), lỗi chỉ lộ ra đúng khi đây là module ĐẦU TIÊN trong phiên chạm tới nó — mirror đúng tình
    // huống đó: đăng nhập XONG là mở ngay "+ Tạo Onboarding" (không qua bất kỳ màn nào khác trước).
    await run.run('Mở "+ Tạo Onboarding" NGAY sau đăng nhập -> ô "Quản Lý Trực Tiếp" phải có sẵn gợi ý (không cần thao tác gì khác trước)', async () => {
      await loginAs(page, HR1);
      await page.evaluate(() => { switchTab('hrLifecycle'); });
      const itemCount = await page.evaluate(() => {
        showHrCreateForm('ONBOARDING');
        return (document.getElementById('systemUsersDatalist')._sddItems || []).length;
      });
      const expected = state.users.filter(u => u.active !== false).length;
      assertEqual(itemCount, expected, `#systemUsersDatalist phải có đủ ${expected} người dùng ngay lần đầu mở form Onboarding, không cần thao tác nào khác trước`);
    });

    // ===================== TẠO QUY TRÌNH — ONBOARDING =====================

    await run.run('Không có hrOnboardingManage -> tạo quy trình Onboarding bị chặn ở SERVER (403)', async () => {
      await loginAs(page, HR_NOPERM);
      const err = await page.evaluate(async (payload) => {
        try { await callCreateAction('hrProcesses', payload); return null; }
        catch (e) { return e.message; }
      }, onboardHoPayload());
      assertIncludes(err, 'không có quyền tạo quy trình Onboarding', 'Phải báo đúng lỗi thiếu quyền');
    });

    await run.run('hrViewAll (chỉ xem) -> vẫn KHÔNG tạo được quy trình (view-only, không phải quản lý)', async () => {
      await loginAs(page, HR_VIEWER);
      const err = await page.evaluate(async (payload) => {
        try { await callCreateAction('hrProcesses', payload); return null; }
        catch (e) { return e.message; }
      }, onboardHoPayload());
      assertIncludes(err, 'không có quyền tạo quy trình Onboarding', 'hrViewAll không phải quyền quản lý -> vẫn phải bị chặn');
      await loginAs(page, HR1);
    });

    await run.run('Onboarding STORE thiếu Email -> 400 (bắt buộc với nhân viên Siêu Thị)', async () => {
      const err = await page.evaluate(async (payload) => {
        try { await callCreateAction('hrProcesses', payload); return null; }
        catch (e) { return e.message; }
      }, onboardHoPayload({ employeePosType: 'STORE', employeeDept: 'Siêu Thị A', employeeJobTitle: 'Nhân viên bán hàng', email: '' }));
      assertIncludes(err, 'bắt buộc phải nhập Email', 'Phải chặn thiếu email cho nhân viên Siêu Thị');
    });

    await run.run('Onboarding HO -> tạo thành công, tự sinh đúng 5 task ĐANG BẬT (bỏ qua task isActive=false), đúng dueDate/department/stage, giai đoạn đầu = PRE_BOARDING', async () => {
      const item = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item, onboardHoPayload());
      onboardId = item.id;
      assertEqual(item.status, 'IN_PROGRESS', 'Trạng thái khởi tạo phải là IN_PROGRESS');
      assertEqual(item.stage, 'PRE_BOARDING', 'Giai đoạn khởi tạo phải là PRE_BOARDING (giai đoạn đầu tiên)');
      assertEqual(item.creator, HR1.username, 'creator phải là người vừa tạo (HR1)');
      assertEqual(item.directManagerUsername, MANAGER1.username, 'directManagerUsername phải khớp người được chọn làm Quản lý trực tiếp');
      assertEqual(item.tasks.length, 5, 'Chỉ 5 task ĐANG BẬT (isActive!==false) được sinh ra, bỏ qua task đã tắt trong danh mục');
      assert(!item.tasks.some(t => t.taskName === 'Việc đã tắt trong danh mục'), 'Task đã tắt (isActive:false) KHÔNG được xuất hiện trong checklist');
      const itTask = item.tasks.find(t => t.taskName === 'Chuẩn bị máy tính');
      assertEqual(itTask.department, 'IT', 'department phải khớp đúng danh mục');
      assertEqual(itTask.dueDate, '2026-09-12', 'dueDate = startDate + dueDaysOffset (-3 ngày) phải đúng');
      assertEqual(itTask.status, 'PENDING', 'Task mới sinh phải ở trạng thái PENDING');
      itTaskId = itTask.taskId;
    });

    // ===================== "Gán Phụ Trách Cho Từng Việc Bắt Buộc" lúc Tạo (11/2026, yêu cầu người dùng:
    // "nếu không gán ai thì không ai được nhận email và yêu cầu phải gán người mới chạy tiếp") =====================
    // ONB_TEMPLATES bắt buộc (isRequired!==false, isActive): id1 (IT, "Chuẩn bị máy tính"), id2 (HR, "Ký
    // hợp đồng lao động"), id4 (HR, "Đào tạo hội nhập"), id5 (MANAGER, "Đánh giá kết thúc thử việc"). id3
    // (MANAGER, "Giới thiệu quản lý trực tiếp") KHÔNG bắt buộc -> không cần có mặt trong taskAssignments.
    await run.run('Tạo Onboarding KÈM taskAssignments nhưng THIẾU 1 việc bắt buộc -> 400, không tạo được', async () => {
      const err = await page.evaluate(async (payload) => {
        try { await callCreateAction('hrProcesses', payload); return null; }
        catch (e) { return e.message; }
      }, onboardHoPayload({ employeeCode: 'NV0005', fullName: 'Đỗ Thị Thiếu Gán', taskAssignments: { 1: 'it1', 2: 'hr1', 4: 'hr1' } }));
      assertIncludes(err, 'Đánh giá kết thúc thử việc', 'Phải báo rõ tên việc bắt buộc còn thiếu người phụ trách');
    });

    await run.run('Tạo Onboarding KÈM taskAssignments có 1 username KHÔNG hợp lệ (không tồn tại) -> 400', async () => {
      const err = await page.evaluate(async (payload) => {
        try { await callCreateAction('hrProcesses', payload); return null; }
        catch (e) { return e.message; }
      }, onboardHoPayload({ employeeCode: 'NV0005', fullName: 'Đỗ Thị Thiếu Gán', taskAssignments: { 1: 'it1', 2: 'hr1', 4: 'hr1', 5: 'khong-ton-tai' } }));
      assertIncludes(err, 'không hợp lệ', 'Phải báo người phụ trách không hợp lệ');
    });

    let gatedOnboardId = null, gatedRequiredTaskId = null;
    await run.run('Tạo Onboarding KÈM taskAssignments ĐẦY ĐỦ cho mọi việc bắt buộc -> thành công, đúng assignedToUsername, item.requireTaskAssignment=true', async () => {
      const item = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item,
        onboardHoPayload({ employeeCode: 'NV0005', fullName: 'Đỗ Thị Đủ Gán', taskAssignments: { 1: 'it1', 2: 'hr1', 4: 'hr1', 5: 'mgr1' } }));
      gatedOnboardId = item.id;
      assertEqual(item.requireTaskAssignment, true, 'Quy trình tạo kèm taskAssignments phải được đánh dấu requireTaskAssignment=true');
      const itTask2 = item.tasks.find(t => t.templateId === 1);
      assertEqual(itTask2.assignedToUsername, 'it1', 'Task "Chuẩn bị máy tính" phải được gán đúng it1 ngay lúc tạo');
      assertEqual(itTask2.assignedToName, 'Nhân Viên IT', 'assignedToName phải điền đúng theo hồ sơ user');
      const nonRequiredTask = item.tasks.find(t => t.templateId === 3);
      assertEqual(nonRequiredTask.assignedToUsername, null, 'Việc KHÔNG bắt buộc (không có trong taskAssignments) vẫn giữ assignedToUsername=null, không bị ép gán');
      gatedRequiredTaskId = item.tasks.find(t => t.templateId === 5).taskId; // "Đánh giá kết thúc thử việc" — MANAGER, do mgr1 phụ trách.
    });

    await run.run('Quy trình CŨ (tạo KHÔNG kèm taskAssignments, VD onboardId) KHÔNG có cờ requireTaskAssignment -> không hồi tố, Hoàn Thành việc bắt buộc chưa gán vẫn được như trước', async () => {
      // Đọc thẳng qua directDispatch('GET', '/api/data', ...) (đọc SỐNG từ state server mô phỏng) thay vì
      // DB.hrProcesses phía client — DB.hrProcesses chỉ được nạp lại mỗi lần loginAs() gọi initDatabase(),
      // CHƯA chắc đã có onboardId tại đúng thời điểm này trong chuỗi test (không liên quan gì tới tính
      // năng đang kiểm tra, chỉ là giới hạn của mốc đồng bộ dữ liệu phía client).
      const res = await directDispatch('GET', '/api/data', null, HR1.username);
      const oldItem = (res.body.hrProcesses || []).find(p => p.id === onboardId);
      assert(!!oldItem, 'Phải tìm thấy quy trình onboardId qua GET /api/data');
      assert(!oldItem.requireTaskAssignment, 'Quy trình tạo trước khi có tính năng này KHÔNG được có cờ requireTaskAssignment');
    });

    await run.run('Quy trình MỚI (requireTaskAssignment=true): "✓ Hoàn thành" việc bắt buộc ĐANG có người phụ trách -> vẫn thành công bình thường', async () => {
      await loginAs(page, IT1);
      const result = await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'complete-task', { taskId: args.taskId }),
        { id: gatedOnboardId, taskId: (await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id).tasks.find(t => t.templateId === 1).taskId, gatedOnboardId)) });
      assertEqual(result.item.tasks.find(t => t.templateId === 1).status, 'DONE', 'it1 đã được gán sẵn lúc tạo -> hoàn thành bình thường');
      await loginAs(page, HR1);
    });

    await run.run('Quy trình MỚI (requireTaskAssignment=true): "✓ Hoàn thành" việc bắt buộc sau khi bị "✕ Bỏ gán" (reassign về null) -> 400, chặn lại', async () => {
      // HR1 (creator, canManageHrProcess=true) thực hiện reassign-task — mirror đúng quyền thật của nút
      // "✕ Bỏ gán"/ô Phụ Trách (chỉ hiện cho canManage, xem reassignSelect ở module-hrlifecycle.js).
      await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'reassign-task', { taskId: args.taskId, assignedToUsername: null }),
        { id: gatedOnboardId, taskId: gatedRequiredTaskId });
      // Việc nhãn MANAGER chưa gán riêng vẫn canActOnHrTask()=true cho ĐÚNG directManagerUsername (mgr1,
      // xem canActOnHrTask() lib/recordActions.js) — phải đăng nhập mgr1 mới qua được lớp quyền đó để
      // chạm tới gate requireTaskAssignment MỚI đang test (HR1 sẽ bị chặn 403 TRƯỚC đó, không phải lỗi
      // đang cần xác nhận ở đây).
      await loginAs(page, MANAGER1);
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'complete-task', { taskId: args.taskId }); return null; }
        catch (e) { return e.message; }
      }, { id: gatedOnboardId, taskId: gatedRequiredTaskId });
      assertIncludes(err, 'chưa được gán người phụ trách cụ thể', 'Phải chặn Hoàn thành khi việc bắt buộc của quy trình MỚI không còn người phụ trách');
      await loginAs(page, HR1);
      // Gán lại đúng người cũ (mgr1) để không ảnh hưởng tới các test sau dùng chung gatedOnboardId.
      await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'reassign-task', { taskId: args.taskId, assignedToUsername: 'mgr1' }),
        { id: gatedOnboardId, taskId: gatedRequiredTaskId });
    });

    // ===================== TẠO QUY TRÌNH — OFFBOARDING =====================

    await run.run('Offboarding: tên đăng nhập không tồn tại -> 400', async () => {
      const err = await page.evaluate(async () => {
        try { await callCreateAction('hrProcesses', { processType: 'OFFBOARDING', employeeUsername: 'khong-ton-tai', lastWorkingDate: '2026-09-30' }); return null; }
        catch (e) { return e.message; }
      });
      assertIncludes(err, 'Không tìm thấy tài khoản nhân viên này', 'Phải báo lỗi không tìm thấy tài khoản');
    });

    await run.run('Offboarding: thiếu Ngày nghỉ việc -> 400', async () => {
      const err = await page.evaluate(async () => {
        try { await callCreateAction('hrProcesses', { processType: 'OFFBOARDING', employeeUsername: 'nv.ketoan' }); return null; }
        catch (e) { return e.message; }
      });
      assertIncludes(err, 'Ngày nghỉ việc', 'Phải chặn thiếu Ngày nghỉ việc');
    });

    await run.run('Offboarding: đủ điều kiện -> tạo thành công, snapshot đúng tên/dept/chức danh/email từ DB.users, tự sinh đúng 5 task theo lastWorkingDate làm mốc', async () => {
      const item = await page.evaluate(async () => (await callCreateAction('hrProcesses', {
        processType: 'OFFBOARDING', employeeUsername: 'nv.ketoan', lastWorkingDate: '2026-09-30', reason: 'Nghỉ việc theo nguyện vọng cá nhân'
      })).item);
      offboardId = item.id;
      assertEqual(item.status, 'IN_PROGRESS', 'Trạng thái khởi tạo phải là IN_PROGRESS');
      assertEqual(item.stage, 'NOTICE', 'Giai đoạn khởi tạo phải là NOTICE (giai đoạn đầu tiên)');
      assertEqual(item.fullName, EMP.name, 'Phải snapshot đúng tên nhân viên');
      assertEqual(item.employeeDept, EMP.dept, 'Phải snapshot đúng phòng ban nhân viên');
      assertEqual(item.employeeJobTitle, EMP.jobTitle, 'Phải snapshot đúng chức danh nhân viên');
      assertEqual(item.email, EMP.email, 'Phải snapshot đúng email nhân viên');
      assertEqual(item.tasks.length, 5, 'Phải sinh đúng 5 task OFFBOARDING đang bật');
      const financeTask = item.tasks.find(t => t.taskName === 'Quyết toán lương/BHXH');
      assertEqual(financeTask.dueDate, '2026-10-05', 'dueDate = lastWorkingDate + 5 ngày phải đúng');
    });

    // ===================== OFFBOARDING — KHÔNG CÒN CHẶN THIẾU "GÁN PHỤ TRÁCH" (12/2026) =====================
    // Theo yêu cầu người dùng: "có những nhân sự có thể phải ra về ngay trong ngày... bỏ hết dấu sao để
    // nhập bất cứ công việc gì cũng có thể exit được" — KHÁC HẲN ONBOARDING (test "Tạo Onboarding KÈM
    // taskAssignments nhưng THIẾU 1 việc bắt buộc -> 400" ở trên, GIỮ NGUYÊN không đổi).

    await run.run('Offboarding: taskAssignments THIẾU gần hết việc bắt buộc -> VẪN tạo được (KHÔNG còn chặn như ONBOARDING)', async () => {
      const item = await page.evaluate(async () => (await callCreateAction('hrProcesses', {
        processType: 'OFFBOARDING', employeeUsername: 'nv.gaprut1', lastWorkingDate: '2026-11-01',
        // Chỉ gán đúng 1/4 việc bắt buộc (id 7 — Thông báo cho phòng ban), 3 việc còn lại (8/9/10) bỏ trống.
        taskAssignments: { 7: 'hr1' }
      })).item);
      assertEqual(item.status, 'IN_PROGRESS', 'Phải tạo được dù thiếu Phụ Trách 3/4 việc bắt buộc');
      const noticeTask = item.tasks.find(t => t.taskName === 'Thông báo cho phòng ban');
      assertEqual(noticeTask.assignedToUsername, 'hr1', 'Việc CÓ gán (id 7) vẫn phải lưu đúng người phụ trách');
      const handoverTask = item.tasks.find(t => t.taskName === 'Bàn giao công việc');
      assertEqual(handoverTask.assignedToUsername, null, 'Việc KHÔNG gán (id 8) phải giữ null, không bị ép gán bừa');
      assertEqual(item.requireTaskAssignment, false, 'OFFBOARDING KHÔNG bật cờ requireTaskAssignment — tránh kẹt "✓ Hoàn thành" sau này cho việc chưa có người phụ trách');
    });

    await run.run('Offboarding: taskAssignments có username KHÔNG hợp lệ (không tồn tại/đã khoá) -> VẪN bị chặn 400 (chỉ bỏ "phải gán ĐỦ", không bỏ validate dữ liệu)', async () => {
      const err = await page.evaluate(async () => {
        try {
          await callCreateAction('hrProcesses', {
            processType: 'OFFBOARDING', employeeUsername: 'nv.gaprut2', lastWorkingDate: '2026-11-02',
            taskAssignments: { 7: 'khong-ton-tai' }
          });
          return null;
        } catch (e) { return e.message; }
      });
      assertIncludes(err, 'không hợp lệ', 'Username rác vẫn phải bị chặn dù đã bỏ yêu cầu gán đủ');
    });

    await run.run('Offboarding: KHÔNG gửi taskAssignments (y hệt luồng Nhập Excel cũ) -> vẫn tạo được như trước, hành vi không đổi', async () => {
      const item = await page.evaluate(async () => (await callCreateAction('hrProcesses', {
        processType: 'OFFBOARDING', employeeUsername: 'nv.gaprut2', lastWorkingDate: '2026-11-03'
      })).item);
      assertEqual(item.status, 'IN_PROGRESS', 'Phải tạo được bình thường khi không gửi taskAssignments');
      assert(!item.requireTaskAssignment, 'Không gửi taskAssignments -> requireTaskAssignment vẫn falsy như trước (cùng khuôn kiểm tra quy trình CŨ ở test phía trên)');
      assert(item.tasks.every(t => t.assignedToUsername === null), 'Mọi task phải chưa gán ai (HR gán sau trong Chi tiết)');
    });

    // ===================== THAO TÁC TASK — GÁC QUYỀN THEO NHÃN PHÒNG BAN =====================

    await run.run('Task nhãn IT: người KHÔNG có itManage/không được giao riêng -> KHÔNG hoàn thành được (403, chặn ở SERVER)', async () => {
      await loginAs(page, HR1);
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'complete-task', { taskId: args.taskId }); return null; }
        catch (e) { return e.message; }
      }, { id: onboardId, taskId: itTaskId });
      assertIncludes(err, 'không có quyền hoàn thành việc này', 'HR1 (hrOnboardingManage, không phải itManage) không được tự hoàn thành task nhãn IT');
    });

    await run.run('Task nhãn IT: người có itManage -> hoàn thành được, tiến độ được tính lại', async () => {
      await loginAs(page, IT1);
      const result = await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'complete-task', { taskId: args.taskId }), { id: onboardId, taskId: itTaskId });
      const task = result.item.tasks.find(t => t.taskId === itTaskId);
      assertEqual(task.status, 'DONE', 'Task phải chuyển DONE');
      assertEqual(task.completedBy, IT1.username, 'completedBy phải đúng người IT vừa xác nhận');
      await loginAs(page, HR1);
    });

    await run.run('Hoàn thành lại task đã DONE -> 409', async () => {
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'complete-task', { taskId: args.taskId }); return null; }
        catch (e) { return e.message; }
      }, { id: onboardId, taskId: itTaskId });
      assertIncludes(err, 'đã được đánh dấu hoàn thành rồi', 'Phải chặn hoàn thành trùng');
    });

    // LỊCH SỬ (11/2026): trước đây admin bypass CẢ canManageHrProcess() lẫn canActOnHrTask() nên luôn
    // bỏ qua được task bắt buộc dù không liên quan gì tới quy trình. Theo yêu cầu người dùng, cả 2 hàm
    // đã bỏ nhánh admin bypass (chỉ còn hrProcessManage/creator/hrOnboardingManage/hrOffboardingManage/
    // itManage/paymentManage/assignedToUsername — xem lib/recordActions.js) — admin giờ bị chặn y hệt
    // IT1/HR1 ở test này nếu không được cấp quyền thật. Test đổi tên + assertion để khớp hành vi mới;
    // trường hợp "ai thật sự bỏ qua được" nay đã có 2 test riêng ngay dưới (hrViewAll KHÔNG được,
    // hrProcessManage ĐƯỢC).
    await run.run('Bỏ qua task BẮT BUỘC nhãn IT: IT1 (canActOnHrTask=true qua itManage nhưng KHÔNG quản lý quy trình) -> 403; HR1 (quản lý quy trình NHƯNG không có itManage -> canActOnHrTask=false) -> CŨNG 403; admin (KHÔNG còn bypass, 11/2026) -> CŨNG 403', async () => {
      // Tạo thêm quy trình Onboarding riêng để test nhánh "Chuẩn bị máy tính" (nhãn IT, bắt buộc) còn nguyên PENDING.
      const item2 = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item,
        onboardHoPayload({ employeeCode: 'NV0002', fullName: 'Lê Thị Hai' }));
      const itTask2 = item2.tasks.find(t => t.taskName === 'Chuẩn bị máy tính');
      await loginAs(page, IT1);
      const errIt = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: 'Chưa cần' }); return null; }
        catch (e) { return e.message; }
      }, { id: item2.id, taskId: itTask2.taskId });
      assertIncludes(errIt, 'Chỉ người quản lý quy trình', 'IT1 có itManage (canActOnHrTask=true) nhưng KHÔNG quản lý quy trình -> không được tự ý bỏ qua task bắt buộc của chính mình');
      await loginAs(page, HR1);
      const errHr = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: 'Đã có sẵn máy từ đợt trước' }); return null; }
        catch (e) { return e.message; }
      }, { id: item2.id, taskId: itTask2.taskId });
      assertIncludes(errHr, 'không có quyền bỏ qua việc này', 'HR1 quản lý quy trình (qua creator) NHƯNG không có itManage -> canActOnHrTask false -> vẫn KHÔNG bỏ qua được task nhãn IT (2 lớp quyền độc lập: quản lý quy trình + thao tác đúng nhãn)');
      await loginAs(page, ADMIN);
      const errAdmin = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: 'Đã có sẵn máy từ đợt trước' }); return null; }
        catch (e) { return e.message; }
      }, { id: item2.id, taskId: itTask2.taskId });
      assertIncludes(errAdmin, 'Chỉ người quản lý quy trình', 'admin KHÔNG còn bypass canManageHrProcess (11/2026) -> vẫn bị chặn như người thường không liên quan');
      await loginAs(page, HR1);
    });

    // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao): hrViewAll TRƯỚC ĐÂY bypass canActOnHrTask()/
    // canManageHrProcess() y hệt admin dù nhãn UI chỉ nói "xem" — tách ra hrProcessManage RIÊNG (quyền GHI
    // thật). 2 test dưới đây xác nhận: hrViewAll (chỉ xem) KHÔNG còn bỏ qua được task bắt buộc nhãn IT dù
    // không có itManage; hrProcessManage (quyền GHI mới) bỏ qua được y hệt admin dù không có itManage/
    // hrOnboardingManage nào khác.
    await run.run('hrViewAll (chỉ xem, KHÔNG có hrProcessManage) KHÔNG bỏ qua được task bắt buộc nhãn IT — ĐÂY CHÍNH LÀ LỖI VỪA VÁ (trước đây bypass được y hệt admin)', async () => {
      const itemViewer = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item,
        onboardHoPayload({ employeeCode: 'NV0002B', fullName: 'Ngô Thị Xem' }));
      const itTaskViewer = itemViewer.tasks.find(t => t.taskName === 'Chuẩn bị máy tính');
      await loginAs(page, HR_VIEWER);
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: 'Test hrViewAll' }); return null; }
        catch (e) { return e.message; }
      }, { id: itemViewer.id, taskId: itTaskViewer.taskId });
      // Task này isRequired:true -> applySkipHrTask() kiểm canManageHrProcess() TRƯỚC (thông báo riêng),
      // chưa tới lượt canActOnHrTask() — hrViewAll giờ KHÔNG còn bypass canManageHrProcess() nữa nên rơi
      // đúng vào nhánh lỗi này (khác message so với "không có quyền bỏ qua việc này" của canActOnHrTask()).
      assertIncludes(err, 'Chỉ người quản lý quy trình', 'hrViewAll (chỉ xem) không được tự ý bỏ qua task bắt buộc — không còn bypass canManageHrProcess() nữa');
      await loginAs(page, HR1);
    });

    await run.run('hrOnboardingProcessManage bỏ qua được task ONBOARDING bắt buộc nhãn IT dù KHÔNG có itManage/hrOnboardingManage (quyền GHI mới, thay cho hành vi cũ của hrProcessManage/hrViewAll)', async () => {
      // HR1 (có hrOnboardingManage) tạo quy trình — canCreateHrProcess() KHÔNG đổi (vẫn đòi đúng
      // hrOnboardingManage/hrOffboardingManage, hrOnboardingProcessManage KHÔNG cấp thêm quyền TẠO mới,
      // chỉ cấp quyền THAO TÁC quy trình/task đã có — xem chú thích tại canCreateHrProcess()).
      const itemMgr = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item,
        onboardHoPayload({ employeeCode: 'NV0002C', fullName: 'Bùi Văn Toàn Quyền' }));
      const itTaskMgr = itemMgr.tasks.find(t => t.taskName === 'Chuẩn bị máy tính');
      await loginAs(page, HR_ONBOARDING_PROCESS_MANAGER);
      const result = await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: 'Test hrOnboardingProcessManage' }), { id: itemMgr.id, taskId: itTaskMgr.taskId });
      const skipped = result.item.tasks.find(t => t.taskId === itTaskMgr.taskId);
      assertEqual(skipped.status, 'SKIPPED', 'hrOnboardingProcessManage phải bypass cả canManageHrProcess() lẫn canActOnHrTask() cho quy trình ONBOARDING, y hệt hành vi cũ của hrProcessManage, dù không có itManage/hrOnboardingManage');
      await loginAs(page, HR1);
    });

    // LỖI ĐÃ VÁ (11/2026, lượt phản hồi 2): xác nhận hrOnboardingProcessManage/hrOffboardingProcessManage
    // CÁCH LY ĐÚNG theo processType — không còn rơi về hành vi gộp cũ của hrProcessManage (bypass CẢ 2
    // loại). Tạo 1 quy trình OFFBOARDING RIÊNG (EMP_ISO, không đụng offboardId mà các test khác còn phụ
    // thuộc) có task nhãn IT bắt buộc ("Thu hồi thiết bị + khoá tài khoản") để đối chứng.
    await run.run('hrOnboardingProcessManage KHÔNG bỏ qua được task OFFBOARDING (cách ly đúng theo processType — ĐÂY CHÍNH LÀ PHÉP THỬ THEN CHỐT của đợt tách quyền)', async () => {
      const itemOff = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item, {
        processType: 'OFFBOARDING', employeeUsername: 'nv.cachly', lastWorkingDate: '2026-11-30', reason: 'Test cách ly processType'
      });
      const itOffTaskIso = itemOff.tasks.find(t => t.taskName === 'Thu hồi thiết bị + khoá tài khoản');
      await loginAs(page, HR_ONBOARDING_PROCESS_MANAGER);
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: 'Không được phép' }); return null; }
        catch (e) { return e.message; }
      }, { id: itemOff.id, taskId: itOffTaskIso.taskId });
      assertIncludes(err, 'Chỉ người quản lý quy trình', 'hrOnboardingProcessManage KHÔNG được bypass canManageHrProcess() của quy trình OFFBOARDING — tách quyền phải cách ly đúng theo processType');
      await loginAs(page, HR_OFFBOARDING_PROCESS_MANAGER);
      const result = await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: 'Test hrOffboardingProcessManage' }), { id: itemOff.id, taskId: itOffTaskIso.taskId });
      const skipped = result.item.tasks.find(t => t.taskId === itOffTaskIso.taskId);
      assertEqual(skipped.status, 'SKIPPED', 'hrOffboardingProcessManage ĐÚNG LOẠI processType phải bypass bình thường, y hệt hrOnboardingProcessManage làm được ở quy trình ONBOARDING trên');
      await loginAs(page, HR1);
    });

    await run.run('Bỏ qua task: thiếu lý do -> 400', async () => {
      const item2 = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item,
        onboardHoPayload({ employeeCode: 'NV0003', fullName: 'Phạm Văn Ba' }));
      const hrTask = item2.tasks.find(t => t.taskName === 'Đào tạo hội nhập');
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'skip-task', { taskId: args.taskId, reason: '' }); return null; }
        catch (e) { return e.message; }
      }, { id: item2.id, taskId: hrTask.taskId });
      assertIncludes(err, 'Vui lòng nhập lý do bỏ qua', 'Phải bắt buộc lý do khi bỏ qua');
    });

    // ===================== UI THẬT: ô "Phụ Trách" đổi từ <select> sang tìm-kiếm-gõ-chọn (11/2026, phản
    // hồi người dùng "quá nhiều người mình không thể kéo để chọn được") =====================
    await run.run('UI thật: ô "Phụ Trách" tìm-kiếm-gõ-chọn — gõ lọc + bấm chọn đúng 1 dòng gợi ý -> gọi đúng reassign-task (y hệt chọn <option> cũ)', async () => {
      const item3 = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item,
        onboardHoPayload({ employeeCode: 'NV0004', fullName: 'Lý Thị Tư' }));
      // callCreateAction() CHỈ gọi POST /api/create, KHÔNG tự đẩy kết quả vào DB.hrProcesses (hành vi đó
      // chỉ xảy ra trong handler nút "Tạo" thật, showHrCreateForm()/submitHrCreateForm() —
      // DB.hrProcesses.unshift(newItem), xem module-hrlifecycle.js) — mirror ĐÚNG bước đó ở đây để
      // findHrProcessById()/openHrProcessDetail() thấy được item vừa tạo (LỖI PHÁT HIỆN khi viết test
      // này: thiếu bước unshift khiến #hrpDetailBody render rỗng do item "chưa tồn tại" phía client).
      await page.evaluate((item) => { DB.hrProcesses.unshift(item); }, item3);
      const hrTask = item3.tasks.find(t => t.taskName === 'Đào tạo hội nhập');
      // switchTab()/setHrLifecycleView() PHẢI tách riêng 1 lượt page.evaluate() khỏi openHrProcessDetail()
      // (mirror ĐÚNG khuôn test "Real click 👤 Xem Hồ Sơ" ở trên) — switchTab() còn phần RENDER LIST
      // chạy bất đồng bộ sau khi hàm return (lazy fragment), nếu gọi openHrProcessDetail() CHUNG 1 lượt
      // evaluate() thì phần render list đó có thể chạy SAU, đè mất nội dung modal vừa ghi vào #hrpDetailBody.
      await page.evaluate(() => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); });
      await page.evaluate((id) => { openHrProcessDetail(id); }, item3.id);

      const ddId = `hrpTaskAssignDd_${item3.id}_${hrTask.taskId}`;
      const inputSel = `input[data-sdd-list="${ddId}"]`;

      const initialItemCount = await page.evaluate((id) => document.getElementById(id)._sddItems.length, ddId);
      const expectedUserCount = state.users.filter(u => u.active !== false).length;
      assertEqual(initialItemCount, expectedUserCount, 'Dropdown riêng của dòng task này phải được nạp đủ toàn bộ user active (populateHrpTaskAssignDropdowns())');

      await page.evaluate((sel) => {
        const input = document.querySelector(sel);
        input.focus();
        input.value = 'it1';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }, inputSel);

      const matchRowHandle = await page.evaluateHandle((ddId) =>
        [...document.getElementById(ddId).querySelectorAll('[data-sdd-idx]')].find(r => r.textContent.includes('(it1)')), ddId);
      assert(!!(await matchRowHandle.asElement()), 'Gõ "it1" phải lọc ra đúng 1 dòng gợi ý chứa "(it1)"');
      await page.evaluate((el) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), matchRowHandle);
      await page.evaluate((el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true })), matchRowHandle);

      const updatedTask = (await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id), item3.id)).tasks.find(t => t.taskId === hrTask.taskId);
      assertEqual(updatedTask.assignedToUsername, 'it1', 'Bấm chọn dòng gợi ý "it1" qua UI thật phải gọi đúng reassign-task, y hệt chọn <option value="it1"> cũ');
      assertEqual(await page.evaluate(sel => document.querySelector(sel).value, inputSel), 'Nhân Viên IT — Phòng CNTT (it1)', 'Ô input phải hiện đúng nhãn vừa chọn sau khi commit');

      // Render lại để nút "✕ Bỏ gán" xuất hiện đúng theo trạng thái assignedToUsername mới.
      await page.evaluate((id) => { openHrProcessDetail(id); }, item3.id);
      await page.evaluate((args) => document.querySelector(`button[data-op="hrpClearTaskAssign"][data-arg0="${args.id}"][data-arg1="${args.taskId}"]`).click(),
        { id: item3.id, taskId: hrTask.taskId });
      const clearedTask = (await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id), item3.id)).tasks.find(t => t.taskId === hrTask.taskId);
      assertEqual(clearedTask.assignedToUsername, null, 'Nút "✕ Bỏ gán" phải trả task về "Không giao riêng" (assignedToUsername=null)');
    });

    await run.run('Task nhãn MANAGER: giao riêng cho người khác (assignedToUsername) -> chỉ đúng người đó thao tác được, quản lý trực tiếp gốc KHÔNG còn quyền', async () => {
      const reassignResult = await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'reassign-task', { taskId: args.taskId, assignedToUsername: 'it1' }),
        { id: onboardId, taskId: (await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id).tasks.find(t => t.taskName === 'Giới thiệu quản lý trực tiếp').taskId, onboardId)) });
      const reassignedTask = reassignResult.item.tasks.find(t => t.taskName === 'Giới thiệu quản lý trực tiếp');
      assertEqual(reassignedTask.assignedToUsername, 'it1', 'Task phải được giao đúng cho it1');
      await loginAs(page, IT1);
      const doneResult = await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'complete-task', { taskId: args.taskId }), { id: onboardId, taskId: reassignedTask.taskId });
      assertEqual(doneResult.item.tasks.find(t => t.taskId === reassignedTask.taskId).status, 'DONE', 'it1 được giao riêng -> phải hoàn thành được dù không phải nhãn IT');
      await loginAs(page, HR1);
    });

    await run.run('Giao lại task: người KHÔNG quản lý quy trình (không phải creator/hrOnboardingManage/admin) -> 403', async () => {
      await loginAs(page, IT1);
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'reassign-task', { taskId: args.taskId, assignedToUsername: 'fin1' }); return null; }
        catch (e) { return e.message; }
      }, { id: onboardId, taskId: itTaskId });
      assertIncludes(err, 'không có quyền giao việc trong quy trình này', 'IT1 không quản lý quy trình -> không được giao lại task');
      await loginAs(page, HR1);
    });

    // ===================== TÍCH HỢP HỖ TRỢ IT (1 task IT = 1 ticket tuỳ chọn) =====================

    await run.run('"Tạo Ticket IT" cho task nhãn IT (Offboarding) -> sinh đúng 1 ticket itSupportTickets, sourceType=HR_PROCESS_TASK, sourceTaskId khớp đúng task', async () => {
      await loginAs(page, IT1);
      const offItem = await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id), offboardId);
      const itOffTask = offItem.tasks.find(t => t.taskName === 'Thu hồi thiết bị + khoá tài khoản');
      const result = await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'create-it-ticket', { taskId: args.taskId }), { id: offboardId, taskId: itOffTask.taskId });
      assertEqual(result.item.tasks.find(t => t.taskId === itOffTask.taskId).linkedTicketId, result.ticket.id, 'task.linkedTicketId phải khớp id ticket vừa tạo');
      assertEqual(result.ticket.category, 'ACCOUNT', 'Ticket phải thuộc danh mục "Tài khoản / Đăng nhập"');
      assertEqual(result.ticket.sourceType, 'HR_PROCESS_TASK', 'sourceType phải là HR_PROCESS_TASK');
      assertEqual(result.ticket.sourceId, offboardId, 'sourceId phải trỏ đúng về quy trình Offboarding');
      assertEqual(result.ticket.sourceTaskId, itOffTask.taskId, 'sourceTaskId phải trỏ đúng về task vừa tạo ticket (phân biệt với các task khác cùng quy trình)');
      assertEqual(result.ticket.status, 'TODO', 'Ticket mới sinh phải ở trạng thái TODO');
      // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "sắp xếp ticket mới nhất lên đầu" ở tab Hỗ Trợ Yêu
      // Cầu IT): route này tạo ticket đi TẮT qua createForCollection() (routes/records.js), KHÔNG qua
      // validateAndPrepareCreate() — nơi DUY NHẤT tự gán createdAt cho mọi module khác — nên ticket tự
      // sinh từ task nhãn IT trước đây KHÔNG CÓ createdAt, khiến sortByCreatedAtDesc() (core.js) luôn coi
      // là "cũ nhất" và rơi xuống cuối danh sách dù vừa mới tạo. Giờ createItTicketForHrTask() tự gán
      // createdAt (nowVN()) ngay trong draft.
      assert(!!result.ticket.createdAt, 'Ticket tự sinh từ task Onboarding/Offboarding phải có createdAt (để sắp xếp đúng mới nhất lên đầu)');
      // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng kèm ảnh thật — "mấy ticket này ấn gửi từ onboarding
      // và offboarding sang thì cũng cần có mã yêu cầu nhé"): cùng lý do thiếu createdAt ở trên, ticket
      // tự sinh từ task nhãn IT trước đây cũng KHÔNG CÓ code (cột "Mã Yêu Cầu" trống trên giao diện) —
      // createItTicketForHrTask() giờ tự sinh qua recordCodeGen.generateHcrcCode(), cùng khuôn
      // HCRC-<Phòng Ban>-ITHT-<số> như ticket tạo thường (generateItTicketCode(), module-tailieu.js).
      assert(!!result.ticket.code, 'Ticket tự sinh từ task Onboarding/Offboarding phải có Mã Yêu Cầu (code)');
      assertIncludes(result.ticket.code, '-ITHT-', 'Mã Yêu Cầu phải đúng khuôn HCRC-<Phòng Ban>-ITHT-<số>');
      itTicketId = result.ticket.id;
    });

    await run.run('Tạo ticket lần 2 cho task đã có ticket -> 409 (chặn tạo trùng)', async () => {
      const offItem = await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id), offboardId);
      const itOffTask = offItem.tasks.find(t => t.taskName === 'Thu hồi thiết bị + khoá tài khoản');
      const err = await page.evaluate(async (args) => {
        try { await callRecordAction('hrProcesses', args.id, 'create-it-ticket', { taskId: args.taskId }); return null; }
        catch (e) { return e.message; }
      }, { id: offboardId, taskId: itOffTask.taskId });
      assertIncludes(err, 'đã có ticket Hỗ Trợ IT liên kết rồi', 'Phải chặn tạo ticket trùng cho cùng 1 task');
    });

    await run.run('IT xác nhận "Hoàn thành" ticket -> ghi ngược DONE + completedBy/completedAt vào ĐÚNG task đã sinh ra ticket, KHÔNG đụng DB.users, các task KHÁC trong cùng quy trình không bị ảnh hưởng', async () => {
      const usersSnapshotBefore = JSON.stringify(state.users);
      await page.evaluate(async (id) => { await callRecordAction('itSupportTickets', id, 'claim', {}); }, itTicketId);
      const ticketResult = await page.evaluate(async (id) => await callRecordAction('itSupportTickets', id, 'update-status', { status: 'DONE', resolutionNote: 'Đã thu hồi laptop + khoá AD' }), itTicketId);
      assertEqual(ticketResult.item.status, 'DONE', 'Ticket phải chuyển DONE');

      const linked = state.hrProcesses.find(p => p.id === offboardId);
      const linkedTask = linked.tasks.find(t => t.linkedTicketId === itTicketId);
      assertEqual(linkedTask.status, 'DONE', 'Task liên kết ticket phải tự chuyển DONE khi ticket DONE');
      assertEqual(linkedTask.completedBy, IT1.username, 'completedBy phải là người IT vừa xác nhận ticket');
      assert(!!linkedTask.completedAt, 'completedAt phải được gán');
      assertEqual(linkedTask.note, 'Đã thu hồi laptop + khoá AD', 'note của task phải khớp resolutionNote IT vừa nhập');
      const otherTask = linked.tasks.find(t => t.taskName === 'Bàn giao công việc');
      assertEqual(otherTask.status, 'PENDING', 'Task KHÁC trong cùng quy trình (không liên quan ticket này) phải giữ nguyên PENDING');

      const usersSnapshotAfter = JSON.stringify(state.users);
      assertEqual(usersSnapshotAfter, usersSnapshotBefore, 'TUYỆT ĐỐI KHÔNG được đụng tới DB.users khi ghi ngược kết quả IT — IT vẫn tự tay cấp/khoá tài khoản NGOÀI hệ thống này');
      await loginAs(page, HR1);
    });

    // ===================== TỰ ĐỘNG HOÀN TẤT QUY TRÌNH =====================

    await run.run('Hoàn thành/bỏ qua HẾT task BẮT BUỘC của quy trình Onboarding -> quy trình tự chuyển COMPLETED', async () => {
      const item = await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id), onboardId);
      const remaining = item.tasks.filter(t => t.status === 'PENDING');
      for (const t of remaining) {
        if (t.department === 'IT' || t.assignedToUsername === 'it1') { await loginAs(page, IT1); }
        else if (t.department === 'FINANCE') { await loginAs(page, FIN1); }
        else if (t.department === 'MANAGER' && !t.assignedToUsername) { await loginAs(page, MANAGER1); }
        else { await loginAs(page, HR1); }
        await page.evaluate(async (args) => await callRecordAction('hrProcesses', args.id, 'complete-task', { taskId: args.taskId }), { id: onboardId, taskId: t.taskId });
      }
      await loginAs(page, HR1);
      const finalItem = await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id), onboardId);
      assertEqual(finalItem.status, 'COMPLETED', 'Quy trình phải tự chuyển COMPLETED khi mọi task bắt buộc đã DONE');
      assertEqual(finalItem.stage, 'PROBATION_REVIEW', 'Giai đoạn cuối phải là giai đoạn cuối cùng (PROBATION_REVIEW)');
      assert(!!finalItem.actualEndDate, 'actualEndDate phải được gán khi tự động hoàn tất');
    });

    await run.run('Quy trình đã COMPLETED -> không huỷ được nữa (409, KHÔNG còn ở trạng thái đang thực hiện)', async () => {
      const err = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'cancel', { reason: 'thử huỷ' }); return null; }
        catch (e) { return e.message; }
      }, onboardId);
      assertIncludes(err, 'không còn ở trạng thái đang thực hiện', 'Không được huỷ quy trình đã COMPLETED');
    });

    // ===================== HUỶ QUY TRÌNH =====================

    await run.run('Huỷ quy trình: thiếu lý do -> 400; đủ lý do -> chuyển CANCELLED', async () => {
      const item3 = await page.evaluate(async (payload) => (await callCreateAction('hrProcesses', payload)).item,
        onboardHoPayload({ employeeCode: 'NV0004', fullName: 'Đỗ Văn Tư' }));
      const err = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'cancel', { reason: '' }); return null; }
        catch (e) { return e.message; }
      }, item3.id);
      assertIncludes(err, 'Vui lòng nhập lý do huỷ', 'Phải bắt buộc lý do khi huỷ');
      const result = await page.evaluate(async (id) => await callRecordAction('hrProcesses', id, 'cancel', { reason: 'Ứng viên từ chối nhận việc' }), item3.id);
      assertEqual(result.item.status, 'CANCELLED', 'Quy trình phải chuyển CANCELLED');
      assertEqual(result.item.cancelReason, 'Ứng viên từ chối nhận việc', 'cancelReason phải khớp đúng lý do vừa nhập');

      // LỖI ĐÃ VÁ (11/2026, theo yêu cầu người dùng — "hủy như này nó bị rác hồ sơ"): quy trình "Đã
      // huỷ" (giữ lại vĩnh viễn để tra soát) KHÔNG còn tự hiện lẫn vào màn theo dõi tiến độ MỖI LẦN mở
      // màn — bộ lọc Trạng Thái mặc định đổi 'ALL' -> 'IN_PROGRESS' (xem module-hrlifecycle.js).
      // callRecordAction() (core.js) chỉ gọi fetch() thuần, KHÔNG tự cập nhật DB.hrProcesses phía trình
      // duyệt (đó là việc của hàm xử lý click thật, VD hrpApplyUpdate() dạng tương tự ở module khác) —
      // tự vá lại item trong DB.hrProcesses ở đây để render đúng dữ liệu vừa huỷ, mirror đúng việc UI
      // thật sẽ làm sau khi bấm nút "Hủy" thật.
      const vis = await page.evaluate((item) => {
        const idx = DB.hrProcesses.findIndex(p => p.id === item.id);
        if (idx !== -1) DB.hrProcesses[idx] = item; else DB.hrProcesses.push(item);
        setHrLifecycleView('LIST');
        setHrpListFilterStatus('IN_PROGRESS');
        const defaultHtml = document.getElementById('hrpListContainer').innerHTML;
        setHrpListFilterStatus('CANCELLED');
        const cancelledHtml = document.getElementById('hrpListContainer').innerHTML;
        setHrpListFilterStatus('ALL');
        const allHtml = document.getElementById('hrpListContainer').innerHTML;
        return { defaultHtml, cancelledHtml, allHtml };
      }, result.item);
      assert(!vis.defaultHtml.includes('Đỗ Văn Tư'), 'Mặc định "Đang thực hiện" KHÔNG được hiện quy trình vừa Huỷ');
      assert(vis.cancelledHtml.includes('Đỗ Văn Tư'), 'Đổi bộ lọc sang "Đã huỷ" vẫn phải tra soát lại được');
      assert(vis.allHtml.includes('Đỗ Văn Tư'), '"Tất cả" vẫn phải hiện đủ, không mất dữ liệu');
    });

    // ===================== "✏️ Sửa Quy Trình" (11/2026, theo yêu cầu người dùng) =====================

    await run.run('Real click "✏️ Sửa Quy Trình" (ONBOARDING) — modal điền sẵn đúng dữ liệu hiện tại, sửa Mã NV + Họ Tên, lưu thành công, modal Chi Tiết TỰ cập nhật ngay', async () => {
      // callCreateAction() (core.js) chỉ gọi fetch() thuần, KHÔNG tự thêm vào DB.hrProcesses — đó là việc
      // CHÍNH submit handler thật làm NGAY SAU (DB.hrProcesses.unshift(newItem), xem showHrCreateForm()
      // submit ở trên) — mirror lại đúng bước đó ở đây để openHrProcessDetail() tìm thấy bản ghi vừa tạo.
      const created = await page.evaluate(async (payload) => {
        const result = await callCreateAction('hrProcesses', payload);
        DB.hrProcesses = DB.hrProcesses || [];
        DB.hrProcesses.unshift(result.item);
        return result.item;
      }, onboardHoPayload({ employeeCode: 'NV0006', fullName: 'Vũ Thị Sáu' }));
      await page.evaluate((id) => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); openHrProcessDetail(id); }, created.id);
      await page.waitForSelector('#hrpDetailModal:not(.hidden)', { timeout: 5000 });
      await page.click('button[data-op="hrpEditProcess"]');
      await page.waitForSelector('#genericConfirmModal:not(.hidden)', { timeout: 5000 });
      const prefill = await page.evaluate(() => ({
        code: document.getElementById('hrpEditEmployeeCode').value,
        name: document.getElementById('hrpEditFullName').value,
        deptWrapHidden: document.getElementById('hrpEditDeptWrap').classList.contains('hidden'),
        storeWrapHidden: document.getElementById('hrpEditStoreWrap').classList.contains('hidden')
      }));
      assertEqual(prefill.code, 'NV0006', 'Mã NV phải điền sẵn đúng giá trị hiện tại');
      assertEqual(prefill.name, 'Vũ Thị Sáu', 'Họ Tên phải điền sẵn đúng giá trị hiện tại');
      assertEqual(prefill.deptWrapHidden, false, 'Vị Trí HO -> phải hiện ô Phòng Ban');
      assertEqual(prefill.storeWrapHidden, true, 'Vị Trí HO -> phải ẩn ô Siêu Thị');
      await page.fill('#hrpEditEmployeeCode', 'NV0006-FIXED');
      await page.fill('#hrpEditFullName', 'Vũ Thị Sáu Đã Sửa');
      await page.click('#genericConfirmOkBtn');
      await page.waitForFunction((id) => DB.hrProcesses.find(p => p.id === id)?.employeeCode === 'NV0006-FIXED', created.id, { timeout: 5000 });
      const after = await page.evaluate((id) => ({
        item: DB.hrProcesses.find(p => p.id === id),
        detailHtml: document.getElementById('hrpDetailBody').innerHTML
      }), created.id);
      assertEqual(after.item.fullName, 'Vũ Thị Sáu Đã Sửa');
      assertIncludes(after.detailHtml, 'Vũ Thị Sáu Đã Sửa', 'Modal Chi Tiết phải tự cập nhật ngay, không cần đóng mở lại');
      assert((after.item.history || []).some(h => h.action === 'EDITED'), 'Phải ghi 1 dòng lịch sử EDITED');
    });

    await run.run('Real click "✏️ Sửa Quy Trình" (OFFBOARDING) — sửa Ngày Nghỉ Dự Kiến + Ghi Chú, lưu thành công, KHÔNG đổi Tài Khoản', async () => {
      const created = await page.evaluate(async () => {
        const result = await callCreateAction('hrProcesses', {
          processType: 'OFFBOARDING', employeeUsername: 'fin1', lastWorkingDate: '2026-12-01', reason: 'Nghỉ việc theo nguyện vọng'
        });
        DB.hrProcesses = DB.hrProcesses || [];
        DB.hrProcesses.unshift(result.item);
        return result.item;
      });
      await page.evaluate((id) => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); openHrProcessDetail(id); }, created.id);
      await page.waitForSelector('#hrpDetailModal:not(.hidden)', { timeout: 5000 });
      await page.click('button[data-op="hrpEditProcess"]');
      await page.waitForSelector('#genericConfirmModal:not(.hidden)', { timeout: 5000 });
      const prefillDate = await page.evaluate(() => document.getElementById('hrpEditLastWorkingDate').value);
      assertEqual(prefillDate, '2026-12-01', 'Ngày Nghỉ Dự Kiến phải điền sẵn đúng giá trị hiện tại');
      await page.fill('#hrpEditLastWorkingDate', '2026-12-20');
      await page.fill('#hrpEditNote', 'Đã bàn giao xong tài sản');
      await page.click('#genericConfirmOkBtn');
      await page.waitForFunction((id) => DB.hrProcesses.find(p => p.id === id)?.lastWorkingDate === '2026-12-20', created.id, { timeout: 5000 });
      const after = await page.evaluate((id) => DB.hrProcesses.find(p => p.id === id), created.id);
      assertEqual(after.targetEndDate, '2026-12-20', 'targetEndDate phải tự đồng bộ theo lastWorkingDate');
      assertEqual(after.note, 'Đã bàn giao xong tài sản');
      assertEqual(after.employeeUsername, 'fin1', 'Tài Khoản KHÔNG được đổi — action này không có field nào sửa được Tài Khoản');
    });

    // "🔄 Đồng Bộ Hồ Sơ Nháp" (11/2026, theo yêu cầu người dùng — "4 mã đang xử lý... cho nó thành 4 hồ
    // sơ ở onboarding", 1 số quy trình Onboarding cũ bị "mồ côi" KHÔNG hiện trong hàng đợi "🕐 Hồ Sơ
    // Onboarding" dù đang "Đang thực hiện" bình thường) — real click, mô phỏng ĐÚNG quy trình "mồ côi"
    // bằng cách xoá tay khỏi state.employeeProfiles phía Node (KHÔNG phải DB.employeeProfiles phía
    // trang — mock harness này KHÔNG tự đồng bộ DB.employeeProfiles từ state lúc tạo quy trình, giống hệt
    // cách GET /api/data thật hoạt động: client chỉ thấy employeeProfiles mới nhất sau khi tự fetch lại,
    // route /sync-draft-profile mutate state phía server, không trả lại "item" nào cho client áp dụng
    // ngay — xem route thật routes/records.js). assert() ĐỌC THẲNG `state` (biến Node, KHÔNG qua
    // page.evaluate) để xác nhận đúng side effect server-side, đúng với những gì "🕐 Hồ Sơ Onboarding"
    // sẽ thấy ở lượt fetch kế tiếp.
    await run.run('Real click "🔄 Đồng Bộ Hồ Sơ Nháp" (ONBOARDING "mồ côi") — không có hồ sơ Nháp liên kết -> bấm xong tự tạo bù, vào lại hàng đợi PENDING', async () => {
      const created = await page.evaluate(async (payload) => {
        const result = await callCreateAction('hrProcesses', payload);
        DB.hrProcesses = DB.hrProcesses || [];
        DB.hrProcesses.unshift(result.item);
        return result.item;
      }, onboardHoPayload({ employeeCode: 'NV0007', fullName: 'Đặng Văn Bảy' }));
      // Mô phỏng "mồ côi" NGAY phía Node (state thật mock dùng để dispatch), không phải DB phía trang.
      state.employeeProfiles = (state.employeeProfiles || []).filter(p => p.employeeCode !== 'NV0007');
      assert(!state.employeeProfiles.some(p => p.employeeCode === 'NV0007'), 'setup: phải chưa có hồ sơ Nháp nào cho NV0007 trước khi đồng bộ (mô phỏng "mồ côi")');
      await page.evaluate((id) => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); openHrProcessDetail(id); }, created.id);
      await page.waitForSelector('#hrpDetailModal:not(.hidden)', { timeout: 5000 });
      await page.click('button[data-op="hrpSyncDraftProfile"]');
      await page.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 5000 });
      const alerts = await page.evaluate(() => window.__alerts.slice(-1));
      assertIncludes(alerts[0], 'Đã đồng bộ lại hồ sơ Nháp', 'phải báo thành công rõ ràng');
      const profile = state.employeeProfiles.find(p => p.employeeCode === 'NV0007');
      assert(profile, 'phải tự tạo bù hồ sơ Nháp — quy trình "mồ côi" này giờ sẽ hiện trong hàng đợi Onboarding');
      assertEqual(profile.processId, created.id);
      assertEqual(profile.status, 'DRAFT');
      assertEqual(profile.onboardingQueueStatus, 'PENDING');
    });

    // LỚP CHẮN MỚI (12/2026, báo cáo thật người dùng — "Hoàng Văn Hiếu"/"Chu Thị Phương" trùng Mã Nhân
    // Viên, bấm "🔄 Đồng Bộ Hồ Sơ Nháp" NHIỀU LẦN ở quy trình Phương vẫn không sửa được Phòng Ban/Chức
    // Danh hiển thị sai — "Ko đổi được") — real click, mô phỏng ĐÚNG trạng thái bất thường (2 quy trình
    // KHÁC NGƯỜI cùng employeeCode, hồ sơ Nháp DUY NHẤT của mã đó ĐÃ có Chức Vụ/Phòng Ban CHÍNH THỨC) 1
    // CÁCH TRỰC TIẾP qua state/DB (KHÔNG qua callCreateAction() — đường tạo thật đã chặn việc gõ tay 1 Mã
    // Nhân Viên đang gắn hồ sơ IN_PROGRESS khác, nên để tái hiện đúng tình huống "dữ liệu đã lỡ bị trùng"
    // (root cause thật chưa xác định được) chỉ có thể bơm thẳng trạng thái bất thường, cùng khuôn đã
    // dùng ở tests/test-hrprocess-edit.js kịch bản BL9000/BL9001).
    await run.run('Real click "🔄 Đồng Bộ Hồ Sơ Nháp" khi hồ sơ Nháp ĐÃ có Chức Vụ chính thức của 1 quy trình KHÁC trùng Mã Nhân Viên -> báo lỗi rõ ràng (⛔), KHÔNG âm thầm đổi processId/báo "thành công" sai sự thật', async () => {
      const PROC_A_ID = 900001, PROC_B_ID = 900002;
      const procA = { id: PROC_A_ID, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: HR1.username, employeeCode: 'NV9000', fullName: 'Hoàng Văn Hiếu (giả lập)', employeePosType: 'STORE', employeeDept: 'Siêu thị Minh Khai', employeeJobTitle: 'Nhân viên bán hàng', email: '', phone: '0900000001', startDate: '2026-12-01', targetEndDate: '2027-02-01', history: [] };
      const procB = { id: PROC_B_ID, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: HR1.username, employeeCode: 'NV9000', fullName: 'Chu Thị Phương (giả lập)', employeePosType: 'STORE', employeeDept: 'Siêu thị Phố Nối 2', employeeJobTitle: 'Nhân viên bán hàng', email: '', phone: '0900000002', startDate: '2026-12-01', targetEndDate: '2027-02-01', history: [] };
      state.hrProcesses.push(procA, procB);
      state.employeeProfiles = state.employeeProfiles || [];
      state.employeeProfiles.push({ employeeCode: 'NV9000', status: 'DRAFT', processId: PROC_A_ID, onboardingQueueStatus: 'PENDING', positionKey: 'pos-minh-khai-nvbh-giaLap', dept: 'Siêu thị Minh Khai', jobTitle: 'Nhân viên bán hàng' });
      await page.evaluate((items) => { DB.hrProcesses = DB.hrProcesses || []; DB.hrProcesses.unshift(...items); }, [procB, procA]);
      await page.evaluate(() => { window.__alerts = window.__alerts || []; window.__alerts.length = 0; });
      await page.evaluate((id) => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); openHrProcessDetail(id); }, PROC_B_ID);
      await page.waitForSelector('#hrpDetailModal:not(.hidden)', { timeout: 5000 });
      await page.click('button[data-op="hrpSyncDraftProfile"]');
      await page.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 5000 });
      const alerts = await page.evaluate(() => window.__alerts.slice(-1));
      assertIncludes(alerts[0], '⛔', 'phải báo LỖI rõ ràng, KHÔNG phải "✅ Đã đồng bộ" như hành vi lỗi cũ');
      assertIncludes(alerts[0], 'KHÔNG KHỚP', 'thông báo phải nêu rõ Chức Vụ đã gán không khớp quy trình này');
      const profile = state.employeeProfiles.find(p => p.employeeCode === 'NV9000');
      assertEqual(profile.processId, PROC_A_ID, 'hồ sơ Nháp KHÔNG được đổi processId sang quy trình Phương');
      assertEqual(profile.dept, 'Siêu thị Minh Khai', 'Phòng Ban KHÔNG được đổi — vẫn giữ đúng của Hiếu, không "cướp" sang hiện sai cho Phương');
    });

    // LỚP CHẮN MỚI, LẦN 2 (12/2026, báo cáo thật người dùng NGAY SAU đợt vá đầu — tự đổi qua đổi lại Mã
    // Nhân Viên giữa Hiếu/Phương, "đổi về 3904 thì lại hiện Minh Khai"): real click xác nhận CHÍNH CHỦ
    // quay lại đúng mã gốc của mình (hồ sơ Nháp đã "mồ côi" nhưng Phòng Ban/Chức Danh VẪN khớp đúng quy
    // trình đang đồng bộ) PHẢI tự relink lại bình thường, KHÔNG bị chặn oan như người KHÁC tái sử dụng.
    await run.run('Real click "🔄 Đồng Bộ Hồ Sơ Nháp" khi CHÍNH CHỦ quay lại đúng Mã Nhân Viên gốc của mình (hồ sơ Nháp đã "mồ côi" nhưng Phòng Ban/Chức Danh vẫn khớp) -> relink bình thường, KHÔNG báo lỗi oan', async () => {
      const PROC_C_ID = 900003;
      // Mã NV9004 dùng RIÊNG (khác NV9000 ở test trên, nơi profile vẫn đang processId=PROC_A_ID — cố ý
      // giữ nguyên, không đụng) — mô phỏng hồ sơ Nháp ĐÃ "mồ côi" (processId=null, VD do 1 lượt đổi mã
      // trước đó) nhưng Phòng Ban/Chức Danh đã cam kết TRÙNG KHỚP với chính procC (dữ liệu CŨ của CHÍNH
      // Hiếu, không phải của ai khác).
      const procC = { id: PROC_C_ID, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: HR1.username, employeeCode: 'NV9004', fullName: 'Hoàng Văn Hiếu (giả lập)', employeePosType: 'STORE', employeeDept: 'Siêu thị Minh Khai', employeeJobTitle: 'Nhân viên bán hàng', email: '', phone: '0900000003', startDate: '2026-12-01', targetEndDate: '2027-02-01', history: [] };
      state.hrProcesses.push(procC);
      state.employeeProfiles.push({ employeeCode: 'NV9004', status: 'DRAFT', processId: null, onboardingQueueStatus: null, positionKey: 'pos-minh-khai-nvbh-giaLap-2', dept: 'Siêu thị Minh Khai', jobTitle: 'Nhân viên bán hàng' });
      await page.evaluate((item) => { DB.hrProcesses = DB.hrProcesses || []; DB.hrProcesses.unshift(item); }, procC);
      await page.evaluate(() => { window.__alerts = window.__alerts || []; window.__alerts.length = 0; });
      await page.evaluate((id) => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); openHrProcessDetail(id); }, PROC_C_ID);
      await page.waitForSelector('#hrpDetailModal:not(.hidden)', { timeout: 5000 });
      await page.click('button[data-op="hrpSyncDraftProfile"]');
      await page.waitForFunction(() => window.__alerts.length > 0, null, { timeout: 5000 });
      const alerts = await page.evaluate(() => window.__alerts.slice(-1));
      assertIncludes(alerts[0], 'Đã đồng bộ lại hồ sơ Nháp', 'phải báo THÀNH CÔNG thật — đây là dữ liệu của chính chủ, không phải chặn oan');
      const profile = state.employeeProfiles.find(p => p.employeeCode === 'NV9004');
      assertEqual(profile.processId, PROC_C_ID, 'phải relink đúng về quy trình của chính chủ');
      assertEqual(profile.onboardingQueueStatus, 'PENDING');
    });

    // ===================== VIEW-SCOPE (server-side) =====================

    await run.run('Người KHÔNG liên quan (không phải creator/quản lý/quản lý trực tiếp/được giao task) KHÔNG xem được quy trình của người khác; hrViewAll xem được TOÀN BỘ', async () => {
      const res = await directDispatch('GET', '/api/data', null, HR_NOPERM.username);
      const seen = (res.body.hrProcesses || []).some(q => q.id === offboardId);
      assert(!seen, 'HR_NOPERM không liên quan -> không được thấy hồ sơ Offboarding này');
      const resViewer = await directDispatch('GET', '/api/data', null, HR_VIEWER.username);
      const seenByViewer = (resViewer.body.hrProcesses || []).some(q => q.id === offboardId);
      assert(seenByViewer, 'hrViewAll phải xem được TOÀN BỘ quy trình để theo dõi tiến độ, kể cả không phải người tạo');
      const resMgr = await directDispatch('GET', '/api/data', null, MANAGER1.username);
      const seenByMgr = (resMgr.body.hrProcesses || []).some(q => q.id === offboardId);
      assert(!seenByMgr, 'MANAGER1 không phải directManager/creator của hồ sơ Offboarding này -> không được thấy');
      const seenByMgrOwn = (resMgr.body.hrProcesses || []).some(q => q.id === onboardId);
      assert(seenByMgrOwn, 'MANAGER1 LÀ directManagerUsername của hồ sơ Onboarding onboardId -> phải được thấy');
    });

    // ===================== Đợt 4 (vá gap #1 Phần B, mục A.6 tài liệu thiết kế) — chặn Offboarding tự
    // Hoàn Tất khi thiếu người kế nhiệm, cho quản lý còn người báo cáo trực tiếp =====================

    let supOffboardId = null;
    // callCreateAction/callRecordAction KHÔNG tự cập nhật cache window.DB phía client (chỉ trả thẳng
    // {ok,item} từ server — DB chỉ được nạp lại mỗi khi loginAs()/proceedAfterAuth() chạy) -> lưu sẵn
    // taskId từ ngay kết quả tạo mới, KHÔNG dò lại qua DB.hrProcesses.find() giữa các bước (sẽ undefined).
    const supTaskId = {};

    await run.run('Offboarding SUP_MGR (đang là managerUsername của SUP_REPORT) -> tạo thành công, chưa có người kế nhiệm', async () => {
      const item = await page.evaluate(async () => (await callCreateAction('hrProcesses', {
        processType: 'OFFBOARDING', employeeUsername: 'nv.suptruong', lastWorkingDate: '2026-10-15', reason: 'Chuyển công tác',
        isManagerialPosition: true, directManagerUsername: 'mgr1'
      })).item);
      supOffboardId = item.id;
      item.tasks.forEach(t => { supTaskId[t.taskName] = t.taskId; });
      assertEqual(item.successorUsername, null, 'successorUsername phải rỗng lúc mới tạo (chọn ở bước Bàn Giao, không phải lúc tạo)');
      assert(!item.pendingSuccessor, 'pendingSuccessor chưa được tính lúc mới tạo (computeHrProcessProgress() chỉ chạy sau mỗi lần đổi trạng thái task, không chạy lúc tạo) -> phải falsy, không phải true');
    });

    await run.run('Hoàn thành/bỏ qua HẾT task bắt buộc của Offboarding SUP_MGR -> KHÔNG tự chuyển COMPLETED vì còn thiếu người kế nhiệm (pendingSuccessor=true)', async () => {
      // Task nhãn MANAGER chỉ canActOnHrTask được qua item.directManagerUsername === user.username ->
      // dùng MANAGER1 (mgr1), đúng người đã chọn làm Quản lý trực tiếp lúc tạo quy trình ở trên. Dùng
      // complete-task (chỉ cần canActOnHrTask) chứ không dùng skip-task (còn đòi canManageHrProcess,
      // MANAGER1 không phải creator/hrOffboardingManage nên sẽ bị chặn ở lớp đó).
      await loginAs(page, MANAGER1);
      let item = await page.evaluate(async (args) => (await callRecordAction('hrProcesses', args.id, 'complete-task', {
        taskId: args.taskId
      })).item, { id: supOffboardId, taskId: supTaskId['Bàn giao công việc'] });
      await loginAs(page, HR1);
      item = await page.evaluate(async (args) => (await callRecordAction('hrProcesses', args.id, 'complete-task', {
        taskId: args.taskId
      })).item, { id: supOffboardId, taskId: supTaskId['Thông báo cho phòng ban'] });
      await loginAs(page, IT1);
      item = await page.evaluate(async (args) => (await callRecordAction('hrProcesses', args.id, 'complete-task', {
        taskId: args.taskId
      })).item, { id: supOffboardId, taskId: supTaskId['Thu hồi thiết bị + khoá tài khoản'] });
      await loginAs(page, FIN1);
      item = await page.evaluate(async (args) => (await callRecordAction('hrProcesses', args.id, 'complete-task', {
        taskId: args.taskId
      })).item, { id: supOffboardId, taskId: supTaskId['Quyết toán lương/BHXH'] });
      await loginAs(page, HR1);
      // "Phỏng vấn nghỉ việc" không isRequired -> KHÔNG cần xử lý để allRequiredDone=true.
      assertEqual(item.status, 'IN_PROGRESS', 'KHÔNG được tự chuyển COMPLETED — SUP_MGR vẫn đang là managerUsername sống của SUP_REPORT, chưa có người kế nhiệm');
      assertEqual(item.pendingSuccessor, true, 'pendingSuccessor phải true — đây chính là lý do duy nhất còn chặn Hoàn Tất');
    });

    await run.run('Chỉ định người kế nhiệm: người KHÔNG quản lý quy trình (không phải creator/hrOffboardingManage/hrOffboardingProcessManage) -> 403; hrViewAll (chỉ xem) CŨNG bị chặn (LỖI ĐÃ VÁ)', async () => {
      // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao): canManageHrProcess() TRƯỚC ĐÂY coi
      // hrViewAll ngang admin (bypass toàn bộ) — nay hrViewAll CHỈ còn xem, phải bị chặn y hệt HR_NOPERM.
      await loginAs(page, HR_NOPERM);
      const err = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'assign-successor', { successorUsername: 'nv.kenhiem' }); return null; }
        catch (e) { return e.message; }
      }, supOffboardId);
      assertIncludes(err, 'không có quyền chỉ định người kế nhiệm', 'Người không quản lý quy trình này (không phải creator/hrOffboardingManage/admin/hrProcessManage) phải bị chặn');
      await loginAs(page, HR_VIEWER);
      const errViewer = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'assign-successor', { successorUsername: 'nv.kenhiem' }); return null; }
        catch (e) { return e.message; }
      }, supOffboardId);
      assertIncludes(errViewer, 'không có quyền chỉ định người kế nhiệm', 'hrViewAll (chỉ xem, KHÔNG có hrOffboardingProcessManage) phải bị chặn — trước đây bypass được y hệt admin, đây chính là lỗi vừa vá');
      await loginAs(page, HR1);
    });

    await run.run('Chỉ định người kế nhiệm: bỏ trống -> 400; chọn chính nhân viên đang nghỉ việc -> 400; tài khoản không tồn tại/đã khoá -> 400', async () => {
      const errEmpty = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'assign-successor', { successorUsername: '' }); return null; }
        catch (e) { return e.message; }
      }, supOffboardId);
      assertIncludes(errEmpty, 'Vui lòng chọn người kế nhiệm', 'Phải bắt buộc chọn người kế nhiệm');
      const errSelf = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'assign-successor', { successorUsername: 'nv.suptruong' }); return null; }
        catch (e) { return e.message; }
      }, supOffboardId);
      assertIncludes(errSelf, 'không thể là chính nhân viên đang nghỉ việc', 'Không được chọn chính người đang Offboarding làm người kế nhiệm của mình');
      const errBad = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'assign-successor', { successorUsername: 'khong-ton-tai' }); return null; }
        catch (e) { return e.message; }
      }, supOffboardId);
      assertIncludes(errBad, 'Không tìm thấy tài khoản người kế nhiệm này', 'Phải báo lỗi tài khoản người kế nhiệm không hợp lệ');
    });

    await run.run('Chỉ định người kế nhiệm hợp lệ (SUP_SUCCESSOR) -> ghi successorUsername/successorName + lịch sử, quy trình TỰ chuyển COMPLETED ngay (gate vừa được gỡ)', async () => {
      const result = await page.evaluate(async (id) => await callRecordAction('hrProcesses', id, 'assign-successor', { successorUsername: 'nv.kenhiem' }), supOffboardId);
      assertEqual(result.item.successorUsername, 'nv.kenhiem', 'successorUsername phải được ghi lại đúng');
      assertEqual(result.item.successorName, SUP_SUCCESSOR.name, 'successorName phải khớp tên hiển thị');
      assertEqual(result.item.pendingSuccessor, false, 'pendingSuccessor phải tắt ngay sau khi có người kế nhiệm');
      assertEqual(result.item.status, 'COMPLETED', 'Toàn bộ task bắt buộc đã xong từ trước — chỉ còn thiếu bước này — phải TỰ chuyển COMPLETED ngay trong action assign-successor');
      assert(result.item.history.some(h => h.action === 'SUCCESSOR_ASSIGNED' && h.detail.includes(SUP_SUCCESSOR.name)), 'Lịch sử phải ghi lại đúng sự kiện chỉ định người kế nhiệm kèm tên hiển thị');
    });

    await run.run('Chỉ định lại người kế nhiệm sau khi quy trình đã COMPLETED -> 409 (không còn ở trạng thái đang thực hiện)', async () => {
      const err = await page.evaluate(async (id) => {
        try { await callRecordAction('hrProcesses', id, 'assign-successor', { successorUsername: 'nv.kenhiem' }); return null; }
        catch (e) { return e.message; }
      }, supOffboardId);
      assertIncludes(err, 'không còn ở trạng thái đang thực hiện', 'Không được chỉ định lại sau khi quy trình đã Hoàn Tất');
    });

    // ===================== CHECKLIST MẪU (hrTaskTemplateManage) =====================

    await run.run('Sửa danh mục checklist mẫu (POST /api/data/hrTaskTemplates): người KHÔNG có hrTaskTemplateManage bị chặn (403), người có quyền sửa được', async () => {
      await loginAs(page, HR_NOPERM);
      const errNoPerm = await page.evaluate(async (templates) => {
        const res = await fetch('/api/data/hrTaskTemplates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(templates) });
        return res.ok ? null : (await res.json()).error;
      }, ONB_TEMPLATES);
      assert(!!errNoPerm, 'Người không có hrTaskTemplateManage/admin phải bị server chặn ghi danh mục checklist mẫu');

      await loginAs(page, HR_TEMPLATE_ADMIN);
      const okResult = await page.evaluate(async (templates) => {
        const res = await fetch('/api/data/hrTaskTemplates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(templates) });
        return res.ok;
      }, ONB_TEMPLATES);
      assert(okResult, 'hrTaskTemplateManage (dù KHÔNG có hrOnboardingManage/hrOffboardingManage) phải sửa được danh mục checklist mẫu');
      await loginAs(page, HR1);
    });

    // ===================== UI wiring (client) =====================

    await run.run('canAccessHrLifecycleModule(): HR_NOPERM (không quyền quản lý/xem, không liên quan quy trình nào) không vào được; HR1 vào được', async () => {
      await loginAs(page, HR_NOPERM);
      const canAccess = await page.evaluate(() => canAccessHrLifecycleModule(currentUser));
      assert(!canAccess, 'HR_NOPERM không có quyền nào liên quan và không phải creator/directManager/assignee của bất kỳ quy trình nào -> không được vào module');
      await loginAs(page, HR1);
      const canAccessHr1 = await page.evaluate(() => canAccessHrLifecycleModule(currentUser));
      assert(canAccessHr1, 'HR1 có hrOnboardingManage/hrOffboardingManage -> phải vào được module');
    });

    await run.run('setHrLifecycleView(LIST/MYTASKS/TEMPLATES) hiện đúng view + danh sách quy trình render không lỗi', async () => {
      await page.evaluate(() => { switchTab('hrLifecycle'); });
      const snap = await page.evaluate(() => {
        setHrLifecycleView('LIST');
        // hrpListFilterStatus mặc định 'IN_PROGRESS' (11/2026, theo yêu cầu người dùng — ẩn "Đã huỷ"
        // khỏi màn theo dõi mặc định, xem module-hrlifecycle.js) — onboardId (Trần Văn Mới) đã chuyển
        // COMPLETED ở 1 test TRƯỚC đó trong file này (hoàn thành hết task bắt buộc), nên tự đổi lại
        // "Tất cả" ở đây để xác nhận ĐÚNG việc render chứa đủ dữ liệu, không phải kiểm tra bộ lọc mặc định.
        setHrpListFilterStatus('ALL');
        const list = {
          listHidden: document.getElementById('hrpViewList').classList.contains('hidden'),
          myTasksHidden: document.getElementById('hrpViewMyTasks').classList.contains('hidden'),
          listHtml: document.getElementById('hrpListContainer').innerHTML
        };
        setHrLifecycleView('MYTASKS');
        const myTasks = {
          listHidden: document.getElementById('hrpViewList').classList.contains('hidden'),
          myTasksHidden: document.getElementById('hrpViewMyTasks').classList.contains('hidden')
        };
        return { list, myTasks };
      });
      assertEqual(snap.list.listHidden, false, 'View LIST phải hiện #hrpViewList');
      assertEqual(snap.list.myTasksHidden, true, 'View LIST phải ẩn #hrpViewMyTasks');
      assertIncludes(snap.list.listHtml, 'Trần Văn Mới', 'Danh sách quy trình phải hiện đúng hồ sơ Onboarding vừa tạo');
      assertEqual(snap.myTasks.listHidden, true, 'View MYTASKS phải ẩn #hrpViewList');
      assertEqual(snap.myTasks.myTasksHidden, false, 'View MYTASKS phải hiện #hrpViewMyTasks');
    });

    // ===================== "👤 Xem Hồ Sơ" (đợt 9/2026, theo phản hồi người dùng) — nút liên kết từ chi
    // tiết quy trình Onboarding sang thẳng Hồ Sơ Nhân Sự theo employeeCode =====================

    await run.run('"👤 Xem Hồ Sơ": KHÔNG hiện nếu người xem thiếu quyền xem/sửa toàn bộ Hồ Sơ Nhân Sự (HR1 chỉ có hrOnboardingManage)', async () => {
      const html = await page.evaluate((id) => { openHrProcessDetail(id); return document.getElementById('hrpDetailBody').innerHTML; }, onboardId);
      assert(!html.includes('openHrProfileFromProcess'), 'HR1 thiếu hrProfileManage/hrProfileFullView/hrProfileEdit -> KHÔNG được thấy nút này');
    });

    await run.run('"👤 Xem Hồ Sơ": CÓ hiện với người có hrProfileFullView, đúng data-arg0 = employeeCode (NV0001), CHỈ hiện cho ONBOARDING (không hiện ở Offboarding)', async () => {
      await loginAs(page, HR_PROFILE_VIEWER);
      const onbHtml = await page.evaluate((id) => { openHrProcessDetail(id); return document.getElementById('hrpDetailBody').innerHTML; }, onboardId);
      assertIncludes(onbHtml, 'data-op="openHrProfileFromProcess" data-arg0="NV0001"', 'Người có hrProfileFullView phải thấy nút, đúng employeeCode của quy trình Onboarding');

      const offbHtml = await page.evaluate((id) => { openHrProcessDetail(id); return document.getElementById('hrpDetailBody').innerHTML; }, offboardId);
      assert(!offbHtml.includes('openHrProfileFromProcess'), 'Offboarding KHÔNG có employeeCode/hồ sơ tự sinh theo cách này -> không hiện nút');
    });

    await run.run('Real click "👤 Xem Hồ Sơ": đóng modal Onboarding, chuyển sang Hồ Sơ Nhân Sự > Quản Lý Hồ Sơ, mở đúng employeeCode (readOnly)', async () => {
      await page.evaluate(() => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); });
      await page.evaluate((id) => { openHrProcessDetail(id); }, onboardId);
      // Stub tạm openHrpfDetailModal() (thay vì để gọi thật GET /api/hr-profile/by-code/..., route không
      // được mock ở testHarness.js — employeeProfiles là nhóm dữ liệu cực nhạy cảm, xem chú thích đầu
      // file) — chỉ để bắt lại đúng tham số được gọi, không kiểm phần render hồ sơ thật (đã có
      // test-hr-profile.js riêng cho việc đó).
      await page.evaluate(() => {
        window.__origOpenHrpfDetailModal = openHrpfDetailModal;
        window.__hrpfDetailCalls = [];
        openHrpfDetailModal = async (code, readOnly) => { window.__hrpfDetailCalls.push({ code, readOnly }); };
      });
      await page.click('[data-op="openHrProfileFromProcess"]');
      await page.waitForTimeout(200);
      const snap = await page.evaluate(() => ({
        modalHidden: document.getElementById('hrpDetailModal').classList.contains('hidden'),
        hrProfileSectionVisible: !document.getElementById('hrProfileSection').classList.contains('hidden'),
        activeHrProfileView,
        calls: window.__hrpfDetailCalls
      }));
      assertEqual(snap.modalHidden, true, 'Modal chi tiết Onboarding phải tự đóng lại');
      assertEqual(snap.hrProfileSectionVisible, true, 'Phải chuyển đúng sang tab Hồ Sơ Nhân Sự (#hrProfileSection hiện)');
      assertEqual(snap.activeHrProfileView, 'MANAGE', 'Phải mở đúng view Quản Lý Hồ Sơ (không phải Hồ Sơ Của Tôi)');
      assertEqual(snap.calls.length, 1, 'Phải gọi đúng 1 lần openHrpfDetailModal()');
      assertEqual(snap.calls[0].code, 'NV0001', 'Phải mở đúng employeeCode của quy trình Onboarding');
      assertEqual(snap.calls[0].readOnly, true, 'Phải mở ở chế độ chỉ xem (đối xứng nút "👁️ Xem" trong danh sách)');
      await page.evaluate(() => { openHrpfDetailModal = window.__origOpenHrpfDetailModal; });
      await loginAs(page, HR1);
    });

    // ===================== "📊 Xuất Excel" (10/2026, theo yêu cầu người dùng — Onboarding/Offboarding
    // CHỈ cần xuất, KHÔNG cần Tải Mẫu/Nhập) — mirror ĐÚNG khuôn exportBudgetLineExcel(): client tự dựng
    // columns/rows từ DB.hrProcesses (không bị chặn khỏi GET /api/data như employeeProfiles/
    // laborContracts), gọi downloadXlsxFromServer() dùng chung — stub lại hàm này để bắt payload thay vì
    // tải file thật, cùng khuôn test-budget-lines-excel.js. =====================

    await run.run('exportHrProcessExcel(): dựng đúng columns/rows từ danh sách đang hiện (tôn trọng bộ lọc Loại/Trạng Thái)', async () => {
      await page.evaluate(() => { switchTab('hrLifecycle'); setHrLifecycleView('LIST'); setHrpListFilterType('ALL'); setHrpListFilterStatus('ALL'); });
      const captured = await page.evaluate(() => {
        const originalFn = window.downloadXlsxFromServer;
        let captured = null;
        window.downloadXlsxFromServer = (fileName, sheetName, columns, rows) => { captured = { fileName, sheetName, columns, rows }; };
        exportHrProcessExcel();
        window.downloadXlsxFromServer = originalFn;
        return captured;
      });
      assert(!!captured, 'Phải gọi downloadXlsxFromServer() khi danh sách không rỗng');
      assertEqual(captured.fileName, 'Onboarding_Offboarding.xlsx');
      assert(captured.columns.some(c => c.key === 'code' && c.header === 'Mã NV / Tài Khoản'), 'Phải có cột Mã NV / Tài Khoản');
      assert(captured.columns.some(c => c.key === 'stage'), 'Phải có cột Giai Đoạn');
      const onbRow = captured.rows.find(r => r.code === 'NV0001');
      assert(!!onbRow, 'Phải có đúng dòng Onboarding NV0001 trong rows');
      assertEqual(onbRow.type, 'Onboarding');
      assertEqual(onbRow.fullName, 'Trần Văn Mới');
    });

    await run.run('exportHrProcessExcel(): lọc theo "ONBOARDING" -> chỉ xuất đúng dòng Onboarding, không lẫn Offboarding', async () => {
      await page.evaluate(() => { setHrpListFilterType('ONBOARDING'); });
      const captured = await page.evaluate(() => {
        let captured = null;
        window.downloadXlsxFromServer = (fileName, sheetName, columns, rows) => { captured = rows; };
        exportHrProcessExcel();
        return captured;
      });
      assert(captured.every(r => r.type === 'Onboarding'), 'Chỉ được có dòng Onboarding khi đang lọc ONBOARDING');
      assert(captured.length > 0, 'Phải có ít nhất 1 dòng Onboarding');
      await page.evaluate(() => { setHrpListFilterType('ALL'); });
    });

    await run.run('Real click nút "📊 Xuất Excel" trong action bar — không lỗi JS, gọi đúng exportHrProcessExcel()', async () => {
      await page.evaluate(() => {
        window.__exportHrProcessExcelCalled = false;
        window.__origExportHrProcessExcel = exportHrProcessExcel;
        exportHrProcessExcel = () => { window.__exportHrProcessExcelCalled = true; };
      });
      await page.click('[data-op="exportHrProcessExcel"]');
      await page.waitForTimeout(100);
      const called = await page.evaluate(() => window.__exportHrProcessExcelCalled);
      assertEqual(called, true, 'Click nút thật phải gọi đúng exportHrProcessExcel() qua bindCspDelegation');
      await page.evaluate(() => { exportHrProcessExcel = window.__origExportHrProcessExcel; });
    });

  } finally {
    await browser.close();
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-hr-lifecycle.js:', err);
  process.exitCode = 1;
});
