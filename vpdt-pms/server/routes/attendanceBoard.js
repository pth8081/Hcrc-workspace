// routes/attendanceBoard.js — "Bảng Công & Giải Trình" (Công & Phép) + màn Kết Nối Máy Chấm Công. Mount ở /api/attendance-board.
// 3 phạm vi xem: self = của mình; approve = người mình được duyệt nghỉ phép (canApproveLeaveRequest); manage = toàn công ty.
const express = require('express');
const router = express.Router();
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { getAppDataValue } = require('../lib/appData');
const { getAllForCollection, createForCollection, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const { queryAttendance, getAttendanceRecord } = require('../lib/attendanceStore');
const { getSourceConfig, sanitizeSourceConfig, buildSourceConfig, saveSourceConfig, fetchPunchDays } = require('../lib/attendanceSource');
const { runAttendanceSync, STATE_KEY } = require('../jobs/attendanceClockSync');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { resolveProfileDisplayName } = require('../lib/employeeProfile');
const { findLockedPayrollPeriodForDate } = require('../lib/payroll');
const { insertSystemLog } = require('../lib/systemLogStore');
const attendance = require('../lib/attendance');
const board = require('../lib/attendanceBoard');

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
  return { profiles: profiles || [], hrProcesses, users, userByName, processById };
}
function toEmployee(p, people) {
  const proc = people.processById.get(p.processId);
  const user = people.userByName.get(p.username);
  const posType = user ? user.posType : proc?.employeePosType;
  return {
    code: p.employeeCode, username: p.username || null, name: resolveProfileDisplayName(p, user ? [user] : [], proc ? [proc] : []),
    dept: user?.dept || proc?.employeeDept || '', workModel: posType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS',
    active: p.status === 'ACTIVE' && !!(user || proc), startDate: String(p.joinDateAtHcrc || proc?.startDate || '').slice(0, 10)
  };
}
async function buildRows(employees, from, to) {
  const codes = employees.map(e => e.code);
  const wanted = new Set(codes);
  const [records, leaves, roster, shiftTemplates, hoConfig, publicHolidays, state, source] = await Promise.all([
    queryAttendance({ from, to, employeeCodes: codes }), getAllForCollection('leaveRequests'), getAllForCollection('shiftRoster'), getAppDataValue('shiftTemplates'),
    getAppDataValue('attendanceHoConfig'), getAppDataValue('publicHolidays'), getAppDataValue(STATE_KEY), getSourceConfig()
  ]);
  const now = new Date();
  // Chỉ kết luận vắng cho những ngày chắc chắn đã lấy dữ liệu máy chấm công: từ ngày bắt đầu lấy tới hôm trước lượt lấy gần nhất.
  let absentTo = null;
  if (state?.lastOkAt) { const d = new Date(state.lastOkAt); d.setDate(d.getDate() - 1); absentTo = attendance.localDateStr(d); }
  return {
    hoConfig, state,
    rows: board.buildBoard({
      employees, records, leaves: leaves.filter(l => wanted.has(l.employeeCode) && l.fromDate <= to && l.toDate >= from),
      shiftRoster: roster.filter(r => wanted.has(r.employeeCode) && r.workDate >= from && r.workDate <= to), shiftTemplates, hoConfig, publicHolidays,
      from, to, today: attendance.localDateStr(now), nowMinutes: now.getHours() * 60 + now.getMinutes(), absentFrom: absentTo ? source.syncFrom : null, absentTo
    })
  };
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

// Bảng công của chính mình.
router.get('/self', async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const { from, to } = readRange(req.query);
    const people = await loadPeople(req);
    const profile = people.profiles.find(p => p.username && p.username === req.freshUser.username);
    if (!profile) return res.json({ rows: [], summary: board.summarizeBoard([]), explainDays: board.DEFAULT_EXPLAIN_DAYS });
    const { rows, hoConfig } = await buildRows([toEmployee(profile, people)], from, to);
    rows.sort((a, b) => b.workDate.localeCompare(a.workDate));
    res.json({ rows, summary: board.summarizeBoard(rows), explainDays: board.explainDays(hoConfig) });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/self'); }
});

