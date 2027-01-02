// routes/attendanceBoard.js — "Bảng Công & Giải Trình" (Công & Phép) + màn Kết Nối Máy Chấm Công. Mount ở /api/attendance-board.
// 3 phạm vi xem: self = của mình; approve = người mình duyệt theo Quy Trình Duyệt (lib/attendanceFlow.js); manage = toàn công ty.
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { requireApprovalGrant } = require('../lib/approvalAuth');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { deleteRecordById, getAllForCollection, createForCollection, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const { queryRoster } = require('../lib/rosterStore');
const { queryAttendance, getAttendanceRecord } = require('../lib/attendanceStore');
const drafts = require('../lib/explainDraftStore');
const leaveTypes = require('../lib/leaveTypes');
const { getSourceConfig, sanitizeSourceConfig, buildSourceConfig, saveSourceConfig, fetchPunches } = require('../lib/attendanceSource');
const { runAttendanceSync, STATE_KEY, buildPlaceByCode } = require('../jobs/attendanceClockSync');
const { queryPunches, listPunchCodes, getPunchStats, MAX_CODES } = require('../lib/attendancePunchStore');
const { ARCHIVE_STATE_KEY } = require('../jobs/attendancePunchArchive');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { findProfileByUsername } = require('../lib/employeeProfile');
const { withAccounts, hasClockCode } = require('../lib/workIdentity');
const { resolveProfileDisplayName } = require('../lib/employeeProfile');
const { findLockedPayrollPeriodForDate, findLockedPayrollPeriodInRange } = require('../lib/payroll');
const { touchDays } = require('../lib/leaveEffects');
const { insertSystemLog } = require('../lib/systemLogStore');
const { notifyUsers } = require('../lib/notifications');
const flow = require('../lib/attendanceFlow');
const gap = require('../lib/flowApproverGap');
const attendance = require('../lib/attendance');
const infoRequest = require('../lib/infoRequest');
const board = require('../lib/attendanceBoard');
const { warnSelfEdit, ALERTS_KEY } = require('../lib/attendanceSelfEdit');
const { buildMultiSheetWorkbook } = require('../lib/adminExport');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 62;
const isDate = (s) => DATE_RE.test(s) && attendance.localDateStr(new Date(`${s}T00:00:00`)) === s;
const canManage = (user) => !!(user?.perms?.admin || user?.perms?.hrAttendanceManage) && hasModuleAccessServer(user, 'hrAttendanceManageTab');
const isAdmin = (user) => !!user?.perms?.admin;

router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendance')) return res.status(403).json({ error: 'Module Công & Phép đã bị khoá cho tài khoản của bạn' });
  next();
});

function log(req, actionType, targetObject, description) {
  insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType, targetObject, description, status: 'SUCCESS' })
    .catch(e => console.error('Lỗi ghi nhật ký hệ thống (Công & Phép):', e.message));
}

async function loadPeople(req) {
  const [profiles, hrProcesses] = await Promise.all([getAppDataValue('employeeProfiles'), getAllForCollection('hrProcesses')]);
  const users = req.allUsers || [];
  const userByName = new Map(users.map(u => [u.username, u]));
  const processById = new Map(hrProcesses.map(p => [p.id, p]));
  return { profiles: withAccounts(profiles || [], users), hrProcesses, users, userByName, processById }; // kèm tài khoản chưa liên kết hồ sơ
}
// Đợt nghỉ dài ngày ghi trên hồ sơ. Ngày gõ sai dạng, hoặc đợt cũ đã qua mà hồ sơ vẫn đang nghỉ: coi như chưa biết từ ngày nào.
function leaveSpan(p) {
  const [from, to] = [p.currentWorkStatusFrom, p.currentWorkStatusTo].map(v => String(v || '').trim().slice(0, 10)), ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d);
  return ok(from) && (!to || (ok(to) && to >= attendance.localDateStr(new Date()))) ? { from, to } : {};
}
// own: màn của chính người đó hoặc đơn họ đã gửi. Danh sách chung thì người dùng mã tạm TK- (không có trên máy chấm công) không bị tính vắng.
function toEmployee(p, people, own = false) {
  const proc = people.processById.get(p.processId);
  const user = people.userByName.get(p.username);
  const left = user ? null : p.leftIdentity; // đã tái tuyển sang mã khác
  const posType = user ? user.posType : left?.posType || proc?.employeePosType;
  return {
    code: p.employeeCode, username: p.username || null, name: resolveProfileDisplayName(p, user ? [user] : [], proc ? [proc] : []),
    dept: user?.dept || left?.dept || proc?.employeeDept || '', workModel: posType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS',
    ...(p.status === 'ON_LEAVE' ? { onLeave: leaveSpan(p) } : {}), active: p.status === 'ACTIVE' && !!(user || proc) && (own || hasClockCode(p)), startDate: String(p.joinDateAtHcrc || proc?.startDate || '').slice(0, 10)
  };
}
// Nhường cho yêu cầu của người khác giữa các phần việc nặng.
const breathe = () => new Promise(r => setImmediate(r));
// gentle: khoảng xem lớn thì tính từng nhóm 50 nhân viên, giữa các nhóm nhường cho người khác.
async function buildRows(employees, from, to, { gentle = false, ...opts } = {}) {
  const codes = employees.map(e => e.code);
  const wanted = new Set(codes);
  const [records, leaves, roster, shiftTemplates, hoConfig, publicHolidays, state] = await Promise.all([
    queryAttendance({ from, to, employeeCodes: codes }), getAllForCollection('leaveRequests'), queryRoster({ from, to, employeeCodes: codes }), getAppDataValue('shiftTemplates'),
    getAppDataValue('attendanceHoConfig'), getAppDataValue('publicHolidays'), getAppDataValue(STATE_KEY)
  ]);
  const now = new Date(), used = leaves.filter(l => wanted.has(l.employeeCode) && l.fromDate <= to && l.toDate >= from);
  const build = (employees, records, leaves, roster) => board.buildBoard({
      employees, records, leaves,
      shiftRoster: roster, shiftTemplates, hoConfig, publicHolidays,
      from, to, today: attendance.localDateStr(now), nowMinutes: now.getHours() * 60 + now.getMinutes(), dataDays: state?.dataDays, silentUnits: state?.silentUnits, ...opts
    });
  if (!gentle) return { hoConfig, state, rows: build(employees, records, used, roster) };
  const group = (list) => { const m = new Map(); for (const x of list) { const l = m.get(x.employeeCode); if (l) l.push(x); else m.set(x.employeeCode, [x]); } return m; };
  const parts = [group(records), group(used), group(roster || [])], rows = [];
  for (let i = 0; i < employees.length; i += 50) {
    const some = employees.slice(i, i + 50);
    for (const r of build(some, ...parts.map(m => some.flatMap(e => m.get(e.code) || [])))) rows.push(r);
    await breathe();
  }
  return { hoConfig, state, rows };
}
function readRange(q) {
  const from = String(q.from || ''), to = String(q.to || '');
  if (!isDate(from) || !isDate(to)) throw new HttpError(400, 'Khoảng ngày không hợp lệ');
  const days = board.daysBetween(from, to);
  if (days < 0) throw new HttpError(400, 'Đến Ngày phải sau hoặc bằng Từ Ngày');
  if (days >= MAX_DAYS) throw new HttpError(400, `Chọn tối đa ${MAX_DAYS} ngày mỗi lần xem`);
  return { from, to };
}
const STATUS_FILTERS = {
  need: r => r.result === 'NEED' || r.result === 'EXPIRED', pending: r => r.explain?.status === 'PENDING', late: r => r.flags.includes('LATE') || r.flags.includes('EARLY'),
  missing: r => r.flags.includes('MISSING'), absent: r => r.flags.includes('ABSENT'), leave: r => r.status === 'LEAVE' || r.status === 'TRIP', ok: r => r.status === 'OK'
};

// Quy Trình Duyệt (lib/attendanceFlow.js). Giải trình gửi trước khi có quy trình (không có approval) thì một người trong quy trình hoặc Nhân Sự duyệt là xong.
const loadFlow = async (people) => flow.context(await getAppDataValue(flow.CONFIG_KEY), people.users);
// username: tài khoản trên hồ sơ, có thể không còn trong danh sách tài khoản (khi đó chỉ Nhân Sự duyệt được).
function explainAction(user, username, explain, people, ctx) {
  if (!username || username === user.username) return null;
  if (explain?.approval) return flow.actionFor(user, people.userByName.get(username) || null, explain.approval, ctx);
  return flow.oldAction(user, people.userByName.get(username) || null, ctx) ? { step: 2, final: true } : null;
}
// Thông báo trong ứng dụng; lỗi ở đây không làm hỏng thao tác chính.
const notify = (names, title, message) => notifyUsers(names, 'EXPLAIN', title, message, '/hrAttendance').catch(e => console.error('⛔ Giải Trình: không gửi được thông báo —', e.message));
const vnDate = (d) => d.split('-').reverse().join('/');

