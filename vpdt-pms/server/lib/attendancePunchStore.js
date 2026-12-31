// lib/attendancePunchStore.js — Kho lượt chấm công gốc (dbo.AttendancePunches): bản lưu của HWS cho từng lượt chấm lấy từ CSDL đối tác, kể cả lượt
// chưa khớp mã. Chỉ để tra cứu, không dùng để tính công. Mã lưu nguyên như máy chấm công gửi; tên người, tên siêu thị ghép lúc xem.
const { getPool, sql } = require('../db');

const ROWS_PER_QUERY = 500; // 4 tham số mỗi dòng, SQL Server tối đa 2100
const MAX_CODES = 1000;
const PUNCH_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const nextDay = (day) => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
const keyOf = (r) => `${r.at}|${r.employeeCode}|${r.storeCode.toUpperCase()}`;
function normalizePunch(r) {
  return { at: String(r.PunchAt || ''), employeeCode: clean(r.EmployeeCode, 50).toUpperCase(), storeCode: clean(r.StoreCode, 50), status: clean(r.Status, 200) };
}
const RANGE_SQL = 'PunchAt >= CONVERT(datetime2(0), @from, 120) AND PunchAt < CONVERT(datetime2(0), @to, 120)';
const withRange = (req, from, toExclusive) => req.input('from', sql.NVarChar(10), from).input('to', sql.NVarChar(10), toExclusive);

// rows: đủ mọi lượt nguồn trả cho [from, toExclusive). Chỉ thêm lượt chưa có; không xoá lượt nguồn đã bỏ. Ngoại lệ: lượt lưu lúc chưa gắn Mã NV mà
// nay nguồn đã gắn (cùng giờ, cùng nơi) thì bỏ dòng trống mã, nếu không một lượt chấm thành hai dòng.
async function savePunches(rows, from, toExclusive) {
  const byDay = new Map();
  for (const raw of rows) {
    const r = normalizePunch(raw), day = r.at.slice(0, 10);
    if (!PUNCH_RE.test(r.at) || day < from || day >= toExclusive) continue;
    if (!byDay.has(day)) byDay.set(day, new Map());
    byDay.get(day).set(keyOf(r), r);
  }
  const pool = await getPool();
  let added = 0;
  for (const [day, wanted] of byDay) {
    const have = (await withRange(pool.request(), day, nextDay(day)).query(`SELECT CONVERT(varchar(19), PunchAt, 120) AS PunchAt, EmployeeCode, StoreCode FROM dbo.AttendancePunches WHERE ${RANGE_SQL}`))
      .recordset.map(normalizePunch);
    const known = new Set(have.map(keyOf));
    const list = [...wanted.values()].filter(r => !known.has(keyOf(r)));
    for (let i = 0; i < list.length; i += ROWS_PER_QUERY) {
      const part = list.slice(i, i + ROWS_PER_QUERY), req = pool.request();
      const values = part.map((r, n) => {
        req.input(`a${n}`, sql.NVarChar(19), r.at).input(`e${n}`, sql.NVarChar(50), r.employeeCode).input(`s${n}`, sql.NVarChar(50), r.storeCode).input(`t${n}`, sql.NVarChar(200), r.status || null);
        return `(CONVERT(datetime2(0), @a${n}, 120), @e${n}, @s${n}, @t${n})`;
      });
      // Khoá chính có IGNORE_DUP_KEY: hai tiến trình cùng ghi thì dòng trùng tự bị bỏ qua.
      await req.query(`INSERT INTO dbo.AttendancePunches (PunchAt, EmployeeCode, StoreCode, SourceStatus) VALUES ${values.join(', ')}`);
      added += part.length;
    }
    const coded = new Set([...wanted.values()].filter(r => r.employeeCode).map(r => `${r.at}|${r.storeCode.toUpperCase()}`));
    const stale = have.filter(r => !r.employeeCode && !wanted.has(keyOf(r)) && coded.has(`${r.at}|${r.storeCode.toUpperCase()}`));
    for (let i = 0; i < stale.length; i += ROWS_PER_QUERY) {
      const req = pool.request();
      const where = stale.slice(i, i + ROWS_PER_QUERY).map((r, n) => { req.input(`a${n}`, sql.NVarChar(19), r.at).input(`s${n}`, sql.NVarChar(50), r.storeCode); return `(PunchAt = CONVERT(datetime2(0), @a${n}, 120) AND StoreCode = @s${n})`; });
      await req.query(`DELETE FROM dbo.AttendancePunches WHERE EmployeeCode = N'' AND (${where.join(' OR ')})`);
    }
  }
  return added;
}

