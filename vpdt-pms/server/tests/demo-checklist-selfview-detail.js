// server/tests/demo-checklist-selfview-detail.js
//
// DEMO (không phải hồi quy — các bộ test-checklist-*.js đã phủ luật nghiệp vụ liên quan) cho 2 việc
// người dùng yêu cầu (12/2026, sau khi xem báo cáo điều tra "người làm checklist có tự xem lại được
// checklist của mình hay không, kể cả ảnh minh chứng"):
//   1. Nhân viên Kiểm Soát/HO thực hiện "Checklist An Toàn Thực Phẩm" (CONTROL_AUDIT, KHÔNG gắn
//      posType STORE — khác hẳn nhân viên siêu thị tự đánh giá STORE_SELF) giờ THẤY ĐƯỢC tab "📣 Kết Quả
//      & Phản Hồi" (trước đây chỉ hiện cho posType==='STORE', lỗi đã sửa ở module-checklist.js).
//   2. Bấm "🔍 Xem chi tiết" mở được modal CHỈ ĐỌC hiện ĐỦ: từng tiêu chí + mô tả + điểm trừ + kiến nghị +
//      ẢNH MINH CHỨNG (trước đây hoàn toàn không xem lại được sau khi đã nộp bài).
// Cộng thêm minh hoạ quyền "quản lý xem được TOÀN BỘ checklist ATVSTP của nhân viên" — quyền
// checklistAtvstpReportView ĐàCÓ SẴN (không phải tính năng mới) — cùng nút "🔍 Chi tiết" vừa thêm vào
// bảng Báo Cáo.
//
// Dùng testHarness.js (Chromium thật mở public/index.html thật + toàn bộ public/js/*.js thật). Ảnh minh
// chứng dùng lại 1 ảnh PNG có sẵn trong repo (public/icons/icon-512.png) làm fileUrl demo — KHÔNG phải
// ảnh thực tế chụp hiện trường, chỉ để minh hoạ đúng cơ chế hiển thị <img> + mở Protected View hoạt động.
//
// Chạy: node server/tests/demo-checklist-selfview-detail.js
'use strict';

const fs = require('fs');
const path = require('path');
const { startStaticServer, createMockState, launchPage } = require('./testHarness');
const checklist = require('../lib/checklist');

const PORT = 8991;
const OUT_DIR = process.env.CHECKLIST_DEMO_OUT_DIR || path.join(__dirname, '..', 'demo-screenshots', 'checklist-selfview-detail');

// Nhân viên Kiểm Soát/HO — KHÔNG posType STORE, KHÔNG dept (đúng thực tế: người đi kiểm tra nhiều siêu
// thị, không gắn cố định 1 siêu thị nào) — trước đây tab "Kết Quả & Phản Hồi" sẽ KHÔNG BAO GIỜ hiện cho
// người này dù chính họ là người nộp bài.
const KS_USER = {
  username: 'ks_minhanh', name: 'Phạm Minh Anh (Kiểm Soát ATTP)', dept: '', posType: 'OFFICE',
  perms: { checklistAtvstpExecute: true },
  active: true
};
// Quản lý — có quyền checklistAtvstpReportView (ĐÃ CÓ SẴN trong hệ thống, không phải quyền mới) — xem
// được TOÀN BỘ checklist ATVSTP của mọi nhân viên/siêu thị.
const MANAGER_USER = {
  username: 'qltp_hoalinh', name: 'Nguyễn Hoa Linh (QL Chất Lượng)', dept: '', posType: 'OFFICE',
  perms: { checklistAtvstpReportView: true },
  active: true
};

let idSeq = 7000;
function nextId() { return idSeq++; }

function buildAtvstpTemplate() {
  const core = checklist.assertTemplateCoreFields({
    templateCode: 'CL_ATTP_DEMO', templateName: 'Checklist An Toàn Thực Phẩm',
    templateType: 'CONTROL_AUDIT', templateKind: 'DEDUCTION', isAtvstp: true
  });
  const categories = checklist.validateChecklistCategories([
    {
      name: '1. Khu vực chế biến thực phẩm', maxDeduction: 20,
      subItems: [
        {
          name: '1.1 Vệ sinh bề mặt', maxDeduction: 10,
          criteria: [
            { description: 'Bàn sơ chế thực phẩm tươi sống có vết bẩn/dầu mỡ bám lâu ngày', ruleText: 'Trừ theo số lần phát hiện', perInstanceValue: 5 },
            { description: 'Dao, thớt dùng chung cho thực phẩm sống và chín, không phân màu theo quy định', ruleText: 'Lỗi nghiêm trọng', perInstanceValue: 10 }
          ]
        },
        {
          name: '1.2 Bảo quản nhiệt độ', maxDeduction: 10,
          criteria: [
            { description: 'Tủ mát khu chế biến không ghi nhật ký nhiệt độ hàng ngày', ruleText: 'Trừ theo số lần phát hiện', perInstanceValue: 4 }
          ]
        }
      ]
    }
  ]);
  return Object.assign({ id: nextId(), status: 'ACTIVE', version: 1, clonedFromTemplateId: null, activatedAt: checklist.nowVN(), creator: 'admin', creatorName: 'Quản Trị Viên' }, core, { categories });
}

