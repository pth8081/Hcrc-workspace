// tests/test-training-remove-learner.js — v33.75: loại học viên đăng ký nhầm, khoá lớp theo danh sách, đăng ký lại bị chặn. Route THẬT, kho dữ liệu giả.
'use strict';
const path = require('path'), http = require('http'), express = require('express'), { createRunner, assert, assertEqual } = require('./testHarness');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
const u = (username, name, perms = {}) => ({ username, name, dept: 'Siêu thị Mẫu', perms, active: true });
const U = [u('ql', 'Quản Lý', { trainingManage: true }), u('gv', 'Giảng Viên', { trainingInstruct: true }), u('n1', 'Một'), u('n2', 'Hai'), u('n3', 'Ba'), u('n4', 'Bốn')], copy = (x) => JSON.parse(JSON.stringify(x));
(async () => {
  const DB = { trainingClasses: [], trainingRegistrations: [], onboardingPaths: [] }, bells = [], locks = [], run = createRunner(); let id = 100;
  stub('lib/recordStore', {
    getAllForCollection: async (c) => copy(DB[c] || []), withAppLock: async (k, fn) => { locks.push(k); return fn(); },
    insertRecord: async (c, r) => { const x = { ...copy(r), id: ++id }; DB[c].push(x); return copy(x); },
    withLockedRecordForCollection: async (c, i, fn) => { const k = DB[c].findIndex(x => x.id === i); const next = await fn(copy(DB[c][k])); DB[c][k] = copy(next); return copy(next); }
  });
  stub('lib/notifications', { notifyUsers: async (to, type, title, text, link) => { bells.push({ to, title, text, link }); } });
  stub('lib/auth', { requireAuth: (q, r, n) => { q.freshUser = U.find(x => x.username === q.get('x-user')); q.user = q.freshUser; q.allUsers = U; n(); }, blockIfMustChangePassword: (q, r, n) => n() });
  const app = express(); app.use(express.json()); app.use('/api/records', require('../routes/records')); const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const post = async (who, url, body = {}) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/records${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': who }, body: JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  const { validateAndPrepareCreate } = require('../lib/createValidation');
  const selfReg = (who, extra = {}) => { try { return validateAndPrepareCreate('trainingRegistrations', { classId: 1, ...extra }, U.find(x => x.username === who), copy(DB.trainingRegistrations), { trainingClasses: copy(DB.trainingClasses) }, []); } catch (e) { return { status: e.status, error: e.message }; } };
  const reset = (cls = {}, regs = {}) => { DB.trainingClasses = [{ id: 1, code: 'LH-001', title: 'Tư duy dịch vụ', status: 'OPEN', mode: 'ONLINE', capacity: 0, instructorUsername: 'gv', creator: 'ql', inviteList: [], ...cls }]; DB.trainingRegistrations = ['n1', 'n2', 'n3'].map((x, i) => ({ id: i + 1, classId: 1, classCode: 'LH-001', className: 'Tư duy dịch vụ', creator: x, creatorName: x, result: 'REGISTERED', score: null, pendingCancellation: null, ...(regs[x] || {}) })); bells.length = 0; };
  const cls = () => DB.trainingClasses[0], reg = (x) => DB.trainingRegistrations.find(r => r.creator === x);

  await run.run('Quyền: chỉ người quản lý đào tạo; giảng viên, học viên không loại được; phải có lý do; không tự loại mình', async () => {
    reset(); for (const w of ['gv', 'n1']) assertEqual((await post(w, '/trainingRegistrations/2/remove', { reason: 'x' })).status, 403); assertEqual((await post('ql', '/trainingRegistrations/2/remove', { reason: '  ' })).status, 400); assertEqual((await post('ql', '/trainingRegistrations/99/remove', { reason: 'x' })).status, 404);
    DB.trainingRegistrations.push({ id: 9, classId: 1, creator: 'ql', result: 'REGISTERED' }); assertEqual((await post('ql', '/trainingRegistrations/9/remove', { reason: 'x' })).status, 403); assertEqual(reg('n2').result, 'REGISTERED'); assertEqual(bells.length, 0);
  });
  await run.run('Loại xong: rời lớp, giữ lịch sử và kết quả cũ, học viên nhận thông báo; cùng khoá lớp; loại lần hai báo lỗi', async () => {
    reset({}, { n2: { result: 'FAILED', score: 20, pendingCancellation: { reason: 'y' } } }); locks.length = 0; const r = await post('ql', '/trainingRegistrations/2/remove', { reason: 'Đăng ký nhầm lớp', block: true }); assertEqual(r.status, 200, r.error); assertEqual(locks.join(), 'training_registration:1');
    assertEqual([r.item.result, r.item.pendingCancellation, r.item.removed.prevResult, r.item.removed.prevScore, r.item.removed.byName, r.item.removed.block].join(), 'CANCELLED,,FAILED,20,Quản Lý,true'); assertEqual(bells[0].to.join(), 'n2'); assert(bells[0].text.includes('Đăng ký nhầm lớp') && bells[0].text.includes('Tư duy dịch vụ')); assertEqual(bells[0].link, '/tab/internal');
    assertEqual((await post('ql', '/trainingRegistrations/2/remove', { reason: 'x' })).status, 409);
  });
  await run.run('Đã hoàn thành thì không loại được', async () => { reset({}, { n1: { result: 'PASSED', score: 100 } }); assertEqual((await post('ql', '/trainingRegistrations/1/remove', { reason: 'x' })).status, 409); assertEqual(reg('n1').result, 'PASSED'); });
  await run.run('Chặn đăng ký lại: có tích thì chặn kể cả lớp mở; không tích thì đăng ký lại được; quản lý thêm lại được', async () => {
    reset(); await post('ql', '/trainingRegistrations/2/remove', { reason: 'nhầm', block: true }); assertEqual(selfReg('n2').status, 403); assert(selfReg('n4').result === 'REGISTERED');
    await post('ql', '/trainingRegistrations/3/remove', { reason: 'nhầm' }); assertEqual(selfReg('n3').result, 'REGISTERED'); assertEqual(selfReg('n4', { removed: { block: true } }).removed, undefined, 'không nhận từ trình duyệt');
    const back = await post('ql', '/trainingClasses/1/bulk-register', { usernames: ['n2'] }); assertEqual(back.added.length, 1); reg('n2'); DB.trainingRegistrations.at(-1).result = 'CANCELLED'; assertEqual(selfReg('n2').result, 'REGISTERED', 'tự huỷ sau khi được thêm lại thì không còn bị chặn');
  });
  await run.run('Lớp có danh sách: loại thì bỏ tên khỏi danh sách; còn đúng một người thì danh sách không về rỗng', async () => {
    reset({ inviteList: ['n1', 'n2'] }); const r = await post('ql', '/trainingRegistrations/2/remove', { reason: 'x', block: true }); assertEqual(r.cls.inviteList.join(), 'n1'); await post('ql', '/trainingRegistrations/1/remove', { reason: 'x', block: true }); assertEqual(cls().inviteList.join(), 'n1'); for (const w of ['n1', 'n2', 'n4']) assertEqual(selfReg(w).status, 403, w);
    reset({ inviteList: ['n1', 'n2'] }); await post('ql', '/trainingRegistrations/2/remove', { reason: 'x' }); assertEqual(cls().inviteList.join(), 'n1,n2');
  });
  await run.run('Khoá lớp theo danh sách khi thêm học viên: gồm người đang ở lớp; người ngoài bị chặn; không tích thì lớp vẫn mở', async () => {
    reset(); let r = await post('gv', '/trainingClasses/1/bulk-register', { usernames: ['n4'] }); assertEqual([r.added.length, r.cls, cls().inviteList.length].join(), '1,,0'); reset(); r = await post('gv', '/trainingClasses/1/bulk-register', { usernames: ['n4'], restrict: true });
    assertEqual(r.cls.inviteList.join(), 'n1,n2,n3,n4'); U.push(u('n5', 'Năm')); assertEqual(selfReg('n5').status, 403); r = await post('gv', '/trainingClasses/1/bulk-register', { usernames: ['n5'] }); assert(r.cls.inviteList.includes('n5'), 'lớp đã có danh sách thì người thêm sau vào luôn');
    reset(); r = await post('ql', '/trainingClasses/1/bulk-register', { usernames: [], restrict: true }); assertEqual([r.added.length, r.cls.inviteList.join('-')].join(), '0,n1-n2-n3', 'lớp cũ: chỉ khoá, không thêm ai'); DB.trainingRegistrations = []; DB.trainingClasses[0].inviteList = []; assertEqual((await post('ql', '/trainingClasses/1/bulk-register', { usernames: [], restrict: true })).status, 400); assertEqual((await post('n1', '/trainingClasses/1/bulk-register', { usernames: [], restrict: true })).status, 403);
  });
  await run.run('Giảng viên không thêm lại được người bị quản lý chặn; quản lý thì được', async () => {
    reset(); await post('ql', '/trainingRegistrations/2/remove', { reason: 'x', block: true }); const r = await post('gv', '/trainingClasses/1/bulk-register', { usernames: ['n2'] }); assertEqual([r.added.length, r.skipped[0].reason].join(), '0,REMOVED'); assertEqual((await post('ql', '/trainingClasses/1/bulk-register', { usernames: ['n2'] })).added.length, 1);
  });
  await run.run('Đã thi trượt, bị loại rồi vào lại: giữ kết quả trượt, không kẹt Đang học; lớp không có bài test thì học lại từ đầu', async () => {
    reset({ testId: 9 }, { n2: { result: 'FAILED', score: 20 } }); await post('ql', '/trainingRegistrations/2/remove', { reason: 'x' }); const s = selfReg('n2'); assertEqual([s.result, s.score].join(), 'FAILED,20'); const r = await post('ql', '/trainingClasses/1/bulk-register', { usernames: ['n2'] }); assertEqual([r.added[0].result, r.added[0].score].join(), 'FAILED,20');
    reset({}, { n2: { result: 'FAILED', score: 20 } }); await post('ql', '/trainingRegistrations/2/remove', { reason: 'x' }); assertEqual((await post('ql', '/trainingClasses/1/bulk-register', { usernames: ['n2'] })).added[0].result, 'REGISTERED');
  });
  await run.run('Bài tự luận đang chờ chấm của người đã bị loại: không lưu điểm; thêm lại thì chấm được', async () => {
    reset({ testId: 7, passScore: 50 }); DB.trainingTests = [{ id: 7, questions: [{ id: 1, type: 'ESSAY', points: 10 }] }]; DB.trainingTestSubmissions = [{ id: 1, classId: 1, testId: 7, username: 'n2', answers: [{ questionId: 1, type: 'ESSAY', text: 'a', pendingEssay: true }], gradingStatus: 'PENDING_ESSAY_GRADING', score: 0, totalPoints: 10 }];
    const grade = () => post('gv', '/trainingClasses/1/submissions/1/grade-essay', { essayGrades: [{ questionId: 1, pointsAwarded: 8 }] }); await post('ql', '/trainingRegistrations/2/remove', { reason: 'x' }); assertEqual((await grade()).status, 409); assertEqual(DB.trainingTestSubmissions[0].gradingStatus, 'PENDING_ESSAY_GRADING');
    await post('ql', '/trainingClasses/1/bulk-register', { usernames: ['n2'] }); const r = await grade(); assertEqual([r.status, r.registration?.result].join(), '200,PASSED', r.error);
  });
  await run.run('Sửa lớp mở từ trước không ghi đè danh sách người khác vừa khoá', async () => {
    const { editTrainingClass } = require('../lib/recordActions'), c = () => ({ id: 1, category: 'x', title: 'T', mode: 'ONLINE', startTime: '2026-12-01T08:00', inviteList: ['n1', 'n2'], creator: 'ql' }), edit = (b) => { try { return editTrainingClass({ category: 'x', title: 'T2', startTime: '2026-12-01T08:00', ...b }, U[0], c(), [], U, []); } catch (e) { return { status: e.status, error: e.message }; } };
    assertEqual((edit({}).inviteList || []).join(), 'n1,n2', JSON.stringify(edit({}))); assertEqual(edit({ inviteList: [], inviteListBase: [] }).status, 409); assertEqual(edit({ inviteList: ['n1'], inviteListBase: ['n2', 'n1'] }).inviteList.join(), 'n1');
  });
  await run.run('Danh sách mời hơn 500 người không bị cắt', async () => { const l = Array.from({ length: 900 }, (_, i) => `x${i}`); assertEqual(require('../lib/createValidation').normalizeInviteList(l).length, 900); });
  run.summary?.(); server.close(); process.exit(run.failed ? 1 : process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
