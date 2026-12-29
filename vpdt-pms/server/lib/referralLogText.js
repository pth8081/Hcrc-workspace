// lib/referralLogText.js — v33.54: dòng nhật ký CREATE_RECRUITMENT_REFERRAL không được chứa họ tên ứng viên (ứng viên có quyền yêu cầu xoá, nhật ký thì không xoá theo).
'use strict';
const ACTION = 'CREATE_RECRUITMENT_REFERRAL', HIDDEN = 'đã ẩn họ tên', HEAD = 'Giới thiệu ứng viên [';
// Dấu ] cuối có thể thiếu: POST /api/log cắt mô tả còn 500 ký tự.
const LINE = /^Giới thiệu ứng viên \[([\s\S]*)\] cho vị trí \[([\s\S]*?)\]?$/;
// Mã luôn có chữ số và không có khoảng trắng; "mã văn an" là họ tên, không phải mã.
const CODE = /^mã (?=\D*\d)(\S+)$/;
// kind: 'code' đã là mã | 'hidden' đã ẩn | 'name' còn tên | 'broken' có thể còn tên nhưng không tách được | 'other' dòng khác
function parse(description) {
  const s = String(description || ''), m = LINE.exec(s);
  if (!m) return s === `${HEAD}${HIDDEN}]` ? { kind: 'hidden' } : { kind: s.startsWith(HEAD) ? 'broken' : 'other' };
  const code = CODE.exec(m[1]); if (code) return { kind: 'code', code: code[1], job: m[2] };
  return { kind: m[1] === HIDDEN ? 'hidden' : 'name', name: m[1], job: m[2] };
}
const line = (who, job) => `${HEAD}${who}]${job === undefined ? '' : ` cho vị trí [${job}]`}`;
// Dùng khi ghi nhật ký: tab mở từ trước bản 33.53 vẫn gửi mô tả có họ tên.
function hideName(description) { const p = parse(description); return p.kind === 'name' || p.kind === 'broken' ? line(HIDDEN, p.job) : description; }
module.exports = { ACTION, HIDDEN, parse, line, hideName };
