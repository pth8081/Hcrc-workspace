// public/js/module-kpi.js — Nhân Sự > Đánh Giá KPI (v33.05). Máy chủ: routes/kpiReview.js (/api/kpi-review).
// Kỳ KPI, Báo Cáo và phần Nhân Sự điều chỉnh: public/js/module-kpi-ky.js.
// Trạng thái nằm trong kpr; mỗi lần đổi tab hoặc tải xong thì vẽ lại #kprBody. Ô nhập ghi thẳng vào trạng thái nên vẽ lại không mất chữ đang gõ.
const KPR_GROUPS = [['me', '👤 KPI Cá Nhân'], ['mg', '👥 Quản Lý Đánh Giá'], ['hr', '🧾 Nhân Sự Đánh Giá & Xác Nhận'], ['rp', '📊 Báo Cáo'], ['cf', '⚙️ Cấu Hình']];
const KPR_PANES = {
  me: [['plan', 'Kế Hoạch & Đánh Giá Tháng'], ['events', 'Nhật Ký Sự Kiện'], ['period', 'KPI 6 Tháng / Năm']],
  mg: [['staff', 'Kế Hoạch & Đánh Giá Tháng Nhân Viên'], ['events', 'Nhật Ký Sự Kiện'], ['direct', 'KPI 6 Tháng: Quản Lý Trực Tiếp'], ['upper', 'KPI 6 Tháng: Quản Lý Cấp Trên']],
  hr: [['hr', 'Đánh Giá & Xác Nhận Tháng'], ['events', 'Nhật Ký Sự Kiện'], ['hrsum', 'KPI 6 Tháng / Năm']],
  rp: [['people', 'Từng Nhân Viên'], ['units', 'Theo Đơn Vị'], ['reasons', 'Lý Do Trừ, Cộng']],
  cf: [['periods', '🗓️ Kỳ KPI'], ['who', 'Người Đánh Giá Chung'], ['elig', 'Điều Kiện Vào KPI'], ['forms', 'Mẫu Tiêu Chuẩn'], ['codes', 'Mã Nhật Ký'], ['grades', 'Mốc Xếp Loại'], ['open', 'Mở Cho Nhân Viên']]
};
const KPR_BTN = 'px-3 py-1.5 rounded font-bold border border-gray-300 bg-white hover:bg-gray-50 whitespace-nowrap', KPR_GO = 'px-3 py-1.5 rounded font-bold bg-teal-600 text-white hover:bg-teal-700 whitespace-nowrap', KPR_BAD = 'px-3 py-1.5 rounded font-bold border border-red-300 text-red-700 bg-white hover:bg-red-50 whitespace-nowrap', KPR_IN = 'w-full border border-gray-300 rounded px-2 py-1 bg-white';
let kpr = null, kprSeq = 0, kprEvent = null, kprImport = null;

