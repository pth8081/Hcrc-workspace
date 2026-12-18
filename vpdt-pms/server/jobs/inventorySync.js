// jobs/inventorySync.js — Đồng bộ nền "Tồn Kho Hệ Thống" (API BRGMART, tài liệu v1.1 10/2026) cho Đối
// Chiếu Kệ & Tồn Kho (Kiểm Soát Hàng Hóa, Vận Hành). API trả về TOÀN BỘ siêu thị trong 1 lần gọi (có
// phân trang, xem lib/inventoryApiClient.js) — job này tự lấy hết, gom theo maDiem rồi LƯU VÀO
// dbo.SystemInventorySnapshots (qua lib/inventorySnapshotStore.js — mỗi Mã Điểm 1 dòng riêng, xem chú
// thích đầy đủ ở file đó + CREATE TABLE tương ứng ở sql/schema.sql). routes/shelfStock.js (GET
// /system-inventory) đọc dữ liệu này theo ĐÚNG maDiem đã tra từ dept người gọi — dữ liệu không tự nó
// biết gì về user/dept, chỉ là 1 bảng tra theo maDiem.
//
// LÝ DO CHUYỂN TỪ CACHE RAM SANG CSDL (v28.84, người dùng phát hiện + yêu cầu): server chạy PM2 cluster
// mode (ecosystem.config.js, instances:'max' — nhiều tiến trình Node song song, 1 tiến trình/lõi CPU),
// nhưng job đồng bộ CHỈ chạy ở ĐÚNG 1 tiến trình (isSchedulerInstance, xem server.js — tránh gọi API đối
// tác lặp N lần/chu kỳ). Khi cache còn nằm trong Map RAM của tiến trình đó, các tiến trình worker KHÁC
// (KHÔNG BAO GIỜ tự chạy job) sẽ mãi mãi không có dữ liệu trong Map RIÊNG của chúng — người dùng bị PM2
// định tuyến vào 1 trong các tiến trình đó sẽ LUÔN thấy "Chưa có dữ liệu tồn kho hệ thống" dù đồng bộ
// vẫn chạy đúng ở tiến trình #0 — đây là LỖI THẬT đang tồn tại trên production (không phải lý thuyết),
// chỉ không lộ rõ nếu người dùng tình cờ luôn được định tuyến vào đúng tiến trình #0. Lưu vào CSDL để MỌI
// tiến trình đọc chung 1 nguồn + sống sót qua restart/deploy.
//
// LÝ DO TÁCH KHỎI dbo.AppData SANG BẢNG RIÊNG (11/2026, sự cố production — xem VERSION.md v29.17/v29.19):
// thiết kế v28.84 gộp TOÀN BỘ ~650 nghìn dòng tồn kho của MỌI siêu thị vào 1 dòng JSON DUY NHẤT trong
// dbo.AppData — khi dữ liệu thật bắt đầu phình to (đối tác sửa lỗi maDiem, dữ liệu từ gần-rỗng thành đầy
// đủ), MỌI request GET /api/data (đọc chung bảng AppData) phải tải nguyên blob khổng lồ đó, gây nghẽn
// hàng loạt phiên SQL Server kéo theo requireAuth() timeout dây chuyền dù không liên quan tồn kho. Giờ
// mỗi Mã Điểm là 1 dòng ĐỘC LẬP (dbo.SystemInventorySnapshots) — đồng bộ 1 điểm không còn khoá/ảnh hưởng
// điểm khác, và không còn nằm trong vòng đọc chung GET /api/data. Giá trị của TỪNG Mã Điểm LUÔN bị GHI
// ĐÈ HOÀN TOÀN mỗi lần đồng bộ thành công (replaceSnapshot — không phải đọc-sửa-ghi từng phần) — đúng
// bản chất "tồn kho tại thời điểm hiện tại", KHÔNG giữ lịch sử, KHÔNG tích luỹ dung lượng theo thời gian.
//
// QUYẾT ĐỊNH THIẾT KẾ (chưa có đặc tả chính thức, nêu rõ để góp ý nếu cần đổi):
// - Chu kỳ đồng bộ: 20 phút/lần (trong khoảng 15-30 phút tài liệu khuyến nghị — khớp đúng độ trễ đồng bộ
//   15 phút của chính API, không gọi dồn dập, không để dữ liệu cũ quá lâu).
// - Chạy 1 lần NGAY lúc server khởi động (không chờ hết 20 phút đầu) — cùng khuôn mọi job nhắc hạn khác
//   trong server.js.
// - Lỗi xác thực (401/403, lib/inventoryApiClient.js InventoryApiAuthError): log cảnh báo RÕ + KHÔNG tự
//   retry ở job (đổi key/IP mới chạy lại được, retry vô ích) — vẫn tự chạy lại ở chu kỳ 20 phút kế tiếp
//   như thường (phòng trường hợp admin vừa sửa lại key/IP).
// - Lỗi mạng/server tạm thời: log cảnh báo, giữ NGUYÊN cache cũ (không xoá) để Đối Chiếu vẫn hiển thị
//   được số liệu gần nhất thay vì trống trơn — chỉ cập nhật "capNhatLuc" khi có dữ liệu mới thật.
//
// NGUỒN cấu hình (11/2026, theo yêu cầu người dùng "sao không cho cấu hình API tồn kho trên app, bắt
// buộc .env tôi không chủ động được") — ƯU TIÊN THEO THỨ TỰ:
//   1. AppData "inventoryApiConfig" (màn admin "🧺 Cấu Hình API Tồn Kho", module-hethong-tabs.js) — Base
//      URL + API Key do CHÍNH ADMIN tự nhập qua giao diện, mã hoá 2 chiều (lib/emailCrypto.js). Vì
//      nguồn này do admin tự đổi qua UI (không cần quyền truy cập file/server), bắt buộc kiểm tra SSRF
//      (lib/ssrfGuard.js) trước mỗi lượt gọi thật — admin bị chiếm tài khoản không thể lợi dụng đổi Base
//      URL để dò quét/rò rỉ API Key vào mạng nội bộ.
//   2. Biến môi trường BRGMART_INVENTORY_API_BASE_URL/BRGMART_INVENTORY_API_KEY (.env) — ĐƯỜNG LÙI giữ
//      nguyên cho môi trường đã cấu hình theo cách cũ trước đợt này; nguồn này do người triển khai server
//      gõ trực tiếp vào máy (không qua giao diện), không áp SSRF guard (mức tin cậy khác hẳn — cùng cách
//      lib/inventoryApiClient.js đã ghi chú từ đầu).
// Mục (1) "enabled !== true" hoặc thiếu baseUrl/apiKeyEnc thì bỏ qua, rơi về mục (2) như cũ.
const { fetchAllSystemInventory, InventoryApiAuthError } = require('../lib/inventoryApiClient');
const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { replaceSnapshot, getSnapshotMapForMaDiems, getSnapshotStats } = require('../lib/inventorySnapshotStore');
const { decryptSecret } = require('../lib/emailCrypto');
const { assertSafeExternalUrl } = require('../lib/ssrfGuard');

