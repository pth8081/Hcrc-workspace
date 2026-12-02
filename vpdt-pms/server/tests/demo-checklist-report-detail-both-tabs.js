// server/tests/demo-checklist-report-detail-both-tabs.js
//
// DEMO XÁC NHẬN (không phải hồi quy) — người dùng gửi 2 ảnh chụp tab "📊 Báo Cáo > 🥗 Đánh Giá VSATTP" và
// hỏi: (1) "trong phần báo cáo của check-in siêu thị" (ý người dùng: tab 📊 Báo Cáo > 📋 Checklist Siêu
// Thị/Cửa Hàng — báo cáo "Checklist Thường" mà nhân viên siêu thị nộp hàng ngày) "cũng muốn làm nút xem
// chi tiết" — nút "🔍 Chi tiết" (openChecklistSubmissionDetailView(), module-checklist.js) ĐÃ CÓ SẴN ở bảng
// "Danh Sách Bài Đã Nộp" của CẢ 2 tab con (📋 Checklist Siêu Thị/Cửa Hàng VÀ 🥗 Đánh Giá VSATTP), từ đúng 1
// đợt vá "12/2026, người làm checklist tự xem lại được bài của mình" (commit bc199dee) — demo này chứng
// minh nút đã hoạt động ở CẢ 2 nơi, không cần code thêm gì.
// (2) Hỏi riêng cho ATVSTP: ngoài xem chi tiết ở Báo Cáo (dành cho quản lý, quyền checklistAtvstpReportView)
// thì có CÒN tab "📣 Kết Quả & Phản Hồi" (dành cho CHÍNH người làm/nhân viên siêu thị tự xem lại) không —
// demo chụp CẢ 2 tab đó cho đúng 1 bài ATVSTP để trả lời trực quan.
//
// Dùng testHarness.js (Chromium thật mở public/index.html thật + toàn bộ public/js/*.js thật).
//
// Chạy: node server/tests/demo-checklist-report-detail-both-tabs.js
'use strict';

const fs = require('fs');
const path = require('path');
const { startStaticServer, createMockState, launchPage } = require('./testHarness');
const checklist = require('../lib/checklist');

const PORT = 8992;
const OUT_DIR = process.env.CHECKLIST_DEMO_OUT_DIR || path.join(__dirname, '..', 'demo-screenshots', 'checklist-report-detail-both-tabs');

// Nhân viên siêu thị nộp "Checklist Thường" (STORE_SELF) — đây là cái người dùng gọi "check-in siêu thị".
const STORE_USER = {
  username: 'nv_cuahang1', name: 'Trần Văn Nam', dept: 'Siêu thị số 120 Hàng Trống', posType: 'STORE',
  perms: {}, active: true
};
// Nhân viên Kiểm Soát làm "Checklist An Toàn Thực Phẩm" (CONTROL_AUDIT/VSATTP), không gắn posType STORE.
const KS_USER = {
  username: 'ks_minhanh', name: 'Phạm Minh Anh (Kiểm Soát ATTP)', dept: '', posType: 'OFFICE',
  perms: { checklistAtvstpExecute: true }, active: true
};
// Quản lý xem Báo Cáo — CẦN CẢ 2 quyền tách riêng (checklistReportView cho tab Checklist Thường,
// checklistAtvstpReportView cho tab VSATTP) để demo được cả 2 tab trong 1 phiên đăng nhập.
const MANAGER_USER = {
  username: 'qltp_hoalinh', name: 'Nguyễn Hoa Linh (QL Chất Lượng)', dept: '', posType: 'OFFICE',
  perms: { checklistReportView: true, checklistAtvstpReportView: true }, active: true
};

let idSeq = 8000;
function nextId() { return idSeq++; }
const SAMPLE_PHOTO = '/icons/icon-512.png';

