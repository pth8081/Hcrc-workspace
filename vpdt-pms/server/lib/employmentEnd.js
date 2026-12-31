// lib/employmentEnd.js — v33.23: kết thúc làm việc cho mọi đường nghỉ: Offboarding, Chấm Dứt Hợp Đồng, Hết Hạn, Chấm Dứt Thử Việc, quyết định sau thử việc.
// Ngày làm cuối còn ở tương lai: hồ sơ, hợp đồng giữ nguyên tới hết ngày đó. Tài khoản khoá sau khi hết ngày làm cuối. jobs/employmentEnd.js làm phần tới hạn và phần còn dở.
// Trạng thái ghi ngay trên bản ghi (hợp đồng hoặc quy trình), cùng lần ghi với việc sinh ra nó:
// endPlan = { state, lastDay, employeeCode, reason, by, byName, at, note } ; WAIT_END chờ hết ngày làm cuối → ENDING đang làm các bước (lỗi hoặc tắt máy giữa chừng thì job làm lại) → WAIT_LOCK chờ hết ngày để khoá tài khoản → DONE ; CANCELLED.
const { getAllForCollection, withLockedRecordForCollection } = require('./recordStore');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
const { queryOvertime, updateOvertime } = require('./overtimeStore');
const { queryRoster } = require('./rosterStore');
const { insertSystemLog } = require('./systemLogStore');
const leaveEffects = require('./leaveEffects');
const attendance = require('./attendance');
const employeeProfile = require('./employeeProfile');
const laborContract = require('./laborContract');
const { leaverCode } = require('./hrMovement');
const { HttpError } = require('./httpErrors');

const STATE_KEY = 'employmentEndState'; // { since: ngày bắt đầu tự khoá theo ngày làm cuối, oldTold: đã báo các quy trình cũ }
const today = () => attendance.localDateStr(new Date());
const vn = (d) => String(d || '').split('-').reverse().join('/');
const who = (user) => ({ by: user?.username, byName: user?.name });
const newPlan = (state, lastDay, o) => ({ state, lastDay, employeeCode: o.employeeCode || '', reason: o.reason || '', by: o.by || 'system', byName: o.byName || o.by || 'Hệ thống', at: attendance.nowVN() });
const log = (actionType, target, description, by) => Promise.resolve(insertSystemLog({ username: by || 'system', fullName: by || 'Hệ thống', ipAddress: '', module: 'HR', actionType, targetObject: String(target), description: description.slice(0, 900), status: 'SUCCESS' })).catch(e => console.error('Lỗi ghi nhật ký hệ thống (nghỉ việc):', e.message));
const profilesNow = async () => (await getAppDataValue('employeeProfiles')) || [];

// Khoá tài khoản và đăng xuất mọi máy. Trả true khi vừa khoá.
async function setAccount(username, active) {
  let changed = false;
  if (username) await withLockedAppDataValue('users', (list) => {
    changed = false;
    const next = (list || []).map(u => { if (u.username !== username || (u.active !== false) === active) return u; changed = true; return active ? { ...u, active: true } : { ...u, active: false, sessionVersion: (u.sessionVersion || 0) + 1 }; });
    return changed ? next : list;
  });
  return changed;
}
async function lockAccount(username, note) {
  const locked = await setAccount(username, false);
  if (locked) await log('LOCK_ACCOUNT_LEFT', username, `Khoá tài khoản [${username}]: ${note}`);
  return locked;
}

