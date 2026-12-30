// scripts/fix-uniform-old-store-names.js — v33.71: phiếu đăng ký, phân bổ đồng phục còn mang tên siêu thị cũ vì đổi tên trước bản 33.71.
// Chạy ở thư mục server/ (đọc .env sẵn có). Mặc định CHỈ ĐỌC. Sao lưu CSDL trước khi ghi, chạy xong thì pm2 restart.
//   node scripts/fix-uniform-old-store-names.js                                          liệt kê tên không còn trong danh mục, gợi ý tên mới theo nhật ký
//   node scripts/fix-uniform-old-store-names.js --from "Tên cũ" --to "Tên mới"            xem trước, chưa ghi
//   node scripts/fix-uniform-old-store-names.js --from "Tên cũ" --to "Tên mới" --confirm  ghi, có lưu file để hoàn tác
//   node scripts/fix-uniform-old-store-names.js --restore <file> --confirm                hoàn tác đúng các phiếu lần đó đã đổi
// Hoàn tác chỉ dùng ngay sau khi chạy; đã dùng phần mềm tiếp thì khôi phục từ bản sao lưu CSDL. Lỗi giữa chừng rồi chạy lại thì có hai file, hoàn tác bằng cả hai.
// Nên chạy lúc ít người dùng.
'use strict';
const fs = require('fs'), path = require('path');
const { getAppDataValue } = require('../lib/appData'), { getAllForCollection, renameFieldValueInCollection } = require('../lib/recordStore'), { renameUniformPeriodAllocations, renameUniformRegPeriodDepts } = require('../lib/catalogRename');
const COLS = { uniformRegistrations: (x, a, b) => (x.dept === a ? { ...x, dept: b } : x), uniformPeriods: renameUniformPeriodAllocations, uniformRegPeriods: renameUniformRegPeriodDepts };

// Phiếu cấp, thu hồi, điều chuyển được đổi tên từ các bản trước. Còn mang tên cũ nghĩa là siêu thị bị xoá rồi thêm tên mới, không phải đổi tên:
// chỉ chuyển sổ nhận hàng thì tồn kho hai tên đều sai, nên phải dừng.
const MOVES = ['uniformIssuances', 'uniformStockAdjustments', 'uniformTransfers'], movesOf = (moves, d) => moves.filter(x => [x.dept, x.sourceDept, x.targetDept].includes(d)).length;
async function load() {
  const moves = (await Promise.all(MOVES.map(k => getAllForCollection(k)))).flat(), [stores, depts, types, regs, periods, regPeriods] = await Promise.all([...['stores', 'depts', 'positionTypes'].map(k => getAppDataValue(k)), ...Object.keys(COLS).map(k => getAllForCollection(k))]);
  const name = (x) => (typeof x === 'string' ? x : x?.name || x?.label || '');
  return { moves, known: new Set([...(stores || []), ...(depts || []), ...(types || []).flatMap(t => t?.locations || [])].map(name).filter(Boolean)), data: { uniformRegistrations: regs, uniformPeriods: periods, uniformRegPeriods: regPeriods } };
}
// Tên không còn trong danh mục -> số phiếu.
function findOld({ known, data }) {
  const out = new Map(), add = (d, key) => { if (!d || known.has(d)) return; const o = out.get(d) || { regs: 0, allocs: 0, stops: 0 }; o[key]++; out.set(d, o); };
  data.uniformRegistrations.forEach(r => add(r.dept, 'regs')); data.uniformPeriods.forEach(p => (p.allocations || []).forEach(a => add(a?.dept, 'allocs'))); data.uniformRegPeriods.forEach(p => new Set((p.noMore?.lines || []).map(x => x.dept)).forEach(d => add(d, 'stops')));
  return out;
}
// Nhật ký đổi tên (cũ -> mới), đi tiếp nếu đổi nhiều lần. Chỉ là gợi ý, người chạy tự quyết.
function suggest(from, pairs, known) {
  const next = new Map(pairs), seen = new Set(); let at = from;
  while (next.has(at) && !seen.has(at)) { seen.add(at); at = next.get(at); if (known.has(at)) return at; }
  return '';
}
async function renameLog() {
  const { getPool } = require('../db'), rows = (await (await getPool()).request().query("SELECT Description FROM dbo.SystemLogs WHERE ActionType = 'CATALOG_RENAME' AND TargetObject IN ('stores', 'depts') ORDER BY Id")).recordset;
  return rows.map(r => /: "(.+)" → "(.+)"$/.exec(r.Description)).filter(Boolean).map(m => [m[1], m[2]]);
}
// Việc sẽ làm. Kỳ mà tên mới đã có phiếu đăng ký gốc riêng, hoặc một bản ghi có sẵn cả hai tên, thì bỏ qua cả kỳ đó: gộp phải do người quyết định,
// và hoàn tác không phân biệt được dòng nào vốn mang tên mới.
function plan({ data }, from, to) {
  const clash = new Set(data.uniformRegistrations.filter(r => r.dept === to && !r.supplementOf && data.uniformRegistrations.some(o => o.periodId === r.periodId && o.dept === from)).map(r => r.periodId)), ids = {}, odd = [];
  const both = (fn, x) => fn(x, from, to) !== x && fn(x, to, from) !== x;
  data.uniformRegPeriods.forEach(p => { if (both(renameUniformRegPeriodDepts, p)) clash.add(p.id); }); data.uniformPeriods.forEach(p => { if (both(renameUniformPeriodAllocations, p)) { if (p.regPeriodId) clash.add(p.regPeriodId); else odd.push(p); } });
  for (const [key, fn] of Object.entries(COLS)) ids[key] = data[key].filter(x => fn(x, from, to) !== x && !odd.includes(x) && !clash.has(key === 'uniformRegistrations' ? x.periodId : key === 'uniformPeriods' ? x.regPeriodId : x.id)).map(x => x.id);
  return { ids, skipped: [...[...clash].map(id => data.uniformRegPeriods.find(p => p.id === id)?.name || `kỳ ${id}`), ...odd.map(p => p.name || `kỳ cấp phát cũ ${p.id}`)] };
}
async function apply(ids, from, to) {
  const done = {};
  for (const [key, fn] of Object.entries(COLS)) { const only = new Set((ids[key] || []).map(String)); done[key] = only.size ? await renameFieldValueInCollection(key, (x) => (only.has(String(x.id)) ? fn(x, from, to) : x)) : 0; }
  return done;
}
const show = (o) => `${o.uniformRegistrations} phiếu đăng ký/phân bổ, ${o.uniformPeriods} sổ nhận hàng, ${o.uniformRegPeriods} kỳ có phần chốt không phân bổ thêm`, sizes = (ids) => Object.fromEntries(Object.entries(ids).map(([k, l]) => [k, l.length]));

