// lib/dsmartSqlClient.js — kết nối SQL Server RIÊNG tới hệ thống DSmart16 Trung Tâm (CSDL BÊN NGOÀI,
// KHÔNG phải CSDL app này — db.js) để ghi/sửa/xoá trực tiếp bảng CSPRICE, phục vụ tính năng Hỗ Trợ IT >
// "💰 Cài Đặt Giá Bán Buôn" (12/2026, theo yêu cầu người dùng). Thông tin kết nối đọc qua
// lib/dsmartPriceConfigStore.js (admin tự nhập qua màn Cấu Hình riêng, mật khẩu mã hoá 2 chiều).
//
// MAPPING CỘT (người dùng xác nhận trực tiếp qua trao đổi, KHÔNG đoán):
//   Mã Khách B2B -> CUST_ID   |  Mã Sản Phẩm -> SKU_ID  |  Giá Sản Phẩm -> WSPRICE
//   Ngày Bắt Đầu -> FR_DATE   |  Ngày Kết Thúc -> TO_DATE
//
// KHOÁ TỰ NHIÊN, KHÔNG PHẢI ID TỰ TĂNG (12/2026, PHÁT HIỆN LẦN 2 — đợt vá trước giả định CSPRICE "có cột
// ID tự tăng" vẫn SAI): người dùng gửi ảnh chụp thật nút "🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE" — CSPRICE
// HOÀN TOÀN KHÔNG CÓ cột identity/auto-increment nào (23 cột, không cột nào là identity). Tra `sys.
// identity_columns` trả về RỖNG — không phải lỗi dò tên cột sai như lần trước, mà bảng này THỰC SỰ dùng
// KHOÁ TỰ NHIÊN (composite key) nhiều cột, không có surrogate key riêng.
//
// KHOÁ CHÍNH THẬT CHỈ 2 CỘT (12/2026, LỖI THẬT PRODUCTION LẦN 5 — SỬA LẠI GIẢ ĐỊNH LẦN 2 Ở TRÊN): người
// dùng thử "Thêm Giá Mới" lại cho CUST_ID/SKU_ID đã từng ghi (dòng lỗi Lần 3 để lại) và gặp lỗi THẬT: "
// Violation of PRIMARY KEY constraint 'PK_CSPRICE'. Cannot insert duplicate key... The duplicate key value
// is (240000000001, 296019310000)." — chỉ 2 giá trị, đúng 2 cột. Người dùng tự chạy câu truy vấn
// `sys.indexes`/`sys.index_columns` đối chiếu PK_CSPRICE qua SSMS (ảnh chụp thật) xác nhận: PK_CSPRICE =
// (CUST_ID, SKU_ID) — CHỈ 2 CỘT, không phải tổ hợp 7 cột suy luận ở Lần 2 (suy luận đó SAI — may mắn KHÔNG
// gây sửa/xoá nhầm dòng khác nhờ lớp an toàn "khớp >1 dòng -> rollback", nhưng khiến INSERT 1 dòng ĐÃ CÓ
// báo lỗi thay vì ghi đè đúng ý).
//
// Ý NGHĨA NGHIỆP VỤ QUAN TRỌNG (sửa lại hiểu nhầm trước đây): CSPRICE KHÔNG PHẢI bảng "lịch sử giá nhiều
// dòng/1 cặp khách+SP phân biệt bởi FR_DATE/TO_DATE" — mỗi cặp (CUST_ID, SKU_ID) CHỈ CÓ ĐÚNG 1 DÒNG DUY
// NHẤT tại một thời điểm (PK ép buộc). "Thêm Giá Mới" cho 1 cặp ĐÃ CÓ dòng thực chất là THAY THẾ/GHI ĐÈ giá
// hiện có, không phải thêm 1 dòng lịch sử mới — xem tryOverwriteExistingRow() bên dưới (thử GHI ĐÈ TRƯỚC
// theo đúng khuôn upsert chuẩn, KHÔNG cần người dùng tự xoá dòng cũ qua SSMS trước).
//
// insertWholesalePrice()/updateWholesalePrice()/deleteWholesalePrice() bên dưới dùng KHOÁ TỰ NHIÊN THẬT
// NATURAL_KEY_COLUMNS = (CUST_ID, SKU_ID) — ĐÃ SỬA từ tổ hợp 7 cột sai ở Lần 2 xuống đúng 2 cột theo PK
// thật xác nhận ở trên.
//
// KHÔNG DÙNG CÂU SELECT NÀO TRÊN DỮ LIỆU CSPRICE (12/2026, LỖI THẬT PRODUCTION LẦN 3 — người dùng thử lại
// gặp đúng lỗi "The SELECT permission was denied on the object 'CSPRICE'..."): tài khoản SQL dùng cho
// tính năng này CHỈ được GRANT INSERT/UPDATE/DELETE, KHÔNG có SELECT trên CSPRICE (đúng nguyên tắc
// least-privilege đã thống nhất lúc tạo tài khoản). Toàn bộ thao tác đọc lại khoá tự nhiên (sau Thêm/Sửa)
// VÀ việc phát hiện khớp >1 dòng (an toàn chống sửa/xoá nhầm) đều dùng `OUTPUT INSERTED.*`/
// `OUTPUT DELETED.*` NGAY TRÊN câu INSERT/UPDATE/DELETE (đọc trực tiếp từ thao tác ghi, KHÔNG phải 1 câu
// SELECT độc lập) — chỉ cần đúng quyền ghi đã có sẵn, không cần xin thêm quyền SELECT nào. updateWholesalePrice()/
// deleteWholesalePrice() chạy trong 1 TRANSACTION (sql.Transaction): nếu OUTPUT cho thấy khớp NHIỀU HƠN 1
// dòng (khoá suy luận không còn duy nhất) thì ROLLBACK NGAY để HOÀN TÁC, không để sót thay đổi trên dòng
// của khách/sản phẩm khác; khớp đúng 1 dòng mới COMMIT. Khoá tự nhiên này lưu lại (dsmartKey) vào
// dbo.DsmartWholesalePriceEntries (mirror nội bộ) để Sửa/Xoá sau này khớp lại.
//
// RỦI RO CÒN TỒN ĐỌNG (nêu rõ, không giấu): nếu suy luận khoá tự nhiên ở trên KHÔNG đúng 100% ý đồ thiết
// kế thật của DSmart (VD TO_DATE không thực sự là 1 phần khoá phân biệt), lớp an toàn (OUTPUT phát hiện
// >1 dòng -> rollback) sẽ TỰ CHẶN và báo lỗi rõ ràng thay vì âm thầm sửa/xoá sai — nhưng vẫn khuyến nghị
// đội IT dùng nút "🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE" (đã mở rộng hiển thị PRIMARY KEY/UNIQUE INDEX khai
// báo thật trên CSPRICE nếu có) để xác nhận lại với đội DSmart/DBA trước khi dùng thật diện rộng. Lưu ý:
// `INSERT ... OUTPUT INSERTED.*` là 1 câu lệnh DUY NHẤT (SQL Server tự coi là 1 giao dịch ngầm) — nếu lỗi
// (kể cả lỗi ở chính mệnh đề OUTPUT) thì TOÀN BỘ câu lệnh tự rollback, không còn tình trạng "đã ghi xong
// nhưng báo lỗi ở bước xác nhận sau" như bản vá SELECT-based trước đó.
//
// PHẠM VI AN TOÀN: mọi câu lệnh dưới đây đều dùng THAM SỐ HOÁ (sql.Request().input(), KHÔNG BAO GIỜ nối
// chuỗi giá trị người dùng trực tiếp vào SQL) — chống SQL injection đúng chuẩn đã áp dụng xuyên suốt
// toàn bộ hệ thống (xem db.js/lib/recordStore.js).
const sql = require('mssql');
const { getRawConfig, decryptSecret, getPriceOperationMode, getExternalApiConfig } = require('./dsmartPriceConfigStore');
const storeConnStore = require('./dsmartStorePriceConnectionsStore');
const { applyPriceViaApi, deletePriceViaApi, validateCustAndSkuViaApi } = require('./dsmartPriceExternalApiClient');
const { HttpError } = require('./httpErrors');

let cachedPool = null;
let cachedSignature = null;

// FAN-OUT XUỐNG TỪNG SIÊU THỊ (12/2026, theo yêu cầu người dùng: "tôi muốn cài đặt giá đến tận máy chủ
// db của siêu thị... khi tôi thay đổi như xóa, sửa nó cũng truyền xuống tất cả các siêu thị" — thay vì
// chờ cơ chế đồng bộ ngoài (tool bên ngoài, theo sự kiện lưu của phần mềm DSmart desktop) mà hệ thống
// này KHÔNG kiểm soát/trigger được, xem điều tra dài ở lịch sử trao đổi trước đó). CÁCH LÀM: sau khi ghi
// THÀNH CÔNG vào CSPRICE DSmart16 Trung Tâm (HO) như cũ, lặp lại ĐÚNG CÙNG thao tác (ghi/sửa/xoá) trên
// pool riêng của MỖI siêu thị đang Enabled=1 (dbo.DsmartStorePriceConnections) — tái dùng NGUYÊN các hàm
// writePriceToPool()/updatePriceInPool()/deletePriceInPool() pool-agnostic bên dưới, không viết lại 2 bộ
// logic khác nhau cho HO và siêu thị (tránh lệch công thức ghi CSPRICE như các lỗi Lần 1-6 đã gặp ở HO).
//
// XỬ LÝ LỖI (12/2026, người dùng xác nhận rõ): 1 siêu thị lỗi (mất mạng, SQL Server tạm không phản hồi)
// KHÔNG chặn/rollback thao tác ở HO (đã commit xong, không hoàn tác) VÀ KHÔNG chặn các siêu thị khác —
// chạy ĐỘC LẬP, báo rõ TỪNG siêu thị thành công/lỗi ngay trong response để IT tự biết siêu thị nào cần
// áp lại. Không có hàng đợi/tự động thử lại (v1, theo yêu cầu người dùng — đơn giản hơn, nâng cấp sau
// nếu cần). Đọc danh sách siêu thị LỖI (VD mất kết nối CSDL app) cũng KHÔNG chặn thao tác HO đã xong —
// trả storeResults rỗng kèm storeFanOutError để UI tự báo rõ.
const storePoolCache = new Map(); // storeId -> { pool, signature }

function storeConfigSignature(store) {
  return [store.host, store.port, store.database, store.user, store.passwordEnc].join('|');
}

async function getStorePool(store) {
  const sig = storeConfigSignature(store);
  const cached = storePoolCache.get(store.id);
  if (cached && cached.signature === sig) return cached.pool;
  if (cached) {
    try { await cached.pool.close(); } catch (_) { /* phớt lờ lỗi đóng pool cũ */ }
    storePoolCache.delete(store.id);
  }
  let password;
  try {
    password = decryptSecret(store.passwordEnc);
  } catch (err) {
    throw new DsmartConfigError(`Không giải mã được mật khẩu đã lưu cho siêu thị "${store.storeCode}" — vào Cấu Hình Kết Nối Siêu Thị nhập lại mật khẩu.`);
  }
  const pool = new sql.ConnectionPool({
    server: store.host,
    port: store.port || 1433,
    database: store.database,
    user: store.user,
    password,
    options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
    // max: 3 -> 8 -> REVERT VỀ 3 (12/2026): thử tăng lên 8 cùng đợt APPLY_ROW_CONCURRENCY 5->20, nhưng
    // người dùng báo cáo THẬT ngay sau đó — áp dụng cho ÍT siêu thị (1 siêu thị) khiến CẢ 20 dòng dồn kết
    // nối vào ĐÚNG 1 pool này, timeout hàng loạt ("Timeout: Request failed to complete in 15000ms") dù đã
    // tăng lên 8. REVERT về 3 (mức an toàn đã chạy ổn định lâu dài) cùng lúc với revert
    // APPLY_ROW_CONCURRENCY về 5 (routes/dsmartWholesalePrice.js) — xem chú thích đầy đủ tại đó.
    pool: { max: 3, min: 0, idleTimeoutMillis: 30000 },
    requestTimeout: 15000,
    connectionTimeout: 15000
  });
  try {
    await pool.connect();
  } catch (err) {
    throw new DsmartConfigError(`Không kết nối được tới siêu thị "${store.storeCode}" (${store.host}:${store.port}/${store.database}): ${err.message}`);
  }
  storePoolCache.set(store.id, { pool, signature: sig });
  return pool;
}

// LỖI THẬT production (12/2026, "Unexpected token '<'... đã ghi xong 400/719 dòng" TÁI DIỄN sau khi đã vá
// xong lỗi quét toàn bảng dsmartWholesalePriceEntries ở routes/dsmartWholesalePrice.js /apply — v31.88/89):
// nguyên nhân THẬT SỰ nằm ở ĐÂY, không phải ở bản vá trước. `fanOutToStores()` được gọi TUẦN TỰ cho TỪNG
// DÒNG trong vòng lặp /apply (xem routes/dsmartWholesalePrice.js, `await insertWholesalePrice(...)` trong
// `for` xử lý từng dòng) — với CONCURRENCY=5 cũ và 34 siêu thị đang Enabled=1 (xác nhận qua ảnh người dùng
// gửi "Tất Cả (34)"), MỖI DÒNG phải đợi 7 lượt tuần tự (34/5 làm tròn lên) round-trip mạng thật tới từng
// SQL Server riêng của từng siêu thị trước khi xử lý dòng kế tiếp — hoàn toàn ĐỘC LẬP với lỗi quét bảng đã
// vá (lỗi đó chỉ xảy ra khi `wasOverwrite`, còn cái này xảy ra ở MỌI dòng). Với file nhiều dòng, tổng thời
// gian cộng dồn dễ vượt `proxy_read_timeout 300s` (Nginx) dù lỗi quét bảng đã hết. Mỗi siêu thị có pool
// RIÊNG (`pool: { max: 3 }`, kết nối tới SQL Server RIÊNG của chính siêu thị đó, không chung hạ tầng với
// siêu thị khác) nên chạy đồng thời CẢ 34 không hề dồn quá tải lên bất kỳ 1 siêu thị nào — tăng hẳn
// ngưỡng lên để 1 lượt gộp đủ toàn bộ số siêu thị đang có (còn dư chỗ cho tăng trưởng), đổi 7 lượt tuần tự
// thành 1 lượt duy nhất mỗi dòng (giảm ~7 lần thời gian chờ mạng phần fan-out).
const STORE_FANOUT_CONCURRENCY = 40;