// Người nghỉ của một quy trình Offboarding. Tài khoản có thể đã đổi hoặc cấp cho người khác nên tra theo mã nhân viên đã ghi lại, chưa ghi thì mới theo tài khoản.
const leaverOf = (item, profiles) => (leaverCode(item) ? employeeProfile.findProfile(profiles, leaverCode(item)) : employeeProfile.findProfileByUsername(profiles, item.employeeUsername)) || null;
const usernameOf = (profile, item) => (profile ? profile.username : item.employeeUsername) || '';
const stampOf = (v) => { const d = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v || ''), t = /(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?/.exec(v || ''); return d ? new Date(+d[3], d[2] - 1, +d[1], ...(t ? [+t[1], +t[2], +(t[3] || 0)] : [0, 0, 0])).getTime() : null; };
// Đã làm lại sau lần nghỉ này: có lần Tái Tuyển ghi sau khi lập quy trình hoặc lịch chấm dứt, hay có quy trình Onboarding khác bắt đầu sau ngày làm cuối.
// Không xét hợp đồng: có thể đã ký sẵn hợp đồng kỳ sau rồi mới xin nghỉ.
function backAgain(profile, item, lastDay, processes) {
  if (!profile) return false;
  const since = stampOf(item.processType === 'OFFBOARDING' ? (item.history || []).find(h => h?.action === 'CREATED')?.actionAt : item.endPlan?.at), own = item.processType ? item.id : item.hrProcessId;
  return (profile.rehireHistory || []).some(r => { const at = stampOf(r.rehiredAt); return since && at ? at >= since : r.newStartDate > lastDay; })
    || (processes || []).some(p => p.processType === 'ONBOARDING' && p.id !== own && p.status !== 'CANCELLED' && p.employeeCode === profile.employeeCode && p.startDate > lastDay);
}

// Huỷ đơn nghỉ đang chờ, đơn làm thêm và lịch ca sau ngày làm cuối. Trả false khi còn phần chưa làm được, job sẽ làm lại.
async function cancelWork(employeeCode, lastDay) {
  try {
    for (const r of await getAllForCollection('leaveRequests')) {
      if (r.employeeCode !== employeeCode || r.status !== 'PENDING') continue;
      // Đọc lại trong khoá: đơn có thể vừa được duyệt.
      await leaveEffects.withLeaveLock(r.id, async () => {
        const item = await withLockedRecordForCollection('leaveRequests', r.id, (cur) => (cur.status === 'PENDING' ? leaveEffects.closePending(attendance.cancelPendingLeaveRequestsAfterOffboarding([cur], employeeCode)[0]) : cur));
        try { await leaveEffects.finish(item); } catch (err) { console.error(`leaveRequests/${r.id}/nghỉ việc: chưa cập nhật xong ngày công/phép, sẽ tự làm lại —`, err.message); }
      });
    }
    for (const r of await queryOvertime({ employeeCodes: [employeeCode], statuses: ['PENDING', 'APPROVED'], allowMissing: true })) {
      if (r.workDate > lastDay) await updateOvertime(r.id, (cur) => (['PENDING', 'APPROVED'].includes(cur.status) ? { ...cur, status: 'CANCELLED', cancelledAt: attendance.nowVN(), cancelNote: 'Tự huỷ do nhân viên nghỉ việc' } : cur));
    }
    const roster = await queryRoster({ employeeCodes: [employeeCode] }), next = new Map(attendance.cancelFutureRosterAfterOffboarding(roster, employeeCode, lastDay).map(r => [r.id, r]));
    for (const r of roster) if (next.get(r.id) && next.get(r.id).status !== r.status) await withLockedRecordForCollection('shiftRoster', r.id, () => next.get(r.id));
    return true;
  } catch (err) { console.error(`Nghỉ việc: chưa huỷ hết đơn nghỉ, làm thêm, lịch ca của ${employeeCode}, sẽ tự làm lại —`, err.message); return false; }
}

