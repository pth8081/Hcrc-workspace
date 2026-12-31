// routes/overtime.js — Làm thêm giờ (v32.99). Mount tại /api/overtime.
//   Nhân viên: GET /mine, POST /preview, POST / (nộp), POST /:id/cancel
//   Quản lý trực tiếp (theo managerUsername của Cơ Cấu Tổ Chức): GET /pending, POST /:id/decide
//   Nhân Sự (hrAttendanceManage): GET /settle, POST /settle, POST /:id/reopen, GET /comp, GET|PUT /config
const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { requireApprovalGrant } = require('../lib/approvalAuth');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, withAppLock, withLockedRecordForCollection } = require('../lib/recordStore');
const { queryRoster } = require('../lib/rosterStore');
const { queryAttendance } = require('../lib/attendanceStore');
const { queryPunches } = require('../lib/attendancePunchStore');
const { queryOvertime, getOvertime, insertOvertime, updateOvertime } = require('../lib/overtimeStore');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { resolveProfileDisplayName } = require('../lib/employeeProfile');
const { notifyUsers } = require('../lib/notifications');
const { insertSystemLog } = require('../lib/systemLogStore');
const { sendCatchError } = require('../lib/errorResponse');
const { buildMultiSheetWorkbook } = require('../lib/adminExport');
const { HttpError } = require('../lib/httpErrors');
const attendance = require('../lib/attendance');
const infoRequest = require('../lib/infoRequest');
const esign = require('../lib/esign');
const ot = require('../lib/overtime');
const flow = require('../lib/attendanceFlow');
const gap = require('../lib/flowApproverGap');
const { setCredit } = require('../lib/leaveCredit');

const router = express.Router();
const CONFIG_KEY = 'overtimeConfig';
const MAX_SETTLE = 100;
const today = () => attendance.localDateStr(new Date());
const vnDay = (d) => d.split('-').reverse().join('/');
const canSeeManage = (u) => !!(u?.perms?.admin || u?.perms?.hrAttendanceManage) && hasModuleAccessServer(u, 'hrAttendanceManageTab');
// Chốt công/tiền: phải thật sự có quyền Quản Lý Công/Phép, không có ngoại lệ cho Quản Trị (cùng quy tắc duyệt nghỉ phép).
const canSettle = (u) => !!u?.perms?.hrAttendanceManage && hasModuleAccessServer(u, 'hrAttendanceManageTab');

router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendance')) return res.status(403).json({ error: 'Module Công & Phép đã bị khoá cho tài khoản của bạn' });
  next();
});
const guard = (allow, message) => (req, res, next) => (allow(req.freshUser) ? next() : res.status(403).json({ error: message }));
const manageOnly = guard(canSeeManage, 'Bạn không có quyền xem mục này');
const settleOnly = guard(canSettle, 'Cần quyền Quản Lý Công/Phép để chốt làm thêm');
const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { await gap.onError(req, err); sendCatchError(res, err, `${req.method} /api/overtime${label}`); } };
function log(req, actionType, targetObject, description) {
  insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType, targetObject: String(targetObject), description, status: 'SUCCESS' })
    .catch(e => console.error('Lỗi ghi nhật ký hệ thống (Làm Thêm):', e.message));
}
// Thông báo trong ứng dụng; lỗi ở đây không làm hỏng thao tác chính.
const notify = (names, title, message) => notifyUsers(names, 'OVERTIME', title, message, '/overtime').catch(e => console.error('⛔ Làm Thêm: không gửi được thông báo —', e.message));

