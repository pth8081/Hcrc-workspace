// routes/kpiReview.js — Nhân Sự > Đánh Giá KPI (v33.05). Mount tại /api/kpi-review. Quy tắc: lib/kpiReview.js ; người đánh giá: lib/kpiFlow.js ; Excel: lib/kpiReviewExcel.js.
//   Của tôi : GET /mine?month ; PUT /mine {month, rev, tasks, criteria} ; POST /mine/plan|submit|recall|opinion ; GET /mine/previous?month
//   Quản lý : GET /staff?month[&format=xlsx] ; GET /reviews/:id ; PUT /reviews/:id/score ; POST /reviews/:id/plan {action, reason} ; POST /reviews/:id/approve ; POST /reviews/:id/return {kind: MORE|REJECT, reason}
//   Nhật ký : GET /events?month&scope=me|staff ; POST /events {employeeCode, date, code, percent, note} ; DELETE /events/:id ; POST /events/:id/decide {ok, reason} | request-info {comment} | supplement {answer} (mã khen thưởng) ; GET /events/export?month ; POST /events/parse?month (file) ; POST /events/import {month, rows} (quy tắc: lib/kpiEvents.js)
//   Excel   : GET /template?month ; GET /reviews/:id/export ; POST /parse (một file) ; POST /import {month, employeeCode, rev, ...}
//   Kỳ KPI  : GET|POST /periods ; GET|PUT|DELETE /periods/:month/:block ; POST /periods/:month/:block/open|lock|reopen ; /periods/:month/:block/flow (ai đánh giá ai trong kỳ, giống /flow) ; /flow (người đánh giá chung). Quy tắc: lib/kpiPeriod.js
//   Báo cáo : GET /report?month&block&dept=..&code=..&grade[&format=xlsx] (lib/kpiReport.js) ; Điều chỉnh của Nhân Sự: gửi kèm approve {adjust}, hoặc POST /reviews/:id/adjust khi phiếu đã hoàn tất
//   Kỳ dài  : GET /period?year&part=H1|H2|YEAR&scope=me|direct|upper[&format=xlsx] ; Cấu hình: GET|PUT /config
// rev: số lần sửa của phiếu; bản trên màn hình cũ hơn thì báo 409, không ghi đè.
const express = require('express');
const rateLimit = require('express-rate-limit');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { requireApprovalGrant } = require('../lib/approvalAuth');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { withAppLock, getAllForCollection } = require('../lib/recordStore');
const eligibility = require('../lib/kpiEligibility');
const { insertSystemLog } = require('../lib/systemLogStore');
const { notifyUsers } = require('../lib/notifications');
const { sendCatchError } = require('../lib/errorResponse');
const { HttpError } = require('../lib/httpErrors');
const { buildMultiSheetWorkbook } = require('../lib/adminExport');
const { queryReviews, queryStatuses, queryUnits, getReview, insertReview, updateReview, queryEvents, getEvent, insertEvent, updateEvent, deleteEvent } = require('../lib/kpiReviewStore');
const { receiveUpload } = require('./objectCatalogImport');
const infoRequest = require('../lib/infoRequest');
const esign = require('../lib/esign');
const flow = require('../lib/attendanceFlow');
const kpiFlow = require('../lib/kpiFlow');
const gap = require('../lib/flowApproverGap');
const kpi = require('../lib/kpiReview');
const journal = require('../lib/kpiEvents');
const eventsFile = require('../lib/kpiEventsFile');
const configFile = require('../lib/kpiConfigFile');
const excel = require('../lib/kpiReviewExcel');
const period = require('../lib/kpiPeriod');
const report = require('../lib/kpiReport');
const care = require('../lib/kpiStoreCare');
const signedFile = require('../lib/kpiSignedFile');
const summary = require('./kpiSummary');
const summaryStore = require('../lib/kpiSummaryStore');
const { CONFIG_KEY: SUMMARY_KEY, involved: inSummary } = require('../lib/kpiSummary');
const { buildFlowRouter } = require('../lib/flowConfigRouter');

const router = express.Router();
const isHr = kpiFlow.isManager, canConfig = (u) => !!(u?.perms?.orgChartManage || u?.perms?.kpiFlowConfigManage || u?.perms?.kpiManage), isStaff = (u) => isHr(u) || canConfig(u), canReportAll = (u) => isHr(u) || !!u?.perms?.kpiReportView; // cùng quyền với Cấu Hình Đánh Giá KPI
router.use(requireAuth, blockIfMustChangePassword, async (req, res, next) => {
  try {
    if (!hasModuleAccessServer(req.freshUser, 'kpiReview')) return res.status(403).json({ error: 'Module Đánh Giá KPI đã bị khoá cho tài khoản của bạn' });
    const [config, careSaved] = await Promise.all([getAppDataValue(kpi.CONFIG_KEY), getAppDataValue(care.CONFIG_KEY)]); req.kpiConfig = kpi.resolveConfig(config); req.kpiCare = careSaved;
    if (!req.kpiConfig.open && !isStaff(req.freshUser) && !canReportAll(req.freshUser)) return res.status(403).json({ error: 'Nhân Sự chưa mở kỳ đánh giá KPI. Khi mở, bạn sẽ nhận thông báo và phiếu của bạn hiện ở đây.' });
    next();
  } catch (err) { sendCatchError(res, err, 'KPI'); }
});
const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { await gap.onError(req, err); sendCatchError(res, err, `${req.method} /api/kpi-review${label}`); } };
const exportLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `user:${req.freshUser.username}`, skip: (req) => req.query.format !== 'xlsx' && !req.path.endsWith('/export') && req.path !== '/template', message: { error: 'Bạn xuất file quá nhiều lần, vui lòng thử lại sau ít phút' } });
router.use(exportLimiter);
const now = () => new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const vnMonth = (m) => `${m.slice(5)}/${m.slice(0, 4)}`;
function readMonth(v) { const m = String(v || ''); if (!kpi.isMonth(m) || m > kpi.addMonths(thisMonth(), 3)) throw new HttpError(400, 'Tháng đánh giá không hợp lệ'); return m; }
function log(req, actionType, target, description) {
  insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'SYSTEM', actionType, targetObject: String(target), description: description.slice(0, 900), status: 'SUCCESS' }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (KPI):', e.message));
}
const notify = (usernames, title, message) => notifyUsers(usernames, 'KPI', title, message, '/kpiReview').catch(e => console.error('⛔ KPI: không gửi được thông báo —', e.message));

