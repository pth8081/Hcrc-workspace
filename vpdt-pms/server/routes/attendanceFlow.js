// routes/attendanceFlow.js — Cấu Hình > Quy Trình Duyệt của Công & Phép. Mount tại /api/attendance-flow. Quy tắc: lib/attendanceFlow.js. Xem, thêm, sửa, xoá dòng: lib/flowConfigRouter.js.
//   PUT /main {steps, hrSubstitute} ; GET /check?username
const { getAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { HttpError } = require('../lib/httpErrors');
const { buildFlowRouter } = require('../lib/flowConfigRouter');
const flow = require('../lib/attendanceFlow');
const gap = require('../lib/flowApproverGap');
const uploadRateLimiter = require('../lib/uploadRateLimiter');
const { receiveUpload } = require('./objectCatalogImport');
const sendXlsx = async (res, name, wb) => { res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`); await wb.xlsx.write(res); res.end(); };

const canManage = (u) => !!(u?.perms?.admin || u?.perms?.hrAttendanceManage) && hasModuleAccessServer(u, 'hrAttendanceManageTab');
const { router, wrap, change } = buildFlowRouter({
  path: '/api/attendance-flow', key: flow.CONFIG_KEY, name: 'Quy Trình Duyệt', logModule: 'ATTENDANCE', words: flow.WORDS, context: flow.context, titleRules: true, longLeave: true, file: { receiveUpload, uploadRateLimiter, sendXlsx },
  gapText: (steps) => `Bước ${steps} chưa có ai duyệt, nhân viên chưa gửi được phiếu`,
  access: (u) => (hasModuleAccessServer(u, 'hrAttendance') && canManage(u) ? null : 'Cần quyền Quản Lý Công/Phép để xem và sửa quy trình duyệt'), canEdit: canManage
});

router.put('/main', wrap('/main', async (req, res) => {
  const next = flow.cleanMain(req.body), onOff = (b) => (b ? 'bật' : 'tắt');
  res.json(await change(req, (c) => ({ ...c, ...next }), 'FLOW_UPDATE', `${Object.entries(flow.KINDS).map(([k, l]) => `${l}: quản lý ${onOff(next.steps[k].step1)}, Nhân Sự ${onOff(next.steps[k].step2)}`).join('; ')}. Nhân Sự duyệt thay: ${onOff(next.hrSubstitute)}${next.longDays ? `. Nghỉ dài ngày: trên ${next.longDays} ngày` : ''}`));
}));
// Loại phiếu nào đang bị chặn gửi vì thiếu người duyệt, thiếu ở đâu.
function blockedOf(person, ctx, resigned) {
  const by = new Map(); for (const [k, label] of Object.entries(flow.KINDS)) { const s = ctx.config.steps[k], t = gap.gapsOf(person, ctx, { managers: s.step1, hr: s.step2, resigned }).join('. '); if (t) by.set(t, [...(by.get(t) || []), label]); }
  const l = ctx.config.steps.LEAVE, far = l.step1 && flow.longLevels(person, ctx.config).length ? gap.gapsOf(person, ctx, { managers: true, hr: l.step2, long: true, resigned }).join('. ') : ''; if (far && !by.has(far)) by.set(far, [`Nghỉ trên ${ctx.config.longDays} ngày`]);
  return [...by].map(([t, labels]) => `${labels.join(', ')}. ${t}`).join('. ');
}
// Phiếu của một người sẽ do ai duyệt.
router.get('/check', wrap('/check', async (req, res) => {
  const ctx = flow.context(await getAppDataValue(flow.CONFIG_KEY), req.allUsers), person = (req.allUsers || []).find(u => u.username === String(req.query.username || ''));
  if (!person) throw new HttpError(404, 'Không tìm thấy nhân viên');
  const plan = flow.planOf(person, ctx), hr = flow.hrUsers(ctx, person.username), extra = ctx.config.steps.LEAVE.step1 && flow.longLevels(person, ctx.config).length;
  // Có cấp duyệt thêm khi nghỉ dài ngày thì thêm một dòng cho đơn trên mốc.
  const kinds = Object.entries(flow.KINDS).flatMap(([k, label]) => (k === 'LEAVE' && extra ? [[k, label, false], [k, `Nghỉ trên ${ctx.config.longDays} ngày`, true]] : [[k, label, false]])).map(([k, label, long]) => {
    const managers = (long ? flow.planOf(person, ctx, true) : plan).steps.filter(x => x.users.length), last = managers.at(-1), s = ctx.config.steps[k], chain = s.step1 ? managers.map(x => ({ step: x.no, names: x.users.map(u => `${u.name || u.username}${u.jobTitle ? `, ${u.jobTitle}` : ''}`) })) : [];
    // Người duyệt bước cuối cũng là Nhân Sự, hoặc không có Nhân Sự nào khác: xong ở bước đó. Làm thêm luôn phải có Nhân Sự chốt giờ.
    if (k === 'OVERTIME' || !chain.length || (s.step2 && hr.length && !last.users.every(flow.isHr))) chain.push({ hr: true, names: ['Nhân Sự'], nobody: !hr.length });
    return { kind: k, label, chain };
  });
  res.json({ name: person.name || person.username, dept: person.dept || '', reason: plan.reason, blocked: blockedOf(person, ctx, gap.resignedOf(await getAppDataValue('employeeProfiles'))), kinds });
}));

module.exports = router;
