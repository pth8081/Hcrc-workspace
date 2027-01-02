// module-luong.js — Nhân Sự > Lương (Module Lương, xem lib/payroll.js đầu file phía server cho toàn bộ
// điều chỉnh so với tài liệu gốc). Đi qua route RIÊNG /api/payroll/* (KHÔNG qua GET /api/data chung —
// payslips ẩn hoàn toàn khỏi route đó với người không có hrPayrollManage/hrPayrollApprove, xem
// lib/recordViewScope.js) — module này tự fetch trực tiếp, KHÔNG dùng DB.payslips cho tab "Của Tôi"
// (route /my-payslips* tự suy employeeCode từ session, IDOR-safe). DB.payrollPeriods VẪN dùng được cho
// tab "Quản Lý" (đã sync sẵn qua GET /api/data cho đúng người có quyền xem, xem filterPayrollPeriodsForUser).
let hrpActiveView = 'SELF';
let hrpMyPayslipsCache = [];
let hrpCurrentPayslipView = null; // { payslip, period } đang mở trong hrpPayslipViewModal
let hrpCurrentPeriodDetail = null; // periodId đang mở trong hrpPeriodDetailModal
let hrpRateConfigCache = null;

const HRP_STATUS_LABELS = {
  DRAFT: '📝 Nháp', PENDING_APPROVAL: '⏳ Chờ Duyệt', APPROVED: '✅ Đã Duyệt',
  FINALIZED: '🔒 Đã Chốt', PUBLISHED: '📢 Đã Công Bố'
};

