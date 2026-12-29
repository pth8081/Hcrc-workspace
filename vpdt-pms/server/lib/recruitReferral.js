// lib/recruitReferral.js — v33.53: ứng viên do nhân viên giới thiệu yêu cầu xoá hồ sơ hoặc rút đồng ý. Ứng viên không có mã hồ sơ nên Tuyển dụng gọi xác minh rồi ghi thay.
// Hồ sơ giới thiệu nằm ở recordStore, yêu cầu và nhật ký nằm ở recruitStore: hai kho không chung giao dịch, nên thứ tự ghi được chọn để lỗi giữa chừng thì làm lại được.
'use strict';
const store = require('./recruitStore'), R = require('./recruit'), S = require('./recruitService'), mail = require('./recruitMail'), rec = require('./recordStore');
const { HttpError } = require('./httpErrors');

const COL = 'recruitmentReferrals', GONE = 'Đã xoá theo yêu cầu';
const { phonesOf } = R;
const refOf = (x) => x.referralCode || `GT-${x.id}`;
const emailOf = (x) => (/^[^\s@,;<>"']+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(x.candidateEmail || '') ? x.candidateEmail : '');
const card = (x) => ({ id: x.id, source: 'REFERRAL', code: refOf(x), name: x.candidateName, phone: phonesOf(x.candidatePhone)[0] || x.candidatePhone, position: x.jobTitle, email: emailOf(x), cv: x.cvFileUrl ? { url: x.cvFileUrl, name: x.cvFileName || 'CV' } : null, referrer: x.referrerName || x.referrerUsername, createdAt: x.createdAt, stop: x.stop || null });
const all = () => rec.getAllForCollection(COL);
async function one(id) { const x = (await all()).find(r => r.id === id); if (!x) throw new HttpError(404, 'Không tìm thấy hồ sơ giới thiệu'); return x; }
const byPhone = async (phone) => (await all()).filter(x => x.stop !== 'ERASED' && phonesOf(x.candidatePhone).includes(phone)).map(card);

const mark = (id, stop) => rec.withLockedRecordForCollection(COL, id, (it) => { if (it.stop !== 'ERASED') { if (stop) it.stop = stop; else delete it.stop; } return it; });
// Ghi, từ chối, xoá, mở yêu cầu của cùng một hồ sơ phải xếp hàng: hai kho không chung giao dịch nên hai người bấm cùng lúc có thể làm lệch nhau.
// Xếp hàng trong tiến trình trước, rồi mới xin khoá chung: nhiều người cùng chờ một hồ sơ không được giữ hết kết nối CSDL. Hàm bên trong KHÔNG gọi lại alone().
const queue = new Map();
function alone(id, fn) {
  const run = (queue.get(id) || Promise.resolve()).then(() => rec.withAppLock(`recruit_referral:${id}`, fn, { timeoutMs: 10000 })), tail = run.then(() => {}, () => {});
  queue.set(id, tail); tail.then(() => { if (queue.get(id) === tail) queue.delete(id); }); return run;
}
const open = (id, kind, o) => alone(id, () => openNow(id, kind, o));
// Xoá: ghi yêu cầu trước rồi mới ẩn hồ sơ, không bao giờ có hồ sơ bị ẩn mà không có yêu cầu; ẩn lỗi thì bấm lại hoặc mở yêu cầu là làm nốt (heal).
// Rút đồng ý: ẩn hồ sơ trước rồi mới ghi "đã xong", để không ai tưởng đã dừng mà ứng viên vẫn bị liên hệ.
async function openNow(id, kind, { callNote, by, req = null }) {
  const x = await one(id), ref = refOf(x), c = card(x);
  if (x.stop === 'ERASED') throw new HttpError(409, 'Hồ sơ này đã được xoá');
  const at = S.now(), done = kind === 'WITHDRAW', before = await store.list('request', { ref }), waiting = before.find(q => q.kind === 'ERASE' && q.status === 'WAIT');
  if (waiting) { if (x.stop === 'ERASE_PENDING' || done || req) throw new HttpError(409, 'Hồ sơ này đang chờ xoá'); await mark(id, 'ERASE_PENDING'); return waiting; }
  if (done && x.stop && before.some(q => q.kind === 'WITHDRAW')) throw new HttpError(409, 'Hồ sơ này đã dừng sử dụng trước đó');
  if (done) await mark(id, 'WITHDRAWN');
  const save = () => store.tx(async (t) => {
    if (req && (await t.get('request', req.id))?.status !== 'VERIFY') throw new HttpError(409, 'Yêu cầu này đã được xác minh hoặc xử lý');
    if ((await t.byRef('request', ref)).some(q => q.kind === 'ERASE' && q.status === 'WAIT')) throw new HttpError(409, 'Hồ sơ này đang chờ xoá');
    const days = (await t.getByCode('config', 'config'))?.value?.eraseDays || R.DEFAULT_CONFIG.eraseDays, first = (await t.byRef('consent', ref))[0];
    const q = { ...(req || { code: await S.numbered(t, 'YC'), at, due: R.addDays(R.vnDay(), days) }), source: 'REFERRAL', referralId: id, ref, kind, name: c.name, phone: c.phone, verified: 'CALL', callNote, verifiedBy: by.username, verifiedByName: by.name || by.username, verifiedAt: at, status: done ? 'DONE' : 'WAIT', prevStop: x.stop === 'WITHDRAWN' ? x.stop : null, ...(done && { doneAt: at, by: by.username, byName: by.name || by.username }) };
    if (req) await t.put('request', q); else await t.insert('request', q);
    await S.addConsent(t, { code: ref, name: c.name, phone: c.phone, formId: 'GT', formName: 'Giới thiệu ứng viên', policyNo: first?.policyNo, policyHash: first?.policyHash }, kind, { channel: 'CALL', checks: { confirm: true } }); return q;
  });
  if (done) { try { return await save(); } catch (err) { await mark(id, x.stop); throw err; } } // chưa ghi được yêu cầu thì cho hồ sơ hiện lại, người dùng thấy báo lỗi và bấm lại
  const r = await save(); await mark(id, 'ERASE_PENDING'); return r;
}
async function heal(request) {
  if (request?.source !== 'REFERRAL' || request.kind !== 'ERASE' || request.status !== 'WAIT' || ['ERASE_PENDING', 'ERASED'].includes((await one(request.referralId)).stop)) return;
  await alone(request.referralId, async () => { if ((await store.getById('request', request.id))?.status !== 'WAIT') return; const x = (await all()).find(r => r.id === request.referralId); if (x && !['ERASE_PENDING', 'ERASED'].includes(x.stop)) await mark(x.id, 'ERASE_PENDING'); });
}
// Giữ tin tuyển dụng, người giới thiệu, trạng thái để báo cáo giới thiệu vẫn đủ số; mọi thông tin của ứng viên thì xoá hẳn.
const redact = (x, at) => ({ ...x, candidateName: GONE, candidatePhone: R.maskPhone(phonesOf(x.candidatePhone)[0] || ''), candidateEmail: '', candidateNote: '', statusNote: '', cvFileUrl: '', cvFileName: '', customData: {}, stop: 'ERASED', erasedAt: at });
async function eraseNow(request, user) {
  const at = S.now(), x = await one(request.referralId);
  // Ghi lại những gì phải dọn TRƯỚC khi xoá trắng hồ sơ: lỗi giữa chừng rồi bấm lại vẫn dọn đủ file, yêu cầu mất mã và gửi được email.
  const todo = (await store.tx(async (t) => {
    const cur = await t.get('request', request.id); if (cur?.status !== 'WAIT') throw new HttpError(409, 'Yêu cầu này đã xử lý xong, vui lòng tải lại');
    return cur.cleanup ? cur : t.put('request', { ...cur, cleanup: { files: [...rec.collectRecordFileUrls(x)], phones: phonesOf(x.candidatePhone), email: emailOf(x), hadCv: !!x.cvFileUrl } });
  })).cleanup;
  await rec.withLockedRecordForCollection(COL, x.id, (it) => (it.stop === 'ERASED' ? it : redact(it, at)));
  const { kept = [] } = todo.files.length ? await rec.unlinkUnreferencedUploads(new Set(todo.files)) : {};
  const lost = []; for (const p of todo.phones) if (!(await byPhone(p)).length) lost.push(p); // số này không còn hồ sơ giới thiệu nào
  const r = await store.tx(async (t) => {
    const cur = await t.get('request', request.id); if (cur?.status !== 'WAIT') throw new HttpError(409, 'Yêu cầu này đã xử lý xong, vui lòng tải lại');
    for (const c of await t.byRef('consent', cur.ref)) if (!c.erased) await t.put('consent', R.eraseConsent(c));
    let mine = null; for (const q of await t.byRef('request', cur.ref)) { const y = R.eraseRequest(q); if (q.id === cur.id) mine = Object.assign(y, { status: 'DONE', doneAt: at, by: user.username, byName: user.name || user.username, hadCv: todo.hadCv, notify: { email: todo.email, hadCv: todo.hadCv, cvLeft: kept.length > 0, claimedAt: at, tries: 1 } }); await t.put('request', y); }
    await S.closeLost(t, lost, mine, user, at); return mine;
  });
  return r;
}
const erase = async (request, user) => S.finishErase(await alone(request.referralId, () => eraseNow(request, user))); // gửi email ngoài khoá
const restore = (request) => rec.withLockedRecordForCollection(COL, request.referralId, (it) => { if (it.stop === 'ERASE_PENDING') { if (request.prevStop) it.stop = request.prevStop; else delete it.stop; } return it; });
module.exports = { alone, heal, emailOf, phonesOf, card, one, byPhone, open, erase, restore };
