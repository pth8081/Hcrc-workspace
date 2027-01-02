// ===== module-conghop-phep.js — Công & Phép: phép năm cộng dần theo tháng, up phép bằng Excel, Quy Định Phép và tab Báo Cáo =====
// Nạp cùng cụm "conghop" (MODULE_LOAD_GROUPS ở core.js). Mọi số phép do máy chủ tính (/api/annual-leave), trình duyệt chỉ hiển thị.
const hacLeaveUrl = (path, params) => { const q = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v)); return `/api/annual-leave${path}${[...q].length ? `?${q}` : ''}`; };
async function hacLeaveApi(path, params, method = 'GET', body) {
  const res = await fetch(hacLeaveUrl(path, params), body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || 'Không kết nối được máy chủ');
  return json;
}
const hacVal = (id) => document.getElementById(id).value.trim();
const hacDays = (n) => `${hacNum(n)} ngày`;
const hacAvail = (n) => `<b class="${n > 0 ? 'text-green-700' : 'text-red-700'}">${hacDays(n)}</b>`;
const hacTd = (cells) => cells.map(c => `<td class="p-2">${c}</td>`).join('');
const hacPerson = (r) => `<b class="font-mono">${escapeHtml(r.code)}</b> ${escapeHtml(r.name)}`;
// Bấm Xem nhiều lần liên tiếp: chỉ lượt gọi sau cùng được vẽ.
const hacLeaveTurn = {};
const hacLatest = (key) => { const n = hacLeaveTurn[key] = (hacLeaveTurn[key] || 0) + 1; return () => hacLeaveTurn[key] === n; };

// ----- Của Tôi -----
let hacMyLeave = null; // { year, leave, accrual } tính đến hôm nay
async function loadHacMyLeave() {
  loadHacMyMonths();
  const box = document.getElementById('hacSelfLeaveCards'), last = hacLatest('mine');
  try { const d = await hacLeaveApi('/mine'); if (!last()) return; hacMyLeave = d; } catch (err) { if (last()) { hacMyLeave = null; box.innerHTML = `<p class="text-red-700 text-xs col-span-full">⛔ ${escapeHtml(err.message)}</p>`; } return; }
  const l = hacMyLeave.leave, card = (cls, title, value, note) => `<div class="${cls} border rounded p-3"><div class="text-[11px] font-semibold text-gray-700">${title}</div><div class="text-sm font-bold mt-1">${value}</div><div class="text-[11px] text-gray-600 mt-0.5">${note}</div></div>`;
  if (!l) { box.innerHTML = card('bg-amber-50 border-amber-200', `Phép năm ${hacMyLeave.year}`, 'Chưa có quỹ phép', 'Vui lòng liên hệ Nhân Sự'); return; }
  const plus = [[l.senior, 'thâm niên'], [l.extra, 'cộng thêm']].filter(([n]) => n > 0).map(([n, t]) => `${hacNum(n)} ${t}`).join(', ');
  box.innerHTML = card('bg-green-50 border-green-200', `Phép được đăng ký${hacMyLeave.accrual === 'MONTHLY' ? ` (đến tháng ${l.month})` : ''}`, hacDays(l.available), `${l.next ? `Cho ngày nghỉ tháng ${l.next.month}: ${hacDays(l.next.available)}. ` : ''}Đã nghỉ ${hacNum(l.used)}${hacPriorText(l)}, chờ duyệt ${hacNum(l.pending)}`)
    + card('bg-amber-50 border-amber-200', 'Phép năm trước còn dùng được', hacDays(l.carryLeft), l.carryExpired > 0 ? `Đã hết hạn ${hacDays(l.carryExpired)} từ ${formatDateVN(l.carryUntil)}` : l.carry > 0 ? `Có ${hacNum(l.carry)}, hạn dùng ${formatDateVN(l.carryUntil)}` : 'Không có phép chuyển sang')
    + card('bg-blue-50 border-blue-200', 'Phép còn nếu tính cả năm', hacDays(l.yearLeft), `Cả năm ${hacDays(l.total)}${plus ? `, gồm ${plus}` : ''}`);
}
// ----- Phép và nghỉ bù theo từng tháng (dùng chung cho Của Tôi và Quản Lý) -----
function hacMonthsHtml(d) {
  const now = new Date(), later = (m) => d.year > now.getFullYear() || (d.year === now.getFullYear() && m > now.getMonth() + 1), l = d.leave, num = (n, unit) => (n > 0 ? `<b>${hacNum(n)}</b> ${unit}` : '—');
  const date = (x) => `${formatDateVN(x.from).slice(0, 5)}${x.to !== x.from ? ` đến ${formatDateVN(x.to).slice(0, 5)}` : ''}`, one = (x) => `<div>${date(x)}: ${x.kind === 'COMP' ? `nghỉ bù ${hacNum(x.hours)} giờ` : `phép ${hacNum(x.days)} ngày`}${x.status === 'PENDING' ? ' <span class="text-amber-800 font-semibold">(chờ duyệt)</span>' : ''}</div>`;
  const wait = (m) => [[m.annualPending, 'ngày phép'], [m.compPending, 'giờ bù']].filter(([n]) => n > 0).map(([n, t]) => `${hacNum(n)} ${t}`).join(', ') || '—';
  const box = (cls, title, value, note) => `<div class="${cls} border rounded p-3"><div class="font-semibold text-gray-700">${title}</div><div class="text-base font-bold mt-1">${value}</div><div class="text-gray-700 mt-0.5">${note}</div></div>`;
  const row = (name, a, c, w, dates, cls = '') => `<tr class="border-b ${cls}"><td class="p-2 whitespace-nowrap">${name}</td><td class="p-2">${a}</td><td class="p-2">${c}</td><td class="p-2">${w}</td><td class="p-2">${dates}</td></tr>`;
  const extra = [[d.prior, 'Trước khi dùng phần mềm'], [d.noLeave, 'Đã trừ, không còn đơn']].filter(([n]) => n > 0);
  return `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2">${l ? box('bg-green-50 border-green-300', `Phép còn lại năm ${d.year}`, hacDays(l.yearLeft), `Đã nghỉ ${hacNum(l.used)} trên ${hacNum(l.total)} ngày. Đăng ký được ${l.month === now.getMonth() + 1 && d.year === now.getFullYear() ? 'bây giờ' : `đến tháng ${l.month}`}: ${hacDays(l.available)}`) : box('bg-amber-50 border-amber-300', `Phép còn lại năm ${d.year}`, 'Chưa có quỹ phép', 'Vui lòng liên hệ Nhân Sự')}
    ${box('bg-blue-50 border-blue-300', 'Nghỉ bù còn lại (tính đến hôm nay)', `${hacNum(d.comp.left)} giờ`, `Khoảng ${hacNum(d.comp.left / d.hoursPerDay)} ngày${d.comp.nextExpiry ? `, hết hạn gần nhất ${formatDateVN(d.comp.nextExpiry)}` : ''}. Năm ${d.year} đã nghỉ bù ${hacNum(d.sums.comp)} giờ`)}</div>
    <div class="overflow-x-auto"><table class="w-full"><thead><tr class="border-b bg-gray-100 text-left"><th class="p-2">Tháng</th><th class="p-2">Phép Đã Nghỉ</th><th class="p-2">Nghỉ Bù Đã Nghỉ</th><th class="p-2">Chờ Duyệt</th><th class="p-2">Ngày Nghỉ</th></tr></thead><tbody>
    ${extra.map(([n, t]) => row(t, num(n, 'ngày'), '—', '—', 'Không rõ tháng')).join('')}
    ${d.months.map(m => row(`Tháng ${m.month}`, num(m.annual, 'ngày'), num(m.comp, 'giờ'), wait(m), m.dates.map(one).join('') || (later(m.month) ? 'Chưa tới' : '—'), later(m.month) && !m.dates.length ? 'text-gray-500' : '')).join('')}
    ${row('<b>Cộng</b>', num(d.sums.annual + d.prior + d.noLeave, 'ngày'), num(d.sums.comp, 'giờ'), wait(d.sums), '', 'bg-gray-50')}</tbody></table></div>`;
}
async function loadHacMyMonths() {
  const sel = document.getElementById('hacSelfMonthYear'), box = document.getElementById('hacSelfMonths'), last = hacLatest('months'), y = new Date().getFullYear();
  if (!sel.value || sel.dataset.who !== currentUser?.username) { sel.dataset.who = currentUser?.username || ''; sel.innerHTML = [y + 1, y, y - 1].map(v => `<option value="${v}"${v === y ? ' selected' : ''}>${v}</option>`).join(''); } // đổi người đăng nhập thì về năm nay
  try { const d = await hacLeaveApi('/monthly', { year: sel.value }); if (last()) box.innerHTML = hacMonthsHtml(d); } catch (err) { if (last()) box.innerHTML = `<p class="text-red-700">⛔ ${escapeHtml(err.message)}</p>`; }
}
async function openHacMonths(code) {
  const body = document.getElementById('hacMonthsBody'), title = document.getElementById('hacMonthsTitle'), last = hacLatest('monthsOf'); title.textContent = '📊 Phép và nghỉ bù theo tháng'; body.textContent = '⏳ Đang tải...'; document.getElementById('hacMonthsModal').classList.remove('hidden');
  try { const d = await hacLeaveApi('/monthly', { code, year: hacMgrLeaveYear() }); if (!last()) return; title.textContent = `📊 ${d.code} ${d.name}: phép và nghỉ bù theo tháng, năm ${d.year}`; body.innerHTML = hacMonthsHtml(d); } catch (err) { if (last()) body.innerHTML = `<p class="text-red-700">⛔ ${escapeHtml(err.message)}</p>`; }
}
document.addEventListener('keydown', (e) => { const m = document.getElementById('hacMonthsModal'); if (e.key === 'Escape' && m && !m.classList.contains('hidden')) closeHacMonths(); });
function closeHacMonths() { hacLatest('monthsOf'); document.getElementById('hacMonthsModal').classList.add('hidden'); }

