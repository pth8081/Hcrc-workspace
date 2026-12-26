// lib/leaveTypes.js — Danh mục loại nghỉ (v33.03): trừ quỹ nào, ai trả lương, nghỉ theo ngày/nửa ngày/giờ, tối đa mấy ngày. Nhân Sự sửa ở Công & Phép → Cấu Hình → Loại Nghỉ.
// Mã nhóm lưu ở leaveType, loại cụ thể ở typeId. Tên và cách trả lương chụp vào đơn lúc nộp: sửa danh mục không đổi đơn cũ.
const crypto = require('crypto');
const { HttpError } = require('./httpErrors');

const CONFIG_KEY = 'attendanceLeaveTypes';
const GROUPS = { ANNUAL: 'Phép năm', COMP: 'Nghỉ bù', UNPAID: 'Không lương', PERSONAL: 'Việc riêng', SICK: 'Ốm, con ốm', MATERNITY: 'Thai sản' };
const PAYS = { COMPANY: 'Công ty trả', NONE: 'Không lương', BHXH: 'BHXH trả' };
const UNITS = { DAY: 'Cả ngày', HALF: 'Nửa ngày', HOUR: 'Theo giờ' };
const ALL = ['DAY', 'HALF', 'HOUR'], t = (id, group, label, pay, units, maxDays = null) => ({ id, group, label, pay, units, maxDays, active: true });
// Số ngày việc riêng theo Điều 115 Bộ luật Lao động; chế độ BHXH theo giấy tờ nên không đặt mức cứng.
const DEFAULT_TYPES = [
  t('ANNUAL', 'ANNUAL', 'Phép năm', 'COMPANY', ALL), t('COMP', 'COMP', 'Nghỉ bù', 'COMPANY', ALL), t('UNPAID', 'UNPAID', 'Nghỉ không lương', 'NONE', ALL),
  t('WEDDING', 'PERSONAL', 'Bản thân kết hôn', 'COMPANY', ['DAY'], 3), t('CHILD_WEDDING', 'PERSONAL', 'Con kết hôn', 'COMPANY', ['DAY'], 1),
  t('FUNERAL', 'PERSONAL', 'Tang cha mẹ (cả bên vợ, chồng), vợ, chồng, con', 'COMPANY', ['DAY'], 3),
  t('FAMILY', 'PERSONAL', 'Ông bà, anh chị em ruột mất; cha mẹ, anh chị em ruột kết hôn', 'NONE', ['DAY'], 1),
  t('SICK', 'SICK', 'Bản thân ốm', 'BHXH', ['DAY', 'HALF']), t('CHILD_SICK', 'SICK', 'Chăm con ốm (dưới 7 tuổi)', 'BHXH', ['DAY', 'HALF']), t('ACCIDENT', 'SICK', 'Tai nạn lao động, đang điều trị', 'COMPANY', ['DAY']),
  t('PRENATAL', 'MATERNITY', 'Khám thai', 'BHXH', ['DAY']), t('MATERNITY', 'MATERNITY', 'Nghỉ thai sản', 'BHXH', ['DAY']), t('PATERNITY', 'MATERNITY', 'Vợ sinh con', 'BHXH', ['DAY']), t('RECOVERY', 'MATERNITY', 'Dưỡng sức sau ốm, sau sinh', 'BHXH', ['DAY'])
];
const FIXED = new Set(['ANNUAL', 'COMP', 'UNPAID']); // phần mềm tính riêng: không đổi cách trả lương
const MAX_TYPES = 60;
const DAY_LIMIT = 90, MATERNITY_LIMIT = 240; // số ngày lịch tối đa của một đơn

