// jobs/uniformSlipCodeBackfill.js — chạy 1 lần lúc khởi động: điền mã cho phiếu đồng phục cũ chưa có mã.
const { getAllForCollection, withLockedRecordForCollection, withAppLock } = require('../lib/recordStore');
const { getAppDataValue } = require('../lib/appData');
const { fillMissingSlipCodes } = require('../lib/uniformSlip');

const saveCode = (collection, id, code) => withLockedRecordForCollection(collection, id, (item) => { item.code = item.code || code; return item; });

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
module.exports = { backfillUniformSlipCodes, saveUniformSlipCode: saveCode };
