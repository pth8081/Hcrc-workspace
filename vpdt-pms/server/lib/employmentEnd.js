// lib/employmentEnd.js — v33.23: kết thúc làm việc cho mọi đường nghỉ: Offboarding, Chấm Dứt Hợp Đồng, Hết Hạn, Chấm Dứt Thử Việc, quyết định sau thử việc.
// Ngày làm cuối còn ở tương lai: hồ sơ, hợp đồng giữ nguyên tới hết ngày đó. Tài khoản khoá sau khi hết ngày làm cuối. jobs/employmentEnd.js làm phần tới hạn.
// Phần đang chờ ghi ngay trên bản ghi (hợp đồng hoặc quy trình): endPlan = { state: 'WAIT_END' | 'WAIT_LOCK' | 'DONE' | 'CANCELLED', lastDay, employeeCode, reason, by, byName, at }.
const { getAllForCollection, withLockedRecordForCollection } = require('./recordStore');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
const { queryOvertime, updateOvertime } = require('./overtimeStore');
const { queryRoster } = require('./rosterStore');
const { insertSystemLog } = require('./systemLogStore');
const leaveEffects = require('./leaveEffects');
const attendance = require('./attendance');
const employeeProfile = require('./employeeProfile');
const laborContract = require('./laborContract');

const STATE_KEY = 'employmentEndState'; // { since: ngày bắt đầu tự khoá theo ngày làm cuối, oldTold: đã báo các quy trình cũ }
const today = () => attendance.localDateStr(new Date());
const vn = (d) => String(d || '').split('-').reverse().join('/');
const newPlan = (state, lastDay, o) => ({ state, lastDay, employeeCode: o.employeeCode, reason: o.reason || '', by: o.by || 'system', byName: o.byName || o.by || 'Hệ thống', at: attendance.nowVN() });
const log = (actionType, target, description, by) => Promise.resolve(insertSystemLog({ username: by || 'system', fullName: by || 'Hệ thống', ipAddress: '', module: 'HR', actionType, targetObject: String(target), description: description.slice(0, 900), status: 'SUCCESS' })).catch(e => console.error('Lỗi ghi nhật ký hệ thống (nghỉ việc):', e.message));

// Khoá tài khoản và đăng xuất mọi máy. Trả true khi vừa khoá.
async function lockAccount(username, note) {
  if (!username) return false;
  let locked = false;
  await withLockedAppDataValue('users', (list) => {
    locked = false;
    const next = (list || []).map(u => { if (u.username !== username || u.active === false) return u; locked = true; return { ...u, active: false, sessionVersion: (u.sessionVersion || 0) + 1 }; });
    return locked ? next : list;
  });
  if (locked) await log('LOCK_ACCOUNT_LEFT', username, `Khoá tài khoản [${username}]: ${note}`);
  return locked;
}
async function openAccount(username, note, by) {
  let opened = false;
  await withLockedAppDataValue('users', (list) => { opened = false; const next = (list || []).map(u => { if (u.username !== username || u.active !== false) return u; opened = true; return { ...u, active: true }; }); return opened ? next : list; });
  if (opened) await log('UNLOCK_ACCOUNT', username, `Mở lại tài khoản [${username}]: ${note}`, by);
  return opened;
}

