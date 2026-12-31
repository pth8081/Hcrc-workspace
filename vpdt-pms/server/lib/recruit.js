// lib/recruit.js — Quy tắc Form Tuyển Dụng công khai (v33.52). Hàm thuần: form, câu trả lời, mã hồ sơ, xác nhận dữ liệu cá nhân, xoá hồ sơ.
'use strict';
const crypto = require('crypto');
const { HttpError } = require('./httpErrors');

const STATUS = { NEW: 'Chưa xử lý', NO_ANSWER: 'Không nghe máy', CONTACTED: 'Đã liên hệ', REJECTED: 'Không phù hợp', INTERVIEW: 'Đã hẹn PV', HIRED: 'Đã đến nhận việc', NO_SHOW: 'Không đến PV', NO_START: 'Không đến nhận việc' };
const CONSENT_KIND = { APPLY: 'Đồng ý ứng tuyển', KEEP: 'Đồng ý giữ hồ sơ', WITHDRAW: 'Rút lại đồng ý', ERASE: 'Yêu cầu xoá thông tin', REFER: 'Đồng ý khi giới thiệu' };
const FIELD_TYPE = ['text', 'textarea', 'date', 'choice', 'list'];
// locked: ô bắt buộc phải có, tuyển dụng không bỏ được. cv: hiện ở cách "Gửi CV".
const BASE_FIELDS = [
  { id: 'name', label: 'Họ và tên', type: 'text', required: true, locked: true, cv: true },
  { id: 'phone', label: 'Số điện thoại liên hệ', type: 'phone', required: true, locked: true, cv: true },
  { id: 'birthday', label: 'Ngày tháng năm sinh', type: 'date', required: true },
  { id: 'gender', label: 'Giới tính', type: 'choice', required: true, options: ['Nam', 'Nữ', 'Khác'] },
  { id: 'address', label: 'Địa chỉ sinh sống hiện tại', type: 'text', required: true, wide: true, hint: 'Phường/xã, quận/huyện, tỉnh/thành phố' },
  { id: 'position', label: 'Vị trí ứng tuyển', type: 'list', required: true, locked: true, cv: true, options: [] },
  { id: 'area', label: 'Khu vực mong muốn làm việc', type: 'list', required: true, locked: true, cv: true, options: [] },
  { id: 'worktime', label: 'Thời gian làm việc', type: 'choice', required: true, locked: true, wide: true, options: [] },
  { id: 'brgmart', label: 'Bạn đã từng làm việc tại BRGMart chưa?', type: 'choice', required: true, wide: true, options: ['Chưa từng', 'Đã từng'] },
  { id: 'experience', label: 'Kinh nghiệm làm việc', type: 'textarea', required: true, wide: true, hint: 'Chưa có kinh nghiệm thì điền "Không".' },
  { id: 'email', label: 'Email', type: 'email', required: false, locked: true, cv: true, wide: true, hint: 'Không bắt buộc. BRGMart gửi mã hồ sơ và kết quả xử lý tới địa chỉ này.' }
];
const LISTS = ['position', 'area', 'worktime'];

