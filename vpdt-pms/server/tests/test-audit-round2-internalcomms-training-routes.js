// server/tests/test-audit-round2-internalcomms-training-routes.js
//
// Regression test cho ĐỢT RÀ SOÁT CHUYÊN SÂU VÒNG 2 (9/2026) — cụm "Truyền Thông Nội Bộ / Đào Tạo /
// Tuyển Dụng / HCRC Đồng Hành", phần cần chạy qua ROUTE THẬT (routes/records.js — server tự tính giờ,
// đọc lại bản ghi liên quan, ghi đè payload người xem gửi lên). Phần logic thuần đã tách sang
// tests/test-audit-round2-internalcomms-training-pure.js.
//
// KIẾN TRÚC: giống tests/test-audit-round4-internal-data-gate.js — KHÔNG mở Playwright, chạy thẳng
// express router THẬT (routes/records.js) trong tiến trình Node, chỉ giả lập tầng LƯU TRỮ + middleware
// xác thực.
//
// Mỗi kịch bản gắn với ĐÚNG 1 phát hiện đã vá:
//   #1  POST /trainingClasses/:id/submit-test — lớp ONLINE CHỈ còn gác theo documentIds (đã xem hết giáo
//       trình bắt buộc chưa), KHÔNG còn gác theo cls.endTime nữa (bỏ từ 10/2026, phản ánh người dùng: học
//       xong rồi vẫn phải đợi đúng giờ lịch lớp mới thi được, không liên quan gì tới việc đã học xong).
//   #6  POST /trainingClasses/:id/delete và /trainingDocuments/:id/delete — kiểm tham chiếu trước khi
//       xoá (trước đây deleteAdminOnly() trần, xoá vô điều kiện).
//   #7  POST /trainingDocuments/:id/track-progress — durationSeconds/pageCount (MẪU SỐ hoàn thành) ép
//       về đúng giá trị THẬT trên bản ghi trainingDocuments, không tin payload người xem gửi lên.
//   #11 POST /internalPosts/:id/unpin — route gỡ ghim mới.
//   #12 POST /internalPosts/:id/delete — route xoá mới (admin-only).
//
// Chạy: node server/tests/test-audit-round2-internalcomms-training-routes.js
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

let PORT = 0;

// ===================== Seed =====================
const ADMIN = { username: 'admin', name: 'Quản Trị Viên', dept: 'Ban Giám Đốc', perms: { admin: true }, active: true };
const TRAINER = { username: 'dt1', name: 'Cán Bộ Đào Tạo', dept: 'Hành Chính', perms: { trainingManage: true }, active: true };
const NV1 = { username: 'nv1', name: 'Nhân Viên Một', dept: 'Kinh Doanh', perms: {}, active: true };
const USERS = [ADMIN, TRAINER, NV1];

const RECORDS = {};
const COLLECTIONS = [
  'internalPosts', 'trainingClasses', 'trainingTests', 'trainingTestSubmissions', 'trainingRegistrations',
  'trainingDocuments', 'trainingDocumentProgress', 'onboardingPaths'
];
const FUTURE = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
const PAST = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();

function resetRecords() {
  for (const key of COLLECTIONS) RECORDS[key] = [];
  RECORDS.trainingTests = [{ id: 50, title: 'Bài test ATLĐ', questions: [{ id: 1, type: 'MCQ', points: 10, options: [{ text: 'A', correct: true }, { text: 'B', correct: false }] }] }];
  // Lớp ONLINE, testId=50, endTime TƯƠNG LAI (chưa kết thúc) — kịch bản #1.
  RECORDS.trainingClasses = [
    { id: 900, code: 'LH-001', title: 'Lớp ONLINE', mode: 'ONLINE', status: 'OPEN', testId: 50, passScore: 50, documentIds: [], instructorUsername: null, endTime: FUTURE, creator: TRAINER.username },
    { id: 901, code: 'LH-002', title: 'Lớp không ai đăng ký', mode: 'ONLINE', status: 'OPEN', testId: null, documentIds: [], creator: TRAINER.username, endTime: '' }
  ];
  RECORDS.trainingRegistrations = [
    { id: 700, classId: 900, creator: NV1.username, creatorName: NV1.name, result: 'REGISTERED', viewedDocumentIds: [] }
  ];
  // Tài liệu VIDEO có durationSeconds THẬT = 600s (trainingManage nhập tay lúc thêm) — kịch bản #7.
  RECORDS.trainingDocuments = [
    { id: 800, code: 'TL-001', title: 'Video ATLĐ', docType: 'VIDEO', videoUrl: 'https://www.youtube.com/watch?v=abc', durationSeconds: 600, pageCount: null, uploaderUsername: TRAINER.username }
  ];
  RECORDS.internalPosts = [
    { id: 1, code: 'TN-001', type: 'NEWS', status: 'APPROVED', title: 'Tin ghim', content: 'x', author: ADMIN.username, dept: 'Ban Giám Đốc', comments: [], likes: [], readBy: [], pinned: true, pinExpiresAt: FUTURE, pinnedBy: ADMIN.username },
    { id: 2, code: 'CS-001', type: 'SHARE', status: 'DRAFT', title: 'Bài nháp', content: 'x', author: NV1.username, dept: 'Kinh Doanh', comments: [], likes: [], readBy: [] }
  ];
  RECORDS.trainingTestSubmissions = [];
  RECORDS.trainingDocumentProgress = [];
}
resetRecords();

