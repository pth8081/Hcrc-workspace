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
  const box = document.getElementById('hacSelfLeaveCards'), last = hacLatest('mine');
  try { const d = await hacLeaveApi('/mine'); if (!last()) return; hacMyLeave = d; } catch (err) { if (last()) { hacMyLeave = null; box.innerHTML = `<p class="text-red-700 text-xs col-span-full">⛔ ${escapeHtml(err.message)}</p>`; } return; }
  const l = hacMyLeave.leave, card = (cls, title, value, note) => `<div class="${cls} border rounded p-3"><div class="text-[11px] font-semibold text-gray-700">${title}</div><div class="text-sm font-bold mt-1">${value}</div><div class="text-[11px] text-gray-600 mt-0.5">${note}</div></div>`;
  if (!l) { box.innerHTML = card('bg-amber-50 border-amber-200', `Phép năm ${hacMyLeave.year}`, 'Chưa có quỹ phép', 'Vui lòng liên hệ Nhân Sự'); return; }
  const plus = [[l.senior, 'thâm niên'], [l.extra, 'cộng thêm']].filter(([n]) => n > 0).map(([n, t]) => `${hacNum(n)} ${t}`).join(', ');
  box.innerHTML = card('bg-green-50 border-green-200', `Phép được đăng ký${hacMyLeave.accrual === 'MONTHLY' ? ` (đến tháng ${l.month})` : ''}`, hacDays(l.available), `${l.next ? `Cho ngày nghỉ tháng ${l.next.month}: ${hacDays(l.next.available)}. ` : ''}Đã nghỉ ${hacNum(l.used)}, chờ duyệt ${hacNum(l.pending)}`)
    + card('bg-amber-50 border-amber-200', 'Phép năm trước còn dùng được', hacDays(l.carryLeft), l.carryExpired > 0 ? `Đã hết hạn ${hacDays(l.carryExpired)} từ ${formatDateVN(l.carryUntil)}` : l.carry > 0 ? `Có ${hacNum(l.carry)}, hạn dùng ${formatDateVN(l.carryUntil)}` : 'Không có phép chuyển sang')
    + card('bg-blue-50 border-blue-200', 'Phép còn nếu tính cả năm', hacDays(l.yearLeft), `Cả năm ${hacDays(l.total)}${plus ? `, gồm ${plus}` : ''}`);
}
// Form nộp đơn: phép năm được đăng ký tính theo tháng nghỉ, gối nhiều nhất một tháng so với hôm nay.
async function updateHacLeaveHint() {
  const type = hacVal('hacLrType'), hint = document.getElementById('hacLrAnnualHint'), day = hacVal('hacLrFromDate') || hacLocalDay(new Date()), last = hacLatest('hint');
  hint.classList.toggle('hidden', type !== 'ANNUAL');
  if (type !== 'ANNUAL') return;
  hint.textContent = '⏳ Đang xem số phép...';
  try {
    const d = await hacLeaveApi('/mine', { day });
    if (last()) hint.textContent = d.leave ? `Phép được đăng ký${d.accrual === 'MONTHLY' ? ` cho ngày nghỉ trong tháng ${d.leave.month}/${d.year}` : ` năm ${d.year}`}: ${hacDays(d.leave.available)}.${d.leave.openMonth !== null ? ` Bây giờ ${d.leave.openMonth ? `chỉ dùng được phép đến hết tháng ${d.leave.openMonth}/${d.year}` : `chưa dùng được phép của năm ${d.year}`}.` : ''}` : `Bạn chưa có quỹ phép năm ${d.year}, vui lòng liên hệ Nhân Sự.`;
  } catch (err) { if (last()) hint.textContent = `⛔ ${err.message}`; }
}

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
function hacFillDepts(id, depts) { const el = document.getElementById(id), cur = el.value; el.innerHTML = `<option value="">-- Tất cả --</option>${depts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('')}`; if (depts.includes(cur)) el.value = cur; }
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
    return `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r), escapeHtml(r.dept), ...(l ? [hacNum(l.base), hacNum(l.senior), hacNum(l.extra), hacNum(l.carry), hacNum(l.used), hacNum(l.pending), hacAvail(l.available), `<b>${hacDays(l.yearLeft)}</b>`] : ['<span class="text-red-700">Chưa có quỹ</span>', '', '', '', '', '', '—', '—']), comp,
      l ? `<button type="button" data-op="openHacAdjustLeaveBalanceModal" data-arg0="${cspArgLiteral(r.code)}" class="bg-slate-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-slate-700">Sửa</button>` : ''])}</tr>`;
  }).join('');
}
function openHacAdjustLeaveBalanceModal(code) {
  const r = (hacMgrLeave?.rows || []).find(x => x.code === String(code));
  if (!r?.leave) return;
  document.getElementById('hacAdjLbId').value = r.balanceId;
  document.getElementById('hacAdjLbWho').textContent = `${r.code} ${r.name}, năm ${hacMgrLeave.year}. Đã nghỉ ${hacNum(r.leave.used)} ngày, chờ duyệt ${hacNum(r.leave.pending)} ngày.`;
  for (const [id, v] of [['hacAdjLbTotalDays', hacRound(r.leave.base + r.leave.senior)], ['hacAdjLbExtraDays', r.leave.extra], ['hacAdjLbCarryDays', r.leave.carry]]) { const el = document.getElementById(id); el.value = v; el.dataset.old = v; }
  document.getElementById('hacAdjustLeaveBalanceModal').classList.remove('hidden');
}
const hacRound = (n) => Math.round(n * 10) / 10;
function closeHacAdjustLeaveBalanceModal() { document.getElementById('hacAdjustLeaveBalanceModal').classList.add('hidden'); }
async function submitHacAdjustLeaveBalance(e) {
  e.preventDefault();
  const total = Number(hacVal('hacAdjLbTotalDays')), body = { totalDays: total };
  // Chỉ gửi ô có đổi: "Năm trước chuyển" chưa ai đặt thì năm sau hệ thống còn tự chuyển được.
  for (const [k, id] of [['extraDays', 'hacAdjLbExtraDays'], ['carryDays', 'hacAdjLbCarryDays']]) { const el = document.getElementById(id); if (el.value !== el.dataset.old) body[k] = el.value === '' ? 0 : Number(el.value); }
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
const HAC_LEAVE_FIELDS = { totalDays: 'Phép Cả Năm', extraDays: 'Cộng Thêm', carryDays: 'Năm Trước Chuyển' };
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
  box.innerHTML = `<p class="font-bold text-sm">📄 ${escapeHtml(st.fileName)}, phép năm ${st.year}</p><p>Thay đổi <b>${st.changes.length}</b> người, không đổi <b>${st.same}</b> người.</p>
    ${st.errors.length ? `<details open class="border border-red-300 bg-red-50 text-red-800 rounded p-2"><summary class="font-bold cursor-pointer">⛔ ${st.errors.length} lỗi, các dòng này không được ghi</summary><ul class="list-disc pl-4 max-h-40 overflow-y-auto">${st.errors.map(e => `<li>Dòng ${e.row}: ${escapeHtml(e.message)}</li>`).join('')}</ul></details>` : ''}
    ${st.changes.length ? `<div class="overflow-auto max-h-[50vh] bg-white"><table class="w-full text-xs"><thead><tr class="border-b bg-gray-50">${['Dòng', 'Nhân Viên', 'Đơn Vị', ...Object.values(HAC_LEAVE_FIELDS), 'Lý Do'].map(h => `<th class="p-2 text-left">${h}</th>`).join('')}</tr></thead><tbody>${st.changes.map(c => `<tr class="border-b">${hacTd([c.row, `<b class="font-mono">${escapeHtml(c.employeeCode)}</b> ${escapeHtml(c.name)}${c.isNew ? ` ${hacChip('b', 'tạo quỹ mới')}` : ''}`, escapeHtml(c.dept), ...Object.keys(HAC_LEAVE_FIELDS).map(k => cell(c, k)), escapeHtml(c.note)])}</tr>`).join('')}</tbody></table></div>` : '<p>Không có gì cần thay đổi.</p>'}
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
const HAC_POLICY_IDS = { baseDays: 'hacLpBase', accrual: 'hacLpAccrual', seniorityYears: 'hacLpSenior', carryOver: 'hacLpCarry', carryUntilMonth: 'hacLpUntil', carryMax: 'hacLpMax', joinMonth: 'hacLpJoin' };
function setHacPolicyMsg(ok, text) { const el = document.getElementById('hacLpMsg'); el.textContent = text; el.className = `font-semibold ${ok ? 'text-green-700' : 'text-red-700'}`; }
function fillHacPolicy(p) { Object.entries(HAC_POLICY_IDS).forEach(([k, id]) => { document.getElementById(id).value = p[k] === null ? '' : String(p[k]); }); }
async function loadHacPolicy() { try { fillHacPolicy((await hacLeaveApi('/policy')).policy); setHacPolicyMsg(true, ''); } catch (err) { setHacPolicyMsg(false, `⛔ ${err.message}`); } }
async function saveHacPolicy(e) {
  e.preventDefault();
  try { fillHacPolicy((await hacLeaveApi('/policy', null, 'PUT', Object.fromEntries(Object.entries(HAC_POLICY_IDS).map(([k, id]) => [k, hacVal(id)])))).policy); setHacPolicyMsg(true, '✅ Đã lưu.'); } catch (err) { setHacPolicyMsg(false, `⛔ ${err.message}`); }
}

// ----- Báo Cáo -----
PANE_GROUPS.hrReport = {
  barId: 'hacReportPaneBar', rootId: 'hacViewReport', tab: () => activeHrAttendanceView,
  panes: { REPORT: [['SUMMARY', '🌴 Tổng Hợp Phép & Nghỉ Bù'], ['UNIT', '🏬 Theo Đơn Vị'], ['REQUESTS', '📝 Đơn Đã Đăng Ký'], ['WORK', '🕐 Công Trong Tháng']] },
  onShow: { SUMMARY: () => loadHacReport(), UNIT: () => loadHacReport(), REQUESTS: () => loadHacReportRequests(), WORK: () => loadHacReportWork() }
};
const HAC_REPORT_PAGE = 200; // mỗi lần vẽ chừng này dòng, xuất Excel thì đủ
const hacMore = (total, shown) => (total > shown ? `Đang hiện ${shown.toLocaleString('vi-VN')} trên ${total.toLocaleString('vi-VN')} dòng. Lọc thêm hoặc bấm Excel để lấy đủ.` : '');
function renderHacReportView() {
  const now = new Date(), day = hacLocalDay(now), set = (id, v) => { const el = document.getElementById(id); if (!el.value) el.value = v; };
  set('hacRpDay', day); set('hacRqFrom', `${day.slice(0, 7)}-01`); set('hacRqTo', hacLocalDay(new Date(now.getFullYear(), now.getMonth() + 1, 0))); set('hacRwMonth', day.slice(0, 7));
  renderPaneBar('hrReport');
  PANE_GROUPS.hrReport.onShow[document.querySelector('#hacReportPaneBar [aria-current]')?.dataset.arg1]?.();
}
const hacReportQuery = () => ({ day: hacVal('hacRpDay'), dept: hacVal('hacRpDept'), status: hacVal('hacRpStatus'), q: hacVal('hacRpQ') });
async function loadHacReport() {
  const note = document.getElementById('hacRpNote'), last = hacLatest('report'), body = document.getElementById('hacRpBody'), units = document.getElementById('hacRpUnitBody');
  note.textContent = '⏳ Đang tải...'; let d;
  try { d = await hacLeaveApi('/report', hacReportQuery()); if (!last()) return; } catch (err) { if (last()) { body.innerHTML = units.innerHTML = document.getElementById('hacRpStats').innerHTML = ''; note.textContent = `⛔ ${err.message}`; } return; }
  hacFillDepts('hacRpDept', d.depts); document.getElementById('hacRpDeptWrap').classList.toggle('hidden', !d.companyWide);
  const s = d.summary;
  document.getElementById('hacRpStats').innerHTML = hacStat('bg-green-50', `Phép được đăng ký (${s.people} người)`, hacDays(s.available)) + hacStat('bg-blue-50', 'Phép còn nếu tính cả năm', hacDays(s.yearLeft)) + hacStat('bg-gray-50', 'Đã nghỉ / đang chờ duyệt', `${hacNum(s.used)} / ${hacDays(s.pending)}`) + hacStat('bg-amber-50', 'Nghỉ bù còn lại / đã đăng ký', `${hacNum(s.compLeft)} / ${hacNum(s.compUsed)} giờ`);
  body.innerHTML = d.rows.slice(0, HAC_REPORT_PAGE).map(r => { const l = r.leave; return `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r), escapeHtml(r.dept), ...(l ? [hacNum(l.total), hacNum(l.carry), hacNum(l.used), hacNum(l.pending), hacAvail(l.available), `<b>${hacDays(l.yearLeft)}</b>`] : ['<span class="text-red-700">Chưa có quỹ</span>', '', '', '', '—', '—']), `${hacNum(r.comp.credited)} giờ`, `${hacNum(r.comp.used)} giờ`, `<b>${hacNum(r.comp.left)} giờ</b>`])}</tr>`; }).join('');
  const line = (u, b) => `<tr class="border-b ${b ? 'font-bold bg-gray-50' : 'hover:bg-gray-50'}">${hacTd([escapeHtml(u.dept || '(chưa có đơn vị)'), u.people, hacNum(u.entitled), hacNum(u.used), hacNum(u.pending), hacDays(u.available), hacDays(u.yearLeft), u.entitled > 0 ? `${Math.round((u.used / u.entitled) * 100)}%` : '—', `${hacNum(u.compLeft)} giờ`])}</tr>`;
  units.innerHTML = d.units.map(u => line(u)).join('') + (d.units.length ? line({ ...s, dept: 'Tổng cộng' }, true) : '');
  note.textContent = d.rows.length ? hacMore(d.rows.length, Math.min(d.rows.length, HAC_REPORT_PAGE)) : 'Không có nhân viên nào khớp.';
}
function exportHacReport() { return downloadFileFromServerGet(hacLeaveUrl('/report', { ...hacReportQuery(), format: 'xlsx' }), `BaoCaoPhep_${hacVal('hacRpDay')}.xlsx`); }
const hacRequestQuery = () => ({ from: hacVal('hacRqFrom'), to: hacVal('hacRqTo'), type: hacVal('hacRqType'), status: hacVal('hacRqStatus'), q: hacVal('hacRqQ') });
async function loadHacReportRequests() {
  const note = document.getElementById('hacRqNote'), body = document.getElementById('hacRqBody'), last = hacLatest('requests');
  note.textContent = '⏳ Đang tải...'; let d;
  try { d = await hacLeaveApi('/requests', hacRequestQuery()); if (!last()) return; } catch (err) { if (last()) { body.innerHTML = ''; note.textContent = `⛔ ${err.message}`; } return; }
  body.innerHTML = d.rows.slice(0, HAC_REPORT_PAGE).map(r => `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r), escapeHtml(r.dept), escapeHtml(r.type), `${formatDateVN(r.from)}${r.to !== r.from ? ` – ${formatDateVN(r.to)}` : ''}${r.time ? `<br>${escapeHtml(r.time)}` : ''}`, escapeHtml(r.amount), hacChip({ PENDING: 'a', APPROVED: 'g', REJECTED: 'r' }[r.status] || 'x', escapeHtml(r.statusText)), escapeHtml(r.approver), r.available === null ? '—' : hacDays(r.available)])}</tr>`).join('');
  note.textContent = d.total ? hacMore(d.total, Math.min(d.total, HAC_REPORT_PAGE)) : 'Không có đơn nào trong khoảng ngày này.';
}
function exportHacReportRequests() { return downloadFileFromServerGet(hacLeaveUrl('/requests', { ...hacRequestQuery(), format: 'xlsx' }), `DonNghi_${hacVal('hacRqFrom')}_${hacVal('hacRqTo')}.xlsx`); }
const hacWorkQuery = () => ({ month: hacVal('hacRwMonth'), q: hacVal('hacRwQ') });
async function loadHacReportWork() {
  const note = document.getElementById('hacRwNote'), body = document.getElementById('hacRwBody'), last = hacLatest('work');
  note.textContent = '⏳ Đang tải...'; let d;
  try { d = await hacLeaveApi('/attendance', hacWorkQuery()); if (!last()) return; } catch (err) { if (last()) { body.innerHTML = ''; note.textContent = `⛔ ${err.message}`; } return; }
  const bad = (n) => (n ? `<b class="text-red-700">${n}</b>` : '0');
  body.innerHTML = d.rows.slice(0, HAC_REPORT_PAGE).map(r => `<tr class="border-b hover:bg-gray-50">${hacTd([hacPerson(r), escapeHtml(r.dept), r.worked, hacNum(r.hours), bad(r.late), bad(r.early), bad(r.missing), bad(r.absent), r.annual, r.comp, r.sick, r.unpaid, r.trip, `${hacNum(r.overtime)} giờ`])}</tr>`).join('');
  note.textContent = d.rows.length ? hacMore(d.rows.length, Math.min(d.rows.length, HAC_REPORT_PAGE)) : 'Không có nhân viên nào khớp.';
}
function exportHacReportWork() { return downloadFileFromServerGet(hacLeaveUrl('/attendance', { ...hacWorkQuery(), format: 'xlsx' }), `CongThang_${hacVal('hacRwMonth')}.xlsx`); }
