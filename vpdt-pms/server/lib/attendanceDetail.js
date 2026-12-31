// lib/attendanceDetail.js — Báo Cáo > Chi Tiết Chấm Công (v33.80): ghép từng lượt chấm gốc vào dòng bảng công để biết đến ở đâu, về ở đâu. THUẦN LOGIC.
// Giờ đến, giờ về, số phút muộn, sớm vẫn lấy từ bảng công (lib/attendanceBoard.js), không tính lại ở đây.
const FILTERS = {
  ok: r => r.statusText === 'Đủ công', late: r => r.flags.includes('LATE'), early: r => r.flags.includes('EARLY'), lateEarly: r => r.flags.includes('LATE') || r.flags.includes('EARLY'),
  missing: r => r.flags.includes('MISSING'), absent: r => r.flags.includes('ABSENT'), leave: r => r.status === 'LEAVE' || r.status === 'TRIP', noShift: r => r.statusText === 'Chưa phân ca',
  elsewhere: r => !!(r.inElse || r.outElse)
};
const crosses = (t, workDate) => !!t && t.slice(0, 10) !== workDate;

// Ca đêm: lượt tan ca sáng hôm sau thuộc ngày bắt đầu ca. Ghi mốc đó sang dòng ngày bên cạnh để không liệt kê hai lần.
// rows: đủ các ngày liền nhau của từng người, theo thứ tự ngày.
function markEdges(rows) {
  rows.forEach((r, i) => {
    const prev = rows[i - 1], next = rows[i + 1];
    r.after = prev?.employeeCode === r.employeeCode && crosses(prev.outAt, prev.workDate) && prev.outAt >= `${r.workDate}T00:00` ? prev.outAt : '';
    r.before = next?.employeeCode === r.employeeCode && crosses(next.inAt, next.workDate) && next.inAt <= `${r.workDate}T23:59` ? next.inAt : '';
  });
  return rows;
}

// punches: [{ at: 'YYYY-MM-DD HH:MM:SS', employeeCode (chữ hoa), storeCode }]. ctx: { places: Map(mã điểm → tên), hoNames: Set tên điểm HO }.
function attachPunches(rows, punches, { places, hoNames }) {
  const byCode = new Map(), known = new Set(places.values());
  for (const p of punches) { if (!byCode.has(p.employeeCode)) byCode.set(p.employeeCode, []); byCode.get(p.employeeCode).push({ at: p.at, minute: p.at.slice(0, 16).replace(' ', 'T'), place: places.get(p.storeCode) || p.storeCode }); }
  for (const list of byCode.values()) list.sort((a, b) => a.at.localeCompare(b.at));
  for (const r of rows) {
    const start = `${r.workDate}T00:00`, end = `${r.workDate}T23:59`, lo = r.inAt && r.inAt < start ? r.inAt : start, hi = r.outAt > end ? r.outAt : end;
    const list = (byCode.get(String(r.employeeCode).toUpperCase()) || []).filter(p => p.minute >= lo && p.minute <= hi && !(r.after && p.minute <= r.after) && !(r.before && p.minute >= r.before));
    // Giờ Nhân Sự sửa tay không trùng lượt nào thì để trống nơi chấm. Ngày trước khi hệ thống lưu lượt chấm: chỉ biết nơi chấm đầu ngày.
    r.inPlace = r.in ? list.find(p => p.minute === r.inAt)?.place || (list.length ? '' : r.place || '') : '';
    r.outPlace = r.out ? list.filter(p => p.minute === r.outAt).at(-1)?.place || '' : '';
    // Mã điểm chưa khai tên thì không kết luận.
    const other = (place) => known.has(place) && (r.block === 'STORE' ? place !== r.dept : !hoNames.has(place));
    r.inElse = other(r.inPlace); r.outElse = other(r.outPlace);
    r.punches = list.map(p => ({ time: (p.at.slice(0, 10) === r.workDate ? '' : `${p.at.slice(8, 10)}/${p.at.slice(5, 7)} `) + p.at.slice(11), place: p.place }));
  }
  return rows;
}
const summarize = (rows) => { const n = (f) => rows.filter(f).length; return { ok: n(FILTERS.ok), late: n(FILTERS.late), early: n(FILTERS.early), bad: n(r => FILTERS.missing(r) || FILTERS.absent(r)) }; };

module.exports = { FILTERS, markEdges, attachPunches, summarize };