// Huỷ đơn nghỉ đang chờ, đơn làm thêm và lịch ca sau ngày làm cuối.
async function cancelWork(employeeCode, lastDay, label = 'nghỉ việc') {
  try {
    for (const r of await getAllForCollection('leaveRequests')) {
      if (r.employeeCode !== employeeCode || r.status !== 'PENDING') continue;
      // Đọc lại trong khoá: đơn có thể vừa được duyệt.
      await leaveEffects.withLeaveLock(r.id, async () => {
        const item = await withLockedRecordForCollection('leaveRequests', r.id, (cur) => (cur.status === 'PENDING' ? leaveEffects.closePending(attendance.cancelPendingLeaveRequestsAfterOffboarding([cur], employeeCode)[0]) : cur));
        try { await leaveEffects.finish(item); } catch (err) { console.error(`leaveRequests/${r.id}/${label}: chưa cập nhật xong ngày công/phép, sẽ tự làm lại —`, err.message); }
      });
    }
    for (const r of await queryOvertime({ employeeCodes: [employeeCode], statuses: ['PENDING', 'APPROVED'], allowMissing: true })) {
      if (r.workDate > lastDay) await updateOvertime(r.id, (cur) => (['PENDING', 'APPROVED'].includes(cur.status) ? { ...cur, status: 'CANCELLED', cancelledAt: attendance.nowVN(), cancelNote: 'Tự huỷ do nhân viên nghỉ việc' } : cur));
    }
    const roster = await queryRoster({ employeeCodes: [employeeCode] }), next = new Map(attendance.cancelFutureRosterAfterOffboarding(roster, employeeCode, lastDay).map(r => [r.id, r]));
    for (const r of roster) if (next.get(r.id) && next.get(r.id).status !== r.status) await withLockedRecordForCollection('shiftRoster', r.id, () => next.get(r.id));
  } catch (err) { console.error(`${label}: lỗi huỷ đơn nghỉ, làm thêm, lịch ca của ${employeeCode}:`, err.message); }
}

const setPlan = (collection, id, plan) => withLockedRecordForCollection(collection, id, (cur) => ({ ...cur, endPlan: plan }));

// Hồ sơ đã chuyển "Đã nghỉ" (ngày làm cuối là hôm nay hoặc đã qua): huỷ việc còn lại, khoá tài khoản ngay hoặc hẹn hết ngày.
async function afterEnded(collection, id, { employeeCode, username, lastDay, ...who }) {
  await cancelWork(employeeCode, lastDay);
  if (lastDay < today()) { await lockAccount(username, `nghỉ việc ngày ${vn(lastDay)}`); return setPlan(collection, id, newPlan('DONE', lastDay, { employeeCode, ...who })); }
  return setPlan(collection, id, newPlan('WAIT_LOCK', lastDay, { employeeCode, ...who }));
}

async function setProfileLeft(employeeCode, detail, by, byName) {
  let result = null;
  await withLockedAppDataValue('employeeProfiles', (list) => { result = employeeProfile.terminateProfileOnContractEnd(list, employeeCode, detail, by, byName); return list; });
  return result;
}

// Offboarding vừa Hoàn Tất. Ngày làm cuối chưa tới thì hẹn; đã tới thì làm luôn.
async function onOffboardingCompleted(item, label) {
  const lastDay = item.lastWorkingDate || today(), profiles = (await getAppDataValue('employeeProfiles')) || [], profile = employeeProfile.findProfileByUsername(profiles, item.employeeUsername);
  const who = { employeeCode: profile?.employeeCode || '', reason: 'Offboarding hoàn tất' };
  try {
    if (lastDay > today()) return await setPlan('hrProcesses', item.id, newPlan('WAIT_END', lastDay, who));
    return await finishOffboarding(item, profile, lastDay);
  } catch (err) { console.error(`${label}: lỗi xử lý khi Offboarding hoàn tất:`, err.message); return item; }
}
async function finishOffboarding(item, profile, lastDay) {
  await withLockedAppDataValue('employeeProfiles', (list) => employeeProfile.applyProcessCompletion(Array.isArray(list) ? list : [], item));
  if (profile) {
    const contract = laborContract.findActiveContractByEmployeeCode(await getAllForCollection('laborContracts'), profile.employeeCode);
    if (contract) await withLockedRecordForCollection('laborContracts', contract.id, (cur) => laborContract.applyOffboardingTermination(cur, item));
    return afterEnded('hrProcesses', item.id, { employeeCode: profile.employeeCode, username: item.employeeUsername, lastDay, reason: 'Offboarding hoàn tất' });
  }
  // Tài khoản không gắn hồ sơ: chỉ còn việc khoá.
  if (lastDay < today()) { await lockAccount(item.employeeUsername, `Offboarding hoàn tất, nghỉ ngày ${vn(lastDay)}`); }
  return setPlan('hrProcesses', item.id, newPlan(lastDay < today() ? 'DONE' : 'WAIT_LOCK', lastDay, { employeeCode: '', reason: 'Offboarding hoàn tất' }));
}

