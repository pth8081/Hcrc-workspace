// lib/positionLevel.js — v33.24: Nhân Sự tự gán Vị Trí Kiêm Nhiệm cho chính mình.
// Quyền hrSecondarySelfAssign: chỉ vị trí ngang cấp hoặc thấp hơn cấp hiện có. Thêm hrSecondarySelfAssignAbove: cả vị trí cao hơn. Hai quyền tách riêng, mặc định tắt. Gán cho người khác không so cấp.
// Cấp so theo thứ tự danh mục Cấp Bậc (jobGrades), xếp từ thấp đến cao. Vị trí hoặc người chưa khai cấp, hay cấp không có trong danh mục thì không so được, coi là vượt cấp.
// Chức vụ chính thức do chính mình tự gán thì không nâng được cấp dùng để so: lấy cấp thấp hơn giữa chức vụ đó và chức vụ gần nhất do người khác gán.
const { HttpError } = require('./httpErrors');
const orgChart = require('./orgChart');
const key = (v) => String(v || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

function levelsOf(appData) {
  const order = new Map(); (appData.jobGrades || []).forEach((g, i) => { if (!order.has(key(g))) order.set(key(g), i); }); // trùng tên chỉ khác hoa thường: lấy dòng đầu
  const applied = orgChart.getAppliedVersion(appData.orgChartVersions || []), nodes = (applied?.nodes || []).filter(n => n.nodeType === 'POSITION');
  const byTitle = new Map((appData.jobTitleGradeDefaults || []).map(d => [key(d.jobTitle), d.jobGrade])), rank = (g) => (order.has(key(g)) ? order.get(key(g)) : null);
  const ofNode = (n) => n && (n.jobGrade || byTitle.get(key(n.jobTitle)) || '');
  const deptOf = (n) => { const d = orgChart.findNearestDeptAncestor(applied, n); return d?.departmentRef || d?.nodeName || ''; };
  // Vị trí ở màn Phân Quyền chỉ có Chức Danh và Phòng Ban: nhiều vị trí trùng thì lấy cấp cao nhất, có vị trí chưa khai cấp thì coi như chưa rõ.
  const ofPair = (p) => {
    const same = nodes.filter(n => key(n.jobTitle) === key(p.jobTitle) && (!p.dept || n.requiresDept === false || key(deptOf(n)) === key(p.dept))).map(ofNode);
    if (!same.length) return byTitle.get(key(p.jobTitle)) || '';
    return same.some(g => rank(g) == null) ? '' : same.sort((a, b) => rank(b) - rank(a))[0];
  };
  const ofUser = (user) => {
    const profile = (appData.employeeProfiles || []).find(p => p.username && p.username === user.username);
    if (profile?.positionKey) {
      const gradeOf = (k, saved) => ofNode(nodes.find(n => n.positionKey === k)) || saved || '', now = gradeOf(profile.positionKey, profile.jobGrade), history = profile.positionHistory || [];
      let i = history.length; while (i > 0 && history[i - 1].changedBy === user.username) i--;
      if (i === history.length) return now;
      const before = gradeOf(history[i].oldPositionKey, history[i].oldJobGrade); // chức vụ trước chuỗi lần tự gán gần nhất
      return rank(before) == null || rank(now) == null ? '' : rank(before) < rank(now) ? before : now;
    }
    return ofPair({ jobTitle: user.jobTitle, dept: user.dept });
  };
  return { ofKey: (k) => ofNode(nodes.find(n => n.positionKey === k)) || '', ofPair, ofUser, rank };
}
// grade: cấp của vị trí ; mine: cấp của người gán. 'OK' ngang hoặc thấp hơn ; 'HIGHER' cao hơn ; 'UNKNOWN' không so được.
const compare = (levels, grade, mine) => { const a = levels.rank(grade), b = levels.rank(mine); return a == null || b == null ? 'UNKNOWN' : a > b ? 'HIGHER' : 'OK'; };
// added: [{ label, grade }] các vị trí tự thêm cho mình. Trả dòng ghi nhật ký khi có vị trí vượt cấp.
function assertSelfAssign(user, added, levels) {
  if (!added.length) return '';
  if (!user.perms?.hrSecondarySelfAssign) throw new HttpError(403, 'Bạn chưa có quyền Tự Gán Kiêm Nhiệm Cho Chính Mình. Nhờ người khác trong Nhân Sự gán giúp');
  const mine = levels.ofUser(user), over = added.map(a => ({ ...a, state: compare(levels, a.grade, mine) })).filter(a => a.state !== 'OK');
  if (!over.length) return '';
  if (!user.perms?.hrSecondarySelfAssignAbove) {
    const a = over[0];
    throw new HttpError(403, a.state === 'HIGHER' ? `Vị trí "${a.label}" (${a.grade}) cao hơn cấp hiện có của bạn (${mine}). Cần quyền Tự Gán Kiêm Nhiệm Vượt Cấp`
      : `Không so được cấp của vị trí "${a.label}" (${a.grade || 'chưa khai Cấp Bậc'}) với cấp của bạn (${mine || 'chưa khai Cấp Bậc, hoặc chức vụ do chính bạn tự gán'}). Khai Cấp Bậc trong Cơ Cấu Tổ Chức và danh mục Cấp Bậc, hoặc cần quyền Tự Gán Kiêm Nhiệm Vượt Cấp`);
  }
  return `Tự gán kiêm nhiệm vượt cấp: ${over.map(a => `${a.label} (${a.grade || 'chưa khai cấp'})`).join(', ')}, cấp hiện có ${mine || 'chưa khai'}`;
}
// Cho màn hình: quyền tự gán và cấp của mình.
const selfRule = (user, levels) => ({ allowed: !!user.perms?.hrSecondarySelfAssign, above: !!(user.perms?.hrSecondarySelfAssign && user.perms?.hrSecondarySelfAssignAbove), mine: levels.ofUser(user) });
module.exports = { levelsOf, compare, assertSelfAssign, selfRule };
