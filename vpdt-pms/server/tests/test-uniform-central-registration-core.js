// server/tests/test-uniform-central-registration-core.js
//
// Test THUẦN (không DB/network) cho toàn bộ logic nghiệp vụ của lib/uniformCentralRegistration.js —
// Quy Trình "Đăng Ký & Phân Bổ" MỚI của module Đồng Phục (12/2026, theo yêu cầu người dùng): kho trung
// tâm + kỳ đăng ký kiểu VPP + đối soát/tự động điều chỉnh khi tổng đăng ký vượt tồn kho + phân bổ/xác
// nhận nhận. File này cover riêng các hàm TÍNH TOÁN/VALIDATE thuần (không cần HTTP/mock server) —
// xem tests/test-uniform-registration-flow.js cho luồng HTTP đầy đủ (tạo kỳ -> đăng ký -> đối soát ->
// xác nhận cấp phát -> xác nhận nhận -> vào tồn kho siêu thị).
//
// Chạy: node server/tests/test-uniform-central-registration-core.js
'use strict';
const assert = require('assert');
const uniformReg = require('../lib/uniformCentralRegistration');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`PASS: ${name}`); passed++; }
  catch (err) { console.log(`FAIL: ${name}\n  -> ${err.message}`); failed++; }
}

const HC = { username: 'hc1', name: 'Hành Chính', dept: 'Hành Chính', perms: { uniformManage: true } };
const GD_A = { username: 'gd_a', name: 'GĐ Siêu Thị A', dept: 'Siêu Thị A', perms: { uniformStoreManage: true } };
const REGISTER_ONLY = { username: 'reg_a', name: 'Nhân Viên Đăng Ký A', dept: 'Siêu Thị A', perms: { uniformRegister: true } };
const NO_PERM = { username: 'nobody', name: 'Không Quyền', dept: 'Siêu Thị A', perms: {} };
const CATALOG = [{ id: 1, name: 'Áo Polo', sizes: ['M', 'L', 'XL'] }, { id: 2, name: 'Quần Tây', sizes: ['30', '31'] }];

// ===== Quyền =====
test('canManageUniform: uniformManage/admin true, khác false', () => {
  assert.strictEqual(uniformReg.canManageUniform(HC), true);
  assert.strictEqual(uniformReg.canManageUniform({ perms: { admin: true } }), true);
  assert.strictEqual(uniformReg.canManageUniform(GD_A), false);
});
test('canRegisterUniform: uniformRegister/uniformStoreManage/admin đều true, không quyền false', () => {
  assert.strictEqual(uniformReg.canRegisterUniform(REGISTER_ONLY), true);
  assert.strictEqual(uniformReg.canRegisterUniform(GD_A), true, 'uniformStoreManage tự động có năng lực đăng ký');
  assert.strictEqual(uniformReg.canRegisterUniform(NO_PERM), false);
});

// ===== computeUniformCentralStock =====
test('computeUniformCentralStock: cộng dồn nhiều lần nhập kho, trừ ALLOCATED+RECEIVED, bỏ qua SUBMITTED', () => {
  const stockIns = [
    { name: 'Áo Polo', size: 'L', qty: 50 },
    { name: 'Áo Polo', size: 'L', qty: 30 }
  ];
  const regs = [
    { status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 999 }] }, // KHÔNG được trừ
    { status: 'ALLOCATED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 20 }] },
    { status: 'RECEIVED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 15 }] }
  ];
  const central = uniformReg.computeUniformCentralStock(stockIns, regs);
  const row = central.get('Áo Polo|||L');
  assert.strictEqual(row.stockedIn, 80);
  assert.strictEqual(row.allocated, 35, 'chỉ cộng ALLOCATED+RECEIVED, bỏ qua SUBMITTED');
  assert.strictEqual(row.available, 45);
});

