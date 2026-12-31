// lib/userPasswordResetImport.js — Đặt lại mật khẩu hàng loạt theo file (Hệ Thống > Phân Quyền > Đặt Lại Mật Khẩu Hàng Loạt).
// v33.81: nhận Mã Nhân Viên (file cũ theo Tên Đăng Nhập vẫn dùng được), để trống mật khẩu thì hệ thống tự tạo. Chỉ áp dụng cho tài khoản đã có.
'use strict';

const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { streamFirstSheetRows, cellToText } = require('./xlsxSafeRead');
const { hashPassword } = require('./auth');
const { validatePasswordStrength } = require('./passwordPolicy');
const { resetLoginAttempts } = require('./loginAttempts');
const { resolveProfileDisplayName } = require('./employeeProfile');
const { HttpError } = require('./httpErrors');

const MAX_ROWS_PER_IMPORT = 2000; // cùng trần với Nhập Excel Người Dùng (lib/adminExport.js).
const MAX_PER_APPLY = 100; // băm mật khẩu tốn CPU: giao diện gửi từng nhóm, mỗi lần tối đa chừng này

function buildPasswordResetTemplateWorkbook() {
  const wb = new ExcelJS.Workbook(), sheet = wb.addWorksheet('Đặt Lại Mật Khẩu');
  sheet.columns = [{ header: 'Mã Nhân Viên (*)', key: 'code', width: 20 }, { header: 'Mật Khẩu Mới (để trống thì tự tạo)', key: 'pass', width: 36 }];
  const head = sheet.getRow(1); head.font = { bold: true };
  head.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE5E7EB' } }; cell.border = { bottom: { style: 'thin' } }; });
  sheet.getColumn(1).numFmt = '@'; sheet.getColumn(2).numFmt = '@';
  const notes = wb.addWorksheet('Ghi Chú'); notes.getColumn(1).width = 110;
  ['Điền mỗi nhân viên một dòng ở sheet "Đặt Lại Mật Khẩu". Ví dụ: BL001.',
    'Để trống cột Mật Khẩu Mới thì hệ thống tự tạo cho mỗi người một mật khẩu tạm khác nhau; đặt xong tải danh sách về để gửi cho từng người.',
    'Tự gõ mật khẩu thì phải có ít nhất 8 ký tự, đủ chữ, số và ký tự đặc biệt.',
    'Người được đặt lại bị đăng xuất khỏi mọi máy và phải tự đổi mật khẩu ở lần đăng nhập tới.',
    'Muốn dùng Tên Đăng Nhập thay cho mã thì đổi tiêu đề cột đầu thành "Tên Đăng Nhập".'].forEach(t => notes.addRow([t]));
  return wb;
}

const text = (v) => (v == null ? '' : String(v).trim());
const plain = (s) => text(s).replace(/đ/gi, 'd').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');
const HEADER_HINTS = { code: ['ma nhan vien', 'ma nv'], username: ['ten dang nhap', 'username'], pass: ['mat khau'] };
function detectColumns(cells) {
  const cols = {};
  (cells || []).forEach((raw, i) => { const h = plain(cellToText(raw)); for (const [field, hints] of Object.entries(HEADER_HINTS)) if (h && cols[field] === undefined && hints.some(x => h.startsWith(x))) cols[field] = i; });
  return cols;
}

// people: { users, profiles, hrProcesses, me: người đang thao tác }. Không chắc đúng người thì báo lỗi, không đoán: đặt nhầm là đưa mật khẩu của người này cho người khác.
function buildMatcher({ users, profiles, hrProcesses, me }) {
  const low = (s) => text(s).toLowerCase(), group = (list, key) => list.reduce((m, x) => { const k = low(x[key]); if (k) m.set(k, [...(m.get(k) || []), x]); return m; }, new Map());
  const all = (profiles || []).filter(p => p.employeeCode), byCode = group(all, 'employeeCode'), byAccount = group(all, 'username'), byName = new Map((users || []).map(u => [low(u.username), u])), gone = (p) => p.status === 'INACTIVE';
  // Hồ sơ đang dùng tài khoản này; người đi làm lại có thể còn hồ sơ cũ đã nghỉ.
  const ownersOf = (username) => { const l = byAccount.get(low(username)) || [], working = l.filter(p => !gone(p)); return working.length ? working : l; };
  return ({ code, username }) => {
    const errors = [], notes = [], same = code ? byCode.get(low(code)) || [] : [], profile = same[0] || null;
    if (same.length > 1) errors.push('Mã này có ở nhiều hồ sơ, vui lòng kiểm tra Hồ Sơ Nhân Sự');
    // Hồ sơ chưa gắn tài khoản, hoặc chưa có hồ sơ: nhiều tài khoản đặt tên đăng nhập trùng mã nhân viên nên khớp được theo tên đăng nhập.
    const user = profile?.username ? byName.get(low(profile.username)) : byName.get(low(code || username)), owners = user ? ownersOf(user.username) : [];
    if (!user) errors.push(!code ? 'Không có tên đăng nhập này' : profile ? (profile.username ? `Tài khoản "${profile.username}" trên hồ sơ không còn tồn tại` : 'Có hồ sơ nhưng chưa gắn tài khoản') : 'Không có mã nhân viên này');
    else {
      if (code && username && low(username) !== low(user.username)) errors.push(`Mã nhân viên này thuộc tài khoản "${user.username}", không phải "${username}"`);
      const other = code ? owners.filter(p => low(p.employeeCode) !== low(code)) : owners.slice(1);
      if (other.length) errors.push(`Tài khoản "${user.username}" đang gắn với mã ${other.map(p => p.employeeCode).join(', ')}`);
      if (me && user.username === me.username) errors.push('Tài khoản của chính bạn: đổi ở Cá Nhân Hóa → Đổi Mật Khẩu');
      if (code && !profile?.username) notes.push('Khớp theo tên đăng nhập, chưa gắn hồ sơ');
      if (owners.length && gone(owners[0])) notes.push('Hồ sơ đã nghỉ việc');
      if (user.perms?.admin) notes.push('Quản trị viên');
      if (user.active === false) notes.push('Tài khoản đang bị khoá');
    }
    return { user, code: profile?.employeeCode || code || owners[0]?.employeeCode || '', name: profile && !profile.username ? resolveProfileDisplayName(profile, users, hrProcesses) || user?.name || '' : user?.name || '', dept: user?.dept || (hrProcesses || []).find(p => p.id === profile?.processId)?.employeeDept || '', errors, notes };
  };
}

