// tests/test-roster-auto.js — v33.32: mẫu ca theo siêu thị, xếp ca tự động, kiểm tra và ghi lịch. Đồng hồ: 28/12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), RealDate = Date, NOW = new RealDate(2026, 11, 28, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const C = require('../public/js/module-conghop-xepca-core.js'), scope = require('../lib/shiftScope'), { w, A, B, QL, QLB, HR, leave, code } = require('./_rosterAutoWorld')();
let ok = 0, bad = 0, port;
const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 6).join('\n')}`); } };
const call = async (user, url, body) => { w.user = user; const r = await fetch(`http://127.0.0.1:${port}/api/shift-roster${url}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, body: await r.json().catch(() => ({})) }; };
const Q = '?from=2027-01-01&to=2027-01-31', col = w.collections;
const reset = () => { for (const k of ['shiftRoster', 'leaveRequests', 'payrollPeriods', 'shiftSwapRequests']) col[k] = []; delete w.appData.rosterAutoDrafts; delete w.appData.rosterAutoConfig; w.bells.length = 0; w.appData.shiftTemplates.splice(2); w.appData.shiftTemplates.forEach(t => delete t.stores); };
const positionsOf = (d, rules, over = {}) => [...new Set(d.employees.map(e => e.title))].map(title => ({ title, mode: 'AUTO', need: C.suggestNeed(d.employees.filter(e => e.title === title).length, d.templates.filter(t => d.usable.includes(t.id)), d.days.length, rules.target), shift: d.usable[0], off: [0], ...(over[title] || {}) }));
const make = (d, { over, rules = C.cleanRules({ target: C.defaultTarget(d.days, 26) }), keep = false } = {}) => { const world = C.buildWorld(d), pos = positionsOf(d, rules, over); for (const _ of C.solve(world, pos, rules, keep)); return { world, pos, rules, ...C.check(world, pos, rules) }; };
const rowOf = (m, name) => m.world.grid[m.world.byCode.get(code(name))].slice(m.world.from, m.world.to);
const roster = (c, day) => col.shiftRoster.find(r => r.employeeCode === c && r.workDate === day && r.status !== 'CANCELLED');
(async () => {
  port = await w.startRoster();
  await test('Công mục tiêu theo cùng công chuẩn với bảng lương: mọi tháng 28 đến 31 ngày đều đủ công, không ai làm quá 6 ngày liền', async () => {
    const want = { 28: 24, 29: 25, 30: 26, 31: 27 };
    for (const mo of ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-07', '2027-08', '2027-10', '2027-12', '2028-02']) {
      reset(); const n = new RealDate(Number(mo.slice(0, 4)), Number(mo.slice(5)), 0).getDate(), d = (await call(QL, `/auto?from=${mo}-01&to=${mo}-${n}`)).body, t = C.defaultTarget(d.days, d.standardDays); assert.deepStrictEqual([d.standardDays, t], [want[n], want[n]], mo);
      const m = make(d, { rules: C.cleanRules({ target: t }) }); assert.deepStrictEqual(m.issues.filter(x => x.level === 'E').map(x => x.text), [], mo); assert(m.world.people.every((e, p) => C.workedIn(m.world, p) === t), mo); assert(!m.issues.some(x => /thiếu \d+ công/.test(x.text)), mo);
    }
  });
  await test('Ca cố định nghỉ Chủ Nhật: tháng có 5 Chủ Nhật thì báo thiếu 1 công, không chặn', async () => {
    reset(); const R = await call(QL, `/auto${Q}`), d = R.body, fix = { 'Cửa hàng trưởng': { mode: 'FIXED', shift: 1, off: [0] } }, who = 'Trịnh Văn Uy'; const a = make(d, { over: fix, rules: C.cleanRules({ target: 27 }) }).issues.filter(x => x.text.includes(who)); assert.deepStrictEqual(a.map(x => [x.level, x.text]), [['W', `${who}: ca cố định thiếu 1 công so với mục tiêu`]]); assert(!make(d, { over: fix, rules: C.cleanRules({ target: 26 }) }).issues.some(x => x.text.includes(who)));
  });
  await test('Ca áp dụng: siêu thị có ca riêng thì chỉ dùng ca riêng, ca chung tự loại trừ; ca riêng ngừng dùng thì quay về ca chung', () => {
    const T = [{ id: 1, shiftCode: 'S' }, { id: 2, shiftCode: 'C' }, { id: 3, shiftCode: 'R', stores: [A] }], ids = (s, l = T) => C.templatesForStore(l, s).map(t => t.id);
    assert.deepStrictEqual([ids(A), ids(B)], [[3], [1, 2]]); assert.deepStrictEqual(ids(A, T.map(t => (t.id === 3 ? { ...t, isActive: false } : t))), [1, 2]);
    assert.deepStrictEqual(scope.cleanShiftScopes([{ id: 1, stores: [] }, { id: 2, stores: null }, { id: 3, stores: [A, A] }], [], [A, B]), [{ id: 1 }, { id: 2 }, { id: 3, stores: [A] }]);
    assert.throws(() => scope.cleanShiftScopes([{ id: 1, shiftCode: 'S', stores: ['Lạ'] }], [], [A]), /không có trong danh mục/);
    assert.deepStrictEqual(scope.cleanShiftScopes([{ id: 1, stores: [A, 'Đã xoá'] }], [{ id: 1, stores: [A, 'Đã xoá'] }], [A]), [{ id: 1, stores: [A] }], 'siêu thị bị xoá tự bỏ');
    assert.throws(() => scope.assertShiftForStore(T, A, 1), /không áp dụng cho/); scope.assertShiftForStore(T, A, 3);
  });
  await test('Quyền: quản lý siêu thị chỉ thấy siêu thị mình, Nhân Sự chọn được mọi siêu thị, nhân viên thường bị chặn', async () => {
    reset(); assert.strictEqual((await call(w.appData.users[0], `/auto${Q}`)).status, 403); const g = await call(QLB, `/auto${Q}&store=${encodeURIComponent(A)}`); assert.strictEqual(g.body.store, B);
    assert.strictEqual((await call(HR, `/auto${Q}`)).status, 400); assert.strictEqual((await call(HR, `/auto${Q}&store=${encodeURIComponent(A)}`)).body.employees.length, 18);
  });
  await test('Xếp cả tháng: đủ công, đủ người, không quá 6 ngày liền, nghỉ đủ 12 giờ, không xếp vào ngày phép, chia đều ca và cuối tuần', async () => {
    reset(); leave(code('Đỗ Minh Châu'), '2027-01-12', '2027-01-13'); leave(code('Lê Văn Hải'), '2027-01-21', '2027-01-21'); leave(code('Hồ Văn Sơn'), '2027-01-06', '2027-01-06');
    const d = (await call(QL, `/auto${Q}`)).body, m = make(d); assert.deepStrictEqual(m.issues.filter(i => i.level === 'E'), []); assert(m.stats.short <= 1, `thiếu ${m.stats.short}`);
    assert.deepStrictEqual([m.stats.ok, m.stats.people, m.stats.spread], [18, 18, 0]); assert(m.stats.run <= 6);
    const chau = rowOf(m, 'Đỗ Minh Châu'); assert.deepStrictEqual([chau[11], chau[12], chau.filter(Boolean).length], [0, 0, 24]); assert.strictEqual(rowOf(m, 'Nguyễn Văn An').filter(Boolean).length, 26);
    const ban = C.groupOf(m.world, 'Bán hàng'), chieu = ban.map(p => m.world.grid[p].filter(v => v === 2).length); assert(Math.max(...chieu) - Math.min(...chieu) <= 3, chieu.join());
    assert.deepStrictEqual(d.holidays.filter(x => x.startsWith('2027')), ['2027-01-01']);
  });
  await test('Phân ca riêng: cửa hàng trưởng một ca cố định, nghỉ đúng thứ đã chọn, tránh ngày phép; tự phân tay thì giữ nguyên', async () => {
    reset(); leave(code('Trịnh Văn Uy'), '2027-01-05', '2027-01-05'); const d = (await call(QL, `/auto${Q}`)).body;
    const r = rowOf(make(d, { over: { 'Cửa hàng trưởng': { mode: 'FIXED', shift: 1, off: [0] } } }), 'Trịnh Văn Uy');
    r.forEach((v, i) => assert.strictEqual(v, new Date(2027, 0, i + 1).getDay() === 0 || i === 4 ? 0 : 1, `ngày ${i + 1}`));
    assert(rowOf(make(d, { over: { 'Cửa hàng trưởng': { mode: 'MANUAL' } } }), 'Trịnh Văn Uy').every(v => v === 0));
  });
  await test('Giữ ca đã phân: chỉ xếp ngày còn trống; ngày đã qua và kỳ lương đã chốt không đụng tới', async () => {
    reset(); const an = code('Nguyễn Văn An'); for (const day of ['2027-01-04', '2027-01-05']) col.shiftRoster.push({ id: Number(day.slice(-2)), employeeCode: an, workDate: day, shiftTemplateId: 2, storeCode: A, status: 'SCHEDULED' });
    const d = (await call(QL, `/auto${Q}`)).body, r = rowOf(make(d, { keep: true }), 'Nguyễn Văn An'); assert.deepStrictEqual([r[3], r[4]], [2, 2]);
    const past = (await call(QL, '/auto?from=2026-12-21&to=2027-01-03')).body, m = make(past); assert(rowOf(m, 'Phạm Thị Bình').slice(0, 7).every(v => v === 0), 'ngày đã qua'); assert(rowOf(m, 'Phạm Thị Bình').slice(7).some(Boolean));
  });
  await test('Tính cả lịch trước và sau khoảng xếp: đã làm liền 5 ngày cuối tháng trước thì không bị xếp quá 6 ngày; ca chiều hôm trước không nối ca sáng', async () => {
    reset(); const x = code('Ngô Thị Mai'); for (let i = 27; i <= 31; i++) col.shiftRoster.push({ id: i, employeeCode: x, workDate: `2026-12-${i}`, shiftTemplateId: 2, storeCode: A, status: 'SCHEDULED' });
    const m = make((await call(QL, `/auto${Q}`)).body), r = rowOf(m, 'Ngô Thị Mai'); assert(!(r[0] && r[1]), 'nghỉ sớm'); assert.notStrictEqual(r[0], 1, 'không nối ca sáng'); assert.strictEqual(m.issues.filter(i => i.level === 'E').length, 0);
  });
  await test('Kiểm Tra: báo đúng lỗi làm liền, nghỉ giữa ca, thiếu người, lệch công; áp dụng gợi ý thì hết lỗi', async () => {
    reset(); const m = make((await call(QL, `/auto${Q}`)).body), p = m.world.byCode.get(code('Phạm Thị Bình')), g = m.world.grid[p], f = m.world.from;
    for (let d = f; d < f + 12; d++) g[d] = d < f + 6 ? 2 : 1; // làm liền 12 ngày, có một lần ca chiều nối ca sáng
    let r = C.check(m.world, m.pos, m.rules); const hard = r.issues.filter(i => i.level === 'E'); assert(hard.some(i => /làm liền 1[2-9]|làm liền [7-9]/.test(i.text)) && hard.some(i => i.text.includes('chỉ nghỉ 8 giờ, tối thiểu 12')), JSON.stringify(hard.map(i => i.text))); assert(hard.every(i => i.fix), 'có gợi ý');
    let n = 0; for (; n < 60; n++) { const x = r.issues.find(i => i.fix); if (!x) break; for (const [c, day, id] of x.fix.set) m.world.grid[m.world.byCode.get(c)][m.world.all.indexOf(day)] = m.world.index.get(id) || 0; r = C.check(m.world, m.pos, m.rules); }
    assert(n < 60, 'gợi ý không chạy vòng'); assert.strictEqual(r.issues.filter(i => i.level === 'E').length, 0, JSON.stringify(r.issues.map(i => i.text)));
  });
  await test('Không đủ người thì báo thiếu, không ép làm thêm', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d, { over: { 'Nhân viên kho': { need: { 1: [2, 2], 2: [2, 2] } } } }); assert(m.stats.short > 20); assert(m.stats.run <= 6); assert.strictEqual(m.stats.ok, m.stats.people);
  });
  await test('Lưu nháp, mở lại y nguyên và nhớ tiêu chí; người khác vừa lưu bản khác thì không ghi đè; nháp chưa đụng tới lịch thật', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d), body = { from: d.days[0], to: d.days.at(-1), rows: C.toRows(m.world), base: C.toBase(m.world), positions: m.pos, rules: m.rules };
    const s = await call(QL, '/auto/draft', body); assert.strictEqual(s.status, 200, JSON.stringify(s.body)); assert.strictEqual(col.shiftRoster.length, 0); assert.strictEqual(w.bells.length, 0);
    const again = (await call(QL, '/auto?draft=1')).body; assert.deepStrictEqual(again.draft.rows, body.rows); assert.strictEqual(again.config.positions.length, 4);
    assert.strictEqual((await call(HR, '/auto/draft', { ...body, store: A })).status, 409); assert.strictEqual((await call(HR, '/auto/draft', { ...body, store: A, baseRev: s.body.draft.rev })).status, 200);
    assert.strictEqual((await call(QL, '/auto/apply', { rev: s.body.draft.rev })).status, 409, 'bản cũ'); assert.strictEqual((await call(QLB, '/auto/apply', { rev: s.body.draft.rev })).status, 409, 'siêu thị khác');
  });
  const draftBody = (m, d) => ({ from: d.days[0], to: d.days.at(-1), rows: C.toRows(m.world), base: C.toBase(m.world), positions: m.pos, rules: m.rules, baseRev: w.appData.rosterAutoDrafts?.[A]?.rev });
  const finish = async (rev, each) => { let r, turns = 0; do { r = await call(QL, '/auto/apply', { rev }); turns++; each?.(turns, r); } while (r.status === 200 && !r.body.done && turns < 20); return { ...r, turns }; };
  const use = async (m, d, each) => { const s = await call(QL, '/auto/draft', draftBody(m, d)); return s.status === 200 ? finish(s.body.draft.rev, each) : s; };
  await test('Lưu & Sử Dụng: ghi đúng từng ô, báo nhân viên một lần, xoá nháp; dùng lại lịch y hệt thì không đổi gì', async () => {
    reset(); leave(code('Đỗ Minh Châu'), '2027-01-12', '2027-01-13'); const d = (await call(QL, `/auto${Q}`)).body, m = make(d), r = await use(m, d); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert.strictEqual(r.turns, 3);
    const rows = C.toRows(m.world); let n = 0; for (const [c, l] of Object.entries(rows)) l.forEach((id, i) => { assert.strictEqual(roster(c, d.days[i])?.shiftTemplateId ?? 0, id); if (id) n++; }); assert.strictEqual(col.shiftRoster.length, n); assert(col.shiftRoster.every(x => x.storeCode === A && x.status === 'SCHEDULED'));
    assert.strictEqual(w.bells.length, 1); assert.strictEqual(w.bells[0].to.length, 18); assert.strictEqual(w.appData.rosterAutoDrafts[A], undefined);
    const writes = w.rosterWrites; w.bells.length = 0; assert.strictEqual((await use(m, d)).status, 200); assert.strictEqual(w.rosterWrites, writes); assert.strictEqual(w.bells.length, 0);
    // Đổi một ô thành nghỉ: ca cũ được bỏ, chỉ người đó được báo.
    const now = C.buildWorld((await call(QL, `/auto${Q}`)).body); m.world.orig = now.orig; m.world.lock = now.lock; // như mở lại màn hình
    const p = m.world.grid.findIndex(g => g[m.world.from]), c = m.world.people[p].code; m.world.grid[p][m.world.from] = 0; await use(m, d); assert.strictEqual(roster(c, d.days[0]), undefined); assert.strictEqual(w.bells[0].to.length, 1); assert(col.shiftRoster.some(x => x.status === 'CANCELLED' && x.note.startsWith('Nghỉ theo file lịch (phân ca tự động)')));
  });
  await test('Mẫu ca bị ngừng hoặc siêu thị vừa có ca riêng sau lúc lưu nháp: dừng lại, KHÔNG được xoá lịch thật', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d); await use(m, d); const live = () => col.shiftRoster.filter(x => x.status !== 'CANCELLED').length, n = live(); assert(n > 400);
    // Nháp mới chỉ toàn ca chiều ở khoảng sau, rồi Nhân Sự ngừng ca chiều.
    const q2 = '?from=2027-02-01&to=2027-02-28', d2 = (await call(QL, `/auto${q2}`)).body, m2 = make(d2), s = await call(QL, '/auto/draft', draftBody(m2, d2)); w.appData.shiftTemplates[1].isActive = false;
    const r = await finish(s.body.draft.rev); assert.strictEqual(r.status, 409, JSON.stringify(r.body)); assert(r.body.error.includes('Mẫu ca vừa thay đổi')); assert.strictEqual(live(), n); assert(w.appData.rosterAutoDrafts[A], 'nháp còn');
    const open = (await call(QL, '/auto?draft=1')).body, back = C.buildWorld(open), lost = C.mergeDraft(back, open.draft.rows, open.draft.base, true).lost.length; assert(lost > 100, 'màn hình biết số ô mất ca'); assert.strictEqual((await call(QL, '/auto/draft', { ...draftBody(m2, d2) })).status, 409, 'lưu nháp cũ cũng bị chặn'); w.appData.shiftTemplates[1].isActive = true;
  });
  await test('Lịch được phân tay sau lúc lưu nháp: ô nháp không đụng tới thì giữ lịch mới, ô cả hai cùng đổi thì giữ lịch mới và báo lại', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d, { over: { 'Cửa hàng trưởng': { mode: 'MANUAL' } } }), s = await call(QL, '/auto/draft', draftBody(m, d)), uy = code('Trịnh Văn Uy'), an = code('Nguyễn Văn An');
    for (let i = 4; i <= 9; i++) col.shiftRoster.push({ id: 700 + i, employeeCode: uy, workDate: `2027-01-0${i}`, shiftTemplateId: 1, storeCode: A, status: 'SCHEDULED' });
    const k = C.toRows(m.world)[an].findIndex(v => v === 1), day = d.days[k]; col.shiftRoster.push({ id: 800, employeeCode: an, workDate: day, shiftTemplateId: 2, storeCode: A, status: 'SCHEDULED' });
    const r = await finish(s.body.draft.rev);
    if (r.status === 400) { assert(r.body.error.includes(an) || r.body.error.includes('Nguyễn Văn An')); col.shiftRoster = col.shiftRoster.filter(x => x.id !== 800); assert.strictEqual((await finish(s.body.draft.rev)).status, 200); }
    else { assert.deepStrictEqual(r.body.skipped.map(c => [c.employeeCode, c.workDate]), [[an, day]]); assert.strictEqual(roster(an, day).shiftTemplateId, 2); }
    for (let i = 4; i <= 9; i++) assert.strictEqual(roster(uy, `2027-01-0${i}`)?.shiftTemplateId, 1, `ngày ${i}`);
  });
  await test('Đơn nghỉ dài được duyệt giữa hai lượt ghi: không sót ca của người khác', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d), an = m.world.people[0].code, r = await use(m, d, (n) => { if (n === 1) leave(an, '2027-01-05', '2027-01-24', 'SICK'); }); assert.strictEqual(r.status, 200, JSON.stringify(r.body)); assert(r.turns >= 2);
    for (const [c, l] of Object.entries(C.toRows(m.world))) if (c !== an) l.forEach((id, i) => assert.strictEqual(roster(c, d.days[i])?.shiftTemplateId ?? 0, id, `${c} ${d.days[i]}`));
  });
  await test('Hai người cùng bấm dùng: lịch đúng, nhân viên chỉ nhận một thông báo', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d), s = await call(QL, '/auto/draft', draftBody(m, d)), rev = s.body.draft.rev; for (let i = 0; i < 2; i++) await call(QL, '/auto/apply', { rev });
    await Promise.all([call(QL, '/auto/apply', { rev }), call(QL, '/auto/apply', { rev })]); assert.strictEqual(w.appData.rosterAutoDrafts[A], undefined); assert.strictEqual(w.bells.length, 1);
    const seen = new Set(); for (const x of col.shiftRoster.filter(y => y.status !== 'CANCELLED')) { const k = `${x.employeeCode}|${x.workDate}`; assert(!seen.has(k), 'trùng ca'); seen.add(k); }
  });
  await test('Lỗi giữa chừng rồi bấm lại: mọi người có ca mới đều được báo', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d); await use(m, d); w.bells.length = 0; const before = JSON.parse(JSON.stringify(col.shiftRoster));
    m.world.grid.forEach((g, p) => { for (let x = m.world.from; x < m.world.to; x++) if (g[x]) { g[x] = 0; break; } }); m.world.orig.forEach((g, p) => { d.days.forEach((day, i) => { const o = before.find(x => x.employeeCode === m.world.people[p].code && x.workDate === day); g[m.world.from + i] = o ? m.world.index.get(o.shiftTemplateId) : 0; }); });
    const s = await call(QL, '/auto/draft', draftBody(m, d)); let n = 0; w.beforeLock = (c) => { if (c === 'shiftRoster' && ++n === 10) throw new Error('mất kết nối'); }; assert.strictEqual((await finish(s.body.draft.rev)).status, 500); w.beforeLock = null;
    assert.strictEqual((await finish(s.body.draft.rev)).status, 200); assert.strictEqual(w.bells.length, 1); assert.strictEqual(w.bells[0].to.length, 18);
  });
  await test('Máy chủ kiểm lại: lịch còn lỗi thì không cho dùng; đơn nghỉ duyệt sau lúc lưu nháp thì ngày đó không bị ghi ca', async () => {
    reset(); const d = (await call(QL, `/auto${Q}`)).body, m = make(d), an = m.world.byCode.get(code('Nguyễn Văn An')), old = m.world.grid[an].slice(); for (let i = m.world.from; i < m.world.from + 10; i++) m.world.grid[an][i] = 1;
    const r = await use(m, d); assert.strictEqual(r.status, 400); assert(r.body.error.includes('làm liền'), r.body.error); assert.strictEqual(col.shiftRoster.length, 0);
    m.world.grid[an] = old; const k = old.findIndex((v, i) => v && i >= m.world.from), day = m.world.all[k], s = await call(QL, '/auto/draft', draftBody(m, d));
    leave(code('Nguyễn Văn An'), day, day, 'SICK'); assert.strictEqual((await finish(s.body.draft.rev)).status, 200); assert.strictEqual(roster(code('Nguyễn Văn An'), day), undefined);
  });
  await test('Ký hiệu ngày nghỉ trên bảng lịch: phép P, ốm Ô không tính công, nửa ngày vẫn có ca', async () => {
    reset(); const an = code('Nguyễn Văn An'); leave(an, '2027-01-04', '2027-01-04'); leave(an, '2027-01-05', '2027-01-05', 'SICK', { pay: 'BHXH' }); leave(an, '2027-01-06', '2027-01-06', 'ANNUAL', { unit: 'HALF' });
    const g = (await call(QL, `/grid${Q}`)).body; assert.deepStrictEqual(g.leaves[an], { '2027-01-04': { s: 'P', label: 'Phép năm', paid: true }, '2027-01-05': { s: 'Ô', label: 'Bản thân ốm', paid: false } }); assert.deepStrictEqual(g.partial[an], { '2027-01-06': 'Phép năm' });
  });
  await test('Ca riêng của siêu thị: chỉ xếp bằng ca riêng, lịch cũ bằng ca chung vẫn giữ; up file và phân tay bằng ca chung bị từ chối', async () => {
    reset(); w.appData.shiftTemplates.push({ id: 3, shiftCode: 'R', shiftName: 'Ca riêng', startTime: '07:00', endTime: '15:00', isActive: true, stores: [A] }); const an = code('Nguyễn Văn An'); col.shiftRoster.push({ id: 5, employeeCode: an, workDate: '2027-01-05', shiftTemplateId: 1, storeCode: A, status: 'SCHEDULED' });
    const d = (await call(QL, `/auto${Q}`)).body; assert.deepStrictEqual(d.usable, [3]); const m = make(d, { keep: true }); assert.strictEqual(m.world.shifts[rowOf(m, 'Nguyễn Văn An')[4] - 1].id, 1, 'giữ ca cũ'); assert(!m.issues.some(i => i.text.includes('không áp dụng')));
    assert.strictEqual((await use(m, d)).status, 200); assert.strictEqual(roster(an, '2027-01-05').shiftTemplateId, 1);
    const r = await call(HR, '/apply', { store: A, importId: 'thu-0001-x', items: [{ employeeCode: an, workDate: '2027-01-20', shiftTemplateId: 1 }] }); assert.strictEqual(r.status, 400);
  });
  await test('Đổi tên siêu thị, chức danh: ca riêng, tiêu chí và bản nháp đi theo', async () => {
    reset(); w.appData.shiftTemplates[0].stores = [A]; w.appData.rosterAutoConfig = { [A]: { positions: [{ title: 'Bán hàng', mode: 'AUTO' }] } }; w.appData.rosterAutoDrafts = { [A]: { rev: 'x', positions: [] } };
    assert.deepStrictEqual([scope.renameStoreInTemplates(w.appData.shiftTemplates, A, 'Mới')[0].stores, Object.keys(scope.renameKey(w.appData.rosterAutoDrafts, A, 'Mới')), scope.renameTitle(w.appData.rosterAutoConfig, 'Bán hàng', 'NV bán hàng')[A].positions[0].title], [['Mới'], ['Mới'], 'NV bán hàng']);
  });
  console.log(`==== ${ok}/${ok + bad} scenario(s) passed${bad ? `, ${bad} FAILED` : ''} ====`); w.api.close(); process.exit(bad ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
