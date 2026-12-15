// scripts/fix-bl3900-bl3906-hr-onboarding.js — Script MỘT LẦN, chạy thủ công SAU KHI đã deploy bản vá
// v32.32 (cấp lại Mã Nhân Viên đã giải phóng + Xoá Hồ Sơ Nháp Mồ Côi), theo yêu cầu TRỰC TIẾP người
// dùng ("viết cho tôi script để xử lý cái BL3900 và 3906 nhé").
//
// BỐI CẢNH (giải thích cho đúng 2 trường hợp CỤ THỂ, không phải lỗi hệ thống):
//
//   BL3900 (Mai Thị Trúc Quỳnh) — quy trình Onboarding đã bị Huỷ ngày 08/12/2026 ("Ứng viên từ chối đi
//   làm"), hồ sơ Nháp giữ chỗ đã bị xoá từ lâu (mã THẬT SỰ đã trống) — nhưng cờ `employeeCodeReleased`
//   (xem routes/records.js::cleanupDraftProfileOnOnboardingClosed()) chỉ được THÊM VÀO CODE sau đó, lúc
//   vá lỗi trùng Mã Nhân Viên Hiếu/Phương. Quy trình BL3900 bị Huỷ BẰNG CODE CŨ (trước khi deploy bản vá
//   đó), nên không có cờ này trong dữ liệu đã lưu — dù mã đã trống thật, panel "♻️ Mã Đã Giải Phóng" lẫn
//   ô "Mã Nhân Viên" lúc Tạo Onboarding (lib/hrProcessOnboardingCreate.js, điều kiện `employeeCodeReleased
//   === true`) đều không công nhận, chặn 400 nếu gõ tay. Đây là "khoảng hụt" dữ liệu lịch sử do thời
//   điểm deploy, không phải lỗi logic — chỉ cần vá CỜ cho đúng quy trình này.
//
//   BL3906 — hồ sơ "mồ côi" (orphaned draft) phát sinh từ nhiều lần đổi Mã Nhân Viên qua lại khi xử lý
//   sự cố trùng mã Hiếu/Phương ("✏️ Sửa Quy Trình" gỡ processId khỏi hồ sơ Nháp cũ nhưng KHÔNG xoá — xem
//   routes/records.js::syncDraftProfileOnOnboardingEdited()) — hiện "(chưa rõ)" ở "Quản Lý Hồ Sơ", KHÔNG
//   xuất hiện ở "Danh Sách Quy Trình" (đúng — nó không còn gắn processId nào, không phải lỗi ẩn/thiếu dữ
//   liệu). Route `POST /api/hr-profile/by-code/:employeeCode/delete-orphan` (nút "🗑️ Xoá" ở "Quản Lý Hồ
//   Sơ") đã xử lý được việc này qua UI — script này chỉ làm ĐÚNG lại logic đó cho người dùng muốn xử lý
//   qua dòng lệnh thay vì bấm nút.
//
// AN TOÀN — script CHỈ ghi/xoá đúng 2 bản ghi named ở trên, với ĐẦY ĐỦ điều kiện an toàn y hệt route gốc:
//   - BL3900: chỉ set `employeeCodeReleased = true` nếu quy trình hrProcesses đúng employeeCode="BL3900",
//     processType="ONBOARDING", status="CANCELLED" — VÀ xác nhận lại THẬT SỰ không còn employeeProfiles
//     nào mang mã này (mã THẬT SỰ đã trống, không cấp nhầm cho người khác đang giữ).
//   - BL3906: chỉ xoá nếu employeeProfiles đúng employeeCode="BL3906" — VÀ cả 3 điều kiện của route
//     delete-orphan: status==="DRAFT", processId==null, KHÔNG có username liên kết.
//   - Không khớp đủ điều kiện ở bất kỳ mã nào -> script tự báo rõ lý do bỏ qua, KHÔNG ghi gì.
//   - Idempotent — chạy lại nhiều lần an toàn (mã đã xử lý xong ở lần chạy trước tự động không còn khớp
//     điều kiện ở lần chạy sau).
//
// KHUYẾN NGHỊ BẮT BUỘC trước khi chạy trên server thật: sao lưu CSDL trước.
//
// CHẠY NHƯ THẾ NÀO (từ thư mục server/, .env phải có sẵn ở đó — script tự nạp qua lib/appData.js và
// lib/recordStore.js):
//   1. node scripts/fix-bl3900-bl3906-hr-onboarding.js            -> chỉ LIỆT KÊ & XEM TRƯỚC (dry-run).
//   2. node scripts/fix-bl3900-bl3906-hr-onboarding.js --confirm  -> GHI THẬT.
//
// SAU KHI CHẠY XONG (--confirm): khởi động lại ứng dụng (pm2 restart) để xoá cache (employeeProfiles/
// hrProcesses đều có cache phía ứng dụng — xem getAllForCollectionCached()/lib/appData.js).

const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, withLockedRecordForCollection } = require('../lib/recordStore');

const TARGET_RELEASE_CODE = 'BL3900';
const TARGET_ORPHAN_CODE = 'BL3906';

