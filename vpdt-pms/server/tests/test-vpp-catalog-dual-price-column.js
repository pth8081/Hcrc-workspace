// server/tests/test-vpp-catalog-dual-price-column.js
//
// Bug thật (12/2026, người dùng báo "sửa kỳ Văn Phòng Phẩm rồi thêm mặt hàng mới, giá không hiện"):
// file báo giá thật của 1 phòng ban có CẢ 2 cột liên quan giá — "ĐƠN GIÁ\nCHƯA VAT" (giá tham khảo
// trước thuế) VÀ "Đơn giá" (giá CHÍNH THỨC, cột DUY NHẤT hệ thống dùng, vppCatalog không có khái niệm
// thuế riêng). detectColumnMap() (lib/vppCatalog.js) trước đây dò cột giá bằng khớp CHỨA cụm "don gia"
// (để đọc được tiêu đề xuống dòng "ĐƠN GIÁ\nCHƯA VAT"), và áp dụng "cột đầu tiên khớp thắng" theo THỨ
// TỰ CỘT — vì cột "ĐƠN GIÁ CHƯA VAT" đứng TRƯỚC cột "Đơn giá" trong file thật, hệ thống chọn NHẦM cột
// đó làm cột giá. Mặt hàng CŨ thường được điền sẵn cả 2 cột (không lộ ra khác biệt), còn mặt hàng MỚI
// thêm chỉ điền cột "Đơn giá" chính thức, để trống cột "chưa VAT" -> đọc ra giá NULL/trống.
//
// Dữ liệu test mô phỏng CHÍNH XÁC file người dùng gửi (Bao_gia_VPP_update.xlsx): mặt hàng
// "Biển tên cài mặt cười" có Đơn giá = 7000 nhưng cột "ĐƠN GIÁ\nCHƯA VAT" để trống.
//
// Chạy: node server/tests/test-vpp-catalog-dual-price-column.js
'use strict';
const ExcelJS = require('exceljs');
const { parseCatalogFile } = require('../lib/vppCatalog');

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass });
  console.log((pass ? 'PASS' : 'FAIL') + ': ' + name + (pass ? '' : '\n      ' + (detail || '')));
}

async function buildWorkbook(headers, rows) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('BaoGia');
  sheet.addRow(headers);
  rows.forEach(r => sheet.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function main() {
  // ===== 1) Đúng kịch bản thật: 2 cột giá, mặt hàng cũ điền đủ, mặt hàng mới chỉ điền "Đơn giá" =====
  const headers = ['Tên mặt hàng', 'ĐVT', 'Mã hàng', 'Xuất xứ', 'Quy cách', 'ĐƠN GIÁ\nCHƯA VAT', 'Đơn giá', 'Ghi chú '];
  const rows = [
    ['Bàn di chuột', 'Chiếc', '3002297025', 'TQ', '', 28000, 30000, ''],       // mặt hàng cũ, điền đủ 2 cột
    ['Biển tên cài mặt cười', 'cái', '3002272047', '', '', null, 7000, '']     // mặt hàng MỚI, chỉ điền "Đơn giá"
  ];
  const buf = await buildWorkbook(headers, rows);
  const items = await parseCatalogFile(buf, '.xlsx');

  record('Có 2 mặt hàng, không throw', items.length === 2, JSON.stringify(items));
  const banDiChuot = items.find(it => it.name === 'Bàn di chuột');
  const bienTen = items.find(it => it.name === 'Biển tên cài mặt cười');
  record('Mặt hàng cũ (2 cột đều điền): đọc giá từ cột "Đơn giá" (30000), KHÔNG lấy cột "chưa VAT" (28000)',
    banDiChuot && banDiChuot.price === 30000, JSON.stringify(banDiChuot));
  record('Mặt hàng MỚI (chỉ điền "Đơn giá", để trống "chưa VAT"): phải đọc đúng giá 7000, KHÔNG được trống/null — ĐÂY LÀ BUG CHÍNH',
    bienTen && bienTen.price === 7000, JSON.stringify(bienTen));

  // ===== 2) File CHỈ có 1 cột giá kiểu "ĐƠN GIÁ\nCHƯA VAT" (không có cột "Đơn giá" riêng) — phương án dự
  // phòng (khớp CHỨA) PHẢI vẫn hoạt động, giữ tương thích file cũ không bị lỗi này. =====
  const headersFallback = ['Tên mặt hàng', 'ĐVT', 'ĐƠN GIÁ\nCHƯA VAT'];
  const rowsFallback = [['Bút bi', 'Cái', 5000]];
  const bufFallback = await buildWorkbook(headersFallback, rowsFallback);
  const itemsFallback = await parseCatalogFile(bufFallback, '.xlsx');
  record('File chỉ có cột "ĐƠN GIÁ CHƯA VAT" (không có "Đơn giá" riêng): vẫn đọc được giá qua khớp CHỨA (fallback)',
    itemsFallback.length === 1 && itemsFallback[0].price === 5000, JSON.stringify(itemsFallback));

  // ===== 3) "Đơn giá" đứng TRƯỚC "ĐƠN GIÁ CHƯA VAT" trong file — vẫn phải chọn đúng "Đơn giá" (không
  // phải chỉ đúng vì tình cờ đứng sau ở kịch bản 1). =====
  const headersReversed = ['Tên mặt hàng', 'Đơn giá', 'ĐƠN GIÁ\nCHƯA VAT'];
  const rowsReversed = [['Thước kẻ', 4500, 4000]];
  const bufReversed = await buildWorkbook(headersReversed, rowsReversed);
  const itemsReversed = await parseCatalogFile(bufReversed, '.xlsx');
  record('"Đơn giá" đứng TRƯỚC "ĐƠN GIÁ CHƯA VAT": vẫn chọn đúng "Đơn giá" (4500), không phụ thuộc thứ tự cột',
    itemsReversed.length === 1 && itemsReversed[0].price === 4500, JSON.stringify(itemsReversed));

  finish();
}

function finish() {
  const total = results.length;
  const passed = results.filter(r => r.pass).length;
  console.log('');
  console.log(`${passed}/${total} scenarios passed.`);
  if (passed !== total) process.exitCode = 1;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
