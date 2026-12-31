// routes/recruit.js — Màn Quản Lý Ứng Viên cho Tuyển dụng (v33.52): form, ứng viên tự ứng tuyển, yêu cầu của ứng viên, nhật ký xác nhận.
'use strict';
const express = require('express'), QRCode = require('qrcode'), multer = require('multer');
const uploadRateLimiter = require('../lib/uploadRateLimiter'), { verifyFileSignature } = require('../lib/fileSignature');
const { requireAuth, blockIfMustChangePassword } = require('../lib/auth');
const { canManageRecruitment } = require('../lib/recordActions');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { getFileUrlOwners } = require('../lib/uploadedFiles');
const { insertSystemLog } = require('../lib/systemLogStore');
const { sendCatchError } = require('../lib/errorResponse');
const { HttpError } = require('../lib/httpErrors');
const store = require('../lib/recruitStore'), R = require('../lib/recruit'), S = require('../lib/recruitService'), mail = require('../lib/recruitMail'), referral = require('../lib/recruitReferral');

const router = express.Router();
const canLog = (u) => !!(u?.perms?.admin || u?.perms?.recruitConsentView);
router.use(requireAuth, blockIfMustChangePassword);
// Mọi nhân viên: đọc văn bản trước khi giới thiệu ứng viên.
router.get('/policy', async (req, res) => { try { const p = await S.referralPolicy(); res.json({ policy: p && { no: p.no, body: p.body, refer: p.refer, from: p.appliedAt } }); } catch (err) { sendCatchError(res, err, 'GET /api/recruit/policy'); } });
router.use((req, res, next) => (canManageRecruitment(req.freshUser) && hasModuleAccessServer(req.freshUser, 'internalRecruitmentManage') ? next() : res.status(403).json({ error: 'Bạn không có quyền quản lý ứng viên' })));
const wrap = (label, fn) => async (req, res) => { res.setHeader('Cache-Control', 'no-store'); try { await fn(req, res); } catch (err) { sendCatchError(res, err, `${req.method} /api/recruit${label}`); } };
const logOnly = (req, res, next) => (canLog(req.freshUser) ? next() : res.status(403).json({ error: 'Bạn chưa có quyền Xem Nhật Ký Xác Nhận' }));
// Nhật ký hệ thống chỉ ghi mã, không ghi tên hay số điện thoại: nhật ký không xoá được khi ứng viên yêu cầu xoá.
const audit = (req, actionType, target, description) => insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || '', ipAddress: req.ip, module: 'INTERNAL', actionType, targetObject: String(target), description, status: 'SUCCESS' }).catch(e => console.error('⛔ [Tuyển dụng] Không ghi được nhật ký:', e.message));
const idOf = (req) => Number(req.params.id), who = (u) => ({ by: u.username, byName: u.name || u.username });
const APP_LIMIT = 5000;

router.get('/summary', wrap('/summary', async (req, res) => {
  const [apps, reqs, config] = await Promise.all([store.count('application', 'NEW'), Promise.all([store.count('request', 'WAIT'), store.count('request', 'VERIFY')]), S.config()]);
  res.json({ newApps: apps, openRequests: reqs[0] + reqs[1], config, canLog: canLog(req.freshUser) });
}));

