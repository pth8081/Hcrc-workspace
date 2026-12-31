// lib/hrPin.js — v33.78: mã PIN cá nhân 4 số để xem Phiếu lương, Hồ sơ của tôi, Hợp đồng của tôi (và hồ sơ nhân viên dưới quyền).
// Tách hẳn mã PIN phê duyệt (users[].pinHash). Lưu riêng ở AppData 'hrPins' { username: { hash, fails, lockedUntil } }, không bao giờ trả về trình duyệt.
// Mở khoá = cookie ký, gắn với tài khoản + phiên đăng nhập + mã PIN hiện tại, hết hạn sau số phút không thao tác. Đổi mã hoặc đăng nhập lại là phải nhập lại.
const crypto = require('crypto');
const { getAppDataValue, getAppDataValueCached, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
const { getJwtSecret } = require('./auth');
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

const stamp = (e) => (e?.hash ? `${e.hash}|${e.n || ''}` : ''); // cookie gắn với mã hiện tại và lượt khoá gần nhất
const sign = (req, exp, key) => crypto.createHmac('sha256', `hr-pin|${getJwtSecret()}`).update(JSON.stringify([req.freshUser.username, req.sessionJti || '', exp, key])).digest('hex');
function cookieExpiry(req, entry) {
  const key = stamp(entry);
  const [exp, sig] = String(req.cookies?.[COOKIE] || '').split('.');
  if (!key || !/^\d{13}$/.test(exp) || Number(exp) <= Date.now() || !/^[0-9a-f]{64}$/.test(sig || '')) return 0;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(req, exp, key))) ? Number(exp) : 0;
}
const cookieOptions = () => ({ httpOnly: true, secure: process.env.COOKIE_SECURE !== 'false', sameSite: 'strict' });
function setCookie(req, res, entry, idle) {
  const exp = String(Date.now() + idle * 60000);
  res.cookie(COOKIE, `${exp}.${sign(req, exp, stamp(entry))}`, { ...cookieOptions(), maxAge: idle * 60000 });
}
const clearCookie = (res) => res.clearCookie(COOKIE, cookieOptions());

const own = (map, username) => (map && Object.prototype.hasOwnProperty.call(map, username) ? map[username] : null);
// Bộ nhớ đệm mỗi tiến trình có thể trễ vài giây sau khi đổi mã, nên chưa khớp thì đọc lại từ CSDL.
async function stateOf(req) {
  const user = req.freshUser;
  if (isExempt(user)) return { exempt: true, hasPin: false, open: true, exp: 0, entry: null };
  let entry = own(await getAppDataValueCached(KEY), user.username), exp = cookieExpiry(req, entry);
  if (!exp) { entry = own(await getAppDataValue(KEY), user.username); exp = cookieExpiry(req, entry); }
  return { exempt: false, hasPin: !!entry?.hash, open: !!exp, exp, entry };
}
const isOpen = async (req) => (await stateOf(req)).open;
async function requireHrPin(req, res, next) {
  try {
    const s = await stateOf(req);
    if (!s.open) return res.status(423).json({ error: 'Vui lòng nhập mã PIN cá nhân để xem thông tin này', code: 'HR_PIN_REQUIRED' });
    if (!s.exempt) { const idle = await idleMinutes(); if (s.exp - Date.now() < idle * 30000) setCookie(req, res, s.entry, idle); }
    next();
  } catch (err) {
    console.error('⛔ Mã PIN cá nhân: không kiểm được —', err.message);
    res.status(500).json({ error: 'Không kiểm tra được mã PIN, vui lòng thử lại' });
  }
}