async function hrpApiCall(method, path, body) {
  const stamp = hrPinStamp();
  const res = await fetch(path, {
    method, credentials: 'include',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw hrPinLockedError(res, data, stamp) || new Error(data.error || `Lỗi máy chủ (HTTP ${res.status})`);
  return data;
}

function fmtMoney(n) {
  return Math.round(Number(n) || 0).toLocaleString('vi-VN') + 'đ';
}

// PHÁT HIỆN theo yêu cầu người dùng (10/2026): Lương là dữ liệu nhạy cảm — admin KHÔNG còn tự động
// bypass, phải có riêng hrPayrollManage/hrPayrollApprove (mirror đúng lib/payroll.js — đã bỏ nhánh admin).
function renderHrPayrollModule() {
  const canManage = !!currentUser?.perms?.hrPayrollManage;
  const canApprove = !!currentUser?.perms?.hrPayrollApprove;
  // Mục 0 (10/2026): AND thêm checkbox hrPayrollSelf/hrPayrollManageTab.
  const canSelfView = hasModuleAccess(currentUser, 'hrPayrollSelf');
  const canManageView = hasModuleAccess(currentUser, 'hrPayrollManageTab') && (canManage || canApprove);
  document.getElementById('btnHrpViewSelf').classList.toggle('hidden', !canSelfView);
  document.getElementById('btnHrpViewManage').classList.toggle('hidden', !canManageView);
  document.getElementById('btnHrpViewKpi').classList.toggle('hidden', !canManageView);
  document.getElementById('btnHrpViewAllow').classList.toggle('hidden', !canManageView);
  document.getElementById('btnHrpCreatePeriod').classList.toggle('hidden', !canManage);
  document.getElementById('btnHrpRateConfig').classList.toggle('hidden', !(canManage || canApprove));
  const hrpViewOrder = [['SELF', canSelfView], ['MANAGE', canManageView], ['KPI', canManageView], ['ALLOW', canManageView]];
  const curHrpView = hrpViewOrder.find(([v]) => v === hrpActiveView);
  if (!curHrpView || !curHrpView[1]) {
    const fallback = hrpViewOrder.find(([, ok]) => ok);
    hrpActiveView = fallback ? fallback[0] : hrpActiveView;
  }
  setHrPayrollView(hrpActiveView);
}

// LỖI ĐÃ VÁ (10/2026): hàm này KHÔNG được tự ý tin tham số `view` — phải tự kiểm tra lại quyền Mục 0 +
// hrPayrollManage/hrPayrollApprove NGAY TẠI ĐÂY (mirror renderHrPayrollModule), vì đây là hàm switcher
// thật sự được gọi trực tiếp từ data-op (bỏ qua wrapper render) — cùng lớp lỗi với setHrAttendanceView()
// đã vá trước đó. Không tự validate ở đây từng để lộ dữ liệu lương toàn công ty cho bất kỳ ai gọi thẳng
// setHrPayrollView('MANAGE') (vd qua console), kể cả khi nút đã bị ẩn.
function setHrPayrollView(view) {
  const canManage = !!currentUser?.perms?.hrPayrollManage;
  const canApprove = !!currentUser?.perms?.hrPayrollApprove;
  const canSelfView = hasModuleAccess(currentUser, 'hrPayrollSelf');
  const canManageView = hasModuleAccess(currentUser, 'hrPayrollManageTab') && (canManage || canApprove);
  if (['MANAGE', 'KPI', 'ALLOW'].includes(view) && !canManageView) view = canSelfView ? 'SELF' : null;
  if (view === 'SELF' && !canSelfView) view = canManageView ? 'MANAGE' : null;
  if (!view) {
    hrpActiveView = view;
    document.getElementById('btnHrpViewSelf').classList.add('hidden');
    document.getElementById('btnHrpViewManage').classList.add('hidden');
    document.getElementById('hrpViewSelf').classList.add('hidden');
    document.getElementById('hrpViewManage').classList.add('hidden');
    document.getElementById('btnHrpViewKpi').classList.add('hidden');
    document.getElementById('hrpViewKpi').classList.add('hidden');
    document.getElementById('btnHrpViewAllow').classList.add('hidden');
    document.getElementById('hrpViewAllow').classList.add('hidden');
    return;
  }
  hrpActiveView = view;
  document.getElementById('btnHrpViewSelf').classList.toggle('bg-emerald-600', view === 'SELF');
  document.getElementById('btnHrpViewSelf').classList.toggle('text-white', view === 'SELF');
  document.getElementById('btnHrpViewManage').classList.toggle('bg-emerald-600', view === 'MANAGE');
  document.getElementById('btnHrpViewManage').classList.toggle('text-white', view === 'MANAGE');
  document.getElementById('hrpViewSelf').classList.toggle('hidden', view !== 'SELF');
  document.getElementById('hrpViewManage').classList.toggle('hidden', view !== 'MANAGE');
  document.getElementById('btnHrpViewKpi').classList.toggle('bg-emerald-600', view === 'KPI');
  document.getElementById('btnHrpViewKpi').classList.toggle('text-white', view === 'KPI');
  document.getElementById('hrpViewKpi').classList.toggle('hidden', view !== 'KPI');
  document.getElementById('btnHrpViewAllow').classList.toggle('bg-emerald-600', view === 'ALLOW');
  document.getElementById('btnHrpViewAllow').classList.toggle('text-white', view === 'ALLOW');
  document.getElementById('hrpViewAllow').classList.toggle('hidden', view !== 'ALLOW');
  if (view === 'SELF') loadHrpMyPayslips();
  else if (view === 'KPI') return loadHrpKpiConfig();
  else if (view === 'ALLOW') return loadHrpAllowance();
  else { if (hrpKpiView?.user !== currentUser.username) hrpKpiView = null; showHrpKpiPanel(!!hrpKpiView); renderHrpPeriodsTable(); }
}

// ===== "Phiếu Lương Của Tôi" =====
// Khoá mã PIN cá nhân (core-hrpin.js): xoá số lương khỏi trang.
function wipeHrpMyPayslips() {
  hrpMyPayslipsCache = []; hrpCurrentPayslipView = null; document.getElementById('hrpSelfTableBody').innerHTML = ''; document.getElementById('hrpPvContent').innerHTML = ''; closeHrpPayslipViewModal();
}
async function loadHrpMyPayslips() {
  if (!(await ensureHrPin('hrpViewSelf', 'Phiếu lương của tôi', loadHrpMyPayslips, wipeHrpMyPayslips))) return;
  const epoch = hrPin.epoch, tbody = document.getElementById('hrpSelfTableBody');
  try {
    const data = await hrpApiCall('GET', '/api/payroll/my-payslips');
    if (epoch !== hrPin.epoch) return; // đã khoá trong lúc chờ
    hrpMyPayslipsCache = data.payslips || [];
    document.getElementById('hrpSelfNoProfile').classList.add('hidden');
    document.getElementById('hrpSelfEmpty').classList.toggle('hidden', hrpMyPayslipsCache.length > 0);
    tbody.innerHTML = hrpMyPayslipsCache.map(p => `
      <tr class="border-b hover:bg-gray-50">
        <td class="p-2">${hrpMonthLabel(p)}${p.employeeCode ? `<span class="block text-gray-600">Mã ${escapeHtml(p.employeeCode)}</span>` : ''}</td>
        <td class="p-2 text-right font-bold">${fmtMoney(p.netPay)}${hrpIsMonth13(p) ? '<span class="block font-normal text-gray-600">trước thuế TNCN</span>' : ''}</td>
        <td class="p-2 text-center">${p.viewedByEmployeeAt ? '✅' : '🆕'}</td>
        <td class="p-2 text-right"><button type="button" data-op="openHrpPayslipViewModal" data-arg0="${p.periodId}" data-arg1="${escapeHtml(p.employeeCode || '')}" class="bg-blue-600 text-white px-2 py-1 rounded text-[11px] hover:bg-blue-700">Xem</button></td>
      </tr>
    `).join('');
  } catch (err) {
    if (err.code === 'HR_PIN' || epoch !== hrPin.epoch) return;
    if (/hồ sơ nhân sự/i.test(err.message)) {
      document.getElementById('hrpSelfNoProfile').classList.remove('hidden');
      document.getElementById('hrpSelfEmpty').classList.add('hidden');
      tbody.innerHTML = '';
    } else {
      alert('⛔ ' + err.message);
    }
  }
}

async function openHrpPayslipViewModal(periodId, code) {
  if (!(await ensureHrPin('hrpViewSelf', 'Phiếu lương của tôi', async () => { await loadHrpMyPayslips(); await openHrpPayslipViewModal(periodId, code); }, wipeHrpMyPayslips))) return;
  const epoch = hrPin.epoch;
  try {
    const data = await hrpApiCall('GET', `/api/payroll/my-payslips/${periodId}${code ? `?code=${encodeURIComponent(code)}` : ''}`);
    if (epoch !== hrPin.epoch) return;
    hrpCurrentPayslipView = data;
    const { payslip, period } = data;
    document.getElementById('hrpPvTitle').textContent = `${payslip.bonus13 ? '🎁' : 'Phiếu Lương —'} ${period.periodName}`;
    const incomeRows = (payslip.details || []).filter(d => d.componentCode && !['SOCIAL_INSURANCE', 'HEALTH_INSURANCE', 'UNEMPLOYMENT_INSURANCE', 'PERSONAL_INCOME_TAX', 'ADVANCE_DEDUCT', 'PENALTY_DEDUCT', 'UNPAID_LEAVE_DEDUCT', 'KPI_DEDUCT'].includes(d.componentCode));
    const deductionRows = (payslip.details || []).filter(d => ['SOCIAL_INSURANCE', 'HEALTH_INSURANCE', 'UNEMPLOYMENT_INSURANCE', 'PERSONAL_INCOME_TAX', 'ADVANCE_DEDUCT', 'PENALTY_DEDUCT', 'UNPAID_LEAVE_DEDUCT', 'KPI_DEDUCT'].includes(d.componentCode));
    // LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Trung bình): màn nhân viên TỰ XEM
    // trước đây chỉ hiện Nhãn + Số tiền, BỎ HẲN `note` của dòng điều chỉnh tay — trong khi màn kế toán
    // (openHrpAdjustDetailModal() bên dưới) vẫn hiện đủ "Nhãn — ghi chú". Nhân viên bị trừ tiền (khấu
    // trừ tạm ứng/phạt) hoặc được cộng thưởng mà KHÔNG thấy lý do kế toán đã ghi rõ ngay trên chính dòng
    // đó. Hiển thị đúng khuôn màn kế toán (escapeHtml() cho cả 2 phần).
    const rowHtml = (label, amount, note) => `<div class="flex justify-between py-1 border-b text-xs"><span>${escapeHtml(label)}${note ? ' — ' + escapeHtml(note) : ''}</span><span>${fmtMoney(amount)}</span></div>`;
    document.getElementById('hrpPvContent').innerHTML = `
      ${payslip.bonus13 ? '' : `<div class="text-xs text-gray-500 mb-2">${payslip.work ? 'Tổng công' : 'Ngày công thực tế'}: ${Number(payslip.workDays).toLocaleString('vi-VN')}/${Number(payslip.standardDays).toLocaleString('vi-VN')}</div>`}
      ${hrpPayslipKpiBox(payslip)}
      <div class="font-bold text-xs text-gray-700 mt-2 mb-1">Thu Nhập</div>
      ${incomeRows.map(d => rowHtml(HRP_COMPONENT_LABELS[d.componentCode] || d.componentCode, d.amount, d.note)).join('') || '<p class="text-[11px] text-gray-400">Không có dòng thu nhập.</p>'}
      <div class="font-bold text-xs text-gray-700 mt-3 mb-1">Khấu Trừ</div>
      ${deductionRows.map(d => rowHtml(HRP_COMPONENT_LABELS[d.componentCode] || d.componentCode, d.amount, d.note)).join('') || '<p class="text-[11px] text-gray-400">Không có dòng khấu trừ.</p>'}
      <div class="flex justify-between py-2 mt-2 border-t-2 border-gray-800 font-bold text-sm"><span>${payslip.bonus13 ? 'Tổng cộng (trước thuế TNCN)' : 'Thực Lĩnh'}</span><span>${fmtMoney(payslip.netPay)}</span></div>
    `;
    document.getElementById('hrpPayslipViewModal').classList.remove('hidden');
  } catch (err) { if (err.code !== 'HR_PIN' && epoch === hrPin.epoch) alert('⛔ ' + err.message); }
}
function closeHrpPayslipViewModal() { document.getElementById('hrpPayslipViewModal').classList.add('hidden'); }

async function exportHrpPayslipPdf() {
  if (!hrpCurrentPayslipView) return;
  try {
    await Promise.all([loadVendorScript('/vendor/html2canvas/html2canvas.min.js'), loadVendorScript('/vendor/jspdf/jspdf.umd.min.js')]);
    const content = document.getElementById('hrpPvContent');
    const canvas = await window.html2canvas(content, { backgroundColor: '#ffffff', scale: 2, useCORS: true, logging: false });
    const { jsPDF } = window.jspdf;
    const pageW = 595, margin = 30;
    const imgW = pageW - margin * 2;
    const imgH = (canvas.height * imgW) / canvas.width;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'px', format: [pageW, imgH + margin * 2 + 40] });
    doc.setFontSize(12);
    doc.text(document.getElementById('hrpPvTitle').textContent, margin, margin);
    doc.addImage(canvas.toDataURL('image/png'), 'PNG', margin, margin + 20, imgW, imgH);
    doc.save(`PhieuLuong_${hrpCurrentPayslipView.period.periodMonth}_${hrpCurrentPayslipView.period.periodYear}.pdf`);
  } catch (err) { alert('⛔ Không xuất được PDF: ' + err.message); }
}

