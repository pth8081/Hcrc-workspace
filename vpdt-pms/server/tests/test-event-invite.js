// server/tests/test-event-invite.js — v33.31: người tham gia và email lịch họp, lịch xe (lib/eventInvite.js, jobs/eventInviteMail.js).
'use strict';
const path = require('path');
const { createRunner, assert, assertEqual } = require('./testHarness');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
const DB = { meetings: [], carRegs: [] }, mails = [], bells = [], logs = []; let failFor = new Set(), cfg = { enabled: true };
const U = (username, name, dept, x = {}) => ({ username, name, dept, email: `${username}@x.vn`, active: true, perms: {}, ...x });
const users = [U('an', 'An', 'KD'), U('binh', 'Bình', 'KT'), U('chau', 'Châu', 'NS'), U('khoa', 'Khoa', 'NS', { active: false }), U('nomail', 'Không Mail', 'NS', { email: '' }), U('tat', 'Tắt Mail', 'NS', { notifyEmailModules: { MEETING: false } }), U('lai', 'Lái', 'HC')];
stub('lib/appData.js', { getAppDataValue: async (k) => (k === 'users' ? users : k === 'emailConfig' ? cfg : null) });
stub('lib/recordStore.js', {
  getAllForCollection: async (c) => JSON.parse(JSON.stringify(DB[c])),
  withLockedRecordForCollection: async (c, id, fn) => { const i = DB[c].findIndex(x => x.id === id), next = await fn(JSON.parse(JSON.stringify(DB[c][i]))); DB[c][i] = JSON.parse(JSON.stringify(next)); return next; }
});
stub('lib/systemLogStore.js', { insertSystemLog: async (l) => { logs.push(l); } });
stub('lib/notifications.js', { notifyUsers: async (to, type, title, text, link) => { bells.push({ to, title, link }); } });
stub('lib/mailer.js', { sendMail: async (m) => { const failed = m.to.filter(t => failFor.has(t)); mails.push({ ...m, ok: m.to.filter(t => !failFor.has(t)) }); return { sent: m.to.filter(t => !failFor.has(t)), failed }; }, resolveEncryption: () => 'NONE', resolveGraphOption: () => ({}), resolveEwsOption: () => ({}), buildReminderEmailLink: () => '', buildReminderEmailUrl: () => '' });
const inv = require('../lib/eventInvite'), { runEventInviteMail } = require('../jobs/eventInviteMail');
const at = (s) => new Date(`${s}:00+07:00`).getTime(), T0 = at('2027-01-05T08:00');
const M = (x = {}) => ({ id: 1, code: 'PH-1', title: 'Giao ban', room: 'A', startTime: '2027-01-05T14:00', endTime: '2027-01-05T15:00', status: 'PENDING', creator: 'an', creatorName: 'An', dept: 'KD', agenda: 'Nội dung', participants: ['binh', 'chau'], ...x });
const C = (x = {}) => ({ id: 9, code: 'XE-1', destination: 'HN → HP', startTime: '2027-01-05T14:00', endTime: '2027-01-05T18:00', status: 'PENDING', creator: 'an', creatorName: 'An', dept: 'KD', participants: ['binh'], ...x });
const reset = (m = [], c = []) => { DB.meetings = m; DB.carRegs = c; mails.length = bells.length = logs.length = 0; failFor = new Set(); cfg = { enabled: true }; };
const tick = async (now = T0) => { mails.length = bells.length = 0; await runEventInviteMail(now); return mails.map(m => [m.subject.replace(/^\[VPDT\] /, '').split(':')[0], m.ok.map(e => e.split('@')[0]).join()]); };
const eq = (a, b, m) => assertEqual(JSON.stringify(a), JSON.stringify(b), m);

