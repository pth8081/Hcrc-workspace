// lib/docPublish.js — Phát hành tài liệu có giới hạn người xem (v33.25) và báo cáo tài liệu. Dùng ở lib/recordViewScope.js (ai xem, ai tải), lib/recordActions.js (phát hành), routes/docReport.js.
// doc.publishScope: không có = toàn công ty, ai có quyền "Xem tài liệu đã phát hành" thì xem được, như trước v33.25.
// Có = chỉ những người thuộc MỘT trong các mục: { ho, allStores, stores: [], depts: [], titles: [], usernames: [] }. Người trong danh sách chỉ cần vào được module Tài Liệu; người ngoài không xem được dù có quyền trên.
// Xét theo phòng, siêu thị, chức danh chính thức hiện tại, nên người chuyển nơi làm việc thì quyền xem tự đổi theo. Kiêm nhiệm không tính.
const { HttpError } = require('./httpErrors');
const norm = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const list = (v) => (Array.isArray(v) ? [...new Set(v.map(x => String(x ?? '').trim()).filter(Boolean))] : []);
const isStore = (u) => u?.posType === 'STORE';
const MAX_PICK = 1000;

function reasonsOf(user, scope) {
  if (!user || !scope) return [];
  const out = [], store = isStore(user), has = (arr, v) => !!v && (arr || []).some(x => norm(x) === norm(v));
  if ((scope.usernames || []).includes(user.username)) out.push('Chọn đích danh');
  if (scope.ho && !store) out.push('Khối Văn Phòng');
  if (store && (scope.allStores || has(scope.stores, user.dept))) out.push('Siêu thị');
  if (!store && has(scope.depts, user.dept)) out.push('Phòng');
  if (has(scope.titles, user.jobTitle)) out.push('Chức danh');
  return out;
}
// Người này xem được bản đã phát hành vì đâu. [] là không. Bản giới hạn đòi phải vào được module Tài Liệu; bản toàn công ty giữ như trước v33.25.
const inModule = (user) => require('./recordViewScope').hasModuleAccessServer(user, 'doc'); // nạp lúc chạy vì hai tệp gọi nhau
function whyVisible(user, doc) {
  if (!doc?.published || !user) return [];
  return doc.publishScope ? (inModule(user) ? reasonsOf(user, doc.publishScope) : []) : user.perms?.admin || user.perms?.docViewPublished ? ['Toàn công ty'] : [];
}
const canSeePublished = (user, doc) => whyVisible(user, doc).length > 0;
// Quyền "Tải tài liệu đã phát hành" chỉ dùng được với bản mà người đó xem được.
const publishedFor = (user, doc) => !!doc?.published && (!doc.publishScope || canSeePublished(user, doc));
const canPublish = (user) => !!(user?.perms?.admin || user?.perms?.docPublish);
const TO_ALL = 'Phát hành cho: 🌐 Toàn công ty', hidesWho = (h) => h?.action === 'PUBLISHED' && !!h.comment && h.comment !== TO_ALL;
// Bản gửi về trình duyệt: người thường không thấy danh sách người được xem, kể cả trong lịch sử và sau khi đã huỷ phát hành.
function forClient(user, doc) {
  if (!doc) return doc;
  const boss = canPublish(user), { publishScope, lastPublishScope, ...rest } = doc, limited = !!(doc.published && publishScope);
  if (!boss && (rest.history || []).some(hidesWho)) rest.history = rest.history.map(h => (hidesWho(h) ? { ...h, comment: 'Phát hành có giới hạn' } : h));
  return { ...rest, ...(limited ? { publishLimited: true, publishMine: canSeePublished(user, doc) } : {}), ...(boss && publishScope ? { publishScope } : {}), ...(boss && lastPublishScope ? { lastPublishScope } : {}) };
}
// Phạm vi của lần phát hành gần nhất trước bản này: chính bản này nếu từng phát hành rồi huỷ, không thì phiên bản liền trước từng phát hành. null: chưa phát hành lần nào, hoặc lần đó là toàn công ty.
function previousScope(doc, docs) {
  const root = (d) => d.rootDocId ?? d.id, was = (d) => d.published || (d.history || []).some(h => h?.action === 'PUBLISHED'), no = (d) => Number(d.versionNumber) || 1;
  const from = !doc.published && was(doc) ? doc : docs.filter(d => d.id !== doc.id && root(d) === root(doc) && no(d) < no(doc) && was(d)).sort((a, b) => no(b) - no(a))[0];
  const scope = from && (from.published ? from.publishScope : from.lastPublishScope); return scope ? { scope, ver: from.ver || '', same: from === doc } : null;
}

