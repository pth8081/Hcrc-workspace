// routes/kpiSummary.js — /api/kpi-review/summary: Bảng Tổng Hợp KPI của phòng, siêu thị (v33.97), quy tắc ở lib/kpiSummary.js. Gắn trong routes/kpiReview.js nên đã qua kiểm đăng nhập và quyền vào module.
//   GET /?month danh sách ; GET /:id ; POST /create { month, units: [{ block, dept, skip: { mã: lý do } }] } lập hoặc lập lại ; POST /approve-bulk { items: [{ id, rev, done }] } ; POST /:id/approve, /return, /remove, /signed (bảng cũ) ; POST /:id/close nhập bản ký và chốt, /:id/reopen mở lại bước chốt
//   GET /:id/export, /export?month, /print?ids, /:id/signed/:step ; GET, POST /config (rules, rules/delete)
const express = require('express');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { requireApprovalGrant } = require('../lib/approvalAuth');
const { withAppLock } = require('../lib/recordStore');
const { buildMultiSheetWorkbook } = require('../lib/adminExport');
const { HttpError } = require('../lib/httpErrors');
const flow = require('../lib/attendanceFlow');
const kpiFlow = require('../lib/kpiFlow');
const sum = require('../lib/kpiSummary');
const store = require('../lib/kpiSummaryStore');
const signedFile = require('../lib/kpiSignedFile');
const { queryUnits } = require('../lib/kpiReviewStore');

const labelOf = (x) => String(typeof x === 'string' ? x : x?.label || x?.name || '').trim(), vnMonth = (m) => `${m.slice(5)}/${m.slice(0, 4)}`, BLOCK = { HO: 'Khối HO', STORE: 'Khối Siêu Thị' };
// Khoá chung của một tháng: lập bảng và sửa phiếu đã hoàn tất không chạy chen nhau.
const lockMonth = (month, fn) => withAppLock(`kpi_summary:${month}`, fn);
// Phiếu đã nằm trong bảng thì không đổi điểm, không mở lại được.
async function assertFree(month, code) { const x = await store.holding(month, code); if (x) throw new HttpError(409, `Phiếu này đã nằm trong Bảng Tổng Hợp KPI tháng ${vnMonth(month)} của ${x.dept}. Vào Bảng Tổng Hợp trả lại hoặc bỏ bảng đó trước, sửa xong thì lập lại`); }

