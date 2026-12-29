// lib/payrollContractCheck.js — v33.37: tiền trên hợp đồng (lương cơ bản, phụ cấp, mức đóng BHXH) có đổi sau lần Tính Lương cuối không. Hàm thuần.
// Mỗi phiếu lương ghi payBasis: số tiền trên hợp đồng đã dùng để tính. So với số lấy lại từ hợp đồng hiện tại cho đúng kỳ đó, nên không cần biết hợp đồng bị đổi bằng đường nào, và đổi rồi sửa về như cũ thì không báo.
'use strict';
const crypto = require('crypto');
const { ALLOWANCE_FIELD_LABELS } = require('./laborContract');
const payroll = require('./payroll');

const LABELS = { base: 'Lương cơ bản', insured: 'Mức lương đóng BHXH', noInsurance: 'Bảo hiểm', dependents: 'Số người phụ thuộc', standardDays: 'Ngày công chuẩn', ...ALLOWANCE_FIELD_LABELS };
// v33.39: số ở Cấu Hình Lương. Lúc Tính Lương, kỳ lương lưu calcRates là bộ số đã dùng; kỳ tính trước v33.39 không có nên không so được phần này.
const pct = (n) => `${n.toLocaleString('vi-VN')}%`, dong = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`, day = (n) => `${n.toLocaleString('vi-VN')} ngày`, times = (n) => n.toLocaleString('vi-VN');
const RATES = {
  bhxhPercent: ['Tỷ lệ BHXH', pct], bhytPercent: ['Tỷ lệ BHYT', pct], bhtnPercent: ['Tỷ lệ BHTN', pct], bhxhCap: ['Trần đóng BHXH', dong], insuranceOffDays: ['Không trích bảo hiểm khi nghỉ từ', day],
  personalDeduction: ['Giảm trừ bản thân', dong], dependentDeduction: ['Giảm trừ mỗi người phụ thuộc', dong], standardWorkDaysHo: ['Ngày công chuẩn HO', day], standardWorkDaysStore: ['Ngày công chuẩn Siêu Thị', day], standardHoursPerDay: ['Giờ chuẩn mỗi ngày', times],
  otMultiplierNormal: ['Hệ số OT thường', times], otMultiplierWeekend: ['Hệ số OT cuối tuần', times], otMultiplierHoliday: ['Hệ số OT lễ, tết', times]
};
const ratesOf = (config) => ({ ...Object.fromEntries(Object.keys(RATES).map(k => [k, Number(config[k]) || 0])), taxBrackets: config.taxBrackets });
const taxKey = (list) => JSON.stringify((list || []).map(b => [b.upTo == null ? null : Number(b.upTo), Number(b.rate)]));
// → [{ label, from, to, text }]
function rateChanges(period, rateConfig) {
  const was = period.calcRates, now = ratesOf(rateConfig); if (!was || Number(period.periodMonth) > 12) return [];
  const out = Object.entries(RATES).filter(([k]) => was[k] !== undefined && was[k] !== now[k]).map(([k, [label, fmt]]) => ({ label, from: was[k], to: now[k], text: `${fmt(was[k])} thành ${fmt(now[k])}` }));
  if (taxKey(was.taxBrackets) !== taxKey(now.taxBrackets)) out.push({ label: 'Biểu thuế TNCN', from: taxKey(was.taxBrackets), to: taxKey(now.taxBrackets), text: 'đã thay đổi' });
  return out;
}
// noInsurance (v33.38): người thử việc không bị trích bảo hiểm. Đổi khi hết thử việc hoặc khi bật tắt ở Cấu Hình Lương.
// Phiếu tính trước v33.37 chưa có payBasis: chỉ so lương cơ bản.
const basisOf = (slip) => slip.payBasis || { base: (slip.details || []).filter(d => d.componentCode === 'BASIC_SALARY').reduce((s, d) => s + (Number(d.amount) || 0), 0) };
// appData: không cần dữ liệu chấm công, làm thêm, đơn nghỉ. profiles: những người thuộc kỳ. → [{ employeeCode, items: [{ label, from, to }], added: chưa có phiếu mà nay tính được lương, removed: lý do nay không tính được dù đang có phiếu }]
// removed chỉ để báo, KHÔNG chặn: tính lại là người đó mất phiếu (VD nghỉ việc đầu tháng sau), kế toán tự quyết.
function contractChanges(period, slips, profiles, appData, currentConfig) {
  const rateConfig = { ...currentConfig, ...period.calcRates }; // tính bằng bộ số cũ để phần chung (rateChanges) không bị kể lại ở từng người
  if (Number(period.periodMonth) > 12) return []; // thưởng tháng 13 đã so riêng ở routes/payrollKpi.js
  const light = { ...appData, attendanceRecords: [], overtimeRequests: [], leaveRequests: [] }, have = new Map(slips.map(s => [s.employeeCode, s])), out = [];
  for (const p of profiles) {
    const now = payroll.computeEmployeePayslip(p.employeeCode, period, light, rateConfig), slip = have.get(p.employeeCode);
    have.delete(p.employeeCode);
    if (now.skipped) { if (slip) out.push({ employeeCode: p.employeeCode, items: [], removed: now.reason }); continue; }
    if (!slip) { out.push({ employeeCode: p.employeeCode, added: true, items: [{ label: LABELS.base, from: 0, to: now.payBasis.base }] }); continue; }
    const was = basisOf(slip), keys = slip.payBasis ? [...new Set([...Object.keys(was), ...Object.keys(now.payBasis)])] : ['base', 'noInsurance'];
    // Tháng đó nghỉ đủ ngày nên vốn không trích bảo hiểm: miễn trích hay không cũng ra cùng số.
    const offLimit = Number(rateConfig.insuranceOffDays ?? 14) || 0, noneAnyway = offLimit > 0 && (Number(slip.unpaidDays) || 0) + (Number(slip.bhxhDays) || 0) >= offLimit;
    const items = keys.filter(k => !(k === 'noInsurance' && noneAnyway) && k !== 'dependents' && (was[k] || 0) !== (now.payBasis[k] || 0)).map(k => ({ label: LABELS[k] || k, from: was[k] || 0, to: now.payBasis[k] || 0, ...(k === 'noInsurance' ? { text: now.payBasis[k] ? 'có trích thành không trích' : 'không trích thành có trích' } : {}) }));
    if (items.some(i => i.label === LABELS.noInsurance)) for (const i of items) if (i.label === LABELS.insured) i.hidden = true; // đã nói có trích hay không thì thôi kê mức đóng; vẫn giữ để signOf nhận ra khi đổi tiếp
    // Số người phụ thuộc: chỉ báo khi làm thuế khác đi. Công chuẩn (VD nhóm làm thứ 7, chuyển khối): chỉ báo khi phiếu có khoản tính theo ngày, giờ.
    const has = (re) => (slip.details || []).some(d => re.test(d.componentCode) && Number(d.amount) > 0), dep = now.payBasis.dependents;
    if (was.dependents !== undefined && was.dependents !== dep && (dep < was.dependents || has(/^PERSONAL_INCOME_TAX$/))) items.push({ label: LABELS.dependents, from: was.dependents, to: dep, text: `${was.dependents} thành ${dep}` });
    if (Number(slip.standardDays) && Number(slip.standardDays) !== now.standardDays && has(/^(OT_|HOLIDAY_SHIFT$|UNPAID_LEAVE_DEDUCT$)/)) items.push({ label: LABELS.standardDays, from: Number(slip.standardDays), to: now.standardDays, text: `${times(Number(slip.standardDays))} thành ${times(now.standardDays)}` });
    if (items.length) out.push({ employeeCode: p.employeeCode, items });
  }
  for (const code of have.keys()) out.push({ employeeCode: code, items: [], removed: 'Hồ sơ không còn thuộc diện tính lương kỳ này' });
  return out;
}
const blocking = (list) => list.filter(c => !c.removed);
// Dấu của đúng danh sách thay đổi đã được đồng ý giữ số cũ: phát sinh thêm thay đổi khác thì phải hỏi lại.
const signOf = (list, rates = []) => {
  const people = blocking(list).map(c => [c.employeeCode, !!c.added, c.items.map(i => [i.label, i.from, i.to])]).sort((a, b) => a[0].localeCompare(b[0]));
  return crypto.createHash('sha256').update(JSON.stringify(rates.length ? [rates.map(r => [r.label, r.from, r.to]), people] : people)).digest('hex').slice(0, 24); // không có đổi cấu hình thì dấu y như v33.37, kỳ đang chờ duyệt không phải gửi lại
};
const vnd = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
const describe = (list) => `${list.slice(0, 5).map(c => `${c.employeeCode} (${c.added ? 'chưa có phiếu lương' : c.items.filter(i => !i.hidden).map(i => `${i.label.toLowerCase()} ${i.text || `${vnd(i.from)} thành ${vnd(i.to)}`}`).join(', ')})`).join('; ')}${list.length > 5 ? ` và ${list.length - 5} người khác` : ''}`;
const describeRates = (rates) => rates.map(r => `${r.label} ${r.text}`).join(', ');
module.exports = { ratesOf, rateChanges, describeRates, contractChanges, blocking, signOf, describe };
