// lib/orgChart.js — Cơ Cấu Tổ Chức v2 (cây tổ chức CÓ VERSIONING) + Cấu Hình Luồng Đánh Giá KPI Theo
// Vị Trí. Thay hẳn bản v1 (cây suy ra trực tiếp từ user.managerUsername + DB.kpiEvaluatorConfig — map
// phẳng dept×jobTitle -> chức danh người đánh giá, KHÔNG có lịch sử/version nào) theo 2 tài liệu thiết
// kế mới (Cơ Cấu Tổ Chức Versioned & KPI Evaluation Flow; Công & Phép v2 — phần Công & Phép KHÔNG làm
// ở đợt này, chỉ làm phần Cơ Cấu Tổ Chức + KPI Flow theo quyết định đã xác nhận với người dùng).
//
// ĐIỀU CHỈNH so với tài liệu gốc (thiết kế cho SQL Server chuẩn hoá) cho khớp kiến trúc JSON-blob của
// app này (dbo.AppData, không có bảng OrgNodes/PositionAssignments riêng) — đã xác nhận với người dùng:
//   1. KHÔNG dựng bảng Positions/PositionAssignments có lịch sử gán người theo ngày (model đó CHƯA
//      TỪNG tồn tại trong code, tài liệu giả định nhầm là đã có sẵn) — "ai đang giữ 1 vị trí (node loại
//      POSITION)" được SUY RA ĐỘNG tại thời điểm xem, bằng cách so khớp user.dept + user.jobTitle với
//      (departmentRef suy từ node cha gần nhất, jobTitle) của chính node đó — ĐÚNG quy ước đã dùng sẵn
//      trong toàn hệ thống (workflowParticipatingPositions, kpiEvaluatorConfig bản cũ).
//   2. user.managerUsername (field phẳng, đã dùng ở RẤT NHIỀU nơi khác — isManagerOf()/Task/Vận Hành
//      "trưởng phòng xem việc nhân viên", các lớp duyệt "Quản Lý Trực Tiếp" ở Văn Bản Trình/Hợp Đồng...)
//      KHÔNG bị thay thế/xoá — nó trở thành 1 "materialized view" được TỰ ĐỘNG TÍNH LẠI mỗi khi áp dụng
//      1 version cây tổ chức mới (xem applyVersion() bên dưới): quản lý trực tiếp của 1 nhân viên = ai
//      đang giữ vị trí CHA của vị trí nhân viên đó trong cây vừa áp dụng. Nhờ vậy MỌI module khác đang
//      đọc thẳng user.managerUsername tiếp tục hoạt động không cần sửa gì, chỉ được cập nhật đúng hơn.
//   3. KHÔNG đổi DB.depts (mảng chuỗi phẳng) thành nguồn động toàn hệ thống (tài liệu gốc mục 3.6) — rủi
//      ro quá lớn (hàng chục dropdown "Phòng Ban" ở các module khác đang đọc thẳng DB.depts), việc này
//      NGOÀI PHẠM VI đợt này. Node loại DEPARTMENT trong cây có thể (không bắt buộc) gắn `departmentRef`
//      trỏ tới 1 giá trị có sẵn trong DB.depts/DB.stores để dùng làm căn cứ so khớp user.dept — các node
//      nhóm thuần tuý (VD "Khối Kinh Doanh") không cần departmentRef.
//   4. Không có bảng PositionAssignments riêng nên KHÔNG có JobTitles.RequiresDept catalog riêng — mỗi
//      node loại POSITION tự mang cờ `requiresDept` (mặc định true, false cho vị trí kiểu Tổng Giám Đốc
//      không thuộc phòng ban nào).
//   5. `posType` ('HO'|'STORE', TUỲ CHỌN — null nếu chưa gán) trên mỗi node POSITION — bổ sung sau khi
//      phát hiện module Công & Phép (lib/attendance.js::resolveWorkModelForEmployeeCode()) xác định mô
//      hình chấm công (OFFICE_HOURS/SHIFT_BASED) dựa vào user.posType, mà cơ chế "Gán/Đổi Chức Vụ" ở Hồ
//      Sơ Nhân Sự (lib/employeeProfile.js::applyPositionAssignment()) lại chỉ đồng bộ dept/jobTitle
//      xuống tài khoản liên kết — nếu không có field này, đổi chức vụ giữa vị trí Văn phòng/Siêu Thị sẽ
//      không tự cập nhật đúng mô hình chấm công. TUỲ CHỌN (không bắt buộc như jobTitle) để không phá vỡ
//      các node POSITION đã tạo trước khi có field này (giữ null, applyPositionAssignment() bỏ qua đồng
//      bộ posType nếu node chưa gán) — HR/admin vào Cơ Cấu Tổ Chức sửa từng vị trí để bổ sung dần.
//
// Toàn bộ version lưu chung 1 khoá DB.orgChartVersions (AppData, KHÔNG qua dbo.Records — số version
// luôn nhỏ, quản lý/sửa node hoàn toàn qua các hàm ở đây, không cần tìm kiếm/phân trang/optimistic-
// concurrency ở mức từng version như các "hồ sơ nghiệp vụ" thật).
const { randomUUID } = require('crypto');
const { HttpError } = require('./httpErrors');
const { assertNoManagerCycle } = require('./recordViewScope');

const NODE_TYPES = new Set(['COMPANY', 'DEPARTMENT', 'POSITION']);
const POS_TYPES = new Set(['HO', 'STORE']);

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): id của version cây tổ chức và
// của từng dòng KPI Flow trước đây đều là Date.now() thuần — 2 thao tác rơi vào CÙNG 1 mili-giây (bấm 2
// lần liên tiếp, 2 người thao tác đồng thời, và nhất là seedKpiFlowGaps() sinh HÀNG LOẠT dòng trong cùng
// 1 lượt gọi) sinh ra id TRÙNG NHAU; removeKpiFlowRow()/deleteVersion() lọc theo id nên xoá 1 dòng là
// mất luôn cả 2, còn findVersion() luôn trả về đúng bản ghi đầu tiên (bản còn lại thành "bóng ma" không
// thao tác được. Nay sinh theo "lớn nhất đang có + 1" — cùng khuôn computeNextEmployeeCodeSeq()
// (lib/employeeProfile.js)/generateContractCode() (lib/laborContract.js): đơn điệu tăng, không bao giờ
// trùng trong cùng 1 mảng, giữ nguyên các id Date.now() cũ đang tồn tại (không cần migrate dữ liệu).
function normalizeHeadcountQuota(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new HttpError(400, 'Định biên phải là số nguyên không âm');
  return Math.round(n);
}

function nextIdFor(items) {
  let maxId = 0;
  for (const it of items || []) {
    const n = Number(it?.id);
    if (Number.isFinite(n) && n > maxId) maxId = n;
  }
  return maxId + 1;
}

function findVersion(list, versionId) {
  return (list || []).find(v => v.id === versionId) || null;
}
function getAppliedVersion(list) {
  return (list || []).find(v => v.status === 'APPLIED') || null;
}
function requireVersion(list, versionId) {
  const v = findVersion(list, versionId);
  if (!v) throw new HttpError(404, 'Không tìm thấy phiên bản cơ cấu tổ chức');
  return v;
}
function requireDraft(version) {
  if (version.status !== 'DRAFT') throw new HttpError(400, 'Chỉ sửa được bản nháp (DRAFT) — bản đã áp dụng/lưu trữ chỉ xem, không sửa được nữa');
}
function nextNodeId(version) {
  return (version.nodes || []).reduce((max, n) => Math.max(max, n.nodeId), 0) + 1;
}
function deepClone(v) {
  return JSON.parse(JSON.stringify(v == null ? null : v));
}

// Node cha gần nhất loại DEPARTMENT (đi ngược parentNodeId) — dùng để suy "phòng ban thật" của 1 vị trí
// (cho tên hiển thị lẫn so khớp user.dept). Trả null nếu không có (VD TGĐ đứng ngay dưới COMPANY).
function findNearestDeptAncestor(version, node) {
  let cur = node;
  const byId = new Map((version.nodes || []).map(n => [n.nodeId, n]));
  let steps = 0;
  while (cur && cur.parentNodeId != null && steps < 100) {
    cur = byId.get(cur.parentNodeId);
    if (cur && cur.nodeType === 'DEPARTMENT') return cur;
    steps++;
  }
  return null;
}

// Tên hiển thị: LUÔN đúng "<Chức danh>" (node.jobTitle), KHÔNG cộng thêm tên phòng ban — SỬA theo phản
// hồi người dùng thật (12/2026): "tích thuộc phòng ban cụ thể nhưng cái chức danh nó vẫn là chức danh
// ghi ở cái vị trí định biên thôi... nếu cộng vào thì bị sai hết đối với hồ sơ nhân sự". TRƯỚC ĐÂY (khi
// requiresDept !== false) hàm này cộng thêm tên phòng ban cha gần nhất vào cuối ("Giám đốc Siêu thị" +
// "Siêu thị số 390 Nguyễn Văn Cừ" -> "Giám đốc Siêu thị Siêu thị số 390 Nguyễn Văn Cừ") — mục đích BAN
// ĐẦU là phân biệt các node CÙNG chức danh ở nhiều phòng ban/siêu thị khác nhau khi hiện trong 1 danh
// sách phẳng (VD GET /api/hr-profile/position-options), nhưng làm sai lệch cảm nhận "Chức Danh" so với
// field jobTitle thật lưu trong Hồ Sơ Nhân Sự (employeeProfiles.jobTitle LUÔN là node.jobTitle sạch, xem
// applyPositionAssignment()/lib/employeeProfile.js — KHÔNG hề bị ảnh hưởng bởi hàm này, nhưng người dùng
// nhìn THẤY tên dài ra ở Cơ Cấu Tổ Chức/các nơi dùng hàm này thì hiểu nhầm là sai dữ liệu). Nơi THẬT SỰ
// cần phân biệt theo phòng ban trong 1 danh sách phẳng (routes/employeeProfile.js GET position-options)
// nay tự thêm `deptHint` RIÊNG (không gộp vào label) thay vì dựa vào hàm này.
function buildNodeDisplayName(version, node) {
  if (node.nodeType !== 'POSITION') return node.nodeName;
  return node.jobTitle;
}

