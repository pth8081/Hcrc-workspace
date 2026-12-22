// tests/test-price-sync-job.js — test logic THUẦN cho jobs/priceSync.js ("💲 Kiểm Tra Giá" — đồng bộ
// ngầm bảng giá offline, 12/2026). Stub lib/appData.js + lib/priceSnapshotStore.js + jobs/inventorySync.js
// + lib/priceCheckApiClient.js (KHÔNG cần DB/HTTP thật, cùng khuôn tests/test-inventory-api-config.js).
// Chạy: node tests/test-price-sync-job.js
'use strict';
const path = require('path');
const assert = require('assert');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}

// ===== Stub lib/appData.js — AppData "priceSyncLocks" giữ trong RAM, CÙNG chữ ký withLockedAppDataValue thật =====
let appDataStore = { priceSyncLocks: {} };
stubModule('lib/appData.js', {
  getAppDataValue: async (key) => appDataStore[key],
  withLockedAppDataValue: async (key, mutatorFn) => {
    if (!(key in appDataStore)) throw new Error(`Key không tồn tại trong AppData: ${key}`);
    appDataStore[key] = await mutatorFn(appDataStore[key]);
    return appDataStore[key];
  }
});

// ===== Stub lib/priceSnapshotStore.js — snapshot giữ trong RAM theo maDiem =====
let priceSnapshots = {}; // maDiem -> {rows, capNhatLuc, fetchedAt}
stubModule('lib/priceSnapshotStore.js', {
  getSnapshotForMaDiemMerged: async (maDiemRaw) => {
    const codes = String(maDiemRaw || '').split(',').map(s => s.trim()).filter(Boolean);
    const entries = codes.map(c => priceSnapshots[c]).filter(Boolean);
    if (!entries.length) return null;
    return entries[0];
  },
  replaceSnapshotForMaDiem: async (maDiem, entry, fetchedAt) => {
    priceSnapshots[maDiem] = { rows: entry.rows || [], capNhatLuc: entry.capNhatLuc || null, fetchedAt: fetchedAt.toISOString() };
  }
});

// ===== Stub ./inventorySync — creds + danh sách mã hàng đã biết theo maDiem =====
let mockInventoryByMaDiem = {}; // maDiem -> rows [{maHang, tenHang, maVach, soLuongTon}]
let mockCreds = { baseUrl: 'https://api.test.local', apiKey: 'test-key', source: 'ui' };
let resolveCredsCallCount = 0;
stubModule('jobs/inventorySync.js', {
  resolveInventoryApiCreds: async () => { resolveCredsCallCount++; return mockCreds; },
  getSystemInventoryForMaDiem: async (maDiem) => {
    const rows = mockInventoryByMaDiem[maDiem];
    return rows && rows.length ? { rows, capNhatLuc: '2026-12-01T00:00:00Z', fetchedAt: '2026-12-01T00:05:00Z' } : null;
  }
});

// ===== Stub lib/priceCheckApiClient.js — checkPrice() giả lập theo map maHang -> kết quả/lỗi =====
class PriceCheckApiAuthError extends Error {}
class PriceCheckApiNotFoundError extends Error {}
let mockPriceResults = {}; // maHang -> {giaThuong,...} | {__authError:true} | undefined (= 404 not found)
let checkPriceCallLog = [];
stubModule('lib/priceCheckApiClient.js', {
  checkPrice: async ({ maHang, maDiem }) => {
    checkPriceCallLog.push(maHang);
    const hit = mockPriceResults[maHang];
    if (!hit) throw new PriceCheckApiNotFoundError(`Không tìm thấy giá cho mã ${maHang}`);
    if (hit.__error) throw new Error('Giá Bán API lỗi máy chủ (HTTP 500)');
    if (hit.__wait) await hit.__wait;
    if (hit.__crash) await new Promise(() => {}); // giả lập tiến trình chết giữa chừng
    if (hit.__authError) throw new PriceCheckApiAuthError('Giá Bán API từ chối truy cập (401)');
    return { maHang, tenHang: hit.tenHang || '', maVach: hit.maVach || null, dsMaVach: hit.dsMaVach || [], giaThuong: hit.giaThuong ?? null, giaKhuyenMai: hit.giaKhuyenMai ?? null, coKhuyenMai: !!hit.coKhuyenMai, capNhatLuc: hit.capNhatLuc || null };
  },
  PriceCheckApiAuthError,
  PriceCheckApiNotFoundError
});

