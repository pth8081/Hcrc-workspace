// lib/attendanceStore.js — Đọc bản ghi công theo KHOẢNG NGÀY/NHÂN VIÊN. Có dữ liệu máy chấm công thì dbo.AttendanceRecords thêm
// hàng chục nghìn dòng mỗi tháng: không nơi nào được tải cả bảng (getAllForCollection('attendanceRecords')) nữa.
const { getPool, sql } = require('../db');

const MAX_CODES_IN_SQL = 500;

async function queryAttendance({ from, to, employeeCodes } = {}) {
  const codes = employeeCodes ? [...new Set([...employeeCodes].filter(Boolean).map(String))] : null;
  if (codes && !codes.length) return [];
  const pool = await getPool();
  const req = pool.request();
  const where = [];
  if (from) { req.input('from', sql.NVarChar(10), from); where.push('WorkDate >= CONVERT(date, @from, 23)'); }
  if (to) { req.input('to', sql.NVarChar(10), to); where.push('WorkDate <= CONVERT(date, @to, 23)'); }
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

// Bản ghi công có tệp đính kèm (Trường Bổ Sung của form bổ sung công tay) — chỉ phục vụ kiểm tra quyền mở tệp. Phải quét nội
// dung nên nhớ 1 phút; bổ sung công tay ở tiến trình này thì quên ngay.
const FILES_TTL_MS = 60 * 1000;
let filesCache = null;
async function getAttendanceWithFiles() {
  if (filesCache && filesCache.expiresAt > Date.now()) return filesCache.value;
  const value = (async () => {
    const pool = await getPool();
    const result = await pool.request().query("SELECT Payload FROM dbo.AttendanceRecords WHERE Payload LIKE N'%/uploads/%'");
    return result.recordset.map(r => JSON.parse(r.Payload));
  })();
  filesCache = { value, expiresAt: Date.now() + FILES_TTL_MS };
  value.catch(() => { filesCache = null; });
  return value;
}
function forgetAttendanceFiles() { filesCache = null; }

module.exports = { queryAttendance, getAttendanceRecord, getAttendanceWithFiles, forgetAttendanceFiles };
