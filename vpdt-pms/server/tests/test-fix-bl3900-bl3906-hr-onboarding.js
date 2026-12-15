// server/tests/test-fix-bl3900-bl3906-hr-onboarding.js
//
// Test cho scripts/fix-bl3900-bl3906-hr-onboarding.js (12/2026, theo yêu cầu TRỰC TIẾP người dùng —
// "viết cho tôi script để xử lý cái BL3900 và 3906 nhé") — mirror khuôn test-itsupporttickets-code-
// backfill.js: stub '../lib/appData'/'../lib/recordStore' bằng dữ liệu giả trong bộ nhớ, không cần SQL
// Server thật, gọi thẳng module.exports.main() của script với process.argv giả lập --confirm.
//
// Chạy: node server/tests/test-fix-bl3900-bl3906-hr-onboarding.js
'use strict';
const path = require('path');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`PASS: ${name}`); }
  else { fail++; console.log(`FAIL: ${name}${detail !== undefined ? ' -- got: ' + JSON.stringify(detail) : ''}`); }
}

function stubModule(relPath, exportsObj) {
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = { id: full, filename: full, path: path.dirname(full), loaded: true, exports: exportsObj, children: [], paths: [] };
  return exportsObj;
}

function freshState() {
  return {
    hrProcesses: [
      { id: 100, employeeCode: 'BL3900', processType: 'ONBOARDING', status: 'CANCELLED', fullName: 'Mai Thị Trúc Quỳnh' },
      { id: 101, employeeCode: 'BL9001', processType: 'ONBOARDING', status: 'IN_PROGRESS', fullName: 'Đang Thực Hiện' }
    ],
    employeeProfiles: [
      { employeeCode: 'BL3906', status: 'DRAFT', processId: null, username: null },
      { employeeCode: 'BL9001', status: 'DRAFT', processId: 101, username: null }
    ]
  };
}

function setup(state) {
  stubModule('lib/appData', {
    getAppDataValue: async (key) => (key in state ? state[key] : null),
    withLockedAppDataValue: async (key, fn) => { state[key] = await fn(state[key]); return state[key]; }
  });
  stubModule('lib/recordStore', {
    getAllForCollection: async (collection) => (collection === 'hrProcesses' ? state.hrProcesses.slice() : []),
    withLockedRecordForCollection: async (collection, id, mutatorFn) => {
      const idx = state[collection].findIndex(it => it.id === id);
      if (idx === -1) throw new Error('not found');
      state[collection][idx] = mutatorFn(state[collection][idx]);
      return state[collection][idx];
    }
  });
}

function loadScript() {
  const scriptPath = require.resolve('../scripts/fix-bl3900-bl3906-hr-onboarding');
  delete require.cache[scriptPath];
  return require(scriptPath);
}

async function withArgv(args, fn) {
  const orig = process.argv;
  process.argv = ['node', 'script', ...args];
  try { await fn(); } finally { process.argv = orig; }
}

