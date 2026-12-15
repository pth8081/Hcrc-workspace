// server/tests/test-onboarding-duplicate-candidate.js
//
// Regression test cho lỗi ĐÃ VÁ (12/2026, báo cáo thật người dùng kèm ảnh chụp màn hình trên di động):
// "Tại sao lại tạo 2 Onboarding trùng nhau được" — ảnh cho thấy 2 dòng "Đoàn Ngọc Minh (BL3898)" (CÙNG
// Mã Nhân Viên, CÙNG Siêu Thị/Chức Danh), 1 dòng tiến độ 2/15, 1 dòng 0/15 — rõ ràng 2 bản ghi hrProcesses
// ĐỘC LẬP cho CÙNG 1 ứng viên, không phải lỗi hiển thị.
//
// 2 lỗ hổng ĐÃ VÁ trong lib/hrProcessOnboardingCreate.js::createOnboardingProcessRecord():
//
// (1) Để TRỐNG Mã Nhân Viên (ca thường gặp nhất — nhân viên mới): KHÔNG hề có bước kiểm tra "đã có quy
//     trình Onboarding ĐANG THỰC HIỆN nào khớp Họ Tên + Phòng Ban/Siêu Thị + Chức Danh hay chưa" trước khi
//     tạo thêm — mỗi lượt gửi trùng (bấm nút 2 lần, hoặc mạng di động chập chờn gửi lại) tự sinh 1 Mã Nhân
//     Viên MỚI KHÁC NHAU (generateEmployeeCode() chỉ đảm bảo không trùng MÃ, không biết "trùng ứng viên"),
//     nên không bị chặn trùng mã — ra 2 quy trình độc lập cho CÙNG 1 người. Đã vá: đọc TRỰC TIẾP hrProcesses
//     NGAY TRONG cùng khoá employeeProfiles, chặn nếu khớp cả 3 trường trên với 1 quy trình IN_PROGRESS.
//
// (2) Điền SẴN Mã Nhân Viên (ca Tái Tuyển): đoạn kiểm tra "existing" (mã đã gắn 1 processId khác hay
//     chưa) TRƯỚC ĐÂY so khớp trên `appData.employeeProfiles` — 1 SNAPSHOT đọc 1 LẦN ở ĐẦU request, không
//     bao giờ được làm mới — y hệt lỗi race CCCD (xem test-onboarding-nationalid-race.js). 2 request dùng
//     CHUNG 1 Mã Nhân Viên (VD hồ sơ DRAFT processId=null, đang rảnh để tái dùng) gửi gần như đồng thời đều
//     đọc được "mã này chưa ai gắn processId" trước khi bên nào kịp ghi processId của mình xong — cả 2 lọt
//     qua. Đã vá: chuyển NGUYÊN khối kiểm tra này vào BÊN TRONG cùng withLockedAppDataValue('employeeProfiles',
//     ...) DUY NHẤT, so khớp trên `arr` (bản mới nhất ngay trong khoá) thay vì snapshot cũ.
//
// Harness mirror ĐÚNG khuôn test-onboarding-nationalid-race.js (router thật + mutex thật theo key, Promise.all
// để buộc 2 request thật sự tranh chấp cùng cửa sổ thời gian).
//
// Chạy: node server/tests/test-onboarding-duplicate-candidate.js
'use strict';

const http = require('http');
const path = require('path');

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}

const HR1 = { username: 'hr1', name: 'Nhân Sự 1', dept: 'Nhân Sự', perms: { hrOnboardingManage: true }, active: true };
const HR2 = { username: 'hr2', name: 'Nhân Sự 2', dept: 'Nhân Sự', perms: { hrOnboardingManage: true }, active: true };
const USERS = [HR1, HR2];

