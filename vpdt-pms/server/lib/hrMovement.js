// lib/hrMovement.js — Ngày vào làm, ngày nghỉ việc của từng người cho Báo Cáo Nhân Sự và bảng công tháng (v33.22). THUẦN LOGIC.
// Hợp đồng ký tiếp nhưng nghỉ trước ngày bắt đầu (ngày chấm dứt trước ngày hiệu lực) thì bỏ qua.
// Ngày vào: "Ngày vào HCRC" trên hồ sơ; không có thì hợp đồng đầu tiên (không tính bản nháp); không có nữa thì Ngày bắt đầu của quy trình Onboarding.
// Ngày nghỉ: ngày làm việc cuối cùng ở Offboarding đã hoàn tất; không có thì ngày chấm dứt, hoặc ngày hết hạn, của hợp đồng.
// Thiếu ngày thì đưa vào danh sách thiếu, không suy từ ngày nhập hay ngày sửa hồ sơ. Nghỉ rồi vào lại là một lần vào làm mới (again).
const WORKED = new Set(['ACTIVE', 'ON_LEAVE', 'INACTIVE']);
const pad = (n) => String(n).padStart(2, '0');
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }; // Offboarding xong sớm: tới ngày làm cuối vẫn đang làm
const dayOf = (v) => { const s = String(v || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : ''; };
const uniq = (l) => [...new Set(l.filter(Boolean))].sort();
const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);
const group = (list, key) => list.reduce((m, x) => { const k = x[key]; if (k) m.set(k, [...(m.get(k) || []), x]); return m; }, new Map());
const vnToIso = (v) => { const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(v || ''); return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : ''; };

const nextDay = (d) => new Date(Date.parse(d) + 86400000).toISOString().slice(0, 10);
// Ngày hợp đồng thôi hiệu lực. Hết hạn: ngày nào tới trước giữa hạn trên hợp đồng và ngày bấm Hết Hạn (cùng cách với bảng lương).
function endDayOf(c) {
  if (c.status === 'TERMINATED') return dayOf(c.terminationDate);
  if (c.status !== 'EXPIRED') return '';
  return uniq([dayOf(c.endDate), vnToIso([...(c.history || [])].reverse().find(h => h?.action === 'EXPIRED')?.time)])[0] || '';
}
// Hợp đồng tự đóng do huỷ một quy trình Onboarding khác (mã được dùng lại cho người này): không phải của lần làm việc nào.
const closedByCancel = (c, profile) => c.hrProcessId && c.hrProcessId !== profile.processId && (c.history || []).some(h => String(h?.detail || '').startsWith('Tự đóng khi quy trình Onboarding'));

