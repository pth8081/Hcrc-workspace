// scripts/fix-duplicate-names.js — v33.98: một phòng ban, siêu thị hoặc chức danh bị viết nhiều cách (khác chữ hoa, chữ thường, dấu cách), ví dụ "Nhân viên bán hàng" và "Nhân viên Bán hàng".
// Chạy ở thư mục server/ (đọc .env sẵn có). Mặc định CHỈ ĐỌC. Sao lưu CSDL trước khi ghi, chạy lúc ít người dùng, xong thì pm2 restart.
//   node scripts/fix-duplicate-names.js                                      liệt kê, kèm số nơi đang dùng và tên đề xuất giữ
//   node scripts/fix-duplicate-names.js --giu "Nhân viên bán hàng"           chọn cách viết muốn giữ (lặp lại --giu cho nhiều tên), vẫn chỉ đọc
//   node scripts/fix-duplicate-names.js --chi "Nhân viên bán hàng" --confirm  chỉ gộp các tên được nêu
//   node scripts/fix-duplicate-names.js --confirm                            gộp tất cả theo tên đề xuất
// Không đổi họ tên, số liệu hay người duyệt. Phòng ban, siêu thị mà hai cách viết đều có phiếu riêng trong cùng một kỳ thì bỏ qua và nêu ra để xử lý tay.
'use strict';
const { getAppDataValue } = require('../lib/appData'), { getAllForCollection } = require('../lib/recordStore'), { mergeName, sharedRules, DEPT_FIELD_COLLECTIONS, KEYED_MAPS } = require('../lib/catalogRename'), { keyOf, names } = require('../lib/catalogSpelling');
const KIND = { dept: 'Phòng ban, siêu thị', title: 'Chức danh' };

