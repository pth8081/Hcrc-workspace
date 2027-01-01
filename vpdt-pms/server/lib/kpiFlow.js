// lib/kpiFlow.js — Ai đánh giá KPI của ai (Đánh Giá KPI > Cấu Hình > Người Đánh Giá Chung, và riêng từng Kỳ KPI). Cách khai và thứ tự xét giống Quy Trình Duyệt công phép
// (lib/attendanceFlow.js): theo người → theo phòng/siêu thị → mặc định của siêu thị, một hoặc nhiều cấp, cấp cuối là Nhân Sự. Cấu hình lưu riêng, không ảnh hưởng công phép.
// Từ v33.09 đây là cấu hình chung để tạo kỳ KPI mới; mỗi kỳ giữ bản chép riêng (lib/kpiPeriod.js).
const flow = require('./attendanceFlow');

const CONFIG_KEY = 'kpiFlowConfig';
const WORDS = { step: 'Cấp', selfReason: 'Là người đánh giá của đơn vị, chưa chọn ai đánh giá mình', goneReason: 'Người đánh giá không còn tài khoản', lockedReason: 'Người đánh giá đã khoá tài khoản', levels: 'cấp quản lý', needLevel: 'cấp đánh giá', who: 'người đánh giá', selfError: 'không thể tự đánh giá KPI của mình' };
// Người quản lý KPI (đánh giá cấp cuối, tạo và khoá kỳ, điều chỉnh điểm): quyền Quản Lý KPI, hoặc Quản lý Nhân Sự như trước.
const isManager = (u) => !!(u?.perms?.kpiManage || u?.perms?.nhanSuManage);
const OPTS = { can: (u) => !!u && u.active !== false, hr: isManager, words: WORDS };
// care: { saved: AppData của Siêu Thị Phụ Trách, at: ngày cuối kỳ } (lib/kpiStoreCare.js). Không đưa vào thì coi như chưa khai ai.
const context = (saved, users, care) => { const ctx = flow.context(saved, users, OPTS); ctx.care = require('./kpiStoreCare').careFor(care?.saved, care?.at || today(), () => ctx); ctx.isStandIn = (username) => Object.values(require('./kpiStoreCare').resolve(care?.saved).evaluators).some(e => e.usernames.includes(username)); return ctx; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// → [{ step, users }] các cấp quản lý đánh giá trên hệ thống, không gồm siêu thị phụ trách, cấp ký bên ngoài và cấp cuối Nhân Sự. Cấp chưa có ai thì bỏ qua.
const evaluatorsOf = (person, ctx) => flow.planOf(person, ctx).steps.filter(x => x.users.length && !x.care).map(x => ({ step: x.no, users: x.users }));
// Các siêu thị mà người này thay mặt đánh giá KPI của person.
const careStoresOf = (person, user, ctx) => (!person || person.username === user.username ? [] : flow.planOf(person, ctx).steps.filter(x => x.care).flatMap(x => x.parts.filter(p => p.users.some(u => u.username === user.username)).map(p => p.store)));

// Ai xác nhận bước Nhân Sự của một người (v33.18). Dòng cấu hình áp cho người đó (theo người → phòng, siêu thị → mặc định siêu thị) có chọn Nhân Sự thì CHỈ những người được chọn,
// không cần quyền gì thêm. Không chọn, hoặc người được chọn không còn ai làm được (nghỉ, khoá tài khoản, là chính người được đánh giá) thì dùng mọi người có quyền quản lý KPI, để phiếu không bị treo.
// → { users, picked: đang theo người được chọn, lost: có chọn nhưng không còn ai làm được (người duy nhất được chọn là chính người này thì không tính) }
const namedHr = (hr, ctx) => [...new Set([...hr.usernames.map(n => ctx.ix.byName.get(n)).filter(Boolean), ...(hr.dept ? flow.levelHolders(hr, '', ctx) : [])])].filter(u => ctx.can(u) && require('./recordViewScope').hasModuleAccessServer(u, 'kpiReview')); // bị khoá module Đánh Giá KPI thì không bấm xác nhận được
function hrOf(person, ctx) {
  const c = ctx.config, { rule } = person ? flow.ruleOf(person, c) : {}, hr = !person ? null : rule ? rule.hr : flow.isStore(person) ? c.storeHr : null;
  const named = hr ? namedHr(hr, ctx) : [], users = named.filter(u => u.username !== person.username);
  return users.length ? { users, picked: true, lost: false } : { users: flow.hrUsers(ctx, person?.username), picked: false, lost: !!hr && !named.length };
}
const isHrOf = (person, user, ctx) => hrOf(person, ctx).users.some(u => u.username === user.username);

// KPI của một người do ai đánh giá, để hiện ở ô tra cứu.
function checkOf(person, ctx, profiles) {
  const gap = require('./flowApproverGap');
  const who = (u) => `${u.name || u.username}${u.jobTitle ? `, ${u.jobTitle}` : ''}`;
  const chain = flow.planOf(person, ctx).steps.filter(x => x.users.length || x.paper || x.parts?.length).map(x => (x.paper ? { step: x.no, paper: true, names: x.signers.length ? x.signers.map(s => [s.name, s.title].filter(Boolean).join(', ')) : ['chưa có ai'] } : x.care ? { step: x.no, care: true, names: x.parts.map(p => `${p.store}: ${p.users.map(u => u.name || u.username).join(' hoặc ') || 'chưa có ai'}`) } : { step: x.no, names: x.users.map(who) }));
  const hr = hrOf(person, ctx); chain.push({ hr: true, names: hr.picked ? hr.users.map(u => `${u.name || u.username}${u.jobTitle ? `, ${u.jobTitle}` : ''}`) : ['Nhân Sự'], nobody: !hr.users.length });
  return { name: person.name || person.username, dept: person.dept || '', reason: flow.planOf(person, ctx).reason, blocked: gap.gapsOf(person, ctx, { kpi: true, resigned: gap.resignedOf(profiles) }).join('. '), kinds: [{ kind: 'KPI', label: 'Đánh giá KPI', chain }] };
}

module.exports = { careStoresOf, hrOf, isHrOf, namedHr, isManager, CONFIG_KEY, WORDS, OPTS, context, evaluatorsOf, checkOf };
