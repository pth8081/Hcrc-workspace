// Giả lập dbo.RecruitItems cho lib/recruitStore.js: dữ liệu trong bộ nhớ; tx chạy tuần tự, lỗi thì trả lại nguyên trạng như giao dịch thật.
'use strict';
const path = require('path'), clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
module.exports = function stubRecruitStore() {
  const { HttpError } = require('../lib/httpErrors'), db = { rows: [], id: 1000, down: false }, { AsyncLocalStorage } = require('async_hooks'), inTx = new AsyncLocalStorage(); let chain = Promise.resolve();
  const st = (r) => r.data.stop || r.data.status || '', phone = (r) => (/^\d{10}$/.test(r.data.phone || '') ? r.data.phone : null), up = () => { if (inTx.getStore()) { db.nested = (db.nested || 0) + 1; throw new Error('đọc ngoài giao dịch khi đang ở trong tx: xin thêm kết nối, dễ nghẽn pool'); } if (db.down) throw new HttpError(503, 'chưa chạy schema.sql'); };
  const find = (k, f) => db.rows.filter(r => r.kind === k && f(r)).sort((a, b) => b.at - a.at || b.data.id - a.data.id).map(r => clone(r.data));
  const api = {
    get: async (k, id) => find(k, r => r.data.id === id)[0] || null, getByCode: async (k, c) => find(k, r => r.data.code === String(c))[0] || null, byRef: async (k, ref) => find(k, r => r.data.ref === ref).reverse(), byPhone: async (k, p) => find(k, r => phone(r) === p).reverse(),
    put: async (k, d) => { const r = db.rows.find(x => x.kind === k && x.data.id === d.id); if (!r) throw new Error('put: không có dòng'); r.data = clone(d); return d; },
    insert: async (k, d) => { if (db.failInsert?.(k, d)) throw new Error('lỗi ghi giả lập'); if (db.rows.some(r => r.kind === k && r.data.code === d.code)) throw new Error(`trùng mã ${k} ${d.code}`); d.id = ++db.id; db.rows.push({ kind: k, at: Date.now(), data: clone(d) }); return d; },
    nextNo: async (p) => { const c = await api.getByCode('counter', p); if (c) { c.n++; await api.put('counter', c); return c.n; } await api.insert('counter', { code: p, n: 1 }); return 1; }
  };
  const exports = {
    list: async (k, { from, to, status, ref, phone: p, limit = 5000, oldest = false } = {}) => { up(); const l = find(k, r => (!from || r.at >= +new Date(from)) && (!to || r.at < +new Date(to)) && (!status || status.includes(st(r))) && (!ref || r.data.ref === ref) && (!p || phone(r) === p)); return (oldest ? l.reverse() : l).slice(0, limit); },
    count: async (k, s) => { up(); return find(k, r => st(r) === s).length; },
    getByCode: async (k, c) => { up(); return api.getByCode(k, c); }, getById: async (k, id) => { up(); return api.get(k, id); },
    countByForm: async () => { up(); const m = new Map(); find('application', () => true).forEach(a => m.set(a.ref, (m.get(a.ref) || 0) + 1)); return m; },
    tx: (work) => { const run = chain.then(async () => { up(); const back = clone(db.rows); try { const out = await inTx.run(true, () => work(api)); if (db.failTx && --db.failTx === 0) throw new Error('lỗi giao dịch giả lập'); return out; } catch (err) { db.rows = back; throw err; } }); chain = run.catch(() => {}); return run; }
  };
  const full = require.resolve(path.join(__dirname, '../lib/recruitStore.js')); require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
  db.all = (k) => find(k, () => true); return db;
};
