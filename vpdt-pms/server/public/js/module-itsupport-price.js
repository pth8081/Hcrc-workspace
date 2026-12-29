// ==========================================
// HỖ TRỢ IT — "🏷️ Phê Duyệt Giá" (duyệt giá bán mặt hàng siêu thị theo phòng ban, dùng chung engine
// dept-workflow ở lib/workflowEngine.js — xem docs/carRegs) + "🎫 Hỗ Trợ Yêu Cầu" (ticket helpdesk IT
// nội bộ, mở cho toàn bộ nhân viên, state machine đơn giản TODO->DOING->DONE/CANCELLED, không qua
// duyệt). 2 sub-module tách biệt hoàn toàn dữ liệu (xem lib/createValidation.js, không chung 1 công
// việc nghiệp vụ nào).
// ==========================================
// modKey "Trường Bổ Sung" (renderDynamicInputsForModule()/collectDynamicFieldsData()) của Phê Duyệt Giá
// — đợt 9/2026 tách khỏi 1 key 'IT_PRICE' chung thành 2 key riêng theo đúng FORM_TABS mới ở core.js
// (IT_PRICE_RETAIL/IT_PRICE_WHOLESALE), khớp field bắt buộc khác nhau thật sự giữa Bán Lẻ/Bán Buôn.
function itPriceDynamicModKey() { return activeItPriceSubTab === 'WHOLESALE' ? 'IT_PRICE_WHOLESALE' : 'IT_PRICE_RETAIL'; }

let activeItSupportSubTab = 'PRICE';

function setItSupportSubTab(subTab) {
  window.scrollTo({ top: 0, behavior: 'auto' }); // Tránh "bay xuống cuối" khi đổi tab con — xem setSystemSubTab().
  // Mục 0 (10/2026): AND thêm checkbox itSupportPrice/itSupportTicket/itSupportRenewal.
  const canPrice = hasModuleAccess(currentUser, 'itSupportPrice');
  const canTicket = hasModuleAccess(currentUser, 'itSupportTicket');
  const canRenewal = hasModuleAccess(currentUser, 'itSupportRenewal') && canManageItRenewalClient(currentUser);
  // DSMARTPRICE (MỚI, 12/2026) — KHÔNG có công tắc "Mục 0" riêng (khác 3 tab trên, vốn mở sẵn cho nhiều
  // người rồi mới thu hẹp): quyền itSupportPriceWriteDsmart mặc định KHÔNG ai có, chính quyền đó đã là
  // lớp gác đủ chặt (ghi trực tiếp CSDL ngoài) — không cần thêm 1 công tắc ẩn/hiện nữa.
  const canDsmartPrice = canManageDsmartPriceClient(currentUser);
  const itTabOrder = [['PRICE', canPrice], ['TICKET', canTicket], ['RENEWAL', canRenewal], ['DSMARTPRICE', canDsmartPrice]];
  const curItTab = itTabOrder.find(([k]) => k === subTab);
  if (!curItTab || !curItTab[1]) {
    // LỖI ĐÃ VÁ (11/2026): trước đây `subTab = fallback ? fallback[0] : subTab` GIỮ NGUYÊN tab bị cấm khi
    // KHÔNG còn sibling nào được phép (VD admin tắt hẳn module cha "itSupport" qua Mục 0 -> cả 3 sibling
    // đều false) — render vẫn chạy tiếp với subTab cũ, hiện đủ dữ liệu dù đã bị khoá. Đổi về `null` để các
    // nhánh render bên dưới tự dừng (xem `if (!subTab) return;`).
    const fallback = itTabOrder.find(([, ok]) => ok);
    subTab = fallback ? fallback[0] : null;
  }
  activeItSupportSubTab = subTab;
  document.getElementById('itSubPrice').classList.toggle('hidden', subTab !== 'PRICE');
  document.getElementById('itSubTicket').classList.toggle('hidden', subTab !== 'TICKET');
  document.getElementById('itSubRenewal').classList.toggle('hidden', subTab !== 'RENEWAL');
  document.getElementById('itSubDsmartPrice').classList.toggle('hidden', subTab !== 'DSMARTPRICE');
  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-sky-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnItSubPrice').className = (subTab === 'PRICE' ? activeCls : inactiveCls) + (canPrice ? '' : ' hidden');
  document.getElementById('btnItSubTicket').className = (subTab === 'TICKET' ? activeCls : inactiveCls) + (canTicket ? '' : ' hidden');
  document.getElementById('btnItSubRenewal').className = (subTab === 'RENEWAL' ? activeCls : inactiveCls) + (canRenewal ? '' : ' hidden');
  document.getElementById('btnItSubDsmartPrice').className = (subTab === 'DSMARTPRICE' ? activeCls : inactiveCls) + (canDsmartPrice ? '' : ' hidden');

  // Không còn sub-tab nào được phép xem (cả 3 checkbox Mục 0 liên quan đều đã bị tắt) — mọi khung đã ẩn
  // hết ở trên, dừng luôn, không vẽ nội dung gì.
  if (!subTab) return;

  if (subTab === 'PRICE') {
    // Form tạo đề xuất (Bán Buôn/Bán Lẻ) ĐÃ CHUYỂN khỏi Hỗ Trợ IT (10/2026) sang module-vanhanh.js/
    // module-muahang.js — tab này giờ CHỈ còn xem danh sách + xử lý (Duyệt/Từ chối/Nhận xử lý/Áp giá),
    // không còn khởi tạo form nào ở đây nữa (xem chú thích đầu itSupportSection.html). Panel quản trị
    // "📐 Mẫu Giá" ĐÃ CHUYỂN sang "⚙️ Hệ Thống → Cấu Hình Nghiệp Vụ" (10/2026, theo yêu cầu người dùng —
    // xem #businessConfigSection/setBizConfigPriceTab() ở systemSection.html/module-itsupport-price.js),
    // KHÔNG còn render ở đây nữa.
    renderItPriceApprovals();
  }
  if (subTab === 'TICKET') {
    document.getElementById('itTicketCode').value = generateItTicketCode();
    renderDynamicInputsForModule('IT_TICKET', 'dynamicFieldsContainer_IT_TICKET');
    renderItTickets();
  }
  if (subTab === 'RENEWAL') {
    renderDynamicInputsForModule('IT_RENEWAL', 'dynamicFieldsContainer_IT_RENEWAL');
    renderItServiceRenewals();
  }
  if (subTab === 'DSMARTPRICE') {
    initDsmartPriceTab();
  }
}

// ----- 🏷️ Phê Duyệt Giá -----
// Đề xuất giờ nộp bằng cách tải lên 1 tệp Excel bảng giá (nhiều dòng/mặt hàng cùng lúc, xem
// lib/priceFileParser.js) thay vì nhập tay 1 mặt hàng — đọc + xem trước ngay ở form tạo (parse-file),
// rồi echo lại kết quả kèm request tạo (giống hệt luồng danh mục VPP ở onVppCatalogFileChange()).
let itPricePendingFile = null; // { items, fileUrl, fileName } — kết quả đọc file gần nhất, chờ gửi

// Hiển thị bảng xem trước ĐÚNG theo tên cột của Mẫu Giá đã chọn (data.columnLabels, do server trả về từ
// POST /api/it-price/parse-file — xem lib/priceFileParser.js) — mỗi dòng chỉ còn 1 object `it.values`
// generic (key = key cột, value = nội dung ô nguyên văn dạng chuỗi), KHÔNG còn khái niệm cột nào là
// "tên"/"giá" (đã bỏ hẳn — xem ghi chú đầu lib/priceFileParser.js). Khi chưa chọn Mẫu Giá nào, columnLabels
// là bộ nhãn mặc định (DEFAULT_COLUMN_LABELS ở server).
// LỖI ĐÃ VÁ (11/2026, phản hồi người dùng kèm ảnh chụp — cột "Margin bán lẻ" hiện "0.252054..." thay vì
// "25.21%"): lib/priceFileParser.js chỉ tự nhân 100 khi Ô GỐC trong file Excel được chính người tải lên
// định dạng "%" (đọc number format của ô, xem isPercentNumFmt()) — cột Margin/Chiết Khấu rất hay là kết
// quả 1 công thức (=(Giá bán-Giá vốn)/Giá bán) mà người lập bảng KHÔNG định dạng lại ô là "%", nên bị đọc
// nguyên dạng phân số. KHÔNG sửa gì ở khâu đọc/lưu file (đúng yêu cầu người dùng "file người ta up lên
// như nào thì để nguyên như vậy") — chỉ thêm bước ĐỊNH DẠNG LẠI KHI HIỂN THỊ cho các cột có nhãn chứa
// "Margin"/"Chiết Khấu" (nhãn cột do chính Mẫu Giá admin đặt tên, không đoán theo nội dung ô): giá trị
// ≤ 1 coi là phân số (nhân 100), giá trị > 1 coi là đã sẵn dạng số phần trăm (trường hợp ô gốc ĐÃ được
// định dạng "%", lib/priceFileParser.js đã nhân 100 nhưng chưa làm tròn/thêm dấu %) — cả 2 trường hợp
// đều làm tròn 2 số thập phân + thêm "%". Áp dụng chung cho Margin/Chiết Khấu Bán Lẻ LẪN Bán Buôn vì 2
// luồng này dùng chung đúng 1 hàm render (xem renderItPriceFilePreview()/renderItPriceModal() bên dưới).
// LOẠI TRỪ cột "Hình Thức Chiết Khấu" (giá trị PHÂN LOẠI kiểu "1"/"2", KHÔNG phải số %, xem screenshot
// người dùng gửi — cột cuối toàn giá trị "2") — nhãn này VẪN chứa chữ "chiết khấu" nên phải loại trừ
// riêng bằng cụm "hình thức", không chỉ dựa 1 từ khoá "chiết khấu"/"margin" là đủ.
const IT_PRICE_PERCENT_LABEL_RE = /margin|chiet ?khau/;
const IT_PRICE_NON_PERCENT_LABEL_RE = /hinh ?thuc/;
function isItPricePercentColumn(col) {
  const norm = stripVnDiacritics(String(col?.label || '')).toLowerCase();
  return IT_PRICE_PERCENT_LABEL_RE.test(norm) && !IT_PRICE_NON_PERCENT_LABEL_RE.test(norm);
}
// isItPriceCurrencyColumn()/isItPriceQuantityColumn() (11/2026, yêu cầu người dùng "cho xem thông tin
// trên web các giá trị giống hệt khi nhập excel... cột %, đơn giá, số lượng phải chính xác theo định
// dạng") — CÙNG kiểu nhận diện theo nhãn cột (không phân biệt hoa/thường/dấu) như isItPricePercentColumn()
// ở trên, mở rộng thêm 2 nhóm cột trước đây hiển thị NGUYÊN VĂN chuỗi thô từ Excel (không có phân cách
// nghìn) — ưu tiên kiểm percent TRƯỚC (loại trừ lẫn nhau) vì nhãn vd "% Chiết Khấu" có thể trùng từ khoá
// với "chiết khấu" ở cả 2 nhóm nếu không cẩn thận.
const IT_PRICE_CURRENCY_LABEL_RE = /don ?gia|thanh ?tien|gia ?ban|gia ?von|gia ?nhap|^gia\b/;
const IT_PRICE_QUANTITY_LABEL_RE = /so ?luong|\bsl\b/;
function isItPriceCurrencyColumn(col) {
  if (isItPricePercentColumn(col)) return false;
  const norm = stripVnDiacritics(String(col?.label || '')).toLowerCase();
  return IT_PRICE_CURRENCY_LABEL_RE.test(norm);
}
function isItPriceQuantityColumn(col) {
  if (isItPricePercentColumn(col) || isItPriceCurrencyColumn(col)) return false;
  const norm = stripVnDiacritics(String(col?.label || '')).toLowerCase();
  return IT_PRICE_QUANTITY_LABEL_RE.test(norm);
}
function formatItPriceCellValue(col, rawValue) {
  const raw = rawValue == null ? '' : String(rawValue);
  if (!raw) return raw;
  if (isItPricePercentColumn(col)) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return raw;
    const pct = Math.abs(num) <= 1 ? num * 100 : num;
    return `${pct.toFixed(2)}%`;
  }
  if (isItPriceCurrencyColumn(col)) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return raw;
    return `${num.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} đ`;
  }
  if (isItPriceQuantityColumn(col)) {
    const num = Number(raw);
    if (!Number.isFinite(num)) return raw;
    return num.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  }
  // Mọi cột số KHÁC không thuộc 3 nhóm trên (VD "Tỷ lệ %", "CP"...) — nếu giá trị có phần thập phân thì
  // làm tròn còn 2 số (yêu cầu người dùng 11/2026 "làm tròn tất cả các cột đằng sau dấu chấm chỉ còn 2 số
  // hàng chục"); mã hàng/STT dạng số nguyên không có dấu chấm nên không bị ảnh hưởng. CHỈ đổi cách hiển
  // thị — không đụng tới dữ liệu gốc/file Excel tải về.
  if (raw.includes('.') || raw.includes(',')) {
    const num = Number(raw.replace(',', '.'));
    if (Number.isFinite(num)) return num.toFixed(2);
  }
  return raw;
}
function itPriceCellHTML(it, col) {
  return escapeHtml(formatItPriceCellValue(col, it.values?.[col.key]));
}

// Cảnh báo (11/2026, yêu cầu người dùng) khi Mẫu Giá/tệp đã có sẵn 1 cột tên "STT" — Phiếu Phê Duyệt tự
// đánh số thứ tự riêng (xem buildItPriceWholesaleApprovalSlipHTML()) nên cột "STT" đọc từ file là thừa,
// bị loại khỏi phiếu khi hiển thị. Chỉ CẢNH BÁO (không chặn nộp), để người dùng tự dọn ở Mẫu Giá/tệp gốc.
function isItPriceSttColumn(col) {
  return stripVnDiacritics(String(col?.label || '')).toLowerCase().trim() === 'stt';
}

function renderItPriceFilePreview(data) {
  const columnLabels = data.columnLabels && data.columnLabels.length ? data.columnLabels : [{ key: 'c0', label: 'Dữ liệu' }];
  document.getElementById('itPriceFilePreviewCount').innerText = data.items.length;
  document.getElementById('itPriceFilePreviewSttWarning')?.classList.toggle('hidden', !columnLabels.some(isItPriceSttColumn));
  document.getElementById('itPriceFilePreviewHead').innerHTML = `<tr>${columnLabels.map(col =>
    `<th class="border p-1">${escapeHtml(col.label)}</th>`
  ).join('')}</tr>`;
  document.getElementById('itPriceFilePreviewBody').innerHTML = data.items.map(it => `<tr>${columnLabels.map(col =>
    `<td class="border p-1">${itPriceCellHTML(it, col)}</td>`
  ).join('')}</tr>`).join('');
  document.getElementById('itPriceFilePreviewWrap').classList.remove('hidden');
}

