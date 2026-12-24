// lib/dsmartPriceApplyRowProcessor.js — LÕI xử lý ĐÚNG 1 dòng giá bán buôn khi "Thêm Giá Mới" (12/2026,
// tách khỏi routes/dsmartWholesalePrice.js::POST /apply để TÁI DÙNG nguyên vẹn cho cả đường ĐỒNG BỘ cũ
// (route /apply, dùng cho "Dùng Lại" 1 dòng) LẪN đường HÀNG ĐỢI NỀN mới (routes/dsmartWholesalePrice.js::
// runApplyQueueDrainLoop(), dùng cho "Thêm Giá Mới" hàng loạt — xem chú thích đầy đủ tại đó và tại
// sql/schema.sql ngay trên CREATE TABLE dbo.DsmartPriceApplyQueue) — CHỈ 1 bản logic DUY NHẤT, không viết
// lại 2 lần cho 2 đường gọi khác nhau (tránh lệch hành vi như các lỗi Lần 1-7 ở lib/dsmartSqlClient.js).
//
// KHÔNG phụ thuộc `req` — nhận `actorUsername` (chuỗi) thay vì `req.freshUser.username`, để gọi được từ
// cả route (có req) lẫn vòng lặp xử lý nền (không có req, job chạy độc lập mọi HTTP request).
const { createForCollection, withLockedRecordForCollection, withAppLock, queryDedicatedRecords } = require('./recordStore');
const { insertWholesalePrice, DsmartConfigError } = require('./dsmartSqlClient');

