// server/tests/test-employeeprofile-released-codes.js
//
// GET /api/hr-profile/released-codes — "♻️ Mã Đã Giải Phóng (có thể dùng lại)" ở form Tạo Onboarding
// (12/2026, theo yêu cầu người dùng — "khi nhập OB bạn cho gợi ý các mã đã không nhận việc và có thể tái
// sử dụng nhé, như vậy sẽ tốt hơn cho người dùng"): gợi ý sẵn danh sách Mã Nhân Viên đã giải phóng hợp lệ
// (quy trình Onboarding CŨ bị Huỷ) và HIỆN CÒN TRỐNG (chưa có hồ sơ employeeProfiles nào khác đã dùng
// lại), thay vì bắt HR tự nhớ/gõ tay chính xác mã cũ.
//
// SỬA LẠI (12/2026, theo yêu cầu TRỰC TIẾP người dùng, báo cáo thật production — "command đã hủy nhưng
// mà lại không cho phép dùng lại... phải tìm lại tất cả những cái mã đã trong quy trình hủy và chưa tái
// sử dụng thì cho phép sử dụng... so sánh với cả cái hiện tại mà chưa sử dụng"): BẢN CŨ đòi hỏi cờ
// `employeeCodeReleased===true` mới công nhận — cờ này chỉ được ghi SAU 1 thời điểm code nhất định, nên
// dữ liệu lịch sử (quy trình Huỷ TRƯỚC đó) vĩnh viễn thiếu cờ dù mã THẬT SỰ đã trống. Giờ tính SỐNG:
// CANCELLED + ONBOARDING + hiện KHÔNG còn employeeProfiles nào giữ mã — KHÔNG cần cờ nữa (xem fixture
// (2) BL3777 bên dưới, test ĐÚNG tình huống dữ liệu lịch sử này).
//
// Chạy: node server/tests/test-employeeprofile-released-codes.js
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

const HR_CREATE = { username: 'hrc1', name: 'HR Tạo Hồ Sơ', dept: 'Phòng Nhân Sự', perms: { hrProfileCreate: true }, active: true };
const EMP1 = { username: 'emp1', name: 'Nhân Viên Thường', dept: 'Phòng Kinh Doanh', perms: {}, active: true };
let USERS = [HR_CREATE, EMP1];

