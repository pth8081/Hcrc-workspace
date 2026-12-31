// server/tests/test-checklist.js
//
// Regression test cho module "Checklist Đánh Giá Siêu Thị" (lib/checklist.js + routes/checklist.js) —
// cùng khuôn tests/test-payroll.js: stub lib/appData/lib/recordStore/lib/auth (checklistTemplates/
// checklistSubmissions là MIGRATED_COLLECTIONS, xem lib/recordStore.js), chạy thẳng express router THẬT.
//
//   1. Vòng đời template: sửa/xoá chỉ khi DRAFT; kích hoạt tự lưu trữ bản ACTIVE khác cùng templateCode;
//      nhân bản tạo version+1 DRAFT.
//   2. Bảo mật STORE_SELF (Mục 7.1): storeCode LUÔN suy từ user.dept, storeCode client gửi lên bị bỏ qua.
//   3. Phạm vi CONTROL_AUDIT: kiểm soát viên ngoài checklistAuditScope bị 403.
//   4. Chấm điểm/nộp bài: lỗi nghiêm trọng ép isPassed=false bất kể %; thiếu câu bắt buộc/thiếu ảnh minh
//      chứng cho câu lỗi đều chặn nộp bài.
//   5. Phản hồi kết quả: chỉ đúng siêu thị của bài CONTROL_AUDIT mới phản hồi được.
//
// Chạy: node server/tests/test-checklist.js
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

const ADMIN = { username: 'admin', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', posType: 'HO', perms: { admin: true }, active: true };
// MANAGER: HO user KHÔNG có quyền checklist nào (11/2026 LÀM GỌN — quản lý mẫu đã dời hẳn vào Cấu Hình
// Nghiệp Vụ, CHỈ admin, không còn checklistTemplateManage cấp cho non-admin) — giữ lại user này đúng vai
// "non-admin bị chặn mọi hành động CRUD mẫu" cho các test 403 bên dưới.
const MANAGER = { username: 'qltc1', name: 'Nhân Viên HO (không phải admin)', dept: 'Phòng Vận Hành', posType: 'HO', perms: {}, active: true };
const REPORTER = { username: 'bc1', name: 'Người Xem Báo Cáo', dept: 'Phòng Vận Hành', posType: 'HO', perms: { checklistReportView: true }, active: true };
// AUDITOR: checklistAtvstpExecute PHẲNG (11/2026 — thay checklistAuditScope cũ) — "ai được chọn thì thực
// hiện TẤT CẢ siêu thị", không còn phạm vi riêng theo siêu thị.
const AUDITOR = { username: 'ks1', name: 'Kiểm Soát Viên', dept: 'Phòng Vận Hành', posType: 'HO', perms: { checklistAtvstpExecute: true }, active: true };
const STORE_A_EMP = { username: 'nva', name: 'Nhân Viên Siêu Thị A', dept: 'Siêu thị A', posType: 'STORE', perms: { checklistExecute: true }, active: true };
const STORE_B_EMP = { username: 'nvb', name: 'Nhân Viên Siêu Thị B', dept: 'Siêu thị B', posType: 'STORE', perms: { checklistExecute: true }, active: true };
// STORE_A_EMP_NO_PERM: cùng Vị Trí Siêu Thị hợp lệ như STORE_A_EMP nhưng KHÔNG có checklistExecute —
// dùng riêng cho test "có Vị Trí Siêu Thị nhưng chưa được admin cấp quyền vẫn phải bị chặn" (9/2026).
const STORE_A_EMP_NO_PERM = { username: 'nva_noperm', name: 'Nhân Viên Siêu Thị A (chưa cấp quyền)', dept: 'Siêu thị A', posType: 'STORE', perms: {}, active: true };
// HO_WITH_SCOPE: HO user (không gắn siêu thị) được cấp checklistExecute + checklistExecuteScope — tính
// năng MỚI (11/2026, vá gap "HO user không bao giờ thực hiện được STORE_SELF" theo đúng yêu cầu người
// dùng "nếu không thuộc siêu thị nào thì phải chọn thêm siêu thị mới được thực hiện").
const HO_WITH_SCOPE = { username: 'ho_scope', name: 'Nhân Viên HO (có phạm vi thực hiện)', dept: 'Phòng Vận Hành', posType: 'HO', perms: { checklistExecute: true, checklistExecuteScope: { all: false, depts: ['Siêu thị B'] } }, active: true };
// HO_NO_SCOPE: HO user được cấp checklistExecute nhưng CHƯA được admin cấp thêm checklistExecuteScope —
// phải vẫn bị chặn (không tự nhiên suy ra siêu thị nào để làm).
const HO_NO_SCOPE = { username: 'ho_noscope', name: 'Nhân Viên HO (chưa có phạm vi)', dept: 'Phòng Vận Hành', posType: 'HO', perms: { checklistExecute: true }, active: true };
let USERS = [ADMIN, MANAGER, REPORTER, AUDITOR, STORE_A_EMP, STORE_B_EMP, STORE_A_EMP_NO_PERM, HO_WITH_SCOPE, HO_NO_SCOPE];

let RECORDS;
function resetRecords() {
  RECORDS = { checklistTemplates: [], checklistSubmissions: [] };
}
resetRecords();

let PORT = 0;
let CURRENT_USERNAME = ADMIN.username;
let idSeq = 1000;

// STORES: đúng danh mục thật cần cho resolveStoreCodeForSubmission() đối chiếu (LỖI ĐÃ VÁ, rà soát
// chuyên sâu 2 — storeCode giờ phải khớp Danh Mục Siêu Thị thật, xem lib/checklist.js).
const STORES = ['Siêu thị A', 'Siêu thị B'];
stubModule('lib/appData', {
  getAppDataValue: async () => null,
  getAppDataValueCached: async (key) => (key === 'stores' ? STORES : null),
  getAllAppData: async () => ({}),
  withLockedAppDataValue: async (key, fn) => fn(null)
});

stubModule('lib/recordStore', {
  getAllForCollection: async (collection) => RECORDS[collection] || [],
  // KHÔNG tự gán id nếu record thiếu — mirror ĐÚNG lib/recordStore.js thật (insertRecord() dùng thẳng
  // record.id làm tham số SQL BigInt, không tự sinh id hộ). Mock trước đây tự Object.assign({id:...},
  // record) che mất 1 lỗi thật ở routes/checklist.js (clone/submission thiếu "id:" trước khi gọi
  // insertRecord() -> record.id=undefined -> lỗi 500 thật ở production, không tái hiện được ở đây vì
  // mock tự vá hộ) — xem phản hồi thực tế "Bắt Đầu Test báo lỗi" đã fix ở routes/checklist.js.
  insertRecord: async (collection, record) => {
    if (record.id == null) throw new Error(`insertRecord('${collection}', ...) thiếu record.id — lib/recordStore.js thật KHÔNG tự sinh id hộ, phải gán id: Date.now() trước khi gọi`);
    RECORDS[collection] = RECORDS[collection] || [];
    RECORDS[collection].push(record);
    return record;
  },
  withLockedRecordForCollection: async (collection, id, mutatorFn) => {
    const list = RECORDS[collection] || [];
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) { const err = new Error('Không tìm thấy bản ghi'); err.statusCode = 404; throw err; }
    const updated = await mutatorFn(list[idx]);
    list[idx] = updated;
    return updated;
  },
  withAppLock: async (key, fn) => fn(),
  deleteRecordForCollection: async (collection, id, checkFn, actor) => {
    const list = RECORDS[collection] || [];
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) { const err = new Error('Không tìm thấy bản ghi'); err.statusCode = 404; throw err; }
    await checkFn(list[idx]);
    list.splice(idx, 1);
    return true;
  }
});

stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const fresh = USERS.find(u => u.username === CURRENT_USERNAME);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, name: fresh.name };
    req.freshUser = fresh;
    req.allUsers = USERS;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});

const express = require('express');
const { createRunner, assertEqual, assertIncludes } = require('./testHarness');
const checklistRoutes = require('../routes/checklist');
const checklist = require('../lib/checklist');

function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/checklist', checklistRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => { PORT = server.address().port; resolve(server); });
  });
}

