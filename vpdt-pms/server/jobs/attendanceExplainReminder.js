// jobs/attendanceExplainReminder.js — nhắc nhân viên giải trình ngày công bất thường (v33.12). Chạy sau mỗi lượt lấy máy chấm công, mỗi ngày gửi một lần từ 08:00.
// Mỗi ngày công được nhắc tối đa 2 lần: buổi sáng đầu tiên thấy ngày đó cần giải trình, và ngày cuối của hạn giải trình. Nhiều ngày thì gộp vào một thông báo.
// Hơn nửa đơn vị cùng thiếu giờ chấm trong một ngày thì nhiều khả năng máy mất mạng: chờ máy gửi bù, tới ngày cuối của hạn mới nhắc.
// Tắt ở Công & Phép → Cấu Hình → Giờ Hành Chính. Chưa bật máy chấm công, hoặc 30 phút gần đây chưa lấy được dữ liệu, thì chờ lượt sau.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { notifyUsers } = require('../lib/notifications');
const { getAllForCollection } = require('../lib/recordStore');
const { findLockedPayrollPeriodForDate } = require('../lib/payroll');
const attendance = require('../lib/attendance');
const board = require('../lib/attendanceBoard');
const { STATE_KEY: SYNC_KEY } = require('./attendanceClockSync');

const STATE_KEY = 'attendanceExplainReminder', FROM_HOUR = 8, MAX_LINES = 5, FRESH_MS = 30 * 60 * 1000, OUTAGE_MIN = 3;
const shiftDay = (day, delta) => { const [y, m, d] = day.split('-').map(Number); return attendance.localDateStr(new Date(y, m - 1, d + delta)); };
const vn = (day) => day.split('-').reverse().slice(0, 2).join('/');

// rows: các ngày NEED của một người ; sent: { 'mã|ngày': 1 } đã nhắc lần đầu. Chỉ liệt kê ngày chưa nhắc và ngày tới hạn cuối, ngày khác chỉ đếm. → null khi hôm nay không có gì mới để nhắc.
const keyOf = (r) => `${r.employeeCode}|${r.workDate}`, isLast = (r, today, limit) => board.daysBetween(r.workDate, today) >= limit; // hôm nay là ngày cuối còn gửi được
function messageFor(rows, sent, today, limit) {
  const last = (r) => isLast(r, today, limit), show = rows.filter(r => !sent[keyOf(r)] || last(r)).sort((a, b) => a.workDate.localeCompare(b.workDate)); if (!show.length) return null;
  const lines = show.slice(0, MAX_LINES).map(r => `${vn(r.workDate)}: ${r.statusText} (hạn ${last(r) ? 'hôm nay' : vn(shiftDay(r.workDate, limit))})`), more = rows.length - lines.length;
  return { title: show.some(last) ? 'Hôm nay là hạn cuối giải trình công' : 'Bạn có ngày công cần giải trình', message: `${lines.join('; ')}.${more ? ` Còn ${more} ngày khác đang chờ giải trình.` : ''} Bấm để giải trình.`, link: `/hrAttendance/self?m=${show[0].workDate.slice(0, 7)}` };
}
// Đơn vị và ngày nghi máy chấm công mất mạng: quá nửa số người đi làm (từ 3 người) cùng thiếu giờ chấm.
function outages(rows) {
  const by = new Map(); for (const r of rows) { if (!['OK', 'BAD'].includes(r.status) || r.flags.includes('ABSENT')) continue; const k = `${r.dept}|${r.workDate}`, x = by.get(k) || { all: 0, miss: 0 }; x.all++; if (r.flags.includes('MISSING')) x.miss++; by.set(k, x); }
  return new Set([...by].filter(([, x]) => x.miss >= OUTAGE_MIN && x.miss * 2 > x.all).map(([k]) => k));
}

async function runExplainReminder(now = new Date()) {
  const today = attendance.localDateStr(now); if (now.getHours() < FROM_HOUR) return { skipped: 'chưa tới giờ' };
  const hoConfig = await getAppDataValue('attendanceHoConfig'), limit = board.explainDays(hoConfig); if (hoConfig?.explainRemind === false || limit < 1) return { skipped: 'đang tắt' };
  if ((await getAppDataValue(STATE_KEY))?.lastDay === today) return { skipped: 'đã nhắc hôm nay' };
  const [source, sync] = await Promise.all([getAppDataValue('attendanceSourceConfig'), getAppDataValue(SYNC_KEY)]);
  if (!source?.enabled || !sync?.lastOkAt || now - new Date(sync.lastOkAt) > FRESH_MS) return { skipped: 'chưa có dữ liệu máy chấm công mới' };

  const { loadPeople, toEmployee, buildRows } = require('../routes/attendanceBoard'), users = (await getAppDataValue('users')) || [], people = await loadPeople({ allUsers: users });
  const staff = people.profiles.filter(p => { const u = people.userByName.get(p.username); return p.status === 'ACTIVE' && u && u.active !== false && hasModuleAccessServer(u, 'hrAttendance') && hasModuleAccessServer(u, 'hrAttendanceSelf'); }).map(p => toEmployee(p, people));
  const { rows } = staff.length ? await buildRows(staff, shiftDay(today, -limit), shiftDay(today, -1)) : { rows: [] }, need = new Map();
  const down = outages(rows), periods = await getAllForCollection('payrollPeriods'); // kỳ lương đã chốt thì không gửi giải trình được nữa
  for (const r of rows) if (r.result === 'NEED' && !findLockedPayrollPeriodForDate(periods, r.workDate) && !(r.flags.includes('MISSING') && down.has(`${r.dept}|${r.workDate}`) && !isLast(r, today, limit))) { if (!need.has(r.employeeCode)) need.set(r.employeeCode, []); need.get(r.employeeCode).push(r); }

  // Ghi nhận đã nhắc TRƯỚC khi gửi: máy chủ khởi động lại giữa chừng thì thiếu vài người, không gửi trùng cả công ty.
  await setAppDataValueIfMissing(STATE_KEY, {}); let sent = null;
  await withLockedAppDataValue(STATE_KEY, (cur) => {
    if (cur?.lastDay === today) return cur;
    sent = cur?.sent || {}; const keep = Object.fromEntries([...need.values()].flat().map(r => [keyOf(r), 1]));
    return { lastDay: today, sent: keep };
  });
  if (!sent) return { skipped: 'đã nhắc hôm nay' };
  let count = 0;
  for (const e of staff) {
    const msg = need.has(e.code) && messageFor(need.get(e.code), sent, today, limit); if (!msg) continue;
    try { await notifyUsers([e.username], 'EXPLAIN', msg.title, msg.message, msg.link); count++; } catch (err) { console.error(`⛔ Nhắc giải trình: không gửi được cho ${e.code} —`, err.message); }
  }
  if (count) console.log(`✅ Nhắc giải trình công: đã gửi ${count} nhân viên.`);
  return { sent: count };
}

module.exports = { runExplainReminder, STATE_KEY };