// buildNodeDisplayNameWithDept() (MỚI, 12/2026 — tách ra khi sửa buildNodeDisplayName() ở trên) — giữ
// NGUYÊN hành vi CŨ (cộng thêm tên phòng ban cha gần nhất), dùng RIÊNG cho 2 nơi THẬT SỰ cần phân biệt
// nhiều node CÙNG chức danh ở nhiều phòng ban/siêu thị khi hiện trong 1 danh sách PHẲNG không theo cây:
// luồng đánh giá KPI (routes/orgChart.js GET /kpi-flow — danh sách evaluator/evaluatee công ty) và ô
// tìm-kiếm-gõ-chọn "Chức Vụ" (routes/employeeProfile.js GET /position-options). KHÔNG dùng hàm này cho
// bất kỳ chỗ nào hiển thị trực tiếp như "Chức Danh" của Hồ Sơ Nhân Sự (xem buildNodeDisplayName() ở trên).
function buildNodeDisplayNameWithDept(version, node) {
  if (node.nodeType !== 'POSITION') return node.nodeName;
  if (node.requiresDept === false) return node.jobTitle;
  const deptNode = findNearestDeptAncestor(version, node);
  return deptNode ? `${node.jobTitle} ${deptNode.nodeName}` : node.jobTitle;
}

// "Ai hiện đang giữ vị trí này" — so khớp ĐỘNG user.dept (qua departmentRef của phòng ban chứa node,
// nếu node.requiresDept) + user.jobTitle (đúng chuỗi jobTitle của node), đang active. Vị trí không
// requiresDept (VD TGĐ) chỉ so khớp jobTitle, không so dept.
// employeeProfiles (tham số MỚI, optional — LỖI ĐÃ VÁ rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Trung
// bình — #9): TRƯỚC ĐÂY chỉ loại theo u.active===false (tài khoản VPDT bị khoá) — nhưng 1 nhân viên có
// thể ĐÃ hoàn tất Offboarding (hồ sơ Hồ Sơ Nhân Sự chuyển INACTIVE) trong khi tài khoản VPDT vẫn
// active=true (IT chưa kịp khoá, hoặc cố ý giữ để tra cứu lịch sử) — hệ thống vẫn tưởng người đó ĐANG
// giữ vị trí, dẫn tới gán nhầm managerUsername cho đồng nghiệp hoặc chặn nhầm việc xoá vị trí dù người
// giữ đã nghỉ hẳn. Optional để KHÔNG phá vỡ caller cũ chưa kịp truyền vào (hành vi giữ nguyên nếu bỏ
// qua tham số này).
// resolvePositionOccupantsDetailed() (11/2026, tách ra khỏi resolvePositionOccupants() dưới đây — theo
// yêu cầu người dùng "buộc gỡ & xoá" 1 Vị Trí) — TÁCH RIÊNG 2 nguồn khớp "đang giữ vị trí", thay vì gộp
// chung 1 mảng như trước, để forceDeleteNodeCascade() biết CHÍNH XÁC occupant nào gỡ được (qua
// employeeProfiles[].positionKey — Hồ Sơ Nhân Sự) và occupant nào KHÔNG gỡ tự động được (qua
// users[].jobTitle/dept — tài khoản VPDT, cố ý KHÔNG đồng bộ 1 chiều với Hồ Sơ Nhân Sự từ 11/2026, xem
// lib/hrProfilePositionAssign.js). Hành vi/điều kiện lọc giữ NGUYÊN VẸN — chỉ tách thành 2 mảng.
function resolvePositionOccupantsDetailed(version, node, users, employeeProfiles) {
  if (!node || node.nodeType !== 'POSITION') return { accountMatches: [], profileMatches: [] };
  const deptNode = node.requiresDept !== false ? findNearestDeptAncestor(version, node) : null;
  const deptRef = deptNode?.departmentRef || null;
  const inactiveProfileUsernames = employeeProfiles
    ? new Set((employeeProfiles || []).filter(p => p?.status === 'INACTIVE' && p.username).map(p => p.username))
    : null;
  const accountMatches = (users || []).filter(u => {
    if (u.active === false) return false;
    if (inactiveProfileUsernames && inactiveProfileUsernames.has(u.username)) return false;
    if (u.jobTitle !== node.jobTitle) return false;
    // LỖI ĐÃ VÁ (11/2026, người dùng phản hồi "siêu thị chỉ có 1 giám đốc mà hiện ra 30 giám đốc" —
    // 1 vị trí Giám Đốc Siêu Thị của 1 cửa hàng lại hiện TẤT CẢ giám đốc mọi cửa hàng khác): điều kiện
    // CŨ `deptRef && u.dept !== deptRef` dùng && nên khi deptRef null (phòng ban cha gần nhất CHƯA gắn
    // departmentRef — node nhóm thuần tuý, hoặc quên gắn khi tạo cây) thì TOÀN BỘ điều kiện lọc dept bị
    // bỏ qua (short-circuit ra false), khớp NHẦM mọi user chỉ cần đúng jobTitle bất kể dept nào — "lọt
    // mở" (fail-open). ĐÚNG phải "lọt đóng" (fail-closed): vị trí requiresDept mà không xác định được
    // deptRef thì KHÔNG khớp ai (hiện "chưa có ai giữ"), giống lib/headcountReport.js
    // countSecondaryHolders() đã làm đúng từ đầu (`return !!deptRef && sp.dept === deptRef`).
    if (node.requiresDept !== false) {
      if (!deptRef || u.dept !== deptRef) return false;
    }
    return true;
  }).map(u => ({ username: u.username, name: u.name }));
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Thấp): 1 hồ sơ Hồ Sơ Nhân Sự có thể đã được GÁN ĐÚNG vị trí
  // này (profile.positionKey === node.positionKey, xem applyPositionAssignment() ở lib/employeeProfile.js)
  // trong khi CHƯA được liên kết tài khoản VPDT nào (profile.username null — VD nhân viên mới tuyển/tái
  // tuyển chưa cấp tài khoản đăng nhập) -> quét theo users.dept/jobTitle ở trên bỏ sót hoàn toàn, cho phép
  // xoá node dù thực tế đã có người giữ theo hồ sơ chính thức. Dò thêm theo positionKey, bỏ qua hồ sơ đã
  // đếm qua username ở trên (tránh trùng) và hồ sơ INACTIVE (đã nghỉ việc).
  const profileMatches = [];
  if (employeeProfiles && node.positionKey) {
    const seenUsernames = new Set(accountMatches.map(o => o.username));
    for (const p of employeeProfiles) {
      if (!p || p.positionKey !== node.positionKey || p.status === 'INACTIVE') continue;
      if (p.username && seenUsernames.has(p.username)) continue;
      const linkedUser = p.username ? (users || []).find(u => u.username === p.username) : null;
      // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Thấp): nhánh fallback theo positionKey này KHÔNG lọc
      // linkedUser.active===false như nhánh users.dept/jobTitle chính ở trên — tài khoản đã bị khoá vẫn
      // hiện là đang giữ vị trí, chặn nhầm việc xoá node dù thực tế không còn ai giữ.
      if (linkedUser && linkedUser.active === false) continue;
      profileMatches.push({ profile: p, username: p.username || null, name: linkedUser?.name || p.employeeCode || p.username || '(hồ sơ chưa có tài khoản)' });
      if (p.username) seenUsernames.add(p.username);
    }
  }
  return { accountMatches, profileMatches };
}

function resolvePositionOccupants(version, node, users, employeeProfiles) {
  const { accountMatches, profileMatches } = resolvePositionOccupantsDetailed(version, node, users, employeeProfiles);
  return [...accountMatches, ...profileMatches.map(m => ({ username: m.username, name: m.name }))];
}

// LỖI ĐÃ VÁ (11/2026, người dùng báo "Nhập Excel Gán Chức Vụ Hàng Loạt" báo KHÔNG khớp vị trí dù nhìn
// bằng mắt y hệt tên trong Cơ Cấu Tổ Chức, VD "Trưởng Quầy (TPTS)" tại "Siêu thị số 275 Nguyễn Trãi"):
// so khớp CŨ dùng `!==`/`===` NGUYÊN VĂN (byte-exact) — 2 chuỗi NHÌN GIỐNG HỆT NHAU trên màn hình vẫn có
// thể khác nhau ở tầng byte vì (a) khoảng trắng kép/khoảng trắng không ngắt dòng (NBSP, hay dính khi
// copy từ Excel/Word) không bị dọn (chỉ jobTitle/dept phía Excel được .trim() ở
// hrProfilePositionAssignImport.js, KHÔNG dọn khoảng trắng Ở GIỮA chuỗi), hoặc (b) chuỗi có dấu tiếng
// Việt được lưu ở 2 DẠNG CHUẨN HOÁ UNICODE khác nhau (NFC dựng sẵn 1 ký tự/dấu, hay NFD tổ hợp chữ cái +
// dấu rời — cùng 1 chữ "ầ" nhưng khác chuỗi byte) tuỳ nguồn gõ/copy-paste tạo ra chuỗi đó (gõ trực tiếp
// trên trình duyệt thường ra NFC, nhưng file Excel do 1 số công cụ/máy tạo ra có thể ở NFD). Thêm
// normalizeMatchText() chuẩn hoá CẢ 2 vế về CÙNG 1 dạng (NFC) + gộp mọi khoảng trắng liên tiếp (kể cả
// NBSP) thành 1 dấu cách + trim trước khi so khớp — KHÔNG xoá dấu tiếng Việt (vẫn phân biệt đúng 2 tên
// khác nhau thật sự), chỉ nới lỏng đúng phần khác biệt vô hình/không có ý nghĩa nghiệp vụ. Chỉ LÀM LỎNG
// điều kiện khớp (mọi cặp TRƯỚC ĐÂY đã khớp vẫn khớp nguyên vẹn), không thu hẹp — an toàn cho 2 nơi gọi
// khác đang dùng hàm này (đồng bộ managerUsername toàn hệ thống, applyVersion()).
// CẬP NHẬT (12/2026, người dùng vẫn báo lỗi SAU bản vá trên — kiểm tra trực tiếp file Excel thật của
// người dùng xác nhận dữ liệu Excel HOÀN TOÀN SẠCH, không lệch Unicode/khoảng trắng gì): thêm hạ chữ
// thường (toLowerCase) vào chuẩn hoá — khả năng cao gốc rễ thật là lệch HOA/thường giữa nodeName (tên
// hiển thị TỰ DO trên cây, VD "Siêu thị số 275 Nguyễn Trãi") và departmentRef (chọn qua dropdown RIÊNG,
// ràng buộc đúng 1 giá trị có thật trong DB.stores/DB.depts — xem orgChartNodeDeptRefSelect ở
// module-orgchart.js) — 2 trường ĐỘC LẬP, admin có thể gõ nodeName và chọn departmentRef lệch nhau 1
// chút (hoa/thường, "Siêu Thị" vs "Siêu thị"...) mà mắt thường khó nhận ra khi nhìn cây (chỉ hiện
// nodeName, không hiện departmentRef). Diagnose thêm ở diagnosePositionMismatch() bên dưới để lộ rõ lệch
// này ngay trong thông báo lỗi, thay vì bắt đoán mò tiếp.
function normalizeMatchText(s) {
  return String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}