const HRP_COMPONENT_LABELS = {
  BASIC_SALARY: 'Lương cơ bản', ALLOWANCE_LUNCH: 'Phụ cấp ăn trưa', ALLOWANCE_PHONE: 'Phụ cấp điện thoại',
  ALLOWANCE_POSITION: 'Phụ cấp chức vụ', ALLOWANCE_NIGHT_SHIFT: 'Phụ cấp ca đêm', ALLOWANCE_HOLIDAY: 'Phụ cấp ngày lễ',
  OT_150: 'Làm thêm giờ 150%', OT_200: 'Làm thêm giờ 200%', OT_300: 'Làm thêm giờ 300%', HOLIDAY_SHIFT: 'Làm ca ngày lễ',
  KPI_BONUS: 'Thưởng KPI', BONUS_OTHER: 'Thưởng khác', SOCIAL_INSURANCE: 'BHXH', HEALTH_INSURANCE: 'BHYT',
  UNEMPLOYMENT_INSURANCE: 'BHTN', PERSONAL_INCOME_TAX: 'Thuế TNCN', ADVANCE_DEDUCT: 'Khấu trừ tạm ứng',
  PENALTY_DEDUCT: 'Khấu trừ phạt', UNPAID_LEAVE_DEDUCT: 'Trừ công thiếu, nghỉ không lương',
  KPI_DEDUCT: 'Trừ theo KPI', BONUS_13: 'Thưởng tháng 13',
  ALW_RESPONSIBILITY: 'Phụ cấp trách nhiệm', ALW_CONCURRENT: 'Phụ cấp kiêm nhiệm', ALW_HAZARD: 'Phụ cấp độc hại nặng nhọc', ALW_LUNCH: 'Phụ cấp ăn trưa (hợp đồng)',
  ALW_TRANSPORT: 'Hỗ trợ đi lại', ALW_PHONE: 'Hỗ trợ điện thoại (hợp đồng)', ALW_OTHER: 'Phụ cấp, hỗ trợ khác'
};
const HRP_MANUAL_COMPONENTS = ['ALLOWANCE_LUNCH', 'ALLOWANCE_PHONE', 'ALLOWANCE_POSITION', 'ALLOWANCE_NIGHT_SHIFT', 'ALLOWANCE_HOLIDAY', 'KPI_BONUS', 'BONUS_OTHER', 'ADVANCE_DEDUCT', 'PENALTY_DEDUCT'];

// ===== "Quản Lý Kỳ Lương" =====
function getHrpPeriodList() { return (DB.payrollPeriods || []).slice().sort((a, b) => (b.periodYear - a.periodYear) || (b.periodMonth - a.periodMonth)); }

function hrpApplyPeriodUpdate(item) {
  DB.payrollPeriods = DB.payrollPeriods || [];
  const idx = DB.payrollPeriods.findIndex(p => p.id === item.id);
  if (idx >= 0) DB.payrollPeriods[idx] = item; else DB.payrollPeriods.unshift(item);
  if (hrpCurrentPeriodDetail === item.id && !document.getElementById('hrpPeriodDetailModal').classList.contains('hidden')) openHrpPeriodDetailModal(item.id); // bấm nút ngay trong cửa sổ Chi Tiết: làm mới trạng thái, cảnh báo, bảng số
}

