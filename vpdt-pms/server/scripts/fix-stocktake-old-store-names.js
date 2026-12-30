// scripts/fix-stocktake-old-store-names.js — v33.72: dữ liệu Kiểm Kê còn mang tên siêu thị cũ vì đổi tên trước bản 33.72.
// Chạy ở thư mục server/ (đọc .env sẵn có). Mặc định CHỈ ĐỌC. KHÔNG có hoàn tác: sao lưu CSDL trước khi ghi. Chạy lúc không có người kiểm kê, xong thì pm2 restart.
//   node scripts/fix-stocktake-old-store-names.js                                          liệt kê tên không còn trong danh mục, gợi ý tên mới theo nhật ký
//   node scripts/fix-stocktake-old-store-names.js --from 'Tên cũ' --to 'Tên mới'            xem trước, chưa ghi
//   node scripts/fix-stocktake-old-store-names.js --from 'Tên cũ' --to 'Tên mới' --confirm  ghi. Lỗi giữa chừng thì chạy lại, phần đã đổi không bị đổi lần nữa
'use strict';
const { getAppDataValue } = require('../lib/appData'), { getAllForCollection } = require('../lib/recordStore'), { sameDept } = require('../lib/stocktakeEngine'), { ALL: KEYS, COUNTS, renameDeptInStocktake, clashes, quote } = require('../lib/stocktakeRename'), { countRowsByDept } = require('../lib/stocktakeCountsStore'), { suggest, renameLog } = require('./fix-uniform-old-store-names');
const LABEL = { kiemKeShelfLocations: 'quầy kệ', stocktakeSessions: 'kỳ', stocktakeUserAccess: 'dòng phân quyền', stocktakeShelfConfirmations: 'xác nhận kiểm đếm', stocktakeShelfGomMaConfirmations: 'xác nhận gom mã', stocktakeShelfKiemSoatConfirmations: 'xác nhận kiểm soát', stocktakeCounts: 'dòng số đếm' };
const show = (n) => KEYS.filter(k => n[k]).map(k => `${n[k]} ${LABEL[k]}`).join(', ') || 'không có gì';

async function load() {
  const lists = await Promise.all(['stores', 'depts', 'positionTypes'].map(k => getAppDataValue(k))), name = (x) => (typeof x === 'string' ? x : x?.name || x?.label || ''), data = {};
  for (const k of KEYS) if (k !== COUNTS) data[k] = await getAllForCollection(k); data[COUNTS] = await countRowsByDept(); // số đếm chỉ lấy tổng theo tên
  return { data, known: new Set([...(lists[0] || []), ...(lists[1] || []), ...(lists[2] || []).flatMap(t => t?.locations || [])].map(name).filter(Boolean)) };
}
// except: tên đích, để không đếm cả dòng đã đúng khi hai tên chỉ khác khoảng trắng.
const countOf = (data, d, except) => Object.fromEntries(KEYS.map(k => [k, data[k].filter(x => sameDept(x.dept, d) && x.dept !== except).reduce((t, x) => t + (k === COUNTS ? x.n : 1), 0)]));
async function main(argv = process.argv.slice(2), log = console.log) {
  const val = (k) => { const i = argv.indexOf(k); return i < 0 ? '' : String(argv[i + 1] || ''); }, from = val('--from'), to = val('--to'), { data, known } = await load(), near = (d) => [...known].find(k => sameDept(k, d));
  if (!from && !to) {
    const old = [...new Set(KEYS.flatMap(k => data[k].map(x => x.dept)))].filter(d => d && !known.has(d)); if (!old.length) return log('✅ Không có dữ liệu Kiểm Kê nào mang tên siêu thị cũ. Không cần làm gì.');
    const pairs = await renameLog().catch(e => { log(`(Không đọc được nhật ký đổi tên: ${e.message})`); return []; });
    log(`Có ${old.length} tên không còn trong danh mục:`); for (const d of old) { const same = near(d), s = same || suggest(d, pairs, known); log(`- "${d}": ${show(countOf(data, d, same))}. ${same ? `Chỉ khác khoảng trắng so với "${same}".` : s ? `Nhật ký ghi đã đổi thành "${s}".` : 'Không thấy trong nhật ký, cần anh/chị xác định.'}${s ? `\n  Xem trước: node scripts/fix-stocktake-old-store-names.js --from ${quote(d)} --to ${quote(s)}` : ''}`); }
    return log('\nChưa ghi gì.');
  }
  if (!from || !to || from === to) throw new Error('Cần đủ --from "Tên cũ" và --to "Tên mới", hai tên khác nhau');
  if (near(from) && !sameDept(from, to)) throw new Error(`"${from}" vẫn đang có trong danh mục. Lệnh này không gộp hai siêu thị đang hoạt động`);
  if (!known.has(to)) throw new Error(`"${to}" không có trong danh mục Siêu Thị hoặc Phòng Ban. Kiểm tra lại chính tả`);
  const before = countOf(data, from, to); if (!Object.values(before).some(Boolean)) throw new Error(`Không có dữ liệu Kiểm Kê nào mang tên ${quote(from)}. Kiểm tra lại tên, nên bọc tên bằng nháy đơn. Đã đổi xong từ trước thì bỏ qua`);
  log(`"${from}" → "${to}": ${show(before)}.`);
  const bad = clashes(data, from, to); if (bad.length) throw new Error(`Không gộp được, chưa ghi gì: ${bad.join('; ')}. Cần xử lý tay các mục này trước`);
  if (!argv.includes('--confirm')) return log('Chưa ghi gì. Sao lưu CSDL rồi thêm --confirm để ghi.');
  const { changed, failed } = await renameDeptInStocktake(from, to); failed.forEach(f => log(`⛔ Phần ${f.part}: ${f.error}`));
  const left = await load().then(x => countOf(x.data, from, to), () => null); // đã ghi xong, đọc lại lỗi thì không báo thành lỗi ghi
  if (failed.length || (left && Object.values(left).some(Boolean))) return log(`⚠️ Đã đổi ${changed} dòng, chưa xong${left ? `. Còn ${show(left)} mang tên cũ` : ''}. Vui lòng chạy lại đúng lệnh này.`);
  log(`✅ Đã đổi ${changed} dòng${left ? '' : ' (chưa kiểm tra lại được, chạy lệnh không tham số để xem)'}. Nhớ chạy pm2 restart.`);
}
module.exports = { main };
if (require.main === module) main().then(() => process.exit(0), err => { console.error('⛔', err.message); process.exit(1); });
