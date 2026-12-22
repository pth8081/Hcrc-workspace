// lib/salesQuantityApiClient.js — Client gọi API "Số lượng bán theo mã hàng" BRGMART thật (GET
// /api/v1/reports/san-luong-ban-sku/run), dùng cho "Kiểm Soát Hàng Hóa" (Vận Hành) — "📷 Ghi Nhận"/
// "📅 Hạn Sử Dụng"/"🔔 Ngưỡng Tồn" (số liệu HÔM NAY, qua jobs/salesQuantitySync.js) và "📑 Báo Cáo" (chọn
// khoảng ngày tuỳ ý, gọi THẲNG/live — xem routes/shelfStock.js). CÙNG cổng BRGMART (`api.brgmart.vn/
// api/v1/reports/...`) với "Tồn Kho" (lib/inventoryApiClient.js) — chỉ khác đường dẫn báo cáo
// (`san-luong-ban-sku` thay vì `ton-kho`) và CÓ THÊM tham số khoảng ngày `eventDate[from]/[to]` — baseUrl/
// apiKey TÁI DÙNG NGUYÊN jobs/inventorySync.js::resolveInventoryApiCreds() (cùng 1 Base URL/API Key đã
// cấu hình cho Tồn Kho, theo đúng tài liệu đối tác gửi 12/2026 — không cần màn cấu hình riêng). Cùng
// khuôn retry/lỗi với lib/inventoryApiClient.js (xem chú thích đầy đủ ở file đó) — KHÁC ở chỗ API này cho
// chọn khoảng ngày lịch sử thật (không chỉ snapshot 1 thời điểm).
const http = require('http');
const https = require('https');

// Lỗi xác thực/quyền (401/403) — KHÔNG retry, cùng lý do InventoryApiAuthError (lib/inventoryApiClient.js).
// Riêng biệt (không tái dùng class của file kia) để nơi gọi phân biệt rõ đúng API nào vừa lỗi.
class SalesQuantityApiAuthError extends Error {}
// Đối tác trả thiếu nhiều dòng so với tổng số họ báo (totalRows).
class SalesQuantityApiIncompleteError extends Error {}
// Đối tác từ chối bộ lọc maDiem (HTTP 400: mã sai hoặc ngoài phạm vi được cấp).
class SalesQuantityApiFilterError extends Error {}

function requestRaw(fullUrl, headers, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const client = fullUrl.startsWith('https') ? https : http;
    const req = client.get(fullUrl, { headers, timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('error', reject);
      res.on('close', () => { if (!res.complete) reject(new Error('Đối tác ngắt kết nối giữa chừng')); });
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => { req.destroy(); reject(new Error(`Số Lượng Bán API timeout sau ${timeoutMs}ms`)); });
    req.on('error', reject);
  });
}

function extractErrorMessage(body) {
  try {
    const parsed = JSON.parse(body);
    return parsed && parsed.error ? String(parsed.error) : '';
  } catch (e) {
    return '';
  }
}

// 1 trang, tự retry lỗi 429 (tôn trọng Retry-After) và 5xx (backoff tăng dần) — cùng khuôn
// lib/inventoryApiClient.js::requestPage(). dateFrom/dateTo: chuỗi "YYYY-MM-DD" hoặc undefined (bỏ
// trống theo đúng tài liệu — "Không giới hạn đầu/cuối dải").
async function requestPage({ baseUrl, apiKey, page, pageSize, fields, dateFrom, dateTo, maDiem }) {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
  if (fields) query.set('fields', fields);
  // Cú pháp lồng `eventDate[from]`/`eventDate[to]` — URLSearchParams tự encode đúng dấu ngoặc vuông
  // trong TÊN tham số (%5B/%5D). Tài liệu 1.1 thêm cách viết `from`/`to` nhưng vẫn nhận cách này; CỐ Ý
  // giữ nguyên: máy chủ còn chạy bản 1.0 sẽ bỏ qua `from`/`to` rồi trả về toàn bộ lịch sử.
  if (dateFrom) query.set('eventDate[from]', dateFrom);
  if (dateTo) query.set('eventDate[to]', dateTo);
  if (maDiem) query.set('maDiem', maDiem); // từ bản 1.2; máy chủ bản cũ hơn bỏ qua và trả mọi siêu thị
  const fullUrl = `${baseUrl.replace(/\/$/, '')}/api/v1/reports/san-luong-ban-sku/run?${query.toString()}`;
  const maxAttempts = 3;
  let lastServerErr;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await requestRaw(fullUrl, { 'X-API-Key': apiKey });

    if (res.statusCode === 429) {
      if (attempt >= maxAttempts) throw new Error(`Số Lượng Bán API quá tần suất gọi (429) sau ${maxAttempts} lần thử`);
      const retryAfterSec = Number(res.headers['retry-after']) || 5;
      await new Promise((r) => setTimeout(r, retryAfterSec * 1000));
      continue;
    }
    if (res.statusCode === 401 || res.statusCode === 403) {
      const msg = extractErrorMessage(res.body) || res.body;
      throw new SalesQuantityApiAuthError(`Số Lượng Bán API từ chối truy cập (HTTP ${res.statusCode}): ${msg}`);
    }
    if (res.statusCode === 400 && maDiem) {
      throw new SalesQuantityApiFilterError(`Số Lượng Bán API không nhận bộ lọc Mã Điểm ${maDiem}: ${extractErrorMessage(res.body) || res.body}`);
    }
    if (res.statusCode >= 500) {
      lastServerErr = new Error(`Số Lượng Bán API lỗi máy chủ (HTTP ${res.statusCode}): ${extractErrorMessage(res.body) || res.body}`);
      if (attempt < maxAttempts) { await new Promise((r) => setTimeout(r, attempt * 2000)); continue; }
      throw lastServerErr;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`Số Lượng Bán API trả về HTTP ${res.statusCode}: ${extractErrorMessage(res.body) || res.body}`);
    }
    try {
      return JSON.parse(res.body);
    } catch (e) {
      throw new Error('Số Lượng Bán API trả về JSON không hợp lệ: ' + e.message);
    }
  }
  throw lastServerErr;
}