let HR_PROCESSES = [];
let APP_DATA;
function resetData() {
  APP_DATA = { users: USERS, employeeProfiles: [] };
  HR_PROCESSES = [
    // (1) Đã Huỷ + KHÔNG còn hồ sơ nào -> PHẢI hiện trong gợi ý (có cờ employeeCodeReleased=true, trường
    // hợp "bình thường" — cờ vẫn được ghi, chỉ là không còn BẮT BUỘC để được công nhận giải phóng nữa).
    { id: 1, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3900', employeeCodeReleased: true,
      fullName: 'Mai Thị Trúc Quỳnh', employeeDept: 'Siêu thị C12 Thanh Xuân', employeeJobTitle: 'Nhân viên bán hàng',
      cancelReason: 'Ứng viên từ chối đi làm', history: [{ action: 'CREATED', actionAt: '10:00:00 01/12/2026' }, { action: 'CANCELLED', actionAt: '10:03:33 08/12/2026' }] },
    // (2) DỮ LIỆU LỊCH SỬ: Đã Huỷ, KHÔNG có cờ employeeCodeReleased (mô phỏng đúng quy trình Huỷ TỪ
    // TRƯỚC KHI cờ này được thêm vào code — chính xác tình huống BL3900/BL3898 thật trên production bị
    // báo "Mã Đã Giải Phóng" hiện trống dù mã đã trống từ lâu) — VẪN PHẢI hiện trong gợi ý (đây là test
    // trực tiếp cho bản sửa 12/2026, không còn đòi hỏi cờ).
    { id: 2, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3777',
      fullName: 'Dữ Liệu Lịch Sử (Huỷ trước khi có cờ released)', employeeDept: 'Siêu thị A', employeeJobTitle: 'Nhân viên bán hàng', history: [] },
    // (3) ĐÃ có người khác dùng lại mã này rồi (employeeProfiles đã tồn tại) -> KHÔNG còn trống, KHÔNG
    // được gợi ý nữa (tránh gợi ý nhầm 1 mã đã bị lấy mất) — kể cả khi có cờ employeeCodeReleased.
    { id: 3, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3800', employeeCodeReleased: true,
      fullName: 'Người Cũ Đã Được Cấp Lại', employeeDept: 'Siêu thị A', employeeJobTitle: 'Nhân viên bán hàng', history: [] },
    // (4) Quy trình ONBOARDING đang IN_PROGRESS (chưa huỷ) -> KHÔNG được gợi ý (không phải mã giải phóng).
    { id: 4, processType: 'ONBOARDING', status: 'IN_PROGRESS', employeeCode: 'BL4000',
      fullName: 'Đang Thực Hiện', employeeDept: 'Siêu thị A', employeeJobTitle: 'Nhân viên bán hàng', history: [] },
    // (5) OFFBOARDING, không liên quan employeeCode reuse -> loại trừ (dù CANCELLED).
    { id: 5, processType: 'OFFBOARDING', status: 'CANCELLED', employeeCode: 'BL4100', fullName: 'Offboarding', history: [] },
    // (6a)+(6b) DEDUPE: mã BL9999 được giải phóng HAI LẦN (quy trình #6a Huỷ -> giải phóng -> cấp lại cho
    // ứng viên khác ở 1 quy trình sau -> ứng viên đó CŨNG không nhận việc -> quy trình #6b lại Huỷ -> giải
    // phóng LẦN NỮA) — id lớn hơn (6b, id=7) phải là bản được giữ lại trong kết quả, id nhỏ hơn (6a, id=6)
    // phải bị loại dù cùng thoả điều kiện lọc (tái hiện đúng lỗi agent review độc lập phát hiện, 12/2026).
    { id: 6, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL9999',
      fullName: 'Ứng Viên Thứ Nhất (giải phóng lần 1)', employeeDept: 'Siêu thị X', employeeJobTitle: 'Nhân viên bán hàng',
      cancelReason: 'Không liên hệ được', history: [{ action: 'CANCELLED', actionAt: '08:00:00 01/12/2026' }] },
    { id: 7, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL9999',
      fullName: 'Ứng Viên Thứ Hai (giải phóng lần 2, gần đây nhất)', employeeDept: 'Siêu thị Y', employeeJobTitle: 'Thủ kho',
      cancelReason: 'Ứng viên từ chối đi làm', history: [{ action: 'CANCELLED', actionAt: '09:00:00 10/12/2026' }] },
    // (9) TÁI HIỆN ĐÚNG SỰ CỐ THẬT PRODUCTION (script chẩn đoán phát hiện 11/11 mã bị chặn, 12/2026): quy
    // trình CANCELLED, nhưng hồ sơ employeeProfiles vẫn còn 1 "mẩu ghi chú báo cáo" (Huỷ qua "✖ Hủy" ở tab
    // Hồ Sơ Onboarding, route .../onboarding-queue/cancel CỐ Ý giữ nguyên, KHÔNG xoá — xem
    // cancelOnboardingQueueProfile()) — DRAFT + CÒN processId (của quy trình #9 này) + CHƯA liên kết tài
    // khoản + onboardingQueueStatus=CANCELLED -> VẪN PHẢI hiện trong gợi ý (bản sửa mới nhất).
    { id: 9, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3904',
      fullName: 'Hoàng Văn Hiếu (Hủy qua Hồ Sơ Onboarding)', employeeDept: 'Siêu thị Minh Khai', employeeJobTitle: 'Nhân viên bán hàng',
      cancelReason: 'Nhân sự không đến nhận việc', history: [{ action: 'CANCELLED', actionAt: '15:37:04 11/12/2026' }] },
    // (10) ĐỐI CHỨNG: hồ sơ DRAFT còn processId, CHƯA liên kết tài khoản, nhưng onboardingQueueStatus vẫn
    // "PENDING" (chưa thật sự Huỷ ở hàng đợi, dù hrProcesses dưới đã CANCELLED — tình huống cực hiếm, chỉ
    // để xác nhận KHÔNG bị nới lỏng quá tay) -> KHÔNG được coi là "mẩu ghi chú", VẪN bị chặn (không hiện).
    { id: 10, processType: 'ONBOARDING', status: 'CANCELLED', employeeCode: 'BL3850',
      fullName: 'Đối Chứng Chưa Thật Sự Huỷ Hàng Đợi', employeeDept: 'Siêu thị A', employeeJobTitle: 'Nhân viên bán hàng', history: [] }
  ];
  APP_DATA.employeeProfiles = [
    { employeeCode: 'BL3800', status: 'DRAFT' },
    { employeeCode: 'BL3904', status: 'DRAFT', processId: 9, username: null, onboardingQueueStatus: 'CANCELLED' },
    { employeeCode: 'BL3850', status: 'DRAFT', processId: 10, username: null, onboardingQueueStatus: 'PENDING' }
  ];
}
resetData();

