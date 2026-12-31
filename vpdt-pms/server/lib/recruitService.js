// lib/recruitService.js — Việc làm trên hồ sơ ứng viên dùng chung cho trang công khai và màn Tuyển dụng (v33.52).
'use strict';
const fs = require('fs'), path = require('path');
const store = require('./recruitStore'), R = require('./recruit'), mail = require('./recruitMail');
const { HttpError } = require('./httpErrors');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads'), CV_NAME = /^\/uploads\/(rcv-[a-z0-9-]+\.(?:pdf|docx?|jpe?g|png))$/;
// File CV luôn mang tên rcv-...: lib/fileAuthz.js chỉ mở cho Tuyển dụng.
async function dropCv(url) { const m = CV_NAME.exec(url || ''); if (!m) return true; try { await fs.promises.unlink(path.join(UPLOAD_DIR, m[1])); return true; } catch (err) { if (err.code === 'ENOENT') return true; console.error('⛔ [Tuyển dụng] Không xoá được file CV:', err.message); return false; } }

const now = () => new Date().toISOString();
async function activePolicy() { return (await store.list('policy', { status: ['ACTIVE'], limit: 1 }))[0] || null; }
async function config() { return { ...R.DEFAULT_CONFIG, ...((await store.getByCode('config', 'config'))?.value || {}) }; }
const numbered = async (t, kind) => R.codeOf(R.prefixOf(kind), await t.nextNo(R.prefixOf(kind)));
async function addConsent(t, app, kind, o) { return t.insert('consent', R.makeConsent({ code: await numbered(t, 'XN'), app, kind, at: now(), ...o })); }

// Giới thiệu ứng viên: đã có văn bản áp dụng thì người giới thiệu phải đọc và đồng ý. Chưa chạy schema.sql hoặc chưa có văn bản thì giới thiệu như cũ.
async function referralPolicy() { try { return await activePolicy(); } catch (err) { if (err.status === 503) return null; throw err; } }
async function addReferralConsent(record, policy, user, { ip, ua }) {
  return store.tx(async (t) => {
    const ref = await numbered(t, 'GT'), app = { code: ref, name: record.candidateName, phone: record.candidatePhone, formId: 'GT', formName: 'Giới thiệu ứng viên' };
    const c = await addConsent(t, app, 'REFER', { policy, ip, ua, checks: { agree: true }, giver: { username: user.username, name: user.name || user.username } });
    return { referralCode: ref, consentCode: c.code };
  });
}

// Ứng viên (hoặc Tuyển dụng thay ứng viên, sau khi gọi xác minh) yêu cầu xoá hay rút đồng ý. Hồ sơ rời danh sách tuyển dụng ngay.
// req: yêu cầu "mất mã" có sẵn đã xác minh xong thì dùng tiếp, không tạo số mới.
async function openRequest(t, app, kind, { verified, channel, ip, ua, callNote = '', by = null, req = null }) {
  if (app.stop === 'ERASED') throw new HttpError(409, 'Hồ sơ này đã được xoá');
  if (app.stop === 'ERASE_PENDING') throw new HttpError(409, 'Hồ sơ này đang chờ xoá');
  if (kind === 'WITHDRAW' && app.stop === 'WITHDRAWN') throw new HttpError(409, 'Hồ sơ này đã rút đồng ý trước đó');
  const at = now(), done = kind === 'WITHDRAW', days = (await t.getByCode('config', 'config'))?.value?.eraseDays || R.DEFAULT_CONFIG.eraseDays;
  const r = { ...(req || { code: await numbered(t, 'YC'), at, due: R.addDays(R.vnDay(), days) }), ref: app.code, kind, name: app.name, phone: app.phone, verified, callNote, status: done ? 'DONE' : 'WAIT', prevStop: app.stop || null };
  if (by) Object.assign(r, { verifiedBy: by.username, verifiedByName: by.name || by.username, verifiedAt: at });
  if (done) r.doneAt = at;
  if (req) await t.put('request', r); else await t.insert('request', r);
  await addConsent(t, app, kind, { channel, ip, ua, checks: { confirm: true } });
  await t.put('application', { ...app, stop: done ? 'WITHDRAWN' : 'ERASE_PENDING', requestCode: r.code });
  return r;
}

