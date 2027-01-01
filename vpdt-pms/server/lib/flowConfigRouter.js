// lib/flowConfigRouter.js — Route xem và sửa cấu hình "ai duyệt/đánh giá ai" theo người, phòng, siêu thị, nhiều bước. Dùng cho routes/attendanceFlow.js (công phép) và routes/kpiFlow.js (KPI).
//   GET / ; có o.file thì thêm GET /people/export?side, POST /people/parse?side, POST /people/import {side, rows} cho các dòng theo người (lib/flowPeopleFile.js)
//   POST /rules {type: DEPT|TITLE|PERSON|STORE, id?, depts|people|side+jobTitles+depts, levels} ; POST /rules/delete {type, id}
// o: { path, key: khoá lưu cấu hình, name, logModule, words, context(saved, users), gapText(bước), access(user): null hoặc câu báo lỗi, canEdit(user, req) }
// titleRules: bật dòng theo chức danh (KPI, Công & Phép).
// hrPick (lib/kpiFlow.js): chọn được người xác nhận bước Nhân Sự cho từng dòng.
// context nhận thêm req để KPI lấy Siêu Thị Phụ Trách theo kỳ. gapText(bước, kế hoạch).
// Cấu hình không nằm ở khoá riêng (kỳ KPI, routes/kpiReview.js) thì đưa thêm read(req) và write(req, fn) trả cấu hình đã lưu ; extra(req, config): phần gửi kèm ; block: chỉ xét còn thiếu của khối HO hoặc STORE ; covers(req, dept): chỉ xét những đơn vị này.
const express = require('express');
const { requireAuth, blockIfMustChangePassword } = require('./auth');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
const { insertSystemLog } = require('./systemLogStore');
const { sendCatchError } = require('./errorResponse');
const flow = require('./attendanceFlow');

const labelOf = (x) => (typeof x === 'string' ? x : x?.label || '');

