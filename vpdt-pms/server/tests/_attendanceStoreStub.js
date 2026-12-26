// Giả lập lib/attendanceStore.js (kèm lib/rosterStore.js) trên nền recordStore đã stub sẵn của từng file test (gọi SAU khi stub lib/recordStore).
'use strict';
const path = require('path');
const full = require.resolve(path.join(__dirname, '../lib/attendanceStore'));
module.exports = function stubAttendanceStore() {
  require('./_rosterStoreStub')();
  const all = async () => {
    const { getAllForCollection, getAllForCollectionCached } = require('../lib/recordStore');
    return (await (getAllForCollection || getAllForCollectionCached || (() => []))('attendanceRecords')) || [];
  };
  const queryAttendance = async ({ from, to, employeeCodes } = {}) => (await all())
    .filter(r => (!from || r.workDate >= from) && (!to || r.workDate <= to) && (!employeeCodes || employeeCodes.includes(r.employeeCode))).map(r => JSON.parse(JSON.stringify(r)));
  const exports = {
    queryAttendance, getAttendanceRecord: async (code, day) => (await queryAttendance({ from: day, to: day, employeeCodes: [code] }))[0] || null,
    getAttendanceWithFiles: async () => (await all()).filter(r => JSON.stringify(r).includes('/uploads/')), rememberAttendanceFile: async () => {}
  };
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
  return exports;
};