// ===== assertStockInDeletable =====
test('assertStockInDeletable: chặn xoá nếu làm tồn kho trung tâm âm so với đã cam kết', () => {
  const stockIns = [{ id: 1, name: 'Áo Polo', size: 'L', qty: 20 }];
  const regs = [{ status: 'ALLOCATED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 15 }] }];
  assert.throws(() => uniformReg.assertStockInDeletable(stockIns[0], stockIns, regs), /409|tồn kho trung tâm/i);
});
test('assertStockInDeletable: cho phép xoá nếu không làm âm', () => {
  // Xoá dòng #1 (qty 20): tổng nhập kho còn lại 10 (từ dòng #2) — vẫn ĐỦ che phần đã cam kết (5), nên
  // KHÔNG bị chặn. (10 - 5 = 5 >= 0, không âm.)
  const stockIns = [{ id: 1, name: 'Áo Polo', size: 'L', qty: 20 }, { id: 2, name: 'Áo Polo', size: 'L', qty: 10 }];
  const regs = [{ status: 'ALLOCATED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 5 }] }];
  assert.doesNotThrow(() => uniformReg.assertStockInDeletable(stockIns[0], stockIns, regs));
});

// ===== sanitizeRegPeriodCatalogItems =====
test('sanitizeRegPeriodCatalogItems: lọc đúng khớp Danh Mục, bỏ size sai/mặt hàng không có, dedupe', () => {
  const result = uniformReg.sanitizeRegPeriodCatalogItems([
    { name: 'Áo Polo', size: 'L' },
    { name: 'Áo Polo', size: 'XXL' }, // size không có trong catalog -> bỏ
    { name: 'Không Tồn Tại', size: 'M' }, // mặt hàng không có -> bỏ
    { name: 'Áo Polo', size: 'L' } // trùng -> dedupe
  ], CATALOG);
  assert.strictEqual(result.length, 1);
  assert.deepStrictEqual(result[0], { name: 'Áo Polo', size: 'L' });
});

// ===== isUniformRegPeriodClosed =====
test('isUniformRegPeriodClosed: regStatus CLOSED -> true bất kể hạn', () => {
  assert.strictEqual(uniformReg.isUniformRegPeriodClosed({ regStatus: 'CLOSED', regDeadline: '2099-01-01' }), true);
});
test('isUniformRegPeriodClosed: không có hạn, chưa đóng tay -> false (chỉ đóng bằng tay được)', () => {
  assert.strictEqual(uniformReg.isUniformRegPeriodClosed({ regStatus: 'OPEN', regDeadline: '' }), false);
});
test('isUniformRegPeriodClosed: hạn đã qua -> true; hạn chưa tới -> false', () => {
  assert.strictEqual(uniformReg.isUniformRegPeriodClosed({ regStatus: 'OPEN', regDeadline: '2000-01-01' }), true);
  assert.strictEqual(uniformReg.isUniformRegPeriodClosed({ regStatus: 'OPEN', regDeadline: '2099-01-01' }), false);
});

// ===== closeUniformRegPeriod =====
test('closeUniformRegPeriod: chặn không phải uniformManage/admin', () => {
  assert.throws(() => uniformReg.closeUniformRegPeriod(GD_A, { regStatus: 'OPEN' }), /403|quyền/i);
});
test('closeUniformRegPeriod: chặn đóng lần 2', () => {
  assert.throws(() => uniformReg.closeUniformRegPeriod(HC, { regStatus: 'CLOSED' }), /409|đã đóng/i);
});
test('closeUniformRegPeriod: đóng thành công, ghi đủ dấu vết', () => {
  const p = { regStatus: 'OPEN' };
  const updated = uniformReg.closeUniformRegPeriod(HC, p);
  assert.strictEqual(updated.regStatus, 'CLOSED');
  assert.strictEqual(updated.closedBy, 'hc1');
});

// ===== sanitizeRegistrationItems =====
test('sanitizeRegistrationItems: chỉ giữ dòng nằm trong catalogItems của ĐÚNG kỳ (không phải toàn bộ Danh Mục)', () => {
  const period = { catalogItems: [{ name: 'Áo Polo', size: 'L' }] }; // kỳ chỉ mở Áo Polo-L
  const result = uniformReg.sanitizeRegistrationItems([
    { name: 'Áo Polo', size: 'L', qty: 5 },
    { name: 'Quần Tây', size: '30', qty: 3 } // hợp lệ theo Danh Mục nhưng KHÔNG nằm trong catalogItems của kỳ
  ], CATALOG, period);
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].name, 'Áo Polo');
});
test('sanitizeRegistrationItems: không còn dòng nào hợp lệ -> throw 400', () => {
  const period = { catalogItems: [{ name: 'Áo Polo', size: 'L' }] };
  assert.throws(() => uniformReg.sanitizeRegistrationItems([{ name: 'Quần Tây', size: '30', qty: 3 }], CATALOG, period), /400|không có dòng/i);
});

// ===== sanitizeAdjustedItems (LÕI đối soát — không cho tăng vượt gốc) =====
test('sanitizeAdjustedItems: cho phép giảm, CHẶN tăng vượt số đăng ký gốc', () => {
  const original = [{ name: 'Áo Polo', size: 'L', qty: 10 }];
  const result = uniformReg.sanitizeAdjustedItems([{ name: 'Áo Polo', size: 'L', qty: 999 }], original);
  assert.strictEqual(result[0].qty, 10, 'phải bị CLAMP về đúng số gốc, không cho tăng vượt');
});
test('sanitizeAdjustedItems: bỏ qua dòng (name,size) không nằm trong items gốc', () => {
  const original = [{ name: 'Áo Polo', size: 'L', qty: 10 }];
  const result = uniformReg.sanitizeAdjustedItems([{ name: 'Quần Tây', size: '30', qty: 5 }], original);
  assert.strictEqual(result.length, 0, 'không được THÊM dòng mới ngoài items gốc');
});
test('sanitizeAdjustedItems: số 0 bị loại khỏi kết quả (không giữ dòng 0)', () => {
  const original = [{ name: 'Áo Polo', size: 'L', qty: 10 }];
  const result = uniformReg.sanitizeAdjustedItems([{ name: 'Áo Polo', size: 'L', qty: 0 }], original);
  assert.strictEqual(result.length, 0);
});

// ===== prepareSaveAdjustments =====
test('prepareSaveAdjustments: chặn không phải uniformManage/admin', () => {
  assert.throws(() => uniformReg.prepareSaveAdjustments(GD_A, { regStatus: 'CLOSED' }, [], {}), /403|quyền/i);
});
test('prepareSaveAdjustments: kỳ đang mở vẫn điều chỉnh được (v33.66)', () => {
  assert.deepStrictEqual(uniformReg.prepareSaveAdjustments(HC, { regStatus: 'OPEN' }, [{ id: 1, dept: 'A', status: 'SUBMITTED', items: [{ name: 'Áo Polo', size: 'L', qty: 10 }] }], { A: [{ name: 'Áo Polo', size: 'L', qty: 4 }] })[0].adjustedItems, [{ name: 'Áo Polo', size: 'L', qty: 4 }]);
});
test('prepareSaveAdjustments: chỉ áp dụng cho registration SUBMITTED, bỏ qua ALLOCATED/RECEIVED', () => {
  const period = { regStatus: 'CLOSED' };
  const regs = [
    { id: 1, dept: 'A', status: 'SUBMITTED', items: [{ name: 'Áo Polo', size: 'L', qty: 10 }] },
    { id: 2, dept: 'B', status: 'ALLOCATED', items: [{ name: 'Áo Polo', size: 'L', qty: 10 }] }
  ];
  const result = uniformReg.prepareSaveAdjustments(HC, period, regs, { A: [{ name: 'Áo Polo', size: 'L', qty: 5 }], B: [{ name: 'Áo Polo', size: 'L', qty: 999 }] });
  assert.strictEqual(result.length, 1, 'chỉ 1 kết quả cho registration SUBMITTED (id=1)');
  assert.strictEqual(result[0].registrationId, 1);
  assert.strictEqual(result[0].adjustedItems[0].qty, 5);
});

// ===== prepareConfirmAllocation — PHẦN RỦI RO NHẤT (chặn vượt tồn kho trung tâm) =====
test('prepareConfirmAllocation: kỳ đang mở vẫn phân bổ được; số siêu thị vừa sửa khác số đang xem thì dừng (v33.66)', () => {
  const L = { name: 'Áo Polo', size: 'L' }, regs = [{ id: 1, periodId: 1, dept: 'A', status: 'SUBMITTED', items: [{ ...L, qty: 10 }], adjustedItems: [{ ...L, qty: 10 }] }], stock = [{ ...L, qty: 5 }], go = (extra) => uniformReg.prepareConfirmAllocation(HC, { id: 1, regStatus: 'OPEN' }, stock, regs, ['A'], extra);
  assert.strictEqual(go().shortages.length, 1);
  const r = go({ adjustments: { A: [{ ...L, qty: 5 }] }, seen: { A: { 'Áo Polo|||L': 10 } } }); assert.strictEqual(r.shortages.length, 0); assert.strictEqual(r.toAllocate[0].adjustedItems[0].qty, 5); assert.strictEqual(regs[0].adjustedItems[0].qty, 10);
  assert.throws(() => go({ seen: { A: { 'Áo Polo|||L': 8 } } }), /vừa sửa đăng ký/);
});
test('Mở lại, sửa kỳ: quyền, trạng thái, hạn mới không được ở quá khứ (v33.66)', () => {
  const p = { regStatus: 'CLOSED', regDeadline: '2020-01-01', allocatedAt: 'x', closedBy: 'hc' };
  assert.throws(() => uniformReg.reopenUniformRegPeriod(GD_A, { ...p }), /quyền/); assert.throws(() => uniformReg.reopenUniformRegPeriod(HC, { regStatus: 'OPEN' }), /đang mở/);
  assert.throws(() => uniformReg.reopenUniformRegPeriod(HC, { ...p }, '2020-01-02'), /hôm nay/); assert.throws(() => uniformReg.reopenUniformRegPeriod(HC, { ...p }, 'abc'), /không hợp lệ/);
  const r = uniformReg.reopenUniformRegPeriod(HC, p, ''); assert.strictEqual(uniformReg.isUniformRegPeriodClosed(r), false); assert.strictEqual(r.allocatedAt, 'x'); assert.strictEqual(r.editHistory[0].action, 'REOPEN');
  assert.throws(() => uniformReg.updateUniformRegPeriod(HC, { regStatus: 'CLOSED' }, { name: 'x' }, [], []), /Mở Lại Kỳ/); assert.throws(() => uniformReg.updateUniformRegPeriod(GD_A, { regStatus: 'OPEN' }, { name: 'x' }, [], []), /quyền/);
});
test('Phân bổ tiếp: đúng số còn thiếu, không vượt kho, không cấp hai lần (v33.66)', () => {
  const L = { name: 'Áo Polo', size: 'L' }, P = { id: 1, name: 'K' }, base = (o) => ({ id: 1, periodId: 1, dept: 'A', status: 'ALLOCATED', items: [{ ...L, qty: 10 }], adjustedItems: [{ ...L, qty: 6 }], creator: 'a', ...o }), row = (qty, o) => [{ dept: 'A', ...L, qty, ...o }], stock = [{ ...L, qty: 9 }];
  const miss = (l) => uniformReg.shortfallOf(l).map(x => x.missing).join();
  assert.strictEqual(miss([base()]), '4'); assert.strictEqual(miss([base({ status: 'SUBMITTED' })]), ''); assert.strictEqual(miss([base({ adjustedItems: [] })]), '10');
  assert.strictEqual(miss([base({ status: 'RECEIVED', receivedItems: [{ ...L, qty: 5 }], discrepancyStatus: 'OPEN' })]), '4'); assert.strictEqual(miss([base({ status: 'RECEIVED', receivedItems: [{ ...L, qty: 5 }], discrepancyStatus: 'RESOLVED' })]), '5');
  const more = (rows, regs = [base()], who = HC) => uniformReg.prepareMoreAllocation(who, P, stock, regs, rows);
  assert.throws(() => more(row(1), undefined, GD_A), /quyền/); for (const bad of [[], row(0)]) assert.throws(() => more(bad), /ít nhất một/); for (const bad of [-1, 1.5, 'abc']) assert.throws(() => more(row(bad)), /số nguyên/);
  assert.throws(() => more(row(5)), /chỉ còn thiếu 4/); assert.throws(() => more(row(4)), /vượt tồn kho/); assert.throws(() => more([...row(1), ...row(1)]), /còn thiếu/); assert.throws(() => more(row(1, { dept: 'B' })), /còn thiếu 0/);
  const [r] = more(row(3)); assert.deepStrictEqual([r.supplementOf, r.round, r.status, r.items[0].qty, r.adjustedItems[0].qty], [1, 2, 'ALLOCATED', 4, 3]);
  assert.strictEqual(miss([base(), r]), '1'); assert.strictEqual(uniformReg.computeUniformCentralStock(stock, [base(), r]).get('Áo Polo|||L').available, 0); assert.throws(() => more(row(1), [base(), r]), /vượt tồn kho/);
});
test('Không phân bổ thêm: chốt từng siêu thị, không cấp thêm được nữa, thiếu thêm thì hiện phần chênh, cho phân bổ lại (v33.70)', () => {
  const L = { name: 'Áo Polo', size: 'L' }, reg = (id, dept, given, o) => ({ id, periodId: 1, dept, status: 'ALLOCATED', items: [{ ...L, qty: 10 }], adjustedItems: [{ ...L, qty: given }], creator: 'a', ...o }), regs = [reg(1, 'A', 6), reg(2, 'B', 7)], P = { id: 1, name: 'K' };
  const open = (rs = regs) => uniformReg.openShortfall(P, rs).map(x => `${x.dept}${x.missing}`).join(), stop = (b, who = HC) => uniformReg.setNoMoreAllocation(who, P, regs, b);
  assert.throws(() => stop({ depts: ['A'] }, GD_A), /quyền/); assert.throws(() => stop({}), /ít nhất một/); assert.throws(() => stop({ depts: ['C'] }), /không còn thiếu/); assert.throws(() => stop({ depts: ['A'], resume: true }), /chưa được chốt/); assert.strictEqual(P.noMore, undefined);
  stop({ depts: ['A'], note: ' Hết hàng ' }); assert.strictEqual(open(), 'B3'); assert.deepStrictEqual([P.noMore.lines[0].note, P.noMore.lines[0].by, P.noMore.lines[0].qty], ['Hết hàng', HC.username, 4]); assert.deepStrictEqual([P.editHistory[0].action, P.editHistory[0].depts.join()], ['STOP_MORE', 'A']); assert.throws(() => stop({ depts: ['A'] }), /không còn thiếu/);
  assert.throws(() => uniformReg.prepareMoreAllocation(HC, P, [{ ...L, qty: 99 }], regs, [{ dept: 'A', ...L, qty: 1 }]), /chỉ còn thiếu 0/); assert.strictEqual(uniformReg.prepareMoreAllocation(HC, P, [{ ...L, qty: 99 }], regs, [{ dept: 'B', ...L, qty: 3 }]).length, 1);
  const hurt = [reg(1, 'A', 6, { status: 'RECEIVED', receivedItems: [{ ...L, qty: 5 }], discrepancyStatus: 'RESOLVED' }), regs[1]]; assert.strictEqual(open(hurt), 'A1,B3', 'nhận hỏng 1 thì chỉ còn 1 phải xử lý');
  stop({ depts: ['B'] }, { ...HC, username: 'hc2', name: 'Người Hai' }); assert.deepStrictEqual(P.noMore.lines.map(x => `${x.dept}:${x.by}:${x.note}`), [`A:${HC.username}:Hết hàng`, 'B:hc2:'], 'chốt siêu thị sau không mất lý do của siêu thị trước'); assert.strictEqual(open(), ''); assert.ok(/Còn thiếu hàng: không có/.test(uniformReg.lateRegistrationNotice(P, [...regs, { dept: 'C', status: 'SUBMITTED', items: [] }], 'C', [{ username: 'hc', perms: { uniformManage: true } }]).message));
  const see = (u) => Object.keys(require('../lib/recordViewScope').filterUniformRegPeriodsForUser([P], u)[0]).join(); assert.strictEqual(see(GD_A), 'id,name', 'siêu thị không nhận số thiếu, lý do nội bộ'); assert.ok(see(HC).includes('noMore'));
  stop({ depts: ['A'], resume: true }); assert.strictEqual(open(), 'A4'); stop({ depts: ['B'], resume: true }); assert.strictEqual(P.noMore, null);
  const { validateAndPrepareCreate } = require('../lib/createValidation'), made = validateAndPrepareCreate('uniformRegPeriods', { name: 'K', catalogItems: [L], noMore: { lines: [] }, editHistory: [1] }, HC, [], { uniformCatalog: [{ id: 1, name: 'Áo Polo', sizes: ['L'] }], users: [], depts: [], stores: [] }); assert.deepStrictEqual([made.noMore, made.editHistory], [undefined, undefined]);
});
test('Đăng ký gửi kèm supplementOf, round, status thì bị bỏ; hai dòng trùng được gộp (v33.66)', () => {
  const { validateAndPrepareCreate } = require('../lib/createValidation'), L = { name: 'Áo Polo', size: 'L' };
  const r = validateAndPrepareCreate('uniformRegistrations', { periodId: 1, items: [{ ...L, qty: 3 }, { ...L, qty: 4 }], supplementOf: 9, round: 5, status: 'ALLOCATED', allocatedBy: 'x' }, GD_A, [], { uniformRegPeriods: [{ id: 1, name: 'K', regStatus: 'OPEN', catalogItems: [L] }], uniformCatalog: [{ id: 1, name: 'Áo Polo', sizes: ['L'] }], users: [], depts: [], stores: [GD_A.dept] });
  assert.deepStrictEqual([r.supplementOf, r.round, r.status, r.items.length, r.items[0].qty], [undefined, undefined, 'SUBMITTED', 1, 7]);
  assert.strictEqual(uniformReg.sanitizeAdjustedItems([{ ...L, qty: 9 }], [{ ...L, qty: 3 }, { ...L, qty: 4 }])[0].qty, 7); assert.deepStrictEqual(uniformReg.sanitizeAdjustedItems([{ ...L, qty: 7 }, { ...L, qty: 7 }], [{ ...L, qty: 7 }]), [{ ...L, qty: 7 }]);
});
test('Báo Hành Chính khi có siêu thị đăng ký vào kỳ đã phân bổ một phần (v33.66)', () => {
  const I = [{ name: 'Áo', size: 'L', qty: 2 }], users = [{ username: 'hc', perms: { uniformManage: true } }, { username: 'off', active: false, perms: { uniformManage: true } }, { username: 'ad', perms: { admin: true } }], B = { dept: 'B', status: 'SUBMITTED', items: I };
  assert.strictEqual(uniformReg.lateRegistrationNotice({ name: 'K' }, [B], 'B', users), null);
  const n = uniformReg.lateRegistrationNotice({ name: 'K' }, [{ id: 1, dept: 'A', status: 'ALLOCATED', items: I, adjustedItems: [] }, B], 'B', users); assert.deepStrictEqual(n.to, ['hc']); assert.ok(/chờ phân bổ: B\. Đã phân bổ: A\. Còn thiếu hàng: A/.test(n.message), n.message);
  assert.deepStrictEqual(uniformReg.lateRegistrationNotice({ name: 'K' }, [{ id: 1, dept: 'A', status: 'RECEIVED', items: I, adjustedItems: I }, B], 'B', users.slice(1)).to, ['ad']);
});
test('prepareConfirmAllocation: chặn nếu không còn registration SUBMITTED nào', () => {
  assert.throws(() => uniformReg.prepareConfirmAllocation(HC, { id: 1, regStatus: 'CLOSED' }, [], []), /409|Không có đăng ký/i);
});
test('prepareConfirmAllocation: ĐỦ tồn kho -> shortages rỗng', () => {
  const period = { id: 1, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 100 }];
  const regs = [{ id: 10, periodId: 1, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 30 }] }];
  const { toAllocate, shortages } = uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs);
  assert.strictEqual(toAllocate.length, 1);
  assert.strictEqual(shortages.length, 0);
});
test('prepareConfirmAllocation: THIẾU tồn kho -> báo đúng dòng/số lượng thiếu, KHÔNG trả về cho phép ghi', () => {
  const period = { id: 1, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 20 }];
  const regs = [
    { id: 10, periodId: 1, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 15 }] },
    { id: 11, periodId: 1, dept: 'B', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] }
  ];
  const { shortages } = uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs);
  assert.strictEqual(shortages.length, 1);
  assert.strictEqual(shortages[0].demand, 25);
  assert.strictEqual(shortages[0].available, 20);
});
test('prepareConfirmAllocation: tồn kho trung tâm phải trừ đúng phần ĐÃ cam kết ở KỲ KHÁC (toàn cục, không riêng từng kỳ)', () => {
  const period = { id: 2, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 50 }];
  const regs = [
    { id: 1, periodId: 1, dept: 'Z', status: 'ALLOCATED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 40 }] }, // kỳ KHÁC, đã cam kết
    { id: 20, periodId: 2, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 15 }] } // kỳ ĐANG xét
  ];
  const { shortages } = uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs);
  assert.strictEqual(shortages.length, 1, 'kho còn 10 (50-40) nhưng cần 15 -> phải báo thiếu, không được bỏ qua cam kết ở kỳ khác');
  assert.strictEqual(shortages[0].available, 10);
});
// ===== prepareConfirmAllocation — selectedDepts (12/2026, "phân bổ từng siêu thị hoặc toàn siêu thị,
// siêu thị thiếu hàng để đợt sau") =====
test('prepareConfirmAllocation: KHÔNG truyền selectedDepts -> hành vi CŨ, xác nhận TẤT CẢ siêu thị SUBMITTED', () => {
  const period = { id: 1, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 100 }];
  const regs = [
    { id: 10, periodId: 1, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] },
    { id: 11, periodId: 1, dept: 'B', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] }
  ];
  const { toAllocate } = uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs);
  assert.strictEqual(toAllocate.length, 2, 'không truyền selectedDepts phải lấy đủ cả A lẫn B như cũ');
});
test('prepareConfirmAllocation: truyền selectedDepts=[A] -> CHỈ xác nhận A, B vẫn giữ nguyên SUBMITTED (để đợt sau)', () => {
  const period = { id: 1, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 100 }];
  const regs = [
    { id: 10, periodId: 1, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] },
    { id: 11, periodId: 1, dept: 'B', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] }
  ];
  const { toAllocate } = uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs, ['A']);
  assert.strictEqual(toAllocate.length, 1);
  assert.strictEqual(toAllocate[0].dept, 'A');
});
test('prepareConfirmAllocation: thiếu hàng chỉ tính trên các siêu thị ĐƯỢC CHỌN, không tính siêu thị bị loại ra', () => {
  // Kho chỉ đủ cho A (10) — nếu B (20) bị tính gộp sẽ báo thiếu oan, nhưng B không được chọn lần này.
  const period = { id: 1, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 10 }];
  const regs = [
    { id: 10, periodId: 1, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] },
    { id: 11, periodId: 1, dept: 'B', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 20 }] }
  ];
  const { toAllocate, shortages } = uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs, ['A']);
  assert.strictEqual(toAllocate.length, 1);
  assert.strictEqual(shortages.length, 0, 'chỉ xác nhận A (đủ 10/10) -> không được báo thiếu vì B (chưa chọn) cần 20');
});
test('prepareConfirmAllocation: selectedDepts chọn siêu thị KHÔNG có đăng ký SUBMITTED nào -> báo lỗi rõ ràng', () => {
  const period = { id: 1, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 100 }];
  const regs = [{ id: 10, periodId: 1, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] }];
  assert.throws(() => uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs, ['C']), /Siêu thị "C"|không có đăng ký/i);
});
test('prepareConfirmAllocation: selectedDepts rỗng [] -> báo lỗi "chọn ít nhất 1 siêu thị", không ghi gì', () => {
  const period = { id: 1, regStatus: 'CLOSED' };
  const stockIns = [{ name: 'Áo Polo', size: 'L', qty: 100 }];
  const regs = [{ id: 10, periodId: 1, dept: 'A', status: 'SUBMITTED', adjustedItems: [{ name: 'Áo Polo', size: 'L', qty: 10 }] }];
  assert.throws(() => uniformReg.prepareConfirmAllocation(HC, period, stockIns, regs, []), /chọn ít nhất 1 siêu thị/i);
});

