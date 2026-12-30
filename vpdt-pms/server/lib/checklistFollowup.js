// lib/checklistFollowup.js — v33.43: báo siêu thị khi có kết quả đánh giá, và nhắc hạn khắc phục các mục chưa đạt.
'use strict';
const { computeAnswerResultLabel, computeVisibleQuestions, isDeductionTemplate, hasAnyChecklistPerm } = require('./checklist');
const { DEFAULT_CONFIG: FLOW_DEFAULT } = require('./attendanceFlow');

// Các mục chưa đạt của một bài đã nộp. → [{ text, deadline: 'YYYY-MM-DD' | '' }]
function failedItems(sub, template) {
  if (!template) return [];
  const day = v => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
  if (isDeductionTemplate(template)) {
    const names = new Map();
    (template.categories || []).forEach(c => (c.subItems || []).forEach(s => (s.criteria || []).forEach(x => names.set(x.id, x.text || x.name || s.name || c.name))));
    return (sub.deductions || []).filter(d => Number(d.deductedPoints) > 0).map(d => ({ text: d.description || names.get(d.criteriaId) || 'Mục bị trừ điểm', deadline: day(d.deadline) }));
  }
  const byQ = new Map((sub.answers || []).map(a => [a.questionId, a]));
  return computeVisibleQuestions(template, sub.answers || []).filter(q => computeAnswerResultLabel(q, byQ.get(q.id)) === 'Không đạt')
    .map(q => ({ text: q.text || 'Câu chưa đạt', deadline: day(byQ.get(q.id).deadline) }));
}

// Người nhận ở siêu thị: giám đốc siêu thị, cửa hàng trưởng (chức danh hoặc người chỉ định trong Quy Trình Duyệt công phép) mở được
// module. Nếu trong số đó chưa ai gửi phản hồi được thì báo thêm nhân viên siêu thị có quyền checklist. Quản trị đặt "chỉ người tạo xem"
// thì siêu thị không xem được bài nên không báo. → { to: [username], canRespond }
function storeRecipients(storeCode, users, appData) {
  const { hasModuleAccessServer, deptAutoViewOn } = require('./recordViewScope');
  if (!deptAutoViewOn(appData, 'checklist', 'DEPT')) return { to: [], canRespond: false };
  const norm = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const flow = appData?.attendanceFlow, levels = flow?.storeLevels?.length ? flow.storeLevels : FLOW_DEFAULT.storeLevels;
  const inStore = levels.filter(l => !l.dept).flatMap(l => l.titles || []); // bước lấy người ở văn phòng không phải quản lý của siêu thị
  const titles = new Set((inStore.length || !levels.some(l => l.dept) ? inStore : FLOW_DEFAULT.storeLevels.flatMap(l => l.titles)).map(norm)), named = new Set(levels.flatMap(l => l.usernames || []));
  const staff = (users || []).filter(u => u.active !== false && u.posType === 'STORE' && u.dept === storeCode && hasModuleAccessServer(u, 'checklist'));
  const managers = staff.filter(u => named.has(u.username) || titles.has(norm(u.jobTitle)));
  const responders = managers.some(hasAnyChecklistPerm) ? [] : staff.filter(hasAnyChecklistPerm);
  const to = [...new Set([...managers, ...responders].map(u => u.username))];
  return { to, canRespond: managers.some(hasAnyChecklistPerm) || responders.length > 0 };
}

function resultMessage(sub, items, canRespond) {
  const vn = d => d.split('-').reverse().join('/');
  const score = Number.isFinite(sub.scorePercent) ? `Điểm ${Math.round(sub.scorePercent * 10) / 10}%` : (sub.isPassed === true ? 'Đạt' : sub.isPassed === false ? 'Chưa đạt' : 'Đã có kết quả');
  const first = items.map(i => i.deadline).filter(Boolean).sort()[0];
  return `${score}. ${items.length ? `${items.length} mục cần khắc phục${first ? `, hạn sớm nhất ${vn(first)}` : ''}. ${canRespond ? 'Vui lòng xem và gửi phản hồi.' : 'Vui lòng xem và khắc phục.'}` : 'Không có mục nào cần khắc phục.'}`;
}

module.exports = { failedItems, storeRecipients, resultMessage };