// CẬP NHẬT (12/2026, theo yêu cầu TRỰC TIẾP của người dùng sau khi xác nhận đúng nguyên nhân lệch
// nodeName/departmentRef ở trên — "cứ lấy luôn đi"): thay vì CHỈ chặt chẽ so khớp departmentRef (bắt
// admin tự đi sửa lại dropdown định danh cho khớp tên hiển thị), nay chấp nhận khớp theo CẢ 2 — ĐÚNG
// departmentRef (như cũ) HOẶC ĐÚNG nodeName (tên hiển thị tự do trên cây, cái người dùng THẬT SỰ nhìn
// thấy và gõ vào Excel) — cái nào khớp trước thì dùng. Chỉ NỚI LỎNG thêm 1 điều kiện OR, không bớt điều
// kiện cũ nào — mọi trường hợp TRƯỚC ĐÂY đã khớp đúng (theo departmentRef) vẫn khớp y nguyên.
function findPositionNodeForUser(version, user) {
  if (!user?.jobTitle) return null;
  const userJobTitle = normalizeMatchText(user.jobTitle);
  const userDept = normalizeMatchText(user.dept);
  return (version.nodes || []).find(n => {
    if (n.nodeType !== 'POSITION') return false;
    if (normalizeMatchText(n.jobTitle) !== userJobTitle) return false;
    if (n.requiresDept === false) return true;
    const deptNode = findNearestDeptAncestor(version, n);
    if (!deptNode) return false;
    const deptRefMatches = !!deptNode.departmentRef && normalizeMatchText(deptNode.departmentRef) === userDept;
    const nodeNameMatches = !!deptNode.nodeName && normalizeMatchText(deptNode.nodeName) === userDept;
    return deptRefMatches || nodeNameMatches;
  }) || null;
}

// findAllPositionNodesForDeptJobTitle() (11/2026, phục vụ autoAssignOnboardingPosition() ở
// lib/employeeProfile.js — tự gán Chức Vụ CHÍNH THỨC ngay lúc tạo Onboarding theo Phòng Ban/Chức Danh đã
// chọn) — KHÁC findPositionNodeForUser() ở trên (chỉ trả 1 kết quả .find(), dùng cho khớp 1 user/1 dòng
// Excel): trả về TẤT CẢ node POSITION khớp (CÙNG predicate khớp dept/jobTitle), vì 1 cặp dept+jobTitle có
// thể ứng với NHIỀU node khác nhau trong Cơ Cấu Tổ Chức (VD 2 node "Nhân Viên Bán Hàng" tách riêng cùng 1
// Siêu Thị, mỗi node 1 Định Biên riêng) — caller cần biết ĐỦ danh sách để tự chọn node còn chỗ, không chỉ
// node đầu tiên tình cờ khớp. Sắp xếp theo nodeId tăng dần (nodeId sinh tuần tự qua nextNodeId() lúc tạo
// node — thứ tự CỐ ĐỊNH, không đổi giữa các lần gọi) để việc "chọn node đầu tiên còn chỗ" luôn nhất quán,
// không phụ thuộc thứ tự ngẫu nhiên trong version.nodes.
function findAllPositionNodesForDeptJobTitle(version, { dept, jobTitle }) {
  if (!jobTitle) return [];
  const wantJobTitle = normalizeMatchText(jobTitle);
  const wantDept = normalizeMatchText(dept);
  return (version?.nodes || []).filter(n => {
    if (n.nodeType !== 'POSITION') return false;
    if (normalizeMatchText(n.jobTitle) !== wantJobTitle) return false;
    if (n.requiresDept === false) return true;
    const deptNode = findNearestDeptAncestor(version, n);
    if (!deptNode) return false;
    const deptRefMatches = !!deptNode.departmentRef && normalizeMatchText(deptNode.departmentRef) === wantDept;
    const nodeNameMatches = !!deptNode.nodeName && normalizeMatchText(deptNode.nodeName) === wantDept;
    return deptRefMatches || nodeNameMatches;
  }).sort((a, b) => a.nodeId - b.nodeId);
}

// diagnosePositionMismatch() (12/2026, cùng đợt vá nodeName/departmentRef lệch nhau ở trên) — CHỈ dùng
// để DỰNG THÔNG BÁO LỖI rõ ràng hơn cho hrProfilePositionAssignImport.js khi findPositionNodeForUser()
// không khớp được dòng Excel nào — KHÔNG dùng để quyết định khớp/không khớp (đó vẫn là
// findPositionNodeForUser() duy nhất). CẬP NHẬT (theo yêu cầu "cứ lấy luôn đi"): từ khi
// findPositionNodeForUser() đã tự chấp nhận khớp theo CẢ departmentRef LẪN nodeName, nhánh "tên hiển thị
// khớp nhưng departmentRef khác" không còn là lý do gây lỗi nữa (nodeName khớp là ĐỦ, không cần
// departmentRef khớp theo nữa) nên đã bỏ — chỉ còn giữ gợi ý: Chức Danh có tồn tại thật nhưng ở Phòng
// Ban/Siêu Thị KHÁC (gõ/chọn nhầm Phòng Ban) — liệt kê để người dùng biết ngay. Không tìm thấy gì liên
// quan -> trả null, hrProfilePositionAssignImport.js dùng thông báo gốc.
function diagnosePositionMismatch(version, { dept, jobTitle }) {
  const nodes = version?.nodes || [];
  const wantJobTitle = normalizeMatchText(jobTitle);
  if (wantJobTitle) {
    const sameTitleNodes = nodes.filter(n => n.nodeType === 'POSITION' && normalizeMatchText(n.jobTitle) === wantJobTitle);
    if (sameTitleNodes.length) {
      const depts = [...new Set(sameTitleNodes.map(n => {
        if (n.requiresDept === false) return '(không theo Phòng Ban)';
        const d = findNearestDeptAncestor(version, n);
        return d?.departmentRef || d?.nodeName || '(chưa gắn Phòng Ban)';
      }))];
      return {
        type: 'JOBTITLE_MATCHES_OTHER_DEPT',
        message: `Chức Danh "${jobTitle}" có tồn tại trong Cơ Cấu Tổ Chức, nhưng KHÔNG phải ở "${dept}" — đang thấy ở: ${depts.map(d => `"${d}"`).join(', ')}.`
      };
    }
  }
  return null;
}

// listOnboardingPositionOptions(version) — (11/2026, theo yêu cầu người dùng: "Phòng Ban/Chức Danh ở
// form tạo Onboarding phải lấy từ Cơ Cấu Tổ Chức, không lấy từ danh mục Phân Quyền" — phát hiện trước đó
// 2 ô này đang lấy thẳng DB.depts/DB.jobTitles, hoàn toàn độc lập với Cơ Cấu Tổ Chức, nên có thể tạo hồ
// sơ với 1 cặp Phòng Ban/Chức Danh không tồn tại vị trí thật nào). Trả về mảng phẳng {dept, jobTitle}
// cho MỌI node POSITION requiresDept!==false (Onboarding luôn cần đúng 1 Phòng Ban, không áp dụng cho
// vị trí "không theo Phòng Ban"), dept = departmentRef||nodeName của phòng ban cha gần nhất — TÁI DÙNG
// findNearestDeptAncestor() đã có, cùng quy ước departmentRef-hoặc-nodeName như findPositionNodeForUser()
// ở trên. Node chưa gắn Phòng Ban nào (orphan) bị bỏ qua — không đủ rõ ràng để cho chọn.
function listOnboardingPositionOptions(version) {
  const nodes = version?.nodes || [];
  const out = [];
  for (const n of nodes) {
    if (n.nodeType !== 'POSITION' || n.requiresDept === false) continue;
    const deptNode = findNearestDeptAncestor(version, n);
    const dept = deptNode?.departmentRef || deptNode?.nodeName || null;
    if (!dept || !n.jobTitle) continue;
    out.push({ dept, jobTitle: n.jobTitle });
  }
  return out;
}

// ===== CRUD node (chỉ khi version.status==='DRAFT') =====

