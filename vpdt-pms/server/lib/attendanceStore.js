// lib/attendanceStore.js — Đọc bản ghi công theo KHOẢNG NGÀY/NHÂN VIÊN. Có dữ liệu máy chấm công thì dbo.AttendanceRecords thêm
// hàng chục nghìn dòng mỗi tháng: không nơi nào được tải cả bảng (getAllForCollection('attendanceRecords')) nữa.
const { getPool, sql } = require('../db');
const { getAppDataValue, getAppDataValueCached, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');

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

// Bản ghi công có tệp đính kèm (Trường Bổ Sung của form bổ sung công tay): chỉ bản ghi tạo tay mới có, nên nhớ sẵn danh sách Id
// thay vì quét nội dung cả bảng mỗi lần kiểm tra quyền mở tệp. Lần đầu quét 1 lượt để gom bản ghi cũ.
const FILE_IDS_KEY = 'attendanceFileIds';
async function getAttendanceFileIds() {
  const saved = await getAppDataValueCached(FILE_IDS_KEY);
  if (Array.isArray(saved)) return saved;
  const pool = await getPool();
  const result = await pool.request().query("SELECT Id FROM dbo.AttendanceRecords WHERE Payload LIKE N'%/uploads/%'");
  await setAppDataValueIfMissing(FILE_IDS_KEY, result.recordset.map(r => Number(r.Id)));
  return (await getAppDataValue(FILE_IDS_KEY)) || [];
}
// Gọi TRƯỚC khi ghi bản ghi: thừa 1 Id thì vô hại, thiếu thì tệp bị coi là mồ côi.
async function rememberAttendanceFile(record) {
  if (!JSON.stringify(record).includes('/uploads/')) return;
  await getAttendanceFileIds();
  await withLockedAppDataValue(FILE_IDS_KEY, (cur) => [...new Set([...(cur || []), Number(record.id)])]);
}
async function getAttendanceWithFiles() {
  const ids = (await getAttendanceFileIds()).filter(Number.isSafeInteger);
  if (!ids.length) return [];
  const pool = await getPool();
  const out = [];
  for (let i = 0; i < ids.length; i += 1000) {
    const result = await pool.request().query(`SELECT Payload FROM dbo.AttendanceRecords WHERE Id IN (${ids.slice(i, i + 1000).join(',')})`);
    out.push(...result.recordset.map(r => JSON.parse(r.Payload)));
  }
  return out;
}

module.exports = { queryAttendance, getAttendanceRecord, getAttendanceWithFiles, rememberAttendanceFile };