async function loadContext(req) {
  const [profiles, hrProcesses, attendanceHoConfig, publicHolidays, shiftTemplates, saved, flowConfig] = await Promise.all([
    getAppDataValue('employeeProfiles'), getAllForCollection('hrProcesses'), getAppDataValue('attendanceHoConfig'), getAppDataValue('publicHolidays'), getAppDataValue('shiftTemplates'), getAppDataValue(CONFIG_KEY), getAppDataValue(flow.CONFIG_KEY)
  ]);
  const users = req.allUsers || [];
  return { profiles: require('../lib/workIdentity').withAccounts(profiles || [], users), hrProcesses, users, userByName: new Map(users.map(u => [u.username, u])), base: { attendanceHoConfig, publicHolidays, shiftTemplates }, config: ot.resolveConfig(saved), flow: flow.context(flowConfig, users) };
}
function personOf(code, c) {
  const profile = c.profiles.find(p => p.employeeCode === code);
  if (!profile) return null;
  const user = c.userByName.get(profile.username), proc = c.hrProcesses.filter(p => p.id === profile.processId);
  // Đã nghỉ việc: lấy cách chấm công từ quy trình Offboarding để vẫn chốt được các ngày làm trước khi nghỉ.
  const off = attendance.findCompletedOffboardingForProfile(profile, c.hrProcesses);
  const model = off ? { workModel: off.employeePosType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS', dept: off.employeeDept } : attendance.resolveWorkModelForEmployeeCode(code, { employeeProfiles: [profile], users: c.users, hrProcesses: c.hrProcesses });
  return { code, username: profile.username || null, profile, user, name: resolveProfileDisplayName(profile, user ? [user] : [], proc) || code, dept: user?.dept || model?.dept || '', workModel: model?.workModel || null, jobTitle: user?.jobTitle || '', lastDay: off?.lastWorkingDate || null };
}
const myPerson = (req, c) => { const p = c.profiles.find(x => x.username && x.username === req.freshUser.username); return p ? personOf(p.employeeCode, c) : null; };
// Các bước quản lý theo Quy Trình Duyệt (lib/attendanceFlow.js), status PENDING; xong hết thì APPROVED, chờ Nhân Sự chốt ở dưới. Chưa có người duyệt nào thì Nhân Sự duyệt.
const approvalOf = (r) => r?.approval || { step1: true, step2: true, passed: [] };
function waitingFor(person, c, r) { const w = flow.waiting(person?.user || null, approvalOf(r), c.flow); return w.hr ? { ...w, usernames: w.usernames.filter(n => canSettle(c.userByName.get(n))) } : w; }
// null: không được duyệt; substitute: Nhân Sự duyệt thay.
function decideAction(user, person, c, r) {
  if (!person || !person.username || person.username === user.username) return null;
  const act = flow.actionFor(user, person.user || null, approvalOf(r), c.flow);
  return act && ((act.step && !act.substitute) || canSettle(user) ? act : null);
}
const ctxOf = (person, roster, c) => ({ ...c.base, workModel: person.workModel, dept: person.dept, employeeCode: person.code, roster: roster.filter(r => r.employeeCode === person.code) });
async function rosterFor(people, from, to) {
  const codes = people.filter(p => p?.workModel === 'SHIFT_BASED').map(p => p.code);
  return codes.length ? queryRoster({ from: ot.addDays(from, -8), to: ot.addDays(to, 8), employeeCodes: codes }) : [];
}
const parseId = (v) => { const id = Number(v); if (!Number.isSafeInteger(id)) throw new HttpError(400, 'id không hợp lệ'); return id; };
const comma = (n) => String(n).replace('.', ',');

// Bản gửi về trình duyệt: kèm tên, người duyệt, hệ số dự kiến.
// Dấu của đơn lúc người duyệt xem: nội dung hay bước duyệt đổi là dấu đổi, duyệt nhiều đơn dựa vào đó để không duyệt bản chưa xem (v33.74).
const stampOf = (r) => require('crypto').createHash('sha1').update(JSON.stringify([r.workDate, r.startTime, r.endTime, r.breakMinutes, r.category || null, r.content, r.status, r.approval?.passed || [], (r.approval?.log || []).length, r.infoRequests || null])).digest('hex').slice(0, 16);
function view(r, person, c, extra = {}) {
  return { ...r, ...(r.status === 'PENDING' ? { stamp: stampOf(r) } : {}), name: person?.name || r.employeeCode, dept: person?.dept || r.dept || '', jobTitle: person?.jobTitle || '', managerName: r.status === 'PENDING' ? waitingFor(person, c, r).text : r.managerName || '', ...extra };
}
function planned(r, person, roster, c) {
  const ctx = ctxOf(person, roster, c), calc = ot.isHolidayShift(r) ? ot.computeHours(r.workDate, ot.holidayShiftWindows(r.workDate, ctx), ctx, c.config, 0, 'HOLIDAY_SHIFT') : ot.computeHours(r.workDate, [ot.rangeOf(r)], ctx, c.config, r.breakMinutes);
  return { hours: calc.hours, weighted: calc.weighted, bands: calc.bands, split: splitOf(calc, c.config), compExpiresOn: ot.compExpiry(r.workDate, c.config, today(), ot.categoryOf(r)) };
}
// Số đi theo cách chốt Lương + Nghỉ bù: số giờ vào lương (đã nhân hệ số lương), số giờ cộng nghỉ bù.
function splitOf(calc, config) { const rest = ot.restHours(calc.bands, config.payRate); return { pay: ot.round2(calc.weighted - rest), comp: rest }; }
function yearRange(day) { return { from: `${day.slice(0, 4)}-01-01`, to: `${day.slice(0, 4)}-12-31` }; }
function limitInfo(rows, day, hours, c, exceptId) {
  const month = ot.usedHours(rows, day.slice(0, 7), exceptId), year = ot.usedHours(rows, day.slice(0, 4), exceptId);
  return { month, year, maxMonth: c.config.maxHoursMonth, maxYear: c.config.maxHoursYear, overMonth: c.config.maxHoursMonth > 0 && month + hours > c.config.maxHoursMonth, overYear: c.config.maxHoursYear > 0 && year + hours > c.config.maxHoursYear };
}
async function balanceOf(code, day = today()) {
  const [requests, leaves, balances, holidays] = await Promise.all([queryOvertime({ employeeCodes: [code], settlement: 'COMP' }), getAllForCollection('leaveRequests'), getAllForCollection('leaveBalances'), getAppDataValue('publicHolidays')]);
  return ot.compBalance(ot.creditsOf(requests, ot.openingOf(balances, code)), ot.debitsOf(leaves.filter(l => l.employeeCode === code), holidays), day);
}

// ===== Nhân viên =====
router.get('/mine', wrap('/mine', async (req, res) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền xem mục này');
  const c = await loadContext(req), me = myPerson(req, c);
  if (!me) return res.json({ requests: [], noProfile: true });
  const rows = await queryOvertime({ employeeCodes: [me.code] });
  const recent = rows.filter(r => r.workDate >= ot.addDays(today(), -400));
  const roster = recent.length ? await rosterFor([me], recent.at(-1).workDate, recent[0].workDate) : [];
  res.json({
    requests: recent.map(r => view(r, me, c, r.status === 'SETTLED' ? {} : { planned: planned(r, me, roster, c) })), monthHours: ot.usedHours(rows, today().slice(0, 7)), balance: await balanceOf(me.code),
    hoursPerDay: Number(c.base.attendanceHoConfig?.standardHoursPerDay) || 8, managerName: waitingFor(me, c).text, lateDays: c.config.lateDays
  });
}));
async function readNew(req) {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền dùng mục này');
  const c = await loadContext(req), me = myPerson(req, c);
  if (!me || me.profile.status === 'INACTIVE') throw new HttpError(400, 'Tài khoản của bạn chưa liên kết Hồ Sơ Nhân Sự đang hoạt động');
  if (!me.workModel) throw new HttpError(400, 'Chưa xác định được cách chấm công của bạn, vui lòng liên hệ Nhân Sự');
  return { c, me };
}
// Xem trước số giờ và hệ số trong lúc nhập, chưa lưu.
router.post('/preview', wrap('/preview', async (req, res) => {
  const { c, me } = await readNew(req), day = String(req.body?.workDate || '');
  if (!ot.isDay(day)) throw new HttpError(400, 'Vui lòng chọn ngày làm thêm');
  const [rows, roster] = await Promise.all([queryOvertime({ employeeCodes: [me.code] }), rosterFor([me], day, day)]);
  const valid = ot.validateRequest({ ...req.body, content: req.body?.content || '-' }, { ctx: ctxOf(me, roster, c), config: c.config, today: today(), mine: rows });
  const plan = planned(valid, me, roster, c);
  res.json({ planned: plan, settleDefault: c.config.settleDefault, compBy: c.config.compBy, hoursPerDay: Number(c.base.attendanceHoConfig?.standardHoursPerDay) || 8, limit: limitInfo(rows, day, plan.hours, c), managerName: c.flow.config.steps.OVERTIME.step1 ? waitingFor(me, c).text : 'Nhân Sự' });
}));
router.post('/', wrap('', async (req, res) => {
  const { c, me } = await readNew(req), day = String(req.body?.workDate || '');
  if (!ot.isDay(day)) throw new HttpError(400, 'Vui lòng chọn ngày làm thêm');
  gap.assertReady(me.user, c.flow, 'đơn làm thêm', (m) => new HttpError(409, m), { managers: c.flow.config.steps.OVERTIME.step1, resigned: gap.resignedOf(c.profiles) }); // có bước không còn ai duyệt thì chặn gửi
  const roster = await rosterFor([me], day, day);
  const record = await withAppLock(`overtime:${me.code}`, async () => {
    const valid = ot.validateRequest(req.body, { ctx: ctxOf(me, roster, c), config: c.config, today: today(), mine: await queryOvertime({ employeeCodes: [me.code] }) });
    return insertOvertime({ ...valid, employeeCode: me.code, dept: me.dept, status: c.flow.config.steps.OVERTIME.step1 ? 'PENDING' : 'APPROVED', approval: flow.newApproval('OVERTIME', c.flow.config), creator: req.freshUser.username, creatorName: me.name, createdAt: attendance.nowVN() });
  });
  const text = `${me.name}: ${vnDay(record.workDate)}, ${record.startTime} – ${record.endTime}. ${record.content}`;
  // Tắt bước 1: đơn vào thẳng danh sách Nhân Sự chốt, không cần ai duyệt trước.
  const approvers = record.status === 'PENDING' ? waitingFor(me, c).usernames : [];
  if (approvers.length) await notify(approvers, 'Đơn làm thêm cần bạn duyệt', text);
  res.json({ ok: true, item: view(record, me, c) });
}));
router.post('/:id/cancel', wrap('/cancel', async (req, res) => {
  const c = await loadContext(req), me = myPerson(req, c);
  const item = await updateOvertime(parseId(req.params.id), (r) => {
    if (!me || r.employeeCode !== me.code) throw new HttpError(403, 'Bạn chỉ được huỷ đơn của chính mình');
    if (ot.isHolidayShift(r)) throw new HttpError(400, 'Ca ngày lễ do hệ thống ghi nhận, không huỷ được');
    if (!['PENDING', 'APPROVED'].includes(r.status)) throw new HttpError(400, 'Đơn này không huỷ được nữa');
    return { ...r, status: 'CANCELLED', cancelledAt: attendance.nowVN() };
  });
  res.json({ ok: true, item });
}));