async function load() {
  const keys = ['users', 'employeeProfiles', 'orgChartVersions', 'depts', 'stores', 'jobTitles', 'storeJobTitles', 'positionTypes', ...KEYED_MAPS, ...sharedRules('', '').map(x => x[0])], app = Object.fromEntries(await Promise.all(keys.map(async k => [k, await getAppDataValue(k)]))), records = {};
  for (const c of new Set([...DEPT_FIELD_COLLECTIONS.map(x => x.collection), 'uniformPeriods'])) records[c] = await getAllForCollection(c); return { app, records };
}
// → { dept: Map(tên → số nơi dùng), title: ... } và tên đang có trong danh mục.
function collect({ app, records }) {
  const use = { dept: new Map(), title: new Map() }, add = (k, v, n = 1) => { if (typeof v === 'string' && v.trim()) use[k].set(v, (use[k].get(v) || 0) + n); }, list = (v) => (Array.isArray(v) ? v : []), types = list(app.positionTypes).filter(t => !t?.builtin);
  for (const u of [...list(app.users), ...list(app.employeeProfiles)]) for (const p of [u, ...list(u?.secondaryPositions)]) { add('dept', p?.dept); add('title', p?.jobTitle); }
  for (const v of list(app.orgChartVersions)) for (const n of list(v?.nodes)) { add('dept', n.departmentRef); add('title', n.jobTitle); }
  for (const { collection, fields } of DEPT_FIELD_COLLECTIONS) for (const r of records[collection] || []) { for (const f of fields) add('dept', r[f]); if (collection === 'hrProcesses') add('title', r.employeeJobTitle); }
  const cat = { dept: [...names(app.depts), ...names(app.stores), ...types.flatMap(t => names(t.locations))], title: [...names(app.jobTitles), ...names(app.storeJobTitles), ...types.flatMap(t => names(t.jobTitles))] };
  for (const k of ['dept', 'title']) cat[k].forEach(n => add(k, n, 0)); return { use, cat };
}
// Các nhóm tên trùng. Giữ: tên người chạy chọn → tên có trong danh mục, dùng nhiều nhất → tên dùng nhiều nhất.
function plan(data, keep = []) {
  const { use, cat } = collect(data), groups = []; for (const kind of ['dept', 'title']) {
    const by = new Map(); for (const [name, n] of use[kind]) by.set(keyOf(name), [...(by.get(keyOf(name)) || []), { name, used: n, inCatalog: cat[kind].includes(name) }]);
    for (const [key, l] of by) {
      if (l.length < 2) continue; const asked = keep.find(k => keyOf(k) === key), right = asked || [...l].sort((a, b) => b.inCatalog - a.inCatalog || b.used - a.used || a.name.localeCompare(b.name, 'vi'))[0].name; groups.push({ kind, right, asked: !!asked, names: l, block: kind === 'dept' ? clash(data, l.map(x => x.name)) : [], lost: kind === 'dept' ? [...KEYED_MAPS.filter(k => l.filter(x => data.app[k] && x.name in data.app[k]).length > 1), ...new Set(l.filter(x => x.name !== right).flatMap(x => sharedRules(x.name, right).filter(([k, , fix]) => data.app[k] && fix(data.app[k]) !== data.app[k]).map(r => r[1])))] : [] });
    }
  }
  return groups.sort((a, b) => a.kind.localeCompare(b.kind) || a.right.localeCompare(b.right, 'vi'));
}
// Hai cách viết đều có phiếu trong cùng một kỳ, hoặc nằm ở cả danh mục phòng ban lẫn siêu thị: không tự gộp.
function clash({ app, records }, variants) {
  const out = [], inD = names(app.depts).some(n => variants.includes(n)), inS = names(app.stores).some(n => variants.includes(n)); if (inD && inS) out.push('có ở cả danh mục Phòng Ban và Siêu Thị');
  for (const k of ['uniformRegistrations', 'vppRegistrations', 'budgetEntries']) { const at = new Map(); for (const r of records[k] || []) if (r.periodId && variants.includes(r.dept)) at.set(r.periodId, new Set([...(at.get(r.periodId) || []), r.dept])); const n = [...at.values()].filter(s => s.size > 1).length; if (n) out.push(`${n} kỳ có phiếu ở cả hai cách viết (${{ uniformRegistrations: 'đồng phục', vppRegistrations: 'văn phòng phẩm', budgetEntries: 'ngân sách' }[k]})`); }
  const twice = (l) => new Set((l || []).filter(x => variants.includes(x?.dept)).map(x => x.dept)).size > 1, split = (records.uniformPeriods || []).filter(p => twice(p.allocations)).length; if (split) out.push(`${split} kỳ đồng phục đã phân bổ cho cả hai cách viết`);
  const goods = new Map(); for (const t of records.shelfStockThresholds || []) if (variants.includes(t.dept)) { const k = [t.maHang, t.maVach, t.category].map(x => x || '').join('|'); goods.set(k, new Set([...(goods.get(k) || []), t.dept])); } const same = [...goods.values()].filter(s => s.size > 1).length; if (same) out.push(`${same} mặt hàng có ngưỡng tồn ở cả hai cách viết`);
  return out;
}
// Vị trí giống hệt nhau trong cùng một phòng của cây đang áp dụng (sau khi quy tên): cần gộp tay ở Cơ Cấu Tổ Chức.
function twins({ app }) {
  const v = (app.orgChartVersions || []).find(x => x?.status === 'APPLIED'); if (!v) return []; const by = new Map(), nameOf = new Map((v.nodes || []).map(n => [n.nodeId, n.nodeName || n.departmentRef || '']));
  for (const n of v.nodes || []) if (n.nodeType === 'POSITION') { const k = `${n.parentNodeId}|${keyOf(n.jobTitle)}`; by.set(k, [...(by.get(k) || []), n]); }
  return [...by.values()].filter(l => l.length > 1).map(l => ({ title: l[0].jobTitle, dept: nameOf.get(l[0].parentNodeId) || '', people: l.map(n => (app.employeeProfiles || []).filter(p => p?.positionKey === n.positionKey && p.status !== 'INACTIVE').length) }));
}

