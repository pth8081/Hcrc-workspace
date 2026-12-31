// lib/hrProcessOnboardingCreate.js — createOnboardingProcessRecord() (10/2026, theo yêu cầu người dùng:
// thêm Nhập Excel hàng loạt "Theo Quy Trình" cho tab Onboarding) — TÁCH NGUYÊN VẸN (copy, KHÔNG đổi 1
// dòng hành vi) đoạn xử lý riêng cho hrProcesses/ONBOARDING đang nằm trong routes/create.js
// (router.post('/:moduleKey', ...)): sinh/đặt chỗ Mã Nhân Viên -> tạo hrProcesses qua
// validateAndPrepareCreate()/createForCollection() -> hook copy field cá nhân sang employeeProfiles
// DRAFT vừa đặt chỗ (processId/onboardingQueueStatus/currentAddress/nationalId/.../educationEntry).
//
// LÝ DO TÁCH: route nhập Excel hàng loạt mới (POST /api/records/hrProcesses/apply-create-import, xem
// routes/records.js) cần tạo NHIỀU bản ghi hrProcesses/ONBOARDING, mỗi dòng phải đi qua ĐÚNG chuỗi xử lý
// này (không có đường tắt bỏ qua business rule, đúng tinh thần "KHÔNG viết lại business rule mới" đã áp
// dụng cho mọi tính năng Nhập Excel Tạo Mới trước đây — xem lib/laborContractCreateImport.js). Thay vì
// copy-paste lại ~90 dòng logic (rủi ro lệch nhau dần theo thời gian), tách thành 1 hàm DÙNG CHUNG — cả
// route tạo tay đơn lẻ (routes/create.js) LẪN route nhập Excel hàng loạt đều gọi ĐÚNG hàm này.
//
// routes/create.js đã được sửa để gọi hàm này thay cho đoạn code inline cũ — hành vi route tạo tay đơn lẻ
// giữ NGUYÊN 100% (xem test-hr-process-onboarding-shared-create.js, so sánh trực tiếp kết quả route cũ
// trước/sau khi tách).
'use strict';

const { CREATE_MODULE_CONFIGS, CreateError, validateAndPrepareCreate } = require('./createValidation');
const { createForCollection, createForCollectionSerialized, getTrashItems, getAllForCollection } = require('./recordStore');
const { withLockedAppDataValue } = require('./appData');
const { assertPayloadFileUrlsOwnedByUser } = require('./uploadedFiles');
const { insertSystemLog } = require('./systemLogStore');
const employeeProfile = require('./employeeProfile');
const rehire = require('./rehire');

