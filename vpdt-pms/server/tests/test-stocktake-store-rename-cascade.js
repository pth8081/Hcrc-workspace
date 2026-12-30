// tests/test-stocktake-store-rename-cascade.js — v33.72: đổi tên siêu thị thì Kiểm Kê đổi theo; đổi số đếm theo lô; lệnh sửa dữ liệu mang tên cũ.
// Phần 1: SQL giả hiểu đúng các câu lệnh của renameInBatches(). Phần 2: hàm đổi tên và script THẬT, kho dữ liệu bằng mảng.
'use strict';
const path = require('path'), assert = require('assert'), file = (rel) => require.resolve(path.join(__dirname, '..', rel)), stub = (rel, exports) => { const f = file(rel); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
let ok = 0, bad = 0; const test = async (n, fn) => { try { await fn(); ok++; console.log(`PASS: ${n}`); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack}`); } };
const A = 'Siêu thị A', N = 'Siêu thị A Mới', B = 'Siêu thị B';
(async () => {
  // ---- 1. Đổi theo lô
  let rows, log, failAt; const T = (name) => () => name, sql = { NVarChar: T('nv'), BigInt: 'big', Int: 'int', MAX: 'max', DateTime2: T('dt'), VarChar: T('v'), Transaction: class { async begin() { this.old = rows.map(r => ({ ...r })); log.push('BEGIN'); } async commit() { log.push('COMMIT'); } async rollback() { rows = this.old; log.push('ROLLBACK'); } },
    Request: class { constructor() { this.i = {}; } input(n, t, v) { assert.ok(!(n in this.i), 'trùng tham số'); this.i[n] = v; return this; } async execute(p) { log.push(`${p} ${this.i.Resource}`); return { returnValue: 0 }; } async query(q) {
      if (/^SELECT TOP \(@take\) Id, Payload, NULL AS Code FROM dbo\.StocktakeCounts WITH \(UPDLOCK, ROWLOCK\) WHERE Dept = @whereValue AND Id > @last ORDER BY Id$/.test(q)) return { recordset: rows.filter(r => r.Dept.toLowerCase() === this.i.whereValue.toLowerCase() && Number(r.Id) > Number(this.i.last)).sort((x, y) => x.Id - y.Id).slice(0, this.i.take).map(r => ({ ...r, Id: String(r.Id), Code: null })) };
      const m = /^UPDATE t SET t\.Payload = v\.Payload, t\.Dept = v\.NewValue FROM dbo\.StocktakeCounts AS t INNER JOIN \(VALUES (.+)\) AS v\(Id, Payload, NewValue\) ON t\.Id = v\.Id$/.exec(q); assert.ok(m, `câu lệnh lạ: ${q}`); const list = m[1].match(/\(@i\d+, @p\d+, @c\d+\)/g); assert.ok(Object.keys(this.i).length < 2100, 'quá số tham số SQL Server cho phép'); log.push(`UPDATE ${list.length}`); if (failAt && --failAt === 0) throw new Error('mất kết nối');
      list.forEach((_, k) => { const r = rows.find(x => String(x.Id) === String(this.i[`i${k}`])); r.Payload = this.i[`p${k}`]; r.Dept = this.i[`c${k}`]; }); return { recordset: [] };
    } } };
  stub('db', { sql, getPool: async () => ({ request: () => new sql.Request() }) }); const store = require('../lib/recordStore'), seedRows = (n) => { log = []; failAt = 0; rows = Array.from({ length: n }, (_, i) => ({ Id: 1000 + i, Dept: i % 5 ? A : B, Payload: JSON.stringify({ id: 1000 + i, dept: i % 5 ? A : B, maHang: `M${i}`, soLuong: i }) })); }, run = (to = N) => store.renameFieldValueInCollection('stocktakeCounts', (x) => (x.dept === A ? { ...x, dept: to } : x), { batch: 200, where: { col: 'Dept', value: A } });
  await test('Số đếm: đổi hết theo lô 200, mỗi lô một giao dịch ngắn, siêu thị khác và số lượng giữ nguyên', async () => {
    seedRows(1000); const old = rows.map(r => r.Payload); assert.strictEqual(await run(), 800); assert.deepStrictEqual(log.filter(x => /UPDATE/.test(x)), Array(4).fill('UPDATE 200')); assert.strictEqual(log.filter(x => x === 'COMMIT').length, 5);
    rows.forEach((r, i) => { const p = JSON.parse(r.Payload), o = JSON.parse(old[i]); assert.strictEqual(r.Dept, p.dept); assert.deepStrictEqual(p, { ...o, dept: o.dept === A ? N : B }); }); assert.strictEqual(await run(), 0, 'chạy lại không đổi gì');
  });
  await test('Lỗi giữa chừng: lô lỗi hoàn lại, chạy lại đổi nốt; tên mới chỉ khác chữ hoa không lặp vô hạn', async () => {
    seedRows(1000); failAt = 3; await assert.rejects(run(), /mất kết nối/); assert.strictEqual(rows.filter(r => r.Dept === N).length, 400); assert.ok(log.includes('ROLLBACK')); assert.strictEqual(await run(), 400); assert.ok(!rows.some(r => r.Dept === A)); seedRows(500); assert.strictEqual(await run(A.toUpperCase()), 400);
  });
  await test('Kỳ, quầy kệ: xin đúng khoá mà màn hình đang dùng', async () => {
    const fs = require('fs'), src = (f) => fs.readFileSync(file(f), 'utf8'), { STOCKTAKE_COLLECTIONS: L } = require('../lib/catalogRename'), lock = (k) => L.find(c => c.collection === k).lock(A); assert.ok(src('lib/stocktakeSessionsStore').includes(`'${lock('stocktakeSessions')}'`)); assert.ok(src('lib/stocktakeUserAccessStore').includes(`'${lock('stocktakeUserAccess')}'`)); assert.ok(src('lib/kiemKeShelfLocationsStore').includes('`kiemke_shelf_location:${dept}`') && lock('kiemKeShelfLocations') === `kiemke_shelf_location:${A}`);
    seedRows(0); await assert.rejects(store.renameFieldValueInCollection('stocktakeSessions', x => x, { lock: 'k1' })); assert.ok(log.includes('sp_getapplock k1'), log.join());
  });
  // ---- 2. Đổi tên thật
  for (const k of ['lib/recordStore', 'lib/catalogRename', 'lib/appData']) delete require.cache[file(k)]; let APP, DB, writes, LOG = []; const copy = (x) => JSON.parse(JSON.stringify(x));
  stub('lib/appData', { getAppDataValue: async (k) => APP[k] ?? null, setAppDataValueIfMissing: async () => {}, withLockedAppDataValue: async (k, fn) => { APP[k] = await fn(APP[k]); return APP[k]; } });
  stub('lib/recordStore', { getAllForCollection: async (k) => copy(DB[k] || []), renameFieldValueInCollection: async (k, fn, o) => { let n = 0; if (DB[k]) DB[k] = DB[k].map(x => { if (o?.where && x.dept !== o.where.value) return x; const y = fn(x); if (y !== x) { n++; writes.push(k); } return y; }); return n; } });
  stub('db', { sql: {}, getPool: async () => ({ request: () => ({ query: async () => ({ recordset: LOG.map(([a, b]) => ({ Description: `Đổi tên danh mục "stores": "${a}" → "${b}"` })) }) }) }) });
  const R = require('../lib/catalogRename'), E = require('../lib/stocktakeEngine'), V = require('../lib/recordViewScope'), script = require('../scripts/fix-stocktake-old-store-names'), GD = { username: 'gd', dept: A, active: true, perms: { kiemKePeriodManage: true, kiemKeConfirmDo: { depts: [A] } } };
  const two = (o) => [{ id: 1, dept: A, ...o }, { id: 2, dept: B, ...o }], seed = () => { writes = []; APP = { stores: [A, B], depts: ['IT'], positionTypes: [], users: [copy(GD)], employeeProfiles: [], orgChartVersions: [], storeExternalCodes: { [A]: '001', [B]: '002' } };
    DB = { stocktakeSessions: two({ loaiKy: 'KIEM_KE', trangThai: 'DANG_HOAT_DONG', tenKy: 'Kỳ 12' }), kiemKeShelfLocations: two({ code: 'K1', name: 'Kệ 1', active: true }), stocktakeUserAccess: two({ username: 'nv', shelfLocationId: 1, canKiemDem: true }), stocktakeShelfConfirmations: two({ sessionId: 1 }), stocktakeShelfGomMaConfirmations: two({ sessionId: 1 }), stocktakeShelfKiemSoatConfirmations: two({ sessionId: 1 }), stocktakeCounts: two({ sessionId: 1, shelfLocationId: 1, maHang: 'M1', soLuong: 5 }) }; DB.stocktakeSessions[0].dept = `${A} `; };
  await test('Đổi tên siêu thị: đủ 7 phần đổi theo; giám đốc vẫn thấy, đóng được kỳ; kỳ khớp quầy kệ, phân quyền, mã điểm', async () => {
    seed(); const old = copy(DB); await R.renameCatalogEntry('stores', A, N); const u = APP.users[0], [s] = DB.stocktakeSessions, [loc] = DB.kiemKeShelfLocations; assert.ok(!/"Siêu thị A ?"/.test(JSON.stringify(DB)), 'không còn tên cũ, kể cả bản thừa dấu cách'); for (const k of Object.keys(DB)) assert.deepStrictEqual(DB[k][1], old[k][1], `${k}: siêu thị khác giữ nguyên`);
    assert.strictEqual(u.dept, N); assert.ok(E.canCloseStocktakePeriodForDept(u, s.dept) && E.canConfirmStocktakeForDept(u, s.dept)); assert.strictEqual(E.findActiveSession(DB.stocktakeSessions, loc.dept, 'KIEM_KE')?.id, 1); assert.strictEqual(DB.stocktakeUserAccess[0].dept, loc.dept); assert.strictEqual(APP.storeExternalCodes[s.dept], '001'); assert.deepStrictEqual(V.filterStocktakeCountsForUser(DB.stocktakeCounts, u).map(c => c.soLuong), [5]); assert.strictEqual(V.filterStocktakeSessionsForUser(DB.stocktakeSessions, u).length, 1);
  });
  const go = async (...argv) => { const out = []; await script.main(argv, t => out.push(t)); return out.join('\n'); };
  await test('Lệnh sửa: chỉ đọc khi chưa --confirm, gợi ý đúng tên; ghi xong thì hết tên cũ', async () => {
    seed(); assert.ok((await go()).includes('Không cần làm gì')); APP.stores = [N, B]; LOG = [[A, N]]; let t = await go(); assert.ok(t.includes(`đã đổi thành "${N}"`) && t.includes('1 quầy kệ') && t.includes('1 dòng số đếm'), t); t = await go('--from', A, '--to', N); assert.ok(t.includes('Chưa ghi gì')); assert.deepStrictEqual(writes, []);
    t = await go('--from', A, '--to', N, '--confirm'); assert.ok(t.includes('✅ Đã đổi'), t); assert.strictEqual(writes.length, 7); assert.ok((await go()).includes('Không cần làm gì'));
  });
  await test('Lệnh sửa chặn gộp nhầm: trùng mã kệ, cùng có kỳ chưa đóng, tên còn hoạt động, sai chính tả', async () => {
    seed(); await assert.rejects(go('--from', A, '--to', B, '--confirm'), /vẫn đang có/); APP.stores = [N, B]; await assert.rejects(go('--from', A, '--to', 'Sai tên', '--confirm'), /không có trong danh mục/); await assert.rejects(go('--from', A, '--confirm'), /Cần đủ/);
    DB.kiemKeShelfLocations.push({ id: 3, dept: N, code: 'k1 ' }); await assert.rejects(go('--from', A, '--to', N, '--confirm'), /trùng mã.*K1/); DB.kiemKeShelfLocations.pop(); DB.stocktakeSessions.push({ id: 3, dept: N, loaiKy: 'KIEM_KE', trangThai: 'NHAP', tenKy: 'Kỳ mới' }); await assert.rejects(go('--from', A, '--to', N, '--confirm'), /kỳ chưa đóng/); assert.deepStrictEqual(writes, []);
    DB.stocktakeSessions[2].trangThai = 'DA_CHOT'; assert.ok((await go('--from', A, '--to', N, '--confirm')).includes('✅'));
  });
  console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