function resolveTypes(saved) {
  const rows = Array.isArray(saved) ? saved.filter(x => x && x.id && GROUPS[x.group]) : [], byId = new Map(rows.map(x => [x.id, x]));
  return [...DEFAULT_TYPES.map(d => (byId.has(d.id) ? { ...d, ...byId.get(d.id), group: d.group, ...(FIXED.has(d.id) ? { pay: d.pay } : {}) } : d)), ...rows.filter(x => !DEFAULT_TYPES.some(d => d.id === x.id))];
}
// Đơn gửi lên: typeId, hoặc leaveType của trang đang mở từ bản cũ (chỉ nhận loại không mơ hồ).
function pickType(saved, payload) {
  const id = String(payload?.typeId || payload?.leaveType || '').trim(), type = resolveTypes(saved).find(x => x.id === id);
  if (!type) throw new HttpError(400, ['HOURLY', 'COMP_HOURLY', 'PERSONAL'].includes(id) ? 'Form đăng ký nghỉ đã đổi, vui lòng tải lại trang rồi chọn lại loại nghỉ' : 'Loại nghỉ không hợp lệ');
  if (!type.active) throw new HttpError(400, `Loại nghỉ "${type.label}" đã ngừng dùng`);
  return type;
}
function cleanType(input, saved) {
  const id = String(input?.id || ''), old = id ? resolveTypes(saved).find(x => x.id === id) : null;
  if (id && !old) throw new HttpError(404, 'Không tìm thấy loại nghỉ, vui lòng tải lại trang');
  const label = String(input?.label || '').replace(/\s+/g, ' ').trim(), fixed = old && FIXED.has(old.id), group = old ? old.group : String(input?.group || '');
  if (!label || label.length > 100) throw new HttpError(400, 'Tên loại nghỉ phải có từ 1 đến 100 ký tự');
  if (!old && !['PERSONAL', 'SICK', 'MATERNITY'].includes(group)) throw new HttpError(400, 'Vui lòng chọn nhóm');
  if (resolveTypes(saved).some(x => x.id !== id && x.label.toLowerCase() === label.toLowerCase())) throw new HttpError(400, `Đã có loại nghỉ "${label}"`);
  const pay = fixed ? old.pay : String(input?.pay || ''), units = Object.keys(UNITS).filter(u => (Array.isArray(input?.units) ? input.units : []).includes(u));
  if (!PAYS[pay]) throw new HttpError(400, 'Vui lòng chọn ai trả lương');
  if (!units.length) throw new HttpError(400, 'Chọn ít nhất một cách nghỉ: cả ngày, nửa ngày hoặc theo giờ');
  const max = input?.maxDays === '' || input?.maxDays === null || input?.maxDays === undefined ? null : Number(input.maxDays);
  if (max !== null && !(max >= 0.5 && max <= MATERNITY_LIMIT)) throw new HttpError(400, `Số ngày tối đa phải từ 0,5 đến ${MATERNITY_LIMIT}, để trống nếu không giới hạn`);
  if (fixed && input?.active === false) throw new HttpError(400, `Không ngừng dùng được "${old.label}"`);
  return { id: id || `T${crypto.randomBytes(4).toString('hex')}`, group, label, pay, units, maxDays: fixed ? null : max, active: input?.active !== false };
}
function saveType(saved, type) {
  const rows = resolveTypes(saved), i = rows.findIndex(x => x.id === type.id);
  if (i < 0 && rows.length >= MAX_TYPES) throw new HttpError(400, `Tối đa ${MAX_TYPES} loại nghỉ`);
  return i < 0 ? [...rows, type] : rows.map(x => (x.id === type.id ? type : x));
}

// Tên hiện ra của một đơn, kể cả đơn nộp trước v33.03.
const OLD_LABELS = { ANNUAL: 'Phép năm', UNPAID: 'Nghỉ không lương', SICK: 'Nghỉ ốm', PERSONAL: 'Nghỉ việc riêng', HOURLY: 'Nghỉ theo giờ', COMP: 'Nghỉ bù', COMP_HOURLY: 'Nghỉ bù theo giờ' };
const labelOf = (leave) => leave.typeLabel || OLD_LABELS[leave.leaveType] || leave.leaveType;

module.exports = { CONFIG_KEY, GROUPS, PAYS, UNITS, FIXED, DEFAULT_TYPES, DAY_LIMIT, MATERNITY_LIMIT, OLD_LABELS, resolveTypes, pickType, cleanType, saveType, labelOf };
