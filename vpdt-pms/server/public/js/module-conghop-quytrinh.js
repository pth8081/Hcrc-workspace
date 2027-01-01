// ===== module-conghop-quytrinh.js — Khai "ai duyệt/đánh giá ai" theo người, phòng, siêu thị, nhiều bước. Dùng cho hai màn:
//   LEAVE: Công & Phép > Cấu Hình > Quy Trình Duyệt (v33.01), /api/attendance-flow, quy tắc ở lib/attendanceFlow.js
//   KPI:   Đánh Giá KPI > Cấu Hình > Người Đánh Giá Chung và từng Kỳ KPI (module-kpi-ky.js đặt khung và đường dẫn), quy tắc ở lib/kpiFlow.js
//   PERIOD: Đánh Giá KPI > Kỳ KPI (v33.09), người đánh giá của riêng một kỳ; module-kpi.js vẽ khung (kprFlow...) và đặt api, tabs trước khi tải
// Không giữ cấu hình trong DB: mỗi lần mở tab hoặc lưu là nhận lại toàn bộ từ máy chủ. Mỗi màn giữ dữ liệu riêng (data), id phần tử bắt đầu bằng p; hộp thoại chọn (hacFlowModal) dùng chung.
let hacFlowPick = null; // hộp thoại đang mở { ui, type: DEPT|PERSON|STORE, side, id, left:Set, levels:[{ by, titles:Set, users:Set, dept: phòng để lấy người giữ chức danh, rỗng là cùng đơn vị }], hr: như một bước, thêm dept (chỉ màn KPI), cur: số thứ tự bước hoặc 'HR' }
// Màn này đã nằm trong một tab con nên chia tiếp bằng dải nút riêng, không dùng PANE_GROUPS.
const HAC_FLOW_UI = {
  LEAVE: {
    p: 'hacFlow', api: '/api/attendance-flow', data: null, tab: 'STEPS', seq: 0, tabs: [['STEPS', '✅ Các Bước Duyệt'], ['HO', '🏢 Khối Văn Phòng'], ['STORE', '🏬 Siêu Thị'], ['LONG', '📅 Nghỉ Dài Ngày'], ['CHECK', '🔎 Kiểm Tra']],
    step: 'Bước', act: 'duyệt', whose: 'Phiếu phê duyệt của ai', whoseTitle: 'Phiếu phê duyệt của chức danh nào', who: 'Ai duyệt từng bước', config: 'Cấu Hình Duyệt', storeTitle: 'Các Bước Duyệt', levels: 'bước quản lý', target: 'người nộp',
    noDept: 'Chưa có phòng nào. Người chưa có dòng theo chức danh hoặc theo người thì phiếu chuyển thẳng cho Nhân Sự.', missing: 'Bước đã khai mà không còn ai duyệt thì nhân viên chưa gửi được phiếu cho tới khi bước đó có người. Phòng chưa khai gì thì phiếu chuyển thẳng Nhân Sự.', complete: '✅ Ai cũng có người duyệt.', toHr: 'Phiếu chuyển thẳng cho Nhân Sự.', fix: 'Chọn Người Duyệt',
    saved: '✅ Đã lưu. Áp dụng ngay, kể cả phiếu đang chờ.', confirmDelete: 'Xoá dòng này? Phiếu của những người trong dòng sẽ theo cấu hình còn lại, chưa có thì chuyển Nhân Sự.',
    hrNote: (hr) => (hr.length > 1 ? '' : hr.length ? `⚠️ Chỉ có ${hr[0]} duyệt được bước Nhân Sự. Phiếu của chính người này không có Nhân Sự nào duyệt, và không ai chốt được đơn làm thêm của họ. Nên cấp quyền Quản Lý Công/Phép cho ít nhất 2 người.` : '⛔ Chưa có ai được cấp quyền Quản Lý Công/Phép để duyệt bước Nhân Sự.')
  },
  KPI: {
    p: 'kprFlow', api: '', data: null, tab: 'HO', seq: 0, tabs: [['HO', '🏢 Khối Văn Phòng'], ['STORE', '🏬 Siêu Thị'], ['CHECK', '🔎 Tra Cứu & Còn Thiếu']],
    step: 'Cấp', act: 'đánh giá', whose: 'KPI của ai', whoseTitle: 'KPI của chức danh nào', who: 'Ai đánh giá từng cấp', config: 'Cấu Hình Đánh Giá KPI', storeTitle: 'Các Cấp Đánh Giá', levels: 'cấp quản lý', target: 'người được đánh giá',
    noDept: 'Chưa có phòng nào. Người chưa có dòng theo chức danh hoặc theo người thì chỉ Nhân Sự đánh giá.', missing: 'Cấp đã khai mà không còn ai đánh giá thì nhân viên chưa gửi được phiếu cho tới khi cấp đó có người. Phòng chưa khai gì thì chỉ Nhân Sự đánh giá.', complete: '✅ Ai cũng có người đánh giá.', toHr: 'Chỉ còn Nhân Sự đánh giá.', fix: 'Chọn Người Đánh Giá',
    saved: '✅ Đã lưu.', confirmDelete: 'Xoá dòng này? KPI của những người trong dòng sẽ theo cấu hình còn lại, chưa có thì chỉ còn Nhân Sự.',
    hrNote: (hr) => (hr.length ? '' : '⛔ Chưa có ai được cấp quyền KPI: Quản Lý hoặc Quản lý Nhân Sự. Dòng nào chưa chọn người Nhân Sự thì phiếu không có ai xác nhận bước cuối.')
  }
};
HAC_FLOW_UI.PERIOD = { ...HAC_FLOW_UI.KPI, p: 'kprFlow', api: '', saved: '✅ Đã lưu. Chỉ áp dụng cho kỳ này.', confirmDelete: 'Xoá dòng này khỏi kỳ đang mở? KPI của những người trong dòng sẽ theo các dòng còn lại, chưa có thì chỉ còn Nhân Sự.' };
// Màn đang thao tác. Sau khi chờ máy chủ thì vẽ trong withHacFlow(ui, ...) của lúc bấm, vì người dùng có thể đã sang màn kia.
let hacFlowForced = null;
const hacFlowCur = () => hacFlowForced || hacFlowPick?.ui || (document.getElementById('kprFlowTabs')?.offsetParent ? HAC_FLOW_UI.PERIOD : HAC_FLOW_UI.LEAVE);
function withHacFlow(ui, fn) { const before = hacFlowForced; hacFlowForced = ui; try { return fn(); } finally { hacFlowForced = before; } }
const hacFlowEl = (id) => document.getElementById(hacFlowCur().p + id);
function setHacFlowTab(tab) {
  hacFlowCur().tab = tab; setHacFlowMsg(true, '');
  renderHacFlowTabs();
}
function renderHacFlowTabs() {
  const ui = hacFlowCur(), bar = hacFlowEl('Tabs'), missing = ui.data ? new Set(ui.data.missing.flatMap(g => g.people.map(p => p.username))).size : 0;
  bar.parentElement.querySelectorAll('[data-flow-tab]').forEach(el => { el.classList.toggle('hidden', el.dataset.flowTab !== ui.tab); });
  bar.innerHTML = ui.tabs.map(([k, label]) => `<button type="button" data-op="setHacFlowTab" data-arg0="${k}" ${k === ui.tab ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border font-bold ${k === ui.tab ? 'bg-teal-50 border-teal-500 text-teal-800' : 'bg-white text-gray-700 hover:bg-gray-50'}">${label}${k === 'CHECK' && missing ? ` <span class="text-red-700">(${missing} người chưa có)</span>` : ''}</button>`).join('');
}
async function hacFlowApi(path, method = 'GET', body) {
  const res = await fetch(`${hacFlowCur().api}${path}`, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Không kết nối được máy chủ');
  return json;
}
function setHacFlowMsg(ok, text) { const el = hacFlowEl('Msg'); if (!el) return; el.textContent = text; el.className = `font-semibold empty:hidden ${ok ? 'text-green-700' : 'text-red-700'}`; }
const hacFlowNorm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const HAC_FLOW_KINDS = [['LEAVE', '🌴 Nghỉ phép, nghỉ bù'], ['EXPLAIN', '✍️ Giải trình công, đi muộn về sớm'], ['OVERTIME', '⏱️ Làm thêm']];
const hacFlowPerson = (username) => hacFlowCur().data.people.find(p => p.username === username) || { username, code: '', name: `${username} (tài khoản đã khoá)`, dept: '', jobTitle: '' };
const hacPill = (text, color = 't') => `<span class="inline-block rounded-full border px-2 py-0.5 m-0.5 font-semibold ${color === 'b' ? 'bg-blue-50 border-blue-200 text-blue-800' : 'bg-teal-50 border-teal-200 text-teal-800'}">${escapeHtml(text)}</span>`;
const hacFlowDone = '<span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-green-100 text-green-700">Hoàn tất</span>';
const hacPersonPill = (username) => { const p = hacFlowPerson(username); return hacPill(`👤 ${[p.code, p.name].filter(Boolean).join(' ')}${p.jobTitle ? `, ${p.jobTitle}` : ''}`, 'b'); };

async function loadHacFlow(ui = HAC_FLOW_UI.LEAVE) {
  const gone = () => withHacFlow(ui, () => !hacFlowEl('Tabs')); const ver = ui.ver = (ui.ver || 0) + 1; // vừa lưu xong hoặc có lượt tải mới hơn thì bỏ kết quả của lượt này
  withHacFlow(ui, renderHacFlowTabs);
  try { const d = await withHacFlow(ui, () => hacFlowApi('')); if (ver !== ui.ver || gone()) return; withHacFlow(ui, () => { showHacFlow(d); setHacFlowMsg(true, ''); }); } catch (err) { if (ver === ui.ver && !gone()) withHacFlow(ui, () => setHacFlowMsg(false, `⛔ ${err.message}`)); }
}
function showHacFlow(d) {
  if (!hacFlowEl('Tabs')) return; // màn đã đóng trong lúc chờ (kỳ KPI vẽ động)
  hacFlowCur().data = d; hacFlowCur().ver = (hacFlowCur().ver || 0) + 1;
  renderHacFlowTabs(); if (d.config && hacFlowCur() === HAC_FLOW_UI.LEAVE) renderHacFlowMain(); renderHacFlowRules();
  hacFlowEl('CheckList').innerHTML = d.people.map(p => `<option value="${escapeHtml([p.code, p.name].filter(Boolean).join(' '))}">${escapeHtml(p.dept)}</option>`).join('');
  checkHacFlow();
}
function renderHacFlowMain() {
  const c = hacFlowCur().data.config, sw = (k, n) => `<label class="inline-flex items-center gap-2"><input type="checkbox" id="hacFlow${k}${n}" class="w-4 h-4" ${c.steps[k][`step${n}`] ? 'checked' : ''}> Bật</label>`;
  document.getElementById('hacFlowSteps').innerHTML = HAC_FLOW_KINDS.map(([k, label]) => `<tr class="border-b"><td class="p-2 font-semibold">${label}</td><td class="p-2">${sw(k, 1)}</td><td class="p-2">${k === 'OVERTIME' ? 'Luôn có (Nhân Sự chốt giờ)' : sw(k, 2)}</td></tr>`).join('');
  document.getElementById('hacFlowSubstitute').checked = c.hrSubstitute;
  renderHacFlowLong();
}
// ----- Nghỉ dài ngày (v33.92): đi hết quy trình thường rồi thêm cấp duyệt, trước bước Nhân Sự -----
function renderHacFlowLong() {
  const d = hacFlowCur().data, c = d.config, stores = new Set(d.stores), box = (t) => `<span class="inline-block border rounded-lg px-2.5 py-1 bg-gray-50 text-gray-700">${t}</span>`, arrow = '<span aria-hidden="true">→</span>';
  document.getElementById('hacFlowLongDays').value = c.longDays; document.getElementById('hacFlowLongDays').disabled = !d.canEdit; document.querySelectorAll('.hacFlowLongN').forEach(e => { e.textContent = c.longDays; });
  const off = c.steps.LEAVE.step1 ? '' : '<p class="text-amber-800 font-semibold">Phần Quản Lý của Nghỉ phép đang tắt ở Các Bước Duyệt nên cấp duyệt thêm chưa có tác dụng.</p>'; document.getElementById('hacFlowLongNote').innerHTML = off;
  const chain = (levels) => (levels.length ? `<div class="flex flex-wrap items-center gap-1.5">${box('Quy trình thường')}${arrow}${levels.map((l, i) => hacFlowLongBox(l, i)).join(arrow)}${arrow}${box('Nhân Sự')}</div>` : '<span class="text-gray-600">Chưa thêm cấp nào, đơn dài ngày vẫn theo quy trình thường.</span>');
  const act = (type, side, id, has) => (!d.canEdit ? '<td></td>' : `<td class="p-2 whitespace-nowrap space-x-1"><button type="button" data-op="openHacFlowRule" data-arg0="${type}" data-arg1="${side}" data-arg2="${id}" class="bg-white border hover:bg-gray-50 px-2 py-1 rounded font-bold">${has ? 'Sửa' : '➕ Thêm Cấp Duyệt'}</button>${has ? `<button type="button" data-op="deleteHacFlowRule" data-arg0="${type}" data-arg1="${id}" data-arg2="${side}" class="bg-slate-600 text-white hover:bg-slate-700 px-2 py-1 rounded font-bold">Xoá</button>` : ''}</td>`);
  document.getElementById('hacFlowLongBody').innerHTML = [['HO', '🏢 Khối văn phòng', c.longHO], ['STORE', '🏬 Mọi siêu thị', c.longSTORE]].map(([side, label, levels]) => `<tr class="border-b"><td class="p-2 font-bold">${label}</td><td class="p-2">${chain(levels)}</td>${act('LONG', side, '', levels.length)}</tr>`).join('')
    + c.longRules.map(r => `<tr class="border-b"><td class="p-2">${r.depts.map(x => hacPill(x)).join('')}</td><td class="p-2">${chain(r.levels)}</td>${act('LONG_DEPT', stores.has(r.depts[0]) ? 'STORE' : 'HO', r.id, true)}</tr>`).join('');
  document.querySelectorAll('[data-flow-tab=LONG] [data-flow-edit]').forEach(b => b.classList.toggle('hidden', !d.canEdit));
}
function hacFlowLongBox(l, i) {
  const who = [...l.titles, ...l.usernames.map(u => hacFlowPerson(u).name)].map(x => `<b>${escapeHtml(x)}</b>`).join(' hoặc '), now = l.dept ? hacFlowCur().data.placeHolders?.[l.id] || [] : null;
  return `<span class="inline-block border rounded-lg px-2.5 py-1 bg-amber-50 border-amber-300"><span class="block text-[11px] text-amber-900">Duyệt thêm ${i + 1}</span>${who}${l.titles.length ? ` <span class="text-gray-600">(${l.dept ? escapeHtml(l.dept) : 'cùng đơn vị'})</span>` : ''}${now ? `<span class="block text-gray-600">${now.length ? escapeHtml(now.join(', ')) : '<b class="text-red-700">chưa có ai</b>'}</span>` : ''}</span>`;
}
async function saveHacFlowLong(e) {
  e.preventDefault(); const c = HAC_FLOW_UI.LEAVE.data?.config; if (!c) return;
  try { const d = await hacFlowApi('/main', 'PUT', { steps: c.steps, hrSubstitute: c.hrSubstitute, longDays: Number(document.getElementById('hacFlowLongDays').value) }); withHacFlow(HAC_FLOW_UI.LEAVE, () => { showHacFlow(d); setHacFlowMsg(true, '✅ Đã lưu. Áp dụng cho đơn nộp từ bây giờ.'); }); } catch (err) { withHacFlow(HAC_FLOW_UI.LEAVE, () => setHacFlowMsg(false, `⛔ ${err.message}`)); }
}
const hacFlowIsLong = (type) => type === 'LONG' || type === 'LONG_DEPT', hacFlowNoLeft = (type) => type === 'STORE' || type === 'LONG';
async function saveHacFlowMain(e) {
  e.preventDefault();
  const on = (k, n) => document.getElementById(`hacFlow${k}${n}`)?.checked ?? true;
  try {
    const d = await hacFlowApi('/main', 'PUT', {
      steps: Object.fromEntries(HAC_FLOW_KINDS.map(([k]) => [k, { step1: on(k, 1), step2: on(k, 2) }])), hrSubstitute: document.getElementById('hacFlowSubstitute').checked
    });
    withHacFlow(HAC_FLOW_UI.LEAVE, () => { showHacFlow(d); setHacFlowMsg(true, '✅ Đã lưu. Bật/tắt áp dụng cho phiếu nộp từ bây giờ.'); });
  } catch (err) { withHacFlow(HAC_FLOW_UI.LEAVE, () => setHacFlowMsg(false, `⛔ ${err.message}`)); }
}
// Chuỗi bước duyệt của một dòng: Bước 1 → Bước 2 → ... → Bước cuối: Nhân Sự. hold: người đang giữ chức danh, theo từng bước (dòng theo phòng).
// Dòng theo chức danh có thể trải nhiều đơn vị: quá 3 nơi thì chỉ nêu nơi chưa có ai.
function hacFlowShortHold(hold) { return (hold || []).map(h => { if (h.length <= 3) return h; const none = h.filter(x => !x.names.length); return none.length ? [...none.slice(0, 3), ...(none.length > 3 ? [{ dept: `và ${none.length - 3} nơi khác`, names: [] }] : [])] : [{ dept: '', names: [`đủ người ở ${h.length} đơn vị`] }]; }); }
// hr, hrNow: người xác nhận bước Nhân Sự của dòng này và hiện là những ai (màn KPI).
function hacFlowChain(levels, hold, hr, hrNow) {
  const box = (label, body, hr) => `<span class="inline-block border rounded-lg px-2.5 py-1 ${hr ? 'bg-teal-50 border-teal-200' : 'bg-white'}"><span class="block text-[11px] text-gray-600">${label}</span>${body}</span>`;
  const one = (l, i) => {
    const at = l.dept ? hacFlowCur().data.placeHolders?.[l.id] || [] : null, who = [...l.titles.map(t => `<b>${escapeHtml(t)}</b>`), ...l.usernames.map(u => `<b>${escapeHtml(hacFlowPerson(u).name)}</b>`)].join(' hoặc ') + (l.signer ? `<b>${escapeHtml(l.signer.name)}</b>${l.signer.title ? `, ${escapeHtml(l.signer.title)}` : ''}` : '') + (l.dept ? ` <span class="text-gray-600">(${escapeHtml(l.dept)})</span>` : '') + (l.care ? `<span class="block">${hacPill('🏬 Ở các siêu thị phụ trách')}</span>` : '') + (l.paper ? `<span class="block"><span class="inline-block rounded-full px-2 py-0.5 font-bold bg-indigo-100 text-indigo-800">🖊️ Ký bên ngoài</span></span>` : '');
    const now = (at ? [{ dept: '', names: at }] : hold?.[i] || []).map(h => `${!at && hold[i].length > 1 ? `${escapeHtml(h.dept)}: ` : ''}${h.names.length ? escapeHtml(h.names.join(', ')) : '<span class="text-red-700 font-bold">chưa có ai</span>'}`).join('<br>');
    return box(`${hacFlowCur().step} ${i + 1}`, who + (now ? `<span class="block text-gray-600">${now}</span>` : ''));
  };
  return `<div class="flex flex-wrap items-center gap-1.5">${[...levels.map(one), box(hacFlowCur().data.hrPick ? `${hacFlowCur().step} cuối: Nhân Sự` : `${hacFlowCur().step} cuối`, hacFlowHrText(hr, hrNow), true)].join('<span aria-hidden="true">→</span>')}</div>`;
}
function hacFlowHrText(hr, now) {
  const d = hacFlowCur().data; if (!d.hrPick) return '<b>Nhân Sự</b>';
  if (!hr) return `<b>Theo quyền</b> (chưa chọn người)<span class="block text-gray-600">${d.hrNames.length ? escapeHtml(d.hrNames.join(', ')) : '<span class="text-red-700 font-bold">chưa có ai</span>'}</span>`;
  const none = now?.length ? '' : '<span class="block text-red-700 font-bold">không còn ai, nhân viên chưa gửi được phiếu</span>';
  return hr.titles.length ? `<b>${escapeHtml(hr.titles.join(' hoặc '))}</b> <span class="text-gray-600">(${escapeHtml(hr.dept)})</span>${none || `<span class="block text-gray-600">${escapeHtml(now.join(', '))}</span>`}` : `<b>${escapeHtml(hr.usernames.map(u => hacFlowPerson(u).name).join(' hoặc '))}</b>${none}`;
}
function renderHacFlowRules() {
  const c = hacFlowCur().data.config, none = (text) => `<tr><td colspan="3" class="p-3 text-center text-gray-600">${text}</td></tr>`;
  const btn = (op, args, cls, label) => `<button type="button" data-op="${op}" ${args.map((a, i) => `data-arg${i}="${a}"`).join(' ')} class="${cls} px-2 py-1 rounded font-bold">${label}</button>`;
  const act = (type, side, id) => !hacFlowCur().data.canEdit ? '<td></td>' : `<td class="p-2 whitespace-nowrap space-x-1">${btn('openHacFlowRule', [type, side, id], 'bg-white border hover:bg-gray-50', 'Sửa')}${id ? btn('deleteHacFlowRule', [type, id], 'bg-slate-600 text-white hover:bg-slate-700', 'Xoá') : ''}</td>`;
  const hrNow = (k) => hacFlowCur().data.hrHolders?.[k];
  // Dòng có cả phòng HO lẫn siêu thị thì hiện ở cả hai tab.
  const stores = new Set(hacFlowCur().data.stores), ofStore = (r) => (r.jobTitles ? [r.side === 'STORE'] : r.depts ? r.depts.map(d => stores.has(d)) : r.people.map(u => !!hacFlowPerson(u).store)), sideRows = (rows, side) => rows.filter(r => ofStore(r).includes(side === 'STORE'));
  const diff = (key, id) => (hacFlowCur().data.changed?.[key].includes(id) ? ` <span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">${escapeHtml(hacFlowCur().data.changedText)}</span>` : '');
  // Một ô tìm cho cả ba bảng của tab: tìm theo phòng, chức danh, người được duyệt và người duyệt.
  const ui = hacFlowCur(), whoText = (u) => { const p = hacFlowPerson(u); return `${p.code} ${p.name}`; }, stepText = (l) => (l ? [l.signer?.name || '', l.paper ? 'ký bên ngoài' : '', l.care ? 'siêu thị phụ trách' : '', ...l.titles, l.dept || '', ...(ui.data.placeHolders?.[l.id] || []), ...l.usernames.map(whoText)] : []);
  const held = (r, k) => [...(k === 'D' ? ui.data.holders?.[r.id] || [] : k === 'T' ? ui.data.titleHolders?.[r.id] || [] : []).flatMap(l => l.flatMap(h => h.names)), ...(hrNow(`${k}${r.id}`) || [])]; // người đang giữ chức danh duyệt, hiện dưới tên chức danh
  const ruleText = (r) => [...held(r, r.jobTitles ? 'T' : r.depts ? 'D' : 'P'), ...(r.depts || []), ...(r.jobTitles || []), ...(r.people || []).map(whoText), ...r.levels.flatMap(stepText), ...stepText(r.hr)].join(' ');
  for (const side of ['HO', 'STORE'].filter(s => hacFlowEl(`Depts${s}`))) {
    const key = `${ui.p}-${side}`, mine = [c.deptRules, c.titleRules || [], c.personRules].flatMap(l => sideRows(l, side)), shown = new Set(listFindFilter(key, mine, { unit: 'dòng', placeholder: 'Tìm phòng, siêu thị, chức danh, người', text: ruleText, draw: () => ui.data && withHacFlow(ui, renderHacFlowRules) })); listFindSync(key);
    const pick = (list) => sideRows(list, side).filter(r => shown.has(r)), blank = (list, text) => none(sideRows(list, side).length ? 'Không có dòng nào khớp với nội dung đang tìm.' : text);
    const all = side === 'STORE' ? `<tr class="border-b"><td class="p-2"><b>Tất cả</b> (mặc định)</td><td class="p-2">${hacFlowChain(c.storeLevels, null, c.storeHr, hrNow('STORE'))}</td>${act('STORE', 'STORE', '')}</tr>` : '';
    hacFlowEl(`Depts${side}`).innerHTML = all + pick(c.deptRules).map(r => `<tr class="border-b"><td class="p-2">${r.depts.map(d => hacPill(d)).join('')}${diff('deptRules', r.id)}</td><td class="p-2">${hacFlowChain(r.levels, hacFlowCur().data.holders[r.id], r.hr, hrNow(`D${r.id}`))}</td>${act('DEPT', side, r.id)}</tr>`).join('') || blank(c.deptRules, hacFlowCur().noDept);
    if (hacFlowEl(`Titles${side}`)) hacFlowEl(`Titles${side}`).innerHTML = pick(c.titleRules || []).map(r => `<tr class="border-b"><td class="p-2">${r.jobTitles.map(t => hacPill(t)).join('')}${diff('titleRules', r.id)}<div class="text-gray-600">${r.depts.length ? `Chỉ ${escapeHtml(r.depts.join(', '))}` : side === 'STORE' ? 'Mọi siêu thị' : 'Mọi phòng'}, đang áp dụng cho ${hacFlowCur().data.titleCount?.[r.id] || 0} người</div></td><td class="p-2">${hacFlowChain(r.levels, hacFlowShortHold(hacFlowCur().data.titleHolders?.[r.id]), r.hr, hrNow(`T${r.id}`))}</td>${act('TITLE', side, r.id)}</tr>`).join('') || blank(c.titleRules || [], 'Chưa có dòng nào.');
    hacFlowEl(`People${side}`).innerHTML = pick(c.personRules).map(r => `<tr class="border-b"><td class="p-2">${r.people.map(hacPersonPill).join('')}${diff('personRules', r.id)}</td><td class="p-2">${hacFlowChain(r.levels, null, r.hr, hrNow(`P${r.id}`))}</td>${act('PERSON', side, r.id)}</tr>`).join('') || blank(c.personRules, 'Chưa có dòng nào.');
  }
  const m = hacFlowCur().data.missing, total = new Set(m.flatMap(g => g.people.map(p => p.username))).size;
  hacFlowEl('MissingNote').textContent = total ? `${total} người. ${hacFlowCur().missing}` : hacFlowCur().complete;
  hacFlowEl('HrNote').textContent = hacFlowCur().hrNote(hacFlowCur().data.hrNames);
  hacFlowEl('Tabs').parentElement.querySelectorAll('[data-op=openHacFlowRule]').forEach(b => { b.classList.toggle('hidden', !hacFlowCur().data.canEdit); }); hacFlowEl('Tabs').parentElement.querySelectorAll('[data-flow-edit]').forEach(b => { b.classList.toggle('hidden', !hacFlowCur().data.canEdit); });
  hacFlowEl('Missing').innerHTML = m.map((g, i) => `<tr class="border-b"><td class="p-2 font-semibold">${escapeHtml(g.dept || '(chưa có đơn vị)')}</td><td class="p-2">${g.people.length}</td><td class="p-2">${escapeHtml(g.reason)}<br><span class="text-gray-600">${escapeHtml(g.people.slice(0, 4).map(p => `${p.name}${p.jobTitle ? ` (${p.jobTitle})` : ''}`).join(', '))}${g.people.length > 4 ? ` và ${g.people.length - 4} người khác` : ''}</span></td><td class="p-2">${hacFlowCur().data.canEdit ? `<button type="button" data-op="fixHacFlowMissing" data-arg0="${i}" class="bg-teal-600 text-white px-2 py-1 rounded font-bold hover:bg-teal-700 whitespace-nowrap">➕ ${hacFlowCur().fix}</button>` : ''}</td></tr>`).join('');
}

// ----- Hộp thoại chọn nhiều, nhiều bước -----
const newHacFlowLevel = (l) => ({ id: l?.id || '', by: l && !l.titles.length ? 'USER' : 'TITLE', titles: new Set(l?.titles || []), users: new Set(l?.usernames || []), dept: l?.dept || '', ...hacFlowKpiPart(l) });
// Chỉ màn KPI (v33.96): care lấy người ở các siêu thị nhân viên phụ trách ; paper ký bên ngoài ; name, title của người ký không có tài khoản.
const HAC_FLOW_CARE = '@care', hacFlowKpiPart = (l) => ({ care: !!l?.care, paper: !!l?.paper, name: l?.signer?.name || '', title: l?.signer?.title || '', ...(l?.signer ? { by: 'NAME' } : {}) });
// Phòng Nhân Sự để lọc chức danh: phòng có chữ "nhân sự", không có thì để người dùng chọn.
const hacFlowHrDept = () => hacFlowCur().data.depts.find(d => hacFlowNorm(d).includes('nhan su')) || '';
function openHacFlowRule(type, side, id, preset, presetLevels, presetHr) {
  const c = hacFlowCur().data.config, r = type === 'LONG' ? (c[side === 'STORE' ? 'longSTORE' : 'longHO'].length ? { levels: c[side === 'STORE' ? 'longSTORE' : 'longHO'] } : null) : type === 'LONG_DEPT' ? (id ? c.longRules.find(x => x.id === Number(id)) : null) : type === 'STORE' ? { levels: c.storeLevels, hr: c.storeHr } : id ? (type === 'PERSON' ? c.personRules : type === 'TITLE' ? c.titleRules : c.deptRules).find(x => x.id === Number(id)) : null, person = type === 'PERSON', gone = [];
  // Tài khoản đã khoá/xoá, phòng và chức danh không còn: bỏ khỏi lựa chọn và báo, nếu không thì không lưu lại được.
  const names = new Set(hacFlowCur().data.people.map(p => p.username)), depts = new Set([...hacFlowCur().data.depts, ...hacFlowCur().data.stores]), titles = new Set([...hacFlowCur().data.titles, ...hacFlowCur().data.storeTitles, ...c.storeLevels.flatMap(l => l.titles)]);
  const keep = (list, ok) => (list || []).filter(x => ok.has(x) || (gone.push(ok === names ? hacFlowPerson(x).name : x), false));
  const levels = (r?.levels || presetLevels || []).map(l => { const lost = l.dept && !hacFlowCur().data.depts.includes(l.dept); if (lost) gone.push(l.dept); return newHacFlowLevel({ care: l.care, paper: l.paper, signer: l.signer, id: r ? l.id : '', dept: lost ? '' : l.dept, titles: lost ? [] : keep(l.titles, titles), usernames: keep(l.usernames, names) }); }); // phòng không còn: phải chọn lại, không tự đổi thành cùng đơn vị
  hacFlowPick = { ui: hacFlowCur(), type, side, id: r?.id || null, left: new Set(r ? type === 'TITLE' ? keep(r.jobTitles, titles) : keep(person ? r.people : r.depts, person ? names : depts) : preset || []), scope: new Set(type === 'TITLE' && r ? keep(r.depts, depts) : []), onlyScope: type === 'TITLE' && !!r?.depts.length, levels: levels.length ? levels : [newHacFlowLevel(person || hacFlowIsLong(type) ? { titles: [], usernames: [] } : null)], hr: null, cur: 0 };
  if (hacFlowCur().data.hrPick) { const h = r ? r.hr : presetHr, ok = !h?.dept || depts.has(h.dept); if (h && !ok) gone.push(h.dept); hacFlowPick.hr = { ...newHacFlowLevel(h ? { titles: ok ? keep(h.titles, titles) : [], usernames: keep(h.usernames, names) } : { titles: [], usernames: [] }), dept: (ok && h?.dept) || hacFlowHrDept() }; if (h?.titles.length) hacFlowPick.hr.by = 'TITLE'; }
  const ui = hacFlowCur(), set = (k, v) => { document.getElementById(k).textContent = v; }, unit = side === 'STORE' ? 'Siêu Thị' : 'Phòng';
  set('hacFlowModalTitle', hacFlowIsLong(type) ? `📅 Cấp Duyệt Thêm Khi Nghỉ Trên ${c.longDays} Ngày${type === 'LONG' ? `: ${side === 'STORE' ? 'Mọi Siêu Thị' : 'Khối Văn Phòng'}` : `, Theo ${unit}`}` : type === 'STORE' ? `✏️ ${ui.storeTitle} Mặc Định Của Mọi Siêu Thị` : `${r ? '✏️ Sửa' : '➕ Thêm'} ${ui.config} Theo ${person ? 'Người' : type === 'TITLE' ? 'Chức Danh' : unit}`);
  set('hacFlowLeftTitle', person ? `1. ${ui.whose} (chọn nhiều)` : type === 'TITLE' ? `1. ${ui.whoseTitle} (chọn nhiều)` : `1. ${side === 'STORE' ? 'Siêu thị' : 'Phòng'} (chọn nhiều)`);
  set('hacFlowRightTitle', `${hacFlowNoLeft(type) ? '' : '2. '}${hacFlowIsLong(type) ? 'Ai duyệt thêm, sau quy trình thường' : ui.who}`);
  set('hacFlowModalMsg', gone.length ? `Đã bỏ khỏi lựa chọn vì không còn dùng: ${gone.join(', ')}. Bấm Lưu để cập nhật.` : '');
  document.getElementById('hacFlowLeftQ').placeholder = person ? '🔍 Tìm mã, họ tên, phòng, chức danh' : type === 'TITLE' ? '🔍 Tìm chức danh' : '🔍 Tìm phòng, siêu thị';
  document.getElementById('hacFlowRightQ').placeholder = '🔍 Tìm mã, họ tên, phòng, chức danh';
  document.getElementById('hacFlowLeftQ').value = '';
  document.getElementById('hacFlowLeftBox').classList.toggle('hidden', hacFlowNoLeft(type));
  document.getElementById('hacFlowScopeBox').classList.toggle('hidden', type !== 'TITLE');
  if (type === 'TITLE') renderHacFlowScope();
  document.getElementById('hacFlowModal').classList.remove('hidden');
  if (!hacFlowNoLeft(type)) renderHacFlowPick('left');
  setHacFlowLevel(0);
}
// Dòng theo chức danh: áp dụng ở mọi đơn vị của khối hay chỉ vài đơn vị.
function renderHacFlowScope() {
  const p = hacFlowPick, d = hacFlowCur().data, store = p.side === 'STORE', all = store ? d.stores : d.depts, unit = store ? 'siêu thị' : 'phòng';
  const radio = (on, label) => `<label class="flex items-center gap-2 font-semibold"><input type="radio" name="hacFlowScope" data-op-change="setHacFlowScope" data-arg0="${on ? 1 : 0}" ${p.onlyScope === on ? 'checked' : ''}>${label}</label>`;
  document.getElementById('hacFlowScopeBox').innerHTML = `<p class="font-bold">Áp dụng ở đâu</p>${radio(false, `Mọi ${unit}`)}${radio(true, `Chỉ những ${unit} được chọn${p.onlyScope ? ` (${p.scope.size})` : ''}`)}${p.onlyScope ? `<div class="max-h-36 overflow-y-auto border rounded p-1">${all.map(x => `<label class="flex items-start gap-2 p-1 hover:bg-gray-50"><input type="checkbox" class="mt-0.5" data-op-change="toggleHacFlowScope" data-arg0="${cspArgLiteral(x)}" ${p.scope.has(x) ? 'checked' : ''}><span>${escapeHtml(x)}</span></label>`).join('')}</div>` : ''}`;
}
function setHacFlowScope(on) { hacFlowPick.onlyScope = Number(on) === 1; renderHacFlowScope(); }
function toggleHacFlowScope(value) { const s = hacFlowPick.scope, v = String(value); if (s.has(v)) s.delete(v); else s.add(v); document.getElementById('hacFlowModalMsg').textContent = ''; const l = document.querySelectorAll('#hacFlowScopeBox input[type=radio]')[1]; if (l) l.nextSibling.textContent = l.nextSibling.textContent.replace(/\(\d+\)/, `(${s.size})`); }
function closeHacFlowRule() { document.getElementById('hacFlowModal').classList.add('hidden'); hacFlowPick = null; }
const hacFlowPickLevel = () => (hacFlowPick.cur === 'HR' ? hacFlowPick.hr : hacFlowPick.levels[hacFlowPick.cur]);
function setHacFlowLevel(i) {
  hacFlowPick.cur = i === 'HR' ? 'HR' : Number(i);
  document.getElementById('hacFlowRightQ').value = '';
  setHacFlowBy(hacFlowPickLevel().by);
}
function addHacFlowLevel() {
  if (hacFlowPick.levels.length >= hacFlowCur().data.maxLevels) { document.getElementById('hacFlowModalMsg').textContent = `⛔ Tối đa ${hacFlowCur().data.maxLevels} ${hacFlowCur().levels}.`; return; }
  hacFlowPick.levels.push(newHacFlowLevel({ titles: [], usernames: [] })); setHacFlowLevel(hacFlowPick.levels.length - 1);
}
function removeHacFlowLevel() { const p = hacFlowPick; p.levels.splice(p.cur, 1); setHacFlowLevel(Math.max(0, p.cur - 1)); }
function setHacFlowBy(by) {
  const lv = hacFlowPickLevel(), kpi = !!hacFlowCur().data.hrPick && hacFlowPick.cur !== 'HR'; if (by === 'NAME' && !lv.paper) by = 'TITLE'; if (by !== 'TITLE') lv.care = false; lv.by = by;
  const show = (id, on) => document.getElementById(id).classList.toggle('hidden', !on); show('hacFlowSignBox', kpi); show('hacFlowByNAME', kpi && lv.paper); show('hacFlowNameBox', by === 'NAME'); show('hacFlowRight', by !== 'NAME');
  document.getElementById('hacFlowSignerName').value = lv.name || ''; document.getElementById('hacFlowSignerTitle').value = lv.title || ''; document.querySelectorAll('input[name=hacFlowSign]').forEach(x => { x.checked = (x.value === '1') === !!lv.paper; });
  ['TITLE', 'USER', 'NAME'].forEach(k => { const b = document.getElementById(`hacFlowBy${k}`), on = k === by; b.classList.toggle('bg-teal-600', on); b.classList.toggle('text-white', on); b.setAttribute('aria-pressed', on); });
  document.getElementById('hacFlowRightQ').classList.toggle('hidden', by !== 'USER');
  const isHr = hacFlowPick.cur === 'HR', sel = document.getElementById('hacFlowHrDept'), now = hacFlowPickLevel().dept; document.getElementById('hacFlowHrDeptBox').classList.toggle('hidden', by !== 'TITLE');
  if (by === 'TITLE') sel.innerHTML = `<option value="">${isHr ? '-- Chọn phòng --' : `Cùng ${hacFlowPick.side === 'STORE' ? 'siêu thị' : 'phòng'} với ${hacFlowCur().target}`}</option>${kpi && !lv.paper ? `<option value="${HAC_FLOW_CARE}" ${lv.care ? 'selected' : ''}>🏬 Các siêu thị nhân viên phụ trách</option>` : ''}${hacFlowCur().data.depts.map(d => `<option value="${escapeHtml(d)}" ${d === now ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('')}`;
  if (by === 'NAME') countHacFlowPick(); else renderHacFlowPick('right');
}
function setHacFlowHrDept(value) {
  const l = hacFlowPickLevel(); l.care = value === HAC_FLOW_CARE; l.dept = l.care ? '' : String(value || '');
  // Chọn siêu thị phụ trách thì chọn sẵn chức danh đứng đầu siêu thị.
  if (l.care && ![...l.titles].some(t => hacFlowCur().data.storeTitles.some(x => hacFlowNorm(x) === hacFlowNorm(t)))) l.titles = new Set(hacFlowCur().data.storeTitles.filter(t => ['giam doc sieu thi', 'cua hang truong'].includes(hacFlowNorm(t))));
  renderHacFlowPick('right');
}
function setHacFlowPaper(on) { const l = hacFlowPickLevel(); l.paper = Number(on) === 1; if (l.paper) l.care = false; setHacFlowBy(l.by); }
function setHacFlowSigner() { const l = hacFlowPickLevel(); l.name = document.getElementById('hacFlowSignerName').value; l.title = document.getElementById('hacFlowSignerTitle').value; document.getElementById('hacFlowModalMsg').textContent = ''; countHacFlowPick(); }
const HAC_FLOW_MAX_SHOW = 200;
// Ai/phòng nào đang nằm ở dòng khác: lưu là chuyển sang dòng này.
function hacFlowElsewhere(value) {
  if (hacFlowPick.type === 'TITLE') { const o = (hacFlowCur().data.config.titleRules || []).find(x => x.id !== hacFlowPick.id && x.side === hacFlowPick.side && x.jobTitles.some(t => hacFlowNorm(t) === hacFlowNorm(value))); return o ? `đã có dòng cho ${o.depts.length ? o.depts.join(', ') : 'mọi đơn vị'}` : ''; }
  const person = hacFlowPick.type === 'PERSON', r = (hacFlowPick.type === 'LONG_DEPT' ? hacFlowCur().data.config.longRules : person ? hacFlowCur().data.config.personRules : hacFlowCur().data.config.deptRules).find(x => x.id !== hacFlowPick.id && (person ? x.people : x.depts).includes(value));
  return r ? `đang do ${[...r.levels[0]?.titles || [], ...(r.levels[0]?.usernames || []).map(u => hacFlowPerson(u).name)].join(', ')} ${hacFlowCur().act} ${hacFlowCur().step.toLowerCase()} 1, lưu sẽ chuyển sang dòng này` : '';
}
function renderHacFlowPick(side) {
  const p = hacFlowPick, left = side === 'left', level = hacFlowPickLevel(), isHr = !left && p.cur === 'HR', person = left ? p.type === 'PERSON' : level.by === 'USER', chosen = left ? p.left : person ? level.users : level.titles;
  const q = hacFlowNorm(document.getElementById(left ? 'hacFlowLeftQ' : 'hacFlowRightQ').value.trim()), store = p.side === 'STORE'; // cột trái chỉ hiện đúng khối của tab đang mở, cộng những gì đã chọn
  let items;
  if (person) items = hacFlowCur().data.people.filter(x => !left || x.store === store || chosen.has(x.username)).map(x => ({ v: x.username, t: [x.code, x.name].filter(Boolean).join(' '), s: [x.jobTitle, x.dept].filter(Boolean).join(', ') }));
  else { // giữ cách viết trong danh mục, không lặp khi chỉ khác hoa thường
    const placed = !left && !!level.dept, base = !left && level.care ? hacFlowCur().data.storeTitles : isHr || placed ? hacFlowCur().data.titles : left && p.type !== 'TITLE' ? (store ? hacFlowCur().data.stores : hacFlowCur().data.depts) : store ? hacFlowCur().data.storeTitles : hacFlowCur().data.titles;
    items = [...chosen, ...base.filter(b => ![...chosen].some(x => hacFlowNorm(x) === hacFlowNorm(b)))].map(t => ({ v: t, t, s: '' }));
    // Đã chọn phòng để lấy người: ghi luôn ai đang giữ chức danh đó trong phòng đã chọn, chức danh có người lên trước.
    if (isHr || placed) { const now = (t) => hacFlowCur().data.people.filter(x => [[x.dept, x.jobTitle], ...(x.more || [])].some(([d, j]) => hacFlowNorm(d) === hacFlowNorm(level.dept) && hacFlowNorm(j) === hacFlowNorm(t))).map(x => x.name); items = items.map(x => ({ ...x, s: now(x.v).join(', ') })).sort((a, b) => !!b.s - !!a.s); }
  }
  const match = items.filter(x => !q || (!left && !person) || hacFlowNorm(`${x.t} ${x.s}`).includes(q)).sort((a, b) => chosen.has(b.v) - chosen.has(a.v)), show = match.slice(0, HAC_FLOW_MAX_SHOW), box = document.getElementById(left ? 'hacFlowLeft' : 'hacFlowRight');
  box.innerHTML = show.map(x => {
    const note = left ? hacFlowElsewhere(x.v) : '';
    return `<label class="flex items-start gap-2 py-1.5 px-1 border-b hover:bg-gray-50"><input type="checkbox" class="w-4 h-4 mt-0.5" data-op-change="toggleHacFlowPick" data-arg0="${side}" data-arg1="${cspArgLiteral(x.v)}" ${chosen.has(x.v) ? 'checked' : ''}><span><b>${escapeHtml(x.t)}</b> <span class="text-gray-600">${escapeHtml(x.s)}</span>${note ? `<br><span class="text-amber-700">${escapeHtml(note)}</span>` : ''}</span></label>`;
  }).join('') + (match.length > show.length ? `<p class="py-2 text-gray-600">Còn ${match.length - show.length} dòng, gõ để tìm.</p>` : '') || '<p class="py-3 text-center text-gray-600">Không tìm thấy.</p>';
  countHacFlowPick();
}
const hacFlowLevelSize = (l) => (l.by === 'NAME' ? Number(!!l.name.trim()) : (l.by === 'USER' ? l.users : l.titles).size);
function countHacFlowPick() {
  const p = hacFlowPick, l = hacFlowPickLevel(), isHr = p.cur === 'HR', many = p.levels.length > 1 && !isHr;
  document.getElementById('hacFlowLevels').innerHTML = p.levels.map((x, i) => `<button type="button" data-op="setHacFlowLevel" data-arg0="${i}" ${i === p.cur ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border font-bold ${i === p.cur ? 'bg-teal-50 border-teal-500 text-teal-800' : 'bg-white text-gray-700'}">${hacFlowCur().step} ${i + 1}${hacFlowLevelSize(x) ? '' : ' <span class="text-red-700">(chưa chọn)</span>'}${x.paper ? ' 🖊️' : ''}</button><span aria-hidden="true">→</span>`).join('')
    + (p.hr ? `<button type="button" data-op="setHacFlowLevel" data-arg0="HR" ${isHr ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border font-bold ${isHr ? 'bg-teal-50 border-teal-500 text-teal-800' : 'bg-white text-gray-700'}">Nhân Sự${hacFlowLevelSize(p.hr) ? ` <span class="font-normal">(${hacFlowLevelSize(p.hr)} ${p.hr.by === 'USER' ? 'người' : 'chức danh'})</span>` : ' <span class="font-normal text-gray-600">(theo quyền)</span>'}</button>` : '<span class="px-3 py-1.5 rounded-full border bg-gray-50 text-gray-700 font-bold">Nhân Sự</span>') + '<button type="button" data-op="addHacFlowLevel" class="px-3 py-1.5 rounded border border-dashed border-teal-500 text-teal-800 font-bold hover:bg-teal-50">➕ Thêm ' + hacFlowCur().step + '</button>';
  document.getElementById('hacFlowRemoveLevel').classList.toggle('hidden', !many); document.getElementById('hacFlowRemoveLevel').textContent = `🗑️ Xoá ${hacFlowCur().step} ${p.cur + 1}`;
  document.getElementById('hacFlowLeftCount').innerHTML = `Đã chọn <b>${p.left.size} ${p.type === 'PERSON' ? 'người' : p.type === 'TITLE' ? 'chức danh' : p.side === 'STORE' ? 'siêu thị' : 'phòng'}</b>`;
  if (isHr) {
    const n = hacFlowLevelSize(l), all = hacFlowCur().data.hrNames;
    document.getElementById('hacFlowRightCount').innerHTML = n ? `Nhân Sự đã chọn <b>${n} ${l.by === 'USER' ? 'người' : 'chức danh'}</b>. Chỉ những người này xác nhận được, không cần cấp thêm quyền KPI. Nhiều người thì một người xác nhận là xong.` : `Chưa chọn ai: mọi người có quyền <b>KPI: Quản Lý</b> hoặc <b>Quản lý Nhân Sự</b> đều xác nhận được (${all.length ? escapeHtml(all.join(', ')) : 'hiện chưa có ai'}).`;
    return;
  }
  if (l.paper || l.care) { document.getElementById('hacFlowRightCount').innerHTML = l.paper ? `${hacFlowCur().step} ${p.cur + 1}: ${l.by === 'NAME' ? `người ký <b>${escapeHtml(l.name || 'chưa nhập tên')}</b>` : `đã chọn <b>${hacFlowLevelSize(l)} ${l.by === 'USER' ? 'người' : 'chức danh'}</b>`}, <b>ký bên ngoài</b>. Những người này không thấy phiếu ở mục chờ đánh giá. Có nhiều người thì chọn tên lúc in.` : `${hacFlowCur().step} ${p.cur + 1} đã chọn <b>${hacFlowLevelSize(l)} chức danh</b>, lấy ở <b>các siêu thị nhân viên phụ trách</b>. Mỗi siêu thị một người đánh giá là được, phải đủ mọi siêu thị mới qua cấp sau. Khai siêu thị ở tab Siêu Thị Phụ Trách.`; return; }
  document.getElementById('hacFlowRightCount').innerHTML = `${hacFlowCur().step} ${p.cur + 1} đã chọn <b>${hacFlowLevelSize(l)} ${l.by === 'USER' ? 'người' : 'chức danh'}</b>. ${l.by === 'USER' ? `Chọn nhiều người thì một người ${hacFlowCur().act} là được.` : `Lấy người giữ chức danh này ${l.dept ? `ở <b>${escapeHtml(l.dept)}</b>` : `trong chính ${p.side === 'STORE' ? 'siêu thị' : 'phòng'} của ${hacFlowCur().target}. Cấp trên ở phòng khác thì đổi ô <b>Lấy người ở</b>`}. Đổi người thì không cần sửa cấu hình.`}`;
}
function toggleHacFlowPick(side, value) {
  const p = hacFlowPick, l = hacFlowPickLevel(), set = side === 'left' ? p.left : l.by === 'USER' ? l.users : l.titles, v = String(value);
  if (set.has(v)) set.delete(v); else set.add(v);
  document.getElementById('hacFlowModalMsg').textContent = '';
  countHacFlowPick();
}
async function saveHacFlowRule(e) {
  e.preventDefault();
  const p = hacFlowPick, left = [...p.left], levels = p.levels.map(l => ({ id: l.id, titles: l.by === 'TITLE' ? [...l.titles] : [], usernames: l.by === 'USER' ? [...l.users] : [], ...(l.by === 'TITLE' && l.dept ? { dept: l.dept } : {}), ...(l.paper ? { paper: true, ...(l.by === 'NAME' ? { signer: { name: l.name, title: l.title } } : {}) } : l.care ? { care: true } : {}) }));
  const ui = p.ui, h = p.hr, hr = h && hacFlowLevelSize(h) ? { dept: h.by === 'TITLE' ? h.dept : '', titles: h.by === 'TITLE' ? [...h.titles] : [], usernames: h.by === 'USER' ? [...h.users] : [] } : null;
  try { const d = await hacFlowApi('/rules', 'POST', { type: p.type, id: p.id, ...(p.type === 'PERSON' ? { people: left } : p.type === 'LONG' ? { side: p.side } : p.type === 'DEPT' || p.type === 'LONG_DEPT' ? { depts: left } : p.type === 'TITLE' ? { side: p.side, jobTitles: left, onlyDepts: p.onlyScope, depts: p.onlyScope ? [...p.scope] : [] } : {}), levels, ...(h ? { hr } : {}) }); if (hacFlowPick === p) closeHacFlowRule(); withHacFlow(ui, () => { showHacFlow(d); setHacFlowMsg(true, ui.saved); ui.changed?.(); }); } catch (err) { if (hacFlowPick === p) document.getElementById('hacFlowModalMsg').textContent = `⛔ ${err.message}`; else withHacFlow(ui, () => setHacFlowMsg(false, `⛔ Chưa lưu được: ${err.message}`)); } // đã đóng hoặc mở hộp thoại khác thì không đụng vào nó
}
async function deleteHacFlowRule(type, id, side) {
  const ui = hacFlowCur();
  if (!confirm(type === 'LONG' ? 'Bỏ cấp duyệt thêm này? Đơn nghỉ dài ngày sẽ theo quy trình thường, kể cả đơn đang chờ.' : type === 'LONG_DEPT' ? 'Xoá dòng này? Đơn nghỉ dài ngày của các đơn vị này sẽ theo dòng chung của khối.' : ui.confirmDelete)) return;
  try { const d = await hacFlowApi('/rules/delete', 'POST', { type, id: Number(id), ...(type === 'LONG' ? { side } : {}) }); withHacFlow(ui, () => { showHacFlow(d); setHacFlowMsg(true, '✅ Đã xoá.'); ui.changed?.(); }); } catch (err) { withHacFlow(ui, () => setHacFlowMsg(false, `⛔ ${err.message}`)); }
}
// Cả phòng chưa có cấu hình thì chọn theo phòng; chỉ vài người (trưởng phòng, giám đốc siêu thị) thì chọn theo người.
function fixHacFlowMissing(i) {
  const g = hacFlowCur().data.missing[Number(i)], side = g.store ? 'STORE' : 'HO', people = g.people.map(p => p.username);
  setHacFlowTab(side);
  if (g.source === 'LONG') { setHacFlowTab('LONG'); openHacFlowRule(g.ruleId ? 'LONG_DEPT' : 'LONG', side, g.ruleId || ''); return setHacFlowLevel(g.gap - 1); }
  if (g.ruleId && !(g.source === 'TITLE' && g.self)) { openHacFlowRule(g.source === 'TITLE' ? 'TITLE' : 'PERSON', side, g.ruleId); if (g.gap) setHacFlowLevel(g.gap === 'HR' ? 'HR' : g.gap - 1); return; } // đang có dòng riêng nhưng người duyệt không còn: sửa đúng dòng đó
  if (g.self || !g.dept) return openHacFlowRule('PERSON', side, null, people);
  const row = hacFlowCur().data.config.deptRules.find(r => r.depts.includes(g.dept));
  // Siêu thị đang theo dòng Tất Cả mà thiếu một bước: dòng riêng thay cả quy trình, nên chép sẵn các bước hiện có rồi mở đúng bước đang trống.
  const copy = !row && g.gap ? hacFlowCur().data.config.storeLevels : null;
  if (g.gap === 'HR' && !row && g.store) { openHacFlowRule('STORE', side, ''); return setHacFlowLevel('HR'); } // siêu thị đang theo dòng mặc định
  openHacFlowRule('DEPT', side, row?.id || null, [g.dept], copy, !row && g.store ? hacFlowCur().data.config.storeHr : null);
  if (g.gap) setHacFlowLevel(g.gap === 'HR' ? 'HR' : g.gap - 1);
  if (!row && g.store) setHacFlowBy('USER');
}

// ----- Kiểm tra -----
async function checkHacFlow() {
  const ui = hacFlowCur(), box = hacFlowEl('CheckResult'), v = hacFlowEl('Check').value.trim(), seq = ++ui.seq;
  if (!v) { box.innerHTML = ''; return; }
  const p = hacFlowCur().data.people.find(x => [x.code, x.name].filter(Boolean).join(' ') === v) || hacFlowCur().data.people.find(x => x.code && hacFlowNorm(x.code) === hacFlowNorm(v));
  if (!p) { box.innerHTML = '<p class="text-red-700">Không tìm thấy nhân viên, vui lòng chọn trong danh sách gợi ý.</p>'; return; }
  let d; const hrPick = ui.data.hrPick; // màn có thể đã tải lại trong lúc chờ
  try { d = await hacFlowApi(`/check?username=${encodeURIComponent(p.username)}`); } catch (err) { if (seq === ui.seq) box.innerHTML = `<p class="text-red-700">⛔ ${escapeHtml(err.message)}</p>`; return; }
  if (seq !== ui.seq) return;
  const bx = (s, t) => `<span class="inline-block border rounded-lg px-3 py-2 bg-white"><span class="block text-gray-600">${escapeHtml(s)}</span><b>${t}</b></span>`;
  box.innerHTML = d.kinds.map(k => `<div class="flex flex-wrap items-center gap-2"><span class="w-36 font-semibold">${escapeHtml(k.label)}</span>${[bx(d.dept, escapeHtml(d.name)), ...k.chain.map(c => bx(c.hr ? `${ui.step} cuối${hrPick ? ': Nhân Sự' : ''}` : `${ui.step} ${c.step}${c.paper ? ', ký bên ngoài' : c.care ? ', siêu thị phụ trách' : ''}`, c.nobody ? '<span class="text-red-700">Nhân Sự (chưa có ai khác có quyền)</span>' : c.names.map(escapeHtml).join(c.care ? '<br>' : '<br>hoặc ')))].join('<span aria-hidden="true">→</span>')}<span aria-hidden="true">→</span>${hacFlowDone}</div>`).join('') + (d.blocked ? `<p class="text-red-700 font-bold">⛔ Nhân viên chưa gửi được phiếu${ui.p === 'hacFlow' ? ': ' : '. '}${escapeHtml(d.blocked)}.</p>` : d.reason ? `<p class="text-amber-700">${escapeHtml(d.reason)}. ${ui.toHr}</p>` : '');
}

// ===== Tải mẫu, nhập file người duyệt theo từng người (v33.74), màn Quy Trình Duyệt của Công & Phép. Màn KPI có bản riêng ở module-kpi-ky.js. =====
let hacPeople = null; // { side, file, busy, rows, items, saved, error }
const HAC_PEOPLE_ACTION = { ADD: ['bg-green-100 text-green-800', 'Thêm'], EDIT: ['bg-amber-100 text-amber-800', 'Sửa'], DELETE: ['bg-red-100 text-red-800', 'Bỏ dòng riêng'], SAME: ['bg-gray-200 text-gray-700', 'Giữ nguyên'], ERROR: ['bg-red-100 text-red-800', 'Lỗi'] };
function exportHacPeople(side) { return downloadFileFromServerGet(`${HAC_FLOW_UI.LEAVE.api}/people/export?side=${side}`, `NguoiDuyetCongPhep_${side === 'STORE' ? 'SieuThi' : 'HO'}.xlsx`); }
async function hacPeopleSend(path, init) { const res = await fetch(`${HAC_FLOW_UI.LEAVE.api}/people/${path}`, { method: 'POST', ...init }); if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); } const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không kết nối được máy chủ'); return d; }
async function onHacPeopleFile(side, evt) {
  const file = evt.target.files[0]; evt.target.value = ''; if (!file) return; const st = hacPeople = { side, file: file.name, busy: true, items: [] }, form = new FormData(); form.append('file', file); drawHacPeople(); document.getElementById('hacPeopleModal').classList.remove('hidden');
  try { const d = await hacPeopleSend(`parse?side=${side}`, { body: form }); st.rows = d.rows; st.items = d.items; } catch (err) { st.error = err.message; }
  st.busy = false; if (hacPeople === st) drawHacPeople();
}
function drawHacPeople() {
  const st = hacPeople, n = (a) => st.items.filter(x => x.action === a).length, todo = n('ADD') + n('EDIT') + n('DELETE'), b = document.getElementById('hacPeopleSave'), chip = (a, t) => `<span class="inline-block px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${HAC_PEOPLE_ACTION[a][0]}">${t}</span>`, rows = st.items.filter(x => x.action !== 'SAME').sort((x, y) => (y.action === 'ERROR') - (x.action === 'ERROR') || x.line - y.line);
  b.textContent = `💾 Lưu ${todo} Thay Đổi`; b.disabled = st.busy || !!st.saved || !todo; b.classList.toggle('opacity-50', b.disabled); b.classList.toggle('hidden', !!st.saved);
  const note = st.saved ? `<p class="mb-2 font-bold text-green-700">✅ Đã lưu ${todo} thay đổi${n('ERROR') ? `, ${n('ERROR')} dòng lỗi chưa lưu. Sửa trong file rồi nhập lại.` : '.'}</p>` : !st.items.length ? '<p class="text-amber-800">File chưa điền người duyệt cho ai.</p>' : n('ERROR') ? '<p class="mb-2 text-amber-800">Dòng lỗi sẽ được bỏ qua, các dòng còn lại vẫn lưu được.</p>' : '';
  const table = rows.length ? `<table class="w-full"><thead><tr class="border-b bg-gray-50 text-left">${['Dòng', 'Nhân Viên', 'Đơn Vị', 'Việc', 'Đang Khai Riêng', 'Sau Khi Nhập'].map(t => `<th class="p-2">${t}</th>`).join('')}</tr></thead><tbody>${rows.map(x => `<tr class="border-b align-top"><td class="p-2">${x.line}</td><td class="p-2 font-bold">${x.person ? escapeHtml(`${x.person.name}${x.person.code ? ` (${x.person.code})` : ''}`) : ''}</td><td class="p-2">${escapeHtml(x.person?.dept || '')}</td><td class="p-2">${chip(x.action, HAC_PEOPLE_ACTION[x.action][1])}</td><td class="p-2">${escapeHtml(x.old || 'chưa khai riêng')}</td><td class="p-2">${x.error ? `<b class="text-red-700">${escapeHtml(x.error)}</b>` : x.action === 'DELETE' ? 'Theo chức danh hoặc theo đơn vị' : escapeHtml(x.next)}</td></tr>`).join('')}</tbody></table>` : '';
  document.getElementById('hacPeopleBody').innerHTML = `<p class="mb-2">File <b>${escapeHtml(st.file)}</b>, ${st.side === 'STORE' ? 'siêu thị' : 'khối văn phòng'}</p>${st.error ? `<p class="text-red-700 font-bold">⛔ ${escapeHtml(st.error)}</p>${st.rows ? '<p class="mt-1">Chưa lưu thay đổi nào. Bấm Lưu để thử lại.</p>' : ''}` : st.busy ? '<p>⏳ Đang xử lý...</p>' : `<div class="flex flex-wrap gap-1 mb-2">${Object.keys(HAC_PEOPLE_ACTION).filter(n).map(a => chip(a, `${HAC_PEOPLE_ACTION[a][1]}: ${n(a)}`)).join(' ')}</div>${note}${table}`}`;
}
async function saveHacPeople() {
  const st = hacPeople, ui = HAC_FLOW_UI.LEAVE; if (!st || st.busy || st.saved) return; st.busy = true; st.error = ''; drawHacPeople(); let data = null;
  try { const d = await hacPeopleSend('import', { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ side: st.side, rows: st.rows }) }); st.items = d.items; st.saved = true; data = d.data; } catch (err) { st.error = err.message; }
  st.busy = false; if (hacPeople === st) drawHacPeople();
  if (data) { ui.ver = (ui.ver || 0) + 1; withHacFlow(ui, () => { if (hacFlowEl('Tabs')) { showHacFlow(data); setHacFlowMsg(true, ui.saved); } }); }
}
function closeHacPeople() { hacPeople = null; document.getElementById('hacPeopleModal').classList.add('hidden'); }
