// module-tailieu-phathanh.js — Phát hành tài liệu cho toàn công ty hoặc có giới hạn người xem, và tab 📊 Báo Cáo của Tài Liệu (v33.25).
// Máy chủ: routes/docReport.js (/api/doc-report), /api/records/docs/:id/publish và /publish-scope. Quy tắc ai xem được: lib/docPublish.js.
const DPUB_KINDS = [['stores', '🏪 Siêu Thị', 'siêu thị'], ['depts', '🗂️ Phòng', 'phòng'], ['titles', '🏷️ Chức Danh', 'chức danh'], ['usernames', '👤 Người', 'người']];
const DPUB_MAX = 150;
let dpub = null; // hộp thoại đang mở: { doc, edit, options, all, ho, allStores, stores, depts, titles, usernames, q, people }
const dpubEl = (id) => document.getElementById(id), dpubH = escapeHtml, dpubNorm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
async function dpubApi(url, body) {
  const res = await fetch(`/api/doc-report${url}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({})); if (!res.ok) throw new Error(json.error || 'Không kết nối được máy chủ'); return json;
}
// Client chỉ để hiện nút; máy chủ kiểm lại. Bản giới hạn: máy chủ ghi sẵn publishMine cho người đang xem.
const docPublishedForMe = (doc) => !!doc?.published && (!doc.publishLimited || !!doc.publishMine || !!currentUser?.perms?.admin);

// ----- Hộp thoại phát hành -----
async function publishDocAction(id) { return openDocPublish(id, false); }
async function editDocAudience(id) { return openDocPublish(id, true); }
async function openDocPublish(id, edit) {
  // Lấy từ máy chủ, không từ DB.docs: người có quyền Phát Hành có thể nằm ngoài phạm vi của bản này hoặc bản trước.
  let options, doc; try { [options, doc] = await Promise.all([dpubApi('/options'), dpubApi(`/${Number(id)}/scope`)]); } catch (err) { return alert(`⛔ ${err.message}`); }
  if (doc.published !== edit) return alert(edit ? '⛔ Tài liệu này không còn phát hành, vui lòng tải lại trang.' : '⛔ Tài liệu này đã được phát hành rồi, vui lòng tải lại trang.');
  const base = edit ? doc.scope : doc.previous?.scope, s = base || {}, ok = { stores: new Set(options.stores), depts: new Set(options.depts), titles: new Set(options.titles), usernames: new Set(options.people.map(p => p.username)) }, gone = [];
  const keep = (k) => new Set((s[k] || []).filter(x => ok[k].has(x) || (gone.push(x), false)));
  dpub = { doc, edit, options, all: !base, wasLimited: !!base, ho: !!s.ho, allStores: !!s.allStores, q: {}, seq: 0 }; for (const [k] of DPUB_KINDS) dpub[k] = keep(k);
  dpubEl('docPublishTitle').textContent = edit ? '✏️ Đổi Người Được Xem' : '🚀 Phát Hành Tài Liệu'; dpubEl('docPublishMsg').textContent = gone.length ? `Đã bỏ khỏi lựa chọn vì không còn dùng: ${gone.join(', ')}.${edit ? ' Bấm Lưu để cập nhật.' : ''}` : '';
  if (!edit && base) dpub.note = `Đã chọn sẵn người xem của ${doc.previous.same ? 'lần phát hành trước' : `phiên bản ${doc.previous.ver}`}. Kiểm tra lại rồi bấm Phát Hành.`;
  dpubEl('docPublishSave').textContent = edit ? '💾 Lưu' : '🚀 Phát Hành'; dpubEl('docPublishModal').classList.remove('hidden'); drawDocPublish();
}
function closeDocPublish() { dpubEl('docPublishModal').classList.add('hidden'); dpub = null; }
const dpubScope = () => (dpub.all ? { all: true } : { ho: dpub.ho, allStores: dpub.allStores, ...Object.fromEntries(DPUB_KINDS.map(([k]) => [k, k === 'stores' && dpub.allStores ? [] : [...dpub[k]]])) });
const dpubEmpty = () => !dpub.all && !dpub.ho && !dpub.allStores && !DPUB_KINDS.some(([k]) => dpub[k].size);
const dpubLabel = (k, v) => (k === 'usernames' ? dpub.options.people.find(p => p.username === v)?.name || v : v);
function drawDocPublish() {
  const d = dpub.doc, radio = (all, text) => `<label class="flex items-start gap-2 font-semibold py-1"><input type="radio" name="docPublishAll" class="mt-0.5 w-4 h-4" data-op-change="setDocPublishAll" data-arg0="${all ? 1 : 0}" ${dpub.all === all ? 'checked' : ''}><span>${text}</span></label>`;
  const box = (op, on, text) => `<label class="flex items-center gap-2 font-semibold"><input type="checkbox" class="w-4 h-4" data-op-change="${op}" ${on ? 'checked' : ''}>${text}</label>`;
  dpubEl('docPublishBody').innerHTML = `<p class="text-gray-600">${dpubH(d.code)}: ${dpubH(d.title)} (${dpubH(d.ver)})</p>${dpub.note ? `<p id="docPublishNote" class="rounded border p-2 bg-amber-50 border-amber-200 text-amber-900 font-semibold">${dpubH(dpub.note)}</p>` : ''}
  ${radio(true, 'Toàn công ty <span class="font-normal text-gray-600">(người có quyền "Xem tài liệu đã phát hành")</span>')}${radio(false, 'Giới hạn: chỉ những nơi, những người chọn dưới đây')}
  ${dpub.all ? '' : `<div class="border rounded-lg p-3">${box('toggleDocPublishHo', dpub.ho, '🏢 Toàn bộ Khối Văn Phòng (HO)')}</div>
  ${DPUB_KINDS.map(([k, label, unit]) => `<div class="border rounded-lg p-3 space-y-2"><div class="flex flex-wrap items-center justify-between gap-2"><b>${label}</b>${k === 'stores' ? box('toggleDocPublishStores', dpub.allStores, 'Tất cả siêu thị') : ''}</div>${k === 'stores' && dpub.allStores ? '' : `<div id="docPublishChips_${k}"></div><input type="text" value="${dpubH(dpub.q[k] || '')}" data-op-input="searchDocPublish" data-arg0="${k}" data-arg-value="1" placeholder="🔍 Gõ để tìm ${unit}" aria-label="Tìm ${unit}" class="w-full border p-1.5 rounded"><div id="docPublishList_${k}" class="max-h-40 overflow-y-auto border rounded"></div>`}</div>`).join('')}`}
  <p id="docPublishCount" role="status" class="rounded border p-2 bg-blue-50 border-blue-200 text-blue-900"></p><div id="docPublishPeople"></div>`;
  if (!dpub.all) DPUB_KINDS.forEach(([k]) => drawDocPublishKind(k)); countDocPublish();
}
function drawDocPublishKind(k) {
  const chips = dpubEl(`docPublishChips_${k}`), listEl = dpubEl(`docPublishList_${k}`); if (!listEl) return;
  chips.innerHTML = [...dpub[k]].map(v => `<span class="inline-flex items-center gap-1 bg-teal-50 border border-teal-200 text-teal-900 rounded-full px-2 py-0.5 mr-1 mb-1">${dpubH(dpubLabel(k, v))}<button type="button" data-op="toggleDocPublish" data-arg0="${k}" data-arg1="${cspArgLiteral(v)}" aria-label="Bỏ ${dpubH(dpubLabel(k, v))}" class="font-bold px-1">✕</button></span>`).join('');
  const q = dpubNorm((dpub.q[k] || '').trim()), items = k === 'usernames' ? dpub.options.people.map(p => ({ v: p.username, t: [p.code, p.name].filter(Boolean).join(' '), s: [p.jobTitle, p.dept].filter(Boolean).join(', ') })) : dpub.options[k].map(v => ({ v, t: v, s: '' }));
  const match = items.filter(x => !q || dpubNorm(`${x.t} ${x.s}`).includes(q)), show = match.slice(0, DPUB_MAX);
  listEl.innerHTML = show.map(x => `<label class="flex items-start gap-2 p-1.5 border-b hover:bg-gray-50"><input type="checkbox" class="mt-0.5 w-4 h-4" data-op-change="toggleDocPublish" data-arg0="${k}" data-arg1="${cspArgLiteral(x.v)}" ${dpub[k].has(x.v) ? 'checked' : ''}><span>${dpubH(x.t)} <span class="text-gray-600">${dpubH(x.s)}</span></span></label>`).join('') + (match.length > show.length ? `<p class="p-1.5 text-gray-600">Còn ${match.length - show.length} dòng, gõ để tìm.</p>` : '') || '<p class="p-2 text-gray-600">Không tìm thấy.</p>';
}
function setDocPublishAll(v) { dpub.all = Number(v) === 1; dpubEl('docPublishMsg').textContent = ''; drawDocPublish(); }
function toggleDocPublishHo() { dpub.ho = !dpub.ho; countDocPublish(); }
function toggleDocPublishStores() { dpub.allStores = !dpub.allStores; drawDocPublish(); }
function searchDocPublish(k, v) { dpub.q[k] = String(v ?? ''); drawDocPublishKind(k); }
function toggleDocPublish(k, value) { const v = String(value), set = dpub[k]; if (set.has(v)) set.delete(v); else set.add(v); dpubEl('docPublishMsg').textContent = ''; const at = dpubEl(`docPublishList_${k}`)?.scrollTop; drawDocPublishKind(k); if (at) dpubEl(`docPublishList_${k}`).scrollTop = at; countDocPublish(); }
// Đếm trên máy chủ, đúng quy tắc sẽ áp dụng. Chọn liên tiếp thì chỉ lấy lượt cuối.
function countDocPublish() {
  const cur = dpub, seq = ++cur.seq, el = dpubEl('docPublishCount'); cur.people = null; dpubEl('docPublishPeople').innerHTML = '';
  if (dpubEmpty()) { el.textContent = 'Chưa chọn nơi hoặc người nào.'; return; }
  el.textContent = '⏳ Đang đếm người xem được...';
  setTimeout(async () => {
    if (dpub !== cur || seq !== cur.seq) return;
    try { const r = await dpubApi('/preview', { scope: dpubScope() }); if (dpub !== cur || seq !== cur.seq) return; cur.people = r.people; el.innerHTML = `<b>${r.count.toLocaleString('vi-VN')} người sẽ xem được.</b> ${cur.all ? '' : 'Chỉ cần thuộc một trong các mục đã chọn. '}${r.count ? '<button type="button" data-op="showDocPublishPeople" class="underline font-bold">Xem danh sách</button>' : ''}`; } catch (err) { if (dpub === cur && seq === cur.seq) el.textContent = `⛔ ${err.message}`; }
  }, 250);
}
function showDocPublishPeople() { const box = dpubEl('docPublishPeople'); box.innerHTML = box.innerHTML ? '' : dpubPeopleTable(dpub.people || []); }
function dpubPeopleTable(people) {
  const show = people.slice(0, 500);
  return `<div class="overflow-auto max-h-72 border rounded"><table class="w-full"><thead><tr class="bg-gray-50 border-b">${['Mã NV', 'Họ Tên', 'Chức Danh', 'Phòng / Siêu Thị', 'Được Xem Vì'].map(h => `<th class="p-2 text-left">${h}</th>`).join('')}</tr></thead><tbody>${show.map(p => `<tr class="border-b"><td class="p-2">${dpubH(p.code)}</td><td class="p-2 font-semibold">${dpubH(p.name)}</td><td class="p-2">${dpubH(p.jobTitle)}</td><td class="p-2">${dpubH(p.dept)}</td><td class="p-2">${dpubH(p.why)}</td></tr>`).join('') || '<tr><td colspan="5" class="p-3 text-center text-gray-600">Không có ai.</td></tr>'}</tbody></table>${people.length > show.length ? `<p class="p-2 text-gray-600">Còn ${people.length - show.length} người, xem đủ ở file Excel.</p>` : ''}</div>`;
}
async function saveDocPublish() {
  const cur = dpub; if (!cur) return; const msg = dpubEl('docPublishMsg'), btn = dpubEl('docPublishSave');
  if (dpubEmpty()) { msg.textContent = '⛔ Vui lòng chọn ít nhất một nơi hoặc một người được xem.'; return; }
  if (cur.all && cur.wasLimited && !confirm('Trước đây tài liệu này chỉ phát hành cho một số nơi, một số người.\nChuyển sang Toàn công ty thì mọi người có quyền "Xem tài liệu đã phát hành" đều xem được. Tiếp tục?')) return;
  btn.disabled = true;
  try {
    const { item, replaced = [] } = await callRecordAction('docs', cur.doc.id, cur.edit ? 'publish-scope' : 'publish', { scope: dpubScope() }), i = DB.docs.findIndex(d => d.id === cur.doc.id); if (i !== -1) DB.docs[i] = item;
    for (const old of replaced) { const at = DB.docs.findIndex(d => d.id === old.id); if (at !== -1) DB.docs[at] = old; }
    logSystemAction('DOC', cur.edit ? 'PUBLISH_DOC_SCOPE' : 'PUBLISH_DOC', `${cur.edit ? 'Đổi người được xem của' : 'Phát hành'} tài liệu [${item.code}]: ${cur.all ? 'toàn công ty' : 'có giới hạn'}`, 'SUCCESS', item.code);
    if (dpub === cur) closeDocPublish(); renderDocs(); if (!dpubEl('docDetailModal').classList.contains('hidden')) viewDocDetails(item.id); if (dpubEl('docReportWrap')?.offsetParent) loadDocReport();
    if (replaced.length) alert(`✅ Đã phát hành ${item.displayCode || item.code} (${item.ver}).\nPhiên bản cũ ${replaced.map(d => d.ver).join(', ')} đã tự ngừng phát hành, vẫn giữ trong lịch sử phiên bản.`);
  } catch (err) { if (dpub === cur) msg.textContent = `⛔ ${err.message}`; else alert(`⛔ ${err.message}`); } finally { btn.disabled = false; }
}

// ----- Báo cáo -----
const drp = { pane: 'SUM', from: '', to: '', dept: '', data: null, open: null, who: null, seq: 0 };
const DRP_PANES = [['SUM', 'Tổng Hợp'], ['PUB', 'Văn Bản Đã Phát Hành'], ['WHO', 'Ai Được Xem Gì']];
// Đăng nhập tài khoản khác trên cùng máy thì bỏ dữ liệu và bộ lọc của người trước.
function openDocReport() { if (drp.user !== currentUser?.username) Object.assign(drp, { user: currentUser?.username, pane: 'SUM', from: '', to: '', dept: '', data: null, open: null, who: null, options: null }); return loadDocReport(); }
const drpQuery = () => new URLSearchParams(Object.entries({ from: drp.from, to: drp.to, dept: drp.dept }).filter(([, v]) => v)).toString();
async function loadDocReport() {
  const seq = ++drp.seq; drp.open = null; if (!drp.data) dpubEl('docReportBody').innerHTML = '<p class="py-6 text-center text-gray-600">⏳ Đang tải...</p>';
  try { const d = await dpubApi(`?${drpQuery()}`); if (seq !== drp.seq) return; drp.data = d; drawDocReport(); } catch (err) { if (seq === drp.seq) dpubEl('docReportBody').innerHTML = `<p class="text-red-700 font-semibold">⛔ ${dpubH(err.message)}</p>`; }
}
function setDocReportPane(p) { drp.pane = p; drp.open = null; drawDocReport(); if (p === 'WHO' && !drp.options) dpubApi('/options').then(o => { drp.options = o; if (drp.pane === 'WHO') drawDocReport(); }).catch(err => alert(`⛔ ${err.message}`)); }
function setDocReport(key, v) { drp[key] = String(v ?? ''); return loadDocReport(); }
function drawDocReport() {
  const d = drp.data; if (!d) return; const inp = 'border p-1.5 rounded bg-white w-full', field = (label, html) => `<label class="block"><span class="block text-gray-600 mb-0.5">${label}</span>${html}</label>`, num = (n) => Number(n || 0).toLocaleString('vi-VN');
  const tabs = `<div class="flex flex-wrap gap-2">${DRP_PANES.map(([k, l]) => `<button type="button" data-op="setDocReportPane" data-arg0="${k}" ${k === drp.pane ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border font-bold ${k === drp.pane ? 'bg-teal-50 border-teal-500 text-teal-800' : 'bg-white text-gray-700 hover:bg-gray-50'}">${l}</button>`).join('')}</div>`;
  const filter = drp.pane === 'WHO' ? '' : `<div class="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">${field(drp.pane === 'SUM' ? 'Tải lên từ ngày' : 'Phát hành từ ngày', `<input type="date" value="${drp.from}" data-op-change="setDocReport" data-arg0="from" data-arg-value="1" class="${inp}">`)}${field('Đến ngày', `<input type="date" value="${drp.to}" data-op-change="setDocReport" data-arg0="to" data-arg-value="1" class="${inp}">`)}${field('Phòng ban', `<select data-op-change="setDocReport" data-arg0="dept" data-arg-value="1" class="${inp}"><option value="">Tất cả</option>${d.depts.map(x => `<option value="${dpubH(x)}" ${x === drp.dept ? 'selected' : ''}>${dpubH(x)}</option>`).join('')}</select>`)}<button type="button" data-op="exportDocReport" class="bg-emerald-700 text-white px-3 py-2 rounded font-bold hover:bg-emerald-800">📥 Xuất Excel</button></div>`;
  dpubEl('docReportBody').innerHTML = `${tabs}${filter}${drp.pane === 'SUM' ? drpSummary(d, num) : drp.pane === 'PUB' ? drpPublished(d, num) : drpWho()}`;
}
function drpSummary(d, num) {
  const t = d.total, cols = [['Đã Tải Lên', 'uploaded'], ['Chờ Duyệt', 'pending'], ['Đã Duyệt', 'approved'], ['Từ Chối', 'rejected'], ['Phát Hành Toàn Công Ty', 'publicAll'], ['Phát Hành Giới Hạn', 'publicLimited'], ['Duyệt Rồi, Chưa Phát Hành', 'notPublished']];
  const card = (l, n) => `<div class="border rounded-lg p-3 bg-white"><div class="text-gray-600">${l}</div><b class="text-xl">${num(n)}</b></div>`, row = (name, r, cls = '') => `<tr class="border-b ${cls}"><td class="p-2">${dpubH(name)}</td>${cols.map(([, k]) => `<td class="p-2 text-right">${num(r[k])}</td>`).join('')}</tr>`;
  return `<div class="grid grid-cols-2 md:grid-cols-5 gap-2">${card('Đã tải lên', t.uploaded)}${card('Đang chờ duyệt', t.pending)}${card('Đã duyệt', t.approved)}${card('Đã phát hành', t.publicAll + t.publicLimited)}${card('Phát hành giới hạn', t.publicLimited)}</div>
  <div class="overflow-x-auto"><table class="w-full"><thead><tr class="bg-gray-50 border-b"><th class="p-2 text-left">Phòng Ban</th>${cols.map(([l]) => `<th class="p-2 text-right">${l}</th>`).join('')}</tr></thead><tbody>${d.rows.map(r => row(r.dept, r)).join('') || `<tr><td colspan="8" class="p-3 text-center text-gray-600">Không có văn bản nào.</td></tr>`}${d.rows.length ? row('Tổng', t, 'font-bold bg-gray-50') : ''}</tbody></table></div><p class="text-gray-600">Mỗi phiên bản tính là một văn bản. Bản nháp không tính.</p>`;
}
const drpPills = (list) => list.map(x => `<span class="inline-block bg-teal-50 border border-teal-200 text-teal-900 rounded-full px-2 py-0.5 mr-1 mb-1">${dpubH(x)}</span>`).join('');
function drpPublished(d, num) {
  return `<div class="overflow-x-auto"><table class="w-full"><thead><tr class="bg-gray-50 border-b">${['Mã', 'Tên Văn Bản', 'Phòng Trình', 'Phát Hành', 'Phát Hành Cho'].map(h => `<th class="p-2 text-left">${h}</th>`).join('')}<th class="p-2 text-right">Số Người</th><th class="p-2 text-left">Thao Tác</th></tr></thead><tbody>${d.published.map(x => `<tr class="border-b"><td class="p-2 font-bold">${dpubH(x.code)}<div class="font-normal text-gray-600">${dpubH(x.ver)}</div></td><td class="p-2">${dpubH(x.title)}</td><td class="p-2">${dpubH(x.dept)}</td><td class="p-2">${dpubH(x.publishedAt || '(không ghi ngày)')}<div class="text-gray-600">${dpubH(x.publishedBy)}</div></td><td class="p-2">${drpPills(x.scope)}</td><td class="p-2 text-right"><button type="button" data-op="showDocReportPeople" data-arg0="${x.id}" class="text-blue-700 font-bold underline">${num(x.people)}</button></td><td class="p-2 whitespace-nowrap"><button type="button" data-op="editDocAudience" data-arg0="${x.id}" class="px-2 py-1 border rounded font-bold hover:bg-gray-50">✏️ Người Xem</button> <button type="button" data-op="unpublishDocAction" data-arg0="${x.id}" class="px-2 py-1 border rounded font-bold hover:bg-gray-50">↩️ Huỷ</button></td></tr>${drp.open?.id === x.id ? `<tr><td colspan="7" class="p-2 bg-gray-50"><b>${dpubH(x.code)} phát hành cho ${num(drp.open.people.length)} người</b>${dpubPeopleTable(drp.open.people)}</td></tr>` : ''}`).join('') || '<tr><td colspan="7" class="p-3 text-center text-gray-600">Chưa có văn bản nào được phát hành trong khoảng này.</td></tr>'}</tbody></table></div>`;
}
async function showDocReportPeople(id) {
  if (drp.open?.id === Number(id)) { drp.open = null; return drawDocReport(); }
  try { const r = await dpubApi(`/${Number(id)}/people`); drp.open = { id: Number(id), people: r.people }; if (drp.pane === 'PUB') drawDocReport(); } catch (err) { alert(`⛔ ${err.message}`); }
}
function drpWhoItems() { const o = drp.options; return !o ? [] : [...o.people.map(p => [`👤 ${[p.code, p.name].filter(Boolean).join(' ')}${p.dept ? `, ${p.dept}` : ''}`, 'PERSON', p.username]), ...o.titles.map(x => [`🏷️ ${x}`, 'TITLE', x]), ...o.depts.map(x => [`🗂️ ${x}`, 'DEPT', x]), ...o.stores.map(x => [`🏪 ${x}`, 'DEPT', x])]; }
function drpWho() {
  const w = drp.who, one = w?.kind === 'PERSON';
  return `<label class="block"><span class="block text-gray-600 mb-0.5">Chọn người, chức danh, phòng hoặc siêu thị</span><input type="text" id="docReportWho" list="docReportWhoList" value="${dpubH(w?.text || '')}" data-op-change="findDocReportWho" data-arg-value="0" placeholder="${drp.options ? 'Gõ để tìm rồi chọn trong danh sách' : '⏳ Đang tải danh sách...'}" class="w-full border p-2 rounded"></label><datalist id="docReportWhoList">${drpWhoItems().map(([t]) => `<option value="${dpubH(t)}"></option>`).join('')}</datalist>
  ${w?.error ? `<p class="text-red-700 font-semibold">⛔ ${dpubH(w.error)}</p>` : w?.docs ? `<p class="font-bold">${dpubH(w.text)} xem được ${w.docs.length} văn bản đã phát hành${one ? '' : ` (${w.total} người)`}</p><div class="overflow-x-auto"><table class="w-full"><thead><tr class="bg-gray-50 border-b">${['Mã', 'Tên Văn Bản', 'Phát Hành Lúc', ...(one ? [] : ['Số Người Xem Được']), 'Được Xem Vì'].map(h => `<th class="p-2 text-left">${h}</th>`).join('')}</tr></thead><tbody>${w.docs.map(x => `<tr class="border-b"><td class="p-2 font-bold">${dpubH(x.code)} <span class="font-normal text-gray-600">${dpubH(x.ver)}</span></td><td class="p-2">${dpubH(x.title)}</td><td class="p-2">${dpubH(x.publishedAt)}</td>${one ? '' : `<td class="p-2">${x.people}/${w.total}</td>`}<td class="p-2">${dpubH(x.why)}</td></tr>`).join('') || '<tr><td colspan="5" class="p-3 text-center text-gray-600">Chưa được xem văn bản nào qua phát hành.</td></tr>'}</tbody></table></div><p class="text-gray-600">Chỉ tính quyền xem nhờ phát hành. Người tải lên, người duyệt và người được xem theo phòng ban vẫn xem được như trước.</p>` : ''}`;
}
async function findDocReportWho(text) {
  const hit = drpWhoItems().find(([t]) => t === String(text).trim()); drp.who = { text: String(text) }; if (!text) { drp.who = null; return drawDocReport(); }
  if (!hit) { drp.who.error = 'Vui lòng chọn trong danh sách gợi ý'; return drawDocReport(); }
  const me = drp.who = { text: hit[0], kind: hit[1] }; try { Object.assign(me, await dpubApi(`/who?${new URLSearchParams({ kind: hit[1], value: hit[2] })}`)); } catch (err) { me.error = err.message; } if (drp.who === me && drp.pane === 'WHO') drawDocReport();
}
function exportDocReport() { return downloadFileFromServerGet(`/api/doc-report/export?${drpQuery()}`, 'bao-cao-van-ban.xlsx'); }
