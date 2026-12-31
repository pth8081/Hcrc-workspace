// routes/shiftRosterImport.js — Lịch phân ca theo siêu thị và up lịch bằng Excel. Mount tại /api/shift-roster.
//   GET  /grid?store&from&to      -> bảng lịch (nhân viên × ngày)
//   GET  /template?store&from&to  -> file mẫu trống, có sẵn nhân viên
//   GET  /export?store&from&to    -> cùng mẫu đó, điền lịch đang có, để sửa hoặc đổi ngày rồi up lại
//   POST /parse?store             -> đọc file, so với lịch đang có, KHÔNG ghi
//   POST /apply                   -> { store, importId, items } ghi một phần (tối đa 200 ô), kiểm tra lại toàn bộ trong khoá
// Xem: quyền phân ca hoặc quyền up lịch của đúng siêu thị mình; Quản Lý Công/Phép và Quản Trị xem mọi siêu thị.
// Tải mẫu, xuất, up file: quyền hrShiftRosterImport (đúng siêu thị mình), Quản Lý Công/Phép, Quản Trị.
const express = require('express');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, withAppLock, withLockedRecordForCollection } = require('../lib/recordStore');
const { queryRoster, insertRosterBatch } = require('../lib/rosterStore');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { isCancelledQueuePlaceholder, resolveProfileDisplayName } = require('../lib/employeeProfile');
const { insertSystemLog } = require('../lib/systemLogStore');
const { sendCatchError } = require('../lib/errorResponse');
const { HttpError } = require('../lib/httpErrors');
const attendance = require('../lib/attendance');
const { assertRange, isDay, buildRosterWorkbook, parseRosterFile, planRoster } = require('../lib/shiftRosterImport');
const { receiveUpload } = require('./objectCatalogImport');
const { templatesForStore, leaveCellsOf } = require('../lib/shiftScope');
const leaveTypes = require('../lib/leaveTypes');

const router = express.Router();
const MAX_ITEMS = 200;
const MAX_GRID_DAYS = 62;
const SYNC_STATE_KEY = 'attendanceSyncState';

const companyWide = (u) => !!(u?.perms?.admin || (u?.perms?.hrAttendanceManage && hasModuleAccessServer(u, 'hrAttendanceManageTab')));
const canImport = (u) => companyWide(u) || !!u?.perms?.hrShiftRosterImport;
const canView = (u) => canImport(u) || !!u?.perms?.hrShiftRosterManage;

router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendance') || !hasModuleAccessServer(req.freshUser, 'hrAttendanceRosterTab') || !canView(req.freshUser)) {
    return res.status(403).json({ error: 'Bạn không có quyền xem lịch phân ca của siêu thị' });
  }
  next();
});
function requireImport(req, res, next) {
  if (!canImport(req.freshUser)) return res.status(403).json({ error: 'Bạn chưa được cấp quyền "Up Lịch Phân Ca Bằng File"' });
  next();
}

