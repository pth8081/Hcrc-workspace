// lib/payrollContractCheck.js — v33.37: tiền trên hợp đồng (lương cơ bản, phụ cấp, mức đóng BHXH) có đổi sau lần Tính Lương cuối không. Hàm thuần.
// Mỗi phiếu lương ghi payBasis: số tiền trên hợp đồng đã dùng để tính. So với số lấy lại từ hợp đồng hiện tại cho đúng kỳ đó, nên không cần biết hợp đồng bị đổi bằng đường nào, và đổi rồi sửa về như cũ thì không báo.
'use strict';
const crypto = require('crypto');
const { ALLOWANCE_FIELD_LABELS } = require('./laborContract');
const payroll = require('./payroll');

const LABELS = { base: 'Lương cơ bản', insured: 'Mức lương đóng BHXH', noInsurance: 'Bảo hiểm', ...ALLOWANCE_FIELD_LABELS };
// noInsurance (v33.38): người thử việc không bị trích bảo hiểm. Đổi khi hết thử việc hoặc khi bật tắt ở Cấu Hình Lương.
// Phiếu tính trước v33.37 chưa có payBasis: chỉ so lương cơ bản.
const basisOf = (slip) => slip.payBasis || { base: (slip.details || []).filter(d => d.componentCode === 'BASIC_SALARY').reduce((s, d) => s + (Number(d.amount) || 0), 0) };
// appData: không cần dữ liệu chấm công, làm thêm, đơn nghỉ. profiles: những người thuộc kỳ. → [{ employeeCode, items: [{ label, from, to }], added: chưa có phiếu mà nay tính được lương, removed: lý do nay không tính được dù đang có phiếu }]
// removed chỉ để báo, KHÔNG chặn: tính lại là người đó mất phiếu (VD nghỉ việc đầu tháng sau), kế toán tự quyết.
function contractChanges(period, slips, profiles, appData, rateConfig) {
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
    const items = keys.filter(k => !(k === 'noInsurance' && noneAnyway) && (was[k] || 0) !== (now.payBasis[k] || 0)).map(k => ({ label: LABELS[k] || k, from: was[k] || 0, to: now.payBasis[k] || 0, ...(k === 'noInsurance' ? { text: now.payBasis[k] ? 'có trích thành không trích' : 'không trích thành có trích' } : {}) }));
    if (items.some(i => i.text)) for (const i of items) if (i.label === LABELS.insured) i.hidden = true; // đã nói có trích hay không thì thôi kê mức đóng; vẫn giữ để signOf nhận ra khi đổi tiếp
    if (items.length) out.push({ employeeCode: p.employeeCode, items });
  }
  for (const code of have.keys()) out.push({ employeeCode: code, items: [], removed: 'Hồ sơ không còn thuộc diện tính lương kỳ này' });
  return out;
}
const blocking = (list) => list.filter(c => !c.removed);
// Dấu của đúng danh sách thay đổi đã được đồng ý giữ số cũ: phát sinh thêm thay đổi khác thì phải hỏi lại.
const signOf = (list) => crypto.createHash('sha256').update(JSON.stringify(blocking(list).map(c => [c.employeeCode, !!c.added, c.items.map(i => [i.label, i.from, i.to])]).sort((a, b) => a[0].localeCompare(b[0])))).digest('hex').slice(0, 24);
const vnd = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
const describe = (list) => `${list.slice(0, 5).map(c => `${c.employeeCode} (${c.added ? 'chưa có phiếu lương' : c.items.filter(i => !i.hidden).map(i => `${i.label.toLowerCase()} ${i.text || `${vnd(i.from)} thành ${vnd(i.to)}`}`).join(', ')})`).join('; ')}${list.length > 5 ? ` và ${list.length - 5} người khác` : ''}`;
module.exports = { contractChanges, blocking, signOf, describe };