// fanOutToStores(operation, targetStoreIds): operation(pool) thực hiện ĐÚNG 1 thao tác ghi/sửa/xoá trên
// 1 pool — gọi LẶP LẠI cho từng siêu thị Enabled=1, chạy song song theo lô (không dồn quá nhiều kết nối
// cùng lúc).
//
// targetStoreIds (12/2026, theo yêu cầu người dùng: "cho phép tôi chọn hoặc là tất cả siêu thị, hoặc cho
// tôi chọn từng siêu thị" ở màn "1. Thêm Giá Mới"/"↩️ Dùng Lại"): null/undefined (mặc định, GIỮ NGUYÊN
// hành vi cũ trước khi có tính năng này) = fan-out xuống TOÀN BỘ siêu thị đang Enabled=1 tại THỜI ĐIỂM
// gọi (linh động — thêm siêu thị mới sau này vẫn tự nhận các lượt Sửa/Xoá sau đó của MỌI dòng "Tất Cả").
// Mảng id (kể cả rỗng = không siêu thị nào, chỉ ghi ở HO) = ĐÓNG BĂNG đúng danh sách đã chọn lúc "Thêm Giá
// Mới" — route gọi hàm này LUÔN truyền lại ĐÚNG giá trị đã lưu trên entry (routes/dsmartWholesalePrice.js)
// để "Sửa"/"Xoá" sau đó nhắm đúng những siêu thị đã từng nhận dòng này lúc Thêm, tránh báo lỗi "siêu thị
// CHƯA từng có dòng giá đó" nếu sau này có thêm siêu thị mới Enabled nhưng chưa từng được chọn cho dòng cụ
// thể này. LUÔN giao với danh sách đang Enabled=1 (siêu thị bị Tắt sau khi chọn thì vẫn KHÔNG nhận được,
// an toàn đúng ý nghĩa "Tắt" hiện có).
// LỖI THẬT production (12/2026, TÁI DIỄN LẦN 2 sau v31.90 — log Nginx xác nhận "upstream timed out
// (110)" THẬT trên /apply, KHÔNG phải crash/exception — Nhật Ký Lỗi Hệ Thống trống trơn đúng lúc đó):
// tăng STORE_FANOUT_CONCURRENCY (v31.90) giúp 1 lượt gộp đủ 34 siêu thị thành 1 đợt thay vì 7, nhưng
// KHÔNG giải quyết được trường hợp 1 (hoặc vài) siêu thị CHẬM/KHÔNG kết nối được kéo dài — getStorePool()
// KHÔNG nhớ gì về lần thất bại trước, nên MỖI DÒNG trong vòng lặp /apply lại tự trả giá ĐỦ
// connectionTimeout=15000ms cho ĐÚNG siêu thị đó, hàng trăm lần liên tiếp (200 dòng × 15s = 3000s, vượt xa
// 300s của Nginx dù chỉ 1 siêu thị có vấn đề tạm thời — các siêu thị khác vẫn ổn không giúp được gì vì
// Promise.all đợi ĐỦ cả lô mới qua dòng kế tiếp). Thêm bộ nhớ đệm "vừa lỗi" (storeFailureCooldown) — 1
// siêu thị vừa lỗi kết nối/thao tác thì BỎ QUA hẳn (không thử kết nối lại, trả ok:false NGAY LẬP TỨC) cho
// các dòng kế tiếp trong khoảng COOLDOWN, thay vì trả giá đủ timeout lại từ đầu mỗi dòng — tự xoá khỏi bộ
// nhớ đệm ngay khi có 1 lần thành công (phục hồi được là nhận lại ngay, không đợi hết cooldown).
const STORE_FAILURE_COOLDOWN_MS = 30000;
const storeFailureCooldown = new Map(); // storeId -> timestamp lần lỗi gần nhất
// STORE_SLOW_THRESHOLD_MS (12/2026, xem chú thích đầy đủ tại nhánh operation() thành công bên dưới) —
// quá nửa requestTimeout=15000ms vẫn còn room an toàn (không bắt nhầm 1 lần chậm bình thường do tải cao
// nhất thời), nhưng đủ thấp để bắt được đúng kịch bản "siêu thị LUÔN chậm gần kịch trần timeout".
const STORE_SLOW_THRESHOLD_MS = 8000;

async function fanOutToStores(operation, targetStoreIds) {
  let stores;
  try {
    stores = await storeConnStore.listRaw({ onlyEnabled: true });
  } catch (err) {
    return { storeResults: [], storeFanOutError: `Không đọc được danh sách kết nối siêu thị: ${err.message}` };
  }
  if (Array.isArray(targetStoreIds)) {
    const idSet = new Set(targetStoreIds.map(Number));
    stores = stores.filter(s => idSet.has(s.id));
  }
  const storeResults = [];
  for (let i = 0; i < stores.length; i += STORE_FANOUT_CONCURRENCY) {
    const chunk = stores.slice(i, i + STORE_FANOUT_CONCURRENCY);
    await Promise.all(chunk.map(async (store) => {
      const lastFailAt = storeFailureCooldown.get(store.id);
      if (lastFailAt != null && Date.now() - lastFailAt < STORE_FAILURE_COOLDOWN_MS) {
        storeResults.push({ storeId: store.id, storeCode: store.storeCode, storeName: store.storeName, ok: false, error: 'Vừa lỗi/chậm bất thường gần đây — tạm bỏ qua để tránh chờ lâu, sẽ tự thử lại ở dòng/lượt sau' });
        return;
      }
      // Cooldown CHỈ áp dụng cho lỗi KẾT NỐI (getStorePool() thất bại — mất mạng/sai mật khẩu/SQL Server
      // không phản hồi) — tách RIÊNG khỏi operation() để KHÔNG cooldown oan khi siêu thị kết nối TỐT
      // nhưng 1 dòng cụ thể lỗi vì lý do nghiệp vụ (VD "chưa từng có dòng này" lúc Sửa/Xoá) — siêu thị vẫn
      // hoàn toàn sẵn sàng nhận dòng KẾ TIẾP ngay, không có gì phải chờ.
      let pool;
      try {
        pool = await getStorePool(store);
        storeFailureCooldown.delete(store.id);
      } catch (err) {
        storeFailureCooldown.set(store.id, Date.now());
        storeResults.push({ storeId: store.id, storeCode: store.storeCode, storeName: store.storeName, ok: false, error: err.message || 'Lỗi không xác định' });
        return;
      }
      try {
        const opStartedAt = Date.now();
        await operation(pool);
        // LỖI THẬT PRODUCTION đã vá (12/2026, người dùng báo "chạy cho 1 siêu thị và 2 siêu thị thì đều
        // ổn, nhưng khi chọn Tất Cả (34) thì lỗi ngay ở lượt ĐẦU TIÊN" — "Unexpected token '<'...", tức
        // Nginx timeout y hệt các lần trước, dù 50 dòng/lượt đã an toàn với vài siêu thị): cooldown ở trên
        // CHỈ áp dụng khi operation() THẤT BẠI (ETIMEOUT/lỗi kết nối) — nếu 1 siêu thị LUÔN THÀNH CÔNG
        // nhưng cứ mất gần hết `requestTimeout=15000ms` MỖI LẦN (mạng/VPN tới siêu thị đó chậm thật sự,
        // KHÔNG đủ chậm để ném lỗi ETIMEOUT), nó KHÔNG BAO GIỜ bị cooldown — chọn "1-2 siêu thị" cụ thể
        // (không trúng siêu thị chậm này) thì nhanh/ổn, nhưng chọn "Tất Cả" THÌ CHẮC CHẮN LUÔN gồm siêu thị
        // chậm đó, nên MỖI DÒNG trong lượt lại tự trả giá gần 15s cho ĐÚNG siêu thị này — 50 dòng/lượt ×
        // ~14s đã đủ vượt xa 300s của Nginx ngay ở lượt ĐẦU TIÊN (khớp đúng báo cáo: 0/906 dòng, dừng ở
        // lượt 1/19). Nay đo luôn THỜI GIAN operation() THÀNH CÔNG mất bao lâu — nếu vượt
        // STORE_SLOW_THRESHOLD_MS (quá nửa requestTimeout, đủ bất thường để coi là "chậm nguy hiểm"), áp
        // CÙNG cơ chế cooldown như lỗi thật (dòng NÀY vẫn ghi thật THÀNH CÔNG, không mất dữ liệu — chỉ các
        // dòng KẾ TIẾP trong cùng lượt/cùng cooldown mới bị bỏ qua nhanh, và sẽ tự ghi bù qua hàng đợi tự
        // động thử lại — xem retryQueueStore.enqueueFailedStores() ở routes/dsmartWholesalePrice.js).
        const opDurationMs = Date.now() - opStartedAt;
        if (opDurationMs >= STORE_SLOW_THRESHOLD_MS) storeFailureCooldown.set(store.id, Date.now());
        storeResults.push({ storeId: store.id, storeCode: store.storeCode, storeName: store.storeName, ok: true });
      } catch (err) {
        // LỖI THẬT PRODUCTION TÁI DIỄN LẦN 3 đã vá (12/2026, log Nginx thật xác nhận "504 Gateway Timeout"
        // lặp lại nhiều lần trong 1 buổi sáng, kể cả với file CHỈ 12-88 dòng — quá nhỏ để tự nó chạm 300s
        // nếu không có gì bất thường): cooldown ở trên CHỈ áp dụng cho lỗi KẾT NỐI (getStorePool() thất
        // bại) — nếu 1 siêu thị kết nối (TCP) THÀNH CÔNG nhưng câu lệnh ghi CSPRICE thật sự tại đó bị TREO
        // (lock contention/blocking session phía CSDL siêu thị, ngoài tầm kiểm soát của app này) tới hết
        // `requestTimeout=15000ms`, driver `mssql`/`tedious` ném lỗi mã `ETIMEOUT` — TRƯỚC ĐÂY lỗi này rơi
        // vào đúng nhánh "lỗi nghiệp vụ" (cố ý KHÔNG cooldown, xem chú thích ở nhánh getStorePool() trên),
        // nên MỖI DÒNG kế tiếp trong vòng lặp /apply lại tự trả giá ĐỦ 15s cho ĐÚNG siêu thị đó — 1 file
        // chỉ 20+ dòng (20×15s=300s) đã đủ vượt ngưỡng Nginx dù không hề có dòng nào "khổng lồ". Nay coi
        // ETIMEOUT (treo quá requestTimeout) là MỘT DẠNG "siêu thị tạm không khả dụng" GIỐNG lỗi kết nối —
        // áp cooldown NGAY để các dòng kế tiếp bỏ qua nhanh, không trả giá timeout lặp lại. Lỗi nghiệp vụ
        // khác (duplicate key, "chưa từng có dòng này"...) KHÔNG có mã ETIMEOUT, KHÔNG bị ảnh hưởng — giữ
        // nguyên hành vi cũ.
        if (err && err.code === 'ETIMEOUT') storeFailureCooldown.set(store.id, Date.now());
        storeResults.push({ storeId: store.id, storeCode: store.storeCode, storeName: store.storeName, ok: false, error: err.message || 'Lỗi không xác định' });
      }
    }));
  }
  return { storeResults, storeFanOutError: null };
}

// NATURAL_KEY_COLUMNS: khoá tự nhiên (= PRIMARY KEY THẬT của CSPRICE, xác nhận Lần 5 qua sys.indexes) dùng
// để khớp CHÍNH XÁC 1 dòng CSPRICE khi Sửa/Xoá/phát hiện trùng khoá lúc Thêm — thứ tự liệt kê ở đây chỉ để
// tham chiếu, KHÔNG ảnh hưởng câu lệnh SQL (mỗi câu lệnh tự liệt kê tường minh, không loop động, để dễ đọc/
// dễ rà soát khi audit).
const NATURAL_KEY_COLUMNS = ['CUST_ID', 'SKU_ID'];

function configSignature(cfg) {
  return [cfg.host, cfg.port, cfg.database, cfg.user, cfg.passwordEnc].join('|');
}

// Kế thừa HttpError (không phải Error thuần) để routes/dsmartWholesalePrice.js dùng chung được
// sendCatchError() (lib/errorResponse.js) — message ở đây LUÔN an toàn để hiển thị thẳng cho đội Hỗ Trợ
// IT (không phải lỗi nội bộ cần giấu ở production như lib/errorResponse.js mặc định): đây là công cụ kỹ
// thuật, đội vận hành CẦN thấy đúng lỗi SQL/kết nối thật để tự chẩn đoán (VD thiếu cột NOT NULL ở
// CSPRICE ngoài 5 cột đã xác nhận — xem rủi ro nêu ở đầu file).
class DsmartConfigError extends HttpError { constructor(message) { super(400, message); } }
// DsmartSqlError(message, cause?) — `cause` (12/2026, Lần 3) là lỗi driver GỐC đã bị bọc vào thông điệp
// tiếng Việt ở trên; giữ lại `cause.code` (VD 'ETIMEOUT' từ mssql/tedious khi câu lệnh bị treo quá
// requestTimeout) NGUYÊN VẸN trên lỗi mới — fanOutToStores() cần đọc đúng field này ở operation(pool) để
// biết 1 lỗi có phải "siêu thị tạm không khả dụng" (cần cooldown) hay chỉ là lỗi nghiệp vụ thường (không
// cooldown), xem chú thích đầy đủ tại fanOutToStores(). KHÔNG đổi message/status hiển thị cho người dùng.
class DsmartSqlError extends HttpError {
  constructor(message, cause) {
    super(502, message);
    if (cause && cause.code) this.code = cause.code;
    // cause.number (12/2026, phát hiện qua review độc lập LẦN 7 — xác nhận trực tiếp bằng mã nguồn thật
    // của package `mssql`, node_modules/mssql/lib/error/request-error.js): mã lỗi SQL Server THẬT (VD 229
    // = permission denied, 2627 = PK violation) nằm ở field `.number` của RequestError, KHÔNG nằm ở
    // `.code` (field `.code` là mã driver dạng chuỗi, VD 'EREQUEST'/'ETIMEOUT') — giữ lại CẢ 2 field riêng
    // biệt, không gộp chung, để caller kiểm tra đúng field tương ứng với loại mã đang cần.
    if (cause && cause.number != null) this.number = cause.number;
  }
}

// HO_FAILURE_COOLDOWN_MS/HO_SLOW_THRESHOLD_MS/callHoOperation() (12/2026, nghiên cứu hiệu năng sau sự cố
// mục "6am"/"6an" — người dùng báo cáo THẬT "chạy 6 dòng mà lỗi 4" NGAY CẢ SAU KHI đã revert
// APPLY_ROW_CONCURRENCY về mức an toàn 5): khác với fanOutToStores() ngay trên (mỗi siêu thị có pool RIÊNG,
// cooldown theo TỪNG storeId), MỌI dòng ở MỌI chế độ DIRECT_DB đều dùng CHUNG DUY NHẤT 1 pool HO
// (getDsmartPool()) — nên khi HO tạm chậm/treo (lock contention tại CHÍNH DSmart16 Trung Tâm, hoặc phần mềm
// bán hàng gốc đang dùng cùng lúc, ngoài tầm kiểm soát của app này), KHÔNG có cơ chế "biết HO vừa chậm, bỏ
// qua nhanh cho các dòng SAU" như đã có cho từng siêu thị — mỗi dòng kế tiếp trong CÙNG 1 lượt /apply lại tự
// trả giá ĐỦ requestTimeout=15000ms một cách vô ích, đúng kịch bản đã xảy ra thật (4/6 dòng lỗi, không liên
// quan tới số siêu thị áp dụng). callHoOperation() áp ĐÚNG cùng triết lý đã chứng minh ở fanOutToStores():
// timeout thật (ETIMEOUT) hay lỗi kết nối (DsmartConfigError, VD mất mạng tới HO) đều cooldown NGAY; chậm
// bất thường (>= HO_SLOW_THRESHOLD_MS) dù vẫn thành công cũng cooldown (dòng NÀY không mất dữ liệu, chỉ các
// dòng KẾ TIẾP trong cooldown bị chặn sớm, tự phục hồi ngay khi có 1 lần thành công nhanh); lỗi nghiệp vụ
// thường (VD "Mã Khách B2B không tồn tại", "không tìm thấy dòng để sửa", duplicate khoá) KHÔNG cooldown — HO
// vẫn hoàn toàn sẵn sàng cho dòng kế tiếp, không có gì phải chờ. Dùng CHUNG cho CẢ 3 hàm
// insert/update/deleteWholesalePrice() ở chế độ DIRECT_DB (cùng 1 pool, cùng 1 tài nguyên vật lý, nên cùng 1
// trạng thái cooldown — không tách riêng theo loại thao tác). KHÔNG bọc preValidateCustIdsForExternalApi()
// (chỉ 1 lượt BULK duy nhất cho CẢ batch, không lặp lại theo từng dòng — không thuộc nhóm rủi ro "trả giá
// timeout lặp lại" mà cơ chế này nhằm giải quyết).
const HO_FAILURE_COOLDOWN_MS = 30000;
const HO_SLOW_THRESHOLD_MS = 8000;
let hoFailureCooldownAt = null;

