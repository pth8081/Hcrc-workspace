// routes/payrollWork.js — v34.02: Nhân Sự rà soát, xác nhận công cả công ty rồi hệ thống mới tính lương; bảng lương của kỳ. Gắn vào routes/payroll.js. Quy tắc: lib/payrollWork.js.
//   GET  /periods/:id/work          : số công của từng người, việc còn phải xử lý, đã xác nhận chưa
//   POST /periods/:id/work/edit     : { codes, mode: FULL | SET | CLEAR, credit, reason } Nhân Sự nhập số công thay cho bảng công (người không chấm công, máy hỏng...)
//   POST /periods/:id/work/confirm  : { sign, checked: true } xác nhận đúng bảng đang xem, rồi tự tính lương
//   GET  /periods/:id/sheet         : bảng lương có họ tên, từng khoản; format=xlsx xuất Excel
//   GET  /periods/:id/sheet/:code   : một phiếu lương kèm số công
// Chỉ kỳ có payByWork (tạo từ v34.02) mới tính theo Tổng Công; kỳ cũ giữ cách tính cũ.
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { getAllForCollection, withLockedRecordForCollection } = require('../lib/recordStore');
const payroll = require('../lib/payroll');
const pw = require('../lib/payrollWork');
const attendance = require('../lib/attendance');

const find = async (id) => { const p = (await getAllForCollection('payrollPeriods')).find(x => x.id === Number(id)); if (!p) throw new HttpError(404, 'Không tìm thấy kỳ lương'); return p; };
// Số công của mọi người thuộc kỳ. Người không tính được lương (chưa có hợp đồng...) có skip: lý do, không chặn việc xác nhận.
async function workRows(req, period, appData, rateConfig, profiles) {
  const { loadPeople, toEmployee, buildRows } = require('./attendanceBoard'), { leftDuring } = require('./annualLeave'); // nạp khi cần: hai route này kéo theo cả phần chấm công
  const { start, end } = payroll.periodDateRange(period), people = await loadPeople(req), left = await leftDuring(start, end)(people), codes = new Set(profiles.map(p => p.employeeCode)), byCode = new Map();
  const staff = people.profiles.filter(p => codes.has(p.employeeCode)).map(p => ({ ...toEmployee(p, people), positionHistory: p.positionHistory || [], ...(p.status === 'INACTIVE' ? left.get(p.employeeCode) || { gone: true, active: false } : {}) }));
  const board = staff.length ? await buildRows(staff, start, end, { gentle: true, everyDay: true }) : { rows: [], hoConfig: null };
  for (const r of board.rows) { if (!byCode.has(r.employeeCode)) byCode.set(r.employeeCode, []); byCode.get(r.employeeCode).push(r); }
  const ctx = { days: attendance.listDatesInRange(start, end), hoConfig: board.hoConfig, rateConfig, publicHolidays: appData.publicHolidays || [], depts: [...(appData.depts || []), ...(appData.stores || [])].map(d => (typeof d === 'string' ? d : d?.name)).filter(Boolean) }, edits = period.workEdits || {};
  const rows = staff.map(e => pw.summarize(e, byCode.get(e.code) || [], { ...ctx, edit: edits[e.code] || null })).sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.code.localeCompare(b.code));
  const light = { ...appData, attendanceRecords: [], overtimeRequests: [], leaveRequests: [], payWork: new Map(rows.map(r => [r.code, pw.forSlip(r)])) };
  for (const [i, r] of rows.entries()) { if (i % 50 === 49) await new Promise(f => setImmediate(f)); const x = payroll.computeEmployeePayslip(r.code, period, light, rateConfig); if (x.skipped) { r.skip = x.reason; r.stuck = false; } }
  return rows;
}
const payable = (rows) => rows.filter(r => !r.skip);
const mapOf = (rows) => new Map(payable(rows).map(r => [r.code, pw.forSlip(r)]));
const describe = (codes) => `${codes.slice(0, 5).join(', ')}${codes.length > 5 ? ` và ${codes.length - 5} người khác` : ''}`;
// Gọi lúc Tính Lương. Trả Map số công cho computeEmployeePayslip và dấu để ghi vào kỳ.
async function confirmedWork(req, period, appData, rateConfig, profiles) {
  if (!period.workConfirm) throw new HttpError(409, 'Nhân Sự chưa xác nhận công của kỳ này. Vui lòng vào Rà Soát Công, kiểm tra rồi bấm Xác Nhận Công');
  const rows = await workRows(req, period, appData, rateConfig, profiles), sign = pw.signOf(payable(rows));
  if (sign !== period.workConfirm.sign) throw new HttpError(409, 'Công đã thay đổi sau khi xác nhận. Vui lòng vào Rà Soát Công, kiểm tra và xác nhận lại');
  return { map: mapOf(rows), sign };
}

