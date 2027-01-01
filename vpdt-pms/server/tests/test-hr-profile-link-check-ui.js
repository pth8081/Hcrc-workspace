// server/tests/test-hr-profile-link-check-ui.js — v33.98: Hồ Sơ Chưa Liên Kết, Mã bộ phận viết tắt, ô Họ và Tên, chức danh trùng khác chữ hoa.
'use strict';

const http = require('http');
const express = require('express');
const assert = require('assert');
const { startHarness } = require('./_harness-contract');

function stubModule(relPath, exportsObj) {
  const path = require('path');
  const full = require.resolve(path.join(__dirname, '..', relPath));
  require.cache[full] = {
    id: full, filename: full, path: path.dirname(full),
    loaded: true, exports: exportsObj, children: [], paths: []
  };
  return exportsObj;
}

async function startEmployeeProfileServer(seedUsers, seedProfiles, seedContracts, catalogs) {
  const APP_DATA = Object.assign({
    users: seedUsers, employeeProfiles: seedProfiles, hrProcesses: [],
    legalEntities: [], specialLaborStatuses: [], currentWorkStatusDetails: [], nationalIdIssuePlaces: []
  }, catalogs || {});

  stubModule('lib/appData', {
    getAppDataValue: async (key) => (key in APP_DATA ? APP_DATA[key] : null),
    getAllAppData: async () => APP_DATA, setAppDataValueIfMissing: async (k, v) => { if (k in APP_DATA) return false; APP_DATA[k] = v; return true; },
    withLockedAppDataValue: async (key, fn) => { APP_DATA[key] = await fn(APP_DATA[key]); return APP_DATA[key]; }
  });
  stubModule('lib/auth', {
    requireAuth: (req, res, next) => {
      const username = req.headers['x-demo-user'];
      const fresh = (APP_DATA.users || []).find(u => u.username === username);
      if (!fresh) return res.status(401).json({ error: 'Chưa đăng nhập' });
      req.user = { username: fresh.username, name: fresh.name };
      req.freshUser = fresh;
      req.allUsers = APP_DATA.users;
      next();
    },
    blockIfMustChangePassword: (req, res, next) => next()
  });
  // GET .../history (routes/employeeProfile.js) đọc laborContracts qua lib/recordStore::getAllForCollection()
  // (collection đã migrate sang SQL Records), KHÔNG qua lib/appData — stub riêng để test không cần SQL Server.
  stubModule('lib/recordStore', {
    getAllForCollection: async (collection) => (collection === 'laborContracts' ? (seedContracts || []) : []),
    withLockedRecordForCollection: async (collection, id, fn) => fn(null), withLockedCollection: async () => {}
  });

  const employeeProfileRoutes = require('../routes/employeeProfile');

  const app = express();
  app.use(express.json());
  app.use('/api/hr-profile', employeeProfileRoutes);
  const server = http.createServer(app);
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  return { server, port, APP_DATA };
}