function hrpPeriodActionButtons(p) {
  const canManage = !!currentUser?.perms?.hrPayrollManage;
  const canApprove = !!currentUser?.perms?.hrPayrollApprove;
  const btns = [`<button type="button" data-op="openHrpPeriodDetailModal" data-arg0="${p.id}" class="bg-blue-600 text-white px-2 py-1 rounded text-[11px] hover:bg-blue-700">Chi Tiết</button>`];
  btns.push(`<button type="button" data-op="openHrpKpiPanel" data-arg0="${p.id}" class="bg-teal-600 text-white px-2 py-1 rounded text-[11px] hover:bg-teal-700">🏆 Xem KPI</button>`);
  if (p.payByWork) btns.push(`<button type="button" data-op="openHrpWork" data-arg0="${p.id}" class="${p.status === 'DRAFT' && !p.workConfirm ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'border border-gray-300 bg-white hover:bg-gray-50'} px-2 py-1 rounded text-[11px] font-bold">🧾 Rà Soát Công</button>`); // kỳ tạo từ v34.02: xác nhận công rồi mới tính lương
  if (p.employeeCount > 0 && !hrpIsMonth13(p)) btns.push(`<button type="button" data-op="openHrpSheet" data-arg0="${p.id}" class="bg-blue-600 text-white px-2 py-1 rounded text-[11px] font-bold hover:bg-blue-700">📊 Bảng Lương</button>`);
  if (canManage && p.status === 'DRAFT' && !(p.payByWork && !p.workConfirm)) btns.push(`<button type="button" data-op="hrpCalculate" data-arg0="${p.id}" class="bg-emerald-600 text-white px-2 py-1 rounded text-[11px] hover:bg-emerald-700">${hrpIsMonth13(p) ? 'Tính Thưởng' : p.payByWork ? 'Tính Lại' : 'Tính Lương'}</button>`);
  // LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): kỳ tạo nhầm (sai tháng/năm/tên) trước đây không có
  // cách nào xoá — CHỈ hiện khi còn Nháp và CHƯA từng tính lương (khớp assertCanDeletePeriod() server).
  if (canManage && p.status === 'DRAFT' && !p.employeeCount) btns.push(`<button type="button" data-op="hrpDeletePeriod" data-arg0="${p.id}" class="bg-red-100 text-red-700 px-2 py-1 rounded text-[11px] font-bold hover:bg-red-200">🗑️ Xoá</button>`);
  if (canManage && p.status === 'DRAFT' && p.employeeCount > 0) btns.push(`<button type="button" data-op="hrpSubmit" data-arg0="${p.id}" class="bg-indigo-600 text-white px-2 py-1 rounded text-[11px] hover:bg-indigo-700">Gửi Duyệt</button>`);
  if (canApprove && p.status === 'PENDING_APPROVAL') btns.push(`<button type="button" data-op="hrpApprove" data-arg0="${p.id}" class="bg-emerald-600 text-white px-2 py-1 rounded text-[11px] hover:bg-emerald-700">✅ Duyệt</button>`);
  if (canApprove && p.status === 'PENDING_APPROVAL') btns.push(`<button type="button" data-op="hrpReject" data-arg0="${p.id}" class="bg-red-600 text-white px-2 py-1 rounded text-[11px] hover:bg-red-700">Từ Chối</button>`);
  if ((canManage || canApprove) && p.status === 'APPROVED') btns.push(`<button type="button" data-op="hrpFinalize" data-arg0="${p.id}" class="bg-gray-700 text-white px-2 py-1 rounded text-[11px] hover:bg-gray-800">Chốt</button>`);
  if ((canManage || canApprove) && p.status === 'FINALIZED') btns.push(`<button type="button" data-op="hrpPublish" data-arg0="${p.id}" class="bg-purple-600 text-white px-2 py-1 rounded text-[11px] hover:bg-purple-700">Công Bố</button>`);
  if (canManage && ['FINALIZED', 'PUBLISHED'].includes(p.status)) btns.push(`<button type="button" data-op="openHrpReopenModal" data-arg0="${p.id}" class="bg-amber-600 text-white px-2 py-1 rounded text-[11px] hover:bg-amber-700">Mở Lại</button>`);
  return btns.join(' ');
}

function renderHrpPeriodsTable() {
  const list = getHrpPeriodList();
  const tbody = document.getElementById('hrpPeriodsTableBody');
  document.getElementById('hrpPeriodsEmpty').classList.toggle('hidden', list.length > 0);
  tbody.innerHTML = list.map(p => `
    <tr class="border-b hover:bg-gray-50">
      <td class="p-2">${escapeHtml(p.periodName)}</td>
      <td class="p-2 text-center">${HRP_STATUS_LABELS[p.status] || p.status}</td>
      <td class="p-2 text-right">${p.employeeCount || 0}</td>
      <td class="p-2 text-right">${fmtMoney(p.totalNet)}</td>
      <td class="p-2 text-right whitespace-nowrap">${hrpPeriodActionButtons(p)}</td>
    </tr>
  `).join('');
}

function toggleHrpCreatePeriodForm() {
  const form = document.getElementById('hrpCreatePeriodForm');
  form.classList.toggle('hidden');
  if (!form.classList.contains('hidden')) {
    const now = new Date();
    document.getElementById('hrpNewMonth').value = String(now.getMonth() + 1);
    document.getElementById('hrpNewYear').value = String(now.getFullYear());
    document.getElementById('hrpNewName').value = '';
  }
}

async function submitHrpCreatePeriod(e) {
  e.preventDefault();
  try {
    const payload = {
      periodMonth: Number(document.getElementById('hrpNewMonth').value),
      periodYear: Number(document.getElementById('hrpNewYear').value),
      periodName: document.getElementById('hrpNewName').value.trim() || undefined
    };
    const result = await callCreateAction('payrollPeriods', payload);
    hrpApplyPeriodUpdate(result.item);
    document.getElementById('hrpCreatePeriodForm').classList.add('hidden');
    renderHrpPeriodsTable();
  } catch (err) { alert('⛔ ' + err.message); }
}

