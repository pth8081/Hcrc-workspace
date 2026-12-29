// tests/test-recruit-referral-consent.js — v33.52: giới thiệu ứng viên phải đồng ý văn bản đang áp dụng; CV ứng viên chỉ Tuyển dụng mở được.
'use strict';
process.env.EMAIL_ENCRYPTION_KEY ||= 'a'.repeat(64);
const { createRunner, assertEqual } = require('./testHarness'), path = require('path'), run = createRunner();
const stub = (rel, exports) => { const f = require.resolve(path.join(__dirname, '..', rel)); require.cache[f] = { id: f, filename: f, loaded: true, exports, children: [], paths: [] }; };
stub('db', { getPool: async () => { throw new Error('không có CSDL'); }, sql: {} });
(async () => {
  const { validateAndPrepareCreate } = require('../lib/createValidation'), user = { username: 'nv', name: 'NV', dept: 'A', perms: {}, active: true }, appData = (p) => ({ users: [user], depts: ['A'], recruitmentJobs: [{ id: 1, title: 'Thu ngân', status: 'OPEN' }], recruitPolicy: p });
  const base = () => ({ jobId: 1, candidateName: 'Đỗ Mẫu', candidatePhone: '0900000001', cvFileUrl: '/uploads/a.pdf' }), make = (x, p) => { try { return validateAndPrepareCreate('recruitmentReferrals', { ...base(), ...x }, user, [], appData(p), []); } catch (e) { return e.status || String(e); } };
  await run.run('Chưa có văn bản: giới thiệu như cũ; có văn bản: thiếu đồng ý 400, sai số 409, đúng thì qua và không lưu phần thừa', async () => {
    assertEqual(make({}, null).candidateName, 'Đỗ Mẫu'); assertEqual(make({}, { no: 2 }), 400); assertEqual(make({ consent: { agree: 'x', policyNo: 2 } }, { no: 2 }), 400); assertEqual(make({ consent: { agree: true, policyNo: 1 } }, { no: 2 }), 409); const r = make({ consent: { agree: true, policyNo: 2 }, consentCode: 'GIẢ', referralCode: 'GIẢ' }, { no: 2 }); assertEqual([r.status, r.consent, r.consentCode, r.referralCode].join(), 'NEW,,,', JSON.stringify(r));
    const body = { ...base(), consent: { agree: true, policyNo: 2 } }, d = { ...appData({ no: 2 }), recruitConsent: body.consent }; for (let i = 0; i < 2; i++) validateAndPrepareCreate('recruitmentReferrals', body, user, [], d, []); // máy chủ phải dựng lại hồ sơ khi trùng mã
  });
  await run.run('CV gửi qua form: chỉ Tuyển dụng mở được, kể cả khi hồ sơ đã xoá', async () => {
    const { authorizeFileAccess } = require('../lib/fileAuthz'), u = '/uploads/rcv-1-ab.pdf'; assertEqual(await authorizeFileAccess(user, u, 'view'), false); assertEqual(await authorizeFileAccess({ ...user, perms: { internalRecruitmentCreate: true } }, u, 'view'), true); assertEqual(await authorizeFileAccess({ ...user, perms: { internalRecruitmentCreate: true, moduleAccess: { internalRecruitmentManage: false } } }, u, 'view'), false); assertEqual(await authorizeFileAccess(user, '/uploads/RCV-1-ab.pdf', 'download'), false);
  });
  await run.run('Đổi trạng thái giới thiệu: nhận đủ 8 trạng thái', async () => { const { setRecruitmentReferralStatus: f } = require('../lib/recordActions'), hr = { username: 'hr', perms: { internalRecruitmentCreate: true } }; for (const s of Object.keys(require('../lib/recruit').STATUS)) assertEqual(f({ status: s }, hr, { referrerUsername: 'x' }).status, s); });
  run.summary();
})();