let CURRENT_USERNAME = ADMIN.username;

const { HttpError } = require('../lib/httpErrors');

stubModule('lib/appData', {
  getAppDataValue: async (key) => (key === 'sensitiveKeywords' ? [] : null),
  getAllAppData: async () => ({ users: USERS, depts: ['Kinh Doanh', 'Hành Chính', 'Ban Giám Đốc'], stores: [] }),
  getAppDataValueCached: async (key) => { if (key === 'employeeProfiles' && PROFILES === 'lỗi') throw new Error('CSDL bận'); return key === 'employeeProfiles' ? PROFILES : null; },
  withLockedAppDataValue: async (key, fn) => fn(null)
});
let PROFILES = [];

const DELETED = [];
stubModule('lib/recordStore', {
  MIGRATED_COLLECTIONS: new Set(COLLECTIONS),
  getAllForCollectionCached: async (c) => RECORDS[c] || [],
  getAllForCollection: async (c) => RECORDS[c] || [],
  getTrashItems: async () => [],
  withLockedRecordForCollection: async (c, id, mutator) => {
    const list = RECORDS[c] || [];
    const idx = list.findIndex(x => x.id === id);
    if (idx === -1) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    const updated = await mutator(list[idx]);
    list[idx] = updated;
    return updated;
  },
  createForCollection: async (c, builderFn) => {
    const list = RECORDS[c] || (RECORDS[c] = []);
    const record = await builderFn(list);
    list.push(record);
    return record;
  },
  insertRecord: async (c, record) => {
    const list = RECORDS[c] || (RECORDS[c] = []);
    list.push(record);
    return record;
  },
  deleteRecordForCollection: async (c, id, checkFn) => {
    const list = RECORDS[c] || [];
    const idx = list.findIndex(x => x.id === id);
    if (idx === -1) throw new HttpError(404, 'Không tìm thấy hồ sơ');
    if (checkFn) await checkFn(list[idx]);
    list.splice(idx, 1);
    DELETED.push(`${c}:${id}`);
  },
  createForCollectionSerialized: async () => { throw new Error('không dùng trong bài test này'); },
  withLockedRecordById: async () => { throw new Error('không dùng trong bài test này'); },
  withAppLock: async (key, fn) => fn()
});

stubModule('lib/taskStore', {
  getAllTasksCached: async () => [], getAllTasks: async () => [],
  insertTask: async () => { throw new Error('không dùng'); },
  withLockedTaskById: async () => { throw new Error('không dùng'); },
  deleteTaskById: async () => { throw new Error('không dùng'); },
  migrateDirectiveTaskLinks: async () => 0
});

stubModule('lib/operationWorkItemStore', {
  getAllWorkItemsCached: async () => [], getAllWorkItems: async () => [], getWorkItemsBySource: async () => [],
  insertWorkItem: async () => { throw new Error('không dùng'); },
  withLockedWorkItemById: async () => { throw new Error('không dùng'); },
  deleteWorkItemById: async () => { throw new Error('không dùng'); },
  deleteWorkItemsByIds: async () => { throw new Error('không dùng'); }
});

stubModule('lib/uploadedFiles', {
  recordUploadedFile: async () => {}, getFileUrlOwners: async () => new Map(),
  assertPayloadFileUrlsOwnedByUser: async () => {}, collectFileUrlsDeep: () => {}
});

