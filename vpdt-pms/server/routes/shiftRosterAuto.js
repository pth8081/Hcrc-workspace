// routes/shiftRosterAuto.js — /api/shift-roster/auto (v33.32): phân ca tự động. Trình duyệt xếp lịch (public/js/module-conghop-xepca-core.js, nặng tính toán),
// máy chủ cấp dữ liệu, giữ bản nháp và cấu hình của từng siêu thị, kiểm lại bằng cùng quy tắc rồi mới ghi vào lịch thật.
// Gắn vào router của routes/shiftRosterImport.js nên đã qua kiểm quyền xem lịch ca; siêu thị luôn lấy theo resolveStore (quản lý siêu thị chỉ siêu thị mình).
'use strict';
const crypto = require('crypto');
const core = require('../public/js/module-conghop-xepca-core.js');
const attendance = require('../lib/attendance');
const { storeStandard } = require('../lib/payrollWork');
const leaveTypes = require('../lib/leaveTypes');
const { getAppDataValue, setAppDataValueIfMissing, withLockedAppDataValue } = require('../lib/appData');
const { getAllForCollection } = require('../lib/recordStore');
const { queryRoster } = require('../lib/rosterStore');
const { findLockedPayrollPeriodForDate } = require('../lib/payroll');
const { insertSystemLog } = require('../lib/systemLogStore');
const { notifyUsers } = require('../lib/notifications');
const { sendCatchError } = require('../lib/errorResponse');
const { HttpError } = require('../lib/httpErrors');
const { assertRange } = require('../lib/shiftRosterImport');
const { CONFIG_KEY, DRAFT_KEY, leaveCellsOf } = require('../lib/shiftScope');

const MAX_AUTO_DAYS = 62, EDGE = 14, BATCH = 200, KEEP_DAYS = 60;
const move = (day, n) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + n); return attendance.localDateStr(d); };
const vn = (d) => d.split('-').reverse().join('/');
const newRev = () => crypto.randomBytes(8).toString('hex');