// ----- Người và cấp đánh giá -----
// Siêu thị phụ trách tính vào ngày cuối kỳ nhật ký của tháng; không có tháng thì tính hôm nay.
const flowContext = (req, saved, month) => kpiFlow.context(saved, req.allUsers, { saved: req.kpiCare, at: month && journal.rangeOf(month).to });
const gapText = (steps, plan) => { const no = plan?.steps.filter(s => s.care && plan.gaps.includes(s.no))[0]; return no ? `Cấp ${no.no}: ${flow.careWhy(no)}, nhân viên chưa gửi được phiếu` : `Cấp ${steps} chưa có ai đánh giá, nhân viên chưa gửi được phiếu`; };
async function loadContext(req, fresh = false) { // fresh: đọc lại ngày vào làm, hợp đồng ngay lúc này
  const [linkedProfiles, saved, periods] = await Promise.all([getAppDataValue('employeeProfiles'), getAppDataValue(kpiFlow.CONFIG_KEY), getAppDataValue(period.CONFIG_KEY)]), profiles = require('../lib/workIdentity').withAccounts(linkedProfiles, req.allUsers, 'kpiReview'), live = flowContext(req, saved), env = envs(req, period.listOf(periods), saved), needRule = [req.kpiConfig, ...period.listOf(periods)].some(x => x.eligibility?.enabled), joined = needRule || fresh ? await eligibility.loadIndex(profiles, getAllForCollection, fresh) : new Map(), byName = new Map((req.allUsers || []).map(u => [u.username, u])), people = new Map();
  for (const p of (profiles || []).filter(Boolean)) { const user = byName.get(p.username); if (p.employeeCode && user) people.set(p.employeeCode, { code: p.employeeCode, name: user.name || p.fullName || user.username, dept: user.dept || '', jobTitle: user.jobTitle || '', active: p.status === 'ACTIVE' && user.active !== false, user, block: period.blockOf(user), notLinked: p.notLinked ? (p.standIn ? 'NONE' : 'PROFILE') : '' }); }
  return { periods: period.listOf(periods), savedFlow: saved, live, env, joined, profiles: (profiles || []).filter(Boolean), waitOf: (month, p, r) => (eligibility.started(r) ? null : ((x) => (x.ok ? null : x))(eligibility.check(env(month, p, r).config.eligibility, joined.get(p.code), month))), units: unitsOnce(), people, mine: [...people.values()].filter(p => p.user.username === req.freshUser.username).sort((a, b) => b.active - a.active)[0] || null };
}
// Mỗi tháng, mỗi khối dùng người đánh giá, mẫu tiêu chuẩn và mốc xếp loại của đúng kỳ KPI đó; chưa có kỳ thì theo cấu hình chung, chỉ để xem.
// env(month, person, review) → { month, block, dept, out, period, ctx, config, closed }. out: tháng đó khối này có kỳ nhưng không áp dụng cho đơn vị của người này, coi như chưa có kỳ (mẫu và bảng mã vẫn theo kỳ của khối, để nhật ký dùng chung một bảng mã). Phiếu đã gửi giữ khối lúc gửi, dù sau đó người này chuyển nơi khác.
function envs(req, periods, saved) {
  const memo = new Map(), lives = new Map(), liveAt = (month) => { if (!lives.has(month)) lives.set(month, flowContext(req, saved, month)); return lives.get(month); };
  return (month, p, review) => {
    const block = review?.unit?.block || p?.block || 'HO', key = `${month}:${block}:${review?.unit?.block ? review.unit.dept : p?.dept}`; if (memo.has(key)) return memo.get(key);
    const row = period.find(periods, month, block), dept = review?.unit?.block ? review.unit.dept || '' : p?.dept, out = !!row && !period.covers(row, dept), own = out ? null : row, e = { month, block, dept, out: out ? row : null, period: own, ctx: own ? flowContext(req, own.flow, month) : liveAt(month), config: row?.forms ? kpi.resolveConfig({ ...req.kpiConfig, forms: row.forms, grades: row.grades, codes: row.codes || req.kpiConfig.codes, eligibility: row.eligibility || eligibility.OFF }) : req.kpiConfig, closed: own?.status !== 'OPEN' }; memo.set(key, e); return e;
  };
}
// Phiếu đã gửi vẫn do người đánh giá của đơn vị lúc gửi xử lý tiếp, dù nhân viên đã chuyển phòng, siêu thị hay chức danh. Trả lại phiếu thì theo đơn vị mới.
function asUnit(p, unit) {
  if (!unit?.block || !p.user || (unit.dept === p.dept && unit.jobTitle === p.jobTitle && unit.block === p.block)) return p;
  return { ...p, dept: unit.dept || '', jobTitle: unit.jobTitle || '', block: unit.block, user: { ...p.user, dept: unit.dept, jobTitle: unit.jobTitle, posType: unit.block === 'STORE' ? 'STORE' : 'HO', secondaryPositions: [] } };
}
const whoOf = (c, r) => asUnit(personOf(c, r.employeeCode), r.unit);
function unitsOnce() { const memo = new Map(), known = new Map(), read = (month) => { if (!memo.has(month)) memo.set(month, queryUnits(month).then(x => { known.set(month, x); return x; })); return memo.get(month); }; read.known = (month) => known.get(month); return read; }
// Đọc lại trạng thái kỳ ngay trước khi ghi: Nhân Sự có thể vừa khoá kỳ trong lúc thao tác này đang chạy.
async function assertStillOpen(e, onlyLocked, tx) { const now = period.find(await getAppDataValue(period.CONFIG_KEY, tx), e.month, e.block); if (!onlyLocked || (now?.status === 'LOCKED' && period.covers(now, e.dept))) period.assertOpen(e.month, e.block, now, e.dept); }
const assertOpen = (e) => period.assertOpen(e.month, e.block, e.out || e.period, e.dept);
const periodInfo = (e) => ({ month: e.month, block: e.block, blockName: period.BLOCKS[e.block], state: e.period?.status || 'NONE', planDue: e.period?.planDue || '', reviewDue: e.period?.reviewDue || '', out: e.out ? [e.dept || ''] : [], scope: e.period?.depts || null });
// Tình trạng kỳ của một khối đối với những người đang xem: out là các đơn vị của họ không nằm trong kỳ.
function periodInfoFor(c, month, block, people) {
  const info = periodInfo(c.env(month, { block })), row = c.env(month, { block }).period, own = [...new Set(people.filter(p => p.block === block).map(p => p.dept || ''))], out = row ? own.filter(d => !period.covers(row, d)).sort((a, b) => a.localeCompare(b, 'vi')) : [];
  return out.length && out.length === own.length ? { ...info, state: 'NONE', planDue: '', reviewDue: '', out } : { ...info, out };
}
// Phiếu trả về nhân viên thì theo đơn vị hiện tại; đơn vị đó không nằm trong kỳ, hoặc kỳ của khối mới chưa mở hay đã khoá, thì nhân viên sẽ không gửi lại được, nên chặn trước.
function assertHomeOpen(c, month, code) {
  const e = c.env(month, personOf(c, code)); if (!e.closed) return; const name = `kỳ KPI tháng ${vnMonth(month)}`;
  throw new HttpError(409, `Nhân viên đã chuyển sang ${e.dept || 'đơn vị khác'}, nơi ${e.out ? `chưa nằm trong ${name}` : `${name} ${e.period?.status === 'LOCKED' ? 'đã khoá' : 'chưa mở'}`}, nên phiếu trả về sẽ không gửi lại được. Nhân Sự ${e.out ? 'thêm đơn vị này vào kỳ' : 'mở kỳ đó'} trước`);
}
const outDraft = (c, month, p, r) => (c.env(month, p, r).out && (!r || r.status === 'DRAFT')) || !!c.waitOf(month, p, r); // ngoài phạm vi hoặc chưa đủ điều kiện vào KPI, và chưa gửi phiếu: không liệt kê, không đếm
function assertEligible(c, month, p, r) { const x = c.waitOf(month, p, r); if (x) throw new HttpError(409, `${p.name} chưa đủ điều kiện đánh giá KPI tháng ${vnMonth(month)}. ${x.why}`); }
const mustMe = (c) => { if (!c.mine) throw new HttpError(400, 'Tài khoản của bạn chưa gắn hồ sơ nhân viên, vui lòng báo Nhân Sự'); return c.mine; };
const personOf = (c, code) => c.people.get(code) || { code, name: code, dept: '', jobTitle: '', active: false, user: null, block: 'HO' };
const eventsOf = (code, month) => queryEvents({ ...journal.rangeOf(month), employeeCodes: [code] });
// Chấm điểm và ghi nhật ký của cùng một người chạy lần lượt; key cho biết người chấm đã xem đúng nhật ký mới nhất chưa.
const journalLock = (code, fn) => withAppLock(`kpi_journal:${code}`, fn), keyOf = (events) => events.map(e => `${e.id}${journal.statusOf(e)}`).join(',');
const netOf = (v) => (v.mgrTotal === null ? null : kpi.round1(Math.max(0, v.mgrTotal - (v.overflow || 0))));
// Phiếu riêng đã xong nhưng bảng tổng hợp của đơn vị còn chờ bản ký: KPI chưa kết thúc (v33.99). Đọc một lần cho mỗi yêu cầu. → tên đơn vị của bảng, hoặc ''.
const heldAt = async (req, month) => { const memo = (req.kpiHeld ||= new Map()); if (!memo.has(month)) memo.set(month, summaryStore.held({ from: month })); const held = await memo.get(month); return (r) => (r?.status === 'DONE' && held.get(`${month}|${r.employeeCode}`)) || ''; };
const lateText = (r, events) => kpi.lateEvents(r, events.filter(e => journal.statusOf(e) === 'OK')).map(e => `${journal.label(e)}: ${e.note}`);
const asHeld = (v, dept) => (dept ? { ...v, held: dept, stage: 'SIGN', stageText: kpi.STAGE.HELD, draftGrade: v.grade, grade: null, finalGrade: null } : v);
// Kèm nhật ký sự kiện của kỳ và điểm theo nhật ký của từng tiêu chuẩn.
async function show(req, c, review) {
  const p = whoOf(c, review), e = c.env(review.month, p, review), wait = c.waitOf(review.month, p, review), mine = careOnly(req, p, e.ctx, review), all = (await eventsOf(review.employeeCode, review.month)).map(review.scoredBy ? journal.settled : (e) => e), events = careEvents(req, mine, all), v = onlyStores(kpi.view(review, p, req.freshUser, e.ctx, e.config, e.closed || !!wait), mine); if (v.canFinalize || v.canReopen) { v.sheet = review.status === 'REVIEW' ? '' : (await summaryStore.holding(review.month, review.employeeCode))?.dept || ''; v.grades = e.config.grades; if (v.sheet) v.canFinalize = v.canReopen = false; } // đã vào bảng tổng hợp thì chốt ở bảng
  const effect = journal.effectOn(review.criteria, events), early = v.stage === 'SIGN' && !review.scoredBy && !mine ? kpi.round1(Math.max(0, effect.rows.reduce((s, x) => s + x.suggest, 0) - effect.overflow)) : null; if (early !== null) Object.assign(v, { draftScore: early, draftGrade: kpi.gradeOf(early, e.config), late: lateText(review, all), was: review.inkScore ?? null, pendingRewards: all.filter(x => journal.statusOf(x) === 'PENDING').length }); // in phiếu trình ký: điểm theo nhật ký
  if (!mine) v.sent = kpi.sentOf(review); return { ...asHeld(v, (await heldAt(req, review.month))(review)), careView: mine, stores: storeMarks(e.ctx, p, review, all).filter(x => !mine || mine.includes(x.store)), mgrNet: netOf(v), mgrGrade: kpi.gradeOf(netOf(v), e.config), period: { ...periodInfo(e), wait: wait?.why || '' }, person: card(p), steps: stepsOf(e.ctx, p, review), journal: { key: keyOf(events), events: events.map(p.user?.username === req.freshUser.username ? journal.ownView : journal.view), ...effect } };
}
// Người chỉ thay mặt siêu thị phụ trách: danh sách siêu thị của họ với nhân viên này, null là người xem được cả phiếu. Chỉ thấy nhật ký, nhận xét của siêu thị mình, không thấy điểm chung.
function careOnly(req, p, ctx, review) {
  const me = req.freshUser; if (!p.user || p.user.username === me.username || isHr(me) || kpiFlow.isHrOf(p.user, me, ctx) || kpi.levelOf(p, me, ctx) > 0) return null;
  const stores = kpiFlow.careStoresOf(p.user, me, ctx); if (stores.length) return stores; const log = review?.log || [];
  return log.some(l => l.by === me.username && !l.stores && l.action !== 'IMPORT') ? null : (([...s]) => (s.length ? s : null))(new Set(log.filter(l => l.by === me.username && l.stores).flatMap(l => l.stores)));
}
const careEvents = (req, stores, events) => (stores ? events.filter(e => stores.includes(e.store) || e.by === req.freshUser.username) : events);
const onlyStores = (v, stores) => (!stores ? v : { ...v, criteria: v.criteria.map(c => ({ ...c, mgr: null, mgrNote: '', hr: undefined })), log: v.log.filter(l => l.action === 'SUBMIT' || l.stores?.some(s => stores.includes(s))), mgrTotal: null, finalScore: null, finalGrade: null, draftGrade: null, inkScore: null, grade: null, adjust: [], adjustText: '', opinion: '', outside: [] });
// Kết quả của từng siêu thị phụ trách: [{ store, state: DONE | NOW | '' | OLD (thôi phụ trách trong kỳ, nhật ký đã ghi vẫn tính điểm), names, at, comment, hash, by, net, notes }]. Siêu thị đã đánh giá lấy theo lịch sử phiếu.
function storeMarks(ctx, p, review, events) {
  const log = review?.log || [], got = new Map(), next = review?.status === 'REVIEW' ? kpi.nextOf(review, p, ctx) : null; for (const l of log.slice(log.map(l => l.action).lastIndexOf('SUBMIT') + 1)) if (review.status !== 'DRAFT' && l.action === 'STORE') for (const s of l.stores) got.set(s, l);
  const ended = ['DONE', 'SIGN'].includes(review?.status), now = p.user && !ended ? flow.planOf(p.user, ctx).steps.filter(s => s.care).flatMap(s => s.parts) : [], names = new Map(now.map(x => [x.store, x.users.map(u => u.name || u.username).join(', ')]));
  const main = [...new Set([...names.keys(), ...got.keys()])].filter(s => names.has(s) || ended || next), old = [...new Set(events.filter(e => e.store && journal.statusOf(e) === 'OK').map(e => e.store))].filter(s => !main.includes(s));
  return [...main, ...old].map(store => {
    const l = got.get(store), own = events.filter(e => e.store === store && journal.statusOf(e) === 'OK');
    return { store, state: old.includes(store) ? 'OLD' : l ? 'DONE' : next?.pending?.some(x => x.store === store) ? 'NOW' : '', names: l ? l.name : names.get(store) || '', by: l?.by || '', at: l?.at || '', hash: l?.hash || '', comment: l?.comment || '', net: kpi.round1(own.reduce((s, e) => s + journal.view(e).sign * e.percent, 0)), notes: own.map(e => `${journal.label(e)}: ${e.note}`) };
  });
}
const card = (p) => ({ code: p.code, name: p.name, dept: p.dept, jobTitle: p.jobTitle });
// Các cấp để hiện tiến độ: đã qua, đang chờ, chưa tới.
// Cấp đã qua ghi tên người đã thực sự đánh giá theo lịch sử phiếu, không phải người đang giữ chức danh đó hôm nay.
function stepsOf(ctx, p, review) {
  const was = (s) => review?.status === 'REVIEW' && (review.passed || []).includes(s.id), plan = flow.planOf(p.user, ctx).steps, steps = plan.filter(s => !s.care && !s.paper && (s.users.length || was(s))), next = review?.status === 'REVIEW' ? kpi.nextOf(review, p, ctx) : null, done = ['DONE', 'SIGN'].includes(review?.status);
  const log = review?.log || [], signed = log.slice(log.map(l => l.action).lastIndexOf('SUBMIT') + 1).filter(l => l.action === 'APPROVE'), byLevel = signed.filter(l => l.level), hr = signed.findLast(l => !l.level || l.sendTo === 'BOTH'), label = (i, n) => (i ? `Quản lý cấp trên${n > 2 ? ` ${i}` : ''}` : 'Quản lý trực tiếp');
  // Phiếu hoàn tất: chỉ kể những cấp đã đánh giá thật, dù sau đó quy trình thêm bớt cấp.
  const list = done && byLevel.length ? byLevel.map((l, i) => ({ label: label(i, byLevel.length), names: l.name, state: 'DONE' })) : steps.map((s, i) => { const passed = done || was(s), who = passed && (byLevel.findLast(l => l.passed?.includes(s.id)) || byLevel.findLast(l => !l.passed && l.level <= s.no)); /* một người giữ hai cấp thì duyệt một lần cho cả hai */ return { label: label(i, steps.length), names: who ? who.name : s.users.map(u => u.name || u.username).join(', '), state: passed ? 'DONE' : next?.id === s.id ? 'NOW' : '' }; });
  // Siêu thị phụ trách và cấp ký bên ngoài chen vào đúng thứ tự trong quy trình; phiếu hoàn tất lấy theo lịch sử.
  const marks = storeMarks(ctx, p, review, []), cares = marks.length ? { label: 'Các siêu thị phụ trách', names: `${marks.filter(m => m.state === 'DONE').length}/${marks.length}`, state: done || marks.every(m => m.state === 'DONE') ? 'DONE' : next?.care ? 'NOW' : '' } : null, outside = done ? review.outside || [] : plan.filter(s => s.paper), before = (no) => steps.filter(s => s.no < no).length, careStep = plan.find(s => s.care);
  const extra = [...(cares ? [[careStep && !done ? before(careStep.no) : log.findIndex(l => l.action === 'STORE') < log.findIndex(l => l.action === 'APPROVE' && l.level) || !byLevel.length ? 0 : list.length, cares]] : []), ...outside.map(s => [Math.min(before(s.no), list.length), { label: [...new Set(s.signers.map(x => x.title).filter(Boolean))].join(', ') || 'Cấp trên', names: `${s.signers.map(x => x.name).join(' hoặc ')}${s.signers.length ? ', ' : ''}ký bên ngoài`, state: s.signed ? 'DONE' : 'PAPER' }])];
  const hrStep = { label: 'Nhân Sự', names: (done && hr?.name) || kpi.hrNames(p, ctx), state: review?.status === 'SIGN' ? 'NOW' : done ? 'DONE' : next?.hr ? 'NOW' : '' };
  for (const [at, x] of extra.sort((a, b) => b[0] - a[0])) list.splice(at, 0, x);
  return [...list, hrStep];
}
const checkRev = (review, rev) => { if (Number(rev) !== review.rev) throw new HttpError(409, 'Phiếu này vừa được sửa ở nơi khác, vui lòng tải lại trang rồi làm tiếp'); };
const bump = (r) => ({ ...r, rev: (r.rev || 0) + 1, updatedAt: now() });

// ===== Của tôi =====
router.get('/mine', wrap('/mine', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), seen = await rolesOf(req, c, month), hrStaff = isHr(req.freshUser), tabs = { manages: seen[0] || seen[1], mgr: seen[0] || seen[2], careOnly: seen[2] && !seen[0], care: seen[2], summary: hrStaff || canReportAll(req.freshUser) || inSummary(await getAppDataValue(SUMMARY_KEY), req.freshUser), summaryConfig: canConfig(req.freshUser), hrConfirm: seen[1], hrStaff, config: isStaff(req.freshUser), periods: isStaff(req.freshUser), reportAll: canReportAll(req.freshUser), today: today(), journalMonth: journal.monthOf(today()) }; if (!c.mine) return res.json({ month, noProfile: true, why: eligibility.whyMissing(req.freshUser, c.profiles.find(p => p?.username === req.freshUser.username)), ...tabs });
  const saved = (await queryReviews({ from: month, employeeCodes: [c.mine.code] }))[0];
  // Chưa có phiếu: gửi bản trống theo mẫu, chưa ghi gì vào CSDL.
  const e = c.env(month, c.mine, saved), review = kpi.syncForm(saved || kpi.newReview(c.mine, month, e.config), c.mine, e.config); res.json({ month, ...tabs, review: { ...await show(req, c, review), isNew: !saved } });
}));
router.get('/mine/previous', wrap('/mine/previous', async (req, res) => {
  const month = readMonth(req.query.month), me = mustMe(await loadContext(req)), last = (await queryReviews({ from: kpi.addMonths(month, -12), to: kpi.addMonths(month, -1), employeeCodes: [me.code] })).sort((a, b) => b.month.localeCompare(a.month)).find(r => r.tasks.length);
  if (!last) throw new HttpError(404, 'Không có phiếu nào trong 12 tháng trước'); res.json({ month: last.month, tasks: last.tasks.map(t => ({ ...t, due: '', result: '' })) });
}));
// Sửa phiếu của chính mình; chưa có thì tạo.
async function changeMine(req, c, month, fn) {
  const me = mustMe(c), saved = (await queryReviews({ from: month, employeeCodes: [me.code] }))[0], e = c.env(month, me, saved), run = (cur) => bump(fn(kpi.syncForm(cur, me, e.config), me, e)); assertOpen(e); assertEligible(c, month, me, saved);
  if (saved) return updateReview(saved.id, async (cur, tx) => { await assertStillOpen(e, false, tx); checkRev(cur, req.body?.rev); return run(cur); });
  const fresh = kpi.newReview(me, month, e.config); checkRev(fresh, req.body?.rev ?? 0); await assertStillOpen(e); return insertReview({ ...run(fresh), createdAt: now() });
}
router.put('/mine', wrap('/mine', async (req, res) => { const month = readMonth(req.body?.month), c = await loadContext(req), r = await changeMine(req, c, month, (cur) => kpi.applyDraft(cur, req.body)); res.json({ review: await show(req, c, r) }); }));
// Có cấp không còn ai đánh giá, hoặc Nhân Sự được chọn không còn ai: chặn gửi.
async function kpiReady(label) { const resigned = gap.resignedOf(await getAppDataValue('employeeProfiles')); return (next, me, e) => { gap.assertReady(me.user, e.ctx, label, (m) => new HttpError(409, `${m} Bấm Lưu Nháp để giữ phần đã nhập.`), { kpi: true, resigned }); return next; }; }
router.post('/mine/submit', wrap('/mine/submit', async (req, res) => {
  const month = readMonth(req.body?.month), c = await loadContext(req), ready = await kpiReady('phiếu KPI'), r = await journalLock(mustMe(c).code, async () => { const events = await eventsOf(c.mine.code, month); return changeMine(req, c, month, (cur, me, e) => { const sent = ready(kpi.submit(kpi.applyDraft(cur, req.body), me, req.freshUser, e.ctx, now()), me, e); return kpi.markInk(sent, me, e.ctx, journal.effectOn(sent.criteria, events)); }); }), next = kpi.nextOf(r, c.mine, c.env(month, c.mine, r).ctx);
  notify(next.users.map(u => u.username), `${c.mine.name} đã gửi phiếu KPI tháng ${vnMonth(month)}`, kpi.stageOf(r, c.mine, c.env(month, c.mine, r).ctx) === 'SIGN' ? 'Phiếu này ký trên giấy. Có bản ký thì nhập lên rồi xác nhận' : 'Phiếu đang chờ bạn đánh giá'); log(req, 'KPI_SUBMIT', c.mine.code, `Gửi phiếu KPI tháng ${vnMonth(month)}`); res.json({ review: await show(req, c, r) });
}));
router.post('/mine/plan', wrap('/mine/plan', async (req, res) => {
  const month = readMonth(req.body?.month), c = await loadContext(req), ready = await kpiReady('kế hoạch KPI'), r = await changeMine(req, c, month, (cur, me, e) => ready(kpi.sendPlan(kpi.applyDraft(cur, req.body), me, req.freshUser, e.ctx, now()), me, e));
  notify(kpi.planUsersOf(c.mine, c.env(month, c.mine, r).ctx).map(u => u.username), `${c.mine.name} đã gửi kế hoạch KPI tháng ${vnMonth(month)}`, 'Kế hoạch đang chờ bạn duyệt'); res.json({ review: await show(req, c, r) });
}));
router.post('/mine/recall', wrap('/mine/recall', async (req, res) => { const month = readMonth(req.body?.month), c = await loadContext(req), r = await changeMine(req, c, month, (cur, me) => { assertHomeOpen(c, month, me.code); return kpi.recall(cur, req.freshUser, now()); }); res.json({ review: await show(req, c, r) }); }));
router.post('/mine/opinion', wrap('/mine/opinion', async (req, res) => {
  const month = readMonth(req.body?.month), c = await loadContext(req), r = await changeMine(req, c, month, (cur) => { if (!cur.scoredBy) throw new HttpError(409, 'Quản lý chưa đánh giá xong, chưa ghi ý kiến được'); return { ...cur, opinion: kpi.text(req.body?.opinion, 2000) }; }); res.json({ review: await show(req, c, r) });
}));

