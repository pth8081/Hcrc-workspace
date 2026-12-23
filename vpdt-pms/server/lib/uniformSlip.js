// lib/uniformSlip.js — Mã phiếu tự động + đối chiếu theo từng phiếu cấp phát cho module Đồng Phục (12/2026).
//   Cấp phát:            HCRC_<Mã Điểm>_<mã nhân viên>_<ddmmyyyy>_CP<n>
//   Thu hồi:             <mã phiếu cấp gốc>_TH<n>
//   Hỏng/hủy/mất:        <mã phiếu cấp gốc>_HH<n>
//   Hỏng/hủy hàng ở kho: HCRC_<Mã Điểm>_KHO_<ddmmyyyy>_HH<n>
// Hàm thuần, trừ fillMissingSlipCodes() ở cuối file.
const { HttpError } = require('./httpErrors');

const keyOf = (name, size) => `${name}|||${size || ''}`;

// 1 phiếu thu hồi/báo hỏng có thể gồm nhiều món (items); bản ghi trước 12/2026 chỉ có 1 món ở itemName/size/qty.
function adjustmentItems(adj) {
  return Array.isArray(adj?.items) && adj.items.length ? adj.items : [{ name: adj.itemName, size: adj.size || '', qty: adj.qty }];
}

function cleanCodePart(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '').slice(0, 40);
}

// Mã Điểm có thể khai nhiều mã cách nhau dấu phẩy — phiếu dùng mã đầu tiên.
function resolveStoreSlipCode(storeExternalCodes, dept) {
  return cleanCodePart(String(storeExternalCodes?.[dept] || '').split(',')[0]);
}
function assertStoreSlipCode(storeExternalCodes, dept) {
  const code = resolveStoreSlipCode(storeExternalCodes, dept);
  if (!code) throw new HttpError(400, `Siêu thị "${dept}" chưa khai Mã Điểm nên chưa tạo được mã phiếu. Vui lòng nhờ quản trị khai Mã Điểm ở Danh Mục Siêu Thị.`);
  return code;
}

function resolveEmployeeSlipCode(employeeProfiles, username) {
  const profile = (employeeProfiles || []).find(p => p.username === username && p.employeeCode);
  return cleanCodePart(profile?.employeeCode) || cleanCodePart(username);
}

// id của bản ghi = Date.now() lúc tạo -> ngày theo giờ Việt Nam, không phụ thuộc múi giờ máy chủ.
function slipDatePart(id) {
  return new Date(Number(id) + 7 * 3600 * 1000).toISOString().slice(0, 10).split('-').reverse().join('');
}

function nextCode(base, suffix, usedCodes) {
  const prefix = `${base}_${suffix}`.toUpperCase();
  let max = 0;
  for (const code of usedCodes) {
    const c = String(code || '').toUpperCase();
    if (c.startsWith(prefix) && /^\d+$/.test(c.slice(prefix.length))) max = Math.max(max, Number(c.slice(prefix.length)));
  }
  return `${base}_${suffix}${max + 1}`;
}

function buildIssuanceCode({ issuance, storeCode, employeeProfiles, usedCodes }) {
  return nextCode(`HCRC_${storeCode}_${resolveEmployeeSlipCode(employeeProfiles, issuance.employeeUsername)}_${slipDatePart(issuance.id)}`, 'CP', usedCodes);
}
function buildAdjustmentCode({ adjustment, issuance, storeCode, employeeProfiles, usedCodes }) {
  const who = adjustment.source === 'EMPLOYEE' ? resolveEmployeeSlipCode(employeeProfiles, adjustment.employeeUsername) : 'KHO';
  const base = issuance?.code || `HCRC_${storeCode}_${who}_${slipDatePart(adjustment.id)}`;
  return nextCode(base, adjustment.outcome === 'TON' ? 'TH' : 'HH', usedCodes);
}