const previewWork = async (...args) => mapOf(await workRows(...args));

const COLUMNS = [['Mã NV', 'code', 12], ['Họ Tên', 'name', 28], ['Chức Danh', 'title', 20], ['Phòng Ban / Siêu Thị', 'dept', 28], ['Công Chuẩn', 'std', 11], ['Tổng Công', 'credit', 11], ['Công Thiếu', 'short', 11], ['Lương Tháng', 'base', 16], ['Lương Theo Công', 'pay', 16], ['Phụ Cấp', 'allowance', 14], ['Làm Thêm', 'overtime', 14], ['Thưởng', 'bonus', 14], ['Trừ KPI', 'kpi', 14], ['Bảo Hiểm', 'insurance', 14], ['Thuế TNCN', 'tax', 14], ['Khấu Trừ Khác', 'other', 14], ['Thực Lĩnh', 'net', 16], ['Ghi Chú', 'note', 44]].map(([header, key, width]) => ({ header, key, width }));
const GROUP = { BASIC_SALARY: 'base', UNPAID_LEAVE_DEDUCT: 'unpaid', KPI_DEDUCT: 'kpi', KPI_BONUS: 'bonus', BONUS_OTHER: 'bonus', BONUS_13: 'bonus', SOCIAL_INSURANCE: 'insurance', HEALTH_INSURANCE: 'insurance', UNEMPLOYMENT_INSURANCE: 'insurance', PERSONAL_INCOME_TAX: 'tax', ADVANCE_DEDUCT: 'other', PENALTY_DEDUCT: 'other' };
const groupOf = (c) => GROUP[c] || (/^(OT_|HOLIDAY_SHIFT$)/.test(c) ? 'overtime' : 'allowance');
const num = (n) => Number(n).toLocaleString('vi-VN', { maximumFractionDigits: 4 }), vn = (d) => d.split('-').reverse().join('/');
function noteOf(w) {
  if (!w) return '';
  const rest = Math.round((w.short - (w.unpaid || 0) - (w.bhxh || 0)) * 1e4) / 1e4;
  return [w.edited ? `Nhân Sự nhập công: ${w.edited}` : '', w.unpaid ? `${num(w.unpaid)} công không lương` : '', w.bhxh ? `${num(w.bhxh)} công hưởng BHXH` : '', w.joined ? `Vào làm ${vn(w.joined)}` : '', w.lastDay ? `Làm đến ${vn(w.lastDay)}` : '', rest > 0 && !w.edited && !w.joined && !w.lastDay ? `${num(rest)} công thiếu khác` : ''].filter(Boolean).join('. ');
}
async function sheetRows(req, period) {
  const { loadPeople, toEmployee } = require('./attendanceBoard'), people = await loadPeople(req), byCode = new Map(people.profiles.map(p => [p.employeeCode, p]));
  return (await getAllForCollection('payslips')).filter(s => s.periodId === period.id).map(s => {
    const p = byCode.get(s.employeeCode), e = p ? toEmployee(p, people) : null, t = { base: 0, unpaid: 0, allowance: 0, overtime: 0, bonus: 0, kpi: 0, insurance: 0, tax: 0, other: 0 };
    for (const d of s.details || []) t[groupOf(d.componentCode)] += Number(d.amount) || 0;
    return { id: s.id, code: s.employeeCode, name: e?.name || '', title: people.userByName.get(p?.username)?.jobTitle || '', dept: s.dept || e?.dept || '', std: s.standardDays, credit: s.workDays, short: s.work ? s.work.short : Math.round(((s.unpaidDays || 0) + (s.bhxhDays || 0)) * 100) / 100, ...t, pay: t.base - t.unpaid, income: s.grossIncome - t.unpaid, net: s.netPay, note: noteOf(s.work) };
  }).sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.code.localeCompare(b.code));
}