// ===== Quản lý =====
// scope: direct = tôi là cấp đầu, upper = tôi là cấp sau, all = cả hai. Nhân Sự thấy mọi người ở direct và all; người được chọn xác nhận bước Nhân Sự thấy những người mình phụ trách ở all.
async function scopeOf(req, c, scope, month) {
  const units = await c.units(month); return [...c.people.values()].map(p => asUnit(p, units.get(p.code))).filter(p => p.active && inScope(req, c, p, scope, month)).sort(byDept);
}
const byDept = (a, b) => a.dept.localeCompare(b.dept, 'vi') || a.name.localeCompare(b.name, 'vi');
function inScope(req, c, p, scope, month) {
  // mg = tôi là quản lý ở một cấp nào đó; hr = tôi xác nhận bước Nhân Sự của người này (được chọn trong quy trình, hoặc theo quyền), Nhân Sự quản lý KPI thì thấy mọi người.
  const me = req.freshUser, hr = isHr(me); if (!p.user) return hr; if (p.user.username === me.username) return false; const { ctx } = c.env(month, p), l = kpi.levelOf(p, me, ctx);
  const cared = () => kpiFlow.careStoresOf(p.user, me, ctx).length > 0; if (scope === 'care') return cared(); if (scope === 'mgj') return l > 0 || cared(); // care: tôi thay mặt một siêu thị người này phụ trách ; mgj: cộng cả quản lý
  if (scope === 'mg') return l > 0; if (scope === 'mg1') return l === 1; if (scope === 'hr') return hr || kpiFlow.isHrOf(p.user, me, ctx);
  return scope === 'direct' ? l === 1 || hr : scope === 'upper' ? l > 1 : l > 0 || hr || kpiFlow.isHrOf(p.user, me, ctx) || (scope === 'any' && cared());
}
// Người không có trong danh sách KPI vì hồ sơ hoặc tài khoản: [{ code, name, dept, jobTitle, block, user, why }]. Đã nghỉ việc và tài khoản đã khoá thì không kể.
function outsiders(req, c) {
  const out = [], byUser = new Map(), names = new Map((req.allUsers || []).map(u => [u.username, u])); for (const p of c.profiles) if (p?.username) byUser.set(p.username, byUser.get(p.username)?.status === 'ACTIVE' ? byUser.get(p.username) : p);
  const add = (user, p) => out.push({ code: p?.employeeCode || '', name: user?.name || p?.fullName || user?.username || p?.employeeCode || '(chưa có tên)', dept: user?.dept || p?.dept || '', jobTitle: user?.jobTitle || p?.jobTitle || '', block: user ? period.blockOf(user) : '', active: false, user: user || null, why: eligibility.whyMissing(user, p) });
  for (const u of req.allUsers || []) if (u.active !== false && eligibility.whyMissing(u, byUser.get(u.username))) add(u, byUser.get(u.username));
  for (const p of c.profiles) if (p?.status === 'ACTIVE') { const u = names.get(p.username); if (!u || (u.active === false && byUser.get(p.username) === p)) add(u, p); }
  return out.sort(byDept);
}
// Người mình đánh giá mà tháng này chưa vào danh sách KPI, kèm lý do.
const waitingOf = (req, c, month, staff, have, view) => [...staff.filter(p => !c.env(month, p, have.get(p.code)).out).flatMap(p => { const x = c.waitOf(month, p, have.get(p.code)); return x ? [{ ...card(p), why: x.why }] : []; }), ...outsiders(req, c).filter(p => p.user && !c.env(month, p).out && inScope(req, c, p, view, month)).map(p => ({ ...card(p), why: p.why }))];
// Có là quản lý đánh giá, là Nhân Sự xác nhận của ai không: xét tháng đang xem, tháng trước và mọi kỳ đang mở. → [mg, hr]
// Loại nhanh trước: quy trình của tháng nào không nhắc tới tài khoản hay chức danh (kể cả kiêm nhiệm) của người này thì không phải quét từng nhân viên. Đa số nhân viên dừng ngay ở đây.
const ROLE_KEYS = ['mg', 'hr', 'care'];
function namedIn(ctx, me) {
  const c = ctx.config, rows = [...c.deptRules, ...c.titleRules, ...c.personRules], levels = [...c.storeLevels, ...rows.flatMap(r => r.levels)], mine = new Set([me.jobTitle, ...(me.secondaryPositions || []).map(p => p?.jobTitle)].filter(Boolean).map(flow.norm)), hit = (l) => !!l && (l.usernames.includes(me.username) || l.titles.some(t => mine.has(flow.norm(t))));
  return [levels.some(l => !l.care && !l.paper && hit(l)), [c.storeHr, ...rows.map(r => r.hr)].some(hit), levels.some(l => l.care && hit(l)) || (levels.some(l => l.care) && ctx.isStandIn(me.username))];
}
async function rolesOf(req, c, month) {
  const me = req.freshUser, months = [...new Set([month, kpi.addMonths(month, -1), ...c.periods.filter(p => p.status === 'OPEN').map(p => p.month)])], found = [false, isHr(me) && [...c.people.values()].some(p => p.active && p.user.username !== me.username), false], memo = new Map(), named = (ctx) => { if (!memo.has(ctx)) memo.set(ctx, namedIn(ctx, me)); return memo.get(ctx); };
  for (const m of months) {
    const hits = [c.live, ...Object.keys(period.BLOCKS).map(block => c.env(m, { block }).ctx)].map(named), look = ROLE_KEYS.map((_, i) => !found[i] && hits.some(h => h[i])); if (!look.some(Boolean)) continue;
    const units = await c.units(m); for (const x of c.people.values()) { if (!x.active) continue; const p = asUnit(x, units.get(x.code)); ROLE_KEYS.forEach((s, i) => { if (look[i] && !found[i] && inScope(req, c, p, s, m)) { found[i] = true; look[i] = false; } }); if (!look.some(Boolean)) break; }
  }
  return found;
}
async function sendXlsx(res, name, wb) { res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`); await wb.xlsx.write(res); res.end(); }
const table = (sheetName, columns, rows) => buildMultiSheetWorkbook([{ sheetName, columns: columns.map(([header, key, width = 14]) => ({ header, key, width })), rows }]);
router.get('/staff', wrap('/staff', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), view = ['mg', 'hr'].includes(req.query.view) ? req.query.view : 'all', staff = await scopeOf(req, c, view, month), have = new Map((await queryReviews({ from: month, employeeCodes: staff.map(p => p.code) })).map(r => [r.employeeCode, r]));
  // Chưa có phiếu mà kỳ không áp dụng cho đơn vị thì không liệt kê, tránh bị hiểu là chưa làm.
  // Phiếu chờ quản lý chấm: tính sẵn điểm theo nhật ký để xem và xác nhận được ngay ở danh sách.
  const open = staff.filter(p => { const r = have.get(p.code); return r?.status === 'REVIEW' && !r.scoredBy; }).map(p => p.code), evs = new Map(); if (open.length && view !== 'all') for (const e of await queryEvents({ ...journal.rangeOf(month), employeeCodes: open })) evs.set(e.employeeCode, [...(evs.get(e.employeeCode) || []), e]);
  const heldBy = await heldAt(req, month), rows = staff.filter(p => !outDraft(c, month, p, have.get(p.code))).map(p => {
    const r = have.get(p.code), e = c.env(month, p, r), v = r && asHeld(kpi.view(r, p, req.freshUser, e.ctx, e.config, e.closed), heldBy(r)), stage = v?.stage || kpi.stageOf(r, p, e.ctx), own = evs.get(p.code) || [], eff = r?.status === 'REVIEW' && !r.scoredBy && view !== 'all' ? journal.effectOn(r.criteria, own) : null, wait = eff ? own.filter(x => journal.statusOf(x) === 'PENDING').length : 0;
    return { ...card(p), block: e.block, id: r?.id || null, rev: r?.rev ?? 0, journalKey: eff ? keyOf(own) : '', sendTo: v?.turn?.sendTo || '', suggest: eff ? kpi.round1(Math.max(0, eff.rows.reduce((s, x) => s + x.suggest, 0) - eff.overflow)) : null, hold: wait ? `Còn ${wait} mã khen thưởng chờ duyệt` : '', stage, stageText: v?.stageText || kpi.STAGE[stage], waitingFor: v?.waitingFor || '', myTurn: view === 'hr' ? !!v?.turn?.hr || (!!v?.canDecidePlan && !kpiFlow.evaluatorsOf(p.user, e.ctx).length) : view === 'mg' ? (!!v?.turn && !v.turn.hr && !v.turn.care) || !!v?.canDecidePlan : !!v?.turn || !!v?.canDecidePlan, mine: view === 'hr' && !!v?.turn && !v.turn.hr && !v.turn.care, mgrTotal: r?.scoredBy ? netOf(v) : null, hrAdjust: kpi.round1((r?.adjust || []).reduce((s, a) => s + a.percent, 0)), planStatus: r?.plan?.status || null, tasks: r?.tasks.length || 0, selfTotal: r && r.status !== 'DRAFT' ? v.selfTotal : null, score: r?.finalScore ?? null, grade: v?.finalGrade || null };
  });
  if (req.query.format === 'xlsx') return sendXlsx(res, `KPI_${month}`, table('KPI', [['Mã NV', 'code'], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], ['Chức Danh', 'jobTitle', 24], ['Số Công Việc', 'tasks'], ['Tự Đánh Giá (%)', 'selfTotal', 16], ...(view === 'hr' ? [['Quản Lý Đánh Giá (%)', 'mgrTotal', 18], ['Nhân Sự Trừ, Cộng (%)', 'hrAdjust', 18]] : []), ['Điểm Cuối (%)', 'score'], ['Xếp Loại', 'grade'], ['Trạng Thái', 'stageText', 24], ['Đang Chờ', 'waitingFor', 30]], rows));
  res.json({ month, rows, waiting: waitingOf(req, c, month, staff, have, view), periods: ['HO', 'STORE'].filter(b => staff.some(p => p.block === b)).map(b => periodInfoFor(c, month, b, staff)) });
}));
async function loadReview(req, c) {
  const r = await getReview(Number(req.params.id)); if (!r) throw new HttpError(404, 'Không tìm thấy phiếu KPI');
  const p = whoOf(c, r); if (!kpi.canView(r, p, req.freshUser, c.env(r.month, p, r).ctx)) throw new HttpError(403, 'Bạn không có quyền xem phiếu này'); return r;
}
router.get('/reviews/:id', wrap('/reviews/:id', async (req, res) => { const c = await loadContext(req); res.json({ review: await show(req, c, await loadReview(req, c)) }); }));
router.get('/reviews/:id/export', wrap('/reviews/:id/export', async (req, res) => { const c = await loadContext(req), r = await loadReview(req, c), p = whoOf(c, r); await sendXlsx(res, `KPI_${r.employeeCode.replace(/[^\w-]/g, '')}_${r.month}`, excel.buildWorkbook(await show(req, c, r), p)); }));
// before: việc cần xong trước khi ghi phiếu (lưu file), chạy sau khi đã kiểm hết.
async function changeReview(req, fn, c, before) {
  c ||= await loadContext(req); const seen = await loadReview(req, c); if (['DONE', 'SIGN'].includes(seen.status)) await summary.assertFree(seen.month, seen.employeeCode); const r = await updateReview(Number(req.params.id), async (cur, tx) => { const p = whoOf(c, cur), e = c.env(cur.month, p, cur); await assertStillOpen(e, false, tx); checkRev(cur, req.body?.rev); const next = bump(fn(cur, p, e, c)); if (before) await before(); return next; }); return { c, r, p: whoOf(c, r) };
}
router.put('/reviews/:id/score', wrap('/reviews/:id/score', async (req, res) => { const { c, r } = await changeReview(req, (cur, p, x) => kpi.saveManagerScores(cur, p, req.freshUser, x.ctx, req.body?.criteria)); res.json({ review: await show(req, c, r) }); }));
router.post('/reviews/:id/plan', requireApprovalGrant(q => q.body?.action === 'OK'), wrap('/reviews/:id/plan', async (req, res) => {
  const action = String(req.body?.action || ''), ok = action === 'OK', { c, r, p } = await changeReview(req, (cur, who, x) => kpi.decidePlan(cur, who, req.freshUser, x.ctx, action, req.body?.reason, now())), did = { OK: 'đã được duyệt', RETURN: 'cần bổ sung', REJECT: 'bị từ chối' }[action];
  tellPlan(r, p, did);
  log(req, `KPI_PLAN_${action}`, r.employeeCode, `Kế hoạch KPI tháng ${vnMonth(r.month)} ${did}${ok ? '' : `: ${r.plan.comment}`}`); res.json({ review: await show(req, c, r) });
}));
const tellPlan = (r, p, did) => p.user && notify([p.user.username], `Kế hoạch KPI tháng ${vnMonth(r.month)} ${did}`, r.plan.status === 'OK' ? `${r.plan.name} đã duyệt` : `Lý do: ${r.plan.comment}`);
// Xác nhận một phiếu. ctx: dùng chung khi xác nhận nhiều phiếu. → { c, r, p, next: cấp kế tiếp, null là hoàn tất }
async function approveOne(req, ctx) {
  const seen = await getReview(Number(req.params.id)); let stage = ''; if (!seen) throw new HttpError(404, 'Không tìm thấy phiếu KPI');
  const { c, r, p } = await journalLock(seen.employeeCode, async () => {
    const events = await eventsOf(seen.employeeCode, seen.month);
    return changeReview(req, (cur, who, x) => {
      // Quy trình vừa đổi làm phiếu đi khác điều người bấm đã xem (ví dụ đang gửi Nhân Sự thành hoàn tất luôn): dừng lại, không xác nhận thay.
      const turn = kpi.turnOf(cur, who, req.freshUser, x.ctx); if (turn && req.body?.sendTo && req.body.sendTo !== turn.sendTo) throw new HttpError(409, 'Quy trình đánh giá vừa thay đổi, vui lòng tải lại rồi xác nhận');
      const care = !!turn?.care, seenEvents = careEvents(req, careOnly(req, who, x.ctx, cur), events); stage = care ? 'STORE' : '';
      if (!cur.scoredBy && turn && String(req.body?.journalKey ?? '') !== keyOf(seenEvents)) throw new HttpError(409, 'Nhật ký sự kiện vừa thay đổi, vui lòng bấm Danh Sách rồi mở lại phiếu để xem');
      const waiting = events.filter(e => journal.statusOf(e) === 'PENDING').length; if (!cur.scoredBy && !care && waiting) throw new HttpError(409, `Còn ${waiting} mã khen thưởng chờ phê duyệt, cần duyệt hoặc từ chối trước khi đánh giá`);
      const effect = journal.effectOn(cur.criteria, events); return kpi.markInk(kpi.approve(cur, who, req.freshUser, x.ctx, req.body, x.config, now(), effect), who, x.ctx, effect);
    }, ctx);
  }), next = r.status === 'REVIEW' ? kpi.nextOf(r, p, c.env(r.month, p, r).ctx) : null;
  if (stage) { const l = r.log.at(-1); log(req, 'KPI_STORE_APPROVE', r.employeeCode, `${l.stores.join(', ')} đánh giá xong phiếu KPI tháng ${vnMonth(r.month)}`); return { c, r, p, next, stage, quiet: !!next?.care }; } // còn siêu thị khác chưa đánh giá: họ đã được báo từ đầu
  if (!next && p.user) notify([p.user.username], `Phiếu KPI tháng ${vnMonth(r.month)} đã hoàn tất`, `Tổng điểm ${excel.pct(r.finalScore)}${r.grade ? `, xếp loại ${r.grade}` : ''}${r.adjust?.length ? `. Nhân Sự điều chỉnh: ${kpi.adjustText(r)}` : ''}`);
  if (!next && r.adjust?.length) tellManagers(req, r, p);
  log(req, 'KPI_APPROVE', r.employeeCode, `Đánh giá phiếu KPI tháng ${vnMonth(r.month)}: ${excel.pct(r.finalScore)}${r.adjust?.length ? `. Nhân Sự điều chỉnh: ${kpi.adjustText(r)}` : ''}`); return { c, r, p, next };
}
router.post('/reviews/:id/approve', requireApprovalGrant(), wrap('/reviews/:id/approve', async (req, res) => {
  const { c, r, p, next, quiet } = await approveOne(req); if (next && !quiet) notify(next.users.map(u => u.username), next.hr ? `Phiếu KPI tháng ${vnMonth(r.month)} của ${p.name} chờ Nhân Sự xác nhận` : `Phiếu KPI tháng ${vnMonth(r.month)} của ${p.name} chờ bạn đánh giá`, next.hr ? (kpi.stageOf(r, p, c.env(r.month, p, r).ctx) === 'SIGN' ? 'Phiếu này ký trên giấy. Có bản ký thì nhập lên rồi xác nhận' : 'Các cấp quản lý đã đánh giá xong') : 'Cấp trước đã đánh giá xong'); res.json({ review: await show(req, c, r) });
}));
// Xác nhận nhiều phiếu ngay ở danh sách (v33.63), không trừ cộng gì thêm. Mỗi phiếu qua đúng các bước kiểm như khi mở từng phiếu; phiếu lỗi thì báo lại, các phiếu khác vẫn xong.
// items: [{ id, rev, journalKey, plan: true là duyệt kế hoạch }]. Một lần xác thực dùng cho cả lượt.
const MAX_BULK = 200;
router.post('/reviews-bulk', requireApprovalGrant(), wrap('/reviews-bulk', async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : []; if (!items.length) throw new HttpError(400, 'Chưa chọn phiếu nào'); if (items.length > MAX_BULK) throw new HttpError(400, `Mỗi lần xác nhận tối đa ${MAX_BULK} phiếu`);
  const c = await loadContext(req), out = [], tell = new Map(), seen = new Set();
  for (const x of items) {
    const id = Number(x?.id), one = Object.assign(Object.create(req), { params: { id }, body: { rev: x?.rev, journalKey: x?.journalKey, sendTo: x?.sendTo } }); if (seen.has(id)) continue; seen.add(id);
    try {
      if (x?.plan === true) { const { r, p } = await changeReview(one, (cur, who, e) => kpi.decidePlan(cur, who, req.freshUser, e.ctx, 'OK', '', now()), c); tellPlan(r, p, 'đã được duyệt'); log(req, 'KPI_PLAN_OK', r.employeeCode, `Kế hoạch KPI tháng ${vnMonth(r.month)} đã được duyệt (xác nhận nhiều phiếu)`); out.push({ id, name: p.name, result: 'PLAN' }); continue; }
      const { r, p, next, stage, quiet } = await approveOne(one, c); out.push({ id, name: p.name, result: stage || (next ? (next.hr ? 'HR' : 'LEVEL') : 'DONE') });
      if (next && !quiet) for (const u of next.users) { const k = `${u.username}|${next.hr ? 1 : 0}|${r.month}`; tell.set(k, [...(tell.get(k) || []), p.name]); }
    } catch (err) { if (!(err instanceof HttpError)) console.error('⛔ KPI: lỗi xác nhận nhiều phiếu —', err); const r = await getReview(id).catch(() => null); out.push({ id, name: r && kpi.canView(r, whoOf(c, r), req.freshUser, c.env(r.month, whoOf(c, r), r).ctx) ? whoOf(c, r).name : '', error: err instanceof HttpError ? err.message : 'Lỗi máy chủ, vui lòng thử lại' }); }
  }
  // Người nhận chỉ có một thông báo cho cả lượt.
  for (const [k, names] of tell) { const [u, hr, m] = k.split('|'); notify([u], `${names.length} phiếu KPI tháng ${vnMonth(m)} chờ ${hr === '1' ? 'Nhân Sự xác nhận' : 'bạn đánh giá'}`, `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` và ${names.length - 5} người khác` : ''}`); }
  res.json({ items: out });
}));
// Sửa phiếu đã hoàn tất không chạy chen với lập bảng tổng hợp cùng tháng.
async function freeze(req, fn) { const r = await getReview(Number(req.params.id)); return ['DONE', 'SIGN'].includes(r?.status) ? summary.lockMonth(r.month, fn) : fn(); }
// Báo cho các cấp đã đánh giá phiếu biết Nhân Sự vừa điều chỉnh gì.
const tellManagers = (req, r, p) => notify([...new Set(r.log.slice(r.log.map(l => l.action).lastIndexOf('SUBMIT') + 1).filter(l => l.action === 'APPROVE' && l.by !== req.freshUser.username).map(l => l.by))], `Nhân Sự điều chỉnh KPI tháng ${vnMonth(r.month)} của ${p.name}`, `${kpi.adjustText(r) || 'Bỏ hết điều chỉnh'}. Điểm cuối ${excel.pct(r.finalScore)}`);
router.post('/reviews/:id/adjust', requireApprovalGrant(), wrap('/reviews/:id/adjust', async (req, res) => {
  const { c, r, p } = await freeze(req, () => changeReview(req, (cur, who, x) => kpi.adjustDone(cur, who, req.freshUser, x.ctx, req.body?.adjust, x.config, now()))), what = kpi.adjustText(r) || 'Bỏ hết điều chỉnh';
  if (p.user) notify([p.user.username], `Nhân Sự điều chỉnh KPI tháng ${vnMonth(r.month)}`, `${what}. ${r.status === 'SIGN' ? 'Điểm tạm tính' : 'Điểm cuối'} ${excel.pct(r.finalScore)}${r.grade ? `, xếp loại ${r.grade}` : ''}`); tellManagers(req, r, p);
  log(req, 'KPI_ADJUST', r.employeeCode, `Điều chỉnh phiếu KPI tháng ${vnMonth(r.month)}: ${what}. Điểm cuối ${excel.pct(r.finalScore)}`); res.json({ review: await show(req, c, r) });
}));
router.post('/reviews/:id/return', wrap('/reviews/:id/return', async (req, res) => {
  const { c, r, p } = await freeze(req, () => changeReview(req, (cur, who, x, ctx) => { assertHomeOpen(ctx, cur.month, cur.employeeCode); return kpi.giveBack(cur, who, req.freshUser, x.ctx, String(req.body?.kind || ''), req.body?.reason, now()); })), why = r.log.at(-1).comment, did = r.returned.kind === 'REJECT' ? 'bị từ chối' : 'cần bổ sung';
  if (p.user) notify([p.user.username], `Phiếu KPI tháng ${vnMonth(r.month)} ${did}`, `Lý do: ${why}`); log(req, 'KPI_RETURN', r.employeeCode, `Phiếu KPI tháng ${vnMonth(r.month)} ${did}: ${why}`); res.json({ review: await show(req, c, r) });
}));

// ===== Siêu thị phụ trách đánh giá (v33.96) =====
// Nhân viên tôi thay mặt siêu thị đánh giá trong tháng, mỗi người kèm kết quả của đúng các siêu thị của tôi.
router.get('/care', wrap('/care', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), staff = await scopeOf(req, c, 'care', month), codes = staff.map(p => p.code), [reviews, events] = await Promise.all([queryReviews({ from: month, employeeCodes: codes }), queryEvents({ ...journal.rangeOf(month), employeeCodes: codes })]), have = new Map(reviews.map(r => [r.employeeCode, r]));
  const rows = staff.filter(p => !outDraft(c, month, p, have.get(p.code))).map(p => {
    const r = have.get(p.code), e = c.env(month, p, r), stores = kpiFlow.careStoresOf(p.user, req.freshUser, e.ctx), own = events.filter(x => x.employeeCode === p.code), turn = r && !e.closed ? kpi.turnOf(r, p, req.freshUser, e.ctx) : null, stage = kpi.stageOf(r, p, e.ctx), seen = careEvents(req, careOnly(req, p, e.ctx, r), own);
    return { ...card(p), block: e.block, id: r?.id || null, rev: r?.rev ?? 0, journalKey: keyOf(seen), sendTo: 'STORE', hold: '', stage, stageText: kpi.STAGE[stage], myTurn: !!turn?.care, selfTotal: r && r.status !== 'DRAFT' ? kpi.total(r.criteria, 'self') : null, stores: storeMarks(e.ctx, p, r || { status: 'NEW' }, own).filter(x => stores.includes(x.store)) };
  });
  res.json({ month, care: true, rows, periods: ['HO', 'STORE'].filter(b => staff.some(p => p.block === b)).map(b => periodInfoFor(c, month, b, staff)) });
}));

// ===== Ký giấy (v33.96, v33.99): phiếu có cấp ký trên giấy. Chờ ký: REVIEW đã tới bước Nhân Sự, hoặc SIGN đã mở lại ; DONE đã kết thúc =====
router.get('/outside', wrap('/outside', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), staff = await scopeOf(req, c, 'hr', month), by = new Map(staff.map(p => [p.code, p])), heldBy = await heldAt(req, month), within = new Map((await summaryStore.query(month, { allowMissing: true })).filter(x => x.status !== 'RETURNED').flatMap(x => x.rows.map(r => [r.code, x.dept])));
  const list = (await queryReviews({ from: month, employeeCodes: staff.map(p => p.code) })).map(r => { const p = asUnit(by.get(r.employeeCode), r.unit), e = c.env(month, p, r); return { r, p, e, v: asHeld(kpi.view(r, p, req.freshUser, e.ctx, e.config, e.closed), heldBy(r)) }; }).filter(({ v, r }) => (v.stage === 'SIGN' || r.status === 'DONE') && v.outside.length);
  const open = list.filter(({ r }) => !r.scoredBy).map(({ r }) => r.employeeCode), evs = new Map(); for (const x of open.length ? await queryEvents({ ...journal.rangeOf(month), employeeCodes: open }) : []) evs.set(x.employeeCode, [...(evs.get(x.employeeCode) || []), x]);
  const rows = list.map(({ r, p, e, v }) => {
    const sheet = within.get(r.employeeCode) || '', own = evs.get(r.employeeCode) || [], eff = r.scoredBy ? null : journal.effectOn(r.criteria, own), wait = eff ? own.filter(x => journal.statusOf(x) === 'PENDING').length : 0, hrScore = eff ? kpi.round1(Math.max(0, eff.rows.reduce((s, x) => s + x.suggest, 0) - eff.overflow)) : kpi.round1(r.finalScore - kpi.lastOf(r));
    return { ...card(p), id: r.id, rev: r.rev, journalKey: eff ? keyOf(own) : '', status: r.status, stage: v.stage, held: v.held || '', sheet, hold: wait ? `Còn ${wait} mã khen thưởng chờ duyệt` : '', late: eff ? lateText(r, own) : [], was: eff ? r.inkScore ?? null : null, sent: kpi.sentOf(r), selfTotal: v.selfTotal, score: eff ? hrScore : r.finalScore, hrScore, last: kpi.lastOf(r), grade: v.finalGrade, grades: e.config.grades, criteria: v.criteria.map((x, i) => ({ id: x.id, name: x.name, weight: x.weight, now: eff ? eff.rows[i].suggest : x.hr ?? x.mgr })), outside: v.outside, canMark: v.canMarkSigned, canFinalize: v.canFinalize && !sheet && !wait, canReopen: v.canReopen && !sheet };
  }).sort(byDept);
  res.json({ month, outside: true, rows });
}));
// Nhập bản ký và xác nhận: bước Nhân Sự của phiếu ký giấy. Ngày ký và file bắt buộc, trừ cộng theo ý kiến người ký, xong là kết thúc. Kiểm nhật ký như xác nhận thường.
router.post('/reviews/:id/finalize', uploadRateLimiter, requireApprovalGrant(), wrap('/reviews/:id/finalize', async (req, res) => {
  const file = await signedFile.receive(req, res), b = req.body || {}, seen = await getReview(Number(req.params.id)); if (!seen) throw new HttpError(404, 'Không tìm thấy phiếu KPI');
  const { c, r, p } = await journalLock(seen.employeeCode, () => freeze(req, async () => {
    const events = await eventsOf(seen.employeeCode, seen.month); return changeReview(req, (cur, who, x) => {
      if (kpi.canFinalize(cur, who, req.freshUser, x.ctx) && !cur.scoredBy) { if (String(b.journalKey ?? '') !== keyOf(events)) throw new HttpError(409, 'Nhật ký sự kiện vừa thay đổi, vui lòng tải lại trang để xem điểm mới'); const wait = events.filter(e => journal.statusOf(e) === 'PENDING').length; if (wait) throw new HttpError(409, `Còn ${wait} mã khen thưởng chờ phê duyệt, cần duyệt hoặc từ chối trước khi xác nhận`); }
      return kpi.finalize(cur, who, req.freshUser, x.ctx, { on: b.on, ...file.info, adjust: signedFile.jsonOf(b.adjust) }, x.config, today(), now(), journal.effectOn(cur.criteria, events));
    }, undefined, file.save);
  }));
  tellEnd(r, p); log(req, 'KPI_FINAL', r.employeeCode, `Nhập bản ký ngày ${excel.vn(r.ended.on)}, xác nhận hoàn tất phiếu KPI tháng ${vnMonth(r.month)}: ${excel.pct(r.finalScore)}${r.adjust?.length ? `. ${kpi.adjustText(r)}` : ''}`); res.json({ review: await show(req, c, r) });
}));
const tellEnd = (r, p) => p.user && notify([p.user.username], `KPI tháng ${vnMonth(r.month)} đã kết thúc`, `KPI cuối cùng ${excel.pct(r.finalScore)}${r.grade ? `, xếp loại ${r.grade}` : ''}${r.adjust?.some(kpi.isLast) ? `. Phê duyệt cuối: ${kpi.adjustText({ ...r, adjust: r.adjust.filter(kpi.isLast) })}` : ''}`);
// Chốt nhầm: về lại chờ bản ký. Cần kỳ còn mở vì đổi kết quả đã kết thúc.
router.post('/reviews/:id/reopen', requireApprovalGrant(), wrap('/reviews/:id/reopen', async (req, res) => {
  const { c, r, p } = await freeze(req, () => changeReview(req, (cur, who, x) => kpi.reopen(cur, who, req.freshUser, x.ctx, now()))); if (p.user) notify([p.user.username], `KPI tháng ${vnMonth(r.month)} được mở lại`, `Nhân Sự đang nhập lại bản ký. Điểm tạm tính ${excel.pct(r.finalScore)}`);
  log(req, 'KPI_REOPEN', r.employeeCode, `Mở lại bước chốt bản ký của phiếu KPI tháng ${vnMonth(r.month)}`); res.json({ review: await show(req, c, r) });
}));
// Chỉ cho phiếu hợp lệ trước 33.99. Ghi nhận đã có chữ ký giấy (kèm ngày ký, bản chụp nếu có) hoặc bỏ ghi nhận. Làm được cả khi kỳ đã khoá vì không đổi điểm.
router.post('/reviews/:id/signed', uploadRateLimiter, wrap('/reviews/:id/signed', async (req, res) => {
  const file = await signedFile.receive(req, res), c = await loadContext(req), b = req.body || {}, off = b.off === '1' || b.off === true; await loadReview(req, c);
  const r = await updateReview(Number(req.params.id), async (cur) => { const p = whoOf(c, cur); checkRev(cur, b.rev); const next = bump(kpi.markSigned(cur, p, req.freshUser, c.env(cur.month, p, cur).ctx, String(b.step || ''), off ? null : { on: b.on, ...file.info }, today(), now())); await file.save(); return next; });
  log(req, off ? 'KPI_UNSIGNED' : 'KPI_SIGNED', r.employeeCode, `${off ? 'Bỏ ghi nhận' : 'Ghi nhận'} chữ ký trên giấy của phiếu KPI tháng ${vnMonth(r.month)}${off ? '' : `, ngày ký ${excel.vn(String(b.on))}`}`); res.json({ ok: true });
}));
router.get('/reviews/:id/signed/:step', wrap('/reviews/:id/signed/:step', async (req, res) => { const c = await loadContext(req), r = await loadReview(req, c), p = whoOf(c, r); if (careOnly(req, p, c.env(r.month, p, r).ctx, r)) throw new HttpError(403, 'Bạn không có quyền xem bản đã ký'); signedFile.send(res, (r.outside || []).find(x => x.id === req.params.step)?.signed); }));
// In nhiều phiếu một lần: ids cách nhau dấu phẩy. Phiếu không có quyền xem thì báo lỗi cả lượt, không in thiếu âm thầm.
router.get('/reviews-print', wrap('/reviews-print', async (req, res) => {
  const ids = [...new Set(String(req.query.ids || '').split(',').map(Number).filter(Number.isSafeInteger))]; if (!ids.length) throw new HttpError(400, 'Chưa chọn phiếu nào'); if (ids.length > 50) throw new HttpError(400, 'Mỗi lần in tối đa 50 phiếu');
  const c = await loadContext(req), reviews = []; for (const id of ids) { const one = Object.assign(Object.create(req), { params: { id } }); reviews.push(await show(req, c, await loadReview(one, c))); } res.json({ reviews });
}));

// ===== Nhật ký sự kiện phát sinh =====
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Ghi được cho người mình đánh giá (mọi cấp) và Nhân Sự; quản lý đã chấm phiếu kỳ đó thì khoá, muốn sửa phải trả lại phiếu.
const codesFor = (c, month, p) => c.env(month, p).config.codes;
const groupsFor = (c, month, p) => kpi.groupsOf(kpi.formFor(c.env(month, p).config, p.jobTitle).criteria);
const isLockedReview = (r) => !!r?.scoredBy;
// Phiếu đang chờ ký giấy (v34.00): khoá nhật ký để điểm trên bản in và trên hệ thống luôn khớp. Mã khen thưởng đã ghi từ trước vẫn duyệt, từ chối, xoá được, vì còn mã chờ duyệt thì không xác nhận phiếu được.
const isInkWait = (c, r, month) => { if (r?.status !== 'REVIEW') return false; const p = whoOf(c, r); return kpi.stageOf(r, p, c.env(month, p, r).ctx) === 'SIGN'; };
const INK_LOCK = 'Phiếu KPI của người này đang chờ ký giấy nên nhật ký đã khoá. Muốn sửa nhật ký thì trả lại phiếu trước, hoặc Nhân Sự trừ, cộng lúc nhập bản ký';
const careDone = (r, stores) => r?.status === 'REVIEW' && stores.every(s => (r.passed || []).some(id => id.slice(id.indexOf('@') + 1) === s && id.includes('@')));
async function loadJournal(req, c, month, scope) {
  const staff = scope === 'me' ? [mustMe(c)] : await scopeOf(req, c, ['mg', 'mgj', 'hr'].includes(scope) ? scope : 'all', month), codes = staff.map(p => p.code), [events, reviews] = await Promise.all([queryEvents({ ...journal.rangeOf(month), employeeCodes: codes }), queryReviews({ from: month, employeeCodes: codes })]);
  const scored = new Set(reviews.filter(isLockedReview).map(r => r.employeeCode)), byCode = new Map(reviews.map(r => [r.employeeCode, r])), inked = new Set(reviews.filter(r => !isLockedReview(r) && isInkWait(c, r, month)).map(r => r.employeeCode)), locked = new Set([...scored, ...inked, ...staff.filter(p => c.env(month, p, byCode.get(p.code)).period?.status === 'LOCKED').map(p => p.code)]);
  // Người tôi chỉ thay mặt siêu thị đánh giá: chỉ thấy nhật ký của siêu thị mình, siêu thị mình đánh giá xong rồi thì khoá.
  const stores = new Map(); if (scope === 'mgj') for (const p of staff) { const r = byCode.get(p.code), who = asUnit(p, r?.unit), { ctx } = c.env(month, who, r), mine = careOnly(req, who, ctx, r); if (!mine) continue; stores.set(p.code, mine); if (careDone(r, mine)) locked.add(p.code); }
  // Quản lý, Nhân Sự đồng thời đánh giá thay siêu thị: các siêu thị còn ghi được.
  const asStore = new Map(); if (scope === 'mgj' || scope === 'hr') for (const p of staff) if (!stores.has(p.code)) { const r = byCode.get(p.code), who = asUnit(p, r?.unit), l = kpiFlow.careStoresOf(who.user, req.freshUser, c.env(month, who, r).ctx).filter(s => !careDone(r, [s])); if (l.length) asStore.set(p.code, l); }
  return { staff, stores, asStore, events: events.filter(e => !stores.has(e.employeeCode) || careEvents(req, stores.get(e.employeeCode), [e]).length).map(e => (scored.has(e.employeeCode) ? journal.settled(e) : e)), locked, inked: new Set([...inked].filter(code => c.env(month, staff.find(p => p.code === code), byCode.get(code)).period?.status !== 'LOCKED')) };
}
router.get('/events', wrap('/events', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), scope = ['me', 'mg', 'hr'].includes(req.query.scope) ? req.query.scope : 'staff'; if (scope === 'me' && !c.mine) return res.json({ month, noProfile: true });
  const { staff, events, locked, inked, stores, asStore } = await loadJournal(req, c, month, scope === 'mg' ? 'mgj' : scope);
  res.json({ month, days: journal.daysOf(month), today: today(), codes: Object.fromEntries(['HO', 'STORE'].map(b => [b, codesFor(c, month, { block: b })])), groups: journal.GROUPS, people: staff.map(p => ({ ...card(p), block: p.block, groups: groupsFor(c, month, p), locked: locked.has(p.code), ...(inked.has(p.code) ? { ink: true } : {}), ...(stores.has(p.code) ? { stores: stores.get(p.code) } : {}), ...(asStore.has(p.code) ? { asStore: asStore.get(p.code) } : {}) })), events: events.map(ev => (scope !== 'me' ? eventView(req, c, ev, locked.has(ev.employeeCode), inked.has(ev.employeeCode)) : journal.ownView(ev))) });
}));
router.get('/events/export', wrap('/events/export', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), { staff, events } = await loadJournal(req, c, month, String(req.query.scope || 'staff').replace('me', 'staff')); if (!staff.length) throw new HttpError(400, 'Bạn chưa quản lý nhân viên nào');
  await sendXlsx(res, `NKSK_${month}`, eventsFile.addListSheet(journal.buildWorkbook({ month, people: staff, events, manager: req.freshUser.name || req.freshUser.username, today: today(), codes: [...new Map(staff.flatMap(p => codesFor(c, month, p)).map(x => [x.code, x])).values()] }), { month, people: staff, events }));
}));
// Nhập File nhật ký: /events/parse đọc file và cho xem trước, /events/import kiểm lại từ đầu rồi mới ghi. Từng dòng độc lập, dòng lỗi được báo lại.
async function planEvents(req, c, month, rows, loose, data) {
  const { staff, events, locked, inked } = data || await loadJournal(req, c, month, 'staff'), people = new Map(staff.map(p => [p.code, p]));
  const items = eventsFile.plan(rows, { loose, month, today: today(), events, locked: (code) => (inked.has(code) ? INK_LOCK : locked.has(code)), groupsOf: (p) => groupsFor(c, month, p), codesOf: (p) => codesFor(c, month, p), find: (r) => { const p = r.code ? people.get(r.code) || staff.find(x => flow.norm(x.code) === flow.norm(r.code)) : null; if (p) return p; if (r.code) throw new HttpError(403, `Mã ${r.code.slice(0, 20)}: không có nhân viên này hoặc không thuộc quyền của bạn`); const same = staff.filter(x => flow.norm(x.name) === flow.norm(r.name)); if (same.length === 1) return same[0]; throw new HttpError(400, same.length ? `Có ${same.length} người tên ${r.name.slice(0, 60)}, vui lòng ghi Mã NV` : `Không tìm thấy nhân viên "${r.name.slice(0, 60)}" trong quyền của bạn`); },
    canChange: (ev) => (isHr(req.freshUser) || ev.by === req.freshUser.username ? '' : `Sự kiện do ${ev.byName || ev.by} ghi, chỉ người đó hoặc Nhân Sự mới sửa, xoá được`) });
  // Mã khen thưởng phải có người phê duyệt được, không thì nằm chờ mãi.
  for (const x of items) if (x.next && x.action !== 'SAME' && x.action !== 'ERROR' && journal.needsApproval(x.next)) { try { rewardApprovers(c, x.person, x.old?.by || req.freshUser.username, month); } catch (err) { x.action = 'ERROR'; x.error = err.message; } }
  return items;
}
const brief = (e) => (e ? { date: e.date, text: journal.label(e), note: e.note } : null), itemView = (x) => ({ line: x.line, action: x.action, error: x.error, person: x.person && card(x.person), old: brief(x.old), next: brief(x.next) });
router.post('/events/parse', uploadRateLimiter, async (req, res) => {
  const label = 'POST /api/kpi-review/events/parse', file = await receiveUpload(req, res, label); if (!file) return;
  if (file.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx)' });
  try {
    const month = readMonth(req.query.month), d = await eventsFile.parseFile(file.buffer); if (d.month && d.month !== month) throw new HttpError(400, `File là nhật ký tháng ${vnMonth(d.month)}, bạn đang xem tháng ${vnMonth(month)}. Hãy chọn đúng tháng rồi nhập lại`); if (!d.rows.length) throw new HttpError(400, 'File không có sự kiện nào');
    res.json({ month, kind: d.kind, rows: d.rows, items: (await planEvents(req, await loadContext(req), month, d.rows, d.kind === 'GRID')).map(itemView) });
  } catch (err) { sendCatchError(res, err, label); }
});
router.post('/events/import', wrap('/events/import', async (req, res) => {
  const month = readMonth(req.body?.month), rows = eventsFile.cleanRows(req.body?.rows), c = await loadContext(req), loose = req.body?.kind === 'GRID', data = await loadJournal(req, c, month, 'staff'), items = await planEvents(req, c, month, rows, loose, data), me = req.freshUser, name = me.name || me.username, tell = new Map();
  const by = new Map(); for (const x of items) if (['ADD', 'EDIT', 'DELETE'].includes(x.action)) by.set(x.person.code, [...(by.get(x.person.code) || []), x]);
  for (const [code, own] of by) {
    const p = own[0].person, seen = [], asks = new Set();
    await journalLock(code, async () => {
      // So lại với nhật ký mới nhất của người này: bấm Nhập hai lần, hoặc mạng rớt rồi nhập lại lúc lượt trước còn chạy, thì không ghi trùng.
      const lines = items.map((x, i) => (x.person?.code === code ? i : -1)).filter(i => i >= 0), again = await planEvents(req, c, month, lines.map(i => rows[i]), loose, { ...data, events: [...data.events.filter(e => e.employeeCode !== code), ...await eventsOf(code, month)] });
      lines.forEach((i, k) => Object.assign(items[i], again[k]));
      for (const x of own) {
        if (!['ADD', 'EDIT', 'DELETE'].includes(x.action)) continue;
        try {
          await assertUnlocked(c, code, (x.next || x.old).date); const reward = x.next && journal.needsApproval(x.next), fresh = reward ? { approval: { status: 'PENDING' } } : {}; let ev = x.old;
          if (x.action === 'DELETE') await deleteEvent(x.old.id);
          else if (x.action === 'ADD') ev = await insertEvent({ employeeCode: code, ...x.next, ...fresh, by: me.username, byName: name, at: now() });
          // Sửa thì mã khen thưởng phải duyệt lại, trao đổi cũ không còn đúng nội dung.
          else ev = await updateEvent(x.old.id, (cur) => { if (JSON.stringify(cur) !== JSON.stringify(x.old)) throw new HttpError(409, 'Sự kiện này vừa được sửa ở nơi khác, vui lòng nhập lại file'); const { approval, infoRequests, meta, ...rest } = cur; return { ...rest, ...x.next, ...fresh, editedBy: me.username, editedByName: name, editedAt: now() }; });
          if (reward) rewardApprovers(c, p, ev.by, month).first.forEach(u => asks.add(u)); if ((x.old && journal.statusOf(x.old) === 'OK') || (x.next && !reward)) seen.push(x);
          log(req, `KPI_EVENT_${x.action}`, code, `Nhập file, kỳ ${vnMonth(month)}: ${x.old ? `${excel.vn(x.old.date)} ${journal.label(x.old)}. ${x.old.note}` : ''}${x.old && x.next ? ' → ' : ''}${x.next ? `${excel.vn(x.next.date)} ${journal.label(x.next)}. ${x.next.note}` : ''}`); x.done = true;
        } catch (err) { if (!(err instanceof HttpError)) throw err; x.action = 'ERROR'; x.error = err.message; }
      }
    });
    if (seen.length && p.user) notify([p.user.username], `Nhật ký sự kiện tháng ${vnMonth(month)} có ${seen.length} thay đổi`, seen.slice(0, 5).map(x => (x.next ? `${excel.vn(x.next.date)}: ${journal.label(x.next)}` : `Đã xoá ${excel.vn(x.old.date)}: ${journal.label(x.old)}`)).join('; '));
    asks.forEach(u => tell.set(u, [...(tell.get(u) || []), p.name]));
  }
  for (const [u, names] of tell) notify([u], 'Có mã khen thưởng chờ bạn phê duyệt', `${name} nhập cho: ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` và ${names.length - 5} người khác` : ''}`);
  res.json({ items: items.map(x => ({ ...itemView(x), done: !!x.done })) });
}));
// decide: đang duyệt, hỏi thêm hoặc bổ sung mã khen thưởng đã ghi, không phải ghi, sửa, xoá.
async function assertUnlocked(c, code, date, decide = false) { const month = journal.monthOf(date), r = (await queryReviews({ from: month, employeeCodes: [code] }))[0], e = c.env(month, asUnit(personOf(c, code), r?.unit), r); await assertStillOpen(e, true); // kỳ chưa mở vẫn ghi được nhật ký, vì nhật ký tính từ ngày 25 tháng trước
  if (isLockedReview(r)) throw new HttpError(409, `Quản lý đã chấm phiếu KPI tháng ${vnMonth(month)} của người này. Muốn sửa nhật ký thì trả lại phiếu trước`); if (!decide && isInkWait(c, r, month)) throw new HttpError(409, INK_LOCK); return month; }
// adding: người vừa là quản lý hoặc Nhân Sự vừa đánh giá thay siêu thị thì chọn ghi cho siêu thị hay ghi chung.
// Người chỉ thay mặt siêu thị phụ trách: ghi cho siêu thị nào, siêu thị đó đánh giá xong thì không ghi thêm. → tên siêu thị, '' là quản lý hoặc Nhân Sự.
async function careStoreFor(req, c, person, month, want, adding = false) {
  const r = (await queryReviews({ from: month, employeeCodes: [person.code] }))[0], who = asUnit(person, r?.unit), { ctx } = c.env(month, who, r), only = careOnly(req, who, ctx, r); if (!only && (!adding || !want)) return ''; const stores = only || kpiFlow.careStoresOf(who.user, req.freshUser, ctx);
  const store = stores.length === 1 && !want ? stores[0] : String(want || ''); if (!stores.includes(store)) throw new HttpError(400, 'Vui lòng chọn ghi cho siêu thị nào');
  if (careDone(r, [store])) throw new HttpError(409, `${store} đã đánh giá xong phiếu KPI này, không sửa nhật ký được nữa. Cần sửa thì nhờ quản lý yêu cầu bổ sung phiếu`); return store;
}
router.post('/events', wrap('/events', async (req, res) => {
  const c = await loadContext(req), month = kpi.isDay(String(req.body?.date || '')) ? journal.monthOf(req.body.date) : thisMonth(), person = (await scopeOf(req, c, 'any', month)).find(p => p.code === String(req.body?.employeeCode || '')); if (!person) throw new HttpError(403, 'Người này không thuộc quyền đánh giá của bạn');
  const ev = journal.cleanEvent(req.body, today(), groupsFor(c, month, person), codesFor(c, month, person)), reward = journal.needsApproval(ev), approvers = reward ? rewardApprovers(c, person, req.freshUser.username, month) : null, saved = await journalLock(person.code, async () => { await assertUnlocked(c, person.code, ev.date); const store = await careStoreFor(req, c, person, month, req.body?.store, true); return insertEvent({ employeeCode: person.code, ...ev, ...(store ? { store } : {}), ...(reward ? { approval: { status: 'PENDING' } } : {}), by: req.freshUser.username, byName: req.freshUser.name || req.freshUser.username, at: now() }); });
  if (reward) notify(approvers.first, `Mã khen thưởng của ${person.name} chờ bạn phê duyệt`, `${excel.vn(ev.date)}, ${journal.label(ev)}: ${ev.note}`); else notify([person.user.username], `Nhật ký sự kiện ngày ${excel.vn(ev.date)}: ${journal.label(ev)}`, `${saved.byName}${saved.store ? ` (${saved.store})` : ''} ghi: ${ev.note}`); log(req, 'KPI_EVENT_ADD', person.code, `Nhật ký ${excel.vn(ev.date)}, kỳ ${vnMonth(month)}: ${journal.label(ev)}. ${ev.note}`); res.json({ event: eventView(req, c, saved, false) });
}));
// Ai phê duyệt mã khen thưởng: các cấp đánh giá phía trên người ghi, và Nhân Sự; không phải người ghi hay chính nhân viên đó. first: người nhận thông báo.
function rewardApprovers(c, person, writer, month) {
  const { ctx } = c.env(month, person), steps = flow.planOf(person.user, ctx).steps.filter(s => s.users.length && !s.care), at = steps.map(s => s.users.some(u => u.username === writer)).lastIndexOf(true), ok = (u) => u.username !== writer && u.username !== person.user?.username, names = (l) => [...new Set(l.filter(ok).map(u => u.username))];
  const upper = names(steps.slice(at + 1).flatMap(s => s.users)), chosen = names(kpiFlow.hrOf(person.user, ctx).users), hr = upper.length || chosen.length ? chosen : names(flow.hrUsers(ctx, person.user?.username)); // người ghi là người Nhân Sự duy nhất được chọn: người có quyền KPI phê duyệt
  if (!upper.length && !hr.length) throw gap.noApprover(new HttpError(409, 'Chưa có ai phê duyệt được mã khen thưởng này, vui lòng khai thêm cấp trên hoặc Nhân Sự'), 'mã khen thưởng KPI');
  return { first: upper.length ? upper : hr, all: new Set([...upper, ...hr]) };
}
// Nhân viên đã chuyển đơn vị sau khi gửi phiếu thì vẫn theo đơn vị lúc gửi, giống người chấm phiếu.
const canApproveReward = (req, c, ev) => { const p = asUnit(personOf(c, ev.employeeCode), c.units.known(journal.monthOf(ev.date))?.get(ev.employeeCode)); if (journal.statusOf(ev) !== 'PENDING' || !p.user) return false; try { return rewardApprovers(c, p, ev.by, journal.monthOf(ev.date)).all.has(req.freshUser.username); } catch { return false; } };
const eventView = (req, c, ev, shut, ink = false) => { const locked = shut && !ink, mine = ev.by === req.freshUser.username, pending = journal.statusOf(ev) === 'PENDING'; return { ...journal.view(ev), canDelete: (!shut || (ink && pending)) && (isHr(req.freshUser) || mine), canApprove: !locked && canApproveReward(req, c, ev), canAsk: !infoRequest.openOf(ev), canAnswer: !locked && mine && pending && !!infoRequest.openOf(ev) }; };
async function changeEvent(req, fn) {
  const id = Number(req.params.id), ev = await getEvent(id), c = await loadContext(req); if (!ev) throw new HttpError(404, 'Sự kiện này đã bị xoá'); await c.units(journal.monthOf(ev.date));
  const next = await journalLock(ev.employeeCode, async () => { await assertUnlocked(c, ev.employeeCode, ev.date, true); return updateEvent(id, (cur) => fn(cur, c)); }); return { c, ev: next, p: personOf(c, next.employeeCode) };
}
const assertReward = (req, c, ev) => { if (journal.statusOf(ev) !== 'PENDING') throw new HttpError(409, 'Mã này không còn chờ phê duyệt'); if (!canApproveReward(req, c, ev)) throw new HttpError(403, 'Bạn không phải người phê duyệt mã khen thưởng này'); };
router.post('/events/:id/decide', requireApprovalGrant(q => q.body?.ok === true), wrap('/events/:id/decide', async (req, res) => {
  const ok = req.body?.ok === true, reason = kpi.text(req.body?.reason, 500); if (!ok && !reason) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  const { c, ev, p } = await changeEvent(req, (cur, x) => { assertReward(req, x, cur); const at = now(); return { ...infoRequest.settle(cur, req.freshUser, at), approval: { status: ok ? 'OK' : 'REJECT', by: req.freshUser.username, name: req.freshUser.name || req.freshUser.username, at, ...(ok ? { hash: esign.hashOf(cur, 'REWARD', req.freshUser.username, at) } : {}), ...(reason ? { comment: reason } : {}) } }; });
  notify([...new Set([ev.by, ...(ok && p.user ? [p.user.username] : [])])], `Mã khen thưởng ${journal.label(ev)} của ${p.name} ${ok ? 'đã được duyệt' : 'bị từ chối'}`, ok ? `${excel.vn(ev.date)}: ${ev.note}` : `Lý do: ${reason}`);
  log(req, ok ? 'KPI_REWARD_APPROVE' : 'KPI_REWARD_REJECT', ev.employeeCode, `${ok ? 'Duyệt' : 'Từ chối'} mã khen thưởng ${journal.label(ev)} ngày ${excel.vn(ev.date)}${reason ? `: ${reason}` : ''}`); res.json({ event: eventView(req, c, ev, false) });
}));
router.post('/events/:id/request-info', wrap('/events/:id/request-info', async (req, res) => {
  const { c, ev, p } = await changeEvent(req, (cur, x) => { assertReward(req, x, cur); return infoRequest.ask(cur, req.freshUser, req.body?.comment, now()); });
  notify([ev.by], `Mã khen thưởng ${journal.label(ev)} của ${p.name} cần bổ sung`, infoRequest.openOf(ev).comment); res.json({ event: eventView(req, c, ev, false) });
}));
router.post('/events/:id/supplement', wrap('/events/:id/supplement', async (req, res) => {
  const { c, ev, p } = await changeEvent(req, (cur) => { if (cur.by !== req.freshUser.username) throw new HttpError(403, 'Chỉ người ghi mã này mới bổ sung được'); if (journal.statusOf(cur) !== 'PENDING') throw new HttpError(409, 'Mã này không còn chờ phê duyệt'); return infoRequest.answer(cur, req.body?.answer, now()); }), last = ev.infoRequests.at(-1);
  notify([last.by], `Đã bổ sung mã khen thưởng ${journal.label(ev)} của ${p.name}`, last.answer); res.json({ event: eventView(req, c, ev, false) });
}));
router.delete('/events/:id', wrap('/events/:id', async (req, res) => {
  const ev = await getEvent(Number(req.params.id)); if (!ev) throw new HttpError(404, 'Sự kiện này đã bị xoá'); if (!isHr(req.freshUser) && ev.by !== req.freshUser.username) throw new HttpError(403, 'Chỉ người đã ghi hoặc Nhân Sự mới xoá được sự kiện này');
  const c = await loadContext(req); if (c.mine?.code === ev.employeeCode) throw new HttpError(403, 'Bạn không xoá được sự kiện của chính mình');
  if (!(await scopeOf(req, c, 'any', journal.monthOf(ev.date))).some(x => x.code === ev.employeeCode) && !isHr(req.freshUser)) throw new HttpError(403, 'Người này không còn thuộc quyền đánh giá của bạn');
  await journalLock(ev.employeeCode, async () => { await assertUnlocked(c, ev.employeeCode, ev.date, journal.statusOf(await getEvent(ev.id) || ev) === 'PENDING'); /* mã khen thưởng chưa duyệt chưa tính vào điểm nên xoá được cả khi chờ ký */ if (ev.store) await careStoreFor(req, c, personOf(c, ev.employeeCode), journal.monthOf(ev.date), ev.store); await deleteEvent(ev.id); }); const p = personOf(c, ev.employeeCode); if (p.user && journal.statusOf(ev) === 'OK') notify([p.user.username], `Đã xoá sự kiện ${journal.label(ev)} ngày ${excel.vn(ev.date)}`, `${req.freshUser.name || req.freshUser.username} đã xoá khỏi nhật ký`);
  log(req, 'KPI_EVENT_DELETE', ev.employeeCode, `Xoá nhật ký ${excel.vn(ev.date)}: ${journal.label(ev)}. ${ev.note} (${ev.byName} ghi)`); res.json({ ok: true });
}));

// ===== Excel =====
router.get('/template', wrap('/template', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), me = c.mine || { code: '', name: '', dept: '', jobTitle: '' }; await sendXlsx(res, `MauKPI_${month}`, excel.buildWorkbook(kpi.newReview(me, month, c.env(month, me).config), me, { blank: true }));
}));
// Nhập được phiếu nháp của mình; Nhân Sự nhập hộ. Điểm quản lý không nhập từ file vì tính theo nhật ký.
function assertImport(req, person, review) {
  if (review && review.status !== 'DRAFT') throw new HttpError(409, review.status === 'DONE' ? 'Phiếu tháng này đã hoàn tất' : 'Phiếu tháng này đã gửi, không nhập đè được');
  if (person.user?.username !== req.freshUser.username && !isHr(req.freshUser)) throw new HttpError(403, 'Chỉ nhân viên đó hoặc Nhân Sự mới nhập được phiếu. Điểm quản lý tính theo nhật ký sự kiện');
}
async function findPerson(req, c, file, month) {
  const allowed = [...(c.mine ? [c.mine] : []), ...await scopeOf(req, c, 'all', month)];
  if (file.code) { const p = allowed.find(x => flow.norm(x.code) === flow.norm(file.code)); if (!p) throw new HttpError(403, `Mã ${file.code.slice(0, 20)}: không có nhân viên này hoặc không thuộc quyền của bạn`); return p; }
  const same = allowed.filter(x => flow.norm(x.name) === flow.norm(file.name)); if (same.length === 1) return same[0];
  throw new HttpError(400, same.length ? `Có ${same.length} người tên ${file.name}, vui lòng ghi thêm Mã nhân viên vào ô B7` : `Không tìm thấy nhân viên "${file.name.slice(0, 60)}" trong quyền của bạn`);
}
router.post('/parse', uploadRateLimiter, async (req, res) => {
  const label = 'POST /api/kpi-review/parse', file = await receiveUpload(req, res, label); if (!file) return;
  if (file.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx)' });
  try {
    const d = await excel.parseFile(file.buffer), month = readMonth(d.month), c = await loadContext(req), person = await findPerson(req, c, d, month), saved = (await queryReviews({ from: month, employeeCodes: [person.code] }))[0], e = c.env(month, person, saved); assertOpen(e); assertEligible(c, month, person, saved); assertImport(req, person, saved);
    const review = kpi.syncForm(saved || kpi.newReview(person, month, e.config), person, e.config), criteria = excel.matchCriteria(d.criteria, review.criteria), sum = (k) => kpi.total(criteria, k);
    const warn = [saved ? 'ghi đè phiếu nháp đang có' : '', criteria.some(x => x.mgr !== null) ? 'bỏ qua điểm quản lý vì tính theo nhật ký' : ''];
    res.json({ item: { employeeCode: person.code, month, rev: saved?.rev ?? 0, tasks: d.tasks, criteria }, person: card(person), tasks: d.tasks.length, selfTotal: sum('self'), warn: warn.filter(Boolean) });
  } catch (err) { sendCatchError(res, err, label); }
});
router.post('/import', wrap('/import', async (req, res) => {
  const b = req.body || {}, month = readMonth(b.month), c = await loadContext(req), person = await findPerson(req, c, { code: String(b.employeeCode || '-') }, month), saved = (await queryReviews({ from: month, employeeCodes: [person.code] }))[0], e = c.env(month, person, saved); assertOpen(e); assertEligible(c, month, person, saved);
  const run = async (cur, tx) => {
    await assertStillOpen(e, false, tx); checkRev(cur, b.rev); assertImport(req, person, cur); const next = kpi.applyDraft(kpi.syncForm(cur, person, e.config), b); return bump(kpi.stamp(next, req.freshUser, 'IMPORT', now()));
  };
  const r = saved ? await updateReview(saved.id, run) : await insertReview({ ...await run(kpi.newReview(person, month, e.config)), createdAt: now() });
  log(req, 'KPI_IMPORT', person.code, `Nhập phiếu KPI tháng ${vnMonth(month)} từ Excel`); res.json({ ok: true, id: r.id });
}));

// ===== KPI 6 tháng / năm: trung bình các tháng đã hoàn tất =====
router.get('/period', wrap('/period', async (req, res) => {
  const year = Number(req.query.year), part = String(req.query.part || 'H1'), scope = String(req.query.scope || 'me'); if (!Number.isInteger(year) || year < 2020 || year > 2100 || !['H1', 'H2', 'YEAR'].includes(part) || !['me', 'direct', 'upper', 'mg1', 'hr'].includes(scope)) throw new HttpError(400, 'Kỳ đánh giá không hợp lệ');
  const months = kpi.periodMonths(year, part), c = await loadContext(req), staff = scope === 'me' ? (c.mine ? [c.mine] : []) : await scopeOf(req, c, scope, months.at(-1) < thisMonth() ? months.at(-1) : thisMonth()), by = new Map();
  for (const r of await queryReviews({ from: months[0], to: months.at(-1), employeeCodes: staff.map(p => p.code) })) { if (scope === 'hr' && !isHr(req.freshUser) && !inScope(req, c, whoOf(c, r), 'hr', r.month)) continue; /* người được chọn chỉ xem điểm những tháng mình xác nhận */ if (!by.has(r.employeeCode)) by.set(r.employeeCode, []); by.get(r.employeeCode).push(r); }
  const held = await summaryStore.held({ from: months[0], to: months.at(-1) }), rows = staff.map(p => { const a = kpi.average((by.get(p.code) || []).filter(r => !held.has(`${r.month}|${r.employeeCode}`)), months); return { ...card(p), ...a, grade: kpi.gradeOf(a.average, req.kpiConfig) }; });
  if (req.query.format === 'xlsx') return sendXlsx(res, `KPI_${year}_${part}`, table('KPI', [['Mã NV', 'code'], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], ['Chức Danh', 'jobTitle', 24], ...months.map((m, i) => [`Tháng ${m.slice(5)}`, `m${i}`, 11]), ['Số Tháng Tính', 'count'], ['Bình Quân (%)', 'average', 15], ['Xếp Loại', 'grade']], rows.map(r => ({ ...r, ...Object.fromEntries(r.scores.map((s, i) => [`m${i}`, s])) }))));
  res.json({ year, part, months, rows });
}));

// ===== Kỳ KPI: Nhân Sự tạo theo tháng, riêng Khối HO và Khối Siêu Thị =====
const staffOnly = (req) => { if (!isStaff(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem kỳ KPI'); }, hrOnly = (req) => { if (!isHr(req.freshUser)) throw new HttpError(403, 'Chỉ người có quyền Quản Lý KPI hoặc Quản lý Nhân Sự mới tạo, mở và khoá kỳ KPI'); };
const inBlock = (c, block) => [...c.people.values()].filter(p => p.active && p.block === block), inUnits = (c, p) => inBlock(c, p.block).filter(x => period.covers(p, x.dept)), inPeriod = (c, p, have) => inUnits(c, p).filter(x => !c.waitOf(p.month, x, have?.get(x.code))); // have: phiếu của tháng, ai đã gửi thì luôn tính
// Mọi phòng, siêu thị trong danh mục, kể cả nơi chưa có ai vào danh sách KPI, để chọn phạm vi kỳ: [{ dept, people, missing }]. missing: số tài khoản chưa vào danh sách vì hồ sơ.
const labelOf = (x) => String(typeof x === 'string' ? x : x?.label || x?.name || '').trim();
async function withUnits(req, c) {
  const [depts, stores] = await Promise.all(['depts', 'stores'].map(k => getAppDataValue(k))), cat = { HO: (depts || []).map(labelOf).filter(Boolean), STORE: (stores || []).map(labelOf).filter(Boolean) }, lost = outsiders(req, c).filter(p => p.user && p.dept); c.unitList = {};
  for (const [block, other] of [['HO', 'STORE'], ['STORE', 'HO']]) {
    const n = new Map(), at = (d) => { if (!n.has(d)) n.set(d, { dept: d, people: 0, missing: 0 }); return n.get(d); }, own = new Set(cat[block].map(flow.norm)), odd = new Set(cat[other].map(flow.norm)); for (const p of inBlock(c, block)) if (p.dept) at(p.dept).people++;
    for (const p of lost) if (p.block === block && (n.has(p.dept) || own.has(flow.norm(p.dept)) || !odd.has(flow.norm(p.dept)))) at(p.dept).missing++; const seen = new Set([...n.keys()].map(flow.norm)); for (const d of cat[block]) if (!seen.has(flow.norm(d))) { seen.add(flow.norm(d)); at(d); }
    c.unitList[block] = [...n.values()].sort((a, b) => a.dept.localeCompare(b.dept, 'vi'));
  }
  return c;
}
const unitsIn = (c, block) => c.unitList[block] || [], knownUnits = (c, block) => new Set(unitsIn(c, block).map(u => u.dept));
async function changePeriods(fn) { await setAppDataValueIfMissing(period.CONFIG_KEY, []); return withLockedAppDataValue(period.CONFIG_KEY, fn); }
const keyFrom = (req) => { const month = readMonth(req.params.month), block = String(req.params.block); if (!period.BLOCKS[block]) throw new HttpError(400, 'Khối không hợp lệ'); return { month, block }; };
router.get('/periods', wrap('/periods', async (req, res) => {
  staffOnly(req); const c = await withUnits(req, await loadContext(req, true)), list = [...c.periods].sort((a, b) => b.month.localeCompare(a.month) || a.block.localeCompare(b.block)).slice(0, 48), units = { HO: unitsIn(c, 'HO'), STORE: unitsIn(c, 'STORE') }, got = new Map(), sentBy = new Map(), rowOf = new Map(list.map(p => [period.keyOf(p), p]));
  // Kỳ chỉ áp dụng cho vài đơn vị: phiếu đã gửi tính cho đơn vị lúc gửi, dù sau đó nhân viên chuyển nơi khác.
  const moved = new Map(await Promise.all([...new Set(list.filter(p => p.depts).map(p => p.month))].map(async m => [m, await c.units(m)])));
  const held = list.length ? await summaryStore.held({ from: list.at(-1).month, to: list[0].month }) : new Map(); if (list.length) for (const r of await queryStatuses({ from: list.at(-1).month, to: list[0].month })) { if (!sentBy.has(r.month)) sentBy.set(r.month, new Map()); sentBy.get(r.month).set(r.employeeCode, r); const own = c.people.get(r.employeeCode), who = own && asUnit(own, moved.get(r.month)?.get(r.employeeCode)), k = `${r.month}:${who?.block || ''}`; if (!period.covers(rowOf.get(k), who?.dept)) continue; const x = got.get(k) || { sent: 0, done: 0 }; if (r.status !== 'DRAFT') x.sent++; if (r.status === 'DONE' && !held.has(`${r.month}|${r.employeeCode}`)) x.done++; got.set(k, x); }
  res.json({ canEdit: isHr(req.freshUser), rows: list.map(p => ({ ...period.view(p), ...journal.rangeOf(p.month), people: inPeriod(c, p, sentBy.get(p.month)).length, units: p.depts ? p.depts.length : units[p.block].length, sent: 0, done: 0, ...got.get(period.keyOf(p)) })), units, months: c.periods.map(period.keyOf) });
}));
router.post('/periods', wrap('/periods', async (req, res) => {
  // blocks: [{ block, depts }], tạo một lần cho cả HO và siêu thị; được cả hai hoặc không kỳ nào.
  hrOnly(req); const month = readMonth(req.body?.month), blocks = Array.isArray(req.body?.blocks) ? req.body.blocks.slice(0, 2) : [{ block: req.body?.block, depts: req.body?.depts }], c = await withUnits(req, await loadContext(req, true)), made = []; if (!blocks.length) throw new HttpError(400, 'Vui lòng chọn Khối HO, Khối Siêu Thị hoặc cả hai');
  await changePeriods((list) => { made.length = 0; return blocks.reduce((l, b) => { const block = String(b?.block || ''), next = period.create(l, { planDue: req.body?.planDue, reviewDue: req.body?.reviewDue, from: b?.from ?? req.body?.from, month, block, depts: b?.depts }, c.savedFlow, req.freshUser, now(), knownUnits(c, block)); made.push(period.find(next, month, block)); return next; }, list); });
  for (const p of made) log(req, 'KPI_PERIOD_CREATE', `${month} ${p.block}`, `Tạo ${period.nameOf(p)}, áp dụng cho ${period.scopeText(p)}`); res.json({ ok: true });
}));
// Người thuộc phạm vi kỳ nhưng chưa vào danh sách, và người được tính tạm vì thiếu ngày vào làm.
function skippedOf(req, c, p, have) {
  const rule = c.env(p.month, { block: p.block }).config.eligibility, wait = inUnits(c, p).flatMap(x => { const w = c.waitOf(p.month, x, have.get(x.code)); return w ? [{ ...card(x), why: w.why }] : []; });
  return { waiting: [...wait, ...outsiders(req, c).filter(x => x.user && x.block === p.block && period.covers(p, x.dept)).map(x => ({ ...card(x), why: x.why }))], noDate: inPeriod(c, p, have).filter(x => eligibility.check(rule, c.joined.get(x.code), p.month).warn).length };
}
// Trước khi mở: còn ai chưa có người đánh giá, đã có sẵn bao nhiêu phiếu lập từ trước.
router.get('/periods/:month/:block', wrap('/periods/:month/:block', async (req, res) => {
  staffOnly(req); const { month, block } = keyFrom(req), c = await withUnits(req, await loadContext(req, true)), p = period.must(c.periods, month, block), rule = c.env(month, { block }).config.eligibility, ctx = flowContext(req, p.flow, month), saved = new Map((await queryReviews({ from: month })).map(r => [r.employeeCode, r])), all = inPeriod(c, p, saved), none = all.filter(x => !flow.planOf(x.user, ctx).steps.some(s => s.users.length || s.paper)), stuck = none.filter(x => !kpiFlow.hrOf(x.user, ctx).users.length), at = await c.units(month), mine = new Set([...c.people.values()].filter(x => { const u = asUnit(x, at.get(x.code)); return (x.active || at.has(x.code)) && u.block === block && period.covers(p, u.dept); }).map(x => x.code)), have = (await queryStatuses({ from: month, to: month })).filter(r => mine.has(r.employeeCode)), held = await summaryStore.held({ from: month });
  res.json({ period: period.view(p), canEdit: isHr(req.freshUser), opened: req.kpiConfig.open, rule: { on: rule.enabled, text: eligibility.ruleText(rule), changed: p.status === 'OPEN' && eligibility.ruleText(rule) !== eligibility.ruleText(req.kpiConfig.eligibility), live: eligibility.ruleText(req.kpiConfig.eligibility) }, check: { people: all.length, none: none.map(card), stuck: stuck.length, ...skippedOf(req, c, p, saved) }, reviews: have.length, unfinished: have.filter(r => r.status !== 'DONE' || held.has(`${month}|${r.employeeCode}`)).length, options: unitsIn(c, block), sources: c.periods.filter(x => x.block === block && x.month !== month).map(x => x.month).sort().reverse() });
}));
// Chỉ bỏ được đơn vị chưa có ai gửi kế hoạch hay gửi phiếu trong kỳ.
async function assertNoneLost(c, old, want) {
  const units = await queryUnits(old.month), lost = [...c.people.values()].map(p => asUnit(p, units.get(p.code))).filter(p => p.block === old.block && period.covers(old, p.dept) && !period.covers(want, p.dept)); if (!lost.length) return;
  const at = new Map(lost.map(p => [p.code, p.dept])), busy = [...new Set((await queryReviews({ from: old.month, employeeCodes: [...at.keys()] })).filter(r => r.status !== 'DRAFT' || r.plan?.status).map(r => at.get(r.employeeCode)))];
  if (busy.length) throw new HttpError(409, `Không bỏ được ${busy.slice(0, 5).join(', ')}${busy.length > 5 ? ` và ${busy.length - 5} đơn vị khác` : ''} khỏi kỳ này vì đã có nhân viên gửi kế hoạch hoặc phiếu KPI`);
}
router.put('/periods/:month/:block', wrap('/periods/:month/:block', async (req, res) => {
  hrOnly(req); const { month, block } = keyFrom(req), c = await withUnits(req, await loadContext(req, true)), known = knownUnits(c, block), old = period.must(c.periods, month, block), want = period.find(period.update(c.periods, month, block, req.body, c.savedFlow, req.freshUser, now(), known), month, block);
  await assertNoneLost(c, old, want); let next; await changePeriods((list) => { const l = period.update(list, month, block, req.body, c.savedFlow, req.freshUser, now(), known); next = period.find(l, month, block); return l; });
  // Nhân viên vừa gửi đúng lúc đơn vị bị bỏ: trả lại phạm vi cũ, không để phiếu treo.
  try { await assertNoneLost(c, old, next); } catch (err) {
    // Đúng phạm vi vừa ghi thì trả về như cũ; đã có người sửa tiếp thì gộp cả hai.
    await changePeriods((list) => list.map(p => (p.month === month && p.block === block && p.depts ? { ...p, depts: !old.depts ? undefined : period.sameScope(p.depts, next.depts) ? old.depts : [...new Set([...old.depts, ...p.depts])] } : p)));
    log(req, 'KPI_PERIOD_UPDATE', `${month} ${block}`, `Sửa ${period.nameOf({ month, block })}: đã lưu hạn, giữ nguyên phạm vi vì có nhân viên vừa gửi phiếu`); if (err instanceof HttpError) err.message += '. Phạm vi giữ nguyên, hạn đã được lưu'; throw err;
  }
  const added = next.status === 'OPEN' ? inPeriod(c, next).filter(p => !period.covers(old, p.dept)) : []; if (added.length) notify(added.map(p => p.user.username), `Đã mở kỳ KPI tháng ${vnMonth(month)}`, `Hạn lập kế hoạch ${excel.vn(next.planDue)}, hạn đánh giá ${excel.vn(next.reviewDue)}`);
  log(req, 'KPI_PERIOD_UPDATE', `${month} ${block}`, `Sửa ${period.nameOf({ month, block })}: hạn kế hoạch ${excel.vn(req.body.planDue)}, hạn đánh giá ${excel.vn(req.body.reviewDue)}${req.body.from ? ', chép lại người phê duyệt' : ''}${period.scopeText(old) === period.scopeText(next) ? '' : `, áp dụng cho ${period.scopeText(next)}`}`); res.json({ ok: true });
}));
router.delete('/periods/:month/:block', wrap('/periods/:month/:block', async (req, res) => { hrOnly(req); const { month, block } = keyFrom(req); await changePeriods((list) => period.remove(list, month, block)); log(req, 'KPI_PERIOD_DELETE', `${month} ${block}`, `Xoá bản nháp ${period.nameOf({ month, block })}`); res.json({ ok: true }); }));
router.post('/periods/:month/:block/:action(open|lock|reopen)', wrap('/periods/:month/:block/action', async (req, res) => {
  hrOnly(req); const { month, block } = keyFrom(req), { action } = req.params, name = period.nameOf({ month, block }), at = now(), config = req.kpiConfig;
  const list = await changePeriods((l) => (action === 'open' ? period.open(l, month, block, config, req.freshUser, at) : period[action](l, month, block, req.freshUser, at)));
  if (action === 'open' && !config.open) { await setAppDataValueIfMissing(kpi.CONFIG_KEY, kpi.DEFAULT_CONFIG); await withLockedAppDataValue(kpi.CONFIG_KEY, (cur) => ({ ...cur, open: true, updatedBy: req.freshUser.username, updatedAt: new Date().toISOString() })); } // mở kỳ mà module còn đóng thì nhân viên không vào được
  if (action === 'open') { const p = period.find(list || await getAppDataValue(period.CONFIG_KEY), month, block); notify(inPeriod(await loadContext(req, true), p).map(x => x.user.username), `Đã mở kỳ KPI tháng ${vnMonth(month)}`, `Hạn lập kế hoạch ${excel.vn(p.planDue)}, hạn đánh giá ${excel.vn(p.reviewDue)}`); }
  log(req, `KPI_PERIOD_${action.toUpperCase()}`, `${month} ${block}`, `${{ open: 'Mở', lock: 'Khoá', reopen: 'Mở lại' }[action]} ${name}`); res.json({ ok: true });
}));
// Kỳ đang mở: áp dụng lại điều kiện vào KPI theo cấu hình hiện tại.
router.post('/periods/:month/:block/rule', wrap('/periods/:month/:block/rule', async (req, res) => {
  hrOnly(req); const { month, block } = keyFrom(req), rule = req.kpiConfig.eligibility; await changePeriods((list) => period.setRule(list, month, block, rule, req.freshUser, now()));
  log(req, 'KPI_PERIOD_RULE', `${month} ${block}`, `Đổi điều kiện vào KPI của ${period.nameOf({ month, block })}: ${eligibility.ruleText(rule)}`); res.json({ ok: true });
}));
// Người phê duyệt của riêng kỳ này: cùng màn hình, cùng quy tắc với Cấu Hình Đánh Giá KPI.
const periodFlow = buildFlowRouter({
  path: '/api/kpi-review/periods/flow', name: 'Kỳ KPI', nameOf: (req) => `${req.kpiPeriod.month} ${req.kpiPeriod.block}`, logModule: 'SYSTEM', words: kpiFlow.WORDS, context: (saved, users, req) => flowContext(req, saved, req.kpiPeriod.month), hrPick: kpiFlow, titleRules: true, file: { receiveUpload, uploadRateLimiter, sendXlsx }, gapText,
  access: (u) => (isStaff(u) ? null : 'Bạn không có quyền xem kỳ KPI'), canEdit: (u, req) => isHr(u) && req.kpiPeriod.row.status !== 'LOCKED', block: (req) => req.kpiPeriod.block, covers: (req, dept) => period.covers(req.kpiPeriod.row, dept || ''), read: async (req) => req.kpiPeriod.row.flow,
  write: async (req, fn) => { const { month, block } = req.kpiPeriod; let saved; await changePeriods((list) => { const next = period.setFlow(list, month, block, fn, req.freshUser, now()); saved = period.find(next, month, block).flow; return next; }); return saved; },
  // Đánh dấu dòng khác với kỳ liền trước cùng khối, chưa có kỳ trước thì so với cấu hình chung.
  extra: async (req, config) => { const { month, block, list } = req.kpiPeriod, prev = list.filter(p => p.block === block && p.month < month).sort((a, b) => b.month.localeCompare(a.month))[0]; return { changed: period.changedRules(config, flow.resolveConfig(prev ? prev.flow : await getAppDataValue(kpiFlow.CONFIG_KEY))), changedText: prev ? `Khác kỳ tháng ${vnMonth(prev.month)}` : 'Khác cấu hình chung' }; }
});
periodFlow.router.get('/check', periodFlow.wrap('/check', async (req, res) => { const person = (req.allUsers || []).find(u => u.username === String(req.query.username || '')); if (!person) throw new HttpError(404, 'Không tìm thấy nhân viên'); res.json(kpiFlow.checkOf(person, flowContext(req, req.kpiPeriod.row.flow, req.kpiPeriod.month), await getAppDataValue('employeeProfiles'))); }));
router.use('/periods/:month/:block/flow', async (req, res, next) => { try { const { month, block } = keyFrom(req), list = period.listOf(await getAppDataValue(period.CONFIG_KEY)); req.kpiPeriod = { month, block, list, row: period.must(list, month, block) }; next(); } catch (err) { sendCatchError(res, err, 'KPI flow'); } }, periodFlow.router);

// Người đánh giá chung, dùng khi tạo kỳ mới. Từ v33.25 đây là chỗ khai duy nhất.
const commonFlow = buildFlowRouter({ path: '/api/kpi-review/flow', key: kpiFlow.CONFIG_KEY, name: 'Cấu Hình Đánh Giá KPI', logModule: 'SYSTEM', words: kpiFlow.WORDS, context: (saved, users, req) => flowContext(req, saved), hrPick: kpiFlow, titleRules: true, file: { receiveUpload, uploadRateLimiter, sendXlsx }, gapText, access: (u) => (isStaff(u) ? null : 'Bạn không có quyền xem cấu hình KPI'), canEdit: canConfig });
commonFlow.router.get('/check', commonFlow.wrap('/check', async (req, res) => { const person = (req.allUsers || []).find(u => u.username === String(req.query.username || '')); if (!person) throw new HttpError(404, 'Không tìm thấy nhân viên'); res.json(kpiFlow.checkOf(person, flowContext(req, await getAppDataValue(kpiFlow.CONFIG_KEY)), await getAppDataValue('employeeProfiles'))); }));
router.use('/flow', commonFlow.router);
// Siêu Thị Phụ Trách (v33.96): dùng chung cho mọi kỳ, tính theo ngày cuối của từng kỳ.
router.use('/care-config', require('./kpiStoreCare')({ isStaff, canConfig, wrap, log, receiveUpload, uploadRateLimiter, sendXlsx }));

// ===== Báo cáo KPI =====
// Nhân Sự và người có quyền Xem Báo Cáo KPI Toàn Công Ty thấy mọi người; người khác chỉ thấy nhân viên mình đánh giá trong kỳ đó.
async function reportRows(req, c, month) {
  const all = canReportAll(req.freshUser), base = all ? [...c.people.values()] : await scopeOf(req, c, 'all', month), reviews = new Map((await queryReviews({ from: month, employeeCodes: base.map(p => p.code) })).map(r => [r.employeeCode, r]));
  const people = base.filter(p => (p.active || reviews.has(p.code)) && !outDraft(c, month, p, reviews.get(p.code))), events = new Map(); for (const e of await queryEvents({ ...journal.rangeOf(month), employeeCodes: people.map(p => p.code) })) events.set(e.employeeCode, [...(events.get(e.employeeCode) || []), e]);
  const heldBy = await heldAt(req, month); return people.map(x => {
    const r = reviews.get(x.code), p = asUnit(x, r?.unit), e = c.env(month, p, r), v = r && kpi.view(r, p, req.freshUser, e.ctx, e.config, true), hold = heldBy(r), stage = hold ? 'SIGN' : kpi.stageOf(r, p, e.ctx);
    return report.rowOf({ hold, draftGrade: v?.draftGrade, person: p, unit: r?.unit?.block ? r.unit : p, review: r, v, mgrNet: v ? netOf(v) : null, stage, stageText: kpi.STAGE[hold ? 'HELD' : stage], month, criteria: r?.criteria || kpi.formFor(e.config, p.jobTitle).criteria, events: (events.get(p.code) || []).map(r?.scoredBy ? journal.settled : (x) => x) });
  }).sort((a, b) => a.block.localeCompare(b.block) || a.dept.localeCompare(b.dept, 'vi') || a.name.localeCompare(b.name, 'vi'));
}
// Ghi kết quả chốt bảng tổng hợp vào từng phiếu, và hoàn tác. Kiểm hết trước khi ghi; gọi lại lần nữa vẫn ra một kết quả nên đứt giữa chừng thì bấm lại là được.
const slips = {
  async load(req, x) { const c = await loadContext(req), reviews = new Map((await queryReviews({ from: x.month, employeeCodes: x.rows.map(r => r.code) })).map(r => [r.employeeCode, r])); return { c, reviews, configOf: (r) => c.env(r.month, whoOf(c, r), r).config }; },
  async apply(req, x, on, changes) {
    const { c, reviews, configOf } = await this.load(req, x), at = now(), by = new Map(changes.map(a => [a.code, a])), run = (r) => kpi.applySheet(r, { id: x.id, on }, by.get(r.employeeCode) || null, req.freshUser, configOf(r), at), got = new Map(), ended = [];
    for (const row of x.rows) { const r = reviews.get(row.code); if (!r) throw new HttpError(409, `Không còn phiếu KPI của ${row.name}, vui lòng trả lại bảng rồi lập lại`); try { run(r); } catch (err) { if (err instanceof HttpError) throw new HttpError(err.status || err.statusCode || 400, `${row.name}: ${err.message}`); throw err; } }
    for (const row of x.rows) { let r = reviews.get(row.code); if (run(r) !== r) r = await updateReview(r.id, (cur) => bump(run(cur))); got.set(row.code, { final: r.finalScore, grade: r.grade }); ended.push([r, whoOf(c, r)]); } return { got, tell: () => ended.forEach(([r, p]) => tellEnd(r, p)) };
  },
  async undo(req, x) { const { reviews, configOf } = await this.load(req, x), at = now(), run = (r) => kpi.undoSheet(r, x.id, req.freshUser, configOf(r), at); for (const r of reviews.values()) if (run(r) !== r) await updateReview(r.id, (cur) => bump(run(cur))); },
  async info(req, x) { const c = await loadContext(req); return { ownCode: c.mine?.code || '', gradeList: c.env(x.month, { block: x.block, dept: x.dept }).config.grades }; },
  async assertOpen(req, x) { const p = period.find(await getAppDataValue(period.CONFIG_KEY), x.month, x.block); if (p?.status === 'LOCKED') throw new HttpError(409, `Kỳ KPI tháng ${vnMonth(x.month)} đã khoá, mở lại kỳ trước rồi mới đổi được kết quả đã kết thúc`); },
  async tellReopen(req, x) { const c = await loadContext(req); for (const r of x.rows) { const p = c.people.get(r.code); if (p?.user) notify([p.user.username], `KPI tháng ${vnMonth(x.month)} được mở lại`, `Nhân Sự đang làm lại Bảng Tổng Hợp của ${x.dept}, KPI tháng này chưa kết thúc`); } }
};
router.use('/summary', summary.buildRouter({ slips, loadContext, reportRows, isHr, canReportAll, canConfig, readMonth, thisMonth, wrap, log, notify, now, today, sendXlsx, uploadRateLimiter }));
const many = (v) => [v ?? []].flat().map(String).filter(Boolean).slice(0, 500);
router.get('/report', wrap('/report', async (req, res) => {
  const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req), all = await reportRows(req, c, month), block = String(req.query.block || ''); if (block && !period.BLOCKS[block]) throw new HttpError(400, 'Khối không hợp lệ');
  const rows = report.filterRows(all, { block, depts: many(req.query.dept), codes: many(req.query.code), grade: String(req.query.grade || '') }), envOf = (b) => c.env(month, { block: b }), grades = [...new Set(['HO', 'STORE'].flatMap(b => envOf(b).config.grades.map(g => g.grade)).concat(all.map(r => r.grade).filter(Boolean)))];
  if (req.query.format === 'xlsx') { log(req, 'KPI_REPORT_EXPORT', month, `Xuất báo cáo KPI tháng ${vnMonth(month)}, ${rows.length} nhân viên`); return sendXlsx(res, `BaoCaoKPI_${month}`, report.buildWorkbook(rows, grades)); }
  res.json({ month, full: canReportAll(req.freshUser), grades, periods: ['HO', 'STORE'].map(b => periodInfo(envOf(b))), rows, units: report.unitsOf(rows), reasons: report.reasonsOf(rows), totals: report.totalsOf(rows), options: all.map(r => ({ code: r.code, name: r.name, dept: r.dept, block: r.block })) });
}));

// ===== Cấu hình =====
// Xuất file để sửa, nhập file rồi xem lại trên màn hình; bấm Lưu Cấu Hình mới ghi. Quy tắc đọc file: lib/kpiConfigFile.js
const editConfig = (req, res, next) => (canConfig(req.freshUser) ? next() : res.status(403).json({ error: 'Bạn chỉ có quyền xem cấu hình này' }));
router.get('/config/codes/export', editConfig, wrap('/config/codes/export', async (req, res) => { await sendXlsx(res, 'KPI_BangMaNhatKy', configFile.codesWorkbook(req.kpiConfig.codes)); }));
router.get('/config/forms/:id/export', editConfig, wrap('/config/forms/:id/export', async (req, res) => { const f = req.kpiConfig.forms.find(x => x.id === req.params.id); if (!f) throw new HttpError(404, 'Mẫu này chưa lưu, vui lòng bấm Lưu Cấu Hình trước khi xuất file'); await sendXlsx(res, `KPI_TieuChuan_${f.id.replace(/\W/g, '')}`, configFile.criteriaWorkbook(f)); }));
router.post('/config/parse', editConfig, uploadRateLimiter, async (req, res) => {
  const label = 'POST /api/kpi-review/config/parse', file = await receiveUpload(req, res, label); if (!file) return; if (file.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx)' });
  try { res.json(req.query.kind === 'codes' ? { codes: await configFile.parseCodes(file.buffer) } : { criteria: await configFile.parseCriteria(file.buffer) }); } catch (err) { sendCatchError(res, err, label); }
});
const NOT_LINKED = { NONE: 'Tài khoản chưa có hồ sơ nhân sự, vẫn làm KPI bình thường', PROFILE: 'Hồ sơ chưa liên kết tài khoản, vẫn làm KPI bình thường' };
// Ai đủ, ai chưa đủ điều kiện vào KPI của một tháng và vì sao. state: OK | NODATE (thiếu ngày vào làm, vẫn đánh giá) | WAIT | OUT (vướng hồ sơ, tài khoản).
router.get('/eligibility', wrap('/eligibility', async (req, res) => {
  staffOnly(req); const month = readMonth(req.query.month || thisMonth()), c = await loadContext(req, true), have = new Map((await queryReviews({ from: month })).map(r => [r.employeeCode, r]));
  const rows = [...[...c.people.values()].filter(p => p.active).map(p => { const i = c.joined.get(p.code) || {}, x = eligibility.check(c.env(month, p).config.eligibility, i, month), kept = !x.ok && eligibility.started(have.get(p.code)); return { ...card(p), block: p.block, joined: i.joined || '', official: isHr(req.freshUser) ? i.official || '' : '', from: x.from, state: x.ok ? (x.warn ? 'NODATE' : 'OK') : kept ? 'OK' : 'WAIT', why: [NOT_LINKED[p.notLinked], kept ? 'Đã gửi phiếu hoặc kế hoạch nên vẫn đánh giá' : x.why || x.warn].filter(Boolean).join('. ') }; }), ...outsiders(req, c).map(p => ({ ...card(p), block: p.block, joined: '', official: '', from: '', state: 'OUT', why: p.why }))].sort(byDept);
  if (req.query.format === 'xlsx') { log(req, 'KPI_ELIGIBILITY_EXPORT', month, `Xuất danh sách điều kiện vào KPI tháng ${vnMonth(month)}`); return sendXlsx(res, `DieuKienKPI_${month}`, table('Điều kiện', [['Mã NV', 'code'], ['Họ Tên', 'name', 28], ['Đơn Vị', 'dept', 28], ['Chức Danh', 'jobTitle', 24], ['Ngày Vào Làm', 'joined'], ['HĐ Chính Thức Từ', 'official', 18], ['Đánh Giá Từ Kỳ', 'from', 16], ['Tình Trạng', 'state', 26], ['Lý Do', 'why', 60]], rows.map(r => ({ ...r, joined: r.joined && excel.vn(r.joined), official: r.official && excel.vn(r.official), from: r.from && vnMonth(r.from), state: { OK: 'Đủ điều kiện', NODATE: 'Đủ, thiếu ngày vào làm', WAIT: 'Chưa đủ thời gian', OUT: 'Vướng hồ sơ, tài khoản' }[r.state] })))); }
  // Kỳ đã mở giữ điều kiện lúc mở: nói rõ để không tưởng là đang theo cấu hình vừa sửa.
  const own = ['HO', 'STORE'].flatMap(b => { const p = c.env(month, { block: b }).period; return p?.forms ? [{ block: b, status: p.status, text: eligibility.ruleText(eligibility.resolveRule(p.eligibility || eligibility.OFF)) }] : []; });
  res.json({ month, config: req.kpiConfig, canEdit: canConfig(req.freshUser), rows, own });
}));
router.get('/config', wrap('/config', async (req, res) => {
  if (!isStaff(req.freshUser)) throw new HttpError(403, 'Bạn không có quyền xem cấu hình KPI');
  const [a, b] = await Promise.all(['jobTitles', 'storeJobTitles'].map(k => getAppDataValue(k))), seen = new Map(); for (const t of [...(a || []), ...(b || []), ...(req.allUsers || []).map(u => u.jobTitle)]) { const s = String(typeof t === 'string' ? t : t?.label || '').trim(); if (s && !seen.has(flow.norm(s))) seen.set(flow.norm(s), s); }
  res.json({ config: req.kpiConfig, groups: journal.GROUPS, canEdit: canConfig(req.freshUser), titles: [...seen.values()].sort((x, y) => x.localeCompare(y, 'vi')) });
}));
router.put('/config', wrap('/config', async (req, res) => {
  if (!canConfig(req.freshUser)) throw new HttpError(403, 'Bạn chỉ có quyền xem cấu hình này');
  const next = kpi.cleanConfig({ ...req.body, codes: req.body?.codes ?? req.kpiConfig.codes, eligibility: req.body?.eligibility ?? req.kpiConfig.eligibility }); await setAppDataValueIfMissing(kpi.CONFIG_KEY, kpi.DEFAULT_CONFIG); await withLockedAppDataValue(kpi.CONFIG_KEY, () => ({ ...next, updatedBy: req.freshUser.username, updatedAt: new Date().toISOString() }));
  log(req, 'KPI_CONFIG', 'Đánh Giá KPI', `${next.open ? 'Đang mở' : 'Chưa mở'} cho nhân viên; ${next.forms.length} mẫu tiêu chuẩn; ${next.codes.length} mã nhật ký; xếp loại: ${next.grades.map(g => `${g.grade} từ ${g.from}%`).join(', ') || 'chưa khai'}; điều kiện vào KPI: ${eligibility.ruleText(next.eligibility)}`); res.json({ config: next, canEdit: true });
}));

module.exports = router;
