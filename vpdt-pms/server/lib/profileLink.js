// lib/profileLink.js — Hồ sơ nhân sự chưa liên kết tài khoản: khớp chắc chắn thì tự liên kết, còn lại nêu lý do cho Nhân Sự (v33.98).
// Khớp chắc chắn: tên đăng nhập là mã nhân viên (không phân biệt chữ hoa, chữ thường, dấu cách), chỉ một hồ sơ mang mã đó, hai bên không khác họ tên, không khác chức vụ.
const { resolveProfileDisplayName, findAutoLinkableAccount } = require('./employeeProfile');
const STATE_KEY = 'profileLinkState', LIVE = new Set(['ACTIVE', 'ON_LEAVE', 'DRAFT']);
const plain = (s) => String(s || '').replace(/đ/gi, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(), codeKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
const same = (a, b) => !plain(a) || !plain(b) || plain(a) === plain(b);

// → { link: [{ code, username, name }], hold: [{ code, name, dept, username, why }], noAccount: số hồ sơ chưa có tài khoản nào }
function plan({ employeeProfiles, users, hrProcesses }) {
  const profiles = (employeeProfiles || []).filter(Boolean), all = (users || []).filter(u => u?.username), byKey = new Map(all.map(u => [codeKey(u.username), u])), owner = new Map(profiles.filter(p => p.username).map(p => [p.username, p])), link = [], hold = [], seen = new Set(); let noAccount = 0;
  const open = profiles.filter(p => p.employeeCode && LIVE.has(p.status) && p.onboardingQueueStatus !== 'CANCELLED' && (!p.username || !all.some(u => u.username === p.username)));
  for (const p of open) {
    const name = resolveProfileDisplayName(p, all, hrProcesses), u = byKey.get(codeKey(p.employeeCode)), row = (why, username = u?.username || '') => hold.push({ code: p.employeeCode, name, dept: p.dept || '', username, why });
    if (p.username) { row(`Tài khoản ${p.username} đã liên kết không còn tồn tại`, p.username); continue; } if (!u) { noAccount++; continue; } seen.add(u.username);
    if (u.active === false) row(`Tài khoản ${u.username} đang bị khoá`); else if (owner.has(u.username)) row(`Tài khoản ${u.username} đang gắn với hồ sơ ${owner.get(u.username).employeeCode}`);
    else if (!findAutoLinkableAccount(p.employeeCode, all, profiles)) row('Có nhiều hồ sơ hoặc tài khoản cùng mã này, chỉ khác chữ hoa, chữ thường hoặc dấu cách');
    else if (!same(name, u.name)) row(`Họ tên khác nhau: hồ sơ "${name}", tài khoản "${u.name}"`);
    else if (p.positionKey && (!same(p.jobTitle, u.jobTitle) || !same(p.dept, u.dept))) row(`Chức vụ khác nhau: hồ sơ "${[p.jobTitle, p.dept].filter(Boolean).join(', ')}", tài khoản "${[u.jobTitle, u.dept].filter(Boolean).join(', ')}"`);
    else link.push({ code: p.employeeCode, username: u.username, name: name || u.name || '' });
  }
  // Tài khoản không đặt theo mã nhân viên: gợi ý hồ sơ cùng họ tên, chỉ khi đúng một hồ sơ và một tài khoản mang tên đó.
  const count = (l, f) => l.reduce((m, x) => { const k = plain(f(x)); if (k) m.set(k, [...(m.get(k) || []), x]); return m; }, new Map()), freeUsers = count(all.filter(u => u.active !== false && !owner.has(u.username) && u.username !== 'admin' && !seen.has(u.username)), u => u.name), freeProfiles = count(open.filter(p => !p.username && !byKey.has(codeKey(p.employeeCode))), p => resolveProfileDisplayName(p, all, hrProcesses));
  for (const [k, l] of freeUsers) { const p = freeProfiles.get(k); if (l.length !== 1 || p?.length !== 1) continue; noAccount--; hold.push({ code: p[0].employeeCode, name: l[0].name, dept: p[0].dept || l[0].dept || '', username: l[0].username, why: `Cùng họ tên với tài khoản ${l[0].username} nhưng tên đăng nhập không phải mã nhân viên` }); }
  return { link, hold: hold.sort((a, b) => a.code.localeCompare(b.code)), noAccount };
}
async function load() { const { getAppDataValue } = require('./appData'), { getAllForCollection } = require('./recordStore'), [employeeProfiles, users, hrProcesses] = await Promise.all([getAppDataValue('employeeProfiles'), getAppDataValue('users'), getAllForCollection('hrProcesses')]); return { employeeProfiles, users, hrProcesses }; }
// Liên kết các hồ sơ khớp chắc chắn. → { linked: [...], hold, noAccount }
async function run(actor) {
  const { withLockedAppDataValue } = require('./appData'), { getAllForCollection, withLockedRecordForCollection } = require('./recordStore'), { insertSystemLog } = require('./systemLogStore'), { adoptAccounts, pairsFor } = require('./workIdentity'), by = actor?.username || 'system';
  const data = await load(), first = plan(data); if (!first.link.length) return { linked: [], hold: first.hold, noAccount: first.noAccount };
  let done = null, profiles = []; await withLockedAppDataValue('employeeProfiles', (list) => {
    done = plan({ ...data, employeeProfiles: list }); const to = new Map(done.link.map(x => [x.code, x.username])), at = require('./attendance').nowVN(); profiles = []; return (list || []).map(p => { if (!p || p.username || !to.has(p.employeeCode)) return p; const next = { ...p, username: to.get(p.employeeCode), updatedAt: at, updatedBy: by }; profiles.push(next); return next; });
  });
  // Tài khoản còn trống phòng ban, chức danh, email, điện thoại thì lấy từ hồ sơ; đã có thì giữ.
  const of = new Map(profiles.map(p => [p.username, p])), fill = (u, k, v) => (!u[k] && v ? { [k]: v } : {}); if (of.size) await withLockedAppDataValue('users', (list) => (list || []).map(u => { const p = of.get(u.username); return p ? { ...u, ...(p.positionKey ? { ...fill(u, 'jobTitle', p.jobTitle), ...fill(u, 'dept', p.dept), ...fill(u, 'posType', p.posType) } : {}), ...fill(u, 'email', p.workEmail), ...fill(u, 'phone', p.contactPhone) } : u; }));
  const codes = new Map(profiles.map(p => [p.employeeCode, p.username])); for (const c of await getAllForCollection('laborContracts')) if (codes.has(c.employeeCode) && c.employeeUsername !== codes.get(c.employeeCode)) await withLockedRecordForCollection('laborContracts', c.id, (x) => ({ ...x, employeeUsername: codes.get(x.employeeCode) }));
  await adoptAccounts(profiles.flatMap(p => pairsFor(p.username, p.employeeCode)), actor);
  for (const p of profiles) insertSystemLog({ username: by, fullName: actor?.name || 'Hệ thống', ipAddress: '', module: 'HR', actionType: 'AUTO_LINK_ACCOUNT', targetObject: p.employeeCode, description: `Tự liên kết hồ sơ [${p.employeeCode}] với tài khoản "${p.username}"`, status: 'SUCCESS' }).catch(e => console.error('Lỗi ghi nhật ký tự liên kết:', e.message));
  return { linked: done.link, hold: done.hold, noAccount: done.noAccount };
}
module.exports = { STATE_KEY, plan, load, run };
