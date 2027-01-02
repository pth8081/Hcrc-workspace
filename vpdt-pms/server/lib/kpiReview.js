// lib/kpiReview.js — Đánh Giá KPI (v33.05): phiếu "Bản kế hoạch và đánh giá thực hiện công việc" theo tháng. Hàm thuần, không đọc ghi CSDL (routes/kpiReview.js).
// Phiếu: DRAFT (nhân viên lập kế hoạch, tự chấm) → REVIEW (các cấp trong Cấu Hình Đánh Giá KPI, lib/kpiFlow.js, rồi Nhân Sự) → DONE.
// Điểm quản lý tính theo nhật ký sự kiện (lib/kpiEvents.js effectOn), không ai sửa trực tiếp; cấp đầu tiên xác nhận, các cấp sau duyệt, Nhân Sự duyệt cuối và được trừ/cộng điều chỉnh (adjust) có ghi lý do.
// Người đánh giá, mẫu tiêu chuẩn, mốc xếp loại lấy theo kỳ KPI của tháng đó (lib/kpiPeriod.js). Ai đang tới lượt luôn tính theo cấu hình hiện tại, phiếu chỉ nhớ các cấp đã qua (passed).
const crypto = require('crypto');
const { HttpError } = require('./httpErrors');
const esign = require('./esign');
const eligibility = require('./kpiEligibility');
const flow = require('./attendanceFlow');
const { hrOf, isHrOf, careStoresOf } = require('./kpiFlow');
const codes = require('./kpiCodes');

const CONFIG_KEY = 'kpiReviewConfig';
const DEFAULT_CRITERIA = [['Khối lượng, tiến độ thực hiện công việc', 40], ['Chất lượng kết quả thực hiện công việc', 30], ['Kỷ luật, tinh thần phối hợp hợp tác', 10], ['Lập kế hoạch và tổ chức công việc', 10], ['Đào tạo, phát triển nhân viên', 10]];
// Nhân viên không có tiêu chuẩn đào tạo (c5); từ trưởng nhóm trở lên mới có. Điểm chuẩn và mốc xếp loại dưới đây là số đặt sẵn, sửa được ở tab Cấu Hình.
const STAFF_CRITERIA = DEFAULT_CRITERIA.slice(0, 4).map(([name, w], i) => [name, i < 2 ? w : 15]);
const MANAGER_TITLES = ['Trưởng nhóm', 'Phó phòng', 'Trưởng phòng', 'Phó giám đốc', 'Giám đốc', 'Phó Tổng Giám Đốc', 'Tổng Giám Đốc', 'Phó Giám Đốc Siêu Thị', 'Giám Đốc Siêu Thị', 'Cửa Hàng Phó', 'Cửa Hàng Trưởng'];
const toForm = (id, name, titles, list) => ({ id, name, titles, criteria: list.map(([n, weight], i) => ({ id: `c${i + 1}`, name: n, weight, group: i + 1 })) });
const DEFAULT_GRADES = [['A', 95], ['B', 85], ['C', 70], ['D', 0]].map(([grade, from]) => ({ grade, from }));
// grades: [{ grade, from }] — xoá hết thì không xếp loại. open: đã mở cho nhân viên dùng chưa.
const DEFAULT_CONFIG = { open: false, forms: [toForm('default', 'Phiếu nhân viên', [], STAFF_CRITERIA), toForm('manager', 'Phiếu quản lý', MANAGER_TITLES, DEFAULT_CRITERIA)], grades: DEFAULT_GRADES };
const MAX_TASKS = 50, MAX_TEXT = 4000, MAX_CRITERIA = 20, MAX_FORMS = 30;

const round1 = (n) => Math.round((Number(n) + Number.EPSILON) * 10) / 10;
const text = (v, max = MAX_TEXT) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max);
const isMonth = (m) => /^20[2-9]\d-(0[1-9]|1[0-2])$/.test(String(m || ''));
const addMonths = (m, n) => { const [y, k] = m.split('-').map(Number), t = y * 12 + k - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

// ----- Cấu hình -----
function resolveConfig(saved) {
  const forms = Array.isArray(saved?.forms) && saved.forms.length ? saved.forms : DEFAULT_CONFIG.forms;
  return { open: saved?.open === true, eligibility: eligibility.resolveRule(saved?.eligibility), forms, codes: codes.listOf(saved?.codes), grades: [...(Array.isArray(saved?.grades) ? saved.grades : DEFAULT_GRADES)].sort((a, b) => b.from - a.from) };
}
// Mẫu gắn chức danh được ưu tiên; còn lại dùng mẫu đầu tiên.
const formFor = (config, jobTitle) => config.forms.slice(1).find(f => f.titles.some(t => flow.norm(t) === flow.norm(jobTitle))) || config.forms[0];
const groupsOf = (criteria) => criteria.map(c => c.group).filter(Boolean);
const gradeOf = (score, config) => (score === null || score === undefined ? null : config.grades.find(g => score >= g.from)?.grade || null);
function cleanConfig(input) {
  const number = (v, label, max) => { const n = Number(v); if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `${label} phải từ 0 đến ${max}`); return round1(n); };
  const rawForms = Array.isArray(input?.forms) ? input.forms : [];
  if (!rawForms.length || rawForms.length > MAX_FORMS) throw new HttpError(400, `Phải có từ 1 đến ${MAX_FORMS} mẫu`);
  const used = new Map(), forms = rawForms.map((f, i) => {
    const name = text(f?.name, 100); if (!name) throw new HttpError(400, 'Vui lòng nhập tên mẫu');
    const titles = i ? [...new Set((Array.isArray(f.titles) ? f.titles : []).map(t => text(t, 150)).filter(Boolean))] : []; // mẫu đầu dùng cho mọi chức danh còn lại
    if (i && !titles.length) throw new HttpError(400, `Mẫu "${name}": vui lòng chọn chức danh áp dụng`);
    for (const t of titles) { const k = flow.norm(t); if (used.has(k)) throw new HttpError(400, `Chức danh "${t}" đang ở cả hai mẫu "${used.get(k)}" và "${name}"`); used.set(k, name); }
    const rows = Array.isArray(f.criteria) ? f.criteria : []; if (!rows.length || rows.length > MAX_CRITERIA) throw new HttpError(400, `Mẫu "${name}": phải có từ 1 đến ${MAX_CRITERIA} tiêu chuẩn`);
    const ids = new Set(), groups = new Set(), criteria = rows.map(c => {
      const cname = text(c?.name, 300); if (!cname) throw new HttpError(400, `Mẫu "${name}": có tiêu chuẩn chưa nhập tên`);
      let id = /^[a-z0-9]{1,12}$/.test(c.id || '') && !ids.has(c.id) ? c.id : crypto.randomBytes(4).toString('hex'); ids.add(id);
      const group = [1, 2, 3, 4, 5].includes(Number(c.group)) ? Number(c.group) : null; if (group && groups.has(group)) throw new HttpError(400, `Mẫu "${name}": nhóm mã nhật ký ${'ABCDE'[group - 1]} đang gắn cho hai tiêu chuẩn`); groups.add(group);
      return { id, group, name: cname, weight: number(c.weight, `Điểm chuẩn "${cname}"`, 100) };
    });
    const total = round1(criteria.reduce((s, c) => s + c.weight, 0)); if (total !== 100) throw new HttpError(400, `Mẫu "${name}": tổng điểm chuẩn đang là ${total}%, phải đủ 100%`);
    return { id: /^[a-z0-9]{1,12}$/.test(f.id || '') ? f.id : crypto.randomBytes(4).toString('hex'), name, titles, criteria };
  });
  const seen = new Set(), grades = (Array.isArray(input?.grades) ? input.grades : []).slice(0, 20).map(g => {
    const grade = text(g?.grade, 10); if (!grade) throw new HttpError(400, 'Có xếp loại chưa nhập tên');
    const from = number(g.from, `Mốc điểm loại ${grade}`, 100); if (seen.has(grade) || seen.has(from)) throw new HttpError(400, `Xếp loại ${grade} bị trùng tên hoặc trùng mốc điểm`); seen.add(grade); seen.add(from);
    return { grade, from };
  }).sort((a, b) => b.from - a.from);
  return { open: input?.open === true, eligibility: eligibility.cleanRule(eligibility.resolveRule(input?.eligibility)), forms, grades, codes: codes.cleanCodes(input?.codes) };
}