// Quyết định "Chấm dứt sau thử việc" ở quy trình Onboarding: hồ sơ thành "Đã nghỉ" ngay hôm nay.
async function onProbationFailed(item, actor, label) {
  try {
    let profile = null;
    await withLockedAppDataValue('employeeProfiles', (list) => { profile = employeeProfile.endAfterProbation(list, item.employeeCode, actor?.username, actor?.name); return list; });
    if (!profile) return item;
    return await afterEnded('hrProcesses', item.id, { employeeCode: item.employeeCode, username: profile.username, lastDay: today(), reason: 'Chấm dứt sau thử việc', by: actor?.username, byName: actor?.name });
  } catch (err) { console.error(`${label}: lỗi chuyển hồ sơ khi chấm dứt sau thử việc:`, err.message); return item; }
}

// ===== Phần tới hạn (jobs/employmentEnd.js, 10 phút một lần). Chạy lại không làm hai lần. =====
async function settle(collection, item) {
  const plan = item.endPlan, profiles = (await getAppDataValue('employeeProfiles')) || [];
  const profile = collection === 'hrProcesses' && item.processType === 'OFFBOARDING' ? employeeProfile.findProfileByUsername(profiles, item.employeeUsername) : employeeProfile.findProfile(profiles, plan.employeeCode);
  const drop = (why) => withLockedRecordForCollection(collection, item.id, (cur) => ({ ...cur, endPlan: { ...cur.endPlan, state: 'CANCELLED', note: why } }));
  if (plan.state === 'WAIT_LOCK') {
    if (profile && profile.status !== 'INACTIVE') return drop('Hồ sơ đã làm việc lại');
    await lockAccount(profile?.username || item.employeeUsername, `hết ngày làm việc cuối ${vn(plan.lastDay)}`);
    return withLockedRecordForCollection(collection, item.id, (cur) => ({ ...cur, endPlan: { ...cur.endPlan, state: 'DONE' } }));
  }
  if (collection === 'hrProcesses') return item.status === 'COMPLETED' ? finishOffboarding(item, profile, plan.lastDay) : drop('Quy trình không còn hoàn tất');
  if (item.status !== 'ACTIVE') return drop('Hợp đồng không còn hiệu lực');
  await withLockedRecordForCollection('laborContracts', item.id, (cur) => (cur.status === 'ACTIVE' ? closeContract(cur, plan) : cur));
  await setProfileLeft(item.employeeCode, `Hết ngày làm việc cuối ${vn(plan.lastDay)}, hợp đồng [${item.code || item.id}] chấm dứt — tự chuyển hồ sơ sang "Đã nghỉ"`, plan.by, plan.byName);
  return afterEnded('laborContracts', item.id, { employeeCode: item.employeeCode, username: profile?.username, lastDay: plan.lastDay, reason: plan.reason, by: plan.by, byName: plan.byName });
}
function closeContract(cur, plan) {
  cur.status = 'TERMINATED'; cur.terminationDate = plan.lastDay; cur.terminationReason = plan.reason || null;
  cur.history = [...(cur.history || []), { action: 'TERMINATED', by: plan.by, byName: plan.byName, time: attendance.nowVN(), detail: `Chấm dứt theo lịch đã hẹn, ngày làm việc cuối ${vn(plan.lastDay)}` }];
  cur.updatedAt = attendance.nowVN(); cur.updatedBy = plan.by;
  return cur;
}
// Hẹn chấm dứt hợp đồng: hợp đồng vẫn hiệu lực tới hết ngày làm cuối.
const planContractEnd = (contract, lastDay, reason, by, byName) => ({ ...contract, endPlan: newPlan('WAIT_END', lastDay, { employeeCode: contract.employeeCode, reason, by, byName }), history: [...(contract.history || []), { action: 'END_PLANNED', by, byName, time: attendance.nowVN(), detail: `Hẹn chấm dứt, ngày làm việc cuối ${vn(lastDay)}${reason ? ` — Lý do: ${reason}` : ''}` }], updatedAt: attendance.nowVN(), updatedBy: by });
const isWaiting = (item) => ['WAIT_END', 'WAIT_LOCK'].includes(item?.endPlan?.state);

