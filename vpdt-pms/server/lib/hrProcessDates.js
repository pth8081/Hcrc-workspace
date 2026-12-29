// lib/hrProcessDates.js — v33.49: hạn các việc Onboarding/Offboarding luôn tính theo ngày vào làm hoặc ngày nghỉ việc hiện tại.
// Trước đây hạn chỉ tính một lần lúc tạo; sửa ngày thì các việc vẫn mang hạn cũ và báo quá hạn.
'use strict';
const PROBATION_DAYS = 60;
const DAY = 86400000, utc = (d) => Date.parse(`${String(d).slice(0, 10)}T00:00:00Z`);
const addDays = (d, n) => new Date(utc(d) + n * DAY).toISOString().slice(0, 10), daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
const vn = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const anchorField = (item) => (item.processType === 'ONBOARDING' ? 'startDate' : 'lastWorkingDate');
const isOpen = (task) => !['DONE', 'SKIPPED'].includes(task.status);

// Chỉ nhận đúng YYYY-MM-DD và ngày có thật (ô ngày trên trình duyệt cho gõ năm 5 chữ số, file Excel có thể là chữ).
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && Number.isFinite(utc(d)) && addDays(d, 0) === d && d >= '1990-01-01' && d <= '2100-12-31';
const todayLocal = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

// Ngày gốc suy ra từ hạn của các việc và mẫu việc: lấy ngày mà quá nửa số việc cùng ra (vài mẫu có thể đã đổi số ngày sau lúc tạo).
function inferAnchor(tasks, templates) {
  const by = new Map((templates || []).map(t => [t.id, t])), count = new Map(); let n = 0;
  for (const t of tasks || []) { const tpl = by.get(t.templateId); if (!tpl || !isDay(t.dueDate)) continue; n++; const a = addDays(t.dueDate, -(Number(tpl.dueDaysOffset) || 0)); count.set(a, (count.get(a) || 0) + 1); }
  const best = [...count].sort((x, y) => y[1] - x[1])[0]; return n >= 2 && best[1] * 2 > n ? best[0] : null;
}
// Ngày gốc mà hạn các việc đang dựa vào. Onboarding cũ: ngày dự kiến luôn = ngày gốc + 60 và chưa từng sửa riêng, nên tin hơn mẫu việc.
function anchorOf(item, templates, oldDate, edited) {
  if (isDay(item.taskAnchorDate)) return item.taskAnchorDate;
  if (item.processType === 'ONBOARDING' && isDay(item.targetEndDate)) return addDays(item.targetEndDate, -PROBATION_DAYS);
  return inferAnchor(item.tasks, templates) || (edited && isDay(oldDate) ? oldDate : null);
}
// Dời hạn các việc chưa làm và ngày dự kiến theo ngày mới. Sửa tại chỗ. → null nếu đang đúng, hoặc { moved, reopened, days, oldTarget, newTarget }.
// Hồ sơ đã đổi ngày từ trước bản này (hạn còn theo ngày cũ): bấm Lưu lại là được tính lại.
// Việc đã bị job ghi OVERDUE mà hạn mới chưa tới thì về PENDING, nếu không màn hình vẫn báo quá hạn và job không nhắc lại nữa.
function reschedule(item, templates, oldDate) {
  const now = item[anchorField(item)]; if (!isDay(now)) return null;
  const from = anchorOf(item, templates, oldDate, oldDate !== now); if (!from) return null;
  const days = daysBetween(from, now), oldTarget = item.targetEndDate || null, today = todayLocal(); let moved = 0, reopened = 0; item.taskAnchorDate = now;
  for (const t of item.tasks || []) {
    if (!isOpen(t) || !isDay(t.dueDate)) continue;
    if (days) { t.dueDate = addDays(t.dueDate, days); moved++; }
    if (t.status === 'OVERDUE' && t.dueDate >= today) { t.status = 'PENDING'; reopened++; }
  }
  item.targetEndDate = item.processType === 'ONBOARDING' ? addDays(now, PROBATION_DAYS) : now;
  return days || reopened ? { moved, reopened, days, oldTarget, newTarget: item.targetEndDate } : null;
}

// Hợp đồng thử việc còn nháp đi theo ngày vào làm. Nhân Sự đã tự sửa thời hạn (ví dụ thử việc 30 ngày) thì giữ số ngày đó.
function moveDraftContract(contract, item, oldTarget, actor, at) {
  const { startDate: s, endDate: e } = contract, span = s && e && e > s && e !== oldTarget && e !== item.targetEndDate ? daysBetween(s, e) : null, custom = span !== null && span <= 180 ? span : null; // quá 180 ngày không phải thử việc: là lệch năm
  const startDate = item.startDate, endDate = custom === null ? item.targetEndDate : addDays(startDate, custom); if (s === startDate && e === endDate) return contract;
  return { ...contract, startDate, endDate, updatedAt: at, updatedBy: actor.username, history: [...(contract.history || []), { action: 'EDITED', by: actor.username, byName: actor.name, time: at, detail: `Đổi thời hạn theo ngày vào làm mới: ${vn(startDate)} đến ${vn(endDate)} (trước: ${vn(s) || 'chưa có'} đến ${vn(e) || 'chưa có'})` }] };
}
module.exports = { PROBATION_DAYS, addDays, vn, isDay, inferAnchor, reschedule, moveDraftContract };
