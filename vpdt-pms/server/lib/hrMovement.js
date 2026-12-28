// lib/hrMovement.js — Ngày vào làm, ngày nghỉ việc của từng người cho Báo Cáo Nhân Sự và bảng công tháng (v33.22). THUẦN LOGIC.
// Hợp đồng ký tiếp nhưng nghỉ trước ngày bắt đầu (ngày chấm dứt trước ngày hiệu lực) thì bỏ qua.
// Ngày vào: "Ngày vào HCRC" trên hồ sơ; không có thì hợp đồng đầu tiên (không tính bản nháp); không có nữa thì Ngày bắt đầu của quy trình Onboarding.
// Ngày nghỉ: ngày làm việc cuối cùng ở Offboarding đã hoàn tất; không có thì ngày chấm dứt (hoặc hết hạn) hợp đồng.
// Thiếu ngày thì đưa vào danh sách thiếu, không suy từ ngày nhập hay ngày sửa hồ sơ. Nghỉ rồi vào lại là một lần vào làm mới (again).
const WORKED = new Set(['ACTIVE', 'ON_LEAVE', 'INACTIVE']);
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (v) => { const s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };
const uniq = (l) => [...new Set(l.filter(Boolean))].sort();
const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);
const group = (list, key) => list.reduce((m, x) => { const k = x[key]; if (k) m.set(k, [...(m.get(k) || []), x]); return m; }, new Map());
const vnToIso = (v) => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v || ''); return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : ''; };

// → [{ join, leave, again, missing: '' | 'JOIN' | 'LEAVE' }], xếp theo thời gian. Lần có missing thì không tính vào quân số.
function staysOf(profile, contracts, offboardings, onboardings) {
  if (!WORKED.has(profile.status)) return [];
  const real = contracts.filter(c => c.status !== 'DRAFT' && !(c.terminationDate && dayOf(c.terminationDate) < dayOf(c.startDate))), starts = uniq(real.map(c => dayOf(c.startDate))), gone = profile.status === 'INACTIVE';
  const left = uniq(offboardings.map(h => dayOf(h.lastWorkingDate))), ended = uniq(real.map(c => (c.status === 'TERMINATED' ? dayOf(c.terminationDate) : c.status === 'EXPIRED' ? dayOf(c.endDate) : '')));
  const first = dayOf(profile.joinDateAtHcrc) || starts[0] || uniq(onboardings.map(h => dayOf(h.startDate)))[0] || '';
  let joins = uniq([first, ...(profile.rehireHistory || []).map(r => dayOf(r.newStartDate))]);
  // Đã nghỉ mà sau đó có hợp đồng mới, không qua nút Tái Tuyển: ngày hợp đồng là ngày vào lại.
  left.forEach((d, i) => { const next = left[i + 1] || '9999', back = starts.find(s => s > d && s <= next); if (back && !joins.some(j => j > d && j <= next)) joins = uniq([...joins, back]); });
  const stays = [], before = left.filter(d => !joins.length || d < joins[0]); // ngày vào đã ghi lại theo lần vào sau
  for (const d of before) { const join = starts.filter(s => s <= d && !stays.some(x => s <= x.leave)).at(0) || ''; stays.push({ join, leave: d, missing: join ? '' : 'JOIN' }); }
  joins.forEach((join, i) => {
    const next = joins[i + 1] || '', within = (d) => d >= join && (!next || d < next), last = !next;
    let leave = left.filter(within).at(-1) || '';
    if (!leave && (gone || !last)) leave = ended.filter(within).at(-1) || '';
    stays.push({ join, leave, missing: !leave && (gone || !last) ? 'LEAVE' : '' });
  });
  if (!stays.length) stays.push({ join: '', leave: gone ? left.at(-1) || ended.at(-1) || '' : '', missing: 'JOIN' });
  else if (!gone && stays.at(-1).leave) stays.push({ join: '', leave: '', missing: 'JOIN' }); // đang làm lại nhưng không có ngày vào lại
  return stays.map((s, i) => ({ ...s, again: i > 0 }));
}

