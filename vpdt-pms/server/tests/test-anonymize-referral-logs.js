// tests/test-anonymize-referral-logs.js — v33.54: nhật ký giới thiệu ứng viên không còn họ tên. Chạy script và route THẬT trên CSDL giả.
'use strict';
const path = require('path'), { createRunner, assert, assertEqual } = require('./testHarness'), run = createRunner();
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
const A = 'CREATE_RECRUITMENT_REFERRAL', H = 'đã ẩn họ tên', line = (n, j = 'Thu ngân') => `Giới thiệu ứng viên [${n}] cho vị trí [${j}]`;
const long = 'Vị trí mẫu ' + 'x'.repeat(480), cut = line('Phan Mẫu', long).slice(0, 500), broken = `Giới thiệu ứng viên [${'Mẫu '.repeat(130)}`.slice(0, 500);
// [người ghi, mô tả cũ, mô tả phải thành]
const cases = [
  ['nv1', line('Trần Mẫu'), line('mã GT-2612-0001')], ['nv2', line('Trần Mẫu'), line('mã 21')], ['nv1', line('Trần Mẫu', 'Kho'), line('mã 22', 'Kho')], // cùng tên, khác người giới thiệu / vị trí
  ['nv1', line('Đã Xoá Mẫu'), line(H)], ['nv2', line('Trùng Mẫu', 'Kho [ca đêm]'), line(H, 'Kho [ca đêm]')], // không còn hồ sơ; hai hồ sơ cùng khớp
  ['nv3', line('Song Mẫu'), line(H)], ['nv3', line('Song Mẫu'), line(H)], // hai dòng, một hồ sơ đã xoá: không gán nhầm mã
  ['nv1', line('mã 9'), line('mã 9')], ['nv1', line('mã GT-2612-0009'), line('mã GT-2612-0009')], ['nv1', line('mã văn mẫu'), line(H)],
  ['nv2', line('Lê [Tí] Mẫu'), line('mã 14')], ['nv1', cut, line(H, cut.split('cho vị trí [')[1])], ['nv1', broken, `Giới thiệu ứng viên [${H}]`], ['nv1', 'Dòng lạ', 'Dòng lạ']];