// processDsmartPriceApplyRow({...}) -> result object y hệt `results[i]` cũ ở POST /apply (xem chú thích
// đầy đủ tại route đó trước khi tách — giữ NGUYÊN VẸN từng bước, KHÔNG đổi hành vi/thông báo lỗi nào).
async function processDsmartPriceApplyRow({ r, schedule, targetStoreIds, today, dupCountByKey, preValidatedCustIds, actorUsername, sourceFileName, sourceAction }) {
  const custId = String(r.custId || '').trim();
  const skuId = String(r.skuId || '').trim();
  const price = Number(r.price);
  const frDate = String(r.frDate || '');
  const toDate = String(r.toDate || '');
  if (!custId || !skuId || custId.length > 50 || skuId.length > 50 || !Number.isFinite(price) || price < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(frDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || frDate > toDate) {
    // price/frDate/toDate (12/2026, "📥 Xuất File Lỗi") vẫn giữ nguyên giá trị THÔ đã nhận (dù không hợp
    // lệ) — để file xuất lại đúng nguyên dữ liệu người dùng đã nhập, họ tự sửa đúng chỗ sai rồi up lại,
    // không phải gõ tay lại từ đầu.
    return { custId, skuId, price, frDate, toDate, success: false, error: 'Dữ liệu dòng không hợp lệ (đã kiểm tra lại server-side)' };
  }
  if (dupCountByKey.get(`${custId}|${skuId}`) > 1) {
    return { custId, skuId, price, frDate, toDate, success: false, error: 'Trùng Mã Khách B2B + Mã sản phẩm với 1 dòng khác trong cùng lượt ghi — sửa lại file/dữ liệu và thử lại' };
  }
  if (schedule && frDate > today) {
    try {
      const entryId = await withAppLock(`dsmartWholesalePrice:${custId}:${skuId}`, async () => {
        const now = new Date().toISOString();
        const entry = {
          id: Date.now() + Math.floor(Math.random() * 1000),
          dsmartKey: null, custId, skuId, price, frDate, toDate, status: 'SCHEDULED', targetStoreIds,
          createdBy: actorUsername, createdAt: now, sourceFileName,
          history: [{ action: 'SCHEDULE', mode: sourceAction, actor: actorUsername, at: now, price, frDate, toDate, sourceFileName }]
        };
        await createForCollection('dsmartWholesalePriceEntries', () => entry, { skipExisting: true });
        return entry.id;
      });
      return { custId, skuId, success: true, entryId, scheduled: true };
    } catch (err) {
      return { custId, skuId, price, frDate, toDate, success: false, error: err.message || 'Lỗi không xác định' };
    }
  }
  let writtenToDsmart = false;
  try {
    // Khoá theo đúng cặp (CUST_ID, SKU_ID) — xem chú thích đầy đủ tại bản gốc (routes/dsmartWholesalePrice.js
    // trước khi tách) — tránh race giữa 2 lượt ghi đồng thời cùng chạm 1 cặp.
    const { entryId, overwritten, storeResults, storeFanOutError } = await withAppLock(`dsmartWholesalePrice:${custId}:${skuId}`, async () => {
      const { wasOverwrite, storeResults, storeFanOutError, ...dsmartKey } = await insertWholesalePrice({ custId, skuId, price, frDate, toDate }, targetStoreIds, preValidatedCustIds);
      writtenToDsmart = true;
      const now = new Date().toISOString();
      // Trùng khoá chính CSPRICE (CUST_ID, SKU_ID) -> insertWholesalePrice() đã TỰ GHI ĐÈ dòng cũ trên
      // DSmart thay vì báo lỗi (xem Lần 5, lib/dsmartSqlClient.js). Đánh dấu DELETED MỌI entry mirror
      // ACTIVE cũ cho đúng cặp này.
      if (wasOverwrite) {
        const { items: staleList } = await queryDedicatedRecords('dsmartWholesalePriceEntries', {
          where: { CustId: custId, SkuId: skuId, Status: 'ACTIVE' }
        });
        for (const stale of staleList) {
          await withLockedRecordForCollection('dsmartWholesalePriceEntries', stale.id, async (item) => {
            if (item.status !== 'ACTIVE') return item;
            return {
              ...item, status: 'DELETED', deletedBy: actorUsername, deletedAt: now,
              history: [...(item.history || []), {
                action: 'DELETE', mode: 'AUTO_OVERWRITTEN', actor: actorUsername, at: now,
                oldPrice: item.price, oldFrDate: item.frDate, oldToDate: item.toDate,
                note: 'Bị ghi đè tự động bởi 1 lượt "Thêm Giá Mới" khác cho cùng Mã Khách B2B/Mã Sản Phẩm (CSPRICE chỉ cho phép 1 dòng/cặp)'
              }]
            };
          });
        }
      }
      const entry = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        dsmartKey, custId, skuId, price, frDate, toDate, status: 'ACTIVE', targetStoreIds,
        createdBy: actorUsername, createdAt: now, sourceFileName,
        history: [{ action: wasOverwrite ? 'INSERT_OVERWRITE' : 'INSERT', mode: sourceAction, actor: actorUsername, at: now, price, frDate, toDate, sourceFileName, storeResults }]
      };
      await createForCollection('dsmartWholesalePriceEntries', () => entry, { skipExisting: true });
      return { entryId: entry.id, overwritten: wasOverwrite, storeResults, storeFanOutError };
    });
    return { custId, skuId, success: true, entryId, overwritten, price, frDate, toDate, storeResults, storeFanOutError };
  } catch (err) {
    // Lỗi kết nối/cấu hình (DsmartConfigError) sẽ LẶP LẠI y hệt cho mọi dòng còn lại — caller (route /apply
    // hay runApplyQueueDrainLoop()) tự quyết định có dừng sớm hay không dựa vào `err instanceof
    // DsmartConfigError` trên exception — hàm này CHỈ trả result, không tự quyết định dừng vòng lặp.
    return { custId, skuId, price, frDate, toDate, success: false, error: (writtenToDsmart ? 'Giá ĐÃ ghi vào DSmart Trung Tâm nhưng ứng dụng chưa lưu được để theo dõi, có thể còn siêu thị chưa nhận. Vui lòng up lại dòng này. Chi tiết: ' : '') + (err.message || 'Lỗi không xác định'), isConfigError: err instanceof DsmartConfigError };
  }
}

module.exports = { processDsmartPriceApplyRow };
