// lib/leaveCredit.js — v33.16: phép năm cộng từ đơn làm thêm, ca ngày lễ Nhân Sự chốt "Cộng Phép". Lưu theo từng đơn trên quỹ phép (otCredits: { idĐơn: sốNgày }),
// tách khỏi cột Cộng Thêm Nhân Sự nhập tay nên up file phép không làm mất. Ghi lại cùng một đơn thì thay số, không cộng hai lần.
const { getAllForCollection, withLockedRecordForCollection, withAppLock } = require('./recordStore');
const { getAppDataValue } = require('./appData');
const { HttpError } = require('./httpErrors');
const attendance = require('./attendance');
const annual = require('./annualLeave');

// days = 0: bỏ phần cộng của đơn này. year: năm của quỹ nhận phép.
async function setCredit(employeeCode, year, id, days, { mustExist = days > 0, checkUsed = false } = {}) {
  return withAppLock(`leave_balance:${employeeCode}:${year}`, async () => {
    const own = (await getAllForCollection('leaveBalances')).filter(b => b.employeeCode === employeeCode), balance = own.find(b => b.year === year);
    if (!balance) { if (mustExist) throw new HttpError(409, `Nhân viên chưa có quỹ phép năm ${year}, vui lòng tạo quỹ ở Nghỉ Phép & Nghỉ Bù trước`); return null; }
    const cur = Number(balance.otCredits?.[id]) || 0;
    if (cur === days) return balance;
    if (checkUsed && days < cur) {
      if (Number(own.find(b => b.year === year + 1)?.carryDays) > 0) throw new HttpError(409, `Phép năm ${year} đã chuyển sang quỹ ${year + 1}, không mở lại được. Sửa ở quỹ phép ${year + 1} nếu cần`);
      const policy = annual.resolvePolicy(await getAppDataValue(annual.CONFIG_KEY)), publicHolidays = (await getAppDataValue('publicHolidays')) || [], leaves = await getAllForCollection('leaveRequests');
      const left = annual.summarize(balance, leaves, { policy, publicHolidays, day: `${year}-12-31` }).yearLeft;
      if (left - (cur - days) < -0.01) throw new HttpError(409, 'Nhân viên đã dùng số ngày phép này, không mở lại được');
    }
    return withLockedRecordForCollection('leaveBalances', balance.id, (b) => {
      const otCredits = { ...(b.otCredits || {}) }; if (days > 0) otCredits[id] = days; else delete otCredits[id];
      return { ...b, otCredits, changes: [...(b.changes || []), { at: attendance.nowVN(), by: 'system', note: `Đơn làm thêm LT-${id}`, before: { otDays: cur }, after: { otDays: days } }].slice(-20), updatedAt: attendance.nowVN() };
    });
  });
}
module.exports = { setCredit };
