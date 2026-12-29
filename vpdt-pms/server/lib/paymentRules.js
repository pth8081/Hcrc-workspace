// lib/paymentRules.js — v33.40: giới hạn số tiền thanh toán theo giá trị ĐÃ DUYỆT của hồ sơ nguồn.
//
// - Đề xuất Mua Bán/Sửa Chữa và hợp đồng trả một lần: vượt là CHẶN (kind BLOCK).
// - Hợp đồng định kỳ: số tiền mỗi kỳ có thể khác nhau nên vượt giá trị một kỳ thì BẮT GHI LÝ DO (kind REASON).
// - Nguồn không khai số tiền: không đối chiếu được, cũng bắt ghi lý do.
// - Đề nghị lập tay, hoặc hồ sơ nguồn không còn: không áp dụng.
//
// Chỉ cộng các đề nghị ĐÃ GỬI. Nháp chưa tính, để người lập còn chuyển tiền qua lại giữa các đợt; đề nghị bị
// từ chối cũng chưa tính. Cả hai đều bị kiểm lại đúng lúc gửi. Nơi gọi phải giữ khoá payment_source:<...>.
'use strict';

const { HttpError } = require('./httpErrors');

const TOLERANCE = 1; // làm tròn 1đ
const money = v => Math.max(0, Number(v) || 0);
const fmt = v => `${Math.round(v).toLocaleString('vi-VN')} VNĐ`;
const totalOf = pr => (Array.isArray(pr.installments) && pr.installments.length
  ? pr.installments.reduce((s, it) => s + money(it?.amount), 0) : money(pr.amount));

function isPeriodicSource(sourceModule, source) {
  return sourceModule === 'CONTRACT' && source?.paymentType === 'PERIODIC';
}

// Sửa chữa: chi phí kỹ thuật ghi chỉ thành giá trị đã duyệt khi có người duyệt SAU bước kỹ thuật. Quy trình một
// bước thì kỹ thuật là bước cuối, không ai duyệt con số đó nên vẫn lấy giá trị đề xuất.
function approvedLimitOf(sourceModule, source) {
  const amount = money(source.amount);
  if (sourceModule !== 'SUA_CHUA') return amount;
  const approvals = (source.history || []).filter(h => h.action === 'APPROVED' && !h.invalidated);
  const tech = approvals.find(h => h.techEstimatedCost !== undefined);
  const approvedAfterTech = !!tech && approvals.some(h => h.step > tech.step);
  return approvedAfterTech ? Math.max(amount, money(source.techEstimatedCost)) : amount;
}

// Nguồn trả một lần: các đề nghị đã chi đã đủ giá trị đã duyệt chưa.
function isSourceFullyPaid(sourceModule, source, all) {
  const limit = approvedLimitOf(sourceModule, source);
  if (limit <= 0 || isPeriodicSource(sourceModule, source)) return false;
  const paid = (all || []).filter(p => p.status === 'PAID');
  return otherRequestsTotal({ id: null, sourceModule, sourceId: source.id }, false, paid) >= limit - TOLERANCE;
}

// Tổng đã đề nghị của các đề nghị KHÁC cùng nguồn (định kỳ: chỉ cùng một kỳ).
function otherRequestsTotal(pr, periodic, all) {
  return (all || []).filter(o => {
    if (o.id === pr.id || o.sourceModule !== pr.sourceModule || o.sourceId !== pr.sourceId) return false;
    if (o.status === 'DRAFT' || o.status === 'REJECTED') return false;
    const sameCycle = !!pr.cycleGroupId && o.cycleGroupId === pr.cycleGroupId;
    // Hợp đồng từng trả định kỳ rồi đổi sang một lần: các kỳ cũ không tính vào giá trị một lần.
    return periodic ? sameCycle : (sameCycle || o.sourcePaymentType !== 'PERIODIC');
  }).reduce((s, o) => s + totalOf(o), 0);
}

function evaluatePaymentLimit(pr, source, all) {
  if (!source || !pr.sourceModule || pr.sourceModule === 'MANUAL') return null;
  const periodic = isPeriodicSource(pr.sourceModule, source);
  const limit = approvedLimitOf(pr.sourceModule, source);
  const others = otherRequestsTotal(pr, periodic, all);
  const total = others + totalOf(pr);
  const unknown = limit <= 0;
  const over = unknown ? 0 : (total - limit > TOLERANCE ? total - limit : 0);
  return { kind: periodic || unknown ? 'REASON' : 'BLOCK', periodic, limit, others, total, over, unknown };
}