// Danh sách để chọn: danh mục cộng với tên đang dùng thật trên tài khoản.
function directory(appData) {
  const users = (appData.users || []).filter(u => u.active !== false), label = (x) => (typeof x === 'string' ? x : x?.label || '');
  const uniq = (l) => { const seen = new Set(); return l.map(x => String(x || '').trim()).filter(x => x && !seen.has(norm(x)) && seen.add(norm(x))).sort((a, b) => a.localeCompare(b, 'vi')); };
  const stores = uniq([...(appData.stores || []).map(label), ...users.filter(isStore).map(u => u.dept)]), storeSet = new Set(stores.map(norm)), codeOf = new Map((appData.employeeProfiles || []).filter(p => p?.username).map(p => [p.username, p.employeeCode]));
  return {
    stores, depts: uniq([...(appData.depts || []).map(label), ...users.filter(u => !isStore(u)).map(u => u.dept)]).filter(d => !storeSet.has(norm(d))), titles: uniq([...(appData.jobTitles || []).map(label), ...(appData.storeJobTitles || []).map(label), ...users.map(u => u.jobTitle)]),
    people: users.map(u => ({ username: u.username, code: codeOf.get(u.username) || '', name: u.name || u.username, dept: u.dept || '', jobTitle: u.jobTitle || '', store: isStore(u) })).sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  };
}
// input: null hoặc { all: true } là toàn công ty. Trả null hoặc phạm vi đã kiểm.
function cleanScope(input, dir) {
  if (input == null || input.all === true) return null;
  const pick = (v, known, what) => {
    const out = list(v), ok = new Map(known.map(x => [norm(x), x])); if (out.length > MAX_PICK) throw new HttpError(400, `Chọn tối đa ${MAX_PICK} ${what}`);
    const bad = out.find(x => !ok.has(norm(x))); if (bad) throw new HttpError(400, `"${bad.slice(0, 60)}" không còn trong danh sách ${what}, vui lòng mở lại hộp thoại`); return out.map(x => ok.get(norm(x)));
  };
  const usernames = list(input.usernames), names = new Set(dir.people.map(p => p.username)); if (usernames.length > MAX_PICK) throw new HttpError(400, `Chọn tối đa ${MAX_PICK} người`);
  if (usernames.some(n => !names.has(n))) throw new HttpError(400, 'Có người không còn tài khoản đang dùng, vui lòng mở lại hộp thoại');
  const allStores = input.allStores === true, scope = { ho: input.ho === true, allStores, stores: allStores ? [] : pick(input.stores, dir.stores, 'siêu thị'), depts: pick(input.depts, dir.depts, 'phòng'), titles: pick(input.titles, dir.titles, 'chức danh'), usernames };
  if (!scope.ho && !allStores && !scope.stores.length && !scope.depts.length && !scope.titles.length && !usernames.length) throw new HttpError(400, 'Vui lòng chọn ít nhất một nơi hoặc một người được xem');
  return scope;
}
function describe(scope, nameOf = (n) => n) {
  if (!scope) return ['🌐 Toàn công ty'];
  const some = (icon, arr, unit) => (arr.length > 3 ? [`${icon} ${arr.length} ${unit}`] : arr.map(x => `${icon} ${x}`));
  return [...(scope.ho ? ['🏢 Khối Văn Phòng'] : []), ...(scope.allStores ? ['🏪 Mọi siêu thị'] : some('🏪', scope.stores || [], 'siêu thị')), ...some('🗂️', scope.depts || [], 'phòng'), ...some('🏷️', scope.titles || [], 'chức danh'), ...some('👤', (scope.usernames || []).map(nameOf), 'người')];
}
// Đổi tên phòng/siêu thị, chức danh, tài khoản. to rỗng = đã xoá: bỏ khỏi danh sách, phạm vi trống thì không ai xem thêm chứ không thành toàn công ty.
function renameInScope(doc, field, from, to) {
  const same = field === 'username' ? (x) => x === from : (x) => norm(x) === norm(from), keys = { dept: ['stores', 'depts'], jobTitle: ['titles'], username: ['usernames'] }[field] || [];
  const swap = (s) => (s && keys.some(k => (s[k] || []).some(same)) ? { ...s, ...Object.fromEntries(keys.map(k => [k, [...new Set((s[k] || []).flatMap(x => (same(x) ? (to ? [to] : []) : [x])))]])) } : s);
  const out = { ...doc }; for (const f of ['publishScope', 'lastPublishScope']) if (doc[f]) out[f] = swap(doc[f]);
  return out.publishScope === doc.publishScope && out.lastPublishScope === doc.lastPublishScope ? doc : out;
}

