// lib/flowApproverGap.js — Người duyệt trong cấu hình Công & Phép (nghỉ, giải trình, đổi ca, làm thêm) và Đánh Giá KPI đã nghỉ, bị khoá hoặc xoá tài khoản (v33.19).
// Cùng cách báo với quy trình khác (routes/create.js blockCreateForMissingApprover, lib/workflowApproverAudit.js):
//   scan(appData)      mọi chỗ trong cấu hình đang giữ người không duyệt được nữa, hoặc bước không còn ai: cho Audit Quy Trình và jobs/flowApproverGone.js.
//   assertReady(...)   lúc nhân viên gửi phiếu: có bước không còn ai duyệt thì chặn gửi cho tới khi khai thêm người (v33.21). Phiếu đã gửi từ trước vẫn đi tiếp bước sau.
//   onError(req, err)  phiếu bị chặn (lỗi có noApprover): báo quản trị viên.
const { getAppDataValue, withLockedAppDataValue, setAppDataValueIfMissing } = require('./appData');
const { insertSystemLog } = require('./systemLogStore');
const flow = require('./attendanceFlow');
const kpiFlow = require('./kpiFlow');
const period = require('./kpiPeriod');
const care = require('./kpiStoreCare');
const { rangeOf } = require('./kpiEvents');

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
const LEFT_JOB = 'đã nghỉ việc nhưng chưa khoá tài khoản';
function resignedOf(profiles) {
  const on = new Set(), off = new Set(); for (const p of profiles || []) if (p?.username && p.status !== 'DRAFT') (p.status === 'INACTIVE' ? off : on).add(p.username);
  return new Set([...off].filter(n => !on.has(n)));
}
// Một bước khai trong cấu hình, xét ở một phòng/siêu thị. → { gone: [câu], left: số người còn duyệt được, locked: [câu] người giữ chức danh nhưng không duyệt được, stuck: [câu] người đã nghỉ việc mà phiếu vẫn chờ, waiting: cả bước chỉ còn những người đó }
const OK_LEVEL = { gone: [], left: 1, stuck: [], waiting: false, locked: [] };
function checkLevel(level, at, ctx, can, resigned = new Set()) {
  if (level.paper || level.care) return OK_LEVEL; // ký trên giấy thì không cần ai trên hệ thống ; siêu thị phụ trách xét riêng ở careGaps
  const depts = level.dept ? [level.dept] : at;
  const named = level.usernames.filter(n => whyGone(n, ctx, can)), out = named.map(n => goneText(n, ctx, can)), holders = depts.flatMap(d => flow.levelHolders(level, d, ctx));
  const valid = [...new Set([...level.usernames.filter(n => !named.includes(n)), ...holders.filter(can).map(u => u.username)])], stuck = valid.filter(n => resigned.has(n));
  return { gone: out, left: valid.length, stuck: stuck.map(n => `${nameOf(ctx.ix.byName.get(n))} ${LEFT_JOB}`), waiting: stuck.length > 0 && stuck.length === valid.length, locked: [...new Set(holders.filter(u => !can(u)).map(u => goneText(u.username, ctx, can)))] };
}
// inScope: kỳ KPI chỉ áp dụng cho một số đơn vị thì không báo thiếu ở đơn vị khác.
function scanConfig(out, base, ctx, resigned, block, inScope = () => true) {
  const c = ctx.config, step = base.kpi ? 'Cấp' : 'Bước', apart = new Set(c.personRules.flatMap(r => r.people)), active = ctx.users.filter(u => u.active !== false && u.dept && inScope(u.dept) && !apart.has(u.username) && !flow.titleRuleOf(u, c)), inBlock = (isStore) => !block || (block === 'STORE') === isStore;
  const storeDepts = new Set(active.filter(flow.isStore).map(u => u.dept)), hoDepts = new Set(active.filter(u => !flow.isStore(u)).map(u => u.dept));
  // id: chỗ khai (không gồm tên người áp dụng), để quét lại không coi chỗ thiếu cũ là mới.
  const add = (id, scope, no, r, titles, l) => {
    const empty = !r.left, gone = [...r.gone, ...(empty ? r.locked : []), ...r.stuck]; if (!empty && !gone.length) return;
    const why = gone.length ? `${gone.join('; ')}.` : `Chưa có ai giữ chức danh ${l ? flow.atPlace(l) : titles.join(', ')}.`;
    const f = { id: `${base.key}|${id}|${no}`, scope, module: base.module, moduleLabel: base.label, scopeLabel: `${base.label} — ${scope}`, stepOrder: no === 'HR' ? 99 : no, stepName: no === 'HR' ? 'Nhân Sự' : `${step} ${no}`, severity: empty || r.waiting ? 'CRITICAL' : 'WARNING',
      reason: `${why} ${!empty && !r.waiting ? 'Bước này vẫn còn người khác duyệt.' : 'Nhân viên chưa gửi được phiếu cho tới khi bước này có người.'}`.trim() };
    if (!out.some(x => x.module === f.module && x.scope === f.scope && x.stepName === f.stepName && x.reason === f.reason)) out.push(f); // kỳ KPI thiếu giống hệt cấu hình chung: một dòng là đủ
  };
  const row = (id, scope, depts, r) => {
    r.levels.forEach((l, i) => (l.titles.length && !l.dept ? depts.forEach(d => add(`${id}:${d}`, depts.length > 1 ? d : scope, i + 1, checkLevel(l, [d], ctx, ctx.can, resigned), l.titles)) : add(id, scope, i + 1, checkLevel(l, [], ctx, ctx.can, resigned), l.titles, l)));
    if (r.hr) add(id, scope, 'HR', checkLevel(r.hr, r.hr.dept ? [r.hr.dept] : [], ctx, canHr(ctx), resigned), r.hr.titles);
  };
  // Cấp siêu thị phụ trách (v33.96): siêu thị nào chưa có ai đánh giá, và những người chưa khai siêu thị nào.
  const careGaps = () => {
    const stores = new Map(), none = new Map();
    for (const u of ctx.users) {
      if (u.active === false || !u.dept || !inScope(u.dept) || !inBlock(flow.isStore(u)) || resigned.has(u.username)) continue;
      for (const s of flow.planOf(u, ctx).steps.filter(x => x.care && (x.parts.length || !x.users.length))) { if (!s.parts.length) { if (flow.planOf(u, ctx).gaps.includes(s.no)) none.set(s.no, [...(none.get(s.no) || []), nameOf(u)]); continue; } for (const p of s.parts) if (!p.users.length) stores.set(p.store, { no: s.no, people: [...(stores.get(p.store)?.people || []), nameOf(u)] }); }
    }
    const push = (id, scope, no, why) => { const f = { id: `${base.key}|CARE|${id}|${no}`, scope, module: base.module, moduleLabel: base.label, scopeLabel: `${base.label} — ${scope}`, stepOrder: no, stepName: `${step} ${no}`, severity: 'CRITICAL', reason: `${why} Nhân viên chưa gửi được phiếu cho tới khi bổ sung.` }; if (!out.some(x => x.scope === f.scope && x.reason === f.reason)) out.push(f); }, few = (l) => `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` và ${l.length - 5} người khác` : ''}`;
    for (const [store, x] of stores) push(store, `Siêu thị phụ trách: ${store}`, x.no, `Chưa có Giám đốc siêu thị, Cửa hàng trưởng hay người đánh giá thay, đang cần đánh giá ${few(x.people)}.`);
    for (const [no, people] of none) push('NONE', 'Siêu thị phụ trách', no, `Chưa khai siêu thị phụ trách cho ${few(people)}.`);
  };
  if (base.kpi && [c.storeLevels, ...[c.deptRules, c.titleRules, c.personRules].flatMap(rows => rows.map(r => r.levels))].flat().some(l => l.care)) careGaps();
  for (const r of c.deptRules) { const depts = r.depts.filter(d => (storeDepts.has(d) && inBlock(true)) || (hoDepts.has(d) && inBlock(false))); if (depts.length) row(`D${r.id}`, depts.join(', '), depts, r); }
  for (const [r, people] of flow.peopleByTitleRule(ctx.users.filter(u => u.active !== false && u.dept && inScope(u.dept)), c)) {
    if (!inBlock(r.side === 'STORE')) continue; const depts = [...new Set(people.map(u => u.dept))];
    if (depts.length) row(`T${r.id}`, `Theo chức danh: ${r.jobTitles.join(', ')}${depts.length === 1 ? ` (${depts[0]})` : ''}`, depts, r);
  }
  for (const r of c.personRules) {
    const people = r.people.map(n => ctx.ix.byName.get(n)).filter(u => u && u.active !== false && inBlock(flow.isStore(u)) && inScope(u.dept)); if (!people.length) continue;
    row(`P${r.id}`, `Theo người: ${people.map(nameOf).join(', ')}`, [...new Set(people.map(u => u.dept))].filter(Boolean), r);
  }
  // Cấp duyệt thêm khi nghỉ dài ngày: phòng, siêu thị khai riêng thì xét dòng riêng.
  if (!base.kpi && c.steps.LEAVE.step1 && [c.longHO, c.longSTORE, ...c.longRules.map(r => r.levels)].some(l => l.length)) {
    const all = ctx.users.filter(u => u.active !== false && u.dept && inScope(u.dept)), at = (store) => [...new Set(all.filter(u => flow.isStore(u) === store).map(u => u.dept))].filter(d => !c.longRules.some(r => r.depts.includes(d))), name = `Nghỉ trên ${c.longDays} ngày`;
    if (c.longHO.length) row('LHO', `${name}, khối văn phòng`, at(false), { levels: c.longHO }); if (c.longSTORE.length) row('LSTORE', `${name}, siêu thị`, at(true), { levels: c.longSTORE });
    const used = new Set(all.map(u => u.dept)); for (const r of c.longRules) { const depts = r.depts.filter(d => used.has(d)); if (depts.length) row(`L${r.id}`, `${name}: ${depts.join(', ')}`, depts, r); }
  }
  const own = new Set(c.deptRules.flatMap(r => r.depts)), stores = inBlock(true) ? [...storeDepts].filter(d => !own.has(d)) : [];
  if (stores.length) { c.storeLevels.forEach((l, i) => (l.titles.length && !l.dept ? stores.forEach(d => add(`S:${d}`, d, i + 1, checkLevel(l, [d], ctx, ctx.can, resigned), l.titles)) : add('S', 'Mọi siêu thị', i + 1, checkLevel(l, [], ctx, ctx.can, resigned), l.titles, l))); if (c.storeHr) add('S', 'Mọi siêu thị', 'HR', checkLevel(c.storeHr, c.storeHr.dept ? [c.storeHr.dept] : [], ctx, canHr(ctx), resigned), c.storeHr.titles); }
  const hr = flow.hrUsers(ctx); if (!block && hr.every(u => resigned.has(u.username))) out.push({ id: `${base.key}|HR`, scope: 'Nhân Sự', module: base.module, moduleLabel: base.label, scopeLabel: `${base.label} — Nhân Sự`, stepOrder: 99, stepName: 'Nhân Sự', severity: 'CRITICAL', reason: hr.length ? `${hr.map(u => `${nameOf(u)} ${LEFT_JOB}`).join('; ')}.` : base.kpi ? 'Chưa có ai có quyền KPI: Quản Lý hoặc Quản lý Nhân Sự. Phòng nào chưa chọn người Nhân Sự thì phiếu tới bước này không ai xác nhận.' : 'Chưa có ai có quyền Quản Lý Công/Phép đang dùng được, phiếu tới bước này không ai xử lý.' });
}
// Công phép chưa lưu cấu hình thì dùng mặc định của siêu thị, vẫn xét vì thiếu người là nhân viên bị chặn gửi. KPI chưa lưu thì chưa dùng, không báo. Kỳ KPI giữ bản riêng: xét cả kỳ đang chuẩn bị và đang mở.
function scan(appData) {
  const out = [], users = appData.users || [], resigned = resignedOf(appData.employeeProfiles), att = appData[flow.CONFIG_KEY], kpi = appData[kpiFlow.CONFIG_KEY];
  scanConfig(out, { key: 'ATT', module: 'attendanceFlow', label: '🗓️ Công & Phép, Làm Thêm' }, flow.context(att, users), resigned);
  if (kpi) scanConfig(out, { key: 'KPI', module: 'kpiFlow', label: '🎯 Đánh Giá KPI', kpi: true }, kpiFlow.context(kpi, users, { saved: appData[care.CONFIG_KEY] }), resigned);
  for (const p of period.listOf(appData[period.CONFIG_KEY])) if (p.status !== 'LOCKED') scanConfig(out, { key: `KPI ${period.keyOf(p)}`, module: 'kpiFlow', label: `🎯 KPI tháng ${period.vnMonth(p.month)} ${period.BLOCKS[p.block]}`, kpi: true }, kpiFlow.context(p.flow, users, { saved: appData[care.CONFIG_KEY], at: rangeOf(p.month).to }), resigned, p.block, (d) => period.covers(p, d));
  return out.map(({ scope, ...f }) => f);
}
const keyOf = (f) => `${f.id}|${f.severity}|${f.reason}`;

