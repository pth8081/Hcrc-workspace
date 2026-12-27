// lib/flowApproverGap.js — Người duyệt trong cấu hình Công & Phép (nghỉ, giải trình, đổi ca, làm thêm) và Đánh Giá KPI đã nghỉ, bị khoá hoặc xoá tài khoản (v33.19).
// Cùng cách báo với quy trình khác (routes/create.js blockCreateForMissingApprover, lib/workflowApproverAudit.js):
//   scan(appData)      mọi chỗ trong cấu hình đang giữ người không duyệt được nữa, hoặc bước không còn ai: cho Audit Quy Trình và jobs/flowApproverGone.js.
//   announce(req, ...) lúc nhân viên gửi phiếu: trả câu báo cho người gửi, đồng thời báo quản trị viên. Phiếu vẫn đi tiếp bước sau, không bị chặn.
//   onError(req, err)  phiếu bị chặn vì không còn ai duyệt (lỗi có noApprover): báo quản trị viên.
const { getAppDataValue, withLockedAppDataValue, setAppDataValueIfMissing } = require('./appData');
const { insertSystemLog } = require('./systemLogStore');
const flow = require('./attendanceFlow');
const kpiFlow = require('./kpiFlow');
const period = require('./kpiPeriod');

const STATE_KEY = 'flowApproverGapState'; // { told: { [chỗ thiếu]: ngày đã báo lúc gửi phiếu }, gone: [chỗ thiếu đã báo khi quét] }
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const adminsOf = (users) => (users || []).filter(u => u?.perms?.admin && u.active !== false).map(u => u.username);
const nameOf = (u) => u.name || u.username;

// Vì sao một người không duyệt được; '' là vẫn duyệt được.
function whyGone(username, ctx, can = ctx.can) {
  const u = ctx.ix.byName.get(username);
  return !u ? 'đã xoá tài khoản' : u.active === false ? 'đã khoá tài khoản' : can(u) ? '' : 'bị khoá màn hình duyệt';
}
const goneText = (username, ctx, can) => `${ctx.ix.byName.has(username) ? nameOf(ctx.ix.byName.get(username)) : username === '(đã xoá)' ? 'Một người' : username} ${whyGone(username, ctx, can)}`;
const canHr = (ctx) => (u) => kpiFlow.namedHr({ usernames: [u.username], titles: [], dept: '' }, ctx).length > 0;

