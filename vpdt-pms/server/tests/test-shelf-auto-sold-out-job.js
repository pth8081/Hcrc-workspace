// tests/test-shelf-auto-sold-out-job.js — jobs/shelfAutoSoldOut.js (12/2026, theo yêu cầu TRỰC TIẾP
// người dùng: "nếu mà người ta ghi nhận ấy, mà cái mà đã bán hết ấy, thì cái ghi nhận nó sẽ bằng 0" →
// chọn "Tự động coi như đã bán hết") — ĐÂY LÀ THAY ĐỔI RỦI RO CAO NHẤT trong toàn bộ loạt tính năng "Số
// Lượng Bán": TỰ ĐỘNG GHI dữ liệu thật (quantity=0) dựa trên ƯỚC TÍNH, không có người xác nhận tay. Test
// mirror ĐÚNG khuôn tests/test-sales-quantity-sync-job.js — mock lib/recordStore.js, lib/appData.js,
// lib/salesQuantitySnapshotStore.js qua require.cache (KHÔNG mock lib/shelfStockEdit.js — cố ý giữ THẬT
// để applyShelfRecordEdit() thật sự chạy, xác nhận đúng toàn bộ đường ghi, không chỉ mock giả lập).
'use strict';
const assert = require('assert');

function makeFakeRecordStore(store) {
  const { HttpError } = require('../lib/httpErrors');
  return {
    async getAllForCollection(collection) {
      if (collection !== 'shelfRecords') throw new Error('mock chỉ hỗ trợ shelfRecords');
      return store.shelfRecords.map(r => ({ ...r }));
    },
    async withLockedRecordForCollection(collection, id, mutatorFn) {
      if (collection !== 'shelfRecords') throw new Error('mock chỉ hỗ trợ shelfRecords');
      const idx = store.shelfRecords.findIndex(r => r.id === id);
      if (idx === -1) throw new HttpError(404, 'Không tìm thấy hồ sơ');
      // raceHooks (tuỳ chọn, theo id) — mô phỏng 1 thao tác tay XEN VÀO giữa lúc job đọc snapshot
      // (getAllForCollection, dùng để tính allocation) và lúc THẬT SỰ khoá được đúng dòng này — test lớp
      // chắn "kiểm tra lại quantity NGAY TRONG giao dịch khoá" của jobs/shelfAutoSoldOut.js.
      if (store.raceHooks && store.raceHooks[id]) {
        store.shelfRecords[idx] = store.raceHooks[id](store.shelfRecords[idx]);
      }
      const result = mutatorFn(store.shelfRecords[idx]);
      store.shelfRecords[idx] = result;
      return result;
    }
  };
}
function makeFakeAppDataForShelf(store) {
  return { async getAppDataValue(key) { return store[key] !== undefined ? store[key] : null; } };
}
function makeFakeSalesSnapshotStoreForShelf(store) {
  return {
    async getSalesQuantityMapForMaDiems(maDiems) {
      const out = {};
      for (const code of maDiems) { if (store.salesByMaDiem && store.salesByMaDiem[code]) out[code] = { fetchedAt: store.fetchedAt || new Date().toISOString(), ...store.salesByMaDiem[code] }; }
      return out;
    }
  };
}
// Tồn kho hệ thống: mặc định mọi mã đều đã hết (0); bài kiểm tra tồn kho đặt store.stock = {maHang: tồn} (thiếu mã = không biết).
function makeFakeInventoryStore(store) {
  return { async getSnapshotMapForMaDiems(codes) {
    const rows = Object.entries(store.stock || Object.fromEntries(store.shelfRecords.filter(r => r.maHang).map(r => [r.maHang, 0]))).map(([maHang, soLuongTon]) => ({ maHang, soLuongTon }));
    return Object.fromEntries(codes.filter(c => !(store.noStockFor || []).includes(c)).map((c, i) => [c, { rows: i ? [] : rows, fetchedAt: store.stockAt || new Date().toISOString() }]));
  } };
}
// Số bán các ngày trước: store.daily = { 'YYYY-MM-DD': {maHang: số} }, không đặt = chưa có bảng.
function makeFakeDailyStore(store) {
  return {
    async getCompletedDays() { if (store.dailyError) throw new Error('CSDL lỗi'); return store.daily ? new Map(Object.keys(store.daily).map(d => [d, new Date()])) : null; },
    async getDailySalesForMaDiems(codes) { return Object.fromEntries(codes.map((c, i) => [c, new Map(i ? [] : Object.entries(store.daily))])); }
  };
}
function requireFreshShelfAutoSoldOut(store) {
  // Mặc định coi các dòng đã chốt mốc từ lúc chưa bán gì; bài kiểm tra chốt mốc đặt store.unsettled.
  if (!store.unsettled) store.shelfRecords.forEach(r => { if (r.qtySettledFor === undefined) { r.qtySettledFor = r.lastScannedAt || r.createdAt; r.qtySettledBase = 0; } });
  const recordStorePath = require.resolve('../lib/recordStore');
  const appDataPath = require.resolve('../lib/appData');
  const snapshotStorePath = require.resolve('../lib/salesQuantitySnapshotStore');
  const jobPath = require.resolve('../jobs/shelfAutoSoldOut');
  const inventoryPath = require.resolve('../lib/inventorySnapshotStore');
  const dailyPath = require.resolve('../lib/salesQuantityDailyStore');
  const priorPath = require.resolve('../lib/shelfPriorSales');
  require.cache[inventoryPath] = { id: inventoryPath, filename: inventoryPath, loaded: true, exports: makeFakeInventoryStore(store) };
  require.cache[dailyPath] = { id: dailyPath, filename: dailyPath, loaded: true, exports: makeFakeDailyStore(store) };
  delete require.cache[priorPath];
  require.cache[recordStorePath] = { id: recordStorePath, filename: recordStorePath, loaded: true, exports: makeFakeRecordStore(store) };
  require.cache[appDataPath] = { id: appDataPath, filename: appDataPath, loaded: true, exports: makeFakeAppDataForShelf(store) };
  require.cache[snapshotStorePath] = { id: snapshotStorePath, filename: snapshotStorePath, loaded: true, exports: makeFakeSalesSnapshotStoreForShelf(store) };
  delete require.cache[jobPath];
  const mod = require('../jobs/shelfAutoSoldOut');
  return {
    ...mod,
    cleanup: () => {
      delete require.cache[recordStorePath];
      delete require.cache[appDataPath];
      delete require.cache[snapshotStorePath];
      delete require.cache[jobPath];
      [inventoryPath, dailyPath, priorPath].forEach(p => delete require.cache[p]);
    }
  };
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err.message}`); }
}

async function main() {
  console.log('== jobs/shelfAutoSoldOut.js ==');
  const NOW = new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

  // ----- v32.87: số bán về trễ -----
  const { formatCreatedAt, markShelfNewCount, trackShelfRecount } = require('../lib/shelfRecordUpsert');
  const T0 = new Date(Date.now() - 1000); // lúc đếm
  const at = formatCreatedAt(T0), min = (m) => new Date(T0.getTime() + m * 60000).toISOString();
  const row = (id, quantity, sold, over) => { const r = { id, dept: 'A', shelfLocationId: 1, maHang: 'M', maVach: '', quantity, expiryDate: '', createdAt: at, lastScannedAt: at, ...over }; if (sold !== undefined) markShelfNewCount(r, sold); return r; };
  // ----- v32.93: trừ từ lúc đếm + điều kiện tồn kho -----
  const iso = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(9, 0, 0, 0); return formatCreatedAt(d); };
  const job93 = async (extra) => {
    const store = { shelfRecords: [{ id: 1, dept: 'A', shelfLocationId: 1, maHang: 'M', maVach: '', quantity: 10, expiryDate: '', createdAt: ago(5), lastScannedAt: ago(5) }], storeExternalCodes: { A: '004' }, salesByMaDiem: { '004': { byMaHang: { M: 2 } } }, ...extra };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try { await runShelfAutoSoldOut(); } finally { cleanup(); }
    return store.shelfRecords.map(r => r.quantity).join('/');
  };
  const daily = { [iso(5)]: { M: 50 }, [iso(3)]: { M: 5 }, [iso(1)]: { M: 3 } };
  await test('v32.93: 5 + 3 các ngày trước + 2 hôm nay = 10 → hết, tồn kho 0 → đánh dấu; ngày đếm (50) không tính', async () => {
    assert.strictEqual(await job93({ daily }), '0');
    assert.strictEqual(await job93({ daily: { [iso(5)]: { M: 50 }, [iso(1)]: { M: 3 } } }), '10', 'mới bán 5 từ lúc đếm: chưa hết');
  });
  await test('v32.93: ước tính hết nhưng tồn kho còn / không biết / thiếu tồn kho 1 Mã Điểm → KHÔNG ghi về 0', async () => {
    assert.strictEqual(await job93({ daily, stock: { M: 4 } }), '10');
    assert.strictEqual(await job93({ daily, stock: { KHAC: 0 } }), '10');
    assert.strictEqual(await job93({ daily, storeExternalCodes: { A: '004,005' }, noStockFor: ['005'] }), '10');
    assert.strictEqual(await job93({ daily, stock: { M: -2 } }), '0', 'tồn âm coi như hết');
  });
  await test('v32.93: tồn kho lấy đã quá 24 giờ → coi như không biết, KHÔNG ghi về 0', async () => {
    assert.strictEqual(await job93({ daily, stockAt: new Date(Date.now() - 25 * 3600000).toISOString() }), '10');
  });
  // Các lỗi review tìm ra: đánh dấu dòng A rồi chạy lại với cùng số bán thì dòng B không được bị kéo về 0 theo.
  const twice = async (shelfRecords, dailyN, today) => {
    const store = { unsettled: true, shelfRecords, storeExternalCodes: { A: '004' }, salesByMaDiem: { '004': { byMaHang: { M: today || 0 } } }, daily: Object.fromEntries(Object.entries(dailyN).map(([n, q]) => [iso(Number(n)), { M: q }])) };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store); const out = [];
    try { for (let i = 0; i < 3; i++) { await runShelfAutoSoldOut(); out.push(store.shelfRecords.map(r => r.quantity).join('/')); } } finally { cleanup(); }
    return out.join(' ');
  };
  const cnt = (id, quantity, n, base, over) => ({ id, dept: 'A', shelfLocationId: id, maHang: 'M', maVach: '', quantity, expiryDate: '2027-01-0' + id, createdAt: ago(n), lastScannedAt: ago(n), ...(base === undefined ? {} : { qtyDropDay: iso(n), qtyDropSum: 0, qtyCountBase: base, qtySettledFor: ago(n), qtySettledBase: base }), ...over });
  await test('v32.93: dòng A hết không kéo dòng B về 0 (ngày đếm A đã bán nhiều trước lúc đếm)', async () => {
    assert.strictEqual(await twice([cnt(1, 10, 5, 50), cnt(2, 8, 3)], { 5: 50, 2: 10 }), '0/8 0/8 0/8');
  });
  await test('v32.93: 2 dòng cùng mã đếm khác giờ, dòng A hết trong ngày → sang hôm sau dòng B không bị kéo về 0', async () => {
    const RealDate = Date, base = new RealDate(); let now = 0;
    const set = (dayOff, h) => { const d = new RealDate(base); d.setDate(d.getDate() + dayOff); d.setHours(h, 0, 0, 0); now = d.getTime(); };
    global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
    try {
      const mk = (id, q, exp, sold) => { const t = formatCreatedAt(new Date()); const r = { id, dept: 'A', shelfLocationId: id, maHang: 'M', maVach: '', quantity: q, expiryDate: exp, createdAt: t, lastScannedAt: t }; markShelfNewCount(r, sold); return r; };
      const store = { unsettled: true, shelfRecords: [], storeExternalCodes: { A: '004' }, salesByMaDiem: { '004': { byMaHang: { M: 10 } } }, daily: {} };
      const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
      const go = async (sold) => { store.salesByMaDiem['004'].byMaHang = { M: sold }; store.fetchedAt = store.stockAt = new Date().toISOString(); await runShelfAutoSoldOut(); return store.shelfRecords.map(r => r.quantity).join('/'); };
      try {
        set(0, 14); store.shelfRecords.push(mk(1, 8, '2027-02-01', 10)); set(0, 15); await go(10);
        set(0, 16); store.shelfRecords.push(mk(2, 5, '2027-04-01', 11)); set(0, 17); await go(11);
        set(0, 21); assert.strictEqual(await go(18), '0/5');
        store.daily[iso(0)] = { M: 18 };
        set(1, 8); assert.strictEqual(await go(0), '0/5', 'hôm sau, chưa bán thêm');
        assert.strictEqual(await go(5), '0/0', 'bán thêm 5 thì B mới hết');
      } finally { cleanup(); }
    } finally { global.Date = RealDate; }
  });
  for (const recount of [true, false]) await test(`v32.93: số bán về trễ thuộc dòng A${recount ? ', tối đếm lại A' : ''} → sáng hôm sau dòng B không bị ghi về 0`, async () => {
    const RealDate = Date, base = new RealDate(); let now = 0;
    const set = (dayOff, h, m = 0) => { const d = new RealDate(base); d.setDate(d.getDate() + dayOff); d.setHours(h, m, 0, 0); now = d.getTime(); };
    global.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } };
    try {
      const mk = (id, q, exp, sold) => { const t = formatCreatedAt(new Date()); const r = { id, dept: 'A', shelfLocationId: id, maHang: 'M', maVach: '', quantity: q, expiryDate: exp, createdAt: t, lastScannedAt: t }; if (sold !== undefined) markShelfNewCount(r, sold); return r; };
      const store = { unsettled: true, shelfRecords: [], storeExternalCodes: { A: '004' }, salesByMaDiem: { '004': { byMaHang: { M: 0 } } }, daily: {} };
      const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
      const go = async (sold) => { store.salesByMaDiem['004'].byMaHang = { M: sold }; store.fetchedAt = store.stockAt = new Date().toISOString(); await runShelfAutoSoldOut(); return store.shelfRecords.map(r => r.quantity).join('/'); };
      try {
        set(-1, 9); store.shelfRecords.push(mk(2, 5, '2027-01-01'));
        set(0, 8); store.shelfRecords.push(mk(1, 10, '2027-02-01', 0));
        set(0, 8, 30); assert.strictEqual(await go(5), '5/10');
        if (recount) { set(0, 20); const a = store.shelfRecords[1]; a.quantity = 5; trackShelfRecount(a, 10, 5); a.lastScannedAt = formatCreatedAt(new Date()); set(0, 21); await go(5); }
        store.daily[iso(0)] = { M: 5 };
        set(1, 8); assert.strictEqual((await go(0)).split('/')[0], '5');
        assert.strictEqual((await go(0)).split('/')[0], '5', 'chạy lại');
      } finally { cleanup(); }
    } finally { global.Date = RealDate; }
  });
  await test('v32.93: dữ liệu trước bản này (qtyDropSum) không mất phần đã trừ khi tự đánh dấu', async () => {
    assert.strictEqual(await twice([cnt(1, 3, 3, 7, { qtyDropSum: 7 }), cnt(2, 6, 10)], { 3: 7, 1: 3 }), '0/6 0/6 0/6');
  });
  await test('v32.93: số bán về trễ của ngày đếm không làm hết hàng sau nửa đêm', async () => {
    assert.strictEqual(await twice([cnt(1, 3, 1, 5, { qtySettledBase: 8 })], { 1: 8 }), '3 3 3', 'đã chốt mốc 8');
    assert.strictEqual(await twice([cnt(1, 3, 1, 5, { qtySettledFor: undefined })], { 1: 8 }), '3 3 3', 'chưa kịp chốt mốc');
    assert.strictEqual(await twice([cnt(1, 3, 1, 5)], { 1: 8 }), '0 0 0', 'bán sau mốc thì vẫn trừ');
  });
  await test('v32.93: ngẫu nhiên 3000 ca — chạy lại với cùng số bán thì không đổi gì thêm', async () => {
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    let marked = 0;
    for (let k = 0; k < 3000; k++) {
      const rows = Array.from({ length: 2 + rnd(3) }, (_, i) => { const n = rnd(8); return cnt(i + 1, 1 + rnd(12), n, rnd(3) ? rnd(12) : undefined, { expiryDate: `2027-0${1 + rnd(9)}-01`, ...(rnd(4) ? {} : { countDrops: [{ f: iso(n + rnd(4)), t: iso(n), q: rnd(5) ? 1 + rnd(9) : null, ...(rnd(2) ? { b: rnd(9) } : {}) }] }) }); });
      const text = JSON.stringify(rows), d = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 1, rnd(3) ? rnd(12) : 0])), t = rnd(3) ? rnd(12) : 0;
      const r = (await twice(rows, d, t)).split(' ');
      if (r[0].split('/').includes('0')) marked++;
      assert(r[0] === r[1] && r[1] === r[2], `ca ${k}: ${r.join(' ')} | ${JSON.stringify(d)} | ${t} | ${text}`);
    }
    assert(marked > 500, 'phải có đủ ca đánh dấu: ' + marked);
  });
  await test('v32.93: mã không bán hôm nay nhưng các ngày trước đã bán hết → đánh dấu', async () => {
    assert.strictEqual(await job93({ daily: { [iso(2)]: { M: 12 } }, salesByMaDiem: { '004': { byMaHang: { KHAC: 1 } } } }), '0');
  });
  await test('v32.93: chưa có bảng hoặc đọc số bán ngày cũ bị lỗi → chỉ trừ hôm nay, không hỏng job', async () => {
    assert.strictEqual(await job93({}), '10');
    assert.strictEqual(await job93({ daily, dailyError: true }), '10');
    assert.strictEqual(await job93({ salesByMaDiem: { '004': { byMaHang: { M: 10 } } } }), '0');
  });
  const old = (id, quantity) => row(id, quantity, undefined, { createdAt: '08:00:00 01/01/2026', lastScannedAt: '08:00:00 01/01/2026' });
  const sim = async (records, rounds, hook) => { // rounds: [[phút sau lúc đếm, số bán]]
    const store = { unsettled: true, shelfRecords: records, storeExternalCodes: { A: '004' }, salesByMaDiem: { '004': { byMaHang: {} } } };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store); const out = [];
    try { for (const [m, sold] of rounds) { store.fetchedAt = min(m); store.salesByMaDiem['004'].byMaHang = sold === null ? {} : { M: sold }; if (hook) hook(store, m); await runShelfAutoSoldOut(); out.push(store.shelfRecords.map(r => r.quantity).join('/')); } } finally { cleanup(); }
    return out;
  };
  // Mốc phút lấy theo hôm nay; chạy sát nửa đêm thì bỏ qua vì fetchedAt sẽ rơi sang ngày mai.
  if (new Date(T0.getTime() + 200 * 60000).getDate() === T0.getDate()) {
    await test('v32.87: hàng bán trước lúc đếm về trễ KHÔNG làm dòng vừa đếm bị đánh dấu hết, kể cả ở các lượt sau', async () => {
      assert.deepStrictEqual(await sim([row(1, 4, 5)], [[15, 9], [45, 9], [75, 12], [105, 13]]), ['4', '4', '4', '0']);
      assert.deepStrictEqual(await sim([row(1, 4, 5)], [[180, 40], [190, 43], [195, 44]]), ['4', '4', '0'], 'BRGMART lỗi nhiều giờ rồi về dồn');
    });
    await test('v32.87: đếm lại dòng có sẵn và dòng chưa biết số bán lúc đếm cũng được chờ mốc', async () => {
      const again = old(1, 10); trackShelfRecount(again, 10, 3); again.lastScannedAt = at;
      assert.deepStrictEqual(await sim([again], [[15, 14], [45, 23], [75, 24]]), ['10', '10', '0']);
      assert.deepStrictEqual(await sim([row(1, 4)], [[15, 9], [45, 13]]), ['4', '0']);
    });
    await test('v32.87: hàng bán chậm vẫn tự đánh dấu hết; lượt lấy số quá sát lúc đếm chưa được làm mốc', async () => {
      assert.deepStrictEqual(await sim([row(1, 1, 0)], [[15, null], [45, 1]]), ['1', '0']);
      assert.deepStrictEqual(await sim([row(1, 4, 5)], [[3, 5], [33, 9], [63, 13]]), ['4', '4', '0']);
    });
    await test('v32.87: phần bán trễ không làm dòng cũ hết nhầm khi chưa chắc; dòng cũ không đếm hôm nay thì như trước', async () => {
      assert.deepStrictEqual(await sim([old(1, 6)], [[15, 6]]), ['0']);
      assert.deepStrictEqual(await sim([old(1, 6), row(2, 4, 5)], [[15, 9]]), ['6/4']);
      assert.deepStrictEqual(await sim([old(1, 6), row(2, 4, 5)], [[15, 9], [45, 13]]), ['6/4', '0/0']);
    });
    await test('v32.87: chạy lại cùng số bán không đổi gì; đếm lại thì phải chốt mốc mới', async () => {
      assert.deepStrictEqual(await sim([old(1, 10), row(2, 4, 5), row(3, 4, 5)], [[15, 7], [45, 12], [46, 12], [47, 12]]), ['10/4/4', '10/0/4', '10/0/4', '10/0/4']);
      const res = await sim([row(1, 4, 5)], [[15, 9], [45, 12], [75, 16]], (s, m) => { if (m === 45) { const r = s.shelfRecords[0]; r.quantity = 3; r.lastScannedAt = formatCreatedAt(new Date(T0.getTime() + 1000)); trackShelfRecount(r, 4, 12); } });
      assert.deepStrictEqual(res, ['4', '3', '0']);
    });
    await test('v32.87: chỉ sửa ghi chú thì giữ mốc đã chốt', async () => {
      const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
      const res = await sim([row(1, 4, 5)], [[15, 5], [45, 7], [75, 9]], (s, m) => { if (m === 45) s.shelfRecords[0] = applyShelfRecordEdit(s.shelfRecords[0], { quantity: 4, expiryDate: '', note: 'x' }, { username: 'a', name: 'A', perms: { admin: true } }, [], { M: 7 }); });
      assert.deepStrictEqual(res, ['4', '4', '0']);
    });
    await test('v32.87: dòng chỉ có mã vạch vừa ghi nhận không bị ghi 0 theo số bán của mã chung mã vạch', async () => {
      const m = { ...old(1, 3), maVach: '893' }, v = { ...row(2, 4), maHang: '', maVach: '893' };
      assert.strictEqual((await sim([m, v], [[15, 5], [45, 5]])).pop().split('/')[1], '4');
    });
    await test('v32.87: có lượt số bán mới là chạy, dù màn hình người dùng lấy; cùng lượt thì không chạy lại', async () => {
      const store = { unsettled: true, shelfRecords: [old(1, 6)], storeExternalCodes: { A: '004' }, salesByMaDiem: { '004': { byMaHang: { M: 6 } } }, salesQuantitySyncState: { lastResult: { status: 'ERROR', at: 'x' } } };
      const { runShelfAutoSoldOutIfNewSales: go, cleanup } = requireFreshShelfAutoSoldOut(store);
      try {
        assert.strictEqual((await go()).skipped, true);
        store.salesQuantitySyncState = { lastResult: { status: 'OK', at: 't1' } };
        assert.strictEqual((await go()).markedCount, 1); assert.strictEqual((await go()).skipped, true);
        store.salesQuantitySyncState = { lastResult: { status: 'OK', at: 't2' } }; assert.strictEqual((await go()).markedCount, 0);
      } finally { cleanup(); }
    });
    await test('v32.87: số bán còn sót của hôm qua không được dùng', async () => {
      assert.deepStrictEqual(await sim([old(1, 6)], [[-1500, 50]]), ['6']);
    });
  }

  await test('v32.71: chạy nhiều lượt trong ngày KHÔNG trừ lặp số bán vào dòng kế tiếp', async () => {
    const lot = (id, quantity, exp) => ({ id, dept: 'Siêu thị A', shelfLocationId: 601, maHang: 'SKU1', maVach: '', quantity, expiryDate: exp, createdAt: NOW, lastScannedAt: NOW });
    const store = {
      shelfRecords: [lot(1, 4, '2027-01-01T00:00:00.000Z'), lot(2, 5, '2027-02-01T00:00:00.000Z')],
      storeExternalCodes: { 'Siêu thị A': '004' }, salesByMaDiem: { '004': { byMaHang: { SKU1: 5 } } }
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      assert.strictEqual((await runShelfAutoSoldOut()).markedCount, 1);
      assert.strictEqual(store.shelfRecords[0].soldOutQty, 4);
      const editedAt = store.shelfRecords[0].lastEditedAt;
      for (let i = 0; i < 3; i++) assert.strictEqual((await runShelfAutoSoldOut()).markedCount, 0, 'bán 5 = 4 + 1, dòng 2 vẫn còn 4');
      assert.strictEqual(store.shelfRecords[1].quantity, 5);
      assert.strictEqual(store.shelfRecords[0].lastEditedAt, editedAt);
      store.salesByMaDiem['004'].byMaHang.SKU1 = 9; // bán thêm 4 -> hết cả dòng 2
      assert.strictEqual((await runShelfAutoSoldOut()).markedCount, 1);
      assert.strictEqual(store.shelfRecords[1].quantity, 0);
    } finally { cleanup(); }
  });

  await test('v32.71: 2 mã hàng chung mã vạch — mã chưa bán không bị đánh dấu bán hết', async () => {
    const lot = (id, maHang, quantity) => ({ id, dept: 'Siêu thị A', shelfLocationId: 601, maHang, maVach: '893', quantity, expiryDate: '', createdAt: NOW, lastScannedAt: NOW });
    const run = async (sales, rounds, extra = []) => {
      const store = { shelfRecords: [lot(1, 'X', 10), lot(2, 'Y', 5), ...extra], storeExternalCodes: { 'Siêu thị A': '004' }, salesByMaDiem: { '004': { byMaHang: {} } } };
      const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
      try { for (const s of [sales, ...rounds]) { store.salesByMaDiem['004'].byMaHang = s; await runShelfAutoSoldOut(); } } finally { cleanup(); }
      return store.shelfRecords.map(r => r.quantity).join('/');
    };
    assert.strictEqual(await run({ X: 10 }, [{ X: 15 }, { X: 30, Y: 0 }]), '0/5');
    assert.strictEqual(await run({ X: 10 }, [{ X: 10, Y: 6 }]), '0/0');
    assert.strictEqual(await run({ X: 100 }, []), '0/5');
    assert.strictEqual(await run({ X: 10 }, [], [lot(3, '', 12)]), '10/5/12', 'có dòng thiếu mã hàng: không đoán, không đánh dấu');
  });

  await test('v32.71: đếm lại rồi mới bán hết — nhớ đủ phần giảm trong ngày', async () => {
    const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
    const { trackShelfRecount } = require('../lib/shelfRecordUpsert');
    const admin = { username: 'a', name: 'A', perms: { admin: true } };
    const a3 = applyShelfRecordEdit({ id: 1, dept: 'X', quantity: 10, expiryDate: '' }, { quantity: 3 }, admin, []);
    assert.strictEqual(applyShelfRecordEdit(a3, { quantity: 0 }, admin, []).soldOutQty, 10);
    const viaForm = { quantity: 0 }; trackShelfRecount(viaForm, 10); // đường Ghi Nhận lại với SL 0
    assert.strictEqual(viaForm.soldOutQty, 10);
    const oldDay = { quantity: 0, qtyDropDay: '01/01/2020', qtyDropSum: 99 }; trackShelfRecount(oldDay, 4);
    assert.strictEqual(oldDay.soldOutQty, 4, 'không cộng phần giảm của ngày khác');
  });

  await test('v32.73: đếm lại còn 3 sau khi bán 7 — job không tự đánh dấu bán hết', async () => {
    const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
    const admin = { username: 'a', name: 'A', perms: { admin: true } };
    const raw = { id: 1, dept: 'Siêu thị A', shelfLocationId: 601, maHang: 'SKU1', maVach: '', quantity: 10, expiryDate: '', createdAt: NOW, lastScannedAt: NOW };
    const store = { shelfRecords: [applyShelfRecordEdit(raw, { quantity: 3 }, admin, [], { SKU1: 7 })], storeExternalCodes: { 'Siêu thị A': '004' }, salesByMaDiem: { '004': { byMaHang: { SKU1: 7 } } } };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      for (const sold of [7, 8, 9]) { store.salesByMaDiem['004'].byMaHang.SKU1 = sold; assert.strictEqual((await runShelfAutoSoldOut()).markedCount, 0); }
      store.salesByMaDiem['004'].byMaHang.SKU1 = 10;
      assert.strictEqual((await runShelfAutoSoldOut()).markedCount, 1);
    } finally { cleanup(); }
  });

  await test('v32.71: nhập lại số lượng thì bỏ dấu bán hết', async () => {
    const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
    const admin = { username: 'a', name: 'A', perms: { admin: true } };
    const done = applyShelfRecordEdit({ id: 1, dept: 'X', quantity: 7, expiryDate: '' }, { quantity: 0 }, admin, []);
    assert.strictEqual(done.soldOutQty, 7);
    assert.strictEqual(applyShelfRecordEdit(done, { quantity: 0 }, admin, []).soldOutQty, 7);
    const back = applyShelfRecordEdit(done, { quantity: 3 }, admin, []);
    assert.ok(!('soldOutQty' in back) && !('soldOutAt' in back));
  });

  await test('Bán Hôm Nay KHỚP ĐÚNG quantity -> remainingToday=0 -> tự động set quantity=0 (Đã bán hết)', async () => {
    const store = {
      shelfRecords: [
        { id: 1, dept: 'Siêu thị A', shelfLocationId: 601, maHang: 'SKU1', maVach: 'VACH1', quantity: 10, expiryDate: '2026-12-25T00:00:00.000Z', note: 'ghi chú gốc', creator: 'nv1', creatorName: 'Nhân Viên 1', createdAt: NOW, lastScannedAt: NOW }
      ],
      storeExternalCodes: { 'Siêu thị A': '004' },
      salesByMaDiem: { '004': { byMaHang: { SKU1: 10 } } }
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(result.markedCount, 1);
      assert.strictEqual(result.errorCount, 0);
      const item = store.shelfRecords[0];
      assert.strictEqual(item.quantity, 0, 'quantity phải về 0');
      assert.strictEqual(item.lastEditedBy, 'system', 'lastEditedBy phải ghi "system" (phân biệt tự động/thủ công)');
      assert.strictEqual(item.lastEditedByName, 'Hệ thống (tự động — Số Lượng Bán)');
      // GIỮ NGUYÊN LỊCH SỬ — đúng yêu cầu người dùng ("tất cả báo cáo đối chiếu phải giữ lại nguyên để
      // biết thời hạn của hàng hóa"): expiryDate/maHang/maVach/shelfLocationId/creator/creatorName/note
      // KHÔNG được đụng tới, chỉ quantity + lastEdited* đổi.
      assert.strictEqual(item.expiryDate, '2026-12-25T00:00:00.000Z', 'Hạn Sử Dụng phải GIỮ NGUYÊN');
      assert.strictEqual(item.maHang, 'SKU1');
      assert.strictEqual(item.maVach, 'VACH1');
      assert.strictEqual(item.shelfLocationId, 601);
      assert.strictEqual(item.creator, 'nv1', 'creator (người TẠO ban đầu) phải GIỮ NGUYÊN, không đổi thành system');
      assert.strictEqual(item.creatorName, 'Nhân Viên 1');
      assert.strictEqual(item.note, 'ghi chú gốc', 'note phải GIỮ NGUYÊN (job không gửi body.note)');
    } finally { cleanup(); }
  });

  await test('Bán Hôm Nay < quantity -> remainingToday > 0 -> KHÔNG đụng gì tới dòng', async () => {
    const store = {
      shelfRecords: [{ id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 10, expiryDate: '2026-12-25', createdAt: NOW, lastScannedAt: NOW }],
      storeExternalCodes: { 'Siêu thị A': '004' },
      salesByMaDiem: { '004': { byMaHang: { SKU1: 4 } } }
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(result.markedCount, 0);
      assert.strictEqual(store.shelfRecords[0].quantity, 10, 'quantity phải GIỮ NGUYÊN (còn hàng thật theo ước tính)');
      assert.strictEqual(store.shelfRecords[0].lastEditedBy, undefined, 'KHÔNG được tự ý ghi lastEditedBy nếu không sửa gì');
    } finally { cleanup(); }
  });

  await test('2 siêu thị KHÁC NHAU cùng 1 Mã Hàng — dữ liệu Bán Hôm Nay siêu thị A KHÔNG được ảnh hưởng siêu thị B', async () => {
    const store = {
      shelfRecords: [
        { id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 5, createdAt: NOW, lastScannedAt: NOW },   // A bán hết 5/5 -> phải về 0
        { id: 2, dept: 'Siêu thị B', maHang: 'SKU1', quantity: 5, createdAt: NOW, lastScannedAt: NOW }    // B CHƯA bán gì (không có trong snapshot B) -> phải giữ nguyên
      ],
      storeExternalCodes: { 'Siêu thị A': '004', 'Siêu thị B': '005' },
      salesByMaDiem: { '004': { byMaHang: { SKU1: 5 } }, '005': { byMaHang: {} } }
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(result.markedCount, 1, 'chỉ đúng 1 dòng (siêu thị A) được đánh dấu');
      assert.strictEqual(store.shelfRecords.find(r => r.id === 1).quantity, 0, 'Siêu thị A phải về 0');
      assert.strictEqual(store.shelfRecords.find(r => r.id === 2).quantity, 5, 'Siêu thị B KHÔNG được đụng tới (dữ liệu bán của A không được rò sang B)');
    } finally { cleanup(); }
  });

  await test('Siêu thị CHƯA cấu hình Mã Điểm (storeExternalCodes thiếu) -> bỏ qua an toàn, KHÔNG throw, KHÔNG đánh dấu', async () => {
    const store = {
      shelfRecords: [{ id: 1, dept: 'Siêu thị Chưa Cấu Hình', maHang: 'SKU1', quantity: 5, createdAt: NOW, lastScannedAt: NOW }],
      storeExternalCodes: {},
      salesByMaDiem: {}
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(result.markedCount, 0);
      assert.strictEqual(result.errorCount, 0);
      assert.strictEqual(store.shelfRecords[0].quantity, 5);
    } finally { cleanup(); }
  });

  await test('Có Mã Điểm nhưng CHƯA có snapshot Bán Hôm Nay nào (vừa khởi động/chưa đồng bộ lần nào) -> bỏ qua an toàn', async () => {
    const store = {
      shelfRecords: [{ id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 5, createdAt: NOW, lastScannedAt: NOW }],
      storeExternalCodes: { 'Siêu thị A': '004' },
      salesByMaDiem: {} // map rỗng -> entries.length === 0
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(result.markedCount, 0);
      assert.strictEqual(store.shelfRecords[0].quantity, 5);
    } finally { cleanup(); }
  });

  await test('KHÔNG có dòng Ghi Nhận nào đang active (toàn bộ quantity=0) -> thoát sớm, KHÔNG gọi gì thêm', async () => {
    const store = { shelfRecords: [{ id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 0, createdAt: NOW }], storeExternalCodes: {}, salesByMaDiem: {} };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(result.markedCount, 0);
      assert.strictEqual(result.errorCount, 0);
    } finally { cleanup(); }
  });

  await test('VÁ RACE CONDITION: thao tác tay "✅ Bán Hết" xen vào NGAY TRƯỚC khi job khoá được dòng -> job KHÔNG được ghi đè (lớp chắn kiểm tra lại quantity trong giao dịch khoá)', async () => {
    const store = {
      shelfRecords: [{ id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 10, createdAt: NOW, lastScannedAt: NOW }],
      storeExternalCodes: { 'Siêu thị A': '004' },
      salesByMaDiem: { '004': { byMaHang: { SKU1: 10 } } }, // theo allocation lúc đọc snapshot: remainingToday=0 -> job SẼ cố đánh dấu
      // Nhưng NGAY TRƯỚC khi job khoá được dòng id=1, giả lập 1 nhân viên đã tự tay bấm "✅ Bán Hết"
      // (set quantity=0 kèm lastEditedBy THẬT của họ) — job phải THẤY ĐÚNG trạng thái MỚI NHẤT này và
      // KHÔNG được chạy applyShelfRecordEdit() đè lên (dù kết quả cuối cùng NHÌN BỀ NGOÀI vẫn là
      // quantity=0, lastEditedBy PHẢI vẫn là người thật, không bị đổi thành "system").
      raceHooks: { 1: (item) => ({ ...item, quantity: 0, lastEditedBy: 'nv-that', lastEditedByName: 'Nhân Viên Thật (tự bấm Bán Hết)' }) }
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      const item = store.shelfRecords[0];
      assert.strictEqual(item.quantity, 0);
      assert.strictEqual(item.lastEditedBy, 'nv-that', 'KHÔNG được ghi đè — phải vẫn là người thật vừa thao tác tay, không phải "system"');
      assert.strictEqual(result.errorCount, 0, 'không phải là lỗi — chỉ là bỏ qua đúng vì đã về 0 từ trước');
      assert.strictEqual(result.markedCount, 0, 'KHÔNG được tính là "đã đánh dấu" — job không thực sự sửa gì (race-guard bắt được trước)');
    } finally { cleanup(); }
  });

  await test('VÁ RACE CONDITION (CONFIRMED qua agent review độc lập): thao tác tay "💾 Cập Nhật" sang 1 SỐ DƯƠNG KHÁC (đếm lại còn 8, KHÔNG phải Bán Hết) xen vào ngay trước khi job khoá được dòng -> job KHÔNG được ghi đè về 0', async () => {
    const store = {
      shelfRecords: [{ id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 10, createdAt: NOW, lastScannedAt: NOW }],
      storeExternalCodes: { 'Siêu thị A': '004' },
      salesByMaDiem: { '004': { byMaHang: { SKU1: 10 } } }, // theo allocation lúc đọc snapshot (quantity gốc=10): remainingToday=0 -> job SẼ cố đánh dấu
      // Nhưng NGAY TRƯỚC khi job khoá được dòng id=1, giả lập nhân viên bấm "💾 Cập Nhật" sau khi đếm lại
      // THẬT trên kệ, phát hiện còn 8 (KHÔNG PHẢI 0 — khác hẳn kịch bản "✅ Bán Hết" ở test ngay trên) —
      // đây CHÍNH LÀ lỗ hổng guard cũ "chỉ kiểm tra <= 0" đã bỏ sót (agent review độc lập phát hiện +
      // tái hiện bằng code thật): guard cũ sẽ thấy "8 > 0" rồi vẫn chạy applyShelfRecordEdit({quantity:0})
      // đè LÊN TRÊN số 8 nhân viên vừa đếm tay, MẤT dữ liệu thật + xoá dấu vết ai vừa cập nhật.
      raceHooks: { 1: (item) => ({ ...item, quantity: 8, lastEditedBy: 'nv-that', lastEditedByName: 'Nhân Viên Thật (vừa đếm lại còn 8)' }) }
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      const item = store.shelfRecords[0];
      assert.strictEqual(item.quantity, 8, 'PHẢI giữ nguyên số 8 nhân viên vừa đếm lại — KHÔNG được job ghi đè về 0');
      assert.strictEqual(item.lastEditedBy, 'nv-that', 'KHÔNG được ghi đè thành "system" — đây là thao tác tay thật, không phải tự động');
      assert.strictEqual(result.markedCount, 0, 'job không thực sự sửa gì — để lượt chạy kế tiếp tự tính lại với dữ liệu mới (8), không đoán ghi đè');
      assert.strictEqual(result.errorCount, 0, 'không phải lỗi — chỉ là bỏ qua đúng vì dữ liệu đã đổi kể từ lúc tính allocation');
    } finally { cleanup(); }
  });

  await test('Bấm Cập Nhật đúng số cũ (xác nhận còn đủ) xen vào trước khi job khoá được dòng -> job không ghi đè về 0', async () => {
    const store = {
      shelfRecords: [{ id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 10, createdAt: NOW, lastScannedAt: NOW }],
      storeExternalCodes: { 'Siêu thị A': '004' },
      salesByMaDiem: { '004': { byMaHang: { SKU1: 10 } } },
      raceHooks: { 1: (item) => ({ ...item, lastScannedAt: 'vừa xác nhận' }) }
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(store.shelfRecords[0].quantity, 10);
      assert.strictEqual(result.markedCount, 0);
    } finally { cleanup(); }
  });

  await test('Nhiều LÔ (hôm nay + quá khứ) cùng Mã Hàng, chạy qua FULL job (không chỉ lib thuần) — lô hôm nay bị trừ hết trước, lô quá khứ còn dư KHÔNG bị đánh dấu', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const store = {
      shelfRecords: [
        { id: 1, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 10, expiryDate: '2026-12-20', createdAt: twoDaysAgo, lastScannedAt: twoDaysAgo }, // Lô Quá Khứ
        { id: 2, dept: 'Siêu thị A', maHang: 'SKU1', quantity: 5, expiryDate: '2027-06-10', createdAt: NOW, lastScannedAt: NOW }                 // Lô Hôm Nay
      ],
      storeExternalCodes: { 'Siêu thị A': '004' },
      salesByMaDiem: { '004': { byMaHang: { SKU1: 5 } } } // ĐÚNG BẰNG Lô Hôm Nay -> Lô Hôm Nay về 0, Lô Quá Khứ KHÔNG bị tràn sang
    };
    const { runShelfAutoSoldOut, cleanup } = requireFreshShelfAutoSoldOut(store);
    try {
      const result = await runShelfAutoSoldOut();
      assert.strictEqual(result.markedCount, 1, 'chỉ đúng Lô Hôm Nay được đánh dấu');
      assert.strictEqual(store.shelfRecords.find(r => r.id === 2).quantity, 0, 'Lô Hôm Nay phải về 0');
      assert.strictEqual(store.shelfRecords.find(r => r.id === 1).quantity, 10, 'Lô Quá Khứ phải GIỮ NGUYÊN (không bị tràn sang vì Lô Hôm Nay đã đủ hấp thụ)');
    } finally { cleanup(); }
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
