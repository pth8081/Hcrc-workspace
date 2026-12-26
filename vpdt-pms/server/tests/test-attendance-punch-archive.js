// tests/test-attendance-punch-archive.js — v32.98: lưu lượt chấm công gốc vào HWS, lấy lùi dữ liệu cũ, xem và xuất. Route, job, câu lệnh THẬT; CSDL giả.
// Đồng hồ: 10:00 thứ Bảy 26/12/2026.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert');
const RealDate = Date; let NOW = new RealDate(2026, 11, 26, 10, 0).getTime();
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [NOW])); } static now() { return NOW; } };
const A = 'Siêu thị Sài Đồng';
const U = (username, name, dept, perms = {}, posType = 'STORE') => ({ username, name, dept, posType, perms, active: true });
const NV = U('nv', 'Nguyễn Văn An', A), NV2 = U('nv2', 'Đỗ Bình', A), HR = U('hr', 'Nhân Sự', 'NS', { hrAttendanceManage: true }, 'HO'), AD = U('ad', 'Quản Trị', 'IT', { admin: true }, 'HO');
const users = [NV, NV2, HR, AD];
const w = require('./_attendanceBoardWorld')({ appData: { users, stores: [A], employeeProfiles: users.map((u, i) => ({ employeeCode: `BL${i + 1}`, username: u.username, status: 'ACTIVE', fullName: u.name })), publicHolidays: [], shiftTemplates: [], attendanceHoConfig: {},
  storeExternalCodes: { [A]: '268' }, hoLocationCodes: { 'Văn phòng HO': 'HO01' }, attendanceSourceConfig: { enabled: true, passwordEnc: 'x', syncFrom: '2026-12-01', view: 'v' } }, collections: {} });
