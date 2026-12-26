// jobs/attendanceClockSync.js — Lấy dữ liệu máy chấm công từ CSDL đối tác (lib/attendanceSource.js) vào bản ghi công. Lần chấm đầu
// trong ngày = giờ đến, lần cuối = giờ về. 10 phút/lần lấy hôm qua + hôm nay; mỗi giờ lấy lại 7 ngày vì máy mất mạng gửi trễ.
// Chạy lại bao nhiêu lần cũng ra cùng kết quả (ghi theo nhân viên + ngày, không cộng dồn).
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, createForCollection, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const { queryAttendance, getAttendanceRecord } = require('../lib/attendanceStore');
const { getSourceConfig, fetchPunchDays } = require('../lib/attendanceSource');
const attendance = require('../lib/attendance');
const { unitOf } = require('../lib/attendanceBoard');
const { findLockedPayrollPeriodForDate } = require('../lib/payroll');

const STATE_KEY = 'attendanceSyncState';
const FULL_EVERY_MS = 60 * 60 * 1000;
const FULL_DAYS = 7;
const FORCE_DAYS = 31; // bấm Đồng Bộ Ngay
const RETRY_DAYS = 14; // ngày lỗi/chưa có dữ liệu thì lấy lại trong chừng này ngày
const MAX_BACKFILL_DAYS = 62;
const CHECK_EVERY = 200; // cứ chừng này lượt ghi thì đọc lại kỳ lương và gia hạn lượt chạy
const CLAIM_MS = 20 * 60 * 1000; // tiến trình khác đang chạy (bấm Đồng Bộ Ngay) thì chờ; quá hạn coi như đã chết
const MAX_UNMATCHED = 200;

function shiftDay(day, delta) {
  const [y, m, d] = day.split('-').map(Number);
  return attendance.localDateStr(new Date(y, m - 1, d + delta));
}
const cleanCode = (v) => String(v ?? '').trim();

// Gộp các dòng cùng nhân viên + ngày (chấm ở nhiều điểm trong ngày), giữ điểm của lần chấm đầu.
function mergePunchDays(rows) {
  const out = new Map();
  for (const row of rows) {
    const code = cleanCode(row.EmployeeCode).toUpperCase();
    const key = `${code}|${row.WorkDate}|${code ? '' : cleanCode(row.StoreCode)}`;
    const cur = out.get(key);
    const next = { employeeCode: code, storeCode: cleanCode(row.StoreCode), workDate: row.WorkDate, first: row.FirstAt, last: row.LastAt, punches: Number(row.Punches) || 0, status: cleanCode(row.Status) };
    if (!cur) { out.set(key, next); continue; }
    cur.punches += next.punches;
    if (next.first < cur.first) { cur.first = next.first; cur.storeCode = next.storeCode; }
    if (next.last > cur.last) cur.last = next.last;
  }
  return [...out.values()];
}
// Mã Điểm đang khai ở HWS: siêu thị (1 siêu thị có thể nhiều mã) + địa điểm HO.
function buildPlaceByCode(storeExternalCodes, hoLocationCodes) {
  const out = new Map();
  for (const map of [storeExternalCodes, hoLocationCodes]) {
    for (const [name, raw] of Object.entries(map || {})) String(raw || '').split(',').map(s => s.trim()).filter(Boolean).forEach(c => { if (!out.has(c)) out.set(c, name); });
  }
  return out;
}

async function claim(force) {
  await setAppDataValueIfMissing(STATE_KEY, {});
  let got = null;
  await withLockedAppDataValue(STATE_KEY, (cur) => {
    const s = cur || {};
    if (s.runningSince && Date.now() - new Date(s.runningSince).getTime() < CLAIM_MS) return s;
    got = s;
    return { ...s, runningSince: new Date().toISOString() };
  });
  return got;
}
const keepClaim = () => withLockedAppDataValue(STATE_KEY, (cur) => ({ ...(cur || {}), runningSince: new Date().toISOString() }));
const saveState = (patch) => withLockedAppDataValue(STATE_KEY, (cur) => ({ ...(cur || {}), ...patch, runningSince: null }));