const logs = cases.map(([Username, Description], i) => ({ Id: String(i + 1), ActionType: A, Username, Description })).concat({ Id: '99', ActionType: 'LOGIN_SUCCESS', Username: 'nv1', Description: line('Trần Mẫu') });
let legacy = [{ actionType: A, username: 'nv1', description: line('Trần Mẫu') }, { actionType: 'X', description: 'giữ' }], writes = 0; const types = new Set(), inserted = [];
const ref = (id, candidateName, referrerUsername, jobTitle = 'Thu ngân', referralCode) => ({ id, candidateName, referrerUsername, jobTitle, referralCode });
const refs = [ref(11, 'Trần Mẫu', 'nv1', undefined, 'GT-2612-0001'), ref(21, 'Trần Mẫu', 'nv2'), ref(22, 'Trần Mẫu', 'nv1', 'Kho'), ref(12, 'Trùng Mẫu', 'nv2', 'Kho [ca đêm]'), ref(13, 'Trùng Mẫu', 'nv2', 'Kho [ca đêm]'), ref(15, 'Song Mẫu', 'nv3'), ref(14, 'Lê [Tí] Mẫu', 'nv2')];
stub('db', { sql: { NVarChar: (n) => `nvarchar(${n})`, BigInt: 'bigint', MAX: 'max' }, getPool: async () => ({ request: () => { const p = {}, r = { input: (k, t, v) => { types.add(`${k}:${t}`); p[k] = v; return r; }, query: async (q) => { if (/^SELECT/.test(q)) return { recordset: logs.filter(l => l.ActionType === p.a).map(l => ({ ...l })) }; assert(/^UPDATE dbo\.SystemLogs SET Description = @d WHERE Id = @id AND ActionType = @a$/.test(q), q); writes++; logs.find(x => x.Id === p.id && x.ActionType === p.a).Description = p.d; return { rowsAffected: [1] }; } }; return r; } }) });
stub('lib/recordStore', { getAllForCollection: async () => refs }); stub('lib/appData', { getAppDataValue: async () => legacy, withLockedAppDataValue: async (k, fn) => { writes++; legacy = await fn(legacy); } });
stub('lib/auth', { requireAuth: (q, s, n) => n() }); stub('lib/systemLogStore', { insertSystemLog: async (e) => { inserted.push(e.description); return e; }, clearAllSystemLogs: async () => {}, getRecentSystemLogs: async () => [] });
(async () => {
  const { main } = require('../scripts/anonymize-referral-logs'), said = [], log = (s) => said.push(s), before = JSON.stringify([logs, legacy]), quiet = () => assert(!/Mẫu|văn mẫu/.test(said.join('\n').replaceAll('Vị trí mẫu', '')), said.join('\n'));
  await run.run('Xem trước: không ghi gì, không in họ tên, nêu Id dòng khác mẫu', async () => { const r = await main({ log }); assertEqual([r.wouldChange, writes, JSON.stringify([logs, legacy]) === before].join(), '12,0,true'); quiet(); assert(said.join('\n').includes('--confirm') && said.join('\n').includes('(Id 14)'), said.join('\n')); });
  await run.run('Ghi thật: chỉ ghi mã khi chắc chắn, còn lại ẩn tên; không in họ tên; dòng khác giữ nguyên', async () => {
    await main({ confirm: true, log }); cases.forEach((c, i) => assertEqual(logs[i].Description, c[2], `dòng ${i + 1}`)); assertEqual(logs[14].Description, line('Trần Mẫu'));
    assertEqual(legacy.map(l => l.description).join('|'), `${line('mã GT-2612-0001')}|giữ`); quiet(); assert(types.has('d:nvarchar(max)') && types.has('id:bigint'), [...types].join());
  });
  await run.run('Chạy lại lần hai: không còn gì để sửa', async () => { writes = 0; const r = await main({ confirm: true, log }); assertEqual([r.changed, writes].join(), '0,0'); });
  await run.run('Máy chủ tự ẩn tên khi trình duyệt còn mở từ bản cũ gửi lên; dòng ghi mã và loại nhật ký khác giữ nguyên', async () => {
    const h = require('../routes/systemLog').stack.find(l => l.route?.path === '/' && l.route.methods.post).route.stack[0].handle;
    const post = async (actionType, description) => { let code = 200; await h({ body: { module: 'INTERNAL', actionType, description }, freshUser: { username: 'nv1', name: 'NV' }, ip: '::1' }, { status(c) { code = c; return this; }, json() {} }); assertEqual(code, 200); return inserted.at(-1); };
    assertEqual(await post(A, line('Trần Mẫu')), line(H)); assertEqual(await post(A, line('mã GT-2612-0001')), line('mã GT-2612-0001')); assertEqual(await post('OTHER_ACTION', line('Trần Mẫu')), line('Trần Mẫu'));
    assert(!(await post(A, `Giới thiệu ứng viên [Trần Mẫu`)).includes('Mẫu')); assert((await post('OTHER_ACTION', 'a'.repeat(900))).length === 500);
  });
  await run.run('Mô tả rất dài không làm máy chủ chạy chậm', async () => {
    const { hideName } = require('../lib/referralLogText'), n = 200000, t = Date.now();
    for (const s of [line(`mã ${'1'.repeat(n)} `), line(`mã ${'a'.repeat(n)}`), line('] cho vị trí ['.repeat(n / 10)), line('Mẫu', ']'.repeat(n) + 'x')]) assert(!hideName(s).includes('1111'));
    assert(Date.now() - t < 1500, `${Date.now() - t} ms`);
  });
  run.summary();
})();
