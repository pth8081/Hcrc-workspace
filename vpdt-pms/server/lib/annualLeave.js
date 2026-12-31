// lib/annualLeave.js — Phép năm: cộng dần từng tháng, phép năm trước chuyển sang có hạn, phép cộng thêm (thâm niên) và quy định phép. THUẦN LOGIC.
// Quỹ phép (leaveBalances): { totalDays: phép cả năm gồm thâm niên tự tính, usedDays: đã duyệt, extraDays: Nhân Sự cộng thêm, carryDays: năm trước chuyển sang,
// baseDays: phép cơ bản một năm lúc tạo quỹ (quỹ cũ không có: 12) }.
const { HttpError } = require('./httpErrors');
const attendance = require('./attendance');

const CONFIG_KEY = 'leavePolicy';
const DEFAULT_POLICY = { baseDays: 12, accrual: 'MONTHLY', seniorityYears: 5, carryOver: true, carryUntilMonth: 3, carryMax: null, joinMonth: 'FULL', storeDays: 'ROSTER', storeWeekend: 'ALLOW', storeWeekendOther: [] };
// Siêu thị (v33.15), áp dụng cho phép năm, nghỉ bù, không lương. storeDays: ROSTER = tính theo ngày có ca (kể cả thứ 7, chủ nhật), WEEKDAY = thứ 2 – thứ 6 như trước.
// storeWeekend: cho phép hay chặn nghỉ vào thứ 7, chủ nhật có ca; storeWeekendOther: các siêu thị áp dụng ngược lại.
// Số phép 2026 trên phần mềm chưa phải số thật (chưa ai trừ): không tự chuyển sang 2027, Nhân Sự up bằng file. Từ 2028 tự chuyển.
const FIRST_AUTO_CARRY_YEAR = 2028;
const round1 = (n) => Math.round((n + Number.EPSILON) * 10000) / 10000;
const pad = (n) => String(n).padStart(2, '0');
const monthEnd = (year, month) => `${year}-${pad(month)}-${pad(new Date(year, month, 0).getDate())}`;

function resolvePolicy(saved) { return { ...DEFAULT_POLICY, ...(saved || {}) }; }
function cleanPolicy(body, actor) {
  const num = (v, label, min, max, whole) => { const n = Number(v); if (v === '' || v === null || v === undefined || !Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) throw new HttpError(400, `${label} phải là số${whole ? ' nguyên' : ''} từ ${min} đến ${max}`); return n; };
  if (!['MONTHLY', 'YEARLY'].includes(body?.accrual)) throw new HttpError(400, 'Chọn cách tính phép được đăng ký');
  if (body.joinMonth !== undefined && !['FULL', 'HALF', 'NONE'].includes(body.joinMonth)) throw new HttpError(400, 'Chọn cách tính tháng vào làm');
  if (body.storeDays !== undefined && !['ROSTER', 'WEEKDAY'].includes(body.storeDays)) throw new HttpError(400, 'Chọn cách tính ngày nghỉ của siêu thị');
  if (body.storeWeekend !== undefined && !['ALLOW', 'BLOCK'].includes(body.storeWeekend)) throw new HttpError(400, 'Chọn cho phép hoặc chặn nghỉ thứ 7, chủ nhật');
  const other = body.storeWeekendOther ?? []; if (!Array.isArray(other) || other.length > 300 || other.some(x => typeof x !== 'string')) throw new HttpError(400, 'Danh sách siêu thị không hợp lệ');
  const carryMax = body.carryMax === '' || body.carryMax === null || body.carryMax === undefined ? null : num(body.carryMax, 'Số ngày chuyển tối đa', 0, 60);
  return {
    baseDays: num(body.baseDays, 'Phép năm cơ bản', 1, 60), accrual: body.accrual, seniorityYears: num(body.seniorityYears, 'Số năm để cộng 1 ngày thâm niên (0 = không cộng)', 0, 50, true),
    carryOver: body.carryOver === true || body.carryOver === 'true', carryUntilMonth: num(body.carryUntilMonth, 'Tháng hết hạn phép năm trước', 1, 12, true), carryMax, joinMonth: body.joinMonth || DEFAULT_POLICY.joinMonth, storeDays: body.storeDays || DEFAULT_POLICY.storeDays, storeWeekend: body.storeWeekend || DEFAULT_POLICY.storeWeekend, storeWeekendOther: [...new Set(other.map(x => x.trim()).filter(Boolean))], updatedBy: actor, updatedAt: attendance.nowVN()
  };
}

// Siêu thị này có chặn nghỉ thứ 7, chủ nhật không.
const blocksWeekend = (policy, store) => (policy.storeWeekend === 'BLOCK') !== (policy.storeWeekendOther || []).includes(store);

