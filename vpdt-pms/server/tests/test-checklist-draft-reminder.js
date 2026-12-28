// tests/test-checklist-draft-reminder.js — v33.36: nhắc bài VSATTP để nháp quá lâu (jobs/checklistDraftReminder.js) và cấu hình ở /api/checklist/draft-reminder. CSDL giả.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), path = require('path'), http = require('http'), express = require('express');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
const U = (username, o = {}) => ({ username, name: username.toUpperCase(), dept: 'Ban Kiểm Soát', posType: 'HO', perms: { checklistAtvstpExecute: true }, active: true, ...o });
const app = {}, R = {}, sent = []; let me, writes = 0;
stub('db', { getPool: async () => { throw new Error('không dùng CSDL'); }, sql: {} });
stub('lib/appData', { getAppDataValue: async (k) => structuredClone(app[k] ?? null), getAppDataValueCached: async (k) => app[k] ?? null, getAllAppData: async () => ({}), setAppDataValueIfMissing: async (k, v) => { if (!(k in app)) app[k] = v; }, withLockedAppDataValue: async (k, fn) => { if (!(k in app)) throw new Error('thiếu khoá'); writes++; return (app[k] = structuredClone(await fn(structuredClone(app[k])))); } });
stub('lib/recordStore', { getAllForCollection: async (c) => structuredClone(R[c] || []), insertRecord: async () => {}, withLockedRecordForCollection: async () => {}, withAppLock: async (k, fn) => fn(), deleteRecordForCollection: async () => {} });
stub('lib/notifications', { notifyUsers: async (who, type, title, message, link) => { sent.push({ who: who.join(), title, message, link }); } });
stub('lib/auth', { requireAuth: (q, r, n) => { q.user = q.freshUser = me; q.allUsers = app.users; n(); }, blockIfMustChangePassword: (q, r, n) => n() });
const job = require('../jobs/checklistDraftReminder'), at = (day, h = 9) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, h, 0); }, run = async (day, h) => { sent.length = 0; return job.runChecklistDraftReminder(at(day, h)); };
const sub = (id, who, started, o = {}) => ({ id, templateId: 1, storeCode: `ST ${id}`, submittedByUsername: who, status: 'DRAFT', startedAt: started, ...o });
const reset = () => { for (const k of Object.keys(app)) delete app[k]; Object.assign(app, { users: [U('ks'), U('ks2'), U('nghi', { active: false }), U('khoa', { moduleAccessClosed: true, perms: { moduleAccess: { checklist: false } } }), U('ad', { perms: { admin: true } })] }); R.checklistTemplates = [{ id: 1, templateKind: 'DEDUCTION' }, { id: 2, templateKind: 'QA' }]; R.checklistSubmissions = []; };
let ok = 0, bad = 0; const test = async (n, fn) => { reset(); try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 7).join('\n')}`); } };
(async () => {
  await test('Đúng người, đúng bài: chỉ bài VSATTP còn nháp từ 2 ngày; gộp một thông báo; bỏ người đã khoá', async () => {
    R.checklistSubmissions = [sub(1, 'ks', '08:00:00 1/3/2027', { evaluatedAt: 'x' }), sub(2, 'ks', '08:00:00 28/02/2027'), sub(3, 'ks2', '23:00:00 02/03/2027'), sub(4, 'ks2', '08:00:00 01/03/2027', { templateId: 2 }), sub(5, 'ks2', '08:00:00 01/02/2027', { status: 'SUBMITTED' }), sub(6, 'nghi', '08:00:00 01/02/2027'), sub(7, 'khoa', '08:00:00 01/02/2027'), sub(8, 'ks2', '')];
    assert.deepStrictEqual(await run('2027-03-03'), { sent: 1 }); assert.strictEqual(sent[0].who, 'ks'); assert.match(sent[0].title, /2 bài VSATTP/); assert.match(sent[0].message, /^ST 2: 3 ngày; ST 1: 2 ngày, đã đánh giá xong\./); assert.strictEqual(sent[0].link, '/tab/checklist');
  });
  await test('Trước 08:00 chưa gửi; mỗi ngày một lượt; nhắc lại sau 2 ngày; nộp hoặc huỷ rồi thì thôi', async () => {
    R.checklistSubmissions = [sub(1, 'ks', '08:00:00 01/03/2027')]; await run('2027-03-03', 7); assert.strictEqual(sent.length, 0); await run('2027-03-03'); assert.strictEqual(sent.length, 1); await run('2027-03-03', 10); assert.strictEqual(sent.length, 0); await run('2027-03-04'); assert.strictEqual(sent.length, 0); await run('2027-03-05'); assert.strictEqual(sent.length, 1);
    R.checklistSubmissions = []; await run('2027-03-07'); assert.strictEqual(sent.length, 0); assert.deepStrictEqual(app.checklistDraftReminder.told, {});
  });
  await test('Cấu hình: chỉ quản trị viên; số sai bị chặn; tắt thì không gửi, đổi số ngày có tác dụng', async () => {
    const x = express(); x.use(express.json()); x.use('/c', require('../routes/checklist')); const s = http.createServer(x); await new Promise(r => s.listen(0, '127.0.0.1', r)); const call = async (who, body) => { me = app.users.find(u => u.username === who); const r = await fetch(`http://127.0.0.1:${s.address().port}/c/draft-reminder`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, ...(await r.json()) }; };
    assert.strictEqual((await call('ks')).status, 403); assert.strictEqual((await call('ks', { enabled: true, days: 1, repeat: 1 })).status, 403); assert.deepStrictEqual((await call('ad')).config, { enabled: true, days: 2, repeat: 2 }); for (const days of ['', 0, 31, 1.5, 'x']) assert.strictEqual((await call('ad', { enabled: true, days, repeat: 1 })).status, 400, String(days));
    R.checklistSubmissions = [sub(1, 'ks', '08:00:00 01/03/2027')]; assert.strictEqual((await call('ad', { enabled: false, days: 1, repeat: 1 })).status, 200); await run('2027-03-03'); assert.strictEqual(sent.length, 0); await call('ad', { enabled: true, days: '3', repeat: '1' }); await run('2027-03-03'); assert.strictEqual(sent.length, 0); await run('2027-03-04'); assert.strictEqual(sent.length, 1); await run('2027-03-05'); assert.strictEqual(sent.length, 1); s.close();
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
