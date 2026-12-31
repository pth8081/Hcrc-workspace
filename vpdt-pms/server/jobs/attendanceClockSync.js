// jobs/attendanceClockSync.js — Lấy dữ liệu máy chấm công từ CSDL đối tác (lib/attendanceSource.js) vào bản ghi công. Mỗi lượt chấm
// được xếp vào đúng ca (ca đêm tính cho ngày bắt đầu ca, xem attendance.assignPunches()), lượt đầu của ca = giờ đến, lượt cuối = giờ về. 10 phút/lần lấy hôm qua + hôm nay; mỗi giờ lấy lại 7 ngày vì máy mất mạng gửi trễ.
// Chạy lại bao nhiêu lần cũng ra cùng kết quả (ghi theo nhân viên + ngày, không cộng dồn).
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, createForCollection, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const { queryAttendance, getAttendanceRecord } = require('../lib/attendanceStore');
const { queryRoster } = require('../lib/rosterStore');
const { getSourceConfig, fetchPunches } = require('../lib/attendanceSource');
const { savePunches } = require('../lib/attendancePunchStore');
const attendance = require('../lib/attendance');
const { unitOf } = require('../lib/attendanceBoard');
const { findLockedPayrollPeriodForDate } = require('../lib/payroll');
const { notifyUsers } = require('../lib/notifications');

const STATE_KEY = 'attendanceSyncState';
const FULL_EVERY_MS = 60 * 60 * 1000;
const FULL_DAYS = 7;
const FORCE_DAYS = 31; // bấm Đồng Bộ Ngay
const RETRY_DAYS = 14; // ngày lỗi/chưa có dữ liệu thì lấy lại trong chừng này ngày
const MAX_BACKFILL_DAYS = 62;
const CHECK_EVERY = 200; // cứ chừng này lượt ghi thì đọc lại kỳ lương và gia hạn lượt chạy
const CLAIM_MS = 20 * 60 * 1000; // tiến trình khác đang chạy (bấm Đồng Bộ Ngay) thì chờ; quá hạn coi như đã chết
const MAX_UNMATCHED = 200;
const MAX_RECHECK_TRIES = 10; // ngày ghi lỗi khi tính lại theo lịch vừa up: thử lại chừng này lượt

function shiftDay(day, delta) {
  const [y, m, d] = day.split('-').map(Number);
  return attendance.localDateStr(new Date(y, m - 1, d + delta));
}
const cleanCode = (v) => String(v ?? '').trim();

