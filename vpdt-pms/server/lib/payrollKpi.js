// lib/payrollKpi.js — Lương tháng theo KPI và thưởng tháng 13 (v33.11). Hàm thuần, cấu hình ở AppData[CONFIG_KEY], xem qua routes/payrollKpi.js.
// Lương tháng: phần lương KPI = share% của lương sau khi trừ ngày nghỉ không lương; tiền trừ = cuts[loại]% của phần lương KPI đó. Chưa có KPI thì chưa trừ và báo Nhân Sự.
// Tháng 13: một kỳ lương riêng (periodMonth = 13), nên duyệt, chốt, công bố và xem phiếu dùng chung với kỳ lương thường. Tiền thưởng = lương × factors[hạng KPI trung bình năm] × số tháng làm / 12, trước thuế TNCN.
// Tắt (enabled = false) thì chỉ xem thử được, không đụng gì tới phiếu lương.
'use strict';
const { HttpError } = require('./httpErrors');
const { norm } = require('./attendanceFlow');
const { findContractsByEmployeeCode, findActiveContractByEmployeeCode, salaryForPeriod } = require('./laborContract');
const payroll = require('./payroll');

const CONFIG_KEY = 'payrollKpiConfig', { MONTH_13 } = payroll, MAX_RULES = 300;
const DEFAULT_CONFIG = {
  rev: 0,
  monthly: { enabled: false, from: '', share: 30, rules: [], cuts: { A: 0, B: 10, C: 20, D: 30 } },
  month13: { enabled: false, factors: { A: 1, B: 0.8, C: 0.5, D: 0 }, prorate: true, stay: true, minMonths: 3, base: 'DEC' }
};
const vnd = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`, num = (n) => String(n).replace('.', ','), round = (n) => Math.round(n + 1e-6), pad = (n) => String(n).padStart(2, '0'), vnDay = (d) => String(d).split('-').reverse().join('/');
const monthOf = (p) => `${p.periodYear}-${pad(p.periodMonth)}`, isMonth13 = (p) => Number(p?.periodMonth) === MONTH_13;

function resolveConfig(saved) {
  return { ...DEFAULT_CONFIG, ...(saved || {}), monthly: { ...DEFAULT_CONFIG.monthly, ...(saved?.monthly || {}) }, month13: { ...DEFAULT_CONFIG.month13, ...(saved?.month13 || {}) } };
}
// grades: xếp loại đang dùng ở Cấu Hình KPI. Loại nào cũng phải khai mức; loại cũ đã bỏ vẫn giữ mức để phiếu KPI cũ tính được.
function cleanConfig(input, old, grades) {
  const read = (v, label, min, max) => { const n = Number(v); if (v === '' || v === null || v === undefined || typeof v === 'boolean' || !Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} phải là số từ ${num(min)} đến ${num(max)}`); return Math.round(n * 100) / 100; };
  const m = input?.monthly || {}, y = input?.month13 || {}, byGrade = (src, prev, label, max) => ({ ...prev, ...Object.fromEntries(grades.map(g => [g, read(src?.[g], `${label} loại ${g}`, 0, max)])) }), seen = new Set();
  const rules = (Array.isArray(m.rules) ? m.rules : []).map(r => {
    const kind = r?.kind === 'PERSON' ? 'PERSON' : 'TITLE', key = String(r?.key || '').trim().slice(0, 200), id = `${kind}:${norm(key)}`;
    if (!key) throw new HttpError(400, 'Có dòng phần lương KPI riêng chưa chọn chức danh hoặc nhân viên'); if (seen.has(id)) throw new HttpError(400, `"${key}" đang có hai dòng phần lương KPI`); seen.add(id);
    return { kind, key, share: read(r.share, `Phần lương KPI của "${key}"`, 0, 99) };
  });
  if (rules.length > MAX_RULES) throw new HttpError(400, `Tối đa ${MAX_RULES} dòng phần lương KPI riêng`);
  const enabled = m.enabled === true, from = String(m.from || ''); if (enabled && !/^20\d\d-(0[1-9]|1[0-2])$/.test(from)) throw new HttpError(400, 'Vui lòng chọn tháng lương bắt đầu áp dụng KPI');
  if ((enabled || y.enabled === true) && !grades.length) throw new HttpError(400, 'Chưa có mốc xếp loại ở Đánh Giá KPI → Cấu Hình, vui lòng khai trước khi bật');
  return {
    monthly: { enabled, from: enabled || /^20\d\d-(0[1-9]|1[0-2])$/.test(from) ? from : '', share: read(m.share, 'Phần lương KPI mặc định', 0, 99), rules, cuts: byGrade(m.cuts, old.monthly.cuts, 'Mức trừ', 100) },
    month13: { enabled: y.enabled === true, factors: byGrade(y.factors, old.month13.factors, 'Hệ số thưởng', 12), prorate: y.prorate !== false, stay: y.stay !== false, minMonths: Math.round(read(y.minMonths, 'Số tháng KPI tối thiểu', 1, 12)), base: y.base === 'AVG' ? 'AVG' : 'DEC' }
  };
}
const ownRule = (config, code) => (code ? config.monthly.rules.find(r => r.kind === 'PERSON' && norm(r.key) === norm(code))?.share ?? null : null);
const applies = (config, period) => !isMonth13(period) && config.monthly.enabled && monthOf(period) >= config.monthly.from;
// Dòng khai riêng cho người ưu tiên hơn dòng chức danh, rồi mới tới mức mặc định.
function shareOf(config, code, title) {
  const of = (kind, key) => (key ? config.monthly.rules.find(r => r.kind === kind && norm(r.key) === norm(key)) : null);
  return (of('PERSON', code) || of('TITLE', title))?.share ?? config.monthly.share;
}

