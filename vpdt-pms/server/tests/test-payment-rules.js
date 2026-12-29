// tests/test-payment-rules.js — v33.40, chạy route THẬT (routes/records.js, routes/workflow.js):
// giới hạn số tiền theo giá trị đã duyệt, duyệt lại khi đổi hồ sơ, từ chối/yêu cầu bổ sung cho người duyệt,
// người lập không tự xác nhận đã chi, ngân sách sửa rồi không tự duyệt.
'use strict';

const http = require('http');
const path = require('path');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = {
    id: full, filename: full, path: path.dirname(full),
    loaded: true, exports: exportsObj, children: [], paths: []
  };
  return exportsObj;
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}


const P = 'Phòng Kế Toán';
const mk = (username, perms) => ({ username, name: username.toUpperCase(), dept: P, perms, active: true });
const LAP = mk('lap', { contractCreate: true, officeCreate: true, officeBuy: true, officeFix: true });
const KT = mk('kt', { paymentManage: true });
const KT2 = mk('kt2', { paymentConfirm: true });
const DUYET = mk('duyet', {}), DUYET2 = mk('duyet2', {});
const NS1 = mk('ns1', { budgetManage: true }), NS2 = mk('ns2', { budgetManage: true }), NS3 = mk('ns3', { budgetManage: true });
const NV = mk('nv', { budgetCreate: true });
const USERS = [LAP, KT, KT2, DUYET, DUYET2, NS1, NS2, NS3, NV];
const APP = {
  users: USERS, depts: [P, 'Phòng Kinh Doanh'], stores: [],
  workflows: [{ id: 'W2', name: '2 bước', steps: [{ order: 1, name: 'B1' }, { order: 2, name: 'B2' }] }],
  paymentDeptWorkflows: { [P]: { workflowId: 'W2', approvers: { 1: ['duyet'], 2: ['duyet2'] } } }
};
let RECORDS;
const contract = (o) => ({ code: 'HD', dept: P, custodianDept: P, title: 'Hợp đồng', approvalStatus: 'APPROVED', signedFileUrl: '/uploads/a.pdf', signedFileStatus: 'APPROVED', paymentStatus: 'CHUA_THANH_TOAN', ...o });
const office = (o) => ({ code: 'MB', subType: 'MUA_BAN', dept: P, title: 'Mua bàn ghế', status: 'APPROVED', signedFileUrl: '/uploads/a.pdf', paymentStatus: 'CHUA_THANH_TOAN', ...o });

// ===== Hàng đợi mutex THẬT theo lockKey (mirror withFakeAppLock() ở test-audit-budgetlines-race.js) =====
const lockChains = new Map();
async function withFakeAppLock(lockKeyOrKeys, fn) {
  const keys = Array.isArray(lockKeyOrKeys) ? lockKeyOrKeys : [lockKeyOrKeys];
  for (const key of keys) {
    const prev = lockChains.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    lockChains.set(key, prev.then(() => current));
    await prev;
    try { return await fn(); } finally { release(); }
  }
}
const DELAY_MS = 25;
function yieldTurn() { return new Promise((resolve) => setTimeout(resolve, DELAY_MS)); }

