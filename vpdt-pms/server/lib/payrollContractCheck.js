// lib/payrollContractCheck.js — v33.37: tiền trên hợp đồng (lương cơ bản, phụ cấp, mức đóng BHXH) có đổi sau lần Tính Lương cuối không. Hàm thuần.
// Mỗi phiếu lương ghi payBasis: số tiền trên hợp đồng đã dùng để tính. So với số lấy lại từ hợp đồng hiện tại cho đúng kỳ đó, nên không cần biết hợp đồng bị đổi bằng đường nào, và đổi rồi sửa về như cũ thì không báo.
'use strict';
const { ALLOWANCE_FIELD_LABELS } = require('./laborContract');
const payroll = require('./payroll');

const LABELS = { base: 'Lương cơ bản', insured: 'Mức lương đóng BHXH', ...ALLOWANCE_FIELD_LABELS };
// Phiếu tính trước v33.37 chưa có payBasis: chỉ so lương cơ bản.
const basisOf = (slip) => slip.payBasis || { base: (slip.details || []).filter(d => d.componentCode === 'BASIC_SALARY').reduce((s, d) => s + (Number(d.amount) || 0), 0) };
// appData: không cần dữ liệu chấm công, làm thêm, đơn nghỉ. profiles: những người thuộc kỳ. → [{ employeeCode, items: [{ label, from, to }], added: chưa có phiếu mà nay tính được lương }]
function contractChanges(period, slips, profiles, appData, rateConfig) {
  if (Number(period.periodMonth) > 12) return []; // thưởng tháng 13 đã so riêng ở routes/payrollKpi.js
  const light = { ...appData, attendanceRecords: [], overtimeRequests: [], leaveRequests: [] }, have = new Map(slips.map(s => [s.employeeCode, s])), out = [];
  for (const p of profiles) {
    const now = payroll.computeEmployeePayslip(p.employeeCode, period, light, rateConfig), slip = have.get(p.employeeCode);
    if (now.skipped) continue; // không còn tính được (VD hợp đồng đã xoá): tính lại sẽ mất phiếu, để kế toán tự quyết
    if (!slip) { out.push({ employeeCode: p.employeeCode, added: true, items: [{ label: LABELS.base, from: 0, to: now.payBasis.base }] }); continue; }
    const was = basisOf(slip), keys = slip.payBasis ? [...new Set([...Object.keys(was), ...Object.keys(now.payBasis)])] : ['base'];
    const items = keys.filter(k => (was[k] || 0) !== (now.payBasis[k] || 0)).map(k => ({ label: LABELS[k] || k, from: was[k] || 0, to: now.payBasis[k] || 0 }));
    if (items.length) out.push({ employeeCode: p.employeeCode, items });
  }
  return out;
}
const vnd = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`;
const describe = (list) => `${list.slice(0, 5).map(c => `${c.employeeCode} (${c.added ? 'chưa có phiếu lương' : c.items.map(i => `${i.label.toLowerCase()} ${vnd(i.from)} thành ${vnd(i.to)}`).join(', ')})`).join('; ')}${list.length > 5 ? ` và ${list.length - 5} người khác` : ''}`;
module.exports = { contractChanges, describe };
