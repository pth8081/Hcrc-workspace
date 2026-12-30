// lib/flowPeopleFile.js — Tải mẫu, nhập file danh sách "KPI của ai do ai đánh giá" cho các dòng Theo Người (v33.61). THUẦN LOGIC, không ghi CSDL.
// File có sẵn mọi nhân viên của khối, mỗi người một dòng: Mã NV, Họ tên, Đơn vị, Chức danh, Đang áp dụng, Cấp 1..6, Nhân Sự.
// Một ô cấp ghi một hoặc nhiều người, cách nhau dấu chấm phẩy: "BL1001 Nguyễn Văn An; BL1002". Hoặc theo chức danh: "Chức danh: Trưởng phòng", ở phòng khác thì "Chức danh: Tổng Giám đốc @ Ban Tổng Giám đốc".
// Các cấp để trống hết: giữ nguyên người đó. Ghi "Xoá" ở Cấp 1: bỏ dòng riêng của người đó, trở về theo chức danh hoặc phòng.
'use strict';
const { HttpError } = require('./httpErrors');
const flow = require('./attendanceFlow');
const { sheetOf, readSheets, plain } = require('./kpiConfigFile');
const { norm } = flow, MAX_ROWS = 3000, HR = 'Nhân Sự', TITLE = /^chức danh\s*:/i;
const SRC = { PERSON: 'Theo người', TITLE: 'Theo chức danh', DEPT: 'Theo phòng, siêu thị', STORE: 'Mặc định siêu thị' };

// ----- Ghi ra chữ -----
// d: { users, codeOf: tài khoản → hồ sơ, known } như lib/flowConfigRouter.js.
function whoText(d) {
  const byName = new Map((d.all || d.users).map(u => [u.username, u])), one = (n) => { const u = byName.get(n), code = d.codeOf.get(n)?.employeeCode; return `${code || n} ${u?.name || ''}`.trim(); };
  return (l) => (!l ? '' : l.titles.length ? `Chức danh: ${l.titles.join('; ')}${l.dept ? ` @ ${l.dept}` : ''}` : l.usernames.map(one).join('; '));
}
const chainText = (r, text) => (r ? [...r.levels.map((l, i) => `Cấp ${i + 1}: ${text(l)}`), ...(r.hr ? [`${HR}: ${text(r.hr)}`] : [])].join(' → ') : '');
const sideUsers = (d, side) => d.users.filter(u => flow.isStore(u) === (side === 'STORE')).sort((a, b) => String(a.dept || '').localeCompare(String(b.dept || ''), 'vi') || String(a.name || '').localeCompare(String(b.name || ''), 'vi'));