// Ghi kết quả đối chiếu lên đề nghị để người duyệt thấy; enforce=true (đang gửi/đang chờ duyệt) thì chặn.
function applyPaymentLimit(pr, ctx, { enforce, reason } = {}) {
  if (!ctx) return;
  const r = evaluatePaymentLimit(pr, ctx.source, ctx.allPaymentRequests);
  if (!r) return;
  const newReason = String(reason || '').trim().slice(0, 500);
  if (newReason) pr.overLimitReason = newReason;
  // Số tiền tăng thêm so với lần ghi lý do trước: lý do cũ không còn đúng, phải ghi lại.
  else if (pr.overLimitReason && pr.paymentLimit && r.total - pr.paymentLimit.total > TOLERANCE) delete pr.overLimitReason;
  if (!r.over && !r.unknown) delete pr.overLimitReason;
  if (enforce && r.over && r.kind === 'BLOCK') {
    const left = Math.max(0, r.limit - r.others);
    throw new HttpError(409, `Tổng tiền đề nghị ${fmt(r.total)} vượt giá trị đã duyệt ${fmt(r.limit)}${r.others ? ` (các đề nghị khác đã ${fmt(r.others)})` : ''} — đề nghị này chỉ được tối đa ${fmt(left)}. Nếu chi phí thật sự tăng, cần trình duyệt lại hồ sơ nguồn.`);
  }
  if (enforce && (r.over || r.unknown) && !pr.overLimitReason) {
    throw new HttpError(409, r.unknown
      ? 'Vui lòng nhập lý do vượt/không đối chiếu được: hồ sơ nguồn không khai số tiền nên không so được với giá trị đã duyệt.'
      : `Vui lòng nhập lý do vượt: tổng tiền kỳ này ${fmt(r.total)} vượt giá trị hợp đồng ${fmt(r.limit)}.`);
  }
  pr.paymentLimit = { limit: r.limit, others: r.others, total: r.total, over: r.over, unknown: r.unknown, periodic: r.periodic };
}

// Lúc DUYỆT: đề nghị gửi từ trước bản 33.40 chưa được đối chiếu. Người duyệt không sửa số được nên chỉ dẫn cách trả lại.
function assertPaymentLimitForApproval(pr, ctx) {
  try {
    applyPaymentLimit(pr, ctx, { enforce: true });
  } catch (err) {
    throw new HttpError(409, /^Vui lòng nhập lý do/.test(err.message)
      ? `${err.message.replace(/^Vui lòng nhập lý do vượt[^:]*: /, 'Chưa ghi lý do: ')} Bấm "Yêu Cầu Bổ Sung" để người lập ghi lý do rồi gửi lại.`
      : `${err.message} Bấm "Yêu Cầu Bổ Sung" hoặc "Từ Chối" để người lập sửa số tiền.`);
  }
}

// Lúc LẬP nháp từ nguồn trả một lần: nguồn đã trả một phần thì chỉ còn được đề nghị phần còn lại.
function limitInstallmentsForStart(sourceModule, source, all, installments, isOverride) {
  if (isPeriodicSource(sourceModule, source)) return installments;
  const limit = approvedLimitOf(sourceModule, source);
  if (limit <= 0) return installments;
  const others = otherRequestsTotal({ id: null, sourceModule, sourceId: source.id }, false, all);
  const left = limit - others;
  if (left <= TOLERANCE) throw new HttpError(409, `Hồ sơ này đã đề nghị thanh toán đủ giá trị đã duyệt (${fmt(limit)})`);
  const total = installments.reduce((s, it) => s + money(it.amount), 0);
  if (total - left <= TOLERANCE) return installments;
  if (isOverride) {
    throw new HttpError(409, `Tổng các đợt ${fmt(total)} vượt giá trị đã duyệt ${fmt(limit)}${others ? ` (đã đề nghị ${fmt(others)})` : ''} — chỉ được tối đa ${fmt(left)}`);
  }
  if (!others) return installments; // lịch trả trên hồ sơ nguồn tự lệch: vẫn cho lập nháp, sửa trước khi gửi
  return [{ ...installments[0], description: 'Phần còn lại', amount: left, dueDate: '' }];
}

module.exports = { evaluatePaymentLimit, applyPaymentLimit, assertPaymentLimitForApproval, limitInstallmentsForStart, isSourceFullyPaid, approvedLimitOf };
