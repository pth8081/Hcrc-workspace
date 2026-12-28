// lib/shiftScope.js — v33.32: mẫu ca áp dụng cho toàn bộ hay một vài siêu thị (quy tắc ở public/js/module-conghop-xepca-core.js templatesForStore, dùng chung với màn hình).
'use strict';
const { templatesForStore } = require('../public/js/module-conghop-xepca-core.js');
const { HttpError } = require('./httpErrors');
const CONFIG_KEY = 'rosterAutoConfig', DRAFT_KEY = 'rosterAutoDrafts';

// Lưu danh mục Mẫu Ca: stores phải là siêu thị có trong danh mục; rỗng nghĩa là toàn bộ nên bỏ hẳn trường. Tên cũ đã lưu mà siêu thị vừa bị xoá thì tự bỏ.
function cleanShiftScopes(value, oldValue, stores) {
  const known = new Set(stores || []), before = new Map((oldValue || []).map(t => [t?.id, new Set(t?.stores || [])]));
  return value.map(t => {
    if (!t || t.stores === undefined) return t;
    const { stores: raw, ...rest } = t;
    if (raw === null) return rest;
    if (!Array.isArray(raw)) throw new HttpError(400, `Mẫu ca ${t.shiftCode || ''}: danh sách siêu thị không hợp lệ`);
    const bad = raw.find(s => !known.has(s) && !before.get(t.id)?.has(s));
    if (bad !== undefined) throw new HttpError(400, `Mẫu ca ${t.shiftCode || ''}: siêu thị "${String(bad).slice(0, 80)}" không có trong danh mục`);
    const list = [...new Set(raw.filter(s => known.has(s)))];
    if (raw.length && !list.length) throw new HttpError(400, `Mẫu ca ${t.shiftCode || ''}: các siêu thị đã chọn không còn trong danh mục, vui lòng chọn lại`);
    return list.length ? { ...rest, stores: list } : rest;
  });
}
function assertShiftForStore(templates, store, shiftTemplateId) {
  if (templatesForStore(templates, store).some(t => t.id === Number(shiftTemplateId))) return;
  const t = (templates || []).find(x => x.id === Number(shiftTemplateId));
  throw new HttpError(400, t ? `Ca ${t.shiftCode} ${t.isActive === false ? 'đã ngừng dùng' : `không áp dụng cho ${store}`}, vui lòng chọn ca khác` : 'Mẫu ca không tồn tại');
}
// Ngày nghỉ theo đơn đã duyệt để hiện ký hiệu trên bảng lịch: { cells: { mã: { ngày: { s, label, paid } } }, partial: { mã: { ngày: tên loại } } } (partial: nghỉ nửa ngày hoặc theo giờ, vẫn có ca).
function leaveCellsOf(leaves, codes, days, savedTypes) {
  const attendance = require('./attendance'), types = require('./leaveTypes'), { symbolOf } = require('../public/js/module-conghop-xepca-core.js');
  const payOf = new Map(types.resolveTypes(savedTypes).map(t => [t.id, t.pay])), cells = {}, partial = {};
  for (const l of leaves || []) {
    if (l.status !== 'APPROVED' || !codes.has(l.employeeCode) || l.fromDate > days.at(-1) || (l.toDate || l.fromDate) < days[0]) continue;
    const hourly = attendance.isHourlyLeave(l), pay = l.pay || payOf.get(l.typeId) || (['UNPAID', 'SICK', 'MATERNITY'].includes(l.leaveType) ? 'NONE' : 'COMPANY'), label = types.labelOf(l);
    for (const d of days) if (hourly ? l.fromDate === d : attendance.leaveCovers(l, d)) ((hourly ? partial : cells)[l.employeeCode] ||= {})[d] = hourly ? label : { s: symbolOf(l.leaveType)[0], label, paid: pay === 'COMPANY' };
  }
  return { cells, partial };
}
const renameKey = (map, a, b) => (map && a in map ? Object.fromEntries(Object.entries(map).map(([k, v]) => [k === a ? b : k, v])) : map);
const renameStoreInTemplates = (list, a, b) => (list || []).map(t => (t?.stores?.includes(a) ? { ...t, stores: [...new Set(t.stores.map(s => (s === a ? b : s)))] } : t));
const renameTitle = (map, a, b) => Object.fromEntries(Object.entries(map || {}).map(([k, v]) => [k, v?.positions?.some(p => p.title === a) ? { ...v, positions: v.positions.map(p => (p.title === a ? { ...p, title: b } : p)) } : v]));
module.exports = { CONFIG_KEY, DRAFT_KEY, templatesForStore, cleanShiftScopes, assertShiftForStore, leaveCellsOf, renameKey, renameStoreInTemplates, renameTitle };
