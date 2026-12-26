// lib/attendanceSource.js — Kết nối CHỈ ĐỌC tới CSDL máy chấm công của đối tác (view mặc định dbo.vw_ATTLOG_HR, mỗi dòng = 1 lần
// chấm). Cấu hình lưu ở AppData 'attendanceSourceConfig', mật khẩu mã hoá, không bao giờ trả về client.
const { sql } = require('../db');
const { encryptSecret, decryptSecret } = require('./emailCrypto');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');
const { HttpError } = require('./httpErrors');

const CONFIG_KEY = 'attendanceSourceConfig';
const DEFAULT_CONFIG = {
  enabled: false, encrypt: false, host: '', port: 1433, database: '', user: '', passwordEnc: null, syncFrom: '', archiveFrom: '',
  view: 'dbo.vw_ATTLOG_HR', colStore: 'StoreCode', colEmployee: 'EmployeeCode', colTime: 'PunchTime', colStatus: 'MappingStatus'
};
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const VIEW_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}(\.[A-Za-z_][A-Za-z0-9_]{0,127}){0,1}$/;
const quote = (name) => name.split('.').map(p => `[${p}]`).join('.');

async function getSourceConfig() {
  return { ...DEFAULT_CONFIG, ...((await getAppDataValue(CONFIG_KEY)) || {}) };
}
function sanitizeSourceConfig(cfg) {
  const { passwordEnc, ...rest } = cfg;
  return { ...rest, hasPassword: !!passwordEnc };
}

function buildSourceConfig(body, current, actor) {
  const text = (v, max) => String(v ?? '').trim().slice(0, max);
  const next = {
    ...current,
    enabled: body.enabled === true, encrypt: body.encrypt === true, host: text(body.host, 200), port: Number(body.port) || 1433,
    database: text(body.database, 128), user: text(body.user, 128), syncFrom: text(body.syncFrom, 10), archiveFrom: text(body.archiveFrom, 10),
    view: text(body.view, 260), colStore: text(body.colStore, 128), colEmployee: text(body.colEmployee, 128),
    colTime: text(body.colTime, 128), colStatus: text(body.colStatus, 128),
    updatedBy: actor, updatedAt: new Date().toISOString()
  };
  if (!next.host || !next.database || !next.user) throw new HttpError(400, 'Vui lòng nhập đủ Máy Chủ, Tên CSDL và Tài Khoản');
  if (!Number.isInteger(next.port) || next.port < 1 || next.port > 65535) throw new HttpError(400, 'Cổng không hợp lệ');
  // Tên bảng/cột được ghép vào câu SQL nên chỉ nhận chữ, số, gạch dưới.
  if (!VIEW_RE.test(next.view)) throw new HttpError(400, 'Tên Bảng / View không hợp lệ (ví dụ dbo.vw_ATTLOG_HR)');
  for (const [k, label] of [['colStore', 'Mã Điểm'], ['colEmployee', 'Mã Nhân Viên'], ['colTime', 'Giờ Chấm']]) {
    if (!NAME_RE.test(next[k])) throw new HttpError(400, `Tên cột ${label} không hợp lệ`);
  }
  if (next.colStatus && !NAME_RE.test(next.colStatus)) throw new HttpError(400, 'Tên cột Trạng Thái không hợp lệ');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(next.syncFrom) || isNaN(new Date(next.syncFrom).getTime())) throw new HttpError(400, 'Vui lòng chọn Lấy Dữ Liệu Từ Ngày');
  if (next.archiveFrom && (!/^20\d{2}-\d{2}-\d{2}$/.test(next.archiveFrom) || isNaN(new Date(next.archiveFrom).getTime()))) throw new HttpError(400, 'Ngày bắt đầu lưu lượt chấm cũ không hợp lệ');
  const password = String(body.password || '');
  if (password) next.passwordEnc = encryptSecret(password);
  // Đổi máy chủ/tài khoản mà giữ mật khẩu cũ là gửi mật khẩu đó sang nơi khác: bắt nhập lại.
  else if (['host', 'port', 'user'].some(k => String(next[k]) !== String(current[k]))) next.passwordEnc = null;
  if (!next.passwordEnc) throw new HttpError(400, 'Vui lòng nhập Mật Khẩu');
  return next;
}
async function saveSourceConfig(body, actor) {
  await setAppDataValueIfMissing(CONFIG_KEY, {});
  let saved;
  await withLockedAppDataValue(CONFIG_KEY, (cur) => { saved = buildSourceConfig(body, { ...DEFAULT_CONFIG, ...(cur || {}) }, actor); return saved; });
  return saved;
}

// Mỗi lượt mở kết nối rồi đóng: job 10 phút/lần, không cần giữ kết nối tới máy chủ của đối tác.
async function withSourcePool(cfg, fn) {
  let password;
  try { password = decryptSecret(cfg.passwordEnc); } catch (err) { throw new HttpError(400, 'Không đọc được mật khẩu đã lưu — vui lòng nhập lại mật khẩu'); }
  const pool = new sql.ConnectionPool({
    server: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password,
    options: { encrypt: cfg.encrypt === true, trustServerCertificate: true },
    pool: { max: 2, min: 0 }, connectionTimeout: 15000, requestTimeout: 60000
  });
  pool.on('error', () => {});
  try {
    await pool.connect();
    return await fn(pool);
  } finally {
    await pool.close().catch(() => {});
  }
}

// Từng lượt chấm trong [fromDay, toDayExclusive), theo thứ tự thời gian. Gộp dòng lặp ngay ở câu SQL. Giờ trả về dạng chữ (giờ máy
// chấm công) để không bị đổi múi giờ.
async function fetchPunches(cfg, fromDay, toDayExclusive) {
  const emp = quote(cfg.colEmployee), store = quote(cfg.colStore), at = quote(cfg.colTime);
  const status = cfg.colStatus ? `MIN(CONVERT(nvarchar(200), ${quote(cfg.colStatus)}))` : "N''";
  return withSourcePool(cfg, async (pool) => {
    const result = await pool.request().input('from', sql.NVarChar(10), fromDay).input('to', sql.NVarChar(10), toDayExclusive).query(`
      SELECT CONVERT(nvarchar(50), ${emp}) AS EmployeeCode, CONVERT(nvarchar(50), ${store}) AS StoreCode,
             CONVERT(varchar(19), ${at}, 120) AS PunchAt, ${status} AS Status
      FROM ${quote(cfg.view)}
      WHERE ${at} >= CONVERT(datetime, @from, 120) AND ${at} < CONVERT(datetime, @to, 120)
      GROUP BY CONVERT(nvarchar(50), ${emp}), CONVERT(nvarchar(50), ${store}), CONVERT(varchar(19), ${at}, 120)
      ORDER BY PunchAt`);
    return result.recordset;
  });
}

module.exports = { CONFIG_KEY, getSourceConfig, sanitizeSourceConfig, buildSourceConfig, saveSourceConfig, fetchPunches };
