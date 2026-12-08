// lib/dsmartPriceApplyQueueStore.js — đọc/ghi dbo.DsmartPriceApplyJobs + dbo.DsmartPriceApplyQueue (12/2026
// — xem chú thích đầy đủ ở sql/schema.sql ngay trên CREATE TABLE dbo.DsmartPriceApplyJobs). Mirror ĐÚNG
// phong cách lib/dsmartStoreFanOutRetryStore.js (store SQL trực tiếp riêng, KHÔNG qua lib/recordStore.js's
// generic collection system — cần cột thật có index cho JobId/Status/CreatedAt để vòng lặp rút hàng đợi
// chạy liên tục không chậm dần khi hàng đợi/lịch sử job lớn lên, khác khuôn JSON blob của recordStore.js).
// CHỈ routes/dsmartWholesalePrice.js (tạo job + chạy vòng lặp rút hàng đợi) và server.js (tiếp tục job dở
// dang lúc khởi động) được gọi tới file này.
const { getPool, sql } = require('../db');
const { isUniqueConstraintViolation } = require('./recordStore');

const INSERT_MAX_ATTEMPTS = 5;

function genId() { return Date.now() + Math.floor(Math.random() * 1000); }

function jobRowToObject(row) {
  let targetStoreIds = null, failedRows = [], storeFailures = [];
  try { targetStoreIds = row.TargetStoreIdsJson ? JSON.parse(row.TargetStoreIdsJson) : null; } catch (_) { targetStoreIds = null; }
  try { failedRows = row.FailedRowsJson ? JSON.parse(row.FailedRowsJson) : []; } catch (_) { failedRows = []; }
  try { storeFailures = row.StoreFailuresJson ? JSON.parse(row.StoreFailuresJson) : []; } catch (_) { storeFailures = []; }
  return {
    id: Number(row.Id), status: row.Status, actor: row.Actor, actorName: row.ActorName,
    sourceFileName: row.SourceFileName, sourceAction: row.SourceAction, targetStoreIds,
    schedule: !!row.ScheduleFlag, totalRows: row.TotalRows, doneRows: row.DoneRows,
    successCount: row.SuccessCount, failCount: row.FailCount, overwriteCount: row.OverwriteCount,
    scheduledCount: row.ScheduledCount, failedRows,
    storeTotalCount: row.StoreTotalCount || 0, storeDoneCount: row.StoreDoneCount || 0, storeFailures,
    createdAt: row.CreatedAt, startedAt: row.StartedAt, finishedAt: row.FinishedAt
  };
}

