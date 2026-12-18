// server/tests/test-approval-esignature-hash.js
//
// "Ký điện tử cơ bản" (12/2026, yêu cầu người dùng "làm cho tất cả các module có phê duyệt... không cần
// phải mã pin, không cần phải vân tay nếu mà người ta không chọn"): mỗi lượt APPROVE qua
// applyWorkflowAction() (lib/workflowEngine.js, DÙNG CHUNG cho mọi module trong MODULE_CONFIGS) giờ gắn
// thêm 1 trường `hash` (SHA-256, tính qua computeApprovalContentHash()) vào ĐÚNG entry lịch sử của lượt
// duyệt đó. File này gọi THẲNG applyWorkflowAction() (không qua HTTP/Playwright) cho TỪNG module trong
// MODULE_CONFIGS, với fixture tối giản — xác nhận tính năng áp dụng ĐỒNG LOẠT cho mọi module (đúng điểm
// mạnh kiến trúc: sửa 1 chỗ, áp dụng hết), và KHÔNG đổi hành vi/field nào khác đã có trước đây (hồi quy).
//
// Chạy: node server/tests/test-approval-esignature-hash.js
'use strict';
const { applyWorkflowAction } = require('../lib/workflowEngine');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const APPROVER = { username: 'approver1', name: 'Nguyễn Văn Duyệt' };
const USERS = [{ username: 'approver1', active: true }, { username: 'creator1', active: true }];

function flatWf() { return { workflowId: 'wf-1', approvers: { 1: ['approver1'] } }; }
const WORKFLOWS = [{ id: 'wf-1', steps: [{ order: 1, name: 'Duyệt' }] }];

function runApprove(moduleKey, item, appData) {
  return applyWorkflowAction({
    moduleKey, item, action: 'APPROVE', user: APPROVER, comment: '', extraFields: {},
    appData: { users: USERS, workflows: WORKFLOWS, ...appData }, existingCollection: [], users: USERS
  });
}

function assertApprovedHash(moduleKey, item, appData, historyField, label) {
  const lbl = label || moduleKey;
  const hf = historyField || 'history';
  const before = JSON.parse(JSON.stringify(item));
  const { item: after } = runApprove(moduleKey, item, appData);
  const entries = (after[hf] || []).filter(h => h.action === 'APPROVED');
  check(`${lbl}: có đúng 1 entry APPROVED sau khi duyệt`, entries.length === 1, entries);
  const entry = entries[0];
  check(`${lbl}: entry APPROVED có field hash`, !!entry?.hash, entry);
  check(`${lbl}: hash đúng khuôn SHA-256 hex (64 ký tự)`, SHA256_HEX_RE.test(entry?.hash || ''), entry?.hash);
  // Hồi quy: các field cũ của 1 entry APPROVED vẫn y nguyên như trước (không bị hash chèn vào giữa làm
  // hỏng field nào, approver/username/action/comment/time vẫn đúng khuôn cũ).
  check(`${lbl}: field approver vẫn đúng (hồi quy, không bị hash ảnh hưởng)`, entry?.approver === APPROVER.name, entry);
  check(`${lbl}: field username vẫn đúng (hồi quy)`, entry?.username === APPROVER.username, entry);
  check(`${lbl}: field action vẫn 'APPROVED' (hồi quy)`, entry?.action === 'APPROVED', entry);
  return { before, after, entry };
}

