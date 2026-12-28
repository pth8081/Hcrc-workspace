// routes/docReport.js — Tài Liệu > Báo Cáo và danh sách chọn người được xem khi phát hành (v33.25). Mount tại /api/doc-report. Tính toán: lib/docPublish.js.
//   GET /options ; POST /preview {scope} → số người, danh sách ; GET /?from&to&dept ; GET /:id/people ; GET /:id/scope (mở hộp thoại, kể cả bản mình không xem được) ; GET /who?kind=PERSON|TITLE|DEPT&value ; GET /export?from&to&dept
// Quyền: quản trị viên hoặc người có quyền Phát Hành tài liệu.
const express = require('express');
const ExcelJS = require('exceljs');
const rateLimit = require('express-rate-limit');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { getAllAppData } = require('../lib/appData');
const { getAllForCollectionCached } = require('../lib/recordStore');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const dp = require('../lib/docPublish');

const router = express.Router();
router.use(requireAuth, blockIfMustChangePassword, (req, res, next) => (hasModuleAccessServer(req.freshUser, 'doc') && dp.canPublish(req.freshUser) ? next() : res.status(403).json({ error: 'Bạn cần quyền Phát Hành tài liệu để xem phần này' })));
const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/doc-report${label}`); } };
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
async function load(req) {
  const appData = await getAllAppData(), dir = dp.directory(appData), byName = new Map(dir.people.map(p => [p.username, p])), all = new Map((appData.users || []).map(u => [u.username, u]));
  return { appData, dir, byName, nameOf: (n) => all.get(n)?.name || n, users: dp.readers(appData, (u) => hasModuleAccessServer(u, 'doc')), filter: { from: day(req.query.from), to: day(req.query.to), dept: String(req.query.dept || '') } };
}
const cards = (c, seen) => seen.map(({ user, why }) => ({ code: '', name: user.name || user.username, dept: user.dept || '', jobTitle: user.jobTitle || '', ...c.byName.get(user.username), why: why.join(', ') })).sort((a, b) => a.dept.localeCompare(b.dept, 'vi') || a.name.localeCompare(b.name, 'vi'));

router.get('/options', wrap('/options', async (req, res) => { res.json((await load(req)).dir); }));
router.post('/preview', wrap('/preview', async (req, res) => {
  const c = await load(req), people = cards(c, dp.whoSees({ published: true, publishScope: dp.cleanScope(req.body?.scope, c.dir) }, c.users)); res.json({ count: people.length, people });
}));
const report = (c, docs) => ({ ...dp.summary(docs, c.filter), published: dp.published(docs, c.users, c.filter, c.nameOf), depts: [...new Set(docs.map(d => d.dept).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi')) });
router.get('/', wrap('', async (req, res) => { res.json(report(await load(req), await getAllForCollectionCached('docs'))); }));
router.get('/who', wrap('/who', async (req, res) => {
  const c = await load(req), kind = String(req.query.kind || ''), value = String(req.query.value || '').trim(), same = (a) => dp.norm(a) === dp.norm(value); if (!value) throw new HttpError(400, 'Vui lòng chọn người, chức danh, phòng hoặc siêu thị');
  const users = c.users.filter(u => (kind === 'PERSON' ? u.username === value : kind === 'TITLE' ? same(u.jobTitle) : same(u.dept)));
  const docs = (await getAllForCollectionCached('docs')).filter(d => d.published).map(d => ({ d, seen: dp.whoSees(d, users) })).filter(x => x.seen.length).sort((a, b) => dp.publishedDay(b.d).localeCompare(dp.publishedDay(a.d)) || b.d.id - a.d.id);
  res.json({ total: users.length, docs: docs.map(({ d, seen }) => ({ id: d.id, code: d.displayCode || d.code, ver: d.ver || '', title: d.title || '', publishedAt: d.publishedAt || '', people: seen.length, why: [...new Set(seen.flatMap(x => x.why))].join(', ') })) });
}));
const exportLimiter = rateLimit({ windowMs: 5 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `user:${req.freshUser.username}`, message: { error: 'Bạn xuất file quá nhiều lần, vui lòng thử lại sau ít phút' } });
router.get('/export', exportLimiter, wrap('/export', async (req, res) => {
  const c = await load(req), docs = await getAllForCollectionCached('docs'), r = report(c, docs), byId = new Map(docs.map(d => [d.id, d])), wb = new ExcelJS.Workbook();
  const sheet = (name, cols, rows) => { const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] }); ws.columns = cols.map(([header, key, width]) => ({ header, key, width })); ws.addRows(rows); ws.getRow(1).font = { bold: true }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }; ws.autoFilter = { from: 'A1', to: { row: 1, column: cols.length } }; return ws; };
  sheet('Tổng Hợp', [['Phòng Ban', 'dept', 34], ['Đã Tải Lên', 'uploaded', 14], ['Chờ Duyệt', 'pending', 14], ['Đã Duyệt', 'approved', 14], ['Từ Chối', 'rejected', 12], ['Phát Hành Toàn Công Ty', 'publicAll', 24], ['Phát Hành Giới Hạn', 'publicLimited', 20], ['Duyệt Rồi, Chưa Phát Hành', 'notPublished', 26]], [...r.rows, { dept: 'Tổng', ...r.total }]).lastRow.font = { bold: true };
  sheet('Văn Bản Đã Phát Hành', [['Mã', 'code', 22], ['Phiên Bản', 'ver', 11], ['Tên Văn Bản', 'title', 48], ['Phòng Trình', 'dept', 28], ['Phát Hành Lúc', 'publishedAt', 22], ['Người Phát Hành', 'publishedBy', 24], ['Phát Hành Cho', 'scopeText', 60], ['Số Người', 'people', 11]], r.published.map(d => ({ ...d, scopeText: d.scope.join(', ') })));
  // Bản giới hạn liệt kê từng người; bản toàn công ty chỉ ghi số người ở sheet trên. Excel tối đa hơn một triệu dòng nên chặn sớm.
  const rows = []; for (const d of r.published) { if (!d.limited) continue; for (const p of cards(c, dp.whoSees(byId.get(d.id), c.users))) rows.push({ doc: d.code, ver: d.ver, title: d.title, ...p }); if (rows.length > 200000) throw new HttpError(400, 'Danh sách quá dài để xuất, vui lòng thu hẹp khoảng ngày hoặc chọn một phòng'); }
  sheet('Phát Hành Cho Ai', [['Mã Văn Bản', 'doc', 22], ['Phiên Bản', 'ver', 11], ['Tên Văn Bản', 'title', 44], ['Mã NV', 'code', 12], ['Họ Tên', 'name', 28], ['Chức Danh', 'jobTitle', 26], ['Phòng / Siêu Thị', 'dept', 32], ['Được Xem Vì', 'why', 26]], rows);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename="bao-cao-van-ban.xlsx"'); await wb.xlsx.write(res); res.end();
}));
router.get('/:id/scope', wrap('/:id/scope', async (req, res) => {
  const docs = await getAllForCollectionCached('docs'), d = docs.find(x => x.id === Number(req.params.id)); if (!d) throw new HttpError(404, 'Không tìm thấy tài liệu');
  res.json({ id: d.id, code: d.displayCode || d.code, ver: d.ver || '', title: d.title || '', published: !!d.published, scope: d.published ? d.publishScope || null : null, previous: dp.previousScope(d, docs) });
}));
router.get('/:id/people', wrap('/:id/people', async (req, res) => {
  const c = await load(req), d = (await getAllForCollectionCached('docs')).find(x => x.id === Number(req.params.id)); if (!d || !d.published) throw new HttpError(404, 'Tài liệu này chưa được phát hành');
  res.json({ code: d.displayCode || d.code, title: d.title || '', scope: dp.describe(d.publishScope, c.nameOf), people: cards(c, dp.whoSees(d, c.users)) });
}));

module.exports = router;