// ----- Mã bộ phận (v33.98) -----
// Nhân Sự nhập ở phòng ban trên cây; để trống thì hệ thống tự đặt: viết tắt đã khai trong danh mục → Mã Điểm của siêu thị → chữ cái đầu của tên. Mã tự đặt bị trùng thì thêm số.
const DEPT_CODE_MAX = 20, unitName = (n) => n.departmentRef || n.nodeName || '', sameUnit = (a, b) => { const { keyOf } = require('./catalogSpelling'); return keyOf(a) === keyOf(b); };
function autoDeptCode(name, appData) {
  const { keyOf } = require('./catalogSpelling'), at = (map) => { const m = map || {}; return Object.hasOwn(m, name) ? m[name] : m[Object.keys(m).find(k => keyOf(k) === keyOf(name))]; };
  const { getDeptAbbr, stripVnDiacritics } = require('./recordCodeGen'), plain = (v) => stripVnDiacritics(String(v || '').split(/[,;]/)[0]).toUpperCase().replace(/[^A-Z0-9._&/-]/g, '').replace(/^[^A-Z0-9]+/, '').slice(0, DEPT_CODE_MAX - 3);
  return plain(at(appData?.deptAbbrs)) || plain(at(appData?.storeExternalCodes)) || plain(getDeptAbbr({}, name));
}
// → Map(nodeId → { code, auto }) cho mọi phòng ban của một phiên bản.
function deptCodesOf(version, appData) {
  const { keyOf } = require('./catalogSpelling'), out = new Map(), nodes = (version?.nodes || []).filter(n => n.nodeType === 'DEPARTMENT' && unitName(n)), owner = new Map(), byUnit = new Map();
  for (const n of nodes) if (n.deptCode) { owner.set(n.deptCode.toUpperCase(), keyOf(unitName(n))); if (!byUnit.has(keyOf(unitName(n)))) byUnit.set(keyOf(unitName(n)), { code: n.deptCode, auto: false }); }
  for (const n of [...nodes].sort((a, b) => a.nodeId - b.nodeId)) { const k = keyOf(unitName(n)); if (!byUnit.has(k)) { const base = autoDeptCode(unitName(n), appData); if (!base) continue; let code = base, i = 2; while (owner.has(code.toUpperCase()) && owner.get(code.toUpperCase()) !== k) code = `${base}${i++}`; owner.set(code.toUpperCase(), k); byUnit.set(k, { code, auto: true }); } out.set(n.nodeId, byUnit.get(k)); }
  return out;
}
// Áp dụng phiên bản: ghi cố định các mã đang tự đặt, để về sau đổi thứ tự cây hay thêm phòng mới thì mã không đổi.
function freezeDeptCodes(version, appData) { const codes = deptCodesOf(version, appData); for (const n of version?.nodes || []) if (n.nodeType === 'DEPARTMENT' && !n.deptCode && codes.has(n.nodeId)) n.deptCode = codes.get(n.nodeId).code; }
function cleanDeptCode(version, node, value) {
  const code = String(value || '').trim().toUpperCase(); if (!code) return null; if (code === node.deptCode) return code; if (code.length > DEPT_CODE_MAX || !/^[A-Z0-9][A-Z0-9._&/-]*$/.test(code)) throw new HttpError(400, `Mã bộ phận tối đa ${DEPT_CODE_MAX} ký tự, chỉ gồm chữ không dấu, số và các dấu . - _ & /`);
  const twin = (version.nodes || []).find(n => n.nodeType === 'DEPARTMENT' && n.nodeId !== node.nodeId && n.deptCode && n.deptCode !== code && sameUnit(unitName(n), unitName(node))); if (twin) throw new HttpError(400, `"${unitName(node)}" đã có mã "${twin.deptCode}" ở dòng khác trên cây, vui lòng dùng cùng một mã`);
  const other = (version.nodes || []).find(n => n.nodeType === 'DEPARTMENT' && n.nodeId !== node.nodeId && n.deptCode === code && !sameUnit(unitName(n), unitName(node))); if (other) throw new HttpError(400, `Mã bộ phận "${code}" đang dùng cho "${unitName(other)}"`); return code;
}

function addNode(version, { parentNodeId, nodeType, nodeName, deptCode, departmentRef, jobTitle, requiresDept, posType, jobGrade, headcountQuota, headcountSelfOnly, displayOrder }) {
  requireDraft(version);
  if (!NODE_TYPES.has(nodeType)) throw new HttpError(400, 'Loại node không hợp lệ');
  const isRoot = parentNodeId == null;
  if (isRoot && (version.nodes || []).some(n => n.parentNodeId == null)) {
    throw new HttpError(400, 'Cây đã có gốc — chỉ thêm được node con (chọn 1 node cha)');
  }
  if (!isRoot && !(version.nodes || []).some(n => n.nodeId === parentNodeId)) {
    throw new HttpError(400, 'Không tìm thấy node cha');
  }
  if (nodeType === 'POSITION') {
    if (!jobTitle || !jobTitle.trim()) throw new HttpError(400, 'Vui lòng nhập Chức Danh cho vị trí');
    if (posType !== undefined && posType !== null && !POS_TYPES.has(posType)) throw new HttpError(400, 'Vị Trí Làm Việc (posType) không hợp lệ — chỉ nhận HO hoặc STORE');
  } else if (!nodeName || !nodeName.trim()) {
    throw new HttpError(400, 'Vui lòng nhập tên cho node');
  }
  const node = {
    nodeId: nextNodeId(version),
    parentNodeId: isRoot ? null : parentNodeId,
    nodeType,
    departmentRef: nodeType === 'DEPARTMENT' ? (departmentRef || null) : null,
    ...(nodeType === 'DEPARTMENT' && deptCode ? { deptCode: cleanDeptCode(version, { nodeName, departmentRef }, deptCode) } : {}),
    // headcountSelfOnly (10/2026, theo yêu cầu người dùng — "Ban Tổng Giám Đốc tính Định Biên/Thực Tế
    // theo số sheet riêng, không cộng dồn các Ban khác nằm dưới nó"): TUỲ CHỌN, CHỈ áp dụng node
    // DEPARTMENT, mặc định false (giữ nguyên hành vi cộng dồn đệ quy cũ cho MỌI Ban/Phòng). Khi bật,
    // dòng HIỂN THỊ của riêng node này ở Báo Cáo Định Biên Nhân Sự chỉ tính các vị trí (POSITION) con
    // TRỰC TIẾP — không đệ quy xuống các DEPARTMENT con. Giá trị cộng lên node CHA (và Công Ty) vẫn LUÔN
    // là tổng đầy đủ toàn bộ nhánh con như cũ (không bị ảnh hưởng) — xem computeHeadcountReport()
    // (lib/headcountReport.js), tách riêng "agg" (đệ quy đầy đủ, trả lên cha) khỏi "ownAgg" (chỉ con
    // trực tiếp, dùng cho dòng hiển thị của CHÍNH node này khi cờ này bật).
    headcountSelfOnly: nodeType === 'DEPARTMENT' ? !!headcountSelfOnly : null,
    jobTitle: nodeType === 'POSITION' ? jobTitle.trim() : null,
    requiresDept: nodeType === 'POSITION' ? (requiresDept !== false) : null,
    posType: nodeType === 'POSITION' ? (POS_TYPES.has(posType) ? posType : null) : null,
    // jobGrade (GĐ1, 10/2026 — đối chiếu cột "Cấp bậc Tập đoàn" ở file Excel quản lý thủ công của Nhân
    // Sự, theo yêu cầu người dùng) — CÙNG cơ chế TUỲ CHỌN như posType (chuỗi tự do, VD "L7.2", KHÔNG
    // dựng danh mục riêng vì mỗi vị trí luôn cùng 1 cấp bậc, không cần chọn lại mỗi lần) — snapshot
    // xuống hồ sơ khi gán chức vụ (xem applyPositionAssignment(), lib/employeeProfile.js).
    jobGrade: nodeType === 'POSITION' ? (jobGrade ? String(jobGrade).trim().slice(0, 20) : null) : null,
    // headcountQuota (Định Biên Nhân Sự, 10/2026 — theo yêu cầu người dùng "báo cáo định biên hiện tại/
    // cần tuyển"): số nguyên ≥ 0, TUỲ CHỌN (null = chưa đặt định biên), CHỈ có trên node POSITION — đây là
    // phần dữ liệu DUY NHẤT không suy ra được từ dữ liệu vận hành sẵn có (số người ĐANG giữ vị trí suy
    // động được từ employeeProfiles.positionKey, xem lib/headcountReport.js), do quản lý tự đặt kế hoạch.
    headcountQuota: nodeType === 'POSITION' ? normalizeHeadcountQuota(headcountQuota) : null,
    nodeName: nodeType === 'POSITION' ? null : nodeName.trim(),
    positionKey: nodeType === 'POSITION' ? randomUUID() : null,
    displayOrder: Number.isFinite(displayOrder) ? displayOrder : (version.nodes || []).length
  };
  version.nodes = [...(version.nodes || []), node];
  return node;
}

function isDescendant(version, nodeId, maybeAncestorId) {
  const byId = new Map((version.nodes || []).map(n => [n.nodeId, n]));
  let cur = byId.get(nodeId);
  let steps = 0;
  while (cur && cur.parentNodeId != null && steps < 200) {
    if (cur.parentNodeId === maybeAncestorId) return true;
    cur = byId.get(cur.parentNodeId);
    steps++;
  }
  return false;
}

function editNode(version, nodeId, patch) {
  requireDraft(version);
  const node = (version.nodes || []).find(n => n.nodeId === nodeId);
  if (!node) throw new HttpError(404, 'Không tìm thấy node');
  if (patch.parentNodeId !== undefined && patch.parentNodeId !== node.parentNodeId) {
    if (patch.parentNodeId === nodeId) throw new HttpError(400, 'Không thể chọn chính node này làm cha');
    if (patch.parentNodeId != null) {
      if (!(version.nodes || []).some(n => n.nodeId === patch.parentNodeId)) throw new HttpError(400, 'Không tìm thấy node cha mới');
      if (isDescendant(version, patch.parentNodeId, nodeId) || patch.parentNodeId === nodeId) {
        throw new HttpError(400, 'Không thể chuyển node vào bên dưới chính nhánh con của nó (tạo vòng lặp)');
      }
    }
    node.parentNodeId = patch.parentNodeId;
  }
  if (node.nodeType === 'POSITION') {
    if (patch.jobTitle !== undefined) {
      if (!patch.jobTitle || !patch.jobTitle.trim()) throw new HttpError(400, 'Chức Danh không được để trống');
      node.jobTitle = patch.jobTitle.trim();
    }
    if (patch.requiresDept !== undefined) node.requiresDept = !!patch.requiresDept;
    if (patch.posType !== undefined) {
      if (patch.posType !== null && !POS_TYPES.has(patch.posType)) throw new HttpError(400, 'Vị Trí Làm Việc (posType) không hợp lệ — chỉ nhận HO hoặc STORE');
      node.posType = patch.posType || null;
    }
    if (patch.jobGrade !== undefined) {
      node.jobGrade = patch.jobGrade ? String(patch.jobGrade).trim().slice(0, 20) : null;
    }
    if (patch.headcountQuota !== undefined) {
      node.headcountQuota = normalizeHeadcountQuota(patch.headcountQuota);
    }
  } else if (patch.nodeName !== undefined) {
    if (!patch.nodeName || !patch.nodeName.trim()) throw new HttpError(400, 'Tên không được để trống');
    node.nodeName = patch.nodeName.trim();
  }
  if (node.nodeType === 'DEPARTMENT' && patch.departmentRef !== undefined) {
    node.departmentRef = patch.departmentRef || null;
  }
  if (node.nodeType === 'DEPARTMENT' && patch.deptCode !== undefined) node.deptCode = cleanDeptCode(version, node, patch.deptCode);
  if (node.nodeType === 'DEPARTMENT' && patch.headcountSelfOnly !== undefined) {
    node.headcountSelfOnly = !!patch.headcountSelfOnly;
  }
  if (patch.displayOrder !== undefined && Number.isFinite(patch.displayOrder)) node.displayOrder = patch.displayOrder;
  return node;
}

