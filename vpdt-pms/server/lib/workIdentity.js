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
// Tài khoản quản trị gốc "admin" không phải nhân viên nên bỏ qua. moduleKey: chỉ thêm tài khoản được vào module đó (tài khoản dùng chung thì tắt module là không hiện trong danh sách).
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
    if (!u?.username || u.username === 'admin' || u.active === false || linked.has(u.username) || !hasModuleAccessServer(u, moduleKey)) continue;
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

// moves: [{ from, to }]. Mã nguồn đang là mã của một hồ sơ thật thì bỏ qua. Trùng ngày, trùng năm, trùng tháng thì giữ bản của mã đích.
async function moveCodes(moves) {
  const { getAppDataValue } = require('./appData'), { getAllForCollection } = require('./recordStore'), { queryAttendance } = require('./attendanceStore'), { queryRoster } = require('./rosterStore');
  const { queryOvertime } = require('./overtimeStore'), { listDrafts } = require('./explainDraftStore'), { queryReviews, queryEvents } = require('./kpiReviewStore');
  const real = new Set(((await getAppDataValue('employeeProfiles')) || []).map(p => p?.employeeCode)), todo = new Map(moves.filter(m => m.from && m.to && m.from !== m.to && !real.has(m.from)).map(m => [m.from, m.to]));
  if (!todo.size) return [];
  const codes = [...todo.keys()], lists = await Promise.all([
    getAllForCollection('leaveRequests'), getAllForCollection('leaveBalances'), getAllForCollection('shiftSwapRequests'), queryAttendance({ ...RANGE, employeeCodes: codes }), queryRoster({ ...RANGE, employeeCodes: codes }),
    queryOvertime({ employeeCodes: codes, allowMissing: true }), listDrafts(RANGE), queryReviews({ employeeCodes: codes, allowMissing: true }), queryEvents({ ...RANGE, employeeCodes: codes, allowMissing: true })
  ]);
  const used = new Set(lists.flat().flatMap(r => [r.employeeCode, r.requesterEmployeeCode, r.targetEmployeeCode])), busy = codes.filter(c => used.has(c)), cross = new Set(busy.filter(c => used.has(todo.get(c)) && todo.has(todo.get(c))));
  // Hai người đổi mã cho nhau: đi qua mã trung gian để dữ liệu không nhập làm một.
  for (const c of cross) await moveOne(c, `${c}~`.slice(0, 50));
  for (const c of busy) await moveOne(cross.has(c) ? `${c}~`.slice(0, 50) : c, todo.get(c));
  return busy.map(from => ({ from, to: todo.get(from) }));
}
// Từng mã một, đọc lại phần trùng mỗi lần: hai mã nguồn cùng về một mã đích không tạo hai dòng trùng nhau. Chạy lại được khi lỗi giữa chừng.
async function moveOne(from, to) {
  const { getAllForCollection, renameFieldValueInCollection, withLockedRecordForCollection } = require('./recordStore'), { queryAttendance } = require('./attendanceStore');
  const swap = (fields, skip = () => false) => (item) => { if (!fields.some(f => item[f] === from) || skip(item)) return item; const next = { ...item }; for (const f of fields) if (next[f] === from) next[f] = to; return next; }, where = { where: { col: 'EmployeeCode', value: from } };
  await renameFieldValueInCollection('leaveRequests', swap(['employeeCode']));
  await renameFieldValueInCollection('shiftSwapRequests', swap(['requesterEmployeeCode', 'targetEmployeeCode']));
  const years = new Set((await getAllForCollection('leaveBalances')).filter(b => b.employeeCode === to).map(b => b.year));
  await renameFieldValueInCollection('leaveBalances', swap(['employeeCode'], b => years.has(b.year)));
  await renameFieldValueInCollection('shiftRoster', swap(['employeeCode']), where);
  const rows = await queryAttendance({ ...RANGE, employeeCodes: [from, to] }), have = new Map(rows.filter(r => r.employeeCode === to).map(r => [r.workDate, r])), mine = rows.filter(r => r.employeeCode === from);
  if (mine.length) await renameFieldValueInCollection('attendanceRecords', swap(['employeeCode'], r => have.has(r.workDate)), where);
  // Mã đích đã có giờ chấm ngày đó: chỉ mang phần giải trình sang.
  for (const r of mine) { const own = have.get(r.workDate); if (own && r.explain && !own.explain) await withLockedRecordForCollection('attendanceRecords', own.id, cur => (cur.explain ? cur : { ...cur, explain: r.explain })); }
  await require('./overtimeStore').renameOvertimeEmployee(from, to); await require('./explainDraftStore').renameDraftEmployee(from, to); await require('./kpiReviewStore').renameReviewEmployee(from, to);
}
// Gọi SAU khi liên kết đã ghi xong. Lỗi ở đây không làm hỏng việc liên kết: ghi lại để retryMoves() (server.js, 10 phút một lần) làm tiếp.
const PENDING_KEY = 'accountMovesPending', sameMove = (a, b) => a.from === b.from && a.to === b.to;
async function adoptAccounts(moves, actor) {
  if (!moves.length) return [];
  const { insertSystemLog } = require('./systemLogStore'), { setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
  const log = (targetObject, description, status) => insertSystemLog({ username: actor?.username || 'system', fullName: actor?.name || 'Hệ thống', ipAddress: '', module: 'HR', actionType: 'ADOPT_ACCOUNT_DATA', targetObject, description: description.slice(0, 900), status }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (chuyển mã tạm):', e.message));
  try {
    const moved = await moveCodes(moves);
    for (const m of moved) log(m.to, `Chuyển công, phép, làm thêm, KPI đã nhập khi chưa có hồ sơ từ mã tạm "${m.from}" sang mã "${m.to}"`, 'SUCCESS');
    return moved;
  } catch (err) {
    console.error('⛔ Chuyển dữ liệu sang mã nhân viên thật bị lỗi, sẽ tự thử lại:', err.stack || err.message);
    if (actor) log(moves.map(m => m.to).join(', ').slice(0, 200), `Chưa chuyển xong dữ liệu công, phép, KPI từ mã tạm sang mã thật: ${err.message}. Hệ thống tự thử lại 10 phút một lần`, 'FAILURE');
    try { await setAppDataValueIfMissing(PENDING_KEY, []); await withLockedAppDataValue(PENDING_KEY, (cur) => [...(cur || []), ...moves.filter(m => !(cur || []).some(x => sameMove(x, m)))]); } catch (e) { console.error('⛔ Không ghi được việc chuyển mã còn dở:', e.message); }
    return [];
  }
}
let retrying = false;
async function retryMoves() {
  if (retrying) return 0;
  retrying = true;
  try {
    const { getAppDataValue, withLockedAppDataValue } = require('./appData'), { withAppLock } = require('./recordStore'), left = (await getAppDataValue(PENDING_KEY)) || [];
    if (!left.length) return 0;
    return await withAppLock('account_moves_retry', async () => {
      let done = 0;
      for (const m of (await getAppDataValue(PENDING_KEY)) || []) {
        try { await moveCodes([m]); await withLockedAppDataValue(PENDING_KEY, (cur) => (cur || []).filter(x => !sameMove(x, m))); done++; } catch (err) { console.error(`⛔ Chuyển dữ liệu mã "${m.from}" sang "${m.to}" chưa được, sẽ thử lại —`, err.message); }
      }
      return done;
    });
  } catch (err) { console.error('⛔ Chuyển dữ liệu mã tạm:', err.message); return 0; } finally { retrying = false; }
}
// Xoá tài khoản: cất dữ liệu của mã tạm sang tên khác, để người mới trùng tên đăng nhập không thấy dữ liệu người cũ.
const archiveMove = (username, day) => ({ from: taggedCode(username), to: `${taggedCode(username).slice(0, 38)}#${day}` });

module.exports = { PENDING_KEY, accountCode, taggedCode, withAccounts, hasClockCode, pairsFor, archiveMove, moveCodes, adoptAccounts, retryMoves };
