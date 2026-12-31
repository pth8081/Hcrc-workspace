// lib/overtime.js — Làm thêm giờ (v32.99): hệ số theo loại ngày và khung giờ, so giờ đăng ký với máy chấm công, quỹ nghỉ bù. THUẦN LOGIC.
// Trạng thái đơn: PENDING (chờ quản lý trực tiếp) → APPROVED (chờ Nhân Sự chốt) → SETTLED (settlement PAY | COMP); REJECTED, CANCELLED.
const { HttpError } = require('./httpErrors');
const attendance = require('./attendance');

// HOLIDAY_SHIFT (v33.16): nhân viên siêu thị làm đúng ca được phân vào ngày lễ. Hệ số là phần trả THÊM, ngoài lương tháng.
const DAY_TYPES = { HOLIDAY: 'Ngày lễ', HOLIDAY_SHIFT: 'Ngày lễ, làm theo ca (siêu thị)', SATURDAY: 'Thứ 7 (không phải ngày làm việc)', REST: 'Chủ nhật, ngày nghỉ tuần', WORKDAY: 'Ngày thường' };
const DAY = 1440;
const DEFAULT_CONFIG = {
  rules: [
    { id: 1, dayType: 'HOLIDAY', from: '00:00', to: '24:00', rate: 3 }, { id: 2, dayType: 'SATURDAY', from: '00:00', to: '24:00', rate: 2 }, { id: 3, dayType: 'REST', from: '00:00', to: '24:00', rate: 2 },
    { id: 4, dayType: 'WORKDAY', from: '06:00', to: '18:00', rate: 1.5 }, { id: 5, dayType: 'WORKDAY', from: '18:00', to: '22:00', rate: 1.5 }, { id: 6, dayType: 'WORKDAY', from: '22:00', to: '06:00', rate: 2 }, { id: 7, dayType: 'HOLIDAY_SHIFT', from: '00:00', to: '24:00', rate: 3 }
  ].map(r => ({ ...r, effectiveFrom: '' })),
  maxHoursMonth: 40, maxHoursYear: 200, minMinutes: 30, lateDays: 1, compMonths: 2, stocktakeMonth: 3, compBy: 'WEIGHTED', settleDefault: 'SPLIT', payRate: 1, storeRest: 'NO_SHIFT'
};
// Cách chốt (v33.89). SPLIT: phần hệ số tới payRate vào lương, phần vượt cộng quỹ nghỉ bù theo giờ.
const SETTLE = { SPLIT: 'Lương + Nghỉ bù', PAY: 'Chỉ tính lương', COMP: 'Chỉ nghỉ bù', LEAVE: 'Cộng phép' };
const CATEGORIES = { NORMAL: 'Làm thêm thường', STOCKTAKE: 'Làm thêm kiểm kê' };
const categoryOf = (r) => (r?.category === 'STOCKTAKE' ? 'STOCKTAKE' : 'NORMAL');
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && attendance.localDateStr(new Date(`${s}T00:00:00`)) === s;
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return attendance.localDateStr(new Date(y, m - 1, d + n)); };
// Cộng tháng, cuối tháng thì lùi về ngày cuối (30/11 + 3 tháng = 28/02).
function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number), last = new Date(y, m + n, 0).getDate();
  return attendance.localDateStr(new Date(y, m - 1 + n, Math.min(d, last)));
}
const monthEnd = (year, month) => attendance.localDateStr(new Date(year, month, 0)); // month 1–12, vượt 12 thì sang năm sau
// Hạn dùng giờ nghỉ bù (v33.89). Thường: compMonths tháng tính cả tháng làm thêm, tới hết ngày cuối tháng (2 = tháng này và tháng sau). Kiểm kê: hết tháng stocktakeMonth năm sau.
// Chốt quá muộn (đã qua hạn) thì tính như làm thêm thường từ ngày chốt để nhân viên không mất giờ.
function compExpiry(day, config, today, category) {
  const months = Number(config.compMonths) || 0, normal = (d) => { const [y, m] = d.split('-').map(Number); return monthEnd(y, m + months - 1); };
  if (category === 'STOCKTAKE') { const limit = monthEnd(Number(day.slice(0, 4)) + 1, Number(config.stocktakeMonth) || 3); if (limit >= today) return limit; }
  if (!(months > 0)) return null;
  const limit = normal(day); return limit >= today ? limit : normal(today);
}
const toMin = (t) => (t === '24:00' ? DAY : attendance.timeStrToMinutes(t));
const isTime = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

