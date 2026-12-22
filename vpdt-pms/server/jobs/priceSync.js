// jobs/priceSync.js — Đồng bộ ngầm "bảng giá" của 1 siêu thị cho "💲 Kiểm Tra Giá" (12/2026, theo yêu
// cầu người dùng: "tự đồng bộ giá của siêu thị xuống trình duyệt người dùng, tra giá nhanh hơn, offline
// cả bảng giá"). KHÁC HẲN jobs/inventorySync.js: đối tác BRGMART KHÔNG có API bulk giá (chỉ có API tra
// ĐÚNG 1 mã/lần, lib/priceCheckApiClient.js) — job này tự "dựng bulk giả" bằng cách LẶP qua từng mã hàng
// ĐÃ BIẾT của đúng Mã Điểm (lấy từ SystemInventorySnapshots đã đồng bộ sẵn — KHÔNG gọi thêm API tồn kho)
// rồi gọi API giá cho TỪNG mã, gộp kết quả lại lưu vào dbo.StorePriceSnapshots (lib/priceSnapshotStore.js).
//
// QUYẾT ĐỊNH THIẾT KẾ (đã trao đổi + xác nhận với người dùng trước khi code — nêu rõ để góp ý nếu cần đổi):
// - CHỈ đồng bộ cho siêu thị NÀO THỰC SỰ có người vào tab Kiểm Soát Hàng Hóa/Kiểm Tra Giá — KHÔNG chạy
//   lịch cố định mù cho MỌI siêu thị (người dùng xác nhận rõ: "chỉ đồng bộ siêu thị nào có người vào tab"
//   — siêu thị không hoạt động hôm đó không tốn lượt gọi đối tác). Trigger: routes/shelfStock.js GET
//   /price-catalog tự gọi syncStorePriceCatalog({force:false}) KHÔNG AWAIT (fire-and-forget) mỗi lần có
//   người mở tab — cùng tinh thần "tự có dữ liệu mới, không chờ job nền" đã áp dụng cho Tồn Kho, nhưng
//   KHÔNG có tick nền độc lập nào chạy cho mọi siêu thị (khác hẳn jobs/inventorySync.js).
// - Chu kỳ làm mới ĐẦY ĐỦ: 1 LẦN/NGÀY (PRICE_SYNC_INTERVAL_MS) — giá đổi ít hơn tồn kho nhiều, không cần
//   mịn như 20 phút của Tồn Kho. Trả NGAY bản đang có (dù cũ tới 1 ngày) cho người dùng dùng tạm trong
//   lúc job chạy nền — không ai phải chờ vòng lặp hàng nghìn lượt gọi mới thấy được giá.
// - Trả lời xong request NGAY bằng bản snapshot đang có trong CSDL (có thể null nếu lần đầu chưa từng
//   đồng bộ) RỒI MỚI kích hoạt vòng lặp đồng bộ ở nền — route KHÔNG BAO GIỜ await syncStorePriceCatalog()
//   (sẽ treo request hàng chục giây/vài phút nếu catalog lớn).
// - Mỗi lượt có 1 mục trong AppData "priceSyncLocks": {id, at, startedAt, after, retryAt}. Mục này vừa là
//   khoá (mỗi Mã Điểm chỉ 1 lượt chạy, "at" được làm mới trong lúc chạy), vừa là chỗ đánh dấu đã làm tới mã
//   hàng nào ("after"). Lượt xong thì xoá mục; còn mục nghĩa là lượt dở dang -> resumePriceSyncs() chạy tiếp
//   sau khi server khởi động lại (12/2026, v32.68: siêu thị lớn mất hơn 1 giờ/lượt, trước đây phải làm lại từ đầu).
//   Chạy tiếp và thử lại KHÔNG cần ai mở tab.
// - Lượt hỏng (nhiều mã lỗi liên tiếp, không lấy được giá nào...) -> giữ nguyên giá cũ, ghi Nhật Ký Lỗi, hẹn
//   thử lại ở "retryAt".
// - Lỗi xác thực (401/403, PriceCheckApiAuthError) ở BẤT KỲ mã nào → DỪNG HẲN vòng lặp ngay (tiếp tục chỉ
//   tốn hàng nghìn lượt gọi chắc chắn thất bại) — khác lỗi 404 "không có giá cho mã này" (bỏ qua mã đó,
//   đi tiếp, không phải lỗi hệ thống — có mã hiển thị trên kệ nhưng đối tác chưa/không còn bán).
// - Pacing giữa các lượt gọi đối tác (PRICE_SYNC_PACE_MS) — tránh dồn dập hàng nghìn request liên tiếp
//   lên đối tác trong vài giây.
const crypto = require('crypto');
const { resolveInventoryApiCreds, getSystemInventoryForMaDiem } = require('./inventorySync');
const { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
const { getSnapshotForMaDiemMerged, replaceSnapshotForMaDiem } = require('../lib/priceSnapshotStore');
const { checkPrice, PriceCheckApiAuthError, PriceCheckApiNotFoundError } = require('../lib/priceCheckApiClient');
const { aggregateSystemInventoryRowsByMaHang } = require('../lib/shelfInventoryAggregate');

const PRICE_SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000; // 1 lần/ngày — có thể làm UI cấu hình sau nếu cần, giống Tồn Kho
const PRICE_SYNC_LOCK_STALE_MS = 10 * 60 * 1000; // không làm mới "at" quá 10 phút = tiến trình đã chết
const PRICE_SYNC_RETRY_MS = 60 * 60 * 1000; // lượt hỏng thì 1 giờ sau mới thử lại
const MAX_CONSECUTIVE_ERRORS = 20;
const timing = { checkpointMs: 2 * 60 * 1000, staleWarnedOn: '' }; // lưu dần mỗi 2 phút (test chỉnh lại)
const PRICE_SYNC_PACE_MS = parseInt(process.env.PRICE_SYNC_PACE_MS || '200', 10); // nghỉ giữa mỗi lượt gọi đối tác

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Giành khoá — trả mục khoá của lượt này nếu được, null nếu lượt khác đang chạy hoặc chưa tới giờ thử lại
// (force bỏ qua giờ thử lại, không bao giờ chen vào lượt đang chạy). Lượt dở dang chưa quá 1 ngày thì giữ
// "after" để chạy tiếp.
function isSlotFree(entry, force) {
  if (!entry) return true;
  if (entry.retryAt) return force || Date.now() >= new Date(entry.retryAt).getTime();
  const at = typeof entry === 'string' ? entry : entry.at; // chuỗi: khoá của bản trước v32.68
  return Date.now() - new Date(at).getTime() >= PRICE_SYNC_LOCK_STALE_MS;
}
async function claimPriceSyncSlot(maDiem, { force = false } = {}) {
  let claimed = null;
  await withLockedAppDataValue('priceSyncLocks', (locks) => {
    const existing = (locks || {})[maDiem];
    if (!isSlotFree(existing, force)) return locks || {};
    const now = new Date().toISOString();
    const resumable = existing?.after && Date.now() - new Date(existing.startedAt).getTime() < PRICE_SYNC_INTERVAL_MS;
    claimed = { id: crypto.randomUUID(), at: now, startedAt: resumable ? existing.startedAt : now, after: resumable ? existing.after : null };
    return { ...(locks || {}), [maDiem]: claimed };
  });
  return claimed;
}
// Đổi mục khoá, CHỈ khi vẫn là của lượt này. patch = null -> xoá. Trả false nếu khoá đã thuộc lượt khác.
async function updatePriceSyncSlot(maDiem, id, patch) {
  let owned = false;
  await withLockedAppDataValue('priceSyncLocks', (locks) => {
    const current = { ...(locks || {}) };
    owned = !!current[maDiem] && current[maDiem].id === id;
    if (!owned) return current;
    if (patch) current[maDiem] = { ...current[maDiem], ...patch };
    else delete current[maDiem];
    return current;
  });
  return owned;
}

// syncStorePriceCatalog(maDiemRaw, {force}) — maDiemRaw có thể là "217" hoặc "217,305" (nhiều Mã Điểm
// gộp, xem chú thích getSnapshotForMaDiemMerged()/lib/priceSnapshotStore.js) — ĐỒNG BỘ TỪNG Mã Điểm một
// (mỗi Mã Điểm là 1 dòng SQL riêng), không gộp chung payload của nhiều Mã Điểm vào 1 dòng.
async function syncStorePriceCatalog(maDiemRaw, { force = false } = {}) {
  const codes = [...new Set(String(maDiemRaw || '').split(',').map((s) => s.trim()).filter(Boolean))];
  if (!codes.length) return { skipped: true, reason: 'no_ma_diem' };

  const creds = await resolveInventoryApiCreds();
  if (!creds) return { skipped: true, reason: 'not_configured' };

  const results = [];
  for (const maDiem of codes) {
    results.push(await syncOneMaDiem(maDiem, creds, force));
  }
  return { results };
}

// Tài liệu đối tác (22/12/2026): capNhatLuc là lần gần nhất giá của ĐÚNG mã đó thay đổi; mốc mới nhất trong nhiều
// mã phải là hôm nay hoặc hôm qua, cũ hơn nghĩa là hệ thống giá phía họ đã ngừng cập nhật. Báo 1 lần/ngày (mỗi tiến trình).
const PARTNER_PRICE_STALE_MS = 48 * 60 * 60 * 1000;
function warnIfPartnerPricesStale(maDiem, rows) {
  const newest = rows.reduce((max, r) => Math.max(max, Date.parse(r.capNhatLuc) || 0), 0);
  // So với lúc LẤY giá, không phải bây giờ: lượt chạy tiếp có dòng đã lấy từ gần 1 ngày trước.
  const someFresh = rows.some(r => Date.parse(r.layLuc) - (Date.parse(r.capNhatLuc) || 0) < PARTNER_PRICE_STALE_MS);
  const today = new Date().toDateString();
  if (!newest || someFresh || timing.staleWarnedOn === today) return;
  timing.staleWarnedOn = today;
  console.error(`⛔ jobs/priceSync: giá phía BRGMART có vẻ ngừng cập nhật — mốc đổi giá mới nhất của Mã Điểm ${maDiem} là ${new Date(newest).toLocaleString('vi-VN')}. Báo IT BRGMART kiểm tra.`);
}

async function syncOneMaDiem(maDiem, creds, force) {
  const isFresh = (snap) => !!snap?.fetchedAt && Date.now() - new Date(snap.fetchedAt).getTime() < PRICE_SYNC_INTERVAL_MS;
  if (!force) {
    const unfinished = ((await getAppDataValue('priceSyncLocks')) || {})[maDiem];
    if (!unfinished && isFresh(await getSnapshotForMaDiemMerged(maDiem))) return { maDiem, skipped: true, reason: 'not_due' };
  }

  const slot = await claimPriceSyncSlot(maDiem, { force });
  if (!slot) return { maDiem, skipped: true, reason: 'already_in_progress' };

  try {
    const existing = await getSnapshotForMaDiemMerged(maDiem, { skipCache: true }); // đọc SAU khi giành khoá: lượt khác có thể vừa xong
    if (!force && !slot.after && isFresh(existing)) {
      await updatePriceSyncSlot(maDiem, slot.id, null);
      return { maDiem, skipped: true, reason: 'not_due' };
    }
    // Lấy danh sách mã hàng ĐÃ BIẾT của đúng Mã Điểm này từ snapshot Tồn Kho đã đồng bộ sẵn — KHÔNG gọi
    // thêm API tồn kho (job Tồn Kho tự lo việc đó theo chu kỳ riêng của nó). Gộp theo maHang trước (cùng
    // hàm dùng ở routes/shelfStock.js GET /system-inventory) để không tra giá trùng lặp cho các dòng thô
    // đối tác trả nhiều lần cho CÙNG 1 mã hàng.
    const inventoryEntry = await getSystemInventoryForMaDiem(maDiem);
    if (!inventoryEntry || !inventoryEntry.rows || !inventoryEntry.rows.length) {
      await updatePriceSyncSlot(maDiem, slot.id, null);
      return { maDiem, skipped: true, reason: 'no_inventory_data' };
    }
    // Sắp xếp cố định để "after" (mã cuối đã lưu) còn đúng khi chạy tiếp ở lần sau.
    const maHangList = aggregateSystemInventoryRowsByMaHang(inventoryEntry.rows).map((r) => r.maHang).filter(Boolean).map(String).sort();
    const todo = slot.after ? maHangList.filter((c) => c > slot.after) : maHangList;
    // Bắt đầu từ giá cũ: mã lấy lỗi giữ giá cũ, mã đối tác báo không có giá (404) thì bỏ.
    // layLuc = lúc lấy giá của riêng từng mã, để máy nhân viên ghi đúng ngày kể cả với mã giữ giá cũ.
    const prices = new Map((existing?.rows || []).map((r) => [String(r.maHang), r.layLuc ? r : { ...r, layLuc: existing.fetchedAt }]));
    const save = (fetchedAt) => {
      const rows = maHangList.filter((c) => prices.has(c)).map((c) => prices.get(c));
      const capNhatLuc = rows.reduce((latest, r) => (r.capNhatLuc && (!latest || r.capNhatLuc > latest)) ? r.capNhatLuc : latest, null);
      return replaceSnapshotForMaDiem(maDiem, { rows, capNhatLuc }, new Date(fetchedAt));
    };

    let okCount = 0, noPriceCount = 0, errorCount = 0, streak = 0, lastError = '', lastSaved = Date.now();
    for (const maHang of todo) {
      try {
        const price = await checkPrice({ baseUrl: creds.baseUrl, apiKey: creds.apiKey, maHang, maDiem });
        const { dsMaVach = [], ...rest } = price;
        // Hầu hết mã chỉ có 1 mã vạch (đã nằm ở maVach) — chỉ lưu danh sách khi có mã phụ cho nhẹ.
        prices.set(maHang, { ...rest, maHang, ...(dsMaVach.some(v => v !== rest.maVach) ? { dsMaVach } : {}), layLuc: new Date().toISOString() });
        okCount++; streak = 0;
      } catch (err) {
        if (err instanceof PriceCheckApiAuthError) throw err; // các mã còn lại chắc chắn cũng bị từ chối
        if (err instanceof PriceCheckApiNotFoundError) { prices.delete(maHang); noPriceCount++; streak = 0; }
        else {
          errorCount++; lastError = err.message;
          if (++streak >= MAX_CONSECUTIVE_ERRORS) throw new Error(`${streak} mã liên tiếp không lấy được giá, lỗi cuối: ${lastError}`);
        }
      }
      // streak = 0: không đánh dấu "đã xong" giữa lúc đối tác đang lỗi, để lần chạy tiếp lấy lại các mã đó.
      if (Date.now() - lastSaved >= timing.checkpointMs) {
        const done = okCount > 0 && streak === 0;
        // Mất khoá (treo quá lâu, lượt khác đã giành) thì dừng, không ghi đè bảng giá của lượt kia.
        if (!await updatePriceSyncSlot(maDiem, slot.id, { at: new Date().toISOString() })) return { maDiem, skipped: true, reason: 'lost_slot' };
        if (done) {
          // Giữ ngày của bản cũ cho tới khi xong cả lượt — bảng giá không được ghi mới hơn thực tế.
          // Chưa có bản cũ thì ghi mốc 1970 = chưa xong lượt nào, để không bị coi là bảng giá còn mới.
          await save(existing?.fetchedAt || 0);
          await updatePriceSyncSlot(maDiem, slot.id, { after: maHang });
        }
        lastSaved = Date.now();
      }
      if (PRICE_SYNC_PACE_MS > 0) await sleep(PRICE_SYNC_PACE_MS);
    }
    if (!slot.after && !okCount) {
      const err = new Error(errorCount ? `không lấy được giá nào, lỗi cuối: ${lastError}` : `đối tác báo không có giá cho cả ${noPriceCount} mã`);
      if (!errorCount) err.retryMs = PRICE_SYNC_INTERVAL_MS;
      throw err;
    }

    if (!await updatePriceSyncSlot(maDiem, slot.id, { at: new Date().toISOString() })) return { maDiem, skipped: true, reason: 'lost_slot' };
    await save(slot.startedAt);
    await updatePriceSyncSlot(maDiem, slot.id, null);
    warnIfPartnerPricesStale(maDiem, [...prices.values()].filter(r => r.layLuc >= slot.startedAt)); // chỉ mã lấy trong lượt này
    const message = `Đồng bộ bảng giá Mã Điểm ${maDiem}: ${okCount}/${todo.length} mã có giá, ${noPriceCount} mã đối tác không có giá, ${errorCount} mã lỗi.`;
    if (errorCount) console.error(`⛔ jobs/priceSync: ${message} Các mã lỗi giữ giá cũ, lỗi cuối: ${lastError}`);
    else console.log(`✅ jobs/priceSync: ${message}`);
    return { maDiem, ok: true, itemCount: okCount, noPriceCount, errorCount };
  } catch (err) {
    console.error(`⛔ jobs/priceSync: lỗi đồng bộ bảng giá Mã Điểm ${maDiem} (giữ nguyên giá cũ) —`, err.message);
    await updatePriceSyncSlot(maDiem, slot.id, { retryAt: new Date(Date.now() + (err.retryMs || PRICE_SYNC_RETRY_MS)).toISOString() })
      .catch((e) => console.error('⛔ jobs/priceSync: không ghi được giờ thử lại —', e.message));
    return { maDiem, ok: false, error: err.message };
  }
}

// Chạy tiếp các lượt dở dang (server vừa khởi động lại, hoặc lượt hỏng đã tới giờ thử lại) — gọi định kỳ từ
// server.js, chỉ ở 1 tiến trình. Lần lượt từng Mã Điểm.
let resuming = false;
async function resumePriceSyncs() {
  if (resuming) return;
  resuming = true;
  try {
    const locks = (await getAppDataValue('priceSyncLocks')) || {};
    for (const maDiem of Object.keys(locks)) {
      if (isSlotFree(locks[maDiem], false)) await syncStorePriceCatalog(maDiem);
    }
  } catch (err) {
    console.error('⛔ jobs/priceSync: lỗi chạy tiếp bảng giá dở dang —', err.message);
  } finally { resuming = false; }
}

module.exports = { syncStorePriceCatalog, resumePriceSyncs, PRICE_SYNC_INTERVAL_MS, claimPriceSyncSlot, updatePriceSyncSlot, timing };
