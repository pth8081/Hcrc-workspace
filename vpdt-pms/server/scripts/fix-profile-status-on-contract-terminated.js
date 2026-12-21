// scripts/fix-profile-status-on-contract-terminated.js — Script MỘT LẦN, chạy thủ công SAU KHI đã deploy
// bản vá "cascade hồ sơ khi chấm dứt hợp đồng tay" (routes/records.js POST /laborContracts/:id/status,
// lib/employeeProfile.js::terminateProfileOnContractEnd()).
//
// Vá đúng 1 lỗ hổng dữ liệu đã tồn tại TRƯỚC bản vá trên (báo cáo người dùng 12/2026, kèm ảnh chụp thật —
// BL252: hợp đồng HDLD-BL252-1 đã "⛔ Đã chấm dứt" nhưng Hồ Sơ Nhân Sự vẫn "✅ Đang làm việc", khiến
// "🔍 Kiểm Tra Nhân Sự Cũ"/Tái Tuyển tra đúng CCCD+Ngày sinh KHÔNG tìm thấy gì, vì
// searchInactiveProfilesForRehire() chỉ lọc profile.status==='INACTIVE'): route /laborContracts/:id/status
// trước đây CHỈ đổi laborContracts.status khi HR chuyển tay sang TERMINATED/EXPIRED, không hề cascade
// sang employeeProfiles — mọi lần chuyển tay như vậy TRƯỚC bản vá đều để lại đúng kiểu hồ sơ "kẹt" này.
// Bản vá code chỉ sửa được các lượt chuyển TRẠNG THÁI MỚI từ nay — script này quét lại TOÀN BỘ dữ liệu cũ
// để vá nốt các hồ sơ đã kẹt sẵn từ trước khi deploy.
//
// LỖI THẬT đã vá (phát hiện qua review độc lập, trước khi script này từng chạy trên dữ liệu thật):
// `employeeProfiles` KHÔNG nằm trong DEDICATED_TABLES (lib/recordStore.js) — nó là 1 key JSON trong
// dbo.AppData, đọc/ghi qua getAppDataValue()/withLockedAppDataValue() (lib/appData.js), KHÔNG PHẢI 1
// bảng riêng có cột Id/Payload như laborContracts. Bản đầu của script này gọi thẳng
// dedicatedTableName('employeeProfiles') → crash NGAY (kể cả dry-run), không vá được gì cho BL252. Giờ
// dùng ĐÚNG getAllForCollection()/getAppDataValue()/withLockedAppDataValue() — mirror khuôn
// scripts/fix-bl3900-bl3906-hr-onboarding.js (cùng đụng employeeProfiles, đã chứng minh đúng).
//
// ĐIỀU KIỆN 1 hồ sơ bị coi là "cần sửa" (CẢ 3 phải đúng, an toàn — không đụng oan hồ sơ nào đang thật
// sự còn làm việc):
//   1. profile.status hiện đang 'ACTIVE' hoặc 'ON_LEAVE' (còn "sống" theo hồ sơ).
//   2. employeeCode đó CÓ ít nhất 1 hợp đồng TERMINATED/EXPIRED.
//   3. employeeCode đó KHÔNG CÒN hợp đồng nào đang ACTIVE (tránh đụng oan người có hợp đồng CŨ đã chấm
//      dứt/hết hạn nhưng đã có hợp đồng MỚI đang hiệu lực — vẫn đang làm việc thật, không phải "mồ côi").
//
// AN TOÀN — chỉ đổi field status/workStatusAutoSetLeave + thêm 1 dòng profileEditHistory của ĐÚNG hồ sơ
// employeeProfiles cần sửa (tái dùng NGUYÊN hàm lib/employeeProfile.js::terminateProfileOnContractEnd(),
// không viết lại logic riêng ở đây) — KHÔNG đụng tới bất kỳ field nào khác, KHÔNG đụng laborContracts
// (đã đúng từ trước, chỉ hồ sơ bị thiếu cascade). Idempotent — chạy lại nhiều lần an toàn: hồ sơ đã
// INACTIVE từ lần chạy trước sẽ không còn khớp điều kiện 1 ở lần chạy sau. Đọc THUẦN (getAppDataValue(),
// không khoá) trước để quyết định + in log — CHỈ gọi withLockedAppDataValue() (ghi THẬT, invalidate cache
// liên tiến trình) khi confirm=true VÀ thật sự có ít nhất 1 hồ sơ cần sửa, để câu "DRY-RUN" đúng cả ở
// mức DB-row, cùng tinh thần chú thích ở fix-bl3900-bl3906-hr-onboarding.js.
//
// KHUYẾN NGHỊ BẮT BUỘC trước khi chạy trên server thật: sao lưu CSDL trước.
// SAU KHI CHẠY XONG (--confirm): khởi động lại ứng dụng (pm2 restart) để xoá cache AppData trong bộ nhớ.
//
// CHẠY NHƯ THẾ NÀO (từ thư mục server/, .env phải có sẵn ở đó — script tự nạp qua lib/appData.js và
// lib/recordStore.js):
//   1. node scripts/fix-profile-status-on-contract-terminated.js            -> chỉ LIỆT KÊ & XEM TRƯỚC.
//   2. node scripts/fix-profile-status-on-contract-terminated.js --confirm  -> GHI THẬT.

