// public/js/module-luong-kpi.js — Lương: Cấu Hình Lương KPI, bảng lương theo KPI và thưởng tháng 13 (v33.11). Nạp cùng module-luong.js, dùng chung hrpApiCall, fmtMoney.
// Quy tắc: lib/payrollKpi.js ; dữ liệu: /api/payroll/kpi-config, /api/payroll/periods/:id/kpi.
let hrpKpiCfg = null;   // { config, grades, people, titles, canEdit, pane, msg } — config là bản đang sửa trên màn hình
let hrpKpiView = null;  // { data, q, only } — bảng KPI của kỳ đang xem
const HRP_KPI_IN = 'border border-gray-300 rounded px-2 py-1.5 bg-white text-right font-bold w-20 disabled:bg-gray-100', HRP_KPI_BOX = 'border rounded-lg p-3 space-y-2';
const hrpKh = (v) => (v === 0 ? '0' : escapeHtml(v ?? '')), hrpKpct = (n) => `${String(n).replace('.', ',')}%`, hrpKnum = (v) => { const s = String(v).trim().replace(',', '.'); return s === '' ? '' : Number(s); };
const hrpGradeChip = (g) => `<span class="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${{ A: 'bg-green-100 text-green-800', B: 'bg-blue-100 text-blue-800', C: 'bg-amber-100 text-amber-800' }[g] || 'bg-red-100 text-red-800'}">${hrpKh(g)}</span>`;
const hrpIsMonth13 = (p) => Number(p?.periodMonth) === 13, hrpMonthLabel = (p) => (hrpIsMonth13(p) ? `Thưởng Tháng 13 Năm ${p.periodYear}` : `Tháng ${p.periodMonth}/${p.periodYear}`);
const hrpKpiTable = (head, rows) => `<div class="overflow-x-auto"><table class="w-full text-xs"><thead><tr class="border-b bg-gray-50">${head.map(h => `<th class="p-2 ${h[0] === '>' ? 'text-right' : h[0] === '^' ? 'text-center' : 'text-left'}">${hrpKh(h.replace(/^[>^]/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="border-b">${r.map((c, i) => `<td class="p-2 ${head[i][0] === '>' ? 'text-right whitespace-nowrap' : head[i][0] === '^' ? 'text-center' : ''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const hrpKpiStats = (list) => `<div class="grid grid-cols-2 md:grid-cols-4 gap-2">${list.map(([l, v]) => `<div class="border rounded p-3 text-xs"><span class="text-gray-600">${hrpKh(l)}</span><b class="block text-lg">${hrpKh(v)}</b></div>`).join('')}</div>`;

// ===== Cấu hình =====
async function loadHrpKpiConfig() {
  const box = document.getElementById('hrpViewKpi'), pane = hrpKpiCfg?.pane || 'MONTH';
  if (hrpKpiCfg?.dirty && hrpKpiCfg.user === currentUser.username) return renderHrpKpiConfig(); // đang sửa dở thì giữ nguyên, không tải đè
  box.innerHTML = '<p class="text-center text-gray-500 text-xs py-6">Đang tải...</p>';
  try { hrpKpiCfg = { ...await hrpApiCall('GET', '/api/payroll/kpi-config'), pane, msg: '', dirty: false, user: currentUser.username }; renderHrpKpiConfig(); } catch (err) { box.innerHTML = `<p class="text-red-700 text-xs py-4">⛔ ${hrpKh(err.message)}</p>`; }
}
const hrpKpiRange = (i) => { const g = hrpKpiCfg.grades, x = g[i]; return i < g.length - 1 || x.from > 0 ? `từ ${hrpKpct(x.from)}` : `dưới ${hrpKpct(g[i - 1]?.from ?? 100)}`; };
const hrpKpiField = (path, value, label, unit, dis) => `<input type="text" inputmode="decimal" value="${hrpKh(String(value ?? '').replace('.', ','))}" data-op-input="setHrpKpiField" data-arg0="${path}" data-arg-value="1" aria-label="${hrpKh(label)}" class="${HRP_KPI_IN}" ${dis}> <span class="text-gray-600">${unit}</span>`;
const hrpKpiCheck = (path, on, label, dis) => `<label class="flex items-start gap-2"><input type="checkbox" class="mt-0.5" ${on ? 'checked' : ''} data-op-change="toggleHrpKpiField" data-arg0="${path}" ${dis}> <span>${label}</span></label>`;
function hrpKpiExample(kind, g) {
  const c = hrpKpiCfg.config, n = (v) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : 0), salary = 10000000;
  if (kind === 'FACTOR') return `<b>${fmtMoney(salary * n(c.month13.factors[g]))}</b>`;
  const cut = Math.round(salary * n(c.monthly.share) / 100 * n(c.monthly.cuts[g]) / 100); return cut ? `<b class="text-red-700">−${fmtMoney(cut)}</b>, còn ${fmtMoney(salary - cut)}` : `Không trừ, đủ ${fmtMoney(salary)}`;
}
function renderHrpKpiConfig() {
  const s = hrpKpiCfg, c = s.config, m = c.monthly, y = c.month13, dis = s.canEdit ? '' : 'disabled', month = s.pane === 'MONTH', grade = (g) => `<b class="whitespace-nowrap">Loại</b> ${hrpGradeChip(g)}`;
  const people = new Map(s.people.map(p => [p.code, p])), info = (t) => `<p class="rounded border p-3 bg-blue-50 border-blue-200 text-blue-900">${t}</p>`;
  const rule = (r, i) => [`${r.kind === 'PERSON' ? '👤' : '🏷️'} ${hrpKh(r.key)}${r.kind === 'PERSON' && people.get(r.key) ? `<span class="block text-gray-600">${hrpKh(people.get(r.key).name)}, ${hrpKh(people.get(r.key).dept)}</span>` : ''}`, `<span class="whitespace-nowrap">${hrpKpiField(`rule.${i}`, r.share, `Phần lương KPI của ${r.key}`, '% lương', dis)}</span>`, s.canEdit ? `<button type="button" data-op="removeHrpKpiRule" data-arg0="${i}" aria-label="Xoá dòng ${hrpKh(r.key)}">🗑️</button>` : ''];
  const share = `<div class="${HRP_KPI_BOX}"><b class="text-sm">1. Phần lương tính theo KPI</b>${hrpKpiTable(['Áp dụng cho', 'Phần lương KPI', ''], [['<b>Mặc định, mọi nhân viên</b>', `<span class="whitespace-nowrap">${hrpKpiField('monthly.share', m.share, 'Phần lương KPI mặc định', '% lương', dis)}</span>`, ''], ...m.rules.map(rule)])}
    ${s.canEdit ? `<div class="flex flex-wrap gap-2 items-center"><select id="hrpKpiRuleTitle" aria-label="Chọn chức danh" class="border border-gray-300 rounded px-2 py-1.5 bg-white"><option value="">Chọn chức danh</option>${s.titles.map(t => `<option>${hrpKh(t)}</option>`).join('')}</select><button type="button" data-op="addHrpKpiRule" data-arg0="TITLE" class="border border-gray-300 rounded px-3 py-1.5 font-bold bg-white hover:bg-gray-50">➕ Thêm Chức Danh</button></div>
    <div class="flex flex-wrap gap-2 items-center"><input id="hrpKpiRulePerson" list="hrpKpiPeople" placeholder="Mã hoặc tên nhân viên" aria-label="Mã nhân viên" class="border border-gray-300 rounded px-2 py-1.5"><datalist id="hrpKpiPeople">${s.people.map(p => `<option value="${hrpKh(p.code)}">${hrpKh(p.name)}, ${hrpKh(p.dept)}</option>`).join('')}</datalist><button type="button" data-op="addHrpKpiRule" data-arg0="PERSON" class="border border-gray-300 rounded px-3 py-1.5 font-bold bg-white hover:bg-gray-50">➕ Thêm Người Riêng</button></div>` : ''}<p class="text-gray-600">Dòng khai riêng cho người được ưu tiên hơn dòng chức danh.</p></div>`;
  const cuts = `<div class="${HRP_KPI_BOX}"><b class="text-sm">2. Mức trừ theo xếp loại tháng</b>${hrpKpiTable(['Xếp loại', 'KPI đạt', 'Trừ', 'Ví dụ lương 10 triệu'], s.grades.map((g, i) => [grade(g.grade), hrpKpiRange(i), `<span class="whitespace-nowrap">${hrpKpiField(`monthly.cuts.${i}`, m.cuts[g.grade], `Mức trừ loại ${g.grade}`, '% lương KPI', dis)}</span>`, `<span data-hrp-example="CUT" data-grade="${hrpKh(g.grade)}">${hrpKpiExample('CUT', g.grade)}</span>`]))}</div>`;
  const monthPane = `${info('Chỉ trừ trên <b>phần lương KPI</b>, không trừ trên toàn bộ lương. Tính trên lương sau khi đã trừ ngày nghỉ không lương. Bảo hiểm vẫn tính trên lương cơ bản như hiện nay.')}
    <div class="${HRP_KPI_BOX}">${hrpKpiCheck('monthly.enabled', m.enabled, '<b>Bật trừ lương theo KPI</b> khi bấm Tính Lương', dis)}<label class="flex flex-wrap items-center gap-2">Áp dụng từ lương tháng <input type="month" value="${hrpKh(m.from)}" data-op-change="setHrpKpiField" data-arg0="monthly.from" data-arg-value="1" class="border border-gray-300 rounded px-2 py-1" ${dis}></label><p class="text-gray-600">Lương tháng nào lấy KPI tháng đó. Người chưa có KPI được trả đủ và hiện cảnh báo. Các kỳ trước tháng này không thay đổi.</p></div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">${share}${cuts}</div>`;
  const yearPane = `${info('KPI cả năm = <b>trung bình KPI các tháng đã hoàn tất</b> trong năm. Xếp hạng theo KPI cả năm, rồi nhân hệ số để ra tiền thưởng <b>trước thuế TNCN</b>.')}
    <div class="${HRP_KPI_BOX}">${hrpKpiCheck('month13.enabled', y.enabled, '<b>Bật thưởng tháng 13 theo KPI</b>', dis)}<p class="text-gray-600">Bật rồi vào Quản Lý Kỳ Lương → Tạo Kỳ Lương, chọn "Thưởng Tháng 13".</p></div>
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-3"><div class="${HRP_KPI_BOX}"><b class="text-sm">1. Hệ số theo xếp hạng cả năm</b>${hrpKpiTable(['Xếp hạng', 'KPI trung bình', 'Hệ số', 'Ví dụ lương 10 triệu'], s.grades.map((g, i) => [grade(g.grade), hrpKpiRange(i), `<span class="whitespace-nowrap">${hrpKpiField(`month13.factors.${i}`, y.factors[g.grade], `Hệ số loại ${g.grade}`, 'tháng lương', dis)}</span>`, `<span data-hrp-example="FACTOR" data-grade="${hrpKh(g.grade)}">${hrpKpiExample('FACTOR', g.grade)}</span>`]))}</div>
    <div class="${HRP_KPI_BOX}"><b class="text-sm">2. Quy định khác</b>${hrpKpiCheck('month13.prorate', y.prorate, 'Làm chưa đủ 12 tháng thì tính theo số tháng làm việc, tính cả tháng vào làm', dis)}${hrpKpiCheck('month13.stay', y.stay, 'Chỉ trả cho người còn làm việc đến 31/12', dis)}<p>Phải có KPI ít nhất ${hrpKpiField('month13.minMonths', y.minMonths, 'Số tháng KPI tối thiểu', 'tháng trong năm', dis)}</p>
      <label class="flex flex-wrap items-center gap-2">Lương tính thưởng <select data-op-change="setHrpKpiField" data-arg0="month13.base" data-arg-value="1" class="border border-gray-300 rounded px-2 py-1.5 bg-white" ${dis}><option value="DEC" ${y.base === 'DEC' ? 'selected' : ''}>Lương cơ bản tháng 12</option><option value="AVG" ${y.base === 'AVG' ? 'selected' : ''}>Trung bình lương cơ bản các kỳ lương trong năm</option></select></label></div></div>`;
  document.getElementById('hrpViewKpi').innerHTML = `<div class="flex flex-wrap gap-2">${[['MONTH', '📅 Lương Tháng Theo KPI'], ['YEAR', '🎁 Thưởng Tháng 13']].map(([k, l]) => `<button type="button" data-op="setHrpKpiPane" data-arg0="${k}" ${s.pane === k ? 'aria-current="true"' : ''} class="px-3 py-1.5 rounded-full border text-xs font-bold ${s.pane === k ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-gray-300 text-gray-700'}">${l}</button>`).join('')}</div>
    <div class="text-xs space-y-3">${s.grades.length ? (month ? monthPane : yearPane) : '<p class="rounded border p-3 bg-amber-50 border-amber-200 text-amber-900">Chưa có mốc xếp loại. Vui lòng khai ở Đánh Giá KPI → Cấu Hình → Mốc Xếp Loại trước.</p>'}
    <div class="flex flex-wrap justify-end items-center gap-3"><span id="hrpKpiMsg" role="status">${s.msg}</span>${s.canEdit && s.grades.length ? '<button type="button" data-op="saveHrpKpiConfig" class="bg-emerald-600 text-white px-4 py-2 rounded font-bold hover:bg-emerald-700">💾 Lưu Cấu Hình</button>' : ''}</div></div>`;
}
function setHrpKpiPane(pane) { hrpKpiCfg.pane = pane; renderHrpKpiConfig(); }
const hrpKpiDirty = () => { hrpKpiCfg.dirty = true; hrpKpiCfg.msg = '<span class="text-amber-700">Có thay đổi chưa lưu</span>'; document.getElementById('hrpKpiMsg').innerHTML = hrpKpiCfg.msg; };
function setHrpKpiField(path, value) {
  const c = hrpKpiCfg.config, [a, b, i] = path.split('.');
  if (a === 'rule') c.monthly.rules[b].share = hrpKnum(value); else if (i !== undefined) c[a][b][hrpKpiCfg.grades[i].grade] = hrpKnum(value); else c[a][b] = ['from', 'base'].includes(b) ? value : hrpKnum(value);
  document.querySelectorAll('#hrpViewKpi [data-hrp-example]').forEach(el => { el.innerHTML = hrpKpiExample(el.dataset.hrpExample, el.dataset.grade); }); hrpKpiDirty();
}
function toggleHrpKpiField(path) { const [a, b] = path.split('.'), c = hrpKpiCfg.config; c[a][b] = !c[a][b]; hrpKpiDirty(); }
function addHrpKpiRule(kind) {
  const person = kind === 'PERSON', el = document.getElementById(person ? 'hrpKpiRulePerson' : 'hrpKpiRuleTitle'), rules = hrpKpiCfg.config.monthly.rules; let key = el.value.trim();
  if (!key) return alert(person ? '⛔ Vui lòng chọn nhân viên.' : '⛔ Vui lòng chọn chức danh.');
  if (person) { const q = key.toLowerCase(), hit = hrpKpiCfg.people.filter(p => p.code.toLowerCase() === q || p.name.toLowerCase() === q); if (hit.length !== 1) return alert(hit.length ? '⛔ Có nhiều người trùng tên này, vui lòng chọn theo mã nhân viên.' : '⛔ Không tìm thấy nhân viên này, vui lòng chọn trong danh sách gợi ý.'); key = hit[0].code; }
  if (rules.some(r => r.kind === kind && r.key === key)) return alert('⛔ Đã có dòng này trong bảng.');
  rules.push({ kind, key, share: hrpKpiCfg.config.monthly.share }); renderHrpKpiConfig(); hrpKpiDirty();
}
function removeHrpKpiRule(i) { hrpKpiCfg.config.monthly.rules.splice(i, 1); renderHrpKpiConfig(); hrpKpiDirty(); }
async function saveHrpKpiConfig() {
  const c = hrpKpiCfg.config;
  try { const r = await hrpApiCall('PUT', '/api/payroll/kpi-config', { rev: c.rev, monthly: c.monthly, month13: c.month13 }); hrpKpiCfg.config = r.config; hrpKpiCfg.dirty = false; hrpKpiCfg.msg = '<span class="text-green-700 font-bold">✅ Đã lưu</span>'; renderHrpKpiConfig(); } catch (err) { document.getElementById('hrpKpiMsg').innerHTML = `<span class="text-red-700 font-bold">⛔ ${hrpKh(err.message)}</span>`; }
}

// ===== Bảng KPI của một kỳ lương =====
async function openHrpKpiPanel(id) {
  try { hrpKpiView = { data: await hrpApiCall('GET', `/api/payroll/periods/${id}/kpi`), q: '', only: '', user: currentUser.username }; } catch (err) { return alert('⛔ ' + err.message); }
  document.getElementById('hrpPeriodDetailModal').classList.add('hidden'); showHrpKpiPanel(true); renderHrpKpiPanel();
}
function showHrpKpiPanel(on) { document.getElementById('hrpKpiPanel').classList.toggle('hidden', !on); document.getElementById('hrpPeriodsPanel').classList.toggle('hidden', on); }
function closeHrpKpiPanel() { hrpKpiView = null; showHrpKpiPanel(false); renderHrpPeriodsTable(); }
function setHrpKpiFilter(key, value) { hrpKpiView[key] = value; document.getElementById('hrpKpiRows').innerHTML = hrpKpiRowsHtml(); }
function hrpKpiRowsHtml() {
  const d = hrpKpiView.data, q = hrpKpiView.q.trim().toLowerCase(), only = hrpKpiView.only, hit = (r) => (!q || `${r.code} ${r.name} ${r.dept}`.toLowerCase().includes(q)), list = d.rows.filter(r => hit(r) && (!only || (only === 'MISSING' ? r.missing : only === 'CUT' ? r.amount > 0 : r.grade === only))), LIMIT = 300;
  const who = (r) => `<b>${hrpKh(r.name)}</b><span class="block text-gray-600">${hrpKh([r.jobTitle, r.dept].filter(Boolean).join(', '))}</span>`, more = list.length > LIMIT ? `<p class="text-gray-600 py-2">Đang hiện ${LIMIT} trong ${list.length} người. Gõ tên, mã hoặc phòng để tìm, hoặc bấm Xuất File để xem đủ.</p>` : '';
  if (!list.length) return '<p class="text-center text-gray-500 py-6">Không có dòng nào.</p>';
  return (d.month13 ? hrpKpiTable(['Mã NV', 'Nhân Viên', '>Lương', '^KPI Cả Năm', '^Hạng', '^Hệ Số', '^Số Tháng Làm', '>Thưởng Tháng 13'], list.slice(0, LIMIT).map(r => [hrpKh(r.code), who(r), fmtMoney(r.salary), `${hrpKpct(r.average)}<span class="block text-gray-600">${r.count} tháng</span>`, hrpGradeChip(r.grade), String(r.factor).replace('.', ','), `${r.months}/12`, `<b>${fmtMoney(r.amount)}</b>`]))
    : hrpKpiTable(['Mã NV', 'Nhân Viên', '>Lương Tháng', '>Lương KPI', '^KPI', '^Loại', '^Trừ', '>Tiền Trừ', '>Lương Sau KPI'], list.slice(0, LIMIT).map(r => [hrpKh(r.code), who(r), fmtMoney(r.pay), `${fmtMoney(r.kpiSalary)}<span class="block text-gray-600">${hrpKpct(r.share)} lương</span>`, r.score === null ? '–' : hrpKpct(r.score), r.grade ? hrpGradeChip(r.grade) : '–', r.missing ? '–' : hrpKpct(r.cut), r.missing ? `<span class="text-amber-700">${hrpKh(r.missing)}, chưa trừ</span>` : r.amount ? `<b class="text-red-700">−${fmtMoney(r.amount)}</b>` : 'Không trừ', `<b>${fmtMoney(r.pay - r.amount)}</b>`]))) + more;
}
function renderHrpKpiPanel() {
  const d = hrpKpiView.data, sum = d.rows.reduce((t, r) => t + r.amount, 0), missing = d.rows.filter(r => r.missing).length, have = d.rows.length - missing, canManage = !!currentUser?.perms?.hrPayrollManage, grades = [...new Set(d.rows.map(r => r.grade).filter(Boolean))].sort();
  const box = (c, t) => `<p class="rounded border p-3 ${c}">${t}</p>`, what = d.month13 ? 'Thưởng tháng 13' : 'Trừ lương theo KPI';
  const note = !d.draft ? '' : !d.enabled ? box('bg-amber-50 border-amber-200 text-amber-900', `<b>${what} đang tắt, đây chỉ là bảng xem thử.</b> Chưa ghi gì vào phiếu lương. Kiểm số xong thì bật ở tab Cấu Hình Lương KPI.`) : !d.applies ? box('bg-amber-50 border-amber-200 text-amber-900', `Trừ lương theo KPI áp dụng từ tháng ${hrpKh(d.from.split('-').reverse().join('/'))}, nên kỳ này không trừ. Đây chỉ là bảng xem thử.`) : box('bg-blue-50 border-blue-200 text-blue-900', `Số liệu tính theo KPI và cấu hình lúc này. Bấm <b>Ghi Vào Kỳ Lương</b> để đưa vào phiếu lương${d.period.calculated ? ', các dòng Điều Chỉnh nhập tay được giữ nguyên' : ''}.`);
  document.getElementById('hrpKpiPanel').innerHTML = `<div class="space-y-3 text-xs"><div class="flex flex-wrap items-center gap-2"><button type="button" data-op="closeHrpKpiPanel" class="border border-gray-300 rounded px-3 py-1.5 font-bold bg-white hover:bg-gray-50">← Danh Sách Kỳ Lương</button><b class="text-sm">${d.month13 ? '🎁' : '🏆'} ${hrpKh(d.period.name)}${d.month13 ? '' : ', tính theo KPI'}</b><span>${HRP_STATUS_LABELS[d.period.status] || ''}</span></div>${note}
    ${d.month13 ? hrpKpiStats([['Được tính', `${d.rows.length} người`], ['Tổng tiền thưởng', fmtMoney(sum)], ['Không có thưởng', `${d.skipped.length} người`], ['Thưởng', 'Trước thuế TNCN']]) : hrpKpiStats([['Đã có KPI', `${have} người`], ['Bị trừ', `${d.rows.filter(r => r.amount > 0).length} người`], ['Tổng tiền trừ', fmtMoney(sum)], ['Chưa có KPI', `${missing} người`]])}
    ${!d.month13 && missing ? box('bg-amber-50 border-amber-200 text-amber-900', `⚠️ <b>${missing} người chưa có KPI tháng này</b> nên chưa trừ, trả đủ lương KPI. Hoàn tất phiếu KPI rồi tính lại nếu cần.`) : ''}
    ${!d.draft && !d.rows.length ? box('bg-gray-50 border-gray-200', 'Kỳ này không tính theo KPI.') : `<div class="flex flex-wrap gap-2"><input type="search" placeholder="Tìm mã, tên, phòng, siêu thị" aria-label="Tìm nhân viên" data-op-input="setHrpKpiFilter" data-arg0="q" data-arg-value="1" class="border border-gray-300 rounded px-2 py-1.5"><select aria-label="Lọc" data-op-change="setHrpKpiFilter" data-arg0="only" data-arg-value="1" class="border border-gray-300 rounded px-2 py-1.5 bg-white"><option value="">Tất cả</option>${d.month13 ? '' : '<option value="CUT">Bị trừ</option><option value="MISSING">Chưa có KPI</option>'}${grades.map(g => `<option value="${hrpKh(g)}">Loại ${hrpKh(g)}</option>`).join('')}</select></div><div id="hrpKpiRows">${hrpKpiRowsHtml()}</div>`}
    ${d.skipped.length ? `<details class="border rounded-lg p-3"><summary class="font-bold cursor-pointer">${d.skipped.length} người không có trong bảng, bấm để xem lý do</summary>${hrpKpiTable(['Mã NV', 'Nhân Viên', 'Lý Do'], d.skipped.slice(0, 300).map(r => [hrpKh(r.code), hrpKh(r.name), hrpKh(r.reason)]))}</details>` : ''}
    <div class="flex flex-wrap justify-end gap-2"><a href="/api/payroll/periods/${d.period.id}/kpi?format=xlsx" download class="border border-gray-300 rounded px-3 py-2 font-bold bg-white hover:bg-gray-50">📥 Xuất File</a>${canManage && d.draft && d.applies ? `<button type="button" data-op="writeHrpKpi" data-arg0="${d.period.id}" class="bg-emerald-600 text-white px-4 py-2 rounded font-bold hover:bg-emerald-700">✅ Ghi Vào Kỳ Lương</button>` : ''}</div></div>`;
}
async function writeHrpKpi(id) { if (await hrpCalculate(id)) closeHrpKpiPanel(); }

// ===== Phiếu của nhân viên =====
function hrpPayslipKpiBox(payslip) {
  const k = payslip.kpi, b = payslip.bonus13, cell = (l, v) => `<div class="border rounded p-2 text-xs"><span class="text-gray-600">${l}</span><b class="block text-sm">${v}</b></div>`, wrap = (cells) => `<div class="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-2">${cells.join('')}</div>`;
  if (b) return wrap([cell('KPI cả năm', `${hrpKpct(b.average)} ${hrpGradeChip(b.grade)}`), cell('Hệ số', `${String(b.factor).replace('.', ',')} tháng lương`), cell('Số tháng làm việc', `${b.months}/12`)]);
  if (!k) return '';
  return k.missing ? `<p class="rounded border p-2 text-xs bg-amber-50 border-amber-200 text-amber-900 mb-2">${hrpKh(k.missing)}, tháng này chưa trừ theo KPI.</p>` : wrap([cell('KPI tháng', `${hrpKpct(k.score)} ${hrpGradeChip(k.grade)}`), cell(`Lương KPI (${hrpKpct(k.share)} lương)`, fmtMoney(k.kpiSalary)), cell('Trừ theo KPI', k.amount ? `<span class="text-red-700">−${fmtMoney(k.amount)}</span>` : 'Không trừ')]);
}