// Hồ sơ nhân viên đã nghỉ việc mà tài khoản chưa khoá: phiếu vẫn chờ người này nên cũng phải báo. Có hồ sơ nào còn làm (vào làm lại) thì không tính; hồ sơ Nháp là chưa đi làm.
const LEFT_JOB = 'đã nghỉ việc nhưng chưa khoá tài khoản, phiếu vẫn chờ người này';
function resignedOf(profiles) {
  const on = new Set(), off = new Set(); for (const p of profiles || []) if (p?.username && p.status !== 'DRAFT') (p.status === 'INACTIVE' ? off : on).add(p.username);
  return new Set([...off].filter(n => !on.has(n)));
}
// Một bước khai trong cấu hình, xét ở một phòng/siêu thị. → { gone: [câu], left: số người còn duyệt được, locked: [câu] người giữ chức danh nhưng không duyệt được, stuck: [câu] người đã nghỉ việc mà phiếu vẫn chờ, waiting: cả bước chỉ còn những người đó }
function checkLevel(level, depts, ctx, can, resigned = new Set()) {
  const named = level.usernames.filter(n => whyGone(n, ctx, can)), out = named.map(n => goneText(n, ctx, can)), holders = depts.flatMap(d => flow.holders(d, level.titles, ctx));
  const valid = [...new Set([...level.usernames.filter(n => !named.includes(n)), ...holders.filter(can).map(u => u.username)])], stuck = valid.filter(n => resigned.has(n));
  return { gone: out, left: valid.length, stuck: stuck.map(n => `${nameOf(ctx.ix.byName.get(n))} ${LEFT_JOB}`), waiting: stuck.length > 0 && stuck.length === valid.length, locked: [...new Set(holders.filter(u => !can(u)).map(u => goneText(u.username, ctx, can)))] };
}
function scanConfig(out, base, ctx, resigned, block) {
  const c = ctx.config, step = base.kpi ? 'Cấp' : 'Bước', apart = new Set(c.personRules.flatMap(r => r.people)), active = ctx.users.filter(u => u.active !== false && u.dept && !apart.has(u.username)), inBlock = (isStore) => !block || (block === 'STORE') === isStore;
  const storeDepts = new Set(active.filter(flow.isStore).map(u => u.dept)), hoDepts = new Set(active.filter(u => !flow.isStore(u)).map(u => u.dept));
  // id: chỗ khai (không gồm tên người áp dụng), để quét lại không coi chỗ thiếu cũ là mới.
  const add = (id, scope, no, r, titles) => {
    const empty = !r.left, gone = [...r.gone, ...(empty ? r.locked : []), ...r.stuck]; if (!empty && !gone.length) return;
    const why = gone.length ? `${gone.join('; ')}.` : `Chưa có ai giữ chức danh ${titles.join(', ')}.`;
    const f = { id: `${base.key}|${id}|${no}`, scope, module: base.module, moduleLabel: base.label, scopeLabel: `${base.label} — ${scope}`, stepOrder: no === 'HR' ? 99 : no, stepName: no === 'HR' ? 'Nhân Sự' : `${step} ${no}`, severity: empty || r.waiting ? 'CRITICAL' : 'WARNING',
      reason: `${why} ${r.waiting ? '' : !empty ? 'Bước này vẫn còn người khác duyệt.' : no === 'HR' ? 'Đang tạm dùng người có quyền KPI.' : 'Phiếu đang bỏ qua bước này.'}`.trim() };
    if (!out.some(x => x.module === f.module && x.scope === f.scope && x.stepName === f.stepName && x.reason === f.reason)) out.push(f); // kỳ KPI thiếu giống hệt cấu hình chung: một dòng là đủ
  };
  const row = (id, scope, depts, r) => {
    r.levels.forEach((l, i) => (l.titles.length ? depts.forEach(d => add(`${id}:${d}`, depts.length > 1 ? d : scope, i + 1, checkLevel(l, [d], ctx, ctx.can, resigned), l.titles)) : add(id, scope, i + 1, checkLevel(l, [], ctx, ctx.can, resigned), l.titles)));
    if (r.hr) add(id, scope, 'HR', checkLevel(r.hr, r.hr.dept ? [r.hr.dept] : [], ctx, canHr(ctx), resigned), r.hr.titles);
  };
  for (const r of c.deptRules) { const depts = r.depts.filter(d => (storeDepts.has(d) && inBlock(true)) || (hoDepts.has(d) && inBlock(false))); if (depts.length) row(`D${r.id}`, depts.join(', '), depts, r); }
  for (const r of c.personRules) {
    const people = r.people.map(n => ctx.ix.byName.get(n)).filter(u => u && u.active !== false && inBlock(flow.isStore(u))); if (!people.length) continue;
    row(`P${r.id}`, `Theo người: ${people.map(nameOf).join(', ')}`, [...new Set(people.map(u => u.dept))].filter(Boolean), r);
  }
  const own = new Set(c.deptRules.flatMap(r => r.depts)), stores = inBlock(true) ? [...storeDepts].filter(d => !own.has(d)) : [];
  if (stores.length) { c.storeLevels.forEach((l, i) => (l.titles.length ? stores.forEach(d => add(`S:${d}`, d, i + 1, checkLevel(l, [d], ctx, ctx.can, resigned), l.titles)) : add('S', 'Mọi siêu thị', i + 1, checkLevel(l, [], ctx, ctx.can, resigned), l.titles))); if (c.storeHr) add('S', 'Mọi siêu thị', 'HR', checkLevel(c.storeHr, c.storeHr.dept ? [c.storeHr.dept] : [], ctx, canHr(ctx), resigned), c.storeHr.titles); }
  const hr = flow.hrUsers(ctx); if (!block && hr.every(u => resigned.has(u.username))) out.push({ id: `${base.key}|HR`, scope: 'Nhân Sự', module: base.module, moduleLabel: base.label, scopeLabel: `${base.label} — Nhân Sự`, stepOrder: 99, stepName: 'Nhân Sự', severity: 'CRITICAL', reason: hr.length ? `${hr.map(u => `${nameOf(u)} ${LEFT_JOB}`).join('; ')}.` : base.kpi ? 'Chưa có ai có quyền KPI: Quản Lý hoặc Quản lý Nhân Sự. Phòng nào chưa chọn người Nhân Sự thì phiếu tới bước này không ai xác nhận.' : 'Chưa có ai có quyền Quản Lý Công/Phép đang dùng được, phiếu tới bước này không ai xử lý.' });
}
// Chưa từng lưu cấu hình thì chưa dùng, không báo. Kỳ KPI giữ bản riêng: xét cả kỳ đang chuẩn bị và đang mở.
function scan(appData) {
  const out = [], users = appData.users || [], resigned = resignedOf(appData.employeeProfiles), att = appData[flow.CONFIG_KEY], kpi = appData[kpiFlow.CONFIG_KEY];
  if (att) scanConfig(out, { key: 'ATT', module: 'attendanceFlow', label: '🗓️ Công & Phép, Làm Thêm' }, flow.context(att, users), resigned);
  if (kpi) scanConfig(out, { key: 'KPI', module: 'kpiFlow', label: '🎯 Đánh Giá KPI', kpi: true }, kpiFlow.context(kpi, users), resigned);
  for (const p of period.listOf(appData[period.CONFIG_KEY])) if (p.status !== 'LOCKED') scanConfig(out, { key: `KPI ${period.keyOf(p)}`, module: 'kpiFlow', label: `🎯 KPI tháng ${period.vnMonth(p.month)} ${period.BLOCKS[p.block]}`, kpi: true }, kpiFlow.context(p.flow, users), resigned, p.block);
  return out.map(({ scope, ...f }) => f);
}
const keyOf = (f) => `${f.id}|${f.severity}|${f.reason}`;