// Yêu cầu "mất mã" cùng số chưa gắn hồ sơ nào: người này không còn hồ sơ nào khác thì khép lại và xoá luôn tên, số điện thoại.
async function closeLost(t, phones, mine, user, at) {
  for (const phone of phones) if (!(await t.byPhone('application', phone)).length) for (const x of (await t.byPhone('request', phone)).filter(x => !x.ref)) await t.put('request', { ...R.eraseRequest(x, phone), ...(x.status === 'VERIFY' && { status: 'REJECTED', reason: `Hồ sơ đã được xoá theo yêu cầu ${mine.code}`, doneAt: at, by: user.username, byName: user.name || user.username }) });
}
// r.notify: địa chỉ email và file còn phải dọn, chỉ giữ tới khi báo xong. Máy chủ tắt giữa chừng thì jobs/recruitRequestReminder.js làm nốt.
async function finishErase(r) {
  const { email = '', cv, hadCv } = r.notify || {}, cvLeft = cv === undefined ? !!r.notify?.cvLeft : !(await dropCv(cv));
  const sent = await mail.send(email, 'BRGMart đã xoá hồ sơ ứng tuyển của bạn', `Chào bạn,\n\nTheo yêu cầu ${r.code}, BRGMart đã xoá hồ sơ ${r.ref}${hadCv && !cvLeft ? ' và file CV' : ''} vào lúc ${R.showAt(r.doneAt)}.${hadCv && cvLeft ? ' Riêng file CV chưa xoá xong, chúng tôi đang xử lý tiếp.' : ''}\n\nChúng tôi chỉ giữ mã hồ sơ, thời điểm xác nhận và số điện thoại che bớt để chứng minh đã thực hiện yêu cầu.\n\nĐây là email cuối cùng về hồ sơ này. Địa chỉ email của bạn cũng đã được xoá.\n\nBộ phận Tuyển dụng BRGMart`, { status: 'success', badge: 'ĐÃ XOÁ HỒ SƠ' });
  const saved = await store.tx(async (t) => { const { notify, ...x } = await t.get('request', r.id); return t.put('request', { ...x, mail: sent, cvLeft }); });
  // Tin nhắn mẫu cho Tuyển dụng gửi Zalo/SMS: chỉ trả về lần này, không lưu tên.
  return { request: saved, message: sent === 'SENT' ? '' : `BRGMart đã xoá hồ sơ ứng tuyển ${r.ref} của bạn lúc ${R.showAt(r.doneAt)} theo yêu cầu ${r.code}. Bộ phận Tuyển dụng BRGMart.` };
}

