// lib/kpiStoreCare.js — Siêu Thị Phụ Trách (v33.96): kỹ thuật, IT nào phụ trách những siêu thị nào, để KPI của họ do chính các siêu thị đó đánh giá. Hàm thuần.
// Lưu ở AppData[CONFIG_KEY]: { people: [{ username, stores: [{ store, from, to }] }], evaluators: { [siêu thị]: { usernames: [], keep } } }.
//   from, to: ngày bắt đầu, kết thúc phụ trách (trống là không giới hạn). Kỳ KPI lấy siêu thị đang phụ trách vào NGÀY CUỐI KỲ: đổi giữa tháng thì chỉ siêu thị mới đánh giá.
//   evaluators: người đánh giá thay khi siêu thị chưa có Giám đốc siêu thị hay Cửa hàng trưởng. keep: có giám đốc rồi vẫn để người này đánh giá.
// Cấp đánh giá dùng danh sách này là cấp có care: true trong cấu hình người đánh giá (lib/attendanceFlow.js planOf). Mỗi siêu thị là một phần, phải đủ mọi siêu thị mới qua cấp sau.
const { HttpError } = require('./httpErrors');
const flow = require('./attendanceFlow');
const { isDay } = require('./kpiReview');

const CONFIG_KEY = 'kpiStoreCare', MAX_STORES = 100, MAX_PEOPLE = 5000, MAX_EVALUATORS = 20;
const TITLES = flow.DEFAULT_CONFIG.storeLevels[0].titles;
const list = (v) => (Array.isArray(v) ? v : []), day = (v) => (isDay(String(v || '')) ? String(v) : ''), names = (v) => [...new Set(list(v).map(String).filter(Boolean))];
function resolve(saved) {
  const people = list(saved?.people).map(p => ({ username: String(p?.username || ''), stores: list(p?.stores).map(s => ({ store: String(s?.store || ''), from: day(s?.from), to: day(s?.to) })).filter(s => s.store) })).filter(p => p.username && p.stores.length);
  const evaluators = Object.fromEntries(Object.entries(saved?.evaluators || {}).map(([k, v]) => [k, { usernames: names(v?.usernames), keep: v?.keep === true }]).filter(([, v]) => v.usernames.length));
  return { people, evaluators };
}
const inForce = (s, at) => (!s.from || s.from <= at) && (!s.to || s.to >= at);
// Các siêu thị một người phụ trách vào ngày at. Người thuộc siêu thị mà chưa khai gì thì tính siêu thị của chính họ.
function storesOf(config, person, at) {
  const own = config.people.find(p => p.username === person?.username);
  if (!own) return flow.isStore(person) && person.dept ? [person.dept] : [];
  return [...new Set(own.stores.filter(s => inForce(s, at)).map(s => s.store))];
}
// Ai đánh giá thay mặt một siêu thị → { users, picked: đang là người chọn đích danh, holders: người giữ chức danh }.
function evaluatorsOf(config, store, titles, ctx) {
  const holders = flow.levelHolders({ titles: titles?.length ? titles : TITLES }, store, ctx).filter(ctx.can), e = config.evaluators[store];
  const { hasModuleAccessServer } = require('./recordViewScope'), picked = (e?.usernames || []).map(n => ctx.ix.byName.get(n)).filter(u => u && ctx.can(u) && hasModuleAccessServer(u, 'kpiReview')); // bị khoá module thì không bấm đánh giá được
  return picked.length && (e.keep || !holders.length) ? { users: picked, picked: true, holders } : { users: holders, picked: false, holders };
}
// Hàm đưa vào context của quy trình KPI: (người, cấp) → [{ store, users }]. Không ai tự đánh giá mình.
function careFor(saved, at, ctxOf) {
  const config = resolve(saved), memo = new Map();
  return (person, level) => storesOf(config, person, at).map(store => {
    const k = `${store}|${level.titles.join('|')}`; if (!memo.has(k)) memo.set(k, evaluatorsOf(config, store, level.titles, ctxOf()).users);
    return { store, users: memo.get(k).filter(u => u.username !== person.username) };
  });
}

