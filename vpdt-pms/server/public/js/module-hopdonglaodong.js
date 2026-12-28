// module-hopdonglaodong.js — Hợp Đồng Lao Động (Đợt 2/4 module Nhân Sự, Phần D tài liệu thiết kế gốc).
// HR-only (không có tầng tự xem của nhân viên ở đợt này — xem canAccessHrContractModule() ở core.js).
// Đi qua đường CHUNG (POST /api/create/laborContracts, POST /api/records/laborContracts/:id/<action>)
// — KHÁC module-hrprofile.js (dedicated router riêng /api/hr-profile/*) vì laborContracts KHÔNG cần
// strip field theo vai trò người xem (chỉ 1 vai trò duy nhất được vào màn: hrContractManage/admin).
// HRC_CONTRACT_TYPE_LABELS ĐÃ GỘP vào laborContractTypeLabel() dùng chung (core.js, 11/2026 — danh mục
// "Loại HĐLĐ" tự cấu hình, xem defaults.js::laborContractTypes) — không định nghĩa lại map riêng ở đây
// nữa, tránh lệch nhãn với module-hrprofile.js (đã xảy ra thật: INDEFINITE lệch "Vô thời hạn"/"Không
// xác định thời hạn" giữa 2 màn trước khi gộp).
const HRC_STATUS_LABELS = {
  DRAFT: '📝 Nháp', ACTIVE: '✅ Đang hiệu lực', EXPIRED: '⌛ Hết hạn',
  TERMINATED: '⛔ Đã chấm dứt', SUPERSEDED: '🔄 Đã thay thế'
};

// Cảnh báo hợp đồng sắp/đã hết hiệu lực (9/2026, theo yêu cầu người dùng) — chỉ áp dụng cho hợp đồng
// ĐANG ACTIVE có ngày hết hạn (Vô thời hạn/DRAFT/TERMINATED/SUPERSEDED không cần cảnh báo). Ngưỡng:
// ≤7 ngày hoặc đã qua hạn = ĐỎ (khẩn cấp), ≤30 ngày = VÀNG (sắp tới), còn lại = không cảnh báo.
function hrcDaysUntilExpiry(endDate) {
  if (!endDate) return null;
  const end = new Date(endDate + 'T00:00:00');
  if (isNaN(end.getTime())) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((end - today) / 86400000);
}
// "⏰ Chỉ hiện Quá Hạn" (12/2026, theo yêu cầu người dùng: "thêm bộ lọc Quá hạn, lọc những hợp đồng đã
// quá hạn so với ngày hôm nay") — so TRỰC TIẾP endDate với hôm nay (cùng cách tính "đã qua hạn" đã dùng
// cho hrcExpiryBadgeHtml() ngay dưới, qua hrcDaysUntilExpiry()), KHÔNG dựa vào status="EXPIRED" (HR tự
// cập nhật, có thể CHƯA kịp chuyển dù ngày hết hạn thực tế đã qua — đúng tình huống thật nêu trong ảnh
// chụp người dùng gửi: 1 hợp đồng vẫn đang "📝 Nháp" dù đã có Ngày Hết Hạn). Hợp đồng "Vô thời hạn"
// (không có endDate) KHÔNG BAO GIỜ tính là quá hạn — dùng chung cho cả bảng lẫn Xuất Excel bên dưới.
function hrcIsOverdue(c) {
  if (!c.endDate) return false;
  const days = hrcDaysUntilExpiry(c.endDate);
  return days != null && days < 0;
}
function hrcExpiryBadgeHtml(c) {
  if (c.status !== 'ACTIVE' || !c.endDate) return '';
  const days = hrcDaysUntilExpiry(c.endDate);
  if (days == null) return '';
  if (days < 0) return `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700">⛔ Đã hết hạn ${Math.abs(days)} ngày</span>`;
  if (days <= 7) return `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-700">🔴 Còn ${days} ngày</span>`;
  if (days <= 30) return `<span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800">⚠️ Còn ${days} ngày</span>`;
  return '';
}

// Amendment "Giá trị cũ/mới" (9/2026, theo phản hồi người dùng: đợt trước tự đoán bằng cách "Loại thay
// đổi" có chứa chữ 'lương' hay không — KHÔNG đáng tin, vì người dùng có thể gõ Giá trị cũ/mới TRƯỚC khi
// gõ Loại thay đổi (giá trị gõ trước không được tự định dạng lại), hoặc Loại thay đổi không chứa đúng
// chữ "lương" dù vẫn là số tiền (VD "Điều chỉnh thu nhập"). Thay bằng 1 checkbox tường minh
// #hrcNewAmendmentIsMoney (mặc định BẬT — đa số phụ lục liên quan lương) — người dùng tự TẮT khi thật
// sự cần gõ chữ tự do (VD đổi chức danh/phòng ban), không đoán mò theo nội dung field khác nữa.
function toggleHrcAmendmentMoneyMode() {
  const isMoney = !!document.getElementById('hrcNewAmendmentIsMoney')?.checked;
  const oldEl = document.getElementById('hrcNewAmendmentOld');
  const newEl = document.getElementById('hrcNewAmendmentNew');
  if (!oldEl || !newEl) return;
  for (const el of [oldEl, newEl]) {
    el.classList.toggle('money-input', isMoney);
    if (isMoney) el.value = formatMoneyDisplay(el.value);
  }
  oldEl.placeholder = isMoney ? 'Giá trị cũ (đ)' : 'Giá trị cũ';
  newEl.placeholder = isMoney ? 'Giá trị mới (đ)' : 'Giá trị mới';
}

