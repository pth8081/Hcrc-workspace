// lib/checklistFollowup.js — v33.43: báo siêu thị khi có kết quả đánh giá, và nhắc hạn khắc phục các mục chưa đạt.
'use strict';
const { computeAnswerResultLabel, computeVisibleQuestions, isDeductionTemplate } = require('./checklist');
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

// Người nhận ở siêu thị: giám đốc siêu thị, cửa hàng trưởng (chức danh lấy theo Quy Trình Duyệt công phép). Siêu thị chưa có ai
// giữ chức danh đó thì báo nhân viên siêu thị vào được module Checklist.
function storeRecipients(storeCode, users, flowConfig, canOpen) {
  const norm = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const levels = flowConfig?.storeLevels?.length ? flowConfig.storeLevels : FLOW_DEFAULT.storeLevels;
  const titles = new Set(levels.flatMap(l => l.titles || []).map(norm));
  const staff = (users || []).filter(u => u.active !== false && u.posType === 'STORE' && u.dept === storeCode);
  const managers = staff.filter(u => titles.has(norm(u.jobTitle)));
  return (managers.length ? managers : staff.filter(canOpen)).map(u => u.username);
}

function resultMessage(sub, items) {
  const vn = d => d.split('-').reverse().join('/');
  const score = Number.isFinite(sub.scorePercent) ? `Điểm ${Math.round(sub.scorePercent * 10) / 10}%` : (sub.isPassed === true ? 'Đạt' : sub.isPassed === false ? 'Chưa đạt' : 'Đã có kết quả');
  const first = items.map(i => i.deadline).filter(Boolean).sort()[0];
  return `${score}. ${items.length ? `${items.length} mục cần khắc phục${first ? `, hạn sớm nhất ${vn(first)}` : ''}. Vui lòng xem và gửi phản hồi.` : 'Không có mục nào cần khắc phục.'}`;
}

module.exports = { failedItems, storeRecipients, resultMessage };
