// lib/attendance.js — Công & Phép (Attendance & Leave), Phần E của tài liệu thiết kế tổng thể module
// Nhân Sự — Đợt 3/4 (Hồ Sơ → Hợp Đồng Lao Động → Công & Phép → vá lại Phần A/B).
//
// ĐIỀU CHỈNH so với tài liệu gốc (thiết kế cho SQL Server chuẩn hoá dbo.AttendanceRecords/
// dbo.ShiftTemplates/dbo.ShiftRoster/dbo.ShiftSwapRequests/dbo.LeaveBalances/dbo.LeaveRequests) cho khớp
// kiến trúc hiện tại của app — đã xác nhận với người dùng:
//   1. 5 collection dùng dbo.Records (attendanceRecords/shiftRoster/shiftSwapRequests/leaveBalances/
//      leaveRequests, xem lib/recordStore.js MIGRATED_COLLECTIONS) — cùng khuôn laborContracts. Riêng
//      shiftTemplates/publicHolidays (danh mục nhỏ, admin cấu hình) + attendanceHoConfig (1 object cấu
//      hình duy nhất) là AppData thường (xem defaults.js), KHÔNG cần dbo.Records vì không tăng trưởng
//      theo thời gian.
//   2. KHÔNG thêm field `WorkModel`/`WorkLocationCode` vào OrgNodes (Cơ Cấu Tổ Chức, Phần A.2.3) như tài
//      liệu gốc đề xuất — phát hiện `user.posType` ('HO'/'STORE') + `user.dept` (tên phòng ban hoặc tên
//      siêu thị, xem #uPosType/onUserPosTypeChange() ở public/index.html) ĐÃ tồn tại sẵn và phục vụ ĐÚNG
//      mục đích "xác định mô hình theo vị trí" (Phần E.2) — dùng lại thay vì dựng thêm field trùng lặp.
//      resolveWorkModelForEmployee() dưới đây ưu tiên tra qua users (qua employeeProfile.username đã
//      liên kết); nếu CHƯA liên kết tài khoản (nhân viên rất mới, IT chưa kịp cấp), dự phòng tra ngược
//      lại chính hrProcesses (ONBOARDING) đã sinh ra hồ sơ này qua employeeProfile.processId — 2 field
//      employeePosType/employeeDept đã có sẵn ở đó từ lúc tạo quy trình Onboarding (xem
//      lib/createValidation.js hrProcesses.extraValidate).
//   3. Chấm công CHỈ đến từ máy chấm công vật lý đẩy dữ liệu qua API (POST /api/attendance/clock-punch,
//      xác thực bằng API key RIÊNG — attendanceClockApiKeys, tách khỏi externalApiKeys dùng cho tích hợp
//      xác thực tài khoản — để giảm phạm vi ảnh hưởng nếu 1 trong 2 loại key bị lộ) + HR sửa tay qua màn
//      Quản Lý khi cần điều chỉnh (KHÔNG có nút Check-in/Check-out thủ công trong app cho nhân viên tự
//      bấm — đã xác nhận với người dùng, giữ đúng 1 nguồn dữ liệu chính).
//   4. Đổi ca (ShiftSwapRequests): đơn giản hoá thành đổi 1 CHIỀU (gán lại `ShiftRoster.employeeCode`
//      của ĐÚNG dòng roster người xin đổi sang người nhận ca) thay vì đổi CHÉO 2 dòng như tài liệu gốc —
//      đủ dùng cho tình huống phổ biến nhất ("tôi xin nghỉ ca này, X nhận ca thay tôi") mà không cần
//      logic đổi chéo phức tạp hơn; nếu 2 người thật sự muốn hoán đổi ca cho nhau thì tạo 2 yêu cầu đổi
//      ca riêng (mỗi người xin đổi đúng ca của mình sang người kia).
//   5. Tính tiền phép năm chưa nghỉ lúc Offboarding (Phần E.6/E.8): CHỈ tính VÀ hiển thị số tiền tham
//      khảo (remainingDays x đơn giá ngày công) gắn vào task SETTLEMENT — KHÔNG tạo đề nghị thanh toán
//      thật (module Lương/Thanh Toán không có khái niệm "trả phép chưa nghỉ"), vì hệ thống hiện chưa có
//      module Lương. HR đọc số tham khảo này rồi tự xử lý ở hệ thống lương ngoài VPDT.
//   6. Task Onboarding "Xếp lịch ca tuần đầu" (bảng liên kết chéo Phần F) — KHÔNG tự động sinh dòng
//      ShiftRoster theo đúng 1 task checklist cụ thể như tài liệu gốc (hrTaskTemplates hiện KHÔNG có mục
//      nào tên chính xác này, tự thêm 1 mục mới vào danh mục checklist có rủi ro đụng độ dữ liệu
//      checklist đã tuỳ biến của HR ở các đợt trước) — lập lịch ca lần đầu là thao tác THỦ CÔNG của
//      Quản Lý Siêu Thị/HR ở màn "Lịch Phân Ca", độc lập với checklist Onboarding.
'use strict';

const { HttpError } = require('./httpErrors');
const hoShifts = require('./hoShifts');
const esign = require('./esign');

function nowVN() {
  return new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
// LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao — cùng gốc lỗi với applyClockPunch() bên
// dưới): lấy "ngày" (YYYY-MM-DD) từ 1 Date PHẢI dùng giờ LOCAL của máy chủ (getFullYear/getMonth/getDate)
// — `toISOString()` luôn trả UTC, trên máy chủ chạy giờ VN (UTC+7) sẽ lệch ngày với MỌI mốc giờ trước
// 07:00 sáng (VD 0h-6h59 VN bị tính là "hôm qua"). Dùng hàm DUY NHẤT này cho mọi chỗ cần "ngày local"
// trong file (todayStr()/listDatesInRange()/applyClockPunch()) — KHÔNG dùng toISOString().slice(0,10) ở
// bất kỳ chỗ nào khác trong file này nữa.
function localDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function todayStr() {
  return localDateStr(new Date());
}

const WORK_MODELS = new Set(['OFFICE_HOURS', 'SHIFT_BASED']);
// v15.9 — thêm LEAVE_PERSONAL (đơn nghỉ việc riêng, TÁCH khỏi LEAVE_UNPAID để phân biệt lý do trên báo
// cáo dù cùng KHÔNG tính công) — HOURLY (nghỉ theo giờ) KHÔNG sinh bản ghi chấm công riêng (xem
// buildLeaveAttendanceRecords() bên dưới, trả về [] ngay cho HOURLY — mô hình chấm công hiện tại chỉ có
// độ chi tiết theo NGÀY, không có khái niệm "nửa ngày"/"vài giờ"). CHÚ THÍCH ĐÃ SỬA (rà soát chuyên sâu
// cụm Nhân Sự vòng 2, mức Thấp — #13, đúng khuôn phần này khớp Huong-dan-nghiep-vu.md dòng ~2184-2190):
// câu cũ ("chỉ trừ vào công theo giờ qua daysCount phân số") SAI — HOURLY không hề trừ vào công/phép/
// lương ở bất kỳ đâu (daysCount phân số chỉ hiển thị tham khảo trên chính đơn, KHÔNG có đường nào đọc lại
// giá trị đó để trừ gì cả — bản ghi WORK của ngày đó, nếu có, vẫn nguyên vẹn không đổi). Đây CHỈ là lỗi
// chú thích code, hành vi thật KHÔNG đổi (đã khớp đúng tài liệu nghiệp vụ từ trước).
const ATTENDANCE_RECORD_TYPES = new Set(['WORK', 'LEAVE_PAID', 'LEAVE_UNPAID', 'LEAVE_PERSONAL', 'BUSINESS_TRIP', 'OVERTIME', 'SICK_LEAVE', 'ABSENT']);
// COMP/COMP_HOURLY (v32.99): nghỉ bù cả ngày / theo giờ, trừ quỹ nghỉ bù (lib/overtime.js), hưởng lương như phép năm.
const LEAVE_TYPES = new Set(['ANNUAL', 'UNPAID', 'SICK', 'HOURLY', 'PERSONAL', 'COMP', 'COMP_HOURLY', 'MATERNITY']);
// Đơn chỉ nghỉ một phần ngày (nửa ngày hoặc vài giờ): người đó vẫn đi làm phần còn lại. HOURLY/COMP_HOURLY là đơn nộp trước v33.03.
const isHourlyLeave = (leave) => ['HALF', 'HOUR'].includes(leave?.unit) || ['HOURLY', 'COMP_HOURLY'].includes(leave?.leaveType);
const LEAVE_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);
const ROSTER_STATUSES = new Set(['SCHEDULED', 'SWAPPED', 'CANCELLED']);
const SWAP_STATUSES = new Set(['PENDING', 'APPROVED', 'REJECTED']);

// ===== Xác định mô hình chấm công áp dụng cho 1 nhân viên (Phần E.2) =====
// Trả về { workModel: 'OFFICE_HOURS'|'SHIFT_BASED', dept } hoặc null nếu không xác định được (chưa
// liên kết tài khoản VÀ không tìm lại được hrProcesses gốc — trường hợp hiếm, chặn ở nơi gọi).
function resolveWorkModelForEmployeeCode(employeeCode, { employeeProfiles, users, hrProcesses }) {
  const profile = (employeeProfiles || []).find(p => p.employeeCode === employeeCode);
  if (!profile) return null;
  // profile.status: DRAFT (Onboarding chưa hoàn tất, vẫn cho phép — nhánh dự phòng qua hrProcesses bên
  // dưới CHÍNH LÀ dành cho người mới chưa kịp liên kết tài khoản) / ACTIVE (đang làm việc) / ON_LEAVE
  // (nghỉ dài hạn) / INACTIVE (ĐÃ NGHỈ VIỆC, xem lib/employeeProfile.js tự đặt khi Offboarding hoàn
  // tất) — trước đây hàm này KHÔNG kiểm tra status, nên POST /api/attendance/clock-punch (máy chấm công
  // vật lý) vẫn ghi nhận công/lương bình thường cho nhân viên ĐÃ NGHỈ VIỆC nếu mã chấm công cũ chưa kịp
  // gỡ khỏi máy. Chỉ chặn đúng nhánh INACTIVE — DRAFT/ON_LEAVE không phải mục tiêu của lỗ hổng này.
  if (profile.status === 'INACTIVE') return null;
  if (profile.username) {
    const user = (users || []).find(u => u.username === profile.username);
    if (user) {
      return { workModel: user.posType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS', dept: user.dept || null, profile, user };
    }
  }
  if (profile.processId != null) {
    const proc = (hrProcesses || []).find(p => p.id === profile.processId);
    if (proc && proc.employeePosType) {
      return {
        workModel: proc.employeePosType === 'STORE' ? 'SHIFT_BASED' : 'OFFICE_HOURS',
        dept: proc.employeeDept || null, profile, user: null
      };
    }
  }
  return null;
}

// Tìm quy trình Offboarding ĐÃ HOÀN TẤT của 1 hồ sơ INACTIVE — nhánh dự phòng CÓ CHỦ ĐÍCH cho vài thao
// tác hợp lệ giới hạn trước lastWorkingDate (bổ sung công tay ngày trước khi nghỉ, tính lương prorate
// theo thời gian đã làm việc) — KHÔNG dùng để nới lỏng resolveWorkModelForEmployeeCode() mặc định ở
// trên (hàm đó vẫn PHẢI chặn hẳn INACTIVE cho máy chấm công/tạo công tay ngày SAU khi nghỉ, xem chú
// thích dòng 76). Trả về hrProcess (có employeePosType/employeeDept/lastWorkingDate) hoặc null.
function findCompletedOffboardingForProfile(profile, hrProcesses) {
  if (!profile) return null;
  const { leaverCode } = require('./hrMovement'), own = (p) => (leaverCode(p) ? leaverCode(p) === profile.employeeCode : p.employeeUsername === profile.username);
  // Nghỉ rồi vào lại rồi nghỉ tiếp: lấy lần nghỉ gần nhất.
  return (hrProcesses || []).filter(p => p.processType === 'OFFBOARDING' && p.status === 'COMPLETED' &&
    // Offboarding xong sớm: hồ sơ còn "Đang làm" tới hết ngày làm cuối nhưng ngày nghỉ đã chốt.
    (profile.status === 'INACTIVE' || ['WAIT_END', 'ENDING'].includes(p.endPlan?.state)) && own(p) && p.lastWorkingDate).sort((a, b) => b.lastWorkingDate.localeCompare(a.lastWorkingDate))[0] || null;
}

// Ghi ngày công loại "Tăng ca" cho ngày đã chốt đơn làm thêm sẽ trả hai lần. requests: đơn đã chốt.
function assertNoSettledOvertime(requests, employeeCode, workDate) {
  const { worksOn } = require('./overtime');
  const hit = (requests || []).find(r => r.employeeCode === employeeCode && r.status === 'SETTLED' && worksOn(r, workDate));
  if (hit) throw new HttpError(409, `Ngày này đã chốt đơn làm thêm ${hit.startTime} – ${hit.endTime} (${{ PAY: 'tính lương', SPLIT: 'tính lương và nghỉ bù', LEAVE: 'cộng phép' }[hit.settlement] || 'nghỉ bù'}). Ghi thêm "Tăng ca" sẽ tính hai lần, hãy mở lại đơn đó trước`);
}
// Ngày lễ khai một năm: đúng ngày đó. Ngày lễ hằng năm (yearly, v33.93): cùng ngày, tháng, từ năm ghi ở date trở đi; các năm trước giữ như cũ.
function isHolidayDate(dateStr, publicHolidays) {
  return (publicHolidays || []).some(h => h.date === dateStr || (h.yearly === true && typeof h.date === 'string' && dateStr > h.date && dateStr.slice(4) === h.date.slice(4)));
}
function isWeekendDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const day = d.getDay(); // 0=CN, 6=T7
  return day === 0 || day === 6;
}

function timeStrToMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
function minutesOfDay(isoTimestamp) {
  const d = new Date(isoTimestamp);
  return d.getHours() * 60 + d.getMinutes();
}

// ===== Chấm công =====

// Cột Id của dbo.AttendanceRecords bắt buộc và không tự tăng: bản ghi mới phải mang sẵn id.
const newRecordId = () => Date.now() * 1000 + Math.floor(Math.random() * 1000);
function defaultAttendanceRecord(employeeCode, workDate, workModel) {
  return {
    employeeCode, workDate, recordType: 'WORK', workModel,
    shiftRosterId: null, checkInTime: null, checkOutTime: null, hoursWorked: null,
    isLate: false, isEarlyLeave: false, isHolidayWork: false, isWeekendWork: false,
    note: null, createdAt: nowVN(), updatedAt: nowVN()
  };
}