// ===== Ứng viên tự ứng tuyển =====
router.get('/applications', wrap('/applications', async (req, res) => {
  const rows = await store.list('application', { status: Object.keys(R.STATUS), limit: APP_LIMIT + 1 });
  res.json({ rows: rows.slice(0, APP_LIMIT).map(R.staffApp), capped: rows.length > APP_LIMIT });
}));
router.post('/applications/:id/status', wrap('/applications/status', async (req, res) => {
  // Trình duyệt chỉ gửi mục vừa đổi; mục không gửi giữ nguyên, để không đè lên ghi chú người khác vừa ghi.
  const b = req.body || {}, u = req.freshUser; if (b.status !== undefined && !R.STATUS[b.status]) throw new HttpError(400, 'Trạng thái không hợp lệ');
  const app = await store.tx(async (t) => {
    const a = await t.get('application', idOf(req)); if (!a) throw new HttpError(404, 'Không tìm thấy hồ sơ'); if (a.stop) throw new HttpError(409, 'Ứng viên đã yêu cầu dừng sử dụng hồ sơ này, vui lòng tải lại');
    const status = b.status ?? a.status, note = b.note === undefined ? a.note : R.clean(b.note, 500); if (a.status === status && a.note === note) return a;
    return t.put('application', { ...a, status, note, rev: (a.rev || 0) + 1, log: [...a.log, { at: S.now(), ...who(u), from: a.status, to: status, note }].slice(-50) });
  });
  audit(req, 'RECRUIT_STATUS', app.code, `Hồ sơ ${app.code}: ${R.STATUS[app.status]}`); res.json({ row: R.staffApp(app) });
}));
const CHECKS = 3;
const callProof = (b) => { const note = R.clean(b?.note, 500); if (!Array.isArray(b?.checks) || b.checks.length !== CHECKS || !b.checks.every(x => x === true)) throw new HttpError(400, 'Cần tích đủ 3 mục đã xác minh qua điện thoại'); if (!note) throw new HttpError(400, 'Vui lòng ghi chú cuộc gọi'); return note; };
router.post('/applications/:id/request', wrap('/applications/request', async (req, res) => {
  const kind = req.body?.kind; if (!['ERASE', 'WITHDRAW'].includes(kind)) throw new HttpError(400, 'Yêu cầu không hợp lệ'); const callNote = callProof(req.body);
  const r = await store.tx(async (t) => { const a = await t.get('application', idOf(req)); if (!a) throw new HttpError(404, 'Không tìm thấy hồ sơ'); return S.openRequest(t, a, kind, { verified: 'CALL', channel: 'CALL', callNote, by: req.freshUser }); });
  audit(req, 'RECRUIT_REQUEST', r.code, `Ghi yêu cầu ${r.code} thay ứng viên, hồ sơ ${r.ref}`); res.json({ row: r });
}));

// Ứng viên do nhân viên giới thiệu (v33.53): không có mã hồ sơ, Tuyển dụng gọi xác minh rồi ghi thay.
router.post('/referrals/:id/request', wrap('/referrals/request', async (req, res) => {
  const kind = req.body?.kind; if (!['ERASE', 'WITHDRAW'].includes(kind)) throw new HttpError(400, 'Yêu cầu không hợp lệ');
  const r = await referral.open(idOf(req), kind, { callNote: callProof(req.body), by: req.freshUser }); audit(req, 'RECRUIT_REQUEST', r.code, `Ghi yêu cầu ${r.code} thay ứng viên được giới thiệu, hồ sơ ${r.ref}`); res.json({ row: r });
}));