async function parseItPriceFileForPreview(file) {
  const statusEl = document.getElementById('itPriceFileStatus');
  statusEl.innerText = '⏳ Đang đọc file...';
  const formData = new FormData();
  formData.append('file', file);
  const masterListId = document.getElementById('itPriceMasterListSelect')?.value;
  if (masterListId) formData.append('masterListId', masterListId);
  try {
    const res = await fetch('/api/it-price/parse-file', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    itPricePendingFile = data;
    statusEl.innerText = `✅ Đọc thành công ${data.items.length} dòng giá từ file "${data.fileName}".`;
    renderItPriceFilePreview(data);
  } catch (err) {
    statusEl.innerText = `⛔ ${err.message}`;
  }
}

async function onItPriceFileChange(event) {
  // Input này đã có data-op-change nghiệp vụ riêng (đọc/xem trước bảng giá) từ trước khi có mẫu chip
  // "📎 tên file [✕]" dùng chung (xem onSingleFileChosen()/core.js) — 1 input CHỈ nhận 1 data-op-change
  // duy nhất (bindCspDelegation() dùng addEventListener 'change' đơn, không phải mảng) nên KHÔNG thể gắn
  // thêm data-op-change="onSingleFileChosen" song song ở HTML như các input file khác trong đợt UX này
  // — gọi trực tiếp ngay đây để vẫn có chip, không đụng logic đọc file bên dưới.
  onSingleFileChosen(event.target, 'itPriceFileChip');
  const file = event.target.files[0];
  itPricePendingFile = null;
  document.getElementById('itPriceFilePreviewWrap').classList.add('hidden');
  const statusEl = document.getElementById('itPriceFileStatus');
  if (!file) { statusEl.innerText = ''; return; }
  await parseItPriceFileForPreview(file);
  if (!itPricePendingFile) clearSingleFileInput('itPriceFileInput', 'itPriceFileChip'); // dọn luôn chip — khớp lý do ở module-vpp.js onVppCatalogFileChange().
}

// Đổi Mẫu Giá SAU KHI đã chọn sẵn 1 tệp bảng giá — đọc lại tệp đó (còn nguyên trong ô chọn file) để dò
// lại đúng cột theo mẫu mới chọn, không bắt người dùng phải chọn lại tệp.
async function onItPriceMasterListChange() {
  updateItPriceMasterListDownloadLink();
  const fileInput = document.getElementById('itPriceFileInput');
  const file = fileInput?.files?.[0];
  if (!file) return;
  await parseItPriceFileForPreview(file);
}

// Cập nhật link "Tải Mẫu Giá này về" ngay dưới dropdown chọn mẫu trong form tạo đề xuất — để người đề
// xuất tải đúng file mẫu (khuôn cột) đang chọn về làm theo trước khi nộp bảng giá của mình.
function updateItPriceMasterListDownloadLink() {
  const link = document.getElementById('itPriceMasterListDownloadLink');
  if (!link) return;
  const masterListId = document.getElementById('itPriceMasterListSelect')?.value;
  const list = masterListId ? (DB.itPriceMasterLists || []).find(m => String(m.id) === masterListId) : null;
  if (!list) { link.classList.add('hidden'); return; }
  link.href = attachmentDownloadUrl(list.fileUrl, null, list.fileName);
  link.classList.remove('hidden');
}

// ============ Modal dùng chung "Gán vai trò cột" ============
// Dùng khi đọc xong 1 file Excel BẤT KỲ (không "nhận diện" cột theo từ khoá nữa) — hiện danh sách cột
// đọc được, người dùng tự chọn cột nào ứng với từng vai trò nghiệp vụ bắt buộc/tuỳ chọn. Trả về Promise
// resolve {picked: {roleKey: colIdx}, extraIdx: [colIdx chưa gán vai trò nào]} hoặc null nếu bấm Hủy.
// columns: mảng string (nhãn cột, đúng thứ tự trong file) — roles: [{key,label,required}].
let colRoleModalState = null;
function openColumnRoleMappingModal(columns, { title, hint, roles }) {
  return new Promise((resolve) => {
    colRoleModalState = { columns, roles, resolve };
    document.getElementById('colRoleModalTitle').innerText = title || 'Gán vai trò cột';
    document.getElementById('colRoleModalHint').innerText = hint || `File có ${columns.length} cột: ${columns.join(', ')}.`;
    const optionsHTML = `<option value="">-- Không có --</option>` + columns.map((c, i) => `<option value="${i}">${escapeHtml(c)}</option>`).join('');
    document.getElementById('colRoleModalFields').innerHTML = roles.map(r => `
      <div>
        <label class="block font-semibold text-gray-600 mb-1">${escapeHtml(r.label)}${r.required ? ' <span class="text-red-500">*</span>' : ''}</label>
        <select id="colRoleSel_${r.key}" class="w-full border p-1.5 rounded bg-white"></select>
      </div>
    `).join('');
    roles.forEach(r => { document.getElementById(`colRoleSel_${r.key}`).innerHTML = optionsHTML; });
    document.getElementById('colRoleModal').classList.remove('hidden');
  });
}
function closeColRoleModal(result) {
  document.getElementById('colRoleModal').classList.add('hidden');
  const resolve = colRoleModalState?.resolve;
  colRoleModalState = null;
  if (resolve) resolve(result);
}
function confirmColRoleModal() {
  const { columns, roles } = colRoleModalState;
  const picked = {};
  const usedIdx = new Set();
  for (const r of roles) {
    const val = document.getElementById(`colRoleSel_${r.key}`).value;
    if (val === '') {
      if (r.required) return alert(`Vui lòng chọn cột cho "${r.label}".`);
      continue;
    }
    const idx = Number(val);
    if (usedIdx.has(idx)) return alert(`Cột "${columns[idx]}" đã được gán cho vai trò khác — mỗi cột chỉ gán được 1 vai trò.`);
    usedIdx.add(idx);
    picked[r.key] = idx;
  }
  const extraIdx = columns.map((_, i) => i).filter(i => !usedIdx.has(i));
  closeColRoleModal({ picked, extraIdx });
}

// ============ Mẫu Giá (khuôn cột) — quản lý (chỉ admin, xem #businessConfigSection) ============
// Mỗi thao tác (thêm/thay file/xoá) LƯU NGAY sau khi xong — khác kiểu draft-rồi-bấm-Lưu-1-lần của
// "Nhóm Không Cấp Văn Phòng Phẩm" vì mỗi thao tác ở đây vốn đã là 1 round-trip server riêng (đọc/parse
// file), không có nhiều field rời rạc cần gộp lại thành 1 lượt lưu. Cột đọc được từ file mẫu LẤY NGUYÊN
// VĂN, lưu thẳng — CHỈ riêng "Margin"/"Chiết Khấu" (marginColumnKey/discountColumnKey, từ 9/2026 task #82,
// tách 2 cột riêng 10/2026 theo yêu cầu người dùng) là 2 gán vai trò TUỲ CHỌN admin tự chọn thêm sau khi
// đọc cột xong (xem pickMarginColumnKey() bên dưới) — CHỈ áp dụng Bán Buôn, Bán Lẻ không có bước này
// (không có khái niệm tier Margin/Chiết Khấu tự chọn lúc nộp, xem submitItPriceApproval()).
//
// Đợt "Cấu Hình Nghiệp Vụ" (10/2026, theo yêu cầu người dùng): màn quản trị này dời từ Hỗ Trợ IT sang
// "⚙️ Hệ Thống → Cấu Hình Nghiệp Vụ" (2 tab con thật "🏷️ Mẫu Giá Bán Lẻ"/"🏪 Mẫu Giá Bán Buôn", xem
// setBizConfigPriceTab() bên dưới) — dùng activeBizConfigPriceTab RIÊNG, TÁCH BIỆT HẲN khỏi
// activeItPriceSubTab (biến dùng ở Hỗ Trợ IT/Vận Hành/Mua Hàng cho danh sách đề xuất + form tạo) để
// tránh rò rỉ trạng thái giữa 2 màn không liên quan khi người dùng chuyển qua lại trong cùng phiên (SPA,
// không tải lại trang) — LỖI ĐÃ TRÁNH, không phải đã xảy ra: trước khi tách biến riêng này, mở "Cấu Hình
// Nghiệp Vụ > Mẫu Giá Bán Buôn" rồi sang thẳng "Hỗ Trợ IT > Phê Duyệt Giá" (chưa từng bấm lại sub-tab ở
// đó trong phiên) sẽ khiến danh sách đề xuất Bán Lẻ ở Hỗ Trợ IT hiện sai thành Bán Buôn do dùng chung 1
// biến toàn cục.
let activeBizConfigPriceTab = 'RETAIL';
function renderItPriceMasterListAdmin() {
  const tbody = document.getElementById('itPriceMasterListTableBody');
  if (!tbody) return;
  // Lọc theo đúng kênh đang mở (Bán Lẻ/Bán Buôn, mục 1 kế hoạch tách Mẫu Giá) — mẫu CŨ chưa gắn
  // priceType (tạo trước khi tách kênh) vẫn hiện ở CẢ 2 kênh (không xác định được thuộc kênh nào,
  // an toàn hơn là ẩn hẳn khỏi 1 bên khiến mẫu đang dùng dở "biến mất").
  const lists = (DB.itPriceMasterLists || []).filter(m => !m.priceType || m.priceType === activeBizConfigPriceTab);
  if (!lists.length) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center p-4 text-gray-400 italic">Chưa có Mẫu Giá nào — bấm "+ Thêm Mẫu Giá" để nạp.</td></tr>`;
    return;
  }
  // Bước chọn cột Margin/Chiết Khấu (trước đây dùng để đối chiếu số liệu lúc nộp Bán Buôn — đợt 10/2026
  // bỏ hẳn bước đối chiếu này theo yêu cầu người dùng, cột vẫn giữ lại để hiển thị tham khảo trong bảng).
  // KHÔNG áp dụng cho Bán Lẻ (Bán Lẻ không có khái niệm tier Margin/Chiết Khấu tự chọn lúc nộp — xem
  // submitItPriceApproval()) — theo xác nhận người dùng (10/2026), ẩn hẳn phần đánh dấu cột Margin/CK +
  // nút "🎯 Cột Margin/CK" khỏi bảng quản trị Mẫu Giá Bán Lẻ (cột "Các Cột Trong Mẫu" của bảng vẫn giữ
  // nguyên — tiêu đề bảng cố định 4 cột ở systemSection.html, chỉ đổi NỘI DUNG ô theo kênh), chỉ còn ở
  // Bán Buôn.
  const isWholesaleTab = activeBizConfigPriceTab === 'WHOLESALE';
  tbody.innerHTML = lists.map(m => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-semibold">${escapeHtml(m.name)}<br><a href="${attachmentDownloadUrl(m.fileUrl, null, m.fileName)}" target="_blank" class="text-xs text-sky-600 hover:underline font-medium break-all">📥 ${escapeHtml(m.fileName || '')}</a></td>
      <td class="border p-2">${(m.columns || []).map(c => {
        const tag = isWholesaleTab ? (c.key === m.marginColumnKey ? ' 🎯Margin' : (c.key === m.discountColumnKey ? ' 🎯Chiết Khấu' : '')) : '';
        const cls = tag ? 'bg-amber-100 text-amber-800 font-bold' : 'bg-gray-100 text-gray-700';
        return `<span class="inline-block px-1.5 py-0.5 rounded text-[11px] mr-1 mb-1 ${cls}">${escapeHtml(c.label)}${tag}</span>`;
      }).join('')}
        ${isWholesaleTab && !m.marginColumnKey && !m.discountColumnKey ? '<div class="text-[11px] text-gray-400 italic mt-1">Chưa gán cột Margin/Chiết Khấu</div>' : ''}</td>
      <td class="border p-2">${escapeHtml(m.uploadedByName || '')}<br><span class="text-[11px] text-gray-400">${escapeHtml(m.uploadedAt || '')}</span></td>
      <td class="border p-2 text-center space-x-1 whitespace-nowrap">
        <button type="button" data-op="renameItPriceMasterList" data-arg0="${m.id}" class="px-2 py-1 bg-gray-200 text-gray-700 rounded text-[11px] font-bold hover:bg-gray-300">✏️ Đổi tên</button>
        ${isWholesaleTab ? `<button type="button" data-op="setItPriceMasterListMarginColumn" data-arg0="${m.id}" class="px-2 py-1 bg-amber-500 text-white rounded text-[11px] font-bold hover:bg-amber-600">🎯 Cột Margin/CK</button>` : ''}
        <button type="button" data-op="replaceItPriceMasterListFile" data-arg0="${m.id}" class="px-2 py-1 bg-sky-600 text-white rounded text-[11px] font-bold hover:bg-sky-700">🔄 Thay mẫu</button>
        <button type="button" data-op="deleteItPriceMasterList" data-arg0="${m.id}" class="px-2 py-1 bg-red-600 text-white rounded text-[11px] font-bold hover:bg-red-700">🗑️ Xoá</button>
      </td>
    </tr>
  `).join('');
}

// 2 sub-tab con của "⚙️ Hệ Thống → Cấu Hình Nghiệp Vụ" — gọi từ setSystemSubTab() (module-hethong-tabs.js)
// khi vào tab BIZCONFIG lần đầu/mỗi lần quay lại, VÀ trực tiếp từ 2 nút bấm trong #businessConfigSection.
function setBizConfigPriceTab(tab) {
  activeBizConfigPriceTab = tab === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';
  const activeCls = 'px-3 py-1.5 rounded text-xs font-bold bg-teal-700 text-white';
  const inactiveCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  document.getElementById('btnBizConfigPriceRetail').className = activeBizConfigPriceTab === 'RETAIL' ? activeCls : inactiveCls;
  document.getElementById('btnBizConfigPriceWholesale').className = activeBizConfigPriceTab === 'WHOLESALE' ? activeCls : inactiveCls;
  renderItPriceMasterListAdmin();
}

// Cho admin chọn (TUỲ CHỌN) 2 cột RIÊNG trong "columns" đóng vai trò "Margin (%)" và "Chiết Khấu (%)" —
// dùng lại modal dùng chung "Gán vai trò cột" (#colRoleModal, xem openColumnRoleMappingModal() ở trên).
// CHỈ áp dụng Bán Buôn — Bán Lẻ đã ẩn hẳn bước này, xem renderItPriceMasterListAdmin(). Đợt 10/2026 (theo
// yêu cầu người dùng): bỏ hẳn bước đối chiếu số liệu thật trong file với mức người đề xuất chọn lúc nộp
// (trước đây dùng {marginColumnKey, discountColumnKey} để tự so khớp, nay KHÔNG còn đối chiếu/cảnh báo gì
// nữa) — giữ lại đúng bước gán cột này để hiển thị tham khảo trong bảng Mẫu Giá, không đụng gì khác. Bấm
// Hủy modal = coi như không chọn cột nào, KHÔNG huỷ luôn thao tác thêm/thay Mẫu Giá đang làm dở. Trả về
// {marginColumnKey, discountColumnKey} (mỗi field có thể null nếu không chọn).
async function pickMarginColumnKey(columns) {
  if (!columns || !columns.length) return { marginColumnKey: null, discountColumnKey: null };
  const result = await openColumnRoleMappingModal(columns.map(c => c.label), {
    title: '🎯 Chọn Cột Margin / Chiết Khấu (tuỳ chọn, 2 cột riêng)',
    hint: 'Nếu file mẫu này có cột thể hiện % Margin và/hoặc % Chiết Khấu, chọn đúng cột tương ứng để lưu lại tham khảo trong bảng Mẫu Giá. Để trống (bấm Hủy) nếu không dùng.',
    roles: [
      { key: 'margin', label: 'Cột Margin (%)', required: false },
      { key: 'discount', label: 'Cột Chiết Khấu (%)', required: false }
    ]
  });
  if (!result) return { marginColumnKey: null, discountColumnKey: null };
  const marginIdx = result.picked?.margin;
  const discountIdx = result.picked?.discount;
  return {
    marginColumnKey: (marginIdx !== undefined && marginIdx !== '') ? columns[Number(marginIdx)].key : null,
    discountColumnKey: (discountIdx !== undefined && discountIdx !== '') ? columns[Number(discountIdx)].key : null
  };
}

async function setItPriceMasterListMarginColumn(id) {
  const list = (DB.itPriceMasterLists || []).find(m => m.id === id);
  if (!list) return;
  const { marginColumnKey, discountColumnKey } = await pickMarginColumnKey(list.columns);
  const snapshot = [...(DB.itPriceMasterLists || [])];
  DB.itPriceMasterLists = snapshot.map(m => m.id === id ? { ...m, marginColumnKey, discountColumnKey } : m);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('itPriceMasterLists', { baseline: snapshot });
  if (!saved) { DB.itPriceMasterLists = snapshot; return; }
  logSystemAction('IT_SUPPORT', 'SET_IT_PRICE_MARGIN_COLUMN', `Gán cột Margin/Chiết Khấu cho Mẫu Giá "${list.name}"${(marginColumnKey || discountColumnKey) ? '' : ' (bỏ gán)'}`, 'SUCCESS');
  renderItPriceMasterListAdmin();
}

// Đọc + parse 1 file Excel mẫu qua route riêng (admin-only) — CHỈ trả về khuôn cột (columns), không có
// dữ liệu — Promise<{columns,fileUrl,fileName}> hoặc null nếu người dùng bấm Hủy chọn file/có lỗi (đã
// tự alert).
// LỖI ĐÃ VÁ (báo cáo 10/2026 — "ấn + Thêm Mẫu Giá không có phản ứng" ở CẢ Bán Lẻ/Bán Buôn): đây là input
// file DUY NHẤT trong toàn hệ thống KHÔNG dùng data-op-change (mọi input file khác đều bind trực tiếp
// qua bindCspDelegation, xem itPriceFileInput/vppCatalogFileInput...) mà dựng riêng 1 Promise, chỉ
// resolve() khi bắt được sự kiện "change" (chọn xong file). Hộp thoại chọn file của hệ điều hành KHÔNG
// bao giờ bắn "change" nếu người dùng bấm Hủy/đóng đi — trước đây thiếu xử lý "cancel" nên Promise treo
// VĨNH VIỄN, kéo theo el.dataset.opInFlight của nút gọi hàm này (gán trong runCspOp(), xem core.js) cũng
// treo mãi — nút "+ Thêm Mẫu Giá"/"🔄 Thay mẫu" bị khoá cứng, bấm lại sau đó KHÔNG còn phản ứng gì (đúng
// hiện tượng người dùng báo, dễ dính chỉ với 1 lần lỡ tay bấm Hủy hộp thoại). "cancel" là sự kiện chuẩn
// trên input[type=file] (mọi trình duyệt hiện đại) bắn ra đúng khi đóng hộp thoại mà KHÔNG chọn file nào.
// LỖI THẬT phát hiện lúc điều tra test-it-price-master-list-add.js (rà soát trước go-live, 11/2026):
// cùng lớp lỗi "Hủy hộp thoại" đã vá ở trên (Promise chỉ resolve() khi bắt được 'change'), nhưng với 1
// đường vào KHÁC — chọn 1 file có NỘI DUNG không khớp đuôi khai báo (VD .txt đổi tên thành .xlsx). Lớp
// kiểm tra chữ ký file TOÀN TRANG (core.js, document.addEventListener('change', ..., true)) chặn đúng sự
// kiện 'change' gốc ở CAPTURE phase trước khi tới được `input.onchange` ở trên — tự alert() + xoá input
// rồi KHÔNG re-dispatch 'change' nào cả (đúng, vì file không hợp lệ) nhưng cũng không có gì báo lại cho
// Promise đang chờ ở đây -> treo VĨNH VIỄN, kéo theo opInFlight của nút "+ Thêm Mẫu Giá"/"🔄 Thay mẫu"
// khoá cứng mãi — giống hệt hiện tượng "Hủy hộp thoại" nhưng KHÔNG được vá cùng đợt đó. core.js giờ tự
// phát thêm 1 custom event 'file-signature-rejected' trên CHÍNH input lúc từ chối — lắng nghe đúng event
// đó để resolve(null) kịp thời, cùng khuôn xử lý 'cancel' ở dưới.
function pickAndParseMasterListFile() {
  return new Promise((resolve) => {
    const input = document.getElementById('itPriceMasterListFileInput');
    input.value = '';
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      input.onchange = null;
      input.oncancel = null;
      input.removeEventListener('file-signature-rejected', onSigRejected);
      resolve(value);
    };
    const onSigRejected = () => finish(null);
    input.onchange = async () => {
      const file = input.files[0];
      if (!file) return finish(null);
      const formData = new FormData();
      formData.append('file', file);
      try {
        const res = await fetch('/api/it-price/master-list/parse-file', { method: 'POST', body: formData });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
        finish(data);
      } catch (err) {
        alert(`⛔ ${err.message}`);
        finish(null);
      }
    };
    input.oncancel = () => finish(null);
    input.addEventListener('file-signature-rejected', onSigRejected);
    input.click();
  });
}

function itPriceColumnListText(columns) {
  return (columns || []).map(c => c.label).join(', ');
}

async function addItPriceMasterList() {
  const parsed = await pickAndParseMasterListFile();
  if (!parsed) return;
  const name = prompt(`Nhập Tên Mẫu Giá (VD: "Mẫu giá Q3/2026", "Mẫu giá ngành thực phẩm"):`);
  if (name === null) return;
  if (!name.trim()) return alert('Vui lòng nhập tên mẫu giá.');
  // Bước chọn cột Margin/Chiết Khấu CHỈ áp dụng Bán Buôn (xem renderItPriceMasterListAdmin()) — Bán Lẻ
  // không có khái niệm tier Margin/Chiết Khấu tự chọn lúc nộp nên bỏ qua hẳn, không hỏi admin.
  const { marginColumnKey, discountColumnKey } = activeBizConfigPriceTab === 'WHOLESALE'
    ? await pickMarginColumnKey(parsed.columns)
    : { marginColumnKey: null, discountColumnKey: null };

  const entry = {
    id: Date.now(), name: name.trim(),
    fileUrl: parsed.fileUrl, fileName: parsed.fileName, columns: parsed.columns, marginColumnKey, discountColumnKey,
    // Gắn đúng kênh đang mở lúc tạo (mục 1 kế hoạch) — trước đây KHÔNG có field này nên 1 mẫu bị dùng
    // chung/xoá nhầm giữa Bán Lẻ và Bán Buôn.
    priceType: activeBizConfigPriceTab,
    uploadedBy: currentUser.username, uploadedByName: currentUser.name,
    uploadedAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  };
  const snapshot = [...(DB.itPriceMasterLists || [])];
  DB.itPriceMasterLists = [...snapshot, entry];
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('itPriceMasterLists', { baseline: snapshot });
  if (!saved) { DB.itPriceMasterLists = snapshot; return; }
  logSystemAction('IT_SUPPORT', 'ADD_IT_PRICE_MASTER_LIST', `Thêm Mẫu Giá "${entry.name}" (${entry.columns.length} cột)`, 'SUCCESS');
  alert(`✅ Đã thêm Mẫu Giá "${entry.name}" (${entry.columns.length} cột).`);
  renderItPriceMasterListAdmin();
  // Dropdown "Mẫu Giá Phê Duyệt" ở form tạo đề xuất (renderItPriceMasterListSelect()) TRƯỚC ĐÂY không
  // được vẽ lại ở đây — mẫu VỪA thêm không hiện ngay cho người đề xuất (kể cả khi họ vừa là admin), phải
  // đổi sub-tab/tải lại trang mới thấy. deleteItPriceMasterList() bên dưới đã làm đúng (gọi cả 2 hàm),
  // add/replace/rename lại thiếu — bổ sung cho nhất quán.
  renderItPriceMasterListSelect();
}

async function replaceItPriceMasterListFile(id) {
  const list = (DB.itPriceMasterLists || []).find(m => m.id === id);
  if (!list) return;
  if (!confirm(`Thay mẫu mới cho "${list.name}"? Khuôn cột hiện tại (${itPriceColumnListText(list.columns)}) sẽ bị THAY THẾ hoàn toàn.`)) return;
  const parsed = await pickAndParseMasterListFile();
  if (!parsed) return;
  // Khuôn cột đổi hẳn -> cột Margin/Chiết Khấu gán trước đó (nếu có) hoàn toàn có thể không còn đúng vị
  // trí/tên -> luôn hỏi lại từ đầu (không tự giữ marginColumnKey/discountColumnKey cũ). CHỈ hỏi cho Bán
  // Buôn (xem renderItPriceMasterListAdmin()/addItPriceMasterList()) — Bán Lẻ bỏ qua hẳn bước này.
  const { marginColumnKey, discountColumnKey } = activeBizConfigPriceTab === 'WHOLESALE'
    ? await pickMarginColumnKey(parsed.columns)
    : { marginColumnKey: null, discountColumnKey: null };

  const snapshot = [...(DB.itPriceMasterLists || [])];
  DB.itPriceMasterLists = snapshot.map(m => m.id === id ? {
    ...m, fileUrl: parsed.fileUrl, fileName: parsed.fileName, columns: parsed.columns, marginColumnKey, discountColumnKey,
    uploadedBy: currentUser.username, uploadedByName: currentUser.name, uploadedAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  } : m);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('itPriceMasterLists', { baseline: snapshot });
  if (!saved) { DB.itPriceMasterLists = snapshot; return; }
  logSystemAction('IT_SUPPORT', 'REPLACE_IT_PRICE_MASTER_LIST', `Thay mẫu Mẫu Giá "${list.name}" (${parsed.columns.length} cột)`, 'SUCCESS');
  alert(`✅ Đã cập nhật "${list.name}" (${parsed.columns.length} cột).`);
  renderItPriceMasterListAdmin();
  renderItPriceMasterListSelect(); // Xem chú thích ở addItPriceMasterList() — cùng lỗi thiếu vẽ lại dropdown.
}

async function renameItPriceMasterList(id) {
  const list = (DB.itPriceMasterLists || []).find(m => m.id === id);
  if (!list) return;
  const name = prompt('Tên mới cho Mẫu Giá:', list.name);
  if (name === null) return;
  if (!name.trim()) return alert('Vui lòng nhập tên mẫu giá.');
  const snapshot = [...(DB.itPriceMasterLists || [])];
  DB.itPriceMasterLists = snapshot.map(m => m.id === id ? { ...m, name: name.trim() } : m);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('itPriceMasterLists', { baseline: snapshot });
  if (!saved) { DB.itPriceMasterLists = snapshot; return; }
  renderItPriceMasterListAdmin();
  renderItPriceMasterListSelect(); // Xem chú thích ở addItPriceMasterList() — cùng lỗi thiếu vẽ lại dropdown.
}

async function deleteItPriceMasterList(id) {
  const list = (DB.itPriceMasterLists || []).find(m => m.id === id);
  if (!list) return;
  if (!confirm(`Xoá Mẫu Giá "${list.name}"? Các đề xuất đã nộp trước đây theo mẫu này vẫn giữ nguyên (đã lưu sẵn tên cột lúc nộp) — chỉ những đề xuất MỚI sau này không còn chọn được mẫu này nữa.`)) return;
  const snapshot = [...(DB.itPriceMasterLists || [])];
  DB.itPriceMasterLists = snapshot.filter(m => m.id !== id);
  // LỖI ĐÃ VÁ (rà soát toàn hệ thống 10/2026) — thiếu baseline gây 409 giả.
  const saved = await syncStorage('itPriceMasterLists', { baseline: snapshot });
  if (!saved) { DB.itPriceMasterLists = snapshot; return; }
  logSystemAction('IT_SUPPORT', 'DELETE_IT_PRICE_MASTER_LIST', `Xoá Mẫu Giá "${list.name}"`, 'SUCCESS');
  renderItPriceMasterListAdmin();
  renderItPriceMasterListSelect();
}

// Dropdown "Mẫu Giá Phê Duyệt" ở form tạo đề xuất — MỌI người đề xuất thấy được (không riêng admin,
// khác itPriceMasterListAdminWrap ở trên), tự ẩn hẳn nếu chưa có mẫu nào để đỡ rối form.
function renderItPriceMasterListSelect() {
  const wrap = document.getElementById('itPriceMasterListSelectWrap');
  const select = document.getElementById('itPriceMasterListSelect');
  if (!wrap || !select) return;
  // Mirror đúng bộ lọc priceType ở renderItPriceMasterListAdmin() — người đề xuất chỉ chọn được mẫu
  // đúng kênh mình đang nộp (hoặc mẫu cũ chưa gắn kênh).
  const lists = (DB.itPriceMasterLists || []).filter(m => !m.priceType || m.priceType === activeItPriceSubTab);
  wrap.classList.toggle('hidden', lists.length === 0);
  if (!lists.length) return;
  const prevValue = select.value;
  select.innerHTML = `<option value="">-- Chọn Mẫu Giá Phê Duyệt --</option>` +
    lists.map(m => `<option value="${m.id}">${escapeHtml(m.name)} (${(m.columns || []).length} cột)</option>`).join('');
  if (lists.some(m => String(m.id) === prevValue)) select.value = prevValue;
  updateItPriceMasterListDownloadLink();
}

// Bán Buôn KHÔNG có khái niệm "Toàn bộ" — mỗi đề xuất luôn phải gắn rõ 1-nhiều siêu thị/cửa hàng cụ
// thể ("Siêu Thị Đề Xuất"), ô multi-select LUÔN hiện sẵn và LUÔN bắt buộc (xem submitItPriceApproval()/
// itPriceApprovals.extraValidate ở lib/createValidation.js). Bán Lẻ (đợt 9/2026, tách biểu mẫu theo yêu
// cầu người dùng) KHÔNG còn khái niệm này nữa — đã có "Vùng Giá Áp Dụng" đủ khoanh phạm vi, khối
// #itPriceWholesaleScopeDateWrap (gồm cả Ngày Áp Dụng/Ngày Hết Hiệu Lực) ẩn hẳn khỏi Bán Lẻ, xem
// setItPriceSubTab()/resetItPriceForm() ở dưới.
// Nguồn gợi ý cho ô "🏷️ Ngành Hàng Áp Dụng" — lọc theo đúng phòng ban đề xuất (itPriceApprovals WHOLESALE
// luôn forceOwnDept, xem lib/createValidation.js): mã KHÔNG khai `dept` (dùng chung mọi phòng ban) HOẶC
// `dept` khớp ĐÚNG currentUser.dept. Trả {value,label} cho renderMultiSelectDropdown() (value = code, ổn
// định — tham chiếu lại đúng mã ở itPriceWholesaleStoreMixedApprovalRules[].nganhHang, xem defaults.js).
function itPriceNganhHangOptionsForCurrentDept() {
  return (DB.nganhHangCatalog || [])
    .filter(n => !n.dept || n.dept === currentUser.dept)
    .map(n => ({ value: n.code, label: n.name }));
}

// LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — Phê Duyệt Giá Bán Buôn: "các trường ẩn không hiện ra khi
// tạo đơn hàng" không tìm kiếm được): p.nganhHang (🏷️ Ngành Hàng Áp Dụng, trường THẬT nhập khi tạo đề
// xuất Bán Buôn) trước đây lưu MÃ (không phải tên) và CHƯA TỪNG hiện ở modal Chi Tiết lẫn chưa được soát
// khi tìm kiếm — mirror đúng cách tra tên ở module-workflow.js (dòng hiển thị "Ngành Hàng Phụ Trách" của
// Quy Trình Giá Bán Buôn Siêu Thị), tái dùng ở cả hiển thị lẫn tìm kiếm bên dưới.
function itPriceNganhHangNames(codes) {
  if (!Array.isArray(codes) || !codes.length) return [];
  return codes.map(code => {
    const n = (DB.nganhHangCatalog || []).find(x => x.code === code);
    return n ? n.name : code;
  });
}

function applyItPriceStoreScopeUIForSubTab() {
  const isWholesale = activeItPriceSubTab === 'WHOLESALE';
  const wrap = document.getElementById('itPriceWholesaleScopeDateWrap');
  if (wrap) wrap.classList.toggle('hidden', !isWholesale);
  // itPriceEffectiveDate có thể mang thuộc tính HTML "required" (mặc định TRUE ở CORE_FIELD_MANIFEST.
  // IT_PRICE, admin có thể bật/tắt qua màn Biểu Mẫu) — PHẢI gỡ khi ẩn (Bán Lẻ), nếu không trình duyệt tự
  // chặn hẳn sự kiện submit (input required+ẩn không focus được) TRƯỚC KHI submitItPriceApproval() kịp
  // chạy, khiến Bán Lẻ không gửi được gì mà không rõ lý do (lỗi thật đã gặp lúc viết test click thật).
  const effDate = document.getElementById('itPriceEffectiveDate');
  if (effDate) effDate.required = isWholesale;
  if (isWholesale) {
    renderMultiSelectDropdown('itPriceStoreScopeStoresMultiSelect', DB.stores || [], getMultiSelectValues('itPriceStoreScopeStoresMultiSelect'), {
      placeholder: '🔍 Tìm siêu thị/cửa hàng để thêm...',
      emptyText: 'Chưa chọn siêu thị/cửa hàng nào.'
    });
    renderMultiSelectDropdown('itPriceNganhHangMultiSelect', itPriceNganhHangOptionsForCurrentDept(), getMultiSelectValues('itPriceNganhHangMultiSelect'), {
      placeholder: '🔍 Tìm ngành hàng để thêm... (từ Danh Mục Ngành Hàng)',
      emptyText: 'Chưa chọn ngành hàng nào.',
      chipClass: 'bg-emerald-100 text-emerald-800', hoverClass: 'hover:bg-emerald-50'
    });
  }
}

// "Ngày hết hiệu lực" — chọn "Khác" mới hiện ô nhập ngày thật, bắt buộc (server tự xác minh lại y hệt ở
// itPriceApprovals.extraValidate). Mặc định "Vĩnh viễn" (PERMANENT) — không nhập ngày hết hiệu lực nào.
function onItPriceExpiryModeChange() {
  const mode = document.getElementById('itPriceExpiryMode').value;
  document.getElementById('itPriceExpiryDateWrap').classList.toggle('hidden', mode !== 'OTHER');
}

async function submitItPriceApproval(e) {
  e.preventDefault();
  const code = document.getElementById('itPriceCode').value.trim();
  if (DB.itPriceApprovals.some(p => p.code === code)) {
    return alert('Mã đề xuất đã tồn tại!');
  }
  if (!itPricePendingFile) return alert('Vui lòng chọn tệp bảng giá (.xlsx) cần duyệt!');
  const masterListId = document.getElementById('itPriceMasterListSelect')?.value || null;
  // Đã có Mẫu Giá nào trong hệ thống thì bắt buộc chọn đúng 1 mẫu (server tự xác minh lại y hệt ở
  // itPriceApprovals.extraValidate — đây chỉ là chặn sớm cho trải nghiệm mượt, không phải nguồn quyết
  // định). Cấu trúc cột đã được server kiểm tra + gắn columnLabels ngay lúc đọc file ở
  // parseItPriceFileForPreview() (POST /api/it-price/parse-file), itPricePendingFile chỉ echo lại kết
  // quả đó.
  if ((DB.itPriceMasterLists || []).length && !masterListId) {
    return alert('⛔ Vui lòng chọn Mẫu Giá Phê Duyệt trước khi gửi đề xuất.');
  }
  // Bán Buôn (mục B) — bắt buộc chọn đúng 1 trong 4 mức Margin/Chiết Khấu, chặn sớm cho trải nghiệm
  // mượt (server tự xác minh lại y hệt ở itPriceApprovals.extraValidate, không tin giá trị client gửi).
  if (activeItPriceSubTab === 'WHOLESALE' && !document.getElementById('itPriceTier').value) {
    return alert('⛔ Vui lòng chọn Mức Margin/Chiết Khấu áp dụng.');
  }
  // "Đơn Vị Áp Dụng Giá Bán Buôn" — bắt buộc cho Bán Buôn, chặn sớm cho trải nghiệm mượt (server tự xác
  // minh lại y hệt ở itPriceApprovals.extraValidate, không tin giá trị client gửi).
  const wholesaleApplyUnit = document.getElementById('itPriceWholesaleApplyUnit').value.trim();
  if (activeItPriceSubTab === 'WHOLESALE' && !wholesaleApplyUnit) {
    return alert('⛔ Vui lòng nhập Đơn Vị Áp Dụng Giá Bán Buôn.');
  }
  // "Vùng Giá Áp Dụng" — CHỈ còn ở form Bán Lẻ RIÊNG của Mua Hàng (module-muahang.js, #mhItPriceRetailZone,
  // submitMhItPriceApproval() — 10/2026, đợt tách khỏi Hỗ Trợ IT). Hàm này giờ CHỈ còn chạy cho Bán Buôn
  // (Vận Hành), nên #itPriceRetailZone không còn tồn tại ở đây — optional-chain để không vỡ nếu lỡ gọi.
  const priceZone = document.getElementById('itPriceRetailZone')?.value || '';
  // "Siêu thị đề xuất"/"Ngày áp dụng"/"Ngày hết hiệu lực" — CHỈ còn áp dụng cho Bán Buôn (đợt 9/2026,
  // tách biểu mẫu theo yêu cầu người dùng: Bán Lẻ đã có "Vùng Giá Áp Dụng" đủ khoanh phạm vi, không cần
  // chọn thêm). Bán Lẻ tự gắn mặc định storeScope=ALL/ngày áp dụng=hôm nay/hết hiệu lực=Vĩnh viễn, KHÔNG
  // đọc từ input nào (3 input đó đã ẩn hẳn khỏi form Bán Lẻ — xem itSupportSection.html). Server vẫn tự
  // xác minh lại y hệt ở itPriceApprovals.extraValidate, không tin giá trị client gửi.
  const isWholesale = activeItPriceSubTab === 'WHOLESALE';
  let storeScopeMode = 'ALL', storeScopeStores = [], nganhHang = [], effectiveDate, expiryMode = 'PERMANENT', expiryDate = null;
  if (isWholesale) {
    storeScopeMode = 'OTHER';
    storeScopeStores = getMultiSelectValues('itPriceStoreScopeStoresMultiSelect');
    if (storeScopeStores.length === 0) {
      return alert('⛔ Vui lòng chọn ít nhất 1 siêu thị/cửa hàng đề xuất.');
    }
    // "🏷️ Ngành Hàng Áp Dụng" — bắt buộc, chặn sớm cho trải nghiệm mượt (server tự xác minh lại y hệt ở
    // itPriceApprovals.extraValidate, không tin giá trị client gửi).
    nganhHang = getMultiSelectValues('itPriceNganhHangMultiSelect');
    if (nganhHang.length === 0) {
      return alert('⛔ Vui lòng chọn ít nhất 1 ngành hàng áp dụng.');
    }
    effectiveDate = document.getElementById('itPriceEffectiveDate').value;
    if (!effectiveDate) return alert('⛔ Vui lòng chọn Ngày Áp Dụng.');
    expiryMode = document.getElementById('itPriceExpiryMode').value === 'OTHER' ? 'OTHER' : 'PERMANENT';
    expiryDate = expiryMode === 'OTHER' ? document.getElementById('itPriceExpiryDate').value : null;
    if (expiryMode === 'OTHER') {
      if (!expiryDate) return alert('⛔ Vui lòng chọn Ngày Hết Hiệu Lực (hoặc chọn lại "Vĩnh viễn").');
      if (expiryDate < effectiveDate) return alert('⛔ Ngày Hết Hiệu Lực phải từ Ngày Áp Dụng trở đi.');
    }
  } else {
    effectiveDate = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD theo múi giờ máy chủ, khớp DATE_RE server.
  }
  // Tài liệu bổ sung liên quan (mục A, mirror ĐÚNG extraFilesInput/extraFiles của doSubmitSubmissionReq())
  // — hoàn toàn TUỲ CHỌN, mảng rỗng nếu không chọn tệp nào.
  const extraFilesInput = document.getElementById('itPriceExtraFiles');
  let extraFiles = [];
  if (extraFilesInput.files && extraFilesInput.files.length > 0) {
    try {
      extraFiles = await Promise.all(Array.from(extraFilesInput.files).map(f => uploadFileToServer(f, 'itPrice')));
    } catch (err) {
      return alert(`⛔ Tải tài liệu bổ sung thất bại: ${err.message}`);
    }
  }
  let customData;
  try {
    customData = await collectDynamicFieldsData(itPriceDynamicModKey());
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    code,
    // Tự động gắn đúng priceType theo sub-tab con đang mở (KHÔNG có dropdown chọn tay — mục 1 kế
    // hoạch) — server tự xác minh lại giá trị hợp lệ ở itPriceApprovals.extraValidate.
    priceType: activeItPriceSubTab,
    priceTier: activeItPriceSubTab === 'WHOLESALE' ? document.getElementById('itPriceTier').value : null,
    wholesaleApplyUnit: activeItPriceSubTab === 'WHOLESALE' ? wholesaleApplyUnit : null,
    priceZone: activeItPriceSubTab === 'RETAIL' && priceZone ? priceZone : null,
    masterListId: masterListId ? Number(masterListId) : null,
    files: [{
      fileUrl: itPricePendingFile.fileUrl, fileName: itPricePendingFile.fileName,
      items: itPricePendingFile.items, columnLabels: itPricePendingFile.columnLabels
    }],
    extraFiles,
    reason: document.getElementById('itPriceReason').value.trim(),
    storeScope: { mode: storeScopeMode, stores: storeScopeStores },
    nganhHang,
    effectiveDate,
    expiryMode,
    expiryDate,
    createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    customData
  };
  // "Nhóm Phê Duyệt Cuối" (10/2026) — form này chỉ còn chạy cho Bán Buôn (ITPRICE_WHOLESALE).
  const extraApproval = readSelectedExtraApprovalLayers('ITPRICE_WHOLESALE');
  if (extraApproval.approvalLevel !== null) {
    payload.approvalLevel = extraApproval.approvalLevel;
    payload.selectedExtraApprovalLayerKeys = extraApproval.selectedLayerKeys;
    payload.selectedExtraApprovalLayerMembers = extraApproval.selectedLayerMembers;
  }

  let newItem;
  try {
    const result = await callCreateAction('itPriceApprovals', payload);
    newItem = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.itPriceApprovals.unshift(newItem);
  logSystemAction('IT_SUPPORT', 'CREATE_IT_PRICE_APPROVAL', `Tạo đề xuất duyệt giá [${code}]`, 'SUCCESS', code);

  // Mọi đề xuất giờ LUÔN đi qua đúng quy trình duyệt (phòng ban cho RETAIL, theo tier cho WHOLESALE —
  // mục B, xem resolveItPriceWorkflowConfigForItemClient()). Không còn nhánh autoApproved — xem
  // itPriceApprovals.extraValidate ở lib/createValidation.js).
  const wfConfig = resolveItPriceWorkflowConfigForItemClient(newItem);
  const firstStepApprovers = resolveEffectiveStepApprovers(wfConfig, 1);
  if (firstStepApprovers.length) {
    // LỖI ĐÃ VÁ (11/2026, người dùng phản ánh "quản lý lúc nhận được email lúc không" cho cả Phê Duyệt
    // Giá Bán Lẻ (Mua Hàng) lẫn Bán Buôn (Vận Hành)): email "Cần phê duyệt" gửi lúc NỘP ĐỀ XUẤT (ở đây)
    // trước đây LUÔN hardcode ticketType="...(Bán Buôn)" + summary=newItem.wholesaleApplyUnit dù
    // activeItPriceSubTab đang là RETAIL — với đề xuất Bán Lẻ, wholesaleApplyUnit luôn null (xem
    // lib/createValidation.js, payload.wholesaleApplyUnit = null cho RETAIL) nên summary rỗng trơn VÀ
    // tiêu đề loại phiếu ghi sai "Bán Buôn" cho cả đề xuất Bán Lẻ, khiến người duyệt dễ hiểu nhầm/bỏ qua
    // email tưởng gửi nhầm. Mirror ĐÚNG khuôn đã có sẵn ở approveItPriceConfirmed() (nhánh ADVANCED, ngay
    // dưới hàm này) — hàm đó vốn đã tính đúng theo updated.priceType, chỉ riêng điểm gọi NÀY (bước 1, lúc
    // nộp mới) bị bỏ sót khi tách Bán Lẻ/Bán Buôn.
    notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_APPROVAL_NEEDED', code, firstStepApprovers,
      `[VPDT] Đề xuất duyệt giá ${code} cần bạn phê duyệt`,
      buildApprovalNeededEmailBody({
        ticketType: newItem.priceType === 'WHOLESALE' ? 'Phê Duyệt Giá IT (Bán Buôn)' : 'Phê Duyệt Giá IT (Bán Lẻ)',
        ticketNumber: code,
        summary: newItem.wholesaleApplyUnit || (newItem.priceZone ? `Khu vực giá: ${newItem.priceZone}` : ''),
        creatorName: currentUser.name, creatorDept: newItem.dept, createdAt: newItem.createdAt,
        stepName: 'Bước 1'
      }));
  }
  alert('✅ Đã gửi đề xuất duyệt giá thành công!');

  resetItPriceForm();
  closeItPriceCreateForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderItPriceApprovals();
}

// Xem trước quy trình duyệt giá — 1 nút dùng chung cho cả 2 sub-tab con vì 2 nhánh tra cứu khác hẳn
// nhau: Bán Lẻ theo PHÒNG BAN đề xuất, Bán Buôn theo MỨC Margin/Chiết Khấu (xem 2 hàm resolve* ở
// core.js, cùng nhánh submitItPriceApproval() dùng).
function previewItPriceWorkflow() {
  if (activeItPriceSubTab === 'WHOLESALE') {
    const tier = document.getElementById('itPriceTier').value;
    if (!tier) return alert('Vui lòng chọn Mức Margin / Chiết Khấu trước khi xem quy trình!');
    // LỖI ĐÃ VÁ (10/2026, phát hiện khi viết tài liệu hướng dẫn): trước đây dùng thẳng
    // resolveItPriceTierWorkflowConfigClient(tier) — đọc approvers từ map CŨ itPriceTierWorkflows (đã lỗi
    // thời, chỉ còn giữ workflowId để biết SỐ BƯỚC kể từ khi chuyển sang Quy Trình Hỗn Hợp, xem
    // resolveItPriceWorkflowConfigForItemClient() nhánh WHOLESALE) — modal xem trước LUÔN hiện "chưa có
    // người duyệt" dù người duyệt thật (mixed-rules) đã cấu hình đúng và luồng duyệt thật vẫn chạy bình
    // thường. Mirror ĐÚNG previewOperationOrderWorkflow() (module-vanhanh.js): dựng 1 bản nháp rồi gọi
    // THẲNG resolveItPriceWorkflowConfigForItemClient() — cùng hàm mà luồng duyệt thật đang dùng.
    //
    // LỖI ĐÃ VÁ KHÁC (11/2026, báo cáo người dùng): bản nháp trước đây dùng `dept: currentUser.dept` làm
    // "siêu thị" — SAI với Bán Buôn vì người tạo đề xuất có thể ở HO (không phải tên 1 siêu thị nào) và
    // GĐST thật sự cần duyệt là của (các) siêu thị đã chọn ở ô "🏬 Siêu Thị Đề Xuất", KHÔNG phải phòng ban
    // của người xem bản xem trước. Đổi sang đọc đúng `storeScope.stores` từ picker đó (cùng field tên sẽ
    // gửi lên server lúc submit thật, xem submitItPriceApproval()).
    const draft = {
      priceType: 'WHOLESALE', priceTier: tier,
      storeScope: { stores: getMultiSelectValues('itPriceStoreScopeStoresMultiSelect') },
      nganhHang: getMultiSelectValues('itPriceNganhHangMultiSelect')
    };
    // "Nhóm Phê Duyệt Cuối" (10/2026) — nối thêm các bước đã chọn trên form (nếu có) vào bản xem trước.
    const wfConfig = appendExtraApprovalLayersForPreview(resolveItPriceWorkflowConfigForItemClient(draft), 'ITPRICE_WHOLESALE');
    return openGenericWorkflowPreviewModal(
      '🔍 Xem Trước Quy Trình Phê Duyệt Giá Bán Buôn',
      `Mức áp dụng: ${itPriceTierLabel(tier)}`,
      wfConfig,
      `Mức "${itPriceTierLabel(tier)}" chưa được cấu hình quy trình phê duyệt giá Bán Buôn.`
    );
  }
  const dept = document.getElementById('itPriceDeptDisplay').value;
  if (!dept) return alert('Tài khoản của bạn chưa được gán phòng ban nên chưa xác định được quy trình phê duyệt!');
  const wfConfig = appendExtraApprovalLayersForPreview(resolveItPriceDeptWorkflowConfigClient(dept, 'RETAIL'), 'ITPRICE_RETAIL');
  openGenericWorkflowPreviewModal(
    '🔍 Xem Trước Quy Trình Phê Duyệt Giá Bán Lẻ',
    `Phòng ban: ${dept}`,
    wfConfig,
    `Phòng ban "${dept}" chưa được cấu hình quy trình phê duyệt giá Bán Lẻ.`
  );
}

// resetItPriceForm() — nút "↺ Làm Mới" (khớp mẫu resetXxxForm dùng chung, xem CLAUDE.md/core.js
// confirmAndResetForm()) VÀ tái dùng lại cho đúng phần dọn form sau khi gửi đề xuất thành công ở trên
// (KHÔNG duplicate) — form.reset() gốc không tự sinh lại mã mới/tự set Phòng Ban/không tự xoá chip file
// đơn+nhiều nên cần dọn thêm. LƯU Ý mức Margin/Chiết Khấu (itPriceTier, chỉ áp dụng Bán Buôn): "Làm Mới"
// CHỈ xoá giá trị đã chọn của trường này về rỗng — KHÔNG tự chuyển sub-tab con Bán Lẻ/Bán Buôn
// (activeItPriceSubTab) về mặc định, vì đó là trạng thái hiển thị CHUNG của cả danh sách đề xuất bên
// dưới (setItPriceSubTab() tự lọc lại danh sách theo priceType), đổi ngầm khi bấm "Làm Mới" form sẽ gây
// bất ngờ khó hiểu hơn là có ích. itPriceTierSelectWrap vẫn tự ẩn/hiện đúng theo sub-tab đang mở như cũ.
function resetItPriceForm() {
  const formEl = document.getElementById('itPriceCreateForm');
  if (!formEl) return;
  formEl.reset();
  itPricePendingFile = null;
  document.getElementById('itPriceFileStatus').innerText = '';
  document.getElementById('itPriceFilePreviewWrap').classList.add('hidden');
  document.getElementById('itPriceCode').value = generateItPriceCode();
  document.getElementById('itPriceDeptDisplay').value = currentUser.dept;
  document.getElementById('itPriceTier').value = '';
  document.getElementById('itPriceWholesaleApplyUnit').value = '';
  // #itPriceRetailZone không còn tồn tại ở đây (chỉ Bán Buôn, xem chú thích ở submitItPriceApproval()).
  const retailZoneEl = document.getElementById('itPriceRetailZone');
  if (retailZoneEl) retailZoneEl.value = '';
  renderItPriceMasterListSelect();
  clearSingleFileInput('itPriceFileInput', 'itPriceFileChip');
  clearMultiFileInput('itPriceExtraFiles', 'itPriceExtraFilesChip');
  // "Ngày hết hiệu lực" — form.reset() ở trên đã tự đưa <select> về lại giá trị mặc định (PERMANENT),
  // chỉ cần xoá lựa chọn multi-select đã chọn trước đó rồi gọi lại applyItPriceStoreScopeUIForSubTab()
  // để hiện/ẩn ĐÚNG khối Bán Buôn theo sub-tab con đang mở (form.reset() không đụng gì tới class "hidden").
  document.getElementById('itPriceExpiryDateWrap').classList.add('hidden');
  renderMultiSelectDropdown('itPriceStoreScopeStoresMultiSelect', DB.stores || [], [], {
    placeholder: '🔍 Tìm siêu thị/cửa hàng để thêm...',
    emptyText: 'Chưa chọn siêu thị/cửa hàng nào.'
  });
  renderMultiSelectDropdown('itPriceNganhHangMultiSelect', itPriceNganhHangOptionsForCurrentDept(), [], {
    placeholder: '🔍 Tìm ngành hàng để thêm... (từ Danh Mục Ngành Hàng)',
    emptyText: 'Chưa chọn ngành hàng nào.',
    chipClass: 'bg-emerald-100 text-emerald-800', hoverClass: 'hover:bg-emerald-50'
  });
  applyItPriceStoreScopeUIForSubTab();
  // LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — "Cấp Phê Duyệt Cuối Cùng" đổi nhưng "Phê Duyệt Thêm" không
  // theo kịp): formEl.reset() ở trên đưa <select id="extraApprovalLevel_ITPRICE_WHOLESALE"> về lại option
  // đầu tiên NHƯNG KHÔNG bắn sự kiện 'change' (hành vi chuẩn của form.reset()), nên
  // onExtraApprovalLevelChange() không tự chạy lại, khiến khối checkbox "Phê Duyệt Thêm" GIỮ NGUYÊN lựa
  // chọn CŨ. Gọi lại renderExtraApprovalMount() để dựng lại TOÀN BỘ khối về đúng trạng thái sạch.
  renderExtraApprovalMount('ITPRICE_WHOLESALE', 'extraApprovalMount_ITPRICE_WHOLESALE');
}

// Thu gọn form "Đề Xuất Duyệt Giá Bán Buôn" (10/2026, Vận Hành) — LOẠI B: openItPriceCreateForm() tự
// kiểm tra lại quyền canProposeItPriceType() trước khi mở (an toàn, phòng khi nút lọt qua dù đã ẩn theo
// quyền ở setItPriceSubTab()), rồi gọi lại resetItPriceForm() để mọi phần khởi tạo (mã tự sinh/phòng
// ban/Mẫu Giá/multi-select siêu thị...) luôn đúng mỗi lần mở, không giữ dữ liệu lần mở trước.
function openItPriceCreateForm() {
  const formEl = document.getElementById('itPriceCreateForm');
  if (!formEl) return;
  if (!canProposeItPriceType(currentUser, activeItPriceSubTab)) return;
  resetItPriceForm();
  formEl.classList.remove('hidden');
}
function closeItPriceCreateForm() {
  document.getElementById('itPriceCreateForm')?.classList.add('hidden');
}

// ===== Danh Mục "Vùng Giá Áp Dụng" (DB.priceZones) — Hỗ Trợ IT > Phê Duyệt Giá, sub-tab Bán Lẻ, ô
// #itPriceRetailZone. Danh sách phẳng thuần, mirror DB.carTaxiCompanies/DB.stores (không cần key ổn
// định — tên vùng chính là giá trị lưu thẳng vào itPriceApprovals.priceZone). =====
async function savePriceZone(e) {
  e.preventDefault();
  const name = document.getElementById('txtPriceZoneName').value.trim();
  if (!name) return;
  if (DB.priceZones.includes(name)) return alert('Vùng giá đã tồn tại!');
  const prevPriceZonesAdd = [...DB.priceZones];
  DB.priceZones.push(name);
  const saved = await syncStorage('priceZones', { baseline: prevPriceZonesAdd });
  if (!saved) { DB.priceZones = prevPriceZonesAdd; return; }
  logSystemAction('USER_MGM', 'ADD_PRICE_ZONE', `Thêm vùng giá áp dụng mới [${name}]`, 'SUCCESS', name);
  document.getElementById('txtPriceZoneName').value = '';
  renderPriceZoneList();
  populateDropdowns();
}

async function deletePriceZone(name) {
  if (!confirm(`Xóa vùng giá "${name}"?`)) return;
  const prevList = [...DB.priceZones];
  DB.priceZones = DB.priceZones.filter(x => x !== name);
  const saved = await syncStorage('priceZones', { baseline: prevList });
  if (!saved) { DB.priceZones = prevList; renderPriceZoneList(); return; }
  logSystemAction('USER_MGM', 'DELETE_PRICE_ZONE', `Xóa vùng giá áp dụng [${name}]`, 'SUCCESS', name);
  renderPriceZoneList();
  populateDropdowns();
}

function renderPriceZoneList() {
  const ul = document.getElementById('priceZoneList');
  if (!ul) return;
  ul.innerHTML = renderCatalogBulkBarHtml('priceZones') + (DB.priceZones || []).map(name => `
    <li class="p-2 flex justify-between items-center gap-2 hover:bg-gray-50">
      ${renderCatalogBulkCheckboxHtml('priceZones', name)}
      <span class="flex-1">${escapeHtml(name)}</span>
      <button data-op="renamePriceZone" data-arg0="'${escapeHtml(name)}'" class="text-blue-600 font-bold hover:underline whitespace-nowrap">✏️ Sửa</button>
      <button data-op="deletePriceZone" data-arg0="'${escapeHtml(name)}'" class="text-red-500 font-bold hover:underline">Xóa</button>
    </li>
  `).join('');
}
async function renamePriceZone(name) {
  const ok = await renameCatalogEntryClient('priceZones', name, 'Danh Mục Vùng Giá Áp Dụng');
  if (ok) { renderPriceZoneList(); populateDropdowns(); }
}

function onItPriceFilterChange() {
  resetListPage('itPrice');
  renderItPriceApprovals();
}
function resetItPriceFilters() {
  document.getElementById('filterStatusItPrice').value = '';
  document.getElementById('filterAppliedItPrice').value = '';
  document.getElementById('filterFromDateItPrice').value = '';
  document.getElementById('filterToDateItPrice').value = '';
  document.getElementById('filterKeywordItPrice').value = '';
  resetListPage('itPrice');
  renderItPriceApprovals();
}

function filterItPriceByCard(status) {
  applyDashboardCardFilter({ filterStatusItPrice: status }, 'itPrice', renderItPriceApprovals);
}

// Sub-tab con "Bán Lẻ"/"Bán Buôn" (mục 1 kế hoạch) — mặc định RETAIL. Đổi sub-tab = lọc lại danh sách
// theo priceType VÀ gắn đúng priceType cho form tạo mới (KHÔNG có dropdown chọn tay, xem
// submitItPriceApproval()). Class active/inactive của 2 nút được cập nhật lại trong renderItPriceApprovals()
// (chạy mỗi lần render danh sách) để không cần gọi riêng ở đây.
// Điểm vào form "Phê Duyệt Giá Bán Buôn" ở module Vận Hành (10/2026) — gọi từ setVanHanhSubTab('ITPRICE').
// Khoá cứng WHOLESALE (không có switcher ở đây) + khởi tạo các field mà setItPriceSubTab() không tự làm
// (mã tự sinh/phòng ban hiển thị — trước đây do setItSupportSubTab('PRICE') đảm nhiệm, xem chú thích ở
// hàm đó, nay chỉ chạy ở đây vì form đã chuyển khỏi Hỗ Trợ IT).
function enterVanHanhItPriceForm() {
  setItPriceSubTab('WHOLESALE');
  const codeEl = document.getElementById('itPriceCode');
  if (codeEl) codeEl.value = generateItPriceCode();
  const deptEl = document.getElementById('itPriceDeptDisplay');
  if (deptEl) deptEl.value = currentUser.dept;
  // renderVanHanhItPriceList() — danh sách đề xuất Bán Buôn CỦA TÔI/tôi cần duyệt, hiện NGAY tại đây
  // (10/2026, yêu cầu người dùng) — gọi lại mỗi lần vào tab để chắc chắn khớp dữ liệu mới nhất.
  renderVanHanhItPriceList();
  renderExtraApprovalMount('ITPRICE_WHOLESALE', 'extraApprovalMount_ITPRICE_WHOLESALE');
}

let activeItPriceSubTab = 'RETAIL';
// setItPriceSubTab() giờ dùng CHUNG cho 2 bối cảnh khác hẳn nhau (10/2026, đợt tách Phê Duyệt Giá khỏi
// Hỗ Trợ IT — xem chú thích đầu itSupportSection.html):
//  1. Hỗ Trợ IT (nút btnItPriceSubRetail/btnItPriceSubWholesale, itSupportSection.html) — CHỈ lọc lại
//     danh sách theo priceType, KHÔNG còn form tạo nào ở đó nữa.
//  2. module-vanhanh.js — khoá cứng 'WHOLESALE' lúc vào tab, có form tạo (#itPriceCreateForm, ids GIỮ
//     NGUYÊN, chỉ chuyển sang sống trong vanHanhSection.html).
// Toàn bộ lookup DOM liên quan tới FORM (tierWrap/applyUnitWrap/retailZoneWrap/itPriceCreateForm/
// itPriceNoCreatePermNote/Mẫu Giá select) đều PHẢI có null-guard vì các id này không tồn tại khi hàm
// chạy từ bối cảnh (1) — bỏ sót 1 chỗ sẽ vỡ luôn nút lọc Bán Lẻ/Bán Buôn ở Hỗ Trợ IT.
function setItPriceSubTab(subTab) {
  activeItPriceSubTab = subTab === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL';
  // Mục B: trường Mức Margin/Chiết Khấu chỉ hiện + bắt buộc khi đang ở sub-tab Bán Buôn.
  const tierWrap = document.getElementById('itPriceTierSelectWrap');
  if (tierWrap) tierWrap.classList.toggle('hidden', activeItPriceSubTab !== 'WHOLESALE');
  // "Đơn Vị Áp Dụng Giá Bán Buôn" — cùng điều kiện hiện/ẩn với tierWrap ở trên (chỉ Bán Buôn).
  const applyUnitWrap = document.getElementById('itPriceWholesaleApplyUnitWrap');
  if (applyUnitWrap) applyUnitWrap.classList.toggle('hidden', activeItPriceSubTab !== 'WHOLESALE');
  // "Vùng Giá Áp Dụng" — đối xứng applyUnitWrap ở trên, chỉ hiện + bắt buộc khi Bán Lẻ. Từ 10/2026 field
  // này chỉ còn tồn tại trong form Bán Lẻ CỦA MUA HÀNG (id riêng #mhItPriceRetailZone, xem module-muahang.js)
  // — id CŨ #itPriceRetailZoneWrap không còn ở đâu cả, nhánh này giờ luôn no-op nhưng giữ lại để hàm vẫn
  // đúng ngữ nghĩa nếu sau này Vận Hành cũng cần hiện field tương tự.
  const retailZoneWrap = document.getElementById('itPriceRetailZoneWrap');
  if (retailZoneWrap) retailZoneWrap.classList.toggle('hidden', activeItPriceSubTab !== 'RETAIL');
  const createForm = document.getElementById('itPriceCreateForm');
  if (createForm) {
    applyItPriceStoreScopeUIForSubTab();
    // "Trường Bổ Sung" giờ khác nhau giữa Bán Lẻ/Bán Buôn (2 modKey riêng, xem itPriceDynamicModKey()) —
    // phải vẽ lại đúng bộ field của sub-tab vừa chuyển tới, không còn dùng chung 1 bộ như trước.
    renderDynamicInputsForModule(itPriceDynamicModKey(), 'dynamicFieldsContainer_IT_PRICE');
    // Quyền đề xuất giờ tách riêng theo priceType (itPriceProposeCreateWholesale/Retail, 10/2026) — một
    // người có thể chỉ được đề xuất 1 trong 2 loại, nên nút tạo phải ẩn/hiện lại MỖI LẦN đổi sub-tab,
    // không chỉ 1 lần lúc vào tab PRICE như trước (lúc đó còn dùng chung 1 flag).
    // Thu gọn form (10/2026): quyền này TRƯỚC ĐÂY gác trực tiếp lên chính createForm — nay chuyển gác lên
    // NÚT "+ Đề Xuất Mới" (btnItPriceCreateNew, mở form qua openItPriceCreateForm()); form mặc định luôn
    // ẨN (class "hidden" tĩnh), chỉ tự đóng lại ở đây khi mất quyền (an toàn, phòng khi đang mở sẵn).
    const canCreateSub = canProposeItPriceType(currentUser, activeItPriceSubTab);
    const openBtn = document.getElementById('btnItPriceCreateNew');
    if (openBtn) openBtn.classList.toggle('hidden', !canCreateSub);
    if (!canCreateSub) createForm.classList.add('hidden');
    const noPermNote = document.getElementById('itPriceNoCreatePermNote');
    if (noPermNote) noPermNote.classList.toggle('hidden', canCreateSub);
    renderItPriceMasterListSelect();
  }
  resetListPage('itPrice');
  renderItPriceApprovals();
}

// "File đã phê duyệt" — MIRROR ĐÚNG resolveApprovedFileId()/resolveApprovedFileUrl() ở
// lib/recordActions.js (server, dùng chung cho giới hạn tải file + route đánh dấu cột) — approvedFileId
// chỉ có ở đề xuất APPROVED SAU KHI tính năng chốt file này ra đời (lib/workflowEngine.js). Hồ sơ CŨ đã
// APPROVED từ trước không có field này — fallback: nếu chưa từng có yêu cầu bổ sung từ đội Hỗ Trợ IT
// (byRole:'it') thì coi file CUỐI CÙNG là file đã duyệt. Chưa APPROVED thì không có file nào "đã duyệt".
function resolveApprovedFileIdClient(p) {
  const files = p.files || [];
  if (p.approvedFileId) return p.approvedFileId;
  if (p.status === 'APPROVED' && !(p.infoRequests || []).some(r => r.byRole === 'it')) {
    return files.length ? files[files.length - 1].id : null;
  }
  return null;
}
function resolveApprovedFileUrlClient(p) {
  const approvedFileId = resolveApprovedFileIdClient(p);
  if (approvedFileId == null) return null;
  const f = (p.files || []).find(x => x.id === approvedFileId);
  return f ? f.fileUrl : null;
}

// ===== "Phiếu Phê Duyệt Giá Bán Buôn" (11/2026, yêu cầu người dùng: "khi phê duyệt xong để thực hiện
// cần in ra phiếu phê duyệt có thông tin đầy đủ như khi nhập form và có cả thông tin các mã hàng phê
// duyệt và chân ký phê duyệt để có thể in phiếu lưu bản cứng") — tái dùng ĐÚNG hạ tầng "Phiếu Phê Duyệt"
// dùng chung đã có (buildApprovalSlipShellHTML()/buildApprovalSignatureColumnHTML()/APPROVAL_SLIP_CSS,
// core.js), mirror cấu trúc buildOperationOrderApprovalSlipHTML() (module-vanhanh.js) — hàm/nút/quyền
// gần giống nhất đã có trong hệ thống. CHỈ áp dụng cho Bán Buôn (đúng yêu cầu gốc), chưa mở cho Bán Lẻ.

// canAccessItPriceWholesaleApprovalSlip: mirror ĐÚNG "everApprovedByUser" (lib/fileAuthz.js, đợt v28.68
// "PA1" — người từng duyệt bất kỳ bước nào vẫn xem/tải được file đã duyệt vĩnh viễn) + người tạo + admin.
function canAccessItPriceWholesaleApprovalSlip(user, p) {
  if (!user || !p) return false;
  if (user.perms?.admin) return true;
  if (p.creator === user.username) return true;
  return (p.history || []).some(h => h.action === 'APPROVED' && !h.invalidated && h.username === user.username);
}

function buildItPriceWholesaleApprovalSlipHTML(p) {
  const wfConfig = resolveItPriceWorkflowConfigForItemClient(p) || { workflowId: 'WF_1STEP' };
  const wf = DB.workflows.find(w => w.id === wfConfig.workflowId) || { steps: [{ order: 1, name: 'Duyệt' }] };
  const signatureColumnsHTML = wf.steps.map(step => buildApprovalSignatureColumnHTML(step, p.history)).join('');

  const approvedFileId = resolveApprovedFileIdClient(p);
  const approvedFile = (p.files || []).find(f => f.id === approvedFileId) || p.files?.[p.files.length - 1];
  const allColumnLabels = approvedFile?.columnLabels?.length ? approvedFile.columnLabels : [{ key: 'c0', label: 'Dữ liệu' }];
  // Loại cột "STT" đọc nguyên văn từ Mẫu Giá/file (nếu có) — phiếu đã TỰ đánh số thứ tự riêng (idx+1 bên
  // dưới), giữ cả 2 sẽ ra 2 cột STT trùng y hệt số nhau (lỗi người dùng báo 11/2026, ảnh phiếu dup STT).
  const columnLabels = allColumnLabels.filter(col => !isItPriceSttColumn(col));
  const itemRows = (approvedFile?.items || []).map((it, idx) => `
    <tr>
      <td class="as-items-center">${idx + 1}</td>
      ${columnLabels.map(col => {
        const cls = (isItPriceCurrencyColumn(col) || isItPriceQuantityColumn(col) || isItPricePercentColumn(col)) ? ' class="as-items-right"' : '';
        return `<td${cls}>${escapeHtml(formatItPriceCellValue(col, it.values?.[col.key]))}</td>`;
      }).join('')}
    </tr>`).join('');

  const bodyHTML = `
    <table class="as-field-table">
      <tr><td class="as-label">Mã đề xuất:</td><td>${escapeHtml(p.code)}</td></tr>
      <tr><td class="as-label">Phòng ban đề xuất:</td><td>${escapeHtml(p.dept || '')}</td></tr>
      <tr><td class="as-label">Mức áp dụng:</td><td>${escapeHtml(itPriceTierLabel(p.priceTier))}</td></tr>
      <tr><td class="as-label">Đơn vị áp dụng giá bán buôn:</td><td>${p.wholesaleApplyUnit ? escapeHtml(p.wholesaleApplyUnit) : '—'}</td></tr>
      <tr><td class="as-label">Siêu thị đề xuất:</td><td>${itPriceStoreScopeLabel(p.storeScope)}</td></tr>
      <tr><td class="as-label">Ngành hàng áp dụng:</td><td>${p.nganhHang && p.nganhHang.length ? escapeHtml(itPriceNganhHangNames(p.nganhHang).join(', ')) : '—'}</td></tr>
      <tr><td class="as-label">Lý do điều chỉnh:</td><td>${p.reason ? escapeHtml(p.reason) : '—'}</td></tr>
      ${p.masterListName ? `<tr><td class="as-label">Mẫu Giá áp dụng:</td><td>${escapeHtml(p.masterListName)}</td></tr>` : ''}
      <tr><td class="as-label">Ngày áp dụng / Hết hiệu lực:</td><td>${p.effectiveDate ? escapeHtml(formatDateVN(p.effectiveDate)) : '—'} → ${escapeHtml(itPriceExpiryLabel(p))}</td></tr>
    </table>
    <div class="as-section-title">Danh Sách Mặt Hàng Đã Phê Duyệt</div>
    <table class="as-items-table">
      <thead><tr><th>STT</th>${columnLabels.map(col => `<th>${escapeHtml(col.label)}</th>`).join('')}</tr></thead>
      <tbody>${itemRows}</tbody>
    </table>
  `;

  return buildApprovalSlipShellHTML({
    formCode: p.code,
    title: 'Phiếu Phê Duyệt Giá Bán Buôn',
    approvedNote: `✅ Đã phê duyệt hoàn tất trên Hệ thống Văn phòng điện tử — Mã phiếu: ${escapeHtml(p.code)}`,
    bodyHTML,
    // Bảng mặt hàng Giá Bán Buôn thường nhiều cột — khổ dọc mặc định dễ bị tràn/thu nhỏ quá mức khi in
    // (yêu cầu người dùng 11/2026), nên gắn riêng class "as-landscape" (xem APPROVAL_SLIP_CSS, core.js)
    // để chỉ phiếu này in khổ ngang, không đụng các Phiếu Phê Duyệt khác.
    extraClass: 'as-landscape',
    requesterRoleLabel: 'Người đề xuất',
    requesterName: p.creatorName,
    requesterUsername: p.creator,
    requesterTime: p.createdAt ? `Tạo lúc: ${escapeHtml(p.createdAt)}` : '',
    signatureColumnsHTML,
    footerNote: 'Phiếu được lập và phê duyệt điện tử trên Hệ thống Văn phòng điện tử (VPĐT) — không cần chữ ký tay/con dấu bản cứng. Thông tin phê duyệt có thể tra cứu lại trên hệ thống.'
  });
}

function viewItPriceWholesaleApprovalSlip(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  if (p.priceType !== 'WHOLESALE') return alert('Phiếu Phê Duyệt hiện chỉ áp dụng cho đề xuất giá Bán Buôn.');
  if (p.status !== 'APPROVED') return alert('Chỉ xem được Phiếu Phê Duyệt sau khi đề xuất đã được phê duyệt hoàn tất.');
  if (!canAccessItPriceWholesaleApprovalSlip(currentUser, p)) return alert('⛔ Bạn không có quyền xem Phiếu Phê Duyệt của đề xuất này (chỉ người tạo, người đã từng duyệt hoặc admin).');

  document.getElementById('viewModalTitle').innerText = `🖨️ Phiếu Phê Duyệt Giá Bán Buôn (${p.code})`;
  document.getElementById('viewModalSub').innerText = `Phòng ban: ${p.dept} | Người đề xuất: ${p.creatorName}`;
  document.getElementById('viewModalFooterInfo').innerText = 'Trạng thái: Đã phê duyệt hoàn tất';

  document.getElementById('viewModalContent').innerHTML = buildItPriceWholesaleApprovalSlipHTML(p);
  document.getElementById('viewDocModal').classList.remove('hidden');
}

function downloadItPriceWholesaleApprovalSlip(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  if (p.priceType !== 'WHOLESALE') return alert('Phiếu Phê Duyệt hiện chỉ áp dụng cho đề xuất giá Bán Buôn.');
  if (p.status !== 'APPROVED') return alert('Chỉ tải được Phiếu Phê Duyệt sau khi đề xuất đã được phê duyệt hoàn tất.');
  if (!canAccessItPriceWholesaleApprovalSlip(currentUser, p)) return alert('⛔ Bạn không có quyền tải Phiếu Phê Duyệt của đề xuất này (chỉ người tạo, người đã từng duyệt hoặc admin).');

  const fullHtml = standaloneHtmlRestoreStyles(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Phiếu Phê Duyệt Giá Bán Buôn - ${escapeHtml(p.code)}</title><style>${APPROVAL_SLIP_CSS}</style></head><body>${buildItPriceWholesaleApprovalSlipHTML(p)}</body></html>`);
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `PhieuPheDuyetGiaBanBuon_${p.code}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

// Phạm vi Xem: admin/itPriceSupport (đội hỗ trợ giá, 10/2026 tách khỏi itManage) xem hết, người đề
// xuất xem đề xuất của mình, người duyệt xem hồ sơ nằm trong luồng duyệt của họ — không có quyền
// "Xem" riêng như carView/docView vì module này chưa cần phân biệt xem-rộng theo phòng ban.
function canViewItPriceApproval(user, p) {
  if (user.perms?.admin || user.perms?.itPriceSupport) return true;
  if (p.creator === user.username) return true;
  // Người có quyền itPriceEmergencyRejectApprove(Wholesale/Retail) đúng priceType nhưng không phải
  // người duyệt phòng ban vẫn cần xem được hồ sơ đang có yêu cầu "Từ chối khẩn cấp" chờ họ xét (hoặc
  // đã tự mình quyết định trước đó) — khớp canViewItPriceApproval() ở lib/recordViewScope.js.
  const emergencyPerm = p.priceType === 'WHOLESALE' ? user.perms?.itPriceEmergencyRejectApproveWholesale : user.perms?.itPriceEmergencyRejectApproveRetail;
  if (emergencyPerm && (p.emergencyRejectStatus === 'PENDING' || p.emergencyRejectDecidedBy === user.username)) {
    return true;
  }
  if (isApproverForDeptWorkflow(resolveItPriceWorkflowConfigForItemClient(p), user.username)) return true;
  // Chuyển Tiếp Xin Ý Kiến (forwardThreads[], 11/2026 — nhân rộng mô hình submissions/contracts theo
  // yêu cầu người dùng) — người chuyển tiếp/được chuyển tiếp ở BẤT KỲ cạnh nào cũng xem được, khớp
  // canViewItPriceApproval() ở lib/recordViewScope.js (server) — xem isForwardThreadParticipant() ở
  // core.js (mirror riêng phía client vì hàm này tự gác CẢ modal lẫn danh sách ngay ở client, không chỉ
  // tin dữ liệu server đã lọc sẵn như canViewSubmission()/canViewContract() đang làm).
  return isForwardThreadParticipant(user, p);
}

// Còn ít nhất 1 yêu cầu bổ sung CHƯA được người đề xuất phản hồi (chưa tải tệp bổ sung) — dùng chung
// item.infoRequests giữa nhánh REQUEST_INFO của người duyệt phòng ban (đang PENDING) và nhánh của đội
// Hỗ Trợ IT (sau khi đã APPROVED, trước khi áp giá), xem lib/workflowEngine.js + lib/recordActions.js.
// itPriceHasUnresolvedInfoRequest() da chuyen sang core.js (Ha tang: nap module theo cum, dot 7) -
// getMyPendingApprovals() (core-approvalhub.js, luon nap san) goi thang ham nay o MOI switchTab().

function itPriceStatusBadge(p) {
  // LỖI ĐÃ VÁ (11/2026, phản hồi người dùng kèm ảnh chụp — "Hoàng Văn Đại đã gửi phê duyệt khẩn cấp
  // nhưng trạng thái bên ngoài ko chuyển sang đang chờ phê duyệt... gây nhầm lẫn"): hàm này trước đây CHỈ
  // đọc p.status (REJECTED/APPROVED/PENDING), hoàn toàn bỏ qua p.emergencyRejectStatus — nên 1 hồ sơ
  // APPROVED đang có yêu cầu "Từ Chối Khẩn Cấp" (requestItPriceEmergencyReject(), lib/recordActions.js)
  // CHỜ duyệt/từ chối vẫn hiện nguyên "✅ Đã phê duyệt" ở danh sách/tiêu đề modal (chỉ thấy đúng trạng
  // thái này nếu mở modal chi tiết xem riêng banner ở renderItPriceModalControls()), trong khi Approval
  // Hub (lib/approvalAggregator.js + core-approvalhub.js) đọc ĐÚNG field này nên hiện "⏳ ĐANG CHỜ DUYỆT"
  // — 2 nơi lệch nhau gây nhầm lẫn như người dùng mô tả. Chặn SỚM ngay đầu hàm (áp dụng cho MỌI nơi gọi
  // hàm này — danh sách lẫn tiêu đề modal chi tiết, xem itPriceStatusBadge() ở buildItPriceRowHtml()/
  // renderItPriceModal()) trước khi rơi vào nhánh p.status thường.
  if (p.emergencyRejectStatus === 'PENDING') return `<span class="badge-warning">⏳ Chờ Duyệt Hủy</span>`;
  const wfConfig = resolveItPriceWorkflowConfigForItemClient(p) || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  // LỖI ĐÃ VÁ (11/2026, người dùng phát hiện "BƯỚC 0/1" dù hồ sơ có 2 bước duyệt): trước đây tính tổng số
  // bước bằng cách tra LẠI base workflow thô qua DB.workflows.find(wfConfig.workflowId) — bỏ qua MẤT lớp
  // "Nhóm Phê Duyệt Cuối" (extraApprovalLayers, đông cứng trên CHÍNH hồ sơ lúc tạo) mà
  // resolveItPriceWorkflowConfigForItemClient() ở trên đã CỘNG SẴN vào wfConfig.steps — nên hồ sơ có lớp
  // phê duyệt thêm (VD "Giám đốc CUNB") luôn bị đếm THIẾU 1 bước ở đúng dòng tổng kết này, dù khối "QUY
  // TRÌNH PHÊ DUYỆT" chi tiết ngay bên dưới (buildWorkflowStepsStatusHTML()) vẫn hiện ĐỦ đúng số bước
  // (2 renderer độc lập, chỉ cái tổng kết 1 dòng này đọc sai nguồn). Dùng THẲNG wfConfig.steps (đã đúng,
  // không cần tra lại DB.workflows) — mirror ĐÚNG cách mọi badge "bước X/Y" khác trong hệ thống đã làm
  // (Tài liệu/Đăng ký xe/Văn phòng/VPP/Vận Hành-Đơn hàng, xem workflowStepProgressText() ở các module đó)
  // — itPrice là CHỖ DUY NHẤT lệch khỏi khuôn chung này, đã rà soát lại toàn bộ các quy trình khác (Hợp
  // Đồng/Văn Bản Trình dùng cơ chế effectiveSteps riêng, Thanh Toán không hiện badge "bước X/Y") không có
  // chỗ nào khác bị cùng lỗi.
  const stepRatioText = workflowStepProgressText(wfConfig, p.currentStep, p.status);
  if (p.status === 'REJECTED') return `<span class="badge-danger">❌ Từ chối${stepRatioText ? ` (bước ${stepRatioText})` : ''}</span>`;
  if (p.status === 'APPROVED') {
    if (itPriceHasUnresolvedInfoRequest(p)) return `<span class="badge-warning">🟠 IT yêu cầu bổ sung</span>`;
    // autoApproved (server tự đặt, xem itPriceApprovals.extraValidate) — badge riêng để phân biệt với
    // duyệt tay bình thường, giữ minh bạch cho người xem danh sách biết hồ sơ này KHÔNG qua ai duyệt.
    if (p.autoApproved) return `<span class="badge-success">🤖 Tự động duyệt</span>`;
    return `<span class="badge-success">✅ Đã phê duyệt${stepRatioText ? ` (${stepRatioText})` : ''}</span>`;
  }
  if (itPriceHasUnresolvedInfoRequest(p)) return `<span class="badge-warning">🟠 Chờ bổ sung</span>`;
  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, p.currentStep);
  return `<span class="badge-info">⏳ Bước ${stepRatioText}${escapeHtml(getStepApprovalProgressText(currentStepApprovers, p.history, p.currentStep, wfConfig?.steps?.[p.currentStep - 1]?.anyApprover))}</span>`;
}

function itPriceAppliedBadge(p) {
  if (p.status !== 'APPROVED') return '<span class="text-gray-400 text-xs">—</span>';
  // badge-wrap (11/2026, phản hồi người dùng "ô áp giá dài quá, cho xuống dòng cho gọn") — ĐÈ riêng
  // white-space:nowrap mặc định của .badge-* (xem app.css), chỉ áp dụng cho badge Áp Giá (có thể kèm
  // tên người dài), không đụng tới mọi badge trạng thái khác dùng chung trong hệ thống.
  if (p.applied) {
    return `<span class="badge-success badge-wrap">✅ Hoàn thành${p.appliedByName ? ` (${escapeHtml(p.appliedByName)})` : ''}</span>`;
  }
  if (p.applyClaimedBy) {
    return `<span class="badge-info badge-wrap">🖐️ Chưa hoàn thành — đang xử lý${p.applyClaimedByName ? ` (${escapeHtml(p.applyClaimedByName)})` : ''}</span>`;
  }
  return `<span class="badge-warning badge-wrap">⏳ Chưa hoàn thành</span>`;
}

// itPriceAppliedFilterMatches(p, filterValue) — dùng CHUNG cho cả 3 màn hiện danh sách Phê Duyệt Giá
// (Hỗ Trợ IT/Mua Hàng-Bán Lẻ/Vận Hành-Bán Buôn), mirror ĐÚNG khuôn itPriceAppliedBadge() ngay trên (cùng
// nguồn applied/applyClaimedBy) — "DONE" khớp ĐÚNG đề xuất đã áp giá xong; "PENDING" khớp đề xuất đã
// Phê Duyệt nhưng CHƯA áp giá xong (dù chưa ai nhận xử lý hay đang có người nhận xử lý) — theo đúng yêu
// cầu người dùng "thêm lọc Chưa hoàn thành/Hoàn thành để kiểm tra chính xác hơn các yêu cầu chưa thực
// hiện hoặc thực hiện rồi". Đề xuất chưa tới bước Phê Duyệt (status !== 'APPROVED') không khớp lọc nào
// cả 2 giá trị (cùng logic "—" ở itPriceAppliedBadge() — áp giá chưa có ý nghĩa gì ở giai đoạn đó).
function itPriceAppliedFilterMatches(p, filterValue) {
  if (!filterValue) return true;
  if (p.status !== 'APPROVED') return false;
  return filterValue === 'DONE' ? !!p.applied : !p.applied;
}

// buildItPriceRowHtml(p) — 1 dòng <tr> dùng CHUNG cho cả 3 màn hiện danh sách Phê Duyệt Giá (Hỗ Trợ
// IT xử lý CẢ 2 loại + Mua Hàng chỉ Bán Lẻ + Vận Hành chỉ Bán Buôn — xem renderMhItPriceList()/
// renderVanHanhItPriceList() ngay dưới) — tách riêng khỏi renderItPriceApprovals() (10/2026, yêu cầu
// người dùng: "đơn phê duyệt vẫn phải hiện NGAY tại 2 tab Mua Hàng/Vận Hành đã tạo ra nó, không chỉ ở
// Hỗ Trợ IT") để 3 nơi luôn hiện ĐÚNG 1 khuôn cột/badge, sửa 1 chỗ áp dụng cả 3. Nút "Chi tiết" luôn mở
// ĐÚNG 1 modal chung (openItPriceModal(), renderItPriceModalControls()) — ai xem cũng thấy đủ thông tin,
// nhưng CHỈ người có quyền tương ứng (duyệt đúng bước/itPriceSupport) mới thấy nút hành động thật trong
// modal đó, nên tái dùng an toàn ở cả màn chỉ-xem (Mua Hàng/Vận Hành) lẫn màn xử lý (Hỗ Trợ IT).
//
// context ('APPROVAL' | 'SUPPORT') — yêu cầu người dùng (đợt sau, làm rõ thêm): Duyệt/Từ chối/Yêu Cầu
// Bổ Sung/Từ Chối Khẩn Cấp là việc của NGƯỜI DUYỆT, chỉ làm tại 2 tab Mua Hàng (Bán Lẻ)/Vận Hành (Bán
// Buôn) — 'APPROVAL'. Hỗ Trợ IT CHỈ còn đúng vai trò hỗ trợ/áp giá (Tôi Đang Xử Lý/Xác Nhận Đã Áp Giá/
// Huỷ Nhận Xử Lý) — 'SUPPORT'. Modal vẫn dùng CHUNG 1 cái (renderItPriceModalControls() đọc
// currentItPriceModalContext để ẩn/hiện đúng nhóm nút theo context truyền vào lúc mở, xem
// openItPriceModal()) — KHÔNG phải 2 modal riêng.
function buildItPriceRowHtml(p, context) {
  const files = p.files || [];
  const latestFile = files[files.length - 1] || {};
  const extraFilesNote = files.length > 1 ? `<br><span class="text-xs text-gray-500">+${files.length - 1} tệp bổ sung</span>` : '';
  // LỖI ĐÃ VÁ (10/2026, phản hồi người dùng): p.reason ("Lý Do Điều Chỉnh Giá" — field THẬT trên form
  // nhập, KHÔNG phải customData) trước đây hoàn toàn không hiện ở cột này, dù cột đặt tên "Lý Do / Bổ
  // Sung" — chỉ hiện đúng trường bổ sung (customData), không hiện đúng trường "Lý do" chính.
  const customDataHtml = buildCustomDataColumnHtml(p.customData); // '—' (gray) khi customData rỗng
  const reasonHtml = p.reason ? `<div>${escapeHtml(p.reason)}</div>` : '';
  // Có p.reason rồi thì bỏ dấu "—" của buildCustomDataColumnHtml() (chỉ còn ý nghĩa khi CẢ 2 đều rỗng).
  const reasonCellHtml = reasonHtml ? reasonHtml + customDataHtml.replace('<span class="text-gray-400">—</span>', '') : customDataHtml;
  return `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-sky-800">${escapeHtml(p.code)}</td>
      <td class="border p-2">${escapeHtml(p.dept)}<br><span class="text-xs text-gray-500">${escapeHtml(p.creatorName)}</span></td>
      <td class="border p-2 font-medium text-gray-800 break-all">📎 ${escapeHtml(latestFile.fileName || '')}${extraFilesNote}</td>
      <td class="border p-2 text-xs max-w-[220px]">${reasonCellHtml}</td>
      <td class="border p-2">${itPriceStatusBadge(p)}</td>
      <td class="border p-2">${itPriceAppliedBadge(p)}</td>
      <td class="border p-2 text-center whitespace-nowrap text-gray-500">${p.createdAt ? escapeHtml(p.createdAt) : (p.id ? escapeHtml(new Date(p.id).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) : '')}</td>
      <td class="border p-2 text-center">
        <button data-op="openItPriceModal" data-arg0="${p.id}" data-arg1="${escapeHtml(context)}" class="px-2.5 py-1 bg-sky-600 text-white rounded text-xs hover:opacity-90 font-bold">👁️ Chi tiết</button>
      </td>
    </tr>
  `;
}

// renderMhItPriceList()/renderVanHanhItPriceList() — danh sách "đơn của tôi/đơn tôi cần duyệt" đúng
// kênh (RETAIL ở Mua Hàng, WHOLESALE ở Vận Hành), khớp phạm vi canViewItPriceApproval() y hệt Hỗ Trợ
// IT. Có filter bar RIÊNG (box thu gọn `<details>`, xem fragment muaHangSection.html/vanHanhSection.html)
// — mirror ĐÚNG 4 field/logic lọc của renderItPriceApprovals() (statusFilter/fromDate/toDate/keyword),
// khớp phản hồi người dùng 10/2026 "làm mất tìm kiếm" (trước đó cố tình bỏ filter bar ở 2 màn này để
// giữ gọn, nhưng người dùng xác nhận vẫn cần tìm kiếm — chỉ cần gọn dạng thu gọn/mở ra khi cần, không
// cần luôn hiện sẵn như Hỗ Trợ IT); sắp mới nhất lên đầu vì đây là danh sách "theo dõi phiếu của mình",
// không phải hàng đợi xử lý.
// Dashboard thẻ-bấm-để-lọc (11/2026, theo yêu cầu người dùng "làm dashboard giống kiểu đơn đặt hàng") —
// MIRROR đúng khối scopedItPrice/itPriceDashCards ở renderItPriceApprovals() bên dưới (Hỗ Trợ IT), chỉ
// khác đúng 1 chỗ: ĐÃ CỐ ĐỊNH priceType='RETAIL' (không đọc activeItPriceSubTab, màn Mua Hàng này luôn
// chỉ có Bán Lẻ). Đếm theo scopedMhItPrice (CHỈ lọc theo quyền xem + priceType, KHÔNG áp bộ lọc trạng
// thái/ngày/từ khoá đang gõ) để tổng số liệu ổn định dù đang lọc gì — bấm 1 thẻ chỉ ĐỔI bộ lọc trạng thái.
function renderMhItPriceList() {
  const tbody = document.getElementById('mhItPriceTableBody');
  if (!tbody) return;
  const statusFilter = document.getElementById('filterStatusMhItPrice')?.value || '';
  const dashCardsEl = document.getElementById('mhItPriceDashboardCards');
  if (dashCardsEl) {
    const scopedMhItPrice = DB.itPriceApprovals.filter(p => (p.priceType || 'RETAIL') === 'RETAIL' && canViewItPriceApproval(currentUser, p));
    const mhItPriceDashCards = [
      { key: '', label: 'Tổng Đề Xuất', count: scopedMhItPrice.length, colorClass: 'border-l-blue-500' },
      { key: 'PENDING', label: 'Đang Chờ Duyệt', count: scopedMhItPrice.filter(p => p.status === 'PENDING').length, colorClass: 'border-l-yellow-500' },
      { key: 'APPROVED', label: 'Đã Phê Duyệt', count: scopedMhItPrice.filter(p => p.status === 'APPROVED').length, colorClass: 'border-l-green-500' },
      { key: 'REJECTED', label: 'Bị Từ Chối', count: scopedMhItPrice.filter(p => p.status === 'REJECTED').length, colorClass: 'border-l-red-500' }
    ];
    dashCardsEl.innerHTML = buildDashboardCardsHTML(mhItPriceDashCards, statusFilter, 'filterMhItPriceByCard');
  }
  const appliedFilter = document.getElementById('filterAppliedMhItPrice')?.value || '';
  const fromDate = document.getElementById('filterFromDateMhItPrice')?.value || '';
  const toDate = document.getElementById('filterToDateMhItPrice')?.value || '';
  const keywordInputEl = document.getElementById('filterKeywordMhItPrice');
  const keyword = (keywordInputEl?.value || '').trim();
  // LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — Phê Duyệt Giá Bán Lẻ không tự sắp mới nhất lên đầu):
  // trước đây .sort() ngay sau .filter() dùng String.localeCompare() trên chuỗi createdAt
  // ("hh:mm:ss dd/mm/yyyy") — so sánh GIỜ (đứng đầu chuỗi) TRƯỚC ngày, "23:59:59 01/10/2026" bị coi "lớn
  // hơn" (mới hơn) hẳn "00:00:01 05/10/2026", hoàn toàn sai nghiệp vụ. Bọc sortByCreatedAtDesc() (core.js,
  // parse đúng bằng parseVNDateTime(), trả về mảng MỚI — không mutate) quanh kết quả filter() thay vì tự
  // viết comparator riêng.
  const visible = sortByCreatedAtDesc(DB.itPriceApprovals
    .filter(p => {
      if ((p.priceType || 'RETAIL') !== 'RETAIL' || !canViewItPriceApproval(currentUser, p)) return false;
      if (statusFilter && p.status !== statusFilter) return false;
      if (!itPriceAppliedFilterMatches(p, appliedFilter)) return false;
      if (!isInDateRange(p.createdAt, fromDate, toDate)) return false;
      const latestFileName = (p.files && p.files.length) ? p.files[p.files.length - 1].fileName : '';
      // LỖI ĐÃ VÁ (10/2026, phản hồi người dùng — gõ "Lý do" không tìm được): p.reason ("Lý Do Điều
      // Chỉnh Giá", field THẬT trên form nhập — mhItPriceReason/itPriceReason — KHÔNG phải customData)
      // bị bỏ sót hoàn toàn ở đợt mở rộng tìm kiếm trước, dù đã soát customData. Thêm lại ngay đây.
      if (!matchesAnyKeyword([p.code, latestFileName, p.creatorName, p.creator, p.dept, p.priceZone, p.wholesaleApplyUnit, p.masterListName, p.reason, itPriceTierLabel(p.priceTier), ...(p.storeScope?.stores || []), ...itPriceNganhHangNames(p.nganhHang), itPriceExpiryLabel(p), ...customDataSearchValues(p.customData)], keywordInputEl?._multiKeywords, keyword)) return false;
      return true;
    }));
  document.getElementById('paginationContainer_mhItPrice').innerHTML = buildPaginationBoxHTML('mhItPrice', 'renderMhItPriceList');
  const page = paginateList('mhItPrice', visible, 'renderMhItPriceList', 'đề xuất');
  // context='APPROVAL' — Duyệt/Từ chối/Yêu Cầu Bổ Sung/Từ Chối Khẩn Cấp làm NGAY tại đây (Mua Hàng),
  // KHÔNG phải ở Hỗ Trợ IT (xem renderItPriceModalControls()).
  tbody.innerHTML = page.length
    ? page.map(p => buildItPriceRowHtml(p, 'APPROVAL')).join('')
    : `<tr><td colspan="8" class="text-center p-6 text-gray-500 italic">Không tìm thấy đề xuất phù hợp.</td></tr>`;
  moduleRefreshLastUpdatedLabel('mhItPriceLastUpdated');
}
// "🔄 Làm Mới" TAY cho mini-list Bán Lẻ nhúng trong Mua Hàng — mirror refreshApprovalHubManually().
async function refreshMhItPriceList() {
  await refreshModuleScreen(document.getElementById('mhItPriceRefreshBtn'), renderMhItPriceList);
  moduleRefreshLastUpdatedLabel('mhItPriceLastUpdated');
}
function onMhItPriceFilterChange() {
  resetListPage('mhItPrice');
  renderMhItPriceList();
}
function filterMhItPriceByCard(status) {
  applyDashboardCardFilter({ filterStatusMhItPrice: status }, 'mhItPrice', renderMhItPriceList);
}
function resetMhItPriceFilters() {
  document.getElementById('filterStatusMhItPrice').value = '';
  document.getElementById('filterAppliedMhItPrice').value = '';
  document.getElementById('filterFromDateMhItPrice').value = '';
  document.getElementById('filterToDateMhItPrice').value = '';
  document.getElementById('filterKeywordMhItPrice').value = '';
  resetListPage('mhItPrice');
  renderMhItPriceList();
}
// Dashboard thẻ-bấm-để-lọc (11/2026) — mirror đúng khối ở renderMhItPriceList() ngay trên, CỐ ĐỊNH
// priceType='WHOLESALE' (màn Vận Hành này luôn chỉ có Bán Buôn).
function renderVanHanhItPriceList() {
  const tbody = document.getElementById('vanHanhItPriceTableBody');
  if (!tbody) return;
  const statusFilter = document.getElementById('filterStatusVanHanhItPrice')?.value || '';
  const dashCardsEl = document.getElementById('vanHanhItPriceDashboardCards');
  if (dashCardsEl) {
    const scopedVanHanhItPrice = DB.itPriceApprovals.filter(p => p.priceType === 'WHOLESALE' && canViewItPriceApproval(currentUser, p));
    const vanHanhItPriceDashCards = [
      { key: '', label: 'Tổng Đề Xuất', count: scopedVanHanhItPrice.length, colorClass: 'border-l-blue-500' },
      { key: 'PENDING', label: 'Đang Chờ Duyệt', count: scopedVanHanhItPrice.filter(p => p.status === 'PENDING').length, colorClass: 'border-l-yellow-500' },
      { key: 'APPROVED', label: 'Đã Phê Duyệt', count: scopedVanHanhItPrice.filter(p => p.status === 'APPROVED').length, colorClass: 'border-l-green-500' },
      { key: 'REJECTED', label: 'Bị Từ Chối', count: scopedVanHanhItPrice.filter(p => p.status === 'REJECTED').length, colorClass: 'border-l-red-500' }
    ];
    dashCardsEl.innerHTML = buildDashboardCardsHTML(vanHanhItPriceDashCards, statusFilter, 'filterVanHanhItPriceByCard');
  }
  const appliedFilter = document.getElementById('filterAppliedVanHanhItPrice')?.value || '';
  const fromDate = document.getElementById('filterFromDateVanHanhItPrice')?.value || '';
  const toDate = document.getElementById('filterToDateVanHanhItPrice')?.value || '';
  const keywordInputEl = document.getElementById('filterKeywordVanHanhItPrice');
  const keyword = (keywordInputEl?.value || '').trim();
  // LỖI ĐÃ VÁ (10/2026) — mirror đúng bản vá ở renderMhItPriceList() (sort localeCompare theo chuỗi
  // createdAt "hh:mm:ss dd/mm/yyyy" sai thứ tự vì so GIỜ trước NGÀY; dùng sortByCreatedAtDesc() thay thế).
  const visible = sortByCreatedAtDesc(DB.itPriceApprovals
    .filter(p => {
      if (p.priceType !== 'WHOLESALE' || !canViewItPriceApproval(currentUser, p)) return false;
      if (statusFilter && p.status !== statusFilter) return false;
      if (!itPriceAppliedFilterMatches(p, appliedFilter)) return false;
      if (!isInDateRange(p.createdAt, fromDate, toDate)) return false;
      const latestFileName = (p.files && p.files.length) ? p.files[p.files.length - 1].fileName : '';
      // Mở rộng tìm kiếm (10/2026) — mirror đúng renderMhItPriceList() ở trên, gồm cả p.reason + customData.
      if (!matchesAnyKeyword([p.code, latestFileName, p.creatorName, p.creator, p.dept, p.priceZone, p.wholesaleApplyUnit, p.masterListName, p.reason, itPriceTierLabel(p.priceTier), ...(p.storeScope?.stores || []), ...itPriceNganhHangNames(p.nganhHang), itPriceExpiryLabel(p), ...customDataSearchValues(p.customData)], keywordInputEl?._multiKeywords, keyword)) return false;
      return true;
    }));
  document.getElementById('paginationContainer_vanHanhItPrice').innerHTML = buildPaginationBoxHTML('vanHanhItPrice', 'renderVanHanhItPriceList');
  const page = paginateList('vanHanhItPrice', visible, 'renderVanHanhItPriceList', 'đề xuất');
  // context='APPROVAL' — cùng lý do renderMhItPriceList() ở trên, áp dụng cho Vận Hành.
  tbody.innerHTML = page.length
    ? page.map(p => buildItPriceRowHtml(p, 'APPROVAL')).join('')
    : `<tr><td colspan="8" class="text-center p-6 text-gray-500 italic">Không tìm thấy đề xuất phù hợp.</td></tr>`;
  moduleRefreshLastUpdatedLabel('vanHanhItPriceLastUpdated');
}
// "🔄 Làm Mới" TAY cho mini-list Bán Buôn nhúng trong Vận Hành — mirror refreshApprovalHubManually().
// Lưu ý: #vanHanhItPriceRefreshBtn nằm trong #vanHanhSection, nhưng data-op vẫn tự hoạt động bình thường
// qua cơ chế CSP delegation chung (core.js) — bindOperationDelegation() riêng của Vận Hành tự fallback
// sang đó khi registry riêng của nó không có entry tên "refreshVanHanhItPriceList".
async function refreshVanHanhItPriceList() {
  await refreshModuleScreen(document.getElementById('vanHanhItPriceRefreshBtn'), renderVanHanhItPriceList);
  moduleRefreshLastUpdatedLabel('vanHanhItPriceLastUpdated');
}
function onVanHanhItPriceFilterChange() {
  resetListPage('vanHanhItPrice');
  renderVanHanhItPriceList();
}
function filterVanHanhItPriceByCard(status) {
  applyDashboardCardFilter({ filterStatusVanHanhItPrice: status }, 'vanHanhItPrice', renderVanHanhItPriceList);
}
function resetVanHanhItPriceFilters() {
  document.getElementById('filterStatusVanHanhItPrice').value = '';
  document.getElementById('filterAppliedVanHanhItPrice').value = '';
  document.getElementById('filterFromDateVanHanhItPrice').value = '';
  document.getElementById('filterToDateVanHanhItPrice').value = '';
  document.getElementById('filterKeywordVanHanhItPrice').value = '';
  resetListPage('vanHanhItPrice');
  renderVanHanhItPriceList();
}

function renderItPriceApprovals() {
  const tbody = document.getElementById('itPriceTableBody');
  // renderMhItPriceList()/renderVanHanhItPriceList() PHẢI luôn đồng bộ theo renderItPriceApprovals()
  // (18 nơi gọi rải khắp file này — submit/duyệt/từ chối/áp giá/xoá...) — gọi CẢ 2 ngay tại đây thay vì
  // sửa từng nơi gọi, 2 hàm đó tự "if (!tbody) return;" nên an toàn dù đang KHÔNG đứng ở tab tương ứng.
  renderMhItPriceList();
  renderVanHanhItPriceList();
  if (!tbody) return;

  // Đồng bộ giao diện sub-tab con (nút active/inactive, badge trên form tạo) mỗi lần render — gộp vào
  // đây thay vì tách riêng 1 hàm để không quên gọi ở bất kỳ chỗ nào khác kích hoạt render lại danh sách.
  const activeSubTabCls = 'px-3 py-1.5 rounded text-xs font-bold bg-sky-600 text-white';
  const inactiveSubTabCls = 'px-3 py-1.5 rounded text-xs font-bold bg-gray-200 text-gray-700';
  const btnRetail = document.getElementById('btnItPriceSubRetail');
  const btnWholesale = document.getElementById('btnItPriceSubWholesale');
  if (btnRetail) btnRetail.className = activeItPriceSubTab === 'RETAIL' ? activeSubTabCls : inactiveSubTabCls;
  if (btnWholesale) btnWholesale.className = activeItPriceSubTab === 'WHOLESALE' ? activeSubTabCls : inactiveSubTabCls;
  const formBadge = document.getElementById('itPriceFormSubTabBadge');
  if (formBadge) formBadge.innerText = activeItPriceSubTab === 'WHOLESALE' ? '🏪 Tạo cho: Bán Buôn' : '🏷️ Tạo cho: Bán Lẻ';

  const statusFilter = document.getElementById('filterStatusItPrice')?.value || '';
  const appliedFilter = document.getElementById('filterAppliedItPrice')?.value || '';
  const fromDate = document.getElementById('filterFromDateItPrice')?.value || '';
  const toDate = document.getElementById('filterToDateItPrice')?.value || '';
  const keywordInputEl = document.getElementById('filterKeywordItPrice');
  const keyword = (keywordInputEl?.value || '').trim();

  // Hồ sơ CŨ chưa có field priceType (tạo trước khi tính năng 2 sub-tab ra đời) -> fallback '|| RETAIL',
  // tức "mẫu hiện tại chuyển hết vào Bán Lẻ" — không cần script migrate dữ liệu (mục 1 kế hoạch).
  const scopedItPrice = DB.itPriceApprovals.filter(p => canViewItPriceApproval(currentUser, p) && (p.priceType || 'RETAIL') === activeItPriceSubTab);
  const itPriceDashCards = [
    { key: '', label: 'Tổng Đề Xuất', count: scopedItPrice.length, colorClass: 'border-l-blue-500' },
    { key: 'PENDING', label: 'Đang Chờ Duyệt', count: scopedItPrice.filter(p => p.status === 'PENDING').length, colorClass: 'border-l-yellow-500' },
    { key: 'APPROVED', label: 'Đã Phê Duyệt', count: scopedItPrice.filter(p => p.status === 'APPROVED').length, colorClass: 'border-l-green-500' },
    { key: 'REJECTED', label: 'Bị Từ Chối', count: scopedItPrice.filter(p => p.status === 'REJECTED').length, colorClass: 'border-l-red-500' }
  ];
  document.getElementById('itPriceDashboardCards').innerHTML = buildDashboardCardsHTML(itPriceDashCards, statusFilter, 'filterItPriceByCard');

  // sortByCreatedAtDesc() thêm vào đây (trước đây màn Hỗ Trợ IT chưa tự sắp mới nhất lên đầu, không
  // đồng bộ với 2 tab Mua Hàng/Vận Hành bên trên — cùng đợt vá).
  const visible = sortByCreatedAtDesc(DB.itPriceApprovals.filter(p => {
    if (!canViewItPriceApproval(currentUser, p)) return false;
    if ((p.priceType || 'RETAIL') !== activeItPriceSubTab) return false;
    if (statusFilter && p.status !== statusFilter) return false;
    if (!itPriceAppliedFilterMatches(p, appliedFilter)) return false;
    if (!isInDateRange(p.createdAt, fromDate, toDate)) return false;
    const latestFileName = (p.files && p.files.length) ? p.files[p.files.length - 1].fileName : '';
    // Mở rộng tìm kiếm (10/2026) — mirror đúng renderMhItPriceList()/renderVanHanhItPriceList(), gồm p.reason + customData.
    if (!matchesAnyKeyword([p.code, latestFileName, p.creatorName, p.creator, p.dept, p.priceZone, p.wholesaleApplyUnit, p.masterListName, p.reason, itPriceTierLabel(p.priceTier), ...(p.storeScope?.stores || []), ...itPriceNganhHangNames(p.nganhHang), itPriceExpiryLabel(p), ...customDataSearchValues(p.customData)], keywordInputEl?._multiKeywords, keyword)) return false;
    return true;
  }));

  document.getElementById('paginationContainer_itPrice').innerHTML = buildPaginationBoxHTML('itPrice', 'renderItPriceApprovals');
  const page = paginateList('itPrice', visible, 'renderItPriceApprovals', 'đề xuất');

  if (page.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center p-6 text-gray-500 italic">Không tìm thấy đề xuất phù hợp.</td></tr>`;
    moduleRefreshLastUpdatedLabel('itPriceLastUpdated');
    return;
  }

  // context='SUPPORT' — Hỗ Trợ IT CHỈ còn nút hỗ trợ/áp giá (Tôi Đang Xử Lý/Xác Nhận Đã Áp Giá/Huỷ Nhận
  // Xử Lý), KHÔNG còn Duyệt/Từ chối/Yêu Cầu Bổ Sung/Từ Chối Khẩn Cấp (đã chuyển sang 2 tab Mua Hàng/Vận
  // Hành, xem renderMhItPriceList()/renderVanHanhItPriceList()).
  tbody.innerHTML = page.map(p => buildItPriceRowHtml(p, 'SUPPORT')).join('');
  moduleRefreshLastUpdatedLabel('itPriceLastUpdated');
}
// "🔄 Làm Mới" TAY DUY NHẤT phủ cả 2 sub-tab Bán Lẻ/Bán Buôn (CÙNG hàm renderItPriceApprovals() vẽ cả
// 2 — xem setItPriceSubTab()) — mirror refreshApprovalHubManually() (core-approvalhub.js).
async function refreshItPriceApprovals() {
  await refreshModuleScreen(document.getElementById('itPriceRefreshBtn'), renderItPriceApprovals);
  moduleRefreshLastUpdatedLabel('itPriceLastUpdated');
}