// Áp 1 lượt "tap" từ máy chấm công vật lý (timestampISO — giờ thật lúc quẹt thẻ) vào đúng bản ghi
// AttendanceRecords của employeeCode+workDate (ngày lấy theo timestampISO) — idempotent theo hướng
// "punch đầu tiên trong ngày -> checkInTime, punch cuối cùng -> checkOutTime" (không phân biệt
// vào/ra theo field riêng — hầu hết máy chấm công phổ thông chỉ gửi mốc giờ, xem ghi chú đầu file).
// existingList: toàn bộ AttendanceRecords hiện có (đã lọc/không lọc đều được, hàm tự tìm đúng dòng).
function applyClockPunch(existingList, employeeCode, timestampISO, workModelInfo, appData) {
  const ts = new Date(timestampISO);
  if (Number.isNaN(ts.getTime())) throw new HttpError(400, 'Thời gian chấm công không hợp lệ');
  // LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao): workDate TRƯỚC ĐÂY lấy qua
  // ts.toISOString().slice(0,10) (LUÔN theo giờ UTC) — máy chủ chạy giờ VN (UTC+7) nên MỌI lượt quẹt từ
  // 00:00 đến 06:59 giờ VN bị gán nhầm sang workDate của NGÀY HÔM TRƯỚC (VD quẹt 06:30 sáng thứ Hai ghi
  // nhận công cho Chủ Nhật). minutesOfDay() ở trên vẫn luôn dùng giờ LOCAL đúng — dùng thống nhất
  // localDateStr() (giờ LOCAL của máy chủ) cho workDate, khớp đúng cách minutesOfDay() đã làm.
  const workDate = localDateStr(ts);
  const { workModel, dept } = workModelInfo;

  const existing = (existingList || []).find(r => r.employeeCode === employeeCode && r.workDate === workDate);
  const record = existing ? Object.assign({}, existing) : { id: newRecordId(), ...defaultAttendanceRecord(employeeCode, workDate, workModel) };
  if (record.recordType === 'ABSENT' && !record.manualType) record.recordType = 'WORK'; // đã giải trình vắng nhưng thật ra có chấm công
  if (record.recordType !== 'WORK') {
    // Ngày đã có bản ghi nghỉ phép/công tác (do đơn xin nghỉ đã duyệt) — máy chấm công vẫn có thể quẹt
    // (VD nhân viên ghé qua công ty việc riêng) nhưng KHÔNG ghi đè loại bản ghi đã có, chỉ log lại giờ
    // quẹt vào note để HR biết, tránh biến 1 ngày "LEAVE_PAID" thành "WORK" ngoài ý muốn.
    record.note = `${record.note ? record.note + '; ' : ''}Có quẹt máy chấm công lúc ${ts.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })} (không đổi loại bản ghi)`;
    record.updatedAt = nowVN();
    return { record, isNew: !existing };
  }

  if (!record.checkInTime || ts < new Date(record.checkInTime)) record.checkInTime = ts.toISOString();
  if (!record.checkOutTime || ts > new Date(record.checkOutTime)) record.checkOutTime = ts.toISOString();
  record.isHolidayWork = isHolidayDate(workDate, appData?.publicHolidays);
  record.isWeekendWork = workModel === 'OFFICE_HOURS' && isWeekendDate(workDate);

  if (workModel === 'OFFICE_HOURS') {
    // Ngày nghỉ (không có ca): vẫn so với giờ của ca mặc định như trước.
    const day = resolveDayShift(workModel, workDate, null, appData || {}, dept, employeeCode), base = hoShifts.shiftFor(appData?.attendanceHoConfig, employeeCode, dept, workDate);
    const startMin = day?.startMin ?? timeStrToMinutes(base.startTime), endMin = day?.endMin ?? timeStrToMinutes(base.endTime), grace = day?.grace ?? base.lateGraceMinutes;
    const checkInMin = minutesOfDay(record.checkInTime);
    const checkOutMin = minutesOfDay(record.checkOutTime);
    record.isLate = checkInMin > startMin + grace;
    record.isEarlyLeave = record.checkInTime !== record.checkOutTime && checkOutMin < endMin;
  } else {
    const roster = (appData?.shiftRoster || []).find(r => r.employeeCode === employeeCode && r.workDate === workDate && r.status !== 'CANCELLED');
    if (roster) {
      record.shiftRosterId = roster.id;
      const template = (appData?.shiftTemplates || []).find(t => t.id === roster.shiftTemplateId);
      if (template) {
        const flex = hoShifts.flexFor(appData?.attendanceHoConfig, employeeCode, workDate), s = timeStrToMinutes(template.startTime), e = timeStrToMinutes(template.endTime);
        const startMin = s == null ? s : s + (flex?.lateMin || 0), endMin = e == null ? e : e - (flex?.earlyMin || 0);
        const checkInMin = minutesOfDay(record.checkInTime);
        const checkOutMin = minutesOfDay(record.checkOutTime);
        if (startMin != null) record.isLate = checkInMin > startMin;
        if (endMin != null) record.isEarlyLeave = record.checkInTime !== record.checkOutTime && checkOutMin < endMin;
      }
    } else {
      record.note = `${record.note ? record.note + '; ' : ''}Không có lịch phân ca ngày này — chưa xác định đi muộn/về sớm`;
    }
  }

  if (record.checkInTime && record.checkOutTime && record.checkInTime !== record.checkOutTime) {
    const hours = (new Date(record.checkOutTime) - new Date(record.checkInTime)) / 3600000;
    record.hoursWorked = Math.round(hours * 100) / 100;
  }
  record.updatedAt = nowVN();
  return { record, isNew: !existing };
}

// ===== Thứ 7 của khối HO (v32.95): attendanceHoConfig.saturdayGroups =====
// [{ id, name, allDepts, depts: [], startTime, endTime, credit: 0.5|1, cycle: 'WEEKLY'|'ALTERNATE', from, to, standardDays }]
// Phòng ban có nhóm riêng thì theo nhóm đó, không thì theo nhóm "Toàn khối HO" (allDepts).
function isSaturday(dateStr) { return new Date(`${dateStr}T00:00:00`).getDay() === 6; }
function saturdayGroupOf(dept, dateStr, hoConfig) {
  const active = (hoConfig?.saturdayGroups || []).filter(g => g.from <= dateStr && (!g.to || g.to >= dateStr));
  return active.find(g => !g.allDepts && (g.depts || []).includes(dept)) || active.find(g => g.allDepts) || null;
}
// Nhóm phải đi làm ĐÚNG thứ 7 này, hoặc null. Cách tuần: thứ 7 đầu tiên kể từ ngày áp dụng là tuần làm.
function workingSaturdayGroup(dept, dateStr, hoConfig) {
  if (!isSaturday(dateStr)) return null;
  const group = saturdayGroupOf(dept, dateStr, hoConfig);
  if (!group || group.cycle !== 'ALTERNATE') return group;
  const first = new Date(`${group.from}T00:00:00`);
  first.setDate(first.getDate() + ((6 - first.getDay() + 7) % 7));
  return Math.round((new Date(`${dateStr}T00:00:00`) - first) / (7 * 86400000)) % 2 === 0 ? group : null;
}
const saturdayCredit = (dept, dateStr, hoConfig) => { const g = workingSaturdayGroup(dept, dateStr, hoConfig); return g ? Number(g.credit) || 1 : null; };
// Ghi số công thứ 7 lên bản ghi công, bảng lương dùng số này: chuyển phòng ban hay xoá nhóm về sau không làm đổi công đã ghi. Còn cùng phòng
// ban mà nhóm đổi số công thì cập nhật theo. appData.restamp (bấm Đồng Bộ Ngay): cùng phòng ban mà không còn nhóm nào thì bỏ số công đã ghi,
// để sửa được trường hợp khai nhầm nhóm rồi xoá.
function stampDayCredit(record, dept, appData) {
  const credit = record.workModel === 'OFFICE_HOURS' ? saturdayCredit(dept, record.workDate, appData?.attendanceHoConfig) : null;
  if (credit !== null && (record.dayCredit == null || record.dayCreditDept === dept)) { record.dayCredit = credit; record.dayCreditDept = dept; }
  else if (credit === null && appData?.restamp && record.dayCredit != null && record.dayCreditDept === dept) { record.dayCredit = null; record.dayCreditDept = null; }
  return record;
}
function cleanSaturdayGroups(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, 'Cấu hình thứ 7 không hợp lệ');
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && localDateStr(new Date(`${v}T00:00:00`)) === v;
  const out = value.map((g, i) => {
    const name = String(g?.name || '').trim().slice(0, 100);
    if (!name) throw new HttpError(400, 'Nhóm thứ 7 phải có tên');
    const bad = (msg) => { throw new HttpError(400, `Nhóm thứ 7 "${name}": ${msg}`); };
    const allDepts = g.allDepts === true;
    const depts = allDepts ? [] : [...new Set((Array.isArray(g.depts) ? g.depts : []).map(d => String(d).trim()).filter(Boolean))];
    if (!allDepts && !depts.length) bad('chưa chọn phòng ban');
    const a = timeStrToMinutes(g.startTime), b = timeStrToMinutes(g.endTime);
    if (a === null || b === null || a >= 1440 || b >= 1440 || b <= a) bad('giờ vào, giờ ra không hợp lệ');
    const credit = Number(g.credit);
    if (![0.5, 1].includes(credit)) bad('số công phải là 0,5 hoặc 1');
    if (!isDay(String(g.from || ''))) bad('chưa chọn ngày bắt đầu áp dụng');
    const to = String(g.to || '');
    if (to && (!isDay(to) || to < g.from)) bad('ngày kết thúc phải sau ngày bắt đầu');
    const standardDays = g.standardDays === '' || g.standardDays == null ? null : Number(g.standardDays);
    if (standardDays !== null && !(standardDays >= 15 && standardDays <= 31)) bad('công chuẩn tháng phải từ 15 đến 31');
    return { id: Number(g.id) || Date.now() + i, name, allDepts, depts, startTime: g.startTime, endTime: g.endTime, credit, cycle: g.cycle === 'ALTERNATE' ? 'ALTERNATE' : 'WEEKLY', from: g.from, to: to || null, standardDays };
  });
  if (new Set(out.map(g => g.id)).size !== out.length) throw new HttpError(400, 'Có hai nhóm thứ 7 trùng mã, vui lòng tải lại trang rồi thử lại');
  // Một phòng ban, một ngày chỉ thuộc một nhóm.
  out.forEach((a, i) => out.slice(i + 1).forEach(b => {
    if ((a.to && a.to < b.from) || (b.to && b.to < a.from)) return;
    const same = a.allDepts && b.allDepts ? 'Toàn khối HO' : a.depts.find(d => b.depts.includes(d));
    if (same) throw new HttpError(400, `"${same}" đang nằm ở cả hai nhóm thứ 7 "${a.name}" và "${b.name}" trong cùng khoảng ngày`);
  }));
  return out;
}

// Công chuẩn tháng là mẫu số tính lương: chỉ người có quyền quản lý Lương được khai, đổi, hoặc xoá nhóm đang có công chuẩn riêng.
function assertStandardDaysChange(oldGroups, newGroups, canManagePayroll) {
  if (canManagePayroll) return;
  const byId = (list) => new Map((list || []).map(g => [Number(g.id), g.standardDays ?? null]));
  const before = byId(oldGroups), after = byId(newGroups);
  if ([...new Set([...before.keys(), ...after.keys()])].some(id => (before.get(id) ?? null) !== (after.get(id) ?? null))) throw new HttpError(403, 'Công chuẩn tháng của nhóm thứ 7 ảnh hưởng tiền lương: chỉ người có quyền Quản Lý Lương được khai, đổi hoặc xoá nhóm có công chuẩn riêng');
}

// ===== Ca làm việc của một ngày =====
// Phút tính từ 00:00 của NGÀY CÔNG: ca đêm 22:00 – 06:00 là 1320 – 1800 (sang ngày hôm sau thì quá 1440).
const DAY_MIN = 1440;
function relMinutes(workDate, iso) { return Math.floor((new Date(iso) - new Date(`${workDate}T00:00:00`)) / 60000); }
function isoAt(workDate, minutes) { return new Date(new Date(`${workDate}T00:00:00`).getTime() + minutes * 60000).toISOString(); }
// Các buổi của mẫu ca: 1 buổi, hoặc 2 buổi nếu là ca gãy (startTime2/endTime2). null nếu giờ không hợp lệ.
function shiftSegments(t) {
  const times = [t.startTime, t.endTime, ...(t.startTime2 || t.endTime2 ? [t.startTime2, t.endTime2] : [])].map(timeStrToMinutes);
  if (times.some(m => m === null || m >= DAY_MIN)) return null;
  for (let i = 1; i < times.length; i++) while (times[i] < times[i - 1]) times[i] += DAY_MIN;
  if (times.some((m, i) => i && m === times[i - 1]) || times.at(-1) - times[0] >= DAY_MIN) return null;
  return times.length === 4 ? [{ startMin: times[0], endMin: times[1] }, { startMin: times[2], endMin: times[3] }] : [{ startMin: times[0], endMin: times[1] }];
}
// Mẫu ca lưu nguyên mảng từ màn Mẫu Ca/file Excel: chặn ca gãy sai giờ ngay lúc lưu.
function assertSplitShifts(templates) {
  for (const t of templates || []) {
    if (!t?.startTime2 && !t?.endTime2) continue;
    if (!t.startTime2 || !t.endTime2) throw new HttpError(400, `Ca gãy "${t.shiftName || t.shiftCode}": phải nhập đủ giờ bắt đầu và kết thúc buổi 2`);
    if (!shiftSegments(t)) throw new HttpError(400, `Ca gãy "${t.shiftName || t.shiftCode}": buổi 2 phải sau buổi 1 và cả ca phải dưới 24 giờ`);
  }
}
// Ca phải làm trong ngày: { label, startMin, endMin, grace, segments, punches: 2|4, credit }, hoặc null nếu không phải ngày làm/chưa phân ca.
// employeeCode: để biết ca riêng của người đó và trường hợp được đi muộn, về sớm (lib/hoShifts.js).
function resolveDayShift(workModel, workDate, roster, { attendanceHoConfig, shiftTemplates, publicHolidays } = {}, dept = null, employeeCode = null) {
  const flex = hoShifts.flexFor(attendanceHoConfig, employeeCode, workDate);
  const build = (label, segments, grace, punches = 2, credit = 1, breakMinutes = undefined) => hoShifts.applyFlex({ label, startMin: segments[0].startMin, endMin: segments.at(-1).endMin, grace, segments, punches, credit, ...(breakMinutes === undefined ? {} : { breakMinutes }) }, flex);
  if (workModel === 'OFFICE_HOURS') {
    if (isHolidayDate(workDate, publicHolidays)) return null;
    const mine = hoShifts.shiftFor(attendanceHoConfig, employeeCode, dept, workDate), grace = mine.lateGraceMinutes;
    if (isWeekendDate(workDate)) {
      const g = workingSaturdayGroup(dept, workDate, attendanceHoConfig);
      return g ? build(g.credit === 0.5 ? 'Thứ 7 (0,5 công)' : 'Thứ 7', [{ startMin: timeStrToMinutes(g.startTime), endMin: timeStrToMinutes(g.endTime) }], grace, 2, g.credit) : null;
    }
    return build(mine.name, [{ startMin: timeStrToMinutes(mine.startTime) ?? 8 * 60, endMin: timeStrToMinutes(mine.endTime) ?? 17 * 60 }], grace, 2, 1, mine.breakMinutes);
  }
  const template = roster && (shiftTemplates || []).find(t => t.id === roster.shiftTemplateId);
  const segments = template && shiftSegments(template);
  if (!segments) return null;
  const out = build(template.shiftName || template.shiftCode, segments, 0, segments.length === 2 && Number(template.punches) !== 2 ? 4 : 2);
  return Number(template.breakMinutes) > 0 ? { ...out, restMinutes: Number(template.breakMinutes) } : out;
}
// Ca đêm, hoặc ca tan sát nửa đêm (từ 21:00): lượt chấm trước phút trả về của sáng hôm sau vẫn là giờ về của ca đó. nextStart: giờ vào ca kế tiếp.
function morningLimit(shift, nextStart = shift.startMin) {
  if (shift.endMin < DAY_MIN - 180) return 0;
  const half = (shift.endMin - DAY_MIN + nextStart) / 2;
  return shift.endMin > DAY_MIN ? half : Math.min(half, 180);
}
// Lượt chấm buổi sáng trong ngày mà tối mới vào ca đêm (ghé họp, đào tạo...): không phải giờ đến của ca đêm.
const isStrayMorning = (shift, min) => shift.endMin > DAY_MIN && min < Math.min(DAY_MIN / 2, shift.startMin - 360);
// Xếp các lượt chấm của MỘT nhân viên vào ngày công. punches: ['YYYY-MM-DD HH:mm:ss'] tăng dần; shiftOf(ngày) → ca hoặc null.
// - Sáng hôm sau của ca đêm thuộc ca đêm hôm trước, tới giữa khoảng nghỉ trước ca kế tiếp.
// - Tối nay mới vào ca đêm mà sáng đã có lượt chấm: hôm trước không có ca mà tối có chấm thì là giờ về của đêm đó (quên phân ca).
// - Ca bắt đầu lúc 00:00 – 01:59: đến sớm từ tối hôm trước vẫn thuộc ca đó.
function assignPunches(punches, shiftOf) {
  const out = new Map();
  const shiftDay = (day, n) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + n); return localDateStr(d); };
  for (const at of punches) {
    let day = at.slice(0, 10);
    const min = Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
    const today = shiftOf(day), prevDay = shiftDay(day, -1), prev = shiftOf(prevDay), nextDay = shiftDay(day, 1), next = shiftOf(nextDay);
    if (prev && min < morningLimit(prev, today?.startMin)) day = prevDay;
    else if (!prev && today && isStrayMorning(today, min) && (out.get(prevDay) || []).some(p => p.slice(0, 10) === prevDay && p.slice(11, 13) >= '18')) day = prevDay;
    else if (next && next.startMin < 120 && min >= (today ? (today.endMin + DAY_MIN + next.startMin) / 2 : DAY_MIN + next.startMin - 240)) day = nextDay;
    if (!out.has(day)) out.set(day, []);
    out.get(day).push(at);
  }
  return out;
}
const SAME_PUNCH_MS = 10 * 60 * 1000; // bấm nhiều lần trong 10 phút chỉ tính 1 lần (nếu không, vừa đến đã thành "về sớm")
// Lần đầu/lần cuối của một nhóm lượt chấm; chỉ có 1 lần thì hai đầu bằng nhau.
function punchRange(dates) {
  const first = dates[0], last = dates.at(-1);
  return { in: first.toISOString(), out: (last - first >= SAME_PUNCH_MS ? last : first).toISOString() };
}
// Ca gãy chấm 4 lần: chia lượt chấm về từng buổi, mốc chia là giữa khoảng nghỉ.
function splitPunches(workDate, dates, shift) {
  const middle = (shift.segments[0].endMin + shift.segments[1].startMin) / 2;
  const parts = [dates.filter(d => relMinutes(workDate, d) < middle), dates.filter(d => relMinutes(workDate, d) >= middle)];
  return parts.map(p => (p.length ? punchRange(p) : { in: null, out: null }));
}
// Giờ đến/về theo từng buổi, để tính muộn/sớm/thiếu: [{ startMin, endMin, in, out }] (phút, null nếu không có).
// Chỉ có 1 lần chấm mà gần giờ tan hơn thì đó là lần về.
function dayParts(rec, shift) {
  const part = (seg, a, b) => {
    let inMin = a ? relMinutes(rec.workDate, a) : null, outMin = b && b !== a ? relMinutes(rec.workDate, b) : null;
    if (outMin === null && inMin !== null && seg && inMin > (seg.startMin + seg.endMin) / 2) { outMin = inMin; inMin = null; }
    return { startMin: seg?.startMin, endMin: seg?.endMin, in: inMin, out: outMin };
  };
  if (shift?.punches === 4 && rec.segments?.length === 2) return shift.segments.map((seg, i) => part(seg, rec.segments[i].in, rec.segments[i].out));
  return [part(shift && { startMin: shift.startMin, endMin: shift.endMin }, rec.checkInTime, rec.checkOutTime)];
}
function recomputeWorkFields(record, dept, appData) {
  const roster = record.workModel === 'OFFICE_HOURS' ? null
    : (appData?.shiftRoster || []).find(r => r.employeeCode === record.employeeCode && r.workDate === record.workDate && r.status !== 'CANCELLED');
  const shift = resolveDayShift(record.workModel, record.workDate, roster, appData, dept, record.employeeCode);
  const parts = dayParts(record, shift);
  const worked = parts.filter(p => p.in !== null && p.out !== null);
  record.shiftRosterId = roster ? roster.id : null;
  record.isLate = !!shift && parts.some(p => p.in !== null && p.in > p.startMin + shift.grace);
  record.isEarlyLeave = !!shift && worked.some(p => p.out < p.endMin);
  record.isHolidayWork = isHolidayDate(record.workDate, appData?.publicHolidays);
  record.isWeekendWork = record.workModel === 'OFFICE_HOURS' && isWeekendDate(record.workDate) && !shift;
  let minutes = 0;
  if (parts.length === 1) minutes = worked.length ? (new Date(record.checkOutTime) - new Date(record.checkInTime)) / 60000 : 0;
  else record.segments.forEach(s => { if (s.in && s.out && s.in !== s.out) minutes += (new Date(s.out) - new Date(s.in)) / 60000; });
  // Ca gãy chỉ chấm 2 lần: trừ khoảng nghỉ giữa hai buổi.
  if (minutes && parts.length === 1 && shift?.segments.length === 2) minutes -= Math.max(0, Math.min(worked[0].out, shift.segments[1].startMin) - Math.max(worked[0].in, shift.segments[0].endMin));
  record.hoursWorked = minutes ? Math.round((minutes / 60) * 100) / 100 : null;
  return stampDayCredit(record, dept, appData);
}

