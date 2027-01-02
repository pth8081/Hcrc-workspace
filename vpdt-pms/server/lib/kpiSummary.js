// lib/kpiSummary.js — Bảng tổng hợp KPI tháng của một phòng hoặc siêu thị (v33.97). Hàm thuần; lưu ở dbo.KpiSummaries (lib/kpiSummaryStore.js), route: routes/kpiSummary.js.
// Bảng: { id, rev, month, block, dept, status, edition, rows, excluded, totals, passed: [mã bước], log, returned, outside }. Số liệu chép từ phiếu lúc lập, không tự đổi theo phiếu.
//   OPEN đang chờ xác nhận → (bước cuối ký giấy: SIGN chờ bản ký, chưa kết thúc →) DONE đã kết thúc ; RETURNED bị trả lại, Nhân Sự lập lại. edition: lần thứ mấy bảng này được phát hành (mở lại sau khi đã hợp lệ thì tăng, in ra ghi rõ).
// Ba bước: FIRST trưởng đơn vị → HR Nhân Sự → LAST phê duyệt cuối (mặc định Tổng giám đốc). LAST chọn ký bên ngoài: đủ hai bước đầu thì in ra ký, Nhân Sự nhập bản ký, trừ cộng rồi chốt mới kết thúc (v33.99). sign: true là bảng theo cách này; bảng hợp lệ từ trước không có cờ đó, giữ nguyên.
// Cấu hình (AppData[CONFIG_KEY]): { base: { first, hr, last }, rules: [{ id, side: HO|STORE|'', depts: [], first, hr, last }] }. Đơn vị có tên trong dòng riêng thì theo dòng đó, rồi tới dòng của cả khối, cuối cùng là base.
//   Mỗi bước: { place: UNIT trong chính đơn vị | DEPT ở phòng dept | ANY bất kỳ đâu, dept, titles, usernames, paper, signer }. hr rỗng: mọi người có quyền quản lý KPI.
const { HttpError } = require('./httpErrors');
const esign = require('./esign');
const flow = require('./attendanceFlow');
const { isManager } = require('./kpiFlow');
const { round1, isDay, text } = require('./kpiReview');
const { norm } = flow;

const CONFIG_KEY = 'kpiSummaryFlow', STEPS = ['FIRST', 'HR', 'LAST'], KEYS = { FIRST: 'first', HR: 'hr', LAST: 'last' }, MAX_RULES = 200, MAX_PICK = 100;
const list = (v) => (Array.isArray(v) ? [...new Set(v.map(x => String(x ?? '').trim()).filter(Boolean))] : []);
const DEFAULT = { base: { first: { place: 'UNIT', titles: ['Trưởng phòng', 'Giám đốc siêu thị', 'Cửa hàng trưởng'] }, hr: {}, last: { place: 'ANY', titles: ['Tổng giám đốc'] } }, rules: [] };
function stepOf(v, key) {
  const name = String(v?.signer?.name || '').trim(), paper = key === 'last' && v?.paper === true, place = ['UNIT', 'DEPT', 'ANY'].includes(v?.place) ? v.place : 'ANY';
  return { place, dept: place === 'DEPT' ? String(v?.dept || '') : '', titles: list(v?.titles), usernames: list(v?.usernames), ...(paper ? { paper: true, ...(name ? { signer: { name, title: String(v.signer.title || '').trim() } } : {}) } : {}) };
}
const chainOf = (v) => ({ first: stepOf(v?.first, 'first'), hr: stepOf(v?.hr, 'hr'), last: stepOf(v?.last, 'last') });
const resolve = (saved) => ({ base: chainOf(saved?.base || DEFAULT.base), rules: (Array.isArray(saved?.rules) ? saved.rules : []).map(r => ({ id: Number(r?.id), side: ['HO', 'STORE'].includes(r?.side) ? r.side : '', depts: list(r?.depts), ...chainOf(r) })) });
const ruleFor = (config, block, dept) => config.rules.find(r => r.depts.includes(dept)) || config.rules.find(r => !r.depts.length && r.side === block) || config.base;

