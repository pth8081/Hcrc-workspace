// Script CHỈ ĐỌC: liệt kê nhân viên chưa dùng được Công & Phép hoặc Đánh Giá KPI dù đã có quyền truy cập module, và lý do.
//
// Chạy (từ thư mục server/):
//   node scripts/check-hr-readiness.js            -> đếm theo từng lý do, kèm tối đa 20 người mỗi mục
//   node scripts/check-hr-readiness.js --all      -> liệt kê đủ
'use strict';
const { getAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const { hasModuleAccessServer, isManagerOf } = require('../lib/recordViewScope');
const { queryAttendance } = require('../lib/attendanceStore');
const { localDateStr } = require('../lib/attendance');
const flow = require('../lib/attendanceFlow');
const kpiFlow = require('../lib/kpiFlow');
const kpi = require('../lib/kpiReview');
const period = require('../lib/kpiPeriod');
const gap = require('../lib/flowApproverGap');

function check({ users, profiles, balances, leaveFlow, kpiFlowConfig, kpiConfig, periods, leaves, explains, swaps, kpiCare }, now = new Date()) {
  const out = new Map(), add = (reason, u, extra) => { if (!out.has(reason)) out.set(reason, []); out.get(reason).push(`${u.username} — ${u.name || ''} | ${u.dept || '(chưa có đơn vị)'}${extra ? ` | ${extra}` : ''}`); };
  const active = (users || []).filter(u => u.active !== false && !u.perms?.admin), byUser = new Map();
  for (const p of profiles || []) if (p.username && (!byUser.has(p.username) || p.status === 'ACTIVE')) byUser.set(p.username, p);
  // v33.25: cấu hình người đánh giá KPI chỉ còn ở module Đánh Giá KPI.
  for (const u of users || []) if (u.active !== false && (u.perms?.kpiFlowConfigManage || u.perms?.orgChartManage) && !hasModuleAccessServer(u, 'kpiReview')) add('Có quyền cấu hình KPI nhưng chưa vào được module Đánh Giá KPI: cấp quyền truy cập ở Phân Quyền', u);
  const year = now.getFullYear(), hasBalance = new Set((balances || []).filter(b => Number(b.year) === year).map(b => b.employeeCode));
  const ctx = flow.context(leaveFlow, users || []), steps = flow.newApproval('LEAVE', ctx.config), kctx = kpiFlow.context(kpiFlowConfig, users || [], { saved: kpiCare });
  for (const u of users || []) if (u.active !== false && byUser.get(u.username)?.status === 'INACTIVE') add('ĐÃ NGHỈ VIỆC nhưng tài khoản còn đăng nhập được: khoá ở Quản Trị, hoặc Tái Tuyển nếu đang làm lại', u, byUser.get(u.username).employeeCode);
  for (const u of active) {
    const att = hasModuleAccessServer(u, 'hrAttendance'), rev = hasModuleAccessServer(u, 'kpiReview'), p = byUser.get(u.username);
    if (!att) add('Module Công & Phép đang tắt ở Phân Quyền', u);
    if (!rev) add('Module Đánh Giá KPI đang tắt ở Phân Quyền', u);
    if (!att && !rev) continue;
    if (!p) { add('Tài khoản chưa gắn hồ sơ nhân viên: vào Hồ Sơ Nhân Sự, bấm Hồ Sơ Chưa Liên Kết', u); continue; }
    if (!['ACTIVE', 'ON_LEAVE'].includes(p.status)) add('Hồ sơ nhân viên chưa ở trạng thái đang làm việc', u, `${p.employeeCode} ${p.status || ''}`);
    if (att && !hasBalance.has(p.employeeCode)) add(`Chưa có quỹ phép năm ${year}: không đăng ký phép năm được`, u, p.employeeCode);
    if (att && !flow.waiting(u, steps, ctx).usernames.length) add('Đơn Công & Phép chưa có ai duyệt', u, p.employeeCode);
    if (rev && !flow.planOf(u, kctx).steps.some(s => s.users.length || s.paper)) add('KPI chưa có quản lý đánh giá', u, p.employeeCode);
  }
  // v33.28 bỏ quyền Duyệt Đơn Nghỉ Phép và Duyệt Đổi Ca: ai chưa có tên trong Quy Trình Duyệt của những người mình đang duyệt thì hết duyệt được.
  const inFlow = (boss, person) => flow.planOf(person, ctx).steps.some(s => s.users.some(x => x.username === boss.username));
  const working = (users || []).filter(x => x.active !== false && ['ACTIVE', 'ON_LEAVE'].includes(byUser.get(x.username)?.status));
  for (const u of (users || []).filter(x => x.active !== false && !flow.isHr(x) && (x.perms?.hrLeaveApprove || x.perms?.hrShiftSwapApprove))) {
    const staff = working.filter(x => x.username !== u.username && ((u.perms.hrLeaveApprove && isManagerOf(u.username, x.username, users)) || (u.perms.hrShiftSwapApprove && x.posType === 'STORE' && x.dept === u.dept)));
    const lost = staff.filter(x => !inFlow(u, x));
    if (lost.length) add('Đang duyệt công phép bằng quyền cũ (bỏ ở v33.28) mà chưa có tên trong Quy Trình Duyệt: thêm vào quy trình trước khi cập nhật', u, `${lost.length} người: ${lost.slice(0, 5).map(x => x.username).join(', ')}${lost.length > 5 ? '...' : ''}`);
  }
  const month = `${year}-${String(now.getMonth() + 1).padStart(2, '0')}`, general = [];
  // Từ v33.21: bước đã khai mà không còn ai duyệt thì bị chặn gửi, kể cả Quản Trị. Xét đúng luật của từng loại phiếu; KPI theo mọi kỳ chưa khoá (đầu tháng thường chấm kỳ tháng trước), tháng này chưa có kỳ thì xét cả cấu hình chung.
  const ctxs = new Map(), ctxOf = (p) => { if (!ctxs.has(p)) ctxs.set(p, kpiFlow.context(p.flow, users, { saved: kpiCare, at: require('../lib/kpiEvents').rangeOf(p.month).to })); return ctxs.get(p); };
  const resigned = gap.resignedOf(profiles), FORMS = { LEAVE: 'đơn nghỉ', EXPLAIN: 'giải trình, đi muộn về sớm', OVERTIME: 'đơn làm thêm' };
  for (const u of (users || []).filter(x => x.active !== false && ['ACTIVE', 'ON_LEAVE'].includes(byUser.get(x.username)?.status))) {
    const by = new Map(), put = (label, l) => { if (!l.length) return; const t = l.join('. '); by.set(t, [...(by.get(t) || []), label]); }, code = byUser.get(u.username).employeeCode;
    if (hasModuleAccessServer(u, 'hrAttendance')) for (const [k, label] of Object.entries(FORMS)) { const s = ctx.config.steps[k]; put(label, gap.gapsOf(u, ctx, { managers: s.step1, hr: s.step2, resigned })); }
    for (const [t, labels] of by) add('KHÔNG GỬI ĐƯỢC phiếu Công & Phép: có bước không còn người duyệt', u, `${code} | ${labels.join(', ')} | ${t}`);
    if (!hasModuleAccessServer(u, 'kpiReview')) continue;
    const block = period.blockOf(u), live = period.listOf(periods).filter(p => p.block === block && p.status !== 'LOCKED'), mine = live.filter(p => period.covers(p, u.dept || '')), kpiBy = new Map();
    for (const [label, c] of [...mine.map(p => [`kỳ ${period.vnMonth(p.month)}`, ctxOf(p)]), ...(live.some(p => p.month === month) ? [] : [['cấu hình chung', kctx]])]) { const t = gap.gapsOf(u, c, { kpi: true, resigned }).join('. '); if (t) kpiBy.set(t, [...(kpiBy.get(t) || []), label]); }
    for (const [t, labels] of kpiBy) add('KHÔNG GỬI ĐƯỢC phiếu KPI: có cấp không còn người đánh giá', u, `${code} | ${labels.join(', ')} | ${t}`);
  }
  const everyone = (users || []).filter(u => u.active !== false); // Quản Trị cũng có thể giữ quyền Nhân Sự
  if (!everyone.some(u => flow.isHr(u) && flow.canOpenApprove(u))) general.push('Chưa có ai giữ quyền Quản Lý Chấm Công & Phép Năm: đơn không qua được bước Nhân Sự.');
  const old = (leaves || []).filter(l => l.status === 'PENDING' && !l.approval).length, oldEx = (explains || []).filter(r => r.explain?.status === 'PENDING' && !r.explain.approval).length, swapping = (swaps || []).filter(s => s.status === 'PENDING').length;
  if (swapping) general.push(`Còn ${swapping} yêu cầu đổi ca đang chờ: sau khi lên v33.28 do quản lý trong Quy Trình Duyệt hoặc Nhân Sự duyệt.`);
  if (old || oldEx) general.push(`Còn ${old} đơn nghỉ và ${oldEx} giải trình nộp theo cách cũ đang chờ: quản lý trong Quy Trình Duyệt hoặc Nhân Sự duyệt một lần là xong.`);
  if (!everyone.some(u => kpiFlow.isManager(u))) general.push('Chưa có ai giữ quyền KPI: Quản Lý: phiếu KPI không chốt được.');
  if (!kpi.resolveConfig(kpiConfig).open) general.push('KPI chưa mở cho nhân viên ở Cấu Hình KPI.');
  for (const b of ['HO', 'STORE']) if (period.find(periods, month, b)?.status !== 'OPEN') general.push(`Chưa mở kỳ KPI tháng ${period.vnMonth(month)} của ${period.BLOCKS[b]}.`);
  return { total: active.length, people: out, general };
}

async function main() {
  const all = process.argv.includes('--all');
  const [users, profiles, balances, leaveFlow, kpiFlowConfig, kpiConfig, periods, leaves, explains, swaps, kpiCare] = await Promise.all([getAppDataValue('users'), getAppDataValue('employeeProfiles'), getAllForCollection('leaveBalances'), getAppDataValue(flow.CONFIG_KEY), getAppDataValue(kpiFlow.CONFIG_KEY), getAppDataValue(kpi.CONFIG_KEY), getAppDataValue(period.CONFIG_KEY), getAllForCollection('leaveRequests'), queryAttendance({ from: localDateStr(new Date(Date.now() - 62 * 86400000)), pendingOnly: true }).catch(err => { console.error('⚠️ Chưa đếm được giải trình nộp theo cách cũ:', err.message); return []; }), getAllForCollection('shiftSwapRequests'), getAppDataValue(require('../lib/kpiStoreCare').CONFIG_KEY)]);
  const r = check({ users, profiles, balances, leaveFlow, kpiFlowConfig, kpiConfig, periods, leaves, explains, swaps, kpiCare });
  console.log(`Đã xét ${r.total} tài khoản đang hoạt động (không tính Quản Trị).`);
  if (r.general.length) console.log(`\n=== Việc chung cần làm\n${r.general.map(x => `- ${x}`).join('\n')}`);
  for (const [reason, list] of r.people) {
    console.log(`\n=== ${reason}: ${list.length} người`);
    console.log((all ? list : list.slice(0, 20)).map(x => `  ${x}`).join('\n'));
    if (!all && list.length > 20) console.log(`  ... còn ${list.length - 20} người, thêm --all để xem đủ`);
  }
  if (!r.people.size && !r.general.length) console.log('Mọi tài khoản đều dùng được.');
  return 0;
}
if (require.main === module) main().then(c => process.exit(c)).catch(err => { console.error('⛔', err.message); process.exit(1); });
module.exports = { check };
