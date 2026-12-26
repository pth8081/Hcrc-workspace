// tests/test-info-request-modules.js — v33.06: Yêu Cầu Bổ Sung và Từ Chối phải có lý do ở Giấy Phép, Ngân Sách, Điều Chuyển Đồng Phục, Công Việc, huỷ lớp Đào Tạo. Hàm thật, dữ liệu trong bộ nhớ.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), m = require('../lib/infoRequestModules'), ra = require('../lib/recordActions');
const U = (username, perms = {}) => ({ username, name: `Tên ${username}`, perms }), at = '10:00:00 27/12/2026', nv = U('nv'), lạ = U('la');
const boss = U('boss', { licenseApprove: true, budgetManage: true, uniformApprove: true, trainingManage: true }), appData = { users: [], workflows: [], budgetDeptWorkflows: {}, budgetApprovedDeptWorkflows: {} };
const CASES = {
  'Giấy Phép': ['licenses', () => ({ status: 'PENDING', creator: 'nv', code: 'GP1', licenseType: 'ATTP' }), (r, p) => ra.rejectLicense(boss, r, p), (r) => r.status === 'REJECTED' && r.rejectReason],
  'Đề Xuất Ngân Sách': ['budgetLines', () => ({ stage: 'PROPOSED', status: 'SUBMITTED', createdBy: 'nv', dept: 'IT', content: 'Máy in' }), (r, p) => ra.rejectBudgetLineProposal(boss, r, p, appData), (r) => r.status === 'REJECTED' && r.rejectReason],
  'Phê Duyệt Ngân Sách': ['budgetLines', () => ({ stage: 'APPROVED', status: 'SUBMITTED', createdBy: 'nv', dept: 'IT', content: 'Máy in' }), (r, p) => ra.rejectBudgetLine(boss, r, p, appData), (r) => r.status === 'REJECTED' && r.rejectReason],
  'Điều Chuyển Đồng Phục': ['uniformTransfers', () => ({ status: 'PENDING_APPROVAL', requestedBy: 'nv', sourceDept: 'A', targetDept: 'B', itemName: 'Áo' }), (r, p) => ra.rejectUniformTransfer(boss, r, p), (r) => r.status === 'REJECTED' && r.rejectReason],
  'Gia hạn Công Việc': ['tasks', () => ({ status: 'DOING', title: 'Kiểm kê', assignedBy: 'boss', assignedTo: 'nv', deadline: '2026-12-30', pendingExtension: { newDeadline: '2027-01-05', reason: 'x', requestedBy: 'nv', requestedByName: 'nv' } }), (r, p) => ra.resolvePendingTaskAction('extension', 'reject', boss, r, p), (r) => !r.pendingExtension && r.history.at(-1).note.includes('không') ],
  'Huỷ Công Việc': ['tasks', () => ({ status: 'DOING', title: 'Kiểm kê', assignedBy: 'boss', assignedTo: 'nv', pendingCancellation: { reason: 'x', requestedBy: 'nv', requestedByName: 'nv' } }), (r, p) => ra.resolvePendingTaskAction('cancellation', 'reject', boss, r, p), (r) => r.status === 'DOING' && r.history.at(-1).note.includes('không')],
  'Huỷ lớp Đào Tạo': ['trainingRegistrations', () => ({ creator: 'nv', result: 'REGISTERED', classCode: 'L1', pendingCancellation: { reason: '', requestedBy: 'nv' } }), (r, p) => ra.rejectCancelTrainingRegistration(p, boss, r), (r) => r.result === 'REGISTERED' && r.cancelRejected.reason]
};
let ok = 0, bad = 0; const test = (n, fn) => { try { fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 6).join('\n')}`); } }, code = (n, fn) => assert.throws(fn, (e) => { assert.strictEqual(e.status ?? e.statusCode, n, e.message); return true; });
for (const [name, [mod, make, reject, rejected]] of Object.entries(CASES)) test(`${name}: đúng người duyệt mới hỏi, đúng người gửi mới trả lời, không đổi trạng thái; từ chối phải có lý do`, () => {
  const r = make(), before = JSON.stringify(r), hold = () => m.MODULES[mod].holder(r);
  code(403, () => m.ask(mod, nv, r, 'x', appData, at)); code(403, () => m.ask(mod, lạ, r, 'x', appData, at)); code(400, () => m.ask(mod, boss, r, '  ', appData, at)); code(409, () => m.answer(mod, nv, r, 'x', at)); assert.strictEqual(JSON.stringify(r), before, 'bị chặn thì không ghi gì');
  m.ask(mod, boss, r, 'Bổ sung giấy tờ', appData, at); assert.strictEqual(hold().infoRequests[0].comment, 'Bổ sung giấy tờ'); code(409, () => m.ask(mod, boss, r, 'nữa', appData, at)); code(403, () => m.answer(mod, boss, r, 'x', at));
  m.answer(mod, nv, r, 'Đã nộp', at); assert.strictEqual(hold().infoRequests[0].answer, 'Đã nộp'); const clean = structuredClone(r); delete m.MODULES[mod].holder(clean).infoRequests; assert.strictEqual(JSON.stringify(clean), before);
  assert.strictEqual(m.MODULES[mod].owner(r), 'nv'); assert(m.MODULES[mod].title(r).length > 5); code(400, () => reject(r, {})); code(400, () => reject(r, { reason: '  ' })); reject(r, { reason: 'không đủ căn cứ' }); assert(rejected(r)); code(409, () => m.ask(mod, boss, r, 'x', appData, at));
});
test('Không tự hỏi đơn của chính mình; ngân sách bị từ chối sửa gửi lại thì bỏ câu hỏi cũ; công việc giữ câu hỏi trong lịch sử', () => {
  const own = { ...boss, username: 'nv' }; for (const [mod, make] of Object.values(CASES)) if (mod !== 'tasks') code(403, () => m.ask(mod, own, make(), 'x', appData, at));
  const t = CASES['Gia hạn Công Việc'][1](); m.ask('tasks', boss, t, 'Vướng gì?', appData, at); m.answer('tasks', nv, t, 'Thiếu người', at); ra.resolvePendingTaskAction('extension', 'approve', boss, t); assert(t.history.some(h => h.action === 'INFO_REQUESTED' && h.note.includes('Vướng gì?') && h.note.includes('Thiếu người'))); assert.strictEqual(t.deadline, '2027-01-05');
  const b = CASES['Đề Xuất Ngân Sách'][1](); m.ask('budgetLines', boss, b, 'x', appData, at); ra.rejectBudgetLineProposal(boss, b, { reason: 'y' }, appData); ra.updateBudgetLineDraft(nv, b, { location: 'HO', dept: 'IT', content: 'Máy in', quantity: 1, unitPrice: 1000, vatPercent: 0, budgetType: 'OPEX', itemCategory: 'HARDWARE', budgetYear: 2027, budgetMonth: 1 }, { ...appData, depts: ['IT'], stores: [] }); assert.deepStrictEqual([b.status, b.infoRequests], ['SUBMITTED', undefined]);
});
test('Nộp đơn kèm sẵn infoRequests/yêu cầu chờ duyệt thì bị bỏ; dòng hỏng có sẵn trong dữ liệu cũ không làm lỗi', () => {
  const { validateAndPrepareCreate, CREATE_MODULE_CONFIGS } = require('../lib/createValidation'), info = require('../lib/infoRequest'), fake = [null, { name: 'Giám đốc', comment: 'x', answer: 'ok', answeredAt: '1' }];
  CREATE_MODULE_CONFIGS._thu = { getScope: () => 'ALL', forceOwnDept: true, creatorField: 'creator' };
  const rec = validateAndPrepareCreate('_thu', { title: 'a', infoRequests: fake, pendingExtension: {}, pendingCancellation: {}, cancelRejected: {} }, { username: 'nv', name: 'NV', dept: 'IT', perms: { admin: true } }, [], {}, []); delete CREATE_MODULE_CONFIGS._thu;
  assert.strictEqual(rec.title, 'a'); for (const k of ['infoRequests', 'pendingExtension', 'pendingCancellation', 'cancelRejected']) assert(!(k in rec), k);
  assert.strictEqual(info.openOf({ infoRequests: [null, {}] }), null); assert.strictEqual(info.ask({ infoRequests: [null] }, boss, 'hỏi', at).infoRequests.length, 1);
});
test('Nhật ký KPI: nhân viên không nhận trao đổi nội bộ; mã khen thưởng cũ trên phiếu đã chấm coi như đã duyệt', () => {
  const j = require('../lib/kpiEvents'), ev = { id: 1, code: 'm1', percent: 1, date: '2026-12-01', note: 'x', by: 'b', infoRequests: [{ name: 'S', comment: 'kín' }], approval: { status: 'REJECT', comment: 'kín' } }, own = j.ownView(ev);
  assert.strictEqual(own.status, 'REJECT'); assert(!JSON.stringify(own).includes('kín')); const old = { code: 'm1', percent: 1 }; assert.strictEqual(j.statusOf(old), 'PENDING'); assert.strictEqual(j.statusOf(j.settled(old)), 'OK'); assert.strictEqual(j.statusOf(j.settled(ev)), 'REJECT');
});
console.log(`\n==== ${ok}/${ok + bad} passed, ${bad} FAILED ====`); process.exit(bad ? 1 : 0);
