// routes/auth.js — Đăng nhập/đăng xuất THẬT ở server: kiểm tra mật khẩu bằng bcrypt, phát cookie
// phiên (JWT, httpOnly) thay vì chỉ so sánh chuỗi ở JS trình duyệt như trước đây.
const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const { getAppDataValue, getAppDataValueWithVersion, withLockedAppDataValue } = require('../lib/appData');
const { verifyPassword, hashPassword, validatePin, signToken, verifyToken, setAuthCookie, clearAuthCookie, requireAuth, COOKIE_NAME, TOKEN_TTL_MS, findUserByUsernameCI, getMaxConcurrentSessions, expandHrFullEditPerms } = require('../lib/auth');
const crypto = require('crypto');
const { setToken: setEphemeralToken, consumeToken: consumeEphemeralToken } = require('../lib/ephemeralStore');
const { recordFailedLogin, resetLoginAttempts, getLockoutRemainingMinutes, MAX_FAILED_ATTEMPTS, LOCKOUT_MINUTES } = require('../lib/loginAttempts');
const { validatePasswordStrength } = require('../lib/passwordPolicy');
const { HttpError } = require('../lib/httpErrors');
const { issueApprovalGrant, issueApprovalOtp, verifyApprovalOtp } = require('../lib/approvalAuth');
const { isCaptchaEnabled, verifyCaptcha } = require('../lib/captcha');
const webauthn = require('../lib/webauthn');
const totp = require('../lib/totp');
const QRCode = require('qrcode');
const { getPool, sql } = require('../db');
const { sendMail, resolveEncryption, resolveGraphOption, resolveEwsOption } = require('../lib/mailer');
const { encryptSecret, decryptSecret } = require('../lib/emailCrypto');
const { insertSystemLog } = require('../lib/systemLogStore');
const { DEFAULTS } = require('../defaults');

// Ghi nhật ký hệ thống cho các sự kiện đăng nhập THẤT BẠI/khoá tài khoản — trước đây hoàn toàn không
// có dòng log nào cho các sự kiện này (chỉ LOGIN_SUCCESS được ghi, từ client sau khi đăng nhập xong,
// xem logSystemAction() ở public/index.html), nên admin xem "Nhật ký hệ thống" không thấy DẤU VẾT gì
// của 1 cuộc dò mật khẩu (kể cả khi đủ để kích hoạt khoá tạm 15 phút). Không thể dùng logSystemAction()
// phía client cho các sự kiện này vì POST /api/log yêu cầu ĐÃ đăng nhập (requireAuth) — lúc đang thất
// bại đăng nhập thì chưa có phiên hợp lệ để gọi qua đó, phải ghi thẳng ở server. username ghi lại là
// TÊN ĐĂNG NHẬP người dùng vừa nhập (chưa xác thực được danh tính thật — khác mọi dòng log khác trong
// hệ thống vốn luôn lấy từ req.freshUser đã xác thực), nhưng vẫn cần thiết để admin biết tài khoản nào
// đang bị nhắm tới. Không await ở nơi gọi (fire-and-forget .catch) — lỗi ghi log không được phép làm
// hỏng phản hồi đăng nhập thật.
function logAuthFailure(req, { username, fullName, actionType, description }) {
  insertSystemLog({
    username: username || 'unknown', fullName: fullName || username || 'unknown', ipAddress: req.ip,
    module: 'AUTH', actionType, targetObject: username || '', description, status: 'FAILURE'
  }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (đăng nhập thất bại):', e.message));
}

// LỖI ĐÃ VÁ (11/2026, nhiều người dùng báo "login xong bị đăng xuất ngay, lặp vài lần trong 1 phút"):
// cơ chế "1 tài khoản chỉ 1 kết nối" (10/2026, xem bump sessionVersion ở 3 nhánh cấp phiên bên dưới) đá
// phiên cũ NGAY, KHÔNG BÁO TRƯỚC, bất cứ khi nào tài khoản đăng nhập thêm ở 1 nơi khác — đúng chủ đích
// ban đầu, nhưng với người dùng thật có tài khoản mở sẵn ở ≥2 nơi cùng lúc (máy tính + điện thoại, hoặc
// quên 1 tab cũ), mỗi lần đăng nhập lại ở 1 bên sẽ đá bên kia -> bên đó phát hiện 401 ở request kế tiếp
// (bất kỳ request nào, không chỉ polling định kỳ) -> tự đăng xuất + hiện alert "hết phiên" -> người dùng
// hiểu lầm là bug/timeout, đăng nhập lại ở đó -> đá NGƯỢC LẠI bên vừa đăng nhập trước -> lặp lại nhiều
// lần trong thời gian ngắn nếu người dùng cứ qua lại 2 nơi. Xác nhận với người dùng (11/2026): VẪN giữ
// nguyên tắc "đăng nhập mới phải đá thật phiên cũ, không cho phiên cũ dùng tiếp token cũ" (không làm yếu
// đi vì lo autofill/lưu mật khẩu tự động của trình duyệt), nhưng THÊM 1 bước XÁC NHẬN rõ ràng trước khi
// đá, để không còn "bất ngờ" nữa — chỉ hỏi khi THẬT SỰ có khả năng còn 1 phiên khác đang sống (xem
// shouldConfirmKick() ngay dưới), không hỏi vô ích ở lượt đăng nhập bình thường (đăng nhập lần đầu, hoặc
// sau khi phiên trước chắc chắn đã tự hết hạn từ lâu).
//
// Cơ chế: tại 3 nhánh cấp phiên thật (POST /login nhánh không TOTP, POST /verify-totp-login,
// POST /webauthn/login-verify) — nếu shouldConfirmKick() đúng, KHÔNG cấp phiên ngay, chỉ lưu 1 "phiếu chờ
// xác nhận" ngắn hạn (lib/ephemeralStore.js, TTL 2 phút — đủ cho người dùng đọc+bấm xác nhận ngay, không
// cần giữ lâu) rồi trả confirmKickRequired:true cho client hiện hộp thoại xác nhận. Client bấm "Tiếp tục"
// -> gọi POST /confirm-kick-session (CHỈ cần username, KHÔNG cần gửi lại mật khẩu/mã TOTP/vân tay — đã
// xác thực đúng ở nhánh gốc rồi, vân tay/CAPTCHA còn không thể "gửi lại" được do đã bị dùng 1 lần) -> mới
// thật sự tăng sessionVersion + cấp token/cookie, đá phiên cũ lúc này (KHÔNG PHẢI SỚM HƠN). Bấm "Huỷ"
// (không gọi /confirm-kick-session) -> phiếu chờ tự hết hạn sau 2 phút, không có gì bị đá, phiên cũ vẫn
// sống bình thường.
const KICK_CONFIRM_TTL_MS = 2 * 60 * 1000;
function kickConfirmKey(username) { return `kickConfirm:login:${username}`; }

// ĐỔI (11/2026, theo yêu cầu người dùng "cho phép có cái box cho phép user được login bao nhiêu phiên
// trên bao nhiêu máy tại một thời điểm"): trước đây CHỈ có 2 trạng thái (1 phiên sống/không) dựa vào
// lastLoginAt (scalar DUY NHẤT trên user) — giờ mỗi tài khoản có 1 DANH SÁCH phiên đang được phép
// (user.activeSessions, giới hạn đúng getMaxConcurrentSessions(user) — mặc định 1, giữ NGUYÊN hành vi
// gốc cho tài khoản chưa từng được cấp số khác). Chỉ CÓ KHẢ NĂNG phải đá (và vì vậy cần hỏi xác nhận)
// khi danh sách đã ĐẦY (>= max) VÀ phiên SẼ BỊ ĐÁ (cũ nhất theo lastSeenAt/createdAt) CÓ THỂ còn thật sự
// sống (trong vòng TOKEN_TTL_MS kể từ lần hoạt động gần nhất của chính phiên đó — quá khung này thì
// token đó chắc chắn đã tự hết hạn tuyệt đối dù không ai đá, hỏi xác nhận lúc đó chỉ gây phiền vô ích).
// Còn chỗ trống (chưa đạt số phiên tối đa) -> KHÔNG cần đá ai cả -> cấp phiên mới luôn, không hỏi gì.
function sortSessionsOldestFirst(sessions) {
  return [...(sessions || [])].sort((a, b) =>
    new Date(a.lastSeenAt || a.createdAt || 0).getTime() - new Date(b.lastSeenAt || b.createdAt || 0).getTime()
  );
}
function shouldConfirmKick(user) {
  const max = getMaxConcurrentSessions(user);
  const sessions = Array.isArray(user?.activeSessions) ? user.activeSessions : [];
  if (sessions.length < max) return false; // còn chỗ trống, không cần đá ai
  // Số phiên SẼ BỊ ĐÁ để nhường chỗ cho phiên mới — thường đúng 1 (danh sách đang đầy vừa đúng max), trừ
  // trường hợp admin vừa HẠ maxConcurrentSessions xuống thấp hơn số phiên đang có sẵn (VD đang có 3 phiên,
  // admin đổi về 1) — lúc đó 1 lượt đăng nhập mới phải loại NHIỀU hơn 1 phiên cùng lúc để đủ chỗ, nên phải
  // kiểm TẤT CẢ các phiên sẽ bị loại (không chỉ phiên cũ nhất) xem có phiên nào trong số đó CÓ THỂ còn
  // sống hay không mới quyết định có cần hỏi xác nhận.
  const evictCount = sessions.length - max + 1;
  const victims = sortSessionsOldestFirst(sessions).slice(0, evictCount);
  return victims.some(v => {
    const last = new Date(v.lastSeenAt || v.createdAt || 0).getTime();
    return Number.isFinite(last) && (Date.now() - last) < TOKEN_TTL_MS;
  });
}

// Bước CẤP PHIÊN THẬT dùng chung cho cả 4 nhánh đăng nhập (login không-TOTP/verify-totp-login/webauthn-
// login-verify/confirm-kick-session) — gộp lại 1 chỗ để không lặp code quản lý user.activeSessions ở 4
// nơi gọi. Sinh 1 "jti" ngẫu nhiên MỚI cho phiên này (xem signToken()/requireAuth(), lib/auth.js); nếu
// danh sách phiên đang được phép đã ĐẦY (>= maxConcurrentSessions), loại CŨ NHẤT trước khi thêm phiên
// mới vào — đây chính là lúc "đá" thật sự diễn ra (CHỈ sau khi shouldConfirmKick() đã được hỏi xác nhận
// nếu cần, xem 4 nơi gọi bên dưới). KHÔNG đụng tới sessionVersion ở đây nữa (sv giờ CHỈ dùng cho các
// hành động "đá TOÀN BỘ phiên ngay" như đổi mật khẩu/PIN/gỡ TOTP — xem lib/auth.js signToken()).
async function grantSessionAfterLogin(canonicalUsername) {
  let sessionUser = null;
  const jti = crypto.randomUUID();
  const now = new Date().toISOString();
  await withLockedAppDataValue('users', (collection) => {
    const list = Array.isArray(collection) ? collection : [];
    const idx = list.findIndex(u => u.username === canonicalUsername);
    if (idx !== -1) {
      const max = getMaxConcurrentSessions(list[idx]);
      let sessions = sortSessionsOldestFirst(list[idx].activeSessions);
      while (sessions.length >= max) sessions.shift(); // loại (các) phiên cũ nhất cho tới khi còn đúng chỗ trống cho phiên mới
      sessions.push({ jti, createdAt: now, lastSeenAt: now });
      list[idx] = { ...list[idx], activeSessions: sessions, lastLoginAt: now };
      sessionUser = { ...list[idx] };
    }
    return list;
  });
  return { user: sessionUser, jti };
}

// Dùng ở các route tự đổi mật khẩu/PIN/gỡ TOTP/gỡ vân tay... CỦA CHÍNH MÌNH — những nơi này đã tăng
// sessionVersion (đá TOÀN BỘ phiên khác đang mở, không phân biệt được cấp bao nhiêu phiên đồng thời —
// cố ý giữ nguyên, đổi mật khẩu/PIN vẫn phải đá hết mọi nơi khác) rồi ký lại token cho PHIÊN HIỆN TẠI để
// không tự đăng xuất người vừa thao tác. Dọn luôn user.activeSessions về CHỈ còn đúng phiên hiện tại
// (11/2026) — giữ danh sách phiên sạch/đúng cho lần đếm "còn bao nhiêu chỗ trống" ở lượt đăng nhập kế
// tiếp (không bắt buộc cho tính ĐÚNG đắn vì sv đã chặn các phiên khác rồi, chỉ là dọn dẹp số liệu).
// currentJti rỗng (req.sessionJti null — token hiện tại ký từ TRƯỚC khi có tính năng này) -> bỏ qua,
// không đụng gì tới activeSessions.
function resetSessionsToCurrent(record, currentJti) {
  if (!currentJti) return record;
  const now = new Date().toISOString();
  return { ...record, activeSessions: [{ jti: currentJti, createdAt: now, lastSeenAt: now }] };
}

// Không bao giờ trả field mật khẩu/PIN (dù đã hash) hay dữ liệu khoá đăng nhập ra ngoài, dùng chung cho
// /login, /me và /change-pin — khớp đúng stripPasswords() ở routes/data.js (trước đây route này bỏ sót
// pinHash/failedLoginAttempts/lockedUntil, chỉ lọc pass/password). Thêm hasPin (boolean, KHÔNG phải hash
// thật) để client biết hiện đã có mã PIN hay chưa mà không cần thấy giá trị — dùng để quyết định hiện ô
// "Mã PIN hiện tại" khi đổi PIN (xem #pfCurrentPinWrap ở index.html).
// webauthnCredentials (publicKey/counter) và webauthnUserId cũng không cần lộ ra ngoài — thay bằng
// webauthnDeviceCount (chỉ 1 số) để client biết đã đăng ký vân tay hay chưa; danh sách chi tiết thiết
// bị (id/tên/ngày tạo, KHÔNG kèm publicKey/counter) lấy riêng qua GET /webauthn/credentials bên dưới.
// totpSecretEnc/totpBackupCodeHashes cũng không cần lộ ra ngoài (bí mật TOTP + hash mã khôi phục) —
// totpEnabled (boolean, đã có sẵn trong "safe" vì không bị destructure ra) đủ để client biết đã thiết
// lập xác thực 2 lớp hay chưa mà không cần thấy gì nhạy cảm.
function toSafeUser(user) {
  // activeSessions (11/2026, hỗ trợ N phiên đồng thời — xem lib/auth.js) — danh sách jti/thời điểm nội
  // bộ dùng để đối chiếu phiên còn sống, không có giá trị gì cho client hiển thị và KHÔNG BAO GIỜ được
  // phép quay ngược lại server qua route lưu "users" chung (đã ép lại ở prepareUsersForSave(), routes/
  // data.js — cùng khuôn pinHash/webauthnCredentials/sessionVersion).
  const { pass, password, pinHash, failedLoginAttempts, lockedUntil, webauthnCredentials, webauthnUserId, totpSecretEnc, totpBackupCodeHashes, activeSessions, ...safe } = user;
  // expandHrFullEditPerms() (12/2026, xem chú thích đầy đủ ở lib/auth.js) — ÁP DỤNG RIÊNG ở đây (ngoài
  // requireAuth()) vì các response đăng nhập/đổi mật khẩu/PIN ở file này gọi toSafeUser() TRỰC TIẾP trên
  // bản ghi vừa đọc từ DB, KHÔNG đi qua req.freshUser (requireAuth() chạy SAU khi đã có token, không áp
  // dụng được cho chính request đăng nhập tạo ra token đó) — thiếu bước này client sẽ nhận đúng cờ
  // hrProfileContractFullEdit=true nhưng KHÔNG thấy hrProfileEdit/hrContractManage=true ngay sau khi vừa
  // đăng nhập, phải đợi gọi GET /me (qua requireAuth()) mới đúng, gây giao diện ẩn/hiện nút Sửa sai lệch
  // trong khoảng thời gian đó.
  return { ...safe, perms: expandHrFullEditPerms(user.perms), hasPin: !!pinHash, webauthnDeviceCount: (webauthnCredentials || []).length, totpEnabled: !!user.totpEnabled };
}

// Cảnh báo 1 LẦN/tiến trình (không log lại mỗi lượt đăng nhập, tránh rác log) khi phát hiện dấu hiệu
// cookie phiên vừa cấp ở trên CÓ THỂ bị trình duyệt ÂM THẦM từ chối lưu lại: setAuthCookie() mặc định
// đặt cờ Secure (COOKIE_SECURE=true, bắt buộc chỉ gửi qua HTTPS — xem lib/auth.js), nhưng nếu request
// đăng nhập này lại tới qua HTTP thuần (req.secure=false, đã tôn trọng đúng cấu hình 'trust proxy' nếu
// deploy sau Nginx — xem mục 11 (Nginx)/mục 12 (TRUST_PROXY) ở server.js), trình duyệt sẽ không lưu
// cookie dù server trả về 200 "đăng nhập thành công" — người dùng tưởng đã vào được nhưng lần tải lại
// trang/thao tác kế tiếp lập tức bị coi như CHƯA đăng nhập, đúng triệu chứng "thao tác đang thoát phiên
// phải đăng nhập lại" khó hiểu đã gặp trong thực tế. Đây là nguyên nhân phổ biến nhất (xem cảnh báo cùng
// nội dung ở mục 6/11 HUONG_DAN_DEPLOY_UBUNTU.md) nên chủ động log ngay tại đây để admin thấy ngay trong
// `pm2 logs` thay vì phải tự suy đoán từ báo cáo mơ hồ của người dùng.
let warnedInsecureCookieOnce = false;
function warnIfCookieLikelyNotPersisted(req) {
  if (warnedInsecureCookieOnce) return;
  if (process.env.COOKIE_SECURE === 'false') return; // đã chủ động tắt Secure — không áp dụng
  if (req.secure) return; // đang qua HTTPS thật (hoặc Nginx + trust proxy đúng) — không có gì bất thường
  warnedInsecureCookieOnce = true;
  console.warn('⚠️  Đăng nhập vừa tới qua kết nối KHÔNG an toàn (http://) trong khi COOKIE_SECURE đang bắt buộc HTTPS (mặc định true) — trình duyệt sẽ ÂM THẦM KHÔNG lưu cookie phiên đăng nhập. Người dùng sẽ tưởng đăng nhập thành công nhưng bị coi như chưa đăng nhập ngay ở lần tải lại trang/thao tác tiếp theo. Xem mục 11 HUONG_DAN_DEPLOY_UBUNTU.md để bật HTTPS qua Nginx, hoặc tạm đặt COOKIE_SECURE=false trong .env nếu đang chạy thử trong LAN kín.');
}

// Chặn dò mật khẩu ồ ạt từ 1 nguồn (IP) — bổ sung cho khoá theo TÀI KHOẢN ở lib/loginAttempts.js (2
// lớp khác nhau: lớp này chặn 1 IP tấn công nhiều tài khoản, lớp kia chặn ai đó kiên trì dò 1 tài
// khoản cụ thể từ nhiều IP/chậm rãi). skipSuccessfulRequests: chỉ tính các lần đăng nhập THẤT BẠI vào
// giới hạn — nhiều người dùng chung 1 máy đăng nhập đúng liên tục không bị vạ lây.
// LƯU Ý (phát hiện qua load test 500 user đồng thời, tháng 8/2026): express-rate-limit tăng bộ đếm
// NGAY khi request tới, chỉ trừ lại (nhờ skipSuccessfulRequests) SAU KHI response hoàn tất — nên khi
// nhiều người dùng THẬT SỰ khác nhau (mật khẩu đúng, không phải tấn công) cùng đăng nhập gần như đồng
// thời từ CÙNG 1 địa chỉ IP (rất phổ biến: cả văn phòng ra Internet qua 1 NAT/proxy chung, ví dụ giờ
// 8h sáng), bộ đếm có thể vượt ngưỡng trước khi các lần đăng nhập trước đó kịp được trừ lại — và một
// khi đã vượt, MỌI lần đăng nhập tiếp theo từ IP đó bị chặn 429 trong suốt cả khung 15 phút, kể cả khi
// dùng đúng mật khẩu. Với ngưỡng cũ (20) điều này xảy ra chỉ với vài chục người dùng chung IP. Nâng lên
// đủ cao để chịu được cả công ty (nhiều trăm người) cùng IP đăng nhập dồn dập mà không tự khoá nhau —
// lớp chống dò mật khẩu THẬT SỰ vẫn là khoá theo tài khoản ở lib/loginAttempts.js (khoá sau 5 lần sai
// LIÊN TỤC, không phụ thuộc IP), ngưỡng ở đây chỉ cần đủ để chặn lũ quét/DoS thô, không cần thấp.
const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Chỉnh được qua .env (LOGIN_RATE_LIMIT_MAX) không cần sửa code — công ty đông người dùng chung 1 IP
  // hơn (nhiều chi nhánh cùng NAT, hoặc muốn siết chặt hơn) có thể tự đặt lại mà không cần deploy lại.
  limit: parseInt(process.env.LOGIN_RATE_LIMIT_MAX || '2000', 10),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: 'Bạn đã thử đăng nhập quá nhiều lần từ thiết bị này. Vui lòng thử lại sau ít phút.' }
});

