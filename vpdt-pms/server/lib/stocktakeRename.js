// lib/stocktakeRename.js — v33.72: đổi tên siêu thị trong dữ liệu Kiểm Kê. Dùng ở cascadeStoreRename() (lib/catalogRename.js) và scripts/fix-stocktake-old-store-names.js.
'use strict';
const { renameFieldValueInCollection, getAllForCollection } = require('./recordStore'), { sameDept, TRANG_THAI } = require('./stocktakeEngine');
// Ba phần quyết định việc quét được hay không: đổi trong CÙNG một giao dịch, người đang quét chỉ thấy toàn tên cũ hoặc toàn tên mới.
const CORE = ['kiemKeShelfLocations', 'stocktakeSessions', 'stocktakeUserAccess'], CONFIRMS = ['stocktakeShelfConfirmations', 'stocktakeShelfGomMaConfirmations', 'stocktakeShelfKiemSoatConfirmations'], COUNTS = 'stocktakeCounts', ALL = [...CORE, ...CONFIRMS, COUNTS];
// Đúng các khoá mà màn hình dùng khi ghi ba phần trên.
const coreLocks = (from) => [`kiemke_shelf_location:${from}`, 'kiemke_shelf_locations_bulk_lock', 'stocktake_sessions_write', 'stocktake_user_access_write'];
const pause = (ms) => new Promise(r => setTimeout(r, ms)), busy = (e) => e?.status === 409 || e?.code === 'ETIMEOUT' || e?.number === 1205;
async function retry(fn, until, wait = 400) { for (let n = 1; ; n++) { try { return await fn(); } catch (err) { if (n >= 4 || !busy(err) || Date.now() > until) throw err; await pause(wait * n); } } }

// Đổi hết các phần, phần nào lỗi thì ghi lại rồi làm tiếp phần sau. Trả { changed, failed: [{ part, error }] }.
async function renameDeptInStocktake(from, to, { wait } = {}) {
  const swap = (x) => (sameDept(x?.dept, from) && x.dept !== to ? { ...x, dept: to } : x), failed = [], until = Date.now() + 40000; let changed = 0; // quá mốc này thì thôi thử lại, để yêu cầu đổi tên không treo quá lâu
  const step = async (part, fn) => { try { changed += (await retry(fn, until, wait)) || 0; } catch (err) { console.error(`⛔ Đổi tên siêu thị "${from}" → "${to}", Kiểm Kê (${part}):`, err.message); failed.push({ part, error: err.message }); } };
  await step('quầy kệ, kỳ, phân quyền', () => renameFieldValueInCollection(CORE[0], swap, { also: CORE.slice(1), lock: coreLocks(from), onlyCol: 'Dept' }));
  if (failed.length) return { changed, failed }; // ba phần chính còn tên cũ thì giữ luôn xác nhận, số đếm ở tên cũ cho khớp
  for (const k of CONFIRMS) await step('xác nhận', () => renameFieldValueInCollection(k, swap));
  await step('số đếm', () => renameFieldValueInCollection(COUNTS, swap, { batch: 200, where: { col: 'Dept', value: from, match: (d) => sameDept(d, from) } }));
  return { changed, failed };
}
// Lý do không gộp được dữ liệu hai tên. data: ba phần trong CORE.
function clashes(data, from, to) {
  if (sameDept(from, to)) return []; // chỉ sửa khoảng trắng: cùng một siêu thị
  const at = (k, d) => (data[k] || []).filter(x => sameDept(x.dept, d)), low = (s) => String(s || '').trim().toLowerCase(), out = [], cut = (l) => `${l.slice(0, 10).join(', ')}${l.length > 10 ? '…' : ''}`, open = (d) => at('stocktakeSessions', d).filter(s => s.trangThai !== TRANG_THAI.DA_CHOT);
  const codes = new Set(at('kiemKeShelfLocations', to).map(l => low(l.code))), dup = at('kiemKeShelfLocations', from).filter(l => codes.has(low(l.code))); if (dup.length) out.push(`${dup.length} quầy kệ trùng mã ở cả hai tên: ${cut(dup.map(l => l.code))}`);
  for (const s of open(from)) { const o = open(to).find(x => x.loaiKy === s.loaiKy); if (o) out.push(`cả hai tên đều có kỳ chưa đóng: "${s.tenKy}" và "${o.tenKy}"`); }
  const key = (a) => `${a.username}|${a.shelfLocationId}`, has = new Set(at('stocktakeUserAccess', to).map(key)), twice = at('stocktakeUserAccess', from).filter(a => has.has(key(a))); if (twice.length) out.push(`${twice.length} dòng phân quyền trùng người và quầy kệ ở cả hai tên: ${cut([...new Set(twice.map(a => a.username))])}`);
  return out;
}
const loadCore = async () => Object.fromEntries(await Promise.all(CORE.map(async k => [k, await getAllForCollection(k)])));
const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`; // nháy đơn cho bash: tên có ", $ vẫn đúng
// Khi đổi tên ở danh mục: không bao giờ ném lỗi, để các phần khác và nhật ký đổi tên không bị dở dang. Trả câu cảnh báo cho quản trị.
async function renameStoreInStocktake(from, to, opts) {
  const how = `Chạy lệnh trong thư mục server: node scripts/fix-stocktake-old-store-names.js --from ${quote(from)} --to ${quote(to)}`, still = 'Siêu thị vẫn quét được nhưng CHƯA xem, đóng, xác nhận được kỳ cũ cho tới khi xử lý xong';
  try {
    const bad = clashes(await loadCore(), from, to); if (bad.length) return [`Dữ liệu Kiểm Kê của "${from}" CHƯA đổi tên vì "${to}" đã có dữ liệu riêng: ${bad.join('; ')}. ${still}. Cần xử lý tay các mục này, rồi: ${how}`];
    const { failed } = await renameDeptInStocktake(from, to, opts); return failed.length ? [`Dữ liệu Kiểm Kê đổi tên chưa xong (${[...new Set(failed.map(f => f.part))].join('; ')}). ${failed[0].part === 'quầy kệ, kỳ, phân quyền' ? `${still}. ` : ''}${how}`] : [];
  } catch (err) { console.error(`⛔ Đổi tên siêu thị "${from}" → "${to}", Kiểm Kê:`, err.message); return [`Dữ liệu Kiểm Kê của "${from}" CHƯA đổi tên. ${still}. ${how}`]; }
}
module.exports = { CORE, ALL, COUNTS, coreLocks, renameDeptInStocktake, renameStoreInStocktake, clashes, loadCore, quote };
