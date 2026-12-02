// lib/dsmartPriceExternalApiClient.js — gọi API do ĐỐI TÁC DSmart tự xây (12/2026, theo yêu cầu người
// dùng: "hai cái lựa chọn, một là tôi có thể là xử lý ra trực tiếp bằng hệ thống đang kết nối trực tiếp
// vào cơ sở dữ liệu, hai là có thể qua API") — dùng khi admin bật chế độ "🌐 Giá Theo API"
// (dbo.DsmartPriceDbConfig.PriceOperationMode = 'EXTERNAL_API', xem lib/dsmartPriceConfigStore.js).
//
// ĐÚNG THEO hợp đồng đã ghi trong tài liệu gửi đối tác ("Yêu Cầu API: Giá Bán Buôn DSmart") — 2 operation
// DUY NHẤT, cùng ngữ nghĩa upsert như lib/dsmartSqlClient.js (Thêm/Sửa giá đều gọi "Set/Upsert Price"):
//   POST {baseUrl}/wholesale-price/apply  — body {custId, skuId, price, frDate, toDate}
//                                            trả về {ok, custId, skuId, overwritten}
//   POST {baseUrl}/wholesale-price/delete — body {custId, skuId}
//                                            trả về {ok, alreadyGone}
//   POST {baseUrl}/ping                   — dùng cho "🔌 Kiểm Tra Kết Nối API", body {}, trả về {ok}
//
// Ở CHẾ ĐỘ NÀY, hệ thống KHÔNG tự fan-out xuống từng siêu thị nữa (xem fanOutToStores() ở
// lib/dsmartSqlClient.js) — người dùng xác nhận rõ: đối tác (DSmart) TỰ chịu trách nhiệm đồng bộ giá
// xuống mọi siêu thị qua hạ tầng của họ, giống cách phần mềm DSmart desktop vẫn tự đồng bộ từ trước giờ.
//
// XÁC THỰC: API Key tĩnh — gửi kèm mỗi request qua header `X-API-Key: <key>` (12/2026, theo ĐÚNG tài liệu
// chính thức đối tác gửi lại "Tài Liệu API: Giá Bán Buôn DSmart", mục 2 — đối tác KHÔNG chấp nhận
// `Authorization: Bearer`, chỉ chấp nhận đúng header này). Admin tự nhập 1 lần qua Cấu Hình Kết Nối (mã hoá
// 2 chiều, cùng khuôn mật khẩu DB — xem saveExternalApiConfig() ở lib/dsmartPriceConfigStore.js).
const { HttpError } = require('./httpErrors');

const REQUEST_TIMEOUT_MS = 15000;

// Kế thừa HttpError (không phải Error thuần) để routes/dsmartWholesalePrice.js dùng chung được
// sendCatchError() — cùng tinh thần DsmartConfigError/DsmartSqlError ở lib/dsmartSqlClient.js: lỗi ở đây
// LUÔN an toàn để hiển thị thẳng cho đội Hỗ Trợ IT tự chẩn đoán (không phải lỗi nội bộ cần giấu).
class DsmartApiConfigError extends HttpError { constructor(message) { super(400, message); } }
class DsmartApiError extends HttpError { constructor(message) { super(502, message); } }

