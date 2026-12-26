// routes/attendanceFlow.js — Cấu Hình > Quy Trình Duyệt của Công & Phép. Mount tại /api/attendance-flow. Quy tắc: lib/attendanceFlow.js.
//   GET / ; PUT /main {steps, hrSubstitute} ; POST /rules {type: DEPT|PERSON|STORE, id?, depts|people, levels} ; POST /rules/delete {type, id} ; GET /check?username
const express = require('express');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { insertSystemLog } = require('../lib/systemLogStore');
const { sendCatchError } = require('../lib/errorResponse');
const { HttpError } = require('../lib/httpErrors');
const flow = require('../lib/attendanceFlow');

const router = express.Router();
const canManage = (u) => !!(u?.perms?.admin || u?.perms?.hrAttendanceManage) && hasModuleAccessServer(u, 'hrAttendanceManageTab');
router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => {
  if (!hasModuleAccessServer(req.freshUser, 'hrAttendance') || !canManage(req.freshUser)) return res.status(403).json({ error: 'Cần quyền Quản Lý Công/Phép để xem và sửa quy trình duyệt' });
  next();
});
const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/attendance-flow${label}`); } };
const labelOf = (x) => (typeof x === 'string' ? x : x?.label || '');

async function load(req) {
  const [profiles, depts, stores, jobTitles, storeJobTitles] = await Promise.all(['employeeProfiles', 'depts', 'stores', 'jobTitles', 'storeJobTitles'].map(k => getAppDataValue(k)));
  const users = (req.allUsers || []).filter(u => u.active !== false), codeOf = new Map((profiles || []).filter(p => p.username).map(p => [p.username, p]));
  const used = (store) => users.filter(u => flow.isStore(u) === store).map(u => u.jobTitle), uniq = (l) => { const seen = new Set(); return l.map(x => String(x || '').trim()).filter(x => x && !seen.has(flow.norm(x)) && seen.add(flow.norm(x))).sort((a, b) => a.localeCompare(b, 'vi')); };
  // Danh mục cộng với tên đang dùng thật trên tài khoản, để chức danh chưa khai danh mục vẫn chọn được.
  const lists = { depts: uniq([...(depts || []).map(labelOf), ...users.filter(u => !flow.isStore(u)).map(u => u.dept)]), stores: uniq([...(stores || []).map(labelOf), ...users.filter(flow.isStore).map(u => u.dept)]), titles: uniq([...(jobTitles || []).map(labelOf), ...used(false)]), storeTitles: uniq([...(storeJobTitles || []).map(labelOf), ...used(true)]) };
  lists.depts = lists.depts.filter(d => !lists.stores.includes(d));
  const byName = new Map(users.map(u => [u.username, u]));
  const known = { usernames: new Set(byName.keys()), depts: new Set([...lists.depts, ...lists.stores]), titles: new Set([...lists.titles, ...lists.storeTitles, ...flow.DEFAULT_CONFIG.storeLevels[0].titles]), nameOf: (n) => byName.get(n)?.name || n };
  return { users, codeOf, lists, known };
}
const code = (d, u) => d.codeOf.get(u.username)?.employeeCode || '';
// Người đang làm việc mà chưa có ai duyệt, hoặc có bước đang trống, gom theo đơn vị và lý do.
function missingOf(d, ctx) {
  const groups = new Map();
  for (const u of d.users) {
    if (d.codeOf.get(u.username)?.status !== 'ACTIVE') continue;
    const plan = flow.planOf(u, ctx);
    if (!plan.reason && !plan.gaps.length) continue;
    const reason = plan.reason || `Bước ${plan.gaps.join(', ')} chưa có ai duyệt, phiếu đang bỏ qua bước này`;
    const ruleId = plan.source === 'PERSON' ? ctx.config.personRules.find(r => r.people.includes(u.username)).id : null, key = `${u.dept}|${reason}|${ruleId}`;
    if (!groups.has(key)) groups.set(key, { dept: u.dept || '', store: flow.isStore(u), reason, gap: plan.reason ? null : plan.gaps[0], source: plan.source, ruleId, people: [] });
    groups.get(key).people.push({ username: u.username, name: u.name || u.username, jobTitle: u.jobTitle || '' });
  }
  return [...groups.values()].sort((a, b) => Number(a.store) - Number(b.store) || a.dept.localeCompare(b.dept, 'vi'));
}
async function payload(req, saved) {
  const d = await load(req), ctx = flow.context(saved === undefined ? await getAppDataValue(flow.CONFIG_KEY) : saved, req.allUsers), holders = {};
  // Bước gắn theo chức danh ở dòng theo phòng: hiện tại là những ai. { [id dòng]: [[{ dept, names }], ...theo bước] }
  for (const r of ctx.config.deptRules) holders[r.id] = r.levels.map(l => (l.titles.length ? r.depts.map(dept => ({ dept, names: flow.holders(dept, l.titles, ctx).map(u => u.name || u.username) })) : []));
  const hr = d.users.filter(u => flow.isHr(u) && flow.canOpenApprove(u));
  return {
    config: ctx.config, ...d.lists, holders, maxLevels: flow.MAX_LEVELS, missing: missingOf(d, ctx), hrNames: hr.map(u => u.name || u.username),
    people: d.users.map(u => ({ username: u.username, code: code(d, u), name: u.name || u.username, dept: u.dept || '', jobTitle: u.jobTitle || '', store: flow.isStore(u) })).sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  };
}
async function change(req, fn, actionType, describe) {
  await setAppDataValueIfMissing(flow.CONFIG_KEY, flow.DEFAULT_CONFIG);
  let saved;
  await withLockedAppDataValue(flow.CONFIG_KEY, (cur) => { saved = { ...fn(flow.resolveConfig(cur)), updatedBy: req.freshUser.username, updatedAt: new Date().toISOString() }; return saved; });
  insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType, targetObject: 'Quy Trình Duyệt', description: describe.slice(0, 900), status: 'SUCCESS' })
    .catch(e => console.error('Lỗi ghi nhật ký hệ thống (Quy Trình Duyệt):', e.message));
  return payload(req, saved);
}

router.get('/', wrap('', async (req, res) => { res.json(await payload(req)); }));
router.put('/main', wrap('/main', async (req, res) => {
  const next = flow.cleanMain(req.body), onOff = (b) => (b ? 'bật' : 'tắt');
  res.json(await change(req, (c) => ({ ...c, ...next }), 'FLOW_UPDATE', `${Object.entries(flow.KINDS).map(([k, l]) => `${l}: quản lý ${onOff(next.steps[k].step1)}, Nhân Sự ${onOff(next.steps[k].step2)}`).join('; ')}. Nhân Sự duyệt thay: ${onOff(next.hrSubstitute)}`));
}));
router.post('/rules', wrap('/rules', async (req, res) => {
  const { known } = await load(req), type = String(req.body?.type || ''), id = req.body?.id ? Number(req.body.id) : null, rule = flow.cleanRule(type, req.body, known), names = (l) => l.map(known.nameOf).join(', ');
  const target = type === 'PERSON' ? names(rule.people) : type === 'DEPT' ? rule.depts.join(', ') : 'Mọi siêu thị', chain = rule.levels.map((l, i) => `bước ${i + 1}: ${[l.titles.join(', '), names(l.usernames)].filter(Boolean).join(', ')}`).join('; ');
  res.json(await change(req, (c) => flow.saveRule(c, type, rule, id), 'FLOW_RULE_SAVE', `${target}: ${chain}`));
}));
router.post('/rules/delete', wrap('/rules/delete', async (req, res) => {
  const type = req.body?.type === 'PERSON' ? 'PERSON' : 'DEPT', id = Number(req.body?.id);
  res.json(await change(req, (c) => flow.removeRule(c, type, id), 'FLOW_RULE_DELETE', `Xoá dòng duyệt theo ${type === 'PERSON' ? 'người' : 'phòng'} số ${id}`));
}));
// Phiếu của một người sẽ do ai duyệt.
router.get('/check', wrap('/check', async (req, res) => {
  const ctx = flow.context(await getAppDataValue(flow.CONFIG_KEY), req.allUsers), person = (req.allUsers || []).find(u => u.username === String(req.query.username || ''));
  if (!person) throw new HttpError(404, 'Không tìm thấy nhân viên');
  const plan = flow.planOf(person, ctx), hr = flow.hrUsers(ctx, person.username), managers = plan.steps.filter(x => x.users.length), last = managers.at(-1);
  const kinds = Object.entries(flow.KINDS).map(([k, label]) => {
    const s = ctx.config.steps[k], chain = s.step1 ? managers.map(x => ({ step: x.no, names: x.users.map(u => `${u.name || u.username}${u.jobTitle ? `, ${u.jobTitle}` : ''}`) })) : [];
    // Người duyệt bước cuối cũng là Nhân Sự, hoặc không có Nhân Sự nào khác: xong ở bước đó. Làm thêm luôn phải có Nhân Sự chốt giờ.
    if (k === 'OVERTIME' || !chain.length || (s.step2 && hr.length && !last.users.every(flow.isHr))) chain.push({ hr: true, names: ['Nhân Sự'], nobody: !hr.length });
    return { kind: k, label, chain };
  });
  res.json({ name: person.name || person.username, dept: person.dept || '', reason: plan.reason, kinds });
}));

module.exports = router;
