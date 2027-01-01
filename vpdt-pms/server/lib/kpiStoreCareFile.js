// lib/kpiStoreCareFile.js — Tải mẫu, nhập file Siêu Thị Phụ Trách (v33.96). Hàm thuần: đọc file và dựng thay đổi, route ghi.
// Mỗi dòng một người, một siêu thị: Mã NV, Họ tên, Siêu thị, Từ ngày, Đến ngày. Ai có trong file thì danh sách siêu thị của người đó thay bằng đúng các dòng trong file; ai không có trong file thì giữ nguyên.
const { HttpError } = require('./httpErrors');
const { norm } = require('./attendanceFlow');
const { sheetOf, readSheets, plain } = require('./kpiConfigFile');
const { isDay } = require('./kpiReview');
const care = require('./kpiStoreCare');
const { cellRaw } = require('./xlsxSafeRead');

const MAX_ROWS = 20000, vn = (d) => (d ? d.split('-').reverse().join('/') : '');
// people: [{ username, code, name, dept, jobTitle }] mọi người đang hoạt động ; stores: danh mục siêu thị.
function workbook(saved, people, stores) {
  const by = new Map(people.map(p => [p.username, p])), rows = care.resolve(saved).people.flatMap(p => { const u = by.get(p.username); return u ? p.stores.map(s => [u.code, u.name, s.store, vn(s.from), vn(s.to)]) : []; });
  const wb = sheetOf('Siêu thị phụ trách', 'Mỗi dòng một người, một siêu thị. Một người phụ trách nhiều siêu thị thì ghi nhiều dòng. Ngày ghi dạng 31/12/2026, để trống là không giới hạn. Người có trong file được thay bằng đúng các dòng trong file.', [['Mã NV', 14], ['Họ tên', 28], ['Siêu thị', 44], ['Từ ngày', 14], ['Đến ngày', 14]], rows);
  const add = (name, note, head, list) => { const src = sheetOf(name, note, head, list).worksheets[0], ws = wb.addWorksheet(name); src.eachRow((row, i) => row.eachCell((c, k) => { const t = ws.getCell(i, k); t.value = c.value; t.style = c.style; })); head.forEach((h, i) => { ws.getColumn(i + 1).width = h[1]; }); };
  add('Danh mục siêu thị', 'Chép đúng tên vào cột Siêu thị.', [['Tên siêu thị', 50]], stores.map(s => [s])); add('Danh sách nhân viên', 'Chép mã vào cột Mã NV.', [['Mã', 14], ['Nhân viên', 28], ['Đơn vị', 36], ['Chức danh', 28]], people.map(p => [p.code, p.name, p.dept, p.jobTitle])); return wb;
}
function dayText(v) {
  const raw = cellRaw(v); if (raw instanceof Date && !Number.isNaN(raw.getTime())) return new Date(raw.getTime() + 43200000).toISOString().slice(0, 10); // ô định dạng ngày trong Excel
  if (typeof raw === 'number' && raw > 36526 && raw < 73051) return new Date(Math.round((Math.floor(raw) - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = plain(v); if (!s) return ''; if (isDay(s.slice(0, 10)) && /^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s), d = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; return isDay(d) ? d : `!${s.slice(0, 30)}`;
}
// → [{ line, code, name, store, from, to }]. Ngày không đọc được thì bắt đầu bằng dấu !.
async function parseFile(buffer) {
  for (const rows of await readSheets(buffer, MAX_ROWS)) {
    const at = rows.findIndex(([, c]) => { const h = c.map(x => norm(plain(x))); return h.includes('mã nv') && h.includes('siêu thị'); }); if (at < 0) continue;
    const head = rows[at][1].map(x => norm(plain(x))), k = { code: head.indexOf('mã nv'), name: head.indexOf('họ tên'), store: head.indexOf('siêu thị'), from: head.indexOf('từ ngày'), to: head.indexOf('đến ngày') }, t = (r, i) => (i < 0 ? '' : plain(r[i]));
    const out = rows.slice(at + 1).map(([line, r]) => ({ line, code: t(r, k.code), name: t(r, k.name), store: t(r, k.store), from: k.from < 0 ? '' : dayText(r[k.from]), to: k.to < 0 ? '' : dayText(r[k.to]) })).filter(r => r.code || r.name || r.store); if (!out.length) throw new HttpError(400, 'File chưa có dòng nào'); return out;
  }
  throw new HttpError(400, 'Không thấy bảng Siêu thị phụ trách trong file. Hãy bấm Tải Mẫu, điền rồi nhập lại');
}
const cleanRows = (input) => { const list = Array.isArray(input) ? input : []; if (!list.length || list.length > MAX_ROWS) throw new HttpError(400, 'Dữ liệu nhập không hợp lệ'); return list.map(r => ({ line: Number(r?.line) || 0, ...Object.fromEntries(['code', 'name', 'store', 'from', 'to'].map(k => [k, String(r?.[k] ?? '').normalize('NFC').trim().slice(0, 300)])) })); };
const show = (l) => l.map(s => `${s.store}${s.from || s.to ? ` (${s.from ? `từ ${vn(s.from)}` : ''}${s.from && s.to ? ' ' : ''}${s.to ? `đến ${vn(s.to)}` : ''})` : ''}`).join('; '), key = (l) => JSON.stringify([...l].map(s => [s.store, s.from, s.to]).sort());
// → { saved, items: [{ action: ADD|EDIT|SAME|ERROR, lines, code, name, old, next, error }] }. Một người có dòng lỗi thì giữ nguyên người đó.
function apply(saved, rows, people, stores) {
  const byCode = new Map(people.map(p => [norm(p.code), p])), storeBy = new Map(stores.map(s => [norm(s), s])), groups = new Map(), known = { usernames: new Set(people.map(p => p.username)), stores: new Set(stores) }; let next = care.resolve(saved); const was = new Map(next.people.map(p => [p.username, p.stores]));
  for (const r of rows) { const k = norm(r.code) || `?${r.line}`; groups.set(k, [...(groups.get(k) || []), r]); }
  const items = [...groups.values()].map(list => {
    const p = byCode.get(norm(list[0].code)), x = { action: 'ERROR', lines: list.map(r => r.line), code: list[0].code, name: p?.name || list[0].name, old: '', next: '', error: '' };
    try {
      if (!list[0].code) throw new HttpError(400, 'Dòng chưa có mã nhân viên'); if (!p) throw new HttpError(400, 'Không có nhân viên mang mã này hoặc tài khoản đã khoá'); const odd = list.find(r => r.name && norm(r.name) !== norm(p.name)); if (odd) throw new HttpError(400, `Dòng ${odd.line}: mã ${p.code} là ${p.name}, trong file lại ghi "${odd.name.slice(0, 60)}"`);
      const want = list.map(r => { const store = storeBy.get(norm(r.store)); if (!store) throw new HttpError(400, `Dòng ${r.line}: ${r.store ? `không có siêu thị "${r.store.slice(0, 80)}" trong danh mục` : 'chưa ghi siêu thị'}`); for (const d of [r.from, r.to]) if (d && !isDay(d)) throw new HttpError(400, `Dòng ${r.line}: ngày "${d.replace(/^!/, '')}" không đúng, ghi dạng 31/12/2026`); return { store, from: r.from, to: r.to }; });
      const old = was.get(p.username) || []; x.old = show(old); const after = care.setPerson(next, p.username, want, known), mine = after.people.find(y => y.username === p.username).stores; x.next = show(mine); x.action = !old.length ? 'ADD' : key(old) === key(mine) ? 'SAME' : 'EDIT'; if (x.action !== 'SAME') next = after;
    } catch (err) { if (!(err instanceof HttpError)) throw err; x.error = err.message; }
    return x;
  });
  return { saved: next, items };
}
module.exports = { workbook, parseFile, cleanRows, apply, show };
