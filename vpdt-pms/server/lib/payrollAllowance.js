// lib/payrollAllowance.js — v33.36: tự đưa phụ cấp trên hợp đồng lao động vào phiếu lương, và tính lương đóng BHXH. Hàm thuần; cấu hình ở AppData[CONFIG_KEY], xem và sửa qua routes/payrollAllowance.js.
// Tắt (mặc định) thì phiếu lương tính như trước: không có phụ cấp tự động, bảo hiểm trên lương cơ bản.
// Mỗi khoản: on đưa vào lương ; byDays trừ theo ngày nghỉ không lương như lương cơ bản ; insured tính vào lương đóng BHXH ; taxFree số tiền miễn thuế TNCN mỗi tháng (0 là chịu thuế hết).
'use strict';
const { HttpError } = require('./httpErrors');
const { ALLOWANCE_FIELDS, ALLOWANCE_FIELD_LABELS } = require('./laborContract');

const CONFIG_KEY = 'payrollAllowanceConfig';
const CODES = { responsibilityAllowance: 'ALW_RESPONSIBILITY', concurrentAllowance: 'ALW_CONCURRENT', hazardAllowance: 'ALW_HAZARD', lunchAllowance: 'ALW_LUNCH', transportAllowance: 'ALW_TRANSPORT', phoneAllowance: 'ALW_PHONE', otherAllowance: 'ALW_OTHER' };
const item = (byDays, insured, taxFree = 0) => ({ on: true, byDays, insured, taxFree });
const DEFAULT_CONFIG = {
  rev: 0, enabled: false, from: '', insurance: 'CONTRACT', // CONTRACT: "Mức lương đóng BHXH" trên hợp đồng, để trống thì lương cơ bản cộng các khoản insured ; BASE: chỉ lương cơ bản như trước
  items: { responsibilityAllowance: item(false, true), concurrentAllowance: item(false, true), hazardAllowance: item(true, true), lunchAllowance: item(true, false, 730000), transportAllowance: item(true, false), phoneAllowance: item(false, false), otherAllowance: item(false, false) }
};
const vnd = (n) => `${Math.round(n).toLocaleString('vi-VN')}đ`, isMonth = (m) => /^20\d\d-(0[1-9]|1[0-2])$/.test(m), money = (v) => Math.max(0, Number(v) || 0);
const monthOf = (p) => `${p.periodYear}-${String(p.periodMonth).padStart(2, '0')}`;

function resolveConfig(saved) {
  return { ...DEFAULT_CONFIG, ...(saved || {}), items: Object.fromEntries(ALLOWANCE_FIELDS.map(f => [f, { ...DEFAULT_CONFIG.items[f], ...(saved?.items?.[f] || {}) }])) };
}
function cleanConfig(input) {
  const enabled = input?.enabled === true, from = String(input?.from || '');
  if (enabled && !isMonth(from)) throw new HttpError(400, 'Vui lòng chọn tháng lương bắt đầu áp dụng');
  const items = Object.fromEntries(ALLOWANCE_FIELDS.map(f => {
    const x = input?.items?.[f] || {}, raw = x.taxFree, taxFree = raw === '' || raw === null || raw === undefined ? NaN : Number(raw);
    if (!Number.isFinite(taxFree) || taxFree < 0 || taxFree > 1e9) throw new HttpError(400, `${ALLOWANCE_FIELD_LABELS[f]}: phần miễn thuế phải là số tiền từ 0 trở lên`);
    return [f, { on: x.on === true, byDays: x.byDays === true, insured: x.insured === true, taxFree: Math.round(taxFree) }];
  }));
  return { enabled, from: isMonth(from) ? from : '', insurance: input?.insurance === 'BASE' ? 'BASE' : 'CONTRACT', items };
}
const applies = (config, period) => config.enabled && Number(period.periodMonth) <= 12 && monthOf(period) >= config.from;