// ----- Quản Lý: bảng phép và nghỉ bù -----
let hacMgrLeave = null;
const hacMgrLeaveYear = () => Number(hacVal('hacMgrLeaveYear')) || new Date().getFullYear();
// Ngày tính của năm đang chọn: hôm nay, hoặc đầu năm sau, cuối năm trước.
function hacMgrLeaveDay() { const y = hacMgrLeaveYear(), now = new Date(); return y === now.getFullYear() ? hacLocalDay(now) : y > now.getFullYear() ? `${y}-01-01` : `${y}-12-31`; }
const hacMgrLeaveQuery = () => ({ day: hacMgrLeaveDay(), dept: hacVal('hacMgrLeaveDept'), q: hacVal('hacMgrLeaveQ') });
function initHacMgrLeave() {
  const sel = document.getElementById('hacMgrLeaveYear'), y = new Date().getFullYear();
  if (!sel.value) sel.innerHTML = [y + 1, y, y - 1].map(v => `<option value="${v}"${v === y ? ' selected' : ''}>${v}</option>`).join('');
}
function hacFillDepts(id, depts) { const el = document.getElementById(id), cur = el.value; el.innerHTML = `<option value="">-- Tất cả --</option>${depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('')}${cur && !depts.includes(cur) ? `<option value="${escapeHtml(cur)}">${escapeHtml(cur)}</option>` : ''}`; el.value = cur; } // đơn vị đang lọc không có trong số liệu mới: vẫn để đó, đúng với bảng đang hiện
async function loadHacMgrLeave() {
  initHacMgrLeave();
  const body = document.getElementById('hacMgrLeaveBalanceBody'), empty = document.getElementById('hacMgrLeaveBalanceEmpty'), last = hacLatest('mgr');
  empty.textContent = '⏳ Đang tải...';
  try { const d = await hacLeaveApi('/report', hacMgrLeaveQuery()); if (!last()) return; hacMgrLeave = d; } catch (err) { if (last()) { hacMgrLeave = null; body.innerHTML = ''; empty.textContent = `⛔ ${err.message}`; } return; }
  hacFillDepts('hacMgrLeaveDept', hacMgrLeave.depts);
  document.getElementById('hacMgrLeaveMonthHead').textContent = `Được Đăng Ký (T${Number(hacMgrLeave.day.slice(5, 7))})`;
  empty.textContent = hacMgrLeave.rows.length ? '' : 'Không có nhân viên nào khớp.';
  body.innerHTML = hacMgrLeave.rows.map(r => {
    const l = r.leave, comp = `${hacNum(r.comp.left)} giờ`;
    return `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r), escapeHtml(r.dept), ...(l ? [hacNum(l.base), hacNum(l.senior), hacNum(l.extra), hacNum(l.carry), `${hacNum(l.used)}${l.prior > 0 ? `<div class="text-[10px] text-gray-600">trước phần mềm ${hacNum(l.prior)}</div>` : ''}`, hacNum(l.pending), hacAvail(l.available), `<b>${hacDays(l.yearLeft)}</b>`] : ['<span class="text-red-700">Chưa có quỹ</span>', '', '', '', '', '', '—', '—']), comp,
      `<button type="button" data-op="openHacMonths" data-arg0="${cspArgLiteral(r.code)}" class="bg-teal-700 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-teal-800 mr-1 whitespace-nowrap">Theo tháng</button>` + (l ? `<button type="button" data-op="openHacAdjustLeaveBalanceModal" data-arg0="${cspArgLiteral(r.code)}" class="bg-slate-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-slate-700">Sửa</button>` : '')])}</tr>`;
  }).join('');
}
function openHacAdjustLeaveBalanceModal(code) {
  const r = (hacMgrLeave?.rows || []).find(x => x.code === String(code));
  if (!r?.leave) return;
  document.getElementById('hacAdjLbId').value = r.balanceId;
  document.getElementById('hacAdjLbWho').textContent = `${r.code} ${r.name}, năm ${hacMgrLeave.year}. Đã nghỉ ${hacNum(r.leave.used)} ngày${hacPriorText(r.leave)}, chờ duyệt ${hacNum(r.leave.pending)} ngày.${r.leave.otDays ? ` Đã cộng ${hacNum(r.leave.otDays)} ngày từ làm thêm, ca ngày lễ (ngoài ô Cộng Thêm).` : ''}`;
  for (const [id, v] of [['hacAdjLbTotalDays', hacRound(r.leave.base + r.leave.senior)], ['hacAdjLbExtraDays', hacRound(r.leave.extra - (r.leave.otDays || 0))], ['hacAdjLbCarryDays', r.leave.carry], ['hacAdjLbPriorUsed', r.leave.prior]]) { const el = document.getElementById(id); el.value = v; el.dataset.old = v; }
  document.getElementById('hacAdjustLeaveBalanceModal').classList.remove('hidden');
}
const hacRound = (n) => Math.round(n * 100) / 100;
function closeHacAdjustLeaveBalanceModal() { document.getElementById('hacAdjustLeaveBalanceModal').classList.add('hidden'); }
async function submitHacAdjustLeaveBalance(e) {
  e.preventDefault();
  const total = Number(hacVal('hacAdjLbTotalDays')), body = { totalDays: total };
  // Chỉ gửi ô có đổi: "Năm trước chuyển" chưa ai đặt thì năm sau hệ thống còn tự chuyển được.
  for (const [k, id] of [['extraDays', 'hacAdjLbExtraDays'], ['carryDays', 'hacAdjLbCarryDays'], ['priorUsed', 'hacAdjLbPriorUsed']]) { const el = document.getElementById(id); if (el.value !== el.dataset.old) body[k] = el.value === '' ? 0 : Number(el.value); }
  try {
    await callRecordAction('leaveBalances', Number(hacVal('hacAdjLbId')), 'adjust', body);
    closeHacAdjustLeaveBalanceModal(); loadHacMgrLeave();
  } catch (err) { alert('⛔ ' + err.message); }
}
async function deleteHacLeaveBalance() {
  if (!confirm('Xoá vĩnh viễn quỹ phép năm này?')) return;
  try { await callRecordAction('leaveBalances', Number(hacVal('hacAdjLbId')), 'delete', {}); closeHacAdjustLeaveBalanceModal(); loadHacMgrLeave(); } catch (err) { alert('⛔ ' + err.message); }
}
function exportHacMgrLeave() { return downloadFileFromServerGet(hacLeaveUrl('/report', { ...hacMgrLeaveQuery(), format: 'xlsx' }), `BaoCaoPhep_${hacMgrLeaveDay()}.xlsx`); }

