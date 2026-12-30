// lib/uniformCentralRegistration.js — Quy trình MỚI "Đăng Ký & Phân Bổ" của module Đồng Phục (12/2026,
// theo yêu cầu người dùng): kho trung tâm (uniformStockIns) + kỳ đăng ký kiểu VPP (uniformRegPeriods,
// siêu thị tự đăng ký số lượng theo danh mục HC chọn sẵn) + đối soát/tự động điều chỉnh khi tổng đăng ký
// vượt tồn kho trung tâm + phân bổ & xác nhận nhận (uniformRegistrations, mô hình 2 pha ALLOCATED/RECEIVED
// giống hệt uniformTransfers APPROVED/RECEIVED đã có).
//
// CHỦ Ý KHÔNG đụng tới bất kỳ hàm/collection nào đã có của Đồng Phục (uniformPeriods/uniformTransfers/
// uniformIssuances/uniformStockAdjustments/computeUniformStock...) — theo đúng yêu cầu người dùng "quy
// tắc quản lý đồng phục vẫn có thể nhìn thấy kho của toàn hệ thống như hiện tại là không thay đổi và các
// luân chuyển kho có xác nhận là không thay đổi". Điểm NỐI DUY NHẤT với hệ thống cũ: khi 1 siêu thị xác
// nhận ĐÃ NHẬN hàng từ 1 đợt phân bổ của quy trình MỚI này (receiveUniformRegistration() bên dưới), hệ
// thống tự PUSH 1 allocation CONFIRMED vào 1 bản ghi uniformPeriods "ẩn danh" (source:'REGISTRATION') —
// để computeUniformStock()/computeUniformStockClient() (KHÔNG sửa gì) tự động cộng đúng vào tồn kho siêu
// thị đó, màn "📦 Tồn Kho" hiện ra ngay không cần thêm code riêng.
//
// Không require lib/recordActions.js (tránh vòng lặp require — recordActions.js đã require
// lib/createValidation.js, mà createValidation.js cần require file NÀY để dùng
// sanitizeRegPeriodCatalogItems()/sanitizeRegistrationItems() trong extraValidate) — 3 hàm quyền dưới
// đây tự định nghĩa lại (rất ngắn), KHÔNG tham chiếu canManageUniform()/canManageUniformStore() gốc.
const { HttpError } = require('./httpErrors');
const { sanitizeUniformItems } = require('./createValidation');

function nowVN() {
  return new Date().toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

function canManageUniform(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformManage);
}
function canManageUniformStore(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformStoreManage);
}
// uniformRegister (quyền MỚI, hẹp hơn uniformStoreManage) — CHỈ cho phép nộp/sửa đăng ký của siêu thị
// mình, KHÔNG kèm năng lực xác nhận nhận/cấp phát nhân viên/báo hỏng-hủy/điều chuyển kho (vẫn cần đúng
// uniformStoreManage cho các việc đó, không đổi gì). uniformStoreManage/admin TỰ ĐỘNG có luôn năng lực
// đăng ký (không cần cấp thêm uniformRegister riêng nếu đã có uniformStoreManage).
function canRegisterUniform(user) {
  return !!(user?.perms?.admin || user?.perms?.uniformRegister || user?.perms?.uniformStoreManage);
}

// ===== Kho Trung Tâm (uniformStockIns — sổ nhập kho, cộng dồn) =====
// Tồn trung tâm (name,size) = tổng đã nhập (uniformStockIns) - tổng đã CAM KẾT cấp cho siêu thị (tổng
// adjustedItems của MỌI uniformRegistrations đã ở trạng thái ALLOCATED/RECEIVED, bất kỳ kỳ đăng ký nào —
// trừ ngay lúc ALLOCATED, giống hệt mô hình "hàng đang vận chuyển" của uniformTransfers: APPROVED trừ
// ngay kho nguồn). SUBMITTED (chưa được Hành Chính xác nhận cấp phát) KHÔNG trừ gì cả — đó chính là thứ
// đối soát (prepareConfirmAllocation() bên dưới) phải so sánh với số còn lại.
function computeUniformCentralStock(allStockIns, allRegistrations) {
  const map = new Map();
  const keyOf = (name, size) => `${name}|||${size || ''}`;
  const getRow = (name, size) => {
    const key = keyOf(name, size);
    if (!map.has(key)) map.set(key, { name, size: size || '', stockedIn: 0, lost: 0, allocated: 0, returned: 0 });
    return map.get(key);
  };
  for (const s of allStockIns || []) {
    const row = getRow(s.name, s.size);
    if (s.qty < 0) row.lost -= s.qty; else row.stockedIn += s.qty; // số âm là hao hụt (buildCentralLoss)
  }
  for (const r of allRegistrations || []) {
    if (r.status !== 'ALLOCATED' && r.status !== 'RECEIVED') continue;
    for (const it of r.adjustedItems || []) {
      const row = getRow(it.name, it.size);
      row.allocated += it.qty;
    }
    for (const d of r.discrepancies || []) if (d.returned) getRow(d.name, d.size).returned += d.returned; // hàng thiếu, hỏng đã trả về kho
  }
  for (const row of map.values()) row.available = row.stockedIn - row.lost - row.allocated + row.returned;
  return map;
}

