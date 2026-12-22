// tests/test-shelf-report-sales-per-row.js — v32.71: "📑 Báo Cáo" chia số bán về từng dòng (trừ hết dòng này
// mới sang dòng kế tiếp), lọc "Chỉ hiện mã có bán", nút Làm Mới + tự cập nhật.
// SHOT_DIR/SHOT_WIDTH (tuỳ chọn): chụp ảnh demo.
'use strict';
const path = require('path');
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');

(async () => {
  const PORT = 8963;
  const A = 'Siêu thị Sài Đồng', B = 'Siêu thị Đồ Sơn';
  const USER = { username: 'ql', name: 'Quản Lý Vùng', dept: A, perms: { vanHanhShelfTab: true, shelfRecordCreate: true, shelfReportView: { all: true, depts: [] } }, active: true, totpEnabled: true };
  const p2 = (n) => String(n).padStart(2, '0');
  const vn = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  const now = vn(new Date()), old = vn(new Date(Date.now() - 5 * 86400000));
  const rec = (id, dept, maHang, productName, quantity, expiryDate, at, extra) => ({ id, dept, maHang, maVach: '', productName, quantity, expiryDate, note: '', shelfLocationId: 1, shelfLocationCode: 'KE01', shelfLocationName: 'Kệ khô', creator: 'nv', creatorName: 'Nguyễn Thị Hàng', createdAt: at, lastScannedAt: at, ...extra });
  const state = createMockState({ depts: [], stores: [A, B], users: [USER] });
  state.shelfRecords = [
    rec(1, A, '2001005940', 'Dầu ăn 1L', 48, '2027-09-10', old),
    rec(2, A, '2001005940', 'Dầu ăn 1L', 4, '2027-06-26', old),
    rec(3, A, '2001005940', 'Dầu ăn 1L', 26, '2027-08-01', old),
    rec(4, A, 'CHUABAN', 'Bánh quy 200g', 12, '2027-03-01', old),
    rec(5, A, 'HOMNAY', 'Sữa tươi 1L', 10, '2027-01-05', old),
    rec(6, A, 'HOMNAY', 'Sữa tươi 1L', 3, '2027-02-20', now),
    rec(7, A, 'VUOT', 'Mì gói', 5, '2027-01-01', old),
    rec(8, A, 'VUOT', 'Mì gói', 5, '2027-02-01', old),
    rec(9, A, 'HETHANG', 'Nước suối', 0, '', old),
    rec(10, A, 'TUDONG', 'Trà xanh', 0, '2027-01-01', now, { soldOutQty: 4, soldOutAt: now }),
    rec(11, A, 'TUDONG', 'Trà xanh', 26, '2027-02-01', old),
    rec(12, A, 'CAN', 'Cam sành (kg)', 0.1, '2027-01-01', old),
    rec(13, A, 'CAN', 'Cam sành (kg)', 5, '2027-02-01', old),
    rec(14, A, 'TRAHANG', 'Bột giặt', 9, '', old),
    rec(20, B, '2001005940', 'Dầu ăn 1L', 30, '2027-06-26', old),
    rec(21, B, 'CHUABAN', 'Bánh quy 200g', 8, '', old),
    rec(40, A, '', 'Kem cây', 9, '', now, { maVach: '777' }), rec(41, A, 'KEM', 'Kem cây', 6, '', old, { maVach: '777' }),
    // Trùng mã vạch nhưng khác mã hàng: mỗi mã giữ đúng số của mình.
    rec(30, A, 'V1', 'Kẹo A', 5, '', old, { maVach: '893' }), rec(31, A, 'V2', 'Kẹo B', 5, '', old, { maVach: '893' })
  ];
  state.__mockSalesQuantityByDept = {
    [A]: { '2001005940': 6, HOMNAY: 5, VUOT: 13, HETHANG: 2, TUDONG: 5, CAN: 0.3, TRAHANG: -1, V1: 2, V2: 3, KEM: 7 },
    [B]: { '2001005940': 7 }
  };
  state.__mockSalesQuantityRangeByDept = { [A]: { '2001005940': 40, CHUABAN: 3 }, [B]: {} };
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  await page.setViewportSize({ width: Number(process.env.SHOT_WIDTH) || 1400, height: 900 });
  const run = createRunner();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e && e.stack || e)));
  const shot = async (name) => { if (process.env.SHOT_DIR) await page.locator('#vanHanhShelfReportWrap').screenshot({ path: path.join(process.env.SHOT_DIR, name) }); };
  // {sieuthi|ma|sl: [bán hôm nay, tổng bán]}
  const rows = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#shelfReportBody tr')].filter(tr => tr.children.length > 5).map(tr => {
    const c = [...tr.children].map(td => td.textContent.trim());
    return [`${c[0].includes('Đồ Sơn') ? 'B' : 'A'}|${c[1]}|${c[4]}`, [c[5], c[6]]];
  })));

  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); switchTab('vanHanh'); }, USER);
    await page.click('[data-op="setVanHanhSubTab"][data-tab="SHELF"]');
    await page.evaluate(() => { getListPageState('shelfReport').pageSize = 50; });
    await page.click('#btnVhShelfSubReport');
    await page.waitForFunction(() => /cập nhật lúc/.test(document.getElementById('shelfSalesStatus').textContent));
    await page.waitForTimeout(200);
    await shot('1-bao-cao.png');

    await run.run('Trừ hết dòng hết hạn sớm nhất rồi mới sang dòng kế tiếp, không lặp tổng', async () => {
      const r = await rows();
      assertEqual(r['A|2001005940|4'][0], '4', 'dòng SL 4 trừ hết');
      assertEqual(r['A|2001005940|26'][0], '2', 'phần dư sang dòng kế');
      assertEqual(r['A|2001005940|48'][0], '0', 'chưa tới lượt');
      assertEqual(r['B|2001005940|30'][0], '7', 'siêu thị khác tính riêng');
    });
    await run.run('Dòng ghi nhận hôm nay được trừ trước', async () => {
      const r = await rows();
      assertEqual(r['A|HOMNAY|3'][0] + '/' + r['A|HOMNAY|10'][0], '3/2', 'hôm nay trước');
    });
    await run.run('Dòng vừa bán hết hôm nay giữ phần của nó, không trừ lại vào dòng sau', async () => {
      const r = await rows();
      assertEqual(r['A|TUDONG|0'][0] + '/' + r['A|TUDONG|26'][0], '4/1', 'không trừ lặp');
    });
    await run.run('Tổng các dòng luôn bằng tổng bán (vượt số trên kệ, hết hàng, hàng cân, trả hàng, trùng mã vạch)', async () => {
      const r = await rows();
      const total = {};
      Object.entries(r).forEach(([k, v]) => { const [d, m] = k.split('|'); if (m !== 'VUOT') total[`${d}|${m}`] = Math.round(((total[`${d}|${m}`] || 0) + Number(v[0])) * 1000) / 1000; });
      const vuot = await page.evaluate(() => [...document.querySelectorAll('#shelfReportBody tr')].filter(t => t.children[1].textContent.trim() === 'VUOT').map(t => t.children[5].textContent.trim()).sort().join('+'));
      assertEqual(vuot, '5+8', 'phần vượt dồn vào dòng cuối');
      assertEqual(JSON.stringify([total['A|2001005940'], total['A|HETHANG'], total['A|TUDONG'], total['A|CAN'], total['A|TRAHANG'], total['A|V1'], total['A|V2']]), JSON.stringify([6, 2, 5, 0.3, -1, 2, 3]), 'tổng từng mã');
      assertEqual(r['A|CAN|5'][0], '0.2', 'không ra số lẻ dài');
    });
    await run.run('Excel ra đúng số của từng dòng như trên màn hình', async () => {
      state.__xlsxExports = [];
      await page.click('[data-op="exportShelfReportExcel"]');
      await page.waitForTimeout(200);
      const x = state.__xlsxExports[0].rows.filter(r => r.maHang === '2001005940' && r.dept === A);
      assertEqual(x.map(r => `${r.quantity}:${r.salesQtyToday}`).sort().join(' '), '26:2 48:0 4:4', 'Excel');
    });
    await run.run('"Chỉ hiện mã có bán" ẩn mã chưa bán, giữ đủ các dòng của mã có bán; Xoá Bộ Lọc bỏ tick', async () => {
      await page.click('#srpSoldOnly');
      let r = await rows();
      assert(!r['A|CHUABAN|12'] && !r['B|CHUABAN|8'], 'mã chưa bán phải ẩn');
      assert(r['A|2001005940|48'], 'dòng chưa tới lượt của mã có bán vẫn hiện');
      assertEqual(r['A||9'] && r['A||9'][0], '7', 'dòng không mã hàng đang giữ số bán phải còn');
      await shot('2-chi-hien-ma-co-ban.png');
      await page.click('#btnToggleShelfReportFilter');
      await page.click('[data-op="clearShelfReportFilters"]');
      r = await rows();
      assert(r['A|CHUABAN|12'], 'hiện lại đủ');
      assertEqual(await page.isChecked('#srpSoldOnly'), false, 'bỏ tick');
      await page.click('#btnToggleShelfReportFilter');
    });
    await run.run('Khoảng ngày: Tổng Bán cũng chia theo dòng; Làm Mới giữ khoảng ngày và lấy số mới', async () => {
      await page.click('#btnToggleShelfSalesQtyRange');
      await page.click('[data-op="setShelfSalesQtyRangePreset"][data-arg0="7"]');
      await page.click('[data-op="loadShelfSalesQtyRange"]');
      await page.waitForFunction(() => /Đang xem Tổng Bán/.test(document.getElementById('shelfSalesQtyRangeStatus').textContent));
      let r = await rows();
      assertEqual([4, 26, 48].map(q => r[`A|2001005940|${q}`].join('/')).join(' '), '4/4 2/26 0/10', 'chia theo dòng');
      state.__mockSalesQuantityByDept[A]['2001005940'] = 9;
      state.__mockSalesQuantityRangeByDept[A]['2001005940'] = 43;
      await page.fill('#srpSalesQtyDateFrom', '2026-12-01'); // đang gõ dở, chưa bấm xem
      await page.click('#shelfReportRefreshBtn');
      await page.waitForTimeout(700);
      assertEqual(await page.inputValue('#srpSalesQtyDateFrom'), '2026-12-01', 'không ghi đè ngày đang gõ');
      r = await rows();
      assertEqual([4, 26, 48].map(q => r[`A|2001005940|${q}`].join('/')).join(' '), '4/4 5/26 0/13', 'sau Làm Mới');
      assert(/Cập nhật lúc/.test(await page.textContent('#shelfReportLastUpdated')), 'có giờ cập nhật');
      assert(/7 ngày/.test(await page.textContent('#shelfSalesQtyRangeStatus')), 'giữ khoảng ngày');
      assertEqual(await page.isEnabled('#shelfReportRefreshBtn'), true, 'nút bấm lại được');
    });
    await run.run('Tự cập nhật khi đang mở; mất mạng thoáng qua không xoá số; rời tab thì không gọi', async () => {
      state.__mockSalesQuantityByDept[A]['2001005940'] = 10;
      await page.evaluate(() => shelfSalesAutoRefreshTick());
      assertEqual((await rows())['A|2001005940|26'][0], '6', 'số mới tự hiện');
      const kept = await page.evaluate(async () => {
        const f = window.fetch; window.fetch = () => Promise.reject(new TypeError('offline'));
        await shelfSalesAutoRefreshTick(); window.fetch = f;
        return !!shelfReportSalesQuantityCache;
      });
      assertEqual(kept, true, 'giữ số cũ');
      const recon = await page.evaluate(async () => {
        setVanHanhShelfSubTab('RECON'); await new Promise(r => setTimeout(r, 300));
        shelfSalesQuantityCache = { byMaHang: { KEM: 7 }, dept: getEffectiveShelfDept(), day: toShelfIsoDateOnly(new Date()) };
        const f = window.fetch; window.fetch = () => Promise.resolve(new Response('{}', { status: 500 }));
        await shelfSalesAutoRefreshTick(); const kept = !!shelfSalesQuantityCache;
        if (shelfSalesQuantityCache) shelfSalesQuantityCache.dept = 'Siêu thị khác';
        await shelfSalesAutoRefreshTick(); window.fetch = f;
        return kept && !shelfSalesQuantityCache;
      });
      assertEqual(recon, true, 'Đối Chiếu giữ số cũ của đúng siêu thị khi máy chủ lỗi, không giữ số siêu thị khác');
      const loads = await page.evaluate(async () => {
        setVanHanhShelfSubTab('REPORT'); await new Promise(r => setTimeout(r, 300));
        const orig = loadShelfReportTab; let n = 0; loadShelfReportTab = () => { n++; };
        const p = refreshShelfReportTab(); setVanHanhShelfSubTab('LOCATIONS'); await p; loadShelfReportTab = orig; return n;
      });
      assertEqual(loads, 0, 'Làm Mới xong khi đã sang tab khác thì không tải Báo Cáo');
      const calls = await page.evaluate(async () => {
        setVanHanhShelfSubTab('LOCATIONS'); switchTab('dashboard');
        const f = window.fetch; let n = 0; window.fetch = (...a) => { if (/sales-quantity/.test(String(a[0]))) n++; return f(...a); };
        activeVanHanhShelfSubTab = 'REPORT'; await shelfSalesAutoRefreshTick(); window.fetch = f; return n;
      });
      assertEqual(calls, 0, 'không gọi khi màn hình đang ẩn');
    });
    assertEqual(errors.join('\n'), '', 'không có lỗi JS');
  } finally {
    await browser.close(); server.close();
  }
  const { failed } = run.summary() || {};
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
