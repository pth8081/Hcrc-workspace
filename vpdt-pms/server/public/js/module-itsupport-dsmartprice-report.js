// public/js/module-itsupport-dsmartprice-report.js — "📊 Báo Cáo Cài Đặt Giá" (12/2026, theo yêu cầu
// người dùng: "báo cáo cài đặt giá bán buôn thống kê các lần cài giá, bao nhiêu lần cài, số dòng trong
// mỗi lần cài, ai là người cài, thời gian cài... theo tuần, tháng, quý, 6 tháng, 1 năm hoặc theo khoảng
// từ ngày đến ngày") — TÁCH RIÊNG khỏi module-itsupport-dsmartprice.js (đã khá dài) đúng tinh thần CLAUDE.md
// "HTML gọn/tách module mới khi file đã lớn". Nằm CÙNG cụm lazy-load "itsupport-price" (xem
// MODULE_LOAD_GROUPS, core.js) nên luôn có sẵn CÙNG lúc module-itsupport-dsmartprice.js (initDsmartPriceTab()
// gọi initDsmartPriceReport() ở đó).
//
// Nguồn dữ liệu: GET /api/dsmart-price/apply-stats (dashboard tổng hợp) + GET /api/dsmart-price/apply-logs
// (danh sách thô, phục vụ bảng + Xuất Excel) — xem routes/dsmartWholesalePrice.js. Quyền xem = quyền thao
// tác giá hiện có (itSupportPriceWriteDsmart/admin, theo xác nhận người dùng — không tách quyền xem riêng).
//
// "Theo tuần/tháng/quý/6 tháng/năm": hiểu theo khuôn PHỔ BIẾN của dashboard thống kê — "N ngày gần nhất
// tính tới hôm nay" (7/30/90/182/365 ngày), không phải "tháng dương lịch hiện tại" — đơn giản, trực quan,
// luôn có dữ liệu ngay khi mở (không rỗng đầu tháng/đầu quý).
let _dsmartPriceReportPeriod = '7d';
let _dsmartPriceReportRange = null; // { from, to, fromLabel, toLabel } — from/to là chuỗi ISO 8601 UTC

function dsmartPriceReportDateLabel(d) {
  return d.toLocaleDateString('vi-VN');
}

// dsmartPriceReportComputeRange(): biên NGÀY ĐỊA PHƯƠNG (giờ trình duyệt người dùng) — 00:00:00.000 ngày
// bắt đầu tới 23:59:59.999 ngày hôm nay — rồi .toISOString() để gửi lên server dạng UTC chuẩn (xem
// getFilteredApplyLogs()/routes/dsmartWholesalePrice.js — so sánh thẳng chuỗi ISO, không tự đoán múi giờ).
function dsmartPriceReportComputeRange(period) {
  const now = new Date();
  const toDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const daysBack = { '7d': 6, '30d': 29, quarter: 89, half_year: 181, year: 364 }[period];
  if (daysBack == null) return null;
  const fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack, 0, 0, 0, 0);
  return { from: fromDate.toISOString(), to: toDate.toISOString(), fromLabel: dsmartPriceReportDateLabel(fromDate), toLabel: dsmartPriceReportDateLabel(toDate) };
}

async function initDsmartPriceReport() {
  await setDsmartPriceReportPeriod('7d');
}

async function setDsmartPriceReportPeriod(period) {
  _dsmartPriceReportPeriod = period;
  document.querySelectorAll('.dsmart-price-report-period-btn').forEach((btn) => {
    const isActive = btn.id === `btnDsmartPriceReportPeriod_${period}`;
    btn.classList.toggle('bg-teal-700', isActive);
    btn.classList.toggle('text-white', isActive);
    btn.classList.toggle('border-teal-700', isActive);
    btn.classList.toggle('bg-white', !isActive);
    btn.classList.toggle('text-gray-700', !isActive);
  });
  const customWrap = document.getElementById('dsmartPriceReportCustomRangeWrap');
  if (period === 'custom') { customWrap.classList.remove('hidden'); return; } // chờ bấm "Xem" ở applyDsmartPriceReportCustomRange()
  customWrap.classList.add('hidden');
  _dsmartPriceReportRange = dsmartPriceReportComputeRange(period);
  document.getElementById('dsmartPriceReportRangeLabel').textContent = `Từ ${_dsmartPriceReportRange.fromLabel} đến ${_dsmartPriceReportRange.toLabel}`;
  await dsmartPriceReportReload();
}

