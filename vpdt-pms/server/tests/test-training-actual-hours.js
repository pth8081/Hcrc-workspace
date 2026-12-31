// tests/test-training-actual-hours.js — v33.77: Giờ Học Thực Tế của lớp Online, phần máy chủ (tạo, sửa, khai nhiều lớp).
'use strict';
const { createRunner, assert, assertEqual } = require('./testHarness');
const H = require('../lib/trainingHours'), { editTrainingClass } = require('../lib/recordActions'), { validateAndPrepareCreate } = require('../lib/createValidation');
const QL = { username: 'ql', name: 'Quản Lý', dept: 'Phòng Đào Tạo', perms: { trainingManage: true } }, GV = { username: 'gv', name: 'GV', dept: 'Phòng Đào Tạo', perms: { trainingInstruct: true } };
const fail = (fn) => { try { fn(); } catch (e) { return `${e.status || e.statusCode} ${e.message}`; } return 'không lỗi'; };
const cls = (o) => ({ id: 1, title: 'Lớp', category: 'Kỹ năng', mode: 'ONLINE', startTime: '2026-12-08T17:00', endTime: '2026-12-28T17:00', instructorUsername: 'gv', documentIds: [], ...o });
(async () => {
  const run = createRunner();
  await run.run('Đọc số giờ: nhận dấu phẩy và chấm, làm tròn 2 số; chặn số sai', async () => {
    assertEqual(['1,5', '1.5', ' 2 ', 0.25, '1,333', '500'].map(H.parseActualHours).join(), '1.5,1.5,2,0.25,1.33,500');
    for (const x of ['', null, undefined, '0', '-1', 'abc', '1e3', '0x10', '501', '1,5,2', Infinity, '0,001', {}]) assert(fail(() => H.parseActualHours(x)).startsWith('400 Lớp Online cần nhập Giờ Học Thực Tế'), String(x));
  });
  const create = (o) => { const p = { category: 'Kỹ năng', title: 'Lớp', startTime: '2026-12-08T17:00', ...o }; const r = validateAndPrepareCreate('trainingClasses', p, QL, [], { users: [QL], formTemplates: {}, trainingCourses: [], trainingTests: [], depts: ['Phòng Đào Tạo'], stores: [] }); return r?.item || r || p; };
  await run.run('Tạo lớp: Online bắt buộc có giờ; Offline không lưu giờ dù có gửi', async () => {
    assert(fail(() => create({ mode: 'ONLINE' })).includes('400 Lớp Online cần nhập')); assertEqual(create({ mode: 'ONLINE', actualHours: '1,5' }).actualHours, 1.5); assertEqual(create({ mode: 'OFFLINE', actualHours: '9' }).actualHours, null);
  });
  await run.run('Sửa lớp: đổi giờ được cả khi lớp đã qua; gửi rỗng thì chặn; không gửi thì giữ nguyên; Offline bỏ qua', async () => {
    const edit = (p, c) => editTrainingClass(p, GV, c, [], [GV], [], []);
    assertEqual(edit({ actualHours: '2' }, cls({ status: 'CLOSED', instructor: 'GV' })).actualHours, 2); assert(fail(() => edit({ actualHours: '' }, cls())).startsWith('400')); assertEqual(edit({ title: 'Mới' }, cls({ actualHours: 3 })).actualHours, 3); assertEqual(edit({ actualHours: '5' }, cls({ mode: 'OFFLINE' })).actualHours, undefined);
  });
  await run.run('Khai nhiều lớp: chỉ Quản lý đào tạo; một lớp sai thì không ghi lớp nào', async () => {
    const all = [cls(), cls({ id: 2, title: 'Lớp hai', status: 'CLOSED' }), cls({ id: 3, title: 'Tại lớp', mode: 'OFFLINE' })], b = (...items) => ({ items });
    assertEqual([...H.readHoursBatch(b({ id: 1, actualHours: 1.5 }, { id: 2, actualHours: '2,25' }), QL, all)].join('|'), '1,1.5|2,2.25');
    assert(fail(() => H.readHoursBatch(b({ id: 1, actualHours: 1 }), GV, all)).startsWith('403')); assertEqual([...H.readHoursBatch(b({ id: 9, actualHours: 1 }, { id: 1, actualHours: 2 }), QL, all)].join('|'), '1,2'); assert(fail(() => H.readHoursBatch(b({ id: 3, actualHours: 1 }), QL, all)).includes('Offline')); assert(fail(() => H.readHoursBatch(b({ id: 1, actualHours: 1 }, { id: 2, actualHours: '' }), QL, all)).includes('Lớp hai'));
    for (const x of [null, {}, { items: [] }, { items: 'x' }]) assert(/^400/.test(fail(() => H.readHoursBatch(x, QL, all))));
  });
  run.summary();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
