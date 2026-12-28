// public/js/module-luong-phucap.js — Lương: phụ cấp theo hợp đồng và lương đóng BHXH (v33.36). Nạp cùng module-luong.js, dùng chung hrpApiCall, fmtMoney, hrpKh, hrpKpiTable, hrpKpiStats.
// Quy tắc: lib/payrollAllowance.js ; dữ liệu: /api/payroll/allowance-config.
let hrpAlw = null; // { config (bản đang sửa), fields, canEdit, pane: CONFIG|PREVIEW, month, preview, msg, dirty, user }
const HRP_ALW_IN = 'border border-gray-300 rounded px-2 py-1.5 bg-white disabled:bg-gray-100';
async function loadHrpAllowance() {
  if (hrpAlw?.dirty && hrpAlw.user === currentUser.username) return renderHrpAllowance(); // đang sửa dở thì giữ nguyên
  const box = document.getElementById('hrpViewAllow'), d = new Date(), user = currentUser.username, keep = hrpAlw?.user === user ? { pane: hrpAlw.pane, month: hrpAlw.month } : { pane: 'CONFIG', month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` };
  box.innerHTML = '<p class="text-center text-gray-500 text-xs py-6">Đang tải...</p>';
  try { const r = await hrpApiCall('GET', '/api/payroll/allowance-config'); if (currentUser?.username !== user) return; hrpAlw = { ...r, ...keep, preview: null, msg: '', dirty: false, user }; renderHrpAllowance(); if (keep.pane === 'PREVIEW') return previewHrpAllowance(); } catch (err) { box.innerHTML = `<p class="text-red-700 text-xs py-4">⛔ ${hrpKh(err.message)}</p>`; }
}
function renderHrpAllowance() {
  const s = hrpAlw, c = s.config, dis = s.canEdit ? '' : 'disabled';
  const tabs = [['CONFIG', '⚙️ Quy Định'], ['PREVIEW', '👁️ Xem Thử']].map(([k, l]) => `<button type="button" data-op="setHrpAllowancePane" data-arg0="${k}" ${s.pane === k ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border text-xs font-bold ${s.pane === k ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-gray-300 text-gray-700'}">${l}</button>`).join('');
  document.getElementById('hrpViewAllow').innerHTML = `<div class="flex flex-wrap gap-2">${tabs}</div><div class="text-xs space-y-3">${s.pane === 'PREVIEW' ? hrpAllowancePreviewHTML() : hrpAllowanceConfigHTML(c, dis)}</div>`;
}
function hrpAllowanceConfigHTML(c, dis) {
  const s = hrpAlw, tick = (f, k, label) => `<input type="checkbox" class="w-4 h-4" ${c.items[f.key][k] ? 'checked' : ''} aria-label="${hrpKh(`${f.label}: ${label}`)}" data-op-change="toggleHrpAllowance" data-arg0="${f.key}" data-arg1="${k}" ${dis}>`;
  const rows = s.fields.map(f => [`<b>${hrpKh(f.label)}</b>`, tick(f, 'on', 'đưa vào lương'), tick(f, 'byDays', 'trừ theo ngày nghỉ'), tick(f, 'insured', 'tính đóng BHXH'), `<input type="text" inputmode="numeric" value="${c.items[f.key].taxFree === '' ? '' : formatMoneyDisplay(c.items[f.key].taxFree)}" aria-label="${hrpKh(`${f.label}: miễn thuế`)}" data-op-input="setHrpAllowanceTaxFree" data-arg0="${f.key}" data-arg-el="1" class="${HRP_ALW_IN} money-input text-right w-28" ${dis}>`]);
  const radio = (v, label, note) => `<label class="flex items-start gap-2"><input type="radio" name="hrpAlwInsurance" class="mt-0.5" ${c.insurance === v ? 'checked' : ''} data-op-change="setHrpAllowanceInsurance" data-arg0="${v}" ${dis}><span><b>${label}</b><span class="block text-gray-600">${note}</span></span></label>`;
  return `<p class="rounded border p-3 bg-blue-50 border-blue-200 text-blue-900">Số tiền phụ cấp lấy từ <b>hợp đồng lao động</b> đang hiệu lực của từng người. Bật rồi thì khi bấm Tính Lương, hệ thống tự thêm các khoản được tick vào phiếu lương. Nên xem ở tab <b>👁️ Xem Thử</b> trước khi bật.</p>
    <div class="${HRP_KPI_BOX}"><label class="flex items-start gap-2"><input type="checkbox" class="mt-0.5" ${c.enabled ? 'checked' : ''} data-op-change="toggleHrpAllowance" data-arg0="enabled" ${dis}> <b>Bật tự tính phụ cấp và lương đóng BHXH</b></label>
      <label class="flex flex-wrap items-center gap-2">Áp dụng từ lương tháng <input type="month" value="${hrpKh(c.from)}" data-op-change="setHrpAllowanceFrom" data-arg-value="0" class="${HRP_ALW_IN}" ${dis}></label><p class="text-gray-600">Các kỳ lương trước tháng này không thay đổi.</p></div>
    <div class="${HRP_KPI_BOX}"><b class="text-sm">1. Các khoản phụ cấp</b>${hrpKpiTable(['Khoản trên hợp đồng', '^Đưa vào lương', '^Trừ theo ngày nghỉ không lương', '^Tính đóng BHXH', '>Miễn thuế TNCN (đ/tháng)'], rows)}
      <p class="text-gray-600">Miễn thuế ghi 0 là chịu thuế toàn bộ. Mức miễn thuế và khoản nào phải đóng BHXH do kế toán xác nhận theo quy định hiện hành; số đặt sẵn chỉ để tham khảo.</p></div>
    <div class="${HRP_KPI_BOX}"><b class="text-sm">2. Lương đóng BHXH, BHYT, BHTN</b>${radio('CONTRACT', 'Theo hợp đồng', 'Dùng ô "Mức lương đóng BHXH" trên hợp đồng. Hợp đồng để trống ô này thì lấy lương cơ bản cộng các khoản tick "Tính đóng BHXH".')}${radio('BASE', 'Chỉ lương cơ bản', 'Như trước nay, không tính phụ cấp.')}<p class="text-gray-600">Mức trần và tỷ lệ % khai ở Quản Lý Kỳ Lương → ⚙️ Cấu Hình Lương.</p></div>
    <div class="flex flex-wrap justify-end items-center gap-3"><span id="hrpAlwMsg" role="status">${s.msg}</span>${s.canEdit ? '<button type="button" data-op="saveHrpAllowance" class="bg-emerald-600 text-white px-4 py-2 rounded font-bold hover:bg-emerald-700">💾 Lưu Cấu Hình</button>' : ''}</div>`;
}
function hrpAllowancePreviewHTML() {
  const s = hrpAlw, p = s.preview, move = (a, b) => (a === b ? fmtMoney(a) : `${fmtMoney(a)} → <b>${fmtMoney(b)}</b>`), diff = (n) => `<b class="${n < 0 ? 'text-red-700' : n > 0 ? 'text-green-700' : ''}">${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtMoney(Math.abs(n))}</b>`;
  const top = `<div class="flex flex-wrap items-end gap-3"><label><span class="block font-semibold text-gray-700 mb-1">Lương tháng</span><input type="month" value="${hrpKh(s.month)}" data-op-change="setHrpAllowanceMonth" data-arg-value="0" class="${HRP_ALW_IN}"></label><button type="button" data-op="previewHrpAllowance" class="bg-emerald-600 text-white px-4 py-2 rounded font-bold hover:bg-emerald-700">🔍 Tính Thử</button></div><p class="text-gray-600">Tính theo quy định đang hiện ở tab Quy Định, kể cả phần chưa lưu. Chưa gồm phần trừ KPI và các dòng kế toán nhập tay. Không ghi gì vào kỳ lương.</p>`;
  if (!p) return `${top}<p id="hrpAlwPreviewMsg" role="status" class="text-gray-600">${s.msg}</p>`;
  const t = p.totals; return `${top}${hrpKpiStats([['Nhân viên', t.people], ['Có phụ cấp trên hợp đồng', t.withAllowance], ['Tổng phụ cấp', fmtMoney(t.allowance)], ['Thực nhận thay đổi', `${t.netTo >= t.netFrom ? '+' : '−'}${fmtMoney(Math.abs(t.netTo - t.netFrom))}`]])}${p.skipped ? `<p class="text-amber-700">⚠️ ${p.skipped} người không tính được lương tháng này nên không có trong bảng.</p>` : ''}
    ${p.rows.length ? hrpKpiTable(['Nhân Viên', 'Phụ cấp đưa vào lương', '>Lương đóng BHXH', '>Thực nhận', '>Chênh lệch'], p.rows.map(r => [`<b>${hrpKh(r.name)}</b><span class="block text-gray-600">${hrpKh(r.code)}, ${hrpKh(r.dept)}</span>`, r.lines.map(l => `<div>${hrpKh(l.label)}: ${fmtMoney(l.amount)}</div>`).join('') || '<span class="text-gray-500">Hợp đồng không có phụ cấp</span>', `${move(r.insuredFrom, r.insuredTo)}${r.lowInsured ? '<span class="block whitespace-normal text-amber-700">⚠️ Mức trên hợp đồng thấp hơn lương cơ bản</span>' : ''}`, move(r.netFrom, r.netTo), diff(r.netTo - r.netFrom)])) : '<p class="text-center text-gray-500 py-4">Không có nhân viên nào.</p>'}`;
}
function setHrpAllowancePane(pane) { hrpAlw.pane = pane; renderHrpAllowance(); if (pane === 'PREVIEW') return previewHrpAllowance(); }
function hrpAllowanceDirty() { hrpAlw.dirty = true; hrpAlw.edits = (hrpAlw.edits || 0) + 1; hrpAlw.preview = null; hrpAlw.msg = '<span class="text-amber-700">Có thay đổi chưa lưu</span>'; const el = document.getElementById('hrpAlwMsg'); if (el) el.innerHTML = hrpAlw.msg; }
function toggleHrpAllowance(key, flag) { const c = hrpAlw.config; if (key === 'enabled') c.enabled = !c.enabled; else c.items[key][flag] = !c.items[key][flag]; hrpAllowanceDirty(); }
function setHrpAllowanceTaxFree(key, el) { const raw = String(el.value).trim(); hrpAlw.config.items[key].taxFree = raw === '' ? '' : getMoneyValue(el); hrpAllowanceDirty(); }
function setHrpAllowanceInsurance(v) { hrpAlw.config.insurance = v; hrpAllowanceDirty(); }
function setHrpAllowanceFrom(v) { hrpAlw.config.from = v; hrpAllowanceDirty(); }
function setHrpAllowanceMonth(v) { hrpAlw.month = v; }
async function previewHrpAllowance() {
  const s = hrpAlw, edits = s.edits || 0; s.preview = null; const unsaved = s.msg; s.msg = '⏳ Đang tính thử...'; renderHrpAllowance();
  try { const r = await hrpApiCall('POST', '/api/payroll/allowance-config/preview', { config: s.config, month: s.month }); if (hrpAlw !== s) return; s.msg = unsaved; if ((s.edits || 0) === edits) s.preview = r; } catch (err) { if (hrpAlw !== s) return; s.msg = `<span class="text-red-700">⛔ ${hrpKh(err.message)}</span>`; }
  if (hrpAlw === s && s.pane === 'PREVIEW') renderHrpAllowance(); if (s.msg.includes('⛔')) s.msg = unsaved;
}
async function saveHrpAllowance() {
  const s = hrpAlw, edits = s.edits || 0; const c = s.config;
  if (c.enabled && !confirm(`Bật tự tính phụ cấp và lương đóng BHXH từ lương tháng ${c.from ? c.from.split('-').reverse().join('/') : '(chưa chọn)'}? Kỳ lương Nháp hoặc chờ duyệt từ tháng đó phải bấm Tính Lương lại.`)) return;
  try {
    const r = await hrpApiCall('PUT', '/api/payroll/allowance-config', c); if (hrpAlw !== s) return;
    if ((s.edits || 0) === edits) { s.config = r.config; s.dirty = false; s.msg = `<span class="text-green-700 font-bold">✅ Đã lưu.</span>${r.approved?.length ? ` <span class="text-amber-700">⚠️ ${hrpKh(r.approved.join(', '))} đã duyệt theo số cũ. Muốn tính theo cấu hình mới thì Chốt rồi Mở Lại để Tính Lương lại.</span>` : ''}`; } else s.config.rev = r.config.rev; // vừa sửa tiếp trong lúc lưu: giữ phần đang sửa
  } catch (err) { if (hrpAlw !== s) return; s.msg = `<span class="text-red-700 font-bold">⛔ ${hrpKh(err.message)}</span>`; }
  renderHrpAllowance();
}