stubModule('lib/recordStore', {
  MIGRATED_COLLECTIONS: new Set(['contracts', 'paymentRequests']),
  // Cửa sổ đọc-rồi-ghi CỐ Ý chèn NGAY SAU khi đọc allPaymentRequests — đúng điểm hasActivePaymentRequestForSource()
  // đã snapshot xong nhưng CHƯA kịp ghi gì — nhường lượt cho request song song chen vào đúng lúc đó nếu
  // không có khoá chung bọc quanh.
  getAllForCollection: async (c) => {
    const snapshot = (RECORDS[c] || []).slice();
    if (c === 'paymentRequests') await yieldTurn();
    return snapshot;
  },
  createForCollection: async (c, builderFn) => {
    const record = await builderFn((RECORDS[c] || []).slice());
    RECORDS[c].push(record);
    return record;
  },
  withLockedRecordForCollection: async (c, id, mutatorFn) => {
    const list = RECORDS[c] || [];
    const idx = list.findIndex((x) => x.id === id);
    if (idx === -1) { const { HttpError } = require('../lib/httpErrors'); throw new HttpError(404, 'Không tìm thấy hồ sơ'); }
    const updated = await mutatorFn(structuredClone(list[idx])); // bị chặn thì bản gốc không đổi, như CSDL thật
    list[idx] = updated;
    return updated;
  },
  withAppLock: async (key, fn) => withFakeAppLock(key, fn)
});
// LỖI ĐÃ VÁ (đợt vá 11 lỗi rà soát 8-agent, 9/2026): /contracts/:id/start-payment và
// /officeReqs/:id/start-payment nay đọc thêm getAllAppData() (Fix #2 — áp dụng "Nhóm Phê Duyệt Cuối"
// PAYMENT cho cả 3 lối tạo đề nghị thanh toán tự động, không chỉ lối tạo thủ công) — KHÔNG stub thì
// getAllAppData() rơi về bản thật (lib/appData.js), cố kết nối SQL Server thật và luôn lỗi 500 trong môi
// trường test không có DB — mirror stub `lib/appData` như test-labor-contract-code-race.js/
// test-operation-order-po-race.js. Rỗng extraApprovalGroups_PAYMENT/extraApprovalLevels_PAYMENT là ĐỦ để
// applyExtraApprovalSelectionForPaymentStart() (lib/recordActions.js) tự return sớm, giữ nguyên hành vi
// race-condition đang test ở đây (không liên quan Nhóm Phê Duyệt Cuối).
stubModule('lib/appData', {
  getAllAppData: async () => APP,
  withLockedAppDataValue: async (key, fn) => fn([])
});
stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const username = req.headers['x-test-user'];
    const fresh = USERS.find((u) => u.username === username);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, name: fresh.name };
    req.freshUser = fresh;
    req.allUsers = USERS;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});

const express = require('express');
const recordsRoutes = require('../routes/records');

async function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/records', recordsRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function api(server, method, urlPath, body, asUser) {
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-test-user': asUser.username },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}


