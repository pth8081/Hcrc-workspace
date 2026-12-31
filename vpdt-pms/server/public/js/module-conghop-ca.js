// ===== module-conghop-ca.js — Công & Phép > Cấu Hình: Ca Văn Phòng, Gán Ca, Trường Hợp Được Đi Muộn Về Sớm (v33.90) — /api/ho-shifts; quy tắc ở lib/hoShifts.js =====
let hacSh = null, hacShEdit = null, hacShSeq = 0;
async function hacShApi(path, method = 'GET', body) {
  const res = await fetch(`/api/ho-shifts${path}`, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({})); if (!res.ok) throw new Error(json.error || 'Không kết nối được máy chủ');
  if (json.config) DB.attendanceHoConfig = json.config; // giờ chung ở trình duyệt theo bản vừa lưu
  return json;
}
async function loadHacShifts() {
  const seq = ++hacShSeq, say = (t) => ['hacShEmpty', 'hacAsEmpty', 'hacFxEmpty'].forEach(id => { document.getElementById(id).textContent = t; }); if (!hacSh) say('⏳ Đang tải...');
  try { const d = await hacShApi('/'); if (seq !== hacShSeq) return; hacSh = d; say(''); renderHacShifts(); } catch (err) { if (seq === hacShSeq) { hacSh = null; ['hacShBody', 'hacAsBody', 'hacFxBody'].forEach(id => { document.getElementById(id).innerHTML = ''; }); say(`⛔ ${err.message}`); } }
}
const hacShState = (s) => ({ ON: hacChip('g', '✅ Đang áp dụng'), NEXT: hacChip('b', '⏳ Chưa tới ngày'), ENDED: hacChip('x', 'Đã hết hạn') }[s]);
const hacShRow = (cells) => `<tr class="border-b hover:bg-gray-50 align-top">${cells.map(c => `<td class="p-2">${c}</td>`).join('')}</tr>`;
const hacShActs = (edit, del, id) => `<span class="whitespace-nowrap">${hacOtBtn(edit, [id], 'bg-white border hover:bg-gray-50', '✏️ Sửa')} ${hacOtBtn(del, [id], 'bg-gray-200 text-gray-800 hover:bg-gray-300', '🗑️ Xoá')}</span>`;
function renderHacShifts() {
  const d = hacSh, on = d.shifts.filter(s => s.active !== false), off = d.shifts.filter(s => s.active === false);
  document.getElementById('hacShBody').innerHTML = [...on, ...off].map(s => hacShRow([`<b>${escapeHtml(s.name)}</b>${s.active === false ? `<br>${hacChip('x', 'Ngừng dùng')}` : ''}`, s.startTime, s.endTime, `${s.breakMinutes} phút`, `${s.lateGraceMinutes} phút`, `${s.people} người`,
    s.isDefault ? hacChip('g', '✅ Ca mặc định') : s.active === false ? '' : hacOtBtn('setHacShiftDefault', [s.id], 'bg-white border hover:bg-gray-50', 'Đặt Làm Mặc Định'),
    `<span class="whitespace-nowrap">${hacOtBtn('openHacShift', [s.id], 'bg-white border hover:bg-gray-50', '✏️ Sửa')} ${s.isDefault ? '' : hacOtBtn('setHacShiftActive', [s.id, s.active === false ? 'yes' : 'no'], 'bg-gray-200 text-gray-800 hover:bg-gray-300', s.active === false ? 'Dùng Lại' : 'Ngừng Dùng')}</span>`])).join('');
  document.getElementById('hacAsBody').innerHTML = d.assignments.map(a => hacShRow([a.kind === 'DEPT' ? `<b>Phòng:</b> ${escapeHtml(a.depts.join(', '))}` : `<b>Người:</b> ${a.people.map(p => `<span class="font-mono">${escapeHtml(p.code)}</span> ${escapeHtml(p.name)}${p.left ? ' <span class="text-gray-600">(đã nghỉ)</span>' : ''}`).join(', ')}`, escapeHtml(a.shiftName), formatDateVN(a.from), a.to ? formatDateVN(a.to) : 'Không giới hạn', hacShState(a.state), hacShActs('openHacAssign', 'deleteHacAssign', a.id)])).join('');
  document.getElementById('hacAsEmpty').textContent = d.assignments.length ? '' : 'Chưa gán ca cho ai: cả khối văn phòng theo ca mặc định.';
  document.getElementById('hacFxBody').innerHTML = d.flexCases.map(f => hacShRow([`<b class="font-mono">${escapeHtml(f.code)}</b> ${escapeHtml(f.name)}<br><span class="text-gray-600">${escapeHtml(f.dept)}</span>`, `${escapeHtml(d.reasons[f.reason] || '')}${f.birthDate ? `<br><span class="text-gray-600">con sinh ${formatDateVN(f.birthDate)}</span>` : ''}${f.note ? `<br><span class="text-gray-600">${escapeHtml(f.note)}</span>` : ''}`, escapeHtml(f.shift), `${f.lateMin} phút`, `${f.earlyMin} phút`, `${formatDateVN(f.from)} – ${formatDateVN(f.to)}`, hacShState(f.state), hacShActs('openHacFlex', 'deleteHacFlex', f.id)])).join('');
  document.getElementById('hacFxEmpty').textContent = d.flexCases.length ? '' : 'Chưa có trường hợp nào.';
}

