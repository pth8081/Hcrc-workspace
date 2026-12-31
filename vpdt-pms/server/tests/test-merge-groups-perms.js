// server/tests/test-merge-groups-perms.js
//
// PQ-02 (đợt test chuyên sâu 9/2026, mục Phân Quyền): mergeGroupsBasePermsServer() (routes/data.js) hợp
// nhất quyền của nhiều nhóm mà 1 user thuộc về — nguyên tắc là OVERLAY/UNION (cộng dồn), không phải
// last-write-wins. Test bằng script riêng đã xác nhận thuật toán {all,depts}/boolean/approverAuthLevel
// (ranked enum) đều union ĐÚNG — nhưng phát hiện nhánh mảng TRẦN (key kết thúc bằng "Depts" nhưng giá
// trị là string[] thẳng, khác hẳn object {all,depts} chuẩn — ví dụ còn lại: uploadDepts) bị rơi vào
// nhánh else -> lấy giá trị NHÓM CUỐI CÙNG, làm mất phòng ban của các nhóm khác. 2 test dưới dùng
// viewApprovedDepts/viewDraftDepts CHỈ làm TÊN KHÓA ví dụ cho đúng khuôn mảng trần đó — 2 quyền này đã
// bị bỏ hẳn khỏi Ma Trận Phân Quyền thật từ v24.75 (làm gọn phân quyền Tài Liệu), KHÔNG còn ý nghĩa
// nghiệp vụ nào, nhưng mergeGroupsBasePermsServer() xét theo HÌNH DẠNG giá trị (mảng trần hay object),
// không theo whitelist tên khoá cụ thể — nên vẫn là ví dụ hợp lệ để kiểm đúng nhánh "mảng trần" chung,
// không cần đổi tên khoá. Test này gọi THẲNG hàm thật (export qua module.exports.mergeGroupsBasePermsServer,
// xem routes/data.js) để không chép lại logic.
//
// Chạy: node server/tests/test-merge-groups-perms.js
'use strict';
const path = require('path');
const { createRunner, assertEqual } = require('./testHarness');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = {
    id: full, filename: full, path: path.dirname(full),
    loaded: true, exports: exportsObj, children: [], paths: []
  };
  return exportsObj;
}
stubModule('lib/appData', { getAllAppDataWithVersionsCached: async () => ({ data: {}, versions: {} }) });
stubModule('lib/taskStore', { getAllTasksCached: async () => [] });
stubModule('lib/operationWorkItemStore', { getAllWorkItemsCached: async () => [] });
stubModule('lib/recordStore', {
  MIGRATED_COLLECTIONS: new Set(),
  getAllForCollectionCached: async () => [], getForCollectionByDeptCached: async () => [],
  getForCollectionByUsernameCached: async () => [], getForCollectionByColumnCached: async () => []
});
stubModule('lib/auth', {
  requireAuth: (req, res, next) => next(), blockIfMustChangePassword: (req, res, next) => next(),
  hashPassword: async (p) => p, isBcryptHash: () => false, validatePin: () => null
});

const { mergeGroupsBasePermsServer } = require('../routes/data');

function assertArraySetEqual(actual, expected, msg) {
  const a = JSON.stringify([...(actual || [])].sort());
  const e = JSON.stringify([...expected].sort());
  assertEqual(a, e, `${msg} (thực tế: ${a}, mong đợi: ${e})`);
}

