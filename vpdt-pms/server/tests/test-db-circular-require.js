// server/tests/test-db-circular-require.js
//
// Regression test cho LỖI THẬT PRODUCTION (12/2026): "Nhật Ký Lỗi Hệ Thống" (GET /api/error-log) luôn
// ném "getPool is not a function", dù dbo.ErrorLogs tồn tại đúng và file deploy khớp 100% với repo.
//
// Nguyên nhân gốc: circular require() — db.js (server root) gọi console.warn() ở TOP-LEVEL module (2
// cảnh báo DB_ENCRYPT/LOG_ENCRYPTION_KEY, chạy MỖI LẦN db.js được require() lần đầu, cực sớm lúc khởi
// động). installErrorLogCapture() (lib/errorLogCapture.js, cài RẤT SỚM trong server.js) bọc
// console.warn() để LƯỜI require('./errorLogStore') ngay bên trong. Nếu db.js là module ĐẦU TIÊN gọi
// console.warn() đã bị bọc (rất dễ xảy ra), chuỗi require tự quay vòng NGAY TRONG LÚC db.js đang chạy
// dở: db.js -> console.warn() (đã bọc) -> captureErrorLog() -> require('./errorLogStore') ->
// errorLogStore.js: require('../db') <-- quay lại ĐÚNG db.js đang chạy dở này! Nếu lúc đó
// `module.exports = { sql, getPool }` của db.js còn nằm SAU 2 console.warn() (bug gốc), Node trả về
// `module.exports` HIỆN TẠI của db.js (vẫn `{}` mặc định) cho require('../db') lồng vào đó ->
// errorLogStore.js (nếu destructure `const { getPool, sql } = require('../db')` ở TOP-LEVEL, bug gốc)
// vĩnh viễn giữ `getPool = undefined` — mọi lần gọi insertErrorLog/getRecentErrorLogs sau đó đều ném
// "getPool is not a function", dù db.js VẪN gán lại module.exports đúng ngay sau đó (quá muộn).
//
// Đã vá CẢ 2 lớp (xem chú thích đầy đủ tại module.exports trong db.js và đầu file lib/errorLogStore.js):
// (1) db.js: dời `module.exports = { sql, getPool }` lên TRƯỚC 2 console.warn().
// (2) lib/errorLogStore.js: require('../db') LƯỜI trong TỪNG hàm (không destructure top-level) — phòng
//     thủ thêm, đảm bảo luôn lấy module.exports MỚI NHẤT của db.js dù thứ tự nào xảy ra trước/sau.
//
// Test này gồm 1 kịch bản ĐỘNG (chạy lại ĐÚNG chuỗi require thật, không stub errorLogStore.js như
// test-error-log-capture.js — khác biệt QUAN TRỌNG vì chính việc stub đó là lý do bug này lọt lưới test
// cũ) + 2 kịch bản TĨNH (đọc trực tiếp mã nguồn, chặn ai đó vô tình đảo lại đúng 1 trong 2 lớp vá trên).
//
// Chạy: node server/tests/test-db-circular-require.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const DB_PATH = require.resolve('../db');
const ERROR_LOG_STORE_PATH = require.resolve('../lib/errorLogStore');
const CAPTURE_PATH = require.resolve('../lib/errorLogCapture');

const REAL_CONSOLE_ERROR = console.error;
const REAL_CONSOLE_WARN = console.warn;

function clearCaches() {
  delete require.cache[DB_PATH];
  delete require.cache[ERROR_LOG_STORE_PATH];
  delete require.cache[CAPTURE_PATH];
}

function cleanup() {
  console.error = REAL_CONSOLE_ERROR;
  console.warn = REAL_CONSOLE_WARN;
  process.removeAllListeners('uncaughtException');
  process.removeAllListeners('unhandledRejection');
  clearCaches();
}

let passed = 0, failed = 0;
async function runAsync(name, fn) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.log(`FAIL: ${name}`);
    console.log(`  -> ${err && err.stack || err}`);
    failed++;
  } finally {
    cleanup();
  }
}

function run(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.log(`FAIL: ${name}`);
    console.log(`  -> ${err && err.stack || err}`);
    failed++;
  }
}

