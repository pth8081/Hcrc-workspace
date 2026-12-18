// lib/salesQuantitySnapshotStore.js — Snapshot "Số Lượng Bán HÔM NAY" (BRGMART), mỗi dòng = 1 MÃ ĐIỂM
// (dbo.SalesQuantityTodaySnapshots, xem CREATE TABLE ở sql/schema.sql) — CÙNG KHUÔN
// lib/inventorySnapshotStore.js (tách bảng riêng, replace toàn bộ mỗi lần đồng bộ, cache IPC PM2
// cluster) — chỉ khác Payload là map {maHang: soLuongBan} thay vì mảng tồn kho thô, và có thêm field
// Ngay (ngày của dữ liệu, "YYYY-MM-DD") để client/route tự phát hiện dữ liệu "hôm qua" còn sót lại nếu
// job đồng bộ lỡ nhịp qua nửa đêm (hiển thị cảnh báo thay vì âm thầm hiện số liệu sai ngày).
const { getPool, sql } = require('../db');

const CACHE_TTL_MS = parseInt(process.env.APPDATA_CACHE_TTL_MS || '3000', 10);
const cache = new Map(); // MaDiem -> { value, expiresAt }
const CACHE_INVALIDATE_CHANNEL = 'salesQuantitySnapshotCacheInvalidate';

if (typeof process.on === 'function') {
  process.on('message', (packet) => {
    if (packet && packet.type === 'process:msg' && packet.data && packet.data.channel === CACHE_INVALIDATE_CHANNEL) {
      cache.clear();
    }
  });
}

function invalidateCache() {
  cache.clear();
  if (typeof process.send === 'function') {
    try {
      process.send({ type: 'process:msg', data: { channel: CACHE_INVALIDATE_CHANNEL } });
    } catch (err) {
      console.error('⛔ Không phát được tín hiệu xoá cache snapshot Số Lượng Bán liên tiến trình:', err.message);
    }
  }
}

function toEntry(row) {
  return {
    byMaHang: JSON.parse(row.Payload),
    ngay: row.Ngay || null,
    fetchedAt: row.FetchedAt ? row.FetchedAt.toISOString() : null
  };
}

async function getSalesQuantityForMaDiem(maDiem) {
  const hit = cache.get(maDiem);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const pool = await getPool();
  const result = await pool.request()
    .input('maDiem', sql.NVarChar(50), maDiem)
    .query('SELECT Payload, Ngay, FetchedAt FROM dbo.SalesQuantityTodaySnapshots WHERE MaDiem = @maDiem');
  const value = result.recordset.length ? toEntry(result.recordset[0]) : null;
  cache.set(maDiem, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

// NHIỀU Mã Điểm cùng lúc — 1 lượt SQL WHERE IN, mirror getSnapshotMapForMaDiems() (lib/inventorySnapshotStore.js).
async function getSalesQuantityMapForMaDiems(maDiems) {
  const out = {};
  const uncachedCodes = [];
  for (const code of maDiems) {
    const hit = cache.get(code);
    if (hit && hit.expiresAt > Date.now()) { if (hit.value) out[code] = hit.value; }
    else uncachedCodes.push(code);
  }
  if (uncachedCodes.length) {
    const pool = await getPool();
    const request = pool.request();
    const placeholders = uncachedCodes.map((code, i) => {
      request.input(`c${i}`, sql.NVarChar(50), code);
      return `@c${i}`;
    });
    const result = await request.query(
      `SELECT MaDiem, Payload, Ngay, FetchedAt FROM dbo.SalesQuantityTodaySnapshots WHERE MaDiem IN (${placeholders.join(',')})`
    );
    const foundCodes = new Set();
    for (const row of result.recordset) {
      const entry = toEntry(row);
      out[row.MaDiem] = entry;
      foundCodes.add(row.MaDiem);
      cache.set(row.MaDiem, { value: entry, expiresAt: Date.now() + CACHE_TTL_MS });
    }
    for (const code of uncachedCodes) {
      if (!foundCodes.has(code)) cache.set(code, { value: null, expiresAt: Date.now() + CACHE_TTL_MS });
    }
  }
  return out;
}

// Ghi đè TOÀN BỘ sau 1 lượt đồng bộ thành công — mirror replaceSnapshot() (lib/inventorySnapshotStore.js).
// byMaDiem: { [maDiem]: { byMaHang: {maHang: soLuongBan}, ngay } }.
async function replaceSalesQuantitySnapshot(byMaDiem, fetchedAt) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const codes = Object.keys(byMaDiem);
    const delReq = new sql.Request(tx);
    if (codes.length) {
      const placeholders = codes.map((code, i) => { delReq.input(`k${i}`, sql.NVarChar(50), code); return `@k${i}`; });
      await delReq.query(`DELETE FROM dbo.SalesQuantityTodaySnapshots WHERE MaDiem NOT IN (${placeholders.join(',')})`);
    } else {
      await delReq.query('DELETE FROM dbo.SalesQuantityTodaySnapshots');
    }
    for (const [maDiem, entry] of Object.entries(byMaDiem)) {
      const req = new sql.Request(tx);
      await req
        .input('maDiem', sql.NVarChar(50), maDiem)
        .input('fetchedAt', sql.DateTime2(3), fetchedAt)
        // Chặn kép (lớp thứ 2, lớp 1 đã chuẩn hoá ở jobs/salesQuantitySync.js::normalizeNgay() TRƯỚC
        // khi gọi vào đây) — cột NVARCHAR(10) chỉ nhận đúng 10 ký tự, truyền chuỗi DÀI HƠN khai báo làm
        // hỏng gói tin TDS (driver tính sẵn metadata theo ĐÚNG size khai báo) thay vì báo lỗi "truncate"
        // thân thiện — LỖI THẬT đã xảy ra với dữ liệu BRGMART thật (12/2026). Cắt về tối đa 10 ký tự
        // ngay tại nơi ghi SQL để an toàn với MỌI caller trong tương lai, không riêng job hiện tại.
        .input('ngay', sql.NVarChar(10), entry.ngay ? String(entry.ngay).slice(0, 10) : null)
        .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(entry.byMaHang || {}))
        .query(`
          MERGE dbo.SalesQuantityTodaySnapshots WITH (HOLDLOCK) AS target
          USING (SELECT @maDiem AS MaDiem) AS src ON target.MaDiem = src.MaDiem
          WHEN MATCHED THEN UPDATE SET Payload = @payload, Ngay = @ngay, FetchedAt = @fetchedAt
          WHEN NOT MATCHED THEN INSERT (MaDiem, Payload, Ngay, FetchedAt) VALUES (@maDiem, @payload, @ngay, @fetchedAt);
        `);
    }
    await tx.commit();
    invalidateCache();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

async function getSalesQuantitySnapshotStats() {
  const pool = await getPool();
  const result = await pool.request()
    .query('SELECT COUNT(*) AS storeCount, MAX(FetchedAt) AS lastFetchedAt FROM dbo.SalesQuantityTodaySnapshots');
  const row = result.recordset[0];
  return { storeCount: row.storeCount, lastFetchedAt: row.lastFetchedAt ? row.lastFetchedAt.toISOString() : null };
}

module.exports = {
  getSalesQuantityForMaDiem, getSalesQuantityMapForMaDiems, replaceSalesQuantitySnapshot, getSalesQuantitySnapshotStats
};
