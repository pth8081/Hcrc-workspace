// jobs/checklistDeadlineReminder.js — v33.43: nhắc hạn khắc phục các mục chưa đạt của bài kiểm soát đã nộp. Chạy mỗi giờ, gửi từ 08:00.
// Mỗi hạn báo hai lần: sắp tới hạn (trước `before` ngày) và quá hạn. Siêu thị đã gửi phản hồi thì
// không nhắc nữa. Bài siêu thị tự làm không nhắc vì không có bước phản hồi để biết đã xong.
'use strict';
const { getAllAppData, getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const { notifyUsers } = require('../lib/notifications');
const { localDateStr } = require('../lib/attendance');
const { failedItems, storeRecipients } = require('../lib/checklistFollowup');
const { HttpError } = require('../lib/httpErrors');

const CONFIG_KEY = 'checklistDeadlineRemindConfig', STATE_KEY = 'checklistDeadlineReminder', FROM_HOUR = 8;
const LATE_DAYS = 7; // quá hạn lâu hơn thì thôi, tránh dồn dập dữ liệu cũ khi mới bật
const DEFAULT_CONFIG = { enabled: true, before: 1 };
const resolveConfig = saved => ({ ...DEFAULT_CONFIG, ...(saved || {}) });
function cleanConfig(input) {
  const n = Number(input?.before);
  if (input?.before === '' || input?.before == null || !Number.isInteger(n) || n < 0 || n > 14) throw new HttpError(400, 'Số ngày nhắc trước phải là số nguyên từ 0 đến 14');
  return { enabled: input.enabled !== false, before: n };
}
const daysTo = (today, day) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);

// → [{ key, sub, stage: 'SOON' | 'LATE', deadline, count }]
function dueList(submissions, templates, today, before) {
  const byId = new Map((templates || []).map(t => [t.id, t])), out = [];
  for (const sub of submissions || []) {
    if (sub.status !== 'SUBMITTED' || sub.templateType !== 'CONTROL_AUDIT' || sub.storeResponseText) continue;
    const counts = new Map();
    failedItems(sub, byId.get(sub.templateId)).forEach(i => { if (i.deadline) counts.set(i.deadline, (counts.get(i.deadline) || 0) + 1); });
    for (const [deadline, count] of counts) {
      const left = daysTo(today, deadline), stage = left >= 0 && left <= before ? 'SOON' : (left < 0 && left >= -LATE_DAYS ? 'LATE' : null);
      if (stage) out.push({ key: `${sub.id}|${deadline}|${stage}`, sub, stage, deadline, count });
    }
  }
  return out;
}

async function runChecklistDeadlineReminder(now = new Date()) {
  if (now.getHours() < FROM_HOUR) return { skipped: 'chưa tới giờ' };
  const config = resolveConfig(await getAppDataValue(CONFIG_KEY)); if (!config.enabled) return { skipped: 'đang tắt' };
  const today = localDateStr(now);
  if ((await getAppDataValue(STATE_KEY))?.lastDay === today) return { skipped: 'đã nhắc hôm nay' };
  const [submissions, templates, appData] = await Promise.all([getAllForCollection('checklistSubmissions'), getAllForCollection('checklistTemplates'), getAllAppData()]);
  const users = appData.users || [];
  const list = dueList(submissions, templates, today, config.before);
  // Ghi nhận trước khi gửi: nhiều tiến trình cùng chạy hoặc khởi động lại giữa chừng thì không gửi trùng.
  await setAppDataValueIfMissing(STATE_KEY, {}); let due = null;
  await withLockedAppDataValue(STATE_KEY, cur => {
    due = null; if (cur?.lastDay === today) return cur;
    const told = new Set(cur?.told || []);
    // Lần chạy đầu tiên: các hạn đã qua chỉ ghi nhận, không gửi dồn.
    due = list.filter(x => !told.has(x.key) && (cur?.lastDay || x.stage !== 'LATE'));
    const recent = [...told].filter(k => daysTo(today, k.split('|')[1]) >= -LATE_DAYS); // đổi số ngày nhắc rồi đổi lại cũng không báo lần hai
    return { lastDay: today, told: [...new Set([...recent, ...list.map(x => x.key)])] };
  });
  if (!due) return { skipped: 'đã nhắc hôm nay' };
  let sent = 0;
  for (const { sub, stage, deadline, count } of due) {
    const auditor = users.find(u => u.username === sub.submittedByUsername && u.active !== false);
    const store = storeRecipients(sub.storeCode, users, appData), to = new Set(store.to);
    if (auditor && stage === 'LATE') to.add(auditor.username);
    if (!to.size) continue;
    const day = deadline.split('-').reverse().join('/');
    try {
      await notifyUsers([...to], 'CHECKLIST', stage === 'SOON' ? `${sub.storeCode}: ${count} mục checklist cần khắc phục trước ${day}` : `${sub.storeCode}: ${count} mục checklist đã quá hạn khắc phục (${day})`,
        `${sub.templateName || 'Checklist'}.${store.canRespond ? ' Siêu thị chưa gửi phản hồi.' : ' Siêu thị chưa có ai được cấp quyền gửi phản hồi checklist.'}`, '/tab/checklist');
      sent++;
    } catch (err) { console.error(`⛔ Nhắc hạn khắc phục checklist: không gửi được cho ${sub.storeCode} —`, err.message); }
  }
  if (sent) console.log(`✅ Nhắc hạn khắc phục checklist: đã gửi ${sent} thông báo.`);
  return { sent };
}
module.exports = { runChecklistDeadlineReminder, dueList, resolveConfig, cleanConfig, CONFIG_KEY, STATE_KEY };
