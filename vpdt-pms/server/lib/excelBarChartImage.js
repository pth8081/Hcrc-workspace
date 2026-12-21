// lib/excelBarChartImage.js — Vẽ "biểu đồ cột ngang" THẬT dưới dạng ảnh PNG tĩnh, nhúng vào file Excel
// qua ExcelJS (xem addChartImage() ở lib/checklistReportExport.js).
//
// LÝ DO FILE NÀY TỒN TẠI (12/2026, phản hồi người dùng "Dashboard vẫn cần biểu đồ giống ảnh gửi cho rõ
// ràng" — sau khi thử phương án "Thanh Dữ Liệu"/dataBar, người dùng xác nhận vẫn muốn biểu đồ THẬT):
// thư viện Excel server đang dùng (ExcelJS) KHÔNG hỗ trợ tạo biểu đồ Excel thật (không có API
// addChart) — cách duy nhất tạo ra hình ảnh giống hệt biểu đồ cột ngang là TỰ VẼ bằng SVG (hình chữ
// nhật + chữ, không cần thư viện biểu đồ nào) rồi dùng `sharp` (đã thêm vào package.json — CẦN
// `npm install` sau khi deploy đợt này) để chuyển SVG -> PNG, nhúng vào ô Excel như 1 ảnh TĨNH (không
// sửa/kéo-thả lại trong Excel được như biểu đồ thật, nhưng hiển thị ĐÚNG hình dạng mong muốn, không phụ
// thuộc phiên bản Excel/LibreOffice/Google Sheets người xem dùng).
'use strict';
const sharp = require('sharp');

function escXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Word-wrap THÔ theo số ký tự/dòng (đủ dùng cho nhãn tiếng Việt trong biểu đồ — không cần đo chiều rộng
// font chính xác như trình duyệt, chỉ cần "đủ gọn để không tràn ra ngoài khung nhãn").
function wrapLabel(text, maxCharsPerLine, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length > maxCharsPerLine && current) {
      lines.push(current);
      current = w;
    } else {
      current = candidate;
    }
    if (lines.length >= maxLines - 1) break;
  }
  if (current) lines.push(current);
  // Dồn phần còn lại (nếu bị cắt do đạt maxLines) vào dòng cuối, có "…" báo còn nữa.
  const consumedWords = lines.join(' ').split(' ').length;
  if (consumedWords < words.length) {
    lines[lines.length - 1] = `${lines[lines.length - 1]}…`;
  }
  return lines.slice(0, maxLines);
}

const DEFAULTS = { width: 620, labelWidth: 320, rowHeight: 26, lineHeight: 15, topPad: 46, bottomPad: 14, maxLabelLines: 3, maxLabelChars: 38 };

// computeChartLayout() — DÙNG CHUNG bởi renderHorizontalBarChartSvg() (vẽ thật) VÀ addChartImage()
// (lib/checklistReportExport.js, tính số dòng Excel cần chừa trống) — tính 1 LẦN duy nhất, tránh lệch
// chiều cao ảnh thật vs. chỗ trống đã chừa (ảnh đè lên bảng/nội dung bên dưới nếu 2 nơi tính khác nhau).
function computeChartLayout(items, opts) {
  const o = { ...DEFAULTS, ...(opts || {}) };
  const rows = (items || []).map((it) => {
    const lines = wrapLabel(it.label, o.maxLabelChars, o.maxLabelLines);
    const h = Math.max(o.rowHeight, lines.length * o.lineHeight + 10);
    return { ...it, lines, rowH: h };
  });
  const totalRowsHeight = rows.reduce((sum, r) => sum + r.rowH, 0);
  const height = o.topPad + totalRowsHeight + o.bottomPad;
  return { opts: o, rows, height, width: o.width };
}

function renderHorizontalBarChartSvg(title, items, opts) {
  const { opts: o, rows, height, width } = computeChartLayout(items, opts);
  const valueW = 60;
  const barAreaW = width - o.labelWidth - valueW - 20;
  const maxVal = Math.max(...rows.map((i) => Number(i.value) || 0), 1);
  const barColor = o.barColor || '#ED7D31';
  const unit = o.unit || '';

  let y = o.topPad;
  let bars = '';
  rows.forEach((it) => {
    const barW = Math.max(2, ((Number(it.value) || 0) / maxVal) * barAreaW);
    const barY = y + (it.rowH - (it.rowH - 14)) / 2;
    const barH = Math.min(18, it.rowH - 10);
    const textStartY = y + it.rowH / 2 - ((it.lines.length - 1) * o.lineHeight) / 2 + 4;
    const labelTspans = it.lines.map((line, idx) => `<tspan x="${o.labelWidth - 8}" y="${textStartY + idx * o.lineHeight}">${escXml(line)}</tspan>`).join('');
    bars += `
      <text font-size="12.5" font-family="Times New Roman, serif" text-anchor="end" fill="#222">${labelTspans}</text>
      <rect x="${o.labelWidth}" y="${barY}" width="${barW}" height="${barH}" fill="${barColor}" rx="2"/>
      <text x="${o.labelWidth + barW + 8}" y="${y + it.rowH / 2 + 4}" font-size="13" font-family="Times New Roman, serif" fill="#222">${escXml(it.value)}${unit}</text>
    `;
    y += it.rowH;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>
    <text x="${width / 2}" y="24" font-size="15" font-weight="bold" font-family="Times New Roman, serif" text-anchor="middle" fill="#1F1F1F">${escXml(title)}</text>
    <line x1="${o.labelWidth}" y1="${o.topPad - 10}" x2="${o.labelWidth}" y2="${height - o.bottomPad}" stroke="#ccc" stroke-width="1"/>
    ${bars}
  </svg>`;
}

async function renderHorizontalBarChartPng(title, items, opts) {
  const svg = renderHorizontalBarChartSvg(title, items, opts);
  const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  const { width, height } = computeChartLayout(items, opts);
  return { buffer, width, height };
}

module.exports = { renderHorizontalBarChartPng, computeChartLayout, wrapLabel };