// Câu báo sau khi tính lương, dùng cả ở module-luong-bang.js.
function hrpCalcMessage(result) {
  let msg = `✅ Đã tính ${hrpIsMonth13(result.item) ? 'thưởng' : 'lương'} cho ${result.item.employeeCount} nhân viên.`;
  if (result.kpiOn) msg += result.kpiMissing ? `\n⚠️ Đã trừ theo KPI, riêng ${result.kpiMissing} người chưa có KPI nên chưa trừ.` : '\nĐã trừ theo KPI.';
  if (result.allowanceDoubled?.length) msg += `\n⚠️ ${result.allowanceDoubled.length} người vừa có phụ cấp tự tính theo hợp đồng, vừa có phụ cấp cùng loại nhập tay, có thể trả hai lần: ${result.allowanceDoubled.slice(0, 20).join(', ')}${result.allowanceDoubled.length > 20 ? '...' : ''}. Bỏ dòng nhập tay ở Điều Chỉnh nếu trùng.`;
  if (result.lowInsured?.length) msg += `\n⚠️ ${result.lowInsured.length} người có "Mức lương đóng BHXH" trên hợp đồng thấp hơn lương cơ bản, kiểm tra xem có quên sửa sau khi tăng lương không: ${result.lowInsured.slice(0, 20).join(', ')}${result.lowInsured.length > 20 ? '...' : ''}.`;
  if (result.longLeave?.length) msg += `\n⚠️ ${result.longLeave.length} người đang "Nghỉ dài hạn" vẫn được tính lương, cần kiểm tra trước khi gửi duyệt:\n${hrpLongLeaveLines(result.longLeave)}`;
  if (result.skipped?.length) msg += `\n⚠️ Bỏ qua ${result.skipped.length} người:\n` + result.skipped.slice(0, 30).map(s => `- ${s.employeeCode}: ${s.reason}`).join('\n') + (result.skipped.length > 30 ? `\n... và ${result.skipped.length - 30} người khác` : '');
  return msg;
}
async function hrpCalculate(id) {
  const period = (DB.payrollPeriods || []).find(p => p.id === Number(id));
  // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Thấp — #11): câu cảnh báo cũ ("GHI ĐÈ toàn
  // bộ, kể cả các dòng đã điều chỉnh tay") mô tả SAI hành vi server hiện tại — server đã giữ lại các
  // dòng isManualAdjustment (gộp lại vào payslip mới qua mergeManualAdjustmentsIntoPayslip(), xem
  // routes/payroll.js) từ đợt vá lỗi trước, chỉ dựng lại các dòng TỰ ĐỘNG tính (lương cơ bản/OT/BH/thuế).
  let warn = '';
  if (period?.employeeCount > 0) try { const { rates } = await hrpContractChanges(id); if (rates.length) warn = `⚠️ Cấu Hình Lương đã đổi sau lần tính trước: ${hrpRateChangeText(rates)}.\nTính lại thì kỳ này áp số MỚI. Nếu số mới chỉ áp từ tháng sau: bấm Huỷ, trả số cũ ở Cấu Hình Lương, Tính Lương, rồi mới đổi sang số mới.\n\n`; } catch (err) { warn = `⚠️ Chưa kiểm được Cấu Hình Lương có đổi sau lần tính trước hay không: ${err.message}\n\n`; }
  if (period?.employeeCount > 0 && !confirm(warn + 'Kỳ lương này đã có dữ liệu tính lương trước đó — tính lại sẽ dựng lại các dòng TỰ ĐỘNG tính (lương cơ bản/OT/bảo hiểm/thuế); các dòng "Điều Chỉnh" nhập tay (phụ cấp/thưởng/tạm ứng/phạt) được GIỮ NGUYÊN và gộp lại vào phiếu mới. Tiếp tục?')) return;
  try {
    const result = await hrpApiCall('POST', `/api/payroll/periods/${id}/calculate`);
    hrpApplyPeriodUpdate(result.item);
    renderHrpPeriodsTable();
    alert(hrpCalcMessage(result));
    return true;
  } catch (err) { alert('⛔ ' + err.message); }
}

async function hrpDeletePeriod(id) {
  const period = (DB.payrollPeriods || []).find(p => p.id === Number(id));
  if (!confirm(`Xoá hẳn kỳ lương "${period?.periodName || ''}"? Không thể hoàn tác.`)) return;
  try {
    await hrpApiCall('POST', `/api/payroll/periods/${id}/delete`);
    DB.payrollPeriods = (DB.payrollPeriods || []).filter(p => p.id !== Number(id));
    renderHrpPeriodsTable();
  } catch (err) { alert('⛔ ' + err.message); }
}