// ----- Sửa danh sách -----
// known: { usernames: Set, stores: Set } ; nameOf(username). → các dòng đã kiểm.
function cleanStores(input, known, had = []) {
  const rows = list(input), seen = new Set(), kept = new Set(had.map(s => s.store)); if (rows.length > MAX_STORES) throw new HttpError(400, `Mỗi người phụ trách tối đa ${MAX_STORES} siêu thị`);
  return rows.map(s => {
    const store = String(s?.store || ''), from = String(s?.from || ''), to = String(s?.to || ''); if (!known.stores.has(store) && !kept.has(store)) throw new HttpError(400, `Không có siêu thị "${store.slice(0, 80)}" trong danh mục, vui lòng tải lại trang`);
    if (seen.has(store)) throw new HttpError(400, `${store} đang có hai dòng`); seen.add(store);
    if ((from && !isDay(from)) || (to && !isDay(to))) throw new HttpError(400, `${store}: ngày không hợp lệ`); if (from && to && to < from) throw new HttpError(400, `${store}: ngày kết thúc phải sau ngày bắt đầu`);
    return { store, from, to };
  });
}
function setPerson(saved, username, stores, known) {
  const c = resolve(saved), old = c.people.find(p => p.username === username); if (!old && !known.usernames.has(username)) throw new HttpError(400, 'Không tìm thấy nhân viên, vui lòng tải lại trang');
  const rows = cleanStores(stores, known, old?.stores), people = c.people.filter(p => p !== old); if (rows.length) people.push({ username, stores: rows }); if (people.length > MAX_PEOPLE) throw new HttpError(400, `Tối đa ${MAX_PEOPLE} người`);
  return { ...c, people };
}
function setEvaluator(saved, store, input, known) {
  const c = resolve(saved), usernames = names(input?.usernames), evaluators = { ...c.evaluators }; if (!known.stores.has(store) && !evaluators[store]) throw new HttpError(400, 'Không có siêu thị này trong danh mục, vui lòng tải lại trang');
  if (usernames.length > MAX_EVALUATORS) throw new HttpError(400, `Chọn tối đa ${MAX_EVALUATORS} người đánh giá thay`); if (usernames.some(n => !known.usernames.has(n))) throw new HttpError(400, 'Có người không còn tài khoản hoặc đã khoá, vui lòng tải lại trang');
  if (usernames.length) evaluators[store] = { usernames, keep: input?.keep === true }; else delete evaluators[store]; return { ...c, evaluators };
}
// Đổi tên siêu thị, đổi hoặc xoá tài khoản (lib/catalogRename.js). to rỗng là đã xoá.
function rename(saved, field, from, to) {
  if (!saved) return saved; const c = resolve(saved), swap = (l) => [...new Set(l.flatMap(x => (x === from ? (to ? [to] : []) : [x])))];
  if (field === 'username') return { ...c, people: c.people.flatMap(p => (p.username !== from ? [p] : to ? [{ ...p, username: to }] : [])), evaluators: Object.fromEntries(Object.entries(c.evaluators).map(([k, v]) => [k, { ...v, usernames: swap(v.usernames) }]).filter(([, v]) => v.usernames.length)) };
  if (field !== 'dept' || !to) return c; // siêu thị bị xoá khỏi danh mục: giữ nguyên để hiện là thiếu người, không âm thầm bỏ
  return { people: c.people.map(p => ({ ...p, stores: p.stores.map(s => (s.store === from ? { ...s, store: to } : s)) })), evaluators: Object.fromEntries(Object.entries(c.evaluators).map(([k, v]) => [k === from ? to : k, v])) };
}

module.exports = { CONFIG_KEY, TITLES, resolve, inForce, storesOf, evaluatorsOf, careFor, setPerson, setEvaluator, rename };
