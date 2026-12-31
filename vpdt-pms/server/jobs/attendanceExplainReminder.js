// jobs/attendanceExplainReminder.js — nhắc nhân viên giải trình ngày công bất thường (v33.12). Chạy sau mỗi lượt lấy máy chấm công, mỗi ngày gửi một lần từ 08:00.
// Mỗi ngày công được nhắc tối đa 2 lần: buổi sáng đầu tiên thấy ngày đó cần giải trình, và ngày cuối của hạn giải trình (cuối tháng cộng số ngày cho thêm, lib/attendanceBoard.js explainUntil). Nhiều ngày thì gộp vào một thông báo.
// Nghi máy chấm công mất mạng (outageOf) thì chờ máy gửi bù, tối đa 3 ngày.
// Tắt ở Công & Phép → Cấu Hình → Giờ Hành Chính. Chưa bật máy chấm công, hoặc 30 phút gần đây chưa lấy được dữ liệu, thì chờ lượt sau.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { notifyUsers } = require('../lib/notifications');
const { getAllForCollection } = require('../lib/recordStore');
const { findLockedPayrollPeriodForDate } = require('../lib/payroll');
const attendance = require('../lib/attendance');
const board = require('../lib/attendanceBoard');
const { listDrafts, purgeDrafts } = require('../lib/explainDraftStore');
const { STATE_KEY: SYNC_KEY } = require('./attendanceClockSync');

const STATE_KEY = 'attendanceExplainReminder', FROM_HOUR = 8, MAX_LINES = 5, FRESH_MS = 30 * 60 * 1000;
const shiftDay = (day, delta) => { const [y, m, d] = day.split('-').map(Number); return attendance.localDateStr(new Date(y, m - 1, d + delta)); };
const vn = (day) => day.split('-').reverse().slice(0, 2).join('/');

// rows: các ngày NEED của một người ; sent: { 'mã|ngày': 1 } đã nhắc lần đầu. Chỉ liệt kê ngày chưa nhắc và ngày tới hạn cuối, ngày khác chỉ đếm. → null khi hôm nay không có gì mới để nhắc.
const keyOf = (r) => `${r.employeeCode}|${r.workDate}`, WAIT_DAYS = 3;
function messageFor(rows, sent, today, hoConfig, drafted = new Set()) {
  const until = (r) => board.explainUntil(r.workDate, hoConfig), last = (r) => today >= until(r), // hôm nay là ngày cuối còn gửi được
    show = rows.filter(r => !sent[keyOf(r)] || last(r)).sort((a, b) => a.workDate.localeCompare(b.workDate)); if (!show.length) return null;
  const lines = show.slice(0, MAX_LINES).map(r => `${vn(r.workDate)}: ${r.statusText} (hạn ${last(r) ? 'hôm nay' : vn(until(r))})`), more = rows.length - lines.length, filled = rows.filter(r => drafted.has(keyOf(r))).length;
  return { title: show.some(last) ? 'Hôm nay là hạn cuối giải trình công' : 'Bạn có ngày công cần giải trình', message: `${lines.join('; ')}.${more ? ` Còn ${more} ngày khác đang chờ giải trình.` : ''}${filled ? ` ${filled} ngày đã điền nhưng chưa gửi, nhớ bấm Gửi Duyệt.` : ''} Bấm để giải trình.`, link: `/hrAttendance/self?m=${show[0].workDate.slice(0, 7)}` };
}
// Nghi máy chấm công mất mạng: trong cùng một ngày, từ 3 người và quá nửa của một phòng, một nơi chấm, một ca, một buổi vào ca hoặc cả đơn vị cùng thiếu giờ chấm hay không chấm gì.
// Đơn vị hoặc buổi chỉ có 2 người thì cả hai cùng thiếu mới nghi. Xét theo ca và buổi vì ca sáng đủ giờ không nói gì về ca chiều, và ca chiều có thể xếp lệch giờ mỗi người một mẫu.
// Khối HO là một đơn vị (lib/attendanceBoard.js unitOf). → hàm cho biết dòng này có nên chờ không.
const noPunch = (r) => r.flags.includes('MISSING') || r.flags.includes('ABSENT'), sessionOf = (r) => (r.startMin === null ? '' : r.startMin < 720 ? 'sáng' : r.startMin < 1200 ? 'chiều' : 'đêm');
function outageOf(rows, modelByCode) {
  const by = new Map(), groupsOf = (r) => { const k = `${board.unitOf(modelByCode.get(r.employeeCode), r.dept)}|${r.workDate}`; return { wide: [k, `${k}|buổi|${sessionOf(r)}`], part: [`${k}|phòng|${r.dept}`, `${k}|ca|${r.shift}`, ...(r.place ? [`${k}|nơi|${r.place}`] : [])] }; };
  for (const r of rows) if (['OK', 'BAD'].includes(r.status)) { const g = groupsOf(r); for (const k of [...g.wide, ...g.part]) { const x = by.get(k) || { all: 0, miss: 0 }; x.all++; if (noPunch(r)) x.miss++; by.set(k, x); } }
  const most = (k) => { const x = by.get(k); return !!x && x.miss >= 3 && x.miss * 2 > x.all; }, pair = (k) => { const x = by.get(k); return !!x && x.all === 2 && x.miss === 2; };
  return (r) => { if (!noPunch(r)) return false; const g = groupsOf(r); return [...g.wide, ...g.part].some(most) || g.wide.some(pair); };
}