// Tài khoản đang gắn hồ sơ nào (v33.65): màn Công & Phép hỏi lại mỗi lần mở, nên Nhân Sự vừa liên kết là dùng được ngay, không phải tải lại trang.
router.get('/me', async (req, res) => {
  try {
    const mine = findProfileByUsername(withAccounts(await getAppDataValue('employeeProfiles'), req.allUsers), req.freshUser.username);
    res.json({ employeeCode: mine?.employeeCode || null, hasProfile: !!mine, notLinked: !!mine?.notLinked });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/me'); }
});

// Bảng công của chính mình.
router.get('/self', async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const { from, to } = readRange(req.query);
    const people = await loadPeople(req);
    const profile = people.profiles.find(p => p.username && p.username === req.freshUser.username);
    if (!profile) return res.json({ rows: [], summary: board.summarizeBoard([]), noProfile: true });
    const { rows, hoConfig } = await buildRows([toEmployee(profile, people, true)], from, to, { everyDay: true }), today = attendance.localDateStr(new Date()), until = board.explainUntil(to, hoConfig), periods = await getAllForCollection('payrollPeriods');
    // Kỳ lương đã chốt thì không gửi giải trình được nữa (assertPeriodOpen), nên không báo đỏ.
    let locked = ''; for (const r of rows) if (r.result === 'NEED' || r.editable) { const p = findLockedPayrollPeriodForDate(periods, r.workDate); if (p) { locked = p.periodName || 'đã chốt'; r.editable = false; if (r.result === 'NEED') r.result = 'EXPIRED'; } }
    if (rows.some(r => r.explain?.status === 'PENDING')) {
      const ctx = await loadFlow(people), text = (a) => (a ? flow.waiting(people.userByName.get(profile.username), a, ctx).text : 'quản lý');
      rows.forEach(r => { if (r.explain?.status === 'PENDING') r.waitingFor = text(r.explain.approval); });
    }
    const ctx = await loadFlow(people), flowBase = flowData(req, people, ctx), own = (await getAllForCollection('leaveRequests')).filter(l => l.employeeCode === profile.employeeCode).map(l => flow.viewLeave(l, req.freshUser, flowBase, ctx)); rows.forEach(r => { const l = leavesOfDay(own, r.workDate); if (l.length) r.leaveReqs = l.map(leaveBrief); });
    rows.forEach(r => { r.offOpen = board.offOpen(r, today, hoConfig) && !(r.leaveReqs || []).some(l => l.status !== 'REJECTED') && !findLockedPayrollPeriodForDate(periods, r.workDate); if (!r.offOpen) delete r.offOpen; });
    // Đã điền, chưa gửi: chỉ kèm vào ngày còn gửi được.
    const mine = new Map((await drafts.listDrafts({ employeeCode: profile.employeeCode, from, to })).map(x => [x.workDate, x.draft])); rows.forEach(r => { if (mine.has(r.workDate) && (r.explain?.status !== 'PENDING' || r.offOpen) && (r.result === 'NEED' || r.editable || r.offOpen)) { const x = mine.get(r.workDate); if (!board.draftObsolete(x, r.flags)) r[board.draftStale(x, board.flagsNow(r)) ? 'oldDraft' : 'draft'] = x; } });
    res.json({ rows, summary: board.summarizeBoard(rows), today, until, open: today <= until, locked, hoursPerDay: Number(hoConfig?.standardHoursPerDay) || 8, leaveTypes: (await dayLeaveTypes()).map(x => ({ id: x.id, group: x.group, label: x.label, units: x.units })) });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/self'); }
});

// Ngày vắng: ngoài các loại giải trình, chọn được loại nghỉ như ở đơn nghỉ phép. Loại nghỉ thì lúc gửi hệ thống nộp thành đơn nghỉ thật (trình duyệt gọi /api/create/leaveRequests),
// nên trừ phép, trừ lương, quy trình duyệt giống hệt đơn nộp thường.
const LEAVE_DRAFT = 'LEAVE';
// Từ v33.91 ngày đi muộn, về sớm cũng chọn được loại nghỉ theo giờ. Đơn có source 'EXPLAIN', quản lý và Nhân Sự duyệt ngay trên bảng công cùng giải trình.
const dayLeaveTypes = async () => leaveTypes.resolveTypes(await getAppDataValue(leaveTypes.CONFIG_KEY)).filter(x => x.active && x.units.length);
// Đơn nghỉ hiện kèm từng ngày trên bảng công: đơn đang chờ, đã duyệt, và đơn từ giải trình bị từ chối (để nhân viên biết lý do).
const leaveBrief = (l) => ({ id: l.id, status: l.status, source: l.source || null, leaveType: l.leaveType, label: leaveTypes.labelOf(l), fromDate: l.fromDate, toDate: l.toDate || l.fromDate, startTime: l.startTime || null, endTime: l.endTime || null, daysCount: Number(l.daysCount) || 0, hours: l.hours ?? null, compHours: l.compHours ?? null, reason: l.reason || '', rejectReason: l.rejectReason || '', infoRequests: l.infoRequests || null, approval: l.approval ? { log: l.approval.log || [] } : null, myAction: l.myAction || null, waitingFor: l.waitingFor || '', seen: String(l.updatedAt || l.createdAt || '') });
const leavesOfDay = (leaves, day) => leaves.filter(l => attendance.leaveCovers(l, day) && (['PENDING', 'APPROVED'].includes(l.status) || (l.status === 'REJECTED' && l.source === 'EXPLAIN')));
const flowData = (req, people, ctx) => ({ users: people.users, employeeProfiles: people.profiles, [flow.CONFIG_KEY]: ctx.config });
// Đơn từ giải trình công đang chờ đúng người này duyệt.
async function explainLeavesFor(req, people, ctx, employeeCode) {
  const appData = flowData(req, people, ctx); return (await getAllForCollection('leaveRequests')).filter(l => l.source === 'EXPLAIN' && l.status === 'PENDING' && (!employeeCode || l.employeeCode === employeeCode) && flow.canOpenApprove(req.freshUser))
    .map(l => flow.viewLeave(l, req.freshUser, appData, ctx)).filter(l => l.myAction).map(l => ({ ...leaveBrief(l), employeeCode: l.employeeCode, name: l.employeeName, dept: l.employeeDept }));
}
// Phép và giờ nghỉ bù còn lại của một người, đã trừ các đơn đang chờ duyệt.
async function balancesOf(code, month) {
  const ot = require('../lib/overtime'), al = require('../lib/annualLeave'), day = attendance.localDateStr(new Date()), [balances, leaves, policy, publicHolidays, credits] = await Promise.all([getAllForCollection('leaveBalances'), getAllForCollection('leaveRequests'), getAppDataValue(al.CONFIG_KEY), getAppDataValue('publicHolidays'), require('../lib/overtimeStore').queryOvertime({ employeeCodes: [code], settlement: 'COMP', allowMissing: true })]);
  const own = leaves.filter(l => l.employeeCode === code), year = month.slice(0, 4), at = year < day.slice(0, 4) ? `${year}-12-31` : day, b = balances.find(x => x.employeeCode === code && x.year === Number(year)); return { year: Number(year), annual: b ? al.summarize(b, own, { policy: al.resolvePolicy(policy), publicHolidays, day: at, today: day }).available : null, comp: ot.compBalance(ot.creditsOf(credits, ot.openingOf(balances, code)), ot.debitsOf(own, publicHolidays), day).left };
}

// Giải trình đang chờ mình duyệt.
router.get('/pending', async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab')) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const people = await loadPeople(req);
    const ctx = await loadFlow(people), hr = flow.isHr(req.freshUser);
    // Người có thể đang chờ mình: Nhân Sự xem hết; người khác thì lọc theo quy trình.
    const mine = people.profiles.filter(p => p.username && p.username !== req.freshUser.username && (hr || flow.planOf(people.userByName.get(p.username), ctx).steps.some(x => x.users.some(u => u.username === req.freshUser.username)))).map(p => toEmployee(p, people, true));
    const start = new Date(); start.setDate(start.getDate() - (MAX_DAYS - 1));
    // Lọc sẵn bản ghi chờ duyệt rồi mới dựng dòng: người duyệt toàn công ty không phải dựng cả nghìn nhân viên.
    const waiting = (await queryAttendance({ from: attendance.localDateStr(start), to: addDays(attendance.MAX_PLAN_DAYS), employeeCodes: mine.map(e => e.code), pendingOnly: true })).filter(r => r.explain?.status === 'PENDING');
    const codes = new Set(waiting.map(r => r.employeeCode)), days = waiting.map(r => r.workDate).sort();
    const { rows } = waiting.length ? await buildRows(mine.filter(e => codes.has(e.code)), days[0], days.at(-1)) : { rows: [] };
    const usernameOf = new Map(mine.map(e => [e.code, e.username]));
    const list = rows.filter(r => r.explain?.status === 'PENDING').map(r => {
      const username = usernameOf.get(r.employeeCode), act = explainAction(req.freshUser, username, r.explain, people, ctx);
      return act && { ...r, myAction: act.substitute ? 'SUBSTITUTE' : 'TURN', waitingFor: r.explain.approval ? flow.waiting(people.userByName.get(username) || null, r.explain.approval, ctx).text : '' };
    }).filter(Boolean);
    res.json({ rows: list.sort((a, b) => a.workDate.localeCompare(b.workDate)), leaves: await explainLeavesFor(req, people, ctx) });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/pending'); }
});

