// lib/explainDraftStore.js — Giải trình công nhân viên đã điền mà chưa gửi (dbo.AttendanceExplainDrafts, v33.29), mỗi người mỗi ngày một dòng.
// Để riêng, không ghi vào bản ghi chấm công: chưa gửi thì không ảnh hưởng công, lương và không ai khác thấy.
// Chưa chạy schema.sql (chưa có bảng): đọc trả rỗng, ghi thì báo rõ.
const { getPool, sql } = require('../db');
const { HttpError } = require('./httpErrors');

const isMissingTable = (err) => err?.number === 208 || /Invalid object name/i.test(err?.message || '');
const explain = (err) => (isMissingTable(err) ? new HttpError(503, 'Chưa lưu được giải trình: Quản Trị cần chạy sql/schema.sql của bản này') : err);
const FIELDS = ['type', 'leaveTypeId', 'reason', 'timeIn', 'timeOut', 'timeIn2', 'timeOut2', 'startTime', 'endTime', 'startTime2', 'endTime2', 'half']; // startTime...: nghỉ theo giờ thay cho đi muộn (cặp 1), về sớm (cặp 2)
const pick = (x) => Object.fromEntries(FIELDS.filter(k => x?.[k]).map(k => [k, String(x[k])]));

// → [{ employeeCode, workDate, draft }]. Không có employeeCode: của mọi người (nhắc việc).
async function listDrafts({ employeeCode, from, to }) {
  const req = (await getPool()).request().input('from', sql.NVarChar(10), from).input('to', sql.NVarChar(10), to), where = ['WorkDate >= CONVERT(date, @from, 23)', 'WorkDate <= CONVERT(date, @to, 23)'];
  if (employeeCode) { req.input('code', sql.NVarChar(50), employeeCode); where.push('EmployeeCode = @code'); }
  try {
    return (await req.query(`SELECT EmployeeCode, CONVERT(nvarchar(10), WorkDate, 23) AS WorkDate, Payload FROM dbo.AttendanceExplainDrafts WHERE ${where.join(' AND ')} ORDER BY WorkDate`)).recordset.map(r => ({ employeeCode: r.EmployeeCode, workDate: r.WorkDate, draft: JSON.parse(r.Payload) }));
  } catch (err) { if (isMissingTable(err)) return []; throw err; }
}
// flags: tình trạng của ngày lúc điền (lib/attendanceBoard.js draftStale).
async function saveDraft(employeeCode, workDate, body, flags = []) {
  const draft = { ...pick(body), flags };
  try {
    await (await getPool()).request().input('code', sql.NVarChar(50), employeeCode).input('day', sql.NVarChar(10), workDate).input('payload', sql.NVarChar(sql.MAX), JSON.stringify(draft))
      .query(`MERGE dbo.AttendanceExplainDrafts WITH (HOLDLOCK) AS t USING (SELECT @code AS EmployeeCode, CONVERT(date, @day, 23) AS WorkDate) AS s ON t.EmployeeCode = s.EmployeeCode AND t.WorkDate = s.WorkDate
        WHEN MATCHED THEN UPDATE SET Payload = @payload, UpdatedAt = SYSUTCDATETIME() WHEN NOT MATCHED THEN INSERT (EmployeeCode, WorkDate, Payload) VALUES (s.EmployeeCode, s.WorkDate, @payload);`);
  } catch (err) { throw explain(err); }
  return draft;
}
// only: chỉ xoá khi nội dung còn đúng bản đã gửi (nhân viên vừa sửa ở máy khác thì giữ lại).
async function deleteDraft(employeeCode, workDate, only) {
  const req = (await getPool()).request().input('code', sql.NVarChar(50), employeeCode).input('day', sql.NVarChar(10), workDate); if (only) req.input('only', sql.NVarChar(sql.MAX), JSON.stringify(only));
  try { await req.query(`DELETE FROM dbo.AttendanceExplainDrafts WHERE EmployeeCode = @code AND WorkDate = CONVERT(date, @day, 23)${only ? ' AND Payload = @only' : ''}`); } catch (err) { if (!isMissingTable(err)) throw err; }
}
// Dọn bản điền dở đã quá lâu, không gửi được nữa.
async function purgeDrafts(before) {
  try { await (await getPool()).request().input('before', sql.NVarChar(10), before).query('DELETE FROM dbo.AttendanceExplainDrafts WHERE WorkDate < CONVERT(date, @before, 23)'); } catch (err) { if (!isMissingTable(err)) throw err; }
}
async function renameDraftEmployee(oldCode, newCode) {
  try { await (await getPool()).request().input('a', sql.NVarChar(50), oldCode).input('b', sql.NVarChar(50), newCode).query('UPDATE t SET EmployeeCode = @b FROM dbo.AttendanceExplainDrafts t WHERE EmployeeCode = @a AND NOT EXISTS (SELECT 1 FROM dbo.AttendanceExplainDrafts x WHERE x.EmployeeCode = @b AND x.WorkDate = t.WorkDate)'); } catch (err) { if (!isMissingTable(err)) throw err; }
}
module.exports = { listDrafts, saveDraft, deleteDraft, purgeDrafts, renameDraftEmployee, pick };
