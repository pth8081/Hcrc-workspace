// lib/infoRequest.js — "Yêu Cầu Bổ Sung" cho đơn đang chờ duyệt (v33.05): đơn nghỉ, làm thêm, đổi ca, giải trình công.
// Đơn vẫn ở bước đang chờ và vẫn giữ phép, giữ ca như cũ; chỉ ghi thêm người duyệt cần gì và nhân viên trả lời gì.
// infoRequests: [{ by, name, at, comment, answer, answeredAt }] ; dòng cuối chưa có answer là đang chờ nhân viên.
const { HttpError } = require('./httpErrors');
const list = (rec) => (Array.isArray(rec?.infoRequests) ? rec.infoRequests.filter(x => x?.name && x.comment) : []);
const openOf = (rec) => { const last = list(rec).at(-1); return last && !last.answeredAt ? last : null; };
const clean = (v, message) => { const s = String(v ?? '').trim().slice(0, 500); if (!s) throw new HttpError(400, message); return s; };
function ask(rec, user, comment, at) {
  const text = clean(comment, 'Vui lòng ghi rõ cần bổ sung gì');
  if (openOf(rec)) throw new HttpError(409, 'Đã yêu cầu bổ sung rồi, đang chờ nhân viên trả lời');
  return { ...rec, infoRequests: [...list(rec), { by: user.username, name: user.name || user.username, at, comment: text }].slice(-20) };
}
function answer(rec, reply, at) {
  if (!openOf(rec)) throw new HttpError(409, 'Đơn này không có yêu cầu bổ sung nào đang chờ');
  const text = clean(reply, 'Vui lòng nhập nội dung bổ sung');
  return { ...rec, infoRequests: list(rec).map((x, i, a) => (i === a.length - 1 ? { ...x, answer: text, answeredAt: at } : x)) };
}
// Duyệt qua khi nhân viên chưa trả lời: đóng câu hỏi để người ở bước sau hỏi được.
const settle = (rec, user, at) => (openOf(rec) ? answer(rec, `${user.name || user.username} đã duyệt, không cần bổ sung nữa`, at) : rec);
module.exports = { ask, answer, settle, openOf, list };
