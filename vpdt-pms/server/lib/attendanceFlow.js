// lib/attendanceFlow.js — Quy trình duyệt Công & Phép (nghỉ phép, giải trình, làm thêm): một hoặc nhiều bước quản lý theo cấu hình, bước cuối là Nhân Sự.
// Cấu hình riêng, không phụ thuộc Cơ Cấu Tổ Chức hay KPI. Phiếu giữ phần đang bật lúc nộp và chỗ đã duyệt tới đâu:
//   approval: { step1: có phần quản lý, step2: có bước Nhân Sự, passed: [id các bước quản lý đã xong], log: [{ step, by, name, at }] }
// NGƯỜI duyệt thì luôn tính theo cấu hình hiện tại, nên đổi trưởng phòng là phiếu đang chờ chuyển sang người mới.
// Dòng theo chức danh (KPI từ v33.25, Công & Phép từ v33.34): { id, side: HO|STORE, jobTitles, depts: [] là mọi đơn vị của khối, levels, hr }.
// Nghỉ dài ngày (v33.92): đơn nghỉ trên longDays ngày đi hết quy trình thường rồi thêm cấp duyệt: longHO, longSTORE (chung cho khối) hoặc longRules { id, depts, levels } (phòng, siêu thị khai riêng thì thay phần chung). Phiếu ghi approval.long từ lúc nộp.
// Dòng cấu hình: { id, depts | people, levels: [{ id, titles, usernames }] } ; id của bước giữ nguyên khi sửa người, nên thêm/bớt bước lúc phiếu đang giữa chừng không nhảy nhầm ; bước theo chức danh lấy người trong chính đơn vị của người nộp, hoặc trong phòng ghi ở dept của bước (v33.59, cho cấp trên thuộc phòng khác).
const crypto = require('crypto');
const { HttpError } = require('./httpErrors');
const esign = require('./esign');

const CONFIG_KEY = 'attendanceFlow';
const KINDS = { LEAVE: 'Nghỉ phép, nghỉ bù', EXPLAIN: 'Giải trình công', OVERTIME: 'Làm thêm' };
const DEFAULT_CONFIG = {
  steps: { LEAVE: { step1: true, step2: true }, EXPLAIN: { step1: true, step2: true }, OVERTIME: { step1: true, step2: true } },
  storeLevels: [{ titles: ['Giám đốc siêu thị', 'Cửa hàng trưởng'], usernames: [] }], hrSubstitute: true, deptRules: [], titleRules: [], personRules: [],
  longDays: 3, longHO: [], longSTORE: [], longRules: []
};
const MAX_RULES = 500, MAX_PICK = 300, MAX_LEVELS = 6;
const norm = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const list = (v) => (Array.isArray(v) ? [...new Set(v.map(x => String(x ?? '').trim()).filter(Boolean))] : []);
const isStore = (u) => u?.posType === 'STORE';

const placeOf = (l, titles) => { const dept = String(l?.dept || '').trim(); return dept && titles.length ? { dept } : {}; };
// Chỉ cấu hình KPI có (v33.96), công phép không lưu được: care: cấp này là các siêu thị nhân viên phụ trách (lib/kpiStoreCare.js), phải đủ mọi siêu thị ; paper: cấp ký bên ngoài trên giấy, phiếu không dừng ở đây ; signer { name, title }: người ký ngoài không có tài khoản.
const signerOf = (l) => { const name = String(l?.signer?.name || '').trim(); return l?.paper === true && name ? { signer: { name, title: String(l.signer.title || '').trim() } } : {}; };
const kpiPart = (l) => (l?.paper === true ? { paper: true, ...signerOf(l) } : l?.care === true ? { care: true } : {});
const levelsOf = (v, key) => (Array.isArray(v) ? v : []).map((l, i) => { const titles = list(l?.titles); return { id: String(l?.id || `${key}.${i}`), titles, usernames: list(l?.usernames), ...placeOf(l, titles), ...kpiPart(l) }; }).filter(l => l.titles.length || l.usernames.length || l.signer);
// Người xác nhận bước Nhân Sự của một dòng (chỉ KPI dùng, lib/kpiFlow.js): { dept, titles } người giữ chức danh trong phòng dept, hoặc { usernames }. Không khai thì không có.
const hrPart = (v, key = 'hr') => { const x = { dept: String(v?.dept || ''), titles: list(v?.titles), usernames: list(v?.usernames) }; return x.titles.length || x.usernames.length ? { [key]: x } : {}; };
const longDaysOf = (v) => (Number.isInteger(v) && v >= 1 && v <= 60 ? v : null);
function resolveConfig(saved) {
  const steps = Object.fromEntries(Object.keys(KINDS).map(k => [k, cleanSteps(k, saved?.steps?.[k])])), rows = (v) => (Array.isArray(v) ? v : []);
  return {
    steps, storeLevels: Array.isArray(saved?.storeLevels) ? levelsOf(saved.storeLevels, 'S') : levelsOf(DEFAULT_CONFIG.storeLevels, 'S'), ...hrPart(saved?.storeHr, 'storeHr'), hrSubstitute: saved?.hrSubstitute !== false,
    deptRules: rows(saved?.deptRules).map(r => ({ id: r?.id, depts: list(r?.depts), levels: levelsOf(r?.levels, `D${r?.id}`), ...hrPart(r?.hr) })), titleRules: rows(saved?.titleRules).map(r => ({ id: r?.id, side: r?.side === 'STORE' ? 'STORE' : 'HO', jobTitles: list(r?.jobTitles), depts: list(r?.depts), levels: levelsOf(r?.levels, `T${r?.id}`), ...hrPart(r?.hr) })), personRules: rows(saved?.personRules).map(r => ({ id: r?.id, people: list(r?.people), levels: levelsOf(r?.levels, `P${r?.id}`), ...hrPart(r?.hr) })),
    longDays: longDaysOf(saved?.longDays) || DEFAULT_CONFIG.longDays, longHO: levelsOf(saved?.longHO, 'LH'), longSTORE: levelsOf(saved?.longSTORE, 'LS'), longRules: rows(saved?.longRules).map(r => ({ id: r?.id, depts: list(r?.depts), levels: levelsOf(r?.levels, `L${r?.id}`) }))
  };
}
// Tắt cả hai phần thì phiếu không ai duyệt: coi như bật bước Nhân Sự. Làm thêm luôn có bước Nhân Sự chốt giờ.
function cleanSteps(kind, s) {
  const step1 = s?.step1 !== false;
  return { step1, step2: kind === 'OVERTIME' || !step1 || s?.step2 !== false };
}

