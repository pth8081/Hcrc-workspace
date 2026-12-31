// lib/rehire.js — Tái tuyển (v33.86): chọn công ty (giữ mã cũ, hoặc sang công ty khác và cấp mã tiếp theo) và cách tính thâm niên. THUẦN LOGIC, trừ phần ghi rõ.
// Một người có thể có nhiều hồ sơ, mỗi mã một hồ sơ, nối với nhau bằng personKey. movedTo: người này nay làm với mã nào.
// Lập Onboarding thì lựa chọn nằm ở pendingRehire, tới khi hồ sơ được kích hoạt mới có hiệu lực (rehire); huỷ Onboarding thì hồ sơ cũ không đổi gì.
const { randomUUID } = require('crypto');
const { HttpError } = require('./httpErrors');
const { movements, lastLeaveDay } = require('./hrMovement');

const CODES_KEY = 'legalEntityCodes'; // { tên công ty: chữ đầu của mã nhân viên }
const PREFIX_RE = /^[A-Z]{2,10}$/;
const vn = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/');
const nowVN = () => new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const prefixOf = (code) => /^([A-Za-z]{2,10})\d+$/.exec(String(code || '').trim())?.[1].toUpperCase() || '';

// Lưu chữ đầu của mã: chỉ cho công ty có trong danh mục, không trùng nhau.
function cleanCodes(body, entities) {
  const out = {}, seen = new Map();
  for (const name of entities || []) {
    const p = String(body?.[name] ?? '').trim().toUpperCase(); if (!p) continue;
    if (!PREFIX_RE.test(p)) throw new HttpError(400, `${name}: chữ đầu của mã phải là 2 đến 10 chữ cái không dấu, ví dụ BL`);
    if (seen.has(p)) throw new HttpError(400, `"${p}" đang khai cho cả ${seen.get(p)} và ${name}. Mỗi công ty cần chữ đầu riêng`);
    seen.set(p, name); out[name] = p;
  }
  return out;
}
// Mã tiếp theo của một chữ đầu. used: mã đang có ở hồ sơ, quy trình Onboarding, tên đăng nhập. Giữ số chữ số của mã lớn nhất; công ty chưa có mã nào thì 4 chữ số.
function nextCode(prefix, used) {
  const re = new RegExp(`^${prefix}(\\d+)$`, 'i'), taken = new Set(); let max = 0, width = 4, found = false;
  for (const c of used) { const m = re.exec(String(c || '').trim()); if (!m || m[1].length > 9) continue; const n = Number(m[1]); taken.add(n); if (!found || n > max) { max = Math.max(max, n); width = prefix === 'BL' ? 4 : m[1].length; } found = true; }
  return { code: `${prefix}${String(max + 1).padStart(width, '0')}`, max: found ? `${prefix}${String(max).padStart(width, '0')}` : '' };
}
const usedCodes = (list, processes, users) => [...(list || []).map(p => p?.employeeCode), ...(processes || []).map(h => h?.employeeCode), ...(users || []).map(u => u?.username)];
// Công ty của một hồ sơ: theo chữ đầu của mã; chữ đầu chưa khai thì theo ô Đơn vị (pháp nhân).
const companyOf = (profile, codes, entities) => (entities || []).find(n => codes?.[n] && codes[n] === prefixOf(profile?.employeeCode)) || profile?.legalEntity || '';

