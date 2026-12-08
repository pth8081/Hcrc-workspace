// tests/test-dsmart-apply-queue-id-collision.js — LỖI THẬT PRODUCTION (12/2026, sau khi merge v32.16,
// người dùng báo cáo thật kèm log PM2): "⛔ POST /api/dsmart-price/apply-jobs lỗi: Violation of PRIMARY
// KEY constraint 'PK_DsmartPriceApplyQueue'. Cannot insert duplicate key in object
// 'dbo.DsmartPriceApplyQueue'." khi "Ghi" file lớn (~900 dòng).
//
// NGUYÊN NHÂN: genId() (lib/dsmartPriceApplyQueueStore.js) = Date.now() + random(0-999) — chỉ ĐÚNG 1000
// "khe" mỗi mili-giây. createJob() TRƯỚC ĐÂY gọi genId() RIÊNG, NGẪU NHIÊN cho MỖI dòng trong vòng lặp nạp
// hàng đợi — 1 job hàng trăm/nghìn dòng (mỗi dòng 1 round-trip SQL rất nhanh, nhiều dòng rơi vào CÙNG 1
// mili-giây dưới tải thật) có xác suất đụng ID giữa CHÍNH CÁC DÒNG CỦA NÓ tăng vọt theo bài toán sinh nhật
// — retry (5 lần/dòng, gọi lại genId() mỗi lần) KHÔNG đủ cứu vì cả cụm dòng cùng mili-giây vẫn tiếp tục
// đụng nhau ở MỌI lần thử lại.
//
// ĐÃ VÁ: sinh 1 `queueIdBase` DUY NHẤT cho CẢ job rồi CỘNG DỒN theo CHỈ SỐ DÒNG (0,1,2...) — đảm bảo TUYỆT
// ĐỐI (không phụ thuộc ngẫu nhiên) không trùng GIỮA các dòng CỦA CÙNG 1 job.
//
// File NÀY test TRỰC TIẾP lib/dsmartPriceApplyQueueStore.js::createJob() THẬT (không mock lại toàn bộ
// store như tests/test-dsmart-apply-queue.js — ở ĐÓ cố ý mock SIÊU ĐƠN GIẢN để test TẦNG ROUTE, không test
// được đúng lỗi SQL ID THẬT này) — chỉ giả lập tầng `../db` (getPool/sql.Transaction/sql.Request) với 1 "CSDL
// trong bộ nhớ" THỰC SỰ ép buộc ràng buộc PK (ném lỗi ĐÚNG hình dạng SQL Server thật, err.number=2627) —
// cùng khuôn tests/test-dsmart-retry-queue-id-collision.js (file test riêng cho lỗi ID THẬT tương tự ở
// lib/dsmartStoreFanOutRetryStore.js, cùng đợt rà soát).
//
// Chạy: node server/tests/test-dsmart-apply-queue-id-collision.js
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

// ===== Fake ../db: "CSDL trong bộ nhớ" THỰC SỰ ép buộc PK duy nhất cho CẢ 2 bảng
// dbo.DsmartPriceApplyJobs/dbo.DsmartPriceApplyQueue — ném lỗi ĐÚNG hình dạng SQL Server thật (err.number
// =2627, message nêu đúng tên ràng buộc + giá trị trùng) khi đụng Id, giống hệt log PM2 thật người dùng đã
// gửi. Parse ĐỦ câu SQL thật trong createJob() (2 câu INSERT, theo đúng tên bảng) — không cần mô phỏng cả
// lớp mssql, chỉ cần đúng hành vi mà createJob() thực sự dùng tới (.input().query(), transaction). =====
let JOBS = new Map(); // Id (string) -> row giả lập đủ cột dbo.DsmartPriceApplyJobs
let QUEUE = new Map(); // Id (string) -> { JobId, RowJson }
function makeFakeDb() {
  JOBS = new Map();
  QUEUE = new Map();
  class FakeRequest {
    constructor() { this.params = {}; }
    input(name, type, value) { this.params[name] = value; return this; }
    async query(sqlText) {
      const p = this.params;
      if (sqlText.includes('INSERT INTO dbo.DsmartPriceApplyJobs')) {
        const id = String(p.id);
        if (JOBS.has(id)) {
          const err = new Error(`Violation of PRIMARY KEY constraint 'PK_DsmartPriceApplyJobs'. Cannot insert duplicate key in object 'dbo.DsmartPriceApplyJobs'. The duplicate key value is (${id}).`);
          err.number = 2627;
          throw err;
        }
        JOBS.set(id, {
          Id: id, Status: p.status, Actor: p.actor, ActorName: p.actorName,
          SourceFileName: p.sourceFileName, SourceAction: p.sourceAction, TargetStoreIdsJson: p.targetStoreIdsJson,
          ScheduleFlag: p.scheduleFlag, TotalRows: p.totalRows, DoneRows: p.doneRows,
          SuccessCount: 0, FailCount: p.failCount, OverwriteCount: 0, ScheduledCount: 0,
          FailedRowsJson: p.failedRowsJson, StoreTotalCount: 0, StoreDoneCount: 0, StoreFailuresJson: null,
          CreatedAt: new Date(), StartedAt: new Date(), FinishedAt: null
        });
        return { recordset: [] };
      }
      if (sqlText.includes('INSERT INTO dbo.DsmartPriceApplyQueue')) {
        const id = String(p.id);
        if (QUEUE.has(id)) {
          const err = new Error(`Violation of PRIMARY KEY constraint 'PK_DsmartPriceApplyQueue'. Cannot insert duplicate key in object 'dbo.DsmartPriceApplyQueue'. The duplicate key value is (${id}).`);
          err.number = 2627;
          throw err;
        }
        QUEUE.set(id, { Id: id, JobId: String(p.jobId), RowJson: p.rowJson, CreatedAt: new Date() });
        return { recordset: [] };
      }
      if (sqlText.includes('SELECT * FROM dbo.DsmartPriceApplyJobs WHERE Id = @id')) {
        const row = JOBS.get(String(p.id));
        return { recordset: row ? [row] : [] };
      }
      if (sqlText.includes('SELECT COUNT(*) AS C FROM dbo.DsmartPriceApplyQueue WHERE JobId = @jobId')) {
        const c = [...QUEUE.values()].filter((q) => q.JobId === String(p.jobId)).length;
        return { recordset: [{ C: c }] };
      }
      throw new Error('FakeRequest.query(): câu SQL không được mô phỏng trong test này: ' + sqlText.slice(0, 120));
    }
  }
  class FakeTransaction {
    constructor(pool) { this.pool = pool; }
    async begin() {}
    async commit() {}
    async rollback() {}
  }
  const sqlFake = {
    Transaction: FakeTransaction, Request: FakeRequest,
    BigInt: 'BigInt', NVarChar: (n) => `NVarChar(${n})`, Int: 'Int', Bit: 'Bit', MAX: 'MAX'
  };
  return { getPool: async () => ({ request: () => new FakeRequest() }), sql: sqlFake };
}
stubModule('db', makeFakeDb());

