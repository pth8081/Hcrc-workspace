// routes/kpiFlow.js — Cơ Cấu Tổ Chức > Cấu Hình Đánh Giá KPI. Mount tại /api/kpi-flow. Quy tắc: lib/kpiFlow.js. Xem, thêm, sửa, xoá dòng: lib/flowConfigRouter.js.
//   GET /check?username
const { getAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { HttpError } = require('../lib/httpErrors');
const { buildFlowRouter } = require('../lib/flowConfigRouter');
const kpi = require('../lib/kpiFlow');

// Cùng quyền với màn cũ (routes/orgChart.js canView, canManageKpiFlow): quản trị không tự có quyền ở nhóm Nhân Sự.
const canView = (u) => !!(u?.perms?.orgChartManage || kpi.isManager(u) || u?.perms?.kpiFlowConfigManage);
const { router, wrap } = buildFlowRouter({
  path: '/api/kpi-flow', key: kpi.CONFIG_KEY, name: 'Cấu Hình Đánh Giá KPI', logModule: 'SYSTEM', words: kpi.WORDS, context: kpi.context, hrPick: kpi,
  gapText: (steps) => `Cấp ${steps} chưa có ai đánh giá, nhân viên chưa gửi được phiếu`,
  access: (u) => (hasModuleAccessServer(u, 'orgChart') && hasModuleAccessServer(u, 'orgChartKpi') && canView(u) ? null : 'Bạn không có quyền xem Cấu Hình Đánh Giá KPI'),
  canEdit: (u) => !!(u?.perms?.orgChartManage || u?.perms?.kpiFlowConfigManage || u?.perms?.kpiManage)
});

// KPI của một người do ai đánh giá.
router.get('/check', wrap('/check', async (req, res) => {
  const ctx = kpi.context(await getAppDataValue(kpi.CONFIG_KEY), req.allUsers), person = (req.allUsers || []).find(u => u.username === String(req.query.username || ''));
  if (!person) throw new HttpError(404, 'Không tìm thấy nhân viên');
  res.json(kpi.checkOf(person, ctx, await getAppDataValue('employeeProfiles')));
}));

module.exports = router;