// Cấu hình lưu trước v33.16 chưa có dòng ca ngày lễ: thêm dòng mặc định để Nhân Sự thấy và sửa được.
function resolveConfig(saved) {
  const c = { ...DEFAULT_CONFIG, ...(saved || {}) };
  return c.rules.some(r => r.dayType === 'HOLIDAY_SHIFT') ? c : { ...c, rules: [...c.rules, { ...DEFAULT_CONFIG.rules.at(-1), id: c.rules.length + 1 }] };
}
function cleanConfig(input, actor, before = DEFAULT_CONFIG) {
  const body = { ...Object.fromEntries(['stocktakeMonth', 'settleDefault', 'payRate'].map(k => [k, before[k] ?? DEFAULT_CONFIG[k]])), ...(input || {}) };
  const num = (v, label, min, max) => { const n = Number(v); if (v === '' || v === null || !Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} phải từ ${min} đến ${max}`); return n; };
  if (!Array.isArray(body?.rules) || !body.rules.length || body.rules.length > 60) throw new HttpError(400, 'Cần ít nhất một quy tắc hệ số');
  if (!body.rules.some(r => r?.dayType === 'HOLIDAY_SHIFT')) throw new HttpError(400, 'Cần ít nhất một dòng hệ số cho "Ngày lễ, làm theo ca (siêu thị)"');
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
  if (!Object.hasOwn(SETTLE, String(body.settleDefault))) throw new HttpError(400, 'Chọn cách chốt mặc định');
  const stocktakeMonth = num(body.stocktakeMonth, 'Tháng hết hạn nghỉ bù của làm thêm kiểm kê', 1, 12), compMonths = num(body.compMonths, 'Nghỉ bù dùng trong (0 = không hết hạn)', 0, 60);
  if (!Number.isInteger(stocktakeMonth) || !Number.isInteger(compMonths)) throw new HttpError(400, 'Số tháng phải là số nguyên');
  return {
    rules, stocktakeMonth, settleDefault: body.settleDefault, payRate: num(body.payRate, 'Hệ số tính vào lương', 1, 10), compBy: body.compBy, storeRest: body.storeRest, maxHoursMonth: num(body.maxHoursMonth, 'Tối đa mỗi tháng', 0, 300), maxHoursYear: num(body.maxHoursYear, 'Tối đa mỗi năm', 0, 3000),
    minMinutes: num(body.minMinutes, 'Tính tối thiểu', 0, 240), lateDays: num(body.lateDays, 'Nộp đơn muộn nhất', 0, 60), compMonths,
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
const shiftOf = (day, ctx) => attendance.resolveDayShift(ctx.workModel, day, (ctx.roster || []).find(r => r.workDate === day && r.status !== 'CANCELLED'), ctx, ctx.dept, ctx.employeeCode);
// Người được đi muộn, về sớm (nuôi con nhỏ): làm thêm vẫn tính ngoài giờ của ca gốc.
const fullOf = (shift) => shift?.full || shift;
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
  return [-1, 0, 1].flatMap(k => (fullOf(shiftOf(addDays(workDate, k), ctx))?.segments || []).map(s => ({ start: s.startMin + k * DAY, end: s.endMin + k * DAY })));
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
function splitByRate(workDate, ranges, ctx, config, fixedType = null) {
  const parts = [];
  for (const range of ranges) {
    for (let k = Math.floor(range.start / DAY); k * DAY < range.end; k++) {
      const a = Math.max(range.start, k * DAY) - k * DAY, b = Math.min(range.end, (k + 1) * DAY) - k * DAY;
      if (b <= a) continue;
      const day = addDays(workDate, k), dayType = fixedType || dayTypeOf(day, ctx, config), rules = rulesFor(day, dayType, config);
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
function computeHours(workDate, ranges, ctx, config, breakMinutes = 0, fixedType = null) {
  const byKey = new Map(); let noRate = false;
  for (const p of splitByRate(workDate, ranges, ctx, config, fixedType)) {
    if (p.rate === null) noRate = true;
    const rate = p.rate ?? 1, key = `${p.dayType}|${rate}`;
    byKey.set(key, { dayType: p.dayType, rate, minutes: (byKey.get(key)?.minutes || 0) + p.minutes });
  }
  let rest = Math.max(0, Number(breakMinutes) || 0);
  const bands = [...byKey.values()].sort((a, b) => a.rate - b.rate).map(b => { const cut = Math.min(rest, b.minutes); rest -= cut; return { ...b, minutes: b.minutes - cut }; }).filter(b => b.minutes > 0);
  const minutes = bands.reduce((s, b) => s + b.minutes, 0);
  return { minutes, hours: round2(minutes / 60), weighted: round2(bands.reduce((s, b) => s + b.minutes * b.rate, 0) / 60), bands, noRate };
}
// Phần của ca ngày này nằm trong ngày lễ (ca đêm lấn sang ngày lễ thì chỉ phần sau 0 giờ, và ngược lại).
function holidayShiftWindows(workDate, ctx) {
  return (fullOf(shiftOf(workDate, ctx))?.segments || []).flatMap(s => [0, 1].filter(k => attendance.isHolidayDate(addDays(workDate, k), ctx.publicHolidays)).map(k => ({ start: Math.max(s.startMin, k * DAY), end: Math.min(s.endMin, (k + 1) * DAY) }))).filter(x => x.end > x.start);
}
const intersect = (ranges, windows) => ranges.flatMap(r => windows.map(w => ({ start: Math.max(r.start, w.start), end: Math.min(r.end, w.end) }))).filter(x => x.end > x.start);
const isHolidayShift = (r) => r.kind === 'HOLIDAY_SHIFT';
// Giờ của đơn đang chốt đã được tính ở một đơn khác chưa (đơn làm thêm và ca ngày lễ cùng ngày, khi lịch ca đổi giữa hai lần chốt). → đơn đã tính, hoặc null.
// slots: [[từ, đến]] phút của workDate đã tính tiền, ghi lúc chốt. Đơn chốt trước v33.16 không có slots: coi là trùng khi số phút đã tính nhiều hơn phần đăng ký nằm ngoài ca.
function doubleCounted(request, slots, settled, ctx) {
  const mine = (slots || []).map(([start, end]) => ({ start, end }));
  return (settled || []).find(o => {
    if (o.id === request.id || o.status !== 'SETTLED') return false;
    const move = Math.round((Date.parse(o.workDate) - Date.parse(request.workDate)) / 60000), at = (list) => list.map(x => ({ start: x.start + move, end: x.end + move }));
    if (o.result?.slots) return intersect(mine, at(o.result.slots.map(([start, end]) => ({ start, end })))).length > 0;
    const reg = rangeOf(o), outside = subtract([reg], shiftWindows(o.workDate, ctx)).reduce((s, x) => s + x.end - x.start, 0), counted = (o.result?.bands || []).reduce((s, b) => s + b.minutes, 0);
    return counted > outside && intersect(mine, at([reg])).length > 0;
  }) || null;
}
const slotsOf = (ranges) => ranges.map(x => [Math.round(x.start), Math.round(x.end)]);
const applyMinimum = (calc, config) => (calc.minutes > 0 && calc.minutes < config.minMinutes ? { ...calc, minutes: 0, hours: 0, weighted: 0, bands: [], tooShort: true } : calc);

const PUNCH_AFTER = 180; // không biết ca kế tiếp: chấm về muộn hơn giờ đăng ký chừng này phút vẫn là giờ về của lần làm thêm
const SHORT = 30; // cách ghép chỉ ra vài phút thường do bấm máy lúc tan ca rồi làm tiếp, không phải thời gian làm thêm thật
const NEAR = 90; // ca cách giờ làm thêm không quá chừng này phút coi như làm liền
const SAME_PUNCH = 10; // các lần bấm cách nhau không quá chừng này phút là một lượt
// Khoảng thời gian (phút của workDate) mà lượt chấm trong đó thuộc về lần làm thêm này: gồm các ca làm liền trước, liền sau và ca cùng ngày đứng trước.
// Lượt của ca khác (tan ca đêm hôm trước, vào ca sau) nằm ngoài khoảng này.
function punchWindow(request, windows) {
  const reg = rangeOf(request), list = [...windows].sort((a, b) => a.start - b.start); let { start, end } = reg;
  for (let i = list.length - 1; i >= 0; i--) if (list[i].start < start && (list[i].end >= start - NEAR || list[i].start >= 0)) start = list[i].start;
  for (const w of list) if (w.end > end && w.start <= end + NEAR) end = w.end;
  const before = Math.max(...list.filter(w => w.end <= start).map(w => w.end), -Infinity), after = Math.min(...list.filter(w => w.start >= end).map(w => w.start), Infinity);
  return { from: before === -Infinity ? Math.min(0, start - 300) : start - Math.min(300, (start - before) / 2), to: after === Infinity ? end + (isHolidayShift(request) ? 480 : PUNCH_AFTER) : (end + after) / 2 }; // ca lễ: ở lại làm thêm rồi mới chấm về
}
const pairUp = (list) => { const out = []; for (let i = 0; i + 1 < list.length; i += 2) if (list[i + 1].last > list[i].first) out.push({ start: list[i].first, end: list[i + 1].last }); return out; };
const minutesIn = (ranges, reg) => ranges.reduce((s, r) => s + Math.max(0, Math.min(r.end, reg.end) - Math.max(r.start, reg.start)), 0);
// Các khoảng có mặt theo máy chấm công. records: bản ghi công của ngày trước, ngày đó, ngày sau; punches: ['YYYY-MM-DD HH:mm:ss'] lượt chấm gốc (có thể rỗng).
// Ghép lượt vào – ra theo thứ tự. Số lượt lẻ (quên chấm hoặc chấm thừa): bỏ thử từng lượt, lấy cách ghép ít giờ nhất nhưng đủ dài (từ SHORT phút), và cảnh báo để Nhân Sự xem lại.
function presenceOf(request, records, punches, windows) {
  const { workDate } = request, rel = (t) => attendance.relMinutes(workDate, t), all = (records || []).filter(r => r.recordType === 'WORK'), fixed = all.find(r => r.workDate === workDate && r.manualTimes), work = fixed ? [fixed] : all;
  const own = work.flatMap(r => [r.checkInTime, r.checkOutTime, ...(r.segments || []).flatMap(s => [s.in, s.out])]).filter(Boolean).map(rel);
  // Ngày Nhân Sự đã sửa tay giờ thì theo giờ đã sửa: chính ngày làm thêm thì chỉ dùng giờ đó, ngày bên cạnh thì bỏ lượt chấm gốc của ngày bên cạnh.
  const manual = work.filter(r => r.manualTimes).map(r => { const k = rel(`${r.workDate}T00:00:00`); return { from: k, to: Math.max(k + DAY - 1, r.checkOutTime ? rel(r.checkOutTime) : 0) }; });
  const raw = (fixed ? [] : punches || []).map(t => rel(t.replace(' ', 'T'))).filter(m => !manual.some(x => m >= x.from && m <= x.to));
  const area = punchWindow(request, windows), groups = [];
  for (const m of [...new Set([...own, ...raw])].filter(x => x >= area.from && x <= area.to).sort((a, b) => a - b)) {
    const g = groups.at(-1);
    if (g && m - g.first <= SAME_PUNCH) g.last = m; else groups.push({ first: m, last: m });
  }
  if (groups.length < 2) return { from: null, to: null, ranges: [], single: groups.length > 0 };
  let ranges = pairUp(groups); const odd = groups.length % 2 === 1;
  if (odd) {
    const reg = rangeOf(request), options = groups.map((_, i) => pairUp(groups.filter((x, n) => n !== i))).map(r => ({ r, m: minutesIn(r, reg) })).filter(x => x.m > 0).sort((a, b) => a.m - b.m);
    ranges = (options.find(x => x.m >= SHORT) || options[0])?.r || [];
  }
  // Vào làm thêm bằng chính lượt bấm lúc tan ca (không có lượt vào riêng): không phân biệt được với người về rồi quay lại bấm máy.
  const atShiftEnd = !odd && ranges.some(r => minutesIn([r], rangeOf(request)) > 0 && windows.some(w => r.start >= w.end - 30 && r.start <= w.end + 60 && !groups.some(g => g.first >= w.end - 30 && g.first < r.start)));
  return { from: ranges[0]?.start ?? null, to: ranges.at(-1)?.end ?? null, ranges, odd, atShiftEnd };
}
// Giờ được tính = phần đăng ký trùng với lúc có mặt, trừ giờ làm việc theo ca và giờ nghỉ giữa.
function computeActual(request, { records, punches, ctx, config }) {
  const reg = rangeOf(request), windows = shiftWindows(request.workDate, ctx), { ranges: here, ...presence } = presenceOf(request, records, punches, windows);
  if (isHolidayShift(request)) {
    const shift = holidayShiftWindows(request.workDate, ctx), counted = intersect(here, shift), hours = computeHours(request.workDate, counted, ctx, config, 0, 'HOLIDAY_SHIFT'), full = shift.reduce((s, x) => s + x.end - x.start, 0), late = shift.length && presence.to !== null ? presence.to - shift.at(-1).end : 0, warnings = [];
    if (!shift.length) warnings.push('Không còn ca ngày lễ này trong lịch'); else if (presence.single) warnings.push('Chỉ có một lượt chấm công'); else if (!here.length) warnings.push('Không có giờ chấm'); else if (hours.minutes < full) warnings.push(`Làm thiếu ${full - hours.minutes} phút so với ca`);
    if (presence.odd) warnings.push('Số lượt chấm bị lẻ, kiểm tra lại giờ');
    if (late > PUNCH_AFTER) warnings.push(`Chấm về muộn hơn ca ${late} phút, có thể là lượt của lần vào làm sau, kiểm tra lại`);
    if (hours.noRate) warnings.push('Có khung giờ chưa khai hệ số, đang tính × 1');
    return { ...hours, slots: slotsOf(counted), presence: { ...presence, atShiftEnd: late > PUNCH_AFTER }, warnings }; // atShiftEnd: phải xem và chốt riêng, không tick hàng loạt
  }
  const warnings = [], both = here.map(r => ({ start: Math.max(reg.start, r.start), end: Math.min(reg.end, r.end) })).filter(r => r.end > r.start), ranges = subtract(both, windows);
  let rest = request.breakMinutes;
  if (presence.odd) warnings.push('Số lượt chấm bị lẻ, kiểm tra lại giờ');
  if (presence.atShiftEnd) warnings.push('Giờ vào làm thêm là lượt bấm lúc tan ca, kiểm tra lại');
  if (presence.single) warnings.push('Chỉ có một lượt chấm công');
  else if (!here.length && !presence.odd) warnings.push('Không có giờ chấm');
  else if (!ranges.length) warnings.push('Không có giờ chấm trong lúc làm thêm');
  else {
    if (both.at(-1).end < reg.end) warnings.push('Về sớm hơn đăng ký');
    if (both[0].start > reg.start) warnings.push('Đến muộn hơn đăng ký');
    const away = both.slice(1).reduce((s, r, i) => s + r.start - both[i].end, 0); // đã chấm ra lúc nghỉ thì không trừ giờ nghỉ hai lần
    if (away > 0) { warnings.push(`Có ra ngoài ${away} phút giữa giờ`); rest = Math.max(0, rest - away); }
  }
  if (rosterMissing(request.workDate, ctx)) warnings.push('Tuần này chưa có lịch phân ca, kiểm tra lại hệ số');
  const calc = applyMinimum(computeHours(request.workDate, ranges, ctx, config, ranges.length ? rest : 0), config);
  if (calc.tooShort) warnings.push(`Dưới mức tối thiểu ${config.minMinutes} phút`);
  if (calc.noRate) warnings.push('Có khung giờ chưa khai hệ số, đang tính × 1');
  return { ...calc, slots: slotsOf(ranges), presence, warnings };
}
// Nhân Sự nhập tay giờ thực tế (máy chấm công lỗi): vẫn trong khoảng đăng ký.
function computeManual(request, manual, { ctx, config }) {
  const startTime = String(manual?.startTime || ''), endTime = String(manual?.endTime || ''), reason = String(manual?.reason || '').trim().slice(0, 300);
  if (!isTime(startTime) || !isTime(endTime)) throw new HttpError(400, 'Vui lòng nhập đúng giờ bắt đầu và giờ kết thúc thực tế');
  if (!reason) throw new HttpError(400, 'Vui lòng nhập lý do sửa giờ');
  const reg = rangeOf(request); let start = toMin(startTime), end = toMin(endTime);
  if (start < reg.start && start + DAY < reg.end) start += DAY;
  while (end <= start) end += DAY;
  if (start < reg.start || end > reg.end) throw new HttpError(400, `Giờ thực tế phải nằm trong giờ đăng ký (${request.startTime} – ${request.endTime})`);
  const shift = isHolidayShift(request), ranges = shift ? intersect([{ start, end }], holidayShiftWindows(request.workDate, ctx)) : subtract([{ start, end }], shiftWindows(request.workDate, ctx));
  const calc = shift ? computeHours(request.workDate, ranges, ctx, config, 0, 'HOLIDAY_SHIFT') : applyMinimum(computeHours(request.workDate, ranges, ctx, config, request.breakMinutes), config);
  return { ...calc, slots: slotsOf(ranges), manual: { startTime, endTime, reason } };
}

// Đơn mới: { workDate, startTime, endTime, breakMinutes, category, content }.
function validateRequest(body, { ctx, config, today, mine }) {
  const workDate = String(body?.workDate || ''), startTime = String(body?.startTime || ''), endTime = String(body?.endTime || '');
  if (!isDay(workDate)) throw new HttpError(400, 'Vui lòng chọn ngày làm thêm');
  if (!isTime(startTime) || !isTime(endTime) || startTime === endTime) throw new HttpError(400, 'Vui lòng nhập đúng Từ Giờ và Đến Giờ');
  const content = String(body?.content || '').trim().slice(0, 500);
  if (!content) throw new HttpError(400, 'Vui lòng nhập Lý Do Làm Thêm');
  if (body?.category !== undefined && !Object.hasOwn(CATEGORIES, String(body.category))) throw new HttpError(400, 'Vui lòng chọn Loại Làm Thêm');
  if (workDate < addDays(today, -config.lateDays)) throw new HttpError(400, `Chỉ được nộp đơn muộn nhất ${config.lateDays} ngày sau ngày làm thêm`);
  if (workDate > addDays(today, 92)) throw new HttpError(400, 'Chỉ đăng ký trước tối đa 3 tháng');
  const range = rangeOf({ startTime, endTime }), breakMinutes = Number(body?.breakMinutes || 0);
  if (range.end - range.start > 16 * 60) throw new HttpError(400, 'Mỗi đơn tối đa 16 giờ');
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes >= range.end - range.start) throw new HttpError(400, 'Số phút nghỉ giữa giờ không hợp lệ');
  if (overlaps(range, shiftWindows(workDate, ctx))) throw new HttpError(400, 'Giờ đăng ký trùng với giờ làm việc theo ca hoặc giờ hành chính của bạn');
  const clash = (mine || []).find(r => !isHolidayShift(r) && ['PENDING', 'APPROVED', 'SETTLED'].includes(r.status) && Math.abs(Date.parse(r.workDate) - Date.parse(workDate)) <= 86400000
    && overlaps(range, [rangeOf(r)].map(x => { const k = Math.round((Date.parse(r.workDate) - Date.parse(workDate)) / 86400000) * DAY; return { start: x.start + k, end: x.end + k }; })));
  if (clash) throw new HttpError(409, `Trùng giờ với đơn làm thêm ngày ${clash.workDate.split('-').reverse().join('/')} (${clash.startTime} – ${clash.endTime})`);
  return { workDate, startTime, endTime, breakMinutes, category: categoryOf(body), content };
}
// Số giờ đã làm thêm: đơn đã chốt lấy giờ thực tế, đơn còn chờ lấy giờ đăng ký.
function usedHours(requests, prefix, exceptId) {
  return round2(requests.filter(r => r.id !== exceptId && !isHolidayShift(r) && r.workDate.startsWith(prefix)).reduce((s, r) => {
    if (r.status === 'SETTLED') return s + (r.result?.hours || 0);
    if (!['PENDING', 'APPROVED'].includes(r.status)) return s;
    const x = rangeOf(r); return s + (x.end - x.start - (r.breakMinutes || 0)) / 60;
  }, 0));
}

// ===== Quỹ nghỉ bù: không lưu số dư, luôn tính từ đơn làm thêm đã chốt Nghỉ Bù (cộng) và đơn nghỉ loại Nghỉ Bù (trừ) =====
const COMP_LEAVES = new Set(['COMP', 'COMP_HOURLY']);
// Giờ nghỉ bù còn tồn từ trước khi dùng phần mềm (v33.47), Nhân Sự khai bằng file phép, lưu ở quỹ phép: compOpening { hours, expiresOn, day }.
const openingOf = (balances, code) => (balances || []).filter(b => b.employeeCode === code && b.compOpening?.hours > 0).map(b => ({ id: `ton-${b.year}`, day: b.compOpening.day, hours: b.compOpening.hours, expiresOn: b.compOpening.expiresOn || null }));
const creditsOf = (requests, opening = []) => [...opening, ...requests.filter(r => r.status === 'SETTLED' && ['COMP', 'SPLIT'].includes(r.settlement) && r.compHours > 0).map(r => ({ id: r.id, workDate: r.workDate, category: categoryOf(r), day: r.settledDay, hours: r.compHours, expiresOn: r.compExpiresOn || null }))];
// Giờ nghỉ bù của một đơn chia đều theo từng ngày phải làm: đơn vắt qua cuối tháng vẫn dùng được phần hết hạn cuối tháng đó cho các ngày trong hạn.
// Đơn trước v33.91 không lưu holidayDays thì tính theo danh mục ngày lễ (publicHolidays).
function leaveDays(l, publicHolidays) {
  const to = l.toDate || l.fromDate, sat = new Map((l.saturdayDays || []).map((d, i) => [d, Number(l.saturdayCredits?.[i]) || 1])), out = [];
  for (const day of attendance.listDatesInRange(l.fromDate, to)) { const dow = new Date(`${day}T00:00:00`).getDay(), weekend = dow === 0 || dow === 6; if ((weekend ? sat.has(day) : !(l.offDays || []).includes(day)) && !(l.holidayDays ? l.holidayDays.includes(day) : l.holidayDays === undefined && attendance.isHolidayDate(day, publicHolidays)) && !(l.keptDays || []).includes(day)) out.push([day, weekend ? sat.get(day) : 1]); }
  return out;
}
const debitsOf = (leaves, publicHolidays) => leaves.filter(l => COMP_LEAVES.has(l.leaveType) && ['PENDING', 'APPROVED'].includes(l.status)).map(l => ({ id: l.id, day: l.fromDate, until: l.toDate || l.fromDate, hours: l.compHours || 0, status: l.status, days: leaveDays(l, publicHolidays) }));
// Trừ đơn nghỉ theo thứ tự ngày, dùng phần sắp hết hạn trước. shortfall > 0: quỹ không đủ.
function allocate(credits, debits) {
  const pools = credits.map(c => ({ ...c, left: c.hours, takes: [] })).sort((a, b) => (a.expiresOn || '9999').localeCompare(b.expiresOn || '9999'));
  let shortfall = 0;
  for (const d of [...debits].sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id)) {
    const parts = d.days?.length ? d.days : [[d.until || d.day, 1]], weight = parts.reduce((s, x) => s + x[1], 0); let rest = d.hours;
    parts.forEach(([day, w], i) => {
      let need = i === parts.length - 1 ? rest : round2(d.hours * w / weight); rest = round2(rest - need);
      for (const p of pools) {
        if (need <= 0.001) break;
        if (p.left <= 0 || (p.expiresOn && p.expiresOn < day)) continue; // còn hạn tới đúng ngày nghỉ
        const take = Math.min(p.left, need); p.left = round2(p.left - take); need = round2(need - take); p.takes.push({ id: d.id, hours: take });
      }
      if (need > 0.001) shortfall = round2(shortfall + need);
    });
  }
  return { pools, shortfall };
}
// Giờ còn lại chia theo hạn: hết tháng này, hết tháng sau, kiểm kê có hạn xa hơn (tháng 3 năm sau), còn lại là hạn khác hoặc không hạn. Bốn phần cộng lại bằng số còn lại.
function bucketsOf(live, today) {
  const [y, m] = today.split('-').map(Number), ends = [monthEnd(y, m), monthEnd(y, m + 1)], out = { thisMonth: 0, nextMonth: 0, stocktake: 0, other: 0 }, dues = new Map(); // dues: kiểm kê hai năm liền nhau thì ghi rõ từng hạn
  for (const p of live) { const k = p.expiresOn && p.expiresOn <= ends[0] ? 'thisMonth' : p.expiresOn && p.expiresOn <= ends[1] ? 'nextMonth' : p.expiresOn && p.category === 'STOCKTAKE' ? 'stocktake' : 'other'; out[k] = round2(out[k] + p.left); if (k === 'stocktake') dues.set(p.expiresOn, round2((dues.get(p.expiresOn) || 0) + p.left)); }
  return { ...out, dues: [...dues].sort().map(([expiresOn, hours]) => ({ expiresOn, hours })) };
}
function compBalance(credits, debits, today) {
  const { pools, shortfall } = allocate(credits, debits);
  const live = pools.filter(p => p.left > 0 && (!p.expiresOn || p.expiresOn >= today)), sum = (l, k) => round2(l.reduce((s, x) => s + x[k], 0));
  return { credited: sum(credits, 'hours'), used: sum(debits, 'hours'), expired: sum(pools.filter(p => p.left > 0 && p.expiresOn && p.expiresOn < today), 'left'), left: sum(live, 'left'), nextExpiry: live.find(p => p.expiresOn)?.expiresOn || null, shortfall, buckets: bucketsOf(live, today) };
}
// Đơn nghỉ bù đang nhập sẽ lấy từ phần nào: [{ day, category, expiresOn, have, take, left }], phần hết hạn sớm đứng trước.
function compPlan(credits, debits, debit) {
  const { pools } = allocate(credits, [...debits, debit]);
  return pools.map(p => ({ id: p.id, workDate: p.workDate || null, day: p.day, category: p.category || null, expiresOn: p.expiresOn, take: round2(p.takes.filter(t => t.id === debit.id).reduce((s, t) => s + t.hours, 0)), left: p.left }))
    .filter(p => p.take > 0 || (p.left > 0 && (!p.expiresOn || p.expiresOn >= debit.day))).map(p => ({ ...p, have: round2(p.take + p.left) }));
}

// Đơn có làm vào ngày này không (đơn qua đêm tính cả ngày hôm sau). Dùng để không trả hai lần với ngày công ghi tay "Tăng ca".
const worksOn = (r, day) => r.workDate === day || (addDays(r.workDate, 1) === day && rangeOf(r).end > DAY);
// Chia theo cách chốt: hệ số vào lương của từng khung giờ, và số giờ cộng nghỉ bù.
const payRateOf = (band, r) => (r.settlement === 'SPLIT' ? Math.min(band.rate, Number(r.payRate) || 1) : band.rate);
const restHours = (bands, payRate) => round2((bands || []).reduce((s, b) => s + b.minutes * Math.max(0, b.rate - payRate), 0) / 60);
// Lương làm thêm của một người trong một kỳ: gộp theo hệ số trả lương và hệ số gốc (base: để vào đúng dòng 150/200/300). hourlyRate: đồng/giờ.
function payLines(requests, hourlyRate) {
  const byRate = new Map();
  for (const r of requests) for (const b of r.result?.bands || []) { const rate = payRateOf(b, r), k = `${b.rate}|${rate}`, x = byRate.get(k) || { rate, base: b.rate, minutes: 0 }; x.minutes += b.minutes; byRate.set(k, x); }
  return [...byRate.values()].sort((a, b) => a.base - b.base || a.rate - b.rate).map(({ rate, base, minutes }) => ({ rate, base, hours: round2(minutes / 60), amount: (minutes / 60) * rate * hourlyRate }));
}

module.exports = {
  leaveDays,
  SETTLE, CATEGORIES, categoryOf, compExpiry, compPlan, payRateOf, restHours, monthEnd,
  openingOf, holidayShiftWindows, isHolidayShift, doubleCounted, DAY_TYPES, DEFAULT_CONFIG, COMP_LEAVES, resolveConfig, cleanConfig, rangeOf, dayTypeOf, computeHours, computeActual, computeManual, validateRequest, usedHours, creditsOf, debitsOf, compBalance, payLines, worksOn, addDays, addMonths, round2, isDay
};
