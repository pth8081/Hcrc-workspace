// lib/profileLink.js — Hồ sơ nhân sự chưa liên kết tài khoản: khớp chắc chắn thì tự liên kết, còn lại nêu lý do cho Nhân Sự (v33.98).
// Khớp chắc chắn: tên đăng nhập là mã nhân viên (không phân biệt chữ hoa, chữ thường, dấu cách), chỉ một hồ sơ mang mã đó, hai bên không khác họ tên, không khác chức vụ.
const { resolveProfileDisplayName, personName, assertOwnLinkKeepsPosition } = require('./employeeProfile');
const STATE_KEY = 'profileLinkState', LIVE = new Set(['ACTIVE', 'ON_LEAVE', 'DRAFT']);
const plain = (s) => String(s || '').replace(/đ/gi, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(), codeKey = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
const same = (a, b) => !plain(a) || !plain(b) || plain(a) === plain(b);

// Tài khoản mang mã này: trùng y từng chữ thì lấy luôn, không thì phải là tài khoản duy nhất.
const grouped = (list, f) => list.reduce((m, x) => { const k = codeKey(f(x)); if (k) m.set(k, [...(m.get(k) || []), x]); return m; }, new Map());
// actor: người đang bấm; hồ sơ của chính người đó mà khác chức vụ tài khoản thì người khác phải làm.
// → { link: [{ code, username, name }], hold: [{ code, name, dept, username, why }], noAccount: số hồ sơ chưa có tài khoản nào }
function plan({ employeeProfiles, users, hrProcesses }, actor) {
  const profiles = (employeeProfiles || []).filter(Boolean), all = (users || []).filter(u => u?.username), byKey = grouped(all, u => u.username), sameCode = grouped(profiles, p => p.employeeCode), known = new Set(all.map(u => u.username)), owner = new Map(profiles.filter(p => p.username).map(p => [p.username, p])), link = [], hold = [], seen = new Set(); let noAccount = 0;
  const open = profiles.filter(p => p.employeeCode && LIVE.has(p.status || 'ACTIVE') && p.onboardingQueueStatus !== 'CANCELLED' && (!p.username || !known.has(p.username)));
  for (const p of open) {
    const name = resolveProfileDisplayName(p, all, hrProcesses), hits = byKey.get(codeKey(p.employeeCode)) || [], live = hits.filter(x => x.active !== false), sure = live.find(x => x.username === String(p.employeeCode).trim()) || (live.length === 1 ? live[0] : null), u = sure || live[0] || hits[0], own = () => { try { assertOwnLinkKeepsPosition(p, u, actor); return ''; } catch (e) { return e.message; } }, row = (why, username = u?.username || '') => hold.push({ code: p.employeeCode, name, dept: p.dept || '', username, why });
    if (p.username) { row(`Tài khoản ${p.username} đã liên kết không còn tồn tại`, p.username); continue; } if (!u) { noAccount++; continue; } seen.add(u.username);
    if (u.active === false) row(`Tài khoản ${u.username} đang bị khoá`); else if (owner.has(u.username)) row(`Tài khoản ${u.username} đang gắn với hồ sơ ${owner.get(u.username).employeeCode}`);
    else if (!sure || sameCode.get(codeKey(p.employeeCode)).length > 1) row('Có nhiều hồ sơ hoặc tài khoản cùng mã này, chỉ khác chữ hoa, chữ thường hoặc dấu cách');
    else if (!same(personName(name, p.employeeCode, u.username), personName(u.name, p.employeeCode, u.username))) row(`Họ tên khác nhau: hồ sơ "${name}", tài khoản "${u.name}"`);
    else if (p.positionKey && (!same(p.jobTitle, u.jobTitle) || !same(p.dept, u.dept))) row(`Chức vụ khác nhau: hồ sơ "${[p.jobTitle, p.dept].filter(Boolean).join(', ')}", tài khoản "${[u.jobTitle, u.dept].filter(Boolean).join(', ')}"`);
    else if (p.positionKey && !u.jobTitle !== !u.dept) row(`Tài khoản ${u.username} mới có một phần chức vụ: ${u.jobTitle || u.dept}`);
    else if (actor && u.username === actor && own()) row(own());
    else link.push({ code: p.employeeCode, username: u.username, name: name || u.name || '' });
  }
  // Tài khoản không đặt theo mã nhân viên: gợi ý hồ sơ cùng họ tên, chỉ khi đúng một hồ sơ và một tài khoản mang tên đó.
  const count = (l, f) => l.reduce((m, x) => { const k = plain(f(x)); if (k) m.set(k, [...(m.get(k) || []), x]); return m; }, new Map()), freeUsers = count(all.filter(u => u.active !== false && !owner.has(u.username) && u.username !== 'admin' && !seen.has(u.username)), u => u.name), freeProfiles = count(open.filter(p => !p.username && !byKey.has(codeKey(p.employeeCode))), p => resolveProfileDisplayName(p, all, hrProcesses));
  for (const [k, l] of freeUsers) { const p = freeProfiles.get(k); if (l.length !== 1 || p?.length !== 1) continue; noAccount--; hold.push({ code: p[0].employeeCode, name: l[0].name, dept: p[0].dept || l[0].dept || '', username: l[0].username, why: `Cùng họ tên với tài khoản ${l[0].username} nhưng tên đăng nhập không phải mã nhân viên` }); }
  return { link, hold: hold.sort((a, b) => a.code.localeCompare(b.code)), noAccount };
}
// Tài khoản để trống họ tên hoặc họ tên chỉ là mã. → { fix: Map(tên đăng nhập → họ tên lấy được), ask: [dòng cần Nhân Sự nhập] }
// Chỉ lấy tên ở hồ sơ của người đang giữ tài khoản: hồ sơ đang làm; hồ sơ đã nghỉ chỉ dùng khi tài khoản đã khoá, đang làm thủ tục nghỉ, hoặc Nhân Sự vừa nhập họ tên ở chính hồ sơ đó (savedCode).
const isLive = (p) => LIVE.has(p.status || 'ACTIVE'), leftCode = (h) => h.employeeCode || require('./hrMovement').leaverCode(h);
function holderOf(u, list, hrProcesses, savedCode) {
  const live = list.filter(isLive), pool = live.length ? live : list; if (pool.length !== 1) return { many: pool.length > 1 }; const p = pool[0];
  const leaving = (hrProcesses || []).some(h => h?.processType === 'OFFBOARDING' && h.status === 'IN_PROGRESS' && h.employeeUsername === u.username && (!leftCode(h) || leftCode(h) === p.employeeCode));
  return live.length || u.active === false || leaving || p.employeeCode === savedCode ? { p, leaving } : {};
}
function nameGaps({ employeeProfiles, users, hrProcesses }, savedCode) {
  const mine = new Map(), fix = new Map(), ask = []; for (const p of employeeProfiles || []) if (p?.username) mine.set(p.username, [...(mine.get(p.username) || []), p]);
  for (const u of users || []) {
    const list = mine.get(u?.username); if (!list || personName(u.name, u.username, ...list.map(p => p.employeeCode))) continue; const { p, leaving, many } = holderOf(u, list, hrProcesses, savedCode), line = (x, why) => ask.push({ code: x.employeeCode, name: '', dept: x.dept || u.dept || '', username: u.username, why });
    if (many) { line(list.find(isLive) || list[0], `Tài khoản chưa có họ tên và đang gắn với ${list.length} hồ sơ: ${list.map(x => x.employeeCode).join(', ')}`); continue; } if (!p) continue;
    const name = personName(resolveProfileDisplayName(p, users, hrProcesses), p.employeeCode, p.username); if (name) fix.set(u.username, name); else if (leaving || u.active !== false) line(p, 'Tài khoản chưa có họ tên. Mở hồ sơ, nhập ô Họ và Tên');
  }
  return { fix, ask };
}
// Điền họ tên lấy được vào tài khoản, rồi vào quy trình Offboarding của đúng người đó đã lập khi tài khoản chưa có họ tên. → số tài khoản đã điền
async function fillNames(savedCode) {
  const { withLockedAppDataValue } = require('./appData'), { renameFieldValueInCollection } = require('./recordStore'), data = await load(), { fix } = nameGaps(data, savedCode), blank = (u) => !personName(u.name, u.username);
  let n = 0; if (fix.size) await withLockedAppDataValue('users', (list) => { n = 0; return (list || []).map(u => (fix.has(u.username) && blank(u) ? (n++, { ...u, name: fix.get(u.username) }) : u)); });
  const users = (data.users || []).map(u => (fix.has(u.username) ? { ...u, name: fix.get(u.username) } : u)), byCode = new Map((data.employeeProfiles || []).filter(Boolean).map(p => [p.employeeCode, p])), mine = new Map(); for (const p of byCode.values()) if (p.username) mine.set(p.username, [...(mine.get(p.username) || []), p]);
  // Quy trình có mã nhân viên thì lấy tên ở đúng hồ sơ mã đó. Quy trình cũ không ghi mã: chỉ khi đang làm, hoặc tài khoản chỉ gắn một hồ sơ và người đó đã nghỉ.
  const nameFor = (h) => { if (h?.processType !== 'OFFBOARDING' || personName(h.fullName, h.employeeUsername, leftCode(h))) return ''; const own = mine.get(h.employeeUsername) || [], p = leftCode(h) ? byCode.get(leftCode(h)) : own.length === 1 && (h.status === 'IN_PROGRESS' || !isLive(own[0])) ? own[0] : null; const shared = p?.username && !isLive(p) && (mine.get(p.username) || []).length > 1; /* tài khoản đã sang người khác: không lấy tên của tài khoản */ return p ? personName(resolveProfileDisplayName(shared ? { ...p, username: null } : p, users, data.hrProcesses), p.employeeCode, p.username) : ''; };
  const names = new Map((data.hrProcesses || []).map(h => [h?.id, nameFor(h)]).filter(x => x[1])); if (names.size) await renameFieldValueInCollection('hrProcesses', (h) => (names.has(h.id) && nameFor(h) ? { ...h, fullName: names.get(h.id) } : h));
  return n;
}
// Danh sách cho màn hình: như plan, thêm người chưa có họ tên.
const review = (data, actor) => { const p = plan(data, actor); return { ...p, hold: [...p.hold, ...nameGaps(data).ask] }; };
async function load() { const { getAppDataValue } = require('./appData'), { getAllForCollection } = require('./recordStore'), [employeeProfiles, users, hrProcesses] = await Promise.all([getAppDataValue('employeeProfiles'), getAppDataValue('users'), getAllForCollection('hrProcesses')]); return { employeeProfiles, users, hrProcesses }; }
// Liên kết các hồ sơ khớp chắc chắn. → { linked: [...], hold, noAccount }
async function run(actor) {
  const { withLockedAppDataValue } = require('./appData'), { getAllForCollection, withLockedRecordForCollection } = require('./recordStore'), { insertSystemLog } = require('./systemLogStore'), { adoptAccounts, pairsFor } = require('./workIdentity'), by = actor?.username || 'system';
  const data = await load(), finish = async (linked) => { let named = 0; try { named = await fillNames(); } catch (err) { console.error('⛔ Điền họ tên cho tài khoản:', err.message); } const r = review(await load(), actor?.username); return { linked, named, hold: r.hold, noAccount: r.noAccount }; };
  if (!plan(data, actor?.username).link.length) return finish([]);
  let done = null, profiles = []; await withLockedAppDataValue('employeeProfiles', (list) => {
    done = plan({ ...data, employeeProfiles: list }, actor?.username); const to = new Map(done.link.map(x => [x.code, x.username])), at = require('./attendance').nowVN(); profiles = []; return (list || []).map(p => { if (!p || p.username || !to.has(p.employeeCode)) return p; const next = { ...p, username: to.get(p.employeeCode), updatedAt: at, updatedBy: by }; profiles.push(next); return next; });
  });
  await adoptAccounts(profiles.flatMap(p => pairsFor(p.username, p.employeeCode)), actor); // ngay sau khi liên kết: các bước sau lỗi thì công, phép, KPI ở mã tạm vẫn sang mã thật
  const of = new Map(profiles.map(p => [p.username, p])), placed = new Map(), guard = async (what, fn) => { try { await fn(); } catch (err) { console.error(`⛔ Tự liên kết hồ sơ, ${what}:`, err.message); } };
  // Chức danh, phòng ban, khối là một bộ: tài khoản chưa có chức vụ thì lấy cả bộ từ hồ sơ, đã có thì giữ. Email, điện thoại trống thì lấy từ hồ sơ.
  const fill = (u, k, v) => (!u[k] && v ? { [k]: v } : {});
  if (of.size) await guard('ghi tài khoản', () => withLockedAppDataValue('users', (list) => { placed.clear(); return (list || []).map(u => { const p = of.get(u.username); if (!p) return u; const post = p.positionKey && p.jobTitle && p.dept && !u.jobTitle && !u.dept; if (post) placed.set(u.username, `${p.jobTitle}, ${p.dept}`); return { ...u, ...(post ? { jobTitle: p.jobTitle, dept: p.dept, ...(p.posType ? { posType: p.posType } : {}) } : {}), ...fill(u, 'email', p.workEmail), ...fill(u, 'phone', p.contactPhone) }; }); }));
  const codes = new Map(profiles.map(p => [p.employeeCode, p.username])); await guard('ghi hợp đồng', async () => { for (const c of await getAllForCollection('laborContracts')) if (codes.has(c.employeeCode) && c.employeeUsername !== codes.get(c.employeeCode)) await withLockedRecordForCollection('laborContracts', c.id, (x) => ({ ...x, employeeUsername: codes.get(x.employeeCode) })); });
  for (const p of profiles) insertSystemLog({ username: by, fullName: actor?.name || 'Hệ thống', ipAddress: '', module: 'HR', actionType: 'AUTO_LINK_ACCOUNT', targetObject: p.employeeCode, description: `Tự liên kết hồ sơ [${p.employeeCode}] với tài khoản "${p.username}"${placed.has(p.username) ? `, ghi chức vụ vào tài khoản: ${placed.get(p.username)}` : ''}`, status: 'SUCCESS' }).catch(e => console.error('Lỗi ghi nhật ký tự liên kết:', e.message));
  return finish(done.link.map(x => ({ ...x, ...(placed.has(x.username) ? { position: placed.get(x.username) } : {}) })));
}
module.exports = { STATE_KEY, plan, review, load, run, nameGaps, fillNames };