// ----- Up phép bằng Excel -----
let hacLeaveImport = null;
const HAC_LEAVE_FIELDS = { totalDays: 'Phép Cả Năm', extraDays: 'Cộng Thêm', carryDays: 'Năm Trước Chuyển', priorUsed: 'Đã Nghỉ Trước Phần Mềm', compOpening: 'Giờ Nghỉ Bù Còn Tồn' };
const hacPriorText = (l) => (l.prior > 0 ? ` (gồm ${hacNum(l.prior)} ngày trước khi dùng phần mềm)` : '');
function setHacLeaveImportStatus(text) { document.getElementById('hacLeaveImportStatus').textContent = text; }
function downloadHacLeaveTemplate() { return downloadFileFromServerGet(hacLeaveUrl('/template', { year: hacMgrLeaveYear() }), `MauPhepNam_${hacMgrLeaveYear()}.xlsx`); }
function pickHacLeaveFile() { document.getElementById('hacLeaveFile').click(); }
async function onHacLeaveFileChange(event) {
  const file = event.target.files[0]; event.target.value = '';
  if (!file || hacLeaveImport?.saving) return;
  hacLeaveImport = null; renderHacLeaveImport(); setHacLeaveImportStatus('⏳ Đang đọc file...');
  const form = new FormData(); form.append('file', file);
  try {
    const res = await fetch(hacLeaveUrl('/parse', { year: hacMgrLeaveYear() }), { method: 'POST', body: form });
    if (res.status === 401) return handleSessionExpired();
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setHacLeaveImportStatus(`⛔ ${d.error || 'Không đọc được file'}`);
    hacLeaveImport = d; setHacLeaveImportStatus(''); renderHacLeaveImport();
  } catch (err) { setHacLeaveImportStatus(`⛔ Không thể kết nối tới máy chủ: ${err.message}`); }
}
function renderHacLeaveImport() {
  const box = document.getElementById('hacLeaveImportPreview'), st = hacLeaveImport;
  box.classList.toggle('hidden', !st);
  if (!st) { box.innerHTML = ''; return; }
  const cell = (c, k) => (c.after[k] === undefined ? '<span class="text-gray-600">giữ nguyên</span>' : `${c.before[k] === null ? '—' : hacNum(c.before[k])} → <b>${hacNum(c.after[k])}</b>`);
  box.innerHTML = `<p class="font-bold text-sm">📄 ${escapeHtml(st.fileName)}, phép năm ${st.year}</p><p>Thay đổi <b>${st.changes.length}</b> người, không đổi <b>${st.same}</b> người.${st.changes.some(c => c.warnings?.length) ? ` <span class="text-amber-800 font-semibold">⚠️ ${st.changes.filter(c => c.warnings?.length).length} người cần xem lại, vẫn ghi được.</span>` : ''}</p>
    ${st.errors.length ? `<details open class="border border-red-300 bg-red-50 text-red-800 rounded p-2"><summary class="font-bold cursor-pointer">⛔ ${st.errors.length} lỗi, các dòng này không được ghi</summary><ul class="list-disc pl-4 max-h-40 overflow-y-auto">${st.errors.map(e => `<li>Dòng ${e.row}: ${escapeHtml(e.message)}</li>`).join('')}</ul></details>` : ''}
    ${st.changes.length ? `<div class="overflow-auto max-h-[50vh] bg-white"><table class="w-full text-xs"><thead><tr class="border-b bg-gray-50">${['Dòng', 'Nhân Viên', 'Đơn Vị', ...Object.values(HAC_LEAVE_FIELDS), 'Lý Do'].map(h => `<th class="p-2 text-left">${h}</th>`).join('')}</tr></thead><tbody>${st.changes.map(c => `<tr class="border-b">${hacTd([c.row, `<b class="font-mono">${escapeHtml(c.employeeCode)}</b> ${escapeHtml(c.name)}${c.isNew ? ` ${hacChip('b', 'tạo quỹ mới')}` : ''}${(c.warnings || []).map(x => `<div class="text-amber-800 max-w-xs whitespace-normal">⚠️ ${escapeHtml(x)}</div>`).join('')}`, escapeHtml(c.dept), ...Object.keys(HAC_LEAVE_FIELDS).map(k => cell(c, k)), escapeHtml(c.note)])}</tr>`).join('')}</tbody></table></div>` : '<p>Không có gì cần thay đổi.</p>'}
    <div class="flex gap-2">${st.changes.length ? `<button type="button" data-op="confirmHacLeaveImport" ${st.saving ? 'disabled' : ''} class="bg-teal-600 text-white px-4 py-1.5 rounded font-bold hover:bg-teal-700 disabled:opacity-50">${st.saving ? '⏳ Đang ghi...' : `✅ Xác Nhận ${st.changes.length} Người`}</button>` : ''}
      <button type="button" data-op="cancelHacLeaveImport" ${st.saving ? 'disabled' : ''} class="bg-gray-200 text-gray-800 px-4 py-1.5 rounded font-bold hover:bg-gray-300 disabled:opacity-50">${st.changes.length ? 'Huỷ' : 'Đóng'}</button></div>`;
}
function cancelHacLeaveImport() { if (hacLeaveImport?.saving) return; hacLeaveImport = null; renderHacLeaveImport(); setHacLeaveImportStatus(''); }
async function confirmHacLeaveImport() {
  const st = hacLeaveImport;
  if (!st?.changes.length || st.saving) return;
  st.saving = true; renderHacLeaveImport();
  let written = 0, error = ''; const late = [];
  try {
    while (st.changes.length) {
      setHacLeaveImportStatus(`⏳ Đã ghi ${written} người, còn ${st.changes.length}, vui lòng không đóng trang...`);
      const items = st.changes.slice(0, 200).map(({ employeeCode, before, after, note }) => ({ employeeCode, before, after, note }));
      const d = await hacLeaveApi('/import', null, 'POST', { year: st.year, items });
      written += d.changed; late.push(...d.skipped); st.changes.splice(0, items.length); // đã ghi thì bỏ khỏi danh sách: bấm lại chỉ ghi phần còn thiếu
    }
  } catch (err) { error = err.message; }
  st.saving = false;
  if (!error) hacLeaveImport = null;
  renderHacLeaveImport();
  setHacLeaveImportStatus(`${error ? `⛔ ${error}. ` : '✅ '}Đã ghi ${written} người.${late.length ? ` Bỏ qua ${late.length}: ${late.slice(0, 5).map(x => `${x.employeeCode} (${x.reason})`).join('; ')}` : ''}${error ? ' Bấm Xác Nhận để ghi tiếp phần còn lại.' : ''}`);
  loadHacMgrLeave();
}