// ----- Lương tháng -----
// score: { status, score, grade } của phiếu KPI tháng đó, không có phiếu thì undefined. outside: kỳ KPI không áp dụng cho đơn vị này → off, không trừ và không tính là thiếu KPI.
// partial: vào làm, nghỉ việc hoặc đổi lương giữa tháng. Lương cơ bản chưa chia theo ngày (kế toán Điều Chỉnh tay), nên phần KPI cũng phải bù tay.
function monthlyInfo(details, score, share, config, outside = false) {
  const of = (c) => details.filter(d => d.componentCode === c).reduce((s, d) => s + d.amount, 0), base = of('BASIC_SALARY'), pay = Math.max(0, base - of('UNPAID_LEAVE_DEDUCT')), kpiSalary = round(pay * share / 100), partial = details.some(d => d.componentCode === 'BASIC_SALARY' && /giữa kỳ/.test(d.note || '')), row = { base, pay, share, kpiSalary, ...(partial ? { partial } : {}), score: null, grade: null, cut: 0, amount: 0 };
  if (outside && (!score || score.status === 'DRAFT')) return { ...row, off: true, missing: 'Không áp dụng KPI tháng này' };
  if (!score) return { ...row, missing: 'Chưa có phiếu KPI' }; if (score.status === 'SIGN') return { ...row, missing: 'KPI chờ bản ký, chưa kết thúc' }; if (score.status !== 'DONE') return { ...row, missing: 'Phiếu KPI chưa hoàn tất' };
  const done = { ...row, score: score.score, grade: score.grade }, cut = config.monthly.cuts[score.grade];
  if (!score.grade) return { ...done, missing: 'Phiếu KPI chưa có xếp loại' }; if (cut === undefined) return { ...done, missing: `Loại ${score.grade} chưa khai mức trừ` };
  return { ...done, cut, amount: round(kpiSalary * cut / 100) };
}
function applyMonthly(target, info, taxContext) {
  target.kpi = info;
  if (info.amount > 0) target.details.push({ componentCode: 'KPI_DEDUCT', amount: info.amount, note: `KPI ${num(info.score)}%, loại ${info.grade}: ${num(info.cut)}% × ${vnd(info.kpiSalary)} (${num(info.share)}% lương)${info.partial ? '. Tính trên đủ lương tháng, chưa chia theo ngày làm, kế toán kiểm tra lại' : ''}`, isManualAdjustment: false, createdAt: payroll.nowVN() });
  if (info.amount > 0) { payroll.recomputePersonalIncomeTax(target, taxContext); payroll.recomputePayslipTotals(target); }
  return target;
}