async function main() {
  const confirm = process.argv.includes('--confirm');
  console.log(confirm
    ? '🚀 GHI THẬT — sẽ xử lý BL3900 (cấp cờ đã giải phóng) và BL3906 (xoá hồ sơ Nháp mồ côi) nếu đủ điều kiện an toàn.'
    : 'ℹ️  DRY-RUN — chỉ liệt kê, CHƯA ghi gì. Chạy lại với --confirm để ghi thật.');

  // ===== Phần 1: BL3900 — vá cờ employeeCodeReleased =====
  console.log(`\n===== 1. Mã ${TARGET_RELEASE_CODE} (giải phóng hợp lệ nhưng thiếu cờ do chạy bằng code cũ) =====`);
  const hrProcesses = await getAllForCollection('hrProcesses');
  const targetProcess = hrProcesses.find(p => p.employeeCode === TARGET_RELEASE_CODE && p.processType === 'ONBOARDING');
  if (!targetProcess) {
    console.log(`⛔ Không tìm thấy quy trình ONBOARDING nào mang Mã Nhân Viên "${TARGET_RELEASE_CODE}" — bỏ qua.`);
  } else if (targetProcess.status !== 'CANCELLED') {
    console.log(`⛔ Quy trình "${TARGET_RELEASE_CODE}" (id=${targetProcess.id}) đang ở trạng thái "${targetProcess.status}", KHÔNG phải CANCELLED — bỏ qua (không an toàn để đánh dấu giải phóng).`);
  } else if (targetProcess.employeeCodeReleased === true) {
    console.log(`✅ Quy trình "${TARGET_RELEASE_CODE}" (id=${targetProcess.id}) đã có cờ employeeCodeReleased=true từ trước — không cần làm gì thêm.`);
  } else {
    const employeeProfiles = (await getAppDataValue('employeeProfiles')) || [];
    const stillTaken = employeeProfiles.some(p => p.employeeCode === TARGET_RELEASE_CODE);
    if (stillTaken) {
      console.log(`⛔ Mã "${TARGET_RELEASE_CODE}" HIỆN ĐANG có 1 hồ sơ employeeProfiles khác giữ — KHÔNG an toàn để đánh dấu giải phóng (có thể đã được cấp lại qua đường khác). Bỏ qua, cần kiểm tra tay.`);
    } else {
      console.log(`📋 Quy trình "${TARGET_RELEASE_CODE}" (id=${targetProcess.id}, "${targetProcess.fullName || ''}", CANCELLED) — mã THẬT SỰ còn trống, sẽ gắn cờ employeeCodeReleased=true.`);
      if (confirm) {
        await withLockedRecordForCollection('hrProcesses', targetProcess.id, (item) => Object.assign({}, item, { employeeCodeReleased: true }));
        console.log(`✅ Đã gắn cờ employeeCodeReleased=true cho quy trình "${TARGET_RELEASE_CODE}" (id=${targetProcess.id}).`);
      }
    }
  }

  // ===== Phần 2: BL3906 — xoá hồ sơ Nháp mồ côi =====
  console.log(`\n===== 2. Mã ${TARGET_ORPHAN_CODE} (hồ sơ Nháp mồ côi) =====`);
  await withLockedAppDataValue('employeeProfiles', (list) => {
    const arr = Array.isArray(list) ? list : [];
    const idx = arr.findIndex(p => p.employeeCode === TARGET_ORPHAN_CODE);
    if (idx === -1) {
      console.log(`⛔ Không tìm thấy hồ sơ employeeProfiles nào mang Mã Nhân Viên "${TARGET_ORPHAN_CODE}" — bỏ qua.`);
      return arr;
    }
    const profile = arr[idx];
    if (profile.status !== 'DRAFT') {
      console.log(`⛔ Hồ sơ "${TARGET_ORPHAN_CODE}" đang ở trạng thái "${profile.status}" (không phải DRAFT) — bỏ qua (không an toàn để xoá).`);
      return arr;
    }
    if (profile.processId != null) {
      console.log(`⛔ Hồ sơ "${TARGET_ORPHAN_CODE}" vẫn đang gắn processId=${profile.processId} — KHÔNG mồ côi, bỏ qua (không an toàn để xoá).`);
      return arr;
    }
    if (profile.username) {
      console.log(`⛔ Hồ sơ "${TARGET_ORPHAN_CODE}" đã liên kết tài khoản VPDT (${profile.username}) — bỏ qua (không an toàn để xoá).`);
      return arr;
    }
    console.log(`📋 Hồ sơ "${TARGET_ORPHAN_CODE}" (DRAFT, chưa gắn quy trình/tài khoản nào) — đủ điều kiện xoá.`);
    if (!confirm) return arr;
    console.log(`✅ Đã xoá hồ sơ Nháp mồ côi "${TARGET_ORPHAN_CODE}".`);
    return [...arr.slice(0, idx), ...arr.slice(idx + 1)];
  });

  if (!confirm) {
    console.log('\nℹ️  Đây là DRY-RUN — chưa ghi gì. Chạy lại với --confirm để ghi thật.');
  } else {
    console.log('\n✅ Hoàn tất. Nhớ khởi động lại ứng dụng (pm2 restart) để xoá cache.');
  }
}

module.exports = { main };

if (require.main === module) {
  main().then(() => process.exit(0)).catch(err => {
    console.error('⛔ Lỗi khi chạy script xử lý BL3900/BL3906:', err);
    process.exit(1);
  });
}
