// server/tests/test-perm-matrix-module-access.js
//
// Khoá moduleAccess chưa đặt = ĐƯỢC vào module. Ma Trận (Excel + Sửa Nhanh) phải hiện Y và không được khoá
// module khi admin sửa một quyền khác.
//
// Chạy: node server/tests/test-perm-matrix-module-access.js
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8979;

(async () => {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, createMockState({}));
  const run = createRunner();
  try {
    await page.evaluate(async () => { await loadModuleGroup('admin-permgroups'); });
    const K = 'moduleAccess.uniform';
    // Dòng Excel xuất ra từ chính hệ thống (chưa sửa gì), rồi đổi thêm các ô trong `edit`.
    const roundTrip = (kind, target, edit) => page.evaluate(({ kind, target, edit, K }) => {
      const cols = ['moduleAccess.uniform', 'uniformStoreManage'];
      const row = {};
      buildPermMatrixSheets(cols, [], [target], () => ({}), e => e.perms).forEach(s =>
        s.columns.forEach(c => { row[c.header] = s.rows[0][c.key]; }));
      const exported = row[permMatrixColumnHeader(K)];
      Object.keys(edit).forEach(k => { row[permMatrixColumnHeader(k)] = edit[k]; });
      const d = buildPermMatrixRowChanges(kind, target, row);
      return { exported, changes: d.changes.length, ma: d.newPerms.moduleAccess, perm: d.newPerms.uniformStoreManage, access: hasModuleAccess({ perms: d.newPerms }, 'uniform') };
    }, { kind, target, edit, K });

    const unset = { username: 'nv', groupIds: [], perms: { moduleAccess: { car: true } } };
    await run.run('Chưa đặt -> Excel ghi Y; cấp thêm quyền khác KHÔNG khoá module, không ghi khoá thừa', async () => {
      const r = await roundTrip('users', unset, { uniformStoreManage: 'Y' });
      assertEqual(r.exported, 'Y', 'Chưa đặt là được vào');
      assertEqual(r.perm, true, 'Quyền vừa cấp phải lưu');
      assert(r.access, 'Module không được bị khoá');
      assertEqual(JSON.stringify(r.ma), '{"car":true}', 'Không ghi khoá thừa');
      assertEqual(r.changes, 1, 'Chỉ 1 thay đổi');
    });
    await run.run('Đang tắt -> Excel ghi N, giữ nguyên; đổi thành Y thì mở lại', async () => {
      const off = { username: 'nv', groupIds: [], perms: { moduleAccess: { uniform: false } } };
      const keep = await roundTrip('users', off, {});
      assertEqual(keep.exported, 'N', 'Đang tắt'); assertEqual(keep.changes, 0, 'Không đổi gì'); assert(!keep.access, 'Vẫn tắt');
      assert((await roundTrip('users', off, { [K]: 'Y' })).access, 'Mở lại được');
    });
    await run.run('Chủ động đổi Y -> N: khoá thật VÀ hiện trong danh sách thay đổi', async () => {
      const r = await roundTrip('users', unset, { [K]: 'N' });
      assert(!r.access, 'Phải khoá'); assertEqual(r.changes, 1, 'Phải hiện để admin thấy trước khi xác nhận');
    });
    await run.run('Nhóm Phân Quyền: sửa quyền khác không khoá module của cả nhóm', async () => {
      assert((await roundTrip('groups', { id: 1, name: 'G', perms: {} }, { uniformStoreManage: 'Y' })).access, 'Không được khoá');
    });
    await run.run('Người thuộc nhóm: cấp quyền riêng không tạo override khoá module', async () => {
      const r = await page.evaluate(() => {
        DB.permGroups = [{ id: 7, name: 'NS', perms: { moduleAccess: { car: true } } }];
        const t = { username: 'hr', groupIds: [7], perms: { moduleAccess: { car: true } }, permOverrides: {} };
        const d = buildPermMatrixRowChanges('users', t, { [permMatrixColumnHeader('moduleAccess.uniform')]: 'Y', [permMatrixColumnHeader('uniformStoreManage')]: 'Y' });
        return d.newPermOverrides;
      });
      assertEqual(JSON.stringify(r), '{"uniformStoreManage":true}', 'Chỉ có đúng quyền vừa cấp');
    });
    await run.run('Sửa Nhanh Trên Web: ô module chưa đặt hiện đang tích', async () => {
      assert(await page.evaluate(() => pmQuickEditCellChecked({}, 'moduleAccess.uniform', {})), 'Phải tích');
      assert(!(await page.evaluate(() => pmQuickEditCellChecked({}, 'uniformManage', {}))), 'Quyền thường chưa đặt vẫn là không tích');
    });
  } finally { await browser.close(); server.close(); }
  run.summary();
})().catch(e => { console.error(e); process.exit(1); });