// payload: req.body gốc (hoặc 1 object tương đương dựng từ 1 dòng Excel) — HÀM NÀY MUTATE payload.employeeCode
// nếu để trống (giống hệt hành vi cũ ở routes/create.js), nên caller không nên tái sử dụng object này cho
// việc khác sau khi gọi. freshUser/appData: lấy từ req.freshUser / await getAllAppData() như route gốc.
// candidate: ứng viên tuyển dụng do máy chủ tra ra (lib/recruitOnboarding.js); trường cùng tên trong payload luôn bị bỏ (hrProcesses.extraValidate).
async function createOnboardingProcessRecord(payload, freshUser, appData, candidate = null) {
  const config = CREATE_MODULE_CONFIGS.hrProcesses;
  const trashedItems = await getTrashItems(config.dbKey);

  const choice = payload?.rehire || null; if (payload) delete payload.rehire; // lựa chọn tái tuyển (v33.86)
  const clientProvidedEmployeeCode = payload?.employeeCode ? String(payload.employeeCode).trim() : '';

  // PHÁT HIỆN mức Cao (re-audit lần 4): assertNationalIdNotDuplicated() (gọi bên trong extraValidate()
  // của validateAndPrepareCreate() ngay dưới) trước đây so khớp trên `appData.employeeProfiles` — 1
  // SNAPSHOT đọc đúng 1 LẦN ở ĐẦU request (routes/create.js, TRƯỚC khi vào hàm này), không bao giờ được
  // làm mới. 2 request tạo Onboarding cho 2 ứng viên KHÁC employeeCode nhưng CÙNG 1 số CCCD/CMND, gửi
  // gần như đồng thời, đều đọc được appData.employeeProfiles "chưa ai trùng CCCD" TRƯỚC khi bên nào kịp
  // GHI CCCD của mình xong (việc ghi CCCD vào employeeProfiles chỉ xảy ra SAU KHI hrProcesses đã tạo
  // xong, ở khối withLockedAppDataValue THỨ 2 cũ, tách biệt hẳn) — cả 2 cùng qua được chặn trùng, tạo ra
  // 2 hồ sơ nhân sự khác employeeCode nhưng cùng CCCD. Chỉ thêm getLockKey cho RIÊNG bước tạo hrProcesses
  // (kiểu operationOrders.getLockKey) KHÔNG đủ: nó chỉ serialize bước TẠO, không serialize giữa bước
  // KIỂM TRA (đọc appData.employeeProfiles cũ) và bước GHI CCCD thật (dùng key AppData khác). Mirror
  // ĐÚNG khuôn đã đúng từ trước ở createManualProfile() (routes/employeeProfile.js POST '/' — gọi
  // assertNationalIdNotDuplicated() với `list` là tham số FRESH của CHÍNH withLockedAppDataValue() bao
  // quanh, không phải snapshot appData cũ): gộp cả sinh/dành mã + bước tạo hrProcesses + ghi CCCD sau khi
  // tạo thành MỘT khối `withLockedAppDataValue('employeeProfiles', ...)` DUY NHẤT — mọi lần kiểm tra
  // trùng CCCD LUÔN đọc đúng dữ liệu MỚI NHẤT (đã có CCCD của request trước đó, nếu request đó đã hoàn
  // tất trước khi request này được cấp khoá). withLockedAppDataValue() tự rollback TOÀN BỘ (kể cả mã
  // nhân viên vừa sinh) nếu bất kỳ bước nào bên trong throw (xem transaction thật ở lib/appData.js) —
  // không còn để lại hồ sơ DRAFT "mồ côi" mang mã đã dành nếu tạo hrProcesses thất bại vì lý do khác.
  //
  // LỖI ĐÃ VÁ (12/2026, báo cáo thật người dùng kèm ảnh chụp màn hình — "sao lại tạo 2 onboarding trùng
  // nhau được, đây là bug à"): đoạn kiểm tra `clientProvidedEmployeeCode` NGAY DƯỚI đây (tái tuyển/dùng
  // lại mã cũ) TRƯỚC ĐÂY nằm ở ĐÂY, chạy so khớp trên CHÍNH `appData.employeeProfiles` — CÙNG 1 lỗi
  // snapshot-cũ-ngoài-khoá y hệt bug CCCD ở trên, chỉ khác đối tượng bị trùng (employeeCode đã gắn 1
  // processId thay vì CCCD). 2 lượt gửi "Tạo Onboarding" gần như đồng thời (bấm 2 lần, hoặc gửi lại do
  // mất kết nối/network chập chờn trên di động — ảnh người dùng gửi chụp từ điện thoại) cho CÙNG 1 mã
  // (rehire) đều có thể đọc được snapshot "chưa ai giữ mã này" trước khi bên nào kịp ghi processId của
  // mình xong, lọt cả 2 qua chặn trùng. Chuyển NGUYÊN khối kiểm tra này vào BÊN TRONG cùng
  // `withLockedAppDataValue('employeeProfiles', ...)` DUY NHẤT bên dưới — so khớp trên `arr` (bản mới
  // nhất ngay trong khoá), không phải `appData.employeeProfiles` (snapshot đọc từ đầu request).
  if (choice && clientProvidedEmployeeCode) await require('./employmentEnd').stampLeaverOf((appData.employeeProfiles || []).find(p => p.employeeCode === clientProvidedEmployeeCode), await getAllForCollection(config.dbKey));
  let record;
  await withLockedAppDataValue('employeeProfiles', async (list) => {
    const arr = Array.isArray(list) ? list : [];

    // MỚI (12/2026, theo yêu cầu TRỰC TIẾP người dùng, báo cáo thật kèm ảnh chụp — vẫn báo "0 mã đủ điều
    // kiện" dù rất nhiều quy trình đã Huỷ, nguyên nhân xác định qua script chẩn đoán: các mã này bị Huỷ
    // qua nút "✖ Hủy" ở tab "🕐 Hồ Sơ Onboarding" (POST .../onboarding-queue/cancel), route đó CỐ Ý GIỮ
    // NGUYÊN hồ sơ Nháp — xem employeeProfile.cancelOnboardingQueueProfile() — "để phục vụ báo cáo sau
    // này", KHÁC "Huỷ Quy Trình" (xoá hẳn hồ sơ Nháp). Hồ sơ còn sót này chỉ là 1 "mẩu ghi chú" (DRAFT,
    // chưa từng liên kết tài khoản nào) — không phải 1 nhân viên thật — nên KHÔNG nên coi là "đang giữ
    // mã". Nhận diện AN TOÀN qua CẢ 3 điều kiện (DRAFT + chưa liên kết tài khoản + đã đánh dấu Huỷ ở đúng
    // hàng đợi này) — 1 hồ sơ ACTIVE/INACTIVE thật hoặc đã liên kết tài khoản KHÔNG BAO GIỜ khớp cả 3,
    // nên không có rủi ro bỏ qua nhầm 1 nhân viên thật đang hoạt động.
    //
    // CHUYỂN SANG DÙNG CHUNG (12/2026, cùng đợt vá syncDraftProfileOnOnboardingEdited()/routes/records.js
    // bị bỏ sót khái niệm này — xem employeeProfile.isCancelledQueuePlaceholder() cho lý do đầy đủ):
    // dùng 1 định nghĩa DUY NHẤT thay vì khai báo trùng lặp, tránh lệch pha giữa các nơi kiểm tra.
    const isCancelledQueuePlaceholder = employeeProfile.isCancelledQueuePlaceholder;

    let releasedCodeReuse = false, plan = null;
    if (clientProvidedEmployeeCode) {
      const existing = arr.find(p => p.employeeCode === clientProvidedEmployeeCode && !isCancelledQueuePlaceholder(p));
      if (!existing) {
        // MỚI (12/2026, theo yêu cầu người dùng — "Onboarding không xác nhận làm việc mà tôi muốn lấy lại
        // mã đó để cấp cho nhân viên KHÁC thì xử lý ntn?"): trước đây NHÁNH NÀY LUÔN chặn 400 nếu hồ sơ
        // không còn tồn tại — đúng cho ca "gõ nhầm mã" (không có gì để Tái Tuyển), nhưng CHẶN OAN đúng ca
        // người dùng cần: quy trình CŨ bị Huỷ trước khi hoàn tất -> hồ sơ Nháp bị XOÁ hẳn -> mã đã "trống"
        // thật sự, không còn ai giữ. Khác Tái Tuyển (dùng lại hồ sơ CŨ của CHÍNH người cũ, cần đối chiếu
        // CCCD/Ngày sinh), đây là cấp LẠI đúng mã số cho 1 ỨNG VIÊN MỚI HOÀN TOÀN KHÁC — không có hồ sơ cũ
        // nào để đối chiếu danh tính, nên KHÔNG cần CCCD/Ngày sinh.
        //
        // SỬA LẠI (12/2026, theo yêu cầu TRỰC TIẾP người dùng — báo cáo thật kèm ảnh chụp: "Mã Đã Giải
        // Phóng" hiện TRỐNG dù rõ ràng có quy trình ONBOARDING đã Huỷ + mã hiện không còn ai giữ, VD
        // BL3900/BL3898 — "đây là command đã hủy nhưng mà lại không cho phép dùng lại... phải xử lý là
        // khi mà ấn đấy nó phải tìm lại tất cả những cái mã đã trong quy trình hủy và chưa tái sử dụng
        // thì cho phép sử dụng... so sánh với cả cái hiện tại mà chưa sử dụng mà cho phép sử dụng lại
        // luôn"): BẢN CŨ chỉ công nhận mã đã giải phóng nếu có cờ `employeeCodeReleased=true` — cờ này
        // CHỈ được ghi bởi `cleanupDraftProfileOnOnboardingClosed()` (routes/records.js), tức CHỈ áp dụng
        // cho quy trình bị Huỷ SAU KHI code đó đã deploy — mọi quy trình Huỷ TRƯỚC thời điểm đó (dữ liệu
        // lịch sử, như BL3900 Huỷ 08/12/2026) vĩnh viễn không có cờ, dù mã THẬT SỰ đã trống từ lâu.
        //
        // Thay vì dựa vào cờ ghi 1 lần lúc Huỷ (side-effect, có thể "hụt" với dữ liệu lịch sử), giờ tính
        // TRỰC TIẾP/SỐNG: 1 mã được coi là "đã giải phóng, có thể cấp lại" nếu (a) có ÍT NHẤT 1 quy trình
        // ONBOARDING mang đúng mã này đã CANCELLED (bằng chứng mã này THẬT SỰ từng tồn tại hợp lệ, không
        // phải gõ nhầm 1 mã chưa từng có) VÀ (b) `!existing` ở TRÊN đã xác nhận — ngay trong CHÍNH khoá
        // withLockedAppDataValue này, trên dữ liệu MỚI NHẤT — không còn employeeProfiles nào đang giữ mã
        // đó. (b) đã là bằng chứng "mã hiện trống" đáng tin hơn hẳn 1 cờ tĩnh ghi 1 lần trong quá khứ,
        // không cần thêm điều kiện `employeeCodeReleased` nữa. Cùng logic được áp dụng ở GET
        // /api/hr-profile/released-codes (routes/employeeProfile.js) để panel gợi ý khớp đúng điều kiện
        // cho phép thật ở đây — tránh lệch pha "gợi ý được nhưng gõ tay vẫn bị chặn" (hoặc ngược lại).
        const liveHrProcessesForReleaseCheck = await getAllForCollection(config.dbKey);
        const releasedBy = liveHrProcessesForReleaseCheck.find(p => p.employeeCode === clientProvidedEmployeeCode && p.processType === 'ONBOARDING' && p.status === 'CANCELLED');
        if (!releasedBy) {
          throw new CreateError(400, `Mã Nhân Viên "${clientProvidedEmployeeCode}" không có trong Hồ Sơ Nhân Sự — để TRỐNG ô Mã Nhân Viên nếu đây là nhân viên mới (hệ thống tự sinh mã), hoặc chọn lại đúng hồ sơ cũ qua "Kiểm Tra Nhân Sự Cũ"`);
        }
        releasedCodeReuse = true;
      } else {
      const reusableDraft = existing.status === 'DRAFT' && existing.processId == null;
      if (existing.status !== 'INACTIVE' && !reusableDraft) {
        const guidance = existing.status === 'ACTIVE'
          ? `Có thể hồ sơ này đã được Tái Tuyển qua màn Hồ Sơ Nhân Sự trước đó — vui lòng dùng chức năng "Kiểm Tra Nhân Sự Cũ" NGAY TRONG form Onboarding để tái tuyển (giữ đúng quy trình checklist), thay vì bấm Tái Tuyển ở Hồ Sơ Nhân Sự trước rồi mới quay lại đây.`
          : 'Để trống ô Mã Nhân Viên nếu đây là nhân viên mới.';
        throw new CreateError(409, `Mã Nhân Viên "${clientProvidedEmployeeCode}" đang gắn với 1 hồ sơ nhân sự khác đang hoạt động — chỉ tạo Onboarding theo mã cũ cho hồ sơ ĐÃ NGHỈ VIỆC (Tái Tuyển). ${guidance}`);
      }
      // LỖI ĐÃ VÁ (re-audit lần 7, mức Cao — "hrOnboardingManage đọc/ghi hồ sơ INACTIVE qua đường onboarding
      // queue"): tái tuyển (existing.status === 'INACTIVE') trước đây CHẤP NHẬN bất kỳ employeeCode client
      // gửi mà KHÔNG đối chiếu danh tính gì — khác hẳn đường "Kiểm Tra Nhân Sự Cũ" chính thức
      // (searchInactiveProfilesForRehire(), tra theo CCCD/CMND + Ngày sinh). 1 actor chỉ có hrOnboardingManage
      // (không có bất kỳ quyền Hồ Sơ Nhân Sự nào) đoán/biết mã nhân viên của BẤT KỲ người đã nghỉ việc nào
      // (mã dạng tuần tự, dễ đoán) có thể "tái tuyển" hồ sơ đó dù không phải người đang ứng tuyển thật — hồ
      // sơ chuyển sang onboardingQueueStatus=PENDING, mở khoá được PATCH /by-code (xem routes/employeeProfile.js)
      // để đọc/ghi dữ liệu hồ sơ CŨ. Bắt buộc đối chiếu CCCD/CMND HOẶC Ngày sinh (payload client gửi, cùng 2
      // field searchInactiveProfilesForRehire() đã dùng) khớp ĐÚNG hồ sơ INACTIVE trước khi cho tái tuyển qua
      // đường tạo Onboarding trực tiếp này — không khớp field nào (thiếu cả 2, hoặc có nhập nhưng SAI cả 2)
      // thì chặn 403, buộc dùng đúng "Kiểm Tra Nhân Sự Cũ" để tra cứu trước.
      if (existing.status === 'INACTIVE') {
        if (!rehire.isSamePersonForm(payload, existing, employeeProfile.resolveProfileDisplayName(existing, appData.users || [], await getAllForCollection(config.dbKey)))) {
          throw new CreateError(403, `Không thể Tái Tuyển hồ sơ "${clientProvidedEmployeeCode}" — CCCD/CMND hoặc Ngày sinh trong form không khớp hồ sơ cũ (số giấy tờ khác thì phải đúng cả Họ tên và Ngày sinh). Vui lòng dùng "Kiểm Tra Nhân Sự Cũ" trong form Onboarding để tra đúng hồ sơ trước khi Tái Tuyển.`);
        }
        plan = rehire.planRehire(existing, choice, String(payload?.startDate || '').slice(0, 10), { list: arr, contracts: await getAllForCollection('laborContracts'), processes: await getAllForCollection('hrProcesses'), users: appData.users, codes: appData.legalEntityCodes, entities: appData.legalEntities });
        payload.employeeCode = plan.code;
      }
      }
    }

    // LỖI ĐÃ VÁ (12/2026, cùng báo cáo trên — ảnh chụp 2 dòng Onboarding TRÙNG HỆT "Đoàn Ngọc Minh
    // (BL3898)", 1 dòng tiến độ 2/15, 1 dòng 0/15): khi để TRỐNG Mã Nhân Viên (ca thường gặp nhất, nhân
    // viên mới), KHÔNG hề có bước nào kiểm tra "đã có quy trình Onboarding ĐANG THỰC HIỆN nào khớp ĐÚNG
    // Họ Tên + Phòng Ban/Siêu Thị + Chức Danh hay chưa" trước khi tạo thêm — mỗi lượt gửi trùng (bấm 2
    // lần/mạng di động chập chờn gửi lại) đều tự sinh ra 1 Mã Nhân Viên MỚI KHÁC NHAU (generateEmployeeCode()
    // không có khái niệm "trùng ứng viên", chỉ đảm bảo KHÔNG trùng MÃ) nên không bị chặn trùng mã — thành
    // ra 2 quy trình hoàn toàn độc lập cho CÙNG 1 ứng viên. Đọc TRỰC TIẾP hrProcesses NGAY TRONG cùng khoá
    // employeeProfiles này (mọi lượt tạo Onboarding khác đều phải xếp hàng ở chính khoá này trước khi tới
    // được bước ghi hrProcesses bên dưới, nên không có race giữa đọc-kiểm tra ở đây và ghi thật) — chặn
    // NẾU đã có quy trình ONBOARDING nào `status === 'IN_PROGRESS'` khớp cả 3: Họ Tên (chuẩn hoá bỏ
    // khoảng trắng thừa + không phân biệt hoa/thường) + Phòng Ban/Siêu Thị + Chức Danh. KHÔNG áp dụng cho
    // nhánh `clientProvidedEmployeeCode` CHO TÁI TUYỂN THẬT (existing.status==='INACTIVE' ở trên) — Tái
    // Tuyển đã có bộ kiểm tra riêng theo mã + CCCD/Ngày sinh, đủ chặt, không cần thêm điều kiện theo tên
    // (tên có thể đổi/viết khác giữa 2 lần).
    //
    // LỖI ĐÃ VÁ (12/2026, báo cáo thật production kèm ảnh chụp — "Nguyễn Viết Trưởng" bị CODE_COLLISION_
    // BLOCKED ở CẢ 2 mã khác nhau (BL3900 VÀ BL3902) cho CÙNG 1 người — dấu hiệu rõ ràng đã có 2+ bản ghi
    // Onboarding trùng cho cùng ứng viên): điều kiện gốc `!clientProvidedEmployeeCode` TRƯỚC ĐÂY vô tình bỏ
    // qua kiểm tra trùng tên cho CẢ nhánh "cấp lại Mã Đã Giải Phóng cho ứng viên MỚI" (releasedCodeReuse)
    // — nhánh này CŨNG là ứng viên MỚI HOÀN TOÀN (giống hệt để trống Mã Nhân Viên), không phải Tái Tuyển,
    // nên PHẢI được kiểm tra trùng tên y hệt. Kịch bản xảy ra thật: 1 lượt gửi để TRỐNG Mã Nhân Viên tạo
    // thành công "Nguyễn Viết Trưởng" ở mã X (tự sinh) — HR không thấy phản hồi rõ ràng (mạng chập chờn),
    // gửi lại LẦN NỮA nhưng lần này chọn "♻️ Mã Đã Giải Phóng" (gõ sẵn mã Y) cho CÙNG người — nhánh
    // `clientProvidedEmployeeCode` bỏ qua hẳn kiểm tra trùng tên, tạo thêm 1 bản ghi Onboarding thứ 2 độc
    // lập cho cùng 1 người, ở mã KHÁC. Sửa: điều kiện giờ là "KHÔNG phải Tái Tuyển thật" — tức luôn kiểm
    // tra trùng tên trừ khi `clientProvidedEmployeeCode` VÀ KHÔNG PHẢI `releasedCodeReuse` (nghĩa là đang
    // đi qua nhánh `existing` ở trên, đúng ca Tái Tuyển có đối chiếu CCCD/Ngày sinh riêng).
    const normalizedFullName = String(payload?.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const normalizedDept = String(payload?.employeeDept || '').trim();
    const normalizedJobTitle = String(payload?.employeeJobTitle || '').trim();
    if ((!clientProvidedEmployeeCode || releasedCodeReuse) && normalizedFullName && normalizedDept && normalizedJobTitle) {
      const liveHrProcesses = await getAllForCollection(config.dbKey);
      const dup = liveHrProcesses.find(p => p.processType === 'ONBOARDING' && p.status === 'IN_PROGRESS'
        && String(p.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ') === normalizedFullName
        && String(p.employeeDept || '').trim() === normalizedDept
        && String(p.employeeJobTitle || '').trim() === normalizedJobTitle);
      if (dup) {
        throw new CreateError(409, `Đã có 1 quy trình Onboarding ĐANG THỰC HIỆN cho "${payload.fullName}" ở đúng vị trí này (Mã Nhân Viên: ${dup.employeeCode}, tạo lúc ${dup.createdAt}) — có thể do gửi trùng (bấm nút 2 lần, hoặc mạng chập chờn gửi lại). Vui lòng kiểm tra lại ở tab "🕐 Hồ Sơ Onboarding" trước khi tạo thêm.`);
      }
    }

    if (!clientProvidedEmployeeCode || releasedCodeReuse) {
      // releasedCodeReuse: dùng ĐÚNG mã HR đã gõ (đã xác nhận ở trên là mã THẬT SỰ đã giải phóng) thay vì
      // tự sinh mã mới — mọi bước CÒN LẠI (chặn trùng/log/tạo hồ sơ Nháp mới) giống hệt nhánh tự sinh.
      const code = clientProvidedEmployeeCode || employeeProfile.generateEmployeeCode(arr);
      // LỖI NGƯỜI DÙNG BÁO CÁO (12/2026, kèm ảnh chụp "Hoàng Văn Hiếu (BL3904)"/"Chu Thị Phương (BL3904)"
      // — 2 quy trình KHÁC NGƯỜI, CÙNG Mã Nhân Viên, cả 2 đều ĐANG THỰC HIỆN; hệ quả: màn "🕐 Hồ Sơ
      // Onboarding" tra chéo theo processId hiển thị SAI Phòng Ban/Chức Danh cho 1 trong 2 người, "Đồng
      // Bộ" bấm lại không sửa được vì bản chất là 2 quy trình đang tranh nhau CÙNG 1 hồ sơ nháp). Rà soát
      // sâu toàn bộ đường tạo Onboarding (tạo tay đơn lẻ + Nhập Excel hàng loạt, cả trong 1 lô lẫn 2 lô/2
      // request riêng biệt) không tìm lại được đúng cơ chế race cụ thể (mọi kịch bản race đã biết đều test
      // lại PASS) — HR xác nhận đây là 2 lượt tạo TAY RIÊNG BIỆT, CÁCH NHAU VÀI PHÚT (không phải bấm
      // trùng/mạng lỗi tức thời), nên nhiều khả năng còn 1 cơ chế khác CHƯA xác định được. Thêm lớp CHẮN
      // AN TOÀN CUỐI CÙNG tại đây — ĐỘC LẬP với giả định về nguyên nhân: đọc LẠI TRỰC TIẾP hrProcesses
      // NGAY TRONG CÙNG KHOÁ employeeProfiles (không có race giữa đọc-kiểm tra này và bước ghi thật bên
      // dưới), xác nhận chắc chắn KHÔNG CÓ quy trình ONBOARDING nào khác đang `IN_PROGRESS` lỡ dùng đúng
      // mã VỪA sinh. Nếu có (bất kể vì sao) — CHẶN CỨNG, không âm thầm tạo thêm 1 hồ sơ trùng mã nữa như
      // đã xảy ra, đồng thời ghi System Log đầy đủ thông tin CẢ 2 bên để có dấu vết điều tra tiếp (đúng
      // yêu cầu người dùng "cho tôi thêm log thao tác để xác định nguyên nhân chính xác hơn").
      const liveHrProcessesForCodeCheck = await getAllForCollection(config.dbKey);
      const codeCollision = liveHrProcessesForCodeCheck.find(p => p.processType === 'ONBOARDING' && p.status === 'IN_PROGRESS' && p.employeeCode === code);
      if (codeCollision) {
        const candidateDept = String(payload?.employeeDept || '').trim();
        const candidateJobTitle = String(payload?.employeeJobTitle || '').trim();
        await insertSystemLog({
          username: freshUser.username, fullName: freshUser.name, ipAddress: '',
          module: 'HR', actionType: 'CODE_COLLISION_BLOCKED',
          targetObject: code,
          description: `⛔ CHẶN tạo Onboarding: Mã Nhân Viên "${code}" vừa tự sinh cho "${payload?.fullName || ''}" (${candidateDept}/${candidateJobTitle}) nhưng ĐÃ TRÙNG với 1 quy trình Onboarding KHÁC đang thực hiện: "${codeCollision.fullName}" (${codeCollision.employeeDept || ''}/${codeCollision.employeeJobTitle || ''}, processId=${codeCollision.id}, tạo lúc ${codeCollision.createdAt} bởi ${codeCollision.creator || '?'}). Đã chặn, không tạo thêm hồ sơ trùng mã — cần IT kiểm tra lại dữ liệu employeeProfiles/hrProcesses quanh thời điểm này.`,
          status: 'FAILURE'
        }).catch((e) => console.error('Lỗi ghi System Log (CODE_COLLISION_BLOCKED):', e.message));
        throw new CreateError(500, `Lỗi hệ thống: Mã Nhân Viên "${code}" vừa được sinh ra nhưng phát hiện ĐANG TRÙNG với 1 quy trình Onboarding khác đang thực hiện ("${codeCollision.fullName}") — đã CHẶN lại để không ghi đè/trộn lẫn dữ liệu 2 người. Đã ghi System Log (mục "CODE_COLLISION_BLOCKED") — vui lòng thử "Tạo Onboarding" lại; nếu vẫn lặp lại, báo ngay IT kèm đúng thời điểm này.`);
      }
      payload.employeeCode = code;
      if (releasedCodeReuse) {
        // Gỡ hẳn (các) hồ sơ "mẩu ghi chú báo cáo" còn sót ở ĐÚNG mã này (xem isCancelledQueuePlaceholder ở
        // trên) TRƯỚC KHI tạo hồ sơ Nháp mới — bắt buộc, tránh 2 dòng employeeProfiles cùng chung 1
        // employeeCode (phá bất biến "employeeCode duy nhất" mà nhiều nơi khác dựa vào, VD GET /by-code/
        // :employeeCode, tra cứu theo mã ở Checklist/Chấm Công...). Không mất dữ liệu báo cáo có ý nghĩa —
        // lý do/thời điểm Huỷ đã được cascade ghi vào CHÍNH bản ghi hrProcesses (releasedBy.cancelReason/
        // history ở trên), không chỉ tồn tại riêng ở hồ sơ Nháp này.
        for (let i = arr.length - 1; i >= 0; i--) {
          if (arr[i].employeeCode === code && isCancelledQueuePlaceholder(arr[i])) arr.splice(i, 1);
        }
      }
      arr.push(employeeProfile.createDraftProfileForOnboarding(code, freshUser.username, freshUser.name));
    }

    // Tái tuyển: hồ sơ dùng lại giữ nguyên; sang công ty khác thì lập hồ sơ Nháp mã mới, chép thông tin cá nhân. Lựa chọn có hiệu lực khi hồ sơ được kích hoạt.
    if (plan) {
      const from = arr.find(p => p.employeeCode === clientProvidedEmployeeCode && p.status === 'INACTIVE'); let target = plan.target;
      if (!target) { target = employeeProfile.createDraftProfileForOnboarding(plan.code, freshUser.username, freshUser.name); rehire.carryOver(from, target); target.legalEntity = plan.record.legalEntity; arr.push(target); }
      if (target !== from) rehire.link(from, target);
      target.pendingRehire = { ...plan.record, prevProcessId: target.processId ?? null };
    }

    const freshAppData = { ...appData, employeeProfiles: arr };
    const builderFn = async (hrList) => {
      const rec = validateAndPrepareCreate('hrProcesses', payload, freshUser, hrList, freshAppData, trashedItems);
      await assertPayloadFileUrlsOwnedByUser(rec, freshUser);
      if (candidate) rec.candidate = candidate;
      if (plan) rec.rehire = plan.record;
      return rec;
    };
    record = config.getLockKey
      ? await createForCollectionSerialized(config.dbKey, config.getLockKey(payload, freshUser), builderFn)
      : await createForCollection(config.dbKey, builderFn);

    const idx = arr.findIndex(p => p.employeeCode === record.employeeCode);
    if (idx !== -1) arr[idx] = {
      ...arr[idx], processId: record.id, onboardingQueueStatus: 'PENDING',
      onboardingQueueCancelReason: null, onboardingQueueCancelledAt: null, onboardingQueueCancelledBy: null
    };
    if (idx !== -1 && (record.currentAddress || record.nationalId || record.gender || record.dateOfBirth
      || record.permanentAddress || record.nationalIdIssueDate || record.nationalIdIssuePlace
      || record.employmentType || record.workSchedule || record.phone || record.email)) {
      const onboardingProfileEdits = {};
      if (record.currentAddress) onboardingProfileEdits.currentAddress = record.currentAddress;
      if (record.nationalId) onboardingProfileEdits.nationalId = record.nationalId;
      if (record.gender) onboardingProfileEdits.gender = record.gender;
      if (record.dateOfBirth) onboardingProfileEdits.dateOfBirth = record.dateOfBirth;
      if (record.permanentAddress) onboardingProfileEdits.permanentAddress = record.permanentAddress;
      if (record.nationalIdIssueDate) onboardingProfileEdits.nationalIdIssueDate = record.nationalIdIssueDate;
      if (record.nationalIdIssuePlace) onboardingProfileEdits.nationalIdIssuePlace = record.nationalIdIssuePlace;
      if (record.employmentType) onboardingProfileEdits.employmentType = record.employmentType;
      if (record.workSchedule) onboardingProfileEdits.workSchedule = record.workSchedule;
      if (record.phone) onboardingProfileEdits.contactPhone = record.phone;
      if (record.email) onboardingProfileEdits.workEmail = record.email;
      employeeProfile.applyProfileEdit(
        arr[idx], onboardingProfileEdits, Object.keys(onboardingProfileEdits),
        freshUser.username, freshUser.name,
        { employmentTypes: appData.employmentTypes, workSchedules: appData.workSchedules, nationalIdIssuePlaces: appData.nationalIdIssuePlaces }
      );
    }
    if (idx !== -1 && record.educationEntry && (!Array.isArray(arr[idx].education) || arr[idx].education.length === 0)) {
      employeeProfile.applyProfileEdit(
        arr[idx], { education: [{ id: require('crypto').randomUUID(), ...record.educationEntry, graduationYear: null }] },
        ['education'], freshUser.username, freshUser.name
      );
    }
    // Tự gán Chức Vụ CHÍNH THỨC ngay lúc tạo Onboarding (11/2026, theo yêu cầu người dùng — xem
    // autoAssignOnboardingPosition()/lib/employeeProfile.js cho toàn bộ lý do/thiết kế). Dùng
    // appData.orgChartVersions (CÙNG snapshot đã dùng để chặn cứng employeeDept/employeeJobTitle ở
    // extraValidate() — lib/createValidation.js — không đọc lại DB cho nhất quán + đỡ 1 round-trip), còn
    // `arr` (danh sách employeeProfiles) LUÔN là bản MỚI NHẤT trong khoá withLockedAppDataValue này nên
    // đếm Định Biên (countCommittedProfilesForPositionKey) không bị lệch do race condition giữa nhiều
    // Onboarding tạo gần như đồng thời. KHÔNG được để lỗi ở đây làm hỏng cả việc tạo Onboarding (tính
    // năng tiện ích, không phải điều kiện bắt buộc) — bắt lỗi, log, bỏ qua, giữ nguyên hành vi cũ
    // (positionKey=null, HR tự gán tay sau) nếu có bất kỳ sự cố bất thường nào (VD Cơ Cấu Tổ Chức vừa bị
    // đổi version khác giữa lúc submit form và lúc chạy tới đây).
    if (idx !== -1) {
      try {
        const orgChart = require('./orgChart'); // require trễ — tránh vòng lặp require (cùng lý do createValidation.js đã nêu)
        const appliedOrgChartVersion = orgChart.getAppliedVersion(appData?.orgChartVersions || []);
        if (appliedOrgChartVersion) {
          const { warning } = employeeProfile.autoAssignOnboardingPosition(
            arr[idx], appliedOrgChartVersion, arr, record.employeeDept, record.employeeJobTitle,
            freshUser.username, freshUser.name
          );
          if (warning) record.positionAutoAssignWarning = warning;
        }
      } catch (err) {
        console.error('createOnboardingProcessRecord(): tự gán Chức Vụ lúc tạo Onboarding thất bại (bỏ qua, không chặn tạo Onboarding):', err.stack || err.message);
      }
    }
    return arr;
  });

  return record;
}

module.exports = { createOnboardingProcessRecord };
