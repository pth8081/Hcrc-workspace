// server/tests/test-upload-rate-limiter-apply-batch.js — test lib/uploadRateLimiter.js (giới hạn tải lên
// DÙNG CHUNG 30 lần/10 phút/IP, dùng cho 25+ route upload/import toàn hệ thống) sau khi vá thêm cơ chế
// "skip theo applyBatchId" (12/2026, báo cáo thật người dùng — file ~2000 dòng "Ghi" báo lỗi "<html>...
// is not valid JSON"): applyDsmartPriceUpload()/public/js/module-itsupport-dsmartprice.js giờ tự chia 1
// lần "Ghi" lớn thành nhiều lượt gọi /apply nhỏ (xem tests/test-dsmart-wholesale-price.js cho phần
// log/email gộp đúng) — nếu KHÔNG xử lý riêng, 1 lần "Ghi" file lớn sẽ tốn NHIỀU suất trong giới hạn
// DÙNG CHUNG này, dễ làm người khác (chung IP) bị 429 oan dù không hề spam gì.
//
// LỖI ĐÃ VÁ (review độc lập phát hiện CONFIRMED, cùng đợt) — bản đầu cho phép skip VÔ HẠN LẦN cho 1
// applyBatchId cố định (chỉ hết hạn theo TTL 10 phút) -> bất kỳ client nào LUÔN gửi CÙNG 1 chuỗi
// applyBatchId là bypass HOÀN TOÀN giới hạn 30/10 phút. Vá: giới hạn CỨNG MAX_SKIPS_PER_BATCH_ID lần
// skip/1 ID — bộ test này PHẢI khớp đúng hằng số đó (ghi lại ở MAX_SKIPS dưới đây, phải SỬA CẢ 2 NƠI nếu
// đổi ngưỡng ở lib/uploadRateLimiter.js).
//
// LỖI ĐÃ VÁ (12/2026, báo cáo thật người dùng — file 1812 dòng "Thêm Giá Mới" không hiện trong "📊 Báo
// Cáo Cài Đặt Giá"): ngưỡng CŨ (20) tính từ lúc DSMART_PRICE_APPLY_BATCH_SIZE còn 200 dòng/lượt — sau khi
// giảm xuống 50 dòng/lượt (module-itsupport-dsmartprice.js), 1 file 2000 dòng cần tới 40 lượt gọi, vượt xa
// 20 — nâng lên 80 (giữ đúng tỷ lệ "x2 dự phòng" như công thức gốc, tính theo batch size HIỆN TẠI).
//
// LỖI ĐÃ VÁ LẦN 2 (12/2026, TÁI DIỄN — batch size giảm tiếp 50->15 để vá lỗi Nginx timeout ở chế độ
// "🌐 Theo API") — nâng tiếp lên 268 (2000/15=134 lượt, x2 dự phòng), khớp đúng MAX_SKIPS_PER_BATCH_ID mới.
//
// Dùng THẲNG lib/uploadRateLimiter.js thật (không stub) — spin 1 Express app tối giản, gọi /test nhiều
// lần qua http.createServer để chạm ĐÚNG giới hạn 30/10 phút thật (chạy 1 lần, process riêng, state
// không ảnh hưởng gì tới các file test khác vì mỗi `node` process có module cache riêng).
//
// Chạy: node server/tests/test-upload-rate-limiter-apply-batch.js
'use strict';
const express = require('express');
const uploadRateLimiter = require('../lib/uploadRateLimiter');

const MAX_SKIPS = 268; // PHẢI khớp đúng MAX_SKIPS_PER_BATCH_ID ở lib/uploadRateLimiter.js
const LIMIT = 30; // PHẢI khớp đúng `limit` ở lib/uploadRateLimiter.js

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

    // ===== 2) ĐÚNG MAX_SKIPS lượt SAU, CÙNG applyBatchId -> KHÔNG tính thêm (skip) =====
    let allSkippedOk = true;
    for (let i = 0; i < MAX_SKIPS; i++) {
      const s = await post({ applyBatchId: 'RL-BATCH-1' });
      if (s !== 200) { allSkippedOk = false; break; }
    }
    check(`${MAX_SKIPS} lượt SAU cùng applyBatchId (trong hạn mức skip) -> TOÀN BỘ thành công (skip đúng, không tính thêm suất nào)`, allSkippedOk);

    // ===== 3) LỖI ĐÃ VÁ — vượt hạn mức skip (lượt tái dùng applyBatchId thứ MAX_SKIPS+1): PHẢI quay lại
    // bị TÍNH bình thường (không còn skip vô hạn) — bản đầu (CHƯA vá) sẽ skip ở đây, dẫn tới bypass hoàn
    // toàn giới hạn nếu cứ dùng mãi 1 applyBatchId cố định. Chứng minh bằng cách: GOM đủ số suất thật còn
    // lại (LIMIT - 2, trừ 2 suất đã dùng ở bước 1 + bước này) bằng request THƯỜNG, rồi xác nhận request
    // THƯỜNG tiếp theo (vượt giới hạn) bị 429 — nếu bước này (lượt tái dùng thứ MAX_SKIPS+1) KHÔNG bị
    // tính, phép tính dưới sẽ lệch 1 và assertion sẽ FAIL, lộ đúng lỗi bypass nếu còn tồn tại.
    const sOverCap = await post({ applyBatchId: 'RL-BATCH-1' });
    check(`Lượt tái dùng applyBatchId thứ ${MAX_SKIPS + 1} (VƯỢT hạn mức skip) -> vẫn trả 200 (chưa chạm giới hạn 30) nhưng giờ PHẢI được TÍNH lại (không skip vô hạn)`, sOverCap === 200, sOverCap);

    // ===== 4) applyBatchId MỚI KHÁC -> tính 1 suất MỚI (không được "ăn theo" lần skip ở trên) =====
    const s2 = await post({ applyBatchId: 'RL-BATCH-2' });
    check('applyBatchId MỚI KHÁC (chưa từng thấy) -> VẪN tính 1 suất bình thường, không bị skip nhầm', s2 === 200, s2);

    // ===== 5) Request THƯỜNG (không applyBatchId) -> tính như cũ. Tổng suất THẬT đã dùng tới đây: bước 1
    // (1) + bước 3 vượt hạn mức (1) + bước 4 (1) = 3. Gửi tiếp request thường cho tới khi chạm giới hạn —
    // request thường thứ (LIMIT - 3 + 1) = 28 phải là request VƯỢT giới hạn đầu tiên (bị 429). Nếu bước 3
    // VẪN bị skip nhầm (lỗi CHƯA được vá) thì tổng suất thật chỉ là 2, và request thường bị chặn sẽ lệch
    // thành thứ 29 thay vì 28 -> assertion dưới lộ đúng sai khác này. =====
    const expectedBlockedAt = LIMIT - 3 + 1;
    let plainBlockedAt = null;
    for (let i = 1; i <= expectedBlockedAt + 1; i++) {
      const s = await post({});
      if (s === 429) { plainBlockedAt = i; break; }
    }
    check(`Request THƯỜNG bị CHẶN đúng vị trí thứ ${expectedBlockedAt} (chứng minh lượt vượt hạn mức skip ở bước 3 ĐÃ được tính vào giới hạn, không bypass được)`,
      plainBlockedAt === expectedBlockedAt, { plainBlockedAt, expectedBlockedAt });

    console.log(`\n${pass} passed, ${fail} failed`);
  } finally {
    server.close();
  }
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => { console.error('FAIL (uncaught):', err); process.exit(1); });