function approveItPrice(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  showConfirmModal({
    title: 'Xác Nhận Phê Duyệt',
    bodyHTML: `Bạn có chắc chắn muốn <b>phê duyệt</b> đề xuất duyệt giá (${escapeHtml(p.code)}) không?${buildApproveCommentFieldHTML()}`,
    confirmLabel: 'Phê Duyệt',
    onConfirm: () => withApprovalAuth(() => approveItPriceConfirmed(id, readApproveCommentInput()))
  });
}
async function approveItPriceConfirmed(id, comment) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;

  let result;
  try {
    result = await callWorkflowAction('itPriceApprovals', id, 'approve', { comment });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const updated = result.item;
  const transition = result.transition;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;

  let msg = '✅ Đã ghi nhận phê duyệt của bạn!';
  if (transition.type === 'COMPLETED') {
    msg = '✅ Phê duyệt đề xuất giá thành công! Đội Hỗ Trợ IT sẽ áp giá vào hệ thống bán hàng rồi xác nhận hoàn thành.';
    // LỖI ĐÃ VÁ (12/2026, người dùng báo email "Đã Duyệt" thiếu "Lý do" — hạ tầng chung buildReasonRowHtml()/
    // tham số `reason` thứ 7 của notifyUsersByEmail() đã có sẵn từ đợt "thêm lý do vào MỌI email trả về"
    // (11/2026, xem chú thích tại notifyUsersByEmail()/core.js) và luồng Từ chối ngay dưới ĐÃ dùng đúng, nhưng
    // điểm gọi NÀY bị sót.
    //
    // SỬA LẠI LẦN 2 (12/2026, người dùng gửi ảnh email thật vẫn KHÔNG thấy "Lý do" — bản vá lần 1 chỉ
    // truyền `comment`, ghi chú TUỲ CHỌN người duyệt gõ lúc bấm Phê Duyệt, nên hầu như luôn RỖNG trong thực
    // tế vì không bắt buộc điền): người dùng xác nhận rõ ý muốn là trường "Lý Do Điều Chỉnh Giá"
    // (`item.reason`, KHAI BÁO lúc TẠO đề xuất — xem `mhItPriceReason`/module-muahang.js) chứ không phải
    // ghi chú của người duyệt. Giờ ưu tiên hiện `updated.reason` (luôn có từ lúc tạo đề xuất), NỐI THÊM ghi
    // chú phê duyệt (nếu người duyệt CÓ gõ) thành 1 khối — không mất thông tin nào so với bản vá lần 1.
    const approvalReasonParts = [];
    if (updated.reason) approvalReasonParts.push(updated.reason);
    if (comment) approvalReasonParts.push(`📝 Ghi chú phê duyệt: ${comment}`);
    notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_APPROVED', updated.code, [updated.creator],
      `[VPDT] Đề xuất duyệt giá ${updated.code} đã được phê duyệt`,
      `Đề xuất duyệt giá (${updated.code}) của bạn đã được phê duyệt hoàn tất.`,
      approvalReasonParts.join('\n\n'));
  } else if (transition.type === 'ADVANCED') {
    msg = getStepAdvanceMessage(transition.stepApprovers);
    if (transition.nextApprovers.length) {
      notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_APPROVAL_NEEDED', updated.code, transition.nextApprovers,
        `[VPDT] Đề xuất duyệt giá ${updated.code} cần bạn phê duyệt`,
        buildApprovalNeededEmailBody({
          ticketType: updated.priceType === 'WHOLESALE' ? 'Phê Duyệt Giá IT (Bán Buôn)' : 'Phê Duyệt Giá IT (Bán Lẻ)',
          ticketNumber: updated.code,
          summary: updated.wholesaleApplyUnit || (updated.priceZone ? `Khu vực giá: ${updated.priceZone}` : ''),
          creatorName: updated.creatorName, creatorDept: updated.dept, createdAt: updated.createdAt,
          stepName: transition.nextStepName
        }));
    }
  } else if (transition.type === 'PARTIAL_APPROVE') {
    msg = '✅ Đã ghi nhận phê duyệt của bạn — đang chờ các đồng phê duyệt còn lại ở bước này.';
  }

  logSystemAction('IT_SUPPORT', 'APPROVE_IT_PRICE', `Phê duyệt đề xuất giá [${updated.code}] thành công.`, 'SUCCESS', updated.code);
  showApprovalToast(msg);
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
  refreshApprovalSurfaces();
}