async function main() {
  // (1) DRY-RUN: không ghi gì dù đủ điều kiện cho cả 2 mã.
  {
    const state = freshState();
    setup(state);
    const script = loadScript();
    await withArgv([], () => script.main());
    check('DRY-RUN: KHÔNG set employeeCodeReleased cho BL3900', state.hrProcesses.find(p => p.employeeCode === 'BL3900').employeeCodeReleased !== true);
    check('DRY-RUN: KHÔNG xoá BL3906', state.employeeProfiles.some(p => p.employeeCode === 'BL3906'));
  }

  // (2) --confirm: BL3900 đủ điều kiện (CANCELLED + không còn ai giữ mã) -> set cờ. BL3906 đủ điều kiện
  // (DRAFT + processId null + không username) -> xoá.
  {
    const state = freshState();
    setup(state);
    const script = loadScript();
    await withArgv(['--confirm'], () => script.main());
    check('CONFIRM: đã set employeeCodeReleased=true cho BL3900', state.hrProcesses.find(p => p.employeeCode === 'BL3900').employeeCodeReleased === true);
    check('CONFIRM: đã xoá BL3906 khỏi employeeProfiles', !state.employeeProfiles.some(p => p.employeeCode === 'BL3906'));
    check('CONFIRM: KHÔNG đụng tới bản ghi khác (BL9001 hrProcesses vẫn nguyên)', state.hrProcesses.find(p => p.employeeCode === 'BL9001').employeeCodeReleased === undefined);
    check('CONFIRM: KHÔNG đụng tới hồ sơ khác (BL9001 employeeProfiles vẫn còn)', state.employeeProfiles.some(p => p.employeeCode === 'BL9001'));

    // (3) Idempotent — chạy lại --confirm lần 2 không lỗi, không đổi gì thêm.
    await withArgv(['--confirm'], () => script.main());
    check('IDEMPOTENT: chạy lại --confirm lần 2 không lỗi, BL3900 vẫn giữ cờ true', state.hrProcesses.find(p => p.employeeCode === 'BL3900').employeeCodeReleased === true);
    check('IDEMPOTENT: BL3906 vẫn không còn tồn tại (không lỗi khi không tìm thấy)', !state.employeeProfiles.some(p => p.employeeCode === 'BL3906'));
  }

  // (4) An toàn: BL3900 vẫn CANCELLED nhưng mã ĐÃ bị người khác lấy lại (employeeProfiles có BL3900) ->
  // KHÔNG được set cờ dù --confirm.
  {
    const state = freshState();
    state.employeeProfiles.push({ employeeCode: 'BL3900', status: 'DRAFT', processId: null, username: null });
    setup(state);
    const script = loadScript();
    await withArgv(['--confirm'], () => script.main());
    check('AN TOÀN: BL3900 đã có người giữ lại -> KHÔNG set cờ dù --confirm', state.hrProcesses.find(p => p.employeeCode === 'BL3900').employeeCodeReleased !== true);
  }

  // (5) An toàn: quy trình BL3900 KHÔNG ở trạng thái CANCELLED (VD IN_PROGRESS) -> không set cờ.
  {
    const state = freshState();
    state.hrProcesses.find(p => p.employeeCode === 'BL3900').status = 'IN_PROGRESS';
    setup(state);
    const script = loadScript();
    await withArgv(['--confirm'], () => script.main());
    check('AN TOÀN: BL3900 không CANCELLED -> KHÔNG set cờ dù --confirm', state.hrProcesses.find(p => p.employeeCode === 'BL3900').employeeCodeReleased !== true);
  }

  // (6) An toàn: BL3906 vẫn gắn processId (không mồ côi thật) -> KHÔNG xoá dù --confirm.
  {
    const state = freshState();
    state.employeeProfiles.find(p => p.employeeCode === 'BL3906').processId = 999;
    setup(state);
    const script = loadScript();
    await withArgv(['--confirm'], () => script.main());
    check('AN TOÀN: BL3906 còn gắn processId -> KHÔNG xoá dù --confirm', state.employeeProfiles.some(p => p.employeeCode === 'BL3906'));
  }

  // (7) An toàn: BL3906 đã liên kết tài khoản (username) -> KHÔNG xoá dù --confirm.
  {
    const state = freshState();
    state.employeeProfiles.find(p => p.employeeCode === 'BL3906').username = 'bl3906user';
    setup(state);
    const script = loadScript();
    await withArgv(['--confirm'], () => script.main());
    check('AN TOÀN: BL3906 đã liên kết tài khoản -> KHÔNG xoá dù --confirm', state.employeeProfiles.some(p => p.employeeCode === 'BL3906'));
  }

  // (8) Không tìm thấy bản ghi nào -> không lỗi, không crash.
  {
    const state = { hrProcesses: [], employeeProfiles: [] };
    setup(state);
    const script = loadScript();
    let threw = false;
    try { await withArgv(['--confirm'], () => script.main()); } catch (e) { threw = true; }
    check('KHÔNG tìm thấy BL3900/BL3906 -> không crash', !threw);
  }

  console.log(`\n==== ${pass}/${pass + fail} scenario(s) passed${fail ? ', ' + fail + ' FAILED' : ''} ====`);
  if (fail) process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