async function tellAdmins(users, title, message) {
  const to = adminsOf(users); if (!to.length) return;
  try { await require('./notifications').notifyUsers(to, 'NO_APPROVER', title, message, null); } catch (err) { console.error('notifyUsers (NO_APPROVER) lỗi:', err.message); }
}
const log = (req, label, description) => insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip || '', module: 'SYSTEM', actionType: 'FLOW_NO_APPROVER', targetObject: label, description: description.slice(0, 900), status: 'WARNING' }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (thiếu người duyệt):', e.message));

// Các bước đã khai mà phiếu của người này phải bỏ qua. → [câu]
function skippedOf(person, ctx, resigned, long) {
  const plan = flow.planOf(person, ctx, long), { levels } = plan;
  const stuck = plan.steps.filter(s => s.users.length).map(s => ({ no: s.no, users: s.users.filter(u => resigned.has(u.username)), all: s.users.length })).filter(s => s.users.length === s.all).map(s => `${ctx.words.step} ${s.no}: ${s.users.map(u => `${nameOf(u)} ${LEFT_JOB}`).join('; ')}`);
  return [...(plan.gaps || []).map(no => { const l = levels[no - 1]; if (l.care) return `${ctx.words.step} ${no}: ${flow.careWhy(plan.steps[no - 1])}`; const r = checkLevel(l, [person.dept], ctx, ctx.can), who = [...r.gone, ...r.locked]; return `${ctx.words.step} ${no}: ${who.length ? who.join('; ') : `chưa có ai giữ chức danh ${flow.atPlace(l)}`}`; }), ...stuck];
}
// Mỗi chỗ thiếu báo quản trị viên một lần trong ngày. Đã báo rồi thì chỉ đọc, không ghi, để nhiều người gửi cùng lúc không phải chờ nhau.
async function firstToday(key) {
  const day = localDay(); if ((await getAppDataValue(STATE_KEY))?.told?.[key] === day) return false;
  let first = false; await setAppDataValueIfMissing(STATE_KEY, {});
  await withLockedAppDataValue(STATE_KEY, (cur) => { const told = Object.fromEntries(Object.entries(cur?.told || {}).filter(([, d]) => d === day)); first = !told[key]; return { ...cur, told: { ...told, [key]: day } }; });
  return first;
}
// Mọi bước mà phiếu của người này không còn ai duyệt. → [câu], rỗng là đủ người.
// kpi: xét thêm người Nhân Sự được chọn ; managers=false: phiếu này không qua quản lý ; hr=false: phiếu này không qua Nhân Sự.
function gapsOf(person, ctx, { kpi = false, managers = true, hr = true, long = false, resigned = new Set() } = {}) {
  if (!person) return [];
  const gaps = managers ? skippedOf(person, ctx, resigned, long) : []; if (!hr) return gaps;
  // Người Nhân Sự duy nhất lại chính là người gửi thì không phải bước đó hết người: không tính.
  const { rule } = flow.ruleOf(person, ctx.config), chosen = !kpi ? null : rule ? rule.hr : flow.isStore(person) ? ctx.config.storeHr : null;
  if (kpi && kpiFlow.hrOf(person, ctx).lost) { const x = chosen, r = checkLevel(x, x.dept ? [x.dept] : [], ctx, canHr(ctx)), who = [...r.gone, ...r.locked]; gaps.push(`Nhân Sự: ${who.length ? who.join('; ') : `chưa có ai giữ chức danh ${x.titles.join(', ')}`}`); }
  else { const x = chosen ? kpiFlow.namedHr(chosen, ctx) : flow.hrUsers(ctx); if (x.every(u => resigned.has(u.username))) gaps.push(`Nhân Sự: ${x.length ? x.map(u => `${nameOf(u)} ${LEFT_JOB}`).join('; ') : `chưa có ai có quyền ${kpi ? 'KPI: Quản Lý' : 'Quản Lý Công/Phép'}`}`); }
  return gaps;
}
// Chặn gửi cho tới khi mọi bước đã khai đều có người duyệt (v33.21). makeError(câu): lỗi của nơi gọi. Thiếu thì ném lỗi, onError báo quản trị viên.
function assertReady(person, ctx, label, makeError, opts) {
  const gaps = gapsOf(person, ctx, opts); if (!gaps.length) return;
  const err = noApprover(makeError(`Chưa gửi được ${label} vì có bước không còn người duyệt. ${gaps.join('. ')}. ${adminsOf(ctx.users).length ? 'Quản trị viên đã được báo.' : 'Vui lòng báo Nhân Sự.'} Bước đó có người duyệt rồi thì bạn gửi lại.`), label);
  err.gaps = gaps; throw err;
}
// Đặt lên lỗi chặn gửi: throw noApprover(new HttpError(...), 'Đơn nghỉ')
const noApprover = (err, label) => Object.assign(err, { noApprover: label });
async function onError(req, err) {
  if (!err?.noApprover || !req.freshUser) return;
  try { if (!await firstToday(`CHẶN|${err.noApprover}|${req.freshUser.dept || ''}|${(err.gaps || []).join('|')}`)) return; } catch (e) { console.error('⛔ Báo thiếu người duyệt:', e.message); return; }
  await tellAdmins(req.allUsers, `⚠️ Thiếu người duyệt: ${err.noApprover}`, `${nameOf(req.freshUser)} (${req.freshUser.dept || 'chưa có đơn vị'}) vừa bị chặn gửi ${err.noApprover}. ${err.gaps ? err.gaps.join('. ') : 'Không có ai duyệt được'}. Vui lòng khai người duyệt cho bước này.`);
  log(req, err.noApprover, `Bị chặn gửi: ${err.message}`);
}

module.exports = { STATE_KEY, scan, keyOf, gapsOf, resignedOf, assertReady, noApprover, onError, tellAdmins, adminsOf };
