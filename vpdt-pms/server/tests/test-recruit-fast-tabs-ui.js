// tests/test-recruit-fast-tabs-ui.js — v33.70: Quản Lý Ứng Viên hiện ngay dữ liệu lần trước, cập nhật ngầm, không đè chữ đang gõ. Máy chủ giả trả chậm. SHOT_DIR để lưu ảnh.
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 9938, HR = { username: 'hr1', name: 'Phạm Thu Mai', dept: 'Phòng Nhân Sự', posType: 'HO', perms: { internalRecruitmentCreate: true, recruitConsentView: true }, active: true, totpEnabled: true };
(async () => {
  const server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, createMockState({ depts: ['Phòng Nhân Sự'], stores: [], users: [HR], recruitmentJobs: [], recruitmentReferrals: [] })), errors = [], run = createRunner(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(5000); await page.setViewportSize({ width: 1440, height: 900 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.evaluate(() => {
    const app = (i, name) => ({ id: i, code: `UT-${i}`, rev: 1, name, phone: `090000000${i}`, formId: 1, formName: 'Khai trương', mode: 'form', status: 'NEW', note: '', createdAt: '2026-12-29T03:00:00Z', fields: [], answers: { position: 'Thu ngân', area: 'Hà Nội', worktime: 'Ca sáng' }, policyNo: null, consentCode: 'X' });
    const S = window.__S = { delay: 0, fail: 0, calls: [], app, apps: [app(1, 'Nguyễn Văn Mẫu')], forms: [], reqs: { rows: [], config: { eraseDays: 3 }, today: '2026-12-30' }, log: { rows: [], total: 0, forms: [], policies: [] } }, prev = window.fetch, J = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });
    window.fetch = async (u, o = {}) => {
      const m = /^\/api\/recruit(\/[^?]*)/.exec(String(u)); if (!m) return prev(u, o); const p = m[1], method = o.method || 'GET'; S.calls.push(`${method} ${p}`);
      if (/request$/.test(p)) { S.apps = S.apps.filter(x => x.id !== Number(p.split('/')[2])); return J({ row: { id: 9, code: 'YC-9' } }); }
      if (p === '/requests/9') return J({ error: 'Không có' }, 404);
      if (method === 'POST') { await new Promise(r => setTimeout(r, S.delay / 4)); const a = S.apps.find(x => x.id === Number(p.split('/')[2])); Object.assign(a, JSON.parse(o.body), { rev: a.rev + 1 }); return J({ row: a }); }
      const out = JSON.stringify({ '/summary': { newApps: 1, openRequests: 0, canLog: true, config: {} }, '/applications': { rows: S.apps, capped: false }, '/forms': { rows: S.forms, baseFields: [], policy: null, requirePolicy: false, canLog: true }, '/requests': S.reqs, '/consents': S.log, '/policies': { rows: [], template: {} } }[p]); // chụp dữ liệu lúc nhận yêu cầu
      if (S.fail) return J({ error: 'Máy chủ bận' }, S.fail); if (S.delay) await new Promise(r => setTimeout(r, S.delay)); return new Response(out, { status: 200 });
    };
  });
  const text = (s = '#rcrBody') => page.evaluate(q => document.querySelector(q)?.innerText || '', s), set = (o) => page.evaluate(x => Object.assign(window.__S, x), o), calls = (p) => page.evaluate(x => window.__S.calls.filter(c => c === x).length, p), calm = () => page.waitForFunction(() => !document.querySelector('#rcrBody').hasAttribute('aria-busy')), wait = (t, s = '#rcrBody') => page.waitForFunction(([x, q]) => document.querySelector(q).innerText.includes(x), [t, s]);
  // Bấm tab rồi đọc ngay trong cùng nhịp, trước khi máy chủ kịp trả lời.
  const click = (t) => page.evaluate(x => { document.querySelector(`#rcrTabs [data-arg0=${x}]`).click(); return { body: document.querySelector('#rcrBody').innerText, fresh: document.querySelector('#rcrFresh').innerText }; }, t);
  const add = (i, name) => page.evaluate(([n, x]) => { window.__S.apps = [window.__S.app(n, x), ...window.__S.apps]; }, [i, name]);

  await run.run('Mở màn thì tải sẵn; bấm tab hiện ngay, không đợi máy chủ, cập nhật ngầm một lượt', async () => {
    await page.evaluate(async (y) => { await proceedAfterAuth(y); await switchTab('internal'); setInternalSubTab('RECRUITMENT'); setRecruitmentTab('MANAGE'); }, HR); await page.waitForFunction(() => rcr.apps && rcr.forms && rcr.reqs); assertEqual(await calls('GET /applications'), 1);
    await set({ delay: 700 }); await add(2, 'Trần Thị Mới'); const a = await click('APP'); assert(a.body.includes('Nguyễn Văn Mẫu') && !a.body.includes('Đang tải'), a.body); assertEqual(a.fresh, 'Đang cập nhật…'); if (process.env.SHOT_DIR) { await page.evaluate(() => document.querySelectorAll('[id*="oast"]').forEach(e => e.replaceChildren())); await page.screenshot({ path: `${process.env.SHOT_DIR}/9-tuyen-dung-hien-ngay.png` }); }
    await wait('Trần Thị Mới'); await calm(); assertEqual(await text('#rcrFresh'), ''); assertEqual(await calls('GET /applications'), 2); const f = await click('FORM'); assert(f.body.includes('Form') && !f.body.includes('Đang tải')); await click('REQ'); const b = await click('APP'); assert(b.body.includes('Trần Thị Mới')); await calm(); assert((await text()).includes('Trần Thị Mới'), 'lượt tải của tab trước không vẽ nhầm');
  });
  await run.run('Đang gõ ghi chú mà có dữ liệu mới: giữ chữ, báo Có dữ liệu mới, bấm mới hiện', async () => {
    await click('FORM'); await calm(); await add(3, 'Lê Văn Ba'); await click('APP'); await page.fill('#rcrAppTable tr[data-id="1"] input', 'Hẹn gọi'); await calm(); assert((await text('#rcrFresh')).includes('Có dữ liệu mới')); assertEqual(await page.inputValue('#rcrAppTable tr[data-id="1"] input'), 'Hẹn gọi'); assert(!(await text()).includes('Lê Văn Ba'));
    await page.click('#rcrFresh button'); await wait('Lê Văn Ba'); await calm(); assertEqual(await page.inputValue('#rcrAppTable tr[data-id="1"] input'), 'Hẹn gọi', 'ghi chú đã lưu khi rời ô'); assertEqual(await text('#rcrFresh'), '');
  });
  await run.run('Vừa đổi trạng thái trong lúc đang cập nhật: không bị số cũ đè lại', async () => {
    await click('FORM'); await calm(); await click('APP'); await page.selectOption('#rcrAppTable tr[data-id="2"] select', 'CONTACTED'); await page.evaluate(() => document.activeElement.blur()); await calm(); await page.waitForTimeout(200); assertEqual(await page.inputValue('#rcrAppTable tr[data-id="2"] select'), 'CONTACTED'); assertEqual(await page.evaluate(() => rcr.apps.find(a => a.id === 2).status), 'CONTACTED');
  });
  await run.run('Vừa ghi yêu cầu xoá: hồ sơ không hiện lại từ dữ liệu cũ, kể cả khi máy chủ lỗi; một lượt lưu treo không giữ các tab', async () => {
    await page.click('#rcrAppTable [data-op=openRcrApp][data-arg0="3"]'); await page.evaluate(() => askRcrErase(3)); await page.evaluate(() => sendRcrErase(3)); await calm(); const a = await click('APP'); assert(!a.body.includes('Lê Văn Ba'), a.body); await calm(); assert(!(await text()).includes('Lê Văn Ba') && (await text()).includes('Trần Thị Mới'));
    await page.evaluate(() => { rcrForget(); rcr.saves.add(new Promise(() => {})); }); await click('APP'); await page.waitForTimeout(3000); assert((await text()).includes('Đang tải')); await wait('Trần Thị Mới'); await page.evaluate(() => rcr.saves.clear());
  });
  await run.run('Nhật ký: xoá bộ lọc rồi đổi tab ngay thì quay lại vẫn khớp; gõ rồi đổi tab không treo', async () => {
    await page.evaluate(() => { const S = window.__S, row = (i, name) => ({ id: i, code: `XN-${i}`, at: '2026-12-29T03:00:00Z', name, ref: 'UT', phone: '', kind: 'APPLY', formName: '', policyNo: null }); S.log = { rows: [row(1, 'Mẫu Một'), row(2, 'Người Hai')], total: 2, forms: [], policies: [] }; S.delay = 0; const g = window.fetch; window.fetch = (u, o) => (/consents\?.*q=/.test(String(u)) ? Promise.resolve(new Response(JSON.stringify({ ...S.log, rows: S.log.rows.slice(0, 1), total: 1 }))) : g(u, o)); });
    await click('LOG'); await calm(); const Q = '#rcrBody input[type=search]', n = () => page.locator('#rcrLogList tbody tr').count(); assertEqual(await n(), 2); await page.fill(Q, 'mau'); await page.waitForFunction(() => document.querySelectorAll('#rcrLogList tbody tr').length === 1); await page.fill(Q, ''); await click('REQ'); await click('LOG'); await calm(); await page.waitForTimeout(400); assertEqual(await page.inputValue(Q), ''); assertEqual(await n(), 2);
    await page.fill(Q, 'mau'); await page.click('#rcrBody [data-arg0=DOC]'); await page.waitForTimeout(700); assert(!(await text()).includes('Đang tải'), await text()); await page.click('#rcrBody [data-arg0=LIST]'); await calm(); await page.fill(Q, ''); await page.waitForTimeout(500); await set({ log: { rows: [], total: 0, forms: [], policies: [] } });
  });
  await run.run('Máy chủ lỗi: vẫn xem được dữ liệu lần trước, có báo; mất quyền thì bỏ hết; lọc nhật ký không treo', async () => {
    await set({ delay: 0, fail: 500 }); await click('FORM'); await click('APP'); await wait('chưa cập nhật được'); assert((await text()).includes('Trần Thị Mới')); await set({ fail: 0, delay: 200 }); await click('LOG'); await calm(); await click('APP'); await calm(); await click('LOG'); await page.fill('#rcrBody input[type=search]', 'abc'); await page.waitForTimeout(700); assertEqual(await page.evaluate(() => document.querySelector('#rcrBody').hasAttribute('aria-busy')), false); assertEqual(await page.inputValue('#rcrBody input[type=search]'), 'abc'); assertEqual(await text('#rcrFresh'), '');
    await set({ delay: 0, fail: 403 }); await click('APP'); await wait('Máy chủ bận'); assert(!(await text()).includes('Trần Thị Mới')); assertEqual(await page.evaluate(() => rcr.apps), null); assertEqual(errors.join(), '');
  });
  run.summary?.(); await browser.close(); server.close(); process.exit(run.failed ? 1 : process.exitCode || 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
