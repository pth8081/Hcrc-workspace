// tests/test-uniform-store-rename-cascade.js — v33.71: đổi tên siêu thị thì phiếu đăng ký, phân bổ đồng phục đổi theo; lệnh sửa phiếu mang tên cũ.
// Chạy hàm đổi tên THẬT và script THẬT, CSDL giả bằng mảng.
'use strict';
const path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, path: path.dirname(f), loaded: true, exports, children: [], paths: [] }; };
let APP, DB, writes, LOG; const copy = (x) => JSON.parse(JSON.stringify(x));
stub('lib/appData', { getAppDataValue: async (k) => APP[k] ?? null, setAppDataValueIfMissing: async () => {}, withLockedAppDataValue: async (k, fn) => { APP[k] = await fn(APP[k]); return APP[k]; } });
stub('lib/recordStore', { getAllForCollection: async (k) => copy(DB[k] || []), renameFieldValueInCollection: async (k, fn) => { let n = 0; if (DB[k]) DB[k] = DB[k].map(x => { const y = fn(x); if (y !== x) { n++; writes.push(`${k}:${x.id}`); } return y; }); return n; } });
stub('db', { getPool: async () => ({ request: () => ({ query: async () => { if (!LOG) throw new Error('mất kết nối'); return { recordset: LOG.map(([a, b]) => ({ Description: `Đổi tên danh mục "stores": "${a}" → "${b}"` })) }; } }) }), sql: {} });
const R = require('../lib/catalogRename'), U = require('../lib/uniformCentralRegistration'), scope = require('../lib/recordViewScope'), script = require('../scripts/fix-uniform-old-store-names');
const A = 'Siêu thị "Cũ" 1', N = 'Siêu thị Mới 1', B = 'Siêu thị 2', L = { name: 'Áo', size: 'L' }, reg = (id, dept, o) => ({ id, periodId: 1, periodName: 'K1', dept, status: 'RECEIVED', items: [{ ...L, qty: 10 }], adjustedItems: [{ ...L, qty: 6 }], creatorName: 'GĐ', createdAt: '08:00:00 01/12/2026', receivedByName: 'GĐ', ...o });
function seed(name = A) {
  writes = []; LOG = [];
  APP = { stores: [A, B], depts: ['Hành Chính'], positionTypes: [], users: [{ username: 'gd', dept: A, active: true, perms: { uniformStoreManage: true } }], employeeProfiles: [], orgChartVersions: [] };
  DB = {
    uniformStockIns: [{ id: 1, ...L, qty: 50 }], uniformRegistrations: [reg(1, name), reg(2, B), reg(3, name, { supplementOf: 1, round: 2, status: 'ALLOCATED', items: [{ ...L, qty: 4 }], adjustedItems: [{ ...L, qty: 1 }] })],
    uniformRegPeriods: [{ id: 1, name: 'K1', dept: 'Hành Chính', regStatus: 'CLOSED', noMore: { lines: [{ dept: name, ...L, qty: 2, note: 'Hết' }, { dept: B, ...L, qty: 4 }] }, editHistory: [{ action: 'REOPEN' }, { action: 'STOP_MORE', depts: [name, B] }] }],
    uniformPeriods: [{ id: 9, source: 'REGISTRATION', regPeriodId: 1, allocations: [{ dept: name, status: 'CONFIRMED', items: [{ ...L, qty: 6 }] }, { dept: B, status: 'CONFIRMED', items: [{ ...L, qty: 6 }] }] }]
  };
}
const view = (dept) => scope.filterUniformRegistrationsForUser(DB.uniformRegistrations, { dept, perms: { uniformStoreManage: true } }).map(r => r.id).join();
const numbers = () => [U.computeUniformCentralStock(DB.uniformStockIns, DB.uniformRegistrations).get('Áo|||L').available, U.openShortfall(DB.uniformRegPeriods[0], DB.uniformRegistrations).map(x => `${x.dept === N ? A : x.dept}:${x.missing}`).join()].join(' / ');
let ok = 0, bad = 0; const test = async (n, fn) => { try { seed(); await fn(); ok++; console.log(`PASS: ${n}`); } catch (e) { bad++; console.log(`FAIL: ${n}\n  -> ${e.stack}`); } };
const run = async (...argv) => { const out = [], r = await script.main(argv, (t) => out.push(t)); return { t: out.join('\n'), r }; };
(async () => {
  const home = process.cwd(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uniform-')); process.chdir(tmp);
  await test('Đổi tên siêu thị: phiếu, phiếu bổ sung, phần chốt, sổ nhận hàng cùng đổi; số liệu không đổi; siêu thị vẫn thấy phiếu cũ', async () => {
    const before = numbers(), old = copy(DB); assert.strictEqual(view(A), '1,3'); await R.renameCatalogEntry('stores', A, N);
    assert.strictEqual(APP.users[0].dept, N); assert.strictEqual(view(N), '1,3'); assert.strictEqual(view(A), ''); assert.strictEqual(view(B), '2'); assert.strictEqual(numbers(), before); assert.ok(!JSON.stringify(DB).includes(JSON.stringify(A).slice(1, -1)), 'không còn chỗ nào giữ tên cũ');
    const back = JSON.parse(JSON.stringify(DB).split(JSON.stringify(N)).join(JSON.stringify(A))); assert.deepStrictEqual(back, old, 'chỉ tên siêu thị thay đổi'); for (const id of [1, 2]) assert.ok(U.isStockedIn(DB.uniformPeriods[0].allocations, DB.uniformRegistrations.find(r => r.id === id)), 'phiếu đã nhận không hiện lại nút xác nhận');
  });
  await test('Đổi tên phòng ban cũng đổi đơn vị người tạo kỳ; kỳ không có phần chốt thì không ghi', async () => {
    delete DB.uniformRegPeriods[0].noMore; delete DB.uniformRegPeriods[0].editHistory; await R.renameCatalogEntry('depts', 'Hành Chính', 'Hành Chính Tổng Hợp'); assert.strictEqual(DB.uniformRegPeriods[0].dept, 'Hành Chính Tổng Hợp'); assert.deepStrictEqual(writes, ['uniformRegPeriods:1']);
    const p = { id: 1 }; assert.strictEqual(R.renameUniformRegPeriodDepts(p, A, N), p);
  });
  const renamedBefore = () => { APP.stores = [N, B]; DB.uniformPeriods[0].allocations[0].dept = N; }; // như bản cũ: sổ nhận hàng đã đổi, phiếu thì chưa
  await test('Lệnh kiểm tra: chỉ đọc, chỉ ra tên cũ, gợi ý theo nhật ký kể cả đổi hai lần; nhật ký lỗi vẫn chạy', async () => {
    renamedBefore(); LOG = [[A, 'Tên Giữa'], ['Tên Giữa', N]]; let { t } = await run(); assert.ok(t.includes(`"${A}": 2 phiếu, 0 lần nhận hàng, 1 kỳ đã chốt. Nhật ký ghi đã đổi thành "${N}"`), t); LOG = null; ({ t } = await run()); assert.ok(t.includes('Không đọc được nhật ký') && t.includes('cần anh/chị xác định'), t); assert.deepStrictEqual(writes, []);
    seed(); assert.ok((await run()).t.includes('Không cần làm gì')); assert.strictEqual(script.suggest('x', [['x', 'y'], ['y', 'x']], new Set()), '', 'đổi qua đổi lại không lặp vô hạn');
  });
  await test('Lệnh sửa: xem trước không ghi; --confirm mới ghi, đúng số; hoàn tác trở lại y nguyên', async () => {
    renamedBefore(); const old = copy(DB); let { t } = await run('--from', A, '--to', N); assert.ok(t.includes('2 phiếu đăng ký/phân bổ') && t.includes('Chưa ghi gì'), t); assert.deepStrictEqual(DB, old); assert.strictEqual(fs.readdirSync(tmp).length, 0);
    const { r: file } = await run('--from', A, '--to', N, '--confirm'); assert.strictEqual(view(N), '1,3'); assert.ok(!DB.uniformRegPeriods[0].noMore.lines.some(x => x.dept === A)); assert.ok((await run()).t.includes('Không cần làm gì')); assert.ok(!fs.readFileSync(file, 'utf8').includes('GĐ'), 'file hoàn tác không chứa tên người');
    await run('--restore', file); assert.strictEqual(view(N), '1,3', 'chưa --confirm thì chưa hoàn tác'); await run('--restore', file, '--confirm'); assert.deepStrictEqual(DB, old);
  });
  await test('Chặn gộp nhầm: tên cũ còn hoạt động, tên mới sai chính tả, thiếu tên; kỳ đã đăng ký lại bằng tên mới thì bỏ qua', async () => {
    await assert.rejects(run('--from', A, '--to', B, '--confirm'), /vẫn đang có trong danh mục/); renamedBefore(); await assert.rejects(run('--from', A, '--to', 'Siêu thị Mơi', '--confirm'), /không có trong danh mục/); await assert.rejects(run('--from', A, '--confirm'), /Cần đủ/); assert.deepStrictEqual(writes, []);
    DB.uniformRegistrations.push(reg(4, N), reg(5, A, { periodId: 2 })); DB.uniformRegPeriods.push({ id: 2, name: 'K2' }); const { t } = await run('--from', A, '--to', N, '--confirm'); assert.ok(t.includes('Bỏ qua 1 kỳ') && t.includes('K1'), t); assert.deepStrictEqual(writes, ['uniformRegistrations:5']);
  });
  await test('Siêu thị bị xoá rồi thêm tên mới: phiếu cấp còn tên cũ thì cảnh báo và không ghi', async () => {
    APP.stores = [N, B]; for (const m of [{ uniformIssuances: [{ id: 1, dept: A }] }, { uniformTransfers: [{ id: 1, sourceDept: B, targetDept: A }] }]) { delete DB.uniformIssuances; Object.assign(DB, m); await assert.rejects(run('--from', A, '--to', N, '--confirm'), /sai tồn kho/); assert.ok((await run()).t.includes('lệnh này không sửa được')); } assert.deepStrictEqual(writes, []);
  });
  await test('Bản ghi có sẵn cả hai tên thì bỏ qua cả kỳ; hoàn tác không đủ số thì cảnh báo', async () => {
    renamedBefore(); DB.uniformRegPeriods[0].noMore.lines.push({ dept: N, ...L, qty: 1 }); DB.uniformPeriods.push({ id: 10, name: 'Kỳ cũ', allocations: [{ dept: A }, { dept: N }] }); const { t } = await run('--from', A, '--to', N, '--confirm'); assert.ok(t.includes('Bỏ qua 2 kỳ: ') || (t.includes('K1') && t.includes('Kỳ cũ')), t); assert.deepStrictEqual(writes, []);
    seed(); renamedBefore(); const { r: file } = await run('--from', A, '--to', N, '--confirm'); DB.uniformRegistrations.forEach(r => { if (r.dept === N) r.dept = 'Tên Ba'; }); const back = await run('--restore', file, '--confirm'); assert.ok(back.t.includes('ít hơn dự kiến') && !back.t.includes('✅'), back.t);
  });
  process.chdir(home); fs.rmSync(tmp, { recursive: true }); console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
})();
