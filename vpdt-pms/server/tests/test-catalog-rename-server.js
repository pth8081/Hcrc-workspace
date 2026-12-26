'use strict';

// tests/test-catalog-rename-server.js
//
// Regression SERVER-LEVEL cho lib/catalogRename.js + routes/adminCatalog.js — đợt "trong danh mục bạn
// xử lý cho tất cả các danh mục đều phải sửa được thay vì phải xóa tạo lại như bây giờ, bạn rà soát
// nhé". TRƯỚC ĐỢT NÀY, POST /api/admin/renameCatalogEntry chỉ chấp nhận 3 khoá (stores/jobTitles/
// storeJobTitles) và CHƯA TỪNG có test server-level nào cho route/cascade này (chỉ có
// test-catalog-rename-locked-accounts.js — mock hẳn window.fetch phía client, không chạy qua code
// server thật). Đợt này mở rộng thêm 6 khoá:
//   - depts/cats: CÓ cascade riêng (cascadeDeptRename/cascadeCatRename) — depts tái dùng NGUYÊN
//     cascadeStoreRename() (dept/store dùng chung field .dept ở mọi collection khác, xem chú thích ở
//     lib/catalogRename.js) + dời key deptAbbrs; cats chỉ cascade docs.cat + dời key docCatAbbrs (phạm
//     vi hẹp hơn nhiều so với depts/stores).
//   - licenseTypes/carTaxiCompanies/priceZones/trainingCategories: KHÔNG cascade (simpleArrayCatalogHandler)
//     — giá trị hiển thị có thể được vài collection khác lưu nguyên chuỗi (carRegs.assignedTaxiCompany,
//     itPriceApprovals.priceZone) nhưng hồ sơ CŨ chỉ giữ nguyên chuỗi cũ làm nhãn, không cascade — xác
//     nhận rõ bằng test: renameFieldValueInCollection() KHÔNG được gọi cho 4 khoá này.
//
// Cùng khuôn tests/test-external-auth.js: gọi THẲNG router thật (routes/adminCatalog.js) qua
// http.createServer thật, chỉ giả lập tầng lưu trữ (lib/appData/lib/recordStore) + middleware
// requireAuth (lib/auth)/isCurrentlyAdmin (lib/adminAuth) — không cần DB thật.
//
// Chạy: node server/tests/test-catalog-rename-server.js
const http = require('http');
const path = require('path');
const assert = require('assert');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

const ADMIN = { username: 'admin1', perms: { admin: true } };
const EMP = { username: 'nv1', perms: {} };

let APP_DATA = {};
let RECORDS = {};
let renameFieldCalls = [];

