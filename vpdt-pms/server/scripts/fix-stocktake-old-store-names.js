// scripts/fix-stocktake-old-store-names.js — v33.72: dữ liệu Kiểm Kê còn mang tên siêu thị cũ vì đổi tên trước bản 33.72.
// Chạy ở thư mục server/ (đọc .env sẵn có). Mặc định CHỈ ĐỌC. KHÔNG có hoàn tác: sao lưu CSDL trước khi ghi. Chạy lúc không có người kiểm kê, xong thì pm2 restart.
//   node scripts/fix-stocktake-old-store-names.js                                          liệt kê tên không còn trong danh mục, gợi ý tên mới theo nhật ký
//   node scripts/fix-stocktake-old-store-names.js --from "Tên cũ" --to "Tên mới"            xem trước, chưa ghi
//   node scripts/fix-stocktake-old-store-names.js --from "Tên cũ" --to "Tên mới" --confirm  ghi. Lỗi giữa chừng thì chạy lại, phần đã đổi không bị đổi lần nữa
'use strict';
const { getAppDataValue } = require('../lib/appData'), { getAllForCollection } = require('../lib/recordStore'), { sameDept } = require('../lib/stocktakeEngine'), { renameDeptInStocktake, STOCKTAKE_COLLECTIONS } = require('../lib/catalogRename'), { suggest, renameLog } = require('./fix-uniform-old-store-names');
const LABEL = { kiemKeShelfLocations: 'quầy kệ', stocktakeSessions: 'kỳ', stocktakeUserAccess: 'dòng phân quyền', stocktakeShelfConfirmations: 'xác nhận kiểm đếm', stocktakeShelfGomMaConfirmations: 'xác nhận gom mã', stocktakeShelfKiemSoatConfirmations: 'xác nhận kiểm soát', stocktakeCounts: 'dòng số đếm' }, KEYS = STOCKTAKE_COLLECTIONS.map(c => c.collection);
const show = (n) => KEYS.filter(k => n[k]).map(k => `${n[k]} ${LABEL[k]}`).join(', ') || 'không có gì';

async function load() {
  const lists = await Promise.all(['stores', 'depts', 'positionTypes'].map(k => getAppDataValue(k))), name = (x) => (typeof x === 'string' ? x : x?.name || x?.label || ''), data = {};
  for (const k of KEYS) data[k] = await getAllForCollection(k);
  return { data, known: new Set([...(lists[0] || []), ...(lists[1] || []), ...(lists[2] || []).flatMap(t => t?.locations || [])].map(name).filter(Boolean)) };
}
const countOf = (data, d) => Object.fromEntries(KEYS.map(k => [k, data[k].filter(x => sameDept(x.dept, d)).length]));
// Lý do không gộp được hai tên.
function clashes(data, from, to) {
  const at = (k, d) => data[k].filter(x => sameDept(x.dept, d)), low = (s) => String(s || '').trim().toLowerCase(), codes = new Set(at('kiemKeShelfLocations', to).map(l => low(l.code))), out = [], open = (d) => at('stocktakeSessions', d).filter(s => s.trangThai !== 'DA_CHOT');
  const dup = at('kiemKeShelfLocations', from).filter(l => codes.has(low(l.code))); if (dup.length) out.push(`${dup.length} quầy kệ trùng mã ở cả hai tên: ${dup.slice(0, 10).map(l => l.code).join(', ')}${dup.length > 10 ? '…' : ''}`);
  for (const s of open(from)) { const o = open(to).find(x => x.loaiKy === s.loaiKy); if (o) out.push(`cả hai tên đều có kỳ chưa đóng: "${s.tenKy}" và "${o.tenKy}"`); }
  return out;
}
async function main(argv = process.argv.slice(2), log = console.log) {
  const val = (k) => { const i = argv.indexOf(k); return i < 0 ? '' : String(argv[i + 1] || '').trim(); }, from = val('--from'), to = val('--to'), { data, known } = await load(), isKnown = (d) => [...known].some(k => sameDept(k, d));
  if (!from && !to) {
    const old = [...new Set(KEYS.flatMap(k => data[k].map(x => x.dept)))].filter(d => d && !isKnown(d)); if (!old.length) return log('✅ Không có dữ liệu Kiểm Kê nào mang tên siêu thị cũ. Không cần làm gì.');
    const pairs = await renameLog().catch(e => { log(`(Không đọc được nhật ký đổi tên: ${e.message})`); return []; });
    log(`Có ${old.length} tên không còn trong danh mục:`); for (const d of old) { const s = suggest(d, pairs, known); log(`- "${d}": ${show(countOf(data, d))}. ${s ? `Nhật ký ghi đã đổi thành "${s}".` : 'Không thấy trong nhật ký, cần anh/chị xác định.'}`); }
    return log('\nChưa ghi gì. Xem trước từng tên bằng: --from "Tên cũ" --to "Tên mới"');
  }
  if (!from || !to || sameDept(from, to)) throw new Error('Cần đủ --from "Tên cũ" và --to "Tên mới", hai tên khác nhau');
  if (isKnown(from)) throw new Error(`"${from}" vẫn đang có trong danh mục. Lệnh này không gộp hai siêu thị đang hoạt động`);
  if (!known.has(to)) throw new Error(`"${to}" không có trong danh mục Siêu Thị hoặc Phòng Ban. Kiểm tra lại chính tả`);
  const before = countOf(data, from); log(`"${from}" → "${to}": ${show(before)}.`);
  const bad = clashes(data, from, to); if (bad.length) throw new Error(`Không gộp được, chưa ghi gì: ${bad.join('; ')}. Cần xử lý tay các mục này trước`);
  if (!Object.values(before).some(Boolean)) return log('Không có gì để đổi.'); if (!argv.includes('--confirm')) return log('Chưa ghi gì. Sao lưu CSDL rồi thêm --confirm để ghi.');
  const done = await renameDeptInStocktake(from, to), left = countOf((await load()).data, from);
  log(Object.values(left).some(Boolean) ? `⚠️ Đã đổi ${show(done)}. Còn lại ${show(left)} mang tên cũ, vui lòng chạy lại.` : `✅ Đã đổi ${show(done)}. Nhớ chạy pm2 restart.`);
}
module.exports = { main, clashes };
if (require.main === module) main().then(() => process.exit(0), err => { console.error('⛔', err.message); process.exit(1); });
