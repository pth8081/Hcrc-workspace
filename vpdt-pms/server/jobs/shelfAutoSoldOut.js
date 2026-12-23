// jobs/shelfAutoSoldOut.js — Tự động đánh dấu "Đã bán hết" (quantity=0, Y HỆT nút "✅ Bán Hết" thủ công)
// khi "Số Lượng Còn Lại" ƯỚC TÍNH (theo "Bán Hôm Nay" — Số Lượng Bán BRGMART, 12/2026) chạm 0 — theo yêu
// cầu TRỰC TIẾP của người dùng: "để đảm bảo người ta phải chọn ghi nhận liên tục... nếu mà ghi nhận ấy
// mà đã bán hết ấy, thì cái ghi nhận nó sẽ bằng 0" → chọn phương án "Tự động coi như đã bán hết" (đánh
// đổi RÕ RÀNG đã cảnh báo và người dùng CHẤP NHẬN: ghi dữ liệu thật dựa trên ƯỚC TÍNH — đối tác BRGMART
// có thể trễ dữ liệu, quy tắc phân bổ FEFO-ưu-tiên-hôm-nay (lib/shelfSalesAllocation.js) là GIẢ ĐỊNH
// nghiệp vụ, không phải số liệu lô chính xác tuyệt đối theo từng giao dịch).
//
// CHỈ DÙNG "Bán Hôm Nay" (snapshot dbo.SalesQuantityTodaySnapshots, đồng bộ bởi jobs/salesQuantitySync.js
// — CHẠY NGAY SAU job đó mỗi chu kỳ, xem server.js) — KHÔNG BAO GIỜ dùng "Tổng Bán" (khoảng ngày tuỳ
// người dùng chọn, GET /sales-quantity/report-range) để tự động ghi dữ liệu — đúng thiết kế đã thông báo
// với người dùng, "Tổng Bán" CHỈ là số XEM (Báo Cáo/Đối Chiếu), không gắn với bất kỳ hành động ghi nào.
//
// AN TOÀN DỮ LIỆU LỊCH SỬ (người dùng nhấn mạnh: "tất cả các báo cáo đối chiếu... phải giữ lại nguyên để
// biết... thời hạn của hàng hóa"): dùng lại Y HỆT applyShelfRecordEdit({quantity:0}) ở
// lib/shelfStockEdit.js — cơ chế "✅ Bán Hết" ĐÃ CÓ SẴN, KHÔNG BAO GIỜ xoá dòng, chỉ set quantity=0.
// expiryDate/maHang/maVach/shelfLocationId/creator/creatorName GIỮ NGUYÊN 100% — dòng vẫn hiện đủ ở
// "📊 Báo Cáo" (badge "⚪ Đã bán hết")/"📊 Đối Chiếu"/Xuất Excel, chỉ ẩn khỏi "⏰ Hạn Sử Dụng" MẶC ĐỊNH
// (có ô tick "Hiện cả dòng đã bán hết" để xem lại bất cứ lúc nào — không mất dữ liệu).
//
// SYSTEM_USER (perms.admin=true) — bypass kiểm tra "item.dept !== user.dept" trong applyShelfRecordEdit()
// (job chạy NỀN, không có req.freshUser thật từ 1 phiên đăng nhập) — object GIẢ nội bộ, KHÔNG lưu/đăng
// nhập được qua bất kỳ route nào, chỉ dùng để TÁI DÙNG đúng logic ghi đã kiểm chứng kỹ (applyShelfRecordEdit)
// thay vì tự viết 1 đường ghi riêng kém an toàn hơn. lastEditedBy/lastEditedByName ghi lại đúng
// "system"/"Hệ thống (tự động — Số Lượng Bán)" để Lịch Sử/Báo Cáo PHÂN BIỆT được đây là hành động tự
// động, không phải người thao tác tay — không giả mạo thành 1 người dùng thật nào.
const { getAllForCollection, withLockedRecordForCollection } = require('../lib/recordStore');
const { applyShelfRecordEdit } = require('../lib/shelfStockEdit');
const { computeShelfSalesAllocationByRecordId } = require('../lib/shelfSalesAllocation');
const { getAppDataValue } = require('../lib/appData');
const { getSalesQuantityMapForMaDiems } = require('../lib/salesQuantitySnapshotStore');

const SYSTEM_USER = Object.freeze({
  username: 'system',
  name: 'Hệ thống (tự động — Số Lượng Bán)',
  dept: null,
  perms: Object.freeze({ admin: true })
});