// collectCascadeNodeIds() (11/2026, tách ra khỏi deleteNodeCascade() để forceDeleteNodeCascade() dùng lại
// ĐÚNG 1 logic duyệt cascade, không viết lại) — trả về Set các nodeId sẽ bị xoá nếu xoá `nodeId` (gồm
// chính nó + toàn bộ nhánh con, đệ quy).
function collectCascadeNodeIds(version, nodeId) {
  const byId = new Map((version.nodes || []).map(n => [n.nodeId, n]));
  if (!byId.has(nodeId)) throw new HttpError(404, 'Không tìm thấy node');
  const toDelete = new Set([nodeId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of version.nodes) {
      if (n.parentNodeId != null && toDelete.has(n.parentNodeId) && !toDelete.has(n.nodeId)) {
        toDelete.add(n.nodeId);
        changed = true;
      }
    }
  }
  return toDelete;
}

// Xoá node + TOÀN BỘ nhánh con (cascade) — chặn nếu bất kỳ node POSITION nào trong nhánh đang có người
// giữ (resolvePositionOccupants), đúng luật tài liệu gốc mục 6 (DELETE /api/org/nodes/:id). Dọn luôn
// mọi dòng kpiFlow tham chiếu tới các nodeId bị xoá (evaluator hoặc evaluatee).
function deleteNodeCascade(version, nodeId, users, employeeProfiles) {
  requireDraft(version);
  const byId = new Map((version.nodes || []).map(n => [n.nodeId, n]));
  const toDelete = collectCascadeNodeIds(version, nodeId);
  const heldPositions = [];
  for (const id of toDelete) {
    const n = byId.get(id);
    if (n?.nodeType === 'POSITION') {
      const occ = resolvePositionOccupants(version, n, users, employeeProfiles);
      if (occ.length) heldPositions.push({ node: n, occupants: occ });
    }
  }
  if (heldPositions.length) {
    const names = heldPositions.map(h => `"${buildNodeDisplayName(version, h.node)}" (${h.occupants.map(o => o.name).join(', ')})`).join('; ');
    throw new HttpError(400, `Không thể xoá — vẫn còn nhân viên đang giữ vị trí: ${names}. Vui lòng chuyển nhân viên sang vị trí/phòng ban khác trước.`);
  }
  version.nodes = version.nodes.filter(n => !toDelete.has(n.nodeId));
  version.kpiFlow = (version.kpiFlow || []).filter(f => !toDelete.has(f.evaluatorNodeId) && !toDelete.has(f.evaluateeNodeId));
  return [...toDelete];
}

// planForceDeleteNodeCascade() (11/2026, theo yêu cầu người dùng: đổi/xoá vị trí dù còn người giữ theo
// Hồ Sơ Nhân Sự, "tự động remove tất cả người ra khỏi vị trí này") — BƯỚC 1/2 của "Buộc Gỡ & Xóa". CHỈ
// tính toán + GỠ CHỨC VỤ trên `employeeProfiles` (mutate TRỰC TIẾP mảng truyền vào — gọi hàm này bên
// trong withLockedAppDataValue('employeeProfiles', ...) ở route, xem routes/orgChart.js) — KHÔNG đụng gì
// tới `version.nodes`/collection "orgChartVersions" (bước 2 — gọi deleteNodeCascade() THẬT riêng, SAU khi
// bước này đã commit, ở 1 lượt khoá "orgChartVersions" riêng — 2 collection khác nhau, 2 khoá riêng, cùng
// mẫu POST /versions/:id/apply đã dùng cho orgChartVersions+users, xem routes/orgChart.js).
//
// CHẶN CỨNG (throw, KHÔNG mutate gì) nếu có occupant khớp qua users[].jobTitle/dept (tài khoản VPDT) —
// KHÔNG BAO GIỜ tự sửa "users" ở đây, đúng ranh giới đã xác nhận với người dùng (Hồ Sơ Nhân Sự và tài
// khoản/Phân Quyền là 2 nguồn ĐỘC LẬP từ 11/2026, xem lib/hrProfilePositionAssign.js) — admin phải tự vào
// Hệ Thống → Quản Trị Người Dùng đổi Chức Danh/Phòng Ban của những tài khoản đó trước.
function planForceDeleteNodeCascade(version, nodeId, users, employeeProfiles, actorUsername, actorName) {
  requireDraft(version);
  const toDelete = collectCascadeNodeIds(version, nodeId);
  const byId = new Map((version.nodes || []).map(n => [n.nodeId, n]));
  const blockedAccounts = [];
  const toClear = [];
  for (const id of toDelete) {
    const n = byId.get(id);
    if (n?.nodeType !== 'POSITION') continue;
    const { accountMatches, profileMatches } = resolvePositionOccupantsDetailed(version, n, users, employeeProfiles);
    const positionLabel = buildNodeDisplayName(version, n);
    for (const a of accountMatches) blockedAccounts.push({ ...a, positionLabel });
    for (const m of profileMatches) toClear.push({ profile: m.profile, name: m.name, positionLabel });
  }
  if (blockedAccounts.length) {
    const names = blockedAccounts.map(b => `${b.name} (${b.username}) — "${b.positionLabel}"`).join('; ');
    throw new HttpError(400, `Không thể buộc gỡ — ${blockedAccounts.length} tài khoản vẫn đang khớp đúng Chức Danh/Phòng Ban của vị trí cần xoá qua tài khoản đăng nhập (không qua Hồ Sơ Nhân Sự): ${names}. Vào Hệ Thống → Quản Trị Người Dùng đổi Chức Danh/Phòng Ban của những tài khoản này trước — hệ thống KHÔNG tự sửa tài khoản đăng nhập để tránh ảnh hưởng phân quyền/luồng duyệt đang cấu hình riêng.`);
  }
  const { clearPositionAssignmentForce } = require('./employeeProfile'); // require trễ — tránh vòng lặp require (employeeProfile.js cũng require('./orgChart') trễ)
  const clearedProfiles = [];
  for (const { profile, name, positionLabel } of toClear) {
    clearPositionAssignmentForce(profile, actorUsername, actorName, `Tự động gỡ do "Buộc Gỡ & Xóa" vị trí "${positionLabel}" trong Cơ Cấu Tổ Chức`);
    clearedProfiles.push({ employeeCode: profile.employeeCode, name, positionLabel });
  }
  return clearedProfiles;
}

// planForceApplyUnassignOccupiedPositions() (11/2026, "🚨 Áp Dụng Cưỡng Chế" — theo yêu cầu người dùng:
// thay thế HÀNG LOẠT cơ cấu tổ chức, VD cả khối Siêu Thị/Cửa Hàng với hàng trăm người giữ vị trí cùng
// lúc — đi xoá + "Buộc Gỡ & Xoá" từng node 1 như planForceDeleteNodeCascade() ở trên không khả thi ở quy
// mô này). So sánh `candidate` (bản nháp sắp áp dụng) với `appliedVersion` (bản đang áp dụng, SẼ bị thay
// thế) — ĐÚNG hệt logic check #2 của computeValidationIssues(), nhưng thay vì chặn, tự gỡ chức vụ Hồ Sơ
// Nhân Sự của MỌI người giữ 1 lượt.
//
// CÙNG RANH GIỚI với planForceDeleteNodeCascade(): CHỈ tự gỡ qua `employeeProfiles` — KHÔNG BAO GIỜ tự
// sửa `users[].jobTitle/dept` (tài khoản đăng nhập), đúng ranh giới "Hồ Sơ Nhân Sự và tài khoản/Phân
// Quyền là 2 nguồn ĐỘC LẬP" đã xác nhận. KHÁC planForceDeleteNodeCascade() ở chỗ KHÔNG throw/chặn cứng
// khi gặp account khớp qua tài khoản — ở quy mô thay thế HÀNG LOẠT này, chặn cứng theo từng tài khoản sẽ
// không bao giờ áp dụng được — trả riêng `accountsNeedingManualFix` để route/client BÁO CÁO cho admin tự
// sửa SAU, không chặn việc áp dụng.
function planForceApplyUnassignOccupiedPositions(candidate, appliedVersion, users, employeeProfiles, actorUsername, actorName) {
  requireDraft(candidate);
  if (!appliedVersion) return { clearedProfiles: [], accountsNeedingManualFix: [] };
  const candidateKeys = new Set((candidate.nodes || []).filter(n => n.nodeType === 'POSITION').map(n => n.positionKey));
  const toClear = [];
  const accountsNeedingManualFix = [];
  for (const n of appliedVersion.nodes || []) {
    if (n.nodeType !== 'POSITION' || candidateKeys.has(n.positionKey)) continue;
    const { accountMatches, profileMatches } = resolvePositionOccupantsDetailed(appliedVersion, n, users, employeeProfiles);
    const positionLabel = buildNodeDisplayName(appliedVersion, n);
    for (const a of accountMatches) accountsNeedingManualFix.push({ ...a, positionLabel });
    for (const m of profileMatches) toClear.push({ profile: m.profile, name: m.name, positionLabel });
  }
  const { clearPositionAssignmentForce } = require('./employeeProfile'); // require trễ — tránh vòng lặp require (employeeProfile.js cũng require('./orgChart') trễ)
  const clearedProfiles = [];
  for (const { profile, name, positionLabel } of toClear) {
    clearPositionAssignmentForce(profile, actorUsername, actorName, `Tự động gỡ do "Áp Dụng Cưỡng Chế" Cơ Cấu Tổ Chức (xoá vị trí "${positionLabel}")`);
    clearedProfiles.push({ employeeCode: profile.employeeCode, name, positionLabel });
  }
  return { clearedProfiles, accountsNeedingManualFix };
}

