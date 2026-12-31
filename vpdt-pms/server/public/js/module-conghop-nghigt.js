// ===== module-conghop-nghigt.js — Công & Phép: nghỉ ngay trong giải trình công (v33.91), số giờ nghỉ tính ra ngày. Bảng nằm ở module-conghop.js; máy chủ: routes/attendanceBoard.js, /api/annual-leave/preview-many =====
const hacNum3 = (n) => Number(n || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const hacHoursDays = (h, d) => `<b class="text-teal-800 whitespace-nowrap">${hacNum3(h)} giờ</b> <span class="whitespace-nowrap">= ${hacNum3(d)} ngày</span>`;
const hacCharge = (group) => ({ ANNUAL: 'Trừ phép năm', COMP: 'Trừ quỹ nghỉ bù', UNPAID: 'Không lương' }[group] || 'Không trừ phép');
const hacFromExplain = (r) => (r.source === 'EXPLAIN' ? `<div class="mt-0.5">${hacChip('b', 'Từ giải trình công')}</div>` : '');
const hacIsLeaveType = (t) => String(t || '').startsWith('LEAVE:');
const hacOpenFlags = (r) => r.openFlags || r.flags;
// Vắng nửa còn lại của ngày đã có đơn nghỉ theo giờ: chỉ xin nghỉ nửa ngày.
const hacHalfAbsent = (r) => r.flags.includes('ABSENT') && !r.offOpen && (r.leaveReqs || []).some(l => l.startTime && l.status !== 'REJECTED');
const hacWholeDay = (r) => (r.flags.includes('ABSENT') && !hacHalfAbsent(r)) || !!r.offOpen; // vắng, hoặc ngày đã qua chưa có dữ liệu: nghỉ cả ngày
const HAC_LEAVE_TIMES = ['startTime', 'endTime', 'startTime2', 'endTime2'];
// Ngày đi muộn có một khoảng nghỉ đầu ca, về sớm có một khoảng cuối ca; ngày vắng nghỉ cả ngày.
const hacLeavePairs = (r) => (hacWholeDay(r) ? [] : [['LATE', 'startTime', 'endTime', 'Đi muộn'], ['EARLY', 'startTime2', 'endTime2', 'Về sớm']].filter(([f]) => hacOpenFlags(r).includes(f)));
const hacLeaveUnit = (r) => (hacWholeDay(r) ? 'DAY' : hacHalfAbsent(r) ? 'HALF' : hacLeavePairs(r).length ? 'HOUR' : '');
// Loại không cho nghỉ theo giờ (ốm, con ốm...) ở ngày đi muộn, về sớm: nghỉ nửa ngày, chọn buổi.
const hacTypeUnits = (id) => (hacSelfData?.leaveTypes || []).find(x => x.id === id)?.units || ['DAY'];
const hacIsHalf = (r, type) => hacIsLeaveType(type) && (hacLeaveUnit(r) === 'HALF' || (hacLeaveUnit(r) === 'HOUR' && !hacTypeUnits(type.slice(6)).includes('HOUR')));
const hacHalves = (r) => [['AM', 'Sáng', 'LATE'], ['PM', 'Chiều', 'EARLY']].filter(([, , f]) => hacHalfAbsent(r) || hacOpenFlags(r).includes(f)); // chỉ buổi đang thiếu
const hacShortDay = (d) => formatDateVN(d).slice(0, 5);

// Màn rộng: bảng hiện hết theo trang (app.css). Nội dung dài hơn khung thì cho cuộn ngang trong khung, không tràn ra ngoài.
function hacFitGrid() { document.querySelectorAll('.hac-grid').forEach(box => { const t = box.firstElementChild; if (!t || !box.clientWidth) return; const at = [box.scrollLeft, box.scrollTop]; box.classList.remove('hac-scroll'); if (t.offsetWidth > box.clientWidth + 1) { box.classList.add('hac-scroll'); box.scrollTo(...at); } }); }
window.addEventListener('resize', () => hacFitGrid());

// ----- Đơn nghỉ đã nộp của từng ngày -----
const hacReqsOf = (r) => { const all = r.leaveReqs || [], live = all.filter(l => l.status !== 'REJECTED'); return r.result === 'NEED' ? [...live, ...all.filter(l => l.status === 'REJECTED').slice(-1)] : live; }; // còn phần phải giải trình thì cho biết đơn vừa bị từ chối
const hacExplained = (r) => r.result !== 'NEED' && r.result !== 'PENDING' && (r.leaveReqs || []).some(l => l.status === 'APPROVED' && l.source === 'EXPLAIN');
const hacReqFirst = (r, l) => !hacSelfRows.some(x => x.workDate < r.workDate && (x.leaveReqs || []).some(y => y.id === l.id));
const hacReqHours = (l, perDay) => l.hours ?? l.compHours ?? l.daysCount * (perDay || 8);
const hacReqSpan = (l) => (l.startTime ? `${escapeHtml(l.startTime)} – ${escapeHtml(l.endTime)}` : l.fromDate === l.toDate ? 'Cả ngày' : `${hacShortDay(l.fromDate)} – ${hacShortDay(l.toDate)}`);
const hacReqLines = (r, fn) => hacReqsOf(r).filter(l => l.status !== 'REJECTED').map(fn).join('');
function hacReqDetail(r) {
  return hacReqsOf(r).filter(l => l.status !== 'APPROVED' && hacReqFirst(r, l)).map(l => (l.status === 'REJECTED' ? `<div class="text-red-800">${escapeHtml(l.label)} ${hacReqSpan(l)} bị từ chối: ${escapeHtml(l.rejectReason || '')}</div>` : `<div>${escapeHtml(l.reason || '')}${hacStepText(l)}</div>`)).join('');
}
const hacReqBtns = (r) => hacReqsOf(r).filter(l => l.status === 'PENDING' && hacReqFirst(r, l)).map(l => `<div class="space-x-1">${hacAnswerBtn('LEAVE', l)} <button type="button" data-op="cancelHacLeaveRequest" data-arg0="${l.id}" class="bg-white border px-2 py-1 rounded text-[11px] font-bold hover:bg-gray-50 text-gray-800 whitespace-nowrap">↩️ Rút Lại ${escapeHtml(l.startTime || '')}</button></div>`).join('');

// ----- Khoảng nghỉ và số giờ đang điền -----
function hacSpanHTML(r) {
  const sent = hacReqLines(r, l => `<div class="whitespace-nowrap">${hacReqSpan(l)}</div>`); if (!hacCanInline(r) || !hacIsLeaveType(hacInlineOf(r).type)) return sent;
  const s = hacInlineOf(r), day = `'${r.workDate}'`, off = hacMonthSending ? 'disabled' : '', input = (k, name) => `<input type="time" step="1800" value="${escapeHtml(s[k] || '')}" data-op-input="setHacInline" data-op-change="commitHacInline" data-arg0="${day}" data-arg1="${k}" data-arg-value="2" aria-label="${name} ngày ${formatDateVN(r.workDate)}" ${off} class="${HAC_INLINE_BOX}">`, pairs = hacLeavePairs(r);
  if (hacIsHalf(r, s.type)) return `${sent}<label class="flex items-center gap-1 text-slate-700 whitespace-nowrap">Nửa ngày<select data-op-change="setHacInline" data-arg0="${day}" data-arg1="half" data-arg-value="2" aria-label="Buổi nghỉ ngày ${formatDateVN(r.workDate)}" ${off} class="${HAC_INLINE_BOX}">${hacHalves(r).map(([v, t]) => `<option value="${v}" ${s.half === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  if (pairs.length) return sent + pairs.map(([, a, b, name]) => `<div class="space-y-1 ${pairs.length > 1 ? 'mb-2' : ''}">${pairs.length > 1 ? `<div class="font-semibold text-slate-700">${name}</div>` : ''}<label class="flex items-center gap-1 text-slate-700"><span class="w-7">Từ</span>${input(a, `Nghỉ từ, ${name.toLowerCase()}`)}</label><label class="flex items-center gap-1 text-slate-700"><span class="w-7">Đến</span>${input(b, `Nghỉ đến, ${name.toLowerCase()}`)}</label></div>`).join('');
  // Vắng nhiều ngày liền: điền một lần, chọn nghỉ đến hết ngày nào.
  const run = hacAbsentRun(r.workDate), group = hacPreviewJobs().find(j => j.rows.some(x => x.workDate === r.workDate)), first = group?.rows[0].workDate || r.workDate, last = group?.rows.at(-1).workDate || r.workDate;
  if (first !== r.workDate) return `${sent}<span class="text-slate-700">Cùng lần nghỉ từ ${hacShortDay(first)}</span>`;
  return `${sent}<div class="whitespace-nowrap">Cả ngày</div>${run.length > 1 ? `<label class="flex items-center gap-1 text-slate-700 mt-1 whitespace-nowrap">Đến hết<select data-op-change="setHacLeaveTo" data-arg0="${day}" data-arg-value="1" aria-label="Nghỉ đến hết ngày, từ ${formatDateVN(r.workDate)}" ${off} class="${HAC_INLINE_BOX}">${run.map(d => `<option value="${d}" ${d === last ? 'selected' : ''}>${hacShortDay(d)}</option>`).join('')}</select></label>` : ''}`;
}
// Các ngày vắng còn điền được, liền nhau kể từ ngày này. Ngày nghỉ ở giữa không làm đứt với khối văn phòng; siêu thị thì mỗi khoảng liền nhau một đơn vì ngày không có ca có thể vẫn tính phép.
function hacDaysJoin(a, b) { const mid = hacSelfRows.filter(x => x.workDate > a && x.workDate < b); return !mid.length || (hacMyWorkModel() !== 'SHIFT_BASED' && mid.every(hacDayOff)); }
function hacAbsentRun(day) { const out = [day]; for (const r of hacSelfRows) if (r.workDate > day && hacWholeDay(r) && (r.offOpen || hacCanInline(r))) { if (!hacDaysJoin(out.at(-1), r.workDate)) break; out.push(r.workDate); } return out; }
const hacFollowDays = (day) => { const job = hacPreviewJobs().find(j => j.rows[0].workDate === day && j.unit === 'DAY'); return job ? job.rows.slice(1).map(r => r.workDate) : []; };
function copyHacInline(day, key, value) {
  const s = hacInline.get(day), row = hacSelfRowEl(day), el = row?.querySelector(key === 'type' ? 'select[data-arg1=type]' : '.hac-detail input[type=text]'); if (!s) return;
  s[key] = value; s.dirty = true; s.bad = false; s.msg = ''; s.v = (s.v || 0) + 1; clearTimeout(s.timer); s.timer = setTimeout(() => saveHacInline(day), 1500); if (el) el.value = value; refreshHacInline(day);
}
function redrawHacInlineCells(day) {
  const r = hacSelfRows.find(x => x.workDate === day), row = hacSelfRowEl(day), cell = row?.querySelector('.hac-detail'), span = row?.querySelector('.hac-span'); if (cell) cell.innerHTML = hacSelfExplainHTML(r); if (span) { span.innerHTML = hacSpanHTML(r); span.className = `p-2 hac-span ${hacSpanClass(r)}`; } hacFitGrid();
}
function setHacLeaveTo(day, to) {
  const s = hacInline.get(day), run = hacAbsentRun(day), before = hacPreviewJobs().find(j => j.rows[0].workDate === day)?.rows.map(x => x.workDate) || []; if (!s) return;
  if (!s.reason.trim() && to > day) { alert('⛔ Vui lòng nhập Giải Thích Chi Tiết trước, hệ thống chép sang các ngày còn lại.'); drawHacSelfTable(); return focusHacInline(day); }
  for (const d of run.slice(1)) { const r = hacSelfRows.find(x => x.workDate === d), x = hacInlineOf(r), on = d <= to; if (!on && !before.includes(d)) continue; if (r.offOpen) hacInlineOpen.add(d); x.type = on ? s.type : ''; x.reason = on ? s.reason : ''; x.dirty = true; x.bad = false; x.msg = ''; x.v = (x.v || 0) + 1; saveHacInline(d); }
  drawHacSelfTable(); previewHacLeaves();
}
// Đơn sẽ nộp: các ngày vắng liền nhau cùng loại, cùng giải thích gộp một đơn; ngày đi muộn, về sớm mỗi khoảng một đơn theo giờ.
function hacLeaveJobs(rows, get) {
  const jobs = [];
  for (const r of rows) {
    const d = get(r); if (!d) continue; const type = (hacSelfData?.leaveTypes || []).find(x => x.id === d.typeId), base = { rows: [r], typeId: d.typeId, reason: d.reason, group: type?.group, label: type?.label || 'nghỉ' };
    if (!type) { jobs.push({ ...base, key: r.workDate, error: 'Loại nghỉ này không còn dùng, vui lòng chọn lại' }); continue; }
    if (hacLeaveUnit(r) === 'DAY') { const last = jobs.at(-1); if (last?.unit === 'DAY' && last.typeId === type.id && last.reason === d.reason && hacDaysJoin(last.rows.at(-1).workDate, r.workDate)) { last.rows.push(r); last.toDate = r.workDate; } else jobs.push({ ...base, key: r.workDate, unit: 'DAY', fromDate: r.workDate, toDate: r.workDate }); continue; }
    if (hacIsHalf(r, `LEAVE:${type.id}`)) { jobs.push({ ...base, key: `${r.workDate}|HALF`, unit: 'HALF', half: d.half, fromDate: r.workDate, toDate: r.workDate }); continue; }
    for (const [flag, a, b, name] of hacLeavePairs(r)) if (d[a] && d[b]) if (r.leaveSlots?.full === flag && d[a] === r.leaveSlots[flag][0] && d[b] === r.leaveSlots[flag][1] && type.units.includes('DAY')) jobs.push({ ...base, key: `${r.workDate}|${flag}`, unit: 'DAY', fromDate: r.workDate, toDate: r.workDate }); /* gần như không làm: tính cả ngày */ else jobs.push({ ...base, key: `${r.workDate}|${flag}`, name, unit: 'HOUR', fromDate: r.workDate, toDate: r.workDate, startTime: d[a], endTime: d[b] });
  }
  return jobs;
}
const hacJobBody = (j) => ({ typeId: j.typeId, leaveType: j.group, unit: j.unit, fromDate: j.fromDate, toDate: j.toDate, ...(j.unit === 'HOUR' ? { startTime: j.startTime, endTime: j.endTime } : j.unit === 'HALF' ? { half: j.half } : {}) });
const hacJobText = (j) => `${hacShortDay(j.fromDate)}${j.toDate !== j.fromDate ? ` – ${hacShortDay(j.toDate)}` : ''}${j.startTime ? ` ${j.startTime} – ${j.endTime}` : j.half ? ` nửa ngày ${j.half === 'AM' ? 'sáng' : 'chiều'}` : ''} ${j.label}`;
const hacPreviewJobs = () => hacLeaveJobs(hacSelfRows.filter(r => hacCanInline(r) && hacIsLeaveType(hacInlineOf(r).type)), r => { const s = hacInlineOf(r); return { ...s, typeId: s.type.slice(6), reason: s.reason.trim() }; });
const hacDraftJobs = (rows) => hacLeaveJobs(rows, r => ({ ...r.draft, typeId: r.draft.leaveTypeId }));

let hacLvInfo = new Map(), hacLvTotals = {}, hacLvSeq = 0, hacLvTimer = null, hacLvFail = false; // khoá đơn → số giờ, số ngày hoặc lỗi do máy chủ tính
function previewHacLeaves() { clearTimeout(hacLvTimer); hacLvSeq++; hacLvTimer = setTimeout(runHacLeavePreview, 300); drawHacLeaveHours(); }
async function runHacLeavePreview() {
  clearTimeout(hacLvTimer); const seq = ++hacLvSeq, jobs = hacPreviewJobs(), items = jobs.filter(j => !j.error); let info = new Map(jobs.filter(j => j.error).map(j => [j.key, { error: j.error }])), totals = {}, fail = false;
  if (items.length) try { const d = await hacLeaveApi('/preview-many', {}, 'POST', { items: items.map(j => ({ key: j.key, ...hacJobBody(j) })) }); if (!Array.isArray(d?.items)) throw new Error('thiếu dữ liệu'); d.items.forEach(x => info.set(x.key, x)); totals = d.totals || {}; } catch (err) { fail = true; } // chỉ là xem trước, lúc gửi máy chủ kiểm lại
  if (seq !== hacLvSeq) return; hacLvInfo = info; hacLvTotals = totals; hacLvFail = fail; drawHacLeaveHours();
}
function hacHoursHTML(r) {
  const perDay = hacSelfData?.hoursPerDay, sent = hacReqLines(r, l => (hacReqFirst(r, l) ? `<div>${hacHoursDays(hacReqHours(l, perDay), l.daysCount)}<div class="text-slate-700">${hacCharge(l.leaveType)}</div></div>` : `<div class="text-slate-700">Đã tính ở ngày đầu</div>`));
  if (!hacCanInline(r)) return sent || (r.explain ? '<span class="text-slate-700">Không nghỉ</span>' : ''); const type = hacInlineOf(r).type; if (!hacIsLeaveType(type)) return sent + (type ? '<div class="text-slate-700">0 giờ, không trừ</div>' : '');
  const jobs = hacPreviewJobs().filter(j => j.rows.some(x => x.workDate === r.workDate)); if (!jobs.length) return sent;
  return sent + jobs.map(j => { const x = hacLvInfo.get(j.key), one = x?.days?.find?.(y => y.day === r.workDate) || x; return !x ? `<div class="text-slate-600">${hacLvFail ? 'Chưa tính được số giờ' : '⏳ Đang tính'}</div>` : x.error ? `<div role="alert" class="text-red-800 font-bold">⚠️ ${escapeHtml(x.error)}</div>` : `<div class="mb-1">${hacHoursDays(one.hours, one.days ?? x.daysCount)}<div class="text-slate-700">${hacCharge(j.group)}</div></div>`; }).join('');
}
const hacTotalsText = (list) => list.filter(t => t.hours).map(t => `${escapeHtml(t.label)} ${hacHoursDays(t.hours, t.days)}${t.after === null || t.after === undefined ? '' : `, còn lại ${hacNum3(t.after)} ${t.comp ? 'giờ' : 'ngày'}`}`).join('. ');
function drawHacLeaveHours() {
  document.querySelectorAll('#hacSelfAttendanceBody tr[data-day]').forEach(tr => { const r = hacSelfRows.find(x => x.workDate === tr.dataset.day), cell = tr.querySelector('.hac-hours'); if (r && cell) { const html = hacHoursHTML(r); if (cell.innerHTML !== html) cell.innerHTML = html; cell.classList.toggle('hws-none', !html); } }); hacFitGrid();
  const el = document.getElementById('hacSelfLeaveSum'), perDay = hacSelfData?.hoursPerDay, seen = new Set(), sent = new Map();
  for (const r of hacSelfRows) for (const l of r.leaveReqs || []) if (l.status !== 'REJECTED' && !seen.has(l.id)) { seen.add(l.id); const t = sent.get(l.label) || { label: l.label, hours: 0, days: 0 }; t.hours += hacReqHours(l, perDay); t.days += l.daysCount; sent.set(l.label, t); }
  const now = hacTotalsText(Object.entries(hacLvTotals).map(([k, t]) => ({ ...t, comp: k === 'COMP' }))), old = hacTotalsText([...sent.values()]);
  el.innerHTML = [now && `<div><b>Nghỉ đang điền, chưa gửi:</b> ${now}.</div>`, old && `<div><b>Nghỉ đã gửi, đã duyệt trong tháng:</b> ${old}.</div>`].filter(Boolean).join('');
}
// Kiểm trước khi lưu tạm. → { fields } hoặc { error }
function hacLeaveDraftFields(r, s) {
  if (r && hacIsHalf(r, s.type)) return { fields: { half: s.half } };
  const pairs = r ? hacLeavePairs(r) : [], fields = {}; if (!pairs.length) return { fields }; if (pairs.some(([, a, b]) => !!s[a] !== !!s[b]) || !pairs.some(([, a]) => s[a])) return { error: 'Nhập đủ giờ Nghỉ Từ, Nghỉ Đến' };
  for (const [, a, b] of pairs) if (s[a]) { fields[a] = s[a]; fields[b] = s[b]; } return { fields };
}
// Gửi phần nghỉ đã điền: máy chủ lưu như đơn nghỉ để trừ quỹ và duyệt, nhân viên không phải làm đơn. → { sent: số ngày, failed: [{ workDate, error }] }
async function sendHacLeaveJobs(drafts) {
  const jobs = hacDraftJobs(drafts), failed = [], bad = new Set(), ok = new Set();
  for (const r of drafts) if (!jobs.some(j => j.rows.includes(r))) { bad.add(r); failed.push({ workDate: r.workDate, error: 'Chưa có giờ Nghỉ Từ, Nghỉ Đến phù hợp với chấm công hiện tại. Vui lòng xem lại' }); }
  for (const j of jobs) try {
    if (j.error) throw new Error(j.error); const item = (await callCreateAction('leaveRequests', { ...hacJobBody(j), reason: j.reason, fromExplain: true })).item; j.rows.forEach(r => ok.add(r));
    emailHacLeaveApprovers(item, currentUser, item.waitingHr ? 'Nhân Sự duyệt' : `Bước ${item.waitingStep}`);
  } catch (err) { j.rows.forEach(r => { bad.add(r); failed.push({ workDate: r.workDate, error: err.message }); }); }
  for (const r of ok) if (!bad.has(r)) { const clear = () => hacBoardApi('/explain-draft', 'POST', { workDate: r.workDate, clear: true, only: r.draft }); await clear().catch(clear).catch(() => {}); } // đơn đã nộp, không cần phần đã điền nữa
  return { sent: ok.size, failed };
}

// ----- Quản lý, Nhân Sự duyệt: đơn nghỉ từ giải trình nằm chung bảng công với giải trình -----
const hacTok = (r) => r.tok || r.workDate;
const hacLeaveAsRow = (l) => ({ ...l, isLeave: true, tok: `L${l.id}`, workDate: l.fromDate, explain: { sentAt: `L${l.id}:${l.seen}`, status: l.status, infoRequests: l.infoRequests } });
const hacUnitOf = (rows) => (rows.some(r => r.isLeave) ? 'mục' : 'ngày');
function hacPickedSum(rows, perDay) {
  const by = new Map(); for (const l of rows) if (l.isLeave) { const t = by.get(l.label) || { label: l.label, hours: 0, days: 0 }; t.hours += hacReqHours(l, perDay); t.days += l.daysCount; by.set(l.label, t); }
  return hacTotalsText([...by.values()]);
}
const hacBalanceLine = (m) => (!m.balances ? '' : `<p class="px-3 pb-2 text-xs text-slate-800">Còn lại, đã trừ các đơn đang chờ duyệt: phép năm ${m.balances.year}: <b>${m.balances.annual === null ? 'chưa có quỹ' : `${hacNum3(m.balances.annual)} ngày`}</b>, nghỉ bù: <b>${hacNum3(m.balances.comp)} giờ</b>.</p>`);

// ----- Form Đăng Ký Nghỉ: tổng giờ, trừ bao nhiêu, còn lại, tính từng ngày -----
function drawHacLrTotals(d) {
  const el = document.getElementById('hacLrTiles'), list = Array.isArray(d?.days) ? d.days : []; el.classList.toggle('hidden', !list.length); if (!list.length) { el.innerHTML = ''; return; }
  const comp = d.leaveType === 'COMP', days = d.compDays ?? d.daysCount, tile = (cls, label, value, note) => `<div class="border rounded p-2 ${cls}"><div class="text-[11px]">${label}</div><div class="text-lg font-extrabold leading-tight">${value}</div><div class="text-[11px]">${note}</div></div>`, teal = 'bg-teal-50 border-teal-600 text-teal-900', gray = 'bg-gray-50 text-gray-800', known = d.after !== null && d.after !== undefined, perDay = `${hacNum3(d.hoursPerDay)} giờ làm việc là 1 ngày`;
  el.innerHTML = `<div class="grid grid-cols-2 ${known ? 'md:grid-cols-3' : ''} gap-2">${tile(teal, 'Tổng thời gian nghỉ', `${hacNum3(d.hours)} giờ`, 'Chỉ tính giờ làm việc')}${tile(teal, d.leaveType === 'ANNUAL' ? 'Trừ phép' : 'Tương đương', `${hacNum3(days)} ngày`, perDay)}${known ? tile(gray, comp ? 'Nghỉ bù còn lại sau đơn này' : 'Phép còn lại sau đơn này', `${hacNum3(d.after)} ${comp ? 'giờ' : 'ngày'}`, `Đang có ${hacNum3(d.before)} ${comp ? 'giờ' : 'ngày'}`) : ''}</div>
    ${d.longBy ? `<p class="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-amber-900 font-semibold">${d.longBy.run ? `Cộng các đơn nghỉ liền nhau là ${hacNum3(d.longBy.run)} ngày. ` : ''}Nghỉ trên ${d.longBy.days} ngày nên cần duyệt thêm${d.longBy.names.length ? `: ${escapeHtml(d.longBy.names.join(', rồi '))}` : ''}.</p>` : ''}
    <details class="mt-2" ${list.length <= 10 ? 'open' : ''}><summary class="cursor-pointer font-bold">Tính từng ngày</summary><div class="overflow-x-auto mt-1"><table class="w-full text-xs bg-white"><thead><tr class="border-b bg-gray-50">${['Ngày', 'Giờ Làm Việc', 'Số Giờ Nghỉ', 'Tính Ra Ngày'].map(t => `<th class="p-1.5 text-left">${t}</th>`).join('')}</tr></thead><tbody>${list.map(x => `<tr class="border-b ${x.off ? 'text-gray-600 bg-gray-50' : ''}">${[hacDayLabel(x.day), escapeHtml(x.work), `${hacNum3(x.hours)} giờ`, x.days ? `${hacNum3(x.days)} ngày` : 'Không trừ'].map(v => `<td class="p-1.5">${v}</td>`).join('')}</tr>`).join('')}</tbody><tfoot><tr class="font-bold"><td class="p-1.5" colspan="2">Tổng</td><td class="p-1.5">${hacNum3(d.hours)} giờ</td><td class="p-1.5">${hacNum3(days)} ngày</td></tr></tfoot></table></div></details>`;
}