async function callHoOperation(fn) {
  if (hoFailureCooldownAt != null && Date.now() - hoFailureCooldownAt < HO_FAILURE_COOLDOWN_MS) {
    throw new DsmartSqlError('DSmart16 Trung Tâm (HO) vừa lỗi/chậm bất thường gần đây — tạm bỏ qua để tránh chờ lâu, sẽ tự thử lại ở dòng/lượt sau (tự phục hồi ngay khi HO phản hồi nhanh trở lại).');
  }
  const startedAt = Date.now();
  try {
    const result = await fn();
    const durationMs = Date.now() - startedAt;
    // LỖI THẬT phát hiện qua review độc lập (12/2026) — RACE CONDITION khi NHIỀU dòng chạy ĐỒNG THỜI
    // (Promise.all, xem APPLY_ROW_CONCURRENCY): nếu dòng NÀY khởi động (startedAt) TRƯỚC lúc 1 dòng KHÁC
    // (chạy song song) vừa ghi nhận HO lỗi/chậm (hoFailureCooldownAt mới hơn startedAt của dòng này), thì
    // 1 lần THÀNH CÔNG của dòng NÀY KHÔNG phải bằng chứng HO đã phục hồi SAU lỗi đó — ghi đè vô điều kiện
    // (như bản đầu) sẽ XOÁ MẤT cooldown mới hơn, khiến các dòng kế tiếp mất bảo vệ ngay trong CÙNG lô. Chỉ
    // cho phép cập nhật (xoá cooldown khi nhanh, hoặc set cooldown khi chậm) nếu dòng này khởi động TẠI
    // HOẶC SAU thời điểm cooldown hiện tại được ghi (bằng chứng phục hồi THẬT, chạy sau khi biết có vấn đề)
    // — nếu KHÔNG, bỏ qua, giữ nguyên cooldown mới hơn của dòng khác.
    if (hoFailureCooldownAt == null || startedAt >= hoFailureCooldownAt) {
      hoFailureCooldownAt = durationMs >= HO_SLOW_THRESHOLD_MS ? Date.now() : null;
    }
    return result;
  } catch (err) {
    if (err instanceof DsmartConfigError || (err && err.code === 'ETIMEOUT')) hoFailureCooldownAt = Date.now();
    throw err;
  }
}

// getDsmartPool(): mở (hoặc tái dùng) 1 ConnectionPool riêng cho DSmart16 Trung Tâm — tự đóng + mở lại
// nếu admin vừa đổi cấu hình (so sánh "chữ ký" cấu hình hiện tại với lần mở pool gần nhất).
async function getDsmartPool() {
  const cfg = await getRawConfig();
  if (!cfg || !cfg.host || !cfg.database || !cfg.user || !cfg.passwordEnc) {
    throw new DsmartConfigError('Chưa cấu hình kết nối DSmart16 Trung Tâm (Hỗ Trợ IT > Cài Đặt Giá Bán Buôn > Cấu Hình Kết Nối) — vui lòng nhập đủ Host/CSDL/Tài khoản/Mật khẩu trước.');
  }
  const sig = configSignature(cfg);
  if (cachedPool && cachedSignature === sig) return cachedPool;
  if (cachedPool) {
    try { await cachedPool.close(); } catch (_) { /* phớt lờ lỗi đóng pool cũ, không chặn mở pool mới */ }
    cachedPool = null;
  }
  let password;
  try {
    password = decryptSecret(cfg.passwordEnc);
  } catch (err) {
    throw new DsmartConfigError('Không giải mã được mật khẩu DSmart16 Trung Tâm đã lưu — vui lòng vào Cấu Hình Kết Nối nhập lại mật khẩu.');
  }
  const pool = new sql.ConnectionPool({
    server: cfg.host,
    port: cfg.port || 1433,
    database: cfg.database,
    user: cfg.user,
    password,
    options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
    // max: 5 -> 20 -> REVERT VỀ 5 (12/2026): tăng lên 20 cùng đợt APPLY_ROW_CONCURRENCY 5->20, nhưng
    // người dùng báo cáo THẬT lỗi timeout hàng loạt ngay sau đó khi áp dụng cho ít siêu thị — REVERT về 5
    // (mức an toàn cũ) cùng lúc với revert APPLY_ROW_CONCURRENCY về 5 (routes/dsmartWholesalePrice.js) và
    // pool.max từng siêu thị về 3 (getStorePool() ở trên) — xem chú thích đầy đủ tại đó.
    pool: { max: 5, min: 0, idleTimeoutMillis: 30000 },
    requestTimeout: 15000,
    connectionTimeout: 15000
  });
  try {
    await pool.connect();
  } catch (err) {
    throw new DsmartConfigError(`Không kết nối được tới DSmart16 Trung Tâm (${cfg.host}:${cfg.port}/${cfg.database}): ${err.message}`);
  }
  cachedPool = pool;
  cachedSignature = sig;
  return pool;
}

// Format ngày sang 'YYYY-MM-DD' (an toàn cho sql.Date, không phụ thuộc định dạng vùng miền của SQL
// Server) — frDate/toDate truyền vào đã là chuỗi 'YYYY-MM-DD' hoặc Date, chuẩn hoá cho chắc.
function toDateOnly(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new DsmartSqlError(`Giá trị ngày không hợp lệ: ${value}`);
  return d;
}

// CÁC CỘT BẮT BUỘC ĐỂ DSMART THỰC SỰ "ÁP DỤNG" ĐƯỢC GIÁ (12/2026, LỖI THẬT PRODUCTION LẦN 4 — người dùng
// tự so sánh dòng vừa ghi với 1 dòng giá THẬT hoạt động bình thường qua SSMS, phát hiện CSPRICE còn cần
// NHIỀU cột nữa ngoài 5 cột đã xác nhận, nếu không DSmart không dùng được giá dù dòng đã ghi "thành
// công" về mặt kỹ thuật): người dùng gửi NGUYÊN VĂN mã nguồn phần mềm áp giá CŨ (BRG_APP.sql, stored
// procedure `_job_sp_WEBAPP_Item_Price`) — đây là CÔNG THỨC THẬT DSmart từng dùng, không phải suy đoán:
//   INSERT INTO CSPRICE (CUST_ID, TYPE, SKU_ID, UNIT_SYMB, BASE_UNIT, UNITCONV, WSPRICE, VAT_INCL,
//                         TAX_CODE, OPEN_DATE, MODI_DATE, STATUS, FR_DATE, TO_DATE)
//   SELECT CUST_ID, '04', SKU_ID, PICEUNIT, PICEUNIT, UNITCONV, WSPRICE, 1, TAX_CODE, GETDATE(),
//          GETDATE(), 1, startDate, endDate FROM SKU_DEF ...
// Tức là: TYPE/VAT_INCL/STATUS là HẰNG SỐ CỐ ĐỊNH ('04'/1/1), còn UNIT_SYMB/BASE_UNIT/UNITCONV/TAX_CODE
// PHẢI tra từ bảng `dbo.SKU_DEF` (CÙNG CSDL DSmart16, KHÁC bảng CSPRICE) theo đúng SKU_ID — xem
// lookupSkuDefUnitInfo() bên dưới. WS_ID/USER_ID/STK_ID: script gốc KHÔNG set, để trống đúng như hệ
// thống này đã làm từ đầu (không cần sửa).
//
// TÀI KHOẢN SQL CHỈ ĐƯỢC GRANT INSERT/UPDATE/DELETE, KHÔNG CÓ SELECT (12/2026, LỖI THẬT PRODUCTION LẦN 3):
// bản vá "khoá tự nhiên" (xem lịch sử ở đầu file) ban đầu đọc lại dòng vừa ghi bằng 1 câu SELECT riêng để
// xác nhận khoá — người dùng thử lại và gặp lỗi THẬT: "The SELECT permission was denied on the object
// 'CSPRICE', database 'DSMART16', schema 'dbo'." Tài khoản SQL tạo riêng cho tính năng này (theo đúng
// nguyên tắc least-privilege đã trao đổi lúc đầu — xem testDsmartConnection() bên dưới) CHỈ được cấp
// INSERT/UPDATE/DELETE trên CSPRICE, KHÔNG có SELECT — nghĩa là MỌI câu lệnh `SELECT ... FROM dbo.CSPRICE`
// (kể cả `SELECT COUNT(*)`) đều sẽ bị chặn, không chỉ riêng câu đọc lại khoá.
//
// VÁ: bỏ HẲN mọi câu SELECT trên dữ liệu CSPRICE — dùng mệnh đề `OUTPUT INSERTED.*`/`OUTPUT DELETED.*`
// NGAY TRÊN chính câu lệnh INSERT/UPDATE/DELETE để lấy lại dữ liệu dòng vừa ảnh hưởng. OUTPUT đọc trực
// tiếp từ buffer của THAO TÁC GHI đó (không phải 1 câu SELECT độc lập trên bảng), nên chỉ cần đúng quyền
// INSERT/UPDATE/DELETE đã có sẵn — đây là cách chuẩn SQL Server khuyến nghị cho đúng tình huống tài khoản
// chỉ có quyền ghi, không có quyền đọc.
//
// AN TOÀN CHỐNG SỬA/XOÁ NHẦM (khi khoá tự nhiên suy luận không còn duy nhất) — vì KHÔNG còn dùng được
// `SELECT COUNT(*)` để đếm trước khi ghi (cũng bị chặn SELECT), updateWholesalePrice()/deleteWholesalePrice()
// chạy UPDATE/DELETE có `OUTPUT` NGAY TRONG 1 TRANSACTION (sql.Transaction) — đọc SỐ DÒNG mà OUTPUT trả về
// (chính là số dòng VỪA bị ảnh hưởng, không cần SELECT riêng): nếu đúng 1 dòng -> COMMIT; nếu 0 dòng ->
// COMMIT (không có gì thay đổi, vô hại); nếu NHIỀU HƠN 1 dòng (khoá suy luận không còn duy nhất) ->
// ROLLBACK NGAY để HOÀN TÁC thao tác đã lỡ áp dụng cho nhiều dòng, báo lỗi rõ ràng — không bao giờ để sót
// lại thay đổi trên dòng của khách/sản phẩm khác.
// LẦN 5 — KIẾN TRÚC UPSERT CHUẨN (audit chéo 4 agent phát hiện bản vá đầu tiên "INSERT rồi bắt lỗi trùng
// khoá PK_CSPRICE để chuyển sang ghi đè" là cách vá KHÔNG triệt để — dựa vào exception-driven control flow
// cho 1 tình huống BÌNH THƯỜNG (ghi đè giá đã có), tự tạo ra lỗi ràng buộc THẬT trên SQL Server mỗi lần ghi
// đè (có thể làm nhiễu log/giám sát lỗi production), và cơ chế nhận diện lỗi trùng khoá (err.number/regex
// tên ràng buộc) có thể nhầm 1 ràng buộc UNIQUE khác (nếu CSPRICE từng có thêm) thành trùng khoá chính):
// SỬA lại theo đúng khuôn upsert chuẩn — **UPDATE TRƯỚC** (coi như đã có dòng, đúng PK thật CUST_ID+SKU_ID
// xác nhận qua SSMS); nếu UPDATE không khớp dòng nào (OUTPUT rỗng = CHƯA có dòng) thì mới INSERT dòng MỚI.
// Không còn cần phân biệt "lỗi trùng khoá" khỏi "lỗi SQL khác" nữa — loại bỏ hẳn hàm isPrimaryKeyViolation()
// cũ. Rủi ro còn lại (chấp nhận được, hiếm xảy ra): 2 request THẬT đồng thời cùng thêm giá MỚI (chưa từng
// có dòng) cho ĐÚNG cùng 1 cặp CUST_ID+SKU_ID — cả 2 đều thấy UPDATE khớp 0 dòng, 1 trong 2 INSERT trước sẽ
// thành công, request còn lại gặp lỗi PK_CSPRICE THẬT từ SQL Server (ném thẳng ra, không cố bắt/chuyển đổi
// nữa — trung thực hơn, người dùng thử lại là xong, khác hẳn case GHI ĐÈ vốn là tình huống thường xuyên).
// upsertPriceOnPool(pool, ...): phần LÕI pool-agnostic của insertWholesalePrice() — tách riêng để FAN-OUT
// (xem fanOutToStores() ở đầu file) gọi LẶP LẠI ĐÚNG CÙNG logic này trên pool của từng siêu thị, không
// viết lại 1 bộ công thức ghi CSPRICE khác cho siêu thị (tránh lệch công thức như các lỗi Lần 1-6 ở HO).
//
// LẦN 7 — GỘP THÀNH 1 LƯỢT SQL DUY NHẤT bằng MERGE (12/2026, nghiên cứu hiệu năng sau sự cố mục
// "6am"/"6an"/"6ao" — người dùng xác nhận "Bạn làm đi, đảm bảo performance được cải thiện" sau khi đã cân
// nhắc rủi ro, CHỌN phương án AN TOÀN: chỉ gộp số lượt SQL CHO MỖI DÒNG, KHÔNG gộp NHIỀU DÒNG vào 1 lượt
// — giữ nguyên 100% kiến trúc per-dòng/per-siêu thị hiện có, báo cáo/hàng đợi thử lại/log KHÔNG đổi gì).
// Bản TRƯỚC: lookupSkuDefUnitInfo() (1 lượt) + tryOverwriteExistingRow() (1 lượt) + insertNewRow() nếu
// miss (thêm 1 lượt) = 2-3 lượt SQL/dòng/pool (HO lẫn TỪNG siêu thị, tức tới 35 lượt/dòng nếu áp cho Tất
// Cả). mergeUpsertRowWithSkuDefJoin() gộp CẢ bước tra SKU_DEF lẫn bước ghi (update-hoặc-insert) vào ĐÚNG
// 1 câu MERGE DUY NHẤT (nguồn dữ liệu Đơn Vị Tính/Hệ Số Quy Đổi/Mã Thuế lấy TRỰC TIẾP từ SKU_DEF ngay
// trong mệnh đề USING — đúng y công thức `INSERT ... SELECT ... FROM SKU_DEF` của stored procedure gốc
// `_job_sp_WEBAPP_Item_Price`, xem chú thích "LẦN 4" ở trên) — còn ĐÚNG 1 lượt SQL/dòng/pool, giảm 50-66%.
// GIỮ NGUYÊN 100% công thức cột/giá trị ghi vào CSPRICE (TYPE/UNIT_SYMB/BASE_UNIT/UNITCONV/WSPRICE/
// LASTWSPR/VAT_INCL/TAX_CODE/STATUS/FR_DATE/TO_DATE/MODI_DATE/OPEN_DATE) — CHỈ đổi CÁCH GHI, không đổi GIÁ
// TRỊ. Nếu SKU_DEF không hợp lệ/thiếu dữ liệu, mệnh đề USING trả 0 dòng nguồn -> MERGE không khớp cũng
// không chèn được gì (giữ đúng hành vi "không ghi gì nếu SKU_DEF sai" như bản cũ) -> gọi LẠI
// lookupSkuDefUnitInfo() (giữ nguyên, không đổi) CHỈ để lấy đúng 1 trong 2 thông báo lỗi phân biệt rõ
// nguyên nhân đã có từ trước — không viết lại logic validate, chỉ tái dùng. Race condition khi ghi MỚI
// (2 request đồng thời cùng thêm 1 cặp CUST_ID+SKU_ID) GIỮ NGUYÊN VẸN như bản cũ (xem "LẦN 5") — KHÔNG
// phải rủi ro MỚI do MERGE.
//
// RỦI RO CHƯA TEST ĐƯỢC THẬT (không có SQL Server thật với đúng cấu hình quyền sản xuất trong môi trường
// phát triển): câu MERGE chỉ cần quyền SELECT trên SKU_DEF (ĐÃ có sẵn, xác nhận đang hoạt động qua
// lookupSkuDefUnitInfo()) + INSERT/UPDATE/DELETE trên CSPRICE (ĐÃ có sẵn) — theo tài liệu chuẩn SQL Server,
// MERGE KHÔNG cần quyền SELECT riêng trên bảng ĐÍCH (CSPRICE, tài khoản này KHÔNG có, xem "LẦN 3"). Để
// phòng trường hợp giả định này SAI ở 1 vài SQL Server THẬT cụ thể (mỗi siêu thị là 1 SQL Server riêng,
// cấu hình quyền có thể khác nhau giữa các siêu thị), upsertPriceOnPool() TỰ PHÁT HIỆN lỗi quyền (chứa
// "permission", hoặc mã lỗi SQL Server 229) và TỰ ĐỘNG rơi về ĐÚNG cách ghi CŨ (tryOverwriteExistingRow()
// + insertNewRow(), giữ nguyên hoàn toàn bên dưới, không xoá) cho ĐÚNG pool đó — tự phục hồi ngay, không
// cần chờ vá code nếu 1 siêu thị cụ thể chặn MERGE vì thiếu quyền.
async function upsertPriceOnPool(pool, { custId, skuId, price, frDate, toDate }) {
  let mergeResult;
  try {
    mergeResult = await mergeUpsertRowWithSkuDefJoin(pool, { custId, skuId, price, frDate, toDate });
  } catch (err) {
    // err.number (KHÔNG phải err.code — xem chú thích tại DsmartSqlError ở trên, lỗi đã vá qua review độc
    // lập LẦN 7: err.code là mã driver dạng chuỗi như 'EREQUEST', KHÔNG BAO GIỜ bằng số 229 — bản trước
    // ghi err.code === 229 là code CHẾT, không ảnh hưởng hành vi vì nhánh regex /permission/i vẫn bắt
    // đúng, nhưng sửa lại cho đúng ý định đã ghi trong comment, tránh hiểu nhầm về sau).
    if (!(err && (err.number === 229 || /permission/i.test(err.message || '')))) throw err;
    return await upsertRowLegacyTwoStep(pool, { custId, skuId, price, frDate, toDate });
  }
  if (mergeResult) return mergeResult;
  // mergeResult === null -> MERGE chạy THÀNH CÔNG nhưng 0 dòng OUTPUT (SKU_DEF không hợp lệ/thiếu dữ liệu
  // ở ĐÚNG lúc này) -> gọi lookupSkuDefUnitInfo() CHỈ để lấy đúng thông báo lỗi (hàm này sẽ TỰ ném lỗi nếu
  // đúng như dự đoán, không cần code thêm gì ở đây).
  await lookupSkuDefUnitInfo(pool, skuId);
  // Không ném lỗi ở trên (SKU_DEF hoá ra VẪN hợp lệ, mâu thuẫn với MERGE 0 dòng) -> tình huống bất thường
  // không lường trước, báo lỗi rõ để điều tra thủ công.
  throw new DsmartSqlError('DSmart không trả lại dòng vừa ghi (OUTPUT INSERTED rỗng sau MERGE) dù Mã Sản Phẩm hợp lệ — kiểm tra thủ công trên DSmart xem dòng đã được ghi chưa.');
}