// hrcFilterPanel (MỚI, 12/2026, theo yêu cầu người dùng: "hợp đồng... thêm phần tìm kiếm loại hợp đồng
// lao động này. Tình trạng hợp đồng lao động này... cho phép thu gọn lại") — gộp 3 trường lọc hiện có
// (Mã NV/HĐ/Họ tên, Trạng Thái) + trường MỚI (Loại HĐLĐ) vào 1 panel thu gọn được, cùng khuôn
// shelfRecordRecentFilterPanel (module-vanhanh.js). Mặc định MỞ SẴN (khác các panel mới khác mặc định
// đóng) vì đây là bộ lọc ĐANG DÙNG sẵn của màn này (chuyển từ "luôn hiện" sang "thu gọn được", không phải
// bộ lọc hoàn toàn mới thêm vào màn còn gọn) — người dùng vẫn tự thu gọn lại nếu muốn.
let _hrcFilterCollapsed = false;
function applyHrcFilterPanelState() {
  const panel = document.getElementById('hrcFilterPanel');
  const btn = document.getElementById('btnToggleHrcFilter');
  if (!panel) return;
  panel.classList.toggle('hidden', _hrcFilterCollapsed);
  if (btn) btn.textContent = _hrcFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleHrcFilterPanel() {
  _hrcFilterCollapsed = !_hrcFilterCollapsed;
  applyHrcFilterPanelState();
}

function renderHrContractModule() {
  applyHrcFilterPanelState();
  // laborContractTypes (danh mục "Loại HĐLĐ" tự cấu hình, dùng chung populateLaborContractTypeSelect() —
  // CÙNG hàm đang dùng ở form Tạo/Sửa Hợp Đồng, module-hopdonglaodong.js/module-hrprofile.js) —
  // includeEmpty: true để có "-- Tất cả --" đầu danh sách, giữ lại giá trị đang chọn (nếu có) qua lần mở
  // lại tab (không reset bộ lọc chỉ vì chuyển tab đi rồi quay lại).
  populateLaborContractTypeSelect('hrcFilterContractType', document.getElementById('hrcFilterContractType')?.value || '', { includeEmpty: true });
  // populateLaborContractTypeSelect() luôn gắn nhãn "-- Chọn --" cho lựa chọn rỗng (đúng cho FORM bắt
  // buộc chọn) — đổi lại thành "-- Tất cả --" cho ĐÚNG ngữ cảnh BỘ LỌC (rỗng = không lọc theo loại).
  const ctSel = document.getElementById('hrcFilterContractType');
  if (ctSel && ctSel.options[0] && ctSel.options[0].value === '') ctSel.options[0].textContent = '-- Tất cả loại HĐ --';
  hrcDirectoryTried = false; // mở lại màn thì được thử tải danh bạ lại
  renderHrContractTable();
}

function getHrContractList() {
  return (DB.laborContracts || []).slice().sort((a, b) => (b.id || 0) - (a.id || 0));
}

// hrcEmployeeInfo() — tra Họ Tên/Chức Danh/Phòng Ban theo Mã NV từ hrcEmployeeDirectoryCache (MỚI,
// 11/2026, theo yêu cầu người dùng "Nhân Sự muốn xem Họ Tên/Chức Danh/Phòng Ban ở cả màn Hợp Đồng Lao
// Động, không chỉ Hồ Sơ Nhân Sự") — lấy đúng giá trị Chức Danh/Phòng Ban hiện tại đã resolve từ Cơ Cấu
// Tổ Chức (dept/jobTitle trên profile), KHÔNG dùng field dept snapshot tĩnh trên bản thân hợp đồng
// (laborContracts[].dept chỉ ghi 1 lần lúc tạo hợp đồng, có thể cũ nếu nhân viên đổi phòng ban sau đó).
function hrcEmployeeInfo(employeeCode) {
  const p = hrcEmployeeDirectoryCache.find(x => x.employeeCode === employeeCode);
  return { fullName: p?.fullName || '', jobTitle: p?.jobTitle || '', dept: p?.dept || '' };
}

function renderHrContractTable() {
  const kwInputEl = document.getElementById('hrcFilterEmployeeCode');
  const kw = (kwInputEl?.value || '').trim();
  const statusFilter = document.getElementById('hrcFilterStatus')?.value || '';
  const contractTypeFilter = document.getElementById('hrcFilterContractType')?.value || '';
  const overdueOnly = !!document.getElementById('hrcFilterOverdue')?.checked;
  let list = getHrContractList();
  // Nạp danh bạ Hồ Sơ Nhân Sự nếu chưa có (10/2026 dùng để tìm kiếm theo Họ Tên; MỞ RỘNG 11/2026 để LUÔN
  // hiển thị Họ Tên/Chức Danh/Phòng Ban ở bảng, không chỉ khi đang gõ tìm kiếm) — laborContracts không tự
  // lưu các field này, tra qua hrcEmployeeDirectoryCache (xem chú thích đầy đủ ở exportHrContractListToExcel()
  // cùng file).
  // Chỉ tự tải 1 lần mỗi lần mở màn: danh bạ rỗng hoặc máy chủ lỗi mà cứ render lại là gọi máy chủ liên tục không nghỉ.
  if (!hrcEmployeeDirectoryCache.length && !hrcDirectoryTried) { hrcDirectoryTried = true; loadHrcEmployeeDirectory().then(() => renderHrContractTable()); }
  if (kw) {
    const nameByCode = {};
    hrcEmployeeDirectoryCache.forEach(p => { nameByCode[p.employeeCode] = p.fullName; });
    list = list.filter(c => matchesAnyKeyword([c.employeeCode, c.code, nameByCode[c.employeeCode], ...customDataSearchValues(c.customData)], kwInputEl?._multiKeywords, kw));
  }
  if (statusFilter) list = list.filter(c => c.status === statusFilter);
  if (contractTypeFilter) list = list.filter(c => c.contractType === contractTypeFilter);
  if (overdueOnly) list = list.filter(hrcIsOverdue);

  const tbody = document.getElementById('hrcTableBody');
  const empty = document.getElementById('hrcTableEmpty');
  if (!tbody) return;
  empty.classList.toggle('hidden', list.length > 0);
  tbody.innerHTML = list.map(c => {
    const info = hrcEmployeeInfo(c.employeeCode);
    return `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2 font-mono">${escapeHtml(c.code || '')}</td>
      <td class="p-2">${escapeHtml(c.employeeCode || '')}</td>
      <td class="p-2">${escapeHtml(info.fullName)}</td>
      <td class="p-2">${escapeHtml(info.jobTitle)}</td>
      <td class="p-2">${escapeHtml(info.dept)}</td>
      <td class="p-2">${escapeHtml(laborContractTypeLabel(c.contractType))}</td>
      <td class="p-2">${escapeHtml(HRC_STATUS_LABELS[c.status] || c.status)}${c.status === 'ACTIVE' && c.endPlan?.state === 'WAIT_END' ? `<br><span class="text-[11px] text-amber-700">Nghỉ sau ${escapeHtml(formatDateVN(c.endPlan.lastDay))}</span>` : ''}</td>
      <td class="p-2">${escapeHtml(formatDateVN(c.startDate || ''))}</td>
      <td class="p-2 whitespace-nowrap">${escapeHtml(formatDateVN(c.endDate || '(Vô thời hạn)'))}${hrcExpiryBadgeHtml(c)}</td>
      <td class="p-2">
        <button type="button" data-op="openHrContractDetailModal" data-arg0="${c.id}" class="bg-teal-600 text-white px-2 py-1 rounded text-[11px] hover:bg-teal-700">Chi Tiết</button>
      </td>
    </tr>
  `;
  }).join('');
}

function onHrContractFilterChange() { renderHrContractTable(); }

// Xuất Excel (10/2026) — xuất ĐÚNG danh sách đang lọc trên màn (cùng quy ước "Xuất Excel" ở các màn
// khác: xuất đúng phần đang xem, không phải toàn bộ collection chưa lọc). Cần tra Họ Tên qua
// /api/hr-profile/employee-directory (laborContracts không tự lưu tên) — tái dùng cache đã có nếu đã
// từng mở modal "Tạo Hợp Đồng Mới", nạp mới nếu chưa có.
async function exportHrContractExcel() {
  const empCodeFilter = (document.getElementById('hrcFilterEmployeeCode')?.value || '').trim().toLowerCase();
  const statusFilter = document.getElementById('hrcFilterStatus')?.value || '';
  const contractTypeFilter = document.getElementById('hrcFilterContractType')?.value || '';
  const overdueOnly = !!document.getElementById('hrcFilterOverdue')?.checked;
  let list = getHrContractList();
  if (empCodeFilter) list = list.filter(c => (c.employeeCode || '').toLowerCase().includes(empCodeFilter));
  if (statusFilter) list = list.filter(c => c.status === statusFilter);
  if (contractTypeFilter) list = list.filter(c => c.contractType === contractTypeFilter);
  if (overdueOnly) list = list.filter(hrcIsOverdue);
  if (!list.length) return alert('Chưa có hợp đồng nào để xuất (theo bộ lọc đang chọn).');

  if (!hrcEmployeeDirectoryCache.length) await loadHrcEmployeeDirectory();
  const nameByCode = {};
  hrcEmployeeDirectoryCache.forEach(p => { nameByCode[p.employeeCode] = p.fullName; });

  const columns = [
    { header: 'Mã Nhân Viên', key: 'employeeCode', width: 16 }, { header: 'Họ Và Tên', key: 'fullName', width: 24 },
    { header: 'Loại HĐLĐ', key: 'contractTypeLabel', width: 20 }, { header: 'Ngày Hiệu Lực', key: 'startDate', width: 16 },
    { header: 'Ngày Hết Hạn', key: 'endDate', width: 16 }, { header: 'Lương Cơ Bản', key: 'baseSalary', width: 16 },
    { header: 'Phụ Cấp Trách Nhiệm', key: 'responsibilityAllowance', width: 16 }, { header: 'Phụ Cấp Kiêm Nhiệm', key: 'concurrentAllowance', width: 16 },
    { header: 'Phụ Cấp Độc Hại Nặng Nhọc', key: 'hazardAllowance', width: 16 }, { header: 'Phụ Cấp Ăn Trưa', key: 'lunchAllowance', width: 16 },
    { header: 'Hỗ Trợ Đi Lại', key: 'transportAllowance', width: 16 }, { header: 'Hỗ Trợ Điện Thoại', key: 'phoneAllowance', width: 16 },
    { header: 'Phụ Cấp/Hỗ Trợ Khác', key: 'otherAllowance', width: 16 }, { header: 'Phòng Ban', key: 'dept', width: 20 },
    { header: 'Mã Hợp Đồng (CHỈ XEM)', key: 'code', width: 20 }, { header: 'Trạng Thái (CHỈ XEM)', key: 'statusLabel', width: 16 },
    { header: 'Lần Gia Hạn (CHỈ XEM)', key: 'renewalIndex', width: 12 }, { header: 'Ngày Chấm Dứt (CHỈ XEM)', key: 'terminationDate', width: 16 },
    { header: 'Lý Do Chấm Dứt (CHỈ XEM)', key: 'terminationReason', width: 26 }
  ];
  const rows = list.map(c => ({
    employeeCode: c.employeeCode || '', fullName: nameByCode[c.employeeCode] || '',
    contractTypeLabel: laborContractTypeLabel(c.contractType),
    startDate: c.startDate || '', endDate: c.endDate || '(Vô thời hạn)', baseSalary: c.baseSalary,
    responsibilityAllowance: c.responsibilityAllowance, concurrentAllowance: c.concurrentAllowance,
    hazardAllowance: c.hazardAllowance, lunchAllowance: c.lunchAllowance,
    transportAllowance: c.transportAllowance, phoneAllowance: c.phoneAllowance, otherAllowance: c.otherAllowance,
    dept: c.dept || '', code: c.code || '', statusLabel: HRC_STATUS_LABELS[c.status] || c.status || '',
    renewalIndex: c.renewalIndex, terminationDate: c.terminationDate || '', terminationReason: c.terminationReason || ''
  }));
  downloadXlsxFromServer('Hop_Dong_Lao_Dong.xlsx', 'Hợp Đồng Lao Động', columns, rows);
}

// Thay đúng 1 phần tử trong DB.laborContracts bằng bản mới nhất server trả về (mirror
// hrpApplyProcessUpdate() ở module-hrlifecycle.js) — dùng chung cho MỌI action trả về {item}.
function hrcApplyUpdate(item) {
  DB.laborContracts = DB.laborContracts || [];
  const idx = DB.laborContracts.findIndex(c => c.id === item.id);
  if (idx >= 0) DB.laborContracts[idx] = item; else DB.laborContracts.unshift(item);
  renderHrContractTable();
}

// ===== Tạo hợp đồng TAY (ngoại lệ — đa số bản ghi hệ thống tự tạo qua hook Onboarding) =====
//
// Mã Nhân Viên: MẶC ĐỊNH bắt buộc chọn từ Hồ Sơ Nhân Sự (đúng khuôn resolveUniformEmployeeInput() ở
// module-dongphuc.js — ô tìm-chọn sdd*, khớp nhãn "Tên (Mã NV)" bằng regex, KHÔNG gõ tự do) để tránh gõ
// sai mã — người dùng bấm tick "Không lấy từ hồ sơ" (#hrcNewUseExternalCode) mới chuyển sang ô nhập tay
// tự do (nhân viên cũ/cộng tác viên chưa có hồ sơ trong hệ thống). Server (createValidation.js
// laborContracts.extraValidate) validate lại y hệt — client chỉ chặn sớm cho gọn UX.
//
// Dữ liệu picker lấy qua route riêng GET /api/hr-profile/employee-directory (module-hrprofile.js KHÔNG
// đảm bảo đã nạp cùng cụm module với module này — xem MODULE_LOAD_GROUPS ở core.js, "hopdonglaodong"
// không phụ thuộc "hrprofile" — nên gọi fetch() thẳng tại đây, không dùng lại hrProfileApiCall()).
let hrcEmployeeDirectoryCache = [];
let hrcDirectoryTried = false;

async function loadHrcEmployeeDirectory() {
  try {
    const res = await fetch('/api/hr-profile/employee-directory');
    if (res.status === 401) { handleSessionExpired(); return; }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Không tải được danh sách Hồ Sơ Nhân Sự');
    hrcEmployeeDirectoryCache = json.directory || [];
    sddSetOptions('hrcEmployeeDirectoryDatalist', hrcEmployeeDirectoryCache.map(p => `${p.fullName || '(chưa rõ tên)'} (${p.employeeCode})`));
  } catch (err) {
    // Giữ danh bạ đang có: 2 lượt tải chồng nhau, lượt sau lỗi không được xoá kết quả lượt trước.
    console.error('loadHrcEmployeeDirectory:', err.message);
  }
}

// Khớp text đang gõ (định dạng "Tên (Mã NV)") với đúng 1 hồ sơ trong danh sách vừa nạp -> ghi Mã NV vào
// input ẩn #hrcNewEmployeeCodeResolved; không khớp (gõ tự do/chưa chọn xong) thì để trống, submit sẽ
// báo lỗi "chưa chọn nhân viên".
function resolveHrcEmployeeCodeInput(rawValue) {
  const m = (rawValue || '').match(/\(([^()]+)\)\s*$/);
  const code = m ? m[1].trim() : '';
  const found = hrcEmployeeDirectoryCache.some(p => p.employeeCode === code);
  document.getElementById('hrcNewEmployeeCodeResolved').value = found ? code : '';
}

// Tick "Không lấy từ hồ sơ" -> ẩn ô tìm-chọn, hiện ô nhập tay tự do (và ngược lại) — xoá dữ liệu ở nhánh
// vừa ẩn để tránh sót giá trị cũ từ lần chọn trước lọt vào submit.
function onHrcUseExternalCodeChange(checkboxEl) {
  const external = !!checkboxEl.checked;
  document.getElementById('hrcNewEmployeePickerWrap').classList.toggle('hidden', external);
  document.getElementById('hrcNewEmployeeCodeManual').classList.toggle('hidden', !external);
  if (external) {
    document.getElementById('hrcNewEmployeePickerInput').value = '';
    document.getElementById('hrcNewEmployeeCodeResolved').value = '';
  } else {
    document.getElementById('hrcNewEmployeeCodeManual').value = '';
  }
}

function openHrContractCreateModal() {
  document.getElementById('hrContractCreateForm').reset();
  document.getElementById('hrcNewEmployeePickerWrap').classList.remove('hidden');
  document.getElementById('hrcNewEmployeeCodeManual').classList.add('hidden');
  // laborContractTypes (11/2026, danh mục "Loại HĐLĐ" tự cấu hình) — dựng lại <option> mỗi lần mở modal
  // (thay vì 3 <option> cố định trong HTML) để hiện cả loại tự thêm, xem populateLaborContractTypeSelect() ở core.js.
  populateLaborContractTypeSelect('hrcNewContractType');
  renderDynamicInputsForModule('LABOR_CONTRACT', 'dynamicFieldsContainer_LABOR_CONTRACT');
  document.getElementById('hrContractCreateModal').classList.remove('hidden');
  loadHrcEmployeeDirectory();
}
function closeHrContractCreateModal() {
  document.getElementById('hrContractCreateModal').classList.add('hidden');
}

async function submitHrContractCreate(e) {
  e.preventDefault();
  const useExternalCode = !!document.getElementById('hrcNewUseExternalCode').checked;
  const employeeCode = (useExternalCode
    ? document.getElementById('hrcNewEmployeeCodeManual').value
    : document.getElementById('hrcNewEmployeeCodeResolved').value
  ).trim();
  if (!employeeCode) {
    return alert(useExternalCode
      ? '⛔ Vui lòng nhập Mã Nhân Viên.'
      : '⛔ Vui lòng gõ và chọn đúng 1 nhân viên từ Hồ Sơ Nhân Sự (hoặc tick "Không lấy từ hồ sơ" để nhập mã ngoài hệ thống).');
  }
  const contractType = document.getElementById('hrcNewContractType').value;
  const startDate = document.getElementById('hrcNewStartDate').value;
  if (!startDate) return alert('⛔ Vui lòng nhập Ngày hiệu lực.');
  const endDate = document.getElementById('hrcNewEndDate').value || null;
  if (contractType !== 'INDEFINITE' && !endDate) return alert('⛔ Vui lòng nhập Ngày hết hạn (chỉ hợp đồng Vô thời hạn mới bỏ trống được).');
  const baseSalary = getMoneyValue(document.getElementById('hrcNewBaseSalary'));
  const responsibilityAllowance = getMoneyValue(document.getElementById('hrcNewResponsibilityAllowance'));
  const concurrentAllowance = getMoneyValue(document.getElementById('hrcNewConcurrentAllowance'));
  const hazardAllowance = getMoneyValue(document.getElementById('hrcNewHazardAllowance'));
  const lunchAllowance = getMoneyValue(document.getElementById('hrcNewLunchAllowance'));
  const transportAllowance = getMoneyValue(document.getElementById('hrcNewTransportAllowance'));
  const phoneAllowance = getMoneyValue(document.getElementById('hrcNewPhoneAllowance'));
  const otherAllowance = getMoneyValue(document.getElementById('hrcNewOtherAllowance'));

  let fileUrl = null, fileName = null;
  const fileInput = document.getElementById('hrcNewFile');
  if (fileInput.files[0]) {
    try {
      const uploaded = await uploadFileToServer(fileInput.files[0], 'hrContract');
      fileUrl = uploaded.fileUrl; fileName = uploaded.fileName || fileInput.files[0].name;
    } catch (err) {
      return alert('⛔ Tải tệp thất bại: ' + err.message);
    }
  }

  let customData;
  try {
    customData = await collectDynamicFieldsData('LABOR_CONTRACT');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  try {
    const result = await callCreateAction('laborContracts', {
      employeeCode, useExternalCode, contractType, startDate, endDate, baseSalary,
      responsibilityAllowance, concurrentAllowance, hazardAllowance, lunchAllowance,
      transportAllowance, phoneAllowance, otherAllowance,
      fileUrl, fileName, customData
    });
    hrcApplyUpdate(result.item);
    closeHrContractCreateModal();
    alert('✅ Đã tạo hợp đồng lao động.');
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===== Chi tiết + thao tác =====
function findHrContractById(id) {
  return (DB.laborContracts || []).find(c => c.id === Number(id)) || null;
}

async function openHrContractDetailModal(id) {
  const c = findHrContractById(id);
  if (!c) return;
  // Nạp danh bạ Hồ Sơ Nhân Sự trước khi dựng HTML nếu chưa có (MỚI, 11/2026) — buildHrContractDetailHTML()
  // đọc hrcEmployeeDirectoryCache qua hrcEmployeeInfo() để hiện Họ Tên/Chức Danh/Phòng Ban; renderHrContractTable()
  // thường đã nạp sẵn (gọi trước khi mở modal), await thêm 1 lần ở đây để chắc chắn có dữ liệu kể cả khi
  // mở modal trước khi bảng kịp nạp xong (lần đầu vào màn).
  if (!hrcEmployeeDirectoryCache.length) await loadHrcEmployeeDirectory();
  document.getElementById('hrcDetailBody').innerHTML = buildHrContractDetailHTML(c);
  // Loại HĐ (12/2026, thêm khối "✏️ Sửa Thông Tin Hợp Đồng" — xem buildHrContractDetailHTML()) — cùng
  // khuôn gọi SAU khi HTML đã có trong DOM như openHrContractCreateModal() (dựng <option> động từ
  // DB.laborContractTypes, hiện cả loại tự thêm, xem populateLaborContractTypeSelect() ở core.js).
  // An toàn khi contractType hiện tại KHÔNG còn nằm trong danh mục (VD loại tự thêm đã bị admin xoá sau
  // khi hợp đồng này được tạo) — populateLaborContractTypeSelect() không có option nào khớp thì mặc định
  // rơi về option ĐẦU TIÊN trong danh sách, khiến bấm "Lưu Thay Đổi" mà KHÔNG hề đụng tới ô này vẫn âm
  // thầm đổi sang loại hợp đồng KHÁC. Tự chèn thêm 1 option giữ ĐÚNG giá trị cũ (nhãn mirror đúng fallback
  // của laborContractTypeLabel() ở core.js) để giữ nguyên lựa chọn thật, không đoán/ghi đè.
  if (c.status === 'DRAFT' || c.status === 'ACTIVE') {
    populateLaborContractTypeSelect('hrcEditContractType', c.contractType);
    const sel = document.getElementById('hrcEditContractType');
    if (sel && c.contractType && sel.value !== c.contractType) {
      sel.insertAdjacentHTML('afterbegin', `<option value="${escapeHtml(c.contractType)}" selected>${escapeHtml(laborContractTypeLabel(c.contractType))}</option>`);
    }
  }
  document.getElementById('hrContractDetailModal').classList.remove('hidden');
}
function closeHrContractDetailModal() {
  document.getElementById('hrContractDetailModal').classList.add('hidden');
}

const HRC_ALLOWANCE_FIELDS = [
  ['responsibilityAllowance', 'Phụ cấp trách nhiệm'],
  ['concurrentAllowance', 'Phụ cấp kiêm nhiệm'],
  ['hazardAllowance', 'Phụ cấp độc hại nặng nhọc'],
  ['lunchAllowance', 'Phụ cấp ăn trưa'],
  ['transportAllowance', 'Hỗ trợ đi lại'],
  ['phoneAllowance', 'Hỗ trợ điện thoại'],
  ['otherAllowance', 'Phụ cấp/Hỗ trợ khác']
];
// Map field -> id ô sửa dùng chung cho khối DRAFT lẫn ACTIVE (saveHrContractEdit() đọc theo id này).
const HRC_ALLOWANCE_EDIT_ID_PREFIX = 'hrcEditAllowance_';

// HRC_INCOME_FIELDS (10/2026, báo cáo rà soát mẫu Excel mới) — 3 khoản thu nhập MỚI, CÙNG khuôn hiển
// thị/sửa như HRC_ALLOWANCE_FIELDS ngay trên nhưng KHÁC NHÓM nghiệp vụ (không phải phụ cấp) — xem chú
// thích INCOME_FIELDS ở lib/laborContract.js.
const HRC_INCOME_FIELDS = [
  ['socialInsuranceSalary', 'Mức lương đóng BHXH'],
  ['productivityBonus', 'Thưởng HQCV/Lương Năng suất'],
  ['otherIncome', 'Khoản khác']
];
const HRC_INCOME_EDIT_ID_PREFIX = 'hrcEditIncome_';
const HRC_PROBATION_RATE_EDIT_ID = 'hrcEditProbationSalaryRate';

function buildHrContractDetailHTML(c) {
  // Họ Tên/Chức Danh/Phòng Ban (MỚI, 11/2026, theo yêu cầu người dùng) — xem chú thích đầy đủ ở
  // hrcEmployeeInfo() ngay trên.
  const empInfo = hrcEmployeeInfo(c.employeeCode);
  const fileRow = c.fileUrl
    ? `<a href="${attachmentDownloadUrl(c.fileUrl, null, c.fileName, c.code)}" target="_blank" class="text-teal-600 underline">📎 ${escapeHtml(c.fileName || 'Tệp hợp đồng')}</a>`
    : '<span class="text-gray-400">Chưa có tệp</span>';

  // Mới nhất lên đầu (9/2026, theo yêu cầu người dùng) — dùng parseVNDateTime() (core.js) vì createdAt
  // là chuỗi "HH:mm:ss d/M/yyyy" (nowVN()), không sort đúng bằng so sánh chuỗi trực tiếp.
  const sortedAmendments = (c.amendments || []).slice().sort((x, y) =>
    (parseVNDateTime(y.createdAt)?.getTime() || 0) - (parseVNDateTime(x.createdAt)?.getTime() || 0));
  const amendmentsHTML = sortedAmendments.length
    ? sortedAmendments.map(a => `
        <div class="border rounded p-2 bg-gray-50">
          <div class="font-semibold">${escapeHtml(a.amendmentType)}${a.applyDate ? ` — áp dụng ${escapeHtml(formatDateVN(a.applyDate))}` : ''} — hiệu lực ${escapeHtml(formatDateVN(a.effectiveDate))}</div>
          ${a.oldValue || a.newValue ? `<div class="text-gray-600">${escapeHtml(a.oldValue || '')} → ${escapeHtml(a.newValue || '')}</div>` : ''}
          ${a.note ? `<div class="text-gray-500 italic">${escapeHtml(a.note)}</div>` : ''}
          ${a.fileUrl ? `<div><a href="${attachmentDownloadUrl(a.fileUrl, null, a.fileName, c.code)}" target="_blank" class="text-teal-600 underline">📎 ${escapeHtml(a.fileName || 'Quyết định')}</a></div>` : ''}
          <div class="text-gray-400 text-[10px]">${escapeHtml(a.createdByName || a.createdBy)} — ${escapeHtml(a.createdAt)}</div>
          ${a.cancelled ? `<div class="text-red-600 font-semibold">⛔ Đã huỷ: ${escapeHtml(a.cancelled.reason)} (${escapeHtml(a.cancelled.byName)}, ${escapeHtml(a.cancelled.at)})</div>` : ''}
        </div>
      `).join('')
    : '<p class="text-gray-400">Chưa có thay đổi nào.</p>';

  // Phụ cấp/Hỗ trợ (GĐ1, 10/2026 — đối chiếu Excel quản lý thủ công Nhân Sự): THÔNG TIN THAM KHẢO,
  // KHÔNG dùng để tính Lương (xem lib/payroll.js chỉ đọc contract.baseSalary) — chỉ hiện khi có ít
  // nhất 1 giá trị để tránh rối màn với hợp đồng cũ chưa dùng tính năng này.
  const allowanceRows = HRC_ALLOWANCE_FIELDS.filter(([f]) => c[f] != null);
  const allowancesSummaryHTML = allowanceRows.length ? `
    <div class="col-span-2 border-t pt-2 mt-1">
      <div class="text-gray-500 text-[11px] mb-1">Phụ cấp/Hỗ trợ (tham khảo, không tính vào Lương):</div>
      <div class="grid grid-cols-2 gap-1">
        ${allowanceRows.map(([f, label]) => `<div><span class="text-gray-500">${escapeHtml(label)}:</span> ${formatMoneyDisplay(c[f])}đ</div>`).join('')}
      </div>
    </div>` : '';
  // incomeRows/probationSalaryRate (10/2026, báo cáo rà soát mẫu Excel mới) — cùng khuôn allowanceRows
  // ngay trên, hiển thị gộp khi có ít nhất 1 giá trị.
  const incomeRows = HRC_INCOME_FIELDS.filter(([f]) => c[f] != null);
  const incomeSummaryHTML = (incomeRows.length || c.probationSalaryRate != null) ? `
    <div class="col-span-2 border-t pt-2 mt-1">
      <div class="text-gray-500 text-[11px] mb-1">Thu nhập khác (tham khảo, không tính vào Lương):</div>
      <div class="grid grid-cols-2 gap-1">
        ${incomeRows.map(([f, label]) => `<div><span class="text-gray-500">${escapeHtml(label)}:</span> ${formatMoneyDisplay(c[f])}đ</div>`).join('')}
        ${c.probationSalaryRate != null ? `<div><span class="text-gray-500">Tỷ lệ lương thử việc:</span> ${c.probationSalaryRate}%</div>` : ''}
      </div>
    </div>` : '';
  const allowancesEditHTML = `
    <details class="mt-2">
      <summary class="text-[11px] text-gray-600 cursor-pointer select-none">➕/✏️ Phụ Cấp / Hỗ Trợ (tuỳ chọn, tham khảo — không ảnh hưởng tính Lương)</summary>
      <div class="grid grid-cols-2 gap-2 mt-1.5">
        ${HRC_ALLOWANCE_FIELDS.map(([f, label]) => `
          <div>
            <label class="block text-[11px] text-gray-500 mb-0.5">${escapeHtml(label)} (đ)</label>
            <input type="text" inputmode="numeric" id="${HRC_ALLOWANCE_EDIT_ID_PREFIX}${f}" value="${c[f] != null ? formatMoneyDisplay(c[f]) : ''}" class="w-full border p-1.5 rounded money-input text-[12px]">
          </div>`).join('')}
        ${HRC_INCOME_FIELDS.map(([f, label]) => `
          <div>
            <label class="block text-[11px] text-gray-500 mb-0.5">${escapeHtml(label)} (đ)</label>
            <input type="text" inputmode="numeric" id="${HRC_INCOME_EDIT_ID_PREFIX}${f}" value="${c[f] != null ? formatMoneyDisplay(c[f]) : ''}" class="w-full border p-1.5 rounded money-input text-[12px]">
          </div>`).join('')}
        <div>
          <label class="block text-[11px] text-gray-500 mb-0.5">Tỷ lệ lương thử việc</label>
          <select id="${HRC_PROBATION_RATE_EDIT_ID}" class="w-full border p-1.5 rounded text-[12px] bg-white">
            <option value="">-- Chưa rõ --</option>
            <option value="85" ${c.probationSalaryRate === 85 ? 'selected' : ''}>85%</option>
            <option value="100" ${c.probationSalaryRate === 100 ? 'selected' : ''}>100%</option>
          </select>
        </div>
      </div>
    </details>`;

  const activateBtn = c.status === 'DRAFT'
    ? `<button type="button" data-op="activateHrContract" data-arg0="${c.id}" class="bg-teal-600 text-white px-3 py-1.5 rounded font-semibold hover:bg-teal-700">✅ Kích Hoạt Hợp Đồng</button>`
    : '';
  const closeBtn = c.status === 'ACTIVE'
    ? `<button type="button" data-op="closeHrContractManual" data-arg0="${c.id}" class="bg-red-600 text-white px-3 py-1.5 rounded font-semibold hover:bg-red-700">⛔ Đóng Hợp Đồng (Chấm Dứt)</button>`
    : '';
  // terminateProbationBtn — "✏️ Chấm Dứt Thử Việc" (MỚI 11/2026, theo yêu cầu TRỰC TIẾP người dùng, xác
  // nhận qua AskUserQuestion: 1 nút GỘP, đặt ở CẢ 2 nơi — màn này VÀ Chi Tiết Quy Trình Onboarding, xem
  // terminateProbationFromOnboarding() ở module-hrlifecycle.js) — CHỈ hiện cho hợp đồng Thử Việc (PROBATION)
  // còn Nháp/Đang hiệu lực, KHÁC HẲN closeBtn ngay trên (đóng BẤT KỲ hợp đồng ACTIVE nào, không cascade gì
  // thêm) — nút này đóng hợp đồng + huỷ Onboarding liên kết (nếu còn Đang thực hiện) + chuyển Hồ Sơ Nhân
  // Sự sang "Đã nghỉ" NGAY trong 1 lần bấm (POST .../terminate-probation, xem lib/laborContract.js +
  // lib/employeeProfile.js + routes/records.js).
  const terminateProbationBtn = (c.contractType === 'PROBATION' && ['DRAFT', 'ACTIVE'].includes(c.status))
    ? `<button type="button" data-op="terminateProbationContract" data-arg0="${c.id}" class="bg-orange-600 text-white px-3 py-1.5 rounded font-semibold hover:bg-orange-700">✏️ Chấm Dứt Thử Việc</button>`
    : '';
  const own = !!c.employeeUsername && c.employeeUsername === currentUser?.username;
  const revertBtn = c.status !== 'ACTIVE' ? '' : own ? '<span class="bg-gray-200 text-gray-600 px-3 py-1.5 rounded font-semibold" title="Nhờ người khác trong Nhân Sự gỡ giúp">🔒 Hợp đồng của chính bạn, không tự gỡ kích hoạt được</span>'
    : `<button type="button" data-op="revertHrContractActivation" data-arg0="${c.id}" class="bg-amber-700 text-white px-3 py-1.5 rounded font-semibold hover:bg-amber-800">↩️ Gỡ Kích Hoạt Nhầm</button>`;
  const deleteBtn = c.status === 'DRAFT' && currentUser?.perms?.hrContractManage
    ? `<button type="button" data-op="deleteHrContractRecord" data-arg0="${c.id}" class="bg-gray-500 text-white px-3 py-1.5 rounded font-semibold hover:bg-gray-600">🗑️ Xoá Bản Nháp</button>`
    : '';

  return `
    <div class="grid grid-cols-2 gap-2 bg-gray-50 p-3 rounded">
      <div><span class="text-gray-500">Mã HĐ:</span> <span class="font-mono font-semibold">${escapeHtml(c.code || '')}</span></div>
      <div><span class="text-gray-500">Mã NV:</span> <span class="font-semibold">${escapeHtml(c.employeeCode || '')}</span></div>
      <div><span class="text-gray-500">Họ Và Tên:</span> <span class="font-semibold">${escapeHtml(empInfo.fullName || '(chưa rõ)')}</span></div>
      <div><span class="text-gray-500">Chức Danh:</span> ${escapeHtml(empInfo.jobTitle || '(chưa rõ)')}</div>
      <div><span class="text-gray-500">Phòng Ban:</span> ${escapeHtml(empInfo.dept || '(chưa rõ)')}</div>
      <div><span class="text-gray-500">Loại HĐ:</span> ${escapeHtml(laborContractTypeLabel(c.contractType))}</div>
      <div><span class="text-gray-500">Trạng thái:</span> ${escapeHtml(HRC_STATUS_LABELS[c.status] || c.status)}</div>
      <div><span class="text-gray-500">Ngày hiệu lực:</span> ${escapeHtml(formatDateVN(c.startDate || ''))}</div>
      <div><span class="text-gray-500">Ngày hết hạn:</span> ${escapeHtml(formatDateVN(c.endDate || '(Vô thời hạn)'))}${hrcExpiryBadgeHtml(c)}</div>
      <div><span class="text-gray-500">Lương cơ bản:</span> ${c.baseSalary != null ? formatMoneyDisplay(c.baseSalary) + 'đ' : '(chưa điền)'}</div>
      <div><span class="text-gray-500">Tệp:</span> ${fileRow}</div>
      ${c.endPlan?.note ? `<div class="col-span-2 bg-amber-50 border border-amber-200 rounded p-2">ℹ️ Lịch nghỉ việc ngày ${escapeHtml(formatDateVN(c.endPlan.lastDay))}: ${escapeHtml(c.endPlan.note)}.</div>` : ''}
      ${c.status === 'ACTIVE' && c.endPlan?.state === 'WAIT_END' ? `<div class="col-span-2 bg-amber-50 border border-amber-200 rounded p-2">⏳ Đã hẹn chấm dứt: làm việc đến hết ngày <b>${escapeHtml(formatDateVN(c.endPlan.lastDay))}</b>${c.endPlan.reason ? ` (${escapeHtml(c.endPlan.reason)})` : ''}. <button type="button" data-op="cancelHrContractEndPlan" data-arg0="${c.id}" class="text-red-600 font-bold hover:underline">Bỏ lịch</button></div>` : ''}
      ${c.status === 'TERMINATED' ? `<div class="col-span-2"><span class="text-gray-500">Lý do chấm dứt:</span> ${escapeHtml(c.terminationReason || '')} (${escapeHtml(formatDateVN(c.terminationDate || ''))})</div>` : ''}
      ${allowancesSummaryHTML}
      ${incomeSummaryHTML}
    </div>

    ${c.status === 'DRAFT' ? `
    <div class="border rounded p-2">
      <div class="font-semibold mb-1">✏️ Hoàn thiện trước khi kích hoạt</div>
      <div class="grid grid-cols-2 gap-2">
        <div><label class="block text-gray-600 mb-1">Loại HĐ</label><select id="hrcEditContractType" class="w-full border p-1.5 rounded bg-white"></select></div>
        <div><label class="block text-gray-600 mb-1">Ngày hiệu lực</label><input type="date" id="hrcEditStartDate" value="${escapeHtml(c.startDate || '')}" class="w-full border p-1.5 rounded"></div>
        <div><label class="block text-gray-600 mb-1">Ngày hết hạn</label><input type="date" id="hrcEditEndDate" value="${escapeHtml(c.endDate || '')}" class="w-full border p-1.5 rounded"></div>
        <div><label class="block text-gray-600 mb-1">Lương cơ bản (đ)</label><input type="text" inputmode="numeric" id="hrcEditBaseSalary" data-was="${c.baseSalary ?? ''}" value="${c.baseSalary != null ? formatMoneyDisplay(c.baseSalary) : ''}" class="w-full border p-1.5 rounded money-input"></div>
      </div>
      ${allowancesEditHTML}
      <button type="button" data-op="saveHrContractEdit" data-arg0="${c.id}" class="mt-2 bg-blue-600 text-white px-3 py-1.5 rounded text-[11px] font-semibold hover:bg-blue-700">💾 Lưu Thay Đổi</button>
    </div>` : ''}

    <!-- LỖI ĐÃ VÁ (rà soát chuyên sâu Nhân Sự, 9/2026): trước đây field "Lương cơ bản" CHỈ sửa được
         lúc hợp đồng còn DRAFT — hợp đồng ACTIVE (đa số thời gian sống thật của 1 hợp đồng) không có
         cách nào cập nhật lại baseSalary ngoài "➕ Thêm Thay Đổi" bên dưới, nhưng phụ lục đó CHỈ ghi
         log văn bản (amendments[]), KHÔNG đụng vào contract.baseSalary — HR tưởng đã "tăng lương" vì
         thấy phụ lục hiện ra, nhưng mọi kỳ Lương sau đó vẫn tính theo baseSalary CŨ vô thời hạn, không
         cảnh báo gì (xem lib/payroll.js::computeEmployeePayslip() đọc thẳng contract.baseSalary). Server
         (applyManualEdit()/route POST .../edit) vốn đã hỗ trợ sửa baseSalary ở BẤT KỲ trạng thái nào và
         tự ghi history — chỉ thiếu đúng 1 khối UI này để dùng tới.
         MỞ RỘNG (12/2026, phản hồi TRỰC TIẾP người dùng "không sửa được phần loại hợp đồng... phải cập
         nhật bằng file à?"): server (MANUAL_EDITABLE_FIELDS, lib/laborContract.js) từ trước đã hỗ trợ
         sửa contractType/startDate/endDate cho hợp đồng ACTIVE y hệt baseSalary — chỉ thiếu đúng khối UI
         này. Thêm Loại HĐ/Ngày hiệu lực/Ngày hết hạn vào CÙNG khối (không tách nút Lưu riêng, cùng khuôn
         saveHrContractEdit() đọc theo id, field nào có mặt trên DOM mới gửi lên — xem chú thích tại đó). -->
    ${c.status === 'ACTIVE' ? `
    <div class="border border-blue-300 rounded p-2 bg-blue-50">
      <div class="font-semibold mb-1 text-blue-900">✏️ Sửa Thông Tin Hợp Đồng</div>
      <p class="text-[11px] text-blue-800 mb-1.5">Dùng để sửa thông tin nhập sai. Tăng lương theo quyết định thì thêm phụ lục ở dưới và tick "Đổi lương cơ bản" để có ngày hiệu lực và lịch sử.</p>
      <div class="grid grid-cols-2 gap-2">
        <div><label class="block text-gray-600 mb-1">Loại HĐ</label><select id="hrcEditContractType" class="w-full border p-1.5 rounded bg-white"></select></div>
        <div><label class="block text-gray-600 mb-1">Ngày hiệu lực</label><input type="date" id="hrcEditStartDate" value="${escapeHtml(c.startDate || '')}" class="w-full border p-1.5 rounded"></div>
        <div><label class="block text-gray-600 mb-1">Ngày hết hạn</label><input type="date" id="hrcEditEndDate" value="${escapeHtml(c.endDate || '')}" class="w-full border p-1.5 rounded"></div>
        <div><label class="block text-gray-600 mb-1">Lương cơ bản mới (đ)</label><input type="text" inputmode="numeric" id="hrcEditBaseSalary" data-was="${c.baseSalary ?? ''}" value="${c.baseSalary != null ? formatMoneyDisplay(c.baseSalary) : ''}" class="w-full border p-1.5 rounded money-input"></div>
      </div>
      ${allowancesEditHTML}
      <button type="button" data-op="saveHrContractEdit" data-arg0="${c.id}" class="mt-2 bg-blue-600 text-white px-3 py-1.5 rounded text-[11px] font-semibold hover:bg-blue-700">💾 Lưu Thay Đổi</button>
    </div>` : ''}

    <div class="flex flex-wrap gap-2">${activateBtn}${terminateProbationBtn}${closeBtn}${revertBtn}${deleteBtn}</div>

    <div class="border-t pt-2">
      <div class="font-semibold mb-1">📋 Lịch Sử Thay Đổi (Phụ Lục)</div>
      <p class="text-[11px] text-gray-500 mb-1.5">Phụ lục được lưu lại để tra cứu. Tick "Đổi lương cơ bản" thì hệ thống tự đổi lương theo ngày hiệu lực và nhắc Nhân Sự.</p>
      ${hrcSalaryHistoryHTML(c)}
      <div class="space-y-1 mb-2">${amendmentsHTML}</div>
      <!-- amendmentType (11/2026, rà soát "trường có nút select nhưng đang để nhập tay") — đổi sang
           <select> nguồn DB.contractAmendmentTypes, GIỮ NGUYÊN khả năng nhập tay tự do khi chọn "Khác"
           (xem toggleHrcAmendmentTypeOther()) — không mất tính linh hoạt mô tả tự do kèm cờ "là giá trị
           tiền" đã có từ trước (VD "đổi chức danh" không phải giá trị tiền). -->
      <select id="hrcNewAmendmentType" data-op-change="toggleHrcAmendmentTypeOther" class="w-full border p-1.5 rounded mb-2 bg-white">
        <option value="">-- Chọn loại thay đổi --</option>
        ${(DB.contractAmendmentTypes || []).map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}
      </select>
      <input type="text" id="hrcNewAmendmentTypeOther" placeholder="Nhập loại thay đổi..." class="hidden w-full border p-1.5 rounded mb-2">
      <!-- "Ngày áp dụng" (quyết định được áp dụng/ban hành từ ngày nào) KHÁC "Ngày hiệu lực" (thời điểm
           thay đổi THẬT SỰ có hiệu lực — có thể trễ hơn ngày áp dụng, VD quyết định tăng lương ký/áp
           dụng 1 ngày nhưng hiệu lực từ đầu tháng sau) — 2 khái niệm riêng theo yêu cầu người dùng
           (9/2026), cả 2 đều TUỲ CHỌN trừ Ngày hiệu lực (bắt buộc, xem assertValidAmendment() ở
           lib/laborContract.js). -->
      <div class="grid grid-cols-2 gap-2 mb-2">
        <div><label class="block text-[11px] text-gray-500 mb-0.5">Ngày áp dụng</label><input type="date" id="hrcNewAmendmentApplyDate" class="w-full border p-1.5 rounded"></div>
        <div><label class="block text-[11px] text-gray-500 mb-0.5">Ngày hiệu lực <span class="text-red-500">*</span></label><input type="date" id="hrcNewAmendmentDate" class="w-full border p-1.5 rounded"></div>
      </div>
      ${c.status === 'ACTIVE' ? `<label class="flex items-center gap-1.5 text-xs font-semibold text-teal-800 mb-1"><input type="checkbox" id="hrcNewAmendmentSalary" data-op-change="toggleHrcAmendmentSalary"> 💰 Đổi lương cơ bản của hợp đồng theo phụ lục này</label>
      <div id="hrcNewAmendmentSalaryBox" class="hidden bg-teal-50 border border-teal-200 rounded p-2 mb-2"><div class="grid grid-cols-2 gap-2"><div><span class="block text-[11px] text-gray-600 mb-0.5">Lương cơ bản hiện tại</span><b>${c.baseSalary != null ? `${formatMoneyDisplay(c.baseSalary)} đ` : 'Chưa có'}</b></div>
        <div><label class="block text-[11px] text-gray-600 mb-0.5" for="hrcNewAmendmentBaseSalary">Lương cơ bản mới (đ) <span class="text-red-600">*</span></label><input type="text" inputmode="numeric" id="hrcNewAmendmentBaseSalary" class="w-full border p-1.5 rounded money-input"></div></div>
        <p class="text-[11px] text-gray-700 mt-1">Mức mới áp cho cả tháng có ngày hiệu lực. Tháng trước đó giữ mức cũ.</p></div>` : ''}
      <div id="hrcNewAmendmentValues">
      <!-- Checkbox tường minh (9/2026, thay cho đoán theo nội dung "Loại thay đổi" — không đáng tin, xem
           chú thích toggleHrcAmendmentMoneyMode()) — mặc định BẬT vì đa số phụ lục liên quan lương. -->
      <label class="flex items-center gap-1.5 text-[11px] text-gray-600 mb-1">
        <input type="checkbox" id="hrcNewAmendmentIsMoney" checked data-op-change="toggleHrcAmendmentMoneyMode">
        💰 Giá trị tiền (tự định dạng dấu chấm phân cách hàng nghìn khi gõ — bỏ tick nếu gõ chữ tự do, VD đổi chức danh)
      </label>
      <div class="grid grid-cols-2 gap-2">
        <input type="text" inputmode="numeric" id="hrcNewAmendmentOld" placeholder="Giá trị cũ (đ)" class="border p-1.5 rounded money-input">
        <input type="text" inputmode="numeric" id="hrcNewAmendmentNew" placeholder="Giá trị mới (đ)" class="border p-1.5 rounded money-input">
      </div>
      </div>
      <textarea id="hrcNewAmendmentNote" placeholder="Ghi chú" class="w-full border p-1.5 rounded mt-2"></textarea>
      <div class="mt-2">
        <label class="block text-gray-600 mb-1 text-[11px]">Quyết định đính kèm (tuỳ chọn)</label>
        <input type="file" id="hrcNewAmendmentFile" accept=".pdf,.docx,.jpg,.jpeg,.png" class="w-full border p-1 bg-white rounded text-[11px]">
      </div>
      <button type="button" data-op="submitHrContractAmendment" data-arg0="${c.id}" class="mt-2 bg-teal-600 text-white px-3 py-1.5 rounded text-[11px] font-semibold hover:bg-teal-700">➕ Thêm Thay Đổi</button>
    </div>
  `;
}

// Chỉ gửi lên đúng field ĐANG CÓ trên form hiện tại (khối DRAFT có cả 2 ô, khối ACTIVE chỉ có riêng
// Lương cơ bản) — trước đây luôn gửi cả "endDate", nếu tái dùng hàm này cho form chỉ có 1 ô sẽ vô tình
// gửi endDate=null và XOÁ MẤT ngày hết hạn hợp đồng đang có (applyManualEdit() coi field có mặt trong
// payload, dù giá trị null, là "xoá field đó" — xem MANUAL_EDITABLE_FIELDS).
async function saveHrContractEdit(id) {
  const payload = {};
  const contractTypeEl = document.getElementById('hrcEditContractType');
  if (contractTypeEl) payload.contractType = contractTypeEl.value || null;
  const startDateEl = document.getElementById('hrcEditStartDate');
  if (startDateEl) payload.startDate = startDateEl.value || null;
  const endDateEl = document.getElementById('hrcEditEndDate');
  if (endDateEl) payload.endDate = endDateEl.value || null;
  const baseSalaryEl = document.getElementById('hrcEditBaseSalary');
  if (baseSalaryEl) { payload.baseSalary = getMoneyValue(baseSalaryEl); const was = baseSalaryEl.dataset?.was; if (was !== undefined) payload.baseSalaryWas = was === '' ? null : Number(was); } // mức lúc mở: lương vừa tự đổi theo phụ lục thì không ghi đè mức cũ
  for (const [f] of HRC_ALLOWANCE_FIELDS) {
    const el = document.getElementById(HRC_ALLOWANCE_EDIT_ID_PREFIX + f);
    if (el) payload[f] = getMoneyValue(el);
  }
  for (const [f] of HRC_INCOME_FIELDS) {
    const el = document.getElementById(HRC_INCOME_EDIT_ID_PREFIX + f);
    if (el) payload[f] = getMoneyValue(el);
  }
  const probationRateEl = document.getElementById(HRC_PROBATION_RATE_EDIT_ID);
  if (probationRateEl) payload.probationSalaryRate = probationRateEl.value === '' ? null : Number(probationRateEl.value);
  try {
    const result = await callRecordAction('laborContracts', id, 'edit', payload);
    hrcApplyUpdate(result.item);
    openHrContractDetailModal(id);
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

async function activateHrContract(id) {
  if (!confirm('Kích hoạt hợp đồng này? Hợp đồng ACTIVE khác (nếu có) của cùng nhân viên sẽ tự đóng.')) return;
  try {
    const result = await callRecordAction('laborContracts', id, 'activate', {});
    if (result.warning) alert('⚠️ ' + result.warning);
    hrcApplyUpdate(result.item);
    openHrContractDetailModal(id);
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// closeHrContractManual() (11/2026, rà soát "trường có nút select nhưng đang để nhập tay") — THAY popup
// prompt() trình duyệt cũ (không có gợi ý nào, mỗi lần gõ lại từ đầu) bằng modal dùng chung
// showConfirmModal() + <select> nguồn DB.contractTerminationReasons, vẫn giữ được nhập tay tự do khi
// chọn "Khác" (xem toggleHrcTerminationReasonOther(), cùng khuôn toggleHrcAmendmentTypeOther() ở trên).
function toggleHrcTerminationReasonOther() {
  const sel = document.getElementById('hrcTerminationReasonSelect');
  const other = document.getElementById('hrcTerminationReasonOther');
  if (!sel || !other) return;
  other.classList.toggle('hidden', sel.value !== 'Khác');
  if (sel.value !== 'Khác') other.value = '';
}
const hrcToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function cancelHrContractEndPlan(id) {
  if (!confirm('Bỏ lịch chấm dứt? Hợp đồng tiếp tục hiệu lực.')) return;
  try { const result = await callRecordAction('laborContracts', id, 'cancel-end-plan', {}); hrcApplyUpdate(result.item); openHrContractDetailModal(id); if (result.warning) alert('⚠️ ' + result.warning); } catch (err) { alert('⛔ ' + err.message); }
}
// Hợp đồng bị lần kích hoạt này thay thế: máy chủ tự xét lại (lib/laborContract.js supersededByActivation), ở đây chỉ để báo trước.
function hrcReplacedBy(c) {
  const others = (DB.laborContracts || []).filter(x => x.id !== c.id && x.employeeCode === c.employeeCode && x.status === 'SUPERSEDED');
  return c.activation ? others.find(x => x.id === c.activation.supersededId) : others.find(x => (x.history || []).filter(h => h?.action === 'SUPERSEDED').at(-1)?.detail === `Tự đóng do hợp đồng ${c.code} được kích hoạt`);
}
function revertHrContractActivation(id) {
  const c = findHrContractById(id); if (!c) return; const prev = hrcReplacedBy(c), code = (x) => `<b>${escapeHtml(x.code || String(x.id))}</b>`;
  showConfirmModal({
    title: '↩️ Gỡ Kích Hoạt Nhầm',
    bodyHTML: `<div class="bg-blue-50 border border-blue-200 text-blue-900 rounded p-2 mb-2 text-xs"><b>Sau khi gỡ:</b><ul class="list-disc pl-5"><li>${code(c)} trở về <b>Nháp</b>, sửa hoặc xoá được.</li><li>${prev ? `${code(prev)} trở lại <b>Đang hiệu lực</b>.` : 'Lần kích hoạt này không thay hợp đồng nào, nên nhân viên sẽ không có hợp đồng hiệu lực.'}</li><li>Nhật ký ghi ai gỡ, lúc nào, lý do gì.</li></ul></div>
      <label class="block text-xs font-semibold text-gray-700 mb-1" for="hrcRevertReason">Lý do (bắt buộc)</label><input type="text" id="hrcRevertReason" maxlength="300" placeholder="VD: hợp đồng này của người khác" class="w-full border p-1.5 rounded text-sm">`,
    confirmLabel: 'Gỡ Kích Hoạt',
    onConfirm: async () => {
      const reason = document.getElementById('hrcRevertReason').value.trim(); if (!reason) return alert('⛔ Vui lòng nhập lý do gỡ.');
      try {
        const r = await callRecordAction('laborContracts', id, 'revert-activation', { reason }); if (r.restored) hrcApplyUpdate(r.restored); hrcApplyUpdate(r.item); openHrContractDetailModal(id);
        alert(`✅ Đã gỡ kích hoạt. ${r.restored ? `Hợp đồng ${r.restored.code || r.restored.id} hiệu lực trở lại.` : ''}${r.warning ? `\n⚠️ ${r.warning}` : ''}`);
      } catch (err) { alert('⛔ ' + err.message); }
    }
  });
}
function closeHrContractManual(id) {
  showConfirmModal({
    title: '🚪 Chấm Dứt Hợp Đồng',
    bodyHTML: `
      <label class="block text-xs font-semibold text-gray-600 mb-1" for="hrcTerminationDate">Ngày làm việc cuối</label>
      <input type="date" id="hrcTerminationDate" value="${hrcToday()}" class="w-full border p-1.5 rounded text-sm mb-1">
      <p class="text-[11px] text-gray-500 mb-2">Chọn ngày sau hôm nay thì nhân viên vẫn làm việc bình thường tới hết ngày đó. Tài khoản khoá khi hết ngày làm việc cuối.</p>
      <p class="text-xs text-gray-600 mb-2">Vui lòng chọn lý do chấm dứt hợp đồng:</p>
      <select id="hrcTerminationReasonSelect" data-op-change="toggleHrcTerminationReasonOther" class="w-full border p-1.5 rounded text-sm bg-white mb-2">
        <option value="">-- Chọn lý do --</option>
        ${(DB.contractTerminationReasons || []).map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}
      </select>
      <input type="text" id="hrcTerminationReasonOther" placeholder="Nhập lý do..." class="hidden w-full border p-1.5 rounded text-sm">
    `,
    confirmLabel: 'Xác Nhận Chấm Dứt',
    onConfirm: async () => {
      const sel = document.getElementById('hrcTerminationReasonSelect').value;
      const reason = sel === 'Khác' ? document.getElementById('hrcTerminationReasonOther').value.trim() : sel.trim();
      if (!reason) return alert('⛔ Vui lòng chọn/nhập lý do chấm dứt hợp đồng.');
      const terminationDate = document.getElementById('hrcTerminationDate').value;
      if (!terminationDate) return alert('⛔ Vui lòng chọn ngày làm việc cuối.');
      try {
        const result = await callRecordAction('laborContracts', id, 'status', { status: 'TERMINATED', terminationReason: reason, terminationDate });
        hrcApplyUpdate(result.item);
        openHrContractDetailModal(id);
        // LỖI THẬT đã vá (12/2026, "hợp đồng Đã chấm dứt nhưng hồ sơ vẫn Đang làm việc"): route server giờ
        // tự cascade Hồ Sơ Nhân Sự sang "Đã nghỉ" cùng lúc (xem chú thích routes/records.js
        // POST /laborContracts/:id/status) — báo rõ cho người dùng biết cả 2 việc đã xảy ra, cùng khuôn
        // alert() ở terminateProbationContract() ngay dưới. result.profile vắng mặt (null) nếu hồ sơ đã
        // "Đã nghỉ" từ trước hoặc không tìm thấy — không báo gì thêm trong trường hợp đó.
        if (result.item.endPlan?.state === 'WAIT_END') return alert(`✅ Đã hẹn chấm dứt. Nhân viên làm việc đến hết ngày ${formatDateVN(terminationDate)}, sau đó hồ sơ tự chuyển "Đã nghỉ" và tài khoản bị khoá.`);
        if (result.item.endPlan?.note) alert(`⚠️ Đã đóng hợp đồng nhưng hồ sơ nhân viên không đổi. ${result.item.endPlan.note}.`);
        if (result.profile) {
          alert(`✅ Đã chấm dứt hợp đồng. Hồ sơ Nhân Sự "${result.profile.employeeCode}" đã tự chuyển sang "Đã nghỉ"${result.item.endPlan?.state === 'WAIT_LOCK' ? ', tài khoản khoá khi hết hôm nay' : ', tài khoản đã khoá'} (có thể Tái Tuyển sau này qua "🔍 Kiểm Tra Nhân Sự Cũ").`);
        }
      } catch (err) {
        alert('⛔ ' + err.message);
      }
    }
  });
}

// terminateProbationContract() — "✏️ Chấm Dứt Thử Việc" (MỚI 11/2026, xem chú thích đầy đủ ở
// terminateProbationBtn/buildHrContractDetailHTML() ngay trên) — CÙNG khuôn modal lý do như
// closeHrContractManual() (tái dùng DB.contractTerminationReasons), nhưng gọi action RIÊNG
// "terminate-probation" (cascade cả Onboarding + Hồ Sơ Nhân Sự, khác hẳn "status" chỉ đóng đúng hợp
// đồng). Dùng được từ CẢ 2 nơi — gọi trực tiếp ở đây (id = laborContracts.id), hoặc qua
// terminateProbationFromOnboarding() (module-hrlifecycle.js, tự tra đúng id hợp đồng từ quy trình đang
// xem rồi gọi lại ĐÚNG hàm này).
function terminateProbationContract(id) {
  showConfirmModal({
    title: '✏️ Chấm Dứt Thử Việc',
    bodyHTML: `
      <p class="text-xs text-gray-600 mb-2">Áp dụng khi nhân viên KHÔNG đạt yêu cầu thử việc hoặc tự nghỉ ngang giữa thời gian thử việc — hệ thống sẽ ĐỒNG THỜI: đóng hợp đồng Thử Việc, huỷ quy trình Onboarding liên kết (nếu còn "Đang thực hiện"), VÀ chuyển Hồ Sơ Nhân Sự sang "Đã nghỉ" ngay (không cần đợi qua Offboarding).</p>
      <p class="text-xs text-gray-600 mb-2">Vui lòng chọn/nhập lý do:</p>
      <select id="hrcTerminateProbationReasonSelect" data-op-change="toggleHrcTerminateProbationReasonOther" class="w-full border p-1.5 rounded text-sm bg-white mb-2">
        <option value="">-- Chọn lý do --</option>
        ${(DB.contractTerminationReasons || []).map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('')}
      </select>
      <input type="text" id="hrcTerminateProbationReasonOther" placeholder="Nhập lý do..." class="hidden w-full border p-1.5 rounded text-sm">
    `,
    confirmLabel: '✏️ Xác Nhận Chấm Dứt Thử Việc',
    onConfirm: async () => {
      const sel = document.getElementById('hrcTerminateProbationReasonSelect').value;
      const reason = sel === 'Khác' ? document.getElementById('hrcTerminateProbationReasonOther').value.trim() : sel.trim();
      if (!reason) return alert('⛔ Vui lòng chọn/nhập lý do chấm dứt thử việc.');
      try {
        const result = await callRecordAction('laborContracts', id, 'terminate-probation', { reason });
        hrcApplyUpdate(result.item);
        openHrContractDetailModal(id);
        alert(`✅ Đã chấm dứt thử việc.${result.hrProcess ? ' Đã huỷ quy trình Onboarding liên kết.' : ''} Hồ sơ "${result.profile?.employeeCode || ''}" đã chuyển sang "Đã nghỉ", tài khoản khoá khi hết hôm nay.`);
      } catch (err) {
        alert('⛔ ' + err.message);
      }
    }
  });
}
function toggleHrcTerminateProbationReasonOther() {
  const sel = document.getElementById('hrcTerminateProbationReasonSelect');
  const other = document.getElementById('hrcTerminateProbationReasonOther');
  if (!sel || !other) return;
  other.classList.toggle('hidden', sel.value !== 'Khác');
  if (sel.value !== 'Khác') other.value = '';
}

// toggleHrcAmendmentTypeOther() — hiện/ẩn ô nhập tay #hrcNewAmendmentTypeOther khi chọn "Khác" ở
// #hrcNewAmendmentType (xem chú thích tại HTML dựng select ngay trên).
function toggleHrcAmendmentTypeOther() {
  const sel = document.getElementById('hrcNewAmendmentType');
  const other = document.getElementById('hrcNewAmendmentTypeOther');
  if (!sel || !other) return;
  other.classList.toggle('hidden', sel.value !== 'Khác');
  if (sel.value !== 'Khác') other.value = '';
}
function toggleHrcAmendmentSalary() {
  const on = !!document.getElementById('hrcNewAmendmentSalary')?.checked;
  document.getElementById('hrcNewAmendmentSalaryBox')?.classList.toggle('hidden', !on);
  document.getElementById('hrcNewAmendmentValues').classList.toggle('hidden', on);
}
// Các lần đổi lương cơ bản theo phụ lục (contract.salaryChanges), mới nhất trên cùng.
function hrcSalaryHistoryHTML(c) {
  const list = [...(c.salaryChanges || [])].sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)); if (!list.length) return '';
  const now = list.find(x => x.appliedAt), chip = (x) => (!x.appliedAt ? `<span class="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">Chờ tới tháng</span> <button type="button" data-op="cancelHrcSalaryChange" data-arg0="${c.id}" data-arg1="${escapeHtml(x.id)}" class="text-red-600 font-bold underline">Huỷ</button>` : x === now ? '<span class="px-2 py-0.5 rounded bg-green-100 text-green-800 font-bold">Đang áp dụng</span>' : '<span class="px-2 py-0.5 rounded bg-gray-200 text-gray-700 font-bold">Đã qua</span>');
  return `<div class="border rounded p-2 mb-2"><div class="font-semibold mb-1">💰 Lịch Sử Lương Cơ Bản</div><div class="overflow-x-auto"><table class="w-full text-[11px]"><thead><tr class="border-b bg-gray-50"><th class="p-1 text-left">Hiệu Lực</th><th class="p-1 text-left">Mức Cũ</th><th class="p-1 text-left">Mức Mới</th><th class="p-1 text-left">Người Làm</th><th class="p-1 text-left">Trạng Thái</th></tr></thead><tbody>${list.map(x => `<tr class="border-b"><td class="p-1">${formatDateVN(x.effectiveDate)}</td><td class="p-1">${formatMoneyDisplay(x.from || 0)} đ</td><td class="p-1 font-bold">${formatMoneyDisplay(x.to)} đ</td><td class="p-1">${escapeHtml(x.byName || x.by)}, ${escapeHtml(x.at)}</td><td class="p-1">${chip(x)}</td></tr>`).join('')}</tbody></table></div></div>`;
}
async function cancelHrcSalaryChange(id, changeId) {
  const reason = (prompt('Lý do huỷ phụ lục đổi lương này:') || '').trim(); if (!reason) return;
  try { const result = await callRecordAction('laborContracts', id, 'cancel-salary-change', { changeId, reason }); hrcApplyUpdate(result.item); openHrContractDetailModal(id); } catch (err) { alert('⛔ ' + err.message); }
}
async function submitHrContractAmendment(id) {
  const typeSel = document.getElementById('hrcNewAmendmentType').value;
  const amendmentType = typeSel === 'Khác'
    ? document.getElementById('hrcNewAmendmentTypeOther').value.trim()
    : typeSel.trim();
  const effectiveDate = document.getElementById('hrcNewAmendmentDate').value;
  if (!amendmentType || !effectiveDate) return alert('⛔ Vui lòng nhập Loại thay đổi và Ngày hiệu lực.');
  const applyDate = document.getElementById('hrcNewAmendmentApplyDate').value || null;
  const oldValue = document.getElementById('hrcNewAmendmentOld').value.trim();
  const newValue = document.getElementById('hrcNewAmendmentNew').value.trim();
  const changeSalary = !!document.getElementById('hrcNewAmendmentSalary')?.checked, newBaseSalary = changeSalary ? getMoneyValue(document.getElementById('hrcNewAmendmentBaseSalary')) : undefined;
  if (changeSalary && !(newBaseSalary > 0)) return alert('⛔ Vui lòng nhập Lương cơ bản mới.');
  if (changeSalary && !confirm(`Đổi lương cơ bản thành ${formatMoneyDisplay(newBaseSalary)} đ, hiệu lực ${formatDateVN(effectiveDate)}, áp cho cả tháng đó?`)) return;
  const note = document.getElementById('hrcNewAmendmentNote').value.trim();
  // Quyết định đính kèm (tuỳ chọn) — cùng khuôn tệp hợp đồng gốc lúc tạo (uploadFileToServer('hrContract')
  // ở trên), giúp tra soát lịch sử thay đổi lương/chức vụ có văn bản quyết định đi kèm.
  let fileUrl = null, fileName = null;
  const fileInput = document.getElementById('hrcNewAmendmentFile');
  if (fileInput?.files[0]) {
    try {
      const uploaded = await uploadFileToServer(fileInput.files[0], 'hrContract');
      fileUrl = uploaded.fileUrl; fileName = uploaded.fileName || fileInput.files[0].name;
    } catch (err) {
      return alert('⛔ Tải tệp quyết định thất bại: ' + err.message);
    }
  }
  try {
    const result = await callRecordAction('laborContracts', id, 'add-amendment', { amendmentType, effectiveDate, applyDate, oldValue, newValue, note, fileUrl, fileName, newBaseSalary });
    hrcApplyUpdate(result.item);
    openHrContractDetailModal(id);
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

async function deleteHrContractRecord(id) {
  if (!confirm('Xoá hợp đồng nháp này?')) return;
  try {
    await callRecordAction('laborContracts', id, 'delete', {});
    DB.laborContracts = (DB.laborContracts || []).filter(c => c.id !== Number(id));
    closeHrContractDetailModal();
    renderHrContractTable();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===== Nhập Excel hàng loạt (10/2026) — CHỈ sửa hợp đồng ACTIVE đã có (xem lib/laborContractImport.js),
// cùng khuôn modal hrpfImportModal (module-hrprofile.js: chọn file -> xem trước -> xác nhận). Mỗi dòng
// hợp lệ gửi lên POST /api/records/laborContracts/apply-import, server tự validate lại từ đầu.
let hrContractImportPreviewItems = [];

function openHrContractImportModal() {
  document.getElementById('hrContractImportFile').value = '';
  document.getElementById('hrContractImportStatus').innerText = '';
  hrContractImportPreviewItems = [];
  document.getElementById('hrContractImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrContractImportConfirmBtn').classList.add('hidden');
  document.getElementById('hrContractImportModal').classList.remove('hidden');
}
function closeHrContractImportModal() {
  document.getElementById('hrContractImportModal').classList.add('hidden');
}

async function onHrContractImportFileChange(event) {
  const file = event.target.files[0];
  hrContractImportPreviewItems = [];
  document.getElementById('hrContractImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrContractImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('hrContractImportStatus');
  if (!file) { statusEl.innerText = ''; return; }
  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/labor-contracts/parse-import', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    // Mặc định: dòng hợp lệ + không trùng -> included=true (sẽ áp dụng); dòng trùng ngay trong file (chỉ
    // dòng ĐẦU được giữ included=true, các dòng lặp lại SAU đó mặc định included=false, tự tick lại nếu
    // vẫn muốn áp dụng) — cùng tinh thần "cảnh báo trước, người dùng tự xác nhận" ở lib/importDedup.js.
    data.items.forEach((it, idx) => {
      it._idx = idx;
      it.included = it.valid && !it.duplicateInFile;
    });
    hrContractImportPreviewItems = data.items;
    const validCount = data.items.filter(it => it.valid).length;
    const dupCount = data.items.filter(it => it.duplicateInFile).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${validCount}/${data.items.length} dòng hợp lệ`
      + (dupCount ? `, ${dupCount} dòng TRÙNG MÃ NHÂN VIÊN ngay trong file (đã bỏ chọn sẵn, tự tick lại nếu vẫn muốn áp dụng).` : '.');
    document.getElementById('hrContractImportPreviewBody').innerHTML = data.items.map((it) => {
      let statusCell;
      if (!it.valid) {
        statusCell = `<span class="text-red-600">⛔ ${escapeHtml(it.errors.join('; '))}</span>`;
      } else {
        statusCell = `<label class="text-xs"><input type="checkbox" data-op-change="onHrContractImportRowToggle" data-arg0="${it._idx}" ${it.included ? 'checked' : ''}> Áp dụng</label>`
          + (it.duplicateInFile ? ' <span class="text-amber-700">⚠️ Trùng mã trong file</span>' : '');
      }
      return `<tr class="${!it.valid || it.duplicateInFile ? 'bg-amber-50' : ''}">
        <td class="p-1 font-mono">${escapeHtml(it.employeeCode)}</td>
        <td class="p-1">${escapeHtml(it.fullName || '')}</td>
        <td class="p-1">${it.valid ? Object.keys(it.fields).length : '-'}</td>
        <td class="p-1">${statusCell}</td>
      </tr>`;
    }).join('');
    document.getElementById('hrContractImportPreviewWrap').classList.remove('hidden');
    if (validCount > 0) document.getElementById('hrContractImportConfirmBtn').classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

function onHrContractImportRowToggle(idxStr) {
  const it = hrContractImportPreviewItems.find(x => x._idx === Number(idxStr));
  if (it) it.included = !it.included;
}

// Route áp dụng hàng loạt KHÔNG theo khuôn "1 bản ghi cụ thể" của callRecordAction() (xây dựng URL
// /api/records/<module>/<id>/<action>) — gọi fetch() thẳng, cùng khuôn loadHrcEmployeeDirectory() ở trên.
async function confirmHrContractImport() {
  const submitItems = hrContractImportPreviewItems.filter(it => it.valid && it.included);
  if (!submitItems.length) return alert('Chưa chọn dòng nào để áp dụng.');
  try {
    const res = await fetch('/api/records/laborContracts/apply-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: submitItems.map(it => ({ employeeCode: it.employeeCode, fields: it.fields })) })
    });
    if (res.status === 401) { handleSessionExpired(); return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Lỗi máy chủ (HTTP ${res.status})`);
    (data.updated || []).forEach(hrcApplyUpdate);
    let msg = `✅ Đã cập nhật ${data.updated.length}/${submitItems.length} hợp đồng.`;
    if (data.skipped.length) {
      msg += `\n\n⛔ ${data.skipped.length} dòng bị bỏ qua:\n` + data.skipped.map(s => `- ${s.employeeCode}: ${s.reason}`).join('\n');
    }
    alert(msg);
    closeHrContractImportModal();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===== Nhập Excel TẠO MỚI hàng loạt (10/2026) — khoá/match theo Mã Nhân Viên; mã ĐÃ có hợp đồng ACTIVE
// thì người dùng tự chọn Ghi đè/Huỷ cho dòng đó (mặc định an toàn: Huỷ) — xem
// lib/laborContractCreateImport.js. Cùng khuôn modal Nhập Excel sửa hàng loạt ở trên, khác ở việc mỗi
// dòng xem trước có 1 selector hành động (Tạo mới/Ghi đè/Huỷ) thay vì 1 checkbox đơn.
let hrContractCreateImportPreviewItems = [];

function openHrContractCreateImportModal() {
  document.getElementById('hrContractCreateImportFile').value = '';
  document.getElementById('hrContractCreateImportStatus').innerText = '';
  hrContractCreateImportPreviewItems = [];
  document.getElementById('hrContractCreateImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrContractCreateImportConfirmBtn').classList.add('hidden');
  document.getElementById('hrContractCreateImportModal').classList.remove('hidden');
}
function closeHrContractCreateImportModal() {
  document.getElementById('hrContractCreateImportModal').classList.add('hidden');
}

function renderHrContractCreateImportPreviewBody() {
  document.getElementById('hrContractCreateImportPreviewBody').innerHTML = hrContractCreateImportPreviewItems.map((it) => {
    let actionCell;
    let statusCell = '';
    if (!it.valid) {
      actionCell = '<span class="text-gray-400">—</span>';
      statusCell = `<span class="text-red-600">⛔ ${escapeHtml(it.errors.join('; '))}</span>`;
    } else if (it.hasActiveContract) {
      actionCell = `<select data-op-change="onHrContractCreateImportRowActionChange" data-arg0="${it._idx}" data-arg-value="1" class="border rounded px-1 py-0.5 text-[11px]">
        <option value="skip" ${it.action === 'skip' ? 'selected' : ''}>Huỷ (giữ nguyên)</option>
        <option value="overwrite" ${it.action === 'overwrite' ? 'selected' : ''}>Ghi đè hợp đồng ACTIVE</option>
      </select>`;
      statusCell = `<span class="text-amber-700">⚠️ Đã có hợp đồng ACTIVE [${escapeHtml(it.existingActiveCode || '')}]</span>`;
    } else if (it.duplicateInFile) {
      // Trùng mã NGAY TRONG FILE đang nhập (chưa chắc đã có trong hệ thống) — theo yêu cầu người dùng
      // (10/2026), KHÔNG cho chọn "Tạo mới" ở đây nữa (tránh tạo 2 hợp đồng DRAFT cùng Mã Nhân Viên do
      // gõ/copy nhầm dòng) — chỉ còn Huỷ, không có selector để tránh hiểu lầm có lựa chọn khác.
      actionCell = '<span class="text-gray-500 italic">Huỷ (trùng mã trong file)</span>';
      statusCell = '<span class="text-amber-700">⚠️ Trùng mã trong file — sửa file để tách dòng nếu vẫn muốn tạo cả 2</span>';
    } else {
      actionCell = `<select data-op-change="onHrContractCreateImportRowActionChange" data-arg0="${it._idx}" data-arg-value="1" class="border rounded px-1 py-0.5 text-[11px]">
        <option value="add" ${it.action === 'add' ? 'selected' : ''}>Tạo mới</option>
        <option value="skip" ${it.action === 'skip' ? 'selected' : ''}>Huỷ (bỏ qua)</option>
      </select>`;
      statusCell = '<span class="text-green-700">✅ Sẵn sàng tạo mới</span>';
    }
    return `<tr class="${!it.valid || it.hasActiveContract || it.duplicateInFile ? 'bg-amber-50' : ''}">
      <td class="p-1 font-mono">${escapeHtml(it.employeeCode)}</td>
      <td class="p-1">${escapeHtml(it.fullName || '')}</td>
      <td class="p-1">${it.valid ? escapeHtml(laborContractTypeLabel(it.fields.contractType)) : '-'}</td>
      <td class="p-1">${actionCell}</td>
      <td class="p-1">${statusCell}</td>
    </tr>`;
  }).join('');
}

async function onHrContractCreateImportFileChange(event) {
  const file = event.target.files[0];
  hrContractCreateImportPreviewItems = [];
  document.getElementById('hrContractCreateImportPreviewWrap').classList.add('hidden');
  document.getElementById('hrContractCreateImportConfirmBtn').classList.add('hidden');
  const statusEl = document.getElementById('hrContractCreateImportStatus');
  if (!file) { statusEl.innerText = ''; return; }
  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/labor-contracts/parse-create-import', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    // Mặc định an toàn (cùng tinh thần module-hrprofile.js): dòng hợp lệ + KHÔNG trùng (không có hợp
    // đồng ACTIVE, không trùng ngay trong file) -> action='add'; mọi dòng còn lại -> 'skip', người dùng
    // tự đổi lại qua selector nếu vẫn muốn Ghi đè/Tạo mới.
    data.items.forEach((it, idx) => {
      it._idx = idx;
      it.action = (it.valid && !it.hasActiveContract && !it.duplicateInFile) ? 'add' : 'skip';
    });
    hrContractCreateImportPreviewItems = data.items;
    const addableCount = data.items.filter(it => it.valid && !it.hasActiveContract).length;
    const dupActiveCount = data.items.filter(it => it.valid && it.hasActiveContract).length;
    const dupFileCount = data.items.filter(it => it.duplicateInFile).length;
    statusEl.innerText = `✅ Đọc file "${data.fileName}": ${data.items.length} dòng, ${addableCount} dòng sẵn sàng tạo mới`
      + (dupActiveCount ? `, ${dupActiveCount} dòng ĐÃ có hợp đồng ACTIVE (tự chọn Ghi đè/Huỷ).` : '.')
      + (dupFileCount ? ` ${dupFileCount} dòng trùng mã trong file.` : '');
    renderHrContractCreateImportPreviewBody();
    document.getElementById('hrContractCreateImportPreviewWrap').classList.remove('hidden');
    if (data.items.some(it => it.valid)) document.getElementById('hrContractCreateImportConfirmBtn').classList.remove('hidden');
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

function onHrContractCreateImportRowActionChange(idxStr, action) {
  const it = hrContractCreateImportPreviewItems.find(x => x._idx === Number(idxStr));
  if (it) it.action = action;
}

async function confirmHrContractCreateImport() {
  const submitItems = hrContractCreateImportPreviewItems.filter(it => it.valid && it.action !== 'skip');
  if (!submitItems.length) return alert('Chưa có dòng nào được chọn Tạo mới/Ghi đè.');
  try {
    const res = await fetch('/api/records/laborContracts/apply-create-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: submitItems.map(it => ({ employeeCode: it.employeeCode, action: it.action, fields: it.fields })) })
    });
    if (res.status === 401) { handleSessionExpired(); return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Lỗi máy chủ (HTTP ${res.status})`);
    (data.created || []).forEach(hrcApplyUpdate);
    (data.updated || []).forEach(hrcApplyUpdate);
    let msg = `✅ Đã tạo mới ${data.created.length} hợp đồng, ghi đè ${data.updated.length} hợp đồng.`;
    if (data.skipped.length) {
      msg += `\n\n⛔ ${data.skipped.length} dòng bị bỏ qua:\n` + data.skipped.map(s => `- ${s.employeeCode}: ${s.reason}`).join('\n');
    }
    alert(msg);
    closeHrContractCreateImportModal();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

// ===== Kích Hoạt Hàng Loạt (10/2026, theo yêu cầu người dùng — đợt di trú dữ liệu nhân sự cũ: sau khi
// tạo nhiều hợp đồng Nháp/nhân viên qua "Nhập Excel Tạo Mới"/"Tạo Hợp Đồng Mới" tay nhiều lần (mỗi nhân
// viên có thể có vài đời hợp đồng cũ + 1 hợp đồng hiện tại, TẤT CẢ đều ở trạng thái Nháp lúc mới tạo),
// cần 1 màn kích hoạt NHANH hợp đồng hiện tại cho nhiều nhân viên cùng lúc thay vì bấm tay từng người.
// KHÔNG viết route batch mới ở server — gọi LẶP LẠI đúng action 'activate' sẵn có (applyActivateManual()
// ở lib/laborContract.js, qua callRecordAction() như activateHrContract() đã dùng), mỗi hợp đồng 1 lượt
// khoá/validate riêng (Zero-Trust y hệt kích hoạt tay) — không có đường tắt bỏ qua business rule.
//
// Với nhân viên có NHIỀU hợp đồng Nháp (lịch sử), chỉ hợp đồng có Ngày Hiệu Lực MỚI NHẤT mới nên kích
// hoạt (coi là hợp đồng hiện tại) — các hợp đồng Nháp cũ hơn PHẢI giữ nguyên trạng thái Nháp để tiếp tục
// tính vào cột "lịch sử" khi xuất Excel Hồ Sơ Nhân Sự (lib/employeeProfileImport.js::oldestContractsForEmployee()
// không lọc theo trạng thái, nhưng khối "hiện tại" lại chỉ lấy đúng 1 hợp đồng ACTIVE/nhân viên). Vì vậy
// mặc định CHỈ tick sẵn đúng 1 dòng/nhân viên (mới nhất); các dòng cũ hơn hiện ra để biết nhưng không có
// ô tick (phòng bấm nhầm kích hoạt hợp đồng cũ, làm mất tính liên tục của lịch sử).
let hrContractBulkActivateRows = [];

function buildHrContractBulkActivateRows() {
  const nameByCode = {};
  hrcEmployeeDirectoryCache.forEach(p => { nameByCode[p.employeeCode] = p.fullName; });
  const byEmployee = {};
  (DB.laborContracts || []).filter(c => c.status === 'DRAFT').forEach(c => {
    const code = c.employeeCode || '(chưa rõ)';
    (byEmployee[code] = byEmployee[code] || []).push(c);
  });
  const rows = [];
  Object.keys(byEmployee).sort().forEach(code => {
    // Mới nhất theo Ngày Hiệu Lực lên đầu — dòng đầu (idx 0) là ứng viên "hợp đồng hiện tại".
    const list = byEmployee[code].slice().sort((a, b) => String(b.startDate || '').localeCompare(String(a.startDate || '')));
    list.forEach((c, idx) => {
      const ready = !!c.startDate && (c.contractType === 'INDEFINITE' || !!c.endDate);
      rows.push({
        id: c.id, employeeCode: code, fullName: nameByCode[code] || '',
        code: c.code || '', contractType: c.contractType, startDate: c.startDate, endDate: c.endDate,
        isLatestOfEmployee: idx === 0, otherDraftCount: list.length - 1,
        ready, checked: ready && idx === 0
      });
    });
  });
  return rows;
}

async function openHrContractBulkActivateModal() {
  if (!hrcEmployeeDirectoryCache.length) await loadHrcEmployeeDirectory();
  hrContractBulkActivateRows = buildHrContractBulkActivateRows();
  document.getElementById('hrContractBulkActivateStatus').innerText = '';
  renderHrContractBulkActivateBody();
  document.getElementById('hrContractBulkActivateModal').classList.remove('hidden');
}
function closeHrContractBulkActivateModal() {
  document.getElementById('hrContractBulkActivateModal').classList.add('hidden');
}

function renderHrContractBulkActivateBody() {
  const tbody = document.getElementById('hrContractBulkActivateBody');
  const empty = document.getElementById('hrContractBulkActivateEmpty');
  const confirmBtn = document.getElementById('hrContractBulkActivateConfirmBtn');
  if (!hrContractBulkActivateRows.length) {
    tbody.innerHTML = '';
    empty.classList.remove('hidden');
    confirmBtn.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  tbody.innerHTML = hrContractBulkActivateRows.map((r, idx) => {
    const checkCell = r.ready
      ? `<input type="checkbox" data-op-change="onHrContractBulkActivateRowToggle" data-arg0="${idx}" ${r.checked ? 'checked' : ''}>`
      : `<span class="text-gray-400" title="Thiếu Ngày Hiệu Lực/Ngày Hết Hạn">—</span>`;
    let noteCell = '';
    if (!r.ready) noteCell = '<span class="text-red-600">⛔ Thiếu Ngày Hiệu Lực/Ngày Hết Hạn, chưa kích hoạt được</span>';
    else if (!r.isLatestOfEmployee) noteCell = '<span class="text-gray-500 italic">Hợp đồng Nháp cũ hơn — lịch sử, không nên kích hoạt</span>';
    else if (r.otherDraftCount > 0) noteCell = `<span class="text-amber-700">⚠️ Còn ${r.otherDraftCount} hợp đồng Nháp cũ hơn (giữ nguyên làm lịch sử)</span>`;
    return `<tr class="${!r.ready || !r.isLatestOfEmployee ? 'bg-gray-50' : ''}">
      <td class="p-1 text-center">${checkCell}</td>
      <td class="p-1 font-mono">${escapeHtml(r.employeeCode)}</td>
      <td class="p-1">${escapeHtml(r.fullName)}</td>
      <td class="p-1 font-mono">${escapeHtml(r.code)}</td>
      <td class="p-1">${escapeHtml(laborContractTypeLabel(r.contractType))}</td>
      <td class="p-1">${escapeHtml(formatDateVN(r.startDate || ''))}</td>
      <td class="p-1">${escapeHtml(formatDateVN(r.endDate || '(Vô thời hạn)'))}</td>
      <td class="p-1">${noteCell}</td>
    </tr>`;
  }).join('');
  confirmBtn.classList.toggle('hidden', !hrContractBulkActivateRows.some(r => r.checked));
}

function onHrContractBulkActivateRowToggle(idxStr) {
  const r = hrContractBulkActivateRows[Number(idxStr)];
  if (r) r.checked = !r.checked;
  document.getElementById('hrContractBulkActivateConfirmBtn').classList.toggle('hidden', !hrContractBulkActivateRows.some(x => x.checked));
}

async function confirmHrContractBulkActivate() {
  const toActivate = hrContractBulkActivateRows.filter(r => r.checked && r.ready);
  if (!toActivate.length) return alert('Chưa chọn hợp đồng nào để kích hoạt.');
  if (!confirm(`Kích hoạt ${toActivate.length} hợp đồng đã chọn? Với mỗi nhân viên, hợp đồng ACTIVE cũ (nếu có) sẽ tự đóng (chuyển Đã thay thế).`)) return;
  const statusEl = document.getElementById('hrContractBulkActivateStatus');
  let okCount = 0;
  const failed = [];
  // Gọi TUẦN TỰ (không Promise.all song song) — mỗi lượt kích hoạt đi qua khoá bản ghi riêng ở server,
  // chạy tuần tự tránh dồn tải + cho phép cập nhật tiến độ rõ ràng trên màn.
  for (let i = 0; i < toActivate.length; i++) {
    const r = toActivate[i];
    statusEl.innerText = `⏳ Đang kích hoạt ${i + 1}/${toActivate.length}: ${r.employeeCode}...`;
    try {
      const result = await callRecordAction('laborContracts', r.id, 'activate', {});
      hrcApplyUpdate(result.item);
      okCount++;
    } catch (err) {
      failed.push({ employeeCode: r.employeeCode, code: r.code, reason: err.message });
    }
  }
  statusEl.innerText = '';
  let msg = `✅ Đã kích hoạt ${okCount}/${toActivate.length} hợp đồng.`;
  if (failed.length) {
    msg += `\n\n⛔ ${failed.length} hợp đồng lỗi:\n` + failed.map(f => `- ${f.employeeCode} (${f.code}): ${f.reason}`).join('\n');
  }
  alert(msg);
  hrContractBulkActivateRows = buildHrContractBulkActivateRows();
  renderHrContractBulkActivateBody();
}