process.env.PRICE_SYNC_PACE_MS = '0'; // không cần chờ thật giữa các lượt gọi trong test
const { syncStorePriceCatalog, resumePriceSyncs, claimPriceSyncSlot, updatePriceSyncSlot, timing } = require('../jobs/priceSync');
const releasePriceSyncSlot = async (maDiem) => { delete appDataStore.priceSyncLocks[maDiem]; };

(async () => {
  // 1) Chưa cấu hình đối tác -> skip, không gọi gì thêm.
  mockCreds = null;
  let r = await syncStorePriceCatalog('217');
  check('skip khi chưa cấu hình API đối tác', r.skipped === true && r.reason === 'not_configured', r);
  mockCreds = { baseUrl: 'https://api.test.local', apiKey: 'test-key', source: 'ui' };

  // 2) maDiemRaw rỗng -> skip ngay, không gọi resolveInventoryApiCreds().
  resolveCredsCallCount = 0;
  r = await syncStorePriceCatalog('');
  check('skip ngay khi thiếu Mã Điểm, không gọi resolveInventoryApiCreds()', r.skipped === true && r.reason === 'no_ma_diem' && resolveCredsCallCount === 0, r);

  // 3) Chưa có dữ liệu Tồn Kho cho Mã Điểm này -> skip rõ lý do.
  mockInventoryByMaDiem = {};
  r = await syncStorePriceCatalog('217');
  check('skip khi chưa có dữ liệu Tồn Kho cho Mã Điểm', r.results[0].skipped === true && r.results[0].reason === 'no_inventory_data', r);

  // 4) Đồng bộ đầy đủ lần đầu: 3 mã hàng, 1 mã có giá, 1 mã KHÔNG có giá (404, bỏ qua, không chặn), 1 mã lỗi auth (DỪNG HẲN).
  mockInventoryByMaDiem = { '217': [
    { maHang: 'SP001', tenHang: 'Sản phẩm 1', soLuongTon: 10 },
    { maHang: 'SP002', tenHang: 'Sản phẩm 2', soLuongTon: 5 },
    { maHang: 'SP003', tenHang: 'Sản phẩm 3', soLuongTon: 2 }
  ] };
  mockPriceResults = {
    SP001: { tenHang: 'Sản phẩm 1', giaThuong: 10000, capNhatLuc: '2026-12-01T08:00:00Z' },
    // SP002 KHÔNG có trong map -> checkPrice() throw PriceCheckApiNotFoundError (giả lập "còn hàng nhưng đối tác không bán")
    SP003: { __authError: true }
  };
  checkPriceCallLog = [];
  priceSnapshots = {};
  r = await syncStorePriceCatalog('217', { force: true });
  check('đồng bộ xong, có 1 mã lỗi auth -> dừng hẳn vòng lặp (không gọi tiếp mã sau đó)', checkPriceCallLog.length === 3, checkPriceCallLog);
  check('kết quả trả ok:false kèm lỗi khi gặp PriceCheckApiAuthError', r.results[0].ok === false && /từ chối truy cập/.test(r.results[0].error || ''), r);

  // 4b) Xác nhận rõ: gặp lỗi auth giữa chừng thì KHÔNG ghi snapshot nửa vời (giữ nguyên bản cũ, nếu có) —
  // đúng tinh thần "lỗi giữa chừng giữ nguyên cache cũ" của jobs/inventorySync.js.
  check('không ghi snapshot nửa vời khi dừng giữa chừng vì lỗi auth', priceSnapshots['217'] === undefined, priceSnapshots['217']);

  // 5) Đồng bộ lại, lần này không có lỗi auth — 2/3 mã có giá (SP002 vẫn 404, bỏ qua, không chặn).
  mockPriceResults = {
    SP001: { tenHang: 'Sản phẩm 1', giaThuong: 10000, capNhatLuc: '2026-12-01T08:00:00Z' },
    SP003: { tenHang: 'Sản phẩm 3', giaThuong: 30000, capNhatLuc: '2026-12-01T08:00:00Z' }
  };
  checkPriceCallLog = [];
  r = await syncStorePriceCatalog('217', { force: true });
  check('đồng bộ đủ cả 3 mã (không dừng giữa chừng khi không có lỗi auth)', checkPriceCallLog.length === 3, checkPriceCallLog);
  check('lưu đúng 2/3 mã có giá (1 mã 404 bị bỏ qua, không chặn cả lượt)', r.results[0].ok === true && r.results[0].itemCount === 2 && r.results[0].noPriceCount === 1 && r.results[0].errorCount === 0, r.results[0]);
  check('snapshot lưu đúng 2 dòng', priceSnapshots['217'].rows.length === 2, priceSnapshots['217']);

  // 6) force:false, bản vừa đồng bộ xong CÒN MỚI (chưa quá 1 ngày) -> skip (not_due), KHÔNG gọi lại đối tác.
  checkPriceCallLog = [];
  r = await syncStorePriceCatalog('217', { force: false });
  check('force:false + bản còn mới -> skip not_due, không gọi lại đối tác', r.results[0].skipped === true && r.results[0].reason === 'not_due' && checkPriceCallLog.length === 0, r);

  // 7) force:true LUÔN chạy lại dù bản còn mới.
  checkPriceCallLog = [];
  r = await syncStorePriceCatalog('217', { force: true });
  check('force:true luôn chạy lại dù bản còn mới', checkPriceCallLog.length === 3, checkPriceCallLog);

  // 8) Nhiều Mã Điểm gộp (sáp nhập 2 siêu thị, "217,305") -> đồng bộ TỪNG Mã Điểm riêng, không gộp payload.
  mockInventoryByMaDiem['305'] = [{ maHang: 'SP900', tenHang: 'Sản phẩm 900', soLuongTon: 1 }];
  mockPriceResults.SP900 = { tenHang: 'Sản phẩm 900', giaThuong: 90000 };
  checkPriceCallLog = [];
  r = await syncStorePriceCatalog('217,305', { force: true });
  check('2 Mã Điểm gộp -> đồng bộ đủ CẢ 2, mỗi điểm 1 kết quả riêng', r.results.length === 2 && r.results.every(x => x.ok || x.skipped), r.results);
  check('2 Mã Điểm lưu snapshot RIÊNG, không lẫn vào nhau', priceSnapshots['217'].rows.length === 2 && priceSnapshots['305'].rows.length === 1, { p217: priceSnapshots['217'], p305: priceSnapshots['305'] });

  // 9) "Giành chỗ" (claimPriceSyncSlot) — chống 2 tiến trình/request cùng lúc chạy chung 1 Mã Điểm.
  await releasePriceSyncSlot('999'); // đảm bảo sạch trước khi test
  const claimed1 = await claimPriceSyncSlot('999');
  const claimed2 = await claimPriceSyncSlot('999');
  check('giành chỗ lần 1 thành công', !!claimed1);
  check('giành chỗ lần 2 (đang có người giữ) THẤT BẠI', claimed2 === null);
  await releasePriceSyncSlot('999');
  const claimed3 = await claimPriceSyncSlot('999');
  check('giành chỗ lại được SAU KHI đã gỡ khoá', !!claimed3);
  await releasePriceSyncSlot('999');

  // 10) syncStorePriceCatalog() tự "giành chỗ" — 2 lệnh gọi "song song" cho CÙNG Mã Điểm chỉ 1 lệnh thật
  // sự chạy vòng lặp (lệnh kia skip "already_in_progress") — mô phỏng 2 nhân viên cùng mở tab gần như
  // đồng thời. Reset snapshot để ép buộc "đã tới hạn" (force:false nhưng chưa từng đồng bộ).
  delete priceSnapshots['217'];
  checkPriceCallLog = [];
  // Giả lập race: giành chỗ TRƯỚC (như thể 1 request khác đã bắt đầu), rồi gọi syncStorePriceCatalog()
  // thường (phải thấy đã bị giữ chỗ, skip ngay).
  await claimPriceSyncSlot('217');
  r = await syncStorePriceCatalog('217', { force: false });
  check('đã có tiến trình khác giữ chỗ -> skip already_in_progress, không gọi đối tác', r.results[0].skipped === true && r.results[0].reason === 'already_in_progress' && checkPriceCallLog.length === 0, r);
  await releasePriceSyncSlot('217');

  // ===== v32.68: lưu dần, chạy tiếp, giữ giá cũ =====
  const errLog = []; const realErr = console.error; console.error = (...a) => errLog.push(a.join(' '));
  const lock = () => appDataStore.priceSyncLocks['500'];
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const H = 3600000, codes = ['A1', 'A2', 'A3', 'A4'];
  const price = (n) => Object.fromEntries(codes.map(c => [c, { giaThuong: n }]));
  const saved = () => priceSnapshots['500'].rows.map(x => `${x.maHang}:${x.giaThuong}`).join(' ');
  appDataStore.priceSyncLocks = {};
  mockInventoryByMaDiem['500'] = ['A3', 'A1', 'A4', 'A2'].map(maHang => ({ maHang, soLuongTon: 1 }));
  const oldAt = ago(48 * H);
  priceSnapshots['500'] = { rows: codes.map(maHang => ({ maHang, giaThuong: 1 })), fetchedAt: oldAt };

  // 11) Chết giữa chừng ở mã thứ 3: 2 mã đầu đã lưu, ngày của bảng giá vẫn là ngày cũ, có đánh dấu chỗ dừng.
  timing.checkpointMs = 0;
  mockPriceResults = { ...price(2), A3: { __crash: true } };
  syncStorePriceCatalog('500');
  await new Promise(done => setTimeout(done, 50));
  check('lưu dần: 2 mã đầu có giá mới, còn lại giữ giá cũ', saved() === 'A1:2 A2:2 A3:1 A4:1', saved());
  check('lưu dần: bảng giá chưa xong thì giữ ngày cũ', priceSnapshots['500'].fetchedAt === oldAt);
  check('đánh dấu đã xong tới mã A2', lock().after === 'A2', lock());

  // 12) Lượt kia còn "sống" thì không ai chen vào, kể cả force; quá 10 phút không làm mới thì chạy tiếp từ A3.
  mockPriceResults = price(3); checkPriceCallLog = [];
  await resumePriceSyncs();
  r = await syncStorePriceCatalog('500', { force: true });
  check('không chạy trùng khi lượt kia còn làm mới khoá', r.results[0].reason === 'already_in_progress' && checkPriceCallLog.length === 0, r);
  const oldId = lock().id;
  lock().at = ago(11 * 60000);
  await resumePriceSyncs();
  check('khởi động lại: chỉ lấy tiếp A3, A4', checkPriceCallLog.join() === 'A3,A4', checkPriceCallLog);
  check('xong lượt: đủ giá, ngày mới, khoá đã gỡ', saved() === 'A1:2 A2:2 A3:3 A4:3' && Date.now() - new Date(priceSnapshots['500'].fetchedAt) < H && !lock(), saved());
  check('lượt cũ không gỡ được khoá của lượt khác', await (async () => { await claimPriceSyncSlot('500'); const ok = await updatePriceSyncSlot('500', oldId, null); return ok === false && !!lock(); })());

  // 13) Khoá kiểu cũ (chuỗi ngày giờ của bản trước) vẫn hiểu được; dở dang quá 1 ngày thì làm lại từ đầu.
  priceSnapshots['500'].fetchedAt = oldAt;
  appDataStore.priceSyncLocks = { 500: ago(H) }; checkPriceCallLog = [];
  await resumePriceSyncs();
  check('khoá kiểu cũ: chạy đủ 4 mã', checkPriceCallLog.length === 4 && !lock(), checkPriceCallLog);
  priceSnapshots['500'].fetchedAt = oldAt;
  appDataStore.priceSyncLocks = { 500: { id: 'x', at: ago(25 * H), startedAt: ago(25 * H), after: 'A3' } }; checkPriceCallLog = [];
  await resumePriceSyncs();
  check('dở dang quá 1 ngày: làm lại đủ 4 mã', checkPriceCallLog.length === 4, checkPriceCallLog);

  // 14) Đối tác lỗi hết: giữ nguyên giá và ngày cũ, ghi Nhật Ký Lỗi, hẹn 1 giờ sau, chưa tới giờ thì không gọi lại.
  priceSnapshots['500'].fetchedAt = oldAt; const before = JSON.stringify(priceSnapshots['500']);
  mockPriceResults = Object.fromEntries(codes.map(c => [c, { __error: true }])); errLog.length = 0;
  r = await syncStorePriceCatalog('500');
  check('lỗi hết: giữ nguyên bảng giá cũ', r.results[0].ok === false && JSON.stringify(priceSnapshots['500']) === before, r);
  check('lỗi hết: có ghi Nhật Ký Lỗi kèm lý do', errLog.length === 1 && /HTTP 500/.test(errLog[0]), errLog);
  checkPriceCallLog = [];
  await syncStorePriceCatalog('500'); await resumePriceSyncs();
  check('chưa tới giờ thử lại thì không gọi đối tác', checkPriceCallLog.length === 0 && Math.abs(new Date(lock().retryAt) - Date.now() - H) < 5000, lock());
  lock().retryAt = ago(1000); mockPriceResults = price(5);
  await resumePriceSyncs();
  check('tới giờ thử lại: lấy được giá mới, gỡ khoá', saved() === 'A1:5 A2:5 A3:5 A4:5' && !lock(), saved());

  // 15) Một mã lỗi giữ giá cũ, một mã 404 thì bỏ; vẫn ghi lỗi để biết.
  priceSnapshots['500'].rows.find(x => x.maHang === 'A2').layLuc = oldAt;
  mockPriceResults = { ...price(6), A2: { __error: true } }; delete mockPriceResults.A3; errLog.length = 0;
  r = await syncStorePriceCatalog('500', { force: true });
  check('mã lỗi giữ giá cũ, mã đối tác hết bán thì bỏ', saved() === 'A1:6 A2:5 A4:6', saved());
  check('có mã lỗi thì ghi 1 dòng Nhật Ký Lỗi', errLog.length === 1 && /1 mã lỗi/.test(errLog[0]), errLog);

  const day = (c) => priceSnapshots['500'].rows.find(x => x.maHang === c).layLuc;
  check('mã giữ giá cũ giữ cả ngày lấy cũ', day('A2') === oldAt && day('A1') > oldAt, [day('A2'), day('A1')]);

  // 15b) Lượt bị treo tới lúc mất khoá thì không ghi đè bảng giá của lượt mới.
  priceSnapshots['500'].fetchedAt = oldAt;
  let wake; mockPriceResults = { ...price(7), A2: { __wait: new Promise(done => { wake = done; }), giaThuong: 7 } };
  const stuck = syncStorePriceCatalog('500');
  await new Promise(done => setTimeout(done, 30));
  lock().at = ago(11 * 60000); mockPriceResults = price(8);
  await resumePriceSyncs();
  const good = JSON.stringify(priceSnapshots['500']); wake(); const lost = await stuck;
  check('lượt mất khoá dừng lại, không ghi đè', lost.results[0].reason === 'lost_slot' && JSON.stringify(priceSnapshots['500']) === good && /:8/.test(saved()), [lost, saved()]);
  // 15c) Lượt khác vừa xong trong lúc giành khoá thì không chạy lại.
  checkPriceCallLog = []; appDataStore.priceSyncLocks = { 500: { id: 'x', at: ago(11 * 60000), startedAt: ago(11 * 60000), after: null } };
  r = await syncStorePriceCatalog('500');
  check('bảng giá vừa mới xong thì không chạy lại, gỡ khoá', r.results[0].reason === 'not_due' && !checkPriceCallLog.length && !lock(), r);

  // 15d) Siêu thị chưa từng có bảng giá, chết ngay sau lần lưu đầu (chưa kịp đánh dấu): lần sau vẫn phải chạy tiếp.
  delete priceSnapshots['500']; appDataStore.priceSyncLocks = {}; mockPriceResults = { ...price(9), A2: { __crash: true } };
  syncStorePriceCatalog('500'); await new Promise(done => setTimeout(done, 30));
  check('lần đầu: mới lưu 1 phần thì chưa coi là xong', saved() === 'A1:9' && new Date(priceSnapshots['500'].fetchedAt).getTime() === 0, priceSnapshots['500']);
  delete lock().after; lock().at = ago(11 * 60000); mockPriceResults = price(9);
  await resumePriceSyncs();
  check('lần đầu: chạy tiếp đủ 4 mã', saved() === 'A1:9 A2:9 A3:9 A4:9' && !lock(), saved());

  // 16) Quá 20 mã liên tiếp lỗi thì dừng sớm.
  mockInventoryByMaDiem['600'] = Array.from({ length: 50 }, (_, i) => ({ maHang: `B${100 + i}`, soLuongTon: 1 }));
  mockPriceResults = Object.fromEntries(mockInventoryByMaDiem['600'].map(x => [x.maHang, { __error: true }])); checkPriceCallLog = [];
  await syncStorePriceCatalog('600');
  check('dừng sau 20 mã lỗi liên tiếp', checkPriceCallLog.length === 20 && !priceSnapshots['600'], checkPriceCallLog.length);

  // 17) Mã vạch phụ được lưu; mốc đổi giá mới nhất quá 2 ngày thì báo Nhật Ký Lỗi, 1 lần/ngày.
  mockInventoryByMaDiem['700'] = ['C1', 'C2'].map(maHang => ({ maHang, soLuongTon: 1 })); errLog.length = 0;
  mockPriceResults = { C1: { giaThuong: 1, maVach: '111', dsMaVach: ['111', '222'], capNhatLuc: ago(500 * H) }, C2: { giaThuong: 1, maVach: '333', dsMaVach: ['333'], capNhatLuc: ago(3 * H) } };
  timing.staleWarnedOn = '';
  await syncStorePriceCatalog('700');
  const row = (c) => priceSnapshots['700'].rows.find(x => x.maHang === c);
  check('lưu mã vạch phụ, mã chỉ có 1 mã vạch thì không lưu danh sách', row('C1').dsMaVach.join() === '111,222' && !('dsMaVach' in row('C2')), priceSnapshots['700'].rows);
  check('còn mã mới đổi giá thì không báo, dù mã khác đổi giá đã lâu', errLog.length === 0, errLog);
  // Lượt dở bắt đầu 23 giờ trước: C1 lấy lúc đó, giá đổi trước đó 26 giờ -> hợp lệ, không báo.
  priceSnapshots['700'] = { rows: [{ maHang: 'C1', layLuc: ago(22 * H), capNhatLuc: ago(48.5 * H) }], fetchedAt: oldAt };
  appDataStore.priceSyncLocks['700'] = { id: 'x', at: ago(H), startedAt: ago(23 * H), after: 'C1' };
  mockPriceResults.C2.capNhatLuc = ago(72 * H);
  await resumePriceSyncs();
  check('chạy tiếp lượt dở: xét theo lúc lấy giá nên không báo sai', errLog.length === 0 && !appDataStore.priceSyncLocks['700'], errLog);
  await syncStorePriceCatalog('700', { force: true }); await syncStorePriceCatalog('700', { force: true });
  check('mọi mã đều cũ quá 2 ngày: báo đúng 1 lần', errLog.length === 1 && /ngừng cập nhật/.test(errLog[0]), errLog);
  console.error = realErr;

  console.log(`\n==== ${pass} passed, ${fail} failed ====`);
  if (fail > 0) process.exit(1);
})();