// ----- Ai duyệt -----
const indexes = new WeakMap(); // danh sách users dùng chung trong một lượt lọc nhiều đơn: dựng một lần
function indexOf(users) {
  let ix = indexes.get(users);
  if (!ix) {
    ix = { byName: new Map(), byDept: new Map(), byPlace: new Map() }; // byPlace: tên phòng bỏ qua hoa thường, khoảng trắng, để tra phòng chọn trong cấu hình
    const add = (dept, title, user) => { if (!dept || !title) return; if (!ix.byDept.has(dept)) ix.byDept.set(dept, []); ix.byDept.get(dept).push({ user, title: norm(title) }); const p = norm(dept); if (!ix.byPlace.has(p)) ix.byPlace.set(p, []); ix.byPlace.get(p).push({ user, title: norm(title) }); };
    for (const u of users) {
      ix.byName.set(u.username, u); add(u.dept, u.jobTitle, u);
      for (const p of u.secondaryPositions || []) if (p && p.source !== 'HR_PROFILE') add(p.dept, p.jobTitle, u); // kiêm nhiệm
    }
    indexes.set(users, ix);
  }
  return ix;
}
// opts: nơi khác dùng chung cách khai theo người/phòng/siêu thị (lib/kpiFlow.js) thì đổi ai được tính là người duyệt, ai là Nhân Sự và cách gọi.
const WORDS = { step: 'Bước', selfReason: 'Là người duyệt của đơn vị, chưa chọn ai duyệt cho mình', goneReason: 'Người duyệt không còn tài khoản', lockedReason: 'Người duyệt đã khoá tài khoản hoặc bị khoá module Công & Phép', levels: 'bước quản lý', needLevel: 'bước duyệt', who: 'người duyệt', selfError: 'không thể tự duyệt phiếu của mình', file: { step: 'Bước', hr: false, who: 'người duyệt', act: 'duyệt', sheet: 'Người duyệt', none: 'Chưa có quản lý duyệt, chuyển thẳng Nhân Sự', file: 'NguoiDuyetCongPhep', log: 'người duyệt' } }; // file: chữ trong file mẫu Theo Người (lib/flowPeopleFile.js)
function context(saved, users, opts = {}) { const config = resolveConfig(saved), all = users || []; return { config, users: all, ix: indexOf(all), can: opts.can || canOpenApprove, hr: opts.hr || isHr, words: opts.words || WORDS, care: opts.care || null }; }
// Có tên trong Quy Trình Duyệt và vào được module là duyệt được, không cần quyền nào khác (v33.28). Người bị khoá tài khoản hoặc khoá module không tính là người duyệt, để đơn không bị treo.
function canOpenApprove(u) {
  const { hasModuleAccessServer } = require('./recordViewScope');
  return !!u && u.active !== false && hasModuleAccessServer(u, 'hrAttendance');
}
const isHr = (u) => !!u?.perms?.hrAttendanceManage;
const holdIn = (rows, titles) => { const want = new Set(titles.map(norm)); return [...new Set((rows || []).filter(x => want.has(x.title)).map(x => x.user))]; };
const holders = (dept, titles, ctx) => holdIn(ctx.ix.byDept.get(dept), titles);
// Người giữ chức danh của một bước, xét cho người nộp ở đơn vị dept.
const levelHolders = (l, dept, ctx) => (l.dept ? holdIn(ctx.ix.byPlace.get(norm(l.dept)), l.titles) : holders(dept, l.titles, ctx));
const atPlace = (l) => `${l.titles.join(', ')}${l.dept ? ` ở ${l.dept}` : ''}`;