// ----- Báo cáo -----
const isoOf = (s) => { const v = String(s || ''), m = v.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (v.match(/^\d{4}-\d{2}-\d{2}/) || [''])[0]; };
const within = (day, from, to) => (!from && !to) || (!!day && (!from || day >= from) && (!to || day <= to));
const readers = (appData, canOpen) => (appData.users || []).filter(u => u.active !== false && canOpen(u));
const whoSees = (doc, users) => users.map(u => ({ user: u, why: whyVisible(u, doc) })).filter(x => x.why.length);
// Mỗi phiên bản là một dòng tài liệu. Đã tải lên lọc theo ngày tải; đã phát hành là tình trạng hiện nay của các bản đó.
function summary(docs, { from, to, dept } = {}) {
  const rows = new Map(), blank = () => ({ uploaded: 0, pending: 0, approved: 0, rejected: 0, publicAll: 0, publicLimited: 0, notPublished: 0 }), total = blank();
  for (const d of docs) {
    if (d.status === 'DRAFT' || (dept && d.dept !== dept) || !within(isoOf(d.createdAt), from, to)) continue;
    const key = d.dept || '(chưa có phòng)'; if (!rows.has(key)) rows.set(key, blank());
    for (const r of [rows.get(key), total]) { r.uploaded++; if (d.status === 'APPROVED') r.approved++; else if (d.status === 'REJECTED') r.rejected++; else r.pending++; if (d.published) r[d.publishScope ? 'publicLimited' : 'publicAll']++; else if (d.status === 'APPROVED') r.notPublished++; }
  }
  return { rows: [...rows].map(([name, r]) => ({ dept: name, ...r })).sort((a, b) => a.dept.localeCompare(b.dept, 'vi')), total };
}
const publishedDay = (d) => isoOf(d.publishedAt || d.createdAt);
function published(docs, users, { from, to, dept } = {}, nameOf) {
  return docs.filter(d => d.published && (!dept || d.dept === dept) && within(publishedDay(d), from, to)).sort((a, b) => publishedDay(b).localeCompare(publishedDay(a)) || b.id - a.id)
    .map(d => ({ id: d.id, code: d.displayCode || d.code, ver: d.ver || '', title: d.title || '', dept: d.dept || '', publishedAt: d.publishedAt || '', publishedBy: d.publishedBy ? nameOf(d.publishedBy) : '', limited: !!d.publishScope, scope: describe(d.publishScope, nameOf), people: whoSees(d, users).length }));
}

module.exports = { reasonsOf, whyVisible, canSeePublished, publishedFor, canPublish, forClient, previousScope, directory, cleanScope, describe, renameInScope, summary, published, whoSees, readers, isoOf, publishedDay, norm };
