// v33.42 — người làm không tự nghiệm thu, kể cả đi vòng qua Giao Lại / Sửa; hồ sơ huỷ khoá hết.
'use strict';
const A = require('../lib/recordActions');
let pass = 0, fail = 0;
const check = (n, c, d) => { if (c) { pass++; console.log('PASS:', n); } else { fail++; console.log('FAIL:', n, d === undefined ? '' : JSON.stringify(d)); } };
const err = f => { try { f(); return null; } catch (e) { return e; } };
const users = ['ql', 'nv', 'b', 'ql2'].map(u => ({ username: u, name: u.toUpperCase(), active: true }));
const QL = { username: 'ql', name: 'QL', perms: { admin: true } }, QL2 = { ...QL, username: 'ql2', name: 'QL2' }, NV = { username: 'nv', name: 'NV', perms: {} };
const rec = { id: 1, creator: 'ql' };
const item = (o = {}) => ({ id: 5, title: 'x', status: 'DANG_THUC_HIEN', sourceType: 'OPERATION_REPAIR', assignedTo: ['ql'], acceptorUsername: null, history: [], ...o });
const accept = (u, i, r = rec) => err(() => A.acceptOperationWorkItem(u, i, [], { action: 'ACCEPT', reason: 'ok' }, r));
const submit = (u, i) => A.updateOperationWorkItemProgress(u, i, [], 'DANG_NGHIEM_THU', '', rec, []);

let i = item(); A.reassignOperationWorkItem(QL, i, { assignedTo: ['b'] }, users, rec); submit(QL, i);
check('Quản lý làm rồi giao lại cho người khác: vẫn không tự nghiệm thu', accept(QL, i)?.status === 403);
check('Quản lý khác nghiệm thu được', accept(QL2, i) === null && i.status === 'DA_NGHIEM_THU');
i = item({ status: 'DANG_NGHIEM_THU', assignedTo: ['nv'], acceptorUsername: 'nv' });
A.reassignOperationWorkItem(NV, i, { assignedTo: ['b'] }, users, rec);
check('Việc cũ người làm là người nghiệm thu, giao lại: bỏ chỉ định và chặn', i.acceptorUsername === null && accept(NV, i)?.status === 403, i);
i = item({ assignedTo: ['ql', 'nv'] }); submit(NV, i);
A.editOperationWorkItem(QL, i, { title: 'x', assignedTo: ['nv'] }, users, rec, false);
check('Hai người cùng làm, gỡ mình ra bằng Sửa: vẫn chặn', accept(QL, i)?.status === 403);
i = item({ status: 'CHUA_BAT_DAU' }); A.reassignOperationWorkItem(QL, i, { assignedTo: ['nv'] }, users, rec);
i.status = 'DANG_THUC_HIEN'; submit(NV, i);
check('Giao lại khi chưa bắt đầu: quản lý nghiệm thu bình thường', accept(QL, i) === null);
i = item({ assignedTo: ['nv'], acceptorUsername: 'nv' });
A.editOperationWorkItem(QL, i, { title: 'Tên mới', assignedTo: ['nv'], acceptorUsername: 'nv' }, users, rec, false);
check('Sửa tên việc cũ có người nghiệm thu trùng: được, tự bỏ chỉ định', i.title === 'Tên mới' && i.acceptorUsername === null);
check('Chọn mới người nghiệm thu trùng người làm: 400', err(() => A.editOperationWorkItem(QL, i, { title: 'x', assignedTo: ['nv'], acceptorUsername: 'nv' }, users, rec, false))?.status === 400);
i = item({ status: 'DANG_NGHIEM_THU' }); A.editOperationWorkItem(QL, i, { title: 'x', assignedTo: ['ql'], acceptorUsername: 'nv' }, users, rec, false);
check('Quản lý tự làm: chọn người nghiệm thu khác thì người đó nghiệm thu được', accept(NV, i) === null);
const huy = { ...rec, status: 'CANCELLED' };
check('Hồ sơ huỷ: không nghiệm thu, xoá việc, đưa vào sử dụng', accept(QL2, item({ status: 'DANG_NGHIEM_THU' }), huy)?.status === 409
  && err(() => A.deleteOperationWorkItem(QL, item({ status: 'CHUA_BAT_DAU' }), [], huy, []))?.status === 409
  && err(() => A.confirmOperationUse(QL, huy, [item({ status: 'DA_NGHIEM_THU', parentWorkItemId: null })], 'OPERATION_REPAIR'))?.status === 409);
i = item({ status: 'DA_NGHIEM_THU', contractValue: 100, contractors: [{ name: 'X', value: 100, attachments: [] }, { name: 'Y', value: 0, attachments: [] }] });
A.updateOperationWorkItemContract(QL, i, { contractors: [{ name: 'X', value: 0 }, { name: 'Y', value: 100 }], reason: 'r' }, rec);
check('Tổng không đổi nhưng đổi nhà thầu: lịch sử vẫn ghi', /X: 100, 0 tệp; Y: 0, 0 tệp → X: 0, 0 tệp; Y: 100, 0 tệp/.test(i.history[0].note), i.history);
console.log(`==== ${pass} passed, ${fail} failed ====`); process.exitCode = fail ? 1 : 0;
