// lib/operationWorkItemStore.js — Cây công việc "Thực hiện" của Vận Hành (Mở Mới/Sửa Chữa Siêu Thị),
// dbo.OperationWorkItems, mỗi node = 1 dòng thật (mô phỏng đúng khuôn lib/taskStore.js cho dbo.Tasks,
// xem giải thích đầy đủ ở sql/schema.sql). KHÔNG dùng chung với module Công Việc công ty (dbo.Tasks) —
// cây ở đây có ParentWorkItemId (đa cấp thật) + bộ trạng thái riêng có bước "Nghiệm thu", trong khi
// Task công ty chỉ hỗ trợ subtask phẳng 1 cấp gắn với semantics khác hẳn.
const { getPool, sql } = require('../db');
const { HttpError } = require('./httpErrors');

function toWorkItem(row) {
  return JSON.parse(row.Payload);
}

function extractColumns(item) {
  return {
    status: item.status || 'CHUA_BAT_DAU',
    parentWorkItemId: item.parentWorkItemId ?? null,
    sourceType: item.sourceType,
    sourceId: item.sourceId
  };
}

// Cache ngắn hạn TRONG BỘ NHỚ cho GET /api/data — cùng lý do/khuôn getAllTasksCached() (lib/taskStore.js):
// nhiều người dùng khác nhau gọi gần như cùng lúc đều cần y hệt danh sách work item RAW này trước khi
// lọc theo quyền xem. CHỈ dùng ở route đọc, KHÔNG dùng cho route ghi/kiểm tra (cần dữ liệu mới nhất).
const WORK_ITEMS_CACHE_TTL_MS = parseInt(process.env.APPDATA_CACHE_TTL_MS || '3000', 10);
let workItemsCache = null; // { value, expiresAt }

function invalidateWorkItemsCache() {
  workItemsCache = null;
}

async function getAllWorkItems() {
  const pool = await getPool();
  const result = await pool.request().query('SELECT Payload FROM dbo.OperationWorkItems ORDER BY CreatedAt ASC, Id ASC');
  return result.recordset.map(toWorkItem);
}

async function getAllWorkItemsCached() {
  if (workItemsCache && workItemsCache.expiresAt > Date.now()) return workItemsCache.value;
  const value = await getAllWorkItems();
  workItemsCache = { value, expiresAt: Date.now() + WORK_ITEMS_CACHE_TTL_MS };
  return value;
}

// Hồ sơ gốc của một công việc (không bao giờ đổi sau khi tạo), để biết phải khoá hồ sơ nào.
async function getWorkItemSource(id) {
  const pool = await getPool();
  const r = await pool.request().input('id', sql.BigInt, id).query('SELECT SourceType, SourceId FROM dbo.OperationWorkItems WHERE Id = @id');
  return r.recordset.length ? { sourceType: r.recordset[0].SourceType, sourceId: Number(r.recordset[0].SourceId) } : null;
}
async function getWorkItemsBySource(sourceType, sourceId) {
  const pool = await getPool();
  const result = await pool.request()
    .input('sourceType', sql.NVarChar(30), sourceType)
    .input('sourceId', sql.BigInt, sourceId)
    .query('SELECT Payload FROM dbo.OperationWorkItems WHERE SourceType = @sourceType AND SourceId = @sourceId ORDER BY CreatedAt ASC, Id ASC');
  return result.recordset.map(toWorkItem);
}

