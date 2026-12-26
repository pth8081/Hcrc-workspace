// lib/fileIdIndex.js — Nhớ sẵn Id các bản ghi có tệp đính kèm của một bảng rất lớn (bản ghi công, phân ca): chỉ bản ghi tạo tay mới có
// tệp, nên không quét nội dung cả bảng mỗi lần kiểm tra quyền mở tệp. Lần đầu quét 1 lượt để gom bản ghi cũ.
const { getPool } = require('../db');
const { getAppDataValue, getAppDataValueCached, setAppDataValueIfMissing, withLockedAppDataValue } = require('./appData');

// key: khoá AppData lưu danh sách Id; table: tên bảng (hằng số trong code, không lấy từ người dùng).
module.exports = function createFileIdIndex(key, table) {
  async function ids() {
    const saved = await getAppDataValueCached(key);
    if (Array.isArray(saved)) return saved;
    const pool = await getPool();
    const result = await pool.request().query(`SELECT Id FROM dbo.${table} WHERE Payload LIKE N'%/uploads/%'`);
    await setAppDataValueIfMissing(key, result.recordset.map(r => Number(r.Id)));
    return (await getAppDataValue(key)) || [];
  }
  // Gọi TRƯỚC khi ghi bản ghi: thừa 1 Id thì vô hại, thiếu thì tệp bị coi là mồ côi.
  async function remember(record) {
    if (!JSON.stringify(record).includes('/uploads/')) return;
    await ids();
    await withLockedAppDataValue(key, (cur) => [...new Set([...(cur || []), Number(record.id)])]);
  }
  async function records() {
    const list = (await ids()).filter(Number.isSafeInteger);
    if (!list.length) return [];
    const pool = await getPool();
    const out = [];
    for (let i = 0; i < list.length; i += 1000) {
      const result = await pool.request().query(`SELECT Payload FROM dbo.${table} WHERE Id IN (${list.slice(i, i + 1000).join(',')})`);
      out.push(...result.recordset.map(r => JSON.parse(r.Payload)));
    }
    return out;
  }
  return { remember, records };
};
