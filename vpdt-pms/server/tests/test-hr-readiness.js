// scripts/check-hr-readiness.js: mỗi lý do khiến nhân viên có quyền module mà vẫn chưa dùng được phải được nêu đúng người.
const assert = require('assert');
const { check } = require('../scripts/check-hr-readiness');
const now = new Date(2026, 11, 27);
const U = (username, o = {}) => ({ username, name: username.toUpperCase(), dept: 'ST A', posType: 'STORE', jobTitle: 'Nhân viên', active: true, perms: {}, ...o });
const users = [U('gd', { jobTitle: 'Giám đốc siêu thị' }), U('hr', { dept: 'Nhân Sự', posType: 'HO', perms: { hrAttendanceManage: true, kpiManage: true } }), U('ok'), U('nophep'), U('nohoso'), U('tat', { perms: { moduleAccess: { hrAttendance: false, kpiReview: false } } }), U('khoa', { active: false }), U('ad', { perms: { admin: true } })];
const profiles = ['gd', 'hr', 'ok', 'nophep', 'tat'].map(u => ({ username: u, employeeCode: `M_${u}`, status: 'ACTIVE' }));
const balances = ['gd', 'hr', 'ok'].map(u => ({ employeeCode: `M_${u}`, year: 2026 }));
const names = (r, re) => [...r.people].filter(([k]) => re.test(k)).flatMap(([, v]) => v.map(x => x.split(' ')[0])).join();
let bad = 0, ok = 0;
const run = (n, f) => { try { f(); ok++; console.log('OK  ', n); } catch (e) { bad++; console.log('FAIL', n, e.message); } };
run('Nêu đúng người thiếu hồ sơ, thiếu quỹ phép, tắt module; bỏ qua tài khoản khoá và Quản Trị', () => {
  const r = check({ users, profiles, balances }, now);
  assert.strictEqual(r.total, 6); assert.strictEqual(names(r, /chưa gắn hồ sơ/), 'nohoso'); assert.strictEqual(names(r, /quỹ phép năm 2026/), 'nophep'); assert.strictEqual(names(r, /Công & Phép đang tắt/), 'tat'); assert.strictEqual(names(r, /KPI đang tắt/), 'tat');
  assert(!/(^|,)(ok|nophep)(,|$)/.test(names(r, /KPI chưa có quản lý/)), 'nhân viên siêu thị có giám đốc siêu thị thì có người đánh giá');
  assert.strictEqual(names(r, /chưa có ai duyệt/), 'hr', 'Nhân Sự duy nhất không tự duyệt cho mình được');
});
run('Không ai giữ quyền Nhân Sự, chưa mở kỳ KPI thì báo ở việc chung', () => {
  const r = check({ users: users.filter(u => u.username !== 'hr' && u.username !== 'gd'), profiles, balances }, now);
  assert(r.general.some(x => /Quản Lý Chấm Công/.test(x))); assert(r.general.some(x => /KPI: Quản Lý/.test(x))); assert.strictEqual(r.general.filter(x => /Chưa mở kỳ KPI tháng 12\/2026/.test(x)).length, 2);
  assert(/ok/.test(names(r, /chưa có ai duyệt/)));
});
run('KHÔNG GỬI ĐƯỢC: xét riêng từng loại phiếu theo bước đang bật, KPI theo kỳ đang mở chứ không theo cấu hình chung, gồm cả Quản Trị có hồ sơ', () => {
  const us = users.map(u => (u.username === 'gd' ? { ...u, active: false } : u)), ps = [...profiles, { username: 'ad', employeeCode: 'M_ad', status: 'ACTIVE' }], on = { step1: true, step2: true }, off = { step1: false, step2: true }, store = (n) => ({ storeLevels: [{ id: 'S', titles: [], usernames: [n] }] }), kpiOf = (cfg, own) => check({ users: us, profiles: ps, balances, kpiFlowConfig: cfg, periods: own ? [{ month: '2026-12', block: 'STORE', status: 'OPEN', flow: own }] : [] }, now), K = /KHÔNG GỬI ĐƯỢC phiếu KPI/;
  const r = check({ users: us, profiles: ps, balances, leaveFlow: { steps: { LEAVE: off, EXPLAIN: off, OVERTIME: on } } }, now), row = r.people.get([...r.people.keys()].find(k => /KHÔNG GỬI ĐƯỢC phiếu Công/.test(k)));
  assert.strictEqual(row.map(x => x.split(' ')[0]).join(), 'ok,nophep,ad'); assert(row.every(x => /\| đơn làm thêm \| Bước 1: GD đã khoá tài khoản/.test(x)), row[0]);
  assert.strictEqual(names(kpiOf(store('hr'), store('gd')), K), 'ok,nophep,ad', 'kỳ đang mở thiếu người'); assert.strictEqual(names(kpiOf(store('gd'), store('hr')), K), '', 'kỳ đủ người'); assert.strictEqual(names(kpiOf(store('gd')), K), 'ok,nophep,ad', 'chưa có kỳ thì theo cấu hình chung');
  const prev = (status) => check({ users: us, profiles: ps, balances, kpiFlowConfig: store('hr'), periods: [{ month: '2026-11', block: 'STORE', status, flow: store('gd') }] }, now), p = prev('OPEN'); assert.strictEqual(names(p, K), 'ok,nophep,ad', 'kỳ tháng trước còn mở'); assert(p.people.get([...p.people.keys()].find(k => K.test(k)))[0].includes('| kỳ 11/2026 |')); assert.strictEqual(names(prev('LOCKED'), K), '');
  assert.strictEqual(names(check({ users: us, profiles: ps.map(x => (x.username === 'ok' ? { ...x, status: 'INACTIVE' } : x)), balances }, now), /KHÔNG GỬI ĐƯỢC phiếu Công/), 'nophep,ad', 'hồ sơ đã nghỉ việc không lẫn vào đây');
});
run('v33.28: ai đang duyệt bằng quyền cũ mà chưa có tên trong Quy Trình Duyệt thì được nêu; đơn nộp theo cách cũ còn chờ thì đếm', () => {
  const OLD = /quyền cũ/, us = [...users, U('totruong', { jobTitle: 'Tổ trưởng', perms: { hrShiftSwapApprove: true } }), U('tphong', { dept: 'Kế Toán', posType: 'HO', perms: { hrLeaveApprove: true } }), U('kt1', { dept: 'Kế Toán', posType: 'HO', managerUsername: 'nhom' }), U('nhom', { dept: 'Kế Toán', posType: 'HO', managerUsername: 'tphong' })].map(u => (u.username === 'gd' ? { ...u, perms: { hrLeaveApprove: true, hrShiftSwapApprove: true } } : u)), ps = [...profiles, { username: 'kt1', employeeCode: 'M_kt1', status: 'ACTIVE' }];
  const leaves = [{ status: 'PENDING' }, { status: 'APPROVED' }, { status: 'PENDING', approval: {} }], r = check({ users: us, profiles: ps, balances, leaves }, now);
  assert.strictEqual(names(r, OLD), 'totruong,tphong', 'giám đốc siêu thị đã có trong quy trình mặc định thì không nêu'); assert(r.general.some(x => /Còn 1 đơn nghỉ và 0 giải trình/.test(x))); assert(r.people.get([...r.people.keys()].find(k => OLD.test(k))).some(x => /tphong.*1 người: kt1/.test(x)), 'quản lý gián tiếp cũng tính');
  const g = check({ users: us, profiles: ps, balances, explains: [{ explain: { status: 'PENDING' } }, { explain: { status: 'PENDING', approval: {} } }], swaps: [{ status: 'PENDING' }, { status: 'APPROVED' }] }, now).general.join(); assert(/0 đơn nghỉ và 1 giải trình/.test(g) && /Còn 1 yêu cầu đổi ca/.test(g), g);
  assert.strictEqual(names(check({ users: us, profiles: ps, balances, leaveFlow: { deptRules: [{ id: 1, depts: ['Kế Toán'], levels: [{ usernames: ['tphong'] }] }] } }, now), OLD), 'totruong', 'thêm vào quy trình rồi thì hết nêu');
});
console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
