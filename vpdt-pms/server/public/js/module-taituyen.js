// module-taituyen.js — Hộp thoại Tái tuyển và khai chữ đầu mã nhân viên của từng công ty (v33.86).
// Dùng chung cho Hồ Sơ Nhân Sự (module-hrprofile.js) và Onboarding (module-hrlifecycle.js). Hai câu hỏi bắt buộc, không chọn sẵn.
let ttState = null; // { o: thông tin từ máy chủ, company, legalEntity, tenure, startDate, onDone, busy }
const ttDate = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
async function ttApi(method, url, body) {
  let res; try { res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined }); } catch (e) { throw new Error('Không kết nối được máy chủ'); }
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({})); if (!res.ok) throw new Error(json.error || 'Có lỗi xảy ra'); return json;
}
// intro: mở từ lỗi trùng CCCD, hiện màn báo trước. onDone(lựa chọn, thông tin): trả lời xong; ném lỗi thì hộp thoại giữ nguyên để sửa.
async function openRehire({ code, nationalId, dateOfBirth, startDate, intro, onDone }) {
  try {
    const o = await ttApi('GET', `/api/hr-profile/rehire-options?${new URLSearchParams({ code, nationalId: nationalId || '', dateOfBirth: dateOfBirth || '' })}`);
    ttState = { o, intro: !!intro, company: '', legalEntity: '', tenure: '', startDate: startDate || '', onDone, busy: false }; ttRender(); document.getElementById('rehireModal').classList.remove('hidden');
  } catch (err) { alert('⛔ ' + err.message); }
}
function closeRehire() { document.getElementById('rehireModal').classList.add('hidden'); ttState = null; }
function ttCancel() { if (!ttState?.busy) closeRehire(); }
function ttStart() { ttState.intro = false; ttRender(); }
function ttPick(kind, value) { if (!ttState || ttState.busy) return; ttState[kind] = value; ttRender(); document.querySelector(`#rehireBody [data-arg0="${kind}"][data-arg1="${value}"]`)?.focus(); }
function ttEntity(value) { ttState.legalEntity = value; ttRender(); document.getElementById('ttEntity')?.focus(); }
function ttDay(value) { ttState.startDate = value; ttFoot(); }
const ttTarget = () => (ttState.company === 'OTHER' ? ttState.o.companies.find(c => c.name === ttState.legalEntity && c.code) : null);
// → { missing: câu nhắc } hoặc { ok, lines }
function ttResult() {
  const s = ttState, o = s.o, need = [!s.startDate && 'ngày vào làm lại', (!s.company || (s.company === 'OTHER' && !ttTarget())) && (s.company ? 'công ty' : 'mục 1'), !s.tenure && 'mục 2'].filter(Boolean);
  if (s.startDate && o.left && s.startDate < o.left) return { missing: `Ngày vào làm lại không được trước ngày nghỉ việc ${ttDate(o.left)}.` };
  if (need.length) return { missing: `Chọn đủ ${need.join(', ')} để tiếp tục.` };
  return { ok: true, lines: ttLines(o, s, ttTarget()) };
}
// t: công ty chuyển sang, null khi về công ty cũ.
function ttLines(o, s, t) {
  const base = s.tenure === 'CONTINUE' ? o.tenureBase : s.startDate;
  return t ? [`${t.back ? 'Lấy lại mã cũ' : 'Mã mới'} ${t.code}, ${t.name}. Thâm niên tính từ ${ttDate(base)}.`, `Hồ sơ ${o.code} giữ nguyên trạng thái đã nghỉ, cùng hợp đồng và phiếu lương cũ.`] : [`Giữ mã ${o.code}${o.company ? `, ${o.company}` : ''}. Thâm niên tính từ ${ttDate(base)}.`, 'Lịch sử làm việc trước đây vẫn xem được trong hồ sơ.'];
}
function ttFoot() {
  const r = ttResult(), box = document.getElementById('ttSummary'), btn = document.getElementById('ttNext'); if (!box) return;
  box.className = `mt-4 rounded-lg border p-3 ${r.ok ? 'border-teal-700 bg-teal-50' : 'border-amber-700 bg-amber-50'}`;
  box.innerHTML = r.ok ? `<b>Kết quả</b>${r.lines.map(l => `<br>${escapeHtml(l)}`).join('')}` : escapeHtml(r.missing);
  document.getElementById('ttCancel').disabled = ttState.busy; btn.disabled = !r.ok || ttState.busy; btn.textContent = ttState.busy ? 'Đang xử lý...' : 'Tiếp tục';
}
function ttRender() {
  const s = ttState, o = s.o, e = escapeHtml, btn = 'px-4 py-2 rounded font-bold text-sm', star = '<span class="text-red-700">*</span>';
  const who = `<div class="rounded-lg border border-gray-300 bg-gray-100 p-3 mb-4"><b>${e(o.fullName || '(chưa rõ tên)')}</b>, mã cũ <b>${e(o.code)}</b><br>${e([o.company, [o.jobTitle, o.dept].filter(Boolean).join(', ')].filter(Boolean).join(' · ') || 'Chưa rõ công ty')}<br>Vào làm ${o.joined ? ttDate(o.joined) : 'chưa rõ'} · Nghỉ việc ${o.left ? ttDate(o.left) : 'chưa rõ'}</div>`;
  const close = `<button type="button" data-op="ttCancel" id="ttCancel" class="${btn} border border-gray-500 bg-white text-gray-900 hover:bg-gray-100">${s.intro ? 'Đóng' : 'Hủy'}</button>`;
  document.getElementById('rehireTitle').textContent = s.intro ? 'Người này đã từng làm việc' : 'Tái tuyển nhân viên';
  if (s.intro) {
    document.getElementById('rehireBody').innerHTML = `<p class="mb-3">CCCD vừa nhập trùng với một hồ sơ đã nghỉ việc. Mỗi người chỉ có một hồ sơ đang làm việc, nên cần tái tuyển thay vì tạo mới.</p>${who}`;
    document.getElementById('rehireFoot').innerHTML = `${close}<button type="button" data-op="ttStart" class="${btn} bg-teal-700 text-white hover:bg-teal-800">Tái tuyển người này</button>`; return;
  }
  const opt = (kind, value, title, note, extra = '') => { const on = s[kind] === value; return `<div class="rounded-lg border-2 mb-2 ${on ? 'border-teal-700 bg-teal-50' : 'border-gray-400 bg-white'}"><button type="button" role="radio" aria-checked="${on}" data-op="ttPick" data-arg0="${kind}" data-arg1="${value}" class="w-full text-left flex gap-3 p-3"><span class="flex-none mt-0.5 w-4 h-4 rounded-full border-2 ${on ? 'border-teal-700 bg-teal-700' : 'border-gray-600 bg-white'}"></span><span><b class="block">${title}</b><span class="text-gray-700 text-xs">${note}</span></span></button>${on ? extra : ''}</div>`; };
  const t = ttTarget(), entity = `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 px-3 pb-3"><label class="block">Công ty<select id="ttEntity" data-op-change="ttEntity" data-arg-value="0" class="block w-full border border-gray-500 rounded p-2 mt-1 bg-white"><option value="">-- Chọn công ty --</option>${o.companies.map(c => `<option value="${e(c.name)}" ${c.name === s.legalEntity ? 'selected' : ''} ${c.code ? '' : 'disabled'}>${e(c.name)}${c.code ? ` (mã ${e(c.prefix)})` : ' (chưa khai chữ đầu mã)'}</option>`).join('')}</select></label><div>${t?.back ? 'Mã nhân viên cũ ở công ty này' : 'Mã nhân viên mới (dự kiến)'}<div class="border border-gray-500 rounded p-2 mt-1 bg-gray-100 font-bold" id="ttCode">${t ? e(t.code) : '&nbsp;'}</div></div>${o.companies.some(c => !c.code) || !o.companies.length ? `<div class="sm:col-span-2 text-xs text-gray-700">${o.companies.length ? 'Công ty chưa khai chữ đầu của mã nhân viên thì chưa chọn được.' : 'Danh mục Đơn Vị (Pháp Nhân) chưa có công ty nào khác.'}${o.canSetCodes && o.companies.length ? ' <button type="button" data-op="openCompanyCodes" class="font-bold text-teal-800 underline">Khai mã công ty</button>' : ' Vui lòng nhờ Nhân Sự khai.'}</div>` : ''}</div>`;
  document.getElementById('rehireBody').innerHTML = `${who}<label class="block mb-4">Ngày vào làm lại ${star}<input type="date" id="ttDay" value="${e(s.startDate)}" data-op-change="ttDay" data-arg-value="0" class="block w-full sm:w-1/2 border border-gray-500 rounded p-2 mt-1"></label>
    <div role="radiogroup" aria-label="Tái tuyển vào công ty nào"><div class="font-bold mb-2">1. Tái tuyển vào công ty nào? ${star}</div>${opt('company', 'OLD', `Công ty cũ${o.company ? `: ${e(o.company)}` : ''}`, `Lấy đúng mã nhân viên cũ ${e(o.code)}.`)}${opt('company', 'OTHER', 'Chuyển sang công ty khác', 'Hệ thống cấp mã tiếp theo của công ty mới.', entity)}</div>
    <div role="radiogroup" aria-label="Thâm niên tính thế nào" class="mt-4"><div class="font-bold mb-2">2. Thâm niên tính thế nào? ${star}</div>${o.tenureBase ? opt('tenure', 'CONTINUE', 'Tái sử dụng hồ sơ, tính tiếp thâm niên', `Tính từ ngày ${ttDate(o.tenureBase)}, không trừ thời gian đã nghỉ.`) : `<div class="rounded-lg border-2 border-gray-300 bg-gray-100 p-3 mb-2 text-gray-700"><b class="block">Tái sử dụng hồ sơ, tính tiếp thâm niên</b><span class="text-xs">Chưa chọn được vì hồ sơ ${e(o.code)} chưa có ngày vào làm. Bổ sung "Ngày vào HCRC" trên hồ sơ rồi mở lại.</span></div>`}${opt('tenure', 'RESET', 'Hồ sơ mới, tính lại từ đầu', 'Tính từ ngày vào làm lại.')}</div>
    <div id="ttSummary" aria-live="polite"></div>${o.account?.locked ? `<p class="mt-3 text-xs text-gray-700">Tài khoản đăng nhập ${e(o.account.username)} đang khoá. Quản Trị cần mở lại và kiểm tra quyền trước ngày vào làm.</p>` : ''}`;
  document.getElementById('rehireFoot').innerHTML = `${close}<button type="button" id="ttNext" data-op="ttNext" class="${btn} bg-teal-700 text-white hover:bg-teal-800 disabled:bg-gray-300 disabled:text-gray-600">Tiếp tục</button>`;
  ttFoot();
}
async function ttNext() {
  const s = ttState; if (!s || s.busy || !ttResult().ok) return;
  s.busy = true; ttFoot();
  try { await s.onDone({ company: s.company, legalEntity: s.company === 'OTHER' ? s.legalEntity : '', tenure: s.tenure, startDate: s.startDate, code: ttTarget()?.code || s.o.code, lines: ttResult().lines }, s.o); if (ttState === s) closeRehire(); } catch (err) { alert('⛔ ' + err.message); } finally { s.busy = false; if (ttState === s) ttFoot(); }
}

