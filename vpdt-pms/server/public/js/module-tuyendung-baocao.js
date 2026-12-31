// public/js/module-tuyendung-baocao.js — v33.75: tab Báo Cáo của Quản Lý Ứng Viên, và phần nối ứng viên với Onboarding. Số liệu do routes/recruit.js tính.
const RCR_SRC = [['REFERRAL', 'Giới thiệu', '#257de0'], ['form', 'Tự điền thông tin', '#f47230'], ['cv', 'Tự gửi CV', '#00b894']], RCR_SRC_OLD = ['unknown', 'Không rõ', '#6b7280'];
const RCR_STEPS = [['hired', 'Đã tuyển (đã đến nhận việc)', 'Đã tuyển'], ['onboarding', 'Đã chuyển sang Onboarding', 'Onboarding'], ['probation', 'Đã ký hợp đồng thử việc', 'HĐ thử việc'], ['official', 'Đã ký hợp đồng chính thức', 'HĐ chính thức']];
const rcrNum = (n) => Number(n || 0).toLocaleString('vi-VN'), rcrSum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0), rcrPct = (n, all) => (all ? `${Math.round(n / all * 100)}%` : '0%');
// Nguồn không rõ (hồ sơ đã xoá trước bản 33.75) chỉ hiện khi có.
const rcrSources = (d) => (d.kinds.unknown ? [...RCR_SRC, RCR_SRC_OLD] : RCR_SRC);
// Mặc định: từ đầu tháng của hai tháng trước đến hôm nay.
function rcrRepRange() { if (rcr.rep) return rcr.rep; const to = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10), [y, m] = to.split('-').map(Number); return (rcr.rep = { from: new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 10), to, job: '' }); }
const rcrRepQuery = () => new URLSearchParams(rcrRepRange()).toString();
function setRcrReport(key, v) {
  const f = rcrRepRange(); if (key !== 'job' && !(v >= '2000-01-01')) return; f[key] = String(v ?? ''); clearTimeout(rcr.timer); // đang gõ dở năm thì chờ
  if (f.from > f.to) { rcrSay(false, 'Từ ngày phải trước hoặc bằng Đến ngày.'); return; } rcr.msg = null; rcr.timer = setTimeout(() => rcr?.tab === 'REPORT' && loadRcrTab(), key === 'job' ? 0 : 600);
}
function drawRcrReport() {
  const d = rcr.report, f = rcrRepRange(), src = rcrSources(d), all = d.total, self = all - d.kinds.REFERRAL, days = 'border border-gray-400 rounded px-2 py-1.5 bg-white font-normal';
  const tile = (t, n, s) => `<div class="border border-gray-200 rounded-lg bg-white p-3 min-w-0"><div class="text-sm text-gray-600">${t}</div><div class="text-2xl font-bold text-gray-900">${typeof n === 'number' ? rcrNum(n) : n}</div><div class="text-xs text-gray-600">${s}</div></div>`;
  const card = (t, s, h) => `<section class="bg-white border border-gray-200 rounded-lg p-4 min-w-0"><h3 class="font-bold text-base text-gray-900">${t}</h3>${s ? `<p class="text-sm text-gray-600 mb-2">${s}</p>` : ''}${h}</section>`, head = (t) => `<h3 class="font-bold text-base text-gray-900">${t}</h3>`;
  const table = (heads, rows, left) => `<div class="overflow-x-auto mt-2"><table class="w-full border-collapse"><thead><tr class="bg-gray-50">${heads.map((t, i) => `<th class="p-2 border-b-2 border-gray-300 ${i < left ? 'text-left' : 'text-right'}">${t}</th>`).join('')}</tr></thead><tbody>${rows.map(({ cells, bold }) => `<tr class="${bold ? 'font-bold bg-gray-50' : ''}">${cells.map((v, i) => `<td class="p-2 border-b border-gray-200 ${i < left ? '' : 'text-right'}">${typeof v === 'number' ? rcrNum(v) : v === null ? '—' : rcrH(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const jobText = [d.jobs.open ? `${d.jobs.open} đang tuyển` : '', d.jobs.expired ? `${d.jobs.expired} hết hạn nộp` : ''].filter(Boolean).join(', ') || 'Đăng trong kỳ', formText = `${d.forms.open} đang mở${d.forms.draft ? `, ${d.forms.draft} bản nháp` : ''}`;
  const hired = rcrSum(d.steps.hired), line = (o) => [...src.map(([k]) => o[k]), rcrSum(o)];
  rcrEl('rcrBody').innerHTML = `<div id="rcrMsg">${rcrMsgHTML()}</div><div class="space-y-3 text-sm">
  <div class="flex flex-wrap items-end gap-2 bg-white border border-gray-200 rounded-lg p-3"><label class="font-semibold">Từ ngày<br><input type="date" value="${f.from}" data-op-change="setRcrReport" data-arg0="from" data-arg-value="1" class="${days}"></label><label class="font-semibold">Đến ngày<br><input type="date" value="${f.to}" data-op-change="setRcrReport" data-arg0="to" data-arg-value="1" class="${days}"></label><label class="font-semibold min-w-0">Tin tuyển dụng<br><select data-op-change="setRcrReport" data-arg0="job" data-arg-value="1" class="${days} max-w-full"><option value="">Tất cả tin</option>${d.jobList.map(j => `<option value="${j.id}" ${String(j.id) === f.job ? 'selected' : ''}>${rcrH(j.title)}</option>`).join('')}<option value="NONE" ${f.job === 'NONE' ? 'selected' : ''}>Form không gắn tin</option></select></label><div class="ml-auto flex gap-2"><button type="button" data-op="exportRcrReport" class="${RCR_BTN}">Xuất Excel</button><button type="button" data-op="loadRcrTab" class="${RCR_BTN}">Làm Mới</button></div></div>
  ${d.capped ? '<p class="rounded border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2">Khoảng ngày này có quá nhiều hồ sơ nên số liệu chưa đủ. Vui lòng chọn khoảng ngắn hơn.</p>' : ''}
  ${head('Đăng tin và nhu cầu')}<div class="grid grid-cols-2 md:grid-cols-4 gap-2">${tile('Tin đăng nội bộ', d.jobs.posted, jobText)}${tile('Form tuyển dụng đã tạo', d.forms.made, formText)}${tile('Số người cần tuyển', d.jobs.slots, 'Cộng từ các tin trong bảng cuối trang')}${tile('Còn thiếu', d.jobs.need, 'Tin chưa đóng, trừ người đã tuyển tới nay')}</div>
  ${head('Nguồn hồ sơ')}<div class="grid grid-cols-2 md:grid-cols-5 gap-2">${tile('Tổng ứng viên', all, `${rcrNum(d.fresh)} hồ sơ chưa xử lý`)}${tile('Được giới thiệu', d.kinds.REFERRAL, `${rcrPct(d.kinds.REFERRAL, all)} tổng hồ sơ`)}${tile('Tự nộp hồ sơ', self, `${rcrPct(self, all)} tổng hồ sơ`)}${tile('↳ Tự điền thông tin', d.kinds.form, 'Khai trực tiếp trên form')}${tile('↳ Tự gửi CV', d.kinds.cv, d.kinds.unknown ? `Gửi file CV. Có ${rcrNum(d.kinds.unknown)} hồ sơ đã xoá không rõ cách nộp` : 'Gửi file CV')}</div>
  ${head('Xoá hồ sơ theo yêu cầu ứng viên')}<div class="grid grid-cols-2 md:grid-cols-4 gap-2">${tile('Yêu cầu xoá', d.erase.asked, d.erase.rejected ? `Trong đó ${rcrNum(d.erase.rejected)} yêu cầu bị từ chối` : 'Ứng viên gửi trong kỳ')}${tile('Đã xoá', d.erase.done, `Hồ sơ đã xoá vẫn tính trong tổng ${rcrNum(all)}`)}${tile('Đang chờ xử lý', d.erase.waiting, d.erase.late ? `${rcrNum(d.erase.waiting - d.erase.late)} còn trong hạn` : 'Còn trong hạn')}${tile('Quá hạn xử lý', d.erase.late, `Hạn xử lý ${d.eraseDays} ngày`)}</div>
  ${card('Từ tuyển được đến ký hợp đồng', 'Tính trên số ứng viên gửi hồ sơ trong kỳ và đã đến nhận việc', RCR_STEPS.map(([k, t]) => { const n = rcrSum(d.steps[k]), w = hired ? n / hired * 100 : 0; return `<div class="flex flex-wrap items-center gap-x-3 py-1.5"><span class="w-full sm:w-64 font-semibold text-gray-800">${t}</span><svg class="flex-1 min-w-0" height="20" width="100%" aria-hidden="true"><rect width="100%" height="20" rx="4" fill="#eef2f7"/><rect width="${w}%" height="20" rx="4" fill="#257de0"/></svg><b class="w-10 text-right text-gray-900">${rcrNum(n)}</b><span class="w-12 text-right text-gray-600">${rcrPct(n, hired)}</span></div>`; }).join('') + (d.earlyOnboarding ? `<p class="mt-2 text-gray-700">Có ${rcrNum(d.earlyOnboarding)} ứng viên đã tạo Onboarding nhưng trạng thái chưa phải "Đã đến nhận việc" nên chưa tính ở đây.</p>` : ''))}
  <div class="grid gap-3 lg:grid-cols-2">${card('Ứng viên theo tháng', 'Số hồ sơ nhận được, chia theo nguồn', rcrMonthChart(d, src))}${card('Kết quả xử lý theo nguồn', '', table(['Trạng thái', ...src.map(x => x[1]), 'Tổng'], [...Object.entries(RCR_STATUS).map(([k, v]) => ({ cells: [v[0], ...line(d.status[k])] })), { cells: ['Tổng', ...line(d.kinds)], bold: 1 }, ...RCR_STEPS.slice(1).map(([k, t]) => ({ cells: [t, ...line(d.steps[k])] }))], 1))}</div>
  ${card('Theo từng tin tuyển dụng', '', d.table.length ? table(rcrJobHeads(src), rcrJobRows(d, src), 2) : '<p class="py-4 text-gray-600">Không có tin hay hồ sơ nào trong khoảng ngày này.</p>')}</div>`;
}
const rcrJobHeads = (src) => ['Tin tuyển dụng', 'Tình trạng', 'Cần', ...src.map(x => x[1]), 'Tổng', ...RCR_STEPS.map(x => x[2]), 'Còn thiếu'];
function rcrJobRows(d, src) {
  const cols = ['slots', ...src.map(x => x[0]), 'total', ...RCR_STEPS.map(x => x[0]), 'need'];
  return [...d.table.map(r => ({ cells: [r.title, r.state, ...cols.map(k => r[k])] })), { cells: ['Tổng', '', ...cols.map(k => d.table.reduce((n, r) => n + (r[k] || 0), 0))], bold: 1 }];
}
// Cột chồng theo tháng, nhiều nhất 12 tháng gần nhất; số của từng phần đọc ở chú thích khi trỏ chuột và ở bảng Excel.
function rcrMonthChart(d, src) {
  const M = d.months.slice(-12); if (!M.length) return '<p class="py-4 text-gray-600">Chưa có hồ sơ nào.</p>';
  const W = 520, H = 250, L = 38, B = 28, tot = M.map(m => src.reduce((n, [k]) => n + m[k], 0)), max = Math.max(...tot), step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find(s => s * 4 >= max) || Math.ceil(max / 4), top = step * Math.max(1, Math.ceil(max / step)), k = (H - B - 24) / top, slot = (W - L) / M.length, bw = Math.min(44, slot * 0.6);
  let s = ''; for (let v = 0; v <= top; v += step) { const y = H - B - v * k; s += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="#e5e7eb"/><text x="${L - 6}" y="${y + 4}" font-size="11" fill="#4b5563" text-anchor="end">${v}</text>`; }
  M.forEach((m, i) => {
    const x = L + slot * (i + 0.5) - bw / 2, name = `${m.month.slice(5)}/${m.month.slice(0, 4)}`; let y = H - B;
    for (const [key, label, color] of src) { const h = m[key] * k; if (!h) continue; s += `<rect x="${x}" y="${y - h}" width="${bw}" height="${Math.max(1, h - 2)}" rx="2" fill="${color}"><title>${name}, ${label}: ${m[key]}</title></rect>`; if (M.length <= 4 && h >= 14) s += `<text x="${x + bw + 6}" y="${y - h / 2 + 4}" font-size="12" fill="#374151">${m[key]}</text>`; y -= h; }
    if (tot[i]) s += `<text x="${x + bw / 2}" y="${y - 5}" font-size="12" font-weight="700" fill="#111827" text-anchor="middle">${tot[i]}</text>`; s += `<text x="${x + bw / 2}" y="${H - 8}" font-size="${M.length > 8 ? 10 : 12}" fill="#374151" text-anchor="middle">${M.length > 8 ? name.replace('/20', '/') : name}</text>`;
  });
  return `<div class="flex flex-wrap gap-x-4 gap-y-1 text-gray-700">${src.map(([, n, c]) => `<span class="flex items-center gap-1.5"><svg width="12" height="12" aria-hidden="true"><rect width="12" height="12" rx="3" fill="${c}"/></svg>${n}</span>`).join('')}</div><svg viewBox="0 0 ${W} ${H}" class="w-full mt-2" role="img" aria-label="Ứng viên theo tháng: ${M.map((m, i) => `${m.month} có ${tot[i]}`).join(', ')}">${s}</svg>${d.months.length > 12 ? '<p class="text-gray-600">Đang hiện 12 tháng gần nhất.</p>' : ''}`;
}
function exportRcrReport() {
  const d = rcr.report, f = d.query, src = rcrSources(d), job = f.job === 'NONE' ? 'Form không gắn tin' : f.job ? d.jobList.find(j => String(j.id) === f.job)?.title || f.job : 'Tất cả tin';
  const sheet = (sheetName, heads, rows) => ({ sheetName, columns: heads.map((header, i) => ({ header, key: `c${i}`, width: i ? 16 : 34 })), rows: rows.map(r => Object.fromEntries(r.map((v, i) => [`c${i}`, v ?? '']))) });
  const line = (o) => [...src.map(([k]) => o[k]), rcrSum(o)], names = src.map(x => x[1]);
  return downloadMultiSheetXlsxFromServer(`Bao_cao_tuyen_dung_${f.from}_${f.to}.xlsx`, [
    sheet('Tổng hợp', ['Chỉ tiêu', 'Giá trị'], [['Từ ngày', rcrDay(f.from)], ['Đến ngày', rcrDay(f.to)], ['Tin tuyển dụng', job], ['Tin đăng nội bộ', d.jobs.posted], ['Form tuyển dụng đã tạo', d.forms.made], ['Số người cần tuyển', d.jobs.slots], ['Còn thiếu', d.jobs.need], ['Tổng ứng viên', d.total], ['Hồ sơ chưa xử lý', d.fresh], ...src.map(([k, n]) => [n, d.kinds[k]]), ['Yêu cầu xoá hồ sơ', d.erase.asked], ['Đã xoá', d.erase.done], ['Từ chối xoá', d.erase.rejected], ['Đang chờ xoá', d.erase.waiting], ['Quá hạn xử lý', d.erase.late], ...RCR_STEPS.map(([k, t]) => [t, rcrSum(d.steps[k])])]),
    sheet('Theo tin', rcrJobHeads(src), rcrJobRows(d, src).map(r => r.cells)),
    sheet('Theo nguồn', ['Trạng thái', ...names, 'Tổng'], [...Object.entries(RCR_STATUS).map(([k, v]) => [v[0], ...line(d.status[k])]), ['Tổng', ...line(d.kinds)], ...RCR_STEPS.slice(1).map(([k, t]) => [t, ...line(d.steps[k])])]),
    sheet('Theo tháng', ['Tháng', ...names, 'Tổng'], d.months.map(m => [`${m.month.slice(5)}/${m.month.slice(0, 4)}`, ...src.map(([k]) => m[k]), src.reduce((n, [k]) => n + m[k], 0)]))
  ]);
}

// ===== Nối ứng viên với Onboarding =====
async function loadRcrOnboarding() {
  const me = rcr; try { const d = await rcrApi('/onboarding'); if (rcr !== me || !d.links || !d.suggest) return; me.onb = d; } catch { return; } // lỗi thì chỉ thiếu dòng trạng thái Onboarding
  if (me.tab === 'REF' && !rcrEl('rcrReferralErase')?.innerHTML) renderRecruitmentManage(); else if (me.tab === 'APP' && me.apps && me.open && !rcrEl('rcrEraseBox')?.innerHTML) drawRcrDetail();
}
// Dòng Onboarding của một ứng viên: đã chuyển, có thể ghép, hoặc nút chuyển. button = false: chỗ gọi đã có nút chuyển riêng.
function rcrOnboardHTML(source, id, hired, button = true) {
  const o = rcr?.onb, key = `${source}:${id}`, l = o?.links[key], g = o?.suggest[key]; if (!o) return '';
  if (l) return `<div class="mt-1 text-xs text-green-800 font-semibold">Đã chuyển Onboarding (${rcrH(l.employeeCode)})${l.probation === null ? '' : `<br>Đã ký HĐ thử việc${l.probation ? `, hiệu lực ${rcrDay(l.probation)}` : ''}`}${l.official === null ? '' : `<br>Đã ký HĐ chính thức${l.official ? `, hiệu lực ${rcrDay(l.official)}` : ''}`}${o.can ? `<br><button type="button" data-op="unlinkRcrOnboarding" data-arg0="${l.processId}" class="underline font-normal text-gray-700">Bỏ ghép</button>` : ''}</div>`;
  if (!o.can || !hired) return '';
  return `${g ? `<div class="mt-1 text-xs text-gray-800 border border-amber-300 bg-amber-50 rounded p-1.5">Có Onboarding ${rcrH(g.employeeCode)}, ${rcrH(g.name)}, cùng số điện thoại.<br><button type="button" data-op="linkRcrOnboarding" data-arg0="${source}" data-arg1="${id}" class="underline font-bold text-teal-800">Ghép với ứng viên này</button></div>` : ''}${button ? `<button type="button" data-op="rcrReferralToOnboarding" data-arg0="${id}" class="mt-1 block mx-auto bg-teal-700 hover:bg-teal-800 text-white rounded px-2 py-1 text-xs font-bold whitespace-nowrap">Chuyển Sang Onboarding</button>` : ''}`;
}
async function linkRcrOnboarding(source, id) {
  const g = rcr.onb?.suggest[`${source}:${id}`]; if (!g || !confirm(`Ghép ứng viên này với Onboarding ${g.employeeCode}, ${g.name}${g.startDate ? `, vào làm ${rcrDay(g.startDate)}` : ''}?`)) return;
  try { await rcrApi('/onboarding/link', 'POST', { source, id, processId: g.processId }); } catch (err) { alert(`⛔ ${err.message}`); } return loadRcrOnboarding();
}
async function unlinkRcrOnboarding(processId) {
  if (!confirm('Bỏ ghép ứng viên với Onboarding này? Quy trình Onboarding vẫn giữ nguyên.')) return;
  try { await rcrApi('/onboarding/unlink', 'POST', { processId }); } catch (err) { alert(`⛔ ${err.message}`); } return loadRcrOnboarding();
}
// Mở form Onboarding và điền sẵn. fields: id ô nhập -> giá trị; from: ứng viên để liên kết.
async function rcrOpenOnboarding(from, fields, extra) {
  await switchTab('hrLifecycle'); if (typeof showHrCreateForm !== 'function') return; setHrLifecycleView('LIST'); if (rcrEl('btnHrpCreateOnboarding')?.classList.contains('hidden')) return alert('Bạn chưa có quyền tạo Onboarding. Vui lòng nhờ Nhân Sự tạo từ hồ sơ này.');
  await showHrCreateForm('ONBOARDING'); resetHrpOnboardingForm(); for (const [k, x] of Object.entries(fields)) if (x && rcrEl(k)) rcrEl(k).value = x;
  if (extra) rcrEl('hrpOnbExtraPanel')?.classList.remove('hidden'); setHrpOnbCandidate(from); rcrEl('hrpOnbCandidate').scrollIntoView({ block: 'center' });
}
function rcrReferralToOnboarding(id) {
  const r = (DB.recruitmentReferrals || []).find(x => x.id === id); if (!r) return;
  return rcrOpenOnboarding({ source: 'REFERRAL', id, name: r.candidateName, phone: r.candidatePhone, note: `tin ${r.jobTitle}, được giới thiệu` }, { hrpOnbFullName: r.candidateName, hrpOnbPhone: r.candidatePhone, hrpOnbEmail: r.candidateEmail, hrpOnbNote: `Ứng viên được giới thiệu, vị trí ${r.jobTitle}` });
}