// → [{ profile, stays }] cho mọi hồ sơ đã từng đi làm.
function movements(profiles, contracts, hrProcesses) {
  const byCode = group(contracts || [], 'employeeCode'), done = (hrProcesses || []).filter(h => h.status === 'COMPLETED' || h.status === 'IN_PROGRESS');
  const off = group(done.filter(h => h.processType === 'OFFBOARDING' && h.status === 'COMPLETED' && dayOf(h.lastWorkingDate)), 'employeeUsername'), on = group(done.filter(h => h.processType === 'ONBOARDING'), 'employeeCode');
  return (profiles || []).filter(p => p?.employeeCode && WORKED.has(p.status)).map(profile => {
    // Tài khoản cũ của hồ sơ chỉ tính tới ngày đổi: sau đó có thể đã cấp cho người khác.
    const old = (profile.accountRelinkHistory || []).flatMap(r => (off.get(r.oldUsername) || []).filter(h => r.oldUsername !== profile.username && dayOf(h.lastWorkingDate) <= (vnToIso(r.relinkedAt) || '9999')));
    return { profile, stays: staysOf(profile, byCode.get(profile.employeeCode) || [], [...(off.get(profile.username) || []), ...old], on.get(profile.employeeCode) || []) };
  });
}
// Người thiếu ngày, để Nhân Sự bổ sung. Người đã nghỉ mà thiếu cả hai ngày chỉ ghi một dòng.
const missingOf = (list) => list.flatMap(({ profile, stays }) => [...new Set(stays.map(s => s.missing).filter(Boolean))].map(kind => ({ employeeCode: profile.employeeCode, dept: profile.dept || '', status: profile.status, kind })));

// Hợp đồng ký tiếp: trong cùng lần làm việc đã có hợp đồng trước đó, hoặc Nhân Sự khai từ lần gia hạn thứ 2.
function isRenewal(contract, own, stays) {
  if (!(Number(contract.renewalIndex) > 0)) return false;
  if (Number(contract.renewalIndex) > 1) return true;
  const start = dayOf(contract.startDate), since = stays.filter(s => s.again && s.join && s.join <= start).at(-1)?.join || '';
  return own.some(c => c !== contract && c.status !== 'DRAFT' && dayOf(c.startDate) && dayOf(c.startDate) < start && dayOf(c.startDate) >= since);
}

// Đơn vị: hồ sơ chưa gán vị trí thì lấy theo tài khoản, rồi theo quy trình Onboarding.
function withDept(profiles, users, hrProcesses) {
  const byName = new Map((users || []).map(u => [u.username, u])), byId = new Map((hrProcesses || []).map(h => [h.id, h]));
  return (profiles || []).map(p => (!p || p.dept ? p : { ...p, dept: byName.get(p.username)?.dept || byId.get(p.processId)?.employeeDept || null }));
}

// Khối: HO, STCH (siêu thị, cửa hàng), WH (kho), NONE (chưa có đơn vị). Siêu thị chưa khai loại vẫn là siêu thị vì có trong Danh Mục Siêu Thị.
const BLOCKS = { HO: 'Văn Phòng', STCH: 'Siêu Thị/Cửa Hàng', WH: 'Kho', NONE: 'Chưa rõ' };
const UNKNOWN_DEPT = '(Chưa rõ)';
function classify(dept, storeTypes, stores) {
  if (!dept || dept === UNKNOWN_DEPT) return 'NONE';
  const own = Object.prototype.hasOwnProperty.call(storeTypes || {}, dept);
  if (own && storeTypes[dept] === 'WH') return 'WH';
  return own || (stores || []).some(s => (typeof s === 'string' ? s : s?.name) === dept) ? 'STCH' : 'HO';
}

// Tiền ghi trên phụ lục: "12.000.000", "12000000 đ", "10,5 triệu", "12tr". Không đọc được thì null.
function moneyOf(v) {
  const s = String(v ?? '').trim().toLowerCase().replace(/\s+/g, ''), short = /^(\d+(?:[.,]\d+)?)(tr|triệu)$/.exec(s);
  if (short) return Number(short[1].replace(',', '.')) * 1e6;
  return /^\d[\d.,]*(đ|₫|vnd|vnđ|đồng)?$/.test(s) ? Number(s.replace(/\D/g, '')) : null;
}
// Phụ lục lương là tăng, giảm hay không rõ. So số tiền trước; không đọc được số thì theo tên phụ lục.
function salaryDirection(a) {
  const from = moneyOf(a.oldValue), to = moneyOf(a.newValue);
  if (from !== null && to !== null) return to > from ? 'UP' : to < from ? 'DOWN' : 'SAME';
  const name = String(a.amendmentType || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\btang\b/.test(name) ? 'UP' : /\bgiam\b/.test(name) ? 'DOWN' : 'SAME';
}

module.exports = { movements, staysOf, missingOf, isRenewal, withDept, classify, moneyOf, salaryDirection, inRange, dayOf, BLOCKS, UNKNOWN_DEPT };
