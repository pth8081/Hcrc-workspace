// lib/dsmartPriceEntryStore.js — v33.41: đọc/ghi bảng theo dõi giá bán buôn (DsmartWholesalePriceEntries, hàng chục
// nghìn dòng, hơn trăm MB) mà không đọc cả bảng trong một câu lệnh.
//
// Vì sao: 29/12/2026 giá đã vào DSmart Trung Tâm nhưng bước lưu theo dõi quá 15 giây nên cả lượt up báo lỗi. Bảng này
// bị đọc nguyên khối ở nhiều nơi (mở màn, sang trang, gõ ô lọc, xem trước file, job 10 phút), CSDL và tiến trình
// Node cùng nghẽn theo. Đọc nhiều dòng thì đi từng lô theo khoá chính; ghi sau khi DSmart đã nhận thì tự thử lại.
'use strict';

const recordStore = require('./recordStore');

const COLLECTION = 'dsmartWholesalePriceEntries';
const BATCH = 1000;
const RETRY_DELAYS_MS = [2000, 5000, 15000];

// Gọi onItem cho từng bản ghi. Mỗi lô là một câu lệnh ngắn, giữa các lô các yêu cầu khác vẫn chạy được.
async function scanEntries(where, onItem) {
  let afterId = 0;
  for (;;) {
    const { items, lastId } = await recordStore.queryDedicatedRecords(COLLECTION, { where, afterId, limit: BATCH });
    items.forEach(onItem);
    if (items.length < BATCH) return;
    afterId = lastId || items[items.length - 1].id;
  }
}

async function getEntry(id) {
  return (await recordStore.queryDedicatedRecords(COLLECTION, { where: { Id: id }, unordered: true })).items[0] || null;
}

async function findPairEntries(custId, skuId, status) {
  return (await recordStore.queryDedicatedRecords(COLLECTION, { where: { CustId: custId, SkuId: skuId, ...(status ? { Status: status } : {}) }, unordered: true })).items;
}

// CSDL bận nhất thời: quá giờ câu lệnh, chờ khoá quá lâu, bị chọn làm nạn nhân deadlock, hết kết nối rảnh.
function isTransientDbError(err) {
  const number = err?.number ?? err?.originalError?.info?.number;
  return err?.code === 'ETIMEOUT' || [1205, 1222].includes(number) || /operation timed out|Request failed to complete in/i.test(err?.message || '');
}

// Bước lưu SAU KHI DSmart đã nhận giá: thử lại khi CSDL bận. fn phải chạy lại được nhiều lần.
async function trackWithRetry(label, fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn(i);
    } catch (err) {
      if (!isTransientDbError(err) || i >= RETRY_DELAYS_MS.length) {
        console.error(`⛔ Giá bán buôn: ${label} thất bại sau ${i + 1} lần —`, err.message);
        throw err;
      }
      console.error(`⚠️ Giá bán buôn: ${label} chưa được (lần ${i + 1}), thử lại sau ${RETRY_DELAYS_MS[i] / 1000} giây —`, err.message);
      await new Promise(r => setTimeout(r, RETRY_DELAYS_MS[i]));
    }
  }
}

// Lần trước quá giờ có thể đã ghi xong ở CSDL: thử lại thì xem đã có chưa, tránh ghi thành hai dòng.
function saveNewEntry(entry) {
  return trackWithRetry(`lưu theo dõi ${entry.custId}/${entry.skuId}`, async (attempt) => {
    if (attempt) {
      const saved = await getEntry(entry.id);
      if (saved && saved.custId === entry.custId && saved.skuId === entry.skuId) return saved;
    }
    return recordStore.createForCollection(COLLECTION, () => entry, { skipExisting: true });
  });
}

// CSPRICE chỉ giữ một dòng cho mỗi cặp khách và hàng: có giá mới thì MỌI dòng đang hiệu lực cũ chuyển Đã xoá. Luôn gọi, kể cả
// khi DSmart báo không ghi đè: dòng cũ có thể đã xoá ở DSmart mà chưa ghi được ở đây, để sót thì job tự xoá sẽ xoá nhầm giá mới.
function markOverwritten(custId, skuId, { actor, at, note }) {
  return trackWithRetry(`đánh dấu giá cũ ${custId}/${skuId}`, async () => {
    for (const stale of await findPairEntries(custId, skuId, 'ACTIVE')) {
      await recordStore.withLockedRecordForCollection(COLLECTION, stale.id, (item) => (item.status !== 'ACTIVE' ? item : {
        ...item, status: 'DELETED', deletedBy: actor, deletedAt: at,
        history: [...(item.history || []), {
          action: 'DELETE', mode: 'AUTO_OVERWRITTEN', actor, at,
          oldPrice: item.price, oldFrDate: item.frDate, oldToDate: item.toDate, note
        }]
      }));
    }
  });
}

module.exports = { scanEntries, getEntry, findPairEntries, trackWithRetry, saveNewEntry, markOverwritten, isTransientDbError, RETRY_DELAYS_MS, BATCH };