// ===== Ghi kế hoạch nghỉ, gọi bên trong lần ghi bản ghi gốc để không bao giờ có việc đã xong mà thiếu kế hoạch. =====
const planFor = (lastDay, o) => newPlan(lastDay > today() ? 'WAIT_END' : 'ENDING', lastDay, o);
// Bọc hàm sửa quy trình: vừa Hoàn Tất Offboarding, hoặc vừa quyết định "Chấm dứt sau thử việc", thì gắn kế hoạch vào chính bản ghi đó.
function withPlan(mutate, user) {
  return (item) => {
    const before = item.status, r = mutate(item);
    if (r.endPlan) return r;
    if (r.processType === 'OFFBOARDING') return before !== 'COMPLETED' && r.status === 'COMPLETED' ? { ...r, endPlan: planFor(r.lastWorkingDate || today(), { employeeCode: r.offboardCode, reason: 'Offboarding hoàn tất' }) } : r;
    return employeeProfile.probationFailed(r) ? { ...r, endPlan: planFor(today(), { employeeCode: r.employeeCode, reason: 'Chấm dứt sau thử việc', ...who(user) }) } : r;
  };
}
function closeContract(cur, plan) {
  cur.status = 'TERMINATED'; cur.terminationDate = plan.lastDay; cur.terminationReason = plan.reason || null;
  cur.history = [...(cur.history || []), { action: 'TERMINATED', by: plan.by, byName: plan.byName, time: attendance.nowVN(), detail: `Chấm dứt theo lịch đã hẹn, ngày làm việc cuối ${vn(plan.lastDay)}` }];
  cur.updatedAt = attendance.nowVN(); cur.updatedBy = plan.by;
  return cur;
}
// Hẹn chấm dứt hợp đồng: hợp đồng vẫn hiệu lực tới hết ngày làm cuối.
const planContractEnd = (contract, lastDay, reason, user) => ({ ...contract, endPlan: planFor(lastDay, { employeeCode: contract.employeeCode, reason, ...who(user) }), history: [...(contract.history || []), { action: 'END_PLANNED', ...who(user), time: attendance.nowVN(), detail: `Hẹn chấm dứt, ngày làm việc cuối ${vn(lastDay)}${reason ? ` — Lý do: ${reason}` : ''}` }], updatedAt: attendance.nowVN(), updatedBy: user?.username });
// Kích hoạt hợp đồng mới thay hợp đồng đang hẹn chấm dứt nghĩa là làm tiếp: bỏ lịch cũ. Trả ngày đã hẹn, hoặc null.
function dropPlan(contract) {
  if (contract.endPlan?.state !== 'WAIT_END') return null;
  contract.endPlan = { ...contract.endPlan, state: 'CANCELLED', note: 'Đã có hợp đồng mới thay thế' };
  return contract.endPlan.lastDay;
}
// Đổi ngày làm việc cuối khi quy trình đã hoàn tất mà chưa tới ngày (v33.36). Ngày mới là hôm nay thì làm các bước nghỉ việc ngay.
function moveEndDate(item, rawDay, rawReason, user) {
  const day = String(rawDay || ''), reason = String(rawReason || '').trim().slice(0, 300), [y, m, d] = day.split('-').map(Number), now = today();
  if (item.processType !== 'OFFBOARDING' || item.endPlan?.state !== 'WAIT_END') throw new HttpError(409, 'Quy trình này không còn lịch nghỉ đang chờ, vui lòng tải lại trang');
  if (item.endPlan.lastDay < now) throw new HttpError(409, `Đã qua ngày làm việc cuối ${vn(item.endPlan.lastDay)}, hệ thống đang chuyển hồ sơ sang "Đã nghỉ" nên không đổi ngày được`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || attendance.localDateStr(new Date(y, m - 1, d)) !== day) throw new HttpError(400, 'Vui lòng chọn ngày làm việc cuối');
  if (day < now) throw new HttpError(400, 'Ngày làm việc cuối mới không được trước hôm nay');
  if (day > attendance.localDateStr(new Date(new Date().getFullYear() + 1, new Date().getMonth(), new Date().getDate()))) throw new HttpError(400, 'Ngày làm việc cuối mới không được quá một năm kể từ hôm nay');
  if (day === item.endPlan.lastDay) throw new HttpError(400, 'Ngày mới trùng với ngày đang hẹn');
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do đổi ngày');
  return { ...item, lastWorkingDate: day, targetEndDate: day, endPlan: { ...item.endPlan, state: day > now ? 'WAIT_END' : 'ENDING', lastDay: day }, history: [...(item.history || []), { action: 'END_DATE_CHANGED', detail: `Đổi ngày làm việc cuối từ ${vn(item.endPlan.lastDay)} sang ${vn(day)} — Lý do: ${reason}`, actionBy: user.username, actionByName: user.name, actionAt: attendance.nowVN() }] };
}
const isWaiting = (item) => ['WAIT_END', 'ENDING', 'WAIT_LOCK'].includes(item?.endPlan?.state);
const settle = (collection, id, state, note) => withLockedRecordForCollection(collection, id, (cur) => (isWaiting(cur) ? { ...cur, endPlan: { ...cur.endPlan, state, ...(note ? { note } : {}) } } : cur));