// mergeUpsertRowWithSkuDefJoin(pool, ...): câu MERGE DUY NHẤT thay cho lookupSkuDefUnitInfo()+
// tryOverwriteExistingRow()+insertNewRow() — xem chú thích "LẦN 7" ở trên. Trả về `null` (KHÔNG ném lỗi)
// nếu 0 dòng OUTPUT (SKU_DEF không hợp lệ) — CHỈ ném lỗi cho lỗi SQL thật (kết nối/quyền/treo).
//
// `ISNULL(UNITCONV, 0)` (12/2026, vá qua review độc lập — phát hiện khác biệt hành vi THẬT so với bản
// cũ): lookupSkuDefUnitInfo() (vẫn giữ nguyên, dùng làm fallback) kiểm tra hợp lệ bằng
// `Number.isFinite(Number(row.UNITCONV))` ở tầng JS — nếu UNITCONV là SQL NULL, `Number(null) === 0`
// (hữu hạn) nên KHÔNG bị coi là thiếu dữ liệu, vẫn ghi được với UNITCONV=0. Mệnh đề USING này PHẢI tái
// tạo ĐÚNG quirk đó bằng `ISNULL(...,0)` thay vì lọc `UNITCONV IS NOT NULL` (bản đầu đã lọc SAI, chặt hơn
// bản cũ) — để giữ ĐÚNG 100% hành vi quan sát được, không vô tình CHẶN GHI ở 1 tình huống trước đây vẫn
// ghi được (dù UNITCONV=0 có thể tự nó đáng ngờ về nghiệp vụ, đây KHÔNG phải lúc đổi hành vi đó).
async function mergeUpsertRowWithSkuDefJoin(pool, { custId, skuId, price, frDate, toDate }) {
  const req = pool.request();
  req.input('custId', sql.NVarChar(50), String(custId));
  req.input('skuId', sql.NVarChar(50), String(skuId));
  req.input('price', sql.Decimal(18, 4), Number(price));
  req.input('frDate', sql.DateTime, toDateOnly(frDate));
  req.input('toDate', sql.DateTime, toDateOnly(toDate));
  let result;
  try {
    result = await req.query(`
      MERGE dbo.CSPRICE AS target
      USING (
        SELECT @custId AS CUST_ID, SKU_ID, PICEUNIT, ISNULL(UNITCONV, 0) AS UNITCONV, TAX_CODE FROM dbo.SKU_DEF
        WHERE SKU_ID = @skuId AND PICEUNIT IS NOT NULL AND LTRIM(RTRIM(PICEUNIT)) <> ''
          AND TAX_CODE IS NOT NULL AND LTRIM(RTRIM(TAX_CODE)) <> ''
      ) AS src
        ON target.CUST_ID = src.CUST_ID AND target.SKU_ID = src.SKU_ID
      WHEN MATCHED THEN UPDATE SET
        TYPE = '04', UNIT_SYMB = src.PICEUNIT, BASE_UNIT = src.PICEUNIT, UNITCONV = src.UNITCONV,
        LASTWSPR = target.WSPRICE, WSPRICE = @price,
        VAT_INCL = 1, TAX_CODE = src.TAX_CODE, STATUS = 1, FR_DATE = @frDate, TO_DATE = @toDate,
        MODI_DATE = GETDATE(), OPEN_DATE = GETDATE()
      WHEN NOT MATCHED THEN INSERT
        (CUST_ID, TYPE, SKU_ID, UNIT_SYMB, BASE_UNIT, UNITCONV, WSPRICE, VAT_INCL, TAX_CODE, OPEN_DATE, MODI_DATE, STATUS, FR_DATE, TO_DATE)
        VALUES (src.CUST_ID, '04', src.SKU_ID, src.PICEUNIT, src.PICEUNIT, src.UNITCONV, @price, 1, src.TAX_CODE, GETDATE(), GETDATE(), 1, @frDate, @toDate)
      OUTPUT $action AS ACT, INSERTED.CUST_ID AS CUST_ID, INSERTED.SKU_ID AS SKU_ID;
    `);
  } catch (err) {
    throw new DsmartSqlError(`Lỗi ghi CSPRICE (MERGE, CUST_ID=${custId}, SKU_ID=${skuId}): ${err.message}`, err);
  }
  const rows = result.recordset || [];
  if (!rows.length) return null;
  return { ...naturalKeyFromRow(rows[0]), wasOverwrite: rows[0].ACT === 'UPDATE' };
}

// upsertRowLegacyTwoStep(pool, ...): ĐÚNG cách ghi CŨ trước khi có MERGE (LẦN 5-6) — giữ nguyên hoàn toàn,
// CHỈ dùng làm phương án dự phòng tự động khi mergeUpsertRowWithSkuDefJoin() gặp lỗi quyền (xem "LẦN 7").
async function upsertRowLegacyTwoStep(pool, { custId, skuId, price, frDate, toDate }) {
  const { unit, unitConv, taxCode } = await lookupSkuDefUnitInfo(pool, skuId);
  const common = { custId, skuId, unit, unitConv, price, taxCode, frDate, toDate };
  const overwritten = await tryOverwriteExistingRow(pool, common);
  if (overwritten) return { ...overwritten, wasOverwrite: true };
  const inserted = await insertNewRow(pool, common);
  return { ...inserted, wasOverwrite: false };
}

// CHẾ ĐỘ "🌐 Giá Theo API" (12/2026, theo yêu cầu người dùng: "hai cái lựa chọn, một là... kết nối trực
// tiếp vào cơ sở dữ liệu, hai là có thể qua API. Chỉ chọn được một trong hai") — khi admin bật chế độ này
// (PriceOperationMode = 'EXTERNAL_API'), updateWholesalePrice()/deleteWholesalePrice() KHÔNG đụng SQL
// Server nào nữa (bỏ qua cả getDsmartPool() lẫn fanOutToStores() ở trên) — gọi THẲNG API đối tác
// (lib/dsmartPriceExternalApiClient.js) theo đúng hợp đồng đã gửi, trả về storeResults RỖNG (đối tác tự
// lo đồng bộ xuống mọi siêu thị qua hạ tầng của họ, không phải việc của hệ thống này nữa ở chế độ này).
// RIÊNG insertWholesalePrice() ("Thêm Giá Mới") VẪN chặn cứng Mã Khách B2B không hợp lệ ở CẢ 2 chế độ,
// nhưng tra ĐÚNG qua đường đang dùng để ghi: DIRECT_DB tự SELECT qua `getDsmartPool()` (như cũ); EXTERNAL_API
// tra qua API đối tác (`validateCustAndSkuViaApi()`) — KHÔNG mở kết nối SQL trực tiếp nữa (theo yêu cầu
// người dùng: "sử dụng phương thức nào thì kiểm tra qua phương thức đó... sau này vì an toàn mình sẽ chặn
// kết nối sql trực tiếp" — xem chú thích đầy đủ tại insertWholesalePrice()).
//
// buildStoreScope(targetStoreIds): dù KHÔNG tự fan-out ở chế độ API, vẫn PHẢI báo đúng phạm vi siêu thị cho
// đối tác biết (field `storeScope`, ĐÚNG khuôn đã thống nhất ở tài liệu "Yêu Cầu API: Giá Bán Buôn DSmart",
// mục "Phạm Vi Siêu Thị") — thiếu bước này đối tác không biết áp/xoá giá cho đúng phạm vi đã chọn lúc "Thêm
// Giá Mới" (`targetStoreIds`: null = "Tất Cả", mảng = ĐÓNG BĂNG đúng danh sách đã chọn). Đổi ID nội bộ
// (`targetStoreIds`) sang Mã Siêu Thị thật (`storeCodes`) — đối tác không có ý nghĩa gì với ID nội bộ của hệ
// thống này — và LUÔN giao với danh sách đang Enabled=1 (cùng ngữ nghĩa fanOutToStores() ở trên).
//
// Theo yêu cầu người dùng (12/2026): kể cả khi chọn "Tất Cả" (mode ALL), vẫn phải gửi kèm ĐẦY ĐỦ danh sách
// Mã Siêu Thị (`storeCodes`) cho đối tác — không chỉ gửi mỗi `{mode:"ALL"}` — để đối tác biết CHẮC CHẮN
// đẩy giá xuống đúng những siêu thị nào, không phải tự suy luận "ALL" theo danh sách siêu thị riêng của họ
// (có thể lệch với danh sách đang Enabled=1 của hệ thống này). `mode` vẫn giữ lại cho đối tác biết đây là
// phạm vi "toàn bộ hiện có" hay "chỉ 1 vài siêu thị cụ thể", nhưng `storeCodes` luôn có giá trị ở cả 2 mode.
async function buildStoreScope(targetStoreIds) {
  let stores;
  try {
    stores = await storeConnStore.listRaw({ onlyEnabled: true });
  } catch (err) {
    return { mode: Array.isArray(targetStoreIds) ? 'SPECIFIC' : 'ALL', storeCodes: [] };
  }
  if (!Array.isArray(targetStoreIds)) {
    return { mode: 'ALL', storeCodes: stores.map(s => s.storeCode) };
  }
  const idSet = new Set(targetStoreIds.map(Number));
  return { mode: 'SPECIFIC', storeCodes: stores.filter(s => idSet.has(s.id)).map(s => s.storeCode) };
}
// mapApiStoreResults(apiResults) (12/2026, API đối tác đã bổ sung field `results` — xem "Tài Liệu API:
// Giá Bán Buôn DSmart", bản 23/11/2026/12.1, lib/dsmartPriceExternalApiClient.js) — đổi mảng THÔ đối tác
// trả về (mỗi phần tử {storeCode, storeName, ok, overwritten|alreadyGone|error}, LUÔN kèm "HO") sang
// ĐÚNG khuôn storeResults dùng xuyên suốt hệ thống ({storeId, storeCode, storeName, ok, error?}) — khớp
// CHÍNH XÁC khuôn fanOutToStores() trả về ở chế độ DIRECT_DB, để Báo Cáo Cài Đặt Giá/hàng đợi tự động
// thử lại dùng CHUNG được 1 khuôn dữ liệu, không cần phân biệt 2 chế độ.
//
// Bỏ hẳn phần tử "HO" — HO KHÔNG nằm trong storeResults ở DIRECT_DB (xử lý RIÊNG qua hoResult, xem
// insertWholesalePrice() ngay dưới), giữ đúng ý nghĩa "storeResults = CHỈ các siêu thị, không gồm HO".
//
// storeId lấy từ CHÍNH danh sách kết nối siêu thị hệ thống này đã khai báo (storeConnStore.listRaw(),
// cùng nguồn `buildStoreScope()` đã dùng để GỬI storeCodes cho đối tác) — khớp theo storeCode, đúng ý
// người dùng: "để mình có thể match vào cái mã mình đã khai báo rồi để biết siêu thị nào". storeCode đối
// tác trả về mà KHÔNG khớp được với bất kỳ siêu thị nào đã khai báo (lệch danh mục, 2 bên chưa đối chiếu
// đủ — xem mục 4 tài liệu API "2 bên cần thống nhất/đối chiếu danh sách đầy đủ trước khi go-live") vẫn
// giữ nguyên trong kết quả (storeId=`"UNMAPPED:<storeCode>"`, CHUỖI — dùng CHÍNH storeCode làm khoá dự
// phòng để không bị đếm trùng/đếm hụt giữa nhiều siêu thị lệch danh mục khác nhau) — không mất thông tin,
// nhưng Báo Cáo chỉ đếm được đúng khi storeId khớp; admin cần tự đối chiếu lại danh mục với đối tác nếu
// thấy không khớp thường xuyên. storeId dạng CHUỖI này KHÔNG được đưa vào hàng đợi tự động thử lại (cột
// StoreId của dbo.DsmartStoreFanOutRetryQueue là BigInt, không nhận chuỗi) — xem
// enqueueFailedStores()/lib/dsmartStoreFanOutRetryStore.js tự lọc bỏ + log cảnh báo riêng cho trường hợp
// này (LỖI ĐÃ VÁ, phát hiện qua agent review độc lập 12/2026: trước đây enqueue() ném lỗi ngay khi gặp
// storeId dạng chuỗi, bị try/catch của enqueueFailedStores() nuốt im lặng, khiến siêu thị lệch danh mục
// vĩnh viễn không được thử lại mà không ai biết).
async function mapApiStoreResults(apiResults) {
  const list = Array.isArray(apiResults) ? apiResults.filter(r => r && r.storeCode !== 'HO') : [];
  if (!list.length) return [];
  let catalog;
  try {
    catalog = await storeConnStore.listRaw({ onlyEnabled: true });
  } catch (err) {
    catalog = [];
  }
  const byCode = new Map(catalog.map(s => [s.storeCode, s]));
  return list.map(r => {
    const matched = byCode.get(r.storeCode);
    const entry = {
      storeId: matched ? matched.id : `UNMAPPED:${r.storeCode}`,
      storeCode: r.storeCode,
      storeName: (matched && matched.storeName) || r.storeName || r.storeCode,
      ok: !!r.ok
    };
    if (!entry.ok) entry.error = r.error || 'Lỗi không xác định (API đối tác)';
    return entry;
  });
}

