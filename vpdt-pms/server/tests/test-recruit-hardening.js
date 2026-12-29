// tests/test-recruit-hardening.js — v33.55: dữ liệu lạ từ bên ngoài không làm hỏng màn Tuyển dụng, không làm thoát máy chủ. Route THẬT, kho giả.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), http = require('http');
const { createRunner, assert, assertEqual } = require('./testHarness'), HR = { username: 'hr1', name: 'Phạm Thu Mai', active: true, perms: { internalRecruitmentCreate: true, recruitConsentView: true } }, NV = { username: 'nv', name: 'NV', active: true, perms: {} };
const root = path.join(__dirname, '..');
(async () => {
  const w = await require('./_recruitWorld')([HR, NV]), run = createRunner(), S = require('../lib/recruitService'), G = require('../lib/recruitReferral'), { runRecruitRequestReminder: job } = require('../jobs/recruitRequestReminder');
  const hr = (m, u, b) => w.call('hr1', m, `/api/recruit${u}`, b), lost = (b, ip) => w.call(null, 'POST', '/api/public/recruit/lost', b, ip && { 'X-Forwarded-For': ip });
  const ref = (id, phone, o = {}) => ({ id, jobId: 5, jobTitle: 'Thu ngân', status: 'NEW', referrerUsername: 'nv', referrerName: 'NV', candidateName: `Kiều Thị ${id}`, candidatePhone: phone, candidateEmail: '', cvFileUrl: `/uploads/cv${id}.pdf`, cvFileName: 'cv.pdf', customData: {}, createdAt: '01/12/2026 08:00', ...o });
  await run.run('Loại yêu cầu lạ bị từ chối, không ghi gì', async () => {
    const n = w.db.all('request').length; for (const want of ['constructor', '__proto__', 'toString', 'hasOwnProperty', ['ERASE'], { a: 1 }, null]) assertEqual((await lost({ name: 'Nguyễn An', phone: '0900000201', want })).status, 400, JSON.stringify(want));
    for (const kind of ['constructor', '__proto__', ['ERASE']]) assertEqual((await w.call(null, 'POST', '/api/public/recruit/me/request', { kind, confirm: true, code: 'x', phone: '0900000201' })).error, 'Yêu cầu không hợp lệ'); assertEqual(w.db.all('request').length, n);
  });
  await run.run('Màn Tuyển dụng: loại lạ vẫn vẽ được, số điện thoại gõ tự do không chèn được thẻ', async () => {
    const src = fs.readFileSync(path.join(root, 'public/js/module-tuyendung.js'), 'utf8'), pick = (name) => { const i = src.indexOf(`const ${name} =`); return src.slice(i, src.indexOf('\n', i)); }, c = vm.createContext({});
    vm.runInContext(`${pick('RCR_REQ')}\n${pick('rcrPhone')}\n${pick('rcrReqKind')}\nthis.k = rcrReqKind; this.p = rcrPhone;`, c); assertEqual([c.k({ kind: 'LOST', want: 'constructor' })[0], c.k({ kind: 'ERASE' })[0], c.k({ kind: 'LOST', want: 'WITHDRAW' })[0]].join(), 'Không rõ,Xoá hồ sơ,Rút lại đồng ý');
    assertEqual(c.p('0912345678'), '0912 345 678'); assert(!/[<>"'&]/.test(c.p('<a href="//x">\'&'))); assertEqual(c.p('0912 345 678 (Zalo)'), '0912 345 678 (Zalo)'); assert(!/RCR_REQ\[r\./.test(src));
  });
  await run.run('Giới thiệu: số điện thoại có thẻ hoặc quá dài bị từ chối, số ghi kiểu thường dùng vẫn nhận', async () => {
    const { validateAndPrepareCreate: v } = require('../lib/createValidation'), user = { ...NV, dept: 'A' }, go = (candidatePhone) => { try { return v('recruitmentReferrals', { jobId: 1, candidateName: 'Đỗ Mẫu', candidatePhone, cvFileUrl: '/uploads/a.pdf' }, user, [], { users: [user], depts: ['A'], recruitmentJobs: [{ id: 1, title: 'T', status: 'OPEN' }] }, []).candidatePhone; } catch (e) { return e.status || String(e); } };
    for (const ok of ['0900 000 021 / 0900 000 023', '+84 900 000 021 (Zalo, gọi sau 17h)', '024 3838 1234 máy lẻ 102']) assertEqual(go(ok), ok); assertEqual(go('<a href=//x>'), 400); assertEqual(go('0'.repeat(101)), 400);
  });
  await run.run('Đếm theo dải IPv6: đổi địa chỉ trong cùng dải vẫn bị hỏi mã; dải khác thì không', async () => {
    const st = []; for (let i = 1; i <= 5; i++) st.push((await lost({ name: 'Nguyễn An', phone: `09000003${10 + i}`, want: 'ERASE' }, `2001:db8:1:1::${i}`)).status); assertEqual(st.join(), '200,200,200,428,428'); assertEqual((await lost({ name: 'Nguyễn An', phone: '0900000320', want: 'ERASE' }, '2001:db8:1:2::1')).status, 200);
  });
  await run.run('Mã kiểm tra: không đọc được số từ chữ trong hình; mã lạ kiểu không làm lỗi; nhập đúng thì qua', async () => {
    const C = require('../lib/captcha'), seen = new Set(); for (let i = 0; i < 40; i++) { const { captchaId, svg } = await C.generateCaptcha(); assert(!/<text|>\d+</.test(svg) && !svg.includes(captchaId) && !/NaN|undefined/.test(svg), svg); seen.add(svg); if (!i) { const { code } = w.tokens.get(`captcha:${captchaId}`); assertEqual(await C.verifyCaptcha({ toString: 1 }, 'x'), false); assertEqual(await C.verifyCaptcha(captchaId, code), true); assertEqual(await C.verifyCaptcha(captchaId, code), false); } } assertEqual(seen.size, 40);
  });
  await run.run('Xoá xong mà máy chủ tắt trước khi báo: tự báo và dọn nốt, email không còn giữ lại, Tuyển dụng không thấy phần ghi nhớ', async () => {
    w.referrals = [ref(50, '0900000250', { candidateEmail: 'kieu@example.com' })]; const q = (await hr('POST', '/referrals/50/request', { kind: 'ERASE', checks: [true, true, true], note: 'Gọi' })).row, mails = w.mails.length, tx = require('../lib/recruitStore').tx; let n = 0;
    require('../lib/recruitStore').tx = (f) => { if (++n === 3) return Promise.reject(new Error('mất kết nối')); return tx(f); }; assertEqual((await hr('POST', `/requests/${q.id}/erase`, { confirm: true })).status, 500); require('../lib/recruitStore').tx = tx;
    const row = () => w.db.all('request').find(x => x.id === q.id); assertEqual([row().status, !!row().notify, row().mail].join(), 'DONE,true,'); assert(!JSON.stringify(await hr('GET', '/requests')).includes('kieu@') && !JSON.stringify(await hr('GET', `/requests/${q.id}`)).includes('kieu@'));
    await job(Date.now()); assert(row().notify, 'mới xoá thì để yên, có thể đang gửi'); const before = w.mails.length; await job(Date.now() + 11 * 60e3); assertEqual([row().mail, row().notify, w.mails.length - before].join(), 'SENT,,1'); assert(!JSON.stringify(w.db.rows).includes('kieu@')); await job(Date.now() + 30 * 60e3); assertEqual(w.mails.length - before, 1, 'chỉ báo một lần'); assert(before > mails);
    // Lưu kết quả lỗi mãi: gửi tối đa 3 lần rồi thôi, không giữ email; hai tiến trình cùng chạy chỉ một bên gửi; một yêu cầu lỗi không chặn yêu cầu khác.
    const st = require('../lib/recruitStore'), t0 = Date.now(); await tx(async (t) => t.put('request', { ...(await t.get('request', q.id)), mail: undefined, notify: { email: 'ba@example.com', hadCv: false, claimedAt: new Date(t0).toISOString(), tries: 1 } })); const m0 = w.mails.length;
    await Promise.all([S.finishLeftovers(t0 + 11 * 60e3), S.finishLeftovers(t0 + 11 * 60e3)]); assertEqual(w.mails.length - m0, 1); const put = (o) => tx(async (t) => t.put('request', { ...(await t.get('request', q.id)), ...o })); await put({ mail: undefined, notify: { email: 'ba@example.com', hadCv: false, claimedAt: new Date(t0).toISOString(), tries: 1 } });
    const keep = console.error; console.error = () => {}; for (let h = 1; h <= 5; h++) { let k = 0; st.tx = (f) => (++k === 2 ? Promise.reject(new Error('lỗi lưu')) : tx(f)); await S.finishLeftovers(t0 + h * 3600e3); } st.tx = tx; console.error = keep; assertEqual([w.mails.length - m0, row().mail, row().notify].join(), '3,UNSURE,'); assert(!JSON.stringify(w.db.rows).includes('ba@'));
  });
  await run.run('File CV chưa xoá được thì email không nói là đã xoá', async () => {
    w.referrals = [ref(51, '0900000251', { candidateEmail: 'a51@example.com', cvFileUrl: '/uploads/chung.pdf' }), ref(52, '0900000252', { cvFileUrl: '/uploads/chung.pdf' })]; const erase = async (id) => { const q = (await hr('POST', `/referrals/${id}/request`, { kind: 'ERASE', checks: [true, true, true], note: 'Gọi' })).row; return hr('POST', `/requests/${q.id}/erase`, { confirm: true }); };
    assertEqual((await erase(51)).request.cvLeft, true); const text = JSON.stringify(w.mails.at(-1)); assert(!text.includes('và file CV') && text.includes('file CV chưa xoá xong'), text.slice(0, 900));
    w.referrals.push(ref(53, '0900000253', { candidateEmail: 'a53@example.com' })); assertEqual((await erase(53)).request.cvLeft, false); assert(JSON.stringify(w.mails.at(-1)).includes('và file CV'));
  });
  await run.run('Tạo hồ sơ giới thiệu lỗi: nhật ký đồng ý vừa ghi được xoá thông tin cá nhân', async () => {
    const c = await S.addReferralConsent({ candidateName: 'Phan Thị Mẫu', candidatePhone: '0900000260' }, { no: 1, body: 'x', agree: 'a', keep: 'b', refer: 'c' }, NV, { ip: '1.1.1.1', ua: 'x' }); await S.dropReferralConsents([c.consentCode, 'XN-0']); const s = JSON.stringify(w.db.rows); assert(!s.includes('Phan Thị Mẫu') && !s.includes('0900000260'));
    const d = await S.addReferralConsent({ candidateName: 'Phan Thị Giữ', candidatePhone: '0900000261' }, { no: 1, body: 'x', agree: 'a', keep: 'b', refer: 'c' }, NV, { ip: '1.1.1.1', ua: 'x' }); w.referrals.push(ref(61, '0900000261', d)); await S.dropReferralConsents([d.consentCode]); assert(JSON.stringify(w.db.rows).includes('Phan Thị Giữ'), 'hồ sơ đã tạo thì giữ bằng chứng');
    const src = fs.readFileSync(path.join(root, 'routes/create.js'), 'utf8'); assert(/newConsents\?\.length > 1\) await dropUnusedConsents/.test(src) && /newConsents \|\|= \[\]\)\.push\(record\.consentCode\)/.test(src) && /dropReferralConsents\(req\.newConsents\)/.test(src));
  });
  await run.run('Nhiều người chờ cùng một hồ sơ chỉ giữ một kết nối; lỗi thì người sau vẫn chạy', async () => {
    const rec = require('../lib/recordStore'), real = rec.withAppLock; let now = 0, most = 0; rec.withAppLock = async (k, fn, o) => { assertEqual(o.timeoutMs, 10000); most = Math.max(most, ++now); try { return await fn(); } finally { now--; } };
    const out = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => G.alone(7, async () => { await new Promise(r => setTimeout(r, 1)); if (i % 5 === 0) throw new Error('x'); return i; }))); rec.withAppLock = real; assertEqual([most, out.filter(x => x.status === 'rejected').length, out[29].value].join(), '1,6,29');
  });
  await run.run('Handler async ném lỗi: chỉ yêu cầu đó nhận 500, máy chủ chạy tiếp; handler thường không đổi', async () => {
    require('../lib/asyncRouteGuard').installAsyncRouteGuard(); require('../lib/asyncRouteGuard').installAsyncRouteGuard(); const express = require('express'), app = express(), un = []; process.on('unhandledRejection', (e) => un.push(e));
    app.use(async (q, s, n) => { await null; n(); }); app.get('/a', async () => { throw new Error('x'); }); app.get('/b', (q, s) => s.json({ b: 1 })); app.get('/c', () => { throw new Error('y'); }); app.get('/d', async (q, s) => { s.json({ d: 1 }); throw new Error('sau'); }); app.get('/e', async (q, s, n) => n('route')); app.get('/e', (q, s) => s.json({ e: 2 })); app.get('/f', async () => { throw null; });
    const up = require('multer')(); app.post('/up', (q, s) => { up.single('f')(q, s, async () => { q.body.m.trim(); s.json({ m: q.body.m }); }); }); app.post('/up2', up.none(), (q, s) => s.json({ m: q.body.m })); app.get('/g', async (q, s) => { s.write('nửa'); throw new Error('giữa chừng'); });
    app.use((e, q, s, n) => s.status(500).json({ err: e.message })); const srv = http.createServer(app).listen(0); await new Promise(r => srv.once('listening', r)); const get = async (p) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`); return `${r.status} ${await r.text()}`; }, keep = console.error; console.error = () => {};
    const post = async (p, n) => { const f = new FormData(); for (let i = 0; i < n; i++) f.append('m', 'a'); const x = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: 'POST', body: f }); return `${x.status} ${(await x.json()).m || 'lỗi'}`; }; const ups = [await post('/up', 1), await post('/up', 2), await post('/up2', 1)].join('|'), cut = await Promise.race([get('/g').catch(() => 'ngắt'), new Promise(r => setTimeout(r, 2000, 'treo'))]); const got = []; for (const p of ['/a', '/b', '/c', '/d', '/e', '/f']) got.push(await get(p)); await new Promise(r => setTimeout(r, 20)); console.error = keep; srv.close(); assertEqual(got.join('|'), '500 {"err":"x"}|200 {"b":1}|500 {"err":"y"}|200 {"d":1}|200 {"e":2}|500 {"err":"null"}'); assertEqual([un.length, ups, cut].join(), '0,200 a|500 lỗi|200 a,ngắt');
    const s = fs.readFileSync(path.join(root, 'server.js'), 'utf8'); assert(s.indexOf('installAsyncRouteGuard()') > 0 && s.indexOf('installAsyncRouteGuard()') < s.indexOf('const app = express()'));
  });
  await run.run('Nhật ký: thông tin không phải chữ thì trả 400', async () => {
    const h = require('../routes/systemLog').stack.find(l => l.route?.path === '/' && l.route.methods.post).route.stack[0].handle; for (const k of ['module', 'actionType', 'description', 'status', 'target']) { let code = 0; await h({ body: { module: 'HR', actionType: 'ABC', description: 'x', [k]: { toString: 1 } }, freshUser: NV }, { status(c) { code = c; return this; }, json() {} }); assertEqual(code, 400, k); }
  });
  await run.run('Số điện thoại sau khi xoá chỉ còn 3 số cuối; hồ sơ đã che kiểu cũ vẫn tra cứu được và không lộ 4 số đầu', async () => {
    const R = require('../lib/recruit'); for (const x of ['0912345678', '+84 912 345 678', '0912 *** 678', '*** *** 678', '0912345678 / 0900000001']) assertEqual(R.maskPhone(x), '*** *** 678', x); assertEqual(R.maskPhone('gọi Lan'), ''); assertEqual(R.maskPhone(''), '');
    const { secret, ...k } = R.newSecret(), a = { ...k, stop: 'ERASED', phoneMask: '0912 *** 678' }; assertEqual([R.isOwner(a, secret, '0912345678'), R.isOwner(a, secret, '0912345679'), R.isOwner(a, 'SAI1', '0912345678'), R.isOwner({ ...a, phoneMask: '' }, secret, '0912345678')].join(), 'true,false,false,false');
  });
  run.summary(); setTimeout(() => process.exit(process.exitCode || 0), 50);
})();
