// routes/payrollAllowance.js — v33.36: cấu hình phụ cấp và lương đóng BHXH trong phiếu lương, gắn vào routes/payroll.js nên dùng chung mọi lớp kiểm tra quyền ở đó. Quy tắc: lib/payrollAllowance.js.
//   GET /allowance-config ; PUT /allowance-config {rev, ...} (chỉ người quản lý lương)
//   POST /allowance-config/preview {config, month} : so phiếu lương từng người khi chưa áp dụng và khi áp dụng cấu hình đang sửa, không ghi gì
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection, withLockedRecordForCollection } = require('../lib/recordStore');
const { ALLOWANCE_FIELDS, ALLOWANCE_FIELD_LABELS } = require('../lib/laborContract');
const payroll = require('../lib/payroll');
const al = require('../lib/payrollAllowance');

const vnMonth = (m) => m.split('-').reverse().join('/');
function mount(router, { requireManage, requireViewAll, buildComputationAppData, profilesOf, log }) {
  const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/payroll${label}`); } };
  const fields = ALLOWANCE_FIELDS.map(key => ({ key, label: ALLOWANCE_FIELD_LABELS[key] }));
  router.get('/allowance-config', requireViewAll, wrap('/allowance-config', async (req, res) => {
    res.json({ config: al.resolveConfig(await getAppDataValue(al.CONFIG_KEY)), fields, canEdit: payroll.canManagePayroll(req.freshUser) });
  }));
  router.put('/allowance-config', requireManage, wrap('/allowance-config', async (req, res) => {
    let saved, old; await setAppDataValueIfMissing(al.CONFIG_KEY, al.DEFAULT_CONFIG);
    await withLockedAppDataValue(al.CONFIG_KEY, (cur) => {
      old = al.resolveConfig(cur); if (Number(req.body?.rev) !== old.rev) throw new HttpError(409, 'Cấu hình vừa được người khác lưu, vui lòng tải lại trang rồi sửa');
      return (saved = { ...al.cleanConfig(req.body), rev: old.rev + 1, updatedAt: payroll.nowVN(), updatedBy: req.freshUser.username });
    });
    // Mọi kỳ thuộc tháng áp dụng, kể cả kỳ đang tính dở và kỳ đã chốt: gửi duyệt hoặc duyệt lại (sau khi Mở Lại) thì phải Tính Lương lại trước. Phiếu của kỳ đã chốt không đổi.
    const approved = [];
    for (const p of await getAllForCollection('payrollPeriods')) if (al.applies(old, p) || al.applies(saved, p)) { if (p.status === 'APPROVED') approved.push(p.periodName); await withLockedRecordForCollection('payrollPeriods', p.id, (cur) => ({ ...cur, leaveChangedAtMs: Date.now() })); }
    const on = fields.filter(f => saved.items[f.key].on).map(f => `${f.label}${saved.items[f.key].insured ? ' (đóng BHXH)' : ''}`).join(', ');
    log(req, 'ALLOWANCE_CONFIG', al.CONFIG_KEY, `Phụ cấp theo hợp đồng ${saved.enabled ? `bật từ tháng ${vnMonth(saved.from)}` : 'tắt'}. Khoản đưa vào lương: ${on || 'không có'}. Lương đóng BHXH: ${saved.insurance === 'BASE' ? 'lương cơ bản' : 'mức trên hợp đồng, để trống thì lương cơ bản cộng khoản đóng BHXH'}`.slice(0, 900));
    res.json({ ok: true, config: saved, approved });
  }));
  router.post('/allowance-config/preview', requireViewAll, wrap('/allowance-config/preview', async (req, res) => {
    const month = String(req.body?.month || ''); if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Vui lòng chọn tháng xem thử');
    const config = { ...al.cleanConfig(req.body?.config), enabled: true, from: month }, period = { id: 0, periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }, { appData, rateConfig } = await buildComputationAppData(req, period), users = new Map((req.allUsers || []).map(u => [u.username, u])), rows = [];
    const off = { ...appData, [al.CONFIG_KEY]: { enabled: false } }, on = { ...appData, [al.CONFIG_KEY]: config }, codes = new Set(Object.values(al.CODES)); let skipped = 0;
    for (const p of profilesOf(appData, period)) {
      const a = payroll.computeEmployeePayslip(p.employeeCode, period, off, rateConfig), b = payroll.computeEmployeePayslip(p.employeeCode, period, on, rateConfig); if (a.skipped || b.skipped) { skipped++; continue; }
      const u = users.get(p.username), lines = b.details.filter(d => codes.has(d.componentCode)).map(d => ({ label: payroll.PAYROLL_COMPONENTS[d.componentCode].label, amount: d.amount }));
      rows.push({ code: p.employeeCode, name: u?.name || p.fullName || p.employeeCode, dept: u?.dept || b.dept || '', lines, allowance: lines.reduce((s, x) => s + x.amount, 0), lowInsured: !!b.lowInsured, insuredFrom: a.insuranceSalary, insuredTo: b.insuranceSalary, netFrom: a.netPay, netTo: b.netPay });
    }
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0); rows.sort((a, b) => a.code.localeCompare(b.code));
    res.json({ month, rows, skipped, totals: { people: rows.length, withAllowance: rows.filter(r => r.allowance).length, allowance: sum('allowance'), netFrom: sum('netFrom'), netTo: sum('netTo') } });
  }));
}
module.exports = { mount };
