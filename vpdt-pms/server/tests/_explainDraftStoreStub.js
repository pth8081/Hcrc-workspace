// Giả lập lib/explainDraftStore.js trên Map trong bộ nhớ. missing: chưa chạy schema.sql.
'use strict';
const path = require('path'), full = require.resolve(path.join(__dirname, '../lib/explainDraftStore'));
module.exports = function stubExplainDraftStore() {
  const { HttpError } = require('../lib/httpErrors'), t = { map: new Map(), missing: false }, key = (c, d) => `${c}|${d}`, copy = (x) => JSON.parse(JSON.stringify(x));
  const pick = (x) => Object.fromEntries(['type', 'leaveTypeId', 'reason', 'timeIn', 'timeOut', 'timeIn2', 'timeOut2', 'startTime', 'endTime', 'startTime2', 'endTime2', 'half'].filter(k => x?.[k]).map(k => [k, String(x[k])]));
  const exports = {
    pick,
    listDrafts: async ({ employeeCode, from, to }) => (t.missing ? [] : [...t.map].map(([k, draft]) => ({ employeeCode: k.split('|')[0], workDate: k.split('|')[1], draft: copy(draft) })).filter(x => (!employeeCode || x.employeeCode === employeeCode) && x.workDate >= from && x.workDate <= to).sort((a, b) => a.workDate.localeCompare(b.workDate))),
    saveDraft: async (c, d, body, flags = []) => { if (t.missing) throw new HttpError(503, 'Chưa lưu được giải trình: Quản Trị cần chạy sql/schema.sql của bản này'); const draft = { ...pick(body), flags }; t.map.set(key(c, d), draft); return copy(draft); },
    deleteDraft: async (c, d, only) => { if (t.failDelete) throw new Error('mất kết nối'); if (!only || JSON.stringify(t.map.get(key(c, d))) === JSON.stringify(only)) t.map.delete(key(c, d)); },
    purgeDrafts: async (before) => { for (const k of [...t.map.keys()]) if (k.split('|')[1] < before) t.map.delete(k); },
    renameDraftEmployee: async (a, b) => { for (const [k, v] of [...t.map]) if (k.startsWith(`${a}|`)) { t.map.delete(k); t.map.set(k.replace(a, b), v); } }
  };
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
  return t;
};