// Giải trình đang chờ mình duyệt.
router.get('/pending', async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab')) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const people = await loadPeople(req);
    const mine = people.profiles.filter(p => p.username && attendance.canApproveLeaveRequest(req.freshUser, people.users, p.username)).map(p => toEmployee(p, people));
    const today = attendance.localDateStr(new Date());
    const start = new Date(); start.setDate(start.getDate() - (MAX_DAYS - 1));
    const { rows } = mine.length ? await buildRows(mine, attendance.localDateStr(start), today) : { rows: [] };
    res.json({ rows: rows.filter(r => r.explain?.status === 'PENDING').sort((a, b) => a.workDate.localeCompare(b.workDate)) });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board/pending'); }
});

// Toàn công ty: tổng hợp + 1 trang. all=1 (xuất Excel): trả hết dòng khớp bộ lọc.
router.get('/', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem bảng công toàn công ty');
    const { from, to } = readRange(req.query);
    const people = await loadPeople(req);
    const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
    const dept = String(req.query.dept || ''), words = String(req.query.q || '').split(/[\n,;]+/).map(s => norm(s.trim())).filter(Boolean);
    const all = people.profiles.map(p => toEmployee(p, people));
    const depts = [...new Set(all.filter(e => e.active).map(e => e.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
    const employees = all.filter(e => (!dept || e.dept === dept) && (!words.length || words.some(w => norm(e.code).includes(w) || norm(e.name).includes(w))));
    const { rows, state } = employees.length ? await buildRows(employees, from, to) : { rows: [], state: null };
    const filter = STATUS_FILTERS[req.query.status];
    const list = (filter ? rows.filter(filter) : rows).sort((a, b) => b.workDate.localeCompare(a.workDate) || a.dept.localeCompare(b.dept, 'vi') || a.employeeCode.localeCompare(b.employeeCode));
    const pageSize = req.query.all ? list.length || 1 : 50;
    const pages = Math.max(1, Math.ceil(list.length / pageSize));
    const page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1));
    res.json({ rows: list.slice((page - 1) * pageSize, page * pageSize), total: list.length, page, pages, summary: board.summarizeBoard(rows), depts, lastOkAt: state?.lastOkAt || null });
  } catch (err) { sendCatchError(res, err, 'GET /api/attendance-board'); }
});

async function assertPeriodOpen(workDate) {
  const locked = findLockedPayrollPeriodForDate(await getAllForCollection('payrollPeriods'), workDate);
  if (locked) throw new HttpError(409, `Ngày này thuộc kỳ lương "${locked.periodName}" đã chốt, không giải trình được nữa`);
}
async function shiftData(employeeCode, workDate) {
  const [attendanceHoConfig, publicHolidays, shiftTemplates, roster] = await Promise.all([getAppDataValue('attendanceHoConfig'), getAppDataValue('publicHolidays'), getAppDataValue('shiftTemplates'), getAllForCollection('shiftRoster')]);
  return { attendanceHoConfig, publicHolidays, shiftTemplates, shiftRoster: roster.filter(r => r.employeeCode === employeeCode && r.workDate === workDate) };
}
const saveRecord = (rec, isNew) => (isNew ? createForCollection('attendanceRecords', () => rec, { skipExisting: true }) : withLockedRecordForCollection('attendanceRecords', rec.id, () => rec));

// Nhân viên gửi (hoặc sửa lúc còn chờ duyệt) giải trình của CHÍNH MÌNH: mã nhân viên lấy từ phiên đăng nhập.
router.post('/explain', async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền dùng mục này');
    const workDate = String(req.body?.workDate || '');
    if (!isDate(workDate)) throw new HttpError(400, 'Ngày không hợp lệ');
    const people = await loadPeople(req);
    const profile = people.profiles.find(p => p.username && p.username === req.freshUser.username);
    if (!profile) throw new HttpError(400, 'Tài khoản của bạn chưa liên kết Hồ Sơ Nhân Sự');
    const emp = toEmployee(profile, people);
    await assertPeriodOpen(workDate);
    await withAppLock(`attendanceRecords:${emp.code}:${workDate}`, async () => {
      const { rows, hoConfig } = await buildRows([emp], workDate, workDate);
      const row = rows[0];
      if (!row || !row.flags.length) throw new HttpError(400, 'Ngày này không có gì cần giải trình');
      const limit = board.explainDays(hoConfig);
      if (board.daysBetween(workDate, attendance.localDateStr(new Date())) > limit) throw new HttpError(400, `Đã quá hạn giải trình (${limit} ngày). Vui lòng liên hệ Nhân Sự.`);
      const current = await getAttendanceRecord(emp.code, workDate);
      const explain = attendance.buildExplain(req.body, row.flags, current, req.freshUser);
      await saveRecord({ ...(current || attendance.absentRecord(emp.code, workDate, emp.workModel)), explain }, !current);
    });
    res.json({ ok: true });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/explain'); }
});