// ----- Cấu Hình: Quy Định Phép -----
const HAC_POLICY_IDS = { baseDays: 'hacLpBase', accrual: 'hacLpAccrual', seniorityYears: 'hacLpSenior', carryOver: 'hacLpCarry', carryUntilMonth: 'hacLpUntil', carryMax: 'hacLpMax', joinMonth: 'hacLpJoin', storeDays: 'hacLpStoreDays', storeWeekend: 'hacLpStoreWeekend' };
let hacPolicyOther = []; // siêu thị áp dụng ngược với lựa chọn chung về thứ 7, chủ nhật
function drawHacPolicyStores() {
  const block = hacVal('hacLpStoreWeekend') === 'BLOCK', names = [...new Set([...(DB.stores || []), ...hacPolicyOther])];
  document.getElementById('hacLpStoreOtherTitle').textContent = `Siêu thị áp dụng khác: ${block ? 'vẫn CHO PHÉP' : 'CHẶN'} nghỉ thứ 7, chủ nhật (đang chọn ${hacPolicyOther.length})`;
  document.getElementById('hacLpStoreOther').innerHTML = names.map((s, i) => `<label class="flex items-center gap-1.5"><input type="checkbox" data-op-change="toggleHacPolicyStore" data-arg0="${i}" ${hacPolicyOther.includes(s) ? 'checked' : ''}> ${escapeHtml(s)}</label>`).join('');
  drawHacPolicyStores.names = names;
}
function toggleHacPolicyStore(i) { const s = drawHacPolicyStores.names[Number(i)]; hacPolicyOther = hacPolicyOther.includes(s) ? hacPolicyOther.filter(x => x !== s) : [...hacPolicyOther, s]; const open = document.getElementById('hacLpStoreOther').scrollTop; drawHacPolicyStores(); document.getElementById('hacLpStoreOther').scrollTop = open; }
function setHacPolicyMsg(ok, text) { const el = document.getElementById('hacLpMsg'); el.textContent = text; el.className = `font-semibold ${ok ? 'text-green-700' : 'text-red-700'}`; }
function fillHacPolicy(p) { Object.entries(HAC_POLICY_IDS).forEach(([k, id]) => { document.getElementById(id).value = p[k] === null ? '' : String(p[k]); }); hacPolicyOther = p.storeWeekendOther || []; drawHacPolicyStores(); }
async function loadHacPolicy() { try { fillHacPolicy((await hacLeaveApi('/policy')).policy); setHacPolicyMsg(true, ''); } catch (err) { setHacPolicyMsg(false, `⛔ ${err.message}`); } }
async function saveHacPolicy(e) {
  e.preventDefault();
  try { fillHacPolicy((await hacLeaveApi('/policy', null, 'PUT', { ...Object.fromEntries(Object.entries(HAC_POLICY_IDS).map(([k, id]) => [k, hacVal(id)])), storeWeekendOther: hacPolicyOther })).policy); setHacPolicyMsg(true, '✅ Đã lưu.'); } catch (err) { setHacPolicyMsg(false, `⛔ ${err.message}`); }
}

// ----- Quản Lý: Vắng Không Đơn -----
const HAC_ABSENCE = { DEDUCT: ['Trừ lương', 'bg-red-100 text-red-800'], KEEP: ['Không trừ', 'bg-green-100 text-green-800'] };
let hacAbRows = [], hacAbPicked = new Set();
const hacAbKey = (r) => `${r.employeeCode}|${r.workDate}`, hacAbShown = () => { const st = hacVal('hacAbStatus'), q = stripVnDiacritics(hacVal('hacAbQ')).toLowerCase(); return hacAbRows.filter(r => (st === '' || (st === 'OPEN' ? !r.absence || r.absence.clock : r.absence?.action === st)) && (!q || stripVnDiacritics(`${r.employeeCode} ${r.name}`).toLowerCase().includes(q))); };
const hacAbCanPick = (r) => !r.wait;
function setHacAbMsg(ok, text) { const el = document.getElementById('hacAbMsg'); el.textContent = text; el.className = `text-xs font-semibold empty:hidden ${ok ? 'text-green-700' : 'text-red-700'}`; }
async function loadHacAbsences() {
  const month = document.getElementById('hacAbMonth'), last = hacLatest('absences'); if (!month.value) month.value = hacLocalDay(new Date()).slice(0, 7);
  document.getElementById('hacAbNote').textContent = '⏳ Đang tải...'; hacAbPicked = new Set();
  try {
    const res = await fetch(`/api/attendance-board/absences?month=${month.value}&dept=${encodeURIComponent(hacVal('hacAbDept'))}`); if (res.status === 401) return handleSessionExpired();
    const d = await res.json().catch(() => ({})); if (!last()) return; if (!res.ok) throw new Error(d.error || 'Không tải được danh sách');
    hacAbRows = d.rows; hacFillDepts('hacAbDept', d.depts); drawHacAbsences();
  } catch (err) { if (last()) { hacAbRows = []; drawHacAbsences(); document.getElementById('hacAbNote').textContent = `⛔ ${err.message}`; } }
}
function drawHacAbsences() {
  const rows = hacAbShown(), list = rows.slice(0, HAC_REPORT_PAGE), keys = new Set(list.map(hacAbKey)); hacAbPicked = new Set([...hacAbPicked].filter(k => keys.has(k)));
  document.getElementById('hacAbBody').innerHTML = list.map(r => { const a = r.absence, k = hacAbKey(r); return `<tr class="border-b hover:bg-gray-50"><td class="p-2"><input type="checkbox" data-op-change="toggleHacAbsence" data-arg0="${escapeHtml(k)}" aria-label="Chọn ${escapeHtml(r.name)} ngày ${formatDateVN(r.workDate)}" ${hacAbPicked.has(k) ? 'checked' : ''} ${hacAbCanPick(r) ? '' : 'disabled'}></td>${hacTd([`<b>${escapeHtml(r.name)}</b><br><span class="text-gray-600">${escapeHtml(r.employeeCode)}</span>`, escapeHtml(r.dept), formatDateVN(r.workDate), escapeHtml(r.shift), r.explain ? `${escapeHtml(r.explain.type)}: ${escapeHtml(r.explain.reason)}` : '<span class="text-gray-600">Không có</span>', a ? `<span class="px-2 py-0.5 rounded font-bold ${HAC_ABSENCE[a.action][1]}">${HAC_ABSENCE[a.action][0]}</span> ${escapeHtml(a.reason)}<br><span class="text-gray-600">${escapeHtml(a.byName)}, ${escapeHtml(a.at)}${r.wait ? `. ${escapeHtml(r.wait)}` : ''}</span>${a.clock ? '<br><b class="text-amber-700">⚠️ Máy chấm công đã gửi giờ cho ngày này, xem lại</b>' : ''}` : r.wait ? `<span class="text-amber-700">${escapeHtml(r.wait)}</span>` : '<b class="text-red-700">Chưa quyết định</b>'])}</tr>`; }).join('');
  const all = document.getElementById('hacAbAll'), can = list.filter(hacAbCanPick); all.checked = can.length > 0 && can.every(r => hacAbPicked.has(hacAbKey(r)));
  document.getElementById('hacAbNote').textContent = rows.length ? `${rows.length} ngày${hacAbPicked.size ? `, đang chọn ${hacAbPicked.size}` : ''}. ${hacMore(rows.length, list.length)}` : 'Không có ngày vắng nào khớp.';
}
function toggleHacAbsence(k) { if (hacAbPicked.has(k)) hacAbPicked.delete(k); else hacAbPicked.add(k); drawHacAbsences(); }
function toggleHacAbsenceAll() { const on = document.getElementById('hacAbAll').checked; hacAbPicked = new Set(on ? hacAbShown().slice(0, HAC_REPORT_PAGE).filter(hacAbCanPick).map(hacAbKey) : []); drawHacAbsences(); }
let hacAbSaving = false;
async function decideHacAbsences(action) {
  if (hacAbSaving) return; const reason = hacVal('hacAbReason'), rows = hacAbRows.filter(r => hacAbPicked.has(hacAbKey(r)));
  if (!rows.length) return setHacAbMsg(false, '⛔ Vui lòng chọn ngày vắng'); if (action !== 'UNDO' && !reason) return setHacAbMsg(false, '⛔ Vui lòng nhập lý do');
  if (!confirm(`${action === 'DEDUCT' ? 'Trừ lương' : action === 'KEEP' ? 'Không trừ' : 'Bỏ quyết định'} ${rows.length} ngày vắng?`)) return;
  hacAbSaving = true; setHacAbMsg(true, '⏳ Đang lưu...');
  try {
    const res = await fetch('/api/attendance-board/absences/decide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, reason, items: rows.map(({ employeeCode, workDate }) => ({ employeeCode, workDate })) }) }); if (res.status === 401) return handleSessionExpired();
    const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không lưu được');
    setHacAbMsg(!d.failed.length, `${d.done.length ? `✅ Đã lưu ${d.done.length} ngày.` : ''}${d.failed.length ? ` ⛔ ${d.failed.length} ngày không lưu được: ${d.failed.slice(0, 5).map(x => `${x.employeeCode} ${formatDateVN(x.workDate)} (${x.error})`).join('; ')}` : ''}`);
    if (d.done.length) document.getElementById('hacAbReason').value = ''; await loadHacAbsences();
  } catch (err) { setHacAbMsg(false, `⛔ ${err.message}`); } finally { hacAbSaving = false; }
}

// ----- Quản Lý: Cảnh Báo Sửa Công (người tự sửa công, phép của mình) -----
let hacSeRows = [];
const hacSeQuery = () => new URLSearchParams({ from: hacVal('hacSeFrom'), to: hacVal('hacSeTo'), who: hacVal('hacSeWho'), status: hacVal('hacSeStatus') });
async function loadHacSelfEdits() {
  const now = new Date(), from = document.getElementById('hacSeFrom'), to = document.getElementById('hacSeTo'), empty = document.getElementById('hacSeEmpty'), last = hacLatest('selfEdits');
  if (!to.value) to.value = hacLocalDay(now); if (!from.value) from.value = hacLocalDay(new Date(now.getFullYear(), now.getMonth() - 1, 1)); empty.textContent = '⏳ Đang tải...';
  try {
    const res = await fetch(`/api/attendance-board/self-edits?${hacSeQuery()}`); if (res.status === 401) return handleSessionExpired();
    const d = await res.json().catch(() => ({})); if (!last()) return; if (!res.ok) throw new Error(d.error || 'Không tải được danh sách');
    hacSeRows = d.rows; const who = document.getElementById('hacSeWho'), keep = who.value; who.innerHTML = '<option value="">-- Tất cả --</option>' + d.people.map(p => `<option value="${escapeHtml(p.username)}">${escapeHtml(p.name)}</option>`).join(''); who.value = keep;
    document.getElementById('hacSeBody').innerHTML = d.rows.map(a => `<tr class="border-b hover:bg-gray-50 align-top">${hacTd([`${formatDateVN(a.day)} ${escapeHtml(a.time)}`, `<b>${escapeHtml(a.name)}</b><br><span class="text-gray-600">${escapeHtml(a.dept)}</span>`, /^\d{4}$/.test(a.target) ? `Phép năm ${a.target}` : formatDateVN(a.target), escapeHtml(a.what), a.seen ? `${hacChip('g', '✅ Đã xem')}<br>${escapeHtml(a.seen.name)}, ${escapeHtml(a.seen.at)}${a.seen.note ? `<br>${escapeHtml(a.seen.note)}` : ''}` : hacChip('a', 'Chưa xem'), a.seen ? '' : a.own ? '<span class="text-gray-600">Của bạn, người khác xem</span>' : hacOtBtn('markHacSelfEdit', [a.id], 'bg-teal-600 text-white hover:bg-teal-700', '✅ Đã Xem')])}</tr>`).join('');
    empty.textContent = d.rows.length ? '' : 'Không có cảnh báo nào.'; document.getElementById('hacSeOpen').textContent = d.open ? `${d.open} cảnh báo chưa xem` : '';
  } catch (err) { if (last()) { hacSeRows = []; document.getElementById('hacSeBody').innerHTML = ''; empty.textContent = `⛔ ${err.message}`; } }
}
async function markHacSelfEdit(id) {
  const note = prompt('Ghi chú (có thể để trống):'); if (note === null) return;
  try {
    const res = await fetch(`/api/attendance-board/self-edits/${encodeURIComponent(id)}/seen`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note }) }); if (res.status === 401) return handleSessionExpired();
    const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || 'Không lưu được');
  } catch (err) { alert('⛔ ' + err.message); }
  loadHacSelfEdits();
}
function exportHacSelfEdits() { return downloadFileFromServerGet(`/api/attendance-board/self-edits?${hacSeQuery()}&format=xlsx`, `TuSuaCong_${hacVal('hacSeFrom')}_${hacVal('hacSeTo')}.xlsx`); }