// ===== Khai chữ đầu mã nhân viên của từng công ty =====
function ccRender({ companies, canEdit }) {
  const e = escapeHtml, cell = 'border border-gray-300 p-2 text-left';
  document.getElementById('companyCodesBody').innerHTML = companies.length ? `<div class="overflow-x-auto"><table class="cc-table w-full border-collapse"><thead><tr class="bg-gray-100">${['Công ty', 'Chữ đầu của mã', 'Mã lớn nhất đang có', 'Mã sẽ cấp tiếp theo'].map(h => `<th class="${cell}">${h}</th>`).join('')}</tr></thead><tbody>${companies.map(c => `<tr><td class="${cell}">${e(c.name)}</td><td class="${cell}">${canEdit ? `<input data-company="${e(c.name)}" value="${e(c.prefix)}" maxlength="10" placeholder="Chưa khai" aria-label="Chữ đầu mã của ${e(c.name)}" class="cc-code border border-gray-500 rounded p-1.5 w-28 uppercase">` : e(c.prefix || 'Chưa khai')}</td><td class="${cell}">${e(c.max || 'Chưa có')}</td><td class="${cell} font-bold">${e(c.next || 'Chưa có')}</td></tr>`).join('')}</tbody></table></div>` : '<p>Danh mục Đơn Vị (Pháp Nhân) chưa có công ty nào.</p>';
  document.getElementById('companyCodesSave').classList.toggle('hidden', !canEdit || !companies.length);
}
async function openCompanyCodes() {
  try { ccRender(await ttApi('GET', '/api/hr-profile/company-codes')); document.getElementById('companyCodesModal').classList.remove('hidden'); } catch (err) { alert('⛔ ' + err.message); }
}
function closeCompanyCodes() { document.getElementById('companyCodesModal').classList.add('hidden'); }
async function saveCompanyCodes() {
  const btn = document.getElementById('companyCodesSave'), codes = Object.fromEntries([...document.querySelectorAll('#companyCodesBody .cc-code')].map(i => [i.dataset.company, i.value.trim()])); btn.disabled = true;
  try {
    ccRender({ ...(await ttApi('PUT', '/api/hr-profile/company-codes', { codes })), canEdit: true }); alert('✅ Đã lưu chữ đầu mã nhân viên.');
    if (ttState) { const s = ttState, o = await ttApi('GET', `/api/hr-profile/rehire-options?${new URLSearchParams({ code: s.o.code, nationalId: s.o.nationalId, dateOfBirth: s.o.dateOfBirth })}`); if (ttState === s) { s.o = o; ttRender(); } closeCompanyCodes(); }
  } catch (err) { alert('⛔ ' + err.message); } finally { btn.disabled = false; }
}