// ===== Làm các bước nghỉ việc. Mỗi bước làm lại được, xong hết mới đổi trạng thái. Trả { item, profile } ; profile là hồ sơ vừa chuyển "Đã nghỉ" trong lần gọi này. =====
async function finish(collection, id) {
  // Nhận việc trong khoá bản ghi: lịch vừa bị bỏ thì thôi, đã nhận rồi thì không bỏ được nữa.
  let go = false;
  const item = await withLockedRecordForCollection(collection, id, (cur) => {
    const plan = cur.endPlan; go = !!plan && (plan.state === 'ENDING' || (plan.state === 'WAIT_END' && plan.lastDay < today()));
    if (!go || plan.state === 'ENDING') return cur;
    // Hợp đồng đã đóng bằng đường khác mà lịch chưa bị bỏ (VD dọn quy trình Onboarding): người đó vẫn nghỉ theo lịch, làm nốt phần còn lại.
    if (collection === 'laborContracts' ? !['ACTIVE', 'TERMINATED', 'EXPIRED'].includes(cur.status) : cur.status !== 'COMPLETED') { go = false; return { ...cur, endPlan: { ...plan, state: 'CANCELLED', note: 'Bản ghi không còn ở trạng thái đã hẹn' } }; }
    return { ...(collection === 'laborContracts' && cur.status === 'ACTIVE' ? closeContract(cur, plan) : cur), endPlan: { ...plan, state: 'ENDING' } };
  });
  if (!go) return { item, profile: null };
  const plan = item.endPlan, { lastDay } = plan, profiles = await profilesNow(), contracts = await getAllForCollection('laborContracts'), processes = await getAllForCollection('hrProcesses'), offboarding = item.processType === 'OFFBOARDING';
  const profile = offboarding ? leaverOf(item, profiles) : employeeProfile.findProfile(profiles, item.employeeCode), code = profile?.employeeCode || (offboarding ? '' : item.employeeCode);
  const stop = async (state, note) => ({ item: await settle(collection, id, state, note), profile: null });
  if (collection === 'laborContracts' && laborContract.findContractsByEmployeeCode(contracts, code).some(c => c.id !== id && c.status === 'ACTIVE')) return stop('DONE', 'Còn hợp đồng khác đang hiệu lực, vẫn đang làm việc');
  if (profile && profile.status !== 'INACTIVE' && backAgain(profile, item, lastDay, processes)) return stop('CANCELLED', 'Đã làm việc lại sau ngày này');

  let changed = null, still = false;
  if (profile) {
    const users = profile.pendingRehire ? await getAppDataValue('users') : null;
    await withLockedAppDataValue('employeeProfiles', (list) => {
      const cur = employeeProfile.findProfile(list, code), before = cur?.status; changed = null;
      if (cur && before !== 'INACTIVE') {
        if (offboarding) employeeProfile.markLeft(cur);
        else if (collection === 'hrProcesses') employeeProfile.endAfterProbation(list, code, plan.by, plan.byName, users);
        else employeeProfile.terminateProfileOnContractEnd(list, code, `Hợp đồng [${item.code || id}] ${item.status === 'EXPIRED' ? 'hết hạn' : 'chấm dứt'}, ngày làm việc cuối ${vn(lastDay)} — tự chuyển hồ sơ sang "Đã nghỉ"`, plan.by, plan.byName);
        if (cur.status === 'INACTIVE') changed = structuredClone(cur);
      }
      still = !!cur && cur.status !== 'INACTIVE';
      return list;
    });
    if (still) return stop('DONE', 'Hồ sơ không ở trạng thái đang làm việc nên giữ nguyên');
    if (collection === 'hrProcesses') for (const c of laborContract.findContractsByEmployeeCode(contracts, code)) {
      if (c.status !== 'ACTIVE' || !(offboarding || c.hrProcessId === id || (!c.hrProcessId && c.contractType === 'PROBATION'))) continue;
      await withLockedRecordForCollection('laborContracts', c.id, (cur) => (offboarding ? laborContract.applyOffboardingTermination(cur, { ...item, lastWorkingDate: lastDay }) : cur.status === 'ACTIVE' ? closeContract(cur, plan) : cur));
    }
    // Quy trình Onboarding còn dở của lần làm việc này: huỷ, nếu không làm nốt checklist sẽ đưa hồ sơ về "Đang làm".
    for (const p of processes) {
      if (p.processType !== 'ONBOARDING' || p.status !== 'IN_PROGRESS' || p.employeeCode !== code || (p.id === id && collection === 'hrProcesses') || !(p.id === item.hrProcessId || p.startDate <= lastDay)) continue;
      const why = `Nhân viên đã nghỉ việc, ngày làm việc cuối ${vn(lastDay)}`;
      await withLockedRecordForCollection('hrProcesses', p.id, (cur) => (cur.status === 'IN_PROGRESS' ? { ...cur, status: 'CANCELLED', cancelReason: why, history: [...(cur.history || []), { action: 'CANCELLED', detail: `Tự huỷ quy trình — ${why}`, actionBy: 'system', actionByName: 'Hệ thống', actionAt: attendance.nowVN() }] } : cur));
      // Hợp đồng nháp và phiếu Hỗ Trợ IT còn mở của quy trình đó, như khi bấm nút Huỷ.
      for (const c of contracts) if (c.hrProcessId === p.id && c.status === 'DRAFT') await withLockedRecordForCollection('laborContracts', c.id, (cur) => (cur.status === 'DRAFT' ? laborContract.applyOnboardingCancelTermination(cur, p) : cur));
      for (const t of await getAllForCollection('itSupportTickets')) if (t.sourceType === 'HR_PROCESS_TASK' && t.sourceId === p.id && !['DONE', 'CANCELLED'].includes(t.status)) await withLockedRecordForCollection('itSupportTickets', t.id, (cur) => require('./recordActions').closeItTicketOnHrProcessClosed(cur, p));
    }
  }
  if (lastDay < today()) await lockAccount(usernameOf(profile, item), `nghỉ việc ngày ${vn(lastDay)}`);
  if (code && !(await cancelWork(code, lastDay))) return { item, profile: changed };
  return { item: await settle(collection, id, lastDay < today() ? 'DONE' : 'WAIT_LOCK'), profile: changed };
}
// Gọi ngay sau khi ghi bản ghi gốc. Lỗi thì ghi log, job làm lại trong 10 phút.
async function advance(collection, item) {
  if (!item?.endPlan) return { item, profile: null };
  try {
    if (item.processType === 'OFFBOARDING' && !item.endPlan.employeeCode) item = await stampLeaver(item, await profilesNow());
    return item.endPlan.state === 'ENDING' ? await finish(collection, item.id) : { item, profile: null };
  } catch (err) { console.error(`⛔ Nghỉ việc ${collection}/${item.id}: chưa xong, sẽ tự làm lại —`, err.message); return { item, profile: null }; }
}
// Ghi mã nhân viên của người nghỉ lên quy trình, để về sau đổi tài khoản không lẫn sang người khác.
async function stampLeaver(item, profiles) {
  const code = employeeProfile.findProfileByUsername(profiles, item.employeeUsername)?.employeeCode;
  if (!code || leaverCode(item)) return item;
  return withLockedRecordForCollection('hrProcesses', item.id, (cur) => ({ ...cur, offboardCode: code, ...(cur.endPlan ? { endPlan: { ...cur.endPlan, employeeCode: code } } : {}) }));
}

