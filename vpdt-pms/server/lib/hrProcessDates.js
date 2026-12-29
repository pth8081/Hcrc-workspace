// lib/hrProcessDates.js — v33.49: hạn các việc Onboarding/Offboarding luôn tính theo ngày vào làm hoặc ngày nghỉ việc hiện tại.
// Trước đây hạn chỉ tính một lần lúc tạo; sửa ngày thì các việc vẫn mang hạn cũ và báo quá hạn.
'use strict';
const PROBATION_DAYS = 60;
const DAY = 86400000, utc = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);
const addDays = (d, n) => new Date(utc(d) + n * DAY).toISOString().slice(0, 10), daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
const vn = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const anchorField = (item) => (item.processType === 'ONBOARDING' ? 'startDate' : 'lastWorkingDate');
const isOpen = (task) => !['DONE', 'SKIPPED'].includes(task.status);

// Ngày gốc suy ra từ hạn của các việc và mẫu việc. Chỉ tin khi mọi việc cùng ra một ngày (mẫu có thể đã đổi số ngày sau lúc tạo).
function inferAnchor(tasks, templates) {
  const by = new Map((templates || []).map(t => [t.id, t])), found = new Set(); let n = 0;
  for (const t of tasks || []) { const tpl = by.get(t.templateId); if (!tpl || !t.dueDate) continue; n++; found.add(addDays(t.dueDate, -(Number(tpl.dueDaysOffset) || 0))); }
  return n >= 2 && found.size === 1 ? [...found][0] : null;
}
// Ngày gốc mà hạn các việc đang dựa vào. oldDate: ngày trước lần sửa này; edited: lần này có đổi ngày không.
function anchorOf(item, templates, oldDate, edited) {
  if (item.taskAnchorDate) return item.taskAnchorDate;
  const inferred = inferAnchor(item.tasks, templates); if (inferred) return inferred; if (!edited) return null;
  return item.processType === 'ONBOARDING' && item.targetEndDate ? addDays(item.targetEndDate, -PROBATION_DAYS) : oldDate;
}
// Dời hạn các việc chưa làm và ngày dự kiến theo ngày mới. Sửa tại chỗ. → null nếu đang đúng, hoặc { moved, days, oldTarget, newTarget }.
// Hồ sơ đã đổi ngày từ trước bản này (hạn còn theo ngày cũ): bấm Lưu lại là được tính lại.
function reschedule(item, templates, oldDate) {
  const now = item[anchorField(item)]; if (!now) return null;
  const edited = oldDate !== now, from = anchorOf(item, templates, oldDate, edited); if (!from) return null;
  const days = daysBetween(from, now), oldTarget = item.targetEndDate || null; item.taskAnchorDate = now; if (!days) return null;
  let moved = 0; for (const t of item.tasks || []) if (isOpen(t) && t.dueDate) { t.dueDate = addDays(t.dueDate, days); moved++; }
  item.targetEndDate = item.processType === 'ONBOARDING' ? addDays(now, PROBATION_DAYS) : now;
  return { moved, days, oldTarget, newTarget: item.targetEndDate };
}

// Hợp đồng thử việc còn nháp đi theo ngày vào làm. Nhân Sự đã tự sửa thời hạn (ví dụ thử việc 30 ngày) thì giữ số ngày đó.
function moveDraftContract(contract, item, oldTarget, actor, at) {
  const { startDate: s, endDate: e } = contract, custom = s && e && e > s && e !== oldTarget ? daysBetween(s, e) : null;
  const startDate = item.startDate, endDate = custom === null ? item.targetEndDate : addDays(startDate, custom); if (s === startDate && e === endDate) return contract;
  return { ...contract, startDate, endDate, updatedAt: at, updatedBy: actor.username, history: [...(contract.history || []), { action: 'EDITED', by: actor.username, byName: actor.name, time: at, detail: `Đổi thời hạn theo ngày vào làm mới: ${vn(startDate)} đến ${vn(endDate)} (trước: ${vn(s) || 'chưa có'} đến ${vn(e) || 'chưa có'})` }] };
}
module.exports = { PROBATION_DAYS, addDays, vn, inferAnchor, reschedule, moveDraftContract };
