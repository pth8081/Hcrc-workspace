// routes/payrollContract.js — v33.37: hợp đồng đổi tiền sau khi đã Tính Lương thì phải tính lại mới gửi duyệt, duyệt được. Gắn vào routes/payroll.js. Quy tắc: lib/payrollContractCheck.js.
//   GET /periods/:id/contract-changes : những người có tiền trên hợp đồng khác số đã tính, để hiện ở chi tiết kỳ và hỏi lại trước khi chốt
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { getAllAppData } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const payroll = require('../lib/payroll');
const { contractChanges, blocking, signOf, describe } = require('../lib/payrollContractCheck');

async function changesOf(req, period, profilesOf) {
  const [plain, laborContracts, hrProcesses, payslips] = await Promise.all([getAllAppData(), ...['laborContracts', 'hrProcesses', 'payslips'].map(getAllForCollection)]), appData = { ...plain, laborContracts, hrProcesses, users: req.allUsers };
  return { appData, list: contractChanges(period, payslips.filter(s => s.periodId === period.id), profilesOf(appData, period), appData, Object.assign(payroll.defaultRateConfig(), plain.payrollRateConfig || {})) };
}
const find = async (id) => (await getAllForCollection('payrollPeriods')).find(p => p.id === Number(id));
// Phụ cấp, mức BHXH và lương sửa thẳng trên hợp đồng không có ngày hiệu lực: đổi cho tháng sau vẫn hiện là khác với kỳ này, mà tính lại thì kỳ này bị trả theo mức mới.
// Nên lúc Gửi Duyệt được giữ số đã tính nếu ghi lý do ({ keepContract: { sign, reason } }); lưu period.contractKept để người duyệt thấy, và chỉ đúng với danh sách thay đổi lúc đó.
// status: trạng thái mà bước này nhận; kỳ ở trạng thái khác thì để bước sau báo lỗi như cũ.
const contractGate = (status, todo, profilesOf) => async (req, res, next) => {
  try {
    const keep = req.body?.keepContract; req.body = { ...req.body, contractKept: null }; // chỉ máy chủ được đặt contractKept
    const period = await find(req.params.id);
    const changedAt = Math.max(period?.leaveChangedAtMs || 0, period?.overtimeChangedAtMs || 0); // đã bị đánh dấu phải tính lại vì lý do khác: để lib/payroll.js báo đúng lý do đó
    if (period?.status === status && period.employeeCount && !(changedAt && !(period.calculatedAtMs > changedAt))) { const { list } = await changesOf(req, period, profilesOf); const block = blocking(list), sign = signOf(list), reason = String(keep?.reason || '').trim().slice(0, 300), kept = status === 'DRAFT' ? keep?.sign === sign && !!reason : period.contractKept?.sign === sign; if (block.length && kept) req.body.contractKept = { sign, reason, codes: block.map(c => c.employeeCode) }; // không ghi số tiền vào kỳ lương
    else if (block.length) throw new HttpError(409, `Lương hoặc phụ cấp của ${block.length} người đã khác lần Tính Lương cuối do hợp đồng hoặc cấu hình thay đổi: ${describe(block)} — ${todo}`); }
    next();
  } catch (err) { sendCatchError(res, err, `payroll${req.path}`); }
};
function mount(router, { requireViewAll, profilesOf }) {
  router.get('/periods/:id/contract-changes', requireViewAll, async (req, res) => {
    try {
      const period = await find(req.params.id); if (!period) throw new HttpError(404, 'Không tìm thấy kỳ lương');
      if (!period.employeeCount || ['FINALIZED', 'PUBLISHED'].includes(period.status)) return res.json({ changes: [] }); // chưa tính, hoặc đã khoá số
      const { appData, list } = await changesOf(req, period, profilesOf), users = new Map((req.allUsers || []).map(u => [u.username, u.name])), names = new Map((appData.employeeProfiles || []).map(p => [p.employeeCode, users.get(p.username) || p.fullName || '']));
      res.json({ sign: signOf(list), kept: period.contractKept?.sign === signOf(list) && blocking(list).length ? period.contractKept : null, changes: list.map(c => ({ ...c, name: names.get(c.employeeCode) || '' })) });
    } catch (err) { sendCatchError(res, err, `payroll/periods/${req.params.id}/contract-changes`); }
  });
}
module.exports = { mount, contractGate };