const { archiveOldPunches } = require('../jobs/attendancePunchArchive');
const st = () => w.appData.attendancePunchArchiveState, T = w.punchTable;
const punch = (code, store, at, status) => w.punches.push({ code, store, at, status });
let ok = 0, bad = 0;
const test = async (n, fn) => { try { await fn(); ok++; console.log('PASS: ' + n); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack.split('\n').slice(0, 8).join('\n')}`); } };
(async () => {
  await w.start();
  await test('Lượt lấy 10 phút lưu luôn lượt chấm gốc, kể cả chưa khớp mã; lấy lại không ghi trùng', async () => {
    for (const t of ['06:20:00', '06:20:05', '14:02:00']) punch('BL1', '268', `2026-12-25 ${t}`); punch('', '268', '2026-12-25 07:00:00', 'Chưa gắn mã'); punch('BL77', '999', '2026-12-25 08:00:00');
    await w.sync(); assert.strictEqual(T.rows.length, 5); await w.sync({ force: true }); await w.sync({ force: true }); assert.strictEqual(T.rows.length, 5); assert.strictEqual(w.appData.attendanceSyncState.archiveError, null);
  });
  await test('Đối tác gắn mã sau: dòng trống mã được thay, không thành hai lượt; đối tác xoá dữ liệu thì HWS vẫn giữ', async () => {
    Object.assign(w.punches.find(p => p.code === ''), { code: 'BL2', status: '' }); await w.sync({ force: true }); assert.strictEqual(T.rows.length, 5); assert(!T.rows.some(r => r.EmployeeCode === '')); assert(T.rows.some(r => r.EmployeeCode === 'BL2'));
    w.punches.splice(0, 1); await w.sync({ force: true }); assert.strictEqual(T.rows.length, 5);
  });
  await test('Chưa chạy schema.sql: việc tính công vẫn chạy, màn hình báo thiếu bảng', async () => {
    T.fail = "Invalid object name 'dbo.AttendancePunches'"; const r = await w.sync({ force: true }); assert.strictEqual(r.ok, true); assert.match(w.appData.attendanceSyncState.archiveError, /Invalid/);
    const s = await w.api(HR, 'GET', '/api/attendance-board/source'); assert.strictEqual(s.status, 200); assert.strictEqual(s.body.archive.ready, false); assert(!JSON.stringify(s.body).includes('Invalid')); w.calls.length = 0; assert.strictEqual((await archiveOldPunches()).ok, false); assert.strictEqual(w.calls.length, 0, 'thiếu bảng thì không hỏi đối tác');
    T.fail = 'mất kết nối'; const s2 = (await w.api(HR, 'GET', '/api/attendance-board/source')).body.archive; assert.deepStrictEqual([s2.ready, s2.failed], [true, true]); T.fail = null;
  });
  await test('Lấy lùi dữ liệu cũ: từng đoạn 7 ngày, đúng tới ngày đã chọn, không tính lại công', async () => {
    punch('BL1', '268', '2025-01-01 06:00:00'); punch('BL1', '268', '2024-12-31 23:59:59'); punch('BL1', '268', '2026-03-10 06:00:00'); w.appData.attendanceSourceConfig.archiveFrom = '2025-01-01'; w.calls.length = 0; const records = JSON.stringify(w.collections.attendanceRecords);
    const r = await archiveOldPunches(); assert.strictEqual(r.done, true); assert.strictEqual(st().cursor, '2025-01-01'); assert(w.calls.every(([a, b]) => (RealDate.parse(b) - RealDate.parse(a)) / 864e5 <= 7), 'mỗi lần tối đa 7 ngày');
    const days = new Set(); w.calls.forEach(([a, b]) => { for (let d = RealDate.parse(a); d < RealDate.parse(b); d += 864e5) days.add(d); }); assert.strictEqual(days.size, (RealDate.parse('2026-12-27') - RealDate.parse('2025-01-01')) / 864e5, 'không sót ngày nào');
    assert(T.rows.some(r2 => r2.PunchAt === '2025-01-01 06:00:00')); assert(!T.rows.some(r2 => r2.PunchAt.startsWith('2024'))); assert.strictEqual(JSON.stringify(w.collections.attendanceRecords), records);
    w.calls.length = 0; assert.strictEqual((await archiveOldPunches()).done, true); assert.strictEqual(w.calls.length, 0, 'xong rồi thì không hỏi đối tác nữa');
  });
  await test('Lỗi giữa chừng thì lượt sau làm tiếp từ chỗ dở; chọn ngày cũ hơn thì lấy thêm phần còn thiếu', async () => {
    w.appData.attendanceSourceConfig.archiveFrom = '2024-06-01'; const real = w.calls.push.bind(w.calls); let n = 0; w.calls.length = 0; w.calls.push = (x) => { if (++n === 5) w.sourceError = 'mất mạng'; return real(x); };
    assert.strictEqual((await archiveOldPunches()).ok, false); assert.strictEqual(st().cursor, '2024-12-04'); assert.strictEqual(st().runningSince, null); delete w.calls.push; w.sourceError = null; w.calls.length = 0;
    await archiveOldPunches(); assert.strictEqual(w.calls[0][1], '2024-12-04'); assert.strictEqual(st().cursor, '2024-06-01'); assert(T.rows.some(r => r.PunchAt === '2024-12-31 23:59:59'));
  });
  await test('Sang ngày mới rà lại 31 ngày (máy gửi bù muộn); ngừng lấy lâu hoặc đổi nguồn thì lấy lại từ đầu; tiến trình khác đang chạy thì thôi', async () => {
    punch('BL2', '268', '2026-12-05 06:00:00'); NOW += 864e5; w.calls.length = 0; await archiveOldPunches(); assert.strictEqual(w.calls.at(-1)[0], '2026-11-26'); assert(T.rows.some(r => r.PunchAt === '2026-12-05 06:00:00'));
    NOW += 40 * 864e5; w.calls.length = 0; await archiveOldPunches(); assert.strictEqual(w.calls.at(-1)[0], '2024-06-01'); w.appData.attendanceSourceConfig.host = 'moi'; w.calls.length = 0; await archiveOldPunches(); assert.strictEqual(w.calls.at(-1)[0], '2024-06-01');
    NOW += 864e5; st().runningSince = NOW - 1000; assert.strictEqual((await archiveOldPunches()).skipped, true); st().runningSince = null;
    w.appData.attendanceSourceConfig.enabled = false; assert.strictEqual((await archiveOldPunches()).skipped, true, 'chưa bật tự động lấy'); w.appData.attendanceSourceConfig.enabled = true; NOW -= 42 * 864e5;
  });
  await test('Xem: ghép tên nhân viên, đơn vị, nơi chấm; lọc theo tên, nơi chấm, lượt chưa khớp; chỉ Nhân Sự và Quản Trị', async () => {
    const get = async (q, u = HR) => w.api(u, 'GET', `/api/attendance-board/punches?from=2026-12-25&to=2026-12-25${q}`);
    assert.strictEqual((await get('', NV)).status, 403); const all = (await get('')).body; assert.strictEqual(all.total, 5); assert.deepStrictEqual(all.rows[0], { day: '25/12/2026', time: '14:02:00', employeeCode: 'BL1', name: 'Nguyễn Văn An', dept: A, storeCode: '268', place: A, note: '' });
    assert.strictEqual((await get('&q=do%20binh')).body.total, 1); assert.strictEqual((await get('&q=bl1')).body.total, 3); assert.strictEqual((await get('&q=khongco')).body.total, 0);
    assert.strictEqual((await get(`&place=${encodeURIComponent(A)}`)).body.total, 4); const un = (await get('&unmatched=1')).body; assert.strictEqual(un.total, 1); assert.match(un.rows[0].note, /Hồ Sơ Nhân Sự; Mã Điểm/);
    w.appData.storeExternalCodes['Siêu thị Mới'] = '999'; assert.match((await get('&unmatched=1')).body.rows[0].place, /Siêu thị Mới/); assert.strictEqual((await w.api(HR, 'GET', '/api/attendance-board/punches?from=2026-01-01&to=2026-12-25')).status, 400);
    const x = await fetch(`http://127.0.0.1:${w.server.address().port}/api/attendance-board/punches?from=2026-12-25&to=2026-12-25&format=xlsx`); const wb = new (require('exceljs').Workbook)(); await wb.xlsx.load(Buffer.from(await x.arrayBuffer())); assert.strictEqual(wb.worksheets[0].actualRowCount, 6);
  });
  await test('Cấu hình: ngày lưu cũ sai thì báo lỗi; tham số không vượt giới hạn SQL Server; tên cột đúng schema', async () => {
    const { buildSourceConfig } = require('../lib/attendanceSource'); const base = { host: 'h', database: 'd', user: 'u', password: 'p', view: 'dbo.v', colStore: 'a', colEmployee: 'b', colTime: 'c', syncFrom: '2026-12-01' };
    assert.strictEqual(buildSourceConfig({ ...base, archiveFrom: '2025-01-01' }, {}, 'ad').archiveFrom, '2025-01-01'); assert.throws(() => buildSourceConfig({ ...base, archiveFrom: '1899-01-01' }, {}, 'ad')); assert.throws(() => buildSourceConfig({ ...base, archiveFrom: 'abc' }, {}, 'ad'));
    const src = require('fs').readFileSync(require.resolve('../lib/attendancePunchStore'), 'utf8'), ddl = /CREATE TABLE dbo\.AttendancePunches \(([\s\S]*?)\n    \);/.exec(require('fs').readFileSync(require('path').join(__dirname, '../sql/schema.sql'), 'utf8'))[1];
    for (const c of /INSERT INTO dbo\.AttendancePunches \(([^)]*)\)/.exec(src)[1].split(', ')) assert(new RegExp(`^\\s+${c}\\s`, 'm').test(ddl), c); assert(+/ROWS_PER_QUERY = (\d+)/.exec(src)[1] * 4 < 2100);
  });
  w.server.close(); console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