// Lượt chấm theo nhân viên: Map(mã → [{ at, storeCode, status }]) tăng dần theo giờ; dòng chưa gắn mã nhân viên nằm ở khoá ''.
function groupPunches(rows) {
  const out = new Map();
  for (const r of rows) {
    const code = cleanCode(r.EmployeeCode).toUpperCase();
    if (!out.has(code)) out.set(code, []);
    out.get(code).push({ at: r.PunchAt, storeCode: cleanCode(r.StoreCode), status: cleanCode(r.Status) });
  }
  out.forEach(list => list.sort((a, b) => a.at.localeCompare(b.at)));
  return out;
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
// retry: còn ngày ghi lỗi thì hẹn lại thay vì xoá hẹn.
const saveState = (patch, doneRecheck, retry = null) => withLockedAppDataValue(STATE_KEY, (cur) => ({ ...(cur || {}), ...patch, runningSince: null, ...(doneRecheck && cur?.recheckFrom?.at === doneRecheck.at ? { recheckFrom: retry } : {}) }));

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
    const recheck = state.recheckFrom || null; // siêu thị vừa up lịch cho ngày đã qua: xét lại từ ngày đó (routes/shiftRosterImport.js)
    const isFull = force || recheck || !sameSource || !state.lastFullAt || startedAt - new Date(state.lastFullAt) >= FULL_EVERY_MS;
    let from = shiftDay(today, !sameSource ? -MAX_BACKFILL_DAYS : force ? -FORCE_DAYS : isFull ? -FULL_DAYS : -1);
    // Mất kết nối nhiều ngày rồi có lại, hoặc lượt trước có ngày lỗi: lấy tiếp từ chỗ dở.
    if (isFull && state.coveredTo && state.coveredTo < from) from = shiftDay(state.coveredTo, 1);
    if (recheck && recheck.from < from) from = recheck.from;
    if (from < shiftDay(today, -MAX_BACKFILL_DAYS)) from = shiftDay(today, -MAX_BACKFILL_DAYS);
    if (from < cfg.syncFrom) from = cfg.syncFrom;
    // Lấy lùi thêm 1 ngày: ca đêm hôm trước tan vào sáng ngày `from`.
    const rawPunches = from <= today ? await fetchPunches(cfg, shiftDay(from, -1), shiftDay(today, 1)) : [];
    const punches = groupPunches(rawPunches);

    let payrollPeriods;
    const [profiles, users, hrProcesses, hoConfig, publicHolidays, shiftTemplates, storeExternalCodes, hoLocationCodes, stores, periods, existingList] = await Promise.all([
      getAppDataValue('employeeProfiles'), getAppDataValue('users'), getAllForCollection('hrProcesses'), getAppDataValue('attendanceHoConfig'),
      getAppDataValue('publicHolidays'), getAppDataValue('shiftTemplates'), getAppDataValue('storeExternalCodes'), getAppDataValue('hoLocationCodes'), getAppDataValue('stores'),
      getAllForCollection('payrollPeriods'), queryAttendance({ from: shiftDay(from, -1), to: today })
    ]);
    payrollPeriods = periods;
    const shiftRoster = (await queryRoster({ from: shiftDay(from, -2), to: shiftDay(today, 1) })).filter(r => r.status !== 'CANCELLED');
    const rosterByKey = new Map(shiftRoster.map(r => [`${r.employeeCode}|${r.workDate}`, r]));
    const appData = { attendanceHoConfig: hoConfig, publicHolidays, shiftTemplates, shiftRoster, restamp: force };
    const places = buildPlaceByCode(storeExternalCodes, hoLocationCodes);
    const profileByCode = new Map(require('../lib/workIdentity').withAccounts(profiles || [], users || []).map(p => [String(p.employeeCode || '').toUpperCase(), p]));
    const existing = new Map(existingList.map(r => [`${r.employeeCode}|${r.workDate}`, r]));
    const existingByCode = new Map();
    existingList.forEach(r => { if (!existingByCode.has(r.employeeCode)) existingByCode.set(r.employeeCode, []); existingByCode.get(r.employeeCode).push(r); });
    const result = { days: 0, written: 0, lockedDays: 0, errors: 0 };
    const errorDays = new Set();
    const badDays = new Set(); // ngày bỏ qua vì kỳ lương đã chốt hoặc ghi lỗi: chưa đủ dữ liệu để kết luận ai vắng
    const unitsByDay = new Map(); // ngày → đơn vị có ít nhất 1 lượt chấm khớp nhân viên
    const unmatched = [];
    // Lượt chưa khớp: gộp theo mã + điểm + ngày.
    const missed = new Map();
    const miss = (code, list, reason) => list.forEach(p => {
      const workDate = p.at.slice(0, 10), key = `${code}|${p.storeCode}|${workDate}|${reason}`;
      if (workDate < from) return;
      if (missed.has(key)) { missed.get(key).punches++; return; }
      const item = { storeCode: p.storeCode, employeeCode: code, workDate, first: p.at, punches: 1, reason };
      missed.set(key, item); unmatched.push(item);
    });
    const lateClocks = []; // ngày đã bị trừ lương vì vắng, nay máy gửi bù giờ chấm
    const save = async (code, workDate, build) => {
      if (!build(existing.get(`${code}|${workDate}`))) return; // không có gì đổi
      try {
        await withAppLock(`attendanceRecords:${code}:${workDate}`, async () => {
          const fresh = await getAttendanceRecord(code, workDate);
          const next = build(fresh);
          if (!next) return;
          // Dựng lại từ bản mới nhất trong khoá dòng: Nhân Sự có thể vừa sửa tay.
          if (fresh) await withLockedRecordForCollection('attendanceRecords', fresh.id, (cur) => build(cur) || cur);
          else await createForCollection('attendanceRecords', () => next, { skipExisting: true });
          result.written++;
          if (attendance.absenceHasClock(next) && !attendance.absenceHasClock(fresh)) lateClocks.push(`${code} ngày ${workDate.split('-').reverse().join('/')}`);
        });
        if (result.written && result.written % CHECK_EVERY === 0) { payrollPeriods = await getAllForCollection('payrollPeriods'); await keepClaim(); }
      } catch (err) {
        result.errors++;
        errorDays.add(workDate); badDays.add(workDate);
        if (result.errors <= 3) console.error(`⛔ jobs/attendanceClockSync: không ghi được công ${code} ngày ${workDate} —`, err.message);
      }
    };

    let people = 0;
    for (const [rawCode, list] of punches) {
      if (++people % 50 === 0) await new Promise(r => setImmediate(r)); // nhường cho người đang dùng ứng dụng
      if (!rawCode) { list.forEach(p => miss('', [p], p.status || 'Máy chấm công chưa gắn Mã Nhân Viên')); continue; }
      const profile = profileByCode.get(rawCode);
      if (!profile) { miss(rawCode, list, 'Mã Nhân Viên không có trong Hồ Sơ Nhân Sự'); continue; }
      const code = profile.employeeCode;
      const model = attendance.resolveWorkModelForEmployeeCode(code, { employeeProfiles: [profile], users, hrProcesses });
      if (!model) { miss(rawCode, list, profile.status === 'INACTIVE' ? 'Nhân viên đã nghỉ việc' : 'Hồ sơ chưa liên kết tài khoản'); continue; }
      miss(rawCode, list.filter(p => !places.has(p.storeCode)), 'Mã Điểm chưa khai báo ở Danh Mục (vẫn tính công)');
      const byDay = attendance.assignPunches(list.map(p => p.at), (day) => attendance.resolveDayShift(model.workModel, day, rosterByKey.get(`${code}|${day}`), appData, model.dept, code));
      const storeAt = new Map(list.map(p => [p.at, p.storeCode]));
      const dayOf = new Map(); // lượt chấm → ngày công
      for (const [workDate, times] of byDay) {
        times.forEach(t => dayOf.set(new Date(t.replace(' ', 'T')).toISOString(), workDate));
        // Ngày liền trước `from` chỉ ghi khi có lượt chấm sáng ngày `from` thuộc về nó, nếu không lượt đó mất ở cả hai ngày.
        if (workDate > today || workDate < cfg.syncFrom || (workDate < from && times.at(-1).slice(0, 10) < from)) continue;
        if (workDate >= from) {
          result.days++;
          if (!unitsByDay.has(workDate)) unitsByDay.set(workDate, new Set());
          unitsByDay.get(workDate).add(unitOf(model.workModel, model.dept));
        }
        if (findLockedPayrollPeriodForDate(payrollPeriods, workDate)) { result.lockedDays++; badDays.add(workDate); continue; }
        const storeCode = storeAt.get(times[0]); // lượt ghé buổi sáng trước ca đêm (nếu có) chỉ ảnh hưởng nơi chấm hiển thị
        await save(code, workDate, (rec) => attendance.applyClockDay(rec, { employeeCode: code, workDate, times, storeCode, place: places.get(storeCode) || '' }, model, { ...appData, shiftRoster: [rosterByKey.get(`${code}|${workDate}`)].filter(Boolean) }));
      }
      // Vừa phân ca đêm: lượt chấm sáng đã chuyển về ngày hôm trước, bản ghi cũ của ngày này phải làm trống. Chỉ làm khi lượt chấm đó
      // ghi được sang ngày kia (không thuộc kỳ lương đã chốt); nguồn thiếu dữ liệu thì không đụng tới.
      const movedOk = (at) => { const d = dayOf.get(at); return !!d && d >= cfg.syncFrom && d <= today && !findLockedPayrollPeriodForDate(payrollPeriods, d); };
      for (const rec of existingByCode.get(code) || []) {
        if (rec.workDate < from || byDay.has(rec.workDate) || findLockedPayrollPeriodForDate(payrollPeriods, rec.workDate)) continue;
        await save(code, rec.workDate, (cur) => (cur && cur.recordType === 'WORK' && !cur.manualTimes && cur.clockIn && movedOk(cur.clockIn) ? attendance.emptyClockDay(cur) : null));
      }
    }
    if (lateClocks.length) { // Nhân Sự xem lại, hệ thống không tự đổi quyết định
      const hr = (users || []).filter(u => u.active !== false && u.perms?.hrAttendanceManage).map(u => u.username);
      await notifyUsers(hr, 'EXPLAIN', `⚠️ ${lateClocks.length} ngày đã trừ lương nay có giờ chấm công`, `${lateClocks.slice(0, 5).join('; ')}${lateClocks.length > 5 ? '...' : ''}. Xem lại ở Quản Lý → Vắng Không Đơn, đúng là có đi làm thì bấm Bỏ Quyết Định.`, '/hrAttendance').catch(e => console.error('⛔ jobs/attendanceClockSync: không gửi được thông báo —', e.message));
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
      if (errorDays.has(shiftDay(from, -1))) coveredTo = shiftDay(from, -2);
      if (coveredTo < shiftDay(today, -RETRY_DAYS)) coveredTo = shiftDay(today, -RETRY_DAYS);
    }
    // Lưu lượt chấm gốc. Lỗi ở đây (ví dụ chưa chạy schema.sql) không làm hỏng việc tính công; jobs/attendancePunchArchive.js sẽ lưu bù.
    let archiveError = null;
    try { await savePunches(rawPunches, shiftDay(from, -1), shiftDay(today, 1)); } catch (err) { archiveError = err.message; console.error('⛔ jobs/attendanceClockSync: không lưu được lượt chấm gốc —', err.message); }
    unmatched.sort((a, b) => b.workDate.localeCompare(a.workDate));
    const at = new Date().toISOString();
    const failedFrom = recheck && [...errorDays].filter(d => d >= recheck.from).sort()[0];
    const retry = failedFrom && (recheck.tries || 0) < MAX_RECHECK_TRIES ? { ...recheck, from: failedFrom, tries: (recheck.tries || 0) + 1 } : null;
    // Lượt này không xem những ngày trước đó: giữ các dòng chưa khớp cũ, bấm Đồng Bộ Ngay thì xét lại đủ 31 ngày.
    const kept = (state.unmatched || []).filter(u => u.workDate < from && u.workDate >= shiftDay(today, -FORCE_DAYS));
    await saveState({
      lastRunAt: at, lastOkAt: startedAt.toISOString(), lastError: null, archiveError, silentUnits, lastResult: result, unmatched: [...unmatched, ...kept].slice(0, MAX_UNMATCHED),
      unmatchedTotal: unmatched.length + kept.length, sourceKey,
      dataDays, coveredTo, ...(isFull ? { lastFullAt: at } : {})
    }, recheck, retry);
    if (result.written) console.log(`✅ jobs/attendanceClockSync: ghi ${result.written} ngày công (${unmatched.length} dòng chưa khớp).`);
    return { ok: true, ...result, unmatched: unmatched.length };
  } catch (err) {
    console.error('⛔ jobs/attendanceClockSync: lỗi lấy dữ liệu máy chấm công —', err.message);
    await saveState({ lastRunAt: new Date().toISOString(), lastError: err.message }).catch(() => {});
    return { ok: false, error: err.message };
  }
}

module.exports = { runAttendanceSync, STATE_KEY, groupPunches, buildPlaceByCode };
