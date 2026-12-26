// lib/kpiCodes.js — Danh mục mã sự kiện trừ, cộng KPI. Bảng đặt sẵn theo "Bảng tích mã sự kiện" của công ty; từ v33.09 sửa hoặc nhập file ở Đánh Giá KPI > Cấu Hình > Mã Nhật Ký.
// Mã: { code, group 1..5 = A..E, sign -1 trừ | 1 cộng (phải phê duyệt), min, max, name }. Hàm thuần.
const { HttpError } = require('./httpErrors');

const GROUPS = ['Khối lượng, tiến độ thực hiện công việc', 'Chất lượng, kết quả thực hiện công việc', 'Kỷ luật làm việc/Tinh thần phối hợp, hợp tác', 'Lập kế hoạch và tổ chức công việc', 'Đào tạo, phát triển nhân viên'];
const e = (code, group, min, max, name) => ({ code, group, sign: code[0] === 'm' ? 1 : -1, min, max, name });
const DEFAULT_CODES = [
  e('a1', 1, 1, 40, 'Một lần chậm thời gian hoàn thành công việc được giao'),
  e('b1', 2, 1, 30, 'Một lần không hoàn thành đúng yêu cầu chất lượng công việc (đã được quy định rõ, cụ thể về tiêu chuẩn) được giao'),
  e('c1', 3, 1, 10, 'Một lần vi phạm kỷ luật làm việc, có hành vi không đúng Văn hóa doanh nghiệp ở mức độ không nghiêm trọng (tham chiếu Nội quy lao động)'),
  e('c2', 3, 10, 50, 'Một lần vi phạm kỷ luật làm việc, có hành vi không đúng VHDN ở mức độ nghiêm trọng hoặc tái phạm việc vi phạm kỷ luật không nghiêm trọng'),
  e('c3', 3, 50, 100, 'Một lần vi phạm kỷ luật làm việc, có hành vi không đúng VHDN ở mức độ đặc biệt nghiêm trọng hoặc tái phạm vi phạm kỷ luật nghiêm trọng'),
  e('d1', 4, 1, 10, 'Không có kế hoạch thực hiện công việc cho bản thân và cho đơn vị gây ảnh hưởng liên đới đến cá nhân và/hoặc bộ phận khác'),
  e('d2', 4, 1, 10, 'Chậm không tham gia ý kiến hoặc không cung cấp thông tin đối với Kế hoạch, công việc của bộ phận khác theo đúng chức năng, nhiệm vụ và theo quy định phải tham gia ý kiến hoặc cung cấp thông tin'),
  e('d3', 4, 1, 10, 'Một lần có phản hồi của CBNV thuộc quyền về việc phân công công việc chồng chéo hoặc bố trí công việc không phù hợp và được chứng minh là đúng'),
  e('e1', 5, 1, 10, 'Một ngày chậm trong việc lập kế hoạch đào tạo định kỳ của bộ phận hoặc không tổng hợp nhu cầu đào tạo của bộ phận theo quy định hoặc hướng dẫn'),
  e('e2', 5, 1, 10, 'Một lần có phản hồi của CBNV thuộc quyền về việc không được quản lý đào tạo, hướng dẫn công việc theo đúng trách nhiệm hoặc việc đào tạo, hướng dẫn không đạt hiệu quả do lỗi chủ quan của quản lý và được chứng minh là đúng'),
  // Mã "Khác": file cũ có Khac2-1% và phiếu KPI cùng người bị trừ 1% ở tiêu chuẩn 2, nên số đi kèm là số thứ tự tiêu chuẩn.
  ...GROUPS.map((g, i) => e(`Khac${i + 1}`, i + 1, 1, [40, 30, 10, 10, 10][i], `Lý do khác thuộc tiêu chuẩn: ${g}`)),
  e('m1', 1, 1, 40, 'Khen thưởng do Hoàn thành vượt thời gian, tiến độ công việc được giao từ 5 ngày trở lên, đối với công việc mang tính phức tạp'),
  e('m2', 2, 1, 30, 'Khen thưởng do Hoàn thành vượt mong đợi, kỳ vọng về chất lượng công việc mang tính phức tạp, thể hiện rõ sự sáng tạo, chuyên nghiệp, trách nhiệm, có sáng kiến được áp dụng vào thực tế công việc'),
  e('m3', 3, 1, 100, 'Khen thưởng khi Thể hiện là tấm gương trong việc thực hiện đúng văn hóa doanh nghiệp, tuân thủ kỷ luật nội bộ, thường xuyên nhắc nhở đồng nghiệp tuân thủ kỷ luật, thành tích được ghi nhận từ các cấp lãnh đạo'),
  e('m4', 4, 1, 10, 'Khen thưởng khi Thể hiện sự nghiêm túc, chuyên nghiệp và thể hiện năng lực xuất sắc trong việc lập kế hoạch, tổ chức thực hiện công việc theo kế hoạch, phân công, giao việc cho nhân viên, kết quả góp phần gia tăng hiệu quả công việc, được các quản lý đồng cấp và cấp trên thừa nhận'),
  e('m5', 5, 1, 10, 'Khen thưởng khi Thể hiện được là hình mẫu người quản lý tích cực, hiệu quả trong hoạt động đào tạo nội bộ, huấn luyện nhân viên và đạt được thành quả rõ rệt, giúp nhân viên tiến bộ, đóng góp nguồn kế cận được các quản lý đồng cấp và cấp trên thừa nhận')
];
const MAX_CODES = 100, CODE_RE = /^[A-Za-z]{1,10}\d{1,3}$/;
const listOf = (saved) => (Array.isArray(saved) && saved.length ? saved : DEFAULT_CODES);
function cleanCodes(input) {
  if (input === undefined) return DEFAULT_CODES; const rows = Array.isArray(input) ? input : []; if (!rows.length || rows.length > MAX_CODES) throw new HttpError(400, `Phải có từ 1 đến ${MAX_CODES} mã nhật ký`); const seen = new Set();
  return rows.map(r => {
    const code = String(r?.code ?? '').trim(), name = String(r?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 600), group = Number(r?.group), sign = Number(r?.sign), num = (v) => (v === '' || v === null || v === undefined ? NaN : Math.round(Number(v) * 10) / 10), min = num(r?.min), max = num(r?.max);
    if (!CODE_RE.test(code)) throw new HttpError(400, `Mã "${code.slice(0, 20)}" không hợp lệ: gồm chữ không dấu rồi tới số, ví dụ a1`); if (seen.has(code.toLowerCase())) throw new HttpError(400, `Mã ${code} bị trùng`); seen.add(code.toLowerCase());
    if (!name) throw new HttpError(400, `Mã ${code}: chưa có nội dung sự kiện`); if (![1, 2, 3, 4, 5].includes(group)) throw new HttpError(400, `Mã ${code}: nhóm phải từ A đến E`); if (![-1, 1].includes(sign)) throw new HttpError(400, `Mã ${code}: chọn Trừ hoặc Cộng`);
    if (!(min > 0 && max <= 100 && min <= max)) throw new HttpError(400, `Mã ${code}: tỷ lệ phải từ 0,1% đến 100%, số đầu không lớn hơn số sau`); return { code, group, sign, min, max, name };
  });
}
module.exports = { GROUPS, DEFAULT_CODES, listOf, cleanCodes, CODE_RE };