// Các bước quản lý của một người. Thứ tự tìm: theo người → theo chức danh (dòng chỉ rõ đơn vị trước, dòng mọi đơn vị sau) → theo phòng/siêu thị → mặc định của siêu thị. → { steps: [{ no, users }], source, reason }
// Bước không có ai duyệt được thì bỏ qua. Người nằm trong một bước (trưởng phòng, giám đốc siêu thị) thì phiếu của họ bắt đầu từ bước sau đó, không để đồng cấp hay cấp dưới duyệt.
function titleRuleOf(person, c) {
  const t = norm(person.jobTitle), side = isStore(person) ? 'STORE' : 'HO'; if (!t || !c.titleRules.length) return undefined;
  const hit = c.titleRules.filter(r => r.side === side && r.jobTitles.some(x => norm(x) === t));
  return hit.find(r => r.depts.includes(person.dept)) || hit.find(r => !r.depts.length);
}
const ruleOf = (person, c) => { const own = c.personRules.find(r => r.people.includes(person.username)), title = own ? undefined : titleRuleOf(person, c); return { own, title, rule: own || title || c.deptRules.find(r => r.depts.includes(person.dept)) }; };
// Ai đang theo dòng chức danh nào, tính một lượt cho mọi tài khoản. → Map(dòng → [tài khoản])
function peopleByTitleRule(users, c) { const out = new Map(c.titleRules.map(r => [r, []])); if (out.size) for (const u of users) out.get(ruleOf(u, c).title)?.push(u); return out; }
// Cấp duyệt thêm khi nghỉ dài ngày của người này.
const longLevels = (person, c) => (c.longRules.find(r => r.depts.includes(person.dept))?.levels || (isStore(person) ? c.longSTORE : c.longHO));
// Vì sao cấp siêu thị phụ trách chưa đủ người.
const careWhy = (x) => (!x.parts.length ? 'chưa khai siêu thị phụ trách vào ngày cuối kỳ' : `${x.parts.filter(p => !p.users.length).map(p => p.store).join(', ')} chưa có Giám đốc siêu thị, Cửa hàng trưởng hay người đánh giá thay`);
function planOf(person, ctx, long = false) {
  if (!person) return { steps: [], source: null, reason: 'Chưa có tài khoản' };
  const c = ctx.config, { own, title, rule } = ruleOf(person, c);
  const base = rule ? rule.levels : isStore(person) ? c.storeLevels : [], levels = [...base, ...(long ? longLevels(person, c) : [])], source = own ? 'PERSON' : title ? 'TITLE' : rule ? 'DEPT' : isStore(person) ? 'STORE' : null;
  const parts = levels.map(l => (l.care ? ctx.care?.(person, l) || [] : null)); // các siêu thị phụ trách: [{ store, users }]
  const all = levels.map((l, i) => (parts[i] ? [] : [...new Set([...l.usernames.map(n => ctx.ix.byName.get(n)).filter(Boolean), ...levelHolders(l, person.dept, ctx)])]));
  // Hai phần xét riêng: người đứng ở cấp duyệt thêm vẫn phải qua quản lý của mình ở quy trình thường.
  const lastMine = (from, to) => { for (let i = to - 1; i >= from; i--) if (all[i].some(u => u.username === person.username)) return i; return -1; }, mineBase = lastMine(0, base.length), mineLong = lastMine(base.length, all.length), mine = Math.max(mineBase, mineLong), skipped = (i) => i <= (i < base.length ? mineBase : mineLong);
  const steps = all.map((us, i) => {
    const base = { id: levels[i].id, no: i + 1 }; if (levels[i].paper) return { ...base, users: [], ...(skipped(i) ? {} : { paper: true, signers: levels[i].signer ? [levels[i].signer] : us.filter(u => u.active !== false).map(u => ({ name: u.name || u.username, title: levels[i].titles.length ? levels[i].titles.find(t => norm(t) === norm(u.jobTitle)) || levels[i].titles[0] : u.jobTitle || '' })) }) };
    if (parts[i] && !skipped(i)) return { ...base, care: true, parts: parts[i], users: [...new Set(parts[i].flatMap(p => p.users))] };
    return { ...base, users: skipped(i) ? [] : us.filter(ctx.can) };
  }), lacking = (x) => (x.care ? !x.parts.length || x.parts.some(p => !p.users.length) : !x.paper && !x.users.length);
  let reason = '';
  if (!steps.some(x => x.users.length || x.paper)) {
    const titles = [...new Set(levels.flatMap(l => l.titles.map(t => atPlace({ titles: [t], dept: l.dept }))))];
    reason = !levels.length ? (source === 'STORE' ? 'Siêu thị chưa có cấu hình' : 'Phòng chưa có cấu hình') : parts.some(Boolean) && mine < 0 ? careWhy(steps.find(x => x.care)) : mine >= 0 ? ctx.words.selfReason : all.some(us => us.length) ? ctx.words.lockedReason : titles.length ? `Chưa có ai giữ chức danh ${titles.join(', ')}` : ctx.words.goneReason;
  }
  // Bước (sau chỗ của chính người này) không còn ai duyệt: chặn gửi phiếu mới (lib/flowApproverGap.js); phiếu đã gửi thì bỏ qua bước đó.
  return { steps, levels, source, reason, self: mine >= 0, gaps: steps.filter((x, i) => !skipped(i) && lacking(x)).map(x => x.no), baseCount: base.length };
}