function report(log, what, ids, done) {
  const want = sizes(ids), less = Object.keys(want).some(k => (done[k] || 0) < want[k]);
  log(less ? `⚠️ ${what} ${show(done)}, ít hơn dự kiến (${show(want)}). Dữ liệu đã thay đổi trong lúc đó, cần kiểm tra lại. Chạy pm2 restart.` : `✅ ${what} ${show(done)}. Nhớ chạy pm2 restart.`);
}

async function main(argv = process.argv.slice(2), log = console.log) {
  const val = (k) => { const i = argv.indexOf(k); return i < 0 ? '' : String(argv[i + 1] || '').trim(); }, confirm = argv.includes('--confirm'), restore = val('--restore'), from = val('--from'), to = val('--to');
  if (restore) {
    const f = JSON.parse(fs.readFileSync(restore, 'utf8')); log(`Hoàn tác: "${f.to}" → "${f.from}": ${show(sizes(f.ids))}.`);
    if (!confirm) return log('Chưa ghi gì. Thêm --confirm để hoàn tác.'); return report(log, 'Đã hoàn tác', f.ids, await apply(f.ids, f.to, f.from));
  }
  const all = await load();
  if (!from && !to) {
    const old = findOld(all); if (!old.size) return log('✅ Không có phiếu đồng phục nào mang tên siêu thị cũ. Không cần làm gì.');
    const pairs = await renameLog().catch(e => { log(`(Không đọc được nhật ký đổi tên: ${e.message})`); return []; });
    log(`Có ${old.size} tên không còn trong danh mục:`); for (const [d, n] of old) { const s = suggest(d, pairs, all.known); log(`- "${d}": ${n.regs} phiếu, ${n.allocs} lần nhận hàng, ${n.stops} kỳ đã chốt. ${s ? `Nhật ký ghi đã đổi thành "${s}".` : 'Không thấy trong nhật ký, cần anh/chị xác định.'}${movesOf(all.moves, d) ? ` ⚠️ Còn ${movesOf(all.moves, d)} phiếu cấp, thu hồi, điều chuyển mang tên này: siêu thị bị xoá rồi thêm mới, lệnh này không sửa được.` : ''}`); }
    return log('\nChưa ghi gì. Xem trước từng tên bằng: --from "Tên cũ" --to "Tên mới"');
  }
  if (!from || !to || from === to) throw new Error('Cần đủ --from "Tên cũ" và --to "Tên mới", hai tên khác nhau');
  if (all.known.has(from)) throw new Error(`"${from}" vẫn đang có trong danh mục. Lệnh này không gộp hai siêu thị đang hoạt động`);
  if (!all.known.has(to)) throw new Error(`"${to}" không có trong danh mục Siêu Thị hoặc Phòng Ban. Kiểm tra lại chính tả`);
  const moved = movesOf(all.moves, from); if (moved) throw new Error(`Còn ${moved} phiếu cấp cho nhân viên, thu hồi hoặc điều chuyển mang tên "${from}". Siêu thị này đã bị xoá rồi thêm tên mới thay vì đổi tên, chuyển một phần sẽ làm sai tồn kho. Chưa ghi gì, cần xử lý riêng`);
  const { ids, skipped } = plan(all, from, to); log(`"${from}" → "${to}": ${show(sizes(ids))}.`);
  if (skipped.length) log(`⚠️ Bỏ qua ${skipped.length} kỳ vì "${to}" đã có phiếu hoặc số liệu riêng, cần xem tay: ${skipped.join('; ')}`);
  if (!Object.values(ids).some(l => l.length)) return log('Không có gì để đổi.'); if (!confirm) return log('Chưa ghi gì. Thêm --confirm để ghi.');
  const file = path.resolve(`uniform-doi-ten-${new Date().toISOString().replace(/[:.]/g, '-')}.json`); fs.writeFileSync(file, JSON.stringify({ from, to, ids }, null, 1)); log(`Đã lưu file hoàn tác: ${file}`); // lưu trước khi ghi
  report(log, 'Đã đổi', ids, await apply(ids, from, to)); return file;
}
module.exports = { main, findOld, suggest, plan, renameLog };
if (require.main === module) main().then(() => process.exit(0), err => { console.error('⛔', err.message); process.exit(1); });
