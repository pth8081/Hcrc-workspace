// routes/recruitPublic.js — Trang ứng tuyển công khai (v33.52), KHÔNG đăng nhập. Gắn trước mọi route cần đăng nhập ở server.js.
// Nguyên tắc: không trả về gì cho biết một số điện thoại hay một người có hồ sơ hay không; muốn xem hồ sơ phải có đủ mã và đúng số điện thoại.
'use strict';
const express = require('express'), path = require('path'), fs = require('fs'), crypto = require('crypto'), multer = require('multer');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const store = require('../lib/recruitStore'), R = require('../lib/recruit'), S = require('../lib/recruitService'), mail = require('../lib/recruitMail');
const { HttpError } = require('../lib/httpErrors');
const { sendCatchError } = require('../lib/errorResponse');
const { verifyFileSignature } = require('../lib/fileSignature');
const { fixUploadedFilename } = require('../lib/uploadFilename');
const { setToken, peekToken, deleteToken, bumpToken } = require('../lib/ephemeralStore');
const { generateCaptcha, verifyCaptcha } = require('../lib/captcha');

const router = express.Router();
const limit = (minutes, n, error) => rateLimit({ windowMs: minutes * 60e3, limit: n, standardHeaders: true, legacyHeaders: false, message: { error } });
const wrap = (label, fn) => async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { await fn(req, res); } catch (err) { if (err.captcha) return res.status(428).json({ error: err.message, captcha: err.captcha }); if (err.fields) return res.status(400).json({ error: err.message, fields: err.fields }); sendCatchError(res, err, `Trang ứng tuyển ${label}`); }
};
const netOf = (req) => ipKeyGenerator(req.ip || '', 64); // một nhà mạng cấp cả dải IPv6 /64 cho một máy, nên đếm theo dải
const MIN = 60e3, DAY = 24 * 60 * MIN, keyOf = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 40); // không để email, số điện thoại nằm trong tên bộ đếm
// Lượng gửi bất thường thì hỏi mã số trước khi nhận tiếp. Trình duyệt gửi lại kèm ?c=<id>&a=<mã>.
async function askHuman(req) {
  if (req.human) return; if (req.query.c && await verifyCaptcha(String(req.query.c), String(req.query.a || ''))) { req.human = true; return; } // mỗi mã chỉ dùng một lần nên phải nhớ trong cùng yêu cầu
  const { captchaId, svg } = await generateCaptcha(); throw Object.assign(new HttpError(428, req.query.c ? 'Mã kiểm tra chưa đúng, vui lòng nhập mã mới' : 'Vui lòng nhập mã kiểm tra'), { captcha: { id: captchaId, svg } });
}
// Còn dưới 1 GB trống thì không nhận file, để hệ thống nội bộ không bị đầy đĩa. Không khai độ dài thì coi như có file.
async function roomForFile(req) {
  const n = Number(req.get('content-length')); if (n && n <= 300 * 1024) return; const d = await fs.promises.statfs(S.UPLOAD_DIR); if (d.bavail * d.bsize < 1024 ** 3) throw new HttpError(503, 'Tạm thời chưa nhận được file CV. Vui lòng thử lại sau hoặc chọn "Điền thông tin".');
}
const openForm = async (slug) => { const f = R.RESERVED_SLUG.has(slug) ? null : await store.getByCode('form', String(slug || '').slice(0, 80)); return f && f.status !== 'DRAFT' ? f : null; };

router.get('/form/:slug', wrap('xem form', async (req, res) => {
  const f = await openForm(req.params.slug); if (!f) throw new HttpError(404, 'Không tìm thấy trang ứng tuyển này. Vui lòng kiểm tra lại đường link.');
  const [policy, { requirePolicy }] = await Promise.all([S.activePolicy(), S.config()]);
  if (!R.isAccepting(f) || (requirePolicy && !policy)) return res.json({ closed: true, form: { name: f.name, color: f.color, title: f.title } });
  res.json({ form: R.publicForm(f), policy: policy ? { no: policy.no, body: policy.body, agree: policy.agree, keep: policy.keep, from: policy.appliedAt } : R.SHORT_CONSENT });
}));
router.get('/form/:slug/hero', async (req, res) => {
  try {
    const f = await openForm(req.params.slug), m = /^\/uploads\/([A-Za-z0-9_-]+\.(jpe?g|png|webp))$/i.exec(f?.heroUrl || ''); if (!m || /^rcv-/i.test(m[1])) return res.status(404).end();
    res.setHeader('Cache-Control', 'public, max-age=86400'); res.sendFile(path.join(S.UPLOAD_DIR, m[1]), (err) => { if (err && !res.headersSent) res.status(404).end(); });
  } catch (err) { res.status(404).end(); }
});