// Phép cộng từ đơn làm thêm, ca ngày lễ (lib/leaveCredit.js).
const otDaysOf = (balance) => Object.values(balance?.otCredits || {}).reduce((s, n) => s + (Number(n) || 0), 0);
// Các phần của một quỹ phép. Thâm niên = phần vượt phép cơ bản.
function partsOf(balance, policy) {
  const full = Number(balance.baseDays) || DEFAULT_POLICY.baseDays, total = Number(balance.totalDays) || 0, base = Math.min(total, full);
  return { full, base, senior: round1(total - base), extra: round1((Number(balance.extraDays) || 0) + otDaysOf(balance)), carry: policy.carryOver ? Number(balance.carryDays) || 0 : 0 };
}
// Phép cơ bản cộng dần đến hết tháng: đủ vào tháng 12, lùi mỗi tháng 1/12. Người vào giữa năm bắt đầu từ tháng vào làm.
const accruedAt = (p, month, policy) => (policy.accrual === 'YEARLY' ? p.base : Math.max(0, p.base - ((12 - month) * p.full) / 12));

// Số ngày phép của một đơn theo từng tháng (1..12). Ngày sang năm sau tính vào tháng 12, đúng cách trừ quỹ theo năm của Từ Ngày.
function monthsOf(leave, publicHolidays) {
  const year = Number(leave.fromDate.slice(0, 4)), days = new Array(13).fill(0), first = Number(leave.fromDate.slice(5, 7));
  const sat = new Map((leave.saturdayDays || []).map((d, i) => [d, Number(leave.saturdayCredits?.[i]) || 1]));
  let sum = 0;
  for (const d of attendance.listDatesInRange(leave.fromDate, leave.toDate || leave.fromDate)) {
    const n = attendance.isHolidayDate(d, publicHolidays) || leave.offDays?.includes(d) ? 0 : attendance.isWeekendDate(d) ? sat.get(d) || 0 : 1;
    days[Number(d.slice(0, 4)) === year ? Number(d.slice(5, 7)) : 12] += n; sum += n;
  }
  days[first] += (Number(leave.daysCount) || 0) - sum; // ngày lễ khai sau khi nộp đơn: vẫn theo số ngày đã chốt trên đơn
  return days;
}
const yearLeaves = (leaves, code, year) => (leaves || []).filter(l => l.leaveType === 'ANNUAL' && l.employeeCode === code && ['PENDING', 'APPROVED'].includes(l.status) && Number(String(l.fromDate).slice(0, 4)) === year);

