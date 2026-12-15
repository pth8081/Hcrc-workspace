// scripts/diagnose-released-codes.js — Script CHỈ ĐỌC (không ghi/xoá gì, an toàn 100%), chạy để CHẨN
// ĐOÁN vì sao 1 mã Onboarding đã Huỷ KHÔNG hiện trong panel "♻️ Mã Đã Giải Phóng" dù nhìn tưởng đã trống,
// sau bản vá v32.33 (bỏ phụ thuộc cờ employeeCodeReleased, tính sống qua GET /api/hr-profile/released-codes).
//
// LÝ DO VIẾT (12/2026, theo yêu cầu TRỰC TIẾP người dùng kèm ảnh chụp thật — sau khi deploy v32.33 vẫn
// báo "Không có Mã Nhân Viên nào đang giải phóng" dù "Danh Sách Quy Trình" hiện RẤT NHIỀU dòng "❌ ĐÃ HUỶ"
// (BL3907, BL3904, BL3905, BL3903, BL3902, BL3901, BL3900, BL3898, BL3893, BL3882, BL3880...)): điều kiện
// v32.33 là "CANCELLED + ONBOARDING + hiện KHÔNG còn employeeProfiles nào giữ mã" — rất có thể các mã này
// (đều dính líu tới đợt xử lý sự cố trùng mã Hiếu/Phương, đổi mã qua lại nhiều lần) vẫn còn 1 hồ sơ
// employeeProfiles "mồ côi"/đang hoạt động GIỮ mã đó, nên vẫn bị coi là "chưa trống" — không phải lỗi bản
// vá, mà là tồn đọng dữ liệu từ sự cố trước. Script này liệt kê CHÍNH XÁC từng mã, lý do bị chặn hay
// không, để biết hướng xử lý tiếp (dọn hồ sơ mồ côi, hay có gì bất thường cần báo lại).
//
// CHẠY (từ thư mục server/, .env phải có sẵn ở đó):
//   node scripts/diagnose-released-codes.js            -> liệt kê TẤT CẢ (mặc định).
//   node scripts/diagnose-released-codes.js BL3900     -> chỉ tra riêng (các) mã chỉ định.

const { getAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');

async function main() {
  const filterCodes = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const onlyFilter = filterCodes.length > 0 ? new Set(filterCodes.map(c => c.toUpperCase())) : null;

  const [hrProcesses, employeeProfilesRaw] = await Promise.all([
    getAllForCollection('hrProcesses'), getAppDataValue('employeeProfiles')
  ]);
  const employeeProfiles = employeeProfilesRaw || [];
  const profileByCode = new Map();
  for (const p of employeeProfiles) {
    if (!profileByCode.has(p.employeeCode)) profileByCode.set(p.employeeCode, []);
    profileByCode.get(p.employeeCode).push(p);
  }

  const cancelledOnboarding = hrProcesses.filter(p => p.processType === 'ONBOARDING' && p.status === 'CANCELLED');
  console.log(`Tổng số quy trình ONBOARDING đã CANCELLED: ${cancelledOnboarding.length}\n`);

  // dedupe theo employeeCode — mirror đúng GET /released-codes (giữ bản ghi id lớn nhất)
  const latestByCode = new Map();
  for (const p of cancelledOnboarding) {
    const prev = latestByCode.get(p.employeeCode);
    if (!prev || p.id > prev.id) latestByCode.set(p.employeeCode, p);
  }

  // isCancelledQueuePlaceholder() — PHẢI mirror ĐÚNG điều kiện ở lib/hrProcessOnboardingCreate.js và
  // routes/employeeProfile.js::GET /released-codes (bản sửa sau script chẩn đoán này, cùng ngày, theo
  // phát hiện THẬT từ chính lượt chạy script này trên production — 11/11 mã bị chặn, TẤT CẢ đều do còn 1
  // hồ sơ employeeProfiles DRAFT dạng "mẩu ghi chú báo cáo" do Huỷ qua "✖ Hủy" ở tab Hồ Sơ Onboarding) —
  // hồ sơ này KHÔNG còn tính là "đang giữ mã" nữa, không phải bỏ sót để sửa tiếp.
  const isCancelledQueuePlaceholder = (prof) => prof.status === 'DRAFT' && !prof.username && prof.onboardingQueueStatus === 'CANCELLED';
  const isOrphanDraft = (prof) => prof.status === 'DRAFT' && prof.processId == null && !prof.username;

  let countFree = 0, countBlocked = 0;
  const codesToShow = [...latestByCode.values()]
    .filter(p => !onlyFilter || onlyFilter.has((p.employeeCode || '').toUpperCase()))
    .sort((a, b) => (a.employeeCode || '').localeCompare(b.employeeCode || ''));

  for (const p of codesToShow) {
    const code = p.employeeCode;
    const profiles = profileByCode.get(code) || [];
    const realBlockers = profiles.filter(prof => !isCancelledQueuePlaceholder(prof));
    if (realBlockers.length === 0) {
      countFree++;
      const note = profiles.length > 0 ? ` (hồ sơ "mẩu ghi chú báo cáo" không còn tính là giữ mã nữa, xem bản sửa cùng ngày)` : '';
      console.log(`✅ ${code} (từng là "${p.fullName || ''}") — KHÔNG có employeeProfiles nào THẬT SỰ giữ mã${note} -> PHẢI hiện trong "♻️ Mã Đã Giải Phóng". Nếu không thấy, có thể trình duyệt/app đang cache cũ — thử "🔄 Làm Mới"/tải lại trang.`);
    } else {
      countBlocked++;
      console.log(`⛔ ${code} (từng là "${p.fullName || ''}") — BỊ CHẶN, hiện có ${realBlockers.length} hồ sơ employeeProfiles THẬT SỰ giữ mã này:`);
      for (const prof of realBlockers) {
        const tag = isOrphanDraft(prof)
          ? ' <-- MỒ CÔI (DRAFT, không gắn quy trình/tài khoản nào — có thể xoá qua "🗑️ Xoá" ở Quản Lý Hồ Sơ, hoặc script fix-bl3900-bl3906-hr-onboarding.js nếu trùng đúng 2 mã đó)'
          : '';
        console.log(`     - status=${prof.status}, processId=${prof.processId ?? 'null'}, username=${prof.username || '(chưa liên kết)'}${tag}`);
      }
    }
  }

  console.log(`\n==== Tổng kết: ${countFree} mã ĐỦ ĐIỀU KIỆN hiện trong "♻️ Mã Đã Giải Phóng", ${countBlocked} mã BỊ CHẶN bởi hồ sơ employeeProfiles còn giữ ====`);
}

module.exports = { main };

if (require.main === module) {
  main().then(() => process.exit(0)).catch(err => {
    console.error('⛔ Lỗi khi chạy script chẩn đoán:', err);
    process.exit(1);
  });
}
