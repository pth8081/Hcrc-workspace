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

// moves: [{ from, to }] → các bước chạy lần lượt. Mã nguồn đang là mã của một hồ sơ thật, hoặc không có dữ liệu, thì bỏ qua. Trùng ngày, trùng năm, trùng tháng thì giữ bản của mã đích.
// Mã đích cũng là mã nguồn (hai người đổi mã cho nhau, đổi nối tiếp): mọi mã qua mã trung gian trước để dữ liệu không nhập làm một.
const isReal = async () => { const { getAppDataValue } = require('./appData'); return new Set(((await getAppDataValue('employeeProfiles')) || []).map(p => p?.employeeCode)); };
async function planMoves(moves) {
  const { getAllForCollection } = require('./recordStore'), { queryAttendance } = require('./attendanceStore'), { queryRoster } = require('./rosterStore');
  const { queryOvertime } = require('./overtimeStore'), { listDrafts } = require('./explainDraftStore'), { queryReviews, queryEvents } = require('./kpiReviewStore');
  const real = await isReal(), todo = new Map(moves.filter(m => m.from && m.to && m.from !== m.to && !real.has(m.from)).map(m => [m.from, m.to]));
  if (!todo.size) return { steps: [], moved: [] };
  const codes = [...todo.keys()], lists = await Promise.all([
    getAllForCollection('leaveRequests'), getAllForCollection('leaveBalances'), getAllForCollection('shiftSwapRequests'), queryAttendance({ ...RANGE, employeeCodes: codes }), queryRoster({ ...RANGE, employeeCodes: codes }),
    queryOvertime({ employeeCodes: codes, allowMissing: true }), listDrafts(RANGE), queryReviews({ employeeCodes: codes, allowMissing: true }), queryEvents({ ...RANGE, employeeCodes: codes, allowMissing: true })
  ]);
  const used = new Set(lists.flat().flatMap(r => [r.employeeCode, r.requesterEmployeeCode, r.targetEmployeeCode])), busy = codes.filter(c => used.has(c)), moved = busy.map(from => ({ from, to: todo.get(from) }));
  if (!moved.some(m => busy.includes(m.to))) return { steps: moved, moved };
  const tag = Date.now().toString(36), mid = new Map(busy.map((c, i) => [c, `~${tag}-${i}`]));
  return { steps: [...busy.map(from => ({ from, to: mid.get(from) })), ...moved.map(m => ({ from: mid.get(m.from), to: m.to }))], moved };
}
// Chạy từng bước theo đúng thứ tự; lỗi thì err.left là các bước còn lại, tính cả bước đang dở (chạy lại bước đó không hại gì).
async function runSteps(steps) {
  for (let i = 0; i < steps.length; i++) { try { await moveOne(steps[i].from, steps[i].to); } catch (err) { err.left = steps.slice(i); throw err; } }
}
async function moveCodes(moves) { const { steps, moved } = await planMoves(moves); await runSteps(steps); return moved; }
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
  await require('./overtimeStore').renameOvertimeEmployee(from, to); await require('./explainDraftStore').renameDraftEmployee(from, to); await require('./kpiReviewStore').renameReviewEmployee(from, to); await require('./kpiSummaryStore').renameEmployee(from, to); await require('./hoShifts').renameEmployee(from, to);
}
// Gọi SAU khi liên kết đã ghi xong. Lỗi ở đây không làm hỏng việc liên kết: ghi lại để retryMoves() (server.js, 10 phút một lần) làm tiếp.
// Việc còn dở: [{ id, steps }], mỗi nhóm giữ nguyên thứ tự các bước còn lại.
const PENDING_KEY = 'accountMovesPending';
async function adoptAccounts(moves, actor) {
  if (!moves.length) return [];
  const { insertSystemLog } = require('./systemLogStore'), { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
  const log = (targetObject, description, status) => insertSystemLog({ username: actor?.username || 'system', fullName: actor?.name || 'Hệ thống', ipAddress: '', module: 'HR', actionType: 'ADOPT_ACCOUNT_DATA', targetObject, description: description.slice(0, 900), status }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (chuyển mã tạm):', e.message));
  let steps = moves;
  try {
    // Tài khoản vừa liên kết sang mã khác: việc cũ còn chờ của đúng mã tạm này không còn đúng nữa.
    const from = new Set(moves.map(m => m.from)), stale = (g) => { const l = g.moves || g.steps; return l.length === 1 && from.has(l[0].from); };
    if (((await getAppDataValue(PENDING_KEY)) || []).some(stale)) await withLockedAppDataValue(PENDING_KEY, (cur) => (cur || []).filter(g => !stale(g)));
    const plan = await planMoves(moves); steps = plan.steps; await runSteps(steps);
    for (const m of plan.moved) log(m.to, `Chuyển công, phép, làm thêm, KPI đã nhập khi chưa có hồ sơ từ mã tạm "${m.from}" sang mã "${m.to}"`, 'SUCCESS');
    return plan.moved;
  } catch (err) {
    console.error('⛔ Chuyển dữ liệu sang mã nhân viên thật bị lỗi, sẽ tự thử lại:', err.stack || err.message);
    log(moves.map(m => m.to).join(', ').slice(0, 200), `Chưa chuyển xong dữ liệu công, phép, KPI từ mã tạm sang mã thật: ${err.message}. Hệ thống tự thử lại 10 phút một lần`, 'FAILURE');
    const group = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ...(err.left ? { steps: err.left } : { moves, steps: [] }) }; // chưa kịp lập kế hoạch thì giữ cả nhóm để lập lại
    try { await setAppDataValueIfMissing(PENDING_KEY, []); await withLockedAppDataValue(PENDING_KEY, (cur) => [...(cur || []), group]); } catch (e) { console.error('⛔ Không ghi được việc chuyển mã còn dở:', JSON.stringify(group), e.message); }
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
      for (const g of (await getAppDataValue(PENDING_KEY)) || []) {
        const keep = (next) => withLockedAppDataValue(PENDING_KEY, (cur) => (cur || []).flatMap(x => (x.id !== g.id ? [x] : next ? [next] : [])));
        try {
          const real = await isReal(), steps = (g.moves ? (await planMoves(g.moves)).steps : g.steps).filter(m => !real.has(m.from));
          if (g.moves) await keep({ id: g.id, steps }); // chốt mã trung gian trước khi chạy
          await runSteps(steps); await keep(null); done++;
        } catch (err) { if (err.left) await keep({ id: g.id, steps: err.left }); console.error('⛔ Chuyển dữ liệu mã tạm chưa được, sẽ thử lại —', err.message); }
      }
      return done;
    });
  } catch (err) { console.error('⛔ Chuyển dữ liệu mã tạm:', err.message); return 0; } finally { retrying = false; }
}
// Xoá tài khoản: cất dữ liệu của mã tạm sang tên khác, để người mới trùng tên đăng nhập không thấy dữ liệu người cũ.
const archiveMove = (username, stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`) => ({ from: taggedCode(username), to: `${taggedCode(username).slice(0, 34)}#${stamp}` });

module.exports = { PENDING_KEY, accountCode, taggedCode, withAccounts, hasClockCode, pairsFor, archiveMove, moveCodes, adoptAccounts, retryMoves };
