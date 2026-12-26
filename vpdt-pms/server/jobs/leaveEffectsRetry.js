// jobs/leaveEffectsRetry.js — 10 phút một lần: làm nốt phần còn dở của đơn nghỉ đã duyệt hoặc đã huỷ (lib/leaveEffects.js). Bình thường không có gì để làm.
const { getAllForCollection } = require('../lib/recordStore');
const effects = require('../lib/leaveEffects');

let running = false;
async function retryLeaveEffects() {
  if (running) return 0;
  running = true;
  let done = 0;
  try {
    for (const { id } of (await getAllForCollection('leaveRequests')).filter(l => l.effects)) {
      try {
        // Đọc lại trong khoá: yêu cầu đang chạy hoặc tiến trình khác có thể vừa làm xong.
        await effects.withLeaveLock(id, async () => {
          const leave = (await getAllForCollection('leaveRequests')).find(l => l.id === id);
          if (leave?.effects) { await effects.finish(leave); done++; }
        });
      } catch (err) { console.error(`⛔ Đơn nghỉ ${id}: chưa làm xong phần còn lại, sẽ thử lại —`, err.message); }
    }
    if (done) console.log(`✅ jobs/leaveEffectsRetry: làm nốt ${done} đơn nghỉ.`);
  } catch (err) { console.error('⛔ jobs/leaveEffectsRetry:', err.message); } finally { running = false; }
  return done;
}
module.exports = { retryLeaveEffects };
