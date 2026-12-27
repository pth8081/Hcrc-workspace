// lib/flowApproverGap.js — Người duyệt trong cấu hình Công & Phép (nghỉ, giải trình, đổi ca, làm thêm) và Đánh Giá KPI đã nghỉ, bị khoá hoặc xoá tài khoản (v33.19).
// Cùng cách báo với quy trình khác (routes/create.js blockCreateForMissingApprover, lib/workflowApproverAudit.js):
//   scan(appData)      mọi chỗ trong cấu hình đang giữ người không duyệt được nữa, hoặc bước không còn ai: cho Audit Quy Trình và jobs/flowApproverGone.js.
//   announce(req, ...) lúc nhân viên gửi phiếu: trả câu báo cho người gửi, đồng thời báo quản trị viên. Phiếu vẫn đi tiếp bước sau, không bị chặn.
//   onError(req, err)  phiếu bị chặn vì không còn ai duyệt (lỗi có noApprover): báo quản trị viên.
const { withLockedAppDataValue, setAppDataValueIfMissing } = require('./appData');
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

// Một bước khai trong cấu hình, xét ở một phòng/siêu thị. → { gone: [câu], left: số người còn duyệt được }
function checkLevel(level, depts, ctx, can) {
  const named = level.usernames.filter(n => whyGone(n, ctx, can)), out = named.map(n => goneText(n, ctx, can)), holders = depts.flatMap(d => flow.holders(d, level.titles, ctx));
  return { gone: out, left: level.usernames.length - named.length + holders.filter(can).length, locked: [...new Set(holders.filter(u => !can(u)).map(u => goneText(u.username, ctx, can)))] };
}
function scanConfig(out, base, saved, ctx, block) {
  const c = ctx.config, step = base.kpi ? 'Cấp' : 'Bước', active = ctx.users.filter(u => u.active !== false && u.dept), inBlock = (isStore) => !block || (block === 'STORE') === isStore;
  const storeDepts = new Set(active.filter(flow.isStore).map(u => u.dept)), hoDepts = new Set(active.filter(u => !flow.isStore(u)).map(u => u.dept));
  const add = (scope, no, r, titles) => {
    const empty = !r.left, gone = empty ? [...r.gone, ...r.locked] : r.gone; if (!empty && !gone.length) return;
    const why = gone.length ? `${gone.join('; ')}.` : `Chưa có ai giữ chức danh ${titles.join(', ')}.`;
    out.push({ module: base.module, moduleLabel: base.label, scopeLabel: `${base.label} — ${scope}`, stepOrder: no === 'HR' ? 99 : no, stepName: no === 'HR' ? 'Nhân Sự' : `${step} ${no}`, severity: empty ? 'CRITICAL' : 'WARNING',
      reason: `${why} ${!empty ? 'Bước này vẫn còn người khác duyệt.' : no === 'HR' ? 'Đang tạm dùng người có quyền KPI.' : 'Phiếu đang bỏ qua bước này.'}` });
  };
  const row = (scope, depts, r) => {
    r.levels.forEach((l, i) => (l.titles.length ? depts.forEach(d => add(depts.length > 1 ? d : scope, i + 1, checkLevel(l, [d], ctx, ctx.can), l.titles)) : add(scope, i + 1, checkLevel(l, [], ctx, ctx.can), l.titles)));
    if (r.hr) add(scope, 'HR', checkLevel(r.hr, r.hr.dept ? [r.hr.dept] : [], ctx, canHr(ctx)), r.hr.titles);
  };
  for (const r of c.deptRules) { const depts = r.depts.filter(d => (storeDepts.has(d) && inBlock(true)) || (hoDepts.has(d) && inBlock(false))); if (depts.length) row(depts.join(', '), depts, r); }
  for (const r of c.personRules) {
    const people = r.people.map(n => ctx.ix.byName.get(n)).filter(u => u && u.active !== false && inBlock(flow.isStore(u))); if (!people.length) continue;
    row(`Theo người: ${people.map(nameOf).join(', ')}`, [...new Set(people.map(u => u.dept))].filter(Boolean), r);
  }
  const own = new Set(c.deptRules.flatMap(r => r.depts)), stores = inBlock(true) ? [...storeDepts].filter(d => !own.has(d)) : [];
  if (stores.length) { c.storeLevels.forEach((l, i) => (l.titles.length ? stores.forEach(d => add(d, i + 1, checkLevel(l, [d], ctx, ctx.can), l.titles)) : add('Mọi siêu thị', i + 1, checkLevel(l, [], ctx, ctx.can), l.titles))); if (c.storeHr) add('Mọi siêu thị', 'HR', checkLevel(c.storeHr, c.storeHr.dept ? [c.storeHr.dept] : [], ctx, canHr(ctx)), c.storeHr.titles); }
}
// Chưa từng lưu cấu hình thì chưa dùng, không báo. Kỳ KPI giữ bản riêng: xét cả kỳ đang chuẩn bị và đang mở.
function scan(appData) {
  const out = [], users = appData.users || [], att = appData[flow.CONFIG_KEY], kpi = appData[kpiFlow.CONFIG_KEY];
  if (att) scanConfig(out, { module: 'attendanceFlow', label: '🗓️ Công & Phép, Làm Thêm' }, att, flow.context(att, users));
  if (kpi) scanConfig(out, { module: 'kpiFlow', label: '🎯 Đánh Giá KPI', kpi: true }, kpi, kpiFlow.context(kpi, users));
  for (const p of period.listOf(appData[period.CONFIG_KEY])) if (p.status !== 'LOCKED') scanConfig(out, { module: 'kpiFlow', label: `🎯 KPI tháng ${period.vnMonth(p.month)} ${period.BLOCKS[p.block]}`, kpi: true }, p.flow, kpiFlow.context(p.flow, users), p.block);
  return out;
}
const keyOf = (f) => `${f.scopeLabel}|${f.stepName}|${f.reason}`;