// ----- Thưởng tháng 13 -----
// Lần làm việc tính thưởng của năm: nghỉ hẳn rồi vào lại thì chỉ tính từ lần vào lại. → { hired, end } ; end = null là làm đến hết năm ; null là không làm ngày nào trong năm ; { why } là thiếu dữ liệu.
// Nghỉ đúng 31/12 hoặc sau đó là đã làm hết năm. Offboarding ghi theo tài khoản: tài khoản cũ của hồ sơ chỉ tính tới ngày đổi, vì sau đó có thể đã cấp cho người khác.
const { leaverCode } = require('./hrMovement');
const relinkDay = (r) => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(r.relinkedAt || ''); return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : '9999'; };
function employmentIn(year, profile, contracts, hrProcesses) {
  const first = `${year}-01-01`, last = `${year}-12-31`, uniq = (l) => [...new Set(l.filter(Boolean))].sort();
  const left = uniq(hrProcesses.filter(h => h.processType === 'OFFBOARDING' && h.status === 'COMPLETED' && h.employeeUsername && (leaverCode(h) ? leaverCode(h) === profile.employeeCode : h.employeeUsername === profile.username || (profile.accountRelinkHistory || []).some(r => r.oldUsername === h.employeeUsername && String(h.lastWorkingDate) <= relinkDay(r)))).map(h => h.lastWorkingDate)), starts = uniq([...contracts.map(c => c.startDate), ...(profile.rehireHistory || []).map(h => h.newStartDate)]);
  const out = left.filter(d => d < last).at(-1), back = out ? starts.find(d => d > out) : uniq((profile.rehireHistory || []).map(h => h.newStartDate)).filter(d => d <= last).at(-1), /* có ghi vào lại mà không thấy lần nghỉ: vẫn tính từ lần vào lại */ gone = profile.status === 'INACTIVE';
  if (out && !(back && back <= last)) { // nghỉ trong năm này hoặc trước đó, chưa vào lại trong năm
    const planned = hrProcesses.some(h => h.processType === 'OFFBOARDING' && h.lastWorkingDate === out && ['WAIT_END', 'ENDING'].includes(h.endPlan?.state) && leaverCode(h) === profile.employeeCode); // đã chốt ngày nghỉ, hồ sơ còn "Đang làm" tới hết ngày đó (v33.23)
    if (!gone && !back && !planned) return { why: `Đã nghỉ việc ngày ${vnDay(out)} và đang làm lại nhưng không có ngày vào lại trên hợp đồng` };
    if (out < first) return null; const before = left.filter(d => d < out).at(-1), hired = (before && starts.find(d => d > before && d <= out)) || starts[0];
    return hired && hired <= out ? { hired, end: out, again: !!before && hired > before } : hired ? { why: `Ngày vào làm trên hợp đồng (${vnDay(hired)}) sau ngày nghỉ việc ${vnDay(out)}` } : { why: 'Không có hợp đồng lao động nên không biết ngày vào làm' };
  }
  if (gone && !left.some(d => d >= last)) return { why: 'Hồ sơ đã nghỉ việc nhưng không có ngày nghỉ (chưa hoàn tất Offboarding)', old: true };
  const hired = back || starts[0]; return !hired ? { why: 'Không có hợp đồng lao động nên không biết ngày vào làm' } : hired > last ? null : { hired, end: null, again: !!back };
}
// data: { employeeProfiles, laborContracts, hrProcesses, payslips (mọi kỳ), payrollPeriods } ; scores: [{ employeeCode, month, status, score, grade }] cả năm ; gradeOf(điểm) theo mốc ở Cấu Hình KPI.
function computeMonth13(year, data, scores, config, gradeOf) {
  const c = config.month13, first = `${year}-01-01`, last = `${year}-12-31`, by = (list) => list.reduce((m, x) => { if (!m.has(x.employeeCode)) m.set(x.employeeCode, []); m.get(x.employeeCode).push(x); return m; }, new Map());
  const monthById = new Map(data.payrollPeriods.filter(p => p.periodYear === year && !isMonth13(p)).map(p => [p.id, p.periodMonth])), slips = by(data.payslips.filter(s => monthById.has(s.periodId))), kpi = by(scores.filter(s => s.status === 'DONE' && s.score !== null)), rows = [], skipped = [];
  for (const p of data.employeeProfiles) {
    const code = p.employeeCode; if (!code || !['ACTIVE', 'ON_LEAVE', 'INACTIVE'].includes(p.status)) continue;
    const skip = (reason) => skipped.push({ employeeCode: code, reason }), all = findContractsByEmployeeCode(data.laborContracts, code).filter(x => x.status !== 'DRAFT'), job = employmentIn(year, p, all, data.hrProcesses);
    if (!job || (job.old && !kpi.has(code) && !slips.has(code))) continue; // năm đó không làm; hồ sơ nghỉ đã lâu không rõ ngày thì chỉ báo khi năm đó có KPI hoặc phiếu lương
    if (job.why) { skip(job.why); continue; }
    const { hired, end } = job; if (c.stay && end) { skip(`Nghỉ việc ngày ${vnDay(end)}, trước 31/12`); continue; }
    // Hợp đồng của cuối năm đó, không lấy hợp đồng ký cho năm sau.
    const active = findActiveContractByEmployeeCode(data.laborContracts, code), past = all.filter(x => !x.startDate || x.startDate <= last), contract = active && (!active.startDate || active.startDate <= last) ? active : active || p.status === 'INACTIVE' ? past.sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')) || a.id - b.id).at(-1) : null, rate = contract?.contractType === 'PROBATION' && Number(contract.probationSalaryRate) > 0 ? Number(contract.probationSalaryRate) / 100 : 1;
    const paid = (slips.get(code) || []).map(s => ({ month: monthById.get(s.periodId), base: s.details.filter(d => d.componentCode === 'BASIC_SALARY').reduce((x, d) => x + d.amount, 0) })).filter(s => s.base > 0), dec = paid.find(s => s.month === 12);
    const salary = round(c.base === 'AVG' && paid.length ? paid.reduce((x, s) => x + s.base, 0) / paid.length : dec ? dec.base : (salaryForPeriod(contract, last) || 0) * rate);
    if (!salary) { skip('Không có hợp đồng lao động đang hiệu lực kèm lương cơ bản'); continue; }
    const list = kpi.get(code) || []; if (list.length < c.minMonths) { skip(`Mới có ${list.length} tháng KPI hoàn tất, cần ít nhất ${c.minMonths}`); continue; }
    const average = Math.round((list.reduce((x, s) => x + s.score, 0) / list.length + Number.EPSILON) * 10) / 10, grade = gradeOf(average), factor = config.month13.factors[grade]; // làm tròn một số lẻ như màn KPI 6 tháng, năm
    if (!grade) { skip(`KPI cả năm ${num(average)}% chưa có xếp loại`); continue; } if (factor === undefined) { skip(`Hạng ${grade} chưa khai hệ số thưởng`); continue; }
    const months = (end ? Number(end.slice(5, 7)) : 12) - (hired > first ? Number(hired.slice(5, 7)) : 1) + 1;
    // check: chỗ hệ thống không chắc, để kế toán xem lại trước khi gửi duyệt.
    const check = [], startMonth = hired > first ? hired.slice(0, 7) : null, worked = (kpi.get(code) || []).some(s => s.month < startMonth) || (slips.get(code) || []).some(s => monthById.get(s.periodId) < Number(hired.slice(5, 7)));
    if (startMonth && !job.again && (worked || !(all.some(x => x.contractType === 'PROBATION') || data.hrProcesses.some(h => h.processType === 'ONBOARDING' && h.employeeCode === code)))) check.push(worked ? `có KPI hoặc phiếu lương trước ngày vào làm ${vnDay(hired)} trên hợp đồng` : `ngày vào làm ${vnDay(hired)} lấy theo hợp đồng sớm nhất đang có`);
    if (!(c.base === 'AVG' ? paid.length : dec)) check.push('chưa có phiếu lương, dùng lương trên hợp đồng'); else if (c.base === 'AVG' && paid.length < months) check.push(`lương trung bình mới từ ${paid.length} phiếu lương`);
    rows.push({ employeeCode: code, employeeUsername: p.username || null, dept: contract?.dept || null, bonus: { salary, average, count: list.length, grade, factor, months, prorate: c.prorate, ...(check.length ? { check } : {}), amount: round(salary * factor * (c.prorate ? months / 12 : 1)) } });
  }
  return { rows, skipped };
}
function month13Payslip(period, row) {
  const b = row.bonus, details = [{ componentCode: 'BONUS_13', amount: b.amount, note: `KPI cả năm ${num(b.average)}% (${b.count} tháng), hạng ${b.grade}: ${vnd(b.salary)} × ${num(b.factor)}${b.prorate && b.months < 12 ? ` × ${b.months}/12 tháng` : ''}`, isManualAdjustment: false, createdAt: payroll.nowVN() }];
  return payroll.recomputePayslipTotals({ ...payroll.defaultPayslip(period, { employeeCode: row.employeeCode, employeeUsername: row.employeeUsername, dept: row.dept, workModel: null, workDays: null, standardDays: null, unpaidDays: 0, details }), kind: 'MONTH13', bonus13: b });
}

// Đổi tên chức danh, đổi mã nhân viên (lib/catalogRename.js). Tên mới đã có dòng riêng thì giữ dòng đó.
function renameRule(saved, kind, from, to) {
  const rules = saved?.monthly?.rules; if (!Array.isArray(rules) || !rules.some(r => r.kind === kind && norm(r.key) === norm(from))) return saved;
  const has = rules.some(r => r.kind === kind && norm(r.key) === norm(to) && norm(from) !== norm(to));
  return { ...saved, monthly: { ...saved.monthly, rules: rules.filter(r => !(has && r.kind === kind && norm(r.key) === norm(from))).map(r => (r.kind === kind && norm(r.key) === norm(from) ? { ...r, key: to } : r)) } };
}

module.exports = { CONFIG_KEY, DEFAULT_CONFIG, resolveConfig, cleanConfig, ownRule, applies, shareOf, monthlyInfo, applyMonthly, computeMonth13, month13Payslip, renameRule, isMonth13, monthOf, employmentIn };
