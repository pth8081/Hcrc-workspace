// public/js/module-itsupport-dsmartprice.js — Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn" (12/2026), client
// cho routes/dsmartWholesalePrice.js. Xem chú thích mô hình dữ liệu đầy đủ ở route đó — tóm tắt (ĐÃ SỬA
// LẦN 5): CSPRICE chỉ cho phép 1 dòng/1 cặp (CUST_ID, SKU_ID), "Thêm Giá Mới" = INSERT nếu CHƯA có dòng,
// tự GHI ĐÈ nếu ĐÃ có dòng (không báo lỗi trùng khoá), "Sửa" = UPDATE đúng dòng CHƯA xoá, "Xoá" = DELETE
// thật, "Dùng Lại" (từ dòng đã xoá) = INSERT (hoặc tự ghi đè nếu lúc này đã có dòng khác).
let _dsmartPriceEntries = [];
const _dsmartPriceLoadFailed = { entries: false, history: false };
let _dsmartPriceUploadRows = null;
let _dsmartPriceUploadFileName = null;
let _dsmartPriceAddFormCollapsed = true;
let _dsmartPriceUploadFilterCollapsed = true;
let _dsmartPriceMgFilterCollapsed = true;
let _dsmartPriceHistoryFilterCollapsed = true;
let _dsmartPriceEditingId = null;
let _dsmartPriceReusingEntry = null;
let _dsmartStoreConnSectionCollapsed = true;
let _dsmartStoreConnList = [];
let _dsmartStoreConnEditingId = null; // null = đang Thêm mới, có giá trị = đang Sửa
let _dsmartStoreConnImportRows = null;
let _dsmartStoreConnImportFileName = null;
let _dsmartConnStatusSectionCollapsed = true;
let _dsmartConnStatusLoaded = false; // chỉ tự gọi GET /connections/status LẦN ĐẦU mở khung, các lần mở lại sau không tự gọi lại (dùng nút "🔄 Kiểm Tra Lại Tất Cả")
let _dsmartRetryQueueSectionCollapsed = true;
let _dsmartRetryQueueLoaded = false; // cùng khuôn _dsmartConnStatusLoaded — chỉ tự gọi GET /retry-queue LẦN ĐẦU mở khung, các lần sau dùng nút "🔄 Làm Mới"
// _dsmartPriceStoreOptions (12/2026, ô chọn "🏬 Áp Dụng Cho Siêu Thị") — danh sách RÚT GỌN (chỉ
// id/storeCode/storeName) các siêu thị ĐANG BẬT, nạp qua GET /store-connections/options (KHÔNG cần
// quyền admin, khác GET /store-connections đầy đủ chỉ admin xem được) — dùng cho CẢ 2 ô chọn: "1. Thêm
// Giá Mới" (#dsmartPriceApplyStoreMultiSelect) và "↩️ Dùng Lại" (#dsmartPriceReuseStoreMultiSelect).
let _dsmartPriceStoreOptions = [];

// Tab con của màn này — cơ chế dùng chung, xem PANE_GROUPS ở core.js.
PANE_GROUPS.dsmartPrice = {
  barId: 'dsmartPricePaneBar', rootId: 'itSubDsmartPrice', tab: () => activeItSupportSubTab,
  panes: { DSMARTPRICE: [['ADD', '➕ Thêm Giá Mới'], ['SCHEDULED', '📅 Giá Đã Lên Lịch'], ['MANAGED', '🏷️ Quản Lý Giá'], ['HISTORY', '🕘 Lịch Sử'], ['REPORT', '📊 Báo Cáo']] }
};
async function initDsmartPriceTab() {
  renderPaneBar('dsmartPrice');
  const isAdmin = !!currentUser?.perms?.admin;
  // canViewDsmartRetryQueue (MỚI, 12/2026, theo yêu cầu người dùng: "thêm phân quyền xem hàng đợi để IT
  // có thể biết được") — TÁCH RIÊNG khỏi isAdmin, CHỈ cho nút "📡 Hàng Đợi Tự Động Thử Lại" (không kèm
  // theo 4 nút admin còn lại — Cấu Hình Kết Nối/API Đối Tác/Kết Nối Siêu Thị/Giám Sát Kết Nối vẫn giữ
  // nguyên CHỈ admin, chứa thông tin hạ tầng/mật khẩu nhạy cảm hơn hẳn).
  const canViewDsmartRetryQueue = isAdmin || !!currentUser?.perms?.itSupportPriceViewRetryQueue;
  document.getElementById('btnDsmartPriceConfig').classList.toggle('hidden', !isAdmin);
  document.getElementById('btnDsmartPriceExternalApiConfig').classList.toggle('hidden', !isAdmin);
  document.getElementById('btnDsmartStoreConnToggle').classList.toggle('hidden', !isAdmin);
  document.getElementById('btnDsmartConnStatusToggle').classList.toggle('hidden', !isAdmin);
  document.getElementById('btnDsmartRetryQueueToggle').classList.toggle('hidden', !canViewDsmartRetryQueue);
  document.getElementById('dsmartPricePriceModeBar').classList.toggle('hidden', !isAdmin);
  document.getElementById('dsmartPriceConnStatus').innerText = 'Xem "⚙️ Cấu Hình Kết Nối" (Admin) để kiểm tra/đổi thông tin kết nối DSmart16 Trung Tâm.';
  applyDsmartPriceAddFormState();
  applyDsmartPriceUploadFilterState();
  applyDsmartPriceMgFilterState();
  applyDsmartPriceHistoryFilterState();
  await Promise.all([loadDsmartPriceAutoDeleteConfig(), loadDsmartPriceAutoApplyConfig()]);
  const tasks = [renderDsmartPriceEntries(), renderDsmartPriceHistory(), loadDsmartPriceStoreOptions(), initDsmartPriceReport()];
  if (isAdmin) { tasks.push(renderDsmartStoreConnList()); tasks.push(loadDsmartPricePriceMode()); }
  await Promise.all(tasks);
}

// loadDsmartPriceStoreOptions()/renderDsmartPriceApplyStoreMultiSelect()/resolveDsmartPriceTargetStoreIds()
// (12/2026, theo yêu cầu người dùng — xem chú thích đầy đủ tại GET /store-connections/options,
// routes/dsmartWholesalePrice.js, và fanOutToStores(), lib/dsmartSqlClient.js).
async function loadDsmartPriceStoreOptions() {
  try {
    const res = await fetch('/api/dsmart-price/store-connections/options');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    _dsmartPriceStoreOptions = data.items || [];
  } catch (err) {
    _dsmartPriceStoreOptions = [];
    console.error('Không tải được danh sách siêu thị để chọn:', err.message);
  }
  renderDsmartPriceApplyStoreMultiSelect();
}
function renderDsmartPriceApplyStoreMultiSelect() {
  const items = _dsmartPriceStoreOptions.map(s => ({ value: s.id, label: `${s.storeCode} - ${s.storeName}` }));
  const allIds = items.map(it => it.value);
  renderMultiSelectDropdown('dsmartPriceApplyStoreMultiSelect', items, allIds, {
    placeholder: 'Tìm siêu thị...',
    emptyText: items.length ? 'Chưa chọn siêu thị nào — CHỈ ghi ở DSmart16 Trung Tâm, KHÔNG đồng bộ xuống siêu thị nào.' : 'Chưa cấu hình/bật siêu thị nào ở "🏬 Kết Nối Siêu Thị" — sẽ CHỈ ghi ở DSmart16 Trung Tâm.',
    allToggle: true
  });
}
// resolveDsmartPriceTargetStoreIds(containerId): đọc lựa chọn hiện tại của 1 ô renderMultiSelectDropdown()
// chọn siêu thị -> trả về giá trị gửi lên server cho POST /apply. Chọn ĐỦ TẤT CẢ (hoặc KHÔNG đổi gì, mặc
// định đã chọn sẵn hết) -> trả null (fan-out LINH ĐỘNG theo đúng danh sách Enabled hiện tại mỗi lần ghi,
// GIỮ NGUYÊN hành vi mặc định trước khi có tính năng này — tự nhận siêu thị MỚI thêm sau này mà không cần
// sửa lại từng dòng giá cũ). Chọn 1 PHẦN (kể cả rỗng = không siêu thị nào) -> trả mảng id đã chọn, ĐÓNG
// BĂNG lại trên entry để "Sửa"/"Xoá"/job tự động áp dụng lịch sau này nhắm đúng y hệt các siêu thị đó.
function resolveDsmartPriceTargetStoreIds(containerId) {
  const selected = getMultiSelectValues(containerId);
  const allIds = _dsmartPriceStoreOptions.map(s => s.id);
  if (!allIds.length || selected.length === allIds.length) return null;
  return selected;
}

// ===================== 🏬 Kết Nối Siêu Thị (Fan-Out) — CHỈ admin =====================
function toggleDsmartStoreConnSection() {
  _dsmartStoreConnSectionCollapsed = !_dsmartStoreConnSectionCollapsed;
  document.getElementById('dsmartStoreConnSection').classList.toggle('hidden', _dsmartStoreConnSectionCollapsed);
}

// ===================== 📡 Giám Sát Kết Nối (HO + Siêu Thị) — CHỈ admin =====================
// toggleDsmartConnStatusSection()/refreshDsmartConnStatus() (12/2026, theo yêu cầu người dùng: "theo dõi
// việc kết nối đến các máy siêu thị và máy HO... để tôi vào tôi mở ra tôi xem là cái trạng thái nó đang
// kết nối hoặc không kết nối") — gọi GET /api/dsmart-price/connections/status (HO + TỪNG siêu thị đã
// khai báo ở "🏬 Kết Nối Siêu Thị", song song). Tự tải đúng 1 LẦN khi mở khung lần đầu (_dsmartConnStatusLoaded),
// các lần mở lại sau đó không tự gọi lại — người dùng tự bấm "🔄 Kiểm Tra Lại Tất Cả" khi muốn làm mới.
function toggleDsmartConnStatusSection() {
  _dsmartConnStatusSectionCollapsed = !_dsmartConnStatusSectionCollapsed;
  document.getElementById('dsmartConnStatusSection').classList.toggle('hidden', _dsmartConnStatusSectionCollapsed);
  if (!_dsmartConnStatusSectionCollapsed && !_dsmartConnStatusLoaded) {
    _dsmartConnStatusLoaded = true;
    refreshDsmartConnStatus();
  }
}

function dsmartConnStatusRowHtml(label, hostInfo, row) {
  let statusBadge, detail;
  if (row.disabled) {
    statusBadge = `<span class="bg-gray-100 text-gray-500 text-[10.5px] font-bold px-2 py-0.5 rounded-full">⏸️ Đang Tắt</span>`;
    detail = '—';
  } else if (row.ok === true) {
    statusBadge = `<span class="bg-emerald-50 text-emerald-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">🟢 Đang kết nối</span>`;
    detail = '—';
  } else {
    const isNoPw = /mật khẩu/i.test(row.error || '');
    statusBadge = isNoPw
      ? `<span class="bg-amber-50 text-amber-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">⚠️ Thiếu Mật Khẩu</span>`
      : `<span class="bg-red-50 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">🔴 Không kết nối</span>`;
    detail = escapeHtml(row.error || 'Lỗi không xác định');
  }
  return `<tr>
    <td class="p-1.5 font-semibold">${escapeHtml(label)}</td>
    <td class="p-1.5 text-gray-500">${escapeHtml(hostInfo)}</td>
    <td class="p-1.5">${statusBadge}</td>
    <td class="p-1.5 text-right">${row.ms != null ? `${row.ms} ms` : '—'}</td>
    <td class="p-1.5 text-red-600">${detail}</td>
  </tr>`;
}

async function refreshDsmartConnStatus() {
  const btn = document.getElementById('btnDsmartConnStatusRefresh');
  const body = document.getElementById('dsmartConnStatusBody');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang kiểm tra...'; }
  body.innerHTML = `<tr><td colspan="5" class="p-3 text-center text-gray-400 italic">Đang kiểm tra...</td></tr>`;
  try {
    const res = await fetch('/api/dsmart-price/connections/status');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    const rows = [dsmartConnStatusRowHtml('🏢 HO (DSmart16 Trung Tâm)', '—', data.ho)]
      .concat((data.stores || []).map(s => dsmartConnStatusRowHtml(`🏬 ${s.storeCode} - ${s.storeName}`, `${s.host}:${s.port}/${s.database}`, s)));
    // storesError (12/2026, vá lỗi THẬT): lỗi đọc danh sách siêu thị (VD thiếu bảng CSDL) KHÔNG còn làm
    // mất luôn dòng HO ở trên — hiện thêm 1 dòng cảnh báo riêng, HO vẫn hiện đúng kết quả của nó.
    if (data.storesError) {
      rows.push(`<tr><td colspan="5" class="p-3 text-center text-red-500">⛔ Không đọc được danh sách siêu thị: ${escapeHtml(data.storesError)}</td></tr>`);
    }
    body.innerHTML = rows.join('');
    const checkedAtEl = document.getElementById('dsmartConnStatusCheckedAt');
    if (checkedAtEl) checkedAtEl.textContent = data.checkedAt ? `Kiểm tra lúc ${new Date(data.checkedAt).toLocaleString('vi-VN')}` : '';
  } catch (err) {
    body.innerHTML = `<tr><td colspan="5" class="p-3 text-center text-red-500">⛔ ${escapeHtml(err.message)}</td></tr>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔄 Kiểm Tra Lại Tất Cả'; }
  }
}

// ===================== 📡 Hàng Đợi Tự Động Thử Lại — admin HOẶC itSupportPriceViewRetryQueue =====================
// toggleDsmartRetryQueueSection()/refreshDsmartRetryQueue() (12/2026, theo yêu cầu người dùng: "đang ko
// ghi nhận khi up file apply cho nhiều ST mà một vài ST lỗi do mất mạng, job nền tự chạy bao lâu?") —
// GET /api/dsmart-price/retry-queue trả NGUYÊN dbo.DsmartStoreFanOutRetryQueue, CHỈ XEM (không có hành
// động Xoá/Thử Ngay ở đợt này — job nền tự xử lý mỗi 10 phút, xem server.js). Cùng khuôn tự tải 1 lần
// khi mở khung lần đầu như #dsmartConnStatusSection. Nút chỉ hiện khi có isAdmin HOẶC
// itSupportPriceViewRetryQueue (xem initDsmartPriceTab()) — không cần kiểm tra lại quyền ở đây, server
// (GET /retry-queue) đã tự gác đúng.
function toggleDsmartRetryQueueSection() {
  _dsmartRetryQueueSectionCollapsed = !_dsmartRetryQueueSectionCollapsed;
  document.getElementById('dsmartRetryQueueSection').classList.toggle('hidden', _dsmartRetryQueueSectionCollapsed);
  if (!_dsmartRetryQueueSectionCollapsed && !_dsmartRetryQueueLoaded) {
    _dsmartRetryQueueLoaded = true;
    refreshDsmartRetryQueue();
  }
}
async function refreshDsmartRetryQueue() {
  const btn = document.getElementById('btnDsmartRetryQueueRefresh');
  const body = document.getElementById('dsmartRetryQueueBody');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang tải...'; }
  body.innerHTML = `<tr><td colspan="7" class="p-3 text-center text-gray-400 italic">Đang tải...</td></tr>`;
  try {
    const res = await fetch('/api/dsmart-price/retry-queue');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    const items = data.items || [];
    body.innerHTML = items.length
      ? items.map(it => `<tr>
          <td class="p-1.5 font-semibold whitespace-nowrap">${escapeHtml(it.storeCode)} - ${escapeHtml(it.storeName)}</td>
          <td class="p-1.5">${it.action === 'DELETE' ? '🗑️ Xoá' : '✅ Áp Dụng'}</td>
          <td class="p-1.5">${escapeHtml(it.custId)}</td>
          <td class="p-1.5">${escapeHtml(it.skuId)}</td>
          <td class="p-1.5 text-right">${it.attempts}</td>
          <td class="p-1.5 text-red-600">${escapeHtml(it.lastError || '—')}</td>
          <td class="p-1.5 text-gray-500 whitespace-nowrap">${it.lastTriedAt ? new Date(it.lastTriedAt).toLocaleString('vi-VN') : '—'}</td>
        </tr>`).join('')
      : `<tr><td colspan="7" class="p-3 text-center text-emerald-600 italic">✅ Hàng đợi trống — không có siêu thị nào đang chờ thử lại.</td></tr>`;
  } catch (err) {
    body.innerHTML = `<tr><td colspan="7" class="p-3 text-center text-red-500">⛔ ${escapeHtml(err.message)}</td></tr>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔄 Làm Mới'; }
  }
}