stubModule('lib/appData', {
  getAppDataValue: async (key) => (key in APP_DATA ? APP_DATA[key] : null),
  getAllAppData: async () => APP_DATA,
  withLockedAppDataValue: async (key, fn) => { APP_DATA[key] = await fn(APP_DATA[key]); return APP_DATA[key]; }
});
stubModule('lib/recordStore', {
  getAllForCollection: async (collection) => (collection === 'hrProcesses' ? HR_PROCESSES.slice() : []),
  withLockedRecordForCollection: async () => { throw new Error('not used in this test'); }
});
stubModule('lib/systemLogStore', { insertSystemLog: async () => {}, querySystemLogs: async () => ({ items: [], total: 0 }) });
stubModule('lib/auth', {
  requireAuth: (req, res, next) => {
    const fresh = USERS.find(u => u.username === req.headers['x-test-user']);
    if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
    req.user = { username: fresh.username, name: fresh.name };
    req.freshUser = fresh;
    req.allUsers = USERS;
    next();
  },
  blockIfMustChangePassword: (req, res, next) => next()
});

const express = require('express');
const { createRunner, assertEqual, assert } = require('./testHarness');
const employeeProfileRoutes = require('../routes/employeeProfile');

function startApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/hr-profile', employeeProfileRoutes);
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function api(server, urlPath, asUser) {
  const port = server.address().port;
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, { headers: { 'x-test-user': asUser.username } });
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, body: payload };
}