async function applyDsmartPriceReportCustomRange() {
  const fromVal = document.getElementById('dsmartPriceReportCustomFrom').value;
  const toVal = document.getElementById('dsmartPriceReportCustomTo').value;
  if (!fromVal || !toVal) return alert('⛔ Vui lòng chọn đủ "Từ Ngày" và "Đến Ngày".');
  if (fromVal > toVal) return alert('⛔ "Từ Ngày" phải trước hoặc bằng "Đến Ngày".');
  const fromDate = new Date(fromVal + 'T00:00:00');
  const toDate = new Date(toVal + 'T23:59:59.999');
  _dsmartPriceReportRange = { from: fromDate.toISOString(), to: toDate.toISOString(), fromLabel: dsmartPriceReportDateLabel(fromDate), toLabel: dsmartPriceReportDateLabel(toDate) };
  document.getElementById('dsmartPriceReportRangeLabel').textContent = `Từ ${_dsmartPriceReportRange.fromLabel} đến ${_dsmartPriceReportRange.toLabel}`;
  await dsmartPriceReportReload();
}

async function dsmartPriceReportReload() {
  resetListPage('dsmartPriceReportLogs');
  await Promise.all([loadDsmartPriceReportStats(), loadDsmartPriceReportLogs()]);
  dsmartPriceSetLastUpdated('dsmartPriceReportLastUpdated');
}

// refreshDsmartPriceReport() — nút "🔄 Làm Mới" TAY cho "📊 Báo Cáo Cài Đặt Giá" (12/2026, theo yêu cầu
// người dùng: "trang này cho thêm nút làm mới như các trang khác" — cùng chú thích đầy đủ về việc hệ
// thống CỐ Ý không tự động polling, xem dsmartPriceSetLastUpdated() ở module-itsupport-dsmartprice.js).
// Gọi lại ĐÚNG kỳ đang xem (_dsmartPriceReportRange đã tính sẵn), không reset về mặc định "7 Ngày Qua".
async function refreshDsmartPriceReport() {
  const btn = document.getElementById('btnDsmartPriceReportRefresh');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Đang tải...'; }
  try {
    await dsmartPriceReportReload();
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔄 Làm Mới'; }
  }
}