async function rejectItPrice(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;

  const reason = prompt('Nhập lý do từ chối:');
  if (reason === null) return;

  let result;
  try {
    result = await callWorkflowAction('itPriceApprovals', id, 'reject', { comment: reason });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const updated = result.item;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;

  logSystemAction('IT_SUPPORT', 'REJECT_IT_PRICE', `Từ chối đề xuất giá [${updated.code}]. Lý do: ${reason}`, 'SUCCESS', updated.code);
  notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_REJECTED', updated.code, [updated.creator],
    `[VPDT] Đề xuất duyệt giá ${updated.code} bị từ chối`,
    `Đề xuất duyệt giá (${updated.code}) của bạn đã bị từ chối.`,
    reason);
  showApprovalToast('❌ Đã từ chối đề xuất duyệt giá!');
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
  refreshApprovalSurfaces();
}

// "Tôi đang xử lý" — 1 người trong đội Hỗ Trợ IT nhận việc áp giá về mình, khoá lại để chỉ chính
// người đó (hoặc admin) mới xác nhận hoàn thành được sau này (xem claimPriceApply() ở server).
async function claimPriceApplyAction(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'claim-apply', {});
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = result.item;
  logSystemAction('IT_SUPPORT', 'CLAIM_IT_PRICE_APPLY', `Nhận xử lý áp giá [${p.code}]`, 'SUCCESS', p.code);
  renderItPriceApprovals();
  if (currentItPriceModalId === id) renderItPriceModal();
}