// createJob({actorUsername, actorName, sourceFileName, sourceAction, targetStoreIds, schedule, rows,
// preFailedRows}) -> jobId — rows ở đây CHỈ gồm những dòng ĐÃ QUA kiểm tra sơ bộ (không trùng cặp trong
// lượt, xem routes/dsmartWholesalePrice.js::POST /apply-jobs); preFailedRows là các dòng bị loại NGAY từ
// bước kiểm tra sơ bộ đó (KHÔNG vào hàng đợi). TotalRows chốt theo rows.length + preFailedRows.length để
// tiến độ hiện đúng tổng số dòng người dùng đã nộp.
//
// preFailedRows được ghi THẲNG vào FailedRowsJson ngay TRONG câu INSERT đầu tiên của job (CÙNG 1 giao dịch
// với việc nạp hàng đợi) — KHÔNG phải 1 lệnh setFailedRowsWhileRunning() riêng gọi SAU (như bản đầu). LỖI
// THẬT đã vá (review độc lập, mức TRUNG BÌNH): bản đầu tạo job xong rồi MỚI await riêng 1 round-trip SQL
// khác để ghi preFailedRows — giữa 2 round-trip đó, nếu ĐÃ CÓ 1 lượt runApplyQueueDrainLoop() khác đang
// chạy (từ job trước) kịp rút HẾT hàng đợi của job MỚI này (job nhỏ, dễ xảy ra) và gọi finalizeApplyJob()
// TRƯỚC KHI round-trip ghi preFailedRows kịp commit, finalizeApplyJob() đọc `job.failedRows` sẽ thấy RỖNG
// -> mất hẳn các dòng bị loại sơ bộ khỏi file "Xuất File Lỗi" (failCount tổng vẫn đúng vì chốt cứng lúc
// tạo job, chỉ riêng danh sách chi tiết bị mất). Ghi NGAY trong câu INSERT đầu tiên loại bỏ hẳn khoảng hở
// này — hàng đợi của job này còn chưa tồn tại (chưa commit) nên KHÔNG CÓ cách nào 1 drain loop khác thấy
// được job này trước khi FailedRowsJson đã có sẵn trong CÙNG dòng vừa insert.
//
// Tạo job + nạp hàng đợi trong CÙNG 1 giao dịch (transaction) — job mà không có dòng nào trong hàng đợi
// (hoặc ngược lại) là trạng thái KHÔNG nhất quán, không được để xảy ra nửa chừng nếu 1 trong 2 bước lỗi.
async function createJob({ actorUsername, actorName, sourceFileName, sourceAction, targetStoreIds, schedule, rows, preFailedRows }) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const preFailedCount = (preFailedRows || []).length;
    let jobId;
    for (let attempt = 1; attempt <= INSERT_MAX_ATTEMPTS; attempt++) {
      jobId = genId();
      try {
        const req = new sql.Request(tx);
        await req
          .input('id', sql.BigInt, jobId).input('status', sql.NVarChar(20), 'RUNNING')
          .input('actor', sql.NVarChar(100), actorUsername).input('actorName', sql.NVarChar(200), actorName)
          .input('sourceFileName', sql.NVarChar(255), sourceFileName || null)
          .input('sourceAction', sql.NVarChar(20), sourceAction)
          .input('targetStoreIdsJson', sql.NVarChar(sql.MAX), targetStoreIds == null ? null : JSON.stringify(targetStoreIds))
          .input('scheduleFlag', sql.Bit, !!schedule)
          .input('totalRows', sql.Int, rows.length + preFailedCount)
          .input('doneRows', sql.Int, preFailedCount)
          .input('failCount', sql.Int, preFailedCount)
          .input('failedRowsJson', sql.NVarChar(sql.MAX), JSON.stringify(preFailedRows || []))
          .query(`
            INSERT INTO dbo.DsmartPriceApplyJobs
              (Id, Status, Actor, ActorName, SourceFileName, SourceAction, TargetStoreIdsJson, ScheduleFlag, TotalRows, DoneRows, FailCount, FailedRowsJson, StartedAt)
            VALUES (@id, @status, @actor, @actorName, @sourceFileName, @sourceAction, @targetStoreIdsJson, @scheduleFlag, @totalRows, @doneRows, @failCount, @failedRowsJson, SYSUTCDATETIME());
          `);
        break;
      } catch (err) {
        if (!isUniqueConstraintViolation(err) || attempt === INSERT_MAX_ATTEMPTS) throw err;
        // đụng PK_DsmartPriceApplyJobs (trùng Id) -> vòng lặp tự sinh Id khác rồi thử lại.
      }
    }
    for (const r of rows) {
      for (let attempt = 1; attempt <= INSERT_MAX_ATTEMPTS; attempt++) {
        const itemId = genId();
        try {
          const req = new sql.Request(tx);
          await req
            .input('id', sql.BigInt, itemId).input('jobId', sql.BigInt, jobId)
            .input('rowJson', sql.NVarChar(sql.MAX), JSON.stringify(r))
            .query('INSERT INTO dbo.DsmartPriceApplyQueue (Id, JobId, RowJson) VALUES (@id, @jobId, @rowJson);');
          break;
        } catch (err) {
          if (!isUniqueConstraintViolation(err) || attempt === INSERT_MAX_ATTEMPTS) throw err;
        }
      }
    }
    await tx.commit();
    return jobId;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