async function renderDsmartStoreConnList() {
  try {
    const res = await fetch('/api/dsmart-price/store-connections');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    _dsmartStoreConnList = data.items || [];
  } catch (err) {
    document.getElementById('dsmartStoreConnBody').innerHTML = `<tr><td colspan="5" class="p-3 text-center text-red-500">⛔ ${escapeHtml(err.message)}</td></tr>`;
    return;
  }
  document.getElementById('dsmartStoreConnBody').innerHTML = _dsmartStoreConnList.map(s => `
    <tr>
      <td class="p-1.5 font-semibold whitespace-nowrap">${escapeHtml(s.storeCode)}</td>
      <td class="p-1.5">${escapeHtml(s.storeName)}</td>
      <td class="p-1.5 text-gray-500">${escapeHtml(s.host)}:${s.port}/${escapeHtml(s.database)}</td>
      <td class="p-1.5"><input type="checkbox" ${s.enabled ? 'checked' : ''} data-op-change="toggleDsmartStoreConnEnabled" data-arg0="${s.id}" data-arg-el="1"></td>
      <td class="p-1.5 space-x-1 whitespace-nowrap">
        <button type="button" data-op="testDsmartStoreConn" data-arg0="${s.id}" class="bg-teal-50 border border-teal-300 text-teal-700 text-[10.5px] font-bold px-2 py-0.5 rounded">🔌 Kiểm Tra</button>
        <button type="button" data-op="startDsmartStoreConnEdit" data-arg0="${s.id}" class="bg-white border text-gray-700 text-[10.5px] font-bold px-2 py-0.5 rounded">✏️ Sửa</button>
        <button type="button" data-op="deleteDsmartStoreConn" data-arg0="${s.id}" class="bg-red-50 border border-red-300 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded">🗑️ Xoá</button>
      </td>
    </tr>`).join('') || `<tr><td colspan="5" class="p-3 text-center text-gray-400 italic">Chưa cấu hình kết nối siêu thị nào — Thêm/Sửa/Xoá giá sẽ chỉ áp dụng ở DSmart16 Trung Tâm.</td></tr>`;
}

function dsmartStoreConnFormHtml(existing) {
  const isEdit = !!existing;
  return `
    <div class="text-xs font-bold text-gray-800 mb-2">${isEdit ? '✏️ Sửa' : '➕ Thêm'} Kết Nối Siêu Thị</div>
    <div class="flex flex-wrap gap-2 items-end">
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Mã Siêu Thị</label><input id="dsmartStoreConnCode" value="${isEdit ? escapeHtml(existing.storeCode) : ''}" class="w-24 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Tên Siêu Thị</label><input id="dsmartStoreConnName" value="${isEdit ? escapeHtml(existing.storeName) : ''}" class="w-36 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Host</label><input id="dsmartStoreConnHost" value="${isEdit ? escapeHtml(existing.host) : ''}" class="w-32 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Port</label><input id="dsmartStoreConnPort" type="number" value="${isEdit ? existing.port : 1433}" class="w-16 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Tên CSDL</label><input id="dsmartStoreConnDatabase" value="${isEdit ? escapeHtml(existing.database) : ''}" class="w-28 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Tài khoản SQL</label><input id="dsmartStoreConnUser" value="${isEdit ? escapeHtml(existing.user) : ''}" class="w-28 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Mật khẩu${isEdit ? ' (để trống=giữ cũ)' : ''}</label><input id="dsmartStoreConnPassword" type="password" class="w-28 border rounded p-1 text-xs"></div>
      <button type="button" data-op="saveDsmartStoreConn" class="bg-green-600 text-white px-3 py-1 rounded text-xs font-bold">💾 Lưu</button>
      <button type="button" data-op="cancelDsmartStoreConnForm" class="bg-white border px-3 py-1 rounded text-xs font-semibold">Huỷ</button>
    </div>`;
}

function toggleDsmartStoreConnAddForm() {
  _dsmartStoreConnEditingId = null;
  const wrap = document.getElementById('dsmartStoreConnFormWrap');
  const willShow = wrap.classList.contains('hidden');
  wrap.innerHTML = willShow ? dsmartStoreConnFormHtml(null) : '';
  wrap.classList.toggle('hidden', !willShow);
}

function startDsmartStoreConnEdit(id) {
  id = Number(id);
  const existing = _dsmartStoreConnList.find(s => s.id === id);
  if (!existing) return;
  _dsmartStoreConnEditingId = id;
  const wrap = document.getElementById('dsmartStoreConnFormWrap');
  wrap.innerHTML = dsmartStoreConnFormHtml(existing);
  wrap.classList.remove('hidden');
}

function cancelDsmartStoreConnForm() {
  _dsmartStoreConnEditingId = null;
  const wrap = document.getElementById('dsmartStoreConnFormWrap');
  wrap.classList.add('hidden');
  wrap.innerHTML = '';
}

async function saveDsmartStoreConn() {
  const storeCode = document.getElementById('dsmartStoreConnCode').value.trim();
  const storeName = document.getElementById('dsmartStoreConnName').value.trim();
  const host = document.getElementById('dsmartStoreConnHost').value.trim();
  const port = Number(document.getElementById('dsmartStoreConnPort').value) || 1433;
  const database = document.getElementById('dsmartStoreConnDatabase').value.trim();
  const user = document.getElementById('dsmartStoreConnUser').value.trim();
  const password = document.getElementById('dsmartStoreConnPassword').value;
  if (!storeCode || !storeName || !host || !database || !user) return alert('⛔ Thiếu Mã Siêu Thị/Tên/Host/Tên CSDL/Tài khoản');
  if (!_dsmartStoreConnEditingId && !password) return alert('⛔ Thiếu mật khẩu (bắt buộc khi thêm kết nối mới)');
  try {
    const isEdit = !!_dsmartStoreConnEditingId;
    const existing = isEdit ? _dsmartStoreConnList.find(s => s.id === _dsmartStoreConnEditingId) : null;
    const url = isEdit ? `/api/dsmart-price/store-connections/${_dsmartStoreConnEditingId}` : '/api/dsmart-price/store-connections';
    const res = await fetch(url, {
      method: isEdit ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeCode, storeName, host, port, database, user, password: password || undefined, enabled: isEdit ? existing.enabled : true })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    alert(isEdit ? '✅ Đã sửa kết nối siêu thị' : '✅ Đã thêm kết nối siêu thị');
    cancelDsmartStoreConnForm();
    await renderDsmartStoreConnList();
  } catch (err) { alert('⛔ ' + err.message); }
}

async function deleteDsmartStoreConn(id) {
  id = Number(id);
  const existing = _dsmartStoreConnList.find(s => s.id === id);
  if (!existing) return;
  if (!confirm(`Xác nhận xoá kết nối siêu thị "${existing.storeName}" (${existing.storeCode})? Các lần Thêm/Sửa/Xoá giá SAU đó sẽ không còn đồng bộ xuống siêu thị này nữa.`)) return;
  try {
    const res = await fetch(`/api/dsmart-price/store-connections/${id}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    await renderDsmartStoreConnList();
  } catch (err) { alert('⛔ ' + err.message); }
}

async function toggleDsmartStoreConnEnabled(id, el) {
  id = Number(id);
  const existing = _dsmartStoreConnList.find(s => s.id === id);
  if (!existing) return;
  const enabled = el.checked;
  try {
    const res = await fetch(`/api/dsmart-price/store-connections/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeCode: existing.storeCode, storeName: existing.storeName, host: existing.host, port: existing.port, database: existing.database, user: existing.user, enabled })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    await renderDsmartStoreConnList();
  } catch (err) {
    el.checked = !enabled; // hoàn tác trạng thái tick nếu lưu lỗi
    alert('⛔ ' + err.message);
  }
}