test('formatShortageMessage: liệt kê đủ tên/size/demand/available', () => {
  const msg = uniformReg.formatShortageMessage([{ name: 'Áo Polo', size: 'L', demand: 25, available: 20 }]);
  assert.ok(msg.includes('Áo Polo') && msg.includes('25') && msg.includes('20'));
});

// ===== receiveUniformRegistration =====
test('receiveUniformRegistration: chặn không phải uniformStoreManage/admin', () => {
  assert.throws(() => uniformReg.receiveUniformRegistration(REGISTER_ONLY, { dept: 'Siêu Thị A', status: 'ALLOCATED' }), /403|quyền/i);
});
test('receiveUniformRegistration: chặn khác siêu thị', () => {
  const otherStore = { username: 'gd_b', dept: 'Siêu Thị B', perms: { uniformStoreManage: true } };
  assert.throws(() => uniformReg.receiveUniformRegistration(otherStore, { dept: 'Siêu Thị A', status: 'ALLOCATED' }), /403|siêu thị mình/i);
});
test('receiveUniformRegistration: chặn khi còn SUBMITTED (chưa được cấp phát)', () => {
  assert.throws(() => uniformReg.receiveUniformRegistration(GD_A, { dept: 'Siêu Thị A', status: 'SUBMITTED' }), /409|chưa được.*xác nhận cấp phát/i);
});
test('receiveUniformRegistration: chặn gọi lại lần 2 (đã RECEIVED)', () => {
  assert.throws(() => uniformReg.receiveUniformRegistration(GD_A, { dept: 'Siêu Thị A', status: 'RECEIVED' }), /409|trước đó/i);
});
test('receiveUniformRegistration: ALLOCATED -> RECEIVED thành công, ghi đủ dấu vết', () => {
  const reg = { dept: 'Siêu Thị A', status: 'ALLOCATED' };
  const updated = uniformReg.receiveUniformRegistration(GD_A, reg);
  assert.strictEqual(updated.status, 'RECEIVED');
  assert.strictEqual(updated.receivedBy, 'gd_a');
  assert.ok(updated.receivedAt);
});

