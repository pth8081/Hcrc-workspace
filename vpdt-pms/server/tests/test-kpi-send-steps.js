// tests/test-kpi-send-steps.js — v33.17: chỉ cấp quản lý cuối gửi Nhân Sự; cấp trước chỉ xác nhận đánh giá xong; Nhân Sự không xác nhận sớm được. Logic THẬT, không CSDL.
'use strict';
const assert = require('assert'), kpi = require('../lib/kpiReview'), flow = require('../lib/kpiFlow');
const U = (username, o = {}) => ({ username, name: `Tên ${username}`, dept: 'IT', posType: 'HO', jobTitle: 'x', active: true, perms: {}, ...o }), HR = { dept: 'NS', perms: { kpiManage: true } }, base = [U('nv'), U('a'), U('b'), U('c'), U('hr', HR), U('hr2', HR)];
// Bấm lần lượt theo order; ai chưa tới lượt thì máy chủ phải từ chối. → ['người:sendTo', ...]
function play(levels, order, { users = base, who = 'nv', passed = [], hr } = {}) {
  const ctx = flow.context({ deptRules: [{ id: 1, depts: ['IT'], levels: levels.map((l, i) => ({ id: `L${i}`, titles: [], usernames: l })), hr }], personRules: [], storeLevels: [] }, users), me = users.find(u => u.username === who), person = { user: me, dept: me.dept, jobTitle: 'x', block: 'HO' }, out = [];
  let r = { status: 'REVIEW', criteria: [{ id: 'k', name: 'k', weight: 100, self: 100 }], tasks: [], passed, log: [], scoredBy: passed.length ? 'a' : null, finalScore: passed.length ? 100 : null, plan: { status: 'OK' } };
  for (const n of order) {
    const u = users.find(x => x.username === n), t = kpi.turnOf(r, person, u, ctx), go = () => kpi.approve(r, person, u, ctx, {}, { grades: [] }, 't', { rows: [{ suggest: 100 }], overflow: 0 });
    if (!t) { assert.throws(go, /không chờ bạn/, n); out.push(`${n}:-`); continue; }
    r = go(); assert.strictEqual(r.log.at(-1).sendTo, t.sendTo, 'lịch sử khớp nút đã bấm'); assert.strictEqual(r.status, ['LEVEL', 'HR'].includes(t.sendTo) ? 'REVIEW' : 'DONE'); out.push(`${n}:${t.sendTo}${t.nextNames ? `>${t.nextNames.replace(/Tên /g, '')}` : ''}`);
  }
  return out.join(' ');
}
let ok = 0, bad = 0; const eq = (name, got, want) => { if (got === want) { ok++; console.log('PASS: ' + name); } else { bad++; console.log(`FAIL: ${name}\n  -> ${got}\n  !== ${want}`); } };
eq('Một cấp: gửi thẳng Nhân Sự, Nhân Sự không xác nhận sớm được', play([['a']], ['hr', 'a', 'hr']), 'hr:- a:HR hr:DONE');
eq('Ba cấp: hai cấp đầu chỉ xác nhận, cấp cuối mới gửi Nhân Sự', play([['a'], ['b'], ['c']], ['hr', 'b', 'a', 'hr', 'b', 'hr', 'c', 'hr']), 'hr:- b:- a:LEVEL>b hr:- b:LEVEL>c hr:- c:HR hr:DONE');
eq('Cấp cuối khoá tài khoản: cấp trước thành cấp cuối', play([['a'], ['b']], ['a', 'hr'], { users: base.map(u => (u.username === 'b' ? { ...u, active: false } : u)) }), 'a:HR hr:DONE');
eq('Một người giữ hai cấp cuối liền nhau: bấm một lần rồi gửi Nhân Sự', play([['b'], ['a'], ['a']], ['b', 'a', 'hr']), 'b:LEVEL>a a:HR hr:DONE');
eq('Phiếu đang chờ từ bản cũ đi tiếp đúng', play([['a'], ['b']], ['hr', 'b', 'hr2'], { passed: ['L0'] }), 'hr:- b:HR hr2:DONE');
// Quản lý cũng tự đánh giá như nhân viên; chuỗi đánh giá họ bắt đầu từ cấp ngay trên họ, họ không tự duyệt phiếu của mình.
eq('Quản lý cấp 1 được đánh giá: cấp 2 xác nhận, cấp 3 gửi Nhân Sự', play([['a'], ['b'], ['c']], ['a', 'hr', 'b', 'hr', 'c', 'hr'], { who: 'a' }), 'a:- hr:- b:LEVEL>c hr:- c:HR hr:DONE');
eq('Quản lý chỉ có một cấp trên: cấp đó gửi thẳng Nhân Sự', play([['a'], ['b']], ['a', 'hr', 'b', 'hr'], { who: 'a' }), 'a:- hr:- b:HR hr:DONE');
eq('Quản lý cấp cuối cũng là Nhân Sự: một lần bấm, ghi rõ là kiêm nhiệm', play([['a'], ['hr']], ['a', 'hr']), 'a:LEVEL>hr hr:BOTH');
// Chọn đích danh người xác nhận bước Nhân Sự (v33.18): theo người được chọn, không theo quyền.
const pick = (...usernames) => ({ usernames });
eq('Chọn người không có quyền KPI: người đó xác nhận, người có quyền mà không được chọn thì không', play([['a']], ['a', 'hr', 'c'], { hr: pick('c') }), 'a:HR hr:- c:DONE');
eq('Chọn nhiều người: ai trong số đó xác nhận cũng được', play([['a']], ['a', 'hr', 'b'], { hr: pick('c', 'b') }), 'a:HR hr:- b:DONE');
eq('Chọn theo chức danh của phòng Nhân Sự: trưởng phòng phòng khác cùng chức danh không tính', play([['a']], ['a', 'x', 'tn'], { hr: { dept: 'NS', titles: ['Trưởng phòng'] }, users: [...base, U('tn', { dept: 'NS', jobTitle: 'Trưởng phòng' }), U('x', { dept: 'KT', jobTitle: 'Trưởng phòng' })] }), 'a:HR x:- tn:DONE');
eq('Người được chọn đã khoá tài khoản: người có quyền làm thay, phiếu không treo', play([['a']], ['a', 'hr'], { hr: pick('c'), users: base.map(u => (u.username === 'c' ? { ...u, active: false } : u)) }), 'a:HR hr:DONE');
eq('Người được chọn bị khoá module Đánh Giá KPI: cũng như vậy', play([['a']], ['a', 'hr'], { hr: pick('c'), users: base.map(u => (u.username === 'c' ? { ...u, perms: { moduleAccess: { kpiReview: false } } } : u)) }), 'a:HR hr:DONE');
eq('Phiếu của chính người được chọn: người khác xác nhận', play([['a']], ['a', 'nv', 'hr'], { hr: pick('nv') }), 'a:HR nv:- hr:DONE');
eq('Không còn Nhân Sự nào khác: không ghi nhầm là Nhân Sự xác nhận', play([['a']], ['hr', 'a'], { who: 'hr', users: [U('a'), U('hr', { perms: { kpiManage: true } })] }), 'hr:- a:END');
const src = require('fs').readFileSync(require('path').join(__dirname, '../public/js/module-kpi.js'), 'utf8'); eq('Màn hình có đủ nút, dòng nhắc và chữ lịch sử cho mọi trường hợp', ['LEVEL', 'HR', 'DONE', 'BOTH', 'END'].filter(k => !(new RegExp(`(KPR_SEND\\.${k}\\b|\\n  ${k}: \\{ btn)`).test(src) && (src.match(new RegExp(`\\b${k}: ['\`]`, 'g')) || []).length >= 2)).join(), '');
console.log(`\n==== ${ok}/${ok + bad} scenario(s) passed ====`); process.exit(bad ? 1 : 0);