let APP_DATA_STORE = {};
function resetAppData() {
  APP_DATA_STORE = {
    users: USERS,
    depts: ['Nhân Sự', 'Kinh Doanh'],
    stores: ['Siêu thị 63 Hàng Trống'],
    jobTitles: ['Nhân Viên'],
    storeJobTitles: ['Nhân viên bán hàng'],
    hrTaskTemplates: [],
    formTemplates: {},
    employeeProfiles: [],
    orgChartVersions: [{
      id: 'v1', status: 'APPLIED',
      nodes: [
        { nodeId: 1, parentNodeId: null, nodeType: 'DEPARTMENT', nodeName: 'Kinh Doanh', departmentRef: 'Kinh Doanh', jobTitle: null, requiresDept: null, posType: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: false, positionKey: null, displayOrder: 0 },
        { nodeId: 2, parentNodeId: 1, nodeType: 'POSITION', nodeName: null, departmentRef: null, jobTitle: 'Nhân Viên', requiresDept: true, posType: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: null, positionKey: 'pos-1', displayOrder: 0 },
        { nodeId: 3, parentNodeId: null, nodeType: 'DEPARTMENT', nodeName: 'Siêu thị 63 Hàng Trống', departmentRef: 'Siêu thị 63 Hàng Trống', jobTitle: null, requiresDept: null, posType: 'STORE', jobGrade: null, headcountQuota: null, headcountSelfOnly: false, positionKey: null, displayOrder: 1 },
        { nodeId: 4, parentNodeId: 3, nodeType: 'POSITION', nodeName: null, departmentRef: null, jobTitle: 'Nhân viên bán hàng', requiresDept: true, posType: null, jobGrade: null, headcountQuota: null, headcountSelfOnly: null, positionKey: 'pos-2', displayOrder: 0 }
      ]
    }]
  };
}
resetAppData();

const lockChains = new Map();
async function withFakeLock(lockKey, fn) {
  const prev = lockChains.get(lockKey) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  lockChains.set(lockKey, prev.then(() => current));
  await prev;
  try { return await fn(); } finally { release(); }
}
const DELAY_MS = 20;
function yieldTurn() { return new Promise((resolve) => setTimeout(resolve, DELAY_MS)); }

stubModule('lib/appData', {
  getAllAppData: async () => {
    const snapshot = JSON.parse(JSON.stringify(APP_DATA_STORE));
    await yieldTurn();
    return snapshot;
  },
  getAppDataValue: async (key) => JSON.parse(JSON.stringify(APP_DATA_STORE[key])),
  withLockedAppDataValue: (key, fn) => withFakeLock(`appdata:${key}`, async () => {
    const currentValue = JSON.parse(JSON.stringify(APP_DATA_STORE[key]));
    const newValue = await fn(currentValue);
    APP_DATA_STORE[key] = newValue;
    return newValue;
  })
});

let RECORDS = { hrProcesses: [] };
let nextId = 1;
function resetRecords() { RECORDS = { hrProcesses: [] }; nextId = 1; }

stubModule('lib/recordStore', {
  MIGRATED_COLLECTIONS: new Set(['hrProcesses']),
  getAllForCollection: async (c) => (RECORDS[c] || []).slice(),
  getTrashItems: async () => [],
  createForCollection: async (c, builderFn) => {
    const draft = await builderFn((RECORDS[c] || []).slice());
    const record = Object.assign({ id: nextId++ }, draft);
    RECORDS[c] = RECORDS[c] || []; RECORDS[c].push(record);
    return record;
  },
  createForCollectionSerialized: async (c, lockKey, builderFn) => withFakeLock(`record:${lockKey}`, async () => {
    const draft = await builderFn((RECORDS[c] || []).slice());
    const record = Object.assign({ id: nextId++ }, draft);
    RECORDS[c] = RECORDS[c] || []; RECORDS[c].push(record);
    return record;
  }),
  withAppLock: async (key, fn) => withFakeLock(`applock:${key}`, fn)
});

stubModule('lib/uploadedFiles', { assertPayloadFileUrlsOwnedByUser: async () => {} });
let SYSTEM_LOGS_CAPTURED = [];
stubModule('lib/systemLogStore', { insertSystemLog: async (entry) => { SYSTEM_LOGS_CAPTURED.push(entry); }, querySystemLogs: async () => ({ items: [], total: 0 }) });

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
const createRoutes = require('../routes/create');

async function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/create', createRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function api(server, body, asUser) {
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}/api/create/hrProcesses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-user': asUser.username },
    body: JSON.stringify(body)
  });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}

function onboardingPayloadStore(overrides) {
  return Object.assign({
    processType: 'ONBOARDING',
    fullName: 'Đoàn Ngọc Minh',
    employeePosType: 'STORE',
    employeeDept: 'Siêu thị 63 Hàng Trống',
    employeeJobTitle: 'Nhân viên bán hàng',
    email: 'minhdn@congty.vn',
    phone: '0900000001',
    startDate: '2026-12-10'
  }, overrides || {});
}