// Các dòng phụ cấp của một phiếu lương. offDays: ngày nghỉ không lương và hưởng BHXH ; partial: vào làm hoặc nghỉ việc giữa kỳ, hệ thống chưa chia theo ngày làm.
// byWork: kỳ tính theo Tổng Công, khoản trừ theo ngày đã chia đúng số công nên không cần nhắc nữa.
function linesOf(contract, config, { offDays, standardDays, partial, byWork = false }) {
  if (standardDays > 0 && offDays >= standardDays) return []; // nghỉ không lương hoặc hưởng BHXH cả tháng: lương trừ hết thì phụ cấp cũng không trả
  const part = standardDays > 0 ? Math.min(1, Math.max(0, offDays / standardDays)) : 0;
  return ALLOWANCE_FIELDS.filter(f => config.items[f].on && money(contract[f]) > 0).map(f => {
    const full = money(contract[f]), cut = config.items[f].byDays ? full * part : 0, amount = Math.round(full - cut), taxFree = Math.min(amount, config.items[f].taxFree);
    return { componentCode: CODES[f], amount, ...(taxFree ? { taxFree } : {}), note: `Theo hợp đồng ${vnd(full)}${cut ? `, trừ ${offDays.toLocaleString('vi-VN')}/${standardDays.toLocaleString('vi-VN')} ngày nghỉ` : ''}${taxFree ? `, miễn thuế ${vnd(taxFree)}` : ''}${partial && !(byWork && config.items[f].byDays) ? '. Làm chưa đủ kỳ, CHƯA chia theo ngày, kế toán cần rà soát' : ''}` };
  }).filter(x => x.amount > 0);
}
// Lương đóng BHXH của hợp đồng, chưa áp trần. baseSalary: lương cơ bản của kỳ, đã áp tỷ lệ thử việc.
function insuredSalary(contract, baseSalary, config) {
  if (config.insurance === 'BASE') return { amount: baseSalary, note: 'lương cơ bản' };
  const own = money(contract.socialInsuranceSalary); if (own) return { amount: own, note: 'mức lương đóng BHXH trên hợp đồng' };
  const extra = ALLOWANCE_FIELDS.filter(f => config.items[f].on && config.items[f].insured && money(contract[f]) > 0);
  return { amount: baseSalary + extra.reduce((s, f) => s + money(contract[f]), 0), note: ['lương cơ bản', ...extra.map(f => ALLOWANCE_FIELD_LABELS[f].toLowerCase())].join(' + ') };
}
// Số tiền trên hợp đồng đã dùng để tính phiếu lương (lib/payrollContractCheck.js so lại trước khi gửi duyệt).
const basisOf = (contract, config) => ({ ...(config.insurance === 'CONTRACT' ? { insured: Math.round(money(contract.socialInsuranceSalary)) } : {}), ...Object.fromEntries(ALLOWANCE_FIELDS.filter(f => config.items[f].on).map(f => [f, Math.round(money(contract[f]))])) });
// Mức đóng BHXH ghi trên hợp đồng thấp hơn lương cơ bản: có thể quên sửa sau khi tăng lương.
const isLowInsured = (contract, baseSalary, config) => config.insurance === 'CONTRACT' && money(contract.socialInsuranceSalary) > 0 && money(contract.socialInsuranceSalary) < Math.round(baseSalary);
// Phụ cấp tự động và phụ cấp kế toán nhập tay cùng loại trên một phiếu: nhiều khả năng trả hai lần.
const MANUAL_TWIN = { ALLOWANCE_LUNCH: 'ALW_LUNCH', ALLOWANCE_PHONE: 'ALW_PHONE', ALLOWANCE_POSITION: 'ALW_RESPONSIBILITY' };
const isDoubled = (details) => (details || []).some(d => d.isManualAdjustment && MANUAL_TWIN[d.componentCode] && details.some(x => x.componentCode === MANUAL_TWIN[d.componentCode]));

module.exports = { CONFIG_KEY, CODES, DEFAULT_CONFIG, resolveConfig, cleanConfig, applies, linesOf, insuredSalary, isLowInsured, basisOf, isDoubled, monthOf };
