// tests/test-attendance-explain-reminder.js — v33.12: nhắc giải trình công mỗi sáng. Job THẬT, bảng công THẬT, dữ liệu trong bộ nhớ (_attendanceBoardWorld.js).
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const assert = require('assert'), eq = assert.strictEqual, RealDate = Date; let clock = new RealDate(2026, 11, 24, 8, 5).getTime(); const base = RealDate.now(), t0 = () => clock + (RealDate.now() - base);
global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [t0()])); } static now() { return t0(); } }; const at = (d, h, m = 0) => { clock = new RealDate(2026, 11, d, h, m).getTime(); };
const u = (username, name, dept, posType, x = {}) => ({ username, name, dept, posType, perms: {}, active: true, ...x }), users = [u('a', 'Nguyễn Văn A', 'IT', 'HO'), u('b', 'Trần Thị B', 'IT', 'HO'), u('c', 'Lê Văn C', 'IT', 'HO', { active: false }), u('d', 'Phạm D', 'IT', 'HO')], employeeProfiles = users.map((x, i) => ({ id: i + 1, employeeCode: `BL${i + 1}`, username: x.username, status: x.username === 'd' ? 'INACTIVE' : 'ACTIVE' }));
const days = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'], iso = (d) => new RealDate(2026, 11, d, 7, 58).toISOString();
const w = require('./_attendanceBoardWorld')({ appData: { users, employeeProfiles, attendanceHoConfig: { startTime: '08:00', endTime: '17:30', lateGraceMinutes: 5, explainDays: 3 }, publicHolidays: [], shiftTemplates: [], attendanceSourceConfig: { enabled: true }, attendanceSyncState: { lastOkAt: iso(24), dataDays: days } }, collections: { attendanceRecords: [], leaveRequests: [], hrProcesses: [], payrollPeriods: [], shiftRoster: [] } });
const sent = [], nf = require.resolve('../lib/notifications'); let failFor = ''; require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (who, type, title, message, link) => { if (who[0] === failFor) throw new Error('lỗi gửi giả'); sent.push({ who: who[0], title, message, link }); } }, children: [], paths: [] };
const attendance = require('../lib/attendance'), { runExplainReminder, STATE_KEY } = require('../jobs/attendanceExplainReminder'); let id = 0;
const rec = (n, day, inn, out) => w.collections.attendanceRecords.push({ id: ++id, employeeCode: `BL${n}`, workDate: day, recordType: 'WORK', checkInTime: inn && `${day}T${inn}:00`, checkOutTime: out && `${day}T${out}:00` });
let ok = 0, bad = 0; const run = async (name, fn) => { try { await fn(); ok++; console.log('  ✅', name); } catch (e) { bad++; console.log('  FAIL', name, '\n   ->', e.stack.split('\n').slice(0, 5).join('\n')); } };
(async () => {
  for (const n of [1, 2, 3, 4]) for (const d of days.slice(0, 3)) { if (n === 1 && d === days[2]) rec(n, d, '08:17', '16:10'); else if (n === 1 && d === days[1]) rec(n, d, '07:55', null); else if (n > 2 && d === days[2]) rec(n, d, '09:00', '17:35'); else rec(n, d, '07:55', '17:35'); }
  await run('Chưa tới 08:00, chưa bật máy, hôm nay chưa lấy được dữ liệu, tắt nhắc: không gửi và không tính là đã nhắc', async () => {
    at(24, 7, 50); assert((await runExplainReminder()).skipped); at(24, 8, 5); for (const [k, patch] of [['attendanceSourceConfig', { enabled: false }], ['attendanceSyncState', { lastOkAt: iso(23) }], ['attendanceHoConfig', { explainRemind: false }], ['attendanceHoConfig', { explainDays: 0 }]]) { const old = w.appData[k]; w.appData[k] = { ...old, ...patch }; assert((await runExplainReminder()).skipped, k); w.appData[k] = old; } eq(sent.length, 0); eq(w.appData[STATE_KEY], undefined);
  });
  await run('Buổi sáng: gộp các ngày vào một thông báo, ghi số phút và hạn; người đủ công, đã nghỉ, tài khoản khoá không nhận', async () => {
    eq((await runExplainReminder()).sent, 1); eq(sent.length, 1); const m = sent[0]; eq(m.who, 'a'); eq(m.title, 'Bạn có ngày công cần giải trình'); eq(m.message, '22/12: Thiếu giờ về (hạn 25/12); 23/12: Đi muộn 17 phút, Về sớm 80 phút (hạn 26/12). Bấm để giải trình.'); eq(m.link, '/hrAttendance/self');
    at(24, 8, 20); assert((await runExplainReminder()).skipped); eq(sent.length, 1);
  });
  await run('Hôm sau: chỉ nhắc lại khi có ngày tới hạn cuối; ngày đã giải trình thì thôi', async () => {
    at(25, 9); w.appData.attendanceSyncState = { lastOkAt: iso(25), dataDays: days }; for (const n of [1, 2]) rec(n, days[3], '07:55', '17:35'); await runExplainReminder(); eq(sent.length, 2); eq(sent[1].title, 'Hôm nay là hạn cuối giải trình công'); assert(sent[1].message.startsWith('22/12: Thiếu giờ về (hạn hôm nay); 23/12'));
    const r = w.collections.attendanceRecords.find(x => x.employeeCode === 'BL1' && x.workDate === days[2]); r.explain = { type: 'LATE_EARLY', reason: 'kẹt xe', status: 'PENDING' }; at(26, 9); w.appData.attendanceSyncState.lastOkAt = iso(26); await runExplainReminder(); eq(sent.length, 2);
    r.explain = undefined; w.appData[STATE_KEY].lastDay = '2026-12-25'; w.appData[STATE_KEY].sent = { [`BL1|${days[2]}`]: 1 }; await runExplainReminder(); eq(sent.length, 3); assert(sent[2].message.includes('23/12') && !sent[2].message.includes('22/12')); // 22/12 đã quá hạn
  });
  await run('Có ngày mới giữa chừng thì nhắc cả ngày đó; một người gửi lỗi không chặn người khác; hai tiến trình cùng chạy chỉ gửi một lần', async () => {
    at(27, 9); w.appData.attendanceSyncState = { lastOkAt: iso(27), dataDays: [...days, '2026-12-25'] }; w.collections.attendanceRecords = w.collections.attendanceRecords.filter(r => r.employeeCode !== 'BL2' || r.workDate !== days[3]); rec(1, '2026-12-25', '08:30', '17:35'); rec(2, days[3], '10:00', '17:35'); rec(2, '2026-12-25', '07:55', '17:35'); failFor = 'a'; sent.length = 0; const err = console.error; console.error = () => {};
    const both = await Promise.all([runExplainReminder(), runExplainReminder()]); console.error = err; eq(sent.length, 1); eq(sent[0].who, 'b'); eq(both.filter(x => x.sent === 1).length, 1);
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
