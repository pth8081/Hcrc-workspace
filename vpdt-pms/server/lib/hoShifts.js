// lib/hoShifts.js — v33.90: nhiều ca cho khối văn phòng (HO), gán ca theo phòng hoặc theo người, và trường hợp được đi muộn, về sớm (nuôi con nhỏ...).
// Lưu trong AppData 'attendanceHoConfig' để mọi nơi tính công đọc cùng một chỗ:
//   shifts: [{ id, name, startTime, endTime, breakMinutes, lateGraceMinutes, active }], defaultShiftId. Giờ của ca mặc định luôn là startTime, endTime, breakMinutes, lateGraceMinutes ở ngoài cùng.
//   assignments: [{ id, kind: 'PERSON' | 'DEPT', people: [mã NV], depts: [tên phòng], shiftId, from, to }]
//   flexCases: [{ id, employeeCode, reason, birthDate, months, lateMin, earlyMin, from, to, note }] áp dụng cả khối HO và siêu thị.
// assignments, flexCases là thông tin cá nhân: không gửi qua GET /api/data (routes/data.js), chỉ Nhân Sự đọc ở /api/ho-shifts.
const { HttpError } = require('./httpErrors');

const CONFIG_KEY = 'attendanceHoConfig', PRIVATE = ['assignments', 'flexCases'], MANAGED = ['shifts', 'defaultShiftId', ...PRIVATE];
const BASE = ['startTime', 'endTime', 'breakMinutes', 'lateGraceMinutes'], MAX_SHIFTS = 30, MAX_ROWS = 1000, MAX_PICK = 500, MIN_LEFT = 60;
const REASONS = { CHILD: 'Nuôi con nhỏ', PREGNANT: 'Mang thai', OTHER: 'Lý do khác' };
const CHILD_DEFAULT = { months: 12, lateMin: 30, earlyMin: 30 };
const pad = (n) => String(n).padStart(2, '0'), dayStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && dayStr(new Date(`${s}T00:00:00`)) === s;
const toMin = (t) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t || '') ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null);
const covers = (x, day) => x.from <= day && (!x.to || x.to >= day), overlap = (a, b) => (!a.to || a.to >= b.from) && (!b.to || b.to >= a.from);
const vn = (d) => d.split('-').reverse().join('/');

// Danh sách ca, ca mặc định lấy giờ ở ngoài cùng. Chưa khai ca nào: một ca "Hành chính" như trước v33.90.
function shiftsOf(cfg) {
  const base = { startTime: cfg?.startTime || '08:00', endTime: cfg?.endTime || '17:00', breakMinutes: Number(cfg?.breakMinutes ?? 60) || 0, lateGraceMinutes: Number(cfg?.lateGraceMinutes) || 0 };
  const list = Array.isArray(cfg?.shifts) && cfg.shifts.length ? cfg.shifts : [{ id: 1, name: 'Hành chính' }], id = list.some(s => s.id === cfg?.defaultShiftId) ? cfg.defaultShiftId : list[0].id;
  return list.map(s => (s.id === id ? { ...s, ...base, active: true, isDefault: true } : { ...s, isDefault: false }));
}
// Ưu tiên: theo người, rồi theo phòng, cuối cùng là ca mặc định.
function shiftFor(cfg, code, dept, day) {
  const rows = (cfg?.assignments || []).filter(a => covers(a, day)), list = shiftsOf(cfg);
  const hit = (code && rows.find(a => a.kind === 'PERSON' && a.people.includes(code))) || (dept && rows.find(a => a.kind === 'DEPT' && a.depts.includes(dept)));
  return (hit && list.find(s => s.id === hit.shiftId)) || list.find(s => s.isDefault);
}
const flexFor = (cfg, code, day) => (code && (cfg?.flexCases || []).find(f => f.employeeCode === code && covers(f, day))) || null;
const flexText = (f) => [f.lateMin ? `đến muộn ${f.lateMin} phút` : '', f.earlyMin ? `về sớm ${f.earlyMin} phút` : ''].filter(Boolean).join(', ');
// Giảm giờ phải làm của một ca. full giữ giờ gốc: làm thêm tính từ lúc tan ca gốc, nửa ngày nghỉ chia theo ca gốc. Ca quá ngắn thì giữ ít nhất MIN_LEFT phút.
function applyFlex(shift, flex) {
  if (!shift || !flex) return shift;
  const segments = shift.segments.map(s => ({ ...s })), first = segments[0], last = segments.at(-1);
  first.startMin = Math.min(first.startMin + (flex.lateMin || 0), first.endMin - MIN_LEFT < first.startMin ? first.startMin : first.endMin - MIN_LEFT);
  last.endMin = Math.max(last.endMin - (flex.earlyMin || 0), Math.min(last.endMin, last.startMin + MIN_LEFT));
  return { ...shift, segments, startMin: first.startMin, endMin: last.endMin, label: `${shift.label} (được ${flexText(flex)})`, full: { startMin: shift.startMin, endMin: shift.endMin, segments: shift.segments } };
}