let lastSyncAttemptAt = null;
let lastSyncSuccessAt = null;
let lastSyncError = null;

// resolveInventoryApiCreds() — xem thứ tự ưu tiên ở chú thích đầu file. Trả { baseUrl, apiKey, source }
// hoặc null nếu CẢ 2 nguồn đều chưa cấu hình.
async function resolveInventoryApiCreds() {
  let cfg = null;
  try {
    cfg = await getAppDataValue('inventoryApiConfig');
  } catch (err) {
    // CSDL tạm thời không gọi được (hoặc key "inventoryApiConfig" chưa kịp seedDefaults() ở môi trường
    // vừa nâng cấp) — rơi về .env NGAY thay vì làm sập hẳn job, cùng tinh thần "lỗi mạng/server tạm thời
    // giữ nguyên cache cũ" ở đầu file (không để 1 sự cố đọc config biến thành mất luôn tính năng).
    console.error('⛔ jobs/inventorySync: không đọc được Cấu Hình API Tồn Kho từ CSDL, thử rơi về .env —', err.message);
  }
  if (cfg && cfg.enabled === true && cfg.baseUrl && cfg.apiKeyEnc) {
    try {
      return { baseUrl: cfg.baseUrl, apiKey: decryptSecret(cfg.apiKeyEnc), source: 'ui' };
    } catch (err) {
      console.error('⛔ jobs/inventorySync: không giải mã được API Key đã lưu qua Cấu Hình API Tồn Kho —', err.message);
      // Không rơi về .env ở nhánh này — admin ĐÃ bật qua UI nhưng dữ liệu hỏng, cần admin tự sửa lại
      // (vào Cấu Hình API Tồn Kho nhập lại key), không âm thầm dùng key .env khác ý admin.
      return null;
    }
  }
  if (process.env.BRGMART_INVENTORY_API_KEY && process.env.BRGMART_INVENTORY_API_KEY.trim()) {
    return {
      baseUrl: process.env.BRGMART_INVENTORY_API_BASE_URL || 'https://api.brgmart.vn',
      apiKey: process.env.BRGMART_INVENTORY_API_KEY,
      source: 'env'
    };
  }
  return null;
}

