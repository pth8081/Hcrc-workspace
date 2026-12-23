// Script CHỈ ĐỌC: cho biết BRGMART trả giá gì cho 1 mã hàng (vì sao "Kiểm Tra Giá" không ra giá khuyến mại).
//
// Chạy (từ thư mục server/):
//   node scripts/diagnose-price.js <mã hàng hoặc mã vạch> "<tên siêu thị hoặc Mã Điểm>"
'use strict';
const { getAppDataValue } = require('../lib/appData');
const { resolveInventoryApiCreds } = require('../jobs/inventorySync');
const { checkPrice } = require('../lib/priceCheckApiClient');

const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim();
const money = (n) => (n == null ? '(không có)' : n.toLocaleString('vi-VN'));

async function main() {
  const code = String(process.argv[2] || '').trim();
  const store = process.argv.slice(3).join(' ').trim();
  if (!code || !store) { console.log('Cách dùng: node scripts/diagnose-price.js <mã hàng hoặc mã vạch> "<tên siêu thị hoặc Mã Điểm>"'); return 1; }

  const creds = await resolveInventoryApiCreds();
  if (!creds) { console.log('Chưa cấu hình (hoặc đang tắt) kết nối API BRGMART.'); return 1; }

  let targets;
  if (/^[\d,\s]+$/.test(store)) targets = [['(Mã Điểm nhập tay)', store]];
  else {
    const all = Object.entries((await getAppDataValue('storeExternalCodes')) || {});
    const exact = all.filter(([name]) => fold(name) === fold(store));
    targets = exact.length ? exact : all.filter(([name]) => fold(name).includes(fold(store)));
  }
  if (!targets.length) { console.log(`Không có siêu thị nào tên "${store}" đã khai Mã Điểm.`); return 1; }

  if (targets.length > 5) { console.log(`"${store}" khớp ${targets.length} siêu thị, gõ tên đầy đủ hơn:\n${targets.map(([n]) => '- ' + n).join('\n')}`); return 1; }

  // Mã hàng nội bộ có đúng 10 chữ số, còn lại là mã vạch (cùng quy tắc với màn Kiểm Tra Giá).
  const lookup = /^\d{10}$/.test(code) ? { maHang: code } : { maVach: code };
  for (const [name, maDiemRaw] of targets) {
    console.log(`\n=== ${name} — Mã Điểm đang khai: ${maDiemRaw}`);
    const codes = [...new Set(String(maDiemRaw || '').split(',').map(s => s.trim()).filter(Boolean))];
    if (!codes.length) { console.log('Siêu thị này chưa khai Mã Điểm (Danh Mục Siêu Thị).'); continue; }
    const found = [];
    for (const maDiem of codes) {
      let raw = '';
      try {
        const p = await checkPrice({ ...creds, ...lookup, maDiem, onRaw: (body) => { raw = body; } });
        console.log(`Mã Điểm ${maDiem}: BRGMART trả về ${raw}`);
        console.log(`  Giá thường ${money(p.giaThuong)} | Giá khuyến mại ${money(p.giaKhuyenMai)}`);
        found.push(p);
      } catch (err) {
        console.log(`Mã Điểm ${maDiem}: ${err.message}${raw ? ` — nguyên văn: ${raw}` : ''}`);
      }
    }
    const best = found.find(p => p.coKhuyenMai) || found.find(p => p.giaThuong != null);
    console.log(`=> Màn Kiểm Tra Giá hiện: ${!best ? 'không có giá' : best.coKhuyenMai ? `${money(best.giaKhuyenMai)} (KHUYẾN MẠI)` : `${money(best.giaThuong)} (giá thường)`}`);
  }
  return 0;
}

main().then((code) => process.exit(code)).catch((err) => { console.error('Lỗi:', err.message); process.exit(1); });
