// tests/test-training-test-timelimit.js — Ngân Hàng Câu Hỏi: "Thời Gian Làm Bài (phút, tuỳ chọn)"
// (ttTimeLimitMinutes, 11/2026, theo yêu cầu người dùng "khi tạo bài test cho set thời gian làm bài và
// khi vào bài test sẽ tự đếm ngược") — giới hạn TỔNG thời gian làm cả bài, CỘNG THÊM (không thay thế) cơ
// chế đếm-ngược-theo-từng-câu đã có sẵn ở cấp Lớp Học (testSecondsPerQuestion). Xem openTakeTestModal()/
// computeOverallTimerTick()/isOverallTimeUp() ở module-internalcomms-daotao.js.
//
// Chạy: node server/tests/test-training-test-timelimit.js
const { setup, teardown, makeRunner, assert, assertEqual, baseCatalogSeed, makeUser } = require('./_harness');

const PORT = 8996;

async function main() {
  const { server, browser, page, pageErrors } = await setup(PORT);
  const { run, summarize } = makeRunner();

  try {
    const trainer = makeUser({ username: 'gv.linh', name: 'Trần Thị Linh', dept: 'Phòng Nhân Sự', perms: { trainingManage: true } });
    const nv1 = makeUser({ username: 'nv1', name: 'Học Viên Một', dept: 'Phòng CNTT', perms: {} });

    await page.evaluate((seed) => { Object.assign(DB, seed); }, baseCatalogSeed());
    await page.evaluate((users) => { DB.users = users; }, [trainer, nv1]);
    await page.evaluate((u) => finishLogin(u), trainer);
    await page.evaluate(() => { switchTab('internal'); setInternalSubTab('TRAINING'); });

    // ---- 1) Hàm THUẦN (tick/hết giờ) — test trực tiếp logic, không cần chờ setInterval thật ----
    await run('computeOverallTimerTick()/isOverallTimeUp(): đếm lùi đúng, chặn dưới 0, phát hiện đúng mốc hết giờ', async () => {
      const r = await page.evaluate(() => ({
        tick60: computeOverallTimerTick(60),
        tickAtZero: computeOverallTimerTick(0),
        notUpYet: isOverallTimeUp(1),
        upAtZero: isOverallTimeUp(0),
        upBelowZero: isOverallTimeUp(-5)
      }));
      assertEqual(r.tick60, 59, 'mỗi lần tick phải giảm đúng 1 giây');
      assertEqual(r.tickAtZero, 0, 'tick ở 0 không được lùi xuống âm');
      assertEqual(r.notUpYet, false, 'còn >0 giây thì chưa được coi là hết giờ');
      assertEqual(r.upAtZero, true, 'đúng 0 giây phải được coi là hết giờ');
      assertEqual(r.upBelowZero, true, 'âm giây (lỡ race) vẫn phải được coi là hết giờ');
    });

    // ---- 2) timeLimitMinutes lưu đúng khi tạo + sửa bài test (round-trip qua form THẬT) ----
    let testId = null;
    await run('Tạo bài test có đặt "Thời Gian Làm Bài" -> timeLimitMinutes lưu đúng trên bản ghi', async () => {
      await page.evaluate(() => {
        window.__alerts.length = 0;
        tbQuestions = [{ text: 'Câu hỏi ATLĐ', type: 'SINGLE', points: 1, options: [{ text: 'Đúng', correct: true }, { text: 'Sai', correct: false }] }];
        document.getElementById('ttTitle').value = 'Bài Test Có Giới Hạn Giờ';
        document.getElementById('ttCategory').value = 'Nghiệp vụ';
        document.getElementById('ttTimeLimitMinutes').value = '20';
      });
      await page.evaluate(() => submitTrainingTest({ preventDefault() {} }));
      const test = await page.evaluate(() => DB.trainingTests.find((t) => t.title === 'Bài Test Có Giới Hạn Giờ'));
      assert(test, 'expected the test to be created');
      testId = test.id;
      assertEqual(test.timeLimitMinutes, 20, 'timeLimitMinutes phải lưu đúng 20');
    });

    await run('Để trống "Thời Gian Làm Bài" -> timeLimitMinutes mặc định 0 (không giới hạn)', async () => {
      await page.evaluate(() => {
        tbQuestions = [{ text: 'Câu hỏi khác', type: 'SINGLE', points: 1, options: [{ text: 'A', correct: true }, { text: 'B', correct: false }] }];
        document.getElementById('ttTitle').value = 'Bài Test Không Giới Hạn Giờ';
        document.getElementById('ttCategory').value = 'Nghiệp vụ';
        document.getElementById('ttTimeLimitMinutes').value = '';
      });
      await page.evaluate(() => submitTrainingTest({ preventDefault() {} }));
      const test = await page.evaluate(() => DB.trainingTests.find((t) => t.title === 'Bài Test Không Giới Hạn Giờ'));
      assert(test, 'expected the test to be created');
      assertEqual(test.timeLimitMinutes, 0, 'để trống phải mặc định 0 — hành vi giống hệt trước khi có field này');
      await page.evaluate((id) => { DB.trainingTests = DB.trainingTests.filter((t) => t.id !== id); }, test.id);
    });

    await run('editTrainingTest(): sửa bài test -> nạp lại đúng timeLimitMinutes vào form, đổi giá trị lưu lại đúng', async () => {
      await page.evaluate((id) => editTrainingTest(id), testId);
      const loaded = await page.evaluate(() => document.getElementById('ttTimeLimitMinutes').value);
      assertEqual(loaded, '20', 'mở Sửa phải nạp lại đúng giá trị đã lưu (20)');
      await page.evaluate(() => { document.getElementById('ttTimeLimitMinutes').value = '45'; });
      await page.evaluate(() => submitTrainingTest({ preventDefault() {} }));
      const test = await page.evaluate((id) => DB.trainingTests.find((t) => t.id === id), testId);
      assertEqual(test.timeLimitMinutes, 45, 'sau khi sửa phải lưu đúng giá trị mới (45)');
    });

    // ---- 3) openTakeTestModal(): hiện/ẩn đồng hồ tổng đúng theo timeLimitMinutes, auto-nộp khi hết giờ ----
    let classWithLimitId = null, regId = null;
    await run('[setup] lớp gán bài test CÓ giới hạn giờ + nv1 đăng ký', async () => {
      await page.evaluate((tid) => {
        document.getElementById('tcCategory').value = 'Nghiệp vụ';
        document.getElementById('tcTitle').value = 'Lớp Có Giới Hạn Giờ Thi';
        document.getElementById('tcStart').value = '2020-01-01T08:00';
        document.getElementById('tcActualHours').value = '1,5';
        document.getElementById('tcEnd').value = '2020-01-01T10:00';
        document.getElementById('tcMode').value = 'ONLINE';
        onTrainingClassModeChange();
        populateTrainingClassMultiSelects();
        document.getElementById('tcTestId').value = String(tid);
        document.getElementById('tcPassScore').value = '50';
      }, testId);
      await page.evaluate(() => submitTrainingClass({ preventDefault() {}, target: { reset() {} } }));
      const cls = await page.evaluate(() => DB.trainingClasses.find((c) => c.title === 'Lớp Có Giới Hạn Giờ Thi'));
      assert(cls, 'expected the class to be created');
      classWithLimitId = cls.id;

      await page.evaluate((u) => { currentUser = u; }, nv1);
      await page.evaluate((id) => registerForTrainingClass(id), classWithLimitId);
      const reg = await page.evaluate((cid) => DB.trainingRegistrations.find((r) => r.classId === cid && r.creator === 'nv1'), classWithLimitId);
      assert(reg, 'expected nv1 to be registered');
      regId = reg.id;
    });

    await run('v33.83: hỏi đúng người trước khi mở bài: đủ thông tin, Để sau thì chưa tính giờ, Không phải tôi thì đăng xuất, đổi người giữa chừng thì không mở', async () => {
      const shown = (id) => page.evaluate((x) => !document.getElementById(x).classList.contains('hidden'), id), started = () => page.evaluate((id) => DB.trainingRegistrations.find((r) => r.id === id).testStartedAt || null, regId), ask = (code) => page.evaluate(async ([id, c]) => { const old = window.fetch; window.fetch = async (u, o) => (String(u).endsWith('/all/my-code') ? (c === 'lỗi' ? Promise.reject(new Error('mất mạng')) : new Response(JSON.stringify({ employeeCode: c }), { status: 200 })) : old(u, o)); askTakeTest(String(id)); await new Promise(r => setTimeout(r, 60)); window.fetch = old; return document.getElementById('trainingTestAskModal').innerText; }, [classWithLimitId, code]);
      let t = await ask('BL001'); const me = await page.evaluate(() => ({ ...currentUser })); for (const x of [`Bạn có phải ${me.name} không?`, 'BL001', me.username, me.dept, 'Lớp Có Giới Hạn Giờ Thi', '1 câu, 45 phút']) assert(t.includes(x), `thiếu ${x}: ${t}`); assertEqual(await page.evaluate(() => document.activeElement.id), 'ttAskBox'); const tab = []; for (const k of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab']) { await page.keyboard.press(k); tab.push(await page.evaluate(() => document.activeElement.dataset.op)); } assertEqual(tab.join(), 'confirmTakeTest,leaveTakeTest,closeTakeTestAsk,confirmTakeTest,closeTakeTestAsk'); await page.keyboard.press('Escape'); assert(!await shown('trainingTestAskModal')); await ask('BL001');
      if (process.env.SHOT_DIR) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOT_DIR}/1-hoi-dung-nguoi.png` }); await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOT_DIR}/3-hoi-dien-thoai.png` }); await page.setViewportSize({ width: 1280, height: 800 }); }
      await page.click('[data-op="closeTakeTestAsk"]'); assert(!await shown('trainingTestAskModal') && !await shown('trainingTakeTestModal')); assertEqual(await started(), null);
      t = await ask('lỗi'); assert(!t.includes('Mã NV') && t.includes(me.username), t); t = await ask(me.username.toUpperCase()); assert(!t.includes('Tài khoản'), 'mã trùng tài khoản thì không lặp');
      const r = await page.evaluate(() => { const keep = currentUser, old = logout; let out = 0; logout = () => { out++; }; document.querySelector('[data-op="leaveTakeTest"]').click(); logout = old; askTakeTest(String(DB.trainingClasses.find((c) => c.title === 'Lớp Có Giới Hạn Giờ Thi').id)); currentUser = { ...keep, username: 'nguoi-khac' }; confirmTakeTest(); currentUser = keep; return [out, document.getElementById('trainingTakeTestModal').classList.contains('hidden')]; }); assertEqual(r.join(), '1,true'); assertEqual(await started(), null, 'chưa ai bấm bắt đầu thì chưa tính giờ');
      const link = await page.evaluate((id) => { const old = logout, path = location.pathname; logout = () => {}; askTakeTest(id, true); leaveTakeTest(); const a = location.search; history.replaceState(null, '', path); askTakeTest(id); leaveTakeTest(); const b = location.search; logout = old; return [a, b]; }, classWithLimitId); assertEqual(link.join('|'), `?takeTest=${classWithLimitId}|`);
      const no = await page.evaluate((id) => { const old = window.alert, said = [], regs = DB.trainingRegistrations, subs = DB.trainingTestSubmissions; window.alert = (m) => said.push(m); DB.trainingRegistrations = []; askTakeTest(id); DB.trainingRegistrations = regs; DB.trainingTestSubmissions = [{ classId: id, username: currentUser.username }]; askTakeTest(id); DB.trainingTestSubmissions = subs; window.alert = old; return [...said, document.getElementById('trainingTestAskModal').classList.contains('hidden')]; }, classWithLimitId); assert(no[0].includes('chưa đăng ký lớp') && no[1].includes('đã nộp bài test') && no[2] === true, no.join(' | '));
      const x = await page.evaluate(() => { const keep = currentUser; currentUser = { ...keep, name: '<img src=x>', dept: '<img src=x>' }; askTakeTest(String(DB.trainingClasses.find((c) => c.title === 'Lớp Có Giới Hạn Giờ Thi').id)); const n = document.querySelectorAll('#trainingTestAskModal img').length; closeTakeTestAsk(); currentUser = keep; return n; }); assertEqual(x, 0);
      await ask('BL001'); await page.click('#ttAskYes'); assert(await shown('trainingTakeTestModal') && !await shown('trainingTestAskModal')); await page.waitForFunction((id) => DB.trainingRegistrations.find((q) => q.id === id).testStartedAt, regId); await page.evaluate(() => { window.confirm = () => true; ttTakeExit(); });
    });

    await run('mở "Vào Làm Bài Test" của bài test CÓ giới hạn giờ -> hiện đồng hồ tổng, đúng mm:ss ban đầu', async () => {
      await page.evaluate((id) => openTakeTestModal(id), classWithLimitId);
      const wrapHidden = await page.evaluate(() => document.getElementById('ttTakeOverallTimerWrap').classList.contains('hidden'));
      assert(!wrapHidden, 'bài test có timeLimitMinutes=45 phải hiện khối đồng hồ tổng');
      // v33.82: đầu bài ghi đang làm bài với tên ai, mã NV do máy chủ trả về; đổi câu vẫn còn; tên có thẻ HTML không chạy.
      const line = () => page.evaluate(() => document.getElementById('ttTakePerson').innerText), me = await page.evaluate(() => ({ ...currentUser })); let t = await line(); assert(t.includes(`với tên ${me.name}, tài khoản ${me.username}`) && t.includes(me.dept) && t.includes('bấm Thoát'), t);
      if (process.env.SHOT_DIR) { await page.evaluate(() => showTakeTestPerson('BL001')); await page.waitForTimeout(300); await page.locator('#trainingTakeTestModal').screenshot({ path: `${process.env.SHOT_DIR}/1-dau-bai.png` }); await page.setViewportSize({ width: 390, height: 800 }); await page.screenshot({ path: `${process.env.SHOT_DIR}/2-dien-thoai.png` }); await page.setViewportSize({ width: 1280, height: 800 }); }
      t = await page.evaluate(async (id) => { const old = callRecordAction; callRecordAction = async () => ({ item: null, employeeCode: 'BL001' }); openTakeTestModal(id); await new Promise(r => setTimeout(r, 50)); const a = document.getElementById('ttTakePerson').innerText, keep = currentUser; callRecordAction = async () => { throw new Error('mất mạng'); }; openTakeTestModal(id); await new Promise(r => setTimeout(r, 50)); const b = document.getElementById('ttTakePerson').innerText; currentUser = { ...keep, name: '<img src=x onerror="window.__xss=1">' }; showTakeTestPerson('BL001'); const c = [document.querySelectorAll('#ttTakePerson img').length, window.__xss]; currentUser = keep; callRecordAction = old; openTakeTestModal(id); return [a, b, c]; }, classWithLimitId);
      assert(t[0].includes(`mã NV BL001, tài khoản ${me.username}`), t[0]); assert(t[1].includes(`tài khoản ${me.username}`) && !t[1].includes('mã NV'), t[1]);
      assert(await page.evaluate(() => !document.getElementById('ttTakePerson').closest('.sticky')), 'không nằm trong phần đầu dính: màn điện thoại xoay ngang mất chỗ đọc câu hỏi'); assertEqual(await page.evaluate(() => { const keep = currentUser; currentUser = { ...keep, username: 'bl001' }; showTakeTestPerson('BL001'); const x = document.getElementById('ttTakePerson').innerText; currentUser = keep; return x.includes('tài khoản'); }), false, 'mã trùng tên đăng nhập thì không lặp'); assertEqual(t[2][0], 0); assert(!t[2][1]);
      const timerText = await page.evaluate(() => document.getElementById('ttTakeOverallTimer').innerText);
      assertEqual(timerText, '45:00', 'đồng hồ tổng phải khởi động đúng 45:00 (45 phút)');
      const secondsLeft = await page.evaluate(() => ttTakeOverallSecondsLeft);
      assertEqual(secondsLeft, 45 * 60, 'ttTakeOverallSecondsLeft phải khởi tạo đúng 45*60 giây');
      await page.evaluate(() => ttTakeExit());
    });

    await run('hết giờ TỔNG (ttTakeOverallSecondsLeft chạm 0) -> tự động nộp bài, đóng modal, ghi nhận kết quả', async () => {
      await page.evaluate((id) => openTakeTestModal(id), classWithLimitId);
      // Chọn sẵn 1 đáp án (không cần đúng — chỉ cần có bài nộp để xác nhận auto-submit thật sự chạy).
      await page.evaluate(() => {
        const q = ttTakeQuestions[ttTakeIndex];
        ttTakeSelectOption(q.options[0].id, true);
      });
      // Mô phỏng hết giờ TỔNG mà KHÔNG chờ setInterval thật (clearInterval 2 đồng hồ rồi tự gọi lại đúng
      // nhánh xử lý hết giờ mà openTakeTestModal() đã wiring — gọi thẳng ttTakeSubmit() như code thật làm).
      await page.evaluate(() => {
        clearInterval(ttTakeOverallTimerHandle);
        clearInterval(ttTakeTimerHandle);
      });
      await page.evaluate(() => ttTakeSubmit());
      const hidden = await page.evaluate(() => document.getElementById('trainingTakeTestModal').classList.contains('hidden'));
      assert(hidden, 'modal phải tự đóng sau khi auto-submit vì hết giờ tổng');
      const reg = await page.evaluate((id) => DB.trainingRegistrations.find((r) => r.id === id), regId);
      assert(reg.result === 'PASSED' || reg.result === 'FAILED', `phải có kết quả Đạt/Không Đạt sau khi auto-submit, thực tế: ${reg.result}`);
    });

    await run('v33.79 — thông báo nộp bài ghi rõ nhân viên, mã NV, siêu thị, lớp, giờ nộp', async () => {
      const last = await page.evaluate(() => window.__alerts[window.__alerts.length - 1]), who = await page.evaluate(() => ({ name: currentUser.name, user: currentUser.username, dept: currentUser.dept }));
      for (const x of ['Đã nộp bài!', `Nhân viên: ${who.name}`, `Tài khoản: ${who.user}`, `Phòng ban/Siêu thị: ${who.dept}`, 'Lớp học: ', 'Nộp lúc: ', 'Điểm: ', 'Kết quả: ']) assert(last.includes(x), `thiếu "${x}" trong: ${last}`); assert(!last.includes('Mã NV:') && !last.includes('undefined'), last);
      const t = await page.evaluate(() => { const s = { name: 'Mẫu A', username: 'maua', dept: 'Siêu thị Mẫu', className: 'Lớp Mẫu', submittedAt: '10:00 31/12/2026', score: 27, totalPoints: 30, percentage: 90, passed: true }; return [ttTakeSubmittedText(s, 'BL001'), ttTakeSubmittedText(s, 'maua'), ttTakeSubmittedText({ ...s, gradingStatus: 'PENDING_ESSAY_GRADING', score: null }, 'BL001')]; });
      assert(t[0].includes('Mã NV: BL001\nTài khoản: maua') && t[0].includes('27/30 (90%)') && t[0].includes('ĐẠT'), t[0]); assert(t[1].includes('Mã NV: maua') && !t[1].includes('Tài khoản:'), t[1]); assert(t[2].includes('Mã NV: BL001') && t[2].includes('chờ chấm') && !t[2].includes('Điểm:'), t[2]);
    });

    await run('bài test KHÔNG đặt giới hạn giờ -> ẩn hẳn khối đồng hồ tổng (hành vi cũ, không đổi)', async () => {
      // Gán lại bài test "không giới hạn" (testId2) cho lớp đã có + học viên đã đăng ký, mở lại modal làm bài.
      const test2 = await page.evaluate(() => {
        const t = {
          id: Date.now(), title: 'Bài Test Không Giới Hạn (lắp lại)', category: 'Nghiệp vụ', passScore: null, timeLimitMinutes: 0,
          questions: [{ id: 1, text: 'Câu hỏi', type: 'SINGLE', options: [{ id: 1, text: 'A' }, { id: 2, text: 'B' }], correctOptionIds: [1], points: 1, imageUrl: '' }]
        };
        DB.trainingTests.push(t);
        return t;
      });
      await page.evaluate(({ cid, tid }) => { DB.trainingClasses.find((c) => c.id === cid).testId = tid; }, { cid: classWithLimitId, tid: test2.id });
      await page.evaluate((id) => openTakeTestModal(id), classWithLimitId);
      const wrapHidden = await page.evaluate(() => document.getElementById('ttTakeOverallTimerWrap').classList.contains('hidden'));
      assert(wrapHidden, 'bài test không đặt timeLimitMinutes phải ẩn hẳn khối đồng hồ tổng');
      const handle = await page.evaluate(() => ttTakeOverallTimerHandle);
      assertEqual(handle, null, 'không được khởi động interval đồng hồ tổng khi không có giới hạn');
      await page.evaluate(() => ttTakeExit());
    });

    assertEqual(pageErrors.length, 0, `unexpected uncaught page errors: ${pageErrors.map((e) => e.message).join(' | ')}`);
  } finally {
    await teardown({ server, browser });
  }

  summarize('test-training-test-timelimit.js');
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exitCode = 1;
});
