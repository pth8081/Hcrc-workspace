// lib/overtime.js — Làm thêm giờ (v32.99): hệ số theo loại ngày và khung giờ, so giờ đăng ký với máy chấm công, quỹ nghỉ bù. THUẦN LOGIC.
// Trạng thái đơn: PENDING (chờ quản lý trực tiếp) → APPROVED (chờ Nhân Sự chốt) → SETTLED (settlement PAY | COMP); REJECTED, CANCELLED.
const { HttpError } = require('./httpErrors');
const attendance = require('./attendance');

const DAY_TYPES = { HOLIDAY: 'Ngày lễ', SATURDAY: 'Thứ 7 (không phải ngày làm việc)', REST: 'Chủ nhật, ngày nghỉ tuần', WORKDAY: 'Ngày thường' };
const DAY = 1440;
const DEFAULT_CONFIG = {
  rules: [
    { id: 1, dayType: 'HOLIDAY', from: '00:00', to: '24:00', rate: 3 }, { id: 2, dayType: 'SATURDAY', from: '00:00', to: '24:00', rate: 2 }, { id: 3, dayType: 'REST', from: '00:00', to: '24:00', rate: 2 },
    { id: 4, dayType: 'WORKDAY', from: '06:00', to: '18:00', rate: 1.5 }, { id: 5, dayType: 'WORKDAY', from: '18:00', to: '22:00', rate: 1.5 }, { id: 6, dayType: 'WORKDAY', from: '22:00', to: '06:00', rate: 2 }
  ].map(r => ({ ...r, effectiveFrom: '' })),
  maxHoursMonth: 40, maxHoursYear: 200, minMinutes: 30, lateDays: 1, compMonths: 3, compBy: 'WEIGHTED', storeRest: 'NO_SHIFT'
};
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && attendance.localDateStr(new Date(`${s}T00:00:00`)) === s;
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return attendance.localDateStr(new Date(y, m - 1, d + n)); };
// Cộng tháng, cuối tháng thì lùi về ngày cuối (30/11 + 3 tháng = 28/02).
function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number), last = new Date(y, m + n, 0).getDate();
  return attendance.localDateStr(new Date(y, m - 1 + n, Math.min(d, last)));
}
const toMin = (t) => (t === '24:00' ? DAY : attendance.timeStrToMinutes(t));
const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