function resetState() {
  APP_DATA = {
    depts: ['Phòng IT', 'Phòng Nhân Sự'],
    deptAbbrs: { 'Phòng IT': 'IT' },
    // deptCodeMap — LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "deptCodeMap + jobTitleGradeDefaults không
    // cascade"), CÙNG KHUÔN deptAbbrs ngay trên (map khoá theo ĐÚNG tên phòng ban, do ensureDeptCode()
    // tự quản lý, xem lib/employeeProfile.js/routes/employeeProfile.js).
    deptCodeMap: { 'Phòng IT': 'IT01' },
    cats: ['Nội bộ', 'Đối ngoại'],
    docCatAbbrs: { 'Nội bộ': 'NB' },
    licenseTypes: ['Giấy phép A', 'Giấy phép B'],
    carTaxiCompanies: ['Mai Linh', 'Vinasun'],
    priceZones: ['Miền Bắc', 'Miền Nam'],
    trainingCategories: ['Kỹ năng mềm', 'Nghiệp vụ'],
    // itRenewalCategories — THÊM ở đợt "rà soát nút Sửa còn thiếu" (10/2026), cùng khuôn 4 danh mục
    // simpleArrayCatalogHandler ở trên (KHÔNG cascade, xem lib/catalogRename.js).
    itRenewalCategories: ['Bản quyền phần mềm', 'Tên miền'],
    // contractTypes — THÊM ở đợt rà soát chuyên sâu vòng 2 (mức Thấp — "đổi tên Loại Pháp Lý HĐ không
    // cascade contractTypeAbbrs/contracts.type"), cùng khuôn cats/docCatAbbrs ở trên.
    contractTypes: ['Hợp đồng kinh tế', 'Hợp đồng lao động'],
    contractTypeAbbrs: { 'Hợp đồng kinh tế': 'HDKT' },
    stores: ['Siêu Thị A'],
    jobTitles: ['Trưởng phòng'],
    storeJobTitles: [{ label: 'Giám Đốc Siêu Thị' }],
    users: [{ username: 'u1', dept: 'Phòng IT', jobTitle: 'Trưởng phòng', posType: 'HO', perms: {} }],
    vppExcludedJobTitles: [],
    orgChartVersions: [],
    // *DeptWorkflows + deptWorkflows — các map cấu hình duyệt khoá theo ĐÚNG TÊN phòng ban
    // (DEPT_WORKFLOW_MAP_KEYS ở lib/catalogRename.js). 'deptWorkflows' (duyệt TÀI LIỆU) là map DUY
    // NHẤT không mang hậu tố "<module>DeptWorkflows" nên BỊ SÓT khỏi danh sách đó cho tới đợt audit
    // chuyên sâu cụm "Văn Bản Trình/Hợp Đồng/Giấy Phép/Thanh Toán/Tài Liệu" — đổi tên 1 phòng ban xong
    // là cấu hình duyệt Tài Liệu của phòng đó kẹt dưới TÊN CŨ, tài liệu mới không ai duyệt được.
    deptWorkflows: { 'Phòng IT': { workflowId: 'WF_1STEP', approvers: { 1: ['u1'] } } },
    submissionDeptWorkflows: { 'Phòng IT': { workflowId: 'WF_1STEP', approvers: { 1: ['u1'] } } },
    paymentDeptWorkflows: { 'Phòng IT': { workflowId: 'WF_1STEP', approvers: { 1: ['u1'] } } },
    // "🏬 Quy Trình Đặt Hàng Siêu Thị" — PHÁT HIỆN NGHIÊM TRỌNG đợt audit chuyên sâu 12 cụm: đổi tên chức
    // danh/siêu thị trước đây KHÔNG cascade vào đây (xem lib/catalogRename.js cascadeMixedApprovalRule*()).
    operationOrderStoreMixedApprovalRules: [
      { id: 1, step: 1, mode: 'JOBTITLE', jobTitle: 'Trưởng phòng', jobTitleDept: 'Phòng IT', username: null, stores: [] },
      { id: 2, step: 1, mode: 'JOBTITLE', jobTitle: 'Giám Đốc Siêu Thị', username: null, stores: ['Siêu Thị A'] },
      { id: 3, step: 2, mode: 'PERSON', jobTitle: null, username: 'u1', stores: [] }
    ],
    // itPriceWholesaleStoreMixedApprovalRules (10/2026) — CÙNG KHUÔN operationOrderStoreMixedApprovalRules
    // ở trên, trước đây KHÔNG được cascade dù cùng field jobTitle/stores (phát hiện khi thêm cascade cho
    // jobTitleDept mới — xem lib/catalogRename.js MIXED_APPROVAL_RULE_KEYS) — thêm fixture riêng để xác
    // nhận collection này nay CŨNG được cascade giống hệt operationOrderStoreMixedApprovalRules.
    itPriceWholesaleStoreMixedApprovalRules: [
      { id: 1, tier: 'MARGIN_LT5', step: 1, mode: 'JOBTITLE', jobTitle: 'Trưởng phòng', jobTitleDept: 'Phòng IT', username: null, stores: [] },
      { id: 2, tier: 'MARGIN_LT5', step: 1, mode: 'JOBTITLE', jobTitle: 'Giám Đốc Siêu Thị', username: null, stores: ['Siêu Thị A'] }
    ],
    // jobTitleGradeDefaults — LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "deptCodeMap + jobTitleGradeDefaults
    // không cascade"): {jobTitle,jobGrade}[], jobTitle có thể trỏ tới chức danh HO (jobTitles) HOẶC
    // Siêu Thị (storeJobTitles) — 2 dòng dưới đây khớp đúng 2 nguồn.
    jobTitleGradeDefaults: [
      { jobTitle: 'Trưởng phòng', jobGrade: 'Cấp 3' },
      { jobTitle: 'Giám Đốc Siêu Thị', jobGrade: 'Cấp 5' }
    ]
  };
  RECORDS = {
    docs: [{ id: 1, dept: 'Phòng IT', cat: 'Nội bộ' }],
    submissions: [{ id: 1, dept: 'Phòng IT' }],
    carRegs: [{ id: 1, dept: 'Phòng IT', assignedTaxiCompany: 'Mai Linh' }],
    // contracts — gồm cả hợp đồng GỐC lẫn 1 PHỤ LỤC (isAddendum) cùng mang type 'Hợp đồng kinh tế', xác
    // nhận cascadeContractTypeRename() đổi field .type của CẢ HAI (cùng field, không phân biệt isAddendum).
    contracts: [
      { id: 1, dept: 'Phòng IT', type: 'Hợp đồng kinh tế', isAddendum: false },
      { id: 2, dept: 'Phòng IT', type: 'Hợp đồng kinh tế', isAddendum: true, rootContractId: 1 },
      { id: 3, dept: 'Phòng IT', type: 'Hợp đồng lao động', isAddendum: false }
    ],
    // hrProcesses.employeeJobTitle — LỖI ĐÃ VÁ (re-audit lần 8, mức Thấp — "hrProcesses.employeeJobTitle
    // không cascade khi đổi tên Chức Danh"): snapshot hiển thị thuần (Onboarding dòng 1, Offboarding
    // dòng 2 — employeePosType=null cố ý, xem createValidation.js) trước đây hoàn toàn KHÔNG được
    // cascade khi đổi tên jobTitles/storeJobTitles, để lại tên CHỨC DANH ĐÃ KHÔNG CÒN TỒN TẠI trong
    // hàng đợi Onboarding/lịch sử. Dòng 3 không liên quan (chức danh khác) để xác nhận không đụng nhầm.
    hrProcesses: [
      { id: 1, processType: 'ONBOARDING', employeePosType: 'HO', employeeJobTitle: 'Trưởng phòng' },
      { id: 2, processType: 'OFFBOARDING', employeePosType: null, employeeJobTitle: 'Giám Đốc Siêu Thị' },
      { id: 3, processType: 'ONBOARDING', employeePosType: 'HO', employeeJobTitle: 'Chức danh khác' }
    ]
  };
  renameFieldCalls = [];
}