// ===== Validate trước khi áp dụng =====

// options.skipOccupancyCheck (11/2026, "🚨 Áp Dụng Cưỡng Chế" — theo yêu cầu người dùng: thay thế HÀNG
// LOẠT cơ cấu tổ chức, vd cả khối Siêu Thị/Cửa Hàng với hàng trăm người, đi xoá+Buộc Gỡ từng node 1 là
// không khả thi) — bỏ qua HẲN check #2 dưới đây (CHỈ check #2, giữ nguyên check #1/#3 — những lỗi cấu
// trúc của CHÍNH bản nháp, không liên quan gì tới việc còn người giữ vị trí cũ, KHÔNG được phép bỏ qua
// dù cưỡng chế). Route gọi hàm này với cờ này chỉ SAU KHI đã tự gỡ xong chức vụ Hồ Sơ Nhân Sự của mọi
// người giữ qua planForceApplyUnassignOccupiedPositions() — xem routes/orgChart.js.
function computeValidationIssues(candidate, appliedVersion, users, employeeProfiles, options) {
  const issues = [];
  const byId = new Map((candidate.nodes || []).map(n => [n.nodeId, n]));
  // 1) Node mồ côi (parentNodeId trỏ tới node không tồn tại).
  for (const n of candidate.nodes || []) {
    if (n.parentNodeId != null && !byId.has(n.parentNodeId)) {
      issues.push(`Node "${buildNodeDisplayName(candidate, n)}" có node cha không tồn tại`);
    }
  }
  // 2) Vị trí (POSITION) đã bị xoá so với bản đang áp dụng nhưng vẫn có người giữ.
  if (appliedVersion && !(options && options.skipOccupancyCheck)) {
    const candidateKeys = new Set((candidate.nodes || []).filter(n => n.nodeType === 'POSITION').map(n => n.positionKey));
    for (const n of appliedVersion.nodes || []) {
      if (n.nodeType !== 'POSITION' || candidateKeys.has(n.positionKey)) continue;
      const occ = resolvePositionOccupants(appliedVersion, n, users, employeeProfiles);
      if (occ.length) {
        issues.push(`Vị trí "${buildNodeDisplayName(appliedVersion, n)}" bị xoá khỏi bản nháp nhưng vẫn có người giữ: ${occ.map(o => o.name).join(', ')}`);
      }
    }
  }
  // 3) Tối đa 1 "Trưởng phòng" đang giữ (có người) mỗi phòng ban — quy ước dựa theo chuỗi Chức Danh
  //    (không có catalog JobTitles.Level riêng ở bản rút gọn này).
  const byDept = new Map();
  for (const n of candidate.nodes || []) {
    if (n.nodeType !== 'POSITION' || !/trưởng phòng/i.test(n.jobTitle || '')) continue;
    const deptNode = findNearestDeptAncestor(candidate, n);
    const key = deptNode ? deptNode.nodeId : `__root_${n.nodeId}`;
    if (!byDept.has(key)) byDept.set(key, []);
    byDept.get(key).push(n);
  }
  for (const [, nodesOfDept] of byDept) {
    if (nodesOfDept.length <= 1) continue;
    const withOccupant = nodesOfDept.filter(n => resolvePositionOccupants(candidate, n, users, employeeProfiles).length > 0);
    if (withOccupant.length > 1) {
      const deptNode = findNearestDeptAncestor(candidate, nodesOfDept[0]);
      issues.push(`Phòng "${deptNode?.nodeName || ''}" có nhiều hơn 1 "Trưởng phòng" đang có người giữ — kiểm tra lại cây`);
    }
  }
  return issues;
}

// ===== Xoá dòng KPI Flow TỰ SINH đã lỗi thời (LỖI ĐÃ VÁ, rà soát chuyên sâu đợt 3, 9/2026) =====
// seedKpiFlowGaps() bên dưới TRƯỚC ĐÂY chỉ THÊM dòng còn thiếu, không bao giờ XOÁ dòng
// isAutoFromHierarchy:true đã lỗi thời khi 1 node bị ĐỔI CHA (reparent) giữa 2 lần Áp Dụng — dòng KPI
// Flow tự sinh CŨ (evaluatorNodeId = cha CŨ) vẫn tồn tại nguyên vẹn, khiến quản lý CŨ tiếp tục nhận KPI
// đánh giá của nhân viên đã chuyển sang quản lý khác, CHẠY SONG SONG với dòng MỚI (evaluatorNodeId =
// cha MỚI) mà seedKpiFlowGaps() thêm vào — 2 người cùng đánh giá 1 người ("double vote"), không ai biết
// dòng cũ cần xoá tay. Chỉ xoá dòng TỰ SINH (isAutoFromHierarchy:true) — dòng THỦ CÔNG (admin tự thêm/
// sửa tay qua addKpiFlowRow() bên dưới, isAutoFromHierarchy:false) LUÔN giữ nguyên, đúng nguyên tắc
// "seed chỉ điền chỗ trống, không đụng dòng đã có" của cả module này.
function pruneStaleAutoKpiFlow(version) {
  version.kpiFlow = version.kpiFlow || [];
  const byId = new Map((version.nodes || []).map(n => [n.nodeId, n]));
  const before = version.kpiFlow.length;
  version.kpiFlow = version.kpiFlow.filter(f => {
    if (!f.isAutoFromHierarchy) return true;
    const evaluatee = byId.get(f.evaluateeNodeId);
    // Node đã bị xoá khỏi cây, hoặc cha THẬT SỰ hiện tại không còn khớp evaluatorNodeId của dòng này
    // (đã đổi cha) -> dòng tự sinh này đã lỗi thời, xoá.
    if (!evaluatee || evaluatee.parentNodeId !== f.evaluatorNodeId) return false;
    return true;
  });
  return before - version.kpiFlow.length;
}

// ===== Seed KPI Flow (auto, chỉ điền chỗ trống — giữ nguyên mọi dòng đã có, kể cả thủ công) =====
// Từ 9/2026: LUÔN gọi pruneStaleAutoKpiFlow() TRƯỚC khi thêm — dọn dòng tự sinh lỗi thời TRƯỚC, để
// không có khoảng trống nào giữa "xoá dòng cũ" và "thêm dòng mới" cho cùng 1 node bị đổi cha.
function seedKpiFlowGaps(version) {
  version.kpiFlow = version.kpiFlow || [];
  pruneStaleAutoKpiFlow(version);
  const existing = new Set(version.kpiFlow.map(f => `${f.evaluatorNodeId}:${f.evaluateeNodeId}`));
  const byId = new Map((version.nodes || []).map(n => [n.nodeId, n]));
  let added = 0;
  for (const n of version.nodes || []) {
    if (n.nodeType !== 'POSITION' || n.parentNodeId == null) continue;
    const parent = byId.get(n.parentNodeId);
    if (!parent || parent.nodeType !== 'POSITION') continue;
    const key = `${parent.nodeId}:${n.nodeId}`;
    if (existing.has(key)) continue;
    version.kpiFlow.push({
      id: nextIdFor(version.kpiFlow), evaluatorNodeId: parent.nodeId, evaluateeNodeId: n.nodeId,
      isAutoFromHierarchy: true, createdBy: 'SYSTEM', createdAt: new Date().toISOString()
    });
    existing.add(key);
    added++;
  }
  return added;
}

// ===== Bootstrap / Clone / Apply =====

function bootstrapFirstVersion(list, versionName, actingUsername) {
  if ((list || []).length) throw new HttpError(400, 'Đã có phiên bản cơ cấu tổ chức — dùng chức năng "Tạo bản nháp mới" thay vì khởi tạo lại');
  const version = {
    id: nextIdFor(list), versionName: versionName || 'Cơ cấu tổ chức', status: 'DRAFT',
    effectiveDate: null, clonedFromVersionId: null,
    nodes: [{ nodeId: 1, parentNodeId: null, nodeType: 'COMPANY', nodeName: 'Công Ty', departmentRef: null, jobTitle: null, requiresDept: null, posType: null, positionKey: null, displayOrder: 0 }],
    kpiFlow: [], createdBy: actingUsername, createdAt: new Date().toISOString(), appliedBy: null, appliedAt: null
  };
  return version;
}

// Tạo bản HOÀN TOÀN MỚI/TRỐNG (11/2026, theo yêu cầu người dùng: "thêm một tính năng tạo bản mới mà
// sạch luôn để mình có thể làm lại đầu") — khác cloneVersion() ngay dưới (sao chép TOÀN BỘ cây từ 1
// version có sẵn): bản này CHỈ có đúng 1 node gốc "Công Ty", giống hệt bootstrapFirstVersion() ở trên,
// nhưng KHÔNG bị chặn khi ĐÃ có version khác (bootstrapFirstVersion() CHỈ dùng đúng 1 lần duy nhất lúc
// chưa có version nào) — cho phép xây lại từ đầu bất cứ lúc nào mà KHÔNG đụng/xoá bất kỳ version nào
// khác đang có (APPLIED/ARCHIVED/DRAFT khác vẫn nguyên vẹn, đây chỉ là THÊM 1 bản DRAFT mới vào danh
// sách — người dùng tự xoá các bản Nháp cũ không cần nữa bằng "🗑️ Xoá Tất Cả Bản Nháp"/"🗑️ Xoá Bản
// Nháp Này" đã có sẵn).
function createBlankVersion(list, versionName, actingUsername) {
  return {
    id: nextIdFor(list), versionName: versionName || 'Cơ cấu tổ chức (bản mới)', status: 'DRAFT',
    effectiveDate: null, clonedFromVersionId: null,
    nodes: [{ nodeId: 1, parentNodeId: null, nodeType: 'COMPANY', nodeName: 'Công Ty', departmentRef: null, jobTitle: null, requiresDept: null, posType: null, positionKey: null, displayOrder: 0 }],
    kpiFlow: [], createdBy: actingUsername, createdAt: new Date().toISOString(), appliedBy: null, appliedAt: null
  };
}

