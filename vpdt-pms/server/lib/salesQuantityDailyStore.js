// lib/salesQuantityDailyStore.js — Số bán BRGMART của các ngày ĐÃ QUA (dbo.SalesQuantityDaily, 1 dòng = 1 ngày + 1 Mã Điểm),
// ghi bởi jobs/salesQuantityDailySync.js. Mỗi ngày lấy đủ có thêm 1 dòng đánh dấu MaDiem = '*': nhờ đó phân biệt được
// "siêu thị không bán gì hôm đó" với "ngày đó chưa lấy".
// Chưa chạy schema.sql (thiếu bảng): các hàm đọc trả null, ứng dụng chạy như trước khi có tính năng này.
const { getPool, sql } = require('../db');

const DONE_MARK = '*';
const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // maDiem -> { from, to, value: Map(ngày -> {maHang: số bán}), expiresAt }
let missingTableWarned = false;
// Job lưu số ở tiến trình lập lịch: báo các tiến trình khác bỏ số đang nhớ, nếu không ngày vừa lưu sẽ bị hiểu là "không bán gì".
const CACHE_INVALIDATE_CHANNEL = 'salesQuantityDailyCacheInvalidate';
process.on('message', (packet) => {
  if (packet && packet.type === 'process:msg' && packet.data && packet.data.channel === CACHE_INVALIDATE_CHANNEL) clearCache();
});
let cacheVersion = 0;
function clearCache() { cache.clear(); cacheVersion++; }
function invalidateCache() {
  clearCache();
  if (typeof process.send !== 'function') return;
  try { process.send({ type: 'process:msg', data: { channel: CACHE_INVALIDATE_CHANNEL } }); }
  catch (err) { console.error('⛔ Không phát được tín hiệu xoá cache số bán từng ngày:', err.message); }
}

function isMissingTable(err) {
  if (!err || err.number !== 208) return false;
  if (!missingTableWarned) {
    missingTableWarned = true;
    console.warn('⚠️  Chưa có bảng dbo.SalesQuantityDaily — chạy lại server/sql/schema.sql để có số bán 7/30 ngày và trừ số bán từ lúc đếm.');
  }
  return true;
}

// Các ngày đã lấy đủ trong khoảng: Map(ngày -> lúc lấy). null = chưa có bảng.
async function getCompletedDays(fromDay, toDay) {
  try {
    const pool = await getPool();
    const result = await pool.request()
      .input('mark', sql.NVarChar(50), DONE_MARK).input('from', sql.NVarChar(10), fromDay).input('to', sql.NVarChar(10), toDay)
      .query('SELECT Ngay, FetchedAt FROM dbo.SalesQuantityDaily WHERE MaDiem = @mark AND Ngay >= @from AND Ngay <= @to');
    return new Map(result.recordset.map(r => [r.Ngay, r.FetchedAt]));
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

// { [maDiem]: Map(ngày -> {maHang: số bán}) }. null = chưa có bảng.
async function getDailySalesForMaDiems(maDiems, fromDay, toDay) {
  const out = {};
  const need = [];
  for (const code of maDiems) {
    const hit = cache.get(code);
    if (hit && hit.expiresAt > Date.now() && hit.from === fromDay && hit.to === toDay) out[code] = hit.value;
    else need.push(code);
  }
  if (!need.length) return out;
  const version = cacheVersion;
  try {
    const pool = await getPool();
    const request = pool.request().input('from', sql.NVarChar(10), fromDay).input('to', sql.NVarChar(10), toDay);
    const placeholders = need.map((code, i) => { request.input(`c${i}`, sql.NVarChar(50), code); return `@c${i}`; });
    const result = await request.query(
      `SELECT Ngay, MaDiem, Payload FROM dbo.SalesQuantityDaily WHERE Ngay >= @from AND Ngay <= @to AND MaDiem IN (${placeholders.join(',')})`
    );
    for (const code of need) out[code] = new Map();
    for (const row of result.recordset) out[row.MaDiem]?.set(row.Ngay, JSON.parse(row.Payload));
    if (version === cacheVersion) for (const code of need) cache.set(code, { from: fromDay, to: toDay, value: out[code], expiresAt: Date.now() + CACHE_TTL_MS });
    return out;
  } catch (err) {
    if (isMissingTable(err)) return null;
    throw err;
  }
}

// Ghi đè trọn 1 ngày trong 1 giao dịch. byMaDiem: { [maDiem]: {maHang: số bán} }.
async function saveDailySales(day, byMaDiem, fetchedAt) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).input('ngay', sql.NVarChar(10), day).query('DELETE FROM dbo.SalesQuantityDaily WHERE Ngay = @ngay');
    for (const [maDiem, byMaHang] of [...Object.entries(byMaDiem), [DONE_MARK, {}]]) {
      await new sql.Request(tx)
        .input('ngay', sql.NVarChar(10), day).input('maDiem', sql.NVarChar(50), maDiem)
        .input('fetchedAt', sql.DateTime2(3), fetchedAt).input('payload', sql.NVarChar(sql.MAX), JSON.stringify(byMaHang))
        .query('INSERT INTO dbo.SalesQuantityDaily (Ngay, MaDiem, FetchedAt, Payload) VALUES (@ngay, @maDiem, @fetchedAt, @payload)');
    }
    await tx.commit();
    invalidateCache();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

async function deleteDailySalesBefore(day) {
  const pool = await getPool();
  await pool.request().input('ngay', sql.NVarChar(10), day).query('DELETE FROM dbo.SalesQuantityDaily WHERE Ngay < @ngay');
}

module.exports = { getCompletedDays, getDailySalesForMaDiems, saveDailySales, deleteDailySalesBefore, DONE_MARK };
