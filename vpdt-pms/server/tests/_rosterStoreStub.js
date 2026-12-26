// Giả lập lib/rosterStore.js trên nền recordStore đã stub sẵn của từng file test (gọi SAU khi stub lib/recordStore).
'use strict';
const path = require('path');
const full = require.resolve(path.join(__dirname, '../lib/rosterStore'));
module.exports = function stubRosterStore({ insert } = {}) {
  const all = async () => {
    const { getAllForCollection, getAllForCollectionCached } = require('../lib/recordStore');
    return (await (getAllForCollection || getAllForCollectionCached || (() => []))('shiftRoster')) || [];
  };
  const exports = {
    queryRoster: async ({ from, to, employeeCodes, storeCode, ids } = {}) => {
      if (!from && !storeCode && !employeeCodes && !ids) throw new Error('queryRoster(): phải có ít nhất một điều kiện');
      return (await all()).filter(r => (!from || r.workDate >= from) && (!to || r.workDate <= to) && (!storeCode || r.storeCode === storeCode)
        && ((!employeeCodes && !ids) || (employeeCodes || []).includes(r.employeeCode) || (ids || []).includes(r.id))).map(r => JSON.parse(JSON.stringify(r)));
    },
    countRosterByTemplate: async (ids) => { const list = await all(); return ids.map(id => ({ shiftTemplateId: id, count: list.filter(r => r.shiftTemplateId === id && r.status !== 'CANCELLED').length })); },
    insertRosterBatch: async (records) => (insert ? insert(records) : records), rememberRosterFile: async () => {},
    getRosterWithFiles: async () => (await all()).filter(r => JSON.stringify(r).includes('/uploads/'))
  };
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
  return exports;
};