// ===== Người duyệt bước 1 =====
router.get('/pending', wrap('/pending', async (req, res) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab')) throw new HttpError(403, 'Bạn không có quyền xem mục này');
  const c = await loadContext(req);
  const people = c.profiles.filter(p => {
    const u = p.employeeCode && p.username && c.userByName.get(p.username);
    return u && u.username !== req.freshUser.username && (canSettle(req.freshUser) || flow.planOf(u, c.flow).steps.some(x => x.users.some(a => a.username === req.freshUser.username)));
  }).map(p => p.employeeCode);
  const rows = (await queryOvertime({ employeeCodes: people, statuses: ['PENDING'] })).map(r => { const person = personOf(r.employeeCode, c); return { r, person, act: decideAction(req.freshUser, person, c, r) }; }).filter(x => x.act);
  if (!rows.length) return res.json({ rows: [] });
  const days = rows.map(x => x.r.workDate).sort(), persons = rows.map(x => x.person);
  const [roster, history] = await Promise.all([rosterFor(persons, days[0], days.at(-1)), queryOvertime({ from: yearRange(days[0]).from, to: yearRange(days.at(-1)).to, employeeCodes: persons.map(p => p.code) })]);
  res.json({ rows: rows.map(({ r, person, act }) => { const plan = planned(r, person, roster, c); return view(r, person, c, { myAction: act.substitute ? 'SUBSTITUTE' : 'TURN', planned: plan, limit: limitInfo(history.filter(h => h.employeeCode === r.employeeCode), r.workDate, plan.hours, c, r.id) }); }).sort((a, b) => a.workDate.localeCompare(b.workDate)) });
}));
router.post('/:id/decide', requireApprovalGrant(q => q.body?.approve === true), wrap('/decide', async (req, res) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab')) throw new HttpError(403, 'Bạn không có quyền duyệt đơn làm thêm');
  const approve = req.body?.approve === true, reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (!approve && !reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  const c = await loadContext(req), { item, person } = await decideOne(req, c, req.params.id, approve, reason);
  res.json({ ok: true, item: view(item, person, c) });
}));
// Duyệt nhiều đơn làm thêm một lần (v33.74), body { items: [{ id, seen }] }. Cùng quy tắc với duyệt từng đơn; đơn lỗi thì bỏ qua và báo ra.
const MAX_BULK = 50;
router.post('/approve-bulk', requireApprovalGrant(), wrap('/approve-bulk', async (req, res) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab')) throw new HttpError(403, 'Bạn không có quyền duyệt đơn làm thêm');
  const items = Array.isArray(req.body?.items) ? req.body.items : []; if (!items.length) throw new HttpError(400, 'Chưa chọn đơn nào'); if (items.length > MAX_BULK) throw new HttpError(400, `Mỗi lần duyệt tối đa ${MAX_BULK} đơn`);
  const c = await loadContext(req), out = [], done = new Set(), tell = new Map();
  for (const x of items) {
    const id = Number(x?.id); if (done.has(id)) continue; done.add(id);
    try { const { item, person } = await decideOne(req, c, id, true, '', { seen: String(x?.seen ?? ''), tell }); out.push({ id, name: person.name, status: item.status }); } catch (err) { if (!(err instanceof HttpError)) console.error('⛔ Làm thêm: lỗi duyệt nhiều đơn —', err.message); out.push({ id, error: err instanceof HttpError ? err.message : 'Lỗi máy chủ, vui lòng thử lại' }); }
  }
  for (const [u, names] of tell) await notify([u], names.length > 1 ? `${names.length} đơn làm thêm cần bạn duyệt` : 'Đơn làm thêm cần bạn duyệt', `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` và ${names.length - 5} người khác` : ''}`);
  res.json({ items: out });
}));
// bulk: { seen, tell }: đơn phải đúng bản đã xem, đúng lượt của mình; thông báo cho bước sau gom vào tell.
async function decideOne(req, c, rawId, approve, reason, bulk) {
  let person;
  const item = await updateOvertime(parseId(rawId), (r) => {
    person = personOf(r.employeeCode, c);
    const act = decideAction(req.freshUser, person, c, r);
    if (!act && r.status === 'PENDING') throw new HttpError(403, 'Bạn không phải người đang duyệt đơn này');
    if (r.status !== 'PENDING') throw new HttpError(409, 'Đơn này không còn chờ duyệt, vui lòng Làm Mới');
    if (bulk && act.substitute) throw new HttpError(403, 'Đơn đang chờ người khác duyệt. Muốn duyệt thay thì mở riêng đơn này');
    if (bulk && infoRequest.openOf(r)) throw new HttpError(409, 'Đơn đang chờ nhân viên bổ sung. Muốn duyệt luôn thì mở riêng đơn này');
    if (bulk && bulk.seen !== stampOf(r)) throw new HttpError(409, 'Đơn vừa thay đổi. Vui lòng Làm Mới rồi xem lại');
    const approval = approve ? flow.passStep(approvalOf(r), req.freshUser, person.user || null, c.flow, attendance.nowVN(), r) : r.approval;
    const base = approve ? infoRequest.settle(r, req.freshUser, attendance.nowVN()) : r;
    if (approve && !act.managersDone) return { ...base, approval };
    return { ...base, ...(approval ? { approval } : {}), status: approve ? 'APPROVED' : 'REJECTED', managerUsername: req.freshUser.username, managerName: req.freshUser.name || req.freshUser.username, managerAt: attendance.nowVN(), rejectReason: approve ? null : reason, rejectedBy: approve ? null : 'MANAGER' };
  });
  if (item.status === 'PENDING' && bulk) waitingFor(person, c, item).usernames.forEach(u => bulk.tell.set(u, [...(bulk.tell.get(u) || []), person.name]));
  else if (item.status === 'PENDING') await notify(waitingFor(person, c, item).usernames, 'Đơn làm thêm cần bạn duyệt', `${person.name}: ${vnDay(item.workDate)}, ${item.startTime} – ${item.endTime}. ${item.content}`);
  else await notify([person.username], approve ? 'Đơn làm thêm đã được duyệt' : 'Đơn làm thêm bị từ chối', `Ngày ${vnDay(item.workDate)}, ${item.startTime} – ${item.endTime}${approve ? '. Nhân Sự sẽ chốt sau khi có giờ chấm công.' : `. Lý do: ${reason}`}`);
  log(req, approve ? 'OVERTIME_APPROVE' : 'OVERTIME_REJECT', item.id, `${approve ? 'Duyệt' : 'Từ chối'} đơn làm thêm ${item.employeeCode} ngày ${item.workDate}${bulk ? ' (duyệt nhiều đơn)' : ''}`);
  return { item, person };
}

