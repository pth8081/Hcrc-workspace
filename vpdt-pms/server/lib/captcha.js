// lib/captcha.js — CAPTCHA số đơn giản, tự vẽ + tự xác minh HOÀN TOÀN trên server (không gọi dịch vụ
// ngoài, không cần tài khoản/API key của bên thứ 3 — đổi lại so với Cloudflare Turnstile trước đây: dễ
// vượt qua hơn với bot có OCR chuyên biệt, nhưng đủ chặn phần lớn công cụ dò mật khẩu hàng loạt vốn
// không viết riêng logic đọc CAPTCHA cho từng site — đúng mức "đơn giản" người dùng yêu cầu.
//
// Sinh 1 mã số ngẫu nhiên, vẽ ra SVG có nhiễu (đường kẻ, chấm, xoay/lệch từng chữ số) để không thể đọc
// thẳng bằng cách trích text thô, gắn với 1 captchaId dùng MỘT LẦN — lưu qua lib/ephemeralStore.js
// (bảng dbo.EphemeralAuthTokens dùng chung, cluster-safe) thay vì Map trong bộ nhớ tiến trình như
// trước (chỉ đúng khi chạy đúng 1 tiến trình Node, sai khi PM2 cluster nhiều tiến trình không sticky
// session: sinh mã ở tiến trình A, xác minh rơi vào tiến trình B không thấy gì, báo sai mã dù người
// dùng gõ đúng).
const crypto = require('crypto');
const { setToken, consumeToken } = require('./ephemeralStore');

const CODE_LENGTH = 4;
const TTL_MS = 5 * 60 * 1000;

function isCaptchaEnabled() {
  return process.env.CAPTCHA_ENABLED === 'true';
}

const captchaKey = (id) => `captcha:${id}`;

function randomDigits(len) {
  let s = '';
  for (let i = 0; i < len; i++) s += crypto.randomInt(0, 10);
  return s;
}

// Nét vẽ của từng chữ số trên khung 10 x 16.
const DIGIT_STROKES = {
  0: [[[5, 0], [9, 3], [9, 13], [5, 16], [1, 13], [1, 3], [5, 0]]], 1: [[[2, 4], [6, 0], [6, 16]], [[2, 16], [10, 16]]], 2: [[[1, 4], [3, 0], [7, 0], [9, 4], [8, 8], [1, 16], [9, 16]]],
  3: [[[1, 1], [6, 0], [9, 3], [8, 7], [4, 8]], [[4, 8], [9, 10], [9, 14], [5, 16], [1, 15]]], 4: [[[7, 16], [7, 0], [0, 11], [10, 11]]], 5: [[[9, 0], [2, 0], [1, 7], [6, 6], [9, 9], [9, 13], [5, 16], [1, 15]]],
  6: [[[8, 0], [3, 4], [1, 10], [2, 15], [6, 16], [9, 13], [8, 9], [5, 8], [1, 11]]], 7: [[[1, 0], [9, 0], [4, 16]], [[3, 8], [9, 8]]],
  8: [[[5, 8], [1, 5], [2, 1], [5, 0], [8, 1], [9, 5], [5, 8], [1, 11], [2, 15], [5, 16], [8, 15], [9, 11], [5, 8]]], 9: [[[9, 5], [6, 8], [2, 7], [1, 3], [4, 0], [8, 1], [9, 5], [8, 11], [4, 16]]]
};
// Vẽ SVG có nhiễu nhẹ — mỗi chữ số vài nét riêng, xoay/lệch dọc ngẫu nhiên, cộng vài đường kẻ + chấm
// nhiễu phủ lên trên. Đủ để chặn regex/trích text thô đơn giản, KHÔNG chống được OCR chuyên biệt (chấp
// nhận được — mục tiêu là thêm ma sát cho bot hàng loạt, không phải chống tấn công có chủ đích).
function renderCaptchaSvg(code) {
  const W = 140, H = 50;
  const bg = '#eef0f7';
  const digitColors = ['#3f3fc7', '#1c1c3a', '#5c5c9e', '#2a2a5c'];

  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  svg += `<rect width="${W}" height="${H}" fill="${bg}"/>`;

  // Nhiễu: vài đường kẻ mảnh xen giữa các chữ số.
  for (let i = 0; i < 4; i++) {
    const y1 = 8 + Math.random() * (H - 16);
    const y2 = 8 + Math.random() * (H - 16);
    svg += `<line x1="0" y1="${y1.toFixed(1)}" x2="${W}" y2="${y2.toFixed(1)}" stroke="#c3c8dc" stroke-width="1"/>`;
  }

  // Chữ số vẽ bằng nét, không ghi thành chữ (v33.55): trước đây mỗi số là một thẻ <text> nên máy đọc thẳng ra được.
  // Nét được chia nhỏ ngẫu nhiên và xếp lẫn thứ tự, nên cùng một số mỗi lần ra một đường khác nhau.
  const step = W / (code.length + 1), strokes = [];
  for (let i = 0; i < code.length; i++) {
    const cx = step * (i + 1) + (Math.random() * 10 - 5), cy = H / 2 + (Math.random() * 8 - 4), rot = (Math.random() * 30 - 15) * Math.PI / 180, size = 1.55 + Math.random() * 0.25;
    const at = ([x, y]) => { const px = (x - 5 + Math.random() * 0.8 - 0.4) * size, py = (y - 8 + Math.random() * 0.8 - 0.4) * size; return `${(cx + px * Math.cos(rot) - py * Math.sin(rot)).toFixed(1)} ${(cy + px * Math.sin(rot) + py * Math.cos(rot)).toFixed(1)}`; };
    for (const line of DIGIT_STROKES[code[i]]) {
      const pts = [line[0]]; for (let k = 1; k < line.length; k++) { const [p, q] = [line[k - 1], line[k]], cut = 0.25 + Math.random() * 0.5; if (Math.random() < 0.6) pts.push([p[0] + (q[0] - p[0]) * cut, p[1] + (q[1] - p[1]) * cut]); pts.push(q); }
      strokes.push(`<path d="M${pts.map(at).join('L')}" fill="none" stroke="${digitColors[crypto.randomInt(digitColors.length)]}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
  }
  strokes.sort(() => Math.random() - 0.5); svg += strokes.join('');

  // Nhiễu: vài chấm rải rác.
  for (let i = 0; i < 18; i++) {
    const cx = Math.random() * W;
    const cy = Math.random() * H;
    svg += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="1" fill="#a8afc9"/>`;
  }

  svg += '</svg>';
  return svg;
}

async function generateCaptcha() {
  const code = randomDigits(CODE_LENGTH);
  const captchaId = crypto.randomBytes(16).toString('hex');
  await setToken(captchaKey(captchaId), { code }, TTL_MS);
  return { captchaId, svg: renderCaptchaSvg(code) };
}

// Dùng 1 lần dù đúng hay sai — không cho thử lại nhiều lần trên cùng 1 captchaId (mỗi lượt thử sai phải
// lấy mã mới, đúng tinh thần CAPTCHA thay vì cho dò không giới hạn).
async function verifyCaptcha(captchaId, answer) {
  if (!captchaId || typeof captchaId !== 'string') return false;
  const entry = await consumeToken(captchaKey(captchaId));
  return !!entry && String(answer || '').trim() === entry.code;
}

module.exports = { isCaptchaEnabled, generateCaptcha, verifyCaptcha };