function buildStoreSelfTemplate() {
  const core = checklist.assertTemplateCoreFields({
    templateCode: 'CL_CHECKIN_DEMO', templateName: 'Checklist Hàng Ngày GĐST/CHT (Tự Đánh Giá)', templateType: 'STORE_SELF'
  });
  const questions = checklist.validateChecklistQuestions([
    { text: 'Hình ảnh (Biển hiệu siêu thị, nguyên vẹn không rách...)', isRequired: true, category: '',
      options: [{ text: 'Đạt', scoreValue: 1, isPassing: true }, { text: 'Không đạt', scoreValue: 0, isPassing: false }] },
    { text: 'Quầy kệ sắp xếp gọn gàng, đúng quy chuẩn trưng bày', isRequired: true, category: '',
      options: [{ text: 'Đạt', scoreValue: 1, isPassing: true }, { text: 'Không đạt', scoreValue: 0, isPassing: false }] }
  ], 'SCORED');
  return Object.assign({ id: nextId(), status: 'ACTIVE', version: 1, clonedFromTemplateId: null, activatedAt: checklist.nowVN(), creator: 'admin', creatorName: 'Quản Trị Viên' }, core, { questions });
}

function buildAtvstpTemplate() {
  const core = checklist.assertTemplateCoreFields({
    templateCode: 'CL_ATTP_DEMO', templateName: 'Checklist An Toàn Thực Phẩm', templateType: 'CONTROL_AUDIT', templateKind: 'DEDUCTION', isAtvstp: true
  });
  const categories = checklist.validateChecklistCategories([
    { name: '1. Khu vực chế biến thực phẩm', maxDeduction: 20, subItems: [
      { name: '1.1 Vệ sinh bề mặt', maxDeduction: 10, criteria: [
        { description: 'Bàn sơ chế thực phẩm tươi sống có vết bẩn/dầu mỡ bám lâu ngày', ruleText: 'Trừ theo số lần phát hiện', perInstanceValue: 5 }
      ] }
    ] }
  ]);
  return Object.assign({ id: nextId(), status: 'ACTIVE', version: 1, clonedFromTemplateId: null, activatedAt: checklist.nowVN(), creator: 'admin', creatorName: 'Quản Trị Viên' }, core, { categories });
}