function buildRouter({ slips, loadContext, reportRows, isHr, canReportAll, canConfig, readMonth, thisMonth, wrap, log, notify, now, today, sendXlsx, uploadRateLimiter }) {
  const router = express.Router();
  const ctxOf = (req) => (req.kpiSumCtx ||= kpiFlow.context(null, req.allUsers)), configOf = async (req) => (req.kpiSumConfig ||= sum.resolve(await getAppDataValue(sum.CONFIG_KEY))), stepsOf = async (req, x) => sum.stepsFor(await configOf(req), x, ctxOf(req)), sees = (req, x, steps) => canReportAll(req.freshUser) || sum.canView(x, steps, req.freshUser);
  const show = async (req, x) => sum.view(x, await stepsOf(req, x), req.freshUser);
  async function load(req, id) { const x = await store.get(Number(id)); if (!x) throw new HttpError(404, 'Không tìm thấy bảng tổng hợp này'); if (!sees(req, x, await stepsOf(req, x))) throw new HttpError(403, 'Bạn không có quyền xem bảng này'); return x; }
  const checkRev = (x, rev) => { if (Number(rev) !== x.rev) throw new HttpError(409, 'Bảng này vừa được xử lý ở nơi khác, vui lòng tải lại trang rồi làm tiếp'); };
  const brief = ({ rows, excluded, log: l, ...x }) => ({ ...x, skipped: excluded.length });
  async function unitsOf(req, month) {
    const by = new Map(); for (const r of await reportRows(req, await loadContext(req), month)) { const k = `${r.block}|${r.dept}`; if (!by.has(k)) by.set(k, { block: r.block, dept: r.dept, people: [] }); by.get(k).people.push(r); } return [...by.values()].filter(u => u.dept);
  }
  router.get('/', wrap('/summary', async (req, res) => {
    const month = readMonth(req.query.month || thisMonth()), hr = isHr(req.freshUser), all = await store.query(month), rows = []; for (const x of all) if (sees(req, x, await stepsOf(req, x))) rows.push({ ...brief(await show(req, x)) });
    if (hr) {
      // Đơn vị chưa có bảng, và bảng cần lập lại: kèm danh sách người để Nhân Sự ghi ai không tính.
      const have = new Map(rows.map(x => [`${x.block}|${x.dept}`, x])), within = new Map(all.map(x => [x.id, new Set(x.rows.map(r => r.code))])); for (const u of await unitsOf(req, month)) {
        const x = have.get(`${u.block}|${u.dept}`), steps = await stepsOf(req, u), paper = steps.some(s => s.paper), open = u.people.filter(p => !sum.isReady(p, paper)), info = { people: u.people.length, done: u.people.length - open.length, open: open.map(p => ({ code: p.code, name: p.name, jobTitle: p.jobTitle, stageText: p.stageText })) };
        if (x) { x.now = { ...info, late: x.status === 'RETURNED' ? 0 : u.people.filter(p => sum.isReady(p, paper) && !within.get(x.id).has(p.code)).length }; continue; } rows.push({ block: u.block, dept: u.dept, month, status: open.length ? 'WAIT' : 'READY', stateText: open.length ? 'Chưa đủ phiếu' : 'Sẵn sàng lập bảng', lack: sum.lackOf(steps), now: info });
      }
    }
    res.json({ month, summary: true, hr, canConfig: canConfig(req.freshUser), rows: rows.sort((a, b) => a.block.localeCompare(b.block) || a.dept.localeCompare(b.dept, 'vi')) });
  }));
  // Mỗi đơn vị một kết quả riêng, đơn vị lỗi không chặn đơn vị khác.
  router.post('/create', wrap('/summary/create', async (req, res) => {
    if (!isHr(req.freshUser)) throw new HttpError(403, 'Chỉ Nhân Sự quản lý KPI mới lập bảng tổng hợp'); const month = readMonth(req.body?.month), want = (Array.isArray(req.body?.units) ? req.body.units : []).slice(0, 300), out = [], tell = new Map(); if (!want.length) throw new HttpError(400, 'Chưa chọn đơn vị nào');
    await lockMonth(month, async () => {
      const sheets = await store.query(month); for (const x of sheets) if (x.sign && x.status === 'RETURNED') await slips.undo(req, x); // lần trả lại trước bị đứt giữa chừng thì gỡ nốt
      const units = new Map((await unitsOf(req, month)).map(u => [`${u.block}|${u.dept}`, u])), old = new Map(sheets.map(x => [`${x.block}|${x.dept}`, x]));
      for (const w of want) {
        const k = `${w?.block}|${w?.dept}`, u = units.get(k), had = old.get(k); try {
          if (!u) throw new HttpError(404, 'Không tìm thấy đơn vị này trong kỳ KPI'); const unit = { month, block: u.block, dept: u.dept }, steps = await stepsOf(req, unit), skip = w.skip && typeof w.skip === 'object' ? w.skip : {}, content = sum.build(u.people, skip, steps.some(s => s.paper)), twice = [...old.values()].filter(x => x.status !== 'RETURNED' && x.id !== had?.id).flatMap(x => x.rows.filter(r => content.rows.some(c => c.code === r.code)).map(r => `${r.name} đã nằm trong bảng của ${x.dept}`)); if (twice.length) throw new HttpError(409, twice.slice(0, 3).join('; ')); const x = had ? await store.update(had.id, (cur) => { if (w.rev !== undefined) checkRev(cur, w.rev); return sum.create(unit, content, steps, req.freshUser, now(), cur); }) : await store.insert(sum.create(unit, content, steps, req.freshUser, now()));
          old.set(k, x); log(req, 'KPI_SUMMARY_CREATE', u.dept, `${had ? 'Lập lại' : 'Lập'} bảng tổng hợp KPI tháng ${vnMonth(month)}: ${x.totals.people} người, trung bình ${x.totals.final}%${x.excluded.length ? `, không tính ${x.excluded.length} người` : ''}`); tellNext(tell, x, steps); out.push({ dept: u.dept, ok: true });
        } catch (err) { if (!(err instanceof HttpError)) throw err; out.push({ dept: String(w?.dept || '').slice(0, 200), error: err.message }); }
      }
    });
    send(tell); res.json({ items: out });
  }));
  // Người nhận chỉ có một thông báo cho cả lượt.
  function tellNext(tell, x, steps) { for (const u of sum.nextOf(x, steps)?.users || []) { const k = `${u.username}|${x.month}`; tell.set(k, [...(tell.get(k) || []), x.dept]); } }
  function send(tell) { for (const [k, l] of tell) { const [u, m] = k.split('|'); notify([u], `${l.length} bảng tổng hợp KPI tháng ${vnMonth(m)} chờ bạn xác nhận`, `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` và ${l.length - 5} đơn vị khác` : ''}`); } }
  const managers = (x) => [...new Set((x.log || []).filter(l => l.action === 'CREATE').map(l => l.by))];
  // done: người bấm đang nghĩ đây là bước cuối hay chưa; quy trình vừa đổi thì dừng lại hỏi.
  async function approveOne(req, id, body, tell) {
    await load(req, id); let steps; const x = await store.update(Number(id), async (cur) => { steps = await stepsOf(req, cur); checkRev(cur, body?.rev); const t = sum.turnOf(cur, steps, req.freshUser); if (t && body?.done !== undefined && body.done !== t.done) throw new HttpError(409, 'Quy trình xác nhận vừa thay đổi, vui lòng tải lại rồi xác nhận'); return sum.approve(cur, steps, req.freshUser, now(), body?.comment); });
    log(req, 'KPI_SUMMARY_APPROVE', x.dept, `Xác nhận bảng tổng hợp KPI tháng ${vnMonth(x.month)}${x.status === 'DONE' ? ', KPI đã kết thúc' : x.status === 'SIGN' ? ', chờ bản ký' : ''}`); if (x.status !== 'OPEN') notify(managers(x).filter(n => n !== req.freshUser.username), `Bảng tổng hợp KPI tháng ${vnMonth(x.month)} của ${x.dept} ${x.status === 'SIGN' ? 'chờ bản ký' : 'đã kết thúc'}`, x.status === 'SIGN' ? 'Đủ xác nhận trên hệ thống. In ra ký, rồi nhập bản ký để chốt KPI' : 'Đã phê duyệt đủ các bước'); else tellNext(tell, x, steps); return x;
  }
  router.post('/approve-bulk', requireApprovalGrant(), wrap('/summary/approve-bulk', async (req, res) => {
    const items = (Array.isArray(req.body?.items) ? req.body.items : []).slice(0, 300), out = [], tell = new Map(), seen = new Set(); if (!items.length) throw new HttpError(400, 'Chưa chọn bảng nào');
    for (const i of items) { const id = Number(i?.id); if (seen.has(id)) continue; seen.add(id); try { const x = await approveOne(req, id, { rev: i.rev, done: i.done }, tell); out.push({ id, dept: x.dept, done: x.status === 'DONE', sign: x.status === 'SIGN' }); } catch (err) { if (!(err instanceof HttpError)) throw err; out.push({ id, error: err.message }); } } send(tell); res.json({ items: out });
  }));
  router.get('/export', wrap('/summary/export', async (req, res) => {
    const month = readMonth(req.query.month), list = []; for (const x of await store.query(month)) if (sees(req, x, await stepsOf(req, x))) list.push(await show(req, x)); if (!list.length) throw new HttpError(404, 'Chưa có bảng tổng hợp nào để xuất'); log(req, 'KPI_SUMMARY_EXPORT', month, `Xuất ${list.length} bảng tổng hợp KPI`); await sendXlsx(res, `BangTongHopKPI_${month}`, workbook(list));
  }));
  router.get('/print', wrap('/summary/print', async (req, res) => { const ids = [...new Set(String(req.query.ids || '').split(',').map(Number).filter(Number.isSafeInteger))]; if (!ids.length) throw new HttpError(400, 'Chưa chọn bảng nào'); if (ids.length > 50) throw new HttpError(400, 'Mỗi lần in tối đa 50 bảng'); const list = []; for (const id of ids) list.push(await show(req, await load(req, id))); res.json({ list }); }));

  // ----- Cấu hình người xác nhận -----
  const configOnly = (req, res, next) => (canConfig(req.freshUser) ? next() : res.status(403).json({ error: 'Bạn không có quyền cấu hình người xác nhận' }));
  async function lists(req) {
    const [depts, stores, a, b] = await Promise.all(['depts', 'stores', 'jobTitles', 'storeJobTitles'].map(k => getAppDataValue(k))), on = (req.allUsers || []).filter(u => u.active !== false), uniq = (l) => { const m = new Map(); for (const x of l.map(labelOf).filter(Boolean)) if (!m.has(flow.norm(x))) m.set(flow.norm(x), x); return [...m.values()].sort((x, y) => x.localeCompare(y, 'vi')); };
    return { depts: uniq([...(depts || []), ...on.filter(u => !flow.isStore(u)).map(u => u.dept)]), stores: uniq([...(stores || []), ...on.filter(flow.isStore).map(u => u.dept)]), titles: uniq([...(a || []), ...(b || []), ...on.map(u => u.jobTitle), 'Trưởng phòng', 'Giám đốc siêu thị', 'Cửa hàng trưởng', 'Tổng giám đốc']), people: on.map(u => ({ username: u.username, name: u.name || u.username, dept: u.dept || '', jobTitle: u.jobTitle || '' })).sort((x, y) => x.name.localeCompare(y.name, 'vi')) };
  }
  async function configView(req, saved) {
    const l = await lists(req), config = sum.resolve(saved), ctx = ctxOf(req), names = (r, dept) => Object.fromEntries(sum.stepsFor({ base: r, rules: [] }, { block: '', dept }, ctx).map(s => [s.id, (s.paper ? s.signers : s.users).map(u => u.name || u.username)]));
    const units = [...l.depts.map(d => ['HO', d]), ...l.stores.map(d => ['STORE', d])], busy = new Set((req.allUsers || []).filter(u => u.active !== false).map(u => u.dept)), lack = units.filter(([, d]) => busy.has(d)).map(([block, dept]) => ({ block, dept, lack: sum.lackOf(sum.stepsFor(config, { block, dept }, ctx)) })).filter(x => x.lack.length);
    return { config, who: { BASE: names(config.base, ''), ...Object.fromEntries(config.rules.map(r => [r.id, names(r, r.depts.length === 1 ? r.depts[0] : '')])) }, lack, ...l, hrNames: ctx.users.filter(u => kpiFlow.isManager(u) && ctx.can(u)).map(u => u.name || u.username) };
  }
  async function changeConfig(req, fn) { await setAppDataValueIfMissing(sum.CONFIG_KEY, sum.DEFAULT); let saved; await withLockedAppDataValue(sum.CONFIG_KEY, (cur) => { saved = { ...fn(cur), updatedBy: req.freshUser.username, updatedAt: new Date().toISOString() }; return saved; }); req.kpiSumConfig = sum.resolve(saved); await settleOpen(req); return configView(req, saved); }
  async function settleOpen(req) {
    for (const seen of await store.queryOpen()) {
      let done = false; if (!sum.settle(seen, await stepsOf(req, seen), req.freshUser, now())) continue; const x = await store.update(seen.id, async (cur) => { const next = sum.settle(cur, await stepsOf(req, cur), req.freshUser, now()); done = !!next; return next || cur; });
      if (done) { log(req, 'KPI_SUMMARY_CLOSE', x.dept, `Bảng tổng hợp KPI tháng ${vnMonth(x.month)} chờ bản ký vì bước cuối chuyển sang ký bên ngoài`); notify(managers(x), `Bảng tổng hợp KPI tháng ${vnMonth(x.month)} của ${x.dept} chờ bản ký`, 'Bước cuối chuyển sang ký bên ngoài. In ra ký, rồi nhập bản ký để chốt KPI'); }
    }
  }
  router.get('/config', configOnly, wrap('/summary/config', async (req, res) => { res.json(await configView(req, await getAppDataValue(sum.CONFIG_KEY))); }));
  router.post('/config/rules', configOnly, wrap('/summary/config/rules', async (req, res) => {
    const l = await lists(req), known = { usernames: new Set(l.people.map(p => p.username)), titles: new Set(l.titles), depts: new Set(l.depts), stores: new Set(l.stores) }, chain = sum.cleanChain(req.body, known), d = await changeConfig(req, (cur) => sum.saveRule(cur, req.body, chain, known)), last = chain.last;
    log(req, 'KPI_SUMMARY_CONFIG', 'Bảng Tổng Hợp KPI', `${req.body.id === 'BASE' ? 'Mặc định' : (req.body.depts || []).join(', ') || BLOCK[req.body.side] || ''}: bước cuối ${last.signer?.name || [...last.titles, ...last.usernames].join(', ')}, ${last.paper ? 'ký bên ngoài' : 'ký trên hệ thống'}`); res.json(d);
  }));
  router.post('/config/rules/delete', configOnly, wrap('/summary/config/rules/delete', async (req, res) => { const d = await changeConfig(req, (cur) => sum.removeRule(cur, req.body?.id)); log(req, 'KPI_SUMMARY_CONFIG', 'Bảng Tổng Hợp KPI', `Xoá dòng người xác nhận số ${Number(req.body?.id)}`); res.json(d); }));

  // ----- Một bảng -----
  router.get('/:id', wrap('/summary/:id', async (req, res) => { const sheet = await show(req, await load(req, req.params.id)); res.json({ sheet: sheet.canClose ? { ...sheet, ...await slips.info(req, sheet) } : sheet }); }));
  router.get('/:id/export', wrap('/summary/:id/export', async (req, res) => { const x = await show(req, await load(req, req.params.id)); log(req, 'KPI_SUMMARY_EXPORT', x.dept, `Xuất bảng tổng hợp KPI tháng ${vnMonth(x.month)}`); await sendXlsx(res, `BangTongHopKPI_${x.month}`, workbook([x])); }));
  router.post('/:id/approve', requireApprovalGrant(), wrap('/summary/:id/approve', async (req, res) => { const tell = new Map(), x = await approveOne(req, req.params.id, req.body, tell); send(tell); res.json({ sheet: await show(req, x) }); }));
  router.post('/:id/return', wrap('/summary/:id/return', async (req, res) => {
    const seen = await load(req, req.params.id), ended = seen.sign && seen.status === 'DONE', own = ended ? (await slips.info(req, seen)).ownCode : '', x = await lockMonth(seen.month, async () => { if (ended) await slips.assertOpen(req, seen); const next = await store.update(seen.id, async (cur) => { checkRev(cur, req.body?.rev); return sum.giveBack(cur, await stepsOf(req, cur), req.freshUser, String(req.body?.kind || ''), req.body?.reason, now(), own); }); if (ended) await slips.tellReopen(req, next); if (next.sign) await slips.undo(req, next); return next; }), did = x.returned.kind === 'REJECT' ? 'bị từ chối' : 'cần bổ sung';
    notify([...new Set([...managers(x), ...seen.log.filter(l => l.action === 'APPROVE').map(l => l.by)])].filter(n => n !== req.freshUser.username), `Bảng tổng hợp KPI tháng ${vnMonth(x.month)} của ${x.dept} ${did}`, `Lý do: ${x.returned.comment}`); log(req, 'KPI_SUMMARY_RETURN', x.dept, `Bảng tổng hợp KPI tháng ${vnMonth(x.month)} ${did}: ${x.returned.comment}`); res.json({ sheet: await show(req, x) });
  }));
  router.post('/:id/remove', wrap('/summary/:id/remove', async (req, res) => { const seen = await load(req, req.params.id); await lockMonth(seen.month, async () => { const cur = await store.get(seen.id), check = (y) => { checkRev(y, req.body?.rev); if (!sum.canRemove(y, req.freshUser)) throw new HttpError(409, 'Bảng đã có người xác nhận, muốn bỏ thì trả lại bảng trước'); return null; }; if (cur) check(cur); if (cur?.sign && cur.status === 'RETURNED') await slips.undo(req, cur); return store.update(seen.id, check); }); log(req, 'KPI_SUMMARY_REMOVE', seen.dept, `Bỏ bảng tổng hợp KPI tháng ${vnMonth(seen.month)}`); res.json({ ok: true }); }));
  // Nhập bản ký và chốt: trừ cộng ghi vào từng phiếu trước, xong hết mới đổi trạng thái bảng.
  router.post('/:id/close', uploadRateLimiter, requireApprovalGrant(), wrap('/summary/:id/close', async (req, res) => {
    const file = await signedFile.receive(req, res), b = req.body || {}, input = { on: b.on, ...file.info }, seen = await load(req, req.params.id); let tell;
    const x = await lockMonth(seen.month, async () => {
      const cur = await store.get(seen.id), steps = await stepsOf(req, seen); if (!cur) throw new HttpError(404, 'Không tìm thấy bảng tổng hợp này'); checkRev(cur, b.rev); sum.checkClose(cur, steps, req.freshUser, input, today());
      const changes = sum.cleanChanges(cur, signedFile.jsonOf(b.changes), (await slips.info(req, cur)).ownCode), r = await slips.apply(req, cur, String(b.on), changes); tell = r.tell; await file.save(); return store.update(seen.id, (now$) => { checkRev(now$, b.rev); return sum.close(now$, steps, req.freshUser, input, changes, r.got, today(), now()); });
    });
    tell(); log(req, 'KPI_SUMMARY_FINAL', x.dept, `Nhập bản ký ngày ${String(b.on).split('-').reverse().join('/')} và chốt bảng tổng hợp KPI tháng ${vnMonth(x.month)}: trung bình ${x.totals.final}%${x.log.at(-1).changed ? `, phê duyệt cuối trừ cộng ${x.log.at(-1).changed} người` : ''}`); res.json({ sheet: await show(req, x) });
  }));
  // Mở lại, trả lại: đổi trạng thái bảng trước rồi mới gỡ khỏi phiếu. Đứt giữa chừng thì người trong bảng vẫn bị giữ là chưa kết thúc, báo cáo và lương không lấy nhầm điểm; chốt lại, lập lại hoặc bỏ bảng sẽ gỡ nốt.
  router.post('/:id/reopen', requireApprovalGrant(), wrap('/summary/:id/reopen', async (req, res) => {
    const seen = await load(req, req.params.id), steps = await stepsOf(req, seen), own = (await slips.info(req, seen)).ownCode, x = await lockMonth(seen.month, async () => { await slips.assertOpen(req, seen); const next = await store.update(seen.id, (y) => { checkRev(y, req.body?.rev); return sum.reopen(y, steps, req.freshUser, now(), own); }); await slips.tellReopen(req, next); await slips.undo(req, next); return next; });
    log(req, 'KPI_SUMMARY_REOPEN', x.dept, `Mở lại bước chốt bản ký của bảng tổng hợp KPI tháng ${vnMonth(x.month)}`); res.json({ sheet: await show(req, x) });
  }));
  router.post('/:id/signed', uploadRateLimiter, wrap('/summary/:id/signed', async (req, res) => {
    const file = await signedFile.receive(req, res), b = req.body || {}, off = b.off === '1'; await load(req, req.params.id); const x = await store.update(Number(req.params.id), async (cur) => { checkRev(cur, b.rev); const next = sum.markSigned(cur, await stepsOf(req, cur), req.freshUser, String(b.step || ''), off ? null : { on: b.on, ...file.info }, today(), now()); await file.save(); return next; });
    log(req, off ? 'KPI_SUMMARY_UNSIGNED' : 'KPI_SUMMARY_SIGNED', x.dept, `${off ? 'Bỏ ghi nhận' : 'Ghi nhận'} chữ ký trên giấy của bảng tổng hợp KPI tháng ${vnMonth(x.month)}`); res.json({ ok: true });
  }));
  router.get('/:id/signed/:step', wrap('/summary/:id/signed/:step', async (req, res) => { const x = await load(req, req.params.id); signedFile.send(res, (x.outside || []).find(o => o.id === req.params.step)?.signed); }));
  return router;
}
// Một trang theo đơn vị, một trang từng nhân viên.
function workbook(list) {
  const cols = (l) => l.map(([header, key, width = 14]) => ({ header, key, width })), grades = [...new Set(list.flatMap(x => Object.keys(x.totals.grades)))].sort(), at = (x, id) => { const s = x.steps.find(y => y.id === id); return !s ? '' : s.state === 'DONE' && s.at ? `${s.names} (${s.at})` : s.state === 'PAPER' ? `${s.names}: ký bên ngoài` : s.state === 'DONE' ? `${s.names}: đã ký trên giấy` : ''; };
  return buildMultiSheetWorkbook([
    { sheetName: 'Theo Đơn Vị', columns: cols([['Tháng', 'month'], ['Phòng / Siêu Thị', 'dept', 34], ['Khối', 'block', 16], ['Số Người', 'n'], ['Không Tính', 'skip'], ['Tự Đánh Giá (%)', 'self', 15], ['Quản Lý (%)', 'mgr'], ['KPI Trung Bình (%)', 'final', 18], ...grades.map(g => [`Loại ${g}`, `g_${g}`, 9]), ['Trạng Thái', 'state', 26], ['Trưởng Đơn Vị', 'a', 34], ['Nhân Sự', 'b', 34], ['Phê Duyệt Cuối', 'c', 34]]), rows: list.map(x => ({ month: vnMonth(x.month), dept: x.dept, block: BLOCK[x.block], n: x.totals.people, skip: x.excluded.length, self: x.totals.self, mgr: x.totals.mgr, final: x.totals.final, ...Object.fromEntries(grades.map(g => [`g_${g}`, x.totals.grades[g] || 0])), state: x.stateText, a: at(x, 'FIRST'), b: at(x, 'HR'), c: at(x, 'LAST') })) },
    { sheetName: 'Từng Nhân Viên', columns: cols([['Phòng / Siêu Thị', 'dept', 34], ['Mã NV', 'code'], ['Họ Tên', 'name', 26], ['Chức Danh', 'jobTitle', 24], ['Tự Đánh Giá (%)', 'self', 15], ['Quản Lý (%)', 'mgr'], ['Nhân Sự Trừ, Cộng (%)', 'adjust', 20], ['Phê Duyệt Cuối Trừ, Cộng (%)', 'last', 26], ['KPI Cuối (%)', 'final'], ['Xếp Loại', 'grade', 10], ['Lý Do Trừ, Cộng', 'why', 60], ['Ghi Chú', 'note', 34]]), rows: list.flatMap(x => [...x.rows.map(r => ({ dept: x.dept, ...r, why: r.reasons.join('\n') })), ...x.excluded.map(r => ({ dept: x.dept, ...r, note: `Không tính: ${r.note}` }))]) }
  ]);
}
// Cảnh báo ở Lương: KPI tháng này còn đơn vị nào chưa có bảng đã kết thúc. Chỉ nhắc, không chặn. → câu, hoặc ''.
async function payrollNote(month) {
  const rows = await store.statuses(month); if (!rows) return ''; if (!rows.length) return `KPI tháng ${vnMonth(month)} chưa lập bảng tổng hợp nào. Vẫn tính lương được.`; const wait = rows.filter(r => r.status !== 'DONE'), have = new Set(rows.map(r => `${r.block}|${r.dept}`)), none = [...new Map([...(await queryUnits(month)).values()].filter(u => u.dept && u.block && !have.has(`${u.block}|${u.dept}`)).map(u => [`${u.block}|${u.dept}`, u.dept])).values()];
  const few = (l) => `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` và ${l.length - 5} đơn vị khác` : ''}`, parts = [wait.length && `${wait.length} bảng chưa kết thúc (${few(wait.map(r => r.dept))})`, none.length && `${none.length} đơn vị chưa lập bảng (${few(none)})`].filter(Boolean); return parts.length ? `Bảng tổng hợp KPI tháng ${vnMonth(month)}: còn ${parts.join(', ')}. Vẫn tính lương được.` : '';
}
module.exports = { buildRouter, lockMonth, assertFree, payrollNote };