// ----- Nội dung phiếu -----
function cleanTasks(list) {
  const rows = (Array.isArray(list) ? list : []).map(t => ({ title: text(t?.title, 1000), output: text(t?.output), due: text(t?.due, 10), dueNote: text(t?.dueNote, 200), result: text(t?.result) })).filter(t => t.title || t.output || t.result);
  if (rows.length > MAX_TASKS) throw new HttpError(400, `Tối đa ${MAX_TASKS} công việc mỗi phiếu`);
  rows.forEach((t, i) => { if (t.due && !isDay(t.due)) throw new HttpError(400, `Công việc ${i + 1}: thời hạn không hợp lệ`); });
  return rows;
}
// Điểm một tiêu chuẩn: trống = chưa chấm, còn lại từ 0 đến điểm chuẩn.
function cleanScore(v, c) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > c.weight) throw new HttpError(400, `"${c.name}": điểm phải từ 0 đến ${c.weight}%`);
  return round1(n);
}
const total = (criteria, k) => (criteria.every(c => c[k] !== null && c[k] !== undefined) ? round1(criteria.reduce((s, c) => s + c[k], 0)) : null);
const newReview = (person, month, config) => ({ employeeCode: person.code, month, status: 'DRAFT', rev: 0, tasks: [], opinion: '', passed: [], log: [], ...freshForm(person, config) });
function freshForm(person, config) { const f = formFor(config, person.jobTitle); return { formId: f.id, formName: f.name, criteria: f.criteria.map(c => ({ ...c, self: null, selfNote: '', mgr: null, mgrNote: '' })) }; }
// Phiếu còn nháp dùng tiêu chuẩn mới nhất; điểm đã chấm giữ theo id nếu không vượt điểm chuẩn mới.
function syncForm(review, person, config) {
  if (review.status !== 'DRAFT') return review;
  const next = freshForm(person, config), old = new Map(review.criteria.map(c => [c.id, c])), fit = (v, c) => (v !== null && v !== undefined && v <= c.weight ? v : null);
  return { ...review, ...next, criteria: next.criteria.map(c => { const o = old.get(c.id); return o ? { ...c, self: fit(o.self, c), selfNote: o.selfNote, mgr: fit(o.mgr, c), mgrNote: o.mgrNote } : c; }) };
}
// who: 'self' | 'mgr'. Chỉ nhận điểm và ghi chú của phía đó.
function applyScores(review, list, who) {
  const by = new Map((Array.isArray(list) ? list : []).map(x => [String(x?.id), x])), note = `${who}Note`;
  return { ...review, criteria: review.criteria.map(c => { const x = by.get(c.id); return x ? { ...c, [who]: cleanScore(x[who], c), [note]: text(x[note], 1000) } : c; }) };
}
const applyDraft = (review, input) => { if (review.status !== 'DRAFT') throw new HttpError(409, 'Phiếu đã gửi, không sửa được. Muốn sửa thì bấm Rút Lại hoặc nhờ quản lý trả lại'); const tasks = cleanTasks(input?.tasks), changed = review.plan?.status === 'OK' && planKey(tasks) !== planKey(review.tasks); return applyScores({ ...review, tasks, ...(changed ? { plan: { status: 'CHANGED' } } : {}) }, input?.criteria, 'self'); };
// ----- Duyệt kế hoạch đầu kỳ (không bắt buộc trước khi tự đánh giá) -----
// plan: null | { status: SENT chờ duyệt | OK đã duyệt | RETURN cần bổ sung | REJECT bị từ chối | CHANGED sửa sau khi duyệt, by, name, at, comment, late }
// Lên kế hoạch muộn vẫn được: phiếu gửi đánh giá khi kế hoạch chưa duyệt thì quản lý chấm điểm cũng là duyệt kế hoạch (late).
const planKey = (tasks) => JSON.stringify(tasks.map(t => [t.title, t.output, t.due, t.dueNote]));
const hashOf = (tasks) => crypto.createHash('sha1').update(planKey(tasks)).digest('hex');
const assertRedone = (review) => { if (review.plan?.status === 'REJECT' && review.plan.key === hashOf(review.tasks)) throw new HttpError(400, 'Kế hoạch này đã bị từ chối, vui lòng lập lại trước khi gửi'); };
function checkPlan(review) {
  if (!review.tasks.length) throw new HttpError(400, 'Vui lòng nhập ít nhất một công việc');
  const noTitle = review.tasks.findIndex(t => !t.title); if (noTitle >= 0) throw new HttpError(400, `Công việc ${noTitle + 1} chưa nhập tên`);
}
function sendPlan(review, person, user, ctx, at) {
  if (review.status !== 'DRAFT') throw new HttpError(409, 'Phiếu này đã gửi đánh giá rồi'); checkPlan(review);
  if (review.plan?.status === 'OK') throw new HttpError(409, 'Kế hoạch này đã được duyệt'); assertRedone(review); if (!nextOf(review, person, ctx)) throw Object.assign(new HttpError(400, 'Chưa có ai đánh giá KPI cho bạn. Quản trị viên đã được báo để khai ở Cấu Hình Đánh Giá KPI'), { noApprover: 'phiếu KPI' });
  return stamp({ ...review, plan: { status: 'SENT', at } }, user, 'PLAN_SEND', at);
}
const canDecidePlan = (review, person, user, ctx) => review?.status === 'DRAFT' && review.plan?.status === 'SENT' && person.user?.username !== user.username && (isHrOf(person.user, user, ctx) || levelOf(person, user, ctx) > 0);
// action: OK duyệt | RETURN yêu cầu bổ sung | REJECT từ chối (phải lập lại, không gửi lại nguyên bản cũ được)
function decidePlan(review, person, user, ctx, action, reason, at) {
  if (!['OK', 'RETURN', 'REJECT'].includes(action)) throw new HttpError(400, 'Chưa chọn cách xử lý'); const ok = action === 'OK';
  if (!canDecidePlan(review, person, user, ctx)) throw new HttpError(403, 'Kế hoạch này không chờ bạn duyệt');
  const comment = text(reason, 1000); if (!ok && !comment) throw new HttpError(400, action === 'REJECT' ? 'Vui lòng nhập lý do từ chối' : 'Vui lòng ghi rõ cần bổ sung gì');
  return stamp({ ...review, plan: { status: action, ...(action === 'REJECT' ? { key: hashOf(review.tasks) } : {}), by: user.username, name: user.name || user.username, at, ...(comment ? { comment } : {}) } }, user, `PLAN_${action}`, at, comment ? { comment } : {});
}