const { createJob, getJob, countQueueItemsForJob } = require('../lib/dsmartPriceApplyQueueStore');

function makeRows(n, prefix) {
  return Array.from({ length: n }, (_, i) => ({ custId: `${prefix}${i}`, skuId: 'SKU1', price: 100 + i, frDate: '2026-01-01', toDate: '2026-12-31' }));
}

async function main() {
  // ===== Kịch bản ĐỐI KHÁNG NHẤT: đóng băng Date.now() + Math.random() LUÔN trả về 0 trong suốt lúc gọi
  // createJob() — buộc genId() (Date.now() + random(0-999)) trả về ĐÚNG 1 GIÁ TRỊ CỐ ĐỊNH DUY NHẤT ở MỌI
  // lần gọi, kể cả các lần thử lại. Với bản CŨ (gọi genId() riêng cho MỖI dòng), đây là tình huống LUÔN
  // LUÔN đụng hàng (100% dòng 2 trở đi đụng đúng dòng 1 TRÊN MỌI LẦN THỬ) -> chắc chắn FAIL sau 5 lần thử
  // lại/dòng. Với bản ĐÃ VÁ (1 base DUY NHẤT + cộng dồn theo chỉ số dòng), kịch bản này vẫn PHẢI THÀNH
  // CÔNG tuyệt đối — chứng minh đúng NGHĨA fix không còn phụ thuộc may rủi của Math.random() nữa. =====
  const realDateNow = Date.now, realRandom = Math.random;
  const FIXED_NOW = realDateNow();
  Date.now = () => FIXED_NOW;
  Math.random = () => 0;
  let jobId;
  try {
    jobId = await createJob({
      actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'big.xlsx', sourceAction: 'UPLOAD',
      targetStoreIds: null, schedule: false, rows: makeRows(900, 'CUST'), preFailedRows: []
    });
  } finally {
    Date.now = realDateNow;
    Math.random = realRandom;
  }
  const job = await getJob(jobId);
  const remaining = await countQueueItemsForJob(jobId);
  check('createJob() với 900 dòng, Date.now()/Math.random() CỐ ĐỊNH (kịch bản đối kháng nhất, mọi genId() ngây thơ sẽ trùng 100%) -> vẫn tạo đủ job + nạp đủ 900 dòng hàng đợi, KHÔNG ném lỗi PK',
    !!job && job.totalRows === 900, job);
  check('900 dòng hàng đợi thực sự nằm trong QUEUE_PK (900 Id khác nhau, không dòng nào bị mất do trùng id âm thầm ghi đè)',
    remaining === 900, { remaining });

  // ===== 2 job tạo "gần như đồng thời" (cùng mili-giây bị đóng băng) -> base của job 2 PHẢI khác job 1
  // (genId() gọi lại ở lần tiếp theo đã KHÔNG còn bị đóng băng random=0 nữa -> base ngẫu nhiên thật, xác
  // suất trùng base thấp) — xác nhận job 2 vẫn tạo thành công, không đụng hàng với 900 dòng của job 1. =====
  const jobId2 = await createJob({
    actorUsername: 'itw1', actorName: 'IT Giá Bán Buôn', sourceFileName: 'second.xlsx', sourceAction: 'UPLOAD',
    targetStoreIds: null, schedule: false, rows: makeRows(50, 'CUST2_'), preFailedRows: []
  });
  const job2 = await getJob(jobId2);
  check('Job THỨ 2 (50 dòng, tạo ngay sau job 900 dòng) vẫn tạo thành công, không đụng hàng với job trước',
    !!job2 && job2.totalRows === 50, job2);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err.stack || err.message); process.exit(1); });
