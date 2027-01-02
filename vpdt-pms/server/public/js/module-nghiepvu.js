// Module "📘 Nghiệp Vụ" — màn tài liệu tham khảo TRỰC QUAN (sơ đồ quy trình + diễn giải) cho toàn bộ
// nghiệp vụ của hệ thống, KHÔNG tạo/lưu hồ sơ riêng. Nav tree nhóm theo đúng cách người dùng vận hành
// thực tế (Văn Bản & Tác Nghiệp / Truyền Thông Nội Bộ / Điều Hành / Hành Chính / Tổng Hợp / Vận Hành /
// Nhân Sự / Hỗ Trợ IT) — khác thứ tự phẳng của BUSINESS_MODULES (core.js) vì đây là nhóm TRÌNH BÀY cho
// người đọc, không phải nhóm phân quyền. Nội dung (NGHIEP_VU_DOCS) do dev/Claude biên soạn thủ công —
// xem CLAUDE.md mục "Module mới → bắt buộc cập nhật Nghiệp Vụ": bất kỳ module/tính năng nghiệp vụ mới
// nào PHẢI thêm 1 entry vào registry này trong CÙNG đợt merge. Mục nào chưa có entry sẽ tự hiện cảnh báo
// "⚠️ Chưa có tài liệu nghiệp vụ" thay vì im lặng thiếu sót — xem renderNghiepVuContent().

const NGHIEP_VU_NAV = [
  // Nhóm "Bắt Đầu Sử Dụng" đặt LÊN ĐẦU (10/2026, yêu cầu người dùng) — trước đây nằm ở nhóm cuối cùng
  // "Tài Khoản Cá Nhân" nên gần như không ai mở ra xem, dù đây đúng ra là thứ MỌI người dùng (kể cả
  // người mới tinh chưa quen hệ thống) cần đọc TRƯỚC TIÊN: cài app lên máy, đổi mật khẩu, đăng ký vân
  // tay/Face ID, đổi mã PIN duyệt, tuỳ chỉnh Trang chủ. Giữ nguyên key 'profile' (không đổi để không vỡ
  // canViewNVItem()/NV_KEY_ACCESS_FN đang tra theo key này) — chỉ đổi VỊ TRÍ trong mảng.
  { group: 'Bắt Đầu Sử Dụng', items: [
    { key: 'profile', icon: '⚙️', label: 'Hồ Sơ Cá Nhân & Bảo Mật Tài Khoản' },
  ]},
  { group: 'Văn Bản & Tác Nghiệp', items: [
    { key: 'doc', icon: '📄', label: 'Tài Liệu' },
    { key: 'submission', icon: '📜', label: 'Văn Bản Trình / Tờ Trình' },
    { key: 'contract', icon: '📁', label: 'Hợp Đồng' },
  ]},
  { group: 'Truyền Thông Nội Bộ', items: [
    { key: 'internalPosts', icon: '📰', label: 'Nhịp Sống HCRC / Góc Chia Sẻ' },
    { key: 'daotao', icon: '🎓', label: 'Đào Tạo' },
    { key: 'recruitment', icon: '💼', label: 'Tuyển Dụng' },
  ]},
  { group: 'Điều Hành', items: [
    { key: 'minutes', icon: '📝', label: 'Biên Bản Họp' },
    { key: 'task', icon: '📋', label: 'Công Việc' },
    { key: 'periodicReport', icon: '📅', label: 'Báo Cáo Định Kỳ' },
  ]},
  { group: 'Hành Chính', items: [
    { key: 'meeting', icon: '📅', label: 'Đặt Phòng Họp' },
    { key: 'car', icon: '🚗', label: 'Đăng Ký Xe' },
    { key: 'vpp', icon: '🖇️', label: 'Văn Phòng Phẩm' },
    { key: 'uniform', icon: '👕', label: 'Đồng Phục' },
    { key: 'license', icon: '📜', label: 'Giấy Phép' },
  ]},
  { group: 'Tổng Hợp', items: [
    { key: 'office', icon: '🛒', label: 'Mua Bán / Sửa Chữa / Thanh Toán' },
    { key: 'budget', icon: '💰', label: 'Ngân Sách 2.0' },
  ]},
  // Icon từng mục dưới đây bám ĐÚNG icon thật trên sidebar index.html (đợt rà soát 10/2026 phát hiện
  // hàng loạt icon lệch: Vận Hành 📦→⚙️, Cơ Cấu Tổ Chức 🗂️→🌳, Onboarding 🆕→🧑‍💼, HĐLĐ 📄→📝,
  // Công/Phép 🕒→⏱️, Lương 💴→💰, Mua Hàng 🛒→🔗) — người đọc tài liệu dò theo icon để tìm đúng nút
  // trên sidebar, lệch icon là lệch hướng dẫn.
  { group: 'Vận Hành', items: [
    { key: 'vanHanh', icon: '⚙️', label: 'Đơn Hàng & Mở Mới/Sửa Chữa Siêu Thị' },
    { key: 'checklist', icon: '✅', label: 'Checklist Đánh Giá Siêu Thị' },
    { key: 'vanHanhShelf', icon: '📋', label: 'Kiểm Soát Hàng Hóa' },
  ]},
  { group: 'Nhân Sự', items: [
    { key: 'orgChart', icon: '🌳', label: 'Cơ Cấu Tổ Chức' },
    { key: 'hrLifecycle', icon: '🧑‍💼', label: 'Onboarding / Offboarding' },
    { key: 'hrProfile', icon: '👤', label: 'Hồ Sơ Nhân Sự' },
    { key: 'hrContract', icon: '📝', label: 'Hợp Đồng Lao Động' },
    { key: 'hrReport', icon: '📊', label: 'Báo Cáo' },
    { key: 'hrAudit', icon: '🔍', label: 'Audit Nhân Sự' },
    { key: 'hrAttendance', icon: '⏱️', label: 'Công / Phép' },
    { key: 'hrPayroll', icon: '💰', label: 'Lương' },
    { key: 'kpiReview', icon: '🎯', label: 'Đánh Giá KPI' },
    { key: 'hr', icon: '🤝', label: 'Phản Hồi Ý Kiến (HCRC Đồng Hành)' },
  ]},
  { group: 'Hỗ Trợ IT', items: [
    { key: 'itSupport', icon: '🎫', label: 'Hỗ Trợ Yêu Cầu (Ticket)' },
    { key: 'itPriceApproval', icon: '🏷️', label: 'Phê Duyệt Giá Bán (Bán Lẻ / Bán Buôn)' },
    { key: 'itDsmartPrice', icon: '💰', label: 'Cài Đặt Giá Bán Buôn (DSmart)' },
  ]},
  { group: 'Mua Hàng', items: [
    { key: 'muaHang', icon: '🔗', label: 'BAS — Cơ Sở Tính Chiết Khấu/Thưởng NCC' },
  ]},
  // Kiểm Kê (📋, 12/2026) — module TOP-LEVEL riêng ở sidebar (PROMOTE khỏi "⚙️ Vận Hành ▾" theo yêu cầu
  // người dùng "chuyển kiểm kê thành module chính ở slide bar như vận hành, mua hàng") — tách thành
  // group riêng, cùng khuôn group "Mua Hàng" ngay trên (cũng 1 module-đơn ngang hàng). Khối quyền vốn đã
  // RIÊNG ("27. Kiểm Kê" ở systemSection.html) từ trước đợt promote này.
  { group: 'Kiểm Kê', items: [
    { key: 'kiemKe', icon: '📋', label: 'Kiểm Kê (Kỳ Kiểm Kê — Phase 1)' },
  ]},
  // 2 nhóm cuối (10/2026, đợt rà soát đối chiếu tài liệu với UI thật): 3 màn DÙNG CHUNG cho mọi module
  // trước đây thiếu hẳn entry dù đã có nút sidebar thật — "✅ Phê Duyệt" (core-approvalhub.js, 17 entry
  // khác đang hướng dẫn "vào mục ✅ Phê Duyệt" mà không có mục nào mô tả chính màn đó), "📊 Báo Cáo"
  // (module-baocaoquantri.js) và màn cài đặt cá nhân (modal #profileModal, mở từ khối tên người dùng ở
  // đáy sidebar — không phải 1 tab nên trước đây bị bỏ sót).
  { group: 'Phê Duyệt & Tra Cứu Chung', items: [
    { key: 'approvalHub', icon: '✅', label: 'Phê Duyệt (Hộp Thư Duyệt Tổng Hợp)' },
    { key: 'reports', icon: '📊', label: 'Báo Cáo (Tổng Hợp Toàn Hệ Thống)' },
  ]},
];

// ===================== Hệ Thống (từ v23.63 — tách khỏi Nghiệp Vụ theo yêu cầu người dùng) =====
// Tách RIÊNG khỏi NGHIEP_VU_NAV (không dùng chung canViewNVItem()/NV_KEY_ACCESS_FN của bên Nghiệp Vụ) —
// CẢ danh mục này chỉ dành cho quản trị viên (nvCanSeeSystemSection()), không có khái niệm "xem theo
// quyền module con" như bên Nghiệp Vụ (1 tài khoản có quyền admin thì thấy TẤT CẢ mục Hệ Thống). Mục
// "Sơ Đồ Kiến Trúc Hệ Thống" dời nguyên từ NGHIEP_VU_NAV/NGHIEP_VU_DOCS sang đây (trước đây là mục DUY
// NHẤT trong nhóm "Hệ Thống" bên Nghiệp Vụ, gác cứng qua NV_ADMIN_ONLY_KEYS — nay cả khu Hệ Thống mới
// đảm nhiệm đúng vai trò đó, không cần cơ chế gác riêng lẻ theo key nữa).
const SYSTEM_NAV = [
  { group: 'Phân Quyền & Tài Khoản', items: [
    { key: 'sysPermissions', icon: '🔑', label: 'Phân Quyền' },
    { key: 'sysUsers', icon: '👥', label: 'Người Dùng' },
    { key: 'sysPermMatrix', icon: '🧮', label: 'Ma Trận Phân Quyền' },
    { key: 'sysUsernameMapping', icon: '🆔', label: 'Mã NV ↔ Tài Khoản' },
  ]},
  // 3 màn Audit GOM VỀ 1 NHÓM (11/2026, theo yêu cầu người dùng "cho đồng bộ") — CẢ 3 đều là 3 nút LIỀN
  // KỀ thật trên màn (Hệ Thống → ⚙️ Quản Trị → "🔍 Audit Quy Trình"/"Audit Người Dùng"/"Audit Hệ Thống",
  // xem #adminSubTabBar systemSection.html) dù nội dung quét khác nhau (quy trình duyệt/tài khoản/hạ
  // tầng) — trước đây sysWorkflowAudit nằm ở nhóm "Cấu Hình Quy Trình" (khi còn ở tab riêng "🔄 Quy
  // Trình & Phê Duyệt"), sysAuditUser/sysAuditSystem nằm rải ở "Phân Quyền & Tài Khoản"/"Vận Hành Hệ
  // Thống" — nay gom lại đúng 1 nhóm cho khớp vị trí thật trên UI.
  { group: 'Audit', items: [
    { key: 'sysWorkflowAudit', icon: '🔍', label: 'Audit Quy Trình' },
    { key: 'sysAuditUser', icon: '🔍', label: 'Audit Người Dùng' },
    { key: 'sysAuditSystem', icon: '🔍', label: 'Audit Hệ Thống' },
  ]},
  { group: 'Cấu Hình Quy Trình', items: [
    { key: 'sysWorkflow', icon: '🔀', label: 'Quy Trình & Phê Duyệt' },
    { key: 'sysAdvWorkflow', icon: '🔀', label: 'Nghiệp Vụ Nâng Cao' },
    { key: 'sysBizConfig', icon: '⚙️', label: 'Cấu Hình Nghiệp Vụ' },
    { key: 'sysDeptViewScope', icon: '🔒', label: 'Phạm Vi Xem Theo Phòng Ban' },
  ]},
  { group: 'Danh Mục & Biểu Mẫu', items: [
    { key: 'sysCatalog', icon: '🗂️', label: 'Quản Lý Danh Mục' },
    { key: 'sysFormBuilder', icon: '📋', label: 'Biểu Mẫu' },
  ]},
  { group: 'Vận Hành Hệ Thống', items: [
    { key: 'sysFiles', icon: '📁', label: 'Quản Lý Tệp File' },
    { key: 'sysTrash', icon: '🗑️', label: 'Thùng Rác' },
    { key: 'sysLog', icon: '📜', label: 'Nhật Ký Hệ Thống' },
  ]},
  // 3 màn API là 3 thứ TÁCH BIỆT hoàn toàn, đừng gộp nhầm: "🔑 API Xác Thực Ngoài" (tab con của ⚙️ Quản
  // Trị, cấp API key cho ứng dụng NGOÀI gọi VÀO hệ thống), "🔌 Cấu Hình API Đơn Hàng" (tab con khác, đẩy
  // Đơn Hàng RA dsmart16) và "🧺 Cấu Hình API Tồn Kho" (tab con MỚI 11/2026, LẤY Tồn Kho Hệ Thống VÀO từ
  // BRGMART). Nhãn/icon lấy ĐÚNG theo nút thật ở fragments/systemSection.html #adminSubTabBar.
  { group: 'Tích Hợp & Thông Báo', items: [
    { key: 'sysEmail', icon: '📧', label: 'Cấu Hình Email' },
    { key: 'sysExtAuth', icon: '🔑', label: 'API Xác Thực Ngoài' },
    { key: 'sysPartnerApi', icon: '🔌', label: 'Cấu Hình API Đối Tác — Đơn Hàng (dsmart16) & Tồn Kho (BRGMART)' },
    { key: 'sysTlsCert', icon: '🔒', label: 'Chứng Chỉ TLS/HTTPS' },
    { key: 'sysTrustedCa', icon: '🔗', label: 'Chứng Chỉ Tin Cậy (CA Ngoài)' },
  ]},
  { group: 'Kiến Trúc', items: [
    { key: 'systemArchitecture', icon: '🗺️', label: 'Sơ Đồ Kiến Trúc Hệ Thống' },
  ]},
];

// ===================== SVG flow renderer (dùng chung, không phụ thuộc thư viện ngoài) =====================
// Phong cách tham khảo theo ảnh người dùng gửi: node bo góc, mũi tên có hướng, khung tham chiếu nét đứt
// nối vào luồng bằng mũi tên nét đứt (nhãn "tham chiếu"), node quyết định viền xanh nổi bật rẽ 2 nhánh
// màu (xanh = duyệt tiếp, đỏ = từ chối), mũi tên vòng lặp cong quay lại bước trước đó khi bị từ chối.

function nvArrowMarker(id, color) {
  return `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${color}"/></marker>`;
}

// Bọc dòng chú thích phụ (sub) tối đa 2 dòng theo bề rộng node — sửa lỗi thật: trước đây sub luôn vẽ
// 1 dòng duy nhất, chú thích dài (VD "Duyệt theo cấu hình từng phòng ban") tràn hẳn ra ngoài khung node
// đè lên mũi tên/node bên cạnh, đúng lỗi "hình vẽ xấu" người dùng phản ánh.
function nvWrapLines(text, maxChars) {
  if (!text) return [];
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? cur + ' ' + w : w;
    if (next.length > maxChars && cur) { lines.push(cur); cur = w; }
    else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length > 2) {
    lines[1] = lines[1].slice(0, Math.max(0, maxChars - 1)).replace(/\s+\S*$/, '') + '…';
    return lines.slice(0, 2);
  }
  return lines;
}

function nvRoundedNode(x, y, w, h, opts) {
  const { label, sub, kind } = opts;
  let stroke = '#d1d5db', fill = '#ffffff';
  if (kind === 'decision') { stroke = '#2563eb'; fill = '#eff6ff'; }
  if (kind === 'approved') { stroke = '#86efac'; fill = '#f0fdf4'; }
  if (kind === 'rejected') { stroke = '#fca5a5'; fill = '#fef2f2'; }
  if (kind === 'reference') { stroke = '#9ca3af'; fill = '#f9fafb'; }
  if (kind === 'hub') { stroke = '#7c3aed'; fill = '#f5f3ff'; }
  if (kind === 'actor') { stroke = '#d97706'; fill = '#fffbeb'; }
  const dash = kind === 'reference' ? ' stroke-dasharray="5,4"' : '';
  const sw = (kind === 'decision' || kind === 'hub') ? 2.5 : 1.5;
  const subLines = nvWrapLines(sub, Math.floor((w - 14) / 6.1));
  let out = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"${dash}/>`;
  const labelY = subLines.length ? y + h / 2 - (subLines.length > 1 ? 10 : 6) : y + h / 2 + 1;
  out += `<text x="${x + w / 2}" y="${labelY}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#111827">${escapeHtml(label)}</text>`;
  subLines.forEach((line, i) => {
    out += `<text x="${x + w / 2}" y="${y + h / 2 + 13 + i * 13}" text-anchor="middle" font-size="10" fill="#6b7280">${escapeHtml(line)}</text>`;
  });
  return out;
}

function nvEdge(x1, y1, x2, y2, opts = {}) {
  const color = opts.color || '#9ca3af';
  const marker = opts.marker || 'nv-arrow';
  const dash = opts.dashed ? ' stroke-dasharray="4,4"' : '';
  let out = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="1.75"${dash} marker-end="url(#${marker})"/>`;
  if (opts.label) {
    // Nhãn cạnh nối trước đây đặt NGAY GIỮA đường nối (chỉ lệch 8px) -> dễ đè lên viền 2 node 2 bên khi
    // nhãn dài (VD "Duyệt xong") và khoảng cách giữa 2 node hẹp — sửa: lệch hẳn lên trên (14px) + viền
    // trắng "halo" quanh chữ (paint-order) để luôn đọc được rõ dù có đè lên đường nối/hình khác.
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2 - 14;
    out += `<text x="${mx}" y="${my}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${color}" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">${escapeHtml(opts.label)}</text>`;
  }
  return out;
}

function nvCurve(x1, y1, x2, y2, opts = {}) {
  const color = opts.color || '#9ca3af';
  const dip = opts.dip != null ? opts.dip : 46;
  const dipY = Math.max(y1, y2) + dip;
  const path = `M ${x1} ${y1} C ${x1} ${dipY}, ${x2} ${dipY}, ${x2} ${y2}`;
  let out = `<path d="${path}" fill="none" stroke="${color}" stroke-width="1.75" marker-end="url(#nv-arrow-gray)"/>`;
  if (opts.label) out += `<text x="${(x1 + x2) / 2}" y="${dipY + 4}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${color}" paint-order="stroke" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">${escapeHtml(opts.label)}</text>`;
  return out;
}

// spec = { ariaLabel, chain:[{label,sub,kind?}], decision?:{atIndex,approveLabel,rejectLabel,rejectBox:{label,sub},loopBackToIndex,loopBackLabel}, reference?:{atIndex,label,sub} }
function renderNVFlow(spec) {
  const nodeW = 168, nodeH = 62, gapX = 70, marginX = 40;
  const chain = spec.chain;
  const n = chain.length;
  const hasRef = !!spec.reference;
  const hasDecision = !!spec.decision;
  const mainY = hasRef ? 96 : 26;
  const totalW = marginX * 2 + n * nodeW + (n - 1) * gapX;
  const rejectY = mainY + nodeH + 72;
  const height = hasDecision ? rejectY + 70 : mainY + nodeH + 26;
  const xs = chain.map((_, i) => marginX + i * (nodeW + gapX));

  let svg = `<defs>${nvArrowMarker('nv-arrow', '#9ca3af')}${nvArrowMarker('nv-arrow-blue', '#2563eb')}${nvArrowMarker('nv-arrow-red', '#dc2626')}${nvArrowMarker('nv-arrow-gray', '#9ca3af')}</defs>`;

  for (let i = 0; i < n - 1; i++) {
    const isDecisionEdge = hasDecision && spec.decision.atIndex === i;
    svg += nvEdge(xs[i] + nodeW, mainY + nodeH / 2, xs[i + 1], mainY + nodeH / 2,
      isDecisionEdge ? { color: '#2563eb', marker: 'nv-arrow-blue', label: spec.decision.approveLabel || 'Duyệt' } : {});
  }

  chain.forEach((node, i) => {
    let kind = node.kind || 'normal';
    if (hasDecision && spec.decision.atIndex === i) kind = 'decision';
    svg += nvRoundedNode(xs[i], mainY, nodeW, nodeH, { label: node.label, sub: node.sub, kind });
  });

  if (hasRef) {
    const ref = spec.reference;
    const idx = ref.atIndex != null ? ref.atIndex : 0;
    const rx = xs[idx], ry = 8, rw = nodeW, rh = 50;
    svg += nvRoundedNode(rx, ry, rw, rh, { label: ref.label, sub: ref.sub, kind: 'reference' });
    svg += nvEdge(rx + rw / 2, ry + rh, xs[idx] + nodeW / 2, mainY, { color: '#9ca3af', marker: 'nv-arrow-gray', dashed: true, label: 'tham chiếu' });
  }

  if (hasDecision) {
    const d = spec.decision;
    const dx = xs[d.atIndex] + nodeW / 2;
    const boxX = dx - nodeW / 2, boxY = rejectY;
    svg += nvEdge(dx, mainY + nodeH, dx, boxY, { color: '#dc2626', marker: 'nv-arrow-red', label: d.rejectLabel || 'Từ chối' });
    svg += nvRoundedNode(boxX, boxY, nodeW, nodeH, { label: d.rejectBox.label, sub: d.rejectBox.sub, kind: 'rejected' });
    const loopIdx = d.loopBackToIndex != null ? d.loopBackToIndex : 0;
    const lx = xs[loopIdx] + nodeW / 2;
    svg += nvCurve(boxX, boxY + nodeH / 2, lx, mainY + nodeH, { dip: 30, label: d.loopBackLabel || 'Làm lại' });
  }

  return `<svg viewBox="0 0 ${totalW} ${height}" role="img" aria-label="${escapeHtml(spec.ariaLabel || 'Sơ đồ quy trình')}" class="nv-flow-svg">${svg}</svg>`;
}

// Sơ đồ QUAN HỆ (hub) dùng riêng cho trang "Tổng Quan" của Đào Tạo — khác renderNVFlow() (chuỗi tuần
// tự có hướng): ở đây nhiều chức năng cùng NUÔI vào 1 hub trung tâm (Lớp Học) theo nhiều chiều, nên toạ
// độ node đặt tay bằng nvRoundedNode()/nvEdge() thay vì auto-layout theo hàng ngang.
function renderNVDaotaoOverview() {
  const W = 860, H = 460;
  const N = {
    tanbinh:    { x: 16,  y: 16,  w: 176, h: 58, label: 'Lộ Trình Tân Binh', sub: 'Nội dung Giai đoạn 1/2/3 nhập tay', kind: 'normal' },
    thangtien:  { x: 232, y: 16,  w: 176, h: 58, label: 'Lộ Trình Thăng Tiến', sub: 'Mỗi bậc khoá theo Chương Trình', kind: 'normal' },
    chuongtrinh:{ x: 124, y: 128, w: 176, h: 58, label: 'Chương Trình', sub: 'Khung nội dung tái sử dụng', kind: 'normal' },
    khotl:      { x: 528, y: 16,  w: 176, h: 58, label: 'Kho Tài Liệu', sub: 'Giáo trình dùng chung', kind: 'reference' },
    khoch:      { x: 528, y: 128, w: 176, h: 58, label: 'Ngân Hàng Câu Hỏi', sub: 'Đề kiểm tra dùng chung', kind: 'reference' },
    lophoc:     { x: 332, y: 244, w: 196, h: 62, label: 'Lớp Học', sub: 'Mở theo đợt, gắn 1 Chương Trình', kind: 'hub' },
    giangvien:  { x: 96,  y: 364, w: 176, h: 58, label: 'Giảng Viên', sub: 'Gán riêng cho lớp Offline', kind: 'actor' },
    hocvien:    { x: 588, y: 364, w: 176, h: 58, label: 'Học Viên', sub: 'Đăng ký hoặc được mời', kind: 'actor' },
  };
  const cx = (k) => N[k].x + N[k].w / 2, cy = (k) => N[k].y + N[k].h / 2;
  const bottom = (k) => ({ x: cx(k), y: N[k].y + N[k].h });
  const top = (k) => ({ x: cx(k), y: N[k].y });
  const side = (k, dir) => ({ x: dir === 'l' ? N[k].x : N[k].x + N[k].w, y: cy(k) });

  // nv-arrow-gray: PHÁT HIỆN lúc thêm renderNVSystemArchitectureOverview() — 4 cạnh nét đứt bên dưới
  // tham chiếu marker "nv-arrow-gray" nhưng defs cũ chỉ khai 3 marker (nv-arrow/nv-arrow-violet/
  // nv-arrow-amber), thiếu đúng cái này nên trước đây 4 mũi tên nét đứt không hiện đầu mũi tên (marker
  // id không tồn tại trong CHÍNH svg này — mỗi lần gọi hàm renderNVFlow()/renderNVDaotaoOverview() tạo
  // 1 gốc <svg> riêng, defs không dùng chung được giữa các lần gọi khác nhau). Bổ sung cho đủ.
  let svg = `<defs>${nvArrowMarker('nv-arrow', '#9ca3af')}${nvArrowMarker('nv-arrow-violet', '#7c3aed')}${nvArrowMarker('nv-arrow-amber', '#d97706')}${nvArrowMarker('nv-arrow-gray', '#9ca3af')}</defs>`;

  // LỖI ĐÃ VÁ (10/2026): Lộ Trình Tân Binh KHÔNG còn tham chiếu Chương Trình nữa (Giai đoạn 1/2 đổi sang
  // nội dung nhập tay) — đã bỏ hẳn cạnh "gồm nhiều" nối "tanbinh" -> "chuongtrinh" từng vẽ ở đây, chỉ còn
  // Lộ Trình Thăng Tiến thật sự khoá theo Chương Trình.
  svg += nvEdge(bottom('thangtien').x, bottom('thangtien').y, top('chuongtrinh').x + 30, top('chuongtrinh').y, { color: '#9ca3af', marker: 'nv-arrow-gray', dashed: true, label: 'khoá theo bậc' });
  svg += nvEdge(side('chuongtrinh', 'r').x, side('chuongtrinh', 'r').y, side('lophoc', 'l').x, side('lophoc', 'l').y - 14, { color: '#7c3aed', marker: 'nv-arrow-violet', label: 'mở lớp theo' });
  svg += nvEdge(bottom('khotl').x, bottom('khotl').y, side('lophoc', 'r').x + 30, top('lophoc').y - 4, { color: '#9ca3af', marker: 'nv-arrow-gray', dashed: true, label: 'giáo trình' });
  svg += nvEdge(bottom('khoch').x, bottom('khoch').y, side('lophoc', 'r').x + 60, top('lophoc').y + 6, { color: '#9ca3af', marker: 'nv-arrow-gray', dashed: true, label: 'đề kiểm tra' });
  svg += nvEdge(top('giangvien').x, top('giangvien').y, side('lophoc', 'l').x, side('lophoc', 'l').y + 14, { color: '#d97706', marker: 'nv-arrow-amber', label: 'đứng lớp (Offline)' });
  svg += nvEdge(side('lophoc', 'r').x, cy('lophoc'), top('hocvien').x, top('hocvien').y, { color: '#7c3aed', marker: 'nv-arrow-violet', label: 'mời / đăng ký' });

  Object.values(N).forEach(n => { svg += nvRoundedNode(n.x, n.y, n.w, n.h, { label: n.label, sub: n.sub, kind: n.kind }); });

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sơ đồ quan hệ tổng quan Đào Tạo" class="nv-flow-svg">${svg}</svg>`;
}

// Sơ Đồ Kiến Trúc Hệ Thống (10/2026, theo yêu cầu người dùng) — toàn cảnh Trình duyệt ↔ Server ↔ SQL
// Server + các hệ thống NGOÀI đang tích hợp thật (xác nhận từng cái bằng cách đọc code, không đoán):
// lib/mailer.js (SMTP, nodemailer), lib/dsmartApiClient.js + routes/purchasing.js (DSmart API — module
// Mua Hàng > BAS, CHỈ KÉO dữ liệu Chiết Khấu/Thưởng NCC vào, cấu hình qua .env DSMART_API_BASE_URL/
// DSMART_API_KEY), jobs/operationOrderApiSync.js (dsmart16 — module Vận Hành, CHỈ ĐẨY dữ liệu Đơn Hàng
// đã tạo ra ngoài, cấu hình qua màn Admin/Cấu Hình API, có assertSafeExternalUrl() chống SSRF). Đây là
// 2 điểm tích hợp TÁCH BIỆT hoàn toàn (2 chiều dữ liệu ngược nhau, 2 nguồn cấu hình khác nhau) dù cùng
// nhắc tới tên "DSmart" — cố tình vẽ thành 2 node riêng để không gây hiểu lầm là 1 kết nối duy nhất.
function renderNVSystemArchitectureOverview() {
  const W = 940, H = 400;
  const N = {
    client:    { x: 20,  y: 168, w: 190, h: 68, label: 'Trình Duyệt (SPA)', sub: 'index.html + JS modules', kind: 'actor' },
    server:    { x: 340, y: 142, w: 250, h: 96, label: 'Server Node.js / Express', sub: 'PM2 cluster mode, xác thực JWT', kind: 'hub' },
    sqlServer: { x: 340, y: 288, w: 180, h: 64, label: 'SQL Server', sub: 'AppData, Records, Users', kind: 'approved' },
    localDisk: { x: 550, y: 288, w: 180, h: 64, label: 'Ổ Đĩa Cục Bộ', sub: 'Thư mục uploads/', kind: 'approved' },
    smtp:      { x: 740, y: 16,  w: 180, h: 64, label: 'Máy Chủ SMTP', sub: 'Gửi email thông báo/OTP', kind: 'reference' },
    dsmartBas: { x: 740, y: 142, w: 180, h: 64, label: 'DSmart API (BAS)', sub: 'Chiết Khấu/Thưởng NCC', kind: 'reference' },
    dsmart16:  { x: 740, y: 268, w: 180, h: 64, label: 'dsmart16 (bên ngoài)', sub: 'Nhận Đơn Hàng (Vận Hành)', kind: 'reference' },
  };
  const cx = (k) => N[k].x + N[k].w / 2, cy = (k) => N[k].y + N[k].h / 2;
  const bottom = (k) => ({ x: cx(k), y: N[k].y + N[k].h });
  const top = (k) => ({ x: cx(k), y: N[k].y });
  const side = (k, dir) => ({ x: dir === 'l' ? N[k].x : N[k].x + N[k].w, y: cy(k) });

  let svg = `<defs>${nvArrowMarker('nv-arrow', '#9ca3af')}${nvArrowMarker('nv-arrow-violet', '#7c3aed')}${nvArrowMarker('nv-arrow-gray', '#9ca3af')}</defs>`;

  svg += nvEdge(side('client', 'r').x, side('client', 'r').y, side('server', 'l').x, side('server', 'l').y, { color: '#9ca3af', marker: 'nv-arrow', label: 'HTTPS · API (JWT)' });
  svg += nvEdge(bottom('server').x - 60, bottom('server').y, top('sqlServer').x, top('sqlServer').y, { color: '#7c3aed', marker: 'nv-arrow-violet', label: 'Đọc / Ghi dữ liệu' });
  svg += nvEdge(bottom('server').x + 20, bottom('server').y, top('localDisk').x, top('localDisk').y, { color: '#7c3aed', marker: 'nv-arrow-violet', label: 'Lưu file đính kèm' });
  svg += nvEdge(side('server', 'r').x, side('server', 'r').y - 30, side('smtp', 'l').x, side('smtp', 'l').y, { color: '#9ca3af', marker: 'nv-arrow-gray', dashed: true, label: 'Gửi email (SMTP)' });
  svg += nvEdge(side('dsmartBas', 'l').x, side('dsmartBas', 'l').y, side('server', 'r').x, side('server', 'r').y, { color: '#9ca3af', marker: 'nv-arrow-gray', dashed: true, label: 'Kéo Chiết Khấu NCC' });
  svg += nvEdge(side('server', 'r').x, side('server', 'r').y + 30, side('dsmart16', 'l').x, side('dsmart16', 'l').y, { color: '#9ca3af', marker: 'nv-arrow-gray', dashed: true, label: 'Đẩy Đơn Hàng (định kỳ)' });

  Object.values(N).forEach(n => { svg += nvRoundedNode(n.x, n.y, n.w, n.h, { label: n.label, sub: n.sub, kind: n.kind }); });

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sơ đồ kiến trúc tổng thể hệ thống và liên kết bên ngoài" class="nv-flow-svg">${svg}</svg>`;
}

// Sơ đồ hub cho "🔀 Nghiệp Vụ Nâng Cao" (SYSTEM_DOCS.sysAdvWorkflow, từ v23.65) — 4 sub-tab đứng quanh
// hub trung tâm, KHÔNG có mũi tên nối lẫn nhau (4 mục độc lập hoàn toàn về dữ liệu, chỉ gom chung tab).
function renderNVSysAdvWorkflowOverview() {
  const W = 900, H = 320;
  const N = {
    hub:    { x: 360, y: 128, w: 180, h: 64, label: '🔀 Nghiệp Vụ Nâng Cao', sub: '4 sub-tab độc lập', kind: 'hub' },
    mixed:  { x: 20,  y: 16,  w: 210, h: 64, label: '🏬 Quy Trình Đặt Hàng Siêu Thị', sub: 'Người duyệt theo bước' },
    quick:  { x: 20,  y: 240, w: 210, h: 64, label: '⚡ Áp Dụng Nhanh', sub: 'Set nhanh số bước' },
    groups: { x: 670, y: 16,  w: 210, h: 64, label: '🖋️ Nhóm Phê Duyệt Trình/HĐ', sub: 'Văn Bản Trình + Hợp Đồng' },
    special:{ x: 670, y: 240, w: 210, h: 64, label: '🧩 Nhóm Quyền Đặc Biệt', sub: '4 cấu hình toàn hệ thống' },
  };
  const cx = (k) => N[k].x + N[k].w / 2, cy = (k) => N[k].y + N[k].h / 2;
  let svg = `<defs>${nvArrowMarker('nv-arrow-hub', '#7c3aed')}</defs>`;
  ['mixed', 'quick', 'groups', 'special'].forEach(k => {
    svg += `<line x1="${cx('hub')}" y1="${cy('hub')}" x2="${cx(k)}" y2="${cy(k)}" stroke="#d1d5db" stroke-width="1.5" stroke-dasharray="4,4"/>`;
  });
  Object.values(N).forEach(n => { svg += nvRoundedNode(n.x, n.y, n.w, n.h, { label: n.label, sub: n.sub, kind: n.kind }); });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sơ đồ 4 sub-tab độc lập của Nghiệp Vụ Nâng Cao" class="nv-flow-svg">${svg}</svg>`;
}

// ===================== Sơ đồ "Bước/Bước + Ai Duyệt" (10/2026, theo yêu cầu người dùng) =====================
// Dùng cho MỌI module đi qua engine phê duyệt dùng chung theo phòng ban (lib/workflowEngine.js
// MODULE_CONFIGS: docs/submissions/carRegs/officeReqs/vppRegistrations/contracts/itPriceApprovals/
// operationOrders/paymentRequests) — khác renderNVFlow() (1 chuỗi ngang đơn giản, gộp cả cụm nhiều bước
// phòng ban thành 1 node "Duyệt" DUY NHẤT) ở chỗ vẽ RÕ RA từng BƯỚC + từng BƯỚC con bên trong Bước Phê
// Duyệt, kèm khối chú giải "ai là người phê duyệt" (2 cơ chế 🧭 Theo vị trí / 👤 Theo người cụ thể) và
// các nhánh rẽ (Từ chối/Yêu cầu bổ sung/...). KHÔNG hard-code tên người duyệt thật (mỗi phòng ban admin
// tự cấu hình khác nhau) — chỉ vẽ ĐÚNG cơ chế chung, và luôn nhắc người đọc bấm "🔍 Xem Quy Trình" ở màn
// tạo đề xuất để biết chính xác ai sẽ duyệt hồ sơ CỦA MÌNH theo đúng cấu hình hiện tại.
function nvApprovalBox(x, y, w, h, opts) {
  const { title, lines, stroke, fill, dashed, titleColor } = opts;
  const dash = dashed ? ' stroke-dasharray="6,4"' : '';
  let out = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="2"${dash}/>`;
  out += `<text x="${x + w / 2}" y="${y + 20}" text-anchor="middle" font-size="12" font-weight="700" fill="${titleColor || stroke}">${escapeHtml(title)}</text>`;
  const wrapped = (lines || []).flatMap(l => nvWrapLines(l, Math.floor((w - 16) / 5.6)));
  wrapped.forEach((line, i) => {
    out += `<text x="${x + w / 2}" y="${y + 40 + i * 14}" text-anchor="middle" font-size="10.5" fill="#374151">${escapeHtml(line)}</text>`;
  });
  return out;
}

function nvApprovalArrow(x1, y1, x2, y2, opts = {}) {
  const color = opts.color || '#334155';
  const dash = opts.dashed ? ' stroke-dasharray="5,4"' : '';
  let out = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2"${dash} marker-end="url(#nva-arrow)"/>`;
  if (opts.label) {
    out += `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 8}" text-anchor="middle" font-size="9.5" fill="${color}" paint-order="stroke" stroke="#ffffff" stroke-width="3">${escapeHtml(opts.label)}</text>`;
  }
  return out;
}

// spec = { ariaLabel, khau1:{title,lines}, khau2Title?, steps:[{title,lines}], khau3?:{title,lines}|null,
//          khau4:{title,lines}, branches:[{title,lines,tone:'red'|'amber'}], legendLines?:[string] }
function renderNVApprovalFlow(spec) {
  const nodeW = 196, nodeH = 112, gapX = 22, marginX = 26;
  const steps = spec.steps || [];
  const hasKhau3 = !!spec.khau3;
  const cols = 1 + steps.length + (hasKhau3 ? 1 : 0);
  const totalW = marginX * 2 + cols * nodeW + (cols - 1) * gapX;
  const row1Y = 54;
  const colX = (i) => marginX + i * (nodeW + gapX);

  const branches = spec.branches || [];
  const legendLines = spec.legendLines || [
    'Mỗi bước trong "Bước 2" được admin cấu hình theo 1 trong 2 cách:',
    '🧭 Theo vị trí — chọn 1 cặp "Chức danh + Phòng ban": hệ thống TỰ TRA ai đang giữ đúng chức danh đó trong đúng phòng ban đó tại THỜI ĐIỂM duyệt (đổi nhân sự không cần sửa lại cấu hình).',
    '👤 Theo người cụ thể — admin chỉ đích danh 1 hoặc nhiều tài khoản; nếu chọn NHIỀU người, đây là ĐỒNG DUYỆT (tất cả phải duyệt xong mới qua bước kế tiếp).',
    'Muốn biết CHÍNH XÁC ai sẽ duyệt hồ sơ của mình (theo đúng cấu hình hiện tại, không cần đoán hay hỏi admin): bấm nút "🔍 Xem Quy Trình" ngay tại màn tạo đề xuất.',
  ];

  let svg = `<defs>${nvArrowMarker('nva-arrow', '#334155')}</defs>`;

  // Bước 1
  svg += nvApprovalBox(colX(0), row1Y, nodeW, nodeH, { title: spec.khau1.title, lines: spec.khau1.lines, stroke: '#3b82f6', fill: '#eff6ff' });
  // Bước (Bước 2)
  steps.forEach((s, i) => {
    const x = colX(1 + i);
    svg += nvApprovalArrow(colX(i) + nodeW, row1Y + nodeH / 2, x, row1Y + nodeH / 2);
    svg += nvApprovalBox(x, row1Y, nodeW, nodeH, { title: s.title, lines: s.lines, stroke: '#16a34a', fill: '#f0fdf4' });
  });
  // Bước 3 (tuỳ chọn)
  if (hasKhau3) {
    const x = colX(1 + steps.length);
    svg += nvApprovalArrow(colX(steps.length) + nodeW, row1Y + nodeH / 2, x, row1Y + nodeH / 2, { dashed: true, color: '#9ca3af', label: 'nếu có' });
    svg += nvApprovalBox(x, row1Y, nodeW, nodeH, { title: spec.khau3.title, lines: spec.khau3.lines, stroke: '#a855f7', fill: '#fdf4ff', dashed: true });
  }

  // Bước 4 — span dưới cụm các bước
  const stepsStartX = colX(1), stepsEndX = colX(cols - 1) + nodeW;
  const k4Y = row1Y + nodeH + 46, k4H = 78;
  const k4W = Math.max(nodeW * 1.4, stepsEndX - stepsStartX);
  const k4X = (stepsStartX + stepsEndX) / 2 - k4W / 2;
  svg += nvApprovalArrow(colX(1) + nodeW / 2, row1Y + nodeH, k4X + k4W * 0.3, k4Y);
  if (hasKhau3) svg += nvApprovalArrow(colX(cols - 1) + nodeW / 2, row1Y + nodeH, k4X + k4W * 0.7, k4Y, { dashed: true, color: '#9ca3af' });
  svg += nvApprovalBox(k4X, k4Y, k4W, k4H, { title: spec.khau4.title, lines: spec.khau4.lines, stroke: '#059669', fill: '#ecfdf5' });

  // Nhánh rẽ
  let brY = k4Y + k4H + 38;
  let legendY = brY;
  if (branches.length) {
    svg += `<text x="${totalW / 2}" y="${brY}" text-anchor="middle" font-size="11.5" font-weight="700" fill="#64748b">⚠️ CÁC NHÁNH KHÁC CÓ THỂ XẢY RA</text>`;
    const brTop = brY + 14, brH = 84;
    const brW = (totalW - marginX * 2 - (branches.length - 1) * 20) / branches.length;
    branches.forEach((b, i) => {
      const x = marginX + i * (brW + 20);
      const tone = b.tone === 'amber' ? { stroke: '#b45309', fill: '#fffbeb' } : { stroke: '#b91c1c', fill: '#fef2f2' };
      svg += nvApprovalBox(x, brTop, brW, brH, { title: b.title, lines: b.lines, stroke: tone.stroke, fill: tone.fill });
    });
    legendY = brTop + brH + 30;
  }

  // Khối chú giải "ai duyệt"
  const legH = 26 + legendLines.reduce((s, l) => s + nvWrapLines(l, Math.floor((totalW - 60) / 6.2)).length * 15 + 8, 0);
  svg += `<rect x="${marginX}" y="${legendY}" width="${totalW - marginX * 2}" height="${legH}" rx="10" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1.5"/>`;
  svg += `<text x="${marginX + 18}" y="${legendY + 22}" font-size="12.5" font-weight="700" fill="#0f172a">🔎 Xem Quy Trình — ai là người phê duyệt ở từng bước?</text>`;
  let ty = legendY + 42;
  legendLines.forEach((l) => {
    const wrapped = nvWrapLines(l, Math.floor((totalW - 60) / 6.2));
    wrapped.forEach((line) => {
      svg += `<text x="${marginX + 18}" y="${ty}" font-size="10.8" fill="#475569">${escapeHtml(line)}</text>`;
      ty += 15;
    });
    ty += 8;
  });

  const totalH = legendY + legH + 16;
  return `<svg viewBox="0 0 ${totalW} ${totalH}" role="img" aria-label="${escapeHtml(spec.ariaLabel || 'Sơ đồ bước, bước và ai duyệt')}" class="nv-flow-svg">${svg}</svg>`;
}

// Phê Duyệt Giá Bán Lẻ/Bán Buôn — 2 cơ chế duyệt KHÁC NHAU thật sự (xem lib/workflowEngine.js
// MODULE_CONFIGS.itPriceApprovals.resolveWfConfig): Bán Lẻ duyệt THEO PHÒNG BAN (itPriceDeptWorkflows,
// cùng engine dùng chung với Tài Liệu/Đăng Ký Xe...), Bán Buôn duyệt THEO MỨC MARGIN/CHIẾT KHẤU đã chọn
// (itPriceTierWorkflows) — vẫn CÙNG 1 cơ chế 🧭 Theo vị trí/👤 Theo người cụ thể trong từng bước, chỉ
// khác CĂN CỨ chọn ra bộ bước nào áp dụng (phòng ban của người đề xuất, hay mức Margin/Chiết Khấu họ
// chọn khi tạo đề xuất).
function renderNVItPriceApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Phê Duyệt Giá Bán Lẻ/Bán Buôn: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — ĐỀ XUẤT', lines: ['Bán Lẻ: Mua Hàng · Bán Buôn: Vận Hành', 'Tải bảng giá Excel + Lý do', 'Có thể bấm "🔍 Xem Quy Trình"'] },
    steps: [
      { title: 'BƯỚC 2 · BƯỚC 1', lines: ['Bán Lẻ: theo cấu hình phòng ban', 'Bán Buôn: theo mức Margin/Chiết Khấu đã chọn', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · BƯỚC 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 bước', '(admin cấu hình 1-3 bước mỗi phòng ban/mức)'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Cuối', 'Lớp duyệt bổ sung do người đề xuất tự chọn, chạy SAU các bước trên'] },
    khau4: { title: 'BƯỚC 4 — IT ÁP GIÁ & HOÀN TẤT', lines: ['Đội Hỗ Trợ IT (quyền itPriceSupport) nhận hồ sơ đã duyệt → áp giá thật vào hệ thống bán hàng → xác nhận hoàn tất'] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Người duyệt bước đang chờ dừng hẳn quy trình', 'Người đề xuất nhận thông báo, phải tạo lại'] },
      { title: '✉️ YÊU CẦU BỔ SUNG', tone: 'amber', lines: ['Người duyệt HOẶC đội IT yêu cầu nộp thêm tệp', 'Nếu đến giữa chừng: các bước đã duyệt bị vô hiệu, về lại Bước 1'] },
      { title: '🚨 TỪ CHỐI KHẨN', tone: 'red', lines: ['Chỉ áp dụng SAU Bước 4, trước khi áp giá', 'Người có quyền itPriceEmergencyRejectApprove xét huỷ'] },
    ],
  });
}

// Tài Liệu — docs (dept-based, appendExtraApprovalLayers -> Bước 3 CÓ, supportsRequestChanges tức "Yêu
// Cầu Bổ Sung" trả hẳn về NHÁP để người tải lên sửa toàn bộ nội dung, khác itPriceApprovals.
function renderNVDocApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Tài Liệu: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — TẢI LÊN', lines: ['Chọn Phòng Ban Trình + Phân Loại', 'Tải tệp tài liệu'] },
    steps: [
      { title: 'BƯỚC 2 · BƯỚC 1', lines: ['Theo cấu hình phòng ban trình', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · BƯỚC 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 bước'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Cuối', 'Lớp duyệt bổ sung tự chọn, chạy SAU các bước trên'] },
    khau4: { title: 'BƯỚC 4 — ĐÃ DUYỆT', lines: ['Có thể tạo phiên bản mới (version kế tiếp) cho tài liệu này sau này'] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Người duyệt bước đang chờ dừng hẳn quy trình', 'Người tải lên phải tạo hồ sơ mới'] },
      { title: '✉️ YÊU CẦU BỔ SUNG', tone: 'amber', lines: ['Trả hẳn hồ sơ về NHÁP', 'Người tải lên sửa lại toàn bộ nội dung + tệp, gửi lại từ Bước 1'] },
    ],
  });
}

// Đăng Ký Xe — carRegs (dept-based, Bước 3 CÓ). Bước 4 đặc thù: điều phối + lái xe + đánh giá (không
// đi qua engine duyệt chung nữa, xem applyWorkflowAction() nhánh carRegs/lib/recordActions.js).
function renderNVCarApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Đăng Ký Xe: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — ĐĂNG KÝ LỊCH TRÌNH', lines: ['Điểm đi/đến, thời gian, mục đích sử dụng'] },
    steps: [
      { title: 'BƯỚC 2 · BƯỚC 1', lines: ['Theo cấu hình phòng ban đăng ký', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · BƯỚC 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 bước'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Cuối', 'Lớp duyệt bổ sung tự chọn, chạy SAU các bước trên'] },
    khau4: { title: 'BƯỚC 4 — ĐIỀU PHỐI → LÁI XE → ĐÁNH GIÁ', lines: ['Người điều hành xe gán xe+tài xế → lái xe xác nhận & báo KM → người đăng ký đánh giá 1-5 sao'] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Người duyệt bước đang chờ nêu lý do, dừng hẳn'] },
      { title: '🔄 ĐỔI LỘ TRÌNH SAU KHI ĐÃ DUYỆT', tone: 'amber', lines: ['Người đăng ký đổi lộ trình/ngày giờ', 'Phiếu tự quay lại Bước 1, phải duyệt lại từ đầu'] },
    ],
  });
}

// Văn Phòng Phẩm — vppRegistrations (dept-based, Bước 3 CÓ). "Chờ duyệt" trong sơ đồ cũ thực ra vẫn là
// đúng N bước phòng ban như mọi module khác — chỉ khác ở chỗ còn có 1 lớp KIỂM TRA HẠN MỨC tự động chạy
// TRƯỚC khi vào hàng chờ duyệt (chặn ngay lúc Gửi nếu vượt ngân sách phòng ban).
function renderNVVppApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Văn Phòng Phẩm: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — CHỌN MẶT HÀNG', lines: ['Từ Danh Mục VPP — hệ thống tự kiểm tra hạn mức ngân sách phòng ban trước khi cho Gửi'] },
    steps: [
      { title: 'BƯỚC 2 · BƯỚC 1', lines: ['Theo cấu hình phòng ban', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · BƯỚC 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 bước'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Cuối', 'Lớp duyệt bổ sung tự chọn, chạy SAU các bước trên'] },
    khau4: { title: 'BƯỚC 4 — CẤP PHÁT', lines: [''] },
    branches: [
      { title: '🚫 VƯỢT HẠN MỨC', tone: 'amber', lines: ['Chặn ngay lúc Gửi phê duyệt (server tự kiểm tra lại), chưa tới bước duyệt nào'] },
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Người duyệt bước đang chờ dừng hẳn — hồ sơ coi như kết thúc'] },
      { title: '✉️ YÊU CẦU BỔ SUNG', tone: 'amber', lines: ['Trả về NHÁP cho người đăng ký sửa lại rồi gửi lại'] },
    ],
  });
}

// Mua Bán/Sửa Chữa (officeReqs) + Thanh Toán (paymentRequests) — 2 quy trình TÁCH RIÊNG trên cùng 1
// trang tài liệu, cả 2 đều dept-based + Bước 3 CÓ. Từ v33.40 Thanh Toán cũng có nhánh Từ Chối.
function renderNVOfficeApprovalFlow() {
  const a = renderNVApprovalFlow({
    ariaLabel: 'Quy trình Mua Bán/Sửa Chữa: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — ĐỀ XUẤT', lines: ['Mua Sắm (có bảng hạng mục) hoặc Sửa Chữa (1 dòng tổng)'] },
    steps: [
      { title: 'BƯỚC 2 · BƯỚC 1', lines: ['Theo cấu hình phòng ban × phân hệ Mua Sắm/Sửa Chữa', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · BƯỚC 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 bước'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Cuối', 'Lớp duyệt bổ sung tự chọn, chạy SAU các bước trên'] },
    khau4: { title: 'BƯỚC 4 — TẢI TÀI LIỆU KÝ', lines: ['Bắt buộc phải có mới hiện nút chuyển sang Thanh Toán'] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Người duyệt bước đang chờ dừng hẳn quy trình'] },
      { title: '✉️ YÊU CẦU BỔ SUNG', tone: 'amber', lines: ['Trả về NHÁP cho người đề xuất sửa lại rồi gửi lại'] },
    ],
  });
  const b = renderNVApprovalFlow({
    ariaLabel: 'Quy trình Thanh Toán: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — LẬP THANH TOÁN', lines: ['Từ đề xuất đã có Tài Liệu Ký, hoặc tạo thủ công'] },
    steps: [
      { title: 'BƯỚC 2 · BƯỚC 1', lines: ['Theo cấu hình phòng ban kế toán', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · BƯỚC 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 bước'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Cuối', 'Lớp duyệt bổ sung tự chọn, chạy SAU các bước trên'] },
    khau4: { title: 'BƯỚC 4 — ĐÃ THANH TOÁN', lines: ['Người KHÁC người lập xác nhận đã chi, bắt buộc đính kèm chứng từ — khoá cứng, không sửa/xoá được nữa'] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Người lập sửa rồi Gửi Lại, duyệt lại từ bước 1'] },
      { title: '✉️ YÊU CẦU BỔ SUNG', tone: 'amber', lines: ['Trả về người lập bổ sung hồ sơ rồi Gửi Lại'] },
    ],
  });
  return `<div class="mb-2 text-[11px] font-bold uppercase tracking-wide text-gray-500">🛒 Mua Sắm / Sửa Chữa</div>${a}<div class="mt-8 mb-2 text-[11px] font-bold uppercase tracking-wide text-gray-500">💰 Thanh Toán (luồng riêng, bắt đầu SAU khi có Tài Liệu Ký)</div>${b}`;
}

// Ngân Sách 2.0 — budgetEntries (dept-based nhưng KHÔNG gọi appendExtraApprovalLayers -> Bước 3 KHÔNG
// áp dụng cho module này). Duyệt xong KHÔNG kết thúc — tự sinh thêm dòng "Phê Duyệt"/"Sử Dụng".
function renderNVBudgetApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Ngân Sách — Đề Xuất: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — ĐỀ XUẤT', lines: ['Người đề xuất nhập dòng ngân sách theo Năm/Tháng riêng từng dòng'] },
    steps: [
      { title: 'BƯỚC 2 · BƯỚC 1', lines: ['Trưởng phòng/người quản lý ngân sách của phòng ban', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · BƯỚC 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 bước'] },
    ],
    khau4: { title: 'BƯỚC 3 — TỰ SINH PHÊ DUYỆT & SỬ DỤNG', lines: ['Duyệt xong tự sinh 1 dòng "Phê Duyệt" tương ứng + dòng "Sử Dụng" (cha) — không tự tạo tay'] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Người đề xuất sửa & gửi lại'] },
      { title: '🔒 KỲ NGÂN SÁCH ĐÃ ĐÓNG SỔ', tone: 'amber', lines: ['Chặn hẳn Duyệt/Từ chối nếu kỳ đã đóng sổ (hết hạn hoặc admin đóng tay)'] },
    ],
  });
}

// Vận Hành — 2 luồng: QLDA (renderNVFlow cũ, KHÔNG có phê duyệt) + Đơn Hàng (operationOrders, CÓ phê
// duyệt — duyệt theo MỨC GIÁ TRỊ đơn hàng tự tính, KHÔNG theo phòng ban cố định như các module khác,
// Bước 3 vẫn CÓ vì appendExtraApprovalLayers() được gọi bên trong resolveOperationOrderWorkflow()).
// Kết hợp 2 sơ đồ của module Vận Hành: QLDA (renderNVFlow cũ, KHÔNG có phê duyệt) ở trên, Đơn Hàng
// (CÓ phê duyệt, bước/bước/ai duyệt) ở dưới — 2 luồng độc lập hoàn toàn trên cùng 1 trang tài liệu.
function renderNVVanHanhFlow() {
  const qlda = renderNVFlow({ ariaLabel: 'Quy trình Mở Mới/Sửa Chữa Siêu Thị (QLDA)', chain: [
    { label: 'Tạo hồ sơ', sub: 'Mở mới hoặc sửa chữa — có hiệu lực NGAY, không qua ai duyệt', kind: 'approved' },
    { label: 'Danh mục đầu tư', sub: 'Nhập hạng mục, đối chiếu Ngân Sách Phê Duyệt/Còn Lại' },
    { label: 'Thực hiện', sub: 'Cây công việc nhiều cấp — chỉ công việc lá cập nhật tiến độ' },
    { label: 'Nghiệm thu', sub: 'Xác nhận từng công việc' },
  ] });
  const donHang = renderNVVanHanhOrderApprovalFlow();
  return `<div class="mb-2 text-[11px] font-bold uppercase tracking-wide text-gray-500">🏬 Mở Mới/Sửa Chữa Siêu Thị (QLDA) — KHÔNG có phê duyệt</div>${qlda}<div class="mt-8 mb-2 text-[11px] font-bold uppercase tracking-wide text-gray-500">📦 Đơn Hàng — luồng RIÊNG, CÓ phê duyệt</div>${donHang}`;
}

function renderNVVanHanhOrderApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Đơn Hàng (Vận Hành): bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — TẠO ĐƠN HÀNG', lines: ['Đặt Hàng Tại Siêu Thị hoặc Đặt Hàng Tại HO'] },
    steps: [
      { title: 'BƯỚC 2 — DUYỆT THEO MỨC GIÁ TRỊ', lines: ['Hệ thống TỰ TÍNH mức theo số tiền đơn hàng (Siêu Thị: 3 mức · HO: 2 mức)', 'Mỗi mức có số bước/người duyệt riêng', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Cuối', 'Lớp duyệt bổ sung tự chọn, chạy SAU bước trên'] },
    khau4: { title: 'BƯỚC 4 — NHẬN HÀNG & HOÀN TẤT', lines: ['Mục "🧾 Duyệt Nhập/Hủy Đơn Hàng" để duyệt nhập/huỷ đơn, không đi qua QLDA'] },
    branches: [
      { title: '❌ TỪ CHỐI / ✉️ YÊU CẦU BỔ SUNG', tone: 'amber', lines: ['Người duyệt bước đang chờ từ chối hẳn, hoặc yêu cầu bổ sung đưa về sửa & gửi lại'] },
    ],
  });
}

// Văn Bản Trình — submissions (theo Loại Văn Bản × Phòng Ban, CÙNG cơ chế 🧭/👤 như mọi module, nhưng
// SNAPSHOT effectiveSteps/effectiveApprovers ngay lúc gửi nếu có — sửa cấu hình sau đó KHÔNG đổi hồ sơ
// đã gửi). "Nhóm Phê Duyệt Bổ Sung" là lớp phụ RIÊNG của module này (không dùng chung dữ liệu với "Nhóm
// Phê Duyệt Cuối" ở 7 module kia) nhưng đóng vai trò y hệt — nối thêm bước vào CUỐI quy trình gốc.
function renderNVSubmissionApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Văn Bản Trình: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — SOẠN THẢO', lines: ['Chọn Phòng Ban Trình, Loại Tờ Trình, Cấp Phê Duyệt Cuối Cùng'] },
    steps: [
      { title: 'BƯỚC 2 · LỚP 1', lines: ['Theo Loại Văn Bản × Phòng Ban — snapshot ngay lúc gửi', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · LỚP 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 lớp'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Bổ Sung', 'Người trình tự chọn thêm theo Cấp Phê Duyệt Cuối Cùng — nối vào CUỐI quy trình gốc'] },
    khau4: { title: 'BƯỚC 4 — BAN HÀNH / LƯU TRỮ', lines: [''] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Bắt buộc nêu lý do — dừng hẳn, sửa & trình lại từ đầu'] },
      { title: '💬 NHÓM "XIN Ý KIẾN" (không chặn)', tone: 'amber', lines: ['Kênh tham khảo song song, KHÔNG phải bước duyệt thật — không cần chờ mới đi tiếp'] },
    ],
  });
}

// Hợp Đồng — contracts "Phê Duyệt" (dept-based hoặc snapshot theo contractApprovalGroups RIÊNG, khác
// dữ liệu nhóm của Văn Bản Trình). Bước 3 ở đây gọi "Nhóm Phê Duyệt Bổ Sung" cùng cơ chế Cấp Phê Duyệt
// Cuối Cùng như Văn Bản Trình, nhưng KHÔNG có loại "Xin Ý Kiến". "Quản Lý HĐ/Tài liệu ký" là 1 quy trình
// PHỤ riêng biệt (đơn giản theo phòng ban, không snapshot) — chỉ nhắc ở Bước 4, không vẽ diagram riêng.
function renderNVContractApprovalFlow() {
  return renderNVApprovalFlow({
    ariaLabel: 'Quy trình Hợp Đồng: bước, bước và ai duyệt',
    khau1: { title: 'BƯỚC 1 — SOẠN HỢP ĐỒNG', lines: ['Chọn Phòng Ban Quản Lý, Loại Pháp Lý, Cấp Phê Duyệt Cuối Cùng'] },
    steps: [
      { title: 'BƯỚC 2 · LỚP 1', lines: ['Theo phòng ban — hoặc snapshot theo Nhóm Phê Duyệt Hợp Đồng', '🧭 Theo vị trí hoặc 👤 Theo người cụ thể'] },
      { title: 'BƯỚC 2 · LỚP 2', lines: ['Chỉ áp dụng nếu mẫu quy trình đã chọn có ≥2 lớp'] },
    ],
    khau3: { title: 'BƯỚC 3 (TUỲ CHỌN)', lines: ['Nhóm Phê Duyệt Bổ Sung', 'Theo Cấp Phê Duyệt Cuối Cùng — KHÁC Văn Bản Trình: không có loại "Xin Ý Kiến"'] },
    khau4: { title: 'BƯỚC 4 — ĐANG HIỆU LỰC', lines: ['Theo dõi Ngày hết hạn; "Quản Lý HĐ/Tài liệu ký" là quy trình phụ riêng, đơn giản theo phòng ban'] },
    branches: [
      { title: '❌ TỪ CHỐI', tone: 'red', lines: ['Trạng thái riêng, hiện ở Dashboard/Tab Phê Duyệt'] },
      { title: '✏️ CẦN BỔ SUNG (NEEDS_SUPPLEMENT)', tone: 'amber', lines: ['Trạng thái RIÊNG tách khỏi Nháp — người soạn sửa lại rồi gửi lại'] },
    ],
  });
}

function nvFooterCol(title, items) {
  if (!items || !items.length) return '';
  const li = items.map(it => `<li class="py-1.5 border-t first:border-t-0 border-gray-100"><b>${escapeHtml(it.label)}</b> — ${it.text}</li>`).join('');
  return `<div><div class="text-[11px] font-bold uppercase tracking-wide text-gray-500 mb-1">${escapeHtml(title)}</div><ul class="text-[12.5px] text-gray-700 leading-snug list-none">${li}</ul></div>`;
}

// "Cách Thao Tác" — hướng dẫn CLICK-BY-CLICK (khác `flow`/`footer` vốn giải thích NGHIỆP VỤ/quy tắc,
// không nói "bấm nút gì, tab nào"). `steps` là mảng {role?, text} theo ĐÚNG thứ tự thao tác thật trên
// UI — role gắn nhãn "ai làm bước này" (Người đăng ký/Người duyệt/...), để trống nếu bước không gắn
// riêng 1 vai trò cụ thể (VD bước xem báo cáo, ai có quyền cũng làm được). Chỉ viết dạng TEXT (không
// kèm ảnh chụp màn hình) — tên tab/nút/field id phải khớp ĐÚNG với HTML/JS thật tại thời điểm viết, để
// không lạc hậu ngay khi UI đổi thì phải cập nhật lại đoạn text tương ứng (rẻ hơn nhiều so với chụp lại
// ảnh). Optional trên từng entry — entry nào chưa có `steps` thì khối này tự ẩn, không hiện rỗng.
function renderNVSteps(steps) {
  if (!steps || !steps.length) return '';
  const li = steps.map((s, idx) => `
    <li class="flex gap-3 py-2 border-t first:border-t-0 border-gray-100">
      <div class="shrink-0 w-6 h-6 rounded-full bg-teal-600 text-white text-[11px] font-bold flex items-center justify-center">${idx + 1}</div>
      <div class="flex-1 text-[13px] text-gray-700 leading-relaxed">${s.role ? `<span class="inline-block text-[10px] font-bold uppercase tracking-wide text-teal-700 bg-teal-50 border border-teal-200 rounded px-1.5 py-0.5 mr-1.5 align-middle">${escapeHtml(s.role)}</span>` : ''}${s.text}</div>
    </li>`).join('');
  return `
    <div class="text-[13px] font-bold uppercase tracking-wide text-gray-700 mb-3 pb-1.5 border-b mt-6">🛠️ Cách Thao Tác</div>
    <ul class="list-none mb-2">${li}</ul>
  `;
}

// ===================== Nội dung nghiệp vụ =====================
// text.text trong footer items được phép chứa HTML tối giản (<code>, <b>) — nội dung TĨNH do dev tự viết,
// không phải input người dùng, nên không cần escape ở đây (khác escapeHtml() dùng cho label trong SVG).

const NGHIEP_VU_DOCS = {
  doc: {
    icon: '📄', title: 'Tài Liệu', badge: 'Mở cho mọi nhân viên',
    desc: 'Quản lý văn bản nội bộ theo mã số tự động, mỗi lần cập nhật lại tạo ra 1 phiên bản mới (bản cũ vẫn giữ nguyên để tra cứu), phê duyệt theo đúng quy trình của từng phòng ban.',
    isCustomFlow: true, customFlowRenderer: 'renderNVDocApprovalFlow',
    steps: [
      { role: 'Người tải lên', text: 'vào tab <b>📂 Tài liệu</b> → điền form "📄 Tải Lên Tài Liệu Mới": chọn Loại thao tác "➕ Nhập mới", Phòng Ban Trình, Phân Loại (mã tài liệu tự sinh theo 2 mục này), Tên/Tiêu Đề, Tệp Tài Liệu, Trích Lục/Tóm Tắt Nội Dung → bấm <b>"Gửi phê duyệt"</b>.' },
      { role: 'Người duyệt', text: 'vào mục <b>✅ Phê Duyệt</b> (sidebar, ngay dưới Trang chủ) → tìm đúng hồ sơ Tài Liệu đang chờ mình duyệt (theo cấu hình luồng duyệt của phòng ban) → bấm Duyệt hoặc Từ chối.' },
      { role: 'Người tải lên', text: 'muốn thêm phiên bản mới cho tài liệu đã có (không xoá bản cũ): chọn Loại thao tác "🔄 Cập nhật (thêm version cho tài liệu đã có)" → chọn đúng tài liệu ở "Chọn Mã Tài Liệu Cần Cập Nhật" (chỉ hiện tài liệu đã duyệt xong) → tải file mới → gửi lại như bước 1.' },
      { role: 'Người có quyền Phát Hành', text: 'tài liệu phải ở trạng thái <b>Đã duyệt</b> trước — mở hồ sơ ra, bấm <b>"📢 Phát Hành"</b> (tuỳ chọn, không bắt buộc với mọi tài liệu) để công khai ĐÚNG phiên bản đó cho những người có quyền "Xem/Tải Tài Liệu Đã Phát Hành", bất kể phòng ban/quy trình duyệt gốc. Muốn ẩn lại thì bấm <b>"📕 Hủy Phát Hành"</b> trên chính phiên bản đó.' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, tài liệu đã phát hành ở tab con <b>📣 Tài Liệu Phát Hành</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Gửi xong tự về Danh Sách. Hồ sơ bị yêu cầu bổ sung thì bấm "✏️ Sửa &amp; Gửi Lại" và sửa ngay trong cửa sổ hiện ra. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Ai xem được gì', text: 'quản trị viên xem được tất cả; người tải tài liệu lên luôn xem được bài của mình dù đang ở bước nào; một số người chỉ được xem bản đã duyệt, một số khác chỉ xem bản chưa duyệt — 2 quyền này tách biệt, không cộng dồn; người phê duyệt xem đúng hồ sơ thuộc phòng ban mình phụ trách. Quản lý trực tiếp (hoặc cấp cao hơn — đệ quy mọi cấp theo Cơ Cấu Tổ Chức) của người tải lên cũng tự xem được, không cần cấp quyền gì thêm (10/2026). Riêng người CHỈ có quyền "Xem Tài Liệu Đã Phát Hành" (10/2026) xem được MỌI tài liệu đã bấm Phát Hành, cộng thêm vào các lớp trên — không thay thế lớp nào.' },
      { label: 'Tạo phiên bản mới', text: 'không tạo được phiên bản mới nếu bản mới nhất đang chờ duyệt hoặc còn là bản nháp; nếu bản mới nhất bị từ chối thì vẫn tạo phiên bản mới bình thường. Mọi phiên bản trong 1 "gia đình" tài liệu LUÔN cùng Phòng Ban/Phân Loại với bản gốc (server tự khoá cứng) — kể cả khi 1 phiên bản bị người duyệt yêu cầu bổ sung rồi "Sửa & Gửi Lại" (từ 9/2026) cũng không đổi được Phòng Ban/Phân Loại khác bản gốc, tránh né nhầm sang quy trình duyệt của phòng ban khác. Tải lên luôn tự khoá đúng phòng ban của chính người tải (10/2026).' },
      { label: 'Phát hành có giới hạn (từ v33.25)', text: 'khi bấm 🚀 Phát Hành, chọn <b>Toàn công ty</b> (người có quyền "Xem tài liệu Đã Phát Hành") hoặc <b>Giới hạn</b> theo Khối Văn Phòng, siêu thị, phòng, chức danh, từng người. Thuộc một trong các mục là xem được, chỉ cần vào được module Tài Liệu; người ngoài phạm vi thì không xem được dù có quyền trên. Đổi sau bằng nút <b>✏️ Người Xem</b> ở Chi Tiết, hoặc ở 📊 Báo Cáo → Văn Bản Đã Phát Hành (dùng được cả khi mình nằm ngoài phạm vi). Phát hành lại hoặc phát hành phiên bản mới thì hệ thống chọn sẵn người xem của lần trước. Ai chuyển phòng hoặc đổi chức danh thì quyền xem tự đổi theo.' },
      { label: '📊 Báo Cáo văn bản (từ v33.25)', text: 'tab con dành cho quản trị viên và người có quyền Phát Hành: <b>Tổng Hợp</b> theo phòng, <b>Văn Bản Đã Phát Hành</b> (bấm số người để xem phát hành cho những ai), <b>Ai Được Xem Gì</b>; có Xuất Excel.' },
      { label: 'Phát Hành theo phiên bản (đổi ở v33.44)', text: 'phát hành phiên bản mới thì các phiên bản cũ của cùng tài liệu tự ngừng phát hành, vẫn còn trong lịch sử phiên bản. Phiên bản mới đang phát hành thì không phát hành lại bản cũ được: muốn dùng lại bản cũ, hủy phát hành bản mới trước. Bản cũ còn phát hành song song từ trước có nhãn "Bản cũ còn phát hành, nên hủy".' },
    ], right: [
      { label: 'Mã trùng', text: 'nếu 2 người cùng tạo tài liệu cùng lúc và mã bị trùng, hệ thống tự đổi sang mã kế tiếp — người dùng không thấy lỗi gì cả.' },
    ] },
  },
  submission: {
    icon: '📜', title: 'Văn Bản Trình / Tờ Trình', badge: 'Duyệt nhiều lớp',
    desc: 'Tờ trình nội bộ với số lớp phê duyệt tự cấu hình được (không cố định 1 bước) — mỗi lớp là 1 nhóm người duyệt riêng, phải qua hết lớp trước mới tới lớp sau.',
    isCustomFlow: true, customFlowRenderer: 'renderNVSubmissionApprovalFlow',
    steps: [
      { role: 'Người trình', text: 'vào mục <b>📜 Văn bản trình</b> (sidebar) → điền form: Phòng Ban Trình, Loại Tờ Trình, Cấp Phê Duyệt Cuối Cùng, Tên/Trích Yếu Tờ Trình, Độ Khẩn, Tờ Trình (file) → nếu cần chọn thêm Nhóm Phê Duyệt bổ sung/Xin Ý Kiến thì bấm ô "Phê Duyệt" chọn cụ thể từng nhóm → điền Nội Dung Trình Chi Tiết → bấm <b>"Gửi phê duyệt"</b>.' },
      { text: 'Muốn xem trước cả chuỗi các bước duyệt sẽ đi qua (bao gồm cả nhóm bổ sung vừa chọn) trước khi gửi: bấm <b>"🔍 Xem Quy Trình"</b> ngay trên form.' },
      { role: 'Người duyệt', text: 'vào mục <b>✅ Phê Duyệt</b> (sidebar) → tìm đúng hồ sơ đang chờ mình duyệt ở đúng lớp hiện tại → bấm Duyệt hoặc Từ chối (bắt buộc nêu lý do khi từ chối) — duyệt xong lớp này mới chuyển sang lớp kế tiếp.' },
      { role: 'Người duyệt (bước hiện tại)', text: 'muốn hỏi ý kiến người khác TRƯỚC khi tự quyết: bấm <b>"🔀 Chuyển Tiếp Xin Ý Kiến"</b> trên hồ sơ đang xử lý → chọn 1 hoặc NHIỀU người cùng lúc (cùng phòng ban hoặc phòng ban khác đều chọn được) → ghi chú (tuỳ chọn) → gửi. Người được chuyển tiếp CHỈ có quyền trả lời lại người đã chuyển tiếp cho mình (không tự duyệt thay được), có thể bình luận và/hoặc đính kèm file, hoặc chuyển tiếp tiếp cho người khác nữa (nhiều tầng).' },
      { role: 'Người được chuyển tiếp', text: 'nhận thông báo chuông + email → mở hồ sơ, xem đúng nhánh của riêng mình (không thấy nhánh người khác được nhờ) → bấm trả lời (bình luận và/hoặc tệp) hoặc chuyển tiếp tiếp cho người khác. Có thể xem toàn bộ hộp thư các lần được nhờ ở khối <b>"📨 Được Nhờ Cho Ý Kiến"</b> trên Dashboard.' },
      { role: 'Người duyệt (bước hiện tại)', text: 'nếu tờ trình có đặt "Ngày Mong Muốn Phê Duyệt" (lúc trình) và thấy cần thêm thời gian xử lý: bấm <b>"⏱️ Gia Hạn Ngày Mong Muốn Phê Duyệt"</b> ngay trong hồ sơ → nhập ngày mới (phải SAU ngày đã đặt) + lý do → xác nhận. Áp dụng NGAY, không cần ai khác đồng ý.' },
      { role: 'Người được chuyển tiếp', text: 'KHÔNG tự gia hạn trực tiếp được — chỉ bấm <b>"⏱️ Đề Nghị Gia Hạn"</b> để gửi ĐỀ NGHỊ (ngày mới + lý do) lên đúng người phê duyệt bước hiện tại; người phê duyệt nhận được banner đề nghị ngay trong hồ sơ, tự quyết <b>"✅ Đồng Ý"</b> (áp dụng luôn) hoặc <b>"❌ Từ Chối"</b> (giữ nguyên, báo lại người đề nghị).' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Gửi xong tự về Danh Sách. Hồ sơ bị yêu cầu bổ sung thì bấm "✏️ Sửa &amp; Gửi Lại" và sửa ngay trong cửa sổ hiện ra. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Lớp duyệt độc lập', text: 'quy trình gốc theo phòng ban có sẵn danh sách người duyệt riêng từng lớp — duyệt xong lớp trước mới hiện ra lớp sau, không thể "duyệt tắt" bỏ qua lớp nào.' },
      { label: 'Nhóm Phê Duyệt bổ sung (10/2026)', text: 'ngoài quy trình gốc, người trình chọn 1 "Cấp Phê Duyệt Cuối Cùng" để xác định những "Nhóm Phê Duyệt" nào được phép chọn thêm — nhóm bị cấp đó khoá thì tự bắt buộc (tick sẵn, không bỏ được), nhóm còn lại tự chọn tuỳ ý. Mỗi nhóm được chọn nối thêm ĐÚNG 1 bước duyệt vào CUỐI quy trình gốc (không thay thế bước nào). Quản lý danh sách nhóm/cấp ở Hệ Thống → Quản Trị → Quản Lý Nhóm Phê Duyệt Trình.' },
      { label: 'Nhóm "Xin Ý Kiến" (không chặn)', text: 'riêng Văn Bản Trình có loại nhóm đánh dấu "không chặn quy trình" — chỉ là kênh tham khảo song song (opinionRequestees), không phải bước duyệt thật, không cần chờ mới đi tiếp; nhóm này có thể được bật thêm quyền "Đề Xuất Thay File" — người trong nhóm được đề xuất thay thế toàn bộ file tờ trình ngay trong bước xử lý của mình.' },
      { label: 'Chuyển Tiếp Xin Ý Kiến (11/2026)', text: 'KHÁC hẳn "Nhóm Xin Ý Kiến" cố định ở trên — đây là kênh hỏi ý kiến TẠM THỜI, do CHÍNH người duyệt bước hiện tại chủ động mở ra cho bất kỳ ai (không cần admin cấu hình trước), chọn được nhiều người 1 lúc. Chỉ quyết định của người duyệt chính mới tính vào luồng duyệt chính (hiển thị ngang); mọi nhánh chuyển tiếp chỉ hiện dọc riêng cho người liên quan, không ảnh hưởng tới việc hồ sơ có được duyệt qua bước hay không.' },
    ], right: [
      { label: 'Không tự duyệt', text: 'người tạo tờ trình không được nằm trong danh sách duyệt của chính tờ trình đó.' },
      { label: 'Huỷ đề xuất thay thế đang treo (9/2026)', text: 'tờ trình đang chờ người trình xác nhận 1 đề xuất thay thế file thì bị khoá mọi thao tác khác — nếu người trình không còn xử lý được (nghỉ việc/khoá tài khoản/đi vắng), Quản Trị Viên HOẶC chính người đã đề xuất bấm "🚫 Huỷ Đề Xuất Thay Thế" trong modal Bút Phê để gỡ, hồ sơ quay lại xử lý bình thường ở ĐÚNG bước hiện tại.' },
      { label: 'Loại tờ trình / Độ khẩn xác minh ở server (9/2026)', text: 'phải khớp đúng danh mục admin cấu hình — giá trị lệch trước đây âm thầm rơi về loại "Khác" (ít bước duyệt hơn) dù phiếu vẫn hiện đúng tên loại. Tiêu đề/Nội dung cũng có giới hạn độ dài (300 / 20.000 ký tự). Nếu "Cấp Phê Duyệt Cuối Cùng" của 1 tờ trình NHÁP bị admin xoá khỏi danh mục, hệ thống tự chuyển về cấp mặc định hợp lệ và báo rõ khi "Sửa & Gửi Lại" thay vì báo lỗi cứng.' },
      { label: 'Quá Hạn Xử Lý + Ngày Mong Muốn Phê Duyệt (11/2026)', text: 'nếu Hệ Thống → Cấu Hình Email có bật ngưỡng ngày cho "Tờ Trình" (khối "⏰ Cảnh Báo Quá Hạn Xử Lý Phê Duyệt"), hồ sơ chờ xử lý QUÁ LÂU sẽ tự hiện badge "⚠️ Sắp Quá Hạn"/"🔴 Quá Hạn Xử Lý" + gửi email nhắc người duyệt bước hiện tại + người trình. Mặc định đếm từ lúc bước trước vừa duyệt (sang bước mới thì tự tính lại từ đầu) — NHƯNG nếu người trình có đặt tuỳ chọn "Ngày Mong Muốn Phê Duyệt" lúc tạo form (hoặc được Gia Hạn sau đó), mốc đếm đổi hẳn sang ĐÚNG ngày đó cho SUỐT vòng đời hồ sơ (không phụ thuộc bước). "Gia Hạn" (dời mốc này ra xa hơn) do người duyệt bước hiện tại tự quyết trực tiếp, hoặc người được Chuyển Tiếp Xin Ý Kiến chỉ ĐỀ NGHỊ rồi người duyệt xác nhận — xem 2 bước thao tác ngay phía trên.' },
    ] },
  },
  contract: {
    icon: '📁', title: 'Hợp Đồng', badge: 'Trình duyệt + theo dõi hiệu lực',
    desc: 'Hợp đồng với đối tác/nhà cung cấp — tạo mới, trình duyệt theo lớp (giống Văn Bản Trình), sau khi có hiệu lực thì hệ thống theo dõi để cảnh báo trước khi hết hạn.',
    isCustomFlow: true, customFlowRenderer: 'renderNVContractApprovalFlow',
    steps: [
      { role: 'Người soạn hợp đồng', text: 'vào mục 📄 Hợp Đồng (sidebar) → tab <b>"⏳ Phê Duyệt"</b> → chọn Loại Thao Tác (Tạo Mới hoặc Bổ Sung Phụ Lục cho hợp đồng đã có) → điền Phòng Ban Quản Lý, Loại Pháp Lý, Cấp Phê Duyệt Cuối Cùng, Tên Hợp Đồng, Đối Tác/Bên Ký Kết, Giá Trị Hợp Đồng, Ngày Hiệu Lực → bấm <b>"Gửi phê duyệt"</b>.' },
      { role: 'Người duyệt', text: 'vào mục ✅ Phê Duyệt (sidebar) → tìm đúng hồ sơ Hợp Đồng đang chờ ở đúng lớp hiện tại → bấm Duyệt hoặc Từ chối.' },
      { role: 'Người duyệt (bước hiện tại)', text: 'cần hỏi ý kiến người khác trước khi quyết: bấm <b>"🔀 Chuyển Tiếp Xin Ý Kiến"</b> trên hồ sơ → chọn 1 hoặc nhiều người (cùng/khác phòng ban đều được) → gửi. Người được chuyển tiếp chỉ trả lời (bình luận và/hoặc file) lại đúng người đã chuyển tiếp cho mình, không tự duyệt thay được — xem chi tiết cơ chế ở mục Văn Bản Trình phía trên (áp dụng y hệt cho Hợp Đồng).' },
      { role: 'Người duyệt (bước hiện tại)', text: 'hợp đồng có đặt "Ngày Mong Muốn Phê Duyệt" (lúc tạo) và cần thêm thời gian: bấm <b>"⏱️ Gia Hạn Ngày Mong Muốn Phê Duyệt"</b> ngay trong hồ sơ → nhập ngày mới (sau ngày đã đặt) + lý do → áp dụng NGAY, không cần ai khác đồng ý.' },
      { role: 'Người được chuyển tiếp', text: 'KHÔNG tự gia hạn trực tiếp được — chỉ bấm <b>"⏱️ Đề Nghị Gia Hạn"</b> gửi lên đúng người phê duyệt bước hiện tại, người đó tự quyết Đồng Ý (áp dụng luôn) hoặc Từ Chối — cùng cơ chế với Văn Bản Trình.' },
      { text: 'Sau khi duyệt xong, hồ sơ tự chuyển sang tab <b>"📄 Quản Lý Hợp Đồng & Giấy Phép"</b> để theo dõi hiệu lực. Tab này cũng dùng để nhập tay hồ sơ ĐÃ KÝ sẵn ngoài hệ thống (tự APPROVED ngay, không qua hàng chờ) — không phải đường tắt cho hồ sơ cần trình duyệt thật.' },
      { text: 'Xem lại từng bước đã ai duyệt lúc nào (10/2026): mở chi tiết hợp đồng, khối timeline hiển thị tuần tự các bước kèm người duyệt + thời điểm, không cần tra Nhật Ký Hệ Thống.' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Bấm Sửa thì tự sang form (tab ghi "✏️ Đang Sửa"), lưu xong tự về Danh Sách. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Cảnh báo hết hạn', text: 'hợp đồng đang hiệu lực mà gần tới ngày hết hạn sẽ được nhắc trước, để chủ động gia hạn hoặc thanh lý thay vì để hết hạn lúc nào không hay.' },
      { label: 'Nhóm Phê Duyệt bổ sung (10/2026)', text: 'cùng cơ chế với Văn Bản Trình — chọn 1 "Cấp Phê Duyệt Cuối Cùng" để xác định "Nhóm Phê Duyệt" nào bắt buộc/tuỳ chọn thêm, mỗi nhóm chọn nối thêm 1 bước duyệt vào CUỐI quy trình gốc theo phòng ban (không thay thế). KHÁC Văn Bản Trình: Hợp Đồng KHÔNG có loại nhóm "không chặn/Xin Ý Kiến" — mọi nhóm được chọn thêm đều là bước duyệt thật, không có kênh tham khảo song song.' },
      { label: 'Quá Hạn Xử Lý + Ngày Mong Muốn Phê Duyệt (11/2026)', text: 'cùng cơ chế với Văn Bản Trình (xem mục phía trên) — bật ở Cấu Hình Email, riêng cho "Hợp Đồng" (field riêng, không dùng chung ngưỡng với Văn Bản Trình). Badge + email nhắc mặc định tính theo số ngày CHỜ XỬ LÝ ở bước hiện tại, KHÁC HẲN "Cảnh báo hết hạn" ở trên (đếm theo Ngày Hiệu Lực của hợp đồng ĐÃ duyệt xong) — 2 cơ chế nhắc độc lập, không gộp chung. Khi người tạo có đặt tuỳ chọn "Ngày Mong Muốn Phê Duyệt" (form tạo hợp đồng), mốc đếm Quá Hạn Xử Lý đổi hẳn sang ngày đó cho SUỐT vòng đời hồ sơ — có thể Gia Hạn (dời mốc ra xa hơn) qua nút trong hồ sơ, xem 2 bước thao tác ngay phía trên.' },
    ], right: [
      { label: 'Nhập Hợp Đồng/Phụ Lục ĐÃ KÝ cần quyền RIÊNG (9/2026)', text: 'hồ sơ nhập ở tab "📄 Quản Lý Hợp Đồng &amp; Giấy Phép" được đánh dấu ĐÃ DUYỆT ngay (bỏ qua toàn bộ quy trình Phê Duyệt) nên không còn dùng chung quyền "Tạo hồ sơ hợp đồng" — cần quyền "📥 Nhập Hợp Đồng / Phụ Lục ĐÃ KÝ" cấp riêng trong cây phân quyền. Người không có quyền này vào tab đó sẽ không thấy form nhập. Đổi "Phòng ban" khi SỬA hợp đồng cũng phải nằm trong đúng phạm vi quyền tạo hợp đồng của người sửa.' },
      { label: 'Thanh Toán liên kết', text: 'chi phí thực tế phát sinh từ hợp đồng được ghi nhận qua mục Thanh Toán (Tổng Hợp), liên kết ngược về đúng hợp đồng gốc — cần tải "Tài liệu ký" và tài liệu đó được duyệt xong mới lập được đề nghị thanh toán từ hợp đồng. **Khoá chéo với Đổi Hình Thức Thanh Toán (từ 9/2026)**: không "Lập Thanh Toán" được trong lúc hợp đồng đang có 1 yêu cầu Đổi Hình Thức Thanh Toán treo chờ duyệt — tránh tạo đề nghị theo hình thức CŨ ngay trước khi hình thức đó bị đổi.' },
      { label: 'Bị Từ Chối / Cần Bổ Sung PHẢI nhìn thấy được (10/2026)', text: 'trước đây 2 trạng thái này gần như "biến mất" khỏi tầm nhìn — không hiện ở Dashboard/Tab Phê Duyệt mặc định, chỉ tra được bằng cách lọc tay đúng trạng thái. Nay tab "⏳ Phê Duyệt" có thêm 2 thẻ Dashboard riêng "❌ Bị Từ Chối"/"✏️ Cần Bổ Sung" (bấm vào lọc thẳng), bộ lọc Loại Hợp Đồng cũng có 2 option tương ứng. "Cần Bổ Sung" giờ là trạng thái RIÊNG (`NEEDS_SUPPLEMENT`) tách khỏi "Nháp" cũ — người tạo hồ sơ sửa lại rồi gửi lại bình thường, không đổi cách thao tác. Hub ✅ Phê Duyệt: nút "Xem" trên thông báo hồ sơ bị từ chối nay dẫn đúng vào thẳng thẻ "❌ Bị Từ Chối" (trước đây dẫn sai/không lọc gì).' },
      { label: 'Quản lý thấy hợp đồng của nhân viên mình (10/2026)', text: 'ngoài người tạo/người duyệt, BẤT KỲ ai đứng trên người tạo hợp đồng theo Cơ Cấu Tổ Chức (quản lý trực tiếp, hoặc cấp cao hơn — đệ quy mọi cấp) cũng tự xem được hồ sơ, không cần cấp quyền gì thêm — cùng cơ chế với Tài Liệu/Thanh Toán bên dưới.' },
    ] },
  },
  // internalPosts + recruitment (10/2026, đợt rà soát đối chiếu tài liệu với UI thật): nhóm "Truyền
  // Thông Nội Bộ" trước đây CHỈ có Đào Tạo, thiếu hẳn 3/4 nội dung thật của module "internal" (📰 Nhịp
  // Sống HCRC, 💬 Góc Chia Sẻ — dùng chung DB.internalPosts phân biệt bằng field `type`; 💼 Tuyển Dụng —
  // dữ liệu RIÊNG recruitmentJobs/recruitmentReferrals, không phải bài đăng). Tách 2 entry theo đúng
  // ranh giới dữ liệu thật thay vì gộp 1 entry "3-4 loại bài" (Tuyển Dụng không phải 1 loại bài đăng).
  // "🤝 HCRC Đồng Hành" (sub-tab thứ 5 của cùng module) đã có entry riêng ở nhóm Nhân Sự (key 'hr').
  internalPosts: {
    icon: '📰', title: 'Nhịp Sống HCRC / Góc Chia Sẻ', badge: 'Mở cho mọi nhân viên',
    desc: 'Bảng tin nội bộ toàn công ty — 2 loại bài dùng chung 1 kho dữ liệu nhưng KHÁC HẲN nhau về quyền đăng: "📰 Nhịp Sống HCRC" chỉ người được cấp quyền đăng tin (hoặc admin) mới đăng được và công khai NGAY; "💬 Góc Chia Sẻ" ai cũng đăng được nhưng phải qua người duyệt mới hiện cho cả công ty. XEM và tương tác (❤️ Thích / 💬 Bình luận / ghi nhận đã xem) mở cho MỌI tài khoản, không lọc theo phòng ban.',
    flow: { ariaLabel: 'Quy trình đăng bài Truyền Thông Nội Bộ', chain: [
      { label: 'Soạn bài', sub: 'Tiêu đề + Chuyên đề + Nội dung' },
      { label: 'Chờ duyệt?', sub: 'CHỈ Góc Chia Sẻ mới qua bước này', kind: 'decision' },
      { label: 'Công khai', sub: 'Cả công ty đọc, thích, bình luận', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Duyệt / Nhịp Sống HCRC đăng thẳng', rejectLabel: 'Từ chối / Yêu cầu bổ sung', rejectBox: { label: 'Về tay tác giả', sub: 'Sửa lại rồi gửi duyệt lại' }, loopBackToIndex: 0 } },
    steps: [
      { role: 'Người có quyền đăng tin', text: 'vào <b>📣 Truyền thông</b> (sidebar) → <b>📰 Nhịp Sống HCRC</b> → điền form "📝 Đăng Nhịp Sống HCRC Mới": Tiêu Đề, Chuyên Đề Nhịp Sống HCRC, Lịch Đăng (để trống = đăng ngay), Nội Dung, Tệp Đính Kèm (tuỳ chọn) → bấm <b>"📝 Lưu Nháp"</b> để để dành, hoặc <b>"Đăng Ngay"</b> để phát hành.' },
      { text: 'Định dạng Nội Dung: bôi đen chữ rồi bấm nút <b>"B"</b> (in đậm) hoặc <b>"• Danh sách"</b> trên khung Nội Dung — chỉ có 2 kiểu định dạng này; dán (Ctrl+V) từ Word/web luôn chèn chữ thuần.' },
      { text: 'Ảnh/Video: ô <b>"🖼️ Ảnh Bài Viết"</b> chọn được NHIỀU ảnh 1 lần (hoặc chọn thêm nhiều lần, tối đa 8 ảnh/bài) → sau khi tải xong, <b>bấm vào 1 ảnh</b> để chọn làm ảnh đại diện (ảnh có nhãn "⭐ Đại diện" — hiện ở thẻ tin và Trang chủ; không chọn thì lấy ảnh đầu tiên), bấm "×" để bỏ ảnh. Ô <b>"🎬 Video"</b> tối đa 2 video/bài (tính CHUNG cả video tải lên lẫn link YouTube), có 2 cách thêm: <b>"⬆️ Tải video lên"</b> — chọn tệp .mp4/.webm, mỗi video ≤ 200MB, đợi dòng "⏳ Đang tải..." biến mất rồi mới bấm Đăng; hoặc <b>"▶️ Dán link YouTube"</b> — dán link video (dạng https://www.youtube.com/watch?v=... hoặc https://youtu.be/...) vào ô rồi bấm <b>"➕ Thêm"</b> (hoặc nhấn Enter) — không tốn dung lượng máy chủ, nên ưu tiên cách này cho video dài/nặng.' },
      { role: 'Người có quyền duyệt bài', text: 'muốn bài nổi lên Trang chủ: tick <b>"📌 Ghim bài này lên trang chủ (Dashboard)"</b> ngay trên form rồi chọn số ngày ghim — ô này CHỈ hiện với người có quyền duyệt bài và KHÔNG áp dụng cho Góc Chia Sẻ.' },
      { role: 'Mọi nhân viên', text: 'vào <b>📣 Truyền thông → 💬 Góc Chia Sẻ</b> → điền Tiêu Đề, Chuyên Đề Góc Chia Sẻ, Nội Dung → bấm <b>"Gửi Duyệt"</b> (nút này tự đổi nhãn thành "Đăng Ngay" nếu chính bạn có quyền duyệt bài) — bài đang chờ duyệt chỉ tác giả và người duyệt nhìn thấy.' },
      { role: 'Người duyệt bài', text: 'vào mục <b>✅ Phê Duyệt</b> (sidebar) → lọc loại <b>"💬 Góc chia sẻ"</b> → Duyệt hoặc Từ chối ngay tại danh sách (mở bài ra còn có thêm Yêu Cầu Bổ Sung — bài quay về cho tác giả sửa rồi gửi lại).' },
      { role: 'Người đọc', text: 'bấm vào 1 bài trong "📰 Danh Sách Nhịp Sống HCRC" → bấm <b>"❤️ Thích"</b>, gõ bình luận vào ô "Viết bình luận..." rồi bấm <b>"Gửi"</b> — riêng "👁️ N người đã xem" hệ thống TỰ ghi nhận ngay khi bạn mở bài, không cần bấm gì.' },
      { text: 'Tìm lại bài cũ: khối <b>"🔍 Tìm Kiếm & Lọc"</b> ngay dưới form (Lọc Theo Chuyên Đề / Từ Ngày Đăng / Đến Ngày Đăng / Từ Khóa) — riêng Góc Chia Sẻ có thêm ô "Lọc Theo Trạng Thái" (Chờ duyệt / Đã duyệt / Từ chối). Chuyên đề của từng bài hiện dạng nhãn "🏷️" trên thẻ tin và trong màn chi tiết.' },
      { role: 'Người đọc', text: 'bài có nhiều ảnh: mở bài → bấm <b>‹ ›</b> trên ảnh lớn hoặc bấm từng ảnh nhỏ bên dưới để xem lần lượt; video (kể cả video YouTube nhúng) phát ngay trong bài.' },
    ],
    footer: { left: [
      { label: 'Quyền ĐĂNG khác nhau theo từng loại bài', text: '"Góc Chia Sẻ" ai cũng đăng được (nhưng phải qua duyệt); "Nhịp Sống HCRC" cần quyền đăng tin riêng; "Đào Tạo" cần quyền quản lý đào tạo (xem mục 🎓 Đào Tạo); "Tuyển Dụng" cần quyền đăng tin tuyển dụng (mục 💼 Tuyển Dụng). Quyền XEM thì chung cho cả module, không tách theo loại bài.' },
      { label: 'Lịch đăng — chỉ Nhịp Sống HCRC', text: 'đặt "Lịch Đăng" ở tương lai thì bài ở trạng thái chờ đăng, tới giờ tự hiện — hệ thống tính LIVE theo thời điểm người xem mở trang, không có job nền nào phải chờ.' },
    ], right: [
      { label: 'Nội dung định dạng an toàn (9/2026)', text: 'server tự lọc nội dung bài chỉ giữ in đậm/nghiêng/danh sách/xuống dòng (mọi thẻ/thuộc tính khác như script, liên kết, style bị xoá), trình duyệt lọc thêm 1 lớp nữa khi hiển thị. Bài đăng TRƯỚC đợt này vẫn hiển thị y như cũ (văn bản thuần).' },
      { label: 'Bình luận nhạy cảm tự vào hàng chờ', text: 'bình luận bị hệ thống đánh dấu nhạy cảm sẽ hiện ở mục ✅ Phê Duyệt với nhãn "⚠️/🚨 Bình luận nhạy cảm" để người có quyền duyệt bài xử lý, thay vì công khai ngay.' },
      { label: 'Nháp và sửa lại', text: 'bài Nháp (chưa gửi) hoặc bài bị "Yêu cầu bổ sung" mở lại được bằng nút Sửa trên chính bài đó — form quay về chế độ sửa, bấm "Hủy Sửa" để thoát; không chọn tệp mới thì đính kèm cũ được giữ nguyên, không bị xoá.' },
    ] },
  },
  recruitment: {
    icon: '💼', title: 'Tuyển Dụng', badge: 'Truyền Thông Nội Bộ',
    desc: 'Bản tin tuyển dụng nội bộ + kênh nhân viên giới thiệu ứng viên: bộ phận nhân sự đăng tin theo đợt (tháng), mọi nhân viên xem tin và giới thiệu ứng viên kèm CV, nhân sự theo dõi/cập nhật trạng thái từng ứng viên trong 1 bảng chung. Dữ liệu RIÊNG (tin tuyển dụng + hồ sơ giới thiệu), không phải bài đăng như Nhịp Sống HCRC/Góc Chia Sẻ.',
    flow: { ariaLabel: 'Quy trình Tuyển Dụng nội bộ', chain: [
      { label: 'Đăng tin tuyển dụng', sub: 'Theo đợt (tháng) + đơn vị' },
      { label: 'Nhân viên giới thiệu', sub: 'Kèm CV bắt buộc' },
      { label: 'Nhân sự xử lý ứng viên', sub: 'Chưa xử lý → Đã hẹn PV → Đã đến nhận việc/Không phù hợp', kind: 'decision' },
      { label: 'Đóng tin / Đã tuyển đủ', sub: 'Ngừng nhận giới thiệu mới', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Đã tuyển', rejectLabel: 'Từ chối', rejectBox: { label: 'Từ chối ứng viên', sub: 'Ghi chú lý do, tin vẫn mở' }, loopBackToIndex: 1, loopBackLabel: 'Nhận giới thiệu tiếp' } },
    steps: [
      { role: 'Nhân sự (quyền đăng tin tuyển dụng)', text: 'vào <b>📣 Truyền thông</b> (sidebar) → <b>💼 Tuyển Dụng</b> → tab <b>"📋 Tin Tuyển Dụng"</b> → điền form "➕ Đăng Tin Tuyển Dụng Mới": Tên Vị Trí, Số Lượng Cần Tuyển (để trống = không giới hạn), Đợt Tuyển (Tháng), Đơn Vị/Siêu Thị Đăng Tuyển, Địa Điểm Làm Việc, Hạn Nhận Hồ Sơ, Thu Nhập (tuỳ chọn, VD "8-10 triệu"), Thông Tin Liên Hệ, Ảnh/Banner (tuỳ chọn), Mô Tả Công Việc, Yêu Cầu Ứng Viên → bấm <b>"Đăng Tin"</b>.' },
      { role: 'Nhân sự (quyền đăng tin tuyển dụng)', text: 'muốn 1 tin nổi bật: bấm <b>"🔥 Đẩy ưu tiên"</b> trên thẻ tin (chỉ tin đang tuyển) → tin nổi lên ĐẦU danh sách với nhãn "🔥 Tin ưu tiên" (nhiều tin ưu tiên thì tin đẩy gần nhất đứng đầu); bấm <b>"Bỏ đẩy ưu tiên"</b> để trả tin về vị trí cũ.' },
      { role: 'Mọi nhân viên', text: 'ở danh sách "📋 Danh Sách Tin Tuyển Dụng" (lọc nhanh theo Vị Trí Đang Tuyển / Đợt (Tháng) / Đơn Vị-Siêu Thị / Từ Khoá; mỗi thẻ hiện sẵn Thu nhập/Địa chỉ/Số lượng/Thời hạn/Liên hệ, bấm <b>"Xem chi tiết ▾"</b> để mở Mô tả công việc/Yêu cầu ứng viên) → bấm <b>"🙋 Giới Thiệu Ứng Viên"</b> trên đúng tin → điền Họ Tên Ứng Viên, Số Điện Thoại, Email (tuỳ chọn), tải <b>CV Ứng Viên</b> (bắt buộc, .pdf/.docx), Ghi Chú Thêm → bấm <b>"Gửi Giới Thiệu"</b>.' },
      { role: 'Người giới thiệu', text: 'theo dõi kết quả ở tab <b>"🙋 Ứng Viên Tôi Giới Thiệu"</b> — mỗi người chỉ thấy ứng viên của chính mình (server tự lọc, không phải chỉ ẩn trên giao diện).' },
      { role: 'Nhân sự', text: 'tab <b>"🗂 Quản Lý Ứng Viên"</b> (chỉ người có quyền mới thấy nút tab này) → lọc theo tin tuyển dụng → bấm "📄 Xem CV", rồi đổi ô trạng thái ở cột Thao Tác (Chưa xử lý / Không nghe máy / Đã liên hệ / Đã hẹn PV / Đã đến nhận việc / Không phù hợp / Không đến PV / Không đến nhận việc) — hệ thống hỏi thêm 1 ghi chú tuỳ chọn cho mỗi lần đổi, ghi chú hiện ở cột Ghi Chú. Có ô tìm tên, số điện thoại, người giới thiệu và lọc trạng thái.' },
      { role: 'Tuyển dụng', text: '(33.67) chưa có văn bản bảo vệ dữ liệu cá nhân vẫn mở được form; ứng viên tích một câu đồng ý ngắn. Muốn bắt buộc phải có văn bản thì bật mục <b>"Bắt buộc có văn bản…"</b> ở tab <b>"Form Tuyển Dụng"</b>.' },
      { role: 'Người có quyền Xem nhật ký xác nhận', text: '(33.52) đưa văn bản bảo vệ dữ liệu cá nhân lên: tab <b>"Nhật Ký Xác Nhận"</b> → <b>"Văn Bản Đang Dùng"</b> → <b>"Đưa Văn Bản Mới Lên"</b> → <b>"Tải File Word Lên"</b> (.docx) hoặc dán nội dung → đọc lại → <b>"Lưu và Áp Dụng"</b>. Văn bản còn chữ "NỘI DUNG MẪU" hoặc còn chỗ trong ngoặc vuông chưa điền thì không áp dụng được. Đã áp dụng thì không sửa; muốn đổi thì soạn số mới. Từ lúc áp dụng, nhân viên giới thiệu ứng viên cũng phải đọc và tích đồng ý trước khi gửi.' },
      { role: 'Nhân sự', text: '(33.52) tab <b>"Form Tuyển Dụng"</b>: mỗi chiến dịch một form. Chọn màu, ảnh đầu trang, tiêu đề, hạn nộp; điền danh sách Vị trí, Khu vực, Thời gian làm việc ở mục "Các lựa chọn cho ứng viên" đầu trang (mỗi dòng một mục, chép được từ form khác; khung vàng phía trên báo còn thiếu gì, từ v33.73); thêm, bỏ, đổi thứ tự ô; xem trước trên máy tính, máy tính bảng, điện thoại → <b>"Mở form và lấy link"</b> → gửi link hoặc mã QR cho ứng viên. Người mở link không cần đăng nhập. Đóng form hoặc hết hạn thì link báo hết hạn nhận hồ sơ.' },
      { role: 'Ứng viên', text: '(33.52) mở link → chọn Điền thông tin hoặc Gửi CV → đọc văn bản, tích đồng ý → gửi → nhận <b>mã hồ sơ</b> (có email thì mã được gửi qua email). Dùng mã và số điện thoại ở trang "Hồ sơ đã gửi" để xem, sửa, rút lại đồng ý hoặc yêu cầu xoá.' },
      { role: 'Nhân sự', text: '(33.52) tab <b>"Ứng Viên Tự Ứng Tuyển"</b>: tìm, lọc theo form, vị trí, khu vực, trạng thái; đổi trạng thái và ghi chú ngay trên dòng; bấm tên để xem hồ sơ, xem CV, in, chuyển sang Onboarding; Xuất Excel theo danh sách đang lọc.' },
      { role: 'Nhân sự', text: '(33.70) bấm sang tab thì hiện ngay dữ liệu đã tải lần trước, chữ <b>"Đang cập nhật…"</b> cạnh các tab báo đang lấy số mới. Đang gõ dở mà có số mới thì hiện <b>"Có dữ liệu mới. Hiện ngay"</b>, không mất chữ đang gõ.' },
      { role: 'Nhân sự', text: '(33.52) tab <b>"Yêu Cầu Của Ứng Viên"</b>: yêu cầu xoá hoặc rút đồng ý làm hồ sơ rời danh sách ngay. Ứng viên mất mã thì gọi vào số đã lưu, tích đủ 3 mục xác minh. Bấm <b>"Xoá hồ sơ và thông báo"</b> để xoá hẳn thông tin và CV; không có email thì chép tin nhắn soạn sẵn gửi Zalo hoặc SMS. Hạn xử lý mặc định 3 ngày, hệ thống chỉ nhắc, KHÔNG tự xoá.' },
      { role: 'Nhân sự', text: '(33.75) tab <b>"Báo Cáo"</b>: chọn khoảng ngày và tin để xem số tin đăng, form, số người cần tuyển, nguồn hồ sơ (giới thiệu, tự điền thông tin, tự gửi CV), số yêu cầu xoá, và số người đã tuyển, đã chuyển Onboarding, đã ký hợp đồng thử việc, chính thức. Có Xuất Excel.' },
      { role: 'Nhân sự', text: '(33.75) ứng viên đã đến nhận việc: bấm <b>"Chuyển Sang Onboarding"</b> để tạo quy trình với thông tin điền sẵn. Người đã Onboarding từ trước thì bấm <b>"Ghép với ứng viên này"</b> ở dòng gợi ý cùng số điện thoại. Cần quyền tạo Onboarding.' },
      { role: 'Nhân sự', text: 'tuyển xong: bấm <b>"✅ Xác Nhận Đã Tuyển Đủ"</b> hoặc <b>"Đóng Tin"</b> ngay trên thẻ tin — tin đã đóng/đã tuyển đủ không còn nút "🙋 Giới Thiệu Ứng Viên" nữa.' },
    ],
    footer: { left: [
      { label: '1 quyền duy nhất cho cả đăng tin lẫn quản lý ứng viên', text: 'người có quyền đăng tin tuyển dụng đồng thời quản lý TOÀN BỘ ứng viên được giới thiệu (coi như hộp thư chung của bộ phận nhân sự), không giới hạn theo người đăng tin cụ thể; người không có quyền vẫn xem được mọi tin và giới thiệu ứng viên bình thường.' },
      { label: 'Nhật ký xác nhận (33.52)', text: 'mỗi lần đồng ý, giữ hồ sơ, rút đồng ý, yêu cầu xoá, giới thiệu ứng viên là một dòng có mã XN, thời điểm, số văn bản, IP, thiết bị và mã xác thực. Tìm theo mã xác nhận, mã hồ sơ, tên, số điện thoại. Chỉ xem, không sửa hay xoá. Cần quyền "Tuyển dụng: Xem nhật ký xác nhận".' },
      { label: 'Ứng viên được giới thiệu yêu cầu xoá (33.53)', text: 'ở "Ứng Viên Giới Thiệu" bấm "Xoá theo yêu cầu" trên dòng ứng viên, gọi vào số đã lưu, tích đủ 3 mục và ghi chú cuộc gọi, rồi chọn "Ghi yêu cầu xoá" hoặc "Chỉ ngừng sử dụng". Hồ sơ rời danh sách ngay, xử lý tiếp ở tab "Yêu Cầu Của Ứng Viên". Sau khi xoá, báo cáo vẫn đếm lượt giới thiệu nhưng không còn thông tin ứng viên; người giới thiệu thấy dòng "Đã xoá theo yêu cầu".' },
      { label: 'Sau khi xoá hồ sơ (33.52)', text: 'chỉ còn mã hồ sơ, mã xác nhận, thời điểm đồng ý và xoá, người xử lý, số điện thoại che bớt. Hồ sơ nhân viên đã nhận việc là hồ sơ riêng, không bị xoá theo. Bản sao lưu cơ sở dữ liệu cũ vẫn còn dữ liệu tới khi bản sao đó hết hạn lưu.' },
      { label: 'CV là bắt buộc', text: 'không tải CV thì không gửi được giới thiệu — tránh hồ sơ trống không xử lý tiếp được. Người giới thiệu luôn được ghi nhận tự động theo tài khoản đăng nhập, không chọn tay/không ẩn danh.' },
    ], right: [
      { label: '4 trạng thái của TIN, khác 4 trạng thái của ỨNG VIÊN', text: 'tin: Đang tuyển / "⏳ Sắp hết hạn" (còn ≤7 ngày tới Hạn Nhận Hồ Sơ, tự tính khi xem, không cần job nền) / Đã tuyển đủ / Đã đóng tuyển dụng. Ứng viên có 8 trạng thái, dùng chung cho ứng viên giới thiệu và ứng viên tự ứng tuyển — 2 bộ trạng thái độc lập nhau.' },
      { label: 'Gợi ý "đã tuyển đủ" chỉ là gợi ý', text: 'khi số ứng viên "Đã tuyển" đạt Số Lượng Cần Tuyển, hệ thống hiện banner nhắc — nhưng nút "✅ Xác Nhận Đã Tuyển Đủ" LUÔN bấm được bất kể con số này (nhân sự có thể đã tuyển qua kênh ngoài hệ thống).' },
    ] },
  },
  minutes: {
    icon: '📝', title: 'Biên Bản Họp', badge: 'Điều Hành',
    desc: 'Ghi nhận nội dung và điểm danh cuộc họp, có thể liên kết tới 1 lịch đặt phòng (nếu có) — Công Việc CHỈ sinh ra khi người lập biên bản chủ động bấm "Giao việc", không tự động khi lưu.',
    flow: { ariaLabel: 'Quy trình Biên Bản Họp', chain: [
      { label: 'Tạo biên bản', sub: 'Liên kết cuộc họp (tuỳ chọn)' },
      { label: 'Điểm danh + nội dung', sub: 'Ghi nhận thảo luận, quyết nghị' },
      { label: 'Lưu biên bản', sub: 'CHỈ lưu nội dung, chưa sinh Công Việc' },
      { label: 'Giao việc (thủ công)', sub: 'Bấm "Giao việc" trên màn Xem để thực sự sinh Công Việc', kind: 'approved' },
    ] },
    steps: [
      { role: 'Người lập biên bản', text: 'vào <b>🗂️ Điều Hành ▾ → 📝 Biên bản họp</b> (sidebar) → điền form: Liên Kết Lịch Đặt Phòng Họp (tuỳ chọn), Chủ Đề/Tiêu Đề, Thời Gian Họp, Địa Điểm, Chủ Trì, Thư Ký, Nội Dung Biên Bản.' },
      { text: 'Thêm Thành Phần Tham Dự: bấm "➕ Thêm Người Tham Dự" cho từng dòng, hoặc chọn 1 mẫu có sẵn ở "🗂️ Mẫu danh sách tham gia" rồi bấm "▶️ Áp Dụng" thay vì nhập lại từ đầu.' },
      { text: 'Ghi Ý Kiến Chỉ Đạo: bấm "➕ Thêm Ý Kiến Chỉ Đạo" cho từng đầu việc, gán sẵn "Người thực hiện" nếu có.' },
      { text: 'Bấm <b>"Lưu Biên Bản Họp"</b> để hoàn tất — không có bước phê duyệt, nhưng CŨNG CHƯA sinh Công Việc nào (khác điều dễ nhầm: lưu KHÔNG tự động giao việc).' },
      { role: 'Người lập biên bản', text: 'muốn các Ý Kiến Chỉ Đạo đã gán người thực hiện thực sự thành Công Việc theo dõi được: mở lại biên bản (màn Xem) → bấm <b>"Giao việc"</b> cho từng đầu việc (hoặc toàn bộ) — làm xong biên bản tự khoá sửa (trừ admin xử lý khẩn cấp).' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Bấm Sửa thì tự sang form (tab ghi "✏️ Đang Sửa"), lưu xong tự về Danh Sách. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Quyền tạo', text: 'chỉ người được cấp quyền tạo biên bản họp mới thấy được form tạo — người khác chỉ xem nội dung.' },
      { label: 'Đừng quên bấm "Giao việc" (9/2026)', text: 'lưu biên bản KHÔNG tự sinh Công Việc — Ý Kiến Chỉ Đạo dù đã gán "Người thực hiện" vẫn chỉ nằm trong nội dung biên bản tới khi có người chủ động bấm "Giao việc" trên màn Xem; quên bước này thì đầu việc không có gì để theo dõi tiến độ/nhắc hạn.' },
      { label: 'Giao việc lại cho đầu việc bị lỗi (9/2026)', text: 'nếu 1 đầu việc không sinh được Công Việc (tài khoản khai ở "Thành phần tham dự" không hợp lệ/đã khoá), Admin sửa lại đúng tài khoản rồi bấm "Giao việc" lại — hệ thống chỉ giao lại đúng (các) đầu việc còn thiếu, không tạo trùng các đầu việc đã giao thành công trước đó.' },
    ], right: [
      { label: 'Mẫu điểm danh', text: 'có thể lưu sẵn danh sách người tham dự thường xuyên thành 1 mẫu, để không phải chọn lại từ đầu mỗi lần họp định kỳ.' },
      { label: 'Xem/Tải/In khớp nội dung (9/2026)', text: 'màn Xem và file Tải/khung In nay dùng chung 1 bộ nội dung (kể cả chân ký Thư Ký/Chủ Trì), chỉ khác bản Xem có thêm nút "Giao việc" theo từng đầu việc.' },
    ] },
  },
  task: {
    icon: '📋', title: 'Công Việc', badge: 'Điều Hành',
    desc: 'Giao việc có người giao, người nhận, hạn hoàn thành và cập nhật tiến độ theo từng trạng thái — có thể tự sinh từ 1 đầu việc trong Biên Bản Họp.',
    flow: { ariaLabel: 'Quy trình Công Việc', chain: [
      { label: 'Giao việc', sub: 'TODO — người giao tạo, gán hạn' },
      { label: 'Nhận việc', sub: 'Người nhận bấm nhận → DOING' },
      { label: 'Cập nhật tiến độ', sub: 'Ghi chú nhiều lần, không cần đổi trạng thái' },
      { label: 'Hoàn thành', sub: 'Người nhận TỰ đóng — không ai duyệt lại', kind: 'approved' },
    ] },
    steps: [
      { role: 'Người giao việc', text: 'vào <b>🗂️ Điều Hành ▾ → 📋 Công việc</b> (sidebar) → bấm <b>"➕ Giao Việc Thủ Công"</b> → điền tiêu đề, mô tả, người nhận, hạn hoàn thành → lưu — việc mới ở trạng thái "Chưa bắt đầu" (TODO).' },
      { role: 'Người nhận việc', text: 'mở đúng việc của mình trong danh sách → bấm nhận việc để chuyển sang "Đang thực hiện" (DOING) → ghi chú cập nhật tiến độ nhiều lần trong lúc làm (không cần đổi trạng thái mỗi lần ghi chú).' },
      { role: 'Người nhận việc', text: 'làm xong tự bấm đóng việc thành "Đã hoàn thành" (DONE) — không cần ai duyệt lại.' },
      { role: 'Người nhận việc', text: 'cần dời hạn hoặc huỷ việc: bấm xin Gia Hạn/xin Huỷ trên đúng việc đó → chờ người giao việc Đồng ý/Từ chối (chưa có hiệu lực ngay khi xin, phải đợi duyệt).' },
      { text: 'Lọc nhanh danh sách: dùng 3 ô "Lọc Theo Trạng Thái"/"Lọc Theo Nguồn Gốc"/"Từ Khóa Tìm Kiếm" ngay trên đầu danh sách — bấm "Đặt Lại Bộ Lọc" để xoá hết bộ lọc đang áp dụng.' },
    ],
    footer: { left: [
      { label: 'Giao việc thay người khác', text: 'tạo/sửa (đổi tiêu đề, mô tả, hạn, người nhận) BẤT KỲ việc nào cần quyền quản lý công việc (hoặc admin); riêng "gán người nhận" cho 1 việc CHƯA có người nhận (VD việc tự sinh từ Văn Bản Trình) hẹp hơn — chỉ admin hoặc đúng người đã tạo/giao việc đó mới gán được, không dùng chung quyền Sửa. Nhân viên thường chỉ tự cập nhật tiến độ việc của mình. **Đổi người nhận khi đang "Đang thực hiện"**: việc tự đưa về "Chưa bắt đầu" (người mới phải tự Nhận việc lại từ đầu), xoá sạch công việc nhỏ cũ, và (từ 9/2026) tự huỷ luôn mọi yêu cầu Xin Gia Hạn/Xin Huỷ còn treo của người nhận CŨ — tránh người nhận MỚI bị chặn "Hoàn thành" vô cớ vì 1 yêu cầu không còn liên quan tới mình.' },
      { label: 'Xin Gia Hạn / Xin Huỷ — phải được duyệt', text: 'người NHẬN việc xin gia hạn hoặc xin huỷ đều phải chờ người GIAO việc Đồng ý/Từ chối, chưa có hiệu lực ngay khi xin. Mỗi lần gia hạn ĐƯỢC DUYỆT (không phải lúc xin) cộng thêm cả "số lần gia hạn" lẫn "số lần trễ hạn" — hệ thống không tự tính trễ hạn theo ngày hệ thống, chỉ tăng khi có xin gia hạn được duyệt. Ngược lại, người GIAO việc (hoặc admin) huỷ trực tiếp thì có hiệu lực NGAY, không cần ai duyệt.' },
      { label: 'Người phối hợp: nội bộ và ngoài hệ thống', text: 'chọn nội bộ từ danh sách tài khoản đang hoạt động, hoặc tự sinh "ngoài hệ thống" (có tên/email nhưng không đăng nhập được) khi Thành Phần Tham Dự trong Biên Bản Họp không khớp tài khoản nào — người ngoài hệ thống không tự bấm "Nhận việc"/"Xác nhận tham gia" được, người giao việc hoặc admin phải xác nhận thay.' },
    ], right: [
      { label: 'Việc tự giao cho mình', text: 'bấm Gia hạn là có hiệu lực ngay vì không có ai khác duyệt; vẫn đếm số lần gia hạn.' },
      { label: 'Người giao đã nghỉ hoặc chuyển bộ phận', text: 'người có quyền sửa công việc bấm Khác → <b>Đổi người giao</b>. Người mới duyệt tiếp các yêu cầu gia hạn, huỷ đang chờ.' },
      { label: 'Hoàn thành và trả lại', text: 'xong sau hạn thì tính một lần trễ hạn. Người giao nhận email khi việc xong, có 7 ngày để bấm <b>Trả lại</b> kèm lý do.' },
      { label: 'Nhắc hạn', text: 'mỗi ngày từ 08:00, báo ở chuông và email trước hạn 1 ngày và khi quá hạn. Người giao được báo thêm khi quá hạn.' },
      { label: 'Tự sinh từ Văn Bản Trình / Biên Bản Họp', text: 'Văn Bản Trình: server TỰ ĐỘNG tạo 1 việc (CHƯA gán người) khi bước duyệt CUỐI CÙNG có kèm ý kiến chỉ đạo — vào Công Việc bấm "Gán người nhận" sau. Biên Bản Họp: phải bấm nút "Giao việc" thủ công cho từng đầu việc đã gán người trong biên bản — việc tạo ra vào THẲNG trạng thái "Đang thực hiện" (bỏ qua bước Nhận việc, vì coi như chủ trì/thư ký đã giao trực tiếp tại cuộc họp).' },
      { label: 'Xem được nhưng không thao tác', text: 'trưởng phòng (kể cả gián tiếp — đi lên hết chuỗi quản lý theo Cơ Cấu Tổ Chức, không chỉ đúng 1 cấp) xem được việc của toàn bộ nhân viên mình quản lý, nhưng CHỈ xem — không sửa/gán/huỷ được.' },
      { label: 'Công việc nhỏ (subtasks)', text: 'chỉ CHÍNH người nhận việc quản lý được (thêm/tick/xoá), và chỉ khi việc chính đang "Đang thực hiện" — hạn của việc nhỏ không được vượt hạn việc chính.' },
    ] },
  },
  periodicReport: {
    icon: '📅', title: 'Báo Cáo Định Kỳ', badge: 'Điều Hành',
    desc: 'Báo cáo lặp lại theo chu kỳ (tuần/tháng/quý) — người phụ trách nhập số liệu theo mẫu, nộp đúng hạn, sau đó hệ thống tổng hợp thành 1 bản trình chiếu chung.',
    flow: { ariaLabel: 'Quy trình Báo Cáo Định Kỳ', chain: [
      { label: 'Cấu hình kỳ', sub: 'Mẫu + tần suất (quản trị)' },
      { label: 'Nhập số liệu', sub: 'Đang nhập, theo phòng ban' },
      { label: 'Nộp báo cáo', sub: 'Đúng hạn kỳ báo cáo' },
      { label: 'Tổng hợp & trình chiếu', sub: 'Gộp toàn bộ phòng ban', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị', text: 'mở <b>🗂️ Điều Hành ▾ → 📅 Báo Cáo Định Kỳ</b> (sidebar) → tab <b>"📅 Kỳ Báo Cáo"</b> → tab con <b>"➕ Tạo Kỳ Mới"</b> → tạo kỳ mới (mẫu, tần suất, hạn chót) để mở đợt nhập cho các phòng ban.' },
      { role: 'Người phụ trách phòng ban', text: 'ở tab <b>"📝 Nhập Báo Cáo"</b> → chọn kỳ báo cáo đang mở cho phòng ban mình → điền Tiêu Đề báo cáo → tải lên 1 hoặc nhiều file PDF (hệ thống tự ghép thành 1 file duy nhất, giữ nguyên định dạng từng trang) → bấm <b>"💾 Lưu Nháp"</b> để lưu tạm hoặc <b>"📤 Gửi Báo Cáo"</b> để nộp chính thức đúng hạn.' },
      { role: 'Quản trị', text: 'tab <b>"🧩 Tổng Hợp"</b> → gộp báo cáo PDF của toàn bộ phòng ban đã nộp trong kỳ thành 1 bản trình chiếu chung.' },
      { text: 'Xem lại bản đã gộp: tab <b>"📣 Đã Phát Hành"</b>.' },
    ],
    footer: { left: [
      { label: 'Nhắc hạn (9/2026, job nền chạy thật)', text: 'hệ thống tự quét mỗi 24h, gửi email nhắc TỪNG phòng ban còn thuộc phạm vi kỳ mà CHƯA nộp báo cáo (Nháp chưa gửi vẫn tính là chưa nộp) — nhắc ở các mốc còn khoảng 3/1 ngày và ngay ngày hết hạn/đã quá hạn, mỗi mốc chỉ nhắc đúng 1 lần cho phòng ban đó. Người nhận là người của đúng phòng ban đang thiếu, có quyền "Nộp Báo Cáo Định Kỳ".' },
    ], right: [
      { label: 'Yêu cầu bổ sung', text: 'người tổng hợp bấm <b>Yêu Cầu Bổ Sung</b> ở báo cáo đã gửi. Báo cáo về lại Nháp, người nộp sửa và gửi lại được kể cả khi kỳ đã đóng. Bản tổng hợp làm trước đó phải tổng hợp lại mới phát hành.' },
      { label: 'Gia hạn, mở lại kỳ', text: 'người quản lý kỳ bấm <b>Gia Hạn</b> hoặc <b>Mở Lại Kỳ</b>. Kỳ đã phát hành thì phải Hủy phát hành trước.' },
      { label: 'Khác mục "Báo Cáo"', text: 'đây là quy trình chủ động — từng phòng ban tự nhập và nộp số liệu theo kỳ; mục "📊 Báo Cáo" ở cuối menu chỉ để xem lại số liệu đã tổng hợp, không có thao tác riêng.' },
    ] },
  },
  meeting: {
    icon: '📅', title: 'Đặt Phòng Họp', badge: 'Hành Chính',
    desc: 'Đặt phòng họp theo khung giờ — hệ thống tự kiểm tra trùng lịch trước khi xác nhận, có thể sửa lại (gửi phê duyệt lại) hoặc huỷ.',
    flow: { ariaLabel: 'Quy trình Đặt Phòng Họp', chain: [
      { label: 'Đăng ký giữ chỗ', sub: 'Chọn phòng + giờ, tự kiểm tra trùng lịch' },
      { label: 'Chờ duyệt', sub: 'Người có quyền duyệt xác nhận', kind: 'decision' },
      { label: 'Đã duyệt', sub: 'Sử dụng đúng lịch đã đặt', kind: 'approved' },
    ], decision: { atIndex: 1, rejectBox: { label: 'Huỷ', sub: 'Người đặt tự huỷ, hoặc người quản lý phòng họp/admin huỷ bất kỳ lịch nào' }, loopBackToIndex: 0 } },
    steps: [
      { role: 'Người đặt lịch', text: 'vào <b>🏢 Hành Chính → 📅 Phòng họp</b> (sidebar) → tab <b>"📝 Đăng Ký"</b> → điền form: Phòng Ban Đặt Lịch, Chọn Phòng Họp, Chủ Đề, Số Lượng Người Tham Dự, Thời Gian Bắt Đầu/Kết Thúc, Thiết Bị Hỗ Trợ Yêu Cầu, Nội Dung/Agenda → có thể bấm <b>"🔍 Xem Quy Trình"</b> để xem trước ai sẽ duyệt, rồi bấm <b>"Gửi phê duyệt"</b> (hệ thống tự chặn nếu trùng phòng + khung giờ với lịch đang chờ/đã duyệt khác).' },
      { role: 'Người quản lý phòng họp', text: 'vẫn ở tab 📝 Đăng Ký, tìm phiếu đang chờ duyệt trong danh sách → bấm Duyệt hoặc mở "Khác ▾" bấm Huỷ (quyền này duyệt/huỷ/sửa được mọi phòng/phòng ban, không cần đúng phòng ban mình).' },
      { role: 'Người đặt lịch / Người quản lý phòng họp', text: 'đặt sai giờ/phòng/nội dung: mở "Khác ▾" ở dòng phiếu đó → bấm <b>"✏️ Sửa"</b> (từ 10/2026) — mở lại đúng form Đăng Ký với dữ liệu cũ, sửa lại rồi bấm Lưu. Hệ thống kiểm tra trùng phòng lại NGAY LÚC MỞ SỬA lẫn LÚC BẤM LƯU (loại trừ chính phiếu đang sửa). Nếu phiếu đang "Đã duyệt", Lưu xong tự quay về "Chờ duyệt" (gửi phê duyệt lại) — nếu đang "Chờ duyệt" thì giữ nguyên. Không sửa được lịch đã Huỷ.' },
      { text: 'Xem lịch trống/bận trực quan trước khi đặt: tab <b>"🗓️ Lịch Họp"</b> — lưới này hiện phòng bận của TOÀN CÔNG TY (kể cả lịch của đơn vị khác, chỉ hiện "đang bận", không hiện nội dung cuộc họp của họ).' },
    ],
    footer: { left: [
      { label: 'Không đặt giờ đã qua (v33.44)', text: 'giờ bắt đầu đã qua quá 15 phút thì không đặt được. Áp dụng cả khi đổi giờ.' },
      { label: 'Người Tham Gia và email nhắc lịch (từ v33.31)', text: 'chọn nhiều người bằng cách gõ tên, tài khoản (mã nhân viên) hoặc phòng ban. Người đặt và người tham gia nhận email và chuông khi đặt lịch, được duyệt, đổi giờ hoặc phòng, huỷ, và <b>trước giờ họp 15 phút</b>. Người tham gia xem được lịch có tên mình dù khác phòng ban.' },
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Bấm Sửa thì tự sang form (tab ghi "✏️ Đang Sửa"), lưu xong tự về Danh Sách. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Chặn trùng lịch', text: 'chỉ chặn khi trùng ĐÚNG 1 phòng và khung giờ giao nhau — tính cả lịch đang "Chờ duyệt" lẫn "Đã duyệt" là đang chiếm chỗ (chặn ngay từ lúc đăng ký, không đợi tới lúc duyệt), chỉ bỏ qua lịch đã Huỷ; khoá theo tên phòng để 2 người bấm giữ cùng lúc không bao giờ trùng nhau. Từ 10/2026, lưới Lịch Họp + bước kiểm tra trùng giờ lúc Gửi đọc dữ liệu chiếm chỗ của TOÀN CÔNG TY (không chỉ lịch trong phạm vi xem của mình) — hết cảnh nhìn thấy "trống" rồi bị báo trùng khi bấm Gửi.' },
      { label: '✏️ Sửa + Gửi Phê Duyệt Lại (từ 10/2026)', text: 'thay cho việc phải Huỷ rồi tạo lịch mới như trước — ai được sửa: chính người đặt (creator), hoặc "Người Quản Lý Phòng Họp" (<code>meetingCancel</code>)/admin. Sửa được khi đang "Chờ duyệt" hoặc "Đã duyệt"; không sửa được lịch đã Huỷ. Đang "Đã duyệt" mà sửa xong sẽ tự chuyển về "Chờ duyệt" và báo lại người duyệt — đảm bảo không có lịch nào "Đã duyệt" mà nội dung/giờ giấc đã bị đổi khác lúc duyệt.' },
    ], right: [
      { label: 'Duyệt: quyền phẳng toàn công ty, không phân biệt phòng ban (11/2026, bỏ cấu hình riêng theo phòng ban)', text: 'người được tick quyền <b>"Người Quản Lý Phòng Họp"</b> (cờ <code>meetingApprove</code> trong cây Phân Quyền, mục 5. Phòng Họp) duyệt được MỌI phòng/phòng ban. Màn "Hệ Thống → Quy Trình & Phê Duyệt → 🏢 QT Đặt Phòng Họp" (từng cho gán riêng người duyệt theo phòng ban, 10/2026) đã BỊ BỎ HẲN (11/2026) — màn đó cho chọn mẫu quy trình nhiều bước nhưng hệ thống chỉ từng đọc đúng Bước 1, dễ gây hiểu nhầm là đã cấu hình duyệt nhiều cấp; từ nay Đặt Phòng Họp CHỈ còn ĐÚNG 1 cách duyệt như trên. Duyệt lại tự kiểm tra trùng phòng 1 lần nữa ngay tại thời điểm duyệt. Người giữ <code>meetingApprove</code> (hoặc admin) cũng huỷ được lịch của bất kỳ ai (cờ <code>meetingCancel</code>, tách riêng khỏi <code>meetingApprove</code>), không giới hạn mốc thời gian — huỷ được cả khi lịch đã bắt đầu/đã qua. Nút "🔍 Xem Quy Trình" ở form Đăng Ký chỉ còn hiện danh sách người giữ cờ <code>meetingApprove</code> (không còn gộp theo phòng ban).' },
      { label: '📊 Báo Cáo', text: 'sub-tab riêng cho người có quyền duyệt: lọc theo khoảng ngày SỬ DỤNG (khác tab Đăng Ký lọc theo ngày tạo), xem tỷ lệ dùng phòng theo Phòng Họp/Phòng Ban đặt lịch, xu hướng theo tháng.' },
    ] },
  },
  car: {
    icon: '🚗', title: 'Đăng Ký Xe', badge: 'Cập nhật 9/2026',
    desc: 'Đăng ký lịch trình công tác cần xe — sau khi duyệt, bộ phận điều phối gán xe và tài xế cụ thể cho chuyến đi; lái xe xác nhận nhận chuyến rồi báo số km khi kết thúc, người đăng ký đánh giá lại chuyến đi sau cùng.',
    isCustomFlow: true, customFlowRenderer: 'renderNVCarApprovalFlow',
    steps: [
      { role: 'Người đăng ký', text: 'vào <b>🏢 Hành Chính ▾ → 🚗 Đăng ký xe</b> (sidebar) → tab đầu tiên "🚗 Đăng Ký Xe" → điền form: Đơn Vị, Loại Xe, Số Người Sử Dụng, Mục Đích Sử Dụng, Số KM Dự Kiến, Thời Gian Bắt Đầu/Dự Kiến Về, Lộ Trình Di Chuyển (bấm "+ Thêm Điểm" để thêm từng điểm dừng), Nội Dung Chi Tiết → bấm <b>"Gửi phê duyệt"</b>. Chưa cần chọn biển số/lái xe cụ thể ở bước này.' },
      { role: 'Người duyệt', text: 'mở đúng phiếu đang "Chờ duyệt" theo cấu hình luồng duyệt của phòng ban đăng ký → bấm Duyệt hoặc Từ chối (bắt buộc nêu lý do khi từ chối).' },
      { role: 'Người điều hành xe', text: 'sau khi phiếu đã duyệt, mở phiếu → gán Loại Xe cụ thể + Biển Số + Lái Xe (nếu chọn xe đánh dấu "Là Xe Taxi" thì điền thêm Hãng Taxi thay vì tài xế công ty) → lưu lại.' },
      { role: 'Lái xe', text: 'vào tab <b>🧑‍✈️ Lái Xe</b> → xem các chuyến được phân công cho mình → bấm xác nhận nhận chuyến (phiếu chuyển trạng thái "🚗 LX Đã Xác Nhận Chuyến") → khi kết thúc chuyến, báo lại số KM thực đi.' },
      { role: 'Người đăng ký', text: 'sau khi lái xe báo kết thúc, mở lại phiếu để đánh giá chuyến đi: chọn mức <b>1-5 sao</b> (Không hài lòng/Chưa hài lòng/Đạt yêu cầu/Tốt/Rất tốt); nếu chọn 1-4 sao sẽ hiện thêm câu hỏi "Điều gì cần thay đổi?" (tích chọn nhiều lý do từ danh mục) — 1-2 sao BẮT BUỘC chọn ít nhất 1 lý do mới đánh giá được, 3-4 sao không bắt buộc, 5 sao không hiện câu hỏi này — làm xong bước này phiếu mới tính là hoàn tất.' },
      { text: 'Muốn xem lái xe nào đang rảnh trước khi đăng ký: vào tab <b>🗓️ Lịch Xe</b>, chọn chế độ Ngày/Tuần/Tháng để xem lịch trống/bận theo từng lái xe.' },
      { role: 'Người đăng ký', text: 'lỡ cần đổi lộ trình/ngày giờ sau khi đã gửi (kể cả đã duyệt xong): bấm <b>"🔄 Đổi Lộ Trình"</b> ở danh sách phiếu → sửa Lộ Trình Di Chuyển (thêm/bớt điểm), Ngày Kết Thúc, và Ngày/Giờ Xuất Phát nếu chuyến CHƯA bắt đầu → bấm "Lưu & Gửi Duyệt Lại". Phiếu tự quay lại bước 1, phải được duyệt lại từ đầu.' },
    ],
    footer: { left: [
      { label: 'Không đặt giờ đã qua (v33.44)', text: 'giờ bắt đầu đã qua quá 15 phút thì không đặt được. Áp dụng cả khi đổi giờ.' },
      { label: 'Người Tham Gia và email nhắc lịch (từ v33.31)', text: 'chọn nhiều người bằng cách gõ tên, tài khoản (mã nhân viên) hoặc phòng ban. Người đặt và người tham gia nhận email và chuông khi chuyến được duyệt (có biển số, lái xe), khi thay đổi, khi huỷ, và <b>trước giờ khởi hành 30 phút</b>.' },
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Gửi xong tự về Danh Sách. Hồ sơ bị yêu cầu bổ sung thì bấm "✏️ Sửa &amp; Gửi Lại" và sửa ngay trong cửa sổ hiện ra. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Điều phối tách biệt', text: 'người duyệt đăng ký khác với người điều phối xe — bộ phận điều phối (quyền "Người Điều Hành Xe") chỉ thao tác sau khi đăng ký đã được duyệt.' },
      { label: 'Đánh giá & xác nhận', text: 'lái xe tự xác nhận đã nhận chuyến (chuyển trạng thái "🚗 LX Đã Xác Nhận Chuyến"), rồi báo số km thực đi khi kết thúc; sau đó người đăng ký xem lại và đánh giá chuyến đi — xong bước này chuyến mới được tính là hoàn tất.' },
      { label: 'Đánh giá 1-5 sao (9/2026)', text: 'mức đánh giá cố định 1-5 sao ↔ Không hài lòng/Chưa hài lòng/Đạt yêu cầu/Tốt/Rất tốt. 1-4 sao hiện thêm câu hỏi "Điều gì cần thay đổi?" (tích chọn nhiều từ danh mục lý do, admin tự sửa ở "🗂️ Quản Lý Danh Mục" — Hệ Thống ▾ → Quản Trị): 1-2 sao BẮT BUỘC chọn ít nhất 1 lý do mới đánh giá được, 3-4 sao không bắt buộc, 5 sao ẩn hẳn câu hỏi và server tự xoá sạch lý do nếu có gửi kèm. Server luôn tự kiểm tra lại độc lập, không tin dữ liệu client gửi lên.' },
      { label: 'Hủy đăng ký', text: 'người đăng ký tự hủy được đăng ký của mình khi CHƯA ai duyệt (còn ở bước 1), hoặc bất kỳ lúc nào SAU khi đã duyệt xong (kể cả khi lái xe đã xác nhận nhưng chưa kết thúc chuyến) — chỉ không hủy được khi đang dở dang giữa các bước duyệt, hoặc chuyến đã thực sự kết thúc.' },
      { label: '🔄 Đổi Lộ Trình (10/2026)', text: 'CHÍNH người đăng ký hoặc admin (không phải người duyệt) chủ động đổi Lộ Trình (thêm/bớt điểm) + Ngày Kết Thúc — áp dụng ở PENDING/Đã duyệt/LX Đã Xác Nhận Chuyến. Ngày/Giờ Xuất Phát CŨNG sửa được nhưng CHỈ khi chuyến CHƯA bắt đầu (PENDING/Đã duyệt) — khi tài xế ĐÃ xác nhận nhận chuyến (LX Đã Xác Nhận Chuyến) thì khoá lại, chỉ còn Lộ Trình + Ngày Kết Thúc. Nút KHÔNG hiện nữa khi tài xế đã báo kết thúc chuyến (Chờ đánh giá/Hoàn thành). Sau khi lưu, phiếu TỰ quay lại bước 1, phải duyệt lại từ đầu (khác "🔁 Đổi Tài Xế-Xe" dưới đây — không quay lại quy trình duyệt); nếu phiếu đã có xe/tài xế gán sẵn thì phần phân công đó bị xoá, Người Điều Hành Xe phải gán lại sau khi duyệt xong.' },
      { label: '🔁 Đổi Tài Xế-Xe', text: 'sau khi đã duyệt (Đã duyệt hoặc LX Đã Xác Nhận Chuyến), người điều phối bấm "🔁 Đổi Tài Xế-Xe" để đổi lái xe VÀ/HOẶC loại xe-biển số — đổi ĐỘC LẬP từng phần, không bắt buộc đổi cả hai, có hiệu lực NGAY, không quay lại quy trình duyệt. Đổi lái xe: hệ thống tự kiểm tra người được gán mới có đang bận chuyến khác trùng giờ không (chặn nếu trùng); nếu chuyến đã được tài xế cũ xác nhận, trạng thái xác nhận tự reset về "chưa xác nhận" cho tài xế mới. **Đổi tài xế khi chuyến đang "🚗 LX Đã Xác Nhận Chuyến" (từ 9/2026)**: phiếu tự quay LẠI trạng thái "Đã duyệt" (không còn giữ nguyên "LX Đã Xác Nhận Chuyến" với cờ xác nhận đã bị xoá) — để tài xế MỚI bấm xác nhận nhận chuyến lại từ đầu; trước đây phiếu bị KẸT vĩnh viễn ở tình huống này (không ai xác nhận/kết thúc chuyến được nữa, chỉ còn cách Hủy Chuyến).' },
      { label: 'Chuyển sang Taxi (trường hợp riêng của Đổi Tài Xế-Xe)', text: 'chọn loại xe cụ thể đánh dấu "Là Xe Taxi" (lúc duyệt hay lúc "Đổi Tài Xế-Xe" sau này) tự xoá luôn tài xế công ty đã gán, vì xe giờ là taxi thuê ngoài; đổi ngược lại từ Taxi sang xe công ty thì tự xoá "Hãng Taxi" đã ghi. Nếu đổi sang Taxi lúc chuyến đang "🚗 LX Đã Xác Nhận Chuyến" thì phiếu tự quay LẠI "Đã duyệt" (từ 10/2026 — trước đây kẹt vĩnh viễn, giống hệt tình huống đổi tài xế ở trên). "Loại xe cụ thể"/"Hãng Taxi" nhập vào bắt buộc khớp đúng danh mục quản trị, không lưu được giá trị lạ.' },
      { label: 'Phiếu đi Taxi hoàn tất thế nào (từ 10/2026)', text: 'xe Taxi không có tài xế hệ thống nên KHÔNG có bước "Xác Nhận Đăng Ký": người đăng ký (hoặc Người Điều Hành Xe/admin) bấm thẳng <b>"🏁 Kết Thúc Chuyến (Taxi)"</b> ở menu thao tác của dòng phiếu, nhập số KM thực tế, rồi bấm "⭐ Đánh Giá (bắt buộc)" như thường để phiếu chuyển "✅ Hoàn Thành". Phiếu dùng xe đội nhà giữ nguyên luật cũ (chỉ tài xế được phân công kết thúc chuyến, chỉ người đăng ký đánh giá).' },
    ], right: [
      { label: 'Báo Cáo: lịch sử đánh giá + xác nhận', text: 'mục 📊 Báo Cáo có 2 bảng chi tiết: "ai đánh giá lái xe nào, ở phiếu nào, mức mấy sao, lý do cần thay đổi (nếu có), nhận xét gì" và "lái xe xác nhận/kết thúc phiếu nào, lúc nào, báo bao nhiêu km".' },
      { label: 'Biểu đồ xu hướng chọn kỳ', text: 'biểu đồ số chuyến + số km theo Ngày/Tuần/Tháng/Quý/Năm, tách biệt với mục Lịch Xe (xem lịch trực quan theo ngày/tuần/tháng, không phải biểu đồ thống kê).' },
      { label: 'Quyền xem/tải Phiếu Phê Duyệt', text: 'chỉ người đăng ký, tài xế được gán, người duyệt hồ sơ đó, hoặc admin — không còn mở rộng theo phòng ban như các file tải khác trong hệ thống.' },
    ] },
  },
  vpp: {
    icon: '🖇️', title: 'Văn Phòng Phẩm', badge: 'Hành Chính',
    desc: 'Đăng ký mua văn phòng phẩm từ danh mục mặt hàng có sẵn — hệ thống tự kiểm tra ngân sách còn lại của phòng ban (mức mỗi người hoặc tổng phòng, tuỳ cấu hình) trước khi cho gửi.',
    isCustomFlow: true, customFlowRenderer: 'renderNVVppApprovalFlow',
    steps: [
      { role: 'Người đăng ký', text: 'vào <b>🏢 Hành Chính ▾ → 🖇️ Văn phòng phẩm</b> (sidebar) → tab <b>"📝 Đăng Ký"</b> → (nếu được cấp quyền <b>"🔀 Đăng Ký Hộ Phòng Ban Khác"</b>, sẽ thấy thêm ô "Đăng ký hộ phòng ban" — chọn đúng phòng muốn đăng ký hộ, mặc định là phòng của chính mình) → chọn kỳ đăng ký đang mở → tick chọn mặt hàng và nhập Số Lượng cho từng dòng cần (chỉ dòng nhập số lượng > 0 mới tính là đã chọn, có ô tìm nhanh theo tên mặt hàng) → theo dõi tổng tiền ở khung dưới bảng.' },
      { text: 'Bấm "💾 Kết Thúc Chọn (Lưu Nháp)" để lưu tạm, sửa lại được sau; khi đã ưng thì bấm <b>"Gửi phê duyệt"</b> để gửi chính thức. Lỡ gửi nhầm mà CHƯA ai duyệt (còn ở bước 1) thì bấm <b>"🚫 Hủy Đăng Ký"</b> ngay ở danh sách để rút lại.' },
      { role: 'Người duyệt', text: 'vào mục ✅ Phê Duyệt (sidebar) → tìm đúng hồ sơ VPP đang chờ → bấm Duyệt hoặc Từ chối, hoặc "Yêu Cầu Bổ Sung" để trả về Nháp cho người đăng ký sửa lại.' },
      { role: 'Quản trị', text: 'tab <b>"📅 Kỳ Đăng Ký"</b> (tab con 📋 Danh Sách / ➕ Tạo Kỳ Mới) để mở/kết thúc từng kỳ; tab <b>"📊 Báo Cáo Tổng Hợp"</b> để xem tổng hợp toàn công ty theo kỳ, chia hai tab con 🏢 Theo Phòng Ban và 📦 Theo Mặt Hàng.' },
      { role: 'Quản trị', text: 'kỳ đang mở cần sửa tên, ngày, ngân sách hay danh mục: bấm <b>"✏️ Sửa Kỳ"</b>. Không tải file mới thì danh mục cũ giữ nguyên. Kỳ đã kết thúc mà còn người đủ điều kiện chưa đăng ký: bấm "Khác ▾" → <b>"🔓 Mở Lại Kỳ"</b>, chọn ngày kết thúc mới (để trống được). Mọi người đã đăng ký đủ thì không mở lại được.' },
    ],
    footer: { left: [
      { label: 'Ngân sách theo phòng ban', text: 'quản trị có thể cấu hình mức riêng cho từng người, hoặc chặn theo tổng ngân sách cả phòng — 2 kiểu này không dùng cùng lúc cho 1 phòng ban. Cảnh báo LIVE ngay khi đang chọn mặt hàng nếu vượt phần còn lại, nhưng CHẶN THẬT chỉ xảy ra lúc bấm "Gửi phê duyệt" (tải lại số liệu mới nhất rồi mới chặn — server cũng tự kiểm tra lại lần nữa).' },
      { label: 'Không sửa trực tiếp sau khi Gửi', text: 'đã gửi (Chờ duyệt) thì không tự sửa được — chỉ khi người duyệt bấm "Yêu Cầu Bổ Sung" mới đưa hồ sơ về Nháp để sửa lại rồi gửi lại; hồ sơ Bị Từ Chối coi như kết thúc, muốn đăng ký lại thì tạo bản Nháp mới.' },
      { label: 'File danh mục phải đủ đơn giá (v33.44)', text: 'còn mặt hàng chưa có đơn giá thì không lưu được kỳ đăng ký, hệ thống báo tên các mặt hàng đó để sửa file rồi tải lên lại. Giá 0 ghi rõ thì hợp lệ.' },
      { label: 'Đăng ký lại, kỳ chưa mở, hàng chưa có giá (v33.43)', text: 'đăng ký đã hủy hoặc bị từ chối thì đăng ký lại được trong cùng kỳ. Kỳ chưa tới ngày bắt đầu thì chưa đăng ký được. Phòng có mức ngân sách phải có đủ đơn giá mới gửi phê duyệt được: người quản lý bổ sung giá vào danh mục của kỳ, hệ thống tự lấy giá đó khi gửi.' },
      { label: 'Hủy Đăng Ký (từ 9/2026)', text: 'chỉ hủy được khi ĐANG chờ duyệt bước 1 (chưa ai duyệt gì cả) — người tạo hoặc admin bấm "🚫 Hủy Đăng Ký" ở danh sách. Hồ sơ đã qua ít nhất 1 bước duyệt thì KHÔNG tự hủy được nữa (nhờ người duyệt bước hiện tại Từ Chối thay); hủy rồi tự "nhả chỗ" ngân sách phòng ban ngay (không còn tính vào "đã giữ chỗ" khi phòng khác đăng ký).' },
      { label: 'Đăng Ký Hộ Phòng Ban Khác (12/2026)', text: 'mặc định ai cũng chỉ đăng ký được cho phòng mình. Admin cấp quyền "vppRegisterOtherDept" (Cây Phân Quyền, mục 12) kèm danh sách phòng cụ thể (hoặc "Tất Cả") để 1 người đăng ký hộ nhiều phòng — người đó có thể tạo NHIỀU hồ sơ trong CÙNG 1 kỳ, mỗi hồ sơ cho 1 phòng khác nhau; phòng đã chọn lúc tạo không đổi được sau khi lưu nháp.' },
    ], right: [
      { label: 'Xuất Excel danh mục', text: 'quản trị có thể tải file mẫu và xuất Excel toàn bộ danh mục mặt hàng để đối chiếu ngoài hệ thống.' },
      { label: 'Theo từng Kỳ Đăng Ký', text: 'chỉ đăng ký được khi có ít nhất 1 kỳ đang Mở; quản lý có thể "Kết Thúc Kỳ" sớm để khoá đăng ký thêm. Mỗi kỳ tự chọn ngân sách/người dùng CHUNG 1 mức toàn công ty, hoặc CHIA NHIỀU NHÓM mức khác nhau theo phòng ban.' },
    ] },
  },
  uniform: {
    icon: '👕', title: 'Đồng Phục', badge: 'Hành Chính',
    desc: 'Siêu thị tự đăng ký nhu cầu theo kỳ → Hành Chính đối soát với kho trung tâm rồi xác nhận cấp phát → Giám Đốc Siêu Thị xác nhận đã nhận (vào kho siêu thị) → cấp cho từng nhân viên. Tab "📦 Kỳ Cấp Phát" cũ (Hành Chính tự nhập số lượng rồi phân bổ xuống) đã được gỡ bỏ từ v32.59.',
    flow: { ariaLabel: 'Quy trình Đồng Phục', chain: [
      { label: 'Nhập kho trung tâm, tạo kỳ đăng ký', sub: 'Hành Chính chọn mặt hàng — size được đăng ký' },
      { label: 'Siêu thị đăng ký số lượng', sub: 'Sửa lại được khi kỳ còn mở' },
      { label: 'Đối soát & xác nhận cấp phát', sub: 'Trừ ngay kho trung tâm' },
      { label: 'Siêu thị xác nhận đã nhận', sub: 'Cộng vào kho siêu thị' },
      { label: 'Cấp phát cho nhân viên', sub: 'Nhân viên tự xác nhận đã nhận', kind: 'approved' },
    ] },
    steps: [
      { text: 'Hai tab dài có thêm <b>hàng tab con</b> ngay bên dưới, mỗi tab con là một khối: "📝 Đăng Ký & Phân Bổ" gồm Tổng Quan / Kho Trung Tâm / Kỳ Đăng Ký / Đăng Ký / Đối Soát & Phân Bổ / Xác Nhận Nhận Hàng / Danh Mục; "✅ Xác Nhận / Cấp Phát" gồm Lịch Sử Cấp Phát / Đang Giữ / Hỏng - Thu Hồi / Điều Chuyển. Chỉ hiện tab con bạn có quyền; <b>số đỏ</b> là việc đang chờ bạn xử lý. Hệ thống nhớ tab con mở lần cuối trên máy đó.' },
      { role: 'Hành Chính', text: 'vào <b>🏢 Hành Chính ▾ → 👕 Đồng phục</b> → tab <b>"📝 Đăng Ký & Phân Bổ"</b> → khối "🏬 Kho Trung Tâm" bấm "+ Nhập Kho" ghi nhận số lượng thật đã nhập (cộng dồn mỗi lần nhập, không trừ gì cho tới khi cấp phát); nhập nhiều mặt hàng thì bấm <b>"⬇️ Tải Mẫu"</b>, điền cột Số Lượng Nhập, rồi <b>"📥 Nhập Kho Bằng File"</b>, xem trước và bấm Nhập → khối "🗓️ Kỳ Đăng Ký Đồng Phục" bấm "+ Tạo Kỳ Đăng Ký", đặt tên/hạn đăng ký (để trống hạn thì chỉ đóng được bằng tay) và TÍCH CHỌN đúng những mặt hàng — size cho phép siêu thị đăng ký lần này (lấy từ khối "📋 Danh Mục Đồng Phục" ở ngay tab này, KHÔNG nhập số lượng ở bước này).' },
      { role: 'Siêu Thị (uniformRegister/uniformStoreManage)', text: 'cùng tab "📝 Đăng Ký & Phân Bổ" → khối "📝 Đăng Ký Đồng Phục" → chọn đúng kỳ đang mở → nhập số lượng CẦN cho từng mặt hàng — size đã được Hành Chính cho phép → bấm "✅ Gửi Đăng Ký". Còn trong thời hạn (kỳ chưa đóng) thì vào lại đúng kỳ đó để SỬA LẠI số lượng bất cứ lúc nào (bấm "💾 Cập Nhật Đăng Ký", không tạo thêm bản ghi mới).' },
      { role: 'Hành Chính', text: 'khi đã có siêu thị gửi đăng ký, kỳ đang mở hay đã đóng đều được (từ v33.66) → khối "⚖️ Đối Soát & Phân Bổ" → chọn đúng kỳ, chọn siêu thị muốn phân bổ lượt này → bấm <b>"🔍 Kiểm Tra Kho"</b> để xem dòng nào tổng đăng ký vượt tồn kho trung tâm → bấm <b>"⚖️ Tự Động Điều Chỉnh"</b> để hệ thống tự đề xuất cách chia công bằng (đảm bảo siêu thị nào cũng có hàng, siêu thị đăng ký nhiều hơn được ưu tiên phần dư) — vẫn sửa tay lại được từng ô (không cho tăng vượt số đã đăng ký), bấm "↺ Khôi Phục Số Đăng Ký Gốc" nếu muốn làm lại từ đầu → đủ hàng rồi bấm <b>"✅ Xác Nhận Cấp Phát"</b> (trừ ngay vào kho trung tâm, giống hệt lúc duyệt Điều Chuyển Kho — hàng coi như đã "xuất kho trung tâm").' },
      { role: 'Hành Chính', text: '(từ v33.67) xem các lần nhập kho trung tâm và hao hụt ở tab con <b>"🧾 Lịch Sử Nhập Kho"</b>: lọc theo ngày, bấm vào từng lần để xem mặt hàng, <b>📥 Xuất Excel</b> để lấy báo cáo.' },
      { role: 'Hành Chính', text: '(từ v33.69) theo dõi mọi siêu thị: <b>"📜 Lịch Sử Phân Bổ"</b> xem ai đăng ký, ai phân bổ, siêu thị nhận lúc nào, số đăng ký, số cấp, số nhận, thiếu, hỏng, in phiếu và xuất Excel; <b>"📈 Tổng Quan"</b> có bảng <b>Tình hình từng siêu thị</b>; tab <b>"✅ Xác Nhận / Cấp Phát"</b> lọc được theo siêu thị và theo phiếu chờ nhân viên xác nhận.' },
      { role: 'Hành Chính', text: '(từ v33.70) siêu thị còn thiếu hàng mà không cấp nữa: tab con <b>"⚖️ Đối Soát & Phân Bổ"</b> → <b>Không Phân Bổ Thêm</b> → chọn siêu thị, ghi lý do. Kỳ hết báo thiếu; cần thì bấm <b>Cho Phân Bổ Lại</b>.' },
      { role: 'Hành Chính', text: '(từ v33.66) siêu thị được cấp chưa đủ thì nhập số ở bảng <b>"Phân bổ tiếp cho siêu thị còn thiếu"</b>, siêu thị nhận thêm một phiếu để xác nhận. Cần nhận thêm đăng ký thì bấm <b>"🔓 Mở Lại Kỳ"</b> ở "🗓️ Kỳ Đăng Ký"; có siêu thị đăng ký thêm vào kỳ đã phân bổ thì hệ thống báo cho người quản lý.' },
      { role: 'Hành Chính, siêu thị', text: '(từ v33.74) khi mở lại hoặc sửa kỳ, Hành Chính tích <b>"Cho siêu thị đã phân bổ đăng ký thêm mặt hàng"</b> (mặc định để trống). Siêu thị đã được phân bổ vào tab Đăng Ký, nhập số cần thêm và lý do; hệ thống tạo phiếu riêng đợt 2, 3..., phiếu cũ giữ nguyên. Phiếu trước chưa được phân bổ thì sửa phiếu đó, chưa gửi thêm được.' },
      { role: 'Hành Chính', text: '(12/2026) MỖI cột siêu thị trong bảng đối soát có 1 checkbox riêng ngay cạnh tên (mặc định tick sẵn HẾT) + 2 nút <b>"☑️ Chọn Tất Cả"</b>/<b>"⬜ Bỏ Chọn Tất Cả"</b> — bỏ tick 1 siêu thị (VD siêu thị đó đang thiếu hàng, muốn để lại đợt sau) thì nút "✅ Xác Nhận Cấp Phát" CHỈ xác nhận các siêu thị còn tick (nhãn nút tự đổi theo số đã chọn, VD "2/3 siêu thị đã chọn"), siêu thị bị bỏ tick GIỮ NGUYÊN "Chờ đối soát", không bị trừ tồn kho trung tâm, và TỰ hiện lại ở ô chọn kỳ của màn Đối Soát cho đợt sau (không cần làm gì thêm) — nhập thêm hàng vào kho rồi quay lại xác nhận nốt. Không bỏ tick gì thì hành vi y hệt trước đây (xác nhận tất cả cùng lúc).' },
      { role: 'Siêu Thị', text: 'khối "📦 Phân Bổ — Xác Nhận Nhận" → thấy đúng phần đã được Hành Chính xác nhận cấp phát cho mình → bấm <b>"✅ Xác Nhận Đã Nhận"</b> — lúc này số lượng mới thật sự cộng vào "📊 Kho Đồng Phục" của siêu thị để cấp tiếp cho nhân viên.' },
      { role: 'Giám Đốc Siêu Thị', text: 'vào tab <b>"✅ Xác Nhận / Cấp Phát"</b> → mục "👕 Cấp Đồng Phục Cho Nhân Viên" → bấm "+ Thêm Mặt Hàng" chọn từng mặt hàng/size cấp cho nhân viên cụ thể → bấm <b>"Cấp Phát"</b>. Mã phiếu tự sinh theo mẫu <b>HCRC_mã siêu thị_mã nhân viên_ngày cấp_CP1</b> (mã siêu thị là Mã Điểm ở Danh Mục Siêu Thị, chưa khai thì chưa cấp được) và phiếu mở ra ngay để xem/in.' },
      { role: 'Giám Đốc Siêu Thị', text: 'Thu hồi đồ còn tốt: bấm <b>"+ Thu Hồi Đồng Phục"</b> → gõ tên đăng nhập hoặc tên nhân viên → chọn phiếu đã cấp → nhập số lượng từng món (hoặc "Điền hết số còn giữ") và lý do → "Thu Hồi". Đồ nhập lại kho, ra phiếu có đuôi <b>_TH1</b>. Nhân viên đã nghỉ hoặc đã chuyển siêu thị vẫn thu hồi được theo phiếu siêu thị bạn đã cấp.' },
      { role: 'Giám Đốc Siêu Thị', text: '(từ v33.68) nhân viên nghỉ, không vào xác nhận được: tích <b>"Giám đốc tự xác nhận, không cần nhân viên xác nhận"</b> trước khi bấm Thu Hồi, phiếu xong ngay và ghi tên giám đốc. Tài khoản đã khoá thì ô này tích sẵn. Báo hỏng, hủy, mất chỉ tự xác nhận được khi tài khoản đã khoá. (Từ v33.73) phiếu thu hồi cũ đang chờ nhân viên: vào <b>Xác Nhận / Cấp Phát → Hỏng / Thu Hồi</b>, bấm <b>"Giám đốc xác nhận"</b> ở dòng phiếu, nhân viên còn làm sẽ nhận thông báo.' },
      { role: 'Giám Đốc Siêu Thị', text: 'Đồ hỏng, hủy hoặc mất: bấm <b>"+ Báo Hỏng / Hủy"</b> → chọn "Nhân viên đang giữ" (làm theo phiếu đã cấp như Thu Hồi) hoặc "Còn trong kho". Số này không nhập lại kho, ra phiếu có đuôi <b>_HH1</b>.' },
      { role: 'Nhân viên', text: 'vào Đồng Phục → tab <b>"👤 Đồng Phục Của Tôi"</b> (hoặc Hồ Sơ Cá Nhân) bấm xác nhận đã nhận — bước này khép lại vòng cấp phát cho người đó.' },
      { text: 'Xem tồn kho hiện tại: tab <b>"📊 Kho Đồng Phục"</b>, bấm <b>📥 Xuất Excel</b> để lấy báo cáo theo siêu thị đang lọc; xem tổng quan: tab con <b>"📈 Tổng Quan"</b> trong tab "📝 Đăng Ký & Phân Bổ". Hành Chính chọn kỳ để thấy số siêu thị Đã đăng ký / Chưa đăng ký / Chờ phân bổ / Đã phân bổ / Chờ siêu thị xác nhận / Siêu thị đã xác nhận, bấm vào từng ô để xem tên siêu thị. Muốn xem tồn kho của một siêu thị: chọn siêu thị ở ô lọc trong Tổng Quan, hoặc ở ô lọc của "📋 Lịch Sử Cấp Phát Cho Nhân Viên".' },
      { role: 'Hành Chính', text: 'Điều Chuyển Kho Giữa Các Siêu Thị: vẫn ở tab "✅ Xác Nhận / Cấp Phát" → mục "⏳ Chờ Duyệt" để Duyệt/Từ Chối yêu cầu điều chuyển của siêu thị; lỡ duyệt nhầm thì bấm <b>"🚫 Hủy Điều Chuyển"</b> ở mục "🚚 Đang Vận Chuyển — Hủy Nếu Cần" ngay bên dưới (chỉ hủy được TRƯỚC KHI siêu thị đích xác nhận đã nhận).' },
      { text: 'Mỗi lượt đăng ký/cấp phát/nhận hàng đều có <b>"🖨️ Phiếu"</b> riêng (gộp đủ cả 3 mốc: đăng ký — Hành Chính xác nhận cấp phát — siêu thị xác nhận nhận) để xem/in lưu lại — bấm ngay ở bảng "Đăng ký của siêu thị tôi" hoặc bảng "Phân Bổ — Xác Nhận Nhận". Phiếu cấp phát cho nhân viên cũng có nút "🖨️ Phiếu" tương tự ở bảng "Lịch Sử Cấp Phát"/"Đồng Phục Của Tôi".' },
      { text: 'Khối <b>"📋 Danh Mục Đồng Phục"</b> nằm ở tab con <b>"📋 Danh Mục"</b> trong tab "📝 Đăng Ký & Phân Bổ" (bấm "+ Thêm Mặt Hàng" hoặc nhập/xuất Excel như Văn Phòng Phẩm) — thêm xong là chọn được ngay khi tạo kỳ đăng ký. Mỗi mặt hàng có thêm ô <b>"Ghi Chú"</b> tuỳ chọn (VD size/chất liệu) hiện kèm ở mọi nơi liệt kê mặt hàng.' },
      { role: 'Mọi tài khoản', text: '(12/2026) Tab <b>"👤 Đồng Phục Của Tôi"</b> (cạnh "📊 Kho Đồng Phục") — LUÔN hiện cho MỌI tài khoản đã được bật checkbox module "Đồng Phục" ở Mục 0 (không cần bất kỳ quyền uniform* nào), gộp sẵn 3 danh sách của chính mình: <b>"👕 Đồng Phục Tôi Đã Nhận"</b>, <b>"↩️ Đồng Phục Tôi Bị Thu Hồi"</b> (đồ còn tốt trả lại kho) và <b>"🗑️ Đồng Phục Hỏng / Hủy / Mất"</b> — mỗi dòng có nút tự xác nhận (nếu đang chờ) + "🖨️ Phiếu" xem/in ngay. Nhân viên thường vào module Đồng Phục lần đầu sẽ tự rơi vào ĐÚNG tab này (không phải Kho Đồng Phục).' },
      { role: 'Giám Đốc Siêu Thị', text: '(12/2026) Thu hồi đồng phục từ 1 nhân viên cụ thể có <b>"🖨️ Phiếu"</b> riêng (xem lại ở bảng "📋 Lịch Sử Hỏng / Hủy / Thu Hồi") (2 chữ ký: Người Thực Hiện Thu Hồi + Nhân Viên Trả Lại) — nhân viên bị thu hồi phải TỰ bấm "✅ Xác nhận đã trả" (mirror đúng "✅ Xác nhận đã nhận" của phiếu cấp phát); Giám Đốc Siêu Thị chỉ xác nhận HỘ được khi nhân viên đó đã nghỉ việc (active=false).' },
    ],
    footer: { left: [
      { label: 'Nhân viên không tự đăng ký', text: 'số lượng do siêu thị đăng ký chung cho cả siêu thị; nhân viên chỉ tự xác nhận ĐÃ NHẬN/ĐÃ TRẢ ở tab "👤 Đồng Phục Của Tôi", không tự chọn/yêu cầu mặt hàng.' },
      { label: 'Dữ liệu Kỳ Cấp Phát cũ', text: 'các kỳ đã làm bằng tab cũ vẫn giữ nguyên trong hệ thống: phần siêu thị đã xác nhận nhận vẫn được tính vào tồn kho. Phần chưa xác nhận trước khi gỡ tab sẽ không được tính — cần thì làm lại qua "📝 Đăng Ký & Phân Bổ".' },
    ], right: [
      { label: 'Kho tính động, không lưu số liệu riêng', text: 'tồn kho mỗi siêu thị = tổng đã xác nhận nhận trừ đi đã cấp phát cho nhân viên — không có bảng tồn kho lưu sẵn, luôn tính lại theo dữ liệu thật.' },
      { label: 'Mã SKU tự sinh lần đầu', text: 'mỗi cặp (mặt hàng, size) chỉ sinh mã 1 LẦN đầu tiên khi được bất kỳ siêu thị nào xác nhận nhận, dùng lại mãi về sau — không sinh lại mỗi kỳ.' },
      { label: 'Điều Chuyển Kho Giữa Các Siêu Thị (Phase 2)', text: 'Giám Đốc Siêu Thị tự yêu cầu chuyển hàng sang siêu thị khác (đủ tồn kho mới gửi được, có nút "🔍 Xem Quy Trình" ở form để xem trước ai duyệt) → Hành Chính/người có quyền duyệt (uniformApprove/uniformManage) Duyệt hoặc Từ Chối → duyệt xong hàng coi như "đang vận chuyển" (tồn kho NGUỒN giảm ngay) → siêu thị ĐÍCH tự "Xác Nhận Đã Nhận" thì tồn kho đích mới thật sự tăng. Lỡ duyệt nhầm mà siêu thị đích CHƯA xác nhận nhận thì người có quyền duyệt bấm <b>"🚫 Hủy Điều Chuyển"</b> (từ 9/2026) ngay ở mục "🚚 Đang Vận Chuyển — Hủy Nếu Cần" — tồn kho siêu thị nguồn tự nhả lại ngay, không cần thao tác gì thêm.' },
      { label: 'Xác nhận hộ khi nhân viên đã nghỉ việc (9/2026)', text: 'phiếu cấp phát ở trạng thái "⏳ Chờ xác nhận" mà nhân viên đã nghỉ việc/khoá tài khoản (không tự bấm được nữa) — Giám Đốc Siêu Thị (uniformStoreManage) bấm nút <b>"✅ Xác nhận hộ (đã nghỉ việc)"</b> hiện ngay tại bảng "Lịch Sử Cấp Phát" cho đúng phiếu đó; nút này CHỈ hiện khi tài khoản nhân viên đã inactive — còn hoạt động vẫn bắt buộc tự nhân viên xác nhận.' },
      { label: 'Quyền "📝 Đăng Ký Đồng Phục" (uniformRegister, 12/2026)', text: 'quyền RIÊNG, hẹp hơn "✅ Giám Đốc Siêu Thị" — chỉ cho nộp/sửa đăng ký của siêu thị mình trong kỳ đang mở, KHÔNG kèm năng lực xác nhận nhận hàng/cấp phát nhân viên/báo Hỏng-Hủy/điều chuyển kho (vẫn cần "✅ Giám Đốc Siêu Thị" cho các việc đó). Người có "✅ Giám Đốc Siêu Thị" đã tự động đăng ký được, không cần cấp thêm. Checkbox module riêng "Đồng Phục — Đăng Ký & Phân Bổ" (Mục 0) ẩn/hiện cả tab, độc lập với tab "Xác Nhận / Cấp Phát".' },
      { label: 'Nhận thiếu, hỏng và hao hụt (v33.44)', text: 'siêu thị nhập số nhận tốt và số hỏng, phần còn lại là thiếu; chỉ số nhận tốt vào tồn kho. Hành Chính xử lý ở tab Kho Trung Tâm: trả về kho hoặc ghi hao hụt. Nút Ghi Hao Hụt để trừ hàng hỏng, mất ở kho trung tâm.' },
      { label: 'Kho Trung Tâm — sổ riêng, không trộn với tồn kho siêu thị', text: '"🏬 Kho Trung Tâm" (uniformStockIns) là 1 sổ nhập kho RIÊNG — không liên quan tới tồn kho siêu thị. Tồn trung tâm = tổng đã nhập trừ tổng đã CAM KẾT cấp phát (ngay khi Hành Chính bấm "✅ Xác Nhận Cấp Phát", trước cả khi siêu thị xác nhận nhận — giống hệt cách "Điều Chuyển Kho" trừ kho nguồn ngay lúc duyệt).' },
      { label: 'Vào tồn kho siêu thị khi xác nhận nhận', text: 'khi siêu thị bấm "✅ Xác Nhận Đã Nhận", số lượng được cộng ngay vào "📊 Kho Đồng Phục"/"📈 Tổng Quan", không cần thao tác gì thêm.' },
    ] },
  },
  license: {
    icon: '📜', title: 'Giấy Phép', badge: 'Hành Chính',
    desc: 'Tải lên giấy phép/đăng ký kinh doanh của từng công ty/địa điểm (Nhập mới hoặc Cập nhật thêm phiên bản cho giấy phép đã có), gửi duyệt — sau khi duyệt hệ thống tự theo dõi hiệu lực theo Ngày hết hạn, tách biệt hoàn toàn với trạng thái duyệt.',
    flow: { ariaLabel: 'Quy trình Giấy Phép', chain: [
      { label: 'Tải lên', sub: 'Nhập mới hoặc Cập nhật phiên bản' },
      { label: 'Duyệt?', sub: '', kind: 'decision' },
      { label: 'Đã duyệt', sub: 'Bắt đầu theo dõi hiệu lực', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'duyệt', rejectLabel: 'từ chối', rejectBox: { label: 'Bị từ chối', sub: 'Nêu lý do' }, loopBackToIndex: 0, loopBackLabel: 'Tải lên lại' },
      reference: { atIndex: 0, label: 'Loại Giấy Phép', sub: 'Danh mục tự học từ giá trị mới gõ' } },
    steps: [
      { role: 'Người tải lên', text: 'vào <b>🏢 Hành Chính ▾ → 📜 Giấy phép</b> (sidebar) → điền form "📜 Tải Lên Giấy Phép": chọn Loại thao tác "➕ Nhập mới", Tên công ty chủ quản, Tên địa điểm, Tình trạng hoạt động, Tên/Loại Giấy Phép, Số giấy phép, Ngày cấp/Ngày hết hạn, Cơ quan cấp phép, tệp đính kèm → bấm gửi.' },
      { role: 'Người duyệt', text: 'vào mục ✅ Phê Duyệt (sidebar) → tìm đúng hồ sơ Giấy Phép đang chờ → bấm Duyệt hoặc Từ chối (nêu lý do).' },
      { role: 'Người tải lên', text: 'thêm phiên bản mới cho giấy phép đã có: chọn Loại thao tác "🔄 Cập nhật (thêm phiên bản cho giấy phép đã có)" → chọn đúng giấy phép ở "Chọn Giấy Phép Cần Cập Nhật" (chỉ hiện giấy phép mà phiên bản mới nhất không đang chờ duyệt) → gửi lại như bước 1 (mã tự sinh dạng &lt;mã gốc&gt;-V&lt;số thứ tự&gt;).' },
      { text: 'Sau khi duyệt, hệ thống tự tính hiệu lực (Còn hiệu lực/Sắp hết hạn/Hết hạn) theo Ngày hết hạn — đánh dấu "Đang gia hạn"/"Đã thu hồi" trực tiếp trên giấy phép đã duyệt khi cần.' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Gửi xong tự về Danh Sách. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Cập nhật = thêm phiên bản mới', text: 'chọn "Cập nhật" để thêm 1 phiên bản mới cho giấy phép đã có (mã tự sinh dạng <mã gốc>-V<số thứ tự>) — chỉ thực hiện được khi phiên bản mới nhất KHÔNG đang chờ duyệt.' },
      { label: 'Hủy khi còn chờ duyệt (9/2026)', text: 'gửi nhầm tệp/thông tin trong khi CÒN ĐANG chờ duyệt (chưa ai xử lý) thì tự bấm "🚫 Hủy" ngay tại bảng danh sách (chỉ hiện với chính người tạo) — không cần chờ người duyệt Từ Chối hộ. Đã duyệt/từ chối rồi thì không hủy được nữa.' },
      { label: 'Hiệu lực tách biệt với duyệt', text: '"Đang gia hạn"/"Đã thu hồi" là trạng thái RIÊNG, chỉ đánh dấu được cho giấy phép ĐÃ duyệt và chưa bị thu hồi — không đụng tới lịch sử duyệt.' },
    ], right: [
      { label: 'Tự tính hiệu lực', text: 'Còn hiệu lực / Sắp hết hạn (≤30 ngày) / Hết hạn tự tính theo Ngày hết hạn, có nhắc tự động trước khi hết hạn — job nhắc hạn (9/2026) chỉ xét ĐÚNG phiên bản MỚI NHẤT của mỗi giấy phép, tự bỏ qua các phiên bản CŨ đã bị thay thế (trước đây gia hạn sớm vẫn khiến bản cũ tiếp tục gửi nhắc hạn trùng lặp).' },
      { label: 'Thu hồi', text: 'bắt buộc nhập lý do; sau khi thu hồi không đánh dấu "Đang gia hạn" được nữa — huỷ đánh dấu thu hồi được nếu thao tác nhầm.' },
      { label: 'Không tự duyệt hồ sơ của chính mình (9/2026)', text: 'người vừa tải giấy phép lên không Duyệt/Từ chối/đánh dấu Gia hạn/Thu hồi chính hồ sơ đó được, kể cả khi có quyền "Duyệt Giấy Phép" hoặc là Quản Trị Viên — cần 1 người duyệt KHÁC. Màn hình không hiện nút và ghi rõ "cần người khác duyệt".' },
      { label: 'Xoá bản gốc xoá luôn cả "họ" (9/2026)', text: 'xoá 1 giấy phép GỐC nay xoá kèm toàn bộ phiên bản gia hạn của nó — trước đây để lại các phiên bản con mồ côi, hiện lẫn trong danh sách và không cập nhật tiếp được. Xoá 1 phiên bản con vẫn chỉ xoá đúng phiên bản đó.' },
    ] },
  },
  office: {
    icon: '🛒', title: 'Mua Bán / Sửa Chữa / Thanh Toán', badge: 'Tổng Hợp',
    desc: 'Đề xuất mua sắm hoặc sửa chữa, sau khi duyệt và thực hiện thì chi phí thực tế được ghi nhận ở mục Thanh Toán, liên kết ngược về đúng đề xuất gốc.',
    isCustomFlow: true, customFlowRenderer: 'renderNVOfficeApprovalFlow',
    steps: [
      { role: 'Người đề xuất', text: 'vào mục 🗂️ Tổng Hợp (sidebar) → chọn tab <b>"🛒 Mua Bán"</b> hoặc <b>"🔧 Sửa Chữa"</b> → điền form: Phòng Ban Trình, Tên Hạng Mục, Số Lượng/Quy Mô, Dự Toán/Tổng Chi Phí, Đối Tác/Nhà Cung Cấp (Mua Sắm có thêm bảng hạng mục con để khai chi tiết từng tài sản). <b>Riêng Sửa Chữa</b>: bắt buộc chọn thêm "Loại Kỹ Thuật Xác Nhận" (IT/Máy Móc) + "Người Xác Nhận Kỹ Thuật" (chỉ hiện người đã được cấp đúng quyền tương ứng) → gửi phê duyệt. Lỡ gửi nhầm mà CHƯA ai duyệt (còn ở bước 1) thì bấm <b>"🚫 Hủy Đề Xuất"</b> ngay ở danh sách để rút lại.' },
      { role: 'Trưởng Phòng', text: 'vào mục ✅ Phê Duyệt (sidebar) → tìm đúng hồ sơ Mua Sắm/Sửa Chữa đang chờ ở đúng phòng ban → bấm Duyệt, Từ chối, hoặc Yêu Cầu Bổ Sung (trả về Nháp cho người đề xuất sửa lại).' },
      { role: 'Người Xác Nhận Kỹ Thuật (CHỈ Sửa Chữa, 11/2026)', text: 'ngay sau khi Trưởng Phòng duyệt bước 1, hồ sơ Sửa Chữa tự chuyển tới đúng 1 người đã được chọn lúc tạo — chỉ người đó thấy nút xử lý, phải điền đủ "Hiện Trạng/Kết Quả Kiểm Tra", "Mức Độ Hư Hỏng" (Nhẹ/Trung bình/Nặng), "Phương Án Đề Xuất", "Chi Phí Dự Kiến" (có thể đính kèm ảnh/tài liệu hiện trường) trước khi bấm Xác Nhận để chuyển tiếp các bước duyệt chi phí còn lại.' },
      { role: 'Người đề xuất', text: 'sau khi duyệt xong (cả bước Kỹ Thuật Xác Nhận nếu là Sửa Chữa), tải "Tài liệu ký" ngay trên đề xuất đó — bắt buộc phải có tài liệu này mới hiện được nút chuyển sang Thanh Toán.' },
      { role: 'Người lập thanh toán', text: 'vào tab <b>"💰 Thanh Toán"</b> → mục <b>"➕ Tạo Mới"</b> → tạo đề nghị thanh toán từ đề xuất đã có Tài liệu ký (hoặc tạo thủ công), có thể đính kèm tuỳ chọn "Hồ Sơ Đề Nghị Thanh Toán" → gửi duyệt.' },
      { role: 'Người duyệt thanh toán (kế toán)', text: 'mục <b>"✅ Xác Nhận Đề Nghị Thanh Toán"</b> → Duyệt xong đợt chuyển "Đã duyệt" (đang chờ thanh toán) → một người khác người lập xác nhận đã chi tiền (bắt buộc đính kèm 1 tệp chứng từ, VD uỷ nhiệm chi/phiếu chi) để chuyển "Đã thanh toán" (khoá cứng, không sửa/xoá được nữa).' },
      { text: 'Theo dõi/sửa các đợt thanh toán: mục "🗂️ Quản Lý Thanh Toán".' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào module là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Gửi xong tự về Danh Sách. Hồ sơ bị yêu cầu bổ sung thì bấm "✏️ Sửa &amp; Gửi Lại" và sửa ngay trong cửa sổ hiện ra. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Hạng mục chi tiết — CHỈ ở Mua Sắm', text: 'phân hệ Mua Sắm có bảng hạng mục con (tên tài sản/model/ĐVT/số lượng/đơn giá/thành tiền tự tính); phân hệ Sửa Chữa KHÔNG dùng bảng hạng mục — chỉ 1 dòng tổng (số lượng/giá trị dự kiến/nhà cung cấp).' },
      { label: 'Không trả vượt giá trị đã duyệt (từ v33.40)', text: 'Mua Bán, Sửa Chữa và hợp đồng trả một lần: tổng các đề nghị của cùng hồ sơ vượt số đã duyệt thì không gửi được. Hợp đồng định kỳ: vượt giá trị một kỳ thì phải ghi lý do, người duyệt thấy số vượt và lý do.' },
      { label: 'Sửa là duyệt lại, trả về thì gửi lại được (từ v33.40)', text: 'đang chờ duyệt mà đổi tiêu đề, số tiền hoặc hồ sơ đính kèm thì duyệt lại từ bước 1. Người duyệt bước đang chờ được Yêu Cầu Bổ Sung hoặc Từ Chối; người lập bấm "📨 Bổ Sung &amp; Gửi Lại" ở Quản Lý Thanh Toán.' },
      { label: 'Thanh Toán: 6 trạng thái + chia đợt', text: 'Nháp (chưa gửi) → Chờ duyệt → (Cần bổ sung hoặc Bị từ chối, sửa rồi gửi lại) → Đã duyệt (đang chờ thanh toán) → Đã thanh toán (khoá cứng, không sửa/xoá được nữa). Chia được nhiều đợt thanh toán, mỗi đợt có hạn riêng; tạo THỦ CÔNG (không từ Hợp Đồng/Office) với nhiều đợt thì MỖI đợt tách thành 1 hồ sơ riêng, tự đi hết quy trình duyệt/xác nhận độc lập.' },
      { label: 'Hủy Đề Xuất (từ 9/2026)', text: 'chỉ hủy được khi ĐANG chờ duyệt bước 1 (chưa ai duyệt gì cả) — người tạo hoặc admin bấm "🚫 Hủy Đề Xuất" ở danh sách. Đề xuất đã qua ít nhất 1 bước duyệt/đã Phê Duyệt xong thì KHÔNG tự hủy được nữa qua nút này (khác Đăng Ký Xe không mở rộng huỷ sau duyệt cho Mua Sắm/Sửa Chữa — chưa có khái niệm "đang thực hiện giữa chừng" cần huỷ).' },
      { label: 'Kỹ Thuật Xác Nhận (11/2026, CHỈ Sửa Chữa VP)', text: 'bước duyệt mới tự chèn NGAY SAU bước Trưởng Phòng duyệt — người đề xuất chọn loại IT hoặc Máy Móc/Thiết Bị rồi chọn đúng 1 người đã được cấp quyền tương ứng; hồ sơ Sửa Chữa cũ (tạo trước khi có tính năng này) không bị ảnh hưởng, vẫn giữ nguyên quy trình cũ.' },
    ], right: [
      { label: 'Người duyệt Thanh Toán', text: 'ghi nhận/quản lý 1 đề xuất Mua Sắm/Sửa Chữa cần CẢ quyền phạm vi phòng ban (tạo đề xuất theo đúng phòng ban đó) LẪN quyền riêng theo phân hệ ("officeBuy" cho Mua Sắm / "officeFix" cho Sửa Chữa); việc DUYỆT (Chờ duyệt → Đã duyệt) đi qua workflow theo phòng ban riêng, còn xác nhận ĐÃ THANH TOÁN là quyền quản lý thanh toán khác (kế toán), không phải người duyệt bước.' },
      { label: 'Quyền Người Xác Nhận Kỹ Thuật (11/2026)', text: '2 quyền phẳng độc lập "officeFixTechIT"/"officeFixTechMechanical" (cây phân quyền mục 7 "Văn Phòng (Mua/Sửa)") — admin tick cho đúng user; 1 người có thể được tick cả 2 nếu kiêm nhiệm cả IT lẫn kỹ thuật máy móc. Chỉ người được tick đúng loại mới hiện trong danh sách chọn ở form tạo đề xuất Sửa Chữa.' },
      { label: 'Tài liệu ký là điều kiện bắt buộc', text: 'đề xuất đã duyệt phải tải "Tài liệu ký" thì mới hiện nút chuyển sang Thanh Toán. "Hồ Sơ Đề Nghị Thanh Toán" lúc gửi duyệt chỉ TUỲ CHỌN — tệp CHỨNG TỪ đã chi (VD uỷ nhiệm chi, phiếu chi) mới bắt buộc, đúng ngay tại bước xác nhận "Đã Thanh Toán" (từng đợt hoặc toàn bộ 1 lần tuỳ hình thức thanh toán của hợp đồng).' },
      { label: 'Tự động nhắc hạn từng đợt (từ 9/2026)', text: 'với đề nghị Đã duyệt (đang chờ thanh toán), hệ thống tự quét mỗi ngày và gửi email nhắc khi 1 đợt còn khoảng 3/1/0 ngày là tới hạn (hoặc đã quá hạn) — gửi tới người tạo đề nghị VÀ mọi người đang giữ quyền quản lý Thanh Toán (paymentManage). Mỗi đợt chỉ nhắc 1 lần cho mỗi ngưỡng đã vượt qua; đợt đã xác nhận thanh toán thì không còn bị nhắc nữa.' },
      { label: 'Quản lý thấy đề nghị Thanh Toán của nhân viên mình (10/2026)', text: 'quản lý trực tiếp (hoặc cấp cao hơn — đệ quy mọi cấp theo Cơ Cấu Tổ Chức) của người tạo đề nghị thanh toán tự xem được hồ sơ, không cần cấp quyền quản lý thanh toán riêng — cùng cơ chế với Tài Liệu/Hợp Đồng.' },
    ] },
  },
  budget: {
    icon: '💰', title: 'Ngân Sách 2.0', badge: 'Cập nhật v23.3',
    desc: 'Gồm 3 phần việc tách biệt nhau (không đi tuần tự từ đầu tới cuối) — mỗi dòng ngân sách tự có Năm/Tháng riêng, không dùng chung 1 "kỳ ngân sách" cho tất cả. Khi chọn Vị trí là Văn Phòng hoặc Siêu Thị, hệ thống sẽ hỏi thêm để chọn đúng phòng ban/siêu thị. Có thể tải file mẫu, nhập và xuất Excel.',
    isCustomFlow: true, customFlowRenderer: 'renderNVBudgetApprovalFlow',
    steps: [
      { role: 'Người đề xuất', text: 'vào <b>🗂️ Tổng Hợp ▾ → 📊 Ngân Sách</b> (sidebar) → tab <b>📝 Đề Xuất</b> → chọn Vị Trí (🏢 Trụ sở chính (HO) hoặc 🏬 Siêu Thị — chọn xong tự hiện đúng ô Khối Phòng Ban hoặc Siêu Thị tương ứng) → điền Danh Mục, Nội Dung, VAT (%), Năm NS/Tháng NS, số tiền → bấm <b>"➕ Thêm Đề Xuất"</b>.' },
      { role: 'Người quản lý ngân sách', text: 'vẫn ở tab 📝 Đề Xuất, chọn dòng đang chờ trong danh sách → Duyệt hoặc Từ chối. Duyệt xong hệ thống TỰ SINH 1 dòng tương ứng bên tab <b>✅ Phê Duyệt</b> — không tự tạo tay dòng này.' },
      { role: 'Người quản lý ngân sách (từ 11/2026)', text: 'nếu muốn CHỦ ĐỘNG tạo riêng 1 dòng Phê Duyệt khác từ 1 Đề Xuất đã duyệt (không dùng dòng tự sinh ở trên) — ở tab 📝 Đề Xuất, dòng đã duyệt chưa chuyển sẽ hiện nút <b>"➡️ Chuyển"</b> (tick nhiều dòng rồi bấm <b>"➡️ Chuyển Hàng Loạt"</b> nếu cần chuyển nhiều dòng cùng lúc) — tạo ngay 1 dòng Phê Duyệt mới sao chép dữ liệu, vẫn phải qua bước duyệt cuối như bình thường, không có đường tắt bỏ duyệt.' },
      { role: 'Người quản lý ngân sách', text: 'qua tab <b>✅ Phê Duyệt</b>, xử lý tiếp dòng vừa tự sinh — duyệt xong hệ thống lại TỰ SINH tiếp 1 dòng cha bên tab <b>💳 Sử Dụng</b>.' },
      { role: 'Người phụ trách phòng ban/siêu thị', text: 'qua tab 💳 Sử Dụng, chọn đúng dòng cha vừa sinh → ghi nhận từng lần sử dụng thực tế (dòng con) — nội dung/loại hạng mục của dòng cha giữ nguyên từ nguồn, không sửa được ở đây.' },
      { text: 'Xem tổng hợp: vào tab <b>📊 Báo Cáo</b> (chỉ hiện cho người có quyền xem báo cáo) để xem số liệu theo phòng ban/siêu thị, bấm "📤 Xuất Excel" nếu cần tải ra ngoài.' },
      { text: 'Nhập nhanh hàng loạt (thay vì nhập tay từng dòng): ở tab Đề Xuất/Phê Duyệt bấm "⬇️ Tải File Excel Mẫu", điền vào file rồi bấm "⬆️ Nhập Excel" để nạp lại.' },
    ],
    footer: { left: [
      { label: 'Không cho sửa nội dung nguồn', text: 'khi hệ thống tự sinh dòng Sử Dụng, nội dung và loại hạng mục luôn lấy nguyên từ dòng gốc — không ai chỉnh sửa được ở bước này. Nếu chọn Vị trí là Siêu Thị, hệ thống cũng tự gán đúng tên siêu thị đó cho dòng ngân sách.' },
      { label: 'Không tự duyệt hồ sơ mình tạo', text: 'áp dụng cho mọi vai trò, kể cả quản trị viên, không có ngoại lệ. Từ v33.40: người đã sửa dòng và người đề xuất gốc (khi dòng được chuyển hộ sang Phê Duyệt) cũng không tự duyệt được. Mỗi lần sửa đều lưu ai sửa, số cũ và số mới, xem ở "✏️ Đã sửa … lần".' },
    ], right: [
      { label: 'Quyền đề xuất & ghi nhận', text: 'tự tạo/sửa/xoá đề xuất của mình, và ghi nhận phần Sử Dụng cho đúng phòng ban/siêu thị mình phụ trách.' },
      { label: 'Quyền quản lý toàn bộ', text: 'duyệt đề xuất, tạo và duyệt phần Phê Duyệt, sửa/xoá được dòng Sử Dụng gốc — quyền cao nhất trong mục này. **Từ 9/2026**: chỉ sửa được Vị Trí/Khối Phòng Ban của dòng Sử Dụng gốc khi dòng đó CHƯA có mục con nào ghi nhận — đã có mục con thì chỉ sửa được Ghi chú (đổi Vị Trí/Khối Phòng Ban lúc này sẽ làm lệch quyền xem/sửa của các mục con đã ghi nhận), muốn chuyển hẳn sang phòng ban khác thì tạo 1 dòng Sử Dụng mới.' },
      { label: 'Quyền xem báo cáo', text: 'xem được số liệu của mọi phòng ban/siêu thị và tab Báo Cáo, nhưng không tạo hay duyệt được gì.' },
      { label: 'Excel Tải Mẫu/Nhập/Xuất', text: 'tab Đề Xuất/Phê Duyệt có đủ cả 3 nút; tab Sử Dụng/Báo Cáo chỉ có nút Xuất Excel.' },
      { label: 'Cảnh báo Vượt Ngân Sách (9/2026)', text: 'ghi nhận Sử Dụng KHÔNG bị chặn dù vượt số tiền dòng cha đã Phê Duyệt (tiền đã thực chi không thể "huỷ") — nhưng badge dòng cha ở tab Sử Dụng sẽ đổi thành "⚠️ Vượt ngân sách" (đỏ) thay vì "✅ Đã dùng hết" (xanh) như trước, để không còn bị âm thầm — trước đây chỉ phát hiện được qua cột "Chênh Lệch" ở tab Báo Cáo (cần quyền riêng).' },
      { label: 'Đề Xuất/Phê Duyệt bị Từ Chối không còn là ngõ cụt (9/2026)', text: 'bấm nút "✏️" trên 1 dòng ❌ Từ chối để sửa lại nội dung — lưu xong hệ thống TỰ ĐỘNG chuyển lại về ⏳ Chờ duyệt (xoá sạch lý do/người từ chối cũ) để người khác duyệt lại, đúng đường "Sửa & gửi lại" ở sơ đồ trên; không muốn sửa nữa thì bấm "🗑️" xoá thẳng cũng được.' },
    ] },
  },
  vanHanh: {
    icon: '⚙️', title: 'Đơn Hàng & Mở Mới/Sửa Chữa Siêu Thị', badge: 'Vận Hành',
    desc: 'Hai luồng: Đơn Hàng (mua hàng vận hành theo đợt, có phê duyệt) và Mở Mới/Sửa Chữa Siêu Thị — "QLDA" (dự án đối chiếu Ngân Sách + cây công việc nhiều cấp theo dõi tiến độ, KHÔNG có bước phê duyệt nào — hồ sơ có hiệu lực ngay lúc tạo).',
    isCustomFlow: true, customFlowRenderer: 'renderNVVanHanhFlow',
    steps: [
      { role: 'Người đề xuất', text: 'vào mục <b>⚙️ Vận Hành</b> (sidebar) → tab <b>"🏬 QLDA"</b> → chọn "🏬 Mở mới" hoặc "🔧 Sửa chữa" → điền form → Lưu — hồ sơ có hiệu lực NGAY, không có bước phê duyệt nào.' },
      { role: 'Người phụ trách/toàn quyền hồ sơ', text: 'tab "📁 Danh mục đầu tư" → nhập bảng hạng mục đầu tư (đối chiếu Ngân Sách Phê Duyệt/Còn Lại) → bấm <b>Lưu</b> — hoàn tất ngay, không cần chờ ai duyệt.' },
      { text: 'Chỉ hiển thị hồ sơ ĐÃ lưu xong Danh mục đầu tư: tab "🛠️ Thực hiện" → tạo cây công việc từ mức lớn đến mức con — chỉ công việc LÁ (không có con) mới cập nhật tiến độ trực tiếp được, công việc có con tự cập nhật theo tiến độ các con.' },
      { text: '<b>Tự động "mồi" Công Việc từ Danh Mục Đầu Tư (11/2026)</b>: mỗi lần lưu "📁 Danh mục đầu tư", hạng mục nào VỪA thêm/sửa trong đúng lần lưu đó mà đã có "Người Phụ Trách" và CHƯA từng có Công Việc liên kết sẽ tự được tạo sẵn 1 Công Việc Gốc/Con tương ứng ở tab "🛠️ Thực hiện" (không cần tự tạo tay) — Người Nghiệm Thu để trống, người quản lý hồ sơ nghiệm thu hoặc chỉ định người khác. Chỉ tạo đúng 1 lần, sau đó Công Việc độc lập hoàn toàn với Danh mục đầu tư (sửa/xoá hạng mục sau đó không đụng gì) — vẫn tự thêm/sửa/xoá Công Việc tay như trước cho các trường hợp không map 1-1.' },
      { role: 'Người Phụ Trách/toàn quyền hồ sơ', text: '<b>"🔁 Giao Lại" (11/2026)</b>: ở tab "🛠️ Thực hiện", trên mỗi dòng công việc chưa nghiệm thu xong — bấm "🔁 Giao Lại" để đổi sang 1 nhân viên khác thực hiện (không cần người đó có quyền gì trong hệ thống). Chỉ đổi "Người Thực Hiện" — Người Nghiệm Thu ở tab "✅ Nghiệm thu" GIỮ NGUYÊN, không đổi theo.' },
      { role: 'Người nghiệm thu', text: 'tab "✅ Nghiệm thu" — cùng dữ liệu cây công việc với Thực hiện, chỉ nghiệm thu/bổ sung được công việc đang ở trạng thái "Đang nghiệm thu" (danh sách công việc bên Thực hiện tạo sẽ tự xuất hiện ở đây). <b>Người thực hiện không tự nghiệm thu được việc của mình</b>, kể cả người quản lý hồ sơ. Hồ sơ đã huỷ chỉ xem. Sửa giá trị hợp đồng sau khi nghiệm thu phải ghi lý do; hồ sơ đã đóng thì khoá.' },
      { text: 'Xem tổng hợp tiến độ toàn bộ dự án: tab "📈 Báo cáo" — bấm vào số liệu Tổng CV/Đã Nghiệm Thu/Đang Thực Hiện/Chưa Bắt Đầu để mở nhanh đúng nhóm công việc đó.' },
      { text: 'Tab <b>"📈 Báo cáo"</b> của QLDA chia thành <b>hàng tab con</b>: Quá Hạn / Theo Hồ Sơ / Toàn Bộ Công Việc (có Xuất Excel). Hai ô lọc "(Tổng Quan)" chỉ tác động tab Toàn Bộ Công Việc.' },
      { role: 'Người đặt hàng', text: 'luồng riêng CÓ phê duyệt — vào tab <b>"📦 Đơn Hàng"</b> → chọn "🏬 Đặt Hàng Tại Siêu Thị" hoặc "🏢 Đặt Hàng Tại HO" → tạo đơn → mục "🧾 Duyệt Nhập/Hủy Đơn Hàng" để duyệt nhập/huỷ đơn, không đi qua QLDA.' },
    ],
    footer: { left: [
      { label: '⚠️ QLDA KHÔNG có bước phê duyệt', text: 'khác Đơn Hàng, hồ sơ Mở Mới/Sửa Chữa Siêu Thị (và toàn bộ 3 bước Danh mục đầu tư/Thực hiện/Nghiệm thu bên trong) đi thẳng có hiệu lực ngay lúc Lưu — không có trạng thái Chờ duyệt/Từ chối nào, không cần vào mục ✅ Phê Duyệt.' },
      { label: '👁️ Xem Nhanh (9/2026)', text: 'ở tab Báo Cáo, bấm vào số liệu Tổng CV/Đã Nghiệm Thu/Đang Thực Hiện/Chưa Bắt Đầu của 1 hồ sơ để mở nhanh danh sách đúng nhóm công việc đó (tiến độ/trạng thái/người thực hiện), không cần mở "Xem/Lập Danh Mục Đầu Tư" đầy đủ.' },
      { label: 'Tải Mẫu/Nhập Excel Danh mục đầu tư có cột Người Phụ Trách (10/2026)', text: 'tab "📁 Danh mục đầu tư" → "📥 Tải File Mẫu" ra tệp Excel có sẵn cột "Người Phụ Trách (username, cách nhau dấu phẩy)" — điền username (1 hoặc nhiều, ngăn cách dấu phẩy) rồi "📤 Nhập File" để gộp thẳng vào bảng, không cần tự gán tay từng dòng sau khi nhập. Username không tồn tại hoặc đã nghỉ việc sẽ tự bị bỏ qua (có cảnh báo rõ, không chặn cả dòng); người phụ trách hợp lệ hiện ngay đúng ô "Người Phụ Trách" như gán tay.' },
    ], right: [
      { label: 'Đơn Hàng', text: 'là luồng tách biệt CÓ phê duyệt theo mức giá trị — tạo đơn, duyệt, xử lý rồi hoàn tất, không liên quan gì tới QLDA.' },
      { label: 'Tự đồng bộ ra dsmart16 (từ 9/2026: tự gửi lại khi đổi trạng thái)', text: 'đơn hàng đã có Mã PO tự đẩy dữ liệu sang hệ thống ngoài dsmart16 (job định kỳ hoặc admin bấm "🔄 Đồng Bộ Ngay" ở Cấu Hình API) — trước đây chỉ gửi ĐÚNG 1 LẦN, đơn đổi trạng thái sau đó (VD Chờ duyệt → Đã duyệt → Đã nhận) KHÔNG được đồng bộ lại, dsmart16 giữ mãi bản ghi cũ. Nay hệ thống tự so sánh nội dung với lần gửi thành công gần nhất, phát hiện khác (đổi trạng thái/ngày duyệt/ngày nhận/số tiền...) thì tự gửi lại — y hệt không đổi thì bỏ qua, không gửi thừa.' },
    ] },
  },
  checklist: {
    icon: '✅', title: 'Checklist Đánh Giá Siêu Thị', badge: 'Cập nhật 11/2026',
    desc: 'Bộ tiêu chí đánh giá (hạng mục/câu hỏi/điểm) do quản trị chuẩn bị sẵn thành mẫu — người đánh giá chọn siêu thị rồi chấm theo đúng bộ tiêu chí đang dùng. Mỗi mẫu trải qua 3 trạng thái: Nháp → Đang dùng → Lưu trữ. Từ 11/2026, module chỉ còn 3 tab <b>Thực Hiện / Kết Quả & Phản Hồi / Báo Cáo</b> — việc tạo/sửa/kích hoạt mẫu đã dời hẳn sang <b>Hệ Thống → ⚙️ Cấu Hình Nghiệp Vụ</b> (chỉ Quản Trị Viên, xem mục "Cấu Hình Nghiệp Vụ" ở tab ⚙️ Hệ Thống).',
    flow: { ariaLabel: 'Quy trình Checklist Đánh Giá Siêu Thị', chain: [
      { label: 'Chuẩn bị mẫu', sub: 'Hạng mục, câu hỏi, điểm (Hệ Thống → Cấu Hình Nghiệp Vụ)' },
      { label: 'Kích hoạt', sub: 'Chỉ 1 bản đang dùng mỗi lúc' },
      { label: 'Chấm điểm', sub: 'Chọn siêu thị, trả lời từng mục', kind: 'approved' },
      { label: 'Nộp & tổng hợp', sub: 'Tự tính điểm/xếp loại' },
    ] },
    steps: [
      { role: 'Quản trị', text: 'tạo/sửa mẫu ở <b>Hệ Thống → ⚙️ Cấu Hình Nghiệp Vụ → "✅ Cấu Hình Checklist"</b> (xem chi tiết thao tác ở mục "Cấu Hình Nghiệp Vụ" trong tab ⚙️ Hệ Thống) — "+ Tạo Mẫu Mới" → chọn Loại Mẫu, thêm hạng mục/câu hỏi/điểm → lưu ở trạng thái Nháp, rồi kích hoạt để chuyển thành "Đang dùng" (chỉ 1 mẫu đang dùng mỗi lúc).' },
      { role: 'Người đánh giá', text: 'tab <b>"✅ Thực Hiện"</b> của module Checklist → chọn siêu thị cần đánh giá → trả lời từng mục theo đúng mẫu đang dùng → nộp bài (hệ thống tự tính điểm/xếp loại). Bài chưa nộp có thể bấm "Tiếp Tục" để làm tiếp, không cần làm lại từ đầu. <b>Phải được admin cấp quyền tường minh mới thấy được khối thực hiện tương ứng</b> (xem footer).' },
      { role: 'Siêu thị', text: 'nộp bài kiểm soát thì giám đốc siêu thị, cửa hàng trưởng nhận thông báo ở chuông kèm điểm và số mục cần khắc phục. Hệ thống nhắc trước hạn và khi quá hạn khắc phục, cho tới khi siêu thị gửi phản hồi.' },
      { role: 'Người đánh giá', text: '<b>"💾 Lưu Nháp"</b> để giữ bài đang làm, sửa được bất cứ lúc nào. Làm xong bấm Nộp Bài: hệ thống hỏi xác nhận kết thúc đánh giá, <b>nộp rồi thì không sửa được nữa</b>, kể cả ảnh.' },
      { role: 'Người đánh giá VSATTP (từ v33.20)', text: 'đánh giá xong bấm <b>"✅ Đánh Giá Xong, Để Nháp"</b>. Bài nằm ở "Bài Đang Làm Dở": bấm <b>"🖼️ Bổ Sung Ảnh, Sửa"</b> để thêm nhiều ảnh một lần, <b>🔄 Thay</b> hoặc <b>✕ Xoá</b> từng ảnh, sửa điểm và nội dung. Chắc chắn rồi mới bấm <b>"📋 Xem Lại & Nộp"</b>. Nộp xong thì chỉ xem.' },
      { role: 'Người đánh giá VSATTP (từ v33.36)', text: 'bài để nháp quá 2 ngày thì nhận nhắc ở chuông mỗi 2 ngày cho tới khi nộp hoặc huỷ. Quản trị viên đổi số ngày hoặc tắt ở Hệ Thống → Cấu Hình Checklist → <b>"⏰ Nhắc Bài VSATTP Để Nháp"</b>.' },
      { role: 'Người đánh giá', text: 'mẫu trừ điểm (VSATTP): khung <b>"📊 Điểm hiện tại"</b> tự cập nhật khi nhập điểm trừ, mục bị trừ được tô đỏ kèm "🔻 Đang trừ X điểm" để dễ rà lại. Ảnh minh chứng VSATTP chọn được từ thư viện điện thoại; Checklist Siêu Thị/Cửa Hàng phải chụp trực tiếp lúc làm bài, chỉ chọn được ảnh có sẵn ở màn "📋 Xem Lại Toàn Bộ Trước Khi Nộp".' },
      { text: 'Xem kết quả và phản hồi: tab "📣 Kết Quả & Phản Hồi"; xem tổng hợp nhiều đợt: tab "📊 Báo Cáo" — CHIA 2 tab con: "📋 Checklist Siêu Thị/Cửa Hàng" (bảng phẳng, dùng quyền checklistReportView) và "🥗 Đánh Giá VSATTP" (Dashboard riêng, dùng quyền checklistAtvstpReportView, xem bước dưới).' },
      { text: 'Mỗi báo cáo có thêm <b>hàng tab con</b>: Tổng Quan / Chưa Làm / Xếp Hạng / Bài Đã Nộp, kèm "Xuất Theo Mẫu Gốc" (Checklist Siêu Thị/Cửa Hàng) hoặc "Tỷ Lệ Vi Phạm" (VSATTP). Bộ lọc phía trên áp dụng cho mọi tab con.' },
      { role: 'Người xem báo cáo', text: 'tab con "🥗 Đánh Giá VSATTP" (áp dụng cho MỌI mẫu kiểu "Trừ Điểm Theo Hạng Mục" được admin gắn cờ "Đây là mẫu ATVSTP" lúc tạo, không riêng 1 mẫu tên "VSATTP") — lọc theo khoảng ngày + chọn nhiều/để trống = tất cả Siêu Thị/Cửa Hàng → xem Top 5 điểm TB cao/thấp nhất và tỷ lệ vi phạm theo từng tiêu chí, TÁCH RIÊNG Siêu Thị/Cửa Hàng theo đúng phân loại đã gán ở Hệ Thống → Quản Trị → Quản Lý Danh Mục → Danh Mục Siêu Thị (cột "Loại") — đơn vị CHƯA phân loại sẽ có cảnh báo riêng và KHÔNG tính vào Top 5/tỷ lệ vi phạm. Bấm "📥 Xuất Excel" tải 1 file gộp: sheet "Dashboard" + 1 sheet chi tiết/đơn vị.' },
      { role: 'Quản trị', text: 'muốn đổi mẫu đang dùng: vào lại "✅ Cấu Hình Checklist" (Hệ Thống → Cấu Hình Nghiệp Vụ) → bấm "⏸️ Dừng" trên mẫu hiện tại (chuyển sang Lưu trữ) rồi kích hoạt mẫu khác; muốn sửa nội dung mẫu Đang dùng/Lưu trữ thì bấm "✏️ Sửa" (tự nhân bản thành 1 bản Nháp mới, không sửa trực tiếp để giữ nguyên dữ liệu bài đã nộp).' },
      { role: 'Quản trị', text: '(11/2026 ĐỢT 2, theo phản hồi người dùng khi xem báo cáo thực tế "làm 5 câu đạt 4 câu thì tính đạt ntn?") Với mẫu kiểu câu hỏi (QA) đang để "Chế Độ Chấm Điểm" = "Chỉ Đạt/Chưa đạt" (không tính điểm số theo thang điểm), lúc tạo/sửa mẫu có thêm ô <b>"Ngưỡng % Số Câu Đạt (trên số câu đã trả lời)"</b> — gõ số % vào đây để tính "Đạt" theo TỈ LỆ câu đạt/tổng câu đã trả lời (VD làm 5 câu, đạt 4 câu = 80%, đặt ngưỡng ≤80% thì bài vẫn "Đạt"). <b>Để trống ô này giữ ĐÚNG hành vi cũ</b>: trả lời sai/không đạt bất kỳ 1 câu là cả bài "Không đạt" ngay, không tính tỉ lệ gì cả — mọi mẫu đã tạo từ trước vẫn giữ nguyên cách tính cũ cho tới khi admin chủ động vào sửa mẫu và điền ngưỡng này. Câu được đánh dấu "Luôn trượt nếu chọn" (lỗi nghiêm trọng) vẫn LUÔN làm cả bài "Không đạt" dù tỉ lệ câu đạt có vượt ngưỡng hay không.' },
    ],
    footer: { left: [
      { label: 'Excel VSATTP', text: 'gồm sheet Dashboard có biểu đồ, hai sheet tổng hợp Siêu Thị và Cửa Hàng, rồi chi tiết từng nơi. Muốn tách đúng hai nhóm thì khai cột "Loại" ở Danh Mục Siêu Thị.' },
      { label: 'Không thấy kết quả vừa nộp', text: 'bấm <b>"🔄 Làm Mới"</b> ở đầu tab. Mở ứng dụng trên điện thoại rồi để nền lâu thì dữ liệu trên màn là dữ liệu cũ.' },
      { label: 'Tiếp tục dở dang', text: 'bài chấm chưa nộp có thể bấm "Tiếp Tục" để làm tiếp, không cần làm lại từ đầu.' },
      { label: 'Nhân bản mẫu', text: 'có thể nhân bản 1 mẫu có sẵn để chỉnh sửa nhanh thay vì dựng lại từ đầu — nhân bản được từ cả mẫu Đang dùng lẫn Lưu trữ (thực hiện ở "✅ Cấu Hình Checklist", Hệ Thống → Cấu Hình Nghiệp Vụ).' },
      { label: '4 quyền phẳng (11/2026)', text: '<code>checklistExecute</code> (+<code>checklistExecuteScope</code> cho người KHÔNG có siêu thị gắn sẵn — phải chọn thêm siêu thị/"All" mới thực hiện "Checklist Thường" được) — mặc định thấy báo cáo đúng siêu thị mình; <code>checklistReportView</code> (xem báo cáo Checklist Thường, MỌI siêu thị); <code>checklistAtvstpExecute</code> (thực hiện Kiểm Soát/VSATTP, MỌI siêu thị); <code>checklistAtvstpReportView</code> (xem báo cáo Kiểm Soát/VSATTP, MỌI siêu thị). Không có quyền nào ở trên = KHÔNG thấy nút module này ở sidebar.' },
    ], right: [
      { label: '⏸️ Dừng (Đang dùng → Lưu trữ)', text: 'dừng thủ công 1 mẫu Đang dùng mà không cần kích hoạt bản thay thế ngay. Muốn dùng lại đúng mẫu vừa Dừng thì bấm "🔄 Kích Hoạt Lại" ngay trên mẫu Lưu trữ đó — không cần Nhân Bản/Sửa gì cả, không tạo phiên bản mới.' },
      { label: '✏️ Sửa (Đang dùng/Lưu trữ)', text: 'không sửa trực tiếp được, để giữ nguyên dữ liệu các bài đã nộp trước đó — bấm "Sửa" sẽ tự nhân bản thành 1 bản Nháp mới rồi mở thẳng form sửa, gộp 2 bước cũ thành 1 lần bấm.' },
      { label: '🗑️ Xoá — chỉ Quản Trị Viên', text: 'nút Xoá chỉ Quản Trị Viên (quyền cao nhất) mới thấy được, ở mọi trạng thái — nếu mẫu đã có người nộp bài thì nút này sẽ bị khoá kèm gợi ý dùng "⏸️ Dừng" thay thế, để không làm mất dữ liệu báo cáo cũ.' },
      { label: 'Nhân viên siêu thị xem kết quả (từ v33.28)', text: 'nhân viên siêu thị chỉ cần được vào module là xem được kết quả của siêu thị mình, không sửa, không gửi phản hồi. Gửi phản hồi cần một quyền checklist.' },
      { label: 'Sửa lại phản hồi/giải trình (9/2026)', text: 'siêu thị (checklist Kiểm Soát) gõ nhầm hoặc muốn bổ sung phản hồi đã gửi thì bấm "✏️ Sửa" ngay cạnh phản hồi cũ ở tab "📣 Kết Quả & Phản Hồi" — nội dung mới GHI ĐÈ nội dung cũ, không lưu lịch sử các lần sửa trước.' },
      { label: 'Admin test mẫu (11/2026)', text: 'admin KHÔNG tự động là "Kiểm Soát Viên thật" nữa — nếu chưa được cấp quyền tường minh, admin thấy riêng 1 khối "🧪 Test Checklist" ở tab Thực Hiện để tự chọn bất kỳ siêu thị nào test mẫu vừa tạo (tạo dữ liệu THẬT, nên xoá sau khi test xong).' },
      { label: 'Cột "Đã Trả Lời/Đạt" ở Báo Cáo (11/2026 ĐỢT 2)', text: 'tab "📊 Báo Cáo" (cả bảng xem trên màn và "📥 Xuất Excel") có thêm cột này cho mẫu kiểu câu hỏi (QA) — hiện dạng "X/Y câu, Z đạt" (X = số câu đã trả lời, Y = tổng số câu hiển thị theo mẫu lúc nộp, Z = trong X câu đó có bao nhiêu câu đạt) để biết ngay vì sao 1 bài bị "Không đạt" mà không cần mở lại xem từng câu. Mẫu kiểu "Trừ Điểm Theo Hạng Mục" (VSATTP) và bài nộp từ TRƯỚC đợt cập nhật này hiện "—" (không có dữ liệu để tính).' },
    ] },
  },
  // "Kiểm Soát Hàng Hóa" — nội dung ban đầu (Phase 1 MVP) chuyển thể từ Claude Doc "Kiểm Soát Hàng Hóa —
  // Mô tả nghiệp vụ" đã trình người dùng xác nhận trước khi code. CẬP NHẬT TOÀN DIỆN (11/2026, "Ghi Nhận
  // Theo Lô" + người dùng nhắc "chưa cập nhật hướng dẫn đâu nhé") — entry này đã lỗi thời từ nhiều đợt
  // trước (vẫn ghi "CHƯA có Đối Chiếu/Ngưỡng Tồn/quét mã vạch" dù cả 3 đã code xong từ lâu) nên viết lại
  // TOÀN BỘ cho khớp đúng 5 sub-tab hiện có, không chỉ thêm phần mới của đợt này.
  // Thêm sub-tab thứ 6 "💲 Kiểm Tra Giá" (11/2026, theo yêu cầu người dùng "siêu thị có thể kt nhanh giá
  // của mặt hàng") — xem routes/shelfStock.js POST /price-check + lib/priceCheckApiClient.js (API "Giá
  // bán theo mã hàng" bản 1.1, CÙNG đối tác BRGMART/CÙNG X-API-Key với API Tồn Kho).
  vanHanhShelf: {
    icon: '📋', title: 'Kiểm Soát Hàng Hóa',
    desc: 'Mỗi siêu thị tự ghi nhận số lượng hàng thực tế trên kệ theo từng LÔ (phân biệt theo Hạn Sử Dụng) + theo dõi hạn sử dụng + đối chiếu với tồn kho hệ thống thật (qua API đối tác BRGMART, cần cấu hình Mã Điểm từng siêu thị) + cảnh báo khi tồn thấp dưới ngưỡng tự khai + tra giá bán nhanh theo mã hàng/mã vạch — dùng chung tài khoản đăng nhập hiện có, 7 sub-tab: 🗄️ Quầy Kệ / 📷 Ghi Nhận / ⏰ Hạn Sử Dụng / 🔔 Ngưỡng Tồn / 📊 Đối Chiếu / 📑 Báo Cáo / 💲 Kiểm Tra Giá.',
    flow: { ariaLabel: 'Quy trình Kiểm Soát Hàng Hóa', chain: [
      { label: 'Khai báo quầy kệ', sub: 'Cửa hàng trưởng (1 lần/khi có thay đổi)' },
      { label: 'Ghi nhận trên kệ (theo lô)', sub: 'Scan lại cùng lô -> cập nhật; hạn khác -> lô mới', kind: 'approved' },
      { label: 'Theo dõi hạn SD + Ngưỡng Tồn', sub: 'Cảnh báo khi hết hạn/cận hạn/dưới ngưỡng/lệch tồn hệ thống' },
      { label: 'Báo cáo / Đối chiếu', sub: 'Cửa hàng trưởng/Quản lý vùng xem, xuất Excel' },
    ] },
    steps: [
      { role: 'Cửa hàng trưởng/Tổ trưởng', text: 'vào <b>⚙️ Vận Hành</b> (sidebar) → tab <b>"📋 Kiểm Soát Hàng Hóa"</b> → sub-tab "🗄️ Quầy Kệ" → điền Mã + Tên Quầy Kệ (+ Ngành Hàng tuỳ chọn) → "➕ Thêm Quầy Kệ" (làm 1 lần, hoặc khi siêu thị thay đổi mặt bằng) — có thể "✏️ Sửa" (tên/ngành hàng/ngừng dùng, Mã/Siêu thị bất biến) hoặc nhập/xuất Excel hàng loạt. Chỉ thấy/quản lý được quầy kệ của ĐÚNG siêu thị mình.' },
      { role: 'Nhân viên quầy kệ', text: 'sub-tab "📷 Ghi Nhận" → gõ mã/tên để chọn Quầy Kệ từ danh sách đã khai báo (không gõ tay tên quầy mới) → quét camera ("📷 Quét Mã") hoặc gõ tay Mã Vạch/Mã Hàng (nếu siêu thị đã cấu hình API Tồn Kho, có thể chọn thẳng từ gợi ý "🔎 Chọn Từ Tồn Kho Hệ Thống" để tự điền sẵn) → nhập Tên Sản Phẩm + Số Lượng + Hạn Sử Dụng (nếu có) → "💾 Lưu Ghi Nhận". (11/2026) Ô Mã Vạch cũng chấp nhận gõ tay ĐÚNG 6 SỐ CUỐI (thay vì gõ đủ mã dài) — nếu 6 số đó chỉ khớp đúng 1 mặt hàng trong Tồn Kho Hệ Thống thì tự điền Mã Hàng/Tên Sản Phẩm ngay; nếu khớp nhiều mặt hàng thì chỉ báo số lượng khớp (không tự đoán) và hướng dùng picker "🔎 Chọn Từ Tồn Kho Hệ Thống" để chọn đúng.' },
      { text: '<b>"Ghi Nhận Theo Lô" (11/2026)</b>: scan LẠI đúng cùng Quầy Kệ + Mã Hàng/Mã Vạch + Hạn Sử Dụng của 1 dòng ĐANG theo dõi (Số Lượng &gt; 0) sẽ CẬP NHẬT số lượng dòng đó (ghi đè, không cộng dồn) — ví dụ sáng scan 9, chiều kiểm lại còn 2 thì scan lại nhập 2 sẽ tự sửa về 2, không cần tự xoá/trừ tay. Hạn Sử Dụng KHÁC (hoặc 1 bên có/1 bên không có hạn) luôn tạo ra 1 LÔ MỚI (dòng riêng) — không gộp nhầm 2 lô khác đát với nhau.' },
      { text: '<b>Cảnh báo khi SL vừa nhập CAO HƠN lần trước (11/2026)</b>: nếu scan khớp ĐÚNG 1 lô đang theo dõi mà Số Lượng vừa nhập lại CAO HƠN Số Lượng lần ghi nhận trước đó (thường chỉ giảm dần do bán hàng, tăng là bất thường), hệ thống hỏi lại trước khi lưu — nếu thực ra đây là 1 lô hàng MỚI (hạn sử dụng khác) nhưng gõ/giữ nhầm Hạn Sử Dụng của lô CŨ, bấm "Hủy" để sửa lại Hạn Sử Dụng rồi scan lại, không lưu gì cả; nếu chắc chắn đúng là nhập bổ sung thêm vào cùng lô đó thì bấm "OK" để lưu tiếp. SL giảm hoặc giữ nguyên thì lưu luôn như thường, không hỏi gì.' },
      { text: 'Mỗi dòng ghi nhận ở bảng "Ghi Nhận Gần Đây" hoặc "⏰ Hạn Sử Dụng" đều có cột <b>"Thao Tác"</b>: <b>"✏️ Sửa"</b> (đổi Số Lượng/Hạn Sử Dụng/Ghi Chú tại chỗ), <b>"🗑️ Xóa"</b> (xoá vĩnh viễn, không khôi phục lại được), ô <b>"SL hiện tại" + "💾 Cập Nhật"</b> (phiên bản tắt nhanh 1 ô của "✏️ Sửa" — gõ đúng số lượng vừa đếm lại trên kệ, SET THẲNG về số đó, giống như quét lại đúng lô này với số lượng mới, không phải trừ số đã bán), và <b>"✅ Bán Hết"</b> (đưa thẳng Số Lượng về 0). Số Lượng về 0 = "dừng theo dõi lô này" (vẫn giữ lại để tra lịch sử) — lô mới nhập sau (dù cùng Mã Hàng/Quầy Kệ) LUÔN là 1 dòng MỚI tinh, KHÔNG tự "hồi sinh" dòng đã về 0.' },
      { text: 'sub-tab "⏰ Hạn Sử Dụng" — tự liệt kê mọi lô đã ghi nhận có hạn sử dụng VÀ còn đang theo dõi (Số Lượng &gt; 0), chia 3 nhóm (Đã hết hạn/Cận hạn ≤7 ngày/Còn hạn), sắp theo hạn gần nhất lên đầu. Tick "Hiện cả dòng đã bán hết (ngừng theo dõi)" để xem lại cả các lô đã về 0 (phục vụ tra lịch sử).' },
      { text: 'Cột <b>"Tồn Kho Hệ Thống"</b> (cùng tab Hạn Sử Dụng, cần đã cấu hình API Tồn Kho đối tác): so TỔNG số lượng đang theo dõi của CÙNG 1 mã hàng (cộng dồn mọi lô/hạn sử dụng khác nhau — không so riêng từng dòng lẻ, vì 1 lô luôn nhỏ hơn tổng nên so riêng sẽ gần như luôn "an toàn" giả) với tồn kho thật từ hệ thống đối tác — tô 🔴 đỏ khi tồn hệ thống thấp hơn tổng theo dõi &gt;10% (lệch nặng, có thể quên ghi nhận bớt hàng đã bán), 🟡 vàng khi lệch trong khoảng 10%, không tô khi an toàn. "—" nghĩa là mã hàng đó chưa khớp được với dữ liệu tồn kho hệ thống (chưa cấu hình API/API không có mã này).' },
      { role: 'Cửa hàng trưởng/Tổ trưởng', text: 'sub-tab "🔔 Ngưỡng Tồn" → khai báo mức tồn tối thiểu cho 1 Mã Hàng/Mã Vạch/Ngành Hàng (hoặc cả 3 cùng lúc để kiểm nhiều điều kiện độc lập) → hệ thống TỰ gửi email cảnh báo (kèm báo cáo Excel tô màu) theo lịch cấu hình khi "Tồn Hôm Nay" (tổng Ghi Nhận hôm nay, KHÔNG phải tồn kho hệ thống — tách bạch hoàn toàn với cột "Tồn Kho Hệ Thống" ở tab Hạn Sử Dụng) rơi dưới ngưỡng hoặc còn &lt;10% nữa là chạm ngưỡng. Người nhận mặc định: Cửa hàng trưởng/Tổ trưởng siêu thị đó + Quản lý vùng phụ trách + người được cấp xem toàn hệ thống — có thể "➕ Thêm người nhận khác" (chỉ chọn được nhân viên cùng siêu thị).' },
      { role: 'Mọi người có quyền vào tab', text: 'sub-tab "📊 Đối Chiếu" (chỉ xem) — liệt kê từng mã hàng: Tồn Kho Hệ Thống / Trên Kệ Hôm Nay / Kết Quả, giúp đối chiếu nhanh toàn bộ danh mục cùng lúc (khác cột "Tồn Kho Hệ Thống" ở tab Hạn Sử Dụng — tab đó CHỈ hiện với lô có khai Hạn Sử Dụng, còn Đối Chiếu liệt kê MỌI mã hàng đã ghi nhận hôm nay).' },
      { role: 'Mọi người có quyền vào tab', text: 'sub-tab <b>"📑 Báo Cáo"</b> (chỉ xem): số lượng đã đếm, Bán Hôm Nay, Bán 7 Ngày, Bán 30 Ngày, Bán Từ Lúc Đếm và <b>Còn Lại (ước tính)</b> của từng dòng. Bán 7 và 30 ngày chỉ để xem hàng bán nhanh hay chậm. Tick "Chỉ hiện mã có bán" để ẩn mã chưa bán. Cách trừ xem mục "Còn Lại tính thế nào" bên dưới.' },
      { role: 'Nhân viên quầy kệ', text: 'ở "📑 Báo Cáo", lọc trạng thái <b>"⚠️ Cần đếm lại"</b> → đếm lại trên kệ → sang "📷 Ghi Nhận" hoặc "⏰ Hạn Sử Dụng", nhập số mới ở đúng dòng đó, bấm "💾 Cập Nhật" (hoặc quét lại). Kệ đã hết thật thì bấm "✅ Bán Hết".' },
      { role: 'Nhân viên quầy kệ', text: 'sub-tab "💲 Kiểm Tra Giá" (11/2026, CÙNG quyền với "📷 Ghi Nhận") — gõ tay hoặc bấm "📷 Quét Mã" quét Mã Hàng/Mã Vạch cần kiểm giá → "💲 Kiểm Tra Giá" → có mạng thì hệ thống <b>luôn hỏi giá trực tiếp</b> đối tác cho đúng siêu thị mình; mất mạng, máy chủ lỗi hoặc quá 8 giây thì dùng giá lưu trên máy, có nhãn "📦 Giá lưu trên máy, lấy ngày …" → hiện Tên Hàng + Giá Áp Dụng (<b>giá khuyến mại trước, không có khuyến mại mới lấy giá thường</b>; có khuyến mại thì kèm giá thường gạch ngang, không có thì ghi "Giá thường (BRGMART không báo khuyến mại)" — nếu trên kệ đang có bảng khuyến mại thì báo quản trị kiểm tra), kèm đơn vị tính cạnh giá, ví dụ "21.500 VNĐ / Hộp" (hàng cân là giá 1 kg; mã chưa khai đơn vị thì chỉ hiện giá) → bấm "🔄 Quét Lại" để MỞ THẲNG CAMERA kiểm tiếp mã khác ngay (11/2026 ĐỢT 2, theo yêu cầu người dùng — không còn bắt quay về gõ tay), hoặc "✖️ Hủy" để quay về màn hình mặc định ban đầu (form trống) và dừng hẳn. (11/2026 ĐỢT 3) Ô nhập cũng chấp nhận gõ tay ĐÚNG 6 SỐ CUỐI của Mã Hàng hoặc Mã Vạch (nhanh hơn gõ đủ mã dài) — khớp đúng 1 mặt hàng thì tra giá NGAY; khớp nhiều mặt hàng (6 số cuối trùng nhau) thì hiện danh sách tên các mặt hàng khớp để tự chọn đúng 1 mặt hàng rồi mới tra giá, KHÔNG tự ý đoán để tránh hiện sai giá.' },
      { text: '<b>Đồng bộ ngầm bảng giá offline (12/2026)</b>: ngay khi vào tab "📋 Kiểm Soát Hàng Hóa" (bất kỳ sub-tab nào, không riêng Kiểm Tra Giá), hệ thống TỰ kéo bảng giá siêu thị mình về máy (IndexedDB trình duyệt) — HOÀN TOÀN ÂM THẦM, KHÔNG hỏi xác nhận gì cả. Vì đối tác KHÔNG có API tải nguyên bảng giá (chỉ tra được từng mã/lần), server tự "dựng" bảng giá bằng cách lặp qua từng mã hàng đã biết của siêu thị đó — việc này CHỈ chạy khi có người thật vào tab (siêu thị không ai dùng hôm đó không tốn lượt gọi đối tác), làm mới đầy đủ 1 LẦN/NGÀY và không bắt người dùng chờ. Bảng giá này chỉ dùng khi không hỏi được giá trực tiếp. Mỗi lần tra trực tiếp thành công cũng cập nhật luôn mã đó trên máy. Siêu thị lớn mất hơn 1 giờ/lượt nên hệ thống lưu dần và tự chạy tiếp nếu máy chủ khởi động lại; lượt nào lỗi thì giữ giá cũ, ghi Nhật Ký Lỗi và 1 giờ sau thử lại. Dòng "Giá đổi lần cuối" là lần gần nhất giá của đúng mã đó thay đổi, nên mốc cũ không có nghĩa là giá sai.' },
      { role: 'Quản lý vùng/Ban điều hành', text: 'vào <b>📊 Báo Cáo → ⚙️ Vận Hành → 📋 Kiểm Soát Hàng Hóa</b> — có quyền "Xem Báo Cáo Kiểm Soát Hàng Hóa (Tất Cả Siêu Thị)" thì chọn được bộ lọc mọi siêu thị; không có quyền này thì tự lọc đúng 1 siêu thị của mình. Xuất Excel bằng nút có sẵn trong màn Báo Cáo.' },
      { role: 'Người được cấp quyền đặc biệt "🔑 Được Chọn Siêu Thị Bất Kỳ"', text: '(11/2026) vào tab "📋 Kiểm Soát Hàng Hóa" sẽ thấy ngay khối cam "📍 Chọn Siêu Thị Để Thao Tác" NGAY TRÊN cùng (thay cho dòng "📍 Siêu Thị: ..." cố định của người thường) → chọn 1 siêu thị bất kỳ trong danh mục → hệ thống hiện xác nhận xanh "Đang thao tác tại Siêu Thị: ..." → MỌI sub-tab bên dưới (Ghi Nhận/Quầy Kệ/Hạn Sử Dụng/Ngưỡng Tồn/Đối Chiếu/Báo Cáo/Kiểm Tra Giá) tự áp dụng ngay cho siêu thị vừa chọn, không cần đăng xuất/đổi tài khoản. Đổi lại siêu thị khác bất cứ lúc nào ở đúng ô đó. Vẫn cần có quyền hành động tương ứng (VD "Ghi Nhận Trên Kệ") mới thao tác được — quyền này chỉ đổi "siêu thị áp dụng", không tự cấp thêm năng lực ghi/sửa.' },
    ],
    footer: { left: [
      { label: 'Còn Lại tính thế nào', text: 'Còn Lại = số lượng đã đếm trừ số bán <b>từ lúc đếm dòng đó</b> đến nay, cộng dồn mỗi ngày. Hàng bán trước lúc đếm không trừ, vì số vừa đếm đã không gồm phần đó. Ví dụ đếm còn 15, mai bán 2 thì còn 13. Đếm lại và bấm Cập Nhật thì tính lại từ số mới.' },
      { label: 'Một mã có nhiều dòng', text: 'số bán trừ hết dòng này mới sang dòng khác: dòng đếm hoặc ghi nhận hôm nay trước, rồi dòng hết hạn sớm nhất. Cộng các dòng ra đúng tổng bán của mã. Bán nhiều hơn số đã ghi nhận thì phần vượt nằm ở dòng cuối còn hàng, đó là dấu hiệu cần đếm lại.' },
      { label: 'Cần đếm lại và Đã bán hết', text: '<b>Cần đếm lại</b>: ước tính đã hết mà tồn kho hệ thống còn hoặc không biết, hoặc đếm đã quá 30 ngày. Hệ thống chỉ tự đánh dấu <b>Đã bán hết</b> khi số bán đã hết số đếm <b>và</b> tồn kho hệ thống của mã đó cũng hết. Dòng vừa đếm trong ngày chờ thêm một lượt số bán (khoảng 30 phút) rồi mới xét.' },
      { label: 'Số bán lấy từ đâu', text: 'BRGMART trả tổng bán theo mã, 30 phút một lần, gồm cả bán buôn và không có giờ từng giao dịch. Vì vậy Còn Lại là số ước tính, đếm lại mới là số thật. Hàng lấy thêm ra kệ mà không ghi nhận thì hệ thống không biết.' },
      { label: 'Số bán: "0" khác "—"', text: '<b>0</b> là hôm nay chưa bán; <b>"—"</b> là chưa có dữ liệu bán của siêu thị đó. Dòng trạng thái dưới thanh tab cho biết số bán cập nhật lúc nào, hoặc vì sao chưa có (BRGMART chưa có số, chưa khai Mã Điểm...).' },
      { label: 'Tồn Hôm Nay (Ngưỡng Tồn) KHÁC Tồn Kho Hệ Thống (Hạn Sử Dụng/Đối Chiếu)', text: '"🔔 Ngưỡng Tồn" tự tính trên dữ liệu Ghi Nhận TRONG NGÀY (không liên quan tồn kho hệ thống thật, không cần cấu hình API đối tác) — còn cột "Tồn Kho Hệ Thống" ở "⏰ Hạn Sử Dụng" và cả tab "📊 Đối Chiếu" đọc tồn kho THẬT từ API đối tác (BRGMART, cần siêu thị đã cấu hình Mã Điểm). 2 cơ chế HOÀN TOÀN TÁCH BẠCH theo đúng yêu cầu người dùng, không chia sẻ logic/dữ liệu với nhau.' },
      { label: 'Quyền Sửa/Xóa (shelfLocationManage) KHÁC quyền ghi nhận/scan (shelfRecordCreate)', text: 'Sửa/Xóa/Bán Hết/Cập Nhật ở "📷 Ghi Nhận" và "⏰ Hạn Sử Dụng" cần quyền quản lý Quầy Kệ/Ngưỡng Tồn (shelfLocationManage, thường chỉ Cửa hàng trưởng/Tổ trưởng) — KHÁC quyền ghi nhận/scan mới (shelfRecordCreate, nhân viên quét kệ bình thường ai cũng có) để tránh 1 nhân viên bất kỳ sửa/xoá vĩnh viễn ghi nhận của người khác trong cùng siêu thị.' },
      { label: '"🔑 Được Chọn Siêu Thị Bất Kỳ" (shelfAnyStoreAccess, 11/2026) — quyền đặc biệt, gán ở Phân Quyền Khối 22. Vận Hành', text: 'KHÁC hẳn quyền "Xem Báo Cáo Kiểm Soát Hàng Hóa (Tất Cả Siêu Thị)" (shelfReportView — chỉ XEM báo cáo nhiều siêu thị): quyền này cho THAO TÁC (ghi/sửa) trực tiếp tại siêu thị đang chọn, hiện ô chọn ngay trên tab chính (không phải chỉ trong Báo Cáo). Người có quyền này cũng tự động XEM được dữ liệu MỌI siêu thị (phục vụ việc chọn qua/xem lại). Nên chỉ gán cho rất ít người thật sự cần kiểm tra/xử lý hộ nhiều siêu thị (VD Ban điều hành đi kiểm tra đột xuất) — không phải quyền phổ biến cho nhân viên siêu thị thường.' },
      { label: 'Xoá ghi nhận là XOÁ VĨNH VIỄN', text: '"🗑️ Xóa" ở Ghi Nhận không đi qua Thùng Rác (khác đa số dữ liệu khác trong hệ thống) — không khôi phục lại được, chỉ dùng khi chắc chắn đó là dòng ghi nhận sai/thừa.' },
      { label: '"💲 Kiểm Tra Giá" (từ 12/2026) ĐÃ CÓ cache offline, nhưng vẫn KHÁC "⏰ Hạn Sử Dụng"/"📊 Đối Chiếu"', text: '"Kiểm Tra Giá" hỏi thẳng đối tác mỗi lần tra, và lưu thêm bảng giá NGAY TRÊN TRÌNH DUYỆT từng máy (IndexedDB) để dùng khi mất mạng; còn "Hạn Sử Dụng"/"Đối Chiếu" đọc SNAPSHOT TỒN KHO lưu trên server (dbo.SystemInventorySnapshots) dùng chung cho mọi máy. "Kiểm Tra Giá" KHÔNG LƯU LỊCH SỬ các lượt tra (không AppData/DB ghi lại "ai tra mã gì lúc nào") — cache chỉ giữ giá trị MỚI NHẤT của từng mã để dùng lúc mất mạng, không phải nhật ký.' },
    ], right: [
      { label: 'Offline', text: 'Ghi nhận hỗ trợ offline-first — mất mạng vẫn "💾 Lưu Ghi Nhận" được (lưu tạm trên máy, hiện badge "🔌 Chưa đồng bộ"), tự động gửi lên server ngay khi có mạng lại mà không cần làm gì thêm. Chỉ áp dụng cho Ghi Nhận mới — Sửa/Xóa/Bán Hết/Cập Nhật CẦN có mạng (thao tác trên dòng đã tồn tại trên server).' },
      { label: 'Quét mã vạch bằng camera', text: 'nút "📷 Quét Mã" ở form Ghi Nhận mở camera điện thoại/máy tính quét trực tiếp vào ô Mã Vạch — vẫn gõ tay được song song nếu mã mờ/máy không hỗ trợ camera. Dùng chung đúng 1 camera này cho cả "💲 Kiểm Tra Giá". Trên iPhone (không có bộ quét mã vạch sẵn trong trình duyệt như Android/Chrome), hệ thống tự chuyển sang thư viện quét riêng — đã tối ưu lại nhiều lần (11/2026, theo phản hồi người dùng quét không bắt được mã dù mã rõ trong khung hình): giới hạn định dạng cần đọc + ưu tiên đọc đúng, co nhỏ khung hình trước khi giải mã, hạ độ phân giải camera, rung nhẹ khi bắt được mã, thêm đọc được mã vạch Code 39/ITF, đổi hẳn sang gọi thẳng lớp giải mã cấp thấp của thư viện quét (đúng cơ chế đã xác nhận quét được thật trên iPhone ở 1 ứng dụng nội bộ khác của người dùng — "BRG Scan & Checkout"), và báo lỗi camera rõ ràng hơn (phân biệt "bị chặn quyền — vào Cài Đặt bật lại" với "không tìm thấy camera") + tự tắt camera khi chuyển sang app khác/khoá màn hình, tránh chạy ngầm tốn pin. Máy có hỗ trợ đèn flash qua trình duyệt (hiếm gặp trên Safari iPhone, có ở 1 số máy Android) sẽ tự hiện thêm nút 🔦 ngay trên khung quét.' },
    ] },
  },
  // Kiểm Kê (📋, Phase 1 MVP, 11/2026) — module kiểm kê thực tế theo kỳ, khác hẳn "Kiểm Soát Hàng Hóa"
  // (vanHanhShelf, ghi nhận liên tục theo lô) — Kiểm Kê có vòng đời KỲ (Nháp/Đang hoạt động/Đã chốt) +
  // 2 loại ĐỘC LẬP (Gom Mã chuẩn hoá danh mục / Thống Kê đếm thực tế). Đợt này CHỈ Tab 1 "📅 Kỳ Kiểm Kê"
  // có giao diện thật (tạo/kích hoạt/đóng/mở lại kỳ) — 7 tab còn lại (Gom Mã/Kiểm Đếm/Kiểm Soát/Cấu Hình
  // Quầy Kệ/Xác Nhận/Báo Cáo/Cấu Hình Người Dùng) hiện "🚧 Đang phát triển", CHƯA có thao tác thật — ghi
  // rõ ngay trong `desc` để không gây hiểu lầm đã làm xong cả 8 tab.
  kiemKe: {
    icon: '📋', title: 'Kiểm Kê', badge: 'Đủ 8/8 tab đã hoạt động',
    desc: 'Kiểm kê thực tế theo KỲ (khác "Kiểm Soát Hàng Hóa" — ghi nhận liên tục theo lô, không có khái niệm kỳ). Mỗi siêu thị quản lý 2 loại kỳ ĐỘC LẬP: "Gom Mã" (chuẩn hoá/gắn mã hàng cho hàng chưa có mã trước khi kiểm) và "Thống Kê" (đếm số lượng thực tế trên quầy kệ). (12/2026) Đã có thêm Tab 8 "🔑 Cấu Hình Người Dùng" (allowlist tuyệt đối theo user × siêu thị × quầy kệ × hành động) và Tab 2/3/4 "📷 Gom Mã"/"🔢 Kiểm Đếm"/"🛡️ Kiểm Soát" (quét mã, cộng dồn số lượng, MRU). (11/2026, cùng đợt) Thêm Tab 5 "🗄️ Cấu Hình Quầy Kệ" (xem danh sách quầy kệ đang áp dụng, dẫn sang Quản Lý Quầy Kệ) và Tab 6 "✅ Xác Nhận" (xác nhận từng quầy kệ đã Kiểm Đếm xong + Xác Nhận Toàn Bộ Đợt để đóng kỳ Thống Kê). (11/2026, cùng đợt) Hoàn tất Tab 7 "📊 Báo Cáo": chọn 1 Kỳ → bảng chi tiết theo mã hàng + biểu đồ, Xuất Excel — Admin xem thêm được biểu đồ so sánh giữa các siêu thị, người không-Admin chỉ xem đúng siêu thị mình (Phase 1 chưa có khái niệm xem chéo nhiều siêu thị cho người không-Admin). (11/2026, SỬA theo đúng phản hồi người dùng) Kỳ Thống Kê CHỈ so sánh Tồn Kho Hệ Thống/Kiểm Đếm/Kiểm Soát của CHÍNH nó — KHÔNG còn tự trộn Gom Mã của 1 Kỳ Gom Mã khác vào (2 Kỳ độc lập, đúng tài liệu đề xuất). Muốn so Gom Mã với Thống Kê (hay so 2 Kỳ bất kỳ khác) dùng riêng bộ chọn "📊 So Sánh Với Kỳ Khác" (tuỳ chọn, người dùng tự chọn Kỳ thứ 2). Module nay đã đủ 8/8 tab. ⚠️ PHẢI gán quyền ở Tab 8 trước thì mới thấy quầy kệ để chọn ở Tab 2/3/4 — không có dòng allowlist thì quầy kệ không hiện ra để chọn, kể cả Admin. (12/2026) Tab 2/3/4/6 giờ hoạt động được CẢ KHI MẤT MẠNG (quét trong kho/kệ hầm thường yếu sóng) — xem mục riêng "Hoạt động offline" ở bước dưới.',
    flow: { ariaLabel: 'Quy trình Kỳ Kiểm Kê (Tab 1, Phase 1)', chain: [
      { label: 'Tạo Kỳ (Nháp)', sub: 'Chọn loại Gom Mã/Thống Kê + đặt tên, chưa có hiệu lực' },
      { label: 'Kích Hoạt', sub: 'Chuyển "Đang hoạt động" — chỉ 1 kỳ/loại/siêu thị cùng lúc', kind: 'approved' },
      { label: 'Đóng Kỳ', sub: 'Chuyển "Đã chốt"' },
      { label: 'Mở Lại (chỉ Admin)', sub: 'Quay về "Đang hoạt động" nếu cần sửa tiếp' },
    ] },
    steps: [
      { role: 'Quản Lý Kiểm Kê (quyền "📅 Tab 1: Quản Lý Kỳ Kiểm Kê")', text: 'vào <b>📋 Kiểm Kê</b> (sidebar) → sub-tab "📅 Kỳ Kiểm Kê" (mặc định) → bấm <b>"+ Tạo Kỳ Mới"</b> → chọn Loại Kỳ (Gom Mã/Thống Kê) + đặt Tên Kỳ (+ tuỳ chọn khoảng thời gian dự kiến) → Lưu — kỳ mới luôn bắt đầu ở trạng thái "Nháp" (chưa có hiệu lực, chưa chặn tạo kỳ khác cùng loại).' },
      { role: 'Quản Lý Kiểm Kê', text: 'bấm <b>"Kích Hoạt"</b> trên 1 kỳ đang Nháp để chuyển "Đang hoạt động" — hệ thống TỰ CHẶN nếu siêu thị đó đã có 1 kỳ KHÁC CÙNG LOẠI (Gom Mã hoặc Thống Kê) đang hoạt động (báo rõ tên kỳ đang chạy, không kích hoạt đè); 2 loại Gom Mã/Thống Kê hoàn toàn độc lập — vẫn kích hoạt được 1 kỳ Thống Kê dù đang có 1 kỳ Gom Mã khác chạy song song.' },
      { role: 'Quản Lý Kiểm Kê', text: 'xong việc (hết hạn, đã thống kê/gom mã xong) → bấm <b>"Đóng Kỳ"</b> trên kỳ đang "Đang hoạt động" để chuyển "Đã chốt". Chỉ Quản Lý Kiểm Kê (không cần Admin) đóng được kỳ — nhưng KHÔNG tự mở lại được. Lúc chốt, hệ thống lưu tồn kho và giá bán khi đó, nên báo cáo của kỳ đã chốt không đổi theo hàng bán các ngày sau.' },
      { role: 'Admin', text: 'kỳ đã "Đã chốt" lỡ cần sửa tiếp (đóng nhầm/cần gom mã bổ sung) → CHỈ Admin mới thấy nút <b>"Mở Lại"</b> → bấm để quay về "Đang hoạt động" (vẫn phải qua đúng chặn "1 kỳ/loại/siêu thị" như Kích Hoạt — không mở lại được nếu đã có 1 kỳ khác cùng loại đang chạy). Quản Lý Kiểm Kê (không phải Admin) KHÔNG thấy nút này, kể cả gọi thẳng API cũng bị chặn ở server.' },
      { role: 'Mọi người có bất kỳ quyền Kiểm Kê nào (kể cả chỉ "Gom Mã"/"Kiểm Đếm")', text: 'vẫn vào được sub-tab "📅 Kỳ Kiểm Kê" để XEM danh sách kỳ + lọc theo Loại Kỳ — chỉ KHÔNG thấy nút "+ Tạo Kỳ Mới"/"Kích Hoạt"/"Đóng Kỳ" nếu không có quyền "📅 Tab 1: Quản Lý Kỳ Kiểm Kê".' },
      { role: 'Admin/người có quyền "🔑 Tab 8: Cấu Hình Người Dùng" (12/2026)', text: 'sang sub-tab "🔑 Cấu Hình Người Dùng" → ở khung "+ Gán Quyền Thao Tác Theo Quầy Kệ": gõ tên/username để chọn người dùng → chọn Siêu Thị → tick 1 hoặc nhiều Quầy Kệ → tick hành động (📷 Gom Mã/🔢 Kiểm Đếm/🛡️ Kiểm Soát) → bấm <b>"Lưu Quyền"</b>. Allowlist TUYỆT ĐỐI — không gán thì người đó KHÔNG thấy quầy kệ đó ở Tab 2/3, kể cả Admin. Xem/xoá ở "Danh Sách Đã Gán" bên dưới.' },
      { role: 'Người có quyền "📷 Tab 2: Gom Mã" (12/2026)', text: 'sang sub-tab "📷 Gom Mã" → chọn Quầy Kệ ở dropdown (chỉ hiện quầy kệ đã được gán ở Tab 8) → hệ thống tự báo kỳ "Gom Mã" đang hoạt động của siêu thị đó (chưa có thì báo rõ, không quét được) → quét camera hoặc gõ mã vào ô quét → SL tự cộng dồn nếu trùng mã, mã vừa quét nhảy lên đầu danh sách. Dùng ô tìm kiếm phía trên danh sách để sửa tay/xoá 1 dòng.' },
      { role: 'Người có quyền "🔢 Tab 3: Kiểm Đếm" (12/2026)', text: 'TƯƠNG TỰ Tab 2, nhưng cần kỳ "Thống Kê" (không phải "Gom Mã") đang hoạt động — đây là số liệu CHÍNH THỨC lên Báo Cáo cuối (trừ khi Tab 4 Kiểm Soát ghi đè).' },
      { role: 'Người có quyền "🛡️ Tab 4: Kiểm Soát" (12/2026)', text: 'TƯƠNG TỰ Tab 3 (cùng cần kỳ "Thống Kê" đang hoạt động), nhưng danh sách hiện thêm cột "SL Kiểm Đếm" THAM KHẢO (không sửa được ở đây) để so sánh ngay trước khi quyết định soát lại mã nào — quét/nhập lại số ở Tab 4 lưu vào field RIÊNG (slKiemSoat), mã nào ĐÃ soát (kể cả soát ra đúng 0) sẽ ƯU TIÊN thay thế số Kiểm Đếm khi lên Báo Cáo; mã CHƯA soát vẫn giữ nguyên số Kiểm Đếm.' },
      { role: 'Mọi người có quyền "🔢 Tab 3: Kiểm Đếm" HOẶC "✅ Tab 6: Xác Nhận Toàn Bộ Đợt" (11/2026)', text: 'sang sub-tab "✅ Xác Nhận" → khung "✅ Xác Nhận Kiểm Đếm Từng Quầy Kệ": hệ thống tự chọn kỳ "Thống Kê" đang hoạt động, liệt kê đúng các quầy kệ ĐÃ có số Kiểm Đếm (> 0) → bấm <b>"Xác Nhận"</b> trên 1 quầy kệ khi đã chắc số liệu đúng (CHỈ cần quyền Kiểm Đếm đúng quầy đó, KHÔNG cần quyền riêng) — quầy đã Xác Nhận bị CHẶN Kiểm Đếm tiếp (phải bấm "Gỡ Xác Nhận" trước nếu cần sửa lại), KHÔNG chặn Kiểm Soát (Tab 4) trên cùng quầy (2 cờ khoá độc lập).' },
      { role: 'Mọi người có quyền "🛡️ Tab 4: Kiểm Soát" (12/2026, theo phản hồi người dùng: "không kiểm soát mà không xác nhận... có thể làm sai lệch số liệu nếu người ta cứ kiểm soát suốt")', text: 'CÙNG màn "✅ Xác Nhận", khung RIÊNG "🛡️ Xác Nhận Kiểm Soát Từng Quầy Kệ" ngay dưới: liệt kê đúng các quầy kệ ĐÃ có số Kiểm Soát (> 0) → bấm <b>"Xác Nhận"</b> khi đã chắc số liệu Kiểm Soát đúng (CHỈ cần quyền Kiểm Soát đúng quầy đó) — quầy đã Xác Nhận Kiểm Soát bị CHẶN Kiểm Soát tiếp NGAY (phải "Gỡ Xác Nhận" ở khung này nếu cần soát lại), không cần đợi đóng cả Kỳ mới khoá được như trước. Quầy kệ chưa từng ai Kiểm Soát thì KHÔNG hiện ở khung này (không bắt buộc xác nhận).' },
      { role: 'Người có quyền "✅ Tab 6: Xác Nhận Toàn Bộ Đợt" (riêng, khác quyền Kiểm Đếm/Kiểm Soát) (12/2026, SỬA)', text: 'nút <b>"Xác Nhận Toàn Bộ Đợt"</b> giờ chỉ mở khoá khi ĐỦ CẢ 2 điều kiện: TẤT CẢ quầy kệ đã Kiểm Đếm đều đã Xác Nhận Kiểm Đếm, VÀ TẤT CẢ quầy kệ đã Kiểm Soát đều đã Xác Nhận Kiểm Soát (trước đây CHỈ đòi Kiểm Đếm, Kiểm Soát có thể còn dang dở mà vẫn đóng Kỳ được — nay đã chặt hơn) → bấm để đóng kỳ Thống Kê (chuyển "Đã chốt", tương đương "Đóng Kỳ" ở Tab 1) — còn thiếu điều kiện nào thì bị chặn kèm danh sách rõ tên quầy kệ còn thiếu, phân biệt rõ thiếu Kiểm Đếm hay thiếu Kiểm Soát.' },
      { role: 'Người có quyền "📷 Tab 2: Gom Mã" (MỚI, 12/2026)', text: 'CÙNG màn "✅ Xác Nhận", chọn riêng "📅 Kỳ Gom Mã" ở bộ chọn RIÊNG (khác "📅 Kỳ Kiểm Kê" dùng cho 2 khung Kiểm Đếm/Kiểm Soát ở trên) → khung "🔖 Xác Nhận Gom Mã Từng Quầy Kệ" liệt kê đúng quầy kệ ĐÃ có hoạt động Gom Mã trong kỳ đó → bấm <b>"Xác Nhận"</b> khi chắc đã gán mã đúng — quầy đã Xác Nhận Gom Mã bị CHẶN Gom Mã tiếp NGAY (phải "Gỡ Xác Nhận" nếu cần gán lại). Khung này KHÔNG liên quan điều kiện đóng Kỳ Thống Kê ở trên — Kỳ Gom Mã đóng riêng, thủ công, ở Tab 1.' },
      { role: 'Mọi người thao tác Tab 6 (MỚI, 12/2026 — chọn nhiều quầy kệ cùng lúc)', text: 'cả 3 khung Kiểm Đếm/Kiểm Soát/Gom Mã đều có thêm checkbox đầu mỗi dòng + <b>"Chọn tất cả"</b> + 2 nút <b>"✅ Xác Nhận Đã Chọn"</b>/<b>"↩️ Gỡ Xác Nhận Đã Chọn"</b> — tick nhiều quầy kệ rồi bấm 1 lần thay vì xác nhận từng dòng. "Chọn tất cả" chỉ chọn đúng các dòng đang hiển thị (nếu đang lọc thì chỉ chọn trong phạm vi đã lọc, xem bước lọc ngay dưới) — các nút Xác Nhận/Gỡ Xác Nhận riêng từng dòng vẫn dùng song song được.' },
      { role: 'Mọi người thao tác Tab 2/3/4/5/6 (MỚI, 12/2026 — bộ lọc tìm kiếm)', text: 'ô "🔎 Tìm theo mã/tên để sửa/xoá..." ở Tab 2/3/4 giờ tự gợi ý mã đã quét (gõ vài ký tự là hiện để bấm chọn). Tab 5 "🗄️ Cấu Hình Quầy Kệ" và cả 3 khung ở Tab 6 đều có nút <b>"🔍 Hiện Bộ Lọc"</b> (mặc định thu gọn) — bấm để lọc theo Quầy Kệ (Tab 5/6) + Trạng Thái (Tab 5: Đang hoạt động/Ngừng hoạt động) hoặc Xác Nhận (Tab 6: Đã xác nhận/Chưa xác nhận), hữu ích khi siêu thị có nhiều quầy kệ.' },
      { role: 'Người có quyền RIÊNG "🔒 Khoá/Mở Khoá Quầy Kệ" (MỚI, 12/2026, theo yêu cầu người dùng — khác HẲN quyền Xác Nhận)', text: 'sang sub-tab "🗄️ Cấu Hình Quầy Kệ" → mỗi dòng quầy kệ có checkbox đầu dòng + cột "Khoá Kiểm Kê" (🔓 Đang mở/🔒 Đã khoá, kèm tên người khoá) → tick "Chọn tất cả" hoặc tick riêng từng quầy kệ → bấm <b>"🔒 Khoá Đã Chọn"</b> để khoá hàng loạt, hoặc <b>"🔓 Mở Khoá Đã Chọn"</b> để mở lại. Quầy kệ ĐANG KHOÁ bị chặn CẢ 3 hành động Gom Mã/Kiểm Đếm/Kiểm Soát (báo rõ "ĐANG BỊ KHOÁ" ngay lúc chọn quầy kệ ở Tab 2/3/4, không đợi quét thử mới biết) — kể cả người đã có allowlist Tab 8 đầy đủ cũng không thao tác được tới khi được Mở Khoá lại. Quyền này HOÀN TOÀN TÁCH BIỆT khỏi Xác Nhận (Tab 6): Xác Nhận thì AI quét được quầy đó cũng tự xác nhận/gỡ được; Khoá/Mở Khoá thì CHỈ người có đúng quyền này (hoặc Admin) mới bấm được — đúng vai "IT kiểm soát quầy kệ nào đang được phép làm việc tại 1 thời điểm", dùng khi nghiệp vụ cần: nhân viên báo xong 1 quầy kệ → IT khoá lại để không ai sửa thêm → nhân viên muốn làm quầy kệ mới → IT mở khoá đúng quầy đó, đảm bảo luôn làm đúng quầy được chỉ định.' },
      { role: 'Người có quyền "📊 Tab 7: Xem Báo Cáo" (11/2026)', text: 'sang sub-tab "📊 Báo Cáo" → chọn 1 Kỳ ở bộ chọn "📅 Kỳ" đầu màn (liệt kê mọi Kỳ Gom Mã/Thống Kê, kể cả đã chốt) → hệ thống hiện 4 thẻ tổng hợp + biểu đồ cột so sánh theo mã hàng (Top 12 lệch nhiều nhất, xem đủ ở bảng dưới) + biểu đồ tiến độ (donut) + bảng Chi Tiết đầy đủ mọi mã hàng (có ô tìm kiếm + phân trang) → bấm <b>"📊 Xuất Excel"</b> để tải về. Chọn 1 Kỳ Thống Kê thì CHỈ so sánh đúng Tồn Kho Hệ Thống/Kiểm Đếm/Kiểm Soát của CHÍNH kỳ đó (2 cột tách riêng + cột SL Cuối Cùng theo quy tắc ghi đè) — KHÔNG trộn số liệu Gom Mã của kỳ khác vào (mỗi kỳ có báo cáo riêng, độc lập). Chọn 1 Kỳ Gom Mã thì bảng/biểu đồ chỉ còn 2 cột (Tồn Kho Hệ Thống/SL Gom Mã).' },
      { role: 'Người có quyền "📊 Tab 7: Xem Báo Cáo" (11/2026, tính năng mới)', text: 'muốn so sánh Gom Mã với Thống Kê (hay so 2 Kỳ Thống Kê khác đợt) → dùng khung "📊 So Sánh Với Kỳ Khác" (tuỳ chọn, mặc định ẨN) ngay dưới các biểu đồ chính → chọn 1 Kỳ bất kỳ khác (kể cả khác loại) ở dropdown → hệ thống hiện RIÊNG 1 biểu đồ so sánh 2 kỳ theo từng mã hàng, KHÔNG đụng gì tới báo cáo chính phía trên. Bỏ chọn (về "-- Không so sánh --") để tắt lại. Bấm "Xuất Excel" lúc đang bật so sánh sẽ có thêm sheet "So Sánh Kỳ".' },
      { role: 'Admin (11/2026)', text: 'ngoài nội dung trên, còn thấy thêm khung "So Sánh Giữa Các Siêu Thị" (biểu đồ cột, mỗi siêu thị dùng ĐÚNG Kỳ Thống Kê gần nhất của chính nó, KHÔNG phụ thuộc Kỳ đang chọn ở trên) — người không-Admin KHÔNG thấy khung này (Phase 1 Kiểm Kê chưa có khái niệm xem chéo nhiều siêu thị cho người không-Admin). Bấm "Xuất Excel" lúc này tải về file có THÊM 1 sheet "So Sánh Siêu Thị".' },
      { role: 'Mọi người thao tác Tab 2/3/4/6 (MỚI, 12/2026 — hoạt động offline)', text: 'MẤT MẠNG giữa chừng vẫn quét/Xác Nhận bình thường — hệ thống tự chuyển banner "📡 Ngoại tuyến" (đỏ), dùng danh sách quầy kệ + khoá + dữ liệu đã quét gần nhất đã lưu sẵn trong máy, mọi lượt quét/Xác Nhận xếp vào hàng đợi (badge ⏳) rồi TỰ ĐỘNG đồng bộ lại khi có mạng (không cần bấm gì thêm) — có mạng lại thì: (1) trình duyệt tự báo có mạng, (2) ngay sau 1 lượt thao tác online thành công, (3) cứ 20 giây tự thử lại 1 lần (phòng mạng chập chờn lúc có lúc không mà không chuyển tab) — CHỐNG TRÙNG SỐ LIỆU tuyệt đối dù lặp lại nhiều lần: mỗi lượt quét mang 1 mã định danh riêng, server tự nhận ra lượt đã áp dụng rồi thì bỏ qua, không cộng dồn lần 2.' },
      { role: 'Người có quyền Tab 2/3/4 (MỚI, 12/2026 — nút "✈️ Bật/Tắt Offline Thủ Công")', text: 'đứng ở vùng sóng yếu/hay rớt mạng, MUỐN chủ động quét offline ngay cả khi mạng vẫn còn (để khỏi chờ timeout mỗi lượt) → bấm nút <b>"✈️ Bật Offline Thủ Công"</b> (đầu màn Gom Mã/Kiểm Đếm/Kiểm Soát/Xác Nhận) → hệ thống hiện banner cảnh báo rõ + số lượt đang chờ đồng bộ, mọi thao tác từ lúc này vào thẳng hàng đợi (không gọi mạng) → xong việc, có mạng tốt lại → bấm <b>"✈️ Tắt Offline Thủ Công"</b> để đồng bộ hết ngay lập tức. Dùng đúng lại hàng đợi/cơ chế chống trùng ở trên nên AN TOÀN như offline tự nhiên — rủi ro DUY NHẤT là quên tắt (số liệu người khác xem tạm thời chưa cập nhật tới khi đồng bộ), không phải rủi ro trùng dữ liệu. Công tắc KHÔNG tự nhớ qua lần đăng nhập/tải lại trang (cố ý, tránh quên đang bật).' },
      { role: 'Người có quyền Tab 2/3/4 (MỚI, 12/2026 — nhắc nhở mềm đổi quầy kệ)', text: 'quầy kệ ĐANG MỞ (không bị Khoá) mà vừa quét có số liệu (chưa Xác Nhận) nay đổi sang quầy kệ KHÁC → hệ thống hỏi lại 1 lần ("Quầy kệ ... vừa thao tác CHƯA được Xác Nhận. Bạn có chắc muốn chuyển sang quầy kệ khác không?") — KHÔNG chặn cứng như Khoá Quầy Kệ, chỉ nhắc: bấm Huỷ thì giữ nguyên quầy kệ đang làm (không mất dữ liệu), bấm Đồng Ý thì đổi bình thường. Dành cho IT muốn ĐỂ MỞ hết quầy kệ (không dùng Khoá) nhưng vẫn muốn hạn chế nhân viên làm dở nhiều quầy kệ cùng lúc — dùng song song được với Khoá Quầy Kệ nếu IT vẫn muốn khoá 1 số quầy.' },
    ],
    footer: { left: [
      { label: 'Xác Nhận quầy khi còn lượt quét chờ gửi (từ 12/2026)', text: 'máy gửi hết lượt quét của quầy trước rồi mới gửi Xác Nhận; trong lúc đó dòng quầy hiện ⏳. Máy chủ đang khởi động lại thì lượt quét vẫn chờ và tự gửi lại, không báo nhầm "bị từ chối". Hệ thống chỉ biết lượt chờ trên máy đang dùng: máy khác còn lượt chưa gửi thì phải đợi máy đó gửi xong mới Xác Nhận.' },
      { label: 'Khối quyền RIÊNG, 8 quyền = 8 tab (Phân Quyền khối "27. Kiểm Kê")', text: 'khác hẳn đa số module khác (1 quyền module phẳng), Kiểm Kê có 8 quyền thật tương ứng ĐÚNG 8 tab (kiemKePeriodManage/kiemKeGomMaDo/kiemKeKiemDemDo/kiemKeKiemSoatDo/kiemKeShelfConfigManage/kiemKeConfirmDo/kiemKeReportView/kiemKeUserAccessManage) — cấp đúng quyền tab nào thì chỉ THẤY ĐÚNG tab đó (nút sub-tab tự ẩn nếu thiếu quyền). Riêng Tab 2/3/4 (Gom Mã/Kiểm Đếm/Kiểm Soát) còn thêm LỚP allowlist Tab 8 — có quyền tab vẫn phải được gán allowlist đúng quầy kệ mới quét được.' },
      { label: 'Mở Lại Kỳ: CHỈ Admin, không phải "quyền quản lý kỳ"', text: 'cố ý tách riêng — người có quyền "📅 Tab 1: Quản Lý Kỳ Kiểm Kê" tạo/kích hoạt/đóng kỳ bình thường được, nhưng KHÔNG mở lại được kỳ đã chốt (tránh sửa lại số liệu đã khoá mà không qua Admin xác nhận).' },
    ], right: [
      { label: 'Module TOP-LEVEL riêng ở sidebar (từ 12/2026)', text: 'Kiểm Kê có mục riêng ngay trên sidebar ("📋 Kiểm Kê", ngang hàng "⚙️ Vận Hành"/"🔗 Mua Hàng") — trước đó từng sống chung tab điều hướng với Vận Hành, nay đã tách hẳn ra module chính theo yêu cầu người dùng. Phân quyền vẫn là khối RIÊNG HOÀN TOÀN như từ đầu, không dùng chung quyền nào với Đơn Hàng/Mở Mới/Sửa Chữa Siêu Thị.' },
      { label: 'Chỉ xem đúng siêu thị mình', text: 'mặc định mỗi kỳ chỉ hiện cho đúng siêu thị tạo ra nó (dept) — Admin xem được mọi siêu thị. Chưa có khái niệm "xem chéo nhiều siêu thị" (kiểu Quản lý vùng ở Kiểm Soát Hàng Hóa) cho Kiểm Kê ở Phase 1 này.' },
    ] },
  },
  orgChart: {
    icon: '🌳', title: 'Cơ Cấu Tổ Chức', badge: 'Nhân Sự',
    desc: 'Sơ đồ tổ chức theo từng phiên bản — tab "🌳 Sơ Đồ Tổ Chức" xem/sửa dạng cây thụt lề (đủ cả Vị Trí), tab "🖼️ Sơ Đồ Trực Quan" tự vẽ sơ đồ khối CHỈ tới cấp Phòng Ban, xem trực tiếp và tải về PNG/SVG — mỗi phiên bản mới LUÔN sao chép từ phiên bản đang áp dụng rồi sửa tiếp, "Áp Dụng" có hiệu lực ngay không qua ai duyệt lần 2.',
    flow: { ariaLabel: 'Quy trình Cơ Cấu Tổ Chức', chain: [
      { label: '+ Tạo Bản Nháp Mới', sub: 'Clone từ bản đang áp dụng (hoặc ✨ Tạo Bản Mới (Trống) để làm lại từ đầu)' },
      { label: 'Sửa cây (bản Nháp)', sub: 'Thêm/sửa/xoá vị trí, gắn phòng ban' },
      { label: 'Áp Dụng', sub: 'Có hiệu lực NGAY, không qua ai duyệt lần 2', kind: 'approved' },
    ] },
    steps: [
      { text: 'Lần đầu chưa có sơ đồ nào: vào <b>💼 Nhân Sự → 🌳 Cơ Cấu Tổ Chức</b> (sidebar) → bấm <b>"Khởi Tạo"</b> ở khung "🌱 Khởi Tạo Cơ Cấu Tổ Chức".' },
      { text: 'Sửa tiếp: bấm <b>"+ Tạo Bản Nháp Mới"</b> (sao chép từ bản đang áp dụng) → sửa cây ngay trên tab "🌳 Sơ Đồ Tổ Chức" (thêm/sửa/xoá vị trí, gắn phòng ban).' },
      { text: '(11/2026) Muốn làm lại từ đầu, KHÔNG kế thừa dữ liệu bản nào cả: bấm <b>"✨ Tạo Bản Mới (Trống)"</b> (cạnh "+ Tạo Bản Nháp Mới") → đặt tên bản mới → hệ thống tạo 1 bản Nháp CHỈ có đúng gốc "Công Ty", tự thêm Phòng Ban/Vị Trí lại từ đầu. Các bản/phiên bản khác (đang áp dụng, Nháp cũ, Lưu trữ) giữ nguyên, không bị ảnh hưởng — dùng "🗑️ Xoá Bản Nháp Này"/"🗑️ Xoá Tất Cả Bản Nháp" để dọn các bản Nháp không cần nữa.' },
      { text: 'Trước khi áp dụng, có thể bấm "🔍 Kiểm Tra Hợp Lệ" (tuỳ chọn, chỉ cảnh báo lỗi) hoặc "🔀 So Sánh Với Bản Đang Áp Dụng" để đối chiếu.' },
      { text: 'Bấm <b>"✅ Áp Dụng Phiên Bản Này"</b> để có hiệu lực ngay — bản đang áp dụng cũ tự chuyển sang Lưu trữ, không cần ai duyệt lần 2. Sau khi Áp Dụng xong, hệ thống TỰ chuyển sang tab "🖼️ Sơ Đồ Trực Quan" để xem ngay sơ đồ khối cấp Phòng Ban vừa cập nhật — bấm <b>"🖼️ Tải Ảnh (PNG)"</b> hoặc <b>"⬇️ Tải SVG (Vector)"</b> để tải về.' },
      { text: 'Chỉ vừa đổi phòng ban/chức danh 1-2 người mà chưa muốn áp dụng cả phiên bản mới: bấm riêng "🔄 Đồng Bộ Quản Lý Trực Tiếp" để cập nhật ngay field này.' },
      { text: 'Cấu hình ai đánh giá KPI (từ v33.25 chỉ còn một chỗ): <b>Đánh Giá KPI → ⚙️ Cấu Hình → Người Đánh Giá Chung</b> → <b>Khối Văn Phòng</b> hoặc <b>Siêu Thị</b> → ➕ Thêm Phòng/Siêu Thị, ➕ Thêm Chức Danh hoặc ➕ Thêm Người. Xét theo người trước, rồi chức danh, cuối cùng là phòng. Sau đó chọn người đánh giá từng cấp, cần thêm thì bấm <b>➕ Thêm Cấp</b>. Muốn biết ai đánh giá một nhân viên, còn ai chưa có người đánh giá: tab con <b>"🔎 Tra Cứu & Còn Thiếu"</b>.' },
      { text: 'Đặt Định Biên cho 1 vị trí (10/2026): mở bản Nháp → "✏️ Sửa" vị trí đó → điền số vào ô "Định Biên (tuỳ chọn)" → Lưu. Xem báo cáo tổng hợp: bấm <b>"📋 Báo Cáo Định Biên Nhân Sự"</b> (phía trên cây) — bảng hiện Định Biên/Thực Tế/Chênh Lệch theo ĐÚNG phiên bản đang chọn, có nút "📊 Xuất Excel".' },
      { text: '(11/2026) Đặt/sửa Định Biên cho NHIỀU vị trí 1 lúc (không cần mở từng vị trí): trong modal "📋 Báo Cáo Định Biên Nhân Sự", bấm <b>"📥 Tải Mẫu Định Biên"</b> → mở file Excel vừa tải (từ 11/2026 ĐỢT 2 có thêm 3 cột THAM KHẢO "Kiêm Nhiệm"/"Đang Bàn Giao Nghỉ Việc"/"Thai Sản-Nghỉ Ốm" giúp quyết định đặt Định Biên Mới bao nhiêu, sửa các cột này không có tác dụng gì), sửa đúng cột "Định Biên Mới (*)" cho các vị trí cần đổi (để trống = bỏ định biên) → lưu file → quay lại modal, bấm <b>"📤 Nhập Định Biên"</b> → chọn file vừa sửa → bấm "Nhập". Hệ thống báo ngay số vị trí đã cập nhật và danh sách dòng bị bỏ qua (nếu có) kèm lý do. Chỉ áp dụng được lên bản đang ở trạng thái Nháp.' },
      { text: 'Dựng/thay cả cây bằng Excel (thay vì bấm "+ Thêm" từng node): bấm <b>"📤 Nhập Excel (Bản Nháp Mới)"</b> ở thanh Phiên bản → bấm "⬇️ Tải Mẫu Excel" trong modal → điền file: mỗi dòng là 1 Phòng Ban (để trống "Chức Danh") hoặc 1 Vị Trí (điền "Chức Danh"), dùng cột "Cấp 1".."Cấp 5" ghi TÊN Phòng Ban chứa dòng đó (không cần mã gì, gõ lặp lại đúng tên Phòng Ban trên mọi dòng thuộc Phòng Ban đó) → chọn file đã điền, xem trước kết quả đọc được → đặt tên bản → "✅ Tạo Bản Nháp Mới Từ File". Luôn tạo 1 bản Nháp HOÀN TOÀN MỚI, còn dòng nào lỗi thì KHÔNG tạo bản nháp nào cả (sửa file rồi nhập lại).' },
    ],
    footer: { left: [
      { label: 'Không sửa phiên bản cũ', text: 'sửa node (thêm/sửa/xoá vị trí) là sửa TRỰC TIẾP trên bản Nháp hiện có, không tự tạo phiên bản mới mỗi lần sửa — chỉ khi bấm "+ Tạo Bản Nháp Mới" mới sinh phiên bản mới (luôn clone từ bản đang áp dụng); phiên bản Đã áp dụng/Lưu trữ chỉ xem, không sửa lại được.' },
      { label: 'Áp Dụng = có hiệu lực ngay, không có bước duyệt thứ 2', text: '1 người có quyền bấm "Áp Dụng" là xong — bản đang áp dụng cũ tự động chuyển sang Lưu Trữ. Có thể chạy "Kiểm Tra Hợp Lệ" trước (tuỳ chọn, chỉ cảnh báo lỗi, không bắt buộc phải chạy).' },
      { label: 'Xoá bản nháp không dùng nữa (9/2026)', text: 'tạo thử/nhân bản nhầm 1 bản Nháp muốn dọn đi: chọn đúng bản đó ở dropdown Phiên bản → bấm <b>"🗑️ Xoá Bản Nháp Này"</b>. CHỈ xoá được bản đang ở trạng thái Nháp — bản Đã áp dụng/Lưu trữ không xoá được (phải giữ lại làm lịch sử).' },
    ], right: [
      { label: 'Người giữ vị trí được tra động, không lưu cố định', text: 'hệ thống KHÔNG lưu "ai giữ chức gì" trong phiên bản — mà lọc động theo đúng phòng ban/chức danh đang có trên hồ sơ user. Cây chỉ PHẢN ÁNH hồ sơ, không ghi ngược — TRỪ field "Quản Lý Trực Tiếp" được tự động cập nhật khi Áp Dụng (hoặc bấm nút <b>"🔄 Đồng Bộ Quản Lý Trực Tiếp"</b> riêng khi chỉ vừa đổi phòng ban/chức danh 1-2 người).' },
      { label: 'So sánh phiên bản', text: 'xem được bảng so sánh (Thêm mới/Đã xoá/Đổi tên-chuyển cấp) giữa 1 phiên bản Lưu Trữ và phiên bản đang Áp Dụng, chỉ để đối chiếu, không sửa được từ màn so sánh.' },
      { label: '🖼️ Sơ Đồ Trực Quan — CHỈ cấp Phòng Ban (10/2026)', text: 'theo yêu cầu người dùng: sơ đồ khối chỉ vẽ tới cấp Phòng Ban (bỏ qua mọi Vị Trí nằm giữa, kể cả khi 1 Phòng Ban là "con" của 1 Vị Trí như Tổng Giám Đốc — tự gắn vào Phòng Ban/Công Ty tổ tiên gần nhất), giữ nguyên cấu trúc Phòng Ban lồng Phòng Ban con. Muốn xem đủ Vị Trí bên trong từng phòng thì quay lại tab "🌳 Sơ Đồ Tổ Chức". Vẽ theo ĐÚNG phiên bản đang chọn ở dropdown phía trên (không giới hạn chỉ bản Đang áp dụng).' },
      { label: 'Cấp trên ở phòng khác (từ v33.59)', text: 'khi chọn người đánh giá hoặc người duyệt <b>theo chức danh</b>, ô <b>Lấy người ở</b> cho chọn phòng của người đó, ví dụ Trưởng phòng do Tổng Giám Đốc ở Ban Tổng Giám đốc đánh giá, Giám đốc siêu thị và Cửa hàng trưởng do cấp trên ở văn phòng đánh giá. Để <b>Cùng phòng</b> hoặc <b>Cùng siêu thị</b> thì chỉ tìm trong đơn vị của nhân viên. Đổi người giữ chức danh thì hệ thống tự lấy người mới. Dùng chung cho Đánh Giá KPI và Quy Trình Duyệt công phép; kỳ KPI đã tạo thì sửa trong chính kỳ đó.' },
      { label: 'Ai đánh giá KPI của ai', text: 'xét <b>theo người</b> trước, rồi <b>theo phòng/siêu thị</b>, siêu thị chưa khai riêng thì do Giám đốc siêu thị hoặc Cửa hàng trưởng. Người đã tách riêng thì trưởng phòng không đánh giá nữa. Có thể nhiều cấp, cấp cuối luôn là Nhân Sự. Người nằm trong một cấp thì KPI của chính họ bắt đầu từ cấp sau. Cấu hình này không theo phiên bản cây và không ảnh hưởng Quy Trình Duyệt công phép. Phần mềm chưa có phiếu chấm điểm KPI.' },
      { label: '📋 Báo Cáo Định Biên Nhân Sự (10/2026, layout BẢNG PHẲNG từ 11/2026, tách cột breakdown + đổi công thức Chênh Lệch từ 11/2026 ĐỢT 3)', text: 'Định Biên = số chỗ được duyệt cho 1 vị trí, admin/HR tự đặt tay (field tuỳ chọn trên chính node Vị Trí, không có gì thì hiện "—"). Thực Tế tính ĐỘNG mỗi lần xem (không lưu gì thêm): Đang Làm Việc + Đang Bàn Giao Nghỉ Việc (hồ sơ có quy trình Offboarding đang chạy) + Thai Sản/Nghỉ Ốm (gộp 1 cột — hệ thống hiện không tách riêng 2 lý do). <b>Kiêm Nhiệm (×0.5/người) KHÔNG nằm trong Thực Tế</b> (11/2026 ĐỢT 3, theo phản hồi người dùng: "kiêm nhiệm chỉ có ở hồ sơ nhân sự, không nằm trong cấu hình định biên") — chỉ là 1 CỘT RIÊNG để tham khảo/báo cáo, hoàn toàn tách biệt, không cộng vào Thực Tế cũng không trừ vào Chênh Lệch. 2 thành phần còn lại Đang Bàn Giao Nghỉ Việc/Thai Sản-Nghỉ Ốm cũng hiện THÀNH CỘT RIÊNG ngay sau cột Thực Tế để xem chi tiết — áp dụng cả màn xem, "📊 Xuất Excel" lẫn "📥 Tải Mẫu Định Biên" (3 cột tham khảo, không đọc lại lúc nhập). <b>Chênh Lệch</b> = Định Biên − Thực Tế (đơn giản, nhất quán — dương = còn thiếu người cần tuyển thêm, âm = dư người). (11/2026, theo đúng file mẫu Excel định biên thật của công ty) Cả bảng trên màn hình lẫn file Excel xuất ra là bảng PHẲNG: STT | BAN/PHÒNG | BAN/PHÒNG/BỘ PHẬN | BỘ PHẬN/NHÓM | CHỨC DANH | CẤP BẬC | Mã vị trí | Định Biên | Thực Tế | Kiêm Nhiệm | Đang Bàn Giao Nghỉ Việc | Thai Sản/Nghỉ Ốm | Chênh Lệch — Phòng Ban cấp 1 (trực thuộc Công Ty) đánh số La Mã I/II..., cấp 2 đánh I.1/I.2..., cấp sâu hơn gộp tên vào cột "BỘ PHẬN/NHÓM" (không đánh số riêng); dòng Ban/Khối vẫn hiện tổng cộng dồn từ Phòng con dù bản thân không có Vị Trí trực tiếp; "Mã vị trí" (VT1, VT2...) chỉ là mã hiển thị tự sinh để tiện tham chiếu, không phải mã nội bộ thật. Bấm "📊 Xuất Excel" ngay trong bảng để tải về.' },
      { label: '📥 Tải Mẫu Định Biên / 📤 Nhập Định Biên (11/2026)', text: 'cập nhật Định Biên cho NHIỀU vị trí 1 lúc qua Excel, không cần mở sửa từng vị trí. "Tải Mẫu" xuất file liệt kê đúng toàn bộ Vị Trí của bản đang xem (có cột ẩn "ID" hệ thống tự khớp, HR không cần đặt mã gì) — chỉ cần sửa cột "Định Biên Mới (*)". "Nhập Định Biên" đọc lại file đó, CHỈ patch field Định Biên của đúng các Vị Trí khớp ID, không đổi cấu trúc/tên gì khác, chỉ áp dụng được lên bản Nháp. Khoan dung theo dòng: dòng ID không khớp hoặc số không hợp lệ chỉ bị bỏ qua (báo lý do), các dòng hợp lệ khác vẫn cập nhật — KHÁC "Nhập Excel" cả cây (tất-cả-hoặc-không-gì).' },
      { label: '📤 Nhập Excel (Bản Nháp Mới) — bỏ hẳn "Mã Node" (11/2026)', text: 'theo yêu cầu người dùng "mã node hơi phức tạp cho nhân sự": mẫu dựng cả cây KHÔNG còn cột "Mã Node"/"Mã Node Cha" tự đặt — thay bằng 5 cột "Cấp 1".."Cấp 5" ghi TÊN THẬT Phòng Ban (điền liên tục từ Cấp 1, không bỏ trống 1 cấp giữa chừng). Dòng Phòng Ban: cấp sâu nhất có điền = tên của chính Phòng Ban đó. Dòng Vị Trí (có điền "Chức Danh"): Cấp 1-5 là đường dẫn Phòng Ban CHỨA vị trí, để trống hết nếu vị trí thẳng dưới Công Ty (VD Tổng Giám Đốc). Hệ thống tự nhận 2 dòng CÙNG chuỗi tên Cấp là CÙNG 1 Phòng Ban — không tạo trùng, không cần dòng Phòng Ban riêng nếu không cần đặt Mã Phòng Ban Hệ Thống/Thứ Tự Hiển Thị cho nó (sẽ tự tạo ngầm định khi có Vị Trí nhắc tới). Tối đa 5 cấp. Tên gốc "Công Ty" KHÔNG điền được qua file — luôn mặc định "Công Ty", sửa lại bằng nút "✏️ Sửa" trên cây sau khi nhập. Vẫn giữ nguyên quy tắc gốc (10/2026): LUÔN tạo 1 bản Nháp HOÀN TOÀN MỚI (không gộp vào bản đang có), còn bất kỳ dòng nào lỗi thì KHÔNG tạo bản nháp nào cả — khác hẳn đa số Excel Nhập khác trong hệ thống (bỏ qua dòng lỗi, vẫn nhập dòng hợp lệ).' },
      { label: 'Cấp Bậc — danh mục gợi ý (10/2026)', text: 'ô "Cấp Bậc" ở form Thêm/Sửa Vị Trí nay gõ-hoặc-chọn từ danh mục "Cấp Bậc" (Hệ Thống → Quản Lý Danh Mục) — vẫn là CHUỖI TỰ DO (gõ giá trị không có trong danh mục vẫn lưu được), danh mục chỉ để gợi ý nhất quán giữa các Vị Trí, không ép buộc khớp đúng 1 giá trị.' },
    ] },
  },
  hrLifecycle: {
    icon: '🧑‍💼', title: 'Onboarding / Offboarding', badge: 'Quy trình theo từng mốc thời gian',
    desc: 'Hệ thống tự tạo danh sách việc cần làm theo từng mốc thời gian, dựa theo mẫu đã chuẩn bị sẵn — mỗi việc được gán cho đúng bộ phận phụ trách (Nhân Sự, IT, Hành Chính, Kế Toán hoặc Quản Lý trực tiếp), tự hoàn tất khi đã xong hết các việc bắt buộc.',
    flow: { ariaLabel: 'Quy trình Onboarding 4 mốc', chain: [
      { label: 'Chuẩn bị trước ngày đi làm', sub: '' },
      { label: 'Ngày đầu tiên', sub: '' },
      { label: 'Tuần/Tháng đầu', sub: '' },
      { label: 'Kết thúc thử việc', sub: '', kind: 'approved' },
    ] },
    steps: [
      { role: 'Nhân Sự', text: 'vào <b>💼 Nhân Sự → 🧑‍💼 Onboarding / Offboarding</b> (sidebar) → bấm tab con <b>"🆕 Tạo Onboarding"</b> (nhân viên mới) hoặc <b>"🚪 Tạo Offboarding"</b> (nhân viên nghỉ việc) → điền thông tin → bấm <b>"📨 Tạo Quy Trình"</b> — hệ thống tự sinh danh sách việc cần làm theo mẫu, gán đúng bộ phận phụ trách từng việc.' },
      { role: 'Nhân Sự', text: '(11/2026) Ngay dưới form Tạo có khối <b>"👤 Gán Phụ Trách Cho Từng Việc Bắt Buộc"</b> — PHẢI gõ-chọn đúng 1 người phụ trách cho MỖI việc bắt buộc trong checklist thì mới bấm "📨 Tạo Quy Trình" được (thiếu bất kỳ việc nào bị chặn, báo rõ tên việc còn thiếu) — việc KHÔNG bắt buộc vẫn có thể để trống, gán sau trong "Chi Tiết Quy Trình" như trước.' },
      { role: 'Người phụ trách/Nhân Sự', text: '(11/2026) Trong "Chi Tiết Quy Trình", đổi người phụ trách 1 việc bất kỳ (kể cả việc bắt buộc) qua ô tìm-kiếm-gõ-chọn ở cột "Phụ Trách" — nút "✕ Bỏ gán" bên cạnh trả việc về "Không giao riêng". LƯU Ý: với quy trình tạo TỪ 11/2026 trở đi, nếu "✕ Bỏ gán" 1 việc bắt buộc thì KHÔNG bấm "✓ Hoàn thành" được nữa cho tới khi gán lại người cụ thể.' },
      { role: 'Nhân Sự', text: '(10/2026) Nhập hàng loạt qua Excel — 2 LỰA CHỌN tuỳ nhu cầu: <b>"📥 Tải Mẫu (Theo Quy Trình)"</b> + <b>"📤 Nhập Excel (Theo Quy Trình)"</b> dùng cho nhân viên MỚI chưa từng onboarding — mỗi dòng tạo 1 quy trình Onboarding ĐẦY ĐỦ checklist y hệt tạo tay (đi qua đúng 1 hàm dùng chung, không có đường tắt bỏ qua bước nào). Ngược lại, nút <b>"👉 Bỏ Qua Quy Trình"</b> dùng cho nhân viên CŨ đã đang làm việc (di trú dữ liệu) — chuyển thẳng sang Nhập Excel ở Hồ Sơ Nhân Sự, tạo hồ sơ "Đang làm việc" ngay, KHÔNG sinh checklist nào.' },
      { role: 'Nhân Sự', text: '(10/2026) Khi tạo Offboarding, có thêm ô "Lý Do Nghỉ Việc" (gõ-hoặc-chọn từ danh mục "Lý Do Nghỉ Việc", Hệ Thống → Quản Lý Danh Mục) — TÁCH RIÊNG khỏi ô "Ghi Chú Thêm" tự do có sẵn, dùng để thống kê báo cáo theo đúng nhóm lý do nghỉ việc. Cả 2 ô đều tuỳ chọn.' },
      { role: 'Người phụ trách từng việc', text: 'vào tab <b>"✅ Việc Của Tôi"</b> để xem đúng việc được gán cho mình (theo bộ phận Nhân Sự/IT/Hành Chính/Kế Toán/Quản Lý trực tiếp) → đánh dấu hoàn tất từng việc.' },
      { text: 'Theo dõi toàn bộ tiến độ: tab <b>"📋 Danh Sách Quy Trình"</b> — quy trình tự chuyển trạng thái hoàn tất khi đã xong hết việc bắt buộc (riêng Offboarding còn chờ chỉ định người kế nhiệm nếu người nghỉ đang quản lý trực tiếp ai đó).' },
      { role: 'Quản trị', text: 'chuẩn bị sẵn danh sách việc theo mốc thời gian: tab "🗂️ Checklist Mẫu".' },
    ],
    footer: { left: [
      { label: 'Dùng lại mã nhân viên của người không nhận việc (12/2026)', text: 'ở form Tạo Onboarding bấm <b>"♻️ Mã Đã Giải Phóng"</b> để chọn mã của quy trình đã huỷ mà hiện không ai giữ. Mã còn hồ sơ đang dùng thì không hiện. Người cũ quay lại thì dùng "🔍 Kiểm Tra Nhân Sự Cũ".' },
      { label: 'Tự gán chức vụ chính thức (12/2026)', text: 'hệ thống gán chức vụ ngay khi tạo Onboarding. Lúc đó chưa gán được thì gán bù khi sửa quy trình, kích hoạt hồ sơ, bấm "🔄 Đồng Bộ Hồ Sơ Nháp" hoặc hoàn tất Onboarding, theo Phòng Ban và Chức Danh của quy trình nếu hồ sơ còn trống. Cơ Cấu Tổ Chức không có vị trí khớp thì báo để Nhân Sự gán tay. Chức vụ Nhân Sự đã gán tay thì không bị đổi.' },
      { label: 'Hoàn tất nghỉ việc tự động', text: 'mọi thứ đổi theo <b>ngày làm việc cuối</b>. Xong checklist sớm thì nhân viên vẫn làm việc bình thường tới hết ngày đó, rồi hồ sơ mới chuyển "Đã nghỉ", hợp đồng đóng, đơn đang chờ và lịch ca sau ngày đó bị huỷ, tài khoản bị khoá. Checklist làm trễ thì tài khoản vẫn khoá khi qua ngày làm việc cuối.' },
      { label: 'Sửa ngày vào làm (từ v33.49)', text: 'mở Chi Tiết Quy Trình, bấm <b>"✏️ Sửa Quy Trình"</b>, đổi ngày rồi lưu. Hạn các việc <b>chưa làm</b> và ngày dự kiến hết thử việc tự tính lại, việc đã xong giữ nguyên. Hợp đồng thử việc còn nháp đi theo ngày mới; hợp đồng đã có hiệu lực thì hệ thống chỉ nhắc để Nhân Sự tự kiểm tra. Đổi ngày làm việc cuối của Offboarding đang làm cũng vậy. Quy trình bị sai hạn từ trước: mở Sửa Quy Trình rồi bấm Lưu là tính lại. Gõ ngày đã qua hơn 30 ngày hoặc còn hơn 180 ngày thì hệ thống hỏi lại, tránh gõ nhầm năm.' },
      { label: 'Đổi ngày làm việc cuối (từ v33.36)', text: 'Offboarding đã hoàn tất mà chưa tới ngày: mở Chi Tiết Quy Trình, chọn ngày mới, nhập lý do rồi bấm <b>"💾 Đổi Ngày"</b>, không phải rút lịch làm lại. Chọn đúng hôm nay thì hồ sơ chuyển "Đã nghỉ" ngay. Tiền phép chưa nghỉ được tính lại theo ngày mới. Ca và đơn nghỉ chỉ bị huỷ khi tới ngày cuối.' },
      { label: 'Nhân viên rút đơn nghỉ (từ v33.23)', text: 'quy trình đã xong mà chưa qua ngày làm việc cuối: mở Chi Tiết Quy Trình, bấm <b>"Rút lịch nghỉ"</b>. Quy trình còn dở thì đổi ngày làm việc cuối hoặc huỷ quy trình, tài khoản đã khoá tự mở lại. Hợp đồng có lịch chấm dứt riêng thì phải bỏ cả lịch đó.' },
      { label: 'Quyết định sau thử việc (từ v33.23)', text: 'bấm Hoàn thành ở việc "Ra quyết định" thì phải chọn <b>Ký hợp đồng chính thức</b> hoặc <b>Chấm dứt sau thử việc</b>. Chọn chấm dứt thì hợp đồng đóng, hồ sơ chuyển "Đã nghỉ", tài khoản khoá khi hết ngày.' },
      { label: 'Chờ chỉ định người kế nhiệm', text: 'nếu người sắp nghỉ còn đang là quản lý trực tiếp của ai, quy trình nghỉ việc sẽ dừng lại ở bước "Chờ chỉ định người kế nhiệm" dù đã xong hết việc khác — Nhân Sự chỉ định xong mới tự hoàn tất.' },
      { label: 'Bắt buộc gán người cho việc quan trọng (11/2026)', text: 'quy trình tạo TỪ nay trở đi bắt buộc phải gán đúng 1 người phụ trách cho mọi việc bắt buộc ngay lúc Tạo — không hồi tố cho quy trình đã tạo trước đó (vẫn vận hành như cũ, gán sau cũng được).' },
    ], right: [
      { label: 'Cầu nối IT', text: 'việc gắn nhãn IT có thể tự sinh 1 ticket hỗ trợ IT liên kết; hệ thống không tự tạo tài khoản đăng nhập — IT vẫn phải tạo thủ công ngoài hệ thống.' },
      { label: 'Ai được thao tác', text: 'người quản lý đúng loại quy trình (nhận việc hoặc nghỉ việc) mới thao tác được; người chỉ được cấp quyền xem thì chỉ xem, không bỏ qua được bất kỳ việc bắt buộc nào.' },
      { label: 'Email nhắc quá hạn chỉ gửi cho người được gán riêng (11/2026)', text: 'việc quá hạn mà CHƯA gán người phụ trách cụ thể sẽ KHÔNG gửi email nhắc cho ai (kể cả Nhân Sự/IT/Kế Toán quản lý module) — trừ nhãn "Quản Lý Trực Tiếp" vẫn gửi đúng người đã chọn lúc tạo. Đây là lý do càng nên gán người ngay lúc Tạo.' },
    ] },
  },
  hrProfile: {
    icon: '👤', title: 'Hồ Sơ Nhân Sự', badge: 'Dữ liệu nhạy cảm',
    desc: 'Hồ sơ cá nhân từng nhân viên (thông tin, giấy tờ đính kèm) — liên kết với Hợp Đồng Lao Động, Lương và Công/Phép của cùng người. Mã Nhân Viên tự sinh (tiền tố "BL" + số tuần tự, chống trùng khi 2 người tạo cùng lúc) — vẫn gõ tay được nếu muốn.',
    flow: { ariaLabel: 'Quy trình Hồ Sơ Nhân Sự', chain: [
      { label: 'Tạo hồ sơ', sub: 'Từ Onboarding hoặc tạo tay' },
      { label: 'Cập nhật thông tin', sub: 'Giấy tờ, liên hệ, quá trình' },
      { label: 'Lưu trữ', sub: 'Xuyên suốt vòng đời nhân sự', kind: 'approved' },
    ] },
    steps: [
      { role: 'Nhân viên', text: 'vào <b>💼 Nhân Sự ▾ → 👤 Hồ Sơ Nhân Sự</b> (sidebar) → tab <b>"👤 Hồ Sơ Của Tôi"</b> để xem/tự cập nhật hồ sơ mình (trong phạm vi trường đã được mở xem, xem mục "Cấu hình trường xem" bên dưới).' },
      { role: 'Người quản lý hồ sơ', text: 'tab <b>"📋 Quản Lý Hồ Sơ"</b> → bấm <b>"➕ Tạo Hồ Sơ Mới"</b> để tạo tay (Mã Nhân Viên tự sinh), hoặc <b>"📤 Nhập Excel"</b> để nhập hàng loạt.' },
      { text: 'Cấu hình trường nhạy cảm nào được hiển thị: bấm "⚙️ Trường Xem Của Quản Lý Trực Tiếp" (áp dụng khi quản lý xem hồ sơ cấp dưới) hoặc "⚙️ Trường Xem Của Tôi" (áp dụng khi nhân viên tự xem hồ sơ mình) — 2 cấu hình độc lập, mặc định KHÔNG trường nào hiện tới khi admin chủ động mở.' },
      { role: 'Nhân viên', text: '(33.78) lần đầu vào phải nhập mật khẩu đăng nhập và tạo <b>mã PIN cá nhân</b> 4 số, các lần sau nhập mã này để xem hồ sơ, hợp đồng và phiếu lương. Tự khoá sau 10 phút không thao tác. Quên thì bấm <b>Quên mã PIN</b> và nhập mật khẩu đăng nhập. Đổi mã ở Cá Nhân Hóa → <b>Mã PIN Cá Nhân</b>.' },
      { role: 'Nhân Sự', text: '(33.78) không cần nhập mã PIN cá nhân. Người có quyền Quản Lý Hồ Sơ chỉnh số phút tự khoá ở Quản Lý Hồ Sơ → <b>Trường Xem Của Tôi</b>.' },
      { role: 'Quản lý trực tiếp', text: 'xem hồ sơ cấp dưới ngay trong tab "👤 Hồ Sơ Của Tôi" (danh sách cấp dưới hiện sẵn) → bấm "Xem" trên đúng người cần xem.' },
      { role: 'Phụ trách Onboarding', text: 'tab <b>"🕐 Hồ Sơ Onboarding"</b> (chỉ hiện với quyền quản lý Onboarding) → mỗi hồ sơ vừa đặt chỗ khi tạo Onboarding nằm ở đây, MỚI TẠO TRƯỚC → bấm <b>"✅ Xác Nhận"</b> để mở form điền tiếp thông tin ứng viên rồi Lưu (hồ sơ tự chuyển sang "Quản Lý Hồ Sơ"), hoặc <b>"✖ Hủy"</b> (nhập lý do) nếu không tuyển ứng viên này — hồ sơ ở lại đây với trạng thái Đã hủy để tra soát sau này.' },
    ],
    footer: { left: [
      { label: 'Không hiện ở Báo Cáo chung', text: 'đây là nhóm dữ liệu cực kỳ nhạy cảm nên không đưa vào các báo cáo tổng hợp dùng chung — thay vào đó có module con "📊 Báo Cáo" RIÊNG cấp Nhân Sự (vào làm/nghỉ việc/tăng lương/hợp đồng mới-gia hạn-sắp hết hạn/thăng chức, lọc theo thời gian), gác quyền chặt như Lịch Sử Nhân Sự.' },
      { label: 'Hàng đợi Onboarding tách quyền riêng (10/2026)', text: 'tab "🕐 Hồ Sơ Onboarding" gác quyền "Quản Lý Onboarding" (hrOnboardingManage) — KHÁC 3 quyền Hồ Sơ Nhân Sự (Tạo/Xem toàn bộ/Sửa) — người phụ trách Onboarding xử lý được bước Xác Nhận/Hủy này dù không có bất kỳ quyền Hồ Sơ Nhân Sự nào. Nút "✖ Hủy" ở đây GIỮ LẠI hồ sơ (đổi trạng thái Đã hủy) — khác hẳn nút "❌ Huỷ Quy Trình" ở Nghiệp Vụ Nâng Cao (xoá hẳn hồ sơ Nháp mồ côi, giải phóng Mã Nhân Viên) — 2 nút phục vụ 2 tình huống khác nhau.' },
      { label: 'Tái Tuyển (v33.86)', text: 'bấm "🔍 Kiểm Tra Nhân Sự Cũ" khi tạo hồ sơ hoặc mở Onboarding, hoặc cứ nhập CCCD, trùng với người đã nghỉ thì hiện nút <b>Tái tuyển người này</b>. Bắt buộc chọn: <b>công ty cũ</b> (giữ đúng mã cũ) hay <b>công ty khác</b> (cấp mã tiếp theo của công ty đó), và <b>tính tiếp thâm niên</b> hay <b>tính lại từ ngày vào làm lại</b>. Sang mã mới thì hồ sơ cũ giữ nguyên là đã nghỉ, tài khoản đăng nhập chuyển sang mã mới, chức vụ và hợp đồng lập mới.' },
      { label: 'Mã nhân viên theo công ty (v33.86)', text: 'Quản Lý Hồ Sơ → <b>🏢 Mã Theo Công Ty</b>: khai chữ đầu của mã cho từng công ty, ví dụ HPR, BL. Mỗi công ty chạy số riêng. Công ty chưa khai thì không chọn được khi tái tuyển.' },
      { label: 'Liên Kết Tài Khoản VPDT', text: 'hồ sơ tạo tay có thể chưa có tài khoản VPDT ngay (tick "Liên Kết Tài Khoản" ở màn hồ sơ khi tài khoản đã có sau) — nếu hồ sơ ĐÃ được gán Chức Vụ TRƯỚC lúc liên kết, hệ thống tự đồng bộ NGAY Phòng Ban/Chức Danh/Vị Trí xuống tài khoản vừa liên kết (từ 9/2026, cùng cơ chế đồng bộ khi gán Chức Vụ cho hồ sơ ĐÃ có tài khoản) — không cần vào gán lại Chức Vụ 1 lần nữa chỉ để kích hoạt đồng bộ.' },
      { label: 'Đổi tài khoản liên kết khi tái tuyển (9/2026)', text: 'hồ sơ ĐÃ có tài khoản liên kết (VD tài khoản cũ đã bị khoá/xoá khi nghỉ việc) muốn đổi sang tài khoản VPDT MỚI khi tái tuyển: bấm "🔁 Đổi tài khoản liên kết" ngay tại màn Quản Lý Hồ Sơ → gõ chọn tài khoản mới → Xác Nhận Đổi. Tài khoản cũ mất quyền xem/sửa hồ sơ ngay, lịch sử đổi được lưu lại để tra soát — khác "Liên Kết Tài Khoản VPDT" (chỉ dùng cho hồ sơ CHƯA từng liên kết lần nào).' },
      { label: 'Phân quyền chi tiết', text: '3 quyền tách riêng Tạo/Xem toàn bộ/Sửa (kết hợp tự do) bên cạnh quyền "Quản Lý Hồ Sơ Nhân Sự" gộp sẵn cả 3 — admin cấu hình ở Hệ Thống > Phân Quyền.' },
      { label: 'Cấu hình trường xem (opt-in)', text: '2 nút "⚙️" riêng trong Quản Lý Hồ Sơ, cùng nguyên tắc: MẶC ĐỊNH KHÔNG trường nhạy cảm nào hiển thị (đủ 20 field: ngày sinh, giới tính, email cá nhân, liên hệ khẩn cấp, CCCD, địa chỉ, ngân hàng, BHXH, mã số thuế, quốc tịch, tình trạng hôn nhân, ngày/nơi cấp CCCD, người phụ thuộc, học vấn, kỷ luật...) tới khi admin chủ động mở — "Trường Xem Của Quản Lý Trực Tiếp" áp dụng khi quản lý xem hồ sơ cấp dưới, "Trường Xem Của Tôi" áp dụng khi chính nhân viên tự xem/sửa hồ sơ mình — 2 cấu hình độc lập, mở ở màn này không tự mở cho màn kia.' },
      { label: 'Kỷ luật (10/2026)', text: 'khối "⚠️ Kỷ luật" (Ngày/Loại kỷ luật — gõ-hoặc-chọn từ danh mục "Loại Kỷ Luật"/Ghi chú) chỉ HR mới thêm/sửa được (tab "📋 Quản Lý Hồ Sơ"), không hiện ở "👤 Hồ Sơ Của Tôi" dù có cấu hình mở hay không — nhân viên KHÔNG tự xem/sửa kỷ luật của mình qua hệ thống này.' },
      { label: 'Bổ Nhiệm/Miễn Nhiệm/Điều Động (11/2026)', text: 'khối "🔀 Bổ Nhiệm/Miễn Nhiệm/Điều Động" (cùng khuôn khối Kỷ luật — chỉ HR thêm/sửa, không hiện ở "👤 Hồ Sơ Của Tôi"): mỗi lượt ghi Loại thao tác (Bổ nhiệm/Miễn nhiệm/Điều động/Điều động & Miễn nhiệm/Điều động & Bổ nhiệm), Đơn vị cũ/mới, Thời gian điều chuyển, và tuỳ chọn Thời gian thử thách (Từ ngày/Đến ngày) — có khai thời gian thử thách thì Trạng thái tự "Đang thử thách", không khai thì "Đã xác nhận" ngay; HR tự đổi tay sang "Đã huỷ" nếu cần. Xem toàn công ty + xuất Excel ở tab "📊 Báo Cáo → 🔀 Bổ Nhiệm/Điều Động".' },
      { label: 'Vị Trí Kiêm Nhiệm (11/2026)', text: 'khối "🏷️ Vị Trí Kiêm Nhiệm" trong Chi tiết hồ sơ — HR chọn NHIỀU vị trí cùng lúc (kể cả ở phòng ban khác) từ chính Cơ Cấu Tổ Chức đang áp dụng (cùng picker với "Gán/Đổi Chức Vụ"), khác hẳn Chức Vụ chính thức (chỉ 1). Không tính vào biên chế (headcount) của vị trí được kiêm — chỉ phục vụ "📊 Báo Cáo → 🏷️ Kiêm Nhiệm" và TỰ ĐỘNG đồng bộ sang ô "Vị Trí Kiêm Nhiệm" ở Hệ Thống → Quản Lý Người Dùng (dùng để tính người duyệt "Theo vị trí" ở các quy trình phê duyệt khác) — ô đó từ nay CHỈ ĐỌC cho tài khoản đã liên kết hồ sơ, nguồn nhập liệu duy nhất là Hồ Sơ Nhân Sự.' },
      { label: 'Hồ sơ chưa liên kết tài khoản (từ v33.98)', text: 'mỗi ngày hệ thống tự liên kết hồ sơ có mã nhân viên trùng tên đăng nhập, không phân biệt chữ hoa, chữ thường. Trường hợp không chắc thì báo Nhân Sự. Xem và chạy ngay ở <b>"🔗 Hồ Sơ Chưa Liên Kết"</b>.' },
      { label: 'Mã bộ phận và các ô chỉ xem (từ v33.98)', text: '<b>Mã bộ phận</b> do Nhân Sự nhập ở Cơ Cấu Tổ Chức: sửa phòng ban, ô <b>Mã Bộ Phận</b>, rồi áp dụng phiên bản. Để trống thì hệ thống tự đặt theo viết tắt đã khai, Mã Điểm của siêu thị hoặc chữ cái đầu của tên. Khối/Ban, quản lý trực tiếp sửa ở Hệ Thống → Người Dùng. Lý do, ngày nghỉ việc lấy từ Offboarding.' },
      { label: 'Người phụ thuộc nhân viên tự khai (từ v33.23)', text: 'bản khai ở "👤 Hồ Sơ Của Tôi" phải được người có quyền Sửa Hồ Sơ Nhân Sự xác nhận mới vào hồ sơ và bảng lương; không tự xác nhận cho mình. Bảng lương chỉ giảm trừ người còn trong thời gian: từ Tháng bắt đầu đến hết Đến Tháng; chỉ khai Tháng cắt thì thôi giảm trừ từ tháng đó; để trống là luôn giảm trừ.' },
      { label: 'Gán Vị Trí Kiêm Nhiệm ở màn Phân Quyền (từ v33.23)', text: 'chỉ chọn được vị trí có trong danh mục Vị Trí Tham Gia Quy Trình.' },
      { label: 'Tự gán kiêm nhiệm cho chính mình (từ v33.24)', text: 'cần quyền <b>👤 Tự Gán Kiêm Nhiệm Cho Chính Mình</b>, chỉ thêm được vị trí ngang cấp hoặc thấp hơn cấp hiện có. Muốn thêm vị trí cao hơn phải có thêm quyền <b>⬆️ Tự Gán Kiêm Nhiệm Vượt Cấp</b>, nhật ký ghi rõ. Áp dụng cả ở Hồ Sơ Nhân Sự lẫn ô gán nhanh. Cấp so theo thứ tự Danh Mục Cấp Bậc (thấp đến cao, xếp bằng nút ↑ ↓); chưa khai Cấp Bậc thì coi là vượt cấp. Gán cho người khác không so cấp.' },
      { label: 'Không tự đổi Chức Vụ chính thức của mình (từ v33.27)', text: 'kể cả quản trị viên. Nút Gán/Đổi Chức Vụ ở hồ sơ của mình bị khoá, gán hàng loạt bằng Excel bỏ qua dòng của mình; nhờ người khác trong Nhân Sự đổi giúp.' },
      { label: 'Hợp Đồng Của Tôi (từ v33.27)', text: 'ở "👤 Hồ Sơ Của Tôi", nhân viên xem hợp đồng, lương cơ bản, phụ lục và tải tệp của mình; chỉ cần vào được module này, không sửa được, không thấy bản Nháp.' },
      { label: 'Nhân Sự sửa hồ sơ của chính mình (từ v33.24)', text: 'Kỷ luật, Bổ nhiệm/Điều động và Người phụ thuộc chỉ xem; người khác trong Nhân Sự ghi giúp.' },
      { label: 'Người Phụ Thuộc — 7 trường khai thuế TNCN (10/2026)', text: 'mỗi người phụ thuộc có thêm Quốc tịch, Số CMND/Hộ chiếu, Thời gian tính giảm trừ (Từ tháng/Đến tháng), Tháng cắt giảm trừ, Số tiền giảm trừ, Tháng kê khai — đối chiếu mẫu khai giảm trừ gia cảnh thuế TNCN, đều TUỲ CHỌN (để trống vẫn lưu được).' },
    ], right: [
      { label: 'Lịch Sử Thay Đổi & Chỉnh Sửa', text: 'mọi lần tạo mới/sửa hồ sơ (liệt kê đúng field đã đổi) được ghi lại, gộp chung vào "Lịch Sử Nhân Sự" cùng chức vụ/hợp đồng/tái tuyển — luôn sắp mới nhất lên đầu.' },
    ] },
  },
  hrContract: {
    icon: '📝', title: 'Hợp Đồng Lao Động', badge: 'Nhân Sự',
    desc: 'Hợp đồng thử việc tự sinh khi bắt đầu Onboarding, chuyển sang chính thức khi ký kết — tự động chuyển sang đã kết thúc khi hoàn tất thủ tục nghỉ việc, không cần đổi tay.',
    flow: { ariaLabel: 'Quy trình Hợp Đồng Lao Động', chain: [
      { label: 'Thử việc', sub: 'Tự sinh từ Onboarding' },
      { label: 'Ký chính thức', sub: 'Ra quyết định sau thử việc', kind: 'decision' },
      { label: 'Đang hiệu lực', sub: 'Theo dõi hiệu lực', kind: 'approved' },
      { label: 'Đã kết thúc', sub: 'Tự động khi nghỉ việc xong' },
    ], decision: { atIndex: 1, approveLabel: 'Ký', rejectLabel: 'Không đạt/gia hạn thêm', rejectBox: { label: 'Gia hạn thử việc', sub: 'Kéo dài thời gian thử việc' }, loopBackToIndex: 0 } },
    steps: [
      { text: 'Hợp đồng thử việc TỰ SINH ngay khi tạo Onboarding cho nhân viên mới (mục 🧑‍💼 Onboarding / Offboarding) — không cần tạo tay ở đây.' },
      { role: 'Người quản lý hợp đồng', text: 'vào <b>💼 Nhân Sự → 📝 Hợp Đồng Lao Động</b> (sidebar) → bấm <b>"➕ Tạo Hợp Đồng Mới"</b> nếu cần tạo tay (VD hợp đồng không qua Onboarding).' },
      { role: 'Người quản lý hợp đồng', text: 'Nhập Excel hàng loạt — SỬA hợp đồng ACTIVE đã có: bấm <b>"📥 Tải Mẫu"</b>, điền các cột cần đổi theo đúng Mã Nhân Viên, rồi bấm <b>"📤 Nhập Excel"</b> → chọn file → xem trước (dòng lỗi hiện đỏ, dòng trùng Mã Nhân Viên ngay trong file tự bỏ chọn sẵn) → tick/bỏ tick từng dòng muốn áp dụng → bấm xác nhận. Dòng không có hợp đồng ACTIVE khớp Mã Nhân Viên sẽ bị bỏ qua, không tạo mới.' },
      { role: 'Người quản lý hợp đồng', text: 'Nhập Excel TẠO MỚI hàng loạt: bấm <b>"📥 Tải Mẫu Tạo Mới"</b>, điền đủ thông tin hợp đồng cho từng Mã Nhân Viên, rồi bấm <b>"📤 Nhập Excel Tạo Mới"</b> → chọn file → xem trước. Mỗi dòng có hộp chọn hành động riêng: Mã Nhân Viên CHƯA có hợp đồng ACTIVE nào → mặc định "Tạo mới" (có thể đổi sang "Huỷ (bỏ qua)"); Mã Nhân Viên ĐÃ có hợp đồng ACTIVE → mặc định AN TOÀN là "Huỷ (giữ nguyên)", phải tự đổi sang "Ghi đè hợp đồng ACTIVE" nếu thật sự muốn thay thế; dòng trùng Mã Nhân Viên ngay trong file chỉ còn "Huỷ (trùng mã trong file)", không cho chọn tạo (tránh tạo nhầm 2 hợp đồng DRAFT cùng mã do gõ/copy lệch dòng) — sửa lại file để tách dòng nếu vẫn muốn tạo cả hai.' },
      { text: 'Tăng lương THẬT (đổi số dùng để tính Lương hàng tháng): mở hợp đồng ACTIVE của nhân viên → khối "💰 Cập Nhật Lương Cơ Bản" → nhập Lương cơ bản mới → bấm "💾 Lưu Lương Cơ Bản".' },
      { text: 'Ghi nhận thay đổi khác chỉ để LƯU LỊCH SỬ (đổi chức danh, gia hạn, quyết định kèm theo...): thêm 1 dòng phụ lục mới, điền "Ngày áp dụng" (tuỳ chọn)/"Ngày hiệu lực" (bắt buộc) + Giá trị cũ/mới (bật checkbox "💰 Giá trị tiền" nếu là số tiền để tự định dạng). Không tick "Đổi lương cơ bản" thì phần này chỉ để tra cứu.' },
      { text: '<b>Tăng lương theo phụ lục (từ v33.16)</b>: tick <b>"💰 Đổi lương cơ bản"</b> và nhập mức mới. Lương cơ bản tự đổi, áp cho cả tháng có ngày hiệu lực; tháng sau thì chờ tới tháng đó. Người Quản Lý Hợp Đồng nhận thông báo, lịch sử hiện trong hợp đồng. Lương đóng BHXH và phụ cấp vẫn sửa tay.' },
      { text: 'Hợp đồng tự chuyển "Đã kết thúc" khi hoàn tất thủ tục nghỉ việc ở Onboarding/Offboarding và đã hết ngày làm việc cuối — không cần đóng tay.' },
      { role: 'Người quản lý hợp đồng', text: '<b>Gỡ kích hoạt nhầm (từ v33.27)</b>: mở hợp đồng đang hiệu lực, bấm <b>"↩️ Gỡ Kích Hoạt Nhầm"</b> và nhập lý do. Hợp đồng về Nháp, hợp đồng bị nó thay thế hiệu lực trở lại. Kỳ lương đã gửi duyệt có dùng hợp đồng này thì phải mở lại kỳ lương trước. Không gỡ được hợp đồng của chính mình.' },
      { text: '<b>Chấm dứt hợp đồng (từ v33.23)</b>: chọn <b>Ngày làm việc cuối</b>. Ngày sau hôm nay thì chỉ là hẹn, nhân viên làm việc tới hết ngày đó, bấm "Bỏ lịch" nếu đổi ý. Tới hạn thì hồ sơ chuyển "Đã nghỉ", đơn đang chờ và lịch ca sau đó bị huỷ, tài khoản bị khoá, giống Offboarding.' },
    ],
    footer: { left: [
      { label: 'Chấm dứt hợp đồng (12/2026)', text: 'mở hợp đồng → <b>"⛔ Đóng Hợp Đồng (Chấm Dứt)"</b>: Hồ Sơ Nhân Sự tự sang "Đã nghỉ", trừ hồ sơ còn Nháp. Sau đó tra được ở "🔍 Kiểm Tra Nhân Sự Cũ" để tái tuyển.' },
      { label: 'Không hiện ở Báo Cáo chung', text: 'cùng nhóm dữ liệu nhạy cảm với Hồ Sơ Nhân Sự, Lương và Công/Phép — thay vào đó có số liệu tổng hợp trong module con "📊 Báo Cáo" cấp Nhân Sự (hợp đồng mới/gia hạn/sắp hết hạn, tăng lương).' },
      { label: 'Cảnh báo sắp hết hạn', text: 'hợp đồng đang hiệu lực còn ≤30 ngày hiện badge vàng, ≤7 ngày hoặc đã quá hạn hiện badge đỏ — cả ở danh sách lẫn chi tiết hợp đồng.' },
    ], right: [
      { label: 'Phụ lục "Ngày áp dụng" + "Giá trị cũ/mới"', text: '2 mốc thời gian riêng khi bổ sung thay đổi: "Ngày áp dụng" (tuỳ chọn) và "Ngày hiệu lực" (bắt buộc, có thể trễ hơn). Checkbox "💰 Giá trị tiền" (mặc định BẬT) tự định dạng dấu chấm phân cách hàng nghìn cho 2 ô Giá trị cũ/mới khi gõ — tắt khi cần gõ chữ tự do (đổi chức danh...). Danh sách phụ lục luôn sắp mới nhất lên đầu.' },
    ] },
  },
  hrReport: {
    icon: '📊', title: 'Báo Cáo (Nhân Sự)', badge: 'Nhân Sự',
    desc: 'Dashboard brief + 5 báo cáo chi tiết (11/2026, mở rộng theo file mẫu quản lý thủ công của khối Nhân Sự): Tổng Quan (chỉ số nhanh), Theo Tuần, Theo Tháng, Điều Chỉnh Lương, Bổ Nhiệm/Điều Động, Người Phụ Thuộc — mỗi báo cáo chi tiết có nút Xuất Excel riêng. KHÔNG tạo collection mới — vẫn đọc từ Hồ Sơ Nhân Sự + Hợp Đồng Lao Động qua 6 route thống kê riêng (route /reports cũ + 6 route /reports/* mới), chỉ tính lại khi mở màn, không lưu gì thêm.',
    flow: { ariaLabel: 'Quy trình xem Báo Cáo Nhân Sự', chain: [
      { label: 'Chọn sub-tab', sub: 'Tổng Quan / Theo Tuần / Theo Tháng / Điều Chỉnh Lương / Bổ Nhiệm-Điều Động / Người Phụ Thuộc' },
      { label: 'Chọn bộ lọc', sub: 'Khoảng thời gian/tháng/tuần tuỳ sub-tab' },
      { label: 'Xem số liệu hoặc Xuất Excel', sub: 'Tổng Quan chỉ xem brief; 5 báo cáo còn lại có nút Xuất Excel riêng', kind: 'approved' },
    ] },
    steps: [
      { text: 'Vào <b>💼 Nhân Sự ▾ → 📊 Báo Cáo</b> (sidebar — nút này nằm CUỐI CÙNG trong dropdown Nhân Sự; đừng nhầm với mục "📊 Báo Cáo" cấp 1 — module Báo Cáo & Biểu Mẫu dùng chung, đứng riêng trên sidebar) → chọn 1 trong 6 sub-tab ngay đầu màn.' },
      { text: 'Tab <b>"📊 Tổng Quan"</b>: xem ngay các chỉ số brief (không cần bấm gì) — tổng đang làm việc/đang nghỉ phép dài hạn, tách HO/Siêu thị, Cửa hàng/Kho, đang thử việc, chuẩn bị gia nhập, đang bàn giao nghỉ việc, hợp đồng sắp hết hạn và quá hạn chưa xử lý, lượt Bổ Nhiệm/Điều Động đang thử thách. Bảng chi tiết (vào làm/nghỉ việc/tăng lương...) nằm ở các tab con bên cạnh, bấm <b>"🔍 Xem Báo Cáo"</b> sau khi chọn khoảng thời gian.' },
      { text: 'Tab "📊 Tổng Quan" chia thành <b>hàng tab con</b>: Số Liệu Chung / Biến Động Nhân Sự (vào làm, nghỉ việc, tăng lương, đổi chức danh) / Hợp Đồng (sắp hết hạn, gia hạn, theo tình trạng).' },
      { text: 'Tab <b>"📅 Theo Tuần"/"📆 Theo Tháng"/"💰 Điều Chỉnh Lương"/"🔀 Bổ Nhiệm/Điều Động"/"👨‍👩‍👧 Người Phụ Thuộc"</b>: chọn bộ lọc tương ứng → bấm <b>"🔍 Xem"</b> để xem bảng, hoặc <b>"📤 Xuất Excel"</b> để tải về file đầy đủ (không cần bấm Xem trước).' },
    ],
    footer: { left: [
      { label: 'Cần đủ 2 quyền (hoặc 1 quyền xem riêng)', text: 'CẦN CẢ "Quản Lý Hồ Sơ Nhân Sự" LẪN "Quản Lý Hợp Đồng Lao Động" (hoặc admin) — HOẶC quyền riêng "📊 Xem Báo Cáo Nhân Sự" (<code>hrReportView</code>, dành cho người chỉ cần xem/xuất báo cáo, không cần sửa hồ sơ/hợp đồng). Thiếu đủ điều kiện trên sẽ không thấy mục này, vì số liệu gộp cả 2 nguồn dữ liệu nhạy cảm (kể cả tăng lương).' },
    ], right: [
      { label: 'Không phải báo cáo tổng hợp chung', text: 'tách biệt hoàn toàn khỏi màn "📊 Báo Cáo" (module Báo Cáo & Biểu Mẫu dùng chung) — dữ liệu nhân sự cực nhạy cảm nên có route + màn hình thống kê RIÊNG, gác đúng quyền của module Nhân Sự.' },
      { label: 'Ngày vào làm, ngày nghỉ việc lấy ở đâu', text: 'ngày vào: "Ngày vào HCRC" trên hồ sơ, không có thì hợp đồng đầu tiên, rồi tới ngày bắt đầu Onboarding. Ngày nghỉ: ngày làm việc cuối cùng ở Offboarding, không có thì ngày chấm dứt hợp đồng. Thiếu ngày thì người đó nằm trong danh sách "thiếu ngày" dưới bảng và chưa tính vào quân số.' },
      { label: 'Vào lại, ký tiếp', text: 'nghỉ rồi vào lại tính là một lần vào làm mới, ghi "(vào lại)". Hợp đồng chỉ là ký tiếp khi trước đó đã có hợp đồng trong cùng lần làm việc, hoặc Nhân Sự khai từ lần gia hạn thứ 2.' },
      { label: 'Điều Chỉnh Lương chưa tách từng khoản', text: 'hệ thống ghi mỗi lần điều chỉnh dạng "1 loại thay đổi + giá trị cũ/mới" (qua Phụ Lục Hợp Đồng) — KHÔNG tách riêng lương CB/thưởng/phụ cấp như file Excel quản lý tay cũ.' },
    ] },
  },
  hrAudit: {
    icon: '🔍', title: 'Audit Nhân Sự', badge: 'Nhân Sự',
    desc: 'Từ 11/2026, theo yêu cầu người dùng — quét chủ động 4 nhóm điểm cần rà soát trong Hồ Sơ Nhân Sự + Hợp Đồng Lao Động: hồ sơ còn ở trạng thái Nháp tồn đọng quá lâu, hồ sơ đang ACTIVE nhưng thiếu/chưa kích hoạt hợp đồng tương ứng, hợp đồng đã hết hạn nhưng chưa xử lý (hoặc sắp hết hạn), và hồ sơ ACTIVE còn thiếu thông tin quan trọng (CCCD, SĐT, địa chỉ, số tài khoản ngân hàng...). KHÁC 3 audit ở Hệ Thống → Quản Trị (Quy Trình/Người Dùng/Hệ Thống, chỉ admin xem được): màn này sống ngay trong module Nhân Sự, mở cho người có quyền quản lý/xem Hồ Sơ hoặc Hợp Đồng hoặc Báo Cáo Nhân Sự, không bắt buộc phải là Quản Trị Viên.',
    flow: { ariaLabel: 'Quy trình quét + xử lý', chain: [
      { label: 'Quét (tự bấm hoặc tự động hằng ngày)', sub: 'Đọc Hồ Sơ Nhân Sự + Hợp Đồng Lao Động' },
      { label: 'Liệt kê từng phát hiện', sub: 'NGHIÊM TRỌNG / CẢNH BÁO' },
      { label: '3 kênh báo: màn quét + thẻ Dashboard + Email', sub: 'Chỉ khi có thay đổi thật', kind: 'approved' },
    ] },
    steps: [
      { text: 'Vào <b>💼 Nhân Sự ▾ → 🔍 Audit Nhân Sự</b> (sidebar).' },
      { text: 'Bấm <b>"🔄 Quét Ngay"</b> — danh sách phát hiện hiện ngay dưới, sắp xếp NGHIÊM TRỌNG lên đầu.' },
      { text: '<b>NGHIÊM TRỌNG</b> (đỏ) = hồ sơ ACTIVE thiếu hẳn hợp đồng/không có hợp đồng nào đang hiệu lực, hợp đồng đã hết hạn (endDate đã qua) nhưng vẫn ghi ACTIVE, hoặc hồ sơ ACTIVE thiếu CCCD/CMND. <b>CẢNH BÁO</b> (vàng) = hồ sơ Nháp tồn đọng quá lâu, hợp đồng gần nhất còn Nháp chưa kích hoạt, hợp đồng sắp hết hạn, hoặc hồ sơ thiếu các thông tin khác (SĐT, địa chỉ, số tài khoản ngân hàng, mã số thuế, số BHXH).' },
      { text: 'Đổi ngưỡng <b>"hồ sơ Nháp tồn đọng"</b>/<b>"hợp đồng sắp hết hạn"</b> (mặc định 30 ngày mỗi ngưỡng) ngay trên màn — đổi xong tự lưu, áp dụng từ lần quét kế tiếp.' },
      { text: 'Tick <b>"📧 Tự động quét hằng ngày + gửi email khi có thay đổi"</b> — CHỈ gửi email cho người có quyền quản lý Hồ Sơ/Hợp Đồng (+ admin) khi danh sách phát hiện THỰC SỰ thay đổi, không spam lặp lại.' },
    ],
    footer: { left: [
      { label: 'Song song với nhắc hạn hợp đồng đã có', text: 'mục "hợp đồng sắp hết hạn" ở đây cho xem TRỰC TIẾP danh sách, không thay thế job nhắc email trước hạn đã có sẵn (jobs/laborContractExpiryReminder.js, 60/45/30 ngày) — 2 cơ chế bổ sung cho nhau.' },
      { label: 'Hồ sơ Nháp bị Hủy KHÔNG bị báo nhầm', text: 'hồ sơ ứng viên đã chủ động "Hủy" ở hàng đợi Onboarding (coi như không nhận việc) cố ý giữ Nháp mãi để phục vụ báo cáo sau này — không tính vào mục "Nháp tồn đọng".' },
    ], right: [
      { label: 'Không bắt buộc admin', text: 'khác 3 audit ở Hệ Thống → Quản Trị — bất kỳ ai có quyền quản lý/xem Hồ Sơ hoặc Hợp Đồng hoặc Báo Cáo Nhân Sự đều xem được, admin vẫn luôn xem được như mọi màn khác.' },
    ] },
  },
  hrAttendance: {
    icon: '⏱️', title: 'Công / Phép', badge: 'Nhân Sự',
    desc: 'Bảng công lấy từ máy chấm công, giải trình ngày công bất thường, đơn nghỉ phép, làm thêm giờ và nghỉ bù, phân ca và đổi ca. Khối văn phòng (HO) tính theo giờ hành chính, siêu thị tính theo ca đã phân. Kết quả là ngày công đưa sang Bảng Lương.',
    flow: { ariaLabel: 'Quy trình Công/Phép', chain: [
      { label: 'Khai báo', sub: 'Mã Điểm, giờ hành chính, mẫu ca, phân ca' },
      { label: 'Lấy giờ chấm', sub: 'Tự động 10 phút một lần' },
      { label: 'Bảng công', sub: 'Đủ công, muộn, sớm, thiếu giờ, vắng' },
      { label: 'Giải trình / đơn nghỉ', sub: 'Quản lý (một hoặc nhiều bước), rồi Nhân Sự', kind: 'decision' },
      { label: 'Bảng lương', sub: 'Lấy ngày công, nghỉ không lương', kind: 'approved' },
    ], decision: { atIndex: 3, rejectBox: { label: 'Bị từ chối', sub: 'Sửa rồi gửi lại nếu còn hạn' }, loopBackToIndex: 2 } },
    steps: [
      { role: 'Quản Trị Viên', text: 'nối máy chấm công (làm một lần): khai mã ở <b>Hệ Thống → Quản Lý Danh Mục</b> (Mã Điểm của siêu thị, <b>"🏢 Địa Điểm HO"</b>) rồi đưa mã cho đối tác khai trên máy. Sau đó vào Công &amp; Phép → <b>"⚙️ Cấu Hình"</b> → <b>"🔗 Máy Chấm Công"</b> → điền kết nối → Kiểm Tra Kết Nối → tick Tự động lấy → Lưu.' },
      { role: 'Nhân Sự', text: 'tab <b>"🛠️ Quản Lý"</b> (việc hằng ngày): <b>Bảng Công</b> (xem toàn công ty, sửa hoặc bổ sung công, xuất Excel) / <b>Chốt Làm Thêm</b> / <b>Nghỉ Phép &amp; Nghỉ Bù</b> / <b>Quỹ Nghỉ Bù</b> / <b>Lượt Chấm Gốc</b> / <b>Cảnh Báo Sửa Công</b>. Tab <b>"⚙️ Cấu Hình"</b> (khai một lần, ít đổi): <b>Giờ Hành Chính &amp; Ngày Lễ</b> (kèm số phút được phép muộn, hạn giải trình, 📅 Làm Thứ 7) / <b>Mẫu Ca</b> / <b>Quy Định Phép</b> / <b>Loại Nghỉ</b> / <b>Quy Trình Duyệt</b> / <b>Hệ Số Làm Thêm</b> / <b>Máy Chấm Công</b>.' },
      { role: 'Nhân Sự', text: 'chọn ai duyệt (làm một lần): Cấu Hình → <b>"✅ Quy Trình Duyệt"</b> → <b>"➕ Thêm Phòng"</b> (chọn nhiều phòng, gắn chức danh như Trưởng phòng hoặc chọn người; cần nhiều cấp thì bấm <b>"➕ Thêm Bước"</b>) → <b>"➕ Thêm Chức Danh"</b> nếu mọi người cùng chức danh do một người duyệt (mọi nơi hoặc vài phòng, siêu thị) → <b>"➕ Thêm Người"</b> cho trường hợp riêng → mở tab <b>"🔎 Kiểm Tra"</b> xem còn ai chưa có người duyệt, và gõ tên một người để xem phiếu của họ sẽ do ai duyệt.' },
      { role: 'Nhân Sự', text: '(từ v33.74) khai người duyệt cho nhiều nhân viên bằng Excel: Quy Trình Duyệt → Khối Văn Phòng hoặc Siêu Thị → mục Theo Người → <b>"⬇️ Tải Mẫu"</b>, ghi mã nhân viên của người duyệt vào Bước 1, Bước 2..., rồi <b>"📤 Nhập File"</b>. Xem trước phần thêm, sửa, lỗi rồi mới bấm Lưu. Dòng để trống thì giữ nguyên.' },
      { role: 'Nhân Sự', text: '(từ v33.92) đơn nghỉ trên 3 ngày cần thêm cấp duyệt: Quy Trình Duyệt → tab <b>"📅 Nghỉ Dài Ngày"</b> → chọn người duyệt thêm cho khối văn phòng, mọi siêu thị, hoặc bấm <b>"➕ Phòng Riêng"</b>, <b>"➕ Siêu Thị Riêng"</b>. Mốc 3 ngày sửa được. Chưa chọn ai thì đơn dài ngày vẫn theo quy trình thường.' },
      { role: 'Nhân Sự', text: '(từ v33.93) khai ngày lễ: Cấu Hình → <b>"🎉 Ngày Lễ"</b> → <b>"➕ Thêm Ngày Lễ"</b>. Tích <b>Áp dụng hằng năm</b> thì chỉ chọn ngày, tháng (30/04, 01/05, 02/09...), không phải khai lại mỗi năm. Không tích thì chọn đủ năm, dùng cho Tết Âm lịch, Giỗ Tổ và ngày nghỉ bổ sung.' },
      { role: 'Quản lý siêu thị', text: 'tab <b>"📅 Phân Ca Siêu Thị"</b> → tab con <b>"📅 Lịch Phân Ca"</b> → <b>"➕ Phân Ca Mới"</b>. Nên phân ca trước ngày làm: ngày chưa phân ca vẫn ghi giờ chấm nhưng không xét được đi muộn, về sớm hay vắng.' },
      { role: 'Giám đốc siêu thị', text: 'phân ca cho cả siêu thị bằng Excel (cần quyền <b>"Up Lịch Phân Ca Bằng File"</b>): tab con "📅 Lịch Phân Ca" → chọn Từ Ngày, Đến Ngày → <b>"⬇️ Tải Mẫu"</b> → điền mã ca trong Excel → <b>"📤 Up Lịch Từ File"</b> → xem trước → <b>"✅ Xác Nhận"</b>. Các kỳ sau bấm <b>"📥 Xuất File"</b> để lấy lại lịch đã có, gõ lại ngày đầu tiên rồi up.' },
      { role: 'Nhân viên', text: 'vào <b>💼 Nhân Sự → ⏱️ Công &amp; Phép</b> → tab <b>"🙋 Của Tôi"</b> → <b>"📋 Bảng Công &amp; Giải Trình"</b>: xem giờ đến, giờ về, tình trạng từng ngày. Ngày đi muộn, về sớm, thiếu giờ hoặc vắng thì chọn ở cột <b>Lý Do</b> và gõ ở cột <b>Giải Thích Chi Tiết</b> của ngày đó, hệ thống tự lưu (chưa gửi đi). Ngày vắng chọn được cả loại nghỉ như ở đơn nghỉ phép. Điền xong các ngày thì bấm <b>"📨 Gửi Duyệt"</b> một lần. Còn chờ duyệt thì sửa lại được.' },
      { role: 'Nhân viên', text: 'xin nghỉ: bấm <b>"📝 Đăng Ký Nghỉ"</b>, một form cho mọi loại → chọn <b>Phép năm / Nghỉ bù / Không lương / Việc riêng / Ốm, con ốm / Thai sản</b> (việc riêng, ốm, thai sản chọn thêm trường hợp) → chọn <b>Cả ngày / Nửa ngày / Theo giờ</b> → chọn ngày, form báo ngay đơn này trừ bao nhiêu → gửi. Bấm "🔍 Xem Quy Trình" để xem ai sẽ duyệt phiếu của mình. Giấy tờ (giấy nghỉ hưởng BHXH...) kèm lúc nộp hoặc bấm "📎 Thêm Giấy Tờ" sau. Danh sách đơn hiện đang chờ ai, những bước nào đã duyệt. Nhân viên theo ca còn có đơn <b>"Xin Đổi Ca"</b>.' },
      { role: 'Nhân Sự', text: 'tìm và in đơn nghỉ để lưu hồ sơ: tab <b>"🛠️ Quản Lý"</b> → <b>"📄 Đơn Nghỉ"</b> → lọc theo ngày, đơn vị, nhân viên → bấm <b>🖨️ In Phiếu</b> hoặc tick nhiều đơn rồi bấm <b>In Các Đơn Đã Chọn</b>. Phiếu có chữ ký điện tử của người duyệt.' },
      { role: 'Nhân viên', text: 'làm thêm giờ: tab <b>"🙋 Của Tôi"</b> → <b>"⏱️ Làm Thêm"</b> → chọn loại (<b>Làm thêm thường</b> hoặc <b>Làm thêm kiểm kê</b>), ngày, giờ, nghỉ giữa giờ, lý do → xem trước số giờ tính lương và cộng nghỉ bù → <b>"Gửi Đơn"</b>. Đơn chuyển tới người duyệt theo Quy Trình Duyệt. Bấm <b>"🖨️ In Phiếu"</b> để in.' },
      { role: 'Quản lý duyệt', text: 'vào tab <b>"✅ Duyệt Phép &amp; Giải Trình"</b>, gồm ba tab con: <b>Đơn Nghỉ Phép</b>, <b>Giải Trình, Đi Muộn Về Sớm</b>, <b>Đơn Làm Thêm</b> → Duyệt hoặc Từ Chối. Giải trình công: bấm <b>📂 Mở Bảng Công</b> của từng người, tích từng ngày hoặc tích ô Phê Duyệt ở đầu cột để chọn tất cả, rồi bấm Phê Duyệt, Yêu Cầu Bổ Sung hoặc Từ Chối. Duyệt xong phiếu tự chuyển bước sau, hết các bước quản lý thì tới Nhân Sự. Ai được chọn trong Quy Trình Duyệt thì tự thấy tab này, không cần cấp quyền thêm. Có phiếu mới thì báo ở chuông.' },
      { role: 'Quản lý duyệt, Nhân Sự', text: '(từ v33.74) duyệt nhiều đơn: ở <b>Đơn Nghỉ Phép</b> hoặc <b>Đơn Làm Thêm</b>, tích các đơn (hoặc tích ô đầu bảng để chọn hết), bấm <b>"✅ Duyệt ... Đơn Đã Chọn"</b>, xem lại danh sách rồi xác nhận. Mỗi lần tối đa 50 đơn. Từ chối, yêu cầu bổ sung, duyệt thay và đổi ngày tính nghỉ vẫn làm ở từng đơn.' },
      { role: 'Nhân Sự', text: 'sau ngày làm thêm: <b>"⏱️ Chốt Làm Thêm"</b> → xem giờ máy chấm công và giờ được tính → kiểm loại làm thêm và cách chốt của từng đơn (mặc định <b>Lương + Nghỉ bù</b>, đổi được sang Chỉ tính lương, Chỉ nghỉ bù, Cộng phép) → bấm <b>"✅ Chốt"</b>, hoặc tick nhiều đơn rồi <b>"✅ Chốt Các Đơn Đã Chọn"</b>, hoặc từ chối. Máy thiếu giờ chấm thì bấm "✍️ Sửa Giờ".' },
      { role: 'Nhân Sự', text: 'duyệt bước cuối cũng ở tab đó. Mặc định chỉ hiện phiếu đã qua hết các bước quản lý. Quản lý vắng thì tick <b>"Hiện cả phiếu đang chờ quản lý duyệt"</b> rồi bấm <b>"Duyệt Thay"</b>.' },
      { role: 'Người duyệt đổi ca', text: 'yêu cầu đổi ca nằm ở tab "📅 Phân Ca Siêu Thị" → tab con <b>"🔄 Yêu Cầu Đổi Ca"</b> (có số đang chờ).' },
      { role: 'Nhân Sự', text: 'trước khi tính lương: mở Bảng Công, lọc ngày còn cần giải trình hoặc quá hạn, xử lý xong rồi mới Chốt kỳ lương. Chốt rồi thì ngày công của tháng đó không sửa, không giải trình và không duyệt đơn nghỉ được nữa (trừ nghỉ theo giờ).' },
    ],
    footer: { left: [
      { label: 'Lấy giờ từ máy chấm công', text: '10 phút một lần, lấy thẳng từ cơ sở dữ liệu của đối tác. Lần chấm đầu trong ngày là giờ đến, lần cuối là giờ về; các lần bấm cách nhau dưới 10 phút tính là một. Mất kết nối thì khi có lại hệ thống tự lấy bù. Bấm <b>Đồng Bộ Ngay</b> để lấy lại 31 ngày, dùng sau khi sửa mã hoặc bổ sung phân ca. Lượt không khớp Mã Nhân Viên hoặc Mã Điểm được liệt kê ở "🔗 Máy Chấm Công". Khối "🔑 API Key" ở màn đó chỉ dùng cho loại máy tự gửi dữ liệu qua API; cách này chưa hỗ trợ ca đêm và ca gãy.' },
      { label: 'Tình trạng ngày công', text: '<b>Đủ công</b>; <b>Đi muộn</b> (quá giờ vào cộng số phút được phép; siêu thị không có phút được phép); <b>Về sớm</b>; <b>Thiếu giờ đến / giờ về</b>; <b>Vắng</b>. Ngày có đơn nghỉ đã duyệt thì hiện loại nghỉ, cột Giải Trình tự điền. Đơn nghỉ theo giờ đã duyệt phủ đúng khoảng muộn hoặc sớm thì không bị tính.' },
      { label: 'Khi nào báo vắng', text: 'chỉ khi ngày đó phải đi làm, đã qua hết ca, đã lấy trọn dữ liệu và máy ở nơi làm việc đó có hoạt động. Siêu thị nào máy mất mạng cả ngày thì chưa báo vắng ở đó. Ngày lễ, ngày chưa phân ca, trước ngày vào làm thì không báo.' },
      { label: 'Phép và nghỉ bù theo tháng', text: 'Của Tôi → Nghỉ Phép có bảng từng tháng: đã nghỉ bao nhiêu ngày phép, bao nhiêu giờ nghỉ bù, đang chờ duyệt, nghỉ ngày nào, kèm số còn lại. Nhân Sự xem của từng người ở Quản Lý → Nghỉ Phép & Nghỉ Bù, nút Theo tháng.' },
      { label: 'Tài khoản chưa liên kết hồ sơ nhân sự', text: 'từ v33.84 vẫn dùng Công & Phép và KPI như thường. Tên đăng nhập là mã nhân viên (bl533) thì dùng luôn mã đó; tên khác thì mã tạm là TK- kèm tên đăng nhập. Nhân Sự liên kết hồ sơ xong, dữ liệu đã nhập tự chuyển sang mã thật. Riêng Lương, Hợp Đồng và quỹ phép năm tự tính vẫn cần hồ sơ.' },
      { label: 'Hạn giải trình theo tháng (từ v33.26)', text: 'ngày công tháng nào giải trình trong tháng đó, và đến hết ngày 3 của tháng sau; quá ngày đó thì không giải trình được nữa. Nhân Sự đổi ngày ở <b>⚙️ Cấu Hình → Giờ Hành Chính</b>, ô <b>Hạn giải trình: ngày mấy hàng tháng</b>. Ở <b>🙋 Của Tôi → Bảng Công & Giải Trình</b> có lịch đủ ngày trong tháng, ngày cần giải trình màu đỏ, bấm vào là tới ô nhập của ngày đó. Dùng ◀ ▶ để xem lại tháng khác; tháng đã hết hạn hoặc đã chốt lương thì chỉ xem.' },
      { label: 'Gửi duyệt một lần (từ v33.29)', text: 'giải trình gõ trong bảng được tự lưu, quản lý chưa thấy; bấm <b>📨 Gửi Duyệt</b> thì mọi ngày đã điền gửi đi một lần, quản lý nhận một thông báo. Còn ngày chưa điền thì hệ thống hỏi lại nhưng vẫn cho gửi, ngày còn lại điền và gửi bổ sung khi còn hạn. Quản lý mở bảng công cả tháng của từng người, tích ngày cần xử lý rồi bấm <b>✅ Phê Duyệt</b>, <b>📝 Yêu Cầu Bổ Sung</b> hoặc <b>⛔ Từ Chối</b> (hai nút sau phải ghi lý do). Ý kiến ghi từng ngày, nhân viên đọc được. Ngày vắng chọn loại nghỉ thì lúc gửi hệ thống nộp thành đơn nghỉ, duyệt ở tab Đơn Nghỉ Phép. Ngày đang có đơn khác chờ duyệt hoặc có tình trạng mới sau lúc điền thì chưa gửi, hệ thống báo rõ. <b>Điền mà không gửi thì hết hạn vẫn tính là chưa giải trình.</b>' },
      { label: 'Nhắc giải trình (từ v33.12)', text: 'từ 08:00 mỗi sáng, ai có ngày đi muộn, về sớm, thiếu giờ chấm hoặc vắng chưa có đơn sẽ nhận thông báo ghi rõ ngày, số phút và hạn giải trình; được nhắc lại vào ngày cuối của hạn. Tắt, bật ở <b>⚙️ Cấu Hình → Giờ Hành Chính</b>.' },
      { label: 'Đăng ký trước đi muộn, về sớm (từ v33.09)', text: 'ở <b>🙋 Của Tôi</b> bấm <b>⏰ Đi Muộn, Về Sớm</b>, chọn ngày (tối đa 31 ngày tới), giờ sẽ đến hoặc giờ sẽ về, ghi lý do. Duyệt chung quy trình với giải trình công. Được duyệt thì tới ngày đó Bảng Công tự điền giải trình; đến muộn hơn hoặc về sớm hơn giờ đã đăng ký thì vẫn phải giải trình. Đơn nghỉ phép, nghỉ bù đã duyệt cũng tự điền. Phần tự điền vẫn sửa tay được bằng nút <b>Sửa Giải Trình</b> trong hạn giải trình.' },
      { label: 'Duyệt giải trình thì tính công thế nào', text: '<b>Quên chấm công</b>: điền giờ nhân viên khai và tính <b>đủ công</b> ngày đó; muộn hoặc sớm vẫn hiện theo giờ khai. <b>Công tác ngoài</b> của ngày vắng: tính một ngày công tác. <b>Đi muộn, về sớm, nghỉ đột xuất, lý do khác</b>: chỉ ghi nhận lý do, không thêm công. Giờ Nhân Sự sửa tay hoặc do duyệt giải trình thì lượt lấy sau không ghi đè.' },
      { label: 'Ca đêm và ca gãy', text: '<b>Ca đêm</b> (giờ kết thúc nhỏ hơn giờ bắt đầu): giờ về sáng hôm sau tính cho ngày bắt đầu ca. Ca tan từ 21:00 tới 00:00 mà chấm về sau nửa đêm vẫn tính cho ca đó. <b>Ca gãy</b>: tick khi tạo mẫu ca, nhập giờ buổi 2, chọn chấm <b>4 lần</b> (xét muộn, sớm, thiếu giờ từng buổi) hoặc <b>2 lần</b> (chỉ xét đầu và cuối ngày). Giờ làm không tính khoảng nghỉ giữa hai buổi. Phân ca bổ sung sau thì bấm Đồng Bộ Ngay để tính lại. Bảng lương chưa cộng phụ cấp làm đêm.' },
      { label: 'Làm thứ 7 khối văn phòng', text: 'khai ở Cấu Hình → <b>"📅 Làm Thứ 7"</b>. Mỗi nhóm gồm các phòng ban (hoặc toàn khối HO), giờ làm, tính 0,5 hoặc 1 công, hằng tuần hoặc cách tuần, ngày áp dụng, công chuẩn tháng riêng nếu cần. Phòng ban không thuộc nhóm nào thì nghỉ thứ 7. Số công này dùng cho bảng lương và số ngày phép bị trừ khi nghỉ đúng thứ 7. Muốn đổi mức từ một ngày nào đó: nhập "Đến ngày" cho nhóm cũ rồi thêm nhóm mới, không xoá nhóm cũ. Công chuẩn tháng riêng là mẫu số tính lương nên chỉ người có quyền Quản Lý Lương khai hoặc đổi được.' },
    ], right: [
      { label: 'Yêu Cầu Bổ Sung / Từ Chối (từ v33.05)', text: 'mọi bước duyệt đơn nghỉ, làm thêm, đổi ca, giải trình công đều có hai nút này, cả ở quản lý và Nhân Sự. Đơn được yêu cầu bổ sung vẫn chờ đúng bước đó; nhân viên bấm <b>📝 Bổ Sung</b> để trả lời (giải trình công thì sửa và gửi lại). Từ chối bắt buộc ghi lý do.' },
      { label: 'Lượt chấm gốc', text: 'mỗi lần lấy, hệ thống lưu luôn <b>từng lượt chấm</b> vào cơ sở dữ liệu của HWS, kể cả lượt chưa khớp mã. Đối tác xoá dữ liệu cũ thì ở đây vẫn còn. Xem, lọc và xuất Excel ở tab 🛠️ Quản Lý → <b>"🧾 Lượt Chấm Gốc"</b> (Quản Lý Công/Phép và Quản Trị Viên). Tên nhân viên và nơi chấm ghép theo mã đang khai ở HWS; khai mã khớp với máy chấm công là dòng cũ hiện đúng tên. Đối tác sửa một mã đã gửi sai thì cả dòng cũ và dòng mới đều còn. Muốn có dữ liệu cũ thì Quản Trị Viên điền <b>"Lưu Lượt Chấm Cũ Từ Ngày"</b> ở Máy Chấm Công, hệ thống tự lấy lùi dần. Dữ liệu cũ chỉ để tra cứu, không tính lại công và lương.' },
      { label: 'Up lịch phân ca bằng file', text: 'Khoảng ngày tuỳ chọn, 1 tuần hay nhiều tháng đều được (tối đa 366 ngày một file). Mỗi dòng một nhân viên, mỗi cột một ngày, ô ghi <b>Mã Ca</b>; ghi <b>OFF</b> là nghỉ, bỏ ca đang có; <b>để trống</b> là giữ nguyên. File xuất ra có thể dùng lại cho kỳ khác: gõ lại ngày ở ô <b>C1</b>, các ngày sau tự đổi theo, nên chọn ngày cùng thứ; ô màu cam là ngày nghỉ phép hoặc ca đã ngừng dùng, cần tự điền ca. Up xong chưa ghi ngay, phải xem trước rồi bấm Xác Nhận. Hệ thống bỏ qua và báo rõ: ngày đã có đơn nghỉ được duyệt, ca đã đổi, ca ở siêu thị khác, kỳ lương đã chốt. File chỉ để phân ca, nghỉ phép thì nhân viên vẫn nộp đơn. Nhân Sự phải khai Mẫu Ca trước.' },
      { label: 'Tự động phân ca (từ v33.32)', text: 'ở <b>Lịch Trực/Ca → ✨ Tự Động Phân Ca</b>: khai số người cần mỗi ca theo vị trí và các tiêu chí → hệ thống xếp ra <b>bản nháp</b> nhân viên chưa thấy → bấm ô để sửa, <b>🔍 Kiểm Tra</b> để xem lỗi kèm gợi ý → <b>✅ Lưu &amp; Sử Dụng</b>. Giám đốc siêu thị, cửa hàng trưởng chọn "Phân ca riêng" nếu muốn một ca cố định và ngày nghỉ cố định.' },
      { label: 'Mẫu ca theo siêu thị (từ v33.32)', text: 'chỉ Nhân Sự tạo, sửa ở <b>Cấu Hình → Mẫu Ca</b>, chọn áp dụng cho toàn bộ hoặc một vài siêu thị. Siêu thị có ca riêng thì chỉ dùng ca riêng, ca chung tự loại trừ.' },
      { label: 'Ký hiệu ngày nghỉ trên lịch ca', text: '<b>OFF</b> nghỉ tuần, <b>P</b> phép năm, <b>B</b> nghỉ bù, <b>R</b> việc riêng, <b>KL</b> không lương, <b>Ô</b> ốm, <b>TS</b> thai sản, <b>½</b> nghỉ nửa ngày hoặc theo giờ. Chú thích có ngay dưới bảng.' },
      { label: 'Quyền up lịch', text: '"📤 Up Lịch Phân Ca Bằng File" (<code>hrShiftRosterImport</code>) cấp riêng cho từng giám đốc siêu thị ở Hệ Thống → Phân Quyền, chỉ up được cho <b>đúng siêu thị của mình</b>. Quyền "Lập Lịch Phân Ca" (<code>hrShiftRosterManage</code>) chỉ để phân và huỷ từng ca, không up được file. Quản Lý Công/Phép và Quản Trị Viên up được cho mọi siêu thị.' },
      { label: 'Loại nghỉ và tiền lương', text: '<b>Phép năm</b> trừ quỹ phép, <b>nghỉ bù</b> trừ quỹ nghỉ bù, đều hưởng lương. <b>Không lương</b> không trừ phép, trừ lương. <b>Việc riêng</b>: bản thân kết hôn 3 ngày, con kết hôn 1 ngày, tang cha mẹ, vợ, chồng, con 3 ngày hưởng nguyên lương; ông bà, anh chị em ruột mất hoặc cha mẹ, anh chị em ruột kết hôn 1 ngày không lương. <b>Ốm, chăm con ốm, thai sản</b>: BHXH chi trả, công ty không tính lương ngày đó. Tai nạn lao động đang điều trị: công ty trả. Nhân Sự sửa số ngày, ai trả lương, thêm loại mới ở Cấu Hình → <b>🗂️ Loại Nghỉ</b>; áp dụng cho đơn nộp sau đó.' },
      { label: 'Nghỉ nửa ngày, theo giờ', text: 'Nửa ngày trừ 0,5 ngày (nghỉ bù trừ số giờ của nửa buổi). Văn phòng theo buổi sáng, chiều; siêu thị theo nửa ca đầu, nửa ca sau của ca ngày đó, chưa phân ca thì chọn Theo giờ. Theo giờ ít nhất 1 giờ, mỗi nấc 30 phút, giờ nghỉ trưa không tính; 2 giờ là 0,25 ngày. Bảng công tự hiểu: nghỉ sáng thì vào đúng đầu giờ chiều không tính muộn. Nghỉ ốm, việc riêng, thai sản chỉ tính ngày phải đi làm.' },
      { label: 'Các bước duyệt', text: 'mọi phiếu nghỉ phép, giải trình, làm thêm qua <b>quản lý</b> (một hoặc nhiều bước, tối đa 6) rồi <b>Nhân Sự</b> (người có quyền Quản Lý Công/Phép). Bật/tắt từng phần ở Quy Trình Duyệt, mặc định bật cả hai; làm thêm luôn có bước Nhân Sự vì phải chốt giờ. Chưa qua bước cuối thì <b>chưa trừ phép vào phần đã nghỉ, chưa sửa ngày công</b>. Từ chối ở bước nào cũng kết thúc phiếu. Bật/tắt bước áp dụng cho phiếu nộp sau đó; đổi người duyệt áp dụng ngay cho cả phiếu đang chờ.' },
      { label: 'Nghỉ dài ngày (từ v33.92)', text: 'đơn nghỉ <b>trên 3 ngày</b> (mốc cấu hình được, tính theo ngày làm việc bị trừ) đi hết các bước quản lý, qua thêm <b>cấp duyệt nghỉ dài ngày</b>, rồi tới Nhân Sự. Đơn từ 3 ngày trở xuống theo quy trình thường. Từ v33.93, các đơn nghỉ liền nhau (kể cả qua cuối tuần, ngày lễ) được <b>cộng lại</b> để xét mốc, đơn nộp sau phải qua cấp duyệt thêm. Đổi mốc không đổi nhánh của đơn đã nộp.' },
      { label: 'Ai duyệt', text: 'xét lần lượt: <b>theo người</b> → <b>theo chức danh</b> (từ v33.34; dòng chỉ rõ phòng hoặc siêu thị xét trước dòng áp dụng mọi nơi) → <b>theo phòng</b> → siêu thị thì <b>Giám đốc siêu thị, Cửa hàng trưởng</b> cùng siêu thị (sửa ở dòng Tất cả). Người đã tách riêng cho người khác duyệt (ví dụ phó phòng) thì trưởng phòng không thấy và không duyệt phiếu của người đó nữa. Gắn chức danh thì đổi trưởng phòng không phải sửa cấu hình. Một bước chọn nhiều người thì một người duyệt là được. Bước đã khai mà không còn ai duyệt thì nhân viên <b>chưa gửi được phiếu</b> cho tới khi bước đó có người (từ v33.21); phòng chưa khai gì thì phiếu chuyển thẳng Nhân Sự. Người duyệt nằm trong chuỗi thì phiếu của chính họ bắt đầu từ bước sau. Không ai tự duyệt phiếu của mình. Cấu hình này không phụ thuộc Cơ Cấu Tổ Chức.' },
      { label: 'Người duyệt đã nghỉ (từ v33.19)', text: 'tài khoản bị khoá hoặc xoá thì quản trị viên nhận thông báo trong 10 phút, ghi rõ phòng nào, bước nào. Từ v33.21, bước không còn ai duyệt thì <b>chặn gửi phiếu mới</b> cho tới khi khai thêm người; nhân viên thấy rõ bước nào thiếu ai. Phiếu đã gửi từ trước vẫn đi tiếp.' },
      { label: 'Duyệt đổi ca', text: 'quản lý của người xin đổi theo Quy Trình Duyệt (siêu thị mặc định là Giám đốc siêu thị, Cửa hàng trưởng), không cần cấp quyền; hoặc Quản Lý Công/Phép. Từ v33.28 bỏ quyền Duyệt Đổi Ca và quyền Duyệt Đơn Nghỉ Phép: có tên trong Quy Trình Duyệt thì được duyệt, không có thì không. Một người duyệt là xong. Không tự duyệt yêu cầu liên quan đến mình.' },
      { label: 'Làm thêm: tính giờ thế nào', text: 'Giờ được tính là phần trùng giữa giờ đăng ký và giờ máy chấm công, trừ giờ làm theo ca; ở lại quá giờ đăng ký không tự tính thêm. Số lượt chấm bị lẻ thì tính theo cách ít giờ nhất và cảnh báo, Nhân Sự kiểm lại hoặc bấm Sửa Giờ. Không ai tự chốt đơn của mình.' },
      { label: 'Hệ số làm thêm', text: 'khai ở Cấu Hình → <b>"📐 Hệ Số Làm Thêm"</b>. Mặc định: ngày lễ ×3; thứ 7, chủ nhật, ngày nghỉ ×2; ngày thường ×1,5; sau 22:00 ngày thường ×2. Siêu thị mặc định chỉ tính ngày nghỉ khi hôm đó không có ca, đổi được ở ô "Siêu Thị: Thứ 7, Chủ Nhật Có Ca". Quá 40 giờ một tháng hoặc 200 giờ một năm thì cảnh báo, không chặn. Đơn đã chốt giữ nguyên hệ số lúc chốt.' },
      { label: 'Chọn nghỉ phép, nghỉ bù ngay trong giải trình (từ v33.91)', text: 'ngày đi muộn, về sớm hoặc vắng mà chưa có đơn: ở cột <b>Lý Do</b> chọn Phép năm, Nghỉ bù, Không lương... Cột <b>Nghỉ Từ – Đến</b> điền sẵn theo máy chấm, sửa được; vắng nhiều ngày thì chọn <b>Đến hết</b> ngày nào. Cột <b>Số Giờ Nghỉ</b> cho biết mất bao nhiêu giờ, bao nhiêu ngày, trừ vào đâu; thiếu phép báo ngay. Bấm <b>📨 Gửi Duyệt</b>; giải trình được duyệt là hợp lệ, không cần làm đơn nghỉ. Ngày đã qua không làm đơn được ở form Đăng Ký Nghỉ, chỉ giải trình trong hạn; ngày chưa có dữ liệu chấm công thì bấm <b>🌴 Khai Nghỉ</b>. Quản lý rồi Nhân Sự duyệt trên cùng bảng công; xong bước cuối thì tự trừ quỹ và vào báo cáo, ghi nguồn <b>Từ giải trình công</b>.' },
      { label: 'Biết trước mất bao nhiêu ngày phép (từ v33.91)', text: 'form <b>📝 Đăng Ký Nghỉ</b> tự hiện tổng số giờ nghỉ, trừ bao nhiêu ngày, còn lại bao nhiêu và bảng tính từng ngày. Chỉ tính giờ làm việc: bỏ thứ 7, chủ nhật, ngày lễ, nghỉ trưa và ngày không có ca.' },
      { label: 'Nhiều ca cho khối văn phòng (từ v33.90)', text: 'Cấu Hình → <b>🏢 Giờ Hành Chính</b>: thêm nhiều ca (giờ vào, giờ ra, nghỉ trưa, trễ được phép), chọn một <b>ca mặc định</b>, ngừng dùng ca cũ. Cấu Hình → <b>👥 Gán Ca</b>: gán ca cho nhiều phòng hoặc nhiều người, kèm từ ngày, đến ngày. Ưu tiên theo người, rồi theo phòng, cuối cùng là ca mặc định. Bảng công, đi muộn, về sớm, nghỉ theo giờ và làm thêm tự lấy đúng ca của từng người.' },
      { label: 'Được đi muộn, về sớm: nuôi con nhỏ (từ v33.90)', text: 'Cấu Hình → <b>🍼 Đi Muộn, Về Sớm</b>: chọn nhân viên, ngày sinh con, số tháng được hưởng (mặc định 12), số phút được đi muộn và về sớm (mặc định 30 và 30). Áp dụng cả văn phòng và siêu thị, tính trên ca của chính người đó. Hết hạn tự về giờ của ca, Nhân Sự được nhắc trước 7 ngày. Làm thêm vẫn tính từ giờ tan ca gốc. Chỉ Nhân Sự thấy danh sách này.' },
      { label: 'Chốt Lương + Nghỉ bù (từ v33.89)', text: 'phần hệ số 1 vào lương, phần hệ số còn lại cộng quỹ nghỉ bù theo giờ. Ví dụ 8 giờ ngày lễ ×3: tính lương 8 giờ, cộng nghỉ bù 16 giờ; 4 giờ sau giờ làm ×1,5: lương 4 giờ, nghỉ bù 2 giờ. Áp dụng cả ca ngày lễ ở siêu thị. Cách chốt mặc định và hệ số vào lương khai ở Cấu Hình → 📐 Hệ Số Làm Thêm. Mở lại đơn thì thu hồi cả hai phần; kỳ lương đã gửi duyệt hoặc giờ bù đã dùng thì không mở lại được.' },
      { label: 'Nghỉ bù', text: 'giờ nghỉ bù từ <b>làm thêm thường</b> dùng trong 2 tháng tính cả tháng làm thêm: làm ngày 03/01 hay 30/01 đều dùng đến hết tháng 2. Từ <b>làm thêm kiểm kê</b> dùng đến hết tháng 3 năm sau. Số tháng đổi được ở Cấu Hình → 📐 Hệ Số Làm Thêm; giờ đã cộng giữ nguyên hạn cũ. Đơn nghỉ bù tự trừ phần hết hạn sớm nhất trước, form đăng ký có bảng ghi rõ lấy từ lần làm thêm nào. Quản Lý → 🌙 Quỹ Nghỉ Bù chia số còn lại theo hạn: trong tháng này, đến tháng sau, đến tháng 3 (kiểm kê), và xuất được Excel. Nhân viên xin nghỉ bằng loại <b>Nghỉ bù</b> theo ngày hoặc theo giờ, không trừ lương.' },
      { label: 'Phép được đăng ký và phép cả năm', text: '<b>Được đăng ký</b> = phép cộng dần đến tháng nghỉ (12 ngày/năm là mỗi tháng 1 ngày) + thâm niên + cộng thêm + phép năm trước còn hạn − đã nghỉ − đang chờ duyệt. Nộp quá số này bị chặn. Tháng nào tính phép tháng đó, <b>được đăng ký gối một tháng</b>: đang tháng 3 thì dùng được phép đến hết tháng 4, phép từ tháng 5 phải chờ. Tháng 12 dùng trước được phép tháng 1 năm sau. Phép tháng trước chưa dùng thì vẫn dùng cho ngày nghỉ xa hơn. <b>Còn cả năm</b> tính đủ 12 tháng, chỉ để xem. Đơn bị từ chối hoặc huỷ thì tự cộng lại.' },
      { label: 'Phép năm trước chuyển sang', text: 'dùng cho ngày nghỉ đến hết <b>tháng 3</b> (đổi được ở Cấu Hình → 🌴 Quy Định Phép), quá hạn phần chưa dùng tự hết. Phép 2026 sang 2027 do Nhân Sự up bằng file; từ 2028 hệ thống tự chuyển.' },
      { label: 'Up phép thâm niên bằng file', text: 'Quản Lý → 🌴 Nghỉ Phép &amp; Nghỉ Bù → chọn năm → <b>"⬇️ Tải Mẫu"</b> → điền <b>Cộng Thêm</b>, <b>Năm Trước Chuyển</b> hoặc <b>Phép Cả Năm</b> → <b>"📤 Up Phép Từ File"</b> → xem trước → Xác Nhận. Ô trống là giữ nguyên. Số trong file là số mới, up lại không cộng hai lần.' },
      { label: 'Áp dụng phần mềm giữa năm', text: 'Cùng file mẫu trên có thêm hai cột. <b>Đã Nghỉ Trước Phần Mềm</b>: số ngày phép đã nghỉ trong năm trước khi dùng phần mềm. <b>Giờ Nghỉ Bù Còn Tồn</b>: số giờ nghỉ bù chưa dùng, 8 giờ là một ngày. Ví dụ phép cả năm 12, đã nghỉ 2 ngày: ghi Phép Cả Năm 12 và Đã Nghỉ 2, tháng 3 còn đăng ký được 1 ngày, cả năm còn 10. Giờ nghỉ bù còn tồn có hạn dùng như nghỉ bù thường, tính từ ngày up, và chỉ khai ở file của một năm.' },
      { label: 'Tab 📊 Báo Cáo', text: 'gồm Tổng Hợp Phép &amp; Nghỉ Bù, Theo Đơn Vị, Đơn Đã Đăng Ký, Công Trong Tháng, <b>Chi Tiết Chấm Công</b> (33.80: từng người từng ngày, chấm đến và về ở điểm nào, muộn và sớm mấy phút; lọc theo ngày, khối, đơn vị, nơi chấm, tình trạng); lọc và xuất Excel được. Nhân Sự và Quản Trị xem toàn công ty. Giám đốc siêu thị, trưởng phòng cần quyền <b>"Xem Báo Cáo Công &amp; Phép"</b> (<code>hrAttendanceReport</code>) và chỉ thấy đơn vị của mình.' },
      { label: 'Excel chi tiết công cả tháng (từ v33.94)', text: 'Báo Cáo → Công Trong Tháng → <b>"📥 Excel Chi Tiết Từng Ngày"</b>. Trang 1 là bảng công cả tháng theo ký hiệu, có số cộng từng người. Trang 2 mỗi người mỗi ngày một dòng: ca, giờ đến, giờ về, muộn, sớm, giờ công, làm thêm, lý do, nghỉ từ – đến, số giờ nghỉ, giải thích chi tiết, trạng thái duyệt, người duyệt. Giám đốc siêu thị, trưởng phòng có quyền xem báo cáo chỉ xuất được đơn vị mình.' },
      { label: 'Tổng Công và Giờ Công trong báo cáo (từ v34.01)', text: '<b>Tổng Công</b> = ngày đi làm + nghỉ có lương (phép năm, nghỉ bù, việc riêng có lương, nghỉ ốm công ty trả lương) + công tác + ngày lễ, mỗi ngày tối đa 1 công; thứ 7 tính theo số công của nhóm. Không tính: vắng, nghỉ không lương, nghỉ hưởng BHXH, văn phòng đi làm ngày nghỉ (tính ở đơn làm thêm). Đi muộn, về sớm, thiếu giờ chấm vẫn đủ công như bảng lương, xem số lần ở cột bên cạnh. <b>Giờ Công</b> là giờ có mặt trừ giờ nghỉ giữa giờ, ví dụ 07:55 – 17:04 nghỉ trưa 1 giờ là 8,15 giờ. Siêu thị trừ theo Phút Nghỉ khai ở mẫu ca.' },
      { label: 'Quỹ phép năm', text: '12 ngày, cộng 1 ngày cho mỗi 5 năm thâm niên (tính từ hợp đồng lao động đầu tiên). Vào làm giữa năm thì tính theo số tháng còn lại: vào tháng 5 là 8 ngày nếu tính cả tháng vào làm, 7 ngày nếu tính từ tháng sau (chọn ở Quy Định Phép); số được đăng ký vẫn cộng dần từng tháng. Hệ thống tự tạo quỹ khi Onboarding hoàn tất và khi sang năm mới. Người chưa có hợp đồng lao động trên hệ thống thì Nhân Sự phải tạo tay, chưa có quỹ thì không nộp được đơn Phép năm. Nhân Sự chỉnh từng người ở Quản Lý → 🌴 Nghỉ Phép &amp; Nghỉ Bù, hoặc up bằng file. Tháng 12 hệ thống tạo sẵn quỹ năm sau.' },
      { label: 'Huỷ đơn nghỉ', text: 'nhân viên tự huỷ khi đơn đang chờ duyệt, hoặc đã duyệt nhưng chưa tới ngày nghỉ. Hệ thống cộng lại phép năm, xoá ngày nghỉ trên bảng công và khôi phục các ca đã bị huỷ vì đơn đó. Nhân viên hoàn tất nghỉ việc thì đơn còn chờ duyệt và các ca sắp tới tự huỷ.' },
      { label: 'Duyệt phép tự huỷ ca trùng ngày', text: 'nhân viên theo ca được duyệt nghỉ thì các ca đã phân trong khoảng nghỉ tự chuyển "Đã huỷ".' },
      { label: 'Sang bảng lương', text: 'ngày công gồm đi làm, phép năm, nghỉ có hưởng lương, công tác. Hệ thống tự trừ lương phần nghỉ không lương và phần BHXH trả, tính cả nửa ngày và theo giờ. Hai phần này từ 14 ngày làm việc trong tháng (đổi được ở Cấu Hình Lương) thì không trích bảo hiểm tháng đó. Có đơn nghỉ duyệt hoặc huỷ sau khi tính lương thì phải bấm Tính Lương lại. Ngày <b>đi muộn, về sớm không tự trừ lương</b>: kế toán xem Bảng Công rồi nhập ở "Điều Chỉnh" nếu cần.' },
      { label: 'Vắng không có đơn (từ v33.15)', text: 'hệ thống không tự trừ lương. Hết hạn giải trình (cuối tháng cộng 3 ngày, ví dụ tháng 12 là từ 04/01), Nhân Sự vào Quản Lý → <b>"🚫 Vắng Không Đơn"</b>, tick ngày rồi chọn <b>Trừ Lương</b> hoặc <b>Không Trừ</b> và ghi lý do; nhân viên được báo. Bỏ quyết định được khi kỳ lương chưa chốt. Sau đó có đơn nghỉ được duyệt thì ngày đó tính theo đơn. Máy chấm công gửi bù giờ cho ngày đã trừ thì Nhân Sự nhận cảnh báo để xem lại. Kỳ lương đã tính thì phải bấm Tính Lương lại.' },
      { label: 'Nghỉ phép ở siêu thị (từ v33.15)', text: 'ngày có ca mới trừ phép, kể cả thứ 7, chủ nhật; ngày lịch xếp nghỉ thì không trừ. Nhân Sự đổi cách tính, chặn hoặc cho nghỉ cuối tuần theo từng siêu thị ở Cấu Hình → 🌴 Quy Định Phép.' },
      { label: 'Ca ngày lễ ở siêu thị (từ v33.16)', text: 'nhân viên có ca và có chấm công vào ngày lễ thì tự có một dòng ở <b>Chốt Làm Thêm</b>. Nhân Sự chốt theo cùng bốn cách như đơn làm thêm; chưa chốt thì chưa cộng gì. Hệ số ở Cấu Hình → Hệ Số Làm Thêm, dòng "Ngày lễ, làm theo ca (siêu thị)", là phần trả thêm ngoài lương tháng.' },
      { label: 'Cộng Phép từ làm thêm (từ v33.16)', text: 'số ngày = giờ nhân hệ số, chia 8 (hoặc theo giờ thực tế nếu Nhân Sự cấu hình vậy). Vào quỹ phép của năm bấm chốt; mở lại đơn thì trừ ra.' },
      { label: 'Nhân Sự xác nhận ngày tính nghỉ (từ v33.16)', text: 'khi duyệt bước cuối đơn nghỉ cả ngày, Nhân Sự xem từng ngày và bỏ hoặc thêm ngày, bắt buộc ghi lý do khi khác đề xuất.' },
      { label: 'Nhân Sự tự sửa công, phép của mình (từ v33.15)', text: 'bị chặn, kể cả up phép bằng file. Cần quyền riêng <b>Tự Sửa Công Của Mình</b> (<code>hrAttendanceSelfEdit</code>); mỗi lần sửa thì người duyệt của người đó và Nhân Sự khác nhận cảnh báo, có ghi nhật ký. Từ v33.16 lưu ở Quản Lý → <b>Cảnh Báo Sửa Công</b> để xem lại.' },
      { label: 'Dữ liệu nhạy cảm', text: 'bảng công và giờ chấm không đưa vào module Báo Cáo dùng chung, chỉ có ở tab 📊 Báo Cáo của Công &amp; Phép; nhân viên chỉ thấy bảng công của mình. Đơn nghỉ phép và đổi ca có ở Báo Cáo → 👤 Nhân Sự, mỗi người chỉ thấy phần mình được xem.' },
    ] },
  },
  hrPayroll: {
    icon: '💰', title: 'Lương', badge: 'Nhân Sự — Dữ liệu nhạy cảm',
    desc: 'Tính lương theo tháng dựa trên Hợp Đồng Lao Động (lương cơ bản) và dữ liệu Công/Phép (ngày công, nghỉ không lương, làm thêm giờ) — đi qua 5 trạng thái từ Nháp tới Công Bố, lưu phiếu lương từng kỳ để tra cứu.',
    flow: { ariaLabel: 'Quy trình Lương', chain: [
      { label: 'Rà Soát Công', sub: 'Nhân Sự kiểm tra, xác nhận công cả công ty' },
      { label: 'Tính Lương (Nháp)', sub: 'Tự chạy ngay sau khi xác nhận công' },
      { label: 'Gửi Duyệt', sub: '', kind: 'decision' },
      { label: 'Duyệt → Chốt', sub: 'Chốt xong khoá sửa hoàn toàn' },
      { label: 'Công Bố', sub: 'Thông báo trong app cho từng nhân viên', kind: 'approved' },
    ], decision: { atIndex: 2, rejectBox: { label: 'Từ chối', sub: 'Quay về Nháp để sửa lại' }, loopBackToIndex: 0 } },
    steps: [
      { role: 'Nhân Sự', text: '(từ v34.02) <b>"+ Tạo Kỳ Lương"</b> → <b>"🧾 Rà Soát Công"</b>: xem tổng công, công thiếu, việc chưa xử lý của từng người. Công sai thì sửa ở Công &amp; Phép rồi Tải Lại; người không chấm công thì bấm <b>"✏️ Nhập Công"</b>, ghi lý do. Hết việc đỏ thì tick đã kiểm tra, bấm <b>"✅ Xác Nhận Công &amp; Tính Lương"</b>. Hệ thống tính lương và mở <b>"📊 Bảng Lương"</b>.' },
      { role: 'Nhân viên', text: 'vào <b>💼 Nhân Sự → 💰 Lương</b> (sidebar) → tab <b>"🙋 Phiếu Lương Của Tôi"</b> để xem phiếu lương từng kỳ.' },
      { role: 'Nhân viên', text: '(33.78) phải nhập <b>mã PIN cá nhân</b> 4 số mới xem được phiếu lương, lần đầu thì nhập mật khẩu đăng nhập và tạo mã. Mã này dùng chung với Hồ Sơ Của Tôi, khác mã PIN phê duyệt.' },
      { role: 'Quản trị', text: 'nhân viên không thấy mục Lương: tích <b>Lương</b> ở Phân Quyền → nhóm quyền → 0. Quyền Truy Cập Module → Nhân Sự. Không cần quyền nào khác để xem phiếu lương của chính mình.' },
      { role: 'Kế toán/Nhân Sự', text: 'tab <b>"🛠️ Quản Lý Kỳ Lương"</b> → bấm <b>"+ Tạo Kỳ Lương"</b> → hệ thống tự tính lương (Nháp) từ Hợp Đồng Lao Động + Công/Phép; có thể bấm "Tính Lương" lại nhiều lần khi còn Nháp (mỗi lần tính lại chỉ DỰNG LẠI các dòng TỰ ĐỘNG — các dòng Điều Chỉnh tay đã lưu của MỌI nhân viên trong kỳ được giữ nguyên và tự gộp lại vào phiếu mới, không bị mất).' },
      { text: 'Thêm phụ cấp/KPI/thưởng/khấu trừ (không tự tính được): bấm "Điều Chỉnh" trên từng dòng — chỉ làm được khi kỳ còn Nháp.' },
      { text: 'Bấm "Gửi Duyệt" → người duyệt Duyệt (chuyển "Đã Duyệt" rồi "Đã Chốt", khoá sửa hoàn toàn) hoặc Từ chối (quay về Nháp để sửa lại).' },
      { text: 'Bấm "Công Bố" để thông báo trong app cho từng nhân viên. Cần sửa lại kỳ đã khoá: bấm "Mở Lại" (từ Đã Chốt/Đã Công Bố, bắt buộc nhập lý do).' },
      { role: 'Quản trị', text: 'cấu hình mức phụ cấp/hệ số mặc định: bấm "⚙️ Cấu Hình Lương".' },
      { role: 'Người quản lý lương', text: 'trừ lương theo KPI: tab <b>"⚙️ Cấu Hình Lương KPI"</b> → khai phần lương KPI, mức trừ từng loại → ở kỳ lương bấm <b>"🏆 Xem KPI"</b> để xem thử → số đúng thì tick <b>Bật</b>, chọn tháng bắt đầu, lưu → vào lại Xem KPI bấm <b>"✅ Ghi Vào Kỳ Lương"</b>.' },
      { role: 'Người quản lý lương', text: 'thưởng tháng 13: bật ở <b>"⚙️ Cấu Hình Lương KPI" → 🎁 Thưởng Tháng 13</b> → <b>"+ Tạo Kỳ Lương"</b>, chọn <b>Thưởng Tháng 13</b> và năm → <b>"🏆 Xem KPI"</b> → <b>"Tính Thưởng"</b> → gửi duyệt, chốt, công bố như kỳ lương.' },
    ],
    footer: { left: [
      { label: 'Xác nhận công trước khi tính lương (từ v34.02)', text: 'áp dụng cho kỳ lương tạo từ bản này. Chưa xác nhận công thì không tính lương được. Chặn xác nhận khi còn ngày vắng chưa xử lý, giải trình hoặc đơn nghỉ chờ duyệt, ngày chưa có dữ liệu chấm công, hoặc tháng chưa hết. Công đổi sau khi xác nhận thì phải xác nhận lại mới gửi duyệt, duyệt được. Kỳ tạo trước đó giữ cách tính cũ; kỳ cũ chưa tính lương có thể xoá rồi tạo lại.' },
      { label: 'Lương theo công (từ v34.02)', text: 'lương tháng − công thiếu × (lương tháng ÷ công chuẩn). Đủ công thì nhận đủ lương tháng. <b>Công chuẩn</b>: văn phòng là số ngày làm việc thật của tháng, kể cả ngày lễ và thứ 7 làm theo nhóm (tháng 01/2027 là 21); siêu thị là số ngày của tháng trừ 4 ngày nghỉ tuần (từ v34.03): tháng 31 ngày là 27, 30 ngày là 26, 28 ngày là 24. Làm chưa đủ thì trừ phần thiếu, Tự Động Phân Ca cũng xếp theo số này. Công thiếu gồm nghỉ không lương, hưởng BHXH, vắng, ngày trước khi vào làm và sau khi nghỉ việc. Đi muộn, về sớm không trừ. Công thiếu từ 14 (đổi được) thì không trích bảo hiểm tháng đó.' },
      { label: 'Bảng Lương và Excel (từ v34.02)', text: 'ở kỳ lương bấm <b>"📊 Bảng Lương"</b>: có họ tên, công, từng khoản và thực lĩnh, lọc theo đơn vị, xuất Excel. Bấm <b>Xem</b> ở một người để xem từ công ra lương, mở bảng công đối chiếu hoặc Điều Chỉnh.' },
      { label: 'Phụ cấp và lương đóng BHXH (từ v33.36)', text: 'tab <b>"🧾 Phụ Cấp &amp; BHXH"</b>, mặc định tắt. Bật rồi thì Tính Lương tự lấy phụ cấp trên hợp đồng lao động đưa vào phiếu lương. Từng khoản chọn: có đưa vào lương không, có trừ theo ngày nghỉ không lương không, có tính đóng BHXH không, phần miễn thuế TNCN mỗi tháng. Lương đóng BHXH lấy ô "Mức lương đóng BHXH" trên hợp đồng; để trống thì lương cơ bản cộng các khoản được tick. Xem ở <b>👁️ Xem Thử</b> trước khi bật. Phụ cấp ăn trưa, điện thoại, chức vụ đã nhập tay thì bỏ dòng nhập tay, nếu không sẽ trả hai lần (hệ thống có cảnh báo). Vào làm hoặc nghỉ giữa tháng thì kế toán chỉnh tay như lương cơ bản.' },
      { label: 'Trừ lương theo KPI (từ v33.11)', text: 'mặc định tắt. Lương KPI = (lương cơ bản − ngày nghỉ không lương) × phần lương KPI, mặc định 30%. Tiền trừ = lương KPI × mức trừ của loại A, B, C, D. Ví dụ lương 10 triệu, loại B trừ 10% của 3 triệu là 300.000đ. Lấy phiếu KPI đã hoàn tất của đúng tháng lương; chưa có KPI thì trả đủ và có cảnh báo. Bảo hiểm vẫn tính trên lương cơ bản.' },
      { label: 'Bảo hiểm người thử việc (từ v33.38)', text: 'mặc định vẫn trích BHXH, BHYT, BHTN. Muốn thôi trích: <b>"⚙️ Cấu Hình Lương"</b> → bỏ tick <b>Trích bảo hiểm người thử việc</b> và chọn tháng lương bắt đầu. Áp dụng cho người có hợp đồng loại Thử việc trong kỳ; đã chuyển hợp đồng chính thức trong tháng, hoặc hợp đồng thử việc quá hạn từ tháng trước mà chưa ký tiếp, thì trích như bình thường.' },
      { label: 'Hợp đồng đổi sau khi tính lương (từ v33.37)', text: 'sửa lương cơ bản, phụ cấp hoặc mức đóng BHXH trên hợp đồng sau khi đã Tính Lương thì kỳ Nháp hoặc chờ duyệt phải Tính Lương lại mới gửi duyệt, duyệt được. Mở <b>Chi Tiết</b> kỳ lương để xem ai đổi, số cũ và số mới. Nếu số mới chỉ áp từ tháng sau thì đừng tính lại: bấm Gửi Duyệt và ghi lý do giữ số đã tính, người duyệt sẽ thấy. Kỳ đã duyệt chỉ cảnh báo: muốn trả theo số mới thì Chốt, Mở Lại rồi Tính Lương lại.' },
      { label: 'Cấu Hình Lương đổi sau khi tính lương (từ v33.39)', text: 'đổi tỷ lệ bảo hiểm, trần đóng, giảm trừ gia cảnh, ngày công chuẩn, giờ chuẩn hoặc hệ số OT, hoặc số người phụ thuộc của nhân viên, sau khi đã Tính Lương: kỳ Nháp hoặc chờ duyệt phải Tính Lương lại, hoặc ghi lý do giữ số đã tính nếu số mới chỉ áp từ tháng sau. Chi Tiết kỳ lương ghi rõ số cũ và số mới.' },
      { label: 'KPI đổi sau khi tính lương', text: 'kỳ Nháp hoặc chờ duyệt thì phải Tính Lương lại mới gửi duyệt, duyệt được. Kỳ đã duyệt giữ nguyên số đã ghi, muốn đổi thì Mở Lại sau khi chốt.' },
      { label: 'Công thứ 7 và công chuẩn (từ 12/2026)', text: 'phòng ban thuộc nhóm "📅 Làm Thứ 7" (Công &amp; Phép) thì thứ 7 tính 0,5 hoặc 1 công theo nhóm, và dùng công chuẩn tháng của nhóm nếu có khai. Không thuộc nhóm nào thì dùng công chuẩn chung ở Cấu Hình Lương. Ngày vắng không đơn, đi muộn, về sớm không tự trừ lương.' },
      { label: 'Không hiện ở Báo Cáo chung', text: 'dữ liệu lương cực kỳ nhạy cảm nên không đưa vào báo cáo tổng hợp dùng chung theo cách thông thường.' },
      { label: '5 trạng thái kỳ lương', text: 'Nháp → Chờ Duyệt → Đã Duyệt → Đã Chốt → Đã Công Bố. Còn có "Mở Lại" (từ Đã Chốt/Đã Công Bố, bắt buộc nhập lý do) khi cần sửa lại kỳ đã khoá — Mở Lại 1 kỳ ĐÃ CÔNG BỐ (từ 9/2026) còn tự xoá cờ "đã xem" trên mọi phiếu lương của kỳ đó, để nhân viên thấy lại đúng trạng thái "chưa xem" khi kế toán sửa xong và Công Bố lại.' },
      { label: 'Tính lại CHỈ dựng lại dòng tự động, giữ nguyên Điều Chỉnh tay', text: 'bấm "Tính Lương" lại khi kỳ còn Nháp dựng lại TOÀN BỘ các dòng TỰ ĐỘNG (lương cơ bản, BHXH/BHYT/BHTN, thuế TNCN...) từ đầu — nhưng hệ thống tự gom lại mọi dòng "Điều Chỉnh" đã lưu tay (phụ cấp/thưởng/KPI/khấu trừ, kể cả của những nhân viên KHÁC không liên quan tới lý do tính lại) rồi gộp NGƯỢC vào phiếu mới, không bị xoá mất như trước đây kế toán chỉ cần tính lại cho 1 người (VD thêm nhân viên sót/sửa lỗi chấm công) mà không lo mất dữ liệu đã điều chỉnh tay cho cả kỳ. Sau khi Gửi Duyệt thì không điều chỉnh tay được nữa (trừ khi bị Từ chối về Nháp).' },
      { label: 'Xoá kỳ tạo nhầm (9/2026)', text: 'kỳ lương tạo nhầm (sai tháng/năm/tên) hiện nút "🗑️ Xoá" ngay tại danh sách — CHỈ khi còn Nháp và CHƯA từng bấm "Tính Lương" lần nào (employeeCount=0); kỳ đã có dữ liệu tính lương hoặc đã qua bất kỳ bước duyệt nào phải giữ lại làm lịch sử, không xoá được.' },
      { label: 'Thuế TNCN tự tính lại sau mỗi lần Điều Chỉnh tay', text: 'thêm/sửa 1 dòng "Điều Chỉnh" (VD thưởng KPI, phụ cấp ăn trưa) hoặc gộp lại dòng tay khi tính lại cả kỳ đều tự CHẠY LẠI công thức thuế TNCN ngay lập tức — dòng khấu trừ Thuế TNCN và số Thực nhận đổi theo ngay, không cần bấm nút "tính thuế" riêng. Dòng thuế tự sinh có ghi chú "đã tính lại sau điều chỉnh tay" khi có thu nhập nhập tay. Các khoản KHẤU TRỪ nhập tay (tạm ứng/phạt) CỐ Ý KHÔNG làm giảm thu nhập chịu thuế (đúng bản chất là khoản thu hồi/kỷ luật, không phải khoản miễn trừ thuế) — chỉ dòng thu nhập (thưởng/phụ cấp/KPI) nhập tay mới được cộng vào thu nhập chịu thuế. Trường hợp thiếu cấu hình mức thuế (rateConfig), hệ thống KHÔNG tự bịa số mà gắn cờ cảnh báo "taxRecalcPending" lên phiếu để kế toán biết thuế chưa phản ánh đúng phần vừa điều chỉnh tay.' },
    ], right: [
      { label: 'Thưởng tháng 13 (từ v33.11)', text: 'thưởng = lương × hệ số theo hạng KPI trung bình năm × số tháng làm việc / 12 (tính cả tháng vào làm). Mặc định chỉ trả người còn làm đến 31/12 và có KPI ít nhất 3 tháng. Người không được tính có ghi lý do trong bảng Xem KPI. Số tiền trước thuế TNCN.' },
      { label: 'Tiền làm thêm giờ (từ v32.99)', text: 'lấy từ đơn làm thêm Nhân Sự đã chốt <b>Chỉ tính lương</b> (đủ hệ số) hoặc <b>Lương + Nghỉ bù</b> (chỉ phần hệ số 1), theo hệ số lúc chốt. Kỳ lương đã gửi duyệt thì đơn chốt sau chuyển sang tháng kế tiếp. Kỳ Nháp có đơn chốt sau lần tính gần nhất thì phải bấm <b>Tính Lương</b> lại mới Gửi Duyệt được. Đơn chốt Chỉ nghỉ bù không tính tiền. Ba hệ số làm thêm ở Cấu Hình Lương chỉ còn dùng cho ngày công ghi tay loại "Tăng ca".' },
      { label: 'Các khoản phải nhập tay', text: 'phụ cấp ăn trưa/điện thoại/chức vụ/ca đêm/ngày lễ, KPI, thưởng khác, khấu trừ tạm ứng/phạt đều KHÔNG tự tính (hệ thống chưa có nguồn dữ liệu cho các khoản này) — kế toán tự thêm qua "Điều Chỉnh", chỉ làm được khi kỳ còn Nháp.' },
      { label: 'Xem của mình', text: 'mọi nhân viên có hồ sơ nhân sự tự xem phiếu lương của mình (tab "Của Tôi") không cần quyền gì thêm, và tự xuất PDF phiếu lương; xem TOÀN BỘ kỳ lương của mọi người cần quyền quản lý hoặc duyệt lương.' },
      { label: 'Nghỉ việc / vào làm giữa kỳ (từ 9/2026)', text: 'hệ thống KHÔNG tự trừ/cộng theo số ngày lẻ — nhân viên nghỉ việc HOẶC mới vào làm giữa kỳ vẫn được tính ĐỦ 1 tháng lương cơ bản, chỉ ghi CHÚ THÍCH ngay ở dòng "Lương cơ bản" nêu rõ ngày nghỉ/ngày vào làm để kế toán tự rà soát + bấm "Điều Chỉnh" trừ/bù đúng số ngày (đúng nguyên tắc hệ thống không tự bịa công thức khi chưa có chính sách proration chính thức).' },
      { label: 'Đổi lương cơ bản giữa kỳ (từ 9/2026)', text: 'nếu HR dùng "💰 Cập Nhật Lương Cơ Bản" sửa thẳng lương trên hợp đồng đang hiệu lực NGAY TRONG kỳ đang tính (ở module Hợp Đồng Lao Động — xem entry đó), dòng "Lương cơ bản" cũng tự ghi CHÚ THÍCH nêu rõ ngày đổi, nhắc mức đang hiển thị LÀ MỨC SAU KHI ĐỔI (chưa chia tỷ lệ theo ngày hiệu lực thật) — cùng nguyên tắc "chỉ cảnh báo, không tự chia tỷ lệ" như nhánh nghỉ việc/vào làm ở trên; kế toán tự "Điều Chỉnh" bù/trừ đúng phần chênh lệch nếu cần.' },
      { label: 'Chặn lương thực nhận ÂM (từ 9/2026)', text: 'nếu 1 phiếu lương trong kỳ có "Thực nhận" ÂM (thường do khấu trừ tạm ứng/phạt nhập tay ở "Điều Chỉnh" lớn hơn cả lương gộp), bấm "Gửi Duyệt" sẽ bị chặn (400, nêu rõ mã nhân viên bị âm) — kế toán phải vào "Điều Chỉnh" sửa lại đúng số tiền trước khi gửi duyệt được, tránh lương âm lọt qua tới tận lúc Công Bố mới phát hiện.' },
    ] },
  },
  kpiReview: {
    icon: '🎯', title: 'Đánh Giá KPI', badge: 'Nhân Sự',
    desc: 'Phiếu kế hoạch và đánh giá thực hiện công việc hàng tháng, nhật ký sự kiện trừ/cộng điểm theo ngày, KPI 6 tháng và cả năm.',
    flow: { ariaLabel: 'Quy trình Đánh Giá KPI', chain: [
      { label: 'Mở kỳ', sub: 'Nhân Sự tạo và xác nhận' },
      { label: 'Kế hoạch', sub: 'Nhân viên lập, quản lý duyệt' },
      { label: 'Tự đánh giá', sub: 'Nhân viên tự chấm rồi gửi' },
      { label: 'Quản lý chấm', sub: 'Trực tiếp, rồi cấp trên', kind: 'decision' },
      { label: 'Nhân Sự', sub: 'Hoàn tất, có xếp loại', kind: 'approved' },
    ], decision: { atIndex: 3, rejectBox: { label: 'Bổ sung / Từ chối', sub: 'Phải ghi lý do' }, loopBackToIndex: 2 } },
    steps: [
      { role: 'Quản trị / Nhân Sự', text: 'vào <b>⚙️ Cấu Hình</b>: khai <b>Người Đánh Giá Chung</b>, xem lại mẫu tiêu chuẩn và mốc xếp loại. Quyền: <b>KPI: Quản Lý</b> (tạo, mở, khoá kỳ, duyệt cấp cuối, điều chỉnh điểm), <b>KPI: Cấu Hình</b>, <b>KPI: Xem Báo Cáo Toàn Công Ty</b> ở Phân Quyền → Nhân Sự.' },
      { role: 'Nhân Sự', text: 'mỗi tháng vào <b>⚙️ Cấu Hình → 🗓️ Kỳ KPI → ➕ Tạo Kỳ KPI</b>, chọn áp dụng cho toàn bộ hay một số phòng, siêu thị, hạn lập kế hoạch và hạn đánh giá, xem lại cấp phê duyệt rồi bấm <b>✅ Xác Nhận Mở Kỳ</b>. Mở kỳ rồi nhân viên mới lập kế hoạch được. Hết kỳ thì bấm <b>🔒 Khoá Kỳ</b>.' },
      { role: 'Nhân viên', text: 'vào <b>💼 Nhân Sự → 🎯 Đánh Giá KPI</b>, nhập công việc rồi bấm <b>Gửi Duyệt Kế Hoạch</b>. Có thể chép từ tháng trước hoặc nhập từ Excel.' },
      { role: 'Quản lý', text: 'tab <b>👥 Quản Lý Đánh Giá</b>: duyệt hoặc trả lại kế hoạch. Tab <b>Nhật Ký Sự Kiện</b>: bấm vào ô ngày của nhân viên, chọn mã trừ hoặc cộng, nhập tỷ lệ và nguyên nhân. Nhiều nhân viên thì gõ tên, mã ở ô tìm (không cần dấu); quản lý từ hai phòng, siêu thị trở lên thì có thêm ô lọc phòng ban. Danh sách nhân viên và KPI 6 Tháng cũng có. Xuất File luôn đủ mọi người, không theo ô lọc. Mã trừ có hiệu lực ngay; mã khen thưởng m1 đến m5 phải được cấp trên hoặc Nhân Sự phê duyệt mới cộng điểm.' },
      { role: 'Nhân viên', text: 'cuối kỳ điền kết quả, tự chấm từng tiêu chuẩn, bấm <b>Hoàn Thành Tự Đánh Giá &amp; Gửi Quản Lý</b>. Tab <b>Nhật Ký Sự Kiện</b> cho biết bị trừ gì, ai ghi.' },
      { role: 'Quản lý', text: 'xem điểm (tính theo nhật ký, không sửa trực tiếp), ghi chú và nhận xét rồi bấm <b>Xác Nhận Đánh Giá</b>, phiếu chuyển cho cấp tiếp theo. Chỉ cấp quản lý cuối cùng thấy nút <b>Xác Nhận Hoàn Thành &amp; Gửi Nhân Sự</b>. Nhân Sự không xác nhận được khi các cấp quản lý chưa xong.' },
      { role: 'Nhân Sự', text: 'vào tab riêng <b>🧾 Nhân Sự Đánh Giá &amp; Xác Nhận</b> (ai có tên ở bước Nhân Sự trong quy trình đều có tab này, và chỉ thấy người mình được chọn xác nhận), bấm <b>✅ Đánh Giá &amp; Xác Nhận</b> ở phiếu cần xử lý. Cần trừ hoặc cộng điểm thì bấm <b>➕ Trừ, Cộng KPI</b> để trừ hoặc cộng vào từng tiêu chuẩn kèm lý do, rồi bấm <b>Nhân Sự Xác Nhận Hoàn Tất</b>. Quản lý và nhân viên đều thấy và nhận thông báo.' },
    ],
    footer: { left: [
      { label: 'Kế hoạch gửi muộn', text: 'vẫn được. Kế hoạch chưa duyệt mà nhân viên đã gửi đánh giá thì quản lý chấm điểm xong cũng là duyệt kế hoạch, có ghi người và giờ duyệt. Sửa kế hoạch đã duyệt thì phải gửi duyệt lại.' },
      { label: 'Nhập file cấu hình', text: 'ở <b>⚙️ Cấu Hình</b>, tab <b>Mã Nhật Ký</b> (bảng mã trừ, cộng) và <b>Mẫu Tiêu Chuẩn</b> (tiêu chuẩn của phiếu nhân viên, phiếu quản lý) đều có <b>📥 Xuất File</b> và <b>📤 Nhập File</b>. Nhập xong xem lại trên màn hình rồi bấm <b>💾 Lưu Cấu Hình</b> mới áp dụng, cho kỳ KPI mở sau đó. Mã không có trong file thì được giữ nguyên. Tổng điểm chuẩn mỗi mẫu phải đủ 100%.' },
      { label: 'Phạm vi kỳ KPI (từ v33.30)', text: 'mỗi khối chọn <b>Toàn bộ</b> hoặc <b>Chọn phòng / Chọn siêu thị</b> (tick một hoặc nhiều), tạo cả hai khối trong một lần. Kỳ đang mở vẫn thêm được đơn vị bằng <b>➕ Phạm Vi</b>, người mới được báo ngay; chỉ bỏ được đơn vị chưa có ai gửi kế hoạch hay phiếu. Đơn vị không được chọn thì tháng đó không đánh giá KPI, không bị trừ lương theo KPI, không nằm trong báo cáo tháng đó, và tháng đó không có điểm KPI để tính thưởng tháng 13: số tháng KPI ít hơn mức tối thiểu khai ở Cấu Hình Lương KPI (mặc định 3 tháng) thì không có thưởng. Các đơn vị trong một khối dùng chung hạn.' },
      { label: 'Kỳ KPI', text: 'mỗi tháng một kỳ cho Khối HO, một kỳ cho Khối Siêu Thị. Người phê duyệt sửa trong kỳ nào chỉ có tác dụng ở kỳ đó; mẫu tiêu chuẩn và mốc xếp loại giữ cố định từ lúc mở kỳ. Quá hạn chỉ nhắc, vẫn làm được tới khi khoá kỳ. Kỳ đã khoá thì phiếu và nhật ký chỉ xem; Nhân Sự mở lại được. Kỳ chưa mở vẫn ghi được nhật ký sự kiện.' },
      { label: 'Ai vào được (từ v33.13)', text: 'ai được cấp quyền vào module <b>Đánh Giá KPI</b> là vào được và thấy phần của mình. Nhân Sự chưa mở kỳ nào thì màn hình báo chưa mở.' },
      { label: 'Xác nhận nhiều phiếu một lần (từ v33.63)', text: 'quản lý và Nhân Sự tick chọn các phiếu chờ mình ngay ở danh sách rồi bấm <b>✅ Xác Nhận Phiếu Đã Chọn</b>. Điểm giữ nguyên như đang hiện. Cần trừ, cộng hay yêu cầu bổ sung thì mở phiếu đó làm riêng.' },
      { label: 'Khai người đánh giá bằng file (từ v33.61)', text: 'ở <b>Người Đánh Giá Chung</b> hoặc trong từng kỳ, phần <b>Theo Người</b>: bấm <b>⬇️ Tải Mẫu</b>, điền mã nhân viên của người đánh giá vào Cấp 1, Cấp 2, rồi <b>📤 Nhập File</b>, xem trước và lưu. Hệ thống xét theo người trước, rồi theo chức danh, cuối cùng theo phòng hoặc siêu thị: ai đã do phó phòng hoặc cấp trên đánh giá thì trưởng phòng không đánh giá nữa.' },
      { label: 'Ai phải đánh giá KPI (từ v33.60)', text: 'nhân viên đã qua thử việc: mặc định đủ 2 tháng từ ngày vào làm, bắt đầu từ tháng trọn vẹn đầu tiên; ký hợp đồng chính thức sớm thì vào sớm. Sửa ở <b>⚙️ Cấu Hình → Điều Kiện Vào KPI</b>, cũng ở đó có danh sách ai chưa đủ điều kiện và vì sao. Trưởng phòng thấy danh sách này ở màn Quản Lý. Kỳ đang mở giữ điều kiện lúc mở, muốn đổi thì bấm <b>🔄 Dùng Điều Kiện Hiện Tại Cho Kỳ Này</b> trong kỳ đó.' },
      { label: 'Kỹ thuật, IT phụ trách nhiều siêu thị (từ v33.96)', text: 'khai ở <b>⚙️ Cấu Hình → 🏬 Siêu Thị Phụ Trách</b> (từng người hoặc nhập Excel), rồi ở <b>Người Đánh Giá Chung</b> thêm dòng theo chức danh, Cấp 1 chọn Giám đốc siêu thị, Cửa hàng trưởng, ô <b>Lấy người ở</b> chọn <b>Các siêu thị nhân viên phụ trách</b>. Các siêu thị đánh giá cùng lúc, phải đủ hết mới sang trưởng phòng; phần trừ cộng lại với nhau. Siêu thị chưa có giám đốc thì chọn đích danh người đánh giá thay. Đổi siêu thị giữa tháng thì siêu thị đang phụ trách vào ngày 24 đánh giá. Giám đốc siêu thị vào <b>👥 Quản Lý Đánh Giá → 🛠️ Kỹ Thuật, IT Phụ Trách Siêu Thị</b>.' },
      { label: 'Cấp ký bên ngoài, trên giấy (từ v33.96)', text: 'khi chọn cấp đánh giá, mục <b>Hình thức ký</b> mặc định là ký trên hệ thống; chọn <b>Ký bên ngoài</b> thì các bước giữ nguyên, chỉ khác là cấp đó ký trên phiếu in thay vì bấm duyệt (xem mục kế tiếp).' },
      { label: 'KPI ký trên giấy, nhập bản ký (từ v33.99)', text: '<b>Phiếu cá nhân</b>, ví dụ trưởng phòng do Tổng giám đốc ký: <b>1.</b> tự đánh giá và gửi như thường; <b>2.</b> bấm <b>🖨️ In Phiếu Trình Ký</b>, trình ký, chuyển bản giấy cho Nhân Sự; <b>3.</b> Nhân Sự vào <b>🧾 Nhân Sự Đánh Giá & Xác Nhận → 🖊️ Chờ Ký Giấy</b>, bấm <b>🖊️ Nhập Bản Ký & Xác Nhận</b>: chọn ngày ký, tải bản scan lên (bắt buộc), giữ nguyên điểm hoặc trừ, cộng theo người ký kèm lý do. Xác nhận xong là KPI kết thúc, vào báo cáo và tính lương. <b>Bảng Tổng Hợp</b> có bước cuối ký giấy: đủ xác nhận trên hệ thống thì in ra ký, rồi Nhân Sự bấm <b>🖊️ Nhập Bản Ký & Chốt</b>, trừ cộng cho từng người; chưa chốt thì KPI của cả bảng chưa kết thúc. Từ v34.00, phiếu cá nhân đang chờ ký thì <b>nhật ký sự kiện của người đó bị khoá</b>; muốn sửa thì trả lại phiếu. Nhập nhầm thì bấm <b>🔓 Mở Lại</b>.' },
      { label: 'Bảng tổng hợp của phòng, siêu thị (từ v33.97)', text: 'tab <b>📑 Bảng Tổng Hợp</b>: Nhân Sự lập bảng khi đơn vị đủ phiếu, rồi trưởng đơn vị, Nhân Sự và người phê duyệt cuối lần lượt xác nhận. Người ở từng bước, và bước cuối <b>phê duyệt trên phần mềm</b> hay <b>ký trên giấy</b>, khai ở <b>Cấu Hình Người Xác Nhận</b>, riêng cho từng đơn vị được. Phê duyệt trên phần mềm thì duyệt xong là kết thúc; ký trên giấy thì in ra ký, Nhân Sự nhập bản ký và chốt mới kết thúc. Bảng đã lập thì điểm KPI của người trong bảng được khoá; cần sửa thì trả lại bảng, sửa phiếu rồi lập lại.' },
      { label: 'Ai xác nhận bước Nhân Sự (từ v33.18)', text: 'trong hộp sửa cấp đánh giá, bấm <b>Nhân Sự</b> rồi chọn theo chức danh hoặc chọn người, tick được nhiều, riêng cho từng phòng, siêu thị hoặc nhóm người. Chỉ người được chọn xác nhận và điều chỉnh được, không cần quyền KPI. Không chọn ai thì mọi người có quyền <b>KPI: Quản Lý</b> hoặc <b>Quản lý Nhân Sự</b> đều làm được. Kỳ KPI đã tạo thì sửa trong 🗓️ Kỳ KPI.' },
      { label: 'Người đánh giá đã nghỉ (từ v33.19)', text: 'tài khoản bị khoá hoặc xoá thì quản trị viên nhận thông báo trong 10 phút. Từ v33.21, cấp không còn ai đánh giá, hoặc người Nhân Sự được chọn không còn ai, thì <b>chặn gửi</b> kế hoạch và phiếu KPI cho tới khi khai thêm người. Phiếu đã gửi từ trước vẫn đi tiếp.' },
      { label: 'Nhân Sự điều chỉnh', text: 'điểm cuối = điểm quản lý + điều chỉnh của Nhân Sự. Mỗi tiêu chuẩn sau điều chỉnh không dưới 0 và không quá điểm chuẩn. Phiếu đã hoàn tất vẫn chỉnh được khi kỳ còn mở. Trả lại phiếu thì bỏ hết điều chỉnh.' },
      { label: 'Mẫu phiếu', text: 'nhân viên không có tiêu chuẩn đào tạo; từ trưởng nhóm trở lên mới có. Tiêu chuẩn, điểm chuẩn, chức danh áp dụng và mốc xếp loại đều sửa được ở Cấu Hình.' },
    ], right: [
      { label: 'Chữ ký điện tử và phiếu in', text: 'bấm Duyệt là ký điện tử, không bắt buộc PIN hay OTP (tài khoản có đặt mức xác thực khi Duyệt thì được hỏi trước khi ký); hệ thống lưu người ký, thời gian và mã xác thực. Áp dụng cho KPI, đơn nghỉ, làm thêm, đổi ca, giải trình công và các module có phê duyệt khác. Bấm <b>🖨️ In Phiếu</b> để in phiếu KPI, đơn nghỉ, phiếu làm thêm kèm chữ ký của các cấp.' },
      { label: 'Nhật ký tính vào KPI', text: 'kỳ của tháng N từ ngày 25 tháng trước đến ngày 24 tháng N. Mã nhóm A đến E tính vào tiêu chuẩn gắn nhóm đó ở Cấu Hình; phiếu không có tiêu chuẩn đào tạo thì không ghi mã nhóm E. Trừ quá điểm chuẩn của tiêu chuẩn thì phần vượt trừ thẳng vào tổng điểm. Quản lý chấm xong thì nhật ký kỳ đó khoá. Còn mã khen thưởng chờ duyệt thì chưa chấm được.' },
      { label: 'Yêu Cầu Bổ Sung / Từ Chối', text: 'quản lý và Nhân Sự đều có hai nút này, bắt buộc ghi nội dung. Bổ sung thì giữ điểm đã tự chấm, từ chối thì phải tự chấm lại.' },
      { label: 'Báo cáo KPI', text: 'tab <b>📊 Báo Cáo</b>: từng nhân viên, theo đơn vị, lý do trừ cộng; lọc theo khối, phòng, siêu thị, một hoặc nhiều người, xếp loại; xuất Excel. Nhân Sự và người có quyền KPI: Xem Báo Cáo Toàn Công Ty xem tất cả; quản lý chỉ xem người mình đánh giá. Nhân viên chuyển đơn vị sau khi gửi phiếu thì phiếu đó vẫn do quản lý cũ đánh giá và tính cho đơn vị cũ.' },
      { label: 'Nhập File nhật ký', text: 'ở Nhật Ký Sự Kiện bấm <b>📥 Xuất File</b>, sửa ở trang "Danh sách" (thêm dòng, sửa ô, ghi x ở cột Xoá) rồi <b>📤 Nhập File</b>. Hệ thống cho xem trước từng thay đổi rồi mới ghi. Bỏ hẳn một dòng thì sự kiện vẫn giữ nguyên.' },
      { label: 'KPI 6 tháng / năm', text: 'trung bình cộng các tháng đã hoàn tất, tháng chưa hoàn tất không tính. Điểm KPI chưa tự vào bảng lương.' },
    ] },
  },
  hr: {
    icon: '🤝', title: 'Phản Hồi Ý Kiến (HCRC Đồng Hành)', badge: 'Nhân Sự',
    desc: 'Hộp thư riêng tư 1-1 giữa từng nhân viên và Nhân Sự (không phải bảng tin công khai) — 1 hỏi, 1 đáp rồi kết thúc, không ẩn danh.',
    flow: { ariaLabel: 'Quy trình Phản Hồi Ý Kiến', chain: [
      { label: 'Gửi câu hỏi/góp ý', sub: 'Không ẩn danh, chọn 1 trong 4 danh mục' },
      { label: 'Nhân Sự tiếp nhận & trả lời', sub: '', kind: 'approved' },
      { label: 'Kết thúc', sub: '1 hỏi – 1 đáp, không mở lại/hỏi tiếp được' },
    ] },
    steps: [
      { role: 'Nhân viên', text: 'vào <b>📣 Truyền thông → 🤝 HCRC Đồng Hành</b> (sidebar) → điền form "🤝 Gửi Câu Hỏi Tới Nhân Sự": chọn Chủ Đề (tuỳ chọn) + Nội Dung Câu Hỏi → bấm <b>"Gửi Câu Hỏi"</b>.' },
      { text: 'Xem lại câu hỏi và câu trả lời của mình: mục "📨 Câu Hỏi Của Tôi" ngay bên dưới form.' },
      { role: 'Nhân Sự', text: 'vào mục 🤝 Quản Lý & Phản Hồi Ý Kiến (sidebar, dưới Nhân Sự) → xem toàn bộ câu hỏi của công ty → trả lời từng câu — trả lời xong câu đó KHÔNG sửa/trả lời thêm được nữa, nhân viên phải gửi câu mới nếu cần hỏi tiếp.' },
    ],
    footer: { left: [
      { label: 'Không ẩn danh, không mở lại', text: 'mỗi câu hỏi gắn sẵn người gửi (hệ thống tự gán, không chọn ẩn danh được); mô hình 1 hỏi-1 đáp rồi kết thúc — sau khi Nhân Sự trả lời thì không sửa/trả lời tiếp được ở đúng câu đó, muốn hỏi thêm phải gửi câu mới. Không có bước đánh giá mức độ hài lòng.' },
      { label: 'Rút lại khi còn chờ phản hồi (9/2026)', text: 'gửi nhầm/muốn rút lại câu hỏi trong khi Nhân Sự CHƯA trả lời: bấm "🚫 Rút lại" ngay tại mục "📨 Câu Hỏi Của Tôi" — chuyển sang "Đã rút lại", không xoá hẳn (giữ lịch sử). Nhân Sự đã trả lời rồi thì không rút lại được nữa.' },
      { label: '4 danh mục', text: 'Chế độ/Phúc lợi, Chính sách/Quy định, Lương/Thưởng, Khác.' },
    ], right: [
      { label: 'Riêng tư 1-1', text: 'chỉ người gửi và Nhân Sự thấy được nội dung — người khác (kể cả người khác cũng có quyền Nhân Sự) không thấy câu hỏi lẫn vào hộp thư cá nhân của người đó.' },
      { label: 'Ai xử lý & huy hiệu chưa đọc', text: 'chỉ 1 quyền duy nhất (Quản Lý Nhân Sự) — không lọc theo phòng ban, ai có quyền này nhận và trả lời TOÀN BỘ câu hỏi của công ty. Cả 2 phía đều có huy hiệu đếm số câu chưa đọc/chưa xử lý; không gửi email khi có câu trả lời mới (chỉ báo trong app).' },
    ] },
  },
  itSupport: {
    icon: '🎫', title: 'Hỗ Trợ Yêu Cầu (Ticket)', badge: 'Hỗ Trợ IT',
    desc: 'Ticket hỗ trợ sự cố hoặc gia hạn thiết bị/phần mềm — mở cho toàn bộ nhân viên tạo, chỉ đội Hỗ Trợ IT nhận xử lý. KHÁC HẲN "Phê Duyệt Giá Bán" (mục riêng bên dưới, quy trình duyệt bảng giá bán lẻ/bán buôn — không liên quan tới ticket này).',
    flow: { ariaLabel: 'Quy trình Hỗ Trợ Yêu Cầu (Ticket)', chain: [
      { label: 'Tạo ticket', sub: 'Sự cố / gia hạn' },
      { label: 'IT nhận xử lý', sub: 'TODO → DOING' },
      { label: 'Leo thang phê duyệt?', sub: 'Tuỳ chọn, khi cần người khác duyệt trước khi tiếp tục', kind: 'decision' },
      { label: 'Hoàn tất', sub: '', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Duyệt', rejectLabel: 'Từ chối', rejectBox: { label: 'Bị từ chối', sub: 'Gửi lại yêu cầu' }, loopBackToIndex: 1 } },
    steps: [
      { role: 'Nhân viên', text: 'vào mục <b>🖥️ Hỗ Trợ IT</b> (sidebar) → tab <b>"🎫 Hỗ Trợ Yêu Cầu"</b> → điền form "🎫 Gửi Yêu Cầu Hỗ Trợ IT" → bấm <b>"Gửi yêu cầu"</b> (mã ticket tự sinh, tự đổi mã kế tiếp nếu trùng).' },
      { role: 'Đội Hỗ Trợ IT', text: 'mở đúng ticket trong danh sách → bấm nhận xử lý (chuyển "Tôi đang xử lý") → xử lý xong đánh dấu hoàn tất.' },
      { text: 'Cần 1 người cụ thể duyệt trước khi tiếp tục xử lý (VD chi phí phát sinh ngoài luồng Phê Duyệt Giá Bán): gửi yêu cầu leo thang phê duyệt ngay trên ticket — bước này tuỳ chọn, phần lớn ticket không cần.' },
      { text: 'Theo dõi dịch vụ CNTT sắp hết hạn: tab "🔔 Gia Hạn Dịch Vụ".' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào tab <b>🎫 Hỗ Trợ Yêu Cầu</b> (hoặc Gia Hạn Dịch Vụ) là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Gửi xong tự về Danh Sách. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Leo thang phê duyệt là tuỳ chọn', text: 'phần lớn ticket không cần bước này — đội IT chỉ gửi khi cần 1 người cụ thể (không nhất thiết có quyền itManage) duyệt trước khi tiếp tục xử lý, VD xin phê duyệt chi phí phát sinh ngoài luồng Phê Duyệt Giá Bán.' },
      { label: 'Không có "Từ chối khẩn cấp" cho ticket (9/2026, sửa lại tài liệu)', text: 'người được xin ý kiến leo thang chỉ Duyệt hoặc Từ chối NGAY LÚC ĐƯỢC HỎI (sơ đồ trên) — sau khi đã bấm Duyệt thì KHÔNG có cách nào đổi ý/chặn khẩn cấp lại giữa chừng nữa (khác hẳn "Phê Duyệt Giá Bán" — mục riêng bên dưới — CÓ cơ chế Từ Chối Khẩn Cấp thật sự, vì rủi ro tài chính lớn hơn); tài liệu bản trước ghi nhầm ticket cũng có tính năng này, đã sửa lại cho đúng thực tế.' },
      { label: 'Nhắc hạn tự động khi leo thang treo lâu (9/2026)', text: 'yêu cầu leo thang phê duyệt còn chờ xử lý quá 2 ngày sẽ tự động gửi email nhắc người được xin ý kiến (job chạy mỗi 24h) — không còn phải tự nhớ vào xem badge chờ trên giao diện.' },
    ], right: [
      { label: 'Đổi người duyệt, yêu cầu bổ sung', text: 'đang chờ duyệt mà người duyệt nghỉ hoặc chọn nhầm: đội IT mở yêu cầu, bấm <b>Đổi Người Duyệt</b>. Người duyệt cần thêm thông tin thì bấm <b>Yêu Cầu Bổ Sung</b>, người gửi trả lời ngay trong yêu cầu.' },
      { label: 'Chống trùng mã', text: 'nếu 2 người cùng tạo phiếu cùng lúc và mã bị trùng, hệ thống tự đổi sang mã kế tiếp — người dùng không thấy lỗi gì cả.' },
    ] },
  },
  // itPriceApproval — Đề Xuất Duyệt Giá Bán (module itPriceApprovals): TRƯỚC ĐÂY gộp chung 1 mô tả mơ hồ
  // với ticket "itSupport" ở trên (nhãn "Phê Duyệt Giá" bị hiểu nhầm là cùng 1 thứ) — sửa lại thành mục
  // RIÊNG theo đúng phản hồi người dùng (9/2026): "đây là phê duyệt giá bán buôn và giá bán lẻ khác
  // nhau", KHÔNG phải 1 quy trình chung — 2 sub-tab Bán Lẻ/Bán Buôn có field khác nhau VÀ đi qua 2 cấu
  // hình luồng duyệt khác nhau (itPriceDeptWorkflows theo phòng ban cho Bán Lẻ, itPriceTierWorkflows theo
  // mức Margin/Chiết Khấu cho Bán Buôn) — xem CREATE_MODULE_CONFIGS.itPriceApprovals.extraValidate ở
  // lib/createValidation.js. Cây phân quyền "Hỗ Trợ IT" (10/2026) đã tách nhỏ từ 3 quyền gộp thành 7 quyền
  // riêng biệt — xem "Cây phân quyền" ở footer bên dưới cho đầy đủ ánh xạ cũ→mới.
  // ĐỢT SAU (10/2026, "Item 2" golive): tách hẳn form TẠO đề xuất ra khỏi Hỗ Trợ IT — Bán Lẻ chuyển
  // sang module Mua Hàng, Bán Buôn chuyển sang module Vận Hành (mã tự sinh thêm hậu tố -BL/-BB, 2 dãy số
  // độc lập). Hỗ Trợ IT CHỈ còn giữ màn xem/xử lý danh sách chung (đọc gộp cả 2 nguồn, không có form tạo
  // mới nữa) — cập nhật lại 2 bước đầu (steps) cho đúng đường dẫn click MỚI, các bước duyệt/áp giá không đổi.
  itPriceApproval: {
    icon: '🏷️', title: 'Phê Duyệt Giá Bán (Bán Lẻ / Bán Buôn)', badge: 'Mua Hàng / Vận Hành / Hỗ Trợ IT',
    desc: 'Đề xuất duyệt bảng giá bán (tải lên tệp Excel nhiều dòng/mặt hàng) — Bán Lẻ và Bán Buôn là 2 QUY TRÌNH KHÁC NHAU thật sự (khác field bắt buộc, khác cấu hình luồng duyệt), không phải cùng 1 luồng dùng chung.',
    isCustomFlow: true, customFlowRenderer: 'renderNVItPriceApprovalFlow',
    steps: [
      { role: 'Người đề xuất (Bán Lẻ)', text: 'vào <b>🔗 Mua Hàng</b> (sidebar) → chọn tab <b>"💲 Phê Duyệt Giá Bán Lẻ"</b> → tải lên tệp bảng giá (.xlsx, khớp đúng Mẫu Giá nếu hệ thống đã có mẫu) + Lý do → bấm <b>"Gửi phê duyệt"</b>.' },
      { role: 'Người đề xuất (Bán Buôn)', text: 'vào <b>⚙️ Vận Hành</b> (sidebar) → chọn tab <b>"💲 Phê Duyệt Giá Bán Buôn"</b> → tải lên tệp bảng giá (.xlsx) + Lý do + BẮT BUỘC chọn thêm Mức Margin/Chiết Khấu, Đơn Vị Áp Dụng, ít nhất 1 siêu thị/cửa hàng đề xuất, Ngày Áp Dụng → bấm <b>"Gửi phê duyệt"</b>.' },
      { role: 'Người duyệt', text: 'vào mục ✅ Phê Duyệt (sidebar) → tìm đúng hồ sơ đang chờ (Bán Lẻ duyệt theo phòng ban, Bán Buôn duyệt theo đúng mức Margin/Chiết Khấu đã chọn — không duyệt lẫn được) → bấm Duyệt, Từ chối, hoặc Yêu Cầu Bổ Sung (khoá áp giá tới khi có tệp bổ sung mới).' },
      { role: 'Đội Hỗ Trợ IT (quyền itPriceSupport)', text: 'vào <b>🖥️ Hỗ Trợ IT → 🏷️ Phê Duyệt Giá</b> (sidebar, xem gộp cả 2 nguồn Bán Lẻ/Bán Buôn — KHÔNG còn form tạo mới ở đây) → sau khi duyệt, mở hồ sơ → áp giá thật vào hệ thống → đánh dấu hoàn tất.' },
    ],
    footer: { left: [
      { label: 'Tab con Danh Sách / Tạo Mới (từ 12/2026)', text: 'vào Phê Duyệt Giá Bán Lẻ (module Mua Hàng) hoặc Bán Buôn (module Vận Hành) là thấy <b>📋 Danh Sách</b>, form nhập nằm ở tab con <b>➕ Tạo Mới</b> (chỉ hiện với người có quyền tạo). Gửi xong tự về Danh Sách. Đang nhập dở mà chuyển tab con thì nội dung vẫn còn; rời hẳn module thì có thể mất, nên lưu trước.' },
      { label: 'Bán Lẻ', text: 'chọn "Vùng Giá Áp Dụng" (không bắt buộc, từ danh mục hệ thống) — không có Margin/Chiết Khấu/Đơn Vị Áp Dụng. Tự gắn Ngày Áp Dụng = hôm nay, Vĩnh viễn, áp dụng Toàn bộ siêu thị (không hỏi lại).' },
      { label: 'Bán Buôn', text: 'BẮT BUỘC chọn Mức Margin/Chiết Khấu + nhập Đơn Vị Áp Dụng (khách hàng/đại lý ngoài) + chọn ít nhất 1 siêu thị/cửa hàng đề xuất + Ngày Áp Dụng (Ngày Hết Hiệu Lực tuỳ chọn, mặc định Vĩnh viễn) — không có Vùng Giá.' },
    ], right: [
      { label: 'Luồng duyệt tách biệt', text: 'Bán Lẻ duyệt theo cấu hình từng phòng ban (itPriceDeptWorkflows); Bán Buôn duyệt theo đúng mức Margin/Chiết Khấu đã chọn (itPriceTierWorkflows) — người duyệt mức này KHÔNG duyệt được hồ sơ mức khác.' },
      { label: 'Mẫu Giá (khuôn cột)', text: 'nếu hệ thống đã có ít nhất 1 Mẫu Giá thì bắt buộc chọn đúng mẫu khớp cột với tệp đang nộp — chỉ dùng để đối chiếu tên cột, không còn đối chiếu giá trị/tự động duyệt.' },
      { label: 'Yêu Cầu Bổ Sung', text: 'người duyệt hoặc đội IT có thể yêu cầu bổ sung tệp trước khi áp giá — hồ sơ bị khoá áp giá/duyệt tới khi có tệp bổ sung mới (không ghi đè, chỉ nối thêm). Nếu yêu cầu đến từ người duyệt GIỮA CHỪNG (không phải bước cuối) và hồ sơ đã có bước nào đó DUYỆT XONG trước đó, nộp tệp bổ sung sẽ VÔ HIỆU HOÁ các bước đã duyệt cũ và đưa quy trình về lại Bước 1 để duyệt lại từ đầu với tệp mới (9/2026) — tránh tình huống các bước trước duyệt dựa trên số liệu giá đã lỗi thời. Yêu cầu bổ sung đến từ đội IT SAU KHI đã duyệt xong (trước khi áp giá) thì KHÔNG áp dụng luật này — đó chỉ là hoàn thiện tệp trước khi áp giá, không phải duyệt lại.' },
      { label: 'Cây phân quyền (10/2026)', text: 'trước đây 3 quyền gộp — nay tách 7 quyền riêng: Đề xuất Bán Buôn/Bán Lẻ tách 2 cờ (itPriceProposeCreateWholesale/Retail — ai chỉ phụ trách 1 loại chỉ đề xuất đúng loại đó); "Đội Hỗ Trợ IT" (itManage) giờ CHỈ còn xử lý ticket "Hỗ Trợ Yêu Cầu", KHÔNG còn tự động áp giá/xem hết Phê Duyệt Giá; áp giá sau khi duyệt + xem toàn bộ hồ sơ Phê Duyệt Giá chuyển sang quyền riêng itPriceSupport (vẫn gộp chung Bán Buôn/Bán Lẻ); Gia Hạn Dịch Vụ CNTT chuyển sang quyền riêng itServiceRenewalManage; Từ chối khẩn cấp tách 2 cờ theo đúng loại giá (itPriceEmergencyRejectApproveWholesale/Retail). Việc DUYỆT thật sự (bước "Duyệt" ở sơ đồ trên) không đổi — vẫn theo cấu hình phòng ban/mức Margin-Chiết Khấu ở "Hệ Thống → Quy Trình & Phê Duyệt".' },
      { label: 'Nhắc hạn tự động khi treo lâu (9/2026)', text: 'Yêu Cầu Bổ Sung chưa được người đề xuất phản hồi, hoặc Từ Chối Khẩn Cấp chưa được người có quyền xử lý — treo quá 2 ngày sẽ tự động gửi email nhắc (job chạy mỗi 24h), mỗi yêu cầu chỉ nhắc đúng 1 lần.' },
      { label: 'Mẫu Giá tách riêng theo Bán Lẻ/Bán Buôn (10/2026)', text: 'mỗi Mẫu Giá (khuôn cột) giờ gắn cố định với đúng 1 kênh (Bán Lẻ hoặc Bán Buôn) — màn "Sửa Bán Lẻ"/"Sửa Bán Buôn" chỉ liệt kê/cho chọn đúng mẫu của kênh đang sửa, xoá 1 mẫu ở kênh này KHÔNG còn ảnh hưởng gì tới mẫu của kênh kia (trước đây dùng chung 1 danh sách, xoá nhầm mẫu bên này làm mất luôn đối chiếu cột của bên kia). Mẫu tạo TRƯỚC đợt này (chưa gắn kênh) vẫn hiện ở CẢ 2 kênh như cũ — không mất dữ liệu cũ, chỉ mẫu tạo MỚI mới bắt buộc theo đúng kênh đang thao tác.' },
    ] },
  },
  // itDsmartPrice (12/2026): tính năng GHI THẲNG vào CSDL sản xuất BÊN NGOÀI (DSmart16 Trung Tâm, bảng
  // CSPRICE) — lần ĐẦU TIÊN toàn hệ thống có tính năng ghi trực tiếp SQL vào hệ thống ngoài (mọi tích hợp
  // DSmart/BRGMART trước đây chỉ qua HTTP API). CSPRICE là bảng LỊCH SỬ GIÁ THEO THỜI GIAN — mỗi lần nộp
  // giá mới là 1 dòng INSERT MỚI (không UPDATE đè), DSmart tự chọn giá đang hiệu lực theo FR_DATE/TO_DATE
  // của từng dòng. Phạm vi "quản lý" ở màn này CHỈ tính các dòng đã nộp QUA ĐÚNG màn này (không quét dữ
  // liệu CSPRICE có từ trước).
  itDsmartPrice: {
    icon: '💰', title: 'Cài Đặt Giá Bán Buôn (DSmart)', badge: 'Hỗ Trợ IT',
    desc: 'Ghi giá bán buôn TRỰC TIẾP vào bảng CSPRICE của hệ thống DSmart16 Trung Tâm (POS/ERP bán lẻ, bên ngoài) — khác hẳn "Phê Duyệt Giá Bán (Bán Buôn)" ở mục trên (đó là quy trình ĐỀ XUẤT + DUYỆT nội bộ, chưa đụng tới DSmart; màn này là bước THỰC THI SAU CÙNG, ghi thẳng giá đã duyệt vào hệ thống bán hàng thật). CSPRICE lưu LỊCH SỬ giá theo thời gian — không có khái niệm "sửa đè 1 dòng duy nhất cho 1 khách+sản phẩm", mỗi lần đổi giá là 1 dòng mới, DSmart tự áp dụng đúng dòng theo ngày hiệu lực.',
    flow: { ariaLabel: 'Quy trình Cài Đặt Giá Bán Buôn (DSmart)', chain: [
      { label: 'Tải lên Excel', sub: '5 cột: Mã Khách B2B/Mã SP/Giá/Ngày BĐ/Ngày KT' },
      { label: 'Xem trước', sub: 'Kiểm tra dữ liệu trước khi ghi' },
      { label: 'Áp dụng → INSERT', sub: 'Ghi dòng MỚI vào CSPRICE (DSmart thật)' },
      { label: 'Theo dõi / Sửa / Xoá', sub: 'Quản Lý Giá Đã Hết Hạn', kind: 'approved' },
    ] },
    steps: [
      { text: 'Màn này chia thành <b>hàng tab con</b>: Thêm Giá Mới / Giá Đã Lên Lịch / Quản Lý Giá / Lịch Sử / Báo Cáo. Các nút Kết Nối Siêu Thị, Giám Sát Kết Nối, Hàng Đợi vẫn ở phía trên, bấm ở tab con nào cũng mở được.' },
      { role: 'Đội Hỗ Trợ IT (quyền itSupportPriceWriteDsmart)', text: 'vào <b>🖥️ Hỗ Trợ IT</b> (sidebar) → tab <b>"💰 Cài Đặt Giá Bán Buôn"</b> → mục <b>"➕ Thêm Giá Mới"</b> → tải lên tệp Excel ĐÚNG 5 cột (Mã Khách B2B, Mã Sản Phẩm, Giá Sản Phẩm, Ngày Bắt Đầu, Ngày Kết Thúc — tải mẫu có sẵn nếu cần) → xem bảng xem trước → bấm <b>"Áp Dụng"</b> (ghi thẳng dòng mới vào CSPRICE thật, không hoàn tác được qua app).' },
      { role: 'Đội Hỗ Trợ IT', text: 'trước khi áp dụng, kiểm tra ô <b>"🏬 Áp Dụng Cho Siêu Thị"</b>. Bấm <b>"✅ Thêm Giá Mới Vào DSmart"</b> xong, hệ thống xếp cả file vào <b>hàng đợi chạy ngầm</b>: ghi vào DSmart Trung Tâm rồi đẩy xuống từng siêu thị. Tắt trình duyệt hay máy chủ khởi động lại thì vẫn chạy tiếp. Khối <b>"📡 Tiến Độ Từng Siêu Thị"</b> cho biết siêu thị nào xong, siêu thị nào lỗi.' },
      { role: 'Đội Hỗ Trợ IT', text: 'có dòng lỗi: bấm <b>"📥 Xuất File Lỗi"</b> ở tab con "📊 Báo Cáo" rồi up lại đúng các dòng đó. Bỏ ra dòng đã đổi giá sau đó, vì up lại là ghi đè.' },
      { role: 'Đội Hỗ Trợ IT', text: 'muốn hẹn ngày áp giá: tick <b>"📅 Đặt Lịch Áp Giá"</b> trước khi bấm nút. Dòng có ngày bắt đầu ở tương lai sẽ nằm ở tab con <b>"📅 Giá Đã Lên Lịch"</b>, tới ngày và giờ đã cấu hình (mặc định 0 giờ) thì tự áp dụng, chưa tới thì huỷ được. <b>Không tick thì giá ghi vào DSmart ngay</b>, dù ngày bắt đầu ở tương lai.' },
      { role: 'Đội Hỗ Trợ IT', text: 'giá đang áp dụng mà CHƯA hết hạn/chưa xoá, cần đổi giá: mở <b>"✏️ Sửa"</b> ngay tại dòng đó (mục "🗂️ Quản Lý Giá Đã Hết Hạn") — hệ thống UPDATE đúng dòng CSPRICE đó theo Id, có cảnh báo riêng nếu giá đang SỐNG (áp dụng ngay lúc thao tác).' },
      { role: 'Đội Hỗ Trợ IT', text: 'xoá giá đã hết hạn: tick chọn các dòng đã hết hạn → bấm <b>"🗑️ Xoá"</b> (xoá thật khỏi CSPRICE, không hoàn tác — app chỉ còn đánh dấu "Đã xoá" để tra lịch sử) — hoặc bật <b>"🔁 Tự Động Xoá Khi Hết Hạn"</b> để hệ thống tự xoá vào đúng giờ:phút cấu hình (mặc định 23:00) cùng ngày hết hạn, không cần tự tay xoá từng dòng.' },
      { role: 'Đội Hỗ Trợ IT', text: 'muốn áp lại giá cho đúng khách+sản phẩm đã từng xoá: từ mục "🗂️ Quản Lý Giá Đã Hết Hạn" hoặc "📜 Lịch Sử Thao Tác", tìm đúng dòng đã xoá → bấm <b>"↩️ Dùng Lại"</b> → form điền sẵn khách/sản phẩm/giá cũ (chỉ cần nhập lại Ngày Bắt Đầu/Kết Thúc mới) → Áp Dụng ghi dòng HOÀN TOÀN MỚI (không đụng tới dòng cũ đã mất khỏi DSmart từ lúc xoá).' },
      { role: 'Quản trị viên (1 lần, trước khi dùng thật)', text: 'vào <b>"⚙️ Cấu Hình Kết Nối"</b> (modal trong cùng tab) → khai báo host/port/tên CSDL/tài khoản/mật khẩu kết nối tới SQL Server của DSmart16 Trung Tâm → Lưu. Chưa cấu hình thì mọi thao tác Áp Dụng/Sửa/Xoá/Dùng Lại đều báo lỗi rõ ràng, không ghi được gì.' },
      { role: 'Đội Hỗ Trợ IT (12/2026)', text: 'xem thống kê các lần Áp Dụng Giá: bấm tab con <b>"📊 Báo Cáo"</b> → chọn kỳ xem (<b>7 Ngày Qua/30 Ngày Qua/Quý/6 Tháng/1 Năm</b>) hoặc bấm <b>"Tuỳ Chọn"</b> để tự chọn Từ Ngày–Đến Ngày → xem thẻ tổng số lượt "Ghi"/tổng số dòng/số dòng thành công/số người thực hiện, biểu đồ thanh ngang theo ngày + theo người, và bảng chi tiết từng lượt Ghi (thời gian, người thực hiện, nguồn file, số dòng/thành công/lỗi).' },
      { role: 'Đội Hỗ Trợ IT', text: 'xuất Excel: cả bảng <b>"📊 Báo Cáo Cài Đặt Giá"</b> lẫn 3 bảng có sẵn (<b>"2b. Giá Đã Lên Lịch"</b>/<b>"2. Quản Lý Giá Đã Hết Hạn"</b>/<b>"3. Lịch Sử Thao Tác"</b>) đều có ô chọn <b>số dòng muốn xuất (20/50/100) hoặc "Tất Cả"</b> ngay cạnh nút <b>"📊 Xuất Excel"</b> — xuất đúng dữ liệu đang lọc/xem trên màn, không phải toàn bộ dữ liệu hệ thống.' },
    ],
    footer: { left: [
      { label: 'Lịch áp giá trùng nhau hoặc quá hạn', text: 'giá có ngày bắt đầu muộn hơn được giữ, cùng ngày thì lấy giá lập sau. Lịch đã quá ngày kết thúc không ghi xuống DSmart. Các lịch không được áp dụng hiện ở <b>Giá Đã Lên Lịch</b> kèm lý do.' },
      { label: 'Tốc độ', text: 'tối đa 5 dòng cùng lúc và không chạy cùng lúc hai dòng của một khách, để DSmart không tự khoá nhau. File chỉ có một khách thì chạy lần lượt từng dòng.' },
      { label: 'Theo Phần Mềm / Theo API', text: 'Quản Trị Viên chọn một trong hai cách ghi giá. <b>Theo Phần Mềm</b>: ghi thẳng vào cơ sở dữ liệu DSmart. <b>Theo API</b>: gửi qua API của đối tác. Bấm nút là đổi ngay cho mọi người.' },
      { label: 'CSPRICE là bảng LỊCH SỬ, không phải 1-dòng-1-cặp-khách-sản-phẩm', text: 'mọi lần đổi giá đều INSERT dòng mới (Id tự tăng) — DSmart tự chọn dòng đang hiệu lực theo FR_DATE/TO_DATE, hệ thống này KHÔNG can thiệp vào cách DSmart chọn.' },
      { label: 'Phạm vi quản lý: CHỈ dòng nộp qua màn này', text: 'dữ liệu CSPRICE có từ trước (nộp bằng cách khác, VD nhập tay trực tiếp trên DSmart) KHÔNG hiện ở "Quản Lý Giá Đã Hết Hạn"/"Lịch Sử Thao Tác" — màn này chỉ theo dõi đúng những dòng do chính nó tạo ra.' },
      { label: '"Sửa" = UPDATE, "Dùng Lại" = INSERT mới', text: 'Sửa áp dụng cho dòng CHƯA xoá (update đúng Id); Dùng Lại chỉ xuất hiện cho dòng ĐÃ xoá (không còn tồn tại ở DSmart để update) — luôn tạo dòng Id mới, không trùng/đụng dòng cũ.' },
    ], right: [
      { label: 'Xoá là TRỰC TIẾP và KHÔNG hoàn tác', text: 'bấm Xoá (tay hoặc tự động) là xoá thật khỏi CSPRICE ngay lúc đó — ứng dụng chỉ giữ lại bản ghi "Đã xoá" ở phía mình để tra lịch sử/Dùng Lại, không phục hồi được dòng gốc trên DSmart.' },
      { label: 'Tự Động Xoá Khi Hết Hạn', text: 'công tắc BẬT/TẮT riêng + giờ:phút xoá tuỳ chỉnh (mặc định 23:00 cùng ngày Ngày Kết Thúc) — job chạy ngầm quét định kỳ, không cần ai tự tay bấm Xoá mỗi ngày.' },
      { label: 'Cấu hình kết nối tách riêng, không qua AppData chung', text: 'host/mật khẩu DSmart lưu ở bảng riêng (dbo.DsmartPriceDbConfig), KHÔNG đi qua API cấu hình chung của hệ thống — tránh rủi ro lộ mật khẩu qua các API đọc cấu hình dùng chung.' },
      { label: 'Siêu thị mất mạng lúc áp giá', text: 'siêu thị lỗi được đưa vào <b>"📡 Hàng Đợi Tự Động Thử Lại"</b>, 10 phút thử lại một lần cho tới khi được. Thử lại thành công thì có thêm một dòng ở Báo Cáo, số lúc đầu giữ nguyên. Khác với <b>dòng lỗi</b> trong file: dòng lỗi là chưa ghi được vào Trung Tâm, phải up lại. Xem hàng đợi cần quyền Quản Trị hoặc quyền "📡 Xem Hàng Đợi Tự Động Thử Lại".' },
    ] },
  },
  muaHang: {
    icon: '🔗', title: 'BAS — Cơ Sở Tính Chiết Khấu/Thưởng NCC', badge: 'Mua Hàng, Giai đoạn 1',
    desc: 'Quản lý Nhà Cung Cấp + Điều Khoản Chiết Khấu/Thưởng (mỗi điều khoản tự mang bậc thang % + phạm vi áp dụng riêng), đồng bộ dữ liệu mua hàng thực tế từ hệ thống DSmart, rồi tính ƯỚC TÍNH số tiền chiết khấu theo đúng bậc thang đã cấu hình. Giai đoạn 1 dừng ở mức ƯỚC TÍNH — chưa có Sổ Cái đối chiếu/phê duyệt chính thức với NCC (Giai đoạn 2-3, chưa triển khai).',
    flow: { ariaLabel: 'Quy trình BAS: Điều Khoản → Kích Hoạt → Đồng Bộ → Tính Ước Tính', chain: [
      { label: 'Tạo Điều Khoản', sub: 'Bậc thang % + phạm vi áp dụng, trạng thái Nháp' },
      { label: 'Kích Hoạt', sub: 'Người khác thực hiện, tách biệt nhiệm vụ', kind: 'decision' },
      { label: 'Đồng Bộ DSmart', sub: 'Dữ liệu mua hàng thực tế', kind: 'approved' },
      { label: 'Tính Ước Tính', sub: 'Theo đúng bậc thang tại thời điểm tính' },
    ], decision: { atIndex: 1, approveLabel: 'Kích hoạt', rejectLabel: 'Lưu trữ', rejectBox: { label: 'Lưu Trữ', sub: 'Ngừng áp dụng' }, loopBackToIndex: 0 } },
    steps: [
      { role: 'Người quản lý', text: 'vào mục <b>🔗 Mua Hàng</b> (sidebar) → tab <b>"🧮 BAS"</b> → tab con <b>"🏢 Nhà Cung Cấp"</b> → bấm <b>"➕ Thêm NCC"</b> nếu chưa có nhà cung cấp cần dùng.' },
      { role: 'Người quản lý', text: 'tab con <b>"📜 Điều Khoản Chiết Khấu / Thưởng NCC"</b> → bấm <b>"➕ Tạo Điều Khoản"</b> → bấm "+ Thêm Bậc" để khai bậc thang %, "+ Thêm Phạm Vi" để khai phạm vi áp dụng → bấm <b>"💾 Lưu Điều Khoản"</b> (trạng thái Nháp).' },
      { role: 'Người có quyền kích hoạt', text: 'mở đúng điều khoản Nháp → bấm Kích Hoạt để chuyển sang Đang Hoạt Động — quyền này TÁCH RIÊNG khỏi quyền tạo/sửa (tách biệt nhiệm vụ).' },
      { role: 'Người quản lý', text: 'tab con <b>"🔄 Đồng Bộ DSmart"</b> → bấm <b>"🔄 Đồng Bộ Ngay"</b> để kéo dữ liệu mua hàng thực tế (tự chống trùng theo mã tham chiếu gốc), sau đó bấm Tính Ước Tính trên điều khoản đang Hoạt Động để ra số tiền chiết khấu ước tính.' },
      { text: 'Chưa/không đồng bộ được DSmart: vẫn ở tab con "🔄 Đồng Bộ DSmart", kéo xuống khối <b>"📤 Nhập/Xuất Dữ Liệu Thủ Công"</b> → bấm <b>"📥 Tải File Mẫu"</b>, điền tay rồi bấm <b>"📤 Nhập File"</b> (.xlsx) để nạp lên; hoặc chọn Từ Ngày/Đến Ngày rồi bấm <b>"📊 Xuất File"</b> để lấy lại dữ liệu đang có mà chỉnh sửa/bổ sung.' },
      { text: 'Sửa điều khoản đã Kích Hoạt: không sửa trực tiếp được — bấm "Nhân Bản" thành 1 bản Nháp mới (version+1) rồi sửa/kích hoạt lại.' },
      { text: 'Xem số liệu đã tính: tab "📊 Báo Cáo" (chỉ cần quyền xem báo cáo, không cần quyền quản lý/kích hoạt).' },
      { text: 'Tab "📊 Báo Cáo" chia thành <b>hàng tab con</b>: Chi Tiết Điều Khoản / BAS Theo NCC / Đạt Bậc Thang / So Sánh Kỳ. Bộ lọc NCC và ngày phía trên áp dụng cho hai tab đầu; mỗi tab con có nút Xuất Excel riêng.' },
    ],
    footer: { left: [
      { label: 'Tách biệt nhiệm vụ (mục 8 tài liệu)', text: 'người TẠO/SỬA điều khoản (quyền Quản Lý) KHÔNG tự động KÍCH HOẠT được — phải người khác có quyền Kích Hoạt riêng mới bật điều khoản sang Đang Hoạt Động, vì liên quan trực tiếp số tiền chiết khấu lớn với NCC.' },
      { label: 'Tính kỳ cũ bằng bản điều khoản cũ (v33.43)', text: 'bản đã được thay hoặc đã hết hạn vẫn bấm Tính Ước Tính được cho các kỳ kết thúc trước ngày hiệu lực của bản mới. So với kỳ trước: kỳ trọn tháng, quý, năm so đúng với tháng, quý, năm liền trước.' },
      { label: 'Không sửa trực tiếp điều khoản đã Kích Hoạt', text: 'phải "Nhân Bản" thành bản Nháp mới (version+1) rồi sửa/kích hoạt lại — giữ nguyên bản cũ để không làm sai lệch các lần Tính Ước Tính đã thực hiện trước đó (mỗi lần tính LUÔN lưu lại đúng bậc thang tại thời điểm tính, không tham chiếu ngược điều khoản hiện tại). **Kích hoạt bản Nhân Bản tự Lưu Trữ bản cũ (từ 9/2026)**: bấm Kích Hoạt cho bản Nháp mới sẽ tự chuyển bản ACTIVE CŨ cùng Nhà Cung Cấp + Mã Điều Khoản sang "🗄️ Lưu Trữ" ngay lập tức — không còn 2 bản cùng Hoạt Động song song để chọn nhầm bản cũ (bậc thang lỗi thời) khi Tính Ước Tính.' },
      { label: 'Nhập/Xuất Dữ Liệu Thủ Công — phương án thay thế DSmart', text: 'khối "📤 Nhập/Xuất Dữ Liệu Thủ Công" (tab con 🔄 Đồng Bộ DSmart) dùng khi DSmart tạm không sẵn sàng hoặc cần bổ sung tay vài giao dịch lẻ — dữ liệu nhập tay ghi vào CÙNG 1 chỗ với dữ liệu DSmart (chỉ khác cột "Nguồn": DSMART/MANUAL) nên Tính Ước Tính dùng chung, và cũng tự chống trùng y như đồng bộ tự động.' },
      { label: 'Đồng bộ DSmart tự chống trùng VÀ tự cập nhật (9/2026)', text: 'mỗi lần Đồng Bộ đối chiếu theo mã tham chiếu gốc — dòng CHƯA có thì thêm mới, dòng ĐÃ có nhưng DSmart sửa lại nội dung (VD sửa số tiền/ngày mua) thì CẬP NHẬT LẠI ngay tại dòng cũ, dòng y hệt lần trước thì bỏ qua (không ghi thừa); kết quả mỗi lần đồng bộ hiện đủ 3 số "dòng mới / dòng cập nhật lại / trùng bỏ qua". Trước đây dòng đã có luôn bị bỏ qua vô điều kiện — số liệu DSmart sửa lại sau khi đã đồng bộ lần đầu sẽ không bao giờ cập nhật, làm sai lệch vĩnh viễn kết quả Tính Ước Tính.' },
      { label: 'Tính Ước Tính phải nằm trong hiệu lực điều khoản (9/2026)', text: 'kỳ tính (Từ ngày–Đến ngày) chọn ra ngoài Ngày Hiệu Lực Từ/Đến của điều khoản sẽ bị từ chối — tránh gộp nhầm doanh số của các tháng KHÔNG thuộc phạm vi thoả thuận vào số ước tính. Điều khoản hết hiệu lực (qua Ngày Hiệu Lực Đến) KHÔNG tự chuyển sang "Hết Hạn" — vẫn phải người quản lý tự bấm "⏳ Hết Hạn"; guard kỳ tính ở trên hoạt động độc lập, không phụ thuộc việc đã đánh dấu hết hạn hay chưa.' },
    ], right: [
      { label: 'Quyền quản lý (Tạo/Sửa/Nhân Bản/Đồng Bộ/Tính)', text: 'quản lý Nhà Cung Cấp và Điều Khoản, kích hoạt Đồng Bộ DSmart, bấm Tính Ước Tính cho điều khoản đang Hoạt Động.' },
      { label: 'Quyền kích hoạt (riêng)', text: 'CHỈ chuyển điều khoản từ Nháp sang Đang Hoạt Động — không tự động có quyền quản lý/sửa nội dung.' },
      { label: 'Quyền xem Báo Cáo', text: 'xem module con "📊 Báo Cáo" nội bộ Mua Hàng (số liệu đã tính) — là điều kiện đủ để vào được module, không cần quyền quản lý/kích hoạt nào khác. Người NGOÀI module này vẫn xem được số liệu qua module 📊 Báo Cáo tổng hợp (mục riêng ở đó, gác bằng cơ chế Mở Thêm Mục đã có — KHÔNG cần vào module Mua Hàng).' },
      { label: 'Đối chiếu/Phê duyệt Sổ Cái — chưa triển khai', text: '2 quyền Đối Chiếu/Phê Duyệt đã khai báo sẵn trong cây phân quyền cho Giai đoạn 2-3 (Sổ Cái ACCRUED→CONFIRMED→SETTLED, đối chiếu với NCC) — hiện chưa có luồng nghiệp vụ nào dùng tới.' },
    ] },
  },
  // ===== 3 màn DÙNG CHUNG (10/2026) — xem chú thích ở 2 nhóm cuối NGHIEP_VU_NAV =====
  approvalHub: {
    icon: '✅', title: 'Phê Duyệt (Hộp Thư Duyệt Tổng Hợp)', badge: 'Dùng chung mọi module',
    desc: 'Một chỗ DUY NHẤT gom toàn bộ hồ sơ đang chờ ĐÚNG bạn duyệt ngay bây giờ, từ mọi module có luồng duyệt (Tài liệu, Văn bản trình, Hợp đồng + Tài liệu ký, Đăng ký xe, Mua Bán/Sửa Chữa, Thanh Toán, Văn phòng phẩm, Ngân Sách, Phòng họp, Giấy phép, Góc chia sẻ, Phê Duyệt Giá Bán Lẻ/Bán Buôn, Đơn Hàng/QLDA của Vận Hành...) — bấm Duyệt/Từ chối ngay tại đây, KHÔNG cần mở từng module. Đổi bộ lọc "Trạng Thái" để tra lại hồ sơ mình ĐÃ duyệt/đã từ chối trước đây.',
    flow: { ariaLabel: 'Cách hoạt động của Hộp Thư Duyệt Tổng Hợp', chain: [
      { label: 'Hồ sơ chờ ở module gốc', sub: 'Bất kỳ module nào có bước duyệt' },
      { label: 'Hub gom về 1 danh sách', sub: 'Chỉ hồ sơ ĐÚNG bạn duyệt được lúc này', kind: 'decision' },
      { label: 'Về lại module gốc', sub: 'Chuyển bước/gửi email y hệt duyệt tại module', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Duyệt', rejectLabel: 'Từ chối', rejectBox: { label: 'Bị từ chối', sub: 'Theo đúng luật của module gốc' }, loopBackToIndex: 0, loopBackLabel: 'Hồ sơ quay về module gốc' } },
    steps: [
      { role: 'Người duyệt', text: 'vào mục <b>✅ Phê Duyệt</b> (sidebar, ngay dưới 🏠 Trang chủ) — con số trên nhãn nút chính là số hồ sơ đang chờ bạn xử lý.' },
      { text: 'Thu hẹp danh sách bằng 4 bộ lọc trên đầu: <b>Trạng Thái</b> (⏳ Đang chờ duyệt / ✅ Đã duyệt / ❌ Đã từ chối), <b>Khoảng Thời Gian</b> (chỉ hiện khi xem lại hồ sơ đã xử lý: 30 ngày / 90 ngày / Tất cả thời gian), <b>Lọc Theo Loại</b>, và ô <b>"Tìm Theo Mã / Mô Tả"</b>.' },
      { role: 'Người duyệt', text: 'trong bảng (Loại / Mã / Mô Tả / Phòng Ban / Bước Hiện Tại / Trạng Thái / Ngày Tạo / Thao Tác), bấm nút ở cột <b>Thao Tác</b>: <b>"✅ Duyệt"</b> hoặc <b>"❌ Từ chối"</b> với hồ sơ duyệt được 1 chạm; hồ sơ cần nhập thêm thông tin thì nút là <b>"✍️ Xử lý / Duyệt"</b> — bấm vào sẽ mở đúng màn xử lý đầy đủ của module gốc (VD Văn Bản Trình, Đăng Ký Xe).' },
      { text: 'Cột "Bước Hiện Tại" cho biết hồ sơ đang ở bước mấy trên tổng số bước (VD "Bước 2/3: Trưởng phòng") — duyệt xong, hồ sơ tự rời danh sách và đi tiếp sang người duyệt bước sau.' },
      { text: 'Xem lại việc đã làm: đổi Trạng Thái sang "✅ Đã duyệt" hoặc "❌ Đã từ chối" — cột ngày tự đổi nhãn thành "Ngày Xử Lý" và hiện thêm ô Khoảng Thời Gian. Không còn gì chờ thì màn hiện "🎉 Hiện không có hồ sơ nào chờ bạn duyệt."' },
    ],
    footer: { left: [
      { label: 'Duyệt là ký điện tử (từ 12/2026)', text: 'áp dụng cho Tài Liệu, Văn Bản Trình, Hợp Đồng và Tài liệu ký, Đăng Ký Xe, Mua Bán/Sửa Chữa, Thanh Toán, Văn Phòng Phẩm, Phê Duyệt Giá, Đơn Hàng; các loại khác duyệt như trước. Nút chỉ ghi <b>"Phê Duyệt"</b> hoặc tên riêng của bước, ví dụ "Xác Nhận" (từ v33.29); chữ ký hiện ở lịch sử duyệt và phiếu in. Không phải nhập thêm gì, trừ tài khoản được cấu hình xác thực lại bằng mật khẩu, PIN hoặc vân tay. Mỗi lượt duyệt được gắn một mã xác thực tính từ nội dung hồ sơ, người duyệt và thời điểm. Phiếu Phê Duyệt hiện "🔒 Nội dung đã khoá", bấm "Xem mã xác thực" để xem mã. Đây là ký điện tử cơ bản dùng nội bộ, không phải chữ ký số có chứng thực.' },
      { label: 'Chỉ hiện hồ sơ ĐÚNG bạn duyệt được NGAY BÂY GIỜ', text: 'điều kiện lọc từng hồ sơ ở đây COPY y hệt điều kiện duyệt của chính module gốc — hồ sơ đang ở bước của người khác, hoặc bạn đã duyệt ở bước trước rồi, đều không hiện. Không thấy hồ sơ mình tưởng phải duyệt thì kiểm tra lại cấu hình bước duyệt (Hệ Thống → 🔄 Quy Trình & Phê Duyệt) chứ không phải lỗi hiển thị của Hub.' },
      { label: 'Ai thấy được mục này', text: 'mọi tài khoản đang thực sự nằm trong ít nhất 1 luồng duyệt (được gán làm người duyệt ở 1 bước quy trình phòng ban/mức nào đó), hoặc có 1 trong các quyền duyệt phẳng (duyệt Hợp Đồng / Phòng Họp / Góc Chia Sẻ / Thanh Toán / Giấy Phép), hoặc admin — KHÔNG cần admin cấp thêm quyền riêng nào cho Hub.' },
    ], right: [
      { label: 'Hub không phải module lưu hồ sơ riêng', text: 'đây thuần là 1 lớp giao diện tổng hợp — không có kho hồ sơ/quy trình riêng, nút Duyệt/Từ chối gọi THẲNG đúng hàm xử lý của module gốc nên mọi hệ quả (gửi email, chuyển bước, tự sinh Công Việc từ Văn Bản Trình...) y hệt như duyệt tại module đó.' },
      { label: 'Nhãn trạng thái phụ', text: 'đa số dòng hiện "⏳ Đang Chờ Duyệt"; riêng vài loại có trạng thái con hữu ích hơn sẽ hiện "🟠 Chờ Bổ Sung" (VD Phê Duyệt Giá đang chờ người đề xuất nộp tệp bổ sung) để biết ngay là chưa tới lượt mình bấm duyệt.' },
      { label: 'Vẫn duyệt tại module gốc được', text: 'Hub không thay thế màn duyệt của từng module — cần xem thật kỹ hồ sơ/tệp đính kèm trước khi quyết định thì cứ mở module gốc như trước, kết quả không khác gì.' },
    ] },
  },
  reports: {
    icon: '📊', title: 'Báo Cáo (Tổng Hợp Toàn Hệ Thống)', badge: 'Chỉ đọc, không tạo hồ sơ',
    desc: 'Màn tổng hợp SỐ LIỆU đọc từ các module khác — không có luồng nghiệp vụ riêng, không tạo/sửa hồ sơ nào. Điều hướng 2 cấp: chọn 1 nhánh ở hàng nút trên (Tổng Hợp đa chiều, hoặc từng module), nhánh nào có module con thì hiện thêm hàng "Chọn màn báo cáo:" cấp 2. Cùng 1 bộ lọc thời gian/phòng ban áp dụng cho mọi nhánh, xuất được ra Excel.',
    flow: { ariaLabel: 'Quy trình xem Báo Cáo tổng hợp', chain: [
      { label: 'Chọn nhánh báo cáo', sub: 'Hàng nút cấp 1' },
      { label: 'Chọn màn báo cáo', sub: 'Hàng cấp 2 (nếu nhánh có module con)' },
      { label: 'Lọc thời gian / phòng ban', sub: 'Dùng chung cho mọi nhánh' },
      { label: 'Xem & Xuất Excel', sub: 'Chỉ đọc, không sửa được gì', kind: 'approved' },
    ] },
    steps: [
      { text: 'Vào mục <b>📊 Báo cáo</b> (sidebar, ngay dưới 📘 Hướng Dẫn).' },
      { text: 'Chọn nhánh ở hàng nút cấp 1: <b>📊 Tổng Hợp</b> (đa chiều toàn hệ thống), 📂 Tài Liệu, 📜 Văn Bản Trình, ✅ Công Việc, 📄 Hợp Đồng, 📝 Biên Bản Họp, 🖥️ Hỗ Trợ IT, 📅 Báo Cáo Định Kỳ, 📣 Truyền Thông Nội Bộ, 🏢 Hành Chính, 🛒 Tổng Hợp, 👤 Nhân Sự, 🛠️ Vận Hành, 🛒 Mua Hàng (BAS).' },
      { text: 'Nhánh có module con (🏢 Hành Chính, 🛒 Tổng Hợp, 👤 Nhân Sự, 🛠️ Vận Hành) hiện thêm dòng <b>"Chọn màn báo cáo:"</b> — bấm đúng module con cần xem (VD Hành Chính → 📅 Phòng Họp / 🚗 Đăng Ký Xe / 🖇️ Văn Phòng Phẩm / 👕 Đồng Phục / 🪪 Giấy Phép). Nhánh không có module con thì vào thẳng màn báo cáo.' },
      { text: 'Lọc số liệu bằng khối trắng bên dưới: <b>Từ Ngày (theo ngày tạo hồ sơ)</b>, <b>Đến Ngày</b>, <b>Phòng Ban</b> → bấm <b>"Đặt Lại Bộ Lọc"</b> để xoá hết. Riêng màn Đồng Phục, ô Phòng Ban tự đổi thành khối <b>"Nhóm Siêu Thị"</b> tick chọn nhiều siêu thị (mặc định chọn hết, có "Chọn Tất Cả"/"Bỏ Chọn Hết").' },
      { text: 'Dưới bộ lọc là <b>hàng tab con</b>. Nhánh Tổng Hợp có: Tổng Quan / Phê Duyệt & Hiệu Suất / Theo Phòng Ban / Tài Chính & Hành Chính. Báo cáo từng module có: Số Liệu / Phân Tích Riêng (nếu có) / Tra Cứu & Xuất — tra cứu chi tiết, xem trước và xuất Excel theo cột nằm ở tab con cuối.' },
      { text: 'Bấm <b>"📥 Xuất Báo Cáo Excel"</b> (góc trên bên phải) để tải số liệu đang xem ra file.' },
      { role: 'Quản trị viên', text: 'mở thêm 1 tab báo cáo cho người CHƯA có quyền module tương ứng: vào <b>Hệ Thống → ⚙️ Quản Trị → 🔐 Phân Quyền</b> → bấm "Sửa" đúng tài khoản → chọn ở ô <b>"📊 Mở Thêm Tab Báo Cáo (tuỳ chọn)"</b> (mở từng tab cụ thể), hoặc tick <b>"👁️ Xem Toàn Bộ Tab Báo Cáo"</b> trong cây quyền để mở hết mọi tab → bấm "Lưu Người Dùng &amp; Phân Quyền".' },
    ],
    footer: { left: [
      { label: 'Khác "📅 Báo Cáo Định Kỳ"', text: 'Báo Cáo Định Kỳ (nhóm Điều Hành) là 1 QUY TRÌNH chủ động — từng phòng ban nhập, nộp, tổng hợp theo kỳ. Mục này chỉ ĐỌC lại số liệu đã có từ các module, không có thao tác nghiệp vụ nào.' },
      { label: 'Dữ liệu Nhân Sự cực nhạy cảm KHÔNG có ở đây', text: 'Hồ Sơ Nhân Sự / Hợp Đồng Lao Động / Lương / Bảng công không đưa vào báo cáo dùng chung — muốn xem số liệu tổng hợp nhóm này phải dùng module con "📊 Báo Cáo" RIÊNG cấp Nhân Sự (gác đúng quyền của module Nhân Sự). Nhánh 👤 Nhân Sự ở đây chỉ có các mục ít nhạy cảm hơn như HCRC Đồng Hành, Onboarding/Offboarding, Nghỉ Phép, Đổi Ca; mỗi người chỉ thấy số liệu trong phạm vi mình được xem.' },
    ], right: [
      { label: 'Quyền xem báo cáo của module khác (từ 12/2026)', text: 'người được tick <b>"👁️ Xem Toàn Bộ Tab Báo Cáo"</b>, hoặc được chọn tab ở "📊 Mở Thêm Tab Báo Cáo", xem được <b>toàn bộ số liệu của mọi phòng ban</b> trong báo cáo đó mà không cần quyền vào module. Chỉ cấp cho người thật sự cần. Phải chọn ở <b>từng người dùng</b>: chọn tab cho cả nhóm quyền thì mới chỉ hiện tab, chưa mở số liệu. <b>Ngoại lệ: toàn bộ nhóm Nhân Sự</b> (nghỉ phép, Onboarding, đào tạo, tuyển dụng, thăng tiến, phản hồi) vẫn cần quyền module gốc.' },
      { label: 'Module mới phải được thêm vào đây', text: 'mỗi module có tạo hồ sơ riêng đều phải bổ sung 1 nhánh trong cây báo cáo này ngay khi ra mắt — thiếu thì số liệu module đó không bao giờ xuất hiện ở màn tổng hợp dù dữ liệu vẫn có.' },
    ] },
  },
  profile: {
    icon: '⚙️', title: 'Hồ Sơ Cá Nhân & Bảo Mật Tài Khoản', badge: 'Mở cho mọi tài khoản',
    desc: 'Màn cài đặt của riêng bạn — mở bằng cách bấm vào KHỐI TÊN của mình ở đáy sidebar (không phải 1 tab trong menu). Gồm 6 tab: cập nhật thông tin liên hệ, đổi mật khẩu, đổi mã PIN duyệt, đăng ký vân tay/Face ID, quản lý xác thực 2 lớp (TOTP, chỉ quản trị viên), xác nhận đồng phục đã nhận — kèm khối cài ứng dụng lên màn hình chính (PWA). Tách biệt với nút <b>"⚙️ Tuỳ chỉnh"</b> ở góc 🏠 Trang chủ (ẩn/hiện thẻ thống kê) — 2 nút CÙNG TÊN "Cá Nhân Hóa/Tuỳ chỉnh" nhưng ở 2 chỗ khác nhau, đừng nhầm.',
    flow: { ariaLabel: 'Các nhóm thiết lập trong Hồ Sơ Cá Nhân', chain: [
      { label: 'Mở Hồ Sơ Cá Nhân', sub: 'Bấm tên mình ở đáy sidebar' },
      { label: 'Chọn tab cần thiết lập', sub: '6 tab, mỗi tab tự lưu riêng', kind: 'decision' },
      { label: 'Lưu từng tab', sub: 'Có hiệu lực ngay', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Lưu tab đang mở', rejectLabel: 'Sai mật khẩu/PIN hiện tại', rejectBox: { label: 'Báo lỗi, không lưu', sub: 'Nhập lại giá trị hiện tại cho đúng' }, loopBackToIndex: 1, loopBackLabel: 'Thử lại' } },
    steps: [
      { role: 'Mọi nhân viên', text: 'bấm vào <b>khối tên tài khoản của bạn ở ĐÁY sidebar</b> (ngay trên nút Đăng xuất) để mở hộp thoại <b>"⚙️ Cá Nhân Hóa &amp; Cập Nhật Thông Tin"</b>.' },
      { text: 'Tab <b>"👤 Thông Tin"</b>: sửa Họ và Tên, Email Nhận Thông Báo, Số Điện Thoại (Tên đăng nhập khoá cứng, chỉ quản trị viên đổi được) → bấm <b>"Lưu Thay Đổi"</b>.' },
      { text: 'Tab <b>"🔒 Đổi Mật Khẩu"</b>: nhập Mật khẩu hiện tại, Mật khẩu mới, Xác nhận mật khẩu mới → bấm <b>"Đổi Mật Khẩu"</b>.' },
      { role: 'Người duyệt dùng mã PIN', text: 'tab <b>"🔑 Mã PIN Phê Duyệt"</b> (chỉ hiện với tài khoản được cấu hình xác thực lại bằng PIN khi Duyệt): nhập Mã PIN hiện tại, Mã PIN mới (số, tối thiểu 4 chữ số), Xác nhận → bấm <b>"🔑 Cập Nhật Mã PIN"</b>.' },
      { text: 'Tab <b>"🖐️ Vân Tay/Face ID"</b> (chỉ hiện khi trình duyệt/thiết bị hỗ trợ): gõ tên thiết bị vào ô "Tên thiết bị (VD: iPhone của tôi)" → bấm <b>"➕ Đăng Ký Thiết Bị Này"</b> → làm theo hướng dẫn của máy. Sau đó đăng nhập hoặc xác thực lại khi Duyệt bằng vân tay/Face ID thay vì gõ mật khẩu.' },
      { role: 'Quản trị viên', text: 'tab <b>"🔐 Xác Thực 2 Lớp"</b> (chỉ tài khoản quản trị, luôn BẮT BUỘC bật): thêm máy thứ 2 bằng cách nhập mật khẩu rồi bấm <b>"Hiện Mã QR"</b> để quét lại đúng mã đang dùng (không làm mất hiệu lực máy cũ); đổi điện thoại/thiết lập lại từ đầu thì nhập mật khẩu rồi bấm <b>"🗑️ Gỡ Xác Thực 2 Lớp"</b> — lần đăng nhập kế tiếp hệ thống tự đưa tới màn thiết lập TOTP mới.' },
      { text: 'Tab <b>"👕 Đồng Phục Của Tôi"</b>: xem các phiếu đồng phục đã cấp cho bạn và bấm "Xác nhận đã nhận" sau khi thực nhận đủ (đây chính là bước cuối của quy trình Đồng Phục).' },
      { text: 'Khối <b>"📲 Cài Đặt Ứng Dụng"</b> ở cuối hộp thoại: trên Android/Chrome bấm <b>"⬇️ Cài Đặt Ngay"</b>; trên iPhone/iPad phải dùng Safari → nút Chia sẻ → "Thêm vào MH chính" → "Thêm" (Chrome/Cốc Cốc trên iOS không cài được). Icon ứng dụng hiện ra tự động, không cần tự tạo/tự chọn ảnh gì thêm.' },
      { role: 'Mọi nhân viên', text: 'muốn ẩn/hiện các thẻ thống kê trên 🏠 Trang chủ (VD ẩn thẻ module mình không dùng cho gọn màn hình): đây KHÔNG nằm trong hộp thoại trên — vào thẳng <b>🏠 Trang chủ</b> → bấm nút <b>"⚙️ Tuỳ chỉnh"</b> ở góc trên bên phải → tab <b>"Thẻ chờ xử lý"</b> → tick/bỏ tick từng thẻ cần hiện, tick là lưu ngay, không có nút "Lưu" riêng.' },
      { role: 'Mọi nhân viên', text: '(33.76) muốn mở nhanh chức năng hay dùng từ 🏠 Trang chủ: bấm <b>"⚙️ Tuỳ chỉnh"</b> hoặc "+ Thêm lối tắt" → tab <b>"Truy cập nhanh"</b> → tích chức năng (tối đa 12), kéo thả hoặc bấm mũi tên để đổi thứ tự → bấm <b>"Xong"</b>. Lối tắt lưu theo tài khoản, dùng được trên mọi máy.' },
    ],
    footer: { left: [
      { label: 'Mỗi tab lưu riêng', text: '6 tab hoàn toàn độc lập, mỗi tab có nút lưu của chính nó — đổi mật khẩu không cần đụng tới thông tin liên hệ và ngược lại; đóng hộp thoại giữa chừng chỉ mất phần đang gõ dở ở tab đó.' },
      { label: 'Mã PIN khác mật khẩu', text: 'mã PIN chỉ dùng để XÁC THỰC LẠI lúc bấm Duyệt (hoặc xoá vĩnh viễn hồ sơ trong Thùng Rác) với tài khoản được admin cấu hình mức xác thực đó — không dùng để đăng nhập, đổi PIN đi qua đường riêng nên phải nhập PIN cũ chứ không phải mật khẩu.' },
    ], right: [
      { label: 'Vân tay/Face ID là tiện ích chung', text: 'đăng ký thiết bị không phụ thuộc mức xác thực admin đặt cho bạn — ai có máy hỗ trợ cũng đăng ký được để đăng nhập nhanh; thiết bị đã đăng ký liệt kê ngay trong tab đó để gỡ khi đổi máy.' },
      { label: 'Xác thực 2 lớp không tắt được', text: 'tài khoản quản trị viên BẮT BUỘC bật TOTP, không có nút "tắt hẳn" — chỉ có "gỡ để thiết lập lại", và đăng nhập lần sau sẽ bị đưa thẳng vào màn thiết lập lại trước khi vào được hệ thống.' },
      { label: '"Tuỳ chỉnh Trang chủ" lưu riêng, không chung với Hồ Sơ Cá Nhân', text: 'lựa chọn ẩn/hiện thẻ lưu theo TÀI KHOẢN (đồng bộ mọi thiết bị đăng nhập cùng người), chỉ ảnh hưởng thẻ thống kê ở 🏠 Trang chủ — không đụng tới thông tin/mật khẩu/PIN/vân tay ở hộp thoại "⚙️ Cá Nhân Hóa".' },
    ] },
  },
};

// ===================== Hệ Thống — MỌI mục trong SYSTEM_NAV đều đã có entry đầy đủ ở đây (chú thích cũ
// "chỉ 3/10 mục có nội dung để demo" đã lạc hậu, gỡ bỏ 10/2026). Thêm màn admin mới thì thêm ĐỒNG THỜI
// 1 key vào SYSTEM_NAV và 1 entry tại đây — thiếu 1 trong 2 sẽ hiện cảnh báo "⚠️ Chưa có tài liệu nghiệp
// vụ" ngay trên màn thật. ĐƯỜNG DẪN ghi trong `steps` phải đủ CẢ cấp tab con: 6 màn Cấu Hình Email/
// Thông Báo Email Phê Duyệt/Quản Lý Danh Mục/Phân Quyền/API Xác Thực Ngoài/Cấu Hình API đều là tab CẤP 2
// nằm BÊN TRONG "⚙️ Quản Trị" (xem #adminSubTabBar ở fragments/systemSection.html), không phải mục cấp 1
// trên sidebar Hệ Thống. =====================
const SYSTEM_DOCS = {
  sysPermissions: {
    icon: '🔑', title: 'Phân Quyền', badge: 'Chỉ Quản Trị Viên',
    desc: 'Cây quyền chi tiết theo từng khối chức năng (không phải vai trò cố định kiểu "Nhân viên/Quản lý") — mỗi tài khoản được tick từng quyền riêng lẻ, kết hợp tự do. Từ v23.28, 3 nhóm dữ liệu nhạy cảm Nhân Sự (Hồ Sơ/Hợp Đồng/Lương) KHÔNG còn tự động mở cho admin — phải tick quyền tương ứng như tài khoản thường.',
    flow: { ariaLabel: 'Quy trình cấp quyền cho 1 tài khoản', chain: [
      { label: 'Mở Sửa Người Dùng', sub: 'Quản Trị → Phân Quyền' },
      { label: 'Tick quyền theo khối', sub: 'Từng khối chức năng riêng' },
      { label: 'Lưu lại', sub: 'Áp dụng ngay lần đăng nhập sau', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🔐 Phân Quyền</b> → tab con <b>"👤 Người Dùng"</b> (mở sẵn), tìm đúng tài khoản → bấm <b>"Sửa"</b>. Màn tự sang tab con <b>"✏️ Đang Thêm / Sửa"</b>; lưu hoặc Hủy xong thì tự về danh sách.' },
      { role: 'Quản trị viên', text: 'kéo xuống khối <b>"Phân Quyền"</b> — cây quyền chia theo từng module (Văn Bản, Tài Chính, Nhân Sự, Vận Hành, Hệ Thống...), mỗi khối là 1 nhóm checkbox riêng, tick đúng quyền cần cấp.' },
      { role: 'Quản trị viên', text: '3 khối nhạy cảm Nhân Sự (Hồ Sơ/Hợp Đồng/Lương) hiện RIÊNG với ghi chú "không tự động mở cho admin" — phải tick tường minh dù tài khoản đã có quyền admin chung.' },
      { role: 'Quản trị viên', text: 'bấm <b>"Lưu Người Dùng &amp; Phân Quyền"</b> — quyền mới có hiệu lực ngay từ lượt tải lại trang / đăng nhập sau của tài khoản đó (không cần đăng xuất-vào lại ngay lập tức nếu đang F5 lại trang).' },
    ],
    footer: { left: [
      { label: 'Không có "vai trò" cố định theo mặc định', text: 'hệ thống không tự gán sẵn gói quyền theo chức danh — mỗi tài khoản là 1 tổ hợp quyền độc lập. Từ 11/2026, admin TỰ CHỌN được gán quyền theo chức danh nếu muốn (xem "Nhóm Phân Quyền" ở cột bên phải), nhưng đây vẫn là lựa chọn admin tự bật cho từng Nhóm, không phải cơ chế bắt buộc/mặc định của toàn hệ thống.' },
      { label: 'admin KHÔNG còn "toàn quyền tuyệt đối"', text: 'từ v23.28, `perms.admin=true` không tự mở 3 khối Hồ Sơ/Hợp Đồng/Lương Nhân Sự nữa — hạn chế rủi ro 1 tài khoản admin kỹ thuật vô tình xem được dữ liệu nhạy cảm không thuộc phạm vi công việc.' },
      { label: 'Tài khoản "admin" gốc luôn bị ÉP toàn quyền, không sửa/khoá được', text: 'bất kỳ ai sửa bản ghi tài khoản có username gốc là "admin" (kể cả chính admin tự sửa) đều bị server ÉP LẠI `perms:{admin:true}`, `groupIds:[]`, `permOverrides:null` ngay tại điểm lưu — không thể gỡ quyền/gán vào nhóm phân quyền cho tài khoản này. Cũng KHÔNG đổi được tên đăng nhập của tài khoản này (v23.68) — hệ thống luôn giữ đúng bất biến "luôn có 1 tài khoản tên admin toàn quyền", kể cả khi đổi tên thử trong cùng 1 lượt lưu.' },
      { label: 'Không tự khoá được chính mình, không được làm hệ thống hết Admin', text: 'server chặn cứng 2 tình huống: (1) tự đặt "active: false" cho chính tài khoản đang đăng nhập — kể cả gọi thẳng API cũng bị từ chối; (2) lưu 1 lượt khiến KHÔNG còn tài khoản nào giữ quyền Admin và đang hoạt động (`active` khác false) — báo lỗi ngay, không cho lưu.' },
      { label: 'Đổi nhóm không làm mất quyền cấp riêng (12/2026)', text: 'ở form Sửa, tick thêm nhóm thì quyền của nhóm được CỘNG vào các quyền đã cấp riêng cho người đó. Bỏ tick nhóm nào thì quyền của nhóm đó được gỡ theo, quyền riêng vẫn còn; riêng quyền Quản Trị phải tự bỏ tick. Cách này chỉ áp dụng cho form Sửa: gỡ nhóm hàng loạt hoặc bỏ người khỏi ô thành viên của nhóm thì người đó vẫn giữ quyền đang có. Muốn người đó giữ một quyền của nhóm vừa bỏ thì tick lại quyền đó rồi mới Lưu.' },
      { label: 'Đổi Chức Danh thì cây quyền cập nhật ngay (12/2026)', text: 'chức danh (hoặc vị trí kiêm nhiệm) có nhóm quyền tự áp dụng thì khi chọn, quyền của nhóm hiện ngay trên cây, kèm dòng "🎖️ Tự áp dụng theo Chức Danh" ghi tên nhóm. Đổi sang chức danh khác thì quyền của nhóm cũ được gỡ, quyền riêng vẫn còn. Người đã bị lưu thiếu quyền trước bản này: mở Sửa, tick lại quyền còn thiếu rồi Lưu.' },
      { label: 'Tick thêm Nhóm Phân Quyền KHÔNG còn tự ý gỡ quyền Admin của tài khoản khác tên "admin" (11/2026)', text: 'LỖI THẬT RẤT NGHIÊM TRỌNG đã vá, theo báo cáo trực tiếp của người dùng ("sửa quyền của tôi, add vào 1 nhóm quyền khác, bị mất quyền admin luôn, mấy lần rồi"): trước đây tick thêm 1 Nhóm Phân Quyền (hầu như không có admin:true trong quyền nền) cho 1 tài khoản ĐANG LÀ ADMIN (không phải tài khoản gốc tên "admin" — tài khoản đó đã được khoá cứng riêng, xem mục ngay trên) sẽ ÂM THẦM vẽ lại cả cây quyền theo đúng quyền nền của Nhóm, bỏ tick luôn checkbox "👑 Quản Trị Viên (Admin)" mà không cảnh báo gì — bấm Lưu là mất quyền Admin ngay, không có đường lùi ngoài nhờ 1 admin khác cấp lại. Nay: (1) tick Nhóm không còn tự ý bỏ tick Admin nếu đang tích; (2) bấm "Lưu Người Dùng &amp; Phân Quyền" mà hệ thống PHÁT HIỆN 1 tài khoản đang là Admin sắp MẤT quyền Admin sau khi lưu (vì bất kỳ lý do gì) sẽ LUÔN hỏi xác nhận tường minh trước — Huỷ để tích lại Admin, OK nếu thật sự cố ý gỡ. Mọi lượt gỡ quyền Admin thành công (qua bất kỳ đường nào, kể cả Nhập Excel/Ma Trận) đều để lại 1 dòng Nhật Ký Hệ Thống mức cảnh báo để tra lại sau.' },
    ], right: [
      { label: 'Tick module là nhân viên dùng được (từ v33.28)', text: 'tick một module thì hệ thống tự tick luôn các mục con dành cho nhân viên; mục quản lý, cấu hình, báo cáo để trống, quản trị tự chọn. Lưu mà có module chưa tick mục con nào thì hệ thống hỏi trước. Ma Trận Excel và Sửa Nhanh không tự tick mục con.' },
      { label: 'Quyền truy cập không tick sẵn (từ v33.27)', text: 'tạo người dùng hoặc nhóm mới, kể cả Nhập Excel và Mã NV ↔ Tài Khoản không gán nhóm, thì mục Quyền Truy Cập Module để trống, quản trị tự chọn. Người và nhóm đã có giữ nguyên. Thêm người vào nhóm mà họ sẽ mất module đang dùng thì hệ thống hỏi trước.' },
      { label: 'Nhóm Phân Quyền', text: 'mẫu quyền dựng sẵn (ô "Nhóm Phân Quyền" ngay trong form Sửa Người Dùng) gom nhiều quyền phê duyệt lại thành 1 "vai trò ảo" để gán nhanh cho người mới — không thay thế cây quyền chi tiết, chỉ là lối tắt khi cấp hàng loạt. Khác "🧩 Nhóm Quyền Đặc Biệt" (nay ở tab "🔀 Nghiệp Vụ Nâng Cao") — đó là 3 cấu hình chung toàn hệ thống, không phải mẫu quyền theo người. Thêm người vào nhóm có 2 cách ĐỘC LẬP, dùng cùng lúc được: (1) tick tay từng người ở "👥 Thành Viên Nhóm" (như trước), (2) từ 11/2026, chọn 1-nhiều <b>Chức Danh</b> ở "🏷️ Tự Động Thêm Thành Viên Theo Chức Danh" — MỌI tài khoản đang/sau này giữ đúng chức danh đó tự động nhận quyền nền của nhóm, không cần tick tay, kể cả người mới đổi chức vụ sau này.' },
      { label: '"Xem Toàn Bộ Mục Nghiệp Vụ"', text: 'quyền admin-grant riêng (`nghiepVuViewAll`) cho phép 1 tài khoản đọc hết tài liệu Nghiệp Vụ mà không cần cấp quyền module thật — dùng cho đào tạo/kiểm toán nội bộ. KHÔNG áp dụng cho khu Hệ Thống (khu vực này luôn đòi `perms.admin` thật, không bypass được).' },
      { label: 'Chọn siêu thị đổi sang ô tìm-kiếm-gõ-chọn (10/2026)', text: '2 khối "🧾 Duyệt Nhập/Hủy Đơn Hàng Siêu Thị" (mục 22. Vận Hành) và "Phạm Vi Kiểm Soát" (mục 23. Checklist Đánh Giá Siêu Thị) trước đây là lưới checkbox 2-3 cột khiến tên siêu thị dài bị cắt ngắn/không nhìn thấy hết — nay đổi sang ô gõ để tìm rồi bấm chọn (giống ô chọn Đơn Vị/Chức Danh ở "🧩 Nhóm Quyền Đặc Biệt"), mỗi siêu thị đã chọn hiện thành 1 thẻ (chip) có nút ✕ để bỏ chọn nhanh. Vẫn giữ nguyên checkbox "ALL" riêng — tick ALL thì ô chọn siêu thị tự mờ đi (không cần chọn từng cái).' },
    ] },
  },
  sysPermMatrix: {
    icon: '🧮', title: 'Ma Trận Phân Quyền', badge: 'Chỉ Quản Trị Viên',
    desc: 'Từ 10/2026 — xuất/nhập hàng loạt qua Excel toàn bộ quyền dạng Có/Không (bật/tắt) của Người Dùng hoặc Nhóm Phân Quyền, thay vì phải tick tay từng ô cho từng người. Cột của file Excel tự sinh động theo đúng quyền đang có trong hệ thống (không lệch với cây quyền ở mục 🔑 Phân Quyền khi có quyền mới về sau), đặt tên TIẾNG VIỆT đúng như nhãn checkbox thật cho dễ đọc. Mỗi file có NHIỀU SHEET (mỗi khối quyền — Tài Liệu, Hợp Đồng, Nhân Sự... — 1 sheet riêng, KHÔNG còn dồn hết ~130 cột vào 1 sheet phẳng), cột Username/HoTen/PhongBan (hoặc TenNhom/MoTa) lặp lại ở mọi sheet để mở riêng sheet nào cũng biết đang xem quyền của ai. Từ 10/2026 (đợt 2) có thêm nút <b>"🖊️ Sửa Nhanh Trên Web"</b> — tick trực tiếp ngay trên trình duyệt cho 1 khối quyền tại 1 thời điểm, KHÔNG cần tải/sửa/nhập lại Excel — dùng khi chỉ cần đổi vài ô nhanh gọn; Excel vẫn là lựa chọn tốt hơn khi sửa số lượng lớn hoặc cần gửi cho người khác duyệt ngoài hệ thống.',
    flow: { ariaLabel: 'Quy trình xuất-sửa-nhập Ma Trận Phân Quyền', chain: [
      { label: 'Xuất Excel', sub: 'Người Dùng hoặc Nhóm Phân Quyền' },
      { label: 'Sửa hàng loạt trên Excel', sub: 'Đổi Y/N ở cột tiếng Việt' },
      { label: 'Nhập lại + xem trước', sub: 'Đối chiếu, chỉ áp dụng dòng có thay đổi', kind: 'decision' },
      { label: 'Xác Nhận Áp Dụng', sub: 'Ghi trực tiếp vào hệ thống', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Bấm Xác Nhận', rejectLabel: 'Bấm Hủy', rejectBox: { label: 'Không thay đổi gì', sub: 'Huỷ bỏ toàn bộ file vừa đọc' }, loopBackToIndex: 0, loopBackLabel: 'Sửa lại file rồi nhập lại' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🔐 Phân Quyền</b> → tab con <b>"🧮 Ma Trận & Gán Hàng Loạt"</b> (khối Gán/Gỡ Nhóm hàng loạt cũng ở đây).' },
      { role: 'Quản trị viên', text: 'bấm <b>"📤 Xuất Excel Người Dùng"</b> (1 dòng = 1 tài khoản) hoặc <b>"📤 Xuất Excel Nhóm Phân Quyền"</b> (1 dòng = 1 nhóm) — mỗi loại là 1 file .xlsx RIÊNG, không gộp chung.' },
      { role: 'Quản trị viên', text: 'mở file Excel vừa tải: mỗi cột quyền có TÊN TIẾNG VIỆT đúng như nhãn checkbox thật ở cây phân quyền (VD "Hành Chính &gt; Đăng Ký Xe", "Đăng Ký Xe — Người Điều Hành Xe...") — gõ <b>Y</b>/<b>N</b> để bật/tắt (file cũ còn ghi TRUE/FALSE từ trước 10/2026 vẫn nhập lại được bình thường). Quyền hiếm chưa có nhãn tiếng Việt vẫn hiện được, chỉ ở dạng kỹ thuật <b>"Q_&lt;tên quyền&gt;"</b>. Cột "NhomPhanQuyen" (sheet Người Dùng) và "BaoCao_MucBoSung" (cả 2 sheet) nhận nhiều giá trị cách nhau bằng dấu <b>;</b>. KHÔNG đổi cột đầu tiên (Username/TenNhom) — đó là khoá để hệ thống nhận diện đúng ai/nhóm nào.' },
      { role: 'Quản trị viên', text: 'sửa xong, bấm <b>"📥 Import Người Dùng"</b> hoặc <b>"📥 Import Nhóm Phân Quyền"</b> tương ứng đúng file vừa sửa → hệ thống hiện bảng xem trước, chỉ liệt kê dòng THỰC SỰ có thay đổi so với dữ liệu hiện tại, dòng nào không tìm thấy/trùng trong file sẽ báo rõ và không cho tick.' },
      { role: 'Quản trị viên', text: 'bỏ tick dòng nào không muốn áp dụng, rồi bấm <b>"✅ Xác Nhận Áp Dụng"</b> — quyền mới có hiệu lực ngay từ lượt tải lại trang / đăng nhập sau của người đó.' },
      { role: 'Quản trị viên', text: '<i>(lối tắt, không cần Excel)</i> bấm <b>"🖊️ Sửa Nhanh Trên Web"</b> ngay cạnh 4 nút Xuất/Import → chọn Người Dùng hoặc Nhóm Phân Quyền, chọn 1 "Khối quyền" (VD "Đăng Ký Xe", "Nhân Sự"...) → bảng hiện đúng người/nhóm là hàng (dòng), quyền trong khối là cột (tiêu đề cột nằm NGANG, từ 10/2026), tick trực tiếp từng ô → bấm <b>"💾 Lưu Thay Đổi"</b> — chỉ những ô THỰC SỰ đổi mới được lưu, tài khoản "admin" gốc luôn bị khoá ô (không sửa được).' },
    ],
    footer: { left: [
      { label: 'Chỉ áp dụng quyền dạng Có/Không', text: 'quyền theo PHẠM VI (VD chỉ cho xem 1 số phòng ban/siêu thị cụ thể, không phải toàn bộ) và các trường không phải Có/Không (mức phê duyệt IT, danh sách phòng ban upload...) KHÔNG có trong ma trận — vẫn phải vào form Sửa Người Dùng/Sửa Nhóm ở mục 🔑 Phân Quyền để chỉnh tay phần này.' },
      { label: 'Nhập theo Nhóm sẽ cập nhật NGAY cho mọi thành viên', text: 'sửa quyền 1 Nhóm Phân Quyền qua ma trận cũng áp dụng ngay cho TẤT CẢ người đang thuộc nhóm đó (giống hệt khi sửa tay ở khối "🗂️ Nhóm Phân Quyền"), không phải chỉ ảnh hưởng riêng bản ghi nhóm.' },
      { label: 'Tài khoản "admin" gốc không đổi được qua đây', text: 'dòng Username="admin" trong file Người Dùng bị bỏ qua khi áp dụng — tài khoản này luôn bị hệ thống ép giữ toàn quyền, xem thêm mục 🔑 Phân Quyền.' },
      { label: '"Sửa Nhanh Trên Web" chỉ 1 Khối quyền/lần', text: 'bảng chỉ hiện đúng các cột quyền thuộc 1 "Khối" đang chọn (đổi Khối ở ô chọn ngay cạnh) để bảng đủ gọn hiện hết trên màn hình, không nhồi hết ~130 cột như Excel — cũng KHÔNG đổi được Nhóm Phân Quyền hay "Báo Cáo - Mục Bổ Sung" qua bảng này, 2 việc đó vẫn làm ở form Sửa Người Dùng/Sửa Nhóm hoặc qua Excel.' },
    ], right: [
      { label: 'Vì sao Người Dùng và Nhóm Phân Quyền vẫn là 2 file riêng', text: 'dù máy chủ giờ đã đọc được nhiều sheet trong 1 file, Người Dùng và Nhóm Phân Quyền vẫn tách 2 file .xlsx riêng vì là 2 khái niệm khác hẳn nhau ("1 dòng = 1 người" và "1 dòng = 1 nhóm") — chỉ các khối quyền BÊN TRONG cùng 1 loại (Tài Liệu, Hợp Đồng, Nhân Sự...) mới gộp chung 1 file, mỗi khối 1 sheet.' },
      { label: 'Sửa nhầm 2 sheet khác nhau cho cùng 1 người/nhóm', text: 'cột Username/TenNhom xuất hiện lại ở MỌI sheet (đúng thiết kế) — hệ thống tự gộp lại khi import, KHÔNG coi là trùng lặp lỗi. Chỉ báo lỗi trùng khi CÙNG 1 Username/TenNhom xuất hiện từ 2 DÒNG trở lên TRONG CHÍNH 1 SHEET (VD dán nhầm trùng dòng).' },
      { label: 'Cột "BaoCao_MucBoSung"', text: 'ứng với các tab Báo Cáo được mở THÊM ngoài quyền vận hành thông thường (VD người không có quyền Vận Hành nhưng vẫn cần xem tab Báo Cáo Vận Hành) — gõ đúng danh sách tab cách nhau bằng dấu ";", để trống nghĩa là không mở thêm tab nào.' },
    ] },
  },
  sysAuditUser: {
    icon: '🔍', title: 'Audit Người Dùng', badge: 'Chỉ Quản Trị Viên',
    desc: 'Từ 11/2026, mở rộng từ "🔍 Audit Quy Trình" (quét lỗ hổng phê duyệt) theo yêu cầu người dùng — quét chủ động 4 điểm liên quan TÀI KHOẢN: tài khoản còn hoạt động dù hồ sơ Nhân Sự đã ghi nghỉ việc (lỗ hổng bảo mật thật), tài khoản lâu không đăng nhập, danh sách tài khoản admin, và quyền "Người Duyệt" (canBeApprover) đang KHÔNG được dùng ở đâu cả — rà soát chủ động thay vì chờ phát hiện lỗi.',
    flow: { ariaLabel: 'Quy trình quét + xử lý', chain: [
      { label: 'Quét (tự bấm hoặc tự động hằng ngày)', sub: 'Đọc Hồ Sơ Nhân Sự + Người Dùng + cấu hình duyệt' },
      { label: 'Liệt kê từng phát hiện', sub: 'NGHIÊM TRỌNG / CẢNH BÁO / THÔNG TIN' },
      { label: '3 kênh báo: màn quét + thẻ Dashboard + Email', sub: 'Chỉ khi có thay đổi thật', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị</b> → bấm nút <b>"🔍 Audit Người Dùng"</b> ở thanh tab con.' },
      { role: 'Quản trị viên', text: 'bấm <b>"🔄 Quét Ngay"</b> — danh sách phát hiện hiện ngay dưới, sắp xếp NGHIÊM TRỌNG lên đầu.' },
      { role: 'Quản trị viên', text: '<b>NGHIÊM TRỌNG</b> (đỏ) = tài khoản vẫn ACTIVE dù hồ sơ Nhân Sự đã ghi NGHỈ VIỆC — rà soát và khoá tài khoản ngay nếu đúng là đã nghỉ thật (từ v33.23 hệ thống tự khoá khi hết ngày làm việc cuối; dòng này thường là người nghỉ từ trước đó). <b>CẢNH BÁO</b> (vàng) = tài khoản lâu không đăng nhập. <b>THÔNG TIN</b> (xanh) = danh sách admin/quyền duyệt dư thừa, chỉ để rà soát chủ động, không phải lỗi.' },
      { role: 'Quản trị viên', text: 'đổi <b>"Ngưỡng lâu không đăng nhập"</b> (mặc định 90 ngày) ngay trên màn — đổi xong tự lưu, áp dụng từ lần quét kế tiếp.' },
      { role: 'Quản trị viên', text: 'tick <b>"📧 Tự động quét hằng ngày + gửi email khi có thay đổi"</b> — CHỈ gửi email cho admin có email khi danh sách phát hiện THỰC SỰ thay đổi, không spam lặp lại.' },
      { role: 'Quản trị viên', text: 'ngoài màn này, Dashboard tự hiện thẻ <b>"👤 Audit Người Dùng có phát hiện"</b> kèm số lượng khi lần quét gần nhất còn phát hiện — bấm vào nhảy thẳng tới đúng màn này.' },
    ],
    footer: { left: [
      { label: 'A4 khớp CẢ 2 cách gán người duyệt', text: 'quyền "Người Duyệt" chỉ bị coi là dư thừa khi KHÔNG khớp cả theo "Theo Người" (PEOPLE mode, chọn tay) lẫn "Theo Vị Trí" (POSITION mode, kể cả qua Vị Trí Kiêm Nhiệm) — tránh báo nhầm người đang duyệt thật qua vị trí.' },
      { label: 'Không có "hết hạn mật khẩu"', text: 'hệ thống hiện chỉ có "bắt đổi mật khẩu 1 lần" (mustChangePassword), không lưu thời điểm đổi mật khẩu gần nhất — audit không làm được mục này, cần thêm nghiệp vụ mới nếu người dùng muốn.' },
    ], right: [
      { label: 'Dữ liệu audit không lộ qua đồng bộ dữ liệu chung', text: 'kết quả quét/cấu hình lưu qua route riêng, gác quyền admin cho CẢ đọc lẫn ghi — nhạy cảm hơn mức thường vì hé lộ trạng thái tài khoản/quyền của toàn hệ thống.' },
    ] },
  },
  sysUsers: {
    icon: '👥', title: 'Người Dùng', badge: 'Chỉ Quản Trị Viên',
    desc: 'Tạo/sửa/khoá tài khoản đăng nhập — hỗ trợ tạo hàng loạt (điền nhiều người vào 1 danh sách tạm rồi lưu 1 lần) tiện khi nhận nhiều nhân viên mới cùng đợt.',
    flow: { ariaLabel: 'Quy trình tạo tài khoản hàng loạt', chain: [
      { label: 'Điền form 1 người', sub: 'Thêm vào danh sách tạm' },
      { label: 'Lặp lại nhiều người', sub: 'Chưa gửi lên server' },
      { label: 'Kiểm tra trùng tên', sub: 'Cả danh sách tạm lẫn tài khoản cũ', kind: 'decision' },
      { label: 'Lưu Tất Cả Danh Sách', sub: 'Tạo cùng lúc toàn bộ', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Không trùng', rejectLabel: 'Trùng tên đăng nhập', rejectBox: { label: 'Báo lỗi trùng', sub: 'Chỉ rõ dòng nào trùng' }, loopBackToIndex: 0, loopBackLabel: 'Sửa lại tên đăng nhập' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🔐 Phân Quyền</b> → tab con <b>"👤 Người Dùng"</b> → bấm <b>"+ Thêm Người Dùng Mới"</b> → điền Vị Trí (HO/Siêu Thị), Tên đăng nhập, Mật khẩu, Họ và Tên, Email, Số điện thoại, Phòng Ban (hoặc Siêu Thị), Chức Danh.' },
      { role: 'Quản trị viên', text: 'tạo hàng loạt: điền xong 1 người → bấm <b>"➕ Thêm Vào Danh Sách"</b> (chưa gửi lên server) thay vì lưu ngay, lặp lại cho từng người tiếp theo — danh sách tạm hiện ở khối "📋 Danh Sách Người Dùng Chờ Lưu".' },
      { role: 'Quản trị viên', text: 'điền xong hết danh sách tạm → bấm <b>"💾 Lưu Tất Cả Danh Sách"</b> — hệ thống tự kiểm tra trùng tên đăng nhập (cả trong danh sách tạm lẫn với tài khoản đã có) trước khi tạo, báo rõ dòng nào trùng nếu có.' },
      { role: 'Quản trị viên', text: 'tạo 1 người lẻ thì bấm thẳng <b>"Lưu Người Dùng &amp; Phân Quyền"</b> (nút tím ngoài cùng bên phải) thay vì đưa vào danh sách chờ.' },
      { role: 'Quản trị viên', text: 'tài khoản mới chỉ có quyền tối thiểu — bấm <b>"Sửa"</b> lại đúng tài khoản đó ở tab con "👤 Người Dùng" để tick quyền (xem mục 🔑 Phân Quyền).' },
      { role: 'Quản trị viên', text: 'tạo hàng loạt bằng Excel (đợt HO/Siêu Thị lớn): bấm <b>"📄 Tải File Mẫu (.xlsx)"</b> — file mẫu có đủ 9 cột khớp ĐÚNG form tạo tay (username/pass/name/email/phone/dept/jobtitle/postype/startdate), điền xong bấm <b>"📥 Import Excel"</b> chọn file lên để xem trước.' },
      { role: 'Quản trị viên', text: 'ở bảng xem trước, dòng nào có Vị Trí/Phòng Ban (Siêu Thị)/Chức Danh/Ngày Vào Làm Việc KHÔNG khớp đúng danh mục hiện có sẽ bị CHẶN CỨNG (không có ô tick, cột "Ghi chú" nêu rõ lỗi) — phải sửa lại đúng trong file Excel rồi tải lên lại, không có cách nào nhập dòng lỗi qua được.' },
      { role: 'Quản trị viên', text: 'dòng hợp lệ mới có ô tick "Nhập?" (hoặc chọn Bỏ qua/Ghi đè nếu username đã có tài khoản) — bấm <b>"✅ Xác Nhận Import"</b> để tạo/ghi đè hàng loạt.' },
      { role: 'Quản trị viên', text: '(33.81) đặt lại mật khẩu cho nhiều người: vào <b>Hệ Thống → Quản Trị → Phân Quyền</b> → tab con <b>"🔑 Đặt Lại Mật Khẩu Hàng Loạt"</b> → tải file mẫu, điền cột <b>Mã Nhân Viên</b> (để trống mật khẩu thì hệ thống tự tạo) → chọn file, xem trước → bấm <b>"Đặt lại mật khẩu cho … người"</b> → <b>tải danh sách mật khẩu tạm</b> ngay, sau đó không xem lại được. Người được đặt lại bị đăng xuất khỏi mọi máy và phải tự đổi mật khẩu ở lần đăng nhập tới.' },
      { role: 'Quản trị viên', text: '<i>(11/2026)</i> tick <b>"🔑 Chỉ hiện tài khoản CHƯA đổi mật khẩu tạm"</b> (ngay trên bảng danh sách) để lọc nhanh ra những ai CHƯA từng đăng nhập/đổi mật khẩu lần đầu — tiện rà soát sau khi tạo/nhập hàng loạt tài khoản mới.' },
      { role: 'Quản trị viên', text: '<i>(10/2026)</i> gán Nhóm Phân Quyền cho NHIỀU người cùng lúc thay vì mở từng người: tick chọn ở cột đầu bảng danh sách (bỏ trống với tài khoản "admin" gốc — không chọn được) → thanh <b>"Đã chọn N người dùng"</b> hiện ra → chọn Nhóm Phân Quyền ở ô sổ xuống → bấm <b>"➕ Gán Vào Nhóm"</b> hoặc <b>"➖ Gỡ Khỏi Nhóm"</b>. Chỉ áp dụng cho các dòng đang hiển thị TRÊN TRANG hiện tại (đổi trang/gõ ô tìm kiếm sẽ làm mất lựa chọn cũ).' },
    ],
    footer: { left: [
      { label: 'Liên kết Phân Quyền', text: 'tạo tài khoản xong chưa có quyền gì đáng kể — luôn phải sang màn Phân Quyền tick đúng/đủ quyền cho tài khoản vừa tạo.' },
      { label: 'Import Excel: server chỉ đọc thô, không tự đoán/mặc định', text: 'Vị Trí phải đúng "HO" hoặc "STORE", Phòng Ban/Siêu Thị phải khớp ĐÚNG TÊN đang có trong Quản Lý Danh Mục (không phân biệt hoa/thường), Chức Danh nếu điền cũng phải khớp danh mục theo đúng Vị Trí (HO dùng danh mục Chức Danh Khối Văn Phòng, Siêu Thị dùng danh mục Chức Danh Siêu Thị) — để trống Chức Danh/Ngày Vào Làm Việc vẫn hợp lệ (2 trường tuỳ chọn, giống form tay).' },
      { label: 'Đặt mật khẩu cho người khác phải đủ mạnh + tự bắt đổi lại', text: 'admin gõ mật khẩu mới cho 1 tài khoản (tạo mới hoặc reset) bị kiểm tra độ mạnh THẬT ở server (cùng chuẩn với người dùng tự đổi mật khẩu, xem `lib/passwordPolicy.js`) — không còn đặt được mật khẩu yếu tuỳ ý như trước. Mật khẩu đặt hộ chỉ có giá trị cho LẦN ĐĂNG NHẬP ĐẦU: hệ thống tự gắn `mustChangePassword=true`, buộc chính người đó tự đổi lại ngay sau khi vào được, và tự huỷ mọi phiên đăng nhập cũ của tài khoản đó.' },
      { label: 'Tài khoản "admin" gốc là ngoại lệ đặc biệt', text: 'không đổi được tên đăng nhập, luôn bị ép giữ nguyên toàn quyền (`perms.admin=true`) dù có sửa cây quyền hay gán nhóm phân quyền thế nào — xem thêm mục 🔑 Phân Quyền.' },
      { label: '🔐 Số Phiên Đăng Nhập Đồng Thời Tối Đa (11/2026)', text: 'mặc định MỌI tài khoản chỉ được đăng nhập 1 nơi tại 1 thời điểm (đăng nhập máy/thiết bị mới sẽ hỏi xác nhận rồi đá phiên cũ nhất). Admin có thể tăng số này (ô trong form Sửa Người Dùng, VD đặt 3) cho TỪNG tài khoản cụ thể cần dùng nhiều máy/thiết bị cùng lúc (máy pha chế dùng chung, tài khoản IT cần mở song song điện thoại + máy tính...) — khi vượt quá số cho phép, hệ thống vẫn hỏi xác nhận trước khi đá ĐÚNG phiên cũ nhất, không đá cả loạt. Đổi mật khẩu/PIN/gỡ xác thực 2 lớp vẫn luôn đá TOÀN BỘ phiên đang mở của tài khoản đó, không phân biệt số phiên đang cho phép.' },
    ], right: [
      { label: '🏷️ Vị Trí Kiêm Nhiệm', text: 'trường tuỳ chọn ở form Sửa Người Dùng — gán thêm 1-2 vị trí (chức danh+phòng ban) phụ để người đó được tính là người duyệt "Theo vị trí" ở module khác, KHÔNG đổi chức danh/phòng ban chính thức, không ảnh hưởng Quản Lý Trực Tiếp/KPI.' },
      { label: 'Không tự khoá được chính mình / không để hệ thống hết Admin', text: 'áp dụng CHUNG cho cả màn tạo tài khoản này: không lưu được nếu đang tự khoá (active:false) chính tài khoản đang đăng nhập, hoặc nếu lượt lưu khiến không còn tài khoản Admin nào đang hoạt động — xem chi tiết ở mục 🔑 Phân Quyền.' },
    ] },
  },
  sysWorkflow: {
    icon: '🔀', title: 'Quy Trình & Phê Duyệt', badge: 'Chỉ Quản Trị Viên',
    desc: 'Cấu hình người duyệt cho từng bước của hơn 15 module dùng chung 1 engine phê duyệt (Tài Liệu, Văn Bản Trình, Đăng Ký Xe, Hợp Đồng, Hỗ Trợ IT, Ngân Sách, Thanh Toán, Vận Hành - Đặt Hàng...) — mỗi bước của mỗi phòng ban/tier cấu hình độc lập.',
    flow: { ariaLabel: 'Quy trình cấu hình 1 bước duyệt', chain: [
      { label: 'Chọn module + bước', sub: 'Mỗi phòng ban/tier riêng' },
      { label: 'Chọn cách gán người duyệt', sub: 'Theo người / phòng ban / vị trí' },
      { label: 'Lưu', sub: 'Có hiệu lực ngay cho hồ sơ mới', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → 🔄 Quy Trình & Phê Duyệt</b> → chọn đúng module (VD "Hợp đồng - Phê duyệt") → chọn đúng phòng ban/mức cần cấu hình.' },
      { role: 'Quản trị viên', text: 'với từng bước, chọn 1 trong 3 chế độ: <b>Theo người</b> (chọn tay 1-nhiều người cụ thể), <b>Theo phòng ban</b> (toàn bộ người có quyền "Người duyệt" thuộc phòng ban đó), hoặc bật toggle <b>"🧭 Theo vị trí"</b> rồi chọn 1-nhiều vị trí (cặp chức danh+phòng ban, khai báo sẵn ở <b>Hệ Thống → 🔀 Nghiệp Vụ Nâng Cao → 🧩 Nhóm Quyền Đặc Biệt</b>).' },
      { role: 'Quản trị viên', text: 'tuỳ chọn: đặt <b>"Nhãn hành động"</b> riêng cho bước (VD "Xác Nhận"/"Thẩm Định" thay vì mặc định "Phê Duyệt") tại khối <b>"🛠️ Định Nghĩa Các Mẫu Bước Phê Duyệt"</b> — nhãn tự áp dụng cả ở nút bấm lẫn chân ký in, không đổi logic phân quyền/chuyển bước.' },
      { role: 'Quản trị viên', text: 'bấm <b>"Lưu"</b> — xác nhận người thật đang giữ đúng vị trí/thuộc phòng ban đó đã có quyền "Người duyệt" (tick ở Phân Quyền), nếu chưa thì khớp vị trí vẫn không duyệt được.' },
      { role: 'Quản trị viên', text: 'cần set nhanh số bước cho nhiều module cùng lúc: vào <b>Hệ Thống → 🔀 Nghiệp Vụ Nâng Cao → ⚡ Áp Dụng Nhanh</b> — chọn 1 mẫu quy trình có sẵn, bấm "🔍 Xem Trước" rồi "⚡ Áp Dụng" (chỉ điền phòng ban/mức đang THIẾU cấu hình, không tự gán người duyệt).' },
      { role: 'Quản trị viên', text: 'muốn Áp Dụng Nhanh TỰ GÁN LUÔN người duyệt Bước 1 theo đúng chức danh (VD "Trưởng Phòng") của TỪNG phòng ban/mức đang áp dụng (từ 10/2026): ở khối "3. Gán người duyệt theo Chức Danh HOẶC theo Người Cụ Thể cho từng bước", bật "🧭 Gán theo Chức Danh" cho Bước 1 → bật thêm "🏢 Tự động khớp đúng phòng ban của từng mục" (CHỈ có ở Bước 1) → chọn chức danh (không ghép phòng ban, phòng ban sẽ tự khớp) → Lưu rồi Áp Dụng. Mỗi phòng ban/mức sẽ tự ra ĐÚNG người giữ chức danh đó của RIÊNG mình, không lộ chéo sang phòng ban khác.' },
      { role: 'Quản trị viên', text: 'muốn Áp Dụng Nhanh gán NGAY (các) người CỤ THỂ (không theo chức danh) làm người duyệt 1 bước cho TẤT CẢ phòng ban/mức trong phạm vi đang áp dụng (từ 11/2026): ở cùng khối "3...", bật <b>"👤 Gán Người Cụ Thể"</b> cho bước đó (tự tắt "🧭 Gán theo Chức Danh" nếu đang bật — 1 bước chỉ chọn ĐÚNG 1 trong 2 cách) → gõ tìm và chọn 1-nhiều người → Lưu rồi Áp Dụng. (Các) người đó sẽ là người duyệt bước này ở MỌI mục trong phạm vi, GIỐNG NHAU cho mọi phòng ban (không tự khớp theo từng phòng ban như "Theo Chức Danh").' },
    ],
    footer: { left: [
      { label: 'Điểm bảo mật cốt lõi', text: 'khớp đúng vị trí/phòng ban chỉ là điều kiện LỌC BỚT — người đó vẫn phải có quyền "Người duyệt" (canBeApprover) riêng mới thực sự duyệt được, kể cả khi tên/vị trí đã đúng như cấu hình.' },
      { label: '🏢 Tự động khớp phòng ban (từ 10/2026, chỉ Bước 1)', text: 'trước đây "Theo Chức Danh" ở Áp Dụng Nhanh dùng CHUNG 1 danh sách chức danh cho MỌI phòng ban/mức được chọn — để trống phòng ban thì khớp chức danh đó CẢ CÔNG TY (VD Trưởng Phòng A duyệt được cả hồ sơ Phòng B). Bật "Tự động khớp đúng phòng ban của từng mục" giải quyết đúng lỗi này — chỉ dùng được ở Bước 1 (các bước sau thường là cấp cao hơn, không theo phòng ban của người đăng ký).' },
    ], right: [
      { label: 'Áp Dụng Nhanh không ghi đè', text: 'phòng ban/mức nào ĐÃ được cấu hình từ trước (kể cả chỉ mới chọn số bước) luôn được giữ nguyên — Áp Dụng Nhanh chỉ điền vào chỗ đang trống, không đụng cấu hình đã có.' },
    ] },
  },
  sysWorkflowAudit: {
    icon: '🔍', title: 'Audit Quy Trình', badge: 'Chỉ Quản Trị Viên',
    desc: 'Từ 11/2026 — quét toàn hệ thống tìm "lỗ hổng phê duyệt": bước/phòng ban/mức nào đang cấu hình nhưng KHÔNG CÒN người duyệt nào active (VD người duyệt bị disable/đổi phòng ban, hoặc cấu hình theo vị trí nhưng chưa gắn ai). Dùng ĐÚNG hàm thật hệ thống dùng để chặn gửi hồ sơ (<code>findMissingApproverStep()</code>) — không tự suy luận riêng, đảm bảo không lệch với hành vi thật. Phạm vi: 11 module engine chính (Tài Liệu/Văn Bản Trình/Đăng Ký Xe/VP Mua-Sửa/VPP/Hợp Đồng x2/Phê Duyệt Giá x2/Vận Hành x2/Thanh Toán/Ngân Sách) + Nhóm Phê Duyệt (Trình/HĐ) + 10 Nhóm Phê Duyệt Cuối. Từ v33.19 thêm Công & Phép, Làm Thêm và Đánh Giá KPI. KHÔNG bao gồm: luồng Onboarding/Đào Tạo/Phòng Họp (chưa dùng engine này) và <code>budgetApprovedDeptWorkflows</code> (rỗng là THIẾT KẾ, có người budgetManage xử lý thay — không phải lỗ hổng).',
    flow: { ariaLabel: 'Quy trình quét + nhận cảnh báo', chain: [
      { label: 'Quét (tự bấm hoặc tự động hằng ngày)', sub: 'Dùng lại logic duyệt thật' },
      { label: 'Liệt kê từng lỗ hổng', sub: 'CRITICAL (bắt buộc) / WARNING (tuỳ chọn)' },
      { label: '3 kênh báo: màn quét + thẻ Dashboard + Email', sub: 'Chỉ khi có thay đổi thật', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị</b> → bấm nút <b>"🔍 Audit Quy Trình"</b> ở thanh tab con (từ 11/2026 dời về đây, ngay cạnh "🔍 Audit Người Dùng"/"🔍 Audit Hệ Thống" — cả 3 audit gom về 1 chỗ cho dễ tìm, không còn nằm ở đầu tab "🔄 Quy Trình & Phê Duyệt" như trước).' },
      { role: 'Quản trị viên', text: 'bấm <b>"🔄 Quét Ngay"</b> để quét thật ngay lúc đó — danh sách lỗ hổng hiện ngay dưới, sắp xếp CRITICAL lên đầu, mỗi dòng ghi rõ module + phòng ban/tier/bước + lý do.' },
      { role: 'Quản trị viên', text: '<b>CRITICAL</b> (đỏ) = bước/nhóm BẮT BUỘC (khoá cứng ở Cấp) đang không có người duyệt nào — hồ sơ mới sẽ KHÔNG gửi được, cần xử lý ngay. <b>WARNING</b> (vàng) = bước/nhóm chỉ tuỳ chọn hiển thị, không chặn gửi hồ sơ nhưng vẫn nên rà soát.' },
      { role: 'Quản trị viên', text: 'tick/bỏ tick <b>"📧 Tự động quét hằng ngày + gửi email khi có thay đổi"</b> — bật thì mỗi ngày hệ thống tự quét, CHỈ gửi email cho mọi admin có email (+ CC thêm nếu cấu hình) khi danh sách lỗ hổng THỰC SỰ thay đổi (thêm lỗ hổng mới hoặc hết lỗ hổng cũ) — không spam lặp lại khi không có gì đổi.' },
      { role: 'Quản trị viên', text: 'ngoài màn này, Dashboard (mọi admin) tự hiện thẻ cảnh báo <b>"⚠️ Quy trình có lỗ hổng duyệt"</b> kèm số lượng khi lần quét gần nhất (của bất kỳ ai) còn lỗ hổng — bấm thẳng vào thẻ để nhảy tới đúng màn này.' },
    ],
    footer: { left: [
      { label: 'Không tự đoán logic duyệt riêng', text: 'engine audit tái dùng ĐÚNG hàm <code>findMissingApproverStep()</code> mà hệ thống dùng để chặn gửi hồ sơ thật — tổ hợp phòng ban/tier nào audit báo "không lỗ hổng" thì chắc chắn gửi hồ sơ thật cũng không bị chặn, không có khoảng lệch giữa audit và hành vi thật.' },
      { label: 'Submissions/Hợp Đồng — phòng ban CHƯA cấu hình KHÔNG bị báo lỗi', text: '2 module này có cơ chế dự phòng tự về tài khoản "admin" khi phòng ban chưa cấu hình gì — chỉ báo lỗ hổng khi chính tài khoản admin đó bị khoá (các module khác không có dự phòng này nên phòng ban trống luôn bị báo).' },
    ], right: [
      { label: 'QT Giá Bán Buôn — bỏ qua chiều "Ngành Hàng"', text: 'quy trình hỗn hợp theo Siêu Thị của Giá Bán Buôn còn có thêm lọc theo Ngành Hàng cho từng quy tắc — audit CHỈ quét các quy tắc KHÔNG giới hạn Ngành Hàng (mặc định) để tránh quét quá nhiều tổ hợp, 1 quy tắc chỉ áp dụng cho 1 Ngành Hàng cụ thể có thể có lỗ hổng mà audit chưa phát hiện được.' },
      { label: 'Dữ liệu audit không lộ qua đồng bộ dữ liệu chung', text: 'kết quả quét/cấu hình lưu qua route riêng, gác quyền admin cho CẢ đọc lẫn ghi — không lẫn vào luồng tải dữ liệu chung (nơi mọi tài khoản đã đăng nhập đều đọc được) vì tiết lộ cấu trúc phòng ban/quy trình nội bộ.' },
    ] },
  },
  sysAdvWorkflow: {
    icon: '🔀', title: 'Nghiệp Vụ Nâng Cao', badge: 'Chỉ Quản Trị Viên',
    desc: 'Từ v23.65 — 6 mục cấu hình quy trình/duyệt "nâng cao" gom về 1 chỗ (trước đây rải rác: Áp Dụng Nhanh/Quy Trình Hỗn Hợp — nay đổi tên "Quy Trình Đặt Hàng Siêu Thị" từ v23.66 — là 2 tab cấp cao nhất riêng; Nhóm Phê Duyệt Trình-HĐ/Nhóm Quyền Đặc Biệt bị giấu bên trong form Sửa 1 tài khoản ở Phân Quyền dù là cấu hình CHUNG toàn hệ thống, không gắn user nào). Từ v23.73, sidebar cũng bỏ luôn mục "⚡ Áp Dụng Nhanh" RIÊNG (dư thừa, đã nằm sẵn bên trong) — thay bằng đúng 1 lối vào thẳng "🔀 Nghiệp Vụ Nâng Cao". 10/2026 thêm sub-tab thứ 5 "🖊️ Nhóm Phê Duyệt Cuối" và sub-tab thứ 6 "🏪 QT Giá Bán Buôn (Siêu Thị)" (CÙNG CƠ CHẾ "🏬 Quy Trình Đặt Hàng Siêu Thị" nhưng cho người duyệt Phê Duyệt Giá Bán Buôn — xem mục riêng "Hỗ Trợ IT" để biết đầy đủ lý do cần tách riêng). Không đổi hành vi lưu của bất kỳ mục nào — chỉ đổi vị trí điều hướng cho dễ tìm.',
    isCustomFlow: true, customFlowRenderer: 'renderNVSysAdvWorkflowOverview', diagramTitle: 'Sơ đồ rút gọn (xem đủ 6 mục ở bước dưới)',
    steps: [
      { role: 'Quản trị viên', text: 'trên sidebar, "🔀 Nghiệp Vụ Nâng Cao" là 1 trong 5 mục ở dropdown "🛠️ Hệ Thống ▾" (⚙️ Quản Trị/📋 Biểu Mẫu/🔄 Quy Trình & Phê Duyệt/🔀 Nghiệp Vụ Nâng Cao/📎 Quản Lý Tệp File/📊 Log) — bấm thẳng mục đó để vào ĐÚNG màn Hệ Thống, đã mở sẵn tab "🔀 Nghiệp Vụ Nâng Cao" (giữ nguyên sub-tab đang mở dở lần gần nhất trong phiên, mặc định "🏬 Quy Trình Đặt Hàng Siêu Thị" nếu chưa từng mở).' },
      { role: 'Quản trị viên', text: 'ở THANH TAB TRÊN CÙNG (dính khi cuộn) ngay bên trong màn Hệ Thống, chọn 1 trong 6 sub-tab: <b>🏬 Quy Trình Đặt Hàng Siêu Thị</b> (ai duyệt từng bước đơn "Đặt Hàng Tại Siêu Thị", số bước vẫn cấu hình ở "Quy Trình & Phê Duyệt"), <b>🏪 QT Giá Bán Buôn (Siêu Thị)</b> (CÙNG CƠ CHẾ ngay trên nhưng cho người duyệt Phê Duyệt Giá Bán Buôn, có thêm dropdown "Đang xem Mức" vì mỗi 1-trong-4-mức Margin/Chiết Khấu có quy trình/người duyệt RIÊNG), <b>⚡ Áp Dụng Nhanh</b> (set nhanh số bước cho nhiều module cùng lúc), <b>🖋️ Nhóm Phê Duyệt Trình/HĐ</b> (nhóm phê duyệt tuỳ chọn cho Văn Bản Trình + Hợp Đồng), <b>🧩 Nhóm Quyền Đặc Biệt</b> (Đơn Vị Tham Gia Quy Trình/Nhóm Không Cấp VPP/Phòng Ban Tham Gia VPP/Vị Trí Tham Gia Quy Trình), hoặc <b>🖊️ Nhóm Phê Duyệt Cuối</b> (cùng cơ chế Nhóm Phê Duyệt Trình/HĐ nhưng cho 10 quy trình KHÁC, xem mục riêng ngay dưới).' },
      { role: 'Quản trị viên', text: 'mỗi sub-tab có nút <b>"💾 Lưu"</b> RIÊNG cho đúng phần đang sửa — không có nút Lưu chung cho cả 6 mục, đổi 1 mục không ảnh hưởng các mục còn lại.' },
      { role: 'Quản trị viên', text: '<b>"🧩 Nhóm Quyền Đặc Biệt" → "🏢 Đơn Vị Tham Gia Quy Trình"</b> (10/2026, đổi từ 1 danh sách phẳng sang NHIỀU NHÓM): bấm <b>"➕ Thêm Nhóm Đơn Vị Mới"</b>, đặt tên nhóm, chọn <b>Phòng Ban Trong Nhóm</b> + chọn <b>Quy Trình Áp Dụng</b> (các mục ở màn "🔄 Quy Trình & Phê Duyệt") — quy trình nào ĐÃ được 1 nhóm chọn thì màn cấu hình quy trình đó CHỈ hiện đúng Phòng Ban của nhóm; quy trình nào CHƯA nhóm nào chọn vẫn hiện đầy đủ Danh Mục Phòng Ban như trước. Mỗi quy trình chỉ nên thuộc 1 nhóm — bấm <b>"💾 Lưu Cấu Hình"</b> sẽ chặn lưu nếu phát hiện 1 quy trình bị chọn trùng ở 2 nhóm.' },
      { role: 'Quản trị viên', text: '<b>"🧩 Nhóm Quyền Đặc Biệt" → "🏢 Phòng Ban Tham Gia VPP"</b> (11/2026): gõ tìm rồi bấm chọn 1-nhiều Phòng Ban trong ô tìm-kiếm-chọn-nhiều rồi bấm <b>"💾 Lưu Danh Sách Phòng Ban"</b> — sau khi lưu, bảng "Nhân sự theo phòng ban" ở màn <b>Văn Phòng Phẩm → Kỳ Đăng Ký → ➕ Tạo Kỳ Mới</b> CHỈ còn hiện đúng các Phòng Ban đã chọn (thay vì toàn bộ Danh Mục Phòng Ban), đỡ rác khi công ty có nhiều phòng không bao giờ phát sinh đăng ký VPP. Để trống (mặc định) thì vẫn hiện đủ như trước, không ảnh hưởng gì.' },
      { role: 'Quản trị viên', text: '<b>"🖊️ Nhóm Phê Duyệt Cuối"</b> (10/2026): chọn 1 trong 10 quy trình ở dropdown đầu màn (📂 Tài Liệu, 🚗 Đăng Ký Xe, 🛒 Mua Bán VP, 🔧 Sửa Chữa VP, 🖇️ Văn Phòng Phẩm, 💰 Thanh Toán, 🏷️ Phê Duyệt Giá Bán Lẻ, 🏪 Phê Duyệt Giá Bán Buôn, 📦 Vận Hành - Đặt Hàng Tại Siêu Thị, 📦 Vận Hành - Đặt Hàng Tại HO — LOẠI TRỪ Hợp Đồng/Văn Bản Trình vì 2 quy trình đó dùng đúng sub-tab "🖋️ Nhóm Phê Duyệt Trình/HĐ" ở trên) — mỗi quy trình có bảng <b>Nhóm</b> (vai trò + thành viên gán sẵn, VD "Cấp Phê Duyệt Cuối Cùng") và bảng <b>Cấp</b> (mỗi Cấp quyết định Nhóm nào BẮT BUỘC/ĐƯỢC CHỌN THÊM) HOÀN TOÀN riêng, y hệt thao tác ở "🖋️ Nhóm Phê Duyệt Trình/HĐ". Khi form tạo hồ sơ của đúng quy trình đó, người tạo chọn 1 Cấp Phê Duyệt Cuối Cùng rồi tick thêm các Nhóm Phê Duyệt cần thiết — hệ thống tự nối thêm các bước này vào SAU CÙNG quy trình duyệt phòng ban gốc, không thay thế quy trình gốc.' },
    ],
    footer: { left: [
      { label: 'Không phải 1 nhóm quyền', text: '6 mục này KHÔNG liên quan tới nhau về mặt dữ liệu (mỗi mục 1 bảng AppData riêng) — gom chung 1 tab chỉ vì cùng thuộc phạm trù "cấu hình quy trình/duyệt nâng cao", giúp dễ tìm hơn so với trước.' },
      { label: 'Nhóm Phê Duyệt Cuối — 10 quy trình ĐỘC LẬP hoàn toàn', text: 'khác "🖋️ Nhóm Phê Duyệt Trình/HĐ" (2 quy trình dùng CHUNG khái niệm nhưng vẫn 2 bộ dữ liệu riêng), 10 quy trình ở "🖊️ Nhóm Phê Duyệt Cuối" mỗi quy trình 1 bộ Nhóm/Cấp RIÊNG 100% — đổi cấu hình của 1 quy trình không ảnh hưởng 9 quy trình còn lại. Quy trình nào CHƯA cấu hình đủ cả 2 bảng thì form tạo hồ sơ KHÔNG hiện thêm gì (an toàn tuyệt đối, giữ nguyên hành vi cũ).' },
    ], right: [
      { label: 'Đã dời khỏi Phân Quyền', text: '"Nhóm Phê Duyệt Trình/HĐ" (khối 11/14 cũ) và "Nhóm Quyền Đặc Biệt" (khối 17 cũ) không còn nằm trong cây quyền của form Sửa Người Dùng nữa — mở nhanh hơn, không cần mở form sửa 1 tài khoản bất kỳ chỉ để đụng tới cấu hình chung.' },
      { label: 'Đơn Vị Tham Gia Quy Trình — nâng cấp lên nhiều nhóm', text: 'trước 10/2026 chỉ có 1 danh sách phòng ban DUY NHẤT áp dụng cho MỌI quy trình cùng lúc — CSDL nào đã cấu hình từ trước được tự động gói thành 1 nhóm mặc định claim đủ mọi quy trình đang có, giữ nguyên hành vi cũ 100% cho tới khi admin chủ động tách nhóm.' },
      { label: 'Vị trí bước — luôn ở CUỐI, kể cả khi quy trình gốc đổi số bước', text: '"🖊️ Nhóm Phê Duyệt Cuối" ĐÔNG CỨNG lựa chọn (Cấp + người phê duyệt cụ thể của từng Nhóm đã chọn) ngay lúc tạo hồ sơ, nhưng KHÔNG đông cứng vị trí bước — nếu sau đó admin sửa quy trình phòng ban gốc (thêm/bớt bước), các bước Nhóm Phê Duyệt Cuối tự trượt theo, luôn nối ĐÚNG SAU CÙNG quy trình gốc mới nhất.' },
    ] },
  },
  sysBizConfig: {
    icon: '⚙️', title: 'Cấu Hình Nghiệp Vụ', badge: 'Chỉ Quản Trị Viên',
    desc: 'Màn gom các cấu hình nghiệp vụ (khác cấu hình danh mục/quy trình duyệt đã có màn riêng) về 1 chỗ — hiện có sub-tab "🏷️ Mẫu Giá Bán Lẻ"/"🏪 Mẫu Giá Bán Buôn" (dời từ Hỗ Trợ IT sang, 10/2026) và khối "✅ Cấu Hình Checklist" (dời từ module Checklist sang, 11/2026 — tạo/sửa/kích hoạt/nhân bản/xoá Mẫu Checklist, CHỈ admin), sẽ tiếp tục bổ sung thêm mục khác vào đây về sau.',
    flow: { ariaLabel: 'Quy trình quản lý Mẫu Giá', chain: [
      { label: 'Chọn sub-tab Bán Lẻ/Bán Buôn', sub: 'Mỗi kênh 1 danh sách mẫu riêng' },
      { label: 'Thêm/Thay/Đổi tên/Gán cột Margin/Xoá', sub: 'Chỉ tác động mẫu của đúng kênh đang mở' },
      { label: 'Mẫu hiện ngay ở dropdown tạo đề xuất', sub: 'Mua Hàng (Bán Lẻ) / Vận Hành (Bán Buôn)', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Cấu Hình Nghiệp Vụ</b> (tab con, dropdown "🛠️ Hệ Thống ▾") → chọn đúng sub-tab <b>🏷️ Mẫu Giá Bán Lẻ</b> hoặc <b>🏪 Mẫu Giá Bán Buôn</b> — 2 kênh có danh sách mẫu giá HOÀN TOÀN riêng, không lẫn nhau.' },
      { role: 'Quản trị viên', text: 'bấm <b>"+ Thêm Mẫu Giá"</b> để tải lên 1 file mẫu mới (đọc tên cột từ dòng đầu file), hoặc dùng <b>"🔄 Thay mẫu"</b>/<b>"✏️ Đổi tên"</b>/<b>"🗑️ Xoá"</b> ngay tại dòng mẫu đã có.' },
      { role: 'Quản trị viên', text: 'tuỳ chọn gán <b>cột Margin/Chiết Khấu</b> cho mẫu (popup "Gán vai trò cột" hiện ra sau khi tải file) — dùng để tính cảnh báo margin bất thường khi tạo đề xuất Bán Buôn.' },
      { role: 'Quản trị viên', text: 'mẫu vừa thêm/sửa hiện NGAY ở dropdown chọn mẫu của form tạo đề xuất tương ứng (Bán Lẻ ở module Mua Hàng, Bán Buôn ở module Vận Hành) — không cần tải lại trang.' },
      { role: 'Quản trị viên', text: 'kéo xuống khối <b>"✅ Cấu Hình Checklist"</b> (cùng tab) → bấm <b>"+ Tạo Mẫu Mới"</b> → chọn loại mẫu (câu hỏi QA hoặc Trừ Điểm Theo Hạng Mục) → soạn nội dung → <b>"Kích Hoạt"</b> để mẫu hiện ra ở tab Thực Hiện cho người được cấp quyền.' },
      { role: 'Quản trị viên', text: 'với mẫu loại CONTROL_AUDIT (Kiểm Soát Viên), tick thêm ô <b>"🥗 Đây là mẫu ATVSTP"</b> nếu muốn báo cáo của mẫu này đi theo nhóm Báo Cáo ATVSTP riêng (<code>checklistAtvstpReportView</code>) thay vì nhóm Báo Cáo chung (<code>checklistReportView</code>) — không ảnh hưởng ai được THỰC HIỆN mẫu (luôn gác bởi <code>checklistAtvstpExecute</code> bất kể có tick hay không).' },
    ],
    footer: { left: [
      { label: 'Đã dời khỏi Hỗ Trợ IT', text: 'trước 10/2026, panel quản trị "Mẫu Giá" nằm trong "Hỗ Trợ IT → Phê Duyệt Giá" — nay dời hẳn sang đây theo yêu cầu người dùng, chỉ đổi VỊ TRÍ điều hướng, không đổi cách hoạt động/dữ liệu.' },
      { label: 'Đã dời khỏi module Checklist', text: 'trước 11/2026, tab "🛠️ Cấu Hình" nằm ngay trong module Checklist (ai có quyền checklistTemplateManage cũ cũng vào được) — nay dời hẳn sang đây + ĐỔI SANG admin-only, module Checklist chỉ còn 3 tab Thực Hiện/Kết Quả & Phản Hồi/Báo Cáo.' },
    ], right: [
      { label: 'Sẽ tiếp tục bổ sung', text: 'màn này thiết kế để làm nơi tập trung các cấu hình nghiệp vụ khác sẽ thêm về sau, không chỉ riêng Mẫu Giá/Checklist.' },
    ] },
  },
  sysDeptViewScope: {
    icon: '🔒', title: 'Phạm Vi Xem Theo Phòng Ban', badge: 'Chỉ Quản Trị Viên',
    desc: 'Cấu hình 4 trạng thái xem cho 17 module/khoá — chỉ người tạo xem / cùng phòng ban tự động xem / chọn thêm người xem (danh sách dùng chung toàn công ty) / quản lý toàn quyền xem — mà không cần sửa code. Khác hẳn "🔀 Quy Trình & Phê Duyệt" (AI DUYỆT được hồ sơ) — màn này quy định AI XEM ĐƯỢC (đọc được) hồ sơ trong danh sách.',
    flow: { ariaLabel: 'Quy trình cấu hình 1 module', chain: [
      { label: 'Chọn module', sub: '17 dòng, mỗi dòng độc lập' },
      { label: 'Chọn mode (1 hoặc 2)', sub: 'Chỉ người tạo / Cùng phòng' },
      { label: 'Cộng thêm 3 + 4 (tuỳ chọn)', sub: 'Chọn người xem + Quản lý toàn quyền xem' },
      { label: 'Lưu', sub: 'Áp dụng ngay cho GET /api/data', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → 🔀 Nghiệp Vụ Nâng Cao → 🔒 Phạm Vi Xem Theo Phòng Ban</b> (sub-tab riêng) — bảng 17 dòng, mỗi dòng 1 module/khoá.' },
      { role: 'Quản trị viên', text: 'ở cột "1/2. Phạm Vi Cơ Bản", chọn ĐÚNG 1 trong 2 radio: <b>"Chỉ người tạo xem"</b> hoặc <b>"Cùng phòng tự động xem"</b> cho mỗi module.' },
      { role: 'Quản trị viên', text: '(tuỳ chọn, CỘNG THÊM, không loại trừ #1/#2) ở cột "3. Chọn Người Xem", gõ tên/username/phòng ban vào ô tìm kiếm để thêm người vào danh sách DÙNG CHUNG TOÀN CÔNG TY — ai trong danh sách này xem được MỌI hồ sơ của module đó, bất kể phòng ban.' },
      { role: 'Quản trị viên', text: '(tuỳ chọn, CỘNG THÊM) tick checkbox ở cột "4. Quản Lý Toàn Quyền Xem" để quản lý (trực tiếp + gián tiếp theo Cơ Cấu Tổ Chức) của người tạo hồ sơ luôn xem được, dù module đang ở mode "Chỉ người tạo xem".' },
      { role: 'Quản trị viên', text: 'bấm <b>"💾 Lưu Phạm Vi Xem"</b> — áp dụng NGAY cho mọi lượt tải dữ liệu tiếp theo (GET /api/data), không cần khởi động lại server.' },
    ],
    footer: { left: [
      { label: 'Mặc định khớp đúng hành vi gốc', text: 'module chưa từng được admin cấu hình giữ ĐÚNG hành vi trước khi có màn này (11 module gốc mặc định "cùng phòng tự động xem"; Công Việc/IT Hỗ Trợ/Phê Duyệt Giá/Tài Liệu/Văn Phòng Phẩm mặc định "chỉ người tạo xem"; Checklist mặc định "cùng phòng" vì đã có sẵn từ trước) — không ai mất/thêm quyền xem gì khi chưa đụng tới màn này.' },
      { label: 'Công Việc — "người tạo" = người GIAO việc', text: 'người ĐƯỢC GIAO/cộng tác viên/quản lý của người được giao LUÔN xem được, không phụ thuộc cấu hình này — màn này chỉ thêm lớp "người khác không liên quan" có thấy hay không.' },
    ], right: [
      { label: 'KHÔNG bị ảnh hưởng bởi màn này', text: 'admin, quyền quản lý/tổng hợp toàn công ty (budgetManage/paymentManage/itPriceSupport...), và người đang được cấu hình làm người duyệt bước đó (dù khác phòng ban) — các lớp xem này LUÔN giữ nguyên dù cấu hình gì ở đây.' },
      { label: 'Tài Liệu — đã làm gọn (v24.75)', text: 'bỏ hẳn 4 quyền phẳng cũ "Xem Bản Nháp"/"Xem Đã Duyệt" (Ma Trận Phân Quyền) — Tài Liệu giờ xét quyền xem HOÀN TOÀN qua đúng 4 lớp chung này (admin/người tạo/người duyệt/mục này), Ma Trận Phân Quyền chỉ còn đúng 1 quyền "Tải Tài Liệu" (tách riêng cho endpoint tải file, không quyết định hồ sơ có hiện trong danh sách hay không).' },
    ] },
  },
  sysUsernameMapping: {
    icon: '🆔', title: 'Mã NV ↔ Tài Khoản', badge: 'Chỉ Quản Trị Viên',
    desc: 'Mới 11/2026 (theo yêu cầu người dùng): đối chiếu Mã Nhân Viên (Hồ Sơ Nhân Sự) với Tên Đăng Nhập (VPDT) cho từng hồ sơ đang THẬT SỰ làm việc (Đang làm/Nghỉ phép) — quy tắc hệ thống là 2 giá trị này LUÔN phải trùng nhau. Nhóm "Chưa có tài khoản" cho phép Admin chọn + tạo hàng loạt ngay tại đây; nhóm "Lệch mã" (đã có tài khoản nhưng khác Mã NV, thường là dữ liệu cũ) có nút <b>"✏️ Sửa Mapping"</b> (11/2026) đổi NGAY Tên Đăng Nhập cho khớp Mã Nhân Viên — CHỈ đổi tài khoản VPDT, Mã Nhân Viên ở Hồ Sơ Nhân Sự KHÔNG bao giờ bị đụng tới.',
    flow: { ariaLabel: 'Quy trình tạo hàng loạt tài khoản từ Mã Nhân Viên', chain: [
      { label: 'Làm Mới', sub: 'Quét Hồ Sơ Nhân Sự + Người Dùng' },
      { label: 'Chọn hồ sơ "Chưa có tài khoản"', sub: 'Tick từng dòng hoặc nhiều dòng' },
      { label: 'Xác nhận — sửa Phòng Ban/Chức Danh/SĐT/Email nếu cần', sub: 'Chỉ áp lên tài khoản mới, KHÔNG đổi Hồ Sơ Nhân Sự', kind: 'decision' },
      { label: 'Tạo Tài Khoản', sub: 'username = Mã NV, mật khẩu mặc định, tự liên kết Hồ Sơ Nhân Sự', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Hợp lệ (Mã NV còn trống, chưa trùng ai)', rejectLabel: 'Trùng/đã có tài khoản', rejectBox: { label: 'Bỏ qua dòng đó', sub: 'Báo rõ lý do, các dòng còn lại vẫn tạo' }, loopBackToIndex: 1, loopBackLabel: 'Tải lại danh sách rồi chọn lại' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🆔 Mã NV ↔ Tài Khoản</b> (tab con, cùng hàng với Phân Quyền/Người Dùng/Ma Trận Phân Quyền) — màn tự quét ngay khi mở, hoặc bấm <b>"🔄 Làm Mới"</b> để quét lại.' },
      { label: 'Dòng "⚠️ Chưa gán chức vụ chính thức"', text: 'phòng ban/chức danh đang hiện là lấy tạm từ quy trình Onboarding. Nhân Sự mở quy trình đó, bấm <b>🔄 Đồng Bộ Hồ Sơ Nháp</b> để hệ thống tự gán; quy trình đã hoàn tất thì vào Hồ Sơ Nhân Sự → 🏷️ Gán/Đổi Chức Vụ. Từ 24/12/2026 hệ thống tự gán khi sửa quy trình, kích hoạt hồ sơ hoặc hoàn tất Onboarding.' },
      { role: 'Quản trị viên', text: 'xem 4 thẻ thống kê: <b>Hồ sơ đang làm việc</b> (tổng), <b>✅ Đã khớp</b>, <b>⚠️ Lệch mã</b>, <b>❌ Chưa có tài khoản</b>. Bộ lọc mặc định "Chỉ hiện vấn đề" (Lệch mã + Chưa có tài khoản) — đổi sang "Hiện tất cả hồ sơ" nếu cần xem luôn cả nhóm Đã khớp.' },
      { role: 'Quản trị viên', text: 'dòng <b>⚠️ Lệch mã</b>: bấm tên nhân viên để mở thẳng hồ sơ ở "Hồ Sơ Nhân Sự" (xem/đối chiếu), hoặc bấm <b>"✏️ Sửa Mapping"</b> (11/2026) ngay tại dòng đó — mở hộp thoại hiện rõ Mã Nhân Viên (chỉ đọc, KHÔNG sửa được ở đây), Tên Đăng Nhập hiện tại, và ô Tên Đăng Nhập mới (gợi ý sẵn đúng bằng Mã Nhân Viên, sửa lại được nếu cần) → xác nhận đổi.' },
      { role: 'Quản trị viên', text: 'dòng <b>❌ Chưa có tài khoản</b>: tick checkbox từng dòng cần tạo → thanh "N mục đã chọn" hiện ra → bấm <b>"🆕 Tạo Tài Khoản Cho Mục Đã Chọn"</b>.' },
      { role: 'Quản trị viên', text: 'ở màn xác nhận: chọn <b>Nhóm Phân Quyền</b> áp dụng chung cho mọi tài khoản tạo trong lượt này (để trống = không gán quyền nào, an toàn nhất, tự cấu hình sau) — mỗi nhân viên có 1 khối riêng cho phép sửa <b>Phòng Ban/Chức Danh/Số Điện Thoại/Email</b> (gợi ý sẵn từ Hồ Sơ Nhân Sự, sửa tự do) TRƯỚC khi tạo — 4 trường này CHỈ ghi vào tài khoản mới, KHÔNG ghi ngược lại Hồ Sơ Nhân Sự.' },
      { role: 'Quản trị viên', text: 'bấm <b>"Tạo Tài Khoản"</b> — tên đăng nhập = Mã Nhân Viên, mật khẩu mặc định <code>Brg@123456</code> (buộc đổi ngay lần đăng nhập đầu), tự liên kết tài khoản mới vào đúng hồ sơ Hồ Sơ Nhân Sự tương ứng. Kết quả hiện rõ bao nhiêu tài khoản tạo thành công, bao nhiêu bị bỏ qua kèm lý do (VD hồ sơ vừa được liên kết bởi thao tác khác, hoặc Mã NV trùng tên đăng nhập 1 tài khoản khác đang hoạt động).' },
      { role: 'Quản trị viên', text: 'bấm <b>"✅ Xác Nhận Đổi Tên Đăng Nhập"</b> — hệ thống dùng ĐÚNG cơ chế đổi tên đăng nhập có sẵn (y hệt khi sửa ở màn "Người Dùng"): tự chặn nếu tên mới đã có người khác dùng, tự cập nhật mọi nơi đang tham chiếu tên đăng nhập cũ (người quản lý, người duyệt, người được giao việc, hồ sơ nhân sự liên kết...). Dòng tự chuyển sang "✅ Đã khớp" ngay sau khi xong. Không áp dụng được cho tài khoản "admin" gốc (luôn bị chặn, dù hồ sơ nào lỡ liên kết nhầm).' },
      { role: 'Quản trị viên', text: 'khối <b>"🧹 Khoảng Trắng Dư Thừa (Dữ Liệu Cũ)"</b> (nếu hiện ra, ngay dưới 4 thẻ thống kê): liệt kê Mã Nhân Viên/Tên Đăng Nhập ĐÃ CÓ SẴN dính khoảng trắng dư thừa (dữ liệu nhập trước 11/2026, hoặc do upload sai — khoảng trắng hiển thị bằng dấu <code>·</code> cho dễ thấy). Mục <b>Tên Đăng Nhập</b> vẫn CHỈ liệt kê (vào "👥 Người Dùng" tự sửa tay, hoặc dùng "✏️ Sửa Mapping" nếu hồ sơ đó đang ở nhóm Lệch mã); mục <b>Mã Nhân Viên</b> có thêm nút <b>"✏️ Sửa Mã NV"</b> (11/2026) ngay tại dòng — bấm vào mở hộp thoại gợi ý sẵn Mã Nhân Viên đã cắt khoảng trắng (sửa lại được nếu cần giá trị khác), xác nhận đổi THẲNG employeeCode của Hồ Sơ Nhân Sự.' },
      { role: 'Quản trị viên', text: 'bấm <b>"✅ Xác Nhận Đổi Mã Nhân Viên"</b> — hệ thống tự cập nhật mọi nơi đang tham chiếu Mã Nhân Viên cũ (hợp đồng lao động, chấm công, phép, lương, ca làm/đổi ca, quy trình Onboarding/Offboarding liên quan). Chặn nếu Mã Nhân Viên mới đã trùng 1 hồ sơ khác. <b>Không thể hoàn tác tự động</b> sau khi xác nhận — chỉ dùng cho đúng trường hợp dữ liệu dính khoảng trắng/gõ sai, KHÔNG dùng để "đổi mã nhân viên" cho mục đích khác (chuyển phòng ban, đổi tên... không liên quan tới sửa lỗi dữ liệu).' },
    ],
    footer: { left: [
      { label: 'Nhóm "Chưa có tài khoản" tạo hàng loạt; "Lệch mã"/"Khoảng Trắng" sửa TỪNG DÒNG MỘT', text: '"🆕 Tạo Tài Khoản" xử lý nhiều hồ sơ cùng lúc; "✏️ Sửa Mapping" và "✏️ Sửa Mã NV" (11/2026) CHỈ sửa đúng 1 dòng mỗi lượt bấm (không có thao tác hàng loạt) — đổi tên đăng nhập/Mã Nhân Viên là thao tác cần xem kỹ từng trường hợp, không nên làm hàng loạt không kiểm soát.' },
      { label: 'Phòng Ban/Chức Danh/SĐT/Email sửa ở màn này KHÔNG đụng Hồ Sơ Nhân Sự', text: '4 trường cho sửa ngay lúc xác nhận tạo tài khoản chỉ nằm trên tài khoản VPDT mới (dùng cho đăng nhập/phân quyền) — hồ sơ gốc ở "Hồ Sơ Nhân Sự" giữ nguyên, không bị ghi đè.' },
      { label: '"✏️ Sửa Mã NV" — rủi ro cao hơn "✏️ Sửa Mapping" (11/2026)', text: 'Mã Nhân Viên là định danh tham chiếu ở NHIỀU collection hơn hẳn username (hợp đồng lao động, chấm công, phép, lương, ca làm/đổi ca, Onboarding/Offboarding) — route tự cascade đầy đủ cả 7 collection này, nhưng KHÔNG đụng tới chuỗi mã đã sinh sẵn trong lịch sử (VD "HDLD-BL 3900-1") — những chuỗi đó giữ nguyên, chỉ field Mã Nhân Viên thật (dùng tra cứu) được đổi.' },
    ], right: [
      { label: 'Dùng lại đúng cơ chế tạo tài khoản chung', text: 'mật khẩu được hash, cờ "buộc đổi mật khẩu", và quyền tính từ Nhóm Phân Quyền đều đi qua ĐÚNG hàm xử lý dùng chung cho mọi lượt tạo tài khoản khác (form thủ công, Nhập Excel, đặt lại mật khẩu) — không có luồng tạo tài khoản riêng/khác biệt ở đây.' },
      { label: 'Chỉ quét hồ sơ Đang làm/Nghỉ phép', text: 'hồ sơ Nháp (ứng viên Onboarding chưa xác nhận) và Đã nghỉ việc không hiện ở màn này — tạo/đối chiếu tài khoản đăng nhập cho 2 nhóm đó không có ý nghĩa nghiệp vụ.' },
    ] },
  },
  sysCatalog: {
    icon: '🗂️', title: 'Quản Lý Danh Mục', badge: 'Chỉ Quản Trị Viên',
    desc: 'Nơi tập trung mọi danh mục dùng chung toàn hệ thống (Phòng Ban, Chức Danh, Siêu Thị, Loại Hợp Đồng, Loại Xe, Vùng Giá Áp Dụng, Phòng Họp...) — sửa 1 danh mục ở đây áp dụng ngay cho MỌI form có dùng tới, không cần sửa từng nơi.',
    flow: { ariaLabel: 'Quy trình thêm/sửa 1 danh mục', chain: [
      { label: 'Chọn đúng danh mục', sub: 'VD Phòng Ban, Chức Danh...' },
      { label: 'Thêm / Sửa / Xoá', sub: 'Xoá bị chặn nếu đang được dùng', kind: 'decision' },
      { label: 'Áp dụng ngay', sub: 'Mọi form liên quan cập nhật', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Không ai đang dùng', rejectLabel: 'Đang có dữ liệu tham chiếu', rejectBox: { label: 'Chặn xoá', sub: 'Báo rõ đang dùng ở đâu' }, loopBackToIndex: 1, loopBackLabel: 'Xử lý dữ liệu tham chiếu trước' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🗂️ Quản Lý Danh Mục</b> (tab con, cùng hàng với Cấu Hình Email/Phân Quyền) → chọn nhóm (🏢 Tổ Chức / 👤 Nhân Sự / 🚗 Xe & Phòng Họp / 🏷️ Hàng Hóa & Giá / 📄 Giấy Tờ & Khác) → tìm đúng khối danh mục cần sửa (Phòng Ban/Siêu Thị/Chức Danh/Loại Hợp Đồng...).' },
      { role: 'Quản trị viên', text: 'bấm <b>"+ Thêm"</b> để tạo mới, hoặc <b>"✏️ Sửa"</b>/<b>"🗑️ Xoá"</b> ngay tại dòng danh mục đã có.' },
      { role: 'Quản trị viên', text: 'nếu xoá 1 giá trị ĐANG được dùng ở hồ sơ/form khác, hệ thống chặn lại và báo rõ lý do — phải xử lý xong dữ liệu đang tham chiếu (đổi sang giá trị khác) trước khi xoá được.' },
      { role: 'Quản trị viên', text: '<b>"☑️ Chọn nhiều để xoá cùng lúc"</b> (10/2026, theo yêu cầu người dùng): tick checkbox từng dòng, hoặc tick <b>"Chọn tất cả"</b> ở đầu danh sách → thanh <b>"Đã chọn N mục"</b> hiện ra → bấm <b>"🗑️ Xoá N Mục Đã Chọn"</b> để xoá cả loạt trong 1 lượt lưu (thay vì bấm Xoá từng dòng). Áp dụng cho 10 danh mục dạng danh sách tên đơn giản (Phòng Ban, Siêu Thị, Giấy Phép, Hãng Taxi, Vùng Giá Áp Dụng, Loại Dịch Vụ CNTT, Phân Loại Tài Liệu, Chức Danh Khối VP/HO, Loại Đào Tạo, Lý Do Đánh Giá Chuyến Xe) — CHƯA áp dụng cho danh mục dạng nhiều-field (Khối/Ban, Loại Xe Cụ Thể, Vị Trí Làm Việc, Phòng Họp...), để đợt sau.' },
      { role: 'Quản trị viên', text: 'cấu hình <b>"📲 Phím Tắt PWA (Android/Chrome)"</b> (cùng màn Quản Lý Danh Mục): tick tối đa 4 module hiện ra khi người dùng nhấn giữ icon ứng dụng đã cài trên màn hình chính Android/Chrome → bấm <b>"💾 Lưu Phím Tắt PWA"</b> — bấm thẳng vào đúng module đó thay vì phải mở app rồi tự điều hướng. KHÔNG hỗ trợ iPhone/iPad (Apple chưa cho phép trình duyệt làm việc này).' },
      { role: 'Quản trị viên', text: 'quản lý <b>"🧭 Quản Lý Vị Trí Làm Việc"</b> (10/2026, cùng màn): danh mục MỞ thay cho 2 giá trị cứng HO/Siêu Thị trước đây — bấm <b>"Thêm"</b> để tạo 1 Vị Trí Làm Việc mới (VD "Kho"), mỗi Vị Trí mang theo 1 cặp danh mục con RIÊNG (📍 Địa Điểm + 🎖️ Chức Danh, giống hệt khuôn Siêu Thị). 2 mục HO/Siêu Thị luôn có sẵn (chỉ đổi được tên hiển thị, không xoá/đổi định danh) — quản lý địa điểm/chức danh của 2 mục này vẫn ở đúng 2 khối Phòng Ban/Siêu Thị/Chức Danh phía trên, không phải ở đây.' },
      { role: 'Quản trị viên', text: 'gán <b>"Loại"</b> (ngay tại khối "🏬 Quản Lý Danh Mục Siêu Thị"): mỗi tên trong danh mục có 1 dropdown "Siêu Thị"/"Cửa Hàng"/"Kho"/"— Chưa phân loại —" (thêm "Kho" từ 10/2026, theo yêu cầu người dùng) — "Siêu Thị"/"Cửa Hàng" phục vụ RIÊNG cho Dashboard "🥗 Đánh Giá VSATTP" (module Checklist Đánh Giá Siêu Thị) tách đúng Top 5/tỷ lệ vi phạm; "Kho" hiện KHÔNG có nghiệp vụ VSATTP nên tự rơi vào nhóm "chưa phân loại" ở dashboard đó, không ảnh hưởng gì. Đơn vị chưa gán "Loại" vẫn hoạt động bình thường ở mọi tính năng khác.' },
      { role: 'Quản trị viên', text: 'khai mã dùng chung với hệ thống ngoài: cột <b>"Mã Điểm"</b> ở Danh Mục Siêu Thị (BRGMART lấy tồn kho, giá, số bán; máy chấm công; mã phiếu đồng phục), và khối <b>"🏢 Địa Điểm HO"</b> cho nơi làm việc của khối văn phòng (chỉ dùng cho chấm công). Mã HO không được trùng Mã Điểm siêu thị. Không thêm HO vào Danh Mục Siêu Thị.' },
      { role: 'Quản trị viên', text: '<b>"📄 Tải Mẫu/📤 Xuất Excel/📥 Nhập Excel" (Danh Mục Siêu Thị, 10/2026)</b>: file mẫu có 2 cột "Tên Siêu Thị" + "Loại" (gõ đúng "Siêu Thị"/"Cửa Hàng"/"Kho", để trống = chưa phân loại — có sẵn dropdown gợi ý trong file Excel) — Nhập Excel vừa THÊM siêu thị mới vừa CẬP NHẬT "Loại" cho cả siêu thị ĐÃ CÓ SẴN trong danh mục (không chỉ riêng dòng mới). Bấm Xác Nhận xem trước xong mới ghi thật.' },
      { role: 'Quản trị viên', text: '<b>"⬇️ Tải Mẫu/📤 Xuất Excel/📥 Nhập Excel" cho danh mục nhiều cột (10/2026)</b> — khối <b>"🗂️ Quản Lý Danh Mục Khối/Ban"</b> (2 cột "Tên Khối/Ban" + "Danh Sách Phòng Ban", các Phòng Ban cách nhau dấu chấm phẩy ";" và PHẢI có sẵn trong Danh Mục Phòng Ban — file mẫu kèm sheet liệt kê Phòng Ban hợp lệ) và <b>"🏪 Danh Sách Chức Danh (Siêu Thị)"</b> (1 cột "Tên Chức Danh"): chọn file ở "📥 Nhập Excel" → bảng xem trước hiện trạng thái từng dòng (✅ Mới / ✏️ Cập nhật / — Không đổi) và danh sách lỗi theo số dòng (dòng lỗi KHÔNG được nhập) → bấm <b>"✅ Xác Nhận Nhập"</b> mới lưu thật. Dòng trùng tên (không phân biệt hoa/thường) với mục đã có sẽ CẬP NHẬT mục đó, không trùng thì THÊM MỚI; Nhập Excel không xoá mục nào.' },
      { role: 'Quản trị viên', text: '<b>Excel "🧭 Quản Lý Vị Trí Làm Việc" (10/2026)</b>: 3 cột "Tên Vị Trí" + "Địa Điểm" + "Chức Danh" (nhiều giá trị cách nhau ";") — CHỈ gồm Vị Trí tự thêm, 2 Vị Trí mặc định HO/Siêu Thị không có trong file Xuất và dòng trùng tên/định danh với 2 mục này khi Nhập sẽ bị báo lỗi, bỏ qua. Nhập Excel: tên mới → tạo Vị Trí mới; tên chỉ khác hoa/thường/dấu với Vị Trí đã có → đổi tên hiển thị Vị Trí đó; Địa Điểm/Chức Danh chỉ được THÊM (không xoá qua Excel — xoá vẫn làm tay từng dòng để có cảnh báo tham chiếu).' },
      { role: 'Quản trị viên', text: '<b>"🏷️ Danh Mục Ngành Hàng" (đợt sau 10/2026)</b>: mỗi ngành hàng có tên hiển thị + phòng ban áp dụng tuỳ chọn (để trống = dùng chung mọi phòng ban, quyết định ai THẤY ngành hàng nào khi chọn trên form Phê Duyệt Giá Bán Buôn). Dùng cho "🏷️ Ngành Hàng Áp Dụng" (form Vận Hành) và "🏷️ Ngành Hàng Phụ Trách" (cấu hình người duyệt ở "🏪 QT Giá Bán Buôn (Siêu Thị)" — xem mục "Hỗ Trợ IT"/"Hệ Thống" để biết cơ chế khớp đầy đủ) — có cùng khuôn Thêm/Sửa/Xóa + Tải Mẫu/Nhập/Xuất Excel như các danh mục khác.' },
    ],
    footer: { left: [
      { label: 'Dùng chung TOÀN HỆ THỐNG', text: 'không có khái niệm danh mục "riêng cho 1 module" — Phòng Ban ở đây là ĐÚNG Phòng Ban hiện trên mọi form/báo cáo khác, sửa 1 chỗ đủ.' },
      { label: 'Vị Trí Làm Việc — phạm vi hiện tại', text: 'Vị Trí Làm Việc TỰ THÊM (khác HO/Siêu Thị) hiện áp dụng cho form Người Dùng/Import Excel/cascading Phòng Ban-Chức Danh/Vị Trí Kiêm Nhiệm. Các tính năng nghiệp vụ khác đang CHỈ hiểu HO/Siêu Thị (Checklist tự đánh giá Siêu Thị, mô hình ca kíp Công&Phép/Lương, validate bắt buộc ở HR Onboarding, bộ duyệt hỗn hợp Vận Hành-Đặt Hàng, Cơ Cấu Tổ Chức) TẠM giữ nguyên hành vi cũ — nhân sự gán 1 Vị Trí Làm Việc mới sẽ KHÔNG tự động có các tính năng đó.' },
      { label: 'LỖI ĐÃ VÁ: đổi tên/xoá 1 giá trị TOÀN CHỮ SỐ (10/2026)', text: 'trước đây tên/mã danh mục toàn chữ số (VD siêu thị đặt tên "168") không "✏️ Sửa"/"🗑️ Xoá" được (báo lỗi hệ thống) — cơ chế điều hướng dùng chung của toàn ứng dụng từng tự hiểu nhầm chuỗi toàn số thành số, đã vá tận gốc cho MỌI danh mục, không riêng Siêu Thị.' },
    ], right: [
      { label: 'Tự học danh mục con', text: 'một số danh mục nhỏ (VD Loại Dịch Vụ CNTT, Chủ Đề HCRC Đồng Hành) KHÔNG có màn quản lý riêng — tự "học" thêm giá trị mới ngay khi có người gõ giá trị mới lúc tạo hồ sơ, không cần vào Quản Lý Danh Mục trước.' },
      { label: 'Phím Tắt PWA tối đa 4 module', text: 'hầu hết launcher Android chỉ hiện được tối đa 4 phím tắt dù khai nhiều hơn — chọn quá 4 sẽ bị cắt bớt (kể cả khi ai đó ghi thẳng qua API). Không liên quan tới danh mục dùng chung ở trên — đây là cấu hình RIÊNG cho trải nghiệm cài đặt PWA.' },
      { label: 'Xoá 1 Vị Trí Làm Việc bị chặn nếu còn tài khoản đang dùng', text: 'khác các danh mục phẳng khác (chỉ CẢNH BÁO trước khi xoá) — xoá hẳn 1 Vị Trí kéo theo mất luôn nhánh Địa Điểm/Chức Danh con của nó nên bị CHẶN CỨNG (server từ chối) nếu đang có ít nhất 1 tài khoản gán Vị Trí đó, phải đổi Vị Trí của họ trước.' },
    ] },
  },
  sysFormBuilder: {
    icon: '📋', title: 'Biểu Mẫu', badge: 'Chỉ Quản Trị Viên',
    desc: 'Tuỳ biến field của gần như mọi form tạo hồ sơ trong hệ thống MÀ KHÔNG CẦN sửa code — đổi nhãn hiển thị, đổi field nào bắt buộc, sửa danh sách lựa chọn (dropdown), và thêm hẳn field mới. Bao phủ 26 nhóm module (đếm theo `FORM_GROUPS`, `core.js` — số này tăng dần mỗi khi có module mới, tự kiểm tra lại số thật trên màn nếu cần con số chính xác tuyệt đối).',
    flow: { ariaLabel: 'Quy trình tuỳ biến 1 form', chain: [
      { label: 'Chọn module + form', sub: 'VD Văn Bản Trình, Hợp Đồng...' },
      { label: 'Sửa field / Thêm field mới', sub: 'Nhãn, bắt buộc, dropdown' },
      { label: 'Lưu', sub: 'Áp dụng cho hồ sơ tạo TIẾP THEO', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → 📋 Biểu Mẫu</b> → chọn đúng nhóm module ở hàng nút bên phải tiêu đề; nhóm nào có nhiều form thật thì hiện thêm 1 hàng nút cấp 2 để chọn đúng form (tên form đang sửa hiện màu hồng ngay trên form nhập).' },
      { role: 'Quản trị viên', text: 'với field có sẵn: ở bảng "Cấu Trúc Tất Cả Các Trường Đang Áp Dụng" bấm <b>"Sửa"</b> ngay dòng field đó để đổi <b>Nhãn hiển thị</b>, tick/bỏ <b>Bắt buộc nhập</b>, sửa <b>danh sách lựa chọn</b> (với vài field kiểu dropdown) — field mặc định không xoá được, chỉ field bổ sung mới sửa/xoá/sắp xếp tự do.' },
      { role: 'Quản trị viên', text: 'thêm field mới: form <b>"➕ Thêm Trường Dữ Liệu Bổ Sung Cho: ..."</b> luôn hiện sẵn ở đầu màn (KHÔNG có nút "+ Thêm Field" phải bấm trước) → điền Tên Trường (Label), chọn Kiểu Dữ Liệu (Text/Number/Date/DateTime/Dropdown/Multi-select/Textarea/File/Multi-file), điền "CÁC TÙY CHỌN" nếu là dropdown, tick "Bắt buộc nhập" nếu cần → bấm <b>"Thêm Trường Vào Biểu Mẫu"</b>.' },
      { role: 'Quản trị viên', text: 'field mới hiện ngay dưới các field mặc định của đúng form đó, áp dụng từ lượt TẠO hồ sơ tiếp theo — KHÔNG ảnh hưởng hồ sơ đã tạo trước đó. Đang sửa dở 1 field mà muốn thoát: bấm <b>"Hủy Sửa"</b>.' },
    ],
    footer: { left: [
      { label: 'Khác Quản Lý Danh Mục', text: 'đây là tuỳ biến RIÊNG của từng form (field/nhãn/bắt buộc); Quản Lý Danh Mục là danh mục LÕI dùng chéo nhiều module (Phòng Ban, Chức Danh...) — 2 màn có vai trò khác nhau.' },
    ], right: [
      { label: 'Ngoại lệ 3 form đặc biệt', text: 'Ngân Hàng Câu Hỏi Đào Tạo/Checklist Đánh Giá Siêu Thị/Career Path chỉ tuỳ biến được field CẤP MẪU (VD Mã/Tên/Loại) — phần câu hỏi/hạng mục tự thêm-bớt BÊN TRONG mỗi mẫu KHÔNG tuỳ biến được ở đây.' },
    ] },
  },
  sysFiles: {
    icon: '📁', title: 'Quản Lý Tệp File', badge: 'Chỉ Quản Trị Viên',
    desc: 'Cấu hình loại tệp được phép upload và giới hạn dung lượng tối đa (MB) riêng cho TỪNG module có đính kèm file.',
    flow: { ariaLabel: 'Quy trình cấu hình tệp cho 1 module', chain: [
      { label: 'Chọn module', sub: 'VD Tài Liệu, Hợp Đồng...' },
      { label: 'Cấu hình loại tệp + dung lượng', sub: 'Chỉ được SIẾT chặt hơn mức chung', kind: 'decision' },
      { label: 'Lưu', sub: 'Áp dụng cho lượt tải lên tiếp theo', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Trong giới hạn chung', rejectLabel: 'Vượt UPLOAD_MAX_MB', rejectBox: { label: 'Chặn lưu', sub: 'Không vượt được mức chung .env' }, loopBackToIndex: 1, loopBackLabel: 'Giảm lại mức MB' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → 📎 Quản Lý Tệp File</b> → chọn đúng module trong 23 mục (rà soát chuyên sâu 9/2026 bổ sung 11 mục trước đây thiếu): 📂 Tài Liệu/📜 Văn Bản Trình/📄 Hợp Đồng/🚗 Đăng Ký Xe/🏢 Phòng Họp/📝 Biên Bản Họp/🛒 Văn Phòng Tổng Hợp/📣 Truyền Thông Nội Bộ/💳 Thanh Toán/📁 Danh Mục Đầu Tư/📄 Hợp Đồng Lao Động/🔄 Gia Hạn Dịch Vụ CNTT/📜 Giấy Phép — dùng chung .pdf/.docx/.xlsx; 📦 Đơn Hàng/📅 Báo Cáo Định Kỳ chỉ nhận .pdf; 🧪 Ngân Hàng Câu Hỏi/📣 Ảnh-Banner/✅ Checklist Đánh Giá Siêu Thị chỉ nhận ẢNH; 👤 Hồ Sơ Nhân Sự/🔧 Sửa Chữa nhận cả văn bản lẫn ảnh; 🚀 Onboarding/Offboarding và 💲 Phê Duyệt Giá IT chưa từng giới hạn nên hiện đủ 12 định dạng chung; 🏬 Mở Mới dùng mặc định văn bản.' },
      { role: 'Quản trị viên', text: 'sửa danh sách <b>loại tệp được phép</b> (chỉ tick trong đúng tập định dạng module đó đang thật sự cho chọn) và <b>Giới Hạn Dung Lượng Tối Đa (MB)</b> riêng cho module đó.' },
      { role: 'Quản trị viên', text: 'bấm <b>"Lưu"</b> — mức riêng chỉ được SIẾT chặt hơn, không vượt quá giới hạn chung toàn hệ thống (`UPLOAD_MAX_MB`, cấu hình ở `.env`, mặc định 20MB).' },
    ],
    footer: { left: [
      { label: 'Chỉ siết, không nới', text: 'dù đặt dung lượng riêng cao hơn `UPLOAD_MAX_MB` ở đây, server vẫn chặn ở đúng mức chung — mức riêng chỉ có tác dụng SIẾT chặt hơn.' },
    ], right: [
      { label: 'Mục ảnh là ngoại lệ', text: '🧪 Ngân Hàng Câu Hỏi, 📣 Truyền Thông Nội Bộ (Ảnh/Banner) và ✅ Checklist Đánh Giá Siêu Thị (Ảnh Minh Chứng) chỉ nhận định dạng ảnh (.jpg/.jpeg/.png/.webp), tách biệt hoàn toàn khỏi các khoá văn bản (.pdf/.docx/.xlsx) — đổi loại tệp của 1 khoá không ảnh hưởng khoá kia.' },
    ] },
  },
  sysTrash: {
    icon: '🗑️', title: 'Thùng Rác', badge: 'Chỉ Quản Trị Viên',
    desc: 'Gom hồ sơ đã xoá từ 37 loại hồ sơ khác nhau (đếm theo `TRASH_COLLECTION_LABELS`, `module-logsystem-trash.js` — số này tăng dần mỗi khi có module mới hỗ trợ xoá mềm) về 1 nơi để khôi phục nếu xoá nhầm, hoặc xoá vĩnh viễn khi chắc chắn không cần nữa.',
    flow: { ariaLabel: 'Quy trình xử lý hồ sơ trong Thùng Rác', chain: [
      { label: 'Hồ sơ bị xoá', sub: 'Từ bất kỳ module nào' },
      { label: 'Khôi phục hay xoá hẳn?', sub: '', kind: 'decision' },
      { label: 'Về lại module gốc', sub: 'Nguyên vẹn như trước khi xoá', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Khôi phục', rejectLabel: 'Xoá vĩnh viễn', rejectBox: { label: 'Xác thực lại', sub: 'Mật khẩu/OTP/vân tay rồi mới xoá hẳn' }, loopBackToIndex: 1, loopBackLabel: 'Không thể hoàn tác sau bước này' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào Hệ Thống (bấm bất kỳ mục nào trong dropdown "🛠️ Hệ Thống ▾" trên sidebar — "🗑️ Thùng Rác" KHÔNG có trên dropdown này) → bấm nút <b>"🗑️ Thùng Rác"</b> ở THANH TAB TRÊN CÙNG bên trong màn Hệ Thống (dính khi cuộn) → lọc theo loại hồ sơ/phòng ban để tìm đúng hồ sơ cần xử lý.' },
      { role: 'Quản trị viên', text: 'khôi phục: bấm <b>"♻️ Khôi phục"</b> ngay dòng hồ sơ → xác nhận — hồ sơ trở lại nguyên vẹn ở đúng module gốc.' },
      { role: 'Quản trị viên', text: 'xoá vĩnh viễn: bấm <b>"🗑️ Xóa vĩnh viễn"</b> → hệ thống yêu cầu xác thực lại (mật khẩu/OTP/vân tay tuỳ mức cấu hình bảo mật của tài khoản đó) → xác nhận — KHÔNG khôi phục lại được sau bước này.' },
    ],
    footer: { left: [
      { label: 'Không tự dọn theo thời gian', text: 'hồ sơ nằm mãi trong Thùng Rác cho tới khi có người chủ động khôi phục hoặc xoá vĩnh viễn — không có cơ chế tự xoá sau X ngày.' },
    ], right: [
      { label: 'Gác quyền cả 2 lớp', text: 'CHỈ admin vào được, và được kiểm tra lại THẬT ở server (không chỉ ẩn nút giao diện) — gọi thẳng API cũng không xem/khôi phục được nếu không phải admin.' },
    ] },
  },
  sysAuditSystem: {
    icon: '🔍', title: 'Audit Hệ Thống', badge: 'Chỉ Quản Trị Viên',
    desc: 'Từ 11/2026, mở rộng từ "🔍 Audit Quy Trình"/"🔍 Audit Người Dùng" — quét 2 điểm liên quan HẠ TẦNG/DỮ LIỆU: tỷ lệ lỗi kỹ thuật bất thường theo ngày (đọc Nhật Ký Lỗi Hệ Thống) và record tham chiếu file đính kèm đã mất trên đĩa (chiều NGƯỢC của dọn file mồ côi — ở đây tìm tham chiếu "trỏ tới chỗ trống" thay vì file "không ai tham chiếu").',
    flow: { ariaLabel: 'Quy trình quét + xử lý', chain: [
      { label: 'Quét (tự bấm hoặc tự động hằng ngày)', sub: 'Đọc Nhật Ký Lỗi + đối chiếu file trên đĩa' },
      { label: 'Liệt kê từng phát hiện', sub: 'NGHIÊM TRỌNG / CẢNH BÁO' },
      { label: '3 kênh báo: màn quét + thẻ Dashboard + Email', sub: 'Chỉ khi có thay đổi thật', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị</b> → bấm nút <b>"🔍 Audit Hệ Thống"</b> ở thanh tab con.' },
      { role: 'Quản trị viên', text: 'bấm <b>"🔄 Quét Ngay"</b> — CÓ THỂ MẤT VÀI GIÂY (đọc toàn bộ Nhật Ký Lỗi + đối chiếu file đính kèm trên đĩa của mọi module) — không đóng trang trong lúc quét.' },
      { role: 'Quản trị viên', text: '<b>NGHIÊM TRỌNG</b> (đỏ) = số lỗi kỹ thuật hôm nay tăng bất thường so với trung bình 7 ngày trước (≥5 lần hoặc ≥200 lỗi) — nên xem ngay "🖥️ Nhật Ký Lỗi Hệ Thống" (Hệ Thống → 📊 Log) để tìm nguyên nhân. <b>CẢNH BÁO</b> (vàng) = 1 hồ sơ đang tham chiếu 1 file đính kèm nhưng file đó KHÔNG CÒN trên đĩa (có thể đã bị xoá tay/mất trong lúc backup-restore) — người dùng mở hồ sơ đó sẽ gặp lỗi tải file.' },
      { role: 'Quản trị viên', text: 'tick <b>"📧 Tự động quét hằng ngày + gửi email khi có thay đổi"</b> — CHỈ gửi email cho admin có email khi danh sách phát hiện THỰC SỰ thay đổi.' },
      { role: 'Quản trị viên', text: 'ngoài màn này, Dashboard tự hiện thẻ <b>"🖥️ Audit Hệ Thống có phát hiện"</b> kèm số lượng khi lần quét gần nhất còn phát hiện.' },
    ],
    footer: { left: [
      { label: 'Dừng ở 200 dòng/lượt quét (mục file mất)', text: 'nếu phát hiện vượt 200 dòng, màn chỉ hiện đúng 200 dòng đầu + 1 dòng ghi chú "còn nhiều hơn" — xử lý đợt này trước rồi quét lại, tránh email/màn hình quá tải khi có sự cố mất file quy mô lớn.' },
      { label: 'KHÔNG tự xoá/sửa gì', text: 'cả 2 mục CHỈ liệt kê để admin tự quyết — không tự xoá tham chiếu file mất, không tự làm gì với log lỗi, khác hẳn job dọn file mồ côi (jobs/orphanedUploadsCleanup.js, CHIỀU NGƯỢC LẠI, có tự xoá file thật sau 48h).' },
    ], right: [
      { label: 'Bỏ qua chủ đích: cert TLS/CA sắp hết hạn', text: 'đã nghiên cứu nhưng người dùng chưa chọn làm ở đợt này — nếu cần, có thể bổ sung thêm 1 mục audit riêng sau.' },
    ] },
  },
  sysLog: {
    icon: '📜', title: 'Nhật Ký Hệ Thống', badge: 'Chỉ Quản Trị Viên',
    desc: 'Màn "Log" có 2 sub-tab RIÊNG, dữ liệu/bảng CSDL hoàn toàn tách biệt: "📋 Nhật Ký Hoạt Động" ghi lại mọi thao tác nghiệp vụ (đăng nhập, tạo/sửa/xoá/duyệt hồ sơ...) kèm người thực hiện/thời gian/module/kết quả; "🖥️ Nhật Ký Lỗi Hệ Thống" (MỚI 10/2026) ghi lại LỖI KỸ THUẬT của chính máy chủ (exception/crash/lỗi kết nối CSDL...) — trước đây loại lỗi này CHỈ xem được qua `pm2 logs` trên máy chủ thật, nay tra cứu/lọc/xuất được ngay trên giao diện. Cả 2 sub-tab đều chỉ admin xem được, không giới hạn theo phòng ban.',
    flow: { ariaLabel: 'Quy trình tra cứu Nhật Ký Hệ Thống', chain: [
      { label: 'Thao tác/lỗi xảy ra', sub: 'Nghiệp vụ HOẶC kỹ thuật' },
      { label: 'Tự ghi 1 dòng log', sub: 'Đúng sub-tab tương ứng' },
      { label: 'Tra cứu qua bộ lọc', sub: 'Tối đa 1.000 dòng/lượt tải', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → 📊 Log</b> — mặc định mở sub-tab <b>"📋 Nhật Ký Hoạt Động"</b>.' },
      { role: 'Quản trị viên', text: 'ở "Nhật Ký Hoạt Động": lọc theo <b>Phân Hệ</b> (module), <b>Sự Kiện</b> (loại thao tác), <b>Trạng thái</b>, hoặc gõ từ khoá vào ô tìm nhanh (khớp tên đăng nhập/địa chỉ IP/loại thao tác/mô tả).' },
      { role: 'Quản trị viên', text: 'muốn tra lỗi KỸ THUẬT (server bị lỗi/crash, không phải ai đó thao tác gì): bấm sang sub-tab <b>"🖥️ Nhật Ký Lỗi Hệ Thống"</b> — lọc theo <b>Cấp Độ</b> (ERROR/WARNING) hoặc gõ từ khoá (khớp nội dung lỗi/nguồn/username/IP); dòng nào có sẵn stack trace thì bấm <b>"Chi tiết stack trace"</b> để xem đầy đủ.' },
      { role: 'Quản trị viên', text: 'mỗi lượt tải chỉ trả tối đa 1.000 dòng (cả 2 sub-tab) — thu hẹp bằng bộ lọc thay vì cố tải hết nếu cần tra dữ liệu cũ hơn.' },
      { role: 'Quản trị viên', text: 'muốn tải toàn bộ log ra ngoài để lưu trữ/đối chiếu: bấm <b>"📥 Xuất Log Excel"</b> (góc trên khung, riêng cho từng sub-tab) — xuất theo đúng bộ lọc đang áp dụng ở sub-tab đó.' },
      { role: 'Quản trị viên', text: 'muốn dọn sạch 1 trong 2 nhật ký: bấm <b>"🗑️ Xóa Log"</b> (đúng sub-tab đang mở) → xác nhận — xoá NGAY TOÀN BỘ nhật ký của sub-tab đó, chỉ 1 hộp thoại xác nhận, KHÔNG có bước xác thực lại nào khác, KHÔNG ảnh hưởng sub-tab còn lại. Nên bấm "Xuất Log Excel" lưu lại trước nếu còn cần tra cứu sau này.' },
    ],
    footer: { left: [
      { label: '🗑️ Xóa Log — phá huỷ, không hoàn tác', text: 'xoá TOÀN BỘ nhật ký của ĐÚNG sub-tab đang mở (`DELETE /api/log` cho Nhật Ký Hoạt Động, `DELETE /api/error-log` cho Nhật Ký Lỗi Hệ Thống) ngay khi xác nhận — không đưa vào Thùng Rác, không có cách nào khôi phục lại sau khi xoá, và KHÔNG đụng gì tới sub-tab còn lại.' },
      { label: 'Tự dọn sau 5.000 dòng', text: 'CẢ 2 sub-tab đều chỉ giữ lại 5.000 dòng gần nhất (2 bảng CSDL riêng, mỗi bảng tự dọn độc lập) — nhật ký cũ hơn tự bị dọn dần, không cần admin tự xoá tay; muốn xoá sạch NGAY LẬP TỨC (không đợi tự dọn dần) thì dùng nút "🗑️ Xóa Log" ở trên.' },
    ], right: [
      { label: 'Xem TOÀN công ty', text: 'admin xem được nhật ký của mọi phòng ban, không chỉ giới hạn trong phòng ban của tài khoản admin đó.' },
      { label: 'Nhật Ký Lỗi Hệ Thống ghi TỰ ĐỘNG, không do ai thao tác', text: 'không có nút nào để admin/người dùng tự tạo 1 dòng ở đây — mọi dòng đến từ chính máy chủ khi gặp lỗi kỹ thuật (khác Nhật Ký Hoạt Động, vốn ghi lại hành động CỦA người dùng).' },
    ] },
  },
  sysEmail: {
    icon: '📧', title: 'Cấu Hình Email', badge: 'Chỉ Quản Trị Viên',
    desc: 'Cấu hình SMTP toàn bộ trên web (Host/Port/Kiểu mã hoá/Email người gửi/Tài khoản đăng nhập), không cần sửa `.env` hay khởi động lại server. Việc bật/tắt riêng từng loại email thông báo phê duyệt theo từng module nằm ở TAB CON RIÊNG "🔔 Thông Báo Email Phê Duyệt" ngay cạnh (cùng trong ⚙️ Quản Trị), không phải trong màn SMTP này.',
    flow: { ariaLabel: 'Quy trình cấu hình SMTP', chain: [
      { label: 'Nhập cấu hình SMTP', sub: 'Host/Port/Kiểu mã hoá' },
      { label: 'Gửi Thử', sub: 'Xác minh trước khi lưu', kind: 'decision' },
      { label: 'Lưu', sub: 'Có hiệu lực ngay, không restart', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Gửi thử thành công', rejectLabel: 'Gửi thử lỗi', rejectBox: { label: 'Sửa lại cấu hình', sub: 'Kiểm tra Host/Port/tài khoản' }, loopBackToIndex: 0, loopBackLabel: 'Nhập lại thông số' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 📧 Cấu Hình Email</b> → tab con <b>"📮 Máy Chủ Gửi"</b> → điền Host/Port/Email người gửi/Tài khoản đăng nhập SMTP.' },
      { role: 'Quản trị viên', text: 'bấm 1 trong 3 nút chọn nhanh kiểu mã hoá (<b>Không mã hoá/TLS/SSL</b>) — Port tự đổi sang giá trị chuẩn tương ứng (25/587/465).' },
      { role: 'Quản trị viên', text: 'bấm <b>"Gửi Thử"</b> để xác minh cấu hình đúng trước khi lưu chính thức.' },
      { role: 'Quản trị viên', text: 'bấm <b>"Lưu"</b> — có hiệu lực ngay, không cần khởi động lại server.' },
      { role: 'Quản trị viên', text: 'muốn giảm email trùng lặp: <b>chuyển sang tab "🔔 Thông Báo Email Phê Duyệt"</b> (tab con RIÊNG ngay cạnh "📧 Cấu Hình Email", KHÔNG phải 1 khối kéo xuống bên trong màn này) → trong bảng "Phân Hệ", tick/bỏ tick từng module ở cột <b>"Cần Phê Duyệt"</b> (email gửi người duyệt) hoặc <b>"Kết Quả Duyệt"</b> (email gửi người trình) → bấm <b>"Lưu Cấu Hình"</b>.' },
      { role: 'Quản trị viên', text: 'các sự kiện email không thuộc 2 nhóm trên (VD Văn Bản Trình xin ý kiến, Hỗ Trợ IT huỷ khẩn cấp/ticket) nằm ở khối <b>"🧩 Sự Kiện Đặc Thù Riêng Từng Phân Hệ"</b> ở tab con <b>"🧩 Sự Kiện Riêng"</b> — mặc định giữ nguyên hành vi cũ (BẬT).' },
    ],
    footer: { left: [
      { label: 'Mặc định chỉ mô phỏng', text: 'chưa nhập SMTP Server ở màn này thì hệ thống chỉ MÔ PHỎNG gửi email (ghi Nhật Ký Hệ Thống, không gửi thật).' },
      { label: '2 tab riêng, đừng tìm nhầm chỗ', text: '"📧 Cấu Hình Email" (máy chủ SMTP) và "🔔 Thông Báo Email Phê Duyệt" (bật/tắt từng loại email theo phân hệ) là 2 TAB CON tách biệt trong "⚙️ Quản Trị", mỗi tab có nút Lưu riêng — lưu tab này không đụng gì tới tab kia.' },
    ], right: [
      { label: 'Fail-open khi chưa cấu hình', text: 'nếu admin chưa từng lưu tab "Thông Báo Email Phê Duyệt", email vẫn gửi như hành vi gốc — chỉ khi admin chủ động lưu giá trị TẮT thì email đó mới thực sự bị chặn. Riêng nhóm "Cần Phê Duyệt" mặc định TẮT (đã có Hub Phê Duyệt nên email này thường trùng lặp), nhóm "Kết Quả Duyệt" mặc định BẬT.' },
      { label: 'Tắt email KHÔNG mất dấu vết', text: 'tắt 1 ô chỉ chặn email thật đi ra — Nhật Ký Hệ Thống vẫn ghi đầy đủ sự kiện như cũ.' },
    ] },
  },
  sysExtAuth: {
    icon: '🔑', title: 'API Xác Thực Ngoài', badge: 'Chỉ Quản Trị Viên',
    desc: 'Cấp/thu hồi API key cho phép 1 ứng dụng NGOÀI hệ thống xác thực tài khoản HCRC Workspace hoặc đồng bộ danh bạ nhân sự cơ bản, mà không cần tự lưu mật khẩu người dùng.',
    flow: { ariaLabel: 'Vòng đời 1 API key', chain: [
      { label: 'Tạo API Key', sub: 'Sinh chuỗi hcrc_ + 64 ký tự hex' },
      { label: 'Giao Cho Bên Tích Hợp', sub: 'Copy ngay, chỉ hiện đúng 1 lần' },
      { label: 'Đang Hoạt Động', sub: 'Bên ngoài gọi API xác thực', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🔑 API Xác Thực Ngoài</b> (tab con) → điền <b>"Tên / Mô tả ứng dụng dùng key này"</b>, tuỳ chọn khai thêm ô <b>"IP cho phép (lớp bảo mật thứ 2 — để trống = mọi IP)"</b> (nhiều IP/dải CIDR cách nhau bằng dấu phẩy hoặc xuống dòng) → bấm <b>"➕ Tạo API Key"</b>.' },
      { role: 'Quản trị viên', text: 'copy ngay chuỗi key hiện ra (nút <b>"📋 Sao chép"</b>) — hệ thống CHỈ hiển thị đúng 1 lần lúc tạo, DB chỉ lưu bcrypt hash nên không đọc lại được key thật về sau kể cả có toàn quyền truy cập DB.' },
      { role: 'Quản trị viên', text: 'giao key cho bên tích hợp dùng gọi <code>POST /api/external/verify-credentials</code> (xác thực tài khoản/mật khẩu, không cấp phiên đăng nhập) hoặc <code>GET /api/external/users</code> (đồng bộ danh bạ, không bao giờ kèm mật khẩu/PIN).' },
      { role: 'Quản trị viên', text: 'cần xoay vòng bí mật: bấm <b>"🔄 Tạo lại key"</b> ở cột Hành động — key cũ ngừng hoạt động NGAY, key mới hiện ra thay thế (giữ nguyên lịch sử/IP cho phép đã cấu hình), phải cập nhật lại ngay cho bên tích hợp. Đổi riêng danh sách IP thì bấm <b>"Sửa IP"</b> ngay cạnh, không cần tạo lại key.' },
      { role: 'Quản trị viên', text: 'không dùng nữa: bấm <b>"Thu hồi"</b> (dừng vĩnh viễn, không kích hoạt lại được) — chỉ SAU KHI đã thu hồi mới bấm được <b>"🗑️ Xóa"</b> để dọn khỏi danh sách hiển thị (Nhật Ký Hệ Thống vẫn giữ nguyên dấu vết).' },
    ],
    footer: { left: [
      { label: 'Chặn theo IP tuỳ chọn', text: 'nếu đã khai báo allowedIps, request gọi từ IP ngoài danh sách bị chặn (403) dù key đúng — để trống thì key đúng gọi từ đâu cũng được.' },
    ], right: [
      { label: '2 API tách biệt vai trò', text: '`verify-credentials` KHÔNG cấp phiên đăng nhập, chỉ trả lời đúng/sai; `GET /api/external/users` chỉ trả field công khai (username/tên/điện thoại/phòng ban/chức danh), không bao giờ kèm mật khẩu/PIN dù đã hash.' },
    ] },
  },
  // sysPartnerApi (10/2026 tạo sysOpApi, 11/2026 tạo sysInvApi rồi GỘP LẠI thành 1 entry duy nhất — theo
  // yêu cầu người dùng "gộp 2 tab Cấu Hình API thành 1 tab cha, bên trong có tab con", demo xác nhận
  // trước khi làm thật). 1 màn cấp 1 "🔌 Cấu Hình API Đối Tác" (#adminSubPartnerApi) có 2 TAB CON hoàn
  // toàn độc lập về dữ liệu/route/job (giống cách vanHanhShelf gộp 5 sub-tab vào 1 entry) — ĐỪNG nhầm 2
  // tab con là cùng 1 tích hợp: "📦 Đơn Hàng" (dsmart16, #adminSubOpApi, jobs/operationOrderApiSync.js)
  // đẩy Đơn Hàng RA; "🧺 Tồn Kho" (BRGMART, #adminSubInvApi, jobs/inventorySync.js) lấy Tồn Kho VÀO —
  // khác nhà cung cấp, khác chiều dữ liệu, chỉ gộp chung MÀN HÌNH cho gọn sidebar, không gộp chung logic.
  sysPartnerApi: {
    icon: '🔌', title: 'Cấu Hình API Đối Tác — Đơn Hàng (dsmart16) & Tồn Kho (BRGMART)', badge: 'Chỉ Quản Trị Viên',
    desc: 'Màn cấu hình các API trao đổi dữ liệu với hệ thống đối tác BÊN NGOÀI, gồm 2 tab con ĐỘC LẬP hoàn toàn: "📦 Đơn Hàng — dsmart16" (đẩy Đơn Hàng RA theo chu kỳ tuỳ chỉnh) và "🧺 Tồn Kho — BRGMART" (lấy Tồn Kho Hệ Thống VÀO, chu kỳ cố định 20 phút). Cả 2 đều: Base URL + khoá xác thực nhập qua UI (khoá luôn write-only, mã hoá khi lưu), có nút "Đồng Bộ Ngay" chạy thủ công, và Base URL do admin nhập đều được kiểm chặn SSRF trước khi gọi.',
    flow: { ariaLabel: 'Quy trình cấu hình API Đối Tác (chung cho cả 2 tab con)', chain: [
      { label: 'Chọn tab con cần cấu hình', sub: '📦 Đơn Hàng (dsmart16) hoặc 🧺 Tồn Kho (BRGMART)' },
      { label: 'Khai Base URL + khoá xác thực', sub: 'Khoá xác thực luôn write-only, mã hoá khi lưu' },
      { label: 'Bật đồng bộ (+ chu kỳ nếu có)', sub: 'Job tự động quét định kỳ, hoặc bấm Đồng Bộ Ngay', kind: 'decision' },
      { label: 'Cập nhật kết quả lần gần nhất', sub: 'Ghi rõ thành công/lỗi ở cuối màn + Nhật Ký Hệ Thống', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Gọi thành công', rejectLabel: 'Lỗi / URL không an toàn', rejectBox: { label: 'Báo lỗi tại màn này', sub: 'Tab con/đối tượng khác không bị ảnh hưởng' }, loopBackToIndex: 1, loopBackLabel: 'Sửa lại cấu hình' } },
    steps: [
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🔌 Cấu Hình API Đối Tác</b> (11/2026, gộp từ 2 nút rời "Cấu Hình API Đơn Hàng" + "Cấu Hình API Tồn Kho" cho gọn sidebar) — mặc định mở sẵn tab con "📦 Đơn Hàng — dsmart16".' },
      { role: 'Quản trị viên', text: '<u>Tab con "📦 Đơn Hàng — dsmart16"</u> (đẩy Đơn Hàng Vận Hành RA ngoài): điền <b>Trạng thái đồng bộ</b>, <b>Base URL (endpoint nhận đơn hàng)</b>, <b>Chu kỳ tự động (phút)</b> (tối thiểu 5, để trống = 60), <b>Tên Header Xác Thực</b> (VD "X-Api-Key"/"Authorization" — theo yêu cầu của dsmart16), <b>Giá Trị Header</b> (write-only), <b>Tên Trường Đối Chiếu (matchingKey)</b> (mặc định `poNumber`, KHÔNG phải mật khẩu) → bấm <b>"Lưu Cấu Hình API Đơn Hàng"</b>. Chỉ đơn ĐÃ CÓ Số Đơn NCC (poNumber) mới được gửi; đơn gửi rồi mà nội dung đổi (trạng thái/ngày duyệt/số tiền...) sẽ tự gửi LẠI.' },
      { role: 'Quản trị viên', text: 'bấm pill <b>"🧺 Tồn Kho — BRGMART"</b> để chuyển sang tab con kia — <u>Tab con "🧺 Tồn Kho — BRGMART"</u> (lấy Tồn Kho Hệ Thống VÀO, phục vụ Vận Hành → Kiểm Soát Hàng Hóa → Đối Chiếu): điền <b>Trạng thái</b> và <b>Base URL</b> (mặc định `https://api.brgmart.vn`), <b>API Key</b> (write-only) → bấm <b>"Lưu Cấu Hình API Tồn Kho"</b>. Nếu để TẮT, hệ thống tự rơi về đọc cấu hình cũ trong file .env trên server (nếu có) — không có khái niệm chu kỳ tuỳ chỉnh, job luôn quét lại TOÀN BỘ mỗi 20 phút.' },
      { role: 'Quản trị viên', text: 'ở CẢ 2 tab con: dòng trạng thái ngay dưới form cho biết đã có khoá xác thực hay chưa ("✅ Đã cấu hình..." / "⚠️ Chưa cấu hình..."); không muốn chờ chu kỳ kế tiếp thì bấm <b>"🔄 Đồng Bộ Ngay"</b> — kết quả hiện ngay ở dòng cuối màn, cùng 1 hàm xử lý với job tự động nên không có khác biệt hành vi.' },
    ],
    footer: { left: [
      { label: 'Một API Key BRGMART cho ba việc', text: 'API Key ở tab "🧺 Tồn Kho" dùng chung cho tồn kho, giá bán và số lượng bán. Đối tác phải cấp đủ quyền cho key đó. Số bán hôm nay lấy 30 phút một lần, số bán các ngày trước lưu lại 62 ngày.' },
      { label: 'Máy chấm công cấu hình ở chỗ khác', text: 'Nhân Sự → Công &amp; Phép → Cấu Hình → "🔗 Máy Chấm Công", nối thẳng cơ sở dữ liệu của đối tác bằng tài khoản chỉ đọc.' },
      { label: '2 tab con KHÁC CHIỀU dữ liệu, đừng nhầm', text: '"📦 Đơn Hàng" chỉ đẩy RA (dsmart16), KHÔNG nhận dữ liệu ngược lại — đừng nhầm với "DSmart API" của module Mua Hàng (BAS), luồng đó ngược lại (chỉ KÉO Chiết Khấu/Thưởng NCC vào) và cấu hình bằng `.env`, không phải màn này. "🧺 Tồn Kho" chỉ LẤY VÀO (BRGMART), KHÔNG gửi dữ liệu nào của HCRC ra ngoài.' },
      { label: 'Đường lùi .env chỉ áp dụng cho Tồn Kho', text: 'tab "🧺 Tồn Kho" nếu để TẮT (hoặc chưa từng cấu hình) tự rơi về đọc BRGMART_INVENTORY_API_BASE_URL/BRGMART_INVENTORY_API_KEY trong .env trên server (cách cấu hình CŨ trước 11/2026, vẫn hoạt động song song). Tab "📦 Đơn Hàng" KHÔNG có đường lùi .env tương đương — luôn cấu hình qua UI này.' },
    ], right: [
      { label: 'Chặn SSRF cho Base URL (chỉ nguồn UI, cả 2 tab con)', text: 'Base URL admin tự nhập ở BẤT KỲ tab con nào đều được kiểm trước mỗi lần gọi: chỉ cho http/https, chặn mọi địa chỉ nội bộ/loopback/link-local (kể cả tên miền trỏ ngược về IP nội bộ sau khi phân giải DNS). Base URL đọc từ .env (riêng tab Tồn Kho) KHÔNG bị kiểm — người triển khai server gõ trực tiếp, mức tin cậy khác.' },
      { label: 'Khoá xác thực luôn mã hoá + write-only', text: 'Giá Trị Header (Đơn Hàng) và API Key (Tồn Kho) đều được mã hoá trong cơ sở dữ liệu và KHÔNG bao giờ trả ngược về giao diện (cùng quy ước write-only với mật khẩu SMTP ở Cấu Hình Email) — mất thì nhập lại giá trị mới, không xem lại được.' },
      { label: 'Lỗi không chặn lẫn nhau', text: '1 đơn gửi lỗi (tab Đơn Hàng) không chặn các đơn khác — job cô lập lỗi theo TỪNG đơn; 1 lượt lấy Tồn Kho lỗi (tab Tồn Kho) vẫn giữ nguyên cache cũ thay vì xoá trống. Lỗi ở tab con này cũng không ảnh hưởng tab con kia.' },
    ] },
  },
  // sysTlsCert (10/2026, yêu cầu người dùng: team IT tự tải Private Key/Certificate từ giao diện web để
  // server tự phục vụ HTTPS KHÔNG qua Nginx, dành cho track triển khai PM2-only — xem
  // routes/adminTlsCert.js + lib/tlsCertManager.js). KHÁC HOÀN TOÀN "Cấu Hình API"/"API Xác Thực Ngoài"
  // ngay trên — đây là hạ tầng TLS của chính server này, không liên quan trao đổi dữ liệu với hệ thống
  // ngoài nào.
  sysTlsCert: {
    icon: '🔒', title: 'Chứng Chỉ TLS/HTTPS', badge: 'Chỉ Quản Trị Viên',
    desc: 'Cho phép server tự phục vụ HTTPS trực tiếp (không cần đặt Nginx trước) — team IT tải Private Key + Certificate (kèm CA Chain nếu cần) ngay từ giao diện web, server kiểm tra khớp key/cert THẬT trước khi lưu. Chỉ dành cho server đang chạy chỉ qua PM2 (chưa có Nginx); nếu đã dùng Nginx làm lớp HTTPS/TLS termination thì KHÔNG cần bật tính năng này (tránh 2 lớp TLS chồng nhau).',
    flow: { ariaLabel: 'Quy trình bật HTTPS tự phục vụ qua tải chứng chỉ web', chain: [
      { label: 'Đặt HTTPS_PORT trong .env', sub: 'Cổng KHÔNG đặc quyền, VD 3443' },
      { label: 'Tải Private Key + Certificate', sub: 'Kiểm tra khớp key/cert thật', kind: 'decision' },
      { label: 'Lưu vào server/certs/', sub: 'Ghi đè file cũ, quyền key 0600', kind: 'approved' },
      { label: 'Restart (pm2 restart)', sub: 'HTTPS chỉ có hiệu lực SAU bước này' },
    ], decision: { atIndex: 1, approveLabel: 'Key khớp cert', rejectLabel: 'Lệch key/cert hoặc PEM hỏng', rejectBox: { label: 'Báo lỗi ngay, KHÔNG lưu file', sub: 'Chứng chỉ cũ (nếu có) vẫn giữ nguyên' }, loopBackToIndex: 1, loopBackLabel: 'Tải lại đúng cặp key/cert' } },
    steps: [
      { role: 'Quản trị viên', text: 'mở file <code>.env</code> trên server, đặt <code>HTTPS_PORT=3443</code> (hoặc cổng không đặc quyền khác, KHÔNG dùng 443 — cổng đó cần quyền root/setcap riêng) — xem chú thích mẫu ở <code>.env.example</code>.' },
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🔒 Chứng Chỉ TLS/HTTPS</b> (tab con) → chọn file <b>Private Key</b> và <b>Certificate</b> (bắt buộc), kèm <b>CA Chain</b> nếu nhà cung cấp chứng chỉ yêu cầu → bấm <b>"⬆️ Tải Lên & Kiểm Tra Chứng Chỉ"</b>.' },
      { role: 'Quản trị viên', text: 'server kiểm tra khớp key/cert THẬT (cùng cơ chế dùng để khởi động HTTPS, không phải suy luận) — sai/lệch sẽ báo lỗi ngay, KHÔNG lưu file; đúng thì hiện Subject/Issuer/hạn dùng của chứng chỉ vừa tải.' },
      { role: 'Quản trị viên', text: '<b>chạy "pm2 restart" (hoặc khởi động lại server)</b> — chứng chỉ mới KHÔNG tự áp dụng ngay, bắt buộc phải restart. Quay lại đúng tab này để xác nhận dòng trạng thái hiện "✅ HTTPS ĐANG CHẠY THẬT tại cổng...".' },
      { role: 'Quản trị viên', text: 'tải nhầm file hoặc cần đổi hẳn sang chứng chỉ khác: bấm <b>"🗑️ Xoá Chứng Chỉ Đang Lưu"</b> rồi tải lại cặp đúng — HTTPS đang chạy (nếu có) vẫn tiếp tục chạy với chứng chỉ CŨ cho tới lần restart kế tiếp.' },
    ],
    footer: { left: [
      { label: 'Áp dụng bằng restart thủ công', text: 'route tải lên CHỈ ghi file xuống server/certs/ — không hot-reload HTTPS server đang chạy. Đây là lựa chọn có chủ đích (đơn giản/dễ đoán hơn), không phải thiếu sót.' },
      { label: 'Write-only — không xem lại được Private Key', text: 'cùng nguyên tắc mật khẩu SMTP/Microsoft Graph/EWS — sau khi lưu, không có API/màn hình nào trả lại nội dung private key đã tải lên; mất file gốc thì phải tạo/tải chứng chỉ mới.' },
    ], right: [
      { label: 'KHÔNG ảnh hưởng HTTP hiện có', text: 'đây là listener HTTPS THÊM VÀO, cổng HTTP cũ (biến PORT) vẫn luôn hoạt động song song — deploy hiện tại không bị ảnh hưởng gì nếu không đặt HTTPS_PORT.' },
      { label: 'Không dùng cùng lúc với Nginx', text: 'nếu server đã triển khai theo track PM2+Nginx (xem deploy/Huong-dan-trien-khai-PM2-Nginx.md, Nginx đã làm lớp HTTPS termination) thì KHÔNG cần bật HTTPS_PORT — tránh 2 lớp TLS chồng nhau không cần thiết.' },
    ] },
  },
  // sysTrustedCa (10/2026, yêu cầu người dùng: "khi PM2 gọi API sang hệ thống khác dùng HTTPS, cần làm
  // gì để nhận diện được" — tức CHIỀU NGƯỢC LẠI với sysTlsCert ngay trên: server này tự làm CLIENT gọi
  // RA ngoài, không phải tự phục vụ HTTPS). Xem routes/adminTrustedCa.js + lib/trustedCaManager.js.
  sysTrustedCa: {
    icon: '🔗', title: 'Chứng Chỉ Tin Cậy (CA Ngoài)', badge: 'Chỉ Quản Trị Viên',
    desc: 'Khi server GỌI API sang 1 hệ thống khác (dsmart16, DSmart API, hay tích hợp mới sau này) qua HTTPS mà hệ thống đó dùng chứng chỉ do CA (Certificate Authority) NỘI BỘ công ty cấp — không phải CA công khai như Let\'s Encrypt/DigiCert (Node đã tự tin sẵn, không cần làm gì) — tải lên đây chứng chỉ CA GỐC (public, không phải private key) để "dạy" server tin thêm CA đó cho MỌI lượt gọi ra sau này, không cần sửa code riêng cho từng tích hợp.',
    flow: { ariaLabel: 'Quy trình thêm CA tin cậy cho lượt gọi ra ngoài', chain: [
      { label: 'Tải chứng chỉ CA gốc', sub: 'Kiểm tra PHẢI là CA (Basic Constraints)', kind: 'decision' },
      { label: 'Lưu + dựng lại bundle', sub: 'server/certs/trusted-ca-bundle.pem', kind: 'approved' },
      { label: 'Restart (pm2 restart)', sub: 'NODE_EXTRA_CA_CERTS đọc lại' },
      { label: 'Lượt gọi ra ngoài THÀNH CÔNG', sub: 'fetch() + module https đều áp dụng', kind: 'approved' },
    ], decision: { atIndex: 0, approveLabel: 'Đúng là chứng chỉ CA', rejectLabel: 'Là chứng chỉ SERVER (leaf)', rejectBox: { label: 'Báo lỗi ngay, không lưu', sub: 'Chặn tải nhầm cert không có tác dụng' }, loopBackToIndex: 0, loopBackLabel: 'Tải lại đúng chứng chỉ CA' } },
    steps: [
      { role: 'Quản trị viên', text: 'xin team hạ tầng/CA nội bộ công ty file chứng chỉ CA GỐC (và CA trung gian nếu có) ở dạng PEM (<code>.pem</code>/<code>.crt</code>/<code>.cer</code>) — đây là thông tin CÔNG KHAI, không phải private key, có thể xin trực tiếp mà không lo lộ bí mật.' },
      { role: 'Quản trị viên', text: 'vào <b>Hệ Thống → ⚙️ Quản Trị → 🔗 Chứng Chỉ Tin Cậy (CA Ngoài)</b> → chọn file (có thể chứa nhiều CA ghép trong 1 file, VD gốc + trung gian — hệ thống tự tách), đặt tên gợi nhớ tuỳ chọn → bấm <b>"⬆️ Thêm Chứng Chỉ CA"</b>.' },
      { role: 'Quản trị viên', text: 'nếu tải nhầm 1 chứng chỉ SERVER/LEAF (VD export nhầm cert của chính website đích thay vì CA gốc), hệ thống báo lỗi ngay và KHÔNG lưu — chỉ chấp nhận chứng chỉ có đánh dấu CA:TRUE.' },
      { role: 'Quản trị viên', text: 'xem dòng trạng thái đầu màn — nếu báo "⚠️ CHƯA thấy biến môi trường NODE_EXTRA_CA_CERTS", làm 1 LẦN: mở <code>ecosystem.config.js</code>, xác nhận dòng <code>NODE_EXTRA_CA_CERTS</code> trong khối <code>env</code> đang trỏ đúng (đã có sẵn, chỉ cần dùng <code>pm2 start ecosystem.config.js</code> thay vì <code>pm2 start server.js</code> trực tiếp).' },
      { role: 'Quản trị viên', text: '<b>chạy "pm2 restart"</b> — chứng chỉ mới KHÔNG tự áp dụng ngay cho MỌI tiến trình PM2 cluster (dù 1 số trường hợp tiến trình đang xử lý request đó có thể áp dụng ngay, không nên dựa vào điều này). Quay lại tab để xác nhận dòng trạng thái đổi sang "✅ Tiến trình này ĐÃ cấu hình đúng...".' },
    ],
    footer: { left: [
      { label: 'Không cần sửa code cho từng tích hợp', text: 'NODE_EXTRA_CA_CERTS là cơ chế CHUNG của Node.js, áp dụng tự động cho MỌI lượt gọi ra ngoài (cả fetch() lẫn module https) — không cần thêm tham số riêng ở lib/ewsMailer.js/lib/dsmartApiClient.js/jobs/operationOrderApiSync.js hay bất kỳ tích hợp mới nào sau này.' },
      { label: 'Khác hẳn ô "Chấp nhận chứng chỉ TLS tự ký" (SMTP/EWS)', text: 'ô đó TẮT HẲN việc kiểm tra chứng chỉ cho 1 kết nối cụ thể (dùng khi hệ thống đích dùng chứng chỉ tự ký, không qua CA nào) — còn CA tin cậy ở đây CHỈ MỞ RỘNG danh sách CA được tin, vẫn kiểm tra đầy đủ chuỗi chứng chỉ, an toàn hơn và áp dụng được cho MỌI kết nối cùng lúc.' },
    ], right: [
      { label: 'Không nhạy cảm — chỉ là chứng chỉ công khai', text: 'khác hẳn private key TLS (mục "Chứng Chỉ TLS/HTTPS") — chứng chỉ CA là dữ liệu CÔNG KHAI, ai cũng xem được, không cần giữ kín. Lưu tại server/certs/trusted-ca-bundle.pem (vẫn gitignore cùng thư mục, không vì nhạy cảm mà vì đây là cấu hình riêng của từng máy chủ).' },
      { label: 'Cần restart để áp dụng CHO MỌI tiến trình', text: 'biến NODE_EXTRA_CA_CERTS chỉ được Node đọc lúc khởi động — không đặt được qua server/.env (quá trễ), phải cấu hình 1 lần qua ecosystem.config.js rồi pm2 restart mỗi lần thêm/xoá CA.' },
    ] },
  },
  systemArchitecture: {
    icon: '🗺️', title: 'Sơ Đồ Kiến Trúc Hệ Thống', badge: 'Chỉ Quản Trị Viên',
    isCustomFlow: true, customFlowRenderer: 'renderNVSystemArchitectureOverview', diagramTitle: 'Sơ đồ kiến trúc & liên kết ngoài',
    desc: 'Toàn cảnh kiến trúc ứng dụng — Trình duyệt (SPA, thuần HTML/JS, không có app di động riêng) gọi API tới 1 Server Node.js/Express duy nhất (chạy PM2 cluster mode), server đọc/ghi toàn bộ dữ liệu ở SQL Server + lưu file đính kèm trên ổ đĩa cục bộ, cùng 2 điểm tích hợp hệ thống ngoài đang có thật.',
    footer: { left: [
      { label: 'Không SSO/LDAP', text: 'xác thực hoàn toàn nội bộ qua JWT (lib/auth.js) — không đồng bộ tài khoản với Active Directory hay hệ thống đăng nhập nào khác.' },
      { label: 'Hạ tầng lõi', text: 'Server Node.js/Express (PM2 cluster mode nhiều tiến trình) + SQL Server (toàn bộ dữ liệu, kể cả cấu hình quy trình duyệt) + ổ đĩa cục bộ (thư mục uploads/ cho file đính kèm) — không dùng dịch vụ lưu trữ đám mây nào.' },
    ], right: [
      { label: '2 điểm tích hợp DSmart TÁCH BIỆT', text: 'DSmart API (module Mua Hàng, BAS) chỉ KÉO dữ liệu Chiết Khấu/Thưởng NCC vào, cấu hình qua .env (DSMART_API_BASE_URL/DSMART_API_KEY); dsmart16 (module Vận Hành) chỉ ĐẨY dữ liệu Đơn Hàng đã tạo ra ngoài, cấu hình qua màn Admin (Base URL + header xác thực tuỳ chỉnh, mã hoá khi lưu) — 2 luồng độc lập hoàn toàn, không dùng chung cấu hình dù cùng nhắc tới tên "DSmart".' },
      { label: 'An toàn khi gọi ra ngoài', text: 'Base URL do admin tự nhập cho dsmart16 được kiểm tra chống SSRF (assertSafeExternalUrl) trước mỗi lần gọi; mật khẩu SMTP và header xác thực dsmart16 đều mã hoá khi lưu trong DB, không hiện lại giá trị thật sau khi đã lưu.' },
    ] },
  },
};

// Đào Tạo — module lớn, tách 6 khu vực con (pill sub-nav) thay vì 1 luồng đơn — sống trong module
// "Truyền Thông Nội Bộ" (internal) chứ KHÔNG phải 1 entry riêng của BUSINESS_MODULES.
const NGHIEP_VU_DAOTAO_AREAS = [
  { key: 'overview', label: 'Tổng Quan', icon: '🧭' },
  // "dashboard" bám ĐÚNG tab thật đầu tiên trên thanh LMS ("📊 Dashboard", fragments/internalSection.html)
  // — trước đây thiếu hẳn pill cho tab này dù UI đã có (10/2026, đợt rà soát lần 2).
  { key: 'dashboard', label: 'Dashboard', icon: '📊' },
  { key: 'classes', label: 'Lớp Học', icon: '🏫' },
  // Icon pill bám ĐÚNG icon tab thật trên thanh LMS (10/2026, đợt rà soát lần 2): Chương Trình 📚→🎓,
  // Kế Hoạch Đào Tạo 🗓️→📋, Kho Tài Liệu 📦→📁, Ngân Hàng Câu Hỏi ❓→🧪. Icon trong "steps" bên trong
  // mỗi khu (VD nút thật) đã đúng từ trước — chỉ pill ở đây bị lệch.
  { key: 'programs', label: 'Chương Trình', icon: '🎓' },
  { key: 'plans', label: 'Kế Hoạch Đào Tạo', icon: '📋' },
  { key: 'docs', label: 'Kho Tài Liệu', icon: '📁' },
  { key: 'bank', label: 'Ngân Hàng Câu Hỏi', icon: '🧪' },
  // Nhãn pill bám ĐÚNG tên tab thật trong LMS Đào Tạo (fragments/internalSection.html) — tab đó tên
  // "🆕 Đào Tạo Tân Binh", trước đây tài liệu ghi "Lộ Trình Tân Binh" (tên khái niệm bên trong tab,
  // không phải tên nút) làm người đọc dò không ra nút nào trên UI.
  { key: 'newhire', label: 'Đào Tạo Tân Binh', icon: '🆕' },
  { key: 'career', label: 'Lộ Trình Thăng Tiến', icon: '🪜' },
];

const NGHIEP_VU_DAOTAO_CONTENT = {
  overview: {
    desc: 'Sơ đồ quan hệ tổng quan — các phần của Đào Tạo không đứng độc lập mà gắn kết với nhau: Lộ Trình Thăng Tiến được xây từ nhiều Chương Trình (mỗi bậc khoá theo 1 nhóm Chương Trình bắt buộc), còn Lộ Trình Tân Binh là nội dung nhập tay riêng (không gắn Chương Trình nào, có thể gắn một Lớp Học cho Giai đoạn 1); Chương Trình là khung để mở Lớp Học, Lớp Học lấy giáo trình từ Kho Tài Liệu và đề kiểm tra từ Ngân Hàng Câu Hỏi, có Giảng Viên đứng lớp (nếu học Offline) và mời Học Viên tham gia.',
    isCustomFlow: true,
    footer: { left: [
      { label: 'Lớp Học là trung tâm vận hành', text: 'mọi phần khác (Chương Trình, Kho Tài Liệu, Ngân Hàng Câu Hỏi, Giảng Viên) đều tồn tại để phục vụ 1 Lớp Học cụ thể — không có Lớp Học thì các danh mục kia chỉ là dữ liệu chờ dùng.' },
      { label: 'Giảng Viên khác Học Viên', text: '"Giảng Viên" là vai trò được gán riêng cho từng lớp Offline, chỉ quản lý/chấm đúng lớp mình được gán; "Học Viên" không phải hồ sơ riêng — là bất kỳ nhân viên nào đăng ký hoặc được mời vào lớp.' },
    ], right: [
      { label: '2 loại Lộ Trình khác nhau', text: 'Lộ Trình Tân Binh dành cho nhân viên mới (Giai đoạn 1/2/3 là nội dung nhập tay, Giai đoạn 1 có thể gắn một Lớp Học để lấy điểm, có đánh giá cuối kỳ và cấp chứng chỉ); Lộ Trình Thăng Tiến áp dụng xuyên suốt sự nghiệp, khoá theo từng bậc gắn với danh mục Chương Trình thật — 2 khái niệm không trùng nhau, không dùng chung cơ chế.' },
    ] },
  },
  dashboard: {
    desc: 'Màn tổng quan số liệu Đào Tạo, chia 2 phần (10/2026, theo yêu cầu BP Đào Tạo): "📅 Theo Kế Hoạch Tháng" (đối chiếu kế hoạch/thực tế đúng 1 tháng đang chọn, tái dùng số liệu của tab Kế Hoạch Đào Tạo) và "📈 Tổng Hợp Năm" (5 chỉ số nhanh + bảng xếp hạng điểm bài test cao nhất, lọc theo NĂM đang chọn) — KHÔNG có thao tác tạo/sửa gì, chỉ để xem nhanh tình hình chung trước khi vào các khu vực chi tiết khác.',
    flow: { ariaLabel: 'Dashboard Đào Tạo', chain: [
      { label: 'Kế Hoạch / Lớp Học / Đăng Ký / Bài Test', sub: 'Dữ liệu nguồn từ các khu vực khác' },
      { label: 'Tự tổng hợp theo Tháng/Năm chọn', sub: 'Đổi Tháng hoặc Năm là tính lại ngay' },
      { label: 'Xem 2 khối: Theo Tháng + Theo Năm', sub: 'Thuần xem, không sửa được ở đây', kind: 'approved' },
    ] },
    steps: [
      { text: 'vào tab <b>📊 Dashboard</b> (tab đầu tiên trên thanh LMS Đào Tạo) — số liệu tự tính lại mỗi lần mở tab hoặc đổi Tháng/Năm, không cần bấm nút làm mới.' },
      { text: 'tab con "📅 Theo Kế Hoạch Tháng": đổi ô Tháng ở góc khối để xem đúng tháng cần — mặc định mở sẵn tháng hiện tại.' },
      { text: 'tab con "📈 Tổng Hợp Năm": đổi ô Năm để xem đúng năm cần — mặc định mở sẵn năm hiện tại, danh sách năm tự gồm mọi năm đã có Lớp Học.' },
    ],
    footer: { left: [
      { label: '📅 Theo Kế Hoạch Tháng', text: 'Số Lớp/CBNV Được Đào Tạo/Tỷ Lệ Hoàn Thành (Thực Tế/Kế Hoạch) của đúng 1 tháng đang chọn — cùng cách tính với khối "🎯 Theo Dõi Thực Hiện" ở tab Kế Hoạch Đào Tạo.' },
    ], right: [
      { label: '📈 Tổng Hợp Năm', text: '5 chỉ số (Tổng Số Lớp Học, Số Lượt Đăng Ký, Lớp Đang Học, Lớp Đã Kết Thúc, Người Đã Hoàn Thành) + 🏆 Top Điểm Cao Nhất bài test — chỉ tính các lớp có Thời Gian Bắt Đầu rơi vào đúng năm đang chọn, không gộp mọi năm như trước 10/2026 nữa.' },
    ] },
  },
  classes: {
    desc: 'Lớp học gắn với 1 Chương Trình — học viên đăng ký hoặc được gán vào lớp, học theo tài liệu và làm bài kiểm tra; câu hỏi tự luận cần giảng viên chấm tay thay vì tự động. Huỷ đăng ký (từ học viên) phải qua Nhân Sự phụ trách đào tạo duyệt trước khi có hiệu lực, trừ Admin huỷ thì có hiệu lực ngay.',
    flow: { ariaLabel: 'Quy trình Lớp Học', chain: [
      { label: 'Mở lớp', sub: 'Chọn chương trình, thời gian' },
      { label: 'Học viên tham gia', sub: 'Đăng ký hoặc được gán' },
      { label: 'Làm bài kiểm tra', sub: 'Trắc nghiệm tự chấm', kind: 'decision' },
      { label: 'Hoàn thành lớp', sub: 'Đạt điểm yêu cầu', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Tự động', rejectLabel: 'Có câu tự luận', rejectBox: { label: 'Giảng viên chấm', sub: 'Chấm tay câu tự luận' }, loopBackToIndex: 2, loopBackLabel: 'Chấm xong → cộng điểm' } },
    steps: [
      { role: 'Quản lý đào tạo', text: 'vào tab <b>🏫 Lớp Học</b> → điền form "➕ Tạo Lớp Học Mới": Loại Đào Tạo, Tên Lớp Học, Chương Trình (tuỳ chọn — để trống nếu lớp không thuộc chương trình nào), Kiểu Lớp Học (Online/Offline), Thời Gian Bắt Đầu/Kết Thúc, Bài Test Gán Cho Lớp (tuỳ chọn, phải tạo sẵn ở tab Ngân Hàng Câu Hỏi), Giáo Trình Đọc Bắt Buộc (chọn từ Kho Tài Liệu, tick từng tài liệu) → bấm nút Tạo.' },
      { role: 'Quản lý đào tạo', text: 'muốn giới hạn ai được đăng ký: điền ô "Danh Sách Được Mời" ngay trên form tạo lớp (gõ tên/tài khoản từng người, hoặc tải mẫu Excel điền rồi upload lại) — để trống thì mọi người tự đăng ký được.' },
      { role: 'Học viên', text: 'vào tab <b>📝 Đăng Ký Của Tôi</b>, tìm đúng lớp cần học → bấm <b>"Đăng Ký"</b>.' },
      { role: 'Học viên', text: 'lớp Online có tài liệu bắt buộc: bấm <b>"📚 Vào Lớp Học"</b> → xem hết từng tài liệu bắt buộc (video/PDF) — xem đủ HỆ THỐNG TỰ ĐỘNG MỞ LUÔN modal làm bài test (không cần tự tìm nút nữa, chỉ tự mở 1 lần/lớp/phiên — tự đóng lại thì vào tab "📝 Đăng Ký Của Tôi" bấm nút "📝 Vào Làm Bài Test" như trước để mở lại). Lớp Offline thì phải chờ giảng viên/quản lý đào tạo bấm <b>"⏹️ Kết Thúc Lớp"</b> mới hiện nút làm bài test.' },
      { role: 'Học viên', text: 'bấm <b>"📝 Vào Làm Bài Test"</b> → xác nhận đúng tên mình → trả lời từng câu → nộp bài → có kết quả/điểm ngay (riêng câu Nghị Luận thì chờ giảng viên chấm tay, điểm cuối chốt sau khi chấm xong). Thông báo nộp bài ghi rõ <b>họ tên, mã NV, phòng ban/siêu thị, lớp học, giờ nộp</b>: nếu không phải tên mình là đang dùng nhầm tài khoản của người khác. Trước khi mở bài có bước hỏi <b>"Bạn có phải … không?"</b> (33.83): đúng người thì bấm <b>"Đúng là tôi, bắt đầu làm bài"</b>, lúc đó mới tính giờ; sai người thì bấm <b>"Không phải tôi, đăng xuất"</b>. Trong bài cũng ghi đang làm bài với tên và mã NV nào.' },
      { role: 'Giảng viên', text: 'nếu bài test có câu Nghị Luận: vào tab Ngân Hàng Câu Hỏi, mục <b>"📝 Cần Chấm Nghị Luận"</b> → chấm điểm từng câu — chấm xong hệ thống tự cộng dồn và chốt Đạt/Không Đạt theo đúng Điểm Đạt Yêu Cầu TẠI THỜI ĐIỂM học viên nộp bài (từ 9/2026, không bị ảnh hưởng nếu quản lý đào tạo lỡ sửa Điểm Đạt của lớp trong lúc bài đang chờ chấm).' },
      { role: 'Quản lý đào tạo/Giảng viên', text: 'muốn DỪNG nhận đăng ký sớm (chưa tới hạn, chưa đủ sĩ số): bấm <b>"🔒 Đóng Đăng Ký"</b> ngay trên dòng lớp — học viên không tự đăng ký được nữa (Nhân Sự/giảng viên vẫn "➕ Thêm Học Viên" tay được), bấm <b>"🔓 Mở Lại Đăng Ký"</b> để mở lại.' },
      { role: 'Quản lý đào tạo/Giảng viên', text: 'muốn thêm học viên thủ công sau khi lớp đã mở: bấm <b>"➕ Thêm Học Viên"</b> ngay trên danh sách lớp — nếu lớp có gắn Chương Trình trùng với lớp trước đó, khối gợi ý màu vàng tự hiện học viên chưa hoàn thành để thêm nhanh, bấm từng người hoặc "+ Thêm tất cả" rồi "✅ Xác Nhận Thêm Vào Lớp".' },
      { role: 'Quản lý đào tạo/Giảng viên', text: '(33.77) lớp Online phải nhập <b>Giờ Học Thực Tế</b> khi tạo hoặc sửa lớp, ví dụ 1,5 là 1 giờ 30 phút. Báo cáo lấy số này, không tính theo ngày mở và đóng lớp. Lớp Offline vẫn tính theo giờ bắt đầu và kết thúc.' },
      { role: 'Quản lý đào tạo/Giảng viên', text: '(33.75) muốn chỉ người trong danh sách mới đăng ký được: ở "Thêm Học Viên" tích ô <b>"Chỉ người trong danh sách mới được đăng ký lớp này"</b> (tự tích khi up file). Lớp cũ thì tích ô này rồi xác nhận, không cần chọn thêm ai.' },
      { role: 'Quản lý đào tạo', text: '(33.75) học viên đăng ký nhầm: mở "👥 Kết Quả", bấm <b>"Loại Khỏi Lớp"</b> và ghi lý do. Học viên nhận thông báo; người đã hoàn thành thì không loại được. Đầu màn này có tỷ lệ hoàn thành của lớp.' },
      { role: 'Học viên', text: '(v33.88) bài test không đạt: vào tab <b>📝 Đăng Ký Của Tôi</b> → bấm <b>"📝 Làm Lại Bài Test"</b>. Làm lại được đến khi đạt, không phải xem lại tài liệu. Kết quả ghi theo lần làm gần nhất, các lần trước vẫn được lưu.' },
      { role: 'Học viên', text: 'muốn huỷ đăng ký (chỉ khi đăng ký đang ở trạng thái "Đã đăng ký", chưa có kết quả): vào tab <b>📝 Đăng Ký Của Tôi</b> → bấm <b>"Huỷ Đăng Ký"</b> → nhập lý do (không bắt buộc) — nếu là Admin thì huỷ có hiệu lực NGAY; người thường thì chỉ tạo 1 yêu cầu huỷ đang chờ duyệt (chỉ gửi được 1 yêu cầu/lượt, gửi lần 2 khi lần trước còn treo sẽ bị chặn).' },
      { role: 'Nhân Sự phụ trách đào tạo/Admin', text: 'duyệt yêu cầu huỷ: vào tab <b>🏫 Lớp Học</b> → khối <b>"⏳ Yêu Cầu Huỷ Đăng Ký Đang Chờ Duyệt"</b> (đầu tab, hiện đủ mọi lớp) → bấm <b>"Duyệt Huỷ"</b> để đồng ý (chuyển đăng ký sang "Đã huỷ") — nút này CHỈ dành cho quyền quản lý đào tạo/Admin, giảng viên phụ trách lớp KHÔNG thấy/bấm được dù đang quản lý đúng lớp đó.' },
    ],
    footer: { left: [
      { label: 'Excel kết quả có Mã Nhân Viên (12/2026)', text: 'file xuất kết quả học viên có cột Mã Nhân Viên, áp dụng cho cả lớp đã kết thúc trước đây.' },
      { label: 'Quét mã để vào bài', text: 'học viên quét mã QR để vào thẳng màn "Đăng Ký Của Tôi" và mở luôn bài làm, không cần dò tìm qua nhiều menu trên điện thoại.' },
      { label: 'Giảng Viên theo từng lớp', text: 'lớp Offline gán riêng 1 giảng viên — người này chỉ quản lý/chấm được đúng lớp mình được gán, khác người quản lý đào tạo chung (quản lý được mọi lớp).' },
      { label: 'Huỷ Đăng Ký → Duyệt Huỷ (9/2026)', text: 'học viên tự gửi KHÔNG còn huỷ có hiệu lực ngay — chỉ tạo 1 yêu cầu chờ Nhân Sự phụ trách đào tạo (quyền quản lý đào tạo) hoặc Admin duyệt mới thật sự chuyển sang "Đã huỷ" (tránh học viên tự ý bỏ lớp giữa chừng phá vỡ sĩ số/kế hoạch mà không ai hay biết). Admin tự huỷ (hộ ai đó hoặc của chính mình) vẫn có hiệu lực NGAY như trước. Người duyệt cũng có thể "Từ chối" để gỡ yêu cầu treo mà không huỷ đăng ký.' },
      { label: 'Duyệt Huỷ KHÔNG còn xoá mất kết quả đã thi (v23.68)', text: 'nếu học viên ĐÃ CÓ kết quả (Đạt/Không đạt) cho đúng lớp đó trước khi yêu cầu huỷ được xử lý (VD tự động chấm xong ngay sau khi gửi yêu cầu), nút "Duyệt Huỷ" bị CHẶN hẳn (báo lỗi rõ, gợi ý dùng "Từ chối" để gỡ yêu cầu treo thay vì huỷ) — trước đây duyệt huỷ trong tình huống này sẽ đè thẳng kết quả ĐẠT đã thi thành "Đã huỷ", kéo theo mất luôn điều kiện "Đạt" dùng để tính Lộ Trình Thăng Tiến/Tân Binh mà không có cách nào khôi phục lại.' },
    ], right: [
      { label: 'Nhập câu hỏi hàng loạt', text: 'có thể tải file mẫu để nhập nhiều câu hỏi cùng lúc thay vì tạo tay từng câu.' },
      { label: 'Gợi ý học viên chưa hoàn thành', text: 'khi mở "Thêm Học Viên" cho 1 lớp mới, hệ thống tự gợi ý những học viên KHÔNG ĐẠT (chưa từng đạt) ở các lớp khác CÙNG Chương Trình, để dễ thêm lại vào đợt tổ chức lại — tài khoản đã khoá không được gợi ý.' },
    ] },
  },
  programs: {
    desc: 'Chương Trình là khung nội dung tái sử dụng được cho nhiều Lớp Học khác nhau (VD "Đào tạo Quản lý ca" mở nhiều đợt/lớp theo thời gian).',
    flow: { ariaLabel: 'Quy trình Chương Trình', chain: [
      { label: 'Tạo chương trình', sub: 'Mục tiêu, nội dung khung' },
      { label: 'Gắn tài liệu + câu hỏi', sub: 'Từ Kho Tài Liệu / Ngân Hàng Câu Hỏi' },
      { label: 'Mở lớp theo chương trình', sub: 'Tái sử dụng nhiều lần', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản lý đào tạo', text: 'vào tab <b>🎓 Chương Trình</b> → điền Tên Chương Trình + mục tiêu/nội dung khung → lưu. Từ 10/2026 (theo yêu cầu BP Đào Tạo), Chương Trình LUÔN do BP Đào Tạo tự tạo thủ công ở đây — Nhập Kế Hoạch Đào Tạo từ Excel KHÔNG còn tự tạo thêm Chương Trình nữa (xem mục "📋 Kế Hoạch Đào Tạo").' },
      { text: 'Gõ sai tên/loại đào tạo? Bấm <b>"Sửa"</b> ngay trên dòng chương trình đó (10/2026) — sửa tại chỗ, KHÔNG cần xoá tạo lại (xoá-tạo-lại sẽ đổi id, phá liên kết với mọi Lớp Học/Tài Liệu/Kế Hoạch đã gắn chương trình này).' },
      { text: 'Gắn tài liệu và câu hỏi có sẵn vào Chương Trình khi tạo Tài Liệu (tab Kho Tài Liệu) hoặc tạo Lớp Học (tab Lớp Học) — chọn đúng Chương Trình này ở ô "Chương Trình".' },
      { text: 'Xem nhanh tài liệu đã gắn: bấm <b>"📄 Xem Tài Liệu"</b> ngay trên thẻ Chương Trình (10/2026, chỉ hiện khi đã có ít nhất 1 tài liệu gắn đúng chương trình đó) — mở modal liệt kê, không cần sang hẳn tab Kho Tài Liệu rồi tự lọc.' },
      { text: 'Mở nhiều lớp tái sử dụng cùng 1 Chương Trình: tạo Lớp Học mới, chọn lại đúng Chương Trình đã có ở ô "Chương Trình" thay vì để trống.' },
      { role: 'Quản lý đào tạo', text: 'gán Chương Trình vào Kế Hoạch Đào Tạo theo tháng: ở tab <b>📋 Kế Hoạch Đào Tạo</b>, chọn Chương Trình đã tạo ở đây vào ô "Chương Trình (tuỳ chọn)" của từng dòng kế hoạch — hoàn toàn thủ công, không còn tự gán khi nhập Excel.' },
    ],
    footer: { left: [], right: [] },
  },
  plans: {
    desc: 'Kế hoạch đào tạo theo năm/quý — liệt kê các chương trình dự kiến mở, có thể import từ file có sẵn thay vì nhập tay từng dòng. Từ 10/2026 (theo yêu cầu BP Đào Tạo), mỗi dòng kế hoạch còn có thêm khối "📝 Ghi Nhận Thực Tế" (điền tay SAU khi đã tổ chức đào tạo) để lưu lại Giảng Viên/Chức Danh/Ngày Tổ Chức/Thời Gian Đào Tạo/Số Người Tham Gia Thực Tế/Điểm Đánh Giá Giảng Viên.',
    flow: { ariaLabel: 'Quy trình Kế Hoạch Đào Tạo', chain: [
      { label: 'Lập kế hoạch', sub: 'Theo năm/quý' },
      { label: 'Import / nhập tay', sub: 'Danh sách chương trình dự kiến' },
      { label: 'Tổ chức xong → Ghi Nhận Thực Tế', sub: 'Giảng viên/Ngày/Thời gian/SL tham gia/Điểm đánh giá' },
      { label: 'Theo dõi thực hiện', sub: 'Đối chiếu lớp đã mở thực tế', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản lý đào tạo', text: 'vào tab <b>📋 Kế Hoạch Đào Tạo</b> → điền Tháng, Chương Trình/Đơn Vị/Đối Tượng, Số Lớp/Số Học Viên/Số Giờ Dự Kiến → lưu; hoặc nhập hàng loạt từ file có sẵn thay vì gõ tay từng dòng.' },
      { text: 'Nhập hàng loạt từ Excel: bấm <b>"⬇️ Tải Mẫu Excel"</b>, điền cột "Chương Trình" bằng đúng TÊN đã có trong danh mục (không bắt buộc) rồi chọn file ở ô nhập — dòng nào tên Chương Trình chưa có trong danh mục vẫn hiện <b>"✅ Hợp lệ"</b> (chỉ ghi chú <b>"ℹ️ Chưa có trong danh mục — vẫn nhập được"</b>, KHÔNG bị chặn nhập), chỉ courseId để trống chứ KHÔNG còn tự tạo thêm Chương Trình mới nữa (10/2026 — BP Đào Tạo tự tạo Chương Trình trước ở tab Chương Trình rồi gán tay).' },
      { role: 'Quản lý đào tạo', text: 'SAU KHI đã tổ chức xong 1 đợt đào tạo: bấm <b>"Sửa"</b> trên đúng dòng kế hoạch đó → điền khối <b>"📝 Ghi Nhận Thực Tế"</b> (Giảng Viên Đào Tạo, Chức Danh, Ngày Tổ Chức Đào Tạo, Thời Gian Đào Tạo, Số Lượng Tham Gia Thực Tế, Đánh Giá Giảng Viên theo thang điểm 10) → lưu lại — toàn bộ 6 field này đều tuỳ chọn, điền được bất cứ lúc nào.' },
      { text: 'Đối chiếu thực tế: xem danh sách Lớp Học đã mở thực sự (tab Lớp Học) so với kế hoạch đã lập, hoặc xem khối "🎯 Theo Dõi Thực Hiện" ngay bên dưới danh sách kế hoạch.' },
      { role: 'Quản lý đào tạo', text: '(33.77) báo cáo nhắc còn lớp Online chưa khai giờ: bấm <b>"Khai giờ học"</b> ở Theo Dõi Thực Hiện hoặc Báo Cáo Năm → nhập số giờ cho từng lớp, kể cả lớp đã đóng → <b>Lưu</b>. Lớp chưa khai tính 0 giờ.' },
      { role: 'Quản lý đào tạo', text: 'cần báo cáo đầy đủ theo đúng mẫu Excel BP Đào Tạo đang dùng (5 sheet: Data chi tiết/Báo cáo/Báo cáo Tân binh/Báo cáo tổng hợp/Báo cáo Giảng viên nội bộ): kéo xuống cuối tab, khối "📑 Báo Cáo Đào Tạo Tổng Hợp (Theo Năm)" → chọn Năm → bấm <b>"📑 Xuất Báo Cáo Đào Tạo (5 Sheet)"</b> — tính trực tiếp từ Lớp Học/Đăng Ký/Kế Hoạch/Đào Tạo Tân Binh thật trong năm đã chọn, không cần tự tổng hợp tay.' },
    ],
    footer: { left: [
      { label: 'Cột "Giảng Viên Đào Tạo" thay cho "Đơn Vị" (10/2026)', text: 'Danh Sách Kế Hoạch Đào Tạo giờ hiện tên Giảng Viên ở cột đầu (điền ở khối Ghi Nhận Thực Tế) — Đơn Vị đã chọn lúc lập kế hoạch vẫn giữ nguyên, chỉ lùi xuống hiện như ghi chú phụ dưới tên giảng viên.' },
      { label: 'Báo Cáo Đào Tạo Tổng Hợp (11/2026) KHÁC Dashboard/Theo Dõi Thực Hiện ở trên', text: '5-sheet này đọc TRỰC TIẾP Lớp Học/Đăng Ký/Bài Test (không phải khối "Ghi Nhận Thực Tế" nhập tay) — riêng "Số lớp dự kiến theo kế hoạch" (sheet Báo cáo tổng hợp) và cả sheet Báo Cáo Giảng Viên Nội Bộ vẫn lấy từ Kế Hoạch Đào Tạo đã lập. Sheet "Báo cáo Tân binh" tính theo NGƯỜI/giai đoạn (dựa Đào Tạo Tân Binh, tab 🆕), khác hẳn file mẫu gốc (vốn tính theo tuần/lớp) — đổi đơn vị báo cáo theo đúng yêu cầu người dùng, không phải thiếu sót.' },
    ], right: [
      { label: 'Khối "Theo Giảng Viên / Chức Danh / Đơn Vị" (10/2026)', text: 'thay cho khối "Theo Đơn Vị" cũ ở phần Theo Dõi Thực Hiện — gộp theo đúng 3 field Giảng Viên+Chức Danh+Đơn Vị, kèm 2 cột riêng SL Tham Gia Thực Tế (cộng dồn) và Điểm Đánh Giá Giảng Viên (trung bình, bỏ qua dòng chưa chấm).' },
      { label: '"Đối Tượng Tham Gia" mới ở Lớp Học (11/2026)', text: 'thêm field tuỳ chọn khi tạo/sửa Lớp Học (VD "CBNV mới") — chỉ phục vụ hiển thị đúng cột "Đối Tượng" trong Báo Cáo Đào Tạo Tổng Hợp, không ảnh hưởng gì tới quyền đăng ký/Danh Sách Được Mời của lớp.' },
    ] },
  },
  docs: {
    desc: 'Kho tài liệu đào tạo dùng chung — tài liệu được gắn vào Chương Trình/Lớp Học, có theo dõi tiến độ đọc/xem của từng học viên.',
    flow: { ariaLabel: 'Quy trình Kho Tài Liệu Đào Tạo', chain: [
      { label: 'Tải tài liệu lên', sub: 'Gắn vào chương trình' },
      { label: 'Học viên xem', sub: 'Theo dõi tiến độ đọc', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản lý đào tạo', text: 'vào tab <b>📁 Kho Tài Liệu</b> → điền Tên Tài Liệu, chọn Loại Tài Liệu (VIDEO/IMAGE/PDF/DOCUMENT), tick "Bắt buộc xem" nếu cần, chọn Chương Trình (tuỳ chọn) → tải file hoặc dán link → lưu.' },
      { text: 'Gõ sai tên/loại đào tạo? Bấm <b>"Sửa"</b> ngay trên dòng tài liệu đó (10/2026) để sửa metadata (tên/loại đào tạo/Bắt Buộc/Chương Trình + link-thời lượng nếu là Video) — KHÔNG đổi được loại tài liệu/tệp đã tải (muốn thay tệp/video khác hẳn vẫn phải Xoá rồi Thêm lại).' },
      { text: 'Gắn tài liệu này vào 1 lớp cụ thể: khi tạo/sửa Lớp Học, chọn tài liệu ở ô "Giáo Trình Đọc Bắt Buộc" (tick từng tài liệu).' },
      { role: 'Học viên', text: 'mở lớp qua "📚 Vào Lớp Học" → xem từng tài liệu bắt buộc — hệ thống tự theo dõi tiến độ đọc/xem (video/PDF theo % đã xem).' },
    ],
    footer: { left: [], right: [] },
  },
  bank: {
    desc: 'Ngân hàng câu hỏi dùng chung cho nhiều bài kiểm tra — câu hỏi trắc nghiệm (tự chấm) hoặc tự luận (chấm tay), nhập được hàng loạt qua file mẫu.',
    flow: { ariaLabel: 'Quy trình Ngân Hàng Câu Hỏi', chain: [
      { label: 'Soạn câu hỏi', sub: 'Trắc nghiệm hoặc tự luận' },
      { label: 'Gắn vào bài kiểm tra', sub: 'Của 1 hoặc nhiều lớp', kind: 'approved' },
    ] },
    steps: [
      { role: 'Quản lý đào tạo', text: 'vào tab <b>🧪 Ngân Hàng Câu Hỏi</b> → điền Tiêu Đề bài test, Điểm Đạt Yêu Cầu → thêm từng câu hỏi (SINGLE/MULTI/ESSAY/IMAGE_DRAG_DROP) kèm đáp án đúng → lưu. Có thể tải file mẫu để nhập hàng loạt câu hỏi SINGLE/MULTI thay vì tạo tay từng câu (ESSAY/IMAGE_DRAG_DROP chỉ tạo được qua giao diện).' },
      { text: 'Sửa 1 câu hỏi/đáp án sai sau khi đã lưu? Bấm <b>"Sửa"</b> ngay trên dòng bài test đó (10/2026) — Test Builder tự nạp lại đúng toàn bộ câu hỏi hiện có để sửa tại chỗ, KHÔNG cần xoá tạo lại cả bài (xoá-tạo-lại sẽ đổi id, phá liên kết trainingClasses đang gán bài test này). Nếu bài test ĐÃ CÓ học viên nộp bài: vẫn sửa được chữ (nội dung câu hỏi/đáp án) và ảnh minh hoạ bình thường, nhưng hệ thống CHẶN nếu thay đổi làm sai lệch điểm đã chấm (đổi số lượng câu hỏi, loại câu hỏi, điểm số, số lượng đáp án, hoặc đáp án đúng của bất kỳ câu nào) — báo lỗi rõ ràng nếu bị chặn.' },
      { text: 'Gắn bài test vào 1 lớp cụ thể: khi tạo/sửa Lớp Học, chọn bài test ở ô "Bài Test Gán Cho Lớp".' },
      { role: 'Giảng viên', text: 'nếu bài test có câu Nghị Luận, vào mục "📝 Cần Chấm Nghị Luận" ngay trong tab này để chấm tay sau khi học viên nộp bài.' },
    ],
    footer: { left: [], right: [] },
  },
  newhire: {
    desc: 'Lộ Trình Tân Binh — khác Lộ Trình Thăng Tiến ở chỗ áp dụng riêng cho nhân viên mới: nội dung 3 giai đoạn do người quản lý nhập tay, Giai đoạn 1 có thể gắn một Lớp Học để lấy điểm bài test. Nhân Sự đánh giá Giai đoạn 1 và 2, giám đốc siêu thị đánh giá Giai đoạn 3, kết thúc bằng cấp chứng chỉ.',
    flow: { ariaLabel: 'Quy trình Lộ Trình Tân Binh', chain: [
      { label: 'Phân công lộ trình', sub: 'Gán 1 lộ trình cho nhân viên mới' },
      { label: 'Theo dõi thực tế', sub: 'Giai đoạn 1/2, xem điểm lớp học nếu có gắn' },
      { label: 'Đánh giá cuối kỳ', sub: '', kind: 'decision' },
      { label: 'Cấp Chứng Chỉ', sub: 'Hoàn tất lộ trình tân binh', kind: 'approved' },
    ], decision: { atIndex: 2, approveLabel: 'Đạt', rejectLabel: 'Chưa đạt', rejectBox: { label: 'Theo dõi tiếp', sub: 'Chưa đủ điều kiện' }, loopBackToIndex: 1, loopBackLabel: 'Tiếp tục theo dõi' } },
    steps: [
      { role: 'Quản lý đào tạo', text: 'vào tab <b>🆕 Đào Tạo Tân Binh</b> → khối "🆕 Quản Lý Lộ Trình" → điền Tên Lộ Trình, gõ tay Nội Dung Bắt Buộc Giai Đoạn 1 (Ngày 1-7) và Giai Đoạn 2 (Ngày 8-21), nhập Tiêu Chí Đánh Giá Giai Đoạn 3 (Ngày 59) → tick tài liệu đính kèm cho Giai đoạn 1 và 2, chọn <b>Lớp Học Tham Chiếu Giai Đoạn 1</b> nếu có → bấm <b>"Tạo Lộ Trình"</b>. Từ 10/2026 cả 3 giai đoạn đều là văn bản tự do, không còn chọn Chương Trình nào (tránh danh mục Chương Trình bị "Nhập Kế Hoạch Đào Tạo từ Excel" tự đẩy thêm lựa chọn không liên quan).' },
      { role: 'Quản lý đào tạo', text: 'khối "📋 Phân Công Lộ Trình Cho Nhân Viên Mới" → gõ tìm Nhân Viên, chọn Lộ Trình → bấm <b>"Phân Công"</b>. Lộ trình có gắn Lớp Học Tham Chiếu thì học viên vào lớp đó được <b>tự phân công</b> ngay lúc đăng ký hoặc được thêm vào lớp (tài khoản ở Quản Lý Người Dùng phải có Ngày Vào Làm Việc). Người đã ở trong lớp từ trước khi gắn lớp vào lộ trình thì phân công tay.' },
      { role: 'Nhân viên mới', text: 'tự thực hiện đúng nội dung Giai đoạn 1/2 đã ghi trong lộ trình ngoài thực tế; lộ trình có gắn lớp thì học và làm bài test ở lớp đó.' },
      { role: 'Nhân Sự', text: 'lộ trình có gắn lớp: xem điểm bài test hiện ngay tại dòng nhân viên rồi bấm <b>"✅ Hoàn Thành"</b> hoặc <b>"❌ Không Hoàn Thành"</b> cho Giai đoạn 1 (Không Hoàn Thành thì đánh giá lại được). Lộ trình không gắn lớp: bấm <b>"Xác Nhận"</b>. Giai đoạn 1 xong mới xác nhận được Giai đoạn 2. Giai đoạn 3 do người có quyền đánh giá ở đúng siêu thị của nhân viên (thường là giám đốc siêu thị) đánh giá theo tiêu chí đã khai.' },
      { role: 'Giám đốc siêu thị', text: 'nếu Giai đoạn 3 đã chấm <b>Không Đạt</b> mà nhân viên sau đó đã cải thiện (hoặc chấm nhầm): khối "Đánh Giá Giai Đoạn 3" hiện lại hồ sơ đó với 2 nút <b>"🔄 Đánh Giá Lại: Đạt / Không Đạt"</b> — bắt buộc nhập lý do, kết quả cũ được lưu vào lịch sử đánh giá. Hồ sơ đã cấp chứng chỉ thì không đánh giá lại được nữa.' },
    ],
    footer: { left: [
      { label: 'Khác Onboarding của Nhân Sự', text: 'đây là lộ trình HỌC (nội dung nhập tay), khác Onboarding/Offboarding (Nhân Sự) vốn là các việc hành chính theo mốc thời gian — 2 quy trình độc lập, không tự động liên kết với nhau.' },
    ], right: [
      { label: 'Không xoá phân công cũ', text: 'xoá 1 lộ trình khỏi danh mục không xoá dữ liệu phân công đã gán cho nhân viên trước đó — giữ nguyên lịch sử học tập.' },
    ] },
  },
  career: {
    desc: 'Lộ trình thăng tiến theo từng bậc tuần tự — mỗi bậc khoá cho tới khi đạt điều kiện bậc trước, không nhảy cóc bậc.',
    flow: { ariaLabel: 'Quy trình Lộ Trình Thăng Tiến', chain: [
      { label: 'Bậc 1', sub: 'Điều kiện khởi điểm' },
      { label: 'Bậc 2', sub: 'Khoá tới khi đạt Bậc 1', kind: 'decision' },
      { label: 'Bậc 3', sub: 'Khoá tới khi đạt Bậc 2', kind: 'approved' },
    ], decision: { atIndex: 1, approveLabel: 'Đạt', rejectLabel: 'Chưa đạt', rejectBox: { label: 'Giữ nguyên bậc', sub: 'Chưa mở khoá bậc kế' }, loopBackToIndex: 0, loopBackLabel: 'Tiếp tục tích luỹ' } },
    steps: [
      { role: 'Quản lý đào tạo', text: 'vào tab <b>🪜 Lộ Trình Thăng Tiến</b> → bấm "+ Thêm Cấp Bậc" cho từng bậc theo đúng thứ tự thăng tiến, mỗi bậc chọn ít nhất 1 Chương Trình bắt buộc (tick từng chương trình) → điền Tên Lộ Trình, Chức Danh Mục Tiêu (tuỳ chọn) → bấm <b>"Tạo Lộ Trình"</b>.' },
      { text: 'Nhân viên học và hoàn thành các lớp thuộc Chương Trình của từng bậc — chỉ xác nhận được bậc sau khi bậc liền trước đã được xác nhận Đạt, không nhảy cóc bậc.' },
      { role: 'Quản lý đào tạo', text: 'xác nhận nhầm người/nhầm cấp: gõ lại username đó vào ô tra cứu ngay trên lộ trình → bấm <b>"↩️ Thu Hồi Xác Nhận Cấp N"</b> (chỉ thu hồi được mốc CAO NHẤT đã xác nhận — muốn thu hồi cấp dưới thì thu hồi cấp trên trước). Sau khi thu hồi có thể xác nhận lại bình thường.' },
    ],
    footer: { left: [
      { label: 'Khoá tuần tự', text: 'mỗi bậc chỉ mở khi bậc liền trước đã đạt — không thể đăng ký thẳng lên bậc cao hơn để "đi tắt".' },
    ], right: [] },
  },
};

let nvActiveKey = 'doc';
let nvActiveDaotaoArea = 'overview';
// 'business' = tab Nghiệp Vụ (NGHIEP_VU_NAV/NGHIEP_VU_DOCS, mọi tài khoản đã đăng nhập, gác theo
// canViewNVItem() như cũ); 'system' = tab Hệ Thống (SYSTEM_NAV/SYSTEM_DOCS, CHỈ admin — xem
// nvCanSeeSystemSection()). Theo yêu cầu người dùng (9/2026): tách module "Nghiệp Vụ" cũ thành 2 khu
// vực điều hướng dạng tab, đổi tên module cha thành "Hướng Dẫn" (index.html), giữ NGUYÊN mọi id/
// data-op/tên hàm nội bộ liên quan tới "nghiepVu"/"NghiepVu" để giảm rủi ro/diff.
let nvActiveSection = 'business';

// Khu Hệ Thống lộ chi tiết cấu hình/hạ tầng (phân quyền, danh mục, quy trình, tệp, log, email, API đối
// tác ngoài...) — CHỈ admin xem được, KHÔNG áp dụng 2 cơ chế mở rộng nghiepVuViewAll/nghiepVuExtraKeys
// (kế thừa đúng nguyên tắc trước đây của NV_ADMIN_ONLY_KEYS cho riêng "systemArchitecture", nay áp dụng
// cho CẢ khu vực mới thay vì gác từng key lẻ).
function nvCanSeeSystemSection() {
  return !!(currentUser && currentUser.perms?.admin);
}

function setNVActiveSection(section) {
  if (section === 'system' && !nvCanSeeSystemSection()) return;
  if (section !== 'business' && section !== 'system') return;
  nvActiveSection = section;
  nvActiveKey = null;
  renderNghiepVuModule();
}

function setNVActiveKey(key) {
  nvActiveKey = key;
  renderNghiepVuModule();
}

function setNVDaotaoArea(areaKey) {
  nvActiveDaotaoArea = areaKey;
  renderNghiepVuContent();
}

// PHÁT HIỆN theo yêu cầu người dùng (10/2026): mỗi mục Nghiệp Vụ chỉ hiện cho người ĐÃ có đúng quyền
// vào module THẬT tương ứng — tái dùng lại chính các hàm canAccessXModule()/hasModuleAccess() đã có
// (core.js), KHÔNG tạo lớp quyền song song mới. "daotao" mượn quyền module "internal" (Đào Tạo là nội
// dung con của Truyền Thông Nội Bộ, không phải module/tab riêng); "itPriceApproval" mượn quyền module
// "itSupport" (cùng 1 module thật, 2 nghiệp vụ con). Tên hàm ghi dạng STRING (tra qua window[...]) thay
// vì tham chiếu thẳng để không phụ thuộc thứ tự nạp file core.js/module-nghiepvu.js.
const NV_KEY_ACCESS_FN = {
  doc: 'canAccessDocModule', submission: 'canAccessSubmissionModule', contract: 'canAccessContractModule',
  // 3 mục con của module "internal" dùng CHUNG 1 điều kiện quyền xem (canAccessInternalModule) — quyền
  // ĐĂNG bài/đăng tin mới khác nhau theo từng loại, nhưng đó không phải điều kiện đọc tài liệu.
  daotao: 'canAccessInternalModule', internalPosts: 'canAccessInternalModule', recruitment: 'canAccessInternalModule',
  minutes: 'canAccessMeetingMinutesModule', task: 'canAccessTaskModule', periodicReport: 'canAccessPeriodicReportModule',
  meeting: 'canAccessMeetingModule', car: 'canAccessCarModule', vpp: 'canAccessVppModule', uniform: 'canAccessUniformModule', license: 'canAccessLicenseModule',
  office: 'canAccessOfficeModule', budget: 'canAccessBudgetModule',
  vanHanh: 'canAccessOperationModule', checklist: 'canAccessChecklistModule',
  // LỖI ĐÃ VÁ (11/2026, người dùng báo "Kiểm Soát Hàng Hóa" không hiện trong Hướng Dẫn dù đã yêu cầu
  // cập nhật tài liệu): nav entry 'vanHanhShelf' được thêm vào NGHIEP_VU_NAV từ v28.41 (và đã có đủ nội
  // dung NGHIEP_VU_DOCS) nhưng QUÊN nối vào đây — canViewNVItem() fail-closed nên mục này ẩn với MỌI
  // tài khoản (kể cả admin) từ lúc thêm tới giờ. Dùng canViewShelfReportClient() (core.js) — cùng điều
  // kiện THẬT đang gác nút tắt sidebar thiệt btnVanHanhShelfNav (applyPermsToUI(), core.js ~10351:
  // admin || shelfRecordCreate || shelfLocationManage || shelfReportView.all/.depts || shelfReportViewAll
  // cũ), không tự nghĩ ra điều kiện mới.
  vanHanhShelf: 'canViewShelfReportClient',
  // Kiểm Kê (📋, 12/2026) — module TOP-LEVEL riêng ở sidebar (PROMOTE khỏi Vận Hành), dùng ĐÚNG hàm mới
  // tách riêng canAccessStocktakeModule() (core.js) đang gác chính nút sidebar/tab "📋 Kiểm Kê" thật —
  // KHÔNG còn dùng canAccessOperationModule() như lúc còn sống bên trong Vận Hành. KHÔNG được bỏ sót mục
  // này (xem 2 LỖI ĐÃ VÁ ngay trên — vanHanhShelf/muaHang từng bị ẩn hẳn/hiện tràn do quên nối vào
  // NV_KEY_ACCESS_FN).
  kiemKe: 'canAccessStocktakeModule',
  orgChart: 'canAccessOrgChartModule', hrLifecycle: 'canAccessHrLifecycleModule', hrProfile: 'canAccessHrProfileModule',
  hrContract: 'canAccessHrContractModule', hrReport: 'hrpfCanViewReports', hrAudit: 'canAccessHrAuditModule', hrAttendance: 'canAccessHrAttendanceModule',
  hrPayroll: 'canAccessHrPayrollModule', kpiReview: 'canAccessKpiReviewModule', hr: 'canAccessHrModule',
  // itPriceApproval: KHÔNG còn dùng thẳng canAccessItSupportModule() — form tạo đề xuất đã chuyển sang
  // Mua Hàng (Bán Lẻ)/Vận Hành (Bán Buôn) (10/2026, "Item 2" golive), xem canViewItPriceApprovalNVDoc()
  // (core.js) OR cả 3 module đích.
  itSupport: 'canAccessItSupportModule', itPriceApproval: 'canViewItPriceApprovalNVDoc',
  // LỖI ĐÃ VÁ (rà soát chuyên sâu theo yêu cầu người dùng, 9/2026): mục "muaHang" (Mua Hàng > BAS) thiếu
  // hẳn entry ở đây — canViewNVItem() bên dưới fallback về `true` (hiện MẶC ĐỊNH cho MỌI người) khi
  // không tìm thấy hàm tương ứng, nên ai cũng xem được tài liệu nghiệp vụ BAS dù không có bất kỳ quyền
  // Mua Hàng nào (rebateTermManage/rebateTermActivate/rebateViewReport/rebateReconcile/rebateApprove).
  // canAccessPurchasingModule() (core.js) đã có sẵn đúng logic gộp cả 5 quyền đó, chỉ cần nối vào.
  muaHang: 'canAccessPurchasingModule',
  // 3 màn dùng chung (10/2026): nối ĐÚNG hàm quyền thật đang gác chính màn đó — "approvalHub" dùng
  // canAccessApprovalHub() (KHÔNG có hậu tố "Module" như các hàm khác, đừng gõ nhầm), "reports" dùng
  // canAccessReportsModule(). Riêng "profile" (Hồ Sơ Cá Nhân) mở cho MỌI tài khoản đăng nhập, không có
  // hàm quyền riêng nào — mượn canAccessNghiepVuModule() (điều kiện vào chính màn 📘 Hướng Dẫn này) thay
  // vì để trống, vì canViewNVItem() fail-CLOSED sẽ ẩn hẳn mục nếu không có ánh xạ.
  approvalHub: 'canAccessApprovalHub', reports: 'canAccessReportsModule', profile: 'canAccessNghiepVuModule',
};

// Quyền admin-grant riêng (checkbox "Xem Toàn Bộ Mục Nghiệp Vụ", xem systemSection.html mục 24) bỏ qua
// toàn bộ giới hạn dưới đây; user.nghiepVuExtraKeys (mảng key, sanitize ở routes/data.js) mở thêm TỪNG
// mục cụ thể ngoài phạm vi quyền module hiện có, không cần bật cả quyền module thật tương ứng.
function canViewNVItem(key) {
  if (!currentUser) return false;
  if (currentUser.perms?.nghiepVuViewAll) return true;
  if ((currentUser.nghiepVuExtraKeys || []).includes(key)) return true;
  // LỖI ĐÃ VÁ (rà soát chuyên sâu theo yêu cầu người dùng, 9/2026): trước đây fallback về `true` (hiện
  // MẶC ĐỊNH cho mọi người) khi key KHÔNG có trong NV_KEY_ACCESS_FN — đúng nguyên nhân khiến mục
  // "muaHang" (Mua Hàng > BAS) lọt qua mọi giới hạn quyền suốt từ lúc thêm module. Tất cả 26/26 hàm
  // trong NV_KEY_ACCESS_FN đều định nghĩa ở core.js (luôn nạp sẵn, không lazy-load) nên không có lý do
  // hợp lệ nào để 1 key thiếu ánh xạ vẫn hiện được — đổi fallback về `false` (fail-closed): thêm module
  // mới vào NGHIEP_VU_NAV mà QUÊN nối NV_KEY_ACCESS_FN giờ sẽ ẨN mục đó (an toàn, dễ phát hiện ngay khi
  // test) thay vì ÂM THẦM lộ cho mọi người (nguy hiểm, khó phát hiện).
  const fn = window[NV_KEY_ACCESS_FN[key]];
  return typeof fn === 'function' ? !!fn(currentUser) : false;
}

function visibleNVGroups() {
  return NGHIEP_VU_NAV
    .map(g => ({ group: g.group, items: g.items.filter(it => canViewNVItem(it.key)) }))
    .filter(g => g.items.length > 0);
}

// Khu Hệ Thống không có cơ chế gác từng key riêng (khác NGHIEP_VU_NAV) — cả khu đã bị chặn ở mức
// section bởi nvCanSeeSystemSection() (renderNghiepVuModule()/setNVActiveSection()), nên hễ qua được
// bước đó thì hiện toàn bộ SYSTEM_NAV.
function visibleSystemGroups() {
  if (!nvCanSeeSystemSection()) return [];
  return SYSTEM_NAV.filter(g => g.items.length > 0);
}

function nvFindItem(key) {
  const nav = nvActiveSection === 'system' ? SYSTEM_NAV : NGHIEP_VU_NAV;
  for (const g of nav) {
    const it = g.items.find(i => i.key === key);
    if (it) return { group: g.group, item: it };
  }
  return null;
}

function renderNghiepVuModule() {
  const root = document.getElementById('nghiepVuRoot');
  if (!root) return;

  // Không còn quyền admin (VD chuyển tài khoản ngay trong phiên) mà đang đứng ở tab Hệ Thống thì trả
  // về tab Nghiệp Vụ — tránh kẹt ở tab đã mất quyền xem.
  if (nvActiveSection === 'system' && !nvCanSeeSystemSection()) nvActiveSection = 'business';

  const groups = nvActiveSection === 'system' ? visibleSystemGroups() : visibleNVGroups();
  if (!groups.some(g => g.items.some(it => it.key === nvActiveKey))) {
    nvActiveKey = groups[0]?.items[0]?.key || null;
  }

  const navHtml = groups.map(g => `
    <div class="nv-group">${escapeHtml(g.group)}</div>
    ${g.items.map(it => `
      <button type="button" class="nv-item${it.key === nvActiveKey ? ' active' : ''}" data-op="setNVActiveKey" data-arg0="${it.key}">${it.icon} ${escapeHtml(it.label)}</button>
    `).join('')}
  `).join('');

  // Tab bar Nghiệp Vụ/Hệ Thống chỉ hiện cho admin — non-admin không có gì để chuyển sang nên giữ
  // nguyên giao diện gốc (chỉ sidebar + nội dung), tránh 1 tab bar thừa chỉ có 1 lựa chọn.
  const tabsHtml = nvCanSeeSystemSection() ? `
    <div class="nv-section-tabs">
      <button type="button" class="nv-section-tab${nvActiveSection === 'business' ? ' active' : ''}" data-op="setNVActiveSection" data-arg0="business">📘 Nghiệp Vụ</button>
      <button type="button" class="nv-section-tab${nvActiveSection === 'system' ? ' active' : ''}" data-op="setNVActiveSection" data-arg0="system">⚙️ Hệ Thống</button>
    </div>
  ` : '';

  const pdfBannerHtml = nvActiveSection === 'business' ? `
    <div class="nv-pdf-banner">
      <div>
        <div class="nv-pdf-banner-title">📘 Hướng Dẫn Sử Dụng (PDF)</div>
        <div class="nv-pdf-banner-sub">Xem trực quan toàn bộ hướng dẫn dạng sách — có ảnh chụp màn hình thật cho từng module.</div>
      </div>
      <a href="/templates/huong-dan-su-dung.pdf" target="_blank" rel="noopener" class="nv-pdf-banner-btn">⬇️ Mở PDF</a>
    </div>
  ` : '';

  root.innerHTML = `
    ${tabsHtml}
    ${pdfBannerHtml}
    <div class="nv-app">
      <div class="nv-sidebar">${navHtml}</div>
      <div class="nv-main" id="nghiepVuMain"></div>
    </div>
  `;
  renderNghiepVuContent();
}

function renderNghiepVuContent() {
  const main = document.getElementById('nghiepVuMain');
  if (!main) return;
  const sectionLabel = nvActiveSection === 'system' ? 'Hệ Thống' : 'Nghiệp Vụ';
  if (!nvActiveKey) {
    main.innerHTML = `<div class="p-4 bg-gray-50 border rounded text-gray-500 text-sm">Bạn chưa có quyền xem mục nào trong ${escapeHtml(sectionLabel)}.</div>`;
    return;
  }
  const found = nvFindItem(nvActiveKey);
  if (!found) { main.innerHTML = ''; return; }
  const { group, item } = found;

  if (nvActiveSection === 'business' && item.key === 'daotao') {
    main.innerHTML = renderNghiepVuDaotao(group);
    return;
  }

  const docs = nvActiveSection === 'system' ? SYSTEM_DOCS : NGHIEP_VU_DOCS;
  const doc = docs[item.key];
  if (!doc) {
    main.innerHTML = `
      <div class="text-xs text-gray-400 mb-1">${escapeHtml(sectionLabel)} / ${escapeHtml(group)}</div>
      <h2 class="text-xl font-bold mb-3">${item.icon} ${escapeHtml(item.label)}</h2>
      <div class="p-4 bg-amber-50 border border-amber-300 rounded text-amber-800 text-sm font-bold">⚠️ Chưa có tài liệu nghiệp vụ cho mục này.</div>
    `;
    return;
  }

  main.innerHTML = `
    <div class="text-xs text-gray-400 mb-1">${escapeHtml(sectionLabel)} / ${escapeHtml(group)}</div>
    <div class="flex items-center gap-2 mb-1 flex-wrap">
      <h2 class="text-xl font-bold">${doc.icon} ${escapeHtml(doc.title)}</h2>
      ${doc.badge ? `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800">${escapeHtml(doc.badge)}</span>` : ''}
    </div>
    <div class="text-[13.5px] text-gray-600 leading-relaxed max-w-3xl mb-5">${doc.desc}</div>
    <div class="text-[13px] font-bold uppercase tracking-wide text-gray-700 mb-3 pb-1.5 border-b">${escapeHtml(doc.diagramTitle || 'Sơ đồ quy trình')}</div>
    ${doc.isCustomFlow ? (typeof window[doc.customFlowRenderer] === 'function' ? window[doc.customFlowRenderer]() : '') : renderNVFlow(doc.flow)}
    ${renderNVSteps(doc.steps)}
    <div class="nv-footer-grid">
      ${nvFooterCol('Lưu Ý Quan Trọng', doc.footer.left)}
      ${nvFooterCol('Mẹo & Quy Tắc Hay Gặp', doc.footer.right)}
    </div>
  `;
}

function renderNghiepVuDaotao(group) {
  const area = NGHIEP_VU_DAOTAO_CONTENT[nvActiveDaotaoArea];
  const pills = NGHIEP_VU_DAOTAO_AREAS.map(a => `
    <button type="button" class="nv-pill${a.key === nvActiveDaotaoArea ? ' active' : ''}" data-op="setNVDaotaoArea" data-arg0="${a.key}">${a.icon} ${escapeHtml(a.label)}</button>
  `).join('');
  const areaMeta = NGHIEP_VU_DAOTAO_AREAS.find(a => a.key === nvActiveDaotaoArea);
  const diagramTitle = area.isCustomFlow ? 'Sơ đồ quan hệ' : 'Sơ đồ quy trình';
  const diagramHtml = area.isCustomFlow ? renderNVDaotaoOverview() : renderNVFlow(area.flow);
  return `
    <div class="text-xs text-gray-400 mb-1">Nghiệp Vụ / ${escapeHtml(group)}</div>
    <div class="flex items-center gap-2 mb-1 flex-wrap">
      <h2 class="text-xl font-bold">🎓 Đào Tạo</h2>
      <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-800">${NGHIEP_VU_DAOTAO_AREAS.length} khu vực nghiệp vụ</span>
    </div>
    <div class="text-[13.5px] text-gray-600 leading-relaxed max-w-3xl mb-5">Module lớn nhất trong Truyền Thông Nội Bộ — quản lý toàn bộ vòng đời đào tạo: Chương Trình khung nội dung, Lớp Học mở theo đợt (có Giảng Viên + Học Viên), Kế Hoạch Đào Tạo theo năm, Kho Tài Liệu, Ngân Hàng Câu Hỏi dùng chung, Lộ Trình Tân Binh (nhân viên mới) và Lộ Trình Thăng Tiến (theo bậc) — xem mục "🧭 Tổng Quan" để hiểu mối liên hệ giữa các chức năng này.</div>
    <div class="nv-pill-bar">${pills}</div>
    <h3 class="text-base font-bold mb-1">${areaMeta.icon} ${escapeHtml(areaMeta.label)}</h3>
    <div class="text-[13px] text-gray-600 leading-relaxed max-w-3xl mb-4">${area.desc}</div>
    <div class="text-[13px] font-bold uppercase tracking-wide text-gray-700 mb-3 pb-1.5 border-b">${diagramTitle}</div>
    ${diagramHtml}
    ${renderNVSteps(area.steps)}
    <div class="nv-footer-grid">
      ${nvFooterCol('Lưu Ý Quan Trọng', area.footer.left)}
      ${nvFooterCol('Mẹo & Quy Tắc Hay Gặp', area.footer.right)}
    </div>
  `;
}