stubModule('lib/appData', {
  getAppDataValue: async (key) => (key in APP_DATA ? APP_DATA[key] : null),
  setAppDataValueIfMissing: async (key, value) => { if (!(key in APP_DATA)) APP_DATA[key] = structuredClone(value); },
  setAppDataValue: async (key, value) => { APP_DATA[key] = value; },
  withLockedAppDataValue: async (key, fn) => {
    const updated = await fn(APP_DATA[key]);
    APP_DATA[key] = updated;
    return updated;
  }
});

// Fake "dbo.Records" tầng — mutateFn nhận 1 item, trả item MỚI (khác reference) nếu có đổi, giữ NGUYÊN
// reference nếu không đổi gì (đúng hợp đồng thật của renameFieldValueInCollection() — xem
// lib/recordStore.js, renameSimpleFields() ở lib/catalogRename.js tuân theo đúng quy ước này).
stubModule('lib/recordStore', {
  renameFieldValueInCollection: async (collection, mutateFn) => {
    renameFieldCalls.push(collection);
    const list = RECORDS[collection] || [];
    RECORDS[collection] = list.map((item) => mutateFn(item));
  }
});

let CURRENT_USERNAME = ADMIN.username;
stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const user = [ADMIN, EMP].find(u => u.username === CURRENT_USERNAME);
    if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = user;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});
stubModule('lib/adminAuth', {
  isCurrentlyAdmin: async (username) => username === ADMIN.username
});

const express = require('express');
const adminCatalogRoutes = require('../routes/adminCatalog');

let PORT = 0;
function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminCatalogRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
  });
}

async function renameApi(catalogKey, oldValue, newValue, asUser) {
  CURRENT_USERNAME = (asUser || ADMIN).username;
  const res = await fetch(`http://127.0.0.1:${PORT}/api/admin/renameCatalogEntry`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ catalogKey, oldValue, newValue })
  });
  let body = null;
  try { body = await res.json(); } catch (e) { body = null; }
  return { status: res.status, body };
}

let passed = 0, failed = 0;
async function run(name, fn) {
  try { await fn(); passed++; console.log(`PASS  ${name}`); }
  catch (err) { failed++; console.error(`FAIL  ${name}\n      ${err && err.stack ? err.stack : err}`); }
}