function resolveConfig(saved) { return { ...DEFAULT_CONFIG, ...(saved || {}) }; }
function cleanConfig(body, actor) {
  const num = (v, label, min, max) => { const n = Number(v); if (v === '' || v === null || !Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} phải từ ${min} đến ${max}`); return n; };
  if (!Array.isArray(body?.rules) || !body.rules.length || body.rules.length > 60) throw new HttpError(400, 'Cần ít nhất một quy tắc hệ số');
  const seen = new Set();
  const rules = body.rules.map((r, i) => {
    const at = `Quy tắc dòng ${i + 1}`, from = String(r?.from || ''), to = String(r?.to || ''), effectiveFrom = String(r?.effectiveFrom || '');
    if (!DAY_TYPES[r?.dayType]) throw new HttpError(400, `${at}: chọn Loại Ngày`);
    if (!isTime(from) || !(isTime(to) || to === '24:00') || from === to) throw new HttpError(400, `${at}: khung giờ không hợp lệ`);
    if (effectiveFrom && !isDay(effectiveFrom)) throw new HttpError(400, `${at}: ngày áp dụng không hợp lệ`);
    const key = [r.dayType, from, to, effectiveFrom].join('|');
    if (seen.has(key)) throw new HttpError(400, `${at}: trùng loại ngày, khung giờ và ngày áp dụng với dòng khác`);
    seen.add(key);
    return { id: i + 1, dayType: r.dayType, from, to, rate: num(r.rate, `${at}: hệ số`, 1, 10), effectiveFrom };
  });
  if (!['WEIGHTED', 'ACTUAL'].includes(body.compBy)) throw new HttpError(400, 'Chọn cách cộng giờ nghỉ bù');
  // storeRest: nhân viên siêu thị làm thêm vào thứ 7, chủ nhật CÓ ca thì tính ngày thường (NO_SHIFT) hay vẫn tính thứ 7/ngày nghỉ (WEEKEND).
  if (!['NO_SHIFT', 'WEEKEND'].includes(body.storeRest)) throw new HttpError(400, 'Chọn cách tính ngày nghỉ của siêu thị');
  return {
    rules, compBy: body.compBy, storeRest: body.storeRest, maxHoursMonth: num(body.maxHoursMonth, 'Tối đa mỗi tháng', 0, 300), maxHoursYear: num(body.maxHoursYear, 'Tối đa mỗi năm', 0, 3000),
    minMinutes: num(body.minMinutes, 'Tính tối thiểu', 0, 240), lateDays: num(body.lateDays, 'Nộp đơn muộn nhất', 0, 60), compMonths: num(body.compMonths, 'Nghỉ bù hết hạn sau (0 = không hết hạn)', 0, 60),
    updatedBy: actor, updatedAt: attendance.nowVN()
  };
}

// Khoảng giờ đăng ký, tính bằng phút từ 00:00 của workDate. Đến giờ nhỏ hơn hoặc bằng Từ giờ = qua đêm.
function rangeOf(r) {
  const start = toMin(r.startTime); let end = toMin(r.endTime);
  if (end <= start) end += DAY;
  return { start, end };
}
// ctx: { workModel, dept, attendanceHoConfig, publicHolidays, shiftTemplates, roster (các dòng phân ca chưa huỷ của người này quanh ngày đó) }
const shiftOf = (day, ctx) => attendance.resolveDayShift(ctx.workModel, day, (ctx.roster || []).find(r => r.workDate === day && r.status !== 'CANCELLED'), ctx, ctx.dept);
function dayTypeOf(day, ctx, config) {
  if (attendance.isHolidayDate(day, ctx.publicHolidays)) return 'HOLIDAY';
  const dow = new Date(`${day}T00:00:00`).getDay(), weekendCounts = ctx.workModel === 'SHIFT_BASED' && config?.storeRest === 'WEEKEND' && (dow === 0 || dow === 6);
  if (shiftOf(day, ctx) && !weekendCounts) return 'WORKDAY';
  return dow === 6 ? 'SATURDAY' : 'REST';
}
// Nhân viên siêu thị mà cả tuần chưa có ca nào: không chắc là ngày nghỉ, Nhân Sự cần xem lại hệ số.
function rosterMissing(day, ctx) {
  if (ctx.workModel !== 'SHIFT_BASED' || attendance.isHolidayDate(day, ctx.publicHolidays)) return false;
  const monday = addDays(day, -((new Date(`${day}T00:00:00`).getDay() + 6) % 7)), sunday = addDays(monday, 6);
  return !(ctx.roster || []).some(r => r.status !== 'CANCELLED' && r.workDate >= monday && r.workDate <= sunday);
}
// Các khoảng giờ làm việc theo ca/giờ hành chính quanh workDate (kể cả ca đêm hôm trước, ca sáng hôm sau), theo phút của workDate.
function shiftWindows(workDate, ctx) {
  return [-1, 0, 1].flatMap(k => (shiftOf(addDays(workDate, k), ctx)?.segments || []).map(s => ({ start: s.startMin + k * DAY, end: s.endMin + k * DAY })));
}
const overlaps = (r, windows) => windows.some(w => r.start < w.end && r.end > w.start);
function subtract(ranges, windows) {
  return windows.reduce((list, w) => list.flatMap(r => (r.start >= w.end || r.end <= w.start ? [r] : [{ start: r.start, end: w.start }, { start: w.end, end: r.end }].filter(x => x.end > x.start))), ranges);
}

// Quy tắc áp dụng cho một ngày: cùng loại ngày + khung giờ thì bản có ngày áp dụng gần nhất thay bản cũ.
function rulesFor(day, dayType, config) {
  const latest = new Map();
  for (const r of config.rules) {
    if (r.dayType !== dayType || (r.effectiveFrom && r.effectiveFrom > day)) continue;
    const key = `${r.from}|${r.to}`;
    if (!latest.has(key) || (r.effectiveFrom || '') > (latest.get(key).effectiveFrom || '')) latest.set(key, r);
  }
  return [...latest.values()];
}
const ruleCovers = (r, a, b) => { const f = toMin(r.from), t = toMin(r.to); return t > f ? f <= a && b <= t : f <= a || b <= t; };
// Chia các khoảng giờ (phút của workDate) theo hệ số. Giờ khớp nhiều quy tắc lấy hệ số cao nhất; phần sau 0 giờ tính theo ngày hôm sau.
function splitByRate(workDate, ranges, ctx, config) {
  const parts = [];
  for (const range of ranges) {
    for (let k = Math.floor(range.start / DAY); k * DAY < range.end; k++) {
      const a = Math.max(range.start, k * DAY) - k * DAY, b = Math.min(range.end, (k + 1) * DAY) - k * DAY;
      if (b <= a) continue;
      const day = addDays(workDate, k), dayType = dayTypeOf(day, ctx, config), rules = rulesFor(day, dayType, config);
      const cuts = [...new Set([a, b, ...rules.flatMap(r => [toMin(r.from), toMin(r.to)])])].filter(m => m >= a && m <= b).sort((x, y) => x - y);
      for (let i = 1; i < cuts.length; i++) {
        const rates = rules.filter(r => ruleCovers(r, cuts[i - 1], cuts[i])).map(r => r.rate);
        parts.push({ dayType, rate: rates.length ? Math.max(...rates) : null, minutes: cuts[i] - cuts[i - 1] });
      }
    }
  }
  return parts;
}
// → { minutes, hours, weighted, bands: [{ dayType, rate, minutes }], noRate }. breakMinutes trừ từ phần hệ số thấp trước.
function computeHours(workDate, ranges, ctx, config, breakMinutes = 0) {
  const byKey = new Map(); let noRate = false;
  for (const p of splitByRate(workDate, ranges, ctx, config)) {
    if (p.rate === null) noRate = true;
    const rate = p.rate ?? 1, key = `${p.dayType}|${rate}`;
    byKey.set(key, { dayType: p.dayType, rate, minutes: (byKey.get(key)?.minutes || 0) + p.minutes });
  }
  let rest = Math.max(0, Number(breakMinutes) || 0);
  const bands = [...byKey.values()].sort((a, b) => a.rate - b.rate).map(b => { const cut = Math.min(rest, b.minutes); rest -= cut; return { ...b, minutes: b.minutes - cut }; }).filter(b => b.minutes > 0);
  const minutes = bands.reduce((s, b) => s + b.minutes, 0);
  return { minutes, hours: round2(minutes / 60), weighted: round2(bands.reduce((s, b) => s + b.minutes * b.rate, 0) / 60), bands, noRate };
}
const applyMinimum = (calc, config) => (calc.minutes > 0 && calc.minutes < config.minMinutes ? { ...calc, minutes: 0, hours: 0, weighted: 0, bands: [], tooShort: true } : calc);

const PUNCH_AFTER = 180; // chấm về muộn hơn giờ đăng ký chừng này phút vẫn là giờ về của lần làm thêm
// Khoảng có mặt theo máy chấm công. records: bản ghi công của ngày trước, ngày đó, ngày sau; punches: ['YYYY-MM-DD HH:mm:ss'] lượt chấm gốc (có thể rỗng).
// Giờ đến: lượt chấm sớm nhất của ngày công. Giờ về: lượt cuối cùng tới PUNCH_AFTER phút sau giờ đăng ký, tìm cả ngày hôm sau (làm qua 0 giờ).
function presenceOf(request, records, punches) {
  const { workDate } = request, { start, end } = rangeOf(request);
  const rec = (records || []).find(r => r.workDate === workDate && r.recordType === 'WORK');
  const own = [rec?.checkInTime, rec?.checkOutTime, ...(rec?.segments || []).flatMap(s => [s.in, s.out])].filter(Boolean).map(t => attendance.relMinutes(workDate, t));
  const next = (records || []).filter(r => r.workDate === addDays(workDate, 1) && r.recordType === 'WORK').flatMap(r => [r.checkInTime, r.checkOutTime]).filter(Boolean).map(t => attendance.relMinutes(workDate, t));
  const raw = (punches || []).map(t => attendance.relMinutes(workDate, t.replace(' ', 'T')));
  // Nhân Sự sửa tay giờ của ngày đó thì theo giờ đã sửa, không lấy thêm lượt chấm gốc.
  const all = [...new Set(rec?.manualTimes ? own : [...own, ...next, ...raw.filter(m => m >= 0)])].filter(m => m <= end + PUNCH_AFTER).sort((a, b) => a - b);
  // Làm thêm bắt đầu sau 0 giờ của một ca đêm hôm trước: người đó đã có mặt từ tối hôm trước.
  const prev = (records || []).find(r => r.workDate === addDays(workDate, -1) && r.recordType === 'WORK' && r.checkOutTime && attendance.relMinutes(workDate, r.checkOutTime) > start);
  const first = prev?.checkInTime ? Math.min(attendance.relMinutes(workDate, prev.checkInTime), all[0] ?? Infinity) : all[0];
  const last = Math.max(all.at(-1) ?? -Infinity, prev ? Math.min(attendance.relMinutes(workDate, prev.checkOutTime), end + PUNCH_AFTER) : -Infinity);
  if (first === undefined || first === Infinity || last - first < 1) return { from: null, to: null, single: all.length > 0 };
  return { from: first, to: last };
}
// Giờ được tính = phần đăng ký trùng với lúc có mặt, trừ giờ làm việc theo ca và giờ nghỉ giữa.
function computeActual(request, { records, punches, ctx, config }) {
  const reg = rangeOf(request), presence = presenceOf(request, records, punches);
  const warnings = [];
  let ranges = [];
  if (presence.from === null) warnings.push(presence.single ? 'Chỉ có một lượt chấm công' : 'Không có giờ chấm');
  else {
    const both = { start: Math.max(reg.start, presence.from), end: Math.min(reg.end, presence.to) };
    if (both.end > both.start) ranges = subtract([both], shiftWindows(request.workDate, ctx));
    else warnings.push('Không có giờ chấm trong lúc làm thêm');
    if (ranges.length && both.end < reg.end) warnings.push('Về sớm hơn đăng ký');
    if (ranges.length && both.start > reg.start) warnings.push('Đến muộn hơn đăng ký');
  }
  if (rosterMissing(request.workDate, ctx)) warnings.push('Tuần này chưa có lịch phân ca, kiểm tra lại hệ số');
  const calc = applyMinimum(computeHours(request.workDate, ranges, ctx, config, ranges.length ? request.breakMinutes : 0), config);
  if (calc.tooShort) warnings.push(`Dưới mức tối thiểu ${config.minMinutes} phút`);
  if (calc.noRate) warnings.push('Có khung giờ chưa khai hệ số, đang tính × 1');
  return { ...calc, presence, warnings };
}
// Nhân Sự nhập tay giờ thực tế (máy chấm công lỗi): vẫn trong khoảng đăng ký.
function computeManual(request, manual, { ctx, config }) {
  const startTime = String(manual?.startTime || ''), endTime = String(manual?.endTime || ''), reason = String(manual?.reason || '').trim().slice(0, 300);
  if (!isTime(startTime) || !isTime(endTime)) throw new HttpError(400, 'Vui lòng nhập đúng giờ bắt đầu và giờ kết thúc thực tế');
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do nhập giờ tay');
  const reg = rangeOf(request); let start = toMin(startTime), end = toMin(endTime);
  if (start < reg.start && start + DAY < reg.end) start += DAY;
  while (end <= start) end += DAY;
  if (start < reg.start || end > reg.end) throw new HttpError(400, `Giờ thực tế phải nằm trong giờ đăng ký (${request.startTime} – ${request.endTime})`);
  const calc = applyMinimum(computeHours(request.workDate, subtract([{ start, end }], shiftWindows(request.workDate, ctx)), ctx, config, request.breakMinutes), config);
  return { ...calc, manual: { startTime, endTime, reason } };
}

// Đơn mới: { workDate, startTime, endTime, breakMinutes, wish, content }.
function validateRequest(body, { ctx, config, today, mine }) {
  const workDate = String(body?.workDate || ''), startTime = String(body?.startTime || ''), endTime = String(body?.endTime || '');
  if (!isDay(workDate)) throw new HttpError(400, 'Vui lòng chọn ngày làm thêm');
  if (!isTime(startTime) || !isTime(endTime) || startTime === endTime) throw new HttpError(400, 'Vui lòng nhập đúng Từ Giờ và Đến Giờ');
  const content = String(body?.content || '').trim().slice(0, 500);
  if (!content) throw new HttpError(400, 'Vui lòng nhập Nội Dung Công Việc');
  if (!['PAY', 'COMP'].includes(body?.wish)) throw new HttpError(400, 'Vui lòng chọn Mong Muốn');
  if (workDate < addDays(today, -config.lateDays)) throw new HttpError(400, `Chỉ được nộp đơn muộn nhất ${config.lateDays} ngày sau ngày làm thêm`);
  if (workDate > addDays(today, 92)) throw new HttpError(400, 'Chỉ đăng ký trước tối đa 3 tháng');
  const range = rangeOf({ startTime, endTime }), breakMinutes = Number(body?.breakMinutes || 0);
  if (range.end - range.start > 16 * 60) throw new HttpError(400, 'Mỗi đơn tối đa 16 giờ');
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes >= range.end - range.start) throw new HttpError(400, 'Số phút nghỉ giữa giờ không hợp lệ');
  if (overlaps(range, shiftWindows(workDate, ctx))) throw new HttpError(400, 'Giờ đăng ký trùng với giờ làm việc theo ca hoặc giờ hành chính của bạn');
  const clash = (mine || []).find(r => ['PENDING', 'APPROVED', 'SETTLED'].includes(r.status) && Math.abs(Date.parse(r.workDate) - Date.parse(workDate)) <= 86400000
    && overlaps(range, [rangeOf(r)].map(x => { const k = Math.round((Date.parse(r.workDate) - Date.parse(workDate)) / 86400000) * DAY; return { start: x.start + k, end: x.end + k }; })));
  if (clash) throw new HttpError(409, `Trùng giờ với đơn làm thêm ngày ${clash.workDate.split('-').reverse().join('/')} (${clash.startTime} – ${clash.endTime})`);
  return { workDate, startTime, endTime, breakMinutes, wish: body.wish, content };
}
// Số giờ đã làm thêm: đơn đã chốt lấy giờ thực tế, đơn còn chờ lấy giờ đăng ký.
function usedHours(requests, prefix, exceptId) {
  return round2(requests.filter(r => r.id !== exceptId && r.workDate.startsWith(prefix)).reduce((s, r) => {
    if (r.status === 'SETTLED') return s + (r.result?.hours || 0);
    if (!['PENDING', 'APPROVED'].includes(r.status)) return s;
    const x = rangeOf(r); return s + (x.end - x.start - (r.breakMinutes || 0)) / 60;
  }, 0));
}

// ===== Quỹ nghỉ bù: không lưu số dư, luôn tính từ đơn làm thêm đã chốt Nghỉ Bù (cộng) và đơn nghỉ loại Nghỉ Bù (trừ) =====
const COMP_LEAVES = new Set(['COMP', 'COMP_HOURLY']);
const creditsOf = (requests) => requests.filter(r => r.status === 'SETTLED' && r.settlement === 'COMP' && r.compHours > 0).map(r => ({ id: r.id, workDate: r.workDate, day: r.settledDay, hours: r.compHours, expiresOn: r.compExpiresOn || null }));
const debitsOf = (leaves) => leaves.filter(l => COMP_LEAVES.has(l.leaveType) && ['PENDING', 'APPROVED'].includes(l.status)).map(l => ({ id: l.id, day: l.fromDate, hours: l.compHours || 0, status: l.status }));
// Trừ đơn nghỉ theo thứ tự ngày, dùng phần sắp hết hạn trước. shortfall > 0: quỹ không đủ.
function compBalance(credits, debits, today) {
  const pools = credits.map(c => ({ ...c, left: c.hours })).sort((a, b) => (a.expiresOn || '9999').localeCompare(b.expiresOn || '9999'));
  let shortfall = 0;
  for (const d of [...debits].sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id)) {
    let need = d.hours;
    for (const p of pools) {
      if (need <= 0.001) break;
      if (p.left <= 0 || (p.expiresOn && p.expiresOn < d.day)) continue;
      const take = Math.min(p.left, need); p.left = round2(p.left - take); need = round2(need - take);
    }
    if (need > 0.001) shortfall = round2(shortfall + need);
  }
  const live = pools.filter(p => p.left > 0 && (!p.expiresOn || p.expiresOn >= today)), sum = (l, k) => round2(l.reduce((s, x) => s + x[k], 0));
  return { credited: sum(credits, 'hours'), used: sum(debits, 'hours'), expired: sum(pools.filter(p => p.left > 0 && p.expiresOn && p.expiresOn < today), 'left'), left: sum(live, 'left'), nextExpiry: live.find(p => p.expiresOn)?.expiresOn || null, shortfall };
}

// Lương làm thêm của một người trong một kỳ: gộp theo hệ số. hourlyRate: đồng/giờ.
function payLines(requests, hourlyRate) {
  const byRate = new Map();
  for (const r of requests) for (const b of r.result?.bands || []) byRate.set(b.rate, (byRate.get(b.rate) || 0) + b.minutes);
  return [...byRate].sort((a, b) => a[0] - b[0]).map(([rate, minutes]) => ({ rate, hours: round2(minutes / 60), amount: (minutes / 60) * rate * hourlyRate }));
}

module.exports = {
  DAY_TYPES, DEFAULT_CONFIG, COMP_LEAVES, resolveConfig, cleanConfig, rangeOf, dayTypeOf, computeHours, computeActual, computeManual, validateRequest, usedHours, creditsOf, debitsOf, compBalance, payLines, addDays, addMonths, round2, isDay
};
