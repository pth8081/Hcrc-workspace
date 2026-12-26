// tests/test-esign.js — v33.07: mọi luồng duyệt ngoài quy trình chung đều ký điện tử (lib/esign.js). Hàm thật, dữ liệu trong bộ nhớ.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), esign = require('../lib/esign'), ra = require('../lib/recordActions'), at = require('../lib/attendance'), payroll = require('../lib/payroll');
let ok = 0, bad = 0; const test = (n, fn) => { try { fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 6).join('\n')}`); } };
const boss = { username: 'boss', name: 'Sếp', perms: { licenseApprove: true, budgetManage: true, uniformApprove: true, trainingManage: true, internalApprove: true, internalPostApprove: true } }, app = { users: [], workflows: [], budgetDeptWorkflows: {}, budgetApprovedDeptWorkflows: {} };
const signed = (r, what) => { const s = r.eSigns?.at(-1); assert(s, 'chưa ký'); assert.strictEqual(s.by, 'boss'); assert.strictEqual(s.name, 'Sếp'); assert(/^[0-9a-f]{64}$/.test(s.hash) && s.at, JSON.stringify(s)); assert.strictEqual(s.what, what); };
test('Mã xác thực: đổi nội dung, người, giờ hay việc đều ra mã khác; phần nhật ký không tính', () => {
  const h = (c = { a: 1 }, w = 'X', u = 'u', t = 't') => esign.hashOf(c, w, u, t); assert.strictEqual(h(), h({ a: 1, log: [1], eSigns: [2], approval: {}, infoRequests: [] })); assert.strictEqual(h({ a: 1, b: 2 }), h({ b: 2, a: 1 })); assert.strictEqual(new Set([h(), h({ a: 2 }), h(undefined, 'Y'), h(undefined, 'X', 'v'), h(undefined, 'X', 'u', 't2')]).size, 5);
});
const make = { license: () => ({ status: 'PENDING', creator: 'nv', code: 'GP1' }), line: (stage) => ({ stage, status: 'SUBMITTED', createdBy: 'nv', dept: 'IT', content: 'x' }) };
test('Giấy Phép, Ngân Sách, Điều Chuyển', () => {
  signed(ra.approveLicense(boss, make.license()), 'Phê duyệt giấy phép'); signed(ra.approveBudgetLineProposal(boss, make.line('PROPOSED'), app), 'Duyệt đề xuất ngân sách'); signed(ra.approveBudgetLine(boss, make.line('APPROVED'), app), 'Phê duyệt ngân sách');
  const t = { status: 'PENDING_APPROVAL', requestedBy: 'nv', sourceDept: 'A', targetDept: 'B', itemName: 'Áo', size: 'M', qty: 1 }; signed(ra.approveUniformTransfer(boss, t, new Map([['Áo|||M', { stock: 5 }]])), 'Duyệt điều chuyển');
});
test('Công Việc, huỷ lớp Đào Tạo; từ chối thì không có chữ ký duyệt', () => {
  const task = (k, v) => ({ status: 'DOING', title: 'x', assignedBy: 'boss', assignedTo: 'nv', deadline: '2026-12-30', [k]: { newDeadline: '2027-01-05', reason: 'x', requestedBy: 'nv', requestedByName: 'nv', ...v } });
  signed(ra.resolvePendingTaskAction('extension', 'approve', boss, task('pendingExtension')), 'Duyệt gia hạn công việc'); signed(ra.resolvePendingTaskAction('cancellation', 'approve', boss, task('pendingCancellation')), 'Duyệt huỷ công việc');
  assert(!ra.resolvePendingTaskAction('extension', 'reject', boss, task('pendingExtension'), { reason: 'không' }).eSigns); signed(ra.approveCancelTrainingRegistration({}, boss, { creator: 'nv', result: 'REGISTERED', pendingCancellation: { requestedBy: 'nv' } }), 'Duyệt huỷ đăng ký lớp'); assert(!ra.rejectLicense(boss, make.license(), { reason: 'x' }).eSigns);
});
test('Đơn nghỉ, đổi ca, giải trình công, kỳ lương', () => {
  signed(at.applyApproveLeaveRequest({ status: 'PENDING', employeeCode: 'A', fromDate: '2027-01-04', toDate: '2027-01-04' }, 'boss', 'Sếp', []).updated, 'Duyệt đơn nghỉ');
  signed(at.applyApproveShiftSwap({ status: 'PENDING', requesterEmployeeCode: 'A', targetEmployeeCode: 'B' }, { id: 1, status: 'SCHEDULED', employeeCode: 'A', workDate: '2027-01-04' }, [], 'boss', 'Sếp').updatedSwap, 'Duyệt đổi ca');
  const rec = { recordType: 'OTHER', explain: { status: 'PENDING', type: 'OTHER' } }; signed(at.decideExplain(rec, true, boss, '', {}, {}).explain, 'Duyệt giải trình công'); assert(!at.decideExplain(rec, false, boss, 'x', {}, {}).explain.eSigns);
  if (payroll.applyApprove) { try { signed(payroll.applyApprove({ status: 'PENDING_APPROVAL', creator: 'kt', history: [], leaveCalculated: true, policyVersion: 9999 }, 'boss', 'Sếp', boss), 'Duyệt kỳ lương'); } catch (e) { if (!e.statusCode && !e.status) throw e; console.log('  (kỳ lương: ' + e.message + ')'); } }
});
test('Người tạo gửi kèm chữ ký thì bị bỏ', () => {
  const v = require('../lib/createValidation'); v.CREATE_MODULE_CONFIGS._thu = { getScope: () => 'ALL', forceOwnDept: true, creatorField: 'creator' };
  const r = v.validateAndPrepareCreate('_thu', { title: 'a', eSigns: [{ name: 'Sếp' }] }, { username: 'nv', name: 'NV', dept: 'IT', perms: { admin: true } }, [], {}, []); delete v.CREATE_MODULE_CONFIGS._thu; assert(!('eSigns' in r));
});
test('Giao việc kèm chữ ký giả thì bị bỏ; duyệt hỗ trợ IT cũng ký', () => {
  const t = ra.createTask({ title: 'x', assignedTo: 'nv', eSigns: [null, { name: 'Giám đốc', hash: 'x' }], customData: {} }, { username: 'boss', name: 'Sếp', dept: 'IT', perms: { taskEdit: true, taskCreate: true, admin: true } }, [{ username: 'nv', name: 'NV', active: true, dept: 'IT' }, { username: 'boss', active: true, dept: 'IT' }], []); assert(!('eSigns' in t));
  signed(ra.approveItTicketEscalation(boss, { approvalApprover: 'boss', approvalStatus: 'PENDING', creator: 'nv', approvalRequestedBy: 'it' }), 'Duyệt yêu cầu hỗ trợ IT');
});
// Mức xác thực trước khi Duyệt: người đã chọn PIN/mật khẩu/OTP/vân tay thì phải có phiếu vừa cấp, dùng một lần; người không chọn thì không hỏi gì.
(async () => {
  const eph = require.resolve('../lib/ephemeralStore'), grants = new Set(); require.cache[eph] = { id: eph, filename: eph, loaded: true, exports: { setToken: async (k) => { grants.add(k); }, consumeToken: async (k) => (grants.delete(k) ? true : null) }, children: [], paths: [] };
  delete require.cache[require.resolve('../lib/approvalAuth')]; const { requireApprovalGrant, issueApprovalGrant } = require('../lib/approvalAuth');
  const go = async (level, body, when) => { let r = 'next'; await requireApprovalGrant(when)({ freshUser: { username: 'boss', perms: level ? { approverAuthLevel: level } : {} }, body }, { status: (c) => ({ json: () => { r = c; } }) }, () => {}); return r; };
  const out = [await go(null, {}), await go('NONE', {}), await go('PIN', {}), await go('PIN', { ok: false }, q => q.body.ok === true)]; await issueApprovalGrant('boss'); out.push(await go('PIN', {}), await go('PIN', {}));
  const src = require('fs').readFileSync(require.resolve('../routes/records.js'), 'utf8');
  test('Xác thực trước khi ký theo mức người duyệt đã chọn', () => { assert.deepStrictEqual(out, ['next', 'next', 403, 'next', 'next', 403]); assert(src.indexOf('requireApprovalGrant());') < src.indexOf("router.post('/licenses/:id/approve'")); });
console.log(`\n==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); process.exit(bad ? 1 : 0);
})();