function buildFlowRouter(o) {
  const router = express.Router();
  router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => { const error = o.access(req.freshUser); if (error) return res.status(403).json({ error }); next(); });
  const editOnly = (req, res, next) => { if (!o.canEdit(req.freshUser, req)) return res.status(403).json({ error: 'Bạn chỉ có quyền xem cấu hình này' }); next(); };
  const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} ${o.path}${label}`); } };

  async function load(req) {
    const [profiles, depts, stores, jobTitles, storeJobTitles] = await Promise.all(['employeeProfiles', 'depts', 'stores', 'jobTitles', 'storeJobTitles'].map(k => getAppDataValue(k)));
    const users = (req.allUsers || []).filter(u => u.active !== false), codeOf = new Map((profiles || []).filter(p => p.username).map(p => [p.username, p]));
    const used = (store) => users.filter(u => flow.isStore(u) === store).map(u => u.jobTitle), uniq = (l) => { const seen = new Set(); return l.map(x => String(x || '').trim()).filter(x => x && !seen.has(flow.norm(x)) && seen.add(flow.norm(x))).sort((a, b) => a.localeCompare(b, 'vi')); };
    // Danh mục cộng với tên đang dùng thật trên tài khoản, để chức danh chưa khai danh mục vẫn chọn được.
    const lists = { depts: uniq([...(depts || []).map(labelOf), ...users.filter(u => !flow.isStore(u)).map(u => u.dept)]), stores: uniq([...(stores || []).map(labelOf), ...users.filter(flow.isStore).map(u => u.dept)]), titles: uniq([...(jobTitles || []).map(labelOf), ...used(false)]), storeTitles: uniq([...(storeJobTitles || []).map(labelOf), ...used(true)]) };
    const inCatalog = new Set((depts || []).map(x => flow.norm(labelOf(x)))), storeCatalog = new Set((stores || []).map(x => flow.norm(labelOf(x)))); lists.stores = lists.stores.filter(d => storeCatalog.has(flow.norm(d)) || !inCatalog.has(flow.norm(d))); lists.depts = lists.depts.filter(d => inCatalog.has(flow.norm(d)) || !lists.stores.includes(d)); // một tài khoản khai nhầm khối không làm mất phòng
    const byName = new Map(users.map(u => [u.username, u]));
    const known = { usernames: new Set(byName.keys()), depts: new Set([...lists.depts, ...lists.stores]), titles: new Set([...lists.titles, ...lists.storeTitles, ...flow.DEFAULT_CONFIG.storeLevels[0].titles]), nameOf: (n) => byName.get(n)?.name || n, hrPick: !!o.hrPick, titleRules: !!o.titleRules, longLeave: !!o.longLeave, stores: new Set(lists.stores), hoDepts: new Set(lists.depts) };
    return { users, codeOf, lists, known };
  }
  const code = (d, u) => d.codeOf.get(u.username)?.employeeCode || '';
  // Người đang làm việc mà chưa có ai duyệt, hoặc có bước đang trống, gom theo đơn vị và lý do.
  function missingOf(d, ctx) {
    const groups = new Map();
    for (const u of d.users) {
      if (d.codeOf.get(u.username)?.status !== 'ACTIVE') continue;
      const plan = flow.planOf(u, ctx), hrLost = !!o.hrPick && o.hrPick.hrOf(u, ctx).lost;
      // Cấp duyệt thêm khi nghỉ dài ngày không còn ai: đơn dài ngày đang bị chặn gửi.
      if (o.longLeave && ctx.config.steps.LEAVE.step1) {
        const c = ctx.config, long = flow.planOf(u, ctx, true), lost = long.gaps.filter(n => n > long.baseCount).map(n => n - long.baseCount);
        if (lost.length) {
          const own = c.longRules.find(r => r.depts.includes(u.dept)), reason = `Nghỉ trên ${c.longDays} ngày: cấp duyệt thêm ${lost.join(', ')} chưa có ai duyệt, nhân viên chưa gửi được đơn dài ngày`, key = `LONG|${u.dept}|${reason}`;
          if (!groups.has(key)) groups.set(key, { dept: u.dept || '', store: flow.isStore(u), reason, self: false, gap: lost[0], source: 'LONG', ruleId: own ? own.id : null, people: [] });
          groups.get(key).people.push({ username: u.username, name: u.name || u.username, jobTitle: u.jobTitle || '' });
        }
      }
      if (!plan.reason && !plan.gaps.length && !hrLost) continue;
      const reason = plan.reason || (plan.gaps.length ? o.gapText(plan.gaps.join(', '), plan) : 'Người Nhân Sự đã chọn không xác nhận được, nhân viên chưa gửi được phiếu');
      const ruleId = plan.source === 'PERSON' ? ctx.config.personRules.find(r => r.people.includes(u.username)).id : plan.source === 'TITLE' ? flow.titleRuleOf(u, ctx.config).id : null, key = `${u.dept}|${reason}|${plan.source}|${ruleId}`;
      if (!groups.has(key)) groups.set(key, { dept: u.dept || '', store: flow.isStore(u), reason, self: !!plan.reason && plan.self, gap: plan.reason ? null : plan.gaps[0] || 'HR', source: plan.source, ruleId, people: [] });
      groups.get(key).people.push({ username: u.username, name: u.name || u.username, jobTitle: u.jobTitle || '' });
    }
    return [...groups.values()].sort((a, b) => Number(a.store) - Number(b.store) || a.dept.localeCompare(b.dept, 'vi'));
  }
  const read = o.read || (() => getAppDataValue(o.key));
  async function payload(req, saved) {
    const d = await load(req), ctx = o.context(saved === undefined ? await read(req) : saved, req.allUsers, req), holders = {};
    // Bước gắn theo chức danh ở dòng theo phòng: hiện tại là những ai. { [id dòng]: [[{ dept, names }], ...theo bước] }
    for (const r of ctx.config.deptRules) holders[r.id] = r.levels.map(l => (l.titles.length && !l.dept && !l.care ? r.depts.map(dept => ({ dept, names: flow.holders(dept, l.titles, ctx).map(u => u.name || u.username) })) : []));
    // Bước lấy chức danh ở một phòng cố định: { [id bước]: [tên người đang giữ] }
    const c = ctx.config, placeHolders = Object.fromEntries([c.storeLevels, c.longHO, c.longSTORE, ...[c.deptRules, c.titleRules, c.personRules, c.longRules].flatMap(rows => rows.map(r => r.levels))].flat().filter(l => l.dept).map(l => [l.id, flow.levelHolders(l, '', ctx).filter(ctx.can).map(u => u.name || u.username)]));
    // Dòng theo chức danh: xét ở từng đơn vị đang có người giữ chức danh đó. titleCount: số người đang theo dòng này.
    const titleHolders = {}, titleCount = {};
    if (o.titleRules) for (const [r, people] of flow.peopleByTitleRule(d.users, ctx.config)) {
      const at = [...new Set(people.map(u => u.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')); titleCount[r.id] = people.length;
      titleHolders[r.id] = r.levels.map(l => (l.titles.length && !l.dept && !l.care ? at.map(dept => ({ dept, names: flow.holders(dept, l.titles, ctx).map(u => u.name || u.username) })) : []));
    }
    const hr = d.users.filter(u => ctx.hr(u) && ctx.can(u)), hrNow = o.hrPick ? { hrPick: true, hrHolders: Object.fromEntries([...ctx.config.deptRules.map(r => [`D${r.id}`, r.hr]), ...ctx.config.titleRules.map(r => [`T${r.id}`, r.hr]), ...ctx.config.personRules.map(r => [`P${r.id}`, r.hr]), ['STORE', ctx.config.storeHr]].filter(([, x]) => x).map(([k, x]) => [k, o.hrPick.namedHr(x, ctx).map(u => u.name || u.username)])) } : {};
    return {
      config: ctx.config, ...hrNow, canEdit: o.canEdit(req.freshUser, req), ...(o.extra ? await o.extra(req, ctx.config) : {}), ...d.lists, holders, placeHolders, ...(o.titleRules ? { titleHolders, titleCount } : {}), maxLevels: flow.MAX_LEVELS, missing: missingOf(d, ctx).filter(g => (!o.block || g.store === (o.block(req) === 'STORE')) && (!o.covers || o.covers(req, g.dept))), hrNames: hr.map(u => u.name || u.username),
      people: d.users.map(u => ({ username: u.username, code: code(d, u), name: u.name || u.username, dept: u.dept || '', jobTitle: u.jobTitle || '', store: flow.isStore(u), more: (u.secondaryPositions || []).filter(p => p?.dept && p.jobTitle && p.source !== 'HR_PROFILE').map(p => [p.dept, p.jobTitle]) })).sort((a, b) => a.name.localeCompare(b.name, 'vi'))
    };
  }
  async function change(req, fn, actionType, describe) {
    let saved;
    if (o.write) saved = await o.write(req, fn);
    else { await setAppDataValueIfMissing(o.key, flow.DEFAULT_CONFIG); await withLockedAppDataValue(o.key, (cur) => { saved = { ...fn(flow.resolveConfig(cur)), updatedBy: req.freshUser.username, updatedAt: new Date().toISOString() }; return saved; }); }
    insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: o.logModule, actionType, targetObject: o.nameOf ? o.nameOf(req) : o.name, description: (typeof describe === 'function' ? describe() : describe).slice(0, 900), status: 'SUCCESS' })
      .catch(e => console.error(`Lỗi ghi nhật ký hệ thống (${o.name}):`, e.message));
    return payload(req, saved);
  }

  router.get('/', wrap('', async (req, res) => { res.json(await payload(req)); }));
  router.post('/rules', editOnly, wrap('/rules', async (req, res) => {
    const { known } = await load(req), type = String(req.body?.type || ''), id = req.body?.id ? Number(req.body.id) : null, rule = flow.cleanRule(type, req.body, known, o.words), names = (l) => l.map(known.nameOf).join(', ');
    const target = type === 'PERSON' ? names(rule.people) : type === 'DEPT' ? rule.depts.join(', ') : type === 'LONG' ? `Nghỉ dài ngày, ${rule.side === 'STORE' ? 'mọi siêu thị' : 'khối văn phòng'}` : type === 'LONG_DEPT' ? `Nghỉ dài ngày, ${rule.depts.join(', ')}` : type === 'TITLE' ? `Chức danh ${rule.jobTitles.join(', ')} (${rule.depts.length ? rule.depts.join(', ') : rule.side === 'STORE' ? 'mọi siêu thị' : 'mọi phòng'})` : 'Mọi siêu thị', chain = rule.levels.map((l, i) => `${o.words.step.toLowerCase()} ${i + 1}: ${[l.signer ? [l.signer.name, l.signer.title].filter(Boolean).join(', ') : '', l.titles.length ? flow.atPlace(l) : '', names(l.usernames)].filter(Boolean).join(', ')}${l.care ? ' ở các siêu thị phụ trách' : ''}${l.paper ? ' (ký bên ngoài)' : ''}`).join('; ') + (rule.hr ? `; Nhân Sự: ${rule.hr.titles.length ? `${rule.hr.titles.join(', ')} của ${rule.hr.dept}` : names(rule.hr.usernames)}` : '');
    res.json(await change(req, (c) => flow.saveRule(c, type, rule, id), 'FLOW_RULE_SAVE', `${target}: ${chain}`));
  }));
  router.post('/rules/delete', editOnly, wrap('/rules/delete', async (req, res) => {
    const type = Object.hasOwn(flow.RULE_KEYS, String(req.body?.type)) || (o.longLeave && req.body?.type === 'LONG') ? String(req.body.type) : 'DEPT', id = Number(req.body?.id), side = req.body?.side === 'STORE' ? 'STORE' : 'HO';
    res.json(await change(req, (c) => flow.removeRule(c, type, id, side), 'FLOW_RULE_DELETE', type === 'LONG' ? `Bỏ cấp duyệt thêm khi nghỉ dài ngày của ${side === 'STORE' ? 'siêu thị' : 'khối văn phòng'}` : `Xoá dòng ${type === 'LONG_DEPT' ? 'nghỉ dài ngày ' : ''}theo ${{ PERSON: 'người', TITLE: 'chức danh' }[type] || 'phòng'} số ${id}`));
  }));
  if (o.file) {
    const people = require('./flowPeopleFile'), { HttpError } = require('./httpErrors'), { receiveUpload, uploadRateLimiter, sendXlsx } = o.file; // sendXlsx(res, tên, wb)
    const sideOf = (req, v) => { const side = v === 'STORE' ? 'STORE' : 'HO'; if (o.block && o.block(req) !== side) throw new HttpError(400, 'Kỳ này không dùng cho khối đã chọn'); return side; };
    router.get('/people/export', editOnly, wrap('/people/export', async (req, res) => {
      const side = sideOf(req, req.query.side), d = await load(req); await sendXlsx(res, `${people.textOf(o.words).file}_${side === 'STORE' ? 'SieuThi' : 'HO'}`, people.workbook(o.covers ? { ...d, users: d.users.filter(u => o.covers(req, u.dept)), all: d.users } : d, o.context(await read(req), req.allUsers, req), side, side === 'STORE' ? 'Siêu thị' : 'Khối văn phòng', o.words));
    }));
    router.post('/people/parse', editOnly, uploadRateLimiter, async (req, res) => {
      const label = `POST ${o.path}/people/parse`, file = await receiveUpload(req, res, label); if (!file) return; if (file.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx)' });
      try { const side = sideOf(req, req.query.side), rows = await people.parseFile(file.buffer, o.words), { items } = people.apply(flow.resolveConfig(await read(req)), rows, await load(req), side, o.words); res.json({ rows: rows.map((r, i) => ({ ...r, was: items[i].old })), items }); } catch (err) { sendCatchError(res, err, label); }
    });
    router.post('/people/import', editOnly, wrap('/people/import', async (req, res) => {
      const side = sideOf(req, req.body?.side), rows = people.cleanRows(req.body?.rows, o.words), d = await load(req); let items = [];
      const done = (a) => items.filter(x => x.action === a).length, data = await change(req, (c) => { const r = people.apply(c, rows, d, side, o.words); items = r.items; return r.config; }, 'FLOW_PEOPLE_IMPORT', () => `Nhập file ${people.textOf(o.words).log} ${side === 'STORE' ? 'siêu thị' : 'khối văn phòng'}: thêm ${done('ADD')}, sửa ${done('EDIT')}, bỏ ${done('DELETE')}, lỗi ${done('ERROR')}. ${items.filter(x => ['ADD', 'EDIT', 'DELETE'].includes(x.action)).map(x => `${x.person.code || x.person.username}: ${x.next || 'bỏ dòng riêng'}`).join('; ')}`);
      res.json({ data, items });
    }));
  }
  return { router, wrap, change };
}

module.exports = { buildFlowRouter };