// Huỷ nhận xử lý — trả về hàng đợi chung cho người khác trong đội nhận lại.
async function releasePriceApplyClaimAction(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  if (!confirm('Huỷ nhận xử lý đề xuất này? Người khác trong đội Hỗ Trợ IT sẽ nhận lại được.')) return;
  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'release-apply-claim', {});
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = result.item;
  logSystemAction('IT_SUPPORT', 'RELEASE_IT_PRICE_APPLY_CLAIM', `Huỷ nhận xử lý áp giá [${p.code}]`, 'SUCCESS', p.code);
  renderItPriceApprovals();
  if (currentItPriceModalId === id) renderItPriceModal();
}

async function applyItPriceAction(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  const latestFile = (p.files || [])[p.files.length - 1];
  if (!confirm(`Xác nhận đã áp bảng giá "${latestFile ? latestFile.fileName : ''}" vào hệ thống bán hàng?`)) return;

  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'apply', {});
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = result.item;
  logSystemAction('IT_SUPPORT', 'APPLY_IT_PRICE', `Xác nhận đã áp giá [${p.code}]`, 'SUCCESS', p.code);
  // Trước đây bước cuối cùng này (đội Hỗ Trợ IT xác nhận đã áp giá vào hệ thống bán hàng) KHÔNG gửi
  // thông báo gì cho người đề xuất ban đầu — họ chỉ biết đã áp giá xong nếu tự vào lại app kiểm tra.
  // Thêm thông báo email ở đúng bước "hoàn tất" này, khớp mọi bước khác của module (duyệt/từ chối/yêu
  // cầu bổ sung đều đã có thông báo tương ứng, xem approveItPriceConfirmed()/rejectItPrice() ở trên).
  notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_APPLIED', p.code, [result.item.creator],
    `[VPDT] Đề xuất duyệt giá ${p.code} đã áp giá xong`,
    `Đề xuất duyệt giá (${p.code}) của bạn đã được đội Hỗ Trợ IT áp giá vào hệ thống bán hàng, hoàn tất toàn bộ quy trình.`);
  showApprovalToast('✅ Đã xác nhận áp giá thành công!');
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
}

function deleteItPriceAction(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  deleteRecordAdminOnly('itPriceApprovals', id, `đề xuất duyệt giá ${p.code}`, () => {
    DB.itPriceApprovals = DB.itPriceApprovals.filter(x => x.id !== id);
    logSystemAction('IT_SUPPORT', 'DELETE_IT_PRICE', `Xóa đề xuất duyệt giá [${p.code}]`, 'SUCCESS', p.code);
    if (currentItPriceModalId === id) closeItPriceModal();
    renderItPriceApprovals();
  });
}

// So sánh nội dung tệp mới nhất với tệp liền trước — ghép dòng theo giá trị CỘT ĐẦU TIÊN của Mẫu Giá
// (columnLabels[0], vai trò định danh dòng tự nhiên nhất — thường là "Tên mặt hàng"/"Mã hàng" tuỳ mẫu,
// nhưng hệ thống không còn ép buộc ý nghĩa cột nào cả), dùng để hiển thị bảng "So Sánh Thay Đổi" trong
// modal chi tiết (bằng chứng tham chiếu khi có tệp bổ sung). Không khớp được theo cột đầu (trống/trùng)
// thì rơi về so khớp theo vị trí dòng.
// So khớp theo cột đầu tiên (idKey) giữa 2 lần nộp file — trả về từng dòng kèm "kind" (added/removed/
// changed/same) VÀ danh sách changedKeys (đúng những cột có giá trị khác nhau trong dòng "changed") để
// giao diện tô màu đúng từng ô đã đổi, không chỉ đánh dấu cả dòng. So sánh sau khi trim() để khoảng
// trắng thừa đầu/cuối không bị tính nhầm là "đã đổi" (lỗi dương tính giả hay gặp khi copy dữ liệu từ Excel).
// Trả về { rows, newDupKeys, oldDupKeys }: newDupKeys/oldDupKeys là các giá trị mã hàng (idKey) bị lặp lại
// từ 2 dòng trở lên trong CÙNG 1 tệp — trước đây bị Map ghép dòng "nuốt" âm thầm (chỉ giữ dòng cuối cùng),
// nay báo rõ ra để người dùng biết dữ liệu tệp gốc có vấn đề trước khi tin vào bảng so sánh.
function diffPriceFileItems(newItems, oldItems, columnLabels) {
  const idKey = (columnLabels && columnLabels[0]) ? columnLabels[0].key : null;
  const keyOf = (it, idx) => (idKey && it.values?.[idKey]) ? it.values[idKey] : `#${idx}`;
  const norm = (v) => (v || '').toString().trim();
  const findDupKeys = (items) => {
    if (!idKey) return [];
    const counts = new Map();
    (items || []).forEach(it => {
      const v = norm(it.values?.[idKey]);
      if (!v) return;
      counts.set(v, (counts.get(v) || 0) + 1);
    });
    return Array.from(counts.entries()).filter(([, n]) => n > 1).map(([v]) => v);
  };
  const oldMap = new Map((oldItems || []).map((it, idx) => [keyOf(it, idx), it]));
  const newMap = new Map((newItems || []).map((it, idx) => [keyOf(it, idx), it]));
  const keys = Array.from(new Set([...oldMap.keys(), ...newMap.keys()]));
  const rows = keys.map(key => {
    const oldIt = oldMap.get(key), newIt = newMap.get(key);
    if (oldIt && newIt) {
      const changedKeys = (columnLabels || []).map(c => c.key).filter(k => norm(oldIt.values?.[k]) !== norm(newIt.values?.[k]));
      return { values: newIt.values, oldValues: oldIt.values, kind: changedKeys.length ? 'changed' : 'same', changedKeys };
    }
    if (newIt) return { values: newIt.values, oldValues: null, kind: 'added', changedKeys: [] };
    return { values: oldIt.values, oldValues: null, kind: 'removed', changedKeys: [] };
  });
  // Xếp dòng có thay đổi (added/removed/changed) lên đầu để dễ rà soát, dòng "same" (không đổi) xuống
  // cuối — giữ nguyên thứ tự tương đối bên trong mỗi nhóm (sort ổn định).
  const KIND_ORDER = { added: 0, removed: 0, changed: 0, same: 1 };
  rows.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  return { rows, newDupKeys: findDupKeys(newItems), oldDupKeys: findDupKeys(oldItems) };
}

// Link tải Mẫu Giá đã áp dụng cho 1 đề xuất — dùng ở modal chi tiết (cho IT/người duyệt đối chiếu lại
// đúng khuôn cột đã dùng). masterListId có thể null (đề xuất cũ từ trước khi bắt buộc chọn mẫu, hoặc
// mẫu đã bị admin xoá sau đó) — khi đó không render gì.
function itPriceMasterListDownloadLinkHTML(masterListId) {
  if (!masterListId) return '';
  const list = (DB.itPriceMasterLists || []).find(m => m.id === masterListId);
  if (!list) return '';
  return ` <a href="${attachmentDownloadUrl(list.fileUrl, null, list.fileName)}" target="_blank" class="text-sky-600 hover:underline font-semibold">📥 Tải Mẫu</a>`;
}

// Hiển thị "Siêu thị áp dụng" ở modal chi tiết đề xuất — CHỈ mang tính thông tin cho đội Hỗ Trợ IT (đã
// xác nhận với người dùng), không có logic giới hạn xem gì đi kèm.
function itPriceStoreScopeLabel(storeScope) {
  if (!storeScope || storeScope.mode !== 'OTHER') return 'Toàn bộ siêu thị, cửa hàng';
  const stores = storeScope.stores || [];
  return stores.length ? escapeHtml(stores.join(', ')) : '<span class="text-gray-400">—</span>';
}

// "⏳ Hết hiệu lực" — trường THẬT chọn lúc tạo đề xuất (expiryMode/expiryDate), người dùng báo (kèm ảnh
// chụp thật, 10/2026) vẫn tìm không được dù ĐÃ hiện ở modal Chi Tiết từ trước (trước đây chỉ viết trực
// tiếp trong template literal, chưa tách hàm nên không tái dùng được cho search). Tách ra đây để dùng
// chung cho cả hiển thị lẫn mảng tìm kiếm (mirror itPriceTierLabel()).
function itPriceExpiryLabel(p) {
  return p.expiryMode === 'OTHER' && p.expiryDate ? formatDateVN(p.expiryDate) : 'Vĩnh viễn';
}

// Xem trực tiếp 1 file "Tệp Bảng Giá" (p.files[], KHÁC extraFiles) trong Khung Xem Bảo Vệ — mở rộng
// (10/2026, theo yêu cầu người dùng "cho xem trực tiếp toàn bộ nội dung luôn giống đang làm với hồ sơ
// đính kèm") cho MỌI file đã nộp, không chỉ file đã phê duyệt — trước đây chỉ xem được dạng BẢNG dữ liệu
// (columnLabels/items parse sẵn) trong <details>, không có cách mở file .xlsx gốc để xem trực tiếp.
// KHÔNG đổi giới hạn TẢI (downloadLinkHTML ngay trên, vẫn chỉ file đã duyệt mới tải được — quyết định
// nghiệp vụ cũ giữ nguyên) — server (lib/fileAuthz.js mode 'view') vốn đã không giới hạn gì thêm ngoài
// canViewItPriceApproval(), nên phần XEM này không cần sửa gì ở server.
function viewItPriceMainFile(itemId, fileId, evt) {
  // Nút nằm TRONG <summary> (toggle mở/đóng <details>) — chặn nổi bọt để bấm "Xem" không vô tình
  // đóng/mở khối dữ liệu đang xem, cùng khuôn stopEventPropagation() dùng cho nút Tải ngay cạnh.
  if (evt) evt.stopPropagation();
  const p = DB.itPriceApprovals.find(x => x.id === itemId);
  if (!p) return;
  const f = (p.files || []).find(x => x.id === fileId);
  if (!f || !f.fileUrl) return;
  openFileProtectedView({
    title: `📎 ${f.fileName || p.code} (${p.code})`,
    sub: `Phòng ban: ${p.dept} | Người đề xuất: ${p.creatorName}`,
    footerInfo: `Tệp Bảng Giá — Đề xuất duyệt giá: ${p.code}`,
    docCode: p.code,
    fileSrc: f.fileUrl, fileName: f.fileName
  });
}

// Xem trước 1 tệp trong danh sách "Tài liệu bổ sung liên quan" (p.extraFiles[idx]) — cùng Khung Xem
// Bảo Vệ với mọi tệp khác trong hệ thống (mirror viewSubmissionExtraFile()).
function viewItPriceExtraFile(itemId, idx) {
  const p = DB.itPriceApprovals.find(x => x.id === itemId);
  if (!p) return;
  const ef = (p.extraFiles || [])[idx];
  if (!ef || !ef.fileUrl) return;

  openFileProtectedView({
    title: `📎 ${ef.fileName || p.code} (${p.code})`,
    sub: `Phòng ban: ${p.dept} | Người đề xuất: ${p.creatorName}`,
    footerInfo: `Tài liệu bổ sung liên quan — Đề xuất duyệt giá: ${p.code}`,
    docCode: p.code,
    fileSrc: ef.fileUrl, fileType: ef.fileType, fileName: ef.fileName
  });
}

let currentItPriceModalId = null;
// currentItPriceModalContext ('APPROVAL' | 'SUPPORT') — ghi nhớ NÚT nào mở modal (xem
// buildItPriceRowHtml()) để renderItPriceModalControls() ẩn/hiện đúng nhóm nút: Duyệt/Từ chối/Yêu Cầu
// Bổ Sung/Từ Chối Khẩn Cấp CHỈ hiện khi context='APPROVAL' (mở từ Mua Hàng/Vận Hành); nút hỗ trợ/áp giá
// CHỈ hiện khi context='SUPPORT' (mở từ Hỗ Trợ IT). Mặc định 'SUPPORT' cho nơi gọi cũ không truyền
// (an toàn — KHÔNG lộ nhầm nút Duyệt/Từ chối nếu có chỗ nào quên truyền).
let currentItPriceModalContext = 'SUPPORT';

function openItPriceModal(id, context) {
  currentItPriceModalId = id;
  currentItPriceModalContext = context === 'APPROVAL' ? 'APPROVAL' : 'SUPPORT';
  renderItPriceModal();
  document.getElementById('itPriceModal').classList.remove('hidden');
}
function closeItPriceModal() {
  document.getElementById('itPriceModal').classList.add('hidden');
  currentItPriceModalId = null;
  itPriceSupplementPendingFile = null;
}