const OUT = process.env.SHOT_DIR;
async function main() {
  const h = await startHarness(); const { page, loginAs, stop } = h; let ep, failed = 0, n = 0;
  const check = (label, ok, extra) => { n++; if (ok) console.log(`PASS: ${label}`); else { failed++; console.log(`FAIL: ${label} ${extra === undefined ? '' : JSON.stringify(extra)}`); } };
  const errors = []; page.on('pageerror', e => errors.push(String(e))); const alerts = []; page.on('dialog', d => { alerts.push(d.message()); d.accept().catch(() => {}); });
  const shot = async (name) => { if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` }); };
  const HR = { username: 'hr1', name: 'Nhân Sự Một', dept: 'Phòng Nhân Sự', perms: { hrProfileManage: true, hrContractManage: true }, active: true };
  const U = (username, name, dept, jobTitle) => ({ username, name, dept, jobTitle, perms: {}, active: true });
  const users = [HR, U('bl901', 'Nhân viên mẫu A', 'Phòng Công nghệ thông tin', 'Nhân viên'), U('bl902', 'Nhân viên mẫu B', 'Siêu thị Mẫu 1', 'Nhân viên bán hàng'), U('BL904', 'BL904', 'Siêu thị Mẫu 1', 'Nhân viên bán hàng'), U('BL 902', 'Nhân viên mẫu C', 'Siêu thị Mẫu 1', 'Nhân viên bán hàng')];
  try {
    const lib = require('../lib/employeeProfile'), P = (code, o) => Object.assign(lib.defaultProfile(code), { status: 'ACTIVE' }, o);
    const profiles = [P('BL901', { dept: 'Phòng Công nghệ thông tin' }), P('BL902', { dept: 'Siêu thị Mẫu 1' }), P('BL904', { username: 'BL904', dept: 'Siêu thị Mẫu 1' }), P('BL903', { fullName: 'Nhân viên mẫu D', dept: 'Siêu thị Mẫu 1' })];
    const depts = ['Phòng Nhân Sự', 'Phòng Công nghệ thông tin'], deptAbbrs = { 'Phòng Công nghệ thông tin': 'CNTT' };
    ep = await startEmployeeProfileServer(users, profiles, [], { depts, stores: ['Siêu thị Mẫu 1'], deptAbbrs, storeExternalCodes: { 'Siêu thị Mẫu 1': '001' }, jobTitles: ['Nhân viên'], storeJobTitles: ['Nhân viên bán hàng'], legalEntities: [] });
    for (const u of users) { const i = h.state.users.findIndex(x => x.username === u.username); if (i >= 0) h.state.users[i] = u; else h.state.users.push(u); }
    await page.evaluate(([us, d, a]) => { for (const u of us) { const i = DB.users.findIndex(x => x.username === u.username); if (i >= 0) DB.users[i] = u; else DB.users.push(u); } DB.depts = d; DB.deptAbbrs = a; DB.stores = ['Siêu thị Mẫu 1']; }, [users, depts, deptAbbrs]);
    await page.exposeFunction('__hrProfileFetch', async (method, url, body, username) => { const r = await fetch(`http://127.0.0.1:${ep.port}${url}`, { method, headers: Object.assign({ 'x-demo-user': username || '' }, body !== null ? { 'Content-Type': 'application/json' } : {}), body: body === null ? undefined : body }); return { status: r.status, body: await r.json().catch(() => null) }; });
    await page.evaluate(() => { const old = window.fetch; window.fetch = async (url, opts) => { if (typeof url !== 'string' || !url.startsWith('/api/hr-profile')) return old(url, opts); const r = await window.__hrProfileFetch(opts?.method || 'GET', url, typeof opts?.body === 'string' ? opts.body : null, currentUser?.username || null); return { ok: r.status < 300, status: r.status, json: async () => r.body }; }; });
    await loginAs('hr1');
    if (OUT) await page.setViewportSize({ width: 1440, height: 860 });
    await page.evaluate(() => { switchTab('hrProfile'); setHrProfileView('MANAGE'); });
    await page.waitForSelector('#hrpfManageListWrap:not(.hidden)', { timeout: 8000 });

    await page.evaluate(() => openHrpfDetailModal('BL901', false)); await page.waitForSelector('#hrpfDetailModal:not(.hidden)'); await page.waitForTimeout(300);
    const form = await page.evaluate(() => document.getElementById('hrpfDetailBody').innerText + [...document.querySelectorAll('#hrpfDetailBody input')].map(i => i.value).join('|'));
    check('Mã bộ phận là viết tắt CNTT, không còn PHxxxx', form.includes('CNTT') && !/PH\d{4}/.test(form));
    check('Có dòng chỉ chỗ sửa các ô chỉ xem, nói rõ hồ sơ chưa liên kết', form.includes('Các ô chỉ xem ở trên sửa ở đâu') && form.includes('chưa liên kết tài khoản nên đang trống'));
    await shot('1-ho-so-chua-lien-ket'); await page.evaluate(() => document.getElementById('hrpfDetailModal').classList.add('hidden'));

    await page.click('#hrpfLinkCheckBtn'); await page.waitForFunction(() => !document.getElementById('hrpfLinkBody').innerText.includes('Đang kiểm tra'));
    let t = await page.evaluate(() => document.getElementById('hrpfLinkBody').innerText);
    check('Bảng kiểm: BL901 khớp, BL902 giữ lại vì hai tài khoản trùng mã', t.includes('BL901') && t.includes('Khớp, sẽ tự liên kết') && t.includes('BL902'), t);
    check('Tài khoản họ tên chỉ là mã được liệt kê để nhập họ tên', /BL904[\s\S]*chưa có họ tên/.test(t), t);
    await shot('2-ho-so-chua-lien-ket-danh-sach');
    await page.click('#hrpfLinkRun'); await page.waitForFunction(() => document.getElementById('hrpfLinkBody').innerText.includes('Đã liên kết'), null, { timeout: 8000 });
    const by = (c) => ep.APP_DATA.employeeProfiles.find(p => p.employeeCode === c);
    check('Liên kết đúng BL901, không đụng BL902', by('BL901').username === 'bl901' && !by('BL902').username, [by('BL901').username, by('BL902').username]);
    await shot('3-da-lien-ket');
    await page.click('#hrpfLinkModal [data-op="closeHrpfLinkCheck"]'); check('Đóng được hộp', await page.evaluate(() => document.getElementById('hrpfLinkModal').classList.contains('hidden')));

    const names = await page.evaluate(async () => { await loadHrProfileManageList(); return document.getElementById('hrpfManageListWrap').innerText; });
    check('Hồ sơ chưa có tài khoản vẫn hiện Họ và Tên đã nhập', names.includes('Nhân viên mẫu D'), names.slice(0, 400));
    await page.evaluate(() => openHrpfDetailModal('BL903', false)); await page.waitForTimeout(300); await page.waitForSelector('#hrpfF_fullName');
    await page.fill('#hrpfF_fullName', 'Nhân viên mẫu D sửa'); await page.click('[data-op="saveHrpfManageProfile"]'); await page.waitForTimeout(400);
    check('Sửa Họ và Tên lưu được', by('BL903').fullName === 'Nhân viên mẫu D sửa', by('BL903').fullName); await shot('4-o-ho-ten');

    alerts.length = 0; const dup = await page.evaluate(() => { DB.jobTitles = ['Nhân viên bán hàng']; const said = [], old = window.alert; window.alert = (m) => said.push(String(m)); const r = [catalogNameTaken('nhân  viên Bán Hàng', DB.jobTitles, 'Chức danh'), spellName('  Nhân   viên  kho '), said.join()]; window.alert = old; return r; });
    check('Thêm chức danh chỉ khác chữ hoa, dấu cách thì bị báo trùng', dup[0] && dup[1] === 'Nhân viên kho' && /bán hàng/i.test(dup[2]), dup);
    // Người đã nghỉ việc, tài khoản chỉ có mã (BL3855): sửa được họ tên ngay trong hồ sơ, tài khoản đổi theo
    by('BL904').status = 'INACTIVE'; await page.evaluate(() => openHrpfDetailModal('BL904', false)); await page.waitForTimeout(400); const hasBox = await page.evaluate(() => !!document.getElementById('hrpfF_fullName')); check('Hồ sơ đã nghỉ việc, tài khoản chỉ có mã: có ô Họ và Tên để sửa', hasBox);
    if (hasBox) { await page.fill('#hrpfF_fullName', 'Trần Mẫu E'); await page.evaluate(() => document.getElementById('hrpfF_fullName').scrollIntoView({ block: 'center' })); await shot('6-sua-ho-ten-nguoi-nghi-viec'); await page.click('[data-op="saveHrpfManageProfile"]'); await page.waitForTimeout(500); } const acc = ep.APP_DATA.users.find(u => u.username === 'BL904'); check('Lưu xong tài khoản nhận họ tên', acc.name === 'Trần Mẫu E', acc.name);
    await page.evaluate(() => { DB.users.find(u => u.username === 'BL904').name = 'BL904'; document.getElementById('hrpfDetailModal').classList.add('hidden'); });
    // Danh sách Offboarding: quy trình lập khi tài khoản chỉ có mã
    await page.evaluate(() => { switchTab('hrLifecycle'); }); await page.waitForFunction(() => typeof hrpLeaverLabel === 'function', null, { timeout: 8000 });
    const labels = await page.evaluate(() => { const p = { processType: 'OFFBOARDING', status: 'IN_PROGRESS', fullName: 'BL904', employeeUsername: 'BL904' }, a = hrpLeaverLabel(p); DB.users.find(u => u.username === 'BL904').name = 'Trần Mẫu E'; return [a, hrpLeaverLabel(p), hrpLeaverLabel({ fullName: 'Tên Cũ', employeeUsername: 'bl1' })].join('|'); });
    check('Offboarding: không hiện "BL904 (BL904)"; sửa họ tên tài khoản là danh sách hiện theo', labels === 'BL904 (chưa có họ tên)|Trần Mẫu E (BL904)|Tên Cũ (bl1)', labels);
    // Cơ Cấu Tổ Chức: ô Mã Bộ Phận
    await page.evaluate(() => { currentUser.perms.orgChartManage = true; switchTab('orgChart'); }); await page.waitForFunction(() => typeof openOrgChartEditNodeModal === 'function' && document.getElementById('orgChartTreeContainer'), null, { timeout: 8000 }); await page.waitForTimeout(500);
    const oc = await page.evaluate(() => {
      const D = (nodeId, nodeName, o = {}) => ({ nodeId, parentNodeId: 1, nodeType: 'DEPARTMENT', nodeName, departmentRef: null, displayOrder: nodeId, ...o }); _ocCurrentVersion = { id: 7, status: 'DRAFT', versionName: 'Nháp', nodes: [{ nodeId: 1, parentNodeId: null, nodeType: 'COMPANY', nodeName: 'Công Ty' }, D(2, 'Phòng Công nghệ thông tin', { deptCode: 'CNTT' }), D(3, 'Phòng Kế toán'), D(4, 'Siêu thị Mẫu 1')] }; _ocDeptCodes = { 2: { code: 'CNTT', auto: false }, 3: { code: 'KT', auto: true }, 4: { code: '001', auto: true } };
      renderOrgChartTree(); const tree = document.getElementById('orgChartTreeContainer').innerText; openOrgChartEditNodeModal(3); return { tree, holder: document.getElementById('orgChartNodeDeptCodeInput').placeholder };
    });
    check('Cây hiện mã bộ phận, ghi rõ mã tự đặt; ô nhập gợi ý mã đang tự đặt', oc.tree.includes('CNTT') && oc.tree.includes('KT (tự đặt)') && oc.holder === 'Đang tự đặt: KT', oc); await shot('5-co-cau-to-chuc-ma-bo-phan');
    const sentBody = await page.evaluate(async () => { const old = orgChartApiCall; let got = null; orgChartApiCall = async (m, u, b) => { if (m === 'PATCH') { got = b; throw new Error('dừng ở đây'); } return old(m, u, b); }; const al = window.alert; window.alert = () => {}; document.getElementById('orgChartNodeDeptCodeInput').value = 'ktoan'; await saveOrgChartNodeClick(); orgChartApiCall = old; window.alert = al; return got; });
    check('Lưu gửi mã viết hoa', sentBody?.deptCode === 'KTOAN', sentBody);
    check('Không có lỗi JS', !errors.length, errors);
  } finally { if (ep) ep.server.close(); await stop(); }
  console.log(failed ? `\n${failed} FAILED` : `\nAll ${n} passed`); process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error('FAIL:', e); process.exit(1); });