const minutesLeft = (t) => Math.max(1, Math.ceil((new Date(t).getTime() - Date.now()) / 60000));
const put = (map, username, entry) => Object.defineProperty({ ...map }, username, { value: entry, enumerable: true, configurable: true, writable: true });
// fn(entry) trả bản ghi mới, hoặc null khi không có gì để lưu: huỷ giao dịch, khỏi ghi và khỏi làm mới bộ nhớ đệm của mọi tiến trình.
const NOTHING = new Error('không có gì để lưu');
async function editEntry(username, fn) {
  if (!(await getAppDataValueCached(KEY))) await setAppDataValueIfMissing(KEY, {});
  await withLockedAppDataValue(KEY, async (cur) => { const next = await fn(own(cur, username) || {}); if (!next) throw NOTHING; return put(cur, username, next); }).catch(err => { if (err !== NOTHING) throw err; });
}
// Băm mã bằng scrypt bản bất đồng bộ: chạy ở luồng phụ, không làm đứng tiến trình như bcryptjs. Tối đa 2 lượt cùng lúc để chừa luồng phụ cho đọc ghi tệp.
let lane = 0;
function scrypt(pin, salt) {
  lane = (lane + 1) % 2;
  return oneByOne(`scrypt lane ${lane}`, () => new Promise((resolve, reject) => crypto.scrypt(pin, salt, 32, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key)))));
}
async function hashPin(pin) {
  const salt = crypto.randomBytes(16), key = await scrypt(pin, salt);
  return ['scrypt', salt.toString('hex'), key.toString('hex')].join('$');
}
async function verifyPin(pin, hash) {
  const [kind, salt, key] = String(hash || '').split('$');
  if (kind !== 'scrypt' || !/^[0-9a-f]{64}$/.test(key || '') || !/^[0-9]{4}$/.test(pin)) return false;
  return crypto.timingSafeEqual(await scrypt(pin, Buffer.from(salt, 'hex')), Buffer.from(key, 'hex'));
}
// Mỗi người một hàng đợi trong tiến trình: gửi nhiều lượt cùng lúc cũng phải lần lượt, không dò quá 5 lần. So mã nằm NGOÀI giao dịch:
// hrPins là một dòng chung, giữ khoá lúc so mã thì hàng trăm người mở lương cùng lúc sẽ chờ nhau và chiếm hết kết nối CSDL.
const queues = new Map();
function oneByOne(username, fn) {
  const run = (queues.get(username) || Promise.resolve()).then(fn), tail = run.catch(() => {});
  queues.set(username, tail); tail.then(() => { if (queues.get(username) === tail) queues.delete(username); });
  return run;
}
const lockedTill = (e) => (e.lockedUntil ? new Date(e.lockedUntil).getTime() : 0);
function assertCanTry(e) {
  if (!e.hash) throw new HttpError(409, 'Bạn chưa tạo mã PIN cá nhân. Vui lòng tải lại trang');
  if (lockedTill(e) > Date.now()) throw new HttpError(429, `Nhập sai quá ${MAX_FAILS} lần. Vui lòng thử lại sau ${minutesLeft(e.lockedUntil)} phút, hoặc bấm Quên mã PIN`);
}
const cleanOf = ({ fails, lockedUntil, ...e }) => e;
const tryPin = (username, pin) => oneByOne(username, async () => {
  const seen = own(await getAppDataValue(KEY), username) || {}; assertCanTry(seen);
  const ok = await verifyPin(typeof pin === 'string' ? pin : '', seen.hash);
  if (ok && !seen.fails && !seen.lockedUntil) return { ok: true, entry: seen }; // thường gặp nhất: không ghi gì
  let out;
  await editEntry(username, (e) => {
    assertCanTry(e); // tiến trình khác có thể vừa khoá
    if (e.hash !== seen.hash) throw new HttpError(409, 'Mã PIN vừa được đổi ở nơi khác. Vui lòng thử lại');
    if (ok) { out = { ok: true, entry: cleanOf(e) }; return out.entry; }
    const fails = (lockedTill(e) ? 0 : e.fails || 0) + 1, left = MAX_FAILS - fails;
    out = { ok: false, locked: left <= 0, error: left > 0 ? `Mã PIN không đúng. Còn ${left} lần thử.` : `Mã PIN không đúng. Đã khoá ${LOCK_MINUTES} phút, hoặc bấm Quên mã PIN để tạo mã mới.` };
    return { ...cleanOf(e), fails, ...(left <= 0 && { lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() }) };
  });
  return out;
});
// onlyIfEmpty: tạo lần đầu, không được ghi đè mã đã có. expected: đổi mã, mã cũ phải còn đúng lúc ghi.
async function savePin(username, pin, { onlyIfEmpty = false, expected = null } = {}) {
  const hash = await hashPin(checkNewPin(pin));
  let entry;
  await editEntry(username, (e) => {
    if (onlyIfEmpty && e.hash) throw new HttpError(409, 'Tài khoản đã có mã PIN cá nhân. Vui lòng nhập mã đó, hoặc bấm Quên mã PIN');
    if (expected && e.hash !== expected) throw new HttpError(409, 'Mã PIN vừa được đổi ở nơi khác. Vui lòng thử lại');
    return (entry = { hash });
  });
  return entry;
}
// Bấm Khoá lại ngay: đổi số n nên mọi cookie đã phát, kể cả lượt gia hạn về trễ, đều hết dùng được.
async function lockAll(req) { const st = await stateOf(req); if (st.open && !st.exempt) await editEntry(req.freshUser.username, (e) => (e.hash ? { ...e, n: crypto.randomBytes(6).toString('hex') } : null)); }
// Đổi tên đăng nhập thì mã đi theo; xoá tài khoản thì xoá mã, người dùng lại tên đó không bị hỏi mã của người trước.
async function cascadeUsernameChangesToHrPins(renamed, deletedUsernames) {
  const cur = await getAppDataValue(KEY), gone = [...(deletedUsernames || [])], moved = (renamed || []).map(r => [r.oldValue, r.newValue]);
  if (!cur || ![...gone, ...moved.map(([a]) => a)].some(u => own(cur, u))) return;
  await withLockedAppDataValue(KEY, (map) => { const next = { ...map }, take = moved.map(([a, b]) => [b, own(map, a)]); [...gone, ...moved.map(([a]) => a)].forEach(u => { delete next[u]; }); return take.reduce((m, [b, e]) => (e ? put(m, b, e) : m), next); });
}

module.exports = { KEY, CONFIG_KEY, COOKIE, MAX_FAILS, LOCK_MINUTES, isExempt, checkNewPin, idleMinutes, saveIdleMinutes, stateOf, isOpen, requireHrPin, setCookie, clearCookie, tryPin, savePin, oneByOne, lockAll, cascadeUsernameChangesToHrPins };