async function tellAdmins(users, title, message) {
  const to = adminsOf(users); if (!to.length) return;
  try { await require('./notifications').notifyUsers(to, 'NO_APPROVER', title, message, null); } catch (err) { console.error('notifyUsers (NO_APPROVER) lỗi:', err.message); }
}
const log = (req, label, description) => insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip || '', module: 'SYSTEM', actionType: 'FLOW_NO_APPROVER', targetObject: label, description: description.slice(0, 900), status: 'WARNING' }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (thiếu người duyệt):', e.message));

// Các bước đã khai mà phiếu của người này phải bỏ qua. → [câu]
function skippedOf(person, ctx) {
  const plan = flow.planOf(person, ctx), { rule } = flow.ruleOf(person, ctx.config), levels = rule ? rule.levels : flow.isStore(person) ? ctx.config.storeLevels : [];
  return (plan.gaps || []).map(no => { const l = levels[no - 1], r = checkLevel(l, [person.dept], ctx, ctx.can), who = [...r.gone, ...r.locked]; return `${ctx.words.step} ${no}: ${who.length ? who.join('; ') : `chưa có ai giữ chức danh ${l.titles.join(', ')}`}`; });
}
// → câu báo cho người gửi, '' nếu các bước đủ người. Quản trị viên nhận mỗi chỗ thiếu một lần trong ngày, để cả phòng cùng gửi phiếu không thành hàng trăm thông báo.
// label: tên phiếu ; kpi: xét thêm người Nhân Sự được chọn ; managers=false: phiếu này không qua quản lý ; next: đang chờ ai.
async function announce(req, { person, ctx, label, kpi = false, managers = true, next = '' }) {
  try {
    if (!person) return '';
    const gaps = managers ? skippedOf(person, ctx) : [];
    // Người Nhân Sự duy nhất được chọn lại chính là người gửi thì không phải họ đã nghỉ: không báo.
    if (kpi && kpiFlow.hrOf(person, ctx).lost) { const { rule } = flow.ruleOf(person, ctx.config), hr = rule ? rule.hr : ctx.config.storeHr, r = checkLevel(hr, hr.dept ? [hr.dept] : [], ctx, canHr(ctx)), who = [...r.gone, ...r.locked]; gaps.push(`Nhân Sự: ${who.length ? who.join('; ') : `chưa có ai giữ chức danh ${hr.titles.join(', ')}`}`); }
    if (!gaps.length) return '';
    const day = localDay(), key = `${kpi ? 'KPI' : 'ATT'}|${person.dept || ''}|${gaps.join('|')}`; let first = false;
    await setAppDataValueIfMissing(STATE_KEY, {});
    await withLockedAppDataValue(STATE_KEY, (cur) => { const told = Object.fromEntries(Object.entries(cur?.told || {}).filter(([, d]) => d === day)); first = !told[key]; return { ...cur, told: { ...told, [key]: day } }; });
    if (first) { await tellAdmins(req.allUsers, `⚠️ Thiếu người duyệt: ${label}`, `${nameOf(req.freshUser)} (${person.dept || 'chưa có đơn vị'}) vừa gửi ${label}. ${gaps.join('. ')}. Phiếu đang bỏ qua phần này. Vui lòng khai lại người duyệt.`); log(req, label, `${person.dept || ''}: ${gaps.join('. ')}`); }
    return `Người duyệt không còn trong quy trình. ${gaps.join('. ')}. ${next ? `Phiếu đã chuyển tới ${next}. ` : ''}Quản trị viên đã được báo để khai lại.`;
  } catch (err) { console.error('⛔ Báo thiếu người duyệt:', err.message); return ''; } // không làm hỏng việc gửi phiếu
}
// Đặt lên lỗi chặn gửi: throw noApprover(new HttpError(...), 'Đơn nghỉ')
const noApprover = (err, label) => Object.assign(err, { noApprover: label });
async function onError(req, err) {
  if (!err?.noApprover || !req.freshUser) return;
  await tellAdmins(req.allUsers, `⚠️ Thiếu người duyệt: ${err.noApprover}`, `${nameOf(req.freshUser)} (${req.freshUser.dept || 'chưa có đơn vị'}) vừa bị chặn gửi ${err.noApprover} vì không có ai duyệt được. Vui lòng khai người duyệt.`);
  log(req, err.noApprover, `Bị chặn gửi: ${err.message}`);
}

module.exports = { STATE_KEY, scan, keyOf, announce, noApprover, onError, tellAdmins, adminsOf };