function workbook(d, ctx, side, title) {
  const text = whoText(d), levels = Array.from({ length: flow.MAX_LEVELS }, (_, i) => `Cấp ${i + 1}`), own = new Map(ctx.config.personRules.flatMap(r => r.people.map(p => [p, r])));
  const rows = sideUsers(d, side).map(u => {
    const r = own.get(u.username), plan = flow.planOf(u, ctx), now = plan.steps.filter(s => s.users.length).map(s => s.users.map(x => x.name || x.username).join(', ')).join(' → ');
    return [d.codeOf.get(u.username)?.employeeCode || u.username, u.name || u.username, u.dept || '', u.jobTitle || '', now ? `${SRC[plan.source] || ''}: ${now}` : 'Chưa có quản lý đánh giá', ...levels.map((_, i) => text(r?.levels[i])), text(r?.hr)];
  });
  const wb = sheetOf('Người đánh giá', `${title}. Chỉ điền dòng cần khai riêng: ghi mã nhân viên của người đánh giá vào Cấp 1, Cấp 2... Để trống thì giữ như đang áp dụng. Xem tab Hướng dẫn.`, [['Mã NV', 13], ['Họ tên', 26], ['Đơn vị', 28], ['Chức danh', 22], ['Đang áp dụng', 38], ...levels.map(l => [l, 28]), [HR, 28]], rows);
  wb.worksheets[0].autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: 6 + levels.length } }; wb.worksheets[0].views = [{ state: 'frozen', xSplit: 2, ySplit: 3 }];
  const help = [['Một người đánh giá', 'BL1001', 'Ghi mã nhân viên. Có thể ghi kèm tên: BL1001 Nguyễn Văn An. Tên phải khớp với mã.'], ['Nhiều người, ai đánh giá cũng được', 'BL1001; BL1002', 'Cách nhau bằng dấu chấm phẩy.'], ['Theo chức danh, cùng phòng hoặc cùng siêu thị', 'Chức danh: Trưởng phòng', 'Đổi người giữ chức danh thì tự lấy người mới.'], ['Theo chức danh ở phòng khác', 'Chức danh: Tổng Giám đốc @ Ban Tổng Giám đốc', 'Sau dấu @ là tên phòng.'], ['Nhiều cấp', 'Cấp 1, Cấp 2...', 'Điền liền nhau, không bỏ trống cấp ở giữa.'], [HR, 'BL1009', 'Người xác nhận bước Nhân Sự. Để trống thì ai có quyền KPI: Quản Lý cũng xác nhận được.'], ['Bỏ dòng riêng của một người', 'Xoá', 'Ghi chữ Xoá vào Cấp 1. Người đó trở về theo chức danh hoặc theo phòng.'], ['Giữ nguyên', '(để trống)', 'Dòng không điền cấp nào thì phần mềm không đổi gì.']];
  const add = (name, note, head, list) => { const x = sheetOf(name, note, head, list).worksheets[0], ws = wb.addWorksheet(name); x.eachRow((row, i) => row.eachCell((c, k) => { const t = ws.getCell(i, k); t.value = c.value; t.style = c.style; })); head.forEach((h, i) => { ws.getColumn(i + 1).width = h[1]; }); };
  add('Hướng dẫn', 'Xét theo người trước, rồi theo chức danh, cuối cùng mới theo phòng hoặc siêu thị.', [['Muốn khai', 42], ['Ghi vào ô', 44], ['Ghi chú', 80]], help);
  const names = [...d.known.titles].sort((a, b) => a.localeCompare(b, 'vi')), depts = [...d.known.hoDepts].sort((a, b) => a.localeCompare(b, 'vi')); add('Danh mục', 'Tên chức danh và tên phòng để chép vào ô.', [['Chức danh', 40], ['Phòng', 44]], Array.from({ length: Math.max(names.length, depts.length) }, (_, i) => [names[i] || '', depts[i] || '']));
  return wb;
}

// ----- Đọc file -----
// → [{ line, code, name, levels: [chữ], hr: chữ }], chỉ những dòng có điền.
async function parseFile(buffer) {
  for (const rows of await readSheets(buffer)) {
    const at = rows.findIndex(([, c]) => { const h = c.map(x => norm(plain(x))); return h.includes('mã nv') && h.includes('cấp 1'); }); if (at < 0) continue;
    const head = rows[at][1].map(x => norm(plain(x))), code = head.indexOf('mã nv'), name = head.indexOf('họ tên'), hr = head.indexOf(norm(HR)), cols = Array.from({ length: flow.MAX_LEVELS }, (_, i) => head.indexOf(`cấp ${i + 1}`));
    const over = head.find(h => /^cấp \d+$/.test(h) && Number(h.slice(4)) > flow.MAX_LEVELS); if (over) throw new HttpError(400, `Tối đa ${flow.MAX_LEVELS} cấp quản lý, file có cột "${over}"`);
    return cleanRows(rows.slice(at + 1).map(([line, r]) => ({ line, code: plain(r[code]), name: name < 0 ? '' : plain(r[name]), levels: cols.map(k => (k < 0 ? '' : plain(r[k]))), hr: hr < 0 ? '' : plain(r[hr]) })));
  }
  throw new HttpError(400, 'Không thấy bảng người đánh giá trong file. Hãy bấm Tải Mẫu, điền rồi nhập lại');
}
const cell = (v) => String(v ?? '').trim().slice(0, 1000);
function cleanRows(input) {
  if (!Array.isArray(input) || input.length > MAX_ROWS) throw new HttpError(400, `Tối đa ${MAX_ROWS} dòng mỗi lần nhập`);
  return input.map(r => ({ line: Number(r?.line) || 0, code: cell(r?.code), name: cell(r?.name), levels: (Array.isArray(r?.levels) ? r.levels : []).slice(0, flow.MAX_LEVELS).map(cell), hr: cell(r?.hr), ...(typeof r?.was === 'string' ? { was: r.was.slice(0, 8000) } : {}) })).filter(r => r.levels.some(Boolean) || r.hr);
}