// ----- Phiếu đang ở bước nào, người này làm được gì -----
// daysCount: số ngày của đơn nghỉ; runDays: cộng cả các đơn nghỉ liền nhau (v33.93). Trên mốc thì ghi long: đổi mốc sau này không làm đổi đường đi của đơn đã nộp.
const newApproval = (kind, config, daysCount, runDays = daysCount) => ({ ...config.steps[kind], passed: [], ...(kind === 'LEAVE' && Number(runDays) > config.longDays ? { long: true } : {}), ...(kind === 'LEAVE' && Number(runDays) > Number(daysCount) ? { runDays } : {}) });
const hrUsers = (ctx, except) => ctx.users.filter(u => ctx.hr(u) && u.username !== except && ctx.can(u));
const within = (users, user) => users.some(u => u.username === user.username);
// → { no, users } của bước quản lý đang chờ, hoặc { hr: true } khi đã tới Nhân Sự.
// Tính từ sau bước cuối cùng đã duyệt mà còn trong cấu hình; các bước đã duyệt đều bị xoá hoặc người này đã chuyển sang dòng khác thì duyệt từ đầu dòng đó.
function nextStep(person, approval, ctx) {
  if (approval?.step1 === false) return null;
  const { steps } = planOf(person, ctx, approval?.long === true), done = steps.map(x => (approval?.passed || []).includes(x.id)).lastIndexOf(true);
  return steps.find((x, i) => i > done && x.users.length) || null;
}
function where(person, approval, ctx) {
  const next = nextStep(person, approval, ctx);
  if (next) return next;
  // Đã qua phần quản lý mà không còn Nhân Sự nào khác: người duyệt bước quản lý cuối bấm lần nữa để hoàn tất, phiếu không bị treo.
  if (approval?.passed?.length && !hrUsers(ctx, person?.username).length) { const last = planOf(person, ctx, approval.long === true).steps.filter(x => x.users.length).at(-1); if (last) return last; }
  return { hr: true, users: [] };
}
// content: nội dung phiếu lúc duyệt, để ký điện tử (lib/esign.js).
// Ghi nhận người này duyệt xong bước đang chờ. Các bước liền sau cũng do chính người đó duyệt thì qua luôn, không bắt bấm lại.
function passStep(approval, user, person, ctx, at, content) {
  const now = where(person, approval, ctx), next = { ...approval, passed: [...(approval.passed || []), ...(now.hr ? [] : [now.id])], log: [...(approval.log || []), { step: now.hr ? null : now.no, by: user.username, name: user.name || user.username, at, ...(content ? { hash: esign.hashOf(content, now.hr ? 'HR' : `STEP${now.no}`, user.username, at) } : {}) }] };
  for (let w = nextStep(person, next, ctx); w && within(w.users, user); w = nextStep(person, next, ctx)) next.passed.push(w.id);
  return next;
}
// null: không được duyệt. final: bấm duyệt là xong phiếu. managersDone: bấm xong thì hết phần quản lý. substitute: Nhân Sự duyệt thay bước đang chờ.
function actionFor(user, person, approval, ctx) {
  if (!user || (person && person.username === user.username)) return null;
  const now = where(person, approval, ctx), hr = isHr(user);
  if (now.hr) return hr ? { hr: true, final: true, managersDone: true } : null;
  const turn = within(now.users, user);
  if (!turn && !(hr && ctx.config.hrSubstitute)) return null;
  const managersDone = !nextStep(person, passStep(approval, user, person, ctx, ''), ctx);
  // Người vừa duyệt bước quản lý cuối cũng là Nhân Sự, hoặc không còn Nhân Sự nào khác để duyệt: xong luôn, phiếu không bị treo.
  return { step: now.no, managersDone, final: managersDone && (approval?.step2 === false || hr || !hrUsers(ctx, person?.username).length), ...(turn ? {} : { substitute: true }) };
}
// Người đang phải duyệt, để hiện tên và gửi thông báo.
function waiting(person, approval, ctx) {
  const now = where(person, approval, ctx), users = now.hr ? hrUsers(ctx, person?.username) : now.users;
  return { step: now.hr ? null : now.no, hr: !!now.hr, usernames: users.map(u => u.username), text: now.hr ? 'Nhân Sự' : now.users.map(u => u.name || u.username).join(', ') };
}
// Đổi ca (v33.15): quản lý ở bất kỳ bước nào của người xin đổi đều duyệt được, một người duyệt là xong; không gồm hai bên đổi ca.
const swapManagers = (person, ctx, targetUsername) => { return [...new Set(planOf(person, ctx).steps.flatMap(s => s.users.map(u => u.username)))].filter(n => n !== person?.username && n !== targetUsername); };
// Mọi người duyệt được một yêu cầu đổi ca: quản lý theo Quy Trình Duyệt, Nhân Sự.
function swapApprovers(person, targetUsername, ctx) {
  return [...new Set([...swapManagers(person, ctx, targetUsername), ...hrUsers(ctx, person?.username).map(u => u.username)])].filter(n => n !== person?.username && n !== targetUsername);
}
const positionsOf = (u) => [{ dept: u.dept, jobTitle: u.jobTitle }, ...(u.secondaryPositions || []).filter(p => p && p.source !== 'HR_PROFILE')].filter(p => p.dept && p.jobTitle);
// Có thể là người duyệt của ai đó không (để hiện tab Duyệt Đơn).
function isApprover(user, ctx) {
  if (!user) return false;
  if (isHr(user)) return true;
  const c = ctx.config, named = (levels) => levels.some(l => l.usernames.includes(user.username)), titled = (levels, depts) => levels.some(l => l.titles.length && depts.some(d => within(levelHolders(l, d, ctx), user)));
  const all = [c.storeLevels, c.longHO, c.longSTORE, ...[c.deptRules, c.titleRules, c.personRules, c.longRules].flatMap(rows => rows.map(r => r.levels))].flat(); if (all.some(l => l.dept && within(levelHolders(l, '', ctx), user))) return true;
  if ([c.longHO, c.longSTORE].some(l => named(l) || titled(l, positionsOf(user).map(p => p.dept))) || c.longRules.some(r => named(r.levels) || titled(r.levels, r.depts))) return true;
  const deptOf = (n) => ctx.ix.byName.get(n)?.dept;
  if (c.personRules.some(r => named(r.levels) || titled(r.levels, r.people.map(deptOf).filter(Boolean))) || c.deptRules.some(r => named(r.levels) || titled(r.levels, r.depts))) return true;
  // Dòng theo chức danh. Bước gắn chức danh chỉ duyệt cho đúng đơn vị mình giữ chức danh đó, nên chỉ cần xét người ở các đơn vị ấy (chạy mỗi lần tải dữ liệu, không quét mọi tài khoản cho từng dòng).
  if (c.titleRules.some(r => named(r.levels))) return true;
  const places = new Map(c.titleRules.map(r => [r, positionsOf(user).filter(p => r.levels.some(l => !l.dept && l.titles.some(t => norm(t) === norm(p.jobTitle)))).map(p => p.dept)]).filter(([, depts]) => depts.length)), near = new Set([...places.values()].flat());
  if (near.size && ctx.users.some(u => near.has(u.dept) && places.get(ruleOf(u, c).title)?.includes(u.dept))) return true;
  const mine = [user.dept, ...(user.secondaryPositions || []).map(p => p?.dept)].filter(d => d && (ctx.ix.byDept.get(d) || []).some(x => isStore(x.user)));
  return named(c.storeLevels) || titled(c.storeLevels, mine);
}