function renderItPriceModal() {
  const p = DB.itPriceApprovals.find(x => x.id === currentItPriceModalId);
  if (!p) return closeItPriceModal();
  if (!canViewItPriceApproval(currentUser, p)) { alert('Bạn không có quyền xem đề xuất này.'); return closeItPriceModal(); }

  document.getElementById('itPriceModalTitle').innerText = `🏷️ ${p.code}`;
  document.getElementById('itPriceModalSub').innerText = `${p.dept} | ${p.creatorName} | ${p.createdAt}`;

  const historyRows = (p.history || []).filter(h => h.action === 'APPROVED' || h.action === 'REJECTED').map(h =>
    `<div><b>${h.action === 'APPROVED' ? 'Đã duyệt bởi' : 'Đã từ chối bởi'}:</b> ${escapeHtml(h.approver)} · ${escapeHtml(h.time)}${h.comment ? `<br><span class="text-xs text-gray-500">Lý do: ${escapeHtml(h.comment)}</span>` : ''}</div>`
  ).join('');
  // Quy trình phê duyệt đầy đủ (10/2026, yêu cầu người dùng: "muốn xem ai đã phê duyệt và ai chưa phê
  // duyệt") — buildWorkflowStepsStatusHTML() (core.js) tự gắn trạng thái Đã duyệt/Đang chờ/Sắp tới + tên
  // người duyệt từng bước, bổ sung CHO (không thay thế) historyRows phía trên vốn chỉ liệt kê các lượt
  // đã xử lý theo trình tự thời gian.
  const wfStepsStatusHTML = buildWorkflowStepsStatusHTML(resolveItPriceWorkflowConfigForItemClient(p), p.history, p.currentStep, p.status);

  document.getElementById('itPriceModalDetails').innerHTML = `
    <div><b>Trạng thái:</b> ${itPriceStatusBadge(p)}</div>
    <div><b>Áp giá:</b> ${itPriceAppliedBadge(p)}</div>
    ${p.priceType === 'WHOLESALE' ? `<div><b>Mức áp dụng:</b> ${escapeHtml(itPriceTierLabel(p.priceTier))}</div>` : ''}
    ${p.priceType === 'WHOLESALE' ? `<div><b>🏢 Đơn vị áp dụng giá bán buôn:</b> ${p.wholesaleApplyUnit ? escapeHtml(p.wholesaleApplyUnit) : '<span class="text-gray-400">—</span>'}</div>` : ''}
    ${(p.priceType || 'RETAIL') === 'RETAIL' ? `<div><b>📍 Vùng Giá Áp Dụng:</b> ${p.priceZone ? escapeHtml(p.priceZone) : '<span class="text-gray-400">—</span>'}</div>` : ''}
    ${p.masterListName ? `<div><b>Mẫu Giá áp dụng:</b> ${escapeHtml(p.masterListName)}${itPriceMasterListDownloadLinkHTML(p.masterListId)}</div>` : ''}
    <div><b>Lý do điều chỉnh:</b> ${p.reason ? escapeHtml(p.reason) : '<span class="text-gray-400">—</span>'}</div>
    <div><b>🏬 ${p.priceType === 'WHOLESALE' ? 'Siêu thị đề xuất' : 'Siêu thị áp dụng'}:</b> ${itPriceStoreScopeLabel(p.storeScope)}</div>
    ${p.priceType === 'WHOLESALE' ? `<div><b>🏷️ Ngành hàng áp dụng:</b> ${p.nganhHang && p.nganhHang.length ? escapeHtml(itPriceNganhHangNames(p.nganhHang).join(', ')) : '<span class="text-gray-400">—</span>'}</div>` : ''}
    <div><b>📅 Ngày áp dụng:</b> ${p.effectiveDate ? escapeHtml(formatDateVN(p.effectiveDate)) : '<span class="text-gray-400">—</span>'} <b class="ml-2">⏳ Hết hiệu lực:</b> ${escapeHtml(itPriceExpiryLabel(p))}</div>
    ${wfStepsStatusHTML}
    ${historyRows}
    ${p.applied ? `<div><b>Đã áp giá:</b> ${escapeHtml(p.appliedByName || '')} · ${escapeHtml(p.appliedAt || '')}</div>` : ''}
    ${!p.applied && p.applyClaimedBy ? `<div><b>Đang xử lý bởi:</b> ${escapeHtml(p.applyClaimedByName || p.applyClaimedBy)} · ${escapeHtml(p.applyClaimedAt || '')}</div>` : ''}
  `;

  const infoWrap = document.getElementById('itPriceModalInfoRequestsWrap');
  const requests = p.infoRequests || [];
  if (requests.length) {
    infoWrap.classList.remove('hidden');
    document.getElementById('itPriceModalInfoRequests').innerHTML = requests.map(r => `
      <div class="bg-white p-2 rounded border">
        <div class="font-bold">${r.byRole === 'it' ? '🛠️ IT' : '✅ Người duyệt'} ${escapeHtml(r.requestedByName)} yêu cầu bổ sung — ${escapeHtml(r.requestedAt)}</div>
        <div class="text-gray-600">${escapeHtml(r.reason)}</div>
        <div class="mt-1">${r.response
          ? `<span class="px-2 py-0.5 bg-green-100 text-green-800 rounded font-bold text-xs">Đã bổ sung</span> <span class="text-gray-500">${escapeHtml(r.response)} · ${escapeHtml(r.respondedAt)}</span>`
          : `<span class="px-2 py-0.5 bg-amber-100 text-amber-800 rounded font-bold text-xs">Chưa bổ sung</span>`}</div>
      </div>
    `).join('');
  } else {
    infoWrap.classList.add('hidden');
  }

  const files = p.files || [];
  // Xem chú thích resolveApprovedFileIdClient()/resolveApprovedFileUrlClient() (mirror server) ở trên.
  const approvedFileId = resolveApprovedFileIdClient(p);
  // Ngoại lệ tải file CHƯA chính thức duyệt (10/2026, yêu cầu người dùng: "thêm nút tải file từ bước
  // người phê duyệt — người gửi phê duyệt thì vẫn chỉ xem là được"): đúng người duyệt BƯỚC HIỆN TẠI
  // (hồ sơ còn PENDING, đang ở tab Phê Duyệt) được tải file MỚI NHẤT (file họ sắp quyết định) dù chưa
  // chính thức "đã duyệt" — mirror ĐÚNG điều kiện canApprove ở renderItPriceModalControls() (cùng file)
  // và phép kiểm server thật (lib/fileAuthz.js, canApproveStep()/resolveWorkflowStepApprovers()).
  // LỖI ĐÃ VÁ (11/2026, người dùng báo ảnh "chờ duyệt bước cuối (Nhóm Phê Duyệt Cuối) không hiện nút
  // Tải"): trước đây còn bắt buộc `currentItPriceModalContext === 'APPROVAL'` (chỉ mở từ đúng 2 tab
  // Phê Duyệt Giá mới hiện nút Tải) — ĐÚNG với nút Duyệt/Từ chối (quyết định nghiệp vụ, chỉ làm được ở
  // 2 tab đó theo yêu cầu người dùng), nhưng SAI khi áp dụng luôn cho việc TẢI FILE: server
  // (lib/fileAuthz.js, nhánh mode:'download') hoàn toàn KHÔNG kiểm tra "đang mở từ tab/context nào" —
  // chỉ cần đúng người duyệt bước hiện tại (canApproveStep()) + hồ sơ còn PENDING là cho tải, bất kể
  // modal mở từ đâu (Hỗ Trợ IT xem hỗ trợ, Hub Phê Duyệt, tìm theo mã...). Bỏ điều kiện context ở đây để
  // khớp ĐÚNG quyền thật của server — không đổi gì cho nhóm nút Duyệt/Từ chối (vẫn gác ở isApprovalContext
  // riêng, xem renderItPriceModalControls()).
  const wfConfigForDownload = resolveItPriceWorkflowConfigForItemClient(p) || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  const currentStepApproversForDownload = resolveEffectiveStepApprovers(wfConfigForDownload, p.currentStep);
  const canDownloadPendingFile = p.status === 'PENDING'
    && canApproveStep(currentUser, currentStepApproversForDownload, p.history, p.currentStep);
  // LỖI ĐÃ VÁ (11/2026, người dùng phát hiện qua ảnh chụp "Phê Duyệt Giá Bán Buôn" bị chặn tải dù đã
  // từng duyệt — kiểm tra lại cho CẢ bán lẻ): server (lib/fileAuthz.js) đã có ngoại lệ "ai đã TỪNG ký
  // duyệt (action APPROVED, không bị invalidated) ở BẤT KỲ bước nào của chính hồ sơ này thì giữ quyền
  // tải file MỚI NHẤT vĩnh viễn", nhưng client ở đây CHƯA mirror ngoại lệ này — nên nút tải vẫn ẩn sau
  // khi hồ sơ qua bước tiếp theo (dù server thực ra đã cho phép). Thêm điều kiện này để UI khớp đúng
  // quyền thật của server, KHÔNG phân biệt priceType (RETAIL/WHOLESALE dùng chung logic này).
  const everApprovedByUser = (p.history || []).some(h =>
    h.action === 'APPROVED' && !h.invalidated && h.username === currentUser.username);
  document.getElementById('itPriceModalFiles').innerHTML = files.map((f, idx) => {
    const isLatest = idx === files.length - 1;
    const tagLatest = isLatest && files.length > 1 ? ' <span class="px-1.5 py-0.5 bg-sky-100 text-sky-800 rounded text-xs font-bold">Mới nhất</span>' : '';
    const tagOriginal = idx === 0 && files.length > 1 ? ' <span class="px-1.5 py-0.5 bg-gray-200 text-gray-700 rounded text-xs font-bold">Bản gốc</span>' : '';
    const isApprovedFile = f.id === approvedFileId;
    const tagApproved = isApprovedFile ? ' <span class="px-1.5 py-0.5 bg-emerald-100 text-emerald-800 rounded text-xs font-bold">✅ File Đã Được Phê Duyệt</span>' : '';
    // columnLabels snapshot NGAY LÚC NỘP tệp này (xem submitPriceSupplementFile()/itPriceApprovals ở
    // server) — luôn hiển thị đúng tên cột đã dùng lúc đó, kể cả khi Mẫu Giá sau này bị sửa/xoá.
    const columnLabels = f.columnLabels && f.columnLabels.length ? f.columnLabels : [{ key: 'c0', label: 'Dữ liệu' }];
    // Giới hạn tải (mục 2 kế hoạch): CHỈ file khớp đúng resolveApprovedFileUrlClient(p) mới hiện nút
    // tải — server (lib/fileAuthz.js) chặn cứng phía sau nên đây chỉ là ẩn nút cho gọn giao diện, KHÔNG
    // phải lớp bảo vệ duy nhất. File khác vẫn xem được đầy đủ bảng dữ liệu bên dưới (KHÔNG ẩn nội dung).
    // "👁️ Xem" (10/2026) — hiện cho MỌI file (không chỉ file đã duyệt), mở Khung Xem Bảo Vệ xem trực
    // tiếp file .xlsx gốc — KHÁC hẳn downloadLinkHTML (chỉ TẢI mới giới hạn, XEM thì không).
    const viewLinkHTML = ` · <button type="button" data-op="viewItPriceMainFile" data-arg0="${p.id}" data-arg1="${f.id}" data-arg-event="2" class="text-blue-600 hover:underline font-semibold">👁️ Xem</button>`;
    const canDownloadThisFile = isApprovedFile || (isLatest && (canDownloadPendingFile || everApprovedByUser));
    // Tên file TẢI VỀ cộng thêm "mã phiếu" đằng trước (11/2026, yêu cầu người dùng "team IT đối chiếu lại
    // sau này biết file này cập nhật từ mã phiếu nào") — chỉ đổi TÊN FILE lúc tải (tham số `name` của
    // attachmentDownloadUrl()/routes/download.js), KHÔNG đụng tới f.fileName gốc lưu trong DB/hiển thị ở
    // tiêu đề <summary> phía trên.
    const downloadFileNameWithCode = `${p.code} - ${f.fileName}`;
    const downloadLinkHTML = canDownloadThisFile
      ? ` · <a href="${attachmentDownloadUrl(f.fileUrl, null, downloadFileNameWithCode, p.code)}" target="_blank" data-op="stopEventPropagation" data-arg-event="0" class="text-sky-600 hover:underline font-semibold">⬇️ Tải file gốc</a>`
      : ' · <span class="text-gray-400 italic">Chỉ file đã phê duyệt mới tải được</span>';
    // "Đánh dấu cột trước khi tải" (mục 4 kế hoạch) — CHỈ ở đúng file đã duyệt (route mới cũng tự chặn
    // lại y hệt điều kiện này ở server, xem routes/priceFile.js::POST /:id/download-marked).
    const markColsHTML = isApprovedFile ? `
        <div class="p-2 border-t bg-sky-50">
          <button type="button" data-op="toggleItPriceMarkColsBox" data-arg0="${f.id}" class="text-xs font-bold text-sky-700 hover:underline">📋 Đánh dấu cột trước khi tải</button>
          <div id="itPriceMarkColsBox_${f.id}" class="hidden mt-2 space-y-2">
            <p class="text-[11px] text-gray-500">Tick chọn cột cần đội Hỗ Trợ IT chú ý — file tải về vẫn giữ NGUYÊN ĐỦ mọi cột, chỉ tô nền xanh da trời cho các cột đã chọn.</p>
            <div class="flex flex-wrap gap-1.5">${columnLabels.map(col => `
              <label class="itPriceMarkColLabel inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] cursor-pointer bg-white">
                <input type="checkbox" class="itPriceMarkColCheckbox" data-op-change="onItPriceMarkColToggle" data-arg-event="0" value="${escapeHtml(col.key)}">
                <span>${escapeHtml(col.label)}</span>
              </label>`).join('')}
            </div>
            <button type="button" data-op="downloadItPriceMarkedFile" data-arg0="${p.id}" data-arg1="${f.id}" class="bg-sky-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-sky-700">⬇️ Tải file đã đánh dấu</button>
          </div>
        </div>` : '';
    return `
      <details class="border rounded bg-white">
        <summary class="p-2 cursor-pointer font-semibold">📎 ${escapeHtml(f.fileName)}${tagLatest}${tagOriginal}${tagApproved}
          <span class="block text-xs font-normal text-gray-500 mt-0.5">Tải lên bởi ${escapeHtml(f.uploadedByName)} · ${escapeHtml(f.uploadedAt)} · ${(f.items || []).length} dòng${viewLinkHTML}${downloadLinkHTML}
          </span>
        </summary>
        <div class="p-2 border-t overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead><tr class="bg-gray-100 text-left text-gray-700">${columnLabels.map(col =>
              `<th class="border p-1">${escapeHtml(col.label)}</th>`
            ).join('')}</tr></thead>
            <tbody>${(f.items || []).map(it => `<tr>${columnLabels.map(col =>
              `<td class="border p-1">${itPriceCellHTML(it, col)}</td>`
            ).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
        ${markColsHTML}
      </details>
    `;
  }).join('');

  // 📎 Tài liệu bổ sung liên quan (mục A) — mirror ĐÚNG khối render sub.extraFiles ở submissions
  // (~16272), luôn hiện nếu có ít nhất 1 tệp, không cần logic ẩn/hiện phức tạp. Không có khái niệm
  // canDL riêng cho module này (canViewItPriceApproval() đã gác cả modal ở đầu hàm) — Xem/Tải luôn hiện,
  // server (lib/fileAuthz.js) là lớp chặn thật sự phía sau.
  const extraFilesWrap = document.getElementById('itPriceModalExtraFilesWrap');
  const extraFiles = p.extraFiles || [];
  if (extraFiles.length > 0) {
    extraFilesWrap.classList.remove('hidden');
    document.getElementById('itPriceModalExtraFiles').innerHTML = extraFiles.map((ef, idx) => {
      // Cộng "mã phiếu" đằng trước tên file TẢI VỀ, cùng quy ước với "Tải file gốc" ở trên — nhãn hiển
      // thị <span> phía trái giữ NGUYÊN tên file gốc, chỉ tên khi TẢI mới đổi.
      const efDisplayName = `${p.code} - ${ef.fileName || `Tai-lieu-bo-sung-${idx + 1}`}`;
      return `
      <div class="flex items-center justify-between gap-2 ${idx > 0 ? 'border-t pt-1.5 mt-1.5' : ''}">
        <span class="truncate">📎 ${escapeHtml(ef.fileName || '')}</span>
        <div class="flex gap-1 shrink-0">
          <button type="button" data-op="viewItPriceExtraFile" data-arg0="${p.id}" data-arg1="${idx}" class="px-2 py-1 bg-blue-600 text-white rounded text-[11px] font-bold hover:bg-blue-700">👁️ Xem</button>
          <a href="${attachmentDownloadUrl(ef.fileUrl, null, efDisplayName, p.code)}" download="${escapeHtml(efDisplayName)}" class="px-2 py-1 bg-slate-600 text-white rounded text-[11px] font-bold hover:bg-slate-700">⬇️ Tải</a>
        </div>
      </div>
    `;
    }).join('');
  } else {
    extraFilesWrap.classList.add('hidden');
  }

  // Bảng "So Sánh Thay Đổi" — cột động theo ĐÚNG columnLabels của tệp mới nhất (không còn 3 cột cố định
  // Mã hàng/Tên mặt hàng/Thay đổi) + 1 cột "Trạng Thái" phụ ở cuối (Mới thêm/Đã bỏ/Đã đổi/Không đổi).
  const diffWrap = document.getElementById('itPriceModalDiffWrap');
  if (files.length > 1) {
    const latestColumnLabels = files[files.length - 1].columnLabels && files[files.length - 1].columnLabels.length
      ? files[files.length - 1].columnLabels : [{ key: 'c0', label: 'Dữ liệu' }];
    const { rows: diff, newDupKeys, oldDupKeys } = diffPriceFileItems(files[files.length - 1].items, files[files.length - 2].items, latestColumnLabels);
    diffWrap.classList.remove('hidden');
    // Cột "Trạng Thái" đặt ĐẦU TIÊN (trước mọi cột dữ liệu) — bảng nhiều cột dễ kéo ngang, để cuối thì
    // phải cuộn hết mới thấy dòng nào đổi, mất tác dụng cảnh báo ngay từ cái nhìn đầu tiên.
    document.getElementById('itPriceModalDiffHead').innerHTML = `<tr><th class="border p-1">Trạng Thái</th>${latestColumnLabels.map(col =>
      `<th class="border p-1">${escapeHtml(col.label)}</th>`
    ).join('')}</tr>`;
    const KIND_LABEL = {
      added: '<span class="text-emerald-800 font-bold">+ Mới thêm</span>',
      removed: '<span class="text-red-700 font-bold">− Đã bỏ</span>',
      changed: '<span class="text-amber-800 font-bold">≠ Đã đổi</span>',
      same: '<span class="text-gray-400">Không đổi</span>'
    };
    // Tô màu ĐẬM hơn bản trước (đổi từ -50/-100 sang -200 + viền màu) để không bị nhầm lẫn khi lướt nhanh:
    // cả dòng xanh đậm = dòng mới thêm, cả dòng đỏ đậm (kèm gạch ngang) = dòng đã bị xóa, riêng ô vàng đậm
    // = đúng ô có giá trị thay đổi trong dòng "đã đổi" (không tô cả dòng để người xem thấy ngay CHÍNH XÁC
    // cột nào đổi, nhất là khi bảng có nhiều cột).
    const ROW_CLASS = { added: 'bg-emerald-200', removed: 'bg-red-200 text-gray-600 line-through', changed: '', same: '' };
    document.getElementById('itPriceModalDiffBody').innerHTML = diff.map(d => {
      const rowClass = ROW_CLASS[d.kind] || '';
      return `<tr class="${rowClass}"><td class="border p-1 whitespace-nowrap">${KIND_LABEL[d.kind] || ''}</td>${latestColumnLabels.map(col => {
        const cellClass = (d.kind === 'changed' && d.changedKeys.includes(col.key)) ? ' bg-amber-200 border-amber-500 font-semibold text-amber-900' : '';
        return `<td class="border p-1${cellClass}">${escapeHtml(formatItPriceCellValue(col, d.values?.[col.key]))}</td>`;
      }).join('')}</tr>`;
    }).join('');

    // Badge tổng quan: đếm nhanh số dòng theo từng loại thay đổi, hiển thị ngay đầu bảng so sánh để
    // người dùng không cần đếm thủ công qua cột "Trạng Thái".
    const cAdded = diff.filter(d => d.kind === 'added').length;
    const cRemoved = diff.filter(d => d.kind === 'removed').length;
    const cChanged = diff.filter(d => d.kind === 'changed').length;
    document.getElementById('itPriceModalDiffSummary').innerHTML = `
      <div class="flex flex-wrap gap-2 text-xs">
        <span class="px-2 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold">+ ${cAdded} dòng mới</span>
        <span class="px-2 py-1 rounded-full bg-red-100 text-red-800 font-bold">− ${cRemoved} dòng xóa</span>
        <span class="px-2 py-1 rounded-full bg-amber-100 text-amber-800 font-bold">≠ ${cChanged} dòng đổi</span>
      </div>`;

    // Cảnh báo trùng mã hàng: idKey (cột đầu tiên) lặp lại nhiều dòng trong CÙNG 1 tệp khiến việc so khớp
    // theo mã hàng không còn tin cậy (Map chỉ giữ được 1 dòng cho mỗi mã) — hiện cảnh báo ngay trong phần
    // so sánh, không giấu ở nơi khác, để người duyệt biết cần kiểm tra lại tệp gốc.
    const dupWarnEl = document.getElementById('itPriceModalDiffDupWarning');
    if (newDupKeys.length || oldDupKeys.length) {
      const idLabel = escapeHtml(latestColumnLabels[0]?.label || 'mã hàng');
      const parts = [];
      if (newDupKeys.length) parts.push(`<div>⚠️ Tệp mới nhất có ${idLabel} bị lặp: <b>${newDupKeys.map(escapeHtml).join(', ')}</b></div>`);
      if (oldDupKeys.length) parts.push(`<div>⚠️ Tệp trước đó có ${idLabel} bị lặp: <b>${oldDupKeys.map(escapeHtml).join(', ')}</b></div>`);
      dupWarnEl.innerHTML = `<div class="font-bold mb-1">Cảnh báo trùng ${idLabel}</div>${parts.join('')}<div class="mt-1 text-red-600">Kết quả so sánh phía trên có thể không chính xác cho các mã bị trùng — chỉ so được 1 dòng đại diện cho mỗi mã.</div>`;
      dupWarnEl.classList.remove('hidden');
    } else {
      dupWarnEl.classList.add('hidden');
      dupWarnEl.innerHTML = '';
    }
  } else {
    diffWrap.classList.add('hidden');
  }

  renderItPriceModalControls(p);
  renderItPriceModalForward(p);
}

// "Chuyển Tiếp Xin Ý Kiến" (forwardThreads[], 11/2026 — nhân rộng mô hình Văn Bản Trình/Hợp Đồng theo
// yêu cầu người dùng: "chuyển tiếp để lấy ý kiến chuyên viên, chuyên viên xem file áp giá rồi cho ý
// kiến, sau đó trưởng phòng phê duyệt") — tự xác định lại canForwardRoot NGAY TẠI ĐÂY (không nhận tham
// số từ renderItPriceModal()) để hàm tự đứng độc lập, gọi lại được từ refreshForwardHostUI() (core.js)
// sau mỗi forward/forward-reply thành công — mirror ĐÚNG khuôn renderSubModalForward() (module-
// vanbantrinh.js). `canForwardRoot` CHỈ true ở context='APPROVAL' (2 tab Mua Hàng/Vận Hành) — đúng quy
// tắc nghiệp vụ hiện có "Duyệt/Từ chối/Bổ Sung/Khẩn chỉ thao tác được tại 2 tab Phê Duyệt Giá" (xem
// renderItPriceModalControls()), Chuyển Tiếp là 1 hành động của người PHÊ DUYỆT nên theo đúng quy tắc
// đó — khối hiển thị nhánh/trả lời (renderForwardBranchHTML()) vẫn hiện ở MỌI context, không bị giới
// hạn (người được chuyển tiếp mở qua Hộp Thư "📨 Được Nhờ Cho Ý Kiến" vẫn luôn mở với context='APPROVAL',
// xem openForwardInboxEntry() ở core.js).
function renderItPriceModalForward(p) {
  const container = document.getElementById('itPriceModalForward');
  if (!container) return;
  const wfConfig = resolveItPriceWorkflowConfigForItemClient(p) || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, p.currentStep);
  const canForwardRoot = currentItPriceModalContext === 'APPROVAL' && p.status === 'PENDING' &&
    canApproveStep(currentUser, currentStepApprovers, p.history, p.currentStep);
  container.innerHTML = renderForwardBranchHTML('itPriceApprovals', p, p.currentStep, canForwardRoot);
}

// "Đánh dấu cột trước khi tải" (mục 4 kế hoạch) — mở/đóng box checkbox liệt kê columnLabels của file
// đã phê duyệt.
function toggleItPriceMarkColsBox(fileId) {
  const box = document.getElementById(`itPriceMarkColsBox_${fileId}`);
  if (box) box.classList.toggle('hidden');
}

// Tick chọn cột -> đổi nền nhãn sang xanh da trời nhạt (phản hồi trực quan lúc chọn, tô ĐÚNG màu sẽ
// hiện trong file tải về — xem MARK_COLUMN_FILL ở routes/priceFile.js).
function onItPriceMarkColToggle(event) {
  const cb = event.target;
  const label = cb.closest('.itPriceMarkColLabel');
  if (!label) return;
  label.classList.toggle('bg-sky-200', cb.checked);
  label.classList.toggle('bg-white', !cb.checked);
}

// Gọi POST /api/it-price/:id/download-marked (server tự kiểm lại quyền + xác định đúng file đã duyệt —
// KHÔNG tin riêng client, xem routes/priceFile.js) rồi tải blob trả về như file .xlsx — cùng khuôn
// downloadXlsxFromServer() (Quản trị > Xuất Excel) nhưng route khác (route đó không gắn với 1 hồ sơ cụ
// thể/không cần kiểm quyền theo hồ sơ).
async function downloadItPriceMarkedFile(itemId, fileId) {
  const box = document.getElementById(`itPriceMarkColsBox_${fileId}`);
  const columnKeys = box ? Array.from(box.querySelectorAll('.itPriceMarkColCheckbox:checked')).map(cb => cb.value) : [];
  if (!columnKeys.length) return alert('Vui lòng chọn ít nhất 1 cột cần đánh dấu.');
  try {
    const res = await fetch(`/api/it-price/${itemId}/download-marked`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ columnKeys })
    });
    if (res.status === 401) return handleSessionExpired();
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return alert(body.error || 'Không thể tải tệp đã đánh dấu');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const cd = res.headers.get('Content-Disposition') || '';
    const nameMatch = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    const link = document.createElement('a');
    link.href = url;
    link.download = nameMatch ? decodeURIComponent(nameMatch[1]) : 'bang-gia-danh-dau.xlsx';
    link.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    alert('⛔ Không thể kết nối tới máy chủ: ' + e.message);
  }
}

function renderItPriceModalControls(p) {
  const wrap = document.getElementById('itPriceModalControls');
  const blocked = itPriceHasUnresolvedInfoRequest(p);
  const wfConfig = resolveItPriceWorkflowConfigForItemClient(p) || { workflowId: 'WF_1STEP', approvers: { 1: ['admin'] } };
  const currentStepApprovers = resolveEffectiveStepApprovers(wfConfig, p.currentStep);
  const canApprove = p.status === 'PENDING' && canApproveStep(currentUser, currentStepApprovers, p.history, p.currentStep);
  const emergencyPending = p.emergencyRejectStatus === 'PENDING';
  const canApply = p.status === 'APPROVED' && !p.applied && canSupportItPriceClient(currentUser);
  let html = '';

  // "🔧 Thông Tin Kỹ Thuật (Debug)" (11/2026, báo cáo người dùng — "vị trí kiêm nhiệm hiện đúng tên ở
  // Xem Trước Quy Trình [dùng bản nháp mô phỏng CÙNG hàm resolveItPriceWorkflowConfigForItemClient()]
  // nhưng hồ sơ THẬT lại không áp dụng được"): CHỈ admin thấy, THUẦN HIỂN THỊ (không đổi bất kỳ logic
  // khớp/duyệt nào) — đối chiếu TRỰC TIẾP trên đúng hồ sơ thật đang xem, để admin tự so dữ liệu RAW đang
  // lưu (priceTier/storeScope.stores/nganhHang/currentStep) với những gì màn Xem Trước Quy Trình mô
  // phỏng, không cần mở F12/Console (admin thao tác trên điện thoại). currentStepApprovers đã tính sẵn ở
  // trên — chỉ việc tra tên hiển thị cho từng username, cùng khuôn resolveApprovalHubSubmitter()
  // (core-approvalhub.js).
  if (currentUser?.perms?.admin) {
    // "Khối 0" (quyền truy cập module) là 1 LỚP LỌC RIÊNG, CHẠY TRƯỚC khi filterItPriceApprovalsForUser()
    // tính đúng người duyệt theo quy trình (xem canAccessItPriceApprovalModuleServer(), lib/recordViewScope.js)
    // — 1 người ĐÃ được tính đúng vào currentStepApprovers (vị trí kiêm nhiệm khớp đúng quy trình) vẫn có
    // thể bị vòng lặp Khối 0 ở routes/data.js XOÁ SẠCH hồ sơ WHOLESALE/RETAIL khỏi GET /api/data của họ
    // TRƯỚC KHI currentStepApprovers kịp áp dụng, nếu tài khoản đó KHÔNG có quyền module Hỗ Trợ IT/Vận
    // Hành(Bán Buôn)/Mua Hàng(Bán Lẻ) và cũng không thuộc Nhóm Phê Duyệt Cuối đúng priceType — mirror ĐÚNG
    // điều kiện canAccessItPriceApprovalModuleServer() để admin tự phát hiện ngay tại đây (không cần F12),
    // thay vì chỉ tin "có tên đúng trong currentStepApprovers là chắc chắn thấy được hồ sơ".
    const groupsKey = p.priceType === 'WHOLESALE' ? 'extraApprovalGroups_ITPRICE_WHOLESALE' : 'extraApprovalGroups_ITPRICE_RETAIL';
    const extraGroups = DB[groupsKey] || [];
    function debugKhoi0Check(username) {
      const u = (DB.users || []).find(x => x.username === username);
      if (!u) return { ok: false, reason: 'Không tìm thấy tài khoản trong DB.users' };
      if (hasModuleAccess(u, 'itSupport')) return { ok: true, reason: 'có quyền module Hỗ Trợ IT' };
      const secondModuleKey = p.priceType === 'WHOLESALE' ? 'vanHanh' : 'muaHang';
      const secondModuleLabel = p.priceType === 'WHOLESALE' ? 'Vận Hành' : 'Mua Hàng';
      if (hasModuleAccess(u, secondModuleKey)) return { ok: true, reason: `có quyền module ${secondModuleLabel}` };
      if (extraGroups.some(g => (g.members || []).includes(username))) return { ok: true, reason: 'thuộc Nhóm Phê Duyệt Cuối' };
      return { ok: false, reason: `KHÔNG có quyền module Hỗ Trợ IT/${secondModuleLabel}, cũng không thuộc Nhóm Phê Duyệt Cuối` };
    }
    const approverNames = currentStepApprovers.map(username => {
      const u = (DB.users || []).find(x => x.username === username);
      const khoi0 = debugKhoi0Check(username);
      const khoi0Badge = khoi0.ok ? '' : ` <span class="text-red-600 font-bold">⚠️ BỊ "KHỐI 0" ẨN KHỎI HỒ SƠ (${escapeHtml(khoi0.reason)})</span>`;
      return `${escapeHtml(u ? u.name : username)} (${escapeHtml(username)})${khoi0Badge}`;
    });
    html += `<details class="bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600 p-2">
      <summary class="cursor-pointer font-bold text-slate-700">🔧 Thông Tin Kỹ Thuật (chỉ Admin thấy)</summary>
      <div class="mt-1.5 space-y-0.5">
        <div>Mức giá (priceTier): <b>${escapeHtml(p.priceTier || '(trống)')}</b></div>
        <div>Siêu Thị Đề Xuất (storeScope.stores): <b>${p.storeScope?.stores?.length ? escapeHtml(p.storeScope.stores.join(', ')) : '(trống — áp dụng mọi siêu thị)'}</b></div>
        <div>Ngành Hàng (nganhHang): <b>${p.nganhHang?.length ? escapeHtml(p.nganhHang.join(', ')) : '(trống — áp dụng mọi ngành hàng)'}</b></div>
        <div>Bước hiện tại (currentStep): <b>${escapeHtml(String(p.currentStep ?? '(trống)'))}</b></div>
        <div>Người duyệt bước này hệ thống đang tính ra (currentStepApprovers): <b>${approverNames.length ? approverNames.join(', ') : '⚠️ KHÔNG CÓ AI (rỗng)'}</b></div>
      </div>
    </details>`;
  }

  // Băng thông báo hiển thị cho MỌI người xem hồ sơ (người đề xuất, người duyệt, đội IT) khi đang có 1
  // yêu cầu "Từ chối khẩn cấp" chờ xử lý — đúng yêu cầu nghiệp vụ minh bạch, không chỉ riêng người có
  // quyền quyết định mới thấy.
  if (emergencyPending) {
    html += `<div class="bg-red-50 text-red-800 p-2 rounded border border-red-200">
      🚨 <b>${escapeHtml(p.emergencyRejectRequestedByName)}</b> đã gửi yêu cầu <b>Từ chối khẩn cấp</b> lúc ${escapeHtml(p.emergencyRejectRequestedAt)} — đang chờ người có quyền xét duyệt.
      <br><span class="text-xs">Lý do: "${escapeHtml(p.emergencyRejectReason)}"</span>
    </div>`;
  } else if (p.emergencyRejectStatus === 'DENIED') {
    html += `<div class="bg-gray-50 text-gray-600 p-2 rounded border border-gray-200 text-xs">
      Yêu cầu Từ chối khẩn cấp trước đó (bởi ${escapeHtml(p.emergencyRejectRequestedByName)}) đã bị ${escapeHtml(p.emergencyRejectDecidedByName)} từ chối${p.emergencyRejectDecisionComment ? `: "${escapeHtml(p.emergencyRejectDecisionComment)}"` : '.'}
    </div>`;
  }

  // Duyệt/Từ chối/Yêu Cầu Bổ Sung/Từ Chối Khẩn CHỈ thao tác được tại 2 tab Phê Duyệt Giá (Mua Hàng/Vận
  // Hành, context='APPROVAL') — Hỗ Trợ IT (context='SUPPORT') chỉ còn xem thông tin + nút hỗ trợ/áp giá,
  // theo đúng yêu cầu nghiệp vụ: "Phê duyệt/từ chối/bổ sung/phê duyệt khẩn cấp làm tại 2 tab phê duyệt
  // giá. Riêng IT sẽ là các nút còn lại như hỗ trợ và áp giá thôi".
  const isApprovalContext = currentItPriceModalContext === 'APPROVAL';

  // Người có quyền itPriceEmergencyRejectApprove(Wholesale/Retail) đúng priceType xét duyệt trực tiếp ngay tại đây.
  if (isApprovalContext && emergencyPending && canApproveItPriceEmergencyRejectClient(currentUser, p.priceType)) {
    html += `<div class="flex gap-2 flex-wrap mt-2">
      <button type="button" data-op="approveItPriceEmergencyRejectAction" data-arg0="${p.id}" class="bg-red-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-700">✅ Duyệt Huỷ Hồ Sơ</button>
      <button type="button" data-op="denyItPriceEmergencyRejectAction" data-arg0="${p.id}" class="bg-gray-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-600">❌ Từ Chối Yêu Cầu Này</button>
    </div>`;
  }

  // Nút "Từ chối khẩn" — CHỈ đúng người đã bấm Duyệt ở bước cuối cùng (hoặc admin), khi hồ sơ đã
  // APPROVED nhưng CHƯA áp giá thật, và chưa có yêu cầu nào khác đang chờ xử lý. `!p.applyClaimedBy`
  // ĐỘC LẬP với nhánh admin của isFinalStepApproverOfItPriceClient() (không đặt sau/trong nhánh đó) —
  // IT đã bấm "Tôi đang xử lý" (applyClaimedBy có giá trị) thì ẩn nút này cho MỌI người, KỂ CẢ ADMIN,
  // khớp chặn cứng phía server ở requestItPriceEmergencyReject() (lib/recordActions.js).
  if (isApprovalContext && p.status === 'APPROVED' && !p.applied && !emergencyPending && !p.applyClaimedBy && isFinalStepApproverOfItPriceClient(currentUser, p)) {
    html += `<div class="mt-2">
      <button type="button" data-op="requestItPriceEmergencyRejectAction" data-arg0="${p.id}" class="bg-red-700 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-800">🚨 Từ Chối Khẩn</button>
      <p class="text-[11px] text-gray-500 mt-1">Bạn đã duyệt hồ sơ này ở bước cuối cùng nhưng muốn dừng lại trước khi Hỗ Trợ IT áp giá thật — gửi yêu cầu cho người có quyền xét duyệt để huỷ hồ sơ.</p>
    </div>`;
  } else if (isApprovalContext && p.status === 'APPROVED' && !p.applied && !emergencyPending && p.applyClaimedBy && isFinalStepApproverOfItPriceClient(currentUser, p)) {
    html += `<div class="mt-2 text-[11px] text-gray-500 italic">🚨 Từ Chối Khẩn tạm khoá — IT (${escapeHtml(p.applyClaimedByName || p.applyClaimedBy)}) đang xử lý áp giá, chờ huỷ nhận việc hoặc hoàn tất trước.</div>`;
  }

  if (isApprovalContext && canApprove) {
    if (blocked) {
      html += `<div class="bg-amber-50 text-amber-800 p-2 rounded border border-amber-200">⏳ Đang chờ người đề xuất tải lên tệp bổ sung trước khi có thể duyệt.</div>`;
    } else {
      const wfForLabel = DB.workflows.find(w => w.id === wfConfig.workflowId) || { steps: [] };
      const approveLabel = resolveStepActionLabel(wfForLabel, p.currentStep);
      html += `<div class="flex gap-2 flex-wrap">
        <button type="button" data-op="approveItPrice" data-arg0="${p.id}" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✅ ${escapeHtml(approveLabel)}</button>
        <button type="button" data-op="rejectItPrice" data-arg0="${p.id}" class="bg-red-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-700">❌ Từ chối</button>
        <button type="button" data-op="requestItPriceInfoApprover" data-arg0="${p.id}" class="bg-amber-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-600">✉️ Yêu Cầu Bổ Sung</button>
      </div>`;
    }
  }

  // Hỗ trợ/áp giá (Tôi Đang Xử Lý/Xác Nhận Đã Áp Giá/Huỷ Nhận Xử Lý/Yêu Cầu Bổ Sung của IT) CHỈ hiện ở
  // Hỗ Trợ IT (context='SUPPORT') — đúng "IT sẽ là các nút còn lại như hỗ trợ và áp giá thôi".
  if (!isApprovalContext && canApply) {
    if (emergencyPending) {
      html += `<div class="bg-red-50 text-red-800 p-2 rounded border border-red-200 mt-2">🚨 Đang chờ xét duyệt yêu cầu Từ chối khẩn cấp — tạm khoá nhận xử lý/xác nhận áp giá.</div>`;
    } else if (blocked) {
      html += `<div class="bg-amber-50 text-amber-800 p-2 rounded border border-amber-200 mt-2">⏳ Đang chờ người đề xuất tải lên tệp bổ sung trước khi có thể xác nhận áp giá.</div>`;
    } else {
      const isAdmin = !!currentUser.perms?.admin;
      const claimedByMe = p.applyClaimedBy === currentUser.username;
      const claimedByOther = !!p.applyClaimedBy && !claimedByMe;
      let claimHtml = '';
      // Bắt buộc bấm "Tôi đang xử lý" trước — chỉ đúng người đã nhận (hoặc admin) mới thấy nút xác
      // nhận hoàn thành, khớp yêu cầu nghiệp vụ: người khác không tự ý xác nhận hộ (xem
      // applyPriceApproval() ở lib/recordActions.js).
      if (!p.applyClaimedBy) {
        claimHtml += `<button type="button" data-op="claimPriceApplyAction" data-arg0="${p.id}" class="bg-sky-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-sky-700">🖐️ Tôi Đang Xử Lý</button>`;
        if (isAdmin) {
          claimHtml += `<button type="button" data-op="applyItPriceAction" data-arg0="${p.id}" class="bg-teal-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-teal-700">🏷️ Xác nhận đã áp giá</button>`;
        }
      } else if (claimedByMe || isAdmin) {
        claimHtml += `<button type="button" data-op="applyItPriceAction" data-arg0="${p.id}" class="bg-teal-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-teal-700">🏷️ Xác nhận đã áp giá</button>`;
        claimHtml += `<button type="button" data-op="releasePriceApplyClaimAction" data-arg0="${p.id}" class="bg-gray-400 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-500">↩️ Huỷ Nhận Xử Lý</button>`;
      }
      if (claimedByOther && !isAdmin) {
        claimHtml += `<span class="text-xs text-gray-500 self-center">🖐️ Đang được xử lý bởi <b>${escapeHtml(p.applyClaimedByName || p.applyClaimedBy)}</b> — bạn không xác nhận được đề xuất này.</span>`;
      }
      html += `<div class="flex gap-2 flex-wrap items-center mt-2">
        ${claimHtml}
        <button type="button" data-op="requestItPriceInfoIt" data-arg0="${p.id}" class="bg-amber-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-amber-600">✉️ Yêu Cầu Bổ Sung</button>
      </div>`;
    }
  }

  // "Phản Hồi Yêu Cầu Bổ Sung" (11/2026, theo yêu cầu người dùng: "cho phép người tạo phê duyệt có thể
  // bổ sung được TẤT CẢ thông tin, từ thông tin chọn người phê duyệt, thông tin up file các thứ... cho
  // phép sửa lại chỗ phê duyệt giá bán lẻ này và giá bán buôn") — TRƯỚC ĐÂY chỉ có 1 ô chọn tệp bảng
  // giá bổ sung (append-only), nay mở lại TOÀN BỘ form giống hệt lúc tạo (trừ priceType, khoá cứng —
  // xem submitPriceSupplementFile() ở lib/recordActions.js), đã điền sẵn giá trị hiện có của hồ sơ.
  // renderItPriceSupplementEditForm() trả HTML, initItPriceSupplementEditForm() chạy NGAY SAU khi gán
  // wrap.innerHTML (cần DOM đã tồn tại để populate multi-select/dynamic fields/Nhóm Phê Duyệt Cuối).
  const needsSupplementForm = blocked && p.creator === currentUser.username;
  if (needsSupplementForm) {
    const openReq = (p.infoRequests || []).find(r => !r.response);
    html += renderItPriceSupplementEditForm(p, openReq);
  }

  // "Phiếu Phê Duyệt Giá Bán Buôn" (11/2026) — CHỈ Bán Buôn, chỉ sau khi đã APPROVED hoàn tất, cho
  // người tạo/đã từng duyệt bất kỳ bước nào/admin (canAccessItPriceWholesaleApprovalSlip(), mirror ĐÚNG
  // khuôn canAccessOperationOrderApprovalSlip() ở module-vanhanh.js).
  if (p.priceType === 'WHOLESALE' && p.status === 'APPROVED' && canAccessItPriceWholesaleApprovalSlip(currentUser, p)) {
    html += `<div class="mt-2 flex gap-2 flex-wrap">
      <button type="button" data-op="viewItPriceWholesaleApprovalSlip" data-arg0="${p.id}" class="bg-indigo-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-indigo-700">🖨️ Xem Phiếu Phê Duyệt</button>
      <button type="button" data-op="downloadItPriceWholesaleApprovalSlip" data-arg0="${p.id}" class="bg-indigo-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-indigo-600">⬇️ Tải Phiếu Phê Duyệt</button>
    </div>`;
  }

  if (currentUser.perms?.admin) {
    html += `<div class="mt-2"><button type="button" data-op="deleteItPriceAction" data-arg0="${p.id}" class="bg-gray-500 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-600">🗑️ Xóa</button></div>`;
  }

  if (!html) html = '<p class="text-gray-400 italic">Không có thao tác nào khả dụng cho vai trò hiện tại.</p>';
  wrap.innerHTML = html;
  // Phải chạy SAU khi DOM trên đã tồn tại (multi-select/Trường Bổ Sung/Nhóm Phê Duyệt Cuối tự dựng cần
  // querySelector được các mount div vừa gán ở trên) — xem renderItPriceSupplementEditForm().
  if (needsSupplementForm) initItPriceSupplementEditForm(p);
}

// ===== "Phản Hồi Yêu Cầu Bổ Sung" — sửa lại TOÀN BỘ thông tin đề xuất (11/2026) =====
// id các field đều mang tiền tố riêng "itPriceSupp*" (KHÁC hẳn id của 2 form Tạo đang có —
// itPriceXxx ở module-itsupport-price.js cho Bán Buôn, mhItPriceXxx ở module-muahang.js cho Bán Lẻ) —
// vì modal Chi Tiết (nơi widget này hiện) có thể đang mở CÙNG LÚC 1 trong 2 form Tạo đó còn tồn tại
// trong DOM (fragment đã lazy-load từ trước, chỉ đang ẩn), trùng id sẽ phá cả 2 bên. Vì cùng lý do,
// KHÔNG tái dùng renderExtraApprovalMount()/readSelectedExtraApprovalLayers() (core.js — id sinh ra
// chỉ phụ thuộc moduleKey, không có cách truyền thêm hậu tố riêng) mà tự dựng 1 bản đơn giản hơn
// (itPriceSupp*) ở ngay dưới, cùng đọc đúng DB.extraApprovalGroups_<moduleKey>/extraApprovalLevels_<...>.
function renderItPriceSupplementEditForm(p, openReq) {
  const isWholesale = p.priceType === 'WHOLESALE';
  const masterLists = (DB.itPriceMasterLists || []).filter(m => !m.priceType || m.priceType === p.priceType);
  const masterListOptionsHTML = masterLists.length
    ? `<div>
        <label class="block font-semibold text-sky-900 mb-1">📐 Mẫu Giá Phê Duyệt <span class="text-red-500">*</span></label>
        <select id="itPriceSuppMasterListSelect" class="w-full border p-1.5 rounded bg-white">
          <option value="">-- Chọn Mẫu Giá Phê Duyệt --</option>
          ${masterLists.map(m => `<option value="${m.id}">${escapeHtml(m.name)} (${(m.columns || []).length} cột)</option>`).join('')}
        </select>
      </div>`
    : '';
  const wholesaleFieldsHTML = isWholesale ? `
      <div>
        <label class="block font-semibold text-sky-900 mb-1">Mức Margin / Chiết Khấu <span class="text-red-500">*</span></label>
        <select id="itPriceSuppTier" class="w-full border p-1.5 rounded bg-white">
          <option value="">-- Chọn mức áp dụng --</option>
          <option value="MARGIN_LT5">Margin &lt; 5%</option>
          <option value="MARGIN_GTE5">Margin ≥ 5%</option>
          <option value="DISCOUNT_LTE5">Chiết khấu ≤ 5%</option>
          <option value="DISCOUNT_GT5">Chiết khấu &gt; 5%</option>
        </select>
      </div>
      <div>
        <label class="block font-semibold text-sky-900 mb-1">🏢 Đơn Vị Áp Dụng Giá Bán Buôn <span class="text-red-500">*</span></label>
        <input id="itPriceSuppWholesaleApplyUnit" type="text" maxlength="300" class="w-full border p-1.5 rounded bg-white">
      </div>
      <div>
        <label class="block font-semibold text-sky-900 mb-1">🏬 Siêu Thị Đề Xuất <span class="text-red-500">*</span></label>
        <div id="itPriceSuppStoreScopeMultiSelect" class="border rounded p-2 bg-white"></div>
      </div>
      <div>
        <label class="block font-semibold text-sky-900 mb-1">🏷️ Ngành Hàng Áp Dụng <span class="text-red-500">*</span></label>
        <div id="itPriceSuppNganhHangMultiSelect" class="border rounded p-2 bg-white"></div>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div>
          <label class="block font-semibold text-sky-900 mb-1">📅 Ngày Áp Dụng <span class="text-red-500">*</span></label>
          <input id="itPriceSuppEffectiveDate" type="date" class="w-full border p-1.5 rounded bg-white">
        </div>
        <div>
          <label class="block font-semibold text-sky-900 mb-1">⏳ Ngày Hết Hiệu Lực</label>
          <select id="itPriceSuppExpiryMode" data-op-change="onItPriceSuppExpiryModeChange" class="w-full border p-1.5 rounded bg-white">
            <option value="PERMANENT">Vĩnh viễn</option>
            <option value="OTHER">Khác</option>
          </select>
          <div id="itPriceSuppExpiryDateWrap" class="hidden mt-2">
            <input id="itPriceSuppExpiryDate" type="date" class="w-full border p-1.5 rounded bg-white">
          </div>
        </div>
      </div>` : `
      <div>
        <label class="block font-semibold text-sky-900 mb-1">📍 Vùng Giá Áp Dụng</label>
        <select id="itPriceSuppRetailZone" class="w-full border p-1.5 rounded bg-white">
          <option value="">-- Không chọn --</option>
          ${(DB.priceZones || []).map(z => `<option value="${escapeHtml(z)}">${escapeHtml(z)}</option>`).join('')}
        </select>
      </div>`;
  return `
    <div class="bg-sky-50 p-3 rounded border border-sky-200 space-y-3 mt-2">
      <h4 class="font-bold text-sky-900">📤 Phản Hồi Yêu Cầu Bổ Sung — sửa lại thông tin đề xuất</h4>
      <p class="text-amber-700">${escapeHtml(openReq.requestedByName)} yêu cầu: "${escapeHtml(openReq.reason)}"</p>
      <p class="text-gray-500">Bạn có thể sửa lại TOÀN BỘ thông tin bên dưới (kể cả người phê duyệt/tệp bảng giá) trước khi gửi lại — các giá trị hiện có của đề xuất đã được điền sẵn.</p>
      ${wholesaleFieldsHTML}
      ${masterListOptionsHTML}
      <div>
        <label class="block font-semibold text-sky-900 mb-1">Lý Do Điều Chỉnh Giá</label>
        <textarea id="itPriceSuppReason" class="w-full border p-1.5 rounded h-16"></textarea>
      </div>
      <div>
        <label class="block font-semibold text-sky-900 mb-1">📎 Tệp Bảng Giá Mới (tuỳ chọn — không chọn thì giữ nguyên tệp hiện có)</label>
        <input id="itPriceSupplementFileInput" type="file" accept=".xlsx,.xls" data-op-change="onItPriceSupplementFileChange" data-arg-event="0" class="w-full border p-1.5 rounded bg-white">
        <p id="itPriceSupplementFileStatus" class="text-gray-500 mt-1"></p>
        <p class="text-gray-400 mt-1">Nếu chọn tệp mới, tệp sẽ được THÊM vào bên cạnh tệp gốc, không thay thế — người duyệt/IT sẽ xem được cả bảng so sánh.</p>
      </div>
      <div>
        <label class="block font-semibold text-sky-900 mb-1">📎 Tài liệu bổ sung liên quan</label>
        <input id="itPriceSuppExtraFiles" type="file" multiple data-op-change="onMultiFileChosen" data-arg-el="0" data-arg1="itPriceSuppExtraFilesChip" class="w-full border p-1.5 rounded bg-white">
        <div id="itPriceSuppExtraFilesChip" class="mt-1 flex flex-wrap gap-1"></div>
      </div>
      <div id="itPriceSuppDynamicFields" class="contents"></div>
      <div id="itPriceSuppExtraApprovalBlock"></div>
      <button type="button" id="itPriceSupplementSendBtn" data-op="submitItPriceSupplementAction" data-arg0="${p.id}" class="bg-sky-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-sky-700">Gửi Bổ Sung</button>
    </div>`;
}

function onItPriceSuppExpiryModeChange() {
  const mode = document.getElementById('itPriceSuppExpiryMode').value;
  document.getElementById('itPriceSuppExpiryDateWrap').classList.toggle('hidden', mode !== 'OTHER');
}

// Điền sẵn giá trị hiện có của hồ sơ (p) vào form vừa dựng ở renderItPriceSupplementEditForm() — chạy
// NGAY SAU khi wrap.innerHTML đã gán (DOM đã tồn tại).
function initItPriceSupplementEditForm(p) {
  const isWholesale = p.priceType === 'WHOLESALE';
  if (isWholesale) {
    document.getElementById('itPriceSuppTier').value = p.priceTier || '';
    document.getElementById('itPriceSuppWholesaleApplyUnit').value = p.wholesaleApplyUnit || '';
    renderMultiSelectDropdown('itPriceSuppStoreScopeMultiSelect', DB.stores || [], p.storeScope?.stores || [], {
      placeholder: '🔍 Tìm siêu thị/cửa hàng để thêm...', emptyText: 'Chưa chọn siêu thị/cửa hàng nào.'
    });
    renderMultiSelectDropdown('itPriceSuppNganhHangMultiSelect', itPriceNganhHangOptionsForCurrentDept(), p.nganhHang || [], {
      placeholder: '🔍 Tìm ngành hàng để thêm... (từ Danh Mục Ngành Hàng)', emptyText: 'Chưa chọn ngành hàng nào.',
      chipClass: 'bg-emerald-100 text-emerald-800', hoverClass: 'hover:bg-emerald-50'
    });
    document.getElementById('itPriceSuppEffectiveDate').value = p.effectiveDate || '';
    document.getElementById('itPriceSuppExpiryMode').value = p.expiryMode === 'OTHER' ? 'OTHER' : 'PERMANENT';
    document.getElementById('itPriceSuppExpiryDateWrap').classList.toggle('hidden', p.expiryMode !== 'OTHER');
    if (p.expiryMode === 'OTHER') document.getElementById('itPriceSuppExpiryDate').value = p.expiryDate || '';
  } else {
    const zoneSel = document.getElementById('itPriceSuppRetailZone');
    if (zoneSel) zoneSel.value = p.priceZone || '';
  }
  const masterListSel = document.getElementById('itPriceSuppMasterListSelect');
  if (masterListSel && p.masterListId) masterListSel.value = String(p.masterListId);
  document.getElementById('itPriceSuppReason').value = p.reason || '';

  const modKey = isWholesale ? 'IT_PRICE_WHOLESALE' : 'IT_PRICE_RETAIL';
  renderDynamicInputsForModule(modKey, 'itPriceSuppDynamicFields');
  prefillDynamicFieldsData('itPriceSuppDynamicFields', p.customData);

  itPriceSuppRenderExtraApproval(isWholesale ? 'ITPRICE_WHOLESALE' : 'ITPRICE_RETAIL', p);
}

// ===== "Nhóm Phê Duyệt Cuối" — bản tự dựng riêng cho form này (itPriceSupp*), KHÔNG dùng
// renderExtraApprovalMount()/readSelectedExtraApprovalLayers() ở core.js (lý do: xem chú thích đầu
// khối trên) — cùng nguồn dữ liệu (DB.extraApprovalGroups_<moduleKey>/extraApprovalLevels_<moduleKey>)
// nhưng id/class riêng, không đụng tới 2 mount thật của 2 form Tạo (extraApprovalMount_ITPRICE_*).
function itPriceSuppRenderExtraApproval(moduleKey, item) {
  const mount = document.getElementById('itPriceSuppExtraApprovalBlock');
  if (!mount) return;
  const levels = DB[`extraApprovalLevels_${moduleKey}`] || [];
  const groups = DB[`extraApprovalGroups_${moduleKey}`] || [];
  if (!levels.length || !groups.length) { mount.innerHTML = ''; return; }
  mount.innerHTML = `
    <div class="border-t border-sky-200 pt-3">
      <label class="block font-semibold text-sky-900 mb-1">🧭 Cấp Phê Duyệt Cuối Cùng</label>
      <select id="itPriceSuppExtraApprovalLevel" class="w-full border rounded p-1.5 bg-white mb-2" data-op-change="itPriceSuppOnExtraApprovalLevelChange" data-arg0="${escapeHtml(moduleKey)}">
        ${levels.map(l => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.label)}</option>`).join('')}
      </select>
      <label class="block font-semibold text-sky-900 mb-1">✅ Phê Duyệt Thêm</label>
      <div id="itPriceSuppExtraApprovalLayers" class="space-y-2"></div>
    </div>`;
  const levelSel = document.getElementById('itPriceSuppExtraApprovalLevel');
  if (item?.extraApprovalLevel && levels.some(l => l.id === item.extraApprovalLevel)) {
    levelSel.value = item.extraApprovalLevel;
  }
  itPriceSuppRenderExtraApprovalLayers(moduleKey, item);
}

// Cùng khuôn resolveApprovalLevelRuleClient() (core.js)/resolveApprovalLevelRule() (lib/createValidation.js
// — server đọc ĐÚNG field này) — level.visibleGroupIds/lockedGroupIds, KHÔNG tự đặt tên field khác.
function itPriceSuppGetLevelRule(moduleKey, levelKey) {
  const levels = DB[`extraApprovalLevels_${moduleKey}`] || [];
  const groups = DB[`extraApprovalGroups_${moduleKey}`] || [];
  const level = levels.find(l => l.id === levelKey) || levels.find(l => l.isSystemDefault) || levels[0];
  const allGroupIds = groups.map(g => g.id);
  if (!level) return { visible: [], locked: [] };
  return {
    visible: Array.isArray(level.visibleGroupIds) ? level.visibleGroupIds : allGroupIds,
    locked: Array.isArray(level.lockedGroupIds) ? level.lockedGroupIds : []
  };
}

function itPriceSuppRenderExtraApprovalLayers(moduleKey, item) {
  const container = document.getElementById('itPriceSuppExtraApprovalLayers');
  if (!container) return;
  const levelKey = document.getElementById('itPriceSuppExtraApprovalLevel')?.value;
  const rule = itPriceSuppGetLevelRule(moduleKey, levelKey);
  const groups = DB[`extraApprovalGroups_${moduleKey}`] || [];
  const visibleGroups = groups.filter(g => rule.visible.includes(g.id));
  const prefillLayer = (layerKey) => (item?.extraApprovalLayers || []).find(l => l.layerKey === layerKey);
  container.innerHTML = visibleGroups.map(g => {
    const members = (g.members || []).map(un => (DB.users || []).find(u => u.username === un)).filter(Boolean);
    const locked = rule.locked.includes(g.id);
    const disabled = locked || members.length === 0;
    const prev = prefillLayer(g.id);
    const checked = locked || !!prev;
    let memberPickerHTML = '';
    if (!disabled && members.length) {
      if (members.length === 1) {
        memberPickerHTML = `<div class="text-[11px] text-emerald-700 ml-5">Người duyệt: ${escapeHtml(members[0].name)} (tự động — chỉ có 1 người được cấu hình).</div>`;
      } else {
        const prevUsername = prev?.approvers?.[0] || '';
        memberPickerHTML = `<div class="ml-5 mt-1">
          <select class="itPriceSuppExtraLayerSingleApprover w-full border rounded p-1 text-[11px] bg-white" data-layer="${escapeHtml(g.id)}">
            <option value="">-- Chọn người phê duyệt --</option>
            ${members.map(u => `<option value="${escapeHtml(u.username)}" ${u.username === prevUsername ? 'selected' : ''}>${escapeHtml(u.name)}</option>`).join('')}
          </select>
        </div>`;
      }
    } else if (disabled && !locked) {
      memberPickerHTML = `<div class="text-[11px] text-gray-400 italic ml-5">Admin chưa gán thành viên nào cho nhóm này.</div>`;
    }
    return `
      <label class="flex items-start gap-1.5 text-xs ${disabled ? 'opacity-60' : 'cursor-pointer'}">
        <input type="checkbox" class="itPriceSuppExtraLayerToggle mt-0.5" value="${escapeHtml(g.id)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
        <span class="font-semibold text-gray-700">${escapeHtml(g.label)}</span>
        ${locked ? '<span class="text-[10px] text-amber-600 italic ml-1">Bắt buộc</span>' : ''}
      </label>
      ${memberPickerHTML}`;
  }).join('') || '<p class="text-gray-400 italic text-xs">Không có nhóm phê duyệt thêm nào khả dụng ở cấp này.</p>';
}

function itPriceSuppOnExtraApprovalLevelChange(moduleKey) {
  itPriceSuppRenderExtraApprovalLayers(moduleKey, null);
}

// Đọc lại cấp + lớp phê duyệt cuối bổ sung + người đã chọn TỪ FORM HIỆN TẠI — cùng hình dạng trả về với
// readSelectedExtraApprovalLayers() (core.js) để callRecordAction('submit-supplement', payload) gửi lên
// đúng khuôn prepareExtraApprovalSelectionForCreate() ở server đọc (lib/createValidation.js).
function itPriceSuppReadSelectedExtraApproval() {
  const levelEl = document.getElementById('itPriceSuppExtraApprovalLevel');
  if (!levelEl) return { approvalLevel: null, selectedLayerKeys: [], selectedLayerMembers: {} };
  const checked = [...document.querySelectorAll('#itPriceSuppExtraApprovalLayers input.itPriceSuppExtraLayerToggle:checked')];
  const selectedLayerKeys = checked.map(cb => cb.value);
  const selectedLayerMembers = {};
  selectedLayerKeys.forEach(layerKey => {
    const singleSelect = document.querySelector(`.itPriceSuppExtraLayerSingleApprover[data-layer="${layerKey}"]`);
    selectedLayerMembers[layerKey] = singleSelect?.value ? [singleSelect.value] : [];
  });
  return { approvalLevel: levelEl.value, selectedLayerKeys, selectedLayerMembers };
}

// Yêu Cầu Bổ Sung từ người duyệt phòng ban (bước hiện tại, đang PENDING) — dùng chung hành động
// REQUEST_INFO của engine duyệt chung (lib/workflowEngine.js), ghi vào item.infoRequests.
async function requestItPriceInfoApprover(id) {
  const reason = prompt('Nhập nội dung cần bổ sung:');
  if (reason === null) return;
  if (!reason.trim()) return alert('Vui lòng nhập nội dung cần bổ sung.');

  let result;
  try {
    result = await callWorkflowAction('itPriceApprovals', id, 'request-info', { comment: reason.trim() });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;
  logSystemAction('IT_SUPPORT', 'REQUEST_INFO_IT_PRICE', `Yêu cầu bổ sung đề xuất giá [${updated.code}]`, 'SUCCESS', updated.code);
  notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_REQUEST_INFO', updated.code, [updated.creator],
    `[VPDT] Đề xuất duyệt giá ${updated.code} cần bổ sung`,
    `Đề xuất duyệt giá (${updated.code}) của bạn cần bổ sung.`,
    reason.trim());
  showApprovalToast('✅ Đã gửi yêu cầu bổ sung tới người đề xuất.');
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
}

// "Từ chối khẩn cấp" — chỉ đúng người đã duyệt bước cuối cùng (isFinalStepApproverOfItPriceClient()) mới
// thấy nút này (xem renderItPriceModalControls()), gửi yêu cầu cho người có quyền
// itPriceEmergencyRejectApprove xét duyệt, xem requestItPriceEmergencyReject() ở lib/recordActions.js.
async function requestItPriceEmergencyRejectAction(id) {
  const reason = prompt('Nhập lý do từ chối khẩn cấp (sẽ hiển thị cho người xét duyệt và trong lịch sử hồ sơ nếu được đồng ý):');
  if (reason === null) return;
  if (!reason.trim()) return alert('Vui lòng nhập lý do từ chối khẩn cấp.');

  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'request-emergency-reject', { reason: reason.trim() });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;
  logSystemAction('IT_SUPPORT', 'REQUEST_IT_PRICE_EMERGENCY_REJECT', `Gửi yêu cầu Từ chối khẩn cấp đề xuất giá [${updated.code}]`, 'SUCCESS', updated.code);
  const approverUsernames = getItPriceEmergencyRejectApproverUsernames(updated.priceType);
  if (approverUsernames.length) {
    notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_IT_PRICE_EMERGENCY_REJECT_REQUEST', updated.code, approverUsernames,
      `[VPDT] Yêu cầu Từ chối khẩn cấp cho ${updated.code} cần xét duyệt`,
      `${currentUser.name} đã gửi yêu cầu Từ chối khẩn cấp cho đề xuất duyệt giá "${updated.productName}" (${updated.code}).`,
      reason.trim());
  }
  showApprovalToast('✅ Đã gửi yêu cầu Từ chối khẩn cấp — chờ người có quyền xét duyệt.');
  refreshApprovalSurfaces();
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
}

async function approveItPriceEmergencyRejectAction(id) {
  if (!(await approvalAuthReady())) return;
  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'approve-emergency-reject', {});
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;
  logSystemAction('IT_SUPPORT', 'APPROVE_IT_PRICE_EMERGENCY_REJECT', `Duyệt Từ chối khẩn cấp đề xuất giá [${updated.code}] — hồ sơ chuyển Từ chối`, 'SUCCESS', updated.code);
  notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_IT_PRICE_EMERGENCY_REJECT_APPROVED', updated.code, [updated.creator],
    `[VPDT] Đề xuất duyệt giá ${updated.code} đã bị từ chối khẩn cấp`,
    `${currentUser.name} đã duyệt yêu cầu Từ chối khẩn cấp — đề xuất duyệt giá "${updated.productName}" (${updated.code}) của bạn đã chuyển sang Từ chối.`);
  showApprovalToast('✅ Đã duyệt — hồ sơ chuyển sang Từ chối.');
  refreshApprovalSurfaces();
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
}