// ----- Báo Cáo -----
PANE_GROUPS.hrReport = {
  barId: 'hacReportPaneBar', rootId: 'hacViewReport', tab: () => activeHrAttendanceView,
  panes: { REPORT: [['SUMMARY', '🌴 Tổng Hợp Phép & Nghỉ Bù'], ['UNIT', '🏬 Theo Đơn Vị'], ['REQUESTS', '📝 Đơn Đã Đăng Ký'], ['WORK', '🕐 Công Trong Tháng'], ['DETAIL', '🧾 Chi Tiết Chấm Công']] },
  onShow: { DETAIL: () => loadHacDetail(), SUMMARY: () => loadHacReport(), UNIT: () => loadHacReport(), REQUESTS: () => loadHacReportRequests(), WORK: () => loadHacReportWork() }
};
const HAC_REPORT_PAGE = 200; // mỗi lần vẽ chừng này dòng, xuất Excel thì đủ
const hacMore = (total, shown) => (total > shown ? `Đang hiện ${shown.toLocaleString('vi-VN')} trên ${total.toLocaleString('vi-VN')} dòng. Lọc thêm hoặc bấm Excel để lấy đủ.` : '');
function renderHacReportView() {
  const now = new Date(), day = hacLocalDay(now), set = (id, v) => { const el = document.getElementById(id); if (!el.value) el.value = v; };
  set('hacRpDay', day); set('hacRqFrom', `${day.slice(0, 7)}-01`); set('hacRqTo', hacLocalDay(new Date(now.getFullYear(), now.getMonth() + 1, 0))); set('hacRwMonth', day.slice(0, 7)); set('hacRdFrom', `${day.slice(0, 7)}-01`); set('hacRdTo', day); markHacDetailRange();
  renderPaneBar('hrReport');
  PANE_GROUPS.hrReport.onShow[document.querySelector('#hacReportPaneBar [aria-current]')?.dataset.arg1]?.();
}
const hacDueCells = (x) => ['thisMonth', 'nextMonth', 'stocktake', 'other'].map(k => `${hacNum(x[k])} giờ`); // giờ nghỉ bù còn lại theo hạn
const hacReportQuery = () => ({ day: hacVal('hacRpDay'), dept: hacVal('hacRpDept'), status: hacVal('hacRpStatus'), q: hacVal('hacRpQ') });
async function loadHacReport() {
  const note = document.getElementById('hacRpNote'), last = hacLatest('report'), body = document.getElementById('hacRpBody'), units = document.getElementById('hacRpUnitBody');
  note.textContent = '⏳ Đang tải...'; let d;
  try { d = await hacLeaveApi('/report', hacReportQuery()); if (!last()) return; } catch (err) { if (last()) { body.innerHTML = units.innerHTML = document.getElementById('hacRpStats').innerHTML = ''; note.textContent = `⛔ ${err.message}`; } return; }
  hacFillDepts('hacRpDept', d.depts); document.getElementById('hacRpDeptWrap').classList.toggle('hidden', !d.companyWide);
  const s = d.summary;
  document.getElementById('hacRpStats').innerHTML = hacStat('bg-green-50', `Phép được đăng ký (${s.people} người)`, hacDays(s.available)) + hacStat('bg-blue-50', 'Phép còn nếu tính cả năm', hacDays(s.yearLeft)) + hacStat('bg-gray-50', 'Đã nghỉ / duyệt chưa tới ngày / chờ duyệt', `${hacNum(s.taken)} / ${hacNum(s.upcoming)} / ${hacDays(s.pending)}`) + hacStat('bg-amber-50', 'Nghỉ bù còn lại / đã đăng ký', `${hacNum(s.compLeft)} / ${hacNum(s.compUsed)} giờ`);
  body.innerHTML = d.rows.slice(0, HAC_REPORT_PAGE).map(r => { const l = r.leave; return `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r), escapeHtml(r.dept), ...(l ? [hacNum(l.total), hacNum(l.carry), hacNum(l.taken), hacNum(l.upcoming), hacNum(l.pending), hacAvail(l.available), `<b>${hacDays(l.yearLeft)}</b>`] : ['<span class="text-red-700">Chưa có quỹ</span>', '', '', '', '', '—', '—']), `${hacNum(r.comp.credited)} giờ`, `${hacNum(r.comp.used)} giờ`, `<b>${hacNum(r.comp.left)} giờ</b>`, ...hacDueCells(r.comp)])}</tr>`; }).join('');
  const line = (u, b) => `<tr class="border-b ${b ? 'font-bold bg-gray-50' : 'hover:bg-gray-50'}">${hacTd([escapeHtml(u.dept || '(chưa có đơn vị)'), u.people, hacNum(u.entitled), hacNum(u.taken), hacNum(u.upcoming), hacNum(u.pending), hacDays(u.available), hacDays(u.yearLeft), u.entitled > 0 ? `${Math.round((u.taken / u.entitled) * 100)}%` : '—', `${hacNum(u.compLeft)} giờ`, ...hacDueCells(u)])}</tr>`;
  units.innerHTML = d.units.map(u => line(u)).join('') + (d.units.length ? line({ ...s, dept: 'Tổng cộng' }, true) : '');
  note.textContent = d.rows.length ? hacMore(d.rows.length, Math.min(d.rows.length, HAC_REPORT_PAGE)) : 'Không có nhân viên nào khớp.';
}
function exportHacReport() { return downloadFileFromServerGet(hacLeaveUrl('/report', { ...hacReportQuery(), format: 'xlsx' }), `BaoCaoPhep_${hacVal('hacRpDay')}.xlsx`); }
const hacRequestQuery = () => ({ from: hacVal('hacRqFrom'), to: hacVal('hacRqTo'), type: hacVal('hacRqType'), status: hacVal('hacRqStatus'), dept: hacVal('hacRqDept'), q: hacVal('hacRqQ') });
async function loadHacReportRequests() {
  const note = document.getElementById('hacRqNote'), body = document.getElementById('hacRqBody'), last = hacLatest('requests');
  note.textContent = '⏳ Đang tải...'; let d;
  try { d = await hacLeaveApi('/requests', hacRequestQuery()); if (!last()) return; } catch (err) { if (last()) { body.innerHTML = ''; note.textContent = `⛔ ${err.message}`; } return; }
  hacFillDepts('hacRqDept', d.depts); document.getElementById('hacRqDeptWrap').classList.toggle('hidden', d.depts.length < 2 && !hacVal('hacRqDept'));
  const sel = document.getElementById('hacRqType'), cur = sel.value; sel.innerHTML = `<option value="">-- Tất cả --</option>${Object.entries(d.types).map(([k, t]) => `<option value="${escapeHtml(k)}">${escapeHtml(t)}</option>`).join('')}`; sel.value = cur;
  body.innerHTML = d.rows.slice(0, HAC_REPORT_PAGE).map(r => `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r), escapeHtml(r.dept), escapeHtml(r.type) + hacLeaveFiles(r), `${formatDateVN(r.from)}${r.to !== r.from ? ` – ${formatDateVN(r.to)}` : ''}${r.time ? `<br>${escapeHtml(r.time)}` : ''}`, escapeHtml(r.amount), escapeHtml(r.source || ''), hacChip({ PENDING: 'a', APPROVED: 'g', REJECTED: 'r' }[r.status] || 'x', escapeHtml(r.statusText)), escapeHtml(r.approver), r.available === null ? '—' : hacDays(r.available)])}</tr>`).join('');
  note.textContent = d.total ? hacMore(d.total, Math.min(d.total, HAC_REPORT_PAGE)) : 'Không có đơn nào trong khoảng ngày này.';
}
function exportHacReportRequests() { return downloadFileFromServerGet(hacLeaveUrl('/requests', { ...hacRequestQuery(), format: 'xlsx' }), `DonNghi_${hacVal('hacRqFrom')}_${hacVal('hacRqTo')}.xlsx`); }
const hacWorkQuery = () => ({ month: hacVal('hacRwMonth'), dept: hacVal('hacRwDept'), q: hacVal('hacRwQ') });
async function loadHacReportWork() {
  const note = document.getElementById('hacRwNote'), body = document.getElementById('hacRwBody'), last = hacLatest('work');
  note.textContent = '⏳ Đang tải...'; let d;
  try { d = await hacLeaveApi('/attendance', hacWorkQuery()); if (!last()) return; } catch (err) { if (last()) { body.innerHTML = ''; note.textContent = `⛔ ${err.message}`; } return; }
  hacFillDepts('hacRwDept', d.depts); document.getElementById('hacRwDeptWrap').classList.toggle('hidden', d.depts.length < 2 && !hacVal('hacRwDept'));
  const bad = (n) => (n ? `<b class="text-red-700">${n}</b>` : '0');
  body.innerHTML = d.rows.slice(0, HAC_REPORT_PAGE).map(r => `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r) + (r.left ? `<br><span class="text-red-700">Đã nghỉ việc ${escapeHtml(/^\d{4}-/.test(r.left) ? formatDateVN(r.left) : `(${r.left})`)}</span>` : ''), escapeHtml(r.dept), `<b>${hacNum(r.credit)}</b>`, r.worked, hacNum(r.hours), bad(r.late), bad(r.early), bad(r.missing), bad(r.absent), hacNum(r.annual), hacNum(r.comp), hacNum(r.paid), hacNum(r.sick), hacNum(r.unpaid), r.trip, `${hacNum(r.overtime)} giờ`])}</tr>`).join('');
  note.textContent = d.rows.length ? hacMore(d.rows.length, Math.min(d.rows.length, HAC_REPORT_PAGE)) : 'Không có nhân viên nào khớp.';
}
function exportHacReportWork() { return downloadFileFromServerGet(hacLeaveUrl('/attendance', { ...hacWorkQuery(), format: 'xlsx' }), `CongThang_${hacVal('hacRwMonth')}.xlsx`); }
// Bảng công cả tháng kèm chi tiết từng ngày của từng người (v33.94).
function exportHacMonthDetail() { return downloadFileFromServerGet(hacLeaveUrl('/attendance', { ...hacWorkQuery(), format: 'xlsx', detail: 1 }), `BangCongChiTiet_${hacVal('hacRwMonth')}.xlsx`); }

