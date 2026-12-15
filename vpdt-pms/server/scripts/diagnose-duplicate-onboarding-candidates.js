// scripts/diagnose-duplicate-onboarding-candidates.js — Script CHỈ ĐỌC (không ghi/xoá gì, an toàn 100%),
// chạy để tìm TẤT CẢ các ứng viên bị tạo TRÙNG từ 2+ quy trình Onboarding ĐANG THỰC HIỆN (IN_PROGRESS)
// — cùng Họ Tên + Phòng Ban/Siêu Thị + Chức Danh.
//
// LÝ DO VIẾT (12/2026, theo yêu cầu người dùng "đã xử lý hết yêu cầu của tôi chưa?" sau khi phát hiện +
// vá lỗi thật — "Nguyễn Viết Trưởng" bị tạo trùng 2 quy trình Onboarding ở 2 Mã Nhân Viên khác nhau, do
// lớp chắn chống trùng ứng viên (thêm lúc vá lỗi "Đoàn Ngọc Minh") vô tình bỏ sót nhánh "cấp lại Mã Đã
// Giải Phóng cho ứng viên MỚI" — xem lib/hrProcessOnboardingCreate.js, bản vá v32.35): lỗi này đã tồn tại
// từ khi tính năng "♻️ Mã Đã Giải Phóng" ra đời (v32.32), nên CÓ THỂ còn những ứng viên KHÁC cũng đã bị
// tạo trùng tương tự mà chưa ai phát hiện ra (chỉ lộ ra khi va chạm đúng tình huống CODE_COLLISION_BLOCKED
// như Nguyễn Viết Trưởng). Script này quét TOÀN BỘ hrProcesses để tìm hết mọi trường hợp tương tự, không
// chờ phát hiện dần từng người một.
//
// CHẠY NHƯ THẾ NÀO (từ thư mục server/, .env phải có sẵn ở đó):
//   node scripts/diagnose-duplicate-onboarding-candidates.js
//
// Script CHỈ liệt kê — không tự xoá/huỷ gì. Với mỗi nhóm trùng tìm thấy, người dùng tự vào "Danh Sách Quy
// Trình" xác định quy trình nào là THẬT (đang có checklist/tiến độ đúng) rồi bấm "Huỷ Quy Trình" cho (các)
// bản ghi thừa còn lại (không xoá hẳn, giữ lịch sử để tra soát).

const { getAllForCollection } = require('../lib/recordStore');

function normalize(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

async function main() {
  const hrProcesses = await getAllForCollection('hrProcesses');
  const onboarding = hrProcesses.filter(p => p.processType === 'ONBOARDING');
  const inProgress = onboarding.filter(p => p.status === 'IN_PROGRESS');

  console.log(`Tổng số quy trình ONBOARDING đang "Đang thực hiện" (IN_PROGRESS): ${inProgress.length}\n`);

  // Nhóm theo (Họ Tên chuẩn hoá + Phòng Ban + Chức Danh) — ĐÚNG khuôn điều kiện lớp chắn chống trùng ứng
  // viên (lib/hrProcessOnboardingCreate.js).
  const groups = new Map();
  for (const p of inProgress) {
    const key = `${normalize(p.fullName)}|||${String(p.employeeDept || '').trim()}|||${String(p.employeeJobTitle || '').trim()}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }

  const duplicateGroups = [...groups.entries()].filter(([, items]) => items.length > 1);

  if (duplicateGroups.length === 0) {
    console.log('✅ KHÔNG tìm thấy ứng viên nào bị tạo trùng 2+ quy trình Onboarding đang thực hiện — dữ liệu sạch.');
    return;
  }

  console.log(`⚠️  Tìm thấy ${duplicateGroups.length} ỨNG VIÊN bị tạo TRÙNG (2+ quy trình Onboarding IN_PROGRESS cùng Họ Tên + Phòng Ban + Chức Danh):\n`);
  for (const [, items] of duplicateGroups) {
    const sorted = items.slice().sort((a, b) => a.id - b.id);
    console.log(`👤 "${sorted[0].fullName}" (${sorted[0].employeeDept || ''} — ${sorted[0].employeeJobTitle || ''}) — ${sorted.length} bản ghi:`);
    for (const p of sorted) {
      console.log(`     - Mã Nhân Viên: ${p.employeeCode || '(trống)'} | id=${p.id} | tạo lúc ${p.createdAt} bởi ${p.creator || '?'} | tiến độ: ${(p.tasks || []).filter(t => t.status === 'DONE').length}/${(p.tasks || []).length}`);
    }
    console.log(`     -> Vào "Danh Sách Quy Trình" xác định bản ghi nào đang có tiến độ/checklist THẬT (giữ lại), rồi "Huỷ Quy Trình" (các) bản ghi thừa còn lại.\n`);
  }

  console.log(`==== Tổng kết: ${duplicateGroups.length} ứng viên cần xử lý tay (Huỷ Quy Trình bản ghi thừa) ====`);
}

module.exports = { main };

if (require.main === module) {
  main().then(() => process.exit(0)).catch(err => {
    console.error('⛔ Lỗi khi chạy script chẩn đoán trùng ứng viên:', err);
    process.exit(1);
  });
}