// Người không quản lý toàn công ty luôn bị ép về đúng siêu thị của mình, bất kể trình duyệt gửi gì.
async function resolveStore(req, requested) {
  const stores = (await getAppDataValue('stores')) || [];
  const store = companyWide(req.freshUser) ? String(requested || '').trim() : req.freshUser.dept;
  if (!store) throw new HttpError(400, 'Vui lòng chọn siêu thị');
  if (!stores.includes(store)) throw new HttpError(400, companyWide(req.freshUser) ? 'Siêu thị không có trong danh mục' : 'Tài khoản của bạn không thuộc siêu thị nào');
  return store;
}
// Nhân viên đang làm theo ca ở siêu thị này (kể cả người mới đang Onboarding).
async function loadStoreEmployees(req, store) {
  const [linkedProfiles, hrProcesses] = await Promise.all([getAppDataValue('employeeProfiles'), getAllForCollection('hrProcesses')]);
  const users = req.allUsers || [], profiles = require('../lib/workIdentity').withAccounts(linkedProfiles, users);
  const names = (p) => resolveProfileDisplayName(p, users.filter(u => u.username === p.username), hrProcesses.filter(x => x.id === p.processId));
  const employees = (profiles || []).filter(p => {
    if (!p.employeeCode || isCancelledQueuePlaceholder(p)) return false;
    const info = attendance.resolveWorkModelForEmployeeCode(p.employeeCode, { employeeProfiles: [p], users, hrProcesses });
    return info?.workModel === 'SHIFT_BASED' && info.dept === store;
  }).map(p => {
    const u = users.find(x => x.username === p.username), proc = hrProcesses.find(x => x.id === p.processId), left = attendance.findCompletedOffboardingForProfile(p, hrProcesses)?.lastWorkingDate;
    return { code: p.employeeCode, name: names(p) || '', title: String(u?.jobTitle || proc?.employeeJobTitle || p.jobTitle || ''), ...(isDay(p.joinDateAtHcrc) ? { from: p.joinDateAtHcrc } : {}), ...(isDay(left) ? { to: left } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.code.localeCompare(b.code));
  return { employees, nameOf: (code) => { const p = (profiles || []).find(x => x.employeeCode === code); return p ? names(p) || '' : ''; } };
}
async function loadPlanContext(store, cells) {
  const codes = [...new Set(cells.map(c => c.employeeCode))], days = cells.map(c => c.workDate).sort();
  if (!codes.length) return { store, roster: [], leaves: [], payrollPeriods: [], swappedAway: new Set() };
  const [roster, leaves, payrollPeriods, swaps] = await Promise.all([
    queryRoster({ from: days[0], to: days.at(-1), employeeCodes: codes }), getAllForCollection('leaveRequests'), getAllForCollection('payrollPeriods'), getAllForCollection('shiftSwapRequests')
  ]);
  const wanted = new Set(codes);
  const approved = swaps.filter(s => s.status === 'APPROVED' && wanted.has(s.requesterEmployeeCode));
  const givenAway = new Map((await queryRoster({ ids: approved.map(s => s.requesterRosterId) })).filter(r => r.status !== 'CANCELLED').map(r => [r.id, r]));
  return {
    store, roster, leaves: leaves.filter(l => wanted.has(l.employeeCode)), payrollPeriods,
    swappedAway: new Set(approved.filter(s => givenAway.has(s.requesterRosterId)).map(s => `${s.requesterEmployeeCode}|${givenAway.get(s.requesterRosterId).workDate}`))
  };
}

router.get('/grid', async (req, res) => {
  try {
    const store = await resolveStore(req, req.query.store);
    const days = assertRange(req.query.from, req.query.to, MAX_GRID_DAYS);
    const [{ employees, nameOf }, here] = await Promise.all([loadStoreEmployees(req, store), queryRoster({ from: days[0], to: days.at(-1), storeCode: store })]);
    // Kèm ca ở nơi khác của nhân viên siêu thị này (hỗ trợ siêu thị khác, hoặc gõ sai tên siêu thị): nó chặn phân ca nên phải thấy được.
    const elsewhere = (await queryRoster({ from: days[0], to: days.at(-1), employeeCodes: employees.map(e => e.code) })).filter(r => r.storeCode !== store);
    const active = [...here, ...elsewhere].filter(r => r.status !== 'CANCELLED');
    const off = leaveCellsOf(await getAllForCollection('leaveRequests'), new Set(employees.map(e => e.code)), days, await getAppDataValue(leaveTypes.CONFIG_KEY)); // ký hiệu ngày nghỉ (v33.32)
    // Người đã chuyển siêu thị hoặc nghỉ việc mà còn ca ở đây vẫn hiện.
    const known = new Set(employees.map(e => e.code));
    const others = [...new Set(active.map(r => r.employeeCode))].filter(c => !known.has(c)).map(code => ({ code, name: nameOf(code), other: true }));
    res.json({ store, days, leaves: off.cells, partial: off.partial, employees: [...employees, ...others], roster: active.map(r => ({ id: r.id, employeeCode: r.employeeCode, workDate: r.workDate, shiftTemplateId: r.shiftTemplateId, status: r.status, ...(r.storeCode !== store ? { otherStore: r.storeCode } : {}) })) });
  } catch (err) { sendCatchError(res, err, 'GET /api/shift-roster/grid'); }
});

async function sendWorkbook(req, res, withRoster) {
  try {
    const store = await resolveStore(req, req.query.store);
    const days = assertRange(req.query.from, req.query.to);
    const templates = templatesForStore(await getAppDataValue('shiftTemplates'), store);
    if (!templates.length) throw new HttpError(400, 'Chưa có Mẫu Ca nào. Nhân Sự khai ở Công & Phép → Cấu Hình → Mẫu Ca trước');
    const { employees } = await loadStoreEmployees(req, store);
    if (!employees.length) throw new HttpError(400, `Không tìm thấy nhân viên làm theo ca ở ${store}`);
    const roster = withRoster ? (await queryRoster({ from: days[0], to: days.at(-1), employeeCodes: employees.map(e => e.code) })).filter(r => r.status !== 'CANCELLED') : [];
    if (withRoster && !roster.some(r => r.storeCode === store)) throw new HttpError(400, 'Khoảng ngày này chưa có lịch phân ca để xuất. Vui lòng chọn khoảng ngày khác, hoặc dùng Tải Mẫu');
    const leaves = withRoster ? await getAllForCollection('leaveRequests') : [];
    const wb = buildRosterWorkbook({ store, days, employees, templates, roster: withRoster ? roster : null, leaves });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${withRoster ? 'LichPhanCa' : 'MauLichPhanCa'}_${days[0]}_${days.at(-1)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) { sendCatchError(res, err, `GET /api/shift-roster/${withRoster ? 'export' : 'template'}`); }
}
router.get('/template', requireImport, (req, res) => sendWorkbook(req, res, false));
router.get('/export', requireImport, (req, res) => sendWorkbook(req, res, true));

router.post('/parse', requireImport, uploadRateLimiter, async (req, res) => {
  const label = 'POST /api/shift-roster/parse';
  const file = await receiveUpload(req, res, label);
  if (!file) return;
  if (file.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx), vui lòng dùng nút Tải Mẫu' });
  try {
    const store = await resolveStore(req, req.query.store);
    const templates = templatesForStore(await getAppDataValue('shiftTemplates'), store);
    const { employees } = await loadStoreEmployees(req, store);
    const parsed = await parseRosterFile(file.buffer, { employees, templates });
    const ctx = await loadPlanContext(store, parsed.cells);
    const plan = planRoster(parsed.cells, ctx);
    // Ô để trống mà đang có ca: giữ nguyên, báo số lượng để người dùng biết phải ghi OFF nếu muốn bỏ.
    const blank = new Set(parsed.blanks);
    const kept = blank.size ? (await queryRoster({ from: parsed.days[0], to: parsed.days.at(-1), storeCode: store })).filter(r => r.status !== 'CANCELLED' && blank.has(`${r.employeeCode}|${r.workDate}`)).length : 0;
    const touched = new Set([...plan.changes, ...plan.skipped].map(c => c.employeeCode));
    res.json({ fileName: file.originalname, store, days: parsed.days, employees: employees.filter(e => touched.has(e.code)), changes: plan.changes, skipped: plan.skipped, same: plan.same, keptBlank: kept, errors: parsed.errors });
  } catch (err) { sendCatchError(res, err, label); }
});

router.post('/apply', requireImport, async (req, res) => {
  try {
    const user = req.freshUser;
    const store = await resolveStore(req, req.body?.store);
    const importId = String(req.body?.importId || '');
    if (!/^[\w-]{8,64}$/.test(importId)) throw new HttpError(400, 'Thiếu mã lượt up, vui lòng chọn lại file');
    const items = req.body?.items;
    if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS) throw new HttpError(400, `Mỗi lượt ghi từ 1 đến ${MAX_ITEMS} ô`);
    const templates = new Set(templatesForStore(await getAppDataValue('shiftTemplates'), store).map(t => t.id));
    const { employees } = await loadStoreEmployees(req, store);
    const codes = new Set(employees.map(e => e.code)), seen = new Set();
    const cells = items.map(it => {
      const cell = { employeeCode: String(it?.employeeCode || ''), workDate: String(it?.workDate || ''), shiftTemplateId: it?.shiftTemplateId ?? null };
      const key = `${cell.employeeCode}|${cell.workDate}`;
      if (!codes.has(cell.employeeCode)) throw new HttpError(400, `Mã NV "${cell.employeeCode.slice(0, 40)}" không phải nhân viên đang làm ở ${store}`);
      if (!isDay(cell.workDate)) throw new HttpError(400, 'Ngày không hợp lệ');
      if (cell.shiftTemplateId !== null && !templates.has(cell.shiftTemplateId)) throw new HttpError(400, 'Mã ca không còn dùng cho siêu thị này, vui lòng chọn lại file');
      if (seen.has(key)) throw new HttpError(400, 'Có ô bị trùng, vui lòng chọn lại file');
      seen.add(key);
      return cell;
    });
    const result = await applyCells(store, cells, { user, importId, by: 'file lịch' });
    const n = result.changed;
    if (n) {
      insertSystemLog({ username: user.username, fullName: user.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType: 'ROSTER_IMPORT', targetObject: importId, description: `Up lịch phân ca ${store}: ${n} ô thay đổi`, status: 'SUCCESS' })
        .catch(e => console.error('Lỗi ghi nhật ký hệ thống (up lịch phân ca):', e.message));
    }
    res.json({ ok: true, changed: n, same: result.same, skipped: result.skipped });
  } catch (err) { sendCatchError(res, err, 'POST /api/shift-roster/apply'); }
});

// Ghi các ô vào lịch thật (up file và phân ca tự động): xét lại trong khoá, bỏ ô vừa có người đổi, đóng yêu cầu đổi ca đang chờ, hẹn tính lại công ngày đã qua.
async function applyCells(store, cells, { user, importId, by }) {
  const edited = []; // ca đã đổi hoặc bỏ xong
  let past = null; // ngày đã qua sớm nhất trong lượt này
  // Cùng khoá với phân ca tay (lib/createValidation.js shiftRoster.getLockKey).
  const work = withAppLock(cells.map(c => `shift_roster:${c.employeeCode}:${c.workDate}`), async () => {
    const plan = planRoster(cells, await loadPlanContext(store, cells));
    const now = attendance.nowVN(), today = attendance.localDateStr(new Date());
    past = plan.changes.map(c => c.workDate).filter(d => d < today).sort()[0] || null;
    const added = plan.changes.filter(c => !c.rosterId);
    await insertRosterBatch(added.map(c => ({
      employeeCode: c.employeeCode, workDate: c.workDate, shiftTemplateId: c.shiftTemplateId, storeCode: store, status: 'SCHEDULED',
      createdBy: user.username, creatorName: user.name || '', createdAt: now, updatedAt: now, importId
    })));
    for (const c of plan.changes.filter(x => x.rosterId)) {
      // Duyệt nghỉ, duyệt đổi ca, huỷ ca tay không dùng khoá ở trên: dòng đã khác lúc so thì bỏ qua, không ghi đè.
      let moved = false;
      await withLockedRecordForCollection('shiftRoster', c.rosterId, (r) => {
        moved = r.employeeCode !== c.employeeCode || r.workDate !== c.workDate || r.storeCode !== store || r.shiftTemplateId !== c.before || r.status === 'CANCELLED' || r.status === 'SWAPPED';
        if (moved) return r;
        return c.shiftTemplateId === null
          ? { ...r, status: 'CANCELLED', updatedAt: now, note: `${attendance.ROSTER_OFF_NOTE}${by === 'file lịch' ? '' : ` (${by})`} do ${user.username} up` } // giữ nguyên phần đầu: lib/attendance.js nhận ra ngày nghỉ theo nó
          : { ...r, shiftTemplateId: c.shiftTemplateId, status: 'SCHEDULED', updatedAt: now, importId, note: `Đổi ca theo ${by} do ${user.username} up` };
      });
      if (moved) plan.skipped.push({ employeeCode: c.employeeCode, workDate: c.workDate, shiftTemplateId: c.shiftTemplateId, reason: 'ca này vừa có người thay đổi' });
      else edited.push(c.rosterId);
    }
    return { plan, changed: added.length + edited.length };
  });
  // Lỗi giữa chừng thì các ô đã ghi vẫn phải được xử lý tiếp: lượt bấm lại coi chúng là "không đổi".
  const result = await work.finally(async () => {
    await rejectPendingSwaps(edited, user);
    if (past) await requestRecheck(past);
  });
  return { changed: result.changed, same: result.plan.same, skipped: result.plan.skipped, codes: [...new Set(result.plan.changes.map(c => c.employeeCode))] };
}

// Ca đã đổi hoặc bỏ thì yêu cầu đổi ca đang chờ của nó không còn ý nghĩa. Lỗi ở bước này không làm hỏng lượt up.
async function rejectPendingSwaps(rosterIds, user) {
  if (!rosterIds.length) return;
  try {
    const ids = new Set(rosterIds);
    const pending = (await getAllForCollection('shiftSwapRequests')).filter(s => s.status === 'PENDING' && ids.has(s.requesterRosterId));
    for (const s of pending) await withLockedRecordForCollection('shiftSwapRequests', s.id, (item) => attendance.autoRejectShiftSwapsForRemovedRoster([item], item.requesterRosterId, user.username)[0]);
  } catch (err) { console.error('⛔ Up lịch phân ca: lỗi đóng yêu cầu đổi ca đang chờ —', err.message); }
}
// Lịch của ngày đã qua: lượt lấy máy chấm công kế tiếp xét lại công từ ngày đó (jobs/attendanceClockSync.js).
async function requestRecheck(from) {
  try {
    await setAppDataValueIfMissing(SYNC_STATE_KEY, {});
    await withLockedAppDataValue(SYNC_STATE_KEY, (cur) => ({ ...(cur || {}), recheckFrom: { from: cur?.recheckFrom?.from < from ? cur.recheckFrom.from : from, at: `${Date.now()}-${Math.random()}` } }));
  } catch (err) { console.error('⛔ Up lịch phân ca: không hẹn được lượt xét lại công —', err.message); }
}

require('./shiftRosterAuto')(router, { resolveStore, loadStoreEmployees, applyCells });

module.exports = router;
