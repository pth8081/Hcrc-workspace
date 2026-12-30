// tests/test-pane-bar-ui.js — hàng tab con dùng chung (PANE_GROUPS, core.js) ở Đồng Phục và Đào Tạo (v32.66).
// Đặt SHOT_DIR để lưu ảnh. Chạy: node tests/test-pane-bar-ui.js
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const PORT = 8998, SHOT = process.env.SHOT_DIR, WIDTH = Number(process.env.SHOT_WIDTH) || 1280;
const A = 'ST Sài Đồng', B = 'ST Phố Nối', C = 'ST Minh Khai';
const u = (username, name, dept, perms) => ({ username, name, dept, perms, active: true, totpEnabled: true, email: `${username}@x.vn` });
const HC = u('hc', 'Nguyễn Hành Chính', 'Phòng Hành Chính', { uniformManage: true });
const GD = u('gd', 'Trần Giám Đốc', A, { uniformStoreManage: true });
const DT = u('dt', 'Lê Đào Tạo', 'Phòng Nhân Sự', { trainingManage: true });
const NV = u('nv', 'Phạm Nhân Viên', A, {});
const AO = { name: 'Áo đồng phục nữ', size: 'M' }, QUAN = { name: 'Quần đồng phục', size: 'L' };
const reg = (id, periodId, dept, status) => ({ id, periodId, periodName: 'Kỳ tháng 11/2026', dept, status, items: [{ ...AO, qty: 5 }], adjustedItems: [{ ...AO, qty: 5 }], createdAt: '08:00:00 20/11/2026' });
const transfer = (id, from, to, status) => ({ id, sourceDept: from, targetDept: to, itemName: AO.name, size: AO.size, qty: 2, reason: 'Thiếu hàng', status, requestedBy: 'x', requestedByName: 'GĐ', requestedAt: '08:00:00 20/12/2026', createdAt: '08:00:00 20/12/2026', approvedAt: '09:00:00 20/12/2026', approvedByName: HC.name });
const state = createMockState({
  depts: ['Phòng Hành Chính', 'Phòng Nhân Sự', A, B, C], stores: [A, B, C], users: [HC, GD, DT, NV],
  uniformCatalog: [{ id: 1, name: AO.name, sizes: ['S', 'M', 'L'], codesBySize: {} }, { id: 2, name: QUAN.name, sizes: ['L', 'XL'], codesBySize: {} }],
  uniformStockIns: [{ id: 1, ...AO, qty: 60, note: '', createdAt: '09:00:00 19/12/2026', creatorName: HC.name }],
  uniformRegPeriods: [{ id: 100, name: 'Kỳ tháng 11/2026', regStatus: 'CLOSED', catalogItems: [AO], createdAt: '08:00:00 18/11/2026', creatorName: HC.name },
    { id: 101, name: 'Kỳ tháng 12/2026', regStatus: 'OPEN', catalogItems: [AO, QUAN], createdAt: '08:00:00 18/12/2026', creatorName: HC.name }],
  uniformRegistrations: [reg(1, 100, A, 'ALLOCATED'), reg(2, 100, B, 'SUBMITTED'), reg(3, 100, C, 'SUBMITTED')],
  uniformPeriods: [{ id: 9, name: 'x', approvalStatus: 'APPROVED', allocations: [{ id: 9, dept: A, status: 'CONFIRMED', items: [{ ...AO, qty: 20 }] }] }],
  uniformIssuances: [{ id: 1766000000000, code: 'HCRC_004_NV_18122026_CP1', dept: A, employeeUsername: 'nv', employeeName: NV.name, items: [{ ...AO, qty: 2 }], createdAt: '08:00:00 18/12/2026', creatorName: GD.name, ackStatus: 'ACKNOWLEDGED' }],
  uniformTransfers: [transfer(1, A, C, 'PENDING_APPROVAL'), transfer(2, C, B, 'PENDING_APPROVAL'), transfer(3, B, A, 'APPROVED')],
  trainingCategories: ['Nghiệp vụ'],
  trainingCourses: [{ id: 1, code: 'CT-1', name: 'Kỹ năng bán hàng', category: 'Nghiệp vụ', description: 'Dành cho nhân viên mới' }, { id: 2, code: 'CT-2', name: 'An toàn thực phẩm', category: 'Nghiệp vụ', description: '' }],
  trainingPlans: [{ id: 1, month: '2026-12', courseId: 1, courseName: 'Kỹ năng bán hàng', targetDept: A, audience: 'Nhân viên', plannedClasses: 2, plannedTrainees: 40, plannedHours: 8, instructor: 'Lê Đào Tạo', creator: 'dt' }],
  trainingTests: [{ id: 1, title: 'Kiểm tra bán hàng', category: 'Nghiệp vụ', questions: [{ id: 1, text: 'Câu 1', type: 'SINGLE', points: 1, options: [{ id: 1, text: 'A' }, { id: 2, text: 'B' }], correctOptionIds: [1] }], creator: 'dt' }],
  trainingClasses: [{ id: 1, code: 'L1', title: 'Lớp bán hàng T12', mode: 'ONLINE', testId: 1, documentIds: [], creator: 'dt', status: 'OPEN' }],
  trainingTestSubmissions: [{ id: 1, classId: 1, className: 'Lớp bán hàng T12', testId: 1, testTitle: 'Kiểm tra bán hàng', username: 'nv', name: NV.name, submittedAt: '10:00:00 20/12/2026', gradingStatus: 'PENDING_ESSAY_GRADING', answers: [{ essayText: 'abc' }] }]
});