// Áp các lượt chấm của 1 ngày công (jobs/attendanceClockSync.js) vào bản ghi công. punch: { employeeCode, workDate, times ('YYYY-MM-DD
// HH:mm:ss' giờ máy, tăng dần), storeCode, place }. Trả bản ghi mới, hoặc null nếu không có gì đổi.
// - Loại bản ghi do Nhân Sự chọn tay (manualType): không tự đổi Vắng mặt thành đi làm.
// - Giờ do Nhân Sự sửa tay/giải trình quên chấm công đã duyệt (manualTimes) và ngày nghỉ phép: giữ nguyên, chỉ cập nhật giờ máy.
function applyClockDay(existing, punch, workModelInfo, appData) {
  let dates = punch.times.map(t => new Date(t.replace(' ', 'T'))).filter(d => !isNaN(d.getTime()));
  if (!dates.length) return null;
  const roster = (appData?.shiftRoster || []).find(r => r.employeeCode === punch.employeeCode && r.workDate === punch.workDate && r.status !== 'CANCELLED');
  const shift = resolveDayShift(workModelInfo.workModel, punch.workDate, roster, appData, workModelInfo.dept, punch.employeeCode);
  if (shift) { const main = dates.filter(d => !isStrayMorning(shift, relMinutes(punch.workDate, d))); if (main.length) dates = main; }
  const all = punchRange(dates);
  const clock = { clockIn: all.in, clockOut: all.out, clockStore: punch.storeCode, clockPlace: punch.place, clockPunches: dates.length };
  const record = Object.assign({}, existing || { id: Date.now() * 1000 + Math.floor(Math.random() * 1000), ...defaultAttendanceRecord(punch.employeeCode, punch.workDate, workModelInfo.workModel) }, clock);
  // Bản ghi Nhân Sự nhập/sửa tay từ trước v32.94 chưa có cờ: lần đầu gặp giờ máy thì gắn cờ, giữ giờ đã nhập.
  if (existing && !existing.clockIn && (existing.checkInTime || existing.checkOutTime) && (existing.creator || /Đã sửa tay bởi/.test(existing.note || ''))) record.manualTimes = true;
  if (record.recordType === 'ABSENT' && !record.manualType) record.recordType = 'WORK';
  if (record.recordType === 'WORK') delete record.absence; // có giờ chấm: không còn là ngày vắng
  if (record.recordType === 'WORK') {
    if (existing?.workModel && existing.workModel !== workModelInfo.workModel) record.workModelWas = existing.workModel; // đã chuyển khối: giữ dấu để lúc tính lương Nhân Sự xem lại (lib/payrollWork.js)
    record.workModel = workModelInfo.workModel;
    if (record.emptied) record.emptied = false;
    if (!record.manualTimes) {
      record.checkInTime = clock.clockIn; record.checkOutTime = clock.clockOut;
      const segments = shift?.punches === 4 ? splitPunches(punch.workDate, dates, shift) : null;
      if (segments || record.segments) record.segments = segments;
    }
    recomputeWorkFields(record, workModelInfo.dept, appData);
  }
  if (existing && Object.keys(record).every(k => JSON.stringify(record[k] ?? null) === JSON.stringify(existing[k] ?? null))) return null;
  record.updatedAt = nowVN();
  return record;
}
// Lượt chấm của ngày này đã được xếp lại sang ngày khác (vừa phân ca đêm): bản ghi thành trống, bảng công coi như không có.
// Không xoá hẳn để giữ giải trình nếu có, và không làm đầy Thùng Rác. Giải trình còn chờ thì đóng lại: duyệt nó sẽ thành một ngày công thừa.
function emptyClockDay(record) {
  const explain = record.explain?.status === 'PENDING' && !record.explain.plan // đăng ký đi muộn/về sớm thì vẫn chờ duyệt bình thường
    ? { explain: { ...record.explain, status: 'REJECTED', decidedBy: 'SYSTEM', decidedByName: 'Hệ thống', decidedAt: nowVN(), rejectReason: 'Giờ chấm công ngày này đã được tính cho ca hôm trước' } } : {};
  return { ...record, ...explain, recordType: 'ABSENT', emptied: true, manualType: false, checkInTime: null, checkOutTime: null, segments: null, clockIn: null, clockOut: null, clockPunches: 0, hoursWorked: null, isLate: false, isEarlyLeave: false, updatedAt: nowVN() };
}

// ===== Giải trình công (v32.94) — lưu ngay trên bản ghi công: record.explain =====
const EXPLAIN_TYPE_KEYS = new Set(['LATE', 'EARLY', 'FORGOT', 'BUSINESS', 'SUDDEN', 'OTHER']);
// flags: tình trạng của ngày đó (lib/attendanceBoard.js), để loại giải trình không lạc với thực tế.
// shift: ca của ngày đó, để biết ca đêm (giờ về sang hôm sau). split: form có 4 ô giờ (ca gãy), phải khớp số ô nhân viên đang thấy.
// over: phần vượt quá giờ đã đăng ký trước (lib/attendanceBoard.js), vẫn phải giải trình.
function buildExplain(payload, flags, record, actor, shift, split = shift?.punches === 4, over = []) {
  const type = String(payload.type || '');
  if (!EXPLAIN_TYPE_KEYS.has(type)) throw new HttpError(400, 'Vui lòng chọn Loại Giải Trình');
  if (!flags.length && !['BUSINESS', 'OTHER'].includes(type)) throw new HttpError(400, 'Ngày này không đi muộn, về sớm hay vắng. Vui lòng chọn Công tác ngoài hoặc Lý do khác');
  const reason = String(payload.reason || '').trim().slice(0, 500);
  if (!reason) throw new HttpError(400, 'Vui lòng nhập Lý Do');
  const explain = { type, reason, flags: [...flags], status: 'PENDING', sentAt: nowVN(), sentBy: actor.username, sentByName: actor.name };
  if (type === 'FORGOT') {
    if (!flags.includes('MISSING') && !flags.includes('ABSENT')) throw new HttpError(400, 'Ngày này đã có đủ giờ đến và giờ về, không chọn Quên chấm công được');
    const keys = split ? ['timeIn', 'timeOut', 'timeIn2', 'timeOut2'] : ['timeIn', 'timeOut'];
    const times = keys.map(k => String(payload[k] || '').trim());
    if (times.map(timeStrToMinutes).some(m => m === null || m >= DAY_MIN)) throw new HttpError(400, keys.length === 4 ? 'Vui lòng nhập đủ Giờ Đến và Giờ Về thực tế của cả hai buổi' : 'Vui lòng nhập Giờ Đến và Giờ Về thực tế');
    const minutes = times.map(t => explainMinutes(t, shift));
    if (minutes.some((m, i) => i && m <= minutes[i - 1])) throw new HttpError(400, keys.length === 4 ? 'Các mốc giờ phải theo thứ tự: đến, về buổi 1, đến, về buổi 2' : 'Giờ Về phải sau Giờ Đến');
    keys.forEach((k, i) => { explain[k] = times[i].padStart(5, '0'); });
    if (record?.workDate) explain.at = minutes.map(m => isoAt(record.workDate, m)); // chốt ngày giờ thật: phân ca đổi trước lúc duyệt vẫn đúng
  }
  if (type === 'SUDDEN' && !flags.includes('ABSENT')) throw new HttpError(400, 'Ngày này có chấm công, không chọn Nghỉ đột xuất được');
  const prev = record?.explain;
  const manual = approvedOf(prev).filter(e => !e.plan); // phần tự điền từ đăng ký trước thì vẫn sửa tay được, gửi lại bao nhiêu lần cũng được
  if (manual.length && explainCovers({ previous: manual }, flags, over)) throw Object.assign(new HttpError(409, 'Giải trình ngày này đã được duyệt'), { notNeeded: true });
  // Đã duyệt "đi muộn" rồi mới phát sinh "thiếu giờ về": gửi bản mới, giữ bản đã duyệt để đối chiếu.
  const approved = keptApprovals(prev);
  if (approved.length) explain.previous = approved;
  return explain;
}
// Các bản đã duyệt của một ngày, cũ trước mới sau.
const approvedOf = (explain) => [...(explain?.previous || []), ...(explain?.status === 'APPROVED' ? [explain] : [])];
// Phần giữ lại khi gửi bản mới. Đăng ký trước giữ đủ (cả chữ ký) để bản mới bị từ chối hoặc huỷ thì bản cũ còn nguyên hiệu lực.
function keptApprovals(prev) {
  if (prev?.status !== 'APPROVED') return [...(prev?.previous || [])];
  const { previous, infoRequests, ...own } = prev;
  return [...(previous || []), prev.plan ? own : { type: prev.type, reason: prev.reason, decidedByName: prev.decidedByName, decidedAt: prev.decidedAt, flags: prev.flags }];
}
// Đăng ký trước đang có hiệu lực: giờ đến và giờ về lấy riêng từ bản duyệt sau cùng có khai giờ đó. Ca đã đổi so với lúc đăng ký thì không tính nữa.
const shiftKey = (shift) => { const s = shift?.full || shift; return s ? `${s.startMin}-${s.endMin}` : ''; }; // theo ca gốc: thêm trường hợp được đi muộn thì đăng ký cũ vẫn còn hiệu lực
function approvedPlans(explain, shift) {
  const list = approvedOf(explain).filter(e => e.plan && (!shift || !e.plan.shift || e.plan.shift === shiftKey(shift))), last = (k) => list.filter(e => e.plan[k]).at(-1);
  return { used: [...new Set([last('in'), last('out')].filter(Boolean))], in: last('in')?.plan.in, out: last('out')?.plan.out };
}
// Huỷ đăng ký: đang sửa dở thì về lại bản đã duyệt trước đó, còn lại thì bỏ hết phần đăng ký.
function cancelPlan(explain) {
  const rest = (explain.previous || []).filter(e => explain.status !== 'APPROVED' || !e.plan), last = rest.at(-1);
  return last ? { ...last, status: 'APPROVED', ...(rest.length > 1 ? { previous: rest.slice(0, -1) } : {}) } : null;
}
// Giờ nhập trong giải trình → phút của ngày công. Ca đêm: giờ nằm trước giữa khoảng nghỉ là của sáng hôm sau.
function explainMinutes(time, shift) {
  const m = timeStrToMinutes(time);
  return shift && m < morningLimit(shift) ? m + DAY_MIN : m;
}
// Giải trình đã duyệt có phủ hết tình trạng hiện tại của ngày không. Quên chấm công/Công tác ngoài: phủ cả ngày.
function explainCovers(explain, flags, over = []) {
  const approved = approvedOf(explain);
  if (!approved.length) return false;
  if (approved.some(e => ['FORGOT', 'BUSINESS'].includes(e.type))) return true;
  const known = new Set(approved.flatMap(e => (e.flags || []).filter(f => !(e.plan && over.includes(f)))));
  return flags.every(f => known.has(f));
}
// ----- Đăng ký trước đi muộn, về sớm (v33.10) -----
// Là một giải trình gửi trước ngày làm việc: plan { in: giờ sẽ đến, out: giờ sẽ về }. Duyệt xong, tới ngày đó bảng công tự nhận, không phải giải trình lại;
// đến muộn hơn hoặc về sớm hơn giờ đã đăng ký thì phần vượt vẫn phải giải trình. Bản ghi công của ngày chưa tới là bản ghi trống (emptied, planned).
const MAX_PLAN_DAYS = 31;
const planText = (plan) => [plan?.in && `đến lúc ${plan.in}`, plan?.out && `về lúc ${plan.out}`].filter(Boolean).join(', ');
// now: { today, minutes } theo giờ máy chủ.
function buildPlan(payload, record, actor, shift, now) {
  const workDate = record.workDate, reason = String(payload.reason || '').trim().slice(0, 500), inTime = String(payload.arrive || '').trim(), outTime = String(payload.leave || '').trim();
  if (!inTime && !outTime) throw new HttpError(400, 'Vui lòng nhập giờ sẽ đến hoặc giờ sẽ về'); if (!reason) throw new HttpError(400, 'Vui lòng nhập Lý Do');
  if (workDate < now.today) throw new HttpError(400, 'Ngày đã qua thì gửi Giải Trình ở Bảng Công, không đăng ký trước được');
  if (Math.round((new Date(`${workDate}T00:00:00`) - new Date(`${now.today}T00:00:00`)) / 86400000) > MAX_PLAN_DAYS) throw new HttpError(400, `Chỉ đăng ký trước tối đa ${MAX_PLAN_DAYS} ngày`);
  if (!shift) throw new HttpError(400, 'Ngày này bạn không có ca làm việc, vui lòng chọn ngày khác hoặc nhờ quản lý phân ca trước');
  if (!['WORK', 'ABSENT'].includes(record.recordType)) throw new HttpError(409, 'Ngày này bạn đã nghỉ có đơn, không cần đăng ký');
  const prev = record.explain; if (prev && !prev.plan && prev.status !== 'REJECTED') throw new HttpError(409, 'Ngày này đã có giải trình công, vui lòng sửa ở Bảng Công');
  const minute = (t, label) => { const m = timeStrToMinutes(t); if (m === null || m >= DAY_MIN) throw new HttpError(400, `${label} không hợp lệ`); return explainMinutes(t, shift); }, first = shift.punches === 4 ? shift.segments[0] : shift, last = shift.punches === 4 ? shift.segments[1] : shift;
  const a = inTime ? minute(inTime, 'Giờ sẽ đến') : null, b = outTime ? minute(outTime, 'Giờ sẽ về') : null;
  if (a !== null && (a <= first.startMin || a >= first.endMin)) throw new HttpError(400, `Giờ sẽ đến phải sau giờ vào ca và trước giờ tan ca (${shift.label})`);
  if (b !== null && (b <= last.startMin || b >= last.endMin)) throw new HttpError(400, `Giờ sẽ về phải sau giờ vào ca và trước giờ tan ca (${shift.label})`);
  if (a !== null && b !== null && b <= a) throw new HttpError(400, 'Giờ sẽ về phải sau giờ sẽ đến');
  if (workDate === now.today) { if (a !== null && record.checkInTime) throw new HttpError(400, 'Hôm nay bạn đã chấm công, đi muộn thì gửi Giải Trình ở Bảng Công'); if (now.minutes >= shift.endMin) throw new HttpError(400, 'Ca hôm nay đã kết thúc, vui lòng gửi Giải Trình ở Bảng Công'); }
  const kept = keptApprovals(prev);
  return { type: a !== null && b !== null ? 'LATE_EARLY' : a !== null ? 'LATE' : 'EARLY', reason, flags: [...(a !== null ? ['LATE'] : []), ...(b !== null ? ['EARLY'] : [])], plan: { ...(a !== null ? { in: inTime.padStart(5, '0') } : {}), ...(b !== null ? { out: outTime.padStart(5, '0') } : {}), shift: shiftKey(shift) }, status: 'PENDING', sentAt: nowVN(), sentBy: actor.username, sentByName: actor.name, ...(kept.length ? { previous: kept } : {}) };
}
const plannedRecord = (employeeCode, workDate, workModel) => ({ ...absentRecord(employeeCode, workDate, workModel), emptied: true, planned: true });

