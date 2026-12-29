// jobs/taskDeadlineReminder.js — v33.45: nhắc hạn Công Việc. Xét mỗi giờ, mỗi ngày gửi một lượt từ 08:00.
// Mỗi hạn báo hai lần: trước 1 ngày (gồm cả hôm nay là hạn) và khi đã quá hạn. Gia hạn thì tính lại theo hạn mới.
// Người nhận việc luôn được báo; người giao được báo thêm khi quá hạn. Mỗi người mỗi ngày một thông báo và một email gộp mọi việc.
'use strict';
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllTasks } = require('../lib/taskStore');
const { notifyUsers } = require('../lib/notifications');
const { localDateStr } = require('../lib/attendance');
const { sendMail, resolveEncryption, resolveGraphOption, resolveEwsOption, buildReminderEmailLink, buildReminderEmailUrl } = require('../lib/mailer');
const { buildNotificationEmailHtml } = require('../lib/emailTemplate');
const { decryptSecret } = require('../lib/emailCrypto');
const { insertSystemLog } = require('../lib/systemLogStore');
const { isUserOptedOutOfEmailModule } = require('../lib/notifyEmailModulesGate');

const STATE_KEY = 'taskDeadlineReminder', FROM_HOUR = 8, LATE_DAYS = 7; // quá hạn lâu hơn thì thôi, tránh dồn việc cũ khi mới bật
const DAY = /^\d{4}-\d{2}-\d{2}/;
const daysTo = (today, day) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
const vn = day => day.split('-').reverse().join('/');

// → [{ key, task, stage: 'SOON' | 'LATE', deadline, left }]
function dueList(tasks, today) {
  const out = [];
  for (const task of tasks || []) {
    if (!task || !['TODO', 'DOING'].includes(task.status) || !DAY.test(task.deadline || '')) continue;
    const deadline = task.deadline.slice(0, 10), left = daysTo(today, deadline);
    const stage = left === 0 || left === 1 ? 'SOON' : (left < 0 && left >= -LATE_DAYS ? 'LATE' : null);
    if (stage) out.push({ key: `${task.id}|${deadline}|${stage}`, task, stage, deadline, left });
  }
  return out;
}
// Gộp theo người: { username: [dòng] }
function linesByUser(due) {
  const out = new Map(), add = (u, line) => { if (u) out.set(u, [...(out.get(u) || []), line]); };
  for (const { task, stage, deadline, left } of due) {
    const when = stage === 'SOON' ? (left === 0 ? 'hạn hôm nay' : `hạn ngày mai ${vn(deadline)}`) : `quá hạn ${-left} ngày (hạn ${vn(deadline)})`;
    add(task.assignedTo, `"${task.title}": ${when}`);
    if (task.assignedBy !== task.assignedTo && (stage === 'LATE' || task.externalAssignee)) add(task.assignedBy, `"${task.title}" giao cho ${task.assignedToName || 'chưa gán người'}: ${when}`);
  }
  return out;
}
async function mailOptions() {
  const c = (await getAppDataValue('emailConfig')) || {};
  if (c.enabled === false) return null;
  let user = null, pass = null;
  if (c.smtpAuthEnabled && c.smtpUser && c.smtpPassEnc) {
    try { pass = decryptSecret(c.smtpPassEnc); user = c.smtpUser; } catch (err) { console.error('⛔ [Nhắc hạn Công Việc] Không giải mã được mật khẩu SMTP:', err.message); }
  }
  return { host: c.smtpHost, port: c.smtpPort, encryption: resolveEncryption(c), user, pass, from: c.senderEmail, allowSelfSigned: !!c.smtpAllowSelfSigned, graph: resolveGraphOption(c), ews: resolveEwsOption(c) };
}

async function runTaskDeadlineReminder(now = new Date()) {
  if (now.getHours() < FROM_HOUR) return { skipped: 'chưa tới giờ' };
  const today = localDateStr(now);
  if ((await getAppDataValue(STATE_KEY))?.lastDay === today) return { skipped: 'đã nhắc hôm nay' };
  const [tasks, users] = [await getAllTasks(), (await getAppDataValue('users')) || []];
  const list = dueList(tasks, today);
  // Ghi nhận trước khi gửi: nhiều tiến trình cùng chạy hoặc khởi động lại giữa chừng thì không gửi trùng.
  await setAppDataValueIfMissing(STATE_KEY, {}); let due = null;
  await withLockedAppDataValue(STATE_KEY, cur => {
    due = null; if (cur?.lastDay === today) return cur;
    const told = new Set(cur?.told || []);
    // Lần chạy đầu tiên: việc đã quá hạn từ trước chỉ ghi nhận, không gửi dồn.
    due = list.filter(x => !told.has(x.key) && (cur?.lastDay || x.stage !== 'LATE'));
    const recent = [...told].filter(k => daysTo(today, k.split('|')[1]) >= -LATE_DAYS);
    return { lastDay: today, told: [...new Set([...recent, ...list.map(x => x.key)])] };
  });
  if (!due) return { skipped: 'đã nhắc hôm nay' };
  const options = due.length ? await mailOptions() : null; let sent = 0, mailed = 0; const failed = [];
  for (const [username, lines] of linesByUser(due)) {
    const u = users.find(x => x.username === username && x.active !== false); if (!u) continue;
    const title = lines.length === 1 ? 'Nhắc hạn công việc' : `Nhắc hạn ${lines.length} công việc`;
    try { await notifyUsers([username], 'TASK', title, `${lines.slice(0, 3).join('. ')}${lines.length > 3 ? `. Và ${lines.length - 3} việc khác` : ''}`, '/tab/task'); sent++; } catch (err) { console.error(`⛔ Nhắc hạn công việc: không gửi được cho ${username} —`, err.message); }
    if (!options || !u.email || isUserOptedOutOfEmailModule(u, 'TASK')) continue;
    const text = `${title}:\n${lines.map(x => `- ${x}`).join('\n')}`;
    try {
      const r = await sendMail({ ...options, to: [u.email], subject: `[VPDT] ${title}`, text: `${text}${buildReminderEmailLink('task')}`, html: buildNotificationEmailHtml({ badge: '⏰ Nhắc hạn công việc', bodyText: text, ctaUrl: buildReminderEmailUrl('task') }) });
      if (!r.simulated && (r.failed || []).length) failed.push(username); else if (!r.simulated) mailed++;
    } catch (err) { failed.push(username); console.error(`⛔ Nhắc hạn công việc: gửi email cho ${username} thất bại —`, err.message); }
  }
  if (sent) await insertSystemLog({
    username: 'system_scheduler', fullName: 'Hệ Thống (Tự Động)', ipAddress: 'SERVER (Scheduled Job)', module: 'TASK', actionType: 'DEADLINE_REMINDER', targetObject: 'tasks',
    description: `Nhắc hạn ${due.length} công việc: ${sent} người nhận thông báo, ${mailed} email${failed.length ? `, lỗi email: ${failed.join(', ')}` : ''}`, status: failed.length ? 'WARNING' : 'SUCCESS'
  }).catch(err => console.error('⛔ Nhắc hạn công việc: không ghi được nhật ký —', err.message));
  return { sent, mailed, failed: failed.length };
}
module.exports = { runTaskDeadlineReminder, dueList, linesByUser, STATE_KEY };