// ===== Nhận hồ sơ =====
const CV_EXT = new Set(['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png']);
const receive = multer({
  storage: multer.diskStorage({ destination: (q, f, cb) => cb(null, S.UPLOAD_DIR), filename: (q, f, cb) => cb(null, `rcv-${Date.now()}-${crypto.randomBytes(16).toString('hex')}${path.extname(f.originalname).toLowerCase()}`) }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5, fieldSize: 100 * 1024, parts: 8 },
  fileFilter: (q, f, cb) => (CV_EXT.has(path.extname(f.originalname).toLowerCase()) ? cb(null, true) : cb(new HttpError(400, 'CV chỉ nhận file PDF, Word hoặc ảnh JPG, PNG')))
}).single('cv');
const intake = (req) => new Promise((ok, no) => receive(req, {}, (err) => (err ? no(err instanceof multer.MulterError ? new HttpError(400, err.code === 'LIMIT_FILE_SIZE' ? 'File CV vượt quá 10 MB' : 'Không đọc được hồ sơ gửi lên') : err) : ok())));
const drop = (req) => req.file && fs.unlink(req.file.path, () => {});
async function readCv(req) {
  if (!req.file) return null;
  const check = await verifyFileSignature(await fs.promises.readFile(req.file.path), path.extname(req.file.filename)); if (!check.ok) throw new HttpError(400, 'File CV bị hỏng hoặc không đúng định dạng. Vui lòng chọn file khác.');
  return { url: `/uploads/${req.file.filename}`, name: R.line(fixUploadedFilename(req.file.originalname), 150), size: req.file.size };
}
const bodyOf = (req) => { try { const b = JSON.parse(req.body?.data || ''); if (b && typeof b === 'object') return b; } catch { /* rơi xuống báo lỗi chung */ } throw new HttpError(400, 'Không đọc được hồ sơ gửi lên'); };
const flat = (answers) => ({ name: answers.name, phone: answers.phone });