// ===== Form =====
const linkOf = (req, f) => `${mail.publicBase(req)}/ung-tuyen/${f.code}`;
const formView = (req, f, n, policy, need) => ({ ...f, link: linkOf(req, f), count: n || 0, accepting: R.isAccepting(f), missing: R.openErrors(f, policy, need) });
// Ảnh đầu trang sẽ ra internet: phải đúng là file do chính người này tải lên, không nhận file cũ không rõ chủ.
const assertHero = async (url, user) => { if (url && (await getFileUrlOwners([url])).get(url) !== user.username) throw new HttpError(403, 'Không xác định được người tải ảnh đầu trang. Vui lòng tải ảnh lên lại.'); };
const oneForm = async (req, f) => formView(req, f, (await store.countByForm()).get(String(f.id)), await S.activePolicy(), (await S.config()).requirePolicy);
router.get('/forms', wrap('/forms', async (req, res) => {
  const [rows, counts, policy, { requirePolicy }] = await Promise.all([store.list('form', { limit: 1000 }), store.countByForm(), S.activePolicy(), S.config()]);
  res.json({ rows: rows.map(f => formView(req, f, counts.get(String(f.id)), policy, requirePolicy)), requirePolicy, canLog: canLog(req.freshUser), baseFields: R.BASE_FIELDS, policy: policy && { no: policy.no, appliedAt: policy.appliedAt } });
}));
async function newForm(t, f, u) {
  const base = R.slugOf(f.name); let code = R.RESERVED_SLUG.has(base) ? `${base}-1` : base;
  for (let i = 2; await t.getByCode('form', code); i++) code = `${base}-${i}`;
  return t.insert('form', { ...f, code, status: 'DRAFT', rev: 1, createdAt: S.now(), ...who(u) });
}
router.post('/forms', wrap('/forms', async (req, res) => {
  const f = R.cleanForm(req.body); await assertHero(f.heroUrl, req.freshUser);
  const out = await store.tx((t) => newForm(t, f, req.freshUser)); audit(req, 'RECRUIT_FORM_CREATE', out.code, `Tạo form tuyển dụng ${out.name}`); res.json({ form: await oneForm(req, out) });
}));
router.put('/forms/:id', wrap('/forms', async (req, res) => {
  const old = await store.getById('form', idOf(req)); if (!old) throw new HttpError(404, 'Không tìm thấy form');
  if (req.body?.heroUrl && req.body.heroUrl !== old.heroUrl) await assertHero(String(req.body.heroUrl), req.freshUser);
  const [policy, { requirePolicy }] = await Promise.all([S.activePolicy(), S.config()]);
  const out = await store.tx(async (t) => {
    const cur = await t.get('form', old.id); if (req.body?.rev !== cur.rev) throw new HttpError(409, 'Form này vừa được người khác sửa. Vui lòng tải lại trước khi lưu.');
    const f = { ...R.cleanForm(req.body, cur), rev: cur.rev + 1, updatedAt: S.now(), updatedBy: req.freshUser.name || req.freshUser.username };
    if (cur.status === 'OPEN') { const e = R.openErrors(f, policy, requirePolicy).filter(x => x !== 'Hạn nộp đã qua'); if (e.length) throw new HttpError(400, `Form đang mở nên không lưu được: ${e.join('; ')}`); }
    return t.put('form', f);
  });
  audit(req, 'RECRUIT_FORM_EDIT', out.code, `Sửa form tuyển dụng ${out.name}`); res.json({ form: await oneForm(req, out) });
}));
router.post('/forms/:id/copy', wrap('/forms/copy', async (req, res) => {
  const out = await store.tx(async (t) => { const f = await t.get('form', idOf(req)); if (!f) throw new HttpError(404, 'Không tìm thấy form'); const { id, code, status, rev, createdAt, by, byName, updatedAt, updatedBy, openedAt, ...x } = f; return newForm(t, { ...x, name: `${x.name} (bản sao)`.slice(0, 100), deadline: '' }, req.freshUser); });
  audit(req, 'RECRUIT_FORM_CREATE', out.code, `Nhân bản form tuyển dụng ${out.name}`); res.json({ form: await oneForm(req, out) });
}));
router.post('/forms/:id/:act(open|close)', wrap('/forms/open', async (req, res) => {
  const open = req.params.act === 'open', [policy, { requirePolicy }] = await Promise.all([S.activePolicy(), S.config()]);
  const out = await store.tx(async (t) => {
    const f = await t.get('form', idOf(req)); if (!f) throw new HttpError(404, 'Không tìm thấy form');
    if (open) { const e = R.openErrors(f, policy, requirePolicy); if (e.length) throw new HttpError(400, `Chưa mở được form: ${e.join('; ')}`); }
    return t.put('form', { ...f, status: open ? 'OPEN' : 'CLOSED', rev: f.rev + 1, ...(open && { openedAt: f.openedAt || S.now() }) });
  });
  audit(req, open ? 'RECRUIT_FORM_OPEN' : 'RECRUIT_FORM_CLOSE', out.code, `${open ? 'Mở' : 'Đóng'} form tuyển dụng ${out.name}`); res.json({ form: await oneForm(req, out) });
}));
router.get('/forms/:id/qr', wrap('/forms/qr', async (req, res) => { const f = await store.getById('form', idOf(req)); if (!f) throw new HttpError(404, 'Không tìm thấy form'); res.json({ link: linkOf(req, f), qr: await QRCode.toDataURL(linkOf(req, f), { width: 640, margin: 2 }) }); }));