const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const { findActiveContractByEmployeeCode } = require('../lib/laborContract');
const { terminateProfileOnContractEnd } = require('../lib/employeeProfile');

async function main() {
  const confirm = process.argv.includes('--confirm');

  console.log(confirm
    ? '🚀 GHI THẬT — sẽ chuyển sang "Đã nghỉ" mọi Hồ Sơ Nhân Sự đang kẹt "Đang làm việc"/"Nghỉ dài hạn" dù hợp đồng đã Đã chấm dứt/Hết hạn và không còn hợp đồng nào khác đang hiệu lực.'
    : 'ℹ️  DRY-RUN — chỉ liệt kê, CHƯA ghi gì. Chạy lại với --confirm để ghi thật.');

  const contracts = await getAllForCollection('laborContracts');
  const profiles = (await getAppDataValue('employeeProfiles')) || [];

  const terminatedCodes = new Set(
    contracts.filter(c => c.status === 'TERMINATED' || c.status === 'EXPIRED').map(c => c.employeeCode).filter(Boolean)
  );

  // Xác định TRƯỚC danh sách employeeCode cần sửa (đọc thuần, không khoá) — chỉ dùng để quyết định +
  // in log; phần GHI THẬT ở dưới đối chiếu lại ngay trong khoá, phòng dữ liệu đổi giữa 2 bước.
  const toFixCodes = [];
  let totalSkippedStillActive = 0;
  for (const profile of profiles) {
    if (!['ACTIVE', 'ON_LEAVE'].includes(profile.status)) continue;
    if (!terminatedCodes.has(profile.employeeCode)) continue;
    const stillActiveContract = findActiveContractByEmployeeCode(contracts, profile.employeeCode);
    if (stillActiveContract) {
      totalSkippedStillActive++;
      console.log(`\nℹ️  Bỏ qua [${profile.employeeCode}] "${profile.fullName || ''}" — có hợp đồng [${stillActiveContract.code || stillActiveContract.id}] đang hiệu lực (ACTIVE), vẫn đang làm việc thật, không phải hồ sơ kẹt.`);
      continue;
    }
    console.log(`\n📋 [${profile.employeeCode}] "${profile.fullName || ''}" — status ${profile.status} -> INACTIVE`);
    toFixCodes.push(profile.employeeCode);
  }

  if (!toFixCodes.length) {
    console.log('\n✅ Không có hồ sơ nào cần sửa.');
    return;
  }
  if (!confirm) {
    console.log(`\nℹ️  Đây là DRY-RUN — ${toFixCodes.length} hồ sơ sẽ được chuyển sang "Đã nghỉ" nếu chạy lại với --confirm (đã bỏ qua ${totalSkippedStillActive} hồ sơ có hợp đồng khác đang hiệu lực). Chưa ghi gì cả.`);
    return;
  }

  let totalFixed = 0;
  await withLockedAppDataValue('employeeProfiles', (list) => {
    const arr = Array.isArray(list) ? list : [];
    for (const employeeCode of toFixCodes) {
      const updated = terminateProfileOnContractEnd(
        arr, employeeCode,
        'Vá dữ liệu cũ (script fix-profile-status-on-contract-terminated.js) — hợp đồng đã Đã chấm dứt/Hết hạn từ trước nhưng hồ sơ chưa từng được cascade sang "Đã nghỉ".',
        'system', 'Script vá dữ liệu'
      );
      if (updated) totalFixed++; // null = đối chiếu lại ngay trong khoá thấy không còn khớp (VD đã bị sửa qua đường khác giữa lúc đọc và lúc ghi) — bỏ qua, không phải lỗi
    }
    return arr;
  });

  console.log(`\n✅ Đã ghi xong — ${totalFixed} hồ sơ đã chuyển sang "Đã nghỉ" (bỏ qua ${totalSkippedStillActive} hồ sơ vẫn có hợp đồng khác đang hiệu lực). Nhớ khởi động lại ứng dụng (pm2 restart) để xoá cache.`);
}

module.exports = { main };

if (require.main === module) {
  main().catch(err => {
    console.error('⛔ Lỗi khi chạy script vá trạng thái Hồ Sơ Nhân Sự theo hợp đồng đã chấm dứt:', err);
    process.exit(1);
  });
}
