// Giả lập lib/overtimeStore.js trên mảng trong bộ nhớ (cùng quy tắc lọc). fail: Error để thử lỗi CSDL.
'use strict';
const path = require('path');
const full = require.resolve(path.join(__dirname, '../lib/overtimeStore'));
module.exports = function stubOvertimeStore(rows = []) {
  const clone = (x) => JSON.parse(JSON.stringify(x)), t = { rows, missing: false }; let seq = 7000;
  const { HttpError } = require('../lib/httpErrors');
  const check = (allow) => { if (t.missing && !allow) throw new HttpError(503, 'Chức năng Làm Thêm chưa sẵn sàng: Quản Trị cần chạy sql/schema.sql của bản này'); };
  const exports = {
    queryOvertime: async ({ from, to, employeeCodes, statuses, settlement, payMonth, allowMissing } = {}) => {
      if (!from && !employeeCodes && !statuses && !payMonth) throw new Error('queryOvertime(): phải có ít nhất một điều kiện');
      check(allowMissing); if (t.missing) return [];
      return t.rows.filter(r => (!from || r.workDate >= from) && (!to || r.workDate <= to) && (!employeeCodes || employeeCodes.includes(r.employeeCode)) && (!statuses || statuses.includes(r.status)) && (!settlement || r.settlement === settlement || (r.settlement === 'SPLIT' && ['PAY', 'COMP'].includes(settlement))) && (!payMonth || r.payMonth === payMonth)).map(clone).sort((a, b) => b.workDate.localeCompare(a.workDate) || b.id - a.id);
    },
    getOvertime: async (id) => { check(); const r = t.rows.find(x => x.id === id); return r ? clone(r) : null; },
    insertOvertime: async (r) => { check(); r.id = ++seq; t.rows.push(clone(r)); return r; },
    updateOvertime: async (id, fn) => { check(); const i = t.rows.findIndex(x => x.id === id); if (i < 0) throw new HttpError(404, 'Không tìm thấy đơn làm thêm'); t.beforeUpdate?.(t.rows[i]); const next = clone(await fn(clone(t.rows[i]))); next.id = id; t.rows[i] = next; return clone(next); },
    renameOvertimeEmployee: async (a, b) => { t.rows.filter(r => r.employeeCode === a).forEach(r => { r.employeeCode = b; }); }
  };
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
  return t;
};
