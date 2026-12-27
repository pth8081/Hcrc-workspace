// lib/attendanceSelfEdit.js — v33.15: người có quyền "Tự Sửa Công Của Mình" (hrAttendanceSelfEdit) sửa công của chính mình thì báo cho người duyệt công của họ
// và những người Quản Lý Chấm Công khác, đồng thời ghi nhật ký. Chưa có quyền thì bị chặn ở lib/attendance.js assertMayEditOwn().
const { getAppDataValue } = require('./appData');
const { notifyUsers } = require('./notifications');
const { insertSystemLog } = require('./systemLogStore');
const flow = require('./attendanceFlow');

async function warnSelfEdit(req, users, workDate, what) {
  const user = req.freshUser, day = `${/^\d{4}$/.test(workDate) ? 'năm' : 'ngày'} ${String(workDate).split('-').reverse().join('/')}`, name = user.name || user.username;
  insertSystemLog({ username: user.username, fullName: user.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType: 'ATTENDANCE_SELF_EDIT', targetObject: `${user.username} ${workDate}`, description: `Tự sửa công, phép của mình ${day}: ${what}`.slice(0, 900), status: 'SUCCESS' })
    .catch(e => console.error('Lỗi ghi nhật ký hệ thống (tự sửa công):', e.message));
  try { // lỗi thông báo không làm hỏng việc sửa công đã lưu
    const ctx = flow.context(await getAppDataValue(flow.CONFIG_KEY), users);
    const managers = flow.planOf((users || []).find(u => u.username === user.username) || user, ctx).steps.flatMap(s => s.users.map(u => u.username));
    const hr = (users || []).filter(u => u.active !== false && u.perms?.hrAttendanceManage).map(u => u.username);
    const to = [...new Set([...managers, ...hr])].filter(u => u !== user.username);
    if (to.length) await notifyUsers(to, 'EXPLAIN', '⚠️ Tự sửa công, phép của mình', `${name}: ${day}, ${what}. Vui lòng kiểm tra lại.`, '/hrAttendance');
  } catch (e) { console.error('⛔ Tự sửa công: không gửi được cảnh báo —', e.message); }
}
module.exports = { warnSelfEdit };