// Tìm người theo mã, tên đăng nhập, hoặc họ tên không trùng.
function finder(d) {
  const by = new Map(), names = new Map(); for (const u of d.users) { const n = norm(u.name); names.set(n, [...(names.get(n) || []), u]); by.set(norm(u.username), u); } for (const u of d.users) { const c = d.codeOf.get(u.username)?.employeeCode; if (c) by.set(norm(c), u); }
  return (text) => {
    const t = norm(text), all = by.get(t); if (all) return all; const first = t.split(' ')[0], u = by.get(first), rest = t.slice(first.length).trim();
    if (u && rest) { if (norm(u.name) === rest) return u; if (!names.has(t)) throw new HttpError(400, `Mã ${first.toUpperCase()} là ${u.name || u.username}, trong file lại ghi "${text.slice(first.length).trim().slice(0, 60)}"`); }
    const same = names.get(t) || []; if (same.length === 1) return same[0]; throw new HttpError(400, same.length ? `Có ${same.length} người tên "${text.slice(0, 60)}", vui lòng ghi mã nhân viên` : `Không tìm thấy "${text.slice(0, 60)}" hoặc tài khoản đã khoá`);
  };
}
function levelOf(text, d, find, isHr) {
  if (!TITLE.test(text)) return { titles: [], usernames: [...new Set(text.split(/[;,\n]/).map(x => x.trim()).filter(Boolean).map(x => find(x).username))] };
  const [list, ...place] = text.replace(TITLE, '').split('@'), pick = (set, v, label) => { const x = [...set].find(k => norm(k) === norm(v)); if (!x) throw new HttpError(400, `Không có ${label} "${v.trim().slice(0, 60)}" trong danh mục`); return x; };
  const titles = [...new Set(list.split(/[;\n]/).map(x => x.trim()).filter(Boolean).map(x => pick(d.known.titles, x, 'chức danh')))], dept = place.join('@').trim(); if (!titles.length) throw new HttpError(400, 'Chưa ghi tên chức danh sau "Chức danh:"');
  if (!dept && isHr) throw new HttpError(400, 'Nhân Sự theo chức danh phải ghi phòng, ví dụ "Chức danh: Chuyên viên @ Phòng Nhân Sự"'); return { titles, usernames: [], ...(dept ? { dept: pick(isHr ? d.known.depts : d.known.hoDepts, dept, 'phòng') } : {}) };
}
const keyOf = (r) => { const one = (l) => [[...l.titles].sort(), [...l.usernames].sort(), l.dept || '']; return JSON.stringify([r.levels.map(one), r.hr ? one(r.hr) : null]); };