// LỖI ĐÃ VÁ (12/2026, theo báo cáo thật người dùng — nhập hàng loạt 66 dòng "Thêm Giá Mới", 20 dòng lỗi
// "API đối tác trả về không phải JSON hợp lệ ... status 429"): mỗi dòng gọi TỚI 2 lượt API đối tác
// (validate + apply, xem insertWholesalePrice()/lib/dsmartSqlClient.js) CHẠY TUẦN TỰ không nghỉ
// (routes/dsmartWholesalePrice.js POST /apply, vòng for từng dòng) — với file nhiều dòng, tổng số lượt
// gọi dồn dập vượt quá giới hạn tần suất (rate limit) phía đối tác, trả về HTTP 429 kèm trang lỗi KHÔNG
// phải JSON (thường là trang lỗi mặc định của hạ tầng chặn rate-limit), khiến `res.json()` ném lỗi và bản
// tin chung chung "không phải JSON hợp lệ" che mất nguyên nhân thật (429) đằng sau. Tự ĐỘNG THỬ LẠI khi
// gặp 429 (tôn trọng header `Retry-After` nếu đối tác có gửi, mặc định 5 giây nếu không có) — CÙNG khuôn
// đã dùng cho đối tác BRGMART (xem lib/inventoryApiClient.js::requestPage(), đã áp dụng ổn định trước
// đó) — tối đa 3 lượt thử, để các lượt dồn dập tạm thời tự phục hồi thay vì để hẳn dòng đó thất bại.
// CHỈ retry đúng 429 — lỗi 4xx/5xx khác (VD 500 kèm JSON lỗi nghiệp vụ cụ thể từ đối tác) GIỮ NGUYÊN hành
// vi cũ (ném lỗi ngay, nêu rõ nội dung đối tác trả về) để không mất thông tin chẩn đoán cụ thể hơn.
async function callExternalApi(cfg, path, body) {
  if (!cfg || !cfg.externalApiBaseUrl) {
    throw new DsmartApiConfigError('Chưa cấu hình API đối tác (Base URL) — vào Hỗ Trợ IT > Cài Đặt Giá Bán Buôn > Cấu Hình Kết Nối, bật "🌐 Giá Theo API" và nhập Base URL/API Key trước.');
  }
  const url = cfg.externalApiBaseUrl.replace(/\/+$/, '') + path;
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cfg.externalApiKey ? { 'X-API-Key': cfg.externalApiKey } : {})
        },
        body: JSON.stringify(body || {}),
        signal: controller.signal
      });
    } catch (err) {
      throw new DsmartApiError(`Không gọi được API đối tác (${url}): ${err.name === 'AbortError' ? 'hết thời gian chờ (timeout)' : err.message}`);
    } finally {
      clearTimeout(timeout);
    }

    if (res.status === 429) {
      if (attempt >= maxAttempts) throw new DsmartApiError(`API đối tác quá tần suất gọi (429) sau ${maxAttempts} lần thử (${url}) — thử lại sau ít phút, hoặc liên hệ đối tác tăng giới hạn tần suất nếu lặp lại thường xuyên.`);
      const retryAfterSec = Number(res.headers.get('retry-after')) || 5;
      await new Promise((r) => setTimeout(r, retryAfterSec * 1000));
      continue;
    }

    let data;
    try {
      data = await res.json();
    } catch (err) {
      throw new DsmartApiError(`API đối tác trả về không phải JSON hợp lệ (${url}, status ${res.status}).`);
    }
    if (!res.ok || data.ok === false) {
      throw new DsmartApiError(`API đối tác báo lỗi (${url}, status ${res.status}): ${data && data.error ? data.error : JSON.stringify(data)}`);
    }
    return data;
  }
}

// applyPriceViaApi()/deletePriceViaApi() nhận thêm `storeScope` ({mode:'ALL'} hoặc
// {mode:'SPECIFIC', storeCodes:[...]}, xem buildStoreScope() ở lib/dsmartSqlClient.js) — ĐÚNG field đã
// thống nhất với đối tác ở tài liệu "Yêu Cầu API: Giá Bán Buôn DSmart" (mục "Phạm Vi Siêu Thị") — thiếu
// field này đối tác KHÔNG biết áp/xoá giá cho đúng phạm vi siêu thị đã chọn lúc "Thêm Giá Mới", dễ áp/xoá
// nhầm xuống TOÀN BỘ siêu thị dù người dùng chỉ chọn 1 vài siêu thị cụ thể.

// applyPriceViaApi(): trả về shape TƯƠNG THÍCH với upsertPriceOnPool() (lib/dsmartSqlClient.js) —
// {custId, skuId, wasOverwrite} — để insertWholesalePrice()/updateWholesalePrice() không cần đổi gì ở
// phía caller (routes/jobs) khi chuyển qua lại giữa 2 chế độ.
async function applyPriceViaApi({ custId, skuId, price, frDate, toDate, storeScope }, cfg) {
  const data = await callExternalApi(cfg, '/wholesale-price/apply', { custId, skuId, price, frDate, toDate, storeScope: storeScope || { mode: 'ALL' } });
  return {
    custId: String(data.custId != null ? data.custId : custId),
    skuId: String(data.skuId != null ? data.skuId : skuId),
    wasOverwrite: !!data.overwritten
  };
}

// deletePriceViaApi(): trả về shape TƯƠNG THÍCH với deletePriceOnPool() — {alreadyGone}.
async function deletePriceViaApi({ custId, skuId, storeScope }, cfg) {
  const data = await callExternalApi(cfg, '/wholesale-price/delete', { custId, skuId, storeScope: storeScope || { mode: 'ALL' } });
  return { alreadyGone: !!data.alreadyGone };
}

// testExternalApiConnection(): nút "🔌 Kiểm Tra Kết Nối API" — cùng tinh thần testDsmartConnection() ở
// lib/dsmartSqlClient.js (gọi /ping, không đụng dữ liệu giá thật).
async function testExternalApiConnection(cfg) {
  const started = Date.now();
  await callExternalApi(cfg, '/ping', {});
  return { ms: Date.now() - started };
}

