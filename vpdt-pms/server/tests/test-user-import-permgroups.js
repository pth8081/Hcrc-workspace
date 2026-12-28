// server/tests/test-user-import-permgroups.js
//
// Regression test cho Fix TB-4 (rà soát chuyên sâu 4-agent song song, 9/2026): trước đây bulk import
// Excel người dùng KHÔNG có cách nào gán "Nhóm Phân Quyền" — mọi user tạo qua import luôn rơi về
// defaultNewUserPerms() (an toàn nhưng khác hẳn tạo tay, admin phải tự sửa lại từng người sau khi
// import). Đã vá: thêm cột "permgroups" (TÊN nhóm, phân tách ";") vào USER_IMPORT_COLUMNS
// (lib/adminExport.js) + validateImportedUserRow()/confirmUsersImport() (module-admin-userstaging.js)
// tự dò tên -> id khớp DB.permGroups, tính perms = mergeGroupsBasePerms() giống hệt tạo tay
// (readUserFormState(), module-admin-submissiongroups.js).
//
// Test này lái THẲNG các hàm client thật (validateImportedUserRow/confirmUsersImport) qua Playwright,
// KHÔNG cần server thật (chỉ stub window.fetch trả về 200 cho syncStorage(), vì mục tiêu là xác nhận
// đúng LOGIC PHÍA CLIENT — server-side validation của mảng users đã có test riêng
// test-user-import-login-e2e.js).
//
// Chạy: node server/tests/test-user-import-permgroups.js
'use strict';
const { startStaticServer, launchPage, createRunner, assert, assertEqual } = require('./testHarness');

