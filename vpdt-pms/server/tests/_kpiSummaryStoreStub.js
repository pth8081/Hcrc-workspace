// Giả lập dbo.KpiSummaries cho lib/kpiSummaryStore.js: trong bộ nhớ, trùng tháng + đơn vị thì báo 409.
'use strict';
const path = require('path'), clone = (x) => JSON.parse(JSON.stringify(x));
module.exports = function stubSummaryStore() {
  const { HttpError } = require('../lib/httpErrors'), t = { rows: [], id: 500, ready: true }; let chain = Promise.resolve(); const lock = (fn) => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };
  const exports = { heldIn: (rows) => real.heldIn(rows),
    query: async (month) => { if (!t.ready) throw new HttpError(503, 'chưa có bảng'); return clone(t.rows.filter(x => x.month === month)); },
    statuses: async (month) => (t.ready ? t.rows.filter(x => x.month === month).map(x => ({ block: x.block, dept: x.dept, status: x.status })) : null),
    holding: async (month, code) => clone(t.rows.find(x => x.month === month && ['OPEN', 'SIGN', 'DONE'].includes(x.status) && x.rows.some(r => r.code === code)) || null),
    held: async ({ from, to = from }) => real.heldIn(clone(t.rows.filter(x => x.month >= from && x.month <= to))),
    get: async (id) => clone(t.rows.find(x => x.id === id) || null),
    insert: (x) => lock(async () => { if (t.rows.some(r => r.month === x.month && r.block === x.block && r.dept === x.dept)) throw new HttpError(409, 'trùng'); x.id = ++t.id; t.rows.push(clone(x)); return x; }),
    update: (id, fn) => lock(async () => { const i = t.rows.findIndex(x => x.id === id); if (i < 0) throw new HttpError(404, 'không có'); const next = await fn(clone(t.rows[i])); if (next) t.rows[i] = clone({ ...next, id }); else t.rows.splice(i, 1); return next; }),
    queryOpen: async () => clone(t.ready ? t.rows.filter(x => x.status === 'OPEN') : []),
    renameEmployee: async (a, b) => { t.rows = t.rows.map(x => real.renameIn(x, a, b)); },
    renameDept: async (from, to) => { t.rows.forEach(x => { if (x.dept === from) x.dept = to; }); }
  };
  const full = require.resolve(path.join(__dirname, '../lib/kpiSummaryStore.js')); delete require.cache[full]; const real = require(full); require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
  return t;
};