async function isInventoryApiConfigured() {
  return !!(await resolveInventoryApiCreds());
}

// writeInventorySyncStatus() — ghi lastSyncAt/lastSyncStatus/lastSyncMessage vào AppData "inventoryApiConfig"
// để màn Cấu Hình API Tồn Kho hiện được "Lần đồng bộ gần nhất" (cùng khuôn operationOrderApiConfig) — CHỈ
// ghi khi có cfg.enabled thật (nguồn UI đang dùng); đồng bộ qua nguồn .env (source 'env') thì không có gì
// để ghi lại (cfg rỗng mặc định, không có nút "Đồng Bộ Ngay" tương ứng ở UI đó). Lỗi ghi (VD key chưa
// seedDefaults() kịp) chỉ log, không chặn job.
async function writeInventorySyncStatus(status, message) {
  try {
    const cfg = await getAppDataValue('inventoryApiConfig');
    if (!cfg || cfg.enabled !== true) return;
    await withLockedAppDataValue('inventoryApiConfig', (current) => ({
      ...current, lastSyncAt: new Date().toISOString(), lastSyncStatus: status, lastSyncMessage: message
    }));
  } catch (err) {
    console.error('⛔ jobs/inventorySync: không ghi lại được trạng thái đồng bộ vào Cấu Hình API Tồn Kho —', err.message);
  }
}