// ----- Nhân Sự điều chỉnh -----
// adjust: [{ id, criterion, percent (âm là trừ), note, by, name, at }] ; cộng vào điểm quản lý của đúng tiêu chuẩn, kết quả phải nằm trong 0..điểm chuẩn.
const MAX_ADJUST = 20;
function cleanAdjust(review, list, user, at) {
  const rows = Array.isArray(list) ? list : []; if (rows.length > MAX_ADJUST) throw new HttpError(400, `Tối đa ${MAX_ADJUST} dòng điều chỉnh`); const old = new Map((review.adjust || []).map(a => [a.id, a]));
  return rows.map((a, i) => {
    const c = review.criteria.find(x => x.id === String(a?.criterion || '')); if (!c) throw new HttpError(400, `Điều chỉnh dòng ${i + 1}: vui lòng chọn tiêu chuẩn`);
    const percent = Number(a.percent); if (a.percent === '' || a.percent === null || !Number.isFinite(percent) || !round1(percent) || Math.abs(percent) > 100) throw new HttpError(400, `Điều chỉnh dòng ${i + 1}: tỷ lệ phải lớn hơn 0% và không quá 100%`);
    const note = text(a.note, 1000); if (!note) throw new HttpError(400, `Điều chỉnh dòng ${i + 1}: vui lòng ghi lý do`);
    const same = old.get(String(a.id || '')); old.delete(same?.id); if (same && same.criterion === c.id && same.percent === round1(percent) && same.note === note) return same; // dòng không đổi giữ người và giờ ghi cũ
    return { id: crypto.randomBytes(5).toString('hex'), criterion: c.id, percent: round1(percent), note, by: user.username, name: user.name || user.username, at };
  });
}
const adjustOf = (review, id) => round1((review.adjust || []).filter(a => a.criterion === id).reduce((s, a) => s + a.percent, 0));
// ----- Chốt sau khi ký bên ngoài (v33.99) -----
// Phiếu có cấp ký giấy vẫn đi đúng luồng thường: cấp ký giấy ký trên phiếu in, rồi Nhân Sự xác nhận một lần ở cuối. Lần đó phải kèm ngày ký, bản scan, và trừ cộng theo ý kiến người ký. Xong là DONE, kèm ended { on, by, name, at }.
// SIGN: phiếu đã kết thúc theo bản ký rồi được Nhân Sự mở lại, chờ nhập lại bản ký.
// Dòng trừ cộng của bước này nằm chung trong adjust, mang sign: true (chốt ở phiếu) hoặc sheet: mã bảng tổng hợp (chốt ở bảng); criterion rỗng là trừ thẳng vào tổng điểm.
// Phiếu hợp lệ trước 33.99 là DONE có outside mà không có ended: giữ nguyên, coi như đã kết thúc.
const isLast = (a) => !!(a.sign || a.sheet), lastOf = (review) => round1((review.adjust || []).filter(isLast).reduce((s, a) => s + a.percent, 0));
function cleanLast(review, list, user, at) {
  const rows = Array.isArray(list) ? list : []; if (rows.length > MAX_ADJUST) throw new HttpError(400, `Tối đa ${MAX_ADJUST} dòng trừ, cộng`);
  return rows.map((a, i) => {
    const criterion = String(a?.criterion || ''), percent = Number(a?.percent), note = text(a?.note, 1000); if (criterion && !review.criteria.some(c => c.id === criterion)) throw new HttpError(400, `Dòng ${i + 1}: tiêu chuẩn không có trong phiếu`);
    if (!Number.isFinite(percent) || !round1(percent) || Math.abs(percent) > 100) throw new HttpError(400, `Dòng ${i + 1}: tỷ lệ phải lớn hơn 0% và không quá 100%`); if (!note) throw new HttpError(400, `Dòng ${i + 1}: vui lòng ghi lý do`);
    return { id: crypto.randomBytes(5).toString('hex'), criterion, percent: round1(percent), note, sign: true, by: user.username, name: user.name || user.username, at };
  });
}
const mayClose = (person, user, ctx) => isHrOf(person.user, user, ctx) && person.user?.username !== user.username;
// Tới lượt người này xác nhận cuối một phiếu có cấp ký giấy.
const isInkTurn = (review, person, user, ctx) => { const t = turnOf(review, person, user, ctx); return !!t && !t.care && ['DONE', 'END'].includes(t.sendTo) && outsideOf(person, ctx).length > 0; };
const canFinalize = (review, person, user, ctx) => (review?.status === 'SIGN' && mayClose(person, user, ctx)) || isInkTurn(review, person, user, ctx), canReopen = (review, person, user, ctx) => review?.status === 'DONE' && !!review.ended && mayClose(person, user, ctx);
// input: { on, fileUrl, fileName, adjust } ; effect: như approve(), cho phiếu chưa ai chấm trên hệ thống.
function finalize(review, person, user, ctx, input, config, today, at, effect) {
  if (review?.status === 'DONE') throw new HttpError(409, 'Phiếu này đã kết thúc'); if (!canFinalize(review, person, user, ctx)) throw new HttpError(403, 'Phiếu này không chờ bạn nhập bản ký'); const on = String(input?.on || '');
  if (!isDay(on) || on > today) throw new HttpError(400, 'Vui lòng chọn ngày ký, không sau hôm nay'); if (!input.fileUrl) throw new HttpError(400, 'Vui lòng tải lên bản đã ký (PDF hoặc ảnh)');
  const who = { by: user.username, name: user.name || user.username, at }, signed = { on, fileUrl: input.fileUrl, fileName: text(input.fileName, 200) || 'Bản đã ký', ...who }, first = review.status === 'REVIEW', step = first ? nextOf(review, person, ctx) : null, from = first ? approve(review, person, user, ctx, {}, config, at, effect, true) : review, next = { ...from, status: 'DONE', doneAt: at, adjust: [...(from.adjust || []), ...cleanLast(from, input.adjust, user, at)], outside: from.outside.map(o => ({ ...o, signed })), ended: { on, ...who } };
  next.finalScore = finalOf(next); next.grade = gradeOf(next.finalScore, config); return stamp(next, user, first ? 'APPROVE' : 'FINAL', at, { score: next.finalScore, on, ...(first ? (step.hr ? { level: null, sendTo: 'DONE' } : { level: step.no, passed: from.passed.filter(id => !(review.passed || []).includes(id)), sendTo: 'END' }) : {}), ...(next.adjust.some(isLast) ? { comment: adjustText({ ...next, adjust: next.adjust.filter(isLast) }) } : {}) });
}
// Bỏ chốt: về lại chờ bản ký, bỏ bản đã ký và các dòng trừ cộng của bước chốt.
const unclose = (review) => { const { ended, ...x } = review, next = { ...x, status: 'SIGN', grade: null, doneAt: null, adjust: (x.adjust || []).filter(a => !isLast(a)), outside: (x.outside || []).map(({ signed, ...o }) => o) }; next.finalScore = finalOf(next); return next; };
function reopen(review, person, user, ctx, at) { if (!canReopen(review, person, user, ctx)) throw new HttpError(403, 'Phiếu này không mở lại bước chốt được'); return stamp(unclose(review), user, 'REOPEN', at); }
// Kết quả từ bảng tổng hợp. Làm lại nhiều lần vẫn ra một kết quả. change: { percent, note } hoặc null ; x: { id, on, dept }.
function undoSheet(review, id, user, config, at) {
  if (!(review.adjust || []).some(a => a.sheet === id)) return review;
  const next = { ...review, adjust: review.adjust.filter(a => a.sheet !== id) }; next.finalScore = finalOf(next); next.grade = gradeOf(next.finalScore, config); return stamp(next, user, 'REOPEN', at, { sheet: id });
}
function applySheet(review, x, change, user, config, at) {
  const base = undoSheet(review, x.id, user, config, at); if (base.status !== 'DONE') throw new HttpError(409, 'Có phiếu trong bảng vừa bị trả lại, vui lòng trả lại bảng rồi lập lại'); if (!change) return base;
  const who = { by: user.username, name: user.name || user.username, at }, next = { ...base, adjust: [...(base.adjust || []), { id: crypto.randomBytes(5).toString('hex'), criterion: '', percent: change.percent, note: change.note, sheet: x.id, ...who }] };
  next.finalScore = finalOf(next); next.grade = gradeOf(next.finalScore, config); return stamp(next, user, 'FINAL', at, { score: next.finalScore, on: x.on, sheet: x.id, comment: `${change.percent < 0 ? '−' : '+'}${String(Math.abs(change.percent)).replace('.', ',')}%: ${change.note}` });
}
// Điểm cuối = điểm quản lý + điều chỉnh của Nhân Sự - phần trừ vượt điểm chuẩn + phần trừ cộng thẳng vào tổng điểm.
function finalOf(review) {
  let sum = 0;
  for (const c of review.criteria) { const v = round1(c.mgr + adjustOf(review, c.id)); if (v < 0) throw new HttpError(400, `"${c.name}": quản lý chấm ${c.mgr}%, chỉ trừ được tối đa ${c.mgr}%`); if (v > c.weight) throw new HttpError(400, `"${c.name}": chỉ cộng được tối đa ${round1(c.weight - c.mgr)}% vì điểm chuẩn là ${c.weight}%`); sum += v; }
  const base = round1(Math.max(0, sum - (review.overflow || 0))), whole = adjustOf(review, ''), top = round1(review.criteria.reduce((s, c) => s + c.weight, 0)); if (!whole) return base;
  if (base + whole < 0) throw new HttpError(400, `Chỉ trừ được tối đa ${base}% vì KPI đang là ${base}%`); if (round1(base + whole) > top) throw new HttpError(400, `Chỉ cộng được tối đa ${round1(top - base)}% vì KPI đang là ${base}%`); return round1(base + whole);
}
const adjustText = (review) => (review.adjust || []).map(a => `${a.percent < 0 ? '−' : '+'}${String(Math.abs(a.percent)).replace('.', ',')}% ${a.criterion ? `"${review.criteria.find(c => c.id === a.criterion)?.name || ''}"` : 'tổng điểm'}: ${a.note}`).join('; ');
const signature = (list) => JSON.stringify((list || []).map(a => a.id));
// Phiếu đã hoàn tất hoặc đang chờ bản ký, kỳ còn mở: Nhân Sự vẫn điều chỉnh được. Đã chốt theo bản ký thì phải mở lại bước chốt trước. list là toàn bộ các dòng sau khi sửa.
const canAdjustDone = (review, person, user, ctx) => ['DONE', 'SIGN'].includes(review?.status) && !review.ended && isHrOf(person.user, user, ctx) && person.user?.username !== user.username;
function adjustDone(review, person, user, ctx, list, config, at) {
  if (!canAdjustDone(review, person, user, ctx)) throw new HttpError(403, 'Chỉ Nhân Sự mới điều chỉnh được phiếu đã hoàn tất');
  const next = { ...review, adjust: cleanAdjust(review, list, user, at) }; if (signature(next.adjust) === signature(review.adjust)) throw new HttpError(400, 'Chưa có thay đổi nào');
  next.finalScore = finalOf(next); next.grade = next.status === 'DONE' ? gradeOf(next.finalScore, config) : null; if (next.outside) next.outside = next.outside.map(({ signed, ...x }) => x); // điểm đổi thì bản đã ký trên giấy không còn đúng
  return stamp(next, user, 'ADJUST', at, { score: next.finalScore, comment: adjustText(next) || 'Bỏ hết điều chỉnh' });
}

