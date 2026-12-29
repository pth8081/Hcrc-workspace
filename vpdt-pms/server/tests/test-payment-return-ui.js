// tests/test-payment-return-ui.js — v33.40, trình duyệt thật: Từ Chối / Yêu Cầu Bổ Sung / Gửi Lại đề nghị thanh
// toán, dòng đối chiếu giá trị đã duyệt, người lập không thấy nút xác nhận đã chi, lịch sử sửa Ngân Sách.
// SHOT_DIR=<thư mục> để lưu ảnh màn hình.
'use strict';
const fs = require('fs');
const path = require('path');
const { startHarness } = require('./_harness-contract');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}
const D = 'Phòng Kinh Doanh';
const inst = (description, amount, o) => ({ description, amount, dueDate: '2027-02-15', files: [], confirmed: false, ...o });

(async () => {
  const h = await startHarness();
  const { page, loginAs, alerts, clearAlerts, queuePrompt, confirmPending, seedRecord, jsExceptions, stop } = h;
  const OUT = process.env.SHOT_DIR;
  if (OUT) fs.mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1360, height: 1000 });
  if (OUT) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 2, mobile: false });
  const shot = async (sel, name) => { if (OUT) await page.waitForTimeout(4500); /* chờ thông báo nổi tắt */ if (OUT) await page.locator(sel).first().screenshot({ path: path.join(OUT, name + '.png') }); };
  const manage = () => page.evaluate(() => { switchTab('office'); setOfficeSubTab('PAYMENT'); setPaymentSubTab('MANAGE'); });
  const text = sel => page.evaluate(s => document.querySelector(s)?.innerText || '', sel);
  const pr = id => page.evaluate(i => DB.paymentRequests.find(x => x.id === i), id);
  const btn = (op, id) => page.locator(`#paymentManageList [data-op="${op}"][data-arg0="${id}"]`);
  try {
    await seedRecord('contracts', { id: 501, code: 'HD-2026-051', dept: D, custodianDept: D, title: 'Thuê vệ sinh toà nhà', amount: 40000000, paymentType: 'PERIODIC', paymentStatus: 'CHUA_THANH_TOAN', signedFileUrl: '/uploads/a.pdf', signedFileStatus: 'APPROVED', approvalStatus: 'APPROVED', creator: 'kd1', history: [] });
    await seedRecord('officeReqs', { id: 502, code: 'MB-2026-018', subType: 'MUA_BAN', dept: D, title: 'Mua 10 bộ bàn ghế', amount: 45000000, paymentStatus: 'CHUA_THANH_TOAN', signedFileUrl: '/uploads/a.pdf', status: 'APPROVED', creator: 'kd1', history: [] });
    const base = { dept: D, sourcePaymentType: null, createdBy: 'kd1', createdByName: 'Nguyễn Văn Kinh Doanh', createdAt: '09:00:00 28/12/2026', requestFiles: [], history: [], currentStep: 0, status: 'DRAFT' };
    await seedRecord('paymentRequests', { ...base, id: 601, sourceModule: 'MUA_BAN', sourceId: 502, sourceCode: 'MB-2026-018', title: 'Thanh toán bàn ghế', amount: 52000000, installments: [inst('Thanh toán toàn bộ', 52000000)] });
    await seedRecord('paymentRequests', { ...base, id: 602, sourceModule: 'CONTRACT', sourceId: 501, sourceCode: 'HD-2026-051', sourcePaymentType: 'PERIODIC', title: 'Vệ sinh toà nhà tháng 12', amount: 46000000, installments: [inst('Tháng 12', 46000000)] });

    // 1. Mua bán vượt -> chặn
    await loginAs('kd1');
    await manage();
    await clearAlerts();
    await btn('openPaymentManageEdit', 601).click();
    await btn('submitPaymentRequestAction', 601).click();
    await confirmPending();
    let a = await alerts();
    check('Mua bán vượt giá trị đã duyệt: báo lỗi, vẫn là nháp', a.some(x => /vượt giá trị đã duyệt/.test(x)) && (await pr(601)).status === 'DRAFT', a);
    check('Màn hình hiện dòng đối chiếu phần vượt', /Vượt 7\.000\.000/.test(await text('#paymentManageList')));
    await shot('#paymentManageList > div:has([data-arg0="601"])', '01-vuot-mua-ban-bi-chan');
    await page.locator('#paymentManageInstallmentsList_601 .payment-installment-amount').fill('45000000');
    await btn('submitPaymentRequestAction', 601).click();
    await confirmPending();
    check('Sửa về đúng 45 triệu thì gửi được', (await pr(601)).status === 'PENDING', await alerts());

    // 2. Hợp đồng định kỳ vượt -> hỏi lý do
    await btn('openPaymentManageEdit', 602).click();
    await queuePrompt('Tháng 12 tăng 6 ca vệ sinh dịp lễ');
    await btn('submitPaymentRequestAction', 602).click();
    await confirmPending();
    check('Hợp đồng định kỳ vượt: hỏi lý do rồi gửi được', (await pr(602)).status === 'PENDING' && /6 ca/.test((await pr(602)).overLimitReason || ''), await pr(602));

    // 3. Người duyệt không có quyền quản lý vẫn có đủ ba nút
    await loginAs('tp_kd');
    await manage();
    for (const op of ['approvePaymentRequestAction', 'requestPaymentInfoAction', 'rejectPaymentRequestAction']) {
      check(`Người duyệt bước hiện tại thấy nút ${op}`, await btn(op, 602).count() === 1);
    }
    check('Người duyệt thấy phần vượt và lý do', /Vượt 6\.000\.000[\s\S]*6 ca vệ sinh/.test(await text('#paymentManageList')), await text('#paymentManageList'));
    await shot('#paymentManageList > div:has([data-arg0="602"])', '02-nguoi-duyet-thay-ly-do-va-3-nut');
    const hub = await page.evaluate(() => getMyPendingApprovals(currentUser).filter(x => x.type === 'payment').map(x => x.actions.map(y => y.fn)));
    check('Hộp Thư Phê Duyệt có Yêu cầu bổ sung và Từ chối', hub.length === 2 && hub.every(x => x.includes('requestPaymentInfoAction') && x.includes('rejectPaymentRequestAction')), hub);
    await queuePrompt('Bổ sung bảng chấm ca có xác nhận');
    await btn('requestPaymentInfoAction', 602).click();
    await confirmPending();
    check('Yêu cầu bổ sung -> Cần bổ sung', (await pr(602)).status === 'NEED_INFO');
    await queuePrompt('Chưa có biên bản bàn giao');
    await btn('rejectPaymentRequestAction', 601).click();
    await confirmPending();
    check('Từ chối -> Bị từ chối, có lý do', (await pr(601)).status === 'REJECTED' && /Chưa có biên bản bàn giao/.test(await text('#paymentManageList')));

    // 4. Người lập thấy trong Hộp Thư, bổ sung rồi gửi lại
    await loginAs('kd1');
    const mine = await page.evaluate(() => getMyPendingApprovals(currentUser).filter(x => x.type === 'payment').map(x => x.actions[0].fn));
    check('Người lập thấy cả hai đề nghị bị trả về trong Hộp Thư', mine.length === 2 && mine.every(f => f === 'openReturnedPaymentRequest'), mine);
    await page.evaluate(() => openReturnedPaymentRequest(601));
    await page.waitForTimeout(150);
    check('Mở đúng đề nghị, có nút Gửi Lại', await btn('resubmitPaymentRequestAction', 601).count() === 1);
    await shot('#paymentManageList', '03-nguoi-lap-bo-sung-va-gui-lai');
    const f = path.join(__dirname, '.tmp-assets', 'bien-ban.pdf');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '%PDF-1.4 test');
    await page.setInputFiles('#paymentManageRequestFilesInput_601', [f]);
    await clearAlerts();
    await btn('resubmitPaymentRequestAction', 601).click();
    await page.waitForTimeout(250);
    let p = await pr(601);
    check('Gửi lại kèm tệp -> chờ duyệt bước 1', p.status === 'PENDING' && p.currentStep === 1 && p.requestFiles.length === 1, [p, await alerts()]);
    check('Có lịch sử sửa hồ sơ', p.editHistory?.at(-1)?.changed.includes('hồ sơ đính kèm'), p.editHistory);

    // 5. Người lập không thấy nút xác nhận đã chi
    await loginAs('tp_kd');
    await manage();
    await btn('approvePaymentRequestAction', 601).click();
    await confirmPending();
    check('Duyệt xong', (await pr(601)).status === 'APPROVED');
    await page.evaluate(() => { DB.paymentRequests.find(x => x.id === 601).createdBy = 'ketoan1'; });
    h.state.collections.paymentRequests.find(x => x.id === 601).createdBy = 'ketoan1';
    const approveTab = () => page.evaluate(() => { switchTab('office'); setOfficeSubTab('PAYMENT'); setPaymentSubTab('APPROVE'); });
    const confirmBtn = page.locator('#paymentTableBody [data-op="confirmPaymentInstallmentAction"]');
    await loginAs('ketoan1');
    await approveTab();
    check('Kế toán là người lập: không có nút Xác nhận, có giải thích', await confirmBtn.count() === 0 && /cần người khác xác nhận đã chi/.test(await text('#paymentTableBody')), await text('#paymentTableBody'));
    check('Có thẻ đếm Từ Chối', /Từ Chối/i.test(await text('#paymentDashboardCards')));
    await shot('#paymentApproveWrap', '04-nguoi-lap-khong-tu-xac-nhan-chi');
    await loginAs('admin');
    await approveTab();
    check('Người khác có quyền thì thấy nút Xác nhận', await confirmBtn.count() === 1);

    // Form Sửa: tệp đi theo đúng đợt khi bớt đợt
    const file = n => ({ fileUrl: `/uploads/${n}.pdf`, fileName: `${n}.pdf` });
    await seedRecord('paymentRequests', { ...base, id: 603, sourceModule: 'MANUAL', status: 'PENDING', currentStep: 1, title: 'Lập tay hai đợt', amount: 3, installments: [inst('d1', 1, { files: [file('t1')] }), inst('d2', 2, { files: [file('t2')] })] });
    await page.evaluate(() => { openEditPaymentRequest(603); removePaymentCreateInstallmentRow(0); addPaymentCreateInstallmentRow(); });
    await page.locator('#paymentCreateInstallmentsList [data-installment-row="1"] .payment-installment-amount').fill('5');
    await page.evaluate(() => submitManualPaymentRequest({ preventDefault() {} }));
    await page.waitForTimeout(200);
    const kept = (await pr(603)).installments.map(x => (x.files || []).map(y => y.fileName).join());
    check('Sửa bớt đợt 1, thêm đợt mới: tệp của đợt 2 còn đúng chỗ', kept.join('|') === 't2.pdf|', kept);

    // 6. Ngân sách
    await seedRecord('budgetLines', { id: 701, stage: 'APPROVED', status: 'SUBMITTED', dept: D, location: 'HO', content: 'Nâng cấp máy chủ', description: '', quantity: 1, unitPrice: 180000000, vatPercent: 0, totalAmount: 180000000, budgetType: 'CAPEX', itemCategory: 'SYSTEM', budgetYear: 2027, budgetMonth: 1, note: '', createdBy: 'kd1', createdByName: 'Nguyễn Văn Kinh Doanh',
      editHistory: [{ by: 'budgetmgr1', byName: 'Ngô Văn Quản Lý NS', at: '10:15:00 28/12/2026', changes: [{ field: 'Đơn giá', from: 100000000, to: 180000000 }, { field: 'Thành tiền', from: 100000000, to: 180000000 }] }] });
    const duyet = page.locator('#blApproveListBody [data-op="approveBudgetLineDraft"]');
    const openBudget = async () => { await page.evaluate(async () => { await switchTab('budget'); setBudgetLineTab('APPROVE'); }); await page.waitForTimeout(150); };
    await loginAs('budgetmgr1');
    await openBudget();
    check('Ngân sách: người vừa sửa không có nút Duyệt, có giải thích', await duyet.count() === 0 && /Bạn đã sửa dòng này/.test(await text('#blApproveListBody')), await text('#blApproveListBody'));
    await page.evaluate(() => document.querySelector('#blApproveListBody details').open = true);
    check('Ngân sách: hiện số cũ và số mới', /100\.000\.000 → 180\.000\.000/.test(await text('#blApproveListBody')), await text('#blApproveListBody'));
    await shot('#blTab_APPROVE', '05-ngan-sach-lich-su-sua');
    await loginAs('budgetmgr2');
    await openBudget();
    check('Ngân sách: người khác vẫn có nút Duyệt', await duyet.count() === 1);
    check('Không có lỗi JavaScript', jsExceptions.length === 0, jsExceptions);
  } catch (e) { fail++; console.log('FAIL: ngoại lệ', e.stack); } finally { await stop(); }
  console.log(`\n==== ${pass}/${pass + fail} scenario(s) passed ====`);
  process.exitCode = fail ? 1 : 0;
})();
