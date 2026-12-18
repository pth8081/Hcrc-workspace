// jobs/salesQuantitySync.js — Đồng bộ nền "Số Lượng Bán HÔM NAY" (API BRGMART, tài liệu 12/2026) cho
// "Kiểm Soát Hàng Hóa" (Vận Hành) — "📷 Ghi Nhận"/"📅 Hạn Sử Dụng"/"🔔 Ngưỡng Tồn" đọc snapshot này qua
// routes/shelfStock.js (GET /sales-quantity). Mirror ĐÚNG khuôn jobs/inventorySync.js (xem chú thích đầy
// đủ ở file đó) — KHÁC Ở 2 ĐIỂM:
//   1. TÁI DÙNG NGUYÊN resolveInventoryApiCreds() (cùng Base URL/API Key đã cấu hình cho Tồn Kho — tài
//      liệu đối tác xác nhận CÙNG 1 cổng `api.brgmart.vn/api/v1/reports/...`, chỉ khác đường dẫn báo cáo)
//      — KHÔNG có màn cấu hình/admin riêng cho Số Lượng Bán, cũng KHÔNG ghi trạng thái đồng bộ vào
//      AppData riêng (đơn giản hoá — tính năng phụ trợ, không cần màn "Cấu Hình" + nút "Đồng Bộ Ngay"
//      riêng như Tồn Kho).
//   2. Chu kỳ đồng bộ CỐ ĐỊNH 20 phút (KHÔNG cho admin tự cấu hình qua UI như Tồn Kho) — dùng 1 khoá
//      AppData riêng "salesQuantitySyncState" (chỉ {lastSyncAt}) qua withLockedAppDataValue() để "giành
//      chỗ" chống nhiều tiến trình PM2 cluster/nhiều request cùng gọi đối tác 1 lúc, mirror ĐÚNG cơ chế
//      race-safe của syncSystemInventory() — KHÔNG cần robust hơn vì đây chỉ là optimization tần suất
//      gọi, không phải dữ liệu join-critical.
const { fetchSalesQuantityReport, SalesQuantityApiAuthError } = require('../lib/salesQuantityApiClient');
const { replaceSalesQuantitySnapshot, getSalesQuantitySnapshotStats } = require('../lib/salesQuantitySnapshotStore');
const { withLockedAppDataValue } = require('../lib/appData');
const { assertSafeExternalUrl } = require('../lib/ssrfGuard');
// TÁI DÙNG resolveInventoryApiCreds() — xem chú thích đầu file. Require TRỄ bên trong hàm sẽ không cần
// thiết ở đây (không có vòng lặp require giữa 2 file jobs/*.js) nên require thẳng ở top như các import
// khác.
const { resolveInventoryApiCreds } = require('./inventorySync');

const SYNC_INTERVAL_MS = 20 * 60 * 1000; // 20 phút — cùng mặc định với Tồn Kho, không cho cấu hình riêng.

let lastSyncAttemptAt = null;
let lastSyncSuccessAt = null;
let lastSyncError = null;

function localDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function shouldSyncNow(force) {
  if (force) return true;
  let should = false;
  try {
    await withLockedAppDataValue('salesQuantitySyncState', (cur) => {
      const state = cur || {};
      const elapsedMs = state.lastSyncAt ? Date.now() - new Date(state.lastSyncAt).getTime() : Infinity;
      if (elapsedMs < SYNC_INTERVAL_MS) return state; // chưa tới chu kỳ — giữ nguyên, should = false
      should = true;
      return { ...state, lastSyncAt: new Date().toISOString() };
    });
  } catch (err) {
    // Lỗi đọc/khoá CSDL tạm thời — vẫn tiếp tục đồng bộ thay vì chặn hẳn job (cùng tinh thần
    // jobs/inventorySync.js::syncSystemInventory()).
    console.error('⛔ jobs/salesQuantitySync: không khoá được trạng thái chu kỳ, vẫn tiếp tục đồng bộ —', err.message);
    should = true;
  }
  return should;
}

// force=true (gọi từ route khi có người mở tab) bỏ qua kiểm tra chu kỳ. force=false (tick nền server.js)
// tự so chu kỳ 20 phút qua shouldSyncNow().
async function syncTodaySalesQuantity({ force = false } = {}) {
  const creds = await resolveInventoryApiCreds();
  if (!creds) {
    console.warn('⚠️  jobs/salesQuantitySync: chưa cấu hình API đối tác (qua UI Cấu Hình API Tồn Kho lẫn .env) — Số Lượng Bán tạm vô hiệu hoá.');
    return { skipped: true };
  }
  if (!(await shouldSyncNow(force))) {
    return { ok: true, skipped: true, message: 'Chưa tới chu kỳ đồng bộ tiếp theo.' };
  }
  lastSyncAttemptAt = new Date();
  try {
    if (creds.source === 'ui') await assertSafeExternalUrl(creds.baseUrl, { allowPrivateRanges: true });

    const today = localDateStr(new Date());
    const { rows, pagesFetched } = await fetchSalesQuantityReport({
      baseUrl: creds.baseUrl, apiKey: creds.apiKey, dateFrom: today, dateTo: today, pageSize: 1000
    });

    // Gộp theo Mã Điểm -> {maHang: soLuongBan} — CỘNG DỒN phòng trường hợp đối tác trả nhiều dòng cho
    // cùng maHang/maDiem/ngay (tài liệu khẳng định 1 dòng/tổ hợp, nhưng cộng dồn phòng thủ vẫn an toàn —
    // cùng tinh thần aggregateSystemInventoryRowsByMaHang(), lib/shelfInventoryAggregate.js).
    const byMaDiem = {};
    for (const row of rows) {
      const maDiem = row && row.maDiem ? String(row.maDiem) : '';
      const maHang = row && row.maHang ? String(row.maHang) : '';
      if (!maDiem || !maHang) continue;
      if (!byMaDiem[maDiem]) byMaDiem[maDiem] = { byMaHang: {}, ngay: row.ngay || today };
      byMaDiem[maDiem].byMaHang[maHang] = (byMaDiem[maDiem].byMaHang[maHang] || 0) + (Number(row.soLuongBan) || 0);
    }
    const fetchedAt = new Date();
    await replaceSalesQuantitySnapshot(byMaDiem, fetchedAt);
    lastSyncSuccessAt = fetchedAt;
    lastSyncError = null;
    const storeCount = Object.keys(byMaDiem).length;
    console.log(`✅ jobs/salesQuantitySync: Đồng bộ thành công — ${rows.length} dòng, ${storeCount} siêu thị, ${pagesFetched} trang.`);
    return { ok: true, rowCount: rows.length, storeCount, pagesFetched };
  } catch (err) {
    lastSyncError = err.message;
    if (err instanceof SalesQuantityApiAuthError) {
      console.error('⛔ jobs/salesQuantitySync: lỗi xác thực API (kiểm tra lại BRGMART đã bật quyền gọi báo cáo "san-luong-ban-sku" cho API Key chưa) —', err.message);
    } else {
      console.error('⛔ jobs/salesQuantitySync: lỗi đồng bộ (giữ nguyên cache cũ) —', err.message);
    }
    return { ok: false, error: err.message };
  }
}

async function getSalesQuantitySyncStatus() {
  const stats = await getSalesQuantitySnapshotStats();
  return {
    configured: !!(await resolveInventoryApiCreds()),
    lastSyncAttemptAt, lastSyncSuccessAt, lastSyncError,
    cachedStoreCount: stats.storeCount
  };
}

module.exports = { syncTodaySalesQuantity, getSalesQuantitySyncStatus };