// preValidateCustIdsForExternalApi(custIds) (12/2026, LỖI THẬT PRODUCTION TÁI DIỄN — người dùng báo lại
// ĐÚNG lỗi "Unexpected token '<'... is not valid JSON (đã ghi xong 0/906 dòng trước đó, dừng ở lượt
// 1/19)" từng vá ở mục 6ae/Huong-dan-nghiep-vu.md, nhưng LẦN NÀY xảy ra ở chế độ "🌐 Theo API" — bản vá
// 6ae (cooldown siêu thị chậm) CHỈ áp dụng cho `fanOutToStores()` ở chế độ DIRECT_DB, KHÔNG tồn tại khái
// niệm "từng siêu thị" ở chế độ API (đối tác tự fan-out nội bộ, hệ thống này chỉ thấy ĐÚNG 1 kết quả/dòng).
// Rà lại phát hiện: `insertWholesalePrice()` ở chế độ API gọi TỚI 2 LƯỢT API đối tác TUẦN TỰ cho MỖI
// DÒNG — `validateCustAndSkuViaApi()` (tra Mã Khách B2B) RỒI MỚI `applyPriceViaApi()` (ghi giá thật) —
// trong khi route `POST /apply` (routes/dsmartWholesalePrice.js) gọi hàm này LẦN LƯỢT cho TỪNG dòng trong
// 1 lượt (`DSMART_PRICE_APPLY_BATCH_SIZE` dòng/lượt gọi HTTP). Nếu đối tác đang chậm (dù mỗi lượt gọi
// CHƯA tới mức bị coi là lỗi/timeout thật — có thể chỉ 5-14 giây/lượt), 1 lượt HTTP 50 dòng × 2 lượt gọi
// đối tác/dòng dễ dàng vượt `proxy_read_timeout` của Nginx NGAY Ở LƯỢT ĐẦU, khớp đúng triệu chứng báo.
//
// Hàm này gộp MỘT lượt gọi `validateCustAndSkuViaApi()` DUY NHẤT cho TẤT CẢ Mã Khách B2B PHÂN BIỆT của CẢ
// lượt gọi `/apply` (y hệt cách `/preview` đã làm từ trước, kể cả tự chia nhỏ khi vượt
// `VALIDATE_CHUNK_SIZE`) — giảm từ "N lượt validate + N lượt apply" xuống "1 lượt validate (gộp) + N lượt
// apply", gần như giảm MỘT NỬA tổng số lượt gọi đối tác cho 1 lượt HTTP.
//
// MỞ RỘNG SANG DIRECT_DB (12/2026, nghiên cứu hiệu năng sau sự cố mục "6am"/"6an" —
// deploy/Huong-dan-nghiep-vu.md): phát hiện `insertWholesalePrice()` ở DIRECT_DB TRƯỚC ĐÂY luôn tự gọi
// `validateDealerExists()` RIÊNG cho TỪNG DÒNG lên pool DSmart16 Trung Tâm (HO) — dùng CHUNG đúng 1 pool
// cho MỌI dòng bất kể áp dụng cho bao nhiêu siêu thị, nên đây là tải THỪA trực tiếp lên đúng điểm nghẽn
// chung đó. Kịch bản THẬT hay gặp (xem file lỗi người dùng gửi — nhiều dòng CÙNG 1 Mã Khách B2B, khác Mã
// Sản Phẩm) khiến HO bị tra lại y hệt 1 câu hỏi hàng chục/trăm lần không cần thiết. Nay DIRECT_DB cũng gộp
// 1 lượt DUY NHẤT — tái dùng `checkDealerCustIds()` (đã có sẵn cho `/preview`, cùng 1 câu SELECT IN-list
// tham số hoá) thay vì tự viết lại. Giảm trực tiếp số lượt gọi dư thừa lên HO mà KHÔNG đổi ngữ nghĩa kiểm
// tra (vẫn ĐÚNG điều kiện BLOCK_CODE=0 của `validateDealerExists()`).
//
// Trả `null` khi KHÔNG xác định được chế độ (hiếm, lỗi đọc cấu hình) — `insertWholesalePrice()` thấy
// `null`/không phải Set thì tự validate lại NHƯ CŨ cho đúng dòng đang xử lý (vẫn đúng, chỉ không được lợi
// tối ưu này). Caller KHÔNG truyền tham số này (test cũ, job khác chưa cập nhật) cũng AN TOÀN —
// `insertWholesalePrice()` coi như `undefined`, tự validate per-dòng như hành vi gốc, không đổi gì.
async function preValidateCustIdsForExternalApi(custIds) {
  const mode = await getPriceOperationMode();
  const distinctCustIds = [...new Set((custIds || []).map(id => String(id || '').trim()).filter(Boolean))];
  if (!distinctCustIds.length) return new Set();
  if (mode === 'EXTERNAL_API') {
    const { validCustIds } = await validateCustAndSkuViaApi({ custIds: distinctCustIds, skuIds: [] }, await getExternalApiConfig());
    return validCustIds;
  }
  if (mode === 'DIRECT_DB') {
    const pool = await getDsmartPool();
    return await checkDealerCustIds(pool, distinctCustIds);
  }
  return null;
}

async function insertWholesalePrice(params, targetStoreIds, preValidatedCustIds) {
  if (!Number.isFinite(Number(params.price))) {
    throw new DsmartSqlError(`Giá trị Giá không hợp lệ: ${params.price}`);
  }
  // validateDealerExists()/validateCustAndSkuViaApi() — CHẶN CỨNG nếu Mã Khách B2B không có/đang bị khoá
  // trong danh mục DEALER (12/2026, theo yêu cầu người dùng). LỖI THẬT production (phát hiện ngay sau khi
  // merge bản chặn ban đầu): bước này từng đặt SAU nhánh rẽ "🌐 Theo API" nên không chạy tới ở chế độ đó —
  // đã vá bằng cách chuyển lên đầu hàm, NHƯNG lúc đó LUÔN gọi getDsmartPool() (SQL trực tiếp) bất kể chế
  // độ nào. Người dùng sau đó yêu cầu tiếp: "bạn sử dụng phương thức nào thì kiểm tra qua phương thức đó
  // giúp mình nhé, có thể sau này vì an toàn mình sẽ chặn kết nối sql trực tiếp" — nghĩa là ở chế độ
  // EXTERNAL_API, KHÔNG được phụ thuộc kết nối SQL trực tiếp tới DSmart16 nữa (kể cả chỉ để tra DEALER),
  // vì người dùng dự định CHẶN HẲN kết nối đó khi đã chuyển hẳn sang dùng API. Nay rẽ nhánh theo chế độ
  // NGAY TỪ ĐẦU: EXTERNAL_API tra qua API đối tác (`validateCustAndSkuViaApi()`,
  // lib/dsmartPriceExternalApiClient.js, endpoint `/wholesale-price/validate` mới thống nhất); DIRECT_DB
  // vẫn tự SELECT qua `getDsmartPool()` như trước (không đổi).
  //
  // preValidatedCustIds (tuỳ chọn — xem preValidateCustIdsForExternalApi() ngay trên): nếu caller đã TỰ
  // gộp validate 1 lần cho CẢ lượt (Set), DÙNG LẠI kết quả đó thay vì gọi lại API đối tác riêng cho dòng
  // này — nếu KHÔNG truyền (undefined/null, không phải instance Set), giữ NGUYÊN hành vi gốc (tự validate
  // riêng cho ĐÚNG dòng này, như trước khi có tối ưu này).
  const mode = await getPriceOperationMode();
  if (mode === 'EXTERNAL_API') {
    let validCustIds;
    if (preValidatedCustIds instanceof Set) {
      validCustIds = preValidatedCustIds;
    } else {
      ({ validCustIds } = await validateCustAndSkuViaApi({ custIds: [params.custId], skuIds: [] }, await getExternalApiConfig()));
    }
    if (!validCustIds.has(params.custId)) {
      throw new DsmartSqlError(`Mã Khách B2B "${params.custId}" không hợp lệ theo kiểm tra của API đối tác (không có trong DEALER, hoặc đang bị khoá) — kiểm tra lại đúng mã.`);
    }
    const storeScope = await buildStoreScope(targetStoreIds);
    const apiResult = await applyPriceViaApi({ ...params, storeScope }, await getExternalApiConfig());
    const storeResults = await mapApiStoreResults(apiResult.results);
    return { custId: apiResult.custId, skuId: apiResult.skuId, wasOverwrite: apiResult.wasOverwrite, storeResults, storeFanOutError: null };
  }
  // callHoOperation() (xem chú thích đầy đủ tại định nghĩa, ngay trước getDsmartPool()) — bọc CẢ validate +
  // upsert trên pool HO để cooldown áp dụng đúng ngay khi timeout/lỗi kết nối xảy ra ở BƯỚC NÀO cũng được.
  // DIRECT_DB cũng dùng lại preValidatedCustIds khi caller đã gộp sẵn (xem preValidateCustIdsForExternalApi()
  // ngay trên) — giảm tải dư thừa lên ĐÚNG pool HO dùng chung cho mọi dòng. Message giữ NGUYÊN VĂN
  // validateDealerExists() để không đổi trải nghiệm người dùng đang thấy quen.
  const hoResult = await callHoOperation(async () => {
    const pool = await getDsmartPool();
    if (preValidatedCustIds instanceof Set) {
      if (!preValidatedCustIds.has(params.custId)) {
        throw new DsmartSqlError(`Không tìm thấy Mã Khách B2B "${params.custId}" trong danh mục DEALER trên DSmart (hoặc khách hàng đang bị khoá — BLOCK_CODE khác 0) — kiểm tra lại đúng mã, hoặc khách hàng chưa được tạo/đã bị khoá trên DSmart.`);
      }
    } else {
      await validateDealerExists(pool, params.custId);
    }
    return await upsertPriceOnPool(pool, params);
  });
  const { storeResults, storeFanOutError } = await fanOutToStores((storePool) => upsertPriceOnPool(storePool, params), targetStoreIds);
  return { ...hoResult, storeResults, storeFanOutError };
}

// tryOverwriteExistingRow(): thử UPDATE đúng dòng khớp khoá chính thật (CUST_ID, SKU_ID) TRƯỚC — ghi đè ĐỦ
// LẠI toàn bộ các cột bắt buộc (TYPE/UNIT_SYMB/BASE_UNIT/UNITCONV/WSPRICE/VAT_INCL/TAX_CODE/STATUS/FR_DATE/
// TO_DATE/MODI_DATE) theo đúng công thức Lần 4, KHÔNG chỉ sửa Giá/Ngày — mục đích kép: (1) đúng ý "Thêm Giá
// Mới" nghĩa là thay giá hiện có khi đã tồn tại dòng, (2) TỰ khắc phục luôn dòng cũ bị ghi thiếu cột do lỗi
// Lần 3 (TYPE/UNIT_SYMB/... rỗng) mà không cần người dùng tự sửa tay qua SSMS.
//
// LẦN 6 (12/2026, người dùng tự đối chiếu nguyên văn `_job_sp_WEBAPP_Item_Price` trong BRG_APP.sql — phần
// mềm áp giá CŨ, nghi ngờ tool tự thêm sai lệch khi IT báo giá CHƯA đồng bộ xuống được siêu thị): soát lại
// kỹ câu UPDATE gốc `SET T.LASTWSPR=T.WSPRICE, T.WSPRICE = S.WSPRICE, T.OPEN_DATE = GETDATE(), ...` phát
// hiện ĐÚNG 2 điểm bản vá trước đây tự sai lệch so với bản gốc — sửa lại cho khớp 100%:
//   (1) LASTWSPR: bản gốc LUÔN lưu giá CŨ vào cột này trước khi ghi đè — bản vá trước bỏ sót hoàn toàn, giá
//       cũ bị mất không dấu vết. Nay thêm `LASTWSPR = WSPRICE` NGAY TRƯỚC `WSPRICE = @price` trong cùng 1
//       mệnh đề SET — T-SQL đảm bảo mọi biểu thức trong SET đọc giá trị CŨ của dòng (trước khi cập nhật),
//       nên LASTWSPR nhận đúng giá CŨ dù viết trên 1 dòng, khớp đúng ý `T.LASTWSPR=T.WSPRICE` của bản gốc.
//   (2) OPEN_DATE: bản gốc LUÔN set lại `GETDATE()` mỗi lần ghi giá (kể cả ghi đè) — bản vá trước CHỈ set
//       nếu đang NULL (lựa chọn tự thêm, không có trong bản gốc). Nay bỏ hẳn điều kiện ISNULL, LUÔN gán
//       GETDATE() cho khớp đúng bản gốc.
// (Chưa xác nhận được đây có phải nguyên nhân thật của lỗi "chưa đồng bộ xuống siêu thị" hay không — bước
// CSPRICE (DSmart16 Trung Tâm) -> từng siêu thị KHÔNG xuất hiện ở đâu trong BRG_APP.sql, nằm ngoài phạm vi
// mã nguồn đang có; người dùng sẽ hỏi lại đội DSmart/IT về cơ chế đồng bộ đó. Sửa 2 điểm trên vì ĐÃ xác
// nhận chắc chắn là sai lệch thật so với bản gốc, không phụ thuộc kết quả tra cứu thêm.)
//
// Trả về `null` (KHÔNG ném lỗi) nếu UPDATE khớp 0 dòng — nghĩa là CHƯA có dòng nào, caller sẽ tự INSERT mới.
async function tryOverwriteExistingRow(pool, { custId, skuId, unit, unitConv, price, taxCode, frDate, toDate }) {
  const req = pool.request();
  req.input('custId', sql.NVarChar(50), String(custId));
  req.input('skuId', sql.NVarChar(50), String(skuId));
  req.input('unit', sql.NVarChar(10), unit);
  req.input('unitConv', sql.Int, unitConv);
  req.input('price', sql.Decimal(18, 4), Number(price));
  req.input('taxCode', sql.NVarChar(10), taxCode);
  req.input('frDate', sql.DateTime, toDateOnly(frDate));
  req.input('toDate', sql.DateTime, toDateOnly(toDate));
  let result;
  try {
    result = await req.query(`
      UPDATE dbo.CSPRICE
      SET TYPE = '04', UNIT_SYMB = @unit, BASE_UNIT = @unit, UNITCONV = @unitConv,
          LASTWSPR = WSPRICE, WSPRICE = @price,
          VAT_INCL = 1, TAX_CODE = @taxCode, STATUS = 1, FR_DATE = @frDate, TO_DATE = @toDate,
          MODI_DATE = GETDATE(), OPEN_DATE = GETDATE()
      OUTPUT INSERTED.CUST_ID, INSERTED.SKU_ID
      WHERE CUST_ID = @custId AND SKU_ID = @skuId;
    `);
  } catch (err) {
    throw new DsmartSqlError(`Lỗi ghi đè CSPRICE (CUST_ID=${custId}, SKU_ID=${skuId}): ${err.message}`, err);
  }
  const rows = result.recordset || [];
  if (!rows.length) return null; // chưa có dòng nào khớp -> caller tự INSERT mới
  return naturalKeyFromRow(rows[0]);
}

// insertNewRow(): chỉ gọi khi tryOverwriteExistingRow() xác nhận CHƯA có dòng nào cho cặp (CUST_ID, SKU_ID)
// — INSERT dòng THẬT SỰ mới theo đúng công thức Lần 4.
async function insertNewRow(pool, { custId, skuId, unit, unitConv, price, taxCode, frDate, toDate }) {
  const req = pool.request();
  req.input('custId', sql.NVarChar(50), String(custId));
  req.input('skuId', sql.NVarChar(50), String(skuId));
  req.input('unit', sql.NVarChar(10), unit);
  req.input('unitConv', sql.Int, unitConv);
  req.input('price', sql.Decimal(18, 4), Number(price));
  req.input('taxCode', sql.NVarChar(10), taxCode);
  req.input('frDate', sql.DateTime, toDateOnly(frDate));
  req.input('toDate', sql.DateTime, toDateOnly(toDate));
  let result;
  try {
    result = await req.query(`
      INSERT INTO dbo.CSPRICE (CUST_ID, TYPE, SKU_ID, UNIT_SYMB, BASE_UNIT, UNITCONV, WSPRICE, VAT_INCL, TAX_CODE, OPEN_DATE, MODI_DATE, STATUS, FR_DATE, TO_DATE)
      OUTPUT INSERTED.CUST_ID, INSERTED.SKU_ID
      VALUES (@custId, '04', @skuId, @unit, @unit, @unitConv, @price, 1, @taxCode, GETDATE(), GETDATE(), 1, @frDate, @toDate);
    `);
  } catch (err) {
    // Hiếm gặp: 2 request đồng thời cùng thêm giá MỚI cho đúng 1 cặp — xem chú thích ở insertWholesalePrice().
    throw new DsmartSqlError(`Lỗi ghi CSPRICE (THÊM MỚI, CUST_ID=${custId}, SKU_ID=${skuId}): ${err.message}`, err);
  }
  const rows = result.recordset || [];
  if (!rows.length) {
    throw new DsmartSqlError('DSmart không trả lại dòng vừa thêm (OUTPUT INSERTED rỗng) — kiểm tra thủ công trên DSmart xem dòng đã được ghi chưa.');
  }
  return naturalKeyFromRow(rows[0]);
}