// BÀI HỌC TỪ 1 BUG THẬT ĐÃ GẶP (xem sql/schema.sql, khối ALTER COLUMN ngay trên CREATE TABLE
// dbo.OperationWorkItems): cột SourceId BAN ĐẦU tạo kiểu INT (tối đa ~2.1 tỷ) trong khi giá trị luôn là
// id kiểu Date.now() (~1.7 nghìn tỷ ở thời điểm hiện tại — VƯỢT TRẦN INT ngay lập tức) — khiến MỌI lần
// tạo/sửa công việc Thực hiện chắc chắn lỗi trên SQL Server thật. schema.sql ĐÃ có sẵn migration ALTER
// COLUMN tự chạy an toàn nhiều lần, NHƯNG đó là script CHẠY TAY (quản trị viên phải tự chạy lại mỗi khi
// schema.sql đổi, xem CLAUDE.md/HUONG_DAN_DEPLOY_UBUNTU.md) — nếu quên chạy lại sau 1 lần cập nhật code,
// cột SourceId trên CSDL thật vẫn còn INT dù code đã đúng từ lâu, và lỗi SQL Server THÔ (không phải
// HttpError) lọt qua handleError() ở routes/records.js thành toast chung chung "Không thể xử lý yêu cầu"
// — không ai biết đường sửa (đây CHÍNH XÁC là triệu chứng người dùng báo "không tạo được công việc Thực
// hiện", dù mọi validate nghiệp vụ ở lib/recordActions.js createOperationWorkItem() đều đã đúng).
// Hàm này CHỦ ĐỘNG dò kiểu cột thật trước khi ghi — KHÔNG tự ALTER ở đây (DDL luôn đi qua schema.sql,
// không qua code chạy lúc runtime, tránh cần cấp quyền ALTER cho tài khoản ứng dụng) — để chặn SỚM bằng
// 1 lỗi RÕ RÀNG, dễ hiểu, thay vì để lỗi SQL Server thô lọt ra ngoài. Cache kết quả OK vĩnh viễn trong
// tiến trình (schema không đổi khi server đang chạy, đọc lại mỗi lần tốn 1 query nhỏ không cần thiết);
// KHÔNG cache khi CHƯA đúng — tự dò lại ở lần gọi kế tiếp để tự nhận ra ngay khi quản trị vừa chạy xong
// schema.sql mà không cần khởi động lại server.
let sourceIdColumnConfirmedBigInt = false;
async function assertSourceIdColumnIsBigInt(pool) {
  if (sourceIdColumnConfirmedBigInt) return;
  const result = await pool.request().query(`
    SELECT DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'OperationWorkItems' AND COLUMN_NAME = 'SourceId'
  `);
  const dataType = result.recordset[0]?.DATA_TYPE;
  if (dataType && dataType !== 'bigint') {
    throw new HttpError(500,
      `Cấu trúc CSDL chưa được cập nhật: cột dbo.OperationWorkItems.SourceId vẫn là kiểu "${dataType}" ` +
      '(cần "bigint" để chứa id dạng Date.now()). Vui lòng nhờ quản trị hệ thống chạy lại server/sql/schema.sql ' +
      'trên SQL Server (script tự ALTER an toàn, không mất dữ liệu — xem mục 16 HUONG_DAN_DEPLOY_UBUNTU.md), ' +
      'sau đó thử tạo lại công việc này.');
  }
  sourceIdColumnConfirmedBigInt = true;
}

// Id sinh theo đúng quy ước Date.now()[+offset] đã dùng cho Task/Record — không phải IDENTITY. Va chạm
// dưới tải cao được tự retry (cùng cơ chế đã vá cho insertTask/insertRecord ở Giai đoạn 2 audit).
const INSERT_WORK_ITEM_MAX_ATTEMPTS = 5;
async function insertWorkItem(item) {
  const pool = await getPool();
  await assertSourceIdColumnIsBigInt(pool);
  for (let attempt = 1; attempt <= INSERT_WORK_ITEM_MAX_ATTEMPTS; attempt++) {
    const cols = extractColumns(item);
    try {
      await pool.request()
        .input('id', sql.BigInt, item.id)
        .input('status', sql.NVarChar(20), cols.status)
        .input('parentWorkItemId', sql.BigInt, cols.parentWorkItemId)
        .input('sourceType', sql.NVarChar(30), cols.sourceType)
        .input('sourceId', sql.BigInt, cols.sourceId)
        .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(item))
        .query(`
          INSERT INTO dbo.OperationWorkItems (Id, Status, ParentWorkItemId, SourceType, SourceId, Payload)
          VALUES (@id, @status, @parentWorkItemId, @sourceType, @sourceId, @payload);
        `);
      invalidateWorkItemsCache();
      return item;
    } catch (err) {
      const isIdCollision = err && (err.number === 2601 || err.number === 2627);
      if (!isIdCollision || attempt === INSERT_WORK_ITEM_MAX_ATTEMPTS) {
        if (isIdCollision) throw new HttpError(409, 'Hệ thống đang bận, vui lòng thử tạo lại.');
        throw err;
      }
      item.id = Date.now() + Math.floor(Math.random() * 1000);
    }
  }
}

