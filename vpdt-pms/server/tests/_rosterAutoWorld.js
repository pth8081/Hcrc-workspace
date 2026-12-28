// Siêu thị giả cho test phân ca tự động (v33.32): 10 bán hàng, 4 thu ngân, 3 kho, 1 giám đốc. Route THẬT, CSDL trong bộ nhớ.
'use strict';
const http = require('http');
const A = 'Cửa hàng 5 Hàm Tử Quan', B = 'Siêu thị Sài Đồng';
const NAMES = { 'Bán hàng': ['Nguyễn Văn An', 'Phạm Thị Bình', 'Đỗ Minh Châu', 'Hoàng Thu Dung', 'Vũ Quốc Em', 'Bùi Thị Giang', 'Lê Văn Hải', 'Trần Thu Hoa', 'Đinh Văn Khoa', 'Mai Thị Lan'], 'Thu ngân': ['Ngô Thị Mai', 'Phan Văn Nam', 'Tạ Thị Oanh', 'Cao Thị Phương'], 'Nhân viên kho': ['Lý Văn Quân', 'Hồ Văn Sơn', 'Dương Văn Tú'], 'Cửa hàng trưởng': ['Trịnh Văn Uy'] };
module.exports = () => {
  const users = [], U = (username, name, dept, posType, jobTitle, perms = {}) => { const x = { username, name, dept, posType, jobTitle, perms, active: true, totpEnabled: true }; users.push(x); return x; };
  let n = 3100; for (const [title, l] of Object.entries(NAMES)) for (const name of l) { n++; U(`bl${n}`, name, A, 'STORE', title, title === 'Cửa hàng trưởng' ? { hrShiftRosterManage: true } : {}); }
  const QL = users.at(-1), HR = U('hr', 'Nhân Sự', 'Nhân Sự', 'HO', 'Chuyên viên', { hrAttendanceManage: true }), QLB = U('qlb', 'Quản Lý B', B, 'STORE', 'Giám đốc siêu thị', { hrShiftRosterManage: true }); U('nvb', 'Nhân Viên B', B, 'STORE', 'Bán hàng');
  const employeeProfiles = users.map((x, i) => ({ id: i + 1, employeeCode: x.username.toUpperCase(), username: x.username, status: 'ACTIVE', fullName: x.name }));
  const shiftTemplates = [{ id: 1, shiftCode: 'S', shiftName: 'Ca sáng', startTime: '06:00', endTime: '14:00', standardHours: 8, isActive: true }, { id: 2, shiftCode: 'C', shiftName: 'Ca chiều', startTime: '14:00', endTime: '22:00', standardHours: 8, isActive: true }];
  const w = require('./_attendanceBoardWorld')({ appData: { users, employeeProfiles, stores: [A, B], shiftTemplates, publicHolidays: [{ date: '2027-01-01', name: 'Tết Dương Lịch' }], attendanceHoConfig: {}, payrollRateConfig: { standardWorkDaysStore: 26 } },
    collections: { shiftRoster: [], hrProcesses: [], leaveRequests: [], payrollPeriods: [], shiftSwapRequests: [], notifications: [] } });
  const nf = require.resolve('../lib/notifications'); w.bells = []; require.cache[nf] = { id: nf, filename: nf, loaded: true, exports: { notifyUsers: async (to, type, title, message, link) => { w.bells.push({ to, title, message, link }); } }, children: [], paths: [] };
  const lim = require.resolve('../lib/uploadRateLimiter'); require.cache[lim] = { id: lim, filename: lim, loaded: true, exports: (q, r, x) => x(), children: [], paths: [] };
  const leave = (code, from, to, type = 'ANNUAL', over = {}) => w.collections.leaveRequests.push({ id: 1 + w.collections.leaveRequests.length, employeeCode: code, fromDate: from, toDate: to, leaveType: type, typeLabel: { ANNUAL: 'Phép năm', SICK: 'Bản thân ốm', COMP: 'Nghỉ bù', UNPAID: 'Nghỉ không lương' }[type], unit: 'DAY', status: 'APPROVED', ...over });
  w.startRoster = async () => { const express = require('express'), app = express(); app.use(express.json({ limit: '5mb' })); app.use('/api/shift-roster', require('../routes/shiftRosterImport')); w.api = http.createServer(app); await new Promise(r => w.api.listen(0, '127.0.0.1', r)); return w.api.address().port; };
  return { w, A, B, QL, QLB, HR, users, leave, code: (name) => users.find(u => u.name === name).username.toUpperCase() };
};
