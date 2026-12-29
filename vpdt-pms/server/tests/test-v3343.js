// v33.43 — Mua Hàng (bản điều khoản cũ), Văn Phòng Phẩm (đăng ký lại, chưa mở, chưa có giá), Checklist (báo kết quả, nhắc hạn).
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), path = require('path');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
const app = {}, R = {}, sent = []; let failSend = false;
stub('db', { getPool: async () => { throw new Error('không dùng CSDL'); }, sql: {} });
stub('lib/appData', { getAppDataValue: async k => structuredClone(app[k] ?? null), getAppDataValueCached: async k => app[k] ?? null, getAllAppData: async () => structuredClone(app), setAppDataValueIfMissing: async (k, v) => { if (!(k in app)) app[k] = v; }, withLockedAppDataValue: async (k, fn) => { app[k] = await fn(structuredClone(app[k])); return app[k]; } });
stub('lib/recordStore', { getAllForCollection: async c => structuredClone(R[c] || []), insertRecord: async () => {}, withAppLock: async (k, fn) => fn(), deleteRecordForCollection: async () => {},
  withLockedRecordForCollection: async (c, id, fn) => { const i = R[c].findIndex(x => x.id === id); return (R[c][i] = await fn(structuredClone(R[c][i]))); } });
stub('lib/notifications', { notifyUsers: async (who, type, title, message) => { if (failSend) throw new Error('hỏng'); sent.push({ who: [...who].sort().join(), title, message }); } });
let me; stub('lib/auth', { requireAuth: (q, r, n) => { q.user = q.freshUser = me; q.allUsers = app.users; n(); }, blockIfMustChangePassword: (q, r, n) => n() });
const RB = require('../lib/vendorRebate'), VC = require('../lib/vppCatalog'), RA = require('../lib/recordActions'), { validateAndPrepareCreate } = require('../lib/createValidation');
const { localDateStr } = require('../lib/attendance'), job = require('../jobs/checklistDeadlineReminder');
const plus = n => { const d = new Date(); d.setDate(d.getDate() + n); return localDateStr(d); };
const err = f => { try { f(); return null; } catch (e) { return e; } };
let ok = 0, bad = 0; const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 6).join('\n')}`); } };
(async () => {
  await test('Mua Hàng: bản cũ tính được tới trước ngày hiệu lực của bản mới', () => {
    const T = (id, version, status, effectiveFrom, history) => ({ id, vendorId: 1, termCode: 'A', version, status, effectiveFrom, history });
    const act = { action: 'ACTIVATED' }, by = id => ({ action: 'ARCHIVED', detail: `Tự lưu trữ khi kích hoạt bản mới hơn (#${id})` }), W = (t, all) => RB.calculableWindow(t, all);
    const v1 = T(1, 1, 'ARCHIVED', '2026-01-01', [act, by(2)]), v2 = T(2, 2, 'ACTIVE', '2026-07-01', [act, { action: 'CLONED' }, act]);
    assert.deepStrictEqual(W(v1, [v1, v2]), { ok: true, until: '2026-06-30' }); assert.deepStrictEqual(W(v2, [v1, v2]), { ok: true, until: null });
    // Nhân bản hai lần từ v1: hai bản cùng số 2, bản đầu bị bản sau thay.
    const a = T(2, 2, 'ARCHIVED', '2026-04-01', [act, { action: 'CLONED' }, act, by(3)]), b = T(3, 2, 'ACTIVE', '2026-07-01', [act, { action: 'CLONED' }, act]);
    assert.strictEqual(W(a, [v1, a, b]).until, '2026-06-30'); assert.strictEqual(W(v1, [v1, a, b]).until, '2026-03-31');
    assert.strictEqual(W(T(1, 1, 'ARCHIVED', '2026-01-01', [act, { action: 'ARCHIVED' }]), [v2]).ok, false, 'tự tay lưu trữ');
    assert.strictEqual(W(T(9, 2, 'ARCHIVED', '2026-01-01', [act, by(2), { action: 'CLONED' }, { action: 'ARCHIVED' }]), [v2]).ok, false, 'nháp chưa từng dùng'); assert.strictEqual(W(T(9, 2, 'DRAFT', '2026-01-01', []), []).ok, false);
    const ex = { action: 'EXPIRED', time: '08:00:00 05/04/2026' };
    assert.deepStrictEqual(W(T(3, 1, 'EXPIRED', '2026-01-01', [act, ex]), []), { ok: true, until: '2026-04-05' });
    assert.strictEqual(W(T(3, 1, 'ARCHIVED', '2026-01-01', [act, ex, { action: 'ARCHIVED' }]), []).until, '2026-04-05', 'hết hạn rồi lưu trữ giữ mốc hết hạn');
  });
  const user = { username: 'nv', name: 'NV', dept: 'Kế Toán', active: true, perms: { vppRegisterCreate: true } };
  const period = (o = {}) => ({ id: 9, code: 'K', name: 'Kỳ', status: 'OPEN', startDate: '', endDate: '', catalogItems: [{ code: 'B', name: 'Bút', unit: 'Cái', price: 5000 }, { code: 'G', name: 'Giấy', unit: 'Ram', price: null }], perPersonBudget: 10000, deptHeadcounts: { 'Kế Toán': 1 }, ...o });
  const create = (regs, p) => validateAndPrepareCreate('vppRegistrations', { code: 'X', dept: 'Kế Toán', periodId: 9, items: [{ name: 'Bút', qty: 1 }] }, user, regs, { vppPeriods: [p], users: [user], formTemplates: {} });
  await test('VPP: huỷ rồi đăng ký lại được, đang có hồ sơ thì không; kỳ chưa mở bị chặn', async () => {
    const reg = status => ({ id: 1, periodId: 9, creator: 'nv', dept: 'Kế Toán', status, items: [] });
    assert.ok(await create([reg('CANCELLED')], period())); assert.throws(() => create([reg('PENDING')], period()), /đã có đăng ký/);
    assert.throws(() => create([], period({ startDate: plus(1) })), /bắt đầu từ/); assert.ok(create([], period({ startDate: plus(0) })));
    assert.strictEqual(VC.computeEligibleUnregisteredUsers([user], [reg('CANCELLED')], 9, []).length, 1); assert.strictEqual(VC.computeEligibleUnregisteredUsers([user], [reg('DRAFT')], 9, []).length, 0);
  });
  await test('VPP: hàng chưa có giá không lọt ngân sách; bổ sung giá rồi thì gửi được', () => {
    const item = (name, price, qty = 1) => ({ id: 2, creator: 'nv', dept: 'Kế Toán', periodId: 9, status: 'DRAFT', items: [{ name, price, qty }], history: [] });
    const send = (it, p, sib = []) => err(() => RA.submitVppRegistration(user, it, p, sib, []));
    assert.match(send(item('Giấy', null), period()).message, /Chưa có đơn giá của: Giấy/);
    const priced = period({ catalogItems: [{ name: 'Giấy', price: 4000 }] }), it = item('Giấy', null, 2);
    assert.strictEqual(send(it, priced), null); assert.strictEqual(it.items[0].price, 4000); assert.strictEqual(it.status, 'PENDING');
    assert.match(send(item('Giấy', null, 3), priced).message, /không đủ/); assert.match(send(item('Giấy', null, 2), priced, [{ items: [{ name: 'Giấy', price: null, qty: 1 }] }]).message, /không đủ/);
    assert.strictEqual(send(item('Giấy', null), period({ perPersonBudget: null })), null, 'không đặt ngân sách thì gửi như cũ'); assert.strictEqual(send(item('Quà', 0), period({ catalogItems: [{ name: 'Quà', price: 0 }] })), null);
    assert.match(send(item('Bút', 5000), period({ startDate: plus(2) })).message, /chưa gửi được/);
  });
  const ST = 'Siêu thị Mẫu', U = (username, o) => ({ username, name: username, dept: ST, posType: 'STORE', active: true, perms: {}, ...o });
  const P = { checklistExecute: true };
  const users = [U('gd', { jobTitle: 'Giám đốc siêu thị', perms: P }), U('tn', { jobTitle: 'Thu ngân', perms: P }), U('cu', { jobTitle: 'Giám đốc siêu thị', active: false }), U('khac', { jobTitle: 'Cửa hàng trưởng', dept: 'Siêu thị B' }), U('ks', { dept: 'Kiểm Soát', posType: 'HO', perms: { checklistAtvstpExecute: true } })];
  const tpl = { id: 1, templateKind: 'DEDUCTION', templateType: 'CONTROL_AUDIT', isAtvstp: true, status: 'ACTIVE', templateName: 'VSATTP', categories: [{ id: 1, name: 'Kho', maxDeduction: 50, subItems: [{ id: 1, name: 'Kệ', criteria: [{ id: 11, text: 'Kệ bẩn' }, { id: 12, text: 'Nền ướt' }] }] }] };
  const sub = (o = {}) => ({ id: 5, templateId: 1, templateName: 'VSATTP', templateType: 'CONTROL_AUDIT', storeCode: ST, submittedByUsername: 'ks', status: 'SUBMITTED', deductions: [{ criteriaId: 11, deductedPoints: 5, deadline: '2027-03-10' }, { criteriaId: 12, deductedPoints: 0, deadline: '2027-03-01' }], ...o });
  const at = (d, h = 9) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`), run = async (d, h) => { sent.length = 0; await job.runChecklistDeadlineReminder(at(d, h)); return sent; };
  const reset = (subs) => { for (const k of Object.keys(app)) delete app[k]; Object.assign(app, { users }); R.checklistTemplates = [tpl]; R.checklistSubmissions = subs; };
  await test('Checklist: nhắc trước hạn một lần, quá hạn một lần có cả người đánh giá, đúng siêu thị', async () => {
    reset([sub()]);
    assert.strictEqual((await run('2027-03-08')).length, 0); assert.strictEqual((await run('2027-03-09', 7)).length, 0);
    await run('2027-03-09'); assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].who, 'gd'); assert.match(sent[0].title, /1 mục checklist cần khắc phục trước 10\/03\/2027/);
    assert.strictEqual((await run('2027-03-09', 15)).length, 0); assert.strictEqual((await run('2027-03-10')).length, 0);
    await run('2027-03-11'); assert.strictEqual(sent[0].who, 'gd,ks'); assert.match(sent[0].title, /quá hạn/); assert.strictEqual((await run('2027-03-12')).length, 0);
    reset([sub()]); assert.strictEqual((await run('2027-04-30')).length, 0, 'dữ liệu cũ không dồn thông báo');
    reset([sub({ storeResponseText: 'Đã sửa' })]); assert.strictEqual((await run('2027-03-09')).length, 0); reset([sub({ status: 'DRAFT' })]); assert.strictEqual((await run('2027-03-09')).length, 0);
    reset([sub()]); app[job.CONFIG_KEY] = { enabled: false, before: 1 }; assert.strictEqual((await run('2027-03-09')).length, 0);
    // Lần chạy đầu: hạn đã qua chỉ ghi nhận. Đổi số ngày nhắc qua lại không báo lần hai. Bài siêu thị tự làm không nhắc.
    reset([sub()]); assert.strictEqual((await run('2027-03-11')).length, 0); assert.strictEqual((await run('2027-03-12')).length, 0);
    reset([sub()]); app[job.CONFIG_KEY] = { enabled: true, before: 5 }; assert.strictEqual((await run('2027-03-06')).length, 1); app[job.CONFIG_KEY].before = 1; await run('2027-03-07'); app[job.CONFIG_KEY].before = 5; assert.strictEqual((await run('2027-03-08')).length, 0);
    reset([sub({ templateType: 'STORE_SELF' })]); assert.strictEqual((await run('2027-03-09')).length, 0);
    assert.throws(() => job.cleanConfig({ before: '' }), /0 đến 14/);
  });
  await test('Checklist: chọn đúng người nhận ở siêu thị', () => {
    const { storeRecipients: R1 } = require('../lib/checklistFollowup'), pick = (us, d = {}) => { const x = R1(ST, us, d); return `${x.to.join()}|${x.canRespond}`; };
    const gd = U('gd', { jobTitle: 'Giám đốc siêu thị' }), tn = U('tn', { jobTitle: 'Thu ngân', perms: P }), bv = U('bv', { jobTitle: 'Bảo vệ' }), ql = U('ql', { jobTitle: 'Quản lý ST', perms: P });
    assert.strictEqual(pick([{ ...gd, perms: P }, tn, bv]), 'gd|true'); assert.strictEqual(pick([gd, tn, bv]), 'gd,tn|true', 'giám đốc không phản hồi được thì báo thêm người có quyền'); assert.strictEqual(pick([gd, bv]), 'gd|false');
    assert.strictEqual(pick([ql, tn, bv], { attendanceFlow: { storeLevels: [{ titles: [], usernames: ['ql'] }] } }), 'ql|true', 'người chỉ định đích danh'); assert.strictEqual(pick([bv]), '|false');
    assert.strictEqual(pick([{ ...gd, perms: { ...P, moduleAccess: { checklist: false } } }, tn]), 'tn|true', 'tắt module thì không báo');
  });
  await test('Checklist: nộp bài thì siêu thị được báo; gửi thông báo hỏng vẫn nộp được', async () => {
    const http = require('http'), express = require('express'), x = express(); x.use(express.json()); x.use('/c', require('../routes/checklist'));
    const s = http.createServer(x); await new Promise(r => s.listen(0, '127.0.0.1', r)); me = users[4];
    const fin = async () => { reset([sub({ status: 'DRAFT', rev: 0 })]); sent.length = 0; const r = await fetch(`http://127.0.0.1:${s.address().port}/c/submissions/5/finalize`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"rev":0}' }); const b = await r.json(); await new Promise(z => setTimeout(z, 60)); return [r.status, b]; };
    let [st, b] = await fin(); assert.strictEqual(st, 200, JSON.stringify(b)); assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].who, 'gd'); assert.match(sent[0].message, /1 mục cần khắc phục, hạn sớm nhất 10\/03\/2027/);
    failSend = true; [st] = await fin(); assert.strictEqual(st, 200); s.close();
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