// Giới hạn riêng cho 2 route ĐĂNG KÝ thiết bị vân tay/Face ID — trước đây 2 route này là 2 route
// auth-adjacent DUY NHẤT chỉ dựa vào giới hạn chung toàn /api (server.js), trong khi mọi route xác
// thực khác (login/verify-password/verify-pin/request-approval-otp/webauthn login+approval) đều có
// loginRateLimiter. register-options sinh challenge + GHI vào bản ghi user (webauthnUserId) còn
// register-verify chạy xác minh attestation tốn CPU, nên gọi dồn dập là một điểm bào tài nguyên rẻ
// tiền. Ngưỡng thấp hơn hẳn loginRateLimiter vì đây là thao tác hiếm (mỗi người vài lần trong đời
// tài khoản), không phải thao tác cả công ty làm cùng lúc mỗi sáng như đăng nhập.
const webauthnRegisterRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: parseInt(process.env.WEBAUTHN_REGISTER_RATE_LIMIT_MAX || '30', 10),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Bạn đã thử đăng ký thiết bị vân tay quá nhiều lần. Vui lòng thử lại sau ít phút.' }
});

router.post('/login', loginRateLimiter, async (req, res) => {
  const { username, password, captchaId, captchaAnswer } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Thiếu tên đăng nhập hoặc mật khẩu' });
  }

  // Chỉ áp dụng khi đã bật CAPTCHA_ENABLED=true (.env) — xem lib/captcha.js. Kiểm tra trước cả bước
  // tra tài khoản/khoá đăng nhập bên dưới vì đây là lớp chặn bot RẺ NHẤT (không tốn DB/bcrypt).
  if (isCaptchaEnabled()) {
    if (!(await verifyCaptcha(captchaId, captchaAnswer))) {
      logAuthFailure(req, { username, actionType: 'CAPTCHA_FAILED', description: 'Nhập sai/hết hạn mã xác nhận CAPTCHA lúc đăng nhập' });
      return res.status(400).json({ error: 'Mã xác nhận không đúng hoặc đã hết hạn, vui lòng thử lại.' });
    }
  }

  try {
    const users = (await getAppDataValue('users')) || [];
    // Đăng nhập KHÔNG phân biệt hoa/thường (10/2026, xác nhận người dùng: "cho phép user chữ hoa và chữ
    // thường như nhau") — findUserByUsernameCI() (lib/auth.js). canonicalUsername = ĐÚNG username đang
    // lưu trong CSDL (giữ nguyên hoa/thường lúc tạo tài khoản, có thể khác hẳn "username" người dùng vừa
    // gõ) — mọi thao tác ghi bên dưới (khoá tài khoản/tăng sessionVersion) PHẢI tra lại theo giá trị này,
    // không dùng lại biến "username" thô, để không bị lệch hoa/thường giữa 2 lượt tra cứu trong CÙNG
    // request (findIndex khớp CHÍNH XÁC theo chuỗi lưu trong CSDL).
    const user = findUserByUsernameCI(users, username);
    const canonicalUsername = user ? user.username : username;

    // Kiểm tra khoá tài khoản TRƯỚC KHI xác minh mật khẩu — tài khoản đã tự lộ diện qua chính hành vi
    // bị dò sai nhiều lần trước đó (không phải thông tin mới bị lộ thêm ở bước này), và không cần tốn
    // công so bcrypt cho 1 lượt thử chắc chắn bị từ chối.
    const remainingLockMinutes = user ? getLockoutRemainingMinutes(user) : null;
    if (remainingLockMinutes !== null) {
      logAuthFailure(req, {
        username, fullName: user.name, actionType: 'LOGIN_BLOCKED_LOCKED',
        description: `Thử đăng nhập khi tài khoản đang bị khoá tạm thời (còn ${remainingLockMinutes} phút)`
      });
      return res.status(429).json({ error: `Tài khoản tạm khóa do đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    const ok = user && await verifyPassword(password, user.pass || user.password);
    if (!ok) {
      if (user) {
        let justLocked = false;
        await withLockedAppDataValue('users', (collection) => {
          const list = Array.isArray(collection) ? collection : [];
          const idx = list.findIndex(u => u.username === canonicalUsername);
          if (idx !== -1) {
            recordFailedLogin(list[idx]);
            justLocked = !!list[idx].lockedUntil;
          }
          return list;
        });
        logAuthFailure(req, {
          username, fullName: user.name,
          actionType: justLocked ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          description: justLocked
            ? `Tài khoản bị khoá tạm thời ${LOCKOUT_MINUTES} phút do đăng nhập sai quá ${MAX_FAILED_ATTEMPTS} lần liên tiếp`
            : 'Đăng nhập sai mật khẩu'
        });
      } else {
        logAuthFailure(req, { username, actionType: 'LOGIN_FAILED', description: 'Đăng nhập sai tên đăng nhập hoặc mật khẩu' });
      }
      return res.status(401).json({ error: 'Tài khoản hoặc mật khẩu không chính xác' });
    }
    // Kiểm tra SAU khi đã xác minh đúng mật khẩu — tránh lộ thông tin "tài khoản này có tồn tại và bị
    // vô hiệu hóa" cho người không biết mật khẩu (trả đúng lỗi sai tài khoản/mật khẩu như bình thường).
    if (user.active === false) {
      return res.status(403).json({ error: 'Tài khoản đã bị vô hiệu hóa — vui lòng liên hệ quản trị viên' });
    }

    // Đăng nhập đúng -> xoá sạch lịch sử đăng nhập sai trước đó (nếu có), không cộng dồn về sau.
    if (user.failedLoginAttempts) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === canonicalUsername);
        if (idx !== -1) resetLoginAttempts(list[idx]);
        return list;
      });
    }

    // Admin ĐÃ bật TOTP -> CHƯA cấp cookie phiên ở đây — mật khẩu đúng chỉ là bước 1/2. Cấp "phiếu chờ
    // xác thực 2 lớp" ngắn hạn (lib/totp.js) rồi trả totpRequired để client hiện màn nhập mã 6 số/mã
    // khôi phục; phiên thật chỉ được cấp ở POST /verify-totp-login bên dưới sau khi qua bước 2. Nếu cấp
    // cookie ngay tại đây rồi mới chặn ở route nghiệp vụ (như mustChangePassword) thì 1 mật khẩu bị lộ
    // vẫn đủ để có phiên hoạt động trên mọi route CHƯA bị chặn — mất hết ý nghĩa "bắt buộc 2 yếu tố".
    // Admin CHƯA bật TOTP (lần đầu, hoặc vừa được cấp quyền admin) và tài khoản thường: đăng nhập bình
    // thường như trước — blockIfMustChangePassword (lib/auth.js) sẽ tự chặn admin chưa bật TOTP ở mọi
    // route nghiệp vụ ngay sau khi vào được, bắt thiết lập trước khi dùng tiếp.
    //
    // KHÔNG tăng sessionVersion ở NHÁNH này (chỉ mật khẩu đúng, chưa xong bước 2/2) — cố ý: nếu người
    // dùng gõ đúng mật khẩu rồi BỎ DỞ/gõ sai mã TOTP, phiên đang mở hợp lệ ở thiết bị khác không được
    // phép mất — chỉ đá phiên cũ khi phiên MỚI thật sự được cấp (xem bump ở POST /verify-totp-login).
    if (user.perms?.admin && user.totpEnabled) {
      await totp.issuePendingTotpLogin(user.username);
      return res.json({ totpRequired: true, username: user.username });
    }

    // Cấp phiên thật (mật khẩu là ĐỦ, không cần bước 2) -> tăng sessionVersion (10/2026, yêu cầu "1 tài
    // khoản chỉ 1 kết nối tại 1 thời điểm — đăng nhập mới đá phiên cũ"): tận dụng ĐÚNG cơ chế
    // sessionVersion có sẵn (trước đây chỉ tăng khi đổi mật khẩu/PIN/gỡ TOTP để vô hiệu hoá các phiên cũ,
    // xem lib/auth.js requireAuth() so payload.sv với DB) — giờ tăng ở MỌI lượt CẤP PHIÊN THÀNH CÔNG, không
    // chỉ lúc đổi mật khẩu. Token vừa ký bên dưới dùng ĐÚNG giá trị sv MỚI này (không phải `user` gốc đã
    // đọc trước đó ở đầu route) nên tự nó vẫn hợp lệ; mọi token khác đã ký trước đó (ở thiết bị/trình
    // duyệt khác) sẽ có sv CŨ, lập tức bị requireAuth() từ chối (401 "Mật khẩu/PIN vừa được thay đổi...")
    // ngay ở request kế tiếp của họ — không cần đợi hết hạn JWT (tối đa 8h, có thể lâu hơn do trượt hạn
    // theo hoạt động).
    // Có thể còn 1 phiên khác đang sống thật -> hỏi xác nhận trước khi đá (xem shouldConfirmKick() ở
    // trên) thay vì đá ngay không báo trước.
    if (shouldConfirmKick(user)) {
      await setEphemeralToken(kickConfirmKey(canonicalUsername), true, KICK_CONFIRM_TTL_MS);
      return res.json({ confirmKickRequired: true, username: canonicalUsername });
    }

    const { user: sessionUser, jti } = await grantSessionAfterLogin(canonicalUsername);
    const token = signToken(sessionUser, jti);
    setAuthCookie(res, token);
    warnIfCookieLikelyNotPersisted(req);
    res.json(toSafeUser(sessionUser));
  } catch (err) {
    console.error('POST /api/auth/login lỗi:', err.message);
    res.status(500).json({ error: 'Không thể đăng nhập, vui lòng thử lại' });
  }
});

// POST /api/auth/verify-totp-login — bước 2 của luồng đăng nhập cho admin đã bật TOTP (xem totpRequired
// ở /login trên). Chấp nhận HOẶC mã 6 số hiện tại (code) HOẶC 1 mã khôi phục (backupCode, dùng khi mất
// điện thoại) — không chấp nhận cả 2 cùng lúc, ưu tiên code nếu client lỡ gửi cả 2. Cùng bộ đếm khoá tài
// khoản (lib/loginAttempts.js) với /login — sai mã ở bước 2 cũng tính là 1 lần đăng nhập sai, cùng mục
// đích chống dò như mật khẩu (đã qua được mật khẩu không có nghĩa được thử mã TOTP vô hạn lần).
router.post('/verify-totp-login', loginRateLimiter, async (req, res) => {
  const { username, code, backupCode } = req.body || {};
  if (!username || (!code && !backupCode)) {
    return res.status(400).json({ error: 'Thiếu mã xác thực' });
  }

  try {
    const users = (await getAppDataValue('users')) || [];
    // Đăng nhập KHÔNG phân biệt hoa/thường (10/2026) — cùng lý do/cơ chế như POST /login (xem chú thích
    // đầy đủ ở đó). canonicalUsername dùng cho MỌI thao tác bên dưới (phiên chờ TOTP/ghi khoá tài khoản/
    // tăng sessionVersion) thay vì "username" thô từ body.
    const user = findUserByUsernameCI(users, username);
    const canonicalUsername = user ? user.username : username;
    if (!(await totp.hasPendingTotpLogin(canonicalUsername))) {
      return res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại' });
    }
    if (!user || !user.totpEnabled) {
      return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại' });
    }

    const remainingLockMinutes = getLockoutRemainingMinutes(user);
    if (remainingLockMinutes !== null) {
      // Ghi log audit khi bị chặn do khoá — khớp đúng /login và /webauthn/login-verify (đều ghi
      // LOGIN_BLOCKED_LOCKED khi chặn cùng lý do), trước đây bước 2 của luồng TOTP bỏ sót dòng log này.
      logAuthFailure(req, {
        username, fullName: user.name, actionType: 'LOGIN_BLOCKED_LOCKED',
        description: `Tài khoản tạm khóa, còn ${remainingLockMinutes} phút (chặn ở bước xác thực TOTP)`
      });
      return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    let ok = false;
    let usedBackupIndex = -1;
    if (code) {
      let secret = null;
      try { secret = decryptSecret(user.totpSecretEnc); } catch (err) { secret = null; }
      ok = totp.verifyCode(code, secret);
    } else {
      usedBackupIndex = await totp.verifyBackupCode(backupCode, user.totpBackupCodeHashes || []);
      ok = usedBackupIndex !== -1;
    }

    if (!ok) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === canonicalUsername);
        if (idx !== -1) recordFailedLogin(list[idx]);
        return list;
      });
      logAuthFailure(req, {
        username, fullName: user.name, actionType: 'LOGIN_FAILED',
        description: 'Sai mã xác thực 2 lớp (TOTP) khi đăng nhập'
      });
      return res.status(401).json({ error: code ? 'Mã xác thực không đúng' : 'Mã khôi phục không đúng hoặc đã được dùng' });
    }

    await totp.consumePendingTotpLogin(canonicalUsername);

    let updatedUser = user;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === canonicalUsername);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');
      updatedUser = { ...list[idx] };
      // Mã khôi phục dùng 1 lần — xoá khỏi danh sách ngay khi vừa dùng để không dùng lại được lần 2.
      if (usedBackupIndex !== -1) {
        const hashes = Array.isArray(updatedUser.totpBackupCodeHashes) ? [...updatedUser.totpBackupCodeHashes] : [];
        hashes.splice(usedBackupIndex, 1);
        updatedUser.totpBackupCodeHashes = hashes;
      }
      resetLoginAttempts(updatedUser);
      list[idx] = updatedUser;
      return list;
    });

    // Phiên THẬT được cấp ngay sau đây (đã qua đủ 2/2 bước) — cùng lý do/cơ chế đã áp dụng cho nhánh
    // đăng nhập không cần TOTP ở POST /login (xem chú thích đầy đủ ở shouldConfirmKick()/
    // grantSessionAfterLogin(), mục "1 tài khoản chỉ 1 kết nối tại 1 thời điểm", 10/2026, cập nhật
    // 11/2026 thêm bước xác nhận trước khi đá phiên cũ).
    if (shouldConfirmKick(updatedUser)) {
      await setEphemeralToken(kickConfirmKey(canonicalUsername), true, KICK_CONFIRM_TTL_MS);
      return res.json({ confirmKickRequired: true, username: canonicalUsername });
    }
    const { user: sessionUser, jti } = await grantSessionAfterLogin(canonicalUsername);
    const token = signToken(sessionUser, jti);
    setAuthCookie(res, token);
    warnIfCookieLikelyNotPersisted(req);
    res.json(toSafeUser(sessionUser));
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/verify-totp-login lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xác thực' });
  }
});

// POST /api/auth/confirm-kick-session — bước XÁC NHẬN cuối cùng sau khi 1 trong 3 nhánh cấp phiên trên
// trả confirmKickRequired:true (xem chú thích đầy đủ ở shouldConfirmKick() phía trên). CHỈ cần username
// (không cần gửi lại mật khẩu/mã TOTP/vân tay — đã xác thực đúng ở nhánh gốc ngay trước đó rồi; vân
// tay/mã khôi phục TOTP còn không thể "gửi lại" được vì đã bị dùng/xoá 1 lần). Phiếu chờ (ephemeralStore,
// TTL 2 phút) là thứ duy nhất xác minh "đã qua xác thực thật ở nhánh gốc" — không có phiếu hợp lệ thì từ
// chối thẳng, không suy luận gì thêm từ username.
router.post('/confirm-kick-session', loginRateLimiter, async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Thiếu tên đăng nhập' });
  try {
    const users = (await getAppDataValue('users')) || [];
    const user = findUserByUsernameCI(users, username);
    const canonicalUsername = user ? user.username : username;
    const ticket = await consumeEphemeralToken(kickConfirmKey(canonicalUsername));
    if (!ticket) {
      return res.status(401).json({ error: 'Yêu cầu xác nhận đã hết hạn, vui lòng đăng nhập lại' });
    }
    if (!user) return res.status(401).json({ error: 'Tài khoản không còn tồn tại' });
    if (user.active === false) {
      return res.status(403).json({ error: 'Tài khoản đã bị vô hiệu hóa — vui lòng liên hệ quản trị viên' });
    }
    const { user: sessionUser, jti } = await grantSessionAfterLogin(canonicalUsername);
    const token = signToken(sessionUser, jti);
    setAuthCookie(res, token);
    warnIfCookieLikelyNotPersisted(req);
    res.json(toSafeUser(sessionUser));
  } catch (err) {
    console.error('POST /api/auth/confirm-kick-session lỗi:', err.message);
    res.status(500).json({ error: 'Không thể đăng nhập' });
  }
});

// Trước đây logout CHỈ xoá cookie phía trình duyệt gọi request này — nếu token đã bị lộ (XSS, thiết bị
// dùng chung, cache/lịch sử proxy...), kẻ có token đó vẫn dùng được BÌNH THƯỜNG sau khi chủ tài khoản
// bấm "Đăng xuất" ở máy của họ, cho tới khi token tự hết hạn (tối đa 8h, có thể lâu hơn do trượt hạn
// theo hoạt động — xem lib/auth.js) — rà soát bảo mật trước golive (9/2026, mức Trung bình). Vá bằng
// CÙNG cơ chế sessionVersion đã dùng cho đổi mật khẩu/PIN/gỡ TOTP (lib/auth.js requireAuth() so payload.sv
// với DB): tăng sessionVersion của CHÍNH người vừa đăng xuất -> mọi token đã ký trước đó (kể cả token bị
// lộ ở nơi khác) đều hết hiệu lực ngay lập tức ở lượt request tiếp theo, KHÔNG chỉ token của trình duyệt
// đang gọi /logout này. Không dùng requireAuth làm middleware ở đây (route này PHẢI luôn xoá được cookie
// + trả về ok ngay cả khi token đã hết hạn/không hợp lệ/user không còn tồn tại — logout không được phép
// tự thất bại) — tự đọc + xác minh token MỘT CÁCH KHOAN DUNG (bỏ qua mọi lỗi) chỉ để suy ra username cần
// tăng sessionVersion.
router.post('/logout', async (req, res) => {
  try {
    const token = req.cookies && req.cookies[COOKIE_NAME];
    if (token) {
      let payload = null;
      try { payload = verifyToken(token); } catch (e) { /* token đã hết hạn/không hợp lệ — không có gì để vô hiệu hoá thêm */ }
      // Tab này đăng xuất cho người cũ nhưng cookie đã là của người khác (đăng nhập ở tab khác): không đụng tới.
      const wanted = req.body && req.body.username;
      if (wanted && payload && payload.sub && payload.sub !== wanted) return res.json({ ok: true, skipped: true });
      if (payload && payload.sub) {
        await withLockedAppDataValue('users', (collection) => {
          const list = Array.isArray(collection) ? collection : [];
          const idx = list.findIndex(u => u.username === payload.sub);
          if (idx === -1) return list;
          // ĐỔI (11/2026, hỗ trợ N phiên đồng thời): token CÓ jti (phiên ký từ bản vá này trở đi) -> chỉ
          // gỡ ĐÚNG phiên đang đăng xuất khỏi activeSessions — các phiên khác (thiết bị khác, nếu tài
          // khoản này được cấp maxConcurrentSessions > 1) KHÔNG bị ảnh hưởng, đúng ý "đăng xuất 1 máy
          // không đăng xuất hộ các máy khác". Token KHÔNG có jti (ký từ TRƯỚC khi có tính năng này, đang
          // trong giai đoạn chuyển tiếp ngay sau khi deploy) -> không có gì để gỡ theo từng phiên, dùng
          // lại CƠ CHẾ CŨ (tăng sessionVersion) để vẫn đá NGAY đúng ý "logout phải đá thật" — chấp nhận hệ
          // quả phụ hiếm gặp là có thể đá luôn các phiên MỚI khác đang mở của CÙNG người này nếu có, tự
          // hết sau vài giờ khi mọi phiên cũ tự làm mới/đăng nhập lại.
          // lastLoginAt: null — đăng xuất TỰ NGUYỆN nghĩa là không còn phiên nào cần lo đá nhầm nữa (ở
          // nhánh legacy không-jti), nên lượt đăng nhập KẾ TIẾP của tài khoản này không cần hỏi xác nhận
          // (shouldConfirmKick() ở trên) dù có đăng nhập lại ngay sau đó.
          const next = { ...list[idx], lastLoginAt: null };
          if (payload.jti) {
            const sessions = Array.isArray(next.activeSessions) ? next.activeSessions : [];
            next.activeSessions = sessions.filter(s => s.jti !== payload.jti);
          } else {
            next.sessionVersion = (next.sessionVersion || 0) + 1;
          }
          list[idx] = next;
          return list;
        });
      }
    }
  } catch (err) {
    // Không được để lỗi ở bước tăng sessionVersion chặn việc đăng xuất thật (xoá cookie) — chỉ log lại.
    console.error('POST /api/auth/logout: không tăng được sessionVersion:', err.message);
  }
  clearAuthCookie(res);
  res.json({ ok: true });
});

// GET /api/auth/me — khôi phục phiên khi tải lại trang (đã có cookie hợp lệ từ trước). requireAuth
// đã tự tra cứu + xác minh user hiện tại (kể cả active) và gắn sẵn vào req.freshUser.
router.get('/me', requireAuth, async (req, res) => {
  res.json(toSafeUser(req.freshUser));
});

// POST /api/auth/verify-password — xác thực LẠI mật khẩu của CHÍNH người đang đăng nhập, dùng cho
// lớp "xác thực trước khi phê duyệt" (approverAuthLevel = PASSWORD). Trước đây so sánh thẳng ở JS
// client (currentUser.pass) — không có giá trị bảo mật thật vì có thể sửa bằng DevTools.
// Cùng 2 lớp chống dò mật khẩu như /login: rate-limit theo IP (loginRateLimiter) + khoá theo TÀI
// KHOẢN sau nhiều lần sai (lib/loginAttempts.js) — trước đây route này bỏ sót cả 2 lớp, dù đây cũng
// là 1 chỗ cho phép thử mật khẩu lặp lại không giới hạn.
router.post('/verify-password', loginRateLimiter, requireAuth, async (req, res) => {
  const { password } = req.body || {};
  if (!password) return res.status(400).json({ error: 'Thiếu mật khẩu' });

  try {
    const username = req.freshUser.username;
    const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
    if (remainingLockMinutes !== null) {
      return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai mật khẩu quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    const ok = await verifyPassword(password, req.freshUser.pass || req.freshUser.password);
    if (!ok) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) recordFailedLogin(list[idx]);
        return list;
      });
      return res.json({ ok: false });
    }

    if (req.freshUser.failedLoginAttempts) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) resetLoginAttempts(list[idx]);
        return list;
      });
    }

    // Cấp phiếu xác thực phê duyệt ngắn hạn (5 phút) — routes/workflow.js đòi phiếu này trước khi
    // chấp nhận Duyệt cho tài khoản có approverAuthLevel=PASSWORD, xem lib/approvalAuth.js.
    await issueApprovalGrant(username);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/verify-password lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xác thực mật khẩu' });
  }
});

// POST /api/auth/verify-pin — xác thực mã PIN của CHÍNH người đang đăng nhập, dùng cho lớp "xác thực
// trước khi phê duyệt" (approverAuthLevel = PIN) — cùng khuôn /verify-password ở trên (rate-limit theo
// IP + khoá theo tài khoản sau nhiều lần sai, dùng CHUNG bộ đếm lockout với mật khẩu vì cùng mục đích
// chống dò). PIN chưa được admin đặt (pinHash rỗng) -> luôn từ chối, không rơi vào so sánh "undefined".
router.post('/verify-pin', loginRateLimiter, requireAuth, async (req, res) => {
  const { pin } = req.body || {};
  if (!pin) return res.status(400).json({ error: 'Thiếu mã PIN' });

  try {
    const username = req.freshUser.username;
    const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
    if (remainingLockMinutes !== null) {
      return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    const ok = !!req.freshUser.pinHash && await verifyPassword(pin, req.freshUser.pinHash);
    if (!ok) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) recordFailedLogin(list[idx]);
        return list;
      });
      return res.json({ ok: false });
    }

    if (req.freshUser.failedLoginAttempts) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) resetLoginAttempts(list[idx]);
        return list;
      });
    }

    // Cấp phiếu xác thực phê duyệt ngắn hạn — cùng cơ chế với /verify-password ở trên (approverAuthLevel=PIN).
    await issueApprovalGrant(username);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/verify-pin lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xác thực mã PIN' });
  }
});

// POST /api/auth/change-pin — người dùng TỰ đặt/đổi mã PIN phê duyệt của CHÍNH mình (perms.
// approverAuthLevel = 'PIN'). Khác PATCH /api/auth/me (đổi mật khẩu không cần xác nhận mật khẩu cũ, chỉ
// dựa vào phiên đăng nhập đang mở) — PIN là lớp xác thực THỨ HAI trước khi Duyệt, nên bắt buộc gõ đúng
// PIN hiện tại (nếu đã có) mới đổi được sang PIN mới, để không ai lợi dụng phiên trình duyệt đang mở sẵn
// (vd máy dùng chung) đổi PIN người khác mà không biết PIN cũ. Nếu CHƯA từng có PIN (hasPin=false, lần
// đầu thiết lập) thì bỏ qua bước xác nhận PIN cũ — không có gì để xác nhận. Cùng 2 lớp chống dò như
// /verify-pin: rate-limit theo IP + khoá theo tài khoản sau nhiều lần sai PIN hiện tại (dùng CHUNG bộ
// đếm lockout với /login, /verify-password, /verify-pin — cùng mục đích chống dò 1 tài khoản).
router.post('/change-pin', loginRateLimiter, requireAuth, async (req, res) => {
  const { currentPin, newPin } = req.body || {};
  if (!newPin) return res.status(400).json({ error: 'Thiếu mã PIN mới' });

  const pinError = validatePin(String(newPin));
  if (pinError) return res.status(400).json({ error: pinError });

  try {
    const username = req.freshUser.username;
    const hasPin = !!req.freshUser.pinHash;

    if (hasPin) {
      if (!currentPin) return res.status(400).json({ error: 'Vui lòng nhập mã PIN hiện tại' });

      const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
      if (remainingLockMinutes !== null) {
        return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
      }

      const ok = await verifyPassword(currentPin, req.freshUser.pinHash);
      if (!ok) {
        await withLockedAppDataValue('users', (collection) => {
          const list = Array.isArray(collection) ? collection : [];
          const idx = list.findIndex(u => u.username === username);
          if (idx !== -1) recordFailedLogin(list[idx]);
          return list;
        });
        return res.status(401).json({ error: 'Mã PIN hiện tại không chính xác' });
      }
    }

    const newPinHash = await hashPassword(String(newPin));
    let updated;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === username);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');
      updated = resetSessionsToCurrent({ ...list[idx], pinHash: newPinHash, sessionVersion: (list[idx].sessionVersion || 0) + 1 }, req.sessionJti);
      resetLoginAttempts(updated); // đổi PIN thành công (kể cả sau khi vừa gõ sai vài lần) -> xoá lịch sử sai
      list[idx] = updated;
      return list;
    });

    // Vô hiệu hóa mọi phiên JWT KHÁC đang mở của chính người này (xem lib/auth.js) — cấp ngay 1 token
    // mới khớp sessionVersion vừa tăng cho PHIÊN HIỆN TẠI, để không tự đăng xuất người vừa đổi PIN.
    setAuthCookie(res, signToken(updated, req.sessionJti));
    res.json(toSafeUser(updated));
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/change-pin lỗi:', err.message);
    res.status(500).json({ error: 'Không thể đổi mã PIN' });
  }
});

// PATCH /api/auth/me — người dùng tự sửa hồ sơ CỦA CHÍNH MÌNH (tên/email/SĐT/mật khẩu). Xác định
// user cần sửa từ req.user.username (lấy từ JWT đã ký), KHÔNG từ bất kỳ id/username nào client gửi
// trong body — nên không thể dùng route này để sửa hồ sơ người khác hay tự cấp quyền/đổi phòng ban
// (chỉ nhận đúng 4 field liệt kê dưới, bỏ qua mọi field khác kể cả nếu client cố gửi kèm perms/admin).
router.patch('/me', requireAuth, async (req, res) => {
  const { name, email, phone, password, currentPassword, dashboardHiddenCards, dashboardShortcuts, notifyEmailModules } = req.body || {};

  // Danh sách configModule hợp lệ cho notifyEmailModules bên dưới — dùng LẠI đúng key của
  // DB.approvalEmailConfig (defaults.js) thay vì tự liệt kê riêng, tránh lệch khi thêm module mới.
  const NOTIFY_EMAIL_MODULE_KEYS = Object.keys(DEFAULTS.approvalEmailConfig || {});

  try {
    // Đổi mật khẩu bắt buộc xác nhận đúng mật khẩu HIỆN TẠI trước — cùng lý do với /change-pin (đổi
    // PIN): tránh ai lợi dụng phiên trình duyệt đang mở sẵn (máy dùng chung/phiên bị chiếm) tự đặt mật
    // khẩu mới mà không cần biết mật khẩu cũ, rồi đăng xuất mọi phiên khác qua sessionVersion bên dưới —
    // chiếm trọn tài khoản trong khi chủ thật không hề bị lộ mật khẩu ban đầu. Người đang phải đổi mật
    // khẩu tạm lần đầu (mustChangePassword) vẫn còn nhớ đúng mật khẩu tạm vừa dùng để đăng nhập, NHƯNG
    // #mustChangePasswordModal (index.html) — lối thoát DUY NHẤT khỏi trạng thái này — chưa từng thu
    // thập/gửi currentPassword. Nếu vẫn đòi currentPassword ở đây thì tài khoản mustChangePassword bị
    // khoá cứng vĩnh viễn (chỉ còn nút Đăng Xuất) — nên bỏ qua yêu cầu này khi đang ở trạng thái đó.
    if (password && !req.freshUser.mustChangePassword) {
      if (!currentPassword) return res.status(400).json({ error: 'Vui lòng nhập mật khẩu hiện tại' });

      const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
      if (remainingLockMinutes !== null) {
        return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
      }

      // Khớp fallback "pass || password" mà /login và /verify-password đã dùng (tương thích bản ghi cũ
      // chưa kịp di trú qua migratePlaintextPasswords()) — trước đây chỉ đọc req.freshUser.pass, nên 1
      // bản ghi hiếm hoi chỉ còn field "password" (phục hồi backup giữa chừng, import thủ công...) vẫn
      // đăng nhập được nhưng PATCH /me đổi mật khẩu LUÔN báo sai dù nhập đúng, không có lối thoát.
      const ok = await verifyPassword(currentPassword, req.freshUser.pass || req.freshUser.password);
      if (!ok) {
        await withLockedAppDataValue('users', (collection) => {
          const list = Array.isArray(collection) ? collection : [];
          const idx = list.findIndex(u => u.username === req.user.username);
          if (idx !== -1) recordFailedLogin(list[idx]);
          return list;
        });
        return res.status(401).json({ error: 'Mật khẩu hiện tại không chính xác' });
      }
    }

    let updated;
    // withLockedAppDataValue (thay vì đọc/sửa/ghi rời rạc như trước) — khoá đúng dòng "users" trong
    // lúc đọc-sửa-ghi, tránh mất dữ liệu nếu có request khác (admin sửa quyền người khác, hoặc chính
    // người này tự sửa hồ sơ từ 2 tab) ghi đè "users" gần như đồng thời.
    await withLockedAppDataValue('users', async (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === req.user.username);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');

      updated = { ...list[idx] };
      if (typeof name === 'string') updated.name = name;
      // Email này còn là kênh nhận cảnh báo bảo mật quan trọng (bật/gỡ TOTP, mã OTP duyệt — xem
      // notifyTotpChange()/request-approval-otp bên dưới) — gõ sai định dạng âm thầm "tắt" kênh đó mà
      // không ai biết (gửi thất bại chỉ log phía server). Không bắt buộc phải có email, chỉ chặn khi
      // đã gõ nhưng sai định dạng.
      if (typeof email === 'string') {
        const trimmedEmail = email.trim();
        if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
          throw new HttpError(400, 'Địa chỉ email không đúng định dạng');
        }
        updated.email = trimmedEmail;
      }
      if (typeof phone === 'string') updated.phone = phone;
      // Danh sách key thẻ Dashboard người dùng đã tự ẩn (Đợt D — chuyển từ localStorage sang lưu
      // server để đồng bộ giữa các thiết bị). Chỉ là 1 mảng string tuỳ ý lưu riêng cho từng người, KHÔNG
      // cấp/ảnh hưởng quyền gì — không cần đối chiếu với danh sách key thật ở client.
      // AUDIT (rà soát chuyên sâu luồng nghiệp vụ): trước đây chỉ kiểm tra "là mảng string", KHÔNG giới
      // hạn số phần tử/độ dài từng chuỗi — khác mọi field mảng/chuỗi tương tự khác trong hệ thống (đều
      // có .slice() giới hạn, VD sanitizeSecondaryPositions() ở routes/data.js). 1 tài khoản có thể tự
      // gửi mảng hàng nghìn chuỗi dài để phình to bản ghi "users" (1 JSON blob DÙNG CHUNG cho toàn bộ
      // tài khoản trong AppData), làm chậm mọi lượt đọc/ghi collection này — số thẻ Dashboard thật hiện
      // có chưa tới 15, nên trần 30 phần tử/50 ký tự vẫn dư thừa an toàn cho mọi lựa chọn hợp lệ.
      if (Array.isArray(dashboardHiddenCards) && dashboardHiddenCards.every(k => typeof k === 'string')) {
        updated.dashboardHiddenCards = dashboardHiddenCards.slice(0, 30).map(k => k.slice(0, 50));
      }
      // Lối tắt trang chủ (v33.76): chỉ là khoá để tra lại trong menu của chính người đó, không cấp quyền gì.
      if (Array.isArray(dashboardShortcuts) && dashboardShortcuts.every(k => typeof k === 'string')) {
        updated.dashboardShortcuts = [...new Set(dashboardShortcuts.map(k => k.slice(0, 100)))].slice(0, 30);
      }
      // notifyEmailModules: tự bật/tắt NHẬN EMAIL "Cần phê duyệt" riêng của từng người (Hồ Sơ Cá Nhân >
      // "🔔 Thông Báo Email", 10/2026) — KHÔNG phải quyền, chỉ là tuỳ chọn cá nhân, nên không cần đối
      // chiếu quyền phê duyệt thật của người này (phương án "đơn giản" người dùng đã chọn: hiện đủ cả 12
      // phân hệ cho mọi người, ai không liên quan phân hệ nào thì tick/bỏ tick ở đó vô nghĩa, không hại
      // gì). Chỉ nhận object {configModule: boolean}, lọc đúng 12 khoá hợp lệ + ép kiểu boolean, bỏ qua
      // khoá lạ (không cho client tự bơm key tuỳ ý vào bản ghi "users"). Mặc định (field vắng mặt hoàn
      // toàn) coi như TẤT CẢ đều BẬT — xem notifyRecipientsByEmail() (public/js/core.js), chỉ khi lưu RÕ
      // RÀNG giá trị false mới bị chặn, giống hệt quy ước isApprovalEmailSuppressed() ở cấp admin.
      if (notifyEmailModules && typeof notifyEmailModules === 'object' && !Array.isArray(notifyEmailModules)) {
        const sanitized = {};
        NOTIFY_EMAIL_MODULE_KEYS.forEach(key => {
          if (typeof notifyEmailModules[key] === 'boolean') sanitized[key] = notifyEmailModules[key];
        });
        updated.notifyEmailModules = sanitized;
      }
      if (password) {
        const passwordError = validatePasswordStrength(password);
        if (passwordError) throw new HttpError(400, passwordError);
        updated.pass = await hashPassword(password);
        delete updated.password;
        // Tự đổi mật khẩu thành công (kể cả sau khi vừa gõ sai currentPassword vài lần) -> xoá lịch sử
        // sai + gỡ cờ bắt buộc đổi (nếu có) — đây chính là lối thoát duy nhất khỏi trạng thái
        // mustChangePassword (xem lib/auth.js blockIfMustChangePassword).
        resetLoginAttempts(updated);
        delete updated.mustChangePassword;
        // Vô hiệu hóa mọi phiên JWT KHÁC đang mở của chính người này (xem lib/auth.js signToken/
        // requireAuth) — mất mật khẩu/thiết bị cũ vẫn đăng nhập được vô thời hạn cho tới khi token hết
        // hạn (tối đa 8h, có thể lâu hơn do trượt hạn theo hoạt động) trước khi có sessionVersion này.
        updated.sessionVersion = (updated.sessionVersion || 0) + 1;
        updated = resetSessionsToCurrent(updated, req.sessionJti);
      }

      list[idx] = updated;
      return list;
    });

    // Cấp lại token mới khớp sessionVersion vừa tăng cho PHIÊN HIỆN TẠI (nếu có đổi mật khẩu) — để
    // không tự đăng xuất người vừa đổi mật khẩu của chính mình.
    if (password) setAuthCookie(res, signToken(updated, req.sessionJti));
    res.json(toSafeUser(updated));
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('PATCH /api/auth/me lỗi:', err.message);
    res.status(500).json({ error: 'Không thể cập nhật hồ sơ cá nhân' });
  }
});

// Cấu hình SMTP đọc từ DB.emailConfig — cùng nguồn với routes/email.js (admin cấu hình ở màn Quản trị,
// không tách hàm dùng chung vì routes/email.js không export helper này, xem comment ở đó).
async function getEmailConfig() {
  try {
    const pool = await getPool();
    const result = await pool.request()
      .input('k', sql.NVarChar(100), 'emailConfig')
      .query('SELECT DataValue FROM dbo.AppData WHERE DataKey = @k');
    if (result.recordset.length === 0) return {};
    return JSON.parse(result.recordset[0].DataValue) || {};
  } catch (err) {
    console.error('⛔ Không đọc được emailConfig, coi như mặc định (đang bật):', err.message);
    return {};
  }
}

// Gửi email báo thay đổi trạng thái TOTP (thiết lập mới/gỡ bỏ, kể cả admin gỡ hộ người khác) — mitigation
// cho tình huống mật khẩu bị lộ: nếu có ai đó (biết mật khẩu) âm thầm thiết lập lại TOTP bằng thiết bị
// của họ, chủ tài khoản thật vẫn nhận được cảnh báo qua email dù không còn đăng nhập được để tự phát
// hiện qua giao diện. Cùng khuôn getEmailConfig()/sendMail() đã dùng ở request-approval-otp bên dưới.
// Best-effort — lỗi gửi email KHÔNG được phép làm hỏng phản hồi thao tác TOTP thật (luôn gọi kèm .catch
// ở nơi gọi), và bỏ qua im lặng nếu tài khoản chưa có email hoặc email đang tắt qua cấu hình admin.
async function notifyTotpChange(user, message) {
  if (!user.email) return;
  const emailConfig = await getEmailConfig();
  if (emailConfig.enabled === false) return;
  let smtpUser = null, smtpPass = null;
  if (emailConfig.smtpAuthEnabled && emailConfig.smtpUser && emailConfig.smtpPassEnc) {
    try {
      smtpUser = emailConfig.smtpUser;
      smtpPass = decryptSecret(emailConfig.smtpPassEnc);
    } catch (err) {
      console.error('⛔ Không giải mã được mật khẩu SMTP đã lưu, dùng đường lùi .env nếu có:', err.message);
    }
  }
  await sendMail({
    to: [user.email],
    subject: '[VPDT] Thông báo thay đổi xác thực 2 lớp (TOTP)',
    text: message,
    host: emailConfig.smtpHost, port: emailConfig.smtpPort, encryption: resolveEncryption(emailConfig),
    user: smtpUser, pass: smtpPass,
    from: emailConfig.senderEmail,
    graph: resolveGraphOption(emailConfig),
    ews: resolveEwsOption(emailConfig)
  });
}

// POST /api/auth/request-approval-otp — sinh mã OTP 6 số MỚI ở SERVER (không phải JS trình duyệt như
// trước) và gửi qua email thật của CHÍNH người đang cần xác thực (approverAuthLevel=OTP_EMAIL), dùng
// chung rate-limit chống dò với /verify-password|/verify-pin.
router.post('/request-approval-otp', loginRateLimiter, requireAuth, async (req, res) => {
  try {
    if (!req.freshUser.email) {
      return res.status(400).json({ error: 'Tài khoản chưa có email, không thể gửi mã OTP' });
    }
    const code = await issueApprovalOtp(req.freshUser.username);
    const emailConfig = await getEmailConfig();
    if (emailConfig.enabled === false) {
      return res.json({ ok: true, simulated: true });
    }
    // Tài khoản/mật khẩu SMTP: ưu tiên DB.emailConfig (đã mã hoá, xem lib/emailCrypto.js), rơi về
    // .env nếu chưa cấu hình qua web — khớp đúng routes/email.js/jobs/contractExpiryReminder.js.
    let smtpUser = null, smtpPass = null;
    if (emailConfig.smtpAuthEnabled && emailConfig.smtpUser && emailConfig.smtpPassEnc) {
      try {
        smtpUser = emailConfig.smtpUser;
        smtpPass = decryptSecret(emailConfig.smtpPassEnc);
      } catch (err) {
        console.error('⛔ Không giải mã được mật khẩu SMTP đã lưu, dùng đường lùi .env nếu có:', err.message);
      }
    }
    await sendMail({
      to: [req.freshUser.email],
      subject: '[VPDT] Mã xác thực phê duyệt',
      text: `Mã OTP của bạn: ${code} (chỉ dùng 1 lần cho lượt duyệt này, hết hạn sau 5 phút)`,
      host: emailConfig.smtpHost, port: emailConfig.smtpPort, encryption: resolveEncryption(emailConfig),
      user: smtpUser, pass: smtpPass,
      from: emailConfig.senderEmail,
      graph: resolveGraphOption(emailConfig),
      ews: resolveEwsOption(emailConfig)
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/request-approval-otp lỗi:', err.message);
    res.status(500).json({ error: 'Không thể gửi mã OTP' });
  }
});

// POST /api/auth/verify-approval-otp — xác thực mã OTP đã gửi ở trên, cấp phiếu Duyệt nếu đúng (xem
// lib/approvalAuth.js verifyApprovalOtp() — đã tự cấp phiếu bên trong khi khớp mã). Trước đây là điểm
// DUY NHẤT trong 4 điểm xác thực lại (login, /verify-password, /verify-pin, ở đây) KHÔNG dùng chung bộ
// đếm khoá tài khoản (lib/loginAttempts.js) — mã OTP chỉ có 6 chữ số (1 triệu khả năng, hết hạn sau 5
// phút, xem lib/approvalAuth.js), chỉ dựa vào loginRateLimiter (giới hạn theo IP) thì 1 kẻ tấn công có
// thể đổi IP/dùng nhiều thiết bị để dò thẳng account đang cần OTP mà không bị khoá tài khoản như 3 điểm
// xác thực còn lại.
router.post('/verify-approval-otp', loginRateLimiter, requireAuth, async (req, res) => {
  const { code } = req.body || {};
  if (!code) return res.status(400).json({ error: 'Thiếu mã OTP' });

  try {
    const username = req.freshUser.username;
    const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
    if (remainingLockMinutes !== null) {
      return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    const ok = await verifyApprovalOtp(username, code);
    if (!ok) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) recordFailedLogin(list[idx]);
        return list;
      });
      return res.json({ ok: false });
    }

    if (req.freshUser.failedLoginAttempts) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) resetLoginAttempts(list[idx]);
        return list;
      });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/verify-approval-otp lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xác thực mã OTP' });
  }
});

// ==========================================
// XÁC THỰC 2 LỚP (TOTP) BẮT BUỘC CHO ADMIN — xem lib/totp.js. 3 nhóm route: (1) tự thiết lập [requireAuth
// — CHỈ làm được từ phiên đã đăng nhập mật khẩu (và đã qua TOTP cũ nếu có) trước đó]; (2) tự gỡ [requireAuth,
// đòi xác nhận lại mật khẩu]; (3) admin xem trạng thái/gỡ HỘ người khác (khắc phục mất điện thoại — cùng
// khuôn webauthn/credentials/:username bên dưới). KHÔNG có route "tắt vĩnh viễn" cho admin — gỡ chỉ là
// bước "thiết lập lại", blockIfMustChangePassword (lib/auth.js) sẽ chặn ngay lại cho tới khi thiết lập
// xong (đúng ý "bắt buộc", không có ngoại lệ).
// ==========================================

// POST /api/auth/totp/setup-options — Bước 1 tự thiết lập TOTP của CHÍNH người đang đăng nhập. Sinh 1 bí
// mật MỚI, CHƯA lưu vào bản ghi user (chỉ lưu thật ở /setup-verify sau khi xác minh đúng 1 mã) — giữ
// tạm trong bộ nhớ (lib/totp.js pendingSetups). Trả kèm cả QR (ảnh, quét bằng thiết bị KHÁC) lẫn URI
// otpauth:// dạng text (nhập tay vào app Authenticator qua "Thiết lập thủ công", hoặc bấm mở trực tiếp
// nếu app đã cài sẵn CÙNG thiết bị đang xem màn hình này) — không phụ thuộc duy nhất vào việc quét ảnh.
router.post('/totp/setup-options', requireAuth, async (req, res) => {
  try {
    const secret = totp.generateSecret();
    await totp.issuePendingTotpSetup(req.freshUser.username, secret);
    const otpauthUri = totp.buildOtpauthUri(req.freshUser.username, secret);
    const qrDataUrl = await QRCode.toDataURL(otpauthUri);
    res.json({ secret, otpauthUri, qrDataUrl });
  } catch (err) {
    console.error('POST /api/auth/totp/setup-options lỗi:', err.message);
    res.status(500).json({ error: 'Không thể khởi tạo thiết lập xác thực 2 lớp' });
  }
});

// POST /api/auth/totp/setup-verify — Bước 2, xác minh đúng 1 mã hiện tại từ app Authenticator rồi mới
// LƯU THẬT bí mật (mã hoá bằng lib/emailCrypto.js) + bật totpEnabled + sinh 10 mã khôi phục (hiển thị
// DUY NHẤT 1 LẦN trong response này, không thể xem lại — client PHẢI bắt người dùng xác nhận đã lưu
// trước khi đóng màn). KHÔNG tăng sessionVersion (khác lúc GỠ TOTP bên dưới) — khớp đúng tiền lệ đăng ký
// thiết bị vân tay mới (webauthn/register-verify) cũng không tăng: THÊM 1 lớp bảo vệ không phải sự kiện
// cần đăng xuất các phiên khác, chỉ GỠ (thu hồi lòng tin) mới cần.
router.post('/totp/setup-verify', loginRateLimiter, requireAuth, async (req, res) => {
  const { code } = req.body || {};
  if (!code) return res.status(400).json({ error: 'Thiếu mã xác thực' });

  try {
    const username = req.freshUser.username;
    const secret = await totp.getPendingTotpSetupSecret(username);
    if (!secret) {
      return res.status(400).json({ error: 'Phiên thiết lập đã hết hạn, vui lòng lấy mã QR mới' });
    }

    const ok = totp.verifyCode(code, secret);
    if (!ok) return res.json({ ok: false });

    const backupCodes = totp.generateBackupCodes();
    const backupHashes = await totp.hashBackupCodes(backupCodes);
    const totpSecretEnc = encryptSecret(secret);

    let updated;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === username);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');
      updated = { ...list[idx], totpEnabled: true, totpSecretEnc, totpBackupCodeHashes: backupHashes };
      list[idx] = updated;
      return list;
    });

    await totp.consumePendingTotpSetup(username);
    notifyTotpChange(updated, `Bạn (${updated.name || username}) vừa thiết lập xác thực 2 lớp (TOTP) cho tài khoản của mình trên hệ thống VPDT. Nếu không phải bạn thực hiện, vui lòng liên hệ ngay quản trị viên.`).catch(e => console.error('Lỗi gửi email báo thiết lập TOTP:', e.message));

    res.json({ ok: true, backupCodes });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/totp/setup-verify lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xác thực mã' });
  }
});

// POST /api/auth/totp/reveal-secret — hiện LẠI mã QR/mã thủ công của bí mật TOTP HIỆN TẠI (đã bật từ
// trước), để thêm 1 thiết bị Authenticator KHÁC mà KHÔNG cần gỡ rồi thiết lập lại từ đầu. Khác hẳn
// /setup-options (luôn sinh bí mật MỚI, dùng khi CHƯA bật hoặc muốn đổi hẳn sang bí mật khác) — route
// này lấy đúng bí mật ĐANG DÙNG (giải mã totpSecretEnc), nên quét/nhập mã QR này trên máy thứ 2 không
// làm mất hiệu lực máy thứ nhất (TOTP vốn là 1 bí mật dùng chung — nhiều app cùng giữ đúng 1 bí mật đó
// đều sinh ra cùng 1 dãy mã hợp lệ ở mỗi thời điểm, không có khái niệm "thiết bị chính/phụ"). Bắt buộc
// xác nhận đúng mật khẩu hiện tại (cùng lý do DELETE /totp bên dưới — tránh ai đó lợi dụng phiên trình
// duyệt đang mở sẵn tự lấy bí mật TOTP của người khác) và gửi email báo mỗi lần gọi, vì đây là hành động
// lộ ra 1 bí mật còn hiệu lực — người thật sự chủ tài khoản cần biết ngay nếu không phải họ vừa làm
// việc này. KHÔNG tăng sessionVersion (giống /setup-verify — đây là hành động "thêm", không phải "thu
// hồi lòng tin").
router.post('/totp/reveal-secret', loginRateLimiter, requireAuth, async (req, res) => {
  const { password } = req.body || {};
  if (!password) return res.status(400).json({ error: 'Vui lòng nhập mật khẩu hiện tại để xác nhận' });

  try {
    const username = req.freshUser.username;
    if (!req.freshUser.totpEnabled || !req.freshUser.totpSecretEnc) {
      return res.status(400).json({ error: 'Tài khoản chưa thiết lập xác thực 2 lớp' });
    }

    const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
    if (remainingLockMinutes !== null) {
      return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    const ok = await verifyPassword(password, req.freshUser.pass || req.freshUser.password);
    if (!ok) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) recordFailedLogin(list[idx]);
        return list;
      });
      return res.status(401).json({ error: 'Mật khẩu không chính xác' });
    }

    if (req.freshUser.failedLoginAttempts) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) resetLoginAttempts(list[idx]);
        return list;
      });
    }

    const secret = decryptSecret(req.freshUser.totpSecretEnc);
    const otpauthUri = totp.buildOtpauthUri(username, secret);
    const qrDataUrl = await QRCode.toDataURL(otpauthUri);

    notifyTotpChange(req.freshUser, `Bạn (${req.freshUser.name || username}) vừa xem lại mã QR xác thực 2 lớp (TOTP) hiện tại của tài khoản của mình trên hệ thống VPDT (để thêm thiết bị Authenticator khác). Nếu không phải bạn thực hiện, vui lòng đổi mật khẩu và liên hệ ngay quản trị viên.`).catch(e => console.error('Lỗi gửi email báo xem lại mã QR TOTP:', e.message));

    res.json({ secret, otpauthUri, qrDataUrl });
  } catch (err) {
    console.error('POST /api/auth/totp/reveal-secret lỗi:', err.message);
    res.status(500).json({ error: 'Không thể hiện lại mã QR' });
  }
});

// DELETE /api/auth/totp — người dùng TỰ gỡ TOTP của CHÍNH mình (đổi điện thoại, muốn thiết lập lại...).
// Bắt buộc xác nhận đúng mật khẩu hiện tại — cùng lý do currentPassword ở PATCH /me/change-pin (tránh ai
// đó lợi dụng phiên trình duyệt đang mở sẵn tự gỡ TOTP mà không biết mật khẩu). Tăng sessionVersion (thu
// hồi lòng tin — khớp đúng khuôn DELETE /webauthn/credentials/:id) rồi cấp lại token mới khớp cho PHIÊN
// HIỆN TẠI. Với admin: gỡ xong sẽ LẬP TỨC bị blockIfMustChangePassword (lib/auth.js) chặn lại toàn bộ
// API nghiệp vụ ở request kế tiếp cho tới khi thiết lập lại — gỡ chỉ là "thiết lập lại", không phải "tắt
// vĩnh viễn" (đúng yêu cầu bắt buộc, không có ngoại lệ).
router.delete('/totp', loginRateLimiter, requireAuth, async (req, res) => {
  const { password } = req.body || {};
  if (!password) return res.status(400).json({ error: 'Vui lòng nhập mật khẩu hiện tại để xác nhận' });

  try {
    const username = req.freshUser.username;
    const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
    if (remainingLockMinutes !== null) {
      return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    const ok = await verifyPassword(password, req.freshUser.pass || req.freshUser.password);
    if (!ok) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) recordFailedLogin(list[idx]);
        return list;
      });
      return res.status(401).json({ error: 'Mật khẩu không chính xác' });
    }

    let updated;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === username);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');
      updated = { ...list[idx] };
      delete updated.totpEnabled;
      delete updated.totpSecretEnc;
      delete updated.totpBackupCodeHashes;
      resetLoginAttempts(updated);
      updated.sessionVersion = (updated.sessionVersion || 0) + 1;
      updated = resetSessionsToCurrent(updated, req.sessionJti);
      list[idx] = updated;
      return list;
    });

    setAuthCookie(res, signToken(updated, req.sessionJti));
    notifyTotpChange(updated, `Xác thực 2 lớp (TOTP) trên tài khoản của bạn (${username}) VỪA BỊ GỠ BỎ trên hệ thống VPDT. Nếu không phải bạn thực hiện, vui lòng liên hệ ngay quản trị viên.`).catch(e => console.error('Lỗi gửi email báo gỡ TOTP:', e.message));
    res.json(toSafeUser(updated));
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('DELETE /api/auth/totp lỗi:', err.message);
    res.status(500).json({ error: 'Không thể gỡ xác thực 2 lớp' });
  }
});

// GET /api/auth/totp/status/:username — admin xem trạng thái TOTP của NGƯỜI KHÁC (mất thiết bị, không tự
// đăng nhập được để tự xem) — chỉ trả đúng 1 boolean, không có gì nhạy cảm để cần lọc thêm.
router.get('/totp/status/:username', requireAuth, (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới có quyền xem trạng thái xác thực 2 lớp của người khác' });
  }
  const target = (req.allUsers || []).find(u => u.username === req.params.username);
  if (!target) return res.status(404).json({ error: 'Không tìm thấy tài khoản' });
  res.json({ totpEnabled: !!target.totpEnabled });
});

// DELETE /api/auth/totp/:username — admin gỡ HỘ TOTP của NGƯỜI KHÁC — khắc phục tình huống mất điện
// thoại (thiết bị cài Authenticator) mà chính chủ không còn cách nào tự đăng nhập lại để tự gỡ. Khác
// DELETE /totp ở trên (gỡ hộ CHÍNH MÌNH, cấp lại cookie cho phiên đang gọi) — route này tăng
// sessionVersion của NGƯỜI ĐÓ (không phải của admin đang gọi) để mọi phiên cũ của họ mất hiệu lực ngay,
// và KHÔNG đụng gì tới cookie/phiên của admin đang thao tác. Người bị gỡ sẽ đăng nhập lại bình thường
// (không cần TOTP nữa cho tới khi thiết lập lại) rồi bị blockIfMustChangePassword bắt thiết lập lại NGAY
// — không có khoảng trống nào để đăng nhập mà bỏ qua luôn 2 lớp.
router.delete('/totp/:username', requireAuth, async (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới có quyền gỡ xác thực 2 lớp của người khác' });
  }
  try {
    let updated;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === req.params.username);
      if (idx === -1) throw new HttpError(404, 'Không tìm thấy tài khoản');
      updated = { ...list[idx] };
      delete updated.totpEnabled;
      delete updated.totpSecretEnc;
      delete updated.totpBackupCodeHashes;
      updated.sessionVersion = (updated.sessionVersion || 0) + 1;
      list[idx] = updated;
      return list;
    });
    notifyTotpChange(updated, `Xác thực 2 lớp (TOTP) trên tài khoản của bạn (${req.params.username}) VỪA BỊ QUẢN TRỊ VIÊN (${req.freshUser.username}) GỠ BỎ để hỗ trợ khắc phục mất thiết bị trên hệ thống VPDT. Vui lòng thiết lập lại ngay ở lần đăng nhập tiếp theo.`).catch(e => console.error('Lỗi gửi email báo admin gỡ TOTP hộ:', e.message));
    // usersVersion (11/2026, LỖI ĐÃ VÁ "409 giả sau khi gỡ TOTP/mở khoá hộ") — route này ghi vào
    // collection "users" nên tự làm lệch version phía client (DB._versions.users) nếu không báo lại
    // ngay, khiến lượt Lưu KẾ TIẾP ở form Sửa Người Dùng (cho BẤT KỲ user nào, không chỉ người vừa gỡ)
    // bị 409 giả — xem chú thích đầy đủ tại resetAdminLoginLockout() (core-devicesecurity.js).
    const { version: usersVersion } = await getAppDataValueWithVersion('users');
    res.json({ ok: true, usersVersion });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('DELETE /api/auth/totp/:username lỗi:', err.message);
    res.status(500).json({ error: 'Không thể gỡ xác thực 2 lớp' });
  }
});

// ==========================================
// ADMIN MỞ KHOÁ KHẨN CẤP — "khoá tạm đăng nhập sai" (failedLoginAttempts/lockedUntil,
// lib/loginAttempts.js) KHÁC HẲN "khoá tài khoản" (user.active=false, toggleUserActive() ở
// module-admin-userstaging.js) — khoá này tự động sinh ra sau MAX_FAILED_ATTEMPTS lần đăng nhập SAI
// LIÊN TIẾP, tự hết hạn sau LOCKOUT_MINUTES phút (5 phút, lib/loginAttempts.js), KHÔNG có công tắc
// bật/tắt nào ở màn Sửa Người Dùng để admin chủ động bật/tắt như "Khoá Tài Khoản". Theo phản hồi người
// dùng (11/2026, "nút khóa đang không khóa" — thực ra KHÔNG có lỗi, chỉ là 2 cơ chế khác nhau hoàn toàn
// và trước đây KHÔNG có cách nào admin can thiệp được khoá tạm này ngoài việc đợi hết giờ): thêm route
// khẩn cấp cho admin GỠ NGAY khoá tạm của 1 tài khoản cụ thể, không cần đợi hết giờ.
//
// GET /login-lockout/status/:username trả về RIÊNG trạng thái của 1 username named cụ thể (không phải
// GET /api/data trả nguyên mảng users — failedLoginAttempts/lockedUntil bị stripPasswords() lọc khỏi MỌI
// response đó CÓ CHỦ Ý, vì response đó đi tới MỌI người đã đăng nhập chứ không riêng admin, xem chú
// thích tại stripPasswords() ở routes/data.js — lộ trạng thái "ai đang bị khoá/bị dò mật khẩu" cho đồng
// nghiệp là rò rỉ thông tin không cần thiết). Route RIÊNG, admin-only, chỉ trả đúng 1 username được hỏi.
router.get('/login-lockout/status/:username', requireAuth, async (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới xem được trạng thái khoá đăng nhập của người khác' });
  }
  try {
    const users = (await getAppDataValue('users')) || [];
    const target = users.find(u => u.username === req.params.username);
    if (!target) return res.status(404).json({ error: 'Không tìm thấy tài khoản' });
    const remainingMinutes = getLockoutRemainingMinutes(target);
    res.json({ locked: remainingMinutes !== null, remainingMinutes, failedLoginAttempts: target.failedLoginAttempts || 0 });
  } catch (err) {
    console.error('GET /api/auth/login-lockout/status/:username lỗi:', err.message);
    res.status(500).json({ error: 'Không thể tải trạng thái khoá đăng nhập' });
  }
});

// POST /login-lockout/reset/:username — xoá sạch failedLoginAttempts/lockedUntil ngay lập tức (cùng
// đúng resetLoginAttempts() mà đăng nhập ĐÚNG mật khẩu vẫn gọi — không phải logic riêng/mới nào khác).
// An toàn khi gọi trên tài khoản KHÔNG hề bị khoá (no-op êm, trả wasLocked=false) — admin không cần tự
// kiểm tra trạng thái trước, bấm thẳng nút khẩn cấp là xong.
router.post('/login-lockout/reset/:username', requireAuth, async (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới có quyền mở khoá đăng nhập của người khác' });
  }
  try {
    let wasLocked = false;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === req.params.username);
      if (idx === -1) throw new HttpError(404, 'Không tìm thấy tài khoản');
      wasLocked = getLockoutRemainingMinutes(list[idx]) !== null;
      const updated = { ...list[idx] };
      resetLoginAttempts(updated);
      list[idx] = updated;
      return list;
    });
    // usersVersion (11/2026, LỖI ĐÃ VÁ — xem chú thích đầy đủ tại resetAdminLoginLockout() ở
    // core-devicesecurity.js): route này LUÔN ghi vào "users" (kể cả no-op trên tài khoản vốn không bị
    // khoá), tự làm lệch version phía client nếu không báo lại ngay -> lượt Lưu kế tiếp ở form Sửa Người
    // Dùng (cho bất kỳ user nào) bị chặn nhầm "vừa bị thay đổi ở nơi khác".
    const { version: usersVersion } = await getAppDataValueWithVersion('users');
    res.json({ ok: true, wasLocked, usersVersion });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/login-lockout/reset/:username lỗi:', err.message);
    res.status(500).json({ error: 'Không thể mở khoá đăng nhập' });
  }
});

// ==========================================
// ĐĂNG NHẬP / XÁC THỰC LẠI KHI DUYỆT BẰNG VÂN TAY, FACE ID (WebAuthn/FIDO2) — xem lib/webauthn.js.
// 4 nhóm route: (1) đăng ký thiết bị mới [requireAuth — chỉ làm được từ phiên đã đăng nhập mật khẩu
// trước đó] + liệt kê/gỡ thiết bị; (2) đăng nhập bằng vân tay [public, thay /login]; (3) xác thực lại
// khi Duyệt bằng vân tay [requireAuth, mức WEBAUTHN mới trong approverAuthLevel — song song
// PASSWORD/OTP_EMAIL/PIN đã có, cùng cấp "phiếu Duyệt" qua issueApprovalGrant()].
// ==========================================

// POST /api/auth/webauthn/register-options — Bước 1 đăng ký thiết bị mới của CHÍNH người đang đăng
// nhập. Lần đầu đăng ký thiết bị nào đó, sinh sẵn webauthnUserId dùng chung cho MỌI thiết bị của tài
// khoản này về sau (không sinh lại mỗi lần).
router.post('/webauthn/register-options', webauthnRegisterRateLimiter, requireAuth, async (req, res) => {
  try {
    const { options, webauthnUserId } = await webauthn.buildRegistrationOptions(req, req.freshUser);
    if (webauthnUserId !== req.freshUser.webauthnUserId) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === req.freshUser.username);
        if (idx !== -1) list[idx] = { ...list[idx], webauthnUserId };
        return list;
      });
    }
    res.json(options);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/webauthn/register-options lỗi:', err.message);
    res.status(500).json({ error: 'Không thể khởi tạo đăng ký vân tay' });
  }
});

// POST /api/auth/webauthn/register-verify — Bước 2, xác minh attestation trình duyệt gửi lên rồi lưu
// credential mới vào user.webauthnCredentials. deviceLabel: tên gợi nhớ người dùng tự đặt (không bắt
// buộc), hiển thị lại ở màn quản lý thiết bị.
router.post('/webauthn/register-verify', webauthnRegisterRateLimiter, requireAuth, async (req, res) => {
  const { response, deviceLabel } = req.body || {};
  if (!response) return res.status(400).json({ error: 'Thiếu dữ liệu xác minh từ trình duyệt' });

  try {
    const credential = await webauthn.verifyRegistration(req, req.freshUser, response);
    credential.deviceLabel = String(deviceLabel || '').trim().slice(0, 100) || 'Thiết bị chưa đặt tên';

    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === req.freshUser.username);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');
      const existing = Array.isArray(list[idx].webauthnCredentials) ? list[idx].webauthnCredentials : [];
      list[idx] = { ...list[idx], webauthnCredentials: [...existing, credential] };
      return list;
    });

    res.json({ ok: true, credential: { id: credential.id, deviceLabel: credential.deviceLabel, createdAt: credential.createdAt } });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/webauthn/register-verify lỗi:', err.message);
    res.status(500).json({ error: 'Không thể đăng ký thiết bị vân tay' });
  }
});

// GET /api/auth/webauthn/credentials — liệt kê thiết bị vân tay CỦA CHÍNH mình (Hồ Sơ Cá Nhân). Chỉ
// trả id/tên/ngày tạo — KHÔNG trả publicKey/counter (không cần thiết cho client, tránh lộ thừa).
router.get('/webauthn/credentials', requireAuth, (req, res) => {
  const list = (req.freshUser.webauthnCredentials || []).map(c => ({ id: c.id, deviceLabel: c.deviceLabel, createdAt: c.createdAt }));
  res.json(list);
});

// DELETE /api/auth/webauthn/credentials/:id — gỡ 1 thiết bị vân tay CỦA CHÍNH mình.
//
// Gỡ thiết bị = "thiết bị này không còn được tin nữa" (điện thoại bị mất/máy cũ thanh lý). Trước đây chỉ
// xoá credential khỏi bản ghi user: đăng nhập LẦN SAU bằng thiết bị đó bị chặn, nhưng MỌI PHIÊN đang mở
// sẵn từ chính thiết bị đó vẫn chạy tiếp bình thường tới khi token hết hạn — tức là kẻ đang cầm máy vẫn
// thao tác được sau khi chủ tài khoản tưởng đã "cắt" xong. Tăng sessionVersion đúng như khi đổi mật
// khẩu/PIN (xem lib/auth.js signToken/requireAuth) để mọi token cũ mất hiệu lực NGAY, rồi cấp lại token
// mới cho PHIÊN HIỆN TẠI để không tự đăng xuất chính người vừa bấm gỡ.
router.delete('/webauthn/credentials/:id', requireAuth, async (req, res) => {
  try {
    let updated;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === req.freshUser.username);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');
      const existing = Array.isArray(list[idx].webauthnCredentials) ? list[idx].webauthnCredentials : [];
      updated = resetSessionsToCurrent({
        ...list[idx],
        webauthnCredentials: existing.filter(c => c.id !== req.params.id),
        sessionVersion: (list[idx].sessionVersion || 0) + 1
      }, req.sessionJti);
      list[idx] = updated;
      return list;
    });
    if (updated) setAuthCookie(res, signToken(updated, req.sessionJti));
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('DELETE /api/auth/webauthn/credentials lỗi:', err.message);
    res.status(500).json({ error: 'Không thể gỡ thiết bị vân tay' });
  }
});

// GET /api/auth/webauthn/credentials/:username — admin xem thiết bị vân tay của NGƯỜI KHÁC (khác GET
// /webauthn/credentials ở trên, vốn chỉ trả về thiết bị của CHÍNH người gọi). Dùng khi 1 tài khoản mất
// thiết bị (hoặc quên cả mật khẩu) nên không tự đăng nhập được để tự gỡ — admin cần xem trước danh sách
// để chọn đúng thiết bị cần gỡ hộ. Cùng khuôn an toàn: chỉ trả id/tên/ngày tạo, không có publicKey/counter.
router.get('/webauthn/credentials/:username', requireAuth, (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới có quyền xem thiết bị vân tay của người khác' });
  }
  const target = (req.allUsers || []).find(u => u.username === req.params.username);
  if (!target) return res.status(404).json({ error: 'Không tìm thấy tài khoản' });
  const list = (target.webauthnCredentials || []).map(c => ({ id: c.id, deviceLabel: c.deviceLabel, createdAt: c.createdAt }));
  res.json(list);
});

// DELETE /api/auth/webauthn/credentials/:username/:id — admin gỡ HỘ 1 thiết bị vân tay của NGƯỜI KHÁC —
// khắc phục tình huống mất thiết bị (hoặc đổi máy) mà chính chủ không còn cách nào tự đăng nhập lại để tự
// gỡ (vd vân tay là phương thức duy nhất họ dùng, hoặc quên luôn cả mật khẩu). Khác DELETE
// /webauthn/credentials/:id ở trên (gỡ hộ CHÍNH MÌNH, cấp lại cookie cho phiên đang gọi) — route này tăng
// sessionVersion của NGƯỜI ĐÓ (không phải của admin đang gọi) để mọi phiên cũ của họ (có thể đang ở tay
// người nhặt được thiết bị) mất hiệu lực ngay, và KHÔNG đụng gì tới cookie/phiên của admin đang thao tác.
router.delete('/webauthn/credentials/:username/:id', requireAuth, async (req, res) => {
  if (!req.freshUser.perms?.admin) {
    return res.status(403).json({ error: 'Chỉ Quản Trị Viên mới có quyền gỡ thiết bị vân tay của người khác' });
  }
  try {
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === req.params.username);
      if (idx === -1) throw new HttpError(404, 'Không tìm thấy tài khoản');
      const existing = Array.isArray(list[idx].webauthnCredentials) ? list[idx].webauthnCredentials : [];
      list[idx] = {
        ...list[idx],
        webauthnCredentials: existing.filter(c => c.id !== req.params.id),
        sessionVersion: (list[idx].sessionVersion || 0) + 1
      };
      return list;
    });
    // usersVersion (11/2026, LỖI ĐÃ VÁ — xem chú thích đầy đủ tại resetAdminLoginLockout() ở
    // core-devicesecurity.js) — cùng lớp lỗi 409 giả, route này cũng ghi vào "users".
    const { version: usersVersion } = await getAppDataValueWithVersion('users');
    res.json({ ok: true, usersVersion });
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('DELETE /api/auth/webauthn/credentials/:username lỗi:', err.message);
    res.status(500).json({ error: 'Không thể gỡ thiết bị vân tay' });
  }
});

// POST /api/auth/webauthn/login-options — Bước 1 đăng nhập bằng vân tay (public, thay /login). Luôn
// trả về 1 bộ challenge hợp lệ dù username có tồn tại/có đăng ký vân tay hay không — KHÔNG lộ thông
// tin tài khoản qua sự khác biệt của response (khớp cách /login xử lý sai tài khoản/mật khẩu).
router.post('/webauthn/login-options', loginRateLimiter, async (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: 'Thiếu tên đăng nhập' });

  try {
    const users = (await getAppDataValue('users')) || [];
    // Đăng nhập KHÔNG phân biệt hoa/thường (10/2026) — cùng lý do/cơ chế như POST /login.
    const user = findUserByUsernameCI(users, username);
    const options = await webauthn.buildAuthenticationOptions(req, user);
    res.json(options);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/webauthn/login-options lỗi:', err.message);
    res.status(500).json({ error: 'Không thể khởi tạo đăng nhập vân tay' });
  }
});

// POST /api/auth/webauthn/login-verify — Bước 2, xác minh chữ ký rồi cấp cookie phiên Y HỆT /login.
// Dùng CHUNG bộ đếm khoá tài khoản (lib/loginAttempts.js) với /login — vân tay xác thực sai cũng tính
// là 1 lần đăng nhập sai, cùng mục đích chống dò/lạm dụng như mật khẩu.
router.post('/webauthn/login-verify', loginRateLimiter, async (req, res) => {
  const { username, response } = req.body || {};
  if (!username || !response) return res.status(400).json({ error: 'Thiếu dữ liệu đăng nhập' });

  try {
    const users = (await getAppDataValue('users')) || [];
    // Đăng nhập KHÔNG phân biệt hoa/thường (10/2026) — cùng lý do/cơ chế như POST /login (xem chú thích
    // đầy đủ ở đó). canonicalUsername dùng cho mọi thao tác ghi bên dưới thay vì "username" thô từ body.
    const user = findUserByUsernameCI(users, username);
    const canonicalUsername = user ? user.username : username;

    const remainingLockMinutes = user ? getLockoutRemainingMinutes(user) : null;
    if (remainingLockMinutes !== null) {
      logAuthFailure(req, {
        username, fullName: user.name, actionType: 'LOGIN_BLOCKED_LOCKED',
        description: `Thử đăng nhập bằng vân tay khi tài khoản đang bị khoá tạm thời (còn ${remainingLockMinutes} phút)`
      });
      return res.status(429).json({ error: `Tài khoản tạm khóa do đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    // Lỗi cụ thể (hết hạn challenge, sai thiết bị, chữ ký không hợp lệ...) đều gộp về CHUNG 1 thông báo
    // ra ngoài — không lộ chi tiết nào giúp phân biệt "tài khoản không tồn tại" với "vân tay sai".
    let verifyResult = null;
    if (user) {
      try {
        verifyResult = await webauthn.verifyAuthentication(req, user, response);
      } catch (err) {
        verifyResult = null;
      }
    }

    if (!verifyResult) {
      if (user) {
        let justLocked = false;
        await withLockedAppDataValue('users', (collection) => {
          const list = Array.isArray(collection) ? collection : [];
          const idx = list.findIndex(u => u.username === canonicalUsername);
          if (idx !== -1) {
            recordFailedLogin(list[idx]);
            justLocked = !!list[idx].lockedUntil;
          }
          return list;
        });
        logAuthFailure(req, {
          username, fullName: user.name,
          actionType: justLocked ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
          description: justLocked
            ? `Tài khoản bị khoá tạm thời ${LOCKOUT_MINUTES} phút do đăng nhập sai quá ${MAX_FAILED_ATTEMPTS} lần liên tiếp`
            : 'Đăng nhập bằng vân tay thất bại'
        });
      } else {
        logAuthFailure(req, { username, actionType: 'LOGIN_FAILED', description: 'Đăng nhập bằng vân tay với tài khoản không tồn tại' });
      }
      return res.status(401).json({ error: 'Không thể đăng nhập bằng vân tay, vui lòng thử lại hoặc dùng mật khẩu' });
    }

    if (user.active === false) {
      return res.status(403).json({ error: 'Tài khoản đã bị vô hiệu hóa — vui lòng liên hệ quản trị viên' });
    }

    // Cập nhật counter chống replay + xoá lịch sử đăng nhập sai (nếu có) trong CÙNG 1 lượt ghi khoá
    // dòng users, tránh mất counter nếu có request khác tới gần như đồng thời.
    let updatedUser;
    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === canonicalUsername);
      if (idx === -1) throw new HttpError(401, 'Tài khoản không còn tồn tại');
      const creds = (list[idx].webauthnCredentials || []).map(c =>
        c.id === verifyResult.credentialId ? { ...c, counter: verifyResult.newCounter } : c
      );
      updatedUser = { ...list[idx], webauthnCredentials: creds };
      resetLoginAttempts(updatedUser);
      list[idx] = updatedUser;
      return list;
    });

    // Phiên THẬT được cấp ngay sau đây — cùng lý do/cơ chế đã áp dụng cho POST /login/verify-totp-login
    // (xem chú thích đầy đủ ở shouldConfirmKick()/grantSessionAfterLogin(), mục "1 tài khoản chỉ 1 kết
    // nối tại 1 thời điểm", 10/2026, cập nhật 11/2026 thêm bước xác nhận trước khi đá phiên cũ).
    if (shouldConfirmKick(updatedUser)) {
      await setEphemeralToken(kickConfirmKey(canonicalUsername), true, KICK_CONFIRM_TTL_MS);
      return res.json({ confirmKickRequired: true, username: canonicalUsername });
    }
    const { user: sessionUser, jti } = await grantSessionAfterLogin(canonicalUsername);
    const token = signToken(sessionUser, jti);
    setAuthCookie(res, token);
    warnIfCookieLikelyNotPersisted(req);
    res.json(toSafeUser(sessionUser));
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/webauthn/login-verify lỗi:', err.message);
    res.status(500).json({ error: 'Không thể đăng nhập' });
  }
});