function mount(router, { requireManage, requireViewAll, buildComputationAppData, profilesOf, calculate, log }) {
  const wrap = (fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/payroll${req.path}`); } };
  const load = async (req) => { const period = await find(req.params.id); if (!period.payByWork) throw new HttpError(409, 'Kỳ lương này tạo trước bản 34.02, tính theo cách cũ nên không có bước xác nhận công'); const { appData, rateConfig } = await buildComputationAppData(req, period); return { period, rows: await workRows(req, period, appData, rateConfig, profilesOf(appData, period)) }; };
  const today = () => attendance.localDateStr(new Date());

  router.get('/periods/:id/work', requireViewAll, wrap(async (req, res) => {
    const { period, rows } = await load(req), sign = pw.signOf(payable(rows)); let notReady = ''; try { pw.assertReady(period, payable(rows), today()); } catch (e) { notReady = e.message; }
    res.json({ period: { id: period.id, periodName: period.periodName, periodMonth: period.periodMonth, periodYear: period.periodYear, status: period.status }, rows, sign, notReady, confirm: period.workConfirm || null, changed: !!period.workConfirm && period.workConfirm.sign !== sign, canEdit: payroll.canManagePayroll(req.freshUser) && period.status === 'DRAFT' });
  }));
  router.post('/periods/:id/work/edit', requireManage, wrap(async (req, res) => {
    const edit = pw.cleanEdit(req.body), { rows } = await load(req), byCode = new Map(rows.map(r => [r.code, r])), { profiles } = await require('./attendanceBoard').loadPeople(req);
    for (const code of edit.codes) {
      const r = byCode.get(code); if (!r) throw new HttpError(404, `Không tìm thấy nhân viên ${code} trong kỳ lương này`);
      attendance.assertMayEditOwn(req.freshUser, code, profiles, 'số công');
      if (edit.mode === 'CLEAR') continue;
      if (r.moved && !r.places.some(x => x.std === edit.std)) throw new HttpError(400, `${code} có chuyển khối hoặc phòng ban, công chuẩn mỗi nơi khác nhau. Vui lòng nhập riêng cho người này và chọn công chuẩn`);
      if (!r.moved && edit.std !== null) throw new HttpError(400, `${code} không chuyển khối nên không chọn công chuẩn khác`);
      const std = edit.std || r.std; if (edit.mode === 'SET' && edit.credit > std) throw new HttpError(400, `Số công của ${code} không được quá công chuẩn ${num(std)}`);
    }
    const stamp = { reason: edit.reason, by: req.freshUser.username, byName: req.freshUser.name, at: payroll.nowVN() };
    await withLockedRecordForCollection('payrollPeriods', Number(req.params.id), (p) => {
      if (p.status !== 'DRAFT') throw new HttpError(409, 'Chỉ sửa công được khi kỳ lương còn Nháp');
      const all = { ...(p.workEdits || {}) }; for (const code of edit.codes) { if (edit.mode === 'CLEAR') delete all[code]; else all[code] = { ...(edit.mode === 'FULL' || edit.credit === (edit.std || byCode.get(code).std) ? { full: true } : { credit: edit.credit }), ...(edit.std ? { std: edit.std } : { base: byCode.get(code).std }), ...stamp }; }
      payroll.pushHistory(p, 'WORK_EDITED', req.freshUser.username, req.freshUser.name, `${{ FULL: 'Tính đủ công', SET: `Nhập ${num(edit.credit)}${edit.std ? `/${num(edit.std)}` : ''} công`, CLEAR: 'Bỏ số công nhập tay, lấy lại theo bảng công' }[edit.mode]} cho ${edit.codes.length} người: ${describe(edit.codes)}${edit.reason ? `. Lý do: ${edit.reason}` : ''}`);
      return { ...p, workEdits: all };
    });
    log(req, 'WORK_EDIT', String(req.params.id), `Sửa công tính lương (${edit.mode}) cho ${edit.codes.length} người: ${edit.codes.slice(0, 60).join(', ')}${edit.reason ? `. Lý do: ${edit.reason}` : ''}`.slice(0, 900));
    res.json({ ok: true });
  }));
  router.post('/periods/:id/work/confirm', requireManage, wrap(async (req, res) => {
    if (req.body?.checked !== true) throw new HttpError(400, 'Vui lòng xác nhận đã kiểm tra công của toàn công ty');
    const { period, rows } = await load(req), list = payable(rows); if (period.status !== 'DRAFT') throw new HttpError(409, 'Kỳ lương không còn ở trạng thái Nháp');
    pw.assertReady(period, list, today()); const sign = pw.signOf(list); if (sign !== req.body.sign) throw new HttpError(409, 'Công vừa thay đổi so với bảng bạn đang xem. Vui lòng tải lại và kiểm tra lại');
    const short = list.filter(r => r.short > 0).length, unclear = list.filter(r => r.unclear > 0).length;
    await withLockedRecordForCollection('payrollPeriods', period.id, (p) => {
      if (p.status !== 'DRAFT') throw new HttpError(409, 'Kỳ lương không còn ở trạng thái Nháp');
      payroll.pushHistory(p, 'WORK_CONFIRMED', req.freshUser.username, req.freshUser.name, `Xác nhận công của ${list.length} người, ${short} người thiếu công${unclear ? ` (${unclear} người chưa rõ lý do)` : ''}`);
      return { ...p, workConfirm: { sign, people: list.length, short, unclear, by: req.freshUser.username, byName: req.freshUser.name, at: p.updatedAt } };
    });
    log(req, 'WORK_CONFIRM', period.periodName, `Xác nhận công ${period.periodName}: ${list.length} người, ${short} người thiếu công`);
    res.json(await calculate(req, period.id, { map: mapOf(rows), sign })); // dùng luôn số vừa xác nhận
  }));
  router.get('/periods/:id/sheet', requireViewAll, wrap(async (req, res) => {
    const period = await find(req.params.id), all = await sheetRows(req, period);
    if (req.query.format !== 'xlsx') return res.json({ period, rows: all });
    const dept = String(req.query.dept || ''), list = all.filter(r => !dept || r.dept === dept); if (!list.length) throw new HttpError(404, 'Chưa có phiếu lương nào để xuất');
    const sum = (k) => list.reduce((s, r) => s + (Number(r[k]) || 0), 0), total = { name: 'TỔNG CỘNG' }; for (const k of ['base', 'pay', 'allowance', 'overtime', 'bonus', 'kpi', 'insurance', 'tax', 'other', 'net']) total[k] = sum(k);
    const wb = require('../lib/adminExport').buildMultiSheetWorkbook([{ sheetName: 'BangLuong', columns: COLUMNS, rows: [...list, total] }]), ws = wb.worksheets[0];
    COLUMNS.forEach((c, i) => { if (['base', 'pay', 'allowance', 'overtime', 'bonus', 'kpi', 'insurance', 'tax', 'other', 'net'].includes(c.key)) ws.getColumn(i + 1).numFmt = '#,##0'; }); ws.lastRow.font = { bold: true };
    log(req, 'SHEET_EXPORT', period.periodName, `Xuất Excel bảng lương ${period.periodName}: ${list.length} người${dept ? `, ${dept}` : ''}`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="BangLuong_${period.periodYear}-${String(period.periodMonth).padStart(2, '0')}.xlsx"`);
    await wb.xlsx.write(res); res.end();
  }));
  router.get('/periods/:id/sheet/:code', requireViewAll, wrap(async (req, res) => {
    const period = await find(req.params.id), slip = (await getAllForCollection('payslips')).find(s => s.periodId === period.id && s.employeeCode === req.params.code); if (!slip) throw new HttpError(404, 'Không tìm thấy phiếu lương');
    const row = (await sheetRows(req, period)).find(r => r.code === slip.employeeCode); res.json({ slip, row, period });
  }));
}
// Gửi Duyệt, Duyệt: công phải còn đúng như lúc tính lương.
const workGate = (status, todo, { buildComputationAppData, profilesOf }) => async (req, res, next) => {
  try {
    const period = (await getAllForCollection('payrollPeriods')).find(p => p.id === Number(req.params.id));
    if (period?.status === status && period.payByWork && period.employeeCount) {
      const { appData, rateConfig } = await buildComputationAppData(req, period), rows = payable(await workRows(req, period, appData, { ...rateConfig, ...period.calcRates }, profilesOf(appData, period)));
      if (pw.signOf(rows) !== period.calcWorkSign) { const codes = pw.changedSince(rows, (await getAllForCollection('payslips')).filter(s => s.periodId === period.id)); if (codes.length || !period.calcWorkSign) throw new HttpError(409, `Công của ${codes.length || 'nhiều'} người đã đổi sau khi tính lương${codes.length ? ` (${describe(codes)})` : ''} — ${todo}`); }
    }
    next();
  } catch (err) { sendCatchError(res, err, `payroll${req.path}`); }
};
module.exports = { mount, confirmedWork, previewWork, workGate };
