// lib/workIdentity.js — Mã nhân viên để dùng Công & Phép và KPI khi tài khoản chưa liên kết Hồ Sơ Nhân Sự (v33.84).
// withAccounts() trả danh sách hồ sơ thật kèm hồ sơ tạm trong bộ nhớ cho tài khoản chưa liên kết. Hồ sơ tạm KHÔNG bao giờ được ghi xuống CSDL,
// không dùng ở Hồ Sơ Nhân Sự, Hợp Đồng, Lương. Nhân Sự liên kết hồ sơ thì adoptAccounts() chuyển dữ liệu đã nhập sang mã thật.
const TAG = 'TK-';
const LOOKS_LIKE_CODE = /^[A-Z]{2,6}\d{2,}$/;
const lower = (s) => String(s || '').trim().toLowerCase();
const taggedCode = (username) => `${TAG}${username}`.slice(0, 50);
// Tên đăng nhập có dạng mã nhân viên (bl533) thì dùng luôn làm mã, nhờ vậy khớp được máy chấm công và file phép của Nhân Sự.
function accountCode(username) { const up = String(username || '').trim().toUpperCase(); return LOOKS_LIKE_CODE.test(up) ? up : taggedCode(username); }

const memo = new WeakMap(); // danh sách hồ sơ → { users, byModule }
// moduleKey: chỉ thêm tài khoản được vào module đó (tài khoản dùng chung thì tắt module là không hiện trong danh sách).
function withAccounts(profiles, users, moduleKey = 'hrAttendance') {
  const list = Array.isArray(profiles) ? profiles : [], everyone = Array.isArray(users) ? users : [];
  let kept = memo.get(list);
  if (!kept || kept.users !== users) { kept = { users, byModule: new Map() }; memo.set(list, kept); }
  if (kept.byModule.has(moduleKey)) return kept.byModule.get(moduleKey);
  const { hasModuleAccessServer } = require('./recordViewScope'); // require trễ: tránh vòng lặp
  const linked = new Set(), at = new Map();
  list.forEach((p, i) => { if (!p) return; if (p.username) linked.add(p.username); if (p.employeeCode && !at.has(lower(p.employeeCode))) at.set(lower(p.employeeCode), i); });
  const out = [...list], taken = new Set(at.keys());
  for (const u of everyone) {
    if (!u?.username || u.active === false || linked.has(u.username) || !hasModuleAccessServer(u, moduleKey)) continue;
    let code = accountCode(u.username);
    const i = at.get(lower(code)), own = i === undefined ? null : out[i];
    // Đã có hồ sơ mang đúng mã này mà chưa ai liên kết: coi là hồ sơ của tài khoản này.
    if (own && !own.username && own.status !== 'INACTIVE' && own.onboardingQueueStatus !== 'CANCELLED') { out[i] = { ...own, username: u.username, notLinked: true }; continue; }
    if (taken.has(lower(code))) code = taggedCode(u.username);
    if (taken.has(lower(code))) continue;
    taken.add(lower(code));
    out.push({ employeeCode: code, username: u.username, fullName: u.name || u.username, status: 'ACTIVE', processId: null, dept: u.dept || null, jobTitle: u.jobTitle || null, notLinked: true, standIn: true });
  }
  kept.byModule.set(moduleKey, out);
  return out;
}
// Không có mã trên máy chấm công thì ngày nào cũng thành vắng: không gửi nhắc hằng ngày cho nhóm này.
const hasClockCode = (p) => !p?.standIn || !String(p.employeeCode).startsWith(TAG);

// ----- Liên kết hồ sơ xong: chuyển dữ liệu sang mã thật -----
const RANGE = { from: '2020-01-01', to: '2100-12-31' };
const pairsFor = (username, code) => [...new Set([accountCode(username), taggedCode(username)])].filter(from => code && from !== code).map(from => ({ from, to: code }));

