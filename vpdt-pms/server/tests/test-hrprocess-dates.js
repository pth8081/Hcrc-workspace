// tests/test-hrprocess-dates.js — v33.49: sửa ngày vào làm/nghỉ việc thì hạn các việc, ngày dự kiến và hợp đồng thử việc nháp đi theo. Logic và route THẬT, CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), http = require('http'), express = require('express'), path = require('path'), eq = assert.strictEqual, same = assert.deepStrictEqual;
const stub = (rel, exports) => { const full = require.resolve(path.join(__dirname, '..', rel)); require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] }; };
const { HttpError } = require('../lib/httpErrors'), D = require('../lib/hrProcessDates'), templates = require('../defaults').hrTaskTemplates || require('../defaults').DEFAULTS?.hrTaskTemplates;
const HR = { username: 'hr1', name: 'Nhân Sự Một', perms: { hrOnboardingManage: true, hrOffboardingManage: true, hrContractManage: true }, active: true }, USERS = [HR];
const tasksOf = (type, anchor, done = []) => templates.filter(t => t.processType === type).map((t, i) => ({ taskId: i + 1, templateId: t.id, taskName: t.taskName, stage: t.stage, isRequired: t.isRequired, dueDate: D.addDays(anchor, t.dueDaysOffset), status: done.includes(t.id) ? 'DONE' : 'PENDING' }));
const onb = (o = {}) => ({ id: 1, processType: 'ONBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeCode: 'BL3912', fullName: 'Nhân Viên Mẫu', employeePosType: 'HO', employeeDept: 'Phòng Vận Hành', employeeJobTitle: 'Quản lý khu vực', email: '', phone: '0900000001', startDate: '2026-01-11', targetEndDate: '2026-03-12', tasks: tasksOf('ONBOARDING', '2026-01-11', [1, 3]), history: [], ...o });
const off = (o = {}) => ({ id: 2, processType: 'OFFBOARDING', status: 'IN_PROGRESS', creator: 'hr1', employeeUsername: 'kd1', fullName: 'Người Nghỉ', employeeDept: 'Phòng Vận Hành', lastWorkingDate: '2027-02-01', targetEndDate: '2027-02-01', reason: '', note: '', tasks: tasksOf('OFFBOARDING', '2027-02-01'), history: [], ...o });
const STORE = { hrProcesses: [], laborContracts: [] }; let PROFILES = [];
stub('lib/recordStore', { MIGRATED_COLLECTIONS: new Set(['hrProcesses', 'laborContracts']), getAllForCollection: async (c) => structuredClone(STORE[c] || []), getAllForCollectionCached: async (c) => structuredClone(STORE[c] || []), withLockedRecordForCollection: async (c, id, fn) => { const i = STORE[c].findIndex(x => x.id === id); if (i < 0) throw new HttpError(404, 'Không tìm thấy hồ sơ'); STORE[c][i] = await fn(structuredClone(STORE[c][i])); return structuredClone(STORE[c][i]); } });
stub('lib/auth', { requireAuth: (req, res, next) => { req.user = req.freshUser = HR; req.allUsers = USERS; next(); }, blockIfMustChangePassword: (req, res, next) => next() });
stub('lib/appData', { getAppDataValue: async (k) => (k === 'users' ? USERS : k === 'employeeProfiles' ? PROFILES : null), getAllAppData: async () => ({ users: USERS, depts: ['Phòng Vận Hành'], stores: [], jobTitles: [], storeJobTitles: [], hrTaskTemplates: templates }), withLockedAppDataValue: async (k, fn) => { if (k !== 'employeeProfiles') return fn([]); const r = await fn(PROFILES); if (Array.isArray(r)) PROFILES = r; return PROFILES; } });
stub('lib/systemLogStore', { insertSystemLog: async () => {}, querySystemLogs: async () => ({ items: [], total: 0 }) });
let ok = 0, bad = 0; const test = async (n, fn) => { STORE.hrProcesses = [onb(), off()]; STORE.laborContracts = []; PROFILES = []; try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 10).join('\n')}`); } };
(async () => {
  const app = express(); app.use(express.json()); app.use('/api/records', require('../routes/records')); const server = http.createServer(app); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const edit = async (id, body) => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/records/hrProcesses/${id}/edit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const proc = (id) => STORE.hrProcesses.find(p => p.id === id), due = (p, tpl) => p.tasks.find(t => t.templateId === tpl).dueDate, contract = (o = {}) => { STORE.laborContracts = [{ id: 7, code: 'HDTV-01', employeeCode: 'BL3912', hrProcessId: 1, contractType: 'PROBATION', status: 'DRAFT', startDate: '2026-01-11', endDate: '2026-03-12', history: [], ...o }]; };
  await test('Đổi ngày vào làm: việc chưa làm dời đúng số ngày so với ngày mới, việc đã xong giữ nguyên, dự kiến = ngày mới + 60', async () => {
    const r = await edit(1, { startDate: '2027-01-11' }); eq(r.status, 200, JSON.stringify(r)); eq(r.datesMoved, true); const p = proc(1); same([p.startDate, p.targetEndDate, p.taskAnchorDate], ['2027-01-11', '2027-03-12', '2027-01-11']);
    same([due(p, 1), due(p, 3)], ['2026-01-04', '2026-01-08'], 'đã xong thì giữ'); same([due(p, 4), due(p, 7), due(p, 13), due(p, 15)], ['2027-01-08', '2027-01-11', '2027-02-10', '2027-03-12']); assert.match(p.history.at(-1).detail, /Tính lại hạn 13 việc chưa làm, dự kiến hết thử việc 12\/03\/2027/);
    eq((await edit(1, { startDate: '2027-01-11' })).status, 400, 'lưu lại lần nữa: không còn gì đổi'); await edit(1, { startDate: '2027-01-15' }); eq(due(proc(1), 7), '2027-01-15');
  });
  await test('Hồ sơ đã sửa ngày từ trước bản này (hạn còn theo năm cũ): bấm Lưu lại không đổi gì vẫn được tính lại, một lần', async () => {
    STORE.hrProcesses[0] = onb({ startDate: '2027-01-11' }); contract({ startDate: '2027-01-11' }); const r = await edit(1, { startDate: '2027-01-11', fullName: 'Nhân Viên Mẫu' }); eq(r.status, 200); same([proc(1).targetEndDate, due(proc(1), 7)], ['2027-03-12', '2027-01-11']);
    same([STORE.laborContracts[0].startDate, STORE.laborContracts[0].endDate], ['2027-01-11', '2027-03-12'], 'hợp đồng nháp có ngày kết thúc trước ngày bắt đầu cũng được sửa'); assert.match(r.contractNote, /HDTV-01 đã đổi theo: 11\/01\/2027 đến 12\/03\/2027/); eq((await edit(1, { startDate: '2027-01-11' })).status, 400);
  });
  await test('Sửa thứ khác khi ngày đang đúng thì không đụng tới hạn và hợp đồng; mẫu việc đã đổi số ngày cũng không bị dời nhầm', async () => {
    contract(); const was = JSON.stringify(proc(1).tasks), r = await edit(1, { phone: '0900000002' }); same([r.status, r.datesMoved, r.contractNote, JSON.stringify(proc(1).tasks)], [200, false, null, was]); eq(STORE.laborContracts[0].history.length, 0);
    const p = onb(), shifted = templates.map((t, i) => ({ ...t, dueDaysOffset: t.dueDaysOffset + (i === 4 ? 2 : 0) })); eq(D.reschedule(p, shifted, p.startDate), null); eq(JSON.stringify(p.tasks), was); const q = onb({ startDate: '2026-02-11' }); eq(D.reschedule(q, shifted, '2026-01-11').days, 31, 'đổi ngày thì vẫn dời đúng số ngày');
  });
  await test('Hợp đồng nháp giữ thời hạn riêng Nhân Sự đã đặt; hợp đồng đã có hiệu lực thì không đổi, chỉ nhắc', async () => {
    contract({ endDate: '2026-02-10' }); await edit(1, { startDate: '2027-01-11' }); same([STORE.laborContracts[0].startDate, STORE.laborContracts[0].endDate], ['2027-01-11', '2027-02-10'], 'thử việc 30 ngày'); eq(STORE.laborContracts[0].history.length, 1);
    contract({ status: 'ACTIVE' }); const r = await edit(1, { startDate: '2027-01-20' }); assert.match(r.contractNote, /đã có hiệu lực nên không tự đổi/); eq(STORE.laborContracts[0].startDate, '2026-01-11'); contract({ contractType: 'FIXED_TERM' }); eq((await edit(1, { startDate: '2027-01-21' })).contractNote, null);
  });
  await test('Offboarding: đổi ngày nghỉ việc thì hạn đi theo, không đụng hợp đồng; quy trình không có việc nào vẫn đổi được ngày', async () => {
    const r = await edit(2, { lastWorkingDate: '2027-02-15' }); eq(r.status, 200); const p = proc(2); same([p.targetEndDate, due(p, 16), due(p, 18), r.contractNote], ['2027-02-15', '2027-02-01', '2027-02-10', null]);
    STORE.hrProcesses[0] = onb({ tasks: [] }); await edit(1, { startDate: '2027-01-11' }); eq(proc(1).targetEndDate, '2027-03-12'); STORE.hrProcesses[0] = onb({ tasks: undefined, startDate: '2026-01-01', targetEndDate: '2026-03-02' }); eq((await edit(1, { startDate: '2026-01-01' })).status, 400);
  });
  await test('Việc job đã ghi QUÁ HẠN: hạn mới chưa tới thì về chưa làm (job nhắc lại được), hạn mới vẫn đã qua thì giữ', async () => {
    const day = (n) => { const d = new Date(Date.now() + n * 86400000); return D.addDays(d.toISOString().slice(0, 10), 0); }, late = (a) => tasksOf('ONBOARDING', a, [1, 3]).map(t => ({ ...t, status: t.status === 'DONE' ? 'DONE' : 'OVERDUE' }));
    STORE.hrProcesses[0] = onb({ tasks: late('2026-01-11') }); const r = await edit(1, { startDate: day(40) }); eq(r.status, 200); eq(proc(1).tasks.filter(t => t.status === 'OVERDUE').length, 0); eq(proc(1).tasks.filter(t => t.status === 'DONE').length, 2); assert.match(proc(1).history.at(-1).detail, /bỏ báo quá hạn 13 việc/);
    const past = onb({ tasks: late('2026-01-11'), startDate: '2026-01-12' }); D.reschedule(past, templates, '2026-01-11'); eq(past.tasks.filter(t => t.status === 'OVERDUE').length, 13);
    const stuck = onb({ tasks: late(day(40)), startDate: day(40), targetEndDate: D.addDays(day(40), 60) }); eq(D.reschedule(stuck, templates, day(40)).reopened, 13, 'ngày đã đúng nhưng kẹt nhãn quá hạn: bấm Lưu là gỡ');
  });
  await test('Mẫu việc đã đổi số ngày: hồ sơ sai từ trước vẫn tính lại được, cả Offboarding', async () => {
    const t13 = templates.find(t => t.id === 13), old = t13.dueDaysOffset; t13.dueDaysOffset = 25; try { STORE.hrProcesses[0] = onb({ startDate: '2027-01-11' }); eq((await edit(1, { startDate: '2027-01-11' })).status, 200); same([proc(1).targetEndDate, due(proc(1), 7)], ['2027-03-12', '2027-01-11']); } finally { t13.dueDaysOffset = old; }
    const o = off({ lastWorkingDate: '2027-01-20', targetEndDate: '2027-01-20', tasks: tasksOf('OFFBOARDING', '2026-01-11') }), tpl = templates.map(t => ({ ...t, dueDaysOffset: t.dueDaysOffset + (t.id === 18 ? 3 : 0) })); D.reschedule(o, tpl, '2027-01-11'); eq(due(o, 16), D.addDays('2027-01-20', templates.find(t => t.id === 16).dueDaysOffset));
  });
  await test('Ngày sai dạng bị chặn, không làm hỏng ngày gốc; ngày gốc hỏng sẵn thì suy lại được; file Excel nhận ngày kiểu Việt Nam', async () => {
    for (const d of ['12027-01-11', '2027-1-5', '01/02/2027', '2027-02-30', '']) eq((await edit(1, { startDate: d })).status, 400, d); eq((await edit(2, { lastWorkingDate: '12027-01-11' })).status, 400); eq(proc(1).taskAnchorDate, undefined);
    STORE.hrProcesses[0] = onb({ taskAnchorDate: '12027-01-11' }); eq((await edit(1, { startDate: '2027-01-11' })).status, 200); eq(due(proc(1), 7), '2027-01-11');
  });
  await test('Hợp đồng nháp: Nhân Sự đã tự sửa ngày kết thúc đúng thì giữ, lệch cả năm thì về 60 ngày; người không quản lý hợp đồng không thấy mã và ngày', async () => {
    contract({ endDate: '2027-03-12' }); await edit(1, { startDate: '2027-01-11' }); same([STORE.laborContracts[0].startDate, STORE.laborContracts[0].endDate], ['2027-01-11', '2027-03-12']);
    contract({ endDate: '2027-03-20' }); await edit(1, { startDate: '2027-01-12' }); eq(STORE.laborContracts[0].endDate, '2027-03-13');
    HR.perms.hrContractManage = false; try { const r = await edit(1, { startDate: '2027-01-13' }); assert.match(r.contractNote, /đã đổi theo ngày mới/); assert(!/HDTV|\d{2}\/\d{2}/.test(r.contractNote)); eq(STORE.laborContracts[0].startDate, '2027-01-13'); } finally { HR.perms.hrContractManage = true; }
  });
  server.close(); console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