// Trước khi tái tuyển: Offboarding còn dở của người này phải ghi mã cũ, vì tài khoản sắp chuyển sang mã mới. Bản đã xong thì lib/hrMovement.js tự nhận theo lịch sử đổi tài khoản.
async function stampLeaverOf(profile, processes) {
  if (profile?.username) for (const h of processes) if (h.processType === 'OFFBOARDING' && h.employeeUsername === profile.username && h.status === 'IN_PROGRESS' && !leaverCode(h)) await stampLeaver(h, [profile]);
}

// ===== Phần tới hạn (jobs/employmentEnd.js, 10 phút một lần). Chạy lại không làm hai lần. =====
async function lockDue(collection, id) {
  const item = (await getAllForCollection(collection)).find(x => x.id === id); if (item?.endPlan?.state !== 'WAIT_LOCK') return;
  const profiles = await profilesNow(), profile = item.processType === 'OFFBOARDING' ? leaverOf(item, profiles) : employeeProfile.findProfile(profiles, item.employeeCode);
  if (profile && profile.status !== 'INACTIVE') { await settle(collection, id, 'CANCELLED', 'Hồ sơ đã làm việc lại'); return; }
  await lockAccount(usernameOf(profile, item), `hết ngày làm việc cuối ${vn(item.endPlan.lastDay)}`);
  await settle(collection, id, 'DONE');
}

