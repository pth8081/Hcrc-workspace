// lib/leaveFiles.js — Giấy tờ kèm đơn nghỉ (giấy nghỉ hưởng BHXH, giấy kết hôn...). Nộp cùng đơn hoặc bổ sung sau.
const { HttpError } = require('./httpErrors');
const URL_RE = /^\/uploads\/[A-Za-z0-9._-]+$/, MAX_FILES = 5;
function cleanFiles(input) {
  const files = (Array.isArray(input) ? input : []).map(f => ({ fileUrl: String(f?.fileUrl || ''), fileName: String(f?.fileName || '').slice(0, 200) || 'Giấy tờ' }));
  if (files.length > MAX_FILES) throw new HttpError(400, `Kèm tối đa ${MAX_FILES} tệp`);
  if (files.some(f => !URL_RE.test(f.fileUrl))) throw new HttpError(400, 'Tệp đính kèm không hợp lệ');
  return files;
}
module.exports = { cleanFiles, MAX_FILES };