// lookupSkuDefUnitInfo(pool, skuId): tra Đơn Vị Tính (PICEUNIT, dùng chung cho cả UNIT_SYMB lẫn BASE_UNIT
// — đúng công thức BRG_APP) + Hệ Số Quy Đổi (UNITCONV) + Mã Thuế (TAX_CODE) theo Mã Sản Phẩm từ bảng
// `dbo.SKU_DEF` — CÙNG CSDL DSmart16 nhưng KHÁC bảng CSPRICE, nên quyền SELECT bị chặn trên CSPRICE (xem
// chú thích ở trên) KHÔNG áp dụng cho bảng này — tài khoản SQL cần được GRANT RIÊNG quyền SELECT trên
// dbo.SKU_DEF (đội DBA xác nhận/cấp thêm). Phân biệt rõ 2 nguyên nhân lỗi khác nhau để người dùng biết
// hướng xử lý đúng: (1) bị từ chối quyền -> cần xin GRANT SELECT; (2) không tìm thấy/thiếu dữ liệu SKU_ID
// -> cần bổ sung danh mục sản phẩm trên DSmart, không phải lỗi quyền.
async function lookupSkuDefUnitInfo(pool, skuId) {
  const req = pool.request();
  req.input('skuId', sql.NVarChar(50), String(skuId));
  let result;
  try {
    result = await req.query('SELECT PICEUNIT, UNITCONV, TAX_CODE FROM dbo.SKU_DEF WHERE SKU_ID = @skuId;');
  } catch (err) {
    throw new DsmartSqlError(`Lỗi tra Đơn Vị Tính/Thuế theo Mã Sản Phẩm (bảng SKU_DEF, SKU_ID=${skuId}): ${err.message} — kiểm tra tài khoản SQL đã được GRANT SELECT trên dbo.SKU_DEF chưa (khác quyền trên CSPRICE).`, err);
  }
  const row = result.recordset?.[0];
  if (!row) {
    throw new DsmartSqlError(`Không tìm thấy Mã Sản Phẩm "${skuId}" trong danh mục SKU_DEF trên DSmart — kiểm tra lại đúng Mã Sản Phẩm, hoặc sản phẩm chưa được tạo trên DSmart.`);
  }
  const unit = String(row.PICEUNIT || '').trim();
  const taxCode = String(row.TAX_CODE || '').trim();
  const unitConvNum = Number(row.UNITCONV);
  if (!unit || !taxCode || !Number.isFinite(unitConvNum)) {
    throw new DsmartSqlError(`Mã Sản Phẩm "${skuId}" thiếu dữ liệu Đơn Vị Tính/Hệ Số Quy Đổi/Mã Thuế trong SKU_DEF (PICEUNIT="${unit}", UNITCONV=${row.UNITCONV}, TAX_CODE="${taxCode}") — cần đội DSmart bổ sung đầy đủ danh mục sản phẩm trước khi áp giá.`);
  }
  return { unit, unitConv: unitConvNum, taxCode };
}

// checkSkuDefExists(pool, skuIds) — bản TRA HÀNG LOẠT của lookupSkuDefUnitInfo(), dùng riêng cho
// POST /preview (12/2026, theo yêu cầu người dùng: "nên kt mã ncc và mã hàng trong review thay vì khi ấn
// ghi" — SKU_DEF trước nay CHỈ được tra ở bước ghi thật, bên trong upsertPriceOnPool(), nên preview không
// bắt được Mã Sản Phẩm sai cho tới khi bấm ghi). CHỈ tra tại DSmart16 Trung Tâm (cùng phạm vi
// validateDealerExists()/checkDealerCustIds() ở dưới) — KHÔNG thể biết trước preview sẽ áp cho siêu thị
// nào (chọn sau khi xem trước), nên nếu HO hợp lệ nhưng 1 siêu thị cụ thể lại thiếu đúng SKU_ID đó, lần
// fan-out ĐẦU TIÊN xuống siêu thị đó vẫn sẽ tự báo lỗi rõ trong storeResults như từ trước tới nay — preview
// chỉ giúp bắt lỗi SỚM cho trường hợp phổ biến hơn nhiều (gõ nhầm/chưa tạo Mã Sản Phẩm ở DSmart nói chung).
// Trả về 1 `Map<skuId, lỗi|null>` — `null` nghĩa là HỢP LỆ; khác `null` là lý do không hợp lệ, phân biệt
// rõ 2 nguyên nhân giống lookupSkuDefUnitInfo(): không tìm thấy, HOẶC thiếu dữ liệu Đơn Vị Tính/Thuế.
async function checkSkuDefExists(pool, skuIds) {
  const unique = [...new Set(skuIds)];
  const resultMap = new Map();
  if (!unique.length) return resultMap;
  const req = pool.request();
  const placeholders = unique.map((id, i) => {
    const p = `s${i}`;
    req.input(p, sql.NVarChar(50), String(id));
    return `@${p}`;
  });
  let result;
  try {
    result = await req.query(`SELECT SKU_ID, PICEUNIT, UNITCONV, TAX_CODE FROM dbo.SKU_DEF WHERE SKU_ID IN (${placeholders.join(', ')});`);
  } catch (err) {
    throw new DsmartSqlError(`Lỗi kiểm tra danh sách Mã Sản Phẩm trong danh mục SKU_DEF: ${err.message} — kiểm tra tài khoản SQL đã được GRANT SELECT trên dbo.SKU_DEF chưa (khác quyền trên CSPRICE).`, err);
  }
  const foundBySkuId = new Map((result.recordset || []).map(r => [String(r.SKU_ID).trim(), r]));
  for (const skuId of unique) {
    const row = foundBySkuId.get(skuId);
    if (!row) {
      resultMap.set(skuId, `Không tìm thấy Mã Sản Phẩm "${skuId}" trong danh mục SKU_DEF trên DSmart — kiểm tra lại đúng Mã Sản Phẩm, hoặc sản phẩm chưa được tạo trên DSmart`);
      continue;
    }
    const unit = String(row.PICEUNIT || '').trim();
    const taxCode = String(row.TAX_CODE || '').trim();
    const unitConvNum = Number(row.UNITCONV);
    if (!unit || !taxCode || !Number.isFinite(unitConvNum)) {
      resultMap.set(skuId, `Mã Sản Phẩm "${skuId}" thiếu dữ liệu Đơn Vị Tính/Hệ Số Quy Đổi/Mã Thuế trong SKU_DEF — cần đội DSmart bổ sung đầy đủ danh mục sản phẩm`);
      continue;
    }
    resultMap.set(skuId, null);
  }
  return resultMap;
}

// validateDealerExists(pool, custId) — CHẶN CỨNG Mã Khách B2B không hợp lệ TRƯỚC khi ghi giá (12/2026,
// theo yêu cầu người dùng, sau khi gỡ hẳn cảnh báo MỀM custIdExistsInCsprice() cũ: "Nếu không có thì
// không cho nhập nữa. Bạn phải kiểm tra chứ"). Người dùng gửi nguyên văn `BRG_APP.sql` (phần mềm áp giá
// CŨ) — lộ ra bảng `dbo.DEALER` (CUST_ID/CUST_NAME/TYPE/BLOCK_CODE) qua `sp_BRG_WEBAPP_VendorExist`, sau
// đó tự hỏi DBA và XÁC NHẬN đây chính là danh mục khách hàng B2B THẬT trên DSmart16 (gửi kèm dữ liệu thật
// đối chiếu). Dùng ĐÚNG điều kiện `sp_BRG_WEBAPP_VendorExist` đã dùng: `BLOCK_CODE = 0` (khách đang bị
// khoá cũng coi như KHÔNG hợp lệ, chặn luôn — nếu sai ý người dùng thì sửa lại điều kiện này sau).
//
// Cần GRANT SELECT RIÊNG trên `dbo.DEALER` (độc lập hoàn toàn với quyền trên CSPRICE/SKU_DEF, xem lịch sử
// 2 lỗi thật về quyền SELECT ở phần đầu file) — xem testDealerAccess() để đội IT tự xác nhận quyền đã đủ.
// CHỈ kiểm tra tồn tại/trạng thái khoá — KHÔNG đọc/trả về CUST_NAME (dữ liệu DSmart16 lưu tiếng Việt theo
// bảng mã TCVN3 cũ — xem `fTCVNToUnicode()`/`Unicode2TCVN()` trong BRG_APP.sql — giải mã đúng cần bảng
// chuyển đổi riêng, không cần thiết chỉ để xác nhận tồn tại).
async function validateDealerExists(pool, custId) {
  const req = pool.request();
  req.input('custId', sql.NVarChar(50), String(custId));
  let result;
  try {
    result = await req.query('SELECT CUST_ID FROM dbo.DEALER WHERE CUST_ID = @custId AND BLOCK_CODE = 0;');
  } catch (err) {
    // Giữ `cause` (12/2026, phát hiện khi làm callHoOperation() ở trên — THIẾU `err` làm cause ở đây khiến
    // `err.code` ('ETIMEOUT') KHÔNG được giữ lại trên lỗi mới, nên callHoOperation() không nhận diện được
    // đây là "HO tạm không khả dụng" nếu timeout xảy ra NGAY Ở BƯỚC kiểm tra Mã Khách B2B, trước cả bước
    // ghi CSPRICE. ĐÂY LÀ CHỖ QUAN TRỌNG NHẤT cần vá vì nằm trên đường gọi CHÍNH được callHoOperation() bọc
    // — review độc lập (12/2026) phát hiện thêm 2 chỗ KHÁC cùng file cũng thiếu cause y hệt
    // (checkSkuDefExists()/checkDealerCustIds() ở bản TRA HÀNG LOẠT ngay dưới) đã vá CÙNG lúc cho nhất
    // quán, dù 2 hàm đó hiện CHƯA được callHoOperation() bọc (chỉ 1 lượt BULK/request, xem chú thích tại
    // định nghĩa callHoOperation()) nên không gây lỗi chức năng ngay — chỉ là tránh để sót nếu sau này mở
    // rộng phạm vi bọc.
    throw new DsmartSqlError(`Lỗi kiểm tra Mã Khách B2B "${custId}" trong danh mục DEALER: ${err.message} — kiểm tra tài khoản SQL đã được GRANT SELECT trên dbo.DEALER chưa (khác quyền trên CSPRICE/SKU_DEF).`, err);
  }
  if (!result.recordset?.length) {
    throw new DsmartSqlError(`Không tìm thấy Mã Khách B2B "${custId}" trong danh mục DEALER trên DSmart (hoặc khách hàng đang bị khoá — BLOCK_CODE khác 0) — kiểm tra lại đúng mã, hoặc khách hàng chưa được tạo/đã bị khoá trên DSmart.`);
  }
}

// checkDealerCustIds(pool, custIds) — bản TRA HÀNG LOẠT của validateDealerExists(), dùng riêng cho
// POST /preview (12/2026, theo phát hiện thực tế người dùng: màn xem trước vẫn báo "✅ Sẽ thêm mới" cho
// Mã Khách B2B CHƯA CÓ thật trên DEALER, vì validateDealerExists() trước nay CHỈ chạy ở bước ghi thật
// insertWholesalePrice() — preview thuần đọc file, KHÔNG đụng DSmart, nên không bắt được lỗi này cho tới
// khi bấm ghi). Trả về 1 `Set` các CUST_ID HỢP LỆ (có trong DEALER, BLOCK_CODE=0) trong số `custIds`
// truyền vào — route tự so để gắn lỗi đúng dòng, KHÔNG ném lỗi cho TỪNG custId không hợp lệ (khác
// validateDealerExists() vốn ném lỗi ngay cho an toàn khi ghi thật) vì ở đây cần xem đủ TOÀN BỘ file.
// Chỉ 1 câu SELECT duy nhất (IN list tham số hoá, KHÔNG nối chuỗi trực tiếp) dù file có hàng ngàn dòng,
// miễn số CUST_ID PHÂN BIỆT không quá lớn (MAX_ROWS=2000 ở lib/dsmartWholesalePriceFileParser.js).
async function checkDealerCustIds(pool, custIds) {
  const unique = [...new Set(custIds)];
  if (!unique.length) return new Set();
  const req = pool.request();
  const placeholders = unique.map((id, i) => {
    const p = `c${i}`;
    req.input(p, sql.NVarChar(50), String(id));
    return `@${p}`;
  });
  let result;
  try {
    result = await req.query(`SELECT CUST_ID FROM dbo.DEALER WHERE BLOCK_CODE = 0 AND CUST_ID IN (${placeholders.join(', ')});`);
  } catch (err) {
    throw new DsmartSqlError(`Lỗi kiểm tra danh sách Mã Khách B2B trong danh mục DEALER: ${err.message} — kiểm tra tài khoản SQL đã được GRANT SELECT trên dbo.DEALER chưa (khác quyền trên CSPRICE/SKU_DEF).`, err);
  }
  return new Set((result.recordset || []).map(r => String(r.CUST_ID).trim()));
}

// checkDealerAndSkuDef(custIds, skuIds) — bản DÙNG CHUNG cho POST /preview (12/2026), tự rẽ nhánh ĐÚNG
// theo đường ghi giá đang dùng (PriceOperationMode), KHÔNG để route /preview tự quyết định gọi SQL hay
// API — theo yêu cầu người dùng: "bạn sử dụng phương thức nào thì kiểm tra qua phương thức đó giúp mình
// nhé, có thể sau này vì an toàn mình sẽ chặn kết nối sql trực tiếp". Chế độ EXTERNAL_API: gọi THẲNG API
// đối tác (`validateCustAndSkuViaApi()`), KHÔNG mở kết nối SQL trực tiếp tới DSmart16 (dù chỉ để tra
// DEALER/SKU_DEF). Chế độ DIRECT_DB (mặc định): vẫn tự SELECT qua `getDsmartPool()` như trước, chạy song
// song 2 câu tra DEALER + SKU_DEF cho nhanh. Trả về ĐÚNG shape ở cả 2 nhánh:
// `{ validCustIds: Set<string>, skuDefErrors: Map<string, string|null> }`.
async function checkDealerAndSkuDef(custIds, skuIds) {
  if (await getPriceOperationMode() === 'EXTERNAL_API') {
    return validateCustAndSkuViaApi({ custIds, skuIds }, await getExternalApiConfig());
  }
  const pool = await getDsmartPool();
  const [validCustIds, skuDefErrors] = await Promise.all([
    checkDealerCustIds(pool, custIds),
    checkSkuDefExists(pool, skuIds)
  ]);
  return { validCustIds, skuDefErrors };
}

// naturalKeyFromRow(row): chuyển 1 dòng kết quả OUTPUT (hoặc tương đương) thành object "khoá tự nhiên"
// dsmartKey chuẩn — dùng chung cho insert/update.
function naturalKeyFromRow(row) {
  return { custId: String(row.CUST_ID).trim(), skuId: String(row.SKU_ID).trim() };
}

