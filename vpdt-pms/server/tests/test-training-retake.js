// tests/test-training-retake.js — v33.88: không đạt bài test thì làm lại đến khi đạt; ghi điểm lần gần nhất, giữ các lần trước. Route THẬT, CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express');
const RealDate = Date; let now = new RealDate(2027, 2, 15, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
const goto = (d) => { const [y, m, day] = d.split('-').map(Number); now = new RealDate(y, m - 1, day, 10, 0).getTime(); };
const U = (username, perms = {}, o = {}) => ({ username, name: username.toUpperCase(), dept: 'Phòng IT', posType: 'HO', jobTitle: 'Nhân viên', perms, active: true, sessionVersion: 1, ...o });
const appData = {}, sent = [];
const nf = require.resolve('../lib/notifications'); require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (names, mod, title, message) => { sent.push({ names, title, message }); } }, children: [], paths: [] };
const w = require('./_attendanceBoardWorld')({ appData, collections: {} }), col = w.collections, store = require('../lib/recordStore'), data = require('../lib/appData');
const { HttpError } = require('../lib/httpErrors');
store.MIGRATED_COLLECTIONS = new Set(['hrProcesses', 'laborContracts', 'leaveRequests', 'itSupportTickets', 'shiftRoster']); store.getTrashItems = async () => []; store.getAllForCollectionCached = store.getAllForCollection;
store.createForCollection = store.createForCollectionSerialized = async (c, a, b) => { const rec = await (b || a)(structuredClone(col[c])); rec.id = 1 + Math.max(0, ...col[c].map(r => r.id)); col[c].push(rec); return structuredClone(rec); };
store.insertRecord = async (c, rec) => { (col[c] ||= []).push(structuredClone(rec)); return structuredClone(rec); };
store.renameFieldValueInCollection = async (c, fn) => { col[c] = (col[c] || []).map(x => fn(x)); };
store.deleteRecordForCollection = async (c, id, check) => { const r = col[c].find(x => x.id === id); if (!r) throw new HttpError(404, 'không có'); await check(structuredClone(r)); col[c] = col[c].filter(x => x !== r); };
data.getAllAppData = async () => structuredClone(appData);
let writes = []; const locked = data.withLockedAppDataValue; let fail = null, before = null; data.withLockedAppDataValue = async (k, fn) => { writes.push(k); if (fail?.(k)) throw new Error('mất kết nối'); return locked(k, fn); };
const lockedRec = store.withLockedRecordForCollection; store.withLockedRecordForCollection = async (c, id, fn) => { if (fail?.(c)) throw new Error('mất kết nối'); const r = await lockedRec(c, id, fn); await before?.(c, id); return r; };
const ot = require('./_overtimeStoreStub')([]), end = require('../lib/employmentEnd'), ep = require('../lib/employeeProfile'), payroll = require('../lib/payroll');
const app = express(); app.use(express.json()); app.use('/api/create', require('../routes/create')); app.use('/api/records', require('../routes/records')); app.use('/api/hr-profile', require('../routes/employeeProfile'));
let port; const api = async (u, method, url, body) => { w.user = structuredClone(appData.users.find(x => x.username === u)); const r = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const good = (r) => { assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body; };
const task = (taskId, o = {}) => ({ taskId, templateId: 100 + taskId, taskName: `Việc ${taskId}`, department: 'HR', stage: 'HANDOVER', isRequired: true, status: 'PENDING', ...o });
const off = (o = {}) => ({ id: 1, processType: 'OFFBOARDING', status: 'IN_PROGRESS', stage: 'HANDOVER', employeeUsername: 'nv', employeeName: 'NV', creator: 'hr', lastWorkingDate: '2027-03-20', tasks: [task(1)], history: [], ...o });
const hd = (o = {}) => ({ id: 1, code: 'HD1', employeeCode: 'BL1', employeeUsername: 'nv', status: 'ACTIVE', contractType: 'INDEFINITE', startDate: '2026-01-01', baseSalary: 22000000, history: [], ...o });
function reset(day = '2027-03-15', c = {}) {
  goto(day); sent.length = 0; ot.rows.length = 0;
  Object.assign(appData, { users: [U('nv'), U('nv2'), U('hr', { hrOnboardingManage: true, hrOffboardingManage: true, hrOffboardingProcessManage: true, hrOnboardingProcessManage: true, hrContractManage: true, hrProfileManage: true, hrSecondaryPositionManage: true, itManage: true, itSupportManage: true }), U('hr2', { hrProfileManage: true })],
    employeeProfiles: ['nv', 'nv2', 'hr'].map((u, i) => ({ ...ep.defaultProfile(`BL${i + 1}`), username: u, status: 'ACTIVE', dept: 'Phòng IT' })), depts: ['Phòng IT'], stores: [], jobTitles: ['Nhân viên', 'Trưởng phòng'], storeJobTitles: [], formTemplates: {}, hrTaskTemplates: [], publicHolidays: [], attendanceFlow: {}, employmentEndState: { since: '2027-03-01', oldTold: true } });
  for (const k of ['hrProcesses', 'laborContracts', 'leaveRequests', 'leaveBalances', 'attendanceRecords', 'shiftRoster', 'itSupportTickets', 'payrollPeriods']) col[k] = structuredClone(c[k] || []);
}
const user = (u = 'nv') => appData.users.find(x => x.username === u), prof = (c = 'BL1') => appData.employeeProfiles.find(p => p.employeeCode === c), pr = () => col.hrProcesses[0], ct = (id = 1) => col.laborContracts.find(c => c.id === id);
const state = () => [prof().status, ct()?.status, user().active, pr()?.endPlan?.state || ct()?.endPlan?.state].join(' '), done = (id = 1, o = {}) => api('hr', 'POST', '/records/hrProcesses/1/complete-task', { taskId: id, ...o });
const work = () => ({ leaveRequests: [{ id: 1, employeeCode: 'BL1', status: 'PENDING', fromDate: '2027-03-25', toDate: '2027-03-25', history: [] }], shiftRoster: ['2027-03-18', '2027-03-20', '2027-03-21'].map((workDate, i) => ({ id: i + 1, employeeCode: 'BL1', workDate, status: 'SCHEDULED', shiftCode: 'S' })) });
let ok = 0, bad = 0; const test = async (n, f) => { try { await f(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 9).join('\n')}`); } };
const eq = assert.deepStrictEqual, opt = (id, correct) => ({ id, text: `Đáp án ${id}`, correct }), Q = (id) => ({ id, text: `Câu ${id}`, type: 'SINGLE', points: 1, options: [opt(1, true), opt(2, false)], correctOptionIds: [1] }), ESSAY = { id: 9, text: 'Nêu ý kiến', type: 'ESSAY', points: 2 };
const world = (cls = {}, questions = [Q(1), Q(2)]) => {
  reset(); appData.users.push(U('gv', { trainingManage: true })); col.trainingTests = [{ id: 1, title: 'Vệ sinh', questions }, { id: 2, title: 'Đề mới', questions: [Q(1), Q(2)] }];
  col.trainingClasses = [{ id: 1, code: 'L1', title: 'Lớp', mode: 'ONLINE', testId: 1, passScore: 80, creator: 'gv', documentIds: [], testSecondsPerQuestion: 600, ...cls }]; col.trainingRegistrations = [{ id: 1, classId: 1, creator: 'nv', creatorName: 'NV', dept: 'Phòng IT', result: 'REGISTERED' }]; col.trainingTestSubmissions = [];
};
const reg = () => col.trainingRegistrations[0], sub = () => col.trainingTestSubmissions[0], start = (u = 'nv') => api(u, 'POST', '/records/trainingClasses/1/start-test', {}), tick = (m) => { now += m * 60000; };
const send = (picks, attempt, extra = []) => api('nv', 'POST', '/records/trainingClasses/1/submit-test', { ...(attempt ? { attempt } : {}), answers: [...picks.map((p, i) => ({ questionId: i + 1, selectedOptionIds: [p] })), ...extra] });
const no = async (p, re) => { const r = await p; eq(r.status, 409, JSON.stringify(r.body)); assert.match(r.body.error, re); };
(async () => {
  const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r)); port = server.address().port;
  await test('Không đạt thì làm lại đến khi đạt; điểm lần gần nhất, vẫn một bản ghi, giữ đủ các lần trước; đạt rồi thì thôi', async () => {
    world(); good(await start()); const first = reg().testStartedAt; tick(3); good(await send([1, 2], 1)); eq([reg().result, reg().score], ['FAILED', 50]);
    tick(60 * 24); good(await start()); assert.notStrictEqual(reg().testStartedAt, first); const second = reg().testStartedAt; tick(1); good(await start()); eq(reg().testStartedAt, second, 'thoát rồi mở lại không làm mới giờ'); tick(1); const r = good(await send([2, 2], 2)); eq([reg().result, reg().score, reg().timeFlag], ['FAILED', 0, null]); eq(r.submission.id, sub().id);
    good(await start()); tick(2); good(await send([1, 1], 3)); eq([reg().result, reg().score, sub().attempt, sub().percentage, sub().attempts.map(a => [a.no, a.percentage, a.result, a.answers.length])], ['PASSED', 100, 3, 100, [[1, 50, 'FAILED', 2], [2, 0, 'FAILED', 2]]]); eq(col.trainingTestSubmissions.length, 1);
    await no(send([1, 1], 4), /đã đạt/); const at = reg().testStartedAt; good(await start()); eq(reg().testStartedAt, at); eq(sub().attempt, 3);
  });
  await test('Bấm Nộp hai lần, mở hai nơi hoặc trang cũ: không tính thành một lần làm nữa', async () => {
    world(); await start(); good(await send([2, 2], 1)); await no(send([2, 2], 1), /đã được nộp/); await no(send([1, 1]), /đã được nộp/); await no(send([1, 1], 5), /đã được nộp/); eq([sub().attempt, reg().result], [undefined, 'FAILED']);
    await start(); const both = await Promise.all([send([2, 1], 2), send([2, 1], 2)]); eq(both.map(x => x.status).sort(), [200, 409]); eq(sub().attempts.length, 1);
  });
  await test('Làm lại không phải xem tài liệu mới thêm hay chờ lớp; không ghi được giờ thì đánh dấu; quá giờ lần trước không dính lần sau', async () => {
    for (const cls of [{ documentIds: [7] }, { mode: 'OFFLINE', sessionState: 'ONGOING' }]) { world(); good(await start()); good(await send([2, 2], 1)); Object.assign(col.trainingClasses[0], cls); good(await start()); good(await send([1, 1], 2)); eq(reg().result, 'PASSED'); }
    world(); good(await start()); good(await send([2, 2], 1)); tick(600); good(await send([1, 1], 2)); eq([reg().result, reg().timeFlag.kind], ['PASSED', 'NO_START']);
    world(); good(await start()); tick(60); good(await send([1, 1], 1)); eq(reg().timeFlag.kind, 'OVER'); good(await api('gv', 'POST', '/records/trainingRegistrations/1/review-time', { accept: false, reason: 'Quá lâu' })); eq(reg().result, 'FAILED'); good(await start()); tick(1); good(await send([1, 1], 2)); eq([reg().result, reg().timeFlag, sub().attempts[0].timeFlag.review.reason], ['PASSED', null, 'Quá lâu']);
  });
  await test('Bài có nghị luận: chờ chấm thì chưa làm lại; chấm không đạt thì làm lại, đăng ký về chờ kết quả rồi chấm tiếp được', async () => {
    world({}, [Q(1), Q(2), ESSAY]); const es = [{ questionId: 9, essayText: 'x' }], grade = (p) => api('gv', 'POST', `/records/trainingClasses/1/submissions/${sub().id}/grade-essay`, { essayGrades: [{ questionId: 9, pointsAwarded: p }] });
    await start(); good(await send([1, 1], 1, es)); await no(send([1, 1], 2, es), /chờ chấm/); good(await grade(0)); eq([reg().result, reg().score], ['FAILED', 50]); good(await start()); good(await send([1, 1], 2, es)); eq([reg().result, reg().score, sub().gradingStatus], ['REGISTERED', null, 'PENDING_ESSAY_GRADING']); good(await grade(2)); eq([reg().result, reg().score, sub().attempts[0].percentage], ['PASSED', 100, 50]);
  });
  await test('Giảng viên ghi tay kết quả, chưa đăng ký, đã bị đưa khỏi lớp: không làm được; đổi đề thì lần trước vẫn khoá sửa đề cũ', async () => {
    world(); reg().result = 'FAILED'; await no(send([1, 1], 1), /giảng viên ghi/); eq(col.trainingTestSubmissions.length, 0); world(); await start(); good(await send([2, 2], 1)); reg().result = 'CANCELLED'; eq((await send([1, 1], 2)).status, 403);
    world(); await start(); good(await send([2, 2], 1)); col.trainingClasses[0].testId = 2; await start(); good(await send([1, 1], 2)); eq([sub().testId, sub().attempts[0].testId], [2, 1]); const src = require('fs').readFileSync(require.resolve('../routes/records'), 'utf8'); assert(src.includes('(s.attempts || []).some(a => a.testId === itemId)'));
  });
  await test('Dữ liệu gửi xuống màn hình không kèm câu trả lời các lần trước; giữ câu trả lời 10 lần gần nhất', async () => {
    const { filterTrainingTestSubmissionsForUser: f } = require('../lib/recordViewScope'), ra = require('../lib/recordActions'); let s = { id: 1, username: 'nv', classId: 1, percentage: 1, answers: [1] }; for (let i = 0; i < 12; i++) s = ra.nextTrainingAttempt(s, { username: 'nv', classId: 1, percentage: i, answers: [{ questionId: i, isCorrect: true }] }, { result: 'FAILED' });
    eq([s.attempt, s.attempts.length, s.attempts.filter(a => a.answers).length, s.attempts[0].no], [13, 12, 10, 1]); for (const u of [U('nv'), U('gv', { trainingManage: true })]) { const x = f([s], u, { trainingClasses: [] })[0]; eq([x.attempts.length, x.attempts.some(a => a.answers), x.answers[0].questionId], [12, false, 11]); } assert(s.attempts[11].answers); eq(f([s], U('la'), { trainingClasses: [] }), []);
  });
  await test('Học viên không nhận được câu nào đúng, câu nào sai; người quản lý lớp vẫn thấy', async () => {
    const { filterTrainingTestSubmissionsForUser: f } = require('../lib/recordViewScope'); world(); await start(); let r = good(await send([1, 2], 1)); assert(!JSON.stringify(r).includes('isCorrect')); await start(); r = good(await send([1, 2], 2)); assert(!JSON.stringify(r).includes('isCorrect')); assert(!r.submission.attempts[0].answers);
    assert(sub().answers.every(a => 'isCorrect' in a)); assert(!JSON.stringify(f(col.trainingTestSubmissions, U('nv'), { trainingClasses: [] })).includes('isCorrect')); assert(JSON.stringify(f(col.trainingTestSubmissions, U('gv', { trainingManage: true }), { trainingClasses: [] })).includes('isCorrect'));
  });
  await test('Lỗi giữa lúc ghi bài và ghi đăng ký: mở lại là ghi bù đúng kết quả, không mất bài đạt', async () => {
    const broken = async (p) => { fail = (k) => k === 'trainingRegistrations'; try { eq((await p()).status, 500); } finally { fail = null; } };
    world(); await start(); await broken(() => send([1, 1], 1)); eq(reg().result, 'REGISTERED'); good(await start()); eq([reg().result, reg().score, reg().resultAttempt], ['PASSED', 100, 1]);
    world(); await start(); good(await send([2, 2], 1)); await start(); await broken(() => send([1, 1], 2)); eq(reg().result, 'FAILED'); await no(send([1, 1], 3), /đã đạt/); eq([reg().result, reg().score], ['PASSED', 100]);
    world({}, [Q(1), Q(2), ESSAY]); const es = [{ questionId: 9, essayText: 'x' }], grade = (p) => api('gv', 'POST', `/records/trainingClasses/1/submissions/${sub().id}/grade-essay`, { essayGrades: [{ questionId: 9, pointsAwarded: p }] });
    await start(); good(await send([1, 1], 1, es)); good(await grade(0)); await start(); await broken(() => send([1, 1], 2, es)); eq(reg().result, 'FAILED'); good(await grade(2)); eq([reg().result, reg().score, reg().resultAttempt], ['PASSED', 100, 2]);
    world(); await start(); tick(60); good(await send([1, 1], 1)); good(await api('gv', 'POST', '/records/trainingRegistrations/1/review-time', { accept: false, reason: 'x' })); good(await start()); eq(reg().result, 'FAILED', 'quyết định không công nhận không bị ghi đè');
  });
  await test('Nhờ ghi bù thì không bắt đầu tính giờ; bấm làm lại thật thì vừa ghi bù vừa tính giờ; giảng viên đã ghi tay thì không ghi đè', async () => {
    const fix = () => api('nv', 'POST', '/records/trainingClasses/1/start-test', { fixOnly: true }), broken = async (p) => { fail = (k) => k === 'trainingRegistrations'; try { await p(); } finally { fail = null; } };
    world(); await start(); good(await send([2, 2], 1)); const at = reg().testStartedAt; tick(9); good(await fix()); eq([reg().testStartedAt, reg().testStartedAttempt], [at, 1]); good(await start()); await broken(() => send([2, 2], 2)); tick(60 * 24); good(await start()); eq([reg().result, reg().resultAttempt, reg().testStartedAttempt], ['FAILED', 2, 3]); tick(2); good(await send([1, 1], 3)); eq([reg().result, reg().timeFlag], ['PASSED', null]);
    world({}, [Q(1), Q(2), ESSAY]); const es = [{ questionId: 9, essayText: 'x' }], grade = (p) => api('gv', 'POST', `/records/trainingClasses/1/submissions/${sub().id}/grade-essay`, { essayGrades: [{ questionId: 9, pointsAwarded: p }] }); await start(); good(await send([1, 1], 1, es)); good(await grade(0)); await start(); good(await send([1, 1], 2, es));
    for (const result of ['PASSED', 'FAILED']) { Object.assign(reg(), { result, score: 90, gradedManually: true }); await no(grade(0), /đã có kết quả/); eq([reg().result, reg().score, sub().gradingStatus], [result, 90, 'PENDING_ESSAY_GRADING']); }
  });
  await test('Một lần không ghi được giờ, hoặc bài cũ không có giờ: lần sau không bị báo quá giờ oan', async () => {
    world(); await start(); tick(1); good(await send([2, 2], 1)); tick(5); good(await send([2, 2], 2)); eq(reg().timeFlag.kind, 'NO_START'); tick(60 * 48); good(await start()); tick(2); good(await send([1, 1], 3)); eq([reg().result, reg().timeFlag], ['PASSED', null]);
    world(); Object.assign(reg(), { result: 'FAILED', score: 50, testStartedAt: new Date(now - 864e5).toISOString() }); col.trainingTestSubmissions = [{ id: 5, testId: 1, classId: 1, username: 'nv', percentage: 50, passed: false, gradingStatus: 'COMPLETE', answers: [] }]; good(await start()); tick(2); good(await send([1, 1], 2)); eq([reg().result, reg().timeFlag], ['PASSED', null]);
  });
  server.close(); console.log(`==== ${ok} passed, ${bad} failed ====`); process.exit(bad ? 1 : 0);
})();
