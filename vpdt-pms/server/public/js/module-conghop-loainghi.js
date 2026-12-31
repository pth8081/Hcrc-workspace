// ===== module-conghop-loainghi.js — Công & Phép: form Đăng Ký Nghỉ và Cấu Hình > Loại Nghỉ (v33.03) — /api/annual-leave/form, /preview, /types; quy tắc ở lib/leaveTypes.js =====
const HAC_LEAVE_ICONS = { ANNUAL: '🌴', COMP: '🔄', UNPAID: '💸', PERSONAL: '💍', SICK: '🤒', MATERNITY: '👶' };
// Tên và thời gian của một đơn trên mọi bảng, kể cả đơn cũ.
const hacLeaveName = (r) => r.typeLabel || HAC_LEAVE_TYPE_LABELS[r.leaveType] || r.leaveType;
const hacLeaveAmount = (r) => `${hacNum(r.daysCount)}${r.startTime ? `<br><span class="text-gray-600 whitespace-nowrap">${escapeHtml(`${r.startTime} – ${r.endTime}`)}</span>` : ''}`;
const hacLeaveFiles = (r, own) => (r.files || []).map(f => `<span class="block whitespace-nowrap"><a href="${escapeHtml(attachmentDownloadUrl(f.fileUrl, null, f.fileName))}" target="_blank" rel="noopener" class="text-teal-700 font-semibold hover:underline">📎 ${escapeHtml(f.fileName)}</a>${own && r.status === 'PENDING' ? ` <button type="button" data-op="removeHacLeaveFile" data-arg0="${r.id}" data-arg1="${escapeHtml(f.fileUrl)}" aria-label="Gỡ ${escapeHtml(f.fileName)}" class="text-red-700 font-bold px-1">✕</button>` : ''}</span>`).join('');