const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const line = (v, max) => clean(v, max).replace(/\s+/g, ' ');
const slugOf = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'tuyen-dung';
const RESERVED_SLUG = new Set(['ho-so', 'xem-thu']);
const isDay = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); if (!m) return false; const d = new Date(Date.UTC(+m[1], m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === m[2] - 1 && d.getUTCDate() === +m[3]; };
const vnDay = (at = Date.now()) => new Date(new Date(at).getTime() + 7 * 3600e3).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const showDay = (d) => String(d || '').split('-').reverse().join('/');
const showAt = (at) => { const s = new Date(new Date(at).getTime() + 7 * 3600e3).toISOString(); return `${s.slice(11, 16)} ngày ${showDay(s.slice(0, 10))}`; };
const phoneOf = (v) => { const d = String(v ?? '').replace(/[\s.()-]/g, '').replace(/^(\+84|0084|84(?=\d{9}$))/, '0'); return /^0\d{9}$/.test(d) ? d : ''; };
// Ô điện thoại khi giới thiệu là chữ tự do, có thể ghi hai số.
const phonesOf = (v) => { const one = phoneOf(v); return one ? [one] : [...new Set((String(v || '').match(/(?:\+?84|0)(?:[\s.()-]*\d){9}(?!\d)/g) || []).map(phoneOf).filter(Boolean))]; };
// Chỉ giữ 3 số cuối (v33.56): giữ thêm 4 số đầu thì chỉ còn 1.000 khả năng, dò ra được người. Số đã che kiểu cũ thì che thêm.
const maskPhone = (p) => { const old = /^(?:\d{4}|\*{3}) \*{3} (\d{3})$/.exec(p || ''); if (old) return `*** *** ${old[1]}`; const n = phonesOf(p)[0]; return n ? `*** *** ${n.slice(-3)}` : ''; }; // không tìm ra số 10 chữ số thì bỏ hẳn, không giữ chữ tự do
const maskEmail = (e) => (e ? `${e[0]}***${e.slice(e.indexOf('@'))}` : '');
const EMAIL = /^[^\s@,;<>"']+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
// Tên đi vào email gửi ra ngoài: chỉ nhận chữ cái để không ai chèn được đường link.
const isName = (v) => /^[\p{L}\p{M}][\p{L}\p{M} '’.-]{1,99}$/u.test(v) && !/\.\p{L}/u.test(v);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// ===== Form =====
// Form tạo trước v33.87 lưu sẵn câu gợi ý mặc định ghi HCRC: đổi đúng câu đó, câu Tuyển dụng tự viết thì giữ.
const EMAIL_HINT = BASE_FIELDS.find(f => f.id === 'email').hint, OLD_EMAIL_HINT = EMAIL_HINT.replace('BRGMart', 'HCRC');
const newHint = (f) => (f?.id === 'email' && f.hint === OLD_EMAIL_HINT ? { ...f, hint: EMAIL_HINT } : f);
function fieldsOf(form) { return (form?.fields?.length ? form.fields.map(newHint) : BASE_FIELDS); }
function cleanOptions(list) { return [...new Set((Array.isArray(list) ? list : []).map(x => line(x, 100)).filter(Boolean))].slice(0, 200); }
function cleanFields(input) {
  const out = [], seen = new Set();
  for (const f of (Array.isArray(input) ? input : []).slice(0, 40).map(newHint)) {
    const base = BASE_FIELDS.find(b => b.id === f?.id), id = base ? base.id : /^x[a-z0-9]{4,12}$/.test(f?.id || '') ? f.id : '';
    if (!id || seen.has(id)) continue; seen.add(id);
    const type = base ? base.type : f.type, label = line(f.label, 120); if (!base && !FIELD_TYPE.includes(type)) throw new HttpError(400, 'Loại ô thông tin không hợp lệ');
    if (!label) throw new HttpError(400, 'Có ô thông tin chưa đặt tên');
    const x = { id, label, type, required: base?.locked ? base.required : !!f.required, hint: line(f.hint, 200) };
    if (base?.locked) x.locked = true; if (base?.cv) x.cv = true; if (base?.wide || ['textarea'].includes(type)) x.wide = true;
    if (['choice', 'list'].includes(type)) { x.options = cleanOptions(f.options); if (!LISTS.includes(id) && x.options.length < 2) throw new HttpError(400, `Ô "${label}" cần ít nhất 2 lựa chọn`); }
    out.push(x);
  }
  const lost = BASE_FIELDS.filter(b => b.locked && !seen.has(b.id)); if (lost.length) throw new HttpError(400, `Form phải có ô: ${lost.map(b => b.label).join(', ')}`);
  return out;
}
function cleanForm(input, old = {}) {
  const name = line(input?.name, 100), color = String(input?.color || '').toLowerCase(), deadline = input?.deadline || '';
  if (!name) throw new HttpError(400, 'Vui lòng đặt tên form');
  if (!/^#[0-9a-f]{6}$/.test(color)) throw new HttpError(400, 'Màu chủ đạo không hợp lệ');
  if (deadline && !isDay(deadline)) throw new HttpError(400, 'Hạn nộp không hợp lệ');
  const hero = input?.heroUrl || ''; if (hero && !/^\/uploads\/[A-Za-z0-9_-]+\.(jpe?g|png|webp)$/i.test(hero)) throw new HttpError(400, 'Ảnh đầu trang không hợp lệ');
  const modes = { form: input?.modes?.form !== false, cv: !!input?.modes?.cv }; if (!modes.form && !modes.cv) throw new HttpError(400, 'Chọn ít nhất một cách ứng tuyển');
  return { ...old, name, color, deadline, heroUrl: hero, title: line(input.title, 120), intro: clean(input.intro, 600), startText: line(input.startText, 60), jobId: Number.isSafeInteger(Number(input.jobId)) && input.jobId ? Number(input.jobId) : null, modes, fields: cleanFields(input.fields) };
}
function openErrors(form, policy, needPolicy, today = vnDay()) {
  const e = []; if (!form.title) e.push('Chưa có tiêu đề');
  for (const id of LISTS) { const f = fieldsOf(form).find(x => x.id === id); if (!f?.options?.length) e.push(`Chưa có danh sách "${f?.label || id}"`); }
  if (form.deadline && form.deadline < today) e.push('Hạn nộp đã qua');
  if (needPolicy && !policy) e.push('Chưa có văn bản bảo vệ dữ liệu cá nhân được áp dụng');
  return e;
}
const isAccepting = (form, today = vnDay()) => form?.status === 'OPEN' && (!form.deadline || form.deadline >= today);
// Chỉ những gì ứng viên cần thấy.
const publicForm = (f) => ({ name: f.name, color: f.color, hero: !!f.heroUrl, heroKey: f.heroUrl ? sha(f.heroUrl).slice(0, 10) : '', title: f.title, intro: f.intro, startText: f.startText, deadline: f.deadline, modes: f.modes, fields: fieldsOf(f).map(({ id, label, type, required, hint, options, cv, wide }) => ({ id, label, type, required, hint, options, cv: !!cv, wide: !!wide })) });

// ===== Câu trả lời =====
// keep: câu trả lời đang có của hồ sơ, để lựa chọn đã bị tuyển dụng gỡ khỏi danh sách vẫn giữ được khi ứng viên sửa mục khác.
function cleanAnswers(fields, input, mode, keep = {}) {
  const out = {}, bad = {};
  for (const f of fields) {
    if (mode === 'cv' && !f.cv) continue;
    const raw = input?.[f.id]; let v = f.type === 'textarea' ? clean(raw, 2000) : line(raw, 200);
    if (!v) { if (f.required) bad[f.id] = ['choice', 'list'].includes(f.type) ? 'Vui lòng chọn' : 'Vui lòng điền'; else out[f.id] = ''; continue; }
    if (f.id === 'name') { if (!isName(v)) bad.name = 'Họ và tên chỉ gồm chữ cái'; }
    else if (f.type === 'phone') { v = phoneOf(v); if (!v) bad[f.id] = 'Số điện thoại gồm 10 số, bắt đầu bằng 0'; }
    else if (f.type === 'email') { if (!EMAIL.test(v) || v.length > 150) bad[f.id] = 'Email không đúng'; }
    else if (f.type === 'date') { if (!isDay(v) || v > vnDay() || v < '1930-01-01') bad[f.id] = 'Ngày không đúng, nhập dạng ngày/tháng/năm'; else if (f.id === 'birthday' && v > addDays(vnDay(), -365 * 14)) bad[f.id] = 'Vui lòng kiểm tra lại năm sinh'; }
    else if (['choice', 'list'].includes(f.type)) { if (!f.options.includes(v) && v !== keep[f.id]) bad[f.id] = 'Lựa chọn này không còn, vui lòng chọn lại'; }
    out[f.id] = v;
  }
  if (Object.keys(bad).length) throw Object.assign(new HttpError(400, 'Vui lòng kiểm tra lại các mục được đánh dấu'), { fields: bad });
  return out;
}

// ===== Mã hồ sơ =====
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // bỏ 0, 1, I, O dễ đọc nhầm
const month = (at) => vnDay(at).slice(2, 7).replace('-', '');
const prefixOf = (kind, at = Date.now()) => `${kind}-${month(at)}`;
const codeOf = (prefix, n) => `${prefix}-${String(n).padStart(4, '0')}`;
function newSecret() { const secret = Array.from({ length: 4 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join(''), salt = crypto.randomBytes(16).toString('hex'); return { secret, salt, secretHash: sha(`${salt}|${secret}`) }; }
function splitCode(v) { const m = /^(UV-?\d{4}-?\d{4,6})-?([2-9A-HJ-NP-Z]{4})$/.exec(String(v || '').toUpperCase().replace(/\s/g, '')); if (!m) return null; const d = m[1].replace(/\D/g, ''); return { code: `UV-${d.slice(0, 4)}-${d.slice(4)}`, secret: m[2] }; }
// Hồ sơ đã xoá không còn số điện thoại: đối chiếu theo số đã che bớt.
function isOwner(app, secret, phone) {
  if (!app) return false; const a = Buffer.from(sha(`${app.salt}|${secret}`)), b = Buffer.from(String(app.secretHash));
  return a.length === b.length && crypto.timingSafeEqual(a, b) && (app.stop === 'ERASED' ? maskPhone(app.phoneMask) === maskPhone(phone) : app.phone === phone);
}

// ===== Nhật ký xác nhận =====
// Hai lớp băm: thông tin cá nhân băm riêng cùng chuỗi ngẫu nhiên, nên xoá thông tin và chuỗi đó đi thì phần còn lại vẫn kiểm được mà không suy ngược ra người.
const piiOf = (c) => sha(JSON.stringify([c.salt, c.name, c.phone, c.ip, c.ua]));
const coreOf = (c) => sha(JSON.stringify([c.code, c.ref, c.kind, c.at, c.formName, c.policyNo, c.policyHash, c.checks, c.channel, c.piiHash, c.giver || null]));
function makeConsent({ code, app, kind, policy, checks, ip = '', ua = '', channel = 'WEB', giver = null, at }) {
  const c = { code, ref: app.code, kind, at, name: app.name, phone: app.phone, formId: app.formId, formName: app.formName, policyNo: policy?.no || app.policyNo || null, policyHash: policy ? policyHash(policy) : app.policyHash || '', checks: checks || {}, channel, ip: line(ip, 60), ua: line(ua, 300), salt: crypto.randomBytes(16).toString('hex') };
  if (giver) c.giver = giver; // nhân viên giới thiệu: người đọc văn bản và bấm đồng ý
  c.piiHash = piiOf(c); c.hash = coreOf(c); return c;
}
const checkConsent = (c) => coreOf(c) === c.hash && (c.erased ? true : piiOf(c) === c.piiHash);
const eraseConsent = (c) => { const { salt, ...x } = c; return { ...x, name: '', phone: maskPhone(c.phone), ip: '', ua: '', erased: true }; };
const policyHash = (p) => sha(JSON.stringify([p.no, p.body, p.agree, p.keep, p.refer]));

// ===== Xoá hồ sơ: chỉ giữ đúng phần làm bằng chứng =====
const eraseApp = (a, user, at) => ({ id: a.id, code: a.code, ref: a.ref, salt: a.salt, secretHash: a.secretHash, formId: a.formId, formName: a.formName, createdAt: a.createdAt, mode: a.mode, consentCode: a.consentCode, policyNo: a.policyNo, status: a.status, stop: 'ERASED', phoneMask: maskPhone(a.phone), erasedAt: at, erasedBy: user.username, erasedByName: user.name || user.username });
const eraseRequest = (r, phone) => { const { callNote, reason, again, cleanup, notify, ...x } = r; return { ...x, name: '', phone: maskPhone(phone || r.phone) }; };
// Bản cho Tuyển dụng: không bao giờ kèm phần để đoán ra 4 ký tự cuối của mã.
const staffApp = ({ salt, secretHash, ...a }) => a;
const staffConsent = ({ salt, piiHash, ...c }) => c;

const DRAFT_POLICY = {
  body: 'NỘI DUNG MẪU, cần thay bằng văn bản chính thức trước khi áp dụng.\n\nThông tin thu thập: họ tên, giới tính, ngày sinh, số điện thoại, email, địa chỉ, vị trí và khu vực mong muốn, kinh nghiệm làm việc, CV. Khi bạn xác nhận, hệ thống ghi lại thời điểm, địa chỉ mạng (IP) và loại thiết bị.\n\nMục đích: xét tuyển và liên hệ về vị trí bạn ứng tuyển.\n\nNgười được xem: bộ phận Tuyển dụng và quản lý nơi bạn ứng tuyển.\n\nThời gian lưu: theo quy định của BRGMart.\n\nQuyền của bạn: xem, sửa, yêu cầu xoá thông tin hoặc rút lại đồng ý bất cứ lúc nào.',
  agree: 'Tôi đã đọc, hiểu và đồng ý cho BRGMart sử dụng thông tin của tôi để tuyển dụng.',
  keep: 'Tôi đồng ý cho BRGMart giữ hồ sơ để liên hệ khi có vị trí khác phù hợp (không bắt buộc).',
  refer: 'Tôi đã đọc, hiểu nội dung trên và xác nhận ứng viên đã biết, đồng ý để tôi gửi thông tin này cho BRGMart.'
};
// requirePolicy: có bắt buộc áp dụng văn bản bảo vệ dữ liệu cá nhân mới được mở form không (v33.67, mặc định không).
const DEFAULT_CONFIG = { eraseDays: 3, requirePolicy: false };
// Chưa có văn bản thì ứng viên vẫn tích một câu đồng ý ngắn, vẫn ghi vào nhật ký xác nhận.
const SHORT_CONSENT = { no: 0, body: '', agree: 'Tôi đồng ý cho BRGMart sử dụng thông tin trong hồ sơ này để tuyển dụng.', keep: DRAFT_POLICY.keep, from: '' };
module.exports = { phonesOf, isName, STATUS, CONSENT_KIND, BASE_FIELDS, LISTS, RESERVED_SLUG, DRAFT_POLICY, SHORT_CONSENT, DEFAULT_CONFIG, clean, line, slugOf, isDay, vnDay, addDays, showDay, showAt, phoneOf, maskPhone, maskEmail, fieldsOf, cleanForm, openErrors, isAccepting, publicForm, cleanAnswers, prefixOf, codeOf, newSecret, splitCode, isOwner, makeConsent, checkConsent, eraseConsent, policyHash, eraseApp, eraseRequest, staffApp, staffConsent };
