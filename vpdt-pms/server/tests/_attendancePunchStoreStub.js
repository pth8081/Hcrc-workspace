// Giả lập bảng dbo.AttendancePunches cho lib/attendancePunchStore.js THẬT: hiểu đúng các câu lệnh của file đó, chạy trên mảng trong bộ nhớ.
'use strict';
const path = require('path');
module.exports = function stubPunchTable() {
  const t = { rows: [], fail: null, queries: 0 };
  const eq = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();
  class Req {
    constructor() { this.p = {}; }
    input(n, type, v) { this.p[n] = v; return this; }
    async query(q) {
      t.queries++; if (t.fail) throw new Error(t.fail);
      const p = this.p, inRange = (r) => r.PunchAt >= p.from && r.PunchAt < p.to;
      if (q.startsWith('INSERT')) { for (let i = 0; `a${i}` in p; i++) if (!t.rows.some(r => r.PunchAt === p[`a${i}`] && eq(r.EmployeeCode, p[`e${i}`]) && eq(r.StoreCode, p[`s${i}`]))) t.rows.push({ PunchAt: p[`a${i}`], EmployeeCode: p[`e${i}`], StoreCode: p[`s${i}`], Status: p[`t${i}`] }); return {}; }
      if (q.startsWith('DELETE')) { for (let i = 0; `a${i}` in p; i++) t.rows = t.rows.filter(r => !(r.EmployeeCode === '' && r.PunchAt === p[`a${i}`] && eq(r.StoreCode, p[`s${i}`]))); return {}; }
      if (q.includes('MIN(PunchAt)')) { const d = t.rows.map(r => r.PunchAt.slice(0, 10)).sort(); return { recordset: [{ FirstDay: d[0] || null, LastDay: d.at(-1) || null }] }; }
      if (q.includes('SELECT DISTINCT')) return { recordset: [...new Map(t.rows.filter(inRange).map(r => [`${r.EmployeeCode}|${r.StoreCode}`, r])).values()] };
      if (!q.includes('OFFSET')) return { recordset: t.rows.filter(inRange).map(r => ({ ...r })) };
      const cond = /WHERE ([\s\S]*?) ORDER BY/.exec(q.slice(q.lastIndexOf('SELECT CONVERT')))[1].replace(/PunchAt >= .*?@to, 120\)/, 'R');
      const js = cond.replace(/(EmployeeCode|StoreCode) IN \(([^)]*)\)/g, (m, c, l) => `[${l.replace(/@(\w+)/g, 'p.$1')}].some(x=>eq(x,r.${c}))`).replace(/1 = 0/g, 'false').replace(/ AND /g, '&&').replace(/ OR /g, '||').replace(/\bR\b/, 'inRange(r)');
      const list = t.rows.filter(new Function('p', 'eq', 'inRange', `return r=>${js}`)(p, eq, inRange)).sort((a, b) => b.PunchAt.localeCompare(a.PunchAt) || a.EmployeeCode.localeCompare(b.EmployeeCode) || a.StoreCode.localeCompare(b.StoreCode));
      const page = list.slice(p.offset, p.offset + p.limit);
      return q.includes('COUNT(*)') ? { recordsets: [[{ N: list.length }], page] } : { recordset: page };
    }
  }
  const db = require('../db'), real = db.getPool;
  db.getPool = async () => ({ request: () => new Req() });
  const full = require.resolve(path.join(__dirname, '../lib/attendancePunchStore'));
  delete require.cache[full];
  require(full); // giữ getPool giả
  db.getPool = real;
  return t;
};
