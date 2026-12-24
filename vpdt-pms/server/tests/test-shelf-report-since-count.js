// tests/test-shelf-report-since-count.js — v32.93: "📑 Báo Cáo" + "📷 Ghi Nhận": Còn Lại trừ từ lúc đếm, cột Bán 7/30 ngày,
// lọc "⚠️ Cần đếm lại", Excel. SHOT_DIR/SHOT_WIDTH (tuỳ chọn): chụp ảnh demo.
'use strict';
const path = require('path');
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
(async () => {
  const PORT = 8967, A = 'Siêu thị Sài Đồng', B = 'Siêu thị Đồ Sơn';
  const USER = { username: 'ql', name: 'Quản Lý Vùng', dept: A, perms: { vanHanhShelfTab: true, shelfRecordCreate: true, shelfReportView: { all: true, depts: [] } }, active: true, totpEnabled: true };
  const p2 = (n) => String(n).padStart(2, '0');
  const vn = (n) => { const d = new Date(Date.now() - n * 86400000); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())} ${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`; };
  const rec = (id, dept, maHang, productName, quantity, ago, extra) => ({ id, dept, maHang, maVach: '', productName, quantity, expiryDate: '2027-0' + (id % 9 + 1) + '-15', note: '', shelfLocationId: 1, shelfLocationCode: 'KE01', shelfLocationName: 'Kệ khô', creator: 'nv', creatorName: 'Nguyễn Thị Hàng', createdAt: vn(ago), lastScannedAt: vn(ago), ...extra });
  const state = createMockState({ depts: [], stores: [A, B], users: [USER] });
  state.shelfRecords = [
    rec(1, A, 'NUOCMAM', 'Nước mắm 500ml', 15, 0), rec(2, A, 'DAUAN', 'Dầu ăn 1L', 30, 12), rec(3, A, 'MIGOI', 'Mì gói', 20, 8),
    rec(4, A, 'BOTGIAT', 'Bột giặt 3kg', 9, 45), rec(5, A, 'TRAXANH', 'Trà xanh', 12, 6), rec(6, A, 'SUA', 'Sữa tươi 1L', 6, 5),
    rec(7, B, 'DAUAN', 'Dầu ăn 1L', 40, 3)
  ];
  state.shelfLocations = [{ id: 1, dept: A, code: 'KE01', name: 'Kệ khô', active: true }];
  state.__mockSalesQuantityByDept = { [A]: { NUOCMAM: 2, DAUAN: 3, SUA: 6 }, [B]: { DAUAN: 1 } };
  state.__mockSalesQuantityByMaHang = state.__mockSalesQuantityByDept[A];
  state.__mockSystemInventoryByDept = { [A]: [['NUOCMAM', 40], ['DAUAN', 25], ['MIGOI', 60], ['BOTGIAT', 9], ['TRAXANH', 0], ['SUA', 3]].map(([maHang, soLuongTon]) => ({ maHang, tenHang: maHang, soLuongTon })), [B]: [{ maHang: 'DAUAN', soLuongTon: 100 }] };
  const prior = (id, q) => ({ [id]: { q, at: state.shelfRecords.find(r => r.id === id).lastScannedAt } });
  state.__mockSalesHistory = { ready: true, have6: 6, have29: 29, byDept: {
    [A]: { prior: { ...prior(2, 18), ...prior(3, 20), ...prior(5, 12), 6: { q: 4, at: '08:00:00 01/01/2020' } }, s6: { NUOCMAM: 10, DAUAN: 9, MIGOI: 16, TRAXANH: 12 }, s29: { NUOCMAM: 38, DAUAN: 41, MIGOI: 70, TRAXANH: 25 } },
    [B]: { prior: prior(7, 5), s6: { DAUAN: 8 }, s29: { DAUAN: 30 } } } };
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  await page.setViewportSize({ width: Number(process.env.SHOT_WIDTH) || 1600, height: 900 });
  const run = createRunner(), errors = [];
  page.on('pageerror', e => errors.push(String(e && e.stack || e)));
  const shot = async (sel, name) => { if (process.env.SHOT_DIR) await page.locator(sel).screenshot({ path: path.join(process.env.SHOT_DIR, name) }); };
  // {siêu thị|mã: [bán 7, bán 30, từ lúc đếm, còn lại, trạng thái]}
  const rows = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#shelfReportBody tr')].filter(tr => tr.children.length > 5).map(tr => {
    const c = [...tr.children].map(td => td.textContent.trim());
    return [`${c[0].includes('Đồ Sơn') ? 'B' : 'A'}|${c[1]}`, [c[8], c[9], c[10], c[11], c[12].replace(/^\S+ /, '')].join('/')];
  })));
  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); switchTab('vanHanh'); }, USER);
    await page.click('[data-op="setVanHanhSubTab"][data-tab="SHELF"]');
    await page.click('#btnVhShelfSubReport');
    await page.waitForFunction(() => shelfReportHistoryCache && shelfReportSystemInventoryCache && shelfReportSalesQuantityCache);
    await page.waitForTimeout(200);
    await shot('#vanHanhShelfReportWrap', '1-bao-cao.png');
    await run.run('Bán 7/30 ngày gồm hôm nay; Còn Lại = đã đếm − bán từ lúc đếm; Cần đếm lại đúng điều kiện', async () => {
      const r = await rows();
      assertEqual(r['A|NUOCMAM'], '12/40/2/13/Đang theo dõi', 'đếm sáng nay: chỉ trừ hôm nay dù 30 ngày bán 40');
      assertEqual(r['A|DAUAN'], '12/44/21/9/Đang theo dõi', '18 ngày trước + 3 hôm nay');
      assertEqual(r['A|MIGOI'], '16/70/20/0/Cần đếm lại', 'hết theo ước tính, tồn kho còn 60');
      assertEqual(r['A|BOTGIAT'], '0/0/0/9/Cần đếm lại', 'đếm quá 30 ngày');
      assertEqual(r['A|TRAXANH'], '12/25/12/0/Đang theo dõi', 'tồn kho cũng 0: chờ hệ thống tự đánh dấu hết');
      assertEqual(r['A|SUA'], '6/6/6/0/Cần đếm lại', 'số trừ của lần đếm cũ bị bỏ qua');
      assertEqual(r['B|DAUAN'], '9/31/6/34/Đang theo dõi', 'siêu thị khác tính riêng');
    });
    await run.run('Lọc "Cần đếm lại"', async () => {
      await page.click('#btnToggleShelfReportFilter');
      await page.selectOption('#srpStatus', 'recount');
      assertEqual(Object.keys(await rows()).sort().join(), 'A|BOTGIAT,A|MIGOI,A|SUA', 'danh sách');
      await shot('#vanHanhShelfReportWrap', '2-can-dem-lai.png');
    });
    await run.run('Excel có đủ 4 cột mới, trạng thái khớp màn hình', async () => {
      const out = await page.evaluate(() => { let got; const old = downloadXlsxFromServer; downloadXlsxFromServer = (...a) => { got = a; }; try { exportShelfReportExcel(); } finally { downloadXlsxFromServer = old; } return { h: got[2].map(c => c.header), r: got[3].find(x => x.maHang === 'MIGOI') }; });
      ['Bán 7 Ngày', 'Bán 30 Ngày', 'Bán Từ Lúc Đếm', 'Còn Lại (ước tính)'].forEach(h => assert(out.h.includes(h), h));
      assertEqual([out.r.sold7, out.r.sold30, out.r.soldSinceCount, out.r.remaining, out.r.status].join('/'), '16/70/20/0/Cần đếm lại', 'dòng Mì gói');
    });
    await run.run('Chưa có số các ngày trước: báo rõ, Còn Lại chỉ trừ hôm nay', async () => {
      await page.evaluate(() => { clearShelfReportFilters(); shelfReportHistoryCache = null; renderShelfReportTable(); });
      assertEqual((await rows())['A|DAUAN'], '—/—/3/27/Đang theo dõi', 'Dầu ăn');
      assert((await page.textContent('#shelfReportHistoryNote')).includes('mới chỉ trừ số bán hôm nay'), 'ghi chú');
    });
    await run.run('📷 Ghi Nhận: Còn Lại trừ từ lúc đếm, có nhãn Cần đếm lại', async () => {
      await page.evaluate(() => setVanHanhShelfSubTab('RECORD'));
      await page.waitForFunction(() => shelfOwnHistoryCache && document.querySelector('#vhShelfRecordRecentBody tr td:nth-child(8)'), null, { timeout: 8000 });
      await page.waitForTimeout(300);
      const cells = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#vhShelfRecordRecentBody tr')].filter(t => t.children.length > 8).map(t => [t.children[3].textContent.trim(), t.children[7].textContent.replace(/\s+/g, ' ').trim()])));
      assertEqual(cells.DAUAN, '9', 'Dầu ăn'); assert(/^0.*Cần đếm lại/.test(cells.MIGOI), 'Mì gói: ' + cells.MIGOI);
    });
    await run.run('Không có lỗi JavaScript', async () => assertEqual(errors.join('\n'), '', 'lỗi'));
  } finally { await browser.close(); server.close(); }
  run.summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
