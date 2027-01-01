// lib/kpiReviewStore.js — Phiếu đánh giá KPI tháng (dbo.KpiReviews), mỗi người mỗi tháng một phiếu; và nhật ký sự kiện phát sinh (dbo.KpiEvents), mỗi sự kiện một dòng. Chỉ đọc theo điều kiện, không nơi nào tải cả bảng.
const { getPool, sql } = require('../db');
const { HttpError } = require('./httpErrors');

const MAX_CODES = 1000;
// Đọc gọn trong một tháng thì chỉ đưa danh sách mã vào câu lệnh khi còn ngắn: câu có cả nghìn tham số bắt SQL Server dịch lại rất lâu. Dài hơn thì đọc cả tháng rồi lọc ở đây.
const codeLimit = (oneMonth) => (oneMonth ? 100 : MAX_CODES);
const isMissingTable = (err) => err?.number === 208 || /Invalid object name/i.test(err?.message || '');
const explain = (err) => (isMissingTable(err) ? new HttpError(503, 'Chức năng Đánh Giá KPI chưa sẵn sàng: Quản Trị cần chạy sql/schema.sql của bản này') : err);
const isDuplicate = (err) => err?.number === 2627 || err?.number === 2601;
const bind = (req, r) => req.input('id', sql.BigInt, r.id).input('code', sql.NVarChar(50), r.employeeCode).input('month', sql.NVarChar(7), r.month).input('status', sql.NVarChar(20), r.status).input('payload', sql.NVarChar(sql.MAX), JSON.stringify(r));

