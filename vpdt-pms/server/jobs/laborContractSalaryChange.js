// jobs/laborContractSalaryChange.js — v33.16: phụ lục đổi lương cơ bản đã tới tháng hiệu lực thì đổi lương trên hợp đồng và nhắc Nhân Sự. Mỗi giờ một lần, chạy lại không đổi hai lần.
// Bảng lương không phụ thuộc job này: lib/payroll.js tự lấy đúng mức theo ngày hiệu lực.
const { getAllForCollection, withLockedRecordForCollection } = require('../lib/recordStore');
const { getAppDataValue } = require('../lib/appData');
const { applyDueSalaryChanges } = require('../lib/laborContract');
const { onApplied } = require('../lib/salaryChangeNotice');

let running = false;
async function runSalaryChanges() {
  if (running) return 0;
  running = true; let n = 0;
  try {
    const due = (await getAllForCollection('laborContracts')).filter(c => c.status === 'ACTIVE' && applyDueSalaryChanges(JSON.parse(JSON.stringify(c))).length);
    for (const { id, code } of due) {
      try {
        let applied = [];
        const contract = await withLockedRecordForCollection('laborContracts', id, (cur) => { if (cur.status === 'ACTIVE') applied = applyDueSalaryChanges(cur); return cur; });
        for (const change of applied) { n++; await onApplied(contract, change, await getAppDataValue('users')); }
      } catch (err) { console.error(`⛔ Phụ lục đổi lương ${code || id}:`, err.message); }
    }
    if (n) console.log(`✅ jobs/laborContractSalaryChange: đổi lương cơ bản ${n} hợp đồng.`);
  } catch (err) { console.error('⛔ jobs/laborContractSalaryChange:', err.message); } finally { running = false; }
  return n;
}
module.exports = { runSalaryChanges };