// ----- Ai xác nhận -----
function usersOf(step, dept, ctx) {
  const { hasModuleAccessServer } = require('./recordViewScope'), want = new Set(step.titles.map(norm)), held = !step.titles.length ? [] : step.place === 'ANY' ? [...ctx.ix.byDept.values()].flat().filter(x => want.has(x.title)).map(x => x.user) : flow.levelHolders({ titles: step.titles, dept: step.place === 'DEPT' ? step.dept : '' }, dept, ctx);
  return [...new Set([...step.usernames.map(n => ctx.ix.byName.get(n)).filter(Boolean), ...held])].filter(u => ctx.can(u) && (step.paper || hasModuleAccessServer(u, 'kpiReview')));
}
const nobody = (s) => !s.titles.length && !s.usernames.length && !s.signer;
// → [{ id, users, paper, signers }] ba bước của một đơn vị theo cấu hình hiện tại.
function stepsFor(config, { block, dept }, ctx) {
  const r = ruleFor(config, block, dept); return STEPS.map(id => {
    const s = r[KEYS[id]]; if (id === 'HR' && nobody(s)) return { id, users: ctx.users.filter(u => isManager(u) && ctx.can(u)) }; const users = usersOf(s, dept, ctx);
    return s.paper ? { id, paper: true, users: [], signers: s.signer ? [s.signer] : users.map(u => ({ name: u.name || u.username, title: s.titles.find(t => norm(t) === norm(u.jobTitle)) || (s.titles.length ? s.titles[0] : u.jobTitle || '') })) } : { id, users };
  });
}
const LABEL = { FIRST: 'trưởng đơn vị', HR: 'Nhân Sự', LAST: 'phê duyệt cuối' };
const lackOf = (steps) => steps.filter(s => (s.paper ? !s.signers.length : !s.users.length)).map(s => LABEL[s.id]);
const nextOf = (x, steps) => (x.status !== 'OPEN' ? null : steps.find(s => !s.paper && !x.passed.includes(s.id)) || null);
const isIn = (users, user) => users.some(u => u.username === user.username);
function turnOf(x, steps, user) {
  const now = nextOf(x, steps); if (!now || !isIn(now.users, user)) return null;
  const ids = [now.id]; for (const s of steps.slice(steps.indexOf(now) + 1)) { if (s.paper || !isIn(s.users, user)) break; ids.push(s.id); } // một người giữ các bước liền nhau: bấm một lần, màn hình có hỏi lại
  const after = steps.find(s => !s.paper && !x.passed.includes(s.id) && !ids.includes(s.id)); return { step: now.id, ids, done: !after, paper: !after && steps.some(s => s.paper), nextNames: after ? after.users.map(u => u.name || u.username).join(', ') : '' };
}