// Offboarding đang làm dở mà đã qua ngày làm cuối: khoá tài khoản, không đợi xong checklist. Quy trình có ngày làm cuối trước khi bật tính năng thì chỉ báo Nhân Sự một lần.
async function lockLate(item) {
  if (!await lockAccount(item.employeeUsername, `đã qua ngày làm việc cuối ${vn(item.lastWorkingDate)}, quy trình Offboarding #${item.id} chưa xong`)) return false;
  await withLockedRecordForCollection('hrProcesses', item.id, (cur) => ({ ...cur, accountLockedAt: attendance.nowVN(), history: [...(cur.history || []), { action: 'ACCOUNT_LOCKED', detail: `Tự khoá tài khoản ${item.employeeUsername}: đã qua ngày làm việc cuối ${vn(item.lastWorkingDate)}`, actionBy: 'system', actionByName: 'Hệ thống', actionAt: attendance.nowVN() }] }));
  return true;
}
// Rút đơn nghỉ, huỷ quy trình hoặc lùi ngày làm cuối sau khi hệ thống đã tự khoá: mở lại tài khoản.
async function reopenIfLocked(item, by) {
  if (!item?.accountLockedAt || item.processType !== 'OFFBOARDING') return item;
  if (item.status === 'IN_PROGRESS' && item.lastWorkingDate < today()) return item;
  await openAccount(item.employeeUsername, item.status === 'CANCELLED' ? 'quy trình Offboarding đã huỷ' : `ngày làm việc cuối đổi thành ${vn(item.lastWorkingDate)}`, by);
  return withLockedRecordForCollection('hrProcesses', item.id, (cur) => ({ ...cur, accountLockedAt: null }));
}

async function runDue() {
  const day = today(); let n = 0;
  await setAppDataValueIfMissing(STATE_KEY, { since: day });
  const state = (await getAppDataValue(STATE_KEY)) || {}, since = state.since || day, processes = await getAllForCollection('hrProcesses');
  for (const [collection, list] of [['hrProcesses', processes], ['laborContracts', await getAllForCollection('laborContracts')]]) {
    for (const item of list) if (isWaiting(item) && item.endPlan.lastDay < day) { try { await settle(collection, item); n++; } catch (err) { console.error(`⛔ Kết thúc làm việc ${collection}/${item.id}:`, err.message); } }
  }
  const users = (await getAppDataValue('users')) || [], open = new Set(users.filter(u => u.active !== false).map(u => u.username));
  const late = processes.filter(p => p.processType === 'OFFBOARDING' && p.status === 'IN_PROGRESS' && p.lastWorkingDate && p.lastWorkingDate < day && !p.accountLockedAt && open.has(p.employeeUsername));
  for (const p of late) if (p.lastWorkingDate >= since) { try { if (await lockLate(p)) n++; } catch (err) { console.error(`⛔ Khoá tài khoản Offboarding #${p.id}:`, err.message); } }
  if (!state.oldTold) {
    const old = late.filter(p => p.lastWorkingDate < since);
    await withLockedAppDataValue(STATE_KEY, (cur) => ({ ...cur, oldTold: true }));
    if (old.length) await require('./notifications').notifyUsers(users.filter(u => u.active !== false && (u.perms?.hrOffboardingProcessManage || u.perms?.hrOffboardingManage)).map(u => u.username), 'HR', `⚠️ ${old.length} quy trình Offboarding đã qua ngày làm việc cuối nhưng tài khoản còn mở`, `${old.slice(0, 5).map(p => `${p.employeeUsername} (${vn(p.lastWorkingDate)})`).join(', ')}${old.length > 5 ? ` và ${old.length - 5} người khác` : ''}. Vui lòng hoàn tất hoặc huỷ quy trình.`, '/hrLifecycle');
  }
  return n;
}

module.exports = { STATE_KEY, today, vn, lockAccount, openAccount, cancelWork, afterEnded, setProfileLeft, onOffboardingCompleted, onProbationFailed, planContractEnd, isWaiting, reopenIfLocked, runDue, setPlan };