async function main() {
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  const run = createRunner(); const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: WIDTH, height: 900 });
  const login = (user, tab) => page.evaluate(async ([x, t]) => { window.__resetCapture(); localStorage.removeItem('hws_panes'); paneRemembered = null; activeUniformSubTab = null; await proceedAfterAuth(x); await switchTab(t); }, [user, tab]);
  const shot = async (sel, name) => { if (!SHOT) return; await page.evaluate(id => document.getElementById(id)?.replaceChildren(), 'approvalToastContainer'); await (await page.$(sel)).screenshot({ path: `${SHOT}/${name}.png` }); };
  const bar = id => page.$$eval(`#${id} button`, bs => bs.map(b => b.innerText.replace(/\s+/g, ' ').trim() + (b.getAttribute('aria-current') ? '*' : '')));
  const go = (group, key) => page.click(`[data-op="setPane"][data-arg0="${group}"][data-arg1="${key}"]`);
  const shown = root => page.$$eval(`#${root} [data-pane]`, els => [...new Set(els.filter(e => e.offsetParent && e.offsetHeight).map(e => e.dataset.pane))]);
  const eq = (a, b, m) => assertEqual(JSON.stringify(a), JSON.stringify(b), m);
  try {
    await run.run('Hành Chính: tab con đúng quyền, mỗi lần chỉ hiện 1 khối, có số việc chờ', async () => {
      await login(HC, 'uniform');
      eq(await bar('uniformPaneBar'), ['📈 Tổng Quan*', '🏬 Kho Trung Tâm', '🧾 Lịch Sử Nhập Kho', '🗓️ Kỳ Đăng Ký', '⚖️ Đối Soát & Phân Bổ 1', '📜 Lịch Sử Phân Bổ', '📋 Danh Mục']);
      eq(await shown('uniformSection'), ['OVERVIEW']);
      await shot('#uniformSection', '1-hanh-chinh-tong-quan');
      for (const k of ['STOCKIN', 'PERIOD', 'RECONCILE', 'CATALOG']) { await go('uniform', k); eq(await shown('uniformSection'), [k]); if (k === 'STOCKIN') await shot('#uniformSection', '2-hanh-chinh-kho'); }
      assert(await page.isVisible('#uniformCatalogListWrap'), 'Danh Mục mở sẵn trong tab con');
    });
    await run.run('Nhớ tab con mở lần cuối: đổi tab lớn rồi quay lại, và cả khi tải lại', async () => {
      await go('uniform', 'PERIOD');
      await page.click('#btnUniformSubStock');
      assert(!(await page.isVisible('#uniformPaneBar')), 'tab 1 khối không có hàng tab con');
      await page.click('#btnUniformSubRegistration');
      eq(await shown('uniformSection'), ['PERIOD']);
      await page.evaluate(() => { paneRemembered = null; PANE_GROUPS.uniform.current = null; setUniformSubTab('REGISTRATION'); });
      eq(await shown('uniformSection'), ['PERIOD']);
    });
    await run.run('Duyệt xong thì số việc chờ giảm ngay', async () => {
      page.on('dialog', d => d.accept());
      await page.click('#btnUniformSubStore'); await go('uniform', 'TRANSFER');
      eq((await bar('uniformPaneBar'))[3], '🔁 Điều Chuyển 2*');
      await page.click('[data-op="approveUniformTransferAction"][data-arg0="1"]');
      await page.click('#genericConfirmOkBtn');
      await page.waitForFunction(() => document.querySelector('#uniformPaneBar button[aria-current]').innerText.replace(/\s+/g, ' ').trim() === '🔁 Điều Chuyển 1');
    });
    await run.run('Giám đốc siêu thị: thấy phần của siêu thị, không thấy khối của Hành Chính dù đã nhớ tab đó', async () => {
      await login(GD, 'uniform');
      eq(await bar('uniformPaneBar'), ['📈 Tổng Quan*', '📝 Đăng Ký 1', '📦 Xác Nhận Nhận Hàng 1', '📋 Danh Mục']);
      await page.evaluate(() => setPane('uniform', 'STOCKIN'));
      eq(await shown('uniformSection'), ['OVERVIEW']);
      await go('uniform', 'RECEIVE'); await shot('#uniformSection', '3-sieu-thi-nhan-hang');
      await page.click('#btnUniformSubStore');
      eq(await bar('uniformPaneBar'), ['📋 Lịch Sử Cấp Phát*', '🧍 Đang Giữ', '↩️ Hỏng / Thu Hồi', '🔁 Điều Chuyển 1']);
      await go('uniform', 'HOLDING');
      await page.click('#uniformHoldingsTableBody button:has-text("Thu Hồi")');
      assert(await page.isVisible('#uniformAdjEmpFormWrap'), '3 nút thao tác dùng được ở mọi tab con');
      await page.click('[data-op="closeUniformAdjEmpForm"]');
      await shot('#uniformSection', '4-sieu-thi-dang-giu');
    });
    await run.run('Nhân viên thường: chỉ có ba tab con của Đồng Phục Của Tôi, không lộ khối nào khác', async () => {
      await login(NV, 'uniform');
      const mine = ['MINE_GOT', 'MINE_BACK', 'MINE_LOST']; eq(await page.$$eval('#uniformPaneBar button', b => b.map(x => x.dataset.arg1)), mine);
      for (const k of mine) { await go('uniform', k); eq(await shown('uniformSection'), [k]); }
    });
    const lms = tab => page.click(`[data-op="setTrainingLmsTab"][data-arg0="${tab}"]`);
    await run.run('Đào Tạo: danh sách hiện trước, form ở tab con riêng; đủ mọi tab', async () => {
      await login(DT, 'internal');
      await page.click('[data-op="setInternalSubTab"][data-arg0="TRAINING"]');
      const want = { PLANS: ['PLANS_LIST', 'PLANS_FORM', 'PLANS_TRACK', 'PLANS_REPORT'], TESTS: ['TESTS_LIST', 'TESTS_FORM', 'TESTS_GRADE'], COURSES: ['COURSES_LIST', 'COURSES_FORM'], DOCS: ['DOCS_LIST', 'DOCS_FORM'], PATHS: ['PATHS_LIST', 'PATHS_FORM'], ONBOARDING: ['OB_PATHS', 'OB_ASSIGN'] };
      for (const [tab, keys] of Object.entries(want)) {
        await lms(tab);
        eq(await page.$$eval('#trainingPaneBar button', b => b.map(x => x.dataset.arg1)), keys, tab);
        for (const k of keys) { await go('training', k); eq(await shown('internalTrainingLmsSection'), [k]); if (tab === 'PLANS') await shot('#internalSection', `5-ke-hoach-${keys.indexOf(k) + 1}`); }
        if (tab === 'TESTS') { await go('training', 'TESTS_LIST'); await shot('#internalSection', '6-ngan-hang-cau-hoi'); }
      }
      await lms('CLASSES'); assert(!(await page.isVisible('#trainingPaneBar')), 'Lớp Học giữ nguyên');
    });
    await run.run('Đào Tạo: số bài chờ chấm; form nhập không được nhớ làm tab mặc định', async () => {
      await lms('TESTS'); await go('training', 'TESTS_LIST');
      eq(await bar('trainingPaneBar'), ['🧪 Danh Sách*', '➕ Tạo / Sửa Bài Test', '📝 Chấm Nghị Luận 1']);
      await go('training', 'TESTS_FORM'); await lms('DOCS'); await lms('TESTS');
      eq(await shown('internalTrainingLmsSection'), ['TESTS_LIST']);
    });
    await run.run('Đào Tạo: bấm Sửa thì sang form đã điền sẵn, lưu xong tự về danh sách; huỷ cũng về danh sách', async () => {
      await lms('COURSES');
      await page.click('[data-op="editTrainingCourse"][data-arg0="1"]');
      eq(await shown('internalTrainingLmsSection'), ['COURSES_FORM']);
      assertEqual(await page.inputValue('#tccName'), 'Kỹ năng bán hàng');
      await page.click('#tccCancelEditBtn');
      eq(await shown('internalTrainingLmsSection'), ['COURSES_LIST']);
      await lms('TESTS'); await page.click('[data-op="editTrainingTest"][data-arg0="1"]');
      eq(await shown('internalTrainingLmsSection'), ['TESTS_FORM']);
      await lms('PLANS'); await page.evaluate(() => openEditTrainingPlan(1)); // nút nằm trong menu "Thao Tác"

      eq(await shown('internalTrainingLmsSection'), ['PLANS_FORM']);
      await go('training', 'PLANS_FORM'); await lms('COURSES'); await go('training', 'COURSES_FORM');
      await page.fill('#tccName', 'Chương trình mới'); await page.selectOption('#tccCategory', 'Nghiệp vụ');
      await page.click('#tccSubmitBtn');
      await page.waitForFunction(() => document.querySelector('#trainingPaneBar button[aria-current]')?.dataset.arg1 === 'COURSES_LIST');
      assert((await page.innerText('#trainingCoursesContainer')).includes('Chương trình mới'), 'thấy ngay trong danh sách');
    });
    await run.run('Rời HCRC Đồng Hành / Tuyển Dụng: khối cũ không còn hiện sót ở tab mới', async () => {
      const sub = k => page.click(`[data-op="setInternalSubTab"][data-arg0="${k}"]`);
      for (const [from, sec] of [['QNA', '#internalQnaSection'], ['RECRUITMENT', '#internalRecruitmentSection']]) {
        await sub(from); assert(await page.isVisible(sec), from);
        await sub('TRAINING'); assert(!(await page.isVisible(sec)), `${from} còn sót ở Đào Tạo`);
        assert(await page.isVisible('#internalTrainingLmsSection'), 'Đào Tạo hiện');
      }
    });
    await run.run('Nhân viên thường ở Đào Tạo: chỉ có danh sách, không có hàng tab con thừa', async () => {
      await login(NV, 'internal'); await page.click('[data-op="setInternalSubTab"][data-arg0="TRAINING"]'); await lms('PLANS');
      const keys = await page.$$eval('#trainingPaneBar button', b => b.map(x => x.dataset.arg1));
      assert(!keys.includes('PLANS_FORM'), 'không có form'); await lms('COURSES');
      assert(!(await page.isVisible('#trainingPaneBar')), 'chỉ còn danh sách'); eq(await shown('internalTrainingLmsSection'), ['COURSES_LIST']);
    });
    await run.run('Huỷ sửa về danh sách; lưu xong khi đã sang tab khác thì không đẩy tab đang mở', async () => {
      await login(DT, 'internal'); await page.evaluate(() => { setInternalSubTab('TRAINING'); setTrainingLmsTab('PLANS'); openEditTrainingPlan(1); });
      eq(await shown('internalTrainingLmsSection'), ['PLANS_FORM']);
      await page.click('#tpCancelEditBtn'); eq(await shown('internalTrainingLmsSection'), ['PLANS_LIST']);
      await page.evaluate(() => { setTrainingLmsTab('TESTS'); setPane('training', 'TESTS_FORM'); setPane('training', 'PLANS_LIST'); });
      eq(await shown('internalTrainingLmsSection'), ['TESTS_FORM']);
    });
    assertEqual(errs.join('\n'), '');
  } finally { await browser.close(); server.close(); }
  run.summary();
}
main().catch(e => { console.error(e); process.exit(1); });