async function main(argv = process.argv.slice(2), log = console.log) {
  for (const f of ['--giu', '--chi']) argv.forEach((a, i) => { if (a === f && (!String(argv[i + 1] || '').trim() || String(argv[i + 1]).startsWith('--'))) throw new Error(`${f} phải kèm một tên đặt trong dấu ngoặc kép`); });
  const all = (flag) => argv.flatMap((a, i) => (a === flag && argv[i + 1] ? [String(argv[i + 1]).trim()] : [])), confirm = argv.includes('--confirm'), keep = all('--giu'), only = all('--chi'), data = await load(), known = collect(data).use;
  const bad = [...keep, ...only].filter(k => !['dept', 'title'].some(x => [...known[x].keys()].some(n => keyOf(n) === keyOf(k)))); if (bad.length) throw new Error(`Không tìm thấy tên nào giống: ${bad.map(b => `"${b}"`).join(', ')}`);
  const groups = plan(data, keep), want = (g) => !only.length || only.some(o => keyOf(o) === keyOf(g.right)), same = twins(data); if (!groups.length) log('✅ Không có phòng ban, siêu thị, chức danh nào bị viết nhiều cách.'); else log(`Có ${groups.length} tên bị viết nhiều cách:`);
  for (const g of groups) { log(`\n[${KIND[g.kind]}] giữ "${g.right}"${g.asked ? ' (bạn chọn)' : ''}${want(g) ? '' : ' (không nằm trong --chi, bỏ qua)'}`); for (const n of g.names) log(`  - "${n.name}": ${n.used} nơi dùng${n.inCatalog ? ', có trong danh mục' : ', không có trong danh mục'}${n.name === g.right ? '  ← giữ' : ''}`); if (g.lost.length) log(`  ⚠️ Cả hai cách viết đều có cấu hình riêng, sẽ giữ bản của tên được giữ: ${g.lost.join(', ')}`); if (g.block.length) log(`  ⛔ Không tự gộp: ${g.block.join('; ')}`); }
  if (same.length) { log(`\n${same.length} vị trí bị lặp trong cùng một phòng ở Cơ Cấu Tổ Chức đang áp dụng. Cần gộp tay: chuyển người sang một vị trí rồi xoá vị trí còn lại.`); for (const x of same) log(`  - "${x.title}" ở ${x.dept || 'gốc'}: ${x.people.map(n => `${n} người`).join(' và ')}`); }
  const todo = groups.filter(g => want(g) && !g.block.length); if (!todo.length) return groups; if (!confirm) { log('\nChưa ghi gì. Thêm --confirm để gộp. Nhớ sao lưu CSDL trước.'); return groups; }
  const { insertSystemLog } = require('../lib/systemLogStore'); let n = 0;
  for (const g of todo) for (const x of g.names) if (x.name !== g.right) { const r = await mergeName(g.kind, x.name, g.right); n++; log(`✅ "${x.name}" → "${g.right}"${r.warnings.length ? `\n   ⚠️ ${r.warnings.join('\n   ⚠️ ')}` : ''}`); await insertSystemLog({ username: 'system', fullName: 'Script gộp tên trùng', ipAddress: '', module: 'CONFIG', actionType: 'CATALOG_MERGE_NAME', targetObject: g.kind, description: `Gộp cách viết: "${x.name}" → "${g.right}"${r.dropped.length ? `. Bỏ cấu hình riêng của tên cũ: ${r.dropped.join(', ')}` : ''}`, status: 'SUCCESS' }).catch(e => log(`   (Không ghi được nhật ký: ${e.message})`)); }
  log(`\nĐã gộp ${n} cách viết. Chạy lại lệnh không có --confirm để kiểm tra, rồi pm2 restart.`); return groups;
}
module.exports = { main, plan, collect, twins };
if (require.main === module) main().then(() => process.exit(0), err => { console.error('⛔', err.message); process.exit(1); });
