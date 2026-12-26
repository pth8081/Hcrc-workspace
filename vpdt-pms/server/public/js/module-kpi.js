// public/js/module-kpi.js — Nhân Sự > Đánh Giá KPI (v33.05). Máy chủ: routes/kpiReview.js (/api/kpi-review).
// Trạng thái nằm trong kpr; mỗi lần đổi tab hoặc tải xong thì vẽ lại #kprBody. Ô nhập ghi thẳng vào trạng thái nên vẽ lại không mất chữ đang gõ.
const KPR_GROUPS = [['me', '👤 KPI Cá Nhân'], ['mg', '👥 Quản Lý'], ['cf', '⚙️ Cấu Hình']];
const KPR_PANES = {
  me: [['plan', 'Kế Hoạch & Đánh Giá Tháng'], ['events', 'Nhật Ký Sự Kiện'], ['period', 'KPI 6 Tháng / Năm']],
  mg: [['staff', 'Kế Hoạch & Đánh Giá Tháng Nhân Viên'], ['events', 'Nhật Ký Sự Kiện'], ['direct', 'KPI 6 Tháng: Quản Lý Trực Tiếp'], ['upper', 'KPI 6 Tháng: Quản Lý Cấp Trên']],
  cf: [['forms', 'Mẫu Tiêu Chuẩn'], ['grades', 'Mốc Xếp Loại'], ['who', 'Ai Đánh Giá Ai'], ['open', 'Mở Cho Nhân Viên']]
};
const KPR_BTN = 'px-3 py-1.5 rounded font-bold border border-gray-300 bg-white hover:bg-gray-50 whitespace-nowrap', KPR_GO = 'px-3 py-1.5 rounded font-bold bg-teal-600 text-white hover:bg-teal-700 whitespace-nowrap', KPR_BAD = 'px-3 py-1.5 rounded font-bold border border-red-300 text-red-700 bg-white hover:bg-red-50 whitespace-nowrap', KPR_IN = 'w-full border border-gray-300 rounded px-2 py-1 bg-white';
let kpr = null, kprSeq = 0, kprEvent = null, kprImport = null;