async function shot(page, selector, file) {
  await page.locator(selector).screenshot({ path: path.join(OUT_DIR, file) });
  console.log('📸', file);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const storeTpl = buildStoreSelfTemplate();
  const [q1, q2] = storeTpl.questions;
  const storeSubmission = {
    id: nextId(), templateId: storeTpl.id, templateCode: storeTpl.templateCode, templateName: storeTpl.templateName,
    templateType: storeTpl.templateType, templateVersion: storeTpl.version,
    storeCode: STORE_USER.dept, submittedByUsername: STORE_USER.username, submittedByName: STORE_USER.name,
    status: 'SUBMITTED',
    answers: [
      { questionId: q1.id, optionIds: [q1.options[0].id], note: '', attachments: [{ fileUrl: SAMPLE_PHOTO, fileName: 'bien-hieu.png', fileType: 'image/png' }] },
      { questionId: q2.id, optionIds: [q2.options[1].id], note: 'Khu vực giữa quầy B2-B3 còn hàng lộn xộn, đã nhắc nhân viên sắp lại', deadline: '', attachments: [] }
    ],
    deductions: [], totalScore: 1, maxPossibleScore: 2, scorePercent: 50, hasCriticalFail: false, isPassed: false,
    startedAt: '08:00:00 20/12/2026', submittedAt: '08:15:00 20/12/2026',
    storeResponseText: null, storeRespondedAt: null, storeRespondedByUsername: null, storeRespondedByName: null
  };

  const atvstpTpl = buildAtvstpTemplate();
  const crit = atvstpTpl.categories[0].subItems[0].criteria[0];
  const atvstpSubmission = {
    id: nextId(), templateId: atvstpTpl.id, templateCode: atvstpTpl.templateCode, templateName: atvstpTpl.templateName,
    templateType: atvstpTpl.templateType, templateVersion: atvstpTpl.version,
    storeCode: STORE_USER.dept, submittedByUsername: KS_USER.username, submittedByName: KS_USER.name,
    status: 'SUBMITTED',
    answers: [],
    deductions: [{
      criteriaId: crit.id, deductedPoints: 5, description: 'Bàn sơ chế rau củ có vết dầu mỡ bám quanh mép bàn',
      riskLevel: 'B', deadline: '25/12/2026', note: 'Đã yêu cầu bộ phận bếp vệ sinh lại ngay trong ca',
      attachments: [{ fileUrl: SAMPLE_PHOTO, fileName: 'ban-so-che.png', fileType: 'image/png' }]
    }],
    totalScore: null, maxPossibleScore: null, scorePercent: null, hasCriticalFail: false, isPassed: null,
    startedAt: '09:00:00 20/12/2026', submittedAt: '09:20:00 20/12/2026',
    storeResponseText: null, storeRespondedAt: null, storeRespondedByUsername: null, storeRespondedByName: null
  };
  const scoring = checklist.computeDeductionScoring(atvstpTpl, atvstpSubmission.deductions);
  Object.assign(atvstpSubmission, { totalScore: scoring.totalScore, maxPossibleScore: scoring.maxPossibleScore, scorePercent: scoring.scorePercent, isPassed: scoring.isPassed });

  const state = createMockState({
    depts: ['Phòng Kiểm Soát Chất Lượng'], stores: [STORE_USER.dept],
    users: [STORE_USER, KS_USER, MANAGER_USER],
    checklistTemplates: [storeTpl, atvstpTpl],
    checklistSubmissions: [storeSubmission, atvstpSubmission]
  });

  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  await page.setViewportSize({ width: 1280, height: 1100 });

  try {
    // ===== CÂU HỎI 1: nút "🔍 Chi tiết" ở báo cáo "check-in siêu thị" (tab 📋 Checklist Siêu Thị/Cửa Hàng) =====
    await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); }, MANAGER_USER);
    await page.evaluate(() => { switchTab('checklist'); setChecklistSubTab('REPORT'); setChecklistReportSubTab('GENERAL'); });
    await page.waitForTimeout(200);
    const generalDetailVisible = await page.isVisible('#checklistReportTableWrap button[data-op="openChecklistSubmissionDetailView"]');
    console.log(generalDetailVisible ? '✅ Nút "🔍 Chi tiết" ĐÃ CÓ SẴN ở tab 📋 Checklist Siêu Thị/Cửa Hàng (check-in siêu thị)' : '❌ Không thấy nút — cần kiểm tra lại');
    await shot(page, '#checklistReportGeneralPanel', '01-checkin-sieuthi-bang-co-nut-chi-tiet.png');
    await page.evaluate((id) => { openChecklistSubmissionDetailView(id); }, storeSubmission.id);
    await page.waitForTimeout(200);
    await shot(page, '#checklistSubmissionDetailModal', '02-checkin-sieuthi-xem-chi-tiet.png');
    await page.evaluate(() => { closeChecklistSubmissionDetailView(); });
    await page.waitForTimeout(100);

    // ===== CÂU HỎI 2: ATVSTP có 2 nơi xem kết quả — (a) Báo Cáo > VSATTP (quản lý), (b) Kết Quả & Phản Hồi
    // (chính người làm) — chụp CẢ 2 =====
    await page.evaluate(() => { setChecklistReportSubTab('VSATTP'); });
    await page.waitForTimeout(200);
    await shot(page, '#checklistReportVsattpPanel', '03a-atvstp-tab-baocao-vsattp.png');
    await page.evaluate((id) => { openChecklistSubmissionDetailView(id); }, atvstpSubmission.id);
    await page.waitForTimeout(200);
    await shot(page, '#checklistSubmissionDetailModal', '03b-atvstp-tab-baocao-xem-chi-tiet.png');
    await page.evaluate(() => { closeChecklistSubmissionDetailView(); });
    await page.waitForTimeout(100);

    // (b) đăng nhập LẠI đúng người đã làm bài ATVSTP (KS_USER) -> tab "📣 Kết Quả & Phản Hồi" (self-view).
    await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); }, KS_USER);
    await page.evaluate(() => { switchTab('checklist'); setChecklistSubTab('RESULT'); });
    await page.waitForTimeout(200);
    await shot(page, '#checklistSubResult', '04a-atvstp-tab-ketqua-phanhoi.png');
    await page.evaluate((id) => { openChecklistSubmissionDetailView(id); }, atvstpSubmission.id);
    await page.waitForTimeout(200);
    await shot(page, '#checklistSubmissionDetailModal', '04b-atvstp-tab-ketqua-xem-chi-tiet.png');

    console.log('✅ Demo hoàn tất, ảnh tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Lỗi demo:', e); process.exitCode = 1; });