const post = (srv, url, body, who) => api(srv, 'POST', url, body, who);
const PR = '/api/records/paymentRequests';
const get = id => RECORDS.paymentRequests.find(p => p.id === id);
const inst = (amount, extra) => ({ description: 'Đợt', amount, dueDate: '', ...extra });
const wait = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  RECORDS = { contracts: [contract({ id: 1, amount: 100, paymentType: 'ONE_TIME' }), contract({ id: 2, amount: 100, paymentType: 'PERIODIC' }), contract({ id: 3, amount: 100, paymentInstallments: [inst(60), inst(40)] })],
    officeReqs: [office({ id: 11, amount: 1000 }), office({ id: 12, amount: 0 }), office({ id: 13, subType: 'SUA_CHUA', amount: 500, techEstimatedCost: 800 })], paymentRequests: [], budgetLines: [] };
  const app = express();
  app.use(express.json());
  app.use('/api/records', recordsRoutes);
  app.use('/api/workflow', require('../routes/workflow'));
  const srv = http.createServer(app);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const act = (id, a, body, who) => post(srv, `/api/workflow/paymentRequests/${id}/${a}`, body || {}, who);
  const from = (sourceModule, sourceId, installments) => post(srv, `${PR}/from-source`, { sourceModule, sourceId, installments }, KT);
  try {
    // ---- 1. Giới hạn số tiền ----
    let r = await from('MUA_BAN', 11, [inst(1500)]);
    check('Mua bán: lập vượt giá trị đã duyệt -> chặn', r.status === 409 && /vượt giá trị đã duyệt/.test(r.body.error), r.body);
    r = await from('MUA_BAN', 11, [inst(600), inst(400)]);
    check('Mua bán: đủ đúng giá trị -> lập được 2 đợt', r.status === 200 && r.body.paymentRequests.length === 2, r.body);
    const [m1, m2] = r.body.paymentRequests.map(x => x.id);
    r = await post(srv, `${PR}/${m2}/edit`, { installments: [inst(700)] }, KT);
    check('Nháp sửa vượt vẫn lưu được (còn chuyển tiền giữa các đợt), có ghi số đối chiếu', r.status === 200 && get(m2).paymentLimit.limit === 1000, r.body);
    r = await post(srv, `${PR}/${m1}/submit`, {}, KT);
    check('Đợt 1 trong giới hạn -> gửi duyệt được', r.status === 200, r.body);
    r = await post(srv, `${PR}/${m2}/submit`, {}, KT);
    check('Đợt 2 làm tổng 1.300/1.000 -> chặn, báo còn tối đa 400', r.status === 409 && /tối đa 400 VNĐ/.test(r.body.error), r.body);
    check('Bị chặn thì vẫn là nháp', get(m2).status === 'DRAFT', get(m2).status);
    r = await post(srv, `${PR}/${m2}/submit`, { overLimitReason: 'cần gấp' }, KT);
    check('Mua bán: ghi lý do cũng không vượt được', r.status === 409, r.body);
    await post(srv, `${PR}/${m2}/edit`, { installments: [inst(400)] }, KT);
    r = await post(srv, `${PR}/${m2}/submit`, {}, KT);
    check('Sửa về 400 -> gửi được', r.status === 200, r.body);
    r = await post(srv, `${PR}/${m1}/edit`, { installments: [inst(601.5)] }, KT);
    check('Đang chờ duyệt sửa vượt -> chặn', r.status === 409, r.body);

    r = await from('SUA_CHUA', 13, [inst(800)]);
    check('Sửa chữa: lấy theo dự toán kỹ thuật 800', r.status === 200, r.body);
    r = await from('MUA_BAN', 12, [inst(50)]);
    const z = r.body.paymentRequests[0].id;
    r = await post(srv, `${PR}/${z}/submit`, {}, KT);
    check('Nguồn không khai số tiền -> bắt ghi lý do', r.status === 409 && /^Vui lòng nhập lý do vượt/.test(r.body.error), r.body);
    r = await post(srv, `${PR}/${z}/submit`, { overLimitReason: 'Báo giá đính kèm' }, KT);
    check('Có lý do -> gửi được, lý do lưu lại', r.status === 200 && get(z).overLimitReason === 'Báo giá đính kèm' && get(z).paymentLimit.unknown, r.body);

    r = await from('CONTRACT', 2, [inst(70), inst(50)]);
    const [p1, p2] = r.body.paymentRequests.map(x => x.id);
    r = await post(srv, `${PR}/${p1}/submit`, {}, KT);
    check('Hợp đồng định kỳ: đợt 1 trong giá trị -> gửi được', r.status === 200, r.body);
    r = await post(srv, `${PR}/${p2}/submit`, {}, KT);
    check('Hợp đồng định kỳ: kỳ này vượt -> bắt ghi lý do', r.status === 409 && /^Vui lòng nhập lý do vượt/.test(r.body.error), r.body);
    r = await post(srv, `${PR}/${p2}/submit`, { overLimitReason: 'Tháng cao điểm' }, KT);
    check('Hợp đồng định kỳ: có lý do -> gửi được, ghi phần vượt 20', r.status === 200 && get(p2).paymentLimit.over === 20, r.body);

    // Đợt 1 đã trả, đợt nháp còn lại bị xoá -> lập lại chỉ được phần còn lại
    r = await post(srv, '/api/records/contracts/3/start-payment', {}, LAP);
    const [k1, k2] = r.body.paymentRequests.map(x => x.id);
    get(k1).status = 'PAID';
    RECORDS.paymentRequests = RECORDS.paymentRequests.filter(x => x.id !== k2);
    await wait(5);
    r = await post(srv, '/api/records/contracts/3/start-payment', {}, LAP);
    check('Hợp đồng một lần đã trả 60: lập lại chỉ ra phần còn lại 40', r.status === 200 && r.body.paymentRequests.length === 1 && r.body.paymentRequest.amount === 40, r.body);

    // Hai đợt gửi cùng lúc, tổng vượt: chỉ một đợt lọt
    await wait(5);
    RECORDS.officeReqs.push(office({ id: 14, amount: 100 }));
    r = await from('MUA_BAN', 14, [inst(50), inst(50)]);
    const [c1, c2] = r.body.paymentRequests.map(x => x.id);
    await post(srv, `${PR}/${c1}/edit`, { installments: [inst(80)] }, KT);
    await post(srv, `${PR}/${c2}/edit`, { installments: [inst(80)] }, KT);
    const both = await Promise.all([c1, c2].map(id => post(srv, `${PR}/${id}/submit`, {}, KT)));
    check('Gửi hai đợt cùng lúc: chỉ một đợt được nhận', both.filter(x => x.status === 200).length === 1, both.map(x => x.status));

    // ---- 2. Đổi hồ sơ thì duyệt lại ----
    r = await act(m1, 'approve', {}, DUYET);
    check('Bước 1 duyệt -> sang bước 2', r.status === 200 && get(m1).currentStep === 2, r.body);
    r = await post(srv, `${PR}/${m1}/edit`, { title: get(m1).title }, KT);
    check('Lưu lại không đổi gì -> giữ nguyên bước 2', r.status === 200 && get(m1).currentStep === 2 && !get(m1).editHistory, r.body);
    r = await post(srv, `${PR}/${m1}/edit`, { title: 'Tiêu đề khác' }, KT);
    check('Đổi tiêu đề -> về bước 1, chữ duyệt cũ hết hiệu lực, có lịch sử sửa',
      r.status === 200 && get(m1).currentStep === 1 && get(m1).history.every(h => h.action !== 'APPROVED' || h.invalidated) && get(m1).editHistory[0].changed.join() === 'tiêu đề', get(m1));
    await act(m1, 'approve', {}, DUYET);
    get(m1).requestFiles = [{ fileUrl: '/uploads/cu.pdf', fileName: 'cu.pdf' }];
    get(m1).installments[0].files = [{ fileUrl: '/uploads/dot.pdf', fileName: 'dot.pdf' }];
    r = await post(srv, `${PR}/${m1}/edit`, { requestFiles: [] }, KT);
    check('Bỏ tệp hồ sơ -> về bước 1', r.status === 200 && get(m1).currentStep === 1 && get(m1).editHistory.at(-1).changed.join() === 'hồ sơ đính kèm', get(m1).editHistory);
    r = await post(srv, `${PR}/${m1}/edit`, { installments: [inst(600)] }, KT);
    check('Form không gửi tệp của đợt -> tệp cũ của đợt còn nguyên', get(m1).installments[0].files.length === 1, get(m1).installments);

    // ---- 7. Từ chối / Yêu cầu bổ sung ----
    r = await act(m1, 'reject', { comment: 'x' }, DUYET2);
    check('Người duyệt bước 2 chưa tới lượt -> không từ chối được', r.status === 403, r.body);
    r = await act(m1, 'reject', {}, DUYET);
    check('Từ chối không ghi lý do -> chặn', r.status === 400, r.body);
    r = await act(m1, 'reject', { comment: 'Thiếu báo giá' }, DUYET);
    check('Người duyệt bước hiện tại từ chối được', r.status === 200 && get(m1).status === 'REJECTED', r.body);
    r = await act(m1, 'approve', {}, DUYET);
    check('Đã từ chối thì không duyệt được nữa', r.status === 409, r.body);
    get(m1).createdBy = 'lap';
    r = await post(srv, `${PR}/${m1}/edit`, { installments: [inst(550)] }, NV);
    check('Người ngoài không sửa được đề nghị bị từ chối', r.status === 403, r.body);
    r = await post(srv, `${PR}/${m1}/edit`, { installments: [inst(550)] }, LAP);
    check('Người lập sửa và gửi lại -> chờ duyệt bước 1, dấu từ chối cũ hết hiệu lực',
      r.status === 200 && get(m1).status === 'PENDING' && get(m1).currentStep === 1 && get(m1).history.every(h => h.action !== 'REJECTED' || h.invalidated), get(m1));
    r = await post(srv, `${PR}/${m1}/edit`, { title: 'lén sửa' }, LAP);
    check('Đang chờ duyệt thì người lập không tự sửa', r.status === 403, r.body);
    r = await post(srv, `${PR}/${m1}/request-info`, { comment: 'Thêm hoá đơn' }, DUYET2);
    check('Chưa tới lượt -> không yêu cầu bổ sung được', r.status === 403, r.body);
    r = await post(srv, `${PR}/${m1}/request-info`, { comment: 'Thêm hoá đơn' }, DUYET);
    check('Người duyệt bước hiện tại yêu cầu bổ sung được (không cần quyền quản lý)', r.status === 200 && get(m1).status === 'NEED_INFO', r.body);
    r = await post(srv, `${PR}/${m1}/edit`, { installments: [inst(550)] }, LAP);
    check('Người lập bổ sung rồi gửi lại được', r.status === 200 && get(m1).status === 'PENDING', r.body);
    await act(m1, 'approve', {}, DUYET);
    r = await act(m1, 'approve', {}, DUYET2);
    check('Duyệt đủ 2 bước -> Đã duyệt', r.status === 200 && get(m1).status === 'APPROVED', r.body);
    r = await post(srv, `${PR}/${m1}/request-info`, { comment: 'x' }, DUYET2);
    check('Đã duyệt xong thì chỉ quản lý thanh toán mới trả lại được', r.status === 403, r.body);

    // ---- 3. Người lập không xác nhận đã chi ----
    const proof = { index: 0, fileUrl: '/uploads/unc.pdf', fileName: 'unc.pdf' };
    get(m1).createdBy = 'kt';
    r = await post(srv, `${PR}/${m1}/confirm-installment`, proof, KT);
    check('Người lập tự xác nhận đã chi -> chặn', r.status === 403 && /người lập/.test(r.body.error), r.body);
    r = await post(srv, `${PR}/${m1}/confirm-installment`, proof, KT2);
    check('Người khác có quyền xác nhận -> được', r.status === 200 && get(m1).status === 'PAID', r.body);

    // ---- 4. Ngân sách ----
    const line = (o) => ({ stage: 'APPROVED', status: 'SUBMITTED', dept: P, location: 'HO', content: 'Máy chủ', description: 'Mua mới', quantity: 1, unitPrice: 100, vatPercent: 0, totalAmount: 100, budgetType: 'CAPEX', itemCategory: 'HARDWARE', budgetYear: 2027, budgetMonth: 1, note: '', createdBy: 'ns1', createdByName: 'NS1', ...o });
    const B = '/api/records/budgetLines';
    RECORDS.budgetLines = [line({ id: 1 }), line({ id: 2, stage: 'PROPOSED', status: 'APPROVED', createdBy: 'ns2' }), line({ id: 3, promotedFromProposalId: 2 }), line({ id: 4, stage: 'PROPOSED', status: 'APPROVED', createdBy: 'ns3', createdByName: 'NS3' })];
    const bl = id => RECORDS.budgetLines.find(x => x.id === id);
    r = await post(srv, `${B}/1/update`, { ...bl(1), unitPrice: 900 }, NS2);
    const e = bl(1).editHistory?.[0];
    check('Sửa ngân sách: lưu ai sửa, số cũ và số mới', r.status === 200 && e?.by === 'ns2' && e.changes.some(c => c.field === 'Thành tiền' && c.from === 100 && c.to === 900), r.body);
    r = await post(srv, `${B}/1/approve`, {}, NS2);
    check('Người vừa sửa tự duyệt -> chặn', r.status === 403 && /đã sửa/.test(r.body.error), r.body);
    r = await post(srv, `${B}/1/approve`, {}, NS1);
    check('Người tạo tự duyệt -> chặn', r.status === 403, r.body);
    r = await post(srv, `${B}/1/approve`, {}, NS3);
    check('Người thứ ba duyệt được', r.status === 200, r.body);
    r = await post(srv, `${B}/3/approve`, {}, NS2);
    check('Dòng chuyển từ trước bản này: người đề xuất gốc -> chặn', r.status === 403 && /đề xuất do chính bạn/.test(r.body.error), r.body);
    r = await post(srv, `${B}/3/approve`, {}, NS3);
    check('Dòng chuyển từ trước bản này: người khác duyệt được', r.status === 200, r.body);
    r = await post(srv, `${B}/4/promote-to-approved`, {}, NS1);
    check('Chuyển sang Phê Duyệt: giữ tên người đề xuất', r.body.newItem?.proposedBy === 'ns3', r.body);
    r = await post(srv, `${B}/${r.body.newItem.id}/approve`, {}, NS3);
    check('Người đề xuất duyệt dòng người khác chuyển hộ -> chặn', r.status === 403, r.body);
  } finally { srv.close(); }
  console.log(`\n==== ${pass}/${pass + fail} scenario(s) passed ====`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => { console.error('FATAL:', e && e.stack || e); process.exit(1); });