const samePerson = (a, b) => !!a && !!b && (a === b || a.employeeCode === b.employeeCode || (!!a.personKey && a.personKey === b.personKey));
const allOf = (list, profile) => (list || []).filter(p => p && samePerson(p, profile));
// Ngày tính thâm niên của hồ sơ cũ: ngày Nhân Sự đã khai, rồi ngày vào làm sớm nhất tìm được. '' khi không biết.
function tenureBase(profile, { contracts, processes, users }) {
  const own = [profile.tenureBaseDate, profile.joinDateAtPredecessorUnit, profile.joinDateAtHcrc].map(d => String(d || '').slice(0, 10)).find(isDay); if (own) return own;
  const first = movements([profile], contracts, processes)[0]?.stays.map(s => s.join).find(Boolean); if (first) return first;
  const u = String((users || []).find(x => x.username && x.username === profile.username)?.startDate || '').slice(0, 10); return isDay(u) ? u : '';
}
// Những gì hộp thoại tái tuyển cần. ctx: { list, contracts, processes, users, codes, entities }
function optionsOf(profile, ctx) {
  const used = usedCodes(ctx.list, ctx.processes, ctx.users), own = companyOf(profile, ctx.codes, ctx.entities), mine = allOf(ctx.list, profile), first = movements([profile], ctx.contracts, ctx.processes)[0]?.stays.map(s => s.join).find(Boolean) || '';
  return {
    code: profile.employeeCode, company: own, joined: first, left: lastLeaveDay(profile, ctx.contracts, ctx.processes), tenureBase: tenureBase(profile, ctx),
    companies: (ctx.entities || []).filter(n => n !== own).map(name => { const prefix = ctx.codes?.[name] || '', back = prefix && mine.find(p => p !== profile && p.status === 'INACTIVE' && companyOf(p, ctx.codes, ctx.entities) === name); return { name, prefix, code: back ? back.employeeCode : prefix ? nextCode(prefix, used).code : '', back: !!back }; })
  };
}
const needChoice = (profile) => Object.assign(new HttpError(400, `[${profile.employeeCode}] là nhân sự đã nghỉ việc. Vui lòng chọn tái tuyển vào công ty nào và cách tính thâm niên để tiếp tục`), { rehireCode: profile.employeeCode });
// → { target: hồ sơ dùng lại | null, code, record }. Kiểm đủ điều kiện, chưa đổi gì.
function planRehire(profile, choice, startDate, ctx) {
  if (profile.status !== 'INACTIVE') throw new HttpError(400, 'Chỉ tái tuyển được hồ sơ đang ở trạng thái "Đã nghỉ việc"');
  if (!choice || !['OLD', 'OTHER'].includes(choice.company) || !['CONTINUE', 'RESET'].includes(choice.tenure)) throw needChoice(profile);
  if (!isDay(startDate)) throw new HttpError(400, 'Vui lòng nhập Ngày vào làm lại hợp lệ');
  const mine = allOf(ctx.list, profile), working = mine.find(p => p !== profile && ['ACTIVE', 'ON_LEAVE'].includes(p.status)); if (working) throw new HttpError(409, `Người này đang làm việc với mã ${working.employeeCode}`);
  const open = (ctx.processes || []).find(h => h.processType === 'ONBOARDING' && h.status === 'IN_PROGRESS' && mine.some(p => p.employeeCode === h.employeeCode)); if (open) throw new HttpError(409, `Người này đang có quy trình Onboarding với mã ${open.employeeCode}. Hoàn tất hoặc huỷ quy trình đó trước`);
  const left = mine.map(p => lastLeaveDay(p, ctx.contracts, ctx.processes)).sort().at(-1); if (left && startDate < left) throw new HttpError(400, `Ngày vào làm lại không được trước ngày nghỉ việc ${vn(left)}`);
  const base = choice.tenure === 'CONTINUE' ? tenureBase(profile, ctx) : startDate; if (!base) throw new HttpError(400, `Hồ sơ ${profile.employeeCode} chưa có ngày vào làm nên không tính tiếp thâm niên được. Bổ sung "Ngày vào HCRC" trên hồ sơ, hoặc chọn tính lại từ đầu`);
  const own = companyOf(profile, ctx.codes, ctx.entities), record = { id: randomUUID(), fromCode: profile.employeeCode, fromCompany: own, code: profile.employeeCode, legalEntity: own, company: choice.company, tenure: choice.tenure, startDate, tenureBaseDate: base };
  if (choice.company === 'OLD') return { target: profile, code: profile.employeeCode, record };
  const name = String(choice.legalEntity || '').trim(), prefix = ctx.codes?.[name];
  if (!(ctx.entities || []).includes(name)) throw new HttpError(400, 'Vui lòng chọn công ty trong danh mục'); if (name === own) throw new HttpError(400, 'Đây là công ty cũ. Chọn "Công ty cũ" để giữ đúng mã nhân viên cũ');
  if (!prefix) throw new HttpError(400, `${name} chưa khai chữ đầu của mã nhân viên`);
  const target = mine.find(p => p !== profile && p.status === 'INACTIVE' && companyOf(p, ctx.codes, ctx.entities) === name) || null, code = target ? target.employeeCode : nextCode(prefix, usedCodes(ctx.list, ctx.processes, ctx.users)).code;
  return { target, code, record: { ...record, code, legalEntity: name } };
}

