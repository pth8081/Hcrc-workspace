// public/js/module-conghop-xepca.js — v33.32: màn Tự Động Phân Ca (tiêu chí → bản nháp → kiểm tra → lưu & sử dụng) và chú thích ký hiệu trên lịch ca.
// Quy tắc xếp và kiểm nằm ở module-conghop-xepca-core.js (RosterCore), dữ liệu qua /api/shift-roster/auto.
const HAC_SHIFT_COLORS = ['bg-sky-100 text-sky-800', 'bg-amber-100 text-amber-900', 'bg-violet-100 text-violet-800', 'bg-rose-100 text-rose-800', 'bg-lime-100 text-lime-900', 'bg-cyan-100 text-cyan-900'];
const HAC_OFF_CLS = 'bg-gray-100 text-gray-600', HAC_LEAVE_CLS = 'bg-green-100 text-green-800';
const HAC_WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
let hacAutoOpen = false; // hộp đang mở, kể cả lúc còn đang tải
let hacAuto = null; // { data, w, positions, rules, keep, step, issues, stats, rev, dirty, busy, savedAt }

// Bảng giải thích ký hiệu, dùng cho cả bảng nháp lẫn bảng lịch đang dùng. shifts: mẫu ca của siêu thị.
function hacRosterLegendHTML(shifts, draft) {
  const chip = (cls, text) => `<span class="inline-block min-w-[2.25rem] text-center px-1.5 py-0.5 rounded font-bold ${cls}">${escapeHtml(text)}</span>`;
  const row = (c, name, note) => `<div class="flex items-start gap-2">${c}<span><b>${escapeHtml(name)}</b>${note ? `<span class="text-gray-600">. ${escapeHtml(note)}</span>` : ''}</span></div>`;
  const S = RosterCore.SYMBOLS;
  return `<details open class="border rounded p-2 bg-white text-xs mt-2"><summary class="font-bold cursor-pointer">Chú thích ký hiệu</summary><div class="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-3 mt-2">
    <div class="space-y-1.5"><b class="text-gray-700">Ca làm</b>${(shifts || []).map((t, i) => row(chip(draft ? HAC_SHIFT_COLORS[i % HAC_SHIFT_COLORS.length] : 'bg-gray-50 text-teal-800 border', t.shiftCode), t.shiftName, hacShiftTimes(t))).join('')}</div>
    <div class="space-y-1.5"><b class="text-gray-700">Ngày nghỉ</b>${Object.entries(S).map(([k, [s, name, note]]) => row(chip(k === 'OFF' ? HAC_OFF_CLS : HAC_LEAVE_CLS, s), name, note)).join('')}</div>
    <div class="space-y-1.5"><b class="text-gray-700">Dấu khác</b>${row('<span class="font-bold px-1">½</span>', 'Có đơn nghỉ nửa ngày hoặc theo giờ', 'Vẫn có ca, để chuột vào ô để xem.')}${row('<span class="px-1">🔁</span>', 'Đã duyệt đổi ca')}${row('<span class="px-1">📍</span>', 'Ca ở siêu thị khác')}
      ${draft ? `${row('<span class="bg-red-100 text-red-800 font-bold rounded px-1.5">3/4</span>', 'Ca đang thiếu người', 'Số người theo thứ tự ca.')}${row('<span class="px-1">🔒</span>', 'Ô mờ là ngày đã qua hoặc kỳ lương đã chốt', 'Không sửa ở đây.')}<p class="text-gray-600"><b>Công</b> = số ca + số ngày nghỉ hưởng lương. Đơn nghỉ từ 7 ngày đã trừ ngày nghỉ tuần.</p>` : ''}</div></div></details>`;
}