// moves: [{ from, to }]. Mã nguồn đang là mã của một hồ sơ thật thì bỏ qua. Trùng ngày hoặc trùng năm thì giữ bản của mã thật.
async function moveCodes(moves) {
  const { getAppDataValue } = require('./appData'), { getAllForCollection, renameFieldValueInCollection, withLockedRecordForCollection } = require('./recordStore');
  const { queryAttendance } = require('./attendanceStore'), { queryRoster } = require('./rosterStore'), { queryOvertime, renameOvertimeEmployee } = require('./overtimeStore');
  const { listDrafts, renameDraftEmployee } = require('./explainDraftStore'), { queryReviews, queryEvents, renameReviewEmployee } = require('./kpiReviewStore');
  const real = new Set(((await getAppDataValue('employeeProfiles')) || []).map(p => p?.employeeCode)), todo = new Map(moves.filter(m => m.from && m.to && m.from !== m.to && !real.has(m.from)).map(m => [m.from, m.to]));
  if (!todo.size) return [];
  const codes = [...todo.keys()], done = new Set(), pick = (rows, ...fields) => rows.filter(r => fields.some(f => todo.has(r[f])));
  const [leaves, balances, swaps, attendance, roster, overtime, drafts, reviews, events] = await Promise.all([
    getAllForCollection('leaveRequests'), getAllForCollection('leaveBalances'), getAllForCollection('shiftSwapRequests'), queryAttendance({ ...RANGE, employeeCodes: codes }), queryRoster({ ...RANGE, employeeCodes: codes }),
    queryOvertime({ employeeCodes: codes, allowMissing: true }), listDrafts(RANGE), queryReviews({ employeeCodes: codes, allowMissing: true }), queryEvents({ ...RANGE, employeeCodes: codes, allowMissing: true })
  ]);
  const swap = (fields, skip = () => false) => (item) => { if (!fields.some(f => todo.has(item[f])) || skip(item)) return item; const next = { ...item }; for (const f of fields) if (todo.has(next[f])) { done.add(next[f]); next[f] = todo.get(next[f]); } return next; };
  if (pick(leaves, 'employeeCode').length) await renameFieldValueInCollection('leaveRequests', swap(['employeeCode']));
  if (pick(swaps, 'requesterEmployeeCode', 'targetEmployeeCode').length) await renameFieldValueInCollection('shiftSwapRequests', swap(['requesterEmployeeCode', 'targetEmployeeCode']));
  const years = new Set(balances.map(b => `${b.employeeCode}|${b.year}`));
  if (pick(balances, 'employeeCode').length) await renameFieldValueInCollection('leaveBalances', swap(['employeeCode'], b => years.has(`${todo.get(b.employeeCode)}|${b.year}`)));
  for (const code of new Set(roster.map(r => r.employeeCode))) await renameFieldValueInCollection('shiftRoster', swap(['employeeCode']), { where: { col: 'EmployeeCode', value: code } });
  if (attendance.length) {
    const have = new Map((await queryAttendance({ ...RANGE, employeeCodes: [...new Set(attendance.map(r => todo.get(r.employeeCode)))] })).map(r => [`${r.employeeCode}|${r.workDate}`, r])), clash = (r) => have.get(`${todo.get(r.employeeCode)}|${r.workDate}`);
    for (const code of new Set(attendance.map(r => r.employeeCode))) await renameFieldValueInCollection('attendanceRecords', swap(['employeeCode'], clash), { where: { col: 'EmployeeCode', value: code } });
    // Mã thật đã có giờ chấm ngày đó: chỉ mang phần giải trình sang.
    for (const r of attendance) { const own = clash(r); if (own && r.explain && !own.explain) { done.add(r.employeeCode); await withLockedRecordForCollection('attendanceRecords', own.id, cur => (cur.explain ? cur : { ...cur, explain: r.explain })); } }
  }
  for (const [rows, rename] of [[overtime, renameOvertimeEmployee], [drafts, renameDraftEmployee], [[...reviews, ...events], renameReviewEmployee]]) for (const code of new Set(pick(rows, 'employeeCode').map(r => r.employeeCode))) { await rename(code, todo.get(code)); done.add(code); }
  return [...done].map(from => ({ from, to: todo.get(from) }));
}
// Gọi SAU khi liên kết đã ghi xong. Lỗi ở đây không làm hỏng việc liên kết: ghi nhật ký để Nhân Sự biết.
async function adoptAccounts(moves, actor) {
  const { insertSystemLog } = require('./systemLogStore');
  const log = (actionType, targetObject, description, status) => insertSystemLog({ username: actor?.username || 'system', fullName: actor?.name || 'Hệ thống', ipAddress: '', module: 'HR', actionType, targetObject, description: description.slice(0, 900), status }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (chuyển mã tạm):', e.message));
  if (!moves.length) return [];
  try {
    const moved = await moveCodes(moves);
    for (const m of moved) log('ADOPT_ACCOUNT_DATA', m.to, `Chuyển công, phép, làm thêm, KPI đã nhập khi chưa có hồ sơ từ mã tạm "${m.from}" sang mã "${m.to}"`, 'SUCCESS');
    return moved;
  } catch (err) {
    console.error('⛔ Chuyển dữ liệu sang mã nhân viên thật bị lỗi:', err.stack || err.message);
    log('ADOPT_ACCOUNT_DATA', moves.map(m => m.to).join(', ').slice(0, 200), `Chưa chuyển xong dữ liệu công, phép, KPI từ mã tạm sang mã thật: ${err.message}. Bấm liên kết lại hoặc báo Quản Trị`, 'FAILURE');
    return [];
  }
}

module.exports = { accountCode, taggedCode, withAccounts, hasClockCode, pairsFor, moveCodes, adoptAccounts };
