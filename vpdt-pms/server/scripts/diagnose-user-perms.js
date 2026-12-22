// Script CHỈ ĐỌC: cho biết vì sao 1 tài khoản "được cấp quyền mà không thấy".
//
// Chạy (từ thư mục server/):
//   node scripts/diagnose-user-perms.js <tên đăng nhập>
'use strict';
const { getAppDataValue } = require('../lib/appData');
const { recomputeEffectivePerms } = require('../lib/permGroupMerge');

const falseKeys = (ma) => Object.keys(ma || {}).filter(k => ma[k] === false);
const onKeys = (perms) => Object.keys(perms || {}).filter(k => k !== 'moduleAccess' && isOn(perms[k]));
function isOn(v) {
  if (v === true) return true;
  if (v && typeof v === 'object' && !Array.isArray(v)) return v.all === true || (v.depts || []).length > 0;
  return false;
}
const list = (arr) => arr.length ? arr.join(', ') : '(không có)';

async function main() {
  const username = String(process.argv[2] || '').trim().toLowerCase();
  if (!username) { console.log('Cách dùng: node scripts/diagnose-user-perms.js <tên đăng nhập>'); return 1; }
  const users = (await getAppDataValue('users')) || [];
  const permGroups = (await getAppDataValue('permGroups')) || [];
  const matches = users.filter(u => String(u.username || '').trim().toLowerCase() === username);
  if (!matches.length) { console.log(`Không có tài khoản "${username}".`); return 1; }

  for (const u of matches) {
    const now = recomputeEffectivePerms(u, permGroups);
    const groupIds = [...new Set([...(now.groupIds || []), ...(now.jobTitleGroupIds || [])])];
    const groups = groupIds.map(id => permGroups.find(g => g.id === id)).filter(Boolean);
    const hasGroups = groups.length > 0 || (u.groupIds || []).length > 0 || (u.jobTitleGroupIds || []).length > 0;
    const effective = u.perms || {}; // hệ thống dùng đúng bản đang lưu này, không tính lại lúc đăng nhập
    const expected = hasGroups ? now.perms : effective;

    console.log(`\n=== ${u.username} — ${u.name || ''} | ${u.dept || '(chưa có phòng ban)'} | ${u.jobTitle || '(chưa có chức danh)'}`);
    console.log(`Tài khoản: ${u.active === false ? 'ĐANG KHOÁ' : 'đang hoạt động'}`);
    console.log(`Nhóm phân quyền: ${list(groups.map(g => g.name))}`);
    console.log(`Quyền đang BẬT: ${list(onKeys(effective))}`);
    if (effective.admin) console.log('-> Là admin: vào được mọi module.');

    const locked = falseKeys(effective.moduleAccess);
    console.log(`Module/tab đang bị TẮT ở Mục 0: ${list(locked)}`);
    if (locked.length) {
      const own = falseKeys(hasGroups ? u.permOverrides?.moduleAccess : effective.moduleAccess);
      console.log(`   - tắt riêng ở tài khoản này: ${list(locked.filter(k => own.includes(k)))}`);
      groups.forEach(g => console.log(`   - nhóm "${g.name}" tắt: ${list(falseKeys(g.perms?.moduleAccess))}`));
      console.log('   => Có quyền nhưng module tương ứng nằm trong danh sách này (hoặc module CHA của nó) thì người dùng KHÔNG thấy.');
      console.log('      Sửa: Phân Quyền -> sửa tài khoản -> Mục 0 -> tích lại module đó (và module cha) -> Lưu.');
    }
    if (hasGroups) {
      const own = u.permOverrides || {};
      console.log(`Quyền cấp riêng ngoài nhóm: ${list(onKeys(own))}`);
      const groupPerms = recomputeEffectivePerms({ ...u, permOverrides: null }, permGroups).perms;
      console.log(`Quyền nhóm CÓ cấp nhưng bị tắt riêng ở tài khoản này: ${list(onKeys(groupPerms).filter(k => !isOn(effective[k])))}`);
      const stale = [...new Set([...onKeys(effective), ...onKeys(expected)])].filter(k => isOn(effective[k]) !== isOn(expected[k]));
      const expectedLocked = falseKeys(expected.moduleAccess);
      stale.push(...locked.filter(k => !expectedLocked.includes(k)), ...expectedLocked.filter(k => !locked.includes(k)));
      if (stale.length) console.log(`Quyền đang lưu LỆCH với tính lại từ nhóm: ${list(stale)} => mở tài khoản ở Phân Quyền và bấm Lưu lại.`);
    }
  }
  console.log('\nNếu mọi mục trên đều đúng: nhờ người dùng đăng xuất rồi đăng nhập lại.');
  return 0;
}
module.exports = { main };
if (require.main === module) main().then(c => process.exit(c)).catch(e => { console.error('Lỗi:', e.message); process.exit(1); });
