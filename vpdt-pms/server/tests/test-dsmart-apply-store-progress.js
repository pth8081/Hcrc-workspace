// tests/test-dsmart-apply-store-progress.js — "📡 Tiến Độ Từng Siêu Thị" (12/2026, theo yêu cầu người
// dùng muốn theo dõi/kiểm soát tiến độ TỪNG siêu thị dễ hơn trong lúc job "Thêm Giá Mới" hàng loạt đang
// chạy — xem chú thích đầy đủ tại CREATE TABLE dbo.DsmartPriceApplyJobStoreProgress, sql/schema.sql).
//
// Test TRỰC TIẾP lib/dsmartPriceApplyQueueStore.js::recordStoreProgress()/listStoreProgress() THẬT
// (không mock lại toàn bộ hàm như tests/test-dsmart-apply-queue.js) — chỉ giả lập tầng `../db` với 1 "CSDL
// trong bộ nhớ" THỰC SỰ ép buộc PK duy nhất (JobId, StoreId) + mô phỏng ĐÚNG SQL text 3 câu lệnh thật
// recordStoreProgress() dùng (UPDATE theo lô qua INNER JOIN (VALUES...), SELECT StoreId đã có, INSERT dòng
// mới kèm bắt lỗi PK) — cùng khuôn tests/test-dsmart-apply-queue-id-collision.js. Mỗi câu `query()` giả lập
// CHỦ ĐỘNG nhường CPU 1 tick (setImmediate) trước khi đọc/ghi bảng trong bộ nhớ — mô phỏng ĐÚNG round-trip
// SQL thật có độ trễ, cần thiết để tái hiện ĐƯỢC race condition thật (2 lượt gọi recordStoreProgress() cho
// CÙNG job/CÙNG siêu thị MỚI gần như đồng thời — xem kịch bản cuối file).
//
// Chạy: node server/tests/test-dsmart-apply-store-progress.js
'use strict';
const path = require('path');
const assert = require('assert');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS: ' + name); }
  else { fail++; console.log('FAIL: ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}
function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

stubModule('lib/recordStore', {
  isUniqueConstraintViolation: (err) => !!(err && (err.number === 2601 || err.number === 2627))
});

// ===== Fake ../db: "CSDL trong bộ nhớ" cho dbo.DsmartPriceApplyJobStoreProgress — PK thật (JobId, StoreId),
// nhường CPU 1 tick/câu lệnh (mô phỏng round-trip SQL thật) để race condition thật sự tái hiện được. =====
let TABLE; // key `${jobId}|${storeId}` -> { JobId, StoreId, StoreCode, StoreName, DoneCount, FailCount, LastError }
function yieldTick() { return new Promise((r) => setImmediate(r)); }
function makeFakeDb() {
  TABLE = new Map();
  class FakeRequest {
    constructor() { this.params = {}; }
    input(name, type, value) { this.params[name] = value; return this; }
    async query(sqlText) {
      await yieldTick();
      const p = this.params;
      if (sqlText.includes('INNER JOIN (VALUES')) {
        // Batch UPDATE theo lô — tìm mọi chỉ số i có @sid{i} trong params, áp cộng dồn cho dòng ĐÃ CÓ.
        const indices = Object.keys(p).filter((k) => /^sid\d+$/.test(k)).map((k) => Number(k.slice(3)));
        for (const i of indices) {
          const key = `${p.jobId}|${p[`sid${i}`]}`;
          const row = TABLE.get(key);
          if (!row) continue; // chưa có dòng -> bỏ qua, phần INSERT bên dưới (ở recordStoreProgress()) sẽ lo
          row.DoneCount += p[`done${i}`];
          row.FailCount += p[`fail${i}`];
          if (p[`fail${i}`] === 1) row.LastError = p[`err${i}`];
        }
        return { recordset: [] };
      }
      if (sqlText.includes('SELECT StoreId FROM dbo.DsmartPriceApplyJobStoreProgress WHERE JobId = @jobId')) {
        const rows = [...TABLE.values()].filter((r) => r.JobId === p.jobId).map((r) => ({ StoreId: r.StoreId }));
        return { recordset: rows };
      }
      if (sqlText.includes('INSERT INTO dbo.DsmartPriceApplyJobStoreProgress')) {
        const key = `${p.jobId}|${p.storeId}`;
        if (TABLE.has(key)) {
          const err = new Error(`Violation of PRIMARY KEY constraint 'PK_DsmartPriceApplyJobStoreProgress'. Cannot insert duplicate key in object 'dbo.DsmartPriceApplyJobStoreProgress'. The duplicate key value is (${p.jobId}, ${p.storeId}).`);
          err.number = 2627;
          throw err;
        }
        TABLE.set(key, {
          JobId: p.jobId, StoreId: p.storeId, StoreCode: p.storeCode, StoreName: p.storeName,
          DoneCount: p.doneCount, FailCount: p.failCount, LastError: p.lastError
        });
        return { recordset: [] };
      }
      if (sqlText.includes('UPDATE dbo.DsmartPriceApplyJobStoreProgress')) {
        // UPDATE đơn lẻ (retry sau khi đụng PK lúc INSERT) — WHERE JobId = @jobId AND StoreId = @storeId.
        const key = `${p.jobId}|${p.storeId}`;
        const row = TABLE.get(key);
        if (row) {
          row.DoneCount += p.doneDelta;
          row.FailCount += p.failDelta;
          if (p.failDelta === 1) row.LastError = p.lastError;
        }
        return { recordset: [] };
      }
      if (sqlText.includes('SELECT StoreId, StoreCode, StoreName, DoneCount, FailCount, LastError FROM dbo.DsmartPriceApplyJobStoreProgress WHERE JobId = @jobId')) {
        const rows = [...TABLE.values()].filter((r) => r.JobId === p.jobId)
          .sort((a, b) => String(a.StoreCode).localeCompare(String(b.StoreCode)));
        return { recordset: rows };
      }
      throw new Error('FakeRequest.query(): câu SQL không được mô phỏng trong test này: ' + sqlText.slice(0, 160));
    }
  }
  const sqlFake = { BigInt: 'BigInt', NVarChar: (n) => `NVarChar(${n})`, Int: 'Int' };
  return { getPool: async () => ({ request: () => new FakeRequest() }), sql: sqlFake };
}
stubModule('db', makeFakeDb());

const { recordStoreProgress, listStoreProgress } = require('../lib/dsmartPriceApplyQueueStore');

async function main() {
  await (async () => {
    await recordStoreProgress(1001, [
      { storeId: 1, storeCode: 'ST01', storeName: 'Siêu Thị 01', ok: true },
      { storeId: 2, storeCode: 'ST02', storeName: 'Siêu Thị 02', ok: true },
      { storeId: 3, storeCode: 'ST03', storeName: 'Siêu Thị 03', ok: false, error: 'Timeout: Request failed to complete in 15000ms' }
    ]);
    const progress = await listStoreProgress(1001);
    check('Lượt ĐẦU TIÊN — tạo đủ 3 dòng tiến độ, đúng DoneCount/FailCount/LastError từng siêu thị',
      progress.length === 3 &&
      progress.find((r) => r.storeCode === 'ST01').doneCount === 1 &&
      progress.find((r) => r.storeCode === 'ST02').doneCount === 1 &&
      progress.find((r) => r.storeCode === 'ST03').failCount === 1 &&
      progress.find((r) => r.storeCode === 'ST03').lastError.includes('Timeout'),
      progress);
  })();

  await (async () => {
    // Lượt 2 — ST01 lại thành công (cộng dồn), ST03 (trước lỗi) nay THÀNH CÔNG (vẫn cộng dồn DoneCount,
    // KHÔNG xoá FailCount cũ — đúng ý "cộng dồn", không phải "ghi đè"), ST04 lần đầu xuất hiện (phải INSERT mới).
    await recordStoreProgress(1001, [
      { storeId: 1, storeCode: 'ST01', storeName: 'Siêu Thị 01', ok: true },
      { storeId: 3, storeCode: 'ST03', storeName: 'Siêu Thị 03', ok: true },
      { storeId: 4, storeCode: 'ST04', storeName: 'Siêu Thị 04', ok: false, error: 'Mất kết nối' }
    ]);
    const progress = await listStoreProgress(1001);
    const st01 = progress.find((r) => r.storeCode === 'ST01');
    const st03 = progress.find((r) => r.storeCode === 'ST03');
    const st04 = progress.find((r) => r.storeCode === 'ST04');
    check('Lượt 2 — ST01 CỘNG DỒN đúng (doneCount=2), không ghi đè lại từ đầu', st01.doneCount === 2, st01);
    check('Lượt 2 — ST03 từng lỗi nay thành công: doneCount tăng (1) NHƯNG failCount CŨ vẫn giữ nguyên (1), không bị xoá', st03.doneCount === 1 && st03.failCount === 1, st03);
    check('Lượt 2 — ST04 lần đầu xuất hiện (job đã có dòng cũ từ lượt 1) vẫn tự tạo dòng mới đúng (INSERT nhánh "chưa có")', !!st04 && st04.failCount === 1 && st04.lastError === 'Mất kết nối', st04);
    check('listStoreProgress() trả đủ 4 siêu thị cho job 1001 (ST01-ST04)', progress.length === 4, progress);
  })();

  await (async () => {
    // Job KHÁC (1002) hoàn toàn tách biệt — không lẫn dữ liệu với job 1001 ở trên.
    await recordStoreProgress(1002, [{ storeId: 1, storeCode: 'ST01', storeName: 'Siêu Thị 01', ok: true }]);
    const progress1002 = await listStoreProgress(1002);
    const progress1001 = await listStoreProgress(1001);
    check('Job KHÁC (1002) có tiến độ RIÊNG, không trộn với job 1001', progress1002.length === 1 && progress1002[0].doneCount === 1, progress1002);
    check('Job 1001 KHÔNG bị ảnh hưởng bởi lượt ghi của job 1002', progress1001.length === 4, progress1001);
  })();

  await (async () => {
    // storeResults rỗng/không phải mảng — no-op an toàn, không ném lỗi.
    await recordStoreProgress(1003, []);
    await recordStoreProgress(1003, null);
    const progress = await listStoreProgress(1003);
    check('storeResults rỗng/null -> no-op an toàn, KHÔNG tạo dòng nào, KHÔNG ném lỗi', progress.length === 0, progress);
  })();

  await (async () => {
    // ===== RACE CONDITION THẬT (12/2026, đúng tinh thần "test kỹ, không chỉ tin cấu trúc code" —
    // APPLY_ROW_CONCURRENCY cho phép NHIỀU dòng CÙNG 1 job (KHÁC khách hàng, xem v32.22) chạy đồng thời,
    // cùng chạm 1 siêu thị LẦN ĐẦU TIÊN của job đó cùng lúc): 2 lượt gọi recordStoreProgress() cho CÙNG
    // job + CÙNG 1 siêu thị HOÀN TOÀN MỚI (chưa từng có dòng nào), chạy THẬT SỰ đồng thời qua Promise.all —
    // phải KHÔNG mất cập nhật của bên nào (tổng DoneCount/FailCount phải cộng đủ CẢ 2 lượt), nhờ nhánh bắt
    // lỗi PK (isUniqueConstraintViolation) rồi tự UPDATE lại thay vì âm thầm bỏ lỡ 1 bên.
    const jobId = 2001;
    await Promise.all([
      recordStoreProgress(jobId, [{ storeId: 99, storeCode: 'ST99', storeName: 'Siêu Thị Mới', ok: true }]),
      recordStoreProgress(jobId, [{ storeId: 99, storeCode: 'ST99', storeName: 'Siêu Thị Mới', ok: false, error: 'Lỗi lượt B' }])
    ]);
    const progress = await listStoreProgress(jobId);
    const st99 = progress.find((r) => r.storeCode === 'ST99');
    check('RACE: 2 lượt đồng thời CÙNG chạm 1 siêu thị MỚI của CÙNG job -> CẢ 2 cập nhật đều được cộng dồn đủ (không mất lượt nào do đụng PK lúc INSERT)',
      !!st99 && st99.doneCount === 1 && st99.failCount === 1, st99);
  })();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err); process.exit(1); });
