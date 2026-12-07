// server/tests/test-vpp-catalog-missing-price-warning.js
//
// Regression (12/2026, theo bug thật "Biển tên cài mặt cười" mất giá sau khi sửa kỳ + thêm mặt hàng
// mới — xem chú thích "BUG THẬT" ở detectColumnMap(), lib/vppCatalog.js). Bản thân cột đọc nhầm đã sửa
// ở lib/vppCatalog.js (xem test-vpp-catalog-dual-price-column.js), nhưng người dùng còn yêu cầu THÊM 1
// lớp phòng vệ phía UI: "Bạn cho tạo cái file mẫu để có gì không bị sai. Bắt buộc phải tải file mẫu về
// làm đúng theo mẫu" -> chọn phương án "Cảnh báo rõ trước khi lưu" (không chặn cứng cấu trúc cột, giữ
// nguyên khả năng tự nhận diện linh hoạt cho các phòng ban đang dùng file khác mẫu nhưng vẫn đọc đúng).
//
// Kiểm tra public/js/module-vpp.js (CHẠY TRONG TRÌNH DUYỆT THẬT qua testHarness.js, không chỉ gọi hàm
// logic tách rời — đúng yêu cầu CLAUDE.md "thao tác thực tế"):
//   1) renderVppCatalogMissingPriceWarning() hiện ĐÚNG cảnh báo (số lượng + tên) khi có mặt hàng
//      price=null/undefined sau khi đọc file, và ẨN khi mọi mặt hàng đều có giá.
//   2) saveVppPeriod() CHẶN lưu bằng 1 hộp thoại confirm() khi còn mặt hàng thiếu giá — Hủy (confirm trả
//      false) thì KHÔNG tạo kỳ; Đồng Ý (confirm trả true) thì tạo kỳ như thường, dữ liệu thiếu giá vẫn
//      được lưu (price null, không throw — khớp hành vi calcItemsTotal() coi price=null là 0đ).
//   3) Khi KHÔNG có mặt hàng thiếu giá, saveVppPeriod() lưu luôn, KHÔNG hiện hộp thoại confirm() nào (để
//      không làm phiền luồng tạo kỳ bình thường, vốn chiếm đa số).
//
// Chạy: node server/tests/test-vpp-catalog-missing-price-warning.js
'use strict';
const { startStaticServer, createMockState, launchPage } = require('./testHarness');

const PORT = 8997;
const MANAGER = { username: 'qlvpp', name: 'Quản Lý VPP', dept: 'Phòng Hành Chính', perms: { vppManage: true }, active: true, totpEnabled: true };

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log((pass ? 'PASS' : 'FAIL') + ': ' + name + (pass ? '' : '\n      ' + (detail || '')));
}

const ITEMS_WITH_MISSING_PRICE = [
  { code: '3002297025', name: 'Bàn di chuột', unit: 'Chiếc', origin: 'TQ', spec: '', price: 30000, note: '' },
  { code: '3002272047', name: 'Biển tên cài mặt cười', unit: 'cái', origin: '', spec: '', price: null, note: '' },
  { code: '3002280000', name: 'Kẹp giấy', unit: 'Hộp', origin: '', spec: '', price: null, note: '' }
];
const ITEMS_ALL_PRICED = [
  { code: '3002297025', name: 'Bàn di chuột', unit: 'Chiếc', origin: 'TQ', spec: '', price: 30000, note: '' },
  { code: '3002278480', name: 'Túi Zíp số 3', unit: 'Tệp', origin: 'Việt Nam', spec: '', price: 15000, note: '' }
];

async function openFormAndSetCatalog(page, items) {
  await page.evaluate((its) => {
    switchTab('vpp'); setVppSubTab('PERIODS'); openVppNewPeriodForm();
    document.getElementById('vppNewPeriodName').value = 'Đăng Ký VPP Test Cảnh Báo Giá';
    vppPendingCatalog = { items: its, fileUrl: '/uploads/vpp/test-catalog.xlsx', fileName: 'test-catalog.xlsx' };
    renderVppCatalogMissingPriceWarning(its);
  }, items);
}