// POST /api/auth/webauthn/approval-options + /approval-verify — xác thực lại bằng vân tay trước khi
// Duyệt (approverAuthLevel = 'WEBAUTHN', mức thứ 4 song song PASSWORD/OTP_EMAIL/PIN). Xác minh xong
// cấp "phiếu Duyệt" y hệt /verify-password|/verify-pin (xem lib/approvalAuth.js issueApprovalGrant()).
router.post('/webauthn/approval-options', loginRateLimiter, requireAuth, async (req, res) => {
  try {
    const options = await webauthn.buildAuthenticationOptions(req, req.freshUser);
    res.json(options);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error('POST /api/auth/webauthn/approval-options lỗi:', err.message);
    res.status(500).json({ error: 'Không thể khởi tạo xác thực vân tay' });
  }
});

router.post('/webauthn/approval-verify', loginRateLimiter, requireAuth, async (req, res) => {
  const { response } = req.body || {};
  if (!response) return res.status(400).json({ error: 'Thiếu dữ liệu xác thực từ trình duyệt' });

  try {
    const username = req.freshUser.username;
    const remainingLockMinutes = getLockoutRemainingMinutes(req.freshUser);
    if (remainingLockMinutes !== null) {
      return res.status(429).json({ error: `Tài khoản tạm khóa do nhập sai quá nhiều lần. Vui lòng thử lại sau ${remainingLockMinutes} phút.` });
    }

    let verifyResult;
    try {
      verifyResult = await webauthn.verifyAuthentication(req, req.freshUser, response);
    } catch (err) {
      await withLockedAppDataValue('users', (collection) => {
        const list = Array.isArray(collection) ? collection : [];
        const idx = list.findIndex(u => u.username === username);
        if (idx !== -1) recordFailedLogin(list[idx]);
        return list;
      });
      return res.json({ ok: false });
    }

    await withLockedAppDataValue('users', (collection) => {
      const list = Array.isArray(collection) ? collection : [];
      const idx = list.findIndex(u => u.username === username);
      if (idx === -1) return list;
      const creds = (list[idx].webauthnCredentials || []).map(c =>
        c.id === verifyResult.credentialId ? { ...c, counter: verifyResult.newCounter } : c
      );
      const updated = { ...list[idx], webauthnCredentials: creds };
      resetLoginAttempts(updated);
      list[idx] = updated;
      return list;
    });

    await issueApprovalGrant(username);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/auth/webauthn/approval-verify lỗi:', err.message);
    res.status(500).json({ error: 'Không thể xác thực vân tay' });
  }
});

module.exports = router;
