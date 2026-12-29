// v33.42 — màn hình: tồn kho lúc chốt ở Báo Cáo Kiểm Kê; nghiệm thu, hồ sơ huỷ, giá trị hợp đồng ở Vận Hành.
'use strict';
const path = require('path');
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual, assertIncludes } = require('./testHarness');
const DEPT = 'Siêu thị Mẫu';
const ADMIN = { username: 'quanly', name: 'Quản Lý Mẫu', dept: DEPT, perms: { admin: true }, active: true, totpEnabled: true };
const wi = (id, sourceId, title, status, extra = {}) => ({ id, title, sourceType: 'OPERATION_STORE_OPENING', sourceId, parentWorkItemId: null, status, deadline: '2026-12-30', startDate: '2026-12-01', assignedTo: ['nhanvien'], assignedToName: ['Nhân Viên Mẫu'], acceptorUsername: null, acceptorName: null, history: [], ...extra });
const rec = (id, storeName, extra = {}) => ({ id, code: `MM-${id}`, storeName, dept: DEPT, creator: 'quanly', estimateStatus: 'APPROVED', ...extra });
async function main() {
  const session = { id: 1, dept: DEPT, loaiKy: 'THONG_KE', tenKy: 'Kiểm kê tháng 12', trangThai: 'DA_CHOT', closedAt: '2026-12-20T10:00:00.000Z' };
  const state = createMockState({
    depts: [DEPT], stores: [DEPT], users: [ADMIN, { username: 'nhanvien', name: 'Nhân Viên Mẫu', dept: DEPT, perms: {}, active: true }],
    stocktakeSessions: [session],
    operationStoreOpenings: [rec(10, 'Cửa hàng A'), rec(11, 'Cửa hàng B (đã huỷ)', { status: 'CANCELLED' }), rec(12, 'Cửa hàng C (đã đóng)', { useConfirmStatus: 'CONFIRMED' })],
    operationWorkItems: [
      wi(101, 10, 'Lắp kệ (nhân viên làm)', 'DANG_NGHIEM_THU'),
      wi(102, 10, 'Lắp điện (chính tôi làm)', 'DANG_NGHIEM_THU', { assignedTo: ['quanly'], assignedToName: ['Quản Lý Mẫu'], acceptorUsername: 'quanly', acceptorName: 'Quản Lý Mẫu' }),
      wi(103, 10, 'Sơn tường', 'DA_NGHIEM_THU', { contractValue: 5000000 }),
      wi(111, 11, 'Việc của hồ sơ huỷ', 'DANG_NGHIEM_THU'), wi(121, 12, 'Việc của hồ sơ đóng', 'DA_NGHIEM_THU', { contractValue: 1000000 })
    ]
  });
  const PORT = 9342, server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const cdp = await page.context().newCDPSession(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  const shot = async (n) => process.env.SHOT_DIR && page.screenshot({ path: path.join(process.env.SHOT_DIR, `${n}.png`) });
  let dialogs = [], promptText = '';
  await page.exposeFunction('__dlg', (m) => { dialogs.push(m); });
  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); }, ADMIN);
    await page.evaluate(() => { window.alert = (m) => window.__dlg(m); });

    await run.run('Báo cáo kỳ đã chốt nói rõ tồn kho lúc chốt; kỳ cũ có cảnh báo; kỳ mở không hiện', async () => {
      await page.evaluate(() => switchTab('kiemKe'));
      await page.waitForTimeout(200);
      await page.click('#btnKkSubReport');
      await page.waitForTimeout(300);
      const show = (basis) => page.evaluate((stockBasis) => {
        kkReportData = { session: { id: 1, tenKy: 'Kiểm kê tháng 12', loaiKy: 'THONG_KE', trangThai: 'DA_CHOT' }, compares: [], systemConfigured: true, stockBasis, totalSystemSkuCount: 2, countedSkuCount: 2,
          valueReport: { tongGiaTri: 136000, soMaThieuGia: 0 },
          rows: [{ maHang: 'SP001', tenHang: 'Cà phê', systemQty: 50, kiemDemQty: 48, kiemSoatQty: null, finalQty: 48, giaThuong: 10000, chenhLechQty: -2, giaTri: -20000 },
            { maHang: 'SP002', tenHang: 'Mì tôm', systemQty: 30, kiemDemQty: 120, kiemSoatQty: 108, finalQty: 108, giaThuong: 2000, chenhLechQty: 78, giaTri: 156000 }] };
        ['kkReportBody'].forEach(id => document.getElementById(id).classList.remove('hidden'));
        renderKkReportBody();
        const el = document.getElementById('kkReportStockBasis');
        return { text: el.textContent, visible: el.offsetParent !== null };
      }, basis);
      let r = await show({ mode: 'CLOSING', at: '2026-12-20T10:00:00.000Z', stockAt: '2026-12-20T09:45:00.000Z' });
      assert(r.visible); assertIncludes(r.text, 'lúc chốt kỳ'); assertIncludes(r.text, '20/12/2026');
      await shot('1-kiem-ke-ton-luc-chot');
      r = await show({ mode: 'CLOSED_LIVE' });
      assert(r.visible); assertIncludes(r.text, 'tồn kho hiện tại');
      await shot('2-kiem-ke-ky-cu');
      assertEqual((await show({ mode: 'LIVE' })).visible, false);
    });

    const openRec = async (id, mode) => {
      await page.evaluate(async ([i, m]) => { await switchTab('vanHanh'); setVanHanhSubTab('STORE'); openOperationWorkItemModal('operationStoreOpenings', i, m); }, [id, mode]);
      await page.waitForTimeout(250);
      return page.evaluate(() => [...document.querySelectorAll('#operationWorkItemModal tr')].map(tr => ({ text: tr.innerText, ops: [...tr.querySelectorAll('[data-op]')].map(b => b.dataset.op) })));
    };
    const row = (rows, t) => { const r = rows.find(x => x.text.includes(t)); assert(r, `không thấy dòng ${t}: ${JSON.stringify(rows).slice(0, 300)}`); return r; };

    await run.run('Người làm không có nút nghiệm thu việc của mình, việc người khác vẫn có', async () => {
      const rows = await openRec(10, 'ACCEPTANCE');
      assert(row(rows, 'Lắp kệ').ops.includes('openOperationAcceptanceActionModal'));
      const mine = row(rows, 'Lắp điện');
      assertEqual(mine.ops.includes('openOperationAcceptanceActionModal'), false);
      assertIncludes(mine.text, 'cần người khác nghiệm thu');
      await shot('3-nghiem-thu');
    });
    await run.run('Máy chủ chặn người làm tự nghiệm thu', async () => {
      const r = await page.evaluate(() => callRecordAction('operationWorkItems', 102, 'accept', { action: 'ACCEPT', reason: 'Đạt' }).then(() => 'ok', e => e.message));
      assertIncludes(r, 'không tự nghiệm thu');
    });
    await run.run('Sửa giá trị hợp đồng sau nghiệm thu: hỏi lý do, lưu vào lịch sử', async () => {
      await openRec(10, 'EXECUTION');
      await page.evaluate(() => { window.prompt = () => ''; openOperationWorkItemContractModal(103); });
      await page.waitForTimeout(150); await shot('4-gia-tri-hop-dong');
      await page.evaluate(async () => { owiContractors.forEach(c => { c.value = 5200000; c.name = c.name || 'Nhà thầu Mẫu'; }); await submitOperationWorkItemContract(); });
      assertEqual(await page.evaluate(() => DB.operationWorkItems.find(w => w.id === 103).contractValue), 5000000, 'không ghi lý do thì không lưu');
      await page.evaluate(async () => { window.prompt = () => 'Quyết toán cuối'; await submitOperationWorkItemContract(); });
      const h = await page.evaluate(() => DB.operationWorkItems.find(w => w.id === 103).history.at(-1));
      assertIncludes(h?.note || JSON.stringify(dialogs), '5.000.000 VNĐ → 5.200.000 VNĐ. Lý do: Quyết toán cuối');
      await page.evaluate(() => openOperationWorkItemHistoryModal(103)); await page.waitForTimeout(150); await shot('5-lich-su');
      await page.evaluate(() => document.querySelectorAll('#operationWorkItemHistoryModal').forEach(m => m.classList.add('hidden')));
    });
    await run.run('Hồ sơ đã huỷ chỉ xem; hồ sơ đã đóng vẫn mở được hợp đồng, chỉ xem', async () => {
      assertEqual(row(await openRec(11, 'ACCEPTANCE'), 'hồ sơ huỷ').ops.includes('openOperationAcceptanceActionModal'), false);
      const r = await page.evaluate(() => callRecordAction('operationWorkItems', 111, 'accept', { action: 'ACCEPT', reason: 'Đạt' }).then(() => 'ok', e => e.message));
      assertIncludes(r, 'đã hủy');
      assert(row(await openRec(12, 'EXECUTION'), 'hồ sơ đóng').ops.includes('openOperationWorkItemContractModal'));
      const v = await page.evaluate(() => { openOperationWorkItemContractModal(121); const m = document.getElementById('operationWorkItemContractModal'); const vis = q => { const e = m.querySelector(q); return !!e && e.offsetParent !== null; }; return { save: vis('[data-op="submitOperationWorkItemContract"]'), upload: vis('label.cursor-pointer'), note: vis('#owiContractReadOnlyNote'), disabled: m.querySelector('.money-input').disabled }; });
      assertEqual(JSON.stringify(v), JSON.stringify({ save: false, upload: false, note: true, disabled: true }));
      await shot('6-hop-dong-chi-xem');
      const e = await page.evaluate(() => { openOperationWorkItemContractModal(103); const m = document.getElementById('operationWorkItemContractModal'); return m.querySelector('[data-op="submitOperationWorkItemContract"]').offsetParent !== null && !m.querySelector('.money-input').disabled; });
      assert(e, 'mở lại hồ sơ đang chạy thì sửa được');
    });
    await run.run('Không lỗi JS', async () => assertEqual(errors.join('|'), ''));
  } finally { await browser.close(); await server.close(); }
  process.exitCode = run.summary ? (run.summary() ? 1 : 0) : 0;
}
main().catch(e => { console.error('FATAL', e); process.exit(1); });
