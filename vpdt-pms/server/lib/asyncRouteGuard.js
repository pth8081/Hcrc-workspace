// lib/asyncRouteGuard.js — v33.55: Express 4 và multer không bắt lỗi của hàm async. Lỗi lọt ra thành unhandledRejection và làm thoát cả tiến trình (lib/errorLogCapture.js),
// nên một yêu cầu gửi dữ liệu lạ cũng có thể ngắt mọi người đang dùng. Ở đây lỗi được bắt lại: chỉ yêu cầu đó nhận 500.
// Hai nơi được bọc: handler của Express, và hàm truyền vào uploader.single('file')(req, res, async (err) => {...}).
'use strict';
const Layer = require('express/lib/router/layer'), multer = require('multer');
const isPromise = (x) => typeof x?.then === 'function', toError = (e) => (e instanceof Error ? e : new Error(String(e)));
// Đã trả lời một phần thì không gửi 500 được nữa: ngắt kết nối để người dùng thấy lỗi thay vì chờ mãi.
function late(req, res, e) { console.error(`⛔ ${req.method} ${req.path} lỗi sau khi đã trả lời:`, e); if (!res.writableEnded) res.destroy(); }
function installAsyncRouteGuard() {
  if (Layer.prototype.handle_request.guarded) return;
  const guarded = function handle(req, res, next) {
    const fn = this.handle; if (fn.length > 3) return next(); // middleware lỗi, không phải handler thường
    try { const out = fn(req, res, next); if (isPromise(out)) out.then(null, (err) => { const e = toError(err); if (res.headersSent) late(req, res, e); else next(e); }); } catch (err) { next(err); }
  };
  guarded.guarded = true; Layer.prototype.handle_request = guarded;
  const proto = Object.getPrototypeOf(multer());
  for (const name of ['single', 'array', 'fields', 'none', 'any']) {
    const make = proto[name];
    proto[name] = function (...args) {
      const mw = make.apply(this, args);
      return (req, res, next) => mw(req, res, (...a) => {
        const out = next(...a);
        if (isPromise(out)) out.then(null, (err) => { const e = toError(err); if (res.headersSent) late(req, res, e); else require('./errorResponse').sendServerError(res, 500, e, `${req.method} ${req.originalUrl} (tải file)`); });
      });
    };
  }
}
module.exports = { installAsyncRouteGuard };
