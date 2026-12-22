// jobs/uniformSlipCodeBackfill.js — chạy 1 lần lúc khởi động: điền mã cho phiếu đồng phục cũ chưa có mã.
const { getAllForCollection, getTrashItems, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const { getAppDataValue } = require('../lib/appData');
const { fillMissingSlipCodes } = require('../lib/uniformSlip');

const saveCode = (collection, id, code) => withLockedRecordForCollection(collection, id, (item) => { item.code = item.code || code; return item; });

// Mã của phiếu đang nằm trong Thùng Rác: không cấp lại, để phiếu giấy không trùng mã và còn khôi phục được.
async function getTrashedSlipCodes() {
  const items = [...await getTrashItems('uniformIssuances'), ...await getTrashItems('uniformStockAdjustments')];
  return items.map(t => t.item?.code).filter(Boolean);
}

async function backfillUniformSlipCodes() {
  try {
    const all = [...await getAllForCollection('uniformIssuances'), ...await getAllForCollection('uniformStockAdjustments')];
    const depts = [...new Set(all.filter(x => !x.code && x.dept).map(x => x.dept))];
    let count = 0;
    for (const dept of depts) {
      try {
        count += await withAppLock(`uniform_store:${dept}`, async () => fillMissingSlipCodes({
          dept, saveCode,
          issuances: await getAllForCollection('uniformIssuances'),
          adjustments: await getAllForCollection('uniformStockAdjustments'),
          trashedCodes: await getTrashedSlipCodes(), // đọc SAU 2 danh sách trên để không sót phiếu vừa bị xoá
          storeExternalCodes: await getAppDataValue('storeExternalCodes'),
          employeeProfiles: await getAppDataValue('employeeProfiles')
        }));
      } catch (err) {
        console.error(`⛔ uniformSlipCodeBackfill: "${dept}" lỗi:`, err.message);
      }
    }
    if (count) console.log(`✅ uniformSlipCodeBackfill: đã điền mã cho ${count} phiếu đồng phục cũ.`);
    return count;
  } catch (err) {
    console.error('⛔ uniformSlipCodeBackfill lỗi:', err.message);
    return 0;
  }
}
module.exports = { backfillUniformSlipCodes, saveUniformSlipCode: saveCode, getTrashedSlipCodes };
