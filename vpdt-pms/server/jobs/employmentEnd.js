// jobs/employmentEnd.js — v33.23: hết ngày làm việc cuối thì chuyển hồ sơ sang "Đã nghỉ", đóng hợp đồng, khoá tài khoản (lib/employmentEnd.js). 10 phút một lần, chạy lại không làm hai lần.
const { runDue } = require('../lib/employmentEnd');
let running = false;
async function runEmploymentEnd() {
  if (running) return 0;
  running = true;
  try { const n = await runDue(); if (n) console.log(`✅ jobs/employmentEnd: xử lý ${n} trường hợp hết ngày làm việc cuối.`); return n; } catch (err) { console.error('⛔ jobs/employmentEnd:', err.message); return 0; } finally { running = false; }
}
module.exports = { runEmploymentEnd };