const hacAutoBox = () => document.getElementById('hacAutoBox');
function hacAutoShow(on) {
  hacAutoOpen = on;
  hacAutoBox().classList.toggle('hidden', !on);
  ['btnHacAutoRoster', 'hacRosterToolbar', 'hacRosterImportStatus', 'hacRosterGridWrap'].forEach(id => document.getElementById(id).classList.toggle('hidden', on));
}
async function hacAutoCall(url, body) {
  const res = await fetch(`/api/shift-roster${url}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  if (res.status === 401) { handleSessionExpired(); throw new Error('Hết phiên làm việc'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Máy chủ không xử lý được');
  return data;
}
// ---- Bước 1: tiêu chí ----
async function openHacAutoRoster() {
  if (hacAutoOpen) return;
  const q = hacRosterQuery();
  if (hacRosterCompanyWide() && !q.get('store')) return alert('⛔ Vui lòng chọn siêu thị trước.');
  if (!q.get('from') || !q.get('to')) return alert('⛔ Vui lòng chọn Từ Ngày và Đến Ngày.');
  hacAutoShow(true);
  await loadHacAuto(`/auto?${q}`);
}
async function loadHacAuto(url) {
  hacAutoBox().innerHTML = '<p class="text-center text-gray-600 py-4">⏳ Đang tải dữ liệu nhân viên và ca...</p>';
  try {
    const data = await hacAutoCall(url);
    const src = data.config, rules = RosterCore.cleanRules({ ...(src?.rules || {}), target: RosterCore.defaultTarget(data.days, data.standardDays) });
    hacAuto = { data, rules, keep: true, step: 'SETUP', rev: data.draft?.rev || null, positions: hacAutoPositions(data, src?.positions, rules), dirty: false };
    renderHacAutoSetup();
  } catch (e) {
    hacAuto = null; hacAutoShow(false);
    document.getElementById('hacRosterImportStatus').textContent = `⛔ ${e.message}`;
  }
}
const hacAutoUsable = (data) => data.templates.filter(t => data.usable.includes(t.id));
// Cấu hình lần trước còn đủ các ca thì dùng lại, vị trí mới hoặc bộ ca đã đổi thì gợi ý theo số người.
function hacAutoPositions(data, saved, rules) {
  const count = new Map(); data.employees.forEach(e => count.set(e.title, (count.get(e.title) || 0) + 1));
  return [...count.keys()].sort((a, b) => count.get(b) - count.get(a) || a.localeCompare(b, 'vi')).map(title => {
    const old = (saved || []).find(x => x.title === title), same = old && data.usable.every(id => Array.isArray(old.need?.[id]));
    return { title, mode: old?.mode || 'AUTO', need: same ? old.need : RosterCore.suggestNeed(count.get(title), hacAutoUsable(data), data.days.length, rules.target), shift: data.usable.includes(old?.shift) ? old.shift : data.usable[0], off: old?.off || [0] };
  });
}
function hacAutoEnough(pos) {
  const w = RosterCore.buildWorld(hacAuto.data), group = RosterCore.groupOf(w, pos.title); let need = 0, have = 0;
  for (let d = w.from; d < w.to; d++) if (w.all[d] >= hacAuto.data.today) w.usable.forEach(v => { need += RosterCore.needOf(w, pos, v, d); });
  group.forEach(p => { have += RosterCore.dutyOf(w, p, hacAuto.rules).need; });
  return need <= have ? `<span class="text-green-700 font-semibold">✅ Cần ${need} lượt ca, có ${have}</span>` : `<span class="text-red-700 font-semibold">⚠️ Cần ${need} lượt ca, chỉ có ${have}</span>`;
}
function renderHacAutoSetup() {
  const { data, positions, rules, draft } = { ...hacAuto, draft: hacAuto.data.draft }, shifts = hacAutoUsable(data), count = (t) => data.employees.filter(e => e.title === t).length;
  const num = (id, v, max, step) => `<input type="number" id="${id}" value="${v}" min="0" max="${max}" ${step ? `step="${step}"` : ''} class="w-16 border rounded p-1 text-center">`;
  const tick = (id, on, title, sub, lock) => `<label class="flex items-start gap-2"><input type="checkbox" ${id ? `id="${id}"` : ''} ${on ? 'checked' : ''} ${lock ? 'disabled' : ''} class="mt-0.5"><span><b>${title}</b>${lock ? ' <span class="text-gray-600">(luôn bật)</span>' : ''}<span class="block text-gray-700">${sub}</span></span></label>`;
  hacAutoBox().innerHTML = `<div class="border border-teal-300 rounded-lg bg-white p-3 space-y-4 text-xs">
    <div class="flex items-center justify-between gap-2"><h3 class="font-bold text-base">✨ Tự Động Phân Ca, ${escapeHtml(data.store)}</h3><button type="button" data-op="closeHacAuto" aria-label="Đóng" class="text-gray-500 hover:text-gray-700 text-xl leading-none px-2">✕</button></div>
    ${draft ? `<div class="border border-amber-300 bg-amber-50 text-amber-900 rounded p-2 flex flex-wrap items-center justify-between gap-2"><span>📝 Đang có bản nháp từ ${formatDateVN(draft.from)} đến ${formatDateVN(draft.to)} do <b>${escapeHtml(draft.byName)}</b> lưu ${escapeHtml(draft.at)}${draft.partial ? ', đã dùng một phần' : ''}. Tạo bản mới rồi lưu sẽ thay bản này.</span><button type="button" data-op="openHacAutoDraft" class="bg-amber-600 text-white px-3 py-1.5 rounded font-bold hover:bg-amber-700">Mở Bản Nháp</button></div>` : ''}
    <div class="flex flex-wrap items-end gap-2"><div><label class="block font-semibold text-gray-600 mb-1" for="hacAutoFrom">Từ Ngày</label><input type="date" id="hacAutoFrom" value="${data.days[0]}" class="border p-1.5 rounded"></div>
      <div><label class="block font-semibold text-gray-600 mb-1" for="hacAutoTo">Đến Ngày</label><input type="date" id="hacAutoTo" value="${data.days.at(-1)}" class="border p-1.5 rounded"></div>
      <button type="button" data-op="reloadHacAuto" class="border border-teal-600 text-teal-700 bg-white px-3 py-1.5 rounded font-bold hover:bg-teal-50">Đổi Khoảng Ngày</button>
      ${data.days[0] < data.today ? '<span class="text-gray-700">Ngày đã qua giữ nguyên, chỉ xếp từ hôm nay.</span>' : ''}</div>
    <div id="hacAutoSetup" data-op-change="readHacAutoSetup" class="space-y-4">
      <div class="border rounded-lg p-3 space-y-2"><b class="text-sm">1. Số người cần cho mỗi ca, theo vị trí</b><p class="text-gray-700">Vị trí lấy từ Cơ Cấu Tổ Chức. Hệ thống gợi ý sẵn theo số người, sửa được và nhớ cho lần sau. Ô đầu là thứ 2 đến thứ 6, ô sau là thứ 7, chủ nhật, ngày lễ.</p>
        <div class="overflow-x-auto"><table class="w-full"><thead><tr class="bg-gray-50 border-b"><th class="p-2 text-left">Vị Trí</th><th class="p-2">Số Người</th><th class="p-2 text-left">Cách Xếp</th>${shifts.map(t => `<th class="p-2 whitespace-nowrap">${escapeHtml(t.shiftCode)}<div class="font-normal text-gray-600">${escapeHtml(hacShiftTimes(t))}</div></th>`).join('')}<th class="p-2 text-left">Đủ Người Không</th></tr></thead><tbody>${positions.map((p, i) => `<tr class="border-b">
          <td class="p-2 font-bold">${escapeHtml(p.title || 'Chưa có chức danh')}</td><td class="p-2 text-center">${count(p.title)}</td>
          <td class="p-2"><select id="hacAutoMode_${i}" aria-label="Cách xếp ${escapeHtml(p.title)}" class="border rounded p-1 bg-white">${[['AUTO', 'Xếp tự động'], ['FIXED', 'Phân ca riêng'], ['MANUAL', 'Tự phân tay']].map(([k, v]) => `<option value="${k}" ${p.mode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
          ${p.mode === 'AUTO' ? `${shifts.map(t => `<td class="p-2 text-center whitespace-nowrap">${[0, 1].map(k => `<input type="number" min="0" max="500" id="hacAutoNeed_${i}_${t.id}_${k}" value="${p.need[t.id]?.[k] ?? 0}" aria-label="${escapeHtml(p.title)}, ca ${escapeHtml(t.shiftCode)}, ${k ? 'cuối tuần và lễ' : 'ngày thường'}" class="w-14 border rounded p-1 text-center">`).join(' ')}</td>`).join('')}<td class="p-2" id="hacAutoEnough_${i}">${hacAutoEnough(p)}</td>`
    : p.mode === 'FIXED' ? `<td class="p-2" colspan="${shifts.length + 1}"><div class="flex flex-wrap items-center gap-2"><span>Ca cố định</span><select id="hacAutoShift_${i}" aria-label="Ca cố định" class="border rounded p-1 bg-white">${shifts.map(t => `<option value="${t.id}" ${p.shift === t.id ? 'selected' : ''}>${escapeHtml(t.shiftCode)}, ${escapeHtml(hacShiftTimes(t))}</option>`).join('')}</select><span>nghỉ</span>${[1, 2, 3, 4, 5, 6, 0].map(n => `<label class="flex items-center gap-1"><input type="checkbox" id="hacAutoOff_${i}_${n}" ${p.off.includes(n) ? 'checked' : ''}>${HAC_WEEKDAYS[n]}</label>`).join('')}</div></td>`
      : `<td class="p-2 text-gray-700" colspan="${shifts.length + 1}">Giữ lịch đang có, quản lý tự bấm từng ô trong bản nháp.</td>`}</tr>`).join('')}</tbody></table></div></div>
      <div class="border rounded-lg p-3 space-y-2"><b class="text-sm">2. Tiêu chí phân ca</b><div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${tick('', 1, 'Không trùng ca', 'Mỗi người một ca mỗi ngày.', 1)}${tick('', 1, 'Không xếp vào ngày nghỉ phép đã duyệt', 'Ngày nghỉ được tính vào số công cần đủ.', 1)}
        ${tick('hacAutoOnTarget', rules.on.target, 'Đủ công cho từng người', `Mục tiêu ${num('hacAutoTarget', rules.target, 62)} công mỗi người trong khoảng ngày này.`)}
        ${tick('hacAutoOnSpread', rules.on.spread, 'Chia đều công trong cùng vị trí', `Cảnh báo khi hai người lệch quá ${num('hacAutoSpread', rules.spread, 10)} công.`)}
        ${tick('hacAutoOnRun', rules.on.maxRun, 'Có ngày nghỉ mỗi tuần', `Không làm quá ${num('hacAutoRun', rules.maxRun, 31)} ngày liền.`)}
        ${tick('hacAutoOnRest', rules.on.minRest, 'Nghỉ giữa hai ca', `Ít nhất ${num('hacAutoRest', rules.minRest, 24, '0.5')} giờ, tránh ca chiều hôm trước rồi ca sáng hôm sau.`)}
        ${tick('hacAutoFair', rules.fair, 'Chia đều các ca và ngày cuối tuần', 'Không để một người toàn ca chiều hay toàn cuối tuần.')}${tick('hacAutoStable', rules.stable, 'Giữ ca ổn định', 'Hạn chế đổi ca liên tục giữa các ngày.')}</div></div>
      <div class="border rounded-lg p-3 space-y-2"><b class="text-sm">3. Lịch đã có trong khoảng này</b><div class="flex flex-wrap gap-4"><label class="flex items-center gap-1"><input type="radio" name="hacAutoKeep" id="hacAutoKeepYes" ${hacAuto.keep ? 'checked' : ''}>Giữ ca đã phân, chỉ xếp thêm ngày còn trống</label><label class="flex items-center gap-1"><input type="radio" name="hacAutoKeep" ${hacAuto.keep ? '' : 'checked'}>Xếp lại từ đầu</label></div></div>
    </div>
    <div class="flex items-center justify-end gap-2"><span id="hacAutoProgress" role="status" class="text-gray-700"></span><button type="button" data-op="closeHacAuto" class="bg-gray-200 text-gray-800 px-4 py-1.5 rounded font-bold hover:bg-gray-300">Đóng</button><button type="button" id="hacAutoRunBtn" data-op="runHacAuto" class="bg-teal-600 text-white px-4 py-1.5 rounded font-bold hover:bg-teal-700 disabled:opacity-50">✨ Tạo Bản Nháp</button></div></div>`;
}
function readHacAutoSetup() {
  const $ = (id) => document.getElementById(id), val = (id) => $(id)?.value, on = (id) => !!$(id)?.checked; let redraw = false;
  hacAuto.rules = RosterCore.cleanRules({ target: val('hacAutoTarget'), spread: val('hacAutoSpread'), maxRun: val('hacAutoRun'), minRest: val('hacAutoRest'), fair: on('hacAutoFair'), stable: on('hacAutoStable'), on: { target: on('hacAutoOnTarget'), spread: on('hacAutoOnSpread'), maxRun: on('hacAutoOnRun'), minRest: on('hacAutoOnRest') } });
  hacAuto.keep = on('hacAutoKeepYes');
  hacAuto.positions.forEach((p, i) => {
    const mode = val(`hacAutoMode_${i}`); if (mode !== p.mode) { p.mode = mode; redraw = true; return; }
    if (mode === 'AUTO') hacAuto.data.usable.forEach(id => { p.need[id] = [0, 1].map(k => Math.max(0, Math.round(Number(val(`hacAutoNeed_${i}_${id}_${k}`)) || 0))); });
    if (mode === 'FIXED') { p.shift = Number(val(`hacAutoShift_${i}`)); p.off = [0, 1, 2, 3, 4, 5, 6].filter(n => on(`hacAutoOff_${i}_${n}`)); }
  });
  if (redraw) return renderHacAutoSetup();
  hacAuto.positions.forEach((p, i) => { const el = $(`hacAutoEnough_${i}`); if (el) el.innerHTML = hacAutoEnough(p); });
}
function reloadHacAuto() {
  const from = document.getElementById('hacAutoFrom').value, to = document.getElementById('hacAutoTo').value;
  if (!from || !to) return alert('⛔ Vui lòng chọn Từ Ngày và Đến Ngày.');
  return loadHacAuto(`/auto?${new URLSearchParams({ store: hacAuto.data.store, from, to })}`);
}
// Mở (hoặc tải lại) bản nháp cùng lịch thật mới nhất. Sau mỗi lần ghi lỗi phải tải lại rồi mới cho sửa tiếp: lịch thật có thể đã đổi một phần
// mà màn hình không biết, sửa trên dữ liệu cũ thì máy chủ sẽ hiểu nhầm là người khác vừa đổi.
async function openHacAutoDraft(note = '') {
  const st = hacAuto; if (!st || st.busy) return;
  try {
    const { store, days } = st.data, data = await hacAutoCall(`/auto?${new URLSearchParams({ store, draft: '1', from: days[0], to: days.at(-1) })}`);
    if (hacAuto !== st) return;
    if (!data.draft) { st.dirty = false; closeHacAuto(); document.getElementById('hacRosterImportStatus').textContent = `${note} Bản nháp đã được dùng hoặc đã bỏ.`.trim(); return; }
    const rules = RosterCore.cleanRules(data.draft.rules);
    hacAuto = { data, rules, keep: true, step: 'DRAFT', rev: data.draft.rev, positions: hacAutoPositions(data, data.draft.positions, rules), dirty: false };
    hacAutoOpenDraft(note);
  } catch (e) {
    if (hacAuto !== st) return;
    if (st.step !== 'DRAFT') { document.getElementById('hacAutoProgress').textContent = `⛔ ${e.message}`; return; }
    st.stale = true; st.issues = null; st.note = `${note} ⛔ Chưa tải lại được bản nháp: ${e.message}. Bấm Tải Lại Bản Nháp để tiếp tục.`.trim(); renderHacAutoDraft();
  }
}
function hacAutoOpenDraft(note) {
  const d = hacAuto.data.draft, fresh = hacAuto.data.employees.filter(e => !d.rows[e.code]).length;
  hacAuto.w = RosterCore.buildWorld(hacAuto.data);
  const m = RosterCore.mergeDraft(hacAuto.w, d.rows, d.base, true);
  hacAuto.note = [note, fresh ? `⚠️ Có ${fresh} nhân viên mới chưa xếp ca.` : '', m.lost.length ? `⚠️ ${m.lost.length} ô dùng ca không còn áp dụng, đã để OFF, cần xếp lại.` : '', m.kept.length ? `${m.kept.length} ô lấy theo lịch vừa được phân sau lúc lưu nháp.` : '', m.clash.length ? `⚠️ ${m.clash.length} ô khác với lịch vừa được người khác đổi, đang giữ theo bản nháp.` : ''].filter(Boolean).join(' ');
  hacAuto.dirty = !!(fresh || m.lost.length || m.kept.length || m.clash.length); hacAuto.step = 'DRAFT'; hacAuto.issues = null;
  hacAutoRecount(); renderHacAutoDraft();
}
async function runHacAuto() {
  readHacAutoSetup();
  const st = hacAuto; if (st.busy) return;
  if (document.getElementById('hacAutoFrom').value !== st.data.days[0] || document.getElementById('hacAutoTo').value !== st.data.days.at(-1)) return alert('⛔ Khoảng ngày vừa đổi. Bấm "Đổi Khoảng Ngày" trước để tải lại dữ liệu.');
  st.busy = true; document.getElementById('hacAutoRunBtn').disabled = true;
  st.w = RosterCore.buildWorld(st.data);
  // Xếp từng đoạn ngắn rồi nhường cho trình duyệt vẽ, trang không bị đứng.
  const run = RosterCore.solve(st.w, st.positions, st.rules, st.keep); let step, last = performance.now();
  while (!(step = run.next()).done) {
    if (performance.now() - last < 40) continue;
    const el = document.getElementById('hacAutoProgress'); if (!el || hacAuto !== st) return;
    el.textContent = `⏳ Đang xếp ca ${Math.round(step.value * 100)}%...`; await new Promise(r => setTimeout(r, 0)); last = performance.now();
  }
  st.busy = false; st.step = 'DRAFT'; st.dirty = true; st.issues = null;
  hacAutoRecount(); renderHacAutoDraft();
}

// ---- Bước 2: bản nháp ----
function hacAutoRecount() { hacAuto.stats = RosterCore.check(hacAuto.w, hacAuto.positions, hacAuto.rules, false).stats; }
const HAC_LOCK_TEXT = { PAST: 'Ngày đã qua', PAYROLL: 'Kỳ lương tháng này đã chốt', SWAP: 'Đã duyệt đổi ca', OUT: 'Chưa vào làm hoặc đã nghỉ việc' };
function renderHacAutoDraft() {
  const st = hacAuto, { w, data, stats } = st, keepScroll = document.getElementById('hacAutoTable'), pos = keepScroll ? [keepScroll.scrollLeft, keepScroll.scrollTop] : [0, 0];
  const color = new Map(w.usable.map((v, i) => [v, HAC_SHIFT_COLORS[i % HAC_SHIFT_COLORS.length]])), ds = []; for (let d = w.from; d < w.to; d++) ds.push(d);
  const holiday = new Set(data.holidays), bad = new Map(); (st.issues || []).forEach(i => i.cells.forEach(([c, d]) => bad.set(`${c}|${d}`, i.level)));
  const cell = (p, d) => {
    const e = w.people[p], day = w.all[d], lock = w.lock[p][d], v = w.grid[p][d], t = v ? w.shifts[v - 1] : null, leave = data.leaves[e.code]?.[day], half = data.partial[e.code]?.[day], ring = bad.get(`${e.code}|${day}`), c = data.cells[e.code]?.[day];
    const cls = leave ? HAC_LEAVE_CLS : t ? color.get(v) || 'bg-gray-50 text-gray-700' : HAC_OFF_CLS, text = leave ? leave.s : t ? t.shiftCode : 'OFF';
    const tip = [leave ? `${leave.label}${leave.paid ? '' : ', không tính công'}` : t ? `${t.shiftName} (${hacShiftTimes(t)})` : 'Nghỉ tuần theo lịch', half ? `Có đơn: ${half}` : '', lock === 'OTHER' ? `Ca ở ${c?.other}` : HAC_LOCK_TEXT[lock] || ''].filter(Boolean).join('. ');
    const body = `${escapeHtml(text)}${half ? '<sup>½</sup>' : ''}${lock === 'OTHER' ? '📍' : lock === 'SWAP' ? '🔁' : ''}`, mark = ring ? (ring === 'E' ? 'ring-2 ring-inset ring-red-600' : 'ring-2 ring-inset ring-amber-500') : '';
    return lock ? `<td title="${escapeHtml(tip)}" class="border p-1 text-center font-bold ${cls} ${mark} ${lock === 'LEAVE' ? '' : 'opacity-50'}">${body}</td>`
      : `<td class="border p-0 text-center ${cls} ${mark}"><button type="button" data-op="openHacAutoMenu" data-arg0="${p}" data-arg1="${d}" data-arg-el="2" title="${escapeHtml(tip)}" aria-label="${escapeHtml(`${e.name}, ${formatDateVN(day)}: ${tip}`)}" class="w-full px-1 py-1 font-bold hover:underline">${body}</button></td>`;
  };
  const head = `<thead><tr><th class="sticky left-0 top-0 z-20 bg-gray-100 border p-1.5 text-left">Nhân Viên</th>${ds.map(d => { const day = w.all[d], dow = new Date(`${day}T00:00:00`).getDay(); return `<th class="sticky top-0 z-10 border p-1 text-center ${holiday.has(day) ? 'bg-red-100 text-red-800' : w.big[d] ? 'bg-amber-100' : 'bg-gray-100'}">${holiday.has(day) ? 'Lễ' : HAC_WEEKDAYS[dow]}<br>${day.slice(8)}</th>`; }).join('')}<th class="sticky top-0 z-10 border p-1 bg-teal-50">Công</th>${w.usable.map(v => `<th class="sticky top-0 z-10 border p-1 bg-teal-50">${escapeHtml(w.shifts[v - 1].shiftCode)}</th>`).join('')}<th class="sticky top-0 z-10 border p-1 bg-teal-50 whitespace-nowrap">T7-CN</th></tr></thead>`;
  const span = ds.length + w.usable.length + 3;
  const body = st.positions.map(x => {
    const group = RosterCore.groupOf(w, x.title), auto = x.mode === 'AUTO';
    const need = auto ? `, cần ${w.usable.map(v => `${w.shifts[v - 1].shiftCode} ${[0, 1].map(k => x.need[w.shifts[v - 1].id]?.[k] || 0).filter((n, k, a) => !k || n !== a[0]).join(' (cuối tuần ')}${x.need[w.shifts[v - 1].id]?.[0] !== x.need[w.shifts[v - 1].id]?.[1] ? ')' : ''}`).join(', ')}` : x.mode === 'FIXED' ? ', phân ca riêng' : ', tự phân tay';
    return `<tr><td colspan="${span}" class="border p-1.5 bg-gray-50"><span class="sticky left-1"><b>👥 ${escapeHtml(x.title || 'Chưa có chức danh')}</b> <span class="text-gray-600">(${group.length} người${escapeHtml(need)})</span></span></td></tr>${group.map(p => {
      const r = ds.map(d => w.grid[p][d]), paid = ds.filter(d => data.leaves[w.people[p].code]?.[w.all[d]]?.paid).length;
      return `<tr><td class="sticky left-0 z-[5] bg-white border p-1.5 whitespace-nowrap"><b>${escapeHtml(w.people[p].name || w.people[p].code)}</b> <span class="text-gray-600 font-mono">${escapeHtml(w.people[p].code)}</span></td>${ds.map(d => cell(p, d)).join('')}<td class="border p-1 text-center font-bold">${r.filter(Boolean).length + RosterCore.leaveCredit(paid)}</td>${w.usable.map(v => `<td class="border p-1 text-center">${r.filter(y => y === v).length}</td>`).join('')}<td class="border p-1 text-center">${ds.filter(d => w.grid[p][d] && [0, 6].includes(new Date(`${w.all[d]}T00:00:00`).getDay())).length}</td></tr>`;
    }).join('')}${auto ? `<tr class="text-gray-700"><td class="sticky left-0 z-[5] bg-white border p-1 text-right">${escapeHtml(w.usable.map(v => w.shifts[v - 1].shiftCode).join('/'))}</td>${ds.map(d => { const n = w.usable.map(v => RosterCore.countOn(w, group, d, v)), lack = w.all[d] >= data.today && w.usable.some((v, i) => n[i] < RosterCore.needOf(w, x, v, d)); return `<td class="border p-1 text-center whitespace-nowrap ${lack ? 'bg-red-100 text-red-800 font-bold' : ''}">${n.join('/')}</td>`; }).join('')}<td colspan="${w.usable.length + 2}" class="border"></td></tr>` : ''}`;
  }).join('');
  const card = (a, b, ok) => `<div class="border rounded p-2 bg-white"><span class="text-gray-700">${a}</span><b class="block text-lg ${ok ? 'text-green-700' : 'text-red-700'}">${b}</b></div>`;
  const btn = (op, label, cls) => `<button type="button" data-op="${op}" ${st.busy ? 'disabled' : ''} class="px-3 py-1.5 rounded font-bold disabled:opacity-50 ${cls}">${label}</button>`;
  hacAutoBox().innerHTML = `<div class="border border-teal-300 rounded-lg bg-white p-3 space-y-3 text-xs">
    <div class="flex flex-wrap items-start justify-between gap-2"><div><h3 class="font-bold text-base">📝 Bản Nháp Lịch Ca, ${escapeHtml(data.store)}, ${formatDateVN(data.days[0])} đến ${formatDateVN(data.days.at(-1))}</h3><p class="text-gray-700">Nhân viên chưa thấy lịch này. Bấm vào ô để đổi ca, rồi Kiểm Tra hoặc Lưu &amp; Sử Dụng.</p></div>
      <div class="flex flex-wrap gap-2">${st.stale ? `${btn('openHacAutoDraft', '🔄 Tải Lại Bản Nháp', 'bg-teal-600 text-white hover:bg-teal-700')}${btn('closeHacAuto', 'Đóng', 'bg-gray-200 text-gray-800 hover:bg-gray-300')}` : `${btn('backHacAutoSetup', '✨ Xếp Lại', 'border bg-white hover:bg-gray-50')}${btn('saveHacAutoDraft', '💾 Lưu Nháp', 'border bg-white hover:bg-gray-50')}${st.rev ? btn('dropHacAutoDraft', '🗑️ Bỏ Nháp', 'border bg-white text-red-700 hover:bg-red-50') : ''}${btn('checkHacAuto', '🔍 Kiểm Tra', 'bg-indigo-600 text-white hover:bg-indigo-700')}${btn('useHacAuto', '✅ Lưu &amp; Sử Dụng', 'bg-teal-600 text-white hover:bg-teal-700')}${btn('closeHacAuto', 'Đóng', 'bg-gray-200 text-gray-800 hover:bg-gray-300')}`}</div></div>
    <p id="hacAutoProgress" role="status" class="font-semibold text-gray-800">${escapeHtml(st.note || (st.dirty ? 'Chưa lưu nháp.' : ''))}</p>
    <div class="grid grid-cols-2 md:grid-cols-4 gap-2">${card('Đủ công', `${stats.ok}/${stats.people} người`, stats.ok === stats.people)}${card('Lệch công nhiều nhất cùng vị trí', `${stats.spread} công`, stats.spread <= st.rules.spread)}${card('Làm liền nhiều nhất', `${stats.run} ngày`, stats.run <= st.rules.maxRun)}${card('Ca thiếu người', `${stats.short} lượt`, !stats.short)}</div>
    ${hacAutoIssuesHTML()}
    <div id="hacAutoTable" class="overflow-auto max-h-[70vh]"><table class="border-collapse">${head}<tbody>${body}</tbody></table></div>${hacRosterLegendHTML(w.usable.map(v => w.shifts[v - 1]), true)}</div>`;
  const box = document.getElementById('hacAutoTable'); box.scrollLeft = pos[0]; box.scrollTop = pos[1];
}
function hacAutoIssuesHTML() {
  const list = hacAuto.issues; if (!list) return '';
  if (!list.length) return '<p class="border border-green-300 bg-green-50 text-green-800 rounded p-2 font-bold">✅ Đã kiểm tra, lịch hợp lý theo các tiêu chí đang bật.</p>';
  const hard = list.filter(i => i.level === 'E').length, fixes = list.filter(i => i.fix).length;
  return `<div class="border rounded p-2 space-y-2"><div class="flex flex-wrap items-center justify-between gap-2"><b class="text-sm">🔍 ${list.length} chỗ chưa hợp lý${hard ? `, trong đó <span class="text-red-700">${hard} lỗi phải sửa</span>` : ''}</b>${fixes > 1 ? '<button type="button" data-op="fixAllHacAuto" class="bg-teal-600 text-white px-3 py-1.5 rounded font-bold hover:bg-teal-700">Áp Dụng Mọi Gợi Ý</button>' : ''}</div>
    <div class="space-y-1.5 max-h-64 overflow-y-auto">${list.slice(0, 100).map((x, i) => `<div class="border rounded p-2 flex flex-wrap items-center justify-between gap-2 ${x.level === 'E' ? 'bg-red-50 border-red-200' : 'bg-amber-50 border-amber-200'}"><div><b>${x.level === 'E' ? '⛔' : '⚠️'} ${escapeHtml(x.text)}</b><div class="text-gray-800">💡 ${escapeHtml(x.fix ? `Gợi ý: ${x.fix.text}` : x.hint || 'Chưa tìm được cách sửa nhanh. Cân nhắc giảm số người cần, bớt công mục tiêu hoặc nhờ siêu thị khác.')}</div></div>${x.fix ? `<button type="button" data-op="fixHacAuto" data-arg0="${i}" class="bg-teal-600 text-white px-3 py-1.5 rounded font-bold hover:bg-teal-700">Áp Dụng</button>` : ''}</div>`).join('')}${list.length > 100 ? `<p>... và ${list.length - 100} chỗ nữa</p>` : ''}</div>
    <p class="text-gray-700">Dòng ⛔ phải sửa mới dùng được. Dòng ⚠️ thì hệ thống hỏi lại, vẫn dùng được.</p></div>`;
}
function openHacAutoMenu(p, d, el) {
  closeHacAutoMenu();
  if (hacAuto.stale || hacAuto.busy) return;
  const { w } = hacAuto, r = el.getBoundingClientRect(), menu = document.createElement('div');
  menu.id = 'hacAutoMenu'; menu.className = 'fixed z-[70] bg-white border rounded shadow-lg p-1 text-xs';
  menu.innerHTML = [...w.usable.map(v => [w.shifts[v - 1].id, `${w.shifts[v - 1].shiftCode}, ${w.shifts[v - 1].shiftName} (${hacShiftTimes(w.shifts[v - 1])})`]), [0, 'OFF, nghỉ tuần']].map(([id, text]) => `<button type="button" data-op="setHacAutoCell" data-arg0="${p}" data-arg1="${d}" data-arg2="${id}" class="block w-full text-left px-3 py-1.5 rounded hover:bg-teal-50 ${(w.grid[p][d] ? w.shifts[w.grid[p][d] - 1].id : 0) === id ? 'font-bold text-teal-800' : ''}">${escapeHtml(text)}</button>`).join('');
  hacAutoBox().appendChild(menu);
  menu.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${r.bottom + menu.offsetHeight + 8 > window.innerHeight ? Math.max(4, r.top - menu.offsetHeight - 2) : r.bottom + 2}px`;
  menu.querySelector('button').focus();
}
function closeHacAutoMenu() { document.getElementById('hacAutoMenu')?.remove(); }
document.addEventListener('mousedown', (e) => { if (!e.target.closest?.('#hacAutoMenu')) closeHacAutoMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeHacAutoMenu(); });
document.addEventListener('scroll', (e) => { if (!e.target.closest?.('#hacAutoMenu')) closeHacAutoMenu(); }, true);
function hacAutoPut(list) {
  const { w } = hacAuto, idx = new Map(w.all.map((d, i) => [d, i]));
  list.forEach(([code, day, id]) => { const p = w.byCode.get(code), d = idx.get(day); if (p !== undefined && !w.lock[p][d]) w.grid[p][d] = w.index.get(id) || 0; });
}
function setHacAutoCell(p, d, id) {
  const { w } = hacAuto; closeHacAutoMenu();
  if (w.lock[p][d]) return;
  w.grid[p][d] = w.index.get(id) || 0;
  hacAuto.dirty = true; hacAuto.note = ''; hacAuto.issues = null; // sửa xong thì kết quả kiểm tra cũ không còn đúng
  hacAutoRecount(); renderHacAutoDraft();
}
function runHacAutoCheck() { const r = RosterCore.check(hacAuto.w, hacAuto.positions, hacAuto.rules); hacAuto.issues = r.issues; hacAuto.stats = r.stats; }
function checkHacAuto() { runHacAutoCheck(); hacAuto.note = ''; renderHacAutoDraft(); }
function fixHacAuto(i) { const fix = hacAuto.issues?.[i]?.fix; if (!fix) return; hacAutoPut(fix.set); hacAuto.dirty = true; checkHacAuto(); }
async function fixAllHacAuto() {
  const st = hacAuto; if (!st || st.busy) return;
  st.busy = true; st.note = '⏳ Đang sửa theo gợi ý...'; renderHacAutoDraft();
  // Mỗi lần sửa một chỗ rồi kiểm lại, vì một chỗ sửa thường làm mất luôn chỗ khác. Nhường cho trình duyệt vẽ để trang không đứng.
  let n = 0, last = performance.now();
  for (; n < 500; n++) {
    const x = RosterCore.check(st.w, st.positions, st.rules, 1).issues.find(i => i.fix); if (!x) break;
    hacAutoPut(x.fix.set);
    if (performance.now() - last > 60) { const el = document.getElementById('hacAutoProgress'); if (!el || hacAuto !== st) return; el.textContent = `⏳ Đã sửa ${n + 1} chỗ...`; await new Promise(r => setTimeout(r, 0)); last = performance.now(); }
  }
  st.busy = false; st.dirty = true; runHacAutoCheck();
  st.note = `Đã áp dụng ${n} gợi ý.${st.issues.length ? ` Còn ${st.issues.length} chỗ, xem bên dưới.` : ''}`; renderHacAutoDraft();
}
function backHacAutoSetup() {
  if (hacAuto.dirty && !confirm('Quay lại chọn tiêu chí thì các chỗ vừa sửa trong bản nháp này sẽ mất. Tiếp tục?')) return;
  hacAuto.dirty = false; hacAuto.note = ''; hacAuto.step = 'SETUP'; renderHacAutoSetup();
}
function closeHacAuto() {
  if (hacAuto?.busy && hacAuto.step === 'DRAFT') return;
  if (hacAuto?.step === 'DRAFT' && hacAuto.dirty && !hacAuto.stale && !confirm('Bản nháp chưa lưu, đóng thì mất. Vẫn đóng?')) return;
  closeHacAutoMenu(); hacAuto = null; hacAutoBox().innerHTML = ''; hacAutoShow(false); loadHacRosterGrid();
}
async function hacAutoSave() {
  const st = hacAuto, r = await hacAutoCall('/auto/draft', { store: st.data.store, from: st.data.days[0], to: st.data.days.at(-1), rows: RosterCore.toRows(st.w), base: RosterCore.toBase(st.w), positions: st.positions, rules: st.rules, baseRev: st.rev });
  st.rev = r.draft.rev; st.data.draft = r.draft; st.dirty = false;
}
async function hacAutoBusy(fn) {
  const st = hacAuto; if (!st || st.busy) return;
  st.busy = true; st.note = '⏳ Đang lưu...'; renderHacAutoDraft();
  try { await fn(st); } catch (e) { st.note = `⛔ ${e.message}`; }
  st.busy = false; if (hacAuto === st) renderHacAutoDraft();
}
function saveHacAutoDraft() { return hacAutoBusy(async (st) => { await hacAutoSave(); st.note = '✅ Đã lưu nháp. Nhân viên chưa thấy lịch này.'; }); }
async function dropHacAutoDraft() {
  if (!confirm('Bỏ hẳn bản nháp này? Lịch đang dùng không đổi.')) return;
  await hacAutoBusy(async (st) => { await hacAutoCall('/auto/draft/delete', { store: st.data.store, rev: st.rev }); st.dirty = false; hacAuto = null; });
  if (!hacAuto) closeHacAuto();
}
async function useHacAuto() {
  const st = hacAuto; if (!st || st.busy) return;
  runHacAutoCheck(); renderHacAutoDraft();
  const hard = st.issues.filter(i => i.level === 'E').length, soft = st.issues.length - hard;
  if (hard) return alert(`⛔ Còn ${hard} lỗi phải sửa trước khi dùng lịch. Xem danh sách phía trên bảng.`);
  if (!confirm(`${soft ? `Còn ${soft} cảnh báo chưa xử lý.\n\n` : ''}Dùng lịch này từ ${formatDateVN(st.data.days[0])} đến ${formatDateVN(st.data.days.at(-1))}? Nhân viên sẽ nhận thông báo và thấy lịch ngay.`)) return;
  let written = 0, writing = false; const skipped = [];
  await hacAutoBusy(async () => {
    if (st.dirty || !st.rev) await hacAutoSave();
    writing = true;
    for (let done = false; !done;) {
      const r = await hacAutoCall('/auto/apply', { store: st.data.store, rev: st.rev });
      written += r.changed; skipped.push(...r.skipped); done = r.done;
      const el = document.getElementById('hacAutoProgress'); if (el) el.textContent = `⏳ Đã ghi ${written} ô, còn ${r.left} ô, vui lòng không đóng trang...`;
    }
    st.used = true; hacAuto = null;
  });
  if (!st.used) { if (writing) await openHacAutoDraft(`${st.note}${written ? ` Đã ghi ${written} ô.` : ''}`); return; } // lỗi giữa chừng: bản nháp còn nguyên, bấm lại để ghi tiếp
  const days = st.data.days; closeHacAuto(); showHacRosterDays(days);
  document.getElementById('hacRosterImportStatus').textContent = `✅ Đã dùng lịch mới, ${written} ô thay đổi.${skipped.length ? ` Bỏ qua ${skipped.length} ô vì vừa có thay đổi: ${skipped.slice(0, 3).map(c => `${c.employeeCode} ${formatDateVN(c.workDate)} (${c.reason})`).join('; ')}` : ''}`;
  loadHacRosterGrid();
}

// ---- Mẫu ca: áp dụng cho siêu thị nào ----
let hacStPicked = [];
function renderHacStScope(stores) {
  hacStPicked = stores || [];
  document.getElementById(hacStPicked.length ? 'hacStScopeSome' : 'hacStScopeAll').checked = true;
  renderMultiSelectDropdown('hacStStores', DB.stores || [], hacStPicked, { placeholder: 'Gõ tên siêu thị để tìm...', emptyText: 'Chưa chọn siêu thị nào.', chipClass: 'bg-teal-100 text-teal-800', hoverClass: 'hover:bg-teal-50', onChange: (list) => { hacStPicked = [...list]; onHacStScopeChange(); } });
  onHacStScopeChange();
}
const readHacStScope = () => (document.getElementById('hacStScopeSome').checked ? hacStPicked : null);
function onHacStScopeChange() {
  const some = document.getElementById('hacStScopeSome').checked, box = document.getElementById('hacStScopeNote'), code = document.getElementById('hacStShiftCode').value.trim().toUpperCase() || 'ca này';
  document.getElementById('hacStStores').classList.toggle('hidden', !some);
  const id = editingHacShiftTemplateId, others = (DB.shiftTemplates || []).filter(t => t.id !== id), old = (DB.shiftTemplates || []).find(t => t.id === id), show = (l) => `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` và ${l.length - 5} siêu thị khác` : ''}`;
  let text = '';
  if (!some) { const own = RosterCore.storesWithOwn(others); text = own.length ? `Tự loại trừ ${own.length} siêu thị đang có ca riêng: ${show(own)}.` : 'Mọi siêu thị đều dùng được ca này.'; }
  else if (!hacStPicked.length) text = 'Chọn ít nhất một siêu thị.';
  else {
    const next = [...others, { id: id ?? -1, shiftCode: code, isActive: old?.isActive, stores: hacStPicked }], sets = new Map();
    hacStPicked.forEach(s => { const k = RosterCore.templatesForStore(next, s).map(t => t.shiftCode).join(', '); sets.set(k, [...(sets.get(k) || []), s]); });
    text = `Các siêu thị này chỉ dùng ca riêng, không dùng ca chung nữa. Sau khi lưu: ${[...sets].map(([k, l]) => `${show(l)} có ca ${k}`).join('; ')}. Lịch đã phân trước đó giữ nguyên.`;
  }
  const lost = (old?.stores || []).filter(s => !(some && hacStPicked.includes(s)) && !others.some(t => RosterCore.isActive(t) && t.stores?.includes(s)));
  box.textContent = `${text}${lost.length ? ` ${show(lost)} không còn ca riêng nào nên quay về dùng ca chung.` : ''}`;
}
function hacStScopeCell(t) {
  if (t.stores?.length) return `<b>${t.stores.length} siêu thị</b><div class="text-gray-600">${escapeHtml(t.stores.slice(0, 3).join(', '))}${t.stores.length > 3 ? ` và ${t.stores.length - 3} siêu thị khác` : ''}</div>`;
  const own = RosterCore.storesWithOwn(DB.shiftTemplates);
  return `<b>Toàn bộ siêu thị</b>${own.length ? `<div class="text-gray-600" title="${escapeHtml(own.join(', '))}">Trừ ${own.length} siêu thị có ca riêng</div>` : ''}`;
}