// Ngày hội tuyển dụng có thể nhiều người dùng chung một mạng nên để hạn mức rộng tay.
router.post('/form/:slug/apply', limit(10, 400, 'Mạng này vừa gửi quá nhiều hồ sơ. Vui lòng thử lại sau ít phút.'), wrap('nhận hồ sơ', async (req, res) => {
  try {
    // Kiểm form, hạn mức và chỗ trống trên đĩa trước khi nhận file.
    const [f, policy, { requirePolicy }] = await Promise.all([openForm(req.params.slug), S.activePolicy(), S.config()]);
    if (!f) throw new HttpError(404, 'Không tìm thấy trang ứng tuyển này');
    if (!R.isAccepting(f) || (requirePolicy && !policy)) throw new HttpError(409, 'Đợt tuyển này vừa kết thúc nhận hồ sơ');
    // Hỏi mã kiểm tra trước rồi mới đếm: lần bị hỏi mã không tính vào trần. Trần để rộng cho ngày hội tuyển dụng dùng chung một mạng.
    const mine = `recruit-apply:${netOf(req)}`, all = 'recruit-apply'; if (Number(await peekToken(mine)) >= 10 || Number(await peekToken(all)) >= 300) await askHuman(req);
    const [n] = await Promise.all([bumpToken(mine, 10 * MIN), bumpToken(all, 60 * MIN)]); if (n > 150) throw new HttpError(429, 'Mạng này vừa gửi quá nhiều hồ sơ. Vui lòng thử lại sau ít phút.');
    await roomForFile(req); await intake(req); const b = bodyOf(req), tryKey = /^[a-z0-9-]{16,64}$/i.test(b.tryId || '') ? `recruit-done:${b.tryId}` : '';
    if (tryKey) { const done = await peekToken(tryKey); if (done) { drop(req); return res.json(done); } if (await bumpToken(`${tryKey}:busy`, MIN) > 1) throw new HttpError(409, 'Hồ sơ đang được nhận. Vui lòng đợi vài giây rồi bấm gửi lại.'); req.busy = `${tryKey}:busy`; } // lần trước đã nhận nhưng ứng viên mất mạng nên chưa thấy mã
    const mode = b.mode === 'cv' ? 'cv' : 'form'; if (!f.modes[mode]) throw new HttpError(400, 'Cách ứng tuyển này đang tắt');
    const fields = R.fieldsOf(f), answers = R.cleanAnswers(fields, b.answers, mode);
    if (mode === 'cv' && !req.file) throw Object.assign(new HttpError(400, 'Vui lòng chọn file CV'), { fields: { cv: 'Vui lòng chọn file CV' } });
    if (b.agree !== true) throw new HttpError(400, 'Bạn cần đồng ý với nội dung bảo vệ dữ liệu cá nhân');
    if (Number(b.policyNo || 0) !== (policy?.no || 0)) throw new HttpError(409, 'Nội dung bảo vệ dữ liệu cá nhân vừa được cập nhật. Vui lòng tải lại trang để đọc bản mới.');
    if (b.website) { drop(req); return res.json({ code: 'UV-0000-0000-0000' }); } // ô bẫy: chỉ máy mới điền
    if (await bumpToken(`recruit-phone:${keyOf(answers.phone)}`, DAY) > 10) await askHuman(req); // không chặn hẳn: người lạ có thể gửi bằng số của người khác
    const cv = mode === 'cv' ? await readCv(req) : null; if (!cv) drop(req);
    const { secret, ...lock } = R.newSecret(), at = S.now(), keep = b.keep === true;
    const app = await store.tx(async (t) => {
      const code = await S.numbered(t, 'UV');
      const a = { code, ref: String(f.id), ...lock, formId: f.id, formName: f.name, mode, status: 'NEW', createdAt: at, ...flat(answers), answers, fields: fields.filter(x => mode !== 'cv' || x.cv).map(({ id, label, type }) => ({ id, label, type })), cv, keepForOther: keep, policyNo: policy?.no || null, note: '', log: [] };
      const who = { ip: req.ip, ua: req.get('user-agent') || '', policy }, c = await S.addConsent(t, a, 'APPLY', { ...who, checks: { agree: true, keep, ...(policy ? {} : { text: R.SHORT_CONSENT.agree }) } }); // chưa có văn bản thì lưu nguyên câu đã tích
      if (keep) await S.addConsent(t, a, 'KEEP', { ...who, checks: { keep: true, ...(policy ? {} : { text: R.SHORT_CONSENT.keep }) } });
      a.consentCode = c.code; return t.insert('application', a);
    });
    req.file = null; // đã thuộc về hồ sơ: lỗi sau bước này không được xoá file
    const full = `${app.code}-${secret}`, mailed = !!answers.email && await bumpToken(`recruit-mail:${keyOf(answers.email.toLowerCase())}`, DAY).catch(() => 99) <= 3; // không để ai mượn form dội email vào người khác
    if (mailed) mail.send(answers.email, 'BRGMart đã nhận hồ sơ ứng tuyển của bạn', `Chào bạn,\n\nBRGMart đã nhận hồ sơ của bạn.\nVị trí: ${answers.position}, khu vực ${answers.area}. Gửi lúc ${R.showAt(at)}.\n\nMã hồ sơ của bạn: ${full}\n\nKhông chia sẻ mã này cho người khác. Dùng mã và số điện thoại để xem, sửa hoặc xoá hồ sơ.`, { badge: 'ĐÃ NHẬN HỒ SƠ', status: 'success', url: mail.publicBase() ? `${mail.publicBase()}/ung-tuyen/ho-so` : '', button: 'Mở hồ sơ của tôi' });
    const out = { code: full, email: mailed ? R.maskEmail(answers.email) : '' }; if (tryKey) await setToken(tryKey, out, 10 * MIN).catch(() => {}); res.json(out);
  } catch (err) { req.resume(); drop(req); if (req.busy) await deleteToken(req.busy).catch(() => {}); throw err; }
}));