(async () => {
  const server = await startApp();

  await run('depts: đổi tên -> cập nhật mảng depts + cascade users.dept (cascadeStoreRename) + dời key deptAbbrs', async () => {
    resetState();
    const res = await renameApi('depts', 'Phòng IT', 'Phòng Công Nghệ Thông Tin');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body.catalog.sort(), ['Phòng Công Nghệ Thông Tin', 'Phòng Nhân Sự'].sort());
    assert.strictEqual(APP_DATA.users[0].dept, 'Phòng Công Nghệ Thông Tin', 'cascadeStoreRename() phải cập nhật users.dept');
    assert.strictEqual(APP_DATA.deptAbbrs['Phòng Công Nghệ Thông Tin'], 'IT', 'Viết tắt phải dời sang key mới');
    assert.strictEqual(APP_DATA.deptAbbrs['Phòng IT'], undefined, 'Key cũ phải biến mất, không để lại rác');
    assert.ok(renameFieldCalls.includes('docs'), 'Phải cascade cả DEPT_FIELD_COLLECTIONS (docs.dept)');
    assert.strictEqual(RECORDS.docs[0].dept, 'Phòng Công Nghệ Thông Tin');
  });

  // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "deptCodeMap + jobTitleGradeDefaults không cascade"): trước đây
  // cascadeDeptRename() chỉ dời key deptAbbrs, KHÔNG dời deptCodeMap (cùng khuôn map khoá-theo-tên-phòng-ban)
  // — mã bộ phận "rơi mất" dưới tên cũ, cột "Mã bộ phận" ở Excel Hồ Sơ Nhân Sự xuất RỖNG cho phòng vừa đổi tên.
  await run('depts: đổi tên -> dời key deptCodeMap (LỖI ĐÃ VÁ, cùng khuôn deptAbbrs)', async () => {
    resetState();
    const res = await renameApi('depts', 'Phòng IT', 'Phòng Công Nghệ Thông Tin');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(APP_DATA.deptCodeMap['Phòng Công Nghệ Thông Tin'], 'IT01', 'Mã bộ phận phải dời sang key mới');
    assert.strictEqual(APP_DATA.deptCodeMap['Phòng IT'], undefined, 'Key cũ phải biến mất, không để lại mã mồ côi');
  });

  await run('depts: đổi tên -> DỜI KEY của MỌI map cấu hình duyệt theo phòng ban, gồm cả `deptWorkflows` (Tài Liệu) vốn bị sót', async () => {
    resetState();
    const res = await renameApi('depts', 'Phòng IT', 'Phòng Công Nghệ Thông Tin');
    assert.strictEqual(res.status, 200);
    for (const mapKey of ['deptWorkflows', 'submissionDeptWorkflows', 'paymentDeptWorkflows']) {
      assert.ok(APP_DATA[mapKey]['Phòng Công Nghệ Thông Tin'],
        `${mapKey}: cấu hình duyệt phải dời sang TÊN MỚI (nếu không, phòng đó mất sạch cấu hình duyệt sau khi đổi tên)`);
      assert.strictEqual(APP_DATA[mapKey]['Phòng IT'], undefined,
        `${mapKey}: key cũ phải biến mất, không để lại rác`);
      assert.deepStrictEqual(APP_DATA[mapKey]['Phòng Công Nghệ Thông Tin'].approvers[1], ['u1'],
        `${mapKey}: nội dung cấu hình bên trong giữ nguyên, chỉ đổi tên key`);
    }
  });

  await run('depts: tên mới trùng -> 400, không đổi gì', async () => {
    resetState();
    const res = await renameApi('depts', 'Phòng IT', 'Phòng Nhân Sự');
    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(APP_DATA.depts, ['Phòng IT', 'Phòng Nhân Sự']);
  });

  await run('depts: tên cũ không tồn tại -> 404', async () => {
    resetState();
    const res = await renameApi('depts', 'Phòng Không Tồn Tại', 'X');
    assert.strictEqual(res.status, 404);
  });

  await run('cats: đổi tên -> cập nhật mảng cats + cascade docs.cat + dời key docCatAbbrs (KHÔNG đụng users/depts)', async () => {
    resetState();
    const res = await renameApi('cats', 'Nội bộ', 'Nội bộ công ty');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body.catalog.sort(), ['Nội bộ công ty', 'Đối ngoại'].sort());
    assert.strictEqual(RECORDS.docs[0].cat, 'Nội bộ công ty', 'docs.cat phải cascade');
    assert.strictEqual(APP_DATA.docCatAbbrs['Nội bộ công ty'], 'NB');
    assert.strictEqual(APP_DATA.docCatAbbrs['Nội bộ'], undefined);
    assert.strictEqual(APP_DATA.users[0].dept, 'Phòng IT', 'cats rename KHÔNG được đụng tới users.dept');
    assert.deepStrictEqual(APP_DATA.depts, ['Phòng IT', 'Phòng Nhân Sự'], 'cats rename KHÔNG được đụng tới depts');
  });

  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu vòng 2, mức Thấp — "đổi tên Loại Pháp Lý HĐ không cascade
  // contractTypeAbbrs/contracts.type"): trước đây 'contractTypes' KHÔNG có mặt trong CATALOG_HANDLERS
  // (renameCatalogEntry() ném 400 "Danh mục không hợp lệ") — nay CÓ cascade riêng, cùng khuôn cats.
  await run('contractTypes: đổi tên -> cập nhật mảng contractTypes + cascade contracts.type (CẢ hợp đồng gốc LẪN phụ lục) + dời key contractTypeAbbrs', async () => {
    resetState();
    const res = await renameApi('contractTypes', 'Hợp đồng kinh tế', 'Hợp đồng kinh tế (sửa)');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.deepStrictEqual(res.body.catalog.sort(), ['Hợp đồng kinh tế (sửa)', 'Hợp đồng lao động'].sort());
    assert.strictEqual(RECORDS.contracts[0].type, 'Hợp đồng kinh tế (sửa)', 'hợp đồng GỐC phải cascade');
    assert.strictEqual(RECORDS.contracts[1].type, 'Hợp đồng kinh tế (sửa)', 'PHỤ LỤC cùng type cũng phải cascade (cùng field .type)');
    assert.strictEqual(RECORDS.contracts[2].type, 'Hợp đồng lao động', 'hợp đồng KHÔNG mang type cũ không bị đụng tới');
    assert.strictEqual(APP_DATA.contractTypeAbbrs['Hợp đồng kinh tế (sửa)'], 'HDKT', 'viết tắt phải dời sang key mới');
    assert.strictEqual(APP_DATA.contractTypeAbbrs['Hợp đồng kinh tế'], undefined, 'key cũ phải bị xoá, không để mồ côi');
  });

  await run('contractTypes: tên mới trùng -> 400, không đổi gì', async () => {
    resetState();
    const res = await renameApi('contractTypes', 'Hợp đồng kinh tế', 'Hợp đồng lao động');
    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(APP_DATA.contractTypes, ['Hợp đồng kinh tế', 'Hợp đồng lao động']);
    assert.strictEqual(RECORDS.contracts[0].type, 'Hợp đồng kinh tế', 'KHÔNG cascade khi bị chặn');
  });

  await run('contractTypes: tên cũ không tồn tại -> 404', async () => {
    resetState();
    const res = await renameApi('contractTypes', 'Loại Không Tồn Tại', 'X');
    assert.strictEqual(res.status, 404);
  });

  for (const [key, oldValue, newValue, otherExisting, label] of [
    ['licenseTypes', 'Giấy phép A', 'Giấy phép A (sửa)', 'Giấy phép B', 'Các Loại Giấy Phép'],
    ['carTaxiCompanies', 'Mai Linh', 'Mai Linh Taxi', 'Vinasun', 'Danh Mục Hãng Taxi'],
    ['priceZones', 'Miền Bắc', 'Miền Bắc (mới)', 'Miền Nam', 'Danh Mục Vùng Giá Áp Dụng'],
    ['trainingCategories', 'Kỹ năng mềm', 'Kỹ năng mềm nâng cao', 'Nghiệp vụ', 'Danh Mục Loại Đào Tạo'],
    ['itRenewalCategories', 'Bản quyền phần mềm', 'Bản quyền phần mềm (sửa)', 'Tên miền', 'Danh Mục Loại Dịch Vụ Gia Hạn CNTT']
  ]) {
    await run(`${key}: đổi tên -> cập nhật đúng mảng, KHÔNG cascade sang collection nào khác (simpleArrayCatalogHandler)`, async () => {
      resetState();
      const res = await renameApi(key, oldValue, newValue);
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.ok(res.body.catalog.includes(newValue), `${label}: phải có giá trị mới`);
      assert.ok(!res.body.catalog.includes(oldValue), `${label}: không còn giá trị cũ`);
      assert.strictEqual(renameFieldCalls.length, 0, `${label}: KHÔNG được gọi renameFieldValueInCollection() (không cascade)`);
    });

    await run(`${key}: tên mới trùng phần tử ĐÃ CÓ SẴN khác -> 400, không đổi gì`, async () => {
      resetState();
      const res = await renameApi(key, oldValue, otherExisting);
      assert.strictEqual(res.status, 400);
      assert.deepStrictEqual(APP_DATA[key].sort(), [oldValue, otherExisting].sort());
    });
  }

  await run('jobTitles: đổi tên -> cascade operationOrderStoreMixedApprovalRules[].jobTitle (chỉ dòng mode JOBTITLE khớp đúng chuỗi, KHÔNG đụng PERSON/dòng Siêu Thị khác)', async () => {
    resetState();
    const res = await renameApi('jobTitles', 'Trưởng phòng', 'Trưởng Phòng Ban');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const rules = APP_DATA.operationOrderStoreMixedApprovalRules;
    assert.strictEqual(rules.find(r => r.id === 1).jobTitle, 'Trưởng Phòng Ban', 'LỖI ĐÃ VÁ: rename chức danh HO phải cascade vào rule.jobTitle');
    assert.strictEqual(rules.find(r => r.id === 2).jobTitle, 'Giám Đốc Siêu Thị', 'Dòng chức danh Siêu Thị khác KHÔNG được đụng tới');
    assert.strictEqual(rules.find(r => r.id === 3).username, 'u1', 'Dòng mode PERSON không được đụng tới');
  });

  await run('storeJobTitles: đổi tên -> cascade operationOrderStoreMixedApprovalRules[].jobTitle (dòng mode JOBTITLE nguồn Siêu Thị)', async () => {
    resetState();
    const res = await renameApi('storeJobTitles', 'Giám Đốc Siêu Thị', 'Giám Đốc Siêu Thị (Mới)');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const rules = APP_DATA.operationOrderStoreMixedApprovalRules;
    assert.strictEqual(rules.find(r => r.id === 2).jobTitle, 'Giám Đốc Siêu Thị (Mới)', 'LỖI ĐÃ VÁ: rename chức danh Siêu Thị phải cascade vào rule.jobTitle');
    assert.strictEqual(rules.find(r => r.id === 1).jobTitle, 'Trưởng phòng', 'Dòng chức danh HO khác KHÔNG được đụng tới');
  });

  // LỖI ĐÃ VÁ (re-audit lần 5, mức TB — "deptCodeMap + jobTitleGradeDefaults không cascade"):
  // cascadeJobTitleRename()/cascadeStoreJobTitleRename() trước đây KHÔNG dọn jobTitleGradeDefaults —
  // đổi tên chức danh để lại 1 dòng "mồ côi", gợi ý tự điền Cấp Bậc (module-orgchart.js) im lặng mất
  // tác dụng cho tên MỚI dù admin vẫn thấy dòng cấu hình (tên CŨ) hiện trên màn Quản Lý Danh Mục.
  await run('jobTitles: đổi tên -> cascade jobTitleGradeDefaults[].jobTitle (LỖI ĐÃ VÁ, nguồn HO)', async () => {
    resetState();
    const res = await renameApi('jobTitles', 'Trưởng phòng', 'Trưởng Phòng Ban');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const row = APP_DATA.jobTitleGradeDefaults.find(r => r.jobTitle === 'Trưởng Phòng Ban');
    assert.ok(row, 'Phải có dòng mang TÊN MỚI');
    assert.strictEqual(row.jobGrade, 'Cấp 3', 'Cấp bậc đã cấu hình phải giữ nguyên, chỉ đổi jobTitle');
    assert.ok(!APP_DATA.jobTitleGradeDefaults.some(r => r.jobTitle === 'Trưởng phòng'), 'Không được để lại dòng mồ côi dưới tên cũ');
    assert.ok(APP_DATA.jobTitleGradeDefaults.some(r => r.jobTitle === 'Giám Đốc Siêu Thị'), 'Dòng chức danh KHÁC không bị đụng tới');
  });

  await run('storeJobTitles: đổi tên -> cascade jobTitleGradeDefaults[].jobTitle (LỖI ĐÃ VÁ, nguồn Siêu Thị)', async () => {
    resetState();
    const res = await renameApi('storeJobTitles', 'Giám Đốc Siêu Thị', 'Giám Đốc Siêu Thị (Mới)');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const row = APP_DATA.jobTitleGradeDefaults.find(r => r.jobTitle === 'Giám Đốc Siêu Thị (Mới)');
    assert.ok(row, 'Phải có dòng mang TÊN MỚI');
    assert.strictEqual(row.jobGrade, 'Cấp 5', 'Cấp bậc đã cấu hình phải giữ nguyên, chỉ đổi jobTitle');
    assert.ok(!APP_DATA.jobTitleGradeDefaults.some(r => r.jobTitle === 'Giám Đốc Siêu Thị'), 'Không được để lại dòng mồ côi dưới tên cũ');
    assert.ok(APP_DATA.jobTitleGradeDefaults.some(r => r.jobTitle === 'Trưởng phòng'), 'Dòng chức danh KHÁC (nguồn HO) không bị đụng tới');
  });

  await run('jobTitles: đổi tên TRÙNG vào 1 chức danh đã có cấu hình Cấp Bậc -> giữ dòng đã có, bỏ dòng cũ (không tạo trùng key)', async () => {
    resetState();
    // "Trưởng phòng" đổi tên gộp về đúng "Giám Đốc Siêu Thị" (đã có cấu hình Cấp 5 từ trước).
    const res = await renameApi('jobTitles', 'Trưởng phòng', 'Giám Đốc Siêu Thị');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const rows = APP_DATA.jobTitleGradeDefaults.filter(r => r.jobTitle === 'Giám Đốc Siêu Thị');
    assert.strictEqual(rows.length, 1, 'KHÔNG được tạo 2 dòng trùng jobTitle (vi phạm UNIQUE theo jobTitle)');
    assert.strictEqual(rows[0].jobGrade, 'Cấp 5', 'Giữ dòng đã có sẵn (Cấp 5), bỏ dòng cũ (Cấp 3) thay vì ghi đè lộn xộn');
  });

  // LỖI ĐÃ VÁ (re-audit lần 8, mức Thấp — "hrProcesses.employeeJobTitle không cascade khi đổi tên Chức
  // Danh"): 2 test dưới đây xác nhận CẢ cascadeJobTitleRename() (jobTitles, nguồn HO) LẪN
  // cascadeStoreJobTitleRename() (storeJobTitles, nguồn Siêu Thị) đều cascade đúng vào
  // hrProcesses.employeeJobTitle — KHÔNG phân biệt theo employeePosType (dòng Offboarding posType=null
  // vẫn phải được cascade, xem chú thích cascadeHrProcessEmployeeJobTitleRename() ở lib/catalogRename.js).
  await run('jobTitles: đổi tên -> cascade hrProcesses.employeeJobTitle (LỖI ĐÃ VÁ, nguồn HO, kể cả dòng Offboarding posType=null)', async () => {
    resetState();
    const res = await renameApi('jobTitles', 'Trưởng phòng', 'Trưởng Phòng Ban');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.ok(renameFieldCalls.includes('hrProcesses'), 'phải gọi renameFieldValueInCollection cho hrProcesses');
    assert.strictEqual(RECORDS.hrProcesses.find(r => r.id === 1).employeeJobTitle, 'Trưởng Phòng Ban', 'Onboarding (posType HO) phải cascade đúng tên mới');
    assert.strictEqual(RECORDS.hrProcesses.find(r => r.id === 2).employeeJobTitle, 'Giám Đốc Siêu Thị', 'Dòng KHÁC chức danh không bị đụng tới');
    assert.strictEqual(RECORDS.hrProcesses.find(r => r.id === 3).employeeJobTitle, 'Chức danh khác', 'Dòng KHÁC chức danh không bị đụng tới');
  });

  await run('storeJobTitles: đổi tên -> cascade hrProcesses.employeeJobTitle (LỖI ĐÃ VÁ, nguồn Siêu Thị, dòng Offboarding posType=null vẫn cascade đúng)', async () => {
    resetState();
    const res = await renameApi('storeJobTitles', 'Giám Đốc Siêu Thị', 'Giám Đốc Siêu Thị (Mới)');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(RECORDS.hrProcesses.find(r => r.id === 2).employeeJobTitle, 'Giám Đốc Siêu Thị (Mới)', 'Offboarding (posType null) vẫn phải cascade đúng tên mới');
    assert.strictEqual(RECORDS.hrProcesses.find(r => r.id === 1).employeeJobTitle, 'Trưởng phòng', 'Dòng KHÁC chức danh (nguồn HO) không bị đụng tới');
  });

  await run('stores: đổi tên -> cascade operationOrderStoreMixedApprovalRules[].stores[] (danh sách ngoại lệ)', async () => {
    resetState();
    const res = await renameApi('stores', 'Siêu Thị A', 'Siêu Thị A Mới');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const rules = APP_DATA.operationOrderStoreMixedApprovalRules;
    assert.deepStrictEqual(rules.find(r => r.id === 2).stores, ['Siêu Thị A Mới'], 'LỖI ĐÃ VÁ: rename siêu thị phải cascade vào rule.stores[] (danh sách ngoại lệ)');
    assert.deepStrictEqual(rules.find(r => r.id === 1).stores, [], 'Dòng không khai ngoại lệ không bị đụng tới');
  });

  // 10/2026 — field MỚI `jobTitleDept` (xem defaults.js::operationOrderStoreMixedApprovalRules): dòng
  // mode 'JOBTITLE' gán cố định 1 phòng ban HO cụ thể, đổi tên phòng ban đó phải cascade field này giống
  // hệt lớp lỗi jobTitle/stores ở trên (nếu không, dòng cấu hình tra ra TÊN CŨ -> 0 approver).
  await run('depts: đổi tên -> cascade operationOrderStoreMixedApprovalRules[].jobTitleDept (field MỚI, gán phòng ban HO cho dòng mode JOBTITLE)', async () => {
    resetState();
    const res = await renameApi('depts', 'Phòng IT', 'Phòng Công Nghệ Thông Tin');
    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    const rules = APP_DATA.operationOrderStoreMixedApprovalRules;
    assert.strictEqual(rules.find(r => r.id === 1).jobTitleDept, 'Phòng Công Nghệ Thông Tin', 'jobTitleDept phải cascade sang TÊN MỚI');
    assert.strictEqual(rules.find(r => r.id === 2).stores[0], 'Siêu Thị A', 'Dòng không liên quan (siêu thị, không phải phòng ban) không bị đụng tới');
  });

  await run('jobTitles/storeJobTitles/stores/depts: đổi tên -> CŨNG cascade sang itPriceWholesaleStoreMixedApprovalRules (trước đây collection này hoàn toàn KHÔNG được cascade)', async () => {
    resetState();
    await renameApi('jobTitles', 'Trưởng phòng', 'Trưởng Phòng Ban');
    let wsRules = APP_DATA.itPriceWholesaleStoreMixedApprovalRules;
    assert.strictEqual(wsRules.find(r => r.id === 1).jobTitle, 'Trưởng Phòng Ban', 'jobTitles rename phải cascade sang itPriceWholesaleStoreMixedApprovalRules[].jobTitle');

    resetState();
    await renameApi('storeJobTitles', 'Giám Đốc Siêu Thị', 'Giám Đốc Siêu Thị (Mới)');
    wsRules = APP_DATA.itPriceWholesaleStoreMixedApprovalRules;
    assert.strictEqual(wsRules.find(r => r.id === 2).jobTitle, 'Giám Đốc Siêu Thị (Mới)', 'storeJobTitles rename phải cascade sang itPriceWholesaleStoreMixedApprovalRules[].jobTitle');

    resetState();
    await renameApi('stores', 'Siêu Thị A', 'Siêu Thị A Mới');
    wsRules = APP_DATA.itPriceWholesaleStoreMixedApprovalRules;
    assert.deepStrictEqual(wsRules.find(r => r.id === 2).stores, ['Siêu Thị A Mới'], 'stores rename phải cascade sang itPriceWholesaleStoreMixedApprovalRules[].stores[]');

    resetState();
    await renameApi('depts', 'Phòng IT', 'Phòng Công Nghệ Thông Tin');
    wsRules = APP_DATA.itPriceWholesaleStoreMixedApprovalRules;
    assert.strictEqual(wsRules.find(r => r.id === 1).jobTitleDept, 'Phòng Công Nghệ Thông Tin', 'depts rename phải cascade sang itPriceWholesaleStoreMixedApprovalRules[].jobTitleDept');
  });

  await run('Route: khoá danh mục không hợp lệ -> 400', async () => {
    resetState();
    const res = await renameApi('someRandomKey', 'a', 'b');
    assert.strictEqual(res.status, 400);
  });

  await run('Route: người không phải admin bị chặn 403, không đổi gì', async () => {
    resetState();
    const res = await renameApi('licenseTypes', 'Giấy phép A', 'X', EMP);
    assert.strictEqual(res.status, 403);
    assert.deepStrictEqual(APP_DATA.licenseTypes, ['Giấy phép A', 'Giấy phép B']);
  });

  await run('Route: stores/jobTitles/storeJobTitles (3 khoá CŨ) vẫn hoạt động bình thường, không bị phá bởi 6 khoá mới', async () => {
    resetState();
    const res = await renameApi('stores', 'Siêu Thị A', 'Siêu Thị A Mới');
    assert.strictEqual(res.status, 200);
    assert.ok(res.body.catalog.includes('Siêu Thị A Mới'));
    assert.strictEqual(APP_DATA.users[0].dept, 'Phòng IT', 'user thuộc phòng IT không bị ảnh hưởng bởi rename siêu thị');
  });

  server.close();
  console.log('');
  console.log(`==== ${passed}/${passed + failed} scenario(s) passed${failed ? `, ${failed} FAILED` : ''} ====`);
  if (failed > 0) process.exitCode = 1;
})();
