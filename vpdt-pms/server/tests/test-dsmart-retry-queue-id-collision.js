// server/tests/test-dsmart-retry-queue-id-collision.js — test RIÊNG (harness nhỏ, độc lập với
// test-dsmart-price-notify-retry.js) cho ĐÚNG lỗi THẬT production (12/2026, "Nhật Ký Lỗi Hệ Thống" báo
// "⛔ dsmartStoreFanOutRetryStore: lỗi khi ghi hàng đợi thử lại ... Violation of PRIMARY KEY constraint
// 'PK_DsmartStoreFanOutRetryQueue'. Cannot insert duplicate key ... The duplicate key value is
// (1796375139830)"):
//
// `Id` ở dbo.DsmartStoreFanOutRetryQueue là BIGINT THỦ CÔNG (Date.now() + random 0-999, KHÔNG phải
// IDENTITY — xem sql/schema.sql) — đúng khuôn insertDedicatedRecord() (lib/recordStore.js) dùng cho hầu
// hết bảng khác, nhưng lib/dsmartStoreFanOutRetryStore.js là 1 store SQL trực tiếp riêng (không đi qua
// recordStore.js) nên TRƯỚC ĐÂY thiếu hẳn cơ chế "đụng PK thì tự sinh Id khác rồi thử lại". Route
// POST /apply (routes/dsmartWholesalePrice.js) gọi enqueueFailedStores() CHO MỖI DÒNG trong 1 lượt mà
// KHÔNG await (fire-and-forget) — file lớn có nhiều dòng cùng lỗi fan-out ở CÙNG 1 siêu thị (khác
// CustId/SkuId) có thể khiến nhiều lệnh INSERT chạy gần như đồng thời tính ra TRÙNG Id.
//
// File NÀY test TRỰC TIẾP lib/dsmartStoreFanOutRetryStore.js::enqueue() với 1 fake mssql tối giản mô
// phỏng ĐÚNG lỗi SQL Server thật (err.number=2627 + message nêu đúng tên ràng buộc) — không cần dựng lại
// toàn bộ "đa máy chủ" như các file test DSmart khác, vì enqueue() chỉ chạm 1 CSDL (app, dbo.DsmartStoreFanOutRetryQueue).
//
// Chạy: node server/tests/test-dsmart-retry-queue-id-collision.js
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
function freshRequire(relPath) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  delete require.cache[full];
  return require(full);
}

function makePkViolationError() {
  const err = new Error("Violation of PRIMARY KEY constraint 'PK_DsmartStoreFanOutRetryQueue'. Cannot insert duplicate key in object 'dbo.DsmartStoreFanOutRetryQueue'. The duplicate key value is (1796375139830).");
  err.number = 2627;
  return err;
}
function makeBusinessKeyViolationError() {
  const err = new Error("Violation of UNIQUE KEY constraint 'UX_DsmartStoreFanOutRetryQueue_Key'. Cannot insert duplicate key in object 'dbo.DsmartStoreFanOutRetryQueue'.");
  err.number = 2601;
  return err;
}

// Stub ./recordStore — CHỈ cần isUniqueConstraintViolation() thật (logic 1 dòng, ổn định, xem
// lib/recordStore.js) — tránh kéo theo toàn bộ cây phụ thuộc nặng (appData/systemLogStore) của module đó
// vào 1 test đơn giản chỉ chạm enqueue().
stubModule('lib/recordStore', {
  isUniqueConstraintViolation: (err) => !!(err && (err.number === 2601 || err.number === 2627))
});

