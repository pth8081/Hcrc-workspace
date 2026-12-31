// routes/hoShifts.js — v33.90: ca làm việc khối văn phòng, gán ca, trường hợp được đi muộn về sớm. Mount tại /api/ho-shifts. Quy tắc ở lib/hoShifts.js.
//   GET /                          -> ca, nhóm gán, trường hợp riêng, danh sách người và phòng để chọn
//   POST /shifts ; POST /shifts/:id/default ; POST /shifts/:id/active { active }
//   POST /assignments ; DELETE /assignments/:id ; POST /flex ; DELETE /flex/:id
// Chỉ người có quyền Quản Lý Công/Phép (hoặc Quản Trị) dùng được.
const express = require('express');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { insertSystemLog } = require('../lib/systemLogStore');
const { sendCatchError } = require('../lib/errorResponse');
const attendance = require('../lib/attendance');
const ho = require('../lib/hoShifts');
const { loadPeople, toEmployee } = require('./attendanceBoard');

const router = express.Router();
const today = () => attendance.localDateStr(new Date());
router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => {
  const u = req.freshUser;
  if (!hasModuleAccessServer(u, 'hrAttendance') || !hasModuleAccessServer(u, 'hrAttendanceManageTab') || !(u.perms?.admin || u.perms?.hrAttendanceManage)) return res.status(403).json({ error: 'Cần quyền Quản Lý Công/Phép' });
  next();
});
const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/ho-shifts${label}`); } };
function log(req, actionType, targetObject, description) {
  insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType, targetObject: String(targetObject), description: description.slice(0, 900), status: 'SUCCESS' })
    .catch(e => console.error('Lỗi ghi nhật ký hệ thống (Ca Văn Phòng):', e.message));
}
// Người đang làm: { code, name, dept, office }. all: gồm cả người đã nghỉ, để hiện tên trong nhóm cũ.
async function loadStaff(req) {
  const people = await loadPeople(req), all = new Map(people.profiles.map(p => { const e = toEmployee(p, people, true); return [e.code, { code: e.code, name: e.name, dept: e.dept, office: e.workModel === 'OFFICE_HOURS', active: p.status !== 'INACTIVE' }]; }));
  return { all, staff: new Map([...all].filter(([, e]) => e.active)) };
}
const loadDepts = async () => ((await getAppDataValue('depts')) || []).map(d => (typeof d === 'string' ? d : d?.name)).filter(Boolean);
async function change(fn) {
  await setAppDataValueIfMissing(ho.CONFIG_KEY, {}); let next;
  await withLockedAppDataValue(ho.CONFIG_KEY, (cur) => { next = fn(cur || {}); return next; }); return next;
}
const send = (res, cfg) => res.json({ ok: true, config: ho.publicView(cfg) });
const shiftText = (s) => `${s.name} ${s.startTime} – ${s.endTime}, nghỉ trưa ${s.breakMinutes} phút, trễ được phép ${s.lateGraceMinutes} phút`;

router.get('/', wrap('', async (req, res) => {
  const [cfg, { all, staff }, depts] = await Promise.all([getAppDataValue(ho.CONFIG_KEY), loadStaff(req), loadDepts()]), day = today(), count = new Map(), person = (code) => { const e = all.get(code); return { code, name: e?.name || code, dept: e?.dept || '', left: !e?.active }; };
  for (const e of staff.values()) if (e.office) { const s = ho.shiftFor(cfg, e.code, e.dept, day); count.set(s.id, (count.get(s.id) || 0) + 1); }
  const state = (x) => (x.to && x.to < day ? 'ENDED' : x.from > day ? 'NEXT' : 'ON'), order = { ON: 0, NEXT: 1, ENDED: 2 }, sort = (l) => l.sort((a, b) => order[a.state] - order[b.state] || b.from.localeCompare(a.from));
  const shifts = ho.shiftsOf(cfg).map(s => ({ ...s, people: count.get(s.id) || 0 })), nameOf = new Map(shifts.map(s => [s.id, s]));
  res.json({
    shifts, reasons: ho.REASONS, childDefault: ho.CHILD_DEFAULT, today: day,
    assignments: sort((cfg?.assignments || []).map(a => ({ ...a, people: a.people.map(person), shiftName: nameOf.get(a.shiftId)?.name || '', state: state(a) }))),
    flexCases: sort((cfg?.flexCases || []).map(f => { const e = person(f.employeeCode), s = all.get(f.employeeCode)?.office ? ho.shiftFor(cfg, f.employeeCode, e.dept, state(f) === 'ON' ? day : f.from) : null; return { ...f, ...e, shift: s ? `${s.name} (${s.startTime} – ${s.endTime})` : 'Theo lịch ca siêu thị', state: state(f) }; })),
    staff: [...staff.values()].map(({ code, name, dept, office }) => ({ code, name, dept, office })).sort((a, b) => a.name.localeCompare(b.name, 'vi')), depts
  });
}));
router.post('/shifts', wrap('/shifts', async (req, res) => {
  let before = null; const cfg = await change((cur) => { before = req.body?.id ? ho.shiftsOf(cur).find(s => s.id === Number(req.body.id)) : null; return ho.saveShift(cur, req.body); }), row = ho.shiftsOf(cfg).find(s => (before ? s.id === before.id : s.id === Math.max(...cfg.shifts.map(x => x.id))));
  log(req, 'HO_SHIFT_SAVE', row.name, before ? `Sửa ca văn phòng: [${shiftText(before)}] thành [${shiftText(row)}]` : `Thêm ca văn phòng: ${shiftText(row)}`); send(res, cfg);
}));
router.post('/shifts/:id/default', wrap('/shifts/default', async (req, res) => { const cfg = await change((cur) => ho.setDefault(cur, req.params.id)), s = ho.shiftsOf(cfg).find(x => x.isDefault); log(req, 'HO_SHIFT_DEFAULT', s.name, `Đặt ca văn phòng mặc định: ${shiftText(s)}`); send(res, cfg); }));
router.post('/shifts/:id/active', wrap('/shifts/active', async (req, res) => { const active = req.body?.active === true, cfg = await change((cur) => ho.setActive(cur, req.params.id, active, today())), s = cfg.shifts.find(x => x.id === Number(req.params.id)); log(req, 'HO_SHIFT_ACTIVE', s.name, `${active ? 'Dùng lại' : 'Ngừng dùng'} ca văn phòng ${s.name}`); send(res, cfg); }));
const rowText = (a, cfg) => `${a.kind === 'DEPT' ? `phòng ${a.depts.join(', ')}` : a.people.join(', ')} → ${ho.shiftsOf(cfg).find(s => s.id === a.shiftId)?.name || ''}, từ ${ho.vn(a.from)}${a.to ? ` đến ${ho.vn(a.to)}` : ''}`;
router.post('/assignments', wrap('/assignments', async (req, res) => {
  const [{ staff }, depts] = await Promise.all([loadStaff(req), loadDepts()]), id = Number(req.body?.id) || null; let before = null;
  const cfg = await change((cur) => { before = id && (cur.assignments || []).find(a => a.id === id); return ho.saveAssignment(cur, req.body, { staff, depts }); }), row = id ? cfg.assignments.find(a => a.id === id) : cfg.assignments.at(-1);
  log(req, 'HO_SHIFT_ASSIGN', `Nhóm ${row.id}`, `${before ? `Sửa gán ca: [${rowText(before, cfg)}] thành ` : 'Gán ca: '}[${rowText(row, cfg)}]`); send(res, cfg);
}));
router.delete('/assignments/:id', wrap('/assignments', async (req, res) => { let old; const cfg = await change((cur) => { old = (cur.assignments || []).find(a => a.id === Number(req.params.id)); return ho.removeRow(cur, 'assignments', req.params.id); }); log(req, 'HO_SHIFT_UNASSIGN', `Nhóm ${old.id}`, `Xoá gán ca: ${rowText(old, cfg)}`); send(res, cfg); }));
const flexLine = (f) => `${f.employeeCode}: ${ho.REASONS[f.reason]}, ${ho.flexText(f)}, ${ho.vn(f.from)} – ${ho.vn(f.to)}`;
router.post('/flex', wrap('/flex', async (req, res) => {
  const { staff } = await loadStaff(req), id = Number(req.body?.id) || null; let before = null;
  const cfg = await change((cur) => { before = id && (cur.flexCases || []).find(f => f.id === id); return ho.saveFlex(cur, req.body, { staff }); }), row = id ? cfg.flexCases.find(f => f.id === id) : cfg.flexCases.at(-1);
  log(req, 'FLEX_HOURS_SAVE', row.employeeCode, `${before ? `Sửa: [${flexLine(before)}] thành ` : 'Cho đi muộn, về sớm: '}[${flexLine(row)}]`); send(res, cfg);
}));
router.delete('/flex/:id', wrap('/flex', async (req, res) => { let old; const cfg = await change((cur) => { old = (cur.flexCases || []).find(f => f.id === Number(req.params.id)); return ho.removeRow(cur, 'flexCases', req.params.id); }); log(req, 'FLEX_HOURS_DELETE', old.employeeCode, `Xoá trường hợp: ${flexLine(old)}`); send(res, cfg); }));

module.exports = router;