// buildNaturalKeyWhere(req, dsmartKey): gán tham số hoá đúng 2 cột khoá chính thật (CUST_ID, SKU_ID) vào
// request SQL đã cho, trả về mệnh đề WHERE tương ứng.
function buildNaturalKeyWhere(req, dsmartKey) {
  if (!dsmartKey || typeof dsmartKey !== 'object') {
    throw new DsmartSqlError('Thiếu khoá tự nhiên (dsmartKey) của dòng CSPRICE cần sửa/xoá — dữ liệu nội bộ có thể bị hỏng, liên hệ đội phát triển.');
  }
  const { custId, skuId } = dsmartKey;
  if (custId == null || skuId == null) {
    throw new DsmartSqlError(`Khoá tự nhiên (dsmartKey) thiếu 1 trong các trường ${NATURAL_KEY_COLUMNS.join('/')} — không thể xác định đúng 1 dòng CSPRICE để sửa/xoá an toàn.`);
  }
  req.input('kCustId', sql.NVarChar(50), String(custId));
  req.input('kSkuId', sql.NVarChar(50), String(skuId));
  return 'CUST_ID = @kCustId AND SKU_ID = @kSkuId';
}

// updateWholesalePrice(): SỬA đúng 1 dòng đã có sẵn (khớp theo dsmartKey — khoá chính thật CUST_ID+SKU_ID,
// xem Lần 5 ở đầu file) — CHỈ sửa Giá/Ngày, không đụng cột nào khác. Chạy trong 1 transaction, dùng OUTPUT
// để vừa biết số dòng bị ảnh hưởng vừa lấy lại khoá, KHÔNG cần câu SELECT riêng nào (xem chú thích quyền
// SQL ở trên). Từ Lần 5: khoá CHỈ gồm CUST_ID+SKU_ID (không còn gồm FR_DATE/TO_DATE như giả định Lần 2 sai)
// nên đổi Giá/Ngày KHÔNG làm khoá đổi theo nữa — vẫn trả về khoá (giờ luôn giống khoá cũ) để caller lưu đè
// lại cho nhất quán, dù không còn bắt buộc như trước.
async function updateWholesalePrice(params, targetStoreIds) {
  if (!Number.isFinite(Number(params.price))) {
    throw new DsmartSqlError(`Giá trị Giá không hợp lệ: ${params.price}`);
  }
  // Chế độ "🌐 Giá Theo API" (xem chú thích ở insertWholesalePrice()): "Sửa" cũng chỉ là gọi lại ĐÚNG 1
  // operation "Set/Upsert Price" theo hợp đồng API — custId/skuId lấy từ dsmartKey (luôn = custId/skuId
  // thật của dòng, xem naturalKeyFromRow()), KHÔNG cần phân biệt Thêm/Sửa ở phía đối tác.
  if (await getPriceOperationMode() === 'EXTERNAL_API') {
    const storeScope = await buildStoreScope(targetStoreIds);
    const apiResult = await applyPriceViaApi({ custId: params.dsmartKey?.custId, skuId: params.dsmartKey?.skuId, price: params.price, frDate: params.frDate, toDate: params.toDate, storeScope }, await getExternalApiConfig());
    const storeResults = await mapApiStoreResults(apiResult.results);
    return { custId: apiResult.custId, skuId: apiResult.skuId, storeResults, storeFanOutError: null };
  }
  // callHoOperation() (xem chú thích đầy đủ tại định nghĩa, ngay trước getDsmartPool()).
  const hoResult = await callHoOperation(async () => {
    const pool = await getDsmartPool();
    return await updatePriceOnPool(pool, params);
  });
  const { storeResults, storeFanOutError } = await fanOutToStores((storePool) => updatePriceOnPool(storePool, params), targetStoreIds);
  return { ...hoResult, storeResults, storeFanOutError };
}

// updatePriceOnPool(pool, ...): phần LÕI pool-agnostic của updateWholesalePrice() — tái dùng cho FAN-OUT
// xuống từng siêu thị (xem fanOutToStores() ở đầu file). Nếu 1 siêu thị KHÔNG có dòng này (0 dòng khớp —
// VD lần đầu bật fan-out, siêu thị đó chưa từng có giá này), hàm ném lỗi rõ ràng (không tự fallback sang
// INSERT) — "Sửa" LUÔN có nghĩa "dòng đã tồn tại", báo lỗi đúng để IT biết cần "Thêm Giá Mới" ở siêu thị
// đó trước, không âm thầm ghi 1 dòng thiếu cột (upsertPriceOnPool mới có đủ UNIT_SYMB/TAX_CODE/...).
async function updatePriceOnPool(pool, { dsmartKey, price, frDate, toDate }) {
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin();
  } catch (err) {
    throw new DsmartSqlError(`Lỗi mở giao dịch (transaction) CSPRICE trước khi sửa: ${err.message}`, err);
  }
  let rows;
  try {
    const req = transaction.request();
    const whereClause = buildNaturalKeyWhere(req, dsmartKey);
    req.input('newPrice', sql.Decimal(18, 4), Number(price));
    req.input('newFrDate', sql.DateTime, toDateOnly(frDate));
    req.input('newToDate', sql.DateTime, toDateOnly(toDate));
    const result = await req.query(`
      UPDATE dbo.CSPRICE SET WSPRICE = @newPrice, FR_DATE = @newFrDate, TO_DATE = @newToDate
      OUTPUT INSERTED.CUST_ID, INSERTED.SKU_ID
      WHERE ${whereClause};
    `);
    rows = result.recordset || [];
  } catch (err) {
    try { await transaction.rollback(); } catch (_) { /* transaction có thể đã tự đóng nếu lỗi kết nối giữa chừng */ }
    throw new DsmartSqlError(`Lỗi ghi CSPRICE (SỬA, CUST_ID=${dsmartKey?.custId}/SKU_ID=${dsmartKey?.skuId}): ${err.message}`, err);
  }
  if (rows.length > 1) {
    try { await transaction.rollback(); } catch (_) { /* vẫn báo lỗi chính dù rollback lỗi */ }
    throw new DsmartSqlError(`Khoá tự nhiên đã lưu khớp ${rows.length} dòng CSPRICE (không còn DUY NHẤT) — ĐÃ HOÀN TÁC (rollback), KHÔNG dòng nào thực sự bị sửa, liên hệ đội phát triển kiểm tra thủ công trước khi thử lại.`);
  }
  if (rows.length === 0) {
    try { await transaction.commit(); } catch (_) { /* không có thay đổi để mất */ }
    throw new DsmartSqlError('Không tìm thấy dòng CSPRICE khớp đúng khoá tự nhiên đã lưu để sửa — có thể đã bị xoá/sửa thủ công ngoài hệ thống này.');
  }
  try {
    await transaction.commit();
  } catch (err) {
    throw new DsmartSqlError(`Lỗi xác nhận (commit) giao dịch CSPRICE sau khi sửa: ${err.message}`, err);
  }
  return naturalKeyFromRow(rows[0]);
}

// deleteWholesalePrice(): XOÁ THẬT đúng 1 dòng (khớp theo dsmartKey — khoá tự nhiên) khỏi CSPRICE — KHÔNG
// hoàn tác được SAU KHI commit. Cùng cơ chế transaction + OUTUT như updateWholesalePrice() ở trên — khớp
// >1 dòng thì ROLLBACK (không xoá gì cả), khớp 0 dòng thì coi như đã đạt mục tiêu (không ném lỗi).
async function deleteWholesalePrice(params, targetStoreIds) {
  // Chế độ "🌐 Giá Theo API" (xem chú thích ở insertWholesalePrice()).
  if (await getPriceOperationMode() === 'EXTERNAL_API') {
    const storeScope = await buildStoreScope(targetStoreIds);
    const apiResult = await deletePriceViaApi({ custId: params.dsmartKey?.custId, skuId: params.dsmartKey?.skuId, storeScope }, await getExternalApiConfig());
    const storeResults = await mapApiStoreResults(apiResult.results);
    return { alreadyGone: apiResult.alreadyGone, storeResults, storeFanOutError: null };
  }
  // callHoOperation() (xem chú thích đầy đủ tại định nghĩa, ngay trước getDsmartPool()).
  const hoResult = await callHoOperation(async () => {
    const pool = await getDsmartPool();
    return await deletePriceOnPool(pool, params);
  });
  const { storeResults, storeFanOutError } = await fanOutToStores((storePool) => deletePriceOnPool(storePool, params), targetStoreIds);
  return { ...hoResult, storeResults, storeFanOutError };
}

// deletePriceOnPool(pool, ...): phần LÕI pool-agnostic của deleteWholesalePrice() — tái dùng cho FAN-OUT
// (xem fanOutToStores() ở đầu file). 0 dòng khớp ở 1 siêu thị KHÔNG ném lỗi (coi như đã đạt mục tiêu,
// giống hành vi ở HO) — siêu thị đó vẫn báo "ok: true" trong storeResults.
async function deletePriceOnPool(pool, { dsmartKey }) {
  const transaction = new sql.Transaction(pool);
  try {
    await transaction.begin();
  } catch (err) {
    throw new DsmartSqlError(`Lỗi mở giao dịch (transaction) CSPRICE trước khi xoá: ${err.message}`, err);
  }
  let rows;
  try {
    const req = transaction.request();
    const whereClause = buildNaturalKeyWhere(req, dsmartKey);
    const result = await req.query(`
      DELETE FROM dbo.CSPRICE
      OUTPUT DELETED.CUST_ID
      WHERE ${whereClause};
    `);
    rows = result.recordset || [];
  } catch (err) {
    try { await transaction.rollback(); } catch (_) { /* transaction có thể đã tự đóng nếu lỗi kết nối giữa chừng */ }
    throw new DsmartSqlError(`Lỗi xoá CSPRICE (CUST_ID=${dsmartKey?.custId}/SKU_ID=${dsmartKey?.skuId}): ${err.message}`, err);
  }
  if (rows.length > 1) {
    try { await transaction.rollback(); } catch (_) { /* vẫn báo lỗi chính dù rollback lỗi */ }
    throw new DsmartSqlError(`Khoá tự nhiên đã lưu khớp ${rows.length} dòng CSPRICE (không còn DUY NHẤT) — ĐÃ HOÀN TÁC (rollback), KHÔNG dòng nào thực sự bị xoá, liên hệ đội phát triển kiểm tra thủ công trước khi thử lại.`);
  }
  if (rows.length === 0) {
    try { await transaction.commit(); } catch (_) { /* không có gì để mất */ }
    // Dòng không còn tồn tại (có thể đã bị xoá thủ công/lần trước) — KHÔNG ném lỗi (coi như đã đạt mục
    // tiêu "dòng này không còn trong CSPRICE"), chỉ báo rõ cho caller để ghi chú lại lịch sử.
    return { alreadyGone: true };
  }
  try {
    await transaction.commit();
  } catch (err) {
    throw new DsmartSqlError(`Lỗi xác nhận (commit) giao dịch CSPRICE sau khi xoá: ${err.message}`, err);
  }
  return { alreadyGone: false };
}

// testDsmartConnection(overrideCfg): kiểm tra kết nối NGAY — dùng cho nút "🔌 Kiểm Tra Kết Nối" ở màn
// Cấu Hình Kết Nối (12/2026, theo yêu cầu người dùng). Có 2 chế độ:
//  - overrideCfg CÓ giá trị (đang gõ dở trên form, CHƯA bấm Lưu): mở 1 pool TẠM THỜI RIÊNG (không đụng
//    tới cachedPool đang dùng cho ghi dữ liệu thật), test xong đóng ngay — để admin kiểm tra trước khi
//    lưu, tránh lưu nhầm cấu hình sai rồi mới phát hiện lúc Thêm Giá Mới thật.
//  - overrideCfg KHÔNG truyền: test đúng cấu hình ĐÃ LƯU, tái dùng getDsmartPool() (đúng pool cache dùng
//    cho ghi dữ liệu thật — không mở thêm kết nối thừa).
// Câu lệnh kiểm tra CHỈ "SELECT 1" (hằng số, không đụng bảng nào) — không cần quyền SELECT trên CSPRICE,
// khớp đúng tài khoản chỉ được GRANT INSERT/UPDATE/DELETE (xem hướng dẫn tạo tài khoản đã trao đổi).
async function testDsmartConnection(overrideCfg) {
  if (!overrideCfg) {
    const pool = await getDsmartPool();
    const started = Date.now();
    await pool.request().query('SELECT 1 AS ok;');
    return { ms: Date.now() - started };
  }
  const { host, port, database, user, password } = overrideCfg;
  if (!host || !database || !user || !password) {
    throw new DsmartConfigError('Thiếu Host/Tên CSDL/Tài khoản/Mật khẩu để kiểm tra kết nối.');
  }
  const pool = new sql.ConnectionPool({
    server: host,
    port: port || 1433,
    database,
    user,
    password,
    options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
    pool: { max: 1, min: 0, idleTimeoutMillis: 5000 },
    requestTimeout: 10000,
    connectionTimeout: 10000
  });
  const started = Date.now();
  try {
    await pool.connect();
    await pool.request().query('SELECT 1 AS ok;');
  } catch (err) {
    throw new DsmartConfigError(`Không kết nối được tới DSmart16 Trung Tâm (${host}:${port || 1433}/${database}): ${err.message}`);
  } finally {
    try { await pool.close(); } catch (_) { /* phớt lờ lỗi đóng pool tạm, không ảnh hưởng kết quả test */ }
  }
  return { ms: Date.now() - started };
}

// testSkuDefAccess(overrideCfg): kiểm tra tài khoản SQL có đọc được dbo.SKU_DEF không — nút "🔍 Kiểm Tra
// Quyền Đọc SKU_DEF" (12/2026, sau khi insertWholesalePrice() cần tra SKU_DEF để lấy đủ Đơn Vị Tính/Hệ
// Số Quy Đổi/Mã Thuế, xem lookupSkuDefUnitInfo()) — để đội IT tự xác nhận quyền đã được cấp đủ TRƯỚC khi
// thử ghi giá thật, không cần đợi submit 1 dòng thật rồi mới biết lỗi quyền. Cùng khuôn 2 chế độ như
// testDsmartConnection() ở dưới (cấu hình đã lưu / giá trị đang gõ dở).
async function testSkuDefAccess(overrideCfg) {
  async function runCheck(pool) {
    const started = Date.now();
    let result;
    try {
      result = await pool.request().query('SELECT TOP 1 SKU_ID, PICEUNIT, UNITCONV, TAX_CODE FROM dbo.SKU_DEF;');
    } catch (err) {
      throw new DsmartConfigError(`Không đọc được bảng dbo.SKU_DEF (cần quyền SELECT riêng, khác quyền trên CSPRICE): ${err.message}`);
    }
    return { ms: Date.now() - started, sampleRow: result.recordset?.[0] || null };
  }
  if (!overrideCfg) {
    const pool = await getDsmartPool();
    return runCheck(pool);
  }
  const { host, port, database, user, password } = overrideCfg;
  if (!host || !database || !user || !password) {
    throw new DsmartConfigError('Thiếu Host/Tên CSDL/Tài khoản/Mật khẩu để kiểm tra quyền đọc SKU_DEF.');
  }
  const pool = new sql.ConnectionPool({
    server: host, port: port || 1433, database, user, password,
    options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
    pool: { max: 1, min: 0, idleTimeoutMillis: 5000 },
    requestTimeout: 10000, connectionTimeout: 10000
  });
  try {
    await pool.connect();
  } catch (err) {
    throw new DsmartConfigError(`Không kết nối được tới DSmart16 Trung Tâm (${host}:${port || 1433}/${database}): ${err.message}`);
  }
  try {
    return await runCheck(pool);
  } finally {
    try { await pool.close(); } catch (_) { /* phớt lờ lỗi đóng pool tạm */ }
  }
}

