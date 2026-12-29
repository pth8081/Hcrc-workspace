// scripts/anonymize-referral-logs.js — v33.54, chạy tay MỘT LẦN sau khi lên code 33.53 trở lên.
// Trước 33.53, mỗi lần giới thiệu ứng viên Nhật Ký Hệ Thống ghi "Giới thiệu ứng viên [họ tên] cho vị trí [...]". Script thay họ tên bằng mã hồ sơ.
// Chỉ sửa đúng phần tên trong dòng CREATE_RECRUITMENT_REFERRAL: thời điểm, người giới thiệu, vị trí, số dòng giữ nguyên. Chạy lại nhiều lần không sao.
//
// Sao lưu CSDL trước. Từ thư mục server/:
//   1. node scripts/anonymize-referral-logs.js            -> chỉ ĐẾM và xem trước, KHÔNG ghi gì, không in họ tên.
//   2. node scripts/anonymize-referral-logs.js --confirm  -> GHI THẬT. Không lấy lại được tên cũ từ nhật ký.
'use strict';
const ACTION = 'CREATE_RECRUITMENT_REFERRAL', LINE = /^Giới thiệu ứng viên \[([\s\S]*)\] cho vị trí \[([\s\S]*)\]$/;
const same = (s) => String(s || '').trim().toLowerCase();

// Trả về mô tả mới; null: đã là mã, khỏi sửa; undefined: dòng khác mẫu, không đụng tới.
function rewrite(description, username, referrals) {
  const m = LINE.exec(String(description || '')); if (!m) return undefined; if (/^(mã .+|hồ sơ không còn đối chiếu được)$/.test(m[1])) return null;
  const hits = referrals.filter(r => same(r.candidateName) === same(m[1]) && same(r.jobTitle) === same(m[2]) && (!username || same(r.referrerUsername) === same(username)));
  // Không tìm ra đúng một hồ sơ (đã xoá theo yêu cầu, đổi tên tin, trùng tên): vẫn bỏ tên, không đoán mã.
  return `Giới thiệu ứng viên [${hits.length === 1 ? `mã ${hits[0].referralCode || hits[0].id}` : 'hồ sơ không còn đối chiếu được'}] cho vị trí [${m[2]}]`;
}
function plan(rows, referrals) {
  const out = { change: [], done: 0, odd: 0 };
  for (const r of rows) { const next = rewrite(r.description, r.username, referrals); if (next === null) out.done++; else if (next === undefined) out.odd++; else out.change.push({ ...r, next }); }
  return out;
}

async function main({ confirm = false, log = console.log } = {}) {
  const { getPool, sql } = require('../db'), { getAllForCollection } = require('../lib/recordStore'), { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
  const pool = await getPool(), referrals = await getAllForCollection('recruitmentReferrals');
  const rs = await pool.request().input('a', sql.NVarChar(100), ACTION).query('SELECT Id, Username, Description FROM dbo.SystemLogs WHERE ActionType = @a ORDER BY Id');
  const p = plan(rs.recordset.map(r => ({ id: r.Id, username: r.Username, description: r.Description })), referrals);
  // Bản nhật ký rất cũ còn giữ trong dbo.AppData (khoá systemLogs) từ trước khi có bảng riêng.
  const legacy = await getAppDataValue('systemLogs'), old = plan((Array.isArray(legacy) ? legacy : []).filter(l => l?.actionType === ACTION), referrals);
  log(`Nhật Ký Hệ Thống: ${rs.recordset.length} dòng giới thiệu ứng viên. Cần thay tên: ${p.change.length}. Đã là mã: ${p.done}. Khác mẫu, không đụng: ${p.odd}.`);
  log(`Bản nhật ký cũ trong AppData: cần thay ${old.change.length}, khác mẫu ${old.odd}.`);
  p.change.slice(0, 5).forEach(r => log(`  Ví dụ dòng ${r.id} sẽ thành: ${r.next}`));
  if (p.odd + old.odd) log('  Dòng khác mẫu có thể vẫn còn tên: vui lòng xem lại trong Nhật Ký Hệ Thống.');
  if (!confirm) { log('Chỉ xem trước, CHƯA ghi gì. Sao lưu CSDL rồi chạy lại với --confirm để ghi.'); return { changed: 0, wouldChange: p.change.length + old.change.length }; }
  let changed = 0;
  for (const r of p.change) changed += (await pool.request().input('id', sql.BigInt, r.id).input('a', sql.NVarChar(100), ACTION).input('d', sql.NVarChar(sql.MAX), r.next).query('UPDATE dbo.SystemLogs SET Description = @d WHERE Id = @id AND ActionType = @a')).rowsAffected[0];
  if (old.change.length) await withLockedAppDataValue('systemLogs', (list) => (Array.isArray(list) ? list : []).map(l => { const next = l?.actionType === ACTION ? rewrite(l.description, l.username, referrals) : null; return next ? { ...l, description: next } : l; }));
  log(`Đã thay ${changed} dòng Nhật Ký Hệ Thống và ${old.change.length} dòng nhật ký cũ.`); return { changed: changed + old.change.length, wouldChange: 0 };
}
module.exports = { rewrite, plan, main };
if (require.main === module) main({ confirm: process.argv.includes('--confirm') }).then(() => process.exit(0)).catch(err => { console.error('⛔ Lỗi, dừng lại:', err.message); process.exit(1); });
