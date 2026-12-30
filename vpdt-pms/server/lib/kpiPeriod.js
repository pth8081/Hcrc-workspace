// lib/kpiPeriod.js — Kỳ KPI theo tháng (v33.09), Nhân Sự tạo riêng cho Khối HO và Khối Siêu Thị. Hàm thuần, danh sách lưu ở AppData[CONFIG_KEY].
// DRAFT (đang chuẩn bị) → OPEN (nhân viên và quản lý làm việc được) → LOCKED (chỉ xem). Nhân Sự mở lại được.
// Mỗi kỳ giữ bản riêng: flow (ai đánh giá ai) từ lúc tạo; forms, grades, codes, eligibility (mẫu tiêu chuẩn, mốc xếp loại, bảng mã nhật ký, điều kiện vào KPI) từ lúc xác nhận mở. Sửa cấu hình chung hay kỳ khác không ảnh hưởng.
const { HttpError } = require('./httpErrors');
const flow = require('./attendanceFlow');
const { isDay } = require('./kpiReview');

const CONFIG_KEY = 'kpiPeriods', LIVE = 'LIVE', MAX = 600;
const BLOCKS = { HO: 'Khối HO', STORE: 'Khối Siêu Thị' };
const vnMonth = (m) => `${m.slice(5)}/${m.slice(0, 4)}`;
const blockOf = (user) => (flow.isStore(user) ? 'STORE' : 'HO');
const listOf = (saved) => (Array.isArray(saved) ? saved : []);
const keyOf = (p) => `${p.month}:${p.block}`;
const find = (saved, month, block) => listOf(saved).find(p => p.month === month && p.block === block) || null;
const nameOf = (p) => `kỳ KPI tháng ${vnMonth(p.month)} của ${BLOCKS[p.block]}`;
const must = (saved, month, block) => { const p = find(saved, month, block); if (!p) throw new HttpError(404, 'Không tìm thấy kỳ KPI này, vui lòng tải lại trang'); return p; };

// Phạm vi (v33.30): không có depts là toàn bộ khối, có thì chỉ những phòng, siêu thị đó. dept undefined: hỏi chung cả khối.
const covers = (p, dept) => !Array.isArray(p?.depts) || dept === undefined || p.depts.includes(dept || '');
const scopeText = (p) => (Array.isArray(p.depts) ? `${p.depts.length} ${p.block === 'HO' ? 'phòng' : 'siêu thị'}: ${p.depts.join(', ')}` : `toàn bộ ${BLOCKS[p.block]}`);
// input: 'ALL' hoặc danh sách tên. known: tên được chọn (đơn vị đang có người, hoặc đang nằm trong kỳ). → { depts } ; depts undefined là toàn bộ.
function cleanScope(input, block, known) {
  if (input === undefined || input === null || input === 'ALL') return { depts: undefined };
  const unit = block === 'HO' ? 'phòng' : 'siêu thị', list = [...new Set((Array.isArray(input) ? input : []).map(x => String(x || '')).filter(x => x.trim()))];
  if (!list.length) throw new HttpError(400, `Vui lòng chọn ít nhất một ${unit} cho ${BLOCKS[block]}, hoặc chọn toàn bộ`);
  const odd = list.filter(d => !known.has(d)); if (odd.length) throw new HttpError(400, `Không tìm thấy ${unit}: ${odd.slice(0, 5).join(', ')}`);
  return { depts: list };
}