// force=true (nút "🔄 Đồng Bộ Ngay") bỏ qua kiểm tra chu kỳ — chạy ngay bất kể lần đồng bộ trước cách đây
// bao lâu. force=false (job tự động định kỳ, xem server.js) tự so sánh lastSyncAt với
// inventoryApiConfig.syncIntervalMinutes (ĐÃ CHUYỂN từ chu kỳ CỐ ĐỊNH 20 phút hardcode sang admin TỰ CẤU
// HÌNH qua UI, 11/2026 — theo yêu cầu người dùng "api đối tác báo đồng bộ 2 phút 1 lần là quá nhiều,
// muốn control như đồng bộ đơn hàng dsmart") để KHÔNG gọi hệ thống ngoài dồn dập hơn chu kỳ admin đã
// cấu hình — job nền chạy tick cố định mỗi 5 phút (đủ mịn cho mọi giá trị syncIntervalMinutes hợp lý),
// hàm này tự quyết định có thực sự cần gọi ở tick đó không. CHỈ áp dụng cho nguồn 'ui' (cfg lưu
// syncIntervalMinutes) — nguồn 'env' (đường lùi cũ) không có khái niệm chu kỳ cấu hình được, vẫn chạy
// mỗi tick như trước (môi trường cũ chưa chuyển sang UI, không bị ảnh hưởng bởi thay đổi này).
async function syncSystemInventory({ force = false } = {}) {
  const creds = await resolveInventoryApiCreds();
  if (!creds) {
    // Log 1 lần/chu kỳ là đủ rõ — không spam nếu admin cố ý chưa cấu hình (VD môi trường dev/staging).
    console.warn('⚠️  jobs/inventorySync: chưa cấu hình API Tồn Kho (qua UI lẫn .env) — Đối Chiếu Tồn Kho Hệ Thống tạm vô hiệu hoá.');
    return { skipped: true };
  }
  if (!force && creds.source === 'ui') {
    // 11/2026 (theo yêu cầu người dùng: "Đối Chiếu phải tự cập nhật mới hơn, không chờ job nền") —
    // routes/shelfStock.js GET /system-inventory giờ TỰ gọi syncSystemInventory({force:false}) mỗi lần có
    // người mở tab Đối Chiếu, để không phải đợi tick nền 5 phút mới "để ý" là đã tới chu kỳ. Hệ quả: hàm
    // này có thể bị NHIỀU request (nhiều người dùng, nhiều tiến trình PM2 cluster) gọi GẦN NHƯ ĐỒNG THỜI
    // đúng lúc vừa tới chu kỳ — nếu chỉ ĐỌC lastSyncAt rồi mới quyết định gọi (như code cũ), tất cả đều
    // thấy "đã tới chu kỳ" và đều tự gọi thật ra đối tác cùng lúc, tái tạo đúng vấn đề "gọi dồn dập" mà
    // toàn bộ cơ chế chu kỳ này sinh ra để tránh. Fix: "giành chỗ" bằng 1 giao dịch khoá thật
    // (withLockedAppDataValue, UPDLOCK/HOLDLOCK — cùng khuôn chống race đã dùng cho
    // buildAutoWorkItemsFromEstimate()/estimate-submit) — cập nhật NGAY lastSyncAt TRƯỚC KHI thật sự gọi
    // API đối tác (vốn chậm, không giữ trong giao dịch khoá này) để request đến SAU thấy lastSyncAt đã
    // mới, tự bỏ qua, chỉ ĐÚNG 1 request thắng được quyền sync.
    let shouldSync = false;
    try {
      await withLockedAppDataValue('inventoryApiConfig', (cfg) => {
        if (!cfg || cfg.enabled !== true) return cfg; // phòng thủ — không nên vào nhánh này nếu !== 'ui'
        const intervalMs = (Number(cfg.syncIntervalMinutes) || 20) * 60 * 1000;
        const elapsedMs = cfg.lastSyncAt ? Date.now() - new Date(cfg.lastSyncAt).getTime() : Infinity;
        if (elapsedMs < intervalMs) return cfg; // chưa tới chu kỳ — không đổi gì, shouldSync giữ false
        shouldSync = true;
        return { ...cfg, lastSyncAt: new Date().toISOString() };
      });
    } catch (err) {
      // Không đọc/khoá được cấu hình (lỗi CSDL tạm thời) — vẫn tiếp tục đồng bộ như bình thường thay vì
      // chặn hẳn job (cùng tinh thần "lỗi đọc config rơi về chạy tiếp" ở resolveInventoryApiCreds()).
      console.error('⛔ jobs/inventorySync: không khoá được cấu hình để kiểm tra chu kỳ, vẫn tiếp tục đồng bộ —', err.message);
      shouldSync = true;
    }
    if (!shouldSync) {
      return { ok: true, skipped: true, message: 'Chưa tới chu kỳ đồng bộ tiếp theo.' };
    }
  }
  lastSyncAttemptAt = new Date();
  try {
    // allowPrivateRanges: true (11/2026, người dùng xác nhận Base URL BRGMART thật là domain NỘI BỘ
    // công ty, máy chủ VPDT + API đối tác cùng mạng nội bộ/VPN — mô hình triển khai on-premise bình
    // thường) — vẫn giữ chặn loopback/link-local/metadata cloud (xem lib/ssrfGuard.js), chỉ nới phần
    // RFC1918/CGNAT/ULA cho ĐÚNG nguồn 'ui' (admin tự xác nhận qua Cấu Hình API Tồn Kho).
    if (creds.source === 'ui') await assertSafeExternalUrl(creds.baseUrl, { allowPrivateRanges: true });

    const { rows, pagesFetched } = await fetchAllSystemInventory({ baseUrl: creds.baseUrl, apiKey: creds.apiKey, pageSize: 1000 });

    const grouped = new Map();
    for (const row of rows) {
      // .slice(0, 50) phòng thủ (12/2026, khuyến nghị agent review độc lập sau hotfix cột Ngay của
      // jobs/salesQuantitySync.js — cùng lớp lỗi: cột MaDiem (PRIMARY KEY) là NVARCHAR(50), dữ liệu thô
      // từ đối tác về lý thuyết có thể dài hơn khai báo) — vô hại với dữ liệu thật hiện tại (luôn ngắn).
      const maDiem = row && row.maDiem ? String(row.maDiem).slice(0, 50) : '';
      if (!maDiem) continue;
      if (!grouped.has(maDiem)) grouped.set(maDiem, []);
      grouped.get(maDiem).push(row);
    }
    const fetchedAt = new Date();
    const byMaDiem = {};
    for (const [maDiem, maDiemRows] of grouped) {
      const capNhatLuc = maDiemRows.reduce((latest, r) => (r.capNhatLuc && (!latest || r.capNhatLuc > latest)) ? r.capNhatLuc : latest, null);
      byMaDiem[maDiem] = { rows: maDiemRows, capNhatLuc };
    }
    // GHI ĐÈ HOÀN TOÀN — snapshot cũ (nếu có) bị thay thế trọn vẹn bởi lần đồng bộ mới này, đúng bản
    // chất "tồn kho tại thời điểm hiện tại" (xem chú thích đầu file). Chỉ ghi khi CHẮC CHẮN có dữ liệu
    // mới (đã qua khỏi mọi bước fetch/parse phía trên không lỗi) — lỗi ở bất kỳ bước nào trước đó nhảy
    // thẳng xuống catch(), KHÔNG chạy tới dòng này, nên snapshot cũ trong CSDL giữ nguyên như cam kết.
    // Mỗi Mã Điểm là 1 dòng riêng (dbo.SystemInventorySnapshots, xem lib/inventorySnapshotStore.js) —
    // KHÔNG còn ghi đè 1 dòng AppData khổng lồ duy nhất như trước v29.19.
    await replaceSnapshot(byMaDiem, fetchedAt);
    lastSyncSuccessAt = fetchedAt;
    lastSyncError = null;
    const message = `Đồng bộ thành công — ${rows.length} dòng, ${grouped.size} siêu thị, ${pagesFetched} trang.`;
    console.log(`✅ jobs/inventorySync: ${message}`);
    await writeInventorySyncStatus('SUCCESS', message);
    return { ok: true, rowCount: rows.length, storeCount: grouped.size, pagesFetched };
  } catch (err) {
    lastSyncError = err.message;
    if (err instanceof InventoryApiAuthError) {
      console.error('⛔ jobs/inventorySync: lỗi xác thực API Tồn Kho (kiểm tra lại API Key/IP đã đăng ký) —', err.message);
    } else {
      console.error('⛔ jobs/inventorySync: lỗi đồng bộ (giữ nguyên cache cũ) —', err.message);
    }
    await writeInventorySyncStatus('FAILED', err.message);
    return { ok: false, error: err.message };
  }
}

