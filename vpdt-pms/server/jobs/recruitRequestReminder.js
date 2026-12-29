// jobs/recruitRequestReminder.js — v33.52: nhắc Tuyển dụng các yêu cầu xoá hồ sơ còn 1 ngày hoặc quá hạn. Chỉ nhắc, KHÔNG tự xoá. Mỗi yêu cầu mỗi ngày một lần, từ 08:00.
'use strict';
const store = require('../lib/recruitStore'), R = require('../lib/recruit'), mail = require('../lib/recruitMail');
async function runRecruitRequestReminder(now = Date.now()) {
  await require('../lib/recruitService').finishLeftovers(now).catch(err => { if (err.status !== 503) console.error('⛔ [Tuyển dụng] Chưa báo nốt được yêu cầu đã xoá:', err.message); });
  if (new Date(now + 7 * 3600e3).getUTCHours() < 8) return 0;
  const today = R.vnDay(now); let rows;
  try { rows = await store.list('request', { status: ['WAIT', 'VERIFY'], limit: 2000, oldest: true }); } catch (err) { if (err.status === 503) return 0; throw err; }
  const due = rows.filter(r => r.due <= R.addDays(today, 1) && r.remindedOn !== today); if (!due.length) return 0;
  for (const r of due) await store.tx(async (t) => t.put('request', { ...(await t.get('request', r.id)), remindedOn: today }));
  const late = due.filter(r => r.due < today), line = (r) => `${r.code}: hạn ${R.showDay(r.due)}${r.due < today ? ', ĐÃ QUÁ HẠN' : ''}`;
  await mail.tellRecruiters(`${due.length} yêu cầu của ứng viên ${late.length ? `cần xử lý, ${late.length} đã quá hạn` : 'sắp đến hạn'}`, `${due.slice(0, 20).map(line).join('\n')}\n\nHệ thống không tự xoá hồ sơ. Mở Tuyển Dụng, Quản Lý Ứng Viên, Yêu Cầu Của Ứng Viên để xử lý.`);
  return due.length;
}
module.exports = { runRecruitRequestReminder };