// ===== Yêu cầu của ứng viên =====
const shown = ({ cleanup, notify, ...r }) => r; // phần ghi nhớ để làm nốt chỉ dùng ở máy chủ
router.get('/requests', wrap('/requests', async (req, res) => { const [open, done] = await Promise.all([store.list('request', { status: ['WAIT', 'VERIFY'], limit: 2000, oldest: true }), store.list('request', { status: ['DONE', 'REJECTED'], limit: 1000 })]); res.json({ rows: [...open, ...done].map(shown), config: await S.config(), today: R.vnDay() }); }));
// Chi tiết để đối chiếu: hồ sơ của yêu cầu, hoặc các hồ sơ cùng số điện thoại khi ứng viên mất mã.
router.get('/requests/:id', wrap('/requests', async (req, res) => {
  const r = await store.getById('request', idOf(req)); if (!r) throw new HttpError(404, 'Không tìm thấy yêu cầu'); await referral.heal(r);
  const apps = r.status === 'VERIFY' ? (await store.list('application', { phone: r.phone, limit: 20 })).filter(a => a.stop !== 'ERASED') : r.ref ? [await store.getByCode('application', r.ref)].filter(Boolean) : [];
  const mine = r.source === 'REFERRAL', open = ['WAIT', 'VERIFY'].includes(r.status), same = open && r.phone ? await referral.byPhone(r.phone) : [], more = r.status === 'WAIT' && /^\d{10}$/.test(r.phone || '') ? (await store.list('application', { phone: r.phone, limit: 20 })).filter(a => a.stop !== 'ERASED') : [];
  // others: hồ sơ khác cùng số, để hỏi luôn ứng viên có muốn xoá không.
  const others = r.status === 'WAIT' ? [...more, ...same].filter(x => x.code !== r.ref && x.stop !== 'ERASE_PENDING').map(x => ({ code: x.code, name: x.name, source: x.source || 'FORM' })) : [];
  res.json({ row: shown(r), apps: mine ? [] : apps.map(R.staffApp), refs: r.status === 'VERIFY' ? same.filter(x => x.stop !== 'ERASE_PENDING') : mine ? same.filter(x => x.id === r.referralId) : [], others, today: R.vnDay() });
}));
router.post('/requests/:id/verify', wrap('/requests/verify', async (req, res) => {
  const callNote = callProof(req.body);
  if (req.body.referralId) {
    const r = await store.getById('request', idOf(req)); if (!r) throw new HttpError(404, 'Không tìm thấy yêu cầu'); if (r.status !== 'VERIFY') throw new HttpError(409, 'Yêu cầu này đã được xác minh hoặc xử lý'); if (!(await referral.byPhone(r.phone)).some(x => x.id === Number(req.body.referralId))) throw new HttpError(400, 'Vui lòng chọn đúng hồ sơ có cùng số điện thoại');
    const done = await referral.open(Number(req.body.referralId), r.want, { callNote, by: req.freshUser, req: r }); audit(req, 'RECRUIT_REQUEST_VERIFY', done.code, `Xác minh yêu cầu ${done.code} qua điện thoại, hồ sơ ${done.ref}`); return res.json({ row: done });
  }
  const out = await store.tx(async (t) => {
    const r = await t.get('request', idOf(req)); if (!r) throw new HttpError(404, 'Không tìm thấy yêu cầu'); if (r.status !== 'VERIFY') throw new HttpError(409, 'Yêu cầu này đã được xác minh hoặc xử lý');
    const a = await t.get('application', Number(req.body.appId)); if (!a || a.phone !== r.phone) throw new HttpError(400, 'Vui lòng chọn đúng hồ sơ có cùng số điện thoại');
    return S.openRequest(t, a, r.want, { verified: 'CALL', channel: 'CALL', callNote, by: req.freshUser, req: r });
  });
  audit(req, 'RECRUIT_REQUEST_VERIFY', out.code, `Xác minh yêu cầu ${out.code} qua điện thoại, hồ sơ ${out.ref}`); res.json({ row: out });
}));
router.post('/requests/:id/erase', wrap('/requests/erase', async (req, res) => {
  if (req.body?.confirm !== true) throw new HttpError(400, 'Vui lòng xác nhận xoá'); const out = await S.eraseNow(idOf(req), req.freshUser);
  audit(req, 'RECRUIT_ERASE', out.request.ref, `Xoá hồ sơ ${out.request.ref} theo yêu cầu ${out.request.code}`); res.json(out);
}));
router.post('/requests/:id/reject', wrap('/requests/reject', async (req, res) => {
  const out = await S.rejectRequest(idOf(req), R.clean(req.body?.reason, 500), req.freshUser);
  audit(req, 'RECRUIT_REQUEST_REJECT', out.request.code, `Từ chối yêu cầu ${out.request.code}`); res.json(out);
}));
const saveConfig = (patch) => store.tx(async (t) => { const c = await t.getByCode('config', 'config'), value = { ...(c?.value || {}), ...patch }; if (c) await t.put('config', { ...c, value }); else await t.insert('config', { code: 'config', value }); });
router.put('/config', wrap('/config', async (req, res) => {
  const n = Number(req.body?.eraseDays); if (!Number.isInteger(n) || n < 1 || n > 30) throw new HttpError(400, 'Hạn xử lý từ 1 đến 30 ngày');
  await saveConfig({ eraseDays: n });
  audit(req, 'RECRUIT_CONFIG', 'eraseDays', `Đổi hạn xử lý yêu cầu xoá thành ${n} ngày`); res.json({ config: await S.config() });
}));
// Bật khi chưa có văn bản thì mọi form đang mở sẽ ngừng nhận hồ sơ, nên phải áp dụng văn bản trước.
router.put('/config/policy', logOnly, wrap('/config/policy', async (req, res) => {
  const on = req.body?.requirePolicy; if (typeof on !== 'boolean') throw new HttpError(400, 'Giá trị không hợp lệ');
  if (on && !await S.activePolicy()) throw new HttpError(409, 'Vui lòng đưa văn bản lên và áp dụng trước khi bật bắt buộc');
  await saveConfig({ requirePolicy: on });
  audit(req, 'RECRUIT_CONFIG', 'requirePolicy', `${on ? 'Bật' : 'Tắt'} bắt buộc có văn bản bảo vệ dữ liệu cá nhân khi mở form`); res.json({ config: await S.config() });
}));

