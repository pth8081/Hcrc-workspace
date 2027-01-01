// lib/flowPeopleFile.js — Tải mẫu, nhập file danh sách "KPI của ai do ai đánh giá" cho các dòng Theo Người (v33.61). THUẦN LOGIC, không ghi CSDL.
// Dùng cả cho Quy Trình Duyệt Công & Phép (v33.74): chữ trong file lấy theo words.file của từng màn (Bước thay cho Cấp, không có cột Nhân Sự).
// File có sẵn mọi nhân viên của khối, mỗi người một dòng: Mã NV, Họ tên, Đơn vị, Chức danh, Đang áp dụng, Cấp 1..6, Nhân Sự.
// Một ô cấp ghi một hoặc nhiều người, cách nhau dấu chấm phẩy: "BL1001 Nguyễn Văn An; BL1002". Hoặc theo chức danh: "Chức danh: Trưởng phòng", ở phòng khác thì "Chức danh: Tổng Giám đốc @ Ban Tổng Giám đốc".
// Màn KPI (v33.96): "Chức danh: Giám đốc siêu thị; Cửa hàng trưởng @ Siêu thị phụ trách" là các siêu thị nhân viên phụ trách ; thêm "Ký ngoài: " ở đầu ô là cấp ký trên giấy ; "Ký ngoài, tên: Nguyễn Văn A | Tổng giám đốc" là người ký không có tài khoản.
// Cột ẩn cuối ghi cấu hình lúc tải mẫu: dòng không sửa gì thì bỏ qua, dòng có sửa mà cấu hình đã bị người khác đổi từ lúc tải thì báo lỗi, không ghi đè.
// Các cấp để trống hết: giữ nguyên người đó. Ghi "Xoá" ở Cấp 1: bỏ dòng riêng của người đó, trở về theo chức danh hoặc phòng.
'use strict';
const { HttpError } = require('./httpErrors');
const flow = require('./attendanceFlow');
const { sheetOf, readSheets, plain } = require('./kpiConfigFile');
const { norm } = flow, MAX_ROWS = 10000, MAX_CELL = 20000, NONE = 'chưa khai riêng', BASE = 'Lúc tải mẫu', HR = 'Nhân Sự', TITLE = /^chức danh\s*:/i, PAPER = /^ký ngoài\s*:/i, SIGNER = /^ký ngoài\s*,\s*tên\s*:/i, CARE = 'Siêu thị phụ trách';
const KPI_TEXT = { step: 'Cấp', hr: true, who: 'người đánh giá', act: 'đánh giá', sheet: 'Người đánh giá', none: 'Chưa có quản lý đánh giá', file: 'NguoiDanhGiaKPI', log: 'người đánh giá' };
const textOf = (words) => words?.file || KPI_TEXT;
const SRC = { PERSON: 'Theo người', TITLE: 'Theo chức danh', DEPT: 'Theo phòng, siêu thị', STORE: 'Mặc định siêu thị' };

// ----- Ghi ra chữ -----
// d: { users, codeOf: tài khoản → hồ sơ, known } như lib/flowConfigRouter.js.
function whoText(d) {
  const byName = new Map((d.all || d.users).map(u => [u.username, u])), one = (n) => { const u = byName.get(n), code = d.codeOf.get(n)?.employeeCode; return `${code || n} ${u?.name || ''}`.trim(); };
  return (l) => (!l ? '' : l.signer ? `Ký ngoài, tên: ${[l.signer.name, l.signer.title].filter(Boolean).join(' | ')}` : `${l.paper ? 'Ký ngoài: ' : ''}${l.titles.length ? `Chức danh: ${l.titles.join('; ')}${l.care ? ` @ ${CARE}` : l.dept ? ` @ ${l.dept}` : ''}` : l.usernames.map(one).join('; ')}`);
}
const chainText = (r, text, step) => (r ? [...r.levels.map((l, i) => `${step} ${i + 1}: ${text(l)}`), ...(r.hr ? [`${HR}: ${text(r.hr)}`] : [])].join(' → ') : '');
const sideUsers = (d, side) => d.users.filter(u => flow.isStore(u) === (side === 'STORE')).sort((a, b) => String(a.dept || '').localeCompare(String(b.dept || ''), 'vi') || String(a.name || '').localeCompare(String(b.name || ''), 'vi'));