// Offboarding đang làm dở mà đã qua ngày làm cuối: khoá tài khoản, không đợi xong checklist. Quy trình có ngày làm cuối trước khi bật tính năng thì chỉ báo Nhân Sự một lần.
async function lockLate(item, username) {
  if (!await lockAccount(username, `đã qua ngày làm việc cuối ${vn(item.lastWorkingDate)}, quy trình Offboarding #${item.id} chưa xong`)) return false;
  await withLockedRecordForCollection('hrProcesses', item.id, (cur) => ({ ...cur, accountLockedAt: attendance.nowVN(), history: [...(cur.history || []), { action: 'ACCOUNT_LOCKED', detail: `Tự khoá tài khoản ${username}: đã qua ngày làm việc cuối ${vn(item.lastWorkingDate)}`, actionBy: 'system', actionByName: 'Hệ thống', actionAt: attendance.nowVN() }] }));
  return true;
}
// Huỷ, xoá quy trình hoặc lùi ngày làm cuối sau khi hệ thống đã tự khoá: mở lại tài khoản, trừ khi người đó đã nghỉ thật qua đường khác.
async function reopenIfLocked(item, by, deleted) {
  if (!item?.accountLockedAt || item.processType !== 'OFFBOARDING') return item;
  if (!deleted && item.status === 'IN_PROGRESS' && item.lastWorkingDate < today()) return item;
  const profile = leaverOf(item, await profilesNow()), username = usernameOf(profile, item);
  if (profile?.status !== 'INACTIVE' && await setAccount(username, true)) await log('UNLOCK_ACCOUNT', username, `Mở lại tài khoản [${username}]: ${deleted ? 'đã xoá quy trình Offboarding' : item.status === 'CANCELLED' ? 'quy trình Offboarding đã huỷ' : `ngày làm việc cuối đổi thành ${vn(item.lastWorkingDate)}`}`, by);
  return deleted ? item : withLockedRecordForCollection('hrProcesses', item.id, (cur) => ({ ...cur, accountLockedAt: null }));
}