// Đọc snapshot theo ĐÚNG maDiem — route gọi hàm này SAU KHI đã tự tra maDiem từ dept người gọi (KHÔNG
// bao giờ nhận maDiem trực tiếp từ client, xem routes/shelfStock.js). getSnapshotMapForMaDiems() (TTL
// vài giây + tự phát/nhận tín hiệu xoá cache qua PM2 IPC khi có tiến trình khác ghi — xem
// lib/inventorySnapshotStore.js) lọc THẲNG ở SQL theo đúng Mã Điểm cần, không còn tải hết snapshot của
// MỌI siêu thị khác rồi lọc bằng JS như thiết kế AppData cũ (v29.19).
//
// NHIỀU Mã Điểm cách nhau dấu phẩy (11/2026, theo yêu cầu người dùng — "tôi gộp 2 chi nhánh vào thành 1
// và tôi nhập mã điểm cách nhau dấu phẩy thì tồn kho lấy gộp đúng không?", đúng tình huống sáp nhập 2
// siêu thị cũ về chung 1 Mã Điểm API tra cứu): `storeExternalCodes[dept]` có thể là "217" (1 mã, như cũ)
// hoặc "217,305" (nhiều mã, admin tự gõ ở Danh Mục Siêu Thị) — tách theo dấu phẩy, bỏ khoảng trắng/rỗng/
// trùng, gộp TOÀN BỘ "rows" của từng mã lại (LIỆT KÊ RIÊNG từng dòng, KHÔNG cộng dồn số lượng cùng SKU —
// xác nhận của người dùng, tránh đoán sai cấu trúc cột số lượng của đối tác mà cộng nhầm). Thiếu dữ liệu
// snapshot cho 1 trong các mã (VD vừa đổi mã, chưa kịp đồng bộ lại) không chặn hẳn — vẫn gộp được phần
// mã nào ĐÃ có, chỉ trả null (404 như cũ) khi KHÔNG mã nào có dữ liệu.
async function getSystemInventoryForMaDiem(maDiemRaw) {
  if (!maDiemRaw) return null;
  const codes = [...new Set(String(maDiemRaw).split(',').map(s => s.trim()).filter(Boolean))];
  if (!codes.length) return null;
  const map = await getSnapshotMapForMaDiems(codes);
  const entries = codes.map(c => map[c]).filter(Boolean);
  if (!entries.length) return null;
  if (entries.length === 1) return entries[0];
  const rows = entries.flatMap(e => e.rows || []);
  const capNhatLuc = entries.reduce((latest, e) => (e.capNhatLuc && (!latest || e.capNhatLuc > latest)) ? e.capNhatLuc : latest, null);
  const fetchedAt = entries.reduce((latest, e) => (e.fetchedAt && (!latest || e.fetchedAt > latest)) ? e.fetchedAt : latest, null);
  return { rows, capNhatLuc, fetchedAt };
}

async function getInventorySyncStatus() {
  const stats = await getSnapshotStats();
  return {
    configured: await isInventoryApiConfigured(),
    lastSyncAttemptAt, lastSyncSuccessAt, lastSyncError,
    cachedStoreCount: stats.storeCount
  };
}

module.exports = {
  syncSystemInventory, getSystemInventoryForMaDiem, getInventorySyncStatus, isInventoryApiConfigured,
  // resolveInventoryApiCreds — export riêng cho test (tests/test-inventory-api-config.js), để kiểm tra
  // đúng nguồn/giá trị được chọn (UI hay .env) mà không cần dựng 1 server HTTP public thật (Base URL
  // local test server luôn là 127.0.0.1, bị chính SSRF guard coi là nội bộ — không đại diện đúng cho
  // trường hợp domain BRGMART thật).
  resolveInventoryApiCreds
};