function workbook(d, ctx, side, title, words) {
  const T = textOf(words), text = whoText(d), levels = Array.from({ length: flow.MAX_LEVELS }, (_, i) => `${T.step} ${i + 1}`), last = 6 + levels.length + (T.hr ? 1 : 0), own = new Map(ctx.config.personRules.flatMap(r => r.people.map(p => [p, r])));
  const rows = sideUsers(d, side).map(u => {
    const r = own.get(u.username), plan = flow.planOf(u, ctx), now = plan.steps.filter(s => s.users.length || s.paper || s.parts?.length).map(s => (s.paper ? `Ký ngoài: ${s.signers.map(x => x.name).join(', ') || 'chưa có ai'}` : s.care ? s.parts.map(p => `${p.store}: ${p.users.map(x => x.name || x.username).join(', ') || 'chưa có ai'}`).join('; ') : s.users.map(x => x.name || x.username).join(', '))).join(' → ');
    return [d.codeOf.get(u.username)?.employeeCode || u.username, u.name || u.username, u.dept || '', u.jobTitle || '', now ? `${SRC[plan.source] || ''}: ${now}` : T.none, ...levels.map((_, i) => text(r?.levels[i])), ...(T.hr ? [text(r?.hr)] : []), `${d.codeOf.get(u.username)?.employeeCode || u.username}|${chainText(r, text, T.step) || NONE}`]; // kèm mã để biết dòng có bị xáo khi sắp xếp trong Excel không
  });
  const wb = sheetOf(T.sheet, `${title}. Chỉ điền dòng cần khai riêng: ghi mã nhân viên của ${T.who} vào ${T.step} 1, ${T.step} 2... Để trống thì giữ như đang áp dụng. Xem tab Hướng dẫn.`, [['Mã NV', 13], ['Họ tên', 26], ['Đơn vị', 28], ['Chức danh', 22], ['Đang áp dụng', 38], ...levels.map(l => [l, 28]), ...(T.hr ? [[HR, 28]] : []), [BASE, 20]], rows); wb.worksheets[0].getColumn(last).hidden = true;
  wb.worksheets[0].autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: last } }; wb.worksheets[0].views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }];
  const help = [[`Một ${T.who}`, 'BL1001', 'Ghi mã nhân viên. Có thể ghi kèm tên: BL1001 Nguyễn Văn An. Tên phải khớp với mã.'], [`Nhiều người, ai ${T.act} cũng được`, 'BL1001; BL1002', 'Cách nhau bằng dấu chấm phẩy.'], ['Theo chức danh, cùng phòng hoặc cùng siêu thị', 'Chức danh: Trưởng phòng', 'Đổi người giữ chức danh thì tự lấy người mới.'], ['Theo chức danh ở phòng khác', 'Chức danh: Tổng Giám đốc @ Ban Tổng Giám đốc', 'Sau dấu @ là tên phòng.'], [`Nhiều ${T.step.toLowerCase()}`, `${T.step} 1, ${T.step} 2...`, `Điền liền nhau, không bỏ trống ${T.step.toLowerCase()} ở giữa.`], ...(T.hr ? [['Các siêu thị nhân viên phụ trách', `Chức danh: Giám đốc siêu thị; Cửa hàng trưởng @ ${CARE}`, 'Siêu thị nào thì khai ở tab Siêu Thị Phụ Trách. Phải đủ mọi siêu thị mới qua cấp sau.'], ['Cấp ký bên ngoài, trên giấy', 'Ký ngoài: Chức danh: Tổng Giám đốc @ Ban Tổng Giám đốc', 'Phiếu không dừng ở cấp này, bản in có sẵn chân ký. Người ký không có tài khoản thì ghi "Ký ngoài, tên: Nguyễn Văn A | Tổng giám đốc".']] : []), ...(T.hr ? [[HR, 'BL1009', 'Người xác nhận bước Nhân Sự. Để trống thì ai có quyền KPI: Quản Lý cũng xác nhận được.']] : []), ['Bỏ dòng riêng của một người', 'Xoá', `Ghi chữ Xoá vào ${T.step} 1. Người đó trở về theo chức danh hoặc theo phòng.`], ['Giữ nguyên', '(để trống)', `Dòng không điền ${T.step.toLowerCase()} nào thì phần mềm không đổi gì.`]];
  const add = (name, note, head, list) => { const x = sheetOf(name, note, head, list).worksheets[0], ws = wb.addWorksheet(name); x.eachRow((row, i) => row.eachCell((c, k) => { const t = ws.getCell(i, k); t.value = c.value; t.style = c.style; })); head.forEach((h, i) => { ws.getColumn(i + 1).width = h[1]; }); };
  add('Hướng dẫn', 'Xét theo người trước, rồi theo chức danh, cuối cùng mới theo phòng hoặc siêu thị.', [['Muốn khai', 42], ['Ghi vào ô', 44], ['Ghi chú', 80]], help);
  const names = [...d.known.titles].sort((a, b) => a.localeCompare(b, 'vi')), depts = [...d.known.hoDepts].sort((a, b) => a.localeCompare(b, 'vi')); add('Danh mục', 'Tên chức danh và tên phòng để chép vào ô.', [['Chức danh', 40], ['Phòng', 44]], Array.from({ length: Math.max(names.length, depts.length) }, (_, i) => [names[i] || '', depts[i] || '']));
  return wb;
}