// ===== Nối ứng viên với Onboarding, báo cáo (v33.75) =====
const onboarding = require('../lib/recruitOnboarding'), report = require('../lib/recruitReport'), records = require('../lib/recordStore');
const canOnboard = (u) => require('../lib/recordActions').canCreateHrProcess(u, 'ONBOARDING') && hasModuleAccessServer(u, 'hrLifecycle');
const onboardOnly = (req, res, next) => (canOnboard(req.freshUser) ? next() : res.status(403).json({ error: 'Cần quyền tạo Onboarding để ghép ứng viên' }));
router.get('/onboarding', wrap('/onboarding', async (req, res) => {
  const [processes, contracts, referrals, hired] = await Promise.all([records.getAllForCollection('hrProcesses'), records.getAllForCollection('laborContracts'), records.getAllForCollection('recruitmentReferrals'), store.list('application', { status: ['HIRED'], limit: APP_LIMIT })]);
  const can = canOnboard(req.freshUser), links = onboarding.linksOf(processes, contracts);
  const waiting = can ? [...referrals.filter(r => r.status === 'HIRED' && !r.stop).map(r => ({ source: 'REFERRAL', id: r.id, phones: R.phonesOf(r.candidatePhone) })), ...hired.map(a => ({ source: 'FORM', id: a.id, phones: R.phonesOf(a.phone) }))] : [];
  res.json({ can, links: Object.fromEntries(links), suggest: onboarding.suggestionsOf(waiting, processes, links) });
}));
router.post('/onboarding/link', onboardOnly, wrap('/onboarding/link', async (req, res) => {
  const p = await onboarding.link(req.body, Number(req.body?.processId)); audit(req, 'RECRUIT_ONBOARD_LINK', p.employeeCode || p.id, `Ghép hồ sơ ứng viên ${p.candidate.code} với Onboarding ${p.employeeCode || p.id}`); res.json({ ok: true });
}));
router.post('/onboarding/unlink', onboardOnly, wrap('/onboarding/unlink', async (req, res) => {
  const p = await onboarding.unlink(Number(req.body?.processId)); audit(req, 'RECRUIT_ONBOARD_UNLINK', p.employeeCode || p.id, `Bỏ ghép ứng viên khỏi Onboarding ${p.employeeCode || p.id}`); res.json({ ok: true });
}));
const REPORT_LIMIT = 50000, STOPPED = ['ERASED', 'ERASE_PENDING', 'WITHDRAWN'];
router.get('/report', wrap('/report', async (req, res) => {
  const { from, to, job = '' } = req.query; if (!R.isDay(from) || !R.isDay(to) || from > to) throw new HttpError(400, 'Khoảng ngày không hợp lệ'); if (job && job !== 'NONE' && !/^\d{1,16}$/.test(job)) throw new HttpError(400, 'Tin tuyển dụng không hợp lệ');
  const range = { from: `${from}T00:00:00+07:00`, to: `${R.addDays(to, 1)}T00:00:00+07:00` };
  const [jobs, referrals, processes, contracts, forms, applications, hiredBefore, requests] = await Promise.all([
    records.getAllForCollection('recruitmentJobs'), records.getAllForCollection('recruitmentReferrals'), records.getAllForCollection('hrProcesses'), records.getAllForCollection('laborContracts'),
    store.list('form', { limit: 1000 }), store.list('application', { status: [...Object.keys(R.STATUS), ...STOPPED], ...range, limit: REPORT_LIMIT + 1 }), store.list('application', { status: ['HIRED', ...STOPPED], limit: REPORT_LIMIT }), store.list('request', { ...range, limit: REPORT_LIMIT })
  ]);
  // Lọc theo tin: yêu cầu bị từ chối của hồ sơ nộp ngoài kỳ thì tra riêng để biết thuộc tin nào.
  if (job) { const known = new Set([...applications, ...hiredBefore].map(a => a.code)), lost = [...new Set(requests.filter(r => r.status === 'REJECTED' && r.source !== 'REFERRAL' && r.ref && !known.has(r.ref)).map(r => r.ref))].slice(0, 500); for (const code of lost) { const a = await store.getByCode('application', code); if (a) hiredBefore.push(a); } }
  const days = (await S.config()).eraseDays, data = report.build({ jobs, referrals, forms, applications, hiredBefore, requests, links: onboarding.linksOf(processes, contracts) }, { from, to, job });
  res.json({ ...data, query: { from, to, job }, capped: applications.length > REPORT_LIMIT, eraseDays: days, jobList: jobs.map(j => ({ id: j.id, title: j.title })).sort((a, b) => b.id - a.id) });
}));