async function main() {
  const server = await startApp();
  const run = createRunner();
  try {
    await run.run('GET /released-codes: actor KHÔNG có hrProfileCreate/hrProfileEdit -> 403', async () => {
      const r = await api(server, '/api/hr-profile/released-codes', EMP1);
      assertEqual(r.status, 403, JSON.stringify(r.body));
    });

    await run.run('GET /released-codes: actor có hrProfileCreate -> 200, CHỈ liệt kê đúng mã THẬT SỰ đang trống', async () => {
      const r = await api(server, '/api/hr-profile/released-codes', HR_CREATE);
      assertEqual(r.status, 200, JSON.stringify(r.body));
      const codes = (r.body.results || []).map(x => x.employeeCode);
      assertEqual(JSON.stringify(codes), JSON.stringify(['BL3777', 'BL3900', 'BL3904', 'BL9999']), 'Đúng 4 mã đủ điều kiện (BL3777, BL3900, BL3904, BL9999) — BL3777 dữ liệu lịch sử KHÔNG có cờ released; BL3904 có hồ sơ "mẩu ghi chú báo cáo" (DRAFT/processId/chưa liên kết/onboardingQueueStatus=CANCELLED) vẫn phải hiện; loại BL3800 (đã có người dùng lại), BL3850 (onboardingQueueStatus vẫn PENDING, chưa phải mẩu ghi chú), BL4000 (IN_PROGRESS), BL4100 (OFFBOARDING); BL9999 dù có 2 bản ghi (6a+6b) chỉ tính 1 lần');
    });

    await run.run('GET /released-codes: BL3904 (mẩu ghi chú báo cáo, Huỷ qua "✖ Hủy" ở Hồ Sơ Onboarding) VẪN PHẢI hiện dù employeeProfiles còn 1 dòng DRAFT giữ mã', async () => {
      const r = await api(server, '/api/hr-profile/released-codes', HR_CREATE);
      const codes = (r.body.results || []).map(x => x.employeeCode);
      assert(codes.includes('BL3904'), 'BL3904 phải có trong danh sách gợi ý: ' + JSON.stringify(codes));
    });

    await run.run('GET /released-codes: BL3850 (onboardingQueueStatus vẫn PENDING, KHÔNG phải mẩu ghi chú Huỷ) KHÔNG được hiện', async () => {
      const r = await api(server, '/api/hr-profile/released-codes', HR_CREATE);
      const codes = (r.body.results || []).map(x => x.employeeCode);
      assert(!codes.includes('BL3850'), 'BL3850 KHÔNG được có trong danh sách gợi ý: ' + JSON.stringify(codes));
    });

    await run.run('GET /released-codes: DEDUPE — mã BL9999 được giải phóng 2 LẦN (2 quy trình khác nhau) chỉ hiện ĐÚNG 1 DÒNG, giữ bản gần đây nhất (id lớn nhất)', async () => {
      const r = await api(server, '/api/hr-profile/released-codes', HR_CREATE);
      const rows = (r.body.results || []).filter(x => x.employeeCode === 'BL9999');
      assertEqual(rows.length, 1, 'BL9999 phải chỉ xuất hiện ĐÚNG 1 lần trong danh sách, không trùng lặp');
      assertEqual(rows[0].formerCandidateName, 'Ứng Viên Thứ Hai (giải phóng lần 2, gần đây nhất)', 'Phải giữ bản ghi gần đây nhất (id=7), không phải id=6');
      assertEqual(rows[0].cancelReason, 'Ứng viên từ chối đi làm');
    });

    await run.run('GET /released-codes: kết quả trả đủ thông tin tham khảo (tên ứng viên cũ, Phòng Ban, Chức Danh, lý do huỷ, thời điểm huỷ)', async () => {
      const r = await api(server, '/api/hr-profile/released-codes', HR_CREATE);
      const row = (r.body.results || []).find(x => x.employeeCode === 'BL3900');
      assertEqual(row.formerCandidateName, 'Mai Thị Trúc Quỳnh');
      assertEqual(row.dept, 'Siêu thị C12 Thanh Xuân');
      assertEqual(row.jobTitle, 'Nhân viên bán hàng');
      assertEqual(row.cancelReason, 'Ứng viên từ chối đi làm');
      assertEqual(row.cancelledAt, '10:03:33 08/12/2026');
    });

    await run.run('GET /released-codes: DỮ LIỆU LỊCH SỬ (BL3777, Huỷ trước khi có cờ released) vẫn hiện đúng dù formerCandidateName/dept/jobTitle không phụ thuộc cờ employeeCodeReleased', async () => {
      const r = await api(server, '/api/hr-profile/released-codes', HR_CREATE);
      const row = (r.body.results || []).find(x => x.employeeCode === 'BL3777');
      assertEqual(row.formerCandidateName, 'Dữ Liệu Lịch Sử (Huỷ trước khi có cờ released)');
      assertEqual(row.dept, 'Siêu thị A');
    });

    await run.run('GET /released-codes: sau khi mã BL3900 cũng được dùng lại (có hồ sơ mới) -> KHÔNG còn hiện trong danh sách nữa', async () => {
      APP_DATA.employeeProfiles.push({ employeeCode: 'BL3900', status: 'DRAFT' });
      const r = await api(server, '/api/hr-profile/released-codes', HR_CREATE);
      const codes = (r.body.results || []).map(x => x.employeeCode);
      assertEqual(JSON.stringify(codes), JSON.stringify(['BL3777', 'BL3904', 'BL9999']), 'BL3900 không còn trống nữa (vừa có hồ sơ mới), chỉ còn BL3777 + BL3904 + BL9999 (vẫn trống) trong danh sách');
    });

    run.summary();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().then(() => process.exit(process.exitCode || 0)).catch(err => { console.error(err); process.exit(1); });