async function denyItPriceEmergencyRejectAction(id) {
  const comment = prompt('Nhập lý do từ chối yêu cầu Từ chối khẩn cấp này:');
  if (comment === null) return;
  if (!comment.trim()) return alert('Vui lòng nhập lý do.');

  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'deny-emergency-reject', { comment: comment.trim() });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;
  logSystemAction('IT_SUPPORT', 'DENY_IT_PRICE_EMERGENCY_REJECT', `Từ chối yêu cầu Từ chối khẩn cấp đề xuất giá [${updated.code}]`, 'SUCCESS', updated.code);
  if (updated.emergencyRejectRequestedBy) {
    notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_IT_PRICE_EMERGENCY_REJECT_DENIED', updated.code, [updated.emergencyRejectRequestedBy],
      `[VPDT] Yêu cầu Từ chối khẩn cấp cho ${updated.code} bị từ chối`,
      `${currentUser.name} đã từ chối yêu cầu Từ chối khẩn cấp của bạn cho đề xuất "${updated.productName}" (${updated.code}).`,
      comment.trim());
  }
  showApprovalToast('❌ Đã từ chối yêu cầu Từ chối khẩn cấp.');
  refreshApprovalSurfaces();
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
}

// Yêu Cầu Bổ Sung từ đội Hỗ Trợ IT (sau khi đã APPROVED, trước khi áp giá) — route riêng (không đi qua
// engine duyệt chung vì hồ sơ không còn PENDING), xem requestPriceInfoFromIt() ở lib/recordActions.js.
async function requestItPriceInfoIt(id) {
  const reason = prompt('Nhập nội dung cần bổ sung:');
  if (reason === null) return;
  if (!reason.trim()) return alert('Vui lòng nhập nội dung cần bổ sung.');

  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'request-info', { reason: reason.trim() });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;
  logSystemAction('IT_SUPPORT', 'REQUEST_INFO_IT_PRICE', `Yêu cầu bổ sung đề xuất giá [${updated.code}]`, 'SUCCESS', updated.code);
  notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_REQUEST_INFO', updated.code, [updated.creator],
    `[VPDT] Đề xuất duyệt giá ${updated.code} cần bổ sung`,
    `Đề xuất duyệt giá (${updated.code}) của bạn cần bổ sung.`,
    reason.trim());
  showApprovalToast('✅ Đã gửi yêu cầu bổ sung tới người đề xuất.');
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
}

let itPriceSupplementPendingFile = null;