// Bảng công cả tháng của một nhân viên, cho người đang có giải trình của tháng đó cần duyệt (v33.48). Không có gì chờ mình thì không xem được.
router.get('/pending-month', async (req, res) => {
  try {
    const { from, to } = monthRange(String(req.query.month || '')), d = await loadDecider(req, String(req.query.employeeCode || ''));
    const waiting = (await queryAttendance({ from, to, employeeCodes: [d.emp.code], pendingOnly: true })).filter(r => r.explain?.status === 'PENDING' && !r.explain.plan && explainAction(req.freshUser, d.profile.username, r.explain, d.people, d.ctx));
    const leaves = (await explainLeavesFor(req, d.people, d.ctx, d.emp.code)).filter(l => l.fromDate <= to && l.toDate >= from);
    if (!waiting.length && !leaves.length) throw new HttpError(403, 'Tháng này không còn giải trình nào của nhân viên chờ bạn duyệt, vui lòng Làm Mới');
    const [{ rows, hoConfig }, balances] = await Promise.all([buildRows([d.emp], from, to, { everyDay: true }), balancesOf(d.emp.code, from)]);
    res.json({ rows, balances, hoursPerDay: Number(hoConfig?.standardHoursPerDay) || 8 });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/pending-month'); }
});

// Toàn công ty: tổng hợp + 1 trang. format=xlsx: xuất hết dòng khớp bộ lọc, dựng file ngay ở máy chủ.
const MAX_EXPORT_ROWS = 50000;
const EXPORT_COLUMNS = [['Mã NV', 'code', 12], ['Họ Tên', 'name', 26], ['Đơn Vị', 'dept', 26], ['Nơi Chấm Công', 'place', 24], ['Ngày', 'day', 12], ['Ca', 'shift', 14], ['Giờ Đến', 'in', 10], ['Giờ Về', 'out', 10], ['Số Giờ', 'hours', 9], ['Tình Trạng', 'status', 30], ['Loại Giải Trình', 'type', 18], ['Lý Do', 'reason', 36], ['Kết Quả', 'result', 18], ['Người Duyệt', 'by', 22]]
  .map(([header, key, width]) => ({ header, key, width }));
const exportRow = (r) => ({
  code: r.employeeCode, name: r.name, dept: r.dept, place: r.place, day: r.workDate.split('-').reverse().join('/'), shift: r.shift, in: r.in, out: r.out, hours: r.hours ?? '', status: r.statusText,
  type: r.explain ? board.EXPLAIN_TYPES[r.explain.type] || '' : '', reason: r.explain ? r.explain.reason : r.autoText, result: board.RESULT_LABELS[r.result] || '', by: r.explain?.decidedByName || ''
});
// Lật trang/đổi tình trạng trên cùng khoảng ngày: dùng lại đúng bản trang trước đang xem (cached = boardAt, 1 phút) thay vì dựng lại cả công ty.
let lastBoard = null;
// Dựng file Excel nặng: giới hạn số lần như /api/admin/export-xlsx.
const exportLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `user:${req.freshUser.username}`, skip: (req) => req.query.format !== 'xlsx', message: { error: 'Bạn xuất Excel quá nhiều lần, vui lòng thử lại sau vài phút.' } });
router.get('/', exportLimiter, async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem bảng công toàn công ty');
    const { from, to } = readRange(req.query);
    const people = await loadPeople(req);
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
    const dept = String(req.query.dept || ''), words = String(req.query.q || '').split(/[\n,;]+/).map(s => norm(s.trim())).filter(Boolean);
    const all = people.profiles.map(p => toEmployee(p, people));
    const depts = [...new Set(all.filter(e => e.active).map(e => e.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
    const employees = all.filter(e => (!dept || e.dept === dept) && (!words.length || words.some(w => norm(e.code).includes(w) || norm(e.name).includes(w))));
    const key = JSON.stringify([from, to, dept, words]);
    if (!lastBoard || lastBoard.key !== key || String(lastBoard.at) !== req.query.cached || Date.now() - lastBoard.at > 60000) {
      lastBoard = { key, at: Date.now(), ...(employees.length ? await buildRows(employees, from, to) : { rows: [], state: null }) };
    }
    const { rows, state } = lastBoard;
    setTimeout(() => { if (lastBoard?.key === key && Date.now() - lastBoard.at > 60000) lastBoard = null; }, 61000).unref(); // không giữ bộ nhớ
    const filter = STATUS_FILTERS[req.query.status];
    const list = rows.filter(filter || (() => true)).sort((a, b) => b.workDate.localeCompare(a.workDate) || a.dept.localeCompare(b.dept, 'vi') || a.employeeCode.localeCompare(b.employeeCode));
    if (req.query.format === 'xlsx') {
      if (list.length > MAX_EXPORT_ROWS) throw new HttpError(400, `Có ${list.length.toLocaleString('vi-VN')} dòng, mỗi file tối đa ${MAX_EXPORT_ROWS.toLocaleString('vi-VN')}. Vui lòng chọn khoảng ngày ngắn hơn hoặc lọc theo đơn vị.`);
      const wb = buildMultiSheetWorkbook([{ sheetName: 'BangCong', columns: EXPORT_COLUMNS, rows: list.map(exportRow) }]);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="BangCong_${from}_${to}.xlsx"`);
      await wb.xlsx.write(res);
      return res.end();
    }
    const pageSize = 50;
    const pages = Math.max(1, Math.ceil(list.length / pageSize));
    const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
    res.json({ rows: list.slice((page - 1) * pageSize, page * pageSize), total: list.length, page, pages, summary: board.summarizeBoard(rows), boardAt: lastBoard.at, depts, lastOkAt: state?.lastOkAt || null });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board'); }
});

// Lượt chấm gốc đã lưu ở HWS. Tên người, đơn vị, nơi chấm ghép theo danh mục HIỆN TẠI: sửa mã xong là dòng cũ cũng hiện đúng tên.
const PUNCH_COLUMNS = [['Ngày', 'day', 12], ['Giờ', 'time', 10], ['Mã NV', 'employeeCode', 12], ['Họ Tên', 'name', 26], ['Đơn Vị', 'dept', 26], ['Mã Điểm', 'storeCode', 10], ['Nơi Chấm', 'place', 26], ['Ghi Chú', 'note', 34]].map(([header, key, width]) => ({ header, key, width }));
router.get('/punches', exportLimiter, async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem lượt chấm công gốc');
    const { from, to } = readRange(req.query);
    const end = new Date(`${to}T00:00:00`); end.setDate(end.getDate() + 1);
    const toExclusive = attendance.localDateStr(end);
    const [people, storeExternalCodes, hoLocationCodes] = await Promise.all([loadPeople(req), getAppDataValue('storeExternalCodes'), getAppDataValue('hoLocationCodes')]);
    const places = buildPlaceByCode(storeExternalCodes, hoLocationCodes);
    const byCode = new Map(people.profiles.filter(p => p.employeeCode).map(p => [String(p.employeeCode).toUpperCase(), toEmployee(p, people)]));
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
    const q = norm(String(req.query.q || '').trim()), place = String(req.query.place || ''), unmatched = req.query.unmatched === '1';
    const filter = { from, toExclusive };
    if (q || place || unmatched) {
      const pairs = await listPunchCodes(from, toExclusive);
      const codes = [...new Set(pairs.map(p => p.employeeCode))], stores = [...new Set(pairs.map(p => p.storeCode))];
      if (q) filter.employeeCodes = codes.filter(c => norm(c).includes(q) || norm(byCode.get(c.toUpperCase())?.name).includes(q));
      if (place) filter.storeCodes = stores.filter(c => places.get(c) === place);
      if (unmatched) filter.anyOf = { employeeCodes: codes.filter(c => !byCode.has(c.toUpperCase())), storeCodes: stores.filter(c => !places.has(c)) };
      if ([filter.employeeCodes, filter.anyOf?.employeeCodes].some(l => l?.length > MAX_CODES) || (filter.employeeCodes?.length || 0) + (filter.anyOf?.employeeCodes.length || 0) > MAX_CODES) {
        throw new HttpError(400, 'Có quá nhiều nhân viên khớp, vui lòng chọn khoảng ngày ngắn hơn hoặc gõ rõ hơn');
      }
    }
    const view = (r) => {
      const emp = byCode.get(r.employeeCode), spot = places.get(r.storeCode);
      const note = [!r.employeeCode ? r.status || 'Máy chưa gắn Mã NV' : !emp ? 'Mã NV không có trong Hồ Sơ Nhân Sự' : '', !spot ? 'Mã Điểm chưa khai báo' : ''].filter(Boolean).join('; ');
      return { day: r.at.slice(0, 10).split('-').reverse().join('/'), time: r.at.slice(11), employeeCode: r.employeeCode, name: emp?.name || '', dept: emp?.dept || '', storeCode: r.storeCode, place: spot || '', note };
    };
    if (req.query.format === 'xlsx') {
      const { rows } = await queryPunches({ ...filter, limit: MAX_EXPORT_ROWS + 1, count: false });
      if (rows.length > MAX_EXPORT_ROWS) throw new HttpError(400, `Có hơn ${MAX_EXPORT_ROWS.toLocaleString('vi-VN')} lượt chấm. Vui lòng chọn khoảng ngày ngắn hơn hoặc lọc theo nơi chấm.`);
      const wb = buildMultiSheetWorkbook([{ sheetName: 'LuotCham', columns: PUNCH_COLUMNS, rows: rows.map(view) }]);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="LuotChamCong_${from}_${to}.xlsx"`);
      await wb.xlsx.write(res);
      return res.end();
    }
    const pageSize = 50, page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const { rows, total } = await queryPunches({ ...filter, offset: (Math.min(page, 100000) - 1) * pageSize, limit: pageSize });
    res.json({ rows: rows.map(view), total, page, pages: Math.max(1, Math.ceil(total / pageSize)), places: [...new Set(places.values())].sort((a, b) => a.localeCompare(b, 'vi')) });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/punches'); }
});

async function assertPeriodOpen(workDate) {
  const locked = findLockedPayrollPeriodForDate(await getAllForCollection('payrollPeriods'), workDate);
  if (locked) throw new HttpError(409, `Ngày này thuộc kỳ lương "${locked.periodName}" đã chốt, không giải trình được nữa`);
}
async function shiftData(employeeCode, workDate) {
  const [attendanceHoConfig, publicHolidays, shiftTemplates, roster] = await Promise.all([getAppDataValue('attendanceHoConfig'), getAppDataValue('publicHolidays'), getAppDataValue('shiftTemplates'), queryRoster({ from: workDate, to: workDate, employeeCodes: [employeeCode] })]);
  return { attendanceHoConfig, publicHolidays, shiftTemplates, shiftRoster: roster };
}

// Có bước không còn ai duyệt thì chặn gửi. Trả lời yêu cầu bổ sung của phiếu đang duyệt dở thì không chặn.
const readyCheck = (req, ctx, people) => (label) => gap.assertReady(ctx.ix.byName.get(req.freshUser.username), ctx, label, (m) => new HttpError(409, m), { managers: ctx.config.steps.EXPLAIN.step1, hr: ctx.config.steps.EXPLAIN.step2, resigned: gap.resignedOf(people.profiles) });
// Người gửi giải trình: mã nhân viên lấy từ phiên đăng nhập, chỉ gửi được của CHÍNH MÌNH.
async function loadSender(req) {
  const { people, emp } = await myEmployee(req), ctx = await loadFlow(people);
  return { people, emp, ctx, approval: flow.newApproval('EXPLAIN', ctx.config), ready: readyCheck(req, ctx, people) };
}
const assertApprover = (req, s) => { if (!flow.waiting(req.freshUser, s.approval, s.ctx).usernames.length) throw gap.noApprover(new HttpError(409, 'Chưa có ai duyệt được giải trình của bạn. Quản trị viên đã được báo để khai người duyệt ở Cấu Hình → Quy Trình Duyệt'), 'giải trình công'); };
// Ngày này còn gì để giải trình không, và nội dung có hợp lệ không. → { current, build(rec): giải trình }
const NOT_NEEDED = (message) => Object.assign(new HttpError(400, message), { notNeeded: true });
// Ngày màn hình không cho giải trình (đang có đơn nghỉ, đăng ký chờ duyệt, Nhân Sự đã quyết định) hoặc có tình trạng mới sau lúc điền: chưa gửi, giữ nguyên phần đã điền.
const HELD = (message) => Object.assign(new HttpError(409, message), { held: true });
async function checkExplain(req, emp, workDate, body, fresh = false) {
  const { rows, hoConfig } = await buildRows([emp], workDate, workDate), dayData = await shiftData(emp.code, workDate), row = rows[0];
  const shift = attendance.resolveDayShift(emp.workModel, workDate, dayData.shiftRoster.find(r => r.status !== 'CANCELLED'), dayData, emp.dept, emp.code);
  if (!row || !(row.flags.length || row.editable || (row.autoText && row.explain?.status === 'PENDING'))) throw NOT_NEEDED('Ngày này không có gì cần giải trình');
  const current = await getAttendanceRecord(emp.code, workDate);
  const asked = current?.explain?.status === 'PENDING' ? current.explain : null; // người duyệt yêu cầu bổ sung thì gửi lại được cả khi đã quá hạn
  if (!infoRequest.openOf(asked) && !board.canExplain(workDate, attendance.localDateStr(new Date()), hoConfig)) throw new HttpError(400, `Đã quá hạn giải trình (hết ngày ${vnDate(board.explainUntil(workDate, hoConfig))}). Vui lòng liên hệ Nhân Sự.`);
  if (current?.explain?.status !== 'PENDING' && row.result === 'PENDING') throw HELD(row.autoText || 'Ngày này đang chờ duyệt một đơn khác'); // phần nghỉ của ngày này đang chờ duyệt: không gửi chồng
  if (fresh && current?.explain?.status !== 'PENDING') {
    const flags = board.flagsNow(row); if (board.draftObsolete(body, row.flags) || (row.result === 'DONE' && !row.editable)) throw NOT_NEEDED('Ngày này không còn cần giải trình');
    if (row.result !== 'NEED' && !row.editable) throw HELD(row.absence ? 'Nhân Sự đã quyết định ngày này' : row.autoText || 'Ngày này đang chờ duyệt một đơn khác');
    if (board.draftStale(body, flags)) throw HELD(`Ngày này nay là "${row.statusText}", khác lúc điền. Vui lòng mở ra xem lại rồi Lưu`);
  }
  return { current, flags: board.flagsNow(row), build: (rec) => attendance.buildExplain(body, board.flagsNow(row), rec, req.freshUser, shift, row.slots.length === 2, row.over) };
}
// Gửi (hoặc sửa lúc còn chờ duyệt) một ngày. → resumed: đang bị hỏi bổ sung thì gửi lại tiếp tục đúng bước đang chờ, không quay về bước đầu.
// fresh: gửi các ngày đã điền, ngày đang chờ duyệt rồi thì bỏ qua, không gửi đè.
async function sendExplain(req, s, workDate, body, fresh = false) {
  await assertPeriodOpen(workDate); let resumed = null; const { emp } = s;
  await withAppLock(`attendanceRecords:${emp.code}:${workDate}`, async () => {
    const { current, build } = await checkExplain(req, emp, workDate, body, fresh);
    // Dựng lại trên bản mới nhất trong khoá dòng: Nhân Sự có thể vừa sửa tay bản ghi này.
    const withExplain = (rec) => {
      if (fresh && rec.explain?.status === 'PENDING') throw !rec.explain.plan && rec.explain.type === body.type && rec.explain.reason === body.reason ? NOT_NEEDED('Ngày này đang chờ duyệt rồi') : HELD('Ngày này đang có phiếu chờ duyệt');
      const old = rec.explain?.status === 'PENDING' ? rec.explain : null, open = infoRequest.openOf(old); resumed = open && old.approval ? { by: open.by, approval: old.approval } : null; if (!resumed) s.ready('giải trình công');
      return { ...rec, explain: { ...build(rec), approval: resumed?.approval || s.approval, ...resent(old), ...(resumed && old.managerNotes ? { managerNotes: old.managerNotes } : {}) } }; // trả lời bổ sung thì giữ ý kiến của bước đã duyệt
    };
    if (current) await withLockedRecordForCollection('attendanceRecords', current.id, withExplain);
    else { const rec = withExplain(attendance.absentRecord(emp.code, workDate, emp.workModel)); await createForCollection('attendanceRecords', () => rec, { skipExisting: true }); }
  });
  return resumed;
}
// Dọn phần đã điền sau khi gửi. Dọn lỗi không được làm hỏng việc gửi đã xong.
const dropDraft = (...a) => drafts.deleteDraft(...a).catch(err => console.error('Giải trình công: chưa dọn được phần đã điền —', err.message));
// Một ngày: trả lời yêu cầu bổ sung, sửa ngày đang chờ duyệt.
router.post('/explain', async (req, res) => {
  try {
    const workDate = String(req.body?.workDate || '');
    if (!isDate(workDate)) throw new HttpError(400, 'Ngày không hợp lệ');
    const s = await loadSender(req); assertApprover(req, s);
    const resumed = await sendExplain(req, s, workDate, req.body); await dropDraft(s.emp.code, workDate);
    await notify([...new Set([...(resumed ? [resumed.by] : []), ...flow.waiting(req.freshUser, resumed?.approval || s.approval, s.ctx).usernames])], resumed ? `${s.emp.name} đã bổ sung giải trình công` : 'Giải trình công cần bạn duyệt', `${s.emp.name}: ngày ${vnDate(workDate)}`);
    res.json({ ok: true });
  } catch (err) { await gap.onError(req, err); sendCatchError(res, err, 'POST /api/attendance-board/explain'); }
});

// ----- Gửi duyệt theo tháng (v33.29): điền từng ngày thì chỉ lưu lại, bấm Gửi Duyệt mới tới quản lý -----
const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || ''));
// Loại nghỉ: ngày vắng, ngày chưa có dữ liệu thì nghỉ cả ngày; ngày đi muộn, về sớm thì theo giờ, loại không cho theo giờ (ốm...) thì nửa ngày.
async function saveLeaveDraft(emp, workDate, body) {
  const { rows, hoConfig } = await buildRows([emp], workDate, workDate, { everyDay: true }), row = rows[0], today = attendance.localDateStr(new Date()), flags = board.flagsNow(row), whole = board.offOpen(row, today, hoConfig) || (flags.includes('ABSENT') && !body.half), type = (await dayLeaveTypes()).find(x => x.id === body.leaveTypeId), pair = (k) => isTime(body[`startTime${k}`]) && isTime(body[`endTime${k}`]), byHour = !!type?.units.includes('HOUR') && !flags.includes('ABSENT');
  // Chỉ kiểm ngày này còn khai được không; khoảng giờ cụ thể kiểm lúc gửi, tính trước ở /api/annual-leave/preview-many.
  const bad = board.leaveDayError(row, today, hoConfig, { unit: 'HALF', half: flags.includes('LATE') ? 'AM' : 'PM' }); if (bad && (whole || flags.includes('LATE') || flags.includes('EARLY') || row.result !== 'NEED')) throw new HttpError(409, bad);
  if (!whole && !['LATE', 'EARLY', 'ABSENT'].some(f => flags.includes(f))) throw new HttpError(400, 'Ngày này thiếu giờ chấm công. Vui lòng chọn Quên chấm công');
  if (!type || !(whole ? type.units.includes('DAY') : type.units.includes('HOUR') || type.units.includes('HALF'))) throw new HttpError(400, 'Vui lòng chọn loại nghỉ');
  if (!whole && (byHour ? !['LATE', 'EARLY'].some((f, i) => flags.includes(f) && pair(i ? '2' : '')) : !['AM', 'PM'].includes(body.half))) throw new HttpError(400, byHour ? 'Vui lòng nhập Nghỉ Từ, Nghỉ Đến' : 'Vui lòng chọn buổi nghỉ');
  if (!String(body.reason || '').trim()) throw new HttpError(400, 'Vui lòng nhập Lý Do');
  return drafts.saveDraft(emp.code, workDate, { ...body, reason: String(body.reason).trim().slice(0, 500) }, flags);
}
// Dùng lúc duyệt (routes/records.js).
async function assertNotWorked(req, leave) {
  const people = await loadPeople(req), profile = people.profiles.find(p => p.employeeCode === leave.employeeCode); if (!profile) return; const { rows } = await buildRows([toEmployee(profile, people, true)], leave.fromDate, leave.toDate);
  for (const r of rows) { const bad = attendance.leaveCovers(leave, r.workDate) && board.workedDayError(r); if (bad) throw new HttpError(409, bad); }
}
// Trước khi ghi phần nghỉ chọn trong giải trình (routes/create.js): kiểm lại từng ngày trên dữ liệu mới nhất, giữ khoá ngày công tới lúc ghi xong để không chen với việc gửi giải trình.
async function withLeaveDays(req, body, fn) {
  const { emp } = await myEmployee(req), from = String(body.fromDate || ''), to = body.unit && body.unit !== 'DAY' ? from : String(body.toDate || from); if (!isDate(from) || !isDate(to) || to < from || board.daysBetween(from, to) > 62) throw new HttpError(400, 'Ngày nghỉ không hợp lệ');
  return withAppLock(attendance.listDatesInRange(from, to).map(d => `attendanceRecords:${emp.code}:${d}`), async () => {
    const { rows, hoConfig } = await buildRows([emp], from, to, { everyDay: true }), today = attendance.localDateStr(new Date()), late = board.backdateError(from, today, true, hoConfig); if (late) throw new HttpError(400, late);
    for (const r of rows) { const bad = board.leaveDayError(r, today, hoConfig, body); if (bad) throw new HttpError(409, bad); }
    const saved = await fn();
    for (const r of rows) if (r.id && r.explain?.status === 'PENDING' && board.planOnly(r)) await withLockedRecordForCollection('attendanceRecords', r.id, (rec) => (rec.explain?.plan && rec.explain.status === 'PENDING' ? { ...rec, explain: attendance.cancelPlan(rec.explain) } : rec)); // đã nghỉ luôn: đóng đăng ký đi muộn đang chờ
    return saved;
  });
}
router.post('/explain-draft', async (req, res) => {
  try {
    const workDate = String(req.body?.workDate || ''); if (!isDate(workDate)) throw new HttpError(400, 'Ngày không hợp lệ');
    const { emp } = await myEmployee(req);
    if (req.body?.clear === true) { await drafts.deleteDraft(emp.code, workDate, req.body.only && typeof req.body.only === 'object' ? req.body.only : undefined); // only: chỉ xoá đúng bản đã nộp, bản vừa đổi ở cửa sổ khác thì giữ
      return res.json({ ok: true, draft: null }); }
    await assertPeriodOpen(workDate); if (req.body?.type === LEAVE_DRAFT) return res.json({ ok: true, draft: await saveLeaveDraft(emp, workDate, req.body) });
    const { current, build, flags } = await checkExplain(req, emp, workDate, { ...req.body, flags: undefined }, true);
    if (current?.explain?.status === 'PENDING') throw new HttpError(409, 'Ngày này đã gửi và đang chờ duyệt, vui lòng Làm Mới');
    build(current || attendance.absentRecord(emp.code, workDate, emp.workModel)); // chỉ để kiểm nội dung
    const draft = await drafts.saveDraft(emp.code, workDate, { ...req.body, reason: String(req.body.reason).trim().slice(0, 500) }, flags);
    res.json({ ok: true, draft });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/explain-draft'); }
});
const monthRange = (month) => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Tháng không hợp lệ'); const [y, m] = month.split('-').map(Number); return { from: `${month}-01`, to: attendance.localDateStr(new Date(y, m, 0)) }; };
const vnMonth = (month) => month.split('-').reverse().join('/'), shortDay = (d) => d.split('-').reverse().slice(0, 2).join('/');
const dayList = (days) => `${days.length} ngày (${days.slice(0, 8).map(shortDay).join(', ')}${days.length > 8 ? '...' : ''})`;
router.post('/explain-month', async (req, res) => {
  try {
    const month = String(req.body?.month || ''), range = monthRange(month), s = await loadSender(req);
    const list = (await drafts.listDrafts({ employeeCode: s.emp.code, ...range })).filter(x => x.draft?.type !== LEAVE_DRAFT); /* loại nghỉ nộp thành đơn nghỉ */ if (!list.length) throw new HttpError(400, 'Tháng này chưa có ngày nào đã điền để gửi');
    assertApprover(req, s); s.ready('giải trình công');
    const sent = [], skipped = [], held = [], failed = [];
    for (const { workDate, draft } of list) {
      try { await sendExplain(req, s, workDate, draft, true); sent.push(workDate); await dropDraft(s.emp.code, workDate, draft); } catch (err) {
        if (err.notNeeded) { skipped.push(workDate); await dropDraft(s.emp.code, workDate, draft); } else if (err.held) held.push({ workDate, error: err.message }); else if (err instanceof HttpError) failed.push({ workDate, error: err.message }); else { console.error(`POST /api/attendance-board/explain-month ${s.emp.code} ${workDate}:`, err.message); failed.push({ workDate, error: 'Máy chủ gặp lỗi, vui lòng gửi lại' }); }
      }
    }
    if (sent.length) { const w = flow.waiting(req.freshUser, s.approval, s.ctx); await notify(w.usernames, `Giải trình công tháng ${vnMonth(month)} cần bạn duyệt`, `${s.emp.name}: ${dayList(sent)}`); log(req, 'EXPLAIN_SEND_MONTH', s.emp.code, `Gửi giải trình công tháng ${month}: ${sent.join(', ')}`); }
    res.json({ ok: true, sent, skipped, held, failed, waitingFor: flow.waiting(req.freshUser, s.approval, s.ctx).text });
  } catch (err) { await gap.onError(req, err); sendCatchError(res, err, 'POST /api/attendance-board/explain-month'); }
});

// ----- Đăng ký trước đi muộn, về sớm: nhân viên tự đăng ký cho mình, duyệt chung quy trình với giải trình công -----
const nameOf = (e) => (e?.plan ? 'Đăng ký đi muộn, về sớm' : 'Giải trình công');
async function myEmployee(req) {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền dùng mục này');
  const people = await loadPeople(req), profile = people.profiles.find(p => p.username && p.username === req.freshUser.username); if (!profile) throw new HttpError(400, 'Tài khoản của bạn chưa liên kết Hồ Sơ Nhân Sự');
  return { people, emp: toEmployee(profile, people, true) };
}
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return attendance.localDateStr(d); };
router.get('/plans', async (req, res) => {
  try {
    const { people, emp } = await myEmployee(req), today = attendance.localDateStr(new Date()), ctx = await loadFlow(people);
    const rows = (await queryAttendance({ from: addDays(-60), to: addDays(attendance.MAX_PLAN_DAYS), employeeCodes: [emp.code] })).flatMap(r => [...attendance.approvedPlans({ previous: r.explain?.previous }).used.filter(e => r.explain.status !== 'APPROVED' || !Object.keys(e.plan).every(k => k === 'shift' || r.explain.plan?.[k])).map(e => ({ ...e, status: 'APPROVED' })), r.explain].filter(e => e?.plan).map(e => ({ workDate: r.workDate, explain: e, canChange: e === r.explain && r.workDate >= today && !r.checkInTime, canCancel: e.status !== 'REJECTED' || !!attendance.cancelPlan(e)?.plan, waitingFor: e.status === 'PENDING' && e.approval ? flow.waiting(req.freshUser, e.approval, ctx).text : '' })));
    res.json({ rows: rows.sort((a, b) => b.workDate.localeCompare(a.workDate)), today, maxDay: addDays(attendance.MAX_PLAN_DAYS) });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/plans'); }
});
router.post('/plan', async (req, res) => {
  try {
    const workDate = String(req.body?.workDate || ''); if (!isDate(workDate)) throw new HttpError(400, 'Vui lòng chọn ngày');
    const { people, emp } = await myEmployee(req), ctx = await loadFlow(people), fresh = flow.newApproval('EXPLAIN', ctx.config);
    if (!flow.waiting(req.freshUser, fresh, ctx).usernames.length) throw gap.noApprover(new HttpError(409, 'Chưa có ai duyệt được đăng ký của bạn. Quản trị viên đã được báo để khai người duyệt ở Cấu Hình → Quy Trình Duyệt'), 'đăng ký đi muộn, về sớm');
    await assertPeriodOpen(workDate); const ready = readyCheck(req, ctx, people); let saved, asker = null;
    await withAppLock(`attendanceRecords:${emp.code}:${workDate}`, async () => {
      const day = await shiftData(emp.code, workDate), shift = attendance.resolveDayShift(emp.workModel, workDate, day.shiftRoster.find(r => r.status !== 'CANCELLED'), day, emp.dept, emp.code), d = new Date(), now = { today: attendance.localDateStr(d), minutes: d.getHours() * 60 + d.getMinutes() };
      const off = (await getAllForCollection('leaveRequests')).find(l => l.employeeCode === emp.code && ['APPROVED', 'PENDING'].includes(l.status) && attendance.leaveCovers(l, workDate) && !attendance.isHourlyLeave(l)); if (off) throw new HttpError(409, `Ngày này bạn đã có đơn nghỉ ${off.status === 'APPROVED' ? 'được duyệt' : 'đang chờ duyệt'}`);
      const withPlan = (rec) => { const old = rec.explain?.plan && rec.explain.status === 'PENDING' ? rec.explain : null, open = infoRequest.openOf(old); asker = open && old.approval ? open.by : null; if (!asker) ready('đăng ký đi muộn, về sớm'); saved = { ...attendance.buildPlan(req.body, rec, req.freshUser, shift, now), approval: asker ? old.approval : fresh, ...resent(old, 'Đã gửi lại đăng ký') }; return { ...rec, explain: saved }; };
      const current = await getAttendanceRecord(emp.code, workDate);
      if (current) await withLockedRecordForCollection('attendanceRecords', current.id, withPlan); else { const rec = withPlan(attendance.plannedRecord(emp.code, workDate, emp.workModel)); await createForCollection('attendanceRecords', () => rec, { skipExisting: true }); }
    });
    await notify([...new Set([...(asker ? [asker] : []), ...flow.waiting(req.freshUser, saved.approval, ctx).usernames])], 'Đăng ký đi muộn, về sớm cần bạn duyệt', `${emp.name}, ngày ${vnDate(workDate)}: ${attendance.planText(saved.plan)}. ${saved.reason}`);
    log(req, 'PLAN_SEND', emp.code, `Đăng ký ngày ${workDate}: ${attendance.planText(saved.plan)}`); res.json({ ok: true, waitingFor: flow.waiting(req.freshUser, saved.approval, ctx).text });
  } catch (err) { await gap.onError(req, err); sendCatchError(res, err, 'POST /api/attendance-board/plan'); }
});
router.post('/plan/cancel', async (req, res) => {
  try {
    const workDate = String(req.body?.workDate || ''); if (!isDate(workDate)) throw new HttpError(400, 'Ngày không hợp lệ'); const { emp } = await myEmployee(req); if (workDate < attendance.localDateStr(new Date())) throw new HttpError(400, 'Ngày đã qua, không huỷ được'); await assertPeriodOpen(workDate); let kept = null;
    await withAppLock(`attendanceRecords:${emp.code}:${workDate}`, async () => {
      const current = await getAttendanceRecord(emp.code, workDate); if (!current?.explain?.plan) throw new HttpError(404, 'Không tìm thấy đăng ký này');
      const check = (rec) => { if (!rec.explain?.plan) throw new HttpError(404, 'Không tìm thấy đăng ký này'); if (rec.checkInTime) throw new HttpError(409, 'Hôm nay bạn đã chấm công, không huỷ được'); }; check(current);
      // Bản ghi chỉ có mỗi đăng ký thì xoá hẳn, để Nhân Sự còn bổ sung công tay cho ngày đó được.
      if (current.planned && current.emptied && current.recordType === 'ABSENT' && !attendance.cancelPlan(current.explain)) await deleteRecordById('attendanceRecords', current.id, check);
      else await withLockedRecordForCollection('attendanceRecords', current.id, (rec) => { check(rec); const explain = attendance.cancelPlan(rec.explain); kept = explain?.plan ? attendance.planText(attendance.approvedPlans(explain)) : null; return { ...rec, explain }; });
    });
    log(req, 'PLAN_CANCEL', emp.code, `Huỷ đăng ký đi muộn, về sớm ngày ${workDate}${kept ? `, còn đăng ký đã duyệt: ${kept}` : ''}`); res.json({ ok: true, kept });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/plan/cancel'); }
});

// Giải trình gửi lại giữ các lần yêu cầu bổ sung trước đó.
function resent(old, text = 'Đã gửi lại giải trình') {
  if (!old?.infoRequests?.length) return {};
  return { infoRequests: infoRequest.openOf(old) ? infoRequest.answer(old, text, attendance.nowVN()).infoRequests : old.infoRequests };
}
// Người duyệt xử lý giải trình của một nhân viên.
async function loadDecider(req, employeeCode) {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab')) throw new HttpError(403, 'Bạn không có quyền duyệt giải trình');
  const people = await loadPeople(req), profile = people.profiles.find(p => p.employeeCode === employeeCode);
  if (!profile?.username || profile.username === req.freshUser.username) throw new HttpError(403, DENIED);
  return { people, profile, ctx: await loadFlow(people), emp: toEmployee(profile, people, true), person: people.userByName.get(profile.username) || null };
}
const DENIED = 'Bạn không có quyền duyệt giải trình của nhân viên này';
async function askExplain(req, d, { workDate, sentAt, comment }) {
  if (!isDate(workDate)) throw new HttpError(400, 'Ngày không hợp lệ');
  await assertPeriodOpen(workDate); let asked = null; const employeeCode = d.profile.employeeCode;
  await withAppLock(`attendanceRecords:${employeeCode}:${workDate}`, async () => {
    const current = await getAttendanceRecord(employeeCode, workDate);
    if (!current) throw new HttpError(404, 'Không tìm thấy giải trình');
    await withLockedRecordForCollection('attendanceRecords', current.id, (rec) => {
      if (rec.explain?.status !== 'PENDING' || (sentAt && rec.explain.sentAt !== sentAt)) throw new HttpError(409, 'Giải trình này vừa thay đổi, vui lòng Làm Mới');
      if (!explainAction(req.freshUser, d.profile.username, rec.explain, d.people, d.ctx)) throw new HttpError(403, DENIED);
      asked = rec.explain; return { ...rec, explain: infoRequest.ask(rec.explain, req.freshUser, comment, attendance.nowVN()) };
    });
  });
  log(req, 'EXPLAIN_REQUEST_INFO', employeeCode, `Yêu cầu bổ sung giải trình công ${employeeCode} ngày ${workDate}`);
  return asked;
}
// → giải trình sau khi bấm (còn PENDING: chuyển bước sau).
async function decideExplainDay(req, d, { workDate, sentAt, approve, reason }) {
  if (!isDate(workDate)) throw new HttpError(400, 'Ngày không hợp lệ');
  if (!approve && !String(reason || '').trim()) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  await assertPeriodOpen(workDate); let after = null; const employeeCode = d.profile.employeeCode, appData = await shiftData(employeeCode, workDate);
  await withAppLock(`attendanceRecords:${employeeCode}:${workDate}`, async () => {
    const current = await getAttendanceRecord(employeeCode, workDate);
    if (!current) throw new HttpError(404, 'Không tìm thấy giải trình');
    await withLockedRecordForCollection('attendanceRecords', current.id, (rec) => {
      // Người duyệt đang xem bản nào thì duyệt đúng bản đó: nhân viên vừa sửa lại thì phải xem lại.
      if (sentAt && rec.explain?.sentAt !== sentAt) throw new HttpError(409, 'Nhân viên vừa sửa giải trình này, vui lòng Làm Mới để xem lại');
      const act = explainAction(req.freshUser, d.profile.username, rec.explain, d.people, d.ctx);
      if (!act && rec.explain?.approval?.log?.some(x => x.by === req.freshUser.username)) throw new HttpError(409, 'Bạn đã xử lý giải trình này rồi');
      if (!act) throw new HttpError(403, DENIED);
      // Còn bước sau: chưa đụng tới giờ công.
      const approval = approve && rec.explain?.approval ? flow.passStep(rec.explain.approval, req.freshUser, d.person, d.ctx, attendance.nowVN(), { ...rec.explain, employeeCode, workDate }) : rec.explain?.approval;
      const next = approve && !act.final && rec.explain?.status === 'PENDING'
        ? { ...rec, explain: { ...infoRequest.settle(rec.explain, req.freshUser, attendance.nowVN()), approval } }
        : attendance.decideExplain(approval ? { ...rec, explain: { ...(approve ? infoRequest.settle(rec.explain, req.freshUser, attendance.nowVN()) : rec.explain), approval } } : rec, approve, req.freshUser, reason, d.emp, appData);
      // Ý kiến người duyệt ghi kèm lúc duyệt, nhân viên và bước sau đọc được. Từ chối thì đã có Lý do từ chối.
      const note = approve ? String(reason || '').trim().slice(0, 300) : ''; if (note) next.explain = { ...next.explain, managerNotes: [...(next.explain.managerNotes || []), { name: req.freshUser.name, text: note }].slice(-5) };
      after = next.explain;
      return next;
    });
  });
  log(req, approve ? 'EXPLAIN_APPROVE' : 'EXPLAIN_REJECT', employeeCode, `${approve ? 'Duyệt' : 'Từ chối'} giải trình công ${employeeCode} ngày ${workDate}`);
  return after;
}
router.post('/request-info', async (req, res) => {
  try {
    const d = await loadDecider(req, String(req.body?.employeeCode || '')), workDate = String(req.body?.workDate || ''), asked = await askExplain(req, d, { workDate, sentAt: req.body?.sentAt, comment: req.body?.comment });
    await notify([d.profile.username], `${nameOf(asked)} cần bổ sung`, `Ngày ${vnDate(workDate)}: ${String(req.body.comment).trim().slice(0, 300)}`);
    res.json({ ok: true });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/request-info'); }
});
router.post('/decide', requireApprovalGrant(q => q.body?.approve === true), async (req, res) => {
  try {
    const d = await loadDecider(req, String(req.body?.employeeCode || '')), workDate = String(req.body?.workDate || ''), approve = req.body?.approve === true;
    const after = await decideExplainDay(req, d, { workDate, sentAt: req.body?.sentAt, approve, reason: req.body?.reason });
    if (after?.status === 'PENDING') await notify(flow.waiting(d.person, after.approval, d.ctx).usernames, `${nameOf(after)} cần bạn duyệt`, `${d.emp.name}: ngày ${vnDate(workDate)}`);
    else await notify([d.profile.username], `${nameOf(after)} ${approve ? 'đã được duyệt' : 'bị từ chối'}`, `Ngày ${vnDate(workDate)}${approve ? '' : `. Lý do: ${String(req.body.reason).trim().slice(0, 300)}`}`);
    res.json({ ok: true, nextStep: after?.status === 'PENDING' });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/decide'); }
});
// Duyệt cả phiếu tháng của một nhân viên (v33.29): mỗi ngày một quyết định. Ngày lỗi không làm hỏng ngày khác. Mỗi người nhận một thông báo.
const DECISIONS = ['APPROVE', 'ASK', 'REJECT'];
router.post('/decide-month', requireApprovalGrant(q => Array.isArray(q.body?.items) && q.body.items.some(x => x?.action === 'APPROVE')), async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : []; if (!items.length || items.length > MAX_DAYS) throw new HttpError(400, 'Chưa chọn ngày nào để xử lý');
    const offs = items.filter(x => x?.leaveId !== undefined); for (const x of offs) { if (!DECISIONS.includes(x.action) || !Number.isSafeInteger(Number(x.leaveId)) || typeof x.seen !== 'string') throw new HttpError(400, 'Dữ liệu không hợp lệ, vui lòng Làm Mới'); if (x.action !== 'APPROVE' && !String(x.reason || '').trim()) throw new HttpError(400, `Đơn nghỉ: vui lòng nhập ${x.action === 'ASK' ? 'nội dung cần bổ sung' : 'lý do từ chối'}`); }
    const plain = items.filter(x => x?.leaveId === undefined); if (new Set(offs.map(x => Number(x.leaveId))).size !== offs.length) throw new HttpError(400, 'Dữ liệu không hợp lệ, vui lòng Làm Mới');
    for (const x of plain) { if (!DECISIONS.includes(x?.action) || !isDate(String(x?.workDate || '')) || !x.sentAt) throw new HttpError(400, 'Dữ liệu không hợp lệ, vui lòng Làm Mới'); if (x.action !== 'APPROVE' && !String(x.reason || '').trim()) throw new HttpError(400, `Ngày ${vnDate(x.workDate)}: vui lòng nhập ${x.action === 'ASK' ? 'nội dung cần bổ sung' : 'lý do từ chối'}`); }
    if (new Set(plain.map(x => x.workDate)).size !== plain.length) throw new HttpError(400, 'Dữ liệu không hợp lệ, vui lòng Làm Mới');
    const d = await loadDecider(req, String(req.body?.employeeCode || '')), done = { approved: [], next: [], asked: [], rejected: [] }, failed = [], nextBy = new Map(), leaveDone = { approved: 0, next: 0, asked: 0, rejected: 0 };
    // Đơn nghỉ sinh từ giải trình: đi đúng đường duyệt của Đơn Nghỉ Phép (trừ phép, ghi công, thông báo).
    const desk = offs.length ? require('./records').leaveDesk : null, mine = offs.length ? new Map((await explainLeavesFor(req, d.people, d.ctx, d.emp.code)).map(l => [l.id, l])) : null;
    for (const x of offs) {
      const id = Number(x.leaveId), l = mine.get(id), workDate = l?.fromDate || null;
      try {
        if (!l) throw new HttpError(409, 'Đơn nghỉ này không còn chờ bạn duyệt, vui lòng Làm Mới');
        if (x.action === 'ASK') { await desk.ask(req, id, x.reason, x.seen); leaveDone.asked++; } else if (x.action === 'REJECT') { await desk.reject(req, id, x.reason, x.seen); leaveDone.rejected++; } else { const r = await desk.approve(req, id, x.seen); leaveDone[r.nextStep ? 'next' : 'approved']++; }
      } catch (err) { if (!(err instanceof HttpError)) console.error(`POST /api/attendance-board/decide-month đơn nghỉ ${id}:`, err.message); failed.push({ workDate, leaveId: id, error: err instanceof HttpError ? err.message : 'Máy chủ gặp lỗi, vui lòng thử lại' }); }
    }
    for (const x of plain) {
      const { workDate, sentAt, reason } = x;
      try {
        if (x.action === 'ASK') { await askExplain(req, d, { workDate, sentAt, comment: reason }); done.asked.push(x); continue; }
        const after = await decideExplainDay(req, d, { workDate, sentAt, approve: x.action === 'APPROVE', reason });
        if (after?.status === 'PENDING') { done.next.push(x); const k = flow.waiting(d.person, after.approval, d.ctx).usernames.join('|'); nextBy.set(k, [...(nextBy.get(k) || []), workDate]); } else done[x.action === 'APPROVE' ? 'approved' : 'rejected'].push(x);
      } catch (err) { if (!(err instanceof HttpError)) console.error(`POST /api/attendance-board/decide-month ${d.emp.code} ${workDate}:`, err.message); failed.push({ workDate, error: err instanceof HttpError ? err.message : 'Máy chủ gặp lỗi, vui lòng thử lại' }); }
    }
    for (const [names, days] of nextBy) if (names) await notify(names.split('|'), 'Giải trình công cần bạn duyệt', `${d.emp.name}: ${dayList(days)}`);
    const why = (list) => list.map(x => `${shortDay(x.workDate)}: ${String(x.reason).trim().slice(0, 100)}`).join('; ').slice(0, 600), parts = [done.approved.length && `Đã duyệt ${dayList(done.approved.map(x => x.workDate))}`, done.asked.length && `Cần bổ sung ${why(done.asked)}`, done.rejected.length && `Từ chối ${why(done.rejected)}`].filter(Boolean);
    if (parts.length) await notify([d.profile.username], done.asked.length ? 'Giải trình công cần bổ sung' : done.rejected.length ? 'Giải trình công có ngày bị từ chối' : 'Giải trình công đã được duyệt', `${parts.join('. ')}.`);
    const n = (l) => l.length; res.json({ ok: true, approved: n(done.approved) + leaveDone.approved, next: n(done.next) + leaveDone.next, asked: n(done.asked) + leaveDone.asked, rejected: n(done.rejected) + leaveDone.rejected, failed });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/decide-month'); }
});

// ===== Kết nối CSDL máy chấm công =====
router.get('/source', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const state = (await getAppDataValue(STATE_KEY)) || {};
    const { lastRunAt, lastOkAt, lastError, lastResult, unmatched, unmatchedTotal } = state;
    const cfg = await getSourceConfig(), saved = (await getAppDataValue(ARCHIVE_STATE_KEY)) || {};
    let noTable = false; // chưa chạy schema.sql
    const stats = await getPunchStats().catch((err) => { noTable = err.number === 208 || /Invalid object name/i.test(err.message); return null; });
    const archive = { ready: !noTable, ...(stats || {}), cursor: saved.cursor || null, target: cfg.archiveFrom && cfg.archiveFrom < cfg.syncFrom ? cfg.archiveFrom : cfg.syncFrom, enabled: cfg.enabled, failed: !stats || !!(state.archiveError || saved.error) };
    // Thông tin máy chủ chỉ dành cho Quản Trị Viên.
    res.json({ config: isAdmin(req.freshUser) ? sanitizeSourceConfig(await getSourceConfig()) : null, archive, state: { lastRunAt, lastOkAt, lastError: isAdmin(req.freshUser) ? lastError : lastError ? 'Lượt lấy gần nhất bị lỗi, báo Quản Trị Viên' : null, lastResult, unmatched: unmatched || [], unmatchedTotal: unmatchedTotal || 0 } });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/source'); }
});
router.put('/source', async (req, res) => {
  try {
    if (!isAdmin(req.freshUser)) throw new HttpError(403, 'Chỉ Quản Trị Viên mới được sửa kết nối máy chấm công');
    const saved = await saveSourceConfig(req.body || {}, req.freshUser.username);
    log(req, 'CLOCK_SOURCE_UPDATE', saved.host, `Sửa kết nối CSDL máy chấm công: ${saved.host}/${saved.database}, ${saved.enabled ? 'bật' : 'tắt'} đồng bộ`);
    res.json({ config: sanitizeSourceConfig(saved) });
  } catch (err) { sendCatchError(res, err, 'PUT /api/attendance-board/source'); }
});
// Thử với đúng thông tin đang nhập trên form (chưa lưu): đọc 7 ngày gần nhất.
router.post('/source/test', async (req, res) => {
  try {
    if (!isAdmin(req.freshUser)) throw new HttpError(403, 'Chỉ Quản Trị Viên mới được thử kết nối');
    const cfg = buildSourceConfig(req.body || {}, await getSourceConfig(), req.freshUser.username);
    const to = new Date(); to.setDate(to.getDate() + 1);
    const from = new Date(); from.setDate(from.getDate() - 7);
    let rows;
    try { rows = await fetchPunches(cfg, attendance.localDateStr(from), attendance.localDateStr(to)); } catch (err) {
      if (err instanceof HttpError) throw err;
      return res.status(400).json({ error: `Không đọc được dữ liệu: ${err.message}` });
    }
    const last = rows.at(-1)?.PunchAt || null;
    res.json({ ok: true, days: rows.length, employees: new Set(rows.map(r => r.EmployeeCode).filter(Boolean)).size, stores: [...new Set(rows.map(r => r.StoreCode).filter(Boolean))].sort(), last });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/source/test'); }
});
router.post('/source/sync', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền đồng bộ');
    res.json(await runAttendanceSync({ force: true }));
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/source/sync'); }
});

// ----- Ngày vắng không có đơn (v33.15): hệ thống không tự trừ lương, Nhân Sự quyết định từng ngày -----
const APPROVED_ONLY = new Set(['APPROVED']);
const ABSENCE_ACTIONS = { DEDUCT: 'Trừ lương', KEEP: 'Không trừ', UNDO: 'Bỏ quyết định' };
// Còn hạn giải trình hoặc đang chờ duyệt thì chưa quyết định. → '' nếu quyết định được.
const absenceBlocked = (r) => (r.explain?.status === 'PENDING' && !r.explain.plan ? 'Đang chờ duyệt giải trình' : r.absence ? '' : r.result === 'PENDING' ? 'Đang chờ duyệt đơn hoặc giải trình' : r.result === 'NEED' ? 'Còn hạn giải trình' : '');
router.get('/absences', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const month = String(req.query.month || ''); if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Vui lòng chọn tháng');
    const [y, m] = month.split('-').map(Number), last = attendance.localDateStr(new Date(y, m, 0)), yesterday = addDays(-1), to = last < yesterday ? last : yesterday, from = `${month}-01`;
    const people = await loadPeople(req), all = people.profiles.map(p => toEmployee(p, people)), nameOfDept = [...new Set(all.map(e => e.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
    if (to < from) return res.json({ rows: [], depts: nameOfDept, open: 0 });
    const dept = String(req.query.dept || ''), periods = await getAllForCollection('payrollPeriods');
    const { rows } = await buildRows(all.filter(e => !dept || e.dept === dept), from, to), myCode = people.profiles.find(p => p.username && p.username === req.freshUser.username)?.employeeCode;
    const list = rows.filter(r => r.absence || r.flags.includes('ABSENT')).map(r => {
      const own = r.employeeCode === myCode, wait = findLockedPayrollPeriodForDate(periods, r.workDate) ? 'Kỳ lương đã chốt' : findLockedPayrollPeriodInRange(periods, r.workDate, r.workDate, APPROVED_ONLY) ? 'Kỳ lương đã duyệt' : absenceBlocked(r) || (own && !req.freshUser.perms?.hrAttendanceSelfEdit ? 'Công của bạn, nhờ người khác trong Nhân Sự' : '');
      return { employeeCode: r.employeeCode, name: r.name, dept: r.dept, workDate: r.workDate, shift: r.shift, explain: r.explain ? { type: board.EXPLAIN_TYPES[r.explain.type] || '', reason: r.explain.reason, status: r.explain.status } : null, absence: r.absence && { action: r.absence.action, reason: r.absence.reason, byName: r.absence.byName, at: r.absence.at, clock: r.absence.clock }, wait };
    }).sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.employeeCode.localeCompare(b.employeeCode) || a.workDate.localeCompare(b.workDate));
    res.json({ rows: list, depts: nameOfDept, open: list.filter(r => (!r.absence || r.absence.clock) && !r.wait).length });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/absences'); }
});
router.post('/absences/decide', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền quyết định ngày vắng');
    const action = String(req.body?.action || ''), reason = String(req.body?.reason || '').trim().slice(0, 300), items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!ABSENCE_ACTIONS[action]) throw new HttpError(400, 'Chọn Trừ lương hoặc Không trừ'); if (!reason && action !== 'UNDO') throw new HttpError(400, 'Vui lòng nhập lý do');
    if (!items.length || items.length > 200) throw new HttpError(400, 'Chọn từ 1 đến 200 ngày mỗi lần');
    const people = await loadPeople(req), periods = await getAllForCollection('payrollPeriods'), done = [], failed = [], touched = new Set();
    const place = { attendanceHoConfig: await getAppDataValue('attendanceHoConfig'), publicHolidays: await getAppDataValue('publicHolidays'), shiftTemplates: await getAppDataValue('shiftTemplates'), shiftRoster: action === 'UNDO' ? await queryRoster({ employeeCodes: [...new Set(items.map(it => String(it?.employeeCode || '')))] }) : [] };
    try {
    for (const it of items) {
      const code = String(it?.employeeCode || ''), day = String(it?.workDate || '');
      try {
        const profile = people.profiles.find(p => p.employeeCode === code); if (!profile || !isDate(day)) throw new HttpError(400, 'Dòng không hợp lệ');
        const own = attendance.assertMayEditOwn(req.freshUser, code, people.profiles), locked = findLockedPayrollPeriodForDate(periods, day), approved = findLockedPayrollPeriodInRange(periods, day, day, APPROVED_ONLY); if (locked) throw new HttpError(409, `Kỳ lương "${locked.periodName}" đã chốt`);
        if (approved) throw new HttpError(409, `Kỳ lương "${approved.periodName}" đã duyệt. Cần thì kế toán Chốt rồi Mở Lại kỳ lương để tính lại`);
        const emp = toEmployee(profile, people); let money = action === 'DEDUCT';
        await withAppLock(`attendanceRecords:${code}:${day}`, async () => {
          const [row] = (await buildRows([emp], day, day)).rows;
          if (!row || (action === 'UNDO' ? !row.absence : !row.absence && !row.flags.includes('ABSENT'))) throw new HttpError(409, 'Ngày này vừa thay đổi, vui lòng Tải Lại');
          if (action !== 'UNDO' && absenceBlocked(row)) throw new HttpError(409, absenceBlocked(row));
          const change = (rec) => { if (rec.absence?.action === 'DEDUCT') money = true; return attendance.decideAbsence(rec, action, reason, req.freshUser, { dept: emp.dept, appData: place }); };
          const current = await getAttendanceRecord(code, day);
          if (current) await withLockedRecordForCollection('attendanceRecords', current.id, change);
          else { const rec = change(attendance.absentRecord(code, day, emp.workModel)); await createForCollection('attendanceRecords', () => rec, { skipExisting: true }); }
        });
        if (money) touched.add(day); // kỳ lương đã tính thì phải Tính Lương lại
        done.push({ employeeCode: code, workDate: day });
        log(req, 'ABSENCE_DECIDE', code, `${ABSENCE_ACTIONS[action]} ngày vắng ${day}${reason ? `. Lý do: ${reason}` : ''}`);
        if (profile.username) await notify([profile.username], action === 'DEDUCT' ? 'Ngày vắng không có đơn bị trừ lương' : action === 'KEEP' ? 'Ngày vắng không bị trừ lương' : 'Nhân Sự đã bỏ quyết định về ngày vắng', `Ngày ${vnDate(day)}${reason ? `. Lý do: ${reason}` : ''}`);
        if (own) await warnSelfEdit(req, people.users, day, `quyết định ngày vắng: ${ABSENCE_ACTIONS[action]}`);
      } catch (err) { if (!(err instanceof HttpError)) throw err; failed.push({ employeeCode: code, workDate: day, error: err.message }); }
    }
    } finally { if (touched.size) await touchDays([...touched]); }
    res.json({ ok: true, done, failed });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/absences/decide'); }
});

// ----- Cảnh báo tự sửa công, phép (v33.16) -----
router.get('/self-edits', exportLimiter, async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const from = String(req.query.from || ''), to = String(req.query.to || ''), status = String(req.query.status || ''), who = String(req.query.who || ''); if (!isDate(from) || !isDate(to) || to < from) throw new HttpError(400, 'Khoảng ngày không hợp lệ');
    const all = (await getAppDataValue(ALERTS_KEY)) || [], inRange = all.filter(a => a.day >= from && a.day <= to);
    const rows = inRange.filter(a => (!who || a.username === who) && (!status || (status === 'NEW' ? !a.seen : !!a.seen))).reverse().map(a => ({ ...a, own: a.username === req.freshUser.username }));
    if (req.query.format === 'xlsx') {
      const wb = buildMultiSheetWorkbook([{ sheetName: 'TuSuaCong', columns: [['Ngày', 'day', 12], ['Giờ', 'time', 8], ['Người Tự Sửa', 'name', 26], ['Đơn Vị', 'dept', 26], ['Ngày Công / Năm Phép', 'target', 20], ['Đã Sửa Gì', 'what', 50], ['Trạng Thái', 'status', 12], ['Người Xem', 'seenBy', 24], ['Lúc Xem', 'seenAt', 20], ['Ghi Chú', 'note', 40]].map(([header, key, width]) => ({ header, key, width })), rows: rows.map(a => ({ ...a, day: vnDate(a.day), target: vnDate(a.target), status: a.seen ? 'Đã xem' : 'Chưa xem', seenBy: a.seen?.name || '', seenAt: a.seen?.at || '', note: a.seen?.note || '' })) }]);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="TuSuaCong_${from}_${to}.xlsx"`); await wb.xlsx.write(res); return res.end();
    }
    res.json({ rows, open: all.filter(a => !a.seen).length, people: [...new Map(all.map(a => [a.username, a.name])).entries()].map(([username, name]) => ({ username, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi')) });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/self-edits'); }
});
router.post('/self-edits/:id/seen', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xác nhận cảnh báo');
    const me = req.freshUser, note = String(req.body?.note || '').trim().slice(0, 300); let hit = null;
    await withLockedAppDataValue(ALERTS_KEY, (cur) => (cur || []).map(a => {
      if (a.id !== req.params.id) return a;
      if (a.username === me.username) throw new HttpError(403, 'Không tự xác nhận cảnh báo của chính mình được');
      if (a.seen) throw new HttpError(409, `${a.seen.name} đã xem cảnh báo này rồi`);
      hit = { ...a, seen: { by: me.username, name: me.name || me.username, at: attendance.nowVN(), note } }; return hit;
    }));
    if (!hit) throw new HttpError(404, 'Không tìm thấy cảnh báo');
    log(req, 'SELF_EDIT_SEEN', hit.username, `Đã xem cảnh báo tự sửa công ${hit.day} ${hit.time}: ${hit.what}${note ? `. Ghi chú: ${note}` : ''}`);
    res.json({ ok: true, item: hit });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/self-edits/seen'); }
});

module.exports = Object.assign(router, { loadPeople, toEmployee, buildRows, breathe, withLeaveDays, assertNotWorked }); // dùng lại ở routes/annualLeave.js
