// jobs/attendanceExplainReminder.js — nhắc nhân viên giải trình ngày công bất thường (v33.12). Chạy sau mỗi lượt lấy máy chấm công, mỗi ngày gửi một lần từ 08:00.
// Mỗi ngày công được nhắc tối đa 2 lần: buổi sáng đầu tiên thấy ngày đó cần giải trình, và ngày cuối của hạn giải trình. Nhiều ngày thì gộp vào một thông báo.
// Tắt ở Công & Phép → Cấu Hình → Giờ Hành Chính. Chưa bật máy chấm công, hoặc hôm nay chưa lấy được dữ liệu, thì không nhắc.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { notifyUsers } = require('../lib/notifications');
const attendance = require('../lib/attendance');
const board = require('../lib/attendanceBoard');
const { STATE_KEY: SYNC_KEY } = require('./attendanceClockSync');

const STATE_KEY = 'attendanceExplainReminder', FROM_HOUR = 8, MAX_LINES = 5;
const shiftDay = (day, delta) => { const [y, m, d] = day.split('-').map(Number); return attendance.localDateStr(new Date(y, m - 1, d + delta)); };
const vn = (day) => day.split('-').reverse().slice(0, 2).join('/');

// rows: các ngày NEED của một người ; sent: { 'mã|ngày': 1 } đã nhắc lần đầu. → thông báo, hoặc null khi hôm nay không có gì mới để nhắc.
function messageFor(rows, sent, today, limit) {
  const list = [...rows].sort((a, b) => a.workDate.localeCompare(b.workDate)), last = (r) => board.daysBetween(r.workDate, today) >= limit; // hôm nay là ngày cuối còn gửi được
  if (!list.some(r => !sent[`${r.employeeCode}|${r.workDate}`] || last(r))) return null;
  const urgent = list.filter(last), lines = list.slice(0, MAX_LINES).map(r => `${vn(r.workDate)}: ${r.statusText} (hạn ${last(r) ? 'hôm nay' : vn(shiftDay(r.workDate, limit))})`);
  return { title: urgent.length ? 'Hôm nay là hạn cuối giải trình công' : 'Bạn có ngày công cần giải trình', message: `${lines.join('; ')}${list.length > MAX_LINES ? `; và ${list.length - MAX_LINES} ngày khác` : ''}. Bấm để giải trình.` };
}

async function runExplainReminder(now = new Date()) {
  const today = attendance.localDateStr(now); if (now.getHours() < FROM_HOUR) return { skipped: 'chưa tới giờ' };
  const hoConfig = await getAppDataValue('attendanceHoConfig'), limit = board.explainDays(hoConfig); if (hoConfig?.explainRemind === false || limit < 1) return { skipped: 'đang tắt' };
  if ((await getAppDataValue(STATE_KEY))?.lastDay === today) return { skipped: 'đã nhắc hôm nay' };
  const [source, sync] = await Promise.all([getAppDataValue('attendanceSourceConfig'), getAppDataValue(SYNC_KEY)]);
  if (!source?.enabled || !sync?.lastOkAt || attendance.localDateStr(new Date(sync.lastOkAt)) !== today) return { skipped: 'chưa có dữ liệu máy chấm công hôm nay' };

  const { loadPeople, toEmployee, buildRows } = require('../routes/attendanceBoard'), users = (await getAppDataValue('users')) || [], people = await loadPeople({ allUsers: users });
  const staff = people.profiles.filter(p => { const u = people.userByName.get(p.username); return p.status === 'ACTIVE' && u && u.active !== false && hasModuleAccessServer(u, 'hrAttendance') && hasModuleAccessServer(u, 'hrAttendanceSelf'); }).map(p => toEmployee(p, people));
  const { rows } = staff.length ? await buildRows(staff, shiftDay(today, -limit), shiftDay(today, -1)) : { rows: [] }, need = new Map();
  for (const r of rows) if (r.result === 'NEED') { if (!need.has(r.employeeCode)) need.set(r.employeeCode, []); need.get(r.employeeCode).push(r); }

  // Ghi nhận đã nhắc TRƯỚC khi gửi: máy chủ khởi động lại giữa chừng thì thiếu vài người, không gửi trùng cả công ty.
  await setAppDataValueIfMissing(STATE_KEY, {}); let sent = null;
  await withLockedAppDataValue(STATE_KEY, (cur) => {
    if (cur?.lastDay === today) return cur;
    sent = cur?.sent || {}; const keep = Object.fromEntries([...need.values()].flat().map(r => [`${r.employeeCode}|${r.workDate}`, 1]));
    return { lastDay: today, sent: keep };
  });
  if (!sent) return { skipped: 'đã nhắc hôm nay' };
  let count = 0;
  for (const e of staff) {
    const msg = need.has(e.code) && messageFor(need.get(e.code), sent, today, limit); if (!msg) continue;
    try { await notifyUsers([e.username], 'EXPLAIN', msg.title, msg.message, '/hrAttendance/self'); count++; } catch (err) { console.error(`⛔ Nhắc giải trình: không gửi được cho ${e.code} —`, err.message); }
  }
  if (count) console.log(`✅ Nhắc giải trình công: đã gửi ${count} nhân viên.`);
  return { sent: count };
}

module.exports = { runExplainReminder, messageFor, STATE_KEY };
