// jobs/profileAutoLink.js — v33.98: mỗi ngày một lượt, tự liên kết hồ sơ với tài khoản khi khớp chắc chắn, và báo Nhân Sự những hồ sơ cần xem tay (lib/profileLink.js). Mỗi hồ sơ chỉ báo một lần cho tới khi lý do thay đổi.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { hasModuleAccessServer } = require('../lib/recordViewScope');
const { notifyUsers } = require('../lib/notifications');
const profileLink = require('../lib/profileLink');
let running = false;
async function runProfileAutoLink(now = new Date()) {
  if (running) return null; running = true;
  try {
    const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`; if ((await getAppDataValue(profileLink.STATE_KEY))?.day === day) return null;
    let mine = false; await setAppDataValueIfMissing(profileLink.STATE_KEY, {}); await withLockedAppDataValue(profileLink.STATE_KEY, (cur) => { mine = cur?.day !== day; return mine ? { ...cur, day } : cur; }); if (!mine) return null; // nhiều tiến trình PM2: chỉ một nơi chạy
    const r = await profileLink.run(null), keys = r.hold.map(x => `${x.code}|${x.why}`); let fresh = []; await withLockedAppDataValue(profileLink.STATE_KEY, (cur) => { const told = new Set(cur?.told || []); fresh = r.hold.filter((x, i) => !told.has(keys[i])); return { ...cur, told: keys }; });
    const to = ((await getAppDataValue('users')) || []).filter(u => u.active !== false && u.perms?.hrProfileManage && hasModuleAccessServer(u, 'hrProfile')).map(u => u.username), title = [r.linked.length && `Đã tự liên kết ${r.linked.length} hồ sơ với tài khoản`, fresh.length && `${fresh.length} hồ sơ cần Nhân Sự xem`].filter(Boolean).join(', ');
    if (title) await notifyUsers(to, 'PROFILE_LINK', title, `${[...r.linked.map(x => `${x.code} ${x.name}${x.position ? ` (${x.position})` : ''}`), ...fresh.map(x => `${x.code} ${x.name}: ${x.why}`)].slice(0, 4).join(' • ')}. Xem đủ ở Hồ Sơ Nhân Sự → Quản Lý Hồ Sơ → Hồ Sơ Chưa Liên Kết.`, '/hrProfile'); return r;
    // Lỗi thì xoá dấu ngày để lượt sau chạy lại trong ngày.
  } catch (err) { console.error('⛔ jobs/profileAutoLink:', err.message); await withLockedAppDataValue(profileLink.STATE_KEY, (cur) => ({ ...cur, day: '' })).catch(() => {}); return null; } finally { running = false; }
}
module.exports = { runProfileAutoLink };