async function main() {
  const server = await startStaticServer();
  const port = server.address().port;
  const { browser, page } = await launchPage(port, {});
  const run = createRunner();

  try {
    await page.evaluate(() => {
      DB.permGroups = [
        { id: 1, name: 'Kế Toán', perms: { paymentManage: true, admin: false } },
        { id: 2, name: 'Quản Lý Kho', perms: { officeBuy: true } }
      ];
      DB.users = [{ id: 1, username: 'admin', name: 'Admin', perms: { admin: true } }];
      DB.depts = ['Phòng Kế Toán'];
      DB.positionTypes = [{ key: 'HO', label: 'Hành Chính' }, { key: 'STORE', label: 'Siêu Thị' }];
      DB.stores = [];
      DB.jobTitles = [];
      DB.storeJobTitles = [];
      DB.deptGroups = [];
      window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) });
    });

    // isExisting=true ở các lời gọi dưới đây (10/2026, sau khi gộp kiểm tra mật khẩu vào CHUNG
    // validateImportedUserRow() — xem onUsersImportRowFieldEdit()): các kịch bản này chỉ quan tâm logic
    // dept/permGroups, không liên quan mật khẩu — tắt nhánh kiểm tra pass (vốn chỉ áp dụng dòng tạo MỚI
    // thật) để không báo lỗi oan "thiếu mật khẩu" (object truyền vào không có field `pass`).
    await run.run('validateImportedUserRow(): tên nhóm hợp lệ (1 nhóm) -> groupIds đúng, không lỗi', async () => {
      const result = await page.evaluate(() => validateImportedUserRow({
        posType: 'HO', dept: 'Phòng Kế Toán', jobTitle: '', khoiBan: '', startDate: '', permGroups: 'Kế Toán'
      }, true));
      assertEqual(result.errors.length, 0, JSON.stringify(result.errors));
      assertEqual(JSON.stringify(result.normalized.groupIds), JSON.stringify([1]));
    });

    await run.run('validateImportedUserRow(): nhiều nhóm phân tách ";" -> groupIds đủ cả 2', async () => {
      const result = await page.evaluate(() => validateImportedUserRow({
        posType: 'HO', dept: 'Phòng Kế Toán', jobTitle: '', khoiBan: '', startDate: '', permGroups: 'Kế Toán;Quản Lý Kho'
      }, true));
      assertEqual(result.errors.length, 0, JSON.stringify(result.errors));
      assertEqual(JSON.stringify(result.normalized.groupIds.sort()), JSON.stringify([1, 2]));
    });

    await run.run('validateImportedUserRow(): để trống permgroups -> groupIds rỗng, hợp lệ (không lỗi)', async () => {
      const result = await page.evaluate(() => validateImportedUserRow({
        posType: 'HO', dept: 'Phòng Kế Toán', jobTitle: '', khoiBan: '', startDate: '', permGroups: ''
      }, true));
      assertEqual(result.errors.length, 0, JSON.stringify(result.errors));
      assertEqual(JSON.stringify(result.normalized.groupIds), JSON.stringify([]));
    });

    await run.run('validateImportedUserRow(): tên nhóm KHÔNG khớp danh mục -> báo lỗi rõ ràng, chặn dòng', async () => {
      const result = await page.evaluate(() => validateImportedUserRow({
        posType: 'HO', dept: 'Phòng Kế Toán', jobTitle: '', khoiBan: '', startDate: '', permGroups: 'Nhóm Không Tồn Tại'
      }, true));
      assert(result.errors.some(e => e.includes('Nhóm Không Tồn Tại')), JSON.stringify(result.errors));
    });

    // Rà soát 9/2026 (theo yêu cầu người dùng "đảm bảo import file tạo user không bị lỗi"): file Excel
    // gõ/dán từ nguồn khác có thể lưu tiếng Việt ở dạng tổ hợp Unicode NFD (dấu là ký tự riêng) trong khi
    // DB.permGroups/DB.depts luôn ở dạng NFC — trước đây so sánh strict lowercase sẽ coi 2 chuỗi NHÌN
    // GIỐNG HỆT là KHÁC NHAU, chặn nhầm dòng hợp lệ. Test dựng chuỗi NFD ngay lúc chạy (.normalize('NFD'))
    // thay vì hard-code byte tổ hợp, để rõ ràng đây là cùng 1 nội dung chỉ khác cách mã hoá.
    await run.run('validateImportedUserRow(): tên Phòng Ban/Nhóm Phân Quyền ở dạng Unicode NFD vẫn khớp đúng danh mục NFC', async () => {
      const result = await page.evaluate(() => validateImportedUserRow({
        posType: 'HO',
        dept: 'Phòng Kế Toán'.normalize('NFD'),
        jobTitle: '', khoiBan: '', startDate: '',
        permGroups: 'Kế Toán'.normalize('NFD') + ';' + 'Quản Lý Kho'.normalize('NFD')
      }, true));
      assertEqual(result.errors.length, 0, JSON.stringify(result.errors));
      assertEqual(result.normalized.dept, 'Phòng Kế Toán', 'dept phải trả về đúng chuỗi NFC gốc trong danh mục');
      assertEqual(JSON.stringify(result.normalized.groupIds.sort()), JSON.stringify([1, 2]));
    });

    await run.run('confirmUsersImport(): user MỚI có gán nhóm -> perms = mergeGroupsBasePerms() của nhóm đó, groupIds lưu đúng', async () => {
      const pushedUser = await page.evaluate(async () => {
        usersImportPreviewItems = [{
          _idx: 0, username: 'ketoan1', pass: 'MatKhau@2024', name: 'Kế Toán Một', email: '', phone: '',
          errors: [], duplicateInFile: false, duplicateExisting: false, action: 'add',
          normalized: { posType: 'HO', dept: 'Phòng Kế Toán', jobTitle: '', startDate: '', khoiBan: '', groupIds: [1] }
        }];
        await confirmUsersImport();
        return DB.users.find(u => u.username === 'ketoan1');
      });
      assert(!!pushedUser, 'Không tìm thấy user vừa import');
      assertEqual(JSON.stringify(pushedUser.groupIds), JSON.stringify([1]));
      assertEqual(pushedUser.perms.paymentManage, true, JSON.stringify(pushedUser.perms));
    });

    await run.run('confirmUsersImport(): user MỚI KHÔNG gán nhóm -> không quyền gì và chưa vào được module nào (v33.27), có câu báo', async () => {
      const pushedUser = await page.evaluate(async () => {
        usersImportPreviewItems = [{
          _idx: 0, username: 'nhanvien1', pass: 'MatKhau@2024', name: 'Nhân Viên Một', email: '', phone: '',
          errors: [], duplicateInFile: false, duplicateExisting: false, action: 'add',
          normalized: { posType: 'HO', dept: 'Phòng Kế Toán', jobTitle: '', startDate: '', khoiBan: '', groupIds: [] }
        }];
        window.alert = (m) => { window.__msg = m; }; await confirmUsersImport();
        const n = DB.users.find(u => u.username === 'nhanvien1'); return n && { ...n, __open: BUSINESS_MODULES.filter(m => hasModuleAccess(n, m.key)).length, __msg: window.__msg };
      });
      assert(!!pushedUser, 'Không tìm thấy user vừa import');
      assertEqual(JSON.stringify(pushedUser.groupIds), JSON.stringify([]));
      // defaultNewUserPerms() không có paymentManage:true (khác nhóm "Kế Toán" ở test trên) — xác nhận
      // KHÔNG bị lây quyền từ nhóm nào dù DB.permGroups đã seed sẵn cả 2 nhóm.
      assertEqual(pushedUser.perms.paymentManage, false, JSON.stringify(pushedUser.perms));
      assertEqual(pushedUser.perms.admin, false, JSON.stringify(pushedUser.perms));
      assertEqual(pushedUser.__open, 0, 'chưa vào được module nào'); assertEqual(pushedUser.moduleAccessOptIn, true); assert(!pushedUser.permOverrides.moduleAccess, 'không ghi khoá riêng, để vào nhóm sau vẫn nhận module'); assert(/1 tài khoản mới chưa có nhóm/.test(pushedUser.__msg), pushedUser.__msg);
    });

    await run.run('confirmUsersImport(): không gán nhóm nhưng chức danh khớp nhóm -> không ghi quyền riêng, không báo thiếu nhóm (v33.27)', async () => {
      const r = await page.evaluate(async () => {
        const g = DB.permGroups[0], was = g.jobTitles; g.jobTitles = ['Trưởng Kho Thử'];
        usersImportPreviewItems = [{ _idx: 0, username: 'nhanvien2', pass: 'MatKhau@2024', name: 'Hai', email: '', phone: '', errors: [], duplicateInFile: false, duplicateExisting: false, action: 'add', normalized: { posType: 'HO', dept: 'Phòng Kế Toán', jobTitle: 'Trưởng Kho Thử', startDate: '', khoiBan: '', groupIds: [] } }];
        window.alert = (m) => { window.__msg = m; }; await confirmUsersImport(); g.jobTitles = was; const n = DB.users.find(u => u.username === 'nhanvien2'); return { own: n.permOverrides ?? null, msg: window.__msg };
      });
      assertEqual(r.own, null); assert(!/chưa có nhóm/.test(r.msg), r.msg);
    });

    run.summary();
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((e) => { console.error('FATAL:', e && e.stack || e); process.exitCode = 1; });
