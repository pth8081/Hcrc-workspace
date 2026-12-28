// jobs/checklistDraftReminder.js — v33.36: nhắc người đánh giá VSATTP (mẫu trừ điểm) còn bài để nháp quá lâu chưa nộp. Chạy mỗi giờ, chỉ gửi từ 08:00, mỗi người tối đa một thông báo một ngày.
// Cấu hình ở Hệ Thống → Cấu Hình Checklist: { enabled, days: để nháp mấy ngày thì nhắc, repeat: sau đó mấy ngày nhắc lại }. Chưa khai thì bật, nhắc sau 2 ngày, nhắc lại mỗi 2 ngày.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { notifyUsers } = require('../lib/notifications');
const { localDateStr } = require('../lib/attendance');

const CONFIG_KEY = 'checklistDraftRemindConfig', STATE_KEY = 'checklistDraftReminder', FROM_HOUR = 8, MAX_LINES = 5, DEFAULT_CONFIG = { enabled: true, days: 2, repeat: 2 };
const resolveConfig = (saved) => ({ ...DEFAULT_CONFIG, ...(saved || {}) });
function cleanConfig(input) {
  const { HttpError } = require('../lib/httpErrors'), read = (v, label) => { const n = Number(v); if (v === '' || v === null || !Number.isInteger(n) || n < 1 || n > 30) throw new HttpError(400, `${label} phải là số nguyên từ 1 đến 30`); return n; };
  return { enabled: input?.enabled !== false, days: read(input?.days, 'Số ngày để nháp'), repeat: read(input?.repeat, 'Số ngày nhắc lại') };
}
// "HH:mm:ss dd/mm/yyyy" (hoặc ngày đứng trước) → YYYY-MM-DD ; không đọc được thì ''.
const dayOf = (text) => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text || ''); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
const daysFrom = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);
// Bài VSATTP còn nháp và số ngày đã để. → [{ sub, age }]
function agedDrafts(submissions, templates, today) {
  const audit = new Set((templates || []).filter(t => t.templateKind === 'DEDUCTION').map(t => t.id));
  return (submissions || []).filter(s => s.status === 'DRAFT' && audit.has(s.templateId)).map(sub => ({ sub, from: dayOf(sub.startedAt || sub.createdAt) })).filter(x => x.from).map(({ sub, from }) => ({ sub, age: daysFrom(from, today) }));
}

async function runChecklistDraftReminder(now = new Date()) {
  if (now.getHours() < FROM_HOUR) return { skipped: 'chưa tới giờ' };
  const today = localDateStr(now), config = resolveConfig(await getAppDataValue(CONFIG_KEY)); if (!config.enabled) return { skipped: 'đang tắt' };
  if ((await getAppDataValue(STATE_KEY))?.lastDay === today) return { skipped: 'đã nhắc hôm nay' };
  const [submissions, templates, users] = await Promise.all([getAllForCollection('checklistSubmissions'), getAllForCollection('checklistTemplates'), getAppDataValue('users')]);
  const on = new Map((users || []).filter(u => u.active !== false && hasModuleAccessServer(u, 'checklist')).map(u => [u.username, u])), old = agedDrafts(submissions, templates, today).filter(x => x.age >= config.days && on.has(x.sub.submittedByUsername));
  // Ghi nhận trước khi gửi: máy chủ khởi động lại giữa chừng thì thiếu vài người, không gửi trùng.
  await setAppDataValueIfMissing(STATE_KEY, {}); let due = null;
  await withLockedAppDataValue(STATE_KEY, (cur) => {
    due = null; if (cur?.lastDay === today) return cur;
    const told = cur?.told || {}; due = new Set(old.filter(x => !told[x.sub.id] || daysFrom(told[x.sub.id], today) >= config.repeat).map(x => x.sub.id));
    return { lastDay: today, told: Object.fromEntries(old.map(x => [x.sub.id, due.has(x.sub.id) ? today : told[x.sub.id]])) };
  });
  if (!due) return { skipped: 'đã nhắc hôm nay' };
  let sent = 0;
  for (const username of new Set(old.filter(x => due.has(x.sub.id)).map(x => x.sub.submittedByUsername))) {
    const mine = old.filter(x => x.sub.submittedByUsername === username).sort((a, b) => b.age - a.age), more = mine.length - MAX_LINES; // nhắc thì liệt kê đủ các bài quá hạn của người đó
    try { await notifyUsers([username], 'CHECKLIST', `Bạn có ${mine.length} bài VSATTP để nháp chưa nộp`, `${mine.slice(0, MAX_LINES).map(x => `${x.sub.storeCode}: ${x.age} ngày${x.sub.evaluatedAt ? ', đã đánh giá xong' : ''}`).join('; ')}.${more > 0 ? ` Còn ${more} bài khác.` : ''} Vui lòng nộp, hoặc huỷ nếu không làm tiếp.`, '/tab/checklist'); sent++; } catch (err) { console.error(`⛔ Nhắc bài VSATTP để nháp: không gửi được cho ${username} —`, err.message); }
  }
  if (sent) console.log(`✅ Nhắc bài VSATTP để nháp: đã gửi ${sent} người.`);
  return { sent };
}
module.exports = { runChecklistDraftReminder, agedDrafts, resolveConfig, cleanConfig, CONFIG_KEY, STATE_KEY };