// ----- Nội dung bảng -----
const mean = (l) => { const x = l.filter(v => v !== null && v !== undefined); return x.length ? round1(x.reduce((a, b) => a + b, 0) / x.length) : null; };
const signed = (n) => `${n < 0 ? '−' : '+'}${String(Math.abs(n)).replace('.', ',')}%`;
const totalsOf = (rows) => { const grades = {}; for (const r of rows) if (r.grade) grades[r.grade] = (grades[r.grade] || 0) + 1; return { people: rows.length, self: mean(rows.map(r => r.self)), mgr: mean(rows.map(r => r.mgr)), final: mean(rows.map(r => r.final)), grades }; };
// Phiếu riêng đã đủ để vào bảng chưa. Phiếu còn chờ bản ký chỉ vào được bảng có bước cuối ký giấy: chốt bảng thì phiếu đó cũng kết thúc.
const isReady = (p, paper) => p.slip === 'DONE' || (paper && p.slip === 'SIGN');
// people: các dòng của lib/kpiReport.js rowOf ; skip: { mã: lý do không tính } ; paper: bước cuối ký giấy.
function build(people, skip = {}, paper = false) {
  const left = people.filter(p => skip[p.code] !== undefined), use = people.filter(p => skip[p.code] === undefined), open = use.filter(p => !isReady(p, paper)); if (open.length) throw new HttpError(409, `Còn ${open.length} người chưa hoàn tất phiếu KPI: ${open.slice(0, 5).map(p => p.name).join(', ')}${open.length > 5 ? '...' : ''}. Chờ hoàn tất, hoặc ghi lý do không tính`);
  if (!use.length) throw new HttpError(400, 'Đơn vị này chưa có ai hoàn tất phiếu KPI'); const why = (p) => { const v = text(skip[p.code], 200); if (!v) throw new HttpError(400, `Vui lòng ghi lý do không tính ${p.name}`); return v; };
  const rows = use.map(p => ({ code: p.code, name: p.name, jobTitle: p.jobTitle, self: p.self, mgr: p.mgr, adjust: p.adjust || 0, final: p.draft, grade: p.draftGrade || '', ...(p.slip === 'SIGN' ? { pending: true } : {}), reasons: p.reasons.map(r => `${r.code} ${signed(r.percent)}: ${r.note}${r.store ? ` (${r.store})` : ''}`) }));
  return { rows, excluded: left.map(p => ({ code: p.code, name: p.name, jobTitle: p.jobTitle, note: why(p) })), totals: totalsOf(rows) };
}
const SIGNED = new Set(['CREATE', 'APPROVE', 'FINAL']), stamp = (x, user, action, at, more = {}) => ({ ...x, rev: (x.rev || 0) + 1, log: [...(x.log || []), { action, by: user.username, name: user.name || user.username, title: user.jobTitle || '', at, ...more, ...(SIGNED.has(action) ? { hash: esign.hashOf({ month: x.month, dept: x.dept, rows: x.rows, excluded: x.excluded }, action, user.username, at) } : {}) }].slice(-100) });
function create(unit, content, steps, user, at, old) {
  const lack = lackOf(steps); if (lack.length) throw new HttpError(409, `${unit.dept}: chưa có ai ở bước ${lack.join(', ')}. Khai thêm ở Bảng Tổng Hợp → Cấu Hình Người Xác Nhận`);
  if (old && !(old.status === 'RETURNED' || (old.status === 'OPEN' && !old.passed.length))) throw new HttpError(409, `${unit.dept}: bảng đã có người xác nhận, muốn lập lại thì trả lại bảng trước`);
  return stamp({ edition: 1, ...(old || {}), ...unit, ...content, status: 'OPEN', passed: [], returned: null, outside: null, sign: steps.some(s => s.paper) || undefined }, user, 'CREATE', at, old ? { again: true } : {});
}
// Đủ các bước trên phần mềm: còn chân ký giấy thì chờ bản ký, không thì kết thúc.
function finish(x, steps, at) {
  const outside = steps.filter(s => s.paper).map(s => ({ id: s.id, signers: s.signers })); if (outside.length) return { ...x, status: 'SIGN', sign: true, outside };
  if (x.rows.some(r => r.pending)) throw new HttpError(409, 'Bảng này có phiếu còn chờ bản ký, mà bước cuối vừa đổi sang phê duyệt trên phần mềm. Trả lại bảng, chốt phiếu đó rồi lập lại'); return { ...x, status: 'DONE', doneAt: at, outside, sign: undefined };
}
function approve(x, steps, user, at, comment) {
  const turn = turnOf(x, steps, user); if (!turn) throw new HttpError(403, 'Bảng này không chờ bạn xác nhận'); const note = text(comment, 1000), next = stamp({ ...x, passed: [...x.passed, ...turn.ids] }, user, 'APPROVE', at, { steps: turn.ids, ...(note ? { comment: note } : {}) });
  return turn.done ? finish(next, steps, at) : next;
}
// Cấu hình vừa đổi làm bảng đang chờ không còn bước nào trên phần mềm (ví dụ bước cuối chuyển sang ký giấy khi Nhân Sự đã xác nhận): bảng chuyển sang chờ bản ký. → bảng mới, hoặc null nếu không phải trường hợp này.
function settle(x, steps, user, at) { if (x.status !== 'OPEN' || nextOf(x, steps) || !x.passed.includes('FIRST') || !x.passed.includes('HR')) return null; if (!steps.some(s => s.paper)) return null; return finish(stamp(x, user, 'CLOSE', at), steps, at); }
const isHrStep = (steps, user) => isManager(user) || isIn(steps.find(s => s.id === 'HR').users, user);
const canReturn = (x, steps, user) => ['OPEN', 'SIGN', 'DONE'].includes(x.status) && (!!turnOf(x, steps, user) || isManager(user) || (x.status !== 'OPEN' && isHrStep(steps, user)));
// ----- Chốt sau khi có bản ký (v33.99) -----
const canClose = (x, steps, user) => x.status === 'SIGN' && isHrStep(steps, user), canReopen = (x, steps, user) => x.status === 'DONE' && !!x.sign && isHrStep(steps, user);
// Người ký trừ, cộng ai: [{ code, percent, note }], tính thẳng vào tổng điểm. ownCode: mã của chính người đang chốt.
function cleanChanges(x, input, ownCode) {
  const rows = Array.isArray(input) ? input : [], by = new Map(x.rows.map(r => [r.code, r])), seen = new Set(); return rows.map(a => {
    const r = by.get(String(a?.code || '')), percent = round1(Number(a?.percent)), note = text(a?.note, 1000); if (!r) throw new HttpError(400, 'Có người không nằm trong bảng, vui lòng tải lại trang'); if (seen.has(r.code)) throw new HttpError(400, `${r.name}: chỉ nhập một dòng trừ, cộng`); seen.add(r.code);
    if (r.code === ownCode) throw new HttpError(403, 'Bạn không tự trừ, cộng KPI của chính mình được, nhờ người khác trong Nhân Sự chốt bảng này'); if (!Number.isFinite(percent) || !percent || Math.abs(percent) > 100) throw new HttpError(400, `${r.name}: tỷ lệ phải lớn hơn 0% và không quá 100%`); if (!note) throw new HttpError(400, `${r.name}: vui lòng ghi lý do`);
    return { code: r.code, percent, note };
  });
}
function checkClose(x, steps, user, input, today) { if (x.status === 'DONE') throw new HttpError(409, 'Bảng này đã kết thúc'); if (!canClose(x, steps, user)) throw new HttpError(403, 'Chỉ Nhân Sự chốt được, sau khi bảng đã đủ xác nhận trên hệ thống'); const on = String(input?.on || ''); if (!isDay(on) || on > today) throw new HttpError(400, 'Vui lòng chọn ngày ký, không sau hôm nay'); if (!input.fileUrl) throw new HttpError(400, 'Vui lòng tải lên bản đã ký (PDF hoặc ảnh)'); return on; }
// got: Map(mã → { final, grade }) lấy từ phiếu sau khi đã ghi.
function close(x, steps, user, input, changes, got, today, at) {
  const on = checkClose(x, steps, user, input, today), by = new Map(changes.map(c => [c.code, c])), rows = x.rows.map(r => { const c = by.get(r.code), g = got.get(r.code), { pending, ...rest } = r; return { ...rest, was: { final: r.final, grade: r.grade, reasons: r.reasons, ...(pending ? { pending } : {}) }, ...(c ? { last: c.percent } : {}), final: g.final, grade: g.grade || '', reasons: c ? [...r.reasons, `Phê duyệt cuối ${signed(c.percent)}: ${c.note}`] : r.reasons }; });
  return stamp({ ...x, rows, totals: totalsOf(rows), status: 'DONE', doneAt: at, outside: x.outside.map(o => ({ ...o, signed: { on, fileUrl: input.fileUrl, fileName: text(input.fileName, 200) || 'Bản đã ký', by: user.username, name: user.name || user.username, at } })) }, user, 'FINAL', at, { on, changed: changes.length });
}
// Người đang bị phê duyệt cuối trừ hoặc cộng thì không tự bỏ kết quả đó được, phải nhờ người khác.
function assertNotOwn(x, ownCode) { if (x.status === 'DONE' && ownCode && x.rows.some(r => r.code === ownCode && r.last)) throw new HttpError(403, 'Bảng này có phần trừ, cộng điểm của chính bạn theo bản ký, nhờ người khác trong Nhân Sự mở lại hoặc trả lại'); }
// Các dòng như trước khi chốt.
const before = (x) => { const rows = x.rows.map(({ was, last, ...r }) => ({ ...r, ...(was || {}) })); return { rows, totals: totalsOf(rows) }; };
function reopen(x, steps, user, at, ownCode) {
  if (!canReopen(x, steps, user)) throw new HttpError(403, 'Bảng này không mở lại bước chốt được'); assertNotOwn(x, ownCode); return stamp({ ...x, ...before(x), status: 'SIGN', doneAt: null, outside: x.outside.map(({ signed: s, ...o }) => o) }, user, 'REOPEN', at);
}
function giveBack(x, steps, user, kind, reason, at, ownCode) {
  if (!['MORE', 'REJECT'].includes(kind)) throw new HttpError(400, 'Chưa chọn cách xử lý'); const why = text(reason, 1000); if (!why) throw new HttpError(400, kind === 'REJECT' ? 'Vui lòng nhập lý do từ chối' : 'Vui lòng ghi rõ cần bổ sung gì'); if (!canReturn(x, steps, user)) throw new HttpError(403, 'Bạn không xử lý được bảng này'); assertNotOwn(x, ownCode);
  return stamp({ ...x, ...before(x), status: 'RETURNED', passed: [], outside: null, doneAt: null, edition: (x.edition || 1) + (x.status === 'OPEN' ? 0 : 1), returned: { kind, by: user.username, name: user.name || user.username, at, comment: why } }, user, kind === 'REJECT' ? 'REJECT' : 'RETURN', at, { comment: why });
}
const canRemove = (x, user) => isManager(user) && (x.status === 'RETURNED' || (x.status === 'OPEN' && !x.passed.length)), /* bảng hợp lệ trước 33.99: ghi nhận bản ký để lưu */ canMark = (x, steps, user) => x.status === 'DONE' && !x.sign && !!x.outside?.length && (isManager(user) || isIn(steps.find(s => s.id === 'HR').users, user));
function markSigned(x, steps, user, id, input, today, at) {
  if (!canMark(x, steps, user)) throw new HttpError(403, 'Chỉ Nhân Sự ghi nhận được, sau khi bảng đã hợp lệ'); const row = x.outside.find(o => o.id === id), on = String(input?.on || ''); if (!row) throw new HttpError(404, 'Bảng này không có chân ký bên ngoài đó'); if (input && (!isDay(on) || on > today)) throw new HttpError(400, 'Vui lòng chọn ngày ký, không sau hôm nay');
  const s = input ? { on, ...(input.fileUrl ? { fileUrl: input.fileUrl, fileName: text(input.fileName, 200) || 'Bản đã ký' } : {}), by: user.username, name: user.name || user.username, at } : undefined; return stamp({ ...x, outside: x.outside.map(o => (o === row ? { ...o, signed: s } : o)) }, user, input ? 'SIGNED' : 'UNSIGNED', at);
}
// Ai xem được: Nhân Sự, người có tên ở một bước, người đã xác nhận chính bản này (lập lại sau khi họ rời chức thì không xem được bản mới), người có quyền xem báo cáo toàn công ty (route thêm vào).
const canView = (x, steps, user) => isManager(user) || steps.some(s => isIn(s.users, user)) || (x.log || []).slice((x.log || []).map(l => l.action).lastIndexOf('CREATE') + 1).some(l => l.action === 'APPROVE' && l.by === user.username);
const STATE = { OPEN: 'Đang chờ xác nhận', SIGN: 'Chờ bản ký, chưa kết thúc', DONE: 'Đã kết thúc', RETURNED: 'Cần lập lại' };
function view(x, steps, user) {
  const now = nextOf(x, steps), from = (x.log || []).map(l => l.action).lastIndexOf('CREATE'), signedBy = (id) => (x.passed.includes(id) ? x.log.slice(from + 1).findLast(l => l.action === 'APPROVE' && l.steps.includes(id)) : null), paper = ['DONE', 'SIGN'].includes(x.status) ? x.outside || [] : steps.filter(s => s.paper);
  const line = steps.map(s => { const l = signedBy(s.id), ink = paper.find(o => o.id === s.id); return ink ? { id: s.id, state: ink.signed ? 'DONE' : 'PAPER', names: ink.signers.map(p => p.name).join(' hoặc '), title: [...new Set(ink.signers.map(p => p.title).filter(Boolean))].join(', ') } : x.status === 'DONE' && !l ? null : { id: s.id, state: l ? 'DONE' : now === s ? 'NOW' : '', names: l ? l.name : s.users.map(u => u.name || u.username).join(', '), title: l ? l.title : [...new Set(s.users.map(u => u.jobTitle).filter(Boolean))].join(', '), by: l?.by || '', at: l?.at || '', hash: l?.hash || '', comment: l?.comment || '' }; }).filter(Boolean);
  if (x.status === 'SIGN' || (x.sign && x.status !== 'RETURNED')) { const l = x.status === 'DONE' ? x.log.findLast(e => e.action === 'FINAL') : null; line.push({ id: 'CLOSE', state: l ? 'DONE' : x.status === 'SIGN' ? 'NOW' : '', names: l ? l.name : 'Nhân Sự', title: '', by: l?.by || '', at: l?.at || '', hash: l?.hash || '' }); }
  const wait = now ? `${now.users.map(u => u.name || u.username).join(', ') || `chưa có ai ở bước ${LABEL[now.id]}`}` : ''; const inkWait = x.status === 'DONE' && !x.sign && paper.some(o => !o.signed);
  return { ...x, steps: line, turn: turnOf(x, steps, user), stateText: now ? `Chờ ${now.id === 'HR' ? 'Nhân Sự' : now.id === 'FIRST' ? 'trưởng đơn vị' : [...new Set(now.users.map(u => u.jobTitle).filter(Boolean))].join(', ') || 'phê duyệt cuối'}` : STATE[x.status], waitingFor: wait, inkWait, canReturn: canReturn(x, steps, user), canRebuild: canRemove(x, user), canRemove: canRemove(x, user), canMark: canMark(x, steps, user), canClose: canClose(x, steps, user), canReopen: canReopen(x, steps, user) };
}

