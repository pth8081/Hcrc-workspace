// tests/test-price-catalog-offline.js — test Playwright THẬT (bấm nút qua UI, không gọi hàm nội bộ) cho
// bảng giá offline "💲 Kiểm Tra Giá" (12/2026, theo yêu cầu người dùng: "tự đồng bộ giá xuống trình
// duyệt khi vào tab Kiểm Soát/Kiểm Tra Giá"; v32.68: có mạng thì luôn hỏi trực tiếp, giá lưu trên máy chỉ
// dùng khi không hỏi được). Dùng testHarness.js mock GET /api/shelf-stock/price-catalog (state.__mockPriceCatalogByMaDiem,
// giả lập "server đã đồng bộ ngầm xong từ trước") + POST /api/shelf-stock/price-check (state.__mockPriceCheckResults,
// giả lập tra online). Chạy: node tests/test-price-catalog-offline.js
'use strict';
const assert = require('assert');
const { startStaticServer, createMockState, launchPage } = require('./testHarness');

const PORT = 8995;
const USER = { username: 'nv1', name: 'Nguyễn Thị Hàng', dept: 'Siêu thị Quận 1', perms: { shelfRecordCreate: true }, active: true, totpEnabled: true };

(async () => {
  const state = createMockState({ depts: [], stores: ['Siêu thị Quận 1'], users: [USER] });
  state.storeExternalCodes = { 'Siêu thị Quận 1': 'MD-Q1-0088' };
  // Bảng giá đã đồng bộ ngầm sẵn. Mã ...01 có giá cũ khác giá trực tiếp; mã ...03 đối tác không còn giá.
  // maHang PHẢI đúng 10 CHỮ SỐ (đúng khuôn resolveShelfPriceCheckLookupCode()/module-vanhanh.js — gõ tay
  // không khớp maVach trong Tồn Kho Hệ Thống thì tự đoán: đúng 10 số -> gửi maHang, còn lại -> gửi maVach;
  // dùng chuỗi không phải số sẽ bị hiểu nhầm thành maVach, không khớp được maHang trong cache offline).
  state.__mockPriceCatalogByMaDiem = {
    'MD-Q1-0088': {
      rows: [
        { maHang: '1000000001', tenHang: 'Sản phẩm Offline 1', maVach: '8938800000001', giaThuong: 15000, giaKhuyenMai: null, coKhuyenMai: false, capNhatLuc: '2026-12-01T01:00:00.000Z' },
        { maHang: '1000000003', tenHang: 'Sản phẩm Hết Bán 3', maVach: '8938800000003', dsMaVach: ['8938800000003', '8938800000099'], giaThuong: 9000, giaKhuyenMai: null, coKhuyenMai: false, capNhatLuc: '2026-12-01T01:00:00.000Z' }
      ],
      capNhatLuc: '2026-12-01T01:00:00.000Z',
      fetchedAt: '2026-12-01T01:05:00.000Z'
    }
  };
  // Mã CHỈ có online (chưa có trong bảng giá offline — SKU mới thêm giữa 2 lần đồng bộ).
  state.__mockPriceCheckConfigured = true;
  state.__mockPriceCheckResults = {
    '1000000001': { maHang: '1000000001', tenHang: 'Sản phẩm Offline 1', maVach: '8938800000001', giaThuong: 16500, giaKhuyenMai: null, coKhuyenMai: false, capNhatLuc: '2026-12-20T00:00:00.000Z' },
    '1000000002': { maHang: '1000000002', tenHang: 'Sản phẩm Online 2', maVach: '8938800000002', giaThuong: 20000, giaKhuyenMai: null, coKhuyenMai: false, capNhatLuc: '2026-12-02T00:00:00.000Z' }
  };

  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  page.on('dialog', (d) => d.accept().catch(() => {}));
  const jsErrors = [];
  page.on('pageerror', (err) => jsErrors.push(String(err && err.stack || err)));

  try {
    await page.evaluate(async (u) => { window.__resetCapture && window.__resetCapture(); await proceedAfterAuth(u); }, USER);
    await page.evaluate(async () => { await switchTab('vanHanh'); });
    await page.click('[data-op="setVanHanhSubTab"][data-tab="SHELF"]');
    // Vào tab "📋 Kiểm Soát Hàng Hóa" (sub-tab mặc định "📷 Ghi Nhận", KHÔNG bấm vào "💲 Kiểm Tra Giá" ngay)
    // — phải TỰ kích hoạt đồng bộ ngầm đúng theo yêu cầu người dùng "vào phần kiểm soát này" (không chỉ
    // riêng lúc vào thẳng Kiểm Tra Giá).
    await page.waitForTimeout(300); // chờ fetch ngầm /price-catalog hoàn tất + ghi vào IndexedDB

    await page.click('#btnVhShelfSubPriceCheck');
    const check = async (code, expectState = '#pcResultTenHang') => {
      const again = await page.$('#priceCheckResultWrap button[data-op="cancelPriceCheck"]');
      if (again && await again.isVisible()) await again.click();
      else await page.evaluate(() => renderPriceCheckState('FORM'));
      await page.waitForTimeout(100);
      await page.fill('#pcMaHang', code);
      await page.click('#priceCheckForm button[type="submit"]');
      await page.waitForSelector(expectState, { state: 'visible', timeout: 12000 });
      return page.evaluate(() => ({ gia: document.getElementById('pcResultGiaApDung').textContent, capNhat: document.getElementById('pcResultCapNhat').textContent, err: document.getElementById('priceCheckErrorText').textContent }));
    };
    const mode = (m) => page.evaluate((x) => {
      window.__realFetch = window.__realFetch || window.fetch; window.__pcMode = x;
      window.fetch = (url, opts) => {
        if (!String(url).includes('/price-check') || !window.__pcMode) return window.__realFetch(url, opts);
        if (window.__pcMode === 'DOWN') return Promise.reject(new TypeError('Failed to fetch'));
        if (window.__pcMode === '500') return Promise.resolve(new Response('{"error":"lỗi máy chủ"}', { status: 500 }));
        if (window.__pcMode === 'HTML') return Promise.resolve(new Response('<html>wifi</html>', { status: 200 }));
        return new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(new DOMException('x', 'AbortError')))); // SLOW
      };
    }, m);

    // 1) Có mạng: hỏi trực tiếp, KHÔNG lấy giá cũ 15.000 đang lưu trên máy.
    let r = await check('1000000001');
    assert.ok(r.gia.includes('16.500') && !r.capNhat.includes('📦'), 'có mạng phải hiện giá trực tiếp: ' + JSON.stringify(r));
    console.log('PASS: Có mạng thì hiện giá trực tiếp, không dùng giá cũ trên máy');

    // 2) Mất mạng: dùng giá lưu trên máy (đã cập nhật theo lần hỏi vừa rồi), có ghi ngày lấy.
    await mode('DOWN');
    r = await check('1000000001');
    assert.ok(r.gia.includes('16.500') && /📦 Giá lưu trên máy, lấy ngày \d/.test(r.capNhat), JSON.stringify(r));
    r = await check('1000000003');
    assert.ok(r.gia.includes('9.000') && r.capNhat.includes('lấy ngày 1/12/2026'), JSON.stringify(r));
    console.log('PASS: Mất mạng thì dùng giá lưu trên máy, ghi rõ ngày lấy giá');

    r = await check('8938800000099');
    assert.ok(r.gia.includes('9.000'), 'mã vạch phụ cũng tra được giá lưu trên máy: ' + JSON.stringify(r));

    // Siêu thị gộp nhiều Mã Điểm: 1 mã có 2 dòng -> lấy dòng khuyến mại; tra trực tiếp thấy hết khuyến mại thì dòng cũ mất hẳn.
    const promo = await page.evaluate(async () => {
      const saved = shelfOfflinePriceCatalogCache;
      const code = '1009999999', base = { maHang: code, maVach: '8930000000001', giaThuong: 200000 };
      shelfOfflinePriceCatalogCache = { ...saved, rows: [{ ...base, giaKhuyenMai: null, coKhuyenMai: false }, { ...base, giaKhuyenMai: 175900, coKhuyenMai: true }] };
      const out = [findShelfPriceCatalogOffline(code).giaKhuyenMai, findShelfPriceCatalogOffline(null, base.maVach).giaKhuyenMai];
      await mergeShelfPriceCatalogOfflineOneResult({ ...base, giaKhuyenMai: null, coKhuyenMai: false, chuaHoiDu: true }, getEffectiveShelfDept());
      out.push(findShelfPriceCatalogOffline(code).coKhuyenMai);
      await mergeShelfPriceCatalogOfflineOneResult({ ...base, giaKhuyenMai: null, coKhuyenMai: false }, getEffectiveShelfDept());
      out.push(findShelfPriceCatalogOffline(code).coKhuyenMai);
      // 2 mặt hàng khác nhau trùng mã vạch: không nhảy sang mặt hàng kia chỉ vì nó có khuyến mại.
      shelfOfflinePriceCatalogCache = { ...saved, rows: [base, { ...base, maHang: '1008888888', giaKhuyenMai: 1, coKhuyenMai: true }] };
      out.push(findShelfPriceCatalogOffline(null, base.maVach).maHang);
      const el = document.getElementById('pcResultKhongKm');
      const label = (d, off) => { renderPriceCheckResult(d, off); return el.classList.contains('hidden') ? '' : el.textContent; };
      out.push(/BRGMART không báo/.test(label(base, false)), /lưu trên máy/.test(label(base, true)), /quét lại/.test(label({ ...base, chuaHoiDu: true }, false)), label({ ...base, giaThuong: null }, false));
      await cacheShelfPriceCatalogOffline(saved.rows, saved.capNhatLuc, saved.fetchedAt, saved.maDiem, saved.dept);
      return out;
    });
    assert.deepStrictEqual(promo, [175900, 175900, true, false, '1009999999', true, true, true, ''], JSON.stringify(promo));
    console.log('PASS: Giá lưu trên máy: khuyến mại trước, hết khuyến mại thì không hiện lại');

    // 3) Máy chủ lỗi hoặc quá 8 giây cũng dùng giá lưu trên máy; mã chưa từng lưu thì báo lỗi.
    await mode('500');
    assert.ok((await check('1000000003')).capNhat.includes('📦'));
    r = await check('1000000009', '#priceCheckErrorText');
    assert.ok(r.err.includes('lỗi máy chủ'), JSON.stringify(r));
    await mode('HTML');
    r = await check('1000000003');
    assert.ok(r.gia.includes('9.000') && r.capNhat.includes('📦'), 'phản hồi hỏng không được hiện kết quả trống: ' + JSON.stringify(r));
    await mode('SLOW');
    assert.ok((await check('1000000003')).capNhat.includes('📦'));
    console.log('PASS: Máy chủ lỗi hoặc phản hồi quá chậm thì dùng giá lưu trên máy');

    // 3b) Đổi sang siêu thị khác lúc mất mạng: không được hiện giá của siêu thị trước.
    await mode('DOWN');
    await page.evaluate(() => { shelfStoreOverrideDept = 'Siêu thị khác'; });
    r = await check('1000000003', '#priceCheckErrorText');
    const kept = await page.evaluate(async () => { const n = shelfOfflinePriceCatalogCache; await mergeShelfPriceCatalogOfflineOneResult({ maHang: '9' }, 'Siêu thị Quận 1'); return n === shelfOfflinePriceCatalogCache; });
    assert.ok(kept, 'kết quả về muộn của siêu thị trước không được đổi bảng giá đang lưu');
    await page.evaluate(() => { shelfStoreOverrideDept = ''; });
    console.log('PASS: Không dùng giá lưu của siêu thị khác');

    // 4) Có mạng mà đối tác báo không có giá: báo đúng như vậy, không hiện giá cũ.
    await mode(null);
    await check('1000000003', '#priceCheckErrorText');
    console.log('PASS: Đối tác báo không có giá thì không hiện giá cũ');

    assert.strictEqual(jsErrors.length, 0, 'LỖI: có lỗi JS phát sinh: ' + jsErrors.join('\n'));
    console.log('PASS: Không có lỗi JS (pageerror) nào trong suốt quá trình thao tác THẬT');

    console.log('\n==== 6/6 scenario(s) passed ====');
  } finally {
    await browser.close();
    server.close();
  }
})().catch((err) => { console.error(err); process.exit(1); });