// ===== Nhật ký xác nhận và văn bản =====
const LOG_SCAN = 10000, LOG_SHOW = 300;
router.get('/consents', logOnly, wrap('/consents', async (req, res) => {
  const { from, to, kind, form, policy } = req.query, words = plain(req.query.q).split(/\s+/).filter(Boolean), all = req.query.all === '1';
  if ((from && !R.isDay(from)) || (to && !R.isDay(to))) throw new HttpError(400, 'Khoảng ngày không hợp lệ');
  const rows = await store.list('consent', { from: from && `${from}T00:00:00+07:00`, to: to && `${R.addDays(to, 1)}T00:00:00+07:00`, limit: LOG_SCAN + 1 });
  const hit = rows.slice(0, LOG_SCAN).filter(c => (!kind || c.kind === kind) && (!form || String(c.formId) === form) && (!policy || (policy === 'NONE' ? !c.policyNo : String(c.policyNo) === policy)) && words.every(w => textOf(c).includes(w)));
  if (all) audit(req, 'RECRUIT_CONSENT_EXPORT', `${hit.length} dòng`, 'Xuất Excel nhật ký xác nhận ứng tuyển');
  res.json({ rows: (all ? hit : hit.slice(0, LOG_SHOW)).map(R.staffConsent), total: hit.length, capped: rows.length > LOG_SCAN, forms: [...new Map(rows.map(c => [c.formId, c.formName]))], policies: [...new Set(rows.map(c => c.policyNo))].filter(Boolean).sort((a, b) => b - a) });
}));
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const textOf = (c) => plain(`${c.code} ${c.ref} ${c.name} ${c.phone} ${String(c.phone).replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3')}`);
router.get('/consents/:id', logOnly, wrap('/consents', async (req, res) => {
  const c = await store.getById('consent', idOf(req)); if (!c) throw new HttpError(404, 'Không tìm thấy lần xác nhận này');
  const policies = await store.list('policy', { limit: 200 }), p = policies.find(x => x.no === c.policyNo) || null;
  res.json({ row: R.staffConsent(c), ok: R.checkConsent(c), policyOk: !!p && R.policyHash(p) === c.policyHash, policy: p, others: (await store.list('consent', { ref: c.ref })).filter(x => x.id !== c.id).map(R.staffConsent) });
}));
router.get('/policies', logOnly, wrap('/policies', async (req, res) => { res.json({ rows: await store.list('policy', { limit: 200 }), template: R.DRAFT_POLICY }); }));
function cleanPolicy(b) { const p = { body: R.clean(b?.body, 20000), agree: R.line(b?.agree, 400), keep: R.line(b?.keep, 400), refer: R.line(b?.refer, 400) }; if (p.body.length < 50) throw new HttpError(400, 'Nội dung văn bản quá ngắn'); if (!p.agree || !p.keep || !p.refer) throw new HttpError(400, 'Vui lòng điền đủ ba câu xác nhận'); return p; }
// Đọc chữ từ file Word để đưa vào ô soạn; không lưu file.
const wordFile = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('file');
router.post('/policies/read-file', logOnly, uploadRateLimiter, (req, res) => wordFile(req, res, async (err) => {
  try {
    if (err) throw new HttpError(400, err.code === 'LIMIT_FILE_SIZE' ? 'File vượt quá 5 MB' : 'Không đọc được file'); if (!req.file || !/\.docx$/i.test(req.file.originalname)) throw new HttpError(400, 'Chỉ nhận file Word .docx. File .doc cũ vui lòng lưu lại thành .docx.');
    if (!(await verifyFileSignature(req.file.buffer, '.docx')).ok) throw new HttpError(400, 'File không đúng định dạng Word');
    let text; try { text = (await require('mammoth').extractRawText({ buffer: req.file.buffer })).value; } catch { throw new HttpError(400, 'Không đọc được nội dung file Word này'); }
    text = text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); if (!text) throw new HttpError(400, 'File Word không có chữ. File chụp hoặc scan thì cần gõ lại nội dung.'); if (text.length > 20000) throw new HttpError(400, 'Văn bản dài quá 20.000 ký tự');
    res.json({ body: text });
  } catch (e) { sendCatchError(res, e, 'POST /api/recruit/policies/read-file'); }
}));
// Bản nháp sửa được; đã áp dụng thì không sửa nữa, muốn đổi phải soạn số mới.
router.post('/policies', logOnly, wrap('/policies', async (req, res) => {
  const p = cleanPolicy(req.body);
  const out = await store.tx(async (t) => {
    if (req.body.id) { const cur = await t.get('policy', Number(req.body.id)); if (!cur) throw new HttpError(404, 'Không tìm thấy văn bản'); if (cur.status !== 'DRAFT') throw new HttpError(409, 'Văn bản đã áp dụng thì không sửa được. Vui lòng soạn số mới.'); return t.put('policy', { ...cur, ...p, updatedAt: S.now(), ...who(req.freshUser) }); }
    const no = await t.nextNo('policy'); return t.insert('policy', { code: String(no), ref: 'policy', no, status: 'DRAFT', ...p, createdAt: S.now(), ...who(req.freshUser) });
  });
  audit(req, 'RECRUIT_POLICY_SAVE', out.no, `Lưu nháp văn bản bảo vệ dữ liệu số ${out.no}`); res.json({ row: out });
}));
router.post('/policies/:id/apply', logOnly, wrap('/policies/apply', async (req, res) => {
  const out = await store.tx(async (t) => {
    const p = await t.get('policy', idOf(req)); if (!p) throw new HttpError(404, 'Không tìm thấy văn bản'); if (p.status !== 'DRAFT') throw new HttpError(409, 'Văn bản này đã được áp dụng trước đó');
    if (/NỘI DUNG MẪU/i.test(p.body)) throw new HttpError(400, 'Văn bản còn là nội dung mẫu. Vui lòng thay bằng văn bản chính thức và bỏ dòng "NỘI DUNG MẪU".');
    const blank = /\[[^\]\n]{5,}\]/.exec(p.body); if (blank) throw new HttpError(400, `Văn bản còn chỗ chưa điền: ${blank[0].slice(0, 80)}`);
    for (const a of (await t.byRef('policy', 'policy')).filter(x => x.status === 'ACTIVE')) await t.put('policy', { ...a, status: 'OLD', endedAt: S.now() });
    return t.put('policy', { ...p, status: 'ACTIVE', appliedAt: S.now(), appliedBy: req.freshUser.name || req.freshUser.username });
  });
  audit(req, 'RECRUIT_POLICY_APPLY', out.no, `Áp dụng văn bản bảo vệ dữ liệu số ${out.no}`); res.json({ row: out });
}));
module.exports = router;