// ----- Đọc file -----
// → [{ line, code, name, levels: [chữ], hr: chữ }], chỉ những dòng có điền.
async function parseFile(buffer, words) {
  const T = textOf(words), low = T.step.toLowerCase();
  for (const rows of await readSheets(buffer, MAX_ROWS + 1000)) {
    const at = rows.findIndex(([, c]) => { const h = c.map(x => norm(plain(x))); return h.includes('mã nv') && h.includes(norm(`${low} 1`)); }); if (at < 0) continue;
    const head = rows[at][1].map(x => norm(plain(x))), code = head.indexOf('mã nv'), name = head.indexOf('họ tên'), hr = head.indexOf(norm(HR)), base = head.indexOf(norm(BASE)), cols = Array.from({ length: flow.MAX_LEVELS }, (_, i) => head.indexOf(norm(`${low} ${i + 1}`)));
    const over = head.find(h => h.startsWith(`${norm(low)} `) && Number(h.slice(norm(low).length + 1)) > flow.MAX_LEVELS); if (over) throw new HttpError(400, `Tối đa ${flow.MAX_LEVELS} ${low} quản lý, file có cột "${over}"`);
    const lost = [...cols.map((k, i) => (k < 0 ? `${T.step} ${i + 1}` : '')), T.hr && hr < 0 ? HR : ''].filter(Boolean); if (lost.length) throw new HttpError(400, `File thiếu cột ${lost.join(', ')}. Hãy bấm Tải Mẫu, điền rồi nhập lại, không xoá cột`);
    return cleanRows(rows.slice(at + 1).map(([line, r]) => ({ line, code: plain(r[code]), name: name < 0 ? '' : plain(r[name]), levels: cols.map(k => (k < 0 ? '' : plain(r[k]))), hr: hr < 0 ? '' : plain(r[hr]), ...(base < 0 || !plain(r[base]) ? {} : { base: plain(r[base]) }) })), words);
  }
  throw new HttpError(400, `Không thấy bảng ${T.who} trong file. Hãy bấm Tải Mẫu, điền rồi nhập lại`);
}
const cell = (v) => String(v ?? '').normalize('NFC').trim();
function cleanRows(input, words) {
  if (!Array.isArray(input)) throw new HttpError(400, 'Dữ liệu nhập không hợp lệ');
  const rows = input.map(r => ({ line: Number(r?.line) || 0, code: cell(r?.code), name: cell(r?.name), levels: (Array.isArray(r?.levels) ? r.levels : []).slice(0, flow.MAX_LEVELS).map(cell), hr: textOf(words).hr ? cell(r?.hr) : '', ...(typeof r?.was === 'string' ? { was: r.was } : {}), ...(typeof r?.base === 'string' ? { base: cell(r.base) } : {}) })).filter(r => r.levels.some(Boolean) || r.hr);
  if (rows.length > MAX_ROWS) throw new HttpError(400, `Tối đa ${MAX_ROWS} dòng mỗi lần nhập`); return rows;
}