// ===== Hồ sơ đã gửi =====
const TRIES = 5, HOLD = 15 * MIN, HELD = 'Bạn đã nhập sai nhiều lần. Vui lòng thử lại sau 15 phút, hoặc chọn "Tôi không còn mã hồ sơ".';
async function owned(req, b) {
  const s = R.splitCode(b?.code), phone = R.phoneOf(b?.phone); if (!s || !phone) throw new HttpError(400, 'Vui lòng nhập đủ mã hồ sơ và số điện thoại 10 số');
  // Đếm trước khi chấm, trong một câu lệnh: gửi song song cũng chỉ được 5 lần. Mức chung của cả mã (nhiều mạng cùng dò) thì hỏi mã kiểm tra chứ không khoá, để người lạ không chặn được chủ hồ sơ.
  const key = `recruit-try:${s.code}:${netOf(req)}`, wide = `recruit-try:${s.code}`; if (Number(await peekToken(key)) >= TRIES) throw new HttpError(429, HELD); if (Number(await peekToken(wide)) >= 15) await askHuman(req);
  const [n] = await Promise.all([bumpToken(key, HOLD), bumpToken(wide, DAY)]); if (n > TRIES) throw new HttpError(429, HELD);
  const app = await store.getByCode('application', s.code);
  if (!R.isOwner(app, s.secret, phone)) throw new HttpError(n >= TRIES ? 429 : 403, `Mã hồ sơ hoặc số điện thoại không đúng. ${n >= TRIES ? 'Vui lòng thử lại sau 15 phút.' : `Bạn còn ${TRIES - n} lần thử.`}`);
  await Promise.all([deleteToken(key), bumpToken(wide, DAY, -1)]); return app;
}
async function mineView(app) {
  const reqs = (await store.list('request', { ref: app.code })).map(r => ({ code: r.code, kind: r.kind, status: r.status, at: r.at, due: r.due, doneAt: r.doneAt, reason: r.reason }));
  if (app.stop === 'ERASED') return { code: app.code, stop: 'ERASED', erasedAt: app.erasedAt, phone: R.maskPhone(app.phoneMask), requests: reqs };
  const form = await store.getById('form', app.formId), known = new Set(app.fields.map(f => f.id));
  const fields = R.fieldsOf(form).filter(f => known.has(f.id)).map(({ id, label, type, required, hint, options, wide }) => ({ id, label, type, required, hint, options: options && app.answers[id] && !options.includes(app.answers[id]) ? [app.answers[id], ...options] : options, wide: !!wide }));
  return { code: app.code, stop: app.stop || null, name: app.name, phone: app.phone, position: app.answers.position, area: app.answers.area, createdAt: app.createdAt, mode: app.mode, cv: app.cv ? { name: app.cv.name, size: app.cv.size } : null, answers: app.answers, fields, email: R.maskEmail(app.answers.email), color: form?.color, requests: reqs };
}
const tries = limit(15, 40, 'Bạn thử quá nhiều lần. Vui lòng đợi 15 phút.');
router.post('/me', tries, wrap('xem hồ sơ', async (req, res) => { res.json(await mineView(await owned(req, req.body))); }));
router.post('/me/edit', tries, wrap('sửa hồ sơ', async (req, res) => {
  let old = '';
  try {
    await roomForFile(req); await intake(req); const b = bodyOf(req), found = await owned(req, b), form = await store.getById('form', found.formId); if (found.stop) throw new HttpError(409, 'Hồ sơ này đã dừng xử lý nên không sửa được');
    const known = new Set(found.fields.map(f => f.id)), fields = R.fieldsOf(form).filter(f => known.has(f.id)), cv = found.mode === 'cv' ? await readCv(req) : null; if (!cv) drop(req);
    const app = await store.tx(async (t) => {
      const a = await t.get('application', found.id); if (a.stop) throw new HttpError(409, 'Hồ sơ này đã dừng xử lý nên không sửa được');
      const answers = { ...a.answers, ...R.cleanAnswers(fields, b.answers, a.mode, a.answers) }; if (cv) old = a.cv?.url || '';
      return t.put('application', { ...a, answers, ...flat(answers), ...(a.phone !== answers.phone && { oldPhones: [...new Set([...(a.oldPhones || []), a.phone])].slice(-5) }), cv: cv || a.cv, editedAt: S.now(), log: [...a.log, { at: S.now(), by: 'ỨNG VIÊN', text: 'Ứng viên sửa hồ sơ' }].slice(-50) });
    });
    req.file = null; if (old) await S.dropCv(old); res.json(await mineView(app));
  } catch (err) { drop(req); throw err; }
}));
const VERB = { ERASE: 'xoá hồ sơ', WITHDRAW: 'rút lại đồng ý' }, isVerb = (v) => typeof v === 'string' && Object.hasOwn(VERB, v); // VERB['constructor'] cũng có giá trị nên không được tra thẳng
router.post('/me/request', tries, wrap('gửi yêu cầu', async (req, res) => {
  const kind = req.body?.kind; if (!isVerb(kind)) throw new HttpError(400, 'Yêu cầu không hợp lệ'); if (req.body.confirm !== true) throw new HttpError(400, 'Vui lòng tích ô xác nhận');
  const found = await owned(req, req.body);
  const r = await store.tx(async (t) => S.openRequest(t, await t.get('application', found.id), kind, { verified: 'CODE', channel: 'WEB', ip: req.ip, ua: req.get('user-agent') || '' }));
  mail.tellRecruiters(`Ứng viên yêu cầu ${VERB[kind]}: ${r.code}`, kind === 'ERASE' ? `Hồ sơ ${r.ref} đã rời danh sách tuyển dụng. Cần xử lý trước ${R.showDay(r.due)}. Mở Tuyển Dụng, Quản Lý Ứng Viên, Yêu Cầu Của Ứng Viên.` : `Hồ sơ ${r.ref} đã rời danh sách tuyển dụng. Vui lòng không liên hệ ứng viên này nữa.`);
  res.json(await mineView(await store.getById('application', found.id)));
}));
router.post('/lost', limit(60, 60, 'Bạn đã gửi nhiều yêu cầu. Vui lòng thử lại sau.'), wrap('mất mã', async (req, res) => {
  const name = R.line(req.body?.name, 100), phone = R.phoneOf(req.body?.phone), want = req.body?.want; if (!R.isName(name) || !phone) throw new HttpError(400, 'Vui lòng điền họ tên và số điện thoại 10 số'); if (!isVerb(want)) throw new HttpError(400, 'Vui lòng chọn việc bạn cần');
  const key = `recruit-lost:${netOf(req)}`; if (Number(await peekToken(key)) >= 3 || Number(await peekToken('recruit-lost')) >= 30) await askHuman(req);
  const [mine, everyone] = await Promise.all([bumpToken(key, 60 * MIN), bumpToken('recruit-lost', 60 * MIN)]); if (mine > 20) throw new HttpError(429, 'Mạng này đã gửi nhiều yêu cầu. Vui lòng thử lại sau một giờ.');
  const days = (await S.config()).eraseDays;
  const [r, fresh] = await store.tx(async (t) => {
    const dup = (await t.byPhone('request', phone)).find(x => x.status === 'VERIFY' && x.want === want); if (dup) return [await t.put('request', { ...dup, again: [...(dup.again || []), { at: S.now(), name }].slice(-5) }), false];
    return [await t.insert('request', { code: await S.numbered(t, 'YC'), at: S.now(), due: R.addDays(R.vnDay(), days), kind: 'LOST', want, name, phone, status: 'VERIFY', verified: null }), true];
  });
  if (fresh) mail.tellRecruiters(`Ứng viên mất mã, cần gọi xác minh: ${r.code}`, `Người gửi muốn ${VERB[want]}. Cần xử lý trước ${R.showDay(r.due)}. Mở Tuyển Dụng, Quản Lý Ứng Viên, Yêu Cầu Của Ứng Viên.`, { email: everyone <= 15 });
  res.json({ ok: true, days }); // không trả mã hay hạn: gửi trùng sẽ lộ số này đang có yêu cầu
}));
module.exports = router;
