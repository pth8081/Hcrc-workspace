// jobs/attendancePunchArchive.js — Lưu lượt chấm công gốc của những ngày CŨ vào HWS (lượt mới do jobs/attendanceClockSync.js lưu luôn khi lấy).
// Mỗi ngày một lần rà lại 31 ngày gần nhất (máy mất mạng gửi bù muộn), còn lại lấy lùi từng đoạn 7 ngày tới ngày đã chọn. Lỗi thì lượt sau làm tiếp
// từ chỗ dở. Chỉ lưu để tra cứu, không tính lại công.
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getSourceConfig, fetchPunches } = require('../lib/attendanceSource');
const { savePunches, getPunchStats } = require('../lib/attendancePunchStore');
const { localDateStr } = require('../lib/attendance');

const ARCHIVE_STATE_KEY = 'attendancePunchArchiveState';
const CHUNK_DAYS = 7;
const RECHECK_DAYS = 31;
const MAX_RUN_MS = 4 * 60 * 1000; // mỗi lượt 10 phút chỉ chạy chừng này, không dồn việc cho máy chủ của đối tác
const CLAIM_MS = 15 * 60 * 1000;

function addDays(day, n) { const [y, m, d] = day.split('-').map(Number); return localDateStr(new Date(y, m - 1, d + n)); }
const update = (patch) => withLockedAppDataValue(ARCHIVE_STATE_KEY, (cur) => ({ ...(cur || {}), ...patch }));

async function archiveOldPunches() {
  const cfg = await getSourceConfig();
  if (!cfg.enabled || !cfg.passwordEnc) return { skipped: true };
  const today = localDateStr(new Date()), target = cfg.archiveFrom && cfg.archiveFrom < cfg.syncFrom ? cfg.archiveFrom : cfg.syncFrom;
  const sourceKey = ['host', 'database', 'view', 'colStore', 'colEmployee', 'colTime'].map(k => cfg[k]).join('|');
  const isDone = (s) => s.sourceKey === sourceKey && s.recheckedDay === today && s.cursor && s.cursor <= target;
  if (isDone((await getAppDataValue(ARCHIVE_STATE_KEY)) || {})) return { done: true };
  await setAppDataValueIfMissing(ARCHIVE_STATE_KEY, {});
  let state = null;
  await withLockedAppDataValue(ARCHIVE_STATE_KEY, (cur) => {
    const s = cur || {};
    if (s.runningSince && Date.now() - s.runningSince < CLAIM_MS) return s;
    state = { ...s, runningSince: Date.now() };
    // Đổi nguồn, hoặc ngừng lấy quá lâu nên có khoảng trống: lấy lùi lại từ đầu (lượt đã có không ghi trùng).
    if (s.sourceKey !== sourceKey || !s.recheckedDay || s.recheckedDay < addDays(today, -RECHECK_DAYS)) Object.assign(state, { sourceKey, cursor: null, recheckedDay: null });
    return state;
  });
  if (!state) return { skipped: true };
  const startedAt = Date.now();
  let added = 0;
  const copy = async (from, toExclusive) => { added += await savePunches(await fetchPunches(cfg, from, toExclusive), from, toExclusive); await update({ runningSince: Date.now() }); };
  try {
    await getPunchStats(); // chưa có bảng (quên chạy schema.sql) thì dừng ở đây, khỏi hỏi đối tác vô ích
    const tomorrow = addDays(today, 1);
    if (state.recheckedDay !== today) {
      const first = [addDays(today, -RECHECK_DAYS), target].sort().at(-1);
      for (let to = tomorrow; to > first; to = addDays(to, -CHUNK_DAYS)) await copy([addDays(to, -CHUNK_DAYS), first].sort().at(-1), to);
      state.recheckedDay = today;
      if (!state.cursor || state.cursor > first) state.cursor = first;
      await update({ recheckedDay: today, cursor: state.cursor });
    }
    while (state.cursor > target && Date.now() - startedAt < MAX_RUN_MS) {
      const from = [addDays(state.cursor, -CHUNK_DAYS), target].sort().at(-1);
      await copy(from, state.cursor);
      state.cursor = from;
      await update({ cursor: from });
    }
    await update({ runningSince: null, error: null });
    return { ok: true, added, cursor: state.cursor, done: state.cursor <= target };
  } catch (err) {
    console.error('⛔ jobs/attendancePunchArchive: lỗi lưu lượt chấm gốc —', err.message);
    await update({ runningSince: null, error: err.message }).catch(() => {});
    return { ok: false, error: err.message };
  }
}

module.exports = { archiveOldPunches, ARCHIVE_STATE_KEY };