// validateCustAndSkuViaApi({ custIds, skuIds }, cfg) — tra Mã Khách B2B (DEALER) + Mã Sản Phẩm (SKU_DEF)
// QUA API ĐỐI TÁC thay vì tự mở kết nối SQL trực tiếp tới DSmart16 (12/2026, theo yêu cầu người dùng:
// "bạn sử dụng phương thức nào thì kiểm tra qua phương thức đó giúp mình nhé, có thể sau này vì an toàn
// mình sẽ chặn kết nối sql trực tiếp" — sau khi đã CHẶN CỨNG được DEALER/SKU_DEF qua SQL riêng, nhưng
// bước đó phụ thuộc kết nối SQL trực tiếp tới DSmart16 mà người dùng dự định CHẶN HẲN trong tương lai khi
// đang dùng chế độ "🌐 Theo API" — nên việc kiểm tra cũng phải đi ĐÚNG đường ghi giá thật đang dùng: chế
// độ API thì kiểm tra qua API, chế độ ghi SQL trực tiếp thì vẫn tự SELECT như cũ, xem checkDealerCustIds()/
// checkSkuDefExists() ở lib/dsmartSqlClient.js).
//
// Endpoint MỚI `/wholesale-price/validate` (đã thống nhất với đối tác ở tài liệu "Yêu Cầu API: Giá Bán
// Buôn DSmart") — body {custIds, skuIds} (mảng Mã PHÂN BIỆT, có thể rỗng), trả về
// {ok, custResults: {<custId>: {valid, reason?}}, skuResults: {<skuId>: {valid, reason?}}}. Trả về ĐÚNG
// shape checkDealerCustIds()/checkSkuDefExists() (Set các custId hợp lệ + Map<skuId, lỗi|null>) để code
// gọi (POST /preview, insertWholesalePrice()) dùng chung logic, không cần phân biệt đang tra qua SQL hay
// qua API.
// LỖI ĐÃ VÁ (12/2026, báo cáo thật người dùng — nhập file "Thêm Giá Mới" nhiều dòng, xem trước báo lỗi
// "API đối tác báo lỗi (.../wholesale-price/validate, status 400): skuIds vượt quá 500 mã mỗi lượt gọi"):
// route POST /preview (routes/dsmartWholesalePrice.js) gửi THẲNG toàn bộ custId/skuId PHÂN BIỆT của file
// (không giới hạn số dòng) trong ĐÚNG 1 lượt gọi — đối tác giới hạn tối đa N mã/trường mỗi lượt gọi, file
// lớn hơn ngưỡng mã PHÂN BIỆT (dù số DÒNG có thể ít hơn nếu trùng mã) là lập tức bị 400. Chia nhỏ CẢ
// custIds LẪN skuIds thành từng đợt tối đa VALIDATE_CHUNK_SIZE mã — CHỈ khi 1 trong 2 trường vượt ngưỡng
// mới tách lượt gọi RIÊNG cho từng trường (field còn lại để rỗng — API đã chấp nhận mảng rỗng từ trước,
// xem checkDealerAndSkuDef()/lib/dsmartSqlClient.js gọi với skuIds:[] khi chỉ cần tra custId), giữ nguyên
// 1 lượt gọi gộp như cũ cho trường hợp thông thường (cả 2 đều trong hạn mức) để không tốn thêm round-trip
// không cần thiết.
// NÂNG NGƯỠNG (12/2026, đối tác xác nhận nâng giới hạn từ 500 lên 2000 mã/trường/lượt gọi) — chỉ đổi đúng
// hằng số dưới đây, toàn bộ logic chia nhỏ/gộp kết quả ở trên giữ nguyên không đổi.
const VALIDATE_CHUNK_SIZE = 2000;
function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
async function validateCustAndSkuViaApi({ custIds, skuIds }, cfg) {
  custIds = custIds || [];
  skuIds = skuIds || [];
  const custResults = {};
  const skuResults = {};
  if (custIds.length <= VALIDATE_CHUNK_SIZE && skuIds.length <= VALIDATE_CHUNK_SIZE) {
    const data = await callExternalApi(cfg, '/wholesale-price/validate', { custIds, skuIds });
    Object.assign(custResults, data.custResults || {});
    Object.assign(skuResults, data.skuResults || {});
  } else {
    for (const chunk of chunkArray(custIds, VALIDATE_CHUNK_SIZE)) {
      const data = await callExternalApi(cfg, '/wholesale-price/validate', { custIds: chunk, skuIds: [] });
      Object.assign(custResults, data.custResults || {});
    }
    for (const chunk of chunkArray(skuIds, VALIDATE_CHUNK_SIZE)) {
      const data = await callExternalApi(cfg, '/wholesale-price/validate', { custIds: [], skuIds: chunk });
      Object.assign(skuResults, data.skuResults || {});
    }
  }
  const validCustIds = new Set(Object.keys(custResults).filter(id => custResults[id]?.valid === true));
  const skuDefErrors = new Map(Object.entries(skuResults).map(([id, r]) => [
    id, r?.valid === true ? null : (r?.reason || `Mã Sản Phẩm "${id}" không hợp lệ theo API đối tác`)
  ]));
  return { validCustIds, skuDefErrors };
}

module.exports = {
  applyPriceViaApi, deletePriceViaApi, testExternalApiConnection, validateCustAndSkuViaApi,
  DsmartApiConfigError, DsmartApiError, VALIDATE_CHUNK_SIZE
};
