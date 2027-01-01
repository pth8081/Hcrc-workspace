// lib/catalogSpelling.js — Tên phòng ban, siêu thị, chức danh không phân biệt chữ hoa, chữ thường, dấu cách thừa (v33.98).
// Nhập "nhân viên Bán hàng" mà danh mục đã có "Nhân viên bán hàng" thì lưu theo đúng chữ trong danh mục, không sinh thêm vị trí mới.
// Dữ liệu cũ đã lệch: scripts/fix-duplicate-names.js. Bản chạy ở trình duyệt: spellName() trong public/js/core.js, hai bên phải giống nhau.
const { HttpError } = require('./httpErrors');

const clean = (v) => String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const keyOf = (v) => clean(v).toLowerCase();
const labelOf = (x) => (typeof x === 'string' ? x : x?.label || x?.name || '');
const names = (l) => (Array.isArray(l) ? l : []).map(labelOf).filter(Boolean);
const CATALOGS = ['depts', 'stores', 'jobTitles', 'storeJobTitles', 'positionTypes'];

// Chữ đúng của một tên theo các danh sách, xét lần lượt. Trùng y nguyên một tên đang có thì giữ; không có trong danh mục nào thì chỉ bỏ dấu cách thừa.
function pick(value, ...lists) {
  if (typeof value !== 'string') return value; const all = lists.flatMap(names); if (all.includes(value)) return value;
  const key = keyOf(value), hit = key && all.find(x => keyOf(x) === key); return hit || clean(value);
}
// → { dept(tên), title(tên, khối) } ; khối STORE ưu tiên danh mục chức danh siêu thị, khối khác ưu tiên văn phòng.
function spelling(appData) {
  const types = (Array.isArray(appData?.positionTypes) ? appData.positionTypes : []).filter(t => t && !t.builtin);
  return {
    dept: (v) => pick(v, appData?.depts, appData?.stores, ...types.map(t => t.locations)),
    title: (v, side) => { const own = types.find(t => t.key === side)?.jobTitles, order = side === 'STORE' ? [appData?.storeJobTitles, appData?.jobTitles] : [own, appData?.jobTitles, appData?.storeJobTitles]; return pick(v, ...order, ...types.map(t => t.jobTitles)); }
  };
}
async function loadSpelling() { const { getAppDataValue } = require('./appData'), values = await Promise.all(CATALOGS.map(k => getAppDataValue(k))); return spelling(Object.fromEntries(CATALOGS.map((k, i) => [k, values[i]]))); }

// Tài khoản đang lưu: chỉ chỉnh chỗ vừa đổi, tên cũ giữ nguyên để không lệch với các phiếu đã tạo.
function fixUser(u, prior, sp) {
  const next = { ...u }; if (u.dept && u.dept !== prior?.dept) next.dept = sp.dept(u.dept); if (u.jobTitle && u.jobTitle !== prior?.jobTitle) next.jobTitle = sp.title(u.jobTitle, u.posType);
  if (Array.isArray(u.secondaryPositions)) { const had = new Set((prior?.secondaryPositions || []).map(p => JSON.stringify([p?.jobTitle, p?.dept]))); next.secondaryPositions = u.secondaryPositions.map(p => (!p || typeof p !== 'object' || had.has(JSON.stringify([p.jobTitle, p.dept])) ? p : { ...p, ...(p.jobTitle ? { jobTitle: sp.title(p.jobTitle) } : {}), ...(p.dept ? { dept: sp.dept(p.dept) } : {}) })); }
  return next;
}
const WHAT = { depts: 'Phòng ban', stores: 'Siêu thị', jobTitles: 'Chức danh', storeJobTitles: 'Chức danh siêu thị' };
// Lưu cả danh mục: dòng mới được viết theo chữ của danh mục bên cạnh (chức danh văn phòng và siêu thị cùng một cách viết); dòng mới trùng với dòng đã có thì báo lỗi. Hai dòng trùng có từ trước thì để yên cho script gộp.
function cleanCatalog(key, value, old, sibling) {
  if (!WHAT[key] || !Array.isArray(value)) return value; const had = new Set(names(old)), seen = new Map(names(value).filter(n => had.has(n)).map(n => [keyOf(n), n]));
  return value.map(x => {
    const label = labelOf(x); if (!label || had.has(label)) return x; const key2 = keyOf(label), dup = seen.get(key2);
    if (dup) throw new HttpError(400, `${WHAT[key]} "${clean(label)}" đã có trong danh mục, đang viết là "${dup}". Chữ hoa, chữ thường và dấu cách không tính là khác nhau`);
    const right = pick(label, sibling); seen.set(key2, right); return typeof x === 'string' ? right : { ...x, ...(x.label !== undefined ? { label: right } : { name: right }) };
  });
}
// Đổi tên thành một tên khác đã có (chỉ khác chữ hoa, chữ thường) thì không cho; chỉ sửa chữ của chính nó thì được.
function assertRenameFree(list, oldValue, newValue) { const dup = names(list).find(n => n !== oldValue && keyOf(n) === keyOf(newValue)); if (dup) throw new HttpError(400, `"${newValue}" đã có trong danh mục, đang viết là "${dup}"`); }

module.exports = { clean, keyOf, labelOf, names, pick, spelling, loadSpelling, fixUser, cleanCatalog, assertRenameFree };
