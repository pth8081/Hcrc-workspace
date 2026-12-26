// lib/kpiFlow.js — Ai đánh giá KPI của ai (Cơ Cấu Tổ Chức > Cấu Hình Đánh Giá KPI). Cách khai và thứ tự xét giống Quy Trình Duyệt công phép
// (lib/attendanceFlow.js): theo người → theo phòng/siêu thị → mặc định của siêu thị, một hoặc nhiều cấp, cấp cuối là Nhân Sự. Cấu hình lưu riêng, không ảnh hưởng công phép.
// Từ v33.09 đây là cấu hình chung để tạo kỳ KPI mới; mỗi kỳ giữ bản chép riêng (lib/kpiPeriod.js).
const flow = require('./attendanceFlow');

const CONFIG_KEY = 'kpiFlowConfig';
const WORDS = { step: 'Cấp', selfReason: 'Là người đánh giá của đơn vị, chưa chọn ai đánh giá mình', goneReason: 'Người đánh giá không còn tài khoản', lockedReason: 'Người đánh giá đã khoá tài khoản', levels: 'cấp quản lý', needLevel: 'cấp đánh giá', who: 'người đánh giá', selfError: 'không thể tự đánh giá KPI của mình' };
const OPTS = { can: (u) => !!u && u.active !== false, hr: (u) => !!u?.perms?.nhanSuManage, words: WORDS };
const context = (saved, users) => flow.context(saved, users, OPTS);
// → [{ step, users }] theo thứ tự cấp, không gồm cấp cuối Nhân Sự. Cấp chưa có ai thì bỏ qua.
const evaluatorsOf = (person, ctx) => flow.planOf(person, ctx).steps.filter(x => x.users.length).map(x => ({ step: x.no, users: x.users }));

// KPI của một người do ai đánh giá, để hiện ở ô tra cứu.
function checkOf(person, ctx) {
  const chain = evaluatorsOf(person, ctx).map(x => ({ step: x.step, names: x.users.map(u => `${u.name || u.username}${u.jobTitle ? `, ${u.jobTitle}` : ''}`) }));
  chain.push({ hr: true, names: ['Nhân Sự'], nobody: !flow.hrUsers(ctx, person.username).length });
  return { name: person.name || person.username, dept: person.dept || '', reason: flow.planOf(person, ctx).reason, kinds: [{ kind: 'KPI', label: 'Đánh giá KPI', chain }] };
}

module.exports = { CONFIG_KEY, WORDS, OPTS, context, evaluatorsOf, checkOf };