// ----- Báo Cáo > Chi Tiết Chấm Công (v33.80): mỗi dòng một nhân viên một ngày; điện thoại hiện thành thẻ -----
let hacDetailDepts = [], hacDetailCached = 0, hacDetailShown = null; // hacDetailShown: bộ lọc của lượt Xem gần nhất, lật trang dùng lại nó
function hacDetailRanges() {
  const now = new Date(), at = (d) => hacLocalDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + d)), first = (m) => hacLocalDay(new Date(now.getFullYear(), now.getMonth() + m, 1));
  return { TODAY: [at(0), at(0)], YESTERDAY: [at(-1), at(-1)], WEEK: [at(-6), at(0)], MONTH: [first(0), at(0)], LAST_MONTH: [first(-1), hacLocalDay(new Date(now.getFullYear(), now.getMonth(), 0))] };
}
function markHacDetailRange() {
  const cur = `${hacVal('hacRdFrom')}|${hacVal('hacRdTo')}`, on = Object.entries(hacDetailRanges()).find(([, r]) => r.join('|') === cur)?.[0];
  document.querySelectorAll('.hac-rd-quick').forEach(b => { const x = b.dataset.arg0 === on; b.classList.toggle('bg-teal-600', x); b.classList.toggle('text-white', x); b.classList.toggle('bg-white', !x); b.classList.toggle('hover:bg-gray-50', !x); b.setAttribute('aria-pressed', x); });
}
function setHacDetailRange(k) { [document.getElementById('hacRdFrom').value, document.getElementById('hacRdTo').value] = hacDetailRanges()[k]; markHacDetailRange(); return loadHacDetail(); }
// Chọn khối thì danh sách đơn vị chỉ còn đơn vị của khối đó.
function fillHacDetailDepts() {
  const block = hacVal('hacRdBlock'), el = document.getElementById('hacRdDept'), list = hacDetailDepts.filter(d => !block || d.block === block).map(d => d.name);
  if (el.value && block && !list.includes(el.value)) el.value = '';
  hacFillDepts('hacRdDept', list);
}
const hacDetailQuery = () => Object.fromEntries(['From', 'To', 'Block', 'Dept', 'Place', 'Status', 'Q'].map(k => [k.toLowerCase(), hacVal(`hacRd${k}`)]));
function toggleHacDetailPunches(i) {
  document.querySelectorAll(`[data-hac-punches="${i}"]`).forEach(el => el.classList.toggle('hidden'));
  document.querySelectorAll(`[data-op="toggleHacDetailPunches"][data-arg0="${i}"]`).forEach(b => { const open = b.getAttribute('aria-expanded') !== 'true'; b.setAttribute('aria-expanded', open); const mark = b.querySelector('i'); if (mark) mark.textContent = open ? '▾' : '▸'; });
}
function gotoHacDetailPage(page) { return loadHacDetail(Number(page)); }
async function loadHacDetail(page) {
  const el = (k) => document.getElementById(`hacRd${k}`), note = el('Note'), last = hacLatest('detail'), clear = () => ['Body', 'Cards', 'Pager', 'Stats'].forEach(k => { el(k).innerHTML = ''; }), turning = typeof page === 'number' && !!hacDetailShown, query = turning ? hacDetailShown : hacDetailQuery(), focusOp = document.activeElement?.dataset?.op === 'gotoHacDetailPage' ? document.activeElement.textContent : ''; let d;
  note.textContent = '⏳ Đang tải...';
  try { d = await hacLeaveApi('/attendance-detail', { ...query, ...(turning ? { page, cached: hacDetailCached } : {}) }); if (!last()) return; } catch (err) { if (last()) { clear(); note.textContent = `⛔ ${err.message}`; } return; }
  hacDetailShown = query; hacDetailCached = d.cached; hacDetailDepts = d.depts; fillHacDetailDepts(); hacFillDepts('hacRdPlace', d.places);
  ['Block', 'Dept'].forEach(k => el(`${k}Wrap`).classList.toggle('hidden', !d.companyWide));
  const s = d.summary, days = (n) => `${n.toLocaleString('vi-VN')} ngày công`;
  el('Stats').innerHTML = hacStat('bg-green-50', 'Đủ công', days(s.ok)) + hacStat('bg-amber-50', 'Đi muộn', days(s.late)) + hacStat('bg-amber-50', 'Về sớm', days(s.early)) + hacStat('bg-red-50', 'Thiếu giờ hoặc vắng', days(s.bad));
  // Cột Địa điểm: đến và về cùng nơi thì ghi một lần.
  const other = '<span class="block text-amber-800 font-semibold">Khác nơi làm việc</span>', spot = (r) => { if (!r.inPlace && !r.outPlace) return '—'; if (r.inPlace === r.outPlace) return escapeHtml(r.inPlace) + (r.inElse ? other : ''); return [['Đến', r.inPlace, r.inElse], ['Về', r.outPlace, r.outElse]].filter(x => x[1]).map(([t, p, e]) => `<div>${t}: ${escapeHtml(p)}${e ? other : ''}</div>`).join(''); };
  const where = (t, place, other) => (t ? `<b>${escapeHtml(t)}</b>${place ? `<br>${escapeHtml(place)}` : ''}${other ? '<br><span class="text-amber-800 font-semibold">Khác nơi làm việc</span>' : ''}` : '—'), min = (n) => (n ? `<b class="text-red-700 whitespace-nowrap">${n} phút</b>` : '—');
  const blockText = (r) => (r.block === 'STORE' ? 'Siêu thị' : 'HO'), state = (r) => hacStatusBrief(r) + (r.resultText ? `<div class="text-gray-600 mt-1">${escapeHtml(r.resultText === 'Đã duyệt' ? 'Giải trình đã duyệt' : r.resultText)}</div>` : '');
  const times = (r) => `<b>${r.punches.length} lượt chấm:</b> ${r.punches.map(p => `${escapeHtml(p.time)} ${escapeHtml(p.place)}`).join(' · ')}`;
  el('Body').innerHTML = d.rows.map((r, i) => `<tr class="border-b hover:bg-gray-50 align-top">${hacTd([r.punches.length ? `<button type="button" data-op="toggleHacDetailPunches" data-arg0="${i}" aria-expanded="false" aria-label="Xem các lượt chấm của ${escapeHtml(r.name)} ngày ${formatDateVN(r.workDate)}" class="px-1 text-gray-700"><i class="not-italic">▸</i></button>` : '', `<span class="whitespace-nowrap">${formatDateVN(r.workDate)}</span><br><span class="text-gray-600">${r.weekday}</span>`, `<b>${escapeHtml(r.name)}</b><br><span class="font-mono text-gray-600">${escapeHtml(r.code)}</span>`, blockText(r), escapeHtml(r.dept), escapeHtml(r.shift || '—'), r.in ? `<b>${escapeHtml(r.in)}</b>` : '—', r.out ? `<b>${escapeHtml(r.out)}</b>` : '—', spot(r), min(r.lateMin), min(r.earlyMin), state(r)])}</tr>${r.punches.length ? `<tr class="hidden border-b bg-gray-50" data-hac-punches="${i}"><td></td><td colspan="11" class="p-2">${times(r)}</td></tr>` : ''}`).join('');
  const half = (label, t, place, other, warn) => `<div class="bg-gray-50 rounded p-2"><div class="text-xs text-gray-600">${label}</div>${where(t, place, other)}${warn ? `<div class="text-red-700 font-semibold">${warn}</div>` : ''}</div>`;
  el('Cards').innerHTML = d.rows.map((r, i) => `<div class="border border-gray-300 rounded p-3 text-sm"><div class="flex justify-between items-start gap-2"><div><b>${escapeHtml(r.name)}</b><div class="text-gray-600">${escapeHtml(r.code)} · ${blockText(r)} · ${escapeHtml(r.dept)}</div></div><div class="text-right text-xs">${state(r)}</div></div><div class="mt-2 text-gray-700">${formatDateVN(r.workDate)}, ${r.weekday}${r.shift ? ` · ${escapeHtml(r.shift)}` : ''}</div><div class="grid grid-cols-2 gap-2 mt-2">${half('Giờ đến', r.in, r.inPlace, r.inElse, r.lateMin && `Muộn ${r.lateMin} phút`)}${half('Giờ về', r.out, r.outPlace, r.outElse, r.earlyMin && `Sớm ${r.earlyMin} phút`)}</div>${r.punches.length ? `<button type="button" data-op="toggleHacDetailPunches" data-arg0="${i}" aria-expanded="false" class="mt-2 text-blue-700 font-semibold underline">Các lượt chấm (${r.punches.length})</button><div class="hidden mt-1 text-gray-700" data-hac-punches="${i}">${times(r)}</div>` : ''}</div>`).join('');
  const nav = (p, label, on) => `<button type="button" data-op="gotoHacDetailPage" data-arg0="${p}" ${on ? '' : 'disabled'} class="border rounded px-2 py-1 bg-white font-bold">${label}</button>`;
  el('Pager').innerHTML = d.total ? `<span>${d.total.toLocaleString('vi-VN')} dòng</span>${d.pages > 1 ? `<span class="flex items-center gap-2">${nav(d.page - 1, '‹ Trước', d.page > 1)} Trang ${d.page}/${d.pages} ${nav(d.page + 1, 'Sau ›', d.page < d.pages)}</span>` : ''}` : '';
  note.textContent = !d.total ? 'Không có dòng nào khớp.' : d.placesFrom === 'none' ? 'Hệ thống chưa lưu lượt chấm nào nên chưa có nơi chấm về.' : d.placesFrom ? `Nơi chấm có đủ từ ngày ${formatDateVN(d.placesFrom)}. Ngày trước đó chỉ có nơi chấm đến, nếu có.` : '';
  if (focusOp) { const l = [...el('Pager').querySelectorAll('button')]; (l.find(b => b.textContent === focusOp && !b.disabled) || l.find(b => !b.disabled))?.focus({ preventScroll: true }); } // các nút vừa vẽ lại: giữ chỗ cho người dùng bàn phím
  if (turning) document.getElementById('hacReportPaneBar').scrollIntoView({ block: 'nearest' });
}
function exportHacDetail() { return downloadFileFromServerGet(hacLeaveUrl('/attendance-detail', { ...hacDetailQuery(), format: 'xlsx' }), `ChiTietChamCong_${hacVal('hacRdFrom')}_${hacVal('hacRdTo')}.xlsx`); }

