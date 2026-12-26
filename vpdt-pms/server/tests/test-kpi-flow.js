// tests/test-kpi-flow.js — v33.04: Cấu Hình Đánh Giá KPI theo phòng, siêu thị, người, nhiều cấp; tách hẳn cấu hình công phép. Route THẬT, CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express');
const SD = 'Siêu thị Sài Đồng', CB = 'Cửa hàng Chợ Bưởi';
const U = (username, name, dept, jobTitle, perms = {}, o = {}) => ({ username, name, dept, jobTitle, posType: [SD, CB].includes(dept) ? 'STORE' : 'HO', perms, active: true, ...o });
const users = [U('nv', 'Nguyễn Văn An', 'Marketing', 'Nhân viên'), U('tp', 'Lê Thu Hà', 'Marketing', 'Trưởng phòng'), U('pp', 'Phó Hà', 'Marketing', 'Phó phòng'), U('gd', 'Nguyễn Hải Nam', 'Ban Giám Đốc', 'Giám đốc phụ trách'), U('kt', 'Đỗ Minh Quân', 'Kế Toán', 'Nhân viên'),
  U('st', 'Lê Thị Dung', SD, 'Nhân viên'), U('gs', 'Trần Văn Giang', SD, 'Giám Đốc Siêu Thị'), U('ch', 'Phạm Em', CB, 'Nhân viên'), U('oc', 'Quản Lý Cây', 'Nhân Sự', 'Chuyên viên', { orgChartManage: true }), U('cf', 'Cấu Hình KPI', 'Nhân Sự', 'Chuyên viên', { kpiFlowConfigManage: true }),
  U('ns', 'Nhân Sự A', 'Nhân Sự', 'Chuyên viên', { nhanSuManage: true }), U('ad', 'Quản Trị', 'IT', 'Nhân viên', { admin: true }), U('hp', 'Công Phép', 'Nhân Sự', 'Chuyên viên', { hrAttendanceManage: true })];
