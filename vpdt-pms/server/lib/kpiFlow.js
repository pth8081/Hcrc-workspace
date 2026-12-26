// lib/kpiFlow.js — Ai đánh giá KPI của ai (Cơ Cấu Tổ Chức > Cấu Hình Đánh Giá KPI). Cách khai và thứ tự xét giống Quy Trình Duyệt công phép
// (lib/attendanceFlow.js): theo người → theo phòng/siêu thị → mặc định của siêu thị, một hoặc nhiều cấp, cấp cuối là Nhân Sự. Cấu hình lưu riêng, không ảnh hưởng công phép.
// Phần chấm điểm KPI chưa có; khi làm thì lấy người đánh giá từ evaluatorsOf().
const flow = require('./attendanceFlow');

const CONFIG_KEY = 'kpiFlowConfig';
const WORDS = { step: 'Cấp', selfReason: 'Là người đánh giá của đơn vị, chưa chọn ai đánh giá mình', goneReason: 'Người đánh giá không còn tài khoản', lockedReason: 'Người đánh giá đã khoá tài khoản', levels: 'cấp quản lý', needLevel: 'cấp đánh giá', who: 'người đánh giá', selfError: 'không thể tự đánh giá KPI của mình' };
const OPTS = { can: (u) => !!u && u.active !== false, hr: (u) => !!u?.perms?.nhanSuManage, words: WORDS };
const context = (saved, users) => flow.context(saved, users, OPTS);
// → [{ step, users }] theo thứ tự cấp, không gồm cấp cuối Nhân Sự. Cấp chưa có ai thì bỏ qua.
const evaluatorsOf = (person, ctx) => flow.planOf(person, ctx).steps.filter(x => x.users.length).map(x => ({ step: x.no, users: x.users }));

module.exports = { CONFIG_KEY, WORDS, OPTS, context, evaluatorsOf };
