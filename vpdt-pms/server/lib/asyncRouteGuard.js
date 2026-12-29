// lib/asyncRouteGuard.js — v33.55: Express 4 không bắt lỗi của handler async. Lỗi lọt ra thành unhandledRejection và làm thoát cả tiến trình (lib/errorLogCapture.js),
// nên một yêu cầu gửi dữ liệu lạ cũng có thể ngắt mọi người đang dùng. Ở đây lỗi được chuyển về middleware lỗi chung cuối server.js: chỉ yêu cầu đó nhận 500.
'use strict';
const Layer = require('express/lib/router/layer');
function installAsyncRouteGuard() {
  if (Layer.prototype.handle_request.guarded) return;
  const guarded = function handle(req, res, next) {
    const fn = this.handle; if (fn.length > 3) return next(); // middleware lỗi, không phải handler thường
    try {
      const out = fn(req, res, next); if (typeof out?.then !== 'function') return;
      out.then(null, (err) => { const e = err instanceof Error ? err : new Error(String(err)); if (res.headersSent) console.error(`⛔ ${req.method} ${req.path} lỗi sau khi đã trả lời:`, e); else next(e); });
    } catch (err) { next(err); }
  };
  guarded.guarded = true; Layer.prototype.handle_request = guarded;
}
module.exports = { installAsyncRouteGuard };
