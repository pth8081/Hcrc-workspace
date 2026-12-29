// jobs/eventInviteMail.js — v33.31: mỗi phút xem lịch họp, lịch xe có gì cần báo (mới đặt, được duyệt, đổi, huỷ, sắp đến giờ)
// rồi gửi email và thông báo ở chuông. Quy tắc báo ai, báo gì nằm ở lib/eventInvite.js. Chỉ chạy ở một tiến trình (server.js).
'use strict';
const inv = require('../lib/eventInvite');
const { getAppDataValue } = require('../lib/appData');
const { getUpcomingEvents, withLockedRecordForCollection } = require('../lib/recordStore');
const { sendMail, resolveEncryption, resolveGraphOption, resolveEwsOption, buildReminderEmailLink, buildReminderEmailUrl } = require('../lib/mailer');
const { buildNotificationEmailHtml } = require('../lib/emailTemplate');
const { decryptSecret } = require('../lib/emailCrypto');
const { insertSystemLog } = require('../lib/systemLogStore');
const { isUserOptedOutOfEmailModule } = require('../lib/notifyEmailModulesGate');
const { notifyUsers } = require('../lib/notifications');

async function mailOptions() {
  const c = (await getAppDataValue('emailConfig')) || {};
  if (c.enabled === false) return null;
  let user = null, pass = null;
  if (c.smtpAuthEnabled && c.smtpUser && c.smtpPassEnc) {
    try { user = c.smtpUser; pass = decryptSecret(c.smtpPassEnc); } catch (err) { user = null; console.error('⛔ [Lịch họp, lịch xe] Không giải mã được mật khẩu SMTP:', err.message); }
  }
  return { host: c.smtpHost, port: c.smtpPort, encryption: resolveEncryption(c), user, pass, from: c.senderEmail, allowSelfSigned: !!c.smtpAllowSelfSigned, graph: resolveGraphOption(c), ews: resolveEwsOption(c) };
}

// Trả về danh sách người còn phải gửi lại (gửi lỗi); rỗng là xong.
async function deliver(kind, item, job, users, options, now) {
  const cfg = inv.KINDS[kind], msg = inv.message(kind, job.type, item, users, now);
  const people = job.to.map(u => users.find(x => x.username === u)).filter(u => u && u.active !== false);
  if (!job.tries) await notifyUsers(people.map(u => u.username), 'EVENT', msg.bell.title, msg.bell.text, `/${cfg.tab}`).catch(e => console.error('⛔ [Lịch họp, lịch xe] Không tạo được thông báo:', e.message));
  if (!options) return [];
  const wanted = people.filter(u => !isUserOptedOutOfEmailModule(u, cfg.module)), mailable = wanted.filter(u => u.email), noMail = wanted.filter(u => !u.email);
  let failed = [], simulated = false;
  if (mailable.length) {
    try {
      const r = await sendMail({
        ...options, to: mailable.map(u => u.email), subject: msg.subject, text: `${msg.text}${buildReminderEmailLink(cfg.tab, item.code)}`,
        html: buildNotificationEmailHtml({ status: msg.status, badge: msg.badge, bodyText: msg.text, ctaUrl: buildReminderEmailUrl(cfg.tab, item.code) })
      });
      simulated = !!r.simulated;
      const bad = new Set((r.failed || []).map(f => (typeof f === 'string' ? f : f.email || f.to)));
      failed = simulated ? [] : mailable.filter(u => bad.has(u.email));
    } catch (err) { failed = mailable; console.error('⛔ [Lịch họp, lịch xe] Gửi email thất bại:', err.message); }
  }
  await insertSystemLog({
    username: 'system_scheduler', fullName: 'Hệ Thống (Tự Động)', ipAddress: 'SERVER (Scheduled Job)', module: cfg.module, actionType: `EVENT_${job.type}`, targetObject: item.code,
    description: `${msg.badge} [${item.code}]: ${simulated ? 'mô phỏng gửi' : 'đã gửi'} ${mailable.length - failed.length}/${mailable.length} email${failed.length ? `, lỗi: ${failed.map(u => u.username).join(', ')}` : ''}${noMail.length ? `, chưa khai email: ${noMail.map(u => u.username).join(', ')}` : ''}`.slice(0, 1000),
    status: failed.length || noMail.length ? 'WARNING' : 'SUCCESS'
  }).catch(e => console.error('⛔ [Lịch họp, lịch xe] Không ghi được nhật ký:', e.message));
  return failed.map(u => u.username);
}

let running = false;
async function runEventInviteMail(now = Date.now()) {
  if (running) return 0;
  running = true;
  let sent = 0;
  try {
    let users = null, options;
    for (const kind of Object.keys(inv.KINDS)) {
      const due = (row) => (row?.invite?.out || []).some(j => !(j.next > now));
      const rows = (await getUpcomingEvents(kind, now)).filter(row => due(row) || inv.plan(kind, row, now));
      if (!rows.length) continue;
      if (!users) { users = (await getAppDataValue('users')) || []; options = await mailOptions(); }
      const one = async (row) => {
        try {
          // Tính lại trên bản đang khoá: lịch có thể vừa đổi sau lúc đọc danh sách.
          const item = await withLockedRecordForCollection(kind, row.id, (it) => { const p = inv.plan(kind, it, now); if (p) it.invite = p.invite; return it; });
          for (const job of (item.invite?.out || []).filter(j => !(j.next > now))) {
            // Gửi lại mà lịch đã đổi trạng thái, đổi giờ hoặc đã qua giờ thì bỏ, gửi nữa chỉ gây rối.
            const to = job.tries ? (inv.vnTime(item.startTime) <= now ? [] : inv.stillFor(kind, item, job)) : job.to;
            const again = to.length ? await deliver(kind, item, { ...job, to }, users, options, now) : [];
            const key = JSON.stringify(job);
            await withLockedRecordForCollection(kind, row.id, (it) => {
              const out = [...(it.invite?.out || [])], i = out.findIndex(x => JSON.stringify(x) === key);
              if (i >= 0) { if (again.length && job.tries + 1 < inv.MAX_TRIES) out[i] = { ...job, to: again, tries: job.tries + 1, next: now + Math.min(2 ** job.tries, 30) * 60000 - 5000 }; else out.splice(i, 1); it.invite.out = out; }
              return it;
            });
            sent++;
          }
        } catch (err) { console.error(`⛔ [Lịch họp, lịch xe] ${kind} ${row?.code || row?.id}:`, err.message); }
      };
      // Bốn lịch một lúc: một lịch đông người hoặc máy chủ mail chậm không làm trễ lời nhắc của lịch khác.
      let next = 0;
      await Promise.all(Array.from({ length: 4 }, async () => { while (next < rows.length) await one(rows[next++]); }));
    }
  } catch (err) { console.error('⛔ jobs/eventInviteMail:', err.message); } finally { running = false; }
  return sent;
}
module.exports = { runEventInviteMail, mailOptions };
