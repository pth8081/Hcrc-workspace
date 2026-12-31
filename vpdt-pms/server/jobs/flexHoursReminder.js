// jobs/flexHoursReminder.js — v33.90: báo Nhân Sự trước 7 ngày khi một trường hợp được đi muộn, về sớm (nuôi con nhỏ...) sắp hết hạn. Mỗi ngày xét một lần từ 08:00, mỗi trường hợp báo một lần.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { notifyUsers } = require('../lib/notifications');
const attendance = require('../lib/attendance');
const ho = require('../lib/hoShifts');

const STATE_KEY = 'flexHoursReminder', FROM_HOUR = 8, AHEAD = 7;
async function runFlexReminder(now = new Date()) {
  if (now.getHours() < FROM_HOUR) return { skipped: 'chưa tới giờ' };
  const today = attendance.localDateStr(now), limit = attendance.localDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + AHEAD)), key = (f) => `${f.id}|${f.to}`;
  if ((await getAppDataValue(STATE_KEY))?.lastDay === today) return { skipped: 'đã xét hôm nay' };
  const gone = new Set(((await getAppDataValue('employeeProfiles')) || []).filter(p => p.status && p.status !== 'ACTIVE').map(p => p.employeeCode)); // đã nghỉ việc thì không nhắc
  const live = ((await getAppDataValue(ho.CONFIG_KEY))?.flexCases || []).filter(f => f.to >= today && !gone.has(f.employeeCode)), near = live.filter(f => f.from <= today && f.to <= limit);
  await setAppDataValueIfMissing(STATE_KEY, {}); let due = null;
  await withLockedAppDataValue(STATE_KEY, (cur) => { if (cur?.lastDay === today) return cur; const sent = cur?.sent || {}; due = near.filter(f => !sent[key(f)]); return { lastDay: today, sent: Object.fromEntries(live.filter(f => sent[key(f)] || near.includes(f)).map(f => [key(f), 1])) }; });
  if (!due?.length) return { sent: 0 };
  const users = (await getAppDataValue('users')) || [], profiles = require('../lib/workIdentity').withAccounts((await getAppDataValue('employeeProfiles')) || [], users), nameOf = (code) => { const p = profiles.find(x => x.employeeCode === code), u = p && users.find(x => x.username === p.username); return `${code} ${u?.name || p?.fullName || ''}`.trim(); };
  const hr = users.filter(u => u.active !== false && u.perms?.hrAttendanceManage && hasModuleAccessServer(u, 'hrAttendanceManageTab')).map(u => u.username); if (!hr.length) return { sent: 0 };
  await notifyUsers(hr, 'ATTENDANCE', 'Sắp hết hạn được đi muộn, về sớm', `${due.slice(0, 8).map(f => `${nameOf(f.employeeCode)}: hết ngày ${ho.vn(f.to)}`).join('; ')}${due.length > 8 ? ` và ${due.length - 8} người khác` : ''}. Sau ngày này nhân viên làm đủ giờ của ca.`, '/hrAttendance');
  return { sent: due.length };
}
module.exports = { runFlexReminder, STATE_KEY };