// Duyệt: Quên chấm công → điền giờ thực tế; Công tác ngoài ngày vắng → tính ngày công tác. Các loại khác chỉ ghi nhận lý do.
function decideExplain(record, approve, actor, rejectReason, { workModel, dept }, appData) {
  if (record.explain?.status !== 'PENDING') throw new HttpError(409, 'Giải trình này không còn chờ duyệt');
  const next = Object.assign({}, record, {
    explain: { ...record.explain, status: approve ? 'APPROVED' : 'REJECTED', decidedBy: actor.username, decidedByName: actor.name, decidedAt: nowVN(), rejectReason: approve ? null : String(rejectReason || '').trim().slice(0, 300) || null },
    updatedAt: nowVN()
  });
  if (approve) next.explain.eSigns = esign.add(record.explain, actor, 'Duyệt giải trình công', next.explain.decidedAt);
  if (!approve || !['WORK', 'ABSENT'].includes(record.recordType)) return next;
  const e = record.explain, type = e.type;
  if (type === 'FORGOT') {
    const roster = (appData?.shiftRoster || []).find(r => r.employeeCode === record.employeeCode && r.workDate === record.workDate && r.status !== 'CANCELLED');
    const shift = resolveDayShift(workModel, record.workDate, roster, appData, dept, record.employeeCode);
    const at = e.at || [e.timeIn, e.timeOut, ...(e.timeOut2 ? [e.timeIn2, e.timeOut2] : [])].map(t => isoAt(record.workDate, explainMinutes(t, shift)));
    if (at.some((t, i) => i && t <= at[i - 1])) throw new HttpError(409, 'Phân ca ngày này đã đổi nên giờ giải trình không còn khớp. Vui lòng từ chối để nhân viên gửi lại.');
    if (record.workModel && record.workModel !== workModel) next.workModelWas = record.workModel; // như applyClockDay
    Object.assign(next, { recordType: 'WORK', workModel, checkInTime: at[0], checkOutTime: at.at(-1), segments: at.length === 4 ? [{ in: at[0], out: at[1] }, { in: at[2], out: at[3] }] : null, manualTimes: true, emptied: false });
    recomputeWorkFields(next, dept, appData);
  } else if (type === 'BUSINESS' && record.recordType === 'ABSENT') { next.recordType = 'BUSINESS_TRIP'; stampDayCredit(next, dept, appData); }
  if (next.recordType !== 'ABSENT') delete next.absence; // giải trình được duyệt: không còn là ngày vắng
  return next;
}
// Nhân Sự không tự sửa công của chính mình, trừ khi có quyền riêng. → true nếu đang sửa công của mình (nơi gọi phải báo, xem lib/attendanceSelfEdit.js).
function assertMayEditOwn(user, employeeCode, profiles, what = 'công') {
  const own = (profiles || []).some(p => p.employeeCode === employeeCode && p.username && p.username === user.username);
  if (own && !user.perms?.hrAttendanceSelfEdit) throw new HttpError(403, `Bạn không được tự sửa ${what} của mình. Nhờ người khác trong Nhân Sự, hoặc cần quyền "Tự Sửa Công Của Mình"`);
  return own;
}
// Ngày vắng không có đơn: Nhân Sự quyết định trừ lương hay không. Trừ = nghỉ không lương một ngày công, bảng lương tính như mọi ngày không lương.
const ABSENCE_LABEL = 'Vắng không có đơn, trừ lương';
// Máy chấm công gửi bù giờ sau khi đã trừ lương: hệ thống không tự đổi quyết định của Nhân Sự, chỉ báo để xem lại.
const absenceHasClock = (record) => record?.absence?.action === 'DEDUCT' && !!record.clockIn;
// place: { dept, appData } để tính lại ngày công khi bỏ quyết định của ngày có giờ chấm.
function decideAbsence(record, action, reason, actor, place = {}) {
  const { absence, ...rec } = record, held = absence?.action === 'DEDUCT' && rec.recordType === 'LEAVE_UNPAID';
  const base = held && absence.before ? { ...rec, ...absence.before, leavePay: undefined, leaveLabel: undefined } : { ...rec };
  if (base.recordType === 'WORK' && !base.checkInTime && !base.checkOutTime && !base.clockIn) base.recordType = 'ABSENT'; // đơn nghỉ bị huỷ để lại ngày công trống: thực ra là vắng
  if (action === 'UNDO') {
    const out = { ...base, updatedAt: nowVN() };
    if (held && out.recordType === 'ABSENT' && !out.manualType && out.clockIn) { // có đi làm: về ngày công theo giờ máy
      Object.assign(out, { recordType: 'WORK', emptied: false, ...(out.manualTimes ? {} : { checkInTime: out.clockIn, checkOutTime: out.clockOut }) });
      recomputeWorkFields(out, place.dept, place.appData);
    }
    return out;
  }
  if (base.recordType !== 'ABSENT') throw new HttpError(409, 'Ngày này không còn là ngày vắng, vui lòng Tải Lại');
  const next = { action, reason, by: actor.username, byName: actor.name || actor.username, at: nowVN(), before: { recordType: base.recordType, manualType: base.manualType ?? false, emptied: base.emptied ?? false } };
  if (action === 'KEEP') return { ...base, absence: next, updatedAt: nowVN() };
  return { ...base, recordType: 'LEAVE_UNPAID', manualType: true, emptied: false, leavePay: undefined, leaveLabel: ABSENCE_LABEL, absence: next, updatedAt: nowVN() };
}
function absentRecord(employeeCode, workDate, workModel) {
  return { id: Date.now() * 1000 + Math.floor(Math.random() * 1000), ...defaultAttendanceRecord(employeeCode, workDate, workModel), recordType: 'ABSENT' };
}

function assertValidManualAttendanceEdit(payload) {
  const patch = {};
  if (payload.recordType !== undefined) {
    if (!ATTENDANCE_RECORD_TYPES.has(payload.recordType)) throw new HttpError(400, 'Loại bản ghi công không hợp lệ');
    patch.recordType = payload.recordType;
  }
  if (payload.checkInTime !== undefined) {
    if (payload.checkInTime !== null && Number.isNaN(new Date(payload.checkInTime).getTime())) throw new HttpError(400, 'Giờ vào không hợp lệ');
    patch.checkInTime = payload.checkInTime;
  }
  if (payload.checkOutTime !== undefined) {
    if (payload.checkOutTime !== null && Number.isNaN(new Date(payload.checkOutTime).getTime())) throw new HttpError(400, 'Giờ ra không hợp lệ');
    patch.checkOutTime = payload.checkOutTime;
  }
  if (patch.checkInTime && patch.checkOutTime && new Date(patch.checkOutTime) < new Date(patch.checkInTime)) {
    throw new HttpError(400, 'Giờ ra phải sau giờ vào');
  }
  if (payload.note !== undefined) patch.note = String(payload.note || '').trim().slice(0, 200) || null;
  return patch;
}

// Nhân Sự có đổi giờ không? Form chỉ có giờ:phút (mất phần giây) và ngày chỉ có 1 lần chấm thì 1 trong 2 ô để trống:
// so theo tập các phút, không so từng ô.
function changedTimes(patch, record) {
  if (patch.checkInTime === undefined && patch.checkOutTime === undefined) return false;
  const minutes = (...times) => [...new Set(times.filter(Boolean).map(t => Math.floor(new Date(t).getTime() / 60000)))].sort().join();
  return minutes(patch.checkInTime, patch.checkOutTime) !== minutes(record.checkInTime, record.checkOutTime);
}
// Nhân Sự ghi tay "Nghỉ ốm": trả lương theo loại Bản thân ốm trong danh mục, đúng như khi có đơn.
function manualLeavePay(recordType, appData) {
  const types = require('./leaveTypes');
  return recordType === 'SICK_LEAVE' ? types.resolveTypes(appData?.[types.CONFIG_KEY]).find(x => x.id === 'SICK').pay : undefined;
}
function applyManualAttendanceEdit(record, payload, actorUsername, appData) {
  const patch = assertValidManualAttendanceEdit(payload);
  const updated = Object.assign({}, record, patch);
  // Nhân Sự đã đổi giờ: lượt đồng bộ máy chấm công sau không được ghi đè.
  if (changedTimes(patch, record)) { updated.manualTimes = true; updated.segments = null; } // sửa tay ca gãy: xét theo giờ đến đầu ngày và giờ về cuối ngày
  if (patch.recordType && patch.recordType !== record.recordType) { updated.manualType = true; updated.leavePay = manualLeavePay(patch.recordType, appData); updated.leaveLabel = undefined; updated.absence = undefined; }
  if (updated.checkInTime && updated.checkOutTime && updated.checkInTime !== updated.checkOutTime) {
    updated.hoursWorked = Math.round(((new Date(updated.checkOutTime) - new Date(updated.checkInTime)) / 3600000) * 100) / 100;
  }
  if (updated.emptied && (updated.recordType !== record.recordType || changedTimes(patch, record))) updated.emptied = false; // chỉ thêm ghi chú thì vẫn là bản ghi trống
  updated.updatedAt = nowVN();
  updated.note = `${updated.note ? updated.note + '; ' : ''}Đã sửa tay bởi ${actorUsername}`.trim();
  return updated;
}

// ===== Phép năm (Phần E.6) =====

const BASE_ANNUAL_DAYS = 12;
const SENIORITY_YEARS_PER_EXTRA_DAY = 5;

// startDate: ngày vào làm (ISO); year: năm cần tính. Nếu vào làm giữa năm -> pro-rate theo số tháng
// còn lại trong năm đó; nếu đã làm đủ từ đầu năm -> đủ 12 (+ thâm niên).
// policy: quy định phép ở Cấu Hình (lib/annualLeave.js); không truyền thì 12 ngày, 5 năm cộng 1 ngày.
// seniorFrom: ngày tính thâm niên khi khác ngày vào làm (người tái tuyển tính tiếp thâm niên).
function computeAnnualLeaveDays(startDateStr, year, policy = {}, seniorFrom = null) {
  const baseDays = Number(policy.baseDays) || BASE_ANNUAL_DAYS, perExtra = policy.seniorityYears ?? SENIORITY_YEARS_PER_EXTRA_DAY;
  const start = new Date(startDateStr + 'T00:00:00');
  const yearStart = new Date(`${year}-01-01T00:00:00`);
  const seniorityYears = Math.max(0, Math.floor((new Date(`${year}-12-31`) - (seniorFrom ? new Date(seniorFrom + 'T00:00:00') : start)) / (365.25 * 86400000)));
  const seniorityBonus = perExtra > 0 ? Math.floor(seniorityYears / perExtra) : 0;
  if (start <= yearStart) {
    return Math.round((baseDays + seniorityBonus) * 10) / 10;
  }
  // LỖI ĐÃ VÁ (đợt audit chuyên sâu mới, mức Trung bình): `start` dựng bằng giờ LOCAL (không hậu tố Z,
  // dòng trên) — so sánh đúng phải dùng getFullYear() (local) như phần còn lại của hàm, không phải
  // getUTCFullYear(). Trên máy chủ giờ VN (UTC+7), mốc "<năm sau>-01-01T00:00:00" local ứng với
  // "<năm sau -1>-12-31T17:00:00Z" UTC — getUTCFullYear() trả về NĂM TRƯỚC, khiến điều kiện chặn không
  // kích hoạt cho đúng trường hợp cần chặn nhất (startDate = 1/1 năm sau, tính quỹ phép năm TRƯỚC khi
  // nhân viên còn chưa đi làm) — hàm rơi vào nhánh pro-rate và trả về BASE_ANNUAL_DAYS đầy đủ thay vì 0.
  if (start.getFullYear() > year) return 0;
  // Tháng vào làm (Quy Định Phép): FULL tính cả tháng đó, HALF chỉ tính khi vào từ ngày 15 trở về trước, NONE tính từ tháng sau.
  const skipFirst = policy.joinMonth === 'NONE' || (policy.joinMonth === 'HALF' && start.getDate() > 15);
  const monthsRemaining = 12 - start.getMonth() - (skipFirst ? 1 : 0);
  const proRated = Math.round((baseDays / 12) * monthsRemaining * 10) / 10;
  return Math.round((proRated + seniorityBonus) * 10) / 10;
}

// LỖI THẬT PRODUCTION đã vá (12/2026, phát hiện qua Nhật Ký Lỗi Hệ Thống — "Cannot insert the value NULL
// into column 'Id', table '...LeaveBalances'"): object trả về TRƯỚC ĐÂY thiếu hẳn field `id` — leaveBalances
// là bảng riêng (DEDICATED_TABLES, lib/recordStore.js), insertDedicatedRecord() đọc THẲNG `record.id` để
// ghi vào cột Id (không tự sinh nếu thiếu, chỉ tự sinh lại khi ĐỤNG ID cũ đã có — thiếu hẳn id thì ném lỗi
// NULL ngay từ lần INSERT đầu, không rơi vào nhánh tự sinh lại đó). Vì đây là CÁCH DUY NHẤT TỰ ĐỘNG tạo
// mới 1 dòng leaveBalances (ngoài ra còn có route tạo TAY qua UI "Tạo/Sửa Phép Năm" — POST /api/create/
// leaveBalances, lib/createValidation.js — nhưng route đó KHÔNG đi qua hàm này, tự cấp id riêng ở
// validateAndPrepareCreate() nên không bị lỗi này), lỗi này khiến TOÀN BỘ nhân viên — từ lúc tính năng ra
// đời — KHÔNG BAO GIỜ được TỰ ĐỘNG tạo quỹ Phép Năm (cả lúc Onboarding hoàn tất lẫn job rollover hằng năm,
// xem routes/records.js::syncLeaveBalanceOnOnboardingCompletion() và jobs/leaveBalanceYearRollover.js),
// chặn oan mọi yêu cầu xin nghỉ Phép Năm (remaining mặc định 0) cho tới khi HR tạo tay bù lại.
function defaultLeaveBalance(employeeCode, year, totalDays) {
  return { id: Date.now() + Math.floor(Math.random() * 1000), employeeCode, year, totalDays, usedDays: 0, createdAt: nowVN(), updatedAt: nowVN() };
}