// ----- Đơn nghỉ phép: bản gửi về trình duyệt -----
const codeIndexes = new WeakMap(); // hồ sơ theo mã nhân viên, dựng một lần cho mỗi danh sách
const personByCode = (code, employeeProfiles, ctx) => {
  if (!employeeProfiles) return null;
  if (!codeIndexes.has(employeeProfiles)) codeIndexes.set(employeeProfiles, new Map(employeeProfiles.map(p => [p.employeeCode, p.username])));
  return ctx.ix.byName.get(codeIndexes.get(employeeProfiles).get(code)) || null;
};
// Phiếu nộp trước khi có Quy Trình Duyệt (không có approval): quản lý ở bất kỳ bước nào trong quy trình, hoặc Nhân Sự, duyệt một lần là xong.
function oldAction(user, person, ctx) {
  if (!user || (person && person.username === user.username)) return null;
  return isHr(user) || planOf(person, ctx).steps.some(s => within(s.users, user)) ? { hr: true, final: true, managersDone: true } : null;
}
function leaveAction(user, item, appData, ctx = context(appData?.[CONFIG_KEY], appData?.users)) {
  const person = personByCode(item.employeeCode, appData?.employeeProfiles, ctx);
  if (item.approval) return actionFor(user, person, item.approval, ctx);
  return oldAction(user, person, ctx);
}
function viewLeave(item, user, appData, ctx = context(appData?.[CONFIG_KEY], appData?.users)) {
  const person = personByCode(item.employeeCode, appData?.employeeProfiles, ctx), base = { ...item, employeeName: person?.name || '', employeeDept: person?.dept || '' };
  if (item.status !== 'PENDING') return base;
  const act = leaveAction(user, item, appData, ctx), w = item.approval ? waiting(person, item.approval, ctx) : null;
  return { ...base, myAction: !act ? null : act.substitute ? 'SUBSTITUTE' : 'TURN', waitingStep: w?.step || null, waitingHr: !!w?.hr, waitingFor: w?.text || '', waitingUsernames: w?.usernames || [] };
}
// Được xem đơn vì đang phải duyệt hoặc đã duyệt đơn đó.
function canSeeLeave(user, item, appData, ctx) {
  if (!canOpenApprove(user)) return false;
  if ((item.approval?.log || []).some(x => x.by === user.username) || item.approverUsername === user.username) return true;
  return item.status === 'PENDING' && !!leaveAction(user, item, appData, ctx);
}