test('Đăng ký thêm (v33.74): chỉ khi kỳ cho phép và phiếu trước đã phân bổ; bắt buộc lý do; đợt tăng dần; không giả được đợt', () => {
  const { validateAndPrepareCreate } = require('../lib/createValidation'), X = { name: 'Áo', size: 'L' }, dept = GD_A.dept, cat = [{ name: 'Áo', sizes: ['L'] }], old = (o) => ({ id: 1, periodId: 1, dept, items: [{ ...X, qty: 5 }], adjustedItems: [{ ...X, qty: 5 }], status: 'RECEIVED', ...o });
  const go = (own, allowExtra, o) => validateAndPrepareCreate('uniformRegistrations', { periodId: 1, items: [{ ...X, qty: 2 }], extraReason: ' Tuyển thêm ', extraRound: 9, ...o }, GD_A, own, { uniformRegPeriods: [{ id: 1, name: 'K', regStatus: 'OPEN', allowExtra, catalogItems: [X] }], uniformCatalog: cat });
  const first = go([], true); assert.deepStrictEqual([first.extraRound, first.extraReason], [undefined, undefined]);
  assert.throws(() => go([old()], false), /không cho đăng ký thêm/); assert.throws(() => go([old({ status: 'SUBMITTED' })], true), /đã có đăng ký/); assert.throws(() => go([old()], true, { extraReason: '  ' }), /lý do/);
  const r = go([old()], true); assert.deepStrictEqual([r.extraRound, r.extraReason, r.status, r.dept], [2, 'Tuyển thêm', 'SUBMITTED', dept]);
  assert.strictEqual(go([old(), old({ id: 2, extraRound: 2 }), old({ id: 3, supplementOf: 1, round: 2 })], true).extraRound, 3); assert.throws(() => go([old(), old({ id: 2, extraRound: 2, status: 'SUBMITTED' })], true), /đã có đăng ký/);
  assert.strictEqual(go([old({ dept: 'Khác', status: 'SUBMITTED' })], false).extraRound, undefined, 'siêu thị khác không ảnh hưởng');
});
test('Đăng ký thêm (v33.74): số thiếu tính gộp, phân bổ tiếp không tính trùng, kho siêu thị nhận từng phiếu riêng, khôi phục không đụng nhau', () => {
  const X = { name: 'Áo', size: 'L' }, P = { id: 1, name: 'K' }, r = (id, reg, given, o = {}) => ({ id, periodId: 1, dept: 'A', items: [{ ...X, qty: reg }], adjustedItems: [{ ...X, qty: given }], status: 'ALLOCATED', ...o }), miss = (l) => uniformReg.shortfallOf(l).map(x => `${x.registered}/${x.given}/${x.missing}`).join();
  const a = r(1, 10, 7), b = r(2, 5, 3, { extraRound: 2 }); assert.strictEqual(miss([a, b]), '15/10/5'); assert.strictEqual(miss([a, { ...b, status: 'SUBMITTED' }]), '10/7/3');
  const [m] = uniformReg.prepareMoreAllocation(HC, P, [{ ...X, qty: 100 }], [a, b], [{ dept: 'A', ...X, qty: 5 }]); assert.deepStrictEqual([m.supplementOf, m.round, m.adjustedItems[0].qty], [1, 2, 5]); assert.strictEqual(miss([a, b, m]), '');
  assert.strictEqual(uniformReg.isStockedIn([{ dept: 'A' }], a), true); assert.strictEqual(uniformReg.isStockedIn([{ dept: 'A' }], b), false); assert.strictEqual(uniformReg.isStockedIn([{ dept: 'A', regId: 2 }], b), true); assert.strictEqual(uniformReg.isStockedIn([{ dept: 'A', regId: 2 }], a), false);
  const w = { status: 'SUBMITTED' }; assert.strictEqual(uniformReg.clashOnRestore(a, [b]), false); assert.strictEqual(uniformReg.clashOnRestore(b, [a, { ...b, id: 5 }]), true); assert.strictEqual(uniformReg.clashOnRestore({ ...a, ...w }, [{ ...b, ...w }]), true); assert.strictEqual(uniformReg.clashOnRestore(m, [a]), false);
  const p = { regStatus: 'CLOSED' }; uniformReg.reopenUniformRegPeriod(HC, p, ''); assert.strictEqual(p.allowExtra, false); p.regStatus = 'CLOSED'; uniformReg.reopenUniformRegPeriod(HC, p, '', true); assert.strictEqual(p.allowExtra, true);
  const n = uniformReg.lateRegistrationNotice(P, [a, { ...b, ...w }], 'A', [HC], { extraRound: 2, extraReason: 'Tuyển thêm' }); assert.ok(/đăng ký thêm đồng phục đợt 2/.test(n.title) && /Lý do: Tuyển thêm/.test(n.message));
});

console.log(`\n==== ${passed}/${passed + failed} scenario(s) passed ====`);
if (failed > 0) process.exit(1);