// Gọi lúc HR_Process (ONBOARDING) Stage=COMPLETED — idempotent (không tạo trùng nếu đã có balance năm
// hiện tại cho employeeCode này, VD Onboarding hoàn tất lại lần 2 do sửa quy trình trước đó).
function ensureLeaveBalanceForYear(list, employeeCode, startDateStr, year, policy = {}, seniorFrom = null) {
  const arr = list || [];
  const existing = arr.find(b => b.employeeCode === employeeCode && b.year === year);
  if (existing) return { list: arr, created: null };
  const totalDays = computeAnnualLeaveDays(startDateStr, year, policy, seniorFrom);
  const created = { ...defaultLeaveBalance(employeeCode, year, totalDays), baseDays: Number(policy.baseDays) || BASE_ANNUAL_DAYS };
  return { list: [...arr, created], created };
}

// Đơn giá ngày công quy đổi phép chưa nghỉ (Phần E.6) — dùng khi Offboarding (task SETTLEMENT).
// HO: lương cơ bản / 22; Siêu thị: lương cơ bản / (tổng giờ công chuẩn tháng theo roster / 8h quy đổi)
// — đơn giản hoá vế Siêu thị: dùng luôn 26 ngày công/tháng (lịch làm việc đủ tuần, không cần dựng lại
// "tổng giờ công chuẩn tháng theo roster" phức tạp cho 1 con số tham khảo không ràng buộc — xem ghi chú
// đầu file mục 5, đây CHỈ là số hiển thị tham khảo cho HR, không phải nghiệp vụ tính lương chính thức).
function computeLeavePayoutInfo(baseSalary, remainingDays, workModel) {
  if (!baseSalary || remainingDays <= 0) return { remainingDays: Math.max(0, remainingDays || 0), dailyRate: 0, amount: 0 };
  const divisor = workModel === 'SHIFT_BASED' ? 26 : 22;
  const dailyRate = Math.round(baseSalary / divisor);
  return { remainingDays, dailyRate, amount: Math.round(dailyRate * remainingDays) };
}

