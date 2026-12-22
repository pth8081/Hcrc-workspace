// server/tests/test-perm-matrix-module-access.js
//
// Khoá moduleAccess chưa đặt = ĐƯỢC vào module. Ma Trận (Excel + Sửa Nhanh) phải hiện Y và không được khoá
// module khi admin sửa một quyền khác.
//
// Chạy: node server/tests/test-perm-matrix-module-access.js
'use strict';
const { recomputeEffectivePerms } = require('../lib/permGroupMerge');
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

    // Kết quả client đi qua ĐÚNG hàm server tính lại quyền khi lưu.
    const GROUPS = [
      { id: 1, name: 'GX', perms: { uniformManage: true } }, { id: 2, name: 'GKHAC', perms: { carDispatch: true } },
      { id: 4, name: 'CHUCDANH', jobTitles: ['GĐ'], perms: { carDispatch: true } }
    ];
    const save = async (target, cells) => {
      const d = await page.evaluate(({ target, cells, GROUPS }) => {
        DB.permGroups = GROUPS;
        const row = {};
        Object.keys(cells).forEach(k => { row[k === 'NhomPhanQuyen' ? k : permMatrixColumnHeader(k)] = cells[k]; });
        return buildPermMatrixRowChanges('users', { username: 'u', ...target }, row);
      }, { target, cells, GROUPS });
      return recomputeEffectivePerms({ ...target, perms: d.newPerms, permOverrides: d.newPermOverrides, groupIds: d.newGroupIds }, GROUPS).perms;
    };
    const byTitle = { jobTitle: 'GĐ', jobTitleGroupIds: [4], groupIds: [] };
    await run.run('Nhóm theo chức danh: cấp quyền riêng không bị server bỏ mất, giữ cả quyền riêng cũ', async () => {
      const a = await save({ ...byTitle, perms: { carDispatch: true } }, { uniformManage: 'Y' });
      assert(a.uniformManage && a.carDispatch, 'Phải có quyền mới + quyền nhóm');
      const b = await save({ ...byTitle, perms: { carDispatch: true, uniformManage: true }, permOverrides: { uniformManage: true } }, { uniformManage: 'Y', uniformApprove: 'Y' });
      assert(b.uniformManage && b.uniformApprove, 'Phải có cả 2 quyền riêng');
    });
    await run.run('Gán nhóm: ô N sẵn có không đè quyền nhóm cấp; quyền riêng đang có vẫn giữ', async () => {
      const p = { uniformManage: false, licenseApprove: true, admin: false };
      const viaQuick = await save({ groupIds: [], perms: p }, { NhomPhanQuyen: 'GX' });
      const viaExcel = await save({ groupIds: [], perms: p }, { NhomPhanQuyen: 'GX', uniformManage: 'N', licenseApprove: 'Y' });
      assert(viaQuick.uniformManage && viaExcel.uniformManage, 'Quyền nhóm phải có tác dụng');
      assert(viaQuick.licenseApprove && viaExcel.licenseApprove, 'Quyền riêng phải còn');
    });
    await run.run('Chuyển nhóm: quyền của nhóm cũ không bị giữ lại, quyền cấp riêng vẫn còn', async () => {
      const r = await save({ groupIds: [1], perms: { uniformManage: true, licenseApprove: true }, permOverrides: { licenseApprove: true } }, { NhomPhanQuyen: 'GKHAC', uniformManage: 'Y', licenseApprove: 'Y' });
      assert(!r.uniformManage, 'Không giữ quyền nhóm cũ'); assert(r.carDispatch && r.licenseApprove, 'Có quyền nhóm mới + quyền riêng');
    });
    await run.run('Admin chủ động tắt quyền do nhóm cấp: tắt được', async () => {
      assert(!(await save({ groupIds: [1], perms: { uniformManage: true } }, { NhomPhanQuyen: 'GX', uniformManage: 'N' })).uniformManage, 'Phải tắt');
    });
    await run.run('Có nhóm, quyền riêng cũ chưa ghi thành tuỳ chỉnh: sửa quyền khác không làm mất; không sửa thì không sinh thay đổi', async () => {
      const t = { groupIds: [1], permOverrides: null, perms: { uniformManage: true, admin: true, docDownload: { all: false, depts: ['A'] } } };
      const r = await save(t, { uniformApprove: 'Y' });
      assert(r.admin && r.uniformApprove && r.docDownload.depts[0] === 'A', 'Mất quyền riêng');
      const n = await page.evaluate(t => buildPermMatrixRowChanges('users', { username: 'u', ...t }, { [permMatrixColumnHeader('admin')]: 'Y' }).changes.length, t);
      assertEqual(n, 0, 'Không sửa gì thì không có thay đổi');
    });
    await run.run('Một nhóm khoá module, nhóm kia chưa cấu hình Mục 0: admin mở lại thì mở thật, sửa quyền khác không làm mất phần mở', async () => {
      const lock = { id: 9, name: 'GLOCK', perms: { moduleAccess: { uniform: false } } };
      GROUPS.push(lock);
      const base = { groupIds: [1, 9], perms: { uniformManage: true, moduleAccess: { uniform: false } }, permOverrides: {} };
      assert((await save(base, { [K]: 'Y' })).moduleAccess.uniform === true, 'Phải mở');
      const opened = { ...base, perms: { uniformManage: true, moduleAccess: { uniform: true } }, permOverrides: { moduleAccess: { uniform: true } } };
      assert((await save(opened, { [K]: 'Y', uniformApprove: 'Y' })).moduleAccess.uniform === true, 'Phải còn mở');
    });
    await run.run('Gán nhóm hàng loạt cho người chưa có nhóm: giữ quyền riêng, kể cả admin', async () => {
      const u = await page.evaluate(async () => {
        DB.permGroups = [{ id: 'z', name: 'Z', perms: { uniformManage: true } }];
        DB.users = [{ id: 1, username: 'k', name: 'K', perms: { admin: true, carDispatch: true, uniformManage: false }, groupIds: [] }];
        window.syncStorage = async () => true; window.getMultiSelectValues = () => ['k'];
        window.confirm = () => true; window.alert = () => {};
        const s = document.getElementById('userBulkGroupSelect') || document.body.appendChild(Object.assign(document.createElement('select'), { id: 'userBulkGroupSelect' }));
        s.innerHTML = '<option value="z">z</option>'; s.value = 'z';
        await applyUserBulkGroupAction('ADD');
        return DB.users[0];
      });
      const p = recomputeEffectivePerms(u, [{ id: 'z', perms: { uniformManage: true } }]).perms;
      assert(p.admin && p.carDispatch && p.uniformManage, JSON.stringify(p));
    });
    await run.run('Gỡ nhóm rồi gán nhóm khác: không giữ quyền nhóm cũ; quyền đang chặn riêng vẫn chặn (hàng loạt + Ma Trận)', async () => {
      const r = await page.evaluate(async () => {
        DB.permGroups = [{ id: 'a', name: 'A', perms: { uniformManage: true } }, { id: 'b', name: 'B', perms: { carDispatch: true } }];
        const bulk = async (mode, id) => { const s = document.getElementById('userBulkGroupSelect'); s.innerHTML = `<option value="${id}">x</option>`; s.value = id; await applyUserBulkGroupAction(mode); };
        const start = (o) => { DB.users = [{ id: 1, username: 'k', name: 'K', groupIds: ['a'], perms: { uniformManage: true }, ...o }]; };
        const out = {};
        start({}); await bulk('REMOVE', 'a'); out.kept = DB.users[0].perms.uniformManage; await bulk('ADD', 'b'); out.bulk = DB.users[0].perms;
        start({ perms: { uniformManage: false }, permOverrides: { uniformManage: false } }); await bulk('REMOVE', 'a'); await bulk('ADD', 'a'); out.blocked = DB.users[0].perms;
        const step = (u, row) => { const d = buildPermMatrixRowChanges('users', u, row); return { ...u, perms: d.newPerms, permOverrides: d.newPermOverrides, groupIds: d.newGroupIds }; };
        start({});
        let u = step(DB.users[0], { NhomPhanQuyen: '' });
        u = step(u, { [permMatrixColumnHeader('licenseApprove')]: 'Y' });
        out.matrix = step(u, { NhomPhanQuyen: 'B' }).perms;
        u = step(u, { [permMatrixColumnHeader('uniformManage')]: 'N' }); out.off = u.perms.uniformManage;
        out.again = step(u, { NhomPhanQuyen: 'A' }).perms.uniformManage;
        return out;
      });
      assert(r.kept, 'Gỡ hết nhóm vẫn giữ quyền đang có');
      assert(!r.bulk.uniformManage && r.bulk.carDispatch, 'Hàng loạt: ' + JSON.stringify(r.bulk));
      assert(!r.blocked.uniformManage, 'Phải còn chặn');
      assert(!r.off && r.again, 'Tắt lúc không nhóm rồi gán lại nhóm: quyền nhóm phải bật');
      assert(!r.matrix.uniformManage && r.matrix.carDispatch && r.matrix.licenseApprove, 'Ma Trận: ' + JSON.stringify(r.matrix));
    });
    await run.run('Nhập Excel: dòng có khoá module không tự tick và có cảnh báo', async () => {
      const r = await page.evaluate(async () => {
        DB.users = [{ username: 'x1', groupIds: [], perms: {} }, { username: 'x2', groupIds: [], perms: {} }];
        currentUser = { username: 'ad', perms: { admin: true } };
        const old = window.fetch;
        window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ rows: [
          { Username: 'x1', 'Q_moduleAccess.car': 'N' }, { Username: 'x2', Q_carDispatch: 'Y' }] }) });
        await onPermMatrixImportFileChange({ target: { files: [new Blob(['x'])], value: '' } }, 'users');
        window.fetch = old;
        return { include: permMatrixImportRows.map(x => x.include), html: document.getElementById('permMatrixImportPreviewBody').innerHTML };
      });
      assertEqual(JSON.stringify(r.include), '[false,true]', 'Chỉ dòng không khoá module được tick sẵn');
      assert(r.html.includes('Sẽ KHOÁ 1 module'), 'Phải cảnh báo');
    });
  } finally { await browser.close(); server.close(); }
  run.summary();
})().catch(e => { console.error(e); process.exit(1); });
