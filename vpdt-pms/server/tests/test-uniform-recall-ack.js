// tests/test-uniform-recall-ack.js — "Phiếu Thu Hồi Đồng Phục Từ Nhân Viên" (12/2026, theo yêu cầu
// người dùng "làm thêm Phiếu Thu Hồi Đồng Phục Từ Nhân Viên" + "cho vào tab xác nhận/thu hồi của nhân
// viên cho dễ"): mirror CHÍNH XÁC khuôn tests/test-uniform-ack.js (gọi THẲNG hàm thật ở
// lib/recordActions.js, không cần DB/Playwright). Xác nhận:
//   1) buildUniformStockAdjustment() với source='EMPLOYEE' tự gán ackStatus='PENDING_ACK' ngay khi thu
//      hồi (nguồn='STOCK' KHÔNG có field này).
//   2) acknowledgeUniformStockAdjustment(): chỉ đúng employeeUsername mới tự xác nhận được; chặn ack
//      lần 2; chặn nếu áp dụng cho source='STOCK' (không có nhân viên nào); Giám Đốc Siêu Thị xác nhận
//      HỘ được khi nhân viên đã nghỉ việc, và (v33.73) cả khi còn làm nếu thu hồi đồ còn tốt; hỏng, hủy, mất thì không.
'use strict';
const assert = require('assert');
const recordActions = require('../lib/recordActions');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); console.log(`  ✅ ${name}`); pass++; }
  catch (err) { console.error(`  ❌ ${name}\n     ${err.message}`); fail++; }
}

const GD = { username: 'gd1', name: 'Giám Đốc Siêu Thị', dept: 'Siêu Thị Hội An', perms: { uniformStoreManage: true } };
const EMP1 = { username: 'nv1', name: 'Nhân Viên Một', dept: 'Siêu Thị Hội An', active: true };
const EMP2 = { username: 'nv2', name: 'Nhân Viên Hai', dept: 'Siêu Thị Hội An', active: true };

function freshIssuanceOf(employee, qty) {
  const catalogPeriod = {
    id: 1, approvalStatus: 'APPROVED',
    allocations: [{ id: 1, dept: 'Siêu Thị Hội An', status: 'CONFIRMED', items: [{ name: 'Áo đồng phục nam', size: 'M', qty: 100 }] }]
  };
  return recordActions.buildUniformIssuance(
    GD, { employeeUsername: employee.username, items: [{ name: 'Áo đồng phục nam', size: 'M', qty }] },
    [catalogPeriod], [], [], [EMP1, EMP2], []
  );
}

function freshRecallFrom(employee, allIssuancesOfStore, allAdjustmentsOfStore) {
  const approvedPeriod = {
    id: 1, approvalStatus: 'APPROVED',
    allocations: [{ id: 1, dept: 'Siêu Thị Hội An', status: 'CONFIRMED', items: [{ name: 'Áo đồng phục nam', size: 'M', qty: 100 }] }]
  };
  return recordActions.buildUniformStockAdjustment(
    GD, { source: 'EMPLOYEE', outcome: 'TON', employeeUsername: employee.username, itemName: 'Áo đồng phục nam', size: 'M', qty: 1, reason: 'Nghỉ việc, trả lại đồ' },
    [approvedPeriod], allIssuancesOfStore, allAdjustmentsOfStore, [EMP1, EMP2], []
  );
}

check('buildUniformStockAdjustment() source=EMPLOYEE: mặc định ackStatus = PENDING_ACK ngay khi thu hồi', () => {
  const issuance = freshIssuanceOf(EMP1, 1);
  const recall = freshRecallFrom(EMP1, [issuance], []);
  assert.strictEqual(recall.ackStatus, 'PENDING_ACK');
  assert.strictEqual(recall.ackAt, null);
  assert.strictEqual(recall.ackByName, null);
  assert.strictEqual(recall.employeeUsername, 'nv1');
});

check('Giám đốc tự xác nhận lúc tạo (v33.68): thu hồi được với mọi nhân viên; hỏng, hủy, mất chỉ khi tài khoản đã khoá; ghi rõ ai xác nhận', () => {
  const issuance = freshIssuanceOf(EMP1, 3), go = (o, emp = EMP1) => recordActions.buildUniformStockAdjustment(GD, { source: 'EMPLOYEE', outcome: 'TON', issuanceId: issuance.id, items: [{ name: 'Áo đồng phục nam', size: 'M', qty: 1 }], reason: 'Nghỉ việc', ...o }, [], [issuance], [], [emp, EMP2], []);
  const r = go({ selfConfirm: true }); assert.deepStrictEqual([r.ackStatus, r.ackAt, r.ackByName, r.selfConfirmed], ['ACKNOWLEDGED', r.createdAt, 'Giám Đốc Siêu Thị (giám đốc tự xác nhận)', true]);
  assert.throws(() => recordActions.acknowledgeUniformStockAdjustment(EMP1, r, [EMP1]), /xác nhận trước đó/);
  for (const v of [undefined, false, 'true', 1]) assert.strictEqual(go({ selfConfirm: v }).ackStatus, 'PENDING_ACK');
  for (const outcome of ['HONG', 'HUY', 'MAT']) { assert.throws(() => go({ selfConfirm: true, outcome }), /phải tự xác nhận/); assert.strictEqual(go({ selfConfirm: true, outcome }, { ...EMP1, active: false }).ackStatus, 'ACKNOWLEDGED'); }
});