// ----- Đang chờ ai -----
// → { no, id, users } cấp quản lý ; { ..., care: true, pending: [{ store, users }] } các siêu thị phụ trách chưa đánh giá ; { hr: true, users } ; null: không còn ai khác đánh giá.
// Siêu thị đã đánh giá ghi trong passed là "<mã cấp>@<siêu thị>", đủ mọi siêu thị thì ghi thêm mã cấp. Siêu thị mất người đánh giá, hoặc nhân viên bị bỏ hết siêu thị phụ trách giữa chừng thì phiếu đứng chờ, không bỏ qua. Cấp ký bên ngoài không dừng ở đây.
function nextOf(review, person, ctx) {
  const steps = flow.planOf(person.user, ctx).steps, done = steps.map(s => (review.passed || []).includes(s.id)).lastIndexOf(true);
  const pendingOf = (s) => (s.care ? s.parts.filter(p => !(review.passed || []).includes(`${s.id}@${p.store}`)) : []);
  const step = steps.find((s, i) => i > done && (s.care ? pendingOf(s).length || !s.parts.length : s.users.length)); if (step?.care) { const pending = pendingOf(step); return { ...step, pending, users: [...new Set(pending.flatMap(p => p.users))] }; } if (step) return step;
  const { users } = hrOf(person.user, ctx); return users.length ? { hr: true, users } : null;
}
// Ai duyệt kế hoạch đầu kỳ: cấp quản lý đầu tiên trên hệ thống, không gồm siêu thị phụ trách ; không có thì Nhân Sự.
const planUsersOf = (person, ctx) => flow.planOf(person.user, ctx).steps.find(s => !s.care && s.users.length)?.users || hrOf(person.user, ctx).users;
const isIn = (users, user) => users.some(u => u.username === user.username);
// Tên người xác nhận bước Nhân Sự khi có chọn đích danh; theo quyền thì để trống, màn hình chỉ ghi "Nhân Sự".
const hrNames = (person, ctx) => { const hr = hrOf(person.user, ctx); return hr.picked ? hr.users.map(u => u.name || u.username).join(', ') : ''; };
function turnOf(review, person, user, ctx) {
  if (review?.status !== 'REVIEW' || person.user?.username === user.username) return null;
  const next = nextOf(review, person, ctx);
  if (!next || !isIn(next.users, user)) return null;
  if (next.care) { // một siêu thị phụ trách: chỉ xác nhận phần của siêu thị mình, chưa chốt điểm
    const stores = next.pending.filter(p => isIn(p.users, user)).map(p => p.store), rest = next.pending.filter(p => !stores.includes(p.store)), after = rest.length ? null : nextOf({ ...review, passed: [...(review.passed || []), next.id] }, person, ctx);
    return { hr: false, care: true, stores, needScore: false, adjust: false, sendTo: 'STORE', restStores: rest.map(p => p.store), nextNames: !after ? '' : after.hr ? `Nhân Sự${hrNames(person, ctx) ? `: ${hrNames(person, ctx)}` : ''}` : after.users.map(u => u.name || u.username).join(', ') };
  }
  const p = passed(review, person, user, ctx); return { hr: !!next.hr, needScore: !review.scoredBy, adjust: isHrOf(person.user, user, ctx) && p.done, sendTo: p.sendTo, hrNames: hrNames(person, ctx), nextNames: p.after && !p.after.hr ? p.after.users.map(u => u.name || u.username).join(', ') : '' }; // adjust: bấm xong là hoàn tất phiếu và là Nhân Sự
}
// sendTo: LEVEL còn cấp quản lý sau, chỉ xác nhận đánh giá xong ; HR là cấp quản lý cuối, xác nhận và gửi Nhân Sự ; DONE Nhân Sự xác nhận, hoàn tất phiếu ; BOTH quản lý cấp cuối cũng là Nhân Sự, một lần bấm là hoàn tất ; END không còn Nhân Sự nào khác để xác nhận.
// Người này duyệt cấp đang chờ thì phiếu tới đâu. Cấp liền sau cũng do chính người này đánh giá thì qua luôn, không bắt bấm lại.
function passed(review, person, user, ctx) {
  const now = nextOf(review, person, ctx), ids = [...(review.passed || []), ...(now.hr ? [] : [now.id])], at = () => nextOf({ ...review, passed: ids }, person, ctx);
  let w = now.hr ? null : at(); while (w && !w.hr && !w.care && isIn(w.users, user)) { ids.push(w.id); w = at(); }
  // Có cấp ký giấy thì quản lý kiêm Nhân Sự không xong luôn hai bước: còn phải chờ chữ ký rồi mới tới bước Nhân Sự.
  const done = !w || (w.hr && isIn(w.users, user) && (!!now.hr || !outsideOf(person, ctx).length)); return { now, ids, done, after: done ? null : w, sendTo: !done ? (w.hr ? 'HR' : 'LEVEL') : now.hr ? 'DONE' : w ? 'BOTH' : 'END' };
}
const SIGNED = new Set(['PLAN_SEND', 'PLAN_OK', 'SUBMIT', 'STORE', 'APPROVE', 'ADJUST', 'FINAL']); // các lượt có chữ ký điện tử (lib/esign.js)
const stamp = (review, user, action, at, more = {}) => ({ ...review, log: [...(review.log || []), { action, by: user.username, name: user.name || user.username, at, ...more, ...(SIGNED.has(action) ? { hash: esign.hashOf(review, action, user.username, at) } : {}) }].slice(-200) });
function submit(review, person, user, ctx, at) {
  if (review.status !== 'DRAFT') throw new HttpError(409, 'Phiếu này đã gửi rồi');
  checkPlan(review); assertRedone(review);
  const miss = review.criteria.find(c => c.self === null); if (miss) throw new HttpError(400, `Vui lòng tự chấm điểm "${miss.name}"`);
  const next = { ...review, status: 'REVIEW', returned: null, passed: [], scoredBy: null, finalScore: null, inkScore: null, adjust: [], unit: { dept: person.dept, jobTitle: person.jobTitle, block: person.block } }; // unit: đơn vị lúc gửi, dùng cho báo cáo và kỳ KPI dù sau này chuyển nơi khác
  if (!nextOf(next, person, ctx)) throw Object.assign(new HttpError(400, 'Chưa có ai đánh giá KPI cho bạn. Quản trị viên đã được báo để khai ở Cấu Hình Đánh Giá KPI'), { noApprover: 'phiếu KPI' });
  return stamp(next, user, 'SUBMIT', at);
}
function recall(review, user, at) {
  if (review.status !== 'REVIEW' || review.scoredBy || review.passed?.length) throw new HttpError(409, 'Quản lý đã đánh giá phiếu này, không rút lại được');
  return stamp({ ...review, status: 'DRAFT', unit: null }, user, 'RECALL', at);
}
function saveManagerScores(review, person, user, ctx, list) {
  const turn = turnOf(review, person, user, ctx); if (!turn) throw new HttpError(403, 'Phiếu này không chờ bạn đánh giá');
  if (!turn.needScore) throw new HttpError(409, 'Phiếu này đã được chấm điểm từng tiêu chuẩn');
  return applyNotes(review, list);
}
// Quản lý chỉ ghi chú từng tiêu chuẩn.
const applyNotes = (review, list) => { const by = new Map((Array.isArray(list) ? list : []).map(x => [String(x?.id), x])); return { ...review, criteria: review.criteria.map(c => (by.has(c.id) ? { ...c, mgrNote: text(by.get(c.id).mgrNote, 1000) } : c)) }; };
// Các cấp ký bên ngoài của phiếu: [{ id, no, signers: [{ name, title }], signed?: { on, by, name, at, fileUrl, fileName } }]. Phiếu hoàn tất thì giữ bản lúc đó, sửa cấu hình sau này không đổi chân ký.
const outsideOf = (person, ctx) => flow.planOf(person.user, ctx).steps.filter(s => s.paper).map(({ id, no, signers }) => ({ id, no, signers }));
// Nhân Sự ghi nhận đã có chữ ký giấy. input null: bỏ ghi nhận.
function markSigned(review, person, user, ctx, id, input, today, at) {
  if (!canMarkSigned(review, person, user, ctx)) throw new HttpError(403, 'Chỉ Nhân Sự ghi nhận được, sau khi phiếu đã hoàn tất');
  const row = (review.outside || []).find(x => x.id === id); if (!row) throw new HttpError(404, 'Phiếu này không có chân ký bên ngoài đó'); const on = String(input?.on || '');
  if (input && (!isDay(on) || on > today)) throw new HttpError(400, 'Vui lòng chọn ngày ký, không sau hôm nay');
  const signed = input ? { on, ...(input.fileUrl ? { fileUrl: input.fileUrl, fileName: text(input.fileName, 200) || 'Bản đã ký' } : {}), by: user.username, name: user.name || user.username, at } : undefined;
  return stamp({ ...review, outside: review.outside.map(x => (x === row ? { ...x, signed } : x)) }, user, input ? 'SIGNED' : 'UNSIGNED', at);
}
// Chỉ cho phiếu hợp lệ trước 33.99: ghi nhận bản ký để lưu, không đổi điểm.
const canMarkSigned = (review, person, user, ctx) => review?.status === 'DONE' && !review.ended && !!review.outside?.length && isHrOf(person.user, user, ctx) && person.user?.username !== user.username;
// input: { criteria (ghi chú của cấp đầu), comment, adjust (Nhân Sự) } ; effect: kết quả effectOn của nhật ký kỳ đó { rows: [{ suggest }], overflow } ; overflow là phần trừ vượt điểm chuẩn, trừ thẳng vào tổng điểm.
// ink: gọi từ finalize(), đã có bản ký ; trả phiếu chưa ghi lịch sử.
function approve(review, person, user, ctx, input, config, at, effect, ink = false) {
  const turn = turnOf(review, person, user, ctx); if (!turn) throw new HttpError(403, 'Phiếu này không chờ bạn đánh giá');
  let next = review; const comment = text(input?.comment, 1000);
  if (turn.care) {
    const now = nextOf(review, person, ctx), passed = [...(review.passed || []), ...turn.stores.map(s => `${now.id}@${s}`), ...(turn.restStores.length ? [] : [now.id])], done = { ...review, passed };
    if (!nextOf(done, person, ctx)) throw new HttpError(409, 'Chưa có Nhân Sự nào xác nhận được phiếu này, vui lòng báo quản trị viên'); return stamp(done, user, 'STORE', at, { stores: turn.stores, ...(comment ? { comment } : {}) });
  }
  if (turn.needScore) {
    const { overflow } = effect; next = applyNotes(review, input?.criteria); next = { ...next, criteria: next.criteria.map((c, i) => ({ ...c, mgr: effect.rows[i].suggest })) };
    next = { ...next, scoredBy: user.username, scoredByName: user.name || user.username, overflow, finalScore: round1(Math.max(0, total(next.criteria, 'mgr') - overflow)), ...(review.plan?.status === 'OK' ? {} : { plan: { status: 'OK', by: user.username, name: user.name || user.username, at, late: true } }) };
  }
  const { now, ids, done, sendTo } = passed(review, person, user, ctx), outside = done ? outsideOf(person, ctx) : []; if (outside.length && !ink) throw new HttpError(400, 'Phiếu này ký trên giấy: mở phiếu, nhập bản đã ký rồi xác nhận'); next = { ...next, passed: ids }; if (ink) return { ...next, outside };
  if (input?.adjust?.length) { if (!turn.adjust) throw new HttpError(403, 'Chỉ Nhân Sự mới được trừ, cộng điều chỉnh khi hoàn tất phiếu'); next.adjust = cleanAdjust(next, input.adjust, user, at); next.finalScore = finalOf(next); next = stamp(next, user, 'ADJUST', at, { score: next.finalScore, comment: adjustText(next) }); }
  if (done) next = { ...next, status: 'DONE', grade: gradeOf(next.finalScore, config), doneAt: at, outside };
  return stamp(next, user, 'APPROVE', at, { score: next.finalScore, level: now.hr ? null : now.no, passed: ids.filter(id => !(review.passed || []).includes(id)), sendTo, ...(comment ? { comment } : {}) });
}
// Đưa phiếu về nhân viên. MORE yêu cầu bổ sung: giữ điểm đã tự chấm ; REJECT từ chối: phải tự chấm lại. Phiếu đã hoàn tất thì chỉ Nhân Sự mở lại được.
function giveBack(review, person, user, ctx, kind, reason, at) {
  if (!['MORE', 'REJECT'].includes(kind)) throw new HttpError(400, 'Chưa chọn cách xử lý'); const why = text(reason, 1000), reject = kind === 'REJECT', turn = turnOf(review, person, user, ctx); if (!why) throw new HttpError(400, reject ? 'Vui lòng nhập lý do từ chối' : 'Vui lòng ghi rõ cần bổ sung gì');
  if (!(turn || (['DONE', 'SIGN'].includes(review.status) && isHrOf(person.user, user, ctx) && person.user?.username !== user.username))) throw new HttpError(403, 'Bạn không xử lý được phiếu này');
  return stamp({ ...review, ...(reject ? { criteria: review.criteria.map(c => ({ ...c, self: null })) } : {}), returned: { kind, by: user.username, name: user.name || user.username, at, comment: why }, status: 'DRAFT', passed: [], scoredBy: null, scoredByName: null, overflow: 0, finalScore: null, grade: null, doneAt: null, adjust: [], outside: null, ended: null, unit: null }, user, reject ? 'REJECT' : 'RETURN', at, { comment: why, ...(turn?.care ? { stores: turn.stores } : {}) }); // stores: trả lại với tư cách siêu thị phụ trách
}