async function runShelfAutoSoldOut() {
  let markedCount = 0;
  let errorCount = 0;
  try {
    const allRecords = await getAllForCollection('shelfRecords');
    const activeRecords = allRecords.filter(r => Number(r.quantity) > 0);
    if (!activeRecords.length) return { markedCount, errorCount };
    const storeExternalCodes = (await getAppDataValue('storeExternalCodes')) || {};
    const depts = [...new Set(activeRecords.map(r => r.dept))];
    for (const dept of depts) {
      try {
        const raw = storeExternalCodes[dept];
        if (!raw) continue; // chưa cấu hình Mã Điểm -> không có dữ liệu Bán Hôm Nay cho siêu thị này
        const codes = [...new Set(String(raw).split(',').map(s => s.trim()).filter(Boolean))];
        if (!codes.length) continue;
        const map = await getSalesQuantityMapForMaDiems(codes);
        const entries = codes.map(c => map[c]).filter(Boolean);
        if (!entries.length) continue; // chưa có snapshot (vừa khởi động, hoặc chưa đồng bộ thành công lần nào)
        const byMaHang = {};
        for (const e of entries) for (const [maHang, qty] of Object.entries(e.byMaHang || {})) byMaHang[maHang] = (byMaHang[maHang] || 0) + qty;

        const deptRecords = allRecords.filter(r => r.dept === dept);
        // snapshotQtyById — quantity ĐÚNG lúc tính allocation (xem lớp chắn race-condition ngay dưới).
        const snapshotQtyById = new Map(deptRecords.map(r => [r.id, Number(r.quantity) || 0]));
        const snapshotScanById = new Map(deptRecords.map(r => [r.id, r.lastScannedAt]));
        const allocation = computeShelfSalesAllocationByRecordId(deptRecords, byMaHang);
        for (const [recordId, { remainingToday }] of allocation) {
          if (remainingToday > 0 || !(snapshotQtyById.get(recordId) > 0)) continue; // còn hàng, hoặc đã bán hết từ trước
          try {
            // staleQuantity (closure) — tách biệt "giao dịch khoá chạy thành công" khỏi "THẬT SỰ có thay
            // đổi gì" — nếu không tách, markedCount/log sẽ nói sai số dòng được đánh dấu khi nhánh race-
            // guard ngay dưới được dùng tới (item đã đổi khác lúc khoá được, không có gì để sửa).
            let staleQuantity = false;
            await withLockedRecordForCollection('shelfRecords', recordId, (item) => {
              // VÁ RACE CONDITION (CONFIRMED qua agent review độc lập, 12/2026) — bản trước CHỈ kiểm tra
              // "item.quantity <= 0", nên nếu nhân viên "💾 Cập Nhật" sang 1 SỐ DƯƠNG KHÁC (VD đếm lại
              // còn 8, không phải Bán Hết) đúng vào khoảng giữa lúc job đọc snapshot (tính allocation ở
              // trên) và lúc job khoá được đúng dòng này, job vẫn ghi đè thẳng về 0 (mất số liệu tay vừa
              // đếm + xoá dấu vết ai cập nhật, vì lastEditedBy đổi thành "system"). Vá ĐÚNG gốc: so sánh
              // quantity TƯƠI đọc ngay trong giao dịch khoá với CHÍNH quantity đã dùng để TÍNH allocation
              // (snapshotQtyById, chụp NGAY lúc gọi computeShelfSalesAllocationByRecordId ở trên) — khác
              // nhau DÙ THEO HƯỚNG NÀO (không chỉ riêng "đã về 0") đều coi là dữ liệu đã đổi kể từ lúc
              // tính, bỏ qua NGAY, để lượt job kế tiếp (5-30 phút sau) tự tính lại với dữ liệu mới nhất —
              // không đoán/ghi đè dựa trên số liệu đã lỗi thời.
              // So cả lastScannedAt: bấm Cập Nhật đúng số cũ là xác nhận còn đủ, không được ghi đè về 0.
              if (Number(item.quantity) !== snapshotQtyById.get(recordId) || item.lastScannedAt !== snapshotScanById.get(recordId)) { staleQuantity = true; return item; }
              return applyShelfRecordEdit(item, { quantity: 0 }, SYSTEM_USER, allRecords, byMaHang);
            });
            if (!staleQuantity) markedCount++;
          } catch (err) {
            errorCount++;
            console.error(`⛔ jobs/shelfAutoSoldOut: lỗi đánh dấu "Đã bán hết" tự động (recordId=${recordId}, dept=${dept}) —`, err.message);
          }
        }
      } catch (err) {
        errorCount++;
        console.error(`⛔ jobs/shelfAutoSoldOut: lỗi xử lý siêu thị "${dept}" —`, err.message);
      }
    }
  } catch (err) {
    console.error('⛔ jobs/shelfAutoSoldOut: lỗi chung —', err.message);
  }
  if (markedCount > 0) {
    console.log(`✅ jobs/shelfAutoSoldOut: tự động đánh dấu "Đã bán hết" cho ${markedCount} dòng (ước tính Còn Lại <= 0 theo Bán Hôm Nay).`);
  }
  return { markedCount, errorCount };
}

module.exports = { runShelfAutoSoldOut, SYSTEM_USER };