async function api(method, urlPath, body, asUser) {
  if (asUser) CURRENT_USERNAME = asUser.username;
  const res = await fetch(`http://127.0.0.1:${PORT}${urlPath}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}

// Seed thẳng qua RECORDS + lib/checklist.js thật (bỏ qua routes/create.js — route tạo mới DRAFT dùng
// khuôn generic create engine, test riêng ở createValidation.js, không thuộc phạm vi test này).
function seedTemplate(overrides) {
  const core = checklist.assertTemplateCoreFields(Object.assign({
    templateCode: 'CL_TEST', templateName: 'Checklist Kiểm Tra', templateType: 'STORE_SELF', passThreshold: 80
  }, overrides));
  const questions = checklist.validateChecklistQuestions(overrides?.questions || [
    {
      text: 'Vệ sinh khu vực quầy có đạt không?', isRequired: true, maxScore: 10,
      options: [
        { text: 'Đạt', scoreValue: 10, isPassing: true },
        { text: 'Không đạt (lỗi nghiêm trọng)', scoreValue: 0, isPassing: false, isCriticalFail: true }
      ]
    }
  ]);
  const template = Object.assign({
    id: idSeq++, status: 'DRAFT', version: 1, clonedFromTemplateId: null, activatedAt: null,
    creator: 'admin', creatorName: 'Quản Trị Viên'
  }, core, { questions });
  RECORDS.checklistTemplates.push(template);
  return template;
}

// v21.0 — LOẠI 2: DEDUCTION ("Trừ điểm theo hạng mục", theo file VSATTP người dùng gửi).
function seedDeductionTemplate(overrides) {
  const core = checklist.assertTemplateCoreFields(Object.assign({
    templateCode: 'CL_DED_TEST', templateName: 'Checklist Trừ Điểm Kiểm Tra', templateType: 'CONTROL_AUDIT',
    templateKind: 'DEDUCTION'
  }, overrides));
  const categories = checklist.validateChecklistCategories(overrides?.categories || [
    {
      name: 'CHẤT LƯỢNG SẢN PHẨM', maxDeduction: 30,
      subItems: [
        { name: 'Chất lượng cảm quan', maxDeduction: 30, criteria: [{ description: 'Bao bì không nguyên vẹn', perInstanceValue: 2, ruleText: 'Cho 1 mã SP không phù hợp' }] },
        { name: 'Hạn sử dụng', maxDeduction: null, criteria: [{ description: 'Sản phẩm hết hạn sử dụng', perInstanceValue: 4, ruleText: 'Cho 1 mã SP không phù hợp' }] }
      ]
    },
    {
      name: 'NHÂN VIÊN', maxDeduction: 5,
      subItems: [{ name: 'Đồng phục', maxDeduction: 5, criteria: [{ description: 'Không đúng đồng phục', perInstanceValue: 2 }] }]
    }
  ]);
  const template = Object.assign({
    id: idSeq++, status: 'DRAFT', version: 1, clonedFromTemplateId: null, activatedAt: null,
    creator: 'admin', creatorName: 'Quản Trị Viên'
  }, core, { categories });
  RECORDS.checklistTemplates.push(template);
  return template;
}

async function main() {
  const server = await startApp();
  const run = createRunner();

  try {
    // ===== 1. Vòng đời template =====
    await run.run('Template: chỉ sửa được khi còn DRAFT', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ACTIVE';
      const res = await api('POST', `/api/checklist/templates/${t.id}/edit`, { templateCode: t.templateCode, templateName: 'Đổi tên', templateType: 'STORE_SELF', questions: t.questions }, ADMIN);
      assertEqual(res.status, 409, 'Sửa template ACTIVE phải bị từ chối (409)');
    });

    await run.run('Template: kích hoạt tự lưu trữ bản ACTIVE khác cùng templateCode', async () => {
      resetRecords();
      const t1 = seedTemplate();
      const oldActive = seedTemplate({ templateCode: t1.templateCode });
      oldActive.status = 'ACTIVE';
      const res = await api('POST', `/api/checklist/templates/${t1.id}/activate`, {}, ADMIN);
      assertEqual(res.status, 200, 'Kích hoạt DRAFT phải thành công');
      assertEqual(res.body.item.status, 'ACTIVE', 'Template vừa kích hoạt phải chuyển ACTIVE');
      const refreshedOld = RECORDS.checklistTemplates.find(x => x.id === oldActive.id);
      assertEqual(refreshedOld.status, 'ARCHIVED', 'Bản ACTIVE cũ cùng mã phải tự chuyển ARCHIVED');
    });

    // v23.5: người dùng phản ánh sau khi bấm "⏸️ Dừng" (ACTIVE -> ARCHIVED) thì không còn cách nào kích
    // hoạt LẠI đúng bản đó (trước đây /activate CHỈ nhận DRAFT) — mở rộng cho phép kích hoạt thẳng từ
    // ARCHIVED, không tạo dòng mới/không tăng version, chỉ đổi trạng thái.
    await run.run('Template: kích hoạt LẠI được từ ARCHIVED (không chỉ DRAFT) — v23.5', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ARCHIVED';
      const res = await api('POST', `/api/checklist/templates/${t.id}/activate`, {}, ADMIN);
      assertEqual(res.status, 200, 'Kích hoạt lại từ ARCHIVED phải thành công');
      assertEqual(res.body.item.status, 'ACTIVE', 'Phải chuyển đúng về ACTIVE');
      assertEqual(res.body.item.version, t.version, 'Kích hoạt lại KHÔNG được tăng version (khác Nhân Bản)');
    });
    await run.run('Template: kích hoạt lại từ ARCHIVED cũng tự lưu trữ bản ACTIVE khác cùng mã', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ARCHIVED';
      const otherActive = seedTemplate({ templateCode: t.templateCode });
      otherActive.status = 'ACTIVE';
      const res = await api('POST', `/api/checklist/templates/${t.id}/activate`, {}, ADMIN);
      assertEqual(res.status, 200, 'Kích hoạt lại phải thành công');
      const refreshedOther = RECORDS.checklistTemplates.find(x => x.id === otherActive.id);
      assertEqual(refreshedOther.status, 'ARCHIVED', 'Bản ACTIVE khác cùng mã phải tự chuyển ARCHIVED');
    });
    await run.run('Template: KHÔNG kích hoạt được template đang ACTIVE sẵn (chỉ nhận DRAFT/ARCHIVED)', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ACTIVE';
      const res = await api('POST', `/api/checklist/templates/${t.id}/activate`, {}, ADMIN);
      assertEqual(res.status, 409, 'Kích hoạt 1 template đã ACTIVE sẵn phải bị từ chối (409)');
    });

    await run.run('Template: nhân bản tạo bản DRAFT version+1', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ACTIVE'; t.version = 3;
      const res = await api('POST', `/api/checklist/templates/${t.id}/clone`, {}, ADMIN);
      assertEqual(res.status, 200, 'Nhân bản phải thành công');
      assertEqual(res.body.item.status, 'DRAFT', 'Bản nhân bản phải là DRAFT');
      assertEqual(res.body.item.version, 4, 'Bản nhân bản phải là version+1');
      assertEqual(res.body.item.clonedFromTemplateId, t.id, 'Phải ghi lại nguồn nhân bản');
    });

    // 11/2026 LÀM GỌN: quản lý mẫu (tạo/sửa/nhân bản/kích hoạt/dừng/xoá) giờ CHỈ ADMIN — không còn
    // checklistTemplateManage cấp riêng cho non-admin như trước (v23.4 mới chỉ siết riêng route Xoá).
    await run.run('Template: non-admin (MANAGER) bị chặn 403 ở MỌI hành động quản lý mẫu — edit/activate/clone/deactivate/delete', async () => {
      resetRecords();
      const t = seedTemplate();
      const resEdit = await api('POST', `/api/checklist/templates/${t.id}/edit`, { templateCode: t.templateCode, templateName: 'x', templateType: 'STORE_SELF', questions: t.questions }, MANAGER);
      assertEqual(resEdit.status, 403, 'Sửa mẫu không phải admin thì bị chặn (403)');
      const resActivate = await api('POST', `/api/checklist/templates/${t.id}/activate`, {}, MANAGER);
      assertEqual(resActivate.status, 403, 'Kích hoạt mẫu không phải admin thì bị chặn (403)');
      const resClone = await api('POST', `/api/checklist/templates/${t.id}/clone`, {}, MANAGER);
      assertEqual(resClone.status, 403, 'Nhân bản mẫu không phải admin thì bị chặn (403)');
      t.status = 'ACTIVE';
      const resDeactivate = await api('POST', `/api/checklist/templates/${t.id}/deactivate`, {}, MANAGER);
      assertEqual(resDeactivate.status, 403, 'Dừng mẫu không phải admin thì bị chặn (403)');
      const resDelete = await api('POST', `/api/checklist/templates/${t.id}/delete`, {}, MANAGER);
      assertEqual(resDelete.status, 403, 'Manager không phải admin thì không xoá được (403)');
    });
    await run.run('Template: Admin xoá được ARCHIVED nếu CHƯA có ai nộp bài', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ARCHIVED';
      const res = await api('POST', `/api/checklist/templates/${t.id}/delete`, {}, ADMIN);
      assertEqual(res.status, 200, 'Admin xoá ARCHIVED chưa có bài nộp phải thành công');
    });
    await run.run('Template: Admin KHÔNG xoá được ARCHIVED nếu ĐÃ có người nộp bài (tránh mồ côi báo cáo cũ)', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ARCHIVED';
      RECORDS.checklistSubmissions.push({ id: idSeq++, templateId: t.id, status: 'SUBMITTED' });
      const res = await api('POST', `/api/checklist/templates/${t.id}/delete`, {}, ADMIN);
      assertEqual(res.status, 409, 'Xoá template đã có bài nộp phải bị từ chối (409), gợi ý dùng Dừng thay thế');
    });
    await run.run('Template: "Dừng" (deactivate) chuyển ACTIVE -> ARCHIVED, không cần kích hoạt bản khác', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ACTIVE';
      const res = await api('POST', `/api/checklist/templates/${t.id}/deactivate`, {}, ADMIN);
      assertEqual(res.status, 200, 'Dừng phải thành công');
      assertEqual(res.body.item.status, 'ARCHIVED', 'Sau khi Dừng phải chuyển ARCHIVED');
    });
    await run.run('Template: "Dừng" chỉ áp dụng cho ACTIVE — DRAFT/ARCHIVED bị chặn', async () => {
      resetRecords();
      const t = seedTemplate();
      const res = await api('POST', `/api/checklist/templates/${t.id}/deactivate`, {}, ADMIN);
      assertEqual(res.status, 409, 'Dừng 1 template DRAFT phải bị từ chối (409)');
    });
    await run.run('Template: nhân bản giờ CHO PHÉP cả từ ARCHIVED (không chỉ ACTIVE) — phục vụ nút "Sửa" mới', async () => {
      resetRecords();
      const t = seedTemplate();
      t.status = 'ARCHIVED'; t.version = 2;
      const res = await api('POST', `/api/checklist/templates/${t.id}/clone`, {}, ADMIN);
      assertEqual(res.status, 200, 'Nhân bản từ ARCHIVED phải thành công');
      assertEqual(res.body.item.status, 'DRAFT', 'Bản nhân bản phải là DRAFT');
    });

    // ===== LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 10/2026, mức Trung bình): submissions/:id/delete trước đây
    // không có gì gọi tới từ client + hoàn toàn KHÔNG state-gating (checkFn rỗng `() => {}`) — xoá được
    // BẤT KỲ bài nào ở BẤT KỲ trạng thái nào, kể cả bài đã SUBMITTED/đã tính điểm/đã có phản hồi siêu
    // thị, nếu bị gọi trực tiếp qua API. Đã thêm state gating mirror templates/:id/delete: CHỈ xoá được
    // khi còn DRAFT. =====
    await run.run('Submission: xoá được bài còn DRAFT (chưa nộp)', async () => {
      resetRecords();
      const sub = { id: idSeq++, templateId: 1, status: 'DRAFT' };
      RECORDS.checklistSubmissions.push(sub);
      const res = await api('POST', `/api/checklist/submissions/${sub.id}/delete`, {}, ADMIN);
      assertEqual(res.status, 200, 'Xoá bài DRAFT phải thành công');
      assertEqual(RECORDS.checklistSubmissions.length, 0, 'Bài DRAFT phải bị xoá khỏi collection');
    });
    await run.run('Submission: KHÔNG xoá được bài đã SUBMITTED (LỖI ĐÃ VÁ — trước đây xoá được, mất dữ liệu báo cáo/kiểm soát)', async () => {
      resetRecords();
      const sub = { id: idSeq++, templateId: 1, status: 'SUBMITTED', totalScore: 90, isPassed: true };
      RECORDS.checklistSubmissions.push(sub);
      const res = await api('POST', `/api/checklist/submissions/${sub.id}/delete`, {}, ADMIN);
      assertEqual(res.status, 409, 'Xoá bài đã nộp phải bị chặn (409)');
      assertEqual(RECORDS.checklistSubmissions.length, 1, 'Bài đã nộp KHÔNG được xoá khỏi collection');
    });
    await run.run('Submission: người không phải admin (requireManage) bị chặn 403 kể cả bài DRAFT', async () => {
      resetRecords();
      const sub = { id: idSeq++, templateId: 1, status: 'DRAFT' };
      RECORDS.checklistSubmissions.push(sub);
      const res = await api('POST', `/api/checklist/submissions/${sub.id}/delete`, {}, STORE_A_EMP);
      assertEqual(res.status, 403, 'Không có quyền quản lý thì không xoá được (403)');
    });

    // ===== 2. Bảo mật STORE_SELF (Mục 7.1) =====
    await run.run('STORE_SELF: storeCode LUÔN suy từ user.dept, bỏ qua storeCode client gửi lên', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị B (giả mạo)' }, STORE_A_EMP);
      assertEqual(res.status, 200, 'STORE_SELF hợp lệ phải bắt đầu được');
      assertEqual(res.body.item.storeCode, 'Siêu thị A', 'storeCode phải LUÔN là dept thật của user, không phải giá trị client gửi lên');
    });

    await run.run('STORE_SELF: người không có quyền checklistExecute nào bị chặn 403 (kể cả không gắn siêu thị)', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, MANAGER);
      assertEqual(res.status, 403, 'Không có checklistExecute thì không tự đánh giá được');
    });

    // 11/2026 (vá gap theo đúng yêu cầu người dùng): HO user (KHÔNG gắn siêu thị) được cấp checklistExecute
    // vẫn phải chọn thêm checklistExecuteScope + tự chọn 1 siêu thị trong phạm vi mỗi lần bắt đầu bài.
    await run.run('STORE_SELF: HO có checklistExecute nhưng CHƯA được cấp checklistExecuteScope -> 403', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị B' }, HO_NO_SCOPE);
      assertEqual(res.status, 403, 'Chưa được cấp phạm vi siêu thị nào thì vẫn không thực hiện được dù có checklistExecute');
    });
    await run.run('STORE_SELF: HO có checklistExecuteScope nhưng KHÔNG chọn siêu thị -> 400 (phải chọn)', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, HO_WITH_SCOPE);
      assertEqual(res.status, 400, 'Có phạm vi nhưng chưa chọn siêu thị cụ thể thì phải báo thiếu lựa chọn');
    });
    await run.run('STORE_SELF: HO chọn siêu thị NGOÀI phạm vi checklistExecuteScope -> 403', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị A' }, HO_WITH_SCOPE);
      assertEqual(res.status, 403, 'Phạm vi chỉ cấp Siêu thị B -> chọn Siêu thị A phải bị chặn');
    });
    await run.run('STORE_SELF: HO chọn ĐÚNG siêu thị trong phạm vi checklistExecuteScope -> 200', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị B' }, HO_WITH_SCOPE);
      assertEqual(res.status, 200, 'Đúng phạm vi được cấp phải cho phép bắt đầu');
      assertEqual(res.body.item.storeCode, 'Siêu thị B', 'storeCode phải đúng siêu thị HO chọn');
    });

    // checklistExecute (9/2026, yêu cầu người dùng, đổi tên 11/2026): quyền gác việc LÀM checklist Thường
    // — người ở Vị Trí Siêu Thị nhưng CHƯA được admin cấp quyền này vẫn phải bị chặn dù posType/dept đều
    // hợp lệ (khác nhánh test ở trên — nhánh đó test thiếu quyền hoàn toàn, nhánh này test thiếu QUYỀN
    // dù có Vị Trí Siêu Thị hợp lệ).
    await run.run('STORE_SELF: có Vị Trí Siêu Thị hợp lệ nhưng CHƯA được cấp quyền checklistExecute -> vẫn bị chặn 403', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP_NO_PERM);
      assertEqual(res.status, 403, 'Chưa được cấp quyền Đánh Giá Checklist thì dù có Vị Trí Siêu Thị vẫn không tự đánh giá được');
    });

    await run.run('canAccessChecklistModule(): người ở Vị Trí Siêu Thị nhưng không có quyền checklist nào -> vẫn vào được để xem kết quả siêu thị mình (v33.28); người khối văn phòng thì không', () => {
      assertEqual(checklist.canAccessChecklistModule(STORE_A_EMP_NO_PERM), true, 'Nhân viên siêu thị được xem kết quả của siêu thị mình');
      assertEqual(checklist.canAccessChecklistModule({ ...STORE_A_EMP_NO_PERM, posType: 'HO' }), false, 'Khối văn phòng không có quyền checklist nào thì không thấy');
      assertEqual(checklist.canAccessChecklistModule(STORE_A_EMP), true, 'Đối chứng: có checklistExecute thì vẫn thấy tab như cũ');
    });

    await run.run('STORE_SELF: admin không gắn Vị Trí Siêu Thị vẫn test được nếu tự chọn siêu thị (storeCode do admin gửi lên được tin, khác hẳn user thường)', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const blocked = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, ADMIN);
      assertEqual(blocked.status, 400, 'Admin KHÔNG chọn siêu thị thì vẫn bị chặn (không có storeCode nào để dùng)');
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị B' }, ADMIN);
      assertEqual(res.status, 200, 'Admin CÓ chọn siêu thị thì bắt đầu được (mục đích test mẫu)');
      assertEqual(res.body.item.storeCode, 'Siêu thị B', 'storeCode phải đúng giá trị admin chọn (khác quy tắc "luôn = user.dept" áp dụng cho người dùng thường)');
    });

    // ===== 3. checklistAtvstpExecute (11/2026 LÀM GỌN — PHẲNG, thay checklistAuditScope cũ) =====
    await run.run('CONTROL_AUDIT: checklistAtvstpExecute PHẲNG -> kiểm soát viên thực hiện được BẤT KỲ siêu thị nào (không còn phạm vi riêng)', async () => {
      resetRecords();
      const t = seedTemplate({ templateType: 'CONTROL_AUDIT' }); t.status = 'ACTIVE';
      const resB = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị B' }, AUDITOR);
      assertEqual(resB.status, 200, 'checklistAtvstpExecute PHẲNG -> Siêu thị B cũng phải cho phép');
      const resA = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị A' }, AUDITOR);
      assertEqual(resA.status, 200, 'Siêu thị A cũng phải cho phép');
      assertEqual(resA.body.item.storeCode, 'Siêu thị A', 'storeCode phải đúng siêu thị được chọn');
    });

    await run.run('CONTROL_AUDIT: người KHÔNG có checklistAtvstpExecute bị chặn 403 dù chọn đúng siêu thị', async () => {
      resetRecords();
      const t = seedTemplate({ templateType: 'CONTROL_AUDIT' }); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị A' }, REPORTER);
      assertEqual(res.status, 403, 'REPORTER chỉ có checklistReportView, không có checklistAtvstpExecute -> phải bị chặn');
    });

    await run.run('CONTROL_AUDIT: thiếu storeCode bị từ chối', async () => {
      resetRecords();
      const t = seedTemplate({ templateType: 'CONTROL_AUDIT' }); t.status = 'ACTIVE';
      const res = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, AUDITOR);
      assertEqual(res.status, 400, 'CONTROL_AUDIT bắt buộc chọn storeCode');
    });

    // ===== 4. Chấm điểm / nộp bài =====
    await run.run('Finalize: thiếu câu bắt buộc bị chặn nộp bài', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const res = await api('POST', `/api/checklist/submissions/${start.body.item.id}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 400, 'Chưa trả lời câu bắt buộc thì không nộp bài được');
    });

    // LỖI THẬT vừa phát hiện (người dùng báo qua ảnh chụp): chọn ĐÚNG đáp án trên màn hình rồi bấm thẳng
    // "Nộp Bài" (KHÔNG bấm "Lưu Nháp" trước) vẫn báo nhầm "Còn N câu hỏi bắt buộc chưa trả lời" — vì
    // TRƯỚC ĐÂY finalizeChecklistSubmission() (module-checklist.js) gửi body RỖNG {}, route /finalize chỉ
    // chấm điểm trên sub.answers đã lưu SẴN trong DB (rỗng từ lúc /start, chưa từng gọi /answers). Test
    // này mô phỏng ĐÚNG luồng lỗi: gọi thẳng /finalize kèm answers[] trong body, KHÔNG gọi /answers trước.
    await run.run('BUG THẬT: bấm "Nộp Bài" ngay (KHÔNG bấm "Lưu Nháp" trước) với answers gửi kèm thẳng trong /finalize vẫn phải nộp được', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const passOption = t.questions[0].options.find(o => o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      // KHÔNG gọi POST /answers ở đây — mô phỏng đúng người dùng chưa từng bấm "Lưu Nháp".
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`,
        { answers: [{ questionId: t.questions[0].id, optionIds: [passOption.id], note: '' }] }, STORE_A_EMP);
      assertEqual(res.status, 200, 'Gửi kèm answers ngay trong request finalize phải nộp bài được, không báo nhầm thiếu câu bắt buộc');
      assertEqual(res.body.item.isPassed, true, 'Trả lời đầy đủ + không lỗi phải đạt');
    });

    await run.run('BUG THẬT (mirror DEDUCTION): "Nộp Bài" ngay với deductions gửi kèm thẳng trong /finalize vẫn phải nộp được', async () => {
      resetRecords();
      const t = seedDeductionTemplate(); t.status = 'ACTIVE';
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị A' }, AUDITOR);
      assertEqual(start.status, 200, 'CONTROL_AUDIT đúng phạm vi phải bắt đầu được');
      const subId = start.body.item.id;
      // KHÔNG gọi POST /answers ở đây — mô phỏng đúng người dùng chưa từng bấm "Lưu Nháp".
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, { deductions: [] }, AUDITOR);
      assertEqual(res.status, 200, 'Loại mẫu DEDUCTION không có khái niệm câu bắt buộc — phải nộp được ngay cả khi gửi kèm deductions rỗng');
    });

    await run.run('Finalize: KHÔNG gửi answers trong body (client cũ) vẫn dùng đúng sub.answers đã lưu nháp sẵn (không bị xoá trắng oan)', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const passOption = t.questions[0].options.find(o => o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [passOption.id], note: '' }] }, STORE_A_EMP);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Đã lưu nháp trước đó, gọi /finalize body rỗng (client cũ) vẫn phải nộp được bình thường như trước nay');
      assertEqual(res.body.item.isPassed, true, 'Phải dùng đúng answers đã lưu nháp, không bị coi là rỗng');
    });

    await run.run('Finalize: chọn lựa chọn lỗi nghiêm trọng ép isPassed=false bất kể % (ảnh minh chứng KHÔNG còn bắt buộc)', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const failOption = t.questions[0].options.find(o => o.isCriticalFail);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      // LỖI ĐÃ VÁ (yêu cầu người dùng 9/2026 — "Checklist siêu thị bỏ bắt buộc up ảnh khi không đạt"):
      // trước đây câu trả lời Lỗi nghiêm trọng CHƯA đính ảnh minh chứng bị chặn cứng (400) — nay phải
      // nộp bài được NGAY dù chưa có ảnh (assertReadyToFinalize() đã bỏ đoạn chặn này).
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [failOption.id], note: '' }] }, STORE_A_EMP);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Câu trả lời Lỗi nghiêm trọng CHƯA có ảnh minh chứng vẫn phải nộp bài được (không còn bắt buộc ảnh)');
      assertEqual(res.body.item.hasCriticalFail, true, 'Phải ghi nhận có lỗi nghiêm trọng');
      assertEqual(res.body.item.isPassed, false, 'Lỗi nghiêm trọng phải ép isPassed=false bất kể % điểm');
    });

    await run.run('CL-09: lựa chọn Lỗi nghiêm trọng NHƯNG lỡ vẫn mang cờ isPassing=true (lỗi cấu hình mẫu) — vẫn nộp được dù chưa có ảnh', async () => {
      resetRecords();
      // Mô phỏng ĐÚNG kịch bản đã tìm thấy: builder UI mặc định isPassing:true khi thêm lựa chọn mới,
      // người tạo mẫu tick thêm "Lỗi nghiêm trọng" nhưng quên bỏ tick "Đạt" — validateChecklistQuestions()
      // không có ràng buộc nào chặn 2 cờ cùng true, nên đây là dữ liệu mẫu HOÀN TOÀN hợp lệ ở tầng đó.
      const t = seedTemplate({
        questions: [{
          text: 'Vệ sinh khu vực quầy có đạt không?', isRequired: true, maxScore: 10,
          options: [
            { text: 'Đạt', scoreValue: 10, isPassing: true },
            { text: 'Lỗi nghiêm trọng (lỡ vẫn tick Đạt)', scoreValue: 10, isPassing: true, isCriticalFail: true }
          ]
        }]
      });
      t.status = 'ACTIVE';
      const misconfiguredOption = t.questions[0].options.find(o => o.isCriticalFail);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [misconfiguredOption.id], note: '' }] }, STORE_A_EMP);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Chọn Lỗi nghiêm trọng mà chưa có ảnh minh chứng vẫn phải nộp bài được (không còn bắt buộc ảnh), bất kể isPassing đang là gì trên lựa chọn đó');
      assertEqual(res.body.item.hasCriticalFail, true, 'Vẫn phải ghi nhận có lỗi nghiêm trọng');
      assertEqual(res.body.item.isPassed, false, 'Lỗi nghiêm trọng vẫn phải ép isPassed=false dù isPassing=true trên lựa chọn đã chọn');
    });

    await run.run('Finalize: không lỗi, đạt ngưỡng % thì isPassed=true', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const passOption = t.questions[0].options.find(o => o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [passOption.id], note: '' }] }, STORE_A_EMP);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Trả lời đầy đủ, không lỗi phải nộp bài được');
      assertEqual(res.body.item.isPassed, true, 'Đạt điểm và không lỗi nghiêm trọng phải isPassed=true');
      assertEqual(res.body.item.scorePercent, 100, 'Chọn đúng lựa chọn tối đa điểm phải đạt 100%');
    });

    await run.run('Bài đã SUBMITTED không sửa/nộp lại được', async () => {
      resetRecords();
      const t = seedTemplate(); t.status = 'ACTIVE';
      const passOption = t.questions[0].options.find(o => o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [passOption.id] }] }, STORE_A_EMP);
      await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 409, 'Bài đã nộp không thể nộp lại lần nữa');
    });

    // ===== 5. Phản hồi kết quả (Kết Quả & Phản Hồi) =====
    await run.run('Store-response: chỉ đúng siêu thị của bài CONTROL_AUDIT mới phản hồi được', async () => {
      resetRecords();
      const t = seedTemplate({ templateType: 'CONTROL_AUDIT' }); t.status = 'ACTIVE';
      const passOption = t.questions[0].options.find(o => o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị A' }, AUDITOR);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [passOption.id] }] }, AUDITOR);
      await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, AUDITOR);

      const wrongStore = await api('POST', `/api/checklist/submissions/${subId}/store-response`, { responseText: 'Đã khắc phục' }, STORE_B_EMP);
      assertEqual(wrongStore.status, 403, 'Nhân viên siêu thị KHÁC không được phản hồi kết quả');

      const viewOnly = await api('POST', `/api/checklist/submissions/${subId}/store-response`, { responseText: 'x' }, STORE_A_EMP_NO_PERM); assertEqual(viewOnly.status, 403, 'người chỉ được xem thì không gửi phản hồi được');
      const correctStore = await api('POST', `/api/checklist/submissions/${subId}/store-response`, { responseText: 'Đã khắc phục' }, STORE_A_EMP);
      assertEqual(correctStore.status, 200, 'Đúng nhân viên siêu thị được đánh giá phải phản hồi được');
      assertEqual(correctStore.body.item.storeResponseText, 'Đã khắc phục', 'Nội dung phản hồi phải được lưu đúng');
    });

    // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): route store-response chưa từng chặn gửi lại (chỉ đòi
    // status==='SUBMITTED') nhưng client (module-checklist.js) ẨN VĨNH VIỄN ô nhập sau khi đã có
    // storeResponseText — siêu thị không có cách nào sửa/nộp lại phản hồi gõ nhầm. Đã thêm nút "✏️ Sửa
    // phản hồi" ở client (không đổi gì phía server, route này vốn đã cho phép) — test này khoá lại đúng
    // hành vi server đã đúng từ trước để không bị vô tình thắt chặt thêm sau này.
    await run.run('LỖI ĐÃ VÁ: store-response gọi LẦN 2 (nộp lại/sửa) với nội dung mới -> vẫn 200, ghi đè đúng nội dung mới', async () => {
      resetRecords();
      const t = seedTemplate({ templateType: 'CONTROL_AUDIT' }); t.status = 'ACTIVE';
      const passOption = t.questions[0].options.find(o => o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị A' }, AUDITOR);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [passOption.id] }] }, AUDITOR);
      await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, AUDITOR);

      await api('POST', `/api/checklist/submissions/${subId}/store-response`, { responseText: 'Phản hồi lần 1 (gõ nhầm)' }, STORE_A_EMP);
      const second = await api('POST', `/api/checklist/submissions/${subId}/store-response`, { responseText: 'Phản hồi lần 2 (đã sửa đúng)' }, STORE_A_EMP);
      assertEqual(second.status, 200, 'Gửi lại lần 2 phải thành công, không bị chặn');
      assertEqual(second.body.item.storeResponseText, 'Phản hồi lần 2 (đã sửa đúng)', 'Nội dung phải được ghi đè thành nội dung mới nhất');
      // LỖI ĐÃ VÁ (rà soát chuyên sâu 2, mức Trung bình — "ghi đè không giới hạn, không lưu vết bản cũ"):
      // bản CŨ (lần 1) phải được lưu vào storeResponseHistory[] TRƯỚC KHI bị ghi đè, không mất dữ liệu.
      assertEqual(Array.isArray(second.body.item.storeResponseHistory) && second.body.item.storeResponseHistory.length === 1, true,
        'Phải có đúng 1 bản trong lịch sử (bản lần 1)', second.body.item.storeResponseHistory);
      assertEqual(second.body.item.storeResponseHistory[0].text, 'Phản hồi lần 1 (gõ nhầm)', 'Lịch sử phải giữ ĐÚNG nội dung bản lần 1');

      const third = await api('POST', `/api/checklist/submissions/${subId}/store-response`, { responseText: 'Phản hồi lần 3' }, STORE_A_EMP);
      assertEqual(third.body.item.storeResponseHistory.length, 2, 'Lần ghi đè thứ 2 phải APPEND thêm 1 bản nữa vào lịch sử (không xoá bản cũ)');
      assertEqual(third.body.item.storeResponseHistory[1].text, 'Phản hồi lần 2 (đã sửa đúng)', 'Bản thứ 2 trong lịch sử phải đúng nội dung lần 2');
    });

    // ===== CL-06: template không còn ACTIVE (đã bị thay bằng bản clone/kích hoạt khác) vẫn phải xem
    // được nếu user có bài nộp tham chiếu đúng template đó — nếu không, người từng làm bài mất khả năng
    // tra cứu lại câu hỏi/đáp án gốc ngay khi có ai kích hoạt bản mới thay thế (xem lib/recordViewScope.js).
    await run.run('CL-06: template ARCHIVED vẫn xem được nếu user có bài nộp (checklistSubmissions) tham chiếu tới nó', () => {
      const { canViewChecklistTemplate, filterChecklistTemplatesForUser } = require('../lib/recordViewScope');
      const archived = { id: 501, status: 'ARCHIVED', templateCode: 'CL_OLD', templateType: 'STORE_SELF' };
      const otherArchived = { id: 502, status: 'ARCHIVED', templateCode: 'CL_OTHER', templateType: 'STORE_SELF' };
      const ownSubmission = { id: 1, templateId: 501, submittedByUsername: STORE_A_EMP.username, status: 'SUBMITTED', storeCode: 'Siêu thị A' };
      const appData = { checklistSubmissions: [ownSubmission] };

      assertEqual(canViewChecklistTemplate(STORE_A_EMP, archived, appData), true, 'user có bài nộp tham chiếu template ARCHIVED phải xem được template đó');
      assertEqual(canViewChecklistTemplate(STORE_A_EMP, otherArchived, appData), false, 'user KHÔNG có bài nộp nào tham chiếu template ARCHIVED khác vẫn phải bị chặn');
      assertEqual(canViewChecklistTemplate(STORE_B_EMP, archived, appData), false, 'user khác (không phải chủ bài nộp) không được xem template ARCHIVED qua lỗ hổng này');

      const live = [{ id: 91, status: 'ACTIVE', templateType: 'CONTROL_AUDIT' }, { id: 92, status: 'ACTIVE', templateType: 'CONTROL_AUDIT' }], bai = (templateId, storeCode, status) => ({ id: templateId, templateId, templateType: 'CONTROL_AUDIT', storeCode, status, submittedByUsername: 'ks' });
      const seen = (subs) => filterChecklistTemplatesForUser(live, STORE_A_EMP_NO_PERM, { checklistSubmissions: subs, checklistTemplates: live }).map(t => t.id).join();
      assertEqual(seen([bai(91, 'Siêu thị A', 'SUBMITTED'), bai(92, 'Siêu thị B', 'SUBMITTED')]), '91', 'v33.28: người chỉ xem mở được chi tiết bài của siêu thị mình với mẫu đang dùng, không thấy mẫu của siêu thị khác'); assertEqual(seen([bai(91, 'Siêu thị A', 'DRAFT')]), '', 'bài nháp thì không');
      const visible = filterChecklistTemplatesForUser([archived, otherArchived], STORE_A_EMP, appData);
      assertEqual(visible.length, 1, 'filterChecklistTemplatesForUser phải chỉ giữ lại đúng 1 template được tham chiếu');
      assertEqual(visible[0].id, 501, 'template giữ lại phải đúng là template được bài nộp tham chiếu');
    });

    // ===== 6 (v20.9): trừ điểm (scoreValue âm) cho câu "yêu cầu vàng" + sàn tổng điểm ở 0 =====
    await run.run('SCORED: scoreValue âm hợp lệ (không bị validate chặn) — dùng để trừ điểm', () => {
      const questions = checklist.validateChecklistQuestions([{
        text: 'Có tuân thủ PCCC không?', isRequired: true, maxScore: 0,
        options: [
          { text: 'Đạt', scoreValue: 0, isPassing: true },
          { text: 'Không đạt', scoreValue: -20, isPassing: false, isCriticalFail: true }
        ]
      }], 'SCORED');
      assertEqual(questions[0].options[1].scoreValue, -20, 'scoreValue âm phải được giữ nguyên, không bị ép về 0/dương');
    });

    await run.run('LỖI ĐÃ VÁ (rà soát chuyên sâu 2, mức Trung bình): câu MULTIPLE_CHOICE chọn nhiều lựa chọn cùng lúc không được vượt trần maxScore của CHÍNH câu đó', () => {
      const questions = checklist.validateChecklistQuestions([{
        type: 'MULTIPLE_CHOICE', text: 'Các hạng mục đạt (chọn nhiều)?', isRequired: true, maxScore: 10,
        options: [
          { text: 'Hạng mục 1', scoreValue: 10, isPassing: true },
          { text: 'Hạng mục 2', scoreValue: 10, isPassing: true },
          { text: 'Hạng mục 3', scoreValue: 10, isPassing: true }
        ]
      }], 'SCORED');
      const template = { scoringMode: 'SCORED', passThreshold: null, questions };
      // Chọn cả 3 lựa chọn (mỗi lựa chọn 10đ, cộng dồn thô = 30) -> TRƯỚC KHI VÁ: totalScore=30 dù
      // q.maxScore chỉ là 10 (scorePercent vượt hẳn 100%, luôn "Đạt" bất kể ngưỡng bao nhiêu).
      const scoringAll3 = checklist.computeChecklistScoring(template, [
        { questionId: questions[0].id, optionIds: questions[0].options.map(o => o.id) }
      ]);
      assertEqual(scoringAll3.totalScore, 10, 'Chọn cả 3 lựa chọn (30đ thô) phải bị CHẶN TRẦN về đúng maxScore=10 của câu, không phải 30');
      assertEqual(scoringAll3.maxPossibleScore, 10, 'maxPossibleScore = maxScore của câu (chỉ có 1 câu)');
      assertEqual(scoringAll3.scorePercent, 100, 'scorePercent phải đúng 100% (không vượt), không phải 300%');
      // Chọn 2/3 lựa chọn (20đ thô) vẫn phải bị chặn về 10 (vẫn vượt trần).
      const scoringAll2 = checklist.computeChecklistScoring(template, [
        { questionId: questions[0].id, optionIds: [questions[0].options[0].id, questions[0].options[1].id] }
      ]);
      assertEqual(scoringAll2.totalScore, 10, 'Chọn 2/3 lựa chọn (20đ thô) vẫn phải bị chặn về đúng maxScore=10');
      // Chỉ chọn 1 lựa chọn (10đ, đúng bằng trần) -> KHÔNG đổi hành vi cũ, vẫn ra đúng 10.
      const scoringOne = checklist.computeChecklistScoring(template, [
        { questionId: questions[0].id, optionIds: [questions[0].options[0].id] }
      ]);
      assertEqual(scoringOne.totalScore, 10, 'Chọn đúng 1 lựa chọn (10đ, bằng trần) vẫn phải ra đúng 10 như trước');
    });

    await run.run('Finalize: chọn đáp án âm điểm ở 1 đợt, đợt khác vẫn dương -> tổng điểm/% CHẶN SÀN ở 0 (không hiển thị số âm)', async () => {
      resetRecords();
      const t = seedTemplate({
        questions: [
          {
            text: 'Câu thường (10đ)', isRequired: true, maxScore: 10,
            options: [{ text: 'Đạt', scoreValue: 10, isPassing: true }, { text: 'Không đạt', scoreValue: 0, isPassing: false }]
          },
          {
            text: 'Yêu cầu vàng (trừ 20đ nếu không đạt)', isRequired: true, maxScore: 0,
            options: [{ text: 'Đạt', scoreValue: 0, isPassing: true }, { text: 'Không đạt', scoreValue: -20, isPassing: false, isCriticalFail: true }]
          }
        ]
      });
      t.status = 'ACTIVE';
      const q1Pass = t.questions[0].options.find(o => o.isPassing);
      const q2Fail = t.questions[1].options.find(o => o.isCriticalFail);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [
        { questionId: t.questions[0].id, optionIds: [q1Pass.id] },
        { questionId: t.questions[1].id, optionIds: [q2Fail.id] }
      ] }, STORE_A_EMP);
      await checklistAttachFakePhoto(subId, t.questions[1].id);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Đủ ảnh minh chứng phải nộp bài được');
      // 10 (câu 1) + (-20) (câu 2) = -10 tổng thô -> CHẶN SÀN về 0 (không hiển thị số âm ra báo cáo).
      assertEqual(res.body.item.totalScore, 0, 'Tổng điểm phải chặn sàn ở 0, không cho xuống âm dù cộng dồn ra số âm');
      assertEqual(res.body.item.scorePercent, 0, 'scorePercent cũng phải chặn sàn ở 0 tương ứng');
      assertEqual(res.body.item.hasCriticalFail, true, 'Vẫn phải ghi nhận lỗi nghiêm trọng ở câu yêu cầu vàng');
      assertEqual(res.body.item.isPassed, false, 'Lỗi nghiêm trọng vẫn ép isPassed=false (không phụ thuộc điểm)');
    });

    // ===== 7 (v20.9): scoringMode PASS_FAIL_ONLY — ẩn hẳn điểm/%, Đạt/Không đạt suy từ isPassing =====
    // 11/2026 ĐỢT 2 (theo yêu cầu người dùng — xem computeChecklistScoring()): PASS_FAIL_ONLY KHÔNG còn bị
    // ép cứng passThreshold về null nữa — cho phép đặt ngưỡng theo TỈ LỆ SỐ CÂU ĐẠT. Đảo ngược assertion
    // so với trước (test gốc kiểm tra hành vi CŨ đã chủ động đổi).
    await run.run('assertTemplateCoreFields: PASS_FAIL_ONLY giờ GIỮ passThreshold client gửi (không ép về null nữa)', () => {
      const core = checklist.assertTemplateCoreFields({
        templateCode: 'CL_PF', templateName: 'Checklist Pass/Fail', templateType: 'STORE_SELF',
        scoringMode: 'PASS_FAIL_ONLY', passThreshold: 80
      });
      assertEqual(core.scoringMode, 'PASS_FAIL_ONLY', 'scoringMode phải giữ đúng giá trị hợp lệ client gửi');
      assertEqual(core.passThreshold, 80, 'PASS_FAIL_ONLY giờ GIỮ NGUYÊN passThreshold client gửi (80), không ép về null nữa');
    });

    await run.run('validateChecklistQuestions: PASS_FAIL_ONLY ép cứng maxScore/scoreValue về 0 (bỏ qua số client gửi)', () => {
      const questions = checklist.validateChecklistQuestions([{
        text: 'Đồng phục có đúng quy định không?', isRequired: true, maxScore: 50,
        options: [{ text: 'Đạt', scoreValue: 999, isPassing: true }, { text: 'Không đạt', scoreValue: -50, isPassing: false }]
      }], 'PASS_FAIL_ONLY');
      assertEqual(questions[0].maxScore, 0, 'PASS_FAIL_ONLY phải ép maxScore về 0 dù client gửi 50');
      assertEqual(questions[0].options[0].scoreValue, 0, 'PASS_FAIL_ONLY phải ép scoreValue đáp án Đạt về 0 dù client gửi 999');
      assertEqual(questions[0].options[1].scoreValue, 0, 'PASS_FAIL_ONLY phải ép scoreValue đáp án Không đạt về 0 dù client gửi -50');
    });

    await run.run('Finalize PASS_FAIL_ONLY: mọi câu chọn đáp án Đạt -> isPassed=true, KHÔNG có điểm/% nào được lưu (chưa đặt ngưỡng -> giữ hành vi cũ)', async () => {
      resetRecords();
      const t = seedTemplate({
        // passThreshold: null GHI ĐÈ default 80 của seedTemplate() — test này CHỦ ĐÍCH kiểm tra hành vi
        // KHI CHƯA đặt ngưỡng (tương thích ngược), khác các test "ĐỢT 2" bên dưới có đặt ngưỡng cụ thể.
        scoringMode: 'PASS_FAIL_ONLY', passThreshold: null,
        questions: [{
          text: 'Khu vực có sạch sẽ không?', isRequired: true,
          options: [{ text: 'Đạt', isPassing: true }, { text: 'Không đạt', isPassing: false }]
        }]
      });
      t.status = 'ACTIVE';
      const passOption = t.questions[0].options.find(o => o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [passOption.id] }] }, STORE_A_EMP);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Trả lời đầy đủ phải nộp bài được');
      assertEqual(res.body.item.isPassed, true, 'Mọi câu chọn đáp án Đạt -> isPassed=true');
      assertEqual(res.body.item.totalScore, null, 'PASS_FAIL_ONLY KHÔNG được lưu totalScore (ẩn chấm điểm hoàn toàn, không chỉ ẩn ở UI)');
      assertEqual(res.body.item.maxPossibleScore, null, 'PASS_FAIL_ONLY KHÔNG được lưu maxPossibleScore');
      assertEqual(res.body.item.scorePercent, null, 'PASS_FAIL_ONLY KHÔNG được lưu scorePercent');
    });

    await run.run('Finalize PASS_FAIL_ONLY: chọn 1 đáp án "Không đạt" (không phải lỗi nghiêm trọng), CHƯA đặt ngưỡng -> isPassed=false (giữ hành vi cũ "sai 1 câu thua cả bài")', async () => {
      resetRecords();
      const t = seedTemplate({
        scoringMode: 'PASS_FAIL_ONLY', passThreshold: null,
        questions: [{
          text: 'Khu vực có sạch sẽ không?', isRequired: true,
          options: [{ text: 'Đạt', isPassing: true }, { text: 'Không đạt', isPassing: false }]
        }]
      });
      t.status = 'ACTIVE';
      const failOption = t.questions[0].options.find(o => !o.isPassing);
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers: [{ questionId: t.questions[0].id, optionIds: [failOption.id] }] }, STORE_A_EMP);
      await checklistAttachFakePhoto(subId, t.questions[0].id);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Đủ ảnh minh chứng phải nộp bài được');
      assertEqual(res.body.item.isPassed, false, 'PASS_FAIL_ONLY: có câu chọn đáp án Không đạt -> cả bài Không đạt (suy TRỰC TIẾP từ isPassing, không qua %)');
      assertEqual(res.body.item.scorePercent, null, 'Vẫn không có scorePercent nào được lưu dù isPassed=false');
    });

    // ===== 7b (11/2026 ĐỢT 2, theo yêu cầu người dùng kèm ảnh demo thật): PASS_FAIL_ONLY CÓ đặt ngưỡng
    // -> "Đạt" tính theo TỈ LỆ số câu Đạt / số câu đã trả lời, KHÔNG còn "sai 1 câu thua cả bài" =====
    function buildFiveQuestionPassFailTemplate(overrides) {
      const questions = [];
      for (let i = 1; i <= 5; i++) {
        questions.push({
          text: `Câu ${i}: có đạt không?`, isRequired: true,
          options: [{ text: 'Đạt', isPassing: true }, { text: 'Không đạt', isPassing: false }]
        });
      }
      return seedTemplate(Object.assign({ scoringMode: 'PASS_FAIL_ONLY', questions }, overrides));
    }
    async function submitFiveQuestionsOneFail(t) {
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      const answers = t.questions.map((q, i) => {
        const wantFail = i === 0; // câu đầu tiên trả lời "Không đạt", 4 câu còn lại "Đạt" -> 4/5 = 80%
        const opt = q.options.find(o => o.isPassing !== wantFail);
        return { questionId: q.id, optionIds: [opt.id] };
      });
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { answers }, STORE_A_EMP);
      await checklistAttachFakePhoto(subId, t.questions[0].id);
      return api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
    }

    await run.run('Finalize PASS_FAIL_ONLY (ĐỢT 2): làm 5 câu đạt 4 câu (80%), ngưỡng=80 -> isPassed=true, KHÁC hành vi cũ', async () => {
      resetRecords();
      const t = buildFiveQuestionPassFailTemplate({ passThreshold: 80 });
      t.status = 'ACTIVE';
      const res = await submitFiveQuestionsOneFail(t);
      assertEqual(res.status, 200, 'Nộp bài phải thành công');
      assertEqual(res.body.item.answeredCount, 5, 'Đã trả lời 5/5 câu');
      assertEqual(res.body.item.passedCount, 4, '4/5 câu được chọn đáp án Đạt');
      assertEqual(res.body.item.totalVisibleCount, 5, 'Tổng 5 câu hiển thị');
      assertEqual(res.body.item.scorePercent, 80, 'Tỉ lệ = 4/5 = 80%, được lưu vì mẫu ĐÃ đặt ngưỡng');
      assertEqual(res.body.item.isPassed, true, 'Đạt 4/5 (80%) >= ngưỡng 80% -> isPassed=true, KHÁC hành vi "sai 1 câu thua cả bài" trước đây');
    });

    await run.run('Finalize PASS_FAIL_ONLY (ĐỢT 2): làm 5 câu đạt 4 câu (80%), ngưỡng=90 -> isPassed=false (80% < 90%)', async () => {
      resetRecords();
      const t = buildFiveQuestionPassFailTemplate({ passThreshold: 90 });
      t.status = 'ACTIVE';
      const res = await submitFiveQuestionsOneFail(t);
      assertEqual(res.status, 200, 'Nộp bài phải thành công');
      assertEqual(res.body.item.scorePercent, 80, 'Tỉ lệ vẫn = 80%');
      assertEqual(res.body.item.isPassed, false, '80% < ngưỡng 90% -> isPassed=false');
    });

    await run.run('Finalize PASS_FAIL_ONLY (ĐỢT 2): có ngưỡng nhưng vẫn chọn Lỗi nghiêm trọng -> isPassed=false TUYỆT ĐỐI dù tỉ lệ đạt ngưỡng', async () => {
      resetRecords();
      const t = seedTemplate({
        scoringMode: 'PASS_FAIL_ONLY', passThreshold: 50,
        questions: [
          { text: 'Câu 1', isRequired: true, options: [{ text: 'Đạt', isPassing: true }, { text: 'Lỗi nghiêm trọng', isPassing: false, isCriticalFail: true }] },
          { text: 'Câu 2', isRequired: true, options: [{ text: 'Đạt', isPassing: true }, { text: 'Không đạt', isPassing: false }] }
        ]
      });
      t.status = 'ACTIVE';
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id }, STORE_A_EMP);
      const subId = start.body.item.id;
      const critOption = t.questions[0].options.find(o => o.isCriticalFail);
      const passOption = t.questions[1].options.find(o => o.isPassing);
      await api('POST', `/api/checklist/submissions/${subId}/answers`, {
        answers: [{ questionId: t.questions[0].id, optionIds: [critOption.id] }, { questionId: t.questions[1].id, optionIds: [passOption.id] }]
      }, STORE_A_EMP);
      await checklistAttachFakePhoto(subId, t.questions[0].id);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, STORE_A_EMP);
      assertEqual(res.status, 200, 'Nộp bài phải thành công (đã có ảnh minh chứng)');
      // 1/2 = 50% >= ngưỡng 50%, nhưng Lỗi nghiêm trọng phải PHỦ QUYẾT tuyệt đối.
      assertEqual(res.body.item.isPassed, false, 'Lỗi nghiêm trọng luôn isPassed=false, bất kể tỉ lệ có đạt ngưỡng hay không');
    });

    // ===== 8 (v21.0) — LOẠI 2: DEDUCTION ("Trừ điểm theo hạng mục", theo file VSATTP người dùng gửi) =====
    await run.run('validateChecklistCategories(): hạng mục con KHÔNG đặt trần riêng (maxDeduction=null) -> giữ null, KHÔNG tự gán = trần hạng mục lớn ở bước validate (chỉ áp dụng lúc CHẤM ĐIỂM)', () => {
      const categories = checklist.validateChecklistCategories([
        { name: 'A', maxDeduction: 30, subItems: [
          { name: 'A1', maxDeduction: null, criteria: [{ description: 'crit', perInstanceValue: 2 }] }
        ] }
      ]);
      assertEqual(categories[0].subItems[0].maxDeduction, null, 'maxDeduction null phải giữ nguyên null ở bước validate');
    });

    await run.run('validateChecklistCategories(): thiếu tên hạng mục/hạng mục con/mô tả tiêu chí đều bị chặn rõ ràng', () => {
      let err1 = null;
      try { checklist.validateChecklistCategories([{ name: '', maxDeduction: 10, subItems: [] }]); } catch (e) { err1 = e; }
      assertEqual(err1?.status, 400, 'Thiếu tên hạng mục phải bị chặn 400');

      let err2 = null;
      try { checklist.validateChecklistCategories([{ name: 'A', maxDeduction: 10, subItems: [] }]); } catch (e) { err2 = e; }
      assertEqual(err2?.status, 400, 'Hạng mục không có hạng mục con nào phải bị chặn 400');

      let err3 = null;
      try { checklist.validateChecklistCategories([{ name: 'A', maxDeduction: 10, subItems: [{ name: 'A1', criteria: [{ description: '' }] }] }]); } catch (e) { err3 = e; }
      assertEqual(err3?.status, 400, 'Tiêu chí thiếu mô tả phải bị chặn 400');
    });

    await run.run('computeDeductionScoring(): hạng mục con KHÔNG có trần riêng -> dùng TRỌN VẸN trần hạng mục lớn (không chia đều)', () => {
      const t = { categories: checklist.validateChecklistCategories([
        { name: 'A', maxDeduction: 30, subItems: [
          { name: 'A1', maxDeduction: null, criteria: [{ description: 'c1', perInstanceValue: 2 }] }
        ] }
      ]), passThreshold: null };
      const scoring = checklist.computeDeductionScoring(t, [{ criteriaId: 1, deductedPoints: 5 }]);
      assertEqual(scoring.totalScore, 25, 'A1 dùng trọn trần 30 của hạng mục A -> 30-5=25');
      assertEqual(scoring.maxPossibleScore, 30, 'maxPossibleScore = tổng trần các hạng mục lớn');
    });

    await run.run('computeDeductionScoring(): trừ vượt trần hạng mục con -> điểm hạng mục con đó CHẶN SÀN ở 0 (không kéo âm sang hạng mục khác)', () => {
      const t = { categories: checklist.validateChecklistCategories([
        { name: 'A', maxDeduction: 30, subItems: [
          { name: 'A1', maxDeduction: 10, criteria: [{ description: 'c1', perInstanceValue: 2 }] },
          { name: 'A2', maxDeduction: 20, criteria: [{ description: 'c2', perInstanceValue: 2 }] }
        ] }
      ]), passThreshold: null };
      // A1 (trần 10) bị trừ 15 -> chặn sàn 0 (không phải -5); A2 (trần 20) không bị trừ gì -> giữ nguyên 20.
      const scoring = checklist.computeDeductionScoring(t, [{ criteriaId: 1, deductedPoints: 15 }]);
      assertEqual(scoring.totalScore, 20, 'A1=max(0,10-15)=0, A2=20 -> tổng 20');
    });

    await run.run('computeDeductionScoring(): tổng điểm hạng mục con CHẶN THÊM 1 lớp sàn ở trần hạng mục lớn (đề phòng cấu hình trần con cộng lại vượt trần cha)', () => {
      const t = { categories: checklist.validateChecklistCategories([
        { name: 'A', maxDeduction: 30, subItems: [
          { name: 'A1', maxDeduction: 25, criteria: [{ description: 'c1' }] },
          { name: 'A2', maxDeduction: 25, criteria: [{ description: 'c2' }] } // 25+25=50 > trần cha 30 — cấu hình "lệch" nhưng vẫn phải an toàn
        ] }
      ]), passThreshold: null };
      const scoring = checklist.computeDeductionScoring(t, []); // không trừ gì -> A1=25, A2=25, tổng thô 50
      assertEqual(scoring.totalScore, 30, 'Tổng điểm hạng mục A phải chặn ở đúng trần 30 dù 2 hạng mục con cộng lại ra 50');
    });

    await run.run('LỖI ĐÃ VÁ (rà soát chuyên sâu 2, mức Cao): 2 hạng mục con KHÔNG trần riêng trong CÙNG 1 hạng mục lớn không được "nuốt trọn" điểm trừ của nhau', () => {
      const t = { categories: checklist.validateChecklistCategories([
        { name: 'A', maxDeduction: 10, subItems: [
          { name: 'A1', maxDeduction: null, criteria: [{ description: 'c1' }] },
          { name: 'A2', maxDeduction: null, criteria: [{ description: 'c2' }] }
        ] }
      ]), passThreshold: null };
      // Trước khi vá: A1 bị trừ hết (còn lại 0) nhưng A2 KHÔNG bị trừ gì vẫn "chiếm" nguyên 1 bản trần 10
      // riêng -> cộng dồn 0+10=10 -> Math.min(10,10)=10 -> scorePercent=100% dù ĐÃ trừ tối đa ở A1.
      const scoringDeduct10 = checklist.computeDeductionScoring(t, [{ criteriaId: 1, deductedPoints: 10 }]);
      assertEqual(scoringDeduct10.totalScore, 0, 'Trừ tối đa 10/10 ở A1 -> totalScore phải về 0, KHÔNG được ra 10 (100%)');
      assertEqual(scoringDeduct10.scorePercent, 0, 'scorePercent phải về 0%, không phải 100%');
      // Trừ 5/10 (thay vì 10) -> đúng tỷ lệ 5/10 = 50%, không phải 100%.
      const scoringDeduct5 = checklist.computeDeductionScoring(t, [{ criteriaId: 1, deductedPoints: 5 }]);
      assertEqual(scoringDeduct5.totalScore, 5, 'Trừ 5/10 -> totalScore phải đúng 5 (còn lại đúng theo tỷ lệ), không được ra 10 (100%)');
      assertEqual(scoringDeduct5.scorePercent, 50, 'scorePercent phải đúng 50%');
      // 2 hạng mục con CÙNG bị trừ -> điểm trừ phải CỘNG DỒN (không phải mỗi dòng tính riêng rồi cộng phần còn lại).
      const scoringBoth = checklist.computeDeductionScoring(t, [
        { criteriaId: 1, deductedPoints: 5 }, { criteriaId: 2, deductedPoints: 5 }
      ]);
      assertEqual(scoringBoth.totalScore, 0, 'A1 trừ 5 + A2 trừ 5 = 10 (đúng bằng trần) -> totalScore phải về 0');
    });

    await run.run('computeDeductionScoring(): hạng mục con CÓ trần riêng vẫn bị chặn ĐÚNG trần riêng đó trước khi cộng vào hạng mục lớn (không đổi hành vi cũ)', () => {
      const t = { categories: checklist.validateChecklistCategories([
        { name: 'A', maxDeduction: 10, subItems: [
          { name: 'A1', maxDeduction: 6, criteria: [{ description: 'c1' }] }, // có trần riêng
          { name: 'A2', maxDeduction: null, criteria: [{ description: 'c2' }] } // không trần riêng
        ] }
      ]), passThreshold: null };
      // A1 (trần riêng 6) bị trừ 8 (VƯỢT trần riêng) -> chỉ tính 6 vào tổng điểm trừ dùng của hạng mục lớn
      // (không tính nguyên 8). A2 (không trần riêng) trừ 3 -> tính nguyên 3. Tổng dùng = 6+3=9 -> 10-9=1.
      const scoring = checklist.computeDeductionScoring(t, [
        { criteriaId: 1, deductedPoints: 8 }, { criteriaId: 2, deductedPoints: 3 }
      ]);
      assertEqual(scoring.totalScore, 1, 'A1 chặn ở trần riêng 6 (không phải 8) + A2 trừ 3 -> 10-(6+3)=1');
    });

    await run.run('Template: templateKind BẤT BIẾN — sửa (edit) cố đổi từ DEDUCTION sang QA (hoặc ngược lại) phải bị chặn 400', async () => {
      resetRecords();
      const t = seedDeductionTemplate();
      const res = await api('POST', `/api/checklist/templates/${t.id}/edit`, {
        templateCode: t.templateCode, templateName: t.templateName, templateType: t.templateType,
        templateKind: 'QA', questions: [{ text: 'x', options: [{ text: 'Đạt', isPassing: true }, { text: 'Không đạt', isPassing: false }] }]
      }, ADMIN);
      assertEqual(res.status, 400, 'Đổi loại mẫu sau khi đã tạo phải bị chặn 400');
    });

    await run.run('Template DEDUCTION: kích hoạt khi chưa có hạng mục nào bị chặn (mirror đúng luật QA "cần ít nhất 1 câu hỏi")', async () => {
      resetRecords();
      const t = seedDeductionTemplate();
      t.categories = [];
      const res = await api('POST', `/api/checklist/templates/${t.id}/activate`, {}, ADMIN);
      assertEqual(res.status, 400, 'Kích hoạt template DEDUCTION rỗng categories phải bị chặn 400');
    });

    await run.run('Finalize DEDUCTION: nộp bài KHÔNG cần ảnh minh chứng (khác QA) dù có tiêu chí bị trừ điểm nhiều', async () => {
      resetRecords();
      const t = seedDeductionTemplate();
      t.status = 'ACTIVE';
      const start = await api('POST', '/api/checklist/submissions/start', { templateId: t.id, storeCode: 'Siêu thị A' }, AUDITOR);
      assertEqual(start.status, 200, 'CONTROL_AUDIT đúng phạm vi phải bắt đầu được');
      const subId = start.body.item.id;
      const c1 = t.categories[0].subItems[0].criteria[0].id; // "Bao bì không nguyên vẹn", cat A max=30 (A1 dùng trọn)
      const c2 = t.categories[0].subItems[1].criteria[0].id; // "Hạn sử dụng", subItem maxDeduction=null -> dùng chung trần cat A (30)
      await api('POST', `/api/checklist/submissions/${subId}/answers`, { deductions: [
        { criteriaId: c1, deductedPoints: 4, description: 'Ớt chuông đỏ mốc', riskLevel: 'A', deadline: '15/05/2026', note: 'Rà soát lại' },
        { criteriaId: c2, deductedPoints: 8, description: 'Hết hạn 2 mã', riskLevel: 'B' }
      ] }, AUDITOR);
      const res = await api('POST', `/api/checklist/submissions/${subId}/finalize`, {}, AUDITOR);
      assertEqual(res.status, 200, 'Nộp bài KHÔNG cần ảnh minh chứng phải thành công (khác QA)');
      // LỖI ĐÃ VÁ (rà soát chuyên sâu 2, mức Cao — "NUỐT TRỌN điểm trừ", xem computeDeductionScoring()):
      // giá trị mong đợi Ở ĐÂY đã sửa lại theo ĐÚNG công thức — TRƯỚC ĐÂY test này (sai) kỳ vọng totalScore
      // = 35 = maxPossibleScore (100%) dù ĐÃ trừ điểm, vì code cũ cho A2 (không trần riêng) "chiếm" nguyên
      // 1 bản trần 30 riêng độc lập với A1, rồi Math.min ở cấp hạng mục lớn xoá mất phần trừ thật.
      // Cách tính ĐÚNG: c1 (A1, có trần riêng=30) trừ 4 -> dùng 4 (dưới trần riêng, không bị cắt bớt).
      // c2 (A2, KHÔNG trần riêng) trừ 8 -> dùng TOÀN BỘ 8 (không quy đổi qua effectiveMax của dòng).
      // categoryDeductionUsed (cat A) = 4+8=12 -> categoryScore = max(0, 30-12) = 18.
      // cat NHÂN VIÊN (max 5) không trừ gì -> 5. totalScore = 18+5 = 23. maxPossibleScore = 30+5=35.
      assertEqual(res.body.item.totalScore, 23, 'Tổng điểm phải đúng (cat A = 30 - (4+8) = 18, cộng cat NHÂN VIÊN nguyên vẹn 5)');
      assertEqual(res.body.item.maxPossibleScore, 35, 'maxPossibleScore = tổng trần các hạng mục lớn (30+5)');
      assertEqual(res.body.item.hasCriticalFail, false, 'DEDUCTION không có khái niệm Lỗi nghiêm trọng — luôn false');
      assertEqual(Array.isArray(res.body.item.deductions) && res.body.item.deductions.length === 2, true, 'deductions phải được lưu lại đầy đủ', res.body.item.deductions);
    });

    run.summary();
  } finally {
    server.close();
  }
}

// Gắn thẳng attachment vào RECORDS (bỏ qua bước upload thật /api/upload — test riêng ở routes/upload.js,
// không thuộc phạm vi test này) để kiểm hành vi assertReadyToFinalize() với answersNeedingPhoto.
async function checklistAttachFakePhoto(subId, questionId) {
  const sub = RECORDS.checklistSubmissions.find(s => s.id === subId);
  const answers = sub.answers.map(a => a.questionId === questionId
    ? Object.assign({}, a, { attachments: [{ fileUrl: '/uploads/fake.jpg', fileName: 'fake.jpg', fileType: 'image/jpeg' }] })
    : a);
  sub.answers = answers;
}

main().then(() => process.exit(process.exitCode || 0)).catch(err => { console.error(err); process.exit(1); });