// Số còn giữ theo TỪNG phiếu cấp của 1 nhân viên, phiếu cũ trước. Lần trả có issuanceId trừ đúng phiếu đó;
// lần trả cũ (không ghi phiếu nào, hoặc phiếu gốc đã bị xoá) trừ dần từ phiếu sớm nhất. Trừ nhóm không gắn
// phiếu TRƯỚC, vì các phiếu mới hơn đã được kiểm tra trên số còn lại sau khi trừ nhóm này.
// Bản client tương ứng: computeUniformSlipHoldingsClient() (public/js/module-dongphuc.js).
function computeSlipHoldings(issuancesOfStore, adjustmentsOfStore, employeeUsername) {
  const slips = (issuancesOfStore || []).filter(x => x.employeeUsername === employeeUsername)
    .sort((a, b) => a.id - b.id)
    .map(issuance => {
      const items = new Map();
      for (const it of issuance.items || []) {
        const key = keyOf(it.name, it.size);
        if (!items.has(key)) items.set(key, { name: it.name, size: it.size || '', issued: 0, returned: 0, held: 0 });
        const row = items.get(key);
        row.issued += it.qty; row.held += it.qty;
      }
      return { issuance, items };
    });
  const byId = new Map(slips.map(s => [s.issuance.id, s]));
  const take = (slip, key, qty) => {
    const row = slip.items.get(key);
    const n = row ? Math.min(row.held, qty) : 0;
    if (n > 0) { row.held -= n; row.returned += n; }
    return qty - n;
  };
  const mine = (adjustmentsOfStore || []).filter(a => a.source === 'EMPLOYEE' && a.employeeUsername === employeeUsername);
  const linked = mine.filter(a => byId.has(a.issuanceId));
  for (const adj of mine.filter(a => !byId.has(a.issuanceId)).sort((a, b) => a.id - b.id)) {
    for (const it of adjustmentItems(adj)) {
      let left = it.qty;
      for (const slip of slips) { if (left <= 0) break; left = take(slip, keyOf(it.name, it.size), left); }
    }
  }
  // Phiếu gốc không đủ trừ (VD phần đó đã bị một lần trả không gắn phiếu trừ mất): trừ tiếp phiếu khác, để tổng
  // còn giữ luôn khớp computeEmployeeUniformHolding() — nếu bỏ phần dư, tồn kho sẽ cộng lại quá số đã cấp.
  for (const adj of linked) {
    for (const it of adjustmentItems(adj)) {
      const key = keyOf(it.name, it.size);
      let left = take(byId.get(adj.issuanceId), key, it.qty);
      for (const slip of slips) { if (left <= 0) break; left = take(slip, key, left); }
    }
  }
  return slips.map(s => ({ issuance: s.issuance, items: [...s.items.values()] }));
}

// Phiếu cấp đã có lần thu hồi/báo hỏng thì không xóa được: phần đã trả vẫn cộng vào tồn kho trong khi phần đã cấp
// biến mất, tồn kho sẽ cao hơn thật. Lần trả cũ không ghi phiếu gốc được tính theo computeSlipHoldings().
function assertIssuanceDeletable(issuance, issuancesOfStore, adjustmentsOfStore) {
  const linked = (adjustmentsOfStore || []).filter(a => a.issuanceId === issuance.id);
  const slip = computeSlipHoldings(issuancesOfStore, adjustmentsOfStore, issuance.employeeUsername).find(s => s.issuance.id === issuance.id);
  if (!linked.length && !slip?.items.some(it => it.returned > 0)) return;
  const codes = linked.map(a => a.code).filter(Boolean).join(', ');
  throw new HttpError(409, `Không thể xóa phiếu cấp ${issuance.code || issuance.id} vì đã có lần thu hồi hoặc báo hỏng${codes ? ` (${codes})` : ''}. Xóa sẽ làm tồn kho đồng phục bị lệch.`);
}

// Điền mã cho phiếu cũ chưa có mã. Siêu thị chưa khai Mã Điểm thì bỏ qua, lần chạy sau sẽ điền. Chỉ thêm
// field code, không đụng dữ liệu khác. Người gọi PHẢI đang giữ khoá 'uniform_store:<dept>'.
async function fillMissingSlipCodes({ dept, issuances, adjustments, storeExternalCodes, employeeProfiles, trashedCodes = [], saveCode }) {
  const storeCode = resolveStoreSlipCode(storeExternalCodes, dept);
  if (!storeCode) return 0;
  const usedCodes = [...issuances, ...adjustments].map(x => x.code).concat(trashedCodes).filter(Boolean);
  let count = 0;
  const fill = async (collection, record, code) => {
    await saveCode(collection, record.id, code);
    record.code = code; usedCodes.push(code); count++;
  };
  const missing = list => list.filter(x => x.dept === dept && !x.code).sort((a, b) => a.id - b.id);
  for (const x of missing(issuances)) await fill('uniformIssuances', x, buildIssuanceCode({ issuance: x, storeCode, employeeProfiles, usedCodes }));
  for (const x of missing(adjustments)) {
    const issuance = issuances.find(i => i.id === x.issuanceId);
    await fill('uniformStockAdjustments', x, buildAdjustmentCode({ adjustment: x, issuance, storeCode, employeeProfiles, usedCodes }));
  }
  return count;
}

module.exports = { adjustmentItems, resolveStoreSlipCode, assertStoreSlipCode, buildIssuanceCode, buildAdjustmentCode, computeSlipHoldings, assertIssuanceDeletable, fillMissingSlipCodes, slipDatePart };
