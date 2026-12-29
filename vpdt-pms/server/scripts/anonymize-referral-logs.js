// scripts/anonymize-referral-logs.js — v33.54, chạy tay sau khi lên code 33.54.
// Trước 33.53, mỗi lần giới thiệu ứng viên Nhật Ký Hệ Thống ghi "Giới thiệu ứng viên [họ tên] cho vị trí [...]". Script thay họ tên bằng mã hồ sơ.
// Chỉ sửa đúng phần tên trong dòng CREATE_RECRUITMENT_REFERRAL: thời điểm, người giới thiệu, vị trí, số dòng giữ nguyên. Chạy lại nhiều lần không sao.
//
// Sao lưu CSDL trước. Từ thư mục server/:
//   1. node scripts/anonymize-referral-logs.js            -> chỉ ĐẾM và xem trước, KHÔNG ghi gì, không in họ tên.
//   2. node scripts/anonymize-referral-logs.js --confirm  -> GHI THẬT. Không lấy lại được tên cũ từ nhật ký.
'use strict';
const { ACTION, HIDDEN, parse, line } = require('../lib/referralLogText');
const same = (s) => String(s || '').trim().toLowerCase();

// Chỉ ghi mã khi chắc chắn: đúng một hồ sơ khớp tên + vị trí + người giới thiệu, VÀ không có dòng nhật ký nào khác cũng nhận hồ sơ đó
// (hai ứng viên trùng tên mà một hồ sơ đã xoá thì cả hai dòng đều trỏ về hồ sơ còn lại). Không chắc: ẩn tên, không đoán mã.
function plan(rows, referrals) {
  const out = { change: [], done: 0, odd: [] }, claims = new Map(), claim = (c) => claims.set(c, (claims.get(c) || 0) + 1), todo = [];
  for (const r of rows) {
    const p = parse(r.description);
    if (p.kind === 'other') { out.odd.push(r.id); continue; }
    if (p.kind === 'code' || p.kind === 'hidden') { out.done++; if (p.code) claim(p.code); continue; }
    const hits = p.kind === 'name' ? referrals.filter(x => same(x.candidateName) === same(p.name) && same(x.jobTitle) === same(p.job) && same(x.referrerUsername) === same(r.username)) : [];
    const code = hits.length === 1 ? String(hits[0].referralCode || hits[0].id) : null; if (code) claim(code);
    todo.push({ r, p, code });
  }
  for (const { r, p, code } of todo) out.change.push({ ...r, next: line(code && claims.get(code) === 1 ? `mã ${code}` : HIDDEN, p.job) });
  return out;
}

async function main({ confirm = false, log = console.log } = {}) {
  const { getPool, sql } = require('../db'), { getAllForCollection } = require('../lib/recordStore'), { getAppDataValue, withLockedAppDataValue } = require('../lib/appData');
  const pool = await getPool(), referrals = await getAllForCollection('recruitmentReferrals');
  const rs = await pool.request().input('a', sql.NVarChar(100), ACTION).query('SELECT Id, Username, Description FROM dbo.SystemLogs WHERE ActionType = @a ORDER BY Id');
  const p = plan(rs.recordset.map(r => ({ id: r.Id, username: r.Username, description: r.Description })), referrals);
  // Bản nhật ký rất cũ còn giữ trong dbo.AppData (khoá systemLogs) từ trước khi có bảng riêng.
  const planOld = (list) => plan((Array.isArray(list) ? list : []).map((l, i) => ({ ...l, i })).filter(l => l.actionType === ACTION), referrals), old = planOld(await getAppDataValue('systemLogs'));
  log(`Nhật Ký Hệ Thống: ${rs.recordset.length} dòng giới thiệu ứng viên. Cần thay tên: ${p.change.length}. Đã là mã: ${p.done}. Khác mẫu, không đụng: ${p.odd.length}${p.odd.length ? ` (Id ${p.odd.slice(0, 50).join(', ')})` : ''}.`);
  log(`Bản nhật ký cũ trong AppData: cần thay ${old.change.length}, khác mẫu ${old.odd.length}.`);
  p.change.slice(0, 5).forEach(r => log(`  Ví dụ dòng ${r.id} sẽ thành: ${r.next}`));
  if (p.odd.length) log('  Xem dòng khác mẫu bằng: SELECT Id, Description FROM dbo.SystemLogs WHERE Id IN (...)');
  if (!confirm) { log('Chỉ xem trước, CHƯA ghi gì. Sao lưu CSDL rồi chạy lại với --confirm để ghi.'); return { changed: 0, wouldChange: p.change.length + old.change.length }; }
  let changed = 0;
  for (const r of p.change) changed += (await pool.request().input('id', sql.BigInt, r.id).input('a', sql.NVarChar(100), ACTION).input('d', sql.NVarChar(sql.MAX), r.next).query('UPDATE dbo.SystemLogs SET Description = @d WHERE Id = @id AND ActionType = @a')).rowsAffected[0];
  if (old.change.length) await withLockedAppDataValue('systemLogs', (list) => { const next = new Map(planOld(list).change.map(c => [c.i, c.next])); return list.map((l, i) => next.has(i) ? { ...l, description: next.get(i) } : l); });
  log(`Đã thay ${changed} dòng Nhật Ký Hệ Thống và ${old.change.length} dòng nhật ký cũ.`); return { changed: changed + old.change.length, wouldChange: 0 };
}
module.exports = { plan, main };
if (require.main === module) main({ confirm: process.argv.includes('--confirm') }).then(() => process.exit(0)).catch(err => { console.error('⛔ Lỗi, dừng lại:', err.message); process.exit(1); });
