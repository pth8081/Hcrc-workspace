// lib/hrPin.js — v33.78: mã PIN cá nhân 4 số để xem Phiếu lương, Hồ sơ của tôi, Hợp đồng của tôi (và hồ sơ nhân viên dưới quyền).
// Tách hẳn mã PIN phê duyệt (users[].pinHash). Lưu riêng ở AppData 'hrPins' { username: { hash, fails, lockedUntil } }, không bao giờ trả về trình duyệt.
// Mở khoá = cookie ký, gắn với tài khoản + phiên đăng nhập + mã PIN hiện tại, hết hạn sau số phút không thao tác. Đổi mã hoặc đăng nhập lại là phải nhập lại.
const crypto = require('crypto');
const { getAppDataValue, getAppDataValueCached, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
const { hashPassword, verifyPassword, getJwtSecret } = require('./auth');
const { HttpError } = require('./httpErrors');

const KEY = 'hrPins', CONFIG_KEY = 'hrPinConfig', COOKIE = 'hr_pin';
const MAX_FAILS = 5, LOCK_MINUTES = 15, DEFAULT_IDLE = 10, MIN_IDLE = 1, MAX_IDLE = 120;
// Nhân Sự và quản trị hệ thống không cần PIN.
const EXEMPT_PERMS = ['admin', 'hrProfileManage', 'hrProfileCreate', 'hrProfileEdit', 'hrProfileFullView', 'hrContractManage', 'hrPayrollManage', 'hrPayrollApprove', 'hrOnboardingManage', 'hrOnboardingProcessManage'];
const isExempt = (user) => EXEMPT_PERMS.some(p => user?.perms?.[p]);

function checkNewPin(raw) {
  const pin = typeof raw === 'string' ? raw : '';
  if (!/^[0-9]{4}$/.test(pin)) throw new HttpError(400, 'Mã PIN phải gồm đúng 4 số');
  const step = pin.charCodeAt(1) - pin.charCodeAt(0);
  if (Math.abs(step) <= 1 && [1, 2, 3].every(i => pin.charCodeAt(i) - pin.charCodeAt(i - 1) === step)) throw new HttpError(400, 'Mã PIN dễ đoán. Không dùng 4 số giống nhau hoặc dãy liền nhau như 1234');
  return pin;
}
const idleOf = (cfg) => { const n = Number(cfg?.idleMinutes); return Number.isInteger(n) && n >= MIN_IDLE && n <= MAX_IDLE ? n : DEFAULT_IDLE; };
const idleMinutes = async () => idleOf(await getAppDataValueCached(CONFIG_KEY));
async function saveIdleMinutes(raw) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < MIN_IDLE || n > MAX_IDLE) throw new HttpError(400, `Số phút tự khoá phải từ ${MIN_IDLE} đến ${MAX_IDLE}`);
  await setAppDataValueIfMissing(CONFIG_KEY, {});
  await withLockedAppDataValue(CONFIG_KEY, (cur) => ({ ...(cur || {}), idleMinutes: n }));
  return n;
}

const sign = (req, exp, hash) => crypto.createHmac('sha256', `hr-pin|${getJwtSecret()}`).update(JSON.stringify([req.freshUser.username, req.sessionJti || '', exp, hash])).digest('hex');
function cookieExpiry(req, hash) {
  const [exp, sig] = String(req.cookies?.[COOKIE] || '').split('.');
  if (!hash || !/^\d{13}$/.test(exp) || Number(exp) <= Date.now() || !/^[0-9a-f]{64}$/.test(sig || '')) return 0;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(req, exp, hash))) ? Number(exp) : 0;
}
const cookieOptions = () => ({ httpOnly: true, secure: process.env.COOKIE_SECURE !== 'false', sameSite: 'strict' });
function setCookie(req, res, hash, idle) {
  const exp = String(Date.now() + idle * 60000);
  res.cookie(COOKIE, `${exp}.${sign(req, exp, hash)}`, { ...cookieOptions(), maxAge: idle * 60000 });
}
const clearCookie = (res) => res.clearCookie(COOKIE, cookieOptions());