// ----- Cấu hình -----
function cleanMain(input) {
  const steps = {};
  for (const [k, label] of Object.entries(KINDS)) {
    const s = input?.steps?.[k];
    if (typeof s?.step1 !== 'boolean' || (k !== 'OVERTIME' && typeof s?.step2 !== 'boolean')) throw new HttpError(400, `${label}: thiếu thông tin bật/tắt`);
    if (k !== 'OVERTIME' && !s.step1 && !s.step2) throw new HttpError(400, `${label}: phải bật ít nhất một bước`);
    steps[k] = { step1: s.step1, step2: k === 'OVERTIME' ? true : s.step2 };
  }
  if (input?.longDays !== undefined && !longDaysOf(Number(input.longDays))) throw new HttpError(400, 'Số ngày nghỉ dài phải là số nguyên từ 1 đến 60');
  return { steps, hrSubstitute: input?.hrSubstitute !== false, ...(input?.longDays === undefined ? {} : { longDays: Number(input.longDays) }) };
}
function cleanRule(type, input, known, words = WORDS) {
  const need = (values, label, set) => {
    if (!values.length) throw new HttpError(400, `Vui lòng chọn ${label}`);
    if (values.length > MAX_PICK) throw new HttpError(400, `Chọn tối đa ${MAX_PICK} mục mỗi lần`);
    const bad = values.find(v => !set.has(v));
    if (bad) throw new HttpError(400, `"${bad.slice(0, 60)}" không còn trong danh sách, vui lòng tải lại trang`);
    return values;
  };
  const titleTarget = () => {
    const side = input?.side === 'STORE' ? 'STORE' : 'HO', depts = list(input?.depts), jobTitles = need(list(input?.jobTitles), 'chức danh cần cấu hình', known.titles);
    if (input?.onlyDepts || depts.length) need(depts, side === 'STORE' ? 'siêu thị áp dụng' : 'phòng áp dụng', side === 'STORE' ? known.stores : known.hoDepts);
    return { side, jobTitles, depts };
  };
  const target = type === 'PERSON' ? { people: need(list(input?.people), 'người cần cấu hình', known.usernames) } : type === 'DEPT' ? { depts: need(list(input?.depts), 'phòng hoặc siêu thị', known.depts) } : type === 'STORE' ? {} : type === 'LONG' && known.longLeave ? { side: input?.side === 'STORE' ? 'STORE' : 'HO' } : type === 'LONG_DEPT' && known.longLeave ? { depts: need(list(input?.depts), 'phòng hoặc siêu thị', known.depts) } : type === 'TITLE' && known.titleRules ? titleTarget() : null;
  if (!target) throw new HttpError(400, 'Loại cấu hình không hợp lệ');
  const raw = Array.isArray(input?.levels) ? input.levels : [];
  if (!raw.length) throw new HttpError(400, `Phải có ít nhất một ${words.needLevel}`);
  if (raw.length > MAX_LEVELS) throw new HttpError(400, `Tối đa ${MAX_LEVELS} ${words.levels}`);
  const levels = raw.map((l, i) => {
    const kpi = known.hrPick ? kpiPart(l) : {}; if (kpi.signer) return { id: String(l?.id || ''), titles: [], usernames: [], paper: true, signer: { name: kpi.signer.name.slice(0, 120), title: kpi.signer.title.slice(0, 120) } };
    const titles = list(l?.titles), usernames = list(l?.usernames);
    if (kpi.care && (!titles.length || usernames.length)) throw new HttpError(400, `${words.step} ${i + 1}: các siêu thị phụ trách phải chọn theo chức danh, ví dụ Giám đốc siêu thị, Cửa hàng trưởng`);
    if (!titles.length && !usernames.length) throw new HttpError(400, `${words.step} ${i + 1}: vui lòng chọn ${words.who}`);
    if (titles.length && usernames.length) throw new HttpError(400, `${words.step} ${i + 1}: chọn theo chức danh hoặc chọn người, không chọn cả hai`);
    const place = kpi.care ? {} : placeOf(l, titles); if (titles.length) need(titles, 'chức danh', known.titles); if (place.dept) need([place.dept], 'phòng của chức danh', known.hoDepts || known.depts);
    if (usernames.length) need(usernames, words.who, known.usernames);
    const both = target.people?.find(p => usernames.includes(p));
    if (both) throw new HttpError(400, `${words.step} ${i + 1}: ${known.nameOf(both)} ${words.selfError}`);
    return { id: String(l?.id || ''), titles, usernames, ...place, ...kpi };
  });
  // Quản lý chấm xong là khoá nhật ký, nên các siêu thị phụ trách phải đánh giá trước.
  const lastCare = levels.findLastIndex(l => l.care), early = levels.findIndex(l => !l.care && !l.paper); if (early >= 0 && early < lastCare) throw new HttpError(400, `${words.step} ${lastCare + 1}: các siêu thị phụ trách phải đánh giá trước, vui lòng xếp lên trên ${words.step.toLowerCase()} ${early + 1}`);
  if (!known.hrPick) return { ...target, levels };
  const { hr } = hrPart(input?.hr); if (!hr) return { ...target, levels }; // không chọn ai: theo quyền như trước
  if (hr.titles.length && hr.usernames.length) throw new HttpError(400, 'Nhân Sự: chọn theo chức danh hoặc chọn người, không chọn cả hai');
  if (hr.titles.length) { need(hr.titles, 'chức danh', known.titles); need([hr.dept].filter(Boolean), 'phòng của chức danh ở bước Nhân Sự', known.depts); } else hr.dept = '';
  if (hr.usernames.length) need(hr.usernames, 'người xác nhận ở bước Nhân Sự', known.usernames);
  const both = target.people?.find(p => hr.usernames.includes(p)); if (both) throw new HttpError(400, `Nhân Sự: ${known.nameOf(both)} ${words.selfError}`);
  return { ...target, levels, hr };
}
// Mỗi phòng/mỗi người chỉ nằm trong một dòng: lưu dòng mới thì tự rút khỏi dòng cũ, dòng cũ trống thì bỏ.
const longKey = (side) => (side === 'STORE' ? 'longSTORE' : 'longHO');
const RULE_KEYS = { LONG_DEPT: ['longRules', 'depts'], PERSON: ['personRules', 'people'], DEPT: ['deptRules', 'depts'], TITLE: ['titleRules', 'jobTitles'] };
function saveRule(config, type, input, id) {
  // Bước cũ của đúng dòng này giữ id, bước mới được cấp id mới.
  const before = type === 'STORE' ? config.storeLevels : type === 'LONG' ? config[longKey(input.side)] : config[RULE_KEYS[type][0]].find(r => r.id === id)?.levels || [], free = new Set(before.map(l => l.id));
  const rule = { ...input, levels: input.levels.map(l => ({ ...l, id: free.delete(l.id) ? l.id : crypto.randomBytes(5).toString('hex') })) };
  if (type === 'STORE') { const { storeHr, ...rest } = config; return { ...rest, storeLevels: rule.levels, ...(rule.hr ? { storeHr: rule.hr } : {}) }; }
  if (type === 'LONG') return { ...config, [longKey(input.side)]: rule.levels };
  const [key, field] = RULE_KEYS[type], rows = config[key];
  if (id && !rows.some(r => r.id === id)) throw new HttpError(409, 'Dòng này vừa bị xoá, vui lòng tải lại trang');
  // Một chức danh ở cùng một nơi chỉ nằm trong một dòng. Không tự rút như phòng và người, vì một dòng gồm nhiều chức danh và nhiều phòng.
  if (type === 'TITLE') for (const r of rows) {
    const t = r.id === id || r.side !== rule.side ? null : rule.jobTitles.find(x => r.jobTitles.some(y => norm(y) === norm(x))); if (!t) continue;
    const at = rule.depts.find(d => r.depts.includes(d)); if (at || !rule.depts.length && !r.depts.length) throw new HttpError(409, `Chức danh "${t}" ${at ? `ở ${at}` : 'cho mọi đơn vị'} đã có ở dòng khác, vui lòng sửa dòng đó`);
  }
  const taken = new Set(type === 'TITLE' ? [] : rule[field]), nextId = id || Math.max(0, ...rows.map(r => r.id)) + 1;
  const next = rows.map(r => (r.id === id ? { id, ...rule } : { ...r, [field]: r[field].filter(x => !taken.has(x)) })).filter(r => r[field].length);
  if (!id) next.push({ id: nextId, ...rule });
  if (next.length > MAX_RULES) throw new HttpError(400, `Tối đa ${MAX_RULES} dòng cấu hình`);
  return { ...config, [key]: next };
}
function removeRule(config, type, id, side) { if (type === 'LONG') return { ...config, [longKey(side)]: [] }; const [key] = RULE_KEYS[type]; return { ...config, [key]: config[key].filter(r => r.id !== id) }; }

