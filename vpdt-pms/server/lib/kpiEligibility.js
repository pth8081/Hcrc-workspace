// lib/kpiEligibility.js — Điều kiện vào đánh giá KPI (v33.60): qua thử việc mới phải làm KPI. THUẦN LOGIC.
// Khai ở Đánh Giá KPI > Cấu Hình > Điều Kiện Vào KPI (kpiReviewConfig.eligibility). Mỗi kỳ chép lại lúc mở; kỳ mở trước bản này không có điều kiện, mọi người vẫn như cũ.
// Tháng bắt đầu = ngày vào làm + months, rồi lấy tháng trọn vẹn đầu tiên (NEXT) hoặc ngay tháng đó (SAME). Có hợp đồng chính thức sớm hơn thì tính từ ngày hợp đồng (early).
// Ngày vào làm lấy của lần vào làm gần nhất (lib/hrMovement.js): Ngày vào HCRC, hợp đồng đầu tiên, rồi Ngày bắt đầu của Onboarding.
'use strict';
const { HttpError } = require('./httpErrors');
const { movements, dayOf, closedByCancel } = require('./hrMovement');

const DEFAULT_RULE = { enabled: true, months: 2, start: 'NEXT', early: true, missing: 'INCLUDE' }, OFF = { ...DEFAULT_RULE, enabled: false }, MAX_MONTHS = 24;
const OFFICIAL = new Set(['FIXED_TERM', 'INDEFINITE']);
const vn = (d) => d.split('-').reverse().join('/'), vnMonth = (m) => `${m.slice(5)}/${m.slice(0, 4)}`, pad = (n) => String(n).padStart(2, '0');

const resolveRule = (saved) => ({ ...DEFAULT_RULE, ...(saved && typeof saved === 'object' ? saved : {}) });
function cleanRule(input) {
  if (input?.enabled === false && !(input.months !== '' && input.months !== null && Number.isInteger(Number(input.months)) && Number(input.months) >= 0 && Number(input.months) <= MAX_MONTHS)) input = { ...input, months: DEFAULT_RULE.months }; // đang tắt thì ô số tháng bị ẩn, không bắt nhập
  const months = Number(input?.months); if (input?.months === '' || input?.months === null || !Number.isInteger(months) || months < 0 || months > MAX_MONTHS) throw new HttpError(400, `Số tháng thử việc phải là số nguyên từ 0 đến ${MAX_MONTHS}`);
  return { enabled: input.enabled !== false, months, start: input.start === 'SAME' ? 'SAME' : 'NEXT', early: input.early !== false, missing: input.missing === 'EXCLUDE' ? 'EXCLUDE' : 'INCLUDE' };
}
const ruleText = (r) => (!r.enabled ? 'không đặt điều kiện, ai đang làm việc cũng đánh giá' : `đủ ${r.months} tháng từ ngày vào làm, bắt đầu từ ${r.start === 'SAME' ? 'ngay tháng đủ điều kiện' : 'tháng trọn vẹn đầu tiên'}${r.early ? '; ký hợp đồng chính thức sớm thì vào sớm' : ''}; thiếu ngày vào làm thì ${r.missing === 'EXCLUDE' ? 'chưa đánh giá' : 'vẫn đánh giá'}`);

// Ngày 31 cộng sang tháng ngắn thì lấy ngày cuối tháng đó.
function addMonths(day, n) { const [y, m, d] = day.split('-').map(Number), t = y * 12 + m - 1 + n, Y = Math.floor(t / 12), M = (t % 12) + 1; return `${String(Y).padStart(4, '0')}-${pad(M)}-${pad(Math.min(d, new Date(Date.UTC(Y, M, 0)).getUTCDate()))}`; }
const firstMonth = (day, start) => (start === 'SAME' || day.endsWith('-01') ? day : addMonths(`${day.slice(0, 7)}-01`, 1)).slice(0, 7);