module.exports = (router, { resolveStore, loadStoreEmployees, applyCells }) => {
  // Mọi thứ cần để xếp và kiểm lịch của một siêu thị, tính lại mỗi lần gọi nên đơn nghỉ mới duyệt cũng được thấy.
  async function loadWorld(req, store, days) {
    const pre = Array.from({ length: EDGE }, (_, i) => move(days[0], i - EDGE)), post = Array.from({ length: EDGE }, (_, i) => move(days.at(-1), i + 1));
    const [{ employees }, templates, leaves, payrollPeriods, publicHolidays, rate, savedTypes, swaps] = await Promise.all([
      loadStoreEmployees(req, store), getAppDataValue('shiftTemplates'), getAllForCollection('leaveRequests'), getAllForCollection('payrollPeriods'), getAppDataValue('publicHolidays'),
      getAppDataValue('payrollRateConfig'), getAppDataValue(leaveTypes.CONFIG_KEY), getAllForCollection('shiftSwapRequests')
    ]);
    const codes = new Set(employees.map(e => e.code)), all = [...pre, ...days, ...post], roster = codes.size ? (await queryRoster({ from: pre[0], to: post.at(-1), employeeCodes: [...codes] })).filter(r => r.status !== 'CANCELLED') : [];
    const cells = {}, set = (code, day, v) => { (cells[code] ||= {})[day] = v; };
    for (const r of roster) set(r.employeeCode, r.workDate, { id: r.shiftTemplateId, ...(r.storeCode !== store ? { other: r.storeCode } : {}), ...(r.status === 'SWAPPED' ? { swapped: true } : {}) });
    const approved = swaps.filter(s => s.status === 'APPROVED' && codes.has(s.requesterEmployeeCode)), given = new Map((await queryRoster({ ids: approved.map(s => s.requesterRosterId) })).map(r => [r.id, r]));
    const { cells: leaveCells, partial } = leaveCellsOf(leaves, codes, days, savedTypes);
    // Ngày đã nhường ca cho người khác (đổi ca đã duyệt): giữ là ngày nghỉ, không xếp lại.
    for (const s of approved) { const r = given.get(s.requesterRosterId); if (r && r.status !== 'CANCELLED' && !cells[s.requesterEmployeeCode]?.[r.workDate]) set(s.requesterEmployeeCode, r.workDate, { id: 0, swapped: true }); }
    const used = new Set(roster.map(r => r.shiftTemplateId)), usable = core.templatesForStore(templates, store), ids = new Set(usable.map(t => t.id));
    const pickT = (t) => ({ id: t.id, shiftCode: t.shiftCode, shiftName: t.shiftName, startTime: t.startTime, endTime: t.endTime, startTime2: t.startTime2 || null, endTime2: t.endTime2 || null });
    return {
      store, days, pre, post, employees, cells, leaves: leaveCells, partial, usable: usable.map(t => t.id), templates: [...usable, ...(templates || []).filter(t => used.has(t.id) && !ids.has(t.id))].map(pickT),
      holidays: all.filter(d => attendance.isHolidayDate(d, publicHolidays)), today: attendance.localDateStr(new Date()), standardDays: storeStandard(new Date(Number(days[0].slice(0, 4)), Number(days[0].slice(5, 7)), 0).getDate(), rate), // cùng công chuẩn với bảng lương: xếp đủ lịch thì đủ công
      lockedMonths: [...new Set(days.map(d => d.slice(0, 7)))].filter(m => findLockedPayrollPeriodForDate(payrollPeriods, `${m}-01`))
    };
  }
  // Vị trí lấy theo chức danh đang có ở siêu thị; cấu hình đã lưu của vị trí nào thì dùng lại, chưa có thì để trống cho màn hình tự gợi ý.
  function cleanPositions(input, world) {
    const usable = new Set(world.usable), titles = [...new Set(world.employees.map(e => e.title))], given = new Map((Array.isArray(input) ? input : []).map(x => [String(x?.title ?? ''), x]));
    return titles.map(title => {
      const x = given.get(title) || {}, need = {};
      for (const id of usable) { const v = x.need?.[id]; need[id] = [0, 1].map(i => Math.min(500, Math.max(0, Math.round(Number(v?.[i]) || 0)))); }
      const shift = Number(x.shift);
      return { title, mode: ['AUTO', 'FIXED', 'MANUAL'].includes(x.mode) ? x.mode : 'AUTO', need, shift: usable.has(shift) ? shift : null, off: [...new Set((Array.isArray(x.off) ? x.off : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))] };
    });
  }
  function cleanRows(input, world) {
    const out = {};
    for (const e of world.employees) {
      const r = input?.[e.code];
      if (!Array.isArray(r) || r.length !== world.days.length) throw new HttpError(409, 'Danh sách nhân viên vừa thay đổi, vui lòng mở lại Tự Động Phân Ca');
      out[e.code] = r.map(v => (Number.isSafeInteger(Number(v)) ? Number(v) : 0));
    }
    return out;
  }
  // Ghép nháp với lịch thật lúc này. Nháp dùng ca vừa ngừng hoặc không còn áp dụng thì dừng, không được hiểu là "cho nghỉ".
  function mergeWorld(world, rows, base) {
    const w = core.buildWorld(world), m = core.mergeDraft(w, rows, base, false);
    if (m.lost.length) throw new HttpError(409, `Mẫu ca vừa thay đổi: ${m.lost.length} ô trong bản nháp dùng ca không còn áp dụng cho siêu thị. Vui lòng đóng rồi mở lại bản nháp để xếp lại các ô đó`);
    return { w, ...m };
  }
  const draftOf = async (store) => (await getAppDataValue(DRAFT_KEY))?.[store] || null;
  const publicDraft = (d) => (d ? { from: d.from, to: d.to, rows: d.rows, base: d.base, positions: d.positions, rules: d.rules, rev: d.rev, byName: d.byName, at: d.at, partial: !!d.touched?.length } : null);
  const wrap = (label, fn) => async (req, res) => { try { await fn(req, res); } catch (err) { sendCatchError(res, err, label); } };

  router.get('/auto', wrap('GET /api/shift-roster/auto', async (req, res) => {
    const store = await resolveStore(req, req.query.store), draft = await draftOf(store);
    const days = req.query.draft === '1' && draft ? assertRange(draft.from, draft.to, MAX_AUTO_DAYS) : assertRange(req.query.from, req.query.to, MAX_AUTO_DAYS);
    const world = await loadWorld(req, store, days);
    if (!world.usable.length) throw new HttpError(400, 'Siêu thị này chưa có Mẫu Ca nào. Nhân Sự khai ở Công & Phép → Cấu Hình → Mẫu Ca trước');
    if (!world.employees.length) throw new HttpError(400, `Không tìm thấy nhân viên làm theo ca ở ${store}`);
    res.json({ ...world, config: (await getAppDataValue(CONFIG_KEY))?.[store] || null, draft: publicDraft(draft) });
  }));

  // Lưu nháp: baseRev là bản đang mở; người khác vừa lưu bản khác thì báo, không ghi đè.
  router.post('/auto/draft', wrap('POST /api/shift-roster/auto/draft', async (req, res) => {
    const store = await resolveStore(req, req.body?.store), days = assertRange(req.body?.from, req.body?.to, MAX_AUTO_DAYS), world = await loadWorld(req, store, days), user = req.freshUser;
    const next = { from: days[0], to: days.at(-1), rows: cleanRows(req.body?.rows, world), base: cleanRows(req.body?.base, world), positions: cleanPositions(req.body?.positions, world), rules: core.cleanRules(req.body?.rules), rev: newRev(), by: user.username, byName: user.name || user.username, at: attendance.nowVN() };
    mergeWorld(world, next.rows, next.base);
    await setAppDataValueIfMissing(DRAFT_KEY, {});
    await withLockedAppDataValue(DRAFT_KEY, (cur) => {
      const old = cur?.[store];
      if (old && old.rev !== req.body?.baseRev) throw new HttpError(409, `${old.byName} vừa lưu bản nháp khác của siêu thị này (${old.at}). Vui lòng mở lại để xem bản đó`);
      const oldest = move(attendance.localDateStr(new Date()), -KEEP_DAYS), kept = Object.fromEntries(Object.entries(cur || {}).filter(([, d]) => d?.to >= oldest));
      return { ...kept, [store]: { ...next, ...(old?.touched?.length ? { touched: old.touched } : {}) } };
    });
    await setAppDataValueIfMissing(CONFIG_KEY, {});
    await withLockedAppDataValue(CONFIG_KEY, (cur) => ({ ...cur, [store]: { positions: next.positions, rules: next.rules } })); // nhớ tiêu chí cho lần sau
    res.json({ draft: publicDraft(next) });
  }));
  router.post('/auto/draft/delete', wrap('POST /api/shift-roster/auto/draft/delete', async (req, res) => {
    const store = await resolveStore(req, req.body?.store);
    if (await draftOf(store)) await withLockedAppDataValue(DRAFT_KEY, (cur) => {
      if (cur?.[store] && cur[store].rev !== req.body?.rev) throw new HttpError(409, `${cur[store].byName} vừa lưu bản nháp khác, vui lòng mở lại`);
      const { [store]: _bo, ...rest } = cur || {}; return rest;
    });
    res.json({ ok: true });
  }));

  // Lưu & Sử Dụng: ghi bản nháp đã lưu vào lịch thật, mỗi lượt tối đa BATCH ô (màn hình gọi lại tới khi done). Mỗi lượt tính lại từ đầu xem còn ô nào khác lịch thật,
  // không đếm vị trí: giữa hai lượt có thể vừa duyệt đơn nghỉ, chốt lương hay thêm bớt nhân viên. Gọi lại sau khi mất mạng cũng không ghi trùng.
  router.post('/auto/apply', wrap('POST /api/shift-roster/auto/apply', async (req, res) => {
    const store = await resolveStore(req, req.body?.store), draft = await draftOf(store), user = req.freshUser;
    if (!draft || draft.rev !== req.body?.rev) throw new HttpError(409, 'Bản nháp vừa được người khác sửa hoặc đã dùng rồi, vui lòng mở lại');
    const days = assertRange(draft.from, draft.to, MAX_AUTO_DAYS), world = await loadWorld(req, store, days);
    if (world.employees.some(e => !draft.rows[e.code])) throw new HttpError(409, 'Siêu thị vừa có thêm nhân viên, vui lòng mở lại bản nháp để xếp cho người mới');
    const { w, clash } = mergeWorld(world, draft.rows, draft.base), found = core.check(w, draft.positions, draft.rules, false).issues.filter(i => i.level === 'E');
    if (found.length) throw new HttpError(400, `Còn ${found.length} lỗi phải sửa trước khi dùng: ${found.slice(0, 3).map(i => i.text).join('; ')}`);
    const gone = new Set((draft.skipped || []).map(c => `${c.employeeCode}|${c.workDate}`)), diff = [];
    w.people.forEach((e, p) => { for (let d = w.from; d < w.to; d++) if (!w.lock[p][d] && w.grid[p][d] !== w.orig[p][d] && !gone.has(`${e.code}|${w.all[d]}`)) diff.push({ employeeCode: e.code, workDate: w.all[d], shiftTemplateId: w.grid[p][d] ? w.shifts[w.grid[p][d] - 1].id : null }); });
    const part = diff.slice(0, BATCH), done = diff.length <= BATCH, mark = (fn) => withLockedAppDataValue(DRAFT_KEY, (cur) => (cur?.[store]?.rev === draft.rev ? fn(cur) : cur));
    let touched = [...new Set([...(draft.touched || []), ...part.map(c => c.employeeCode)])], skipped = draft.skipped || [], changed = 0;
    if (part.length) {
      await mark(cur => ({ ...cur, [store]: { ...cur[store], touched } })); // ghi trước: lỗi giữa chừng thì người đã có ca mới vẫn được báo ở lượt sau
      const result = await applyCells(store, part, { user, importId: `auto-${draft.rev}`, by: 'phân ca tự động' });
      changed = result.changed; skipped = [...skipped, ...result.skipped];
    }
    if (done) skipped = [...skipped, ...clash.map(([employeeCode, workDate]) => ({ employeeCode, workDate, reason: 'ca vừa được người khác đổi sau lúc lưu nháp, giữ theo lịch mới' }))];
    let mineDone = false; // hai người cùng bấm: chỉ lượt xoá được nháp mới báo nhân viên
    await mark(cur => { const { [store]: mine, ...rest } = cur; mineDone = done; return done ? rest : { ...cur, [store]: { ...mine, skipped } }; });
    if (mineDone) {
      const profiles = require('../lib/workIdentity').withAccounts(await getAppDataValue('employeeProfiles'), req.allUsers), set = new Set(touched), names = profiles.filter(p => set.has(p.employeeCode) && p.username).map(p => p.username);
      if (names.length) await notifyUsers(names, 'ROSTER', '📅 Có lịch phân ca mới', `${store}: từ ${vn(draft.from)} đến ${vn(draft.to)}. Mở Công & Phép để xem ca của bạn.`, '/hrAttendance').catch(e => console.error('⛔ Phân ca tự động: không gửi được thông báo —', e.message));
      insertSystemLog({ username: user.username, fullName: user.name || '', ipAddress: req.ip, module: 'ATTENDANCE', actionType: 'ROSTER_AUTO', targetObject: store, description: `Dùng lịch phân ca tự động ${store}, ${vn(draft.from)} - ${vn(draft.to)}: ${touched.length} nhân viên có thay đổi`, status: 'SUCCESS' }).catch(e => console.error('Lỗi ghi nhật ký hệ thống (phân ca tự động):', e.message));
    }
    res.json({ changed, skipped: done ? skipped : [], left: diff.length - part.length, done });
  }));
};