// ----- Đổi tên danh mục, đổi/xoá tài khoản (lib/catalogRename.js) -----
const DELETED = '(đã xoá)'; // giữ chỗ người duyệt đã xoá tài khoản; không trùng tên đăng nhập nào, nên cấp lại tên cũ cho người mới không thừa kế quyền duyệt
const swap = (arr, from, to) => [...new Set((arr || []).flatMap(x => (x === from ? (to ? [to] : []) : [x])))];
// username: to rỗng = tài khoản đã xoá. Bước mất người duyệt cuối cùng vẫn giữ lại (DELETED) để hiện ở danh sách còn thiếu, không âm thầm bỏ bước.
// Đổi tên làm hai dòng chức danh trùng nhau: dòng sau đã bị dòng trước che hết thì bỏ chức danh đó ở dòng sau (dòng đó vốn không còn tác dụng), để màn hình vẫn lưu được.
function dropCovered(list) {
  const covers = (a, b) => a.side === b.side && (a.depts.length ? b.depts.length > 0 && b.depts.every(d => a.depts.includes(d)) : !b.depts.length);
  return list.map((r, i) => ({ ...r, jobTitles: r.jobTitles.filter(t => !list.slice(0, i).some(p => covers(p, r) && p.jobTitles.some(x => norm(x) === norm(t)))) })).filter(r => r.jobTitles.length);
}
// side (HO|STORE): đổi tên ở danh mục chức danh của khối nào thì chỉ dòng theo chức danh của khối đó đổi theo, vì hai khối có thể trùng tên chức danh.
function renameInConfig(saved, field, from, to, side) {
  if (!saved) return saved;
  const c = resolveConfig(saved), byTitle = (arr) => [...new Set(arr.map(t => (norm(t) === norm(from) ? to : t)))];
  const level = (l) => (field === 'jobTitle' && side === 'STORE' && l.dept ? l /* phòng được chọn luôn thuộc khối văn phòng */ : field === 'jobTitle' ? { ...l, titles: byTitle(l.titles) } : field === 'username' ? { ...l, usernames: to || l.usernames.length + l.titles.length > 1 ? swap(l.usernames, from, to) : swap(l.usernames, from, DELETED) } : field === 'dept' && l.dept === from ? { ...l, dept: to || from } : l); // phòng đã xoá: giữ tên để báo thiếu người, không âm thầm thành "cùng phòng"
  const hrOf = (x) => (x ? { ...(field === 'dept' ? x : level(x)), dept: field === 'dept' && x.dept === from ? to || '' : x.dept } : x);
  const rows = (list, f, key, keepEmpty) => list.map(r => ({ ...r, ...(field === key ? { [f]: swap(r[f], from, to) } : {}), levels: r.levels.map(level), ...(r.hr ? { hr: hrOf(r.hr) } : {}) })).filter(r => keepEmpty || r[f].length);
  return { ...saved, ...c, storeLevels: c.storeLevels.map(level), ...(c.storeHr ? { storeHr: hrOf(c.storeHr) } : {}), deptRules: rows(c.deptRules, 'depts', 'dept'),
    // Dòng chỉ áp dụng ở vài phòng mà các phòng đó đều đã xoá thì bỏ dòng, không để thành áp dụng cho mọi phòng.
    titleRules: dropCovered(rows(c.titleRules, 'depts', 'dept', true).map(r => (field === 'jobTitle' && (!side || r.side === side) ? { ...r, jobTitles: byTitle(r.jobTitles) } : r)).filter(r => r.depts.length || !c.titleRules.find(x => x.id === r.id).depts.length)),
    personRules: rows(c.personRules, 'people', 'username'), longHO: c.longHO.map(level), longSTORE: c.longSTORE.map(level), longRules: rows(c.longRules, 'depts', 'dept') };
}

module.exports = { careWhy, MAX_PICK, oldAction, swapManagers, swapApprovers, personByCode, CONFIG_KEY, KINDS, WORDS, DEFAULT_CONFIG, MAX_LEVELS, resolveConfig, context, planOf, longLevels, ruleOf, titleRuleOf, peopleByTitleRule, RULE_KEYS, holders, levelHolders, atPlace, hrUsers, newApproval, where, actionFor, waiting, passStep, isApprover, isHr, canOpenApprove, leaveAction, viewLeave, canSeeLeave, cleanMain, cleanRule, saveRule, removeRule, renameInConfig, norm, isStore };
