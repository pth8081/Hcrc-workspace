// lib/attendanceStore.js — Đọc bản ghi công theo KHOẢNG NGÀY/NHÂN VIÊN. Có dữ liệu máy chấm công thì dbo.AttendanceRecords thêm
// hàng chục nghìn dòng mỗi tháng: không nơi nào được tải cả bảng (getAllForCollection('attendanceRecords')) nữa.
const { getPool, sql } = require('../db');

const MAX_CODES_IN_SQL = 500;

// pendingOnly: chỉ bản ghi có giải trình chờ duyệt.
async function queryAttendance({ from, to, employeeCodes, pendingOnly } = {}) {
  const codes = employeeCodes ? [...new Set([...employeeCodes].filter(Boolean).map(String))] : null;
  if (codes && !codes.length) return [];
  const pool = await getPool();
  const req = pool.request();
  const where = [];
  if (from) { req.input('from', sql.NVarChar(10), from); where.push('WorkDate >= CONVERT(date, @from, 23)'); }
  if (to) { req.input('to', sql.NVarChar(10), to); where.push('WorkDate <= CONVERT(date, @to, 23)'); }
  if (pendingOnly) where.push(`Payload LIKE N'%"status":"PENDING"%'`);
  if (codes && codes.length <= MAX_CODES_IN_SQL) {
    where.push(`EmployeeCode IN (${codes.map((c, i) => { req.input(`c${i}`, sql.NVarChar(50), c); return `@c${i}`; }).join(',')})`);
  }
  const result = await req.query(`SELECT Payload FROM dbo.AttendanceRecords${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`);
  const rows = result.recordset.map(r => JSON.parse(r.Payload));
  if (!codes || codes.length <= MAX_CODES_IN_SQL) return rows;
  const wanted = new Set(codes);
  return rows.filter(r => wanted.has(r.employeeCode));
}

async function getAttendanceRecord(employeeCode, workDate) {
  return (await queryAttendance({ from: workDate, to: workDate, employeeCodes: [employeeCode] }))[0] || null;
}

// Bản ghi công có tệp đính kèm (Trường Bổ Sung của form bổ sung công tay), xem lib/fileIdIndex.js.
const files = require('./fileIdIndex')('attendanceFileIds', 'AttendanceRecords');

module.exports = { queryAttendance, getAttendanceRecord, getAttendanceWithFiles: files.records, rememberAttendanceFile: files.remember };