// Xoá 1 dòng nhập kho — LỖI PHÒNG TRƯỚC (cùng tinh thần "xoá uniformPeriods không kiểm tham chiếu" đã
// vá ở uniformPeriods/:id/delete, routes/records.js): chặn nếu xoá sẽ làm "available" của ĐÚNG
// (name,size) đó ÂM so với những gì đã CAM KẾT cấp cho siêu thị (ALLOCATED/RECEIVED) — tránh để tồn kho
// trung tâm tính ra âm vô lý sau khi xoá nhầm 1 dòng nhập kho đã dùng tới.
function assertStockInDeletable(stockIn, allStockIns, allRegistrations) {
  const central = computeUniformCentralStock(allStockIns, allRegistrations);
  const key = `${stockIn.name}|||${stockIn.size || ''}`;
  const row = central.get(key);
  const allocated = row ? row.allocated : 0;
  if ((row ? row.available : 0) - stockIn.qty < 0) {
    throw new HttpError(409, `Không thể xoá dòng nhập kho này — đã có ${allocated} đơn vị "${stockIn.name}"${stockIn.size ? ` (size ${stockIn.size})` : ''} được cam kết cấp cho siêu thị (xoá sẽ làm tồn kho trung tâm tính ra âm).`);
  }
}

// ===== Kỳ Đăng Ký (uniformRegPeriods) =====
// Danh mục mặt hàng ĐƯỢC PHÉP đăng ký của 1 kỳ — chỉ {name,size}, KHÔNG có số lượng (đúng yêu cầu
// "lấy sản phẩm từ kho trung tâm (không có số lượng)") — Hành Chính chọn từ Danh Mục Đồng Phục
// (uniformCatalog) đã có sẵn, không phát minh danh mục riêng.
function sanitizeRegPeriodCatalogItems(rawItems, catalog) {
  const catalogMap = new Map((catalog || []).map(c => [c.name, c]));
  const seen = new Set();
  const cleaned = [];
  for (const it of Array.isArray(rawItems) ? rawItems : []) {
    const name = String(it?.name || '').trim();
    const size = String(it?.size || '').trim();
    if (!name || !size) continue;
    const entry = catalogMap.get(name);
    if (!entry || !(entry.sizes || []).includes(size)) continue; // bỏ qua dòng không khớp danh mục, không chặn cứng cả form
    const key = `${name}|||${size}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push({ name: name.slice(0, 200), size: size.slice(0, 30) });
    if (cleaned.length >= 300) break;
  }
  return cleaned;
}

// "Đã đóng đăng ký" = Hành Chính đóng sớm tay (regStatus 'CLOSED') HOẶC đã qua hạn chót (regDeadline,
// định dạng yyyy-mm-dd — so theo NGÀY LOCAL máy chủ, cùng cách vppRegistrations đã vá lỗi so lệch UTC).
function isUniformRegPeriodClosed(period) {
  if (!period) return false;
  if (period.regStatus === 'CLOSED') return true;
  if (!period.regDeadline) return false;
  const todayStr = require('./attendance').localDateStr(new Date());
  return todayStr > period.regDeadline;
}

function closeUniformRegPeriod(user, period) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền đóng kỳ đăng ký đồng phục');
  if (period.regStatus === 'CLOSED') throw new HttpError(409, 'Kỳ đăng ký này đã đóng trước đó');
  period.regStatus = 'CLOSED';
  period.closedBy = user.username;
  period.closedByName = user.name;
  period.closedAt = nowVN();
  return period;
}

// Mở lại kỳ đã đóng hoặc đã hết hạn (v33.66), kể cả khi đã phân bổ cho một số siêu thị: siêu thị chưa đăng ký thì đăng ký tiếp, siêu thị đã
// được phân bổ giữ nguyên. newDeadline để trống thì kỳ mở tới khi Hành Chính đóng tay.
function cleanDeadline(value, mustBeFuture) {
  const day = value ? String(value).trim() : '';
  if (!day) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) throw new HttpError(400, 'Hạn đăng ký không hợp lệ');
  if (mustBeFuture && day < require('./attendance').localDateStr(new Date())) throw new HttpError(400, 'Hạn đăng ký mới phải từ hôm nay trở đi');
  return day;
}
const keepHistory = (period, user, action, more) => { period.editHistory = [...(period.editHistory || []), { action, ...more, by: user.username, byName: user.name, at: nowVN() }].slice(-50); };
function reopenUniformRegPeriod(user, period, newDeadline, allowExtra) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền mở lại kỳ đăng ký đồng phục');
  if (!isUniformRegPeriodClosed(period)) throw new HttpError(409, 'Kỳ đăng ký này đang mở, không cần mở lại');
  const day = cleanDeadline(newDeadline, true);
  Object.assign(period, { regStatus: 'OPEN', regDeadline: day, closedBy: null, closedByName: null, closedAt: null, allowExtra: allowExtra === true });
  keepHistory(period, user, 'REOPEN');
  return period;
}
// Sửa kỳ đang mở: tên, hạn, ghi chú, thêm mặt hàng. Mặt hàng đã có siêu thị đăng ký thì không bỏ được.
function updateUniformRegPeriod(user, period, body, catalog, registrationsOfPeriod) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền sửa kỳ đăng ký đồng phục');
  if (isUniformRegPeriodClosed(period)) throw new HttpError(409, 'Kỳ đăng ký này đã đóng. Vui lòng Mở Lại Kỳ trước khi sửa');
  const name = String(body?.name || '').trim().slice(0, 200);
  if (!name) throw new HttpError(400, 'Thiếu tên kỳ đăng ký');
  const day = cleanDeadline(body?.regDeadline, true);
  const keep = new Set((period.catalogItems || []).map(itemKey));
  // Mặt hàng cũ của kỳ có thể đã bị bỏ khỏi Danh Mục: vẫn giữ được nếu người sửa không bỏ tích.
  const wanted = new Set((Array.isArray(body?.catalogItems) ? body.catalogItems : []).map(it => itemKey({ name: String(it?.name || '').trim(), size: String(it?.size || '').trim() })));
  const items = [...(period.catalogItems || []).filter(it => wanted.has(itemKey(it))), ...sanitizeRegPeriodCatalogItems(body?.catalogItems, catalog).filter(it => !keep.has(itemKey(it)))];
  if (!items.length) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 mặt hàng cho kỳ này');
  const used = (registrationsOfPeriod || []).flatMap(r => (r.items || []).map(it => ({ ...it, dept: r.dept }))).find(it => !items.some(x => itemKey(x) === itemKey(it)));
  if (used) throw new HttpError(409, `Không bỏ được "${used.name}" size ${used.size}: ${used.dept} đã đăng ký`);
  if (typeof body?.allowExtra === 'boolean') period.allowExtra = body.allowExtra;
  Object.assign(period, { name, regDeadline: day, note: String(body?.note || '').trim().slice(0, 1000), catalogItems: items });
  keepHistory(period, user, 'EDIT');
  return period;
}

// ===== Đăng Ký Của Siêu Thị (uniformRegistrations) =====
// Làm sạch items siêu thị gửi lên: trước hết đối chiếu ĐÚNG Danh Mục Đồng Phục (sanitizeUniformItems(),
// dùng lại NGUYÊN hàm đã có — không viết lại), sau đó CHỈ giữ những dòng nằm trong catalogItems của
// CHÍNH kỳ đăng ký này (Hành Chính có thể chỉ mở 1 phần nhỏ danh mục cho 1 kỳ, không phải toàn bộ).
function sanitizeRegistrationItems(rawItems, catalog, period) {
  const base = sanitizeUniformItems(rawItems, catalog);
  const allowed = new Set((period.catalogItems || []).map(it => `${it.name}|||${it.size}`));
  const filtered = base.filter(it => allowed.has(`${it.name}|||${it.size || ''}`));
  if (!filtered.length) {
    throw new HttpError(400, 'Không có dòng mặt hàng hợp lệ nằm trong danh mục được phép đăng ký của kỳ này');
  }
  return mergeSameItems(filtered);
}

// Điều chỉnh số lượng CỦA HÀNH CHÍNH (đối soát) — CHỈ được GIẢM so với số siêu thị tự đăng ký (không
// bao giờ cho tăng vượt, dù gõ tay hay tự động điều chỉnh — tránh Hành Chính lỡ tay cấp vượt quá nhu cầu
// thật của siêu thị), và CHỈ áp dụng cho đúng những dòng (name,size) nằm trong items GỐC của chính đăng
// ký đó (không thêm được dòng mới ngoài những gì siêu thị đã đăng ký).
function sanitizeAdjustedItems(rawItems, originalItems) {
  const origMap = qtyMap(originalItems);
  const cleaned = [];
  for (const it of Array.isArray(rawItems) ? rawItems : []) {
    const name = String(it?.name || '').trim();
    const size = String(it?.size || '').trim();
    const key = `${name}|||${size}`;
    if (!origMap.has(key)) continue;
    let qty = Math.floor(Number(it?.qty));
    if (!Number.isFinite(qty) || qty < 0) qty = 0;
    const maxQty = origMap.get(key);
    if (qty > maxQty) qty = maxQty;
    if (qty > 0) cleaned.push({ name, size, qty });
  }
  return mergeSameItems(cleaned).map(it => ({ ...it, qty: Math.min(it.qty, origMap.get(itemKey(it))) })); // gửi hai dòng trùng cũng không vượt số đăng ký
}

// Hành Chính lưu lại số lượng đã điều chỉnh (tự động/sửa tay) cho NHIỀU siêu thị cùng lúc của 1 kỳ —
// trả về danh sách {registration, adjustedItems} CẦN GHI, caller (routes/records.js) tự khoá+ghi từng
// bản ghi (mirror cách routes gọi khác trong file này: hàm ở đây chỉ validate/tính, KHÔNG tự đọc/ghi DB).
function prepareSaveAdjustments(user, period, registrationsOfPeriod, adjustmentsByDept, seenByDept) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền điều chỉnh số lượng đăng ký');
  const out = [];
  for (const reg of registrationsOfPeriod) {
    if (reg.status !== 'SUBMITTED') continue; // đã cấp phát/nhận thì không sửa lại được nữa
    const raw = adjustmentsByDept ? adjustmentsByDept[reg.dept] : undefined;
    if (raw === undefined) continue; // siêu thị không có trong lượt lưu này — giữ nguyên
    if (changedSince(reg, seenByDept?.[reg.dept])) continue; // siêu thị vừa sửa đăng ký: không ghi đè bằng số chỉnh theo bản cũ (v33.66)
    out.push({ registrationId: reg.id, adjustedItems: sanitizeAdjustedItems(raw, reg.items) });
  }
  return out;
}

// Gộp theo (name,size) tổng số lượng ĐANG CHỜ cấp phát (status SUBMITTED) của 1 kỳ, đối chiếu với tồn
// kho trung tâm còn lại (loại trừ chính các đăng ký SUBMITTED này — chúng chưa hề được trừ) — trả về
// {toAllocate, shortages}. shortages rỗng = đủ điều kiện xác nhận cấp phát ngay.
//
// selectedDepts (12/2026, theo yêu cầu người dùng "khi phân bổ thì tôi có thể chọn phân bổ từng siêu
// thị hoặc là chọn toàn siêu thị, vì có thể thiếu thì một số siêu thị sẽ được phân bổ đợt sau") — mảng
// tên siêu thị TUỲ CHỌN: không truyền (undefined/null) = hành vi CŨ, xác nhận TẤT CẢ đăng ký SUBMITTED
// của kỳ (không đổi gì cho người gọi cũ); có truyền = CHỈ xác nhận ĐÚNG các siêu thị trong danh sách,
// các siêu thị KHÔNG được chọn giữ nguyên SUBMITTED để xác nhận ở đợt sau (sau khi nhập thêm kho) — kỳ
// vẫn tự hiện lại trong "⚖️ Đối Soát Kho & Điều Chỉnh" (renderUniformReconcilePeriodOptions() lọc theo
// còn registration SUBMITTED nào không, không lọc theo period đã "allocatedAt" hay chưa) nên KHÔNG cần
// sửa gì thêm ở chỗ đó. Kiểm tra thiếu hàng (shortages) CHỈ tính trên các siêu thị ĐƯỢC CHỌN lần này —
// đúng tinh thần "đợt này chỉ lo đủ cho nhóm đang chọn, nhóm còn lại tính sau khi có thêm hàng".
// Phân bổ được cả khi kỳ còn mở (v33.66), nên siêu thị có thể vừa sửa đăng ký trong lúc Hành Chính đang xem. extra.seen là số đăng ký Hành Chính
// nhìn thấy, khác số hiện tại thì dừng lại; extra.adjustments là số cấp đang hiện trên màn hình.
function prepareConfirmAllocation(user, period, allStockIns, allRegistrationsAllPeriods, selectedDepts, extra) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền xác nhận cấp phát');
  let toAllocate = (allRegistrationsAllPeriods || []).filter(r => r.periodId === period.id && r.status === 'SUBMITTED');
  if (!toAllocate.length) throw new HttpError(409, 'Không có đăng ký nào đang chờ xác nhận cấp phát cho kỳ này');
  if (Array.isArray(selectedDepts)) {
    const wanted = new Set(selectedDepts.map(d => String(d || '').trim()).filter(Boolean));
    if (!wanted.size) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 siêu thị để xác nhận cấp phát');
    const availableDepts = new Set(toAllocate.map(r => r.dept));
    for (const d of wanted) {
      if (!availableDepts.has(d)) {
        throw new HttpError(409, `Siêu thị "${d}" không có đăng ký nào đang chờ xác nhận cấp phát cho kỳ này (có thể đã được xử lý trước đó) — vui lòng tải lại trang.`);
      }
    }
    toAllocate = toAllocate.filter(r => wanted.has(r.dept));
  }
  toAllocate = toAllocate.map(r => {
    const seen = extra?.seen?.[r.dept], raw = extra?.adjustments?.[r.dept];
    if (changedSince(r, seen)) {
      throw new HttpError(409, `Siêu thị "${r.dept}" vừa sửa đăng ký. Vui lòng bấm Làm Mới để xem số mới trước khi phân bổ.`);
    }
    return raw === undefined ? r : { ...r, adjustedItems: sanitizeAdjustedItems(raw, r.items) };
  });
  const central = computeUniformCentralStock(allStockIns, allRegistrationsAllPeriods);
  const demand = new Map();
  for (const r of toAllocate) {
    for (const it of r.adjustedItems || []) {
      const key = `${it.name}|||${it.size || ''}`;
      demand.set(key, (demand.get(key) || 0) + it.qty);
    }
  }
  const shortages = [];
  for (const [key, qty] of demand) {
    const sep = key.indexOf('|||');
    const name = key.slice(0, sep);
    const size = key.slice(sep + 3);
    const available = Math.max(0, central.get(key)?.available ?? 0);
    if (qty > available) shortages.push({ name, size, demand: qty, available });
  }
  return { toAllocate, shortages };
}

const itemKey = (it) => `${it.name}|||${it.size || ''}`;
const changedSince = (reg, seen) => { if (!seen) return false; const now = qtyMap(reg.items); return [...new Set([...now.keys(), ...Object.keys(seen)])].some(k => (now.get(k) || 0) !== Number(seen[k] || 0)); };
const qtyMap = (items) => { const m = new Map(); for (const it of items || []) m.set(itemKey(it), (m.get(itemKey(it)) || 0) + it.qty); return m; };

// ===== Phân bổ tiếp cho siêu thị còn thiếu (v33.66) =====
// Mỗi lượt cấp thêm là một phiếu riêng trong cùng kỳ (supplementOf: id đăng ký gốc, round: đợt 2, 3...), sinh ra đã ở trạng thái ALLOCATED, nên trừ
// kho trung tâm, siêu thị xác nhận nhận, khai thiếu hỏng và in phiếu đều đi đúng đường của phiếu gốc.
// Còn thiếu = số đăng ký gốc − số đã cấp. Phiếu đã nhận xong thì tính theo số nhận tốt; hàng thiếu, hỏng đang chờ xử lý thì tạm coi như đã cấp.
function shortfallOf(registrationsOfPeriod) {
  const out = [], regs = (registrationsOfPeriod || []).filter(r => r.status !== 'SUBMITTED');
  // Tính gộp theo siêu thị: phiếu gốc và các phiếu đăng ký thêm (v33.74) cộng số đăng ký, mọi phiếu kể cả phân bổ tiếp cộng số đã cấp.
  for (const dept of new Set(regs.filter(r => !r.supplementOf).map(r => r.dept))) {
    const given = new Map(), all = regs.filter(r => r.dept === dept);
    for (const r of all) for (const [k, q] of qtyMap(r.status === 'RECEIVED' && r.discrepancyStatus !== 'OPEN' ? receivedItemsOf(r) : r.adjustedItems)) given.set(k, (given.get(k) || 0) + q);
    for (const it of mergeSameItems(all.filter(r => !r.supplementOf).flatMap(r => r.items || []))) {
      const done = given.get(itemKey(it)) || 0;
      if (it.qty > done) out.push({ dept, name: it.name, size: it.size || '', registered: it.qty, given: done, missing: it.qty - done });
    }
  }
  return out;
}

// ===== Đăng ký thêm (v33.74) =====
// Kỳ bật allowExtra: siêu thị đã được phân bổ gửi thêm một phiếu đăng ký riêng (extraRound: 2, 3...) kèm lý do. Phiếu này đi đúng đường của phiếu gốc:
// chờ phân bổ, đối soát, nhận hàng. Mỗi lúc mỗi siêu thị chỉ có tối đa một phiếu chờ phân bổ trong một kỳ, vì đối soát ghép số theo tên siêu thị.
// → null nếu là lần đăng ký đầu tiên, hoặc { extraRound, extraReason }.
const ownRegs = (period, regs, dept) => (regs || []).filter(r => r.periodId === period.id && r.dept === dept && !r.supplementOf);
function extraRegistrationOf(period, allRegistrations, dept, reason) {
  const own = ownRegs(period, allRegistrations, dept); if (!own.length) return null;
  if (own.some(r => r.status === 'SUBMITTED')) throw new HttpError(409, 'Siêu thị của bạn đã có đăng ký cho kỳ này rồi — vui lòng sửa lại đăng ký hiện có thay vì tạo mới');
  if (period.allowExtra !== true) throw new HttpError(409, 'Siêu thị của bạn đã được phân bổ trong kỳ này và kỳ không cho đăng ký thêm. Vui lòng liên hệ Hành Chính');
  return { extraRound: Math.max(1, ...own.map(r => r.extraRound || 1)) + 1, extraReason: cleanExtraReason(reason) };
}
function cleanExtraReason(value) { const s = String(value || '').trim().slice(0, 500); if (!s) throw new HttpError(400, 'Vui lòng nhập lý do đăng ký thêm'); return s; }
// Khôi phục từ Thùng Rác: không để siêu thị có hai phiếu cùng đợt, hoặc hai phiếu cùng chờ phân bổ.
const clashOnRestore = (old, all) => !old.supplementOf && (all || []).some(r => r.periodId === old.periodId && r.dept === old.dept && !r.supplementOf && ((r.extraRound || 1) === (old.extraRound || 1) || (r.status === 'SUBMITTED' && old.status === 'SUBMITTED')));
// Hành Chính chốt "không phân bổ thêm" (v33.70): period.noMore.lines ghi số thiếu đã chấp nhận của từng siêu thị, mặt hàng. Sau đó thiếu nhiều hơn số đã
// chốt (ví dụ hàng nhận bị hỏng) thì phần chênh vẫn hiện để xử lý.
const lineKey = (x) => `${x.dept}|||${itemKey(x)}`;
function openShortfall(period, registrationsOfPeriod) {
  const waived = new Map((period?.noMore?.lines || []).map(x => [lineKey(x), x.qty]));
  return shortfallOf(registrationsOfPeriod).map(x => ({ ...x, missing: x.missing - (waived.get(lineKey(x)) || 0) })).filter(x => x.missing > 0);
}
// body: { depts, note, resume }. resume = true thì cho phân bổ lại các siêu thị đó.
function setNoMoreAllocation(user, period, registrationsOfPeriod, body) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền phân bổ đồng phục');
  const depts = [...new Set((Array.isArray(body?.depts) ? body.depts : []).map(String))], resume = body?.resume === true, note = String(body?.note || '').trim().slice(0, 500), old = period.noMore?.lines || [];
  if (!depts.length) throw new HttpError(400, 'Vui lòng chọn ít nhất một siêu thị');
  const has = new Set((resume ? old : openShortfall(period, registrationsOfPeriod)).map(x => x.dept)), wrong = depts.find(d => !has.has(d));
  if (wrong) throw new HttpError(409, `${wrong} ${resume ? 'chưa được chốt không phân bổ thêm' : 'không còn thiếu hàng'}. Vui lòng bấm Làm Mới.`);
  const lines = [...old.filter(x => !depts.includes(x.dept)), ...(resume ? [] : shortfallOf(registrationsOfPeriod).filter(x => depts.includes(x.dept)).map(x => ({ dept: x.dept, name: x.name, size: x.size, qty: x.missing, note, by: user.username, byName: user.name, at: nowVN() })))]; // lý do, người chốt ghi theo từng siêu thị
  period.noMore = lines.length ? { lines } : null;
  keepHistory(period, user, resume ? 'RESUME_MORE' : 'STOP_MORE', { depts, ...(note && { note }) });
  return period;
}
// rows: [{dept, name, size, qty}]. Trả các phiếu bổ sung cần tạo, mỗi siêu thị một phiếu.
function prepareMoreAllocation(user, period, allStockIns, allRegistrations, rows) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền phân bổ đồng phục');
  const regs = (allRegistrations || []).filter(r => r.periodId === period.id), lacking = new Map(openShortfall(period, regs).map(x => [`${x.dept}|||${itemKey(x)}`, x]));
  const byDept = new Map(), need = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const qty = Number(row?.qty || 0); if (qty === 0) continue;
    const it = { name: String(row?.name || ''), size: String(row?.size || '') }, dept = String(row?.dept || ''), title = `${dept}, "${it.name}"${it.size ? ` size ${it.size}` : ''}`, lack = lacking.get(`${dept}|||${itemKey(it)}`);
    if (!Number.isInteger(qty) || qty < 0) throw new HttpError(400, `${title}: số cấp phải là số nguyên từ 0 trở lên`);
    const list = byDept.get(dept) || [];
    if (!lack || qty > lack.missing || list.some(x => itemKey(x) === itemKey(it))) throw new HttpError(409, `${title}: chỉ còn thiếu ${lack?.missing || 0}. Vui lòng bấm Làm Mới để xem số mới.`);
    list.push({ ...it, qty, missing: lack.missing }); byDept.set(dept, list); need.set(itemKey(it), (need.get(itemKey(it)) || 0) + qty);
  }
  if (!byDept.size) throw new HttpError(400, 'Vui lòng nhập số cấp thêm cho ít nhất một mặt hàng');
  const central = computeUniformCentralStock(allStockIns, allRegistrations), shortages = [];
  for (const [k, qty] of need) { const available = Math.max(0, central.get(k)?.available ?? 0), at = k.indexOf('|||'); if (qty > available) shortages.push({ name: k.slice(0, at), size: k.slice(at + 3), demand: qty, available }); }
  if (shortages.length) throw new HttpError(409, formatShortageMessage(shortages));
  const at = nowVN(), id = Date.now();
  return [...byDept].map(([dept, items], i) => {
    const base = regs.find(r => r.dept === dept && !r.supplementOf && !r.extraRound) || regs.find(r => r.dept === dept && !r.supplementOf);
    return {
      id: id + i, periodId: period.id, periodName: period.name, dept, supplementOf: base.id, round: 2 + regs.filter(r => r.dept === dept && r.supplementOf).length,
      items: items.map(({ missing, ...it }) => ({ ...it, qty: missing })), adjustedItems: items.map(({ missing, ...it }) => it),
      status: 'ALLOCATED', allocatedBy: user.username, allocatedByName: user.name, allocatedAt: at, receivedBy: null, receivedByName: null, receivedAt: null,
      creator: base.creator, creatorName: base.creatorName, createdAt: at
    };
  });
}
// Báo Hành Chính khi có siêu thị đăng ký vào kỳ đã phân bổ một phần: ai đã được phân bổ, ai còn thiếu, ai đang chờ. Kỳ chưa phân bổ lần nào thì không báo.
function lateRegistrationNotice(period, registrationsOfPeriod, dept, users, record) {
  const done = [...new Set(registrationsOfPeriod.filter(r => r.status !== 'SUBMITTED').map(r => r.dept))];
  if (!done.length) return null;
  const names = (l) => (l.length ? `${l.slice(0, 5).join(', ')}${l.length > 5 ? ` và ${l.length - 5} siêu thị khác` : ''}` : 'không có');
  const active = (users || []).filter(u => u.active !== false), managers = active.filter(u => u.perms?.uniformManage);
  return {
    to: (managers.length ? managers : active.filter(u => u.perms?.admin)).map(u => u.username),
    title: record?.extraRound ? `${dept} đăng ký thêm đồng phục đợt ${record.extraRound}, chờ phân bổ` : `${dept} vừa đăng ký đồng phục, chờ phân bổ tiếp`,
    message: `Kỳ ${period.name}. ${record?.extraRound ? `Lý do: ${record.extraReason}. ` : ''}Đang chờ phân bổ: ${names(registrationsOfPeriod.filter(r => r.status === 'SUBMITTED').map(r => r.dept))}. Đã phân bổ: ${names(done)}. Còn thiếu hàng: ${names([...new Set(openShortfall(period, registrationsOfPeriod).map(x => x.dept))])}.`
  };
}

function formatShortageMessage(shortages) {
  const lines = shortages.map(s => `"${s.name}"${s.size ? ` (size ${s.size})` : ''}: cần ${s.demand}, kho trung tâm còn ${s.available}`);
  return `Chưa thể xác nhận cấp phát — ${shortages.length} dòng vượt tồn kho trung tâm: ${lines.join('; ')}. Vui lòng bấm "Tự Động Điều Chỉnh" hoặc sửa tay số lượng trước khi xác nhận lại.`;
}

// Siêu thị xác nhận ĐÃ NHẬN — chỉ gọi được khi registration đang ALLOCATED, đúng dept của chính siêu thị
// đó. KHÔNG tự đụng gì tới kho (caller — routes/records.js — chịu trách nhiệm vật chất hoá vào
// uniformPeriods.allocations ngay sau khi hàm này trả về thành công, xem chú thích đầu file).
function mergeSameItems(items) {
  const map = new Map();
  for (const it of items || []) {
    const key = `${it.name}|||${it.size || ''}`, cur = map.get(key);
    if (cur) cur.qty += it.qty; else map.set(key, { ...it });
  }
  return [...map.values()];
}
// payload.items (v33.44, tuỳ chọn): [{name, size, received, damaged}] — số nhận tốt và số hỏng của từng dòng, phần còn lại là thiếu. Không
// gửi thì coi như nhận đủ.
function receiveUniformRegistration(user, registration, payload) {
  if (!canManageUniformStore(user)) {
    throw new HttpError(403, 'Bạn không có quyền xác nhận nhận đồng phục (chỉ Giám Đốc Siêu Thị)');
  }
  if (registration.dept !== user.dept) {
    throw new HttpError(403, 'Bạn chỉ xác nhận được đăng ký của siêu thị mình');
  }
  if (registration.status === 'SUBMITTED') {
    throw new HttpError(409, 'Đăng ký này chưa được Hành Chính xác nhận cấp phát, chưa thể nhận hàng');
  }
  if (registration.status !== 'ALLOCATED') {
    throw new HttpError(409, 'Đăng ký này đã được xác nhận nhận hàng trước đó');
  }
  // Chỉ tin số nhận do chính bước này ghi.
  for (const k of ['receivedItems', 'discrepancies', 'discrepancyNote', 'discrepancyStatus']) delete registration[k];
  // Dữ liệu cũ có thể có hai dòng trùng mặt hàng và size: gộp để khai một số nhận cho mỗi loại (giao diện cũng hiện đã gộp).
  registration.adjustedItems = mergeSameItems(registration.adjustedItems);
  const declared = Array.isArray(payload?.items) ? payload.items : null;
  if (declared) {
    const count = (v, label) => { const n = Number(v ?? 0); if (!Number.isInteger(n) || n < 0) throw new HttpError(400, `${label} phải là số nguyên từ 0 trở lên`); return n; };
    const received = [], discrepancies = [];
    for (const it of registration.adjustedItems || []) {
      const row = declared.find(d => d?.name === it.name && String(d?.size || '') === String(it.size || ''));
      const title = `"${it.name}"${it.size ? ` size ${it.size}` : ''}`;
      if (!row) throw new HttpError(400, `Thiếu số nhận của ${title}`);
      const good = count(row.received, `Số nhận của ${title}`), damaged = count(row.damaged, `Số hỏng của ${title}`);
      if (good + damaged > it.qty) throw new HttpError(400, `${title}: số nhận và số hỏng cộng lại vượt số cấp (${it.qty})`);
      if (good) received.push({ ...it, qty: good });
      if (good < it.qty) discrepancies.push({ name: it.name, size: it.size || '', damaged, missing: it.qty - good - damaged });
    }
    if (discrepancies.length) {
      const note = String(payload.note || '').trim().slice(0, 500);
      if (!note) throw new HttpError(400, 'Vui lòng ghi chú lý do thiếu hoặc hỏng');
      Object.assign(registration, { receivedItems: received, discrepancies, discrepancyNote: note, discrepancyStatus: 'OPEN' });
    }
  }
  registration.status = 'RECEIVED';
  registration.receivedBy = user.username;
  registration.receivedByName = user.name;
  registration.receivedAt = nowVN();
  return registration;
}

// Phiếu này đã ghi vào kho siêu thị chưa. Phiếu phân bổ tiếp và phiếu đăng ký thêm mang regId riêng; phiếu gốc nhận theo tên siêu thị như dữ liệu cũ.
const hasOwnStockLine = (r) => !!(r.supplementOf || r.extraRound);
function isStockedIn(allocations, registration) { return (allocations || []).some(a => (hasOwnStockLine(registration) ? a.regId === registration.id : a.dept === registration.dept && !a.regId)); }

// Số thật sự vào kho siêu thị. Đăng ký nhận đủ, hoặc nhận trước v33.44, thì là đúng số đã cấp.
function receivedItemsOf(registration) { return registration.receivedItems || registration.adjustedItems; }

// Hành Chính xử lý hàng thiếu, hỏng: payload.items [{name, size, returned}], phần không trả về kho trung tâm là hao hụt.
function resolveDiscrepancy(user, registration, payload) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Chỉ Hành Chính (quản lý đồng phục) mới xử lý được hàng thiếu, hỏng');
  if (registration.discrepancyStatus !== 'OPEN') throw new HttpError(409, 'Đăng ký này không có hàng thiếu, hỏng đang chờ xử lý');
  const rows = Array.isArray(payload?.items) ? payload.items : [];
  registration.discrepancies = registration.discrepancies.map(d => {
    const total = d.missing + d.damaged, returned = Number(rows.find(x => x?.name === d.name && String(x?.size || '') === d.size)?.returned ?? 0);
    if (!Number.isInteger(returned) || returned < 0 || returned > total) throw new HttpError(400, `"${d.name}"${d.size ? ` size ${d.size}` : ''}: số trả về kho phải từ 0 đến ${total}`);
    return { ...d, returned, writtenOff: total - returned };
  });
  registration.discrepancyStatus = 'RESOLVED';
  registration.discrepancyResolvedBy = user.username; registration.discrepancyResolvedByName = user.name; registration.discrepancyResolvedAt = nowVN();
  registration.discrepancyResolveNote = String(payload?.note || '').trim().slice(0, 500);
  return registration;
}

const LOSS_REASONS = ['Hỏng', 'Mất', 'Lệch kiểm kê', 'Khác'];
function buildCentralLoss(user, payload, allStockIns, allRegistrations) {
  if (!canManageUniform(user)) throw new HttpError(403, 'Bạn không có quyền ghi hao hụt kho trung tâm đồng phục');
  const name = String(payload?.name || '').trim(), size = String(payload?.size || '').trim(), qty = Number(payload?.qty);
  const row = computeUniformCentralStock(allStockIns, allRegistrations).get(`${name}|||${size}`);
  if (!row) throw new HttpError(400, 'Mặt hàng này không có trong kho trung tâm');
  if (!Number.isInteger(qty) || qty <= 0) throw new HttpError(400, 'Số lượng hao hụt phải là số nguyên lớn hơn 0');
  if (qty > row.available) throw new HttpError(409, `Kho trung tâm chỉ còn ${Math.max(0, row.available)} "${name}"${size ? ` size ${size}` : ''}`);
  if (!LOSS_REASONS.includes(payload?.reason)) throw new HttpError(400, 'Vui lòng chọn lý do hao hụt');
  const note = String(payload?.note || '').trim().slice(0, 500);
  if (payload.reason === 'Khác' && !note) throw new HttpError(400, 'Vui lòng ghi rõ lý do hao hụt');
  return { id: Date.now(), name, size, qty: -qty, reason: payload.reason, note, dept: user.dept, creator: user.username, creatorName: user.name, createdAt: nowVN() };
}

module.exports = {
  nowVN, receivedItemsOf, resolveDiscrepancy, buildCentralLoss, LOSS_REASONS,
  canManageUniform, canManageUniformStore, canRegisterUniform,
  computeUniformCentralStock, assertStockInDeletable,
  sanitizeRegPeriodCatalogItems, isUniformRegPeriodClosed, closeUniformRegPeriod, reopenUniformRegPeriod, updateUniformRegPeriod,
  shortfallOf, openShortfall, setNoMoreAllocation, prepareMoreAllocation, lateRegistrationNotice, isStockedIn,
  sanitizeRegistrationItems, sanitizeAdjustedItems,
  prepareSaveAdjustments, prepareConfirmAllocation, formatShortageMessage,
  receiveUniformRegistration, extraRegistrationOf, cleanExtraReason, clashOnRestore, hasOwnStockLine
};