check('buildUniformStockAdjustment() source=STOCK: KHÔNG có field ackStatus (không liên quan nhân viên nào)', () => {
  const stockAdj = recordActions.buildUniformStockAdjustment(
    GD, { source: 'STOCK', outcome: 'HONG', itemName: 'Áo đồng phục nam', size: 'M', qty: 1, reason: 'Ố vàng' },
    [{ id: 1, approvalStatus: 'APPROVED', allocations: [{ id: 1, dept: 'Siêu Thị Hội An', status: 'CONFIRMED', items: [{ name: 'Áo đồng phục nam', size: 'M', qty: 100 }] }] }],
    [], [], [EMP1, EMP2], []
  );
  assert.strictEqual(stockAdj.ackStatus, undefined, 'source=STOCK không được có ackStatus');
});

check('acknowledgeUniformStockAdjustment(): chặn áp dụng cho bản ghi source=STOCK (400)', () => {
  const stockAdj = { id: 99, source: 'STOCK', itemName: 'Áo đồng phục nam', size: 'M', qty: 1 };
  assert.throws(() => recordActions.acknowledgeUniformStockAdjustment(EMP1, stockAdj, [EMP1, EMP2]), /thu hồi từ nhân viên/i);
});

check('acknowledgeUniformStockAdjustment(): nhân viên KHÁC (không phải người bị thu hồi) bị chặn 403', () => {
  const issuance = freshIssuanceOf(EMP1, 1);
  const recall = freshRecallFrom(EMP1, [issuance], []);
  assert.throws(() => recordActions.acknowledgeUniformStockAdjustment(EMP2, recall, [EMP1, EMP2]), /chính mình/i);
});

check('acknowledgeUniformStockAdjustment(): đúng nhân viên bị thu hồi -> ack thành công, ackStatus = ACKNOWLEDGED', () => {
  const issuance = freshIssuanceOf(EMP1, 1);
  const recall = freshRecallFrom(EMP1, [issuance], []);
  const updated = recordActions.acknowledgeUniformStockAdjustment(EMP1, recall, [EMP1, EMP2]);
  assert.strictEqual(updated.ackStatus, 'ACKNOWLEDGED');
  assert.ok(updated.ackAt);
  assert.strictEqual(updated.ackByName, 'Nhân Viên Một');
});

check('acknowledgeUniformStockAdjustment(): ack 2 lần bị chặn 409', () => {
  const issuance = freshIssuanceOf(EMP1, 1);
  const recall = freshRecallFrom(EMP1, [issuance], []);
  recordActions.acknowledgeUniformStockAdjustment(EMP1, recall, [EMP1, EMP2]);
  assert.throws(() => recordActions.acknowledgeUniformStockAdjustment(EMP1, recall, [EMP1, EMP2]), /đã được xác nhận trước đó/i);
});

check('Giám đốc xác nhận phiếu đang chờ khi nhân viên còn làm (v33.73): thu hồi đồ tốt thì được; hỏng, hủy, mất hoặc siêu thị khác thì không', () => {
  const issuance = freshIssuanceOf(EMP1, 1), recall = freshRecallFrom(EMP1, [issuance], []);
  for (const outcome of ['HONG', 'HUY', 'MAT', undefined]) assert.throws(() => recordActions.acknowledgeUniformStockAdjustment(GD, { ...recall, outcome }, [EMP1, EMP2]), /vẫn đang hoạt động/i);
  assert.throws(() => recordActions.acknowledgeUniformStockAdjustment({ ...GD, dept: 'Siêu Thị Khác' }, { ...recall }, [EMP1, EMP2]), /siêu thị mình/);
  assert.throws(() => recordActions.acknowledgeUniformStockAdjustment({ ...GD, perms: { uniformManage: true } }, { ...recall }, [EMP1, EMP2]), /chính mình/);
  const r = recordActions.acknowledgeUniformStockAdjustment(GD, recall, [EMP1, EMP2]); assert.deepStrictEqual([r.ackStatus, r.ackByName, r.selfConfirmed], ['ACKNOWLEDGED', 'Giám Đốc Siêu Thị (giám đốc tự xác nhận)', true]);
});

check('LỖI ĐÃ VÁ: Giám Đốc Siêu Thị xác nhận hộ khi nhân viên đã NGHỈ VIỆC (active:false) -> thành công', () => {
  const inactiveEmp = { ...EMP1, active: false };
  const issuance = freshIssuanceOf(EMP1, 1);
  const recall = freshRecallFrom(EMP1, [issuance], []);
  const updated = recordActions.acknowledgeUniformStockAdjustment(GD, recall, [inactiveEmp, EMP2]);
  assert.strictEqual(updated.ackStatus, 'ACKNOWLEDGED');
  assert.ok(updated.ackByName.includes('xác nhận hộ'));
});

check('acknowledgeUniformStockAdjustment(): quản lý kho siêu thị KHÁC không xác nhận hộ được (403)', () => {
  const GD_KHAC = { username: 'gd2', name: 'GĐ Khác', dept: 'Siêu Thị Đà Nẵng', perms: { uniformStoreManage: true } };
  const inactiveEmp = { ...EMP1, active: false };
  const issuance = freshIssuanceOf(EMP1, 1);
  const recall = freshRecallFrom(EMP1, [issuance], []);
  assert.throws(() => recordActions.acknowledgeUniformStockAdjustment(GD_KHAC, recall, [inactiveEmp, EMP2]), /siêu thị mình/i);
});

console.log(`\n=== test-uniform-recall-ack.js: ${pass} pass, ${fail} fail ===`);
if (fail > 0) process.exit(1);
