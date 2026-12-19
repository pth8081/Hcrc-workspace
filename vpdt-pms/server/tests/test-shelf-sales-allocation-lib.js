// tests/test-shelf-sales-allocation-lib.js — lib/shelfSalesAllocation.js (bản sao SERVER-SIDE, thuần
// logic của computeShelfSalesAllocationByRecordId(), public/js/module-vanhanh.js) — dùng cho
// jobs/shelfAutoSoldOut.js (tự động đánh dấu "Đã bán hết" khi ước tính Còn Lại <= 0, 12/2026).
//
// PARITY: dùng LẠI Y HỆT dữ liệu 3 kịch bản SKU999/SKU888/SKU777 của
// tests/test-shelf-sales-fefo-today-priority.js (test Playwright thật cho bản CLIENT) — xác nhận bản
// SERVER cho ra ĐÚNG CÙNG KẾT QUẢ SỐ, không lệch 1 đơn vị nào, để 2 bản không trôi dạt khác nhau theo
// thời gian (test nào đổi dữ liệu kịch bản PHẢI đổi ở CẢ 2 FILE).
'use strict';
const assert = require('assert');
const { computeShelfSalesAllocationByRecordId, isShelfRecordCreatedToday } = require('../lib/shelfSalesAllocation');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ✅ ${name}`); }
  catch (err) { failed++; console.error(`  ❌ ${name}\n     ${err.message}`); }
}

function main() {
  console.log('== lib/shelfSalesAllocation.js ==');
  const today = new Date().toISOString();
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const records = [
    // SKU999: Lô Quá Khứ (hết hạn SỚM hơn, FEFO-thuần sẽ ưu tiên) + Lô Hôm Nay (hết hạn MUỘN hơn).
    { id: 1, dept: 'Siêu thị Quận 1', maHang: 'SKU999', maVach: '', quantity: 10, expiryDate: '2026-12-20', createdAt: twoDaysAgo, lastScannedAt: twoDaysAgo },
    { id: 2, dept: 'Siêu thị Quận 1', maHang: 'SKU999', maVach: '', quantity: 5, expiryDate: '2027-06-10', createdAt: today, lastScannedAt: today },
    // SKU888: CHỈ có lô quá khứ.
    { id: 3, dept: 'Siêu thị Quận 1', maHang: 'SKU888', maVach: '', quantity: 20, expiryDate: '2026-12-25', createdAt: twoDaysAgo, lastScannedAt: twoDaysAgo },
    // SKU777: Lô Hôm Nay ĐỦ hấp thụ hết sold -> không tràn sang lô quá khứ.
    { id: 4, dept: 'Siêu thị Quận 1', maHang: 'SKU777', maVach: '', quantity: 15, expiryDate: '2026-12-22', createdAt: twoDaysAgo, lastScannedAt: twoDaysAgo },
    { id: 5, dept: 'Siêu thị Quận 1', maHang: 'SKU777', maVach: '', quantity: 10, expiryDate: '2027-06-10', createdAt: today, lastScannedAt: today },
    // SKU666 (MỚI, riêng cho test này — không có trong bản Playwright): Còn Lại ĐÚNG = 0 (sold khớp
    // CHÍNH XÁC tổng quantity) — biên quan trọng cho jobs/shelfAutoSoldOut.js (phải đánh dấu "Đã bán
    // hết" khi remainingToday === 0, KHÔNG chỉ khi < 0 — quantity không bao giờ âm nên < 0 không xảy ra
    // thật, nhưng <= 0 phải bắt đúng cả trường hợp === 0).
    { id: 6, dept: 'Siêu thị Quận 1', maHang: 'SKU666', maVach: '', quantity: 7, expiryDate: '2026-12-30', createdAt: today, lastScannedAt: today }
  ];
  const salesByMaHang = { SKU999: 8, SKU888: 12, SKU777: 4, SKU666: 7 };
  const allocation = computeShelfSalesAllocationByRecordId(records, salesByMaHang);

  test('SKU999: Lô Hôm Nay (id=2) bị trừ HẾT trước (5), remainingToday=0', () => {
    const a = allocation.get(2);
    assert.strictEqual(a.soldToday, 5);
    assert.strictEqual(a.remainingToday, 0);
  });
  test('SKU999: Lô Quá Khứ (id=1) chỉ nhận phần TRÀN SANG (3), remainingToday=7', () => {
    const a = allocation.get(1);
    assert.strictEqual(a.soldToday, 3);
    assert.strictEqual(a.remainingToday, 7);
  });
  test('SKU888: không có lô hôm nay -> trừ thẳng vào lô quá khứ (id=3), remainingToday=8', () => {
    const a = allocation.get(3);
    assert.strictEqual(a.soldToday, 12);
    assert.strictEqual(a.remainingToday, 8);
  });
  test('SKU777: Lô Hôm Nay (id=5) ĐỦ hấp thụ hết sold (4), remainingToday=6', () => {
    const a = allocation.get(5);
    assert.strictEqual(a.soldToday, 4);
    assert.strictEqual(a.remainingToday, 6);
  });
  test('SKU777: Lô Quá Khứ (id=4) giữ NGUYÊN (soldToday=0, remainingToday=15)', () => {
    const a = allocation.get(4);
    assert.strictEqual(a.soldToday, 0);
    assert.strictEqual(a.remainingToday, 15);
  });
  test('SKU666: sold KHỚP CHÍNH XÁC quantity (7=7) -> remainingToday=0 (biên "vừa hết", không âm)', () => {
    const a = allocation.get(6);
    assert.strictEqual(a.soldToday, 7);
    assert.strictEqual(a.remainingToday, 0);
  });

  test('maHang KHÔNG có trong salesByMaHang (undefined) -> không có entry trong kết quả (bỏ qua, không mặc định 0)', () => {
    const r = [{ id: 99, dept: 'X', maHang: 'KHONG_CO_DU_LIEU_BAN', quantity: 5, createdAt: today }];
    const a = computeShelfSalesAllocationByRecordId(r, {});
    assert.strictEqual(a.has(99), false);
  });

  test('quantity=0 -> bị loại khỏi phân bổ hoàn toàn (đã "Đã bán hết" từ trước, không cần tính lại)', () => {
    const r = [{ id: 100, dept: 'X', maHang: 'SKU999', quantity: 0, createdAt: today }];
    const a = computeShelfSalesAllocationByRecordId(r, { SKU999: 100 });
    assert.strictEqual(a.has(100), false);
  });

  test('soLuongBan ÂM (trả hàng ròng) -> clamp về 0, remainingToday GIỮ NGUYÊN quantity gốc (không tăng)', () => {
    const r = [{ id: 101, dept: 'X', maHang: 'SKUNEG', quantity: 9, createdAt: today }];
    const a = computeShelfSalesAllocationByRecordId(r, { SKUNEG: -5 });
    const res = a.get(101);
    assert.strictEqual(res.soldToday, 0);
    assert.strictEqual(res.remainingToday, 9);
  });

  test('salesByMaHang=null -> trả về Map rỗng, KHÔNG throw', () => {
    const a = computeShelfSalesAllocationByRecordId([{ id: 1, maHang: 'A', quantity: 1 }], null);
    assert.strictEqual(a.size, 0);
  });

  test('isShelfRecordCreatedToday: chuỗi rỗng/null -> false, KHÔNG throw', () => {
    assert.strictEqual(isShelfRecordCreatedToday(''), false);
    assert.strictEqual(isShelfRecordCreatedToday(null), false);
    assert.strictEqual(isShelfRecordCreatedToday(undefined), false);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main();
