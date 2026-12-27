// lib/salaryChangeNotice.js — v33.16: nhắc Nhân Sự khi có phụ lục đổi lương cơ bản, và đánh dấu kỳ lương phải Tính Lương lại.
const { getAllForCollection } = require('./recordStore');
const { getAppDataValue } = require('./appData');
const { notifyUsers } = require('./notifications');
const { touchDays } = require('./leaveEffects');
const { LOCKED_PAYROLL_STATUSES } = require('./payroll');
const { localDateStr } = require('./attendance');

const vn = (d) => d.split('-').reverse().join('/'), money = (n) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;
const hrOf = (users) => (users || []).filter(u => u.active !== false && u.perms?.hrContractManage).map(u => u.username);
const send = (users, title, message) => notifyUsers(hrOf(users), 'LABOR_CONTRACT', title, message, '/laborContract').catch(e => console.error('⛔ Phụ lục đổi lương: không gửi được thông báo —', e.message));
async function whoOf(contract, users) {
  const p = ((await getAppDataValue('employeeProfiles')) || []).find(x => x.employeeCode === contract.employeeCode), u = (users || []).find(x => x.username === (p?.username || contract.employeeUsername));
  return `${contract.employeeCode} ${u?.name || p?.fullName || ''}`.trim();
}
// Các tháng từ tháng hiệu lực tới nay: kỳ chưa khoá phải tính lại; kỳ đã duyệt, đã chốt thì nêu tên để kế toán xử lý phần chênh.
async function recalc(change) {
  const months = [], end = localDateStr(new Date()).slice(0, 7); let [y, m] = change.effectiveDate.split('-').map(Number);
  for (let i = 0; i < 60; i++) { const key = `${y}-${String(m).padStart(2, '0')}`; if (key > end && months.length) break; months.push(key); m++; if (m > 12) { m = 1; y++; } }
  await touchDays(months.map(x => `${x}-01`));
  return (await getAllForCollection('payrollPeriods')).filter(p => (LOCKED_PAYROLL_STATUSES.has(p.status) || p.status === 'APPROVED') && months.includes(`${p.periodYear}-${String(p.periodMonth).padStart(2, '0')}`)).map(p => p.periodName);
}
async function onAdded(contract, change, users) { // phụ lục đã lưu: lỗi ở đây không được làm hỏng
  try {
    const closed = await recalc(change), who = await whoOf(contract, users);
    await send(users, `Phụ lục đổi lương: ${who}`, `Lương cơ bản ${money(change.from)} thành ${money(change.to)}, hiệu lực ${vn(change.effectiveDate)}, áp cho cả tháng ${change.effectiveDate.slice(5, 7)}/${change.effectiveDate.slice(0, 4)}. ${closed.length ? `Kỳ lương ${closed.join(', ')} đã duyệt hoặc đã chốt theo mức cũ, kế toán xử lý phần chênh. ` : ''}Kiểm tra lại lương đóng BHXH và phụ cấp.`);
  } catch (e) { console.error('⛔ Phụ lục đổi lương:', e.message); }
}
async function onApplied(contract, change, users) {
  const who = await whoOf(contract, users); await touchDays([change.effectiveDate]);
  await send(users, `Lương cơ bản đã đổi: ${who}`, `${money(change.from)} thành ${money(change.to)}, hiệu lực ${vn(change.effectiveDate)}. Kiểm tra lại lương đóng BHXH và phụ cấp.`);
}
async function onCancelled(contract, change, users) {
  try { await touchDays([change.effectiveDate]); await send(users, `Huỷ phụ lục đổi lương: ${await whoOf(contract, users)}`, `Không đổi thành ${money(change.to)} từ ${vn(change.effectiveDate)} nữa.`); } catch (e) { console.error('⛔ Huỷ phụ lục đổi lương:', e.message); }
}
// Kích hoạt hợp đồng mới khi hợp đồng cũ còn phụ lục đổi lương chưa tới tháng.
async function onLost(contract, changes, users) {
  try { await send(users, `Kiểm tra lương hợp đồng mới: ${await whoOf(contract, users)}`, `Hợp đồng cũ còn phụ lục ${changes.map(c => `${money(c.to)} từ ${vn(c.effectiveDate)}`).join(', ')} chưa áp dụng và không tự chuyển sang hợp đồng mới (${money(contract.baseSalary)}). Thêm lại phụ lục nếu cần.`); } catch (e) { console.error('⛔ Phụ lục đổi lương:', e.message); }
}
module.exports = { onAdded, onApplied, onCancelled, onLost };
