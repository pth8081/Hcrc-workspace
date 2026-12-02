// server/tests/test-upload-rate-limiter-apply-batch.js — test lib/uploadRateLimiter.js (giới hạn tải lên
// DÙNG CHUNG 30 lần/10 phút/IP, dùng cho 25+ route upload/import toàn hệ thống) sau khi vá thêm cơ chế
// "skip theo applyBatchId" (12/2026, báo cáo thật người dùng — file ~2000 dòng "Ghi" báo lỗi "<html>...
// is not valid JSON"): applyDsmartPriceUpload()/public/js/module-itsupport-dsmartprice.js giờ tự chia 1
// lần "Ghi" lớn thành nhiều lượt gọi /apply nhỏ (xem tests/test-dsmart-wholesale-price.js cho phần
// log/email gộp đúng) — nếu KHÔNG xử lý riêng, 1 lần "Ghi" file lớn sẽ tốn NHIỀU suất trong giới hạn
// DÙNG CHUNG này, dễ làm người khác (chung IP) bị 429 oan dù không hề spam gì.
//
// Dùng THẲNG lib/uploadRateLimiter.js thật (không stub) — spin 1 Express app tối giản, gọi /test nhiều
// lần qua http.createServer để chạm ĐÚNG giới hạn 30/10 phút thật (chạy 1 lần, process riêng, state
// không ảnh hưởng gì tới các file test khác vì mỗi `node` process có module cache riêng).
//
// Chạy: node server/tests/test-upload-rate-limiter-apply-batch.js
'use strict';
const express = require('express');
const uploadRateLimiter = require('../lib/uploadRateLimiter');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS: ' + name); }
  else { fail++; console.log('FAIL: ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}

async function main() {
  const app = express();
  app.use(express.json());
  app.post('/test', uploadRateLimiter, (req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const post = async (body) => {
    const res = await fetch(baseUrl + '/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    return res.status;
  };

  try {
    // ===== 1) 1 lượt ĐẦU TIÊN mang applyBatchId MỚI -> tính 1 suất bình thường (không skip) =====
    const s1 = await post({ applyBatchId: 'RL-BATCH-1' });
    check('Lượt ĐẦU với applyBatchId MỚI -> thành công, tính 1 suất bình thường', s1 === 200, s1);

    // ===== 2) NHIỀU lượt SAU, CÙNG applyBatchId -> KHÔNG tính thêm (skip), dù gọi RẤT NHIỀU lần (40 lần,
    // nhiều hơn hẳn giới hạn 30) -> TẤT CẢ phải thành công, không có cái nào bị 429 =====
    let allSkippedOk = true;
    for (let i = 0; i < 40; i++) {
      const s = await post({ applyBatchId: 'RL-BATCH-1' });
      if (s !== 200) { allSkippedOk = false; break; }
    }
    check('40 lượt SAU cùng applyBatchId (quá cả giới hạn 30 nếu bị tính) -> TOÀN BỘ vẫn thành công (skip đúng, không tính thêm suất nào)', allSkippedOk);

    // ===== 3) applyBatchId MỚI KHÁC -> tính 1 suất MỚI (không được "ăn theo" lần skip ở trên) =====
    const s2 = await post({ applyBatchId: 'RL-BATCH-2' });
    check('applyBatchId MỚI KHÁC (chưa từng thấy) -> VẪN tính 1 suất bình thường, không bị skip nhầm', s2 === 200, s2);

    // ===== 4) KHÔNG applyBatchId (request thường, 23 route khác vẫn gọi kiểu này) -> tính như cũ, vẫn bị
    // chặn đúng khi chạm giới hạn thật. Đã tốn 2 suất ở bước 1+3 -> gửi thêm 28 request thường (tổng 30),
    // request thứ 29 (tổng request thường thứ 29, tổng suất thứ 31) phải bị 429. =====
    let plainBlockedAt = null;
    for (let i = 1; i <= 29; i++) {
      const s = await post({}); // không applyBatchId -> luôn tính (skip=false)
      if (s === 429) { plainBlockedAt = i; break; }
    }
    check('Request THƯỜNG (không applyBatchId) vẫn bị CHẶN đúng khi tổng số suất thật chạm giới hạn 30/10 phút (giới hạn gốc KHÔNG bị vô hiệu hoá bởi cơ chế skip)',
      plainBlockedAt === 29, { plainBlockedAt, note: '2 suất đã dùng ở bước 1+3, nên request thường thứ 29 là suất thứ 31 -> phải bị chặn' });

    console.log(`\n${pass} passed, ${fail} failed`);
  } finally {
    server.close();
  }
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err); process.exit(1); });