const own = (map, username) => (map && Object.prototype.hasOwnProperty.call(map, username) ? map[username] : null);
// Bộ nhớ đệm mỗi tiến trình có thể trễ vài giây sau khi đổi mã, nên chưa khớp thì đọc lại từ CSDL.
async function stateOf(req) {
  const user = req.freshUser;
  if (isExempt(user)) return { exempt: true, hasPin: false, open: true, exp: 0, entry: null };
  let entry = own(await getAppDataValueCached(KEY), user.username), exp = cookieExpiry(req, entry?.hash);
  if (!exp) { entry = own(await getAppDataValue(KEY), user.username); exp = cookieExpiry(req, entry?.hash); }
  return { exempt: false, hasPin: !!entry?.hash, open: !!exp, exp, entry };
}
const isOpen = async (req) => (await stateOf(req)).open;
async function requireHrPin(req, res, next) {
  try {
    const s = await stateOf(req);
    if (!s.open) return res.status(423).json({ error: 'Vui lòng nhập mã PIN cá nhân để xem thông tin này', code: 'HR_PIN_REQUIRED' });
    if (!s.exempt) { const idle = await idleMinutes(); if (s.exp - Date.now() < idle * 30000) setCookie(req, res, s.entry.hash, idle); }
    next();
  } catch (err) {
    console.error('⛔ Mã PIN cá nhân: không kiểm được —', err.message);
    res.status(500).json({ error: 'Không kiểm tra được mã PIN, vui lòng thử lại' });
  }
}

async function editEntry(username, fn) {
  await setAppDataValueIfMissing(KEY, {});
  let out;
  await withLockedAppDataValue(KEY, (cur) => {
    const map = { ...(cur || {}) }, r = fn(own(map, username) || {});
    out = r.out;
    if (r.entry) Object.defineProperty(map, username, { value: r.entry, enumerable: true, configurable: true, writable: true });
    return map;
  });
  return out;
}
const minutesLeft = (t) => Math.max(1, Math.ceil((new Date(t).getTime() - Date.now()) / 60000));
// Trừ lượt trước rồi mới so mã, nên gửi nhiều lượt cùng lúc cũng không dò quá 5 lần.
async function tryPin(username, pin) {
  const got = await editEntry(username, (e) => {
    if (!e.hash) throw new HttpError(409, 'Bạn chưa tạo mã PIN cá nhân. Vui lòng tải lại trang');
    const until = e.lockedUntil ? new Date(e.lockedUntil).getTime() : 0;
    if (until > Date.now()) throw new HttpError(429, `Nhập sai quá ${MAX_FAILS} lần. Vui lòng thử lại sau ${minutesLeft(e.lockedUntil)} phút, hoặc bấm Quên mã PIN`);
    const fails = (until ? 0 : e.fails || 0) + 1;
    return { entry: { hash: e.hash, fails, ...(fails >= MAX_FAILS && { lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() }) }, out: { hash: e.hash, fails } };
  });
  if (!(await verifyPassword(typeof pin === 'string' ? pin : '', got.hash))) {
    const left = MAX_FAILS - got.fails;
    return { ok: false, locked: left <= 0, error: left > 0 ? `Mã PIN không đúng. Còn ${left} lần thử.` : `Mã PIN không đúng. Đã khoá ${LOCK_MINUTES} phút, hoặc bấm Quên mã PIN để tạo mã mới.` };
  }
  await editEntry(username, (e) => (e.hash === got.hash ? { entry: { hash: e.hash } } : {}));
  return { ok: true, hash: got.hash };
}
// onlyIfEmpty: tạo lần đầu, không được ghi đè mã đã có. expected: đổi mã, mã cũ phải còn đúng lúc ghi.
async function savePin(username, pin, { onlyIfEmpty = false, expected = null } = {}) {
  const hash = await hashPassword(checkNewPin(pin));
  await editEntry(username, (e) => {
    if (onlyIfEmpty && e.hash) throw new HttpError(409, 'Tài khoản đã có mã PIN cá nhân. Vui lòng nhập mã đó, hoặc bấm Quên mã PIN');
    if (expected && e.hash !== expected) throw new HttpError(409, 'Mã PIN vừa được đổi ở nơi khác. Vui lòng thử lại');
    return { entry: { hash } };
  });
  return hash;
}

module.exports = { KEY, CONFIG_KEY, COOKIE, MAX_FAILS, LOCK_MINUTES, isExempt, checkNewPin, idleMinutes, saveIdleMinutes, stateOf, isOpen, requireHrPin, setCookie, clearCookie, tryPin, savePin };