// Không cho làm gì trên phiếu khi kỳ chưa mở, đã khoá hoặc không áp dụng cho đơn vị này.
function assertOpen(month, block, period, dept) {
  if (period && !covers(period, dept)) throw new HttpError(409, `Kỳ KPI tháng ${vnMonth(month)} chưa áp dụng cho ${dept || 'đơn vị của nhân viên này'}`);
  if (period?.status === 'OPEN') return;
  if (period?.status === 'LOCKED') throw new HttpError(409, `Kỳ KPI tháng ${vnMonth(month)} của ${BLOCKS[block]} đã khoá, chỉ xem được. Cần sửa thì nhờ Nhân Sự mở lại kỳ`);
  throw new HttpError(409, `Kỳ KPI tháng ${vnMonth(month)} của ${BLOCKS[block]} chưa mở, vui lòng chờ Nhân Sự mở kỳ`);
}
function cleanDates(input) {
  const planDue = String(input?.planDue || ''), reviewDue = String(input?.reviewDue || '');
  if (!isDay(planDue)) throw new HttpError(400, 'Vui lòng chọn hạn lập kế hoạch'); if (!isDay(reviewDue)) throw new HttpError(400, 'Vui lòng chọn hạn đánh giá'); if (reviewDue < planDue) throw new HttpError(400, 'Hạn đánh giá phải sau hạn lập kế hoạch');
  return { planDue, reviewDue };
}
// Chép người phê duyệt từ cấu hình chung (LIVE) hoặc từ kỳ khác cùng khối. id của từng cấp giữ nguyên để phiếu đang làm dở nhận ra cấp đã qua.
function copyFlow(saved, block, from, liveFlow) {
  if (from === LIVE) return { from: LIVE, flow: flow.resolveConfig(liveFlow) };
  const src = listOf(saved).find(p => p.block === block && p.month === from); if (!src) throw new HttpError(400, 'Kỳ dùng để chép người phê duyệt không còn, vui lòng chọn lại');
  return { from, flow: src.flow };
}
const mark = (p, user, action, at) => ({ ...p, updatedAt: at, log: [...(p.log || []), { action, by: user.username, name: user.name || user.username, at }].slice(-100) });
// known: xem cleanScope.
function create(saved, { month, block, from, depts, ...dates }, liveFlow, user, at, known = new Set()) {
  if (!BLOCKS[block]) throw new HttpError(400, 'Vui lòng chọn kỳ áp dụng cho Khối HO hay Khối Siêu Thị');
  if (find(saved, month, block)) throw new HttpError(409, `Đã có ${nameOf({ month, block })}`); if (listOf(saved).length >= MAX) throw new HttpError(400, `Tối đa ${MAX} kỳ`);
  return [...listOf(saved), mark({ month, block, status: 'DRAFT', ...cleanScope(depts, block, known), ...cleanDates(dates), ...copyFlow(saved, block, String(from || LIVE), liveFlow) }, user, 'CREATE', at)];
}
const change = (saved, month, block, fn) => { const old = must(saved, month, block), next = fn(old); return listOf(saved).map(p => (p === old ? next : p)); };
// from chỉ gửi khi muốn chép lại người phê duyệt, chỉ với kỳ chưa mở. depts không gửi thì giữ nguyên phạm vi. was: phạm vi người sửa đang nhìn thấy, khác hiện tại là có người vừa đổi.
const sameScope = (a, b) => { const k = (x) => (Array.isArray(x) ? JSON.stringify([...x].sort()) : 'ALL'); return k(a) === k(b); };
const update = (saved, month, block, input, liveFlow, user, at, known = new Set()) => change(saved, month, block, (p) => {
  if (p.status === 'LOCKED') throw new HttpError(409, 'Kỳ này đã khoá, muốn sửa thì mở lại trước'); if (input?.from && p.status !== 'DRAFT') throw new HttpError(409, 'Kỳ đã mở, chỉ sửa từng dòng người phê duyệt, không chép lại toàn bộ');
  if (input?.depts !== undefined && input.was !== undefined && !sameScope(input.was, p.depts)) throw new HttpError(409, 'Người khác vừa đổi phạm vi của kỳ này, vui lòng tải lại trang rồi sửa');
  if (input?.from === month) throw new HttpError(400, 'Kỳ dùng để chép người phê duyệt không hợp lệ');
  return mark({ ...p, ...cleanDates(input), ...(input?.depts === undefined ? {} : cleanScope(input.depts, block, new Set([...known, ...(p.depts || [])]))), ...(input?.from ? copyFlow(saved, block, String(input.from), liveFlow) : {}) }, user, 'UPDATE', at);
});
// config: cấu hình chung lúc này (lib/kpiReview.js resolveConfig).
const open = (saved, month, block, config, user, at) => change(saved, month, block, (p) => { if (p.status !== 'DRAFT') throw new HttpError(409, 'Kỳ này đã mở rồi'); return mark({ ...p, status: 'OPEN', forms: config.forms, grades: config.grades, codes: config.codes, eligibility: config.eligibility }, user, 'OPEN', at); });
// Kỳ đã mở vẫn đổi được điều kiện vào KPI theo cấu hình hiện tại; người đã gửi kế hoạch hay phiếu không bị ảnh hưởng.
const setRule = (saved, month, block, rule, user, at) => change(saved, month, block, (p) => { if (p.status !== 'OPEN') throw new HttpError(409, p.status === 'LOCKED' ? 'Kỳ này đã khoá, muốn sửa thì mở lại trước' : 'Kỳ chưa mở luôn theo điều kiện đang cấu hình'); return mark({ ...p, eligibility: rule }, user, 'RULE', at); });
const lock = (saved, month, block, user, at) => change(saved, month, block, (p) => { if (p.status !== 'OPEN') throw new HttpError(409, 'Kỳ này không ở trạng thái đang mở'); return mark({ ...p, status: 'LOCKED' }, user, 'LOCK', at); });
const reopen = (saved, month, block, user, at) => change(saved, month, block, (p) => { if (p.status !== 'LOCKED') throw new HttpError(409, 'Kỳ này không ở trạng thái đã khoá'); return mark({ ...p, status: 'OPEN' }, user, 'REOPEN', at); });
function remove(saved, month, block) { const p = must(saved, month, block); if (p.status !== 'DRAFT') throw new HttpError(409, 'Kỳ đã mở thì không xoá được'); return listOf(saved).filter(x => x !== p); }
const setFlow = (saved, month, block, fn, user, at) => change(saved, month, block, (p) => { if (p.status === 'LOCKED') throw new HttpError(409, 'Kỳ này đã khoá, không sửa được người phê duyệt'); return mark({ ...p, flow: fn(flow.resolveConfig(p.flow)) }, user, 'FLOW', at); });