// ===== Kiểm và ghi. Mỗi hàm nhận cấu hình đang có, trả cấu hình mới. =====
const nextId = (list) => Math.max(0, ...(list || []).map(x => Number(x.id) || 0)) + 1;
const int = (v, label, min, max) => { const n = Number(v === '' || v === null || v === undefined ? NaN : v); if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label} phải từ ${min} đến ${max}`); return n; };
const seal = (cfg) => { const list = shiftsOf(cfg); return { ...cfg, shifts: list.map(({ isDefault, ...s }) => s), defaultShiftId: list.find(s => s.isDefault).id }; };
function saveShift(cur, input) {
  const cfg = seal(cur || {}), id = input?.id ? Number(input.id) : null, old = id && cfg.shifts.find(s => s.id === id);
  if (id && !old) throw new HttpError(404, 'Ca này không còn, vui lòng tải lại');
  const name = String(input?.name || '').trim().slice(0, 60), start = toMin(input?.startTime), end = toMin(input?.endTime);
  if (!name) throw new HttpError(400, 'Vui lòng nhập Tên Ca');
  if (cfg.shifts.some(s => s.id !== id && s.name.toLowerCase() === name.toLowerCase())) throw new HttpError(400, `Đã có ca tên "${name}"`);
  if (start === null || end === null || end <= start) throw new HttpError(400, 'Giờ ra phải sau giờ vào trong cùng ngày');
  const row = { id: id || nextId(cfg.shifts), name, startTime: input.startTime, endTime: input.endTime, breakMinutes: int(input.breakMinutes, 'Nghỉ trưa (phút)', 0, 240), lateGraceMinutes: int(input.lateGraceMinutes, 'Trễ được phép (phút)', 0, 120), active: old ? old.active !== false : true };
  if (end - start - row.breakMinutes < MIN_LEFT) throw new HttpError(400, 'Thời gian làm việc của ca quá ngắn so với giờ nghỉ trưa');
  if (!old && cfg.shifts.length >= MAX_SHIFTS) throw new HttpError(400, `Tối đa ${MAX_SHIFTS} ca`);
  const next = { ...cfg, shifts: old ? cfg.shifts.map(s => (s.id === id ? row : s)) : [...cfg.shifts, row] };
  return row.id === cfg.defaultShiftId ? { ...next, ...Object.fromEntries(BASE.map(k => [k, row[k]])) } : next;
}
function setDefault(cur, id) {
  const cfg = seal(cur || {}), row = cfg.shifts.find(s => s.id === Number(id)); if (!row) throw new HttpError(404, 'Ca này không còn, vui lòng tải lại');
  if (row.active === false) throw new HttpError(400, 'Ca đang ngừng dùng, vui lòng dùng lại trước');
  return { ...cfg, defaultShiftId: row.id, ...Object.fromEntries(BASE.map(k => [k, row[k]])) };
}
function setActive(cur, id, active, today) {
  const cfg = seal(cur || {}), row = cfg.shifts.find(s => s.id === Number(id)); if (!row) throw new HttpError(404, 'Ca này không còn, vui lòng tải lại');
  if (!active && row.id === cfg.defaultShiftId) throw new HttpError(400, 'Không ngừng dùng được ca mặc định. Hãy đặt ca khác làm mặc định trước');
  if (!active && (cfg.assignments || []).some(a => a.shiftId === row.id && (!a.to || a.to >= today))) throw new HttpError(400, `Còn nhóm đang được gán ca "${row.name}". Hãy đổi ca hoặc nhập Đến Ngày cho nhóm đó trước`);
  return { ...cfg, shifts: cfg.shifts.map(s => (s.id === row.id ? { ...s, active: !!active } : s)) };
}
const pickList = (v) => [...new Set((Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(Boolean))];
function period(input) {
  const from = String(input?.from || ''), to = String(input?.to || '') || null;
  if (!isDay(from)) throw new HttpError(400, 'Vui lòng chọn Từ Ngày'); if (to && (!isDay(to) || to < from)) throw new HttpError(400, 'Đến Ngày phải từ Từ Ngày trở đi'); return { from, to };
}
// staff: Map mã NV → { name, office }. depts: phòng ban trong danh mục.
function saveAssignment(cur, input, { staff, depts }) {
  const cfg = seal(cur || {}), list = cfg.assignments || [], id = input?.id ? Number(input.id) : null, old = id && list.find(a => a.id === id); if (id && !old) throw new HttpError(404, 'Nhóm này không còn, vui lòng tải lại');
  const kind = input?.kind === 'DEPT' ? 'DEPT' : 'PERSON', key = kind === 'DEPT' ? 'depts' : 'people', picked = pickList(input?.[key]); if (!picked.length) throw new HttpError(400, kind === 'DEPT' ? 'Vui lòng chọn phòng ban' : 'Vui lòng chọn nhân viên'); if (picked.length > MAX_PICK) throw new HttpError(400, `Mỗi nhóm tối đa ${MAX_PICK}`);
  const kept = new Set(old?.[key] || []); // người đã nghỉ, phòng đã bỏ vẫn giữ được trong nhóm cũ
  for (const x of picked) if (!kept.has(x)) { if (kind === 'DEPT' && !depts.includes(x)) throw new HttpError(400, `Không có phòng ban "${x.slice(0, 60)}"`); if (kind === 'PERSON' && !staff.get(x)?.office) throw new HttpError(400, `Mã "${x.slice(0, 20)}" không phải nhân viên khối văn phòng đang làm`); }
  const shift = cfg.shifts.find(s => s.id === Number(input?.shiftId)); if (!shift) throw new HttpError(400, 'Vui lòng chọn Ca'); if (shift.active === false && old?.shiftId !== shift.id) throw new HttpError(400, `Ca "${shift.name}" đang ngừng dùng`);
  const row = { id: id || nextId(list), kind, people: [], depts: [], [key]: picked, shiftId: shift.id, ...period(input) };
  for (const a of list) if (a.id !== row.id && a.kind === kind && overlap(a, row)) { const same = picked.find(x => a[key].includes(x)); if (same) throw new HttpError(409, `${kind === 'DEPT' ? `Phòng "${same}"` : `${same} ${staff.get(same)?.name || ''}`.trim()} đã được gán ca "${cfg.shifts.find(s => s.id === a.shiftId)?.name || ''}" từ ${vn(a.from)}${a.to ? ` đến ${vn(a.to)}` : ''}. Hãy sửa nhóm đó hoặc chọn khoảng ngày khác`); }
  if (!old && list.length >= MAX_ROWS) throw new HttpError(400, `Tối đa ${MAX_ROWS} nhóm`);
  return { ...cfg, assignments: old ? list.map(a => (a.id === id ? row : a)) : [...list, row] };
}
const dayBefore = (d) => { d.setDate(d.getDate() - 1); return dayStr(d); };
// Hết hưởng: ngày trước ngày con đủ số tháng (sinh 20/12/2026, 12 tháng → 19/12/2027).
function childUntil(birthDate, months) { const [y, m, d] = birthDate.split('-').map(Number), last = new Date(y, m - 1 + months + 1, 0).getDate(); return d > last ? dayStr(new Date(y, m - 1 + months + 1, 0)) : dayBefore(new Date(y, m - 1 + months, d)); }
function saveFlex(cur, input, { staff }) {
  const cfg = cur || {}, list = cfg.flexCases || [], id = input?.id ? Number(input.id) : null, old = id && list.find(f => f.id === id); if (id && !old) throw new HttpError(404, 'Trường hợp này không còn, vui lòng tải lại');
  const employeeCode = String(input?.employeeCode || '').trim(); if (old?.employeeCode !== employeeCode && !staff.has(employeeCode)) throw new HttpError(400, 'Vui lòng chọn nhân viên đang làm'); if (!Object.hasOwn(REASONS, String(input?.reason))) throw new HttpError(400, 'Vui lòng chọn Lý Do');
  const lateMin = int(input.lateMin || 0, 'Được đi muộn (phút)', 0, 240), earlyMin = int(input.earlyMin || 0, 'Được về sớm (phút)', 0, 240); if (!lateMin && !earlyMin) throw new HttpError(400, 'Nhập số phút được đi muộn hoặc được về sớm');
  const row = { id: id || nextId(list), employeeCode, reason: input.reason, lateMin, earlyMin, note: String(input.note || '').trim().slice(0, 200) };
  if (input.reason === 'CHILD') {
    const birthDate = String(input.birthDate || ''), months = int(input.months, 'Số tháng được hưởng', 1, 36); if (!isDay(birthDate)) throw new HttpError(400, 'Vui lòng nhập Ngày Sinh Con');
    const to = childUntil(birthDate, months), from = String(input.from || '') || birthDate; if (!isDay(from) || from < birthDate || from > to) throw new HttpError(400, `Áp Dụng Từ phải trong khoảng ${vn(birthDate)} đến ${vn(to)}`); Object.assign(row, { birthDate, months, from, to });
  } else { Object.assign(row, period(input)); if (!row.to) throw new HttpError(400, 'Vui lòng nhập Đến Ngày'); }
  if (list.some(f => f.id !== row.id && f.employeeCode === employeeCode && overlap(f, row))) throw new HttpError(409, 'Nhân viên này đã có một trường hợp trùng khoảng ngày');
  if (!old && list.length >= MAX_ROWS) throw new HttpError(400, `Tối đa ${MAX_ROWS} trường hợp`);
  return { ...cfg, flexCases: old ? list.map(f => (f.id === id ? row : f)) : [...list, row] };
}
function removeRow(cur, key, id) { const list = cur?.[key] || []; if (!list.some(x => x.id === Number(id))) throw new HttpError(404, 'Dòng này không còn, vui lòng tải lại'); return { ...cur, [key]: list.filter(x => x.id !== Number(id)) }; }

// ===== Ghi, đọc chung với đường cấu hình cũ, đổi tên =====
const publicView = (cfg) => { if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return cfg; const out = { ...cfg }; for (const k of PRIVATE) delete out[k]; return out; };
// POST /api/data chỉ sửa giờ chung, thứ 7, giải trình: ca, gán ca và trường hợp riêng luôn lấy bản đang lưu, không nhận từ trình duyệt.
const keepManaged = (value, cur) => { const out = { ...value }; for (const k of MANAGED) { if (cur?.[k] === undefined) delete out[k]; else out[k] = cur[k]; } return out; };
const swapAll = (cfg, key, field, from, to) => (!(cfg?.[key] || []).some(x => (Array.isArray(x[field]) ? x[field].includes(from) : x[field] === from)) ? cfg : { ...cfg, [key]: cfg[key].map(x => (Array.isArray(x[field]) ? { ...x, [field]: [...new Set(x[field].map(v => (v === from ? to : v)))] } : x[field] === from ? { ...x, [field]: to } : x)) });
const renameDept = (cfg, from, to) => swapAll(cfg, 'assignments', 'depts', from, to);
const renameCode = (cfg, from, to) => swapAll(swapAll(cfg, 'assignments', 'people', from, to), 'flexCases', 'employeeCode', from, to);
async function renameEmployee(from, to) { const { getAppDataValue, withLockedAppDataValue } = require('./appData'), cur = await getAppDataValue(CONFIG_KEY); if (cur && renameCode(cur, from, to) !== cur) await withLockedAppDataValue(CONFIG_KEY, (c) => renameCode(c, from, to)); }

module.exports = { CONFIG_KEY, PRIVATE, REASONS, CHILD_DEFAULT, shiftsOf, shiftFor, flexFor, flexText, applyFlex, saveShift, setDefault, setActive, saveAssignment, saveFlex, childUntil, removeRow, covers, publicView, keepManaged, renameDept, renameCode, renameEmployee, vn };