// ----- Hộp thoại dùng chung cho ba phần -----
const hacShField = (id, label, input) => `<div><label class="block font-semibold text-gray-600 mb-1" for="${id}">${label}</label>${input}</div>`;
const hacShInput = (id, label, type, value, extra = '') => hacShField(id, label, `<input type="${type}" id="${id}" value="${escapeHtml(String(value ?? ''))}" ${extra} class="w-full border p-1.5 rounded bg-white">`);
const hacShSelect = (id, label, options, value, extra = '') => hacShField(id, label, `<select id="${id}" ${extra} class="w-full border p-1.5 rounded bg-white">${options.map(([v, t]) => `<option value="${escapeHtml(String(v))}" ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}</select>`);
const hacShGrid = (...a) => `<div class="grid grid-cols-2 gap-2">${a.join('')}</div>`;
function openHacShForm(kind, id, title, html) {
  hacShEdit = { kind, id }; document.getElementById('hacShTitle').textContent = title;
  document.getElementById('hacShForm').innerHTML = `${html}<p id="hacShMsg" role="status" class="font-semibold text-red-700 empty:hidden"></p><button type="submit" class="w-full bg-teal-600 text-white py-2 rounded font-semibold hover:bg-teal-700">💾 Lưu</button>`;
  document.getElementById('hacShModal').classList.remove('hidden');
}
function closeHacShModal() { document.getElementById('hacShModal').classList.add('hidden'); hacShEdit = null; }
function openHacShift(id) {
  if (!hacSh) return; const s = hacSh.shifts.find(x => x.id === Number(id)), v = s || { name: '', startTime: '08:30', endTime: '17:30', breakMinutes: 60, lateGraceMinutes: 0 };
  openHacShForm('shifts', s?.id || null, s ? '✏️ Sửa Ca' : '➕ Thêm Ca Văn Phòng', hacShInput('hacShName', 'Tên Ca', 'text', v.name, 'required maxlength="60" placeholder="VD: Hành chính 2"') + hacShGrid(hacShInput('hacShStart', 'Giờ Vào', 'time', v.startTime, 'required'), hacShInput('hacShEnd', 'Giờ Ra', 'time', v.endTime, 'required'), hacShInput('hacShBreak', 'Nghỉ Trưa (phút)', 'number', v.breakMinutes, 'min="0" max="240" required'), hacShInput('hacShGrace', 'Trễ Được Phép (phút)', 'number', v.lateGraceMinutes, 'min="0" max="120" required')) + (s ? '<p class="rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">Sửa giờ thì các ngày trước đây của ca này cũng tính lại. Muốn đổi giờ từ một ngày nhất định, hãy thêm ca mới rồi gán ca từ ngày đó.</p>' : ''));
}
function openHacAssign(id) {
  if (!hacSh) return; const a = hacSh.assignments.find(x => x.id === Number(id)), v = a || { kind: 'PERSON', people: [], depts: [], shiftId: '', from: hacSh.today, to: '' };
  openHacShForm('assignments', a?.id || null, a ? '✏️ Sửa Nhóm Gán Ca' : '👥 Gán Ca', hacShGrid(hacShSelect('hacAsKind', 'Áp Dụng Theo', [['PERSON', 'Người'], ['DEPT', 'Phòng ban']], v.kind, 'data-op-change="onHacAsKind"'), hacShSelect('hacAsShift', 'Ca', hacSh.shifts.filter(s => s.active !== false || s.id === v.shiftId).map(s => [s.id, `${s.name} (${s.startTime} – ${s.endTime})`]), v.shiftId))
    + '<div id="hacAsPeopleWrap"><div class="font-semibold text-gray-600 mb-1">Nhân Viên Văn Phòng (chọn nhiều người)</div><div id="hacAsPeople"></div></div><div id="hacAsDeptsWrap"><div class="font-semibold text-gray-600 mb-1">Phòng Ban (chọn nhiều phòng)</div><div id="hacAsDepts"></div></div>' + hacShGrid(hacShInput('hacAsFrom', 'Từ Ngày', 'date', v.from, 'required'), hacShInput('hacAsTo', 'Đến Ngày (để trống: không giới hạn)', 'date', v.to)));
  const office = hacSh.staff.filter(e => e.office), known = new Set(office.map(e => e.code)), opts = { chipClass: 'bg-teal-100 text-teal-800', hoverClass: 'hover:bg-teal-50' };
  renderMultiSelectDropdown('hacAsPeople', [...office, ...v.people.filter(p => !known.has(p.code))].map(e => ({ value: e.code, label: `${e.code} ${e.name}${e.dept ? `, ${e.dept}` : ''}` })), v.people.map(p => p.code), { ...opts, placeholder: 'Gõ tên, mã hoặc phòng để tìm...', emptyText: 'Chưa chọn ai.' });
  renderMultiSelectDropdown('hacAsDepts', [...new Set([...hacSh.depts, ...v.depts])], v.depts, { ...opts, placeholder: 'Gõ tên phòng để tìm...', emptyText: 'Chưa chọn phòng nào.' }); onHacAsKind();
}
function onHacAsKind() { const dept = document.getElementById('hacAsKind').value === 'DEPT'; document.getElementById('hacAsPeopleWrap').classList.toggle('hidden', dept); document.getElementById('hacAsDeptsWrap').classList.toggle('hidden', !dept); }
function openHacFlex(id) {
  if (!hacSh) return; const f = hacSh.flexCases.find(x => x.id === Number(id)), c = hacSh.childDefault, v = f || { reason: 'CHILD', months: c.months, lateMin: c.lateMin, earlyMin: c.earlyMin, birthDate: '', from: '', to: '', note: '' };
  openHacShForm('flex', f?.id || null, f ? '✏️ Sửa Trường Hợp' : '🍼 Thêm Trường Hợp', '<div><div class="font-semibold text-gray-600 mb-1">Nhân Viên</div><div id="hacFxWho"></div></div>' + hacShGrid(hacShSelect('hacFxReason', 'Lý Do', Object.entries(hacSh.reasons), v.reason, 'data-op-change="onHacFxChange"'), '<div></div>', hacShInput('hacFxBirth', 'Ngày Sinh Con', 'date', v.birthDate, 'data-op-change="onHacFxChange"'), hacShInput('hacFxMonths', 'Số Tháng Được Hưởng', 'number', v.months || c.months, 'min="1" max="36" data-op-change="onHacFxChange"'), hacShInput('hacFxLate', 'Được Đi Muộn (phút)', 'number', v.lateMin, 'min="0" max="240" required'), hacShInput('hacFxEarly', 'Được Về Sớm (phút)', 'number', v.earlyMin, 'min="0" max="240" required'), hacShInput('hacFxFrom', 'Áp Dụng Từ', 'date', v.from), hacShInput('hacFxTo', 'Áp Dụng Đến', 'date', v.to)) + hacShInput('hacFxNote', 'Ghi Chú', 'text', v.note, 'maxlength="200"'));
  const known = new Set(hacSh.staff.map(e => e.code)); renderMultiSelectDropdown('hacFxWho', [...hacSh.staff, ...(f && !known.has(f.code) ? [f] : [])].map(e => ({ value: e.code, label: `${e.code} ${e.name}${e.dept ? `, ${e.dept}` : ''}` })), f ? [f.code] : [], { placeholder: 'Gõ tên hoặc mã để tìm (chọn một người)...', emptyText: 'Chưa chọn ai.', chipClass: 'bg-teal-100 text-teal-800', hoverClass: 'hover:bg-teal-50' }); onHacFxChange();
}
// Con nhỏ: Áp Dụng Đến tự tính từ ngày sinh và số tháng, giống lib/hoShifts.js childUntil().
function onHacFxChange() {
  const child = document.getElementById('hacFxReason').value === 'CHILD', birth = document.getElementById('hacFxBirth').value, months = Number(document.getElementById('hacFxMonths').value), to = document.getElementById('hacFxTo'), from = document.getElementById('hacFxFrom');
  ['hacFxBirth', 'hacFxMonths'].forEach(id => { const el = document.getElementById(id); el.closest('div').classList.toggle('hidden', !child); el.required = child; }); to.readOnly = child; to.classList.toggle('bg-gray-100', child); from.required = to.required = !child;
  if (!child || !birth || !(months > 0)) return; const [y, m, d] = birth.split('-').map(Number), last = new Date(y, m + months, 0); to.value = hacLocalDay(d > last.getDate() ? last : new Date(y, m - 1 + months, d - 1)); if (!from.value || from.value < birth || from.value > to.value) from.value = birth;
}
async function submitHacShModal(e) {
  e.preventDefault(); if (!hacShEdit) return; const v = (id) => document.getElementById(id).value.trim(), { kind, id } = hacShEdit, msg = document.getElementById('hacShMsg'), btn = document.querySelector('#hacShForm button[type=submit]'); let body;
  if (kind === 'shifts') body = { name: v('hacShName'), startTime: v('hacShStart'), endTime: v('hacShEnd'), breakMinutes: v('hacShBreak'), lateGraceMinutes: v('hacShGrace') };
  else if (kind === 'assignments') body = { kind: v('hacAsKind'), shiftId: v('hacAsShift'), people: getMultiSelectValues('hacAsPeople'), depts: getMultiSelectValues('hacAsDepts'), from: v('hacAsFrom'), to: v('hacAsTo') };
  else { const who = getMultiSelectValues('hacFxWho'); if (who.length !== 1) { msg.textContent = '⛔ Vui lòng chọn đúng một nhân viên.'; return; } body = { employeeCode: who[0], reason: v('hacFxReason'), birthDate: v('hacFxBirth'), months: v('hacFxMonths'), lateMin: v('hacFxLate'), earlyMin: v('hacFxEarly'), from: v('hacFxFrom'), to: v('hacFxTo'), note: v('hacFxNote') }; }
  btn.disabled = true; try { await hacShApi(`/${kind}`, 'POST', { ...body, ...(id ? { id } : {}) }); closeHacShModal(); showApprovalToast('✅ Đã lưu.'); await loadHacShifts(); } catch (err) { msg.textContent = `⛔ ${err.message}`; } finally { btn.disabled = false; }
}
async function hacShDo(question, path, method, body) { if (!confirm(question)) return; try { await hacShApi(path, method, body); } catch (err) { alert('⛔ ' + err.message); } loadHacShifts(); }
const hacShName = (id) => hacSh?.shifts.find(s => s.id === Number(id))?.name || '';
function setHacShiftDefault(id) { return hacShDo(`Đặt "${hacShName(id)}" làm ca mặc định? Mọi người chưa được gán ca sẽ tính theo giờ của ca này, kể cả khi xem lại các ngày trước.`, `/shifts/${Number(id)}/default`, 'POST', {}); }
function setHacShiftActive(id, yes) { return hacShDo(`${yes === 'yes' ? 'Dùng lại' : 'Ngừng dùng'} ca "${hacShName(id)}"?`, `/shifts/${Number(id)}/active`, 'POST', { active: yes === 'yes' }); }
function deleteHacAssign(id) { return hacShDo('Xoá nhóm gán ca này? Các ngày trước đây của nhóm cũng sẽ tính lại theo ca khác. Nếu chỉ muốn dừng từ nay, hãy bấm Sửa và nhập Đến Ngày.', `/assignments/${Number(id)}`, 'DELETE'); }
function deleteHacFlex(id) { return hacShDo('Xoá trường hợp này? Các ngày trước đây cũng sẽ tính lại đi muộn, về sớm. Nếu nhập nhầm mới nên xoá.', `/flex/${Number(id)}`, 'DELETE'); }
