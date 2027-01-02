// routes/annualLeave.js — Phép năm cộng dần theo tháng, quy định phép, up phép bằng Excel và Báo Cáo Công & Phép. Mount tại /api/annual-leave.
//   GET  /mine?day                     -> phép của chính mình
//   GET  /report | /requests | /attendance | /attendance-detail (format=xlsx: xuất) -> báo cáo
//   GET  /form ; POST /preview ; POST /leaves/:id/files -> form Đăng Ký Nghỉ, bổ sung giấy tờ
//   GET/PUT /types             -> danh mục loại nghỉ (lib/leaveTypes.js)
//   GET/PUT /policy ; GET /template?year ; POST /parse?year ; POST /import
// Xem báo cáo: Quản Lý Công/Phép và Quản Trị xem toàn công ty; quyền hrAttendanceReport chỉ xem đơn vị của mình (ép ở máy chủ).
const express = require('express');
const rateLimit = require('express-rate-limit');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, createForCollection, withAppLock, withLockedRecordForCollection } = require('../lib/recordStore');
const { queryOvertime } = require('../lib/overtimeStore');
const { hasModuleAccessServer, canViewLeaveRequest } = require('../lib/recordViewScope');
const { insertSystemLog } = require('../lib/systemLogStore');
const { sendCatchError } = require('../lib/errorResponse');
const { HttpError } = require('../lib/httpErrors');
const { buildMultiSheetWorkbook, streamSheetToResponse } = require('../lib/adminExport');
const attendance = require('../lib/attendance');
const { leaveBasis } = require('../lib/rehire');
const overtime = require('../lib/overtime');
const leave = require('../lib/annualLeave');
const flow = require('../lib/attendanceFlow');
const leaveTypes = require('../lib/leaveTypes');
const { cleanFiles, MAX_FILES } = require('../lib/leaveFiles');
const { queryRoster } = require('../lib/rosterStore');
const { assertPayloadFileUrlsOwnedByUser } = require('../lib/uploadedFiles');
const { FIELDS, currentOf, applyAfter, warningsOf, buildTemplate, parseFile, planItem } = require('../lib/annualLeaveImport');
const { receiveUpload } = require('./objectCatalogImport');
const { loadPeople, toEmployee, buildRows, breathe } = require('./attendanceBoard');
const board = require('../lib/attendanceBoard');
const detail = require('../lib/attendanceDetail');
const monthExcel = require('../lib/attendanceMonthExcel');
const { listPunches, getPunchStats } = require('../lib/attendancePunchStore');
const { buildPlaceByCode } = require('../jobs/attendanceClockSync');
const { warnSelfEdit } = require('../lib/attendanceSelfEdit');

const { movements } = require('../lib/hrMovement');

const router = express.Router();
const MAX_ITEMS = 200, MAX_LIST = 1000, MAX_EXPORT = 50000;
const canManage = (u) => !!(u?.perms?.admin || u?.perms?.hrAttendanceManage) && hasModuleAccessServer(u, 'hrAttendanceManageTab');
const canReport = (u) => canManage(u) || !!(u?.perms?.hrAttendanceReport && u.dept);

