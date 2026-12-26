// lib/rosterStore.js — Đọc/ghi lịch phân ca theo KHOẢNG NGÀY/NHÂN VIÊN/SIÊU THỊ. Từ khi siêu thị up lịch bằng file, dbo.ShiftRoster thêm
// hàng chục nghìn dòng mỗi tháng: không nơi nào được tải cả bảng (getAllForCollection('shiftRoster')) nữa.
const { getPool, sql } = require('../db');
const { invalidateCollectionCache } = require('./recordStore');
const files = require('./fileIdIndex')('rosterFileIds', 'ShiftRoster');

const MAX_PARAMS = 500;

// ids và employeeCodes cùng có: lấy dòng khớp MỘT trong hai (duyệt đổi ca cần ca đang đổi và lịch của người nhận). Không truyền điều kiện nào thì báo lỗi.
async function queryRoster({ from, to, employeeCodes, storeCode, ids } = {}) {
  const codes = employeeCodes ? [...new Set([...employeeCodes].filter(Boolean).map(String))] : null;
  const idList = ids ? [...new Set([...ids].map(Number).filter(Number.isSafeInteger))] : null;
  if (!from && !storeCode && !codes && !idList) throw new Error('queryRoster(): phải có ít nhất một điều kiện');
  if ((codes || idList) && !codes?.length && !idList?.length) return [];
  const pool = await getPool();
  const req = pool.request();
  const where = [];
  if (from) { req.input('from', sql.NVarChar(10), from); where.push('WorkDate >= CONVERT(date, @from, 23)'); }
  if (to) { req.input('to', sql.NVarChar(10), to); where.push('WorkDate <= CONVERT(date, @to, 23)'); }
  if (storeCode) { req.input('store', sql.NVarChar(100), storeCode); where.push('StoreCode = @store'); }
  const any = [];
  const filterCodes = codes && codes.length > MAX_PARAMS; // quá nhiều mã: lọc lại ở dưới
  if (idList?.length) any.push(`Id IN (${idList.join(',')})`);
  if (codes?.length && !filterCodes) any.push(`EmployeeCode IN (${codes.map((c, i) => { req.input(`c${i}`, sql.NVarChar(50), c); return `@c${i}`; }).join(',')})`);
  if (any.length && !filterCodes) where.push(`(${any.join(' OR ')})`);
  const result = await req.query(`SELECT Payload FROM dbo.ShiftRoster${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`);
  const rows = result.recordset.map(r => JSON.parse(r.Payload));
  if (!filterCodes) return rows;
  const wantedCodes = new Set(codes), wantedIds = new Set(idList || []);
  return rows.filter(r => wantedCodes.has(r.employeeCode) || wantedIds.has(r.id));
}

// Số dòng phân ca chưa huỷ của từng mẫu ca: [{ shiftTemplateId, count }] (chặn xoá mẫu ca đang dùng).
async function countRosterByTemplate(templateIds) {
  const out = [];
  for (const id of (templateIds || []).map(Number).filter(Number.isSafeInteger)) {
    const pool = await getPool();
    const result = await pool.request().query(`SELECT COUNT(*) AS N FROM dbo.ShiftRoster WHERE Status <> 'CANCELLED' AND Payload LIKE N'%"shiftTemplateId":${id}[,}]%'`);
    out.push({ shiftTemplateId: id, count: result.recordset[0].N });
  }
  return out;
}

// Ghi nhiều dòng một lượt, tất cả hoặc không dòng nào. records: đã có đủ trường, id được cấp ở đây.
async function insertRosterBatch(records) {
  if (!records.length) return records;
  const pool = await getPool();
  for (let attempt = 1; ; attempt++) {
    const base = Date.now() * 1000 + Math.floor(Math.random() * 1000);
    records.forEach((r, i) => { r.id = base + i; });
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      for (let i = 0; i < records.length; i += 200) {
        const req = new sql.Request(tx);
        const values = records.slice(i, i + 200).map((r, j) => {
          req.input(`i${j}`, sql.BigInt, r.id); req.input(`e${j}`, sql.NVarChar(50), r.employeeCode); req.input(`d${j}`, sql.NVarChar(10), r.workDate);
          req.input(`s${j}`, sql.NVarChar(100), r.storeCode); req.input(`t${j}`, sql.NVarChar(20), r.status); req.input(`p${j}`, sql.NVarChar(sql.MAX), JSON.stringify(r));
          return `(@i${j}, @e${j}, CONVERT(date, @d${j}, 23), @s${j}, @t${j}, @p${j})`;
        });
        await req.query(`INSERT INTO dbo.ShiftRoster (Id, EmployeeCode, WorkDate, StoreCode, Status, Payload) VALUES ${values.join(', ')}`);
      }
      await tx.commit();
      invalidateCollectionCache('shiftRoster');
      return records;
    } catch (err) {
      await tx.rollback().catch(() => {});
      if (attempt >= 5 || ![2627, 2601].includes(err.number)) throw err;
    }
  }
}

module.exports = { queryRoster, countRosterByTemplate, insertRosterBatch, rememberRosterFile: files.remember, getRosterWithFiles: files.records };