// Xoá hẳn. Lấy email ra trước, xoá xong trong CSDL rồi mới gửi báo; gửi lỗi thì Tuyển dụng nhắn thay.
async function eraseNow(requestId, user) {
  const first = await store.getById('request', requestId), referral = require('./recruitReferral'); if (first?.source === 'REFERRAL') { if (first.kind !== 'ERASE' || first.status !== 'WAIT') throw new HttpError(409, 'Yêu cầu này không ở bước chờ xoá, vui lòng tải lại'); return referral.erase(first, user); }
  const held = await store.getByCode('application', first?.ref), phones = []; for (const p of [held?.phone, ...(held?.oldPhones || [])].filter(Boolean)) if (!(await referral.byPhone(p)).length) phones.push(p); // số còn hồ sơ giới thiệu thì giữ yêu cầu mất mã lại để xử lý tiếp
  const at = now(); let email = '', cv = '';
  return finishErase(await store.tx(async (t) => {
    const req = await t.get('request', requestId); if (!req) throw new HttpError(404, 'Không tìm thấy yêu cầu');
    if (req.kind !== 'ERASE' || req.status !== 'WAIT') throw new HttpError(409, 'Yêu cầu này không ở bước chờ xoá, vui lòng tải lại');
    const app = await t.getByCode('application', req.ref); if (!app || app.stop !== 'ERASE_PENDING') throw new HttpError(409, 'Hồ sơ đã đổi trạng thái, vui lòng tải lại');
    email = app.answers?.email || ''; cv = app.cv?.url || '';
    for (const c of await t.byRef('consent', app.code)) await t.put('consent', R.eraseConsent(c));
    let mine = null;
    for (const x of await t.byRef('request', app.code)) { const y = R.eraseRequest(x, app.phone); if (x.id === requestId) mine = Object.assign(y, { status: 'DONE', doneAt: at, by: user.username, byName: user.name || user.username, hadCv: !!cv, notify: { email, cv, hadCv: !!cv, claimedAt: at, tries: 1 } }); await t.put('request', y); }
    await t.put('application', R.eraseApp(app, user, at));
    await closeLost(t, phones, mine, user, at);
    return mine;
  }));
}
// Hồ sơ đã xoá nhưng máy chủ tắt trước khi báo ứng viên hoặc dọn xong file: làm nốt.
async function finishLeftovers(nowMs = Date.now()) {
  const waiting = (r) => r?.notify && nowMs - Date.parse(r.notify.claimedAt || r.doneAt) > 10 * 60e3; let n = 0;
  for (const { id, code } of (await store.list('request', { status: ['DONE'], limit: 1000 })).filter(waiting)) try {
    // Nhận việc trước khi gửi để hai tiến trình không cùng gửi. Quá 3 lần thì thôi: bỏ địa chỉ email, ghi là chưa chắc đã báo được.
    const seen = await store.getById('request', id), cvLeft = seen?.notify?.tries >= 3 && (seen.notify.cvLeft || !(await dropCv(seen.notify.cv)));
    const r = await store.tx(async (t) => {
      const cur = await t.get('request', id); if (!waiting(cur)) return null; const { notify, ...x } = cur;
      if (notify.tries >= 3) { await t.put('request', { ...x, mail: x.mail || (notify.email ? 'UNSURE' : 'NONE'), cvLeft: !!cvLeft }); return null; }
      return t.put('request', { ...cur, notify: { ...notify, tries: (notify.tries || 1) + 1, claimedAt: new Date(nowMs).toISOString() } });
    });
    if (r) { await finishErase(r); n++; }
  } catch (err) { console.error(`⛔ [Tuyển dụng] Chưa báo nốt được yêu cầu ${code}:`, err.message); }
  return n;
}
// Tạo hồ sơ giới thiệu không thành: dòng nhật ký đồng ý vừa ghi không gắn với hồ sơ nào, xoá thông tin cá nhân trong đó.
// Chỉ xoá khi chắc chắn không hồ sơ nào đang dùng mã đó: CSDL có thể đã lưu xong mà phản hồi bị đứt.
async function dropReferralConsents(all) {
  const used = new Set((await require('./recordStore').getAllForCollection('recruitmentReferrals')).map(x => x.consentCode)), codes = all.filter(c => c && !used.has(c)); if (codes.length) await store.tx(async (t) => { for (const code of codes) { const c = await t.getByCode('consent', code); if (c && !c.erased) await t.put('consent', R.eraseConsent(c)); } });
}
async function rejectRequest(requestId, reason, user) {
  let email = ''; const at = now(); if (!reason) throw new HttpError(400, 'Vui lòng ghi lý do');
  const first = await store.getById('request', requestId), g = require('./recruitReferral'), fromReferral = first?.source === 'REFERRAL';
  const work = () => store.tx(async (t) => {
    const req = await t.get('request', requestId); if (!req) throw new HttpError(404, 'Không tìm thấy yêu cầu');
    if (!['WAIT', 'VERIFY'].includes(req.status)) throw new HttpError(409, 'Yêu cầu này đã xử lý xong'); if (req.cleanup) throw new HttpError(409, 'Hồ sơ này đang xoá dở, vui lòng bấm Xoá hồ sơ để làm nốt');
    const app = req.status === 'WAIT' && !fromReferral ? await t.getByCode('application', req.ref) : null;
    if (app?.stop === 'ERASE_PENDING') { email = app.answers?.email || ''; await t.put('application', { ...app, stop: req.prevStop || undefined }); }
    return t.put('request', { ...(req.ref ? req : R.eraseRequest(req)), status: 'REJECTED', reason, doneAt: at, by: user.username, byName: user.name || user.username });
  });
  // Hồ sơ giới thiệu: cho hiện lại TRƯỚC khi khép yêu cầu, lỗi giữa chừng thì yêu cầu vẫn còn để bấm lại.
  const r = !fromReferral ? await work() : await g.alone(first.referralId, async () => {
    const cur = await store.getById('request', requestId); if (cur.status !== 'WAIT') throw new HttpError(409, 'Yêu cầu này đã xử lý xong'); if (cur.cleanup) throw new HttpError(409, 'Hồ sơ này đang xoá dở, vui lòng bấm Xoá hồ sơ để làm nốt');
    email = g.emailOf(await g.one(first.referralId)); await g.restore(cur); return work();
  });
  const sent = await mail.send(email, 'Về yêu cầu xoá hồ sơ ứng tuyển của bạn', `Chào bạn,\n\nBRGMart chưa thực hiện yêu cầu ${r.code} về hồ sơ ${r.ref}.\n\nLý do: ${reason}\n\n${fromReferral ? 'Bạn có thể liên hệ Tuyển dụng BRGMart nếu cần trao đổi thêm.' : 'Bạn có thể gửi lại yêu cầu bất cứ lúc nào bằng mã hồ sơ của mình.'}\n\nBộ phận Tuyển dụng BRGMart`, { badge: 'YÊU CẦU CHƯA THỰC HIỆN' });
  const saved = await store.tx(async (t) => t.put('request', { ...(await t.get('request', requestId)), mail: sent }));
  return { request: saved, message: sent === 'SENT' || !r.ref ? '' : `BRGMart chưa thực hiện yêu cầu ${r.code} về hồ sơ ${r.ref}. Lý do: ${reason}. Bộ phận Tuyển dụng BRGMart.` };
}
module.exports = { UPLOAD_DIR, dropCv, now, activePolicy, config, numbered, addConsent, openRequest, eraseNow, rejectRequest, referralPolicy, addReferralConsent, closeLost, finishErase, finishLeftovers, dropReferralConsents };
