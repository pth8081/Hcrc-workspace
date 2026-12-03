// server/tests/test-vpp-register-other-dept.js
//
// Test cho tính năng "Đăng Ký VPP Hộ Phòng Ban Khác" (12/2026, theo yêu cầu người dùng: "tôi muốn đăng
// ký hộ phòng ban khác thì tôi xử lý ntn") — quyền mới user.perms.vppRegisterOtherDept {all, depts[]}
// (CÙNG khuôn shelfReportView/kiemKeConfirmDo). Trước đây CREATE_MODULE_CONFIGS.vppRegistrations có
// forceOwnDept:true + getScope rỗng (lib/createValidation.js) — record.dept LUÔN ép = user.dept, không
// ai (kể cả admin) đăng ký hộ được phòng khác. Nay forceOwnDept:false + getScope đọc đúng quyền mới, để
// payload.dept (client gửi) quyết định dept cuối cùng, gác qua scopeAllows() y hệt mọi module
// forceOwnDept:false khác trong hệ thống.
//
// validateAndPrepareCreate()/scopeAllows() đều THUẦN (không đụng DB/network) — gọi thẳng.
//
// Chạy: node server/tests/test-vpp-register-other-dept.js
'use strict';
const assert = require('assert');
const { validateAndPrepareCreate, scopeAllows, CreateError } = require('../lib/createValidation');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log(`PASS: ${name}`); passed++; }
  catch (err) { console.log(`FAIL: ${name}\n  -> ${err.message}`); failed++; }
}

const PERIOD = { id: 1, code: 'VPP-2026-01', name: 'Kỳ 1/2026', status: 'OPEN', endDate: '2099-12-31', catalogItems: [{ name: 'Bút bi', unit: 'Cái', code: 'IT01', price: 5000 }] };
const APP_DATA = { formTemplates: {}, vppPeriods: [PERIOD], vppExcludedJobTitles: [] };

function makeUser(overrides) {
  return Object.assign({ username: 'nv1', name: 'Nhân Viên 1', dept: 'Phòng Kinh Doanh', jobTitle: 'Nhân viên', perms: { vppRegisterCreate: true } }, overrides);
}
function makePayload(dept) {
  return { periodId: PERIOD.id, dept, items: [{ name: 'Bút bi', qty: 2 }], createdAt: '03/12/2026 10:00:00' };
}

test('Người KHÔNG có vppRegisterOtherDept: đăng ký cho ĐÚNG phòng mình -> thành công, record.dept = phòng mình (hành vi gốc, không đổi)', () => {
  const user = makeUser();
  const rec = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Kinh Doanh'), user, [], APP_DATA);
  assert.strictEqual(rec.dept, 'Phòng Kinh Doanh');
});

test('Người KHÔNG có vppRegisterOtherDept: đăng ký cho phòng KHÁC -> 403, không lách được qua payload thô', () => {
  const user = makeUser();
  assert.throws(() => validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Nhân Sự'), user, [], APP_DATA),
    (err) => err instanceof CreateError && err.status === 403);
});

test('Người được cấp vppRegisterOtherDept {depts:["Phòng Nhân Sự"]}: đăng ký cho ĐÚNG phòng được cấp -> thành công', () => {
  const user = makeUser({ perms: { vppRegisterCreate: true, vppRegisterOtherDept: { depts: ['Phòng Nhân Sự'] } } });
  const rec = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Nhân Sự'), user, [], APP_DATA);
  assert.strictEqual(rec.dept, 'Phòng Nhân Sự');
});

test('Người được cấp vppRegisterOtherDept {depts:["Phòng Nhân Sự"]}: vẫn đăng ký được cho ĐÚNG phòng mình (không bị quyền mới thu hẹp lại)', () => {
  const user = makeUser({ perms: { vppRegisterCreate: true, vppRegisterOtherDept: { depts: ['Phòng Nhân Sự'] } } });
  const rec = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Kinh Doanh'), user, [], APP_DATA);
  assert.strictEqual(rec.dept, 'Phòng Kinh Doanh');
});

test('Người được cấp vppRegisterOtherDept {depts:["Phòng Nhân Sự"]}: đăng ký cho phòng KHÔNG nằm trong danh sách -> 403', () => {
  const user = makeUser({ perms: { vppRegisterCreate: true, vppRegisterOtherDept: { depts: ['Phòng Nhân Sự'] } } });
  assert.throws(() => validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Kế Toán'), user, [], APP_DATA),
    (err) => err instanceof CreateError && err.status === 403);
});

