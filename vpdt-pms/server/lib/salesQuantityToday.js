// lib/salesQuantityToday.js — Số bán HÔM NAY của 1 siêu thị theo mã hàng, làm mốc khi nhân viên đếm lại hàng.
// Trả null khi chưa có số hôm nay hoặc lỗi đọc: không được chặn việc ghi nhận.
const { getAppDataValueCached } = require('./appData');
const { getSalesQuantityMapForMaDiems } = require('./salesQuantitySnapshotStore');
const { localIsoDate } = require('./shelfRecordUpsert');

async function getTodaySalesByMaHang(dept) {
  try {
    const raw = ((await getAppDataValueCached('storeExternalCodes')) || {})[dept];
    const codes = [...new Set(String(raw || '').split(',').map(s => s.trim()).filter(Boolean))];
    if (!codes.length) return null;
    const map = await getSalesQuantityMapForMaDiems(codes);
    const today = localIsoDate(new Date());
    const entries = codes.map(c => map[c]).filter(e => e && e.fetchedAt && localIsoDate(new Date(e.fetchedAt)) === today);
    if (!entries.length) return null;
    const out = {};
    entries.forEach(e => Object.entries(e.byMaHang || {}).forEach(([ma, qty]) => { out[ma] = (out[ma] || 0) + qty; }));
    return out;
  } catch (err) {
    console.error('⛔ lib/salesQuantityToday: không đọc được số bán hôm nay —', err.message);
    return null;
  }
}

module.exports = { getTodaySalesByMaHang };