// Các cặp mã đang có trong khoảng ngày, để biết mã nào chưa khớp HWS.
async function listPunchCodes(from, toExclusive) {
  const pool = await getPool();
  return (await withRange(pool.request(), from, toExclusive).query(`SELECT DISTINCT EmployeeCode, StoreCode FROM dbo.AttendancePunches WHERE ${RANGE_SQL}`)).recordset
    .map(r => ({ employeeCode: r.EmployeeCode, storeCode: r.StoreCode }));
}

// employeeCodes/storeCodes: chỉ lấy các mã này (mảng rỗng = không có dòng nào). anyOf: { employeeCodes, storeCodes } khớp một trong hai (lượt chưa khớp).
async function queryPunches({ from, toExclusive, employeeCodes, storeCodes, anyOf, offset = 0, limit = 50, count = true }) {
  const pool = await getPool(), req = withRange(pool.request(), from, toExclusive), where = [RANGE_SQL];
  let n = 0;
  const inList = (col, codes) => {
    if (codes.length > MAX_CODES) throw new RangeError('Quá nhiều mã');
    return codes.length ? `${col} IN (${codes.map(c => { req.input(`c${n}`, sql.NVarChar(50), c); return `@c${n++}`; }).join(',')})` : '1 = 0';
  };
  if (employeeCodes) where.push(inList('EmployeeCode', employeeCodes));
  if (storeCodes) where.push(inList('StoreCode', storeCodes));
  if (anyOf) where.push(`(${inList('EmployeeCode', anyOf.employeeCodes)} OR ${inList('StoreCode', anyOf.storeCodes)})`);
  const cond = where.join(' AND ');
  req.input('offset', sql.Int, offset).input('limit', sql.Int, limit);
  const page = `SELECT CONVERT(varchar(19), PunchAt, 120) AS PunchAt, EmployeeCode, StoreCode, SourceStatus AS Status FROM dbo.AttendancePunches WHERE ${cond} ORDER BY PunchAt DESC, EmployeeCode, StoreCode OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY`;
  const result = await req.query(count ? `SELECT COUNT(*) AS N FROM dbo.AttendancePunches WHERE ${cond}; ${page}` : page);
  const rows = (count ? result.recordsets[1] : result.recordset).map(normalizePunch);
  return { rows, total: count ? result.recordsets[0][0].N : null };
}

// Mọi lượt chấm của các nhân viên này, cho báo cáo chi tiết. Đông người quá thì lấy cả khoảng ngày rồi lọc ở đây, khỏi vượt số tham số của SQL Server.
async function listPunches({ from, toExclusive, employeeCodes }) {
  const wanted = new Set(employeeCodes.map(c => String(c).toUpperCase()));
  if (!wanted.size) return [];
  const pool = await getPool(), req = withRange(pool.request(), from, toExclusive), codes = [...wanted];
  const only = codes.length <= MAX_CODES ? ` AND EmployeeCode IN (${codes.map((c, i) => { req.input(`c${i}`, sql.NVarChar(50), c); return `@c${i}`; }).join(',')})` : '';
  const rows = (await req.query(`SELECT CONVERT(varchar(19), PunchAt, 120) AS PunchAt, EmployeeCode, StoreCode FROM dbo.AttendancePunches WHERE ${RANGE_SQL}${only}`)).recordset;
  return rows.map(normalizePunch).filter(r => wanted.has(r.employeeCode));
}

async function getPunchStats() {
  const pool = await getPool();
  const r = (await pool.request().query('SELECT CONVERT(varchar(10), MIN(PunchAt), 120) AS FirstDay, CONVERT(varchar(10), MAX(PunchAt), 120) AS LastDay FROM dbo.AttendancePunches')).recordset[0];
  return { firstDay: r?.FirstDay || null, lastDay: r?.LastDay || null };
}

module.exports = { savePunches, listPunchCodes, queryPunches, listPunches, getPunchStats, MAX_CODES };