// Người hồ sơ "Nghỉ dài hạn" mà vẫn có lương (v33.24).
const hrpLongLeaveLines = (list) => list.slice(0, 20).map(s => { const x = s.longLeave || s; return `- ${s.employeeCode}${x.from ? ` (nghỉ từ ${formatDateVN(x.from)})` : ''}: đơn nghỉ mới trừ ${Number(x.offDays).toLocaleString('vi-VN')}/${Number(x.standardDays).toLocaleString('vi-VN')} công`; }).join('\n') + (list.length > 20 ? `\n... và ${list.length - 20} người khác` : '');
async function hrpSubmit(id) {
  let confirmLongLeave = false;
  try {
    const list = (DB.payrollPeriods || []).find(p => p.id === Number(id))?.longLeaveCount ? (await hrpApiCall('GET', `/api/payroll/periods/${id}/payslips`)).payslips.filter(s => s.longLeave) : [];
    if (list.length) { if (!confirm(`⚠️ ${list.length} người đang "Nghỉ dài hạn" nhưng vẫn được tính lương:\n${hrpLongLeaveLines(list)}\n\nBạn đã kiểm tra và xác nhận số lương này đúng?`)) return; confirmLongLeave = true; }
  } catch (err) { return alert('⛔ ' + err.message); }
  let keepContract;
  try {
    const { changes, sign, rates } = await hrpContractChanges(id), diff = changes.filter(c => !c.removed), gone = changes.filter(c => c.removed), lines = (l) => l.slice(0, 10).map(c => `- ${c.employeeCode} ${c.name}: ${hrpContractChangeText(c)}`).join('\n') + (l.length > 10 ? `\n- và ${l.length - 10} người khác` : '');
    if (gone.length && !confirm(`⚠️ ${gone.length} người cần kiểm tra trước khi gửi duyệt:\n${lines(gone)}\n\nBạn đã kiểm tra và vẫn gửi duyệt?`)) return;
    if (diff.length || rates.length) {
      const reason = prompt(`${rates.length ? `⚠️ Cấu Hình Lương đã đổi sau lần Tính Lương cuối: ${hrpRateChangeText(rates)}\n\n` : ''}${diff.length ? `⚠️ Số của ${diff.length} người đã khác lần Tính Lương cuối:\n${lines(diff)}\n\n` : ''}Muốn trả theo số mới: bấm Huỷ rồi Tính Lương lại.\nSố mới chỉ áp từ tháng sau: ghi lý do giữ số đã tính (người duyệt sẽ thấy):`);
      if (reason === null) return; if (!reason.trim()) return alert('Vui lòng ghi lý do giữ số đã tính, hoặc Tính Lương lại.');
      keepContract = { sign, reason: reason.trim() };
    }
  } catch (err) { return alert('⛔ ' + err.message); }
  if (!confirm('Gửi duyệt kỳ lương này? Sau khi gửi sẽ không điều chỉnh được nữa (trừ khi bị từ chối).')) return;
  try { hrpApplyPeriodUpdate((await hrpApiCall('POST', `/api/payroll/periods/${id}/submit`, { confirmLongLeave, keepContract })).item); renderHrpPeriodsTable(); }
  catch (err) { alert('⛔ ' + err.message); }
}
function hrpApprove(id) {
  const p = (DB.payrollPeriods || []).find(x => x.id === id);
  if (!p) return;
  showConfirmModal({
    title: 'Xác Nhận Phê Duyệt',
    bodyHTML: `Bạn có chắc chắn muốn <b>duyệt</b> ${hrpIsMonth13(p) ? '' : 'kỳ lương '}${escapeHtml(hrpMonthLabel(p))} không?`,
    confirmLabel: 'Duyệt',
    onConfirm: () => hrpApproveConfirmed(id)
  });
}
async function hrpApproveConfirmed(id) {
  if (!(await approvalAuthReady())) return;
  try { hrpApplyPeriodUpdate((await hrpApiCall('POST', `/api/payroll/periods/${id}/approve`)).item); renderHrpPeriodsTable(); }
  catch (err) { alert('⛔ ' + err.message); }
}
async function hrpReject(id) {
  const reason = prompt('Lý do từ chối (kỳ lương sẽ trở về Nháp để rà soát lại):');
  if (reason === null) return;
  try { hrpApplyPeriodUpdate((await hrpApiCall('POST', `/api/payroll/periods/${id}/reject`, { reason })).item); renderHrpPeriodsTable(); }
  catch (err) { alert('⛔ ' + err.message); }
}
// Tiền trên hợp đồng đổi sau lần Tính Lương cuối (v33.37, lib/payrollContractCheck.js).
const hrpContractChanges = async (id) => ({ changes: [], rates: [], ...(await hrpApiCall('GET', `/api/payroll/periods/${id}/contract-changes`)) }); // máy chủ bản cũ chưa trả rates
let hrpContractSeq = 0;
const hrpContractChangeText = (c) => c.removed ? `đang có phiếu lương nhưng nay không tính được (${c.removed}). Tính lại thì người này mất phiếu, cần kiểm tra trước.` : c.added ? 'chưa có phiếu lương' : c.items.filter(i => !i.hidden).map(i => `${i.label} ${i.text || `${fmtMoney(i.from)} → ${fmtMoney(i.to)}`}`).join('; ');
const hrpRateChangeText = (rates) => rates.map(r => `${r.label} ${r.text}`).join('; ');
const HRP_CONTRACT_TODO = { DRAFT: 'Bấm Tính Lương lại để lấy số mới. Nếu số mới chỉ áp từ tháng sau thì bấm Gửi Duyệt và ghi lý do giữ số đã tính.', PENDING_APPROVAL: 'Chưa duyệt được: hãy Từ Chối để kế toán Tính Lương lại.', APPROVED: 'Kỳ đã duyệt giữ số cũ. Muốn trả theo số mới: Chốt, Mở Lại rồi Tính Lương lại.' };
async function hrpRenderContractChanges(period) {
  const seq = ++hrpContractSeq, box = document.getElementById('hrpPdContract'); box.classList.add('hidden'); box.innerHTML = '';
  if (!HRP_CONTRACT_TODO[period.status] || !period.employeeCount) return;
  let html;
  try {
    const { changes: list, kept, rates } = await hrpContractChanges(period.id), diff = list.filter(c => !c.removed).length; if (!list.length && !rates.length) return;
    html = `${rates.length ? `<div class="mb-1"><b>⚠️ Cấu Hình Lương đã đổi sau lần Tính Lương cuối:</b> ${escapeHtml(hrpRateChangeText(rates))}</div>` : ''}${diff || rates.length ? `${diff ? `<b>⚠️ Số của ${diff} người đã khác lần Tính Lương cuối, do hợp đồng, hồ sơ hoặc cấu hình thay đổi.</b> ` : ''}${kept && period.status !== 'DRAFT' ? `${escapeHtml(kept.byName)} đã chọn giữ số đã tính. Lý do: <b>${escapeHtml(kept.reason)}</b>` : HRP_CONTRACT_TODO[period.status]}` : '<b>⚠️ Có người đang có phiếu lương nhưng nay không tính được lương.</b>'}${list.length ? `<ul class="list-disc pl-5 mt-1 max-h-40 overflow-y-auto">${list.map(c => `<li><span class="font-mono">${escapeHtml(c.employeeCode)}</span> ${escapeHtml(c.name)}: ${escapeHtml(hrpContractChangeText(c))}</li>`).join('')}</ul>` : ''}`;
  } catch (err) { html = `Chưa kiểm được hợp đồng có đổi sau khi Tính Lương hay không: ${escapeHtml(err.message)}`; }
  if (seq === hrpContractSeq) { box.innerHTML = html; box.classList.remove('hidden'); }
}
async function hrpFinalize(id) {
  let warn = '';
  try { const { changes: list, rates } = await hrpContractChanges(id); if (list.length || rates.length) warn = `${rates.length ? `⚠️ Cấu Hình Lương đã đổi sau khi Tính Lương: ${hrpRateChangeText(rates)}\n` : ''}${list.length ? `⚠️ Số của ${list.length} người đã khác lúc Tính Lương:\n${list.slice(0, 10).map(c => `- ${c.employeeCode} ${c.name}: ${hrpContractChangeText(c)}`).join('\n')}${list.length > 10 ? `\n- và ${list.length - 10} người khác` : ''}\n` : ''}Muốn trả theo số mới: Chốt, Mở Lại rồi Tính Lương lại.\n\n`; }
  catch (err) { warn = `⚠️ Chưa kiểm được hợp đồng có đổi sau khi Tính Lương hay không: ${err.message}\n\n`; }
  if ((DB.payrollPeriods || []).find(p => p.id === Number(id))?.payByWork) try { if ((await hrpApiCall('GET', `/api/payroll/periods/${id}/work`)).changed) warn += '⚠️ Công đã thay đổi sau lần xác nhận, lương đang giữ theo số cũ. Muốn trả theo số mới: Chốt, Mở Lại, rồi Rà Soát Công và xác nhận lại.\n\n'; } catch (err) { warn += `⚠️ Chưa kiểm được công có đổi sau khi xác nhận hay không: ${err.message}\n\n`; }
  if (!confirm(`${warn}Chốt kỳ lương này? Sau khi chốt sẽ khoá hoàn toàn, chỉ mở lại được khi có lý do.`)) return;
  try { hrpApplyPeriodUpdate((await hrpApiCall('POST', `/api/payroll/periods/${id}/finalize`)).item); renderHrpPeriodsTable(); }
  catch (err) { alert('⛔ ' + err.message); }
}
async function hrpPublish(id) {
  if (!confirm('Công bố kỳ lương này? Toàn bộ nhân viên có phiếu lương trong kỳ sẽ nhận được thông báo trong app.')) return;
  try {
    const result = await hrpApiCall('POST', `/api/payroll/periods/${id}/publish`);
    hrpApplyPeriodUpdate(result.item);
    renderHrpPeriodsTable();
    alert(`✅ Đã công bố — ${result.notified} nhân viên nhận được thông báo.`);
  } catch (err) { alert('⛔ ' + err.message); }
}