// Tìm người theo mã, tên đăng nhập, hoặc họ tên không trùng.
function finder(d) {
  const by = new Map(), names = new Map(); for (const u of d.users) { const n = norm(u.name); names.set(n, [...(names.get(n) || []), u]); by.set(norm(u.username), u); } for (const u of d.users) { const c = d.codeOf.get(u.username)?.employeeCode; if (c) by.set(norm(c), u); }
  return (text) => {
    const t = norm(text), all = by.get(t); if (all) return all; const w = t.split(' '); let k = w.length - 1; while (k > 0 && !by.has(w.slice(0, k).join(' '))) k--; /* mã có thể có dấu cách: lấy đoạn đầu dài nhất khớp mã */ const first = w.slice(0, k).join(' '), u = k > 0 && by.get(first), rest = t.slice(first.length).trim();
    if (u && rest) { if (norm(u.name) === rest) return u; if (!names.has(t)) throw new HttpError(400, `Mã ${first.toUpperCase()} là ${u.name || u.username}, trong file lại ghi "${text.slice(first.length).trim().slice(0, 60)}"`); }
    const same = names.get(t) || []; if (same.length === 1) return same[0]; throw new HttpError(400, same.length ? `Có ${same.length} người tên "${text.slice(0, 60)}", vui lòng ghi mã nhân viên` : `Không tìm thấy "${text.slice(0, 60)}" hoặc tài khoản đã khoá`);
  };
}
function levelOf(text, d, find, isHr) {
  if (!isHr && d.known.hrPick && SIGNER.test(text)) { const [name, title = ''] = text.replace(SIGNER, '').split('|').map(x => x.trim()); if (!name) throw new HttpError(400, 'Chưa ghi tên người ký sau "Ký ngoài, tên:"'); return { titles: [], usernames: [], paper: true, signer: { name, title } }; }
  if (!isHr && d.known.hrPick && PAPER.test(text)) return { ...levelOf(text.replace(PAPER, '').trim(), d, find, false), paper: true };
  if (!isHr && d.known.hrPick && TITLE.test(text) && norm(text.split('@').slice(1).join('@')) === norm(CARE)) return { ...levelOf(text.slice(0, text.indexOf('@')).trim(), d, find, false), care: true };
  if (!TITLE.test(text)) return { titles: [], usernames: [...new Set(text.split(/[;,\n]/).map(x => x.trim()).filter(Boolean).map(x => find(x).username))] };
  const [list, ...place] = text.replace(TITLE, '').split('@'), pick = (set, v, label) => { const x = [...set].find(k => norm(k) === norm(v)); if (!x) throw new HttpError(400, `Không có ${label} "${v.trim().slice(0, 60)}" trong danh mục`); return x; };
  const titles = [...new Set(list.split(/[;\n]/).map(x => x.trim()).filter(Boolean).map(x => pick(d.known.titles, x, 'chức danh')))], dept = place.join('@').trim(); if (!titles.length) throw new HttpError(400, 'Chưa ghi tên chức danh sau "Chức danh:"');
  if (!dept && isHr) throw new HttpError(400, 'Nhân Sự theo chức danh phải ghi phòng, ví dụ "Chức danh: Chuyên viên @ Phòng Nhân Sự"'); return { titles, usernames: [], ...(dept ? { dept: pick(isHr ? d.known.depts : d.known.hoDepts, dept, 'phòng') } : {}) };
}
const sigOf = (l) => JSON.stringify([l.titles.map(norm).sort(), [...l.usernames].sort(), norm(l.dept), ...(l.paper || l.care ? [l.paper ? 'PAPER' : 'CARE', norm(l.signer?.name), norm(l.signer?.title)] : [])]);
// Mã cấp cho chuỗi mới của những người đang ở chuỗi cũ. Phiếu đang chấm dở nhớ cấp đã qua theo mã, nên chỉ giữ mã khi chắc không ai bị bỏ qua:
// các cấp đầu giống hệt nhau thì giữ; cùng số cấp và chỉ thay người tại chỗ cũng giữ. Bỏ, chèn, hay có ai chuyển sang cấp khác thì từ chỗ khác nhau trở đi lấy mã mới.
const whoOf = (l) => [...(l.paper ? ['PAPER'] : l.care ? ['CARE'] : []), ...l.titles.map(t => `T${norm(t)}|${norm(l.dept)}`), ...l.usernames.map(x => `U${x}`)];
function keepIds(old, next) {
  const a = old.map(sigOf), b = next.map(sigOf); let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; const was = old.map(whoOf), moved = next.some((l, i) => i >= n && whoOf(l).some(x => !was[i]?.includes(x) && was.some(o => o.includes(x)))), all = a.length === b.length && !moved;
  return next.map((l, i) => ({ ...l, id: i < n || all ? old[i].id : '' }));
}
const keyOf = (r) => { return JSON.stringify([r.levels.map(sigOf), r.hr ? sigOf(r.hr) : null]); };