router.post('/decide', async (req, res) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab')) throw new HttpError(403, 'Bạn không có quyền duyệt giải trình');
    const employeeCode = String(req.body?.employeeCode || ''), workDate = String(req.body?.workDate || ''), approve = req.body?.approve === true;
    if (!isDate(workDate)) throw new HttpError(400, 'Ngày không hợp lệ');
    const people = await loadPeople(req);
    const profile = people.profiles.find(p => p.employeeCode === employeeCode);
    if (!profile?.username || !attendance.canApproveLeaveRequest(req.freshUser, people.users, profile.username)) throw new HttpError(403, 'Bạn không có quyền duyệt giải trình của nhân viên này');
    if (!approve && !String(req.body?.reason || '').trim()) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
    await assertPeriodOpen(workDate);
    const appData = await shiftData(employeeCode, workDate);
    await withAppLock(`attendanceRecords:${employeeCode}:${workDate}`, async () => {
      const current = await getAttendanceRecord(employeeCode, workDate);
      if (!current) throw new HttpError(404, 'Không tìm thấy giải trình');
      // Người duyệt đang xem bản nào thì duyệt đúng bản đó: nhân viên vừa sửa lại thì phải xem lại.
      if (req.body?.sentAt && current.explain?.sentAt !== req.body.sentAt) throw new HttpError(409, 'Nhân viên vừa sửa giải trình này, vui lòng Làm Mới để xem lại');
      await saveRecord(attendance.decideExplain(current, approve, req.freshUser, req.body?.reason, toEmployee(profile, people).workModel, appData), false);
    });
    log(req, approve ? 'EXPLAIN_APPROVE' : 'EXPLAIN_REJECT', employeeCode, `${approve ? 'Duyệt' : 'Từ chối'} giải trình công ${employeeCode} ngày ${workDate}`);
    res.json({ ok: true });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/decide'); }
});

// ===== Kết nối CSDL máy chấm công =====
router.get('/source', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem mục này');
    const state = (await getAppDataValue(STATE_KEY)) || {};
    const { lastRunAt, lastOkAt, lastError, lastResult, unmatched, unmatchedTotal } = state;
    // Thông tin máy chủ chỉ dành cho Quản Trị Viên.
    res.json({ config: isAdmin(req.freshUser) ? sanitizeSourceConfig(await getSourceConfig()) : null, state: { lastRunAt, lastOkAt, lastError: isAdmin(req.freshUser) ? lastError : lastError ? 'Lượt lấy gần nhất bị lỗi, báo Quản Trị Viên' : null, lastResult, unmatched: unmatched || [], unmatchedTotal: unmatchedTotal || 0 } });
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
    try { rows = await fetchPunchDays(cfg, attendance.localDateStr(from), attendance.localDateStr(to)); } catch (err) {
      if (err instanceof HttpError) throw err;
      return res.status(400).json({ error: `Không đọc được dữ liệu: ${err.message}` });
    }
    const last = rows.map(r => r.LastAt).sort().at(-1) || null;
    res.json({ ok: true, days: rows.length, employees: new Set(rows.map(r => r.EmployeeCode).filter(Boolean)).size, stores: [...new Set(rows.map(r => r.StoreCode).filter(Boolean))].sort(), last });
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/source/test'); }
});
router.post('/source/sync', async (req, res) => {
  try {
    if (!canManage(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền đồng bộ');
    res.json(await runAttendanceSync({ force: true }));
  } catch (err) { sendCatchError(res, err, 'POST /api/attendance-board/source/sync'); }
});

module.exports = router;