async function parsePasswordResetImportBuffer(buffer, people) {
  const match = buildMatcher(people), items = [], seen = new Map();
  let cols = null, line = 0, over = false;
  await streamFirstSheetRows(buffer, (cells) => {
    line++;
    if (!cols) {
      cols = detectColumns(cells);
      if (cols.code === undefined && cols.username === undefined) throw new HttpError(400, 'Không tìm thấy cột "Mã Nhân Viên" (hoặc "Tên Đăng Nhập") trong file, vui lòng dùng đúng mẫu tải xuống');
      return true;
    }
    const get = (k) => (cols[k] === undefined ? '' : text(cellToText(cells[cols[k]]))), code = get('code'), username = get('username'), pass = get('pass');
    if (!code && !username) { if (pass) items.push({ row: line, code: '', username: '', name: '', dept: '', pass: '', auto: false, errors: ['Thiếu mã nhân viên'], notes: [], valid: false }); return true; }
    const m = match({ code, username }), weak = pass ? validatePasswordStrength(pass) : null; if (weak) m.errors.push(weak);
    if (m.user && !m.errors.length) { const first = seen.get(m.user.username); if (first) m.errors.push(`Trùng với dòng ${first}, bỏ qua`); else seen.set(m.user.username, line); }
    items.push({ row: line, code: m.code, username: m.user?.username || username, name: m.name, dept: m.dept, pass, auto: !pass, errors: m.errors, notes: m.notes, valid: !m.errors.length });
    if (items.length > MAX_ROWS_PER_IMPORT) { over = true; return false; }
    return true;
  }, { raw: true });
  if (over) throw new HttpError(400, `File vượt quá ${MAX_ROWS_PER_IMPORT} dòng, vui lòng chia nhỏ file`);
  if (!items.length) throw new HttpError(400, 'File không có dòng nào để đặt lại mật khẩu');
  return items;
}

// Mật khẩu tạm dễ đọc qua điện thoại: bỏ các ký tự dễ nhầm (0 O 1 l I). Ví dụ K7m-Tuva-29.
function generateTempPassword() {
  const pick = (s) => s[crypto.randomInt(s.length)], U = 'ABCDEFGHJKMNPQRSTUVWXYZ', L = 'abcdefghjkmnpqrstuvwxyz', N = '23456789', C = 'bcdghkmnprstv', V = 'aeiou';
  return `${pick(U)}${pick(N)}${pick(L)}-${pick(C).toUpperCase()}${pick(V)}${pick(C)}${pick(V)}-${pick(N)}${pick(N)}`;
}

// Đặt lại cho một nhóm. items: [{ username, pass }]; pass trống thì tự tạo. save(fn): sửa danh sách người dùng trong khoá.
// → [{ username, ok, pass (chỉ khi tự tạo), error }]. Kiểm lại từ đầu, không tin kết quả xem trước giao diện gửi lên.
async function applyPasswordResets(items, me, save) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_PER_APPLY) throw new HttpError(400, `Mỗi lần đặt lại từ 1 đến ${MAX_PER_APPLY} người`);
  const todo = [], seen = new Set();
  for (const it of items) {
    const username = typeof it?.username === 'string' ? it.username : '', given = typeof it?.pass === 'string' ? it.pass.trim() : '', pass = given || generateTempPassword();
    if (!username || seen.has(username.toLowerCase())) throw new HttpError(400, 'Danh sách có dòng trống hoặc trùng tài khoản');
    seen.add(username.toLowerCase());
    if (username.toLowerCase() === me.username.toLowerCase()) throw new HttpError(400, 'Không đặt lại được mật khẩu của chính bạn ở đây');
    const weak = validatePasswordStrength(pass); if (weak) throw new HttpError(400, `${username}: ${weak}`);
    todo.push({ username, pass, auto: !given });
  }
  for (const t of todo) t.hash = await hashPassword(t.pass); // băm trước khi giữ khoá
  let out;
  await save((users) => {
    const byName = new Map((users || []).map(u => [u.username.toLowerCase(), u]));
    out = todo.map((t) => {
      const u = byName.get(t.username.toLowerCase()); if (!u) return { username: t.username, ok: false, error: 'Tài khoản không còn tồn tại' };
      // Như khi quản trị đặt mật khẩu ở form Sửa (prepareUsersForSave, routes/data.js): đăng xuất mọi phiên và bắt đổi mật khẩu.
      u.pass = t.hash; u.mustChangePassword = true; u.sessionVersion = (u.sessionVersion || 0) + 1; resetLoginAttempts(u);
      return { username: u.username, ok: true, ...(t.auto ? { pass: t.pass } : {}) };
    });
    return users;
  });
  return out;
}

module.exports = { buildPasswordResetTemplateWorkbook, parsePasswordResetImportBuffer, applyPasswordResets, generateTempPassword, MAX_ROWS_PER_IMPORT, MAX_PER_APPLY };