// appData (tuỳ chọn) — CHỈ cần cho leaveType 'HOURLY' để đọc attendanceHoConfig.standardHoursPerDay (số
// giờ công chuẩn/ngày, quy đổi ra daysCount phân số) — nếu thiếu, mặc định 8 giờ/ngày.
// person ({ workModel, dept }): để biết thứ 7 có phải ngày làm của nhân viên khối HO không.
const isRealDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(new Date(`${d}T00:00:00`).getTime()) && localDateStr(new Date(`${d}T00:00:00`)) === d; // ngày có thật, đúng YYYY-MM-DD
// Hai khối giờ làm trong ngày, bỏ giờ nghỉ giữa giờ (phút tính từ 00:00). Ca gãy là hai buổi; ca liền thì nghỉ giữa giờ coi như nằm giữa ca.
// Người được đi muộn, về sớm: chia theo ca gốc rồi cắt phần không phải làm.
function workBlocks(shift, hoConfig, workModel) {
  if (shift.full) return workBlocks({ ...shift, ...shift.full, full: null }, hoConfig, workModel).map(([a, b], i) => { const lo = shift.segments[i]?.startMin ?? shift.startMin, hi = shift.segments[i]?.endMin ?? shift.endMin, two = shift.segments.length === 2; return [Math.max(a, two ? lo : shift.startMin), Math.min(b, two ? hi : shift.endMin)]; }).map(([a, b]) => [a, Math.max(a, b)]);
  if (shift.segments.length === 2) return shift.segments.map(x => [x.startMin, x.endMin]);
  const len = shift.endMin - shift.startMin, std = (Number(hoConfig?.standardHoursPerDay) || 8) * 60;
  const rest = workModel === 'OFFICE_HOURS' ? (len > 300 ? Math.max(Number(shift.breakMinutes ?? hoConfig?.breakMinutes ?? 60) || 0, len - std) : 0) : Math.max(0, len - std), half = (len - Math.min(rest, len / 2)) / 2;
  return [[shift.startMin, shift.startMin + half], [shift.endMin - half, shift.endMin]];
}
const clockOf = (m) => { const x = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const round4 = (n) => Math.round((n + Number.EPSILON) * 10000) / 10000; // số ngày phép lưu 4 số lẻ (1 giờ = 0,125 ngày) để cộng nhiều đơn không lệch
// Tổng giờ, tổng ngày nghỉ của một đơn đã kiểm (assertValidLeaveRequest) và phần tính từng ngày, chỉ giờ làm việc: bỏ ngày nghỉ, ngày lễ, giờ nghỉ trưa. 1 ngày = số giờ chuẩn.
function leaveBreakdown(v, appData, person) {
  const ho = appData?.attendanceHoConfig, std = Number(ho?.standardHoursPerDay) || 8, model = person?.workModel || 'OFFICE_HOURS', code = person?.profile?.employeeCode || person?.employeeCode;
  const blocksOf = (day) => { const s = resolveDayShift(model, day, (appData?.shiftRoster || []).find(r => r.workDate === day && r.status !== 'CANCELLED' && (!code || !r.employeeCode || r.employeeCode === code)), appData || {}, person?.dept, code); return s ? workBlocks(s, ho, model) : []; }, text = (list) => list.map(([a, b]) => `${clockOf(a)} – ${clockOf(b)}`).join(', ');
  if (v.unit !== 'DAY') { const cut = blocksOf(v.fromDate).map(([a, b]) => [Math.max(a, v.startMin), Math.min(b, v.endMin)]).filter(([a, b]) => b > a); return { hours: v.hours, days: v.daysCount, list: [{ day: v.fromDate, work: text(cut) || `${v.startTime} – ${v.endTime}`, hours: v.hours, days: v.daysCount }] }; }
  const sat = new Map((v.saturdayDays || []).map((d, i) => [d, Number(v.saturdayCredits?.[i]) || 1]));
  const list = listDatesInRange(v.fromDate, v.toDate).map(day => {
    const off = isHolidayDate(day, appData?.publicHolidays) ? 'Nghỉ lễ' : isWeekendDate(day) && !sat.has(day) ? 'Ngày nghỉ' : (v.offDays || []).includes(day) ? 'Không có ca' : '', days = off ? 0 : isWeekendDate(day) ? sat.get(day) : 1;
    return { day, off, work: off || text(blocksOf(day)) || 'Chưa phân ca', hours: round2(days * std), days };
  });
  return { hours: round2(v.daysCount * std), days: v.daysCount, list };
}
// Nghỉ nửa ngày hoặc vài giờ trong một ngày.
function partDayLeave(payload, type, unit, appData, person, common) {
  const day = String(payload.fromDate || '').trim(), hoConfig = appData?.attendanceHoConfig, workModel = person?.workModel || 'OFFICE_HOURS', std = Number(hoConfig?.standardHoursPerDay) || 8;
  if (!isRealDate(day)) throw new HttpError(400, 'Ngày nghỉ không hợp lệ');
  const shift = resolveDayShift(workModel, day, (appData?.shiftRoster || []).find(r => r.workDate === day && r.status !== 'CANCELLED'), appData || {}, person?.dept, person?.profile?.employeeCode || person?.employeeCode);
  if (!shift && workModel === 'OFFICE_HOURS') throw new HttpError(400, 'Ngày này không phải ngày làm việc của bạn');
  if (!shift && unit === 'HALF') throw new HttpError(400, 'Ngày này chưa có ca nên chưa biết nửa ngày là mấy giờ. Vui lòng chọn Theo giờ');
  const blocks = shift ? workBlocks(shift, hoConfig, workModel) : null, total = blocks ? blocks.reduce((s, [a, b]) => s + b - a, 0) : std * 60;
  let from, to, minutes, daysCount;
  if (unit === 'HALF') {
    if (shift.credit === 0.5) throw new HttpError(400, 'Ngày này bạn chỉ làm nửa ngày, vui lòng chọn Cả ngày');
    if (!['AM', 'PM'].includes(payload.half)) throw new HttpError(400, 'Vui lòng chọn buổi nghỉ');
    [from, to] = blocks[payload.half === 'AM' ? 0 : 1]; minutes = to - from; daysCount = 0.5;
    if (minutes < 1) throw new HttpError(400, 'Buổi này bạn không phải làm việc nên không cần xin nghỉ');
  } else {
    from = timeStrToMinutes(String(payload.startTime || '').trim()); to = timeStrToMinutes(String(payload.endTime || '').trim());
    if (from == null || to == null) throw new HttpError(400, 'Vui lòng nhập đúng Từ giờ, Đến giờ');
    if (shift && shift.endMin > 1440) { if (from < shift.startMin) from += 1440; if (to < shift.startMin || to <= from) to += 1440; } // ca đêm
    if (to === 0) to = 1440; // nghỉ đến hết ca tan lúc 0 giờ
    if (to <= from) throw new HttpError(400, 'Đến giờ phải sau Từ giờ');
    if ((to - from) % 30) throw new HttpError(400, 'Nghỉ theo giờ tính theo nấc 30 phút, ví dụ 14:00 đến 15:30');
    minutes = blocks ? blocks.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0) : to - from;
    if (!minutes) throw new HttpError(400, `Khoảng giờ này nằm ngoài giờ làm việc (${clockOf(shift.startMin)} – ${clockOf(shift.endMin)})`);
    if (minutes < 60) throw new HttpError(400, 'Nghỉ theo giờ ít nhất 1 giờ làm việc');
    if (minutes >= total || minutes > std * 60) throw new HttpError(400, 'Nghỉ hết giờ làm trong ngày, vui lòng chọn Cả ngày');
    daysCount = round4(minutes / 60 / std);
  }
  if (type.maxDays !== null && daysCount > type.maxDays) throw new HttpError(400, `"${type.label}" tối đa ${String(type.maxDays).replace('.', ',')} ngày`);
  const hours = round2(minutes / 60);
  return { ...common, ...(unit === 'HALF' ? { half: payload.half } : {}), fromDate: day, toDate: day, daysCount, startTime: clockOf(from), endTime: clockOf(to), startMin: Math.round(from), endMin: Math.round(to), hours, ...(type.group === 'COMP' ? { compHours: hours } : {}) };
}
// Phút bắt đầu, kết thúc tính từ 00:00 của ngày công; ca đêm vượt quá 1440. Đơn cũ không lưu sẵn thì suy từ giờ.
function leaveMinutes(leave) {
  if (Number.isFinite(leave.startMin) && Number.isFinite(leave.endMin)) return [leave.startMin, leave.endMin];
  const a = timeStrToMinutes(leave.startTime), b = timeStrToMinutes(leave.endTime);
  return a === null || b === null || a === undefined || b === undefined ? null : [a, b <= a ? b + 1440 : b];
}
// Đơn khác của cùng người trùng ngày (cùng ngày mà cả hai đều nghỉ một phần thì xét trùng giờ). Dùng cho cả lúc nộp lẫn lúc xem trước.
// Đơn có tính nghỉ ngày này không: ngày Nhân Sự đã bỏ khi duyệt (keptDays) là ngày đi làm bình thường.
const leaveCovers = (leave, day) => leave.fromDate <= day && (leave.toDate || leave.fromDate) >= day && !leave.keptDays?.includes(day);
function assertNoLeaveOverlap(leaves, employeeCode, valid) {
  const hit = (leaves || []).find(r => {
    if (r.employeeCode !== employeeCode || !(['PENDING', 'APPROVED'].includes(r.status) || (r.status === 'CANCELLED' && r.effects === true))) return false; // vừa huỷ, chưa trả xong ngày công
    if (valid.toDate < r.fromDate || valid.fromDate > (r.toDate || r.fromDate)) return false;
    if (r.keptDays?.length && r.status === 'APPROVED' && !listDatesInRange(valid.fromDate, valid.toDate).some(d => leaveCovers(r, d))) return false;
    const a = isHourlyLeave(valid) && isHourlyLeave(r) ? leaveMinutes(valid) : null, b = a && leaveMinutes(r);
    return a && b ? a[0] < b[1] && b[0] < a[1] : true;
  });
  if (!hit) return;
  const range = [hit.fromDate, hit.toDate || hit.fromDate].map(d => d.split('-').reverse().join('/')), when = `${range[0] === range[1] ? range[0] : `${range[0]} – ${range[1]}`}${hit.startTime ? `, ${hit.startTime} – ${hit.endTime}` : ''}`;
  throw new HttpError(409, hit.status === 'CANCELLED' ? 'Đơn vừa huỷ của những ngày này đang được hoàn tất, vui lòng nộp lại sau khoảng 10 phút'
    : hit.status === 'APPROVED' ? `Bạn đã có 1 đơn nghỉ phép ĐÃ ĐƯỢC DUYỆT (${when}) trùng khoảng ngày này — huỷ đơn cũ trước nếu muốn nộp lại` : `Bạn đã có 1 đơn nghỉ phép khác đang chờ duyệt trùng khoảng ngày này (${when})`);
}
// Thứ hai và chủ nhật của tuần chứa các ngày này: cần đọc ca trọn tuần để biết tuần đó đã xếp lịch chưa.
// around: lấy rộng thêm bấy nhiêu tuần mỗi bên.
function weekRange(fromDate, toDate, around = 0) {
  const move = (day, n) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + n); return localDateStr(d); }, dow = (day) => (new Date(`${day}T00:00:00`).getDay() + 6) % 7;
  return { from: move(fromDate, -dow(fromDate) - around * 7), to: move(toDate, 6 - dow(toDate) + around * 7) };
}
// Up lịch bằng file ghi ngày nghỉ bằng cách huỷ ca cũ (routes/shiftRosterImport.js): khác với ca bị huỷ tay.
const ROSTER_OFF_NOTE = 'Nghỉ theo file lịch';
// Siêu thị nghỉ việc riêng, ốm, thai sản: ngày nào phải đi làm. → { offDays: ngày thường không tính, weekend: thứ 7, chủ nhật có tính }
// Tuần đã xếp từ 5 ngày: theo đúng ngày có ca. Tuần xếp chưa xong: thứ 2 – thứ 6, thứ 7 và chủ nhật có ca chỉ bù cho đủ 5 ngày. Tuần có ngày lễ thì mốc 5 ngày bớt đi số ngày lễ.
// Ca ngày thường bị huỷ tay vẫn tính (quản lý hay huỷ để xếp người khác trước khi người ốm kịp nộp đơn); ca cuối tuần bị huỷ tay chỉ tính khi không còn ngày nào khác.
// strict (phép năm, nghỉ bù, không lương): tuần đã xếp đủ lịch mà cả khoảng nghỉ không có ca nào thì không có gì để nghỉ, không lấy tạm ngày trống.
function storeLeaveDays(fromDate, toDate, roster, publicHolidays, strict = false) {
  const weekOf = (d) => weekRange(d, d).from, days = listDatesInRange(fromDate, toDate).filter(d => !isHolidayDate(d, publicHolidays)), live = new Set(), any = new Set(), off = new Set(), planned = {}, used = {};
  for (const r of roster) {
    if (r.status === 'CANCELLED' && String(r.note || '').startsWith(ROSTER_OFF_NOTE)) { off.add(r.workDate); continue; }
    any.add(r.workDate); if (r.status !== 'CANCELLED') live.add(r.workDate);
  }
  for (const d of any) if (!isHolidayDate(d, publicHolidays)) planned[weekOf(d)] = (planned[weekOf(d)] || 0) + 1;
  const need = (d) => 5 - listDatesInRange(weekOf(d), weekRange(d, d).to).filter(x => !isWeekendDate(x) && isHolidayDate(x, publicHolidays)).length; // tuần có ngày lễ thì bớt số ngày phải xếp
  const isOff = (d) => off.has(d) && !any.has(d), full = (d) => (planned[weekOf(d)] || 0) >= Math.max(1, need(d)), plain = days.filter(d => !isWeekendDate(d));
  let offDays = plain.filter(d => isOff(d) || (!any.has(d) && full(d)));
  for (const d of plain) if (!offDays.includes(d)) used[weekOf(d)] = (used[weekOf(d)] || 0) + 1;
  const weekend = new Set();
  for (const d of days) if (isWeekendDate(d) && live.has(d) && (full(d) || (used[weekOf(d)] || 0) < need(d))) { weekend.add(d); used[weekOf(d)] = (used[weekOf(d)] || 0) + 1; }
  if (!strict && offDays.length === plain.length && !weekend.size) { // không còn ngày nào: lấy ca cuối tuần bị huỷ tay, rồi tới ngày thường chưa có dòng ca; ngày ghi rõ là nghỉ thì không
    for (const d of days) if (isWeekendDate(d) && any.has(d)) weekend.add(d);
    if (!weekend.size) offDays = offDays.filter(isOff);
  }
  return { offDays, weekend };
}
// Quy Định Phép chặn nghỉ thứ 7, chủ nhật ở siêu thị này: báo rõ ngày có ca đang vướng.
function assertStoreWeekendAllowed(fromDate, toDate, appData, person, policy) {
  if (!require('./annualLeave').blocksWeekend(policy, person.dept)) return;
  const days = (appData?.shiftRoster || []).filter(r => r.status !== 'CANCELLED' && r.workDate >= fromDate && r.workDate <= toDate && isWeekendDate(r.workDate) && !isHolidayDate(r.workDate, appData?.publicHolidays)).map(r => r.workDate).sort();
  if (days.length) throw new HttpError(400, `Siêu thị của bạn không cho nghỉ thứ 7, chủ nhật có ca (${[...new Set(days)].map(d => d.split('-').reverse().slice(0, 2).join('/')).join(', ')}). Vui lòng chọn ngày khác hoặc liên hệ quản lý`);
}
function assertValidLeaveRequest(payload, appData, person) {
  const leaveTypes = require('./leaveTypes'), type = leaveTypes.pickType(appData?.[leaveTypes.CONFIG_KEY], payload), leaveType = type.group, unit = String(payload.unit || 'DAY');
  if (!type.units.includes(unit)) throw new HttpError(400, `"${type.label}" chỉ nghỉ được: ${type.units.map(u => leaveTypes.UNITS[u].toLowerCase()).join(', ')}`);
  const reason = String(payload.reason || '').trim().slice(0, 500), common = { leaveType, typeId: type.id, typeLabel: type.label, pay: type.pay, unit, reason };
  const policy = require('./annualLeave').resolvePolicy(appData?.leavePolicy), isStorePerson = person?.workModel === 'SHIFT_BASED', byPolicy = leaveTypes.FIXED.has(type.id);
  if (unit !== 'DAY') { const v = partDayLeave(payload, type, unit, appData, person, common); if (isStorePerson && byPolicy) assertStoreWeekendAllowed(v.fromDate, v.toDate, appData, person, policy); return v; }

  const fromDate = String(payload.fromDate || '').trim();
  const toDate = String(payload.toDate || '').trim();
  if (!isRealDate(fromDate)) throw new HttpError(400, 'Ngày bắt đầu nghỉ không hợp lệ');
  if (!isRealDate(toDate)) throw new HttpError(400, 'Ngày kết thúc nghỉ không hợp lệ');
  if (new Date(toDate) < new Date(fromDate)) throw new HttpError(400, 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu');
  const calendarDaysCount = Math.round((new Date(toDate) - new Date(fromDate)) / 86400000) + 1, limit = leaveType === 'MATERNITY' ? leaveTypes.MATERNITY_LIMIT : leaveTypes.DAY_LIMIT;
  if (calendarDaysCount > limit) throw new HttpError(400, `Không thể nộp 1 đơn nghỉ quá ${limit} ngày liên tục`);
  // Chỉ tính ngày phải đi làm: nhóm HO làm thứ 7; siêu thị xem storeLeaveDays().
  // Phép năm, nghỉ bù, không lương ở siêu thị theo Quy Định Phép: tính theo lịch ca, hoặc cách cũ (ngày thường luôn tính, thứ 7, chủ nhật không tính).
  if (isStorePerson && byPolicy) assertStoreWeekendAllowed(fromDate, toDate, appData, person, policy);
  const store = isStorePerson && (!byPolicy || policy.storeDays === 'ROSTER') ? storeLeaveDays(fromDate, toDate, appData?.shiftRoster || [], appData?.publicHolidays, byPolicy) : null;
  const restCredit = (d) => (person?.workModel === 'OFFICE_HOURS' ? saturdayCredit(person.dept, d, appData?.attendanceHoConfig) : store?.weekend.has(d) ? 1 : null), offDays = store ? store.offDays : [];
  const daysCount = countLeaveDaysExcludingRestDays(fromDate, toDate, appData?.publicHolidays, restCredit) - offDays.length;
  if (daysCount <= 0) throw new HttpError(400, 'Khoảng nghỉ này không có ngày làm việc nào (toàn bộ rơi vào Thứ 7/Chủ Nhật/ngày lễ hoặc ngày lịch ca ghi nghỉ) — vui lòng kiểm tra lại');
  if (type.maxDays !== null && daysCount > type.maxDays) throw new HttpError(400, `"${type.label}" tối đa ${String(type.maxDays).replace('.', ',')} ngày, đơn này ${String(daysCount).replace('.', ',')} ngày. Muốn nghỉ thêm thì nộp đơn khác bằng phép năm hoặc không lương`);
  const saturdayDays = listDatesInRange(fromDate, toDate).filter(d => restCredit(d) && !isHolidayDate(d, appData?.publicHolidays));
  const compHours = leaveType === 'COMP' ? { compHours: Math.round(daysCount * (Number(appData?.attendanceHoConfig?.standardHoursPerDay) || 8) * 100) / 100 } : {};
  return { ...common, fromDate, toDate, daysCount, ...compHours, holidayDays: listDatesInRange(fromDate, toDate).filter(d => isHolidayDate(d, appData?.publicHolidays)), offDays, saturdayDays, saturdayCredits: saturdayDays.map(restCredit), saturdayDept: person?.dept || null };
}

// Tổng số ngày của đơn này và các đơn nghỉ liền nhau (chờ duyệt, đã duyệt): giữa hai đơn không có buổi làm việc nào. Dùng xét mốc nghỉ dài ngày, để chia nhỏ đơn không né được cấp duyệt thêm.
// Đơn nghỉ theo giờ không tính. leaves: đơn của chính người này; ngày thường ở siêu thị chưa xếp ca coi là ngày làm việc.
function leaveRunDays(v, leaves, appData, person) {
  if (v.unit === 'HOUR') return v.daysCount;
  const store = person?.workModel === 'SHIFT_BASED', live = new Set((appData?.shiftRoster || []).filter(r => r.status !== 'CANCELLED').map(r => r.workDate)), holiday = (d) => isHolidayDate(d, appData?.publicHolidays);
  const rests = (from, to) => { // mọi ngày nằm giữa hai đơn đều là ngày nghỉ
    const days = listDatesInRange(from, to).slice(1, -1); if (days.length > 14) return false; if (!days.length) return true;
    if (!store) return days.every(d => holiday(d) || (isWeekendDate(d) && !saturdayCredit(person?.dept, d, appData?.attendanceHoConfig)));
    const off = new Set(storeLeaveDays(days[0], days.at(-1), appData?.shiftRoster || [], appData?.publicHolidays, true).offDays); return days.every(d => !live.has(d) && (holiday(d) || isWeekendDate(d) || off.has(d)));
  };
  const list = [...(leaves || []).filter(l => ['PENDING', 'APPROVED'].includes(l.status) && l.unit !== 'HOUR' && !['HOURLY', 'COMP_HOURLY'].includes(l.leaveType) && l.fromDate), v].sort((a, b) => a.fromDate.localeCompare(b.fromDate) || String(a.half || '').localeCompare(String(b.half || '')));
  // Nghỉ sáng thì chiều còn làm, nghỉ chiều thì sáng đã làm: không nối qua buổi đó.
  // Ngày Nhân Sự đã bỏ khỏi đơn (keptDays) là ngày có đi làm: cũng không nối.
  const joined = (a, b) => { const end = a.toDate || a.fromDate; if (a.keptDays?.includes(end) || b.keptDays?.includes(b.fromDate)) return false; return end === b.fromDate ? true : a.half !== 'AM' && b.half !== 'PM' && rests(end, b.fromDate); };
  let i = list.indexOf(v), j = i; while (i > 0 && joined(list[i - 1], list[i])) i--; while (j < list.length - 1 && joined(list[j], list[j + 1])) j++;
  return Math.round(list.slice(i, j + 1).reduce((s, l) => s + (Number(l.daysCount) || 0), 0) * 1e4) / 1e4;
}

// Đơn này có làm đổi tiền lương không (trừ lương hoặc BHXH trả). Đơn nộp trước v33.03 không lưu ai trả lương: chỉ không lương và việc riêng bị trừ.
const leaveAffectsPay = (leave) => (leave.pay ? leave.pay !== 'COMPANY' : ['UNPAID', 'PERSONAL'].includes(leave.leaveType));

// Đếm số ngày làm việc THẬT trong khoảng [fromDate, toDate] (cả 2 đầu mút) — loại trừ Thứ 7/Chủ Nhật
// (isWeekendDate()) và ngày lễ đã cấu hình (isHolidayDate()). Dùng cho ANNUAL/UNPAID — xem chú thích tại
// assertValidLeaveRequest()/buildLeaveAttendanceRecords().
function countLeaveDaysExcludingRestDays(fromDate, toDate, publicHolidays, satCredit = () => null) {
  return listDatesInRange(fromDate, toDate).filter(d => !isHolidayDate(d, publicHolidays)).reduce((sum, d) => sum + (isWeekendDate(d) ? satCredit(d) || 0 : 1), 0);
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao — phát hiện thêm khi vá #3/#5 ở trên, CÙNG
// GỐC LỖI toISOString()): trước đây dùng cur.toISOString().slice(0,10) — trên máy chủ chạy giờ VN
// (UTC+7), `cur`/`end` là mốc "00:00:00 giờ LOCAL" nên toISOString() (luôn UTC) trả về NGÀY HÔM TRƯỚC cho
// MỌI phần tử (VD range 02/03→03/03 bị liệt kê thành 01/03→02/03) — làm sai lệch TOÀN BỘ ngày sinh bản
// ghi nghỉ phép/chấm công qua hàm này (buildLeaveAttendanceRecords()/buildLeaveCancelAttendanceReverts()/
// countLeaveDaysExcludingRestDays() ở trên). Dùng localDateStr() (giờ LOCAL, không quy đổi UTC).
function listDatesInRange(fromDate, toDate) {
  const dates = [];
  let cur = new Date(fromDate + 'T00:00:00');
  const end = new Date(toDate + 'T00:00:00');
  while (cur <= end) {
    dates.push(localDateStr(cur));
    cur = new Date(cur.getTime() + 86400000);
  }
  return dates;
}

function defaultLeaveRequest(employeeCode, valid, workModel) {
  return {
    employeeCode, leaveType: valid.leaveType, fromDate: valid.fromDate, toDate: valid.toDate,
    daysCount: valid.daysCount, reason: valid.reason, workModel,
    startTime: valid.startTime || null, endTime: valid.endTime || null,
    status: 'PENDING', approverUsername: null, approverName: null, decidedAt: null, rejectReason: null,
    affectedRosterIds: [], createdAt: nowVN(), updatedAt: nowVN()
  };
}

// ----- Nhân Sự xác nhận lại ngày nào tính nghỉ trước khi duyệt (v33.16). Chỉ đơn nghỉ cả ngày loại phép năm, nghỉ bù, không lương.
const canReviewLeaveDays = (leave) => (leave.unit || 'DAY') === 'DAY' && ['ANNUAL', 'COMP', 'UNPAID'].includes(leave.leaveType) && !isHourlyLeave(leave);
// Từng ngày của đơn: on = đang tính nghỉ; credit = số ngày trừ nếu tính.
function leaveDayPlan(leave, { publicHolidays, attendanceHoConfig, shiftTemplates, shiftRoster } = {}) {
  const sat = new Map((leave.saturdayDays || []).map((d, i) => [d, Number(leave.saturdayCredits?.[i]) || 1]));
  return listDatesInRange(leave.fromDate, leave.toDate).map(day => {
    const holiday = isHolidayDate(day, publicHolidays), weekend = isWeekendDate(day), roster = (shiftRoster || []).find(r => r.employeeCode === leave.employeeCode && r.workDate === day && r.status !== 'CANCELLED');
    const credit = weekend ? sat.get(day) || (leave.workModel === 'OFFICE_HOURS' && saturdayCredit(leave.saturdayDept, day, attendanceHoConfig)) || 1 : 1;
    return { day, holiday, on: !holiday && (weekend ? sat.has(day) : !(leave.offDays || []).includes(day)), credit, shift: roster ? resolveDayShift('SHIFT_BASED', day, roster, { shiftTemplates })?.label || 'Có ca' : '', rostered: !!roster };
  });
}
// picked: các ngày Nhân Sự chọn tính nghỉ. → phần sửa trên đơn, hoặc null nếu không khác đề xuất.
function reviewLeaveDays(leave, picked, reason, actor, data) {
  if (!canReviewLeaveDays(leave)) throw new HttpError(400, 'Loại đơn này không chọn lại từng ngày được');
  const plan = leaveDayPlan(leave, data), want = new Set((Array.isArray(picked) ? picked : []).map(String)), known = new Set(plan.filter(d => !d.holiday).map(d => d.day));
  if ([...want].some(d => !known.has(d))) throw new HttpError(400, 'Có ngày không thuộc đơn này hoặc là ngày lễ');
  if (!want.size) throw new HttpError(400, 'Phải chọn ít nhất một ngày tính nghỉ. Không ngày nào thì hãy Từ Chối đơn');
  if (plan.every(d => d.on === want.has(d.day))) return null;
  const why = String(reason || '').trim().slice(0, 300); if (!why) throw new HttpError(400, 'Vui lòng nhập lý do đổi ngày tính nghỉ');
  const on = plan.filter(d => want.has(d.day)), weekend = on.filter(d => isWeekendDate(d.day)), daysCount = Math.round(on.reduce((s, d) => s + d.credit, 0) * 100) / 100;
  return {
    daysCount, offDays: plan.filter(d => !d.holiday && !isWeekendDate(d.day) && !want.has(d.day)).map(d => d.day), saturdayDays: weekend.map(d => d.day), saturdayCredits: weekend.map(d => d.credit),
    ...(leave.leaveType === 'COMP' ? { compHours: Math.round(daysCount * (Number(data?.attendanceHoConfig?.standardHoursPerDay) || 8) * 100) / 100 } : {}),
    keptDays: plan.filter(d => (d.rostered || d.on) && !want.has(d.day)).map(d => d.day), // ngày bị bỏ khỏi đơn, hoặc không tính nghỉ mà có ca: vẫn đi làm, không huỷ ca
    dayReview: { by: actor.username, name: actor.name || actor.username, at: nowVN(), reason: why, before: leave.daysCount, after: daysCount }
  };
}

function applyApproveLeaveRequest(request, actorUsername, actorName, shiftRosterList) {
  if (request.status !== 'PENDING') throw new HttpError(400, 'Đơn nghỉ phép không còn ở trạng thái chờ duyệt');
  const updated = Object.assign({}, request, {
    status: 'APPROVED', approverUsername: actorUsername, approverName: actorName,
    decidedAt: nowVN(), updatedAt: nowVN()
  });
  updated.eSigns = esign.add(request, { username: actorUsername, name: actorName }, 'Duyệt đơn nghỉ', updated.decidedAt);
  let affectedRosterIds = [];
  if (request.workModel === 'SHIFT_BASED') {
    affectedRosterIds = (shiftRosterList || [])
      .filter(r => r.employeeCode === request.employeeCode && r.status !== 'CANCELLED'
        && r.workDate >= request.fromDate && r.workDate <= request.toDate)
      .map(r => r.id);
    updated.affectedRosterIds = affectedRosterIds;
  }
  return { updated, affectedRosterIds };
}

function applyRejectLeaveRequest(request, actorUsername, actorName, reason) {
  if (request.status !== 'PENDING') throw new HttpError(400, 'Đơn nghỉ phép không còn ở trạng thái chờ duyệt');
  if (!String(reason || '').trim()) throw new HttpError(400, 'Vui lòng nhập lý do từ chối');
  return Object.assign({}, request, {
    status: 'REJECTED', approverUsername: actorUsername, approverName: actorName,
    decidedAt: nowVN(), rejectReason: String(reason || '').trim().slice(0, 300) || null, updatedAt: nowVN()
  });
}

function applyCancelLeaveRequest(request, actorUsername) {
  if (!['PENDING', 'APPROVED'].includes(request.status)) throw new HttpError(400, 'Đơn nghỉ phép này không thể huỷ');
  if (request.status === 'APPROVED' && new Date(request.fromDate) <= new Date(todayStr())) {
    throw new HttpError(400, 'Đơn đã duyệt và ngày nghỉ đã/đang diễn ra — không thể tự huỷ, vui lòng liên hệ HR');
  }
  return Object.assign({}, request, { status: 'CANCELLED', updatedAt: nowVN(), note: `Huỷ bởi ${actorUsername}` });
}

// Cộng dồn UsedDays vào LeaveBalance đúng năm khi đơn được duyệt (chỉ tính đơn ANNUAL — UNPAID/SICK
// không trừ vào phép năm, xem AttendanceRecords.recordType tương ứng ở createLeaveAttendanceRecords()).
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, form có điều kiện phê duyệt): hàm này TRƯỚC ĐÂY trừ VÔ ĐIỀU
// KIỆN, không hề so lại với totalDays — chỉ createValidation.js (extraValidate của leaveRequests) kiểm
// tra "còn đủ ngày" lúc TẠO đơn, dùng usedDays TẠI THỜI ĐIỂM ĐÓ. 2 đơn nghỉ phép không trùng ngày (nên
// qua được kiểm tra chồng lấn PENDING) đều hợp lệ RIÊNG LẺ lúc tạo (usedDays=0 cả 2 lần) nhưng nếu quản
// lý duyệt CẢ 2 thì tổng số ngày trừ vượt quá quỹ phép mà không có cảnh báo/chặn nào. Gọi hàm này BÊN
// TRONG khoá bản ghi leaveBalances (withLockedRecordForCollection, xem routes/records.js) nên việc chặn
// ở đây là ATOMIC — điểm gác THẬT duy nhất, không chỉ dựa vào 1 lượt kiểm tra sơ bộ trước đó.
function deductLeaveBalance(balance, daysCount) {
  const usedDays = round4((balance.usedDays || 0) + daysCount), prior = require('./annualLeave').priorOf(balance); // prior: đã nghỉ trước khi dùng phần mềm
  const limit = (balance.totalDays || 0) + (balance.extraDays || 0) + require('./annualLeave').otDaysOf(balance) + (balance.carryDays || 0); // gồm phép cộng thêm và phép năm trước chuyển sang
  if (usedDays + prior > limit + 0.01) {
    throw new HttpError(409, `Duyệt đơn này sẽ vượt quá quỹ phép năm còn lại (đã dùng ${round4((balance.usedDays || 0) + prior)}/${limit} ngày, đơn này xin thêm ${daysCount} ngày) — kiểm tra lại các đơn khác đang chờ duyệt của nhân viên này trước khi duyệt tiếp.`);
  }
  return Object.assign({}, balance, { usedDays, updatedAt: nowVN() });
}

// Hoàn lại UsedDays vào LeaveBalance khi HUỶ 1 đơn ANNUAL đã DUYỆT (chỉ huỷ được khi ngày nghỉ CHƯA tới,
// xem applyCancelLeaveRequest()) — đối xứng với deductLeaveBalance() ở trên.
// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): trước đây route huỷ CHỈ đổi status='CANCELLED' trên
// leaveRequest, không hề đụng tới leaveBalances — nhân viên "xin rồi huỷ" (chưa nghỉ ngày nào) mất vĩnh
// viễn đúng số ngày phép đã trừ lúc duyệt, vì quỹ phép năm là tài nguyên hữu hạn không tự "quay vòng".
function refundLeaveBalance(balance, daysCount) {
  const usedDays = Math.max(0, round4((balance.usedDays || 0) - daysCount));
  return Object.assign({}, balance, { usedDays, updatedAt: nowVN() });
}

// Sinh các dòng AttendanceRecords loại LEAVE_PAID/LEAVE_UNPAID/SICK_LEAVE cho từng ngày trong khoảng
// nghỉ đã duyệt — GHI ĐÈ bản ghi WORK (nếu máy chấm công đã lỡ ghi ngày đó) vì đơn đã duyệt là nguồn sự
// thật cao hơn; KHÔNG ghi đè nếu ngày đó đã có bản ghi nghỉ phép khác (tránh đơn chồng đơn).
// publicHolidays (LỖI ĐÃ VÁ, rà soát chuyên sâu cụm Nhân Sự vòng 2, mức Cao — tham số MỚI, optional để
// không phá vỡ lời gọi cũ/test cũ): với ANNUAL/UNPAID/PERSONAL, KHÔNG sinh bản ghi cho Thứ 7/CN/ngày lễ
// — payroll (lib/payroll.js) đếm THẲNG số bản ghi LEAVE_UNPAID/LEAVE_PERSONAL để trừ lương (`unpaidDays
// = records.filter(...).length`), nên sinh dư bản ghi cho ngày vốn không phải đi làm sẽ trừ lương sai
// (trừ luôn cả ngày nghỉ cuối tuần).
// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu 9/2026, mức Trung bình): PERSONAL trước đây CỐ Ý sinh đủ theo ngày
// lịch (như comment cũ ghi "ngoài phạm vi đợt vá này") vì lúc đó payroll.js CHƯA gộp LEAVE_PERSONAL vào
// cùng nhóm khấu trừ với LEAVE_UNPAID — nay lib/payroll.js đã gộp chung (`unpaidDays = records.filter(r
// => ['LEAVE_UNPAID', 'LEAVE_PERSONAL'].includes(r.recordType)).length`), nên PERSONAL phải áp ĐÚNG quy
// tắc loại cuối tuần/lễ y hệt UNPAID, nếu không 1 đơn "Nghỉ việc riêng" trùm cuối tuần sẽ bị trừ lương dư
// (VD Thứ Sáu→Thứ Hai: 4 ngày lịch nhưng chỉ 2 ngày công thật). SICK giữ nguyên sinh đủ theo ngày lịch
// (không bị payroll khấu trừ theo nhóm này, xem addDetail() khác ở lib/payroll.js).
function buildLeaveAttendanceRecords(request, existingList, publicHolidays) {
  // HOURLY (nghỉ theo giờ) không sinh bản ghi chấm công riêng — xem ghi chú tại ATTENDANCE_RECORD_TYPES.
  if (isHourlyLeave(request)) return [];
  // Đơn từ v33.03 mang sẵn ai trả lương (pay); đơn cũ hơn theo loại như trước.
  const recordType = request.leaveType === 'UNPAID' ? 'LEAVE_UNPAID' : request.leaveType === 'SICK' || request.leaveType === 'MATERNITY' || request.pay === 'BHXH' ? 'SICK_LEAVE'
    : request.leaveType === 'PERSONAL' && request.pay !== 'COMPANY' ? 'LEAVE_PERSONAL' : 'LEAVE_PAID';
  let dates = listDatesInRange(request.fromDate, request.toDate);
  if (request.pay || ['ANNUAL', 'UNPAID', 'PERSONAL', 'COMP'].includes(request.leaveType)) {
    dates = dates.filter(d => (!isWeekendDate(d) || (request.saturdayDays || []).includes(d)) && !(request.offDays || []).includes(d) && !isHolidayDate(d, publicHolidays));
  }
  const results = [];
  for (const workDate of dates) {
    const existing = (existingList || []).find(r => r.employeeCode === request.employeeCode && r.workDate === workDate);
    if (existing && !['WORK', 'ABSENT'].includes(existing.recordType) && !existing.absence) continue; // đã có bản ghi nghỉ phép khác — bỏ qua
    const base = existing ? Object.assign({}, existing) : { id: newRecordId(), ...defaultAttendanceRecord(request.employeeCode, workDate, request.workModel) };
    base.recordType = recordType;
    if (request.leaveType === 'COMP') base.compLeave = true; else delete base.compLeave; // cùng loại công với phép năm, chỉ khác tên hiển thị
    delete base.leavePay; delete base.leaveLabel; delete base.absence; // có đơn được duyệt thì bỏ quyết định trừ ngày vắng
    if (request.pay && !['ANNUAL', 'COMP', 'UNPAID'].includes(request.leaveType)) { base.leavePay = request.pay; base.leaveLabel = request.typeLabel; }
    base.checkInTime = null; base.checkOutTime = null; base.hoursWorked = null;
    base.isLate = false; base.isEarlyLeave = false;
    const sat = (request.saturdayDays || []).indexOf(workDate);
    if (sat >= 0 && request.saturdayCredits?.[sat]) { base.dayCredit = request.saturdayCredits[sat]; base.dayCreditDept = request.saturdayDept; } // đúng số ngày đã trừ trên đơn
    base.note = `Nghỉ phép theo đơn đã duyệt (${request.fromDate} → ${request.toDate})`;
    base.updatedAt = nowVN();
    results.push({ record: base, isNew: !existing });
  }
  return results;
}

// Dọn lại các AttendanceRecords LEAVE_* đã sinh bởi buildLeaveAttendanceRecords() ở trên khi 1 đơn ĐÃ
// DUYỆT bị HUỶ — đối xứng, cùng nhận diện đúng ngày trong khoảng fromDate–toDate của đơn này. Chỉ trả về
// bản ghi TỰ TẠO/GHI ĐÈ bởi đúng đơn này (nhận diện qua field `note` đúng chữ ký đã ghi lúc duyệt) —
// tránh đụng vào bản ghi của đơn nghỉ phép KHÁC (dù về lý thuyết không thể chồng ngày vì đã chặn trùng
// lịch lúc tạo/duyệt). An toàn để revert về "chưa chấm công" (WORK rỗng) vì applyCancelLeaveRequest()
// CHỈ cho huỷ đơn ĐÃ DUYỆT khi ngày nghỉ CÒN Ở TƯƠNG LAI (fromDate > hôm nay) — không thể có dữ liệu
// chấm công THẬT (máy chấm công) đã ghi đè lên những ngày này.
// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 3, 9/2026): trước đây huỷ đơn không dọn các bản ghi này — chấm công
// những ngày đó vẫn ghi "nghỉ phép có lương" dù nhân viên thực tế đi làm bình thường.
function buildLeaveCancelAttendanceReverts(request, existingList) {
  if (isHourlyLeave(request)) return [];
  const expectedNote = `Nghỉ phép theo đơn đã duyệt (${request.fromDate} → ${request.toDate})`;
  const dates = listDatesInRange(request.fromDate, request.toDate);
  const results = [];
  for (const workDate of dates) {
    const existing = (existingList || []).find(r => r.employeeCode === request.employeeCode && r.workDate === workDate);
    if (!existing || existing.note !== expectedNote) continue;
    results.push(Object.assign({}, existing, {
      ...(existing.planned ? { recordType: 'ABSENT', emptied: true } : { recordType: 'WORK' }), checkInTime: null, checkOutTime: null, hoursWorked: null, // có đăng ký đi muộn, về sớm thì về lại bản ghi trống của đăng ký
      isLate: false, isEarlyLeave: false, compLeave: undefined, leavePay: undefined, leaveLabel: undefined,
      note: `Đơn nghỉ phép đã bị huỷ (${request.fromDate} → ${request.toDate})`,
      updatedAt: nowVN()
    }));
  }
  return results;
}

// ===== Lịch phân ca & đổi ca (Phần E.4) =====

function assertValidShiftTemplate(payload) {
  const shiftCode = String(payload.shiftCode || '').trim().toUpperCase();
  if (!shiftCode) throw new HttpError(400, 'Vui lòng nhập Mã Ca');
  const shiftName = String(payload.shiftName || '').trim();
  if (!shiftName) throw new HttpError(400, 'Vui lòng nhập Tên Ca');
  const startTime = String(payload.startTime || '').trim();
  const endTime = String(payload.endTime || '').trim();
  if (timeStrToMinutes(startTime) == null) throw new HttpError(400, 'Giờ bắt đầu ca không hợp lệ (HH:mm)');
  if (timeStrToMinutes(endTime) == null) throw new HttpError(400, 'Giờ kết thúc ca không hợp lệ (HH:mm)');
  const breakMinutes = Number(payload.breakMinutes) || 0;
  const standardHours = Number(payload.standardHours);
  if (!Number.isFinite(standardHours) || standardHours <= 0 || standardHours > 24) throw new HttpError(400, 'Số giờ chuẩn của ca không hợp lệ');
  return { shiftCode: shiftCode.slice(0, 20), shiftName: shiftName.slice(0, 100), startTime, endTime, breakMinutes, isNightShift: !!payload.isNightShift, standardHours, isActive: payload.isActive !== false };
}

function assertValidRosterAssignment(payload) {
  const employeeCode = String(payload.employeeCode || '').trim();
  if (!employeeCode) throw new HttpError(400, 'Vui lòng chọn nhân viên');
  const workDate = String(payload.workDate || '').trim();
  if (!workDate || Number.isNaN(new Date(workDate).getTime())) throw new HttpError(400, 'Ngày làm việc không hợp lệ');
  const shiftTemplateId = Number(payload.shiftTemplateId);
  if (!Number.isFinite(shiftTemplateId)) throw new HttpError(400, 'Vui lòng chọn ca làm việc');
  const storeCode = String(payload.storeCode || '').trim();
  if (!storeCode) throw new HttpError(400, 'Vui lòng chọn Siêu Thị');
  return { employeeCode: employeeCode.slice(0, 50), workDate, shiftTemplateId, storeCode: storeCode.slice(0, 100) };
}

function defaultShiftRoster(valid, createdBy) {
  return Object.assign({}, valid, { status: 'SCHEDULED', createdBy, createdAt: nowVN(), updatedAt: nowVN() });
}

function assertNoRosterConflict(list, employeeCode, workDate, excludeId) {
  const conflict = (list || []).some(r => r.employeeCode === employeeCode && r.workDate === workDate && r.status !== 'CANCELLED' && r.id !== excludeId);
  if (conflict) throw new HttpError(409, 'Nhân viên này đã có lịch phân ca ngày này — huỷ dòng cũ trước nếu muốn phân ca lại');
}

function applyCancelRoster(roster, actorUsername) {
  if (roster.status === 'CANCELLED') throw new HttpError(400, 'Dòng phân ca này đã huỷ trước đó');
  return Object.assign({}, roster, { status: 'CANCELLED', updatedAt: nowVN(), note: `Huỷ bởi ${actorUsername}` });
}

function defaultShiftSwapRequest(payload, requesterEmployeeCode) {
  const requesterRosterId = Number(payload.requesterRosterId);
  if (!Number.isFinite(requesterRosterId)) throw new HttpError(400, 'Vui lòng chọn ca cần đổi');
  const targetEmployeeCode = String(payload.targetEmployeeCode || '').trim();
  if (!targetEmployeeCode) throw new HttpError(400, 'Vui lòng chọn người nhận ca thay');
  if (targetEmployeeCode === requesterEmployeeCode) throw new HttpError(400, 'Không thể tự đổi ca cho chính mình');
  const reason = String(payload.reason || '').trim().slice(0, 300);
  return {
    requesterEmployeeCode, requesterRosterId, targetEmployeeCode, reason,
    status: 'PENDING', approverUsername: null, approverName: null, decidedAt: null,
    createdAt: nowVN(), updatedAt: nowVN()
  };
}

// assertShiftSwapApprover() — DI CHUYỂN từ routes/records.js sang đây (re-audit lần 7, mức Thấp —
// "approvalAggregator 3 luồng mới (uniform/shiftSwap) thiếu loại trừ tự-liên-quan") để
// lib/approvalAggregator.js tái dùng được ĐÚNG hàm enforcement thật này (trước đó định nghĩa cục bộ ở
// routes/records.js nên lib/ không gọi được — lib/ không được phép require ngược routes/). Hành vi giữ
// NGUYÊN 100%, chỉ đổi file chứa — xem lịch sử vá đầy đủ ở phần chú thích ngay trên hàm.
// LỖI ĐÃ VÁ (re-audit lần 4, mức Cao): trước đây admin/hrAttendanceManage/hrShiftSwapApprove đều cho
// qua NGAY không so sánh gì với người đã tạo đơn (item.creator) — admin tự tạo yêu cầu đổi ca cho chính
// mình rồi tự duyệt luôn, không qua Quản Lý Siêu Thị/HR. Cùng lớp lỗi vừa vá ở canApproveLeaveRequest()
// — hàm gác quyền riêng của module tự phục vụ, không nằm trong "họ" assertNotSelfDeciding*/
// assertNotSelfHandling* nên bị sót ở đợt v26.50 "chặn admin tự duyệt ở TẤT CẢ module". Thêm
// `requesterUsername` (item.creator) — không được là chính người duyệt, bất kể cấp quyền nào.
// LỖI ĐÃ VÁ (re-audit lần 6, mức Trung Bình — "assertShiftSwapApprover chặn sai phía"): bản vá ở chú
// thích ngay trên CHỈ chặn phía NGƯỜI TẠO ĐƠN (requesterUsername/item.creator) tự duyệt — bỏ sót hoàn
// toàn phía NGƯỜI NHẬN CA (targetEmployeeCode, xem defaultShiftSwapRequest()/applyApproveShiftSwap() ở
// trên). Nếu người được chọn làm người NHẬN ca lại chính là 1 Quản Lý Siêu Thị (hrShiftSwapApprove
// đúng siêu thị của dòng roster đó) hoặc hrAttendanceManage/admin, họ hoàn toàn tự DUYỆT được đơn mà
// chính mình là bên NHẬN LỢI (được thêm 1 ca làm/lương) — không qua bất kỳ sự xét duyệt độc lập nào,
// khác hẳn ý định ban đầu "Quản Lý Siêu Thị/HR duyệt hộ 2 bên liên quan". Thêm `targetUsername` (suy ra
// từ item.targetEmployeeCode qua resolveEmployeeUsername(), lib/recordViewScope.js — ĐÚNG hàm
// canViewShiftSwapRequest() đã dùng để xác định "2 bên liên quan" lúc XEM, nay tái dùng để chặn lúc
// QUYẾT ĐỊNH) — chặn luôn cả phía này.
// managers: quản lý của người xin đổi theo Quy Trình Duyệt (lib/attendanceFlow.js swapManagers), không cần quyền riêng (v33.15).
function assertShiftSwapApprover(freshUser, roster, requesterUsername, targetUsername, managers = []) {
  if (requesterUsername && freshUser.username === requesterUsername) {
    throw new HttpError(403, 'Bạn không thể tự duyệt yêu cầu đổi ca do chính mình tạo');
  }
  if (targetUsername && freshUser.username === targetUsername) {
    throw new HttpError(403, 'Bạn không thể tự duyệt yêu cầu đổi ca mà chính mình là người nhận ca');
  }
  // 11/2026: đã bỏ `freshUser.perms?.admin ||` — quyết định của người dùng, admin không còn bypass
  // riêng, phải THẬT SỰ có hrAttendanceManage hoặc có tên trong Quy Trình Duyệt (v33.28 bỏ quyền hrShiftSwapApprove).
  const allowed = freshUser.perms?.hrAttendanceManage || managers.includes(freshUser.username);
  if (!allowed) throw new HttpError(403, 'Bạn không có quyền duyệt yêu cầu đổi ca này');
}

// Áp dụng duyệt đổi ca — đổi 1 CHIỀU (xem ghi chú đầu file mục 4): gán lại employeeCode của ĐÚNG dòng
// roster người xin đổi sang targetEmployeeCode, giữ nguyên workDate/shiftTemplateId/storeCode, đánh dấu
// Status='SWAPPED' để phân biệt với 'SCHEDULED' gốc (vẫn có thể truy vết ai đã từng đứng ca này).
//
// LỖI ĐÃ VÁ (rà soát chuyên sâu Nhân Sự, 9/2026): trước đây hàm này KHÔNG kiểm tra người NHẬN ca
// (targetEmployeeCode) có đang trùng lịch ngày đó không — assertNoRosterConflict() vốn đã có sẵn và
// được dùng lúc TẠO phân ca (lib/createValidation.js), nhưng chưa từng được gọi ở đây. Hệ quả: duyệt
// đổi ca có thể gán 2 dòng phân ca trùng ngày cho cùng 1 nhân viên (targetEmployeeCode) mà không ai
// hay biết. rosterList (tham số mới) cần TOÀN BỘ shiftRoster hiện có để kiểm tra đúng.
function applyApproveShiftSwap(swapRequest, targetRoster, rosterList, actorUsername, actorName) {
  if (swapRequest.status !== 'PENDING') throw new HttpError(400, 'Yêu cầu đổi ca không còn ở trạng thái chờ duyệt');
  if (!targetRoster) throw new HttpError(404, 'Không tìm thấy dòng phân ca cần đổi (có thể đã bị huỷ)');
  if (targetRoster.status === 'CANCELLED') throw new HttpError(400, 'Dòng phân ca này đã bị huỷ, không thể đổi ca');
  // LỖI ĐÃ VÁ (rà soát chuyên sâu mới, mức Trung bình): trước đây chỉ chặn targetRoster.status ===
  // 'CANCELLED' — 1 nhân viên có thể tạo NHIỀU đơn đổi ca khác nhau cho CÙNG 1 dòng roster (VD đổi cho B,
  // rồi lại gửi tiếp đơn đổi CHÍNH dòng đó cho C, cả 2 còn PENDING). Nếu đơn (A→B) được duyệt trước
  // (roster.status chuyển 'SWAPPED', employeeCode=B), đơn còn lại (A→C) khi duyệt SAU đó vẫn lọt qua
  // (status !== 'CANCELLED') — ghi đè employeeCode=C, âm thầm cướp lại ca vừa gán cho B dù đơn của B vẫn
  // hiển thị APPROVED. Chặn khi roster không còn ở đúng trạng thái SCHEDULED (đã bị 1 đơn đổi ca khác xử
  // lý) HOẶC không còn thuộc đúng người đã tạo đơn này (đã bị đổi qua tay người khác bằng đường khác).
  if (targetRoster.status !== 'SCHEDULED' || targetRoster.employeeCode !== swapRequest.requesterEmployeeCode) {
    throw new HttpError(409, 'Ca này đã được đổi bởi 1 yêu cầu khác hoặc không còn thuộc đúng người đã tạo đơn — vui lòng từ chối đơn này');
  }
  assertNoRosterConflict(rosterList, swapRequest.targetEmployeeCode, targetRoster.workDate, targetRoster.id);
  const updatedSwap = Object.assign({}, swapRequest, {
    status: 'APPROVED', approverUsername: actorUsername, approverName: actorName, decidedAt: nowVN(), updatedAt: nowVN()
  });
  updatedSwap.eSigns = esign.add(swapRequest, { username: actorUsername, name: actorName }, 'Duyệt đổi ca', updatedSwap.decidedAt);
  const updatedRoster = Object.assign({}, targetRoster, {
    employeeCode: swapRequest.targetEmployeeCode, status: 'SWAPPED', updatedAt: nowVN(),
    note: `Đổi ca: ${swapRequest.requesterEmployeeCode} → ${swapRequest.targetEmployeeCode} (duyệt bởi ${actorUsername})`
  });
  return { updatedSwap, updatedRoster };
}

// LỖI ĐÃ VÁ (rà soát chuyên sâu đợt 4, 9/2026): duyệt đơn nghỉ phép SHIFT_BASED trước đây CHỈ lưu lại
// affectedRosterIds (danh sách dòng phân ca trùng khoảng nghỉ) để THAM KHẢO — không hề tự động huỷ hay
// cảnh báo gì thêm, các dòng phân ca đó vẫn đứng nguyên "SCHEDULED" như chưa từng có đơn nghỉ nào được
// duyệt. Nhân viên vẫn hiện trong lịch phân ca những ngày đã được duyệt nghỉ, quản lý ca dễ tưởng nhân
// viên đó vẫn phải đi làm. Nay tự động huỷ (CANCELLED) đúng các dòng phân ca trùng khoảng nghỉ ngay khi
// duyệt — mirror đúng khuôn cancelFutureRosterAfterOffboarding() ở trên (map thuần, không đụng dòng
// KHÔNG khớp/ĐÃ huỷ trước đó).
//
// CẬP NHẬT (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Cao — xem restoreRosterForCancelledLeave()
// ngay dưới): mỗi dòng bị huỷ nay GHI NHỚ trạng thái/ghi chú TRƯỚC KHI huỷ + mã đơn nghỉ đã gây ra việc
// huỷ (cancelledByLeaveCode), để khi nhân viên HUỶ chính đơn nghỉ đó thì khôi phục lại được ĐÚNG những
// dòng này (và CHỈ những dòng này — không đụng dòng bị huỷ vì lý do khác như Offboarding/huỷ tay).
function cancelRosterForApprovedLeave(rosterList, employeeCode, fromDate, toDate, leaveRequestCode) {
  const note = `Tự huỷ do đơn nghỉ phép${leaveRequestCode ? ` [${leaveRequestCode}]` : ''} đã được duyệt trùng ngày này`;
  return (rosterList || []).map(r => {
    if (r.employeeCode !== employeeCode || r.status === 'CANCELLED') return r;
    if (r.workDate < fromDate || r.workDate > toDate) return r;
    return Object.assign({}, r, {
      status: 'CANCELLED', updatedAt: nowVN(), note,
      statusBeforeLeaveCancel: r.status, noteBeforeLeaveCancel: r.note || null,
      cancelledByLeaveCode: leaveRequestCode || null
    });
  });
}

// LỖI ĐÃ VÁ (đợt rà soát chuyên sâu cụm Nhân Sự, 10/2026, mức Cao): huỷ 1 đơn nghỉ phép ĐÃ DUYỆT
// (POST /api/records/leaveRequests/:id/cancel — chỉ huỷ được khi ngày nghỉ CHƯA TỚI) đã hoàn quỹ phép +
// dọn AttendanceRecords, nhưng KHÔNG khôi phục các dòng shiftRoster mà chính lượt DUYỆT đã tự huỷ
// (cancelRosterForApprovedLeave() ở trên) — nhân viên quay lại đi làm đúng ca cũ nhưng Lịch Phân Ca vĩnh
// viễn trống ngày đó, Quản Lý Siêu Thị phải tự nhớ mà phân ca lại bằng tay (thường không ai biết).
// Khôi phục đúng trạng thái/ghi chú trước khi huỷ. Chỉ chạm dòng do CHÍNH đơn này huỷ: ưu tiên dấu vết
// cancelledByLeaveCode (bản ghi huỷ từ sau bản vá này), dự phòng cho dữ liệu CŨ (chưa có dấu vết) bằng
// affectedRosterIds đã lưu sẵn trên đơn + ghi chú tự huỷ có kèm mã đơn.
function restoreRosterForCancelledLeave(rosterList, leaveRequest) {
  const code = leaveRequest?.code || null;
  const affectedIds = new Set((leaveRequest?.affectedRosterIds || []).map(Number));
  return (rosterList || []).map(r => {
    if (r.employeeCode !== leaveRequest?.employeeCode || r.status !== 'CANCELLED') return r;
    const markedByThisLeave = r.cancelledByLeaveCode != null
      ? r.cancelledByLeaveCode === code
      : (affectedIds.has(Number(r.id)) && typeof r.note === 'string' && r.note.includes('đơn nghỉ phép') && (!code || r.note.includes(code)));
    if (!markedByThisLeave) return r;
    const restored = Object.assign({}, r, {
      status: r.statusBeforeLeaveCancel || 'SCHEDULED',
      note: r.noteBeforeLeaveCancel || null,
      updatedAt: nowVN()
    });
    delete restored.statusBeforeLeaveCancel;
    delete restored.noteBeforeLeaveCancel;
    delete restored.cancelledByLeaveCode;
    return restored;
  });
}

function applyRejectShiftSwap(swapRequest, actorUsername, actorName, reason) {
  if (swapRequest.status !== 'PENDING') throw new HttpError(400, 'Yêu cầu đổi ca không còn ở trạng thái chờ duyệt');
  return Object.assign({}, swapRequest, { status: 'REJECTED', approverUsername: actorUsername, approverName: actorName, decidedAt: nowVN(), rejectReason: String(reason || '').trim().slice(0, 300) || null, updatedAt: nowVN() });
}

// PHÁT HIỆN mức Trung Bình (re-audit lần 5, #141): huỷ 1 dòng shiftRoster (POST /shiftRoster/:id/cancel)
// HOẶC xoá hẳn (POST /shiftRoster/:id/delete, admin-only) không hề xử lý các shiftSwapRequests CÒN
// PENDING đang tham chiếu đúng dòng đó (requesterRosterId === roster.id) — đơn vẫn hiển thị "chờ duyệt"
// vĩnh viễn trong hàng chờ của Quản Lý Siêu Thị/HR (computeMyPendingApprovalKeys() — lib/
// approvalAggregator.js, nhánh admin/hrAttendanceManage KHÔNG lọc theo roster còn tồn tại hay không, chỉ
// nhánh hrShiftSwapApprove mới cần roster khớp storeCode), dù duyệt lên sẽ luôn bị chặn ngay
// (applyApproveShiftSwap() ở trên đã kiểm targetRoster null/CANCELLED) — 1 "ngõ cụt" vô nghĩa đọng lại
// trong hàng chờ phê duyệt. Tự REJECT các đơn đó NGAY khi dòng roster bị huỷ/xoá — cùng khuôn
// cancelPendingLeaveRequestsAfterOffboarding() ở trên (map thuần, CHỈ đụng đúng status PENDING, không
// ghi đè đơn đã APPROVED/REJECTED từ trước).
function autoRejectShiftSwapsForRemovedRoster(swapRequestList, rosterId, actorUsername) {
  return (swapRequestList || []).map(s => {
    if (s.requesterRosterId !== rosterId || s.status !== 'PENDING') return s;
    return Object.assign({}, s, {
      status: 'REJECTED', approverUsername: actorUsername || 'system', approverName: 'Hệ Thống (Tự Động)',
      decidedAt: nowVN(), updatedAt: nowVN()
    });
  });
}

// ===== Offboarding hook: huỷ lịch phân ca tương lai + đơn nghỉ phép còn treo (Phần F) =====
function cancelFutureRosterAfterOffboarding(rosterList, employeeCode, lastWorkingDate) {
  return (rosterList || []).map(r => {
    if (r.employeeCode !== employeeCode || r.status === 'CANCELLED') return r;
    if (r.workDate <= lastWorkingDate) return r;
    return Object.assign({}, r, { status: 'CANCELLED', updatedAt: nowVN(), note: 'Tự huỷ do nhân viên nghỉ việc (Offboarding hoàn tất)' });
  });
}
function cancelPendingLeaveRequestsAfterOffboarding(leaveRequestList, employeeCode) {
  return (leaveRequestList || []).map(r => {
    if (r.employeeCode !== employeeCode || r.status !== 'PENDING') return r;
    return Object.assign({}, r, { status: 'CANCELLED', updatedAt: nowVN(), note: 'Tự huỷ do nhân viên nghỉ việc (Offboarding hoàn tất)' });
  });
}

module.exports = {
  nowVN,
  WORK_MODELS, ATTENDANCE_RECORD_TYPES, LEAVE_TYPES, LEAVE_STATUSES, ROSTER_STATUSES, SWAP_STATUSES,
  resolveWorkModelForEmployeeCode, findCompletedOffboardingForProfile, isHolidayDate, assertNoSettledOvertime, isWeekendDate, localDateStr, timeStrToMinutes, minutesOfDay,
  leaveRunDays, assertMayEditOwn, decideAbsence, absenceHasClock, leaveCovers, canReviewLeaveDays, leaveDayPlan, reviewLeaveDays, MAX_PLAN_DAYS, planText, buildPlan, plannedRecord, approvedPlans, shiftKeyOf: shiftKey, cancelPlan, explainMinutes, ROSTER_OFF_NOTE, resolveDayShift, workBlocks, manualLeavePay, leaveAffectsPay, leaveMinutes, assertNoLeaveOverlap, weekRange, assignPunches, dayParts, relMinutes, emptyClockDay, saturdayGroupOf, saturdayCredit, stampDayCredit, assertStandardDaysChange, cleanSaturdayGroups, assertSplitShifts, applyClockDay, buildExplain, explainCovers, decideExplain, absentRecord,
  defaultAttendanceRecord, applyClockPunch, assertValidManualAttendanceEdit, applyManualAttendanceEdit,
  computeAnnualLeaveDays, defaultLeaveBalance, ensureLeaveBalanceForYear, computeLeavePayoutInfo,
  assertValidLeaveRequest, leaveBreakdown, clockOf, isHourlyLeave, countLeaveDaysExcludingRestDays, defaultLeaveRequest,
  applyApproveLeaveRequest, applyRejectLeaveRequest, applyCancelLeaveRequest, deductLeaveBalance,
  refundLeaveBalance, buildLeaveAttendanceRecords, buildLeaveCancelAttendanceReverts, listDatesInRange,
  assertValidShiftTemplate, assertValidRosterAssignment, defaultShiftRoster, assertNoRosterConflict, applyCancelRoster,
  defaultShiftSwapRequest, assertShiftSwapApprover, applyApproveShiftSwap, applyRejectShiftSwap, autoRejectShiftSwapsForRemovedRoster,
  cancelFutureRosterAfterOffboarding, cancelPendingLeaveRequestsAfterOffboarding, cancelRosterForApprovedLeave,
  restoreRosterForCancelledLeave
};