// Đọc-khoá-sửa-ghi ĐÚNG 1 work item theo id, trong 1 giao dịch có khoá dòng — cùng khuôn
// withLockedTaskById() (lib/taskStore.js). Ném sẵn 404 nếu không tìm thấy.
async function withLockedWorkItemById(id, mutatorFn) {
  const pool = await getPool();
  await assertSourceIdColumnIsBigInt(pool);
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const readReq = new sql.Request(tx);
    const readResult = await readReq
      .input('id', sql.BigInt, id)
      .query('SELECT Payload FROM dbo.OperationWorkItems WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id');
    if (readResult.recordset.length === 0) {
      throw new HttpError(404, 'Không tìm thấy công việc');
    }
    const item = toWorkItem(readResult.recordset[0]);

    const updated = await mutatorFn(item);

    const cols = extractColumns(updated);
    const writeReq = new sql.Request(tx);
    await writeReq
      .input('id', sql.BigInt, id)
      .input('status', sql.NVarChar(20), cols.status)
      .input('parentWorkItemId', sql.BigInt, cols.parentWorkItemId)
      .input('sourceType', sql.NVarChar(30), cols.sourceType)
      .input('sourceId', sql.BigInt, cols.sourceId)
      .input('payload', sql.NVarChar(sql.MAX), JSON.stringify(updated))
      .query(`
        UPDATE dbo.OperationWorkItems
        SET Status = @status, ParentWorkItemId = @parentWorkItemId, SourceType = @sourceType,
            SourceId = @sourceId, Payload = @payload
        WHERE Id = @id
      `);

    await tx.commit();
    invalidateWorkItemsCache();
    return updated;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// LỖI ĐÃ VÁ (đợt audit chuyên sâu 8-agent song song, mức Trung bình): POST /operationWorkItems/:id/delete
// (routes/records.js) trước đây đọc item qua SELECT thường (không khoá) rồi xác thực + DELETE ở 2 bước
// TÁCH RỜI, không giống /progress và /accept (đều đi qua withLockedWorkItemById() ở trên, UPDLOCK/HOLDLOCK
// suốt cả bước đọc-kiểm tra-ghi). Nếu 1 yêu cầu "Nghiệm thu" (nghiệm thu -> DA_NGHIEM_THU) commit ĐÚNG
// LÚC giữa bước đọc và bước DELETE của route xoá, 1 công việc ĐÃ NGHIỆM THU XONG (bất biến "không xoá
// được") vẫn có thể bị xoá. Hàm dưới đây khoá + đọc lại ĐÚNG dòng gốc (UPDLOCK/HOLDLOCK, cùng khuôn
// withLockedWorkItemById()) rồi DELETE cả nhánh (gốc + toàn bộ con cháu) NGAY TRONG CÙNG 1 giao dịch —
// `computeIdsToDeleteFn(item)` (async, có thể throw HttpError nếu không hợp lệ) nhận item GỐC vừa đọc lại
// mới nhất để tự quyết định danh sách id cần xoá (bao gồm cả tra descendant/quyền — logic nghiệp vụ vẫn ở
// lib/recordActions.js deleteOperationWorkItem(), hàm này chỉ lo đúng phần khoá+xoá atomic).
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu toàn hệ thống trước go-live, 11/2026, mức Trung bình — TOCTOU hẹp còn
// SÓT LẠI từ đợt vá trên): bản vá trên chỉ khoá ĐÚNG dòng GỐC đang xoá — danh sách con cháu CÙNG NHÁNH
// (để deleteOperationWorkItem() kiểm "không công việc con nào đã nghiệm thu") trước đây vẫn do CALLER
// (routes/records.js) tự đọc qua getWorkItemsBySource() THƯỜNG (không khoá, không nằm trong `tx`). Nếu
// đúng giữa lúc đọc danh sách con cháu KHÔNG khoá đó và lúc câu DELETE cuối cùng chạy, 1 người KHÁC gọi
// "Nghiệm thu" cho 1 công việc CON trong CÙNG nhánh và COMMIT trước, deleteOperationWorkItem() vẫn kiểm
// trên snapshot CŨ (chưa thấy nghiệm thu) nên không chặn — câu DELETE cuối cùng xoá nhầm công việc VỪA
// nghiệm thu xong, vi phạm đúng bất biến "không xoá được công việc đã nghiệm thu". Nay đọc + khoá LUÔN
// toàn bộ work item CÙNG SourceType/SourceId (cả cây, không chỉ nhánh — đơn giản & rẻ hơn tính trước tập
// con cháu để khoá đúng tập con) NGAY TRONG `tx` TRƯỚC khi gọi computeIdsToDeleteFn(), truyền kèm tham
// số thứ 2 `allLockedItems` cho caller tự lọc đúng nhánh — không còn đọc gì KHÔNG khoá nữa trước DELETE.
async function withLockedWorkItemByIdForDelete(rootId, computeIdsToDeleteFn) {
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const readReq = new sql.Request(tx);
    const readResult = await readReq
      .input('id', sql.BigInt, rootId)
      .query('SELECT Payload FROM dbo.OperationWorkItems WITH (UPDLOCK, HOLDLOCK) WHERE Id = @id');
    if (readResult.recordset.length === 0) {
      throw new HttpError(404, 'Không tìm thấy công việc');
    }
    const item = toWorkItem(readResult.recordset[0]);
    const allReq = new sql.Request(tx);
    const allResult = await allReq
      .input('sourceType', sql.NVarChar(30), item.sourceType)
      .input('sourceId', sql.BigInt, item.sourceId)
      .query('SELECT Payload FROM dbo.OperationWorkItems WITH (UPDLOCK, HOLDLOCK) WHERE SourceType = @sourceType AND SourceId = @sourceId ORDER BY CreatedAt ASC, Id ASC');
    const allLockedItems = allResult.recordset.map(toWorkItem);
    const idsToDelete = await computeIdsToDeleteFn(item, allLockedItems);
    const list = Array.from(new Set((idsToDelete || []).map(Number).filter(Number.isFinite)));
    if (list.length) {
      const delReq = new sql.Request(tx);
      const params = list.map((id, i) => {
        const p = `id${i}`;
        delReq.input(p, sql.BigInt, id);
        return `@${p}`;
      });
      await delReq.query(`DELETE FROM dbo.OperationWorkItems WHERE Id IN (${params.join(',')})`);
    }
    await tx.commit();
    invalidateWorkItemsCache();
    return { item, idsDeleted: list };
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

// Xoá 1 work item — KHÔNG cascade ở đây (cascade cả cây con là quyết định nghiệp vụ, xử lý ở
// lib/recordActions.js deleteOperationWorkItem() nơi có đủ ngữ cảnh quyền/toàn bộ cây).
async function deleteWorkItemById(id) {
  const pool = await getPool();
  await pool.request().input('id', sql.BigInt, id).query('DELETE FROM dbo.OperationWorkItems WHERE Id = @id');
  invalidateWorkItemsCache();
}

// Xoá NHIỀU work item (1 nhánh cây gồm toàn bộ con cháu, hoặc cả cây khi cascade theo hồ sơ nguồn bị
// xoá) trong ĐÚNG 1 câu DELETE...WHERE Id IN (...) thay vì vòng lặp nhiều câu DELETE riêng lẻ — audit
// Đợt 5 Giai đoạn 3 phát hiện vòng lặp cũ không bọc transaction: nếu tiến trình crash/khởi động lại
// giữa vòng lặp, một số node bị xoá còn một số node con vẫn còn (ParentWorkItemId trỏ vào bản ghi vừa
// bị xoá) — cây bị đứt gãy vĩnh viễn. 1 câu SQL DUY NHẤT tự nó đã atomic (SQL Server áp dụng ngầm cho
// từng statement, không cần BEGIN/COMMIT tường minh) nên không còn trạng thái "xoá dở dang".
async function deleteWorkItemsByIds(ids) {
  const list = Array.from(new Set((ids || []).map(Number).filter(Number.isFinite)));
  if (!list.length) return;
  const pool = await getPool();
  const request = pool.request();
  const params = list.map((id, i) => {
    const p = `id${i}`;
    request.input(p, sql.BigInt, id);
    return `@${p}`;
  });
  await request.query(`DELETE FROM dbo.OperationWorkItems WHERE Id IN (${params.join(',')})`);
  invalidateWorkItemsCache();
}

// LỖI ĐÃ VÁ (re-audit lần 10, mức Cao — "operationWorkItems.assignedTo[]/acceptorUsername không
// cascade username (bảng riêng dbo.OperationWorkItems)"): bảng này nằm NGOÀI cơ chế
// renameFieldValueInCollection() (dbo.Records, dùng cho mọi collection JSON-blob thường) mà toàn bộ
// cascade username trong lib/catalogRename.js đang dựa vào — CÙNG tình trạng với dbo.Tasks (đã có cascade
// riêng cascadeUsernameChangesToTaskAssignedBy(), lib/taskStore.js) nhưng operationWorkItems chưa từng
// được vá tương tự. 2 field username quyết định quyền trên 1 work item: `assignedTo[]` (mảng username
// được phân công — isWorkItemAssignee() cấp quyền tự cập nhật tiến độ, xem
// updateOperationWorkItemProgress(), lib/recordActions.js) và `acceptorUsername` (1 username — cấp
// quyền "nghiệm thu"/accept, xem acceptOperationWorkItem(), lib/recordActions.js). Đổi tên đăng nhập ->
// 2 field này giữ giá trị CŨ -> người đó MẤT quyền tự cập nhật/nghiệm thu việc mình phụ trách; xoá vĩnh
// viễn rồi cấp LẠI đúng username cho nhân viên khác -> nhân viên MỚI THỪA KẾ quyền cập nhật/tự nghiệm
// thu công việc vận hành của người CŨ (không liên quan). CHỈ 2 field này nằm trong Payload JSON (KHÔNG
// phải cột SQL riêng — xem extractColumns() ở trên, chỉ trích status/parentWorkItemId/sourceType/
// sourceId ra cột), nên CHỈ cần ghi lại Payload, không cần UPDATE thêm cột nào khác. Đổi tên giữ
// nguyên vị trí trong assignedTo[]; xoá vĩnh viễn gỡ khỏi assignedTo[] + null hoá acceptorUsername
// (không suy đoán ai thay thế) — cùng khuôn mọi cascade field username khác trong hệ thống. Dùng
// UPDLOCK/HOLDLOCK + 1 transaction duy nhất, cùng khuôn cascadeUsernameChangesToTaskAssignedBy().
async function cascadeUsernameChangesToWorkItemAssignment(renamed, deletedUsernames) {
  if (!(renamed || []).length && !(deletedUsernames || []).length) return 0;
  const renameMap = new Map((renamed || []).map(r => [r.oldValue, r.newValue]));
  const deletedSet = new Set(deletedUsernames || []);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const readReq = new sql.Request(tx);
    const readResult = await readReq.query('SELECT Id, Payload FROM dbo.OperationWorkItems WITH (UPDLOCK, HOLDLOCK)');
    let changedCount = 0;
    for (const row of readResult.recordset) {
      const item = toWorkItem(row);
      let changed = false;
      let nextAssignedTo = item.assignedTo;
      if (Array.isArray(nextAssignedTo) && nextAssignedTo.length) {
        const mapped = nextAssignedTo
          .map(u => (renameMap.has(u) ? renameMap.get(u) : u))
          .filter(u => !deletedSet.has(u));
        if (mapped.length !== nextAssignedTo.length || mapped.some((u, i) => u !== nextAssignedTo[i])) {
          nextAssignedTo = mapped;
          changed = true;
        }
      }
      let nextAcceptor = item.acceptorUsername;
      if (nextAcceptor != null) {
        if (renameMap.has(nextAcceptor)) { nextAcceptor = renameMap.get(nextAcceptor); changed = true; }
        else if (deletedSet.has(nextAcceptor)) { nextAcceptor = null; changed = true; }
      }
      let nextDoers = item.doers;
      if (Array.isArray(nextDoers) && nextDoers.some(u => renameMap.has(u) || deletedSet.has(u))) {
        nextDoers = nextDoers.filter(u => !deletedSet.has(u)).map(u => (renameMap.has(u) ? renameMap.get(u) : u));
        changed = true;
      }
      if (!changed) continue;
      changedCount++;
      const updated = { ...item, assignedTo: nextAssignedTo, acceptorUsername: nextAcceptor, ...(nextDoers ? { doers: nextDoers } : {}) };
      const writeReq = new sql.Request(tx);
      writeReq.input('id', sql.BigInt, row.Id);
      writeReq.input('payload', sql.NVarChar(sql.MAX), JSON.stringify(updated));
      await writeReq.query('UPDATE dbo.OperationWorkItems SET Payload = @payload WHERE Id = @id');
    }
    await tx.commit();
    if (changedCount) invalidateWorkItemsCache();
    return changedCount;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  }
}

module.exports = {
  getWorkItemSource,
  getAllWorkItems, getAllWorkItemsCached, getWorkItemsBySource,
  insertWorkItem, withLockedWorkItemById, withLockedWorkItemByIdForDelete, deleteWorkItemById, deleteWorkItemsByIds, invalidateWorkItemsCache,
  cascadeUsernameChangesToWorkItemAssignment,
  // Export riêng cho seedDefaults.js gọi 1 LẦN lúc khởi động — in cảnh báo RÕ RÀNG ra console ngay khi
  // server bật lên (cùng khuôn cảnh báo DB_ENCRYPT/LOG_ENCRYPTION_KEY ở db.js) thay vì phải đợi 1 người
  // dùng thật bấm "Lưu Công Việc" rồi mới lộ ra qua toast lỗi.
  assertSourceIdColumnIsBigInt
};