function cloneVersion(list, sourceVersionId, versionName, actingUsername) {
  const source = requireVersion(list, sourceVersionId);
  return {
    id: nextIdFor(list), versionName: versionName || `${source.versionName} (bản sao)`, status: 'DRAFT',
    effectiveDate: null, clonedFromVersionId: source.id,
    nodes: deepClone(source.nodes || []), kpiFlow: deepClone(source.kpiFlow || []),
    createdBy: actingUsername, createdAt: new Date().toISOString(), appliedBy: null, appliedAt: null
  };
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): trước đây KHÔNG có cách nào xoá hẳn 1 bản nháp (DRAFT)
// không dùng nữa (tạo thử/nhân bản nhầm) — chỉ có thể bỏ mặc nó nằm lại vĩnh viễn trong danh sách
// phiên bản, gây nhiễu khi chọn version để Nhân Bản/xem lại. Chỉ cho xoá DRAFT — APPLIED/ARCHIVED đã
// từng có hiệu lực thật (managerUsername của user đã tính theo đó, kpiFlow đã seed theo đó) nên PHẢI
// giữ lại làm lịch sử, không bao giờ xoá được (khác driều kiện requireDraft() dùng cho SỬA node/kpiFlow
// — ở đây chặt hơn 1 bậc vì xoá không thể hoàn tác như sửa).
function deleteVersion(list, versionId) {
  const version = requireVersion(list, versionId);
  if (version.status !== 'DRAFT') {
    throw new HttpError(400, 'Chỉ xoá được bản nháp (DRAFT) — bản đã áp dụng/lưu trữ phải giữ lại làm lịch sử');
  }
  return (list || []).filter(v => v.id !== versionId);
}

// Xoá TẤT CẢ bản Nháp (DRAFT) cùng 1 lượt (11/2026, theo yêu cầu người dùng "xóa tất cả các cái định
// biên này đi... làm lại từ đầu" — khi có nhiều bản Nháp rác tích lại, tránh phải bấm "Xoá Bản Nháp
// Này" lần lượt từng bản). CHỈ xoá DRAFT — APPLIED/ARCHIVED giữ nguyên nguyên tắc bất biến y hệt
// deleteVersion() ở trên. KHÔNG cần quyền riêng (dùng chung orgChartManage — xoá Nháp vốn không cần
// quyền đặc biệt, kể cả xoá từng bản một). Không có bản Nháp nào -> vẫn trả về bình thường (0 xoá),
// KHÔNG coi là lỗi.
function deleteAllDraftVersions(list) {
  const kept = (list || []).filter(v => v.status !== 'DRAFT');
  const deletedCount = (list || []).length - kept.length;
  return { list: kept, deletedCount };
}

// Xoá VĨNH VIỄN 1 bản LƯU TRỮ (ARCHIVED) — khác hẳn deleteVersion() ở trên (chỉ DRAFT): dùng cho trường
// hợp người dùng lỡ "Áp Dụng" nhầm 1 bản không mong muốn, bản đúng bị đẩy xuống ARCHIVED rồi lại được
// áp dụng lại (khôi phục qua "Tạo Bản Nháp Mới" từ chính bản ARCHIVED đó + Áp Dụng lại) — bản ARCHIVED
// "nhầm" kia sau đó chỉ còn nằm rác trong danh sách phiên bản, không còn giá trị lịch sử thật (10/2026,
// theo yêu cầu người dùng "tránh rác dữ liệu"). KHÔNG BAO GIỜ cho xoá bản đang APPLIED (bắt buộc phải
// chuyển ARCHIVED trước — tức đã có bản khác thay thế) hay DRAFT (dùng deleteVersion() ở trên). Gác
// quyền RIÊNG orgChartDeleteArchived ở route (routes/orgChart.js) — orgChartManage thường KHÔNG đủ, vì
// đây là xoá-không-hoàn-tác lịch sử, nặng hơn hẳn sửa/áp dụng cây.
function deleteArchivedVersion(list, versionId) {
  const version = requireVersion(list, versionId);
  if (version.status !== 'ARCHIVED') {
    throw new HttpError(400, 'Chỉ xoá vĩnh viễn được bản đang ở trạng thái Lưu Trữ (ARCHIVED)');
  }
  return (list || []).filter(v => v.id !== versionId);
}

// Áp dụng 1 version DRAFT: validate lại LẦN CUỐI (phòng thủ — client đã gọi /validate trước, nhưng dữ
// liệu users/version có thể đã đổi giữa 2 lượt gọi), lưu trữ version đang APPLIED (nếu có) -> ARCHIVED,
// version này -> APPLIED, seed kpiFlow còn thiếu. KHÔNG tính lại managerUsername ở đây (cần khoá riêng
// bảng "users" — xem computeManagerUsernameUpdates() + route gọi 2 bước ở routes/orgChart.js).
// `options.keepEffectiveDate` (11/2026, theo yêu cầu người dùng — "sửa định biên TRONG kỳ hiện tại,
// không phải áp dụng kỳ mới"): mặc định (false/không truyền) giữ NGUYÊN hành vi cũ — "Áp dụng từ" luôn
// đóng dấu ngày hôm nay, đúng cho trường hợp cố ý áp dụng 1 kỳ/định biên MỚI (VD sang năm sau) để so
// sánh với kỳ cũ. Khi `true` — CHỈ cho phép nếu bản nháp này bắt nguồn TRỰC TIẾP từ ĐÚNG bản đang áp
// dụng hiện tại (`version.clonedFromVersionId === applied.id`, chưa có bản nào khác chen vào áp dụng ở
// giữa — nếu có, tức dữ liệu đã đổi khác lúc tạo bản nháp, không còn an toàn để coi là "sửa trong kỳ"
// nữa) — giữ nguyên `effectiveDate` của bản đang áp dụng (bị thay thế) thay vì đóng dấu ngày mới, đúng ý
// "sửa 1 lỗi/điều chỉnh nhỏ trong CÙNG kỳ, không phải bắt đầu kỳ mới". Validate hành vi gốc
// (computeValidationIssues/managerUsername/kpiFlow...) KHÔNG đổi gì — chỉ khác đúng 1 dòng
// `version.effectiveDate`.
// `options.forceUnassignOccupied` (11/2026, "🚨 Áp Dụng Cưỡng Chế") — bỏ qua check #2 của
// computeValidationIssues() (vị trí bị xoá nhưng còn người giữ). Route PHẢI tự gọi
// planForceApplyUnassignOccupiedPositions() để gỡ chức vụ Hồ Sơ Nhân Sự TRƯỚC khi gọi hàm này với cờ
// true (xem routes/orgChart.js) — hàm này KHÔNG tự gỡ gì, chỉ bỏ qua đúng 1 điều kiện chặn.
function applyVersionInPlace(list, versionId, users, actingUsername, employeeProfiles, options) {
  const version = requireVersion(list, versionId);
  requireDraft(version);
  const applied = getAppliedVersion(list);
  const forceUnassignOccupied = !!(options && options.forceUnassignOccupied);
  const issues = computeValidationIssues(version, applied, users, employeeProfiles, { skipOccupancyCheck: forceUnassignOccupied });
  if (issues.length) throw new HttpError(400, `Không thể áp dụng — còn lỗi cần xử lý: ${issues.join(' | ')}`);
  const wantsKeepEffectiveDate = !!(options && options.keepEffectiveDate);
  const canKeepEffectiveDate = !!(applied && version.clonedFromVersionId === applied.id && applied.effectiveDate);
  if (wantsKeepEffectiveDate && !canKeepEffectiveDate) {
    throw new HttpError(400, 'Không thể giữ nguyên "Áp dụng từ" của kỳ hiện tại — bản đang áp dụng đã đổi khác so với lúc bạn tạo bản nháp này (có thể người khác vừa áp dụng 1 bản khác). Vui lòng tải lại trang và kiểm tra lại trước khi áp dụng.');
  }
  const effectiveDateToUse = wantsKeepEffectiveDate ? applied.effectiveDate : new Date().toLocaleDateString('en-CA'); // ngày theo giờ máy chủ
  if (applied) applied.status = 'ARCHIVED';
  version.status = 'APPLIED';
  version.effectiveDate = effectiveDateToUse;
  version.appliedBy = actingUsername;
  version.appliedAt = new Date().toISOString();
  seedKpiFlowGaps(version);
  return version;
}

// Tính danh sách managerUsername mới cho TỪNG user active, dựa theo node CHA của vị trí họ đang giữ
// trong `appliedVersion`. Trả { changes: [{username, managerUsername}], unresolved: [{username,name,reason}] }
// — "unresolved" là các trường hợp KHÔNG tự tin gán được (0 hoặc >1 người giữ đúng vị trí cha), giữ
// nguyên managerUsername hiện tại của họ, KHÔNG suy đoán bừa.
// employeeProfiles (tham số MỚI, optional — LỖI ĐÃ VÁ #9, xem chú thích đầy đủ tại resolvePositionOccupants()):
// truyền xuống để KHÔNG gán managerUsername = 1 người đã hoàn tất Offboarding (hồ sơ INACTIVE) dù tài
// khoản VPDT của họ vẫn active=true.
function computeManagerUsernameUpdates(appliedVersion, users, employeeProfiles) {
  const byId = new Map((appliedVersion.nodes || []).map(n => [n.nodeId, n]));
  const changes = [];
  const unresolved = [];
  const inactiveProfileUsernames = employeeProfiles
    ? new Set((employeeProfiles || []).filter(p => p?.status === 'INACTIVE' && p.username).map(p => p.username))
    : null;
  for (const u of users || []) {
    if (u.active === false) continue;
    if (inactiveProfileUsernames && inactiveProfileUsernames.has(u.username)) continue; // đã offboard xong -> không cần tính managerUsername cho họ nữa
    const node = findPositionNodeForUser(appliedVersion, u);
    if (!node || node.parentNodeId == null) continue; // không khớp vị trí nào trong cây, hoặc là gốc -> bỏ qua, giữ nguyên
    const parent = byId.get(node.parentNodeId);
    if (!parent || parent.nodeType !== 'POSITION') continue; // cha không phải 1 vị trí (VD phòng ban gộp) -> không suy ra được người cụ thể
    const occupants = resolvePositionOccupants(appliedVersion, parent, users, employeeProfiles).filter(o => o.username !== u.username);
    if (occupants.length !== 1) {
      unresolved.push({ username: u.username, name: u.name, reason: occupants.length === 0 ? 'Chưa có ai giữ vị trí quản lý cấp trên' : 'Có nhiều hơn 1 người cùng giữ vị trí quản lý cấp trên' });
      continue;
    }
    if (u.managerUsername !== occupants[0].username) changes.push({ username: u.username, managerUsername: occupants[0].username });
  }
  return { changes, unresolved };
}

