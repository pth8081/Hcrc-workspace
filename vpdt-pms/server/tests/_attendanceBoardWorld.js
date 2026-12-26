// Dựng "thế giới" giả cho Bảng Công (v32.94): dữ liệu trong bộ nhớ + route/job THẬT. Dùng chung cho test máy chủ và test giao diện.
'use strict';
const path = require('path');
const http = require('http');
const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
function stub(rel, exports) {
  const full = require.resolve(path.join(__dirname, '..', rel));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports, children: [], paths: [] };
}
module.exports = function createWorld({ appData, collections }) {
  const { HttpError } = require('../lib/httpErrors');
  const w = { appData, collections, punches: [], calls: [], sourceError: null, writes: 0, user: null, logs: [] };
  const chains = {};
  stub('lib/appData', {
    getAppDataValue: async (k) => (k in appData ? clone(appData[k]) : null), getAppDataValueCached: async (k) => clone(appData[k] ?? null),
    setAppDataValueIfMissing: async (k, v) => { if (!(k in appData)) appData[k] = clone(v); },
    withLockedAppDataValue: (k, fn) => { // tuần tự từng khoá như CSDL thật
      const run = (chains[k] || Promise.resolve()).then(async () => { appData[k] = clone(await fn(clone(appData[k]))); return appData[k]; });
      chains[k] = run.catch(() => {}); return run;
    }
  });
  const list = (c) => (collections[c] ||= []);
  stub('lib/recordStore', {
    getAllForCollection: async (c) => clone(list(c)), withAppLock: async (k, fn) => { (w.locks ||= []).push(...[].concat(k)); return fn(); },
    createForCollection: async (c, fn) => {
      const rec = clone(await fn([]));
      if (w.failWrite?.(rec)) throw new Error('lỗi ghi giả lập');
      if (list(c).some(r => r.employeeCode === rec.employeeCode && r.workDate === rec.workDate)) throw new HttpError(409, 'trùng');
      list(c).push(rec); w.writes++; w.afterWrite?.(w.writes); return rec;
    },
    withLockedRecordForCollection: async (c, id, fn) => { const i = list(c).findIndex(r => r.id === id); if (i < 0) throw new HttpError(404, 'không có'); if (w.beforeWrite) list(c)[i] = clone(w.beforeWrite(clone(list(c)[i]))); list(c)[i] = clone(await fn(clone(list(c)[i]))); w.writes++; return list(c)[i]; }
  });
  require('./_attendanceStoreStub')();
  stub('lib/systemLogStore', { insertSystemLog: async (l) => { w.logs.push(l); } });
  stub('lib/auth', { requireAuth: (req, res, next) => { req.freshUser = w.user; req.user = w.user; req.allUsers = appData.users; next(); }, blockIfMustChangePassword: (q, r, n) => n() });
  const realSource = require('../lib/attendanceSource');
  stub('lib/attendanceSource', { ...realSource, fetchPunchDays: async (cfg, from, to) => {
    w.calls.push([from, to]);
    if (w.sourceError) throw new Error(w.sourceError);
    const groups = new Map();
    for (const p of w.punches) {
      const day = p.at.slice(0, 10);
      if (day < from || day >= to) continue;
      const key = `${p.code}|${p.store}|${day}`, g = groups.get(key);
      if (!g) groups.set(key, { EmployeeCode: p.code, StoreCode: p.store, WorkDate: day, FirstAt: p.at, LastAt: p.at, Punches: 1, Status: p.status || 'Đã xác định đầy đủ' });
      else { if (p.at < g.FirstAt) g.FirstAt = p.at; if (p.at > g.LastAt) g.LastAt = p.at; g.Punches++; }
    }
    return [...groups.values()];
  } });
  w.sync = require('../jobs/attendanceClockSync').runAttendanceSync;
  const router = require('../routes/attendanceBoard');
  w.start = async () => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/api/attendance-board', router);
    w.server = http.createServer(app);
    await new Promise(r => w.server.listen(0, '127.0.0.1', r));
  };
  w.api = async (user, method, url, body) => {
    w.user = user;
    const res = await fetch(`http://127.0.0.1:${w.server.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
    return { status: res.status, body: await res.json() };
  };
  return w;
};
