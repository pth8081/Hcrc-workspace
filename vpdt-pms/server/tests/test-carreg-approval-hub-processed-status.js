#!/usr/bin/env node
'use strict';

// ==========================================================================
// LỖI THẬT đã vá (12/2026, người dùng báo cáo: "Tôi đã có mấy phê duyệt ở đăng ký xe sao nó không hiển
// thị ở hub phê duyệt?" — kèm 2 ảnh chụp: Hub Phê Duyệt lọc "Đã duyệt" chỉ thấy 2 "Tài liệu", KHÔNG thấy
// "Đăng ký xe" nào, trong khi module Đăng Ký Xe thật sự có chuyến đã qua bước duyệt, trạng thái hiện tại
// "LX Đã Xác Nhận Chuyến"/"Hoàn Thành").
//
// NGUYÊN NHÂN: getMyProcessedApprovals()/addProcessedItems() (public/js/core-approvalhub.js) — mục "Hồ
// Sơ Đã Xử Lý" ở Hub chỉ nhận hồ sơ đang Ở ĐÚNG status==='APPROVED' theo nghĩa đen. Nhưng
// module-dangkyxe.js (Đăng Ký Xe) sau khi duyệt KHÔNG dừng ở 'APPROVED' — tự chuyển tiếp qua IN_PROGRESS
// (lái xe xác nhận chuyến) -> AWAITING_EVALUATION (chờ đánh giá) -> COMPLETED (hoàn thành), và có thể
// CANCELLED (hủy chuyến SAU KHI đã duyệt). addProcessedItems(DB.carRegs, ...) TRƯỚC ĐÂY không truyền
// `matchStatuses` nên chỉ bắt được đúng khoảnh khắc ngắn ngủi status còn là APPROVED — ngay khi lái xe
// xác nhận chuyến (chuyện THƯỜNG XẢY RA rất nhanh sau khi duyệt), hồ sơ "biến mất" khỏi mục "Đã duyệt"
// dù người dùng ĐÃ THẬT SỰ duyệt nó. CÙNG DẠNG lỗi đã vá trước đó cho operationOrders (xem chú thích
// matchStatuses ở định nghĩa addProcessedItems(), core-approvalhub.js) nhưng chưa từng áp dụng cho carRegs.
//
// ĐÃ VÁ: thêm `matchStatuses: ['APPROVED', 'IN_PROGRESS', 'AWAITING_EVALUATION', 'COMPLETED', 'CANCELLED']`
// cho lượt gọi addProcessedItems(DB.carRegs, ...) khi đang lọc 'APPROVED'.
//
// TIẾP THEO (cùng ngày, người dùng hỏi "còn module nào khác bị mất không vì có nhiều module có phê
// duyệt") — rà soát lại TOÀN BỘ ~13 nhánh của getMyProcessedApprovals() (2 lượt, lượt 2 do 1 agent review
// độc lập khác làm LẠI TỪ ĐẦU, không tin suông kết luận lượt 1), phát hiện thêm 2 lỗi cùng dạng:
//
// 1) "📅 Phòng họp": routes/meetingActions.js cho phép huỷ 1 lịch TỪ CẢ PENDING LẪN APPROVED ("huỷ hợp
//    lệ từ PENDING/APPROVED" — khác hẳn officeReqs/vppRegistrations/licenses chỉ cho huỷ từ PENDING),
//    nhưng nhánh Hub chỉ lọc `m.status === 'APPROVED'` nghĩa đen — lịch đã duyệt rồi bị huỷ sau đó (do
//    người tạo hoặc người có quyền meetingCancel) sẽ "biến mất" khỏi "Đã duyệt". ĐÃ VÁ: nới điều kiện
//    thành `m.status === 'APPROVED' || m.status === 'CANCELLED'` (approvedBy/approvedAt KHÔNG bị xoá khi
//    huỷ nên vẫn lọc đúng người/đúng mốc thời gian như cũ).
// 2) "💬 Góc chia sẻ" (internalPosts, type SHARE): hideInternalPost() (lib/recordActions.js) cho phép ẨN
//    1 bài ĐÃ DUYỆT (status 'APPROVED' -> 'HIDDEN'), KHÔNG xoá approvedBy/approvedAt — nhánh Hub lọc
//    nghĩa đen `p.status === status` khiến bài biến mất khỏi "Đã duyệt" ngay khi bị ẩn. ĐÃ VÁ: coi HIDDEN
//    là 1 biến thể của APPROVED khi đang lọc 'APPROVED' (REJECTED không có trạng thái HIDDEN tương ứng).
//
// Các module/nhánh còn lại đã kiểm tra kỹ KHÔNG có lỗi tương tự (docs/submissions/officeReqs/
// vppRegistrations/contracts/licenses đều dừng hẳn ở APPROVED hoặc chỉ cho huỷ từ PENDING; operationOrders
// đã vá từ trước; budgetEntries/operationStoreOpenings/operationRepairs là code chết, không còn luồng phê
// duyệt nào ghi dữ liệu vào đó nữa). 2 phát hiện KHÁC (itPriceApprovals qua "Từ chối khẩn cấp",
// paymentRequests qua "Yêu cầu bổ sung") CỐ Ý CHƯA vá ở đợt này — cần người dùng xác nhận hướng xử lý
// nghiệp vụ (itPriceApprovals) hoặc đã tự phục hồi khi duyệt lại xong (paymentRequests, mức thấp).
//
// File này test TRỰC TIẾP getMyProcessedApprovals() thật qua Playwright (cùng khuôn harness
// tests/test-approval-hub.js — static server + browser, không mock lại hàm cần test).
//
// Chạy: node server/tests/test-carreg-approval-hub-processed-status.js
// ==========================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('/opt/node22/lib/node_modules/playwright');

