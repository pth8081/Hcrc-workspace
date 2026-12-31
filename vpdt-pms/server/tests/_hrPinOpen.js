// Test viết trước v33.78 không nói về mã PIN cá nhân: coi như đã nhập mã. Phải nạp TRƯỚC các route. Phần khoá thật: tests/test-hr-pin.js.
'use strict';
const path = require('path'), full = path.join(__dirname, '..', 'lib', 'hrPin.js');
require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, children: [], paths: [], exports: { requireHrPin: (req, res, next) => next(), isOpen: async () => true, isExempt: () => true, cascadeUsernameChangesToHrPins: async () => {}, stateOf: async () => ({ exempt: true, open: true }) } };
// Test giao diện chuyển mọi /api qua express: gắn thêm app.use('/api/hr-pin', require('./_hrPinOpen').routes).
module.exports = { routes: (req, res) => res.json({ ok: true, exempt: true, hasPin: false, open: true, idleMinutes: 10 }) };