// ----- Form Đăng Ký Nghỉ -----
let hacLr = null, hacLrSeq = 0, hacLrTimer = null; // { form: dữ liệu /form, group, typeId, unit, half }
async function openHacLeaveRequestModal() {
  document.getElementById('hacLeaveRequestForm').reset();
  hacLr = null; ['hacLrFromDate', 'hacLrToDate'].forEach(id => { document.getElementById(id).min = hacLocalDay(new Date()); }); // ngày đã qua thì giải trình ở bảng công
  hacLrMsg('', '⏳ Đang tải...'); document.getElementById('hacLrGroups').innerHTML = ''; document.getElementById('hacLrDetail').classList.add('hidden');
  renderDynamicInputsForModule('HAC_LEAVE_REQUEST', 'dynamicFieldsContainer_HAC_LEAVE_REQUEST');
  document.getElementById('hacLeaveRequestModal').classList.remove('hidden');
  try { const form = await hacLeaveApi('/form'); hacLr = { form, unit: 'DAY', half: 'AM' }; pickHacLrGroup('ANNUAL'); } catch (err) { hacLrMsg('err', `⛔ ${err.message}`); }
}
function closeHacLeaveRequestModal() { document.getElementById('hacLeaveRequestModal').classList.add('hidden'); hacLr = null; hacLrSeq++; }
function hacLrMsg(tone, text) {
  drawHacLrSources(null);
  const el = document.getElementById('hacLrSummary'); el.textContent = text;
  el.className = `rounded border p-2 font-semibold empty:hidden ${{ ok: 'bg-green-50 border-green-200 text-green-800', info: 'bg-blue-50 border-blue-200 text-blue-800', warn: 'bg-red-50 border-red-200 text-red-800', err: 'bg-red-50 border-red-200 text-red-800' }[tone] || 'bg-gray-50 text-gray-700'}`;
}
const hacLrTypes = () => hacLr.form.types.filter(t => t.group === hacLr.group), hacLrType = () => hacLr?.form.types.find(t => t.id === hacLr.typeId);
function renderHacLrGroups() {
  const f = hacLr.form, sub = { ANNUAL: f.annual === null ? 'Chưa có quỹ phép' : `Còn ${hacDays(f.annual)}`, COMP: `Còn ${hacNum(f.compLeft)} giờ`, UNPAID: 'Trừ lương', PERSONAL: 'Kết hôn, tang', SICK: 'Theo chế độ', MATERNITY: 'Theo chế độ' };
  document.getElementById('hacLrGroups').innerHTML = Object.entries(f.groups).filter(([g]) => f.types.some(t => t.group === g)).map(([g, label]) => `<button type="button" data-op="pickHacLrGroup" data-arg0="${g}" aria-pressed="${g === hacLr.group}" class="text-left rounded border p-2 ${g === hacLr.group ? 'border-teal-600 ring-1 ring-teal-600 bg-teal-50 text-teal-900' : 'bg-white hover:bg-gray-50'}"><span class="block font-bold">${HAC_LEAVE_ICONS[g]} ${escapeHtml(label)}</span><span class="block text-[11px] text-gray-600">${sub[g]}</span></button>`).join('');
}
function pickHacLrGroup(group) {
  if (!hacLr) return;
  hacLr.group = group; renderHacLrGroups();
  const types = hacLrTypes(), sel = document.getElementById('hacLrType');
  sel.innerHTML = types.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.label)} (${t.maxDays === null ? '' : `${hacDays(t.maxDays)}, `}${{ COMPANY: 'hưởng lương', NONE: 'không lương', BHXH: 'BHXH trả' }[t.pay]})</option>`).join('');
  document.getElementById('hacLrTypeWrap').classList.toggle('hidden', types.length < 2);
  document.getElementById('hacLrDetail').classList.remove('hidden');
  onHacLrTypeChange();
}
function onHacLrTypeChange() {
  if (!hacLr) return;
  hacLr.typeId = document.getElementById('hacLrType').value;
  const t = hacLrType();
  document.getElementById('hacLrFilesWrap').classList.toggle('hidden', ['ANNUAL', 'COMP', 'UNPAID'].includes(t.group));
  setHacLrUnit(t.units.includes(hacLr.unit) ? hacLr.unit : t.units[0]);
}
function hacLrSeg(id, items, value, op) {
  document.getElementById(id).innerHTML = items.map(([k, label]) => `<button type="button" data-op="${op}" data-arg0="${k}" aria-pressed="${k === value}" class="px-3 py-1.5 font-bold ${k === value ? 'bg-teal-600 text-white' : 'bg-white hover:bg-gray-50'}">${label}</button>`).join('');
}
function setHacLrUnit(unit) {
  hacLr.unit = unit;
  hacLrSeg('hacLrUnits', hacLrType().units.map(u => [u, hacLr.form.units[u]]), unit, 'setHacLrUnit');
  document.getElementById('hacLrToWrap').classList.toggle('hidden', unit !== 'DAY'); document.getElementById('hacLrHalfWrap').classList.toggle('hidden', unit !== 'HALF'); document.getElementById('hacLrHourWrap').classList.toggle('hidden', unit !== 'HOUR');
  setHacLrHalf(hacLr.half);
}
function setHacLrHalf(half) {
  hacLr.half = half; const store = hacMyWorkModel() === 'SHIFT_BASED';
  hacLrSeg('hacLrHalves', [['AM', store ? 'Nửa ca đầu' : 'Buổi sáng'], ['PM', store ? 'Nửa ca sau' : 'Buổi chiều']], half, 'setHacLrHalf');
  previewHacLr();
}
// Chọn Từ Ngày xong thì điền luôn Đến Ngày: đa số nghỉ một ngày.
function onHacLrFrom() {
  const from = hacVal('hacLrFromDate'), to = document.getElementById('hacLrToDate');
  if (from && (!to.value || to.value < from)) to.value = from;
  previewHacLr();
}
function hacLrPayload() {
  const from = hacVal('hacLrFromDate'), u = hacLr.unit;
  return { typeId: hacLr.typeId, leaveType: hacLrType().group, unit: u, fromDate: from, toDate: u === 'DAY' ? hacVal('hacLrToDate') : from, ...(u === 'HALF' ? { half: hacLr.half } : {}), ...(u === 'HOUR' ? { startTime: hacVal('hacLrStartTime'), endTime: hacVal('hacLrEndTime') } : {}) };
}
const hacLrReady = (p) => p.fromDate && p.toDate && (p.unit !== 'HOUR' || (p.startTime && p.endTime));
function previewHacLr() {
  const seq = ++hacLrSeq; clearTimeout(hacLrTimer); drawHacLrSources(null);
  if (!hacLr) return drawHacLrTotals(null);
  const p = hacLrPayload();
  if (!hacLrReady(p)) { drawHacLrTotals(null); return hacLrMsg('', 'Chọn ngày để xem đơn này trừ bao nhiêu.'); }
  hacLrTimer = setTimeout(async () => {
    try { const d = await hacLeaveApi('/preview', {}, 'POST', p); if (seq === hacLrSeq) { hacLrMsg(d.tone, `${d.unit === 'HALF' ? `${d.startTime} – ${d.endTime}. ` : ''}${d.text}`); drawHacLrTotals(d); drawHacLrSources(d.sources); } }
    catch (err) { if (seq === hacLrSeq) { drawHacLrTotals(null); hacLrMsg('err', `⛔ ${err.message}`); } }
  }, 250);
}
// Nghỉ bù: đơn này lấy từ những lần làm thêm nào, phần hết hạn sớm lấy trước.
function drawHacLrSources(list) {
  const el = document.getElementById('hacLrSources'); el.classList.toggle('hidden', !list?.length); if (!list?.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<b>Hệ thống tự lấy phần hết hạn sớm nhất trước</b><div class="overflow-x-auto mt-1"><table class="w-full text-xs bg-white"><thead><tr class="border-b bg-gray-50">${['Nguồn', 'Hạn Dùng', 'Đang Có', 'Lấy Cho Đơn Này', 'Còn Lại'].map(t => `<th class="p-1.5 text-left">${t}</th>`).join('')}</tr></thead><tbody>${list.map(p => `<tr class="border-b">${[p.workDate ? `${p.category === 'STOCKTAKE' ? 'Kiểm kê' : 'Làm thêm'} ${formatDateVN(p.workDate)}` : 'Còn tồn từ trước', p.expiresOn ? formatDateVN(p.expiresOn) : 'Không hết hạn', `${hacNum(p.have)} giờ`, p.take ? `<b class="text-teal-700">${hacNum(p.take)} giờ</b>` : 'Chưa lấy', `${hacNum(p.left)} giờ`].map(x => `<td class="p-1.5">${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
async function uploadHacLeaveFiles(input) {
  const out = [];
  for (const f of input.files || []) { const d = await uploadFileToServer(f); out.push({ fileUrl: d.fileUrl, fileName: d.fileName || f.name }); }
  return out;
}
let hacLrSending = false;
async function submitHacLeaveRequest(e) {
  e.preventDefault();
  if (!hacLr || hacLrSending) return;
  const payload = { ...hacLrPayload(), reason: hacVal('hacLrReason').trim() }, filesOn = !document.getElementById('hacLrFilesWrap').classList.contains('hidden'), btn = document.getElementById('hacLrSubmit');
  if (!hacLrReady(payload)) return alert(payload.unit === 'HOUR' ? '⛔ Vui lòng chọn đủ Ngày Nghỉ, Từ Giờ, Đến Giờ.' : '⛔ Vui lòng chọn đủ ngày nghỉ.');
  hacLrSending = true; btn.disabled = true;
  try {
    payload.customData = await collectDynamicFieldsData('HAC_LEAVE_REQUEST');
    if (filesOn) payload.files = await uploadHacLeaveFiles(document.getElementById('hacLrFiles'));
    const newLeave = (await callCreateAction('leaveRequests', payload)).item;
    closeHacLeaveRequestModal();
    alert(`✅ Đã gửi đơn nghỉ, chờ ${newLeave.waitingFor || 'Nhân Sự'} duyệt.`);
    emailHacLeaveApprovers(newLeave, currentUser, newLeave.waitingHr ? 'Nhân Sự duyệt' : `Bước ${newLeave.waitingStep}`);
    await initDatabase(currentUser);
    renderHacSelfView();
  } catch (err) { alert('⛔ ' + err.message); } finally { hacLrSending = false; btn.disabled = false; }
}
async function removeHacLeaveFile(id, fileUrl) {
  if (!confirm('Gỡ giấy tờ này khỏi đơn?')) return;
  try { const d = await hacLeaveApi(`/leaves/${id}/files`, {}, 'POST', { remove: fileUrl }), leave = (DB.leaveRequests || []).find(r => r.id === Number(id)); if (leave) leave.files = d.files; renderHacSelfView(); } catch (err) { alert('⛔ ' + err.message); }
}
// Bổ sung giấy tờ cho đơn đã nộp (giấy nghỉ hưởng BHXH thường có sau).
function addHacLeaveFiles(id) { const el = document.getElementById('hacLeaveMoreFiles'); el.value = ''; el.dataset.leave = id; el.click(); }
async function onHacLeaveMoreFiles() {
  const el = document.getElementById('hacLeaveMoreFiles'), id = Number(el.dataset.leave);
  if (!el.files.length) return;
  try {
    const files = await uploadHacLeaveFiles(el), d = await hacLeaveApi(`/leaves/${id}/files`, {}, 'POST', { files }), leave = (DB.leaveRequests || []).find(r => r.id === id);
    if (leave) leave.files = d.files;
    renderHacSelfView(); alert('✅ Đã thêm giấy tờ.');
  } catch (err) { alert('⛔ ' + err.message); }
}

// ----- Cấu Hình > Loại Nghỉ -----
let hacTypes = null;
function setHacTypeMsg(ok, text) { const el = document.getElementById('hacTypeMsg'); el.textContent = text; el.className = `text-xs font-semibold empty:hidden ${ok ? 'text-green-700' : 'text-red-700'}`; }
async function loadHacLeaveTypes() { try { hacTypes = await hacLeaveApi('/types'); setHacTypeMsg(true, ''); renderHacLeaveTypes(); } catch (err) { setHacTypeMsg(false, `⛔ ${err.message}`); } }
function renderHacLeaveTypes() {
  const d = hacTypes, pay = { COMPANY: 'g', NONE: 'r', BHXH: 'b' }, fund = { ANNUAL: 'Phép năm', COMP: 'Quỹ nghỉ bù' }, limit = { ANNUAL: 'Theo quỹ phép', COMP: 'Theo quỹ nghỉ bù' };
  document.getElementById('hacTypeBody').innerHTML = Object.entries(d.groups).map(([g, label]) => `<tr class="bg-gray-50 border-b"><td colspan="6" class="p-2 font-bold">${HAC_LEAVE_ICONS[g]} ${escapeHtml(label)}</td></tr>` + d.types.filter(t => t.group === g).map(t => `<tr class="border-b hover:bg-gray-50">${hacTd([
    `<b>${escapeHtml(t.label)}</b>${t.active ? '' : ` ${hacChip('x', 'Ngừng dùng')}`}`, fund[g] || 'Không', hacChip(pay[t.pay], t.payText), t.units.map(u => d.units[u]).join(', '), t.maxDays === null ? limit[g] || 'Không giới hạn' : hacDays(t.maxDays),
    `<button type="button" data-op="openHacLeaveType" data-arg0="${cspArgLiteral(t.id)}" class="bg-slate-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-slate-700">Sửa</button>`])}</tr>`).join('')).join('');
}
function openHacLeaveType(id) {
  const t = id ? hacTypes.types.find(x => x.id === String(id)) : null, set = (k, v) => { document.getElementById(k).value = v; }, opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('');
  document.getElementById('hacLtTitle').textContent = t ? '✏️ Sửa Loại Nghỉ' : '➕ Thêm Loại Nghỉ';
  set('hacLtId', t?.id || ''); set('hacLtLabel', t?.label || ''); set('hacLtMax', t?.maxDays ?? '');
  const g = document.getElementById('hacLtGroup'), p = document.getElementById('hacLtPay'), a = document.getElementById('hacLtActive');
  g.innerHTML = opt(t ? hacTypes.groups : { PERSONAL: hacTypes.groups.PERSONAL, SICK: hacTypes.groups.SICK, MATERNITY: hacTypes.groups.MATERNITY }, t?.group || 'PERSONAL'); g.disabled = !!t;
  p.innerHTML = opt(hacTypes.pays, t?.pay || 'COMPANY'); p.disabled = !!t?.fixed; a.checked = t ? t.active : true; a.disabled = !!t?.fixed; document.getElementById('hacLtMax').disabled = !!t?.fixed;
  document.getElementById('hacLtLockNote').textContent = t?.fixed
    ? `🔒 "${t.label}" là loại phần mềm tự tính quỹ và lương nên không đổi được nhóm, tiền lương, số ngày tối đa và không ngừng dùng được, kể cả quản trị viên. Cần cách trả lương khác thì thêm loại nghỉ mới.`
    : t ? '🔒 Nhóm chỉ chọn lúc thêm mới. Cần nhóm khác thì thêm loại nghỉ mới và bỏ tick "Đang dùng" ở loại này.' : '';
  document.getElementById('hacLtUnits').innerHTML = Object.entries(hacTypes.units).map(([k, l]) => `<label class="inline-flex items-center gap-1.5"><input type="checkbox" value="${k}" class="w-4 h-4"${(t?.units || ['DAY']).includes(k) ? ' checked' : ''}> ${l}</label>`).join('');
  document.getElementById('hacLtMsg').textContent = ''; document.getElementById('hacLeaveTypeModal').classList.remove('hidden');
}
function closeHacLeaveType() { document.getElementById('hacLeaveTypeModal').classList.add('hidden'); }
async function saveHacLeaveType(e) {
  e.preventDefault();
  try {
    const d = await hacLeaveApi('/types', {}, 'PUT', { id: hacVal('hacLtId'), label: hacVal('hacLtLabel'), group: hacVal('hacLtGroup'), pay: hacVal('hacLtPay'), maxDays: hacVal('hacLtMax'), active: document.getElementById('hacLtActive').checked, units: [...document.querySelectorAll('#hacLtUnits input:checked')].map(x => x.value) });
    hacTypes.types = d.types; closeHacLeaveType(); renderHacLeaveTypes(); setHacTypeMsg(true, '✅ Đã lưu. Áp dụng cho đơn nộp từ bây giờ.');
  } catch (err) { document.getElementById('hacLtMsg').textContent = `⛔ ${err.message}`; }
}
