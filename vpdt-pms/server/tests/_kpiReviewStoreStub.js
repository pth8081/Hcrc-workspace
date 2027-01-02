// Giả lập dbo.KpiReviews và dbo.KpiEvents cho lib/kpiReviewStore.js: dữ liệu trong bộ nhớ, ghi tuần tự theo phiếu, trùng người + tháng thì báo 409.
'use strict';
const path = require('path');
const clone = (x) => JSON.parse(JSON.stringify(x));
module.exports = function stubKpiStore() {
  require('./_kpiSummaryStoreStub')(); // sửa phiếu đã hoàn tất có hỏi bảng tổng hợp (v33.97)
  const { HttpError } = require('../lib/httpErrors'), t = { reviews: [], events: [], id: 100 }; let chain = Promise.resolve();
  const lock = (fn) => { const run = chain.then(fn); chain = run.catch(() => {}); return run; };
  const has = (codes, r) => !codes || [...codes].map(String).includes(r.employeeCode);
  const exports = {
    queryReviews: async ({ from, to = from, employeeCodes }) => clone(t.reviews.filter(r => r.month >= from && r.month <= to && has(employeeCodes, r))),
    queryStatuses: async ({ from, to }) => t.reviews.filter(r => r.month >= from && r.month <= to).map(r => ({ employeeCode: r.employeeCode, month: r.month, status: r.status })),
    queryUnits: async (month) => new Map(t.reviews.filter(r => r.month === month && r.status !== 'DRAFT' && r.unit).map(r => [r.employeeCode, clone(r.unit)])),
    renameUnits: async (field, from, to) => { t.reviews.forEach(r => { if (r.unit?.[field] === from) r.unit[field] = to; }); },
    renameStores: async (from, to) => { const { renameStoreIn } = real; t.reviews = t.reviews.map(r => clone(renameStoreIn(r, from, to))); t.events.forEach(e => { if (e.store === from) e.store = to; }); },
    getReview: async (id) => clone(t.reviews.find(r => r.id === id) || null),
    insertReview: (r) => lock(async () => { if (t.reviews.some(x => x.employeeCode === r.employeeCode && x.month === r.month)) throw new HttpError(409, 'trùng'); r.id = ++t.id; t.reviews.push(clone(r)); return r; }),
    updateReview: (id, fn) => lock(async () => { if (t.fail) throw new Error('mất kết nối (giả lập)'); const i = t.reviews.findIndex(r => r.id === id); if (i < 0) throw new HttpError(404, 'không có'); t.reviews[i] = clone(await fn(clone(t.reviews[i]))); return clone(t.reviews[i]); }),
    renameReviewEmployee: async (a, b) => { [...t.reviews, ...t.events].filter(r => r.employeeCode === a).forEach(r => { r.employeeCode = b; }); return 0; },
    queryEvents: async ({ from, to, employeeCodes }) => clone(t.events.filter(e => e.date >= from && e.date <= to && has(employeeCodes, e)).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)),
    getEvent: async (id) => clone(t.events.find(e => e.id === id) || null),
    insertEvent: async (e) => { e.id = ++t.id; t.events.push(clone(e)); return e; },
    updateEvent: (id, fn) => lock(async () => { const i = t.events.findIndex(e => e.id === id); if (i < 0) throw new HttpError(404, 'không có'); t.events[i] = clone(fn(clone(t.events[i]))); return clone(t.events[i]); }),
    deleteEvent: async (id) => { const n = t.events.length; t.events = t.events.filter(e => e.id !== id); return t.events.length < n; }
  };
  const full = require.resolve(path.join(__dirname, '../lib/kpiReviewStore.js')), real = require(full); require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
  return t;
};