async function loadDsmartPriceReportStats() {
  const { from, to } = _dsmartPriceReportRange;
  let data;
  try {
    const res = await fetch(`/api/dsmart-price/apply-stats?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
  } catch (err) {
    document.getElementById('dsmartPriceReportStatCards').innerHTML = `<div class="col-span-2 md:col-span-4 text-center text-red-500 text-xs p-2">⛔ ${escapeHtml(err.message)}</div>`;
    document.getElementById('dsmartPriceReportByDayChart').innerHTML = '';
    document.getElementById('dsmartPriceReportByActorChart').innerHTML = '';
    return;
  }
  renderDsmartPriceReportStatCards(data.summary);
  renderDsmartPriceReportByDayChart(data.byDay || []);
  renderDsmartPriceReportByActorChart(data.byActor || []);
}

function dsmartPriceReportStatCardHTML(label, value, colorClass) {
  return `<div class="border rounded p-2 ${colorClass}">
    <div class="text-[10px] text-gray-500">${label}</div>
    <div class="text-lg font-bold text-gray-800">${value}</div>
  </div>`;
}
// Thẻ "Siêu Thị Đã Ghi Nhận Đủ" (12/2026, SỬA lại đúng theo yêu cầu người dùng: "phải là số lượng st trên
// tổng số st cài đặt, ko phải số dòng... tôi cài cho 35 siêu thị mà done hết sẽ là 35/35, nếu chỉ được 30
// thì sẽ là 30/35" — bản đầu lỡ đếm theo LƯỢT-SIÊU-THỊ (dòng × siêu thị, VD 856×34=29104), ra số sai hẳn
// ý nghĩa, đã sửa sang đếm đúng theo SỐ SIÊU THỊ RIÊNG BIỆT, xem recordDsmartPriceApplyLog()/
// routes/dsmartWholesalePrice.js) — chỉ hiện khi có dữ liệu (totalStoreTotal > 0, tránh "0/0" gây hiểu
// nhầm với kỳ không có lượt Ghi nào/toàn dòng LÊN LỊCH chưa áp dụng xuống siêu thị nào); items cũ (ghi
// trước đợt vá này) không có field này, cộng dồn ra 0 — vẫn hiển thị đúng, chỉ là không tính được phần
// lịch sử cũ.
function renderDsmartPriceReportStatCards(summary) {
  const cards = [
    dsmartPriceReportStatCardHTML('Số Lượt "Ghi"', summary.totalBatches.toLocaleString('vi-VN'), 'bg-teal-50 border-teal-200'),
    dsmartPriceReportStatCardHTML('Tổng Số Dòng', summary.totalRows.toLocaleString('vi-VN'), 'bg-sky-50 border-sky-200'),
    dsmartPriceReportStatCardHTML('Dòng Thành Công', summary.totalSuccess.toLocaleString('vi-VN'), 'bg-emerald-50 border-emerald-200'),
    dsmartPriceReportStatCardHTML('Số Người Thực Hiện', summary.distinctActors.toLocaleString('vi-VN'), 'bg-amber-50 border-amber-200')
  ];
  if (summary.totalStoreTotal) {
    const storeNotDone = summary.totalStoreTotal - summary.totalStoreDone;
    cards.push(dsmartPriceReportStatCardHTML(
      'Siêu Thị Đã Ghi Nhận Đủ',
      `${summary.totalStoreDone.toLocaleString('vi-VN')}/${summary.totalStoreTotal.toLocaleString('vi-VN')}`,
      storeNotDone ? 'bg-orange-50 border-orange-200' : 'bg-emerald-50 border-emerald-200'
    ));
  }
  document.getElementById('dsmartPriceReportStatCards').innerHTML = cards.join('');
}

// renderDsmartPriceReportByDayChart()/renderDsmartPriceReportByActorChart() — thanh ngang CSS thuần (hệ
// thống CHƯA có thư viện vẽ biểu đồ nào, theo xác nhận người dùng khi chọn phương án) — width ĐỘNG dùng
// data-style="..." (KHÔNG style="..." nội tuyến, theo đúng khuôn CSP chuẩn của hệ thống, xem CLAUDE.md).
function renderDsmartPriceReportByDayChart(byDay) {
  const el = document.getElementById('dsmartPriceReportByDayChart');
  if (!byDay.length) { el.innerHTML = `<div class="text-[11px] text-gray-400 italic">Không có lượt "Ghi" nào trong kỳ này</div>`; return; }
  const max = Math.max(...byDay.map((d) => d.batches), 1);
  el.innerHTML = byDay.map((d) => `
    <div class="flex items-center gap-2 text-[11px]">
      <div class="w-20 text-gray-500 shrink-0">${dsmartPriceFmtDate(d.date)}</div>
      <div class="flex-1 bg-gray-100 rounded h-4 overflow-hidden">
        <div class="bg-teal-500 h-4 rounded" data-style="width:${Math.max(2, Math.round(d.batches / max * 100))}%"></div>
      </div>
      <div class="w-28 text-gray-700 shrink-0 text-right">${d.batches} lượt · ${d.totalRows} dòng</div>
    </div>`).join('');
}
function renderDsmartPriceReportByActorChart(byActor) {
  const el = document.getElementById('dsmartPriceReportByActorChart');
  if (!byActor.length) { el.innerHTML = `<div class="text-[11px] text-gray-400 italic">Không có lượt "Ghi" nào trong kỳ này</div>`; return; }
  const max = Math.max(...byActor.map((a) => a.batches), 1);
  el.innerHTML = byActor.map((a) => `
    <div class="flex items-center gap-2 text-[11px]">
      <div class="w-28 text-gray-500 shrink-0 truncate" title="${escapeHtml(a.actorName || a.actor)}">${escapeHtml(a.actorName || a.actor)}</div>
      <div class="flex-1 bg-gray-100 rounded h-4 overflow-hidden">
        <div class="bg-indigo-500 h-4 rounded" data-style="width:${Math.max(2, Math.round(a.batches / max * 100))}%"></div>
      </div>
      <div class="w-28 text-gray-700 shrink-0 text-right">${a.batches} lượt · ${a.totalRows} dòng</div>
    </div>`).join('');
}

// loadDsmartPriceReportLogs()/renderDsmartPriceReportLogs() — bảng "Chi Tiết Từng Lượt Ghi", phân trang
// client-side cùng khuôn renderDsmartPriceHistory() (paginateList()/buildPaginationBoxHTML(), core.js).
// _dsmartPriceReportLogsAll giữ NGUYÊN danh sách đã lọc theo kỳ (chưa cắt trang) để Xuất Excel dùng lại,
// không gọi lại API lần 2 khi xuất.
let _dsmartPriceReportLogsAll = [];
async function loadDsmartPriceReportLogs() {
  const { from, to } = _dsmartPriceReportRange;
  try {
    const res = await fetch(`/api/dsmart-price/apply-logs?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
    _dsmartPriceReportLogsAll = data.items || [];
  } catch (err) {
    _dsmartPriceReportLogsAll = [];
    document.getElementById('dsmartPriceReportLogsBody').innerHTML = `<tr><td colspan="9" class="p-3 text-center text-red-500">⛔ ${escapeHtml(err.message)}</td></tr>`;
    return;
  }
  renderDsmartPriceReportLogs();
}
function dsmartPriceReportSourceLabel(sourceAction) {
  if (sourceAction === 'AUTO_RETRY') return '🔄 Tự Đồng Bộ Bổ Sung';
  return sourceAction === 'REUSE' ? '↩️ Dùng Lại' : '📤 Nộp File';
}
// dsmartPriceReportRetryNoteHTML/Text(log) (12/2026, theo yêu cầu người dùng: khi "📡 Hàng Đợi Tự Động
// Thử Lại" sau này đồng bộ bổ sung thành công cho 1 vài siêu thị bị lỗi mạng lúc trước, phải cập nhật lại
// ở Báo Cáo — xem recordDsmartPriceRetrySuccessLog() ở jobs/dsmartRetryStoreFanOutQueue.js) — ghi THÊM 1
// dòng MỚI (sourceAction=AUTO_RETRY, KHÔNG sửa lại số liệu lượt Ghi cũ — lịch sử là nhật ký) nêu rõ đúng
// Mã Khách B2B/Mã Sản Phẩm/siêu thị nào đã tự đồng bộ bổ sung được, ở cột "Ghi Chú" của chính dòng mới đó.
function dsmartPriceReportRetryNoteText(log) {
  if (log.sourceAction !== 'AUTO_RETRY' || !Array.isArray(log.retryItems) || !log.retryItems.length) return '';
  return log.retryItems.map((it) => `${it.custId || ''}/${it.skuId || ''} → ${it.storeCode || ''}`).join(', ');
}
// dsmartPriceReportStoreCellHTML(log) (12/2026, xem chú thích renderDsmartPriceReportStatCards() — cột
// "Siêu Thị" hiện ĐÚNG số siêu thị đã ghi nhận đủ / tổng số siêu thị đã nhắm tới trong lượt Ghi này, VD
// "30/35" — KHÔNG phải số dòng). Items cũ (ghi TRƯỚC đợt vá này, không có storeTotalCount) hiện "—" thay
// vì "0/0" gây hiểu nhầm là "0 siêu thị nào nhận được" (thực ra là KHÔNG CÓ DỮ LIỆU, không phải 0 xong).
function dsmartPriceReportStoreCellHTML(log) {
  if (!log.storeTotalCount) return '<span class="text-gray-300">—</span>';
  const notDone = log.storeTotalCount - (log.storeDoneCount || 0);
  return `<span class="${notDone ? 'text-orange-600 font-bold' : 'text-emerald-700'}">${log.storeDoneCount || 0}/${log.storeTotalCount}</span>`;
}
// dsmartPriceReportFailedRowsCellHTML(log) (12/2026, "📥 Xuất File Lỗi" — theo yêu cầu người dùng: "chỉ ra
// lỗi dòng nào, lỗi mã hàng nào... đẩy ra 1 file để người dùng up lại thôi") — chỉ hiện nút khi lượt Ghi
// này THẬT SỰ có lưu chi tiết dòng lỗi (failedRows, chỉ có ở lượt Ghi MỚI từ v32.7 trở đi — xem
// recordDsmartPriceApplyLog()/routes/dsmartWholesalePrice.js). Lượt KHÔNG có lỗi (failCount=0) hoặc lượt
// CŨ (trước đợt vá này, failedRows rỗng dù failCount>0) đều hiện "—", không gây hiểu nhầm là "bấm được
// nhưng không có gì" — phân biệt rõ 2 trường hợp bằng tooltip.
function dsmartPriceReportFailedRowsCellHTML(log) {
  if (!log.failCount) return '<span class="text-gray-300">—</span>';
  if (!Array.isArray(log.failedRows) || !log.failedRows.length) {
    return '<span class="text-gray-300" title="Lượt Ghi này từ TRƯỚC khi có tính năng xuất file lỗi — không còn lưu lại chi tiết dòng nào lỗi">—</span>';
  }
  return `<button type="button" data-op="downloadDsmartPriceFailedRowsExcel" data-arg0="${log.id}" class="bg-amber-50 border border-amber-300 text-amber-800 text-[10.5px] font-bold px-2 py-0.5 rounded whitespace-nowrap">📥 Xuất File Lỗi</button>`;
}
function renderDsmartPriceReportLogs() {
  document.getElementById('paginationContainer_dsmartPriceReportLogs').innerHTML = buildPaginationBoxHTML('dsmartPriceReportLogs', 'renderDsmartPriceReportLogs');
  const list = paginateList('dsmartPriceReportLogs', _dsmartPriceReportLogsAll, 'renderDsmartPriceReportLogs', 'lượt Ghi');
  document.getElementById('dsmartPriceReportLogsBody').innerHTML = list.map((log) => `
    <tr>
      <td class="p-1.5">${log.at ? new Date(log.at).toLocaleString('vi-VN') : ''}</td>
      <td class="p-1.5">${escapeHtml(log.actorName || log.actor || '')}</td>
      <td class="p-1.5">${dsmartPriceReportSourceLabel(log.sourceAction)}${log.sourceFileName ? ' — ' + escapeHtml(log.sourceFileName) : ''}</td>
      <td class="p-1.5 text-right">${log.totalRows}</td>
      <td class="p-1.5 text-right text-emerald-700 font-bold">${log.successCount}</td>
      <td class="p-1.5 text-right ${log.failCount ? 'text-red-600 font-bold' : 'text-gray-400'}">${log.failCount}</td>
      <td class="p-1.5 text-right">${dsmartPriceReportStoreCellHTML(log)}</td>
      <td class="p-1.5 text-gray-500">${log.interrupted ? '⚠️ Dừng giữa chừng (lỗi ở 1 lượt sau)' : ''}${log.overwriteCount ? ` · ${log.overwriteCount} ghi đè` : ''}${log.scheduledCount ? ` · ${log.scheduledCount} lên lịch` : ''}${dsmartPriceReportRetryNoteText(log) ? ' · ' + escapeHtml(dsmartPriceReportRetryNoteText(log)) : ''}</td>
      <td class="p-1.5">${dsmartPriceReportFailedRowsCellHTML(log)}</td>
    </tr>`).join('') || `<tr><td colspan="9" class="p-3 text-center text-gray-400 italic">Không có lượt "Ghi" nào trong kỳ đang xem</td></tr>`;
}

// downloadDsmartPriceFailedRowsExcel(logId) — tái dùng NGUYÊN _dsmartPriceReportLogsAll đã tải (không
// gọi lại API), xuất ĐÚNG khuôn 5 cột file nhập gốc (EXPECTED_HEADERS, lib/dsmartWholesalePriceFileParser.js)
// + thêm cột "Lý Do Lỗi" tham khảo (parser chỉ dò cột theo TÊN, cột thừa không ảnh hưởng gì khi tải lại
// thẳng file này lên "📤 Nộp File") — người dùng chỉ cần sửa đúng dòng/mã hàng bị lỗi rồi tải lại NGUYÊN
// file này, không cần dò lại cả file gốc hàng trăm/nghìn dòng.
function downloadDsmartPriceFailedRowsExcel(logId) {
  const log = _dsmartPriceReportLogsAll.find((l) => String(l.id) === String(logId));
  if (!log || !Array.isArray(log.failedRows) || !log.failedRows.length) {
    return alert('⛔ Lượt Ghi này không có dữ liệu chi tiết dòng lỗi để xuất.');
  }
  const rows = log.failedRows.map((r) => ({
    custId: r.custId || '', skuId: r.skuId || '',
    price: Number.isFinite(r.price) ? r.price : '',
    frDate: r.frDate || '', toDate: r.toDate || '',
    error: r.error || ''
  }));
  downloadXlsxFromServer('dsmart_price_dong_loi.xlsx', 'Dòng Lỗi', [
    { key: 'custId', header: 'Mã Khách B2B', width: 18 }, { key: 'skuId', header: 'Mã sản phẩm', width: 16 },
    { key: 'price', header: 'Giá sản phẩm', width: 14 }, { key: 'frDate', header: 'Ngày bắt đầu', width: 14 },
    { key: 'toDate', header: 'Ngày kết thúc', width: 14 },
    { key: 'error', header: 'Lý Do Lỗi (chỉ để tham khảo, có thể xoá — hệ thống chỉ đọc đúng 5 cột đầu khi up lại)', width: 50 }
  ], rows);
}

// exportDsmartPriceReportLogsExcel() (12/2026, theo yêu cầu người dùng — chọn số dòng xuất hoặc Tất Cả)
// — dùng NGUYÊN _dsmartPriceReportLogsAll (đã lọc đúng theo kỳ đang chọn, mới nhất trước), không gọi lại
// API. "Tất Cả" ở đây nghĩa là TOÀN BỘ lượt Ghi trong kỳ đang xem (đổi kỳ rộng hơn — VD "1 Năm Qua" —
// trước khi xuất nếu muốn xuất nhiều hơn).
function exportDsmartPriceReportLogsExcel() {
  const countSel = document.getElementById('dsmartPriceReportExportCount')?.value || 'all';
  const source = countSel === 'all' ? _dsmartPriceReportLogsAll : _dsmartPriceReportLogsAll.slice(0, Number(countSel));
  const rows = source.map((log) => ({
    at: log.at ? new Date(log.at).toLocaleString('vi-VN') : '', actor: log.actorName || log.actor || '',
    source: dsmartPriceReportSourceLabel(log.sourceAction) + (log.sourceFileName ? ` — ${log.sourceFileName}` : ''),
    totalRows: log.totalRows, successCount: log.successCount, failCount: log.failCount,
    storeResult: log.storeTotalCount ? `${log.storeDoneCount || 0}/${log.storeTotalCount}` : '',
    note: [log.interrupted ? 'Dừng giữa chừng' : '', log.overwriteCount ? `${log.overwriteCount} ghi đè` : '', log.scheduledCount ? `${log.scheduledCount} lên lịch` : '', dsmartPriceReportRetryNoteText(log)].filter(Boolean).join(', ')
  }));
  downloadXlsxFromServer('dsmart_price_apply_report.xlsx', 'Báo Cáo Cài Đặt Giá', [
    { key: 'at', header: 'Thời Gian', width: 20 }, { key: 'actor', header: 'Người Thực Hiện', width: 18 }, { key: 'source', header: 'Nguồn', width: 24 },
    { key: 'totalRows', header: 'Tổng Dòng', width: 12 }, { key: 'successCount', header: 'Thành Công', width: 12 }, { key: 'failCount', header: 'Lỗi', width: 10 },
    { key: 'storeResult', header: 'Siêu Thị (Đã Xong/Tổng)', width: 20 },
    { key: 'note', header: 'Ghi Chú', width: 30 }
  ], rows);
}