// Dòng nào khác với cấu hình gốc (base). → { deptRules: [id], titleRules: [id], personRules: [id] }
function changedRules(config, base) {
  const pick = (l) => [[...l.titles].sort(), [...l.usernames].sort()], chain = (r) => JSON.stringify([r.levels.map(l => [...pick(l), l.dept || '']), r.hr ? [r.hr.dept, ...pick(r.hr)] : null]), out = {};
  for (const [key, field] of [['deptRules', 'depts'], ['personRules', 'people']]) { const old = new Map(base[key].flatMap(r => r[field].map(x => [x, chain(r)]))); out[key] = config[key].filter(r => r[field].some(x => old.get(x) !== chain(r))).map(r => r.id); }
  const cells = (r) => r.jobTitles.flatMap(t => (r.depts.length ? r.depts : ['*']).map(d => `${r.side}|${flow.norm(t)}|${d}`)), oldT = new Map(base.titleRules.flatMap(r => cells(r).map(x => [x, chain(r)])));
  out.titleRules = config.titleRules.filter(r => cells(r).some(x => oldT.get(x) !== chain(r))).map(r => r.id);
  return out;
}
// Đổi tên phòng, chức danh, tài khoản (lib/catalogRename.js) áp dụng cho mọi kỳ.
const renameIn = (saved, field, from, to, side) => listOf(saved).map(p => ({ ...p, flow: flow.renameInConfig(p.flow, field, from, to, side), ...(field === 'dept' && p.depts ? { depts: [...new Set(p.depts.flatMap(d => (d === from ? (to ? [to] : []) : [d])))] } : {}), ...(field === 'jobTitle' && p.forms ? { forms: p.forms.map(f => ({ ...f, titles: [...new Set((f.titles || []).map(t => (flow.norm(t) === flow.norm(from) ? to : t)))] })) } : {}) }));
const view = ({ flow: _f, forms: _m, grades: _g, codes: _c, log, ...p }) => ({ ...p, name: BLOCKS[p.block], openedBy: (log || []).filter(l => l.action === 'OPEN').at(-1)?.name || '' });

module.exports = { CONFIG_KEY, LIVE, BLOCKS, blockOf, listOf, keyOf, find, must, nameOf, covers, sameScope, scopeText, assertOpen, cleanDates, create, update, open, lock, reopen, remove, setFlow, setRule, changedRules, renameIn, view, vnMonth };
