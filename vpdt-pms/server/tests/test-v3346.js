// v33.46 — hai thao tác cùng lúc trên một hồ sơ: chạy route THẬT với kho giả lập có độ trễ (đọc rồi mới ghi), khoá dòng và khoá chung như SQL.
// Mỗi tình huống chạy hai lần: tắt khoá chung để chứng minh lỗi có thật, bật khoá chung thì hết.
'use strict';
const path = require('path'), http = require('http'), assert = require('assert');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
const { HttpError } = require('../lib/httpErrors'), wait = ms => new Promise(r => setTimeout(r, ms)), clone = x => JSON.parse(JSON.stringify(x));
let DB, serial = true, keys = []; const chains = new Map();
const mutex = async (key, fn) => { const prev = chains.get(key) || Promise.resolve(); let free; const mine = new Promise(r => { free = r; }); chains.set(key, prev.then(() => mine)); await prev; try { return await fn(); } finally { free(); } };
const locked = (table, id, fn) => mutex(`row:${table}:${id}`, async () => { const i = DB[table].findIndex(x => x.id === Number(id)); if (i < 0) throw new HttpError(404, 'Không tìm thấy bản ghi'); await wait(10); const out = await fn(clone(DB[table][i])); await wait(40); DB[table][i] = clone(out); return out; });
const slowRead = async rows => { const seen = clone(rows); await wait(20); return seen; }; // thấy dữ liệu đã lưu tại lúc đọc, như chế độ snapshot
stub('db', { getPool: async () => { throw new Error('không dùng'); }, sql: {} });
const RS = new Proxy({ queryDedicatedRecords: async (c, { where }) => ({ items: clone((DB[c] || []).filter(x => x.id === where.Id)) }), getAllForCollection: c => slowRead(DB[c] || []), withLockedRecordForCollection: locked, withAppLock: (k, fn) => { keys.push([].concat(k).join()); return serial ? mutex(`app:${k}`, fn) : fn(); }, insertRecord: async (c, r) => r, isUniqueConstraintViolation: () => false, MIGRATED_COLLECTIONS: new Set() }, { get: (t, k) => (k in t ? t[k] : async () => []) });
stub('lib/recordStore', RS);
stub('lib/operationWorkItemStore', { getAllWorkItems: () => slowRead(DB.work), getWorkItemSource: async id => { const w = DB.work.find(x => x.id === id); return w ? { sourceType: w.sourceType, sourceId: w.sourceId } : null; }, getWorkItemsBySource: (t, id) => slowRead(DB.work.filter(w => w.sourceType === t && w.sourceId === id)), withLockedWorkItemById: (id, fn) => locked('work', id, fn), withLockedWorkItemByIdForDelete: async () => ({ idsDeleted: [] }), insertWorkItem: async w => { DB.work.push(clone(w)); }, deleteWorkItemById: async () => {}, deleteWorkItemsByIds: async () => {} });
stub('lib/appData', { getAllAppData: async () => ({}), getAppDataValue: async () => null, withLockedAppDataValue: async (k, fn) => fn({}) }); stub('lib/systemLogStore', { insertSystemLog: async () => {} }); stub('lib/notifications', { notifyUsers: async () => [] });
const AD = { username: 'ad', name: 'AD', dept: 'P', active: true, perms: { admin: true, reportManage: true, reportAggregate: true, operationRecordManageAll: true } }, NV = { username: 'nv', name: 'NV', dept: 'P', active: true, perms: {} };
stub('lib/auth', { requireAuth: (q, r, n) => { q.freshUser = q.headers['x-user'] === 'nv' ? NV : AD; q.user = q.freshUser; q.allUsers = [AD, NV]; n(); }, blockIfMustChangePassword: (q, r, n) => n() });
const express = require('express'), app = express(); app.use(express.json());
// Hai bản route độc lập = hai tiến trình PM2: hàng chờ trong bộ nhớ không chung, chỉ khoá ở CSDL là chung.
const loadRoutes = () => { delete require.cache[require.resolve('../routes/records')]; return require('../routes/records'); };
app.use('/p1', loadRoutes()); app.use('/p2', loadRoutes());
const fresh = () => ({
  operationRepairs: [{ id: 1, title: 'Sửa kho', creator: 'ad', status: 'APPROVED', useConfirmStatus: null }], operationStoreOpenings: [], operationExecutionPeriods: [],
  work: [{ id: 11, title: 'Sơn', sourceType: 'OPERATION_REPAIR', sourceId: 1, parentWorkItemId: null, assignedTo: ['nv'], status: 'CHUA_BAT_DAU', history: [] }],
  reportPeriods: [{ id: 5, name: 'K', status: 'CLOSED', endTime: '2026-12-01T00:00:00Z', deptScope: { all: true }, compilation: { status: 'MERGED', compiledMs: 1, slides: [{ kind: 'PPTX_SLIDE', sourceEntryId: 7 }] } }],
  reportEntries: [{ id: 7, periodId: 5, title: 'BC', dept: 'P', creator: 'nv', creatorName: 'NV', status: 'SUBMITTED', entryType: 'PPTX', parsedSlides: [] }]
});
let ok = 0, bad = 0; const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 5).join('\n')}`); } };
const server = http.createServer(app).listen(0, '127.0.0.1', async () => {
  let turn = 0; const post = (url, body = {}, user = 'ad') => fetch(`http://127.0.0.1:${server.address().port}/p${(turn++ % 2) + 1}/${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-user': user }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  const both = async (on, a, b) => { DB = fresh(); serial = on; keys = []; return Promise.all([a(), b()]); };
  const cancel = () => post('operationRepairs/1/cancel'), start = () => post('operationWorkItems/11/progress', { status: 'DANG_THUC_HIEN' }, 'nv');
  const publish = () => post('reportPeriods/5/publish'), ret = () => post('reportEntries/7/return', { reason: 'Thiếu số' });
  const badOp = () => DB.operationRepairs[0].status === 'CANCELLED' && DB.work[0].status === 'DANG_THUC_HIEN', badRep = () => DB.reportPeriods[0].compilation.status === 'PUBLISHED' && DB.reportEntries[0].status === 'DRAFT';
  await test('Đối chứng: không có khoá chung thì hai lỗi xảy ra thật', async () => { await both(false, cancel, start); assert.ok(badOp(), JSON.stringify([DB.operationRepairs[0].status, DB.work[0].status])); await both(false, publish, ret); assert.ok(badRep()); });
  for (const [name, a, b] of [['hủy trước', cancel, start], ['bắt đầu trước', start, cancel]]) await test(`Vận Hành, ${name}: đúng một bên thành công`, async () => {
    const r = await both(true, a, b); assert.equal(badOp(), false); assert.equal(keys.length, 2); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); assert.deepEqual([...new Set(keys)], ['operation_record:OPERATION_REPAIR:1'], 'hai bên dùng cùng một khoá');
  });
  for (const [name, a, b] of [['phát hành trước', publish, ret], ['yêu cầu bổ sung trước', ret, publish]]) await test(`Báo cáo, ${name}: đúng một bên thành công`, async () => {
    const r = await both(true, a, b); assert.equal(badRep(), false); assert.deepEqual(r.map(x => x.status).sort(), [200, 409]); assert.deepEqual([...new Set(keys)], ['report_period:5']);
  });
  await test('Mã không tồn tại hoặc không hợp lệ vẫn báo lỗi như cũ, không treo khoá', async () => {
    DB = fresh(); serial = true; assert.equal((await post('operationWorkItems/999/progress', { status: 'DANG_THUC_HIEN' })).status, 404); assert.equal((await post('operationWorkItems/abc/progress')).status, 400); assert.equal((await post('reportEntries/999/submit')).status, 404); assert.equal((await post('reportPeriods/abc/publish')).status, 400);
    assert.equal((await post('operationWorkItems', { sourceType: 'X' })).status, 400); assert.equal((await start()).status, 200); assert.equal((await start()).status, 200);
  });
  await test('Hủy hồ sơ cùng lúc bắt đầu Kỳ Thực Hiện: đúng một thứ tự, không còn kỳ chạy trên hồ sơ đã hủy', async () => {
    DB = fresh(); DB.operationExecutionPeriods = [{ id: 3, sourceType: 'OPERATION_REPAIR', sourceId: 1, name: 'Kỳ 1', status: 'CHUA_BAT_DAU' }]; serial = true; keys = [];
    const r = await Promise.all([cancel(), post('operationExecutionPeriods/3/start')]); assert.equal(r[0].status, 200); assert.notEqual(r[1].status, 200); assert.deepEqual([...new Set(keys)], ['operation_record:OPERATION_REPAIR:1']);
  });
  await test('Pool kết nối thật nhỏ: 40 người cùng một kỳ và 15 hồ sơ khác nhau vẫn xong hết, không ai chờ giữ kết nối', async () => {
    const { makeSerialRoute } = require('../lib/serialRoute'); let free = 20, low = 20; const waiting = [];
    const conn = async fn => { if (!free) await new Promise(r => waiting.push(r)); free--; low = Math.min(low, free); try { return await fn(); } finally { free++; waiting.shift()?.(); } };
    const lock = (k, fn) => conn(() => mutex('db:' + k, fn)), errs = [], route = makeSerialRoute(lock, (r, p, e) => errs.push(e.message)); let done = 0;
    const one = k => route(() => k, async () => { await conn(() => conn(() => wait(5))); done++; })({ path: '/x' }, {});
    const t0 = Date.now(); await Promise.all([...Array.from({ length: 40 }, () => one('ky')), ...Array.from({ length: 15 }, (_, i) => one('hs' + i))]);
    assert.equal(done, 55); assert.deepEqual(errs, []); assert.ok(low >= 8, `còn ít nhất ${low} kết nối cho việc khác`); assert.ok(Date.now() - t0 < 3000);
  });
  await test('Chờ trong hàng quá lâu: báo bận, lượt sau vẫn chạy được; cùng khoá giữ đúng thứ tự đến', async () => {
    const { makeSerialRoute } = require('../lib/serialRoute'), errs = [], ran = [], route = makeSerialRoute((k, fn) => fn(), (r, p, e) => errs.push(e.status), { waitMs: 30 });
    const go = (n, ms) => route(() => 'k', async () => { ran.push(n); await wait(ms); })({ path: '/x' }, {});
    await Promise.all([go(1, 80), go(2, 1)]); assert.deepEqual([ran, errs], [[1], [409]]); await Promise.all([go(3, 1), go(4, 1), go(5, 1)]); assert.deepEqual(ran, [1, 3, 4, 5]);
  });
  await test('Khoá bận hoặc nhả khoá lỗi: trả lời đúng một lần', async () => {
    const { makeSerialRoute } = require('../lib/serialRoute'), res = () => ({ headersSent: false, sent: [] }), err = []; const on = (r, p, e) => { err.push(e.message); r.headersSent = true; };
    await makeSerialRoute(async () => { throw new HttpError(409, 'bận'); }, on)(() => 'k', async () => assert.fail('không được chạy'))({ path: '/x' }, res()); assert.deepEqual(err, ['bận']);
    await makeSerialRoute(async (k, fn) => { await fn(); throw new Error('commit'); }, on)(() => 'k', async (q, r) => { r.headersSent = true; })({ path: '/x' }, res()); assert.equal(err.length, 1);
  });
  console.log(`${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
});