// Áp các dòng của file lên cấu hình. → { config, items: [{ line, action: ADD|EDIT|DELETE|SAME|ERROR, person, old, next, error }] }. Dòng lỗi bỏ qua, các dòng khác vẫn áp dụng.
function apply(config, rows, d, side, words) {
  const find = finder(d), text = whoText(d), own = new Map(config.personRules.flatMap(r => r.people.map(p => [p, r]))), seen = new Map(), items = [];
  for (const r of rows) {
    const x = { line: r.line, action: 'ERROR', person: null, old: '', next: '', error: '' }; items.push(x);
    try {
      if (!r.code && !r.name) throw new HttpError(400, 'Dòng chưa có mã nhân viên'); const u = find(r.code || r.name); x.person = { username: u.username, code: d.codeOf.get(u.username)?.employeeCode || '', name: u.name || u.username, dept: u.dept || '' };
      if (r.code && r.name && norm(r.name) !== norm(u.name)) throw new HttpError(400, `Mã ${r.code} là ${u.name || u.username}, trong file lại ghi "${r.name.slice(0, 60)}"`); if (flow.isStore(u) !== (side === 'STORE')) throw new HttpError(400, `Người này thuộc ${flow.isStore(u) ? 'siêu thị' : 'khối văn phòng'}, vui lòng nhập ở tab ${flow.isStore(u) ? 'Siêu Thị' : 'Khối Văn Phòng'}`);
      if (seen.has(u.username)) throw new HttpError(400, `Trùng với dòng ${seen.get(u.username)}`); seen.set(u.username, r.line); const old = own.get(u.username); x.old = chainText(old, text);
      if (r.was !== undefined && r.was !== x.old) throw new HttpError(409, 'Người khác vừa sửa dòng này, vui lòng nhập lại file để xem bản mới');
      if (/^xo[áa]$/i.test(r.levels[0]?.normalize('NFC') || '') || norm(r.levels[0]) === 'xóa') { x.action = old ? 'DELETE' : 'SAME'; continue; }
      const last = r.levels.map(Boolean).lastIndexOf(true); if (last < 0) throw new HttpError(400, 'Chưa ghi người đánh giá ở Cấp 1'); const hole = r.levels.slice(0, last).findIndex(v => !v); if (hole >= 0) throw new HttpError(400, `Cấp ${hole + 1} đang để trống, vui lòng điền liền nhau`);
      const levels = r.levels.slice(0, last + 1).map((v, i) => { try { const l = levelOf(v, d, find, false); if (!l.titles.length && !l.usernames.length) throw new HttpError(400, 'chưa đọc được người đánh giá'); return l; } catch (err) { throw err instanceof HttpError ? new HttpError(400, `Cấp ${i + 1}: ${err.message}`) : err; } }); let hr; if (r.hr) try { hr = levelOf(r.hr, d, find, true); } catch (err) { throw err instanceof HttpError ? new HttpError(400, `${HR}: ${err.message}`) : err; }
      const rule = flow.cleanRule('PERSON', { people: [u.username], levels, ...(hr ? { hr } : {}) }, d.known, words); x.next = chainText(rule, text); if (old && keyOf(old) === keyOf(rule)) { x.action = 'SAME'; continue; } x.action = old ? 'EDIT' : 'ADD'; x.rule = rule;
    } catch (err) { if (!(err instanceof HttpError)) throw err; x.action = 'ERROR'; x.error = err.message; }
  }
  // Người có cùng chuỗi cấp gộp vào một dòng. Cả dòng cũ cùng đổi sang một chuỗi thì sửa ngay dòng đó, giữ mã từng cấp để phiếu đang đánh giá dở không phải làm lại.
  const gone = new Set(items.filter(x => x.action === 'DELETE').map(x => x.person.username)), move = new Map(); for (const x of items) if (x.rule) { const k = keyOf(x.rule); if (!move.has(k)) move.set(k, { rule: x.rule, people: [] }); move.get(k).people.push(x.person.username); }
  let next = config; if (gone.size) next = { ...next, personRules: next.personRules.map(r => ({ ...r, people: r.people.filter(p => !gone.has(p)) })).filter(r => r.people.length) };
  for (const { rule, people } of move.values()) {
    const set = new Set(people), whole = next.personRules.find(r => r.people.every(p => set.has(p))), same = next.personRules.find(r => keyOf(r) === keyOf(rule) && r.people.length + people.length <= flow.MAX_PICK);
    if (same) { next = flow.saveRule(next, 'PERSON', { ...rule, levels: same.levels, people: [...new Set([...same.people, ...people])] }, same.id); continue; }
    for (let i = 0; i < people.length; i += flow.MAX_PICK) next = flow.saveRule(next, 'PERSON', { ...rule, people: people.slice(i, i + flow.MAX_PICK), levels: rule.levels.map((l, k) => ({ ...l, id: !i && whole?.levels[k]?.id || '' })) }, !i && whole ? whole.id : null);
  }
  return { config: next, items: items.map(({ rule, ...x }) => x) };
}
module.exports = { workbook, parseFile, cleanRows, apply };