router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendance')) return res.status(403).json({ error: 'Module Công & Phép đã bị khoá cho tài khoản của bạn' });
  next();
});
const guard = (allow, message) => (req, res, next) => (allow(req.freshUser) ? next() : res.status(403).json({ error: message }));
const manageOnly = guard(canManage, 'Cần quyền Quản Lý Công/Phép'), reportOnly = guard(canReport, 'Bạn không có quyền xem báo cáo công phép');
const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/annual-leave${label}`); } };
const exportLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `user:${req.freshUser.username}`, skip: (req) => req.query.format !== 'xlsx', message: { error: 'Bạn xuất Excel quá nhiều lần, vui lòng thử lại sau ít phút.' } });
function log(req, actionType, targetObject, description) {
  insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType, targetObject: String(targetObject), description: description.slice(0, 900), status: 'SUCCESS' })
    .catch(e => console.error('Lỗi ghi nhật ký hệ thống (Phép Năm):', e.message));
}
// Hồ sơ nhân sự kèm tài khoản chưa liên kết hồ sơ (lib/workIdentity.js).
const readPeople = async (req) => require('../lib/workIdentity').withAccounts(await getAppDataValue('employeeProfiles'), req.allUsers);
const isDay = (s) => overtime.isDay(String(s || '')) && Number(String(s).slice(0, 4)) >= 2020 && Number(String(s).slice(0, 4)) <= 2100;
const today = () => attendance.localDateStr(new Date());
const vn = (d) => String(d || '').split('-').reverse().join('/');
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
function readYear(v) { const y = Number(v); if (!Number.isInteger(y) || y < 2020 || y > 2100) throw new HttpError(400, 'Năm không hợp lệ'); return y; }
async function loadRules() {
  const [saved, publicHolidays] = await Promise.all([getAppDataValue(leave.CONFIG_KEY), getAppDataValue('publicHolidays')]);
  return { policy: leave.resolvePolicy(saved), publicHolidays: publicHolidays || [] };
}
async function sendXlsx(res, name, sheets) {
  const wb = buildMultiSheetWorkbook(sheets.map(s => ({ ...s, columns: s.columns.map(([header, key, width]) => ({ header, key, width: width || 14 })) })));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}
// Nhân viên trong phạm vi được xem, đã lọc theo đơn vị và ô tìm kiếm. Hồ sơ đã nghỉ việc chỉ hiện với Nhân Sự khi withLeft (tra đơn cũ để lưu hồ sơ).
// left: hồ sơ đã nghỉ việc cần lấy thêm (bảng công của tháng họ còn làm), kèm ngày làm cuối.
async function loadScope(req, withLeft = false, left = null) {
  const people = await loadPeople(req), all = canManage(req.freshUser), own = req.freshUser.dept, gone = left ? await left(people) : new Map();
  const staff = people.profiles.filter(p => p.employeeCode && ((withLeft && all) || ['ACTIVE', 'ON_LEAVE'].includes(p.status) || gone.has(p.employeeCode))).map(p => (gone.has(p.employeeCode) ? { ...toEmployee(p, people), ...gone.get(p.employeeCode) } : toEmployee(p, people))).filter(e => all || e.dept === own);
  const depts = [...new Set(staff.map(e => e.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')), dept = String(req.query.dept || ''), q = norm(String(req.query.q || '').trim());
  return { all, depts, staff: staff.filter(e => (!dept || e.dept === dept) && (!q || norm(e.code).includes(q) || norm(e.name).includes(q))) };
}
const byPerson = (list) => list.reduce((m, x) => { if (!m.has(x.employeeCode)) m.set(x.employeeCode, []); m.get(x.employeeCode).push(x); return m; }, new Map());

// Phiếu nghỉ của mình sẽ do ai duyệt (nút Xem Quy Trình trên đơn nghỉ).
router.get('/approvers', wrap('/approvers', async (req, res) => {
  const ctx = flow.context(await getAppDataValue(flow.CONFIG_KEY), req.allUsers);
  if (req.query.kind === 'SWAP') return res.json({ usernames: flow.swapApprovers(ctx.users.find(u => u.username === req.freshUser.username) || req.freshUser, '', ctx) });
  const steps = flow.newApproval('LEAVE', ctx.config), w = flow.waiting(req.freshUser, steps, ctx);
  const chainOf = (long) => { const chain = (steps.step1 ? flow.planOf(req.freshUser, ctx, long).steps : []).filter(x => x.users.length).map(x => x.users.map(u => u.name || u.username).join(' hoặc ')); return steps.step2 || !chain.length ? [...chain, 'Nhân Sự'] : chain; };
  const extra = steps.step1 && flow.longLevels(req.freshUser, ctx.config).length;
  res.json({ chain: chainOf(false), usernames: w.usernames, ...(extra ? { longDays: ctx.config.longDays, longChain: chainOf(true) } : {}) });
}));
router.get('/mine', wrap('/mine', async (req, res) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền xem mục này');
  const day = String(req.query.day || today());
  if (!isDay(day)) throw new HttpError(400, 'Ngày không hợp lệ');
  const [profiles, balances, leaves, rules] = await Promise.all([readPeople(req), getAllForCollection('leaveBalances'), getAllForCollection('leaveRequests'), loadRules()]);
  const me = (profiles || []).find(p => p.username && p.username === req.freshUser.username), year = Number(day.slice(0, 4));
  const balance = me ? balances.find(b => b.employeeCode === me.employeeCode && b.year === year) : null;
  res.json({ year, accrual: rules.policy.accrual, leave: balance ? leave.summarize(balance, leaves, { ...rules, day, today: today() }) : null });
}));

// Phép và nghỉ bù theo từng tháng: của mình, hoặc của một người (code) với Nhân Sự và người xem báo cáo của đơn vị.
router.get('/monthly', wrap('/monthly', async (req, res) => {
  const code = String(req.query.code || ''), day = today(), year = req.query.year ? readYear(req.query.year) : Number(day.slice(0, 4)); let who = null;
  if (code) { if (!canReport(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem mục này'); const e = (await loadScope({ freshUser: req.freshUser, allUsers: req.allUsers, query: {} })).staff.find(x => x.code === code); if (!e) throw new HttpError(404, 'Không tìm thấy nhân viên trong phạm vi bạn được xem'); who = { employeeCode: e.code, name: e.name, dept: e.dept }; }
  else { if (!hasModuleAccessServer(req.freshUser, 'hrAttendanceSelf')) throw new HttpError(403, 'Bạn không có quyền xem mục này'); who = (await loadMine(req)).me; }
  const [balances, leaves, rules, hoConfig] = await Promise.all([getAllForCollection('leaveBalances'), getAllForCollection('leaveRequests'), loadRules(), getAppDataValue('attendanceHoConfig')]);
  const balance = balances.find(b => b.employeeCode === who.employeeCode && b.year === year) || null, comp = await compOf(who, leaves), at = year === Number(day.slice(0, 4)) ? day : year > Number(day.slice(0, 4)) ? `${year}-01-01` : `${year}-12-31`, hoursPerDay = Number(hoConfig?.standardHoursPerDay) || 8;
  res.json({ year, code: who.employeeCode, name: code ? who.name : '', hoursPerDay, ...leave.monthlyUse(balance, leaves, who.employeeCode, year, rules.publicHolidays), leave: balance ? leave.summarize(balance, leaves, { ...rules, day: at, today: day }) : null, comp: overtime.compBalance(comp.credits, comp.debits, day) });
}));

// ===== Form Đăng Ký Nghỉ =====
const comma = (n) => String(Math.round((n + Number.EPSILON) * 1000) / 1000).replace('.', ',');
const selfOnly = guard((u) => hasModuleAccessServer(u, 'hrAttendanceSelf'), 'Bạn không có quyền xem mục này');
const typeView = (x) => ({ ...x, payText: leaveTypes.PAYS[x.pay], fixed: leaveTypes.FIXED.has(x.id) });
async function loadMine(req) {
  const [profiles, saved] = await Promise.all([readPeople(req), getAppDataValue(leaveTypes.CONFIG_KEY)]), me = (profiles || []).find(p => p.username && p.username === req.freshUser.username);
  if (!me) throw new HttpError(400, 'Không tìm thấy hồ sơ nhân sự liên kết với tài khoản của bạn, vui lòng liên hệ Nhân Sự');
  return { profiles, saved, me };
}
async function compOf(me, leaves) { return { credits: overtime.creditsOf(await queryOvertime({ employeeCodes: [me.employeeCode], settlement: 'COMP', allowMissing: true }), overtime.openingOf(await getAllForCollection('leaveBalances'), me.employeeCode)), debits: overtime.debitsOf(leaves.filter(l => l.employeeCode === me.employeeCode), await getAppDataValue('publicHolidays')) }; }
router.get('/form', selfOnly, wrap('/form', async (req, res) => {
  const { saved, me } = await loadMine(req), [balances, leaves, rules] = await Promise.all([getAllForCollection('leaveBalances'), getAllForCollection('leaveRequests'), loadRules()]);
  const day = today(), balance = balances.find(b => b.employeeCode === me.employeeCode && b.year === Number(day.slice(0, 4))), comp = await compOf(me, leaves);
  res.json({ groups: leaveTypes.GROUPS, units: leaveTypes.UNITS, maxFiles: MAX_FILES, types: leaveTypes.resolveTypes(saved).filter(x => x.active).map(typeView), annual: balance ? leave.summarize(balance, leaves, { ...rules, day, today: day }).available : null, compLeft: overtime.compBalance(comp.credits, comp.debits, day).left });
}));
// Cho người nộp biết trước đơn này trừ bao nhiêu; cùng cách kiểm với lúc nộp thật (lib/createValidation.js).
// Đơn trên mốc nghỉ dài ngày: tên những người duyệt thêm, để người nộp biết trước. null: đi quy trình thường.
async function longApprovers(req, own, days, once) {
  const ctx = flow.context(await once('flow', () => getAppDataValue(flow.CONFIG_KEY)), req.allUsers), c = ctx.config, more = c.steps.LEAVE.step1 && days > c.longDays ? flow.longLevels(req.freshUser, c).length : 0; if (!more) return null;
  return { days: c.longDays, ...(days > own ? { run: days } : {}), names: flow.planOf(req.freshUser, ctx, true).steps.slice(-more).filter(x => x.users.length).map(x => x.users.map(u => u.name || u.username).join(' hoặc ')) };
}
// extra: các đơn khác đang điền dở (giải trình công cả tháng), tính như đã nộp trước đơn này.
async function previewLeave(req, body, base, extra = []) {
  const once = (k, fn) => ((base.memo ||= {})[k] ||= fn()), all = (c) => once(c, () => getAllForCollection(c)), { profiles, saved, me } = base, isoDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && isDay(d), from = body?.fromDate, to = body?.unit && body.unit !== 'DAY' ? from : body?.toDate || from;
  if (!isoDay(from) || !isoDay(to)) throw new HttpError(400, 'Ngày nghỉ không hợp lệ');
  const [hrProcesses, shiftRoster, rules, attendanceHoConfig, shiftTemplates] = await Promise.all([all('hrProcesses'), queryRoster({ employeeCodes: [me.employeeCode], ...attendance.weekRange(from, to, 2) }), once('rules', loadRules), once('ho', () => getAppDataValue('attendanceHoConfig')), once('shifts', () => getAppDataValue('shiftTemplates'))]);
  const appData = { users: req.allUsers, employeeProfiles: profiles, hrProcesses, shiftRoster, attendanceHoConfig, shiftTemplates, publicHolidays: rules.publicHolidays, leavePolicy: rules.policy, [leaveTypes.CONFIG_KEY]: saved };
  const person = attendance.resolveWorkModelForEmployeeCode(me.employeeCode, appData), v = attendance.assertValidLeaveRequest(body, appData, person), std = Number(attendanceHoConfig?.standardHoursPerDay) || 8, sum = attendance.leaveBreakdown(v, appData, person), amount = v.unit === 'DAY' ? `${comma(v.daysCount)} ngày` : `${comma(v.hours)} giờ`;
  const allLeaves = [...await all('leaveRequests'), ...extra]; attendance.assertNoLeaveOverlap(allLeaves, me.employeeCode, v);
  let tone = 'ok', text, sources = null, before = null, after = null;
  if (v.leaveType === 'ANNUAL') {
    const year = Number(v.fromDate.slice(0, 4)), balance = (await all('leaveBalances')).find(b => b.employeeCode === me.employeeCode && b.year === year);
    if (!balance) throw new HttpError(400, `Bạn chưa có quỹ phép năm ${year}, vui lòng liên hệ Nhân Sự`);
    const available = leave.assertCanRequest(balance, allLeaves, v, { ...rules, today: today() });
    before = available; after = Math.round((available - v.daysCount) * 1e4) / 1e4;
    text = `${v.unit === 'HOUR' ? `${amount}, trừ` : 'Trừ'} ${comma(v.daysCount)} ngày phép. Còn lại ${comma(available - v.daysCount)} ngày.`;
  } else if (v.leaveType === 'COMP') {
    const { credits } = await once('comp', () => compOf(me, [])), debits = overtime.debitsOf(allLeaves.filter(l => l.employeeCode === me.employeeCode), rules.publicHolidays), debit = { id: Infinity, day: v.fromDate, until: v.toDate, hours: v.compHours, days: overtime.leaveDays(v) }, now = overtime.compBalance(credits, debits, today());
    const later = overtime.compBalance(credits, [...debits, debit], today()); if (later.shortfall > now.shortfall) throw new HttpError(400, `Quỹ nghỉ bù không đủ: cần ${comma(v.compHours)} giờ, còn ${comma(now.left)} giờ`);
    text = `Trừ ${comma(v.compHours)} giờ nghỉ bù. Còn lại ${comma(later.left)} giờ.`; sources = overtime.compPlan(credits, debits, debit); before = overtime.round2(later.left + v.compHours); after = later.left; // giải trình đầu tháng sau vẫn dùng được giờ hết hạn cuối tháng trước
  } else {
    tone = { COMPANY: 'ok', NONE: 'warn', BHXH: 'info' }[v.pay];
    text = `${amount}, ${{ COMPANY: 'hưởng nguyên lương', NONE: 'không hưởng lương', BHXH: 'BHXH chi trả' }[v.pay]}. Không trừ phép năm.`;
  }
  return { v, me, info: { tone, text, unit: v.unit, daysCount: v.daysCount, startTime: v.startTime || null, endTime: v.endTime || null, sources, leaveType: v.leaveType, typeLabel: v.typeLabel, hours: sum.hours, longBy: await longApprovers(req, v.daysCount, attendance.leaveRunDays(v, allLeaves.filter(l => l.employeeCode === me.employeeCode), appData, person), once), compDays: v.leaveType === 'COMP' ? Math.round(sum.hours / std * 1e4) / 1e4 : null, days: sum.list, hoursPerDay: std, before, after } };
}
router.post('/preview', selfOnly, wrap('/preview', async (req, res) => { const late = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.fromDate || '')) && require('../lib/attendanceBoard').backdateError(req.body.fromDate, today(), false); if (late) throw new HttpError(400, late); res.json((await previewLeave(req, req.body, await loadMine(req))).info); }));
// Giải trình công: các ngày chọn loại nghỉ, chưa gửi. Tính lần lượt để biết cả tháng cộng lại có đủ phép, đủ giờ nghỉ bù không. Dòng không hợp lệ báo lỗi riêng.
router.post('/preview-many', selfOnly, wrap('/preview-many', async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : []; if (!items.length || items.length > 62) throw new HttpError(400, 'Số ngày không hợp lệ');
  const base = await loadMine(req), extra = [], out = [], totals = {};
  for (const x of items) {
    try {
      const { v, info } = await previewLeave(req, x, base, extra), t = (totals[v.leaveType] ||= { hours: 0, days: 0, after: null }); extra.push({ ...v, id: 1e15 + extra.length, employeeCode: base.me.employeeCode, status: 'PENDING' });
      t.hours = overtime.round2(t.hours + info.hours); t.days = Math.round((t.days + (info.compDays ?? info.daysCount)) * 1e4) / 1e4; t.after = info.after; t.label = v.leaveType === 'PERSONAL' ? 'Việc riêng' : info.typeLabel; out.push({ key: String(x.key || ''), ...info });
    } catch (err) { if (!(err instanceof HttpError)) throw err; out.push({ key: String(x.key || ''), error: err.message }); }
  }
  res.json({ items: out, totals });
}));
// Bổ sung giấy tờ sau khi nộp: chỉ đơn của chính mình, còn chờ hoặc đã duyệt.
router.post('/leaves/:id/files', selfOnly, wrap('/leaves/files', async (req, res) => {
  const id = Number(req.params.id), add = cleanFiles(req.body?.files), { me } = await loadMine(req);
  if (!Number.isFinite(id) || (!add.length && !req.body?.remove)) throw new HttpError(400, 'Vui lòng chọn tệp');
  await assertPayloadFileUrlsOwnedByUser({ files: add }, req.freshUser);
  const item = await withLockedRecordForCollection('leaveRequests', id, (l) => {
    if (l.employeeCode !== me.employeeCode) throw new HttpError(403, 'Bạn chỉ được thêm giấy tờ vào đơn của mình');
    if (!['PENDING', 'APPROVED'].includes(l.status)) throw new HttpError(400, 'Đơn này đã kết thúc, không thêm giấy tờ được');
    const drop = req.body?.remove; // gỡ tệp đính nhầm khi đơn còn chờ duyệt
    if (drop && l.status !== 'PENDING') throw new HttpError(400, 'Đơn đã duyệt, không gỡ giấy tờ được nữa');
    return { ...l, files: cleanFiles([...(l.files || []).filter(f => f.fileUrl !== drop), ...add]), updatedAt: attendance.nowVN() };
  });
  log(req, 'LEAVE_FILES', id, `${add.length ? `Bổ sung ${add.length}` : 'Gỡ 1'} giấy tờ của đơn nghỉ ${vn(item.fromDate)}`);
  res.json({ ok: true, files: item.files });
}));

// ===== Danh mục loại nghỉ =====
router.get('/types', manageOnly, wrap('/types', async (req, res) => { res.json({ groups: leaveTypes.GROUPS, units: leaveTypes.UNITS, pays: leaveTypes.PAYS, types: leaveTypes.resolveTypes(await getAppDataValue(leaveTypes.CONFIG_KEY)).map(typeView) }); }));
router.put('/types', manageOnly, wrap('/types', async (req, res) => {
  await setAppDataValueIfMissing(leaveTypes.CONFIG_KEY, []);
  let type, saved;
  await withLockedAppDataValue(leaveTypes.CONFIG_KEY, (cur) => { type = leaveTypes.cleanType(req.body, cur); saved = leaveTypes.saveType(cur, type); return saved; });
  log(req, 'LEAVE_TYPE', type.id, `${req.body?.id ? 'Sửa' : 'Thêm'} loại nghỉ "${type.label}": ${leaveTypes.PAYS[type.pay]}, ${type.units.map(u => leaveTypes.UNITS[u].toLowerCase()).join(', ')}, ${type.maxDays === null ? 'không giới hạn ngày' : `tối đa ${comma(type.maxDays)} ngày`}${type.active ? '' : ', NGỪNG DÙNG'}`);
  res.json({ ok: true, types: leaveTypes.resolveTypes(saved).map(typeView) });
}));

// ===== Báo cáo =====
const STATUS = {
  OUT: r => r.leave && r.leave.available <= 0, HAS: r => r.leave && r.leave.available > 0, PENDING: r => r.leave && r.leave.pending > 0,
  CARRY: r => r.leave && r.leave.carryLeft > 0, COMP: r => r.comp.left > 0, NONE: r => !r.leave
};
// Tách số đã duyệt: phần đã nghỉ, và phần duyệt rồi nhưng đơn bắt đầu sau hôm nay.
function withUpcoming(l, own, year) {
  const upcoming = leave.round1(own.filter(x => x.leaveType === 'ANNUAL' && x.status === 'APPROVED' && Number(String(x.fromDate).slice(0, 4)) === year && x.fromDate > today()).reduce((s, x) => s + (Number(x.daysCount) || 0), 0));
  return { ...l, upcoming, taken: leave.round1(Math.max(0, l.used - upcoming)) };
}
const COMP_BUCKETS = ['thisMonth', 'nextMonth', 'stocktake', 'other']; // giờ nghỉ bù còn lại theo hạn (lib/overtime.js bucketsOf)
async function buildReport(req) {
  const day = String(req.query.day || today());
  if (!isDay(day)) throw new HttpError(400, 'Ngày không hợp lệ');
  const year = Number(day.slice(0, 4)), scope = await loadScope(req);
  const [balances, leaves, credits, rules, hoConfig] = await Promise.all([getAllForCollection('leaveBalances'), getAllForCollection('leaveRequests'), queryOvertime({ statuses: ['SETTLED'], settlement: 'COMP', allowMissing: true }), loadRules(), getAppDataValue('attendanceHoConfig')]);
  const balOf = new Map(balances.filter(b => b.year === year).map(b => [b.employeeCode, b])), leavesOf = byPerson(leaves), creditOf = byPerson(credits), quotasOf = byPerson(balances);
  let rows = scope.staff.map(e => {
    const b = balOf.get(e.code), own = leavesOf.get(e.code) || [], comp = overtime.compBalance(overtime.creditsOf(creditOf.get(e.code) || [], overtime.openingOf(quotasOf.get(e.code), e.code)), overtime.debitsOf(own, rules.publicHolidays), today());
    return { code: e.code, name: e.name, dept: e.dept, balanceId: b?.id || null, leave: b ? withUpcoming(leave.summarize(b, own, { ...rules, day, today: today() }), own, year) : null, comp: { credited: comp.credited, used: comp.used, left: comp.left, expired: comp.expired, ...comp.buckets } };
  });
  if (STATUS[req.query.status]) rows = rows.filter(STATUS[req.query.status]);
  rows.sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.code.localeCompare(b.code));
  const add = (list) => {
    const sum = (f) => leave.round1(list.reduce((s, r) => s + (f(r) || 0), 0)), l = (k) => sum(r => r.leave?.[k]);
    return { people: list.length, entitled: leave.round1(l('total') + l('carry')), used: l('used'), taken: l('taken'), upcoming: l('upcoming'), pending: l('pending'), available: l('available'), yearLeft: l('yearLeft'), compCredited: sum(r => r.comp.credited), compUsed: sum(r => r.comp.used), compLeft: sum(r => r.comp.left), ...Object.fromEntries(COMP_BUCKETS.map(k => [k, sum(r => r.comp[k])])) };
  };
  const units = [...rows.reduce((m, r) => m.set(r.dept, [...(m.get(r.dept) || []), r]), new Map())].map(([dept, list]) => ({ dept, ...add(list) }));
  return { day, year, rows, units, summary: add(rows), depts: scope.depts, companyWide: scope.all, dept: scope.all ? '' : req.freshUser.dept, hoursPerDay: Number(hoConfig?.standardHoursPerDay) || 8, carryUntilMonth: rules.policy.carryUntilMonth };
}
const COMP_DUE_COLUMNS = [['Còn Hạn Trong Tháng Này (giờ)', 'thisMonth', 28], ['Còn Hạn Đến Tháng Sau (giờ)', 'nextMonth', 28], ['Còn Hạn Kiểm Kê (giờ)', 'stocktake', 24], ['Còn Hạn Khác (giờ)', 'other', 20]];
const REPORT_COLUMNS = [['Mã NV', 'code'], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], ['Phép Năm', 'base'], ['Thâm Niên', 'senior'], ['Cộng Thêm', 'extra'], ['Năm Trước Chuyển', 'carry', 18], ['Năm Trước Còn Dùng Được', 'carryLeft', 24], ['Đã Nghỉ', 'taken'], ['Trong Đó Trước Phần Mềm', 'prior', 24], ['Đã Duyệt, Chưa Tới Ngày', 'upcoming', 22], ['Chờ Duyệt', 'pending'], ['Còn Được Đăng Ký', 'available', 18], ['Còn Cả Năm', 'yearLeft'], ['Nghỉ Bù Được Cộng (giờ)', 'credited', 22], ['Nghỉ Bù Đã Đăng Ký (giờ)', 'compUsed', 24], ['Nghỉ Bù Còn Lại (giờ)', 'compLeft', 22], ...COMP_DUE_COLUMNS, ['Nghỉ Bù Hết Hạn (giờ)', 'compExpired', 22]];
const UNIT_COLUMNS = [['Đơn Vị', 'dept', 30], ['Số Người', 'people'], ['Phép Cả Năm + Chuyển', 'entitled', 22], ['Đã Nghỉ', 'taken'], ['Đã Duyệt, Chưa Tới Ngày', 'upcoming', 22], ['Chờ Duyệt', 'pending'], ['Còn Được Đăng Ký', 'available', 18], ['Còn Cả Năm', 'yearLeft'], ['Nghỉ Bù Đã Đăng Ký (giờ)', 'compUsed', 24], ['Nghỉ Bù Còn Lại (giờ)', 'compLeft', 22], ...COMP_DUE_COLUMNS];
router.get('/report', reportOnly, exportLimiter, wrap('/report', async (req, res) => {
  const d = await buildReport(req);
  if (req.query.format !== 'xlsx') return res.json(d);
  await sendXlsx(res, `BaoCaoPhep_${d.day}`, [
    { sheetName: 'TongHop', columns: REPORT_COLUMNS, rows: d.rows.map(r => ({ code: r.code, name: r.name, dept: r.dept, ...(r.leave || { base: 'Chưa có quỹ' }), credited: r.comp.credited, compUsed: r.comp.used, compLeft: r.comp.left, ...Object.fromEntries(COMP_BUCKETS.map(k => [k, r.comp[k]])), compExpired: r.comp.expired })) },
    { sheetName: 'TheoDonVi', columns: UNIT_COLUMNS, rows: [...d.units, { ...d.summary, dept: 'Tổng cộng' }] }
  ]);
}));

// Người chỉ có quyền xem báo cáo của đơn vị: không thấy giấy tờ, và đơn ốm, thai sản chỉ hiện tên nhóm, trừ khi chính họ duyệt đơn đó. Mỗi đơn chỉ xét quyền một lần.
async function leaveSight(req) {
  if (canManage(req.freshUser)) return { view: null, sees: () => true, seesNote: () => true };
  const view = { users: req.allUsers, employeeProfiles: await readPeople(req), [flow.CONFIG_KEY]: await getAppDataValue(flow.CONFIG_KEY) }, ctx = flow.context(view[flow.CONFIG_KEY], view.users), seen = new Map();
  // Nội dung giải trình: của chính mình, hoặc mình là người duyệt của nhân viên đó, hoặc đã duyệt phiếu đó.
  const me = req.freshUser.username, mine = new Map(), approves = (code) => { if (!mine.has(code)) { const p = view.employeeProfiles.find(x => x.employeeCode === code), user = p?.username && ctx.ix.byName.get(p.username); mine.set(code, !!p?.username && (p.username === me || flow.planOf(user, ctx).steps.some(s => s.users.some(u => u.username === me)))); } return mine.get(code); };
  return { view, seesNote: (code, explain) => approves(code) || (explain?.approval?.log || []).some(x => x.by === me), sees: (l) => { if (!seen.has(l.id)) seen.set(l.id, canViewLeaveRequest(req.freshUser, l, view, ctx)); return seen.get(l.id); } };
}
const REQUEST_STATUS = { PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Từ chối', CANCELLED: 'Đã huỷ' };
router.get('/requests', reportOnly, exportLimiter, wrap('/requests', async (req, res) => {
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (!isDay(from) || !isDay(to) || to < from) throw new HttpError(400, 'Khoảng ngày không hợp lệ');
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > 366) throw new HttpError(400, 'Chọn tối đa một năm mỗi lần xem');
  const { view, sees } = await leaveSight(req);
  const health = (l) => ['SICK', 'MATERNITY'].includes(l.leaveType) && !sees(l), typeOk = (l, t) => !t || (t === 'HEALTH' ? ['SICK', 'MATERNITY'].includes(l.leaveType) : !health(l) && [l.typeId, l.leaveType].includes(t));
  const { staff, depts } = await loadScope(req, req.query.left === '1'), people = new Map(staff.map(e => [e.code, e])), type = String(req.query.type || ''), status = String(req.query.status || '');
  const rows = (await getAllForCollection('leaveRequests')).filter(l => people.has(l.employeeCode) && l.fromDate <= to && (l.toDate || l.fromDate) >= from && typeOk(l, type) && (!status || l.status === status))
    .sort((a, b) => b.fromDate.localeCompare(a.fromDate) || a.employeeCode.localeCompare(b.employeeCode))
    .map(l => {
      const e = people.get(l.employeeCode), hours = attendance.isHourlyLeave(l) ? l.hours ?? leave.round1((attendance.timeStrToMinutes(l.endTime) - attendance.timeStrToMinutes(l.startTime)) / 60) : null;
      return { id: l.id, code: e.code, name: e.name, dept: e.dept, type: health(l) ? 'Nghỉ theo chế độ' : leaveTypes.labelOf(l), files: sees(l) ? l.files || [] : [], from: l.fromDate, to: l.toDate || l.fromDate, time: hours !== null ? `${l.startTime} – ${l.endTime}` : '', amount: hours !== null ? `${String(hours).replace('.', ',')} giờ` : `${String(l.daysCount).replace('.', ',')} ngày`, days: health(l) ? null : Number(l.daysCount) || 0, source: l.source === 'EXPLAIN' ? 'Từ giải trình công' : 'Đơn đăng ký', status: l.status, statusText: REQUEST_STATUS[l.status] || l.status, approver: l.approverName || '', decidedAt: l.decidedAt || '', reason: health(l) ? '' : l.reason || '', submittedAt: l.createdAt || '', available: l.availableAtSubmit ?? null };
    });
  if (req.query.format === 'xlsx') {
    if (rows.length > MAX_EXPORT) throw new HttpError(400, 'Có quá nhiều đơn, vui lòng chọn khoảng ngày ngắn hơn');
    return sendXlsx(res, `DonNghi_${from}_${to}`, [{ sheetName: 'DonNghi', columns: [['Mã NV', 'code'], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], ['Loại Nghỉ', 'type', 20], ['Từ Ngày', 'from'], ['Đến Ngày', 'to'], ['Giờ', 'time', 16], ['Số Ngày/Giờ', 'amount'], ['Tính Ra Ngày', 'days'], ['Nguồn', 'source', 20], ['Tình Trạng', 'statusText'], ['Người Duyệt', 'approver', 24], ['Duyệt Lúc', 'decidedAt', 20], ['Lý Do', 'reason', 36], ['Nộp Lúc', 'submittedAt', 20], ['Được Đăng Ký Lúc Nộp', 'available', 22]], rows: rows.map(r => ({ ...r, from: vn(r.from), to: vn(r.to) })) }]);
  }
  res.json({ rows: rows.slice(0, MAX_LIST), total: rows.length, depts, types: { ...Object.fromEntries(leaveTypes.resolveTypes(await getAppDataValue(leaveTypes.CONFIG_KEY)).filter(x => !view || !['SICK', 'MATERNITY'].includes(x.group)).map(x => [x.id, x.label])), ...(view ? { HEALTH: 'Nghỉ theo chế độ' } : {}), PERSONAL: 'Việc riêng (tất cả)', HOURLY: 'Nghỉ theo giờ (đơn cũ)' }, statuses: REQUEST_STATUS });
}));

// Nội dung đầy đủ để in phiếu lưu hồ sơ (Quản Lý > Đơn Nghỉ), giữ đúng thứ tự đã chọn. Lấy từ máy chủ nên in được cả đơn cũ và đơn của người đã nghỉ việc.
const MAX_SLIPS = 100;
router.get('/slips', manageOnly, wrap('/slips', async (req, res) => {
  const ids = [...new Set(String(req.query.ids || '').split(',').map(Number))];
  if (!ids.length || ids.length > MAX_SLIPS || ids.some(n => !Number.isSafeInteger(n) || n <= 0)) throw new HttpError(400, `Chọn từ 1 đến ${MAX_SLIPS} đơn mỗi lần in`);
  const people = await loadPeople(req), appData = { users: req.allUsers, employeeProfiles: people.profiles, [flow.CONFIG_KEY]: await getAppDataValue(flow.CONFIG_KEY) }, ctx = flow.context(appData[flow.CONFIG_KEY], req.allUsers);
  const byId = new Map((await getAllForCollection('leaveRequests')).map(l => [l.id, l])), profiles = new Map(people.profiles.map(p => [p.employeeCode, p]));
  const items = ids.map(id => byId.get(id)).filter(Boolean).map(l => { const p = profiles.get(l.employeeCode), e = p && toEmployee(p, people); return { ...flow.viewLeave(l, req.freshUser, appData, ctx), employeeName: e?.name || '', employeeDept: e?.dept || '', employeeJobTitle: people.userByName.get(p?.username)?.jobTitle || '' }; });
  if (items.length < ids.length) throw new HttpError(404, 'Có đơn không còn trên hệ thống, vui lòng bấm Xem lại');
  for (let i = 0; i < items.length; i += 40) log(req, 'LEAVE_SLIP_PRINT', items.length === 1 ? items[0].employeeCode : `${items.length} đơn`, `In phiếu đơn nghỉ: ${items.slice(i, i + 40).map(l => `NP-${l.id}`).join(', ')}`); // mô tả nhật ký tối đa 900 ký tự
  res.json({ items });
}));

// Người đã nghỉ việc nhưng có đi làm trong khoảng này: Mã NV → { left: ngày làm cuối của lần đó, spans }.
// Thiếu ngày vào hoặc ngày nghỉ (left trống) thì không xét vắng, và chỉ hiện khi có bản ghi công.
const leftDuring = (from, to) => async (people) => new Map(movements(people.profiles, await getAllForCollection('laborContracts'), people.hrProcesses).filter(x => x.profile.status === 'INACTIVE').flatMap(({ profile, stays }) => {
  const known = stays.filter(s => s.join && s.leave && s.join <= to && s.leave >= from), unclear = stays.some(s => s.missing && s.join <= to && (!s.leave || s.leave >= from));
  if (known.length) return [[profile.employeeCode, { gone: true, active: true, startDate: '', left: known.at(-1).leave, spans: known.map(s => [s.join, s.leave]) }]];
  return unclear ? [[profile.employeeCode, { gone: true, active: false, left: '' }]] : [];
}));
const WORK_COLUMNS = [['Mã NV', 'code'], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], ['Ngày Nghỉ Việc', 'left', 16], ['Tổng Công', 'credit'], ['Ngày Đi Làm', 'worked'], ['Tổng Giờ', 'hours'], ['Đi Muộn', 'late'], ['Về Sớm', 'early'], ['Thiếu Giờ Chấm', 'missing', 16], ['Vắng', 'absent'], ['Phép Năm', 'annual'], ['Nghỉ Bù', 'comp'], ['Việc Riêng Có Lương', 'paid', 20], ['Ốm, Chế Độ BHXH', 'sick', 18], ['Không Lương', 'unpaid'], ['Công Tác', 'trip'], ['Giờ Làm Thêm Đã Chốt', 'overtime', 22], ['Chờ Giải Trình', 'need', 16]];
router.get('/attendance', reportOnly, exportLimiter, wrap('/attendance', async (req, res) => {
  const month = String(req.query.month || ''), from = `${month}-01`;
  if (!isDay(from)) throw new HttpError(400, 'Tháng không hợp lệ');
  const to = attendance.localDateStr(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)), { staff, depts, all } = await loadScope(req, false, leftDuring(from, to)), full = req.query.format === 'xlsx' && req.query.detail === '1'; // full: Excel chi tiết, mỗi người đủ mọi ngày trong tháng
  if (full && staff.length * 31 > MAX_EXPORT) throw new HttpError(400, `Có ${staff.length.toLocaleString('vi-VN')} nhân viên, quá nhiều cho một file. Vui lòng chọn từng đơn vị`);
  const [board, extra] = staff.length ? await Promise.all([buildRows(staff, from, to, { gentle: true, everyDay: true }), queryOvertime({ from, to, statuses: ['SETTLED'], allowMissing: true })]) : [{ rows: [] }, []];
  const credit = board.rows.reduce((m, r) => m.set(r.employeeCode, (m.get(r.employeeCode) || 0) + (r.credit || 0)), new Map()), own = byPerson(board.rows.filter(r => !r.blank)), hoursOf = extra.reduce((m, r) => m.set(r.employeeCode, (m.get(r.employeeCode) || 0) + (r.result?.hours || 0)), new Map());
  const rows = staff.filter(e => !e.gone || e.left || own.has(e.code)).map(e => {
    const list = own.get(e.code) || [], n = (f) => list.filter(f).length, days = (k) => leave.round1(list.reduce((t, r) => t + (r.off?.[k] || 0), 0)), work = list.filter(r => r.in || r.out);
    return {
      code: e.code, name: e.name, dept: e.dept, left: e.gone ? e.left || 'chưa rõ ngày' : '', credit: Math.round((credit.get(e.code) || 0) * 1e4) / 1e4, worked: work.length, hours: overtime.round2(work.reduce((s, r) => s + (Number(r.hours) || 0), 0)), late: n(r => r.flags.includes('LATE')), early: n(r => r.flags.includes('EARLY')), missing: n(r => r.flags.includes('MISSING')), absent: n(r => r.flags.includes('ABSENT')),
      annual: days('ANNUAL'), comp: days('COMP'), paid: days('PAID'), sick: days('SICK'), unpaid: days('UNPAID'), trip: n(r => r.status === 'TRIP' && r.statusText === 'Công tác'), overtime: overtime.round2(hoursOf.get(e.code) || 0), need: n(r => r.result === 'NEED')
    };
  }).sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.code.localeCompare(b.code));
  if (full) {
    const { sees, seesNote } = await leaveSight(req), publicHolidays = (await getAppDataValue('publicHolidays')) || [], std = Number(board.hoConfig?.standardHoursPerDay) || 8, daysOf = byPerson(board.rows), byDay = new Map(), wanted = new Set(rows.map(r => r.code));
    for (const r of extra) { const k = `${r.employeeCode}|${r.workDate}`; byDay.set(k, (byDay.get(k) || 0) + (r.result?.hours || 0)); }
    const leavesOf = byPerson((await getAllForCollection('leaveRequests')).filter(l => wanted.has(l.employeeCode) && ['PENDING', 'APPROVED'].includes(l.status) && l.fromDate <= to && (l.toDate || l.fromDate) >= from));
    const people = []; for (const r of rows) {
      const mine = leavesOf.get(r.code) || [], days = (daysOf.get(r.code) || []).map(d => monthExcel.dayView(d, { leaves: mine.filter(l => attendance.leaveCovers(l, d.workDate)), std, overtime: byDay.get(`${r.code}|${d.workDate}`) || 0, sees, seesNote: seesNote(r.code, d.explain), publicHolidays, left: isDay(r.left) ? r.left : '' }));
      people.push({ code: r.code, name: r.name, dept: r.dept, totals: { ...r, compHours: overtime.round2(days.reduce((s, d) => s + d.compHours, 0)) }, days }); if (people.length % 50 === 0) await breathe();
    }
    const scope = `Đơn vị: ${req.query.dept ? String(req.query.dept) : all ? 'Toàn công ty' : req.freshUser.dept}${req.query.q ? `. Lọc nhân viên: ${String(req.query.q).slice(0, 60)}` : ''}`;
    log(req, 'ATTENDANCE_MONTH_EXPORT', month, `Xuất bảng công chi tiết tháng ${month.slice(5)}/${month.slice(0, 4)}: ${people.length} nhân viên. ${scope}`);
    return monthExcel.streamMonth(res, { month, scope, people });
  }
  if (req.query.format === 'xlsx') return sendXlsx(res, `CongThang_${month}`, [{ sheetName: 'CongThang', columns: WORK_COLUMNS, rows: rows.map(r => ({ ...r, left: isDay(r.left) ? vn(r.left) : r.left })) }]);
  res.json({ month, rows, depts });
}));

// ----- Chi Tiết Chấm Công: mỗi dòng một nhân viên một ngày, kèm nơi chấm đến và về -----
const DETAIL_MAX_DAYS = 62, DETAIL_PAGE = 50;
const DETAIL_COLUMNS = [['Ngày', 'day', 12], ['Thứ', 'weekday', 10], ['Mã NV', 'code', 12], ['Họ Tên', 'name', 28], ['Khối', 'blockText', 10], ['Phòng Ban / Siêu Thị', 'dept', 28], ['Ca Làm', 'shift', 26], ['Giờ Đến', 'in', 12], ['Địa Điểm Chấm Đến', 'inPlace', 26], ['Giờ Về', 'out', 16], ['Địa Điểm Chấm Về', 'outPlace', 26], ['Đi Muộn (phút)', 'late', 14], ['Về Sớm (phút)', 'early', 14], ['Tình Trạng', 'statusText', 30], ['Giải Trình', 'resultText', 20], ['Khác Nơi Làm Việc', 'elsewhere', 18], ['Số Lượt Chấm', 'count', 14], ['Các Lượt Chấm', 'list', 60]];
const weekday = (d) => ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'][new Date(`${d}T00:00:00`).getDay()];
const hhmm = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const detailView = (r) => ({ code: r.employeeCode, name: r.name, dept: r.dept, block: r.block, workDate: r.workDate, weekday: weekday(r.workDate), shift: r.shift && Number.isInteger(r.startMin) && Number.isInteger(r.endMin) ? `${r.shift} ${hhmm(r.startMin)} – ${hhmm(r.endMin)}` : r.shift, in: r.in, out: r.out, inPlace: r.inPlace, outPlace: r.outPlace, inElse: r.inElse, outElse: r.outElse, lateMin: r.lateMin || 0, earlyMin: r.earlyMin || 0, flags: r.flags, status: r.status, statusText: r.statusText, resultText: board.RESULT_LABELS[r.result] || '', punches: r.punches });
let lastDetail = null; // giữ kết quả lượt xem gần nhất 1 phút để lật trang không phải tính lại
router.get('/attendance-detail', reportOnly, exportLimiter, wrap('/attendance-detail', async (req, res) => {
  const from = String(req.query.from || ''), asked = String(req.query.to || '');
  if (!isDay(from) || !isDay(asked)) throw new HttpError(400, 'Khoảng ngày không hợp lệ');
  if (asked < from) throw new HttpError(400, 'Đến ngày phải sau hoặc bằng Từ ngày');
  if (board.daysBetween(from, asked) >= DETAIL_MAX_DAYS) throw new HttpError(400, `Chọn tối đa ${DETAIL_MAX_DAYS} ngày mỗi lần xem`);
  const to = asked < today() ? asked : today(), addDay = (d, n) => { const [y, m, x] = d.split('-').map(Number); return attendance.localDateStr(new Date(y, m - 1, x + n)); };
  const block = ['HO', 'STORE'].includes(req.query.block) ? req.query.block : '', place = String(req.query.place || ''), status = Object.hasOwn(detail.FILTERS, String(req.query.status)) ? String(req.query.status) : '', xlsx = req.query.format === 'xlsx';
  const [stores, storeCodes, hoCodes] = await Promise.all(['stores', 'storeExternalCodes', 'hoLocationCodes'].map(k => getAppDataValue(k)));
  const ctx = { places: buildPlaceByCode(storeCodes, hoCodes), hoNames: new Set(Object.keys(hoCodes || {})) };
  // Lấy lượt chấm theo từng nhóm 100 người: không đọc một lúc hàng trăm nghìn lượt.
  const attach = async (rows) => {
    const own = [...byPerson(rows)], first = rows.reduce((m, r) => (r.workDate < m ? r.workDate : m), to), last = rows.reduce((m, r) => (r.workDate > m ? r.workDate : m), from);
    for (let i = 0; i < own.length; i += 100) { const some = own.slice(i, i + 100); detail.attachPunches(some.flatMap(([, l]) => l), await listPunches({ from: addDay(first, -1), toExclusive: addDay(last, 2), employeeCodes: some.map(([c]) => c) }), ctx); await breathe(); }
    return rows;
  };
  const key = JSON.stringify([req.freshUser.username, req.freshUser.dept, canManage(req.freshUser), from, to, block, place, status === 'elsewhere', req.query.dept || '', req.query.q || '']);
  let hit = lastDetail?.key === key && String(lastDetail.at) === req.query.cached && Date.now() - lastDetail.at < 60000 ? lastDetail : null;
  if (!hit) {
    const { all, staff, depts } = await loadScope(req, false, leftDuring(from, to)), blockOf = (e) => (e.workModel === 'SHIFT_BASED' ? 'STORE' : 'HO');
    const vi = new Intl.Collator('vi'), people = staff.filter(e => !block || blockOf(e) === block).sort((a, b) => vi.compare(a.dept, b.dept) || (a.code < b.code ? -1 : 1)), blocks = new Map(people.map(e => [e.code, blockOf(e)]));
    let rows = from <= to && people.length ? (await buildRows(people, addDay(from, -1), addDay(to, 1), { gentle: true })).rows : []; // thêm một ngày mỗi đầu: ca đêm tan sáng hôm sau, ca 00:00 đến trước nửa đêm
    rows = detail.markEdges(rows).filter(r => r.workDate >= from && r.workDate <= to); rows.forEach(r => { r.block = blocks.get(r.employeeCode); });
    if (place || status === 'elsewhere') rows = (await attach(rows)).filter(r => !place || r.punches.some(p => p.place === place) || r.inPlace === place);
    rows.sort((a, b) => (a.workDate === b.workDate ? 0 : a.workDate < b.workDate ? 1 : -1)); // cùng ngày thì giữ thứ tự đơn vị, mã NV đã xếp ở trên
    hit = { key, at: Date.now(), rows, all, depts, summary: detail.summarize(rows), firstDay: (await getPunchStats()).firstDay };
    if (!xlsx) { lastDetail = hit; setTimeout(() => { if (lastDetail === hit) lastDetail = null; }, 61000).unref(); }
  }
  const list = status ? hit.rows.filter(detail.FILTERS[status]) : hit.rows;
  if (xlsx) {
    if (list.length > MAX_EXPORT) throw new HttpError(400, `Có ${list.length.toLocaleString('vi-VN')} dòng, mỗi file tối đa ${MAX_EXPORT.toLocaleString('vi-VN')}. Vui lòng chọn khoảng ngày ngắn hơn hoặc lọc theo đơn vị.`);
    await attach(list);
    return streamSheetToResponse(res, { fileName: `ChiTietChamCong_${from}_${asked}.xlsx`, sheetName: 'ChiTietChamCong', columns: DETAIL_COLUMNS.map(([header, key, width]) => ({ header, key, width })), rows: list, view: (row) => { const r = detailView(row); return { ...r, day: vn(r.workDate), blockText: r.block === 'STORE' ? 'Siêu thị' : 'HO', late: r.lateMin, early: r.earlyMin, elsewhere: r.inElse || r.outElse ? 'Có' : '', count: r.punches.length, list: r.punches.map(p => `${p.time} ${p.place}`).join('; ') }; } });
  }
  const pages = Math.max(1, Math.ceil(list.length / DETAIL_PAGE)), page = Math.min(pages, Math.max(1, parseInt(req.query.page, 10) || 1)), storeSet = new Set(stores || []);
  const rows = await attach(list.slice((page - 1) * DETAIL_PAGE, page * DETAIL_PAGE));
  res.json({ rows: rows.map(detailView), total: list.length, page, pages, cached: hit.at, summary: hit.summary, companyWide: hit.all, depts: hit.depts.map(d => ({ name: d, block: storeSet.has(d) ? 'STORE' : 'HO' })), places: [...new Set(ctx.places.values())].sort((a, b) => a.localeCompare(b, 'vi')), placesFrom: !hit.firstDay || hit.firstDay > from ? hit.firstDay || 'none' : null });
}));

// ===== Quy định phép =====
router.get('/policy', manageOnly, wrap('/policy', async (req, res) => { res.json({ policy: (await loadRules()).policy }); }));
router.put('/policy', manageOnly, wrap('/policy', async (req, res) => {
  const next = leave.cleanPolicy(req.body, req.freshUser.username), before = (await loadRules()).policy;
  await setAppDataValueIfMissing(leave.CONFIG_KEY, {});
  await withLockedAppDataValue(leave.CONFIG_KEY, () => next);
  const storeText = (p) => `, siêu thị tính ${p.storeDays === 'ROSTER' ? 'theo lịch ca' : 'thứ 2 đến thứ 6'}, nghỉ thứ 7, chủ nhật có ca: ${p.storeWeekend === 'BLOCK' ? 'chặn' : 'cho phép'}${(p.storeWeekendOther || []).length ? ` (ngược lại ở ${p.storeWeekendOther.join(', ')})` : ''}`;
  const text = (p) => `${p.baseDays} ngày/năm, ${p.accrual === 'MONTHLY' ? 'cộng dần từng tháng' : 'dùng ngay cả năm'}, thâm niên ${p.seniorityYears} năm, ${p.carryOver ? `chuyển phép năm trước đến hết tháng ${p.carryUntilMonth}${p.carryMax === null ? '' : `, tối đa ${p.carryMax} ngày`}` : 'không chuyển phép năm trước'}${storeText(p)}`;
  log(req, 'LEAVE_POLICY', leave.CONFIG_KEY, `Sửa quy định phép: [${text(before)}] thành [${text(next)}]`);
  res.json({ ok: true, policy: next });
}));

// ===== Up phép bằng Excel =====
// Phép cả năm tự tính cho người chưa có quỹ: theo hợp đồng lao động đầu tiên. null: chưa có hợp đồng.
async function autoTotals(codes, year, policy) {
  const first = new Map(), wanted = new Set(codes);
  if (codes.length) for (const c of await getAllForCollection('laborContracts')) if (c.startDate && wanted.has(c.employeeCode) && !(first.get(c.employeeCode) <= c.startDate)) first.set(c.employeeCode, c.startDate);
  const again = new Map(codes.length ? ((await getAppDataValue('employeeProfiles')) || []).filter(p => p?.rehire && wanted.has(p.employeeCode)).map(p => [p.employeeCode, p]) : []);
  return (code) => { const b = leaveBasis(again.get(code), first.get(code)); return b.start ? attendance.computeAnnualLeaveDays(b.start, year, policy, b.senior) : null; };
}
router.get('/template', manageOnly, wrap('/template', async (req, res) => {
  const year = readYear(req.query.year), [{ staff }, balances, { policy }] = await Promise.all([loadScope(req), getAllForCollection('leaveBalances'), loadRules()]);
  const have = new Map(balances.filter(b => b.year === year).map(b => [b.employeeCode, b])), auto = await autoTotals(staff.filter(e => !have.has(e.code)).map(e => e.code), year, policy);
  const wb = buildTemplate(year, staff.sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.code.localeCompare(b.code)).map(e => ({ ...e, totalDays: have.get(e.code)?.totalDays ?? auto(e.code) })));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="MauPhepNam_${year}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}));
// Ngày khai và hạn dùng của giờ nghỉ bù còn tồn khai lần đầu.
async function compStamp() { const day = today(); return { day, expiresOn: overtime.compExpiry(day, overtime.resolveConfig(await getAppDataValue('overtimeConfig')), day) }; }
router.post('/parse', manageOnly, uploadRateLimiter, async (req, res) => {
  const label = 'POST /api/annual-leave/parse', file = await receiveUpload(req, res, label);
  if (!file) return;
  if (file.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx), vui lòng dùng nút Tải Mẫu' });
  try {
    const year = readYear(req.query.year), [{ staff }, balances, { policy }] = await Promise.all([loadScope({ freshUser: req.freshUser, allUsers: req.allUsers, query: {} }), getAllForCollection('leaveBalances'), loadRules()]);
    const { items, errors } = await parseFile(file.buffer, year, staff.map(e => e.code)), have = new Map(balances.filter(b => b.year === year).map(b => [b.employeeCode, b])), info = new Map(staff.map(e => [e.code, e]));
    const mineOf = byPerson(balances), stamp = await compStamp();
    const auto = await autoTotals(items.filter(i => !have.has(i.employeeCode)).map(i => i.employeeCode), year, policy), changes = [], profiles = await readPeople(req); let same = 0;
    for (const item of items) {
      try {
        const plan = planItem(item, have.get(item.employeeCode), auto(item.employeeCode), (mineOf.get(item.employeeCode) || []).filter(b => b.year !== year)), e = info.get(item.employeeCode);
        if (plan) attendance.assertMayEditOwn(req.freshUser, e.code, profiles, 'phép'); // chỉ báo khi dòng của mình có thay đổi
        if (plan) changes.push({ row: item.row, employeeCode: e.code, name: e.name, dept: e.dept, note: item.note, isNew: !have.has(e.code), warnings: warningsOf(applyAfter(have.get(e.code) || { year }, plan.after, stamp), plan.after, { policy, today: today() }), ...plan }); else same++;
      } catch (err) { errors.push({ row: item.row, message: `${item.employeeCode}: ${err.message}` }); }
    }
    res.json({ fileName: file.originalname, year, changes, same, errors: errors.sort((a, b) => a.row - b.row) });
  } catch (err) { sendCatchError(res, err, label); }
});
// { year, items: [{ employeeCode, before, after, note }] }. Số đang có khác lúc xem trước thì bỏ qua dòng đó và báo lại.
router.post('/import', manageOnly, wrap('/import', async (req, res) => {
  const year = readYear(req.body?.year), items = req.body?.items, user = req.freshUser;
  if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS) throw new HttpError(400, `Mỗi lượt ghi từ 1 đến ${MAX_ITEMS} người`);
  const { staff } = await loadScope({ freshUser: user, allUsers: req.allUsers, query: {} }), known = new Set(staff.map(e => e.code)), { policy } = await loadRules();
  const list = items.map(it => {
    const employeeCode = String(it?.employeeCode || ''), after = {}, before = {};
    if (!known.has(employeeCode)) throw new HttpError(400, `Mã NV "${employeeCode.slice(0, 40)}" không phải nhân viên đang làm`);
    for (const [k, label, max] of FIELDS) {
      if (it?.after?.[k] === undefined) continue;
      const v = it.after[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new HttpError(400, `${employeeCode}: ${label} không hợp lệ`);
      after[k] = v; before[k] = it.before?.[k] ?? null;
    }
    if (!Object.keys(after).length) throw new HttpError(400, `${employeeCode}: không có số nào thay đổi`);
    return { employeeCode, after, before, note: String(it.note || '').trim().slice(0, 200) };
  });
  if (new Set(list.map(x => x.employeeCode)).size !== list.length) throw new HttpError(400, 'Có Mã NV bị trùng, vui lòng chọn lại file');
  const profiles = await readPeople(req), skipped = [], done = [], moved = 'số phép vừa có người thay đổi, vui lòng up lại', stamp = await compStamp(), userOf = new Map((profiles || []).map(p => [p.employeeCode, p.username]));
  // Hạ số giờ còn tồn xuống dưới số nhân viên đã đăng ký nghỉ bù thì không ghi.
  const overused = async (code, own, next) => {
    const [mine, leaves, holidays] = await Promise.all([queryOvertime({ employeeCodes: [code], settlement: 'COMP', allowMissing: true }), getAllForCollection('leaveRequests'), getAppDataValue('publicHolidays')]);
    const debits = overtime.debitsOf(leaves.filter(l => l.employeeCode === code), holidays), short = (bs) => overtime.compBalance(overtime.creditsOf(mine, overtime.openingOf(bs, code)), debits, stamp.day).shortfall;
    return short([...own.filter(b => b.year !== year), next]) > short(own);
  };
  for (const it of list) {
    let own = false; try { own = attendance.assertMayEditOwn(user, it.employeeCode, profiles, 'phép'); } catch (err) { skipped.push({ employeeCode: it.employeeCode, reason: err.message }); continue; }
    const entry = { at: attendance.nowVN(), by: user.username, note: it.note, before: it.before, after: it.after };
    // Cùng khoá với tạo quỹ phép bằng tay (lib/createValidation.js leaveBalances.getLockKey). Dòng có giờ nghỉ bù giữ thêm khoá nộp đơn nghỉ,
    // lấy trước như /overtime/:id/reopen: không để vừa hạ số giờ vừa đăng ký nghỉ bù bằng số giờ đó.
    const run = (fn) => (it.after.compOpening === undefined ? fn() : withAppLock(`leave_request:${userOf.get(it.employeeCode) || it.employeeCode}`, fn));
    const result = await run(() => withAppLock(`leave_balance:${it.employeeCode}:${year}`, async () => {
      const own = (await getAllForCollection('leaveBalances')).filter(b => b.employeeCode === it.employeeCode), found = own.find(b => b.year === year);
      if (it.after.compOpening > 0 && own.some(b => b.year !== year && b.compOpening?.hours > 0)) return 'giờ nghỉ bù còn tồn đã khai ở file phép năm khác';
      if (found && it.after.compOpening < currentOf(found, 'compOpening') && await overused(it.employeeCode, own, applyAfter(found, it.after, stamp))) return 'nhân viên đã đăng ký nghỉ bù nhiều hơn số giờ còn tồn mới';
      if (!found) {
        if (it.after.totalDays === undefined) return moved;
        await createForCollection('leaveBalances', () => ({ ...applyAfter({ ...attendance.defaultLeaveBalance(it.employeeCode, year, it.after.totalDays), baseDays: policy.baseDays }, it.after, stamp), changes: [entry] }));
        return null;
      }
      let same = true;
      await withLockedRecordForCollection('leaveBalances', found.id, (b) => {
        same = Object.keys(it.after).every(k => currentOf(b, k) === it.before[k]);
        return same ? { ...applyAfter(b, it.after, stamp), ...(it.after.totalDays !== undefined ? { baseDays: policy.baseDays } : {}), changes: [...(b.changes || []), entry].slice(-20), updatedAt: entry.at } : b;
      });
      return same ? null : moved;
    }));
    if (result) skipped.push({ employeeCode: it.employeeCode, reason: result }); else { done.push(it); if (own) await warnSelfEdit(req, req.allUsers, String(year), 'up phép năm của mình bằng file'); }
  }
  if (done.length) log(req, 'LEAVE_IMPORT', `Phép năm ${year}`, `Up phép năm ${year}: ${done.length} người (${done.map(d => `${d.employeeCode} ${Object.entries(d.after).map(([k, v]) => `${FIELDS.find(f => f[0] === k)[1]} ${d.before[k] ?? '-'}→${v}`).join(', ')}`).join('; ')})`);
  res.json({ ok: true, changed: done.length, skipped });
}));

module.exports = Object.assign(router, { leftDuring }); // dùng lại ở routes/payrollWork.js