const kprH = (v) => (v === 0 ? '0' : escapeHtml(v));
const kprArg = (v) => (typeof v === 'number' ? v : `'${kprH(v)}'`); // mã toàn chữ số giữ nguyên số 0 ở đầu
const kprPct = (v) => (v === null || v === undefined ? '' : `${String(v).replace('.', ',')}%`);
const kprMonthText = (m) => `${m.slice(5)}/${m.slice(0, 4)}`;
const kprAddMonth = (m, n) => { const [y, k] = m.split('-').map(Number), t = y * 12 + k - 1 + n; return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`; };
const kprEl = (id) => document.getElementById(id);
const kprChip = (color, t) => (t ? `<span class="inline-block px-2 py-0.5 rounded-full font-bold whitespace-nowrap ${{ g: 'bg-green-100 text-green-800', a: 'bg-amber-100 text-amber-800', b: 'bg-blue-100 text-blue-800', r: 'bg-red-100 text-red-800', x: 'bg-gray-200 text-gray-700' }[color]}">${kprH(t)}</span>` : '');
const kprStage = (s, t) => kprChip({ DONE: 'g', LEVEL1: 'a', UPPER: 'a', HR: 'a', PLAN_WAIT: 'a', STUCK: 'r', MORE: 'a', REJECTED: 'r', NONE: 'x' }[s] || 'b', t);
const kprBtn = (op, label, cls = KPR_BTN, args = []) => `<button type="button" data-op="${op}" ${args.map((a, i) => `data-arg${i}="${kprArg(a)}"`).join(' ')} class="${cls}">${label}</button>`;
function kprMsg(ok, t) { const el = kprEl('kprMsg'); if (!el) return; el.textContent = t || ''; el.className = `rounded p-2 mb-3 font-semibold empty:hidden ${ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'}`; }
async function kprApi(path, method = 'GET', body) {
  const res = await fetch(`/api/kpi-review${path}`, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không kết nối được máy chủ'); return d;
}

// ===== Khung tab =====
async function renderKpiReviewModule() {
  const d = new Date(), month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (!kpr || kpr.user !== currentUser.username) kpr = { user: currentUser.username, group: 'me', pane: { me: 'plan', mg: 'staff', hr: 'hr', rp: 'people', cf: 'periods' }, period: null, rp: { month, block: '', depts: [], codes: [], grade: '' }, month, evMonth: month, year: d.getFullYear(), part: d.getMonth() < 6 ? 'H1' : 'H2', slipTab: 'plan', filter: '', data: null, open: null, dirty: false, tabs: null };
  else if (kpr.dirty) return kprDraw();
  kprMsg(true, ''); await kprLoad();
}
const kprPane = () => kpr.pane[kpr.group];
const kprView = () => (kpr.group === 'me' ? 'me' : kpr.group === 'hr' ? 'hr' : 'mg'); // đang xem với vai trò nào: bản thân, Nhân Sự xác nhận, hay quản lý đánh giá
const kprLeave = () => !kpr.dirty || confirm('Bạn chưa lưu phần vừa nhập. Bỏ phần đó?');
function setKprGroup(g) { if (g === kpr.group || !kprLeave()) return; kpr.group = g; kpr.open = null; kpr.period = null; kprMsg(true, ''); return kprLoad(); }
function setKprPane(p) {
  if ((p === kprPane() && !kpr.open && !kpr.period) || !kprLeave()) return; kpr.pane[kpr.group] = p; kpr.open = null; kpr.period = null; kprMsg(true, '');
  if (kpr.group === 'rp' && kpr.loaded === kprPath()) { if (kprEl('kprBody').hasAttribute('aria-busy')) kprBusy(true); return kprDraw(); } // ba tab báo cáo dùng chung một bộ số liệu: bộ lọc chưa đổi thì chỉ vẽ lại
  return kprLoad();
}
function setKprMonth(m) { if (!kprLeave()) return kprDraw(); kpr[kprPane() === 'events' ? 'evMonth' : 'month'] = m; kprMsg(true, ''); return kprLoad(); }
function setKprPeriod(key, v) { kpr[key] = key === 'year' ? Number(v) : v; return kprLoad(); }
const KPR_PERIOD_SCOPE = { period: 'me', direct: 'mg1', upper: 'upper', hrsum: 'hr' };
const kprPath = () => {
  const p = kprPane(); if (kprPane() === 'periods') return kpr.period && kpr.period !== 'NEW' ? `/periods/${kpr.period}` : '/periods'; if (kpr.group === 'rp') return `/report?${kprReportQuery()}`; if (kpr.open) return `/reviews/${kpr.open}`; if (p === 'plan') return `/mine?month=${kpr.month}`; if (p === 'staff') return `/staff?month=${kpr.month}&view=mg`; if (p === 'hr') return `/staff?month=${kpr.month}&view=hr`;
  if (p === 'events') return `/events?month=${kpr.evMonth}&scope=${kprView()}`; if (['period', 'direct', 'upper', 'hrsum'].includes(p)) return `/period?year=${kpr.year}&part=${kpr.part}&scope=${KPR_PERIOD_SCOPE[p]}`; if (p === 'elig') return `/eligibility?month=${kpr.month}`; return '/config';
};
// Chỉ nhận kết quả của lượt tải mới nhất.
async function kprLoad() {
  // Báo cáo đang hiện thì giữ bảng cũ (làm mờ) tới khi có số mới.
  const seq = ++kprSeq, keep = kpr.group === 'rp' && !!kpr.data?.units && !!kpr.data.reasons; if (!keep) kpr.data = null; kpr.dirty = false; kpr.note = {}; kpr.pick = new Set(); kpr.loaded = kprPath(); kprBusy(keep); kprDraw();
  try {
    let m = null, first = '';
    if (!kpr.tabs) { first = `/mine?month=${kpr.month}`; m = await kprApi(`/mine?month=${kpr.month}`); if (seq !== kprSeq) return; kpr.tabs = { mg: !!m.mgr, hr: !!(m.hrConfirm || m.hrStaff), hrStaff: !!m.hrStaff, rp: m.manages || m.reportAll, cf: m.config }; kpr.evMonth = m.journalMonth; if (m.noProfile && kpr.group === 'me' && (m.manages || m.config || m.reportAll)) kpr.group = m.mgr ? 'mg' : kpr.tabs.hr ? 'hr' : m.config ? 'cf' : 'rp'; }
    const path = kpr.loaded = kprPath(), d = m && path === first ? m : await kprApi(path); if (seq !== kprSeq) return; kpr.data = d; kprBusy(false); kprDraw();
  } catch (err) { if (seq === kprSeq) { kpr.loaded = ''; kpr.data = null; kprBusy(false); kprMsg(false, `⛔ ${err.message}`); kprEl('kprBody').innerHTML = kprBtn('retryKprLoad', '🔄 Tải Lại'); } }
}
function retryKprLoad() { kprMsg(true, ''); return kprLoad(); }
function kprBusy(on) { const el = kprEl('kprBody'); el.classList.toggle('opacity-50', on); if (on) { el.setAttribute('aria-busy', 'true'); el.inert = true; kprMsg(true, '⏳ Đang tải số liệu...'); } else if (el.hasAttribute('aria-busy')) { el.removeAttribute('aria-busy'); el.inert = false; kprMsg(true, ''); } }
// Vẽ lại lúc đang gõ ở ô tìm (ví dụ vừa duyệt xong một mã) thì trả con trỏ về ô đó.
function kprDraw() { const back = listFindKeepFocus(); kprDrawNow(); back(); }
function kprDrawNow() {
  const groups = KPR_GROUPS.filter(([k]) => k === 'me' || kpr.tabs?.[k]);
  kprEl('kprGroups').innerHTML = groups.map(([k, l]) => `<button type="button" data-op="setKprGroup" data-arg0="${k}" ${k === kpr.group ? 'aria-current="true"' : ''} class="px-4 py-2 rounded font-bold ${k === kpr.group ? 'bg-teal-700 text-white' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'}">${l}</button>`).join('');
  kprEl('kprPanes').innerHTML = KPR_PANES[kpr.group].map(([k, l]) => `<button type="button" data-op="setKprPane" data-arg0="${k}" ${k === kprPane() ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border font-bold ${k === kprPane() ? 'bg-teal-50 border-teal-500 text-teal-800' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}">${l}</button>`).join('');
  const body = kprEl('kprBody'); if (!kpr.data) { body.innerHTML = '<p class="text-gray-500 py-6 text-center">⏳ Đang tải...</p>'; return; }
  if (kpr.data.noProfile) { body.innerHTML = '<p class="text-amber-700 bg-amber-50 border border-amber-200 rounded p-3">ℹ️ Bạn chưa có phiếu KPI. ' + kprH(kpr.data.why || 'Tài khoản chưa gắn hồ sơ nhân sự') + '. Vui lòng báo Nhân Sự.</p>'; return; }
  const p = kprPane(), old = kprEl('kprGridBox'), at = old && [old.scrollTop, old.scrollLeft]; if (p === 'periods') return kprDrawPeriods(body); if (p === 'who') return kprDrawCommonFlow(body); if (kpr.group === 'rp') { body.innerHTML = kprReport(p); return; } body.innerHTML = kpr.data.review ? kprSlip(kpr.data.review) : p === 'staff' ? kprStaff() : p === 'hr' ? kprHr() : p === 'events' ? (kpr.group === 'me' ? kprMyEvents() : kprGrid()) : KPR_PERIOD_SCOPE[p] ? kprPeriod(p) : kprConfig(p);
  if (at) kprEl('kprGridBox')?.scrollTo(at[1], at[0]); // ghi xong một mã thì bảng nhật ký đứng yên chỗ đang xem
}
function kprMonthSelect(value) { const d = new Date(), cur = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, list = Array.from({ length: 16 }, (_, i) => kprAddMonth(cur, 1 - i)); if (!list.includes(value)) list.push(value); return `<select data-op-change="setKprMonth" data-arg-value="0" aria-label="Tháng đánh giá" class="border border-gray-300 rounded px-2 py-1.5 bg-white font-bold">${list.map(m => `<option value="${m}" ${m === value ? 'selected' : ''}>Tháng ${kprMonthText(m)}</option>`).join('')}</select>`; }
const kprExcelButtons = () => `${kprBtn('downloadKprTemplate', '⬇️ Tải File Mẫu')}<label class="${KPR_BTN} cursor-pointer">📤 Nhập File<input type="file" accept=".xlsx" multiple class="hidden" data-op-change="onKprFiles" data-arg-event="0"></label>`;
function downloadKprTemplate() { return downloadFileFromServerGet(`/api/kpi-review/template?month=${kpr.month}`, `MauKPI_${kpr.month}.xlsx`); }
const kprTable = (head, rows, empty, cols) => `<div class="overflow-x-auto"><table class="w-full min-w-full text-left border-collapse"><thead><tr class="bg-gray-50 border-b-2">${head}</tr></thead><tbody>${rows || `<tr><td colspan="${cols}" class="p-4 text-center text-gray-500">${empty}</td></tr>`}</tbody></table></div>`;
const kprTh = (t, c = '') => `<th class="p-2 font-bold ${c}">${t}</th>`;

// ===== Phiếu tháng =====
function kprSlip(r) {
  const own = r.own, plan = r.plan, tab = kpr.slipTab;
  if (r.isNew && r.closed) return `<div class="flex">${kprMonthSelect(kpr.month)}</div>${kprPeriodNote(r)}`;
  const back = kpr.open ? kprBtn('closeKprReview', '← Danh Sách') : '', steps = [{ label: 'Kế hoạch', state: plan?.status === 'OK' ? 'DONE' : plan?.status === 'SENT' ? 'NOW' : '' }, { label: 'Tự đánh giá', state: r.status !== 'DRAFT' ? 'DONE' : r.stage === 'SELF' ? 'NOW' : '' }, ...r.steps];
  const tabs = [['plan', '📋 Kế Hoạch Công Việc'], ['score', '⭐ Chấm Điểm'], ['log', '🕘 Lịch Sử & Ý Kiến']];
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${back}${kpr.open ? `<b class="text-sm">Tháng ${kprMonthText(r.month)}</b>` : kprMonthSelect(kpr.month)}${kprStage(r.stage, r.stageText)}</div><div class="flex flex-wrap gap-2">${kpr.open || r.closed ? '' : kprExcelButtons()}${r.id ? kprBtn('exportKprSlip', '📥 Xuất File') + kprBtn('printKprSlip', '🖨️ In Phiếu') : ''}</div></div>
  ${kprPeriodNote(r)}
  <div class="border rounded-lg p-3 space-y-3"><div class="grid grid-cols-2 md:grid-cols-4 gap-2">${[['Họ tên', `${r.person.name} (${r.person.code})`], ['Chức danh', r.person.jobTitle], ['Đơn vị', r.person.dept], ['Mẫu phiếu', r.formName]].map(([a, b]) => `<div><span class="block text-gray-500">${a}</span><b class="text-sm">${kprH(b) || '-'}</b></div>`).join('')}</div>
  <div class="flex flex-wrap items-center gap-1">${steps.map(s => `<span title="${kprH(s.names || '')}" class="px-2 py-0.5 rounded-full font-bold ${s.state === 'DONE' ? 'bg-green-100 text-green-800' : s.state === 'NOW' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-600'}">${s.state === 'DONE' ? '✓ ' : ''}${kprH(s.label)}${s.names ? `: ${kprH(s.names)}` : ''}</span>`).join('<span class="text-gray-400">→</span>')}</div></div>
  ${r.returned ? `<p class="rounded border p-2 font-semibold ${r.returned.kind === 'REJECT' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-800'}">${r.returned.kind === 'REJECT' ? '⛔' : '📝'} ${kprH(r.returned.name)} ${r.returned.kind === 'REJECT' ? 'từ chối phiếu này' : 'yêu cầu bổ sung'}: ${kprH(r.returned.comment)}</p>` : ''}
  <div class="flex flex-wrap gap-4 border-b">${tabs.map(([k, l]) => `<button type="button" data-op="setKprSlipTab" data-arg0="${k}" ${k === tab ? 'aria-current="true"' : ''} class="py-2 font-bold border-b-2 ${k === tab ? 'border-teal-600 text-teal-800' : 'border-transparent text-gray-600 hover:text-gray-800'}">${l}</button>`).join('')}</div>
  ${tab === 'plan' ? kprPlan(r) : tab === 'score' ? kprScores(r) : kprLog(r)}`;
}
function setKprSlipTab(t) { kpr.slipTab = t; kprDraw(); }
function kprPlan(r) {
  const edit = r.own && r.status === 'DRAFT' && !r.closed, p = r.plan, box = (i, k, area) => (edit ? (area ? `<textarea rows="2" data-op-input="setKprTask" data-arg0="${i}" data-arg1="${k}" data-arg-value="2" aria-label="${k}" class="${KPR_IN}">${kprH(r.tasks[i][k])}</textarea>` : `<input type="${k === 'due' ? 'date' : 'text'}" value="${kprH(r.tasks[i][k])}" data-op-input="setKprTask" data-arg0="${i}" data-arg1="${k}" data-arg-value="2" aria-label="${k}" class="${KPR_IN}">`) : `<span class="whitespace-pre-line">${kprH(k === 'due' ? formatDateVN(r.tasks[i].due) : r.tasks[i][k])}</span>`);
  const note = !p ? (r.status === 'DRAFT' ? 'Kế hoạch chưa gửi duyệt.' : '') : p.status === 'OK' ? `✅ ${p.name} đã duyệt kế hoạch lúc ${p.at}${p.late ? ', cùng lúc chấm điểm' : ''}.` : p.status === 'SENT' ? `⏳ Kế hoạch đã gửi lúc ${p.at}, đang chờ quản lý duyệt.` : p.status === 'RETURN' ? `📝 ${p.name} yêu cầu bổ sung kế hoạch: ${p.comment}` : p.status === 'REJECT' ? `⛔ ${p.name} từ chối kế hoạch: ${p.comment}. Vui lòng lập lại rồi gửi duyệt.` : '✏️ Kế hoạch đã sửa sau khi được duyệt, cần gửi duyệt lại.';
  return `${note ? `<p class="rounded border p-2 ${p?.status === 'OK' ? 'bg-green-50 border-green-200 text-green-800' : 'bg-amber-50 border-amber-200 text-amber-800'}">${kprH(note)}</p>` : ''}
  ${kprTable(kprTh('TT') + kprTh('Công Việc', 'min-w-[170px]') + kprTh('Kết Quả Đầu Ra Yêu Cầu', 'min-w-[220px]') + kprTh('Thời Hạn') + kprTh('Mô Tả Thời Hạn', 'min-w-[110px]') + kprTh('Tình Trạng, Kết Quả', 'min-w-[200px]') + (edit ? kprTh('') : ''), r.tasks.map((t, i) => `<tr class="border-b align-top"><td class="p-2">${i + 1}</td><td class="p-2">${box(i, 'title', true)}</td><td class="p-2">${box(i, 'output', true)}</td><td class="p-2">${box(i, 'due')}</td><td class="p-2">${box(i, 'dueNote')}</td><td class="p-2">${box(i, 'result', true)}</td>${edit ? `<td class="p-2"><button type="button" data-op="removeKprTask" data-arg0="${i}" aria-label="Xoá công việc ${i + 1}" class="text-red-600 hover:text-red-800">🗑️</button></td>` : ''}</tr>`).join(''), edit ? 'Bấm Thêm Công Việc để bắt đầu lập kế hoạch' : 'Chưa có công việc nào', 7)}
  <div class="flex flex-wrap justify-between gap-2"><div class="flex flex-wrap gap-2">${edit ? kprBtn('addKprTask', '➕ Thêm Công Việc') + kprBtn('copyKprPrevious', '📋 Chép Từ Tháng Trước') : ''}</div><div class="flex flex-wrap gap-2">${edit ? kprBtn('saveKprMine', '💾 Lưu Nháp') + (['OK', 'SENT'].includes(p?.status) ? '' : kprBtn('saveKprMine', '📨 Gửi Duyệt Kế Hoạch', KPR_GO, ['/plan'])) : ''}${r.canDecidePlan ? kprBtn('decideKprPlan', '📝 Yêu Cầu Bổ Sung', KPR_BTN, ['RETURN']) + kprBtn('decideKprPlan', '⛔ Từ Chối', KPR_BAD, ['REJECT']) + kprBtn('decideKprPlan', '✅ Duyệt Kế Hoạch', KPR_GO, ['OK']) : ''}</div></div>`;
}
function kprScores(r) {
  const self = r.own && r.status === 'DRAFT' && !r.closed, mgr = !!r.turn?.needScore, j = r.journal, has = j.events.length > 0;
  const box = (c, k) => `<input type="number" min="0" max="${c.weight}" step="0.1" value="${kprH(c[k] ?? '')}" data-op-input="setKprScore" data-arg0="${kprArg(c.id)}" data-arg1="${k}" data-arg-value="2" aria-label="Điểm ${kprH(c.name)}" class="w-20 border border-gray-300 rounded px-2 py-1 text-right font-bold">`, note = (c, k) => `<input type="text" value="${kprH(c[k])}" data-op-input="setKprScore" data-arg0="${kprArg(c.id)}" data-arg1="${k}" data-arg-value="2" aria-label="Ghi chú ${kprH(c.name)}" class="${KPR_IN}">`;
  const rows = r.criteria.map((c, i) => { const e = j.rows[i], t = [e.minus ? `<b class="text-red-700">−${kprPct(e.minus)}</b>` : '', e.plus ? `<b class="text-green-700">+${kprPct(e.plus)}</b>` : ''].filter(Boolean).join(' '); return `<tr class="border-b align-top"><td class="p-2 font-bold">${i + 1}. ${kprH(c.name)}</td><td class="p-2 text-center">${kprPct(c.weight)}</td><td class="p-2 text-center">${self ? box(c, 'self') : kprPct(c.self)}</td><td class="p-2">${self ? note(c, 'selfNote') : kprH(c.selfNote)}</td><td class="p-2 text-center">${t || '<span class="text-gray-400">0</span>'}</td><td class="p-2 text-center">${kprPct(r.scoredBy ? c.mgr : r.turn ? e.suggest : null)}</td><td class="p-2">${mgr ? note(c, 'mgrNote') : kprH(c.mgrNote)}</td></tr>`; }).join('');
  const events = has ? `<div class="border border-amber-200 bg-amber-50 rounded p-3 space-y-1"><b>📒 Nhật ký sự kiện trong kỳ</b>${j.events.map(e => `<div>${formatDateVN(e.date)} · <b class="${e.sign < 0 ? 'text-red-700' : 'text-green-700'}">${kprH(e.code)} ${e.sign < 0 ? '−' : '+'}${kprPct(e.percent)}</b>${kprReward(e)} · ${kprH(e.note)} <span class="text-gray-500">(${kprH(e.byName)} ghi)</span></div>`).join('')}${j.overflow ? `<div class="text-red-800 font-bold">Phần trừ vượt điểm chuẩn ${kprPct(j.overflow)} sẽ trừ thẳng vào tổng điểm.</div>` : ''}</div>` : '';
  return `${events}${kprTable(kprTh('Tiêu Chuẩn', 'min-w-[200px]') + kprTh('Điểm Chuẩn', 'text-center') + kprTh('Tự Đánh Giá', 'text-center') + kprTh('Ghi Chú Nhân Viên', 'min-w-[140px]') + kprTh('Theo Nhật Ký', 'text-center') + kprTh('Quản Lý', 'text-center') + kprTh('Ghi Chú Quản Lý', 'min-w-[140px]'), `${rows}<tr id="kprTotals" class="bg-teal-50 font-bold">${kprTotals(r)}</tr>`, '', 7)}
  ${kprAdjustBox(r)}
  ${r.finalScore !== null && r.finalScore !== undefined ? `<p class="text-sm">Điểm cuối: <b class="text-base">${kprPct(r.finalScore)}</b> ${r.finalGrade ? kprChip('g', `Loại ${r.finalGrade}`) : ''}</p>` : ''}
  ${r.turn?.needScore ? '<p class="text-gray-600">Điểm quản lý tính theo nhật ký sự kiện, không sửa trực tiếp. Cần trừ hoặc cộng thêm thì ghi vào Nhật Ký Sự Kiện.' + (r.turn.adjust ? ' Nhân Sự có thể trừ, cộng ở phần Nhân Sự điều chỉnh.' : '') + '</p>' : ''}${r.turn ? `<label class="block font-bold">Nhận xét<textarea id="kprComment" rows="2" data-op-input="setKprNote" data-arg0="comment" data-arg-value="1" class="${KPR_IN} mt-1 font-normal">${kprH(kpr.note.comment)}</textarea></label><p id="kprSendNote" class="rounded border border-teal-200 bg-teal-50 text-teal-900 p-2">➡️ ${kprSendNote(r.turn)}</p>` : ''}
  <div class="flex flex-wrap justify-end gap-2">${mgr ? kprBtn('saveKprScore', '💾 Lưu Ghi Chú') : ''}${self ? kprBtn('saveKprMine', '💾 Lưu Nháp') + kprBtn('saveKprMine', '✅ Hoàn Thành Tự Đánh Giá & Gửi Quản Lý', KPR_GO, ['/submit']) : ''}${r.canRecall ? kprBtn('saveKprMine', '↩️ Rút Lại Để Sửa', KPR_BTN, ['/recall']) : ''}${r.canReturn ? kprBtn('returnKprReview', '📝 Yêu Cầu Bổ Sung', KPR_BTN, ['MORE']) + kprBtn('returnKprReview', '⛔ Từ Chối', KPR_BAD, ['REJECT']) : ''}${r.turn ? kprBtn('approveKprReview', KPR_SEND[r.turn.sendTo].btn, KPR_GO) : ''}</div>`;
}
// Nút của người đang tới lượt: cấp giữa chỉ xác nhận đánh giá xong; cấp quản lý cuối mới gửi Nhân Sự; Nhân Sự xác nhận thì hoàn tất phiếu.
const KPR_SEND = {
  LEVEL: { btn: '✅ Xác Nhận Đánh Giá', ask: 'Xác nhận bạn đã đánh giá xong phiếu này?', ok: 'Đã xác nhận đánh giá, phiếu chuyển cho cấp tiếp theo.' },
  HR: { btn: '📨 Xác Nhận Hoàn Thành & Gửi Nhân Sự', ask: 'Xác nhận đánh giá xong và gửi phiếu cho Nhân Sự?', ok: 'Đã xác nhận và gửi Nhân Sự.' },
  DONE: { btn: '✅ Nhân Sự Xác Nhận Hoàn Tất', ask: 'Xác nhận hoàn tất phiếu này? Điểm cuối và xếp loại sẽ báo cho nhân viên.', ok: 'Đã xác nhận, phiếu hoàn tất.' }
};
KPR_SEND.BOTH = { ...KPR_SEND.DONE, btn: '✅ Xác Nhận & Hoàn Tất Phiếu', ask: 'Bạn vừa là quản lý cấp cuối vừa là Nhân Sự xác nhận phiếu này.\nBấm đồng ý là xong cả hai bước: phiếu hoàn tất, không qua người Nhân Sự nào khác. Điểm cuối và xếp loại sẽ báo cho nhân viên.\n\nBạn chắc chắn chứ?' };
KPR_SEND.END = { ...KPR_SEND.BOTH, ask: 'Không có Nhân Sự nào khác xác nhận phiếu này.\nBấm đồng ý là phiếu hoàn tất, điểm cuối và xếp loại sẽ báo cho nhân viên.\n\nBạn chắc chắn chứ?' };
const kprSendNote = (t) => ({ LEVEL: `Bạn xác nhận xong, phiếu chuyển cho <b>${kprH(t.nextNames)}</b> đánh giá tiếp. Phiếu chưa gửi Nhân Sự.`, HR: `Bạn là cấp quản lý đánh giá cuối. Bấm nút này thì phiếu mới gửi sang <b>Nhân Sự${t.hrNames ? `: ${kprH(t.hrNames)}` : ''}</b> xác nhận.`, DONE: 'Phiếu đang ở bước cuối. Cần trừ hoặc cộng KPI thì bấm <b>Trừ, Cộng KPI</b> ở trên và ghi lý do trước, rồi xác nhận. Xác nhận xong thì phiếu hoàn tất và có xếp loại.', BOTH: 'Bạn vừa là quản lý cấp cuối vừa là Nhân Sự: bấm một lần là xong cả hai bước, có hỏi lại trước khi hoàn tất.', END: 'Không có Nhân Sự nào khác xác nhận phiếu này: bấm xong là hoàn tất phiếu.' }[t.sendTo]);
const kprSum = (r, k) => (r.criteria.every(c => c[k] !== null && c[k] !== undefined && c[k] !== '') ? Math.round(r.criteria.reduce((s, c) => s + Number(c[k]), 0) * 10) / 10 : null);
const kprTotals = (r) => { const m = r.scoredBy ? kprSum(r, 'mgr') : r.turn ? Math.round(r.journal.rows.reduce((s, x) => s + x.suggest, 0) * 10) / 10 : null, over = r.scoredBy ? r.overflow || 0 : r.journal.overflow, net = m === null ? null : Math.round(Math.max(0, m - over) * 10) / 10; return `<td class="p-2">Tổng điểm KPI</td><td class="p-2 text-center">100%</td><td class="p-2 text-center text-sm">${kprPct(kprSum(r, 'self')) || '-'}</td><td></td><td class="p-2 text-center">${over ? `−${kprPct(over)}` : ''}</td><td class="p-2 text-center text-sm">${kprPct(net) || '-'}</td><td></td>`; };
const KPR_ACTION = { SUBMIT: 'Hoàn thành tự đánh giá', RECALL: 'Rút lại', APPROVE: 'Đánh giá xong', RETURN: 'Yêu cầu bổ sung', REJECT: 'Từ chối', ADJUST: 'Nhân Sự điều chỉnh', IMPORT: 'Nhập từ Excel', PLAN_SEND: 'Gửi duyệt kế hoạch', PLAN_OK: 'Duyệt kế hoạch', PLAN_RETURN: 'Yêu cầu bổ sung kế hoạch', PLAN_REJECT: 'Từ chối kế hoạch' };
const KPR_SENT = { LEVEL: 'Xác nhận đánh giá', HR: 'Xác nhận hoàn thành và gửi Nhân Sự', DONE: 'Nhân Sự xác nhận hoàn tất', BOTH: 'Xác nhận và hoàn tất phiếu (quản lý kiêm Nhân Sự)', END: 'Xác nhận và hoàn tất phiếu' };
function kprLog(r) {
  return `${kprTable(kprTh('Thời Gian') + kprTh('Người Thực Hiện') + kprTh('Việc') + kprTh('Điểm', 'text-center') + kprTh('Nhận Xét'), [...(r.log || [])].reverse().map(l => `<tr class="border-b"><td class="p-2 whitespace-nowrap">${kprH(l.at)}</td><td class="p-2 font-bold">${kprH(l.name)}</td><td class="p-2">${(l.action === 'APPROVE' && KPR_SENT[l.sendTo]) || KPR_ACTION[l.action] || kprH(l.action)}</td><td class="p-2 text-center">${kprPct(l.score)}</td><td class="p-2 whitespace-pre-line">${kprH(l.comment)}</td></tr>`).join(''), 'Chưa có thao tác nào', 5)}
  <div class="border rounded p-3"><b>Ý kiến của nhân viên về kết quả đánh giá</b>${r.canOpinion ? `<textarea id="kprOpinion" rows="3" data-op-input="setKprNote" data-arg0="opinion" data-arg-value="1" aria-label="Ý kiến của nhân viên" class="${KPR_IN} mt-2">${kprH(kpr.note.opinion ?? r.opinion)}</textarea><div class="text-right mt-2">${kprBtn('saveKprOpinion', '💾 Lưu Ý Kiến', KPR_GO)}</div>` : `<p class="mt-2 whitespace-pre-line">${kprH(r.opinion) || (r.own ? 'Ghi được sau khi quản lý chấm điểm xong.' : 'Chưa có.')}</p>`}</div>`;
}
function setKprNote(key, value) { kpr.note[key] = String(value ?? ''); kpr.dirty = true; }
function setKprTask(i, key, value) { kpr.data.review.tasks[Number(i)][key] = value; kpr.dirty = true; }
function setKprScore(id, key, value) { const r = kpr.data.review; r.criteria.find(c => c.id === String(id))[key] = value; kpr.dirty = true; if (!key.endsWith('Note')) kprEl('kprTotals').innerHTML = kprTotals(r); }
function addKprTask() { kpr.data.review.tasks.push({ title: '', output: '', due: '', dueNote: '', result: '' }); kpr.dirty = true; kprDraw(); }
function removeKprTask(i) { const t = kpr.data.review.tasks[Number(i)]; if ((t.title || t.output || t.result) && !confirm(`Xoá công việc "${t.title || Number(i) + 1}"?`)) return; kpr.data.review.tasks.splice(Number(i), 1); kpr.dirty = true; kprDraw(); }
async function copyKprPrevious() { const r = kpr.data.review; try { const d = await kprApi(`/mine/previous?month=${kpr.month}`); if (kpr.data?.review !== r) return; r.tasks.push(...d.tasks); kpr.dirty = true; kprDraw(); kprMsg(true, `✅ Đã chép ${d.tasks.length} công việc từ tháng ${kprMonthText(d.month)}. Bấm Lưu Nháp để giữ lại.`); } catch (err) { kprMsg(false, `⛔ ${err.message}`); } }
// Gửi thay đổi của phiếu đang mở; người dùng đã sang màn khác trong lúc chờ thì không vẽ đè.
async function kprSave(path, method, body, ok) {
  const at = kpr, data = kpr.data, body$ = kprEl('kprBody'); kprMsg(true, ''); body$.inert = true; // khoá ô nhập trong lúc chờ, chữ gõ thêm không bị phản hồi đè mất
  try { const d = await kprApi(path, method, body); if (at !== kpr || kpr.data !== data) return false; kpr.data = { ...data, review: d.review }; if (path.endsWith('/score')) kpr.dirty = !!(kpr.note.comment || kpr.note.adjust); else { kpr.dirty = false; kpr.note = {}; } kprDraw(); kprMsg(true, `✅ ${ok}`); return true; } catch (err) { if (kpr.data === data) kprMsg(false, `⛔ ${err.message}`); return false; } finally { body$.inert = false; }
}
function saveKprMine(action) {
  const r = kpr.data.review, body = { month: r.month, rev: r.rev, tasks: r.tasks, criteria: r.criteria };
  if (action === '/submit' && !confirm('Gửi phiếu cho quản lý đánh giá? Sau khi gửi bạn không sửa được, trừ khi rút lại hoặc được trả lại.')) return;
  return kprSave(`/mine${action || ''}`, action ? 'POST' : 'PUT', body, { '/plan': 'Đã gửi kế hoạch cho quản lý duyệt.', '/submit': 'Đã gửi phiếu cho quản lý đánh giá.', '/recall': 'Đã rút lại phiếu để sửa.' }[action] || 'Đã lưu nháp.');
}
function saveKprOpinion() { return kprSave('/mine/opinion', 'POST', { month: kpr.data.review.month, rev: kpr.data.review.rev, opinion: kprEl('kprOpinion').value }, 'Đã lưu ý kiến.'); }
async function decideKprPlan(action) { const r = kpr.data.review, ask = { RETURN: 'Cần nhân viên bổ sung gì cho kế hoạch?', REJECT: 'Lý do từ chối kế hoạch:' }[action], reason = ask ? prompt(ask) : ''; if (ask && !reason?.trim()) return; if (!ask && !(await approvalAuthReady())) return; return kprSave(`/reviews/${r.id}/plan`, 'POST', { rev: r.rev, action, reason }, { OK: 'Đã duyệt kế hoạch.', RETURN: 'Đã yêu cầu bổ sung kế hoạch.', REJECT: 'Đã từ chối kế hoạch.' }[action]); }
function saveKprScore() { return kprSave(`/reviews/${kpr.data.review.id}/score`, 'PUT', { rev: kpr.data.review.rev, criteria: kpr.data.review.criteria }, 'Đã lưu ghi chú.'); }
async function approveKprReview() { const r = kpr.data.review, body = { rev: r.rev, comment: kprEl('kprComment').value, journalKey: r.journal.key, sendTo: r.turn.sendTo, criteria: r.criteria, adjust: r.turn.adjust ? kprAdjustRows(r) : [] }; const send = KPR_SEND[r.turn.sendTo]; if (!confirm(send.ask)) return; if (!(await approvalAuthReady())) return; return kprSave(`/reviews/${r.id}/approve`, 'POST', body, send.ok); }
function returnKprReview(kind) { const r = kpr.data.review, no = kind === 'REJECT', reason = prompt(no ? 'Lý do từ chối phiếu (nhân viên phải tự chấm lại):' : 'Cần nhân viên bổ sung gì?'); if (!reason?.trim()) return; return kprSave(`/reviews/${r.id}/return`, 'POST', { rev: r.rev, kind, reason }, no ? 'Đã từ chối phiếu.' : 'Đã yêu cầu bổ sung.'); }
function exportKprSlip() { const r = kpr.data.review; return downloadFileFromServerGet(`/api/kpi-review/reviews/${r.id}/export`, `KPI_${r.person.code}_${r.month}.xlsx`); }
// Phiếu giấy theo mẫu công ty. Cửa sổ in chỉ nạp app.css, không có Tailwind: ở đây chỉ dùng lớp as-* và data-style.
// Khối ký: phiếu còn nháp thì là chữ ký kế hoạch đầu tháng, đã gửi thì là nhân viên và từng cấp đánh giá. Đã duyệt trên phần mềm là đã ký điện tử (lib/esign.js).
function kprSigners(r) {
  const log = r.log || [], from = log.map(l => l.action).lastIndexOf('SUBMIT'), me = { role: 'Nhân viên', name: r.person.name }, one = (names) => (names && !names.includes(',') ? names : '');
  if (r.status === 'DRAFT') { // kế hoạch sửa lại mà chưa gửi thì chữ ký cũ không còn giá trị
    const ok = r.plan?.status === 'OK', sent = ok || r.plan?.status === 'SENT' ? log.filter(l => l.action === 'PLAN_SEND').at(-1) : null, by = ok ? log.filter(l => l.action === 'PLAN_OK' && l.at === r.plan.at).at(-1) : null;
    return [{ ...me, role: 'Nhân viên lập kế hoạch', at: sent?.at, hash: sent?.hash, username: sent?.by, stamp: '✅ ĐÃ KÝ GỬI' }, { role: 'Người duyệt kế hoạch', name: ok ? r.plan.name : one(r.steps[0]?.names), at: ok ? r.plan.at : '', hash: by?.hash, username: r.plan?.by, stamp: '✅ ĐÃ DUYỆT' }];
  }
  // Ai đã ký thì lấy theo nhật ký, không theo cấu hình cấp đánh giá hiện tại; sau đó mới tới các cấp còn chờ.
  let no = 0; const signed = log.slice(from + 1).filter(l => l.action === 'APPROVE').map(l => ({ role: !l.level ? 'Nhân Sự' : no++ ? `Quản lý cấp trên${no > 2 ? ` ${no - 1}` : ''}` : 'Quản lý trực tiếp', name: l.name, at: l.at, hash: l.hash, username: l.by, stamp: l.level ? '✅ ĐÃ DUYỆT' : '✅ ĐÃ XÁC NHẬN' }));
  return [{ ...me, at: log[from]?.at, hash: log[from]?.hash, username: log[from]?.by, stamp: '✅ ĐÃ KÝ GỬI' }, ...signed, ...(r.status === 'REVIEW' ? r.steps.filter(s => s.state !== 'DONE').map(s => ({ role: s.label, name: one(s.names) })) : [])];
}
function kprSlipHTML(r) {
  const scored = r.finalScore !== null && r.finalScore !== undefined; // phiếu bị trả lại chưa chấm lại thì không in điểm lần trước
  const td = (v, st = '', n = 1) => `<td${n > 1 ? ` colspan="${n}"` : ''} data-style="white-space:pre-line;${st}">${kprH(v ?? '')}</td>`, mid = 'text-align:center;', th = (v, st = '', at = '') => `<th ${at} data-style="${st}">${v}</th>`, bold = 'font-weight:bold;', title = (t) => `<div class="as-section-title" data-style="margin-top:9px;">${t}</div>`;
  const info = (a, b, c, d) => `<tr><td data-style="width:16%;font-weight:bold;">${a}</td><td data-style="width:40%;">${kprH(b)}</td><td data-style="width:14%;font-weight:bold;">${c}</td><td>${kprH(d)}</td></tr>`, tasks = r.tasks.length ? r.tasks : [{}, {}, {}], line = (label, std, a, b, why = '') => `<tr>${td(label, bold)}${td(std, mid + bold)}${td(a, mid + bold)}${td('')}${td(b, mid + bold)}${td(why)}</tr>`;
  const said = (r.log || []).slice((r.log || []).map(l => l.action).lastIndexOf('SUBMIT') + 1).filter(l => l.action === 'APPROVE' && l.comment), blank = '<div data-style="height:20px;"></div>';
  return `<div class="approval-slip" data-style="line-height:1.35;"><div class="as-watermark">PHÊ DUYỆT TRÊN HỆ THỐNG<br>HCRC WORKSPACE</div><div class="as-content"><div class="as-header"><div class="as-title">Bản kế hoạch và đánh giá thực hiện công việc</div><div data-style="font-style:italic;">Sử dụng trong kỳ đánh giá chính thức hàng tháng</div></div>
  <table class="as-field-table"><tbody>${info('Họ và tên:', r.person.name, 'Mã NV:', r.person.code)}${info('Chức danh:', r.person.jobTitle, 'Đơn vị:', r.person.dept)}${info('Kỳ đánh giá:', `Tháng ${kprMonthText(r.month)}`, 'Mẫu:', r.formName)}</tbody></table>
  ${title('I. Kế hoạch, nhiệm vụ công việc trong kỳ')}<table class="as-items-table"><thead><tr>${th('TT', 'width:5%;')}${th('Công việc', 'width:27%;')}${th('Kết quả đầu ra yêu cầu', 'width:26%;')}${th('Thời hạn', 'width:16%;')}${th('Tình trạng, kết quả thực hiện')}</tr></thead><tbody>${tasks.map((t, i) => `<tr>${td(i + 1, mid)}${td(t.title)}${td(t.output)}${td([t.due && formatDateVN(t.due), t.dueNote].filter(Boolean).join('\n'), mid)}${td(t.result)}</tr>`).join('')}</tbody></table>
  ${title('II. Đánh giá thực hiện công việc')}<table class="as-items-table"><thead><tr>${th('Tiêu chuẩn', 'width:30%;', 'rowspan="2"')}${th('Điểm chuẩn', 'width:9%;', 'rowspan="2"')}${th('Nhân viên tự đánh giá', '', 'colspan="2"')}${th('Người quản lý đánh giá', '', 'colspan="2"')}</tr><tr>${th('Điểm', 'width:9%;')}${th('Ghi chú')}${th('Điểm', 'width:9%;')}${th('Ghi chú')}</tr></thead><tbody>${r.criteria.map((c, i) => `<tr>${td(`${i + 1}. ${c.name}`)}${td(kprPct(c.weight), mid)}${td(kprPct(c.self), mid)}${td(c.selfNote)}${td(scored ? kprPct(c.mgr) : '', mid)}${td(scored ? c.mgrNote : '')}</tr>`).join('')}${scored && r.overflow ? line('Trừ thêm theo nhật ký', '', '', `-${kprPct(r.overflow)}`) : ''}${scored ? (r.adjust || []).map(a => line(`Nhân Sự điều chỉnh tiêu chuẩn ${r.criteria.findIndex(c => c.id === a.criterion) + 1}`, '', '', `${a.percent < 0 ? '−' : '+'}${kprPct(Math.abs(a.percent))}`, `${a.note} (${a.name})`)).join('') : ''}${line('Tổng điểm KPI', '100%', kprPct(r.selfTotal), scored ? kprPct(r.finalScore) : '')}${line('Xếp loại', '', r.selfGrade, scored ? r.finalGrade || r.mgrGrade : '')}</tbody></table>
  ${r.journal.events.length ? `${title('Nhật ký sự kiện phát sinh')}<table class="as-items-table"><tbody>${r.journal.events.map(e => `<tr>${td(formatDateVN(e.date), `width:14%;${mid}`)}${td(`${e.code} ${e.sign < 0 ? '−' : '+'}${kprPct(e.percent)}${{ PENDING: '\n(chờ duyệt)', REJECT: '\n(không duyệt)' }[e.status] || ''}`, `width:16%;${mid}`)}${td(e.note)}</tr>`).join('')}</tbody></table>` : ''}
  ${title('III. Ý kiến của nhân viên về kết quả đánh giá')}${r.opinion ? `<div data-style="white-space:pre-line;">${kprH(r.opinion)}</div>` : blank}${title('IV. Nhận xét của người quản lý')}${said.length ? said.map(l => `<div><b>${kprH(l.name)}:</b> ${kprH(l.comment)}</div>`).join('') : blank}
  <div class="as-sign-row" data-style="break-inside:avoid;gap:18px;margin-top:12px;padding-top:10px;">${kprSigners(r).map(eSignColumnHTML).join('')}</div><div class="as-footer-note">Phiếu được lập và ký điện tử trên Hệ thống HCRC Workspace.</div></div></div>`;
}
function showKprSlip(r) {
  kprEl('viewModalTitle').innerText = `🎯 Phiếu KPI — ${r.person.name}`; kprEl('viewModalSub').innerText = `Tháng ${kprMonthText(r.month)}`; kprEl('viewModalFooterInfo').innerText = r.stageText;
  kprEl('viewModalContent').innerHTML = kprSlipHTML(r); kprEl('viewDocModal').classList.remove('hidden');
}
function printKprSlip() { showKprSlip(kpr.data.review); }
async function printKprOf(id) { try { showKprSlip((await kprApi(`/reviews/${id}`)).review); } catch (err) { kprMsg(false, `⛔ ${err.message}`); } }

// ===== Danh sách nhân viên =====
function kprStaff() {
  const all = kpr.data.rows, stages = [...new Map(all.map(r => [r.stage, r.stageText]))], table = kprStaffTable();
  const stat = [['Tổng nhân viên', all.length], ['Chưa lập kế hoạch', all.filter(r => r.stage === 'NONE').length], ['Chờ bạn xử lý', all.filter(r => r.myTurn).length, 'text-amber-700'], ['Hoàn tất', all.filter(r => r.stage === 'DONE').length, 'text-green-700']];
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${kprMonthSelect(kpr.month)}<select data-op-change="setKprFilter" data-arg0="filter" data-arg-value="1" aria-label="Lọc trạng thái" class="border border-gray-300 rounded px-2 py-1.5 bg-white"><option value="">Tất cả trạng thái</option><option value="MY" ${kpr.filter === 'MY' ? 'selected' : ''}>Chờ bạn xử lý</option>${stages.map(([k, l]) => `<option value="${k}" ${k === kpr.filter ? 'selected' : ''}>${kprH(l)}</option>`).join('')}</select></div><div class="flex flex-wrap gap-2">${kpr.data.periods.some(p => p.state === 'OPEN') ? kprExcelButtons() : ''}${kprBtn('exportKprStaff', '📥 Xuất File')}</div></div>
  ${kprStaffPeriods(kpr.data.periods)}${kprWaiting(kpr.data.waiting, 'Chưa vào danh sách KPI tháng này')}
  <div class="grid grid-cols-2 md:grid-cols-4 gap-2">${stat.map(([l, n, c = '']) => `<div class="border rounded p-3"><span class="text-gray-600">${l}</span><b class="block text-xl ${c}">${n}</b></div>`).join('')}</div>
  ${kprBulkBar()}${listFindHTML('kprStaff')}<div id="kprListBox">${table}</div>`;
}
function kprStaffTable() {
  const all = kpr.data.rows, rows = listFindFilter('kprStaff', all, { ...KPR_FIND, text: (r) => `${r.code} ${r.name} ${r.dept} ${r.jobTitle}`, placeholder: 'Tìm mã, tên, chức danh', draw: () => drawKprList(kprStaffTable), also: kpr.filter ? (r) => (kpr.filter === 'MY' ? r.myTurn : r.stage === kpr.filter) : null });
  return `${kprTable(kprPickHead(rows) + ['Mã NV', 'Họ Tên', 'Chức Danh', 'Đơn Vị'].map(t => kprTh(t)).join('') + ['Công Việc', 'Tự Đánh Giá', 'Quản Lý Đánh Giá', 'Điểm Cuối', 'Xếp Loại'].map(t => kprTh(t, 'text-center')).join('') + kprTh('Trạng Thái') + kprTh('Đang Chờ') + kprTh(''), rows.map(r => `<tr class="border-b">${kprPickCell(r)}<td class="p-2">${kprH(r.code)}</td><td class="p-2 font-bold">${kprH(r.name)}</td><td class="p-2">${kprH(r.jobTitle)}</td><td class="p-2">${kprH(r.dept)}</td><td class="p-2 text-center">${r.tasks || ''}</td><td class="p-2 text-center">${kprPct(r.selfTotal)}</td>${kprMgrCell(r)}<td class="p-2 text-center font-bold">${kprPct(r.score)}</td><td class="p-2 text-center">${kprChip('g', r.grade)}</td><td class="p-2">${kprStage(r.stage, r.stageText)}${kprLate(r) ? ` ${kprChip('r', 'Quá hạn')}` : ''}</td><td class="p-2">${kprH(r.waitingFor)}</td><td class="p-2 text-right">${r.id ? kprBtn('openKprReview', r.myTurn ? (r.stage === 'PLAN_WAIT' ? 'Duyệt Kế Hoạch' : 'Đánh Giá') : 'Xem', r.myTurn ? KPR_GO : KPR_BTN, [r.id, r.stage === 'PLAN_WAIT' ? 'plan' : 'score']) + ' ' + kprBtn('printKprOf', '🖨️ In', KPR_BTN, [r.id]) : ''}</td></tr>`).join(''), all.length ? 'Không có nhân viên nào khớp bộ lọc' : 'Chưa có nhân viên nào thuộc quyền đánh giá của bạn', 13)}`;
}
// ===== Nhân Sự xác nhận: bước cuối, tách khỏi phần quản lý đánh giá =====
function kprHr() {
  const all = kpr.data.rows, f = kpr.hrFilter ?? '', n = (k) => all.filter(KPR_HR[k][1]).length, table = kprHrTable();
  return `<p class="rounded border p-2 bg-blue-50 border-blue-200 text-blue-900">Bước cuối của phiếu KPI: các cấp quản lý đánh giá xong thì phiếu sang đây. Nhân Sự <b>đánh giá, trừ hoặc cộng KPI</b> kèm lý do rồi xác nhận hoàn tất. ${kpr.tabs.hrStaff ? 'Bạn có quyền quản lý KPI nên thấy cả những phiếu chưa tới bước này.' : 'Danh sách gồm những người bạn được chọn để đánh giá và xác nhận.'}${kpr.tabs.mg ? ' Phần bạn đánh giá với vai trò quản lý nằm riêng ở tab <b>👥 Quản Lý Đánh Giá</b>.' : ''}</p>
  <div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${kprMonthSelect(kpr.month)}<select data-op-change="setKprFilter" data-arg0="hrStage" data-arg-value="1" aria-label="Lọc trạng thái" class="border border-gray-300 rounded px-2 py-1.5 bg-white"><option value="">Tất cả trạng thái</option>${[...new Map([...(kpr.hrStage ? [[kpr.hrStage, 'Trạng thái đang lọc (0)']] : []), ...all.map(r => [r.stage, r.stageText])])].map(([k, l]) => `<option value="${k}" ${k === kpr.hrStage ? 'selected' : ''}>${kprH(l)}</option>`).join('')}</select></div><div class="flex flex-wrap gap-2">${kpr.tabs.hrStaff && kpr.data.periods.some(p => p.state === 'OPEN') ? kprExcelButtons() : ''}${kprBtn('exportKprStaff', '📥 Xuất File')}</div></div>
  ${kprStaffPeriods(kpr.data.periods)}
  <div class="grid grid-cols-2 md:grid-cols-4 gap-2">${Object.entries(KPR_HR).map(([k, [l, , c]]) => `<button type="button" data-op="setKprHrFilter" data-arg0="${k}" aria-pressed="${f === k}" class="border rounded p-3 text-left ${f === k ? 'border-teal-500 bg-teal-50' : 'bg-white hover:bg-gray-50'}"><span class="text-gray-600">${l}</span><b class="block text-xl ${c}">${n(k)}</b></button>`).join('')}</div>
  ${kprBulkBar()}${listFindHTML('kprHr')}<div id="kprListBox">${table}</div>${kprWaiting(kpr.data.waiting, 'Chưa vào danh sách KPI tháng này')}`;
}
const KPR_HR = { TURN: ['Chờ bạn đánh giá, xác nhận', (r) => r.myTurn, 'text-amber-700'], MGR: ['Quản lý chưa đánh giá xong', (r) => !r.myTurn && !['HR', 'DONE'].includes(r.stage), ''], OTHER: ['Chờ Nhân Sự khác', (r) => r.stage === 'HR' && !r.myTurn, ''], DONE: ['Hoàn tất', (r) => r.stage === 'DONE', 'text-green-700'] };
function setKprHrFilter(k) { kpr.hrFilter = kpr.hrFilter === k ? '' : k; kprDraw(); }
function kprHrTable() {
  const all = [...kpr.data.rows].sort((a, b) => b.myTurn - a.myTurn), rows = listFindFilter('kprHr', all, { ...KPR_FIND, text: (r) => `${r.code} ${r.name} ${r.dept} ${r.jobTitle}`, placeholder: 'Tìm mã, tên, chức danh', draw: () => drawKprList(kprHrTable), also: kpr.hrFilter || kpr.hrStage ? (r) => (!kpr.hrFilter || KPR_HR[kpr.hrFilter][1](r)) && (!kpr.hrStage || r.stage === kpr.hrStage) : null });
  return kprTable(kprPickHead(rows) + ['Mã NV', 'Họ Tên', 'Chức Danh', 'Đơn Vị'].map(t => kprTh(t)).join('') + ['Tự Đánh Giá', 'Quản Lý Đánh Giá', 'Nhân Sự Trừ, Cộng', 'Điểm Cuối', 'Xếp Loại'].map(t => kprTh(t, 'text-center')).join('') + kprTh('Trạng Thái') + kprTh('Đang Chờ') + kprTh(''), rows.map(r => `<tr class="border-b ${r.myTurn ? 'bg-amber-50' : ''}">${kprPickCell(r)}<td class="p-2">${kprH(r.code)}</td><td class="p-2 font-bold">${kprH(r.name)}</td><td class="p-2">${kprH(r.jobTitle)}</td><td class="p-2">${kprH(r.dept)}</td><td class="p-2 text-center">${kprPct(r.selfTotal)}</td>${kprMgrCell(r)}<td class="p-2 text-center font-bold ${r.hrAdjust < 0 ? 'text-red-700' : 'text-green-700'}">${r.hrAdjust ? `${r.hrAdjust < 0 ? '−' : '+'}${kprPct(Math.abs(r.hrAdjust))}` : ''}</td><td class="p-2 text-center font-bold">${r.stage === 'DONE' ? kprPct(r.score) : ''}</td><td class="p-2 text-center">${kprChip('g', r.grade)}</td><td class="p-2">${r.myTurn && r.stage === 'HR' ? kprChip('a', 'Chờ bạn') : kprStage(r.stage, r.stageText)}${kprLate(r) ? ` ${kprChip('r', 'Quá hạn')}` : ''}</td><td class="p-2">${r.mine ? 'Bạn, với vai trò quản lý' : kprH(r.waitingFor)}</td><td class="p-2 text-right whitespace-nowrap">${r.id ? `${kprBtn('openKprReview', r.myTurn ? (r.stage === 'PLAN_WAIT' ? 'Duyệt Kế Hoạch' : '✅ Đánh Giá & Xác Nhận') : 'Xem', r.myTurn ? KPR_GO : KPR_BTN, [r.id, r.stage === 'PLAN_WAIT' ? 'plan' : 'score'])} ${kprBtn('printKprOf', '🖨️ In', KPR_BTN, [r.id])}` : ''}</td></tr>`).join(''), all.length ? 'Không có phiếu nào khớp bộ lọc' : 'Tháng này chưa có ai thuộc phần đánh giá, xác nhận của bạn', 13);
}
function drawKprList(table) { const box = kprEl('kprListBox'); if (box && kpr.data) box.innerHTML = table(); if (kprEl('kprBulk') && kpr.data) kprEl('kprBulk').innerHTML = kprBulkInner(); }
// ----- Chọn nhiều phiếu rồi xác nhận một lần (v33.63) -----
const KPR_BULK_MAX = 200, kprCanPick = (r) => !!r.id && r.myTurn && !r.hold;
// Điểm quản lý: đã chấm thì là điểm đã chấm, chưa thì là điểm đang tính theo nhật ký.
const kprMgrCell = (r) => `<td class="p-2 text-center">${r.mgrTotal !== null ? `<b>${kprPct(r.mgrTotal)}</b>` : r.suggest !== null ? `<b>${kprPct(r.suggest)}</b><div class="text-gray-600">theo nhật ký</div>` : ''}</td>`;
const kprPickCell = (r) => `<td class="p-2">${kprCanPick(r) ? `<input type="checkbox" class="w-4 h-4" ${kpr.pick.has(r.id) ? 'checked' : ''} data-op-change="toggleKprPick" data-arg0="${r.id}" aria-label="Chọn phiếu của ${kprH(r.name)}">` : r.hold && r.myTurn ? `<span title="${kprH(r.hold)}">⏳</span>` : ''}</td>`;
const kprPickHead = (rows) => { const can = rows.filter(kprCanPick); return `<th class="p-2">${can.length ? `<input type="checkbox" class="w-4 h-4" ${can.every(r => kpr.pick.has(r.id)) ? 'checked' : ''} data-op-change="toggleKprPickAll" data-arg-el="0" aria-label="Chọn tất cả phiếu đang hiện">` : ''}</th>`; };
const kprPicked = () => kpr.data.rows.filter(r => kprCanPick(r) && kpr.pick.has(r.id));
function kprBulkBar() { return kpr.data.rows.some(kprCanPick) ? `<div id="kprBulk" class="flex flex-wrap items-center justify-between gap-2 rounded border border-teal-200 bg-teal-50 p-2">${kprBulkInner()}</div>` : ''; }
// Phiếu đã chọn mà ô tìm hoặc bộ lọc đang che.
const kprHidden = () => { const shown = new Set([...(kprEl('kprListBox')?.querySelectorAll('tbody input[data-op-change=toggleKprPick]') || [])].map(x => Number(x.dataset.arg0))); return shown.size || kprEl('kprListBox') ? kprPicked().filter(r => !shown.has(r.id)).length : 0; };
function clearKprPick() { kpr.pick.clear(); kprPickDraw(); }
function kprBulkInner() {
  const n = kprPicked().length, all = kpr.data.rows.filter(kprCanPick).length, hold = kpr.data.rows.filter(r => r.myTurn && r.hold).length;
  return `<span>${n ? `Đã chọn <b>${n}/${all}</b> phiếu chờ bạn.${kprHidden() ? ` <b class="text-amber-800">${kprHidden()} phiếu đang không hiện theo bộ lọc.</b>` : ''}` : `Có <b>${all}</b> phiếu chờ bạn. KPI đã đúng thì tick chọn rồi xác nhận một lần, không cần mở từng phiếu.`}${hold ? ` ${hold} phiếu còn mã khen thưởng chờ duyệt (⏳) nên chưa chọn được.` : ''}</span><span class="flex flex-wrap gap-2">${n ? kprBtn('clearKprPick', 'Bỏ Chọn Hết') : ''}<button type="button" data-op="approveKprPicked" ${n ? '' : 'disabled'} class="${KPR_GO} ${n ? '' : 'opacity-50'}">✅ Xác Nhận ${n || ''} Phiếu Đã Chọn</button></span>`;
}
function kprPickDraw() { drawKprList(kprPane() === 'hr' ? kprHrTable : kprStaffTable); }
function toggleKprPick(id) { const n = Number(id); if (kpr.pick.has(n)) kpr.pick.delete(n); else if (kpr.pick.size >= KPR_BULK_MAX) alert(`⛔ Mỗi lần xác nhận tối đa ${KPR_BULK_MAX} phiếu.`); else kpr.pick.add(n); kprPickDraw(); }
// Chọn tất cả chỉ tính những dòng đang hiện theo ô tìm và bộ lọc.
function toggleKprPickAll(el) {
  const on = el.checked, ids = [...kprEl('kprListBox').querySelectorAll('tbody input[data-op-change=toggleKprPick]')].map(x => Number(x.dataset.arg0)); ids.forEach(id => { if (!on) kpr.pick.delete(id); else if (kpr.pick.size < KPR_BULK_MAX) kpr.pick.add(id); });
  if (on && ids.some(id => !kpr.pick.has(id))) alert(`Mỗi lần xác nhận tối đa ${KPR_BULK_MAX} phiếu, đã chọn ${KPR_BULK_MAX} phiếu đầu. Xong lượt này thì chọn tiếp.`); kprPickDraw();
}
const KPR_BULK = [['PLAN', 'kế hoạch được duyệt'], ['LEVEL', 'phiếu chuyển cấp đánh giá tiếp theo'], ['HR', 'phiếu gửi Nhân Sự'], ['DONE', 'phiếu hoàn tất, điểm cuối và xếp loại báo cho nhân viên']];
async function approveKprPicked() {
  const list = kprPicked(), at = kpr, data = kpr.data, body$ = kprEl('kprBody'); if (!list.length) return; const kind = (r) => (r.stage === 'PLAN_WAIT' ? 'PLAN' : ['LEVEL', 'HR'].includes(r.sendTo) ? r.sendTo : 'DONE'), sum = (f) => KPR_BULK.map(([k, l]) => [f(k), l]).filter(([n]) => n).map(([n, l]) => `- ${n} ${l}`).join('\n'), both = list.filter(r => ['BOTH', 'END'].includes(r.sendTo)).length;
  if (!confirm(`Xác nhận ${list.length} phiếu đã chọn?\n\n${sum(k => list.filter(r => kind(r) === k).length)}\n\nĐiểm giữ nguyên như đang hiện, không trừ hay cộng thêm.${kprHidden() ? `\nTrong đó ${kprHidden()} phiếu đang không hiện theo bộ lọc.` : ''}${both ? `\n${both} phiếu do bạn vừa là quản lý cấp cuối vừa là Nhân Sự: xong cả hai bước, không qua người Nhân Sự nào khác.` : ''}`)) return; if (!(await approvalAuthReady())) return; if (at !== kpr || kpr.data !== data) return;
  body$.inert = true; kprMsg(true, `⏳ Đang xác nhận ${list.length} phiếu...`);
  try {
    const d = await kprApi('/reviews-bulk', 'POST', { items: list.map(r => ({ id: r.id, rev: r.rev, journalKey: r.journalKey, sendTo: r.sendTo, ...(kind(r) === 'PLAN' ? { plan: true } : {}) })) }); if (at !== kpr || kpr.data !== data) return;
    const ok = d.items.filter(x => !x.error), bad = d.items.filter(x => x.error); await kprLoad(); if (at !== kpr) return;
    kprMsg(!bad.length, `${ok.length ? `✅ Đã xác nhận ${ok.length} phiếu: ${KPR_BULK.map(([k, l]) => [ok.filter(x => x.result === k).length, l.split(',')[0]]).filter(([n]) => n).map(([n, l]) => `${n} ${l}`).join('; ')}.` : ''}${bad.length ? ` ⛔ ${bad.length} phiếu chưa xác nhận được: ${bad.slice(0, 5).map(x => `${x.name || 'Phiếu'}: ${x.error}`).join('; ')}${bad.length > 5 ? '...' : ''}` : ''}`);
  } catch (err) {
    // Mất kết nối giữa chừng: máy chủ có thể đã xong một phần, tải lại để thấy đúng.
    if (kpr.data === data && err instanceof TypeError) { await kprLoad(); if (at === kpr) kprMsg(false, '⛔ Mất kết nối trong lúc xác nhận. Một số phiếu có thể đã xong, vui lòng xem lại danh sách rồi chọn tiếp phiếu còn lại.'); } else if (kpr.data === data) kprMsg(false, `⛔ ${err.message}`);
  } finally { body$.inert = false; }
}
function setKprFilter(k, v) { kpr[k] = v; kprDraw(); }
function exportKprStaff() { return downloadFileFromServerGet(`/api/kpi-review/staff?month=${kpr.month}&view=${kprPane() === 'hr' ? 'hr' : 'mg'}&format=xlsx`, `KPI_${kpr.month}.xlsx`); }
function openKprReview(id, tab) { kpr.open = Number(id); kpr.slipTab = tab; return kprLoad(); }
function closeKprReview() { if (!kprLeave()) return; kpr.open = null; kprMsg(true, ''); return kprLoad(); }

// ===== Nhật ký sự kiện =====
const kprEventRange = () => { const d = kpr.data.days; return `Kỳ từ ${formatDateVN(d[0])} đến ${formatDateVN(d.at(-1))}`; };
const kprReward = (e) => (e.status === 'PENDING' ? ` ${kprChip('a', 'chờ duyệt')}` : e.status === 'REJECT' ? ` ${kprChip('x', 'không duyệt')}` : '');
const kprSigned = (e) => `<b class="${e.sign < 0 ? 'text-red-700' : 'text-green-700'}">${e.sign < 0 ? '−' : '+'}${kprPct(e.percent)}</b>`;
const kprSumOf = (list, sign) => Math.round(list.filter(e => e.sign === sign && e.status === 'OK').reduce((s, e) => s + e.percent, 0) * 10) / 10;
function kprMyEvents() {
  const d = kpr.data, minus = kprSumOf(d.events, -1), plus = kprSumOf(d.events, 1);
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${kprMonthSelect(kpr.evMonth)}<span class="text-gray-600">${kprEventRange()}</span></div>${kprBtn('openKprOwnSlip', '⭐ Xem Phiếu KPI Tháng Này')}</div>
  <div class="grid grid-cols-3 gap-2">${[['Số sự kiện', d.events.length, ''], ['Tổng trừ', minus ? `−${kprPct(minus)}` : '0%', 'text-red-700'], ['Tổng cộng thêm', plus ? `+${kprPct(plus)}` : '0%', 'text-green-700']].map(([l, n, c]) => `<div class="border rounded p-3"><span class="text-gray-600">${l}</span><b class="block text-xl ${c}">${n}</b></div>`).join('')}</div>
  ${kprTable(['Ngày', 'Mã'].map(t => kprTh(t)).join('') + kprTh('Nội Dung', 'min-w-[240px]') + kprTh('Trừ / Cộng', 'text-center') + kprTh('Nguyên Nhân', 'min-w-[200px]') + kprTh('Tính Vào Tiêu Chuẩn', 'min-w-[160px]') + kprTh('Người Ghi'), d.events.map(e => `<tr class="border-b align-top"><td class="p-2 whitespace-nowrap">${formatDateVN(e.date)}</td><td class="p-2">${kprChip(e.sign < 0 ? 'r' : 'g', e.code)}</td><td class="p-2">${kprH(e.name)}</td><td class="p-2 text-center">${kprSigned(e)}${kprReward(e)}</td><td class="p-2">${kprH(e.note)}</td><td class="p-2">${e.group}. ${kprH(d.groups[e.group - 1])}</td><td class="p-2"><b>${kprH(e.byName)}</b><span class="block text-gray-500">${kprH(e.at)}</span></td></tr>`).join(''), 'Không có sự kiện nào trong kỳ này', 7)}`;
}
function openKprOwnSlip() { kpr.month = kpr.evMonth; kpr.pane.me = 'plan'; kpr.slipTab = 'score'; return kprLoad(); }
// Mã khen thưởng chờ phê duyệt trong kỳ: người có quyền thì có nút xử lý, người ghi thì trả lời khi bị hỏi thêm.
function kprRewardQueue(d) {
  const rows = d.events.filter(e => e.status === 'PENDING'); if (!rows.length) return '';
  const name = new Map(d.people.map(p => [p.code, p.name]));
  return `<div class="border border-amber-200 bg-amber-50 rounded p-3 space-y-2"><b>🏅 Mã khen thưởng chờ phê duyệt (${rows.length})</b>${rows.map(e => `<div class="flex flex-wrap items-center justify-between gap-2 bg-white border rounded p-2"><div><b>${kprH(name.get(e.employeeCode))}</b> · ${formatDateVN(e.date)} · ${kprChip('g', e.code)} ${kprSigned(e)} · ${kprH(e.note)} <span class="text-gray-500">(${kprH(e.byName)} ghi)</span>${(e.infoRequests || []).map(x => `<div class="text-gray-600">📝 ${kprH(x.name)} yêu cầu bổ sung: <b>${kprH(x.comment)}</b>${x.answeredAt ? `<br>↪️ ${kprH(x.answer)}` : ' · chờ trả lời'}</div>`).join('')}</div><div class="flex flex-wrap gap-2">${e.canAnswer ? kprBtn('decideKprReward', '📝 Bổ Sung', KPR_BTN, [e.id, 'supplement']) : ''}${e.canApprove ? `${kprBtn('decideKprReward', '✅ Duyệt', KPR_GO, [e.id, 'ok'])}${e.canAsk ? kprBtn('decideKprReward', '📝 Yêu Cầu Bổ Sung', KPR_BTN, [e.id, 'request-info']) : ''}${kprBtn('decideKprReward', '⛔ Từ Chối', KPR_BAD, [e.id, 'no'])}` : ''}</div></div>`).join('')}</div>`;
}
async function decideKprReward(id, action) {
  const data = kpr.data, ask = { no: 'Lý do từ chối mã khen thưởng:', 'request-info': 'Cần người ghi bổ sung gì?', supplement: 'Nội dung bổ sung:' }[action], text = ask ? (prompt(ask) || '').trim() : ''; if (ask && !text) return; if (action === 'ok' && !confirm('Duyệt mã khen thưởng này? Điểm sẽ được cộng vào KPI.')) return; if (action === 'ok' && !(await approvalAuthReady())) return;
  const body = { ok: { ok: true }, no: { ok: false, reason: text }, 'request-info': { comment: text }, supplement: { answer: text } }[action];
  try { const d = await kprApi(`/events/${id}/${['ok', 'no'].includes(action) ? 'decide' : action}`, 'POST', body); data.events = data.events.map(e => (e.id === d.event.id ? d.event : e)); if (kpr.data === data) { kprDraw(); kprMsg(true, { ok: '✅ Đã duyệt mã khen thưởng.', no: '✅ Đã từ chối mã khen thưởng.', 'request-info': '✅ Đã gửi yêu cầu bổ sung.', supplement: '✅ Đã gửi bổ sung.' }[action]); } } catch (err) { if (kpr.data === data) kprMsg(false, `⛔ ${err.message}`); }
}
const KPR_WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
// Màu một mã trên bảng: đỏ là trừ, xanh là cộng, vàng là khen thưởng chờ duyệt, xám gạch ngang là không duyệt.
const kprPill = (e) => (e.sign < 0 ? 'bg-red-600 text-white' : e.status === 'PENDING' ? 'bg-amber-300 text-amber-950' : e.status === 'REJECT' ? 'bg-gray-200 text-gray-600 line-through' : 'bg-green-700 text-white');
// Ô tìm và lọc phòng ban chỉ lọc dòng đang xem; tổng trừ cộng, Xuất File và mã chờ duyệt không đổi.
const KPR_FIND = { text: (p) => `${p.name} ${p.code}`, dept: (p) => p.dept, id: (p) => p.code }, KPR_NO_MATCH = 'Không có nhân viên nào khớp với nội dung đang lọc';
function drawKprGridRows() { const box = kprEl('kprGridBox'); if (!box || !kpr.data) return; box.querySelector('tbody').innerHTML = kprGrid(true); box.scrollTop = 0; }
function kprGrid(rowsOnly) {
  const d = kpr.data, by = new Map(); d.events.forEach(e => { const k = `${e.employeeCode}|${e.date}`; if (!by.has(k)) by.set(k, []); by.get(k).push(e); });
  const people = listFindFilter(`kprEvents-${kprView()}`, d.people, { ...KPR_FIND, draw: drawKprGridRows }), ownOf = new Map(); d.events.forEach(e => { if (!ownOf.has(e.employeeCode)) ownOf.set(e.employeeCode, []); ownOf.get(e.employeeCode).push(e); });
  const first = d.days.filter(x => !x.startsWith(kpr.evMonth)).length, day = new Map(d.days.map(x => [x, new Date(`${x}T00:00:00`).getDay()])), off = (x) => [0, 6].includes(day.get(x)), line = 'border-r border-b border-slate-300';
  const head = 'border-r border-b border-slate-500 bg-slate-700 text-white', sumCol = 'min-w-[48px] w-12 md:sticky';
  const cell = (p, x, n) => {
    const l = by.get(`${p.code}|${x}`) || [], bg = x === d.today ? 'bg-teal-50' : off(x) ? 'bg-slate-200' : n % 2 ? 'bg-slate-50' : 'bg-white';
    if (x > d.today) return `<td class="${line} ${off(x) ? 'bg-slate-200' : 'bg-slate-100'}"></td>`;
    return `<td class="${line} p-0 text-center align-middle ${bg}"><button type="button" data-op="openKprEvent" data-arg0="${kprArg(p.code)}" data-arg1="${x}" aria-label="${kprH(p.name)} ngày ${formatDateVN(x)}" title="${kprH(l.length ? l.map(e => `${e.code} ${e.sign < 0 ? '−' : '+'}${kprPct(e.percent)}${e.status === 'PENDING' ? ' (chờ duyệt)' : e.status === 'REJECT' ? ' (không duyệt)' : ''}: ${e.note}`).join('\n') : `Ghi sự kiện ngày ${formatDateVN(x)}`)}" class="group w-full min-w-[32px] md:min-w-[24px] min-h-[44px] px-px flex flex-col items-center justify-center gap-0.5 hover:bg-teal-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-700">${l.map(e => `<span class="block rounded px-1 py-0.5 text-[11px] leading-none font-bold ${kprPill(e)}">${kprH(e.code)}</span>`).join('') || '<span aria-hidden="true" class="text-teal-700 font-bold opacity-0 group-hover:opacity-100">+</span>'}</button></td>`;
  };
  const row = (p, n) => { const own = ownOf.get(p.code) || [], a = kprSumOf(own, -1), b = kprSumOf(own, 1), bg = n % 2 ? 'bg-slate-50' : 'bg-white'; return `<tr><th scope="row" class="${line} border-l px-2 py-1.5 text-left font-normal sticky left-0 z-10 ${bg}"><b class="text-[13px] text-slate-900">${kprH(p.name)}</b>${p.locked ? ' <span title="Quản lý đã chấm phiếu tháng này, nhật ký đã khoá">🔒</span>' : ''}<span class="block text-slate-600">${[p.code, p.jobTitle].filter(Boolean).map(kprH).join(' · ')}</span></th>${d.days.map(x => cell(p, x, n)).join('')}<td class="${line} ${sumCol} right-12 z-10 text-center font-bold ${a ? 'bg-red-100 text-red-800' : `${bg} text-slate-500`}">${a ? `−${kprPct(a)}` : '–'}</td><td class="${line} ${sumCol} right-0 z-10 text-center font-bold ${b ? 'bg-green-100 text-green-800' : `${bg} text-slate-500`}">${b ? `+${kprPct(b)}` : '–'}</td></tr>`; };
  const rows = people.map(row).join('') || `<tr><td colspan="${d.days.length + 3}" class="${line} border-l p-4 text-center text-slate-600">${d.people.length ? KPR_NO_MATCH : 'Chưa có nhân viên nào thuộc quyền đánh giá của bạn'}</td></tr>`;
  if (rowsOnly) return rows;
  const legend = [['bg-red-600', 'Trừ điểm'], ['bg-green-700', 'Cộng điểm'], ['bg-amber-300', 'Khen thưởng chờ duyệt'], ['', 'Không duyệt'], ['bg-slate-200 border border-slate-300', 'Thứ 7, Chủ nhật'], ['bg-teal-700', 'Hôm nay']];
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${kprMonthSelect(kpr.evMonth)}<b class="text-slate-800">${kprEventRange()}</b></div><div class="flex flex-wrap gap-2"><label class="${KPR_BTN} cursor-pointer">📤 Nhập File<input type="file" accept=".xlsx" class="hidden" data-op-change="onKprEventFile" data-arg-event="0"></label>${kprBtn('exportKprEvents', '📥 Xuất File')}</div></div>
  <p class="text-slate-700">Bấm vào ô ngày của nhân viên để ghi mã sự kiện. Muốn ghi nhiều: bấm Xuất File, sửa ở trang "Danh sách" rồi Nhập File.</p>
  ${kprRewardQueue(d)}
  ${listFindHTML(`kprEvents-${kprView()}`)}
  <div class="flex flex-wrap gap-x-4 gap-y-1 text-slate-700">${legend.map(([c, t]) => `<span class="inline-flex items-center gap-1.5">${c ? `<span aria-hidden="true" class="inline-block w-3.5 h-3.5 rounded ${c}"></span>` : '<span aria-hidden="true" class="rounded px-1 py-0.5 text-[11px] leading-none font-bold bg-gray-200 text-gray-600 line-through">m1</span>'}${t}</span>`).join('')}</div>
  <div id="kprGridBox" class="isolate overflow-auto max-h-[72vh] border-t border-slate-300 rounded"><table class="no-cell-border border-separate border-spacing-0 w-full"><thead class="sticky top-0 z-20"><tr><th rowspan="2" class="${head} px-2 text-left min-w-[150px] sticky left-0 z-30">Họ Tên</th><th colspan="${first}" class="${head} p-1.5">Tháng ${kprMonthText(kprAddMonth(kpr.evMonth, -1))}</th><th colspan="${d.days.length - first}" class="${head} p-1.5">Tháng ${kprMonthText(kpr.evMonth)}</th><th rowspan="2" class="${head} ${sumCol} right-12 z-30">Trừ</th><th rowspan="2" class="${head} ${sumCol} right-0 z-30">Cộng</th></tr><tr>${d.days.map(x => `<th class="border-r border-b border-slate-500 px-0 py-1 min-w-[33px] md:min-w-[25px] leading-tight ${x === d.today ? 'bg-teal-700 text-white' : off(x) ? 'bg-slate-500 text-white' : 'bg-slate-700 text-white'}"><span class="block text-[13px]">${Number(x.slice(8))}</span><span class="block text-[10px] font-normal">${KPR_WEEKDAY[day.get(x)]}</span></th>`).join('')}</tr></thead>
  <tbody>${rows}</tbody></table></div>`;
}
function exportKprEvents() { return downloadFileFromServerGet(`/api/kpi-review/events/export?month=${kpr.evMonth}&scope=${kprView()}`, `NKSK_${kpr.evMonth}.xlsx`); }
function openKprEvent(code, date) { kprEvent = { code: String(code), date, pick: '', percent: '', note: '' }; kprEl('kprEventMsg').textContent = ''; drawKprEvent(); kprEl('kprEventModal').classList.remove('hidden'); }
function closeKprEvent() { kprEvent = null; kprEl('kprEventModal').classList.add('hidden'); }
function drawKprEvent() {
  const s = kprEvent, d = kpr.data, p = d.people.find(x => x.code === s.code), list = d.events.filter(e => e.employeeCode === s.code && e.date === s.date), codes = d.codes[p.block] || [], c = codes.find(x => x.code === s.pick);
  kprEl('kprEventTitle').textContent = `📒 ${p.name} — ngày ${formatDateVN(s.date)}`; kprEl('kprEventSave').classList.toggle('hidden', p.locked);
  const item = (x) => `<label class="flex items-start gap-2 p-1.5 rounded cursor-pointer ${x.code === s.pick ? 'bg-teal-50' : 'hover:bg-gray-50'}"><input type="radio" name="kprCode" ${x.code === s.pick ? 'checked' : ''} data-op-change="setKprEvent" data-arg0="pick" data-arg1="${x.code}" class="mt-0.5"><b class="w-11 shrink-0 ${x.sign < 0 ? 'text-red-700' : 'text-green-700'}">${x.code}</b><span class="flex-1">${kprH(x.name)}</span><span class="whitespace-nowrap font-bold ${x.sign < 0 ? 'text-red-700' : 'text-green-700'}">${x.sign < 0 ? 'Trừ' : 'Cộng'} ${x.min}–${x.max}%</span></label>`;
  kprEl('kprEventBody').innerHTML = `${list.length ? `<div class="border rounded p-2 space-y-1"><b>Đã ghi trong ngày</b>${list.map(e => `<div class="flex items-start justify-between gap-2"><span>${kprChip(e.sign < 0 ? 'r' : 'g', e.code)} ${kprSigned(e)}${kprReward(e)} · ${kprH(e.note)} <span class="text-gray-500">(${kprH(e.byName)}, ${kprH(e.at)})</span></span>${e.canDelete ? `<button type="button" data-op="deleteKprEvent" data-arg0="${e.id}" class="text-red-700 font-bold">Xoá</button>` : ''}</div>`).join('')}</div>` : ''}
  ${p.locked ? '<p class="text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">🔒 Quản lý đã chấm phiếu KPI kỳ này nên nhật ký đã khoá. Muốn sửa thì trả lại phiếu trước.</p>' : `${d.groups.map((g, i) => (!p.groups.includes(i + 1) ? '' : `<fieldset class="border rounded p-2"><legend class="px-1 font-bold">${'ABCDE'[i]}. ${kprH(g)}</legend>${codes.filter(x => x.group === i + 1).map(item).join('')}</fieldset>`)).join('')}
  <div class="grid grid-cols-1 md:grid-cols-4 gap-3 sticky bottom-0 bg-white pt-2 border-t"><label class="font-bold">Tỷ lệ (%)<input type="number" step="0.1" ${c ? `min="${c.min}" max="${c.max}"` : ''} value="${kprH(s.percent)}" required data-op-input="setKprEvent" data-arg0="percent" data-arg-value="1" class="${KPR_IN} mt-1 font-normal"></label><label class="font-bold md:col-span-3">Nguyên nhân<input type="text" maxlength="1000" value="${kprH(s.note)}" required data-op-input="setKprEvent" data-arg0="note" data-arg-value="1" class="${KPR_IN} mt-1 font-normal"></label></div>`}`;
}
function setKprEvent(k, v) { kprEvent[k] = String(v ?? ''); if (k !== 'pick') return; const c = (kpr.data.codes[kpr.data.people.find(x => x.code === kprEvent.code)?.block] || []).find(x => x.code === kprEvent.pick), box = kprEl('kprEventBody'), top = box.scrollTop; if (!kprEvent.percent) kprEvent.percent = String(c.min); drawKprEvent(); box.scrollTop = top; }
async function saveKprEvent(evt) {
  evt.preventDefault(); const s = kprEvent, data = kpr.data, msg = (t) => { if (kprEvent === s) kprEl('kprEventMsg').textContent = t; }; if (!s) return; if (!s.pick) return msg('⛔ Vui lòng chọn mã sự kiện'); msg('');
  try { const d = await kprApi('/events', 'POST', { employeeCode: s.code, date: s.date, code: s.pick, percent: s.percent, note: s.note }); data.events.push(d.event); if (kpr.data === data) { kprDraw(); kprMsg(true, `✅ Đã ghi ${d.event.code} cho ngày ${formatDateVN(s.date)}.${d.event.status === 'PENDING' ? ' Mã khen thưởng chờ phê duyệt mới cộng điểm.' : ''}`); } if (kprEvent === s) closeKprEvent(); } catch (err) { msg(`⛔ ${err.message}`); }
}
async function deleteKprEvent(id) {
  const s = kprEvent, data = kpr.data; if (!confirm('Xoá sự kiện này khỏi nhật ký?')) return;
  try { await kprApi(`/events/${id}`, 'DELETE'); data.events = data.events.filter(e => e.id !== Number(id)); if (kpr.data === data) kprDraw(); if (kprEvent === s) drawKprEvent(); } catch (err) { kprEl('kprEventMsg').textContent = `⛔ ${err.message}`; }
}

// ===== KPI 6 tháng / năm =====
function kprPeriod(scope) {
  const now = new Date().getFullYear(), table = kprPeriodTable(scope), years = [...new Set([now, now - 1, now - 2, kpr.year])].sort((a, b) => b - a), sel = (key, list, v) => `<select data-op-change="setKprPeriod" data-arg0="${key}" data-arg-value="1" aria-label="${key === 'year' ? 'Năm' : 'Kỳ'}" class="border border-gray-300 rounded px-2 py-1.5 bg-white font-bold">${list.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  return `<div class="flex flex-wrap items-center justify-between gap-2"><div class="flex flex-wrap items-center gap-2">${sel('part', [['H1', '6 tháng đầu năm'], ['H2', '6 tháng cuối năm'], ['YEAR', 'Cả năm']], kpr.part)}${sel('year', years.map(y => [y, `Năm ${y}`]), kpr.year)}</div>${kprBtn('exportKprPeriod', '📥 Xuất File', KPR_BTN, [KPR_PERIOD_SCOPE[scope]])}</div>
  <p class="text-gray-600">Điểm kỳ là trung bình cộng các tháng đã hoàn tất. Tháng chưa hoàn tất không tính.</p>
  ${scope === 'period' ? '' : listFindHTML(`kprPeriod-${scope}`)}<div id="kprListBox">${table}</div>`;
}
function kprPeriodTable(scope) {
  const d = kpr.data, rows = scope === 'period' ? d.rows : listFindFilter(`kprPeriod-${scope}`, d.rows, { ...KPR_FIND, draw: () => drawKprList(() => kprPeriodTable(scope)) });
  const cells = (r) => r.scores.map(s => `<td class="p-2 text-center">${kprPct(s) || '<span class="text-gray-400">-</span>'}</td>`).join('');
  return kprTable((scope === 'period' ? '' : kprTh('Mã NV')) + kprTh('Họ Tên', 'min-w-[140px]') + (scope === 'period' ? '' : kprTh('Đơn Vị')) + d.months.map(m => kprTh(`T${Number(m.slice(5))}`, 'text-center')).join('') + kprTh('Số Tháng', 'text-center') + kprTh('Trung Bình', 'text-center') + kprTh('Xếp Loại', 'text-center'), rows.map(r => `<tr class="border-b">${scope === 'period' ? '' : `<td class="p-2">${kprH(r.code)}</td>`}<td class="p-2 font-bold">${kprH(r.name)}</td>${scope === 'period' ? '' : `<td class="p-2">${kprH(r.dept)}</td>`}${cells(r)}<td class="p-2 text-center">${r.count}/${d.months.length}</td><td class="p-2 text-center font-bold text-sm">${kprPct(r.average) || '-'}</td><td class="p-2 text-center">${kprChip('g', r.grade)}</td></tr>`).join(''), d.rows.length ? KPR_NO_MATCH : scope === 'upper' ? 'Bạn chưa là quản lý cấp trên của nhân viên nào' : 'Chưa có dữ liệu', d.months.length + 6);
}
function exportKprPeriod(scope) { return downloadFileFromServerGet(`/api/kpi-review/period?year=${kpr.year}&part=${kpr.part}&scope=${scope}&format=xlsx`, `KPI_${kpr.year}_${kpr.part}.xlsx`); }

// ===== Cấu hình =====
function kprConfig(pane) {
  if (pane === 'elig') return kprElig();
  const { config: c, canEdit, titles } = kpr.data, off = canEdit ? '' : 'disabled', save = canEdit ? `<div class="text-right">${kprBtn('saveKprConfig', '💾 Lưu Cấu Hình', KPR_GO)}</div>` : '';
  if (pane === 'open') return `<label class="flex items-start gap-2 border rounded p-3"><input type="checkbox" ${c.open ? 'checked' : ''} ${off} data-op-change="setKprConfigOpen" data-arg-el="0" class="mt-0.5"><span><b class="text-sm">Mở Đánh Giá KPI cho toàn bộ nhân viên</b><span class="block text-gray-600">Đang tắt thì chỉ Nhân Sự và người quản lý cơ cấu tổ chức nhìn thấy mục này.</span></span></label>${save}`;
  const inp = (path, v, extra = '', cls = KPR_IN) => `<input value="${kprH(v)}" ${off} data-op-input="setKprConfig" data-arg0="${path}" data-arg-value="1" ${extra} class="${cls}">`;
  if (pane === 'grades') return `<p class="text-gray-600">Đạt từ mốc nào thì xếp loại đó. Đây là số đặt sẵn, bạn sửa theo quy định của công ty.</p><div class="space-y-2 max-w-md">${c.grades.map((g, i) => `<div class="flex items-center gap-2"><b>Loại</b>${inp(`grades.${i}.grade`, g.grade, 'aria-label="Tên xếp loại"', 'w-20 border border-gray-300 rounded px-2 py-1 font-bold text-center')}<span>từ</span>${inp(`grades.${i}.from`, g.from, 'type="number" min="0" max="100" step="0.1" aria-label="Mốc điểm"', 'w-24 border border-gray-300 rounded px-2 py-1 text-right')}<span>% trở lên</span>${canEdit ? kprBtn('removeKprConfig', '🗑️', 'text-red-600 px-2', ['grades', i]) : ''}</div>`).join('') || '<p class="text-gray-500">Chưa khai mốc nào, phiếu sẽ không có xếp loại.</p>'}</div>${canEdit ? kprBtn('addKprGrade', '➕ Thêm Loại') : ''}${save}`;
  if (pane === 'codes') return kprCodes(c, canEdit, inp, save);
  const used = new Set(c.forms.flatMap(f => f.titles.map(t => t.toLowerCase()))), rest = titles.filter(t => !used.has(t.toLowerCase()));
  return `${canEdit ? '<p class="text-gray-600">Khi tiêu chuẩn thay đổi: bấm Xuất File ở mẫu cần sửa, sửa trong Excel rồi Nhập File vào đúng mẫu đó. Nhập được cả phiếu KPI của công ty.</p>' : ''}${KPR_CONFIG_NOTE}${c.forms.map((f, i) => { const sum = Math.round(f.criteria.reduce((s, x) => s + Number(x.weight || 0), 0) * 10) / 10; return `<div class="border rounded-lg p-3 space-y-3"><div class="flex flex-wrap items-center justify-between gap-2">${inp(`forms.${i}.name`, f.name, 'aria-label="Tên mẫu"', 'border border-gray-300 rounded px-2 py-1 font-bold text-sm w-64')}<span class="flex flex-wrap items-center gap-2"><b class="${sum === 100 ? 'text-green-700' : 'text-red-700'}">Tổng ${kprPct(sum)}</b>${canEdit ? kprConfigFile('forms', i) : ''}${canEdit && i ? kprBtn('removeKprConfig', '🗑️ Xoá Mẫu', KPR_BAD, ['forms', i]) : ''}</span></div>
  <div>${i ? `<b>Áp dụng cho chức danh</b><div class="flex flex-wrap gap-1.5 mt-1">${f.titles.map((t, k) => `<span class="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold">${kprH(t)}${canEdit ? ` <button type="button" data-op="removeKprTitle" data-arg0="${i}" data-arg1="${k}" aria-label="Bỏ ${kprH(t)}">&times;</button>` : ''}</span>`).join('')}${canEdit ? `<select data-op-change="addKprTitle" data-arg0="${i}" data-arg-value="1" aria-label="Thêm chức danh" class="border border-gray-300 rounded px-2 py-0.5 bg-white"><option value="">➕ Thêm chức danh</option>${rest.map(t => `<option>${kprH(t)}</option>`).join('')}</select>` : ''}</div>` : `<b>Áp dụng cho các chức danh còn lại:</b> <span class="text-gray-600">${rest.map(kprH).join(', ') || 'không còn chức danh nào'}</span>`}</div>
  <div class="space-y-1.5">${f.criteria.map((x, k) => `<div class="flex items-center gap-2"><span class="w-5 text-right">${k + 1}.</span>${inp(`forms.${i}.criteria.${k}.name`, x.name, 'aria-label="Tên tiêu chuẩn"')}${inp(`forms.${i}.criteria.${k}.weight`, x.weight, 'type="number" min="0" max="100" step="0.1" aria-label="Điểm chuẩn"', 'w-20 border border-gray-300 rounded px-2 py-1 text-right font-bold')}<span>%</span><select ${off} data-op-change="setKprConfig" data-arg0="forms.${i}.criteria.${k}.group" data-arg-value="1" aria-label="Nhóm mã nhật ký" title="Mã nhật ký nhóm này trừ hoặc cộng vào tiêu chuẩn" class="border border-gray-300 rounded px-1 py-1 bg-white"><option value="">Không gắn mã</option>${[1, 2, 3, 4, 5].map(g => `<option value="${g}" ${Number(x.group) === g ? 'selected' : ''}>Mã nhóm ${'ABCDE'[g - 1]}</option>`).join('')}</select>${canEdit ? kprBtn('removeKprConfig', '🗑️', 'text-red-600 px-1', [`forms.${i}.criteria`, k]) : ''}</div>`).join('')}</div>${canEdit ? kprBtn('addKprCriterion', '➕ Thêm Tiêu Chuẩn', KPR_BTN, [i]) : ''}</div>`; }).join('')}${canEdit ? kprBtn('addKprForm', '➕ Thêm Mẫu') : ''}${save}`;
}
const KPR_CONFIG_NOTE = '<p class="text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">Thay đổi áp dụng cho kỳ KPI mở sau khi lưu. Kỳ đang mở hoặc đã khoá giữ nguyên như lúc mở.</p>';
const kprConfigFile = (kind, i = '') => `${kprBtn('exportKprConfig', '📥 Xuất File', KPR_BTN, [kind, i])}<label class="${KPR_BTN} cursor-pointer">📤 Nhập File<input type="file" accept=".xlsx" class="hidden" data-op-change="onKprConfigFile" data-arg0="${kind}" data-arg1="${i}" data-arg-event="2"></label>`;
function kprCodes(c, canEdit, inp, save) {
  const off = canEdit ? '' : 'disabled', sel = (path, v, list, label) => `<select ${off} data-op-change="setKprConfig" data-arg0="${path}" data-arg-value="1" aria-label="${label}" class="border border-gray-300 rounded px-1 py-1 bg-white">${list.map(([k, l]) => `<option value="${k}" ${String(v) === String(k) ? 'selected' : ''}>${l}</option>`).join('')}</select>`, num = 'w-16 border border-gray-300 rounded px-2 py-1 text-right';
  return `<div class="flex flex-wrap items-center justify-between gap-2"><span class="text-gray-600">Mã trừ, cộng dùng khi ghi Nhật Ký Sự Kiện. Mã cộng phải được phê duyệt mới tính điểm. Nhập được cả file "Nhật ký sự kiện phát sinh" của công ty.</span>${canEdit ? `<span class="flex gap-2">${kprConfigFile('codes')}</span>` : ''}</div>${KPR_CONFIG_NOTE}
  ${kprTable(kprTh('Mã') + kprTh('Nhóm') + kprTh('Nội Dung Sự Kiện', 'w-full min-w-[280px]') + kprTh('Trừ / Cộng') + kprTh('Từ (%)') + kprTh('Đến (%)') + kprTh(''), c.codes.map((x, i) => `<tr class="border-b ${kpr.data.changed?.has(String(x.code).toLowerCase()) ? 'bg-amber-50' : ''}"><td class="p-1">${inp(`codes.${i}.code`, x.code, 'aria-label="Mã"', 'w-20 border border-gray-300 rounded px-2 py-1 font-bold')}</td><td class="p-1">${sel(`codes.${i}.group`, x.group, kpr.data.groups.map((g, k) => [k + 1, `${'ABCDE'[k]}. ${kprH(g)}`]), 'Nhóm').replace('class="', 'class="max-w-[11rem] ')}</td><td class="p-1">${inp(`codes.${i}.name`, x.name, `aria-label="Nội dung" title="${kprH(x.name)}"`)}</td><td class="p-1">${sel(`codes.${i}.sign`, x.sign, [[-1, 'Trừ'], [1, 'Cộng']], 'Trừ hay cộng')}</td><td class="p-1">${inp(`codes.${i}.min`, x.min, 'type="number" min="0" max="100" step="0.1" aria-label="Từ"', num)}</td><td class="p-1">${inp(`codes.${i}.max`, x.max, 'type="number" min="0" max="100" step="0.1" aria-label="Đến"', num)}</td><td class="p-1">${canEdit ? kprBtn('removeKprConfig', '🗑️', 'text-red-600 px-1', ['codes', i]) : ''}</td></tr>`).join(''), 'Chưa có mã nào', 7)}${canEdit ? kprBtn('addKprCode', '➕ Thêm Mã') : ''}${save}`;
}
function addKprCode() { kpr.data.config.codes.push({ code: '', group: 1, name: '', sign: -1, min: 1, max: 10 }); kprTouch(); }
function exportKprConfig(kind, i) {
  const f = kpr.data.config.forms[Number(i)]; if (kpr.dirty || (kind === 'forms' && !f?.id)) return kprMsg(false, '⛔ Vui lòng bấm Lưu Cấu Hình trước, rồi mới xuất file.');
  return kind === 'codes' ? downloadFileFromServerGet('/api/kpi-review/config/codes/export', 'KPI_BangMaNhatKy.xlsx') : downloadFileFromServerGet(`/api/kpi-review/config/forms/${encodeURIComponent(f.id)}/export`, 'KPI_TieuChuan.xlsx');
}
// Đọc file rồi điền vào màn hình để xem lại; bấm Lưu Cấu Hình mới áp dụng.
async function onKprConfigFile(kind, i, evt) {
  const file = evt.target.files[0], data = kpr.data, form = data.config.forms[Number(i)]; evt.target.value = ''; if (!file) return; const body = new FormData(); body.append('file', file);
  let d; try { const res = await fetch(`/api/kpi-review/config/parse?kind=${kind}`, { method: 'POST', body }); if (res.status === 401) return handleSessionExpired(); d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không đọc được file'); } catch (err) { if (kpr.data === data) kprMsg(false, `⛔ ${err.message}`); return; }
  if (kpr.data !== data || (kind === 'forms' && !data.config.forms.includes(form))) return;
  const text = kind === 'codes' ? kprMergeCodes(data, d.codes) : kprMergeCriteria(form, d.criteria); kprTouch(); kprMsg(true, `📄 ${file.name}: ${text} Xem lại rồi bấm Lưu Cấu Hình để áp dụng.`);
}
function kprMergeCodes(data, list) {
  const now = data.config.codes, key = (c) => String(c.code).toLowerCase(), same = (a, b) => ['group', 'sign', 'min', 'max', 'name'].every(k => String(a[k]) === String(b[k])), inFile = new Set(list.map(key)); let add = 0, edit = 0; data.changed = new Set();
  for (const c of list) { const at = now.findIndex(x => key(x) === key(c)); if (at < 0) { now.push(c); add++; data.changed.add(key(c)); } else if (!same(now[at], c)) { now[at] = { ...c, code: now[at].code }; edit++; data.changed.add(key(c)); } }
  const kept = now.filter(c => !inFile.has(key(c))).map(c => c.code); return `đọc được ${list.length} mã, ${add} mã mới, ${edit} mã thay đổi (tô vàng).${kept.length ? ` Không có trong file nên giữ nguyên: ${kept.join(', ')}.` : ''}`;
}
// Tiêu chuẩn trùng tên, hoặc cùng vị trí khi số tiêu chuẩn không đổi, giữ mã nội bộ và nhóm mã đang gắn.
function kprMergeCriteria(form, list) {
  const old = form.criteria, norm = (s) => String(s).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(), used = new Set(), moved = [], take = (fn) => { const at = old.findIndex((c, k) => !used.has(k) && fn(c, k)); if (at >= 0) used.add(at); return old[at]; };
  const exact = list.map(n => take(c => norm(c.name) === norm(n.name))); form.criteria = list.map((n, k) => { const o = exact[k] || (list.length === old.length ? take((c, i) => i === k) : null); if (o && !exact[k] && n.group === undefined && o.group) moved.push(`${n.name} (nhóm ${'ABCDE'[o.group - 1]})`); return { ...(o?.id ? { id: o.id } : {}), name: n.name, weight: n.weight, group: n.group === undefined ? o?.group ?? null : n.group }; });
  const free = form.criteria.filter(c => !c.group).map(c => c.name); return `đọc được ${list.length} tiêu chuẩn vào "${form.name}".${free.length ? ` Chưa gắn nhóm mã nhật ký: ${free.join(', ')}.` : ''}${moved.length ? ` Tên khác tiêu chuẩn cũ nên tạm giữ nhóm mã theo vị trí, vui lòng kiểm tra: ${moved.join(', ')}.` : ''}`;
}
const kprAt = (path) => String(path).split('.').reduce((o, k) => o[k], kpr.data.config);
const kprTouch = () => { kpr.dirty = true; kprDraw(); };
function setKprConfig(path, v) { const k = path.split('.'), last = k.pop(); kprAt(k.join('.'))[last] = v; kpr.dirty = true; }
function removeKprConfig(path, i) { kprAt(path).splice(Number(i), 1); kprTouch(); }
function addKprGrade() { kpr.data.config.grades.push({ grade: '', from: '' }); kprTouch(); }
function addKprCriterion(i) { kpr.data.config.forms[Number(i)].criteria.push({ name: '', weight: '', group: null }); kprTouch(); }
function addKprForm() { kpr.data.config.forms.push({ name: 'Mẫu mới', titles: [], criteria: kpr.data.config.forms[0].criteria.map(c => ({ ...c })) }); kprTouch(); }
function addKprTitle(i, t) { if (t) { kpr.data.config.forms[Number(i)].titles.push(t); kprTouch(); } }
function removeKprTitle(i, k) { kpr.data.config.forms[Number(i)].titles.splice(Number(k), 1); kprTouch(); }
function setKprConfigOpen(el) { kpr.data.config.open = el.checked; kpr.dirty = true; }
async function saveKprConfig() { const data = kpr.data, body = kprEl('kprBody'); body.inert = true; try { const d = await kprApi('/config', 'PUT', data.config); if (kpr.data !== data) return; kpr.data = { ...data, ...d, changed: null }; kpr.dirty = false; if (kprPane() === 'elig') await kprLoad(); else kprDraw(); kprMsg(true, '✅ Đã lưu cấu hình.'); } catch (err) { if (kpr.data === data) kprMsg(false, `⛔ ${err.message}`); } finally { body.inert = false; } }

// ===== Nhập từ Excel =====
async function onKprFiles(evt) {
  const files = [...evt.target.files]; evt.target.value = ''; if (!files.length) return; if (files.length > 30) return alert('⛔ Mỗi lần nhập tối đa 30 file, vui lòng chia nhỏ.'); if (!kprLeave()) return;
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
  kprEl('kprImportBody').innerHTML = kprTable(['File', 'Nhân Viên', 'Tháng', 'Công Việc', 'Tự Đánh Giá', 'Kết Quả'].map(t => kprTh(t)).join(''), st.items.map(x => `<tr class="border-b align-top"><td class="p-2">${kprH(x.file)}</td><td class="p-2 font-bold">${x.person ? `${kprH(x.person.name)} (${kprH(x.person.code)})` : ''}</td><td class="p-2">${x.item ? kprMonthText(x.item.month) : ''}</td><td class="p-2">${x.item ? x.tasks : ''}</td><td class="p-2">${kprPct(x.selfTotal)}</td><td class="p-2">${x.error ? `<b class="text-red-700">⛔ ${kprH(x.error)}</b>` : x.done ? '<b class="text-green-700">✅ Đã nhập</b>' : x.status || `Sẵn sàng${x.warn.length ? `, ${kprH(x.warn.join(', '))}` : ''}`}</td></tr>`).join(''), '', 6);
}
async function saveKprImport() {
  const st = kprImport; if (!st || st.busy) return; st.busy = true; drawKprImport();
  for (const x of st.items.filter(i => i.item && !i.done)) { try { await kprApi('/import', 'POST', x.item); x.done = true; } catch (err) { x.error = err.message; x.item = null; } if (kprImport === st) drawKprImport(); }
  st.busy = false; if (kprImport === st) drawKprImport(); if (['plan', 'staff', 'hr'].includes(kprPane()) && !kpr.open) await kprLoad();
}
function closeKprImport() { kprImport = null; kprEl('kprImportModal').classList.add('hidden'); }

// ===== Nhập File nhật ký sự kiện: xem trước từng thay đổi rồi mới ghi =====
let kprEvImport = null; // { file, busy, month, rows, items, saved, error }
const KPR_EV_ACTION = { ADD: ['g', 'Thêm'], EDIT: ['a', 'Sửa'], DELETE: ['r', 'Xoá'], SAME: ['x', 'Giữ nguyên'], ERROR: ['r', 'Lỗi'] };
async function onKprEventFile(evt) {
  const file = evt.target.files[0]; evt.target.value = ''; if (!file) return;
  const st = kprEvImport = { file: file.name, busy: true, month: kpr.evMonth, items: [] }, form = new FormData(); form.append('file', file); drawKprEvImport(); kprEl('kprEvImportModal').classList.remove('hidden');
  try { const res = await fetch(`/api/kpi-review/events/parse?month=${st.month}`, { method: 'POST', body: form }); if (res.status === 401) return handleSessionExpired(); const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không đọc được file'); st.rows = d.rows; st.kind = d.kind; st.items = d.items; } catch (err) { st.error = err.message; }
  st.busy = false; if (kprEvImport === st) drawKprEvImport();
}
function drawKprEvImport() {
  const st = kprEvImport, n = (a) => st.items.filter(x => x.action === a).length, todo = n('ADD') + n('EDIT') + n('DELETE'), b = kprEl('kprEvImportSave'), one = (e) => (e ? `${formatDateVN(e.date)} · <b>${kprH(e.text)}</b> · ${kprH(e.note)}` : '');
  b.textContent = `💾 Nhập ${todo} Thay Đổi`; b.disabled = st.busy || st.saved || !todo; b.classList.toggle('opacity-50', b.disabled); b.classList.toggle('hidden', !!st.saved);
  const chips = ['ADD', 'EDIT', 'DELETE', 'SAME', 'ERROR'].filter(n).map(a => kprChip(KPR_EV_ACTION[a][0], `${KPR_EV_ACTION[a][1]}: ${n(a)}`)).join(' '), rows = st.items.filter(x => x.action !== 'SAME').sort((x, y) => (y.action === 'ERROR') - (x.action === 'ERROR') || x.line - y.line);
  kprEl('kprEvImportBody').innerHTML = `<p class="mb-2">File <b>${kprH(st.file)}</b>, nhật ký tháng <b>${kprMonthText(st.month)}</b></p>${st.error ? `<p class="text-red-700 font-bold">⛔ ${kprH(st.error)}</p>` : st.busy ? '<p>⏳ Đang xử lý...</p>' : `<div class="flex flex-wrap gap-1 mb-2">${chips}</div>${st.saved ? `<p class="mb-2 font-bold text-green-700">✅ Đã ghi ${st.items.filter(x => x.done).length} thay đổi${n('ERROR') ? `, ${n('ERROR')} dòng lỗi chưa ghi. Sửa trong file rồi nhập lại, dòng đã ghi không bị trùng.` : '.'}</p>` : n('ERROR') ? '<p class="mb-2 text-amber-800">Dòng lỗi sẽ được bỏ qua, các dòng còn lại vẫn nhập được.</p>' : ''}${kprTable(['Dòng', 'Nhân Viên', 'Việc', 'Nội Dung'].map(t => kprTh(t)).join(''), rows.map(x => `<tr class="border-b align-top"><td class="p-2">${x.line}</td><td class="p-2 font-bold">${x.person ? `${kprH(x.person.name)} (${kprH(x.person.code)})` : ''}</td><td class="p-2">${kprChip(...KPR_EV_ACTION[x.action])}</td><td class="p-2">${x.error ? `<b class="text-red-700">⛔ ${kprH(x.error)}</b>` : x.old && x.next ? `<span class="line-through text-gray-500">${one(x.old)}</span><br>${one(x.next)}` : one(x.next || x.old)}</td></tr>`).join(''), 'File giống nhật ký đang có, không có gì thay đổi.', 4)}`}`;
}
async function saveKprEvImport() {
  const st = kprEvImport; if (!st || st.busy || st.saved) return; st.busy = true; drawKprEvImport();
  try { const d = await kprApi('/events/import', 'POST', { month: st.month, rows: st.rows, kind: st.kind }); st.items = d.items; st.saved = true; } catch (err) { st.error = err.message; }
  st.busy = false; if (kprEvImport === st) drawKprEvImport(); if (kprPane() === 'events') await kprLoad();
}
function closeKprEvImport() { kprEvImport = null; kprEl('kprEvImportModal').classList.add('hidden'); }