async function runAttendanceSync({ force = false } = {}) {
  const cfg = await getSourceConfig();
  if (!cfg.passwordEnc || (!cfg.enabled && !force)) return { skipped: true, message: 'Chưa bật đồng bộ máy chấm công' };
  const state = await claim();
  if (!state) return { skipped: true, message: 'Đang có một lượt đồng bộ khác chạy' };
  const startedAt = new Date();
  try {
    const today = attendance.localDateStr(startedAt);
    const sourceKey = ['host', 'database', 'view', 'syncFrom', 'colStore', 'colEmployee', 'colTime'].map(k => cfg[k]).join('|');
    const sameSource = state.sourceKey === sourceKey;
    const isFull = force || !sameSource || !state.lastFullAt || startedAt - new Date(state.lastFullAt) >= FULL_EVERY_MS;
    let from = shiftDay(today, !sameSource ? -MAX_BACKFILL_DAYS : force ? -FORCE_DAYS : isFull ? -FULL_DAYS : -1);
    // Mất kết nối nhiều ngày rồi có lại, hoặc lượt trước có ngày lỗi: lấy tiếp từ chỗ dở.
    if (isFull && state.coveredTo && state.coveredTo < from) from = shiftDay(state.coveredTo, 1);
    if (from < shiftDay(today, -MAX_BACKFILL_DAYS)) from = shiftDay(today, -MAX_BACKFILL_DAYS);
    if (from < cfg.syncFrom) from = cfg.syncFrom;
    const days = from <= today ? mergePunchDays(await fetchPunchDays(cfg, from, shiftDay(today, 1))) : [];

    let payrollPeriods;
    const [profiles, users, hrProcesses, hoConfig, publicHolidays, shiftTemplates, storeExternalCodes, hoLocationCodes, stores, periods, existingList] = await Promise.all([
      getAppDataValue('employeeProfiles'), getAppDataValue('users'), getAllForCollection('hrProcesses'), getAppDataValue('attendanceHoConfig'),
      getAppDataValue('publicHolidays'), getAppDataValue('shiftTemplates'), getAppDataValue('storeExternalCodes'), getAppDataValue('hoLocationCodes'), getAppDataValue('stores'),
      getAllForCollection('payrollPeriods'), queryAttendance({ from, to: today })
    ]);
    payrollPeriods = periods;
    const shiftRoster = (await getAllForCollection('shiftRoster')).filter(r => r.workDate >= from && r.workDate <= today);
    const appData = { attendanceHoConfig: hoConfig, publicHolidays, shiftTemplates, shiftRoster };
    const places = buildPlaceByCode(storeExternalCodes, hoLocationCodes);
    const profileByCode = new Map((profiles || []).map(p => [String(p.employeeCode || '').toUpperCase(), p]));
    const existing = new Map(existingList.map(r => [`${r.employeeCode}|${r.workDate}`, r]));
    const modelByCode = new Map();
    const result = { days: days.length, written: 0, lockedDays: 0, errors: 0 };
    const errorDays = new Set();
    const badDays = new Set(); // ngày bỏ qua vì kỳ lương đã chốt hoặc ghi lỗi: chưa đủ dữ liệu để kết luận ai vắng
    const unitsByDay = new Map(); // ngày → đơn vị có ít nhất 1 lượt chấm khớp nhân viên
    const unmatched = [];
    const miss = (d, reason) => unmatched.push({ storeCode: d.storeCode, employeeCode: d.employeeCode, workDate: d.workDate, first: d.first, punches: d.punches, reason });

    for (const d of days) {
      if (!d.employeeCode) { miss(d, d.status || 'Máy chấm công chưa gắn Mã Nhân Viên'); continue; }
      const profile = profileByCode.get(d.employeeCode);
      if (!profile) { miss(d, 'Mã Nhân Viên không có trong Hồ Sơ Nhân Sự'); continue; }
      const code = profile.employeeCode;
      if (!modelByCode.has(code)) modelByCode.set(code, attendance.resolveWorkModelForEmployeeCode(code, { employeeProfiles: [profile], users, hrProcesses }));
      const model = modelByCode.get(code);
      if (!model) { miss(d, profile.status === 'INACTIVE' ? 'Nhân viên đã nghỉ việc' : 'Hồ sơ chưa liên kết tài khoản'); continue; }
      if (!unitsByDay.has(d.workDate)) unitsByDay.set(d.workDate, new Set());
      unitsByDay.get(d.workDate).add(unitOf(model.workModel, model.dept));
      if (!places.has(d.storeCode)) miss(d, 'Mã Điểm chưa khai báo ở Danh Mục (vẫn tính công)');
      if (findLockedPayrollPeriodForDate(payrollPeriods, d.workDate)) { result.lockedDays++; badDays.add(d.workDate); continue; }
      const build = (rec) => attendance.applyClockDay(rec, { ...d, employeeCode: code, place: places.get(d.storeCode) || '' }, model, appData);
      if (!build(existing.get(`${code}|${d.workDate}`))) continue; // không có gì đổi
      try {
        await withAppLock(`attendanceRecords:${code}:${d.workDate}`, async () => {
          const fresh = await getAttendanceRecord(code, d.workDate);
          const next = build(fresh);
          if (!next) return;
          // Dựng lại từ bản mới nhất trong khoá dòng: Nhân Sự có thể vừa sửa tay.
          if (fresh) await withLockedRecordForCollection('attendanceRecords', fresh.id, (cur) => build(cur) || cur);
          else await createForCollection('attendanceRecords', () => next, { skipExisting: true });
          result.written++;
        });
        if (result.written && result.written % CHECK_EVERY === 0) { payrollPeriods = await getAllForCollection('payrollPeriods'); await keepClaim(); }
      } catch (err) {
        result.errors++;
        errorDays.add(d.workDate); badDays.add(d.workDate);
        if (result.errors <= 3) console.error(`⛔ jobs/attendanceClockSync: không ghi được công ${code} ngày ${d.workDate} —`, err.message);
      }
    }
    // Ngày đã qua, có dữ liệu và ghi trọn: đủ căn cứ kết luận ai vắng (lib/attendanceBoard.js).
    const goodDays = [...unitsByDay.keys()].filter(d => d < today && !badDays.has(d));
    const oldDays = (state.dataDays || []).filter(d => sameSource || d < from || badDays.has(d)); // đổi nguồn: tính lại khoảng vừa lấy
    const dataDays = [...new Set([...oldDays, ...goodDays])].filter(d => !errorDays.has(d) && d >= shiftDay(today, -400)).sort();
    // Siêu thị/khối HO không có lượt chấm nào trong ngày: nhiều khả năng máy mất mạng, chờ máy gửi bù.
    const silentUnits = Object.fromEntries(Object.entries(state.silentUnits || {}).filter(([d]) => dataDays.includes(d) && !goodDays.includes(d)));
    for (const d of goodDays) { const silent = ['HO', ...(stores || [])].filter(u => !unitsByDay.get(d).has(u)); if (silent.length) silentUnits[d] = silent; }
    // Lấy trọn tới ngày nào: dừng ở ngày đầu tiên lỗi hoặc không có lượt chấm nào khớp nhân viên.
    const yesterday = shiftDay(today, -1);
    let coveredTo = state.coveredTo || null;
    if (!sameSource || !coveredTo || from <= shiftDay(coveredTo, 1)) {
      coveredTo = yesterday;
      for (let d = from; d <= yesterday; d = shiftDay(d, 1)) if (errorDays.has(d) || !unitsByDay.has(d)) { coveredTo = shiftDay(d, -1); break; }
      if (coveredTo < shiftDay(today, -RETRY_DAYS)) coveredTo = shiftDay(today, -RETRY_DAYS);
    }
    unmatched.sort((a, b) => b.workDate.localeCompare(a.workDate));
    const at = new Date().toISOString();
    // Lượt này không xem những ngày trước đó: giữ các dòng chưa khớp cũ, bấm Đồng Bộ Ngay thì xét lại đủ 31 ngày.
    const kept = (state.unmatched || []).filter(u => u.workDate < from && u.workDate >= shiftDay(today, -FORCE_DAYS));
    await saveState({
      lastRunAt: at, lastOkAt: startedAt.toISOString(), lastError: null, silentUnits, lastResult: result, unmatched: [...unmatched, ...kept].slice(0, MAX_UNMATCHED),
      unmatchedTotal: unmatched.length + kept.length, sourceKey,
      dataDays, coveredTo, ...(isFull ? { lastFullAt: at } : {})
    });
    if (result.written) console.log(`✅ jobs/attendanceClockSync: ghi ${result.written} ngày công (${unmatched.length} dòng chưa khớp).`);
    return { ok: true, ...result, unmatched: unmatched.length };
  } catch (err) {
    console.error('⛔ jobs/attendanceClockSync: lỗi lấy dữ liệu máy chấm công —', err.message);
    await saveState({ lastRunAt: new Date().toISOString(), lastError: err.message }).catch(() => {});
    return { ok: false, error: err.message };
  }
}

module.exports = { runAttendanceSync, STATE_KEY, mergePunchDays, buildPlaceByCode };
