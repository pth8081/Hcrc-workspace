// lib/recruitReport.js — v33.75: số liệu tab Báo Cáo của Tuyển Dụng. Hàm thuần, chỉ trả số đếm, không trả thông tin cá nhân.
'use strict';
const R = require('./recruit'), { keyOf } = require('./recruitOnboarding');

const KINDS = ['REFERRAL', 'form', 'cv', 'unknown'];
// Ngày Việt Nam từ createdAt: hồ sơ form lưu ISO; bản ghi khác lưu "08:00:00 20/12/2026" hoặc ngược lại; quá cũ thì lấy theo mã (mã là thời điểm tạo).
function dayOf(x) {
  const s = String(x.createdAt || x.at || ''); if (/^\d{4}-\d\d-\d\dT/.test(s)) return R.vnDay(s);
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const id = Number(x.id); return id > 1.5e12 && id < 4e12 ? R.vnDay(id) : '';
}
const modeOf = (a, form) => (['form', 'cv'].includes(a.mode) ? a.mode : a.cv ? 'cv' : form?.modes && !!form.modes.form !== !!form.modes.cv ? (form.modes.cv ? 'cv' : 'form') : 'unknown');
const jobState = (j, today) => (j.status === 'FILLED' ? 'Đã tuyển đủ' : j.status === 'CLOSED' ? 'Đã đóng' : j.deadline && j.deadline < today ? 'Hết hạn nộp' : 'Đang tuyển');
const zero = () => Object.fromEntries(KINDS.map(k => [k, 0]));

