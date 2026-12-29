// lib/stocktakeClosingStore.js — v33.42: tồn kho hệ thống và giá bán tại LÚC CHỐT kỳ kiểm kê (dbo.StocktakeClosingStocks).
// Trước đây báo cáo của kỳ đã chốt vẫn so với tồn kho mới nhất, nên xem lại sau vài ngày là chênh lệch đổi theo số bán.
// Bảng riêng, đọc theo đúng kỳ cần xem: danh sách kỳ được đọc liên tục nên không nhét vài nghìn mã hàng vào bản ghi kỳ.
'use strict';

const { getPool, sql } = require('../db');

async function saveClosingStock(sessionId, data) {
  const pool = await getPool();
  await pool.request()
    .input('sessionId', sql.BigInt, sessionId)
    .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(data))
    .query(`
      MERGE dbo.StocktakeClosingStocks WITH (HOLDLOCK) AS target
      USING (SELECT @sessionId AS SessionId) AS src ON target.SessionId = src.SessionId
      WHEN MATCHED THEN UPDATE SET Payload = @payload, CreatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT (SessionId, Payload) VALUES (@sessionId, @payload);
    `);
}

async function deleteClosingStocks(sessionIds) {
  if (!sessionIds.length) return;
  const req = (await getPool()).request();
  const ids = sessionIds.map((id, i) => { req.input(`s${i}`, sql.BigInt, id); return `@s${i}`; });
  await req.query(`DELETE FROM dbo.StocktakeClosingStocks WHERE SessionId IN (${ids.join(',')})`);
}

// Map(sessionId -> { at, stockAt, stock: Map(maHang -> {soLuongTon, tenHang, maVach}), prices: Map(maHang -> giá) })
async function getClosingStocks(sessionIds) {
  const out = new Map();
  if (!sessionIds.length) return out;
  const req = (await getPool()).request();
  const ids = sessionIds.map((id, i) => { req.input(`s${i}`, sql.BigInt, id); return `@s${i}`; });
  const result = await req.query(`SELECT SessionId, Payload FROM dbo.StocktakeClosingStocks WHERE SessionId IN (${ids.join(',')})`);
  for (const row of result.recordset) out.set(Number(row.SessionId), unpackClosingStock(JSON.parse(row.Payload)));
  return out;
}

function packClosingStock({ at, stockAt, stock, prices }) {
  return {
    at, stockAt: stockAt || null,
    stock: [...stock].map(([k, v]) => [k, v.soLuongTon, v.tenHang, v.maVach]),
    prices: [...(prices || new Map())].filter(([k]) => stock.has(k))
  };
}
function unpackClosingStock(p) {
  return {
    at: p.at, stockAt: p.stockAt,
    stock: new Map((p.stock || []).map(([k, soLuongTon, tenHang, maVach]) => [k, { soLuongTon, tenHang: tenHang || '', maVach: maVach || '' }])),
    prices: new Map(p.prices || [])
  };
}

module.exports = { saveClosingStock, deleteClosingStocks, getClosingStocks, packClosingStock, unpackClosingStock };