async function runExplainReminder(now = new Date()) {
  const today = attendance.localDateStr(now); if (now.getHours() < FROM_HOUR) return { skipped: 'chưa tới giờ' };
  const hoConfig = await getAppDataValue('attendanceHoConfig'); if (hoConfig?.explainRemind === false) return { skipped: 'đang tắt' };
  if ((await getAppDataValue(STATE_KEY))?.lastDay === today) return { skipped: 'đã nhắc hôm nay' };
  const [source, sync] = await Promise.all([getAppDataValue('attendanceSourceConfig'), getAppDataValue(SYNC_KEY)]);
  if (!source?.enabled || !sync?.lastOkAt || now - new Date(sync.lastOkAt) > FRESH_MS) return { skipped: 'chưa có dữ liệu máy chấm công mới' };

  const { loadPeople, toEmployee, buildRows } = require('../routes/attendanceBoard'), users = (await getAppDataValue('users')) || [], people = await loadPeople({ allUsers: users });
  const staff = people.profiles.filter(p => { const u = people.userByName.get(p.username); return p.status === 'ACTIVE' && u && u.active !== false && require('../lib/workIdentity').hasClockCode(p) && hasModuleAccessServer(u, 'hrAttendance') && hasModuleAccessServer(u, 'hrAttendanceSelf'); }).map(p => toEmployee(p, people));
  const { rows } = staff.length && board.explainFrom(today, hoConfig) < today ? await buildRows(staff, board.explainFrom(today, hoConfig), shiftDay(today, -1)) : { rows: [] }, need = new Map();
  const down = outageOf(rows, new Map(staff.map(e => [e.code, e.workModel]))), periods = await getAllForCollection('payrollPeriods'); // kỳ lương đã chốt thì không gửi giải trình được nữa
  for (const r of rows) if (r.result === 'NEED' && !findLockedPayrollPeriodForDate(periods, r.workDate) && (board.daysBetween(r.workDate, today) >= WAIT_DAYS || today >= board.explainUntil(r.workDate, hoConfig) || !down(r))) { if (!need.has(r.employeeCode)) need.set(r.employeeCode, []); need.get(r.employeeCode).push(r); }

  // Ghi nhận đã nhắc TRƯỚC khi gửi: máy chủ khởi động lại giữa chừng thì thiếu vài người, không gửi trùng cả công ty.
  await setAppDataValueIfMissing(STATE_KEY, {}); let sent = null;
  await withLockedAppDataValue(STATE_KEY, (cur) => {
    if (cur?.lastDay === today) return cur;
    sent = cur?.sent || {}; const keep = Object.fromEntries([...need.values()].flat().map(r => [keyOf(r), 1]));
    return { lastDay: today, sent: keep };
  });
  if (!sent) return { skipped: 'đã nhắc hôm nay' };
  // Đọc, dọn phần đã điền bị lỗi thì vẫn nhắc bình thường.
  const all = [...need.values()].flat(), span = all.map(r => r.workDate).sort(), flagsOf = new Map(all.map(r => [keyOf(r), r.flags])), warn = (err) => { console.error('⛔ Nhắc giải trình: không đọc được phần đã điền —', err.message); return []; };
  const drafted = new Set((span.length ? await listDrafts({ from: span[0], to: span.at(-1) }).catch(warn) : []).filter(x => flagsOf.has(keyOf(x)) && !board.draftStale(x.draft, flagsOf.get(keyOf(x)))).map(keyOf));
  await purgeDrafts(shiftDay(today, -100)).catch(warn);
  let count = 0;
  for (const e of staff) {
    const msg = need.has(e.code) && messageFor(need.get(e.code), sent, today, hoConfig, drafted); if (!msg) continue;
    try { await notifyUsers([e.username], 'EXPLAIN', msg.title, msg.message, msg.link); count++; } catch (err) { console.error(`⛔ Nhắc giải trình: không gửi được cho ${e.code} —`, err.message); }
  }
  if (count) console.log(`✅ Nhắc giải trình công: đã gửi ${count} nhân viên.`);
  return { sent: count };
}

module.exports = { runExplainReminder, STATE_KEY };
