// lib/kpiSummaryStore.js — dbo.KpiSummaries: bảng tổng hợp KPI, mỗi đơn vị mỗi tháng một bảng (v33.97, lib/kpiSummary.js).
const { getPool, sql } = require('../db');
const { HttpError } = require('./httpErrors');
const missing = (err) => err?.number === 208 || /Invalid object name/i.test(err?.message || ''), explain = (err) => (missing(err) ? new HttpError(503, 'Bảng tổng hợp KPI chưa sẵn sàng: Quản Trị cần chạy sql/schema.sql của bản này') : err);
const bind = (req, x) => req.input('id', sql.BigInt, x.id).input('month', sql.NVarChar(7), x.month).input('block', sql.NVarChar(10), x.block).input('dept', sql.NVarChar(300), x.dept).input('status', sql.NVarChar(20), x.status).input('payload', sql.NVarChar(sql.MAX), JSON.stringify(x));
async function rowsOf(month, where = '', add = (q) => q) { return (await add((await getPool()).request().input('month', sql.NVarChar(7), month)).query(`SELECT Payload FROM dbo.KpiSummaries WHERE ReviewMonth = @month${where} ORDER BY Block, Dept`)).recordset.map(r => JSON.parse(r.Payload)); }
async function query(month, { allowMissing = false } = {}) { try { return await rowsOf(month); } catch (err) { if (allowMissing && missing(err)) return []; throw explain(err); } }
// Các bảng đang chờ xác nhận của mọi tháng.
async function queryOpen() { try { return (await (await getPool()).request().query("SELECT Payload FROM dbo.KpiSummaries WHERE Status = N'OPEN'")).recordset.map(r => JSON.parse(r.Payload)); } catch (err) { if (missing(err)) return []; throw err; } }
// Đổi mã nhân viên: bảng đã lập đi theo mã mới để phiếu vẫn được khoá điểm.
const renameIn = (x, from, to) => { const swap = (l) => l.map(r => (r.code === from ? { ...r, code: to } : r)); return { ...x, rows: swap(x.rows), excluded: swap(x.excluded) }; };
async function renameEmployee(from, to) {
  try { const like = `%"code":${JSON.stringify(from)}%`.replace(/[\\_[]/g, '\\$&'), ids = (await (await getPool()).request().input('like', sql.NVarChar(400), like).query("SELECT Id FROM dbo.KpiSummaries WHERE Payload LIKE @like ESCAPE '\\'")).recordset.map(r => Number(r.Id)); for (const id of ids) await update(id, (x) => renameIn(x, from, to)); } catch (err) { if (!missing(err) && err.statusCode !== 503 && err.status !== 503) throw err; }
}
// Chỉ đơn vị và trạng thái, cho phần cảnh báo ở Lương. Chưa có bảng SQL thì trả null.
async function statuses(month) { try { return (await (await getPool()).request().input('month', sql.NVarChar(7), month).query('SELECT Block, Dept, Status FROM dbo.KpiSummaries WHERE ReviewMonth = @month')).recordset.map(r => ({ block: r.Block, dept: r.Dept, status: r.Status })); } catch (err) { if (missing(err)) return null; throw err; } }
// Ai đã xong phiếu riêng nhưng bảng của đơn vị còn chờ bản ký nên KPI chưa kết thúc (v33.99). → Map('tháng|mã' → tên đơn vị). Bảng bị trả lại vẫn giữ tới khi lập lại và chốt, hoặc bỏ bảng; ai đã sang bảng khác cùng tháng thì theo bảng đó.
async function held({ from, to = from }) {
  const read = async (where) => (await (await getPool()).request().input('from', sql.NVarChar(7), from).input('to', sql.NVarChar(7), to).query(`SELECT Payload FROM dbo.KpiSummaries WHERE ReviewMonth >= @from AND ReviewMonth <= @to AND ${where}`)).recordset.map(r => JSON.parse(r.Payload));
  try { const rows = await read(`Status <> N'DONE' AND Payload LIKE N'%"sign":true%'`); return heldIn(rows.some(x => x.status === 'RETURNED') ? await read('1 = 1') : rows); } catch (err) { if (missing(err)) return new Map(); throw err; }
}
function heldIn(rows) {
  const keys = (x) => x.rows.map(r => `${x.month}|${r.code}`), live = new Set(rows.filter(x => x.status !== 'RETURNED').flatMap(keys));
  return new Map(rows.filter(x => x.sign && x.status !== 'DONE').flatMap(x => keys(x).filter(k => x.status !== 'RETURNED' || !live.has(k)).map(k => [k, x.dept])));
}
// Bảng đang giữ phiếu của một người trong tháng (đang chờ xác nhận, chờ bản ký hoặc đã hợp lệ).
async function holding(month, code) {
  try { const like = `%"code":${JSON.stringify(code)}%`.replace(/[\\_[]/g, '\\$&'); return (await rowsOf(month, " AND Status IN (N'OPEN', N'SIGN', N'DONE') AND Payload LIKE @like ESCAPE '\\'", (q) => q.input('like', sql.NVarChar(400), like))).find(x => x.rows.some(r => r.code === code)) || null; } catch (err) { if (missing(err)) return null; throw err; }
}
async function get(id) { if (!Number.isSafeInteger(id)) return null; try { const r = (await (await getPool()).request().input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.KpiSummaries WHERE Id = @id')).recordset[0]; return r ? JSON.parse(r.Payload) : null; } catch (err) { throw explain(err); } }
async function insert(x) {
  for (let i = 1; ; i++) { x.id = Date.now() * 1000 + Math.floor(Math.random() * 1000); try { await bind((await getPool()).request(), x).query('INSERT INTO dbo.KpiSummaries (Id, ReviewMonth, Block, Dept, Status, Payload) VALUES (@id, @month, @block, @dept, @status, @payload)'); return x; } catch (err) { if (err?.number !== 2627 && err?.number !== 2601) throw explain(err); if (/PK_KpiSummaries/i.test(err.message) && i < 5) continue; throw new HttpError(409, `Bảng tổng hợp của ${x.dept} vừa được lập ở nơi khác, vui lòng tải lại`); } }
}
// mutate trả bản mới, hoặc null để xoá.
async function update(id, mutate) {
  const tx = new sql.Transaction(await getPool()); await tx.begin();
  try {
    const row = (await new sql.Request(tx).input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.KpiSummaries WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id')).recordset[0]; if (!row) throw new HttpError(404, 'Không tìm thấy bảng tổng hợp này'); const next = await mutate(JSON.parse(row.Payload));
    if (next) { next.id = id; await bind(new sql.Request(tx), next).query('UPDATE dbo.KpiSummaries SET ReviewMonth = @month, Block = @block, Dept = @dept, Status = @status, Payload = @payload WHERE Id = @id'); } else await new sql.Request(tx).input('id', sql.BigInt, id).query('DELETE FROM dbo.KpiSummaries WHERE Id = @id');
    await tx.commit(); return next;
  } catch (err) { await tx.rollback().catch(() => {}); throw explain(err); }
}
// Đổi tên phòng, siêu thị. Trùng tên với đơn vị đã có bảng cùng tháng thì giữ tên cũ.
async function renameDept(from, to) { try { const ids = (await (await getPool()).request().input('from', sql.NVarChar(300), from).query('SELECT Id FROM dbo.KpiSummaries WHERE Dept = @from')).recordset.map(r => Number(r.Id)); for (const id of ids) try { await update(id, (x) => ({ ...x, dept: to })); } catch (err) { if (err?.number !== 2627 && err?.number !== 2601) throw err; } } catch (err) { if (!missing(err) && err.statusCode !== 503 && err.status !== 503) throw err; } }
module.exports = { held, heldIn, queryOpen, renameIn, renameEmployee, query, statuses, holding, get, insert, update, renameDept };
