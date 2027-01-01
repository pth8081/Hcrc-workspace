// jobs/flowApproverGone.js — v33.19: người duyệt công phép, làm thêm, KPI vừa nghỉ, bị khoá hoặc xoá tài khoản thì báo quản trị viên trong ứng dụng.
// Quét 10 phút một lần, mỗi chỗ thiếu chỉ báo một lần; khai lại xong mà sau này thiếu tiếp thì báo lại. Email hằng ngày do jobs/workflowApproverGapAudit.js gửi chung.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const gap = require('../lib/flowApproverGap');
const flow = require('../lib/attendanceFlow');
const kpiFlow = require('../lib/kpiFlow');
const period = require('../lib/kpiPeriod');

let running = false;
async function checkFlowApproverGone() {
  if (running) return 0;
  running = true;
  try {
    const keys = ['users', 'employeeProfiles', flow.CONFIG_KEY, kpiFlow.CONFIG_KEY, period.CONFIG_KEY, require('../lib/kpiStoreCare').CONFIG_KEY], values = await Promise.all(keys.map(k => getAppDataValue(k))), appData = Object.fromEntries(keys.map((k, i) => [k, values[i]]));
    const found = gap.scan(appData), now = found.map(gap.keyOf); let fresh = [];
    const known = (await getAppDataValue(gap.STATE_KEY))?.gone || [];
    if (known.length === now.length && now.every(k => known.includes(k))) return 0;
    if (!gap.adminsOf(appData.users).length) return 0; // chưa có ai nhận: để lần sau
    await setAppDataValueIfMissing(gap.STATE_KEY, {});
    await withLockedAppDataValue(gap.STATE_KEY, (cur) => { const old = new Set(cur?.gone || []); fresh = found.filter(f => !old.has(gap.keyOf(f))); return { ...cur, gone: now }; });
    if (!fresh.length) return 0;
    const lines = fresh.slice(0, 3).map(f => `${f.scopeLabel}, ${f.stepName}: ${f.reason}`), more = fresh.length > 3 ? ` Và ${fresh.length - 3} chỗ khác.` : '';
    await gap.tellAdmins(appData.users, `⚠️ Thiếu người duyệt: ${fresh.length} chỗ trong quy trình công phép, làm thêm, KPI`, `${lines.map(l => (l.length > 120 ? `${l.slice(0, 119)}…` : l)).join(' • ')}${more} Xem đủ ở Hệ Thống → Audit Quy Trình.`);
    return fresh.length;
  } catch (err) { console.error('⛔ jobs/flowApproverGone:', err.message); return 0; } finally { running = false; }
}
module.exports = { checkFlowApproverGone };