async function main() {
  const server = await startApp();
  try {
    // ===== (1) Để trống Mã Nhân Viên, 2 lượt GẦN NHƯ ĐỒNG THỜI cho ĐÚNG 1 người (mirror đúng ảnh chụp
    // người dùng gửi — bấm nút "Tạo Onboarding" 2 lần liên tiếp trên di động) =====
    resetAppData(); resetRecords();
    const [rDupA, rDupB] = await Promise.all([
      api(server, onboardingPayloadStore(), HR1),
      api(server, onboardingPayloadStore(), HR2)
    ]);
    const dupBothSucceeded = rDupA.status === 200 && rDupB.status === 200;
    check('LỖI ĐÃ VÁ: 2 lượt "Tạo Onboarding" GẦN NHƯ ĐỒNG THỜI, bỏ trống Mã NV, CÙNG Họ Tên+Siêu Thị+Chức Danh -> KHÔNG được cả 2 cùng thành công',
      !dupBothSucceeded, { rDupA, rDupB });
    check('request thua cuộc bị chặn 409 với lý do "ĐANG THỰC HIỆN"',
      [rDupA, rDupB].some(r => r.status === 409 && /ĐANG THỰC HIỆN/.test(r.body?.error || '')),
      { rDupA, rDupB });
    check('chỉ có ĐÚNG 1 hrProcesses được tạo ra (không phải 2 bản ghi trùng như ảnh người dùng gửi)',
      RECORDS.hrProcesses.length === 1, RECORDS.hrProcesses);

    // ===== (2) Để trống Mã Nhân Viên, gửi LẶP LẠI SAU KHI lượt đầu đã xong hẳn (không đồng thời — kịch
    // bản "tưởng gửi lỗi, bấm lại" phổ biến hơn cả race thật) — vẫn phải bị chặn vì đọc LIVE hrProcesses,
    // không cần race mới phát hiện được. Thử cả khác hoa/thường + khoảng trắng thừa để xác nhận chuẩn hoá. =====
    resetAppData(); resetRecords();
    const rFirst = await api(server, onboardingPayloadStore(), HR1);
    check('lượt đầu tạo thành công bình thường', rFirst.status === 200, rFirst.body);
    const rRepeat = await api(server, onboardingPayloadStore({ fullName: '  đoàn   ngọc  minh  ' }), HR1);
    check('LỖI ĐÃ VÁ: gửi LẶP LẠI (không đồng thời) cùng 1 người (khác hoa/thường + khoảng trắng thừa) -> 409, không tạo quy trình thứ 2',
      rRepeat.status === 409 && /ĐANG THỰC HIỆN/.test(rRepeat.body?.error || ''), rRepeat.body);
    check('vẫn chỉ có ĐÚNG 1 hrProcesses sau khi bị chặn lượt lặp lại',
      RECORDS.hrProcesses.length === 1, RECORDS.hrProcesses);

    // ===== (3) Đối chứng: CÙNG tên nhưng KHÁC vị trí (Phòng Ban/Chức Danh khác) -> KHÔNG bị chặn oan
    // (2 người trùng tên ở 2 vị trí khác nhau là chuyện bình thường, không phải trùng lặp thật). =====
    resetAppData(); resetRecords();
    await api(server, onboardingPayloadStore(), HR1);
    const rDifferentJobTitle = await api(server, onboardingPayloadStore({ employeeJobTitle: 'Nhân Viên', employeeDept: 'Kinh Doanh', employeePosType: 'HO' }), HR2);
    check('đối chứng: CÙNG tên nhưng KHÁC Phòng Ban/Chức Danh -> KHÔNG bị chặn oan (tạo bình thường)',
      rDifferentJobTitle.status === 200, rDifferentJobTitle.body);
    check('đối chứng: cả 2 hrProcesses (khác vị trí) đều tồn tại song song',
      RECORDS.hrProcesses.length === 2, RECORDS.hrProcesses);

    // ===== (4) Đối chứng: quy trình trước đã CANCELLED (không còn IN_PROGRESS) -> tạo lại bình thường
    // cho đúng người đó không bị chặn oan (VD ứng viên huỷ lịch rồi quay lại ứng tuyển tiếp). =====
    resetAppData(); resetRecords();
    const rToCancel = await api(server, onboardingPayloadStore(), HR1);
    check('setup: tạo quy trình đầu để huỷ', rToCancel.status === 200, rToCancel.body);
    const cancelledProc = RECORDS.hrProcesses.find(p => p.id === rToCancel.body.item.id);
    cancelledProc.status = 'CANCELLED';
    const rAfterCancel = await api(server, onboardingPayloadStore(), HR2);
    check('đối chứng: quy trình cũ ĐÃ HUỶ (không còn IN_PROGRESS) -> tạo lại được bình thường, không chặn oan',
      rAfterCancel.status === 200, rAfterCancel.body);

    // ===== (5) Đối chứng: 2 ứng viên KHÁC TÊN hoàn toàn, cùng vị trí, gửi đồng thời -> vẫn tạo song song
    // bình thường (không bị khoá chung vô tình chặn nhầm 2 người không liên quan). =====
    resetAppData(); resetRecords();
    const [rDiffA, rDiffB] = await Promise.all([
      api(server, onboardingPayloadStore({ fullName: 'Nguyễn Văn A' }), HR1),
      api(server, onboardingPayloadStore({ fullName: 'Trần Thị B' }), HR2)
    ]);
    check('đối chứng: 2 ứng viên KHÁC TÊN, cùng vị trí, gửi đồng thời -> cả 2 đều thành công',
      rDiffA.status === 200 && rDiffB.status === 200 && RECORDS.hrProcesses.length === 2,
      { rDiffA, rDiffB });

    // ===== (6) Race fix cho nhánh explicit employeeCode (Tái Tuyển) — chuyển kiểm tra "existing" vào
    // BÊN TRONG khoá employeeProfiles: 2 request dùng CHUNG 1 Mã Nhân Viên (hồ sơ DRAFT, processId=null,
    // đang rảnh để tái dùng) gửi GẦN NHƯ ĐỒNG THỜI -> CHỈ 1 được thành công. =====
    resetAppData(); resetRecords();
    APP_DATA_STORE.employeeProfiles.push({ employeeCode: 'NV555', status: 'DRAFT', processId: null });
    const [rReuseA, rReuseB] = await Promise.all([
      api(server, onboardingPayloadStore({ fullName: 'Ứng Viên Tái Sử Dụng A', employeeCode: 'NV555' }), HR1),
      api(server, onboardingPayloadStore({ fullName: 'Ứng Viên Tái Sử Dụng B', employeeCode: 'NV555' }), HR2)
    ]);
    const reuseBothSucceeded = rReuseA.status === 200 && rReuseB.status === 200;
    check('LỖI ĐÃ VÁ (race employeeCode DRAFT processId=null dùng lại): 2 request GẦN NHƯ ĐỒNG THỜI dùng CHUNG 1 Mã Nhân Viên -> KHÔNG được cả 2 cùng thành công',
      !reuseBothSucceeded, { rReuseA, rReuseB });
    check('request thua cuộc bị chặn 409 vì mã đã gắn 1 hồ sơ nhân sự khác đang hoạt động',
      [rReuseA, rReuseB].some(r => r.status === 409 && /đang gắn với 1 hồ sơ nhân sự khác/.test(r.body?.error || '')),
      { rReuseA, rReuseB });
    check('chỉ có ĐÚNG 1 hrProcesses tạo ra, profile NV555 chỉ gắn ĐÚNG 1 processId',
      RECORDS.hrProcesses.length === 1 && APP_DATA_STORE.employeeProfiles.find(p => p.employeeCode === 'NV555')?.processId === RECORDS.hrProcesses[0].id,
      { hrProcesses: RECORDS.hrProcesses, profile: APP_DATA_STORE.employeeProfiles.find(p => p.employeeCode === 'NV555') });

    // ===== (7) LỚP CHẮN AN TOÀN CUỐI CÙNG (12/2026, báo cáo thật người dùng — ảnh "Hoàng Văn Hiếu
    // (BL3904)"/"Chu Thị Phương (BL3904)", 2 quy trình KHÁC NGƯỜI cùng IN_PROGRESS, CÙNG Mã Nhân Viên —
    // KHÔNG tìm lại được đúng cơ chế race cụ thể dù rà soát sâu mọi kịch bản đã biết, HR xác nhận đây là
    // 2 lượt tạo tay RIÊNG BIỆT cách nhau vài phút, không phải bấm trùng tức thời): mô phỏng ĐÚNG trạng
    // thái bất thường đã xảy ra — 1 hrProcesses IN_PROGRESS đã có employeeCode "BL0001" nhưng (vì lý do
    // gì đó CHƯA xác định) employeeProfiles lại KHÔNG có hồ sơ nào mã này (nên generateEmployeeCode() vẫn
    // tự tin sinh ra ĐÚNG mã này cho ứng viên MỚI) — xác nhận lớp chắn mới ở
    // createOnboardingProcessRecord() bắt được, CHẶN tạo + ghi System Log đầy đủ 2 bên. =====
    resetAppData(); resetRecords();
    RECORDS.hrProcesses.push({ id: 9001, processType: 'ONBOARDING', status: 'IN_PROGRESS', employeeCode: 'BL0001', fullName: 'Hồ Sơ Đã Có Trước (mô phỏng trạng thái bất thường)', employeeDept: 'Siêu thị Minh Khai', employeeJobTitle: 'Nhân viên bán hàng', creator: 'hr0', createdAt: '09:00:00 11/12/2026' });
    SYSTEM_LOGS_CAPTURED = [];
    const rCollision = await api(server, onboardingPayloadStore({ fullName: 'Ứng Viên Mã Bị Trùng', employeeDept: 'Siêu thị Phố Nối 2' }), HR1);
    check('LỚP CHẮN MỚI: phát hiện Mã Nhân Viên vừa sinh ("BL0001") đã trùng 1 quy trình IN_PROGRESS khác -> CHẶN tạo (500), KHÔNG tạo thêm hồ sơ trùng mã',
      rCollision.status === 500 && /ĐANG TRÙNG/.test(rCollision.body?.error || '') && RECORDS.hrProcesses.length === 1,
      { rCollision, hrProcessesCount: RECORDS.hrProcesses.length });
    check('LỚP CHẮN MỚI: ghi System Log đầy đủ thông tin CẢ 2 bên (actionType=CODE_COLLISION_BLOCKED) để điều tra tiếp',
      SYSTEM_LOGS_CAPTURED.some((l) => l.actionType === 'CODE_COLLISION_BLOCKED' && l.targetObject === 'BL0001'
        && /Ứng Viên Mã Bị Trùng/.test(l.description) && /Hồ Sơ Đã Có Trước/.test(l.description) && l.status === 'FAILURE'),
      SYSTEM_LOGS_CAPTURED);

    // ===== (8) CẤP LẠI Mã Nhân Viên ĐÃ GIẢI PHÓNG cho ứng viên MỚI HOÀN TOÀN KHÁC (12/2026, theo yêu cầu
    // người dùng — "Onboarding không xác nhận làm việc mà tôi muốn lấy lại mã đó để cấp cho nhân viên
    // khác thì xử lý ntn? trong ứng dụng đã có chức năng đó chưa?"): mô phỏng đúng tình huống — 1 quy
    // trình Onboarding CŨ đã CANCELLED (ứng viên từ chối đi làm), employeeCodeReleased=true, KHÔNG còn
    // hồ sơ employeeProfiles nào mang mã đó (đã bị xoá khi Huỷ, xem cleanupDraftProfileOnOnboardingClosed()).
    // Gõ ĐÚNG mã đó cho 1 ứng viên MỚI (không phải Tái Tuyển chính người cũ, KHÔNG cần CCCD/Ngày sinh) =====
    resetAppData(); resetRecords();
    RECORDS.hrProcesses.push({
      id: 9101, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3900', employeeCodeReleased: true,
      fullName: 'Mai Thị Trúc Quỳnh (từ chối đi làm)', employeeDept: 'Siêu thị 63 Hàng Trống', employeeJobTitle: 'Nhân viên bán hàng',
      creator: 'hr1', createdAt: '10:03:33 08/12/2026'
    });
    const rReleaseReuse = await api(server, onboardingPayloadStore({
      fullName: 'Ứng Viên Mới Khác Hẳn', employeeCode: 'BL3900'
    }), HR1);
    check('MỚI: gõ đúng Mã Nhân Viên ĐÃ GIẢI PHÓNG (employeeCodeReleased=true, không còn hồ sơ nào) cho ứng viên MỚI -> tạo thành công (200), KHÔNG đòi CCCD/Ngày sinh',
      rReleaseReuse.status === 200 && rReleaseReuse.body?.item?.employeeCode === 'BL3900',
      rReleaseReuse);
    check('MỚI: hồ sơ Nháp MỚI được tạo đúng mã, gắn đúng processId của quy trình MỚI (không dính gì tới quy trình CŨ #9101 đã Huỷ)',
      (() => {
        const p = APP_DATA_STORE.employeeProfiles.find(x => x.employeeCode === 'BL3900');
        return !!p && p.processId === rReleaseReuse.body?.item?.id && p.status === 'DRAFT';
      })(),
      APP_DATA_STORE.employeeProfiles.find(x => x.employeeCode === 'BL3900'));

    // ===== (8b) DỮ LIỆU LỊCH SỬ: quy trình CANCELLED KHÔNG có cờ employeeCodeReleased (mô phỏng đúng quy
    // trình Huỷ TỪ TRƯỚC KHI cờ này được thêm vào code — báo cáo thật production, BL3900/BL3898 bị "Mã Đã
    // Giải Phóng" báo trống dù mã đã trống từ lâu) -> VẪN PHẢI cho phép cấp lại (bản sửa 12/2026, không
    // còn đòi hỏi cờ — chỉ cần CANCELLED + ONBOARDING + hiện không còn employeeProfiles nào giữ mã) =====
    resetAppData(); resetRecords();
    RECORDS.hrProcesses.push({
      id: 9102, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3898',
      fullName: 'Đoàn Ngọc Minh (dữ liệu lịch sử, không có cờ released)', employeeDept: 'Siêu thị 63 Hàng Trống', employeeJobTitle: 'Nhân viên bán hàng',
      creator: 'hr1', createdAt: '09:00:00 31/10/2026'
    });
    const rLegacyReleaseReuse = await api(server, onboardingPayloadStore({
      fullName: 'Ứng Viên Mới Khác Hẳn (sau dữ liệu lịch sử)', employeeCode: 'BL3898'
    }), HR1);
    check('MỚI: dữ liệu lịch sử KHÔNG có cờ employeeCodeReleased vẫn cho phép cấp lại -> tạo thành công (200)',
      rLegacyReleaseReuse.status === 200 && rLegacyReleaseReuse.body?.item?.employeeCode === 'BL3898',
      rLegacyReleaseReuse);

    // ===== (8c) TÁI HIỆN ĐÚNG SỰ CỐ THẬT PRODUCTION (script chẩn đoán phát hiện 11/11 mã bị chặn, 12/2026,
    // sau khi đã có bản vá 8b ở trên): quy trình CANCELLED, nhưng employeeProfiles vẫn còn 1 "mẩu ghi chú
    // báo cáo" (Huỷ qua "✖ Hủy" ở tab Hồ Sơ Onboarding — route .../onboarding-queue/cancel CỐ Ý giữ
    // nguyên hồ sơ Nháp, KHÔNG xoá — xem cancelOnboardingQueueProfile()/lib/employeeProfile.js) — DRAFT +
    // CÒN processId + CHƯA liên kết tài khoản + onboardingQueueStatus=CANCELLED. Gõ ĐÚNG mã đó cho 1 ứng
    // viên MỚI vẫn PHẢI thành công, VÀ hồ sơ "mẩu ghi chú" cũ phải được gỡ bỏ để không còn 2 dòng
    // employeeProfiles cùng chung 1 employeeCode =====
    resetAppData(); resetRecords();
    RECORDS.hrProcesses.push({
      id: 9103, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3904',
      fullName: 'Hoàng Văn Hiếu (Hủy qua Hồ Sơ Onboarding)', employeeDept: 'Siêu thị 63 Hàng Trống', employeeJobTitle: 'Nhân viên bán hàng',
      creator: 'hr1', createdAt: '15:37:04 11/12/2026'
    });
    APP_DATA_STORE.employeeProfiles.push({
      employeeCode: 'BL3904', status: 'DRAFT', processId: 9103, username: null, onboardingQueueStatus: 'CANCELLED'
    });
    const rQueuePlaceholderReuse = await api(server, onboardingPayloadStore({
      fullName: 'Ứng Viên Mới Khác Hẳn (sau mẩu ghi chú báo cáo)', employeeCode: 'BL3904'
    }), HR1);
    check('MỚI: mã còn "mẩu ghi chú báo cáo" (Huỷ qua Hồ Sơ Onboarding) vẫn cho phép cấp lại -> tạo thành công (200)',
      rQueuePlaceholderReuse.status === 200 && rQueuePlaceholderReuse.body?.item?.employeeCode === 'BL3904',
      rQueuePlaceholderReuse);
    check('MỚI: hồ sơ "mẩu ghi chú báo cáo" cũ đã được GỠ BỎ — chỉ còn ĐÚNG 1 hồ sơ employeeProfiles mang mã BL3904 (hồ sơ MỚI, gắn đúng processId quy trình mới)',
      (() => {
        const matches = APP_DATA_STORE.employeeProfiles.filter(x => x.employeeCode === 'BL3904');
        return matches.length === 1 && matches[0].processId === rQueuePlaceholderReuse.body?.item?.id && matches[0].status === 'DRAFT';
      })(),
      APP_DATA_STORE.employeeProfiles.filter(x => x.employeeCode === 'BL3904'));

    // ===== (8e) LỖI THẬT PRODUCTION (12/2026, báo cáo kèm ảnh chụp — "Nguyễn Viết Trưởng" bị CODE_COLLISION_
    // BLOCKED ở CẢ 2 mã khác nhau cho CÙNG 1 người — dấu hiệu đã có 2+ bản ghi Onboarding trùng): gửi 1 lượt
    // để TRỐNG Mã Nhân Viên tạo thành công (tự sinh mã), sau đó HR (tưởng lượt trước lỗi, hoặc chủ đích)
    // tạo LẠI CHO ĐÚNG CÙNG NGƯỜI (cùng Họ Tên + Phòng Ban + Chức Danh) nhưng lần này dùng "♻️ Mã Đã Giải
    // Phóng" (gõ sẵn 1 mã khác) — TRƯỚC ĐÂY nhánh clientProvidedEmployeeCode bỏ qua hẳn kiểm tra trùng tên
    // (chỉ áp dụng Tái Tuyển có đối chiếu CCCD/Ngày sinh riêng), lọt qua tạo thêm 1 bản ghi Onboarding ĐỘC
    // LẬP thứ 2 cho CÙNG 1 người ở mã KHÁC — PHẢI CHẶN 409 ngay, không được tạo thêm =====
    resetAppData(); resetRecords();
    RECORDS.hrProcesses.push({
      id: 9105, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3900',
      fullName: 'Mai Thị Trúc Quỳnh (đã giải phóng)', employeeDept: 'Siêu thị 63 Hàng Trống', employeeJobTitle: 'Nhân viên bán hàng',
      creator: 'hr1', createdAt: '10:03:33 08/12/2026'
    });
    const rFirstBlank = await api(server, onboardingPayloadStore({ fullName: 'Nguyễn Viết Trưởng' }), HR1);
    check('(8e) setup: tạo Onboarding lần 1 cho "Nguyễn Viết Trưởng" (để trống Mã Nhân Viên) -> thành công',
      rFirstBlank.status === 200, rFirstBlank);
    const rSecondReleasedCode = await api(server, onboardingPayloadStore({
      fullName: 'Nguyễn Viết Trưởng', employeeCode: 'BL3900'
    }), HR1);
    check('(8e) LỖI ĐÃ VÁ: tạo Onboarding lần 2 CÙNG "Nguyễn Viết Trưởng" (dùng Mã Đã Giải Phóng BL3900) -> PHẢI CHẶN 409, không tạo thêm bản ghi trùng',
      rSecondReleasedCode.status === 409 && /ĐANG THỰC HIỆN cho/.test(rSecondReleasedCode.body?.error || ''),
      rSecondReleasedCode);
    check('(8e) KHÔNG có hồ sơ employeeProfiles nào được tạo thêm cho BL3900 (bị chặn trước khi push)',
      !APP_DATA_STORE.employeeProfiles.some(x => x.employeeCode === 'BL3900'),
      APP_DATA_STORE.employeeProfiles.filter(x => x.employeeCode === 'BL3900'));
    check('(8e) chỉ ĐÚNG 1 quy trình Onboarding IN_PROGRESS cho "Nguyễn Viết Trưởng" trong toàn hệ thống',
      RECORDS.hrProcesses.filter(p => p.fullName === 'Nguyễn Viết Trưởng' && p.status === 'IN_PROGRESS').length === 1,
      RECORDS.hrProcesses.filter(p => p.fullName === 'Nguyễn Viết Trưởng'));

    // ===== (8d) BẪY CHẶN REGRESSION (theo khuyến nghị agent review độc lập, 12/2026): dù KHÔNG có đường
    // thật nào trong hệ thống hiện tại khiến 1 hồ sơ ACTIVE (nhân viên thật đang làm việc, đã liên kết tài
    // khoản) mang `onboardingQueueStatus==='CANCELLED'` (field này chỉ được gán bởi
    // cancelOnboardingQueueProfile(), luôn đi kèm status DRAFT — xem lib/employeeProfile.js), vẫn cần 1
    // "bẫy" canh gác: nếu SAU NÀY có thay đổi vô tình nới lỏng `isCancelledQueuePlaceholder()` (VD bỏ sót
    // điều kiện status==='DRAFT'), 1 hồ sơ ACTIVE/đã liên kết tài khoản như thế này KHÔNG ĐƯỢC PHÉP bị gỡ
    // bỏ — phải tiếp tục CHẶN 409 như hồ sơ nhân sự thật đang hoạt động =====
    resetAppData(); resetRecords();
    RECORDS.hrProcesses.push({
      id: 9104, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3905',
      fullName: 'Trường Hợp Giả Định (không xảy ra thật)', employeeDept: 'Siêu thị 63 Hàng Trống', employeeJobTitle: 'Nhân viên bán hàng',
      creator: 'hr1', createdAt: '16:00:00 11/12/2026'
    });
    APP_DATA_STORE.employeeProfiles.push({
      employeeCode: 'BL3905', status: 'ACTIVE', processId: 9104, username: 'bl3905user', onboardingQueueStatus: 'CANCELLED'
    });
    const rActiveGuard = await api(server, onboardingPayloadStore({
      fullName: 'Ứng Viên Không Được Phép Cấp Mã Này', employeeCode: 'BL3905'
    }), HR1);
    check('BẪY CHẶN: hồ sơ ACTIVE + đã liên kết tài khoản (dù onboardingQueueStatus=CANCELLED giả định) KHÔNG ĐƯỢC coi là "mẩu ghi chú" -> vẫn CHẶN 409, KHÔNG xoá/cấp lại',
      rActiveGuard.status === 409 && APP_DATA_STORE.employeeProfiles.filter(x => x.employeeCode === 'BL3905').length === 1
      && APP_DATA_STORE.employeeProfiles.find(x => x.employeeCode === 'BL3905').status === 'ACTIVE',
      rActiveGuard);

    // ===== (9) ĐỐI CHỨNG: gõ 1 Mã Nhân Viên CHƯA TỪNG tồn tại VÀ CHƯA TỪNG được giải phóng (gõ nhầm) ->
    // VẪN PHẢI CHẶN 400 như hành vi gốc — xác nhận (8) không nới lỏng quá tay, không phải "gõ mã nào cũng
    // được chấp nhận" =====
    resetAppData(); resetRecords();
    const rTypo = await api(server, onboardingPayloadStore({ fullName: 'Ứng Viên Gõ Nhầm Mã', employeeCode: 'BL_KHONG_TON_TAI' }), HR1);
    check('ĐỐI CHỨNG: Mã Nhân Viên chưa từng tồn tại/chưa từng giải phóng -> vẫn chặn 400 như cũ (không bị nới lỏng quá tay bởi (8))',
      rTypo.status === 400 && /không có trong Hồ Sơ Nhân Sự/.test(rTypo.body?.error || ''),
      rTypo);
  } finally {
    server.close();
  }

  console.log(`\n==== ${pass}/${pass + fail} scenario(s) passed ====`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((e) => { console.error('FATAL:', e && e.stack || e); process.exitCode = 1; });