async function tellAdmins(users, title, message) {
  const to = adminsOf(users); if (!to.length) return;
  try { await require('./notifications').notifyUsers(to, 'NO_APPROVER', title, message, null); } catch (err) { console.error('notifyUsers (NO_APPROVER) lỗi:', err.message); }
}
const log = (req, label, description) => insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip || '', module: 'SYSTEM', actionType: 'FLOW_NO_APPROVER', targetObject: label, description: description.slice(0, 900), status: 'WARNING' }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (thiếu người duyệt):', e.message));

// Các bước đã khai mà phiếu của người này phải bỏ qua. → [câu]
function skippedOf(person, ctx, resigned) {
  const plan = flow.planOf(person, ctx), { rule } = flow.ruleOf(person, ctx.config), levels = rule ? rule.levels : flow.isStore(person) ? ctx.config.storeLevels : [];
  const stuck = plan.steps.filter(s => s.users.length).map(s => ({ no: s.no, users: s.users.filter(u => resigned.has(u.username)), all: s.users.length })).filter(s => s.users.length === s.all).map(s => `${ctx.words.step} ${s.no}: ${s.users.map(u => `${nameOf(u)} ${LEFT_JOB}`).join('; ')}`);
  return [...(plan.gaps || []).map(no => { const l = levels[no - 1], r = checkLevel(l, [person.dept], ctx, ctx.can), who = [...r.gone, ...r.locked]; return `${ctx.words.step} ${no}: ${who.length ? who.join('; ') : `chưa có ai giữ chức danh ${l.titles.join(', ')}`}`; }), ...stuck];
}
// Mỗi chỗ thiếu báo quản trị viên một lần trong ngày. Đã báo rồi thì chỉ đọc, không ghi, để nhiều người gửi cùng lúc không phải chờ nhau.
async function firstToday(key) {
  const day = localDay(); if ((await getAppDataValue(STATE_KEY))?.told?.[key] === day) return false;
  let first = false; await setAppDataValueIfMissing(STATE_KEY, {});
  await withLockedAppDataValue(STATE_KEY, (cur) => { const told = Object.fromEntries(Object.entries(cur?.told || {}).filter(([, d]) => d === day)); first = !told[key]; return { ...cur, told: { ...told, [key]: day } }; });
  return first;
}
// → câu báo cho người gửi, '' nếu các bước đủ người. Quản trị viên nhận mỗi chỗ thiếu một lần trong ngày, để cả phòng cùng gửi phiếu không thành hàng trăm thông báo.
// label: tên phiếu ; kpi: xét thêm người Nhân Sự được chọn ; managers=false: phiếu này không qua quản lý ; next: đang chờ ai.
async function announce(req, { person, ctx, label, kpi = false, managers = true, next = '' }) {
  try {
    if (!person) return '';
    const resigned = resignedOf(await getAppDataValue('employeeProfiles')), gaps = managers ? skippedOf(person, ctx, resigned) : [];
    // Người Nhân Sự duy nhất được chọn lại chính là người gửi thì không phải họ đã nghỉ: không báo.
    if (kpi && kpiFlow.hrOf(person, ctx).lost) { const { rule } = flow.ruleOf(person, ctx.config), hr = rule ? rule.hr : ctx.config.storeHr, r = checkLevel(hr, hr.dept ? [hr.dept] : [], ctx, canHr(ctx)), who = [...r.gone, ...r.locked]; gaps.push(`Nhân Sự: ${who.length ? who.join('; ') : `chưa có ai giữ chức danh ${hr.titles.join(', ')}`}`); }
    else { const hr = kpi ? kpiFlow.hrOf(person, ctx).users : flow.hrUsers(ctx, person.username); if (hr.length && hr.every(u => resigned.has(u.username))) gaps.push(`Nhân Sự: ${hr.map(u => `${nameOf(u)} ${LEFT_JOB}`).join('; ')}`); }
    if (!gaps.length) return '';
    if (await firstToday(`${kpi ? 'KPI' : 'ATT'}|${person.dept || ''}|${gaps.join('|')}`)) { await tellAdmins(req.allUsers, `⚠️ Thiếu người duyệt: ${label}`, `${nameOf(req.freshUser)} (${person.dept || 'chưa có đơn vị'}) vừa gửi ${label}. ${gaps.join('. ')}. Vui lòng khai lại người duyệt.`); log(req, label, `${person.dept || ''}: ${gaps.join('. ')}`); }
    return `Người duyệt không còn trong quy trình. ${gaps.join('. ')}. ${next ? `Phiếu đang chờ ${next}. ` : ''}${adminsOf(req.allUsers).length ? 'Quản trị viên đã được báo để khai lại.' : 'Vui lòng báo Nhân Sự khai lại.'}`;
  } catch (err) { console.error('⛔ Báo thiếu người duyệt:', err.message); return ''; } // không làm hỏng việc gửi phiếu
}
// Đặt lên lỗi chặn gửi: throw noApprover(new HttpError(...), 'Đơn nghỉ')
const noApprover = (err, label) => Object.assign(err, { noApprover: label });
async function onError(req, err) {
  if (!err?.noApprover || !req.freshUser) return;
  try { if (!await firstToday(`CHẶN|${err.noApprover}|${req.freshUser.dept || ''}`)) return; } catch (e) { console.error('⛔ Báo thiếu người duyệt:', e.message); return; }
  await tellAdmins(req.allUsers, `⚠️ Thiếu người duyệt: ${err.noApprover}`, `${nameOf(req.freshUser)} (${req.freshUser.dept || 'chưa có đơn vị'}) vừa bị chặn gửi ${err.noApprover} vì không có ai duyệt được. Vui lòng khai người duyệt.`);
  log(req, err.noApprover, `Bị chặn gửi: ${err.message}`);
}

module.exports = { STATE_KEY, scan, keyOf, announce, noApprover, onError, tellAdmins, adminsOf };