(async () => {
  const runner = createRunner(), run = runner.run;
  await run('Danh sách người tham gia: bỏ trùng, bỏ người đặt, tài khoản khoá và tên lạ; người khoá đã có từ trước thì giữ', async () => {
    eq(inv.cleanParticipants(['binh', 'binh', 'an', 'khoa', 'la', 5, null], users, 'an'), ['binh'], 'lọc');
    eq(inv.cleanParticipants(['binh', 'khoa'], users, 'an', ['khoa']), ['binh', 'khoa'], 'giữ người cũ');
    eq(inv.cleanParticipants('binh', users, 'an'), [], 'không phải mảng');
  });
  await run('Phòng họp: vừa đặt là báo ngay (chờ duyệt) cho người đặt và người tham gia, chạy lại không gửi trùng', async () => {
    reset([M()]);
    eq(await tick(), [['Lịch họp (chờ duyệt)', 'an,binh,chau']], 'lần đầu');
    assert(mails[0].text.includes('14:00 ngày 05/01/2027') && mails[0].text.includes('Phòng: A') && mails[0].text.includes('Người tham gia: Bình, Châu'), mails[0].text);
    eq([bells.length, bells[0].link], [1, '/meeting'], 'chuông');
    eq(await tick(), [], 'lần hai');
  });
  await run('Phòng họp: duyệt thì báo người tham gia (người đặt đã có email duyệt sẵn), nhắc trước 15 phút cho tất cả đúng một lần', async () => {
    DB.meetings[0].status = 'APPROVED';
    eq(await tick(), [['Lịch họp đã được duyệt', 'binh,chau']], 'duyệt');
    eq(await tick(at('2027-01-05T13:44')), [], 'chưa tới 15 phút');
    eq(await tick(at('2027-01-05T13:45')), [['Sắp đến giờ họp', 'an,binh,chau']], 'nhắc');
    eq(await tick(at('2027-01-05T13:50')), [], 'không nhắc lại');
  });
  await run('Phòng họp: đổi giờ thì báo và nhắc theo giờ mới; sửa nội dung nhỏ không báo; thêm, bớt người báo đúng người', async () => {
    reset([M({ status: 'APPROVED' })]); await tick();
    Object.assign(DB.meetings[0], { startTime: '2027-01-05T16:00', endTime: '2027-01-05T17:00', status: 'PENDING' });
    eq(await tick(), [['Lịch họp thay đổi (chờ duyệt lại)', 'an,binh,chau']], 'đổi giờ');
    eq(await tick(at('2027-01-05T15:50')), [], 'chưa duyệt lại thì không nhắc');
    DB.meetings[0].status = 'APPROVED';
    eq(await tick(), [['Lịch họp đã được duyệt', 'binh,chau']], 'duyệt lại');
    Object.assign(DB.meetings[0], { agenda: 'khác', status: 'PENDING' }); eq(await tick(), [], 'sửa nội dung');
    DB.meetings[0].status = 'APPROVED'; eq(await tick(), [], 'duyệt lại khi giờ không đổi');
    DB.meetings[0].participants = ['chau', 'lai'];
    eq(await tick(), [['Lịch họp', 'lai'], ['Lịch họp', 'binh']], 'thêm bớt người');
    assert(mails[1].subject.includes('không cần tham gia'), mails[1].subject);
  });
  await run('Phòng họp: huỷ thì báo người tham gia và không nhắc; huỷ trước khi kịp báo thì im lặng', async () => {
    reset([M({ status: 'APPROVED' })]); await tick(); DB.meetings[0].status = 'CANCELLED';
    eq(await tick(), [['Lịch họp đã huỷ', 'binh,chau']], 'huỷ');
    eq(await tick(at('2027-01-05T13:50')), [], 'không nhắc');
    reset([M({ status: 'CANCELLED' })]); eq(await tick(), [], 'huỷ ngay');
  });
  await run('Lịch đặt trước bản 33.31: không báo lại từ đầu, chỉ nhắc trước giờ; lịch đã qua thì bỏ qua', async () => {
    const old = M({ status: 'APPROVED' }); delete old.participants; reset([old, M({ id: 2, startTime: '2027-01-04T14:00', status: 'APPROVED' })]);
    eq(await tick(), [], 'không báo');
    eq(await tick(at('2027-01-05T13:50')), [['Sắp đến giờ họp', 'an']], 'nhắc người đặt');
  });
  await run('Xe: chờ duyệt chưa báo; duyệt thì báo kèm biển số, lái xe; đổi xe thì báo; nhắc trước 30 phút kể cả khi tài xế đã nhận chuyến', async () => {
    reset([], [C()]); eq(await tick(), [], 'chờ duyệt');
    Object.assign(DB.carRegs[0], { status: 'APPROVED', assignedPlate: '30A-1', assignedVehicleType: 'Xe 7 chỗ', assignedDriverUsername: 'lai' });
    eq(await tick(), [['Lịch xe', 'binh']], 'duyệt');
    assert(mails[0].text.includes('Xe: Xe 7 chỗ, biển số 30A-1') && mails[0].text.includes('Lái xe: Lái'), mails[0].text);
    DB.carRegs[0].assignedPlate = '30A-2'; eq(await tick(), [['Lịch xe thay đổi', 'an,binh']], 'đổi xe');
    DB.carRegs[0].status = 'IN_PROGRESS';
    eq(await tick(at('2027-01-05T13:29')), [], 'chưa tới'); eq(await tick(at('2027-01-05T13:30')), [['Sắp đến giờ xe khởi hành', 'an,binh']], 'nhắc');
    DB.carRegs[0].status = 'CANCELLED'; eq(await tick(), [['Lịch xe đã huỷ', 'binh']], 'huỷ');
  });
  await run('Xe bị từ chối khi chưa báo ai thì không làm phiền người tham gia', async () => { reset([], [C({ status: 'REJECTED' })]); eq(await tick(), [], 'im'); });
  await run('Gửi lỗi: chỉ gửi lại cho người lỗi, tối đa 5 lần, chuông chỉ một lần', async () => {
    reset([M()]); failFor = new Set(['binh@x.vn']); await tick();
    eq(DB.meetings[0].invite.out.map(o => [o.to, o.tries]), [[['binh'], 1]], 'còn lại Bình');
    await tick(); eq([mails.length, bells.length], [1, 0], 'gửi lại, không chuông');
    for (let i = 0; i < 5; i++) await tick();
    eq(DB.meetings[0].invite.out, [], 'thôi sau 5 lần');
  });
  await run('Người tự tắt email của phân hệ vẫn có chuông; người chưa khai email được ghi vào nhật ký; tắt gửi email toàn hệ thống vẫn có chuông', async () => {
    reset([M({ participants: ['tat', 'nomail'] })]);
    eq(await tick(), [['Lịch họp (chờ duyệt)', 'an']], 'chỉ An'); eq(bells[0].to, ['an', 'tat', 'nomail'], 'chuông đủ');
    assert(logs.some(l => l.status === 'WARNING' && l.description.includes('chưa khai email: nomail')), JSON.stringify(logs));
    reset([M()]); cfg = { enabled: false }; await tick(); eq([mails.length, bells.length, DB.meetings[0].invite.out.length], [0, 1, 0], 'tắt email');
  });
  await run('Quyền xem: người tham gia khác phòng xem được lịch có tên mình, người ngoài thì không', async () => {
    const v = require('../lib/recordViewScope'), app = { users, deptViewScopeConfig: {}, carDeptWorkflows: {} };
    for (const [f, item] of [[v.filterMeetingsForUser, M()], [v.filterCarRegsForUser, C()]]) {
      eq([f([item], users[1], app).length, f([item], users[6], app).length], [1, 0], item.code);
    }
  });
  await run('Tạo lịch: máy chủ lọc người tham gia, không nhận dấu đã gửi do trình duyệt đưa lên', async () => {
    const { CREATE_MODULE_CONFIGS } = require('../lib/createValidation');
    const p = { ...M({ participants: ['binh', 'khoa', 'an'] }), invite: { last: { state: 'OK' } }, customData: {} };
    CREATE_MODULE_CONFIGS.meetings.extraValidate(p, [], { ...users[0], perms: { meetingBook: true } }, { users: [...users, U('d', 'D', 'HC', { perms: { meetingApprove: true } })], meetingRooms: [{ name: 'A' }], formTemplates: {} });
    eq([p.participants, p.invite], [['binh'], undefined], 'lọc');
  });
  runner.summary(); process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
