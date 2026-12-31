// lib/recruitMail.js — Email và thông báo của Form Tuyển Dụng (v33.52). Không ghi địa chỉ email hay tên ứng viên ra nhật ký máy chủ.
'use strict';
const { getAppDataValue } = require('./appData');
const { sendMail } = require('./mailer');
const { buildNotificationEmailHtml } = require('./emailTemplate');
const { notifyUsers } = require('./notifications');

// Email gửi ra ngoài chỉ dùng APP_BASE_URL, không lấy tên máy từ yêu cầu của trình duyệt (giả được).
const publicBase = (req) => String(process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '') || (req ? `${req.protocol}://${req.get('host')}` : '');
const CANDIDATE_BRAND = { name: 'BRGMart', sign: 'Bộ phận Tuyển dụng BRGMart' }; // email gửi ứng viên; email nội bộ vẫn là HCRC Workspace
const mailOptions = () => require('../jobs/eventInviteMail').mailOptions();
// Trả về 'SENT' | 'FAILED' | 'NONE' (không có địa chỉ, chưa cấu hình hoặc đang tắt email).
async function send(to, subject, text, { status = 'info', badge = 'TUYỂN DỤNG', url = '', button = '', privateRecipient = true } = {}) {
  const list = [].concat(to).filter(Boolean); if (!list.length) return 'NONE';
  try {
    const options = await mailOptions(); if (!options) return 'NONE';
    const r = await sendMail({ ...options, privateRecipient, to: list, subject, text: url ? `${text}\n\n${button}: ${url}` : text, html: buildNotificationEmailHtml({ status, badge, bodyText: text, ctaUrl: url || undefined, ctaText: button || undefined, brand: privateRecipient ? CANDIDATE_BRAND : null }) });
    return r.simulated ? 'NONE' : r.failed?.length ? 'FAILED' : 'SENT';
  } catch (err) { console.error('⛔ [Tuyển dụng] Gửi email thất bại:', String(err.code || err.responseCode || 'lỗi gửi')); return 'FAILED'; }
}
// Bộ phận Tuyển dụng: người có quyền tuyển dụng; chưa cấp cho ai thì báo quản trị viên.
async function recruiters() {
  const users = ((await getAppDataValue('users')) || []).filter(u => u?.username && u.active !== false), staff = users.filter(u => u.perms?.internalRecruitmentCreate && !u.perms?.admin);
  return staff.length ? staff : users.filter(u => u.perms?.admin);
}
async function tellRecruiters(title, text, { email = true } = {}) {
  try {
    const people = await recruiters(); await notifyUsers(people.map(u => u.username), 'RECRUIT', title, text, '/recruitRequests');
    if (email) await send(people.map(u => u.email), `[HWS] ${title}`, text, { status: 'warning', url: publicBase() ? `${publicBase()}/?gotoModule=internal` : '', button: 'Mở HCRC Workspace', privateRecipient: false });
  } catch (err) { console.error('⛔ [Tuyển dụng] Không báo được Tuyển dụng:', err.message); }
}
module.exports = { send, tellRecruiters, publicBase };