// Thông tin cá nhân mang sang hồ sơ mã mới. Không mang: chức vụ, kỷ luật, điều chuyển, tài khoản, các mốc thời gian và lịch sử của lần làm trước.
const CARRY = ['fullName', 'dateOfBirth', 'gender', 'nationalId', 'nationalIdIssueDate', 'nationalIdIssuePlace', 'nationality', 'maritalStatus', 'permanentAddress', 'currentAddress', 'personalEmail', 'contactPhone', 'emergencyContactName', 'emergencyContactPhone', 'emergencyContactRelationship', 'emergencyContactAddress', 'bankAccountNo', 'bankName', 'bankAccountHolderName', 'socialInsuranceNo', 'taxCode', 'dependents', 'education', 'careerHistoryNote', 'specialLaborStatus'];
function carryOver(from, to) { for (const k of CARRY) if (from[k] !== undefined && from[k] !== null) to[k] = structuredClone(from[k]); return to; }
function link(a, b) { const key = a.personKey || b.personKey || randomUUID(); a.personKey = key; b.personKey = key; }

// Người này nay làm với hồ sơ này: các hồ sơ khác trỏ sang, tài khoản đang gắn ở hồ sơ cũ chuyển sang. → tên đăng nhập vừa chuyển, hoặc null.
function settle(list, profile, actor) {
  let moved = null;
  for (const p of allOf(list, profile)) { if (p === profile) continue; p.movedTo = profile.employeeCode; if (p.username && !profile.username && p.status === 'INACTIVE') { moved = release(p, actor); profile.username = moved; } }
  if (profile.movedTo) profile.movedTo = null;
  return moved;
}
// Tháo tài khoản khỏi hồ sơ đã nghỉ, giữ dấu vết để lần nghỉ cũ vẫn tính cho hồ sơ này (lib/hrMovement.js).
function release(profile, actor) {
  const username = profile.username; profile.username = null;
  profile.accountRelinkHistory = [...(profile.accountRelinkHistory || []), { id: randomUUID(), oldUsername: username, newUsername: null, relinkedAt: nowVN(), relinkedBy: actor?.username || 'system', relinkedByName: actor?.name || actor?.username || 'system' }];
  return username;
}
// Huỷ Onboarding: bỏ lựa chọn đang chờ, trả tài khoản đã gắn sớm về hồ sơ cũ.
function cancelPending(list, profile) {
  if (!profile?.pendingRehire) return;
  profile.pendingRehire = null;
  const back = profile.status === 'DRAFT' && profile.username && allOf(list, profile).find(p => p !== profile && !p.username && (p.accountRelinkHistory || []).at(-1)?.oldUsername === profile.username);
  if (back) { back.username = profile.username; back.accountRelinkHistory = back.accountRelinkHistory.slice(0, -1); profile.username = null; }
}
// Mã mới còn đang dùng thì hồ sơ cũ không đưa ra để tái tuyển nữa.
const isMoved = (list, p) => !!p.movedTo && (list || []).some(x => x.employeeCode === p.movedTo);
// Hồ sơ được kích hoạt: lựa chọn bắt đầu có hiệu lực. startDate: ngày vào làm trên quy trình Onboarding (có thể đã sửa sau khi lập). → tên đăng nhập vừa chuyển, hoặc null.
function activate(list, profile, startDate, actor) {
  const wait = profile?.pendingRehire; if (!wait) return null;
  const day = isDay(String(startDate || '').slice(0, 10)) ? String(startDate).slice(0, 10) : wait.startDate; profile.pendingRehire = null;
  apply(profile, { ...wait, startDate: day, tenureBaseDate: wait.tenure === 'RESET' ? day : wait.tenureBaseDate }, actor);
  return settle(list, profile, actor);
}
function apply(profile, record, actor) {
  const r = { ...record, at: nowVN(), by: actor?.username || 'system', byName: actor?.name || actor?.username || 'system' };
  profile.rehire = r; profile.tenureBaseDate = r.tenureBaseDate; if (r.legalEntity) profile.legalEntity = r.legalEntity; if (!profile.joinDateAtHcrc && r.code !== r.fromCode) profile.joinDateAtHcrc = r.startDate;
  profile.rehireLog = [...(profile.rehireLog || []), r]; return r;
}
const textOf = (r) => `${r.code === r.fromCode ? `Tái tuyển, giữ mã ${r.code}${r.legalEntity ? ` (${r.legalEntity})` : ''}` : `Tái tuyển: chuyển từ ${r.fromCode}${r.fromCompany ? ` (${r.fromCompany})` : ''} sang ${r.code} (${r.legalEntity})`}, vào làm lại ${vn(r.startDate)}, ${r.tenure === 'CONTINUE' ? 'tính tiếp thâm niên' : 'tính lại thâm niên'} từ ${vn(r.tenureBaseDate)}`;

