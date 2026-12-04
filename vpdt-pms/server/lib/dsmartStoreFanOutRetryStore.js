// lib/dsmartStoreFanOutRetryStore.js — đọc/ghi dbo.DsmartStoreFanOutRetryQueue (hàng đợi tự động thử lại
// fan-out xuống TỪNG siêu thị khi lỗi mạng lúc Áp Giá Mới/Sửa/Xoá, 12/2026 — theo yêu cầu người dùng: "có
// bao giờ là bạn sẽ xử lý khi nó có kết nối trở lại... cũng như là update giá mới mất mạng vậy") — xem
// chú thích đầy đủ ở schema.sql ngay trên
// CREATE TABLE dbo.DsmartStoreFanOutRetryQueue. CHỈ routes/dsmartWholesalePrice.js, jobs/
// dsmartAutoApplyScheduledPrices.js, jobs/dsmartAutoDeleteExpiredPrices.js (ghi vào hàng đợi khi 1 siêu
// thị lỗi) và jobs/dsmartRetryStoreFanOutQueue.js (đọc + xử lý hàng đợi) được gọi tới file này.
const { getPool, sql } = require('../db');
const { isUniqueConstraintViolation } = require('./recordStore');

function rowToItem(row) {
  let payload = {};
  try { payload = JSON.parse(row.PayloadJson) || {}; } catch (_) { payload = {}; }
  return {
    id: Number(row.Id), storeId: Number(row.StoreId), storeCode: row.StoreCode, storeName: row.StoreName,
    action: row.Action, custId: row.CustId, skuId: row.SkuId,
    entryId: row.EntryId == null ? null : Number(row.EntryId),
    payload, attempts: row.Attempts, lastError: row.LastError,
    createdAt: row.CreatedAt, lastTriedAt: row.LastTriedAt
  };
}

async function listAll() {
  const pool = await getPool();
  const result = await pool.request().query('SELECT * FROM dbo.DsmartStoreFanOutRetryQueue ORDER BY CreatedAt');
  return result.recordset.map(rowToItem);
}

