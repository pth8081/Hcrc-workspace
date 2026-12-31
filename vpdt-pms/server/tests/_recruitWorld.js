// Máy chủ thật của Form Tuyển Dụng (route công khai + route nội bộ + trang), kho dữ liệu và email giả. Dùng cho test-recruit-*.js.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64); process.env.APP_BASE_URL = 'https://hws.example.com';
const path = require('path'), http = require('http');
module.exports = async function world(users) {
  const w = { user: null, mails: [], bells: [], logs: [], mailFail: false, owners: {}, users }, stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
  w.db = require('./_recruitStoreStub')(); const tokens = new Map();
  stub('lib/ephemeralStore', { setToken: async (k, v) => { tokens.set(k, v); }, peekToken: async (k) => tokens.get(k) || null, consumeToken: async (k) => { const v = tokens.get(k); tokens.delete(k); return v || null; }, deleteToken: async (k) => { tokens.delete(k); }, bumpToken: async (k, ttl, by = 1) => { const n = (Number(tokens.get(k)) || 0) + by; tokens.set(k, n); await new Promise(r => setTimeout(r, 3)); return n; } }); w.tokens = tokens;
  stub('lib/appData', { getAppDataValue: async (k) => (k === 'users' ? users : null), getAppDataValueCached: async () => null });
  stub('lib/notifications', { notifyUsers: async (to, type, title, text, link) => { w.bells.push({ to, title, text, link }); } });
  stub('jobs/eventInviteMail', { mailOptions: async () => ({}) });
  stub('lib/mailer', { sendMail: async (m) => { if (w.mailFail) throw new Error('SMTP lỗi'); w.mails.push(m); return { sent: m.to }; } });
  stub('lib/systemLogStore', { insertSystemLog: async (l) => { w.logs.push(l); } });
  stub('lib/uploadedFiles', { getFileUrlOwners: async (l) => new Map(l.filter(x => w.owners[x]).map(x => [x, w.owners[x]])), recordUploadedFile: async () => {} });
  stub('lib/uploadRateLimiter', (q, r, n) => n());
  stub('lib/recordActions', { canCreateHrProcess: (u) => !!u.perms?.hrOnboardingManage, canManageRecruitment: (u) => !!(u.perms?.admin || u.perms?.internalRecruitmentCreate) });
  stub('lib/recordViewScope', { hasModuleAccessServer: (u, k) => u.perms?.moduleAccess?.[k] !== false });
  w.referrals = []; w.unlinked = []; const copy = (x) => JSON.parse(JSON.stringify(x));
  stub('lib/recordStore', {
    withAppLock: (k, fn) => { const run = (w.locks?.[k] || Promise.resolve()).then(fn); (w.locks ||= {})[k] = run.catch(() => {}); return run; },
    getAllForCollection: async (c) => copy(c === 'recruitmentReferrals' || !c ? w.referrals : (w.rec?.[c] || [])), collectRecordFileUrls: (x) => new Set(JSON.stringify(x).match(/\/uploads\/[\w.-]+/g) || []), unlinkUnreferencedUploads: async (s) => { const l = [...s]; w.unlinked.push(...l.filter(f => !JSON.stringify(w.referrals).includes(f))); return { removed: l, kept: l.filter(f => JSON.stringify(w.referrals).includes(f)) }; },
    withLockedRecordForCollection: async (c, id, fn) => { if (c === 'hrProcesses') { const l = w.rec.hrProcesses, i = l.findIndex(x => x.id === id); if (i < 0) throw new Error('không có dòng'); l[i] = copy(await fn(copy(l[i]))); return copy(l[i]); } if (w.failReferral) throw new Error('lỗi ghi giả lập'); const i = w.referrals.findIndex(x => x.id === id); w.referrals[i] = copy(await fn(copy(w.referrals[i]))); return copy(w.referrals[i]); }
  });
  stub('lib/auth', { requireAuth: (req, res, next) => { const h = req.get('x-user'), u = h ? users.find(x => x.username === h) : w.user; if (!u) return res.status(401).json({ error: 'Chưa đăng nhập' }); req.freshUser = u; next(); }, blockIfMustChangePassword: (q, r, n) => n() });
  const express = require('express'), app = express(); app.use(express.json({ limit: '5mb' })); app.set('trust proxy', 1);
  app.use('/api/public/recruit', require('../routes/recruitPublic')); app.use('/api/recruit', require('../routes/recruit')); app.get('/ung-tuyen/:slug', require('../lib/recruitPage')); app.use(express.static(path.join(__dirname, '../public'), { index: false }));
  w.server = http.createServer(app); await new Promise(r => w.server.listen(0, '127.0.0.1', r)); w.base = `http://127.0.0.1:${w.server.address().port}`;
  w.call = async (user, method, url, body, headers = {}) => { const r = await fetch(w.base + url, { method, headers: { ...(user && { 'x-user': user }), ...(body && !(body instanceof FormData) && { 'Content-Type': 'application/json' }), ...headers }, body: body instanceof FormData ? body : body && JSON.stringify(body) }), d = await r.json().catch(() => ({})); return { status: r.status, ...d }; };
  w.apply = (slug, data, cv, ip = '10.0.0.1') => { const f = new FormData(); f.append('data', JSON.stringify(data)); if (cv) f.append('cv', new Blob([cv.data]), cv.name); return w.call(null, 'POST', `/api/public/recruit/form/${slug}/apply`, f, { 'X-Forwarded-For': ip }); };
  return w;
};