// → Map mã NV → { joined, official } ; '' là không biết.
function indexOf(profiles, contracts, hrProcesses) {
  const byCode = new Map((profiles || []).filter(Boolean).map(p => [p.employeeCode, p])), official = new Map(); for (const c of contracts || []) if (c && !closedByCancel(c, byCode.get(c.employeeCode) || {}) && OFFICIAL.has(c.contractType) && c.status !== 'DRAFT' && dayOf(c.startDate) && !(c.terminationDate && dayOf(c.terminationDate) < dayOf(c.startDate))) official.set(c.employeeCode, [...(official.get(c.employeeCode) || []), dayOf(c.startDate)]);
  return new Map(movements(profiles, contracts, hrProcesses).map(({ profile, stays }) => {
    const last = stays.at(-1), before = stays.length > 1 ? stays.at(-2).leave || '' : ''; // nghỉ rồi vào lại: chỉ tính hợp đồng của lần vào lại
    const joined = last?.join >= '1950' ? last.join : '', first = (official.get(profile.employeeCode) || []).filter(d => d > before).sort()[0] || ''; // năm gõ nhầm (0026) coi như chưa có ngày
    return [profile.employeeCode, { joined, official: first && first < joined ? joined : first }];
  }));
}
// Đọc toàn bộ hợp đồng và Onboarding khá nặng nên giữ kết quả 60 giây; có nhân viên mới chưa nằm trong bản đang giữ, hoặc fresh, thì đọc lại.
const KEEP_MS = 60000; let kept = null, running = null; // running: lượt đang đọc, nhiều người vào cùng lúc thì dùng chung
async function loadIndex(profiles, read, fresh = false) {
  const known = (p) => !p?.employeeCode || p.status !== 'ACTIVE' || kept.map.has(p.employeeCode);
  if (!fresh && kept && kept.until > Date.now() && (profiles || []).every(known)) return kept.map;
  const go = async () => { const [contracts, hrProcesses] = await Promise.all(['laborContracts', 'hrProcesses'].map(read)), map = indexOf(profiles, contracts, hrProcesses); kept = { map, until: Date.now() + KEEP_MS }; return map; };
  if (fresh) return go(); if (!running) running = go().finally(() => { running = null; }); return running;
}
// → { ok, from: 'YYYY-MM' | '', why, warn }
function check(rule, info, month) {
  if (!rule.enabled) return { ok: true, from: '', why: '', warn: '' };
  const { joined = '', official = '' } = info || {};
  if (!joined) return rule.missing === 'EXCLUDE' ? { ok: false, from: '', why: 'Chưa có ngày vào làm trên hồ sơ, hợp đồng hay Onboarding', warn: '' } : { ok: true, from: '', why: '', warn: 'Chưa có ngày vào làm, tạm coi là đủ điều kiện' };
  const byTime = firstMonth(addMonths(joined, rule.months), rule.start), byContract = rule.early && official ? firstMonth(official, rule.start) : '', from = byContract && byContract < byTime ? byContract : byTime;
  return { ok: month >= from, from, why: month >= from ? '' : `Vào làm ${vn(joined)}, chưa qua thử việc. Đánh giá từ kỳ tháng ${vnMonth(from)}`, warn: '' };
}
// Đã gửi phiếu hoặc gửi kế hoạch thì đi tiếp tới cùng, dù điều kiện hay ngày vào làm sửa sau đó.
const started = (r) => !!r && (r.status !== 'DRAFT' || !!r.plan?.status || !!r.returned || (r.log || []).some(l => l.action === 'SUBMIT'));

// Vì sao một tài khoản hoặc hồ sơ không có trong danh sách KPI. → '' nếu có.
const PROFILE_WHY = { ON_LEAVE: 'Hồ sơ đang ở trạng thái tạm nghỉ (thai sản, nghỉ dài ngày)', INACTIVE: 'Hồ sơ ghi đã nghỉ việc nhưng tài khoản còn hoạt động', DRAFT: 'Hồ sơ nhân sự còn là bản nháp, chưa chuyển sang Đang làm việc' };
function whyMissing(user, profile) {
  if (!profile) return 'Tài khoản chưa gắn hồ sơ nhân sự'; if (!user) return 'Hồ sơ chưa gắn tài khoản đăng nhập';
  if (!profile.employeeCode) return 'Hồ sơ chưa có mã nhân viên'; if (profile.status !== 'ACTIVE') return PROFILE_WHY[profile.status] || 'Hồ sơ chưa ở trạng thái Đang làm việc';
  return user.active === false ? 'Tài khoản đang bị khoá' : '';
}

module.exports = { DEFAULT_RULE, OFF, resolveRule, cleanRule, ruleText, addMonths, firstMonth, indexOf, loadIndex, forget: () => { kept = null; }, check, started, whyMissing };