// enqueue(): UPSERT theo khoá (StoreId, CustId, SkuId, Action) — UPDATE trước (coi như đã có dòng chờ
// thử lại từ lần lỗi trước), INSERT nếu chưa có (cùng khuôn "UPDATE trước, INSERT sau" đã rút kinh
// nghiệm ở lib/dsmartSqlClient.js::upsertPriceOnPool(), tránh exception-driven control flow cho tình
// huống BÌNH THƯỜNG là ghi đè).
//
// LỖI THẬT PRODUCTION ĐÃ VÁ (12/2026, "Nhật Ký Lỗi Hệ Thống" báo "Violation of PRIMARY KEY constraint
// 'PK_DsmartStoreFanOutRetryQueue'... Cannot insert duplicate key... The duplicate key value is (...)") —
// `Id` ở bảng này là BIGINT THỦ CÔNG (`Date.now() + random 0-999`, KHÔNG phải IDENTITY — xem
// sql/schema.sql), ĐÚNG khuôn `insertDedicatedRecord()` (lib/recordStore.js) dùng cho hầu hết bảng khác
// trong hệ thống — NHƯNG file NÀY là 1 store SQL trực tiếp riêng (không đi qua recordStore.js) nên THIẾU
// hẳn cơ chế "đụng PK thì tự sinh Id khác rồi thử lại" mà `insertDedicatedRecord()` đã có sẵn. Route
// POST /apply (routes/dsmartWholesalePrice.js) gọi `enqueueFailedStores()` CHO MỖI DÒNG trong 1 lượt mà
// KHÔNG `await` (fire-and-forget, `.catch(() => {})`) — với file lớn (VD 1812 dòng) có NHIỀU dòng cùng
// lỗi fan-out ở CÙNG 1 siêu thị (khác CustId/SkuId), nhiều lệnh INSERT chạy GẦN NHƯ ĐỒNG THỜI có thể tính
// ra TRÙNG `Id` (cùng mili-giây + cùng số ngẫu nhiên 0-999 — xác suất thấp nhưng không phải 0 dưới tải
// cao). Vá: dùng lại ĐÚNG `isUniqueConstraintViolation()` (lib/recordStore.js) — đụng ĐÚNG
// `PK_DsmartStoreFanOutRetryQueue` (trùng `Id`) thì tự sinh `Id` khác rồi thử lại (tối đa
// `INSERT_MAX_ATTEMPTS` lần, cùng khuôn `insertDedicatedRecord()`); đụng ĐÚNG
// `UX_DsmartStoreFanOutRetryQueue_Key` (trùng khoá nghiệp vụ StoreId+CustId+SkuId+Action — race HIẾM giữa
// 2 lệnh `enqueue()` CÙNG tổ hợp chạy đồng thời, cả 2 đều thấy UPDATE khớp 0 dòng trước khi bên nào kịp
// INSERT) thì coi là THÀNH CÔNG im lặng (1 trong 2 lệnh đã ghi được dòng đó rồi, không cần ghi thêm, đúng
// ý nghĩa UPSERT ban đầu) — không ném lỗi nào khác ra ngoài.
const INSERT_MAX_ATTEMPTS = 5;
async function enqueue({ storeId, storeCode, storeName, action, custId, skuId, entryId, payload, error }) {
  const pool = await getPool();
  const payloadJson = JSON.stringify(payload || {});
  const updateResult = await pool.request()
    .input('storeId', sql.BigInt, storeId).input('custId', sql.NVarChar(50), custId)
    .input('skuId', sql.NVarChar(50), skuId).input('action', sql.NVarChar(10), action)
    .input('storeCode', sql.NVarChar(50), storeCode).input('storeName', sql.NVarChar(200), storeName)
    .input('entryId', sql.BigInt, entryId == null ? null : Number(entryId))
    .input('payloadJson', sql.NVarChar(sql.MAX), payloadJson)
    .input('lastError', sql.NVarChar(sql.MAX), error || null)
    .query(`
      UPDATE dbo.DsmartStoreFanOutRetryQueue SET
        StoreCode = @storeCode, StoreName = @storeName, EntryId = @entryId, PayloadJson = @payloadJson,
        Attempts = Attempts + 1, LastError = @lastError, LastTriedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME()
      WHERE StoreId = @storeId AND CustId = @custId AND SkuId = @skuId AND Action = @action;
    `);
  if (updateResult.rowsAffected[0] > 0) return;
  for (let attempt = 1; attempt <= INSERT_MAX_ATTEMPTS; attempt++) {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    try {
      await pool.request()
        .input('id', sql.BigInt, id)
        .input('storeId', sql.BigInt, storeId).input('storeCode', sql.NVarChar(50), storeCode)
        .input('storeName', sql.NVarChar(200), storeName).input('action', sql.NVarChar(10), action)
        .input('custId', sql.NVarChar(50), custId).input('skuId', sql.NVarChar(50), skuId)
        .input('entryId', sql.BigInt, entryId == null ? null : Number(entryId))
        .input('payloadJson', sql.NVarChar(sql.MAX), payloadJson)
        .input('lastError', sql.NVarChar(sql.MAX), error || null)
        .query(`
          INSERT INTO dbo.DsmartStoreFanOutRetryQueue
            (Id, StoreId, StoreCode, StoreName, Action, CustId, SkuId, EntryId, PayloadJson, Attempts, LastError, LastTriedAt)
          VALUES (@id, @storeId, @storeCode, @storeName, @action, @custId, @skuId, @entryId, @payloadJson, 1, @lastError, SYSUTCDATETIME());
        `);
      return;
    } catch (err) {
      if (!isUniqueConstraintViolation(err)) throw err;
      if (String(err.message || '').includes('UX_DsmartStoreFanOutRetryQueue_Key')) return;
      if (attempt === INSERT_MAX_ATTEMPTS) throw err;
      // đụng PK_DsmartStoreFanOutRetryQueue (trùng Id) -> vòng lặp tự sinh Id khác rồi thử lại
    }
  }
}

