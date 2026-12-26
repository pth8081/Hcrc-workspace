// defaults.js — Dữ liệu mặc định thuần (không phụ thuộc mssql), khớp 1:1 với initDatabase() gốc

const DEFAULT_MAP = {
  'Phòng Nhân Sự': { workflowId: 'WF_3STEP', approvers: { 1: ['ks_kiemsoat'], 2: ['nv_nhansu'], 3: ['sep_duyet'] } },
  'Phòng Kế Toán': { workflowId: 'WF_3STEP', approvers: { 1: ['ks_kiemsoat'], 2: ['nv_nhansu'], 3: ['sep_duyet'] } },
  'Phòng IT': { workflowId: 'WF_1STEP', approvers: { 1: ['sep_duyet'] } },
  'Ban Giám Đốc': { workflowId: 'WF_1STEP', approvers: { 1: ['sep_duyet'] } }
};

const DEFAULTS = {
  depts: ['Phòng Nhân Sự', 'Phòng Kế Toán', 'Phòng IT', 'Ban Giám Đốc'],

  // Khối/Ban (10/2026, yêu cầu người dùng) — nhóm CHA của Phòng Ban, dùng để LỌC ô "Phòng Ban" ở form
  // Người Dùng và ở Phân Quyền. Mảng phẳng OBJECT {id, name, depts:[]} (mirror carVehicleTypes — id tự
  // sinh client-side, KHÔNG có route cascade rename riêng như depts/stores vì user.khoiBan lưu THEO
  // `id` bất biến, không lưu theo `name` — đổi tên 1 Khối/Ban chỉ là sửa field `name` tại chỗ, không cần
  // cascade sang nơi nào khác). `depts` bên trong mỗi phần tử là mảng TÊN Phòng Ban (chuỗi, đối chiếu
  // trực tiếp với DB.depts) — CÓ cascade khi 1 tên Phòng Ban gốc đổi tên (xem cascadeDeptRename() ở
  // lib/catalogRename.js) để không lưu tên đã lỗi thời.
  deptGroups: [],

  // Danh Mục Siêu Thị — TÁCH RIÊNG khỏi depts ở trên (trước đây siêu thị bị gộp chung vào depts, dùng
  // chung 1 danh sách phẳng với phòng ban thật của khối văn phòng — xem admin UI "🏬 Quản Lý Danh Mục
  // Siêu Thị" + nút "Chuyển sang Danh Mục Siêu Thị" ở mỗi dòng Phòng Ban để di chuyển các tên đã có sẵn
  // sang đây, không đụng tới user/bản ghi cũ). user.dept vẫn LUÔN là 1 field chuỗi DUY NHẤT dùng chung
  // cho mọi workflow/quyền scope hiện có — giá trị chỉ khác nguồn chọn (DB.depts nếu Vị Trí = HO,
  // DB.stores nếu Vị Trí = Siêu Thị, xem uPosType/onUserPosTypeChange() ở index.html). Module Đồng Phục
  // (uniformPeriods) là nơi DUY NHẤT hiện đang dùng danh mục này làm nguồn chọn siêu thị.
  stores: [],

  // storeTypes (10/2026, yêu cầu người dùng — Báo Cáo Đánh Giá VSATTP): PHÂN LOẠI từng tên trong
  // DB.stores thành 'ST' (Siêu Thị) hoặc 'CH' (Cửa Hàng) — DB.stores TỰ NÓ vẫn là mảng phẳng KHÔNG đổi
  // hình dạng (rất nhiều nơi trong hệ thống đọc DB.stores như mảng chuỗi thuần, đổi hình dạng sẽ vỡ hàng
  // loạt chỗ) — tách riêng thành 1 catalog map độc lập { [tênSiêuThị]: 'ST'|'CH' }, tên KHÔNG có trong
  // map coi là "Chưa phân loại" (không tính vào Dashboard VSATTP tách ST/CH, xem
  // renderChecklistVsattpDashboard() ở module-checklist.js). Admin gán qua dropdown ngay tại màn Quản Lý
  // Danh Mục > Danh Mục Siêu Thị (renderStoreList(), module-admin.js) — ghi qua route chung
  // POST /api/data/storeTypes (admin-only, xem ADMIN_ONLY_KEYS ở routes/data.js), KHÔNG cascade khi đổi
  // tên siêu thị (rename hiếm xảy ra — nếu có, admin gán lại loại, không mất dữ liệu Dashboard đã tính).
  storeTypes: {},

  // storeExternalCodes (bổ sung sau Phase 1 MVP Kiểm Soát Hàng Hóa, 11/2026) — map "Mã Điểm" API Tồn Kho
  // BRGMART cho từng tên trong DB.stores { [tênSiêuThị]: '<maDiem>' }, admin gán tay ngay tại màn Quản Lý
  // Danh Mục > Danh Mục Siêu Thị (setStoreExternalCode(), module-admin.js — cùng khuôn storeTypes ở trên),
  // ghi qua route chung POST /api/data/storeExternalCodes (admin-only, xem ADMIN_ONLY_KEYS ở
  // routes/data.js). routes/shelfStock.js (GET /system-inventory) đọc map này để tự tra ĐÚNG maDiem theo
  // dept người đăng nhập trước khi lấy dữ liệu từ systemInventorySnapshot (jobs/inventorySync.js).
  // LỖI ĐÃ VÁ (11/2026, người dùng báo lưu bị chặn "Key không hợp lệ: storeExternalCodes"): key này đã
  // được khai báo đầy đủ ở mọi nơi khác (UI, route đọc, ADMIN_ONLY_KEYS) nhưng BỊ THIẾU SÓT ở đây —
  // VALID_KEYS (routes/data.js) chỉ xây từ Object.keys(DEFAULTS) nên thiếu dòng này khiến route lưu
  // chung luôn từ chối key này dù hợp lệ, và seedDefaults() cũng không tạo nổi giá trị mặc định lúc
  // khởi động (chỉ seed key có mặt trong DEFAULTS).
  storeExternalCodes: {},
  hoLocationCodes: {},

  // Danh mục "Các Loại Giấy Phép" (module Giấy Phép, Hành Chính) — nguồn gợi ý cho ô "Tên giấy phép /
  // Loại giấy phép" (widget sdd), tự học thêm khi ai đó gõ loại mới (xem uploadLicense() ở index.html),
  // admin quản lý/dọn ở màn Quản Lý Danh Mục (saveLicenseType()/deleteLicenseType()).
  licenseTypes: [],

  cats: ['Quy trình / Quy định', 'Báo cáo tài chính', 'Hợp đồng / Hồ sơ'],

  // Viết tắt Phòng ban/Phân loại Tài liệu — dùng để tự sinh Mã Tài Liệu (xem generateDocCode() trong
  // index.html: <viết tắt Phân loại>-<viết tắt Phòng ban>-<số thứ tự>). Rỗng mặc định — nếu 1 tên chưa
  // có viết tắt riêng ở đây, client tự suy ra (chữ cái đầu mỗi từ, bỏ dấu) làm giá trị tạm; admin có
  // thể sửa lại bất cứ lúc nào tại màn Quản Lý Danh Mục, áp dụng ngay không cần duyệt.
  deptAbbrs: {},
  docCatAbbrs: {},
  // Danh sách phần mở rộng cho phép tải lên theo TỪNG MODULE nghiệp vụ (key: 'doc'/'submission'/
  // 'contract'/'car'/'meeting'/'minutes'/'office'/'internal' — xem UPLOAD_MODULE_LIST trong
  // index.html), admin cấu hình lại tuỳ ý ở Hệ Thống → "📎 Loại Tệp". Mặc định GIỚI HẠN chỉ .pdf/.docx/
  // .xlsx cho 8 module tài liệu/hồ sơ thông thường này. KHÔNG có key "periodicReport" ở đây — module Báo
  // Cáo Định Kỳ trước đây cần tải lên cả .pptx (đã BỎ HẲN hình thức nộp PowerPoint, chỉ còn PDF, xem
  // VERSION.md) nên chưa từng đưa vào màn cấu hình 3 định dạng ở đây — vẫn dùng nguyên danh sách mặc
  // định chung ALLOWED_EXT (xem routes/upload.js), không giới hạn riêng qua màn này.
  uploadFileTypeConfig: {
    doc: ['.pdf', '.docx', '.xlsx'],
    submission: ['.pdf', '.docx', '.xlsx'],
    contract: ['.pdf', '.docx', '.xlsx'],
    car: ['.pdf', '.docx', '.xlsx'],
    meeting: ['.pdf', '.docx', '.xlsx'],
    minutes: ['.pdf', '.docx', '.xlsx'],
    office: ['.pdf', '.docx', '.xlsx'],
    internal: ['.pdf', '.docx', '.xlsx'],
    // trainingTestImage (Ngân Hàng Câu Hỏi hỗ trợ ảnh minh hoạ câu hỏi) — CHỈ ảnh, khác 8 module trên
    // (tài liệu văn phòng .pdf/.docx/.xlsx) — xem UPLOAD_MODULE_LIST trong module-tailieu.js. Chỉ áp
    // dụng cho CSDL hoàn toàn mới (seedDefaults.js không tự thêm sub-key này vào 1 key
    // "uploadFileTypeConfig" đã tồn tại sẵn ở hệ thống đang chạy) — routes/upload.js có map mặc định
    // riêng (MODULE_DEFAULT_ALLOWED_EXT) để cùng giá trị này áp dụng được cho cả hệ thống đang chạy.
    trainingTestImage: ['.jpg', '.jpeg', '.png', '.webp']
  },
  // Giới hạn dung lượng tối đa (MB) riêng cho từng module, cùng danh sách key với uploadFileTypeConfig
  // ở trên — admin cấu hình ở Hệ Thống → "📎 Quản Lý Tệp File". Rỗng/không có key = dùng nguyên giới
  // hạn CHUNG toàn hệ thống (env UPLOAD_MAX_MB, mặc định 20MB, xem routes/upload.js) — giá trị ở đây
  // chỉ có thể SIẾT CHẶT thêm cho riêng module đó, không thể vượt quá giới hạn chung.
  // trainingTestImage: 5MB mặc định — ảnh câu hỏi không cần lớn, cùng lý do MODULE_DEFAULT_MAX_MB ở
  // routes/upload.js áp dụng cho hệ thống đang chạy.
  uploadSizeLimitConfig: { trainingTestImage: 5 },
  // Viết tắt Loại Pháp Lý hợp đồng — dùng sinh Mã Hợp Đồng (xem generateContractCode() trong
  // index.html: HCRC-<viết tắt Phòng ban>-<viết tắt Loại Pháp Lý>-<số thứ tự>), cùng mô hình với
  // deptAbbrs/docCatAbbrs ở trên (rỗng mặc định, client tự suy ra nếu chưa cấu hình).
  contractTypeAbbrs: {},

  // Danh sách chức danh — dùng cho field "Chức danh" trong hồ sơ user (hiện kèm tên trên các chân ký
  // phê duyệt). Chỉ 1 danh sách dùng chung toàn hệ thống, admin thêm/xoá tại màn Quản trị (giống hệt
  // mô hình depts/cats ở trên).
  jobTitles: ['Nhân viên', 'Chuyên viên', 'Trưởng phòng', 'Phó phòng', 'Giám đốc', 'Phó giám đốc', 'Tổng Giám Đốc', 'Chủ Tịch'],
  // Danh sách chức danh RIÊNG cho nhân viên SIÊU THỊ (posType==='STORE') — TÁCH khỏi jobTitles ở trên
  // (khối Văn Phòng/HO), dùng cho field "Chức danh" của user posType STORE ở form Người Dùng đầy đủ.
  // Dạng {label}[] (khác jobTitles là mảng chuỗi phẳng) — trước đây còn cờ restrictedFromSelfService
  // (dùng riêng cho sub-tab "Quản Lý Nhân Viên Siêu Thị" ở Đồng Phục, đã gỡ hẳn cùng sub-tab đó).
  storeJobTitles: [],
  // Vị Trí Làm Việc (10/2026, yêu cầu trực tiếp người dùng — TÁCH khỏi khái niệm "Chức Danh", đặt tên
  // "Vị Trí Làm Việc" khớp thuật ngữ Cơ Cấu Tổ Chức đã dùng sẵn cho posType, xem
  // orgChartNodePosTypeSelect ở index.html): danh mục MỞ liệt kê mọi giá trị posType hợp lệ, thay cho 2
  // giá trị cứng "HO"/"STORE" trước đây. 2 mục "HO"/"STORE" (builtin:true, KHÔNG được đổi/xoá key — xem
  // routes/positionTypes.js) tiếp tục dùng NGUYÊN hạ tầng cũ (DB.depts/DB.jobTitles cho HO,
  // DB.stores/DB.storeJobTitles cho STORE — không đổi gì, không migrate dữ liệu). Vị Trí Làm Việc MỚI
  // admin tự thêm (VD "Kho") mang theo ĐÚNG 1 cặp danh mục con RIÊNG (locations[]/jobTitles[], dạng chuỗi
  // phẳng) — không dùng chung DB.depts/DB.stores, khớp yêu cầu "mỗi Vị Trí có danh sách địa điểm + Chức
  // Danh riêng, giống khuôn Siêu Thị". PHẠM VI GIAI ĐOẠN 1 (đã xác nhận với người dùng): chỉ áp dụng ở
  // form Người Dùng/Import Excel/Phòng Ban-Chức Danh cascading/Vị Trí Kiêm Nhiệm — các tính năng nghiệp
  // vụ khác hiện CHỈ nhận biết HO/STORE (Checklist tự đánh giá Siêu Thị, mô hình ca kíp Công&Phép/Lương,
  // validate bắt buộc HR Onboarding, bộ duyệt hỗn hợp Vận Hành...) TẠM giữ nguyên hành vi cũ, không tự
  // động áp dụng cho Vị Trí Làm Việc mới — xem ghi chú trong VERSION.md đợt merge này.
  positionTypes: [
    { key: 'HO', label: 'HO (Văn phòng)', builtin: true },
    { key: 'STORE', label: 'Siêu Thị', builtin: true }
  ],
  // Loại đào tạo (module con "Truyền Thông Nội Bộ" > Đào tạo, tạm thời) — phân loại Kho Tài Liệu và Lớp
  // Học, cùng cơ chế mở như jobTitles ở trên (danh sách nhãn hiển thị thuần, không có tra cứu phụ thuộc).
  trainingCategories: [],
  // Cấp Bậc (10/2026, theo yêu cầu người dùng "cho cấu hình trong danh mục để mình chọn") — danh mục MỞ
  // dùng cho field "Cấp Bậc" của node POSITION ở Cơ Cấu Tổ Chức (orgChartNodeJobGradeInput), cùng cơ chế
  // mở như jobTitles ở trên (danh sách nhãn hiển thị thuần, admin thêm/xoá tại Quản Lý Danh Mục). jobGrade
  // trên node POSITION (lib/orgChart.js) VẪN LÀ CHUỖI TỰ DO (không ép phải khớp đúng 1 giá trị trong danh
  // mục này) — cùng mức ràng buộc "mềm" như jobTitle (gợi ý qua sdd widget, không chặn tự gõ giá trị mới).
  jobGrades: [],
  // Chức Danh ↔ Cấp Bậc (Gợi ý mặc định, 10/2026, theo yêu cầu người dùng) — {jobTitle, jobGrade}[],
  // UNIQUE theo jobTitle (1 chức danh chỉ có 1 cấp bậc mặc định). CHỈ dùng để TỰ ĐIỀN gợi ý ô "Cấp Bậc"
  // khi Thêm/Sửa Vị Trí ở Cơ Cấu Tổ Chức (xem applyJobTitleGradeDefaultSuggestion(), module-orgchart.js)
  // — KHÔNG ép buộc, giữ đúng tinh thần "mềm" như jobTitle/jobGrade ở trên: admin/HR vẫn gõ/sửa tay cấp
  // bậc thật sau khi được tự điền, map này không phải nguồn sự thật duy nhất (cùng 1 chức danh có thể có
  // ngoại lệ khác cấp bậc tuỳ phòng ban/thâm niên).
  jobTitleGradeDefaults: [],
  // Lý Do Nghỉ Việc (10/2026, theo yêu cầu người dùng, đối chiếu mẫu Excel "LIST_LYDO_NGHIVIEC") — danh
  // mục MỞ cho field "Lý do nghỉ việc" (TÁCH khỏi ô "Lý do / Ghi chú" tự do có sẵn trên form Offboarding —
  // xem hrpOffbResignationReason ở module-hrlifecycle.js) để báo cáo thống kê được theo đúng nhóm lý do.
  resignationReasons: [],
  // Loại Kỷ Luật (10/2026, theo yêu cầu người dùng, đối chiếu mục "Số kỷ luật" ở mẫu Excel Bao_cao_thang)
  // — danh mục MỞ cho field "Loại kỷ luật" của disciplinaryActions[] trên hồ sơ Nhân Sự (lib/employeeProfile.js).
  disciplinaryTypes: [],

  // Từ khoá nhạy cảm dùng để QUÉT (không CHẶN) bình luận ở Truyền Thông Nội Bộ — xem
  // addInternalPostComment() ở lib/recordActions.js. Khác jobTitles/trainingCategories ở trên (danh
  // sách nhãn hiển thị thuần), đây là dữ liệu cấu hình chính sách kiểm duyệt nên đặt trong
  // ADMIN_ONLY_KEYS (routes/data.js) — chỉ admin sửa được, không mở như các danh mục thuần khác.
  // category: 'TUC_TIU' | 'TIEU_CUC' | 'CUC_DOAN' | 'PHAN_DONG'. Seed sẵn 1 danh sách mẫu tối thiểu cho
  // TUC_TIU/TIEU_CUC để dùng ngay; CỐ Ý để TRỐNG CUC_DOAN/PHAN_DONG — không có căn cứ chung phù hợp
  // cho mọi doanh nghiệp, để admin công ty tự nhập theo tiêu chí nội bộ.
  sensitiveKeywords: [
    { id: 1, term: 'đm', category: 'TUC_TIU' },
    { id: 2, term: 'đéo', category: 'TUC_TIU' },
    { id: 3, term: 'vcl', category: 'TUC_TIU' },
    { id: 4, term: 'vãi lồn', category: 'TUC_TIU' },
    { id: 5, term: 'thằng chó', category: 'TUC_TIU' },
    { id: 6, term: 'con chó', category: 'TUC_TIU' },
    { id: 7, term: 'ngu như chó', category: 'TIEU_CUC' },
    { id: 8, term: 'đồ rác rưởi', category: 'TIEU_CUC' },
    { id: 9, term: 'sa thải hết đi', category: 'TIEU_CUC' }
  ],

  // Danh sách "Loại Tờ Trình" — TRƯỚC ĐÂY gõ cứng trong index.html (const SUBMISSION_TYPES), giờ
  // chuyển thành dữ liệu để admin tự thêm/bớt tại màn Biểu Mẫu (nút Sửa trường mặc định "Loại Tờ
  // Trình"). GIỮ NGUYÊN đúng key/label hiện có để không đổi hành vi cho dữ liệu cũ (submissionType
  // DeptWorkflows đang tra cứu theo các key này — xem getSubmissionDeptWorkflowConfig() trong
  // index.html + lib/createValidation.js).
  submissionTypes: [
    { key: 'CHU_TRUONG', label: 'Tờ trình xin chủ trương' },
    { key: 'KINH_PHI', label: 'Tờ trình duyệt kinh phí' },
    { key: 'NHAN_SU', label: 'Tờ trình nhân sự / bổ nhiệm' },
    { key: 'QUY_CHE', label: 'Tờ trình ban hành Quy chế / Quy định' },
    { key: 'KHAC', label: 'Tờ trình khác' }
  ],

  // "Chuyên đề" gắn cho bài viết Nhịp Sống HCRC (type NEWS trong internalPosts) — cùng khuôn
  // submissionTypes ở trên ({key,label}, admin tự thêm/bớt). ADMIN_ONLY_KEYS (routes/data.js) vì đây là
  // dữ liệu phân loại nội dung, tương đương submissionTypes chứ không phải danh sách nhãn thuần.
  internalNewsCategories: [
    { key: 'THI_DUA', label: 'Chương trình thi đua' },
    { key: 'GAN_KET', label: 'Sự kiện & Gắn kết' },
    { key: 'HOC_TAP', label: 'Góc học tập' },
    { key: 'HOAT_DONG_CHUNG', label: 'Hoạt động chung' },
    { key: 'KHAC', label: 'Khác' }
  ],

  // "Chuyên đề" gắn cho bài viết Góc Chia Sẻ (type SHARE trong internalPosts) — DÙNG CHUNG field name
  // postCategory với internalNewsCategories ở trên nhưng bộ giá trị khác (SHARE là nội dung cá nhân
  // CBNV tự chia sẻ, khác hẳn nội dung do Ban Truyền Thông đăng ở Nhịp Sống HCRC).
  internalShareCategories: [
    { key: 'CONG_VIEC', label: 'Góc công việc' },
    { key: 'DOI_SONG', label: 'Góc đời sống' },
    { key: 'DONG_NGHIEP', label: 'Góc đồng nghiệp' },
    { key: 'SANG_TAO', label: 'Góc sáng tạo' }
  ],

  // Danh sách "Loại Pháp Lý" (Hợp đồng) và "Đăng Ký Sử Dụng Loại Xe" — TRƯỚC ĐÂY gõ cứng thẳng
  // <option> trong HTML, giờ chuyển thành dữ liệu để admin tự thêm/bớt (nút Sửa trường mặc định
  // tương ứng ở màn Biểu Mẫu). Giữ nguyên đúng các giá trị hiện có.
  contractTypes: ['Hợp đồng kinh tế', 'Hợp đồng lao động', 'Giấy phép kinh doanh / Pháp lý', 'Thỏa thuận bảo mật (NDA)', 'Phụ lục hợp đồng'],
  carTypes: ['5 chỗ', '7 chỗ'],

  // employmentTypes/workSchedules (đợt "Onboarding/Hồ Sơ theo Excel mẫu" 10/2026, theo yêu cầu người dùng
  // "để sau này tôi có thể sửa, thêm thông tin Hình thức làm việc và Thời gian làm việc") — employmentTypes
  // TRƯỚC ĐÂY là Set cố định trong code (lib/employeeProfile.js), workSchedules là field MỚI cùng đợt —
  // cả 2 chuyển thành dữ liệu để admin tự thêm/bớt qua màn Biểu Mẫu (CORE_FIELD_MANIFEST.HR_ONBOARDING/
  // HR_PROFILE, optionsKey 'employmentTypes'/'workSchedules'), cùng khuôn contractTypes/carTypes ở trên.
  employmentTypes: ['Chính thức', 'Thời vụ', 'Bán thời gian', 'Cộng tác viên'],
  workSchedules: ['Giờ hành chính', 'Ca sáng', 'Ca chiều', 'Ca tối', 'Theo ca xoay'],

  // legalEntities/specialLaborStatuses/currentWorkStatusDetails/nationalIdIssuePlaces (10/2026, đối
  // chiếu file Excel "Template_Quan_ly_ho_so_nhan_su" 90 trường, theo yêu cầu người dùng) — 4 danh mục
  // MỞ mới, cùng khuôn flat-array employmentTypes/workSchedules ở trên (admin tự thêm/bớt qua Quản Lý
  // Danh Mục, GENERIC_SIMPLE_CATALOGS ở module-admin.js). Giá trị mặc định khớp đúng Set hằng tương ứng
  // ở lib/employeeProfile.js (LEGAL_ENTITIES/CURRENT_WORK_STATUS_DETAILS/NATIONAL_ID_ISSUE_PLACES — các
  // Set đó giờ CHỈ còn là fallback khi nơi gọi applyProfileEdit() không truyền catalogs thật qua options).
  legalEntities: ['Công ty TNHH HCRC'],
  specialLaborStatuses: [],
  currentWorkStatusDetails: ['Hưu trí', 'HĐ thứ 2', 'Không lương', 'Nghỉ ốm dài ngày', 'Nghỉ thai sản', 'Khác'],
  nationalIdIssuePlaces: ['Bộ Công An', 'Cục cảnh sát QLHC về TTXH', 'Cục cảnh sát ĐKQL cư trú và DLQG về dân cư'],
  // educationDegrees (10/2026, báo cáo rà soát mẫu Excel mới — câu trả lời người dùng cho cột "Trình
  // độ": chuyển từ gõ tự do sang droplist) — cùng khuôn flat-array GỢI Ý như 4 danh mục ngay trên,
  // dùng cho ô "Trình độ" trong khối Học Vấn ở Hồ Sơ Nhân Sự (education[].degree).
  educationDegrees: ['Trung Cấp', 'Cao Đẳng', 'Đại Học', 'Sau Đại Học'],

  // relationshipTypes/nationalities/contractAmendmentTypes/contractTerminationReasons (11/2026, theo yêu
  // cầu người dùng rà soát "các trường có nút select chọn nhưng đang để nhập tay" ở Onboarding/Hồ Sơ
  // Nhân Sự/Quản Lý Hợp Đồng) — cùng khuôn flat-array GENERIC_SIMPLE_CATALOGS như 5 danh mục ngay trên,
  // gom chung vào đúng khối "Danh Mục Nhân Sự" (fuchsia) ở Quản Lý Danh Mục, KHÔNG tạo khu vực riêng.
  relationshipTypes: ['Vợ/Chồng', 'Con', 'Cha', 'Mẹ', 'Anh/Chị/Em', 'Ông/Bà', 'Khác'],
  nationalities: ['Việt Nam'],
  // contractAmendmentTypes: dùng cho ô "Loại thay đổi" ở Lịch Sử Thay Đổi (Phụ Lục) Hợp Đồng Lao Động —
  // VẪN giữ được ô nhập tay khi chọn "Khác" (xem renderHrcAmendmentTypeSelect() ở module-hopdonglaodong.js),
  // không mất tính linh hoạt mô tả tự do kèm cờ "là giá trị tiền" đã có từ trước.
  contractAmendmentTypes: ['Tăng lương', 'Đổi chức danh', 'Gia hạn hợp đồng', 'Đổi phòng ban', 'Khác'],
  // contractTerminationReasons: dùng cho modal "Lý do chấm dứt hợp đồng" (THAY cho prompt() trình duyệt
  // cũ) — xem closeHrContractManual() ở module-hopdonglaodong.js.
  contractTerminationReasons: ['Hết hạn hợp đồng', 'Nghỉ việc tự nguyện', 'Sa thải', 'Thỏa thuận chấm dứt', 'Khác'],
  // maritalStatuses (11/2026, theo yêu cầu người dùng "đưa luôn Tình trạng hôn nhân vào danh mục") —
  // cùng khuôn flat-array GENERIC_SIMPLE_CATALOGS như các danh mục ngay trên, giá trị mặc định khớp
  // đúng Set hằng cũ MARITAL_STATUSES ở lib/employeeProfile.js (giờ chỉ còn là fallback).
  maritalStatuses: ['Độc thân', 'Đã kết hôn', 'Đã ly hôn'],

  // laborContractTypes (11/2026, theo yêu cầu người dùng "loại hợp đồng Dự kiến đang chưa có trong danh
  // mục, cho vào danh mục cho chuẩn" — xác nhận dùng CHUNG 1 danh mục cho CẢ "Loại HĐLĐ Dự Kiến"
  // (hrProcesses.plannedContractType, Onboarding) lẫn "Loại Hợp Đồng" thật (laborContracts.contractType))
  // — KHÁC khuôn flat-array ở trên: mảng OBJECT {id, label, isSystemDefault, order} vì cần phân biệt 3
  // mã HỆ THỐNG khoá cứng (`id` CHÍNH LÀ mã nghiệp vụ PROBATION/FIXED_TERM/INDEFINITE mà
  // lib/laborContract.js dùng để tính tiến trình thử việc -> chính thức + áp giới hạn pháp luật "tối đa
  // 2 lần gia hạn Xác Định Thời Hạn" — xem CONTRACT_TYPES ở đó, KHÔNG đổi) với loại TUỲ BIẾN admin tự
  // thêm (id tự sinh dạng chuỗi, KHÔNG áp giới hạn gia hạn nào — người dùng xác nhận "để tự do"). Đổi
  // NHÃN (label) của 3 mã hệ thống không cần cascade gì (mọi nơi lưu `id` bất biến, không lưu label).
  laborContractTypes: [
    { id: 'PROBATION', label: 'Thử việc', isSystemDefault: true, order: 0 },
    { id: 'FIXED_TERM', label: 'Xác định thời hạn', isSystemDefault: true, order: 1 },
    { id: 'INDEFINITE', label: 'Vô thời hạn', isSystemDefault: true, order: 2 }
  ],

  // deptCodeMap (10/2026, báo cáo rà soát mẫu Excel mới — "Mã bộ phận") — object {<tên bộ phận>: <mã>},
  // tự gán MỚI khi gặp tên bộ phận lần đầu (xem ensureDeptCode() ở routes/employeeProfile.js,
  // generateDeptCode() ở lib/employeeProfile.js) — KHÔNG seed tay trước, bắt đầu rỗng.
  deptCodeMap: {},

  // "Danh Mục" của ô Yêu Cầu Hỗ Trợ IT — TRƯỚC ĐÂY gõ cứng <option> trong index.html (IT_TICKET_CATEGORY_LABELS),
  // giờ chuyển thành dữ liệu để admin tự thêm/bớt/đổi nhãn tại màn Biểu Mẫu (CORE_FIELD_MANIFEST.IT_TICKET,
  // optionsKey 'itTicketCategories', optionsIsKeyLabel:true — GIỮ NGUYÊN đúng key hiện có để không mồ côi
  // giá trị t.category đã lưu trên các ticket cũ, cùng khuôn submissionTypes/internalNewsCategories ở trên).
  itTicketCategories: [
    { key: 'HARDWARE', label: '🖥️ Phần cứng' },
    { key: 'SOFTWARE', label: '💿 Phần mềm' },
    { key: 'NETWORK', label: '🌐 Mạng / Internet' },
    { key: 'ACCOUNT', label: '🔑 Tài khoản / Đăng nhập' },
    { key: 'OTHER', label: '❓ Khác' }
  ],

  // Rà soát "trường nhiều lựa chọn không sửa thêm/bớt được" (đợt audit form-fields-6): 5 danh mục dưới
  // đây TRƯỚC ĐÂY gõ cứng thẳng <option>/const trong client, giờ chuyển thành dữ liệu admin tự thêm/bớt,
  // cùng khuôn contractTypes/carTypes/itTicketCategories ở trên — GIỮ NGUYÊN đúng giá trị/key hiện có để
  // không đổi hành vi cho dữ liệu cũ (zero behavior change tới khi admin chủ động sửa danh mục).

  // "Độ Khẩn" (Tờ Trình, CORE_FIELD_MANIFEST.SUBMISSION.subPriority) — {key,label}[] + optionsIsKeyLabel:true
  // (cùng khuôn subType ngay phía trên, KHÔNG phải flat array): key GIỮ NGUYÊN đúng giá trị đang gửi lên
  // (payload.priority, xem module-vanbantrinh.js) để không đổi giá trị lưu của bản ghi mới ngay cả khi
  // admin đổi nhãn hiển thị (label) sau này — label giữ nguyên icon 🔥/⚡ đang hiện trên dropdown hôm nay.
  submissionPriorities: [
    { key: 'Bình thường', label: 'Bình thường' },
    { key: 'Gấp', label: '🔥 Gấp' },
    { key: 'Thượng khẩn', label: '⚡ Thượng khẩn' }
  ],

  // "Mục Đích Sử Dụng" (Đăng Ký Xe, CORE_FIELD_MANIFEST.CAR.carPurpose) — cùng khuôn submissionPriorities
  // ở trên ({key,label}[] + optionsIsKeyLabel:true): key GIỮ NGUYÊN đúng giá trị value hiện có của mỗi
  // <option> (payload.purpose), label giữ nguyên phần ghi chú "(đính kèm...)" đang hiển thị kèm theo.
  carPurposes: [
    { key: 'Công tác', label: 'Công tác (đính kèm QĐ, KH)' },
    { key: 'Vận chuyển tài sản/hàng hóa', label: 'Vận chuyển tài sản/hàng hóa (đính kèm DS, KH)' },
    { key: 'Ngoại giao, đưa đón khách', label: 'Ngoại giao, đưa đón khách (đính kèm KH)' },
    { key: 'Khác', label: 'Khác (đính kèm KH)' }
  ],

  // "Loại Xe Cụ Thể" (Đăng Ký Xe > Phần Dành Cho Phòng Hành Chính, ô #carAssignedVehicleType) — KHÁC
  // carTypes ở trên (đó là "Đăng Ký Sử Dụng Loại Xe" — sở thích/nhu cầu người ĐĂNG KÝ chọn lúc tạo phiếu;
  // đây là XE CỤ THỂ công ty có, do Phòng Hành Chính chọn lúc phân công/duyệt). Mỗi mục thường (isTaxi:
  // false) mang theo đúng 1 biển số cố định (bienSo) — chọn loại xe này ở form xử lý duyệt sẽ TỰ ĐỘNG
  // điền biển số tương ứng (xem onCarAssignedVehicleTypeChange(), module-dangkyxe.js). Mục "Xe Taxi"
  // (isTaxi:true) không có biển số cố định — bienSo để rỗng, form đổi sang hiện ô "Hãng Taxi" (chọn từ
  // carTaxiCompanies ngay dưới đây) thay vì tự điền biển số.
  carVehicleTypes: [
    { id: 1, name: 'Xe 5 chỗ', bienSo: '30G-012.82', isTaxi: false },
    { id: 2, name: 'Xe 7 chỗ', bienSo: '30G-468.62', isTaxi: false },
    { id: 3, name: 'Xe Taxi', bienSo: '', isTaxi: true }
  ],
  // "Hãng Taxi" — chỉ hiện khi #carAssignedVehicleType chọn đúng mục isTaxi:true ở trên. Danh sách phẳng
  // thuần (không cần key ổn định như carPurposes — tên hãng chính là giá trị lưu thẳng vào
  // carRegs.assignedTaxiCompany, không có gì tham chiếu tới qua key riêng).
  carTaxiCompanies: ['Mai Linh', 'Vinasun'],

  // "Điều gì cần thay đổi?" (Đăng Ký Xe > Đánh Giá Chuyến, chỉ hiện khi đánh giá 1-4 sao, bắt buộc chọn
  // ít nhất 1 mục khi đánh giá 1-2 sao) — danh sách phẳng thuần (mirror carTaxiCompanies ở trên), giá trị
  // lưu thẳng vào carRegs.evaluationIssues (mảng string). Xem lib/recordActions.js::evaluateCarTrip().
  carEvaluationIssues: [
    'Thái độ và tác phong lái xe',
    'Đúng giờ',
    'Kỹ năng lái xe và an toàn',
    'Vệ sinh xe',
    'Tình trạng kỹ thuật và tiện nghi xe'
  ],

  // "Vùng Giá Áp Dụng" (Hỗ Trợ IT > Phê Duyệt Giá, sub-tab Bán Lẻ, ô #itPriceRetailZone) — danh sách
  // phẳng thuần (mirror carTaxiCompanies ở trên), giá trị lưu thẳng vào itPriceApprovals.priceZone. CHỈ
  // áp dụng cho Bán Lẻ (đối xứng wholesaleApplyUnit chỉ áp dụng cho Bán Buôn) — xem
  // lib/createValidation.js::itPriceApprovals.extraValidate.
  priceZones: ['Miền Bắc', 'Miền Trung', 'Miền Nam'],

  // "Chủ Đề" (HCRC Đồng Hành — hrFeedback.category, CORE_FIELD_MANIFEST.HR_FEEDBACK.hrFeedbackCategory) —
  // cùng khuôn itTicketCategories ở trên: KHÁC danh sách nhãn hiển thị thuần, key ở đây quyết định trực
  // tiếp giá trị hợp lệ server chấp nhận (xem lib/createValidation.js hrFeedback.extraValidate, ĐỌC từ
  // appData.hrFeedbackCategories thay vì Set cố định như trước) — GIỮ NGUYÊN đúng 4 key hiện có
  // (OTHER/BENEFITS/POLICY/SALARY) để không mồ côi q.category đã lưu trên các câu hỏi cũ.
  hrFeedbackCategories: [
    { key: 'OTHER', label: '❓ Khác' },
    { key: 'BENEFITS', label: '🎁 Chế độ / Phúc lợi' },
    { key: 'POLICY', label: '📋 Chính sách / Quy định' },
    { key: 'SALARY', label: '💰 Lương / Thưởng' }
  ],

  // Nhân Sự > Onboarding/Offboarding — danh mục checklist chuẩn (mục 3.5 tài liệu thiết kế gốc): mỗi
  // quy trình mới tạo (hrProcesses, xem lib/createValidation.js) tự sinh tasks[] từ đúng các dòng đang
  // IsActive khớp processType tại đây. Admin tự thêm/sửa/xoá không cần sửa code (chỉ hrTaskTemplateManage,
  // xem module-hrlifecycle.js) — đây chỉ là khung khởi tạo lần đầu, KHÔNG khoá cứng. dueDaysOffset tính
  // theo AnchorDate = startDate (Onboarding) hoặc lastWorkingDate (Offboarding). department là NHÃN
  // TRÁCH NHIỆM cố định (HR/IT/ADMIN/FINANCE/MANAGER — xem canActOnHrTask() ở lib/recordActions.js),
  // KHÔNG phải phòng ban thật trong `depts`.
  hrTaskTemplates: [
    { id: 1, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Gửi thư mời nhận việc & hợp đồng lao động', department: 'HR', dueDaysOffset: -7, isRequired: true, displayOrder: 1, isActive: true },
    { id: 2, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Thu thập hồ sơ (CCCD, bằng cấp, sơ yếu lý lịch)', department: 'HR', dueDaysOffset: -5, isRequired: true, displayOrder: 2, isActive: true },
    { id: 3, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Tạo mã nhân viên & gán vị trí', department: 'HR', dueDaysOffset: -3, isRequired: true, displayOrder: 3, isActive: true },
    { id: 4, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Tạo email công ty & tài khoản VPDT', department: 'IT', dueDaysOffset: -3, isRequired: true, displayOrder: 4, isActive: true },
    { id: 5, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Chuẩn bị máy tính, phần mềm cần thiết', department: 'IT', dueDaysOffset: -2, isRequired: true, displayOrder: 5, isActive: true },
    { id: 6, processType: 'ONBOARDING', stage: 'PRE_BOARDING', taskName: 'Chuẩn bị chỗ ngồi, thẻ ra vào', department: 'ADMIN', dueDaysOffset: -1, isRequired: true, displayOrder: 6, isActive: true },
    { id: 7, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Đón tiếp, ký hợp đồng chính thức', department: 'HR', dueDaysOffset: 0, isRequired: true, displayOrder: 7, isActive: true },
    { id: 8, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Phổ biến nội quy, chính sách công ty', department: 'HR', dueDaysOffset: 0, isRequired: true, displayOrder: 8, isActive: true },
    { id: 9, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Bàn giao thiết bị, hướng dẫn đăng nhập hệ thống', department: 'IT', dueDaysOffset: 0, isRequired: true, displayOrder: 9, isActive: true },
    { id: 10, processType: 'ONBOARDING', stage: 'FIRST_DAY', taskName: 'Giới thiệu với team, giao tài liệu công việc', department: 'MANAGER', dueDaysOffset: 0, isRequired: true, displayOrder: 10, isActive: true },
    { id: 11, processType: 'ONBOARDING', stage: 'TRAINING', taskName: 'Check-in 7 ngày', department: 'MANAGER', dueDaysOffset: 7, isRequired: false, displayOrder: 11, isActive: true },
    { id: 12, processType: 'ONBOARDING', stage: 'TRAINING', taskName: 'Check-in 14 ngày', department: 'MANAGER', dueDaysOffset: 14, isRequired: false, displayOrder: 12, isActive: true },
    { id: 13, processType: 'ONBOARDING', stage: 'TRAINING', taskName: 'Check-in 30 ngày', department: 'MANAGER', dueDaysOffset: 30, isRequired: false, displayOrder: 13, isActive: true },
    { id: 14, processType: 'ONBOARDING', stage: 'PROBATION_REVIEW', taskName: 'Đánh giá kết quả thử việc', department: 'MANAGER', dueDaysOffset: 58, isRequired: true, displayOrder: 14, isActive: true },
    { id: 15, processType: 'ONBOARDING', stage: 'PROBATION_REVIEW', taskName: 'Ra quyết định: ký chính thức/gia hạn/chấm dứt', department: 'HR', dueDaysOffset: 60, isRequired: true, displayOrder: 15, isActive: true },
    { id: 16, processType: 'OFFBOARDING', stage: 'NOTICE', taskName: 'Phê duyệt đơn xin nghỉ việc', department: 'MANAGER', dueDaysOffset: -14, isRequired: true, displayOrder: 1, isActive: true },
    { id: 17, processType: 'OFFBOARDING', stage: 'NOTICE', taskName: 'Ghi nhận ngày nghỉ chính thức, khởi tạo checklist', department: 'HR', dueDaysOffset: -14, isRequired: true, displayOrder: 2, isActive: true },
    { id: 18, processType: 'OFFBOARDING', stage: 'HANDOVER', taskName: 'Lập biên bản bàn giao công việc', department: 'MANAGER', dueDaysOffset: -5, isRequired: true, displayOrder: 3, isActive: true },
    { id: 19, processType: 'OFFBOARDING', stage: 'HANDOVER', taskName: 'Xác nhận đã nhận bàn giao đầy đủ', department: 'MANAGER', dueDaysOffset: -3, isRequired: true, displayOrder: 4, isActive: true },
    { id: 20, processType: 'OFFBOARDING', stage: 'HANDOVER', taskName: '[Nếu là quản lý] Chuyển giao vị trí cho người kế nhiệm', department: 'HR', dueDaysOffset: -3, isRequired: false, displayOrder: 5, isActive: true },
    { id: 21, processType: 'OFFBOARDING', stage: 'ASSET_REVOKE', taskName: 'Vô hiệu hóa tài khoản email/VPDT/hệ thống nội bộ', department: 'IT', dueDaysOffset: 0, isRequired: true, displayOrder: 6, isActive: true },
    { id: 22, processType: 'OFFBOARDING', stage: 'ASSET_REVOKE', taskName: 'Thu hồi laptop/PC, điện thoại công ty', department: 'IT', dueDaysOffset: 0, isRequired: true, displayOrder: 7, isActive: true },
    { id: 23, processType: 'OFFBOARDING', stage: 'ASSET_REVOKE', taskName: 'Backup dữ liệu công việc trước khi xóa tài khoản', department: 'IT', dueDaysOffset: -1, isRequired: true, displayOrder: 8, isActive: true },
    { id: 24, processType: 'OFFBOARDING', stage: 'ASSET_REVOKE', taskName: 'Thu hồi thẻ nhân viên, chìa khóa, tài sản khác', department: 'ADMIN', dueDaysOffset: 0, isRequired: true, displayOrder: 9, isActive: true },
    { id: 25, processType: 'OFFBOARDING', stage: 'SETTLEMENT', taskName: 'Tính lương, phép năm chưa nghỉ, khấu trừ (nếu có)', department: 'FINANCE', dueDaysOffset: 2, isRequired: true, displayOrder: 10, isActive: true },
    { id: 26, processType: 'OFFBOARDING', stage: 'SETTLEMENT', taskName: 'Chốt sổ BHXH, báo giảm lao động', department: 'FINANCE', dueDaysOffset: 5, isRequired: true, displayOrder: 11, isActive: true },
    { id: 27, processType: 'OFFBOARDING', stage: 'SETTLEMENT', taskName: 'Ra Quyết định thôi việc, xác nhận thời gian công tác', department: 'HR', dueDaysOffset: 3, isRequired: true, displayOrder: 12, isActive: true },
    { id: 28, processType: 'OFFBOARDING', stage: 'EXIT_INTERVIEW', taskName: 'Thực hiện phỏng vấn thôi việc', department: 'HR', dueDaysOffset: 1, isRequired: false, displayOrder: 13, isActive: true }
  ],

  // Danh sách "Phòng Họp" (module Đặt Phòng Họp) — TRƯỚC ĐÂY gõ cứng const MEETING_ROOMS trong
  // public/js/core.js (dùng chung cho <select> đăng ký lẫn lưới Lịch Họp), giờ chuyển thành dữ liệu để
  // Admin tự thêm/bớt tại chính module Đặt Phòng Họp (xem renderMeetingRoomCatalogList() ở
  // module-phonghop.js). "short" dùng làm tiêu đề cột gọn trên lưới Lịch Họp — GIỮ NGUYÊN đúng 3 phòng
  // + tên/short hiện có.
  meetingRooms: [
    { id: 1, name: 'Phòng Họp Lớn A (Tầng 3 - Sức chứa 50 người)', short: 'Phòng A (50 người)' },
    { id: 2, name: 'Phòng Họp Nhỏ B (Tầng 2 - Sức chứa 15 người)', short: 'Phòng B (15 người)' },
    { id: 3, name: 'Phòng Hội Thảo Trực Tuyến C (Tầng 5)', short: 'Phòng C (Online)' }
  ],

  // "Loại Dịch Vụ" (Hỗ Trợ IT > Gia Hạn Dịch Vụ CNTT, itServiceRenewals.category) — TRƯỚC ĐÂY free-text
  // + gợi ý tự học cố định (IT_RENEWAL_CATEGORY_SUGGESTIONS, module-itsupport-renewal.js), giờ chuyển
  // hẳn thành danh mục admin-editable (flat array, cùng khuôn licenseTypes — TỰ HỌC thêm khi ai gõ loại
  // mới, xem learnItRenewalCategory() ở routes/create.js). Giữ nguyên đúng 6 giá trị gợi ý gốc; nếu hệ
  // thống ĐÃ có bản ghi itServiceRenewals thật trước khi nâng cấp, seedDefaults.js tự quét bổ sung thêm
  // các giá trị khác đang có (xem migrateItRenewalCategories()) để không mồ côi giá trị nào.
  itRenewalCategories: ['Phần mềm/Bản quyền', 'Đường truyền Internet', 'Tên miền', 'Chứng chỉ SSL', 'Hosting', 'Khác'],

  // Danh Mục Đồng Phục — mỗi mục = 1 loại đồng phục + các size khả dụng của loại đó. Trước đây Hành
  // Chính gõ tay tên/size tự do khi phân bổ (uniformPeriods.allocations[].items), dễ sai lệch chính tả
  // (khoá tồn kho ghép chuỗi "tên|||size" — gõ khác 1 ký tự là tính thành 1 dòng tồn kho khác hẳn).
  // Giờ bắt buộc CHỌN từ danh mục này khi tạo kỳ cấp phát (xem sanitizeUniformItems() trong
  // lib/createValidation.js). Khác cats/carTypes/jobTitles ở trên (danh sách nhãn hiển thị thuần), đây
  // là dữ liệu quyết định trực tiếp validate được phép phân bổ/cấp phát những gì — nên đặt trong
  // ADMIN_ONLY_KEYS (routes/data.js), cùng lý do itPriceMasterLists ở dưới.
  uniformCatalog: [
    { id: 1, name: 'Áo đồng phục nam', sizes: ['S', 'M', 'L', 'XL'] },
    { id: 2, name: 'Áo đồng phục nữ', sizes: ['S', 'M', 'L'] },
    { id: 3, name: 'Quần đồng phục', sizes: ['29', '30', '31', '32', '33', '34'] }
  ],

  // smtpEncryption: 'NONE' | 'STARTTLS' | 'SSL' (xem lib/mailer.js) — thay cho "smtpSecure" boolean 3
  // trạng thái cũ, đặt tên khớp các mail client quen thuộc (Outlook/Thunderbird). smtpAuthEnabled +
  // smtpUser + smtpPassEnc (mã hoá, xem lib/emailCrypto.js): tài khoản đăng nhập SMTP cấu hình ngay
  // trên web — trước đây CHỈ đọc được từ .env (SMTP_USER/SMTP_PASS, vẫn còn là đường lùi, xem
  // lib/mailer.js) vì chưa có cách lưu mật khẩu an toàn trong DB.emailConfig (bị GET /api/data trả
  // nguyên cho mọi người đã đăng nhập).
  emailConfig: {
    enabled: true, smtpHost: 'smtp.gmail.com', smtpPort: 587, smtpEncryption: 'STARTTLS',
    smtpAuthEnabled: false, smtpUser: '', smtpPassEnc: null,
    senderEmail: 'dms-noreply@company.com',
    contractExpiryReminderDays: [30, 15, 7], contractExpiryCcEmails: [],
    licenseExpiryReminderDays: [30, 15, 7], licenseExpiryCcEmails: [],
    laborContractExpiryReminderDays: [60, 45, 30],
    // Giám sát ổ đĩa (jobs/diskSpaceMonitor.js) — cảnh báo qua email khi phân vùng chứa uploads/ đã
    // dùng vượt ngưỡng này (%). diskSpaceAlertCcEmails bổ sung cho danh sách mặc định (mọi tài khoản
    // đang có quyền admin), không thay thế.
    diskSpaceAlertThresholdPercent: 85, diskSpaceAlertCcEmails: [],
    // Quá Hạn Xử Lý (jobs/approvalOverdueReminder.js, 11/2026) — NGƯỢC nghĩa với *ExpiryReminderDays ở
    // trên: đây đếm số NGÀY ĐÃ CHỜ XỬ LÝ tại bước hiện tại (không phải ngày còn lại tới 1 mốc hạn), nên
    // mặc định để TRỐNG = TẮT HẲN tính năng (khác các mục *ExpiryReminderDays luôn bật sẵn với giá trị
    // mặc định) — admin phải chủ động bật bằng cách nhập ít nhất 1 ngưỡng. Mốc LỚN NHẤT trong mảng là
    // ngưỡng "🔴 Quá Hạn Xử Lý" hiện thẳng trên phiếu; các mốc nhỏ hơn chỉ dùng để gửi email nhắc sớm
    // "⚠️ Sắp Quá Hạn" — xem computeApprovalOverdueStatus() (public/js/core.js, mirror server).
    submissionOverdueDays: [], submissionOverdueCcEmails: [],
    contractOverdueDays: [], contractOverdueCcEmails: []
  },

  // Người phụ trách nhận thông báo hết hạn hợp đồng RIÊNG theo từng phòng ban — dạng { [dept]:
  // [{name, email}, ...] }, bổ sung cho "contractExpiryCcEmails" ở trên (CC chung, nhận thông báo bất
  // kỳ hợp đồng phòng nào) chứ không thay thế. Xem jobs/contractExpiryReminder.js.
  contractExpiryDeptContacts: {},

  // approvalEmailConfig: bật/tắt email thông báo LIÊN QUAN PHÊ DUYỆT theo TỪNG PHÂN HỆ, màn Quản Trị
  // → "🔔 Thông Báo Email Phê Duyệt" (public/index.html tab adminSubApprovalEmail, render/lưu qua
  // renderApprovalEmailConfigForm()/saveApprovalEmailConfig() ở public/js/core.js). Lý do: nhiều người
  // đã thấy hồ sơ chờ duyệt qua Hub Phê Duyệt nên email "Cần phê duyệt" (approvalNeeded) thường TRÙNG
  // LẶP — mặc định TẮT (false); ngược lại email "Kết quả duyệt" (result — Duyệt/Từ chối/Bổ sung gửi
  // NGƯỜI TRÌNH, người này không hề theo dõi Hub cho hồ sơ CỦA CHÍNH MÌNH) vẫn còn hữu ích — mặc định
  // BẬT (true). Mỗi module con 2 khoá chính "approvalNeeded"/"result" (module nào KHÔNG có sự kiện
  // tương ứng thì KHÔNG có khoá đó — vd LICENSE không có "result" vì Duyệt/Từ chối Giấy Phép hiện chưa
  // gửi email ở bất kỳ đâu, xem VERSION.md/CLAUDE.md phần "known gaps"), cộng thêm các sự kiện ĐẶC THÙ
  // riêng của module (vd SUBMISSION.opinionRequested, IT_SUPPORT.ticketDone...) — mặc định giữ NGUYÊN
  // hành vi cũ (BẬT/true) vì đây là các sự kiện hiếm, không có lý do rõ ràng để tắt mặc định.
  //
  // Phân loại (module, actionType) -> {configModule, family} dùng để CHẶN gửi nằm ở
  // APPROVAL_EMAIL_EVENTS/classifyApprovalEmailEvent() (public/js/core.js) — cổng DUY NHẤT nằm trong
  // notifyRecipientsByEmail() (chọn gọi trước dispatchRealEmail()). Sự kiện KHÔNG nhận diện được (TASK,
  // hoặc actionType tương lai chưa liệt kê) LUÔN gửi (fail-open) — không bao giờ để 1 sự kiện chưa phân
  // loại bị âm thầm chặn.
  //
  // LỖI ĐÃ VÁ (11/2026, tự phát hiện khi thêm MINUTES — xem test-notify-email-modules.js): object này
  // trước đây chỉ có ĐÚNG 12 khoá dù APPROVAL_EMAIL_EVENTS (core.js) đã có UNIFORM/HR_LEAVE/HR_SWAP/
  // TRAINING từ đợt rà soát trước go-live mà KHÔNG được thêm vào đây — khoá đó vẫn hiện checkbox ở màn
  // admin (renderApprovalEmailConfigForm() đọc thẳng APPROVAL_EMAIL_EVENTS, không phụ thuộc object này)
  // NHƯNG routes/auth.js NOTIFY_EMAIL_MODULE_KEYS (Object.keys(DEFAULTS.approvalEmailConfig)) lại suy ra
  // TỪ object này — nên riêng Ở MÀN "Hồ Sơ Cá Nhân > 🔔 Thông Báo Email" (opt-out cá nhân), người dùng
  // bấm tắt nhận "Cần phê duyệt" của 4 module này vẫn hiện checkbox + bấm Lưu không báo lỗi, nhưng
  // PATCH /api/auth/me ÂM THẦM loại bỏ 4 khoá lạ đó (không nằm trong NOTIFY_EMAIL_MODULE_KEYS) — tắt
  // không có tác dụng, người dùng tưởng đã lưu. Bổ sung đủ 4 khoá này + MINUTES (module mới đăng ký
  // cùng đợt, xem APPROVAL_EMAIL_EVENTS.MINUTES) vào đây để đồng bộ lại đúng 100% với core.js.
  //
  // seedDefaults() (xem seedDefaults.js) chỉ ghi TOÀN BỘ key này 1 LẦN nếu dbo.AppData CHƯA TỪNG có
  // dòng "approvalEmailConfig" — không tự thêm sub-key mới vào 1 CSDL đã có sẵn key này (cùng quy ước
  // uploadFileTypeConfig.trainingTestImage ở trên) — nên khi thêm module/sự kiện mới sau này, PHẢI tự
  // viết 1 di trú riêng (giống migrateVppExcludedJobTitles()) nếu muốn áp dụng cho CSDL đang chạy.
  approvalEmailConfig: {
    CAR: { approvalNeeded: false, result: true },
    DOC: { approvalNeeded: false, result: true },
    // LICENSE: KHÔNG có "result" — Duyệt/Từ chối Giấy Phép hiện không gửi email ở bất kỳ điểm nào.
    LICENSE: { approvalNeeded: false },
    BUDGET: { approvalNeeded: false, result: true },
    // paymentApprovalNeeded (11/2026): xem chú thích đầy đủ tại APPROVAL_EMAIL_EVENTS.OFFICE (core.js) —
    // checkbox RIÊNG cho Đề Nghị Thanh Toán, tách khỏi "approvalNeeded" (officeReqs).
    OFFICE: { approvalNeeded: false, result: true, paymentApprovalNeeded: false },
    MEETING: { approvalNeeded: false, result: true },
    VPP: { approvalNeeded: false, result: true },
    SUBMISSION: {
      approvalNeeded: false, result: true,
      opinionRequested: true, fileProposal: true, fileProposalAccepted: true
    },
    // CONTRACT: chỉ áp dụng cho luồng hợp đồng CHÍNH — luồng "Tài liệu ký" (contractsSignedFile) hiện
    // không gửi email ở bất kỳ sự kiện nào (Duyệt/Từ chối/Bổ sung), không có khoá riêng ở đây.
    CONTRACT: { approvalNeeded: false, result: true },
    // INTERNAL: không ảnh hưởng checkbox "Gửi lại email" của resubmit Góc Chia Sẻ
    // (internalResendEmailCheckbox, module-internalcomms-nhipsong.js) — cơ chế đó độc lập, giữ nguyên.
    INTERNAL: { approvalNeeded: false, result: true },
    IT_SUPPORT: {
      approvalNeeded: false, result: true,
      applied: true, requestInfo: true,
      emergencyRejectRequest: true, emergencyRejectApproved: true, emergencyRejectDenied: true,
      ticketApprovalNeeded: true, ticketEscalationApproved: true, ticketEscalationDenied: true, ticketDone: true
    },
    // OPERATION: gộp chung 3 module con thật (OPERATION_ORDER/OPERATION_STORE_OPEN/OPERATION_REPAIR,
    // xem OPERATION_KIND_META ở module-vanhanh.js) — cùng 1 khối cấu hình cho cả 3.
    OPERATION: { approvalNeeded: false, result: true },
    // UNIFORM/HR_LEAVE/HR_SWAP/TRAINING: KHÔNG có "result" — Duyệt/Từ chối của cả 4 module này hiện
    // không gửi email ở bất kỳ điểm nào (cùng khuôn LICENSE ở trên).
    UNIFORM: { approvalNeeded: false },
    HR_LEAVE: { approvalNeeded: false },
    HR_SWAP: { approvalNeeded: false },
    TRAINING: { approvalNeeded: false },
    // MINUTES (11/2026): không phải luồng phê duyệt (không approvalNeeded/result), chỉ 1 sự kiện
    // "created" — mặc định BẬT (true), khớp hành vi trước khi đăng ký module này (luôn gửi).
    MINUTES: { created: true },
    // SHELF_THRESHOLD + 9 module nhắc hạn (11/2026, mở rộng cơ chế "🔔 Thông Báo Email" sang các job
    // CRON phía server — trước đây CHỈ che được email "Cần phê duyệt" gửi qua luồng client, 10 job
    // nhắc hạn/cảnh báo này gửi thẳng không ai tự tắt được, xem lib/notifyEmailModulesGate.js). Mỗi
    // module chỉ 1 khoá "reminder"/"thresholdAlert" (không phải luồng phê duyệt, không có approvalNeeded/
    // result) — mặc định BẬT (true), khớp hành vi gốc trước khi tính năng tự tắt này tồn tại.
    SHELF_THRESHOLD: { thresholdAlert: true },
    APPROVAL_OVERDUE: { reminder: true },
    CONTRACT_EXPIRY: { reminder: true },
    HR_TASK_OVERDUE: { reminder: true },
    IT_APPROVAL_DEADLINE: { reminder: true },
    IT_SERVICE_RENEWAL: { reminder: true },
    LABOR_CONTRACT_EXPIRY: { reminder: true },
    LICENSE_EXPIRY: { reminder: true },
    PAYMENT_DEADLINE: { reminder: true },
    REPORT_PERIOD_DEADLINE: { reminder: true }
  },

  // Trạng thái đã cảnh báo ổ đĩa gần nhất ({lastAlertAt, lastAlertPercent}) — dùng để tránh dội email
  // liên tục khi ổ đĩa vẫn còn đầy giữa các lượt kiểm tra hàng giờ, xem jobs/diskSpaceMonitor.js.
  diskSpaceMonitorState: {},

  formTemplates: {
    'SUBMISSION': [
      { id: 'f_sub_scope', label: 'Phạm Vi Áp Dụng / Ảnh Hưởng', type: 'select', options: ['Toàn Tập đoàn', 'Nội bộ phòng ban', 'Dự án cụ thể'], required: true, isDefault: false },
      { id: 'f_sub_deadline', label: 'Thời Hạn Cần Phê Duyệt', type: 'date', required: false, isDefault: false }
    ],
    'CAR': [
      { id: 'f_car_priority', label: 'Mức Độ Ưu Tiên', type: 'select', options: ['Bình thường', 'Gấp', 'Thượng khẩn'], required: true, isDefault: false }
    ],
    'MUA_BAN': [
      { id: 'f_mb_urgency', label: 'Thời Hạn Cần Hàng', type: 'date', required: false, isDefault: false },
      { id: 'f_mb_warranty', label: 'Yêu Cầu Bảo Hành (Tháng)', type: 'number', required: false, isDefault: false }
    ],
    'SUA_CHUA': [
      { id: 'f_sc_asset_code', label: 'Mã Tài Sản / Thiết Bị Hỏng', type: 'text', required: true, isDefault: false }
    ]
    // "DAU_TU" đã bị xoá hoàn toàn khỏi module Tổng Hợp — không còn subType này nữa.
  },

  // Trước đây seed sẵn 1 nhóm "grp_store_default" (scope==='STORE') dùng riêng cho sub-tab "Quản Lý
  // Nhân Viên Siêu Thị" (Đồng Phục) — đã gỡ hẳn cùng sub-tab đó (xem VERSION.md), field `scope` trên
  // Nhóm Phân Quyền không còn nơi nào đọc nữa nên không seed nhóm này nữa. DB thật đã seed nhóm này
  // trước đây (qua migrateDefaultStorePermGroup(), cũng đã gỡ ở seedDefaults.js) vẫn giữ nguyên nhóm đó
  // như 1 nhóm phân quyền bình thường — không xoá dữ liệu cũ, chỉ không tạo mới nữa.
  permGroups: [],

  // Danh sách CHỨC DANH không được cấp Văn Phòng Phẩm (khối 17 cây phân quyền) — mảng chuỗi phẳng, cùng
  // khuôn workflowParticipatingDepts ngay bên dưới. User có jobTitle
  // HIỆN TẠI nằm trong mảng này sẽ bị loại khỏi việc đăng ký Văn Phòng Phẩm (xem
  // lib/createValidation.js vppRegistrations.extraValidate) và khỏi số nhân sự gợi ý tính ngân sách/
  // người theo phòng ban (xem vppActiveHeadcountForDept() ở index.html) — không cần gán user vào nhóm
  // nào nữa, so khớp thẳng theo chức danh.
  vppExcludedJobTitles: [],

  // "Phòng Ban Tham Gia VPP" (11/2026, theo yêu cầu người dùng — ảnh chụp "Nhân sự theo phòng ban" lúc
  // tạo Kỳ Đăng Ký hiện TOÀN BỘ DB.depts, kể cả phòng không bao giờ phát sinh đăng ký VPP (VD "Ban Tổng
  // Giám Đốc" số nhân sự = 0), gây rác khi danh mục Phòng Ban có nhiều mục): mảng chuỗi tên phòng ban
  // PHẲNG, cùng khuôn vppExcludedJobTitles ngay trên (KHÔNG dùng khuôn "nhiều nhóm" như
  // workflowParticipatingDeptGroups vì VPP chỉ cần ĐÚNG 1 danh sách CHUNG áp dụng cho mọi kỳ, không có
  // khái niệm "nhiều nhóm mỗi nhóm áp dụng module khác nhau" như Quy Trình & Phê Duyệt). Mảng RỖNG (mặc
  // định, CHƯA ai cấu hình) = giữ NGUYÊN hành vi cũ 100%, hiện đủ toàn bộ DB.depts — chỉ khi admin chủ
  // động chọn danh sách ở màn Phân Quyền ("🧩 Nhóm Quyền Đặc Biệt") thì bảng "Nhân sự theo phòng ban" lúc
  // Tạo Kỳ Đăng Ký Mới mới CHỈ còn hiện đúng các phòng đã chọn — xem renderVppDeptHeadcountTable()/
  // vppParticipatingDeptsList() ở module-vpp.js.
  vppParticipatingDepts: [],

  // PWA — danh sách module (key khớp đúng tên tab dùng ở switchTab()/BUSINESS_MODULES) admin chọn làm
  // "phím tắt" khi nhấn giữ icon app đã cài trên màn hình chính (Android/Chrome — xem routes/pwaManifest.js
  // build shortcuts[] động từ đây, và khối "Phím Tắt PWA" ở admin panel). Mặc định RỖNG = chưa cấu hình
  // phím tắt nào, app vẫn cài đặt bình thường (không phải cờ bật/tắt cả tính năng PWA, chỉ ảnh hưởng có
  // menu phím tắt hay không) — Safari iOS không hỗ trợ shortcuts, luôn bỏ qua trên iPhone/iPad.
  pwaShortcutModules: [],

  // Danh sách phòng ban "tham gia quy trình" — lọc bớt danh sách phòng ban hiển thị ở màn "Hệ Thống →
  // Quy Trình & Phê Duyệt" (renderWorkflowTab() ở index.html), tránh liệt kê TOÀN BỘ DB.depts khi công
  // ty có nhiều phòng ban/siêu thị không cần cấu hình quy trình riêng. Mảng RỖNG (mặc định, chưa ai
  // cấu hình) = giữ nguyên hành vi cũ, hiện đủ toàn bộ DB.depts.
  // ĐÃ THAY bằng workflowParticipatingDeptGroups (10/2026, ngay dưới) — key này KHÔNG còn được
  // getWorkflowParticipatingDepts() đọc nữa (chỉ còn migrateWorkflowParticipatingDeptGroups() ở
  // seedDefaults.js đọc 1 LẦN DUY NHẤT để di trú CSDL cũ), giữ nguyên key/dữ liệu cũ trong CSDL (không
  // xoá) cho lịch sử, cùng tinh thần vppExcludeGroups (xem module-admin-specialperm.js).
  workflowParticipatingDepts: [],

  // "Đơn Vị Tham Gia Quy Trình" — NHIỀU NHÓM (10/2026, thay cho workflowParticipatingDepts phẳng ở
  // trên): mỗi phần tử { id, name, depts: [...], moduleKeys: [...] } — depts là danh sách phòng ban
  // CỦA RIÊNG nhóm này, moduleKeys là danh sách khoá WF_MODULE_CONFIG (public/js/module-workflow.js,
  // VD "DOC"/"CAR"/"ITPRICE_RETAIL"...) mà nhóm này ÁP DỤNG. getWorkflowParticipatingDepts(moduleKey)
  // (module-admin-specialperm.js): module NÀO đã được 1 nhóm chọn (moduleKeys chứa đúng key đó) thì màn
  // "Quy Trình & Phê Duyệt" của module đó CHỈ hiện đúng depts của nhóm; module CHƯA được nhóm nào chọn
  // vẫn hiện đầy đủ DB.depts như hành vi cũ (mảng RỖNG = giữ nguyên hành vi cũ cho MỌI module). 1 module
  // CHỈ nên thuộc đúng 1 nhóm — saveWorkflowParticipatingDeptGroups() (client) chặn lưu nếu phát hiện
  // trùng. Migration 1 lần từ CSDL cũ (đã có dữ liệu workflowParticipatingDepts phẳng): xem
  // migrateWorkflowParticipatingDeptGroups() ở seedDefaults.js.
  workflowParticipatingDeptGroups: [],

  // LỖI ĐÃ VÁ (đợt rà soát độc lập 9/2026): migrateWorkflowParticipatingDeptGroups() ban đầu suy ra
  // "đã di trú chưa" từ ĐỘ DÀI workflowParticipatingDeptGroups (rỗng = coi như CHƯA di trú) — không
  // phân biệt được "chưa từng di trú" với "admin đã chủ động xoá HẾT nhóm" (2 trạng thái NHÌN GIỐNG HỆT
  // NHAU: mảng rỗng), trong khi workflowParticipatingDepts (phẳng, cũ) KHÔNG BAO GIỜ bị xoá. Hệ quả: admin
  // xoá sạch mọi nhóm rồi bấm Lưu -> mỗi lần server restart sau đó (pm2 restart/deploy/crash) lại ÂM THẦM
  // tự tạo lại đúng nhóm mặc định cũ, đảo ngược quyết định của admin không 1 lời cảnh báo. Cờ RIÊNG này
  // (KHÔNG có UI/màn hình nào đọc/ghi, cùng khuôn diskSpaceMonitorState ngay trên) đánh dấu "đã chạy di
  // trú lần đầu hay chưa" độc lập hoàn toàn với nội dung workflowParticipatingDeptGroups hiện tại — đặt
  // true đúng 1 LẦN DUY NHẤT (dù có tạo nhóm mặc định hay không), từ đó về sau admin xoá/thêm bao nhiêu
  // nhóm cũng không bao giờ bị migration ghi đè lại nữa.
  workflowParticipatingDeptGroupsMigrated: false,

  // "Vị Trí Tham Gia Quy Trình" (khối 17 cây phân quyền, cùng nhóm với workflowParticipatingDepts/
  // vppExcludedJobTitles ở trên) — danh mục CẶP (jobTitle, dept) admin tự dựng thủ công (ĐỘC LẬP hoàn
  // toàn khỏi dữ liệu user thật đang có, cùng tinh thần 2 danh mục kia — admin có thể cấu hình trước cả
  // khi có ai thật sự giữ đúng cặp đó), dùng làm nguồn CHỌN cho bước duyệt "Theo vị trí" (POSITION mode)
  // ở màn "Quy Trình & Phê Duyệt" (renderWorkflowTab()/renderItPriceTierWorkflowTab(), public/js/
  // module-ngansach.js + module-itsupport-tier.js) — mỗi phần tử { jobTitle, dept }, nhãn hiển thị suy
  // ra ỔN ĐỊNH là "<jobTitle> — <dept>" (không lưu field label riêng, tránh lệch nếu 1 trong 2 tên gốc
  // đổi chữ). LÝ DO cần CẶP thay vì chỉ jobTitle phẳng: DB.jobTitles vốn generic/không phân biệt phòng
  // ban ("Trưởng phòng" dùng chung cho mọi phòng), không thể tự phân biệt "Trưởng phòng IT" với "Trưởng
  // phòng Nhân Sự" nếu chỉ chọn 1 chức danh suông — admin PHẢI ghép thêm đúng phòng ban mới ra được 1
  // "vị trí" cụ thể. Việc tra CỨU NGƯỢC (bước duyệt "Theo vị trí" trỏ tới đúng cặp nào -> ai hiện đang
  // giữ đúng cặp đó VÀ có quyền canBeApprover) nằm ở lib/positionApprovers.js (server, ĐIỂM DUY NHẤT) +
  // resolveEffectiveStepApprovers() (client, public/js/core.js, mirror y hệt) — KHÔNG lưu username nào ở
  // đây, cùng triết lý resolvePositionOccupants() ở lib/orgChart.js (nhân sự đổi/nghỉ việc không cần sửa
  // lại danh mục này).
  // Gate ghi: ADMIN_ONLY_KEYS (routes/data.js), cùng độ mở với workflowParticipatingDepts/
  // vppExcludedJobTitles (chỉ sửa được ở màn Phân Quyền, admin).
  workflowParticipatingPositions: [],

  // "File Giá Mẫu" (Phê Duyệt Giá, Hỗ Trợ IT) — 1 hoặc nhiều bảng giá chuẩn admin nạp sẵn, dùng làm căn
  // cứ đối chiếu tự động mỗi khi ai đó tải lên bảng giá đề xuất: khớp ĐÚNG mã hàng + giá cũ đề xuất khớp
  // giá mẫu -> tự động bỏ qua bước duyệt phòng ban (xem lib/priceFileParser.js matchAgainstMaster() +
  // itPriceApprovals.extraValidate ở lib/createValidation.js). Cho phép NHIỀU file (không chỉ 1) vì thực
  // tế công ty có thể có nhiều bảng giá mẫu khác nhau (theo ngành hàng/đợt cập nhật/siêu thị...) — người
  // đề xuất tự chọn đúng file mẫu áp dụng cho bảng giá của mình lúc nộp, không suy luận tự động theo
  // phòng ban. items[] CHỈ đọc được ở server (GET /api/data lọc bỏ, xem routes/data.js) vì có thể lên
  // tới hàng nghìn dòng — client chỉ thấy id/name/itemCount/ngày nạp để hiển thị danh sách quản lý.
  itPriceMasterLists: [],

  // externalApiKeys — API key cấp cho ứng dụng NGOÀI hệ thống để xác thực (verify) tài khoản/mật khẩu
  // người dùng HCRC Workspace qua POST /api/external/verify-credentials (xem lib/externalAuth.js +
  // routes/externalAuthAdmin.js + routes/externalAuthVerify.js) — KHÔNG cấp phiên đăng nhập, chỉ trả
  // đúng/sai. Mỗi phần tử: { id, name, keyPrefix, keyHash (bcrypt, KHÔNG BAO GIỜ trả ra ngoài — kể cả
  // cho admin, xem sanitizeExternalApiKeys() ở routes/data.js), active, createdBy, createdByName,
  // createdAt, revokedBy, revokedByName, revokedAt, lastUsedAt }. Khác itPriceMasterLists/emailConfig ở
  // trên (broad-read, chỉ ẩn riêng field bí mật), collection này ẩn HOÀN TOÀN với người không phải admin
  // qua GET /api/data — nhân viên thường không có lý do gì cần biết danh sách key tích hợp ngoài tồn tại.
  externalApiKeys: [],

  workflows: [
    { id: 'WF_1STEP', name: 'Quy trình 1 bước (Sếp duyệt)', steps: [{ order: 1, name: 'Phê duyệt 1' }] },
    { id: 'WF_2STEP', name: 'Quy trình 2 bước (Trưởng phòng -> BGD)', steps: [{ order: 1, name: 'Trưởng Phòng' }, { order: 2, name: 'Ban Giám Đốc' }] },
    { id: 'WF_3STEP', name: 'Quy trình 3 bước (KS & Kiểm toán -> Lãnh đạo)', steps: [{ order: 1, name: 'Kiểm soát viên' }, { order: 2, name: 'Trưởng Phòng' }, { order: 3, name: 'Ban Giám Đốc' }] }
  ],

  // "⚡ Áp Dụng Nhanh" (sub-tab riêng, Hệ Thống > Quy Trình & Phê Duyệt) — DANH SÁCH nhiều cấu hình áp
  // dụng nhanh, mỗi phần tử { id, workflowId, modules: [WF_MODULE_CONFIG key,...] } gắn 1 mẫu quy trình
  // (workflowId, tra trong `workflows` ở trên) vào ĐÚNG các module admin chọn — KHÔNG còn bắt buộc 1
  // mẫu áp cho TOÀN BỘ quy trình như trước (xem module-workflow.js collectQuickApplyUnconfiguredTargets()/
  // applyQuickApplyConfig()). Mỗi lần bấm "Áp Dụng" cho 1 cấu hình chỉ set số bước cho phòng ban/mức
  // CHƯA từng cấu hình, trong phạm vi đúng các module của cấu hình đó — không tự gán người duyệt.
  quickApplyConfigs: [],

  deptWorkflows: DEFAULT_MAP,
  submissionDeptWorkflows: DEFAULT_MAP,
  submissionTypeDeptWorkflows: {},
  // submissionApprovalGroups/submissionApprovalLevels (đợt "Nhóm Phê Duyệt Trình tự cấu hình", 10/2026):
  // ĐỔI HẲN từ map phẳng cố định 7 khoá cứng {khoá: [usernames]} sang MẢNG nhóm admin tự đổi tên/thêm/
  // xoá được (id ổn định dùng tra cứu nội bộ, KHÔNG đổi khi admin sửa label hiển thị — xem
  // migrateApprovalGroupsToConfigurable() ở seedDefaults.js cho hồ sơ cài đặt CŨ trước đợt này, và
  // lib/createValidation.js buildEffectiveSubmissionWorkflowServer() cho cách dùng). "Cấp Phê Duyệt Cuối
  // Cùng" (levels, TRƯỚC ĐÂY thuần hằng số client/server, CHƯA từng là dữ liệu AppData) nay CŨNG thành
  // danh mục riêng: mỗi cấp trỏ tới visibleGroupIds (nhóm được PHÉP tick — null = TẤT CẢ nhóm hiện có,
  // tự động gồm cả nhóm mới thêm sau này) + lockedGroupIds (nhóm BẮT BUỘC tick sẵn, luôn ⊆ visible).
  // - blocking:true = nhóm trở thành 1 BƯỚC DUYỆT thật (chặn quy trình); false (mặc định "Xin ý kiến") =
  //   kênh tham khảo song song, không chặn, không có nút Duyệt/Từ chối.
  // - singleApprover:true = nhóm chỉ được gán TỐI ĐA 1 người (TRƯỚC ĐÂY hardcode riêng cho "TGD" —
  //   assertApprovalGroupsTgdSingle() cũ — nay là CỜ chung admin gán được cho BẤT KỲ nhóm nào, xem
  //   assertApprovalGroupsSingleApproverCaps() ở lib/createValidation.js).
  // - allowFileReplacementProposal:true = nhóm được phép "Đề xuất thay thế toàn bộ file" khi xử lý tờ
  //   trình (TRƯỚC ĐÂY hardcode riêng cho khoá 'TRO_LY_THU_KY' — action PROPOSE_FILE_REPLACEMENT ở
  //   lib/workflowEngine.js — nay là CỜ chung, mặc định chỉ bật cho nhóm "Bộ Phận Trợ Lý/Thư Ký" cũ để
  //   giữ nguyên hành vi, admin gán thêm được cho nhóm khác).
  // isSystemDefault:true (chỉ "KHAC"/"Phê duyệt khác") = cấp mặc định hệ thống, KHÔNG xoá được (đảm bảo
  // luôn có ít nhất 1 cấp fallback hợp lệ) — đổi tên vẫn được.
  submissionApprovalGroups: [
    { id: 'DONG_TRINH', label: 'Đồng trình', order: 1, blocking: true, singleApprover: false, allowFileReplacementProposal: false, members: [] },
    { id: 'DONG_CAP', label: 'Phê duyệt đồng cấp', order: 2, blocking: true, singleApprover: false, allowFileReplacementProposal: false, members: [] },
    { id: 'XIN_Y_KIEN', label: 'Xin ý kiến', order: 3, blocking: false, singleApprover: false, allowFileReplacementProposal: false, members: [] },
    { id: 'GD_PGD', label: 'Giám Đốc/Phó Giám Đốc', order: 4, blocking: true, singleApprover: false, allowFileReplacementProposal: false, members: [] },
    { id: 'PTGD', label: 'Phó Tổng Giám Đốc', order: 5, blocking: true, singleApprover: false, allowFileReplacementProposal: false, members: [] },
    { id: 'TRO_LY_THU_KY', label: 'Bộ Phận Trợ Lý/Thư Ký', order: 6, blocking: true, singleApprover: false, allowFileReplacementProposal: true, members: [] },
    { id: 'TGD', label: 'Tổng Giám Đốc', order: 7, blocking: true, singleApprover: true, allowFileReplacementProposal: false, members: [] }
  ],
  submissionApprovalLevels: [
    { id: 'TGD', label: 'Tổng giám đốc phê duyệt', order: 1, visibleGroupIds: ['DONG_TRINH', 'DONG_CAP', 'XIN_Y_KIEN', 'GD_PGD', 'PTGD', 'TRO_LY_THU_KY', 'TGD'], lockedGroupIds: ['TRO_LY_THU_KY', 'TGD'] },
    { id: 'PTGD', label: 'Phó tổng giám đốc phê duyệt', order: 2, visibleGroupIds: ['DONG_TRINH', 'DONG_CAP', 'XIN_Y_KIEN', 'GD_PGD', 'PTGD'], lockedGroupIds: ['PTGD'] },
    { id: 'GD_PGD', label: 'Giám đốc/phó giám đốc phê duyệt', order: 3, visibleGroupIds: ['DONG_TRINH', 'DONG_CAP', 'XIN_Y_KIEN', 'GD_PGD'], lockedGroupIds: ['GD_PGD'] },
    { id: 'KHAC', label: 'Phê duyệt khác', order: 4, visibleGroupIds: null, lockedGroupIds: [], isSystemDefault: true }
  ],
  carDeptWorkflows: DEFAULT_MAP,
  officeBuyDeptWorkflows: {},
  officeFixDeptWorkflows: {},
  // "officeInvestDeptWorkflows" (Đầu Tư) đã bị xoá hoàn toàn — luồng duyệt đơn hàng tương đương giờ
  // nằm ở module Vận Hành (operationOrderStoreTierWorkflows/operationOrderHOTierWorkflows bên dưới).
  vppDeptWorkflows: {},
  // Hỗ Trợ IT > Phê Duyệt Giá — quy trình duyệt theo phòng ban × LOẠI GIÁ (RETAIL/WHOLESALE): mỗi phần
  // tử là { RETAIL: {workflowId,approvers}, WHOLESALE: {workflowId,approvers} } (cấu hình phòng ban CŨ,
  // phẳng — trước khi có 2 sub-tab "Bán Lẻ"/"Bán Buôn" — vẫn được ĐỌC ĐÚNG là RETAIL qua
  // resolveItPriceDeptWorkflowConfig() ở lib/workflowEngine.js, không cần migrate dữ liệu). Admin cấu
  // hình ở tab "Quy Trình & Phê Duyệt".
  itPriceDeptWorkflows: {},
  // Hỗ Trợ IT > Phê Duyệt Giá — Bán Buôn (WHOLESALE): KHÔNG còn theo phòng ban (mục B đợt sau), chuyển
  // sang theo 1 trong 4 mức Margin/Chiết Khấu cố định (MARGIN_LT5/MARGIN_GTE5/DISCOUNT_LTE5/DISCOUNT_GT5).
  // Map PHẲNG { [tierKey]: {workflowId,approvers} }, không lồng cấp nào khác — không cần tương thích
  // ngược (cấu hình hoàn toàn mới). itPriceDeptWorkflows ở trên giờ CHỈ còn dùng cho RETAIL. Admin cấu
  // hình ở tab "Quy Trình & Phê Duyệt" (nhánh "Bán Buôn" của module Hỗ Trợ IT - Duyệt giá).
  itPriceTierWorkflows: {},
  // Ngân Sách — Trưởng phòng duyệt bản ngân sách theo phòng ban, cùng khuôn vppDeptWorkflows/
  // itPriceDeptWorkflows ở trên. Admin cấu hình ở tab "Quy Trình & Phê Duyệt".
  budgetDeptWorkflows: {},
  // Ngân Sách — bước Phê Duyệt CUỐI (stage=APPROVED, dòng nhập trực tiếp) duyệt theo phòng ban — TÁCH
  // RIÊNG khỏi budgetDeptWorkflows ở trên (bước Đề Xuất) vì có thể cần người duyệt KHÁC (VD Đề Xuất do
  // Trưởng phòng duyệt, Phê Duyệt cuối do Ban Giám Đốc/Tài Chính duyệt) — xem canDecideBudgetLineFinal()
  // ở lib/recordActions.js. 10/2026, theo yêu cầu người dùng bổ sung route phê duyệt cuối cho Ngân Sách.
  budgetApprovedDeptWorkflows: {},
  // Đặt Phòng Họp — TỪNG cấu hình thêm theo phòng ban (10/2026), nhưng ĐÃ BỊ GỠ (11/2026, theo yêu cầu
  // người dùng "bỏ luôn quy trình phòng họp cho đỡ nhầm" — xem canDecideMeeting() ở lib/recordActions.js)
  // vì Bước 2 trở đi không bao giờ thật sự được dùng, dễ gây hiểu nhầm đã cấu hình duyệt nhiều cấp. Từ
  // nay CHỈ còn ĐÚNG 1 cờ quyền phẳng meetingApprove toàn công ty quyết định được, không phân biệt phòng
  // ban. Giữ lại key rỗng này (KHÔNG đọc ở đâu nữa) để dữ liệu cũ (nếu công ty nào đã cấu hình trước đây)
  // không bị lỗi khi đọc/ghi qua các hàm generic chung (cascade rename/structure validate...).
  meetingDeptWorkflows: {},
  // 10/2026, theo yêu cầu người dùng "làm ma trận để tự cấu hình khoá/mở xem theo phòng ban" rồi nâng
  // cấp thành "4 trạng thái" (v24.74, theo yêu cầu "cần 4 trạng thái này mới đúng để có thể chọn tắt mở
  // có thể xem được hoặc không thể xem được"): map { [moduleKey]: object|boolean } — admin cấu hình ở
  // màn "🔒 Phạm Vi Xem Theo Phòng Ban" (Hệ Thống → Nghiệp Vụ Nâng Cao). Mỗi moduleKey, object dạng:
  //   { mode: 'CREATOR_ONLY'|'DEPT', extraViewers: string[] (username), managerCanView: boolean }
  // 4 trạng thái:
  //   1. mode='CREATOR_ONLY' — chỉ người tạo xem (+ các lớp CỐ ĐỊNH không đổi — xem dưới).
  //   2. mode='DEPT' — cùng phòng ban (của người tạo) tự động xem — LOẠI TRỪ với #1.
  //   3. extraViewers — "Chọn người xem": whitelist DÙNG CHUNG TOÀN CÔNG TY (KHÔNG theo phòng ban, xác
  //      nhận qua AskUserQuestion 10/2026), CỘNG THÊM vào #1/#2 (không loại trừ) — ai trong danh sách
  //      xem được MỌI bản ghi của module đó bất kể phòng ban.
  //   4. managerCanView — "Người quản lý toàn quyền xem": tái dùng ĐÚNG isManagerOf() (quản lý trực
  //      tiếp+gián tiếp theo Cơ Cấu Tổ Chức CỦA NGƯỜI TẠO hồ sơ, xác nhận qua AskUserQuestion), để khi
  //      mode=CREATOR_ONLY (nhân viên tự tạo không thấy lẫn nhau) trưởng phòng vẫn xem được.
  // Tương thích NGƯỢC: key THIẾU -> `defaultMode` riêng của từng module (xem DEPT_VIEW_SCOPE_MODULES ở
  // lib/recordViewScope.js — PHẢI khớp đúng hành vi gốc từng module, không âm thầm đổi quyền xem khi
  // admin chưa cấu hình); giá trị boolean thuần (dữ liệu CŨ từ v24.73, trước khi có 4 trạng thái) ->
  // false tương đương CREATOR_ONLY, true/khác tương đương DEPT (xem moduleViewConfig()).
  // Các lớp xem khác LUÔN CỐ ĐỊNH, không bị map này đụng tới: admin, quyền quản lý/tổng hợp toàn công ty
  // (budgetManage/paymentManage/...), người đang là approver theo quy trình dù khác phòng ban — xem
  // deptAutoViewOn()/extraViewScopeAllows() ở lib/recordViewScope.js. 16 key hợp lệ: 11 module gốc
  // (budget, payment, office, car, contract, submission, meeting, operationOrder, operationStoreOpening,
  // operationRepair, report) + 5 module mở rộng v24.74 (task, itTicket, itPriceApproval, doc, checklist,
  // vpp — thực ra 6 key vì "IT" tách 2 module con) — xem DEPT_VIEW_SCOPE_MODULES ở lib/recordViewScope.js
  // (nguồn khai báo DUY NHẤT, màn admin tự render theo đúng danh sách này).
  // LÀM GỌN (11/2026, "Việc D"; mở rộng 10/2026, "Việc D mở rộng" sang car/office): 2 seed user duy
  // nhất từng dùng quyền phẳng CŨ submissionView/contractView/carView/officeView.all = true (ks_kiemsoat,
  // sep_duyet — xem users[] dưới) được di chuyển vào extraViewers ở đây để giữ NGUYÊN quyền "xem xuyên
  // mọi phòng ban" sau khi bỏ hẳn 4 quyền phẳng đó khỏi Ma Trận Phân Quyền (1 user seed thứ 3, nv_nhansu,
  // dùng submissionView/carView/officeView.depts TRÙNG đúng phòng ban của chính mình — hoàn toàn dư thừa
  // với mode DEPT mặc định, không cần migrate).
  deptViewScopeConfig: {
    submission: { mode: 'DEPT', extraViewers: ['ks_kiemsoat', 'sep_duyet'], managerCanView: false },
    contract: { mode: 'DEPT', extraViewers: ['ks_kiemsoat', 'sep_duyet'], managerCanView: false },
    car: { mode: 'DEPT', extraViewers: ['ks_kiemsoat', 'sep_duyet'], managerCanView: false },
    office: { mode: 'DEPT', extraViewers: ['ks_kiemsoat', 'sep_duyet'], managerCanView: false }
  },
  // ("operationOrderDeptWorkflows" — quy trình duyệt Đơn Hàng theo phòng ban — đã bị XOÁ HẲN, thay bằng
  // operationOrderStoreTierWorkflows/operationOrderHOTierWorkflows bên dưới, xem chú thích ở đó.
  // operationStoreOpenDeptWorkflows/operationRepairDeptWorkflows — Mở Mới/Sửa Chữa Siêu Thị — CŨNG ĐÃ
  // XOÁ khỏi đây, yêu cầu người dùng: 2 luồng "Siêu Thị" không có bước phê duyệt nào ở module Vận Hành
  // cả, hồ sơ đi thẳng APPROVED ngay lúc tạo, xem chú thích ở lib/workflowEngine.js MODULE_CONFIGS. Bản
  // ghi cũ (nếu có, từ trước khi xoá) vẫn còn nguyên trong dbo.AppData ở các hệ thống đã cài từ trước,
  // vô hại vì không còn route/logic nào đọc tới, cùng tinh thần operationStoreOpenEstimateDeptWorkflows/
  // operationRepairEstimateDeptWorkflows đã xoá trước đó.)
  // Vận Hành > Đơn Hàng — đợt "Tách Đơn Hàng Siêu Thị/HO": bỏ hẳn quy trình duyệt theo phòng ban, tách
  // thành 2 quy trình ĐỘC LẬP theo MỨC GIÁ TRỊ đơn hàng (khớp resolveOperationOrderWorkflow()/
  // OPERATION_ORDER_STORE_TIERS/OPERATION_ORDER_HO_TIERS ở lib/workflowEngine.js) — cùng khuôn phẳng
  // { [tierKey]: {workflowId,approvers} } với itPriceTierWorkflows ở trên, không lồng cấp nào khác,
  // không cần tương thích ngược (cấu hình hoàn toàn mới). "Đặt Hàng Tại Siêu Thị" có 3 mức (LT10M/
  // FROM10M_TO100M/GTE100M), "Đặt Hàng Tại HO" có 2 mức (LT100M/GTE100M) — 2 map admin cấu hình HOÀN
  // TOÀN riêng biệt ở tab "Quy Trình & Phê Duyệt" (không dùng chung người duyệt nào giữa 2 luồng).
  operationOrderStoreTierWorkflows: {},
  operationOrderHOTierWorkflows: {},
  // Vận Hành > Đơn Hàng > "⚙️ Quy Trình Hỗn Hợp" (10/2026) — THAY THẾ HẲN cách xác định NGƯỜI DUYỆT của
  // đơn "Đặt Hàng Tại Siêu Thị" (operationOrderStoreTierWorkflows[...].approvers không còn được đọc cho
  // mục đích này nữa, xem resolveOperationOrderWorkflow()/resolveOperationOrderStoreMixedApprovers() ở
  // lib/workflowEngine.js — SỐ BƯỚC vẫn lấy từ operationOrderStoreTierWorkflows như cũ, chỉ NGƯỜI DUYỆT
  // đổi sang tra ở đây). Mỗi phần tử 1 "dòng" cấu hình:
  //   { id, tier: 'LT10M'|'FROM10M_TO100M'|'GTE100M'|null, step: number, mode: 'JOBTITLE'|'PERSON',
  //     jobTitle: string|null, username: string|null, stores: string[] }
  // - stores RỖNG = "Mặc định" (áp dụng MỌI siêu thị); stores CÓ giá trị = "Ngoại lệ" (chỉ áp dụng đúng
  //   các siêu thị liệt kê). Nhiều dòng cùng khớp 1 (bước, siêu thị) thì HỢP (UNION) người duyệt lại,
  //   không loại trừ nhau (phương án B, đã chốt với người dùng).
  // - mode 'JOBTITLE' + stores rỗng: tự khớp theo dept CHÍNH/"Vị Trí Kiêm Nhiệm" của từng người giữ đúng
  //   chức danh với ĐÚNG siêu thị trên đơn (an toàn, không cần liệt kê tay từng siêu thị).
  // - mode 'JOBTITLE' + stores có giá trị: áp dụng cho MỌI người giữ đúng chức danh đó, KHÔNG so dept
  //   (dùng cho vai trò phụ trách nhiều siêu thị không thuộc đúng 1 dept cố định, VD "Quản Lý Vùng").
  // - mode 'PERSON': 1 người cụ thể, áp dụng theo đúng "stores" (rỗng = mọi siêu thị).
  // Được liệt kê ở đây là ĐỦ điều kiện duyệt — KHÔNG cần bật thêm quyền "canBeApprover" (Quyền Đặc Biệt,
  // mục 17 admin) như cơ chế "Theo vị trí" (lib/positionApprovers.js) của các module KHÁC. Thiết kế
  // TỔNG QUÁT có chủ đích (theo yêu cầu người dùng) để sau này tái dùng cho Hợp Đồng/Văn Bản Trình — hiện
  // tại CHỈ operationOrders/STORE thực sự đọc field này.
  // THÊM field `tier` (10/2026, theo yêu cầu người dùng — "Đặt Hàng Siêu Thị cần xử lý giống Bán Buôn":
  // chọn được Mức link tới đúng quy trình ở "🔄 Quy Trình & Phê Duyệt"), mirror ĐÚNG field `tier` của
  // itPriceWholesaleStoreMixedApprovalRules ngay dưới (3 mức LT10M/FROM10M_TO100M/GTE100M thay vì 4 mức
  // Margin/Chiết Khấu — xem OPERATION_ORDER_STORE_TIERS ở lib/workflowEngine.js/core.js). KHÁC Bán Buôn 1
  // điểm: dòng cấu hình TỪ TRƯỚC khi có field này không có `tier` (undefined) — COI LÀ "mọi mức" (áp dụng
  // CẢ 3 mức, không migrate dữ liệu) để KHÔNG đổi hành vi của cấu hình admin đã lưu trước đợt này; CHỈ
  // dòng MỚI thêm qua màn admin từ nay mới được gán `tier` tường minh theo đúng Mức đang xem (xem
  // resolveOperationOrderStoreMixedApprovers() ở lib/workflowEngine.js — filter `!r.tier || r.tier===tier`).
  // THÊM field `jobTitleDept` (10/2026, theo yêu cầu người dùng — "chọn chức danh HO lẫn phòng ban cho
  // đúng người, VD Trưởng Phòng CNTT thay vì Trưởng Phòng chung chung khớp mọi phòng ban"): CHỈ áp dụng
  // cho dòng mode 'JOBTITLE' có `jobTitle` là chức danh HO — client (module-workflow.js,
  // mixedApprovalJobTitlePairs()) cho gõ-chọn 1 cặp (chức danh, phòng ban) lấy từ danh mục "🧭 Vị Trí
  // Tham Gia Quy Trình" (DB.workflowParticipatingPositions, quản lý ở Quyền Đặc Biệt) làm NGUỒN GỢI Ý BỔ
  // SUNG (CỘNG THÊM, không thay thế DB.jobTitles phẳng cũ — không mất lựa chọn nào đã có trước đây).
  // Khi `jobTitleDept` có giá trị: khớp CHÍNH XÁC user.dept === jobTitleDept (hoặc secondaryPositions
  // cùng cặp jobTitle+dept), HOÀN TOÀN ĐỘC LẬP với storeDept/`stores` của đơn/đề xuất — PHÁT HIỆN GỐC:
  // trước field này, chức danh HO ở mode 'JOBTITLE' không có cách nào tách theo phòng ban (stores rỗng
  // tự so storeDept của đơn với dept người giữ chức danh — storeDept là tên SIÊU THỊ, không bao giờ khớp
  // dept HO -> 0 approver; stores có giá trị bỏ qua hẳn so dept -> khớp MỌI người giữ chức danh đó trên
  // TOÀN CÔNG TY, VD mọi "Trưởng Phòng" bất kể phòng ban). `jobTitleDept` rỗng/absent (dòng cũ trước đợt
  // này, hoặc dòng mode 'JOBTITLE' chọn chức danh Siêu Thị) giữ NGUYÊN 100% hành vi cũ ở trên — field này
  // HOÀN TOÀN TƯƠNG THÍCH NGƯỢC, không cần migrate dữ liệu cũ. Xem matchesDeptCondition() ở
  // resolveOperationOrderStoreMixedApprovalRuleUsernames() (lib/workflowEngine.js) +
  // resolveOperationOrderStoreMixedApprovalRuleUsernamesClient() (public/js/core.js, mirror client) +
  // cascadeMixedApprovalRuleJobTitleDept() (lib/catalogRename.js, cascade khi đổi tên phòng ban). CÙNG
  // field này cũng áp dụng cho itPriceWholesaleStoreMixedApprovalRules ngay dưới (cùng khuôn dữ liệu,
  // resolveItPriceWholesaleMixedApprovalRuleUsernames() bọc gọi lại hàm trên nên tự động kế thừa).
  operationOrderStoreMixedApprovalRules: [],
  // Hỗ Trợ IT > Phê Duyệt Giá > "🏪 QT Giá Bán Buôn (Siêu Thị)" (theo yêu cầu người dùng, 10/2026): CÙNG
  // KHUÔN operationOrderStoreMixedApprovalRules ở trên (bản sao độc lập, không dùng chung dữ liệu) —
  // THAY THẾ cách xác định NGƯỜI DUYỆT của đề xuất Bán Buôn (itPriceApprovals, priceType='WHOLESALE').
  // Lý do cần tách riêng: itPriceTierWorkflows[...].approvers/approversByPosition ("Theo vị trí", chọn
  // chức danh KHÔNG kèm phòng ban) khớp TẤT CẢ người giữ đúng chức danh trên TOÀN CÔNG TY — 1 GĐST ở siêu
  // thị B vẫn thấy/duyệt được đề xuất của siêu thị A, và vì bước duyệt là ĐỒNG DUYỆT (isStepApprovalComplete()
  // yêu cầu TẤT CẢ người trong danh sách phải duyệt), đề xuất của 1 siêu thị còn bị treo chờ GĐST của MỌI
  // siêu thị khác cùng duyệt. Nay tra NGƯỜI DUYỆT hoàn toàn từ đây thay vì approvers/approversByPosition
  // của itPriceTierWorkflows (SỐ BƯỚC vẫn lấy nguyên từ đó như cũ, xem
  // resolveItPriceWholesaleStoreMixedApprovers() ở lib/workflowEngine.js) — mỗi phần tử 1 "dòng" cấu hình:
  //   { id, tier: 'MARGIN_LT5'|'MARGIN_GTE5'|'DISCOUNT_LTE5'|'DISCOUNT_GT5', step, mode:'JOBTITLE'|'PERSON',
  //     jobTitle, username, stores[] }
  // KHÁC operationOrderStoreMixedApprovalRules 1 điểm DUY NHẤT: có thêm field `tier` BẮT BUỘC (operationOrders
  // STORE chỉ có 1 quy trình nên không cần) — Bán Buôn có 4 MỨC Margin/Chiết Khấu cố định, MỖI MỨC quy
  // trình/số bước/người duyệt HOÀN TOÀN riêng (VD "giám đốc siêu thị" có thể chỉ là approver bước 1 của
  // MỨC MARGIN_LT5, không liên quan gì tới bước 1 của MỨC DISCOUNT_GT5) — rule PHẢI khớp ĐÚNG tier mới
  // được tính, nếu chỉ khớp theo số bước (như operationOrders) thì 1 dòng cấu hình cho 1 mức sẽ bị áp dụng
  // NHẦM sang cả 3 mức khác có cùng số thứ tự bước. Còn lại cùng ngữ nghĩa stores rỗng = "Mặc định" (tự
  // khớp đúng siêu thị của đề xuất qua item.dept) / stores có giá trị = "Ngoại lệ" (áp dụng cố định cho
  // đúng các siêu thị liệt kê, không so dept) như operationOrderStoreMixedApprovalRules.
  // RETAIL (itPriceDeptWorkflows) KHÔNG đụng tới — đã tự đúng phạm vi theo phòng ban từ trước (mỗi dept
  // có cấu hình approver RIÊNG do admin tự gán, không có vấn đề "khớp toàn công ty" như WHOLESALE).
  // THÊM field `nganhHang[]` (10/2026, theo yêu cầu người dùng "thêm ngành hàng để xác định trưởng phòng
  // nào được phê duyệt"): CHIỀU LỌC ĐỘC LẬP THỨ 2, HOÀN TOÀN TÁCH BIỆT với `stores` — người dùng xác nhận
  // rõ "bước khoá theo siêu thị và phòng ban vẫn để nguyên" (KHÔNG sửa ý nghĩa/cách khớp của `stores` dù
  // nó đang khớp theo item.dept — phòng ban NỘI BỘ của người đề xuất — chứ không phải đúng field "Siêu
  // Thị Đề Xuất" trên form; đây là hành vi đã có từ trước, giữ nguyên 100%). `nganhHang` rỗng = "Mặc định"
  // (áp dụng MỌI ngành hàng); có giá trị = "Ngoại lệ" (chỉ áp dụng khi đề xuất có chọn ÍT NHẤT 1 trong các
  // mã ngành hàng liệt kê — so GIAO, không cần khớp hết). 1 dòng CHỈ được tính là approver của đề xuất khi
  // khớp CẢ 2 điều kiện `stores` VÀ `nganhHang` (AND giữa 2 chiều) — nhiều dòng cùng khớp thì HỢP (UNION)
  // người duyệt lại như cũ (xem resolveItPriceWholesaleMixedApprovalRuleUsernames()/
  // resolveItPriceWholesaleStoreMixedApprovers() ở lib/workflowEngine.js). Giá trị là mã (`code`) tham
  // chiếu danh mục `nganhHangCatalog` ngay dưới đây — người đề xuất chọn ở field "🏷️ Ngành Hàng Áp Dụng"
  // (payload.nganhHang, cũng mảng mã) trên form đề xuất Bán Buôn.
  itPriceWholesaleStoreMixedApprovalRules: [],
  // "🏷️ Danh Mục Ngành Hàng" (10/2026, theo yêu cầu người dùng) — nguồn dữ liệu CHO CẢ 2 nơi dùng field
  // `nganhHang` ở trên: ô "🏷️ Ngành Hàng Áp Dụng" (form đề xuất Bán Buôn, itPriceApprovals.nganhHang) VÀ
  // cột "🏷️ Ngành Hàng Phụ Trách" (màn admin itPriceWholesaleStoreMixedApprovalRules.nganhHang). Quản lý
  // qua engine "object catalog" dùng chung (lib/objectCatalogImport.js, Tải Mẫu/Nhập/Xuất Excel) + CRUD
  // tay ở Hệ Thống > ⚙️ Quản Trị > 🗂️ Quản Lý Danh Mục (renderNganhHangCatalogList(), module-workflow.js).
  // Mỗi phần tử: { id, code, name, dept }. `code` là KHOÁ NGHIỆP VỤ ỔN ĐỊNH (dùng để tham chiếu ở 2 nơi
  // trên, KHÔNG đổi ngầm khi sửa `name` — khác hẳn `name`/`id` của phần lớn danh mục khác, cố ý để sửa tên
  // hiển thị không làm "mồ côi" các đề xuất/dòng cấu hình đã lưu theo code cũ). `dept` RỖNG = ngành hàng
  // DÙNG CHUNG cho MỌI phòng ban (hiện trong gợi ý chọn của tất cả); `dept` CÓ giá trị = CHỈ hiện cho đúng
  // phòng ban đó (người đề xuất thuộc phòng ban khác không thấy mã này trong gợi ý — nhưng server validate
  // CHỈ kiểm tra code có tồn tại trong danh mục hay không, KHÔNG ép lại đúng dept, vì màn cấu hình người
  // duyệt không có khái niệm "dept của dòng cấu hình" để so — xem itPriceApprovals.extraValidate,
  // lib/createValidation.js).
  nganhHangCatalog: [],
  // Vận Hành > Đơn Hàng > "🔌 Cấu Hình API" — cấu hình đồng bộ ĐƠN HÀNG (operationOrders) ra hệ thống
  // ngoài "dsmart16" (job outbound, xem jobs/operationOrderApiSync.js). Cùng khuôn admin-config phẳng
  // với emailConfig (xác thực linh hoạt: Base URL + 1 header tuỳ chỉnh tên/giá trị, KHÔNG cố định kiểu
  // xác thực như Bearer/Basic — mỗi hệ thống ngoài có thể yêu cầu header khác nhau, VD "X-Api-Key" hay
  // "Authorization: Bearer ..."). "headerValueEnc" mã hoá 2 chiều bằng lib/emailCrypto.js (AES-256-GCM,
  // cùng cơ chế smtpPassEnc) — PHẢI lọc khỏi mọi response đọc (xem sanitizeOperationOrderApiConfig() ở
  // routes/data.js), không lộ ra ngoài dù cho admin. "matchingKey" mặc định "poNumber" — placeholder
  // trường dùng để đối chiếu bản ghi giữa 2 hệ thống, admin có thể đổi nếu dsmart16 dùng khoá khác.
  // "syncIntervalMinutes" cho job tự động định kỳ (server.js); nút "🔄 Đồng Bộ Ngay" (client) gọi thẳng
  // POST /api/operation/sync-dsmart16 để chạy thủ công NGAY LẬP TỨC, không đợi chu kỳ tự động.
  operationOrderApiConfig: {
    enabled: false,
    baseUrl: '',
    headerName: '',
    headerValueEnc: null,
    matchingKey: 'poNumber',
    syncIntervalMinutes: 60,
    lastSyncAt: null,
    lastSyncStatus: null,
    lastSyncMessage: null
  },
  // inventoryApiConfig (Kiểm Soát Hàng Hóa > Đối Chiếu Kệ & Tồn Kho, 11/2026 — theo yêu cầu người dùng
  // "sao không cho cấu hình API tồn kho trên app, bắt buộc .env tôi không chủ động được") — cấu hình QUA
  // UI cho API BRGMART (jobs/inventorySync.js/lib/inventoryApiClient.js), cùng khuôn mã hoá 2 chiều
  // (apiKeyEnc, lib/emailCrypto.js) + lọc khỏi mọi response đọc như operationOrderApiConfig.headerValueEnc
  // ở trên — xem sanitizeInventoryApiConfig()/prepareInventoryApiConfigForSave() ở routes/data.js. KHÁC
  // operationOrderApiConfig ở chỗ đây là tích hợp CHIỀU LẤY VÀO (pull) — jobs/inventorySync.js vẫn giữ
  // đường lùi đọc BRGMART_INVENTORY_API_BASE_URL/BRGMART_INVENTORY_API_KEY từ .env nếu key này chưa được
  // bật qua UI (enabled=false hoặc thiếu apiKeyEnc), để không phá các môi trường đã cấu hình theo cách
  // cũ trước đợt này.
  // "syncIntervalMinutes" (MỚI, 11/2026 — theo yêu cầu người dùng "api đối tác báo đồng bộ 2 phút 1 lần
  // là quá nhiều, muốn tự control chu kỳ như đồng bộ đơn hàng dsmart"): cùng khuôn
  // operationOrderApiConfig.syncIntervalMinutes ở trên — job tự động (server.js) đọc field này để tự
  // quyết định có cần gọi API đối tác ở mỗi tick hay chưa (xem syncSystemInventory(), jobs/inventorySync.js),
  // KHÔNG còn chu kỳ cố định hardcode 20 phút như trước. Mặc định 20 (giữ nguyên giá trị cũ cho môi
  // trường chưa từng đụng tới ô này).
  inventoryApiConfig: {
    enabled: false,
    baseUrl: '',
    apiKeyEnc: null,
    syncIntervalMinutes: 20,
    lastSyncAt: null,
    lastSyncStatus: null,
    lastSyncMessage: null
  },
  // shelfLocations/shelfRecords/shelfStockThresholds (Kiểm Soát Hàng Hóa, Phase 1 MVP 11/2026) — BUG THẬT
  // phát hiện 11/2026 (người dùng báo "Thêm Quầy Kệ" báo lỗi "Không thể tạo hồ sơ" ngay trên production):
  // CẢ 3 collection này đi qua createForCollection()/withLockedAppDataValue() (lib/recordStore.js, không
  // thuộc DEDICATED_TABLES) — hàm đó THROW "Key không tồn tại trong AppData: <key>" nếu dòng dữ liệu chưa
  // từng được seed (xem withLockedAppDataValue() ở lib/appData.js), rơi vào nhánh lỗi 500 chung ở
  // routes/create.js ("Không thể tạo hồ sơ"). 3 key này đã bị BỎ SÓT khỏi DEFAULTS từ lúc viết tính năng
  // (chỉ 3 key cấu hình lịch gửi/người nhận digest ngay dưới được thêm đúng) — seedDefaults() (chạy mỗi
  // lần khởi động server) CHỈ seed key có mặt trong DEFAULTS, nên trên MỌI môi trường (kể cả production
  // đã chạy nhiều ngày) dòng AppData cho 3 key này CHƯA BAO GIỜ được tạo, khiến MỌI lần "Thêm Quầy Kệ"/ghi
  // nhận kệ/thêm ngưỡng tồn đều chắc chắn lỗi 500 (không phải lỗi ngẫu nhiên theo tài khoản). Đọc dữ liệu
  // (GET /api/data, getAllForCollection()) vẫn chạy bình thường (coi key thiếu = mảng rỗng) nên màn hình
  // vẫn hiển thị được, chỉ riêng THAO TÁC GHI là chắc chắn lỗi — đúng y hệt triệu chứng người dùng báo.
  // Cần RESTART server (pm2 restart, seedDefaults() tự chạy lại) để 3 dòng AppData mới này được tạo.
  shelfLocations: [],
  shelfRecords: [],
  shelfStockThresholds: [],
  // stocktakeSessions (📋 Kiểm Kê, Vận Hành, Phase 1 MVP 11/2026, Tab 1 "Kỳ Kiểm Kê") — ĐÃ học bài học
  // từ lỗi shelfLocations/shelfRecords/shelfStockThresholds ngay phía trên (bị bỏ sót khỏi DEFAULTS gây
  // lỗi 500 "Không thể tạo hồ sơ" lúc withLockedAppDataValue() throw "key không tồn tại") — thêm NGAY
  // từ đầu, không để dành. routes/stocktake.js vẫn tự khởi tạo thêm 1 lớp an toàn
  // (ensureStocktakeSessionsKey()) phòng trường hợp server chưa restart lại sau khi deploy bản này.
  stocktakeSessions: [],
  // priceSyncLocks (💲 Kiểm Tra Giá — đồng bộ ngầm bảng giá offline, 12/2026) — object nhỏ {maDiem:
  // {id, at, startedAt, after, retryAt}}, dùng "giành chỗ" chống nhiều request/tiến trình PM2 cluster cùng lúc tự
  // chạy vòng lặp đồng bộ giá cho ĐÚNG 1 Mã Điểm (xem jobs/priceSync.js claimPriceSyncSlot()) — CÙNG bài
  // học thêm sẵn vào DEFAULTS như stocktakeSessions ngay trên, không để dành.
  priceSyncLocks: {},
  // salesQuantitySyncState (jobs/salesQuantitySync.js — chu kỳ đồng bộ "Số Lượng Bán" 30 phút, 12/2026)
  // — LỖI THẬT phát hiện qua Nhật Ký Lỗi Hệ Thống production: key này KHÔNG được thêm vào DEFAULTS lúc
  // mới xây tính năng, khiến withLockedAppDataValue('salesQuantitySyncState', ...) THẤT BẠI VĨNH VIỄN
  // (đòi dòng đã có sẵn, không tự tạo) — lặp lại ĐÚNG bài học priceSyncLocks/stocktakeSessions ở trên,
  // chỉ là bị bỏ sót ở tính năng này. Thêm vào đây để lần `pm2 restart` kế tiếp tự backfill (seedDefaults()
  // chạy MỖI LẦN khởi động, chỉ INSERT nếu key CHƯA có — an toàn, không ghi đè state đang chạy thật).
  salesQuantitySyncState: {},
  // stocktakeUserAccess (Tab 8 Cấu Hình Người Dùng) / stocktakeCounts (Tab 2/3/4 Gom Mã/Kiểm Đếm/Kiểm
  // Soát) — thêm NGAY từ đầu (bài học shelfLocations/stocktakeSessions ở trên), không để dành.
  stocktakeUserAccess: [],
  stocktakeCounts: [],
  // stocktakeShelfConfirmations (Tab 6 Xác Nhận, 12/2026) — CÙNG lý do/khuôn 2 key ngay trên.
  stocktakeShelfConfirmations: [],
  // stocktakeShelfKiemSoatConfirmations (Tab 6 Xác Nhận — Xác Nhận Kiểm Soát riêng theo từng quầy kệ,
  // 12/2026, theo phản hồi người dùng "không kiểm soát mà không xác nhận... có thể làm sai lệch số liệu
  // nếu người ta cứ kiểm soát suốt") — CÙNG khuôn stocktakeShelfConfirmations ngay trên nhưng TÁCH RIÊNG
  // collection (không dùng chung) để không lẫn trạng thái Xác Nhận Kiểm Đếm/Kiểm Soát của cùng 1 quầy kệ.
  stocktakeShelfKiemSoatConfirmations: [],
  // stocktakeShelfGomMaConfirmations (Tab 6 Xác Nhận — Xác Nhận Gom Mã riêng theo từng quầy kệ, 12/2026,
  // theo yêu cầu người dùng chọn nhiều quầy kệ Kiểm Đếm/Gom Mã/Kiểm Soát để Xác Nhận/Gỡ Xác Nhận) — CÙNG
  // khuôn stocktakeShelfKiemSoatConfirmations, dùng ĐÚNG Kỳ Gom Mã (không phải Kỳ Kiểm Kê).
  stocktakeShelfGomMaConfirmations: [],
  // kiemKeShelfLocations (Tab 5 Cấu Hình Quầy Kệ, 12/2026, theo yêu cầu người dùng — "Kiểm Kê không dùng
  // chung quầy kệ với Kiểm Soát Hàng Hóa, phải định nghĩa quầy kệ riêng"): danh mục quầy kệ ĐỘC LẬP HOÀN
  // TOÀN của riêng Kiểm Kê (tách khỏi `shelfLocations` dùng chung với Kiểm Soát Hàng Hóa) — mỗi dòng
  // {id, dept, code, name, active, kiemKeLocked, kiemKeLockedBy, kiemKeLockedByName, kiemKeLockedAt}.
  // Field `kiemKeLocked`/... (Khoá/Mở Khoá Quầy Kệ) dời theo sang collection mới này luôn (trước đây nằm
  // trên bản ghi shelfLocations dùng chung). KHÔNG migrate dữ liệu cũ (xác nhận với người dùng) — bắt đầu
  // lại từ đầu, Kiểm Kê còn mới nên an toàn.
  kiemKeShelfLocations: [],
  // shelfThresholdDigestSchedule (Kiểm Soát Hàng Hóa > Ngưỡng Tồn, thiết kế lại 11/2026 theo yêu cầu
  // người dùng "tôi có thể gửi trong ngày, gửi theo tuần, gửi theo tháng") — chu kỳ gửi báo cáo tổng hợp
  // (Excel đính kèm, tô màu đỏ/vàng theo ngưỡng) do ADMIN tự cấu hình, KHÔNG áp dụng cho 9 job nhắc hạn
  // khác (những job đó vẫn "mỗi 24h kể từ lúc khởi động", hardcode, không đổi — người dùng xác nhận rõ
  // "chỉ áp dụng cho ngưỡng tồn thôi"). dayOfWeek theo đúng quy ước Date.getDay() (0=Chủ Nhật..6=Thứ 7)
  // để job so khớp trực tiếp không cần quy đổi; dayOfMonth chặn trần 28 để tránh lỗi tháng thiếu ngày
  // (2, 4, 6, 9, 11 có ít hơn 31 ngày). Mặc định: Hàng tuần, Thứ 2, 20:00 — xem
  // jobs/shelfStockThresholdAlert.js::shouldSendDigestNow() cho logic so khớp + chống gửi trùng. Giờ mặc
  // định ĐỔI từ 07:00 sang 20:00 (rà soát chéo độc lập phát hiện: "Tồn Hôm Nay" chỉ tính từ 0h cùng ngày
  // -> gửi lúc 07:00 gần như chưa ai ghi nhận gì, báo cáo sẽ toàn màu đỏ sai lệch thực tế; 20:00 phản ánh
  // đúng hơn hoạt động cả ngày) — CHỈ đổi giá trị mặc định khi admin CHƯA từng cấu hình, admin vẫn tự chọn
  // giờ khác (kể cả 07:00) bất cứ lúc nào qua panel #adminSubShelfDigest.
  shelfThresholdDigestSchedule: {
    frequency: 'WEEKLY', // 'DAILY' | 'WEEKLY' | 'MONTHLY'
    hour: 20,
    dayOfWeek: 1, // Thứ 2 (Date.getDay(): 0=CN,1=T2,...,6=T7)
    dayOfMonth: 1,
    lastSentPeriodKey: null // chống gửi trùng trong CÙNG 1 kỳ dù hourly tick chạy nhiều lần/server restart
  },
  // shelfReconDigestSchedule (Kiểm Soát Hàng Hóa > "📊 Đối Chiếu", 11/2026, theo yêu cầu người dùng
  // "đối chiếu cũng sẽ đặt lịch gửi email được") — CÙNG HÌNH DẠNG shelfThresholdDigestSchedule ở trên
  // nhưng TÁCH RIÊNG key (lastSentPeriodKey độc lập) vì người dùng xác nhận muốn tần suất riêng cho 2
  // báo cáo. Xem jobs/shelfStockReconDigestAlert.js::shouldSendDigestNow() (tái dùng NGUYÊN hàm của
  // shelfStockThresholdAlert.js, không copy lại logic).
  shelfReconDigestSchedule: {
    frequency: 'WEEKLY',
    hour: 20,
    dayOfWeek: 1,
    dayOfMonth: 1,
    lastSentPeriodKey: null
  },
  // shelfReconExtraRecipients (Kiểm Soát Hàng Hóa > "📊 Đối Chiếu", 11/2026) — map {dept: [username,...]},
  // người nhận THÊM (ngoài 3 tầng quyền tự động shelfLocationManage/shelfReportView.depts/.all, tính
  // ĐỘNG lúc gửi — xem jobs/shelfStockReconDigestAlert.js) do CHÍNH cửa hàng trưởng siêu thị đó tự chọn
  // qua picker ở màn Đối Chiếu (PUT /api/shelf-stock/recon-recipients, routes/shelfStock.js — CHỈ sửa
  // ĐÚNG key = dept của người gọi qua withLockedAppDataValue, không đi qua route generic POST
  // /api/data/:key để tránh 1 siêu thị ghi đè nhầm toàn bộ map của siêu thị khác).
  shelfReconExtraRecipients: {},
  // Vận Hành > "Siêu Thị" > Giai đoạn Dự toán — ĐÃ BỎ HẲN phê duyệt (chủ ứng dụng xác nhận: không có bước
  // duyệt nào ở Vận Hành > Siêu Thị, kể cả Dự toán, để trưởng phòng tự lập/lưu) — 2 map cấu hình
  // operationStoreOpenEstimateDeptWorkflows/operationRepairEstimateDeptWorkflows đã xoá khỏi đây.
  // Hợp đồng — 2 quy trình TÁCH RIÊNG (xem lib/workflowEngine.js/lib/createValidation.js): "Phê Duyệt"
  // (contractApprovalDeptWorkflows, cùng khuôn deptWorkflows/carDeptWorkflows) + tối đa 4 lớp bổ sung
  // tuỳ chọn (contractApprovalGroups/contractApprovalLevels — cùng khuôn submissionApprovalGroups/
  // submissionApprovalLevels ở trên nhưng RIÊNG, không dùng chung dữ liệu, và KHÔNG có field
  // blocking/allowFileReplacementProposal — Hợp Đồng không có khái niệm nhóm không-chặn kiểu "Xin ý
  // kiến" của Văn Bản Trình, mọi nhóm đều là 1 bước duyệt); "Quản Lý HĐ" (contractManageDeptWorkflows)
  // đơn giản theo phòng ban, không có lớp.
  contractApprovalDeptWorkflows: DEFAULT_MAP,
  // contractTypeApprovalDeptWorkflows (11/2026, "làm giống Văn Bản Trình" theo yêu cầu người dùng — tách
  // quy trình Phê Duyệt HĐ/Phụ lục mới theo "Loại Pháp Lý"): {loại: {phòng ban: cfg}}, cùng khuôn
  // submissionTypeDeptWorkflows — khi RỖNG (mặc định), buildEffectiveContractApprovalWorkflowServer()/
  // resolveContractApprovalWorkflow() luôn fallback về contractApprovalDeptWorkflows cũ, hành vi KHÔNG
  // đổi gì cho tới khi admin chủ động cấu hình riêng cho 1 loại nào đó.
  contractTypeApprovalDeptWorkflows: {},
  contractApprovalGroups: [
    { id: 'GD_PGD', label: 'Giám Đốc/Phó Giám Đốc', order: 1, singleApprover: false, members: [] },
    { id: 'PTGD', label: 'Phó Tổng Giám Đốc', order: 2, singleApprover: false, members: [] },
    { id: 'TRO_LY_THU_KY', label: 'Bộ Phận Trợ Lý/Thư Ký', order: 3, singleApprover: false, members: [] },
    { id: 'TGD', label: 'Tổng Giám Đốc', order: 4, singleApprover: true, members: [] }
  ],
  contractApprovalLevels: [
    { id: 'TGD', label: 'Tổng giám đốc phê duyệt', order: 1, visibleGroupIds: ['GD_PGD', 'PTGD', 'TRO_LY_THU_KY', 'TGD'], lockedGroupIds: ['TRO_LY_THU_KY', 'TGD'] },
    { id: 'PTGD', label: 'Phó tổng giám đốc phê duyệt', order: 2, visibleGroupIds: ['GD_PGD', 'PTGD'], lockedGroupIds: ['PTGD'] },
    { id: 'GD_PGD', label: 'Giám đốc/phó giám đốc phê duyệt', order: 3, visibleGroupIds: ['GD_PGD'], lockedGroupIds: ['GD_PGD'] },
    { id: 'KHAC', label: 'Phê duyệt khác', order: 4, visibleGroupIds: null, lockedGroupIds: [], isSystemDefault: true }
  ],
  contractManageDeptWorkflows: DEFAULT_MAP,

  // Thanh Toán — "Chuyển Xác Nhận Thanh Toán" (đề nghị PENDING) giờ đi qua quy trình duyệt THEO PHÒNG
  // BAN (cùng khuôn contractManageDeptWorkflows/budgetDeptWorkflows ở trên), thay cho quyền phẳng
  // paymentManage/admin trước đây — xem lib/workflowEngine.js MODULE_CONFIGS.paymentRequests. Rỗng mặc
  // định (chưa cấu hình dept nào -> chỉ admin duyệt được, khớp hành vi mọi module chưa cấu hình khác ở
  // trên) — admin cấu hình ở tab "Quy Trình & Phê Duyệt" > "💰 QT Thanh Toán".
  paymentDeptWorkflows: {},

  // Nhóm Phê Duyệt Cuối (10/2026) — cơ chế TÁCH RIÊNG hoàn toàn khỏi Hợp Đồng/Văn Bản Trình, áp dụng cho
  // 10 quy trình KHÁC ở "Quy Trình & Phê Duyệt" (WF_MODULE_CONFIG ở module-workflow.js TRỪ SUBMISSION/
  // CONTRACT_APPROVAL/CONTRACT_MANAGE — 2 quy trình đó giữ nguyên cơ chế riêng
  // submissionApprovalGroups+Levels/contractApprovalGroups+Levels ở trên, không đụng tới). Dùng ĐÚNG
  // khuôn dữ liệu contractApprovalGroups/contractApprovalLevels (groups/levels, không có
  // blocking/allowFileReplacementProposal — mọi nhóm đều là 1 bước duyệt, không có khái niệm "Xin ý
  // kiến" không-chặn), nhưng MỖI quy trình có 1 CẶP KEY PHẲNG riêng (`extraApprovalGroups_<moduleKey>`/
  // `extraApprovalLevels_<moduleKey>`) thay vì gộp chung 1 map — cố ý làm PHẲNG (không lồng theo
  // moduleKey) để tái dùng NGUYÊN VẸN cơ chế admin UI + guard toàn vẹn tham chiếu đã có sẵn cho
  // contractApprovalGroups/Levels (APPROVAL_GROUPS_ADMIN_CONFIG ở module-admin-submissiongroups.js,
  // APPROVAL_GROUPS_TO_LEVELS_KEY/APPROVAL_LEVELS_TO_GROUPS_KEY ở routes/data.js) — chỉ cần thêm entry
  // vào các map đó, không cần viết lại logic map-theo-key riêng. Mỗi quy trình có bộ nhóm+cấp ĐỘC LẬP
  // hoàn toàn (khác nhau, không dùng chung), y hệt cách Hợp Đồng và Văn Bản Trình vốn đã tách 2 bộ riêng.
  // moduleKey nào có mảng nhóm HOẶC mảng cấp rỗng (0 phần tử) = tính năng CHƯA BẬT cho quy trình đó —
  // form tạo hồ sơ KHÔNG hiện gì, server KHÔNG đòi hỏi approvalLevel/selectedLayerKeys gì cả (an toàn
  // tuyệt đối, không đổi hành vi cho tới khi admin chủ động cấu hình đủ groups+levels cho đúng moduleKey
  // đó). Xem prepareExtraApprovalSelectionForCreate() ở lib/createValidation.js.
  extraApprovalGroups_DOC: [], extraApprovalLevels_DOC: [],
  extraApprovalGroups_CAR: [], extraApprovalLevels_CAR: [],
  extraApprovalGroups_OFFICE_BUY: [], extraApprovalLevels_OFFICE_BUY: [],
  extraApprovalGroups_OFFICE_FIX: [], extraApprovalLevels_OFFICE_FIX: [],
  extraApprovalGroups_VPP: [], extraApprovalLevels_VPP: [],
  extraApprovalGroups_PAYMENT: [], extraApprovalLevels_PAYMENT: [],
  extraApprovalGroups_ITPRICE_RETAIL: [], extraApprovalLevels_ITPRICE_RETAIL: [],
  extraApprovalGroups_ITPRICE_WHOLESALE: [], extraApprovalLevels_ITPRICE_WHOLESALE: [],
  extraApprovalGroups_OPERATION_ORDER_STORE: [], extraApprovalLevels_OPERATION_ORDER_STORE: [],
  extraApprovalGroups_OPERATION_ORDER_HO: [], extraApprovalLevels_OPERATION_ORDER_HO: [],

  // Nhân Sự > Cơ Cấu Tổ Chức v2 (cây có VERSIONING) + Cấu Hình Luồng Đánh Giá KPI Theo Vị Trí — thay
  // HẲN bản v1 (cây suy ra trực tiếp từ user.managerUsername, không lưu ở đây + kpiEvaluatorConfig map
  // phẳng dept×jobTitle, đã gỡ) theo tài liệu thiết kế mới. Mỗi phần tử là 1 "version" cây tổ chức —
  // {id, versionName, status: DRAFT|APPLIED|ARCHIVED, effectiveDate, clonedFromVersionId, nodes[], kpiFlow[],
  // createdBy, createdAt, appliedBy, appliedAt} — xem toàn bộ logic ở lib/orgChart.js (đầu file đó giải
  // thích rõ các điều chỉnh so với tài liệu gốc cho khớp kiến trúc JSON-blob, VD KHÔNG có bảng
  // Positions/PositionAssignments-có-lịch-sử riêng). Quản lý/sửa HOÀN TOÀN qua routes/orgChart.js — client
  // KHÔNG tự ý POST /api/data/orgChartVersions (xem NON_ADMIN_GATED_KEYS, routes/data.js, chỉ để phòng
  // thủ, không phải đường ghi chính thức). Đọc mở cho orgChartManage/nhanSuManage/kpiFlowConfigManage/admin.
  orgChartVersions: [],
  // orgChartDiagramNodes (11/2026, "🖼️ Cây Sơ Đồ Tổ Chức" RIÊNG, tách biệt hoàn toàn khỏi orgChartVersions
  // — xem lib/orgChartDiagramTree.js) — mảng phẳng {id, parentNodeId, nodeName}, parentNodeId=null là
  // node gốc (có thể nhiều node gốc song song).
  // LỖI ĐÃ VÁ (báo cáo người dùng 11/2026, "bấm Thêm Vào Sơ Đồ báo lỗi ⛔ Không thể thêm Phòng Ban" ngay
  // lần thêm Phòng Ban ĐẦU TIÊN sau khi nâng cấp lên bản có tính năng này): khoá AppData này BỊ BỎ SÓT
  // khỏi DEFAULTS lúc tạo tính năng (chỉ có đúng orgChartVersions ở trên) — seedDefaults() (chạy mỗi lần
  // khởi động server, xem seedDefaults.js) chỉ tự tạo dòng trong dbo.AppData cho KHOÁ CÓ MẶT trong
  // DEFAULTS, nên "orgChartDiagramNodes" CHƯA BAO GIỜ được tạo dòng trên CSDL thật đã triển khai trước đó.
  // GET /api/org-chart/diagram-nodes vẫn chạy được (getAppDataValue(...) || [] — tự có giá trị mặc định
  // khi đọc, không throw) nên tab vẫn MỞ ra bình thường và hiện đúng danh sách rỗng, không ai nhận ra —
  // nhưng POST/PATCH/DELETE đều gọi withLockedAppDataValue(), hàm này BẮT BUỘC dòng phải tồn tại sẵn
  // (throw "Key không tồn tại trong AppData" nếu chưa có — xem lib/appData.js) nên mọi lượt SỬA đều sập
  // 500, rơi vào đúng thông báo chung "Không thể thêm Phòng Ban" (routes/orgChart.js). Thêm dòng NÀY vào
  // DEFAULTS là ĐỦ để vá — seedDefaults() tự chèn dòng còn thiếu ngay lần khởi động/pm2 restart kế tiếp
  // sau khi deploy bản vá này, không cần thao tác thủ công nào khác trên CSDL.
  orgChartDiagramNodes: [],
  employeeProfiles: [],
  // hrProfileManagerVisibleFields (9/2026, theo yêu cầu người dùng) — mảng field NHẠY CẢM (subset
  // lib/employeeProfile.js::SENSITIVE_FIELDS) admin chủ động MỞ THÊM cho "quản lý trực tiếp xem giới
  // hạn" (hrProfileView, KHÔNG có hrProfileManage) — xem getProfileForViewer(). Mặc định [] (giữ nguyên
  // hành vi cũ: ẩn HẾT). Chỉ hrProfileManage/admin cấu hình được, qua GET/PUT
  // /api/hr-profile/manager-field-config.
  hrProfileManagerVisibleFields: [],
  // hrProfileSelfVisibleFields (9/2026, theo yêu cầu người dùng) — đối xứng hrProfileManagerVisibleFields
  // ở trên nhưng áp dụng cho "Hồ Sơ Của Tôi" (nhân viên tự xem hồ sơ CHÍNH MÌNH thay vì quản lý trực tiếp
  // xem hồ sơ người khác) — mảng field (subset lib/employeeProfile.js::SENSITIVE_FIELDS, nay đã mở rộng
  // lên 15 trường) nhân viên được phép THẤY trên hồ sơ của chính họ. Mặc định [] — CÙNG NGUYÊN TẮC với
  // hrProfileManagerVisibleFields ở trên (theo phản hồi người dùng: "quyền được xem chỉ được xem khi tôi
  // chọn trường ở đây" — KHÔNG trường nào hiện cho tới khi admin chủ động chọn). Chỉ hrProfileManage/
  // admin cấu hình được, qua GET/PUT /api/hr-profile/self-field-config.
  hrProfileSelfVisibleFields: [],

  // Nhân Sự > Công & Phép (Phần E tài liệu thiết kế, Đợt 3/4) — xem lib/attendance.js đầu file giải
  // thích các điều chỉnh so với tài liệu gốc. 3 collection nhỏ dưới đây là AppData thường (không tăng
  // trưởng theo thời gian, khác 5 collection dbo.Records attendanceRecords/shiftRoster/
  // shiftSwapRequests/leaveBalances/leaveRequests — xem lib/recordStore.js MIGRATED_COLLECTIONS).
  // shiftTemplates: danh mục ca làm việc Siêu Thị {id, shiftCode, shiftName, startTime, endTime,
  // breakMinutes, isNightShift, standardHours, isActive} — quản lý qua màn Công & Phép (hrShiftRosterManage/
  // hrAttendanceManage/admin, xem NON_ADMIN_GATED_KEYS routes/data.js).
  shiftTemplates: [],
  // publicHolidays: danh sách ngày lễ {date:'YYYY-MM-DD', name} dùng tính IsHolidayWork (cả 2 mô hình
  // chấm công) — cùng gate hrAttendanceManage/admin.
  publicHolidays: [],
  // attendanceHoConfig: 1 object cấu hình DUY NHẤT giờ hành chính áp dụng chung cho toàn bộ nhân viên
  // mô hình HO (posType='HO') — startTime/endTime dạng "HH:mm", lateGraceMinutes = số phút trễ được
  // châm chước trước khi tính IsLate=true.
  attendanceHoConfig: { startTime: '08:00', endTime: '17:00', breakMinutes: 60, standardHoursPerDay: 8, lateGraceMinutes: 0, explainDays: 3 },
  // attendanceClockApiKeys: API key CẤP RIÊNG cho máy chấm công vật lý/hệ thống trung gian đẩy dữ liệu
  // qua POST /api/attendance/clock-punch (routes/attendanceClockPunch.js) — TÁCH KHỎI externalApiKeys
  // (dùng cho tích hợp xác thực tài khoản, routes/externalAuthVerify.js) dù dùng chung hạ tầng
  // sinh/hash/so khớp key + chặn IP theo dải (lib/externalAuth.js) — tách riêng để giảm phạm vi ảnh
  // hưởng nếu 1 trong 2 loại key bị lộ (máy chấm công thường đặt vật lý ở nơi công cộng hơn, rủi ro lộ
  // khác hẳn 1 tích hợp backend-to-backend). Quản lý qua routes/attendanceClockAdmin.js (mirror hệt
  // routes/externalAuthAdmin.js). ẨN HOÀN TOÀN với non-admin qua GET /api/data (xem
  // sanitizeAttendanceClockApiKeys() routes/data.js) — cùng khuôn externalApiKeys.
  attendanceClockApiKeys: [],

  // Nhân Sự > Lương (xem lib/payroll.js đầu file) — % BHXH/BHYT/BHTN, biểu thuế TNCN, giảm trừ bản
  // thân/người phụ thuộc, trần đóng BHXH, ngày công chuẩn HO/Siêu thị — CẤU HÌNH admin/hrPayrollManage
  // sửa được (PUT /api/payroll/rate-config), KHÔNG hardcode trong code tính lương. Seed rỗng {} — server
  // tự merge với payroll.defaultRateConfig() (giá trị tham khảo) khi đọc, nên KHÔNG cần khởi tạo đủ field
  // ở đây (tránh 2 nơi phải đồng bộ khi thêm field cấu hình mới sau này).
  payrollRateConfig: {},
  // payrollPeriods/payslips: dbo.Records (MIGRATED_COLLECTIONS), KHÔNG cần seed ở đây — cùng khuôn
  // laborContracts/attendanceRecords. notifications: cùng lý do.
  // checklistTemplates/checklistSubmissions (module TOP-LEVEL "Checklist Đánh Giá Siêu Thị", xem
  // lib/checklist.js): cùng lý do — MIGRATED_COLLECTIONS (dbo.Records), KHÔNG seed ở đây.

  // Phân quyền theo module dùng dạng { all, depts } (VD docDownload/submissionDownload/contractDownload/
  // carDownload/officeDownload) — xem/tạo mới theo TOÀN CÔNG TY (all:true) hoặc chỉ trong DANH SÁCH
  // PHÒNG BAN chỉ định (depts:[...]); phòng ban của chính người dùng luôn được phép mặc định dù không
  // liệt kê ở đây. carView/officeView (quyền XEM xuyên phòng ban dạng này) đã BỎ HẲN (10/2026, "Việc D
  // mở rộng") — xem deptViewScopeConfig.car/office.extraViewers ở trên. Riêng Phòng Họp (meetingBook,
  // 10/2026), Văn Bản Trình (submissionCreate, 10/2026), Hợp Đồng (contractCreate,
  // 10/2026), Đăng Ký Xe (carCreate, 10/2026), Văn Phòng (officeCreate, 10/2026) và Tài Liệu (uploadAll,
  // 10/2026, "6-module") đã rút gọn thành 1 quyền phẳng boolean duy nhất — tự khoá đúng phòng ban,
  // không còn dạng {all,depts}. docPublish/docViewPublished/docDownloadPublished (10/2026, "6-module",
  // mới) — 3 quyền "Phát Hành" tài liệu, ĐỘC LẬP với uploadAll, không theo phòng ban, mặc định false cho
  // mọi user (chưa seed user nào cần — admin tự gán khi cần qua Phân Quyền).
  // startDate (Đào Tạo Đợt 6, "ngày vào làm việc") — mốc DUY NHẤT để tính các hạn Giai Đoạn 1/2/3 của Đào
  // Tạo Tân Binh (onboardingProgress, xem lib/createValidation.js/lib/recordActions.js). Rỗng mặc định
  // ở toàn bộ user seed (4 tài khoản dưới đây đều là tài khoản quản trị/cũ, không phải "tân binh" cần
  // theo dõi) — KHÔNG backfill, admin tự nhập lại ở form Quản Lý Người Dùng khi cần; tạo hồ sơ
  // onboardingProgress cho 1 nhân viên chưa có startDate sẽ bị chặn ngay ở server (thông báo rõ ràng).
  users: [
    {
      id: 1, username: 'admin', pass: '123456', name: 'Quản Trị Viên', email: 'admin@company.com', phone: '0901112223', dept: 'Phòng IT', startDate: '',
      perms: { admin: true } // admin:true bỏ qua mọi kiểm tra phạm vi khác, toàn quyền hệ thống
    },
    {
      id: 2, username: 'nv_nhansu', pass: '123456', name: 'Nguyễn Văn A', email: 'nhansu@company.com', phone: '0902223334', dept: 'Phòng Nhân Sự', startDate: '',
      perms: {
        admin: false,
        // uploadAll (10/2026, "6-module"): bỏ {all,depts} (uploadDepts), chỉ còn 1 cờ phẳng boolean, tự
        // khoá đúng phòng ban — người này đã có uploadDepts=['Phòng Nhân Sự'] (đúng phòng mình) nên giữ
        // nguyên true để không mất quyền đang có.
        uploadAll: true,
        docDownload: { all: false, depts: ['Phòng Nhân Sự'] },
        submissionCreate: true, submissionDownload: { all: false, depts: ['Phòng Nhân Sự'] },
        contractCreate: true, contractDownload: { all: false, depts: ['Phòng Nhân Sự'] },
        meetingBook: true,
        meetingApprove: false, meetingCancel: true,
        carCreate: true, carDownload: { all: false, depts: ['Phòng Nhân Sự'] },
        officeCreate: true, officeDownload: { all: false, depts: ['Phòng Nhân Sự'] },
        officeBuy: true, officeFix: true
      }
    },
    {
      id: 3, username: 'ks_kiemsoat', pass: '123456', name: 'Lê Văn KS', email: 'kiemsoat@company.com', phone: '0903334445', dept: 'Phòng IT', startDate: '',
      perms: {
        admin: false,
        // uploadAll (10/2026, "6-module"): bỏ {all,depts}, chỉ còn 1 cờ phẳng — không có uploadDepts cũ
        // nên không có quyền để giữ, vẫn tự xem được tài liệu phòng mình qua forceOwnDept lúc tạo mới.
        uploadAll: false,
        docDownload: { all: false, depts: [] },
        // Kiểm soát viên cần xem xuyên phòng ban để kiểm toán, nhưng chỉ tạo hồ sơ trong phòng mình.
        // Quyền Xem xuyên phòng ban nay cấu hình ở deptViewScopeConfig.submission/contract/car/
        // office.extraViewers (xem ngay phía trên, "Việc D"/"Việc D mở rộng") — KHÔNG còn qua
        // submissionView/contractView/carView/officeView.all nữa.
        submissionCreate: true, submissionDownload: { all: false, depts: [] },
        contractCreate: true, contractDownload: { all: false, depts: [] },
        meetingBook: true,
        meetingApprove: true, meetingCancel: true,
        internalPostApprove: true,
        carCreate: true, carDownload: { all: false, depts: [] },
        officeCreate: true, officeDownload: { all: false, depts: [] },
        officeBuy: true, officeFix: true
      }
    },
    {
      id: 4, username: 'sep_duyet', pass: '123456', name: 'Phạm Văn BGD', email: 'giamdoc@company.com', phone: '0904445556', dept: 'Ban Giám Đốc', startDate: '',
      perms: {
        admin: false,
        // uploadAll (10/2026, "6-module"): bỏ {all,depts}, chỉ còn 1 cờ phẳng — đã có uploadAll=true từ
        // trước nên giữ nguyên.
        uploadAll: true,
        docDownload: { all: true, depts: [] },
        // Ban Giám Đốc cần toàn quyền xem & tạo trên mọi module để phê duyệt/giám sát toàn công ty.
        // Quyền Xem xuyên phòng ban nay cấu hình ở deptViewScopeConfig.submission/contract/car/
        // office.extraViewers (xem ngay phía trên, "Việc D"/"Việc D mở rộng") — KHÔNG còn qua
        // submissionView/contractView/carView/officeView.all nữa.
        submissionCreate: true, submissionDownload: { all: true, depts: [] },
        contractCreate: true, contractDownload: { all: true, depts: [] },
        meetingBook: true,
        meetingApprove: true, meetingCancel: true,
        internalPostApprove: true, paymentManage: true,
        carCreate: true, carDownload: { all: true, depts: [] },
        officeCreate: true, officeDownload: { all: true, depts: [] },
        officeBuy: true, officeFix: true
      }
    }
  ],

  meetingAttendeeTemplates: []
  // systemLogs (Bước 6a), tasks (Bước 6b), submissions + docs + carRegs + officeReqs + contracts +
  // meetings + meetingMinutes + internalPosts (Bước 6c-6j, HOÀN TẤT lộ trình Bước 6) KHÔNG còn ở đây —
  // lưu ở bảng riêng (dbo.SystemLogs, dbo.Tasks, dbo.Records — xem lib/systemLogStore.js,
  // lib/taskStore.js, lib/recordStore.js), không còn là 1 dòng JSON trong AppData. routes/data.js
  // không nhận các key này làm key hợp lệ nữa (loại khỏi VALID_KEYS tự nhiên vì không còn trong
  // DEFAULTS) — systemLogs dùng POST/DELETE /api/log (routes/systemLog.js), tasks dùng route riêng
  // theo hành động dưới /api/records/tasks/... (routes/records.js), submissions/docs/carRegs/officeReqs
  // dùng /api/create/<module> + /api/workflow/<module>/... (routes/create.js, routes/workflow.js),
  // contracts TẠO qua /api/create/contracts + SỬA qua /api/records/contracts/:id/edit
  // (routes/records.js), meetings TẠO qua /api/create/meetings + duyệt/huỷ qua
  // /api/meetings/:id/approve|cancel (routes/meetingActions.js), meetingMinutes TẠO/SỬA/XOÁ qua
  // /api/records/minutes[/...], internalPosts TẠO qua /api/create/internalPosts + 5 hành động tương
  // tác (đánh dấu đã đọc/thích/bình luận/đăng ký đào tạo) qua /api/records/internalPosts/:id/<action>
  // (cùng routes/records.js) — mỗi collection tiếp theo được thêm vào lib/recordStore.js
  // MIGRATED_COLLECTIONS sẽ tự động theo đúng mẫu này (miễn route đọc/ghi của nó đã đi qua
  // getAllForCollection/createForCollection/withLockedRecordForCollection/deleteRecordForCollection),
  // không cần sửa gì thêm ở routes/data.js.
};

module.exports = { DEFAULTS };
