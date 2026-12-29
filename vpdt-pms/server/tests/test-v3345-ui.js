// v33.45 — màn hình: Công Việc (trả lại, đổi người giao, tự gia hạn), Hỗ Trợ IT (đổi người duyệt, yêu cầu bổ sung), Báo Cáo Định Kỳ (bổ sung, mở lại kỳ), lịch giá không áp dụng.
'use strict';
const path = require('path'), { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual, assertIncludes, withAutoPane } = require('./testHarness');
const D = 'Phòng Mẫu', U = (username, name, perms = {}) => ({ username, name, dept: D, posType: 'HO', perms, active: true, totpEnabled: true, email: `${username}@mau.vn` });
const QL = U('ql', 'Quản Lý Mẫu', { taskEdit: true, reportManage: true, reportAggregate: true }), NV = U('nv', 'Nhân Viên Mẫu', { reportEntryCreate: true }), IT = U('it', 'IT Mẫu', { itManage: true, itSupportPriceWriteDsmart: true }), TP = U('tp', 'Trưởng Phòng Mẫu', { taskEdit: true });
const day = n => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
(async () => {
  const T = (id, title, o = {}) => ({ id, title, description: '', assignedTo: 'nv', assignedToName: NV.name, assignedBy: 'ql', assignedByName: QL.name, collaborators: [], sourceType: 'MANUAL', status: 'DOING', deadline: day(-1), extensionCount: 0, lateCount: 0, createdAt: '08:00:00 20/12/2026', history: [{ action: 'CREATED', byName: QL.name, time: '08:00:00 20/12/2026' }], ...o });
  const state = createMockState({ depts: [D], users: [QL, NV, IT, TP], meetingMinutes: [],
    tasks: [T(1, 'Kiểm kê tủ hồ sơ'), T(2, 'Tự rà soát hợp đồng', { assignedTo: 'ql', assignedToName: QL.name, pendingExtension: { newDeadline: day(3), reason: 'Chờ số liệu', requestedBy: 'ql', requestedByName: QL.name, requestedAt: '08:00:00 28/12/2026' } }), T(3, 'Cập nhật danh bạ', { assignedBy: 'nghi', assignedByName: 'Người Giao Cũ', pendingExtension: { newDeadline: day(5), reason: 'Thiếu danh sách', requestedBy: 'nv', requestedByName: NV.name, requestedAt: '08:00:00 28/12/2026' } })],
    itSupportTickets: [{ id: 11, code: 'IT-MAU-01', title: 'Cấp máy tính mới', description: 'Máy cũ hỏng', category: 'HARDWARE', dept: D, creator: 'nv', creatorName: NV.name, createdAt: '08:00:00 27/12/2026', status: 'DOING', assignee: 'it', assigneeName: IT.name, comments: [], approvalStatus: 'PENDING', approvalApprover: 'nghi', approvalApproverName: 'Người Duyệt Cũ', approvalReason: 'Mua máy tính 15 triệu', escalatedBy: 'it', escalatedAt: '08:00:00 27/12/2026' }],
    reportPeriods: [{ id: 21, name: 'Báo cáo tuần 52', status: 'CLOSED', endTime: new Date(Date.now() - 86400000).toISOString(), deptScope: { all: true, depts: [] }, createdAt: '08:00:00 20/12/2026' }],
    reportEntries: [{ id: 22, periodId: 21, periodName: 'Báo cáo tuần 52', periodEndTime: new Date(Date.now() - 86400000).toISOString(), title: 'Báo cáo Phòng Mẫu', dept: D, creator: 'nv', creatorName: NV.name, status: 'SUBMITTED', entryType: 'PPTX', parsedSlides: [], createdAt: '08:00:00 27/12/2026' }] });
  const PORT = 9345, server = await startStaticServer(PORT), { browser, page } = await launchPage(PORT, state), run = createRunner(), errors = []; withAutoPane(page);
  page.on('pageerror', e => errors.push(e.message)); await page.setViewportSize({ width: 1280, height: 800 });
  if (process.env.SHOT_DIR) await (await page.context().newCDPSession(page)).send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  const shot = async n => { if (process.env.SHOT_DIR) { await page.waitForTimeout(200); await page.screenshot({ path: path.join(process.env.SHOT_DIR, `${n}.png`) }); } };
  const login = async (u, tab) => { await page.evaluate(async ([x, t]) => { window.__resetCapture(); await proceedAfterAuth(x); await switchTab(t); }, [u, tab]); await page.waitForTimeout(350); };
  const alerts = () => page.evaluate(() => window.__alerts.splice(0).join('|')), say = t => page.evaluate(x => { window.prompt = () => x; }, t), okBtn = async () => { await page.click('#genericConfirmOkBtn'); await page.waitForTimeout(300); };
  const row = title => page.innerText(`#taskTableBody tr:has-text("${title}")`), act = (id, a) => page.evaluate(([i, x]) => runTaskAction(i, x), [id, a]), pick = async (u, name) => { await page.fill('#pickUserInput', u); await page.waitForTimeout(200); await page.click(`#systemUsersDatalist >> text=${name}`); };
  await run.run('Nhân viên báo xong trễ hạn: đếm trễ 1, báo người giao; người giao trả lại kèm lý do', async () => {
    await login(NV, 'task'); await page.evaluate(() => updateTaskStatus(1, 'DONE', 'Đã xong')); await page.waitForTimeout(200); assertIncludes(await row('Kiểm kê tủ hồ sơ'), '1 trễ hạn');
    await login(QL, 'task'); await say('Còn thiếu ngăn số 3'); assertIncludes(await page.innerHTML('#taskTableBody tr:has-text("Kiểm kê tủ hồ sơ")'), 'Trả lại'); await act(1, 'return'); await page.waitForTimeout(300); assertIncludes(await alerts(), 'Đã trả lại'); assertIncludes(await row('Kiểm kê tủ hồ sơ'), 'ĐANG THỰC HIỆN');
    await act(1, 'detail'); assertIncludes(await page.innerText('#taskDetailContent'), 'Còn thiếu ngăn số 3'); await page.evaluate(() => document.querySelector('#taskDetailContent table').scrollIntoView()); await shot('1-cong-viec-tra-lai'); await page.evaluate(() => closeTaskDetailModal());
  });
  await run.run('Việc tự giao đang kẹt: gia hạn có hiệu lực ngay', async () => {
    assert(!(await page.innerHTML('#taskTableBody tr:has-text("Tự rà soát hợp đồng")')).includes('Duyệt gia hạn')); await act(2, 'extRequest'); assertIncludes(await page.innerText('#extReqHint'), 'có hiệu lực ngay');
    await page.fill('#extReqNewDeadline', day(4)); await page.fill('#extReqReason', 'Chờ số liệu tháng 12'); await shot('2-tu-gia-han'); await page.click('[data-op="confirmRequestExtension"]'); await page.waitForTimeout(300); assertIncludes(await alerts(), 'Đã gia hạn'); assert(!(await row('Tự rà soát hợp đồng')).includes('Chờ duyệt'));
  });
  await run.run('Người giao đã nghỉ: đổi người giao, người mới thấy nút Duyệt gia hạn', async () => {
    await act(3, 'changeAssigner'); await page.fill('#pickUserInput', 'Trưởng'); await page.waitForTimeout(300); await shot('3-doi-nguoi-giao'); await okBtn(); assertIncludes(await alerts(), 'chọn đúng một người');
    await act(3, 'changeAssigner'); await pick('Trưởng', TP.name); await okBtn(); assertIncludes(await alerts(), 'Đã đổi người giao'); await login(TP, 'task'); assertIncludes(await row('Cập nhật danh bạ'), 'Duyệt gia hạn');
  });
  await run.run('Hỗ trợ IT: đổi người duyệt, người duyệt yêu cầu bổ sung, IT trả lời', async () => {
    await login(IT, 'itSupport'); await page.evaluate(() => openItTicketModal(11)); await shot('4-it-dang-cho'); await page.click('[data-op="changeItTicketApproverAction"]'); await pick('Trưởng', TP.name); await okBtn(); assertIncludes(await alerts(), 'Đã chuyển');
    await login(TP, 'itSupport'); await page.evaluate(() => openItTicketModal(11)); await say('Cho xin báo giá'); await page.click('#itTicketModal [data-op="askInfoRequest"]'); await page.waitForTimeout(300); assertIncludes(await page.innerText('#itTicketModalControls'), 'Cho xin báo giá'); await shot('5-it-yeu-cau-bo-sung');
    await login(IT, 'itSupport'); await page.evaluate(() => openItTicketModal(11)); await say('Báo giá 15 triệu, đã gửi kèm'); await page.click('#itTicketModal [data-op="answerInfoRequest"]'); await page.waitForTimeout(300); assertIncludes(await page.innerText('#itTicketModalControls'), 'Đã bổ sung'); await page.evaluate(() => closeItTicketModal());
  });
  await run.run('Báo cáo định kỳ: yêu cầu bổ sung khi kỳ đã đóng, người nộp thấy lý do và kỳ đó; quản lý mở lại kỳ', async () => {
    await login(QL, 'periodicReport'); await page.evaluate(() => { setPeriodicReportSubTab('AGGREGATE'); document.getElementById('prAggPeriodSelect').value = '21'; onPrAggPeriodChange(); }); await page.waitForTimeout(200); await shot('6-bao-cao-yeu-cau-bo-sung');
    await say('Thiếu số liệu ngày 26'); await page.click('#prAggEntriesList [data-op="returnPrEntryAction"]'); await page.waitForTimeout(300); assertIncludes(await alerts(), 'Đã gửi yêu cầu bổ sung');
    await login(NV, 'periodicReport'); await page.evaluate(() => setPeriodicReportSubTab('ENTRY')); assertIncludes(await page.innerText('#prEntryTableBody'), 'Thiếu số liệu ngày 26'); await page.evaluate(() => editPrEntryDraft(22)); await page.waitForTimeout(200); assertIncludes(await page.innerText('#prEntryAlreadySentNote'), 'yêu cầu bổ sung'); assert(await page.isVisible('#prEntryFormWrap')); await shot('7-nguoi-nop-bo-sung');
    await login(QL, 'periodicReport'); await page.evaluate(() => setPeriodicReportSubTab('PERIODS')); await page.waitForTimeout(150); await page.evaluate(() => extendPrPeriodAction(21)); await page.fill('#prExtendEndTime', `${day(3)}T17:00`); await shot('8-mo-lai-ky'); await okBtn(); assertIncludes(await alerts(), 'nhận bài đến'); assertIncludes(await page.innerText('#prPeriodsTableBody'), 'ĐANG MỞ');
  });
  await run.run('Tổng hợp: báo cáo đang bị trả không còn kẹt trong danh sách chọn; tệp gửi lại thì bỏ trang cũ và nhắc tick lại', async () => {
    const r = await page.evaluate(() => {
      const p = DB.reportPeriods[0], keep = [DB.reportEntries, p.status, p.compilation, p.pdfCompilation]; p.status = 'CLOSED';
      const e = (id, o) => ({ ...keep[0][0], id, title: 'BC' + id, status: 'SUBMITTED', returned: null, ...o });
      DB.reportEntries = [e(1, { entryType: 'PPTX' }), e(2, { entryType: 'PPTX', status: 'DRAFT' }), e(3, { entryType: 'PDF', fileUrl: '/uploads/moi.pdf' })];
      p.compilation = { status: 'MERGED', slides: [{ kind: 'PPTX_SLIDE', title: '', sourceEntryId: 1 }, { kind: 'PPTX_SLIDE', title: '', sourceEntryId: 2 }] }; p.pdfCompilation = { status: 'MERGED', pages: [{ sourceEntryId: 3, sourcePageIndex: 0, sourceFileUrl: '/uploads/cu.pdf' }] };
      setPeriodicReportSubTab('AGGREGATE'); document.getElementById('prAggPeriodSelect').value = String(p.id); onPrAggPeriodChange();
      const out = [prAggSelectedIds.join(), prAggPdfPages.length, document.getElementById('prAggPdfStatusLine').innerText]; [DB.reportEntries, p.status, p.compilation, p.pdfCompilation] = keep; return out;
    });
    assertEqual(r[0], '1'); assertEqual(r[1], 0); assertIncludes(r[2], 'BC3'); 
  });
  await run.run('Giá theo lịch: hiện các lịch không áp dụng kèm lý do; xem trước báo đang có lịch khác', async () => {
    await login(IT, 'itSupport');
    await page.evaluate(([x, y, z]) => {
      const e = (id, o) => ({ id, custId: 'KH01', skuId: 'SP0' + id, price: 100000 + id * 1000, frDate: x, toDate: z, createdBy: 'it', createdAt: new Date().toISOString(), ...o });
      _dsmartPriceEntries = [e(1, { status: 'SCHEDULED', frDate: z }), e(2, { status: 'SKIPPED', skippedAt: new Date().toISOString(), skipReason: 'EXPIRED', skipNote: 'Lịch đã quá ngày kết thúc nên không ghi giá xuống DSmart', toDate: y }), e(3, { status: 'SKIPPED', skippedAt: new Date().toISOString(), skipReason: 'SUPERSEDED', skipNote: 'Đã có giá mới hơn (95.000) nên giữ giá đó, không ghi lịch này' })];
      renderDsmartPriceScheduled(); setItSupportSubTab('DSMARTPRICE'); setPane('dsmartPrice', 'SCHEDULED');
    }, [day(-9), day(-1), day(20)]).catch(e => errors.push('màn giá: ' + e.message)); await page.waitForTimeout(400);
    await page.evaluate(() => { document.getElementById('dsmartPriceSkippedBox').scrollIntoView({ block: 'end' }); });
    const t = await page.evaluate(() => document.getElementById('dsmartPriceSkippedBox').textContent); assertIncludes(t, 'Lịch quá hạn'); assertIncludes(t, 'Đã có giá mới hơn'); assertEqual(await page.evaluate(() => document.getElementById('dsmartPriceSkippedCount').textContent), '(2)'); await shot('9-lich-gia');
  });
  await run.run('Không lỗi trang', async () => assertEqual(errors.join('; '), ''));
  run.summary(); await browser.close(); server.close(); process.exit(process.exitCode || 0);
})().catch(e => { console.log('FATAL', e.stack); process.exit(1); });