// Yêu Cầu Bổ Sung (lib/infoRequest.js): quản lý đang tới lượt, hoặc Nhân Sự lúc chờ chốt. Nhân viên trả lời ở Của Tôi, đơn vẫn ở bước đang chờ.
router.post('/:id/request-info', wrap('/request-info', async (req, res) => {
  const c = await loadContext(req); let person;
  const item = await updateOvertime(parseId(req.params.id), (r) => {
    person = personOf(r.employeeCode, c);
    if (!person?.username) throw new HttpError(409, 'Nhân viên này không còn tài khoản nên không bổ sung được');
    if (person.username === req.freshUser.username) throw new HttpError(403, 'Không xử lý được đơn của chính mình');
    if (!['PENDING', 'APPROVED'].includes(r.status)) throw new HttpError(409, 'Đơn này không còn chờ duyệt, vui lòng Làm Mới');
    const allowed = r.status === 'APPROVED' ? canSettle(req.freshUser) : hasModuleAccessServer(req.freshUser, 'hrAttendanceApproveTab') && decideAction(req.freshUser, person, c, r);
    if (!allowed) throw new HttpError(403, 'Bạn không phải người đang duyệt đơn này');
    return infoRequest.ask(r, req.freshUser, req.body?.comment, attendance.nowVN());
  });
  await notify([person.username], 'Đơn làm thêm cần bổ sung', `Ngày ${vnDay(item.workDate)}, ${item.startTime} – ${item.endTime}. ${infoRequest.openOf(item).comment}`);
  log(req, 'OVERTIME_REQUEST_INFO', item.id, `Yêu cầu bổ sung đơn làm thêm ${item.employeeCode} ngày ${item.workDate}`);
  res.json({ ok: true, item: view(item, person, c) });
}));
router.post('/:id/supplement', wrap('/supplement', async (req, res) => {
  const c = await loadContext(req), me = myPerson(req, c);
  const item = await updateOvertime(parseId(req.params.id), (r) => {
    if (!me || r.employeeCode !== me.code) throw new HttpError(403, 'Bạn chỉ được bổ sung đơn của chính mình');
    if (!['PENDING', 'APPROVED'].includes(r.status)) throw new HttpError(409, 'Đơn này không còn chờ duyệt');
    return infoRequest.answer(r, req.body?.answer, attendance.nowVN());
  });
  const last = item.infoRequests.at(-1);
  await notify([last.by], `${me.name} đã bổ sung đơn làm thêm`, `Ngày ${vnDay(item.workDate)}: ${last.answer}`);
  res.json({ ok: true, item: view(item, me, c) });
}));