// Tệp bảng giá mới — TUỲ CHỌN từ 11/2026 (xem renderItPriceSupplementEditForm()): không chọn thì giữ
// nguyên tệp hiện có, submitItPriceSupplementAction() chỉ gửi kèm payload.file khi có. Dùng ĐÚNG Mẫu
// Giá đang chọn trên form (itPriceSuppMasterListSelect) để tệp bổ sung được dò cột/gắn columnLabels
// nhất quán — đọc TRỰC TIẾP lúc đổi file (không nhận qua tham số tĩnh như bản cũ) vì giờ người dùng có
// thể đổi lại Mẫu Giá ngay trên form này trước khi chọn tệp.
async function onItPriceSupplementFileChange(event) {
  const file = event.target.files[0];
  itPriceSupplementPendingFile = null;
  const statusEl = document.getElementById('itPriceSupplementFileStatus');
  if (!file) { if (statusEl) statusEl.innerText = ''; return; }

  if (statusEl) statusEl.innerText = '⏳ Đang đọc file...';
  const masterListId = document.getElementById('itPriceSuppMasterListSelect')?.value || null;
  const formData = new FormData();
  formData.append('file', file);
  if (masterListId) formData.append('masterListId', masterListId);
  try {
    const res = await fetch('/api/it-price/parse-file', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    itPriceSupplementPendingFile = data;
    if (statusEl) statusEl.innerText = `✅ Đọc thành công ${data.items.length} dòng giá từ file "${data.fileName}".`;
  } catch (err) {
    if (statusEl) statusEl.innerText = `⛔ ${err.message}`;
    event.target.value = '';
  }
}

// Phản hồi Yêu Cầu Bổ Sung — SỬA LẠI TOÀN BỘ thông tin đề xuất (11/2026), không chỉ tệp bảng giá. Thu
// thập ĐÚNG khuôn payload như lúc TẠO (submitItPriceApproval()/submitMhItPriceApproval()) — xem
// validateItPriceCoreFields() ở lib/createValidation.js, DÙNG CHUNG đúng 1 bộ luật validate với nhánh
// tạo. Tệp bảng giá mới (payload.file) TUỲ CHỌN — không chọn thì server tự giữ nguyên tệp cũ, chỉ cập
// nhật các field khác.
async function submitItPriceSupplementAction(id) {
  const p = DB.itPriceApprovals.find(x => x.id === id);
  if (!p) return;
  const isWholesale = p.priceType === 'WHOLESALE';

  let priceTier = null, wholesaleApplyUnit = null, priceZone = null;
  let storeScope = { mode: 'ALL', stores: [] }, nganhHang = [];
  let effectiveDate = p.effectiveDate || '', expiryMode = 'PERMANENT', expiryDate = null;

  if (isWholesale) {
    priceTier = document.getElementById('itPriceSuppTier').value;
    if (!priceTier) return alert('⛔ Vui lòng chọn Mức Margin/Chiết Khấu áp dụng.');
    wholesaleApplyUnit = document.getElementById('itPriceSuppWholesaleApplyUnit').value.trim();
    if (!wholesaleApplyUnit) return alert('⛔ Vui lòng nhập Đơn Vị Áp Dụng Giá Bán Buôn.');
    const stores = getMultiSelectValues('itPriceSuppStoreScopeMultiSelect');
    if (!stores.length) return alert('⛔ Vui lòng chọn ít nhất 1 siêu thị/cửa hàng đề xuất.');
    storeScope = { mode: 'OTHER', stores };
    nganhHang = getMultiSelectValues('itPriceSuppNganhHangMultiSelect');
    if (!nganhHang.length) return alert('⛔ Vui lòng chọn ít nhất 1 ngành hàng áp dụng.');
    effectiveDate = document.getElementById('itPriceSuppEffectiveDate').value;
    if (!effectiveDate) return alert('⛔ Vui lòng chọn Ngày Áp Dụng.');
    expiryMode = document.getElementById('itPriceSuppExpiryMode').value === 'OTHER' ? 'OTHER' : 'PERMANENT';
    expiryDate = expiryMode === 'OTHER' ? document.getElementById('itPriceSuppExpiryDate').value : null;
    if (expiryMode === 'OTHER') {
      if (!expiryDate) return alert('⛔ Vui lòng chọn Ngày Hết Hiệu Lực (hoặc chọn lại "Vĩnh viễn").');
      if (expiryDate < effectiveDate) return alert('⛔ Ngày Hết Hiệu Lực phải từ Ngày Áp Dụng trở đi.');
    }
  } else {
    priceZone = document.getElementById('itPriceSuppRetailZone')?.value || null;
    effectiveDate = effectiveDate || new Date().toLocaleDateString('en-CA');
  }

  const masterLists = (DB.itPriceMasterLists || []).filter(m => !m.priceType || m.priceType === p.priceType);
  const masterListId = document.getElementById('itPriceSuppMasterListSelect')?.value || null;
  if (masterLists.length && !masterListId) return alert('⛔ Vui lòng chọn Mẫu Giá Phê Duyệt.');

  const extraFilesInput = document.getElementById('itPriceSuppExtraFiles');
  let extraFiles = (p.extraFiles || []).slice();
  if (extraFilesInput && extraFilesInput.files && extraFilesInput.files.length > 0) {
    try {
      extraFiles = await Promise.all(Array.from(extraFilesInput.files).map(f => uploadFileToServer(f, 'itPrice')));
    } catch (err) {
      return alert(`⛔ Tải tài liệu bổ sung thất bại: ${err.message}`);
    }
  }

  let customData;
  try {
    const modKey = isWholesale ? 'IT_PRICE_WHOLESALE' : 'IT_PRICE_RETAIL';
    const collected = await collectDynamicFieldsData(modKey, 'itPriceSuppDynamicFields');
    // collectDynamicFieldsData() không tự gắn key cho trường Tải Tệp/Tải Nhiều Tệp không được chọn lại
    // (input[type=file] không gán lại được bằng JS) — gộp với customData cũ để giữ nguyên giá trị đó,
    // mirror đúng cách prefillDynamicFieldsData() đã bỏ qua 2 loại trường này lúc điền sẵn.
    customData = { ...(p.customData || {}), ...collected };
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  const payload = {
    priceTier, wholesaleApplyUnit, priceZone,
    masterListId: masterListId ? Number(masterListId) : null,
    extraFiles,
    reason: document.getElementById('itPriceSuppReason').value.trim(),
    storeScope, nganhHang, effectiveDate, expiryMode, expiryDate,
    customData
  };
  if (itPriceSupplementPendingFile) {
    payload.file = {
      fileUrl: itPriceSupplementPendingFile.fileUrl, fileName: itPriceSupplementPendingFile.fileName,
      items: itPriceSupplementPendingFile.items, columnLabels: itPriceSupplementPendingFile.columnLabels
    };
  }
  // "Nhóm Phê Duyệt Cuối" — CHÍNH LÀ "thông tin chọn người phê duyệt" người dùng yêu cầu cho sửa lại.
  const extraApproval = itPriceSuppReadSelectedExtraApproval();
  if (extraApproval.approvalLevel !== null) {
    payload.approvalLevel = extraApproval.approvalLevel;
    payload.selectedExtraApprovalLayerKeys = extraApproval.selectedLayerKeys;
    payload.selectedExtraApprovalLayerMembers = extraApproval.selectedLayerMembers;
  }

  let result;
  try {
    result = await callRecordAction('itPriceApprovals', id, 'submit-supplement', payload);
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itPriceApprovals.findIndex(x => x.id === id);
  if (idx !== -1) DB.itPriceApprovals[idx] = updated;
  itPriceSupplementPendingFile = null;
  logSystemAction('IT_SUPPORT', 'SUBMIT_IT_PRICE_SUPPLEMENT', `Sửa lại thông tin đề xuất giá theo yêu cầu bổ sung [${updated.code}]`, 'SUCCESS', updated.code);
  showApprovalToast('✅ Đã gửi bổ sung — thông tin đề xuất đã được cập nhật.');
  renderItPriceApprovals();
  if (currentItPriceModalId === id) closeItPriceModal();
}

// ----- 🎫 Hỗ Trợ Yêu Cầu -----
// Nhãn GỐC (defaults.js) — chỉ dùng làm fallback trong getItTicketCategoryLabel() khi key không (còn)
// có trong DB.itTicketCategories; hiển thị thật LUÔN đọc qua getItTicketCategoryLabel() để phản ánh
// đúng nhãn admin đã sửa ở màn Biểu Mẫu (CORE_FIELD_MANIFEST.IT_TICKET).
const IT_TICKET_CATEGORY_LABELS_DEFAULT = {
  HARDWARE: '🖥️ Phần cứng', SOFTWARE: '💿 Phần mềm', NETWORK: '🌐 Mạng / Internet',
  ACCOUNT: '🔑 Tài khoản / Đăng nhập', OTHER: '❓ Khác'
};
const IT_TICKET_STATUS_BADGES = {
  TODO: '<span class="badge-neutral">🕒 Chưa xử lý</span>',
  DOING: '<span class="badge-info">🔧 Đang xử lý</span>',
  DONE: '<span class="badge-success">✅ Hoàn thành</span>',
  CANCELLED: '<span class="badge-danger">❌ Đã hủy</span>'
};

async function submitItTicket(e) {
  e.preventDefault();
  const code = document.getElementById('itTicketCode').value.trim();
  if (DB.itSupportTickets.some(t => t.code === code)) {
    return alert('Mã yêu cầu đã tồn tại!');
  }
  let customData;
  try {
    customData = await collectDynamicFieldsData('IT_TICKET');
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }
  const payload = {
    code,
    title: document.getElementById('itTicketTitle').value.trim(),
    category: document.getElementById('itTicketCategory').value,
    description: document.getElementById('itTicketDescription').value.trim(),
    createdAt: new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
    customData
  };

  let newItem;
  try {
    const result = await callCreateAction('itSupportTickets', payload);
    newItem = result.item;
  } catch (err) {
    return alert(`⛔ ${err.message}`);
  }

  DB.itSupportTickets.unshift(newItem);
  logSystemAction('IT_SUPPORT', 'CREATE_IT_TICKET', `Tạo yêu cầu hỗ trợ IT [${code} - ${newItem.title}]`, 'SUCCESS', code);
  // Báo đội Hỗ Trợ IT qua email khi có ticket mới (phản hồi người dùng, 11/2026 — trước đây tạo ticket
  // KHÔNG gửi email cho ai, IT chỉ phát hiện bằng cách tự mở tab lên xem). Người nhận = mọi tài khoản
  // đang có quyền xử lý ticket (canManageItSupport(): itManage/admin), mirror ĐÚNG danh sách role dùng
  // cho jobs/itServiceRenewalReminder.js — không cần màn cấu hình riêng, admin tự cấp/thu quyền itManage
  // là đủ để thêm/bớt người nhận.
  const itSupportRecipients = DB.users
    .filter(u => u && u.active !== false && (u.perms?.admin || u.perms?.itManage))
    .map(u => u.username);
  notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_TICKET_CREATED', newItem.code, itSupportRecipients,
    `[VPDT] Yêu cầu hỗ trợ IT mới ${newItem.code}`,
    `${newItem.creatorName || newItem.creator} vừa gửi yêu cầu hỗ trợ IT mới "${newItem.title}" (${newItem.code}).\nDanh mục: ${getItTicketCategoryLabel(newItem.category)}`);
  alert('✅ Đã gửi yêu cầu hỗ trợ IT thành công!');
  resetItTicketForm();
  closeItTicketForm(); // về Danh Sách để thấy hồ sơ vừa lưu
  renderItTickets();
}

// resetItTicketForm() — nút "↺ Làm Mới" (khớp mẫu resetXxxForm dùng chung) VÀ tái dùng lại cho đúng
// phần dọn form sau khi gửi thành công ở trên (KHÔNG duplicate) — form.reset() gốc không tự sinh lại mã
// yêu cầu mới nên cần dọn thêm đúng 1 dòng.
function resetItTicketForm() {
  const formEl = document.getElementById('itTicketCreateForm');
  if (!formEl) return;
  formEl.reset();
  document.getElementById('itTicketCode').value = generateItTicketCode();
}

// Thu gọn form "Gửi Yêu Cầu Hỗ Trợ IT" (10/2026) — cùng khuôn openOperationOrderForm() (module-vanhanh.js).
function openItTicketForm() {
  resetItTicketForm();
  document.getElementById('itTicketCreateForm')?.classList.remove('hidden');
}
function closeItTicketForm() {
  document.getElementById('itTicketCreateForm')?.classList.add('hidden');
}

function onItTicketFilterChange() {
  resetListPage('itTicket');
  renderItTickets();
}
function resetItTicketFilters() {
  document.getElementById('filterStatusItTicket').value = '';
  document.getElementById('filterCategoryItTicket').value = '';
  document.getElementById('filterKeywordItTicket').value = '';
  resetListPage('itTicket');
  renderItTickets();
}

// Phạm vi Xem: hẹp hơn Phê Duyệt Giá vì ticket có thể chứa thông tin tài khoản/sự cố cá nhân — chỉ
// đội Hỗ Trợ IT (itManage/admin) và chính người tạo được xem, không mở rộng cho toàn phòng ban.
function canViewItTicket(user, t) {
  // Người được leo thang tới (t.approvalApprover) PHẢI thấy được ticket trong danh sách để mở ra phê
  // duyệt/từ chối — trước đây thiếu nhánh này nên chỉ admin/itManage/người tạo thấy được, người được
  // chỉ định phê duyệt (thường không có itManage) không có cách nào tìm lại đúng ticket đã escalate tới
  // mình qua renderItTickets(), dù modal chi tiết (đã có isDesignatedApprover riêng) cho họ thao tác
  // được NẾU mở đúng ticket bằng cách nào đó khác.
  return !!(user.perms?.admin || user.perms?.itManage || t.creator === user.username || t.approvalApprover === user.username);
}

function renderItTickets() {
  const tbody = document.getElementById('itTicketTableBody');
  if (!tbody) return;

  const statusFilter = document.getElementById('filterStatusItTicket')?.value || '';
  const categoryFilter = document.getElementById('filterCategoryItTicket')?.value || '';
  const keywordInputEl = document.getElementById('filterKeywordItTicket');
  const keyword = (keywordInputEl?.value || '').trim();

  const visible = DB.itSupportTickets.filter(t => {
    if (!canViewItTicket(currentUser, t)) return false;
    if (statusFilter && t.status !== statusFilter) return false;
    if (categoryFilter && t.category !== categoryFilter) return false;
    if (!matchesAnyKeyword([t.code, t.title, t.creatorName, t.creator, t.dept, t.description, t.category, ...customDataSearchValues(t.customData)], keywordInputEl?._multiKeywords, keyword)) return false;
    return true;
  });

  document.getElementById('paginationContainer_itTicket').innerHTML = buildPaginationBoxHTML('itTicket', 'renderItTickets');
  // LỖI ĐÃ VÁ (11/2026, theo ảnh chụp thật người dùng gửi — ticket tự sinh từ Onboarding/Offboarding tạo
  // TRƯỚC bản vá createItTicketForHrTask() [lib/recordActions.js] vẫn thiếu createdAt trên dữ liệu production
  // ĐANG CÓ — sortByCreatedAtDesc() coi thiếu createdAt là "cũ nhất" (0) nên các ticket này luôn rơi
  // xuống cuối dù vừa tạo, BẤT KỂ server đã sửa cho ticket MỚI). Bản vá hàm tạo chỉ áp dụng cho ticket
  // tạo SAU NÀY — ticket CŨ đã thiếu field này vĩnh viễn trong Payload lưu sẵn. Vá NGAY TẠI ĐÂY (không
  // cần sửa dữ liệu CSDL): ticket thiếu createdAt thì tạm dùng id (luôn là Date.now() lúc tạo — CÙNG quy
  // ước field 2 đã dùng để hiển thị cột "Thời Gian Tạo" ngay bên dưới khi thiếu createdAt, xem
  // `t.id ? new Date(t.id).toLocaleString(...)`) làm mốc sắp xếp, KHÔNG đụng gì tới dữ liệu gốc (chỉ bản
  // sao tạm để sort, không ghi lại DB.itSupportTickets).
  const sortableTickets = visible.map(t => t.createdAt ? t : {
    ...t,
    createdAt: t.id ? new Date(t.id).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : null
  });
  const page = paginateList('itTicket', sortByCreatedAtDesc(sortableTickets), 'renderItTickets', 'yêu cầu');

  if (page.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center p-6 text-gray-500 italic">Không tìm thấy yêu cầu phù hợp.</td></tr>`;
    return;
  }

  tbody.innerHTML = page.map(t => `
    <tr class="hover:bg-gray-50 border-b">
      <td class="border p-2 font-mono font-bold text-emerald-800">${escapeHtml(t.code)}</td>
      <td class="border p-2">${escapeHtml(t.dept)}<br><span class="text-xs text-gray-500">${escapeHtml(t.creatorName)}</span></td>
      <td class="border p-2">${escapeHtml(t.title)}</td>
      <td class="border p-2 text-xs">${escapeHtml(getItTicketCategoryLabel(t.category))}</td>
      <td class="border p-2 space-y-1">
        <div>${IT_TICKET_STATUS_BADGES[t.status] || escapeHtml(t.status)}</div>
        ${t.approvalStatus ? `<div>${IT_TICKET_APPROVAL_BADGES[t.approvalStatus] ? IT_TICKET_APPROVAL_BADGES[t.approvalStatus](t) : escapeHtml(t.approvalStatus)}</div>` : ''}
      </td>
      <td class="border p-2 text-xs">${t.assigneeName ? escapeHtml(t.assigneeName) : '<span class="text-gray-400 italic">Chưa nhận</span>'}</td>
      <td class="border p-2 text-center whitespace-nowrap text-gray-500">${t.createdAt ? escapeHtml(t.createdAt) : (t.id ? escapeHtml(new Date(t.id).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })) : '')}</td>
      <td class="border p-2 text-center space-x-1">
        ${(() => {
          const primaryBtnHTML = `<button data-op="runItTicketAction" data-arg0="${t.id}" data-arg1="view" class="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs hover:opacity-90 font-bold">👁️ Xem / Xử lý</button>`;
          const secondaryOptions = [];
          // "Gửi Phê Duyệt" ngay ở nút thao tác (yêu cầu người dùng) — mirror ĐÚNG điều kiện hiện nút
          // "📨 Gửi/Gửi Lại Yêu Cầu Phê Duyệt" bên trong modal (renderItTicketModal()): chỉ đội IT
          // (canManageItSupportClient), ticket CHƯA kết thúc (TODO hoặc DOING — lần sửa lỗi 2: TRƯỚC ĐÂY
          // chỉ cho DOING, tức phải nhận việc rồi mới gửi được, sai với nghiệp vụ "xin phê duyệt TRƯỚC khi
          // bắt đầu xử lý" — xem escalateItTicket() ở lib/recordActions.js), và KHÔNG đang có 1 yêu cầu
          // phê duyệt nào chờ xử lý (approvalStatus PENDING — REJECTED vẫn cho gửi LẠI). Bấm vào mở thẳng
          // modal + hiện luôn form gửi phê duyệt (openItTicketEscalateForm()), không phải tự tìm nút bên trong.
          if (canManageItSupportClient(currentUser) && (t.status === 'TODO' || t.status === 'DOING') && t.approvalStatus !== 'PENDING') {
            secondaryOptions.push({ value: 'escalate', label: t.approvalStatus === 'REJECTED' ? '📨 Gửi Lại Phê Duyệt' : '📨 Gửi Phê Duyệt' });
          }
          if (currentUser.perms?.admin) secondaryOptions.push({ value: 'delete', label: '🗑️ Xóa' });
          return buildActionCell(t.id, primaryBtnHTML, secondaryOptions, 'runItTicketAction');
        })()}
      </td>
    </tr>
  `).join('');
  moduleRefreshLastUpdatedLabel('itTicketLastUpdated', 'itSupport');
}
// Nút "🔄 Làm Mới" riêng cho màn "Hỗ Trợ Yêu Cầu" (11/2026, theo yêu cầu người dùng — "thêm nút làm mới
// giống các tab khác để không phải F5 load cả trang") — dùng chung refreshModuleScreen()/
// moduleRefreshLastUpdatedLabel() (core.js, ĐÃ TEST) với lazyGroup 'itSupport' (xem
// assignLazyGroupField('itSupportTickets', data) ở core.js — itSupportTickets thuộc nhóm lazy này,
// KHÔNG nằm trong payload chính của initDatabase() nên PHẢI truyền lazyGroup mới tải lại được dữ liệu
// mới nhất, không chỉ vẽ lại DB cũ trong bộ nhớ). CHỈ vẽ lại đúng màn này, không ảnh hưởng tab khác.
async function refreshItTickets() {
  await refreshModuleScreen(document.getElementById('itTicketRefreshBtn'), renderItTickets, { lazyGroup: 'itSupport' });
  moduleRefreshLastUpdatedLabel('itTicketLastUpdated', 'itSupport');
}

function runItTicketAction(id, action) {
  switch (action) {
    case 'view': openItTicketModal(id); break;
    case 'delete': deleteItTicketAction(id); break;
    // "Gửi Phê Duyệt" từ nút thao tác — mở thẳng modal + hiện luôn form gửi phê duyệt, giữ ĐÚNG 1 nguồn
    // duy nhất cho form này (renderItTicketModal()), không dựng lại 1 bản UI riêng ở đây.
    case 'escalate': openItTicketModal(id); openItTicketEscalateForm(); break;
  }
}

function deleteItTicketAction(id) {
  const t = DB.itSupportTickets.find(x => x.id === id);
  if (!t) return;
  deleteRecordAdminOnly('itSupportTickets', id, `yêu cầu hỗ trợ ${t.code}`, () => {
    DB.itSupportTickets = DB.itSupportTickets.filter(x => x.id !== id);
    logSystemAction('IT_SUPPORT', 'DELETE_IT_TICKET', `Xóa yêu cầu hỗ trợ IT [${t.code}]`, 'SUCCESS', t.code);
    renderItTickets();
  });
}

let currentItTicketModalId = null;
let showItTicketEscalateForm = false;
// 2 hàm bọc cho onclick="showItTicketEscalateForm = true/false; renderItTicketModal();" cũ (gán biến +
// gọi hàm, không map được vào 1 lệnh gọi hàm đơn cho data-op) — xem CSP data-op ở bindCspDelegation().
function openItTicketEscalateForm() { showItTicketEscalateForm = true; renderItTicketModal(); }
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Trung bình): mở form "Gửi Yêu Cầu Phê Duyệt" ghi đè
// (poison) div#systemUsersDatalist DÙNG CHUNG cho ~20 ô tìm-kiếm-gõ-chọn khác trên toàn hệ thống (Đăng
// Ký Xe/Giao Việc/Đào Tạo/Cơ Cấu Tổ Chức/Hồ Sơ Nhân Sự...) bằng danh sách ĐÃ LỌC (loại currentUser) mà
// không hoàn trả lại danh sách đầy đủ khi đóng form — nhiều module khác đã phải tự thêm lệnh gọi phòng
// vệ populateSystemUsersDatalist() trước khi dùng ô của chính mình chính vì từng bị lỗi tương tự (xem
// chú thích tại populateSystemUsersDatalist(), core.js) — module này lại không hoàn trả. Gọi lại đúng
// hàm đó khi đóng form để trả dropdown dùng chung về đúng trạng thái đầy đủ.
function closeItTicketEscalateForm() { showItTicketEscalateForm = false; renderItTicketModal(); populateSystemUsersDatalist(); }

// Nhãn trạng thái leo thang phê duyệt (xem escalateItTicket() ở lib/recordActions.js) — tách biệt hoàn
// toàn khỏi IT_TICKET_STATUS_BADGES (t.status: TODO/DOING/DONE/CANCELLED).
const IT_TICKET_APPROVAL_BADGES = {
  PENDING: (t) => `<span class="badge-info">⏳ Chờ ${escapeHtml(t.approvalApproverName)} duyệt</span>`,
  APPROVED: (t) => `<span class="badge-success">✅ ${escapeHtml(t.approvalApproverName)} đã duyệt</span>`,
  REJECTED: (t) => `<span class="badge-danger">❌ ${escapeHtml(t.approvalApproverName)} đã từ chối</span>`
};

function openItTicketModal(id) {
  currentItTicketModalId = id;
  showItTicketEscalateForm = false;
  renderItTicketModal();
  document.getElementById('itTicketModal').classList.remove('hidden');
}

function renderItTicketModal() {
  const t = DB.itSupportTickets.find(x => x.id === currentItTicketModalId);
  if (!t) return closeItTicketModal();

  document.getElementById('itTicketModalTitle').innerText = `🎫 ${t.code}: ${t.title}`;
  document.getElementById('itTicketModalSub').innerText = `${t.dept} | ${t.creatorName} | ${getItTicketCategoryLabel(t.category)}`;

  document.getElementById('itTicketModalDetails').innerHTML = `
    <div><b>Trạng thái:</b> ${IT_TICKET_STATUS_BADGES[t.status] || escapeHtml(t.status)}</div>
    <div><b>Người xử lý:</b> ${t.assigneeName ? escapeHtml(t.assigneeName) : 'Chưa có người nhận'}</div>
    ${t.approvalStatus ? `<div><b>Phê duyệt:</b> ${IT_TICKET_APPROVAL_BADGES[t.approvalStatus](t)}</div>` : ''}
    <div><b>Mô tả:</b><p class="bg-white p-2 rounded border mt-1">${escapeHtml(t.description)}</p></div>
    ${t.resolutionNote ? `<div><b>Ghi chú xử lý:</b><p class="bg-white p-2 rounded border mt-1">${escapeHtml(t.resolutionNote)}</p></div>` : ''}
  `;

  const canManage = canManageItSupportClient(currentUser);
  const isCreator = t.creator === currentUser.username;
  const isDesignatedApprover = t.approvalApprover === currentUser.username;
  const awaitingApproval = t.approvalStatus === 'PENDING';
  const blockedByRejection = t.approvalStatus === 'REJECTED';
  let controlsHTML = '';

  // Người có trách nhiệm được IT hỏi ý kiến — thấy thẻ Duyệt/Từ chối ngay khi mở, bất kể có phải đội
  // IT hay không (đúng yêu cầu: IT chủ động xin phép người có trách nhiệm trước khi tiếp tục xử lý).
  if (isDesignatedApprover && awaitingApproval) {
    controlsHTML += `
      <div class="bg-sky-50 p-3 rounded border border-sky-200 space-y-2 mb-2">
        <h4 class="font-bold text-sky-900">📨 Yêu Cầu Phê Duyệt Từ Đội Hỗ Trợ IT</h4>
        <p class="text-gray-600">${escapeHtml(t.approvalReason)}</p>
        <div class="flex gap-2">
          <button type="button" data-op="approveItTicketEscalationAction" class="bg-emerald-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-emerald-700">✅ Duyệt</button>
          <button type="button" data-op="denyItTicketEscalationAction" class="bg-red-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-700">❌ Từ chối</button>
          ${infoAskBtn('itSupportTickets', t)}
        </div>${infoRequestHTML('itSupportTickets', t)}
      </div>`;
  }

  // "🎯 Nhận Xử Lý" — CHẶN khi đang chờ/bị từ chối phê duyệt (lần sửa lỗi 2: giờ có thể xin phê duyệt
  // NGAY từ lúc TODO, xem khối "📨 Gửi Yêu Cầu Phê Duyệt" bên dưới — mirror ĐÚNG chặn server ở
  // claimItTicket(), đây chỉ là UI phản ánh đúng trạng thái).
  if (canManage && t.status === 'TODO' && !awaitingApproval && !blockedByRejection) {
    controlsHTML += `<button type="button" data-op="claimItTicketAction" class="bg-sky-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-sky-700 mr-2">🎯 Nhận Xử Lý</button>`;
  }

  // "📨 Gửi Yêu Cầu Phê Duyệt" — lần sửa lỗi 2 (phản hồi người dùng): TRƯỚC ĐÂY chỉ hiện khi ticket đã
  // DOING (tức phải "🎯 Nhận Xử Lý" trước), khiến IT không có cách nào xin phê duyệt TRƯỚC khi bắt đầu xử
  // lý — sai với đúng nghiệp vụ (xin ý kiến quản lý TRƯỚC KHI làm tiếp, không phải sau khi đã nhận việc).
  // Nới sang cả TODO (chưa nhận việc) lẫn DOING (đã nhận, giữ nguyên hành vi cũ) — mirror ĐÚNG điều kiện
  // server ở escalateItTicket() (lib/recordActions.js).
  if (canManage && (t.status === 'TODO' || t.status === 'DOING')) {
    if (awaitingApproval) {
      controlsHTML += `<div class="bg-amber-50 text-amber-800 text-xs p-2 rounded border border-amber-200 mb-2">⏳ Đang chờ <b>${escapeHtml(t.approvalApproverName)}</b> phê duyệt trước khi ${t.status === 'TODO' ? 'nhận việc/' : ''}tiếp tục xử lý.<br>Lý do đã gửi: "${escapeHtml(t.approvalReason)}"${isDesignatedApprover ? '' : infoRequestHTML('itSupportTickets', t)}<div class="flex gap-2 mt-2">${infoAnswerBtn('itSupportTickets', t)}${isDesignatedApprover ? '' : '<button type="button" data-op="changeItTicketApproverAction" class="bg-violet-600 text-white px-2 py-1 rounded text-xs font-bold hover:bg-violet-700">🔁 Đổi Người Duyệt</button>'}</div></div>`;
    } else {
      if (blockedByRejection) {
        controlsHTML += `<div class="bg-red-50 text-red-700 text-xs p-2 rounded border border-red-200 mb-2">❌ <b>${escapeHtml(t.approvalApproverName)}</b> đã từ chối yêu cầu phê duyệt${t.approvalComment ? `: "${escapeHtml(t.approvalComment)}"` : '.'}<br>Gửi lại yêu cầu tới người khác hoặc hủy yêu cầu hỗ trợ này.</div>`;
      }
      if (!showItTicketEscalateForm) {
        controlsHTML += `<button type="button" data-op="openItTicketEscalateForm" class="bg-gray-200 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-300 mb-2">📨 ${blockedByRejection ? 'Gửi Lại' : 'Gửi'} Yêu Cầu Phê Duyệt</button>`;
      } else {
        // Đổi từ <select> liệt kê toàn bộ user sang ô tìm-kiếm-gõ-chọn dùng chung (quy ước "sdd*", xem
        // CLAUDE.md) — VẪN chọn đúng 1 người (bàn giao dữ liệu server không đổi: itTicketApproverUsername
        // đọc ra 1 username duy nhất, y hệt .value của <select> cũ), chỉ đổi giao diện. Tái dùng chính
        // div#systemUsersDatalist dùng chung toàn hệ thống — nạp lại đúng lúc mở form này (loại trừ chính
        // currentUser, không thể tự gửi duyệt cho mình) qua sddSetOptions() ngay dưới đây.
        sddSetOptions('systemUsersDatalist', DB.users.filter(u => u.active !== false && u.username !== currentUser.username)
          .map(u => `${u.name} — ${u.dept || 'Chưa rõ phòng'} (${u.username})`));
        controlsHTML += `
          <div class="bg-sky-50 p-3 rounded border border-sky-200 space-y-2 mb-2">
            <h4 class="font-bold text-sky-900">📨 Gửi Yêu Cầu Phê Duyệt</h4>
            <div class="relative">
              <input type="text" id="itTicketApproverInput" data-sdd-list="systemUsersDatalist" autocomplete="off" data-op-input="resolveItTicketApproverInput" data-arg-value="0" placeholder="Gõ tên hoặc tài khoản để tìm người duyệt..." class="w-full border p-1.5 rounded bg-white text-xs">
              <input type="hidden" id="itTicketApproverUsername">
            </div>
            <textarea id="itTicketApprovalReason" placeholder="Vì sao yêu cầu này cần phê duyệt trước khi xử lý?" class="w-full border p-1.5 rounded h-16 text-xs"></textarea>
            <div class="flex gap-2">
              <button type="button" data-op="escalateItTicketAction" class="bg-sky-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-sky-700">Gửi phê duyệt</button>
              <button type="button" data-op="closeItTicketEscalateForm" class="bg-gray-300 text-gray-700 px-3 py-1.5 rounded text-xs font-bold hover:bg-gray-400">Huỷ</button>
            </div>
          </div>`;
      }
    }
  }

  // "🔧 Cập Nhật Xử Lý" — CHỈ khi đã nhận việc (DOING) + không đang chờ/bị từ chối phê duyệt, GIỮ NGUYÊN
  // hành vi cũ (tách khỏi khối phê duyệt ở trên vì khối đó giờ dùng chung cho cả TODO).
  if (canManage && t.status === 'DOING' && !awaitingApproval && !blockedByRejection) {
    controlsHTML += `
      <div class="bg-sky-50 p-3 rounded border border-sky-200 space-y-2 mb-2">
        <h4 class="font-bold text-sky-900">🔧 Cập Nhật Xử Lý</h4>
        <select id="itTicketUpdateStatus" class="w-full border p-1.5 rounded bg-white text-xs">
          <option value="DONE">✅ Hoàn thành</option>
          <option value="CANCELLED">❌ Hủy yêu cầu</option>
        </select>
        <textarea id="itTicketUpdateNote" placeholder="Ghi chú xử lý (VD: đã thay ổ cứng, đã cấp lại mật khẩu...)" class="w-full border p-1.5 rounded h-16 text-xs">${escapeHtml(t.resolutionNote || '')}</textarea>
        <button type="button" data-op="updateItTicketStatusAction" class="bg-sky-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-sky-700">💾 Cập Nhật</button>
      </div>`;
  }
  if ((canManage || isCreator) && (t.status === 'TODO' || t.status === 'DOING')) {
    controlsHTML += `<button type="button" data-op="cancelItTicketAction" class="bg-red-600 text-white px-3 py-1.5 rounded text-xs font-bold hover:bg-red-700">❌ Hủy Yêu Cầu</button>`;
  }
  document.getElementById('itTicketModalControls').innerHTML = controlsHTML;

  const comments = t.comments || [];
  document.getElementById('itTicketModalComments').innerHTML = comments.length
    ? comments.map(c => `<div class="text-xs bg-white p-2 rounded border"><b>${escapeHtml(c.name)}</b> <span class="text-gray-400">(${escapeHtml(c.time)})</span><br>${escapeHtml(c.content)}</div>`).join('')
    : `<p class="text-xs text-gray-400 italic">Chưa có trao đổi nào.</p>`;
  document.getElementById('itTicketModalCommentBox').classList.toggle('hidden', !(canManage || isCreator || isDesignatedApprover));
}

function closeItTicketModal() {
  document.getElementById('itTicketModal').classList.add('hidden');
  currentItTicketModalId = null;
  // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu mới, mức Trung bình): bấm "✕"/"Đóng" của MODAL (đường thứ 3, khác
  // closeItTicketEscalateForm()/escalateItTicketAction() đã tự hoàn trả) trước đây KHÔNG gọi lại
  // populateSystemUsersDatalist() — nếu đang mở dở form "Chuyển Cấp" (đã lọc/đổi định dạng nhãn dropdown
  // dùng chung systemUsersDatalist), dropdown này còn ở trạng thái lọc dở khi người dùng mở ô tìm-kiếm-
  // gõ-chọn khác dùng chung nó ngay sau đó.
  if (showItTicketEscalateForm) populateSystemUsersDatalist();
  showItTicketEscalateForm = false;
}

async function claimItTicketAction() {
  if (!currentItTicketModalId) return;
  let result;
  try {
    result = await callRecordAction('itSupportTickets', currentItTicketModalId, 'claim', {});
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const idx = DB.itSupportTickets.findIndex(x => x.id === currentItTicketModalId);
  if (idx !== -1) DB.itSupportTickets[idx] = result.item;
  logSystemAction('IT_SUPPORT', 'CLAIM_IT_TICKET', `Nhận xử lý yêu cầu hỗ trợ IT [${result.item.code}]`, 'SUCCESS', result.item.code);
  renderItTickets();
  renderItTicketModal();
}

// Mirror resolveVsoPersonInChargeInput() (module-vanhanh.js) — tách username từ nhãn hiển thị
// "Tên — Phòng ban (username)" khi người dùng bấm chọn 1 gợi ý trong ô tìm-kiếm-gõ-chọn.
function resolveItTicketApproverInput(rawValue) {
  const m = rawValue.match(/^(.*) — .*\(([^()]+)\)$/);
  document.getElementById('itTicketApproverUsername').value = m ? m[2].trim() : '';
}

async function escalateItTicketAction() {
  if (!currentItTicketModalId) return;
  const approverUsername = document.getElementById('itTicketApproverUsername').value;
  if (!approverUsername) return alert('Vui lòng chọn đúng người duyệt từ danh sách gợi ý (gõ tên hoặc tài khoản để tìm)!');
  const reason = document.getElementById('itTicketApprovalReason').value.trim();
  if (!reason) return alert('Vui lòng nhập lý do cần phê duyệt.');

  let result;
  try {
    result = await callRecordAction('itSupportTickets', currentItTicketModalId, 'escalate', { approverUsername, reason });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itSupportTickets.findIndex(x => x.id === currentItTicketModalId);
  if (idx !== -1) DB.itSupportTickets[idx] = updated;
  logSystemAction('IT_SUPPORT', 'ESCALATE_IT_TICKET', `Gửi yêu cầu phê duyệt yêu cầu hỗ trợ IT [${updated.code}] tới ${updated.approvalApproverName}`, 'SUCCESS', updated.code);
  notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_TICKET_APPROVAL_NEEDED', updated.code, [updated.approvalApprover],
    `[VPDT] Yêu cầu hỗ trợ IT ${updated.code} cần bạn phê duyệt`,
    `Đội Hỗ Trợ IT đang xin ý kiến phê duyệt của bạn cho yêu cầu "${updated.title}" (${updated.code}). Lý do: ${reason}`);
  showItTicketEscalateForm = false;
  renderItTickets();
  renderItTicketModal();
  // Hoàn trả dropdown dùng chung — xem chú thích đầy đủ ở closeItTicketEscalateForm().
  populateSystemUsersDatalist();
  alert(`✅ Đã gửi yêu cầu phê duyệt tới ${updated.approvalApproverName}.`);
}

// Đổi người duyệt khi đang chờ (v33.45): người được chọn nghỉ, vắng hoặc chọn nhầm.
function changeItTicketApproverAction() {
  const t = DB.itSupportTickets.find(x => x.id === currentItTicketModalId); if (!t) return;
  askPickUser({
    title: '🔁 Đổi Người Duyệt', confirmLabel: 'Đổi Người Duyệt', exclude: [currentUser.username, t.creator, t.escalatedBy, t.approvalApprover],
    noteHTML: `<p>Đang chờ <b>${escapeHtml(t.approvalApproverName || '')}</b> duyệt. Lý do xin duyệt được giữ nguyên.</p>`,
    onPick: async (approverUsername, name) => {
      let updated; try { updated = (await callRecordAction('itSupportTickets', t.id, 'change-approver', { approverUsername })).item; } catch (e) { return alert('⛔ ' + e.message); }
      const i = DB.itSupportTickets.findIndex(x => x.id === t.id); if (i !== -1) DB.itSupportTickets[i] = updated;
      logSystemAction('IT_SUPPORT', 'CHANGE_IT_TICKET_APPROVER', `Đổi người duyệt yêu cầu hỗ trợ IT [${updated.code}] sang ${name}`, 'SUCCESS', updated.code);
      notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_TICKET_APPROVAL_NEEDED', updated.code, [approverUsername], `[VPDT] Yêu cầu hỗ trợ IT ${updated.code} cần bạn phê duyệt`, `Đội Hỗ Trợ IT đang xin ý kiến phê duyệt của bạn cho yêu cầu "${updated.title}" (${updated.code}). Lý do: ${updated.approvalReason}`);
      renderItTickets(); renderItTicketModal(); alert(`✅ Đã chuyển yêu cầu phê duyệt sang ${name}.`);
    }
  });
}

async function approveItTicketEscalationAction() {
  if (!currentItTicketModalId) return;
  if (!(await approvalAuthReady())) return;
  let result;
  try {
    result = await callRecordAction('itSupportTickets', currentItTicketModalId, 'approve-escalation', {});
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itSupportTickets.findIndex(x => x.id === currentItTicketModalId);
  if (idx !== -1) DB.itSupportTickets[idx] = updated;
  logSystemAction('IT_SUPPORT', 'APPROVE_IT_TICKET_ESCALATION', `Duyệt yêu cầu phê duyệt cho yêu cầu hỗ trợ IT [${updated.code}]`, 'SUCCESS', updated.code);
  if (updated.assignee) {
    notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_TICKET_ESCALATION_APPROVED', updated.code, [updated.assignee],
      `[VPDT] Yêu cầu phê duyệt cho ${updated.code} đã được duyệt`,
      `${currentUser.name} đã duyệt yêu cầu phê duyệt cho "${updated.title}" (${updated.code}) — bạn có thể tiếp tục xử lý.`);
  }
  renderItTickets();
  renderItTicketModal();
  alert('✅ Đã duyệt yêu cầu phê duyệt.');
}

async function denyItTicketEscalationAction() {
  if (!currentItTicketModalId) return;
  const comment = prompt('Nhập lý do từ chối:');
  if (comment === null) return;
  if (!comment.trim()) return alert('Vui lòng nhập lý do từ chối.');

  let result;
  try {
    result = await callRecordAction('itSupportTickets', currentItTicketModalId, 'deny-escalation', { comment });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }
  const updated = result.item;
  const idx = DB.itSupportTickets.findIndex(x => x.id === currentItTicketModalId);
  if (idx !== -1) DB.itSupportTickets[idx] = updated;
  logSystemAction('IT_SUPPORT', 'DENY_IT_TICKET_ESCALATION', `Từ chối yêu cầu phê duyệt cho yêu cầu hỗ trợ IT [${updated.code}]`, 'SUCCESS', updated.code);
  if (updated.assignee) {
    notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_TICKET_ESCALATION_DENIED', updated.code, [updated.assignee],
      `[VPDT] Yêu cầu phê duyệt cho ${updated.code} bị từ chối`,
      `${currentUser.name} đã từ chối yêu cầu phê duyệt cho "${updated.title}" (${updated.code}). Lý do: ${comment}`);
  }
  renderItTickets();
  renderItTicketModal();
  alert('❌ Đã từ chối yêu cầu phê duyệt.');
}

async function updateItTicketStatusAction() {
  if (!currentItTicketModalId) return;
  const status = document.getElementById('itTicketUpdateStatus').value;
  const resolutionNote = document.getElementById('itTicketUpdateNote').value.trim();

  let result;
  try {
    result = await callRecordAction('itSupportTickets', currentItTicketModalId, 'update-status', { status, resolutionNote });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const updated = result.item;
  const idx = DB.itSupportTickets.findIndex(x => x.id === currentItTicketModalId);
  if (idx !== -1) DB.itSupportTickets[idx] = updated;
  logSystemAction('IT_SUPPORT', 'UPDATE_IT_TICKET_STATUS', `Cập nhật trạng thái yêu cầu hỗ trợ IT [${updated.code}] -> ${status}`, 'SUCCESS', updated.code);
  if (status === 'DONE') {
    notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_TICKET_DONE', updated.code, [updated.creator],
      `[VPDT] Yêu cầu hỗ trợ IT ${updated.code} đã hoàn thành`,
      `Yêu cầu hỗ trợ IT "${updated.title}" (${updated.code}) của bạn đã được xử lý xong.${resolutionNote ? ` Ghi chú: ${resolutionNote}` : ''}`);
  }
  alert('✅ Đã cập nhật trạng thái yêu cầu!');
  renderItTickets();
  closeItTicketModal();
}

async function cancelItTicketAction() {
  if (!currentItTicketModalId) return;
  if (!confirm('Xác nhận hủy yêu cầu hỗ trợ này?')) return;

  let result;
  try {
    result = await callRecordAction('itSupportTickets', currentItTicketModalId, 'cancel', {});
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const idx = DB.itSupportTickets.findIndex(x => x.id === currentItTicketModalId);
  if (idx !== -1) DB.itSupportTickets[idx] = result.item;
  logSystemAction('IT_SUPPORT', 'CANCEL_IT_TICKET', `Hủy yêu cầu hỗ trợ IT [${result.item.code}]`, 'SUCCESS', result.item.code);
  renderItTickets();
  closeItTicketModal();
}

async function submitItTicketComment() {
  if (!currentItTicketModalId) return;
  const input = document.getElementById('itTicketCommentInput');
  const content = input.value.trim();
  if (!content) return;

  let result;
  try {
    result = await callRecordAction('itSupportTickets', currentItTicketModalId, 'comment', { content });
  } catch (e) {
    return alert('⛔ ' + e.message);
  }

  const idx = DB.itSupportTickets.findIndex(x => x.id === currentItTicketModalId);
  if (idx !== -1) DB.itSupportTickets[idx] = result.item;
  input.value = '';
  openItTicketModal(currentItTicketModalId);
}