// enqueueFailedStores(): tiện ích gọi tại nơi vừa Áp Giá/Xoá — lọc đúng storeResults có ok=false và
// enqueue() từng cái. KHÔNG BAO GIỜ ném lỗi ra ngoài (lỗi ghi hàng đợi chỉ log cảnh báo, không được chặn
// thao tác chính Áp Giá/Xoá đã ghi CSPRICE thành công).
//
// LỖI ĐÃ VÁ (12/2026, phát hiện qua agent review độc lập) — storeId="UNMAPPED:<storeCode>" (CHUỖI, xem
// mapApiStoreResults()/lib/dsmartSqlClient.js, chế độ "🌐 Theo API" khi đối tác trả về 1 storeCode KHÔNG
// khớp danh mục siêu thị đã khai báo) KHIẾN enqueue() NÉM LỖI ngay (cột StoreId là BigInt, không nhận
// chuỗi) — lỗi đó bị try/catch dưới đây nuốt im lặng, nên siêu thị lệch danh mục đó VĨNH VIỄN không được
// đưa vào hàng đợi tự động thử lại mà KHÔNG CÓ cảnh báo rõ ràng nào. Lọc bỏ TRƯỚC khi gọi enqueue() +
// log cảnh báo RIÊNG, rõ nguyên nhân (lệch danh mục, không phải lỗi ghi hàng đợi) để admin biết cần tự
// đối chiếu lại Mã Siêu Thị với đối tác — đúng gợi ý đã ghi ở mapApiStoreResults().
async function enqueueFailedStores({ storeResults, action, entryId, custId, skuId, payload }) {
  if (!Array.isArray(storeResults)) return;
  for (const r of storeResults) {
    if (r.ok) continue;
    if (typeof r.storeId !== 'number') {
      console.error(`⚠️ dsmartStoreFanOutRetryStore: siêu thị "${r.storeCode}" (storeId=${r.storeId}) KHÔNG khớp được với danh mục Mã Siêu Thị đã khai báo trong hệ thống -- KHÔNG đưa được vào hàng đợi tự động thử lại (cần đối chiếu lại danh mục với đối tác). action=${action}, CustId=${custId}/SkuId=${skuId}.`);
      continue;
    }
    try {
      await enqueue({ storeId: r.storeId, storeCode: r.storeCode, storeName: r.storeName, action, custId, skuId, entryId, payload, error: r.error });
    } catch (err) {
      console.error(`⛔ dsmartStoreFanOutRetryStore: lỗi khi ghi hàng đợi thử lại (store=${r.storeCode}, action=${action}, CustId=${custId}/SkuId=${skuId}):`, err.message);
    }
  }
}

async function markTried(id, errorMessage) {
  const pool = await getPool();
  await pool.request().input('id', sql.BigInt, id).input('err', sql.NVarChar(sql.MAX), errorMessage || 'Lỗi không xác định')
    .query('UPDATE dbo.DsmartStoreFanOutRetryQueue SET Attempts = Attempts + 1, LastError = @err, LastTriedAt = SYSUTCDATETIME(), UpdatedAt = SYSUTCDATETIME() WHERE Id = @id');
}

async function removeById(id) {
  const pool = await getPool();
  await pool.request().input('id', sql.BigInt, id).query('DELETE FROM dbo.DsmartStoreFanOutRetryQueue WHERE Id = @id');
}

// removeByStoreId(): dọn hàng đợi khi 1 kết nối siêu thị bị XOÁ hẳn (DELETE /store-connections/:id) —
// không còn kết nối nào để thử lại nữa.
async function removeByStoreId(storeId) {
  const pool = await getPool();
  await pool.request().input('storeId', sql.BigInt, storeId).query('DELETE FROM dbo.DsmartStoreFanOutRetryQueue WHERE StoreId = @storeId');
}

module.exports = { listAll, enqueue, enqueueFailedStores, markTried, removeById, removeByStoreId };
