// Dữ liệu giả cho lương theo Tổng Công (v34.02): tháng 12/2026, lễ mẫu 24/12. Nền là _payrollKpiWorld.js, thêm chấm công, đơn nghỉ, ca.
'use strict';
const path = require('path'), clone = (x) => JSON.parse(JSON.stringify(x));
module.exports = function createWorkWorld() {
  const w = require('./_payrollKpiWorld')(), C = w.codes, D = (d) => `2026-12-${String(d).padStart(2, '0')}`, iso = (d, t) => new Date(`${D(d)}T${t}:00`).toISOString();
  const full = require.resolve(path.join(__dirname, '..', 'lib/rosterStore')); require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: { queryRoster: async ({ from, to }) => clone((w.records.shiftRoster || []).filter(r => r.workDate >= from && r.workDate <= to)) }, children: [], paths: [] };
  const weekday = (d) => ![0, 6].includes(new Date(`${D(d)}T00:00:00`).getDay()), days = Array.from({ length: 31 }, (_, i) => i + 1); let id = 0;
  const rec = (who, d, o = {}) => ({ id: ++id, employeeCode: C[who], workDate: D(d), workModel: who === 'em' ? 'SHIFT_BASED' : 'OFFICE_HOURS', recordType: 'WORK', checkInTime: iso(d, '07:55'), checkOutTime: iso(d, '17:05'), hoursWorked: 9.17, ...o });
  Object.assign(w.appData, { publicHolidays: [{ date: D(24), name: 'Lễ mẫu' }], attendanceHoConfig: { startTime: '08:00', endTime: '17:00', breakMinutes: 60, standardHoursPerDay: 8, lateGraceMinutes: 5 }, shiftTemplates: [{ id: 1, shiftName: 'Hành chính ST', startTime: '08:00', endTime: '17:00', breakMinutes: 60 }], attendanceSyncState: { dataDays: days.map(D) } });
  const office = days.filter(d => weekday(d) && d !== 24), leave = (who, a, z, type, pay) => ({ id: ++id, employeeCode: C[who], leaveType: type, pay, unit: 'DAY', fromDate: D(a), toDate: D(z), daysCount: z - a + 1, status: 'APPROVED' });
  // an: 2 ngày phép. binh: 2 ngày không lương. cuong: vắng 09/12 chưa xử lý. dung: vào làm 16/12. em (siêu thị): 24 ngày. quan (siêu thị): có ca mà không có dữ liệu chấm.
  w.records.attendanceRecords = [...office.flatMap(d => [!(d === 10 || d === 11) && rec('an', d), !(d === 14 || d === 15) && rec('binh', d), d !== 9 && rec('cuong', d), d >= 16 && rec('dung', d), rec('luong', d)]).filter(Boolean), ...[['an', 10, 'LEAVE_PAID'], ['an', 11, 'LEAVE_PAID'], ['binh', 14, 'LEAVE_UNPAID'], ['binh', 15, 'LEAVE_UNPAID']].map(([who, d, recordType]) => rec(who, d, { recordType, checkInTime: null, checkOutTime: null, hoursWorked: null })), ...days.filter(d => d !== 24).slice(0, 23).map(d => rec('em', d))];
  w.records.leaveRequests = [leave('an', 10, 11, 'ANNUAL', 'COMPANY'), leave('binh', 14, 15, 'UNPAID', 'NONE')];
  w.records.shiftRoster = days.filter(d => d <= 22).map(d => ({ id: ++id, employeeCode: C.quan, workDate: D(d), shiftTemplateId: 1, status: 'SCHEDULED' }));
  w.appData.employeeProfiles.find(p => p.username === 'dung').joinDateAtHcrc = D(16); w.records.laborContracts.find(c => c.employeeCode === C.dung).startDate = D(16);
  w.newPeriod = (m, y) => { const p = w.period(m, y); p.payByWork = true; return p; }; w.record = (p) => w.records.payrollPeriods.find(x => x.id === p.id);
  return Object.assign(w, { D });
};