async function main() {
  const state = createMockState({ depts: ['Phòng Hành Chính'], users: [MANAGER], vppPeriods: [] });
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); }, MANAGER);

    // ===== 1) Cảnh báo hiện/ẩn đúng theo danh sách mặt hàng thiếu giá =====
    await openFormAndSetCatalog(page, ITEMS_WITH_MISSING_PRICE);
    const warnWithMissing = await page.evaluate(() => {
      const el = document.getElementById('vppCatalogMissingPriceWarning');
      return { hidden: el.classList.contains('hidden'), text: el.innerText };
    });
    record('Có 2 mặt hàng thiếu giá: cảnh báo HIỆN RA, đúng số lượng', !warnWithMissing.hidden && warnWithMissing.text.includes('2 mặt hàng'), JSON.stringify(warnWithMissing));
    record('Cảnh báo liệt kê ĐÚNG tên mặt hàng thiếu giá ("Biển tên cài mặt cười", "Kẹp giấy")',
      warnWithMissing.text.includes('Biển tên cài mặt cười') && warnWithMissing.text.includes('Kẹp giấy'), warnWithMissing.text);
    record('Cảnh báo KHÔNG liệt kê mặt hàng ĐÃ có giá ("Bàn di chuột")', !warnWithMissing.text.includes('Bàn di chuột'), warnWithMissing.text);

    await openFormAndSetCatalog(page, ITEMS_ALL_PRICED);
    const warnAllPriced = await page.evaluate(() => document.getElementById('vppCatalogMissingPriceWarning').classList.contains('hidden'));
    record('Mọi mặt hàng đều có giá: cảnh báo ẨN', warnAllPriced === true);

    // ===== 2) saveVppPeriod() chặn lưu bằng confirm() khi còn thiếu giá — Hủy -> KHÔNG tạo kỳ =====
    await openFormAndSetCatalog(page, ITEMS_WITH_MISSING_PRICE);
    const cancelResult = await page.evaluate(async () => {
      window.__resetCapture();
      window.__confirmAnswers = [false];
      await saveVppPeriod();
      return { confirms: window.__confirms.slice(), alerts: window.__alerts.slice(), periodCount: DB.vppPeriods.length };
    });
    record('Thiếu giá + Hủy xác nhận: CÓ hiện confirm() nhắc rõ số mặt hàng thiếu giá',
      cancelResult.confirms.length === 1 && cancelResult.confirms[0].includes('2 mặt hàng') && cancelResult.confirms[0].includes('KHÔNG đọc được giá'),
      JSON.stringify(cancelResult));
    record('Thiếu giá + Hủy xác nhận: KHÔNG tạo kỳ đăng ký (vẫn 0 kỳ), KHÔNG có alert thành công',
      cancelResult.periodCount === 0 && !cancelResult.alerts.some(a => a.includes('Đã tạo kỳ đăng ký mới')),
      JSON.stringify(cancelResult));

    // Form vẫn còn vppPendingCatalog sau khi Hủy (saveVppPeriod() return sớm, không reset form) — mở lại
    // ĐÚNG dữ liệu cũ rồi set lại tên (phòng trường hợp openVppNewPeriodForm() ở trên đã làm trắng tên).
    await openFormAndSetCatalog(page, ITEMS_WITH_MISSING_PRICE);

    // ===== 3) saveVppPeriod() chặn lưu bằng confirm() khi còn thiếu giá — Đồng Ý -> VẪN tạo kỳ, giá vẫn null =====
    const confirmResult = await page.evaluate(async () => {
      window.__resetCapture();
      window.__confirmAnswers = [true];
      await saveVppPeriod();
      return {
        confirms: window.__confirms.slice(), alerts: window.__alerts.slice(), periodCount: DB.vppPeriods.length,
        savedItems: DB.vppPeriods[0] ? DB.vppPeriods[0].catalogItems : null
      };
    });
    record('Thiếu giá + Đồng Ý xác nhận: tạo kỳ THÀNH CÔNG (1 kỳ), có alert "Đã tạo kỳ đăng ký mới"',
      confirmResult.periodCount === 1 && confirmResult.alerts.some(a => a.includes('Đã tạo kỳ đăng ký mới')), JSON.stringify(confirmResult));
    record('Kỳ đã tạo vẫn lưu ĐÚNG mặt hàng thiếu giá với price=null (không bị throw/ép giá khác 0 ngầm)',
      confirmResult.savedItems && confirmResult.savedItems.find(it => it.name === 'Biển tên cài mặt cười')?.price === null,
      JSON.stringify(confirmResult.savedItems));

    // Lưu thành công -> resetVppNewPeriodForm() phải dọn sạch cảnh báo của lượt trước, không để sót lại
    // cho form trắng của lượt tạo kỳ TIẾP THEO (dễ gây hoang mang "sao chưa tải file đã thấy cảnh báo").
    const warningAfterReset = await page.evaluate(() => document.getElementById('vppCatalogMissingPriceWarning').classList.contains('hidden'));
    record('Sau khi lưu thành công, resetVppNewPeriodForm() dọn sạch cảnh báo thiếu giá của lượt trước', warningAfterReset === true);

    // ===== 4) KHÔNG có mặt hàng thiếu giá: lưu luôn, KHÔNG hiện confirm() nào =====
    await openFormAndSetCatalog(page, ITEMS_ALL_PRICED);
    const noMissingResult = await page.evaluate(async () => {
      window.__resetCapture();
      await saveVppPeriod();
      return { confirms: window.__confirms.slice(), alerts: window.__alerts.slice(), periodCount: DB.vppPeriods.length };
    });
    record('Không mặt hàng nào thiếu giá: saveVppPeriod() KHÔNG gọi confirm() nào, lưu thành công luôn (2 kỳ)',
      noMissingResult.confirms.length === 0 && noMissingResult.periodCount === 2 && noMissingResult.alerts.some(a => a.includes('Đã tạo kỳ đăng ký mới')),
      JSON.stringify(noMissingResult));

    finish();
  } finally {
    await browser.close();
    server.close();
  }
}

function finish() {
  const total = results.length;
  const passed = results.filter(r => r.pass).length;
  console.log('');
  console.log(`${passed}/${total} scenarios passed.`);
  if (passed !== total) process.exitCode = 1;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