let hrpReopenTargetId = null;
function openHrpReopenModal(id) {
  hrpReopenTargetId = Number(id);
  document.getElementById('hrpReopenReason').value = '';
  document.getElementById('hrpReopenModal').classList.remove('hidden');
}
function closeHrpReopenModal() { document.getElementById('hrpReopenModal').classList.add('hidden'); }
async function submitHrpReopen() {
  const reason = document.getElementById('hrpReopenReason').value.trim();
  if (!reason) return alert('⛔ Vui lòng nhập lý do mở lại.');
  try {
    const result = await hrpApiCall('POST', `/api/payroll/periods/${hrpReopenTargetId}/reopen`, { reason });
    hrpApplyPeriodUpdate(result.item);
    renderHrpPeriodsTable();
    closeHrpReopenModal();
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===== Chi tiết 1 kỳ lương (danh sách payslip trong kỳ, điều chỉnh tay) =====
async function openHrpPeriodDetailModal(id) {
  hrpCurrentPeriodDetail = Number(id);
  const period = (DB.payrollPeriods || []).find(p => p.id === hrpCurrentPeriodDetail);
  if (!period) return;
  document.getElementById('hrpPdTitle').textContent = period.periodName;
  document.getElementById('hrpPdStatusBadge').textContent = HRP_STATUS_LABELS[period.status] || period.status;
  document.getElementById('hrpPdActions').innerHTML = hrpPeriodActionButtons(period);
  hrpRenderContractChanges(period);
  await hrpRenderPeriodDetailTable();
  document.getElementById('hrpPeriodDetailModal').classList.remove('hidden');
}
function closeHrpPeriodDetailModal() { document.getElementById('hrpPeriodDetailModal').classList.add('hidden'); }

async function hrpRenderPeriodDetailTable() {
  try {
    const data = await hrpApiCall('GET', `/api/payroll/periods/${hrpCurrentPeriodDetail}/payslips`);
    const period = (DB.payrollPeriods || []).find(p => p.id === hrpCurrentPeriodDetail);
    const editable = period?.status === 'DRAFT';
    document.getElementById('hrpPdTableBody').innerHTML = (data.payslips || []).map(ps => `
      <tr class="border-b hover:bg-gray-50">
        <td class="p-2 font-mono">${escapeHtml(ps.employeeCode)}</td>
        <td class="p-2 text-right">${ps.bonus13 ? '–' : `${ps.workDays}/${ps.standardDays}`}</td>
        <td class="p-2 text-right">${fmtMoney(ps.grossIncome)}</td>
        <td class="p-2 text-right">${fmtMoney(ps.totalDeduction)}</td>
        <td class="p-2 text-right font-bold">${fmtMoney(ps.netPay)}</td>
        <td class="p-2 text-right">${editable ? `<button type="button" data-op="openHrpAdjustDetailModal" data-arg0="${ps.id}" class="bg-amber-600 text-white px-2 py-1 rounded text-[11px] hover:bg-amber-700">Điều Chỉnh</button>` : ''}</td>
      </tr>
    `).join('');
  } catch (err) { alert('⛔ ' + err.message); }
}

let hrpAdjustTargetPayslipId = null;
async function openHrpAdjustDetailModal(payslipId) {
  hrpAdjustTargetPayslipId = Number(payslipId);
  const data = await hrpApiCall('GET', `/api/payroll/periods/${hrpCurrentPeriodDetail}/payslips`);
  const payslip = (data.payslips || []).find(p => p.id === hrpAdjustTargetPayslipId);
  if (!payslip) return;
  document.getElementById('hrpAdjEmployeeCode').textContent = payslip.employeeCode;
  const manualRows = (payslip.details || []).filter(d => d.isManualAdjustment);
  document.getElementById('hrpAdjExistingRows').innerHTML = manualRows.length
    ? manualRows.map(d => `<div class="text-xs flex justify-between border-b py-1"><span>${escapeHtml(HRP_COMPONENT_LABELS[d.componentCode] || d.componentCode)}${d.note ? ' — ' + escapeHtml(d.note) : ''}</span><span>${fmtMoney(d.amount)}</span></div>`).join('')
    : '<p class="text-[11px] text-gray-400">Chưa có dòng điều chỉnh tay nào.</p>';
  document.getElementById('hrpAdjComponent').innerHTML = HRP_MANUAL_COMPONENTS.map(c => `<option value="${c}">${escapeHtml(HRP_COMPONENT_LABELS[c])}</option>`).join('');
  document.getElementById('hrpAdjAmount').value = '';
  document.getElementById('hrpAdjNote').value = '';
  document.getElementById('hrpAdjustDetailModal').classList.remove('hidden');
}
function closeHrpAdjustDetailModal() { document.getElementById('hrpAdjustDetailModal').classList.add('hidden'); }

async function submitHrpAdjustDetail() {
  try {
    const componentCode = document.getElementById('hrpAdjComponent').value;
    // LỖI ĐÃ VÁ (người dùng phản ánh, 9/2026): ô "Số Tiền" trước đây dùng type="number" thẳng —
    // KHÔNG tự chèn dấu chấm hàng nghìn khi gõ như mọi ô nhập tiền khác trong hệ thống. Đổi sang đúng
    // pattern money-input (core.js) + getMoneyValue() — an toàn vì amount ở đây LUÔN là số dương (kể cả
    // ADVANCE_DEDUCT/PENALTY_DEDUCT: dấu trừ được xác định qua PAYROLL_COMPONENTS[...].type ='DEDUCTION'
    // ở server, không phải qua dấu "-" người dùng gõ tay — xem sumDetails()/netPay ở lib/payroll.js).
    const amount = getMoneyValue(document.getElementById('hrpAdjAmount'));
    const note = document.getElementById('hrpAdjNote').value.trim();
    await hrpApiCall('PATCH', `/api/payroll/payslips/${hrpAdjustTargetPayslipId}/details`, { componentCode, amount, note });
    closeHrpAdjustDetailModal();
    await hrpRenderPeriodDetailTable(); if (hrpSheet?.data.period.id === hrpCurrentPeriodDetail) await openHrpSheet(hrpCurrentPeriodDetail); // mở từ Bảng Lương
  } catch (err) { alert('⛔ ' + err.message); }
}

// ===== Cấu hình % BHXH/BHYT/BHTN/thuế/ngày công chuẩn =====
async function openHrpRateConfigModal() {
  if (!document.getElementById('hrpRcProbationInsured')) return alert('Ứng dụng vừa cập nhật bản mới, vui lòng tải lại trang rồi mở lại Cấu Hình Lương.'); // trang mở từ trước lúc lên bản
  try {
    const data = await hrpApiCall('GET', '/api/payroll/rate-config');
    hrpRateConfigCache = data.config;
    const c = data.config;
    document.getElementById('hrpRcBhxhPercent').value = c.bhxhPercent;
    document.getElementById('hrpRcBhytPercent').value = c.bhytPercent;
    document.getElementById('hrpRcBhtnPercent').value = c.bhtnPercent;
    // LỖI ĐÃ VÁ (người dùng phản ánh, 9/2026): 3 ô này là số tiền VNĐ (trần BHXH/giảm trừ) — trước đây
    // dùng type="number" thẳng, không tự chèn dấu chấm hàng nghìn như mọi ô nhập tiền khác. Đổi sang
    // money-input (core.js), điền giá trị qua formatMoneyDisplay() để hiện đúng định dạng ngay lúc mở
    // modal (không phải gõ thêm ký tự mới format lại).
    document.getElementById('hrpRcBhxhCap').value = formatMoneyDisplay(c.bhxhCap);
    document.getElementById('hrpRcPersonalDeduction').value = formatMoneyDisplay(c.personalDeduction);
    document.getElementById('hrpRcDependentDeduction').value = formatMoneyDisplay(c.dependentDeduction);
    document.getElementById('hrpRcStandardWorkDaysHo').value = c.standardWorkDaysHo;
    document.getElementById('hrpRcStandardWorkDaysStore').value = c.standardWorkDaysStore;
    document.getElementById('hrpRcStandardHoursPerDay').value = c.standardHoursPerDay;
    document.getElementById('hrpRcOtMultiplierNormal').value = c.otMultiplierNormal;
    document.getElementById('hrpRcOtMultiplierWeekend').value = c.otMultiplierWeekend;
    document.getElementById('hrpRcOtMultiplierHoliday').value = c.otMultiplierHoliday;
    document.getElementById('hrpRcInsuranceOffDays').value = c.insuranceOffDays;
    document.getElementById('hrpRcProbationInsured').checked = !c.probationNoInsuranceFrom;
    document.getElementById('hrpRcProbationFrom').value = c.probationNoInsuranceFrom || '';
    toggleHrpProbationInsured();
    document.getElementById('hrpRateConfigModal').classList.remove('hidden');
  } catch (err) { alert('⛔ ' + err.message); }
}
function closeHrpRateConfigModal() { document.getElementById('hrpRateConfigModal').classList.add('hidden'); }

function toggleHrpProbationInsured() { document.getElementById('hrpRcProbationFromWrap').classList.toggle('hidden', document.getElementById('hrpRcProbationInsured').checked); }

async function submitHrpRateConfig() {
  const probationInsured = document.getElementById('hrpRcProbationInsured').checked, probationFrom = document.getElementById('hrpRcProbationFrom').value;
  if (!probationInsured && !probationFrom) return alert('Vui lòng chọn tháng lương bắt đầu không trích bảo hiểm người thử việc.');
  try {
    const payload = Object.assign({}, hrpRateConfigCache, {
      bhxhPercent: Number(document.getElementById('hrpRcBhxhPercent').value),
      bhytPercent: Number(document.getElementById('hrpRcBhytPercent').value),
      bhtnPercent: Number(document.getElementById('hrpRcBhtnPercent').value),
      bhxhCap: getMoneyValue(document.getElementById('hrpRcBhxhCap')),
      personalDeduction: getMoneyValue(document.getElementById('hrpRcPersonalDeduction')),
      dependentDeduction: getMoneyValue(document.getElementById('hrpRcDependentDeduction')),
      standardWorkDaysHo: Number(document.getElementById('hrpRcStandardWorkDaysHo').value),
      standardWorkDaysStore: Number(document.getElementById('hrpRcStandardWorkDaysStore').value),
      standardHoursPerDay: Number(document.getElementById('hrpRcStandardHoursPerDay').value),
      otMultiplierNormal: Number(document.getElementById('hrpRcOtMultiplierNormal').value),
      otMultiplierWeekend: Number(document.getElementById('hrpRcOtMultiplierWeekend').value),
      otMultiplierHoliday: Number(document.getElementById('hrpRcOtMultiplierHoliday').value),
      insuranceOffDays: document.getElementById('hrpRcInsuranceOffDays').value, // để trống thì máy chủ báo lỗi
      probationNoInsuranceFrom: probationInsured ? '' : probationFrom
    });
    const result = await hrpApiCall('PUT', '/api/payroll/rate-config', payload);
    hrpRateConfigCache = result.config;
    closeHrpRateConfigModal();
    alert('✅ Đã lưu cấu hình lương.');
  } catch (err) { alert('⛔ ' + err.message); }
}