// Quỹ phép năm: phép cơ bản tính từ ngày vào làm lại, ngày phép thâm niên tính từ ngày tính thâm niên. Người chưa từng tái tuyển qua bản này: như cũ, theo fallback.
function leaveBasis(profile, fallback) { const r = profile?.rehire; return r ? { start: r.startDate, senior: String(profile.tenureBaseDate || r.tenureBaseDate).slice(0, 10) } : { start: fallback || null, senior: fallback || null }; }

// Các mã trước đây của người này. → [{ code, company, from, to }], lần gần nhất trước.
function historyOf(profile, ctx) {
  if (isMoved(ctx.list, profile)) return []; // hồ sơ cũ: màn hình chỉ sang mã đang dùng
  return allOf(ctx.list, profile).filter(p => p !== profile && p.status !== 'DRAFT').flatMap(p => (movements([p], ctx.contracts, ctx.processes)[0]?.stays || []).map(s => ({ code: p.employeeCode, company: companyOf(p, ctx.codes, ctx.entities), from: s.join, to: s.leave }))).sort((a, b) => (b.from || b.to).localeCompare(a.from || a.to));
}
// Hợp đồng của mã mới theo tài khoản vừa chuyển sang. Ghi CSDL, gọi sau khi đã lưu hồ sơ.
async function syncContracts(code, username) {
  if (!username) return;
  try { await require('./recordStore').renameFieldValueInCollection('laborContracts', c => (c.employeeCode === code && c.employeeUsername !== username ? { ...c, employeeUsername: username } : c)); } catch (err) { console.error(`⛔ Tái tuyển ${code}: chưa ghi được tài khoản lên hợp đồng —`, err.message); }
}

module.exports = { CODES_KEY, prefixOf, cleanCodes, nextCode, usedCodes, companyOf, samePerson, allOf, tenureBase, optionsOf, needChoice, planRehire, carryOver, link, settle, release, cancelPending, isMoved, activate, apply, textOf, leaveBasis, historyOf, syncContracts };