// ----- Cấu hình -----
// known: { usernames, titles, depts, stores: Set }.
function cleanChain(input, known) {
  const need = (values, label, set) => { const m = new Map([...set].map(x => [norm(x), x])), bad = values.find(v => !m.has(norm(v))); if (bad !== undefined) throw new HttpError(400, `${label} "${bad.slice(0, 60)}" không còn trong danh sách, vui lòng tải lại trang`); }, out = {};
  for (const id of STEPS) {
    const key = KEYS[id], s = stepOf(input?.[key], key), name = { FIRST: 'Bước 1', HR: 'Bước 2', LAST: 'Bước cuối' }[id]; if (s.titles.length > MAX_PICK || s.usernames.length > MAX_PICK) throw new HttpError(400, `${name}: chọn tối đa ${MAX_PICK} mục`);
    if (s.signer) { s.signer = { name: s.signer.name.slice(0, 120), title: s.signer.title.slice(0, 120) }; s.titles = []; s.usernames = []; out[key] = s; continue; } if (id !== 'HR' && nobody(s)) throw new HttpError(400, `${name}: vui lòng chọn người ký`); if (s.titles.length && s.usernames.length) throw new HttpError(400, `${name}: chọn theo chức danh hoặc chọn người, không chọn cả hai`);
    need(s.titles, `${name}: chức danh`, known.titles); need(s.usernames, `${name}: tài khoản`, known.usernames); if (s.titles.length && s.place === 'DEPT') { if (!s.dept) throw new HttpError(400, `${name}: vui lòng chọn phòng của người ký`); need([s.dept], `${name}: phòng`, known.depts); } out[key] = s;
  }
  return out;
}
function saveRule(saved, { id, side, depts }, chain, known) {
  const c = resolve(saved); if (id === 'BASE') return { ...c, base: chain }; const ids = list(depts), at = ['HO', 'STORE'].includes(side) ? side : ''; for (const d of ids) if (!known.depts.has(d) && !known.stores.has(d)) throw new HttpError(400, `Không có đơn vị "${d.slice(0, 80)}", vui lòng tải lại trang`); if (!ids.length && !at) throw new HttpError(400, 'Vui lòng chọn phòng, siêu thị áp dụng');
  const old = id ? c.rules.find(r => r.id === Number(id)) : null; if (id && !old) throw new HttpError(409, 'Dòng này vừa bị xoá, vui lòng tải lại trang'); const rule = { id: old?.id || Math.max(0, ...c.rules.map(r => r.id)) + 1, side: ids.length ? '' : at, depts: ids, ...chain };
  // Mỗi đơn vị, mỗi khối chỉ nằm trong một dòng: lưu dòng mới thì rút khỏi dòng cũ.
  const rest = c.rules.filter(r => r !== old && !(!r.depts.length && !ids.length && r.side === at)).map(r => (r.depts.length ? { ...r, depts: r.depts.filter(d => !ids.includes(d)) } : r)).filter(r => r.depts.length || r.side); if (rest.length >= MAX_RULES) throw new HttpError(400, `Tối đa ${MAX_RULES} dòng`); return { ...c, rules: [...rest, rule].sort((a, b) => a.id - b.id) };
}
const removeRule = (saved, id) => { const c = resolve(saved); return { ...c, rules: c.rules.filter(r => r.id !== Number(id)) }; };
// Có tên trong quy trình không, để hiện tab Bảng Tổng Hợp. Chức danh đứng đầu đơn vị ở đâu cũng tính.
function involved(saved, user) { const c = resolve(saved), mine = new Set([user.jobTitle, ...(user.secondaryPositions || []).map(p => p?.jobTitle)].filter(Boolean).map(norm)); return [c.base, ...c.rules].some(r => STEPS.some(id => { const s = r[KEYS[id]]; return !s.paper && (s.usernames.includes(user.username) || s.titles.some(t => mine.has(norm(t)))); })); }
function rename(saved, field, from, to) {
  if (!saved) return saved; const c = resolve(saved), swap = (l, same = (x) => x === from) => [...new Set(l.flatMap(x => (same(x) ? (to ? [to] : []) : [x])))], step = (s) => (field === 'username' ? { ...s, usernames: swap(s.usernames) } : field === 'jobTitle' ? { ...s, titles: swap(s.titles, x => norm(x) === norm(from)) } : s.dept === from && to ? { ...s, dept: to } : s), chain = (r) => ({ ...r, first: step(r.first), hr: step(r.hr), last: step(r.last) });
  return { ...c, base: chain(c.base), rules: c.rules.map(r => ({ ...chain(r), ...(field === 'dept' && to ? { depts: swap(r.depts) } : {}) })) };
}
module.exports = { isReady, cleanChanges, checkClose, close, reopen, canReopen, settle, CONFIG_KEY, DEFAULT, resolve, ruleFor, stepsFor, lackOf, nextOf, turnOf, build, create, approve, giveBack, canRemove, canView, markSigned, view, cleanChain, saveRule, removeRule, involved, rename, LABEL };