async function main() {
  // ===== 1) INSERT đụng PK_... (trùng Id) 2 LẦN rồi thành công ở lần thứ 3 -> enqueue() KHÔNG ném lỗi,
  // TỰ sinh Id khác rồi thử lại (cùng khuôn insertDedicatedRecord()/lib/recordStore.js). =====
  {
    let insertAttempts = 0;
    const insertedIds = [];
    stubModule('db', {
      sql: { BigInt: 'BigInt', NVarChar: (n) => `NVarChar(${n})`, MAX: -1 },
      getPool: async () => ({
        request() {
          const inputs = {};
          return {
            input(name, _t, value) { inputs[name] = value; return this; },
            async query(text) {
              if (/UPDATE dbo\.DsmartStoreFanOutRetryQueue SET/i.test(text)) return { rowsAffected: [0] };
              if (/INSERT INTO dbo\.DsmartStoreFanOutRetryQueue/i.test(text)) {
                insertAttempts++;
                insertedIds.push(inputs.id);
                if (insertAttempts <= 2) throw makePkViolationError();
                return { rowsAffected: [1] };
              }
              throw new Error('Câu SQL không được mock hỗ trợ: ' + text.slice(0, 120));
            }
          };
        }
      })
    });
    const retryQueueStore = freshRequire('lib/dsmartStoreFanOutRetryStore');
    let threw = null;
    try {
      await retryQueueStore.enqueue({ storeId: 275, storeCode: 'ST275', storeName: 'Siêu Thị 275', action: 'APPLY', custId: 'C1', skuId: 'S1', entryId: 1, payload: { price: 100 }, error: 'Mất mạng' });
    } catch (err) { threw = err; }
    check('enqueue(): INSERT đụng PK (trùng Id) 2 lần liên tiếp -> KHÔNG ném lỗi, tự thử lại thành công ở lần thứ 3', threw === null, threw && threw.message);
    check('enqueue(): đã thử INSERT ĐÚNG 3 lần (2 lần đụng PK + 1 lần thành công)', insertAttempts === 3, insertAttempts);
    check('enqueue(): MỖI lần thử INSERT dùng Id KHÁC NHAU (tự sinh lại, không lặp lại Id vừa đụng)', new Set(insertedIds).size === insertedIds.length, insertedIds);
  }

  // ===== 2) INSERT đụng ĐÚNG khoá nghiệp vụ (UX_..._Key, KHÔNG phải PK) — race HIẾM giữa 2 lệnh enqueue()
  // CÙNG tổ hợp (StoreId,CustId,SkuId,Action) chạy đồng thời, cả 2 đều thấy UPDATE khớp 0 dòng trước khi
  // bên nào kịp INSERT -> coi là THÀNH CÔNG im lặng (1 trong 2 lệnh đã ghi được dòng đó), KHÔNG ném lỗi,
  // KHÔNG lặp lại thử INSERT thêm lần nào nữa (đã có dòng rồi, thử thêm là vô ích). =====
  {
    let insertAttempts = 0;
    stubModule('db', {
      sql: { BigInt: 'BigInt', NVarChar: (n) => `NVarChar(${n})`, MAX: -1 },
      getPool: async () => ({
        request() {
          const inputs = {};
          return {
            input(name, _t, value) { inputs[name] = value; return this; },
            async query(text) {
              if (/UPDATE dbo\.DsmartStoreFanOutRetryQueue SET/i.test(text)) return { rowsAffected: [0] };
              if (/INSERT INTO dbo\.DsmartStoreFanOutRetryQueue/i.test(text)) {
                insertAttempts++;
                throw makeBusinessKeyViolationError();
              }
              throw new Error('Câu SQL không được mock hỗ trợ: ' + text.slice(0, 120));
            }
          };
        }
      })
    });
    const retryQueueStore2 = freshRequire('lib/dsmartStoreFanOutRetryStore');
    let threw = null;
    try {
      await retryQueueStore2.enqueue({ storeId: 275, storeCode: 'ST275', storeName: 'Siêu Thị 275', action: 'APPLY', custId: 'C2', skuId: 'S2', entryId: 2, payload: { price: 200 }, error: 'Mất mạng' });
    } catch (err) { threw = err; }
    check('enqueue(): INSERT đụng khoá nghiệp vụ (UX_..._Key, race với 1 lệnh enqueue() khác) -> KHÔNG ném lỗi (coi là thành công im lặng)', threw === null, threw && threw.message);
    check('enqueue(): đụng khoá nghiệp vụ -> KHÔNG thử lại thêm lần INSERT nào nữa (chỉ đúng 1 lần, không lặp vô ích)', insertAttempts === 1, insertAttempts);
  }

  // ===== 3) ĐỤNG PK liên tục, KHÔNG BAO GIỜ thành công (hết hạn mức thử) -> enqueue() PHẢI ném lỗi thật
  // ra ngoài (không lặp vô hạn, không âm thầm nuốt mất dòng cần thử lại). =====
  {
    let insertAttempts = 0;
    stubModule('db', {
      sql: { BigInt: 'BigInt', NVarChar: (n) => `NVarChar(${n})`, MAX: -1 },
      getPool: async () => ({
        request() {
          const inputs = {};
          return {
            input(name, _t, value) { inputs[name] = value; return this; },
            async query(text) {
              if (/UPDATE dbo\.DsmartStoreFanOutRetryQueue SET/i.test(text)) return { rowsAffected: [0] };
              if (/INSERT INTO dbo\.DsmartStoreFanOutRetryQueue/i.test(text)) { insertAttempts++; throw makePkViolationError(); }
              throw new Error('Câu SQL không được mock hỗ trợ: ' + text.slice(0, 120));
            }
          };
        }
      })
    });
    const retryQueueStore3 = freshRequire('lib/dsmartStoreFanOutRetryStore');
    await assert.rejects(
      () => retryQueueStore3.enqueue({ storeId: 275, storeCode: 'ST275', storeName: 'Siêu Thị 275', action: 'APPLY', custId: 'C3', skuId: 'S3', entryId: 3, payload: { price: 300 }, error: 'Mất mạng' }),
      (err) => err.number === 2627
    );
    check('enqueue(): đụng PK LIÊN TỤC (không bao giờ thành công) -> hết hạn mức thử, NÉM LỖI thật ra ngoài (không lặp vô hạn)', insertAttempts === 5, insertAttempts);
  }

  // ===== 4) Lỗi SQL KHÁC (không phải trùng khoá — VD mất kết nối) -> ném lỗi NGAY, KHÔNG thử lại lần nào. =====
  {
    let insertAttempts = 0;
    stubModule('db', {
      sql: { BigInt: 'BigInt', NVarChar: (n) => `NVarChar(${n})`, MAX: -1 },
      getPool: async () => ({
        request() {
          const inputs = {};
          return {
            input(name, _t, value) { inputs[name] = value; return this; },
            async query(text) {
              if (/UPDATE dbo\.DsmartStoreFanOutRetryQueue SET/i.test(text)) return { rowsAffected: [0] };
              if (/INSERT INTO dbo\.DsmartStoreFanOutRetryQueue/i.test(text)) { insertAttempts++; throw new Error('ECONNRESET (giả lập mất kết nối)'); }
              throw new Error('Câu SQL không được mock hỗ trợ: ' + text.slice(0, 120));
            }
          };
        }
      })
    });
    const retryQueueStore4 = freshRequire('lib/dsmartStoreFanOutRetryStore');
    await assert.rejects(
      () => retryQueueStore4.enqueue({ storeId: 275, storeCode: 'ST275', storeName: 'Siêu Thị 275', action: 'APPLY', custId: 'C4', skuId: 'S4', entryId: 4, payload: { price: 400 }, error: 'Mất mạng' }),
      (err) => /ECONNRESET/.test(err.message)
    );
    check('enqueue(): lỗi SQL KHÁC (không phải trùng khoá) -> ném lỗi NGAY, KHÔNG thử lại (đúng 1 lần)', insertAttempts === 1, insertAttempts);
  }

  // ===== 5) Đối chứng: KHÔNG đụng gì cả (hành vi bình thường) -> vẫn hoạt động y hệt trước, INSERT đúng 1 lần. =====
  {
    let insertAttempts = 0;
    stubModule('db', {
      sql: { BigInt: 'BigInt', NVarChar: (n) => `NVarChar(${n})`, MAX: -1 },
      getPool: async () => ({
        request() {
          const inputs = {};
          return {
            input(name, _t, value) { inputs[name] = value; return this; },
            async query(text) {
              if (/UPDATE dbo\.DsmartStoreFanOutRetryQueue SET/i.test(text)) return { rowsAffected: [0] };
              if (/INSERT INTO dbo\.DsmartStoreFanOutRetryQueue/i.test(text)) { insertAttempts++; return { rowsAffected: [1] }; }
              throw new Error('Câu SQL không được mock hỗ trợ: ' + text.slice(0, 120));
            }
          };
        }
      })
    });
    const retryQueueStore5 = freshRequire('lib/dsmartStoreFanOutRetryStore');
    await retryQueueStore5.enqueue({ storeId: 275, storeCode: 'ST275', storeName: 'Siêu Thị 275', action: 'APPLY', custId: 'C5', skuId: 'S5', entryId: 5, payload: { price: 500 }, error: 'Mất mạng' });
    check('enqueue(): bình thường (không đụng gì) -> vẫn INSERT thành công ĐÚNG 1 lần, không đổi hành vi cũ', insertAttempts === 1, insertAttempts);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('Lỗi chạy test:', err); process.exit(1); });
