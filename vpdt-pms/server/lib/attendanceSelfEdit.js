// lib/attendanceSelfEdit.js — v33.15: người có quyền "Tự Sửa Công Của Mình" (hrAttendanceSelfEdit) sửa công của chính mình thì báo cho người duyệt công của họ
// và những người Quản Lý Chấm Công khác, đồng thời ghi nhật ký. Chưa có quyền thì bị chặn ở lib/attendance.js assertMayEditOwn().
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
const { randomUUID } = require('crypto');
const { notifyUsers } = require('./notifications');
const { insertSystemLog } = require('./systemLogStore');
const flow = require('./attendanceFlow');

// Danh sách để Nhân Sự xem lại (Quản Lý → ⚠️ Cảnh Báo Sửa Công). Không xoá tay được; quá MAX dòng thì bỏ dòng cũ nhất đã xem.
const ALERTS_KEY = 'attendanceSelfEditAlerts', MAX_ALERTS = 3000;
async function saveAlert(user, dept, target, what) {
  const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  await setAppDataValueIfMissing(ALERTS_KEY, []);
  await withLockedAppDataValue(ALERTS_KEY, (cur) => {
    const list = [...(Array.isArray(cur) ? cur : []), { id: randomUUID(), day, time, username: user.username, name: user.name || user.username, dept: dept || '', target: String(target), what: String(what).slice(0, 500), seen: null }];
    while (list.length > MAX_ALERTS) { const i = list.findIndex(x => x.seen); if (i < 0) break; list.splice(i, 1); }
    return list;
  });
}
async function warnSelfEdit(req, users, workDate, what) {
  const user = req.freshUser, day = `${/^\d{4}$/.test(workDate) ? 'năm' : 'ngày'} ${String(workDate).split('-').reverse().join('/')}`, name = user.name || user.username;
  insertSystemLog({ username: user.username, fullName: user.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType: 'ATTENDANCE_SELF_EDIT', targetObject: `${user.username} ${workDate}`, description: `Tự sửa công, phép của mình ${day}: ${what}`.slice(0, 900), status: 'SUCCESS' })
    .catch(e => console.error('Lỗi ghi nhật ký hệ thống (tự sửa công):', e.message));
  await saveAlert(user, user.dept, workDate, what).catch(e => console.error('⛔ Tự sửa công: không lưu được cảnh báo —', e.message));
  try { // lỗi thông báo không làm hỏng việc sửa công đã lưu
    const ctx = flow.context(await getAppDataValue(flow.CONFIG_KEY), users);
    const managers = flow.planOf((users || []).find(u => u.username === user.username) || user, ctx).steps.flatMap(s => s.users.map(u => u.username));
    const hr = (users || []).filter(u => u.active !== false && u.perms?.hrAttendanceManage).map(u => u.username);
    const to = [...new Set([...managers, ...hr])].filter(u => u !== user.username);
    if (to.length) await notifyUsers(to, 'EXPLAIN', '⚠️ Tự sửa công, phép của mình', `${name}: ${day}, ${what}. Vui lòng kiểm tra lại.`, '/hrAttendance');
  } catch (e) { console.error('⛔ Tự sửa công: không gửi được cảnh báo —', e.message); }
}
module.exports = { warnSelfEdit, ALERTS_KEY };
