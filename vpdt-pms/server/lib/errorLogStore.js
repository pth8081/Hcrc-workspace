// lib/errorLogStore.js — Nhật ký LỖI HỆ THỐNG (dbo.ErrorLogs, 10/2026), cùng khuôn dbo.SystemLogs (xem
// lib/systemLogStore.js) nhưng lưu LỖI KỸ THUẬT (exception/crash/lỗi kết nối...) thay vì hành vi nghiệp
// vụ — khác hẳn về nội dung/nguồn ghi (server.js tự bọc console.error()/console.warn() + bắt
// uncaughtException/unhandledRejection + middleware lỗi Express cuối chuỗi, KHÔNG có route POST nào cho
// client tự ghi như /api/log — xem routes/errorLog.js). Yêu cầu người dùng: trước đây lỗi kỹ thuật CHỈ
// xem được qua `pm2 logs` trên máy chủ, nay tra cứu/lọc/xuất được ngay trên giao diện Hệ Thống > Log.
// require('../db') LƯỜI (gọi lại trong TỪNG hàm bên dưới, không destructure ở top-level module này) —
// phòng thủ thêm (defense-in-depth) sau lỗi thật production (12/2026, xem chú thích đầy đủ tại
// module.exports trong db.js): nếu db.js VẪN đang chạy dở khi module NÀY bị require() lồng vào giữa
// (dù db.js đã được vá đặt module.exports lên trước 2 console.warn()), require('../db') ở TOP-LEVEL
// CHỈ chạy ĐÚNG 1 LẦN — gọi lại bên trong mỗi hàm đảm bảo luôn lấy `module.exports` MỚI NHẤT của db.js
// (lúc đó chắc chắn đã chạy xong, vì Node cache module sau khi require() lần đầu hoàn tất), không bao
// giờ bị "chụp ảnh" bản dở/rỗng như hàm destructure ngoài top-level.
const { encryptLogField, decryptLogField } = require('./logCrypto');

// Cao hơn SystemLogs.RETENTION_KEEP (5000) một chút không cần thiết — cùng mức là đủ, tránh phình bảng
// vô hạn khi hệ thống đang gặp sự cố dồn dập (chính lúc cần log nhất cũng là lúc log sinh ra nhanh nhất).
const RETENTION_KEEP = 5000;

function clip(str, maxLen) {
  return typeof str === 'string' && str.length > maxLen ? str.slice(0, maxLen) : str;
}

function toEntry(row) {
  return {
    id: row.Id,
    timestamp: new Date(row.CreatedAt).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    level: row.Level,
    source: row.Source || '',
    message: row.Message,
    stack: row.Stack || '',
    username: row.Username || '',
    ipAddress: decryptLogField(row.IpAddress) || ''
  };
}

// insertErrorLog() PHẢI không bao giờ ném lỗi ra ngoài (caller — bọc console.error() toàn cục ở
// server.js — chỉ .catch() im lặng, không được phép tự gọi console.error() lần nữa vì sẽ ĐỆ QUY VÔ HẠN
// nếu chính CSDL đang là nguyên nhân gây lỗi/không kết nối được). Caller chịu trách nhiệm bọc try/catch
// hoặc .catch() quanh lời gọi này.
async function insertErrorLog({ level, message, stack, source, username, ipAddress }) {
  const { getPool, sql } = require('../db');
  const pool = await getPool();
  const encryptedIp = ipAddress ? encryptLogField(clip(ipAddress, 100)) : null;
  const result = await pool.request()
    .input('level', sql.NVarChar(20), clip(level, 20) || 'ERROR')
    .input('source', sql.NVarChar(200), clip(source, 200) || null)
    .input('message', sql.NVarChar(sql.MAX), clip(message, 8000) || '(không có nội dung)')
    .input('stack', sql.NVarChar(sql.MAX), stack || null)
    .input('username', sql.NVarChar(100), clip(username, 100) || null)
    .input('ipAddress', sql.NVarChar(300), clip(encryptedIp, 300) || null)
    .query(`
      INSERT INTO dbo.ErrorLogs (Level, Source, Message, Stack, Username, IpAddress)
      OUTPUT INSERTED.*
      VALUES (@level, @source, @message, @stack, @username, @ipAddress);
    `);

  // Dọn dẹp định kỳ XÁC SUẤT — cùng khuôn systemLogStore.js, tránh cộng thêm 1 DELETE vào MỌI lần ghi
  // (ghi log lỗi có thể rất dồn dập đúng lúc hệ thống đang gặp sự cố).
  if (Math.random() < 0.01) {
    pruneOldErrorLogs().catch(() => {}); // KHÔNG console.error ở đây — xem chú thích đầu hàm.
  }

  return toEntry(result.recordset[0]);
}

async function getRecentErrorLogs(limit) {
  const { getPool, sql } = require('../db');
  const pool = await getPool();
  const result = await pool.request()
    .input('limit', sql.Int, limit)
    .query('SELECT TOP (@limit) * FROM dbo.ErrorLogs ORDER BY CreatedAt DESC, Id DESC');
  return result.recordset.map(toEntry);
}

// getDailyErrorCounts() (11/2026, "Audit Hệ Thống" — B2 tỷ lệ lỗi bất thường): đếm số dòng ErrorLogs
// theo NGÀY (giờ VN, dùng CreatedAt — cột ghi theo giờ server, hệ thống chạy VPS VN nên trùng giờ VN)
// cho `days` ngày gần nhất, TÍNH LUÔN cả ngày không có lỗi nào (trả 0, không bỏ qua) để bên gọi tính
// trung bình chính xác, không bị lệch vì thiếu ngày "sạch" trong kết quả SQL (GROUP BY chỉ trả ngày CÓ
// ít nhất 1 dòng).
async function getDailyErrorCounts(days) {
  const { getPool, sql } = require('../db');
  const pool = await getPool();
  const result = await pool.request()
    .input('days', sql.Int, days)
    .query(`
      SELECT CAST(CreatedAt AS DATE) AS Day, COUNT(*) AS Cnt
      FROM dbo.ErrorLogs
      WHERE CreatedAt >= DATEADD(DAY, -@days, CAST(GETDATE() AS DATE))
      GROUP BY CAST(CreatedAt AS DATE)
    `);
  const byDay = new Map(result.recordset.map(r => [new Date(r.Day).toISOString().slice(0, 10), r.Cnt]));
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    out.push({ date: key, count: byDay.get(key) || 0 });
  }
  return out;
}

async function clearAllErrorLogs() {
  const { getPool } = require('../db');
  const pool = await getPool();
  await pool.request().query('DELETE FROM dbo.ErrorLogs');
}

async function pruneOldErrorLogs(keep = RETENTION_KEEP) {
  const { getPool, sql } = require('../db');
  const pool = await getPool();
  await pool.request()
    .input('keep', sql.Int, keep)
    .query(`
      DELETE FROM dbo.ErrorLogs
      WHERE Id NOT IN (SELECT TOP (@keep) Id FROM dbo.ErrorLogs ORDER BY CreatedAt DESC, Id DESC);
    `);
}

module.exports = {
  RETENTION_KEEP,
  insertErrorLog, getRecentErrorLogs, clearAllErrorLogs, pruneOldErrorLogs, getDailyErrorCounts
};