async function getJob(id) {
  const pool = await getPool();
  const result = await pool.request().input('id', sql.BigInt, id).query('SELECT * FROM dbo.DsmartPriceApplyJobs WHERE Id = @id');
  return result.recordset.length ? jobRowToObject(result.recordset[0]) : null;
}

async function finishJob(id, { failedRows, storeTotalCount, storeDoneCount, storeFailures }) {
  const pool = await getPool();
  await pool.request()
    .input('id', sql.BigInt, id)
    .input('failedRowsJson', sql.NVarChar(sql.MAX), JSON.stringify(Array.isArray(failedRows) ? failedRows : []))
    .input('storeTotalCount', sql.Int, storeTotalCount || 0).input('storeDoneCount', sql.Int, storeDoneCount || 0)
    .input('storeFailuresJson', sql.NVarChar(sql.MAX), JSON.stringify(Array.isArray(storeFailures) ? storeFailures : []))
    .query(`
      UPDATE dbo.DsmartPriceApplyJobs SET
        Status = 'DONE', FinishedAt = SYSUTCDATETIME(), FailedRowsJson = @failedRowsJson,
        StoreTotalCount = @storeTotalCount, StoreDoneCount = @storeDoneCount, StoreFailuresJson = @storeFailuresJson
      WHERE Id = @id;
    `);
}

// advanceQueueItem() (12/2026, vá qua review độc lập — MỨC TRUNG BÌNH): cộng dồn tiến độ job (CỘNG DỒN ở
// TẦNG SQL, `SET X = X + @delta`, không đọc-rồi-ghi ở tầng Node) + xoá dòng hàng đợi (removeQueueItem)
// PHẢI làm trong CÙNG 1 giao dịch (transaction) — bản đầu gọi 2 hàm SQL riêng
// (updateJobProgress()+removeQueueItem(), 2 round-trip tách biệt, xem
// routes/dsmartWholesalePrice.js::runApplyQueueDrainLoop()) — nếu round-trip ĐẦU thành công nhưng
// round-trip SAU throw (lỗi mạng/SQL thoáng qua —
// ĐÚNG loại lỗi mà cả tính năng hàng đợi này sinh ra để chống đỡ), dòng đó CÒN NGUYÊN trong hàng đợi (lượt
// rút SAU sẽ xử lý lại) nhưng tiến độ ĐÃ bị cộng dồn 1 lần rồi -> xử lý lại sẽ cộng dồn THÊM 1 lần nữa,
// khiến DoneRows/SuccessCount vượt quá TotalRows thật, email/thống kê cuối job sai lệch (CSPRICE không mất
// dữ liệu vì insertWholesalePrice() tự upsert idempotent, chỉ số liệu BÁO CÁO sai). Gộp 2 lệnh vào 1
// transaction duy nhất -> hoặc cả 2 cùng thành công, hoặc cả 2 cùng rollback (dòng hàng đợi vẫn còn nguyên,
// tiến độ KHÔNG bị cộng dồn oan, lượt rút sau xử lý lại từ đầu đúng 1 lần).
async function advanceQueueItem(itemId, jobId, { doneRowsDelta = 0, successCountDelta = 0, failCountDelta = 0, overwriteCountDelta = 0, scheduledCountDelta = 0 }) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx)
      .input('id', sql.BigInt, jobId)
      .input('doneRowsDelta', sql.Int, doneRowsDelta).input('successCountDelta', sql.Int, successCountDelta)
      .input('failCountDelta', sql.Int, failCountDelta).input('overwriteCountDelta', sql.Int, overwriteCountDelta)
      .input('scheduledCountDelta', sql.Int, scheduledCountDelta)
      .query(`
        UPDATE dbo.DsmartPriceApplyJobs SET
          DoneRows = DoneRows + @doneRowsDelta, SuccessCount = SuccessCount + @successCountDelta,
          FailCount = FailCount + @failCountDelta, OverwriteCount = OverwriteCount + @overwriteCountDelta,
          ScheduledCount = ScheduledCount + @scheduledCountDelta
        WHERE Id = @id;
      `);
    await new sql.Request(tx).input('id', sql.BigInt, itemId).query('DELETE FROM dbo.DsmartPriceApplyQueue WHERE Id = @id');
    await tx.commit();
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