async function runDue() {
  const day = today(); let n = 0;
  await setAppDataValueIfMissing(STATE_KEY, { since: day });
  const state = (await getAppDataValue(STATE_KEY)) || {}, since = state.since || day; let processes = await getAllForCollection('hrProcesses');
  const profiles = await profilesNow(), step = async (label, fn) => { try { if (await fn() !== false) n++; } catch (err) { console.error(`⛔ Nghỉ việc ${label}: chưa xong, sẽ tự làm lại —`, err.message); } };
  for (const p of processes) if (p.processType === 'OFFBOARDING' && (p.status === 'IN_PROGRESS' || isWaiting(p)) && !leaverCode(p) && employeeProfile.findProfileByUsername(profiles, p.employeeUsername)) await step(`hrProcesses/${p.id}`, () => stampLeaver(p, profiles).then(() => false));
  processes = await getAllForCollection('hrProcesses'); const contracts = await getAllForCollection('laborContracts');
  for (const [collection, list] of [['hrProcesses', processes], ['laborContracts', contracts]]) for (const x of list) {
    const s = x.endPlan?.state;
    if (s === 'ENDING' || (s === 'WAIT_END' && x.endPlan.lastDay < day)) await step(`${collection}/${x.id}`, () => finish(collection, x.id));
    else if (s === 'WAIT_LOCK' && x.endPlan.lastDay < day) await step(`${collection}/${x.id}`, () => lockDue(collection, x.id));
  }
  const users = (await getAppDataValue('users')) || [], open = new Set(users.filter(u => u.active !== false).map(u => u.username)), fresh = await profilesNow(), late = [];
  for (const p of processes) {
    if (p.processType !== 'OFFBOARDING' || p.status !== 'IN_PROGRESS' || !p.lastWorkingDate || p.lastWorkingDate >= day || p.accountLockedAt) continue;
    const profile = leaverOf(p, fresh), username = usernameOf(profile, p);
    if (open.has(username) && !backAgain(profile, p, p.lastWorkingDate, processes)) late.push([p, username]);
  }
  for (const [p, username] of late) if (p.lastWorkingDate >= since) await step(`hrProcesses/${p.id}`, () => lockLate(p, username));
  if (!state.oldTold) {
    const old = late.filter(([p]) => p.lastWorkingDate < since);
    await withLockedAppDataValue(STATE_KEY, (cur) => ({ ...cur, oldTold: true }));
    if (old.length) await require('./notifications').notifyUsers(users.filter(u => u.active !== false && (u.perms?.hrOffboardingProcessManage || u.perms?.hrOffboardingManage)).map(u => u.username), 'HR', `⚠️ ${old.length} quy trình Offboarding đã qua ngày làm việc cuối nhưng tài khoản còn mở`, `${old.slice(0, 5).map(([p, name]) => `${name} (${vn(p.lastWorkingDate)})`).join(', ')}${old.length > 5 ? ` và ${old.length - 5} người khác` : ''}. Vui lòng hoàn tất hoặc huỷ quy trình.`, '/hrLifecycle');
  }
  return n;
}
// Đổi Mã Nhân Viên thì mã ghi trên kế hoạch và trên quy trình đổi theo.
function renameCode(item, oldCode, newCode) {
  if (item.offboardCode !== oldCode && item.endPlan?.employeeCode !== oldCode) return item;
  return { ...item, ...(item.offboardCode === oldCode ? { offboardCode: newCode } : {}), ...(item.endPlan?.employeeCode === oldCode ? { endPlan: { ...item.endPlan, employeeCode: newCode } } : {}) };
}

module.exports = { STATE_KEY, today, vn, planFor, withPlan, planContractEnd, moveEndDate, isWaiting, dropPlan, advance, reopenIfLocked, runDue, renameCode, leaverOf, stampLeaverOf };