const by = Object.fromEntries(users.map(u => [u.username, u])), leaveSaved = { steps: {}, storeLevels: [{ id: 'S.0', titles: ['Cửa hàng trưởng'], usernames: [] }], deptRules: [{ id: 1, depts: ['Marketing'], levels: [{ id: 'x', titles: ['Phó phòng'], usernames: [] }] }], personRules: [] };
const appData = { users, employeeProfiles: users.map((u, i) => ({ employeeCode: `BL${i + 1}`, username: u.username, status: 'ACTIVE' })), depts: ['Marketing', 'Kế Toán', 'Nhân Sự', 'Ban Giám Đốc', 'IT'], stores: [SD, CB], jobTitles: ['Nhân viên', 'Trưởng phòng', 'Phó phòng'], storeJobTitles: [{ label: 'Giám Đốc Siêu Thị' }], attendanceFlow: leaveSaved };
const w = require('./_attendanceBoardWorld')({ appData, collections: {} }), kpi = require('../lib/kpiFlow'), rename = require('../lib/catalogRename');
const app = express(); app.use(express.json()); for (const [p, f] of [['kpi-flow', 'kpiFlow'], ['attendance-flow', 'attendanceFlow']]) app.use(`/api/${p}`, require(`../routes/${f}`));
let port; const api = async (u, method, url, body) => { w.user = by[u]; const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const save = (body, u = 'cf') => api(u, 'POST', '/kpi-flow/rules', body), T = (...titles) => ({ titles }), N = (...usernames) => ({ usernames }), chain = (n) => kpi.evaluatorsOf(by[n], kpi.context(appData[kpi.CONFIG_KEY], users)).map(x => x.users.map(u => u.username).join('|')).join('>');
let ok = 0, bad = 0; const before = JSON.stringify(leaveSaved);
const test = async (n, fn) => { delete appData[kpi.CONFIG_KEY]; w.logs.length = 0; try { await fn(); assert.strictEqual(JSON.stringify(appData.attendanceFlow), before, 'cấu hình công phép bị đổi'); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 9).join('\n')}`); } };
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Quyền: nhân viên và quản trị không được cấp quyền Nhân Sự thì không xem; Quản lý Nhân Sự chỉ xem; hai quyền cấu hình thì sửa được', async () => {
    for (const u of ['nv', 'ad', 'hp']) assert.strictEqual((await api(u, 'GET', '/kpi-flow')).status, 403, u);
    const v = await api('ns', 'GET', '/kpi-flow'); assert.strictEqual(v.status, 200); assert.strictEqual(v.body.canEdit, false); const rule = { type: 'DEPT', depts: ['Marketing'], levels: [T('Trưởng phòng')] };
    assert.strictEqual((await save(rule, 'ns')).status, 403); assert.strictEqual((await api('ns', 'POST', '/kpi-flow/rules/delete', { type: 'DEPT', id: 1 })).status, 403); assert.strictEqual(appData[kpi.CONFIG_KEY], undefined); for (const u of ['cf', 'oc']) assert.strictEqual((await save(rule, u)).status, 200, u);
    by.cf.perms.moduleAccess = { orgChartKpi: false }; assert.strictEqual((await api('cf', 'GET', '/kpi-flow')).status, 403, 'tắt tab KPI ở Phân Quyền'); by.cf.perms.moduleAccess = { orgChart: false }; assert.strictEqual((await save(rule)).status, 403); delete by.cf.perms.moduleAccess;
  });
  await test('Mặc định: siêu thị do Giám đốc siêu thị, Cửa hàng trưởng đánh giá; phòng HO chưa khai thì liệt kê còn thiếu', async () => {
    assert.deepStrictEqual([chain('st'), chain('gs'), chain('nv')], ['gs', '', '']); const m = (await api('cf', 'GET', '/kpi-flow')).body.missing, at = (d) => m.filter(g => g.dept === d).map(g => [g.reason, g.self]); assert.deepStrictEqual(at('Marketing'), [['Phòng chưa có cấu hình', false]]); assert.deepStrictEqual(at(SD), [['Là người đánh giá của đơn vị, chưa chọn ai đánh giá mình', true]]); assert.match(at(CB)[0][0], /Chưa có ai giữ chức danh/);
  });
  await test('Nhiều cấp; người tách riêng thì trưởng phòng không đánh giá nữa; trưởng phòng bắt đầu từ cấp sau; tra cứu có cấp cuối Nhân Sự', async () => {
    await save({ type: 'DEPT', depts: ['Marketing', 'Kế Toán'], levels: [T('Trưởng phòng'), N('gd')] }); assert.deepStrictEqual([chain('nv'), chain('pp'), chain('tp'), chain('kt')], ['tp>gd', 'tp>gd', 'gd', 'gd']);
    const r = await save({ type: 'PERSON', people: ['pp', 'tp'], levels: [N('gd')] }); assert.strictEqual(r.status, 200); assert.strictEqual(chain('pp'), 'gd'); assert.strictEqual(chain('nv'), 'tp>gd'); assert(r.body.missing.some(g => g.dept === 'Kế Toán' && /Cấp 1 chưa có ai đánh giá/.test(g.reason)));
    const c = (await api('ns', 'GET', '/kpi-flow/check?username=nv')).body; assert.deepStrictEqual(c.kinds[0].chain.map(x => x.names.join()), ['Lê Thu Hà, Trưởng phòng', 'Nguyễn Hải Nam, Giám đốc phụ trách', 'Nhân Sự']); assert.strictEqual(c.kinds[0].chain[2].nobody, false); assert.strictEqual((await api('ns', 'GET', '/kpi-flow/check?username=ns')).body.kinds[0].chain.at(-1).nobody, true); assert.strictEqual((await api('ns', 'GET', '/kpi-flow/check?username=zz')).status, 404);
    assert(w.logs.some(l => l.targetObject === 'Cấu Hình Đánh Giá KPI' && /cấp 1/.test(l.description)));
  });
  await test('Người bị khoá tab Duyệt Đơn của công phép vẫn đánh giá KPI được; khoá tài khoản thì không', async () => {
    await save({ type: 'DEPT', depts: ['Marketing'], levels: [T('Trưởng phòng')] }); by.tp.perms.moduleAccess = { hrAttendance: false, hrAttendanceApproveTab: false }; assert.strictEqual(chain('nv'), 'tp'); delete by.tp.perms.moduleAccess; by.tp.active = false; assert.strictEqual(chain('nv'), ''); assert.strictEqual(require('../lib/attendanceFlow').planOf(by.nv, kpi.context(appData[kpi.CONFIG_KEY], users)).reason, 'Người đánh giá đã khoá tài khoản'); by.tp.active = true;
  });
  await test('Dữ liệu sai bị chặn với câu báo đúng ngữ cảnh KPI; xoá dòng', async () => {
    for (const [o, re] of [[{ type: 'DEPT', depts: ['Marketing'], levels: [] }, /cấp đánh giá/], [{ type: 'DEPT', depts: [], levels: [T('Trưởng phòng')] }, /chọn phòng/], [{ type: 'DEPT', depts: ['Marketing'], levels: [T('Trưởng phòng'), {}] }, /^Cấp 2: vui lòng chọn người đánh giá/], [{ type: 'PERSON', people: ['tp'], levels: [N('tp')] }, /không thể tự đánh giá KPI/], [{ type: 'DEPT', depts: ['Không có'], levels: [N('gd')] }, /không còn trong danh sách/], [{ type: 'X', levels: [N('gd')] }, /không hợp lệ/], [{ type: 'DEPT', depts: ['Marketing'], levels: Array(7).fill(N('gd')) }, /Tối đa 6 cấp/]]) { const r = await save(o); assert(r.status === 400 && re.test(r.body.error), r.body.error); }
    const id = (await save({ type: 'DEPT', depts: ['Marketing'], levels: [N('gd')] })).body.config.deptRules[0].id; const d = await api('cf', 'POST', '/kpi-flow/rules/delete', { type: 'DEPT', id }); assert.deepStrictEqual(d.body.config.deptRules, []); assert.strictEqual((await api('cf', 'PUT', '/kpi-flow/main', {})).status, 404, 'không có phần bật/tắt của công phép');
  });
  await test('Đổi tên phòng, chức danh, tài khoản thì cấu hình KPI đổi theo', async () => {
    await save({ type: 'DEPT', depts: ['Marketing'], levels: [T('Trưởng phòng'), N('gd')] }); const keep = structuredClone(appData.attendanceFlow);
    await rename.cascadeUsernameChangesToAttendanceFlow([{ oldValue: 'gd', newValue: 'gd9' }], []); assert.deepStrictEqual(appData[kpi.CONFIG_KEY].deptRules[0].levels[1].usernames, ['gd9']); await rename.cascadeUsernameChangesToAttendanceFlow([], ['gd9']); assert.deepStrictEqual(appData[kpi.CONFIG_KEY].deptRules[0].levels[1].usernames, ['(đã xoá)']); appData[kpi.CONFIG_KEY].deptRules[0].levels.shift(); assert.match(require('../lib/attendanceFlow').planOf(by.nv, kpi.context(appData[kpi.CONFIG_KEY], users)).reason, /^Người đánh giá không còn/); appData.attendanceFlow = keep;
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); server.close(); process.exit(bad ? 1 : 0);
})();