function applyManagerUsernameUpdates(currentUsers, changes) {
  if (!changes.length) return currentUsers;
  const byUsername = new Map(currentUsers.map(u => [u.username, u]));
  for (const c of changes) {
    const target = byUsername.get(c.username);
    if (target) target.managerUsername = c.managerUsername;
  }
  assertNoManagerCycle(currentUsers); // phòng thủ — cấu trúc cây vốn phi chu trình nên về lý thuyết không xảy ra
  return currentUsers;
}

// ===== KPI Evaluation Flow (chỉ thao tác trên version đang APPLIED) =====

function addKpiFlowRow(appliedVersion, evaluatorNodeId, evaluateeNodeId, actingUsername) {
  const byId = new Map((appliedVersion.nodes || []).map(n => [n.nodeId, n]));
  const evaluator = byId.get(evaluatorNodeId);
  const evaluatee = byId.get(evaluateeNodeId);
  if (!evaluator || evaluator.nodeType !== 'POSITION') throw new HttpError(400, 'Không tìm thấy vị trí đánh giá');
  if (!evaluatee || evaluatee.nodeType !== 'POSITION') throw new HttpError(400, 'Không tìm thấy vị trí được đánh giá');
  if (evaluatorNodeId === evaluateeNodeId) throw new HttpError(400, 'Vị trí không thể tự đánh giá chính mình');
  appliedVersion.kpiFlow = appliedVersion.kpiFlow || [];
  if (appliedVersion.kpiFlow.some(f => f.evaluatorNodeId === evaluatorNodeId && f.evaluateeNodeId === evaluateeNodeId)) {
    throw new HttpError(400, 'Quan hệ đánh giá này đã tồn tại');
  }
  const row = { id: nextIdFor(appliedVersion.kpiFlow), evaluatorNodeId, evaluateeNodeId, isAutoFromHierarchy: false, createdBy: actingUsername, createdAt: new Date().toISOString() };
  appliedVersion.kpiFlow.push(row);
  return row;
}

function removeKpiFlowRow(appliedVersion, flowRowId) {
  const before = (appliedVersion.kpiFlow || []).length;
  appliedVersion.kpiFlow = (appliedVersion.kpiFlow || []).filter(f => f.id !== flowRowId);
  if (appliedVersion.kpiFlow.length === before) throw new HttpError(404, 'Không tìm thấy quan hệ đánh giá này');
}

// Tra cứu ĐẦY ĐỦ "ai hiện đánh giá KPI cho user này" theo version đang APPLIED — thay resolveKpiEvaluatorForUser()
// bản cũ (dept×jobTitle map phẳng): giờ tra theo ĐÚNG node vị trí + kpiFlow (hỗ trợ ma trận nhiều người
// đánh giá 1 vị trí, và các quan hệ thủ công không theo cây báo cáo hành chính).
function resolveKpiEvaluatorsForUser(appliedVersion, user, users, employeeProfiles) {
  if (!appliedVersion) return null;
  const node = findPositionNodeForUser(appliedVersion, user);
  if (!node) return null;
  const byId = new Map((appliedVersion.nodes || []).map(n => [n.nodeId, n]));
  const rows = (appliedVersion.kpiFlow || []).filter(f => f.evaluateeNodeId === node.nodeId);
  // buildNodeDisplayNameWithDept() (không phải buildNodeDisplayName() — CÙNG lý do GET /kpi-flow, xem
  // chú thích đầy đủ ở khai báo hàm đó): danh sách nhóm đánh giá có thể gồm nhiều vị trí CÙNG chức danh ở
  // nhiều phòng ban khác nhau (VD "Trưởng phòng" nhiều phòng), cần tên phòng ban để phân biệt.
  const evaluatorGroups = rows.map(row => {
    const evalNode = byId.get(row.evaluatorNodeId);
    return {
      positionName: evalNode ? buildNodeDisplayNameWithDept(appliedVersion, evalNode) : '',
      isAutoFromHierarchy: row.isAutoFromHierarchy,
      evaluators: evalNode ? resolvePositionOccupants(appliedVersion, evalNode, users, employeeProfiles) : []
    };
  });
  return { positionName: buildNodeDisplayNameWithDept(appliedVersion, node), evaluatorGroups };
}

// So sánh 2 version (dùng cho màn xem 1 bản ARCHIVED — "So sánh với bản đang áp dụng") — so theo
// positionKey (POSITION) / (parentNodeId cũ có thể lệch số nhưng ta chỉ so sánh CÙNG 1 cây theo id nếu
// clone giữ nguyên nodeId; với 2 version bất kỳ không có quan hệ clone trực tiếp, so theo tên hiển thị
// là đủ dùng cho mục đích xem nhanh, không cần chính xác tuyệt đối).
function diffVersions(base, other) {
  const baseByKey = new Map((base.nodes || []).map(n => [n.positionKey || `name:${n.nodeName}:${n.parentNodeId}`, n]));
  const otherByKey = new Map((other.nodes || []).map(n => [n.positionKey || `name:${n.nodeName}:${n.parentNodeId}`, n]));
  const added = [];
  const removed = [];
  const changed = [];
  for (const [key, n] of otherByKey) {
    if (!baseByKey.has(key)) added.push(buildNodeDisplayName(other, n));
  }
  for (const [key, n] of baseByKey) {
    if (!otherByKey.has(key)) removed.push(buildNodeDisplayName(base, n));
  }
  for (const [key, n] of otherByKey) {
    const b = baseByKey.get(key);
    if (!b) continue;
    const nameA = buildNodeDisplayName(base, b);
    const nameB = buildNodeDisplayName(other, n);
    if (nameA !== nameB || b.parentNodeId !== n.parentNodeId) changed.push(`${nameA} -> ${nameB}`);
  }
  return { added, removed, changed };
}

// PHÁT HIỆN THIẾU ở đợt audit chuyên sâu lần 2: đổi tên phòng ban/siêu thị/chức danh ở Danh Mục (Quản
// Trị > Đổi Tên Danh Mục) trước đây KHÔNG cascade sang orgChartVersions[].nodes[].departmentRef/
// .jobTitle — cây tổ chức vẫn hiển thị/so khớp "ai đang giữ vị trí" (resolvePositionOccupants(), dựa vào
// user.dept/user.jobTitle) theo TÊN CŨ cho tới khi admin tự tay sửa lại từng node. Cascade CẢ MỌI
// version (không chỉ version đang áp dụng) vì admin có thể quay lại dùng tiếp 1 version cũ sau này. Gọi
// từ lib/catalogRename.js — 2 hàm THUẦN (không tự khoá/đọc AppData) để giữ đúng quy ước của file này
// (mọi thao tác ghi AppData đều do routes/orgChart.js hoặc caller tự bọc withLockedAppDataValue).
function renameDepartmentRefInAllVersions(versions, oldValue, newValue) {
  return (versions || []).map(v => ({
    ...v,
    nodes: (v.nodes || []).map(n => (n.departmentRef === oldValue ? { ...n, departmentRef: newValue } : n))
  }));
}

// isStore=false -> jobTitles (Khối Văn Phòng, node.posType !== 'STORE', khớp đúng luật cascadeJobTitleRename()
// ở lib/catalogRename.js); isStore=true -> storeJobTitles (Siêu Thị, node.posType === 'STORE').
function renameJobTitleInAllVersions(versions, oldValue, newValue, isStore) {
  return (versions || []).map(v => ({
    ...v,
    nodes: (v.nodes || []).map(n => {
      const matchesScope = isStore ? n.posType === 'STORE' : n.posType !== 'STORE';
      return (n.jobTitle === oldValue && matchesScope) ? { ...n, jobTitle: newValue } : n;
    })
  }));
}

// Tên phòng ban, chức danh nhập ở phiếu Onboarding chỉ khác chữ hoa, chữ thường so với vị trí khớp được thì lấy đúng chữ của vị trí đó.
function spellAsNode(version, node, { employeeDept, employeeJobTitle }) {
  const { keyOf } = require('./catalogSpelling'), d = findNearestDeptAncestor(version, node), as = (v, ...l) => (l.includes(v) ? v : l.find(x => x && keyOf(x) === keyOf(v)) || v); return { employeeDept: as(employeeDept, d?.departmentRef, d?.nodeName), employeeJobTitle: as(employeeJobTitle, node.jobTitle) };
}
// Chữ của chức danh, phòng ban theo danh mục, dùng khi thêm, sửa, nhập Excel cây.
const spellNode = (body, sp) => ({ ...body, ...(typeof body?.jobTitle === 'string' && body.jobTitle ? { jobTitle: sp.title(body.jobTitle, body.posType) } : {}), ...(typeof body?.departmentRef === 'string' && body.departmentRef ? { departmentRef: sp.dept(body.departmentRef) } : {}) });

module.exports = {
  deptCodesOf, autoDeptCode, cleanDeptCode, freezeDeptCodes,
  spellAsNode, spellNode, findVersion, getAppliedVersion, requireVersion, requireDraft,
  buildNodeDisplayName, buildNodeDisplayNameWithDept, findNearestDeptAncestor, resolvePositionOccupants, resolvePositionOccupantsDetailed, findPositionNodeForUser, findAllPositionNodesForDeptJobTitle, diagnosePositionMismatch, listOnboardingPositionOptions,
  normalizeHeadcountQuota,
  addNode, editNode, deleteNodeCascade, collectCascadeNodeIds, planForceDeleteNodeCascade, planForceApplyUnassignOccupiedPositions,
  computeValidationIssues, seedKpiFlowGaps, pruneStaleAutoKpiFlow,
  bootstrapFirstVersion, createBlankVersion, cloneVersion, applyVersionInPlace, deleteVersion, deleteAllDraftVersions, deleteArchivedVersion,
  computeManagerUsernameUpdates, applyManagerUsernameUpdates,
  addKpiFlowRow, removeKpiFlowRow, resolveKpiEvaluatorsForUser, diffVersions,
  renameDepartmentRefInAllVersions, renameJobTitleInAllVersions
};