const INDEX_HTML_PATH = path.join(__dirname, '..', 'public', 'index.html');
const PORT = 8996;

function startServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath.startsWith('/js/') || urlPath.startsWith('/fragments/')) {
        const PUBLIC_DIR = path.join(__dirname, '..', 'public');
        const filePath = path.join(PUBLIC_DIR, urlPath);
        if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
        return fs.readFile(filePath, (err, data) => {
          if (err) { res.writeHead(404); return res.end('Not found: ' + urlPath); }
          res.writeHead(200, { 'Content-Type': urlPath.startsWith('/js/') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8' });
          res.end(data);
        });
      }
      fs.readFile(INDEX_HTML_PATH, (err, data) => {
        if (err) { res.writeHead(500); res.end(String(err)); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
    });
    server.on('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS: ' + name); }
  else { fail++; console.log('FAIL: ' + name + (detail !== undefined ? '\n      ' + JSON.stringify(detail) : '')); }
}

(async () => {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
  const page = await browser.newPage();
  page.on('dialog', d => d.dismiss().catch(() => {}));

  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
  await page.evaluate(() => Promise.all(Object.keys(typeof MODULE_LOAD_GROUPS !== 'undefined' ? MODULE_LOAD_GROUPS : {}).map(k => loadModuleGroup(k))));
  await page.evaluate(() => Promise.all(Object.keys(typeof TAB_SECTION_FRAGMENT !== 'undefined' ? TAB_SECTION_FRAGMENT : {}).map(k => loadTabSectionHtml(k))));
  await page.waitForTimeout(150);

  const result = await page.evaluate(() => {
    window.alert = () => {}; window.confirm = () => true;
    window.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

    DB.depts = ['Kế Toán'];
    DB.stores = []; DB.jobTitles = []; DB.permGroups = []; DB.users = []; DB.workflows = [];
    DB.carDeptWorkflows = { 'Kế Toán': { approvers: { 1: ['duyet1'] }, steps: [{ name: 'Duyệt xe' }] } };

    const approvedHistoryEntry = { username: 'duyet1', action: 'APPROVED', time: '2026-11-20T08:00:00.000Z' };
    DB.carRegs = [
      // id=301: VẪN còn APPROVED (trường hợp đã hoạt động đúng từ trước — không được "sửa hỏng" thành không thấy).
      { id: 301, dept: 'Kế Toán', status: 'APPROVED', currentStep: 1, history: [approvedHistoryEntry], code: 'XE-APPROVED', destination: 'Hà Nội', createdAt: '2026-11-20' },
      // id=302: lái xe đã xác nhận chuyến (IN_PROGRESS) — ĐÚNG kịch bản lỗi thật người dùng báo cáo.
      { id: 302, dept: 'Kế Toán', status: 'IN_PROGRESS', currentStep: 1, history: [approvedHistoryEntry], code: 'XE-INPROGRESS', destination: 'Đà Nẵng', createdAt: '2026-11-21' },
      // id=303: chờ đánh giá sau chuyến.
      { id: 303, dept: 'Kế Toán', status: 'AWAITING_EVALUATION', currentStep: 1, history: [approvedHistoryEntry], code: 'XE-AWAITEVAL', destination: 'Hải Phòng', createdAt: '2026-11-22' },
      // id=304: chuyến đã hoàn thành — ĐÚNG kịch bản ảnh chụp người dùng gửi ("Hoàn thành (332 KM)").
      { id: 304, dept: 'Kế Toán', status: 'COMPLETED', currentStep: 1, history: [approvedHistoryEntry], code: 'XE-COMPLETED', destination: 'Vũng Tàu', createdAt: '2026-11-23' },
      // id=305: hủy chuyến SAU KHI đã duyệt (không phải hủy lúc còn PENDING) — vẫn tính là "đã từng duyệt".
      { id: 305, dept: 'Kế Toán', status: 'CANCELLED', currentStep: 1, history: [approvedHistoryEntry], code: 'XE-CANCELLED', destination: 'Cần Thơ', createdAt: '2026-11-24' },
      // id=306: ĐỐI CHỨNG — bị từ chối ngay từ đầu (chưa từng duyệt) -> KHÔNG được tính vào "Đã duyệt".
      { id: 306, dept: 'Kế Toán', status: 'REJECTED', currentStep: 1, history: [{ username: 'duyet1', action: 'REJECTED', time: '2026-11-25T08:00:00.000Z' }], code: 'XE-REJECTED', destination: 'Cà Mau', createdAt: '2026-11-25' },
      // id=307: ĐỐI CHỨNG — status COMPLETED nhưng CHÍNH duyet1 CHƯA từng duyệt dòng này (người khác duyệt) -> KHÔNG được tính.
      { id: 307, dept: 'Kế Toán', status: 'COMPLETED', currentStep: 1, history: [{ username: 'nguoi.khac', action: 'APPROVED', time: '2026-11-26T08:00:00.000Z' }], code: 'XE-OTHERAPPROVER', destination: 'Nha Trang', createdAt: '2026-11-26' }
    ];

    // LỖI THẬT #2 (Phòng Họp, xem chú thích đầu file) — approvedBy/approvedAt KHÔNG dùng `history` như
    // carRegs mà ghi thẳng vào bản ghi (quyền phẳng, không theo bước), nên fixture khác khuôn carRegs.
    DB.meetings = [
      // id=401: VẪN còn APPROVED — đối chứng không sửa hỏng ca cũ.
      { id: 401, dept: 'Kế Toán', status: 'APPROVED', code: 'PH-APPROVED', title: 'Họp vẫn còn APPROVED', creator: 'nguoi.tao', approvedBy: 'duyet1', approvedAt: '2026-11-20T08:00:00.000Z' },
      // id=402: ĐÚNG kịch bản lỗi thật — đã duyệt rồi bị huỷ sau đó (routes/meetingActions.js cho phép huỷ từ APPROVED).
      { id: 402, dept: 'Kế Toán', status: 'CANCELLED', code: 'PH-CANCELLED', title: 'Họp đã duyệt rồi huỷ sau', creator: 'nguoi.tao', approvedBy: 'duyet1', approvedAt: '2026-11-21T08:00:00.000Z' },
      // id=403: ĐỐI CHỨNG — CANCELLED nhưng chưa từng được duyệt (approvedBy rỗng, huỷ thẳng từ PENDING) -> KHÔNG được tính.
      { id: 403, dept: 'Kế Toán', status: 'CANCELLED', code: 'PH-CANCELLED-NEVERAPPROVED', title: 'Họp huỷ thẳng từ PENDING', creator: 'nguoi.tao', approvedBy: null, approvedAt: null }
    ];

    // LỖI THẬT #3 (Góc Chia Sẻ, xem chú thích đầu file) — cùng khuôn quyền phẳng approvedBy/approvedAt
    // như Phòng Họp, nhưng trạng thái "ẩn sau khi duyệt" tên là HIDDEN (không phải CANCELLED).
    DB.internalPosts = [
      // id=501: VẪN còn APPROVED — đối chứng không sửa hỏng ca cũ.
      { id: 501, dept: 'Kế Toán', type: 'SHARE', status: 'APPROVED', code: 'CS-APPROVED', title: 'Bài vẫn còn APPROVED', author: 'nguoi.viet', approvedBy: 'duyet1', approvedAt: '2026-11-20T08:00:00.000Z' },
      // id=502: ĐÚNG kịch bản lỗi thật — đã duyệt rồi bị ẨN sau đó (hideInternalPost() cho phép ẩn từ APPROVED).
      { id: 502, dept: 'Kế Toán', type: 'SHARE', status: 'HIDDEN', code: 'CS-HIDDEN', title: 'Bài đã duyệt rồi bị ẩn', author: 'nguoi.viet', approvedBy: 'duyet1', approvedAt: '2026-11-21T08:00:00.000Z', hiddenBy: 'admin1', hiddenAt: '2026-11-22T08:00:00.000Z' },
      // id=503: ĐỐI CHỨNG — type NEWS (không phải SHARE) status HIDDEN -> không thuộc phạm vi nhánh này, phải bị loại dù "giống" id=502.
      { id: 503, dept: 'Kế Toán', type: 'NEWS', status: 'HIDDEN', code: 'TN-HIDDEN', title: 'Tin tức bị ẩn (khác SHARE)', author: 'nguoi.viet', approvedBy: 'duyet1', approvedAt: '2026-11-23T08:00:00.000Z' }
    ];

    const duyet1 = { username: 'duyet1', name: 'Người Duyệt Một', dept: 'Kế Toán', role: 'NHANVIEN', jobTitle: null, perms: { admin: false, moduleAccess: {}, meetingApprove: true, internalPostApprove: true } };
    DB.users.push(duyet1);
    finishLogin(duyet1);

    const approved = getMyProcessedApprovals(duyet1, 'APPROVED', 0);
    const carItems = approved.filter(x => x.type === 'car');
    const meetingItems = approved.filter(x => x.type === 'meeting');
    const shareItems = approved.filter(x => x.type === 'internalShare');
    return {
      codes: carItems.map(x => x.code).sort(),
      rejectedList: getMyProcessedApprovals(duyet1, 'REJECTED', 0).filter(x => x.type === 'car').map(x => x.code),
      meetingCodes: meetingItems.map(x => x.code).sort(),
      shareCodes: shareItems.map(x => x.code).sort()
    };
  });

  check('LỖI THẬT đã vá: hồ sơ Đăng Ký Xe status=IN_PROGRESS (lái xe đã xác nhận chuyến) vẫn hiện trong "Đã duyệt"',
    result.codes.includes('XE-INPROGRESS'), result);
  check('LỖI THẬT đã vá: hồ sơ Đăng Ký Xe status=AWAITING_EVALUATION vẫn hiện trong "Đã duyệt"',
    result.codes.includes('XE-AWAITEVAL'), result);
  check('LỖI THẬT đã vá: hồ sơ Đăng Ký Xe status=COMPLETED (đúng kịch bản ảnh chụp người dùng gửi) vẫn hiện trong "Đã duyệt"',
    result.codes.includes('XE-COMPLETED'), result);
  check('Hồ sơ Đăng Ký Xe status=CANCELLED (hủy SAU KHI đã duyệt) vẫn hiện trong "Đã duyệt" (không mất dấu đã từng duyệt)',
    result.codes.includes('XE-CANCELLED'), result);
  check('ĐỐI CHỨNG: hồ sơ vẫn còn APPROVED (chưa qua bước nào khác) tiếp tục hiện đúng như trước (không bị sửa hỏng)',
    result.codes.includes('XE-APPROVED'), result);
  check('ĐỐI CHỨNG: hồ sơ bị TỪ CHỐI (chưa từng duyệt) KHÔNG lọt vào "Đã duyệt"',
    !result.codes.includes('XE-REJECTED'), result);
  check('ĐỐI CHỨNG: hồ sơ COMPLETED nhưng do NGƯỜI KHÁC duyệt (không phải duyet1) KHÔNG lọt vào "Đã duyệt" của duyet1',
    !result.codes.includes('XE-OTHERAPPROVER'), result);
  check('Mục "Đã từ chối" vẫn đúng (chỉ XE-REJECTED, không lẫn các dòng COMPLETED/IN_PROGRESS ở trên)',
    result.rejectedList.length === 1 && result.rejectedList[0] === 'XE-REJECTED', result);

  check('LỖI THẬT #2 đã vá (Phòng Họp): lịch đã duyệt rồi bị huỷ sau đó vẫn hiện trong "Đã duyệt"',
    result.meetingCodes.includes('PH-CANCELLED'), result);
  check('ĐỐI CHỨNG Phòng Họp: lịch vẫn còn APPROVED tiếp tục hiện đúng như trước (không bị sửa hỏng)',
    result.meetingCodes.includes('PH-APPROVED'), result);
  check('ĐỐI CHỨNG Phòng Họp: lịch bị huỷ nhưng CHƯA TỪNG được duyệt (approvedBy rỗng) KHÔNG lọt vào "Đã duyệt"',
    !result.meetingCodes.includes('PH-CANCELLED-NEVERAPPROVED'), result);
  check('Phòng Họp: đúng 2 dòng trong "Đã duyệt" (không thừa/thiếu)',
    result.meetingCodes.length === 2, result);

  check('LỖI THẬT #3 đã vá (Góc Chia Sẻ): bài đã duyệt rồi bị ẩn (HIDDEN) vẫn hiện trong "Đã duyệt"',
    result.shareCodes.includes('CS-HIDDEN'), result);
  check('ĐỐI CHỨNG Góc Chia Sẻ: bài vẫn còn APPROVED tiếp tục hiện đúng như trước (không bị sửa hỏng)',
    result.shareCodes.includes('CS-APPROVED'), result);
  check('ĐỐI CHỨNG Góc Chia Sẻ: bài type NEWS (không phải SHARE) bị ẩn KHÔNG lọt vào nhánh "💬 Góc chia sẻ"',
    !result.shareCodes.includes('TN-HIDDEN'), result);
  check('Góc Chia Sẻ: đúng 2 dòng trong "Đã duyệt" (không thừa/thiếu)',
    result.shareCodes.length === 2, result);

  await browser.close();
  await new Promise(r => server.close(r));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
})().catch((err) => { console.error('FAIL (uncaught):', err.stack || err.message); process.exit(1); });