async function queryReviews({ from, to, employeeCodes, allowMissing = false } = {}) {
  const codes = employeeCodes ? [...new Set([...employeeCodes].filter(Boolean).map(String))] : null;
  if (codes && !codes.length) return [];
  if (!from && !codes) throw new Error('queryReviews(): phải có tháng hoặc mã nhân viên');
  const req = (await getPool()).request(), where = [], max = codeLimit(!!from && (!to || to === from));
  if (from) { req.input('from', sql.NVarChar(7), from).input('to', sql.NVarChar(7), to || from); where.push('ReviewMonth >= @from AND ReviewMonth <= @to'); }
  if (codes && codes.length <= max) where.push(`EmployeeCode IN (${codes.map((c, i) => { req.input(`c${i}`, sql.NVarChar(50), c); return `@c${i}`; }).join(',')})`);
  let rows;
  try { rows = (await req.query(`SELECT Payload FROM dbo.KpiReviews${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ReviewMonth DESC, EmployeeCode`)).recordset.map(r => JSON.parse(r.Payload)); } catch (err) {
    if (allowMissing && isMissingTable(err)) return [];
    throw explain(err);
  }
  if (!codes || codes.length <= max) return rows;
  const wanted = new Set(codes); return rows.filter(r => wanted.has(r.employeeCode));
}
// Chỉ tháng, mã, trạng thái: đếm tiến độ nhiều kỳ mà không tải nội dung phiếu.
async function queryStatuses({ from, to }) {
  try { return (await (await getPool()).request().input('from', sql.NVarChar(7), from).input('to', sql.NVarChar(7), to).query('SELECT EmployeeCode, ReviewMonth, Status FROM dbo.KpiReviews WHERE ReviewMonth >= @from AND ReviewMonth <= @to')).recordset.map(r => ({ employeeCode: r.EmployeeCode, month: r.ReviewMonth, status: r.Status })); } catch (err) { throw explain(err); }
}
// Điểm cuối và xếp loại của mọi phiếu trong khoảng tháng, để tính lương: chỉ cắt đúng hai trường, không tải nội dung phiếu. Dấu " trong chữ người dùng gõ luôn được lưu thành \" nên không lẫn với tên trường.
async function queryScores({ from, to }) {
  const cut = (field, n) => `CASE WHEN CHARINDEX(N'"${field}":', Payload) > 0 THEN SUBSTRING(Payload, CHARINDEX(N'"${field}":', Payload) + ${field.length + 3}, ${n}) END`;
  try {
    const rows = (await (await getPool()).request().input('from', sql.NVarChar(7), from).input('to', sql.NVarChar(7), to).query(`SELECT EmployeeCode, ReviewMonth, Status, ${cut('finalScore', 20)} AS Score, ${cut('grade', 120)} AS Grade FROM dbo.KpiReviews WHERE ReviewMonth >= @from AND ReviewMonth <= @to`)).recordset;
    return rows.map(r => { const score = /^-?\d+(\.\d+)?/.exec(r.Score || ''), grade = /^"(?:[^"\\]|\\.)*"/.exec(r.Grade || ''); return { employeeCode: r.EmployeeCode, month: r.ReviewMonth, status: r.Status, score: score ? Number(score[0]) : null, grade: grade ? JSON.parse(grade[0]) : null }; });
  } catch (err) { throw explain(err); }
}
// Đơn vị lúc gửi phiếu của mọi phiếu đã gửi trong tháng → Map(mã → { dept, jobTitle, block }). Chỉ cắt đúng phần unit, không tải cả phiếu.
async function queryUnits(month) {
  try {
    const rows = (await (await getPool()).request().input('month', sql.NVarChar(7), month).query(`SELECT EmployeeCode, SUBSTRING(Payload, CHARINDEX(N'"unit":{', Payload) + 7, 1000) AS Unit FROM dbo.KpiReviews WHERE ReviewMonth = @month AND Status <> N'DRAFT' AND CHARINDEX(N'"unit":{', Payload) > 0`)).recordset, out = new Map();
    for (const r of rows) { const m = /^\{(?:"(?:[^"\\]|\\.)*"|[^"}])*\}/.exec(r.Unit); if (m) out.set(r.EmployeeCode, JSON.parse(m[0])); }
    return out;
  } catch (err) { throw explain(err); }
}
// Đổi tên phòng, siêu thị, chức danh: phiếu đã gửi giữ đơn vị lúc gửi nên phải đổi theo, không thì báo cáo tách thành hai đơn vị. field: dept | jobTitle.
async function renameUnits(field, from, to) {
  try {
    const like = JSON.stringify(from).replace(/[\\%_[]/g, '\\$&'), ids = (await (await getPool()).request().input('like', sql.NVarChar(1000), `%"unit":{%"${field}":${like}%`).query("SELECT Id FROM dbo.KpiReviews WHERE Payload LIKE @like ESCAPE N'\\'")).recordset.map(r => Number(r.Id));
    for (const id of ids) await updateReview(id, (cur) => (cur.unit?.[field] === from ? { ...cur, unit: { ...cur.unit, [field]: to } } : cur));
  } catch (err) { if (!isMissingTable(err) && err.statusCode !== 503 && err.status !== 503) throw err; }
}
// Đổi tên siêu thị phụ trách trong phiếu (siêu thị đã đánh giá) và trong nhật ký sự kiện (v33.96).
async function renameStores(from, to) {
  const like = (t) => `%${t.replace(/[\\%_[]/g, '\\$&')}%`, text = JSON.stringify(from);
  try {
    const pool = await getPool(), ids = (await pool.request().input('a', sql.NVarChar(1000), like(`@${text.slice(1)}`)).input('b', sql.NVarChar(1000), `%"stores":\\[%${text.replace(/[\\%_[]/g, '\\$&')}%`).query("SELECT Id FROM dbo.KpiReviews WHERE Payload LIKE @a ESCAPE N'\\' OR Payload LIKE @b ESCAPE N'\\'")).recordset.map(r => Number(r.Id));
    for (const id of ids) await updateReview(id, (cur) => renameStoreIn(cur, from, to));
    const events = (await pool.request().input('a', sql.NVarChar(1000), like(`"store":${text}`)).query("SELECT Id FROM dbo.KpiEvents WHERE Payload LIKE @a ESCAPE N'\\'")).recordset.map(r => Number(r.Id));
    for (const id of events) await updateEvent(id, (ev) => (ev.store === from ? { ...ev, store: to } : ev));
  } catch (err) { if (!isMissingTable(err) && err.statusCode !== 503 && err.status !== 503) throw err; }
}
const renameStoreIn = (r, from, to) => ({ ...r, passed: r.passed?.map(id => { const i = id.indexOf('@'); return i >= 0 && id.slice(i + 1) === from ? `${id.slice(0, i)}@${to}` : id; }), log: r.log?.map(l => (l.stores?.includes(from) ? { ...l, stores: l.stores.map(s => (s === from ? to : s)) } : l)) });
async function getReview(id) {
  if (!Number.isSafeInteger(id)) return null;
  try { const r = (await (await getPool()).request().input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.KpiReviews WHERE Id = @id')).recordset[0]; return r ? JSON.parse(r.Payload) : null; } catch (err) { throw explain(err); }
}
async function insertReview(record) {
  for (let attempt = 1; ; attempt++) {
    record.id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    try { await bind((await getPool()).request(), record).query('INSERT INTO dbo.KpiReviews (Id, EmployeeCode, ReviewMonth, Status, Payload) VALUES (@id, @code, @month, @status, @payload)'); return record; } catch (err) {
      if (!isDuplicate(err)) throw explain(err);
      if (/PK_KpiReviews/i.test(err.message) && attempt < 5) continue; // trùng Id thì sinh lại
      throw new HttpError(409, 'Phiếu tháng này vừa được tạo ở nơi khác, vui lòng tải lại');
    }
  }
}
// Sửa một phiếu trong khoá dòng: mutate(bản mới nhất, tx) trả bản mới; đọc thêm gì bên trong thì dùng chính tx này, không xin thêm kết nối.
async function updateReview(id, mutate) {
  if (!Number.isSafeInteger(id)) throw new HttpError(400, 'id không hợp lệ');
  const tx = new sql.Transaction(await getPool()); await tx.begin();
  try {
    const found = (await new sql.Request(tx).input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.KpiReviews WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id')).recordset[0];
    if (!found) throw new HttpError(404, 'Không tìm thấy phiếu KPI');
    const next = await mutate(JSON.parse(found.Payload), tx); next.id = id;
    await bind(new sql.Request(tx), next).query('UPDATE dbo.KpiReviews SET EmployeeCode = @code, ReviewMonth = @month, Status = @status, Payload = @payload WHERE Id = @id');
    await tx.commit(); return next;
  } catch (err) { await tx.rollback().catch(() => {}); throw explain(err); }
}
// Đổi Mã Nhân Viên: chuyển phiếu sang mã mới.
async function renameReviewEmployee(oldCode, newCode) {
  const rows = await queryReviews({ employeeCodes: [oldCode], allowMissing: true }), have = new Set(rows.length ? (await queryReviews({ employeeCodes: [newCode], allowMissing: true })).map(r => r.month) : []); // mã mới đã có phiếu tháng đó thì giữ phiếu của mã mới
  for (const r of rows) if (!have.has(r.month)) await updateReview(r.id, (cur) => ({ ...cur, employeeCode: newCode }));
  for (const ev of await queryEvents({ from: '2020-01-01', to: '2100-12-31', employeeCodes: [oldCode], allowMissing: true })) await (await getPool()).request().input('id', sql.BigInt, ev.id).input('code', sql.NVarChar(50), newCode).input('payload', sql.NVarChar(sql.MAX), JSON.stringify({ ...ev, employeeCode: newCode })).query('UPDATE dbo.KpiEvents SET EmployeeCode = @code, Payload = @payload WHERE Id = @id');
  return rows.length;
}

// ----- Nhật ký sự kiện -----
// Kỳ nhật ký có thể vắt qua hai tháng (lib/kpiEvents.js rangeOf).
const monthBefore = (day) => { const [y, m] = day.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
async function queryEvents({ from, to, employeeCodes, allowMissing = false }) {
  const codes = [...new Set([...employeeCodes].filter(Boolean).map(String))]; if (!codes.length) return [];
  const req = (await getPool()).request().input('from', sql.NVarChar(10), from).input('to', sql.NVarChar(10), to), few = codes.length <= codeLimit(from.slice(0, 7) >= monthBefore(to));
  const only = few ? ` AND EmployeeCode IN (${codes.map((c, i) => { req.input(`c${i}`, sql.NVarChar(50), c); return `@c${i}`; }).join(',')})` : '';
  try { const rows = (await req.query(`SELECT Payload FROM dbo.KpiEvents WHERE EventDate >= CONVERT(date, @from, 23) AND EventDate <= CONVERT(date, @to, 23)${only} ORDER BY EventDate, Id`)).recordset.map(r => JSON.parse(r.Payload)), wanted = new Set(codes); return few ? rows : rows.filter(r => wanted.has(r.employeeCode)); } catch (err) {
    if (allowMissing && isMissingTable(err)) return [];
    throw explain(err);
  }
}
async function getEvent(id) {
  if (!Number.isSafeInteger(id)) return null;
  try { const r = (await (await getPool()).request().input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.KpiEvents WHERE Id = @id')).recordset[0]; return r ? JSON.parse(r.Payload) : null; } catch (err) { throw explain(err); }
}
async function insertEvent(ev) {
  for (let attempt = 1; ; attempt++) {
    ev.id = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    try { await (await getPool()).request().input('id', sql.BigInt, ev.id).input('code', sql.NVarChar(50), ev.employeeCode).input('day', sql.NVarChar(10), ev.date).input('payload', sql.NVarChar(sql.MAX), JSON.stringify(ev)).query('INSERT INTO dbo.KpiEvents (Id, EmployeeCode, EventDate, Payload) VALUES (@id, @code, CONVERT(date, @day, 23), @payload)'); return ev; } catch (err) { if (isDuplicate(err) && attempt < 5) continue; throw explain(err); }
  }
}
async function updateEvent(id, mutate) {
  const pool = await getPool(), tx = new sql.Transaction(pool); await tx.begin();
  try {
    const row = (await new sql.Request(tx).input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.KpiEvents WITH (UPDLOCK, ROWLOCK) WHERE Id = @id')).recordset[0];
    if (!row) throw new HttpError(404, 'Sự kiện này đã bị xoá');
    const next = mutate(JSON.parse(row.Payload)); await new sql.Request(tx).input('id', sql.BigInt, id).input('day', sql.NVarChar(10), next.date).input('payload', sql.NVarChar(sql.MAX), JSON.stringify(next)).query('UPDATE dbo.KpiEvents SET Payload = @payload, EventDate = CONVERT(date, @day, 23) WHERE Id = @id');
    await tx.commit(); return next;
  } catch (err) { await tx.rollback().catch(() => {}); throw explain(err); }
}
async function deleteEvent(id) { try { return (await (await getPool()).request().input('id', sql.BigInt, id).query('DELETE FROM dbo.KpiEvents WHERE Id = @id')).rowsAffected[0] > 0; } catch (err) { throw explain(err); } }

module.exports = { queryReviews, queryStatuses, queryScores, queryUnits, renameUnits, renameStores, renameStoreIn, getReview, insertReview, updateReview, renameReviewEmployee, queryEvents, getEvent, insertEvent, updateEvent, deleteEvent };