// Áp các dòng của file lên cấu hình. → { config, items: [{ line, action: ADD|EDIT|DELETE|SAME|ERROR, person, old, next, error }] }. Dòng lỗi bỏ qua, các dòng khác vẫn áp dụng.
function apply(config, rows, d, side, words) {
  const T = textOf(words), low = T.step.toLowerCase(), find = finder(d), text = whoText(d), own = new Map(config.personRules.flatMap(r => r.people.map(p => [p, r]))), seen = new Map(), items = [];
  for (const r of rows) {
    const x = { line: r.line, action: 'ERROR', person: null, old: '', next: '', error: '' }; items.push(x);
    try {
      if (!r.code && !r.name) throw new HttpError(400, 'Dòng chưa có mã nhân viên'); const u = find(r.code || r.name); x.person = { username: u.username, code: d.codeOf.get(u.username)?.employeeCode || '', name: u.name || u.username, dept: u.dept || '' };
      if (r.code && r.name && norm(r.name) !== norm(u.name)) throw new HttpError(400, `Mã ${r.code} là ${u.name || u.username}, trong file lại ghi "${r.name.slice(0, 60)}"`); if (flow.isStore(u) !== (side === 'STORE')) throw new HttpError(400, `Người này thuộc ${flow.isStore(u) ? 'siêu thị' : 'khối văn phòng'}, vui lòng nhập ở tab ${flow.isStore(u) ? 'Siêu Thị' : 'Khối Văn Phòng'}`);
      if (seen.has(u.username)) throw new HttpError(400, `Trùng với dòng ${seen.get(u.username)}`); seen.set(u.username, r.line); const old = own.get(u.username); x.old = chainText(old, text, T.step);
      if (r.was !== undefined && r.was !== x.old) throw new HttpError(409, 'Người khác vừa sửa dòng này, vui lòng nhập lại file để xem bản mới');
      let base = r.base; if (base !== undefined) { const at = base.indexOf('|'), whose = base.slice(0, at); if (at < 0 || (r.code && norm(whose) !== norm(r.code))) throw new HttpError(400, 'Cột ẩn của file mẫu bị lệch dòng (thường do sắp xếp hoặc chép dán một phần), vui lòng tải mẫu mới'); base = base.slice(at + 1); }
      const typed = [...r.levels.map((v, i) => v && `${T.step} ${i + 1}: ${v}`), r.hr && `${HR}: ${r.hr}`].filter(Boolean).join(' → '); if (typed === x.old.normalize('NFC') || typed === base) { x.action = 'SAME'; x.next = x.old; continue; } // không sửa gì so với lúc tải
      if (base !== undefined && base !== (x.old || NONE).normalize('NFC')) throw new HttpError(409, 'Dòng này đã được người khác đổi sau khi bạn tải mẫu, vui lòng tải mẫu mới rồi sửa lại');
      if ([...r.levels, r.hr].some(v => v.length > MAX_CELL)) throw new HttpError(400, 'Ô quá dài, nên khai theo chức danh');
      if (/^xo[áa]$/i.test(r.levels[0]?.normalize('NFC') || '') || norm(r.levels[0]) === 'xóa') { x.action = old ? 'DELETE' : 'SAME'; continue; }
      const last = r.levels.map(Boolean).lastIndexOf(true); if (last < 0) throw new HttpError(400, `Chưa ghi ${T.who} ở ${T.step} 1`); const hole = r.levels.slice(0, last).findIndex(v => !v); if (hole >= 0) throw new HttpError(400, `${T.step} ${hole + 1} đang để trống, vui lòng điền liền nhau`);
      const levels = r.levels.slice(0, last + 1).map((v, i) => { try { const l = levelOf(v, d, find, false); if (!l.titles.length && !l.usernames.length && !l.signer) throw new HttpError(400, `chưa đọc được ${T.who}`); return l; } catch (err) { throw err instanceof HttpError ? new HttpError(400, `${T.step} ${i + 1}: ${err.message}`) : err; } }); let hr; if (r.hr) try { hr = levelOf(r.hr, d, find, true); } catch (err) { throw err instanceof HttpError ? new HttpError(400, `${HR}: ${err.message}`) : err; }
      const rule = flow.cleanRule('PERSON', { people: [u.username], levels, ...(hr ? { hr } : {}) }, d.known, words); x.next = chainText(rule, text, T.step); if (old && keyOf(old) === keyOf(rule)) { x.action = 'SAME'; continue; } x.action = old ? 'EDIT' : 'ADD'; x.rule = rule;
    } catch (err) { if (!(err instanceof HttpError)) throw err; x.action = 'ERROR'; x.error = err.message; }
  }
  // Người có cùng chuỗi cấp gộp vào một dòng. Cả dòng cũ cùng đổi sang một chuỗi thì sửa ngay dòng đó, giữ mã từng cấp để phiếu đang đánh giá dở không phải làm lại.
  const gone = new Set(items.filter(x => x.action === 'DELETE').map(x => x.person.username)), move = new Map(); for (const x of items) if (x.rule) { const k = keyOf(x.rule); if (!move.has(k)) move.set(k, { rule: x.rule, people: [] }); move.get(k).people.push(x.person.username); }
  let next = config; if (gone.size) next = { ...next, personRules: next.personRules.map(r => ({ ...r, people: r.people.filter(p => !gone.has(p)) })).filter(r => r.people.length) };
  const alive = new Set(d.users.map(u => u.username));
  try {
    for (const { rule, people } of move.values()) {
      const set = new Set(people), live = (r) => r.people.filter(p => alive.has(p)), whole = next.personRules.find(r => live(r).length && live(r).every(p => set.has(p))), same = next.personRules.find(r => keyOf(r) === keyOf(rule) && r.people.length + people.length <= flow.MAX_PICK);
      if (same) { next = flow.saveRule(next, 'PERSON', { ...rule, levels: same.levels, people: [...new Set([...same.people, ...people])] }, same.id); continue; }
      // Tách khỏi dòng chung hoặc sang dòng khác thì luôn dùng mã cấp mới: hai dòng trùng mã mà khác người thì có người bị bỏ qua.
      const all = whole ? [...people, ...whole.people.filter(p => !alive.has(p))] : people; // tài khoản đang khoá ở dòng cũ đi theo dòng
      for (let i = 0; i < all.length; i += flow.MAX_PICK) {
        const first = !i && whole; next = flow.saveRule(next, 'PERSON', { ...rule, people: all.slice(i, i + flow.MAX_PICK), levels: first ? keepIds(whole.levels, rule.levels) : rule.levels.map(l => ({ ...l, id: '' })) }, first ? whole.id : null);
      }
    }
  } catch (err) { throw err instanceof HttpError && /^Tối đa \d+ dòng/.test(err.message) ? new HttpError(400, `File có quá nhiều cách ${T.act} khác nhau (${move.size}). ${err.message}. Nên khai theo chức danh hoặc theo phòng, chỉ để trong file những người khác biệt`) : err; }
  return { config: next, items: items.map(({ rule, ...x }) => x) };
}
module.exports = { textOf, workbook, parseFile, cleanRows, apply };