async function main() {
  await runAsync('Circular require khi db.js tự console.warn() lúc khởi tạo lần đầu KHÔNG làm hỏng getPool của errorLogStore.js (dùng ĐÚNG chuỗi require thật, không stub)', async () => {
    // Mock sql.ConnectionPool.connect() để KHÔNG kết nối SQL Server thật (sandbox test không có DB) —
    // monkey-patch trên module 'mssql' thật (cùng 1 instance cache dùng chung với db.js, do cùng nằm
    // trong node_modules của server/) để tránh I/O mạng thật/chờ timeout, chỉ cần reject nhanh và xác
    // định — KHÔNG liên quan gì tới bug đang test (bug xảy ra TRƯỚC khi getPool() được gọi tới).
    const sql = require('mssql');
    const realConnect = sql.ConnectionPool.prototype.connect;
    sql.ConnectionPool.prototype.connect = function () {
      return Promise.reject(new Error('Mock: không có SQL Server thật trong sandbox test'));
    };

    try {
      clearCaches();
      const prevEncrypt = process.env.DB_ENCRYPT;
      const prevLogKey = process.env.LOG_ENCRYPTION_KEY;
      delete process.env.DB_ENCRYPT; // đảm bảo trigger ĐỦ cả 2 console.warn() trong db.js
      delete process.env.LOG_ENCRYPTION_KEY;
      process.removeAllListeners('uncaughtException');
      process.removeAllListeners('unhandledRejection');

      try {
        const { installErrorLogCapture } = require(CAPTURE_PATH);
        installErrorLogCapture({ exit: () => {} });

        // Lần require('../db') ĐẦU TIÊN của process test này — mô phỏng đúng lúc server.js khởi động,
        // db.js chạy 2 console.warn() (đã bị bọc) lần đầu, tái kích hoạt require('./errorLogStore')
        // NGAY TRONG LÚC db.js đang chạy dở (đúng kịch bản gây lỗi thật trên production).
        require(DB_PATH);

        // Để captureErrorLog() (bất đồng bộ, insertErrorLog() gọi getPool() đã bị mock reject nhanh)
        // chạy xong/bị .catch() nuốt — không cần dài, mock reject gần như ngay lập tức.
        await new Promise((r) => setTimeout(r, 300));
      } finally {
        if (prevEncrypt === undefined) delete process.env.DB_ENCRYPT; else process.env.DB_ENCRYPT = prevEncrypt;
        if (prevLogKey === undefined) delete process.env.LOG_ENCRYPTION_KEY; else process.env.LOG_ENCRYPTION_KEY = prevLogKey;
      }

      // Gọi THẬT getRecentErrorLogs() — đúng đường dẫn người dùng gặp lỗi (routes/errorLog.js GET /) —
      // xác nhận KHÔNG ném "getPool is not a function" (triệu chứng ĐÚNG của bug circular-require này).
      // Lỗi KHÁC (VD do getPool() bị mock reject ở trên) là CHẤP NHẬN ĐƯỢC — ta chỉ chặn đúng 1 triệu
      // chứng cụ thể của bug đã vá.
      const { getRecentErrorLogs } = require(ERROR_LOG_STORE_PATH);
      try {
        await getRecentErrorLogs(5);
      } catch (err) {
        assert.ok(
          !/getPool is not a function/.test(err.message),
          `getRecentErrorLogs() KHÔNG được ném "getPool is not a function" (triệu chứng bug circular-require) — nhận được: ${err.message}`
        );
      }
    } finally {
      sql.ConnectionPool.prototype.connect = realConnect;
    }
  });

  run('Bảo vệ tĩnh: db.js phải gán module.exports TRƯỚC cả 2 console.warn() (DB_ENCRYPT + LOG_ENCRYPTION_KEY) — đảo lại thứ tự này tái tạo đúng bug gốc', () => {
    const src = fs.readFileSync(DB_PATH, 'utf8');
    const exportsIdx = src.indexOf('module.exports = { sql, getPool }');
    const warnEncryptIdx = src.indexOf('DB_ENCRYPT chưa bật');
    const warnLogKeyIdx = src.indexOf('LOG_ENCRYPTION_KEY chưa đặt');
    assert.ok(exportsIdx !== -1, 'Không tìm thấy dòng module.exports = { sql, getPool } trong db.js — db.js đã bị đổi cấu trúc, cần rà lại test này');
    assert.ok(warnEncryptIdx !== -1, 'Không tìm thấy cảnh báo DB_ENCRYPT trong db.js');
    assert.ok(warnLogKeyIdx !== -1, 'Không tìm thấy cảnh báo LOG_ENCRYPTION_KEY trong db.js');
    assert.ok(exportsIdx < warnEncryptIdx, 'module.exports phải nằm TRƯỚC console.warn() DB_ENCRYPT — nếu không, tái tạo đúng bug circular-require getPool is not a function');
    assert.ok(exportsIdx < warnLogKeyIdx, 'module.exports phải nằm TRƯỚC console.warn() LOG_ENCRYPTION_KEY — nếu không, tái tạo đúng bug circular-require getPool is not a function');
  });

  run('Bảo vệ tĩnh: lib/errorLogStore.js KHÔNG được destructure getPool từ require(\'../db\') ở TOP-LEVEL module (phải nằm trong từng hàm)', () => {
    const src = fs.readFileSync(ERROR_LOG_STORE_PATH, 'utf8');
    const firstFnIdx = src.indexOf('async function insertErrorLog');
    assert.ok(firstFnIdx !== -1, 'Không tìm thấy async function insertErrorLog trong errorLogStore.js — cấu trúc file đã đổi, cần rà lại test này');
    // Tìm từ SAU khai báo hàm đầu tiên (bỏ qua chú thích đầu file có nhắc chữ require('../db') trong
    // lời giải thích — không phải code thật) để chỉ xét code thật bên trong hàm.
    const requireDbIdx = src.indexOf("require('../db')", firstFnIdx);
    assert.ok(requireDbIdx !== -1, "errorLogStore.js phải vẫn require('../db') ở đâu đó (trong các hàm) để lấy getPool/sql");
    assert.ok(
      requireDbIdx > firstFnIdx,
      "require('../db') phải nằm BÊN TRONG hàm (sau async function insertErrorLog), không phải destructure top-level module — top-level sẽ bị \"chụp ảnh\" getPool=undefined nếu db.js đang require() lồng vòng (circular) lúc đó"
    );
  });

  console.log('');
  console.log(`==== ${passed}/${passed + failed} scenario(s) passed${failed ? `, ${failed} FAILED` : ''} ====`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.log('FATAL:', err && err.stack || err);
  cleanup();
  process.exit(1);
});