// Trần an toàn — tài liệu đối tác cảnh báo rõ "có thể lên tới hàng chục nghìn dòng" với dải ngày rộng,
// pageSize tối đa 1000 -> cho phép nhiều trang hơn hẳn Tồn Kho (vốn chỉ snapshot 1 thời điểm).
const MAX_PAGES = 5000;

// Chỉ xin cột cần dùng cho nhẹ. PHẢI kèm maKho: bản 1.0 của đối tác trả maDiem = null nếu thiếu cột này.
const SALES_QTY_FIELDS = 'maHang,maDiem,maKho,ngay,soLuongBan';
// Thiếu quá 5% totalRows (và quá 50 dòng) = tải thiếu trang. Có dung sai vì totalRows chỉ là số ước lượng,
// cập nhật chậm tới 5 phút (tài liệu mục 3, 4).
const MISSING_ROWS_RATIO = 0.05;
const MISSING_ROWS_MIN = 50;

// maDiem (không bắt buộc): 1 hoặc nhiều Mã Điểm cách nhau dấu phẩy, tối đa MAX_FILTER_CODES mã. Chỉ cần 1 mã sai là
// đối tác trả 400 cho cả lượt -> SalesQuantityApiFilterError, nơi gọi tự quyết định lấy lại không lọc.
const MAX_FILTER_CODES = 100;

// Gọi lặp tăng dần `page` cho tới khi hết dữ liệu (rows.length < pageSize) hoặc chạm maxPages — ĐÚNG
// yêu cầu "BẮT BUỘC đọc kỹ — có phân trang" ở tài liệu đối tác (mục 3).
async function fetchSalesQuantityReport({ baseUrl, apiKey, dateFrom, dateTo, maDiem, pageSize = 1000, fields, maxPages = MAX_PAGES }) {
  if (!baseUrl || !apiKey) throw new Error('Thiếu baseUrl/apiKey khi gọi Số Lượng Bán API');
  let page = 1;
  let allRows = [];
  let pagesFetched = 0;
  let totalRows = null; // chỉ có từ bản 1.1

  while (true) {
    if (pagesFetched >= maxPages) {
      throw new Error(`Số Lượng Bán API: đã lấy tới ${maxPages} trang (pageSize=${pageSize}) mà vẫn còn dữ liệu — dừng lại để tránh treo vô thời hạn. Thử thu hẹp khoảng ngày.`);
    }
    const data = await requestPage({ baseUrl, apiKey, page, pageSize, fields, dateFrom, dateTo, maDiem });
    const rows = Array.isArray(data && data.rows) ? data.rows : [];
    allRows = allRows.concat(rows);
    pagesFetched++;
    if (page === 1 && data && Number.isFinite(data.totalRows)) totalRows = data.totalRows;
    if (rows.length < pageSize) break;
    page++;
  }
  if (totalRows !== null && totalRows - allRows.length > Math.max(MISSING_ROWS_MIN, totalRows * MISSING_ROWS_RATIO)) {
    throw new SalesQuantityApiIncompleteError(`Số Lượng Bán API trả về thiếu dữ liệu: nhận ${allRows.length}/${totalRows} dòng. Vui lòng thử lại sau.`);
  }
  return { rows: allRows, pagesFetched };
}

module.exports = { fetchSalesQuantityReport, SalesQuantityApiAuthError, SalesQuantityApiIncompleteError, SalesQuantityApiFilterError, MAX_PAGES, MAX_FILTER_CODES, SALES_QTY_FIELDS };
