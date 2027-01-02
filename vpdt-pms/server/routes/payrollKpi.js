// routes/payrollKpi.js — phần KPI của Lương (v33.11), gắn vào routes/payroll.js nên dùng chung mọi lớp kiểm tra quyền ở đó. Quy tắc: lib/payrollKpi.js.
//   GET /kpi-config ; PUT /kpi-config {rev, monthly, month13} (chỉ người quản lý lương)
//   GET /periods/:id/kpi[?format=xlsx] : bảng lương theo KPI hoặc bảng thưởng tháng 13 của kỳ. Kỳ Nháp thì tính theo số liệu lúc này để xem trước, không ghi gì ; kỳ đã gửi duyệt trở đi thì theo phiếu đã ghi.
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { getAllAppData, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const { findProfileByUsername } = require('../lib/employeeProfile');
const { buildMultiSheetWorkbook } = require('../lib/adminExport');
const payroll = require('../lib/payroll');
const pk = require('../lib/payrollKpi');

const yearRange = (p) => ({ from: `${p.periodYear}-01`, to: `${p.periodYear}-12` });
const kpiGrades = (appData) => { const kpi = require('../lib/kpiReview'), config = kpi.resolveConfig(appData.kpiReviewConfig); return { list: config.grades, of: (score) => kpi.gradeOf(score, config) }; };
// Phiếu riêng xong nhưng bảng tổng hợp của đơn vị còn chờ bản ký thì KPI chưa kết thúc, chưa dùng tính lương (v33.99).
async function queryScores(range) { const [scores, held] = await Promise.all([require('../lib/kpiReviewStore').queryScores(range), require('../lib/kpiSummaryStore').held(range)]); return scores.map(s => (s.status === 'DONE' && held.has(`${s.month}|${s.employeeCode}`) ? { ...s, status: 'SIGN' } : s)); }
const titlesOf = (users) => new Map((users || []).map(u => [u.username, u]));

// Hàm tra KPI của kỳ lương tháng: infoOf(mã, tài khoản, các dòng lương). Đọc phiếu KPI một lần cho cả công ty.
async function monthlyContext(appData, period, users) {
  const config = pk.resolveConfig(appData[pk.CONFIG_KEY]), month = pk.monthOf(period), scores = new Map((await queryScores({ from: month, to: month })).map(s => [s.employeeCode, s])), byName = titlesOf(users), kpiPeriod = require('../lib/kpiPeriod');
  // Kỳ KPI tháng đó không áp dụng cho đơn vị của người này (v33.30).
  // Chưa đủ điều kiện vào KPI theo điều kiện của kỳ đó (v33.60) thì cũng không trừ, không tính là thiếu phiếu.
  const elig = require('../lib/kpiEligibility'), ruled = kpiPeriod.listOf(appData[kpiPeriod.CONFIG_KEY]).some(p => p.month === month && p.eligibility?.enabled), joined = ruled ? elig.indexOf(appData.employeeProfiles, ...await Promise.all(['laborContracts', 'hrProcesses'].map(getAllForCollection))) : null;
  const rows = kpiPeriod.listOf(appData[kpiPeriod.CONFIG_KEY]).filter(p => p.month === month), early = (p, code) => !!p.eligibility?.enabled && !elig.check(p.eligibility, joined.get(code), month).ok;
  const outOf = (username, code) => { const u = byName.get(username); if (!u) return rows.length > 0 && rows.every(p => early(p, code)); /* chưa có tài khoản nên không rõ khối */ const p = kpiPeriod.find(appData[kpiPeriod.CONFIG_KEY], month, kpiPeriod.blockOf(u)); return !!p && (!kpiPeriod.covers(p, u.dept || '') || early(p, code)); };
  return { config, infoOf: (code, username, details) => pk.monthlyInfo(details, scores.get(code), pk.shareOf(config, code, byName.get(username)?.jobTitle), config, outOf(username, code)) };
}
async function month13Data(appData, period) {
  const [laborContracts, hrProcesses, payslips, payrollPeriods, scores] = await Promise.all([...['laborContracts', 'hrProcesses', 'payslips', 'payrollPeriods'].map(getAllForCollection), queryScores(yearRange(period))]), config = pk.resolveConfig(appData[pk.CONFIG_KEY]);
  return { config, ...pk.computeMonth13(period.periodYear, { employeeProfiles: appData.employeeProfiles || [], laborContracts, hrProcesses, payslips, payrollPeriods }, scores, config, kpiGrades(appData).of) };
}
// Kết quả để ghi kỳ thưởng tháng 13 (POST /periods/:id/calculate).
async function calculateMonth13(period) {
  const { config, rows, skipped } = await month13Data(await getAllAppData(), period);
  if (!config.month13.enabled) throw new HttpError(409, 'Thưởng tháng 13 đang tắt. Bấm "🏆 Xem KPI" để xem thử, hoặc bật ở tab Cấu Hình Lương KPI rồi tính lại');
  return { skipped, payslips: rows.map(r => pk.month13Payslip(period, r)) };
}

// Điểm KPI, mức trừ, hệ số hay số liệu nền đổi sau lần Tính Lương cuối thì phải tính lại, không gửi duyệt và không duyệt số cũ. Chạy trước khi khoá kỳ lương.
const kpiKey = (k) => (k ? JSON.stringify([k.score, k.grade, k.share, k.cut, k.kpiSalary, k.amount, k.missing || '']) : ''), bonusKey = (b) => JSON.stringify([b.salary, b.average, b.count, b.grade, b.factor, b.months, b.prorate, b.amount]);
async function assertFresh(req, period, todo) {
  const appData = await getAllAppData(), config = pk.resolveConfig(appData[pk.CONFIG_KEY]), slips = (await getAllForCollection('payslips')).filter(s => s.periodId === period.id), stale = (list) => { if (list.length) throw new HttpError(409, `Số liệu KPI hoặc cấu hình lương KPI của ${list.length} người đã đổi sau lần tính cuối (${list.slice(0, 5).join(', ')}${list.length > 5 ? '...' : ''}), ${todo}`); };
  if (pk.isMonth13(period)) {
    if (!config.month13.enabled) throw new HttpError(409, 'Thưởng tháng 13 đang tắt ở Cấu Hình Lương KPI, vui lòng bật lại trước');
    const want = new Map((await month13Data(appData, period)).rows.map(r => [r.employeeCode, bonusKey(r.bonus)])), have = new Map(slips.map(s => [s.employeeCode, bonusKey(s.bonus13 || {})]));
    return stale([...new Set([...want.keys(), ...have.keys()])].filter(c => want.get(c) !== have.get(c)));
  }
  if (!pk.applies(config, period)) return stale(slips.filter(s => s.kpi).map(s => s.employeeCode));
  const ctx = await monthlyContext(appData, period, req.allUsers); stale(slips.filter(s => kpiKey(ctx.infoOf(s.employeeCode, s.employeeUsername, s.details)) !== kpiKey(s.kpi)).map(s => s.employeeCode));
}
// status: trạng thái mà bước này nhận; kỳ ở trạng thái khác thì để bước sau báo lỗi như cũ.
const freshGate = (status, todo) => async (req, res, next) => {
  try {
    const period = (await getAllForCollection('payrollPeriods')).find(p => p.id === Number(req.params.id));
    if (period?.status === status && period.employeeCount) await assertFresh(req, period, todo);
    next();
  } catch (err) { sendCatchError(res, err, `payroll${req.path}`); }
};

function mount(router, { requireManage, requireViewAll, buildComputationAppData, profilesOf, log }) {
  const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/payroll${label}`); } };

  router.get('/kpi-config', requireViewAll, wrap('/kpi-config', async (req, res) => {
    const appData = await getAllAppData(), users = titlesOf(req.allUsers), canEdit = payroll.canManagePayroll(req.freshUser);
    const people = (appData.employeeProfiles || []).filter(p => p.employeeCode && ['ACTIVE', 'ON_LEAVE'].includes(p.status)).map(p => { const u = users.get(p.username); return { code: p.employeeCode, name: u?.name || p.fullName || '', dept: u?.dept || '' }; }).sort((a, b) => a.code.localeCompare(b.code));
    const titles = [...new Set((req.allUsers || []).filter(u => u.active !== false).map(u => u.jobTitle).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
    res.json({ config: pk.resolveConfig(appData[pk.CONFIG_KEY]), grades: kpiGrades(appData).list, people, titles, canEdit });
  }));
  router.put('/kpi-config', requireManage, wrap('/kpi-config', async (req, res) => {
    const appData = await getAllAppData(), grades = kpiGrades(appData).list.map(g => g.grade), own = findProfileByUsername(appData.employeeProfiles, req.freshUser.username)?.employeeCode, myTitle = (req.allUsers || []).find(u => u.username === req.freshUser.username)?.jobTitle; let saved, mine = '';
    await setAppDataValueIfMissing(pk.CONFIG_KEY, pk.DEFAULT_CONFIG);
    await withLockedAppDataValue(pk.CONFIG_KEY, (cur) => {
      const old = pk.resolveConfig(cur); if (Number(req.body?.rev) !== old.rev) throw new HttpError(409, 'Cấu hình vừa được người khác lưu, vui lòng tải lại trang rồi sửa');
      const next = pk.cleanConfig(req.body, old, grades); if (pk.ownRule(next, own) !== pk.ownRule(old, own)) throw new HttpError(403, 'Bạn không thể tự khai phần lương KPI riêng cho chính mình, cần một người quản lý lương khác');
      const was = pk.shareOf(old, own, myTitle), is = pk.shareOf(next, own, myTitle); if (own && was !== is) mine = ` Thay đổi này áp dụng cho cả người lưu: phần lương KPI từ ${was}% thành ${is}%.`;
      return (saved = { ...next, rev: old.rev + 1, updatedAt: payroll.nowVN(), updatedBy: req.freshUser.username });
    });
    const m = saved.monthly, y = saved.month13, list = (o, unit) => grades.map(g => `${g} ${o[g]}${unit}`).join(', ');
    log(req, 'KPI_PAY_CONFIG', 'payrollKpiConfig', `Lương KPI ${m.enabled ? `bật từ tháng ${m.from}` : 'tắt'}: phần lương KPI ${m.share}%, ${m.rules.length} dòng riêng, mức trừ ${list(m.cuts, '%')}. Tháng 13 ${y.enabled ? 'bật' : 'tắt'}: hệ số ${list(y.factors, '')}.${mine}`);
    res.json({ ok: true, config: saved });
  }));

  router.get('/periods/:id/kpi', requireViewAll, wrap('/periods/:id/kpi', async (req, res) => {
    const id = Number(req.params.id), period = (await getAllForCollection('payrollPeriods')).find(p => p.id === id); if (!period) throw new HttpError(404, 'Không tìm thấy kỳ lương');
    const users = titlesOf(req.allUsers), appData = await getAllAppData(), names = new Map((appData.employeeProfiles || []).map(p => [p.employeeCode, p])), config = pk.resolveConfig(appData[pk.CONFIG_KEY]), is13 = pk.isMonth13(period), draft = period.status === 'DRAFT', slips = (await getAllForCollection('payslips')).filter(s => s.periodId === id);
    const who = (code, dept) => { const p = names.get(code), u = users.get(p?.username); return { code, name: u?.name || p?.fullName || code, jobTitle: u?.jobTitle || '', dept: u?.dept || dept || '' }; };
    let rows, skipped = [];
    if (is13) { if (draft) { const r = await month13Data(appData, period); rows = r.rows.map(x => ({ ...who(x.employeeCode, x.dept), ...x.bonus })); skipped = r.skipped; } else rows = slips.filter(s => s.bonus13).map(s => ({ ...who(s.employeeCode, s.dept), ...s.bonus13 })); } else if (draft) {
      const { appData: full, rateConfig } = await buildComputationAppData(req, period), ctx = await monthlyContext(appData, period, req.allUsers); rows = []; if (period.payByWork) full.payWork = await require('./payrollWork').previewWork(req, period, full, rateConfig, profilesOf(full, period)); // xem trước theo bảng công hiện tại, kể cả khi chưa xác nhận
      for (const p of profilesOf(full, period)) { const r = payroll.computeEmployeePayslip(p.employeeCode, period, full, rateConfig); if (r.skipped) skipped.push({ employeeCode: p.employeeCode, reason: r.reason }); else rows.push({ ...who(p.employeeCode, r.dept), ...ctx.infoOf(r.employeeCode, r.employeeUsername, r.details) }); }
    } else rows = slips.filter(s => s.kpi).map(s => ({ ...who(s.employeeCode, s.dept), ...s.kpi }));
    rows.sort((a, b) => a.code.localeCompare(b.code)); skipped = skipped.map(s => ({ ...who(s.employeeCode), reason: s.reason }));
    if (req.query.format === 'xlsx') { log(req, 'KPI_PAY_EXPORT', period.periodName, `Xuất bảng KPI của ${period.periodName}, ${rows.length} người`); return sendFile(res, period, is13, rows, skipped); }
    const summaryNote = is13 || !config.monthly.enabled ? '' : await require('./kpiSummary').payrollNote(pk.monthOf(period)).catch((err) => { console.error('Lỗi đọc bảng tổng hợp KPI:', err.message); return ''; }); // chỉ là lời nhắc, lỗi thì vẫn xem lương được
    res.json({ summaryNote, period: { id, name: period.periodName, month: period.periodMonth, year: period.periodYear, status: period.status, calculated: !!period.employeeCount }, month13: is13, draft, applies: is13 ? config.month13.enabled : pk.applies(config, period), from: config.monthly.from, enabled: is13 ? config.month13.enabled : config.monthly.enabled, prorate: config.month13.prorate, rows, skipped });
  }));
}

async function sendFile(res, period, is13, rows, skipped) {
  const cols = (l) => l.map(([header, key, width = 14]) => ({ header, key, width })), person = [['Mã NV', 'code'], ['Họ Tên', 'name', 26], ['Chức Danh', 'jobTitle', 22], ['Phòng / Siêu Thị', 'dept', 30]];
  const wb = buildMultiSheetWorkbook([
    is13 ? { sheetName: 'Thưởng Tháng 13', columns: cols([...person, ['Lương Tính Thưởng', 'salary', 18], ['KPI Cả Năm (%)', 'average'], ['Số Tháng KPI', 'count'], ['Hạng', 'grade', 8], ['Hệ Số', 'factor', 8], ['Số Tháng Làm', 'months'], ['Thưởng (trước thuế)', 'amount', 20], ['Cần Kiểm Tra', 'check', 50]]), rows: rows.map(r => ({ ...r, check: (r.check || []).join('; ') })) }
      : { sheetName: 'Lương Theo KPI', columns: cols([...person, ['Lương Tháng', 'pay', 16], ['Phần Lương KPI (%)', 'share', 18], ['Lương KPI', 'kpiSalary', 16], ['KPI (%)', 'score', 10], ['Loại', 'grade', 8], ['Trừ (%)', 'cut', 10], ['Tiền Trừ', 'amount', 16], ['Lương Sau KPI', 'after', 16], ['Ghi Chú', 'missing', 30]]), rows: rows.map(r => ({ ...r, after: r.pay - r.amount })) },
    { sheetName: 'Không Tính', columns: cols([...person, ['Lý Do', 'reason', 60]]), rows: skipped }
  ]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${is13 ? `ThuongThang13_${period.periodYear}` : `LuongKPI_${pk.monthOf(period)}`}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}

module.exports = { mount, monthlyContext, calculateMonth13, freshGate };