const kprH = (v) => (v === 0 ? '0' : escapeHtml(v));
const kprPct = (v) => (v === null || v === undefined ? '' : `${String(v).replace('.', ',')}%`);
const kprMonthText = (m) => `${m.slice(5)}/${m.slice(0, 4)}`;
const kprAddMonth = (m, n) => { const [y, k] = m.split('-').map(Number), t = y * 12 + k - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const kprEl = (id) => document.getElementById(id);
const kprChip = (color, t) => (t ? `<span class="inline-block px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${{ g: 'bg-green-100 text-green-800', a: 'bg-amber-100 text-amber-800', b: 'bg-blue-100 text-blue-800', r: 'bg-red-100 text-red-800', x: 'bg-gray-200 text-gray-700' }[color]}">${kprH(t)}</span>` : '');
const kprStage = (s, t) => kprChip({ DONE: 'g', LEVEL1: 'a', UPPER: 'a', HR: 'a', PLAN_WAIT: 'a', STUCK: 'r', NONE: 'x' }[s] || 'b', t);
const kprBtn = (op, label, cls = KPR_BTN, args = []) => `<button type="button" data-op="${op}" ${args.map((a, i) => `data-arg${i}="${kprH(a)}"`).join(' ')} class="${cls}">${label}</button>`;
function kprMsg(ok, t) { const el = kprEl('kprMsg'); if (!el) return; el.textContent = t || ''; el.className = `rounded p-2 mb-3 font-semibold empty:hidden ${ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`; }
async function kprApi(path, method = 'GET', body) {
  const res = await fetch(`/api/kpi-review${path}`, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không kết nối được máy chủ'); return d;
}

// ===== Khung tab =====
async function renderKpiReviewModule() {
  const d = new Date(), month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (!kpr || kpr.user !== currentUser.username) kpr = { user: currentUser.username, group: 'me', pane: { me: 'plan', mg: 'staff', cf: 'forms' }, month, evMonth: month, year: d.getFullYear(), part: d.getMonth() < 6 ? 'H1' : 'H2', slipTab: 'plan', filter: '', q: '', data: null, open: null, dirty: false, tabs: null };
  else if (kpr.dirty) return kprDraw();
  kprMsg(true, ''); await kprLoad();
}
const kprPane = () => kpr.pane[kpr.group];
const kprLeave = () => !kpr.dirty || confirm('Bạn chưa lưu phần vừa nhập. Bỏ phần đó?');
function setKprGroup(g) { if (g === kpr.group || !kprLeave()) return; kpr.group = g; kpr.open = null; kprMsg(true, ''); return kprLoad(); }
function setKprPane(p) { if ((p === kprPane() && !kpr.open) || !kprLeave()) return; kpr.pane[kpr.group] = p; kpr.open = null; kprMsg(true, ''); return kprLoad(); }
function setKprMonth(m) { if (!kprLeave()) return kprDraw(); kpr[kprPane() === 'events' ? 'evMonth' : 'month'] = m; kprMsg(true, ''); return kprLoad(); }
function setKprPeriod(key, v) { kpr[key] = key === 'year' ? Number(v) : v; return kprLoad(); }
const kprPath = () => {
  const p = kprPane(); if (kpr.open) return `/reviews/${kpr.open}`; if (p === 'plan') return `/mine?month=${kpr.month}`; if (p === 'staff') return `/staff?month=${kpr.month}`;
  if (p === 'events') return `/events?month=${kpr.evMonth}&scope=${kpr.group === 'me' ? 'me' : 'staff'}`; if (['period', 'direct', 'upper'].includes(p)) return `/period?year=${kpr.year}&part=${kpr.part}&scope=${p === 'period' ? 'me' : p}`; return '/config';
};
// Chỉ nhận kết quả của lượt tải mới nhất.
async function kprLoad() {
  const seq = ++kprSeq; kpr.data = null; kpr.dirty = false; kprDraw();
  try {
    if (!kpr.tabs) { const m = await kprApi(`/mine?month=${kpr.month}`); if (seq !== kprSeq) return; kpr.tabs = { mg: m.manages, cf: m.config }; kpr.evMonth = m.journalMonth; if (m.noProfile && kpr.group === 'me' && (m.manages || m.config)) kpr.group = m.manages ? 'mg' : 'cf'; }
    const d = await kprApi(kprPath()); if (seq !== kprSeq) return; kpr.data = d; kprDraw();
  } catch (err) { if (seq === kprSeq) { kprMsg(false, `⛔ ${err.message}`); kprEl('kprBody').innerHTML = kprBtn('kprLoad', '🔄 Tải Lại'); } }
}
function kprDraw() {
  const groups = KPR_GROUPS.filter(([k]) => k === 'me' || kpr.tabs?.[k]);
  kprEl('kprGroups').innerHTML = groups.map(([k, l]) => `<button type="button" data-op="setKprGroup" data-arg0="${k}" ${k === kpr.group ? 'aria-current="true"' : ''} class="px-4 py-2 rounded font-bold ${k === kpr.group ? 'bg-teal-700 text-white' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'}">${l}</button>`).join('');
  kprEl('kprPanes').innerHTML = KPR_PANES[kpr.group].map(([k, l]) => `<button type="button" data-op="setKprPane" data-arg0="${k}" ${k === kprPane() ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border font-bold ${k === kprPane() ? 'bg-teal-50 border-teal-500 text-teal-800' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}">${l}</button>`).join('');
  const body = kprEl('kprBody'); if (!kpr.data) { body.innerHTML = '<p class="text-gray-500 py-6 text-center">⏳ Đang tải...</p>'; return; }
  if (kpr.data.noProfile) { body.innerHTML = '<p class="text-amber-700 bg-amber-50 border border-amber-200 rounded p-3">ℹ️ Tài khoản của bạn chưa gắn hồ sơ nhân viên nên chưa có phiếu KPI. Vui lòng báo Nhân Sự.</p>'; return; }
  const p = kprPane(); body.innerHTML = kpr.data.review ? kprSlip(kpr.data.review) : p === 'staff' ? kprStaff() : p === 'events' ? (kpr.group === 'me' ? kprMyEvents() : kprGrid()) : ['period', 'direct', 'upper'].includes(p) ? kprPeriod(p) : kprConfig(p);
}
function kprMonthSelect(value) { const d = new Date(), cur = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, list = Array.from({ length: 16 }, (_, i) => kprAddMonth(cur, 1 - i)); if (!list.includes(value)) list.push(value); return `<select data-op-change="setKprMonth" data-arg-value="0" aria-label="Tháng đánh giá" class="border border-gray-300 rounded px-2 py-1.5 bg-white font-bold">${list.map(m => `<option value="${m}" ${m === value ? 'selected' : ''}>Tháng ${kprMonthText(m)}</option>`).join('')}</select>`; }
const kprExcelButtons = () => `${kprBtn('downloadKprTemplate', '⬇️ Tải File Mẫu')}<label class="${KPR_BTN} cursor-pointer">📤 Nhập Từ Excel<input type="file" accept=".xlsx" multiple class="hidden" data-op-change="onKprFiles" data-arg-event="0"></label>`;
function downloadKprTemplate() { return downloadFileFromServerGet(`/api/kpi-review/template?month=${kpr.month}`, `MauKPI_${kpr.month}.xlsx`); }
const kprTable = (head, rows, empty, cols) => `<div class="overflow-x-auto"><table class="w-full min-w-full text-left border-collapse"><thead><tr class="bg-gray-50 border-b-2">${head}</tr></thead><tbody>${rows || `<tr><td colspan="${cols}" class="p-4 text-center text-gray-500">${empty}</td></tr>`}</tbody></table></div>`;
const kprTh = (t, c = '') => `<th class="p-2 font-bold ${c}">${t}</th>`;

// ===== Phiếu tháng =====
function kprSlip(r) {
  const own = r.own, plan = r.plan, tab = kpr.slipTab;
  const back = kpr.open ? kprBtn('closeKprReview', '← Danh Sách') : '', steps = [{ label: 'Kế hoạch', state: plan?.status === 'OK' ? 'DONE' : plan?.status === 'SENT' ? 'NOW' : '' }, { label: 'Tự đánh giá', state: r.status !== 'DRAFT' ? 'DONE' : r.stage === 'SELF' ? 'NOW' : '' }, ...r.steps];
  const tabs = [['plan', '📋 Kế Hoạch Công Việc'], ['score', '⭐ Chấm Điểm'], ['log', '🕘 Lịch Sử & Ý Kiến']];
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${back}${kpr.open ? `<b class="text-sm">Tháng ${kprMonthText(r.month)}</b>` : kprMonthSelect(kpr.month)}${kprStage(r.stage, r.stageText)}</div><div class="flex flex-wrap gap-2">${kpr.open ? '' : kprExcelButtons()}${r.id ? kprBtn('exportKprSlip', '📥 Xuất Excel') + kprBtn('printKprSlip', '🖨️ In Phiếu') : ''}</div></div>
  <div class="border rounded-lg p-3 space-y-3"><div class="grid grid-cols-2 md:grid-cols-4 gap-2">${[['Họ tên', `${r.person.name} (${r.person.code})`], ['Chức danh', r.person.jobTitle], ['Đơn vị', r.person.dept], ['Mẫu phiếu', r.formName]].map(([a, b]) => `<div><span class="block text-gray-500">${a}</span><b class="text-sm">${kprH(b) || '-'}</b></div>`).join('')}</div>
  <div class="flex flex-wrap items-center gap-1">${steps.map(s => `<span title="${kprH(s.names || '')}" class="px-2 py-0.5 rounded-full font-bold ${s.state === 'DONE' ? 'bg-green-100 text-green-800' : s.state === 'NOW' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}">${s.state === 'DONE' ? '✓ ' : ''}${kprH(s.label)}${s.names ? `: ${kprH(s.names)}` : ''}</span>`).join('<span class="text-gray-400">→</span>')}</div></div>
  <div class="flex flex-wrap gap-4 border-b">${tabs.map(([k, l]) => `<button type="button" data-op="setKprSlipTab" data-arg0="${k}" ${k === tab ? 'aria-current="true"' : ''} class="py-2 font-bold border-b-2 ${k === tab ? 'border-teal-600 text-teal-800' : 'border-transparent text-gray-600 hover:text-gray-800'}">${l}</button>`).join('')}</div>
  ${tab === 'plan' ? kprPlan(r) : tab === 'score' ? kprScores(r) : kprLog(r)}`;
}
function setKprSlipTab(t) { kpr.slipTab = t; kprDraw(); }
function kprPlan(r) {
  const edit = r.own && r.status === 'DRAFT', p = r.plan, box = (i, k, area) => (edit ? (area ? `<textarea rows="2" data-op-input="setKprTask" data-arg0="${i}" data-arg1="${k}" data-arg-value="2" aria-label="${k}" class="${KPR_IN}">${kprH(r.tasks[i][k])}</textarea>` : `<input type="${k === 'due' ? 'date' : 'text'}" value="${kprH(r.tasks[i][k])}" data-op-input="setKprTask" data-arg0="${i}" data-arg1="${k}" data-arg-value="2" aria-label="${k}" class="${KPR_IN}">`) : `<span class="whitespace-pre-line">${kprH(k === 'due' ? formatDateVN(r.tasks[i].due) : r.tasks[i][k])}</span>`);
  const note = !p ? (r.status === 'DRAFT' ? 'Kế hoạch chưa gửi duyệt.' : '') : p.status === 'OK' ? `✅ ${p.name} đã duyệt kế hoạch lúc ${p.at}${p.late ? ', cùng lúc chấm điểm' : ''}.` : p.status === 'SENT' ? `⏳ Kế hoạch đã gửi lúc ${p.at}, đang chờ quản lý duyệt.` : p.status === 'RETURN' ? `↩️ ${p.name} trả lại kế hoạch: ${p.comment}` : '✏️ Kế hoạch đã sửa sau khi được duyệt, cần gửi duyệt lại.';
  return `${note ? `<p class="rounded border p-2 ${p?.status === 'OK' ? 'bg-green-50 border-green-200 text-green-800' : 'bg-amber-50 border-amber-200 text-amber-800'}">${kprH(note)}</p>` : ''}
  ${kprTable(kprTh('TT') + kprTh('Công Việc', 'min-w-[170px]') + kprTh('Kết Quả Đầu Ra Yêu Cầu', 'min-w-[220px]') + kprTh('Thời Hạn') + kprTh('Mô Tả Thời Hạn', 'min-w-[110px]') + kprTh('Tình Trạng, Kết Quả', 'min-w-[200px]') + (edit ? kprTh('') : ''), r.tasks.map((t, i) => `<tr class="border-b align-top"><td class="p-2">${i + 1}</td><td class="p-2">${box(i, 'title', true)}</td><td class="p-2">${box(i, 'output', true)}</td><td class="p-2">${box(i, 'due')}</td><td class="p-2">${box(i, 'dueNote')}</td><td class="p-2">${box(i, 'result', true)}</td>${edit ? `<td class="p-2"><button type="button" data-op="removeKprTask" data-arg0="${i}" aria-label="Xoá công việc ${i + 1}" class="text-red-600 hover:text-red-800">🗑️</button></td>` : ''}</tr>`).join(''), edit ? 'Bấm Thêm Công Việc để bắt đầu lập kế hoạch' : 'Chưa có công việc nào', 7)}
  <div class="flex flex-wrap justify-between gap-2"><div class="flex flex-wrap gap-2">${edit ? kprBtn('addKprTask', '➕ Thêm Công Việc') + kprBtn('copyKprPrevious', '📋 Chép Từ Tháng Trước') : ''}</div><div class="flex flex-wrap gap-2">${edit ? kprBtn('saveKprMine', '💾 Lưu Nháp') + (['OK', 'SENT'].includes(p?.status) ? '' : kprBtn('saveKprMine', '📨 Gửi Duyệt Kế Hoạch', KPR_GO, ['/plan'])) : ''}${r.canDecidePlan ? kprBtn('decideKprPlan', '↩️ Trả Lại', KPR_BAD, ['false']) + kprBtn('decideKprPlan', '✅ Duyệt Kế Hoạch', KPR_GO, ['true']) : ''}</div></div>`;
}
function kprScores(r) {
  const self = r.own && r.status === 'DRAFT', mgr = !!r.turn?.needScore, j = r.journal, has = j.events.length > 0;
  const box = (c, k) => `<input type="number" min="0" max="${c.weight}" step="0.1" value="${kprH(c[k] ?? '')}" data-op-input="setKprScore" data-arg0="${c.id}" data-arg1="${k}" data-arg-value="2" aria-label="Điểm ${kprH(c.name)}" class="w-20 border border-gray-300 rounded px-2 py-1 text-right font-bold">`, note = (c, k) => `<input type="text" value="${kprH(c[k])}" data-op-input="setKprScore" data-arg0="${c.id}" data-arg1="${k}" data-arg-value="2" aria-label="Ghi chú ${kprH(c.name)}" class="${KPR_IN}">`;
  const rows = r.criteria.map((c, i) => { const e = j.rows[i], t = [e.minus ? `<b class="text-red-700">−${kprPct(e.minus)}</b>` : '', e.plus ? `<b class="text-green-700">+${kprPct(e.plus)}</b>` : ''].filter(Boolean).join(' '); return `<tr class="border-b align-top"><td class="p-2 font-bold">${i + 1}. ${kprH(c.name)}</td><td class="p-2 text-center">${kprPct(c.weight)}</td><td class="p-2 text-center">${self ? box(c, 'self') : kprPct(c.self)}</td><td class="p-2">${self ? note(c, 'selfNote') : kprH(c.selfNote)}</td><td class="p-2 text-center">${t || '<span class="text-gray-400">0</span>'}</td><td class="p-2 text-center">${mgr ? box(c, 'mgr') : kprPct(c.mgr)}</td><td class="p-2">${mgr ? note(c, 'mgrNote') : kprH(c.mgrNote)}</td></tr>`; }).join('');
  const events = has ? `<div class="border border-amber-200 bg-amber-50 rounded p-3 space-y-1"><b>📒 Nhật ký sự kiện trong kỳ</b>${j.events.map(e => `<div>${formatDateVN(e.date)} · <b class="${e.sign < 0 ? 'text-red-700' : 'text-green-700'}">${kprH(e.code)} ${e.sign < 0 ? '−' : '+'}${kprPct(e.percent)}</b> · ${kprH(e.note)} <span class="text-gray-500">(${kprH(e.byName)} ghi)</span></div>`).join('')}${j.overflow ? `<div class="text-red-800 font-bold">Phần trừ vượt điểm chuẩn ${kprPct(j.overflow)} sẽ trừ thẳng vào tổng điểm.</div>` : ''}</div>` : '';
  const last = r.turn && !r.turn.needScore ? `<div class="flex flex-wrap items-center gap-2"><label class="font-bold" for="kprFinal">Tổng điểm sau khi bạn xem</label><input id="kprFinal" type="number" min="0" max="100" step="0.1" value="${kprH(r.finalScore)}" class="w-24 border border-gray-300 rounded px-2 py-1 text-right font-bold"><span class="text-gray-500">Đổi điểm thì phải ghi nhận xét.</span></div>` : '';
  return `${events}${kprTable(kprTh('Tiêu Chuẩn', 'min-w-[200px]') + kprTh('Điểm Chuẩn', 'text-center') + kprTh('Tự Đánh Giá', 'text-center') + kprTh('Ghi Chú Nhân Viên', 'min-w-[140px]') + kprTh('Theo Nhật Ký', 'text-center') + kprTh('Quản Lý', 'text-center') + kprTh('Ghi Chú Quản Lý', 'min-w-[140px]'), `${rows}<tr id="kprTotals" class="bg-teal-50 font-bold">${kprTotals(r)}</tr>`, '', 7)}
  ${r.finalScore !== null && r.finalScore !== undefined ? `<p class="text-sm">Điểm cuối: <b class="text-base">${kprPct(r.finalScore)}</b> ${r.finalGrade ? kprChip('g', `Loại ${r.finalGrade}`) : ''}</p>` : ''}
  ${last}${r.turn ? `<label class="block font-bold">Nhận xét<textarea id="kprComment" rows="2" class="${KPR_IN} mt-1 font-normal"></textarea></label>` : ''}
  <div class="flex flex-wrap justify-end gap-2">${mgr ? kprBtn('fillKprByJournal', '📒 Lấy Điểm Theo Nhật Ký') + kprBtn('saveKprScore', '💾 Lưu Tạm') : ''}${self ? kprBtn('saveKprMine', '💾 Lưu Nháp') + kprBtn('saveKprMine', '📨 Gửi Quản Lý Đánh Giá', KPR_GO, ['/submit']) : ''}${r.canRecall ? kprBtn('saveKprMine', '↩️ Rút Lại Để Sửa', KPR_BTN, ['/recall']) : ''}${r.canReturn ? kprBtn('returnKprReview', '↩️ Trả Lại Nhân Viên', KPR_BAD) : ''}${r.turn ? kprBtn('approveKprReview', '✅ Hoàn Tất Đánh Giá', KPR_GO) : ''}</div>`;
}
const kprSum = (r, k) => (r.criteria.every(c => c[k] !== null && c[k] !== undefined && c[k] !== '') ? Math.round(r.criteria.reduce((s, c) => s + Number(c[k]), 0) * 10) / 10 : null);
const kprTotals = (r) => { const m = kprSum(r, 'mgr'), over = r.scoredBy ? r.overflow || 0 : r.journal.overflow, net = m === null ? null : Math.round(Math.max(0, m - over) * 10) / 10; return `<td class="p-2">Tổng điểm KPI</td><td class="p-2 text-center">100%</td><td class="p-2 text-center text-sm">${kprPct(kprSum(r, 'self')) || '-'}</td><td></td><td class="p-2 text-center">${over ? `−${kprPct(over)}` : ''}</td><td class="p-2 text-center text-sm">${kprPct(net) || '-'}</td><td></td>`; };
const KPR_ACTION = { SUBMIT: 'Gửi đánh giá', RECALL: 'Rút lại', APPROVE: 'Đánh giá xong', RETURN: 'Trả lại', IMPORT: 'Nhập từ Excel', PLAN_SEND: 'Gửi duyệt kế hoạch', PLAN_OK: 'Duyệt kế hoạch', PLAN_RETURN: 'Trả lại kế hoạch' };
function kprLog(r) {
  return `${kprTable(kprTh('Thời Gian') + kprTh('Người Thực Hiện') + kprTh('Việc') + kprTh('Điểm', 'text-center') + kprTh('Nhận Xét'), [...(r.log || [])].reverse().map(l => `<tr class="border-b"><td class="p-2 whitespace-nowrap">${kprH(l.at)}</td><td class="p-2 font-bold">${kprH(l.name)}</td><td class="p-2">${KPR_ACTION[l.action] || kprH(l.action)}</td><td class="p-2 text-center">${kprPct(l.score)}</td><td class="p-2 whitespace-pre-line">${kprH(l.comment)}</td></tr>`).join(''), 'Chưa có thao tác nào', 5)}
  <div class="border rounded p-3"><b>Ý kiến của nhân viên về kết quả đánh giá</b>${r.canOpinion ? `<textarea id="kprOpinion" rows="3" aria-label="Ý kiến của nhân viên" class="${KPR_IN} mt-2">${kprH(r.opinion)}</textarea><div class="text-right mt-2">${kprBtn('saveKprOpinion', '💾 Lưu Ý Kiến', KPR_GO)}</div>` : `<p class="mt-2 whitespace-pre-line">${kprH(r.opinion) || (r.own ? 'Ghi được sau khi quản lý chấm điểm xong.' : 'Chưa có.')}</p>`}</div>`;
}
function setKprTask(i, key, value) { kpr.data.review.tasks[Number(i)][key] = value; kpr.dirty = true; }
function setKprScore(id, key, value) { const r = kpr.data.review; r.criteria.find(c => c.id === String(id))[key] = value; kpr.dirty = true; if (!key.endsWith('Note')) kprEl('kprTotals').innerHTML = kprTotals(r); }
function addKprTask() { kpr.data.review.tasks.push({ title: '', output: '', due: '', dueNote: '', result: '' }); kpr.dirty = true; kprDraw(); }
function removeKprTask(i) { const t = kpr.data.review.tasks[Number(i)]; if ((t.title || t.output || t.result) && !confirm(`Xoá công việc "${t.title || Number(i) + 1}"?`)) return; kpr.data.review.tasks.splice(Number(i), 1); kpr.dirty = true; kprDraw(); }
async function copyKprPrevious() { const r = kpr.data.review; try { const d = await kprApi(`/mine/previous?month=${kpr.month}`); if (kpr.data?.review !== r) return; r.tasks.push(...d.tasks); kpr.dirty = true; kprDraw(); kprMsg(true, `✅ Đã chép ${d.tasks.length} công việc từ tháng ${kprMonthText(d.month)}. Bấm Lưu Nháp để giữ lại.`); } catch (err) { kprMsg(false, `⛔ ${err.message}`); } }
function fillKprByJournal() { const r = kpr.data.review; r.criteria.forEach((c, i) => { c.mgr = r.journal.rows[i].suggest; }); kpr.dirty = true; kprDraw(); }
// Gửi thay đổi của phiếu đang mở; người dùng đã sang màn khác trong lúc chờ thì không vẽ đè.
async function kprSave(path, method, body, ok) {
  const at = kpr, data = kpr.data; kprMsg(true, '');
  try { const d = await kprApi(path, method, body); if (at !== kpr || kpr.data !== data) return false; kpr.data = { ...data, review: d.review }; kpr.dirty = false; kprDraw(); kprMsg(true, `✅ ${ok}`); return true; } catch (err) { if (kpr.data === data) kprMsg(false, `⛔ ${err.message}`); return false; }
}
function saveKprMine(action) {
  const r = kpr.data.review, body = { month: r.month, rev: r.rev, tasks: r.tasks, criteria: r.criteria };
  if (action === '/submit' && !confirm('Gửi phiếu cho quản lý đánh giá? Sau khi gửi bạn không sửa được, trừ khi rút lại hoặc được trả lại.')) return;
  return kprSave(`/mine${action || ''}`, action ? 'POST' : 'PUT', body, { '/plan': 'Đã gửi kế hoạch cho quản lý duyệt.', '/submit': 'Đã gửi phiếu cho quản lý đánh giá.', '/recall': 'Đã rút lại phiếu để sửa.' }[action] || 'Đã lưu nháp.');
}
function saveKprOpinion() { return kprSave('/mine/opinion', 'POST', { month: kpr.data.review.month, rev: kpr.data.review.rev, opinion: kprEl('kprOpinion').value }, 'Đã lưu ý kiến.'); }
function decideKprPlan(ok) { const r = kpr.data.review, yes = String(ok) === 'true', reason = yes ? '' : prompt('Lý do trả lại kế hoạch:'); if (!yes && !reason?.trim()) return; return kprSave(`/reviews/${r.id}/plan`, 'POST', { rev: r.rev, ok: yes, reason }, yes ? 'Đã duyệt kế hoạch.' : 'Đã trả lại kế hoạch.'); }
function saveKprScore() { return kprSave(`/reviews/${kpr.data.review.id}/score`, 'PUT', { rev: kpr.data.review.rev, criteria: kpr.data.review.criteria }, 'Đã lưu tạm điểm.'); }
function approveKprReview() { const r = kpr.data.review, body = { rev: r.rev, comment: kprEl('kprComment').value, ...(r.turn.needScore ? { criteria: r.criteria } : { score: kprEl('kprFinal').value }) }; if (!confirm('Hoàn tất đánh giá phiếu này?')) return; return kprSave(`/reviews/${r.id}/approve`, 'POST', body, 'Đã đánh giá xong.'); }
function returnKprReview() { const r = kpr.data.review, reason = prompt('Lý do trả lại phiếu:'); if (!reason?.trim()) return; return kprSave(`/reviews/${r.id}/return`, 'POST', { rev: r.rev, reason }, 'Đã trả lại phiếu cho nhân viên.'); }
function exportKprSlip() { const r = kpr.data.review; return downloadFileFromServerGet(`/api/kpi-review/reviews/${r.id}/export`, `KPI_${r.person.code}_${r.month}.xlsx`); }
function printKprSlip() {
  const r = kpr.data.review, td = (v, c = '') => `<td class="${c}">${kprH(v)}</td>`, th = (v) => `<th>${v}</th>`;
  kprEl('viewModalTitle').innerText = `🎯 Phiếu KPI — ${r.person.name}`; kprEl('viewModalSub').innerText = `Tháng ${kprMonthText(r.month)}`; kprEl('viewModalFooterInfo').innerText = r.stageText;
  kprEl('viewModalContent').innerHTML = `<div class="approval-slip"><div class="as-content space-y-3"><div class="as-header"><div class="as-title">BẢN KẾ HOẠCH VÀ ĐÁNH GIÁ THỰC HIỆN CÔNG VIỆC</div><div>Tháng ${kprMonthText(r.month)}</div></div><div class="grid grid-cols-2 gap-1"><div>Họ tên: <b>${kprH(r.person.name)}</b> (${kprH(r.person.code)})</div><div>Đơn vị: <b>${kprH(r.person.dept)}</b></div><div>Chức danh: <b>${kprH(r.person.jobTitle)}</b></div><div>Kế hoạch: ${r.plan?.status === 'OK' ? `${kprH(r.plan.name)} duyệt lúc ${kprH(r.plan.at)}` : 'chưa duyệt'}</div></div>
  <table class="as-items-table"><thead><tr>${['TT', 'Công việc', 'Kết quả đầu ra yêu cầu', 'Thời hạn', 'Tình trạng, kết quả'].map(th).join('')}</tr></thead><tbody>${r.tasks.map((t, i) => `<tr>${td(i + 1)}${td(t.title, 'whitespace-pre-line')}${td(t.output, 'whitespace-pre-line')}${td([t.due && formatDateVN(t.due), t.dueNote].filter(Boolean).join(', '))}${td(t.result, 'whitespace-pre-line')}</tr>`).join('')}</tbody></table>
  <table class="as-items-table"><thead><tr>${['Tiêu chuẩn', 'Điểm chuẩn', 'Tự đánh giá', 'Ghi chú', 'Quản lý', 'Ghi chú'].map(th).join('')}</tr></thead><tbody>${r.criteria.map((c, i) => `<tr>${td(`${i + 1}. ${c.name}`)}${td(kprPct(c.weight), 'text-center')}${td(kprPct(c.self), 'text-center')}${td(c.selfNote)}${td(kprPct(c.mgr), 'text-center')}${td(c.mgrNote)}</tr>`).join('')}<tr class="font-bold">${td('Tổng điểm KPI')}${td('100%', 'text-center')}${td(kprPct(r.selfTotal), 'text-center')}${td('')}${td(kprPct(r.finalScore ?? r.mgrTotal), 'text-center')}${td(r.finalGrade ? `Xếp loại ${r.finalGrade}` : '')}</tr></tbody></table>
  ${r.journal.events.length ? `<div><b>Nhật ký sự kiện:</b> ${r.journal.events.map(e => `${formatDateVN(e.date)} ${kprH(e.code)}${e.sign < 0 ? '-' : '+'}${kprPct(e.percent)}: ${kprH(e.note)}`).join('; ')}</div>` : ''}<div><b>Ý kiến của nhân viên:</b> ${kprH(r.opinion)}</div><div><b>Quá trình đánh giá:</b>${(r.log || []).filter(l => ['PLAN_OK', 'SUBMIT', 'APPROVE'].includes(l.action)).map(l => `<div>${kprH(l.at)} · ${kprH(l.name)} · ${KPR_ACTION[l.action]}${l.score !== undefined && l.score !== null ? ` ${kprPct(l.score)}` : ''}${l.comment ? ` · ${kprH(l.comment)}` : ''}</div>`).join('')}</div></div></div>`;
  kprEl('viewDocModal').classList.remove('hidden');
}

// ===== Danh sách nhân viên =====
function kprStaff() {
  const all = kpr.data.rows, q = kpr.q.toLowerCase(), stages = [...new Map(all.map(r => [r.stage, r.stageText]))], rows = all.filter(r => (!kpr.filter || (kpr.filter === 'MY' ? r.myTurn : r.stage === kpr.filter)) && (!q || `${r.code} ${r.name} ${r.dept} ${r.jobTitle}`.toLowerCase().includes(q)));
  const stat = [['Tổng nhân viên', all.length], ['Chưa lập kế hoạch', all.filter(r => r.stage === 'NONE').length], ['Chờ bạn xử lý', all.filter(r => r.myTurn).length, 'text-amber-700'], ['Hoàn tất', all.filter(r => r.stage === 'DONE').length, 'text-green-700']];
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${kprMonthSelect(kpr.month)}<select data-op-change="setKprFilter" data-arg0="filter" data-arg-value="1" aria-label="Lọc trạng thái" class="border border-gray-300 rounded px-2 py-1.5 bg-white"><option value="">Tất cả trạng thái</option><option value="MY" ${kpr.filter === 'MY' ? 'selected' : ''}>Chờ bạn xử lý</option>${stages.map(([k, l]) => `<option value="${k}" ${k === kpr.filter ? 'selected' : ''}>${kprH(l)}</option>`).join('')}</select><input type="search" value="${kprH(kpr.q)}" data-op-change="setKprFilter" data-arg0="q" data-arg-value="1" placeholder="Tìm mã, tên, phòng" aria-label="Tìm nhân viên" class="border border-gray-300 rounded px-2 py-1.5"></div><div class="flex flex-wrap gap-2">${kprExcelButtons()}${kprBtn('exportKprStaff', '📥 Xuất Excel')}</div></div>
  <div class="grid grid-cols-2 md:grid-cols-4 gap-2">${stat.map(([l, n, c = '']) => `<div class="border rounded p-3"><span class="text-gray-600">${l}</span><b class="block text-xl ${c}">${n}</b></div>`).join('')}</div>
  ${kprTable(['Mã NV', 'Họ Tên', 'Chức Danh', 'Đơn Vị'].map(t => kprTh(t)).join('') + ['Công Việc', 'Tự Đánh Giá', 'Điểm Cuối', 'Xếp Loại'].map(t => kprTh(t, 'text-center')).join('') + kprTh('Trạng Thái') + kprTh('Đang Chờ') + kprTh(''), rows.map(r => `<tr class="border-b"><td class="p-2">${kprH(r.code)}</td><td class="p-2 font-bold">${kprH(r.name)}</td><td class="p-2">${kprH(r.jobTitle)}</td><td class="p-2">${kprH(r.dept)}</td><td class="p-2 text-center">${r.tasks || ''}</td><td class="p-2 text-center">${kprPct(r.selfTotal)}</td><td class="p-2 text-center font-bold">${kprPct(r.score)}</td><td class="p-2 text-center">${kprChip('g', r.grade)}</td><td class="p-2">${kprStage(r.stage, r.stageText)}</td><td class="p-2">${kprH(r.waitingFor)}</td><td class="p-2 text-right">${r.id ? kprBtn('openKprReview', r.myTurn ? (r.stage === 'PLAN_WAIT' ? 'Duyệt Kế Hoạch' : 'Đánh Giá') : 'Xem', r.myTurn ? KPR_GO : KPR_BTN, [r.id, r.stage === 'PLAN_WAIT' ? 'plan' : 'score']) : ''}</td></tr>`).join(''), all.length ? 'Không có nhân viên nào khớp bộ lọc' : 'Chưa có nhân viên nào thuộc quyền đánh giá của bạn', 11)}`;
}
function setKprFilter(k, v) { kpr[k] = v; kprDraw(); }
function exportKprStaff() { return downloadFileFromServerGet(`/api/kpi-review/staff?month=${kpr.month}&format=xlsx`, `KPI_${kpr.month}.xlsx`); }
function openKprReview(id, tab) { kpr.open = Number(id); kpr.slipTab = tab; return kprLoad(); }
function closeKprReview() { if (!kprLeave()) return; kpr.open = null; kprMsg(true, ''); return kprLoad(); }

// ===== Nhật ký sự kiện =====
const kprEventRange = () => { const d = kpr.data.days; return `Kỳ từ ${formatDateVN(d[0])} đến ${formatDateVN(d.at(-1))}`; };
const kprSigned = (e) => `<b class="${e.sign < 0 ? 'text-red-700' : 'text-green-700'}">${e.sign < 0 ? '−' : '+'}${kprPct(e.percent)}</b>`;
const kprSumOf = (list, sign) => Math.round(list.filter(e => e.sign === sign).reduce((s, e) => s + e.percent, 0) * 10) / 10;
function kprMyEvents() {
  const d = kpr.data, minus = kprSumOf(d.events, -1), plus = kprSumOf(d.events, 1);
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${kprMonthSelect(kpr.evMonth)}<span class="text-gray-600">${kprEventRange()}</span></div>${kprBtn('openKprOwnSlip', '⭐ Xem Phiếu KPI Tháng Này')}</div>
  <div class="grid grid-cols-3 gap-2">${[['Số sự kiện', d.events.length, ''], ['Tổng trừ', minus ? `−${kprPct(minus)}` : '0%', 'text-red-700'], ['Tổng cộng thêm', plus ? `+${kprPct(plus)}` : '0%', 'text-green-700']].map(([l, n, c]) => `<div class="border rounded p-3"><span class="text-gray-600">${l}</span><b class="block text-xl ${c}">${n}</b></div>`).join('')}</div>
  ${kprTable(['Ngày', 'Mã'].map(t => kprTh(t)).join('') + kprTh('Nội Dung', 'min-w-[240px]') + kprTh('Trừ / Cộng', 'text-center') + kprTh('Nguyên Nhân', 'min-w-[200px]') + kprTh('Tính Vào Tiêu Chuẩn', 'min-w-[160px]') + kprTh('Người Ghi'), d.events.map(e => `<tr class="border-b align-top"><td class="p-2 whitespace-nowrap">${formatDateVN(e.date)}</td><td class="p-2">${kprChip(e.sign < 0 ? 'r' : 'g', e.code)}</td><td class="p-2">${kprH(e.name)}</td><td class="p-2 text-center">${kprSigned(e)}</td><td class="p-2">${kprH(e.note)}</td><td class="p-2">${e.group}. ${kprH(d.groups[e.group - 1])}</td><td class="p-2"><b>${kprH(e.byName)}</b><span class="block text-gray-500">${kprH(e.at)}</span></td></tr>`).join(''), 'Không có sự kiện nào trong kỳ này', 7)}`;
}
function openKprOwnSlip() { kpr.month = kpr.evMonth; kpr.pane.me = 'plan'; kpr.slipTab = 'score'; return kprLoad(); }
function kprGrid() {
  const d = kpr.data, by = new Map(); d.events.forEach(e => { const k = `${e.employeeCode}|${e.date}`; if (!by.has(k)) by.set(k, []); by.get(k).push(e); });
  const first = d.days.filter(x => !x.startsWith(kpr.evMonth)).length, wk = (x) => [0, 6].includes(new Date(`${x}T00:00:00`).getDay());
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${kprMonthSelect(kpr.evMonth)}<span class="text-gray-600">${kprEventRange()}. Bấm vào ô ngày của nhân viên để ghi mã sự kiện.</span></div>${kprBtn('exportKprEvents', '📥 Xuất Excel')}</div>
  <div class="overflow-x-auto"><table class="border-collapse w-full"><thead><tr class="bg-gray-50"><th rowspan="2" class="border p-1 text-left min-w-[150px] sticky left-0 bg-gray-50">Họ Tên</th><th colspan="${first}" class="border p-1">${kprMonthText(kprAddMonth(kpr.evMonth, -1))}</th><th colspan="${d.days.length - first}" class="border p-1">${kprMonthText(kpr.evMonth)}</th><th rowspan="2" class="border p-1">Trừ</th><th rowspan="2" class="border p-1">Cộng</th></tr><tr class="bg-gray-50">${d.days.map(x => `<th class="border p-0.5 w-8 ${wk(x) ? 'text-red-600' : ''}">${Number(x.slice(8))}</th>`).join('')}</tr></thead>
  <tbody>${d.people.map(p => { const own = d.events.filter(e => e.employeeCode === p.code), a = kprSumOf(own, -1), b = kprSumOf(own, 1); return `<tr><td class="border p-1 sticky left-0 bg-white"><b>${kprH(p.name)}</b>${p.locked ? ' <span title="Quản lý đã chấm phiếu tháng này, nhật ký đã khoá">🔒</span>' : ''}<span class="block text-gray-500">${kprH(p.code)} · ${kprH(p.jobTitle)}</span></td>${d.days.map(x => { const l = by.get(`${p.code}|${x}`) || [], future = x > d.today; return `<td class="border p-0 text-center align-middle ${wk(x) ? 'bg-gray-50' : ''}">${future ? '' : `<button type="button" data-op="openKprEvent" data-arg0="${kprH(p.code)}" data-arg1="${x}" aria-label="${kprH(p.name)} ngày ${formatDateVN(x)}" class="w-full min-w-[2rem] h-10 font-bold hover:bg-teal-50 ${l.length ? (l.some(e => e.sign < 0) ? 'text-red-700 bg-red-50' : 'text-green-700 bg-green-50') : ''}">${l.map(e => kprH(e.code)).join('<br>')}</button>`}</td>`; }).join('')}<td class="border p-1 text-center font-bold text-red-700">${a ? `−${kprPct(a)}` : ''}</td><td class="border p-1 text-center font-bold text-green-700">${b ? `+${kprPct(b)}` : ''}</td></tr>`; }).join('') || `<tr><td colspan="${d.days.length + 3}" class="border p-4 text-center text-gray-500">Chưa có nhân viên nào thuộc quyền đánh giá của bạn</td></tr>`}</tbody></table></div>`;
}
function exportKprEvents() { return downloadFileFromServerGet(`/api/kpi-review/events/export?month=${kpr.evMonth}`, `NKSK_${kpr.evMonth}.xlsx`); }
function openKprEvent(code, date) { kprEvent = { code: String(code), date, pick: '', percent: '', note: '' }; kprEl('kprEventMsg').textContent = ''; drawKprEvent(); kprEl('kprEventModal').classList.remove('hidden'); }
function closeKprEvent() { kprEvent = null; kprEl('kprEventModal').classList.add('hidden'); }
function drawKprEvent() {
  const s = kprEvent, d = kpr.data, p = d.people.find(x => x.code === s.code), list = d.events.filter(e => e.employeeCode === s.code && e.date === s.date), c = d.codes.find(x => x.code === s.pick);
  kprEl('kprEventTitle').textContent = `📒 ${p.name} — ngày ${formatDateVN(s.date)}`; kprEl('kprEventSave').classList.toggle('hidden', p.locked);
  const item = (x) => `<label class="flex items-start gap-2 p-1.5 rounded cursor-pointer ${x.code === s.pick ? 'bg-teal-50' : 'hover:bg-gray-50'}"><input type="radio" name="kprCode" ${x.code === s.pick ? 'checked' : ''} data-op-change="setKprEvent" data-arg0="pick" data-arg1="${x.code}" class="mt-0.5"><b class="w-11 shrink-0 ${x.sign < 0 ? 'text-red-700' : 'text-green-700'}">${x.code}</b><span class="flex-1">${kprH(x.name)}</span><span class="whitespace-nowrap font-bold ${x.sign < 0 ? 'text-red-700' : 'text-green-700'}">${x.sign < 0 ? 'Trừ' : 'Cộng'} ${x.min}–${x.max}%</span></label>`;
  kprEl('kprEventBody').innerHTML = `${list.length ? `<div class="border rounded p-2 space-y-1"><b>Đã ghi trong ngày</b>${list.map(e => `<div class="flex items-start justify-between gap-2"><span>${kprChip(e.sign < 0 ? 'r' : 'g', e.code)} ${kprSigned(e)} · ${kprH(e.note)} <span class="text-gray-500">(${kprH(e.byName)}, ${kprH(e.at)})</span></span>${e.canDelete ? `<button type="button" data-op="deleteKprEvent" data-arg0="${e.id}" class="text-red-700 font-bold">Xoá</button>` : ''}</div>`).join('')}</div>` : ''}
  ${p.locked ? '<p class="text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">🔒 Quản lý đã chấm phiếu KPI kỳ này nên nhật ký đã khoá. Muốn sửa thì trả lại phiếu trước.</p>' : `${d.groups.map((g, i) => `<fieldset class="border rounded p-2"><legend class="px-1 font-bold">${'ABCDE'[i]}. ${kprH(g)}</legend>${d.codes.filter(x => x.group === i + 1).map(item).join('')}</fieldset>`).join('')}
  <div class="grid grid-cols-1 md:grid-cols-4 gap-3 sticky bottom-0 bg-white pt-2 border-t"><label class="font-bold">Tỷ lệ (%)<input type="number" step="0.1" ${c ? `min="${c.min}" max="${c.max}"` : ''} value="${kprH(s.percent)}" required data-op-input="setKprEvent" data-arg0="percent" data-arg-value="1" class="${KPR_IN} mt-1 font-normal"></label><label class="font-bold md:col-span-3">Nguyên nhân<input type="text" maxlength="1000" value="${kprH(s.note)}" required data-op-input="setKprEvent" data-arg0="note" data-arg-value="1" class="${KPR_IN} mt-1 font-normal"></label></div>`}`;
}
function setKprEvent(k, v) { kprEvent[k] = String(v ?? ''); if (k !== 'pick') return; const c = kpr.data.codes.find(x => x.code === kprEvent.pick), box = kprEl('kprEventBody'), top = box.scrollTop; if (!kprEvent.percent) kprEvent.percent = String(c.min); drawKprEvent(); box.scrollTop = top; }
async function saveKprEvent(evt) {
  evt.preventDefault(); const s = kprEvent, data = kpr.data, msg = (t) => { if (kprEvent === s) kprEl('kprEventMsg').textContent = t; }; if (!s) return; if (!s.pick) return msg('⛔ Vui lòng chọn mã sự kiện'); msg('');
  try { const d = await kprApi('/events', 'POST', { employeeCode: s.code, date: s.date, code: s.pick, percent: s.percent, note: s.note }); data.events.push(d.event); if (kpr.data === data) { kprDraw(); kprMsg(true, `✅ Đã ghi ${d.event.code} cho ngày ${formatDateVN(s.date)}.`); } if (kprEvent === s) closeKprEvent(); } catch (err) { msg(`⛔ ${err.message}`); }
}
async function deleteKprEvent(id) {
  const s = kprEvent, data = kpr.data; if (!confirm('Xoá sự kiện này khỏi nhật ký?')) return;
  try { await kprApi(`/events/${id}`, 'DELETE'); data.events = data.events.filter(e => e.id !== Number(id)); if (kpr.data === data) kprDraw(); if (kprEvent === s) drawKprEvent(); } catch (err) { kprEl('kprEventMsg').textContent = `⛔ ${err.message}`; }
}

// ===== KPI 6 tháng / năm =====
function kprPeriod(scope) {
  const d = kpr.data, now = new Date().getFullYear(), years = [...new Set([now, now - 1, now - 2, kpr.year])].sort((a, b) => b - a), sel = (key, list, v) => `<select data-op-change="setKprPeriod" data-arg0="${key}" data-arg-value="1" aria-label="${key === 'year' ? 'Năm' : 'Kỳ'}" class="border border-gray-300 rounded px-2 py-1.5 bg-white font-bold">${list.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const cells = (r) => r.scores.map(s => `<td class="p-2 text-center">${kprPct(s) || '<span class="text-gray-400">-</span>'}</td>`).join('');
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${sel('part', [['H1', '6 tháng đầu năm'], ['H2', '6 tháng cuối năm'], ['YEAR', 'Cả năm']], kpr.part)}${sel('year', years.map(y => [y, `Năm ${y}`]), kpr.year)}</div>${kprBtn('exportKprPeriod', '📥 Xuất Excel', KPR_BTN, [scope === 'period' ? 'me' : scope])}</div>
  <p class="text-gray-600">Điểm kỳ là trung bình cộng các tháng đã hoàn tất. Tháng chưa hoàn tất không tính.</p>
  ${kprTable((scope === 'period' ? '' : kprTh('Mã NV')) + kprTh('Họ Tên', 'min-w-[140px]') + (scope === 'period' ? '' : kprTh('Đơn Vị')) + d.months.map(m => kprTh(`T${Number(m.slice(5))}`, 'text-center')).join('') + kprTh('Số Tháng', 'text-center') + kprTh('Trung Bình', 'text-center') + kprTh('Xếp Loại', 'text-center'), d.rows.map(r => `<tr class="border-b">${scope === 'period' ? '' : `<td class="p-2">${kprH(r.code)}</td>`}<td class="p-2 font-bold">${kprH(r.name)}</td>${scope === 'period' ? '' : `<td class="p-2">${kprH(r.dept)}</td>`}${cells(r)}<td class="p-2 text-center">${r.count}/${d.months.length}</td><td class="p-2 text-center font-bold text-sm">${kprPct(r.average) || '-'}</td><td class="p-2 text-center">${kprChip('g', r.grade)}</td></tr>`).join(''), scope === 'upper' ? 'Bạn chưa là quản lý cấp trên của nhân viên nào' : 'Chưa có dữ liệu', d.months.length + 6)}`;
}
function exportKprPeriod(scope) { return downloadFileFromServerGet(`/api/kpi-review/period?year=${kpr.year}&part=${kpr.part}&scope=${scope}&format=xlsx`, `KPI_${kpr.year}_${kpr.part}.xlsx`); }

// ===== Cấu hình =====
function kprConfig(pane) {
  const { config: c, canEdit, titles } = kpr.data, off = canEdit ? '' : 'disabled', save = canEdit ? `<div class="text-right">${kprBtn('saveKprConfig', '💾 Lưu Cấu Hình', KPR_GO)}</div>` : '';
  if (pane === 'who') return `<p>Người chấm điểm từng nhân viên lấy theo <b>Cấu Hình Đánh Giá KPI</b> ở Cơ Cấu Tổ Chức: theo phòng, theo siêu thị hoặc theo từng người, nhiều cấp.</p>${kprBtn('openKprFlow', '🎯 Mở Cấu Hình Đánh Giá KPI', KPR_GO)}`;
  if (pane === 'open') return `<label class="flex items-start gap-2 border rounded p-3"><input type="checkbox" ${c.open ? 'checked' : ''} ${off} data-op-change="setKprConfigOpen" data-arg-el="0" class="mt-0.5"><span><b class="text-sm">Mở Đánh Giá KPI cho toàn bộ nhân viên</b><span class="block text-gray-600">Đang tắt thì chỉ Nhân Sự và người quản lý cơ cấu tổ chức nhìn thấy mục này.</span></span></label>${save}`;
  const inp = (path, v, extra = '', cls = KPR_IN) => `<input value="${kprH(v)}" ${off} data-op-input="setKprConfig" data-arg0="${path}" data-arg-value="1" ${extra} class="${cls}">`;
  if (pane === 'grades') return `<p class="text-gray-600">Đạt từ mốc nào thì xếp loại đó. Đây là số đặt sẵn, bạn sửa theo quy định của công ty.</p><div class="space-y-2 max-w-md">${c.grades.map((g, i) => `<div class="flex items-center gap-2"><b>Loại</b>${inp(`grades.${i}.grade`, g.grade, 'aria-label="Tên xếp loại"', 'w-20 border border-gray-300 rounded px-2 py-1 font-bold text-center')}<span>từ</span>${inp(`grades.${i}.from`, g.from, 'type="number" min="0" max="100" step="0.1" aria-label="Mốc điểm"', 'w-24 border border-gray-300 rounded px-2 py-1 text-right')}<span>% trở lên</span>${canEdit ? kprBtn('removeKprConfig', '🗑️', 'text-red-600 px-2', ['grades', i]) : ''}</div>`).join('') || '<p class="text-gray-500">Chưa khai mốc nào, phiếu sẽ không có xếp loại.</p>'}</div>${canEdit ? kprBtn('addKprGrade', '➕ Thêm Loại') : ''}${save}`;
  const used = new Set(c.forms.flatMap(f => f.titles.map(t => t.toLowerCase()))), rest = titles.filter(t => !used.has(t.toLowerCase()));
  return `${c.forms.map((f, i) => { const sum = Math.round(f.criteria.reduce((s, x) => s + Number(x.weight || 0), 0) * 10) / 10; return `<div class="border rounded-lg p-3 space-y-3"><div class="flex flex-wrap items-center justify-between gap-2">${inp(`forms.${i}.name`, f.name, 'aria-label="Tên mẫu"', 'border border-gray-300 rounded px-2 py-1 font-bold text-sm w-64')}<span class="flex items-center gap-2"><b class="${sum === 100 ? 'text-green-700' : 'text-red-700'}">Tổng ${kprPct(sum)}</b>${canEdit && i ? kprBtn('removeKprConfig', '🗑️ Xoá Mẫu', KPR_BAD, ['forms', i]) : ''}</span></div>
  <div>${i ? `<b>Áp dụng cho chức danh</b><div class="flex flex-wrap gap-1.5 mt-1">${f.titles.map((t, k) => `<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold">${kprH(t)}${canEdit ? ` <button type="button" data-op="removeKprTitle" data-arg0="${i}" data-arg1="${k}" aria-label="Bỏ ${kprH(t)}">&times;</button>` : ''}</span>`).join('')}${canEdit ? `<select data-op-change="addKprTitle" data-arg0="${i}" data-arg-value="1" aria-label="Thêm chức danh" class="border border-gray-300 rounded px-2 py-0.5 bg-white"><option value="">➕ Thêm chức danh</option>${rest.map(t => `<option>${kprH(t)}</option>`).join('')}</select>` : ''}</div>` : `<b>Áp dụng cho các chức danh còn lại:</b> <span class="text-gray-600">${rest.map(kprH).join(', ') || 'không còn chức danh nào'}</span>`}</div>
  <div class="space-y-1.5">${f.criteria.map((x, k) => `<div class="flex items-center gap-2"><span class="w-5 text-right">${k + 1}.</span>${inp(`forms.${i}.criteria.${k}.name`, x.name, 'aria-label="Tên tiêu chuẩn"')}${inp(`forms.${i}.criteria.${k}.weight`, x.weight, 'type="number" min="0" max="100" step="0.1" aria-label="Điểm chuẩn"', 'w-20 border border-gray-300 rounded px-2 py-1 text-right font-bold')}<span>%</span>${canEdit ? kprBtn('removeKprConfig', '🗑️', 'text-red-600 px-1', [`forms.${i}.criteria`, k]) : ''}</div>`).join('')}</div>${canEdit ? kprBtn('addKprCriterion', '➕ Thêm Tiêu Chuẩn', KPR_BTN, [i]) : ''}</div>`; }).join('')}${canEdit ? kprBtn('addKprForm', '➕ Thêm Mẫu') : ''}${save}`;
}
const kprAt = (path) => String(path).split('.').reduce((o, k) => o[k], kpr.data.config);
const kprTouch = () => { kpr.dirty = true; kprDraw(); };
function setKprConfig(path, v) { const k = path.split('.'), last = k.pop(); kprAt(k.join('.'))[last] = v; kpr.dirty = true; }
function removeKprConfig(path, i) { kprAt(path).splice(Number(i), 1); kprTouch(); }
function addKprGrade() { kpr.data.config.grades.push({ grade: '', from: '' }); kprTouch(); }
function addKprCriterion(i) { kpr.data.config.forms[Number(i)].criteria.push({ name: '', weight: '' }); kprTouch(); }
function addKprForm() { kpr.data.config.forms.push({ name: 'Mẫu mới', titles: [], criteria: kpr.data.config.forms[0].criteria.map(c => ({ ...c })) }); kprTouch(); }
function addKprTitle(i, t) { if (t) { kpr.data.config.forms[Number(i)].titles.push(t); kprTouch(); } }
function removeKprTitle(i, k) { kpr.data.config.forms[Number(i)].titles.splice(Number(k), 1); kprTouch(); }
function setKprConfigOpen(el) { kpr.data.config.open = el.checked; kpr.dirty = true; }
async function saveKprConfig() { const data = kpr.data; try { const d = await kprApi('/config', 'PUT', data.config); if (kpr.data !== data) return; kpr.data = { ...data, ...d }; kpr.dirty = false; kprDraw(); kprMsg(true, '✅ Đã lưu cấu hình.'); } catch (err) { if (kpr.data === data) kprMsg(false, `⛔ ${err.message}`); } }
async function openKprFlow() { if (typeof canAccessOrgChartModule === 'function' && !canAccessOrgChartModule(currentUser)) return kprMsg(false, '⛔ Bạn chưa có quyền vào Cơ Cấu Tổ Chức'); await switchTab('orgChart'); setOrgChartSubTab('KPI'); }

// ===== Nhập từ Excel =====
async function onKprFiles(evt) {
  const files = [...evt.target.files]; evt.target.value = ''; if (!files.length || !kprLeave()) return;
  const st = kprImport = { items: files.map(f => ({ file: f.name, status: '⏳ Đang đọc' })), busy: true }; drawKprImport(); kprEl('kprImportModal').classList.remove('hidden');
  for (let i = 0; i < files.length; i++) {
    const form = new FormData(); form.append('file', files[i]);
    try { const res = await fetch('/api/kpi-review/parse', { method: 'POST', body: form }); if (res.status === 401) return handleSessionExpired(); const d = await res.json().catch(() => ({})); st.items[i] = res.ok ? { file: files[i].name, ...d, status: '' } : { file: files[i].name, error: d.error || 'Không đọc được file' }; } catch { st.items[i] = { file: files[i].name, error: 'Không kết nối được máy chủ' }; }
    if (kprImport !== st) return; drawKprImport();
  }
  st.busy = false; drawKprImport();
}
function drawKprImport() {
  const st = kprImport, ready = st.items.filter(x => x.item && !x.done).length, b = kprEl('kprImportSave'); b.textContent = `💾 Nhập ${ready} Phiếu`; b.disabled = st.busy || !ready; b.classList.toggle('opacity-50', b.disabled);
  kprEl('kprImportBody').innerHTML = kprTable(['File', 'Nhân Viên', 'Tháng', 'Công Việc', 'Tự Đánh Giá', 'Quản Lý', 'Kết Quả'].map(t => kprTh(t)).join(''), st.items.map(x => `<tr class="border-b align-top"><td class="p-2">${kprH(x.file)}</td><td class="p-2 font-bold">${x.person ? `${kprH(x.person.name)} (${kprH(x.person.code)})` : ''}</td><td class="p-2">${x.item ? kprMonthText(x.item.month) : ''}</td><td class="p-2">${x.item ? x.tasks : ''}</td><td class="p-2">${kprPct(x.selfTotal)}</td><td class="p-2">${kprPct(x.mgrTotal)}</td><td class="p-2">${x.error ? `<b class="text-red-700">⛔ ${kprH(x.error)}</b>` : x.done ? '<b class="text-green-700">✅ Đã nhập</b>' : x.status || `Sẵn sàng${x.warn.length ? `, ${kprH(x.warn.join(', '))}` : ''}`}</td></tr>`).join(''), '', 7);
}
async function saveKprImport() {
  const st = kprImport; if (!st || st.busy) return; st.busy = true; drawKprImport();
  for (const x of st.items.filter(i => i.item && !i.done)) { try { await kprApi('/import', 'POST', x.item); x.done = true; } catch (err) { x.error = err.message; x.item = null; } if (kprImport === st) drawKprImport(); }
  st.busy = false; if (kprImport === st) drawKprImport(); if (!kpr.dirty && ['plan', 'staff'].includes(kprPane())) await kprLoad();
}
function closeKprImport() { kprImport = null; kprEl('kprImportModal').classList.add('hidden'); }