// testDealerAccess(overrideCfg): kiểm tra tài khoản SQL có đọc được dbo.DEALER không — nút "🔍 Kiểm Tra
// Quyền Đọc DEALER" (12/2026, sau khi insertWholesalePrice() bắt buộc tra DEALER để chặn cứng Mã Khách
// B2B không hợp lệ, xem validateDealerExists()) — đúng khuôn testSkuDefAccess() ở trên, để đội IT tự xác
// nhận quyền đã được cấp đủ TRƯỚC khi thử ghi giá thật.
async function testDealerAccess(overrideCfg) {
  async function runCheck(pool) {
    const started = Date.now();
    let result;
    try {
      result = await pool.request().query('SELECT TOP 1 CUST_ID FROM dbo.DEALER;');
    } catch (err) {
      throw new DsmartConfigError(`Không đọc được bảng dbo.DEALER (cần quyền SELECT riêng, khác quyền trên CSPRICE/SKU_DEF): ${err.message}`);
    }
    return { ms: Date.now() - started, sampleRow: result.recordset?.[0] || null };
  }
  if (!overrideCfg) {
    const pool = await getDsmartPool();
    return runCheck(pool);
  }
  const { host, port, database, user, password } = overrideCfg;
  if (!host || !database || !user || !password) {
    throw new DsmartConfigError('Thiếu Host/Tên CSDL/Tài khoản/Mật khẩu để kiểm tra quyền đọc DEALER.');
  }
  const pool = new sql.ConnectionPool({
    server: host, port: port || 1433, database, user, password,
    options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
    pool: { max: 1, min: 0, idleTimeoutMillis: 5000 },
    requestTimeout: 10000, connectionTimeout: 10000
  });
  try {
    await pool.connect();
  } catch (err) {
    throw new DsmartConfigError(`Không kết nối được tới DSmart16 Trung Tâm (${host}:${port || 1433}/${database}): ${err.message}`);
  }
  try {
    return await runCheck(pool);
  } finally {
    try { await pool.close(); } catch (_) { /* phớt lờ lỗi đóng pool tạm */ }
  }
}

// inspectCspriceColumns(overrideCfg): LIỆT KÊ THẬT các cột của dbo.CSPRICE trên DSmart16 Trung Tâm + mọi
// PRIMARY KEY/UNIQUE INDEX khai báo thật (nếu có) — nút "🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE" (12/2026).
//
// LỊCH SỬ (2 lần vá liên tiếp trên CÙNG 1 giả định sai, nêu rõ để không lặp lại): lần 1 giả định "CSPRICE
// có cột ID tự tăng tên ID" -> lỗi "Invalid column name 'ID'." -> vá bằng cách TỰ TRA sys.identity_columns
// thay vì hard-code "ID". Lần 2 (người dùng gửi ảnh chụp thật kết quả bấm nút này): sys.identity_columns
// trả về RỖNG — CSPRICE HOÀN TOÀN KHÔNG CÓ cột identity nào (không phải lỗi tên cột, mà bảng này THỰC SỰ
// dùng khoá tự nhiên nhiều cột) -> vá lần 2 bằng khoá tự nhiên NATURAL_KEY_COLUMNS (xem chú thích đầy đủ ở
// đầu file/insertWholesalePrice()). Nút này giờ mở rộng thêm: hiển thị PRIMARY KEY/UNIQUE INDEX khai báo
// thật trên CSPRICE (nếu CÓ) để đội IT/DBA tự đối chiếu xem khoá tự nhiên hệ thống đang dùng có khớp đúng
// ý đồ thiết kế thật của DSmart hay không — vẫn hoạt động đúng dù không tìm thấy khoá nào (các lớp an toàn
// đếm COUNT(*)/chặn khớp >1 dòng ở updateWholesalePrice()/deleteWholesalePrice() không phụ thuộc kết quả
// tra cứu này, đây CHỈ là công cụ chẩn đoán/đối chiếu thêm).
//
// CHỈ ĐỌC METADATA (INFORMATION_SCHEMA.COLUMNS + sys.identity_columns + sys.indexes) — KHÔNG đọc bất kỳ
// dữ liệu THẬT nào trong CSPRICE, nên KHÔNG cần quyền SELECT trên dữ liệu bảng (cùng tinh thần
// testDsmartConnection() "SELECT 1" ở trên — tài khoản chỉ GRANT INSERT/UPDATE/DELETE vẫn thấy được
// metadata của bảng mình có ít nhất 1 quyền, đây là hành vi chuẩn của SQL Server, không phải giả định).
async function inspectCspriceColumns(overrideCfg) {
  let pool;
  let shouldClose = false;
  if (overrideCfg) {
    const { host, port, database, user, password } = overrideCfg;
    if (!host || !database || !user || !password) {
      throw new DsmartConfigError('Thiếu Host/Tên CSDL/Tài khoản/Mật khẩu để kiểm tra cấu trúc bảng.');
    }
    pool = new sql.ConnectionPool({
      server: host, port: port || 1433, database, user, password,
      options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
      pool: { max: 1, min: 0, idleTimeoutMillis: 5000 },
      requestTimeout: 10000, connectionTimeout: 10000
    });
    try {
      await pool.connect();
    } catch (err) {
      throw new DsmartConfigError(`Không kết nối được tới DSmart16 Trung Tâm (${host}:${port || 1433}/${database}): ${err.message}`);
    }
    shouldClose = true;
  } else {
    pool = await getDsmartPool();
  }
  try {
    const colsResult = await pool.request().query(`
      SELECT COLUMN_NAME, DATA_TYPE, IS_NULLABLE
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'CSPRICE'
      ORDER BY ORDINAL_POSITION;
    `);
    const idResult = await pool.request().query(`
      SELECT c.name AS ColumnName
      FROM sys.identity_columns c
      WHERE OBJECT_NAME(c.object_id) = 'CSPRICE';
    `);
    // Mọi PRIMARY KEY/UNIQUE INDEX khai báo thật trên CSPRICE (nếu có) — nhóm theo tên index, sắp đúng
    // thứ tự cột trong khoá (key_ordinal) để IT/DBA đối chiếu với NATURAL_KEY_COLUMNS đang dùng.
    const idxResult = await pool.request().query(`
      SELECT i.name AS IndexName, i.is_primary_key AS IsPrimaryKey, c.name AS ColumnName, ic.key_ordinal AS KeyOrdinal
      FROM sys.indexes i
      JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
      JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
      WHERE i.object_id = OBJECT_ID('dbo.CSPRICE') AND (i.is_primary_key = 1 OR i.is_unique = 1)
      ORDER BY i.index_id, ic.key_ordinal;
    `);
    const columns = (colsResult.recordset || []).map(r => ({ name: r.COLUMN_NAME, dataType: r.DATA_TYPE, nullable: r.IS_NULLABLE === 'YES' }));
    if (!columns.length) {
      throw new DsmartSqlError('Không thấy cột nào của dbo.CSPRICE — kiểm tra lại tên CSDL/quyền của tài khoản (cần ít nhất 1 quyền INSERT/UPDATE/DELETE/SELECT trên bảng CSPRICE để thấy được metadata).');
    }
    const identityColumn = idResult.recordset?.[0]?.ColumnName || null;
    const keyIndexesMap = new Map();
    for (const r of (idxResult.recordset || [])) {
      if (!keyIndexesMap.has(r.IndexName)) keyIndexesMap.set(r.IndexName, { name: r.IndexName, isPrimaryKey: !!r.IsPrimaryKey, columns: [] });
      keyIndexesMap.get(r.IndexName).columns.push(r.ColumnName);
    }
    const keyIndexes = [...keyIndexesMap.values()];
    return { columns, identityColumn, keyIndexes, naturalKeyColumns: NATURAL_KEY_COLUMNS };
  } catch (err) {
    if (err instanceof DsmartSqlError || err instanceof DsmartConfigError) throw err;
    throw new DsmartSqlError(`Lỗi đọc cấu trúc bảng CSPRICE: ${err.message}`);
  } finally {
    if (shouldClose) { try { await pool.close(); } catch (_) { /* phớt lờ lỗi đóng pool tạm */ } }
  }
}

// custIdExistsInCsprice() — ĐÃ GỠ (12/2026, theo yêu cầu người dùng). Hàm này trước đây chỉ phục vụ 1
// CẢNH BÁO MỀM ở bước xem trước "Thêm Giá Mới" (báo "Mã Khách B2B CHƯA TỪNG xuất hiện" nếu nghi gõ nhầm
// mã khách) — KHÔNG hề quyết định việc ghi INSERT hay UPDATE (insertWholesalePrice() đã tự UPSERT đúng
// theo PK thật (CUST_ID, SKU_ID), không cần tra trước): mã khách CHƯA từng có dòng nào -> tự INSERT; mã
// khách ĐÃ có dòng (dù khác Mã Sản Phẩm) -> cũng INSERT dòng mới bình thường cho đúng (CUST_ID, SKU_ID)
// nếu cặp đó CHƯA có, hoặc tự GHI ĐÈ nếu cặp đó ĐÃ có — cả 2 trường hợp đều giống hệt nhau có hay không
// có cảnh báo này. Người dùng xác nhận bỏ hẳn cảnh báo (chấp nhận mất lớp bắt lỗi gõ nhầm mã khách) để
// không còn phụ thuộc quyền SELECT trên CSPRICE nữa — xem lịch sử lỗi thật ở phần đầu file (Lần 3: từng
// bị từ chối quyền SELECT; đợt sau đó: cảnh báo báo SAI do nghi vấn Row-Level Security lọc khác nhau giữa
// SELECT và UPDATE). annotateNewCustIds()/custIdNeverSeen đã bị gỡ tương ứng ở
// routes/dsmartWholesalePrice.js + cảnh báo trên UI ở public/js/module-itsupport-dsmartprice.js.

// Chỉ dùng cho test/khi server tắt hẳn — đóng pool đang cache (nếu có).
async function closeDsmartPool() {
  if (cachedPool) {
    try { await cachedPool.close(); } catch (_) { /* ignore */ }
    cachedPool = null;
    cachedSignature = null;
  }
}

// Chỉ dùng cho test/khi server tắt hẳn — đóng TOÀN BỘ pool siêu thị đang cache.
async function closeAllStorePools() {
  for (const { pool } of storePoolCache.values()) {
    try { await pool.close(); } catch (_) { /* ignore */ }
  }
  storePoolCache.clear();
}

// closeStorePool(storeId) — audit chéo 12/2026 phát hiện: xoá hẳn 1 kết nối siêu thị
// (routes/dsmartWholesalePrice.js DELETE /store-connections/:id) trước đây KHÔNG đóng pool đang cache
// theo đúng id đó trong storePoolCache (chỉ getStorePool() tự đóng pool CŨ khi đổi "chữ ký" cấu hình,
// không xử lý trường hợp kết nối bị XOÁ hẳn) — pool đó (tối đa 3 connection) treo lơ lửng tới khi server
// restart, tích tụ rò tài nguyên nếu admin xoá/tạo lại kết nối siêu thị nhiều lần. Gọi hàm này ngay sau
// khi xoá kết nối khỏi dbo.DsmartStorePriceConnections.
async function closeStorePool(storeId) {
  const cached = storePoolCache.get(storeId);
  if (!cached) return;
  try { await cached.pool.close(); } catch (_) { /* ignore */ }
  storePoolCache.delete(storeId);
}

// testStoreConnection(overrideCfg): nút "🔌 Kiểm Tra Kết Nối" ở màn Cấu Hình Kết Nối Siêu Thị — cùng
// khuôn testDsmartConnection() ở trên (test giá trị đang gõ dở, KHÔNG đụng pool cache dùng cho ghi thật).
// overrideCfg: { host, port, database, user, password } — luôn dùng giá trị client gửi (KHÔNG có "test
// theo cấu hình đã lưu, không truyền gì" như testDsmartConnection(), vì mỗi lần test là 1 trong NHIỀU
// siêu thị, route luôn biết id cụ thể, không cần nhánh không truyền gì).
async function testStoreConnection({ host, port, database, user, password }) {
  if (!host || !database || !user || !password) {
    throw new DsmartConfigError('Thiếu Host/Tên CSDL/Tài khoản/Mật khẩu để kiểm tra kết nối.');
  }
  const pool = new sql.ConnectionPool({
    server: host, port: port || 1433, database, user, password,
    options: { encrypt: false, trustServerCertificate: true, enableArithAbort: true },
    pool: { max: 1, min: 0, idleTimeoutMillis: 5000 },
    requestTimeout: 10000, connectionTimeout: 10000
  });
  const started = Date.now();
  try {
    await pool.connect();
    await pool.request().query('SELECT 1 AS ok;');
  } catch (err) {
    throw new DsmartConfigError(`Không kết nối được (${host}:${port || 1433}/${database}): ${err.message}`);
  } finally {
    try { await pool.close(); } catch (_) { /* phớt lờ lỗi đóng pool tạm */ }
  }
  return { ms: Date.now() - started };
}

// retryStoreFanOut(storeId, action, payload) (12/2026, theo yêu cầu người dùng: "có bao giờ là bạn sẽ xử
// lý khi nó có kết nối trở lại") — thử lại ĐÚNG 1 thao tác fan-out đã lỗi trước đó trên ĐÚNG 1 siêu thị
// cụ thể, dùng cho jobs/dsmartRetryStoreFanOutQueue.js (hàng đợi tự động — xem lib/
// dsmartStoreFanOutRetryStore.js). KHÔNG đụng DSmart16 Trung Tâm (đã ghi xong từ trước, caller chỉ gọi
// hàm này SAU KHI xác nhận HO đã thành công) — CHỈ lặp lại đúng phần đồng bộ xuống siêu thị bị lỡ, tái
// dùng NGUYÊN các hàm pool-agnostic *OnPool() đã có (upsertPriceOnPool/deletePriceOnPool), không viết
// công thức ghi khác (tránh lệch công thức như các lỗi Lần 1-6 đã gặp ở HO).
async function retryStoreFanOut(storeId, action, payload) {
  const store = await storeConnStore.getRawById(storeId);
  if (!store) return { skipped: true, reason: 'store-deleted' };
  if (!store.enabled) return { skipped: true, reason: 'store-disabled' };

  // Chế độ "🌐 Giá Theo API" (xem chú thích ở insertWholesalePrice()) — KHÔNG được mở kết nối SQL trực
  // tiếp xuống siêu thị (getStorePool) như nhánh DIRECT_DB dưới, mà phải gọi lại ĐÚNG API đối tác, giới
  // hạn storeScope về ĐÚNG 1 siêu thị này (SPECIFIC), rồi đọc kết quả của riêng siêu thị đó trong
  // results[] trả về — vì "ghi KHÔNG phải tất cả-hoặc-không-gì" (mỗi vị trí ghi độc lập, xem tài liệu API
  // đối tác), không thể suy luận thành/bại của 1 siêu thị từ field `ok` tổng.
  if (await getPriceOperationMode() === 'EXTERNAL_API') {
    const storeScope = { mode: 'SPECIFIC', storeCodes: [store.storeCode] };
    const cfg = await getExternalApiConfig();
    let apiResult;
    if (action === 'APPLY') {
      apiResult = await applyPriceViaApi({ custId: payload.custId, skuId: payload.skuId, price: payload.price, frDate: payload.frDate, toDate: payload.toDate, storeScope }, cfg);
    } else if (action === 'DELETE') {
      apiResult = await deletePriceViaApi({ custId: payload.dsmartKey?.custId, skuId: payload.dsmartKey?.skuId, storeScope }, cfg);
    } else {
      throw new DsmartSqlError(`retryStoreFanOut: action không hợp lệ: ${action}`);
    }
    const storeEntry = (apiResult.results || []).find(r => r && r.storeCode === store.storeCode);
    if (!storeEntry || !storeEntry.ok) {
      throw new DsmartSqlError((storeEntry && storeEntry.error) || 'API đối tác không trả về kết quả cho đúng siêu thị này');
    }
    return { skipped: false, storeCode: store.storeCode, storeName: store.storeName };
  }

  const pool = await getStorePool(store);
  if (action === 'APPLY') await upsertPriceOnPool(pool, payload);
  else if (action === 'DELETE') await deletePriceOnPool(pool, payload);
  else throw new DsmartSqlError(`retryStoreFanOut: action không hợp lệ: ${action}`);
  return { skipped: false, storeCode: store.storeCode, storeName: store.storeName };
}

module.exports = {
  getDsmartPool, insertWholesalePrice, updateWholesalePrice, deleteWholesalePrice, closeDsmartPool,
  closeAllStorePools, closeStorePool, testStoreConnection, retryStoreFanOut, preValidateCustIdsForExternalApi,
  testDsmartConnection, testSkuDefAccess, testDealerAccess, checkDealerCustIds, checkSkuDefExists, checkDealerAndSkuDef, inspectCspriceColumns, DsmartConfigError, DsmartSqlError
};
