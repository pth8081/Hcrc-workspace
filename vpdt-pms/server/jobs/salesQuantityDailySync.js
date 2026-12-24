// jobs/salesQuantityDailySync.js — Lưu số bán BRGMART của từng ngày ĐÃ QUA vào dbo.SalesQuantityDaily. Lần đầu tự lấy bù
// 30 ngày (gần nhất trước, mỗi lượt tối đa DAYS_PER_RUN ngày để không dồn yêu cầu sang đối tác), sau đó mỗi ngày lấy thêm hôm
// qua. Chỉ chạy ở tiến trình lập lịch (server.js, 5 phút/lần); không có gì cần lấy thì chỉ tốn 1 câu SELECT nhỏ.
const { fetchSalesQuantityReport, SalesQuantityApiAuthError, SALES_QTY_FIELDS } = require('../lib/salesQuantityApiClient');
const { getCompletedDays, saveDailySales, deleteDailySalesBefore, DONE_MARK } = require('../lib/salesQuantityDailyStore');
const { assertSafeExternalUrl } = require('../lib/ssrfGuard');
const { resolveInventoryApiCreds } = require('./inventorySync');
const { shiftDay, localIsoDate, HISTORY_DAYS } = require('../lib/shelfPriorSales');

const DAYS_PER_RUN = 2;
const KEEP_DAYS = 62;
const SETTLED_HOUR = 6; // lấy trước 6h sáng hôm sau thì siêu thị có thể chưa chốt xong ngày: lấy lại 1 lần
const RETRY_MS = 30 * 60 * 1000;
const EMPTY_RETRY_MS = 6 * 60 * 60 * 1000;

let running = false;
let pausedUntil = 0;
const dayRetryAt = new Map(); // ngày -> lúc được thử lại
let cleanedOn = '';

function isSettled(day, fetchedAt) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(fetchedAt) >= new Date(y, m - 1, d + 1, SETTLED_HOUR);
}

async function syncDailySalesHistory() {
  if (running || Date.now() < pausedUntil) return { skipped: true };
  running = true;
  let saved = 0;
  try {
    const now = new Date();
    const today = localIsoDate(now);
    const done = await getCompletedDays(shiftDay(today, -HISTORY_DAYS), shiftDay(today, -1));
    if (!done) return { skipped: true }; // chưa chạy schema.sql
    const need = [];
    for (let i = 1; i <= HISTORY_DAYS; i++) {
      const day = shiftDay(today, -i);
      const ok = done.has(day) && (isSettled(day, done.get(day)) || !isSettled(day, now));
      if (!ok && !((dayRetryAt.get(day) || 0) > Date.now())) need.push(day);
    }
    if (cleanedOn !== today) { await deleteDailySalesBefore(shiftDay(today, -KEEP_DAYS)); cleanedOn = today; dayRetryAt.clear(); }
    if (!need.length) return { saved };
    const creds = await resolveInventoryApiCreds();
    if (!creds) return { skipped: true };
    if (creds.source === 'ui') await assertSafeExternalUrl(creds.baseUrl, { allowPrivateRanges: true });
    for (const day of need.slice(0, DAYS_PER_RUN)) {
      const { rows } = await fetchSalesQuantityReport({ baseUrl: creds.baseUrl, apiKey: creds.apiKey, dateFrom: day, dateTo: day, pageSize: 1000, fields: SALES_QTY_FIELDS });
      const byMaDiem = {};
      for (const row of rows) {
        const maDiem = row && row.maDiem ? String(row.maDiem).slice(0, 50) : '';
        const maHang = row && row.maHang ? String(row.maHang) : '';
        if (!maDiem || !maHang || maDiem === DONE_MARK) continue;
        const m = (byMaDiem[maDiem] ||= {});
        m[maHang] = (m[maHang] || 0) + (Number(row.soLuongBan) || 0);
      }
      // Đối tác trả rỗng cả khi họ gặp sự cố: không ghi là đã đủ, để lượt sau thử lại, làm tiếp ngày khác.
      if (!Object.keys(byMaDiem).length) { dayRetryAt.set(day, Date.now() + EMPTY_RETRY_MS); continue; }
      await saveDailySales(day, byMaDiem, new Date());
      saved++;
      console.log(`✅ jobs/salesQuantityDailySync: đã lưu số bán ngày ${day} (${Object.keys(byMaDiem).length} siêu thị).`);
    }
    return { saved };
  } catch (err) {
    pausedUntil = Date.now() + RETRY_MS;
    console.error(`⛔ jobs/salesQuantityDailySync: ${err instanceof SalesQuantityApiAuthError ? 'BRGMART từ chối quyền lấy số bán' : 'lỗi lấy số bán ngày cũ'}, thử lại sau 30 phút —`, err.message);
    return { saved, error: err.message };
  } finally {
    running = false;
  }
}

module.exports = { syncDailySalesHistory };