// → [{ join, leave, again, missing: '' | 'JOIN' | 'LEAVE' }], xếp theo thời gian. Lần có missing thì không tính vào quân số.
function staysOf(profile, contracts, offboardings, onboardings) {
  if (!WORKED.has(profile.status)) return [];
  const real = contracts.filter(c => c.status !== 'DRAFT' && !(c.terminationDate && dayOf(c.terminationDate) < dayOf(c.startDate)) && !closedByCancel(c, profile)), gone = profile.status === 'INACTIVE';
  const starts = uniq(real.map(c => dayOf(c.startDate))), hired = uniq(onboardings.map(h => dayOf(h.startDate))), left = uniq(offboardings.map(h => dayOf(h.lastWorkingDate))), ended = uniq(real.map(endDayOf));
  // Hợp đồng thôi hiệu lực mà không có Offboarding cũng là một lần nghỉ khi sau đó vào lại: chấm dứt rồi hơn một ngày sau mới có hợp đồng mới, hoặc có quy trình Onboarding mới. Ký nối tiếp thì không phải nghỉ.
  // Hợp đồng đã thay thế thì hiệu lực tới khi hợp đồng kế tiếp bắt đầu.
  const lasts = (c, d) => { if (c.status !== 'SUPERSEDED') return !endDayOf(c) || endDayOf(c) > d; const next = uniq(real.filter(x => x !== c).map(x => dayOf(x.startDate))).find(x => x >= dayOf(c.startDate)); return !next || next > nextDay(d); };
  const covered = (d) => real.some(c => dayOf(c.startDate) && dayOf(c.startDate) <= nextDay(d) && lasts(c, d));
  // Cùng một lần nghỉ mà Offboarding và hợp đồng ghi lệch ngày: lấy ngày của Offboarding.
  const back = uniq([...starts, ...hired, ...(profile.rehireHistory || []).map(r => dayOf(r.newStartDate))]), sameLeave = (d) => left.some(l => !back.some(x => x > (d < l ? d : l) && x <= (d < l ? l : d)));
  const cuts = uniq([...left, ...real.filter(c => { const d = endDayOf(c); return d && !covered(d) && !sameLeave(d) && (hired.some(h => h > d) || (c.status === 'TERMINATED' && starts.some(x => x > nextDay(d)))); }).map(endDayOf)]);
  const first = dayOf(profile.joinDateAtHcrc) || starts[0] || hired[0] || '';
  let joins = uniq([first, ...(profile.rehireHistory || []).map(r => dayOf(r.newStartDate))]);
  // Đã nghỉ mà sau đó có hợp đồng mới hoặc Onboarding mới, không qua nút Tái Tuyển: ngày đó là ngày vào lại.
  cuts.forEach((d, i) => { const next = cuts[i + 1] || '9999', again = uniq([...starts, ...hired]).find(x => x > d && x <= next); if (again && !joins.some(j => j >= d && j <= next)) joins = uniq([...joins, again]); });
  const stays = [], before = cuts.filter(d => !joins.length || d < joins[0]); // ngày vào đã ghi lại theo lần vào sau
  for (const d of before) { const join = starts.filter(x => x <= d && !stays.some(y => x <= y.leave)).at(0) || ''; stays.push({ join, leave: d, missing: join ? '' : 'JOIN' }); }
  const used = new Set(before);
  joins.forEach((join, i) => {
    const next = joins[i + 1] || '', last = !next;
    const pick = (list) => { const own = list.filter(d => d >= join && !used.has(d) && (!next || d <= next)); return own.filter(d => d !== next).at(-1) || own.at(-1) || ''; }; // vào lại đúng ngày làm cuối của lần trước
    const leave = pick(left) || (gone || !last ? pick(ended) : ''); if (leave) used.add(leave);
    stays.push({ join, leave, missing: !leave && (gone || !last) ? 'LEAVE' : '' });
  });
  if (!stays.length) stays.push({ join: '', leave: gone ? left.at(-1) || ended.at(-1) || '' : '', missing: 'JOIN' });
  else if (!gone && stays.at(-1).leave && stays.at(-1).leave < localToday()) stays.push({ join: '', leave: '', missing: 'JOIN' }); // đang làm lại nhưng không có ngày vào lại
  return stays.map((s, i) => ({ ...s, again: i > 0 }));
}

// Mã nhân viên của người nghỉ ghi trên quy trình Offboarding (v33.23). Quy trình cũ chưa có thì trống, lúc đó tra theo tài khoản.
const leaverCode = (h) => h?.offboardCode || h?.endPlan?.employeeCode || '';
// → [{ profile, stays }] cho mọi hồ sơ đã từng đi làm.
function movements(profiles, contracts, hrProcesses) {
  const byCode = group(contracts || [], 'employeeCode'), done = (hrProcesses || []).filter(h => h.status === 'COMPLETED' || h.status === 'IN_PROGRESS');
  const left = done.filter(h => h.processType === 'OFFBOARDING' && h.status === 'COMPLETED' && dayOf(h.lastWorkingDate)), coded = group(left.filter(leaverCode).map(h => ({ h, code: leaverCode(h) })), 'code'), off = group(left.filter(h => !leaverCode(h)), 'employeeUsername'), on = group(done.filter(h => h.processType === 'ONBOARDING'), 'employeeCode');
  // Tài khoản cũ của hồ sơ chỉ tính tới ngày đổi: sau đó có thể đã cấp cho người khác, và người đó không nhận lần nghỉ của chủ cũ.
// Nhiều người lần lượt dùng một tài khoản: lần nghỉ thuộc người trả tài khoản đó sớm nhất sau ngày nghỉ.
  const owner = new Map();
  for (const p of profiles || []) for (const r of p?.accountRelinkHistory || []) if (r.oldUsername !== p.username) for (const h of off.get(r.oldUsername) || []) { const at = vnToIso(r.relinkedAt) || '9999'; if (dayOf(h.lastWorkingDate) <= at && !(owner.get(h)?.at <= at)) owner.set(h, { p, at }); }
  const olds = new Map(); for (const [h, { p }] of owner) olds.set(p, [...(olds.get(p) || []), h]);
  const oldOf = (p) => olds.get(p) || [];
  return (profiles || []).filter(p => p?.employeeCode && WORKED.has(p.status)).map(profile => ({
    profile, stays: staysOf(profile, byCode.get(profile.employeeCode) || [], [...(coded.get(profile.employeeCode) || []).map(x => x.h), ...(off.get(profile.username) || []).filter(h => !owner.has(h)), ...oldOf(profile)], on.get(profile.employeeCode) || [])
  }));
}
// Người thiếu ngày, để Nhân Sự bổ sung. Người đã nghỉ mà thiếu cả hai ngày chỉ ghi một dòng.
const missingOf = (list) => list.flatMap(({ profile, stays }) => [...new Set(stays.map(s => s.missing).filter(Boolean))].map(kind => ({ employeeCode: profile.employeeCode, dept: profile.dept || '', status: profile.status, kind })));