async function main() {
  const run = createRunner();

  await run.run('PQ-02: uploadDepts (mảng trần) của 3 nhóm KHÔNG chồng nhau -> hợp nhất UNION cả 3, không last-write-wins', async () => {
    const groups = [
      { uploadAll: false, uploadDepts: ['PhongA'] },
      { uploadAll: false, uploadDepts: ['PhongB'] },
      { uploadAll: false, uploadDepts: ['PhongC'] }
    ];
    const merged = mergeGroupsBasePermsServer(groups);
    assertArraySetEqual(merged.uploadDepts, ['PhongA', 'PhongB', 'PhongC'], 'phải union đủ 3 phòng ban, không chỉ giữ nhóm cuối (PhongC)');
  });

  await run.run('PQ-02: viewApprovedDepts/viewDraftDepts (cùng khuôn) cũng union đúng, không phụ thuộc thứ tự nhóm', async () => {
    const forward = mergeGroupsBasePermsServer([
      { viewApprovedDepts: ['KeToan'] }, { viewApprovedDepts: ['Kho'] }, { viewApprovedDepts: ['VanHanh'] }
    ]);
    const shuffled = mergeGroupsBasePermsServer([
      { viewApprovedDepts: ['VanHanh'] }, { viewApprovedDepts: ['KeToan'] }, { viewApprovedDepts: ['Kho'] }
    ]);
    assertArraySetEqual(forward.viewApprovedDepts, ['KeToan', 'Kho', 'VanHanh'], 'phải union đủ 3 phòng ban');
    assertArraySetEqual(shuffled.viewApprovedDepts, ['KeToan', 'Kho', 'VanHanh'], 'kết quả không phụ thuộc thứ tự nhóm trong mảng');
  });

  await run.run('PQ-02: uploadDepts trùng lặp giữa các nhóm -> khử trùng lặp (không nhân đôi phần tử)', async () => {
    const merged = mergeGroupsBasePermsServer([{ uploadDepts: ['PhongA', 'PhongB'] }, { uploadDepts: ['PhongB'] }]);
    assertArraySetEqual(merged.uploadDepts, ['PhongA', 'PhongB'], 'PhongB chỉ xuất hiện 1 lần');
  });

  await run.run('PQ-02: uploadAll (boolean đi kèm) vẫn OR đúng như trước (không bị ảnh hưởng bởi bản sửa)', async () => {
    const merged = mergeGroupsBasePermsServer([{ uploadAll: false, uploadDepts: [] }, { uploadAll: true, uploadDepts: [] }, { uploadAll: false, uploadDepts: [] }]);
    assertEqual(merged.uploadAll, true, 'chỉ cần 1 nhóm cho uploadAll=true là đủ (OR)');
  });

  await run.run('PQ-02 (đối chiếu, không phải bug): scope {all,depts} chuẩn vẫn union đúng như cũ (không regressed bởi bản sửa nhánh mảng trần)', async () => {
    const merged = mergeGroupsBasePermsServer([
      { docViewScope: { all: false, depts: ['A'] } },
      { docViewScope: { all: false, depts: ['B'] } },
      { docViewScope: { all: true, depts: [] } }
    ]);
    assertEqual(merged.docViewScope.all, true, 'all=true từ bất kỳ nhóm nào cũng thắng');
    assertArraySetEqual(merged.docViewScope.depts, ['A', 'B'], 'depts vẫn union đúng như cũ');
  });

  // LỖI ĐÃ VÁ (mức Thấp, đợt rà soát v24.74→v24.81): submissionView/contractView đã bỏ hẳn khỏi cây quyền
  // (Việc D) nhưng 1 permGroup chưa từng được Lưu lại sau đợt đó có thể vẫn còn field này trong `perms`
  // lưu DB — hàm gộp PHẢI loại bỏ field này ngay, không để "hồi sinh" vào perms hiệu lực của user dù chỉ
  // 1 trong N nhóm user thuộc còn sót field cũ.
  await run.run('LỖI ĐÃ VÁ: submissionView/contractView (field đã bỏ) KHÔNG "hồi sinh" qua merge dù 1 nhóm còn sót', () => {
    // contractCreate dùng làm ví dụ "field hợp lệ khác" (vẫn giữ dạng {all,depts}) — submissionCreate
    // đã đổi thành quyền phẳng boolean (10/2026, "6-module"), không còn hợp lệ cho mục đích minh hoạ này.
    const merged = mergeGroupsBasePermsServer([
      { contractCreate: { all: false, depts: [] } },
      { submissionView: { all: true, depts: [] }, contractView: { all: true, depts: [] } }
    ]);
    assertEqual('submissionView' in merged, false, 'submissionView phải bị loại khỏi kết quả gộp');
    assertEqual('contractView' in merged, false, 'contractView phải bị loại khỏi kết quả gộp');
    assertEqual(merged.contractCreate.all, false, 'field hợp lệ khác vẫn gộp đúng như thường (không ảnh hưởng)');
  });

  // "Việc D mở rộng" (10/2026): carView/officeView cùng khuôn cleanup như submissionView/contractView ở
  // trên — mirror đúng scenario, dùng carDownload/officeDownload (vẫn giữ dạng {all,depts}) làm "field
  // hợp lệ khác".
  await run.run('"Việc D mở rộng": carView/officeView (field đã bỏ) KHÔNG "hồi sinh" qua merge dù 1 nhóm còn sót', () => {
    const merged = mergeGroupsBasePermsServer([
      { carDownload: { all: false, depts: [] } },
      { carView: { all: true, depts: [] }, officeView: { all: true, depts: [] } }
    ]);
    assertEqual('carView' in merged, false, 'carView phải bị loại khỏi kết quả gộp');
    assertEqual('officeView' in merged, false, 'officeView phải bị loại khỏi kết quả gộp');
    assertEqual(merged.carDownload.all, false, 'field hợp lệ khác vẫn gộp đúng như thường (không ảnh hưởng)');
  });

  run.summary();
}

main().then(() => process.exit(process.exitCode || 0)).catch(err => { console.error(err); process.exit(1); });