function queueRowToObject(row) {
  let r = {};
  try { r = JSON.parse(row.RowJson) || {}; } catch (_) { r = {}; }
  return { id: Number(row.Id), jobId: Number(row.JobId), r, createdAt: row.CreatedAt };
}

async function listQueueItems(jobId, limit) {
  const pool = await getPool();
  const result = await pool.request().input('jobId', sql.BigInt, jobId).input('limit', sql.Int, limit)
    .query('SELECT TOP (@limit) * FROM dbo.DsmartPriceApplyQueue WHERE JobId = @jobId ORDER BY CreatedAt;');
  return result.recordset.map(queueRowToObject);
}

// listAnyQueueItems(): rút theo THỨ TỰ TẠO (cũ nhất trước) TRÊN TOÀN BỘ hàng đợi, KHÔNG phân biệt job —
// đây là nguồn duy nhất runApplyQueueDrainLoop() dùng để rút việc, đảm bảo tổng số dòng xử lý ĐỒNG THỜI
// trên TOÀN HỆ THỐNG luôn ở đúng mức an toàn APPLY_ROW_CONCURRENCY (5) dù có bao nhiêu job đang RUNNING
// cùng lúc (nhiều lượt "Ghi" liên tiếp không còn làm tổng tải vượt ngưỡng đã chứng minh an toàn).
async function listAnyQueueItems(limit) {
  const pool = await getPool();
  const result = await pool.request().input('limit', sql.Int, limit)
    .query('SELECT TOP (@limit) * FROM dbo.DsmartPriceApplyQueue ORDER BY CreatedAt;');
  return result.recordset.map(queueRowToObject);
}

async function removeQueueItem(id) {
  const pool = await getPool();
  await pool.request().input('id', sql.BigInt, id).query('DELETE FROM dbo.DsmartPriceApplyQueue WHERE Id = @id');
}

async function countQueueItemsForJob(jobId) {
  const pool = await getPool();
  const result = await pool.request().input('jobId', sql.BigInt, jobId).query('SELECT COUNT(*) AS C FROM dbo.DsmartPriceApplyQueue WHERE JobId = @jobId');
  return result.recordset[0].C;
}

async function listJobIdsWithPendingItems() {
  const pool = await getPool();
  const result = await pool.request().query('SELECT DISTINCT JobId FROM dbo.DsmartPriceApplyQueue');
  return result.recordset.map(r => Number(r.JobId));
}

// listRunningJobsWithNoQueueItems(): phục hồi sau crash — 1 job đã rút HẾT hàng đợi (DoneRows lẽ ra đã
// bằng TotalRows) nhưng tiến trình chết NGAY GIỮA lúc rút xong dòng CUỐI và lúc gọi finishJob() (hiếm,
// nhưng server.js gọi hàm này lúc khởi động để tự dọn nốt — xem chú thích đầy đủ tại đó).
async function listRunningJobsWithNoQueueItems() {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT j.* FROM dbo.DsmartPriceApplyJobs j
    WHERE j.Status = 'RUNNING' AND NOT EXISTS (SELECT 1 FROM dbo.DsmartPriceApplyQueue q WHERE q.JobId = j.Id);
  `);
  return result.recordset.map(jobRowToObject);
}

module.exports = {
  createJob, getJob, finishJob, advanceQueueItem,
  listQueueItems, listAnyQueueItems, removeQueueItem, countQueueItemsForJob,
  listJobIdsWithPendingItems, listRunningJobsWithNoQueueItems
};