// ----- Quản Lý > Đơn Nghỉ: Nhân Sự tìm đơn đã duyệt, in phiếu có chữ ký để lưu hồ sơ -----
const HAC_SLIP_MAX = 100; // mỗi lần in, khớp MAX_SLIPS ở routes/annualLeave.js
const hacFilingQuery = () => ({ from: hacVal('hacLfFrom'), to: hacVal('hacLfTo'), status: hacVal('hacLfStatus'), type: hacVal('hacLfType'), dept: hacVal('hacLfDept'), q: hacVal('hacLfQ'), left: '1' });
async function loadHacLeaveFiling() {
  const now = new Date(), set = (id, d) => { const el = document.getElementById(id); if (!el.value) el.value = hacLocalDay(d); };
  set('hacLfFrom', new Date(now.getFullYear(), now.getMonth() - 1, 1)); set('hacLfTo', new Date(now.getFullYear(), now.getMonth() + 2, 0));
  const note = document.getElementById('hacLfNote'), body = document.getElementById('hacLfBody'), last = hacLatest('filing'); let d;
  note.textContent = '⏳ Đang tải...'; document.getElementById('hacLfAll').checked = false;
  try { d = await hacLeaveApi('/requests', hacFilingQuery()); if (!last()) return; } catch (err) { if (last()) { body.innerHTML = ''; note.textContent = `⛔ ${err.message}`; updateHacLeaveBar(); } return; }
  const sel = document.getElementById('hacLfType'), cur = sel.value; sel.innerHTML = `<option value="">-- Tất cả --</option>${Object.entries(d.types).map(([k, t]) => `<option value="${escapeHtml(k)}">${escapeHtml(t)}</option>`).join('')}`; sel.value = cur;
  hacFillDepts('hacLfDept', d.depts);
  body.innerHTML = d.rows.slice(0, HAC_REPORT_PAGE).map(r => `<tr class="border-b hover:bg-gray-50 align-top">${hacTd([`<input type="checkbox" class="hacLfPick" value="${r.id}" data-op-change="updateHacLeaveBar" aria-label="Chọn đơn ${escapeHtml(r.code)} ngày ${formatDateVN(r.from)}">`, hacPerson(r), escapeHtml(r.dept), escapeHtml(r.type) + hacLeaveFiles(r), `${formatDateVN(r.from)}${r.to !== r.from ? ` – ${formatDateVN(r.to)}` : ''}${r.time ? `<br>${escapeHtml(r.time)}` : ''}`, escapeHtml(r.amount), hacChip({ PENDING: 'a', APPROVED: 'g', REJECTED: 'r' }[r.status] || 'x', escapeHtml(r.statusText)), `${escapeHtml(r.approver)}${r.decidedAt ? `<br><span class="text-gray-600">${escapeHtml(r.decidedAt)}</span>` : ''}`, hacOtBtn('printHacLeaveSlips', [r.id], 'bg-white border hover:bg-gray-50', '🖨️ In Phiếu')])}</tr>`).join('');
  note.textContent = d.total ? hacMore(d.total, Math.min(d.total, HAC_REPORT_PAGE)) || `${d.total} đơn` : 'Không có đơn nào khớp trong khoảng ngày này.'; updateHacLeaveBar();
}
function exportHacLeaveFiling() { return downloadFileFromServerGet(hacLeaveUrl('/requests', { ...hacFilingQuery(), format: 'xlsx' }), `DonNghi_${hacVal('hacLfFrom')}_${hacVal('hacLfTo')}.xlsx`); }
const hacLeavePicked = () => [...document.querySelectorAll('.hacLfPick:checked')].map(el => el.value);
function updateHacLeaveBar() { const n = hacLeavePicked().length; document.getElementById('hacLfBar').classList.toggle('hidden', !n); document.getElementById('hacLfPicked').textContent = `Đã chọn ${n} đơn${document.querySelectorAll('.hacLfPick').length > HAC_SLIP_MAX ? ` (in tối đa ${HAC_SLIP_MAX} đơn mỗi lần, lọc theo ngày hoặc đơn vị để in phần còn lại)` : ''}:`; }
function toggleHacLeaveAll() { const on = document.getElementById('hacLfAll').checked; document.querySelectorAll('.hacLfPick').forEach((el, i) => { el.checked = on && i < HAC_SLIP_MAX; }); updateHacLeaveBar(); }
function printHacLeavePicked() { const ids = hacLeavePicked(); if (ids.length > HAC_SLIP_MAX) return alert(`⛔ In tối đa ${HAC_SLIP_MAX} đơn mỗi lần, vui lòng bỏ bớt.`); if (ids.length) return printHacLeaveSlips(ids.join(',')); }
// Mở khung xem trước, mỗi đơn một trang giấy; bấm In trong khung để in hoặc lưu PDF.
async function printHacLeaveSlips(ids) {
  let d; try { d = await hacLeaveApi('/slips', { ids: String(ids) }); } catch (err) { return alert(`⛔ ${err.message}`); }
  const one = d.items.length === 1 ? d.items[0] : null;
  document.getElementById('viewModalTitle').innerText = one ? `🌴 Đơn Xin Nghỉ — ${one.employeeName || one.employeeCode}` : `🌴 ${d.items.length} đơn xin nghỉ`;
  document.getElementById('viewModalSub').innerText = one ? hacLeaveName(one) : 'Mỗi đơn một trang'; document.getElementById('viewModalFooterInfo').innerText = '';
  document.getElementById('viewModalContent').innerHTML = `<div data-style="width:100%;">${d.items.map((r, i) => `<div data-style="${i ? 'break-before:page;margin-top:16px;' : ''}">${buildHacLeaveSlipHTML(r)}</div>`).join('')}</div>`;
  document.getElementById('viewDocModal').classList.remove('hidden');
}
