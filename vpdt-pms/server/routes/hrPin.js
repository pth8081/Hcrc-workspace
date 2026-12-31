// routes/hrPin.js — v33.78: mã PIN cá nhân để xem lương, hồ sơ, hợp đồng (lib/hrPin.js). Người dùng chỉ thao tác mã của chính mình.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { requireAuth, blockIfMustChangePassword, verifyPassword } = require('../lib/auth');
const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { recordFailedLogin, resetLoginAttempts, getLockoutRemainingMinutes } = require('../lib/loginAttempts');
const { insertSystemLog } = require('../lib/systemLogStore');
const { HttpError } = require('../lib/httpErrors');
const hrPin = require('../lib/hrPin');

const router = express.Router();
router.use(requireAuth, blockIfMustChangePassword);
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, keyGenerator: (req) => `hrpin:${req.freshUser.username}`, message: { error: 'Bạn thử quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.' } });
const wrap = (fn) => async (req, res) => {
  try { await fn(req, res); } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error(`⛔ ${req.method} /api/hr-pin${req.path}:`, err.message);
    res.status(500).json({ error: 'Không xử lý được mã PIN, vui lòng thử lại' });
  }
};
const log = (req, actionType, description, status = 'SUCCESS') => insertSystemLog({ username: req.freshUser.username, fullName: req.freshUser.name || req.freshUser.username, ipAddress: req.ip, module: 'HR', actionType, targetObject: req.freshUser.username, description, status }).catch(e => console.error('Lỗi ghi nhật ký (mã PIN cá nhân):', e.message));
const notExempt = (req) => { if (hrPin.isExempt(req.freshUser)) throw new HttpError(409, 'Tài khoản của bạn không cần mã PIN cá nhân'); };
const opened = async (req, res, entry) => { const idle = await hrPin.idleMinutes(); hrPin.setCookie(req, res, entry, idle); res.json({ ok: true, idleMinutes: idle }); };

router.get('/status', wrap(async (req, res) => {
  const s = await hrPin.stateOf(req);
  res.json({ exempt: s.exempt, hasPin: s.hasPin, open: s.open, idleMinutes: await hrPin.idleMinutes() });
}));
// Xác nhận bằng mật khẩu đăng nhập; sai thì tính vào số lần sai mật khẩu của tài khoản như lúc đăng nhập.
// Lần lượt từng lượt của một người: gửi nhiều mật khẩu cùng lúc cũng chỉ được thử đúng số lần cho phép rồi khoá.
const assertPassword = (req) => hrPin.oneByOne(`password ${req.freshUser.username}`, async () => {
  const username = req.freshUser.username, password = req.body?.password, find = (list) => (list || []).find(u => u.username === username);
  if (typeof password !== 'string' || !password) throw new HttpError(400, 'Vui lòng nhập mật khẩu đăng nhập');
  const user = find(await getAppDataValue('users')), wait = getLockoutRemainingMinutes(user || {});
  if (wait !== null) throw new HttpError(429, `Tài khoản tạm khoá do nhập sai quá nhiều lần. Vui lòng thử lại sau ${wait} phút.`);
  const ok = await verifyPassword(password, user?.pass || user?.password);
  if (!ok || user.failedLoginAttempts) await withLockedAppDataValue('users', (list) => { const u = find(list); if (u) (ok ? resetLoginAttempts : recordFailedLogin)(u); return list; });
  if (!ok) { log(req, 'HR_PIN_WRONG_PASSWORD', 'Nhập sai mật khẩu đăng nhập khi tạo hoặc đặt lại mã PIN cá nhân', 'FAILURE'); throw new HttpError(400, 'Mật khẩu đăng nhập không đúng'); }
});
// Tạo mã lần đầu cũng phải có mật khẩu (v33.79): người ngồi nhờ máy đang đăng nhập không tự tạo mã để xem lương được.
router.post('/setup', limiter, wrap(async (req, res) => {
  notExempt(req); hrPin.checkNewPin(req.body?.pin);
  if ((await hrPin.stateOf(req)).hasPin) throw new HttpError(409, 'Tài khoản đã có mã PIN cá nhân. Vui lòng nhập mã đó, hoặc bấm Quên mã PIN');
  await assertPassword(req);
  const entry = await hrPin.savePin(req.freshUser.username, req.body?.pin, { onlyIfEmpty: true });
  log(req, 'CREATE_HR_PIN', 'Tạo mã PIN cá nhân'); await opened(req, res, entry);
}));
async function check(req, res, pin) {
  const r = await hrPin.tryPin(req.freshUser.username, pin);
  if (r.ok) return r.entry;
  if (r.locked) log(req, 'HR_PIN_LOCKED', `Nhập sai mã PIN cá nhân ${hrPin.MAX_FAILS} lần, khoá ${hrPin.LOCK_MINUTES} phút`, 'FAILURE');
  res.status(r.locked ? 429 : 400).json({ error: r.error });
  return null;
}
router.post('/open', limiter, wrap(async (req, res) => {
  notExempt(req);
  const entry = await check(req, res, req.body?.pin);
  if (entry) await opened(req, res, entry);
}));
router.post('/change', limiter, wrap(async (req, res) => {
  notExempt(req); hrPin.checkNewPin(req.body?.newPin);
  const current = await check(req, res, req.body?.currentPin);
  if (!current) return;
  const entry = await hrPin.savePin(req.freshUser.username, req.body.newPin, { expected: current.hash });
  log(req, 'CHANGE_HR_PIN', 'Đổi mã PIN cá nhân'); await opened(req, res, entry);
}));
// Quên mã: xác nhận bằng mật khẩu đăng nhập rồi đặt mã mới.
router.post('/reset', limiter, wrap(async (req, res) => {
  notExempt(req); hrPin.checkNewPin(req.body?.newPin); await assertPassword(req);
  const entry = await hrPin.savePin(req.freshUser.username, req.body.newPin);
  log(req, 'RESET_HR_PIN', 'Đặt lại mã PIN cá nhân bằng mật khẩu đăng nhập'); await opened(req, res, entry);
}));
// Người dùng còn thao tác trên màn: gia hạn. Đã hết hạn thì không mở lại được.
router.post('/touch', wrap(async (req, res) => {
  const s = await hrPin.stateOf(req);
  if (s.exempt) return res.json({ ok: true });
  if (!s.open) return res.status(423).json({ error: 'Đã tự khoá, vui lòng nhập lại mã PIN', code: 'HR_PIN_REQUIRED' });
  await opened(req, res, s.entry);
}));
router.post('/lock', wrap(async (req, res) => { if (req.body?.all === true) await hrPin.lockAll(req); hrPin.clearCookie(res); /* hết giờ: chỉ trình duyệt này; bấm Khoá lại ngay (all): mọi máy của người đó */ res.json({ ok: true }); }));
router.put('/config', wrap(async (req, res) => {
  if (!req.freshUser?.perms?.hrProfileManage) throw new HttpError(403, 'Chỉ Nhân Sự có quyền Quản Lý Hồ Sơ mới đổi được số phút tự khoá');
  const n = await hrPin.saveIdleMinutes(req.body?.idleMinutes);
  log(req, 'EDIT_HR_PIN_CONFIG', `Đổi thời gian tự khoá mã PIN cá nhân thành ${n} phút`); res.json({ ok: true, idleMinutes: n });
}));

module.exports = router;
