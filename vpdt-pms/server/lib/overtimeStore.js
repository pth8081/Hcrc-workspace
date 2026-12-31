// lib/overtimeStore.js — Đơn làm thêm (dbo.OvertimeRequests). Chỉ đọc theo điều kiện, không nơi nào tải cả bảng.
// Chưa chạy schema.sql (chưa có bảng): đọc với allowMissing trả rỗng để Lương, đơn nghỉ... vẫn chạy; ghi thì báo rõ.
const { getPool, sql } = require('../db');
const { HttpError } = require('./httpErrors');

const MAX_CODES = 1000;
const isMissingTable = (err) => err?.number === 208 || /Invalid object name/i.test(err?.message || '');
const explain = (err) => (isMissingTable(err) ? new HttpError(503, 'Chức năng Làm Thêm chưa sẵn sàng: Quản Trị cần chạy sql/schema.sql của bản này') : err);

const bind = (req, r) => req.input('id', sql.BigInt, r.id).input('code', sql.NVarChar(50), r.employeeCode).input('day', sql.NVarChar(10), r.workDate).input('status', sql.NVarChar(20), r.status)
  .input('settlement', sql.NVarChar(10), r.settlement || null).input('payMonth', sql.NVarChar(7), r.payMonth || null).input('payload', sql.NVarChar(sql.MAX), JSON.stringify(r));

async function queryOvertime({ from, to, employeeCodes, statuses, settlement, payMonth, allowMissing = false } = {}) {
  const codes = employeeCodes ? [...new Set([...employeeCodes].filter(Boolean).map(String))] : null;
  if (codes && !codes.length) return [];
  if (!from && !codes && !statuses && !payMonth) throw new Error('queryOvertime(): phải có ít nhất một điều kiện');
  const req = (await getPool()).request(), where = [];
  if (from) { req.input('from', sql.NVarChar(10), from); where.push('WorkDate >= CONVERT(date, @from, 23)'); }
  if (to) { req.input('to', sql.NVarChar(10), to); where.push('WorkDate <= CONVERT(date, @to, 23)'); }
  if (settlement) { req.input('settlement', sql.NVarChar(10), settlement); where.push(['PAY', 'COMP'].includes(settlement) ? "Settlement IN (@settlement, 'SPLIT')" : 'Settlement = @settlement'); } // SPLIT (v33.89) vừa vào lương vừa vào nghỉ bù
  if (payMonth) { req.input('payMonth', sql.NVarChar(7), payMonth); where.push('PayMonth = @payMonth'); }
  if (statuses) where.push(`Status IN (${statuses.map((s, i) => { req.input(`s${i}`, sql.NVarChar(20), s); return `@s${i}`; }).join(',')})`);
  if (codes && codes.length <= MAX_CODES) where.push(`EmployeeCode IN (${codes.map((c, i) => { req.input(`c${i}`, sql.NVarChar(50), c); return `@c${i}`; }).join(',')})`);
  let rows;
  try { rows = (await req.query(`SELECT Payload FROM dbo.OvertimeRequests WHERE ${where.join(' AND ')} ORDER BY WorkDate DESC, Id DESC`)).recordset.map(r => JSON.parse(r.Payload)); } catch (err) {
    if (allowMissing && isMissingTable(err)) return [];
    throw explain(err);
  }
  if (!codes || codes.length <= MAX_CODES) return rows;
  const wanted = new Set(codes);
  return rows.filter(r => wanted.has(r.employeeCode));
}
async function getOvertime(id) {
  if (!Number.isSafeInteger(id)) return null;
  try { const r = (await (await getPool()).request().input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.OvertimeRequests WHERE Id = @id')).recordset[0]; return r ? JSON.parse(r.Payload) : null; } catch (err) { throw explain(err); }
}
async function insertOvertime(record) {
  for (let attempt = 1; ; attempt++) {
    record.id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    try {
      await bind((await getPool()).request(), record).query('INSERT INTO dbo.OvertimeRequests (Id, EmployeeCode, WorkDate, Status, Settlement, PayMonth, Payload) VALUES (@id, @code, CONVERT(date, @day, 23), @status, @settlement, @payMonth, @payload)');
      return record;
    } catch (err) { if (err.number === 2627 && attempt < 5) continue; throw explain(err); }
  }
}
// Sửa một đơn trong khoá dòng: mutate(bản mới nhất) trả bản mới.
async function updateOvertime(id, mutate) {
  if (!Number.isSafeInteger(id)) throw new HttpError(400, 'id không hợp lệ');
  const tx = new sql.Transaction(await getPool());
  await tx.begin();
  try {
    const found = (await new sql.Request(tx).input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.OvertimeRequests WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id')).recordset[0];
    if (!found) throw new HttpError(404, 'Không tìm thấy đơn làm thêm');
    const next = await mutate(JSON.parse(found.Payload));
    next.id = id;
    await bind(new sql.Request(tx), next).query('UPDATE dbo.OvertimeRequests SET EmployeeCode = @code, WorkDate = CONVERT(date, @day, 23), Status = @status, Settlement = @settlement, PayMonth = @payMonth, Payload = @payload WHERE Id = @id');
    await tx.commit();
    return next;
  } catch (err) { await tx.rollback().catch(() => {}); throw explain(err); }
}
// Đổi Mã Nhân Viên: chuyển đơn sang mã mới.
async function renameOvertimeEmployee(oldCode, newCode) {
  const rows = await queryOvertime({ employeeCodes: [oldCode], allowMissing: true });
  for (const r of rows) await updateOvertime(r.id, (cur) => ({ ...cur, employeeCode: newCode }));
  return rows.length;
}

module.exports = { queryOvertime, getOvertime, insertOvertime, updateOvertime, renameOvertimeEmployee };
