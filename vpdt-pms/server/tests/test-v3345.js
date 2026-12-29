// v33.45 — quy tắc máy chủ: lịch áp giá DSmart, Công Việc, Báo Cáo Định Kỳ, Hỗ Trợ IT, nhắc hạn công việc.
'use strict';
process.env.TZ = 'Asia/Ho_Chi_Minh';
const assert = require('assert'), Module = require('module'), RA = require('../lib/recordActions'), { skipReason } = require('../lib/dsmartScheduleRule'), info = require('../lib/infoRequestModules');
const { validateAndPrepareCreate } = require('../lib/createValidation'), { localDateStr } = require('../lib/attendance');
let ok = 0, bad = 0; const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 5).join('\n')}`); } };
const day = n => localDateStr(new Date(Date.now() + n * 86400000));
const U = (username, perms = {}, o = {}) => ({ username, name: username.toUpperCase(), dept: 'P1', active: true, perms, ...o });
const a = U('a', { taskEdit: true }), b = U('b'), c = U('c', { taskEdit: true }), ad = U('ad', { admin: true }), off = U('off', {}, { active: false }), users = [a, b, c, ad, off];
const task = (o = {}) => ({ id: 1, title: 'Việc', assignedTo: 'b', assignedBy: 'a', assignedByName: 'A', status: 'DOING', deadline: day(3), history: [], extensionCount: 0, lateCount: 0, ...o });
(async () => {
  await test('Lịch áp giá: quá ngày kết thúc thì bỏ; ngày bắt đầu muộn hơn thắng; cùng ngày thì lập sau thắng', () => {
    const e = (id, fr, to, status, o = {}) => ({ id, custId: 'K', skuId: 'S', price: 100, frDate: day(fr), toDate: day(to), status, createdAt: `2026-12-0${id}T00:00:00Z`, ...o }), due = x => x.frDate <= day(0);
    assert.equal(skipReason(e(1, -10, -1, 'SCHEDULED'), [], day(0), due).reason, 'EXPIRED');
    assert.equal(skipReason(e(1, -5, 9, 'SCHEDULED'), [e(2, -1, 9, 'ACTIVE')], day(0), due).reason, 'SUPERSEDED');
    assert.equal(skipReason(e(3, 0, 9, 'SCHEDULED'), [e(2, -1, 9, 'ACTIVE')], day(0), due), null, 'lịch đúng hẹn đè giá đang chạy');
    assert.equal(skipReason(e(1, 0, 9, 'SCHEDULED'), [e(2, 0, 9, 'SCHEDULED')], day(0), due).reason, 'SUPERSEDED'); assert.equal(skipReason(e(2, 0, 9, 'SCHEDULED'), [e(1, 0, 9, 'SCHEDULED')], day(0), due), null);
    assert.equal(skipReason(e(1, 0, 9, 'SCHEDULED'), [e(2, 5, 9, 'SCHEDULED')], day(0), due), null, 'lịch khác chưa tới ngày thì không cản');
    assert.equal(skipReason(e(1, -5, 9, 'SCHEDULED'), [e(2, -3, -1, 'ACTIVE')], day(0), due), null, 'giá mới hơn nhưng đã hết hạn thì không cản');
    assert.equal(skipReason(e(1, -5, 9, 'SCHEDULED'), [e(2, -1, 9, 'DELETED')], day(0), due), null); assert.equal(skipReason(e(1, -5, 9, 'SCHEDULED'), [e(2, -1, 9, 'ACTIVE', { skuId: 'KHAC' })], day(0), due), null);
  });
  await test('Công việc tự giao: gia hạn có hiệu lực ngay, gỡ được yêu cầu đang kẹt; việc người khác giao vẫn chờ duyệt', () => {
    const t = RA.requestExtension({ newDeadline: day(9), reason: 'r' }, a, task({ assignedTo: 'a', pendingExtension: { newDeadline: day(5), requestedBy: 'a' } }));
    assert.equal(t.deadline, day(9)); assert.equal(t.pendingExtension, null); assert.equal(t.extensionCount, 1); assert.equal(t.history.at(-1).action, 'EXTENSION_SELF'); RA.updateTaskStatusAction({ newStatus: 'DONE' }, a, t); assert.equal(t.lateCount, 1);
    const o = RA.requestExtension({ newDeadline: day(9), reason: 'r' }, b, task()); assert.equal(o.deadline, day(3)); assert.ok(o.pendingExtension); assert.throws(() => RA.requestExtension({ newDeadline: day(10), reason: 'r' }, b, o), /đang có 1 yêu cầu/);
  });
  await test('Yêu cầu huỷ: không ghi đè của người khác; việc tự giao mà người phối hợp xin huỷ thì người giao duyệt được, tự mình xin thì không', () => {
    const t = task({ assignedTo: 'a', collaborators: ['b', 'c'] }); RA.cancelOrRequestCancelTask({ reason: 'x' }, b, t); assert.throws(() => RA.cancelOrRequestCancelTask({ reason: 'y' }, c, t), /Đã có yêu cầu huỷ của B/);
    RA.resolvePendingTaskAction('cancellation', 'approve', a, t, {}); assert.equal(t.status, 'CANCELLED');
    assert.throws(() => RA.assertCanDecidePendingTask('cancellation', a, task({ pendingCancellation: { requestedBy: 'a' } })), /tự duyệt/);
  });
  await test('Đổi người giao: người mới duyệt được; chặn người nhận, người đang xin, tài khoản khoá, người không có quyền', () => {
    const t = task({ assignedBy: 'off', pendingExtension: { newDeadline: day(9), reason: 'r', requestedBy: 'b', requestedByName: 'B' } }), go = (to, who = c) => RA.changeTaskAssigner({ assignedBy: to }, who, t, users);
    assert.throws(() => go('a', b), /không có quyền/); assert.throws(() => go('off'), /đang hoạt động/); assert.throws(() => go('b'), /trùng người nhận/); assert.throws(() => go(''), /chọn người giao/);
    assert.throws(() => RA.changeTaskAssigner({ assignedBy: 'a' }, c, task({ assignedTo: 'c' }), users), /không tự đổi/); assert.throws(() => RA.changeTaskAssigner({ assignedBy: 'c' }, a, task({ status: 'DONE' }), users), /Hoàn thành/);
    go('a'); assert.equal(t.assignedBy, 'a'); assert.match(t.history.at(-1).note, /sang A/); RA.resolvePendingTaskAction('extension', 'approve', a, t, {}); assert.equal(t.deadline, day(9));
  });
  await test('Hoàn thành trễ thì đếm trễ một lần cho mỗi hạn; người giao trả lại trong 7 ngày kèm lý do', () => {
    const t = task({ deadline: day(-2) }); RA.updateTaskStatusAction({ newStatus: 'DONE' }, b, t); assert.equal(t.lateCount, 1); assert.match(t.history.at(-1).note, /trễ hạn/);
    assert.throws(() => RA.returnTask({ reason: 'x' }, b, t), /Chỉ người giao/); assert.throws(() => RA.returnTask({}, a, t), /lý do/);
    RA.returnTask({ reason: 'Thiếu ảnh' }, a, t); assert.equal(t.status, 'DOING'); assert.equal(t.returnCount, 1); assert.throws(() => RA.returnTask({ reason: 'x' }, a, t), /đã báo Hoàn thành/);
    RA.updateTaskStatusAction({ newStatus: 'DONE' }, b, t); assert.equal(t.lateCount, 1, 'cùng hạn không đếm hai lần'); t.doneAtMs = Date.now() - 8 * 86400000; assert.throws(() => RA.returnTask({ reason: 'x' }, a, t), /quá 7 ngày/);
    const today = task({ deadline: day(0) }); RA.updateTaskStatusAction({ newStatus: 'DONE' }, b, today); assert.equal(today.lateCount, 0, 'xong đúng ngày hạn không trễ');
    const redo = task({ deadline: day(-1), onTimeFor: day(-1) }); RA.updateTaskStatusAction({ newStatus: 'DONE' }, b, redo); assert.equal(redo.lateCount, 0, 'đã xong đúng hạn, bị trả lại muộn thì không tính trễ');
    const own = task({ assignedTo: 'a', status: 'DONE', doneAtMs: Date.now() }); assert.throws(() => RA.returnTask({ reason: 'x' }, a, own), /người thực hiện/);
    const old = task({ status: 'DONE', history: [{ action: 'STATUS_DONE', time: new Date(Date.now() - 86400000).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) }] }); assert.equal(RA.returnTask({ reason: 'x' }, a, old).status, 'DOING', 'việc xong trước bản này');
  });
  const mg = U('mg', { reportManage: true }), ag = U('ag', { reportAggregate: true }), iso = n => new Date(Date.now() + n * 3600000).toISOString();
  const per = (o = {}) => ({ id: 5, name: 'Kỳ', status: 'OPEN', endTime: iso(-1), deptScope: { all: true }, ...o }), ent = (o = {}) => ({ id: 7, periodId: 5, title: 'BC', dept: 'P1', creator: 'b', creatorName: 'B', status: 'SUBMITTED', entryType: 'PDF', ...o });
  await test('Báo cáo: yêu cầu bổ sung sau khi kỳ đóng, người nộp sửa và gửi lại được; chưa bị trả thì vẫn chặn', () => {
    assert.throws(() => RA.returnReportEntry(b, ent(), per(), { reason: 'x' }), /người tổng hợp/); assert.throws(() => RA.returnReportEntry(ag, ent(), per(), {}), /bổ sung gì/); assert.throws(() => RA.returnReportEntry(ag, ent({ status: 'DRAFT' }), per(), { reason: 'x' }), /đã gửi/);
    assert.throws(() => RA.returnReportEntry(ag, ent(), per({ pdfCompilation: { status: 'PUBLISHED' } }), { reason: 'x' }), /phát hành/);
    const e = RA.returnReportEntry(ag, ent(), per(), { reason: 'Thiếu số tuần 3' }); assert.equal(e.status, 'DRAFT');
    assert.throws(() => RA.submitReportEntry(b, { ...structuredClone(e) }, per({ pdfCompilation: { status: 'PUBLISHED' } })), /đã phát hành/); assert.throws(() => RA.submitReportEntry(b, ent({ status: 'DRAFT' }), per()), /đã kết thúc/);
    RA.submitReportEntry(b, e, per()); assert.equal(e.status, 'SUBMITTED'); assert.equal(e.returned, null); assert.ok(e.resubmittedMs);
  });
  await test('Báo cáo: tổng hợp trước khi báo cáo bị trả hoặc gửi lại thì phải tổng hợp lại mới phát hành', () => {
    const p = per({ compilation: { status: 'MERGED', compiledMs: 1000, slides: [{ sourceEntryId: 7 }] } });
    assert.throws(() => RA.publishReportPeriod(ag, p, [ent({ status: 'DRAFT' })]), /tổng hợp lại/); assert.throws(() => RA.publishReportPeriod(ag, p, [ent({ resubmittedMs: 2000 })]), /tổng hợp lại/); assert.equal(RA.publishReportPeriod(ag, p, [ent({ resubmittedMs: 500 })]).compilation.status, 'PUBLISHED');
  });
  await test('Báo cáo gửi lại: dạng cũ thành PDF; trang của tệp cũ bị chặn khi tổng hợp', () => {
    const e = RA.updateReportEntryDraft(b, ent({ entryType: 'PPTX', status: 'DRAFT', returned: { name: 'x' } }), { title: 't', fileUrl: '/uploads/moi.pdf', fileName: 'moi.pdf' }, per()); assert.equal(e.entryType, 'PDF');
    const go = url => RA.mergeReportPeriodPdf(ag, per(), [7], [{ sourceEntryId: 7, sourcePageIndex: 0, sourceFileUrl: url }], [ent({ fileUrl: '/uploads/moi.pdf' })]); assert.throws(() => go('/uploads/cu.pdf'), /gửi lại tệp mới/); assert.equal(go('/uploads/moi.pdf').pdfCompilation.status, 'MERGED');
  });
  await test('Kỳ báo cáo: gia hạn, mở lại; chặn hạn quá khứ, hạn sớm hơn, đã phát hành, không quyền', () => {
    assert.throws(() => RA.extendReportPeriod(ag, per(), { endTime: iso(5) }), /quyền quản lý/); assert.throws(() => RA.extendReportPeriod(mg, per(), { endTime: iso(-1) }), /tương lai/); assert.throws(() => RA.extendReportPeriod(mg, per({ endTime: iso(9) }), { endTime: iso(5) }), /muộn hơn/);
    assert.throws(() => RA.extendReportPeriod(mg, per({ compilation: { status: 'PUBLISHED' } }), { endTime: iso(5) }), /phát hành/); assert.throws(() => RA.extendReportPeriod(mg, per(), { endTime: 'abc' }), /hạn chót mới/);
    const p = RA.extendReportPeriod(mg, per({ status: 'CLOSED', closedBy: 'x', notifiedDeadlineThresholds: [3, 1, 0] }), { endTime: iso(5) }); assert.equal(p.status, 'OPEN'); assert.deepEqual(p.notifiedDeadlineThresholds, []); assert.equal(p.extensions[0].reopened, true); RA.submitReportEntry(b, ent({ status: 'DRAFT' }), p);
  });
  await test('Tổng hợp theo công việc: hạn đúng ngày chốt kỳ chưa phải quá hạn, hôm trước là quá hạn, hôm sau thì chưa báo cáo', () => {
    const p = per({ endTime: '2026-12-29T17:00:00+07:00', status: 'CLOSED' }), t = (id, deadline) => ({ id, title: 'v' + id, assignedTo: 'b', status: 'DOING', deadline, history: [] });
    const items = RA.mergeReportPeriodByTasks(ag, p, [t(1, '2026-12-29'), t(2, '2026-12-28'), t(3, '2026-12-30')], users, [p], {}).period.taskCompilation.slides.find(s => s.kind === 'TASKS').items;
    assert.deepEqual(items.map(x => `${x.content}:${x.group}`), ['v2:Quá hạn', 'v1:Đang thực hiện']);
  });
  const it = U('it', { itManage: true }), tk = (o = {}) => ({ id: 1, code: 'IT-1', creator: 'b', status: 'DOING', approvalStatus: 'PENDING', approvalApprover: 'off', approvalApproverName: 'OFF', approvalReason: 'Mua máy', escalatedBy: 'it', ...o });
  await test('Hỗ trợ IT: đổi người duyệt khi đang chờ; người duyệt yêu cầu bổ sung, IT trả lời', () => {
    const go = (to, who = it, t = tk()) => RA.changeItTicketApprover(who, t, { approverUsername: to }, [...users, it]);
    assert.throws(() => go('a', b), /không có quyền/); assert.throws(() => go('b'), /người tạo/); assert.throws(() => go('it'), /người gửi/); assert.throws(() => go('off'), /khoá/); assert.throws(() => go('a', it, tk({ approvalStatus: 'APPROVED' })), /không còn chờ/);
    assert.throws(() => go('c', U('x', { itManage: true }), tk({ approvalApprover: 'x' })), /đang là người duyệt/);
    const t = tk(); go('a', it, t); assert.equal(t.approvalApprover, 'a'); assert.match(t.comments[0].content, /từ OFF sang A/);
    assert.throws(() => info.ask('itSupportTickets', b, t, 'x', null, 't'), /không phải người/); info.ask('itSupportTickets', a, t, 'Giá bao nhiêu?', null, 't'); info.answer('itSupportTickets', it, t, '15 triệu', 't'); assert.equal(t.infoRequests[0].answer, '15 triệu'); RA.approveItTicketEscalation(a, t); assert.equal(t.approvalStatus, 'APPROVED');
    assert.throws(() => info.ask('itSupportTickets', a, t, 'x', null, 't'), /không còn chờ/); t.approvalStatus = null; RA.escalateItTicket(it, t, { approverUsername: 'c', reason: 'r' }, [...users, it]); assert.equal(t.infoRequests, undefined);
  });
  await test('Tạo mới: trường máy chủ tự ghi gửi kèm đều bị bỏ', () => {
    const x = validateAndPrepareCreate('itSupportTickets', { code: 'IT-9', title: 't', description: 'd', sourceType: 'HR_PROCESS_TASK', sourceId: 1, sourceTaskId: 2, escalatedBy: 'z' }, b, [], { users }); for (const k of ['sourceType', 'sourceId', 'sourceTaskId', 'escalatedBy']) assert.equal(x[k], undefined, k);
    const r = validateAndPrepareCreate('reportEntries', { periodId: 5, title: 't', entryType: 'PDF', fileUrl: '/uploads/a.pdf', fileName: 'a.pdf', returned: { name: 'z' }, resubmittedMs: 9, submittedAt: 'x' }, U('b', { reportEntryCreate: true }), [], { reportPeriods: [per({ endTime: iso(5) })] }); for (const k of ['returned', 'resubmittedMs', 'submittedAt']) assert.equal(r[k], undefined, k);
    const t = RA.createTask({ title: 't', assignedTo: 'b', lateCount: 5, subtasks: [1], doneAtMs: 1, collaboratorAccepts: [1] }, a, users, {}); assert.equal(t.lateCount, 0); for (const k of ['subtasks', 'doneAtMs', 'collaboratorAccepts']) assert.equal(t[k], undefined, k);
  });
  await test('Nhắc hạn công việc: đúng người, gộp một thông báo, không lặp, lần đầu không dồn việc cũ, gia hạn thì nhắc lại', async () => {
    let state = null; const bell = [], mail = []; const list = [task({ id: 1, deadline: day(1) }), task({ id: 2, title: 'Cũ', deadline: day(-3) }), task({ id: 3, status: 'DONE', deadline: day(0) }), task({ id: 4, title: 'Xa', deadline: day(9) }), task({ id: 5, title: 'Khoá', assignedTo: 'off', deadline: day(0) })];
    const mocks = { appData: { getAppDataValue: async k => (k === 'users' ? users.map(u => ({ ...u, email: u.username + '@x' })) : k === 'emailConfig' ? {} : state), setAppDataValueIfMissing: async (k, v) => { state = state || v; }, withLockedAppDataValue: async (k, fn) => { state = fn(state); } }, taskStore: { getAllTasks: async () => list }, notifications: { notifyUsers: async (to, t, title, msg) => bell.push([to[0], title, msg]) }, systemLogStore: { insertSystemLog: async () => {} }, notifyEmailModulesGate: { isUserOptedOutOfEmailModule: u => u.username === 'a' }, emailCrypto: { decryptSecret: x => x }, mailer: { sendMail: async m => { mail.push(m); return { sent: m.to, failed: [] }; }, resolveEncryption: () => null, resolveGraphOption: () => null, resolveEwsOption: () => null, buildReminderEmailLink: () => '', buildReminderEmailUrl: () => '' } };
    const load = Module._load; Module._load = function (r, p, m) { const k = r.split('/').pop(); return /^\.\.\/lib\//.test(r) && mocks[k] && /taskDeadlineReminder/.test(p.filename) ? mocks[k] : load.call(this, r, p, m); };
    const { runTaskDeadlineReminder: run } = require('../jobs/taskDeadlineReminder'); Module._load = load;
    const at = (n, h) => { const d = new Date(Date.now() + n * 86400000); d.setHours(h, 0, 0, 0); return d; };
    assert.ok((await run(at(0, 7))).skipped); await run(at(0, 9)); assert.deepEqual(bell.map(x => x[0]), ['b']); assert.match(bell[0][2], /hạn ngày mai/); assert.equal(mail.length, 1); assert.ok((await run(at(0, 10))).skipped);
    bell.length = mail.length = 0; await run(at(1, 9)); assert.deepEqual(bell.map(x => [x[0], /Khoá/.test(x[2])]), [['a', true]], 'việc 1 đã nhắc sắp hạn thì hôm hạn không nhắc lại; việc của tài khoản khoá quá hạn thì báo người giao'); bell.length = mail.length = 0;
    await run(at(2, 9)); assert.deepEqual(bell.map(x => x[0]), ['b', 'a']); assert.match(bell[1][2], /giao cho/); assert.match(bell[0][2], /quá hạn 1 ngày/); assert.deepEqual(mail.map(m => m.to[0]), ['b@x'], 'người tắt email chỉ nhận chuông');
    bell.length = 0; list[0].deadline = day(4); await run(at(3, 9)); assert.deepEqual(bell.map(x => x[0]), ['b']);
  });
  console.log(`${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
})();