stubModule('lib/systemLogStore', { insertSystemLog: async () => {}, getAllSystemLogsCached: async () => [] });

stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const fresh = USERS.find(u => u.username === CURRENT_USERNAME);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, name: fresh.name };
    req.freshUser = fresh;
    req.allUsers = USERS;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next(),
  hashPassword: async (p) => `hashed:${p}`,
  isBcryptHash: (v) => String(v || '').startsWith('hashed:'),
  validatePin: () => null
});

stubModule('lib/emailCrypto', { encryptSecret: (s) => `enc:${s}` });

// ===================== Require code THẬT =====================
const express = require('express');
const { createRunner, assert, assertEqual, assertIncludes } = require('./testHarness');
const recordRoutes = require('../routes/records');

function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/records', recordRoutes);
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

async function main() {
  const server = await startApp();
  const run = createRunner();

  try {
    // ===================================================================================
    // #1 — submit-test ONLINE KHÔNG còn gác theo endTime, CHỈ còn gác theo documentIds
    // ===================================================================================
    await run.run('#1 — Lớp ONLINE có endTime TƯƠNG LAI, KHÔNG có giáo trình bắt buộc: submit-test vẫn thành công NGAY (không chờ tới giờ kết thúc)', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingClasses/900/submit-test', { answers: { 1: 0 } }, NV1);
      assertEqual(res.status, 200, `Phải nộp bài được ngay dù endTime tương lai: ${JSON.stringify(res.body)}`);
      assertEqual(RECORDS.trainingTestSubmissions.length, 1);
    });

    await run.run('v33.79 — nộp bài trả về mã nhân viên của người nộp; chưa gắn hồ sơ hoặc tra lỗi thì bài vẫn lưu, mã để trống', async () => {
      const submit = async (profiles) => { resetRecords(); PROFILES = profiles; const r = await api('POST', '/api/records/trainingClasses/900/submit-test', { answers: { 1: 0 } }, NV1); PROFILES = []; assertEqual(r.status, 200, JSON.stringify(r.body)); assertEqual(RECORDS.trainingTestSubmissions.length, 1); assertEqual(r.body.submission.name, NV1.name); return r.body.employeeCode; };
      assertEqual(await submit([{ username: 'khac', employeeCode: 'BL000' }, { username: 'nv1', employeeCode: 'BL001' }]), 'BL001');
      assertEqual(await submit([{ username: 'khac', employeeCode: 'BL000' }]), null); assertEqual(await submit(null), null); assertEqual(await submit('lỗi'), null);
    });

    await run.run('v33.82 — bắt đầu làm bài trả về mã nhân viên của người đang đăng nhập; tra lỗi thì vẫn làm bài được', async () => {
      const start = async (profiles) => { resetRecords(); PROFILES = profiles; const r = await api('POST', '/api/records/trainingClasses/900/start-test', {}, NV1); PROFILES = []; assertEqual(r.status, 200, JSON.stringify(r.body)); assert(RECORDS.trainingRegistrations[0].testStartedAt, 'vẫn ghi mốc bắt đầu'); return r.body.employeeCode; };
      assertEqual(await start([{ username: 'khac', employeeCode: 'BL000' }, { username: 'nv1', employeeCode: 'BL001' }]), 'BL001'); assertEqual(await start([]), null); assertEqual(await start('lỗi'), null);
    });

    await run.run('v33.83 — lấy mã nhân viên của chính mình trước khi mở bài: không ghi mốc bắt đầu', async () => {
      resetRecords(); PROFILES = [{ username: 'nv1', employeeCode: 'BL001' }]; const r = await api('GET', '/api/records/trainingClasses/all/my-code', undefined, NV1); PROFILES = []; assertEqual(r.status, 200, JSON.stringify(r.body)); assertEqual(r.body.employeeCode, 'BL001'); assert(!RECORDS.trainingRegistrations[0].testStartedAt);
    });

    await run.run('#1 — Lớp ONLINE KHÔNG có endTime (rỗng), KHÔNG có giáo trình bắt buộc: submit-test vẫn thành công bình thường', async () => {
      resetRecords();
      RECORDS.trainingClasses[0].endTime = '';
      const res = await api('POST', '/api/records/trainingClasses/900/submit-test', { answers: { 1: 0 } }, NV1);
      assertEqual(res.status, 200, `Phải nộp bài được dù lớp chưa có endTime: ${JSON.stringify(res.body)}`);
      assertEqual(RECORDS.trainingTestSubmissions.length, 1);
    });

    await run.run('#1 — Lớp ONLINE có giáo trình bắt buộc CHƯA xem hết (dù endTime đã QUA KHỨ): submit-test vẫn bị chặn 409', async () => {
      resetRecords();
      RECORDS.trainingClasses[0].endTime = PAST;
      RECORDS.trainingClasses[0].documentIds = [800];
      const res = await api('POST', '/api/records/trainingClasses/900/submit-test', { answers: {} }, NV1);
      assertEqual(res.status, 409);
      assertIncludes(res.body.error, 'xem hết tài liệu');
      assertEqual(RECORDS.trainingTestSubmissions.length, 0, 'Không được tạo bản ghi nộp bài nào');
    });

    await run.run('#1 — Lớp ONLINE có giáo trình bắt buộc ĐÃ xem hết + endTime TƯƠNG LAI: submit-test vẫn thành công NGAY', async () => {
      resetRecords();
      RECORDS.trainingClasses[0].documentIds = [800];
      RECORDS.trainingRegistrations[0].viewedDocumentIds = [800];
      const res = await api('POST', '/api/records/trainingClasses/900/submit-test', { answers: { 1: 0 } }, NV1);
      assertEqual(res.status, 200, `Phải nộp bài được ngay sau khi xem hết giáo trình, dù endTime tương lai: ${JSON.stringify(res.body)}`);
      assertEqual(RECORDS.trainingTestSubmissions.length, 1);
    });

    // ===================================================================================
    // #6 — chặn xoá trainingClasses/trainingDocuments còn tham chiếu
    // ===================================================================================
    await run.run('#6 — Xoá trainingClasses còn trainingRegistrations tham chiếu -> 409, không xoá', async () => {
      resetRecords();
      DELETED.length = 0;
      const res = await api('POST', '/api/records/trainingClasses/900/delete', {}, ADMIN);
      assertEqual(res.status, 409);
      assertIncludes(res.body.error, 'đăng ký');
      assertEqual(RECORDS.trainingClasses.length, 2, 'Lớp phải còn nguyên');
      assertEqual(DELETED.length, 0);
    });

    await run.run('#6 — Xoá trainingClasses KHÔNG có đăng ký nào -> xoá được bình thường', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingClasses/901/delete', {}, ADMIN);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingClasses.length, 1);
    });

    await run.run('#6 — Xoá trainingDocuments đang nằm trong documentIds của lớp ONLINE CHƯA kết thúc -> 409', async () => {
      resetRecords();
      RECORDS.trainingClasses[1].documentIds = [800]; // lớp 901, endTime rỗng = chưa kết thúc
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, ADMIN);
      assertEqual(res.status, 409);
      assertIncludes(res.body.error, 'ONLINE');
      assertEqual(RECORDS.trainingDocuments.length, 1);
    });

    await run.run('#6 — trainingDocuments chỉ được dùng bởi lớp ONLINE ĐÃ kết thúc -> xoá được', async () => {
      resetRecords();
      RECORDS.trainingClasses[1].documentIds = [800];
      RECORDS.trainingClasses[1].endTime = PAST;
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, ADMIN);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingDocuments.length, 0);
    });

    await run.run('#6 — trainingDocuments KHÔNG được lớp nào dùng -> xoá được bình thường', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, ADMIN);
      assertEqual(res.status, 200);
    });

    // ===================================================================================
    // LỖI THẬT đã vá (12/2026, phản hồi trực tiếp người dùng: "đã phân quyền full quyền cho module đào
    // tạo, nhưng các bạn không có quyền sửa, không có quyền xóa tài liệu đâu") — route xoá trainingDocuments
    // trước đây dùng CHUNG assertAdminForDelete() (admin-only), khiến người có trainingManage ("🎓 Quản lý
    // Đào Tạo — toàn quyền") KHÔNG xoá được tài liệu dù được quảng cáo là toàn quyền quản lý Đào Tạo. Đổi
    // sang assertCanDeleteTrainingDocument() (trainingManage HOẶC admin) — CHỈ áp dụng route này.
    // ===================================================================================
    await run.run('LỖI ĐÃ VÁ: trainingManage (không phải admin) XOÁ được tài liệu đào tạo', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, TRAINER);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingDocuments.length, 0);
    });

    await run.run('Người không có trainingManage/admin vẫn bị chặn xoá tài liệu đào tạo (403)', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.trainingDocuments.length, 1, 'Tài liệu phải còn nguyên, không bị xoá');
    });

    // ===================================================================================
    // #146 (re-audit lần 5, mức Thấp) — chặn xoá trainingClasses/trainingDocuments còn
    // onboardingPaths.linkedClassId/stage{1,2}DocIds tham chiếu (trước vá: xoá vô điều kiện, để lại
    // tham chiếu mồ côi trong Lộ Trình Đào Tạo Tân Binh).
    // ===================================================================================
    await run.run('#146 LỖI ĐÃ VÁ: Xoá trainingDocuments còn nằm trong onboardingPaths.stage1DocIds -> 409, không xoá', async () => {
      resetRecords();
      DELETED.length = 0;
      RECORDS.onboardingPaths = [{ id: 1, name: 'Lộ trình Tân binh HO', stage1DocIds: [800], stage2DocIds: [] }];
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, ADMIN);
      assertEqual(res.status, 409);
      assertIncludes(res.body.error, 'lộ trình đào tạo tân binh');
      assertEqual(RECORDS.trainingDocuments.length, 1, 'Tài liệu phải còn nguyên');
      assertEqual(DELETED.length, 0);
    });

    await run.run('#146 LỖI ĐÃ VÁ: Xoá trainingDocuments còn nằm trong onboardingPaths.stage2DocIds -> 409', async () => {
      resetRecords();
      RECORDS.onboardingPaths = [{ id: 1, name: 'Lộ trình Tân binh HO', stage1DocIds: [], stage2DocIds: [800] }];
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, ADMIN);
      assertEqual(res.status, 409);
      assertEqual(RECORDS.trainingDocuments.length, 1);
    });

    await run.run('#146 đối chứng: trainingDocuments KHÔNG nằm trong bất kỳ onboardingPaths nào -> xoá được bình thường (không chặn nhầm)', async () => {
      resetRecords();
      RECORDS.onboardingPaths = [{ id: 1, name: 'Lộ trình khác', stage1DocIds: [999], stage2DocIds: [] }];
      const res = await api('POST', '/api/records/trainingDocuments/800/delete', {}, ADMIN);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingDocuments.length, 0);
    });

    await run.run('#146 LỖI ĐÃ VÁ: Xoá trainingClasses đang được onboardingPaths.linkedClassId tham khảo -> 409, không xoá', async () => {
      resetRecords();
      DELETED.length = 0;
      RECORDS.onboardingPaths = [{ id: 1, name: 'Lộ trình Tân binh Siêu Thị', linkedClassId: 901 }];
      const res = await api('POST', '/api/records/trainingClasses/901/delete', {}, ADMIN);
      assertEqual(res.status, 409);
      assertIncludes(res.body.error, 'lộ trình đào tạo tân binh');
      assertEqual(RECORDS.trainingClasses.length, 2, 'Lớp phải còn nguyên');
      assertEqual(DELETED.length, 0);
    });

    await run.run('#146 đối chứng: trainingClasses KHÔNG được onboardingPaths nào liên kết -> xoá được bình thường (không chặn nhầm)', async () => {
      resetRecords();
      RECORDS.onboardingPaths = [{ id: 1, name: 'Lộ trình khác', linkedClassId: 999 }];
      const res = await api('POST', '/api/records/trainingClasses/901/delete', {}, ADMIN);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingClasses.length, 1);
    });

    // ===================================================================================
    // LỖI THẬT đã vá (12/2026, tiếp nối đợt vá quyền xoá trainingDocuments — phản hồi TRỰC TIẾP người
    // dùng: "cả quyền xóa cho bên đào tạo đó nhá, chung vào quyền người quản lý đào tạo ấy"): 5 route xoá
    // CÒN LẠI của cụm Đào Tạo (Lớp Học/Ngân Hàng Câu Hỏi/Chương Trình/Lộ Trình Thăng Tiến/Lộ Trình Tân
    // Binh) CÙNG gặp lỗ hổng y hệt trainingDocuments — SỬA dùng canManageTraining()/canManageTrainingClass()
    // (trainingManage), XOÁ lại khoá về đúng assertAdminForDelete() (admin-only). Gộp chung sang
    // assertCanDeleteTraining() (trainingManage HOẶC admin) — xác nhận TRAINER (trainingManage, KHÔNG
    // admin) xoá được cả 5, NV1 (không quyền) vẫn bị chặn 403 đúng như cũ.
    // ===================================================================================
    await run.run('LỖI ĐÃ VÁ: trainingManage XOÁ được Lớp Học (trainingClasses) — không ai đăng ký, không lộ trình tham chiếu', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingClasses/901/delete', {}, TRAINER);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingClasses.length, 1);
    });
    await run.run('Người không có trainingManage/admin vẫn bị chặn xoá Lớp Học (403)', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingClasses/901/delete', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.trainingClasses.length, 2);
    });

    await run.run('LỖI ĐÃ VÁ: trainingManage XOÁ được bài test (trainingTests) — không lớp nào gán', async () => {
      resetRecords();
      RECORDS.trainingClasses = RECORDS.trainingClasses.map(c => ({ ...c, testId: null })); // không lớp nào gán testId=50 ở kịch bản này
      const res = await api('POST', '/api/records/trainingTests/50/delete', {}, TRAINER);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingTests.length, 0);
    });
    await run.run('Người không có trainingManage/admin vẫn bị chặn xoá bài test (403)', async () => {
      resetRecords();
      RECORDS.trainingClasses = RECORDS.trainingClasses.map(c => ({ ...c, testId: null }));
      const res = await api('POST', '/api/records/trainingTests/50/delete', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.trainingTests.length, 1);
    });

    await run.run('LỖI ĐÃ VÁ: trainingManage XOÁ được Chương Trình (trainingCourses) — không có gì tham chiếu', async () => {
      resetRecords();
      RECORDS.trainingCourses = [{ id: 60, name: 'Chương Trình Test Xoá', category: 'Nghiệp vụ' }];
      const res = await api('POST', '/api/records/trainingCourses/60/delete', {}, TRAINER);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.trainingCourses.length, 0);
    });
    await run.run('Người không có trainingManage/admin vẫn bị chặn xoá Chương Trình (403)', async () => {
      resetRecords();
      RECORDS.trainingCourses = [{ id: 60, name: 'Chương Trình Test Xoá', category: 'Nghiệp vụ' }];
      const res = await api('POST', '/api/records/trainingCourses/60/delete', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.trainingCourses.length, 1);
    });

    await run.run('LỖI ĐÃ VÁ: trainingManage XOÁ được Lộ Trình Thăng Tiến (careerPaths) — chưa ai được xác nhận mốc nào', async () => {
      resetRecords();
      RECORDS.careerPaths = [{ id: 70, name: 'Lộ Trình Test Xoá', stages: [] }];
      const res = await api('POST', '/api/records/careerPaths/70/delete', {}, TRAINER);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.careerPaths.length, 0);
    });
    await run.run('Người không có trainingManage/admin vẫn bị chặn xoá Lộ Trình Thăng Tiến (403)', async () => {
      resetRecords();
      RECORDS.careerPaths = [{ id: 70, name: 'Lộ Trình Test Xoá', stages: [] }];
      const res = await api('POST', '/api/records/careerPaths/70/delete', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.careerPaths.length, 1);
    });

    await run.run('LỖI ĐÃ VÁ: trainingManage XOÁ được Lộ Trình Tân Binh (onboardingPaths) — không hồ sơ tân binh nào đang theo', async () => {
      resetRecords();
      RECORDS.onboardingPaths = [{ id: 80, name: 'Lộ Trình Tân Binh Test Xoá' }];
      const res = await api('POST', '/api/records/onboardingPaths/80/delete', {}, TRAINER);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.onboardingPaths.length, 0);
    });
    await run.run('Người không có trainingManage/admin vẫn bị chặn xoá Lộ Trình Tân Binh (403)', async () => {
      resetRecords();
      RECORDS.onboardingPaths = [{ id: 80, name: 'Lộ Trình Tân Binh Test Xoá' }];
      const res = await api('POST', '/api/records/onboardingPaths/80/delete', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.onboardingPaths.length, 1);
    });

    // ===================================================================================
    // #7 — track-progress: durationSeconds/pageCount ép về giá trị THẬT trên bản ghi tài liệu
    // ===================================================================================
    await run.run('#7 — Request GIẢ {furthestSeconds:1, durationSeconds:1} KHÔNG hoàn tất được (server ép durationSeconds thật=600)', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingDocuments/800/track-progress',
        { kind: 'VIDEO', furthestSeconds: 1, durationSeconds: 1 }, NV1);
      assertEqual(res.status, 200);
      const progress = RECORDS.trainingDocumentProgress.find(p => p.docId === 800 && p.username === NV1.username);
      assert(progress, 'phải có bản ghi tiến độ');
      assertEqual(progress.durationSeconds, 600, 'durationSeconds LƯU LẠI phải là giá trị THẬT trên trainingDocuments, không phải giá trị giả client gửi');
      assertEqual(!!progress.completedAt, false, 'KHÔNG được coi là hoàn thành — 1/600 giây thật quá thấp');
    });

    await run.run('#7 — Tiến độ THẬT đạt ~95% của durationSeconds THẬT (600s) -> hoàn thành đúng', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/trainingDocuments/800/track-progress',
        { kind: 'VIDEO', furthestSeconds: 580, durationSeconds: 1 }, NV1); // durationSeconds giả vẫn bị ép về 600
      assertEqual(res.status, 200);
      const progress = RECORDS.trainingDocumentProgress.find(p => p.docId === 800 && p.username === NV1.username);
      assert(!!progress.completedAt, '580/600 = ~96.6% phải đủ ngưỡng 95% để hoàn thành');
    });

    // ===================================================================================
    // #11 — POST /internalPosts/:id/unpin
    // ===================================================================================
    await run.run('#11 — Admin gỡ ghim bài đang ghim -> pinned=false', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/internalPosts/1/unpin', {}, ADMIN);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.internalPosts[0].pinned, false);
    });

    await run.run('#11 — Gỡ ghim 1 bài KHÔNG đang ghim -> 409', async () => {
      resetRecords();
      RECORDS.internalPosts[0].pinned = false;
      const res = await api('POST', '/api/records/internalPosts/1/unpin', {}, ADMIN);
      assertEqual(res.status, 409);
    });

    await run.run('#11 — Người dùng thường KHÔNG gỡ ghim được (403)', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/internalPosts/1/unpin', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.internalPosts[0].pinned, true, 'Vẫn còn ghim sau lượt bị từ chối');
    });

    // ===================================================================================
    // #12 — POST /internalPosts/:id/delete (admin-only, mới)
    // ===================================================================================
    await run.run('#12 — Admin xoá được bài NHÁP (DRAFT)', async () => {
      resetRecords();
      DELETED.length = 0;
      const res = await api('POST', '/api/records/internalPosts/2/delete', {}, ADMIN);
      assertEqual(res.status, 200);
      assertEqual(RECORDS.internalPosts.length, 1);
      assertEqual(DELETED[0], 'internalPosts:2');
    });

    await run.run('#12 — Người dùng thường (kể cả tác giả) KHÔNG xoá được (403)', async () => {
      resetRecords();
      const res = await api('POST', '/api/records/internalPosts/2/delete', {}, NV1);
      assertEqual(res.status, 403);
      assertEqual(RECORDS.internalPosts.length, 2, 'Bài phải còn nguyên');
    });

    await run.run('v33.77 — Khai giờ nhiều lớp: đúng quyền; một lớp ghi lỗi hoặc đã bị xoá thì lớp khác vẫn lưu', async () => {
      resetRecords(); const url = '/api/records/trainingClasses/all/actual-hours', two = { items: [{ id: 900, actualHours: 1.5 }, { id: 901, actualHours: '2,25' }] };
      assertEqual((await api('POST', url, two, NV1)).status, 403); assertEqual(RECORDS.trainingClasses[0].actualHours, undefined);
      const all = await api('POST', url, two, TRAINER); assertEqual(all.status, 200); assertEqual(RECORDS.trainingClasses.map(c => c.actualHours).join(), '1.5,2.25');
      Object.defineProperty(RECORDS.trainingClasses[0], 'actualHours', { set() { throw new Error('mất kết nối'); }, get() { return 1.5; } });
      const part = await api('POST', url, { items: [{ id: 900, actualHours: 9 }, { id: 901, actualHours: 3 }, { id: 5, actualHours: 3 }] }, TRAINER); assertEqual(part.status, 200); assertEqual(JSON.stringify(part.body.items), JSON.stringify([{ id: 901, actualHours: 3 }]));
      assertEqual((await api('POST', url, { items: [{ id: 5, actualHours: 3 }] }, TRAINER)).status, 404);
    });
  } finally {
    server.close();
  }

  run.summary();
}

main().catch((err) => {
  console.error('Lỗi không mong đợi khi chạy test-audit-round2-internalcomms-training-routes.js:', err);
  process.exitCode = 1;
});