// ----- Ai xem được, xem gì -----
// Cấp mấy trong chuỗi đánh giá người này: 1 = quản lý trực tiếp, từ 2 = cấp trên, 0 = không phải. Siêu thị phụ trách không tính vào đây (careStoresOf).
function levelOf(person, user, ctx) { const steps = flow.planOf(person.user, ctx).steps.filter(s => s.users.length && !s.care), i = steps.findIndex(s => isIn(s.users, user)); return i + 1; }
const canView = (review, person, user, ctx) => person.user?.username === user.username || ctx.hr(user) || isHrOf(person.user, user, ctx) || levelOf(person, user, ctx) > 0 || careStoresOf(person.user, user, ctx).length > 0 || (review?.log || []).some(l => l.by === user.username && l.action !== 'IMPORT');
const STAGE = { NONE: 'Chưa lập kế hoạch', PLAN: 'Đang lập kế hoạch', PLAN_WAIT: 'Chờ duyệt kế hoạch', PLANNED: 'Đã duyệt kế hoạch', MORE: 'Cần bổ sung', REJECTED: 'Bị từ chối', SELF: 'Đang tự đánh giá', STORES: 'Chờ các siêu thị', LEVEL1: 'Chờ quản lý trực tiếp', UPPER: 'Chờ quản lý cấp trên', HR: 'Chờ Nhân Sự', STUCK: 'Chưa có người đánh giá', SIGN: 'Chờ ký giấy, chưa kết thúc', HELD: 'Chờ chốt bảng tổng hợp, chưa kết thúc', DONE: 'Hoàn tất' };
function stageOf(review, person, ctx) {
  if (!review) return 'NONE';
  if (review.status === 'DONE' || review.status === 'SIGN') return review.status;
  if (review.status === 'DRAFT') return review.plan?.status === 'SENT' ? 'PLAN_WAIT' : review.returned ? (review.returned.kind === 'REJECT' ? 'REJECTED' : 'MORE') : review.plan?.status === 'REJECT' ? 'REJECTED' : review.plan?.status === 'RETURN' ? 'MORE' : review.criteria.some(c => c.self !== null) ? 'SELF' : review.plan?.status === 'OK' ? 'PLANNED' : 'PLAN';
  const next = nextOf(review, person, ctx), ink = outsideOf(person, ctx).length > 0; if (ink && next && !next.hr && !next.care && next.users.some(u => isInkTurn(review, person, u, ctx))) return 'SIGN'; // không có Nhân Sự nào khác: quản lý cấp cuối nhập bản ký
  return !next || (next.care && (!next.pending.length || next.pending.some(p => !p.users.length))) ? 'STUCK' : next.care ? 'STORES' : next.hr ? (ink ? 'SIGN' : 'HR') : review.scoredBy ? 'UPPER' : 'LEVEL1';
}
// Nhân viên chỉ thấy điểm quản lý khi quản lý đã chấm xong, không thấy bản chấm dở.
// closed: kỳ chưa mở hoặc đã khoá, chỉ xem.
function view(review, person, user, ctx, config, closed = false) {
  const own = person.user?.username === user.username, hide = own && !review.scoredBy, next = review.status === 'REVIEW' ? nextOf(review, person, ctx) : null, turn = closed ? null : turnOf(review, person, user, ctx), stage = stageOf(review, person, ctx), adjusted = !!review.adjust?.length;
  const criteria = (hide ? review.criteria.map(c => ({ ...c, mgr: null, mgrNote: '' })) : review.criteria).map(c => (adjusted ? { ...c, hr: round1(c.mgr + adjustOf(review, c.id)) } : c)), selfTotal = total(criteria, 'self'), mgrTotal = total(criteria, 'mgr'), done = review.status === 'DONE', sign = review.status === 'SIGN';
  return { ...review, criteria, stage, stageText: STAGE[stage], selfTotal, mgrTotal, selfGrade: gradeOf(selfTotal, config), finalGrade: done ? review.grade : sign ? null : gradeOf(review.finalScore, config), draftGrade: sign ? gradeOf(review.finalScore, config) : null, canFinalize: !closed && canFinalize(review, person, user, ctx), canReopen: !closed && canReopen(review, person, user, ctx), waitingFor: next ? (next.care ? next.pending.map(p => `${p.store} (${p.users.map(u => u.name || u.username).join(', ') || 'chưa có người đánh giá'})`).join('; ') || 'chưa khai siêu thị phụ trách vào ngày cuối kỳ' : next.hr ? ['Nhân Sự', hrNames(person, ctx)].filter(Boolean).join(': ') : next.users.map(u => u.name || u.username).join(', ')) : '', turn, own, closed, adjustText: adjustText(review), canDecidePlan: !closed && canDecidePlan(review, person, user, ctx), canAdjust: !closed && canAdjustDone(review, person, user, ctx),
    canRecall: !closed && own && review.status === 'REVIEW' && !review.scoredBy && !review.passed?.length, canReturn: !!turn || (!closed && (done || sign) && isHrOf(person.user, user, ctx) && !own), canOpinion: !closed && own && !!review.scoredBy, outside: done || sign ? review.outside || [] : outsideOf(person, ctx), canMarkSigned: canMarkSigned(review, person, user, ctx) };
}
// Sự kiện ghi, sửa hoặc được duyệt sau khi phiếu đã sẵn sàng in trình ký: điểm có thể khác bản giấy. events: nhật ký đang có hiệu lực của kỳ.
// Phiếu gửi lần thứ mấy, lúc nào: in lên phiếu trình ký, để không nhận nhầm bản giấy của lần gửi trước.
const sentOf = (review) => { const l = (review.log || []).filter(x => x.action === 'SUBMIT'); return { times: l.length, at: l.at(-1)?.at || '' }; };
// inkScore: điểm theo nhật ký lúc phiếu bắt đầu chờ ký, để biết có lệch với lúc nhập bản ký không (kể cả khi sự kiện bị xoá).
const markInk = (review, person, ctx, effect) => (review.status === 'REVIEW' && !review.scoredBy && stageOf(review, person, ctx) === 'SIGN' ? { ...review, inkScore: round1(Math.max(0, effect.rows.reduce((s, x) => s + x.suggest, 0) - effect.overflow)) } : review);
const timeOf = (t) => { const m = /(\d{1,2}):(\d{2}):(\d{2}),? (\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t || ''); return m ? `${m[6]}${m[5].padStart(2, '0')}${m[4].padStart(2, '0')}${m[1].padStart(2, '0')}${m[2]}${m[3]}` : ''; };
function lateEvents(review, events) { if (review.status !== 'REVIEW' || review.scoredBy) return []; const since = timeOf((review.log || []).filter(l => ['SUBMIT', 'STORE', 'APPROVE'].includes(l.action)).at(-1)?.at); return !since ? [] : events.filter(e => [e.at, e.editedAt, e.approval?.at].some(t => timeOf(t) > since)); }
// Trung bình các tháng đã hoàn tất trong kỳ (tháng chưa hoàn tất không tính vào mẫu số).
function average(reviews, months) {
  const by = new Map(reviews.filter(r => r.status === 'DONE').map(r => [r.month, r])), scores = months.map(m => by.get(m)?.finalScore ?? null), have = scores.filter(s => s !== null), selfs = months.map(m => (by.has(m) ? total(by.get(m).criteria, 'self') : null)), haveSelf = selfs.filter(s => s !== null);
  const mean = (l) => (l.length ? round1(l.reduce((a, b) => a + b, 0) / l.length) : null);
  return { scores, selfs, count: have.length, average: mean(have), selfAverage: mean(haveSelf) };
}
const periodMonths = (year, part) => Array.from({ length: part === 'YEAR' ? 12 : 6 }, (_, i) => `${year}-${String(i + 1 + (part === 'H2' ? 6 : 0)).padStart(2, '0')}`);

module.exports = { sentOf, markInk, lateEvents, groupsOf, CONFIG_KEY, DEFAULT_CONFIG, STAGE, MAX_TASKS, round1, isMonth, isDay, addMonths, resolveConfig, cleanConfig, formFor, gradeOf, cleanTasks, total, newReview, syncForm, applyScores, applyDraft, nextOf, turnOf, planUsersOf, markSigned, isLast, lastOf, canFinalize, finalize, reopen, applySheet, undoSheet, stamp, submit, sendPlan, canDecidePlan, decidePlan, hrNames, recall, saveManagerScores, approve, adjustDone, adjustOf, adjustText, giveBack, levelOf, canView, stageOf, view, average, periodMonths, text };