// d: { jobs, forms, applications, referrals, requests, links, hiredBefore }; q: { from, to, job } với job = '' | 'NONE' | id.
// hiredBefore: mọi hồ sơ tự nộp đã đến nhận việc hoặc đã dừng, không theo khoảng ngày, để "Còn thiếu" tính trên mọi người đã tuyển tới nay và yêu cầu xoá tìm được tin của hồ sơ cũ.
function build(d, q, today = R.vnDay()) {
  const inRange = (day) => !!day && day >= q.from && day <= q.to, forms = new Map(d.forms.map(f => [String(f.id), f])), jobs = new Map(d.jobs.map(j => [j.id, j]));
  const fromApp = (a) => { const f = forms.get(String(a.formId)); return { source: 'FORM', id: a.id, code: a.code, kind: modeOf(a, f), jobId: f?.jobId || null, status: a.status, stop: a.stop, day: dayOf(a) }; };
  const fromRef = (r) => ({ source: 'REFERRAL', id: r.id, code: r.referralCode || `GT-${r.id}`, kind: 'REFERRAL', jobId: r.jobId || null, jobTitle: r.jobTitle, status: r.status, stop: r.stop, day: dayOf(r) });
  const ofJob = (jobId) => !q.job || (q.job === 'NONE' ? !jobId : String(jobId) === String(q.job));
  const refs = d.referrals.map(fromRef), apps = d.applications.map(fromApp), all = [...refs, ...apps].filter(c => ofJob(c.jobId)), list = all.filter(c => inRange(c.day));
  const hiredEver = new Map(); const seen = new Set();
  for (const c of [...refs, ...apps, ...d.hiredBefore.map(fromApp)]) { const k = keyOf(c); if (seen.has(k)) continue; seen.add(k); if (c.status === 'HIRED' && c.jobId) hiredEver.set(c.jobId, (hiredEver.get(c.jobId) || 0) + 1); }

  const jobRow = (id, title, state, slots, need) => ({ id, title, state, slots, need, ...zero(), total: 0, hired: 0, onboarding: 0, probation: 0, official: 0 });
  const rows = new Map(), rowOf = (c) => {
    const k = c.jobId || 'NONE'; if (!rows.has(k)) { const j = jobs.get(c.jobId); rows.set(k, j ? ofJobRow(j) : c.jobId ? jobRow(c.jobId, `${c.jobTitle || `Tin số ${c.jobId}`}`, 'Đã xoá tin', null, null) : jobRow(null, 'Form không gắn tin', '', null, null)); }
    return rows.get(k);
  };
  const ofJobRow = (j) => { const slots = Number(j.slots) > 0 ? Number(j.slots) : null; return jobRow(j.id, j.title, jobState(j, today), slots, slots === null ? null : j.status === 'OPEN' ? Math.max(0, slots - (hiredEver.get(j.id) || 0)) : 0); };
  const posted = d.jobs.filter(j => ofJob(j.id) && inRange(dayOf(j))); for (const j of posted) rows.set(j.id, ofJobRow(j));

  const steps = Object.fromEntries(['hired', 'onboarding', 'probation', 'official'].map(k => [k, zero()])), status = Object.fromEntries(Object.keys(R.STATUS).map(k => [k, zero()])), kinds = zero(), months = new Map();
  let earlyOnboarding = 0, erased = 0;
  for (const c of list) {
    const row = rowOf(c), month = c.day.slice(0, 7), add = (k) => { steps[k][c.kind]++; row[k]++; }; if (!months.has(month)) months.set(month, zero());
    kinds[c.kind]++; row[c.kind]++; row.total++; months.get(month)[c.kind]++; if (status[c.status]) status[c.status][c.kind]++; if (c.stop === 'ERASED') erased++;
    const l = d.links.get(keyOf(c)); if (c.status !== 'HIRED') { if (l) earlyOnboarding++; continue; }
    add('hired'); if (l) { add('onboarding'); if (l.probation !== null) add('probation'); if (l.official !== null) add('official'); }
  }
  const first = [...months.keys()].sort()[0], last = [...months.keys()].sort().at(-1); // tháng ở giữa không có hồ sơ vẫn hiện số 0
  if (first) for (let [y, m] = first.split('-').map(Number); ; m === 12 ? (y++, m = 1) : m++) { const k = `${y}-${String(m).padStart(2, '0')}`; if (!months.has(k)) months.set(k, zero()); if (k >= last) break; }

  const jobByCode = new Map([...refs, ...apps, ...d.hiredBefore.map(fromApp)].map(c => [c.code, c.jobId])), isErase = (r) => (r.kind === 'LOST' ? r.want : r.kind) === 'ERASE';
  const reqs = d.requests.filter(r => isErase(r) && inRange(dayOf(r)) && (!q.job || (r.ref && jobByCode.has(r.ref) && ofJob(jobByCode.get(r.ref))))), open = reqs.filter(r => ['WAIT', 'VERIFY'].includes(r.status));
  const made = d.forms.filter(f => ofJob(f.jobId || null) && inRange(dayOf(f))), sum = (l, k) => l.reduce((n, x) => n + (x[k] || 0), 0);
  const table = [...rows.values()].sort((a, b) => (a.id === null) - (b.id === null) || b.total - a.total || String(a.title).localeCompare(String(b.title), 'vi'));
  return {
    jobs: { posted: posted.length, open: posted.filter(j => jobState(j, today) === 'Đang tuyển').length, expired: posted.filter(j => jobState(j, today) === 'Hết hạn nộp').length, slots: sum(table, 'slots'), need: sum(table, 'need') },
    forms: { made: made.length, open: made.filter(f => R.isAccepting(f, today)).length, draft: made.filter(f => f.status === 'DRAFT').length },
    kinds, total: list.length, fresh: list.filter(c => c.status === 'NEW' && !c.stop).length, erased,
    erase: { asked: reqs.length, done: reqs.filter(r => r.status === 'DONE').length, rejected: reqs.filter(r => r.status === 'REJECTED').length, waiting: open.length, late: open.filter(r => r.due && r.due < today).length },
    steps, status, earlyOnboarding, months: [...months.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([month, n]) => ({ month, ...n })), table
  };
}
module.exports = { KINDS, dayOf, build };