async function shot(page, selector, file) {
  await page.locator(selector).screenshot({ path: path.join(OUT_DIR, file) });
  console.log('📸', file);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const template = buildAtvstpTemplate();
  const cat = template.categories[0];
  const critBanBan = cat.subItems[0].criteria[0];
  const critDao = cat.subItems[0].criteria[1];

  const SAMPLE_PHOTO = '/icons/icon-512.png';
  const submission = {
    id: nextId(), templateId: template.id, templateCode: template.templateCode, templateName: template.templateName,
    templateType: template.templateType, templateVersion: template.version,
    storeCode: 'Siêu thị số 120 Hàng Trống', submittedByUsername: KS_USER.username, submittedByName: KS_USER.name,
    status: 'SUBMITTED',
    answers: [],
    deductions: [
      {
        criteriaId: critBanBan.id, deductedPoints: 5, description: 'Bàn sơ chế rau củ có vết dầu mỡ bám quanh mép bàn, chưa vệ sinh kịp thời',
        riskLevel: 'B', deadline: '25/12/2026', note: 'Đã yêu cầu bộ phận bếp vệ sinh lại ngay trong ca, hẹn tái kiểm sau 3 ngày',
        attachments: [{ fileUrl: SAMPLE_PHOTO, fileName: 'ban-so-che-120-hang-trong.png', fileType: 'image/png' }]
      },
      { criteriaId: critDao.id, deductedPoints: 0, description: '', riskLevel: null, deadline: '', note: '', attachments: [] }
    ],
    totalScore: null, maxPossibleScore: null, scorePercent: null, hasCriticalFail: false, isPassed: null,
    startedAt: '08:30:00 20/12/2026', submittedAt: '09:10:00 20/12/2026',
    storeResponseText: null, storeRespondedAt: null, storeRespondedByUsername: null, storeRespondedByName: null
  };
  const scoring = checklist.computeDeductionScoring(template, submission.deductions);
  Object.assign(submission, { totalScore: scoring.totalScore, maxPossibleScore: scoring.maxPossibleScore, scorePercent: scoring.scorePercent, isPassed: scoring.isPassed });

  const state = createMockState({
    depts: ['Phòng Kiểm Soát Chất Lượng'], stores: ['Siêu thị số 120 Hàng Trống'],
    users: [KS_USER, MANAGER_USER],
    checklistTemplates: [template],
    checklistSubmissions: [submission]
  });

  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  await page.setViewportSize({ width: 1280, height: 1000 });

  try {
    // ===== 1) Nhân viên Kiểm Soát (KHÔNG posType STORE) mở module -> tab "Kết Quả & Phản Hồi" giờ HIỆN =====
    await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); }, KS_USER);
    await page.evaluate(() => { switchTab('checklist'); });
    await page.waitForTimeout(150);
    const resultTabVisible = await page.isVisible('#btnChecklistSubResult');
    console.log(resultTabVisible ? '✅ Tab "Kết Quả & Phản Hồi" HIỆN cho nhân viên Kiểm Soát (trước đây bị ẩn)' : '❌ Tab vẫn bị ẩn — LỖI');

    await page.evaluate(() => { setChecklistSubTab('RESULT'); });
    await page.waitForTimeout(150);
    await shot(page, '#checklistSection', '01-ks-tab-ket-qua-hien.png');

    // ===== 2) Bấm "Xem chi tiết" -> modal chỉ đọc hiện đủ hạng mục + điểm trừ + ẢNH minh chứng =====
    await page.evaluate((id) => { openChecklistSubmissionDetailView(id); }, submission.id);
    await page.waitForTimeout(200);
    await shot(page, '#checklistSubmissionDetailModal', '02-xem-chi-tiet-co-anh.png');

    await page.evaluate(() => { closeChecklistSubmissionDetailView(); });
    await page.waitForTimeout(100);

    // ===== 3) Quản lý (checklistAtvstpReportView — quyền ĐÃ CÓ SẴN) xem bảng Báo Cáo, cũng mở được chi tiết =====
    await page.evaluate(async (u) => { window.__resetCapture(); await proceedAfterAuth(u); }, MANAGER_USER);
    await page.evaluate(() => { switchTab('checklist'); setChecklistSubTab('REPORT'); });
    await page.waitForTimeout(200);
    await shot(page, '#checklistSubReport', '03-quanly-bang-bao-cao-co-nut-chi-tiet.png');

    console.log('✅ Demo hoàn tất, ảnh tại:', OUT_DIR);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(e => { console.error('💥 Lỗi demo:', e); process.exitCode = 1; });