// Ngày nghỉ gần nhất đã xảy ra: ngày làm việc cuối ở Offboarding hoàn tất, ngày chấm dứt hoặc hết hạn hợp đồng; lấy lần nghỉ muộn nhất. Cùng một lần nghỉ (hợp đồng bắt đầu trước ngày Offboarding) thì theo Offboarding. Trống khi không rõ (v33.24).
function lastLeaveDay(profile, contracts, hrProcesses) {
  const left = (hrProcesses || []).filter(h => h.processType === 'OFFBOARDING' && h.status === 'COMPLETED' && (leaverCode(h) ? leaverCode(h) === profile.employeeCode : h.employeeUsername && h.employeeUsername === profile.username)).map(h => dayOf(h.lastWorkingDate));
  const off = uniq(left).at(-1) || '', ended = (contracts || []).filter(c => c.employeeCode === profile.employeeCode && ['TERMINATED', 'EXPIRED'].includes(c.status) && !closedByCancel(c, profile) && !(off && dayOf(c.startDate) <= off)).map(endDayOf);
  return uniq([off, ...ended].filter(Boolean)).at(-1) || '';
}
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
  return (profiles || []).map(p => (!p || p.dept ? p : { ...p, dept: byName.get(p.username)?.dept || p.leftIdentity?.dept || byId.get(p.processId)?.employeeDept || null }));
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
  return /^\d[\d.,]*(đ|₫|vnd|vnđ|đồng)?$/.test(s) ? Number(s.replace(/[.,]\d{1,2}(?=\D*$)/, '').replace(/\D/g, '')) : null;
}
// Phụ lục lương là tăng, giảm hay không rõ. So số tiền trước; không đọc được số thì theo tên phụ lục.
function salaryDirection(a) {
  const from = moneyOf(a.oldValue), to = moneyOf(a.newValue);
  if (from !== null && to !== null) return to > from ? 'UP' : to < from ? 'DOWN' : 'SAME';
  const name = String(a.amendmentType || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\btang\b/.test(name) ? 'UP' : /\bgiam\b/.test(name) ? 'DOWN' : 'SAME';
}

// Số người phụ thuộc được giảm trừ trong tháng ("YYYY-MM"). Có Đến Tháng thì tính hết tháng đó; chỉ có Tháng Cắt thì thôi giảm trừ từ tháng cắt.
function dependentsIn(profile, month) {
  return (profile?.dependents || []).filter(d => (!d.deductionFromMonth || d.deductionFromMonth <= month) && (d.deductionToMonth ? month <= d.deductionToMonth : !d.deductionCutMonth || month < d.deductionCutMonth)).length;
}

module.exports = { closedByCancel, leaverCode, lastLeaveDay, dependentsIn, movements, staysOf, missingOf, isRenewal, withDept, classify, moneyOf, salaryDirection, inRange, dayOf, BLOCKS, UNKNOWN_DEPT };