test('Người được cấp vppRegisterOtherDept {all:true}: đăng ký được cho BẤT KỲ phòng nào', () => {
  const user = makeUser({ perms: { vppRegisterCreate: true, vppRegisterOtherDept: { all: true } } });
  const rec = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Bất Kỳ Nào Đó'), user, [], APP_DATA);
  assert.strictEqual(rec.dept, 'Phòng Bất Kỳ Nào Đó');
});

test('admin thật (perms.admin): luôn đăng ký được cho bất kỳ phòng nào, kể cả KHÔNG có vppRegisterOtherDept', () => {
  const user = makeUser({ perms: { admin: true } });
  const rec = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Bất Kỳ Nào Đó'), user, [], APP_DATA);
  assert.strictEqual(rec.dept, 'Phòng Bất Kỳ Nào Đó');
});

test('Thiếu payload.dept hẳn -> 400 "Thiếu phòng ban" (client PHẢI luôn gửi dept, kể cả mặc định = phòng mình)', () => {
  const user = makeUser();
  assert.throws(() => validateAndPrepareCreate('vppRegistrations', makePayload(''), user, [], APP_DATA),
    (err) => err instanceof CreateError && err.status === 400 && /Thiếu phòng ban/.test(err.message));
});

// 1 hồ sơ/người/PHÒNG BAN/kỳ (nới từ "1 hồ sơ/người/kỳ" — xem extraValidate/vppRegistrations) — người
// được cấp nhiều phòng phải tạo được NHIỀU hồ sơ trong CÙNG 1 kỳ, mỗi hồ sơ cho đúng 1 phòng khác nhau.
test('Người được cấp 2 phòng: tạo được 2 hồ sơ RIÊNG trong CÙNG 1 kỳ, 1 hồ sơ/phòng', () => {
  const user = makeUser({ perms: { vppRegisterCreate: true, vppRegisterOtherDept: { depts: ['Phòng Nhân Sự', 'Phòng Kế Toán'] } } });
  const rec1 = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Nhân Sự'), user, [], APP_DATA);
  // record thứ 2 dùng CHÍNH collection đã có rec1 (mô phỏng đúng cách routes/create.js truyền existingCollection) — không bị chặn trùng vì KHÁC dept.
  const rec2 = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Kế Toán'), user, [rec1], APP_DATA);
  assert.strictEqual(rec1.dept, 'Phòng Nhân Sự');
  assert.strictEqual(rec2.dept, 'Phòng Kế Toán');
});

test('Người được cấp nhiều phòng: tạo 2 hồ sơ CÙNG 1 phòng trong CÙNG 1 kỳ -> 409 trùng (vẫn chặn đúng 1/người/phòng/kỳ)', () => {
  const user = makeUser({ perms: { vppRegisterCreate: true, vppRegisterOtherDept: { depts: ['Phòng Nhân Sự', 'Phòng Kế Toán'] } } });
  const rec1 = validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Nhân Sự'), user, [], APP_DATA);
  assert.throws(() => validateAndPrepareCreate('vppRegistrations', makePayload('Phòng Nhân Sự'), user, [rec1], APP_DATA),
    (err) => err instanceof CreateError && err.status === 409);
});

// scopeAllows() trực tiếp (dùng lại ở GET /dept-budget-status, routes/vppCatalog.js) — xác nhận hàm
// dùng chung hoạt động đúng với các shape {all,depts[]} do permission tree mới sinh ra.
test('scopeAllows(): own dept luôn qua dù scope rỗng {}', () => {
  assert.strictEqual(scopeAllows(makeUser(), {}, 'Phòng Kinh Doanh'), true);
});
test('scopeAllows(): phòng khác, scope rỗng {} -> false', () => {
  assert.strictEqual(scopeAllows(makeUser(), {}, 'Phòng Nhân Sự'), false);
});
test('scopeAllows(): phòng khác, {depts:["Phòng Nhân Sự"]} -> true', () => {
  assert.strictEqual(scopeAllows(makeUser(), { depts: ['Phòng Nhân Sự'] }, 'Phòng Nhân Sự'), true);
});
test('scopeAllows(): phòng khác, {all:true} -> true', () => {
  assert.strictEqual(scopeAllows(makeUser(), { all: true }, 'Phòng Bất Kỳ'), true);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exitCode = 1;