// ===== Nhân Sự chốt =====
function readRange(q) {
  const from = String(q.from || ''), to = String(q.to || '');
  if (!ot.isDay(from) || !ot.isDay(to) || to < from) throw new HttpError(400, 'Khoảng ngày không hợp lệ');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 >= 62) throw new HttpError(400, 'Chọn tối đa 62 ngày mỗi lần xem');
  return { from, to };
}
// Dữ liệu để tính giờ thực tế cho nhiều đơn một lượt.
async function loadEvidence(requests, c) {
  if (!requests.length) return () => null;
  const persons = new Map([...new Set(requests.map(r => r.employeeCode))].map(code => [code, personOf(code, c)]));
  const days = requests.map(r => r.workDate).sort(), codes = [...persons.keys()], from = ot.addDays(days[0], -1), to = ot.addDays(days.at(-1), 2);
  const [records, roster, punches] = await Promise.all([
    queryAttendance({ from, to, employeeCodes: codes }), rosterFor([...persons.values()], days[0], days.at(-1)),
    // Kho lượt chấm gốc chỉ bổ sung (làm qua 0 giờ); chưa có bảng hoặc lỗi thì dùng bản ghi công.
    queryPunches({ from, toExclusive: ot.addDays(to, 1), employeeCodes: codes.map(x => x.toUpperCase()).slice(0, 1000), limit: 50000, count: false }).then(r => r.rows).catch(() => [])
  ]);
  const by = (list, key) => list.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) || []), x]), new Map());
  const recBy = by(records, x => x.employeeCode), punchBy = by(punches, x => x.employeeCode), rosterBy = by(roster, x => x.employeeCode);
  return (r) => {
    const person = persons.get(r.employeeCode);
    if (!person?.workModel) return null;
    const near = [ot.addDays(r.workDate, -1), r.workDate, ot.addDays(r.workDate, 1), ot.addDays(r.workDate, 2)]; // ca đêm nối sau có thể tan vào ngày thứ ba
    return { person, records: (recBy.get(r.employeeCode) || []).filter(x => near.includes(x.workDate)), punches: (punchBy.get(r.employeeCode.toUpperCase()) || []).map(p => p.at).filter(t => near.includes(t.slice(0, 10))), ctx: ctxOf(person, rosterBy.get(r.employeeCode) || [], c), config: c.config };
  };
}
// Qua giờ đăng ký 30 phút (chờ chấm về và đồng bộ) thì mới chốt được.
const isOver = (r) => new Date(`${r.workDate}T00:00:00`).getTime() + ot.rangeOf(r).end * 60000 + 30 * 60000 <= Date.now();
const exportLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `user:${req.freshUser.username}`, skip: (req) => req.query.format !== 'xlsx', message: { error: 'Bạn xuất Excel quá nhiều lần, vui lòng thử lại sau ít phút.' } });
const STATUS_TEXT = { PENDING: 'Chờ quản lý duyệt', APPROVED: 'Chờ Nhân Sự chốt', SETTLED: 'Đã chốt', REJECTED: 'Từ chối', CANCELLED: 'Đã huỷ' };
const COLUMNS = [['Mã NV', 'code', 12], ['Họ Tên', 'name', 26], ['Đơn Vị', 'dept', 26], ['Loại', 'kind', 12], ['Ngày', 'day', 12], ['Từ Giờ', 'from', 9], ['Đến Giờ', 'to', 9], ['Loại Làm Thêm', 'category', 18], ['Lý Do', 'content', 40], ['Quản Lý Duyệt', 'manager', 24], ['Giờ Thực Tế', 'hours', 12], ['Hệ Số', 'rate', 12], ['Giờ Quy Đổi', 'weighted', 12], ['Vào Lương (giờ × hệ số)', 'pay', 22], ['Cộng Nghỉ Bù (giờ)', 'comp', 18], ['Hạn Nghỉ Bù', 'expires', 14], ['Trạng Thái', 'status', 20], ['Kết Quả', 'result', 26]].map(([header, key, width]) => ({ header, key, width }));
const settleText = (r) => (r.status !== 'SETTLED' ? r.rejectReason || '' : r.settlement === 'SPLIT' ? `Tính lương tháng ${r.payMonth.split('-').reverse().join('/')}: ${comma(r.payHours)} giờ. Cộng ${comma(r.compHours)} giờ nghỉ bù${r.compExpiresOn ? `, hạn ${vnDay(r.compExpiresOn)}` : ''}` : r.settlement === 'PAY' ? `Tính lương tháng ${r.payMonth.split('-').reverse().join('/')}` : r.settlement === 'LEAVE' ? `Cộng ${String(r.leaveDays).replace('.', ',')} ngày phép năm ${r.leaveYear}` : `Cộng ${String(r.compHours).replace('.', ',')} giờ nghỉ bù`);
const payHoursOf = (r) => (r.settlement === 'PAY' ? r.result.weighted : r.settlement === 'SPLIT' ? r.payHours : 0);
const KIND_TEXT = (r) => (ot.isHolidayShift(r) ? 'Ca ngày lễ' : 'Làm thêm');
router.get('/settle', manageOnly, exportLimiter, wrap('/settle', async (req, res) => {
  const { from, to } = readRange(req.query), c = await loadContext(req), status = String(req.query.status || 'APPROVED'), dept = String(req.query.dept || ''), kind = String(req.query.kind || '');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase(), q = norm(String(req.query.q || '').trim());
  const all = (await queryOvertime({ from, to })).filter(r => !kind || (kind === 'HOLIDAY_SHIFT') === ot.isHolidayShift(r)).map(r => ({ r, person: personOf(r.employeeCode, c) })).filter(({ r, person }) => (!dept || (person?.dept || r.dept) === dept) && (!q || norm(r.employeeCode).includes(q) || norm(person?.name).includes(q)));
  const picked = all.filter(({ r }) => status === 'ALL' || r.status === status);
  const evidence = await loadEvidence(picked.filter(x => x.r.status === 'APPROVED').map(x => x.r), c);
  const rows = picked.map(({ r, person }) => {
    const e = r.status === 'APPROVED' ? evidence(r) : null, over = isOver(r);
    const actual = e && over ? ot.computeActual(r, e) : null;
    return view(r, person, c, { over, actual, defaultAction: person?.lastDay ? 'PAY' : c.config.settleDefault, own: person?.username === req.freshUser.username });
  });
  if (req.query.format === 'xlsx') {
    const wb = buildMultiSheetWorkbook([{ sheetName: 'LamThem', columns: COLUMNS, rows: rows.map(r => { const x = r.result || r.actual; return { code: r.employeeCode, name: r.name, dept: r.dept, kind: KIND_TEXT(r), category: ot.isHolidayShift(r) ? '' : ot.CATEGORIES[ot.categoryOf(r)], pay: r.status !== 'SETTLED' ? '' : payHoursOf(r), comp: r.compHours ?? '', expires: r.compExpiresOn ? vnDay(r.compExpiresOn) : '', day: vnDay(r.workDate), from: r.startTime, to: r.endTime, content: r.content, manager: r.managerAt ? r.managerName : '', hours: x?.hours ?? '', rate: (x?.bands || []).map(b => `x${b.rate}`).join(', '), weighted: x?.weighted ?? '', status: STATUS_TEXT[r.status], result: settleText(r) }; }) }]);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="LamThem_${from}_${to}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }
  const settled = all.map(x => x.r).filter(r => r.status === 'SETTLED'), sum = (l, f) => ot.round2(l.reduce((s, r) => s + f(r), 0));
  res.json({
    rows, canSettle: canSettle(req.freshUser), settle: { payRate: c.config.payRate, compBy: c.config.compBy, hoursPerDay: Number(c.base.attendanceHoConfig?.standardHoursPerDay) || 8 }, depts: [...new Set(c.users.filter(u => u.active !== false).map(u => u.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')),
    summary: { pending: all.filter(x => x.r.status === 'PENDING').length, waiting: all.filter(x => x.r.status === 'APPROVED').length, pay: sum(settled, payHoursOf), comp: sum(settled.filter(r => ['COMP', 'SPLIT'].includes(r.settlement)), r => r.compHours || 0), leave: sum(settled.filter(r => r.settlement === 'LEAVE'), r => r.leaveDays) }
  });
}));
// Kỳ lương nhận tiền làm thêm: tháng của ngày làm; tháng đó đã gửi duyệt hoặc đã chốt lương thì chuyển sang tháng kế tiếp còn mở.
function openPayMonth(workDate, periods) {
  let [y, m] = workDate.split('-').map(Number);
  for (let i = 0; i < 24; i++) {
    const p = periods.find(x => Number(x.periodYear) === y && Number(x.periodMonth) === m);
    if (!p || p.status === 'DRAFT') return `${y}-${String(m).padStart(2, '0')}`;
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  throw new HttpError(409, 'Không tìm thấy kỳ lương còn mở để tính làm thêm');
}
// Kỳ lương đang Nháp mà tiền làm thêm vừa đổi: đánh dấu để phải Tính Lương lại trước khi gửi duyệt (lib/payroll.js). false: kỳ không còn Nháp.
async function touchPeriod(payMonth, periods) {
  const [y, m] = payMonth.split('-').map(Number), p = periods.find(x => Number(x.periodYear) === y && Number(x.periodMonth) === m);
  if (!p) return true;
  let ok = false;
  await withLockedRecordForCollection('payrollPeriods', p.id, (cur) => { ok = cur.status === 'DRAFT'; return ok ? { ...cur, overtimeChangedAtMs: Date.now() } : cur; });
  return ok;
}
// Kỳ lương đã được tính lại SAU thời điểm ghi đơn thì lần tính đó đã theo đúng trạng thái đơn, dù kỳ vừa được gửi duyệt.
const calculatedAfter = (payMonth, periods, at) => periods.some(p => `${p.periodYear}-${String(p.periodMonth).padStart(2, '0')}` === payMonth && p.calculatedAtMs > at);
const unsettled = ({ payRate, payHours, settlement, result, payMonth, compHours, compExpiresOn, leaveDays, leaveYear, settledBy, settledByName, settledAt, settledDay, eSigns, voidedSigns = [], ...rest }) => ({ ...rest, status: 'APPROVED', ...(eSigns?.length ? { voidedSigns: [...voidedSigns, ...eSigns].slice(-20) } : {}) }); // giữ dấu vết ai đã ký lần chốt trước
// { items: [{ id, action?, category?, manual? }], action, reason }. action: SPLIT | PAY | COMP | LEAVE | REJECT, ghi trên từng đơn hoặc chung cả lượt (từ chối chỉ ghi chung). Từng đơn độc lập: đơn lỗi được báo lại, đơn khác vẫn chốt.
router.post('/settle', settleOnly, requireApprovalGrant(q => q.body?.action !== 'REJECT'), wrap('/settle', async (req, res) => {
  const { items, action: common } = req.body || {}, reject = common === 'REJECT', reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (!Array.isArray(items) || !items.length || items.length > MAX_SETTLE) throw new HttpError(400, `Mỗi lượt chốt từ 1 đến ${MAX_SETTLE} đơn`);
  const actionOf = (x) => (reject ? 'REJECT' : x?.action ?? common);
  if (!reject && items.some(x => !Object.hasOwn(ot.SETTLE, String(actionOf(x))))) throw new HttpError(400, 'Chưa chọn cách chốt');
  if (!reject && items.some(x => x?.category !== undefined && !Object.hasOwn(ot.CATEGORIES, String(x.category)))) throw new HttpError(400, 'Loại làm thêm không hợp lệ');
  if (reject && !reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  const c = await loadContext(req), ids = items.map(x => parseId(x?.id));
  const found = (await Promise.all([...new Set(ids)].map(getOvertime))).filter(Boolean);
  const evidence = reject ? () => null : await loadEvidence(found.filter(r => r.status === 'APPROVED'), c);
  const done = [], failed = [], written = new Map();
  const intoPay = (a) => a === 'PAY' || a === 'SPLIT', anyPay = items.some(x => intoPay(actionOf(x)));
  let periods = anyPay ? await getAllForCollection('payrollPeriods') : [];
  // Bản ghi sau khi chốt. Gọi hai lần: trên bản đọc trước để biết có chốt được không, rồi trên bản mới nhất trong khoá dòng.
  const settle = (r, { action, category, manual }, payMonth, settled) => {
    const person = personOf(r.employeeCode, c);
    if (person?.username === req.freshUser.username) throw new HttpError(403, 'Không được tự chốt đơn của chính mình');
    if (r.status !== 'APPROVED') throw new HttpError(409, 'Đơn không còn chờ chốt');
    const by = { settledBy: req.freshUser.username, settledByName: req.freshUser.name || req.freshUser.username, settledAt: attendance.nowVN(), settledDay: today() };
    if (action === 'REJECT') return { ...r, ...by, status: 'REJECTED', rejectReason: reason, rejectedBy: 'HR' };
    const e = evidence(r);
    if (!e) throw new HttpError(400, 'Không xác định được hồ sơ hoặc cách chấm công của nhân viên');
    r = infoRequest.settle(r, req.freshUser, by.settledAt);
    if (category && !ot.isHolidayShift(r) && category !== ot.categoryOf(r)) r = { ...r, category, categoryBy: req.freshUser.username };
    if (!isOver(r)) throw new HttpError(400, 'Chưa qua giờ làm thêm');
    if (e.records.some(x => x.recordType === 'OVERTIME' && ot.worksOn(r, x.workDate))) throw new HttpError(409, 'Bảng công ngày này đã ghi loại "Tăng ca", chốt thêm sẽ tính hai lần');
    if (person.lastDay && r.workDate > person.lastDay) throw new HttpError(400, 'Ngày làm thêm sau ngày làm việc cuối cùng của nhân viên');
    if (person.lastDay && action !== 'PAY') throw new HttpError(400, 'Nhân viên đã nghỉ việc, không dùng được nghỉ bù hay phép. Hãy chọn Chỉ tính lương');
    if (payMonth && person.lastDay && payMonth > person.lastDay.slice(0, 7)) throw new HttpError(409, 'Nhân viên đã nghỉ việc và kỳ lương của tháng đó đã đóng, vui lòng xử lý ở Điều Chỉnh lương');
    const calc = manual ? ot.computeManual(r, manual, e) : ot.computeActual(r, e);
    if (!(calc.hours > 0)) throw new HttpError(400, 'Không có giờ làm thêm nào được tính. Nếu máy chấm công lỗi thì bấm Sửa Giờ');
    const twice = ot.doubleCounted(r, calc.slots, settled, e.ctx);
    if (twice) throw new HttpError(409, `Giờ này đã tính ở đơn ${KIND_TEXT(twice).toLowerCase()} ngày ${vnDay(twice.workDate)}. Mở lại đơn đó trước, hoặc từ chối đơn này; chỉ trùng một phần thì bấm Sửa Giờ phần còn lại`);
    const next = { ...r, ...by, status: 'SETTLED', settlement: action, payMonth: null, compHours: null, compExpiresOn: null, eSigns: esign.add(r, req.freshUser, 'Chốt giờ làm thêm', by.settledAt), result: { hours: calc.hours, weighted: calc.weighted, bands: calc.bands, slots: calc.slots, presence: calc.presence || null, manual: calc.manual || null, warnings: calc.warnings || [] } };
    const earned = c.config.compBy === 'ACTUAL' ? calc.hours : calc.weighted;
    if (action === 'PAY') return { ...next, payMonth };
    const expiresOn = ot.compExpiry(r.workDate, c.config, today(), ot.categoryOf(r));
    if (action === 'SPLIT') { const { pay, comp } = splitOf(calc, c.config); return { ...next, payMonth, payRate: c.config.payRate, payHours: pay, compHours: comp, compExpiresOn: comp > 0 ? expiresOn : null }; }
    if (action === 'LEAVE') return { ...next, leaveDays: ot.round2(earned / (Number(c.base.attendanceHoConfig?.standardHoursPerDay) || 8)), leaveYear: Number(today().slice(0, 4)) };
    return { ...next, compHours: earned, compExpiresOn: expiresOn };
  };
  const balances = found.length ? await getAllForCollection('leaveBalances') : []; // để gỡ phép cộng dở của đơn (máy chủ tắt giữa chừng ở lần chốt trước)
  const clearCredits = async (r, keepYear) => { for (const b of balances) if (b.employeeCode === r.employeeCode && b.otCredits?.[r.id] && b.year !== keepYear) await setCredit(r.employeeCode, b.year, r.id, 0); };
  for (const item of items) {
    const id = Number(item.id), action = actionOf(item), how = { action, category: item.category, manual: item.manual }, seen = found.find(r => r.id === id);
    try {
      if (!seen) throw new HttpError(404, 'Không tìm thấy đơn làm thêm');
      await withAppLock(`overtime:${seen.employeeCode}`, async () => { // mỗi nhân viên một lượt: hai người cùng chốt, mở lại, hoặc chốt hai đơn trùng giờ
        const settled = reject ? [] : await queryOvertime({ employeeCodes: [seen.employeeCode], from: ot.addDays(seen.workDate, -1), to: ot.addDays(seen.workDate, 1), statuses: ['SETTLED'] });
        let payMonth = null;
        if (intoPay(action)) {
          payMonth = openPayMonth(seen.workDate, periods);
          settle(seen, how, payMonth, settled);
          if (!(await touchPeriod(payMonth, periods))) { // kỳ lương vừa được gửi duyệt: chọn lại kỳ còn mở
            periods = await getAllForCollection('payrollPeriods'); payMonth = openPayMonth(seen.workDate, periods);
            if (!(await touchPeriod(payMonth, periods))) throw new HttpError(409, 'Kỳ lương đang được xử lý, vui lòng thử lại');
          }
        }
        // Cộng phép trước khi ghi đơn: ghi đơn lỗi thì bỏ phần vừa cộng. Chốt lại cùng đơn thì thay số cũ, không cộng hai lần.
        const credit = action === 'LEAVE' ? settle(seen, how, null, settled) : null;
        if (credit) await setCredit(seen.employeeCode, credit.leaveYear, id, credit.leaveDays);
        try { done.push(await updateOvertime(id, (r) => { const next = settle(r, how, payMonth, settled); if (credit && next.leaveDays !== credit.leaveDays) throw new HttpError(409, 'Đơn vừa thay đổi, vui lòng Làm Mới'); return next; })); } catch (err) {
          if (credit) { const now = await getOvertime(id), kept = now?.settlement === 'LEAVE' && now.leaveYear === credit.leaveYear ? now.leaveDays : 0; await setCredit(seen.employeeCode, credit.leaveYear, id, kept, { mustExist: false }); } // phép theo đúng trạng thái đơn đang lưu
          throw err;
        }
        await clearCredits(seen, credit?.leaveYear);
        written.set(id, Date.now());
      });
    } catch (err) { if (!(err instanceof HttpError)) console.error(`⛔ Chốt làm thêm ${id}:`, err.message); failed.push({ id, error: err instanceof HttpError ? err.message : 'Lỗi máy chủ, vui lòng thử lại' }); }
  }
  // Đánh dấu kỳ lương lần nữa SAU khi ghi đơn: Tính Lương hoặc Gửi Duyệt có thể đã chen vào giữa. Kỳ không còn Nháp thì trả đơn về chờ chốt.
  if (anyPay && done.length) {
    const fresh = await getAllForCollection('payrollPeriods');
    for (const month of new Set(done.map(r => r.payMonth).filter(Boolean))) {
      if (await touchPeriod(month, fresh)) continue;
      for (const item of done.filter(r => r.payMonth === month && !calculatedAfter(month, fresh, written.get(r.id)))) {
        await updateOvertime(item.id, (r) => (r.status === 'SETTLED' && r.settledAt === item.settledAt ? unsettled(r) : r));
        done.splice(done.indexOf(item), 1); failed.push({ id: item.id, error: 'Kỳ lương vừa được gửi duyệt, vui lòng chốt lại' });
      }
    }
  }
  for (const item of done) {
    const username = personOf(item.employeeCode, c)?.username;
    if (username) await notify([username], item.status === 'REJECTED' ? 'Đơn làm thêm không được chốt' : 'Đơn làm thêm đã chốt', `Ngày ${vnDay(item.workDate)}: ${item.status === 'REJECTED' ? item.rejectReason : settleText(item)}.`);
  }
  if (done.length) log(req, 'OVERTIME_SETTLE', done.map(r => r.id).join(',').slice(0, 200), `${reject ? 'Từ chối' : 'Chốt'} làm thêm: ${done.length} đơn (${done.map(r => `${r.employeeCode} ${r.workDate}${reject ? '' : ` ${ot.SETTLE[r.settlement]}${r.categoryBy ? `, đổi loại thành ${ot.CATEGORIES[ot.categoryOf(r)]}` : ''}`}`).join(', ').slice(0, 400)})`);
  res.json({ ok: true, done: done.length, failed });
}));
// Mở lại đơn đã chốt nhầm: về "chờ chốt". Không được khi kỳ lương đã gửi duyệt/chốt, hoặc giờ nghỉ bù đã dùng.
router.post('/:id/reopen', settleOnly, wrap('/reopen', async (req, res) => {
  const id = parseId(req.params.id), c = await loadContext(req), before = await getOvertime(id);
  if (!before) throw new HttpError(404, 'Không tìm thấy đơn làm thêm');
  const person = personOf(before.employeeCode, c);
  if (person?.username === req.freshUser.username) throw new HttpError(403, 'Không được tự mở lại đơn của chính mình');
  // Cùng khoá với nộp đơn nghỉ (lib/createValidation.js leaveRequests.getLockKey): không để vừa mở lại vừa dùng số giờ đó.
  const item = await withAppLock(`leave_request:${person?.username || before.employeeCode}`, () => withAppLock(`overtime:${before.employeeCode}`, async () => {
    const holidays = await getAppDataValue('publicHolidays'), [periods, credits, leaves, quotas] = await Promise.all([getAllForCollection('payrollPeriods'), queryOvertime({ employeeCodes: [before.employeeCode], settlement: 'COMP' }), getAllForCollection('leaveRequests'), getAllForCollection('leaveBalances')]);
    if (before.payMonth && !(await touchPeriod(before.payMonth, periods))) throw new HttpError(409, `Kỳ lương ${before.payMonth.split('-').reverse().join('/')} đã gửi duyệt hoặc đã chốt, không mở lại được`);
    if (before.settlement === 'LEAVE') await setCredit(before.employeeCode, before.leaveYear, id, 0, { checkUsed: true });
    let reopened;
    try { reopened = await updateOvertime(id, (r) => {
      if (r.status !== 'SETTLED' || r.settledAt !== before.settledAt || r.settlement !== before.settlement) throw new HttpError(409, 'Đơn này chưa chốt hoặc vừa có người thay đổi, vui lòng Làm Mới');
      if (['COMP', 'SPLIT'].includes(r.settlement)) {
        const debits = ot.debitsOf(leaves.filter(l => l.employeeCode === r.employeeCode), holidays), full = ot.creditsOf(credits, ot.openingOf(quotas, r.employeeCode));
        if (ot.compBalance(full.filter(x => x.id !== id), debits, today()).shortfall > ot.compBalance(full, debits, today()).shortfall) throw new HttpError(409, 'Nhân viên đã dùng số giờ nghỉ bù này, không mở lại được');
      }
      return { ...unsettled(r), reopenedBy: req.freshUser.username, reopenedAt: attendance.nowVN() };
    }); } catch (err) { if (before.settlement === 'LEAVE' && (await getOvertime(id))?.settlement === 'LEAVE') await setCredit(before.employeeCode, before.leaveYear, id, before.leaveDays); throw err; }
    // Như lúc chốt: kỳ lương vừa được gửi duyệt giữa chừng thì tiền đã nằm trong kỳ, trả đơn về đã chốt.
    const at = Date.now(), fresh = before.payMonth ? await getAllForCollection('payrollPeriods') : [];
    if (fresh.length && !(await touchPeriod(before.payMonth, fresh)) && !calculatedAfter(before.payMonth, fresh, at)) {
      await updateOvertime(id, (r) => (r.status === 'APPROVED' ? before : r));
      throw new HttpError(409, 'Kỳ lương vừa được gửi duyệt, không mở lại được');
    }
    return reopened;
  }));
  log(req, 'OVERTIME_REOPEN', id, `Mở lại đơn làm thêm ${item.employeeCode} ngày ${item.workDate}`);
  res.json({ ok: true });
}));

// ===== Quỹ nghỉ bù =====
router.get('/comp', manageOnly, exportLimiter, wrap('/comp', async (req, res) => {
  const c = await loadContext(req), [requests, leaves, balances] = await Promise.all([queryOvertime({ statuses: ['SETTLED'], settlement: 'COMP' }), getAllForCollection('leaveRequests'), getAllForCollection('leaveBalances')]);
  const comp = leaves.filter(l => ot.COMP_LEAVES.has(l.leaveType)), codes = [...new Set([...requests, ...comp, ...balances.filter(b => b.compOpening?.hours > 0)].map(x => x.employeeCode))], now = today(), quotas = new Map();
  for (const b of balances) if (b.compOpening?.hours > 0) quotas.set(b.employeeCode, [...(quotas.get(b.employeeCode) || []), b]);
  const rows = codes.map(code => {
    const mine = requests.filter(r => r.employeeCode === code), used = comp.filter(l => l.employeeCode === code && ['PENDING', 'APPROVED'].includes(l.status)), person = personOf(code, c);
    const opening = ot.openingOf(quotas.get(code), code), lines = [
      ...opening.map(o => ({ day: o.day, text: 'Còn tồn từ trước khi dùng phần mềm', hours: o.hours, expiresOn: o.expiresOn })),
      ...mine.map(r => ({ day: r.settledDay, text: `Chốt ${ot.isHolidayShift(r) ? 'ca ngày lễ' : ot.categoryOf(r) === 'STOCKTAKE' ? 'làm thêm kiểm kê' : 'làm thêm'} ${vnDay(r.workDate)} (${String(r.result.hours).replace('.', ',')} giờ ${r.result.bands.map(b => `× ${String(b.rate).replace('.', ',')}`).join(', ')}${r.settlement === 'SPLIT' ? `, đã trả lương × ${comma(r.payRate)}` : ''})`, hours: r.compHours, expiresOn: r.compExpiresOn })),
      ...used.map(l => ({ day: l.fromDate, text: `Nghỉ bù ${l.fromDate === l.toDate ? vnDay(l.fromDate) : `${vnDay(l.fromDate)} – ${vnDay(l.toDate)}`}${l.startTime ? `, ${l.startTime} – ${l.endTime}` : ''}${l.status === 'PENDING' ? ' (đơn chờ duyệt)' : ''}`, hours: -(l.compHours || 0) }))
    ].sort((a, b) => b.day.localeCompare(a.day));
    return { employeeCode: code, name: person?.name || code, dept: person?.dept || '', ...ot.compBalance(ot.creditsOf(mine, opening), ot.debitsOf(used, c.base.publicHolidays), now), lines };
  }).sort((a, b) => b.left - a.left || a.name.localeCompare(b.name, 'vi'));
  const [y, m] = now.split('-').map(Number), ends = { thisMonth: ot.monthEnd(y, m), nextMonth: ot.monthEnd(y, m + 1) }, stocktakeMonth = c.config.stocktakeMonth;
  if (req.query.format === 'xlsx') {
    const flat = rows.map(r => ({ code: r.employeeCode, name: r.name, dept: r.dept, ...r.buckets, left: r.left, credited: r.credited, used: r.used, expired: r.expired, nextExpiry: r.nextExpiry ? vnDay(r.nextExpiry) : '' })), keys = ['thisMonth', 'nextMonth', 'stocktake', 'other', 'left', 'credited', 'used', 'expired'];
    const wb = buildMultiSheetWorkbook([{ sheetName: 'QuyNghiBu', columns: [['Mã NV', 'code', 12], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], [`Hạn Trong Tháng Này (đến ${vnDay(ends.thisMonth)})`, 'thisMonth', 30], [`Hạn Đến Tháng Sau (đến ${vnDay(ends.nextMonth)})`, 'nextMonth', 30], [`Hạn Đến Tháng ${stocktakeMonth} (kiểm kê)`, 'stocktake', 28], ['Hạn Khác', 'other', 12], ['Tổng Còn Lại (giờ)', 'left', 18], ['Đã Cộng (giờ)', 'credited', 14], ['Đã Nghỉ (giờ)', 'used', 14], ['Hết Hạn (giờ)', 'expired', 14], ['Hết Hạn Gần Nhất', 'nextExpiry', 18]].map(([header, key, width]) => ({ header, key, width })),
      rows: [...flat, { code: '', name: 'Tổng cộng', dept: '', ...Object.fromEntries(keys.map(k => [k, ot.round2(flat.reduce((s, r) => s + r[k], 0))])), nextExpiry: '' }] }]);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="QuyNghiBu_${now}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }
  res.json({ rows, ends, stocktakeMonth, today: now, hoursPerDay: Number(c.base.attendanceHoConfig?.standardHoursPerDay) || 8 });
}));

// ===== Cấu hình hệ số =====
router.get('/config', manageOnly, wrap('/config', async (req, res) => { res.json({ config: ot.resolveConfig(await getAppDataValue(CONFIG_KEY)), dayTypes: ot.DAY_TYPES, canEdit: canSettle(req.freshUser) }); }));
router.put('/config', settleOnly, wrap('/config', async (req, res) => {
  const before = ot.resolveConfig(await getAppDataValue(CONFIG_KEY)), next = ot.cleanConfig(req.body, req.freshUser.username, before);
  await setAppDataValueIfMissing(CONFIG_KEY, {});
  await withLockedAppDataValue(CONFIG_KEY, () => next);
  const text = (cfg) => cfg.rules.map(r => `${r.dayType} ${r.from}-${r.to} x${r.rate}${r.effectiveFrom ? ` từ ${r.effectiveFrom}` : ''}`).join('; ');
  log(req, 'OVERTIME_CONFIG', CONFIG_KEY, `Sửa hệ số làm thêm: [${text(before)}] thành [${text(next)}], nghỉ bù theo ${next.compBy}, dùng trong ${next.compMonths} tháng, kiểm kê đến tháng ${next.stocktakeMonth} năm sau, chốt mặc định ${ot.SETTLE[next.settleDefault]} (lương × ${next.payRate}), siêu thị ${next.storeRest === 'WEEKEND' ? 'thứ 7, chủ nhật luôn tính ngày nghỉ' : 'ngày có ca tính ngày thường'}`.slice(0, 900));
  res.json({ ok: true, config: next });
}));

module.exports = router;