(async () => {
  // ===== 1. docs (Tài Liệu) =====
  assertApprovedHash('docs',
    { id: 1, dept: 'Kinh Doanh', status: 'PENDING', currentStep: 1, history: [] },
    { deptWorkflows: { 'Kinh Doanh': flatWf() } });

  // ===== 2. submissions (Văn Bản Trình — dùng effectiveSteps/effectiveApprovers snapshot, giống hệt
  //    cách tạo hồ sơ thật của module này gắn sẵn lúc gửi) =====
  assertApprovedHash('submissions',
    { id: 2, dept: 'Kinh Doanh', type: 'Tờ trình chung', status: 'PENDING', currentStep: 1, history: [], effectiveSteps: [{ order: 1, name: 'Duyệt' }], effectiveApprovers: { 1: ['approver1'] } },
    {});

  // ===== 3. carRegs (Đăng Ký Xe) =====
  assertApprovedHash('carRegs',
    { id: 3, dept: 'Kinh Doanh', status: 'PENDING', currentStep: 1, history: [] },
    { carDeptWorkflows: { 'Kinh Doanh': flatWf() } });

  // ===== 4. officeReqs (Mua Bán/Sửa Chữa Văn Phòng) =====
  assertApprovedHash('officeReqs',
    { id: 4, dept: 'Kinh Doanh', subType: 'MUA_SAM', status: 'PENDING', currentStep: 1, history: [] },
    { officeBuyDeptWorkflows: { 'Kinh Doanh': flatWf() } });

  // ===== 5. vppRegistrations (VPP) =====
  assertApprovedHash('vppRegistrations',
    { id: 5, dept: 'Kinh Doanh', status: 'PENDING', currentStep: 1, history: [] },
    { vppDeptWorkflows: { 'Kinh Doanh': flatWf() } });

  // ===== 6. contracts (Hợp Đồng — dùng effectiveSteps/effectiveApprovers snapshot, giống hệt cách tạo
  //    hồ sơ thật của module này gắn sẵn lúc submit) =====
  assertApprovedHash('contracts',
    { id: 6, dept: 'Kinh Doanh', approvalStatus: 'PENDING', currentStep: 1, history: [], effectiveSteps: [{ order: 1, name: 'Duyệt' }], effectiveApprovers: { 1: ['approver1'] } },
    {}, 'history');

  // ===== 7. contractsSignedFile (Tài liệu ký — field riêng signedFileHistory) =====
  assertApprovedHash('contractsSignedFile',
    { id: 7, dept: 'Kinh Doanh', signedFileStatus: 'PENDING', signedFileCurrentStep: 1, signedFileHistory: [] },
    { contractManageDeptWorkflows: { 'Kinh Doanh': flatWf() } }, 'signedFileHistory');

  // ===== 8. itPriceApprovals (Giá IT, nhánh RETAIL) =====
  assertApprovedHash('itPriceApprovals',
    { id: 8, dept: 'Kinh Doanh', priceType: 'RETAIL', status: 'PENDING', currentStep: 1, history: [], infoRequests: [] },
    { itPriceDeptWorkflows: { 'Kinh Doanh': flatWf() } });

  // ===== 9. budgetEntries (Ngân Sách — dữ liệu lịch sử, vẫn qua engine này) =====
  assertApprovedHash('budgetEntries',
    { id: 9, dept: 'Kinh Doanh', status: 'PENDING', currentStep: 1, history: [] },
    { budgetDeptWorkflows: { 'Kinh Doanh': flatWf() } });

  // ===== 10. operationOrders (Vận Hành — Đơn Đặt Hàng, mức HO ≤100 triệu) =====
  assertApprovedHash('operationOrders',
    { id: 10, dept: 'Kinh Doanh', orderLocationType: 'HO', amount: 5000000, status: 'PENDING', currentStep: 1, history: [] },
    { operationOrderHOTierWorkflows: { LT100M: flatWf() } });

  // ===== 11. paymentRequests (Đề Nghị Thanh Toán) =====
  assertApprovedHash('paymentRequests',
    { id: 11, dept: 'Kinh Doanh', sourceModule: 'CONTRACT', status: 'PENDING', currentStep: 1, history: [] },
    { paymentDeptWorkflows: { 'Kinh Doanh': flatWf() } });

  // ===== Kiểm tra đặc tính của hash (không chỉ "có tồn tại") =====
  {
    const r1 = assertApprovedHash('docs',
      { id: 100, dept: 'A', status: 'PENDING', currentStep: 1, history: [], title: 'Nội dung A' },
      { deptWorkflows: { A: flatWf() } }, 'history', 'docs (lần 1, nội dung A)');
    const r2 = assertApprovedHash('docs',
      { id: 101, dept: 'A', status: 'PENDING', currentStep: 1, history: [], title: 'Nội dung B khác hẳn' },
      { deptWorkflows: { A: flatWf() } }, 'history', 'docs (lần 2, nội dung B khác)');
    check('2 hồ sơ nội dung KHÁC NHAU -> hash KHÁC NHAU (không phải hằng số/giả)', r1.entry.hash !== r2.entry.hash, { h1: r1.entry.hash, h2: r2.entry.hash });
  }

  {
    // Cùng nội dung hệt nhau nhưng khác username duyệt -> hash phải khác (hash gắn với CẢ danh tính
    // người duyệt, không chỉ nội dung hồ sơ).
    const itemA = { id: 200, dept: 'A', status: 'PENDING', currentStep: 1, history: [] };
    const itemB = { id: 200, dept: 'A', status: 'PENDING', currentStep: 1, history: [] };
    const appData = { deptWorkflows: { A: { workflowId: 'wf-2', approvers: { 1: ['approver1', 'approver2'] } } } };
    const { item: afterA } = runApprove('docs', itemA, appData);
    const resultB = applyWorkflowAction({
      moduleKey: 'docs', item: itemB, action: 'APPROVE',
      user: { username: 'approver2', name: 'Người Duyệt Hai' }, comment: '', extraFields: {},
      appData: { users: USERS.concat([{ username: 'approver2', active: true }]), workflows: [{ id: 'wf-2', steps: [{ order: 1, name: 'Duyệt' }] }], ...appData },
      existingCollection: [], users: USERS.concat([{ username: 'approver2', active: true }])
    });
    const hashA = afterA.history.find(h => h.action === 'APPROVED').hash;
    const hashB = resultB.item.history.find(h => h.action === 'APPROVED').hash;
    check('Cùng nội dung hồ sơ, KHÁC người duyệt -> hash KHÁC NHAU', hashA !== hashB, { hashA, hashB });
  }

  {
    // REJECTED không gắn hash (tính năng chỉ áp dụng cho chữ ký APPROVE, đúng phạm vi đã thống nhất —
    // "Từ chối" không phải 1 chữ ký, không cần bằng chứng nội dung).
    const item = { id: 300, dept: 'A', status: 'PENDING', currentStep: 1, history: [] };
    const { item: after } = applyWorkflowAction({
      moduleKey: 'docs', item, action: 'REJECT', user: APPROVER, comment: 'Từ chối test', extraFields: {},
      appData: { users: USERS, workflows: WORKFLOWS, deptWorkflows: { A: flatWf() } }, existingCollection: [], users: USERS
    });
    const rejEntry = after.history.find(h => h.action === 'REJECTED');
    check('REJECT: vẫn ghi lịch sử đúng như cũ', rejEntry?.approver === APPROVER.name, rejEntry);
    check('REJECT: KHÔNG gắn field hash (đúng phạm vi, không lạm dụng)', rejEntry && !('hash' in rejEntry), rejEntry);
  }

  {
    // KHÔNG yêu cầu thêm bất kỳ field xác thực nào (PIN/OTP/vân tay) trong payload gọi duyệt — chỉ cần
    // đúng comment/extraFields như hiện tại vẫn hoạt động được, không có field mới nào BẮT BUỘC.
    const item = { id: 400, dept: 'A', status: 'PENDING', currentStep: 1, history: [] };
    let threw = null;
    try {
      applyWorkflowAction({
        moduleKey: 'docs', item, action: 'APPROVE', user: APPROVER, comment: undefined, extraFields: undefined,
        appData: { users: USERS, workflows: WORKFLOWS, deptWorkflows: { A: flatWf() } }, existingCollection: [], users: USERS
      });
    } catch (err) { threw = err; }
    check('Duyệt với comment/extraFields undefined (y hệt luồng cũ) vẫn THÀNH CÔNG — không có bước xác thực mới nào bắt buộc', !threw, threw?.message);
  }

  console.log(`\n=== KẾT QUẢ: ${pass} PASS, ${fail} FAIL ===`);
  process.exit(fail > 0 ? 1 : 0);
})();