const priorOf = (balance) => Number(balance?.priorUsed) || 0;
// used[m]: đã dùng (duyệt + chờ duyệt) cộng dồn đến hết tháng m.
function usage(balance, leaves, publicHolidays) {
  const perMonth = new Array(13).fill(0); let approved = 0, pending = 0;
  for (const l of yearLeaves(leaves, balance.employeeCode, balance.year)) {
    if (l.status === 'APPROVED') approved += Number(l.daysCount) || 0; else pending += Number(l.daysCount) || 0;
    monthsOf(l, publicHolidays).forEach((n, m) => { perMonth[m] += n; });
  }
  // priorUsed (v33.47): ngày đã nghỉ trước khi dùng phần mềm, Nhân Sự khai bằng file. Tính vào đầu năm nên dùng phép năm trước trước.
  const prior = priorOf(balance), taken = Math.max(Number(balance.usedDays) || 0, approved) + prior;
  perMonth[1] += taken - approved; // đã trừ mà không còn đơn trên hệ thống
  const used = []; perMonth.reduce((s, n, m) => (used[m] = s + n), 0);
  return { used, taken: round1(taken), pending: round1(pending) };
}
// Đăng ký gối một tháng: hôm nay tháng 3 thì dùng được phép cộng dần đến hết tháng 4, chưa dùng được phép từ tháng 5. Trả tháng cuối (0..12) trong năm của quỹ; không có hôm nay thì không giới hạn.
const lastOpenMonth = (year, today) => (today ? Math.max(0, Math.min(12, (Number(today.slice(0, 4)) - year) * 12 + Number(today.slice(5, 7)) + 1)) : 12);
// Số ngày còn trống ở từng tháng: phép đến hết tháng đó trừ phần đã dùng. Phép năm trước chỉ dùng cho ngày nghỉ đến hết tháng hạn.
function slackAt(p, used, month, policy, open = 12) {
  const limit = policy.carryUntilMonth, carry = month <= limit ? p.carry : Math.min(p.carry, used[limit]);
  return p.senior + p.extra + accruedAt(p, Math.min(month, open), policy) + carry - used[month];
}
// Được đăng ký cho ngày nghỉ trong tháng này. Xét cả các tháng sau: đơn đã nộp cho tháng 6 không được bị lấn mất phép.
function availableIn(p, used, month, policy, open = 12) {
  const limit = policy.carryUntilMonth, spare = month <= limit ? Math.max(0, p.carry - used[limit]) : 0;
  let best = Infinity;
  for (let k = month; k <= 12; k++) {
    const left = slackAt(p, used, k, policy, open);
    best = Math.min(best, k > limit && spare ? Math.max(0, left) + spare : left); // đơn xa đã nộp từ trước làm tháng đó âm cũng không ăn vào phép năm trước
  }
  return round1(Math.max(0, best));
}
// Tổng hợp một người, tính đến ngày `day` (YYYY-MM-DD, cùng năm với quỹ). today: ngày đang đăng ký.
function summarize(balance, leaves, { policy, publicHolidays, day, today }) {
  const open = lastOpenMonth(balance.year, today);
  const p = partsOf(balance, policy), u = usage(balance, leaves, publicHolidays), month = Number(day.slice(5, 7)), limit = policy.carryUntilMonth;
  const carryUsed = Math.min(p.carry, u.used[limit]), expired = month > limit;
  return {
    base: round1(p.base), senior: p.senior, extra: p.extra, otDays: round1(otDaysOf(balance)), carry: p.carry, carryLeft: expired ? 0 : round1(p.carry - carryUsed), carryExpired: expired ? round1(p.carry - carryUsed) : 0, carryUntil: monthEnd(balance.year, limit),
    total: round1(p.base + p.senior + p.extra), used: u.taken, prior: round1(priorOf(balance)), pending: u.pending, month, available: availableIn(p, u.used, month, policy, open), // Đang xem đúng tháng này: ngày nghỉ của tháng sau được đăng ký gối bao nhiêu.
    next: policy.accrual === 'MONTHLY' && today?.slice(0, 7) === day.slice(0, 7) && month < 12 ? { month: month + 1, available: availableIn(p, u.used, month + 1, policy, open) } : null, openMonth: policy.accrual === 'MONTHLY' && open < month ? open : null,
    yearLeft: round1(p.base + p.senior + p.extra + (expired ? carryUsed : p.carry) - u.taken - u.pending)
  };
}
// Đơn phép năm mới có nằm trong số được đăng ký không. Trả số được đăng ký trước khi nộp; không đủ thì báo lỗi.
function assertCanRequest(balance, leaves, request, { policy, publicHolidays, today }) {
  const open = lastOpenMonth(balance.year, today), p = partsOf(balance, policy), before = usage(balance, leaves, publicHolidays), month = Number(request.fromDate.slice(5, 7)), available = availableIn(p, before.used, month, policy, open);
  const add = monthsOf(request, publicHolidays), after = []; add.reduce((s, n, m) => { after[m] = before.used[m] + s + n; return s + n; }, 0);
  for (let k = month; k <= 12; k++) {
    const left = slackAt(p, after, k, policy, open);
    if (left >= -0.01 || left >= slackAt(p, before.used, k, policy, open) - 0.001) continue; // tháng này âm sẵn, đơn mới dùng phép năm trước nên không lấy thêm
    const later = round1(before.used[12] - before.used[month]), hold = (before.pending > 0 ? `. Bạn đang có đơn chờ duyệt giữ ${String(before.pending).replace('.', ',')} ngày` : '') + (later > 0 ? `. Các đơn nghỉ của tháng sau đang giữ ${String(later).replace('.', ',')} ngày` : '');
    const late = available >= request.daysCount ? `. Phép năm trước chỉ dùng cho ngày nghỉ đến hết ${monthEnd(balance.year, policy.carryUntilMonth).split('-').reverse().join('/')}, vui lòng tách đơn` : '';
    const num = (n) => String(n).replace('.', ',');
    if (policy.accrual === 'MONTHLY' && open < month && !late) throw new HttpError(400, `Đơn này cần ${num(request.daysCount)} ngày nhưng chỉ còn ${num(available)} ngày${hold}. Đang là tháng ${Number(today.slice(5, 7))} nên ${open ? `chỉ dùng được phép đến hết tháng ${open}/${balance.year}` : `chưa dùng được phép của năm ${balance.year}`}; phép các tháng sau thì tới lúc đó mới đăng ký được`);
    throw new HttpError(400, `Đơn này cần ${String(request.daysCount).replace('.', ',')} ngày, phép được đăng ký đến tháng ${month}/${balance.year} chỉ còn ${String(available).replace('.', ',')} ngày${hold}${late}`);
  }
  return available;
}
// Phép còn lại lúc nghỉ việc: phần được hưởng đến tháng nghỉ, chỉ trừ đơn đã duyệt bắt đầu trước hoặc đúng ngày làm cuối.
// Phép năm và nghỉ bù đã nghỉ, đang chờ duyệt theo từng tháng trong năm. Đơn vắt hai tháng thì chia theo ngày; nghỉ bù tính bằng giờ. → { months: [12 dòng], prior, noLeave, sums }
// prior: đã nghỉ trước khi dùng phần mềm; noLeave: đã trừ quỹ mà đơn không còn trên hệ thống. Hai số này không biết thuộc tháng nào.
function monthlyUse(balance, leaves, code, year, publicHolidays) {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, annual: 0, annualPending: 0, comp: 0, compPending: 0, dates: [] }));
  for (const l of (leaves || []).filter(l => ['ANNUAL', 'COMP', 'COMP_HOURLY'].includes(l.leaveType) && l.employeeCode === code && ['PENDING', 'APPROVED'].includes(l.status) && Number(String(l.fromDate).slice(0, 4)) === year).sort((a, b) => a.fromDate.localeCompare(b.fromDate) || a.id - b.id)) {
    const comp = l.leaveType !== 'ANNUAL', days = Number(l.daysCount) || 0, key = `${comp ? 'comp' : 'annual'}${l.status === 'PENDING' ? 'Pending' : ''}`;
    const share = monthsOf(l, publicHolidays); for (let m = 1; m < 12; m++) if (share[m] < 0) { share[m + 1] += share[m]; share[m] = 0; } // danh mục ngày lễ đổi sau khi nộp: không để tháng âm
    share.forEach((n, m) => { if (m && n) months[m - 1][key] += comp ? (days ? (n / days) * (Number(l.compHours) || 0) : 0) : n; });
    if (comp && !days) months[Number(l.fromDate.slice(5, 7)) - 1][key] += Number(l.compHours) || 0; // đơn nghỉ bù theo giờ kiểu cũ không ghi số ngày
    months[Number(l.fromDate.slice(5, 7)) - 1].dates.push({ kind: comp ? 'COMP' : 'ANNUAL', from: l.fromDate, to: l.toDate || l.fromDate, days, hours: comp ? Number(l.compHours) || 0 : null, status: l.status });
  }
  const KEYS = ['annual', 'annualPending', 'comp', 'compPending'], sums = Object.fromEntries(KEYS.map(k => [k, round1(months.reduce((s, m) => s + m[k], 0))])); // cộng số chưa làm tròn
  for (const m of months) for (const k of KEYS) m[k] = Math.round((m[k] + Number.EPSILON) * 100) / 100;
  const approved = yearLeaves(leaves, code, year).filter(l => l.status === 'APPROVED').reduce((s, l) => s + (Number(l.daysCount) || 0), 0), prior = priorOf(balance);
  return { months, prior: round1(prior), noLeave: balance ? round1(Math.max(0, (Number(balance.usedDays) || 0) - approved)) : 0, sums };
}
function leftAtLeaving(balance, leaves, { policy, publicHolidays, day }) {
  const approved = yearLeaves(leaves, balance.employeeCode, balance.year).filter(l => l.status === 'APPROVED'), later = approved.filter(l => l.fromDate > day).reduce((s, l) => s + (Number(l.daysCount) || 0), 0);
  return summarize({ ...balance, usedDays: Math.max(0, (Number(balance.usedDays) || 0) - later) }, approved.filter(l => l.fromDate <= day), { policy, publicHolidays, day }).available;
}
// Phép năm cũ còn lại để tự chuyển sang năm mới. null: chưa tới năm tự chuyển, hoặc không chuyển.
function carryFrom(previous, leaves, { policy, publicHolidays }) {
  if (!policy.carryOver || !previous || previous.year + 1 < FIRST_AUTO_CARRY_YEAR) return null;
  // Còn đơn năm cũ chờ duyệt thì chưa biết đơn đó có trừ phép không: đợi xử lý xong, lượt chạy hằng ngày sau sẽ chuyển.
  if (yearLeaves(leaves, previous.employeeCode, previous.year).some(l => l.status === 'PENDING')) return null;
  const left = Math.max(0, summarize(previous, leaves, { policy, publicHolidays, day: `${previous.year}-12-31` }).yearLeft);
  return policy.carryMax === null ? left : Math.min(left, policy.carryMax);
}

module.exports = { otDaysOf, priorOf, blocksWeekend, CONFIG_KEY, DEFAULT_POLICY, FIRST_AUTO_CARRY_YEAR, resolvePolicy, cleanPolicy, partsOf, accruedAt, monthsOf, usage, summarize, assertCanRequest, monthlyUse, leftAtLeaving, carryFrom, round1 };