async function testDsmartStoreConn(id) {
  id = Number(id);
  try {
    const res = await fetch(`/api/dsmart-price/store-connections/${id}/test-connection`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    alert(`✅ Kết nối thành công (${data.ms}ms)`);
  } catch (err) { alert('⛔ ' + err.message); }
}

// toggleDsmartStoreConnImportForm()/onDsmartStoreConnImportFileChange()/applyDsmartStoreConnImport()
// (12/2026, theo yêu cầu người dùng: "vì nó sẽ có rất nhiều siêu thị thì cho phép tôi có tải file mẫu
// và upload file mẫu được không") — cùng khuôn "1. Thêm Giá Mới" (file mẫu cố định cột, xem trước
// THÊM MỚI/SỬA trước khi ghi thật) ngay dưới, qua lib/dsmartStoreConnectionFileParser.js + 3 route
// /store-connections/template|preview|import ở routes/dsmartWholesalePrice.js.
function toggleDsmartStoreConnImportForm() {
  const wrap = document.getElementById('dsmartStoreConnImportFormWrap');
  const willShow = wrap.classList.contains('hidden');
  wrap.classList.toggle('hidden', !willShow);
  if (willShow) return;
  // Đóng lại: dọn trạng thái xem trước cũ, không để sót dữ liệu (kể cả mật khẩu chữ thường) trong biến JS.
  _dsmartStoreConnImportRows = null;
  _dsmartStoreConnImportFileName = null;
  document.getElementById('dsmartStoreConnImportPreviewWrap').classList.add('hidden');
  clearSingleFileInput('dsmartStoreConnImportFileInput', 'dsmartStoreConnImportFileName');
}

function clickDsmartStoreConnImportFileInput() { document.getElementById('dsmartStoreConnImportFileInput').click(); }

async function onDsmartStoreConnImportFileChange(event) {
  onSingleFileChosen(event.target, 'dsmartStoreConnImportFileName');
  const file = event.target.files[0];
  _dsmartStoreConnImportRows = null;
  _dsmartStoreConnImportFileName = null;
  document.getElementById('dsmartStoreConnImportPreviewWrap').classList.add('hidden');
  if (!file) return;
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/dsmart-price/store-connections/preview', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    _dsmartStoreConnImportRows = data.rows;
    _dsmartStoreConnImportFileName = data.fileName;
    document.getElementById('dsmartStoreConnImportPreviewWrap').classList.remove('hidden');
    renderDsmartStoreConnImportPreview();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

function dsmartStoreConnImportModeBadge(r) {
  if (r.errors.length) return `<span class="bg-red-50 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">⛔ ${escapeHtml(r.errors.join('; '))}</span>`;
  if (r.mode === 'UPDATE') return `<span class="bg-amber-50 text-amber-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">✏️ Sẽ SỬA (đã có Mã Siêu Thị)</span>`;
  return `<span class="bg-emerald-50 text-emerald-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">✅ Sẽ thêm mới</span>`;
}

function renderDsmartStoreConnImportPreview() {
  if (!_dsmartStoreConnImportRows) return;
  const validCount = _dsmartStoreConnImportRows.filter(r => !r.errors.length).length;
  const createCount = _dsmartStoreConnImportRows.filter(r => r.mode === 'CREATE').length;
  const updateCount = _dsmartStoreConnImportRows.filter(r => r.mode === 'UPDATE').length;
  document.getElementById('dsmartStoreConnImportStats').innerText =
    `${_dsmartStoreConnImportRows.length} dòng trong file — ${validCount} hợp lệ (${createCount} thêm mới, ${updateCount} sửa)`;
  document.getElementById('dsmartStoreConnImportPreviewBody').innerHTML = _dsmartStoreConnImportRows.map((r, i) => `
    <tr class="${r.errors.length ? 'bg-red-50' : r.mode === 'UPDATE' ? 'bg-amber-50' : ''}">
      <td class="p-1.5 text-gray-400">${i + 1}</td>
      <td class="p-1.5 font-semibold">${escapeHtml(r.storeCode)}</td>
      <td class="p-1.5">${escapeHtml(r.storeName)}</td>
      <td class="p-1.5 text-gray-500">${escapeHtml(r.host)}:${r.port}/${escapeHtml(r.database)}</td>
      <td class="p-1.5">${escapeHtml(r.user)}</td>
      <td class="p-1.5">${dsmartStoreConnImportModeBadge(r)}</td>
    </tr>`).join('') || `<tr><td colspan="6" class="p-3 text-center text-gray-400 italic">Không có dòng nào</td></tr>`;
}

async function applyDsmartStoreConnImport() {
  if (!_dsmartStoreConnImportRows) return;
  const validRows = _dsmartStoreConnImportRows.filter(r => !r.errors.length);
  if (!validRows.length) return alert('⛔ Không có dòng hợp lệ nào để nhập');
  const createCount = validRows.filter(r => r.mode === 'CREATE').length;
  const updateCount = validRows.filter(r => r.mode === 'UPDATE').length;
  if (!confirm(`Xác nhận NHẬP ${validRows.length} dòng kết nối siêu thị (${createCount} thêm mới, ${updateCount} sửa)? Mật khẩu từng dòng sẽ được mã hoá ngay khi lưu vào hệ thống.`)) return;
  const btn = document.getElementById('btnDsmartStoreConnApplyImport');
  btn.disabled = true;
  try {
    const res = await fetch('/api/dsmart-price/store-connections/import', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: validRows, sourceFileName: _dsmartStoreConnImportFileName })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    if (data.failCount) {
      const failedRows = data.results.filter(r => !r.success);
      const errLines = failedRows.slice(0, 5).map(r => `• ${r.storeCode}: ${r.error}`).join('\n');
      const moreNote = failedRows.length > 5 ? `\n... và ${failedRows.length - 5} dòng lỗi khác (xem console)` : '';
      alert(`✅ Đã nhập ${data.successCount}/${validRows.length} dòng thành công, ${data.failCount} dòng lỗi:\n${errLines}${moreNote}`);
      console.error('Dòng lỗi khi nhập kết nối siêu thị:', failedRows);
    } else {
      alert(`✅ Đã nhập ${data.successCount}/${validRows.length} dòng thành công`);
    }
    _dsmartStoreConnImportRows = null;
    _dsmartStoreConnImportFileName = null;
    document.getElementById('dsmartStoreConnImportPreviewWrap').classList.add('hidden');
    clearSingleFileInput('dsmartStoreConnImportFileInput', 'dsmartStoreConnImportFileName');
    await renderDsmartStoreConnList();
  } catch (err) {
    alert('⛔ ' + err.message);
  } finally {
    btn.disabled = false;
  }
}

// ===================== 1. Thêm Giá Mới =====================
// Thu gọn mặc định (12/2026, theo yêu cầu người dùng: "ấn nút Thêm Giá Mới mới mở ra") — cùng khuôn
// toggle đã dùng cho 3 bộ lọc bên dưới trong CHÍNH file này, không cần gác quyền riêng ở đây (cả màn đã
// gác itSupportPriceWriteDsmart từ server, xem initDsmartPriceTab() không có bước kiểm tra quyền nào
// khác ngoài #btnDsmartPriceConfig vốn chỉ dành riêng cho admin).
function applyDsmartPriceAddFormState() {
  document.getElementById('dsmartPriceAddFormWrap').classList.toggle('hidden', _dsmartPriceAddFormCollapsed);
  const btn = document.getElementById('btnDsmartPriceAddToggle');
  if (btn) btn.textContent = _dsmartPriceAddFormCollapsed ? '➕ Thêm Giá Mới' : '✕ Đóng';
}
function toggleDsmartPriceAddForm() { _dsmartPriceAddFormCollapsed = !_dsmartPriceAddFormCollapsed; applyDsmartPriceAddFormState(); }

function clickDsmartPriceFileInput() { document.getElementById('dsmartPriceFileInput').click(); }

function applyDsmartPriceUploadFilterState() {
  document.getElementById('dsmartPriceUploadFilterPanel').classList.toggle('hidden', _dsmartPriceUploadFilterCollapsed);
  const btn = document.getElementById('btnToggleDsmartPriceUploadFilter');
  if (btn) btn.textContent = _dsmartPriceUploadFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleDsmartPriceUploadFilter() { _dsmartPriceUploadFilterCollapsed = !_dsmartPriceUploadFilterCollapsed; applyDsmartPriceUploadFilterState(); }

async function onDsmartPriceFileChange(event) {
  onSingleFileChosen(event.target, 'dsmartPriceFileName');
  const file = event.target.files[0];
  _dsmartPriceUploadRows = null;
  _dsmartPriceUploadFileName = null;
  document.getElementById('dsmartPriceUploadPreviewWrap').classList.add('hidden');
  if (!file) return;
  const formData = new FormData();
  formData.append('file', file);
  try {
    const res = await fetch('/api/dsmart-price/preview', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    _dsmartPriceUploadRows = data.rows;
    _dsmartPriceUploadFileName = data.fileName;
    document.getElementById('dsmartPriceUploadPreviewWrap').classList.remove('hidden');
    renderDsmartPriceUploadPreview();
  } catch (err) {
    alert('⛔ ' + err.message);
  }
}

function dsmartPriceFmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

// dsmartPriceSetLastUpdated(elId) (12/2026, theo yêu cầu người dùng — "trang này cho thêm nút làm mới
// như các trang khác") — khuôn nhãn "Cập nhật lúc..." GIỐNG HỆT moduleRefreshLastUpdatedLabel() (core.js)
// nhưng KHÔNG dùng chung hàm đó được: màn này không đọc DB.* qua initDatabase() như đa số module khác —
// mỗi khối (Entries/Lên Lịch/Lịch Sử/Báo Cáo) tự fetch route riêng (GET /entries, /history, /apply-stats...),
// nên mốc "cập nhật lúc" phải tính NGAY SAU lượt fetch của ĐÚNG khối đó, không có 1 mốc tải chung toàn
// trang để tái dùng.
function dsmartPriceSetLastUpdated(elId) {
  const el = document.getElementById(elId);
  if (el) el.innerText = `Cập nhật lúc ${new Date().toLocaleTimeString('vi-VN')}`;
}

// dsmartPriceFmtDateTime(iso) (12/2026, cờ retry lastAutoDeleteAt/lastAutoApplyAt) — khác dsmartPriceFmtDate()
// ở trên (chỉ nhận chuỗi NGÀY "yyyy-mm-dd" thuần), hàm này nhận TIMESTAMP ISO đầy đủ (new Date().toISOString())
// và hiện kèm giờ:phút theo giờ máy người xem (đủ để biết "lần thử gần nhất" cách đây bao lâu).
function dsmartPriceFmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// dsmartPriceTargetStoreLabel(targetStoreIds) (12/2026, báo cáo thật người dùng — "Có cả siêu thị nhưng
// bạn không ghi được siêu thị nào thành công và siêu thị nào thất bại, chỉ ghi mã"): alert lỗi/thành công
// của "1. Thêm Giá Mới" TRƯỚC ĐÂY chỉ liệt kê custId/skuId, không hề nêu ĐANG áp dụng cho siêu thị nào —
// dễ hiểu nhầm nhất đúng lúc lỗi xảy ra Ở TẦNG HO (TRƯỚC khi kịp chạm tới bước ghi từng siêu thị, xem
// insertWholesalePrice()/lib/dsmartSqlClient.js — những dòng này chưa từng có storeResults để báo "siêu
// thị nào thành công/thất bại" vì chưa bao giờ thử tới bước đó). Hàm này đổi targetStoreIds (null = "Tất
// Cả", mảng = đã chọn riêng, rỗng = không siêu thị nào) sang nhãn đọc được từ _dsmartPriceStoreOptions
// (đã nạp sẵn cho ô chọn siêu thị) — gắn vào ĐẦU alert để luôn rõ phạm vi đang áp dụng, bất kể lỗi xảy ra
// ở tầng HO (không có storeResults) hay ở tầng từng siêu thị (CÓ storeResults, xem
// dsmartPriceAggregateStoreSummary() ngay dưới — đã báo đúng "siêu thị nào thành công/thất bại" từ trước,
// chỉ là không hiện ra được cho những dòng CHƯA từng chạm tới bước đó).
function dsmartPriceTargetStoreLabel(targetStoreIds) {
  if (!Array.isArray(targetStoreIds)) return 'Tất Cả siêu thị đang bật';
  if (!targetStoreIds.length) return 'KHÔNG siêu thị nào (chỉ ghi ở DSmart16 Trung Tâm)';
  const byId = new Map(_dsmartPriceStoreOptions.map(s => [s.id, s]));
  return targetStoreIds.map(id => { const s = byId.get(id); return s ? `${s.storeCode} - ${s.storeName}` : `#${id}`; }).join(', ');
}

// dsmartPriceStoreResultsSummary()/dsmartPriceAggregateStoreSummary() (12/2026, FAN-OUT) — tóm tắt kết
// quả đồng bộ xuống TỪNG siêu thị để nối thêm vào alert sau Thêm/Sửa/Xoá giá — xem fanOutToStores()/
// lib/dsmartSqlClient.js. storeResults rỗng (không phải undefined) nghĩa là ĐÃ fan-out nhưng chưa cấu
// hình siêu thị nào (khác hẳn undefined = route cũ/stub test không trả field này).
function dsmartPriceStoreResultsSummary(storeResults, storeFanOutError) {
  if (storeFanOutError) return `\n⚠️ Đồng bộ siêu thị: ${storeFanOutError}`;
  if (!storeResults) return '';
  if (!storeResults.length) return '\n(Chưa cấu hình kết nối siêu thị nào — chỉ ghi ở DSmart16 Trung Tâm)';
  const failed = storeResults.filter(r => !r.ok);
  if (!failed.length) return `\n✅ Đồng bộ ${storeResults.length}/${storeResults.length} siêu thị thành công`;
  const lines = failed.slice(0, 5).map(r => `• ${r.storeCode} (${r.storeName}): ${r.error}`).join('\n');
  const more = failed.length > 5 ? `\n... và ${failed.length - 5} siêu thị lỗi khác (xem console)` : '';
  if (failed.length > 5) console.error('Siêu thị đồng bộ lỗi:', failed);
  return `\n⚠️ Đồng bộ siêu thị: ${storeResults.length - failed.length}/${storeResults.length} thành công, ${failed.length} lỗi:\n${lines}${more}`;
}

// dsmartPriceAggregateStoreSummary(results): dùng cho thao tác NHIỀU dòng cùng lúc (Thêm hàng loạt qua
// file, Xoá hàng loạt) — gộp storeResults của TẤT CẢ dòng thành công thành 1 dòng tóm tắt theo SIÊU THỊ
// (không lặp lại y nguyên từng dòng, dễ rối nếu có nhiều dòng cùng lỗi 1 siêu thị).
function dsmartPriceAggregateStoreSummary(perRowResults) {
  const flat = perRowResults.filter(r => r.success).flatMap(r => r.storeResults || []);
  const fanOutErrorCount = perRowResults.filter(r => r.success && r.storeFanOutError).length;
  if (!flat.length && !fanOutErrorCount) return '';
  const failed = flat.filter(s => !s.ok);
  let line = `\nĐồng bộ siêu thị: ${flat.length - failed.length}/${flat.length} lượt ghi thành công`;
  if (failed.length) {
    const byStore = new Map();
    for (const f of failed) {
      if (!byStore.has(f.storeCode)) byStore.set(f.storeCode, { storeName: f.storeName, count: 0, error: f.error });
      byStore.get(f.storeCode).count++;
    }
    const lines = [...byStore.entries()].slice(0, 5).map(([code, v]) => `• ${code} (${v.storeName}): ${v.count} lượt lỗi — ${v.error}`).join('\n');
    line += `\n${lines}`;
  }
  if (fanOutErrorCount) line += `\n⚠️ ${fanOutErrorCount} dòng không đọc được danh sách kết nối siêu thị`;
  return line;
}

function renderDsmartPriceUploadPreview() {
  if (!_dsmartPriceUploadRows) return;
  const custKw = (document.getElementById('dsmartPriceUploadFilterCust')?.value || '').trim().toLowerCase();
  const skuKw = (document.getElementById('dsmartPriceUploadFilterSku')?.value || '').trim().toLowerCase();
  const filtered = _dsmartPriceUploadRows.filter(r =>
    (!custKw || r.custId.toLowerCase().includes(custKw)) && (!skuKw || r.skuId.toLowerCase().includes(skuKw)));
  const validCount = _dsmartPriceUploadRows.filter(r => !r.errors.length).length;
  const overlapCount = _dsmartPriceUploadRows.filter(r => r.hasOverlap).length;
  document.getElementById('dsmartPriceUploadStats').innerText =
    `${_dsmartPriceUploadRows.length} dòng trong file — ${validCount} hợp lệ`
    + (overlapCount ? `, ${overlapCount} dòng SẼ GHI ĐÈ giá đang có (trùng Mã Khách B2B + Mã Sản Phẩm)` : '');
  document.getElementById('dsmartPriceUploadPreviewBody').innerHTML = filtered.map((r, i) => {
    let statusHtml;
    if (r.errors.length) statusHtml = `<span class="bg-red-50 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">⛔ ${escapeHtml(r.errors.join('; '))}</span>`;
    else if (r.hasOverlap) statusHtml = `<span class="bg-amber-50 text-amber-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">⚠️ Sẽ GHI ĐÈ giá đang có</span>`;
    else statusHtml = `<span class="bg-emerald-50 text-emerald-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">✅ Sẽ thêm mới</span>`;
    if ((r.scheduledDates || []).length) statusHtml += `<div class="text-[10.5px] text-amber-700 mt-1">📅 Đang có lịch khác: ${r.scheduledDates.slice(0, 2).map(x => `${Number(x.price).toLocaleString('vi-VN')} từ ${dsmartPriceFmtDate(x.frDate)}`).join('; ')}. Ngày bắt đầu muộn hơn sẽ được giữ, cùng ngày thì lấy lịch lập sau.</div>`;
    return `<tr class="${r.errors.length ? 'bg-red-50' : r.hasOverlap ? 'bg-amber-50' : ''}">
      <td class="p-1.5 text-gray-400">${i + 1}</td>
      <td class="p-1.5">${escapeHtml(r.custId)}</td>
      <td class="p-1.5">${escapeHtml(r.skuId)}</td>
      <td class="p-1.5 text-right font-bold">${r.price != null ? Number(r.price).toLocaleString('vi-VN') : '—'}</td>
      <td class="p-1.5">${dsmartPriceFmtDate(r.frDate)}</td>
      <td class="p-1.5">${dsmartPriceFmtDate(r.toDate)}</td>
      <td class="p-1.5">${statusHtml}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="7" class="p-3 text-center text-gray-400 italic">Không có dòng nào khớp bộ lọc</td></tr>`;
}

// LỖI ĐÃ VÁ (12/2026, báo cáo thật người dùng — nhập file ~2000 dòng "Thêm Giá Mới", bấm "Ghi" báo lỗi
// "Unexpected token '<', '<html'... is not valid JSON"): TRƯỚC ĐÂY gửi NGUYÊN 1 lượt gọi /apply chứa TOÀN
// BỘ validRows (có thể tới 2000 dòng, đúng ngưỡng server cho phép ở routes/dsmartWholesalePrice.js) —
// server xử lý TUẦN TỰ từng dòng (mỗi dòng, ở chế độ "🌐 Giá Theo API", lại gọi 1 lượt HTTP riêng sang API
// đối tác), tổng thời gian 1 lượt gọi/apply có thể kéo dài NHIỀU PHÚT, vượt quá proxy_read_timeout của
// Nginx — Nginx tự ngắt giữa chừng và trả về trang lỗi HTML (502/504) thay vì chờ, khiến `res.json()` ném
// đúng lỗi "<html>... is not valid JSON" này (không phải lỗi logic chia nhỏ validate đã vá trước đó — đó
// là bước XEM TRƯỚC, khác hẳn bước GHI THẬT ở đây). Vá: client tự chia validRows thành nhiều LƯỢT GHI nhỏ
// (APPLY_BATCH_SIZE dòng/lượt), gọi TUẦN TỰ nhiều lượt /apply (vẫn đi ĐÚNG route cũ, không đổi gì phía
// server), gộp lại kết quả (results/successCount/scheduledCount) trước khi báo cho người dùng — mỗi lượt
// nhỏ hoàn thành nhanh, không còn bị Nginx ngắt giữa chừng. Hiện tiến độ ngay trên nút bấm khi có NHIỀU
// HƠN 1 lượt (file nhỏ, phổ biến nhất, vẫn giữ nguyên 1 lượt gọi duy nhất như cũ).
//
// applyBatchId/isFinalBatch (cùng đợt vá, theo phản hồi người dùng sau khi review phát hiện 2 hệ quả phụ
// — xem routes/dsmartWholesalePrice.js/lib/uploadRateLimiter.js cho phần xử lý phía server):
// (1) GỘP đúng 1 dòng Nhật Ký Hệ Thống + 1 email thông báo cho CẢ chuỗi lượt gọi (không tách lẻ theo
//     từng lượt 200 dòng) — SINH applyBatchId 1 LẦN DUY NHẤT cho mỗi lần bấm "Ghi", gửi kèm mọi lượt +
//     đánh dấu `isFinalBatch:true` ở lượt CUỐI CÙNG để server biết khi nào chốt log/email.
// (2) KHÔNG để các lượt ghi theo lô tính thành NHIỀU lần vào giới hạn tải lên DÙNG CHUNG toàn hệ thống
//     (30 lần/10 phút/IP) — server tự nhận diện qua applyBatchId (xem lib/uploadRateLimiter.js), client
//     không cần làm gì thêm ngoài gửi đúng field này.
// FLUSH lượt rỗng khi lỗi giữa chừng: nếu 1 lượt (không phải lượt đầu) lỗi, các lượt TRƯỚC đó đã ghi
// THẬT thành công rồi nhưng server CHƯA kịp chốt log/email (đang chờ isFinalBatch) — gửi thêm 1 lượt
// "flush" rỗng (rows:[], isFinalBatch:true) NGAY TRONG catch, best-effort (không chặn/che lỗi gốc hiện
// cho người dùng), để không mất trắng audit log/thông báo của phần đã ghi thành công thật.
//
// LỖI THẬT TÁI DIỄN (12/2026, log Nginx xác nhận "upstream timed out (110)" THẬT trên /apply nhiều lần
// dù đã tăng ngưỡng đồng thời fan-out xuống siêu thị ở v31.90 — xem lib/dsmartSqlClient.js): dù đã vá
// bộ nhớ đệm "vừa lỗi" (bỏ qua ngay, không trả giá timeout lặp lại cho 1 siêu thị đang chập chờn), 200
// dòng/lượt vẫn là khá nhiều khi phải đợi fan-out TUẦN TỰ qua TỪNG dòng (an toàn khoá theo cặp Mã Khách/
// Mã Sản Phẩm, không thể song song giữa các dòng) — giảm xuống 50 dòng/lượt để có thêm biên an toàn thật
// sự dưới ngưỡng 300s của Nginx, kể cả khi mạng tới nhiều siêu thị cùng lúc chậm hơn bình thường.
//
// LỖI THẬT TÁI DIỄN LẦN 2 (12/2026, chế độ "🌐 Theo API" — người dùng báo lại ĐÚNG y hệt lỗi
// "Unexpected token '<'... is not valid JSON" ở file 906 dòng, dừng NGAY lượt đầu tiên 1/19): ở chế độ
// API, insertWholesalePrice() gọi TỚI 2 lượt API đối tác TUẦN TỰ/DÒNG (kiểm tra Mã Khách B2B + ghi giá) —
// ĐÃ gộp bớt 1 lượt validate xuống còn 1 lần/lượt gọi (xem preValidateCustIdsForExternalApi(),
// lib/dsmartSqlClient.js), nhưng lượt ghi giá vẫn 1 lượt/dòng, và nếu đối tác đang chậm (không tới mức
// lỗi/timeout, chỉ chậm thật sự — VD 5-14 giây/lượt) thì 50 dòng vẫn đủ dễ vượt 300s của Nginx. Giảm tiếp
// xuống 15 dòng/lượt — đủ biên an toàn ngay cả khi MỌI dòng trong lượt đều rơi vào trường hợp chậm nhất
// (15 dòng × ~14s ≈ 210s, còn cách xa 300s).
// LẦN 8 (12/2026) — THAY HẲN cơ chế "tự chia nhiều lượt gọi /apply nhỏ, tuần tự, đồng bộ" (DSMART_PRICE_APPLY_BATCH_SIZE,
// dsmartPriceGenerateApplyBatchId()/applyBatchId/isFinalBatch — ĐÃ XOÁ, không còn nơi nào dùng tới sau khi
// chuyển hẳn sang job nền; "↩️ Dùng Lại" (saveDsmartPriceReuse()) 1 dòng vẫn gọi /apply đồng bộ cũ nhưng
// KHÔNG kèm applyBatchId — route tự hiểu isFinalBatch=true ngay, xem chú thích tại route đó — lịch sử đầy
// đủ các lần vá timeout Nginx trước đây, xem routes/
// dsmartWholesalePrice.js::POST /apply) bằng 1 JOB CHẠY NỀN THẬT: gửi TOÀN BỘ dòng hợp lệ trong ĐÚNG 1 lượt
// gọi `POST /apply-jobs` (giới hạn 5MB, body JSON ~2000 dòng dư sức nằm trong hạn mức này — xem
// server.js::express.json({limit:'5mb'})), server trả về `jobId` NGAY LẬP TỨC (không đợi ghi gì), rồi
// client TỰ POLL `GET /apply-jobs/:id` mỗi 2 giây hiện tiến độ + thời gian đã chạy tới khi DONE. KHÔNG còn
// khái niệm "lượt" nào ở phía client nữa — job nền (routes/dsmartWholesalePrice.js::runApplyQueueDrainLoop())
// tự xử lý tới khi hết hàng đợi, KHÔNG bị giới hạn bởi thời gian chờ của BẤT KỲ request HTTP nào (kể cả
// request /apply-jobs ban đầu, đã trả lời xong từ lâu trước khi job hoàn tất) — sự cố timeout (Nginx HOẶC
// SQL Server treo) dù có xảy ra ở 1 vài dòng cũng KHÔNG còn làm mất/ngắt cả lượt "Ghi" nữa (xem chú thích
// đầy đủ về sự cố thật v32.14/v32.15 tại sql/schema.sql ngay trên CREATE TABLE dbo.DsmartPriceApplyJobs).
//
// Đóng tab/mất mạng GIỮA CHỪNG giờ KHÔNG còn làm hỏng việc ghi (job vẫn chạy tiếp ở server) — CHỈ mất
// khung xem tiến độ trực tiếp (xem lại kết quả ở "3. Lịch Sử Thao Tác" sau khi quay lại) — HẠN CHẾ ĐÃ BIẾT
// (chấp nhận được cho đợt này): tải lại trang trong lúc job đang chạy KHÔNG tự nối lại polling, phải tự
// vào "3. Lịch Sử Thao Tác" kiểm tra kết quả sau.
const DSMART_PRICE_APPLY_JOB_POLL_MS = 2000;
const DSMART_PRICE_APPLY_JOB_MAX_POLL_FAILURES = 10;

function dsmartPriceFormatElapsed(startedAtIso) {
  const ms = Date.now() - new Date(startedAtIso).getTime();
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60), s = totalSec % 60;
  return m > 0 ? `${m} phút ${s} giây` : `${s} giây`;
}

// dsmartPriceJobStoreSummary() — bản TƯƠNG ĐƯƠNG dsmartPriceAggregateStoreSummary() ở trên nhưng đọc từ
// hình dạng dữ liệu TÓM TẮT server đã gộp sẵn (storeTotalCount/storeDoneCount/storeFailures — xem GET
// /apply-jobs/:id) thay vì mảng storeResults[] THÔ của từng dòng (đường job KHÔNG lưu đủ chi tiết đó cho
// MỌI dòng thành công — sẽ phình to không cần thiết với file lớn, chỉ lưu bản tóm tắt cuối cùng).
// renderDsmartPriceStoreProgress(storeProgress) (12/2026, theo yêu cầu người dùng muốn theo dõi/kiểm soát
// tiến độ TỪNG siêu thị dễ hơn trong lúc job đang chạy) — hiện SỐNG mỗi lượt poll, KHÁC HẲN
// dsmartPriceJobStoreSummary() ở trên (bản tóm tắt CHỈ có lúc job đã DONE). Rỗng (chưa có dòng nào chạm
// tới siêu thị nào — VD job chọn "không siêu thị nào"/mới bắt đầu, dòng đầu còn đang xử lý ở HO) thì ẩn cả
// khung đi, không hiện bảng trống vô nghĩa.
function renderDsmartPriceStoreProgress(storeProgress) {
  const wrap = document.getElementById('dsmartPriceStoreProgressWrap');
  const body = document.getElementById('dsmartPriceStoreProgressBody');
  if (!Array.isArray(storeProgress) || !storeProgress.length) { wrap.classList.add('hidden'); return; }
  wrap.classList.remove('hidden');
  body.innerHTML = storeProgress.map(s => {
    const label = escapeHtml(`${s.storeCode || ''} ${s.storeName ? '(' + s.storeName + ')' : ''}`.trim() || `#${s.storeId}`);
    const failCls = s.failCount ? 'text-red-600 font-semibold' : 'text-gray-400';
    const errCell = s.lastError ? `<span class="text-red-600">${escapeHtml(s.lastError)}</span>` : '';
    return `<tr class="border-t">
      <td class="p-1 font-semibold">${label}</td>
      <td class="p-1 text-right text-green-700">${s.doneCount}</td>
      <td class="p-1 text-right ${failCls}">${s.failCount}</td>
      <td class="p-1">${errCell}</td>
    </tr>`;
  }).join('');
}

function dsmartPriceJobStoreSummary(job) {
  if (!job.storeTotalCount) return '';
  let line = `\nĐồng bộ siêu thị: ${job.storeDoneCount}/${job.storeTotalCount} siêu thị đã ghi nhận đủ`;
  if (Array.isArray(job.storeFailures) && job.storeFailures.length) {
    const lines = job.storeFailures.slice(0, 5).map(f => `• ${f.storeCode} (${f.storeName}): ${f.count} lượt lỗi — ${f.error}`).join('\n');
    line += `\n${lines}`;
  }
  return line;
}

async function applyDsmartPriceUpload() {
  if (!_dsmartPriceUploadRows) return;
  const validRows = _dsmartPriceUploadRows.filter(r => !r.errors.length);
  if (!validRows.length) return alert('⛔ Không có dòng hợp lệ nào để ghi');
  if (!confirm(`Xác nhận THÊM ${validRows.length} dòng giá MỚI vào CSPRICE (DSmart16 Trung Tâm)? Thao tác này ghi trực tiếp vào hệ thống bán hàng thật.`)) return;
  const schedule = !!document.getElementById('dsmartPriceScheduleApply')?.checked;
  const sourceFileName = _dsmartPriceUploadFileName;
  const sourceAction = 'UPLOAD';
  const targetStoreIds = resolveDsmartPriceTargetStoreIds('dsmartPriceApplyStoreMultiSelect');
  const btn = document.getElementById('btnDsmartPriceApplyUpload');
  const btnOriginalText = btn.textContent;
  btn.disabled = true;
  try {
    const res = await fetch('/api/dsmart-price/apply-jobs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: validRows, sourceFileName, sourceAction, schedule, targetStoreIds })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    const jobId = data.jobId;

    // LỖI THẬT đã vá (12/2026, phát hiện qua chụp ảnh demo Playwright thật — KHÔNG phải test logic thuần,
    // vì test chỉ đọc `btn.textContent` qua DOM mà không kiểm tra phần tử có THỰC SỰ hiển thị hay không):
    // bản đầu ẩn NGAY `#dsmartPriceUploadPreviewWrap` tại đây (giữ nguyên dòng code y hệt bản ĐỒNG BỘ cũ,
    // nơi việc ẩn diễn ra SAU KHI đã ghi xong hoàn toàn) — nhưng nút `btn` (nơi hiện chữ tiến độ "⏳ Đang
    // xử lý...") lại nằm NGAY BÊN TRONG khung đó (xem public/fragments/itSupportSection.html) — ẩn khung
    // NGAY khi job vừa mới TẠO (chưa chạy xong) khiến người dùng KHÔNG BAO GIỜ thấy được dòng tiến độ vừa
    // thêm theo đúng yêu cầu ("đưa thêm thời gian hoàn thành để mình biết tổng thời gian ntn"), dù code
    // vẫn cập nhật `btn.textContent` đúng ở tầng DOM (ẩn, không phải xoá) — mãi tới khi job DONE mới lại
    // "thấy" được alert kết quả, coi như không có gì hiển thị suốt thời gian job chạy. Vá: CHỈ dọn
    // `_dsmartPriceUploadRows`/ô chọn file NGAY (không ảnh hưởng gì tới việc hiển thị tiến độ), còn việc ẩn
    // khung xem trước dời xuống sau khi job THẬT SỰ kết thúc (DONE hoặc bỏ cuộc do mất kết nối liên tục) —
    // xem 2 vị trí gọi `dsmartPriceHideUploadPreview()` bên dưới.
    _dsmartPriceUploadRows = null;
    clearSingleFileInput('dsmartPriceFileInput', 'dsmartPriceFileName');
    const dsmartPriceHideUploadPreview = () => document.getElementById('dsmartPriceUploadPreviewWrap').classList.add('hidden');

    // Poll tới khi DONE — mirror khuôn approvalPollTimer/runApprovalPollTick() (public/js/core.js).
    let pollFailureCount = 0;
    await new Promise((resolve) => {
      const tick = async () => {
        let job;
        try {
          const jobRes = await fetch(`/api/dsmart-price/apply-jobs/${jobId}`);
          job = await jobRes.json();
          if (!jobRes.ok) throw new Error(job.error || 'Lỗi không xác định');
          pollFailureCount = 0;
        } catch (pollErr) {
          pollFailureCount++;
          console.warn(`Poll tiến độ "Ghi" lỗi (lần ${pollFailureCount}/${DSMART_PRICE_APPLY_JOB_MAX_POLL_FAILURES}):`, pollErr.message);
          if (pollFailureCount >= DSMART_PRICE_APPLY_JOB_MAX_POLL_FAILURES) {
            clearInterval(timer);
            dsmartPriceHideUploadPreview();
            document.getElementById('dsmartPriceStoreProgressWrap').classList.add('hidden');
            alert(`⛔ Mất kết nối liên tục khi theo dõi tiến độ "Ghi" (lượt #${jobId}) — việc ghi VẪN đang chạy ở server, xem lại kết quả ở "3. Lịch Sử Thao Tác" sau khi mạng ổn định trở lại.`);
            resolve();
          }
          return;
        }
        renderDsmartPriceStoreProgress(job.storeProgress);
        if (job.status !== 'DONE') {
          const percent = job.totalRows ? Math.round((job.doneRows / job.totalRows) * 100) : 0;
          btn.textContent = `⏳ Đang xử lý: ${job.doneRows}/${job.totalRows} dòng (${percent}%) — đã chạy ${dsmartPriceFormatElapsed(job.startedAt)}`;
          return;
        }
        clearInterval(timer);
        dsmartPriceHideUploadPreview();
        document.getElementById('dsmartPriceStoreProgressWrap').classList.add('hidden');
        const overwriteNote = job.overwriteCount ? ` (trong đó ${job.overwriteCount} dòng GHI ĐÈ giá đã có)` : '';
        const scheduledNote = job.scheduledCount ? ` (trong đó ${job.scheduledCount} dòng ĐÃ LÊN LỊCH, chưa áp dụng ngay — xem mục "2b. Giá Đã Lên Lịch")` : '';
        const storeNote = dsmartPriceJobStoreSummary(job);
        const targetStoreNote = `\n🏬 Áp dụng cho: ${dsmartPriceTargetStoreLabel(targetStoreIds)}`;
        const elapsedNote = job.finishedAt ? `\n⏱️ Tổng thời gian: ${dsmartPriceFormatElapsed(job.startedAt)}` : '';
        if (job.failCount) {
          const failedRows = job.failedRows || [];
          const errLines = failedRows.slice(0, 5).map(r => `• ${r.custId}/${r.skuId}: ${r.error}`).join('\n');
          const moreNote = failedRows.length > 5 ? `\n... và ${failedRows.length - 5} dòng lỗi khác (xem console để biết đầy đủ)` : '';
          alert(`✅ Đã thêm ${job.successCount}/${job.totalRows} dòng thành công${overwriteNote}${scheduledNote}, ${job.failCount} dòng lỗi:${targetStoreNote}\n${errLines}${moreNote}${storeNote}${elapsedNote}`);
          console.error('Dòng lỗi khi thêm giá DSmart:', failedRows);
        } else {
          alert(`✅ Đã thêm ${job.successCount}/${job.totalRows} dòng thành công${overwriteNote}${scheduledNote}${targetStoreNote}${storeNote}${elapsedNote}`);
        }
        await Promise.all([renderDsmartPriceEntries(), renderDsmartPriceHistory()]);
        resolve();
      };
      const timer = setInterval(tick, DSMART_PRICE_APPLY_JOB_POLL_MS);
      tick();
    });
  } catch (err) {
    alert('⛔ ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = btnOriginalText;
  }
}

// ===================== 2. Quản Lý Giá Đã Hết Hạn =====================
function applyDsmartPriceMgFilterState() {
  document.getElementById('dsmartPriceMgFilterPanel').classList.toggle('hidden', _dsmartPriceMgFilterCollapsed);
  const btn = document.getElementById('btnToggleDsmartPriceMgFilter');
  if (btn) btn.textContent = _dsmartPriceMgFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleDsmartPriceMgFilter() { _dsmartPriceMgFilterCollapsed = !_dsmartPriceMgFilterCollapsed; applyDsmartPriceMgFilterState(); }

// dsmartPriceRetryErrorBadge(error, at) (12/2026, theo yêu cầu người dùng: "nếu bị lỗi mạng ấy, thì cho
// phép chạy lại, try to set lại đến lúc nào xong thì thôi... có cái cờ kiểm tra trạng thái") — hiện rõ
// lần thử tự động gần nhất bị lỗi gì (job vẫn tự thử lại ở lượt chạy kế tiếp, 10 phút sau, không cần thao
// tác gì thêm) — dùng chung cho cả "2. Quản Lý Giá Đã Hết Hạn" (lastAutoDeleteError/At) và "2b. Giá Đã
// Lên Lịch" (lastAutoApplyError/At).
function dsmartPriceRetryErrorBadge(error, at) {
  if (!error) return '';
  const atText = at ? dsmartPriceFmtDateTime(at) : '';
  return `<div class="mt-1 text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">⚠️ Lần thử gần nhất lỗi${atText ? ` lúc ${atText}` : ''}: ${escapeHtml(error)} — đang tự động thử lại</div>`;
}

function dsmartPriceEntryStatusBadge(e) {
  if (e.status === 'DELETED') return `<span class="bg-gray-100 text-gray-600 text-[10.5px] font-bold px-2 py-0.5 rounded-full">🗑️ Đã xoá ${dsmartPriceFmtDate((e.deletedAt || '').slice(0, 10))}</span>`;
  const today = new Date().toISOString().slice(0, 10);
  if (e.toDate < today) {
    const days = Math.round((new Date(today) - new Date(e.toDate)) / 86400000);
    return `<span class="bg-red-50 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">⏰ Đã hết hạn ${days} ngày</span>`;
  }
  if (e.frDate > today) return `<span class="bg-blue-50 text-blue-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">🔵 Sắp áp dụng</span>`;
  return `<span class="bg-emerald-50 text-emerald-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">🟢 Đang áp dụng</span>`;
}

// onDsmartPriceEntriesFilterChange() (12/2026, theo yêu cầu người dùng "nhớ phân trang ở hai mục Quản
// Lý lịch sử và Lịch sử thao tác") — đổi bất kỳ bộ lọc nào ở mục "2. Quản Lý Giá Đã Hết Hạn" phải tự
// lùi về trang 1 (nếu không, đang đứng trang 3 rồi gõ lọc còn 1 trang sẽ thấy bảng trống khó hiểu) —
// cùng khuôn onUserFilterChange() (module-admin-userstaging.js).
function onDsmartPriceEntriesFilterChange() {
  resetListPage('dsmartPriceEntries');
  if (_dsmartPriceLoadFailed.entries) return renderDsmartPriceEntries(); // lần trước tải lỗi: tải lại, không hiện "không có dòng nào"
  drawDsmartPriceEntries();
}
async function renderDsmartPriceEntries() {
  try {
    const res = await fetch('/api/dsmart-price/entries');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    _dsmartPriceEntries = data.items || [];
    _dsmartPriceLoadFailed.entries = false;
  } catch (err) {
    _dsmartPriceLoadFailed.entries = true;
    document.getElementById('dsmartPriceEntriesBody').innerHTML = `<tr><td colspan="8" class="p-3 text-center text-red-500">⛔ ${escapeHtml(err.message)}</td></tr>`;
    return;
  }
  drawDsmartPriceEntries();
  dsmartPriceSetLastUpdated('dsmartPriceEntriesLastUpdated');
  dsmartPriceSetLastUpdated('dsmartPriceScheduledLastUpdated'); // cùng 1 lượt fetch, xem chú thích renderDsmartPriceScheduled()
}
// Lọc, sang trang: vẽ lại từ dữ liệu đã tải, KHÔNG tải lại (bảng hàng chục nghìn dòng, từng làm nghẽn CSDL).
function drawDsmartPriceEntries() {
  renderDsmartPriceScheduled();
  const onlyExpired = document.getElementById('dsmartPriceMgOnlyExpired')?.checked;
  const custKw = (document.getElementById('dsmartPriceMgFilterCust')?.value || '').trim().toLowerCase();
  const skuKw = (document.getElementById('dsmartPriceMgFilterSku')?.value || '').trim().toLowerCase();
  const today = new Date().toISOString().slice(0, 10);
  // Mục này CHỈ quản lý dòng ACTIVE (đang thật trong CSPRICE)/DELETED (đã xoá) — dòng SCHEDULED (chưa ghi
  // gì, xem mục "2b. Giá Đã Lên Lịch")/CANCELLED (đã hủy lịch) KHÔNG thuộc phạm vi mục này (12/2026, FAN-
  // OUT + Lên Lịch Áp Giá — nếu không loại trừ, badge/nút "Sửa"/"Dùng Lại" ở dưới sẽ hiểu sai 2 trạng thái
  // mới này vì chúng chưa từng tồn tại khi logic đó được viết).
  let list = [..._dsmartPriceEntries].filter(e => e.status === 'ACTIVE' || e.status === 'DELETED')
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (onlyExpired) list = list.filter(e => e.status === 'DELETED' || e.toDate < today);
  if (custKw) list = list.filter(e => e.custId.toLowerCase().includes(custKw));
  if (skuKw) list = list.filter(e => e.skuId.toLowerCase().includes(skuKw));

  // Phân trang (12/2026, theo yêu cầu người dùng) — dùng chung paginateList()/buildPaginationBoxHTML()
  // (core.js). CHÚ Ý: checkbox chọn dòng để "🗑️ Áp Dụng Xoá Đã Chọn" chỉ còn tác dụng trên các dòng đang
  // hiện ở TRANG hiện tại (đúng hành vi chuẩn mọi bảng phân trang khác trong hệ thống — không giữ lựa
  // chọn xuyên trang, khác hẳn renderUserBulkPeoplePicker() vốn CHỦ Ý dùng ô chọn-nhiều-người riêng
  // không phụ thuộc bảng, xem module-admin-permgroups.js).
  document.getElementById('paginationContainer_dsmartPriceEntries').innerHTML = buildPaginationBoxHTML('dsmartPriceEntries', 'drawDsmartPriceEntries');
  list = paginateList('dsmartPriceEntries', list, 'drawDsmartPriceEntries', 'dòng giá');

  document.getElementById('dsmartPriceEntriesBody').innerHTML = list.map(e => {
    const isActive = e.status === 'ACTIVE';
    const isExpiredNotDeleted = isActive && e.toDate < today;
    const note = isActive
      ? `Nộp ${dsmartPriceFmtDate((e.createdAt || '').slice(0, 10))} bởi ${escapeHtml(e.createdBy || '—')}`
      : `Xoá bởi ${escapeHtml(e.deletedBy || 'hệ thống tự động')}`;
    // Nút "🗑️ Xoá" cho dòng ĐANG ACTIVE (12/2026, theo yêu cầu người dùng — trước đây dòng active CHỈ có
    // nút Sửa, không có cách nào xoá sớm được dù chưa hết hạn, phải đợi qua Ngày Kết Thúc mới tick xoá
    // hàng loạt được ở mục 2) — xác nhận 2 LỚP nếu giá đang THẬT SỰ áp dụng tại quầy (FR_DATE<=hôm nay<=
    // TO_DATE), chỉ 1 lớp nếu chưa tới hiệu lực (🔵 Sắp áp dụng, chưa ai dùng thật).
    const actions = isActive
      ? `<button type="button" data-op="startDsmartPriceEdit" data-arg0="${e.id}" class="bg-white border text-gray-700 text-[10.5px] font-bold px-2 py-0.5 rounded">✏️ Sửa</button>`
        + ` <button type="button" data-op="deleteDsmartPriceActiveEntry" data-arg0="${e.id}" class="bg-red-50 border border-red-300 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded">🗑️ Xoá</button>`
        + (e.toDate >= today && e.frDate <= today ? `<span class="block text-[9.5px] text-red-600 mt-0.5">⚠️ Giá đang áp dụng tại quầy</span>` : '')
      : `<button type="button" data-op="startDsmartPriceReuse" data-arg0="${e.id}" class="bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10.5px] font-bold px-2 py-0.5 rounded">↩️ Dùng Lại</button>`;
    return `<tr class="${isActive ? '' : 'opacity-60'}">
      <td class="p-1.5">${isExpiredNotDeleted ? `<input type="checkbox" class="dsmartPriceDeleteCheck" value="${e.id}" data-op-change="updateDsmartPriceDeleteSelectedButtonState" checked>` : ''}</td>
      <td class="p-1.5">${escapeHtml(e.custId)}</td>
      <td class="p-1.5">${escapeHtml(e.skuId)}</td>
      <td class="p-1.5 text-right">${Number(e.price).toLocaleString('vi-VN')}</td>
      <td class="p-1.5">${dsmartPriceFmtDate(e.frDate)} → ${dsmartPriceFmtDate(e.toDate)}</td>
      <td class="p-1.5">${dsmartPriceEntryStatusBadge(e)}</td>
      <td class="p-1.5 text-gray-400">${note}${dsmartPriceRetryErrorBadge(e.lastAutoDeleteError, e.lastAutoDeleteAt)}</td>
      <td class="p-1.5">${actions}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="8" class="p-3 text-center text-gray-400 italic">Không có dòng nào khớp</td></tr>`;
  document.getElementById('dsmartPriceEditForm').classList.add('hidden');
  _dsmartPriceEditingId = null;
  updateDsmartPriceDeleteSelectedButtonState();
}

// refreshDsmartPriceEntries() — nút "🔄 Làm Mới" TAY (12/2026, theo yêu cầu người dùng: "trang này cho
// thêm nút làm mới như các trang khác"), dùng CHUNG cho mục "2. Quản Lý Giá Đã Hết Hạn" lẫn "2b. Giá Đã
// Lên Lịch" (2 nút riêng, cùng gọi hàm này — cùng 1 lượt GET /entries). Hệ thống CỐ Ý KHÔNG tự động
// polling liên tục cho màn này (xem chú thích đầy đủ tại dsmartPriceSetLastUpdated() — khớp đúng quy ước
// "Làm Mới tay + nhãn Cập nhật lúc" dùng xuyên suốt hệ thống, KHÔNG module nào tự poll định kỳ) — đặc
// biệt với ĐÚNG màn này, polling liên tục sẽ gọi thêm GET /entries lặp lại không cần thiết lên pool SQL
// Server nội bộ của app (KHÔNG đụng DSmart16/siêu thị — route này chỉ đọc mirror nội bộ), nhưng vẫn giữ
// nguyên tắc chung "không tự polling" cho nhất quán toàn hệ thống.
async function refreshDsmartPriceEntries() {
  const btn1 = document.getElementById('btnDsmartPriceEntriesRefresh');
  const btn2 = document.getElementById('btnDsmartPriceScheduledRefresh');
  [btn1, btn2].forEach((b) => { if (b) { b.disabled = true; b.textContent = '⏳ Đang tải...'; } });
  try {
    await renderDsmartPriceEntries();
  } finally {
    [btn1, btn2].forEach((b) => { if (b) { b.disabled = false; b.textContent = '🔄 Làm Mới'; } });
  }
}

// updateDsmartPriceDeleteSelectedButtonState() (12/2026, theo phản hồi người dùng — nút "🗑️ Áp Dụng Xoá
// Đã Chọn" lúc nào cũng hiện sẵn dù KHÔNG có ô tích nào trên trang (ô tích CHỈ hiện cho dòng Đang Active
// nhưng ĐÃ QUA Ngày Kết Thúc — xem renderDsmartPriceEntries() — rất dễ gặp 0 dòng đủ điều kiện ở trang
// hiện tại, VD lọc "Chỉ hiện Đã hết hạn" chưa bật hoặc mọi dòng đang hiện đều chưa hết hạn/đã xoá rồi),
// gây cảm giác nút "trống", không rõ có thao tác được không. Giờ tự làm mờ + khoá nút khi KHÔNG có ô tích
// nào, và luôn hiện rõ số dòng đang chọn/tổng số đủ điều kiện ngay trên nút — gọi lại mỗi lần render bảng
// VÀ mỗi lần người dùng tự tích/bỏ tích 1 ô (qua data-op-change ở trên).
function updateDsmartPriceDeleteSelectedButtonState() {
  const btn = document.getElementById('btnDsmartPriceDeleteSelected');
  if (!btn) return;
  const total = document.querySelectorAll('.dsmartPriceDeleteCheck').length;
  const checked = document.querySelectorAll('.dsmartPriceDeleteCheck:checked').length;
  btn.disabled = total === 0;
  btn.classList.toggle('opacity-50', total === 0);
  btn.classList.toggle('cursor-not-allowed', total === 0);
  btn.textContent = total === 0
    ? '🗑️ Áp Dụng Xoá Đã Chọn (không có dòng nào đã hết hạn ở trang này)'
    : `🗑️ Áp Dụng Xoá Đã Chọn (${checked}/${total})`;
}

// ===================== 2b. Giá Đã Lên Lịch (chưa áp dụng) =====================
// renderDsmartPriceScheduled() (12/2026, "Lên Lịch Áp Giá") — tái dùng NGUYÊN _dsmartPriceEntries đã
// fetch trong renderDsmartPriceEntries() (gọi NGAY SAU khi fetch xong ở đó), không fetch lại GET /entries
// lần 2 — dòng SCHEDULED chỉ hiện ở ĐÚNG mục này, không lẫn vào mục "2. Quản Lý Giá Đã Hết Hạn" phía trên.
function renderDsmartPriceScheduled() {
  const list = _dsmartPriceEntries.filter(e => e.status === 'SCHEDULED').sort((a, b) => (a.frDate || '').localeCompare(b.frDate || ''));
  const countEl = document.getElementById('dsmartPriceScheduledCount');
  if (countEl) countEl.textContent = list.length ? `(${list.length})` : '';
  document.getElementById('dsmartPriceScheduledBody').innerHTML = list.map(e => `
    <tr>
      <td class="p-1.5">${escapeHtml(e.custId)}</td>
      <td class="p-1.5">${escapeHtml(e.skuId)}</td>
      <td class="p-1.5 text-right">${Number(e.price).toLocaleString('vi-VN')}</td>
      <td class="p-1.5">${dsmartPriceFmtDate(e.frDate)} → ${dsmartPriceFmtDate(e.toDate)}</td>
      <td class="p-1.5 text-gray-400">Tạo ${dsmartPriceFmtDate((e.createdAt || '').slice(0, 10))} bởi ${escapeHtml(e.createdBy || '—')}${dsmartPriceRetryErrorBadge(e.lastAutoApplyError, e.lastAutoApplyAt)}</td>
      <td class="p-1.5"><button type="button" data-op="cancelDsmartPriceSchedule" data-arg0="${e.id}" class="bg-red-50 border border-red-300 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded">❌ Hủy Lịch</button></td>
    </tr>`).join('') || `<tr><td colspan="6" class="p-3 text-center text-gray-400 italic">Không có dòng nào đang chờ áp dụng</td></tr>`;
  renderDsmartPriceSkipped();
}
// Lịch không áp dụng (v33.45): đã quá ngày kết thúc, hoặc đã có giá mới hơn. Hiện 30 ngày gần nhất.
function renderDsmartPriceSkipped() {
  const box = document.getElementById('dsmartPriceSkippedBox'); if (!box) return;
  const from = new Date(Date.now() - 30 * 86400000).toISOString();
  const list = _dsmartPriceEntries.filter(e => e.status === 'SKIPPED' && (e.skippedAt || '') >= from).sort((a, b) => (b.skippedAt || '').localeCompare(a.skippedAt || ''));
  box.classList.toggle('hidden', !list.length);
  document.getElementById('dsmartPriceSkippedCount').textContent = list.length ? `(${list.length})` : '';
  document.getElementById('dsmartPriceSkippedBody').innerHTML = list.slice(0, 200).map(e => `
    <tr>
      <td class="p-1.5">${escapeHtml(e.custId)}</td>
      <td class="p-1.5">${escapeHtml(e.skuId)}</td>
      <td class="p-1.5 text-right">${Number(e.price).toLocaleString('vi-VN')}</td>
      <td class="p-1.5">${dsmartPriceFmtDate(e.frDate)} → ${dsmartPriceFmtDate(e.toDate)}</td>
      <td class="p-1.5"><span class="${e.skipReason === 'EXPIRED' ? 'badge-danger' : 'badge-warning'}">${e.skipReason === 'EXPIRED' ? 'Lịch quá hạn' : 'Đã có giá mới hơn'}</span><div class="text-[10.5px] text-gray-500 mt-0.5">${escapeHtml(e.skipNote || '')}</div></td>
      <td class="p-1.5 text-gray-500">${escapeHtml(e.createdBy || '—')}</td>
    </tr>`).join('');
}

// exportDsmartPriceScheduledExcel() (12/2026, theo yêu cầu người dùng — "ở phần cài đặt giá ở trên có thể
// xuất ra file excel theo từng dòng, khi xuất có thể chọn số dòng xuất hoặc chọn all") — tái dùng NGUYÊN
// dữ liệu đã tải (_dsmartPriceEntries, không gọi lại API), lọc + sắp xếp ĐÚNG như renderDsmartPriceScheduled()
// rồi cắt theo số dòng đã chọn ở #dsmartPriceScheduledExportCount ("all" = không cắt). Dùng route xuất
// Excel DÙNG CHUNG downloadXlsxFromServer() (core.js) — đúng quy ước CLAUDE.md, không viết route riêng.
function exportDsmartPriceScheduledExcel() {
  const list = _dsmartPriceEntries.filter(e => e.status === 'SCHEDULED').sort((a, b) => (a.frDate || '').localeCompare(b.frDate || ''));
  const countSel = document.getElementById('dsmartPriceScheduledExportCount')?.value || 'all';
  const rows = (countSel === 'all' ? list : list.slice(0, Number(countSel))).map(e => ({
    custId: e.custId, skuId: e.skuId, price: e.price, frDate: dsmartPriceFmtDate(e.frDate), toDate: dsmartPriceFmtDate(e.toDate),
    createdAt: dsmartPriceFmtDate((e.createdAt || '').slice(0, 10)), createdBy: e.createdBy || ''
  }));
  downloadXlsxFromServer('dsmart_price_scheduled.xlsx', 'Giá Đã Lên Lịch', [
    { key: 'custId', header: 'Mã Khách B2B', width: 18 }, { key: 'skuId', header: 'Mã Sản Phẩm', width: 18 }, { key: 'price', header: 'Giá', width: 14 },
    { key: 'frDate', header: 'Ngày Bắt Đầu', width: 14 }, { key: 'toDate', header: 'Ngày Kết Thúc', width: 14 },
    { key: 'createdAt', header: 'Ngày Nộp', width: 14 }, { key: 'createdBy', header: 'Người Nộp', width: 16 }
  ], rows);
}

// exportDsmartPriceManagedExcel() — cùng khuôn exportDsmartPriceScheduledExcel() ở trên, cho mục "2. Quản
// Lý Giá Đã Hết Hạn" — lọc ĐÚNG như renderDsmartPriceEntries() (status ACTIVE/DELETED + bộ lọc đang áp
// dụng trên màn: "Chỉ hiện Đã hết hạn"/Mã Khách B2B/Mã Sản Phẩm), KHÔNG chỉ xuất đúng trang đang xem.
function exportDsmartPriceManagedExcel() {
  const onlyExpired = document.getElementById('dsmartPriceMgOnlyExpired')?.checked;
  const custKw = (document.getElementById('dsmartPriceMgFilterCust')?.value || '').trim().toLowerCase();
  const skuKw = (document.getElementById('dsmartPriceMgFilterSku')?.value || '').trim().toLowerCase();
  const today = new Date().toISOString().slice(0, 10);
  let list = [..._dsmartPriceEntries].filter(e => e.status === 'ACTIVE' || e.status === 'DELETED')
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  if (onlyExpired) list = list.filter(e => e.status === 'DELETED' || e.toDate < today);
  if (custKw) list = list.filter(e => e.custId.toLowerCase().includes(custKw));
  if (skuKw) list = list.filter(e => e.skuId.toLowerCase().includes(skuKw));
  const countSel = document.getElementById('dsmartPriceManagedExportCount')?.value || 'all';
  const rows = (countSel === 'all' ? list : list.slice(0, Number(countSel))).map(e => ({
    custId: e.custId, skuId: e.skuId, price: e.price, frDate: dsmartPriceFmtDate(e.frDate), toDate: dsmartPriceFmtDate(e.toDate),
    status: e.status === 'ACTIVE' ? 'Đang hiệu lực' : 'Đã xoá',
    note: e.status === 'ACTIVE' ? `Nộp ${dsmartPriceFmtDate((e.createdAt || '').slice(0, 10))} bởi ${e.createdBy || ''}` : `Xoá bởi ${e.deletedBy || 'hệ thống tự động'}`
  }));
  downloadXlsxFromServer('dsmart_price_managed.xlsx', 'Quản Lý Giá Đã Hết Hạn', [
    { key: 'custId', header: 'Mã Khách B2B', width: 18 }, { key: 'skuId', header: 'Mã Sản Phẩm', width: 18 }, { key: 'price', header: 'Giá', width: 14 },
    { key: 'frDate', header: 'Ngày Bắt Đầu', width: 14 }, { key: 'toDate', header: 'Ngày Kết Thúc', width: 14 },
    { key: 'status', header: 'Trạng Thái', width: 14 }, { key: 'note', header: 'Ghi Chú', width: 30 }
  ], rows);
}

async function cancelDsmartPriceSchedule(id) {
  id = Number(id);
  const entry = _dsmartPriceEntries.find(e => e.id === id);
  if (!entry) return;
  if (!confirm(`Xác nhận hủy lịch áp giá ${escapeHtml(entry.custId)}/${escapeHtml(entry.skuId)}? Dòng này CHƯA từng ghi gì vào CSPRICE, hủy xong sẽ mất hẳn — cần Thêm Giá Mới lại từ đầu nếu muốn áp dụng.`)) return;
  try {
    const res = await fetch(`/api/dsmart-price/entries/${id}/cancel-schedule`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    await Promise.all([renderDsmartPriceEntries(), renderDsmartPriceHistory()]);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ----- Sửa (UPDATE dòng chưa xoá) -----
function startDsmartPriceEdit(id) {
  id = Number(id);
  const entry = _dsmartPriceEntries.find(e => e.id === id);
  if (!entry) return;
  _dsmartPriceEditingId = id;
  _dsmartPriceReusingEntry = null;
  document.getElementById('dsmartPriceReuseForm').classList.add('hidden');
  const form = document.getElementById('dsmartPriceEditForm');
  form.innerHTML = `
    <div class="text-xs font-bold text-sky-800 mb-2">✏️ Đang sửa dòng: ${escapeHtml(entry.custId)} / ${escapeHtml(entry.skuId)} — cập nhật đúng dòng này trong DSmart</div>
    <div class="flex flex-wrap gap-3 items-end">
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Giá mới</label><input id="dsmartPriceEditPrice" type="number" value="${entry.price}" class="w-28 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Ngày bắt đầu</label><input id="dsmartPriceEditFrDate" type="date" value="${entry.frDate}" class="border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Ngày kết thúc</label><input id="dsmartPriceEditToDate" type="date" value="${entry.toDate}" class="border rounded p-1 text-xs"></div>
      <button type="button" data-op="saveDsmartPriceEdit" class="bg-green-600 text-white px-3 py-1 rounded text-xs font-bold">💾 Lưu (ghi đè DSmart)</button>
      <button type="button" data-op="cancelDsmartPriceEdit" class="bg-white border px-3 py-1 rounded text-xs font-semibold">Huỷ</button>
    </div>`;
  form.classList.remove('hidden');
}
function cancelDsmartPriceEdit() { _dsmartPriceEditingId = null; document.getElementById('dsmartPriceEditForm').classList.add('hidden'); }

async function saveDsmartPriceEdit() {
  if (!_dsmartPriceEditingId) return;
  const price = Number(document.getElementById('dsmartPriceEditPrice').value);
  const frDate = document.getElementById('dsmartPriceEditFrDate').value;
  const toDate = document.getElementById('dsmartPriceEditToDate').value;
  if (!Number.isFinite(price) || price < 0 || !frDate || !toDate || frDate > toDate) return alert('⛔ Giá/ngày không hợp lệ');
  if (!confirm('Xác nhận GHI ĐÈ giá/ngày của đúng dòng này trong DSmart16 Trung Tâm?')) return;
  try {
    const res = await fetch(`/api/dsmart-price/entries/${_dsmartPriceEditingId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ price, frDate, toDate })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    alert('✅ Đã sửa giá thành công' + dsmartPriceStoreResultsSummary(data.storeResults, data.storeFanOutError));
    await Promise.all([renderDsmartPriceEntries(), renderDsmartPriceHistory()]);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ----- Xoá sớm dòng ĐANG ACTIVE (12/2026, theo yêu cầu người dùng) — trước đây mục "Quản Lý Giá Đã Hết
// Hạn" CHỈ cho tick xoá dòng đã QUA Ngày Kết Thúc, dòng còn hiệu lực chỉ Sửa được, không xoá sớm được dù
// cần (VD xoá dòng nhập nhầm/test). Xác nhận 2 LỚP riêng nếu giá đang THẬT SỰ áp dụng tại quầy ngay lúc
// này (an toàn hơn xoá hàng loạt — đây là xoá CHỦ Ý 1 dòng đang sống, không phải dọn dẹp dòng đã hết hạn).
async function deleteDsmartPriceActiveEntry(id) {
  id = Number(id);
  const entry = _dsmartPriceEntries.find(e => e.id === id);
  if (!entry) return;
  const today = new Date().toISOString().slice(0, 10);
  const isLiveNow = entry.frDate <= today && entry.toDate >= today;
  if (!confirm(`Xác nhận XOÁ THẬT giá ${escapeHtml(entry.custId)}/${escapeHtml(entry.skuId)} khỏi CSPRICE (DSmart16 Trung Tâm)? Không thể hoàn tác.`)) return;
  if (isLiveNow && !confirm('⚠️ XÁC NHẬN LẦN 2: giá này ĐANG ÁP DỤNG THẬT tại quầy ngay lúc này. Bạn CHẮC CHẮN muốn xoá ngay (không đợi hết hạn)?')) return;
  try {
    const res = await fetch(`/api/dsmart-price/entries/${id}/delete`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    alert('✅ Đã xoá thành công' + dsmartPriceStoreResultsSummary(data.storeResults, data.storeFanOutError));
    await Promise.all([renderDsmartPriceEntries(), renderDsmartPriceHistory()]);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ----- Dùng Lại (INSERT dòng mới từ dữ liệu dòng đã xoá) -----
function startDsmartPriceReuse(id) {
  id = Number(id);
  const entry = _dsmartPriceEntries.find(e => e.id === id);
  if (!entry) return;
  _dsmartPriceReusingEntry = entry;
  _dsmartPriceEditingId = null;
  document.getElementById('dsmartPriceEditForm').classList.add('hidden');
  const form = document.getElementById('dsmartPriceReuseForm');
  form.innerHTML = `
    <div class="text-xs font-bold text-indigo-800 mb-2">📋 Dùng lại dòng đã xoá: ${escapeHtml(entry.custId)} / ${escapeHtml(entry.skuId)} — sẽ THÊM dòng MỚI (không đụng dòng đã xoá)</div>
    <div class="flex flex-wrap gap-3 items-end">
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Mã Khách B2B</label><input value="${escapeHtml(entry.custId)}" disabled class="w-32 border rounded p-1 text-xs bg-gray-100"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Mã Sản Phẩm</label><input value="${escapeHtml(entry.skuId)}" disabled class="w-32 border rounded p-1 text-xs bg-gray-100"></div>
      <div><label class="block text-[10px] text-gray-500 mb-0.5">Giá (điền sẵn, sửa được)</label><input id="dsmartPriceReusePrice" type="number" value="${entry.price}" class="w-28 border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-amber-700 font-bold mb-0.5">Ngày bắt đầu</label><input id="dsmartPriceReuseFrDate" type="date" class="border rounded p-1 text-xs"></div>
      <div><label class="block text-[10px] text-amber-700 font-bold mb-0.5">Ngày kết thúc</label><input id="dsmartPriceReuseToDate" type="date" class="border rounded p-1 text-xs"></div>
    </div>
    <div class="mt-2">
      <div class="text-[10px] font-bold text-sky-800 mb-0.5">🏬 Áp Dụng Cho Siêu Thị</div>
      <div id="dsmartPriceReuseStoreMultiSelect" class="w-full max-w-md"></div>
    </div>
    <div class="flex items-center gap-3 mt-2">
      <button type="button" data-op="saveDsmartPriceReuse" class="bg-green-600 text-white px-3 py-1 rounded text-xs font-bold">✅ Thêm Giá Mới</button>
      <button type="button" data-op="cancelDsmartPriceReuse" class="bg-white border px-3 py-1 rounded text-xs font-semibold">Huỷ</button>
    </div>`;
  form.classList.remove('hidden');
  const reuseItems = _dsmartPriceStoreOptions.map(s => ({ value: s.id, label: `${s.storeCode} - ${s.storeName}` }));
  renderMultiSelectDropdown('dsmartPriceReuseStoreMultiSelect', reuseItems, reuseItems.map(it => it.value), {
    placeholder: 'Tìm siêu thị...',
    emptyText: reuseItems.length ? 'Chưa chọn siêu thị nào — CHỈ ghi ở DSmart16 Trung Tâm.' : 'Chưa cấu hình/bật siêu thị nào.',
    allToggle: true
  });
  // Nút "Dùng Lại" có cả ở tab con Lịch Sử, còn form nằm ở tab con Quản Lý Giá.
  setPane('dsmartPrice', 'MANAGED');
  form.scrollIntoView({ block: 'nearest' });
}
function cancelDsmartPriceReuse() { _dsmartPriceReusingEntry = null; document.getElementById('dsmartPriceReuseForm').classList.add('hidden'); }

async function saveDsmartPriceReuse() {
  if (!_dsmartPriceReusingEntry) return;
  const price = Number(document.getElementById('dsmartPriceReusePrice').value);
  const frDate = document.getElementById('dsmartPriceReuseFrDate').value;
  const toDate = document.getElementById('dsmartPriceReuseToDate').value;
  if (!Number.isFinite(price) || price < 0 || !frDate || !toDate || frDate > toDate) return alert('⛔ Giá/ngày không hợp lệ');
  if (!confirm('Xác nhận THÊM dòng giá MỚI vào DSmart16 Trung Tâm?')) return;
  try {
    const res = await fetch('/api/dsmart-price/apply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows: [{ custId: _dsmartPriceReusingEntry.custId, skuId: _dsmartPriceReusingEntry.skuId, price, frDate, toDate }], sourceAction: 'REUSE', targetStoreIds: resolveDsmartPriceTargetStoreIds('dsmartPriceReuseStoreMultiSelect') })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    if (!data.successCount) throw new Error(data.results?.[0]?.error || 'Ghi thất bại');
    const reuseStoreNote = dsmartPriceStoreResultsSummary(data.results?.[0]?.storeResults, data.results?.[0]?.storeFanOutError);
    alert((data.results?.[0]?.overwritten ? '✅ Đã GHI ĐÈ giá hiện có thành công (đã có dòng khác cho đúng Mã Khách B2B/Mã Sản Phẩm này)' : '✅ Đã thêm giá mới thành công') + reuseStoreNote);
    cancelDsmartPriceReuse();
    await Promise.all([renderDsmartPriceEntries(), renderDsmartPriceHistory()]);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ----- Xoá hàng loạt (tick chọn các dòng Đã hết hạn) -----
async function applyDsmartPriceDeleteSelected() {
  const ids = Array.from(document.querySelectorAll('.dsmartPriceDeleteCheck:checked')).map(el => Number(el.value));
  if (!ids.length) return alert('⛔ Chưa chọn dòng nào để xoá');
  if (!confirm(`Xác nhận XOÁ THẬT ${ids.length} dòng khỏi CSPRICE (DSmart16 Trung Tâm)? Không thể hoàn tác.`)) return;
  let success = 0;
  const failMsgs = [];
  const allStoreResults = [];
  let fanOutErrorCount = 0;
  for (const id of ids) {
    try {
      const res = await fetch(`/api/dsmart-price/entries/${id}/delete`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      success++;
      if (data.storeResults) allStoreResults.push(...data.storeResults);
      if (data.storeFanOutError) fanOutErrorCount++;
    } catch (err) { failMsgs.push(err.message); console.error(`Xoá dòng ID=${id} lỗi:`, err.message); }
  }
  // Cùng lý do đã vá ở applyDsmartPriceUpload() ngay trên (12/2026) — hiện THẲNG lỗi thật, không chỉ "xem
  // console" (không dùng được trên mobile).
  let storeNote = '';
  if (allStoreResults.length) {
    const storeFailed = allStoreResults.filter(r => !r.ok);
    storeNote = `\nĐồng bộ siêu thị: ${allStoreResults.length - storeFailed.length}/${allStoreResults.length} lượt ghi thành công`;
    if (storeFailed.length) {
      const byStore = new Map();
      for (const f of storeFailed) {
        if (!byStore.has(f.storeCode)) byStore.set(f.storeCode, { storeName: f.storeName, count: 0, error: f.error });
        byStore.get(f.storeCode).count++;
      }
      storeNote += '\n' + [...byStore.entries()].slice(0, 5).map(([code, v]) => `• ${code} (${v.storeName}): ${v.count} lượt lỗi — ${v.error}`).join('\n');
    }
  }
  if (fanOutErrorCount) storeNote += `\n⚠️ ${fanOutErrorCount} dòng không đọc được danh sách kết nối siêu thị`;
  if (failMsgs.length) {
    const errLines = failMsgs.slice(0, 5).map(m => `• ${m}`).join('\n');
    const moreNote = failMsgs.length > 5 ? `\n... và ${failMsgs.length - 5} dòng lỗi khác (xem console để biết đầy đủ)` : '';
    alert(`✅ Đã xoá ${success}/${ids.length} dòng, ${failMsgs.length} dòng lỗi:\n${errLines}${moreNote}${storeNote}`);
  } else {
    alert(`✅ Đã xoá ${success}/${ids.length} dòng${storeNote}`);
  }
  await Promise.all([renderDsmartPriceEntries(), renderDsmartPriceHistory()]);
}

// ===================== Tự Động Xoá Khi Hết Hạn =====================
async function loadDsmartPriceAutoDeleteConfig() {
  try {
    const res = await fetch('/api/dsmart-price/auto-delete-config');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('dsmartPriceAutoDeleteEnabled').checked = !!data.config.autoDeleteEnabled;
    document.getElementById('dsmartPriceAutoDeleteHour').value = data.config.autoDeleteHour;
    document.getElementById('dsmartPriceAutoDeleteMinute').value = data.config.autoDeleteMinute;
  } catch (err) { console.error('Không tải được Cấu Hình Tự Động Xoá:', err.message); }
}

async function saveDsmartPriceAutoDeleteConfig() {
  const autoDeleteEnabled = document.getElementById('dsmartPriceAutoDeleteEnabled').checked;
  const autoDeleteHour = Number(document.getElementById('dsmartPriceAutoDeleteHour').value);
  const autoDeleteMinute = Number(document.getElementById('dsmartPriceAutoDeleteMinute').value);
  try {
    const res = await fetch('/api/dsmart-price/auto-delete-config', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoDeleteEnabled, autoDeleteHour, autoDeleteMinute })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===================== Lên Lịch Áp Giá — giờ áp dụng (12/2026, theo yêu cầu người dùng "cho cái ô điều
// chỉnh, tự điều chỉnh bắt đầu từ giờ nào, giống xóa để cho chủ động") — mirror ĐÚNG khuôn load/save Tự
// Động Xoá ở trên, không có checkbox bật/tắt (job luôn chạy, chỉ chỉnh được giờ). =====================
async function loadDsmartPriceAutoApplyConfig() {
  try {
    const res = await fetch('/api/dsmart-price/auto-apply-config');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('dsmartPriceAutoApplyHour').value = data.config.autoApplyHour;
    document.getElementById('dsmartPriceAutoApplyMinute').value = data.config.autoApplyMinute;
  } catch (err) { console.error('Không tải được Cấu Hình Giờ Lên Lịch Áp Giá:', err.message); }
}

async function saveDsmartPriceAutoApplyConfig() {
  const autoApplyHour = Number(document.getElementById('dsmartPriceAutoApplyHour').value);
  const autoApplyMinute = Number(document.getElementById('dsmartPriceAutoApplyMinute').value);
  try {
    const res = await fetch('/api/dsmart-price/auto-apply-config', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoApplyHour, autoApplyMinute })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===================== 3. Lịch Sử Thao Tác =====================
function applyDsmartPriceHistoryFilterState() {
  document.getElementById('dsmartPriceHistoryFilterPanel').classList.toggle('hidden', _dsmartPriceHistoryFilterCollapsed);
  const btn = document.getElementById('btnToggleDsmartPriceHistoryFilter');
  if (btn) btn.textContent = _dsmartPriceHistoryFilterCollapsed ? '🔍 Hiện Bộ Lọc' : '➖ Ẩn Bộ Lọc';
}
function toggleDsmartPriceHistoryFilter() { _dsmartPriceHistoryFilterCollapsed = !_dsmartPriceHistoryFilterCollapsed; applyDsmartPriceHistoryFilterState(); }

const DSMART_PRICE_ACTION_LABELS = {
  INSERT: '➕ Thêm giá', UPDATE: '✏️ Sửa giá', DELETE: '🗑️ Xoá giá'
};

// LỖI THẬT đã vá (12/2026, người dùng báo cột "Chi Tiết" hiện nhầm "Tick tay" ở dòng "+ Thêm giá") — Lần 5
// thêm 2 hành động/chế độ MỚI nhưng quên cập nhật 2 hàm dưới đây, khiến rơi vào nhánh mặc định dành cho
// Xoá tay: (1) `INSERT_OVERWRITE` (ghi đè giá do trùng CUST_ID+SKU_ID khi Thêm) — coi CÙNG nhóm với
// `INSERT` để Chi Tiết vẫn hiện đúng tên file/nguồn ghi, badge riêng "♻️ Ghi đè giá" để phân biệt Thêm mới
// thật sự; (2) `mode: 'AUTO_OVERWRITTEN'` (entry mirror CŨ bị tự động đánh dấu Xoá vì có entry khác ghi đè
// cùng cặp — xem routes/dsmartWholesalePrice.js) — ưu tiên hiện NGUYÊN VĂN `h.note` nếu có thay vì đoán
// theo mode, đúng ý nghĩa nhất cho người đọc lịch sử.
function dsmartPriceHistoryActionBadge(h) {
  if (h.action === 'DELETE' && h.mode === 'AUTO') return `<span class="bg-red-50 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">🔁 Tự động xoá hết hạn</span>`;
  if (h.action === 'DELETE' && h.mode === 'AUTO_OVERWRITTEN') return `<span class="bg-amber-50 text-amber-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">♻️ Bị ghi đè tự động</span>`;
  if (h.action === 'DELETE') return `<span class="bg-red-50 text-red-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">🗑️ Xoá giá hết hạn</span>`;
  if (h.action === 'UPDATE') return `<span class="bg-sky-50 text-sky-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">✏️ Sửa giá</span>`;
  if (h.action === 'SKIP_SCHEDULE') return `<span class="bg-gray-100 text-gray-600 text-[10.5px] font-bold px-2 py-0.5 rounded-full">⏭️ Không áp dụng lịch</span>`;
  if (h.action === 'INSERT_OVERWRITE') return `<span class="bg-amber-50 text-amber-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">♻️ Ghi đè giá</span>`;
  return `<span class="bg-indigo-50 text-indigo-700 text-[10.5px] font-bold px-2 py-0.5 rounded-full">${h.mode === 'REUSE' ? '↩️ Dùng lại' : '➕ Thêm giá'}</span>`;
}
function dsmartPriceHistoryDetail(h) {
  if (h.action === 'INSERT' || h.action === 'INSERT_OVERWRITE') return h.sourceFileName ? escapeHtml(h.sourceFileName) : 'Dùng lại từ dòng đã xoá';
  if (h.action === 'UPDATE') return `${Number(h.oldPrice).toLocaleString('vi-VN')} → ${Number(h.newPrice).toLocaleString('vi-VN')}`;
  if (h.note) return escapeHtml(h.note);
  return h.mode === 'AUTO' ? 'Tự động theo giờ đã đặt' : 'Tick tay';
}

// onDsmartPriceHistoryFilterChange() — cùng lý do/khuôn onDsmartPriceEntriesFilterChange() ở trên,
// riêng cho mục "3. Lịch Sử Thao Tác".
function onDsmartPriceHistoryFilterChange() {
  resetListPage('dsmartPriceHistory');
  if (_dsmartPriceLoadFailed.history) return renderDsmartPriceHistory();
  drawDsmartPriceHistory();
}
let _dsmartPriceHistoryItems = [];
async function renderDsmartPriceHistory() {
  try {
    const res = await fetch('/api/dsmart-price/history');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    _dsmartPriceHistoryItems = data.items || [];
    _dsmartPriceLoadFailed.history = false;
  } catch (err) {
    _dsmartPriceLoadFailed.history = true;
    document.getElementById('dsmartPriceHistoryBody').innerHTML = `<tr><td colspan="7" class="p-3 text-center text-red-500">⛔ ${escapeHtml(err.message)}</td></tr>`;
    return;
  }
  drawDsmartPriceHistory();
  dsmartPriceSetLastUpdated('dsmartPriceHistoryLastUpdated');
}
function drawDsmartPriceHistory() {
  const custKw = (document.getElementById('dsmartPriceHistoryFilterCust')?.value || '').trim().toLowerCase();
  const skuKw = (document.getElementById('dsmartPriceHistoryFilterSku')?.value || '').trim().toLowerCase();
  let list = _dsmartPriceHistoryItems;
  if (custKw) list = list.filter(h => h.custId.toLowerCase().includes(custKw));
  if (skuKw) list = list.filter(h => h.skuId.toLowerCase().includes(skuKw));

  // Phân trang (12/2026, theo yêu cầu người dùng) — cùng khuôn renderDsmartPriceEntries() ở trên.
  document.getElementById('paginationContainer_dsmartPriceHistory').innerHTML = buildPaginationBoxHTML('dsmartPriceHistory', 'drawDsmartPriceHistory');
  list = paginateList('dsmartPriceHistory', list, 'drawDsmartPriceHistory', 'dòng lịch sử');

  document.getElementById('dsmartPriceHistoryBody').innerHTML = list.map(h => {
    const canReuse = h.action === 'DELETE';
    const entry = canReuse ? _dsmartPriceEntries.find(e => e.id === h.entryId) : null;
    return `<tr>
      <td class="p-1.5">${h.at ? new Date(h.at).toLocaleString('vi-VN') : ''}</td>
      <td class="p-1.5">${escapeHtml(h.actor || 'Hệ thống (tự động)')}</td>
      <td class="p-1.5">${dsmartPriceHistoryActionBadge(h)}</td>
      <td class="p-1.5">${escapeHtml(h.custId)}</td>
      <td class="p-1.5">${escapeHtml(h.skuId)}</td>
      <td class="p-1.5 text-gray-500">${dsmartPriceHistoryDetail(h)}</td>
      <td class="p-1.5">${canReuse && entry ? `<button type="button" data-op="startDsmartPriceReuse" data-arg0="${h.entryId}" class="bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10.5px] font-bold px-2 py-0.5 rounded">↩️ Dùng Lại</button>` : ''}</td>
    </tr>`;
  }).join('') || `<tr><td colspan="7" class="p-3 text-center text-gray-400 italic">Không có lịch sử nào khớp</td></tr>`;
}

// refreshDsmartPriceHistory() — nút "🔄 Làm Mới" TAY cho mục "3. Lịch Sử Thao Tác" (12/2026, cùng yêu cầu
// người dùng đã nêu ở refreshDsmartPriceEntries() ngay trên — xem chú thích đầy đủ ở đó).
async function refreshDsmartPriceHistory() {
  const btn = document.getElementById('btnDsmartPriceHistoryRefresh');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang tải...'; }
  try {
    await renderDsmartPriceHistory();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔄 Làm Mới'; }
  }
}

// exportDsmartPriceHistoryExcel() — cùng khuôn exportDsmartPriceScheduledExcel()/exportDsmartPriceManagedExcel()
// ở trên, cho mục "3. Lịch Sử Thao Tác" — gọi lại GET /history (collection này không phân trang/giới hạn
// server-side, xem chú thích route) rồi lọc ĐÚNG như renderDsmartPriceHistory() + cắt theo số dòng chọn.
async function exportDsmartPriceHistoryExcel() {
  let items;
  try {
    const res = await fetch('/api/dsmart-price/history');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    items = data.items || [];
  } catch (err) { return alert('⛔ ' + err.message); }
  const custKw = (document.getElementById('dsmartPriceHistoryFilterCust')?.value || '').trim().toLowerCase();
  const skuKw = (document.getElementById('dsmartPriceHistoryFilterSku')?.value || '').trim().toLowerCase();
  let list = items;
  if (custKw) list = list.filter(h => h.custId.toLowerCase().includes(custKw));
  if (skuKw) list = list.filter(h => h.skuId.toLowerCase().includes(skuKw));
  const countSel = document.getElementById('dsmartPriceHistoryExportCount')?.value || 'all';
  const rows = (countSel === 'all' ? list : list.slice(0, Number(countSel))).map(h => ({
    at: h.at ? new Date(h.at).toLocaleString('vi-VN') : '', actor: h.actor || 'Hệ thống (tự động)',
    action: (DSMART_PRICE_ACTION_LABELS[h.action] || h.action || '').replace(/^[^\s]+\s/, ''),
    custId: h.custId, skuId: h.skuId, detail: dsmartPriceHistoryDetail(h).replace(/<[^>]*>/g, '')
  }));
  downloadXlsxFromServer('dsmart_price_history.xlsx', 'Lịch Sử Thao Tác', [
    { key: 'at', header: 'Thời Gian', width: 20 }, { key: 'actor', header: 'Người Thực Hiện', width: 18 }, { key: 'action', header: 'Hành Động', width: 16 },
    { key: 'custId', header: 'Mã Khách B2B', width: 18 }, { key: 'skuId', header: 'Mã Sản Phẩm', width: 18 }, { key: 'detail', header: 'Chi Tiết', width: 30 }
  ], rows);
}

// ===================== Cấu Hình Kết Nối (Admin) — CHỈ CSDL DSmart16 Trung Tâm (12/2026, LẦN 3: tách hẳn
// khỏi "🌐 Cấu Hình API Đối Tác" — xem comment ở #dsmartPriceExternalApiModal) =====================
async function openDsmartPriceConfigModal() {
  try {
    const res = await fetch('/api/dsmart-price/config');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('dsmartPriceCfgHost').value = data.config.host || '';
    document.getElementById('dsmartPriceCfgPort').value = data.config.port || 1433;
    document.getElementById('dsmartPriceCfgDatabase').value = data.config.database || '';
    document.getElementById('dsmartPriceCfgUser').value = data.config.user || '';
    document.getElementById('dsmartPriceCfgPassword').value = '';
    document.getElementById('dsmartPriceCfgPasswordHint').innerText = data.config.hasPassword ? '✅ Đã có mật khẩu lưu sẵn — để trống ô trên nếu không đổi.' : '⚠️ Chưa có mật khẩu nào được lưu.';
    const statusEl = document.getElementById('dsmartPriceCfgTestStatus');
    if (statusEl) { statusEl.className = 'text-xs'; statusEl.innerText = ''; }
    document.getElementById('dsmartPriceConfigModal').classList.remove('hidden');
  } catch (err) { alert('⛔ ' + err.message); }
}
function closeDsmartPriceConfigModal() { document.getElementById('dsmartPriceConfigModal').classList.add('hidden'); }

// ===================== "🌐 Cấu Hình API Đối Tác" (Admin) — modal RIÊNG (12/2026, LẦN 3) =====================
async function openDsmartPriceExternalApiModal() {
  try {
    const res = await fetch('/api/dsmart-price/config');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('dsmartPriceExtApiBaseUrl').value = data.config.externalApiBaseUrl || '';
    document.getElementById('dsmartPriceExtApiKey').value = '';
    document.getElementById('dsmartPriceExtApiKeyHint').innerText = data.config.hasExternalApiKey ? '✅ Đã có API Key lưu sẵn — để trống ô trên nếu không đổi.' : '⚠️ Chưa có API Key nào được lưu.';
    const extApiStatusEl = document.getElementById('dsmartPriceExtApiTestStatus');
    if (extApiStatusEl) { extApiStatusEl.className = 'text-xs'; extApiStatusEl.innerText = ''; }
    document.getElementById('dsmartPriceExternalApiModal').classList.remove('hidden');
  } catch (err) { alert('⛔ ' + err.message); }
}
function closeDsmartPriceExternalApiModal() { document.getElementById('dsmartPriceExternalApiModal').classList.add('hidden'); }

// ===================== "Chế Độ Áp Dụng Giá" — ĐỘC LẬP (12/2026, LẦN 3: tách khỏi cả 2 modal, theo phản
// hồi người dùng "phải có một cái nút nào đấy ở một cấu hình khác để cho phép là tôi kích hoạt chọn API
// hoặc kích hoạt sử dụng cơ sở dữ liệu" — vì CSDL thật ra còn kéo theo cả màn "🏬 Kết Nối Siêu Thị" (~34
// kết nối), không phải chỉ 1 ô cấu hình đơn giản, gộp chung 1 modal với API dễ gây hiểu lầm) =====================
async function loadDsmartPricePriceMode() {
  try {
    const res = await fetch('/api/dsmart-price/config');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    applyDsmartPricePriceModeUI(data.config.priceOperationMode || 'DIRECT_DB');
  } catch (err) { console.error('Không tải được Chế Độ Áp Dụng Giá:', err.message); }
}

// applyDsmartPricePriceModeUI(mode) — chỉ tô đậm nút đang chọn + đổi dòng chú thích, KHÔNG đụng tới bất kỳ
// modal/khối cấu hình nào (2 modal "⚙️ Cấu Hình Kết Nối"/"🌐 Cấu Hình API Đối Tác" luôn cấu hình được bình
// thường, độc lập với việc đang chọn dùng cái nào ở đây).
function applyDsmartPricePriceModeUI(mode) {
  const isApi = mode === 'EXTERNAL_API';
  const btnDb = document.getElementById('btnDsmartPriceModeDb');
  const btnApi = document.getElementById('btnDsmartPriceModeApi');
  const activeClass = ['bg-blue-600', 'text-white'];
  const inactiveClass = ['bg-gray-200', 'text-gray-600'];
  if (btnDb) { btnDb.classList.remove(...activeClass, ...inactiveClass); btnDb.classList.add(...(isApi ? inactiveClass : activeClass)); }
  if (btnApi) { btnApi.classList.remove(...activeClass, ...inactiveClass); btnApi.classList.add(...(isApi ? activeClass : inactiveClass)); }
  const hint = document.getElementById('dsmartPriceModeHint');
  if (hint) {
    hint.innerText = isApi
      ? '🌐 Đang dùng: hệ thống gọi API đối tác để áp/xoá giá — đối tác tự lo đồng bộ xuống mọi siêu thị.'
      : '🖥️ Đang dùng: hệ thống tự nối thẳng SQL Server DSmart16 Trung Tâm + fan-out xuống từng siêu thị (mặc định từ trước giờ).';
  }
}

// setDsmartPricePriceMode(mode) — bấm nút LÀ LƯU NGAY (12/2026, theo yêu cầu người dùng: "chỉ chọn được
// một trong hai... tự cái kia sẽ vô hiệu"), không cần bấm "💾 Lưu Cấu Hình" riêng.
async function setDsmartPricePriceMode(mode) {
  try {
    const res = await fetch('/api/dsmart-price/price-mode', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ priceOperationMode: mode })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    applyDsmartPricePriceModeUI(data.priceOperationMode);
  } catch (err) { alert('⛔ ' + err.message); }
}

// saveDsmartPriceExternalApiConfig() — nút "💾 Lưu Cấu Hình API" trong modal "🌐 Cấu Hình API Đối Tác".
async function saveDsmartPriceExternalApiConfig() {
  const externalApiBaseUrl = document.getElementById('dsmartPriceExtApiBaseUrl').value.trim();
  const externalApiKey = document.getElementById('dsmartPriceExtApiKey').value;
  try {
    const res = await fetch('/api/dsmart-price/external-api-config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalApiBaseUrl, externalApiKey: externalApiKey || null })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('dsmartPriceExtApiKey').value = '';
    document.getElementById('dsmartPriceExtApiKeyHint').innerText = data.config.hasExternalApiKey ? '✅ Đã có API Key lưu sẵn — để trống ô trên nếu không đổi.' : '⚠️ Chưa có API Key nào được lưu.';
    alert('✅ Đã lưu Cấu Hình API đối tác.');
  } catch (err) { alert('⛔ ' + err.message); }
}

// testDsmartPriceExternalApiConnection() — nút "🔌 Kiểm Tra Kết Nối API", dùng ĐÚNG giá trị đang gõ dở
// trên form (CHƯA cần bấm "💾 Lưu Cấu Hình API" trước), cùng khuôn testDsmartPriceConnection() ở trên.
async function testDsmartPriceExternalApiConnection() {
  const externalApiBaseUrl = document.getElementById('dsmartPriceExtApiBaseUrl').value.trim();
  const externalApiKey = document.getElementById('dsmartPriceExtApiKey').value;
  const statusEl = document.getElementById('dsmartPriceExtApiTestStatus');
  const btn = document.getElementById('btnDsmartPriceTestExtApi');
  if (statusEl) { statusEl.className = 'text-xs text-gray-500'; statusEl.innerText = '⏳ Đang kiểm tra kết nối API...'; }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/dsmart-price/external-api-config/test-connection', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ externalApiBaseUrl, externalApiKey: externalApiKey || null })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    if (statusEl) { statusEl.className = 'text-xs text-emerald-600 font-semibold'; statusEl.innerText = `✅ Kết nối thành công (${data.ms}ms)`; }
  } catch (err) {
    if (statusEl) { statusEl.className = 'text-xs text-red-600 font-semibold'; statusEl.innerText = '⛔ ' + err.message; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// testDsmartPriceConnection() — nút "🔌 Kiểm Tra Kết Nối" (12/2026, theo yêu cầu người dùng): dùng ĐÚNG
// giá trị đang gõ dở trên form (CHƯA cần bấm Lưu trước) để admin xác nhận kết nối được tới DSmart16
// Trung Tâm trước khi lưu thật — tránh lưu nhầm cấu hình sai rồi mới phát hiện lúc Thêm Giá Mới thật.
async function testDsmartPriceConnection() {
  const host = document.getElementById('dsmartPriceCfgHost').value.trim();
  const port = Number(document.getElementById('dsmartPriceCfgPort').value) || 1433;
  const database = document.getElementById('dsmartPriceCfgDatabase').value.trim();
  const user = document.getElementById('dsmartPriceCfgUser').value.trim();
  const password = document.getElementById('dsmartPriceCfgPassword').value;
  const statusEl = document.getElementById('dsmartPriceCfgTestStatus');
  const btn = document.getElementById('btnDsmartPriceTestConn');
  if (statusEl) { statusEl.className = 'text-xs text-gray-500'; statusEl.innerText = '⏳ Đang kiểm tra kết nối...'; }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/dsmart-price/config/test-connection', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, database, user, password: password || null })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    if (statusEl) { statusEl.className = 'text-xs text-emerald-600 font-semibold'; statusEl.innerText = `✅ Kết nối thành công (${data.ms}ms)`; }
  } catch (err) {
    if (statusEl) { statusEl.className = 'text-xs text-red-600 font-semibold'; statusEl.innerText = '⛔ ' + err.message; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// testDsmartPriceSkuDefAccess() — nút "🔍 Kiểm Tra Quyền Đọc SKU_DEF" (12/2026, LỖI THẬT PRODUCTION LẦN 4:
// người dùng gửi mã nguồn phần mềm áp giá CŨ cho thấy CSPRICE cần tra thêm Đơn Vị Tính/Hệ Số Quy Đổi/Mã
// Thuế từ bảng dbo.SKU_DEF theo Mã Sản Phẩm — xem lib/dsmartSqlClient.js). SKU_DEF CÙNG CSDL DSmart16
// nhưng KHÁC bảng CSPRICE, cần quyền SELECT RIÊNG — nút này để đội IT tự xác nhận quyền đã đủ TRƯỚC khi
// thử ghi giá thật, dùng ĐÚNG giá trị đang gõ dở trên form, cùng khuôn testDsmartPriceConnection() ở trên.
async function testDsmartPriceSkuDefAccess() {
  const host = document.getElementById('dsmartPriceCfgHost').value.trim();
  const port = Number(document.getElementById('dsmartPriceCfgPort').value) || 1433;
  const database = document.getElementById('dsmartPriceCfgDatabase').value.trim();
  const user = document.getElementById('dsmartPriceCfgUser').value.trim();
  const password = document.getElementById('dsmartPriceCfgPassword').value;
  const statusEl = document.getElementById('dsmartPriceSkuDefAccessStatus');
  const btn = document.getElementById('btnDsmartPriceTestSkuDefAccess');
  if (statusEl) { statusEl.className = 'text-xs text-gray-500'; statusEl.innerText = '⏳ Đang kiểm tra quyền đọc SKU_DEF...'; }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/dsmart-price/config/test-skudef-access', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, database, user, password: password || null })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    if (statusEl) { statusEl.className = 'text-xs text-emerald-600 font-semibold'; statusEl.innerText = `✅ Đọc được SKU_DEF (${data.ms}ms) — tài khoản đã đủ quyền để áp giá.`; }
  } catch (err) {
    if (statusEl) { statusEl.className = 'text-xs text-red-600 font-semibold'; statusEl.innerText = '⛔ ' + err.message; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// testDsmartPriceDealerAccess() — nút "🔍 Kiểm Tra Quyền Đọc DEALER" (12/2026, theo yêu cầu người dùng:
// "Nếu không có thì không cho nhập nữa. Bạn phải kiểm tra chứ" — insertWholesalePrice() giờ bắt buộc tra
// dbo.DEALER để CHẶN CỨNG Mã Khách B2B không hợp lệ/đang bị khoá, xem lib/dsmartSqlClient.js). DEALER
// CÙNG CSDL DSmart16 nhưng KHÁC CSPRICE/SKU_DEF, cần quyền SELECT RIÊNG — cùng khuôn
// testDsmartPriceSkuDefAccess() ở trên.
async function testDsmartPriceDealerAccess() {
  const host = document.getElementById('dsmartPriceCfgHost').value.trim();
  const port = Number(document.getElementById('dsmartPriceCfgPort').value) || 1433;
  const database = document.getElementById('dsmartPriceCfgDatabase').value.trim();
  const user = document.getElementById('dsmartPriceCfgUser').value.trim();
  const password = document.getElementById('dsmartPriceCfgPassword').value;
  const statusEl = document.getElementById('dsmartPriceDealerAccessStatus');
  const btn = document.getElementById('btnDsmartPriceTestDealerAccess');
  if (statusEl) { statusEl.className = 'text-xs text-gray-500'; statusEl.innerText = '⏳ Đang kiểm tra quyền đọc DEALER...'; }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/dsmart-price/config/test-dealer-access', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, database, user, password: password || null })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    if (statusEl) { statusEl.className = 'text-xs text-emerald-600 font-semibold'; statusEl.innerText = `✅ Đọc được DEALER (${data.ms}ms) — tài khoản đã đủ quyền để áp giá.`; }
  } catch (err) {
    if (statusEl) { statusEl.className = 'text-xs text-red-600 font-semibold'; statusEl.innerText = '⛔ ' + err.message; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// inspectDsmartPriceCspriceTable() — nút "🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE" (12/2026, LỖI THẬT
// PRODUCTION đã phát hiện 2 lần liên tiếp: lần 1 giả định "CSPRICE có cột ID tự tăng" SAI (lỗi "Invalid
// column name 'ID'."); lần 2 (ảnh chụp thật kết quả bấm nút này) xác nhận CSPRICE KHÔNG CÓ cột identity
// nào — hệ thống đã vá sang dùng "khoá tự nhiên" nhiều cột (xem lib/dsmartSqlClient.js). Nút này không
// cần bấm trước khi dùng bình thường — chỉ để đội IT/DBA TỰ XEM LẠI cấu trúc cột + mọi PRIMARY KEY/UNIQUE
// INDEX khai báo thật (nếu có) để đối chiếu với khoá tự nhiên hệ thống đang dùng, dùng ĐÚNG giá trị đang
// gõ dở trên form, cùng khuôn testDsmartPriceConnection() ở trên.
async function inspectDsmartPriceCspriceTable() {
  const host = document.getElementById('dsmartPriceCfgHost').value.trim();
  const port = Number(document.getElementById('dsmartPriceCfgPort').value) || 1433;
  const database = document.getElementById('dsmartPriceCfgDatabase').value.trim();
  const user = document.getElementById('dsmartPriceCfgUser').value.trim();
  const password = document.getElementById('dsmartPriceCfgPassword').value;
  const resultEl = document.getElementById('dsmartPriceInspectTableResult');
  const btn = document.getElementById('btnDsmartPriceInspectTable');
  if (resultEl) { resultEl.classList.remove('hidden'); resultEl.innerHTML = '⏳ Đang đọc cấu trúc bảng CSPRICE...'; }
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/dsmart-price/config/inspect-table', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, database, user, password: password || null })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    const naturalKeySet = new Set(data.naturalKeyColumns || []);
    const rows = (data.columns || []).map(c => `<tr class="${naturalKeySet.has(c.name) ? 'bg-emerald-50 font-bold' : ''}">
      <td class="pr-3">${escapeHtml(c.name)}${naturalKeySet.has(c.name) ? ' 🔑' : ''}</td>
      <td class="pr-3 text-gray-500">${escapeHtml(c.dataType)}</td>
      <td class="text-gray-500">${c.nullable ? 'NULL được' : 'NOT NULL'}</td>
    </tr>`).join('');
    // CSPRICE KHÔNG có cột ID tự tăng (identity) — hệ thống dùng "khoá tự nhiên" (naturalKeyColumns, 🔑
    // đánh dấu trong bảng dưới) để khớp đúng 1 dòng khi Sửa/Xoá, xem lib/dsmartSqlClient.js. Nếu CSPRICE có
    // khai báo PRIMARY KEY/UNIQUE INDEX thật (keyIndexes), hiện thêm để đội IT/DBA tự đối chiếu.
    const idNote = data.identityColumn
      ? `<div class="text-emerald-700 font-semibold mb-1">🔑 Cột ID tự tăng (identity) thật: <code>${escapeHtml(data.identityColumn)}</code>.</div>`
      : `<div class="text-amber-700 font-semibold mb-1">ℹ️ CSPRICE KHÔNG có cột ID tự tăng (identity) — hệ thống dùng khoá tự nhiên <code>${escapeHtml((data.naturalKeyColumns || []).join(' + '))}</code> (đánh dấu 🔑 bên dưới) để khớp đúng 1 dòng khi Sửa/Xoá.</div>`;
    const keyIndexes = Array.isArray(data.keyIndexes) ? data.keyIndexes : [];
    const idxNote = keyIndexes.length
      ? `<div class="text-gray-600 mb-1">PRIMARY KEY/UNIQUE INDEX khai báo thật trên CSPRICE: ${keyIndexes.map(idx => `<code>${escapeHtml(idx.name)}${idx.isPrimaryKey ? ' (PK)' : ''} = ${escapeHtml(idx.columns.join(' + '))}</code>`).join(', ')}</div>`
      : `<div class="text-gray-600 mb-1">Không có PRIMARY KEY/UNIQUE INDEX nào khai báo thật trên CSPRICE (bảng dùng ràng buộc duy nhất ở tầng ứng dụng, không khai báo trên CSDL).</div>`;
    if (resultEl) resultEl.innerHTML = `${idNote}${idxNote}<table class="w-full">${rows}</table>`;
  } catch (err) {
    if (resultEl) resultEl.innerHTML = `<span class="text-red-600 font-semibold">⛔ ${escapeHtml(err.message)}</span>`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function saveDsmartPriceConfig() {
  const host = document.getElementById('dsmartPriceCfgHost').value.trim();
  const port = Number(document.getElementById('dsmartPriceCfgPort').value) || 1433;
  const database = document.getElementById('dsmartPriceCfgDatabase').value.trim();
  const user = document.getElementById('dsmartPriceCfgUser').value.trim();
  const password = document.getElementById('dsmartPriceCfgPassword').value;
  if (!host || !database || !user) return alert('⛔ Thiếu Host/Tên CSDL/Tài khoản');
  try {
    const res = await fetch('/api/dsmart-price/config', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, port, database, user, password: password || null })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    alert('✅ Đã lưu Cấu Hình Kết Nối');
    closeDsmartPriceConfigModal();
  } catch (err) { alert('⛔ ' + err.message); }
}
