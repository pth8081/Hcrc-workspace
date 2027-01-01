// routes/kpiStoreCare.js — /api/kpi-review/care-config: Siêu Thị Phụ Trách (v33.96), lib/kpiStoreCare.js. Gắn trong routes/kpiReview.js nên đã qua kiểm đăng nhập và quyền vào module.
//   GET / xem ; POST /person { username, stores } ; POST /store { store, usernames, keep } ; GET /export, POST /parse, POST /import { rows } ; sửa cần quyền cấu hình KPI.
const express = require('express');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { sendCatchError } = require('../lib/errorResponse');
const { HttpError } = require('../lib/httpErrors');
const flow = require('../lib/attendanceFlow');
const kpiFlow = require('../lib/kpiFlow');
const care = require('../lib/kpiStoreCare');
const file = require('../lib/kpiStoreCareFile');
const { withAccounts } = require('../lib/workIdentity');

const labelOf = (x) => String(typeof x === 'string' ? x : x?.label || x?.name || '').trim();
module.exports = function buildCareRouter({ isStaff, canConfig, wrap, log, receiveUpload, uploadRateLimiter, sendXlsx }) {
  const router = express.Router(), today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  router.use((req, res, next) => (isStaff(req.freshUser) ? next() : res.status(403).json({ error: 'Bạn không có quyền xem cấu hình KPI' })));
  const edit = (req, res, next) => (canConfig(req.freshUser) ? next() : res.status(403).json({ error: 'Bạn chỉ có quyền xem cấu hình này' }));
  async function load(req) {
    const [profiles, stores, flowSaved] = await Promise.all([getAppDataValue('employeeProfiles'), getAppDataValue('stores'), getAppDataValue(kpiFlow.CONFIG_KEY)]), code = new Map(withAccounts(profiles, req.allUsers, 'kpiReview').filter(p => p?.username && p.employeeCode).map(p => [p.username, p.employeeCode]));
    const people = (req.allUsers || []).filter(u => u.active !== false).map(u => ({ username: u.username, code: code.get(u.username) || u.username, name: u.name || u.username, dept: u.dept || '', jobTitle: u.jobTitle || '', store: flow.isStore(u) })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    return { people, stores: [...new Set([...(stores || []).map(labelOf), ...(req.allUsers || []).filter(u => u.active !== false && flow.isStore(u)).map(u => String(u.dept || ''))].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')), flowSaved };
  }
  async function payload(req, saved) {
    const d = await load(req), config = care.resolve(saved), ctx = kpiFlow.context(d.flowSaved, req.allUsers, { saved }), at = today(), byName = new Map((req.allUsers || []).map(u => [u.username, u])), known = new Map(d.people.map(p => [p.username, p])), c = ctx.config;
    // Chức danh thay mặt siêu thị: lấy ở các cấp "siêu thị phụ trách" đang khai, chưa khai thì Giám đốc siêu thị, Cửa hàng trưởng.
    const levels = [...c.storeLevels, ...[c.deptRules, c.titleRules, c.personRules].flatMap(rows => rows.flatMap(r => r.levels))].filter(l => l.care), titles = levels.length ? [...new Set(levels.flatMap(l => l.titles))] : care.TITLES, who = (l) => l.map(u => ({ username: u.username, name: u.name || u.username, jobTitle: u.jobTitle || '' }));
    const at1 = new Map(), of = (store) => { if (!at1.has(store)) { const e = care.evaluatorsOf(config, store, titles, ctx); at1.set(store, { names: who(e.users), picked: e.picked, holders: who(e.holders) }); } return at1.get(store); }, used = new Map();
    const rows = config.people.map(p => { const u = known.get(p.username) || { username: p.username, code: '', name: `${byName.get(p.username)?.name || p.username} (tài khoản đã khoá)`, dept: byName.get(p.username)?.dept || '', jobTitle: '', gone: true }; return { ...u, stores: p.stores.map(s => { const on = care.inForce(s, at); if (on && !u.gone) used.set(s.store, (used.get(s.store) || 0) + 1); return { ...s, on, who: of(s.store).names.filter(x => x.username !== p.username) }; }) }; }).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    return { canEdit: canConfig(req.freshUser), inUse: levels.length > 0, titles, rows, people: d.people, stores: d.stores, units: [...new Set([...d.stores, ...Object.keys(config.evaluators), ...rows.flatMap(r => r.stores.map(s => s.store))])].sort((a, b) => a.localeCompare(b, 'vi')).map(store => ({ store, ...of(store), chosen: config.evaluators[store]?.usernames || [], keep: config.evaluators[store]?.keep === true, people: used.get(store) || 0 })) };
  }
  async function change(req, fn) { await setAppDataValueIfMissing(care.CONFIG_KEY, {}); let saved; await withLockedAppDataValue(care.CONFIG_KEY, (cur) => { saved = { ...fn(cur), updatedBy: req.freshUser.username, updatedAt: new Date().toISOString() }; return saved; }); return payload(req, saved); }
  const sets = (d) => ({ usernames: new Set(d.people.map(p => p.username)), stores: new Set(d.stores) });
  router.get('/', wrap('/care-config', async (req, res) => { res.json(await payload(req, req.kpiCare)); }));
  router.post('/person', edit, wrap('/care-config/person', async (req, res) => {
    const d = await load(req), username = String(req.body?.username || ''), name = d.people.find(p => p.username === username)?.name || username, data = await change(req, (cur) => care.setPerson(cur, username, req.body?.stores, sets(d))), mine = data.rows.find(r => r.username === username);
    log(req, 'KPI_CARE_PERSON', username, `Siêu thị phụ trách của ${name}: ${mine ? file.show(mine.stores) : 'bỏ hết'}`); res.json(data);
  }));
  router.post('/store', edit, wrap('/care-config/store', async (req, res) => {
    const d = await load(req), store = String(req.body?.store || ''), data = await change(req, (cur) => care.setEvaluator(cur, store, req.body, sets(d))), x = data.units.find(u => u.store === store);
    log(req, 'KPI_CARE_STORE', store, `Người đánh giá thay của ${store}: ${x?.chosen.length ? `${x.chosen.map(n => d.people.find(p => p.username === n)?.name || n).join(', ')}${x.keep ? ', dùng cả khi có giám đốc' : ''}` : 'bỏ chọn'}`); res.json(data);
  }));
  router.get('/export', edit, wrap('/care-config/export', async (req, res) => { const d = await load(req); await sendXlsx(res, 'SieuThiPhuTrach', file.workbook(req.kpiCare, d.people, d.stores)); }));
  router.post('/parse', edit, uploadRateLimiter, async (req, res) => {
    const label = 'POST /api/kpi-review/care-config/parse', f = await receiveUpload(req, res, label); if (!f) return; if (f.ext !== '.xlsx') return res.status(400).json({ error: 'Chỉ nhận file Excel (.xlsx)' });
    try { const rows = await file.parseFile(f.buffer), d = await load(req); res.json({ rows, items: file.apply(req.kpiCare, rows, d.people, d.stores).items }); } catch (err) { sendCatchError(res, err, label); }
  });
  router.post('/import', edit, wrap('/care-config/import', async (req, res) => {
    const rows = file.cleanRows(req.body?.rows), d = await load(req), want = Array.isArray(req.body?.was) ? new Map(req.body.was.map(x => [String(x?.code), String(x?.old ?? '')])) : null; let items = [];
    const data = await change(req, (cur) => { const r = file.apply(cur, rows, d.people, d.stores); items = r.items; if (want && items.some(x => x.action !== 'ERROR' && want.has(x.code) && want.get(x.code) !== x.old)) throw new HttpError(409, 'Người khác vừa sửa danh sách này, vui lòng nhập lại file để xem bản mới'); return r.saved; }), n = (a) => items.filter(x => x.action === a).length;
    log(req, 'KPI_CARE_IMPORT', 'Siêu Thị Phụ Trách', `Nhập file: thêm ${n('ADD')}, sửa ${n('EDIT')}, giữ nguyên ${n('SAME')}, lỗi ${n('ERROR')}`); res.json({ data, items });
  }));
  return router;
};
