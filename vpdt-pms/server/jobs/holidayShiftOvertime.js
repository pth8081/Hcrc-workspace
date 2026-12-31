// jobs/holidayShiftOvertime.js — v33.16: nhân viên siêu thị đi làm đúng ca được phân vào ngày lễ thì tự có một đơn loại HOLIDAY_SHIFT chờ Nhân Sự chốt
// (Tính Lương, Nghỉ Bù hoặc Cộng Phép) ở Chốt Làm Thêm. Chỉ tạo đơn, không tự cộng gì. Chạy lại bao nhiêu lần cũng không tạo trùng.
// Chỉ xét ngày lễ từ đầu tháng cài bản này (state.since): các tháng trước công ty đã trả theo cách cũ.
const { getAppDataValue, setAppDataValueIfMissing } = require('../lib/appData');
const { getAllForCollection, withAppLock } = require('../lib/recordStore');
const { queryRoster } = require('../lib/rosterStore');
const { queryAttendance } = require('../lib/attendanceStore');
const { queryOvertime, insertOvertime } = require('../lib/overtimeStore');
const attendance = require('../lib/attendance');
const ot = require('../lib/overtime');

const STATE_KEY = 'holidayShiftState', LOOK_BACK = 45; // máy chấm công gửi bù muộn vẫn kịp vào danh sách
let running = false;
async function addHolidayShifts(now = new Date()) {
  if (running) return 0;
  running = true; let added = 0;
  try {
    const today = attendance.localDateStr(now); await setAppDataValueIfMissing(STATE_KEY, { since: `${today.slice(0, 7)}-01` });
    const since = (await getAppDataValue(STATE_KEY))?.since || today, publicHolidays = (await getAppDataValue('publicHolidays')) || [], start = [since, ot.addDays(today, -LOOK_BACK)].sort().at(-1);
    const holidays = attendance.listDatesInRange(start, today).filter(d => attendance.isHolidayDate(d, publicHolidays));
    if (!holidays.length) return 0;
    const [shiftTemplates, profiles, users, hrProcesses] = await Promise.all([getAppDataValue('shiftTemplates'), getAppDataValue('employeeProfiles'), getAppDataValue('users'), getAllForCollection('hrProcesses')]);
    // Ca đêm hôm trước lấn sang ngày lễ cũng tính phần nằm trong ngày lễ.
    const days = [...new Set(holidays.flatMap(d => [ot.addDays(d, -1), d]))].sort(), ctx = { workModel: 'SHIFT_BASED', publicHolidays, shiftTemplates };
    const roster = (await queryRoster({ from: days[0], to: days.at(-1) })).filter(r => days.includes(r.workDate) && r.status !== 'CANCELLED' && ot.holidayShiftWindows(r.workDate, { ...ctx, roster: [r] }).length);
    if (!roster.length) return 0;
    const codes = [...new Set(roster.map(r => r.employeeCode))], records = await queryAttendance({ from: days[0], to: days.at(-1), employeeCodes: codes }), worked = new Set(records.filter(r => r.recordType === 'WORK' && !r.emptied && (r.checkInTime || r.checkOutTime)).map(r => `${r.employeeCode}|${r.workDate}`));
    const have = async (list) => new Set((await queryOvertime({ from: days[0], to: days.at(-1), employeeCodes: list, allowMissing: true })).filter(r => r.kind === 'HOLIDAY_SHIFT').map(r => `${r.employeeCode}|${r.workDate}`));
    const done = await have(codes), staff = require('../lib/workIdentity').withAccounts(profiles, users); // kèm tài khoản chưa liên kết hồ sơ
    for (const r of roster) {
      const key = `${r.employeeCode}|${r.workDate}`;
      if (!worked.has(key) || done.has(key)) continue;
      const shift = attendance.resolveDayShift('SHIFT_BASED', r.workDate, r, { ...ctx, attendanceHoConfig: null }), clock = (m) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      if (now.getTime() < new Date(`${r.workDate}T00:00:00`).getTime() + (shift.endMin + 60) * 60000) continue; // ca chưa xong
      const profile = staff.find(p => p.employeeCode === r.employeeCode); if (!profile) continue;
      const user = (users || []).find(u => u.username === profile.username);
      await withAppLock(`overtime:${r.employeeCode}`, async () => { // nhiều tiến trình cùng chạy: đọc lại trong khoá
        if ((await have([r.employeeCode])).has(key)) return;
        await insertOvertime({ kind: 'HOLIDAY_SHIFT', workDate: r.workDate, startTime: clock(shift.startMin), endTime: clock(shift.endMin), breakMinutes: 0, content: `Làm ca ngày lễ: ${shift.label}`, employeeCode: r.employeeCode, dept: user?.dept || r.storeCode || '', status: 'APPROVED', creator: 'system', creatorName: 'Hệ thống', createdAt: attendance.nowVN() });
        added++;
      });
    }
    if (added) console.log(`✅ jobs/holidayShiftOvertime: ${added} ca ngày lễ chờ Nhân Sự chốt.`);
  } catch (err) { console.error('⛔ jobs/holidayShiftOvertime:', err.message); } finally { running = false; }
  return added;
}
module.exports = { addHolidayShifts, STATE_KEY };
