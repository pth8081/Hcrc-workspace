// lib/recruitStore.js — Kho Form Tuyển Dụng (v33.52), bảng dbo.RecruitItems. Kind: form | application | consent | request | policy | config.
// Trong tx() chỉ dùng t.*, KHÔNG gọi list/getByCode/getById: những hàm đó xin thêm kết nối, nhiều người gửi cùng lúc sẽ nghẽn cả pool.
// Mọi việc ghi đi qua tx(): đọc có khoá, ghi, thêm trong cùng một giao dịch, vì hồ sơ, nhật ký xác nhận và yêu cầu phải đổi cùng lúc.
'use strict';
const { getPool, sql } = require('../db');
const { HttpError } = require('./httpErrors');

const isMissingTable = (err) => err?.number === 208 || /Invalid object name/i.test(err?.message || '');
const isDuplicate = (err) => err?.number === 2627 || err?.number === 2601;
const explain = (err) => (isMissingTable(err) ? new HttpError(503, 'Chức năng Form Tuyển Dụng chưa sẵn sàng: Quản Trị cần chạy sql/schema.sql của bản này') : err);
// phone: số điện thoại của hồ sơ, chỉ để tìm hồ sơ cùng số; xoá hồ sơ thì cột này về NULL.
const bind = (req, kind, r) => req.input('id', sql.BigInt, r.id).input('kind', sql.NVarChar(20), kind).input('code', sql.NVarChar(80), String(r.code))
  .input('ref', sql.NVarChar(40), r.ref || null).input('phone', sql.NVarChar(20), /^\d{10}$/.test(r.phone || '') ? r.phone : null)
  .input('status', sql.NVarChar(20), r.stop || r.status || '').input('payload', sql.NVarChar(sql.MAX), JSON.stringify(r));
const parse = (rs) => rs.recordset.map(r => JSON.parse(r.Payload));

// Đọc một loại, mới nhất trước. from, to: mốc thời gian ISO; status: trạng thái cần lấy; not: trạng thái bỏ qua.
async function list(kind, { from, to, status, ref, phone, limit = 5000, oldest = false } = {}) {
  try {
    const req = (await getPool()).request().input('kind', sql.NVarChar(20), kind).input('n', sql.Int, limit), where = ['Kind = @kind'];
    if (from) { req.input('from', sql.DateTime2, new Date(from)); where.push('CreatedAt >= @from'); }
    if (to) { req.input('to', sql.DateTime2, new Date(to)); where.push('CreatedAt < @to'); }
    if (ref) { req.input('ref', sql.NVarChar(40), ref); where.push('Ref = @ref'); }
    if (phone) { req.input('phone', sql.NVarChar(20), phone); where.push('Phone = @phone'); }
    if (status) where.push(`Status IN (${status.map((s, i) => { req.input(`s${i}`, sql.NVarChar(20), s); return `@s${i}`; }).join(',')})`);
    return parse(await req.query(`SELECT TOP (@n) Payload FROM dbo.RecruitItems WHERE ${where.join(' AND ')} ORDER BY CreatedAt ${oldest ? 'ASC' : 'DESC'}, Id ${oldest ? 'ASC' : 'DESC'}`));
  } catch (err) { throw explain(err); }
}
async function getByCode(kind, code) {
  try { return parse(await (await getPool()).request().input('kind', sql.NVarChar(20), kind).input('code', sql.NVarChar(80), String(code || '')).query('SELECT Payload FROM dbo.RecruitItems WHERE Kind = @kind AND Code = @code'))[0] || null; } catch (err) { throw explain(err); }
}
async function getById(kind, id) {
  if (!Number.isSafeInteger(id)) return null;
  try { return parse(await (await getPool()).request().input('kind', sql.NVarChar(20), kind).input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.RecruitItems WHERE Kind = @kind AND Id = @id'))[0] || null; } catch (err) { throw explain(err); }
}
async function count(kind, status) {
  try { return (await (await getPool()).request().input('kind', sql.NVarChar(20), kind).input('status', sql.NVarChar(20), status).query('SELECT COUNT(*) AS N FROM dbo.RecruitItems WHERE Kind = @kind AND Status = @status')).recordset[0].N; } catch (err) { throw explain(err); }
}
// Số hồ sơ đã nhận của từng form.
async function countByForm() {
  try {
    const rs = await (await getPool()).request().query("SELECT Ref, COUNT(*) AS N FROM dbo.RecruitItems WHERE Kind = N'application' GROUP BY Ref");
    return new Map(rs.recordset.map(r => [r.Ref, r.N]));
  } catch (err) { throw explain(err); }
}
async function tx(work) {
  for (let attempt = 1; ; attempt++) {
    const t = new sql.Transaction(await getPool()); await t.begin();
    const req = () => new sql.Request(t);
    const api = {
      get: async (kind, id) => parse(await req().input('kind', sql.NVarChar(20), kind).input('id', sql.BigInt, id).query('SELECT Payload FROM dbo.RecruitItems WITH (UPDLOCK, HOLDLOCK) WHERE Kind = @kind AND Id = @id'))[0] || null,
      getByCode: async (kind, code) => parse(await req().input('kind', sql.NVarChar(20), kind).input('code', sql.NVarChar(80), String(code)).query('SELECT Payload FROM dbo.RecruitItems WITH (UPDLOCK, HOLDLOCK) WHERE Kind = @kind AND Code = @code'))[0] || null,
      byRef: async (kind, ref) => parse(await req().input('kind', sql.NVarChar(20), kind).input('ref', sql.NVarChar(40), ref).query('SELECT Payload FROM dbo.RecruitItems WITH (UPDLOCK, HOLDLOCK) WHERE Kind = @kind AND Ref = @ref ORDER BY CreatedAt, Id')),
      byPhone: async (kind, phone) => parse(await req().input('kind', sql.NVarChar(20), kind).input('phone', sql.NVarChar(20), phone).query('SELECT Payload FROM dbo.RecruitItems WITH (UPDLOCK, HOLDLOCK) WHERE Kind = @kind AND Phone = @phone ORDER BY CreatedAt, Id')),
      put: async (kind, r) => { await bind(req(), kind, r).query('UPDATE dbo.RecruitItems SET Code = @code, Ref = @ref, Phone = @phone, Status = @status, Payload = @payload WHERE Id = @id AND Kind = @kind'); return r; },
      insert: async (kind, r) => { r.id = Date.now() * 1000 + Math.floor(Math.random() * 1000); await bind(req(), kind, r).query('INSERT INTO dbo.RecruitItems (Id, Kind, Code, Ref, Phone, Status, Payload) VALUES (@id, @kind, @code, @ref, @phone, @status, @payload)'); return r; },
      // Số chạy theo tháng, không trùng dù nhiều người gửi cùng lúc.
      nextNo: async (prefix) => {
        const c = await api.getByCode('counter', prefix); if (c) { c.n += 1; await api.put('counter', c); return c.n; }
        await api.insert('counter', { code: prefix, n: 1 }); return 1;
      }
    };
    try { const out = await work(api); await t.commit(); return out; } catch (err) {
      await t.rollback().catch(() => {});
      if ((isDuplicate(err) || err?.number === 1205) && attempt < 5) continue; // trùng số vừa sinh hoặc bị chọn làm nạn nhân khoá chéo: làm lại từ đầu
      throw explain(err);
    }
  }
}
module.exports = { count, list, getByCode, getById, countByForm, tx };
