// lib/esign.js — Chữ ký điện tử cơ bản (v33.07) cho các luồng duyệt không đi qua workflowEngine: KPI, Công & Phép, Giấy Phép, Ngân Sách...
// Giống "Ký điện tử cơ bản" ở lib/workflowEngine.js: bấm Duyệt là ký, danh tính lấy từ phiên đăng nhập, không hỏi PIN hay OTP.
// Mã xác thực (SHA-256) chụp nội dung hồ sơ đúng lúc ký + việc + người + giờ. Là bằng chứng lưu lại để tra cứu, không tự so lại khi hồ sơ được sửa hợp lệ về sau.
const crypto = require('crypto');
const SKIP = new Set(['eSigns', 'approval', 'log', 'history', 'infoRequests', 'updatedAt']); // phần tự dài ra theo từng lượt, không phải nội dung được ký
function hashOf(content, what, username, at) {
  const body = {}; for (const k of Object.keys(content || {}).sort()) if (!SKIP.has(k)) body[k] = content[k];
  return crypto.createHash('sha256').update(`${JSON.stringify(body)}|${what}|${username}|${at}`).digest('hex');
}
const list = (rec) => (Array.isArray(rec?.eSigns) ? rec.eSigns : []);
// Trả về danh sách chữ ký mới của hồ sơ; what: việc đã duyệt, hiện cho người xem.
const add = (rec, user, what, at) => [...list(rec), { what, by: user.username, name: user.name || user.username, at, hash: hashOf(rec, what, user.username, at) }].slice(-30);
// Dành cho các hàm sửa tại chỗ.
const put = (rec, user, what, at) => { rec.eSigns = add(rec, user, what, at); return rec; };
module.exports = { hashOf, add, put };
