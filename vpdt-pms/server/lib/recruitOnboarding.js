// lib/recruitOnboarding.js — v33.75: nối ứng viên (tự ứng tuyển hoặc được giới thiệu) với quy trình Onboarding, để báo cáo đếm được đã chuyển Onboarding, đã ký hợp đồng.
// Mối nối nằm trên hồ sơ Onboarding (hrProcesses.candidate), chỉ gồm mã và tin tuyển dụng, không chép thông tin cá nhân.
'use strict';
const store = require('./recruitStore'), R = require('./recruit'), rec = require('./recordStore');
const { HttpError } = require('./httpErrors');

const SOURCES = ['FORM', 'REFERRAL'], keyOf = (c) => `${c.source}:${c.id}`;
const codeText = (v) => String(v || '').trim().toLowerCase();
const isLive = (p) => p.processType === 'ONBOARDING' && p.status !== 'CANCELLED';
const signedDay = (c) => R.isDay(String(c.startDate || '').slice(0, 10)) ? String(c.startDate).slice(0, 10) : '';
// Hợp đồng còn là nháp hoặc chờ duyệt thì chưa tính là đã ký.
const isSigned = (c) => !['DRAFT', 'PENDING_APPROVAL'].includes(c.status);

// Hợp đồng của một quy trình: nối theo quy trình; hợp đồng Nhân Sự tạo tay thì theo mã nhân viên và có hiệu lực từ ngày vào làm trở đi.
// index: hợp đồng đã ký gom theo quy trình (P:id) và theo mã nhân viên (C:mã) để không dò cả danh sách cho từng người.
function indexContracts(contracts) {
  const index = new Map(), put = (k, c) => { if (!index.has(k)) index.set(k, []); index.get(k).push(c); };
  for (const c of contracts) if (isSigned(c)) { if (c.hrProcessId) put(`P:${c.hrProcessId}`, c); else if (codeText(c.employeeCode)) put(`C:${codeText(c.employeeCode)}`, c); }
  return index;
}
function contractsOf(process, index) {
  const mine = [...(index.get(`P:${process.id}`) || []), ...(index.get(`C:${codeText(process.employeeCode)}`) || []).filter(c => signedDay(c) >= String(process.startDate || '9999'))];
  const first = (ok) => mine.filter(ok).map(signedDay).sort()[0];
  const probation = first(c => c.contractType === 'PROBATION'), official = first(c => c.contractType !== 'PROBATION');
  return { probation: probation === undefined ? null : probation || '', official: official === undefined ? null : official || '' };
}
// Map "nguồn:id" -> quy trình mới nhất đang nối, kèm ngày hiệu lực hợp đồng. null = chưa ký; '' = đã ký nhưng không rõ ngày.
function linksOf(processes, contracts) {
  const out = new Map(), index = indexContracts(contracts);
  for (const p of [...processes].filter(x => isLive(x) && x.candidate && SOURCES.includes(x.candidate.source)).sort((a, b) => a.id - b.id)) out.set(keyOf(p.candidate), { processId: p.id, employeeCode: p.employeeCode || '', ...contractsOf(p, index) });
  return out;
}
// Onboarding chưa nối ai mà trùng số điện thoại với ứng viên: gợi ý để Nhân Sự xác nhận, không tự nối.
function suggestionsOf(candidates, processes, links) {
  const byPhone = new Map();
  for (const p of processes) if (isLive(p) && !p.candidate) for (const n of R.phonesOf(p.phone)) byPhone.set(n, [...(byPhone.get(n) || []), p]);
  const out = {};
  for (const c of candidates) { const k = keyOf(c); if (links.has(k)) continue; const hit = [...new Set(c.phones.flatMap(n => byPhone.get(n) || []))].sort((a, b) => b.id - a.id)[0]; if (hit) out[k] = { processId: hit.id, employeeCode: hit.employeeCode || '', name: hit.fullName || '', startDate: hit.startDate || '' }; }
  return out;
}

async function candidateOf(ref) {
  const source = ref?.source, id = Number(ref?.id);
  if (!SOURCES.includes(source) || !Number.isSafeInteger(id)) throw new HttpError(400, 'Ứng viên không hợp lệ');
  if (source === 'FORM') {
    const a = await store.getById('application', id); if (!a) throw new HttpError(404, 'Không tìm thấy hồ sơ ứng viên'); if (a.stop) throw new HttpError(409, 'Ứng viên đã yêu cầu dừng sử dụng hồ sơ này');
    const form = await store.getById('form', Number(a.formId)), job = form?.jobId ? (await rec.getAllForCollection('recruitmentJobs')).find(j => j.id === form.jobId) : null;
    return { phones: R.phonesOf(a.phone), candidate: { source, id, code: a.code, jobId: job?.id || null, jobTitle: job?.title || a.answers?.position || '' } };
  }
  const r = (await rec.getAllForCollection('recruitmentReferrals')).find(x => x.id === id); if (!r) throw new HttpError(404, 'Không tìm thấy hồ sơ giới thiệu'); if (r.stop) throw new HttpError(409, 'Ứng viên đã yêu cầu dừng sử dụng hồ sơ này');
  return { phones: R.phonesOf(r.candidatePhone), candidate: { source, id, code: r.referralCode || `GT-${r.id}`, jobId: r.jobId || null, jobTitle: r.jobTitle || '' } };
}
// Một ứng viên chỉ nối với một Onboarding đang có hiệu lực. work nhận phần candidate để ghi vào hồ sơ Onboarding.
async function withCandidate(ref, work) {
  const found = await candidateOf(ref);
  return rec.withAppLock(`recruit_onboarding:${keyOf(found.candidate)}`, async () => {
    const taken = (await rec.getAllForCollection('hrProcesses')).find(p => isLive(p) && p.candidate && keyOf(p.candidate) === keyOf(found.candidate));
    if (taken) throw new HttpError(409, `Ứng viên này đã được chuyển Onboarding, mã nhân viên ${taken.employeeCode || taken.id}`);
    return work(found.candidate, found.phones);
  });
}
const link = (ref, processId) => withCandidate(ref, (candidate, phones) => rec.withLockedRecordForCollection('hrProcesses', processId, (p) => {
  if (!isLive(p)) throw new HttpError(409, 'Quy trình Onboarding này không còn hiệu lực'); if (p.candidate) throw new HttpError(409, 'Quy trình Onboarding này đã ghép với ứng viên khác');
  if (!R.phonesOf(p.phone).some(n => phones.includes(n))) throw new HttpError(400, 'Số điện thoại của Onboarding và ứng viên không khớp nhau');
  p.candidate = candidate; return p;
}));
const unlink = (processId) => rec.withLockedRecordForCollection('hrProcesses', processId, (p) => { if (!p.candidate) throw new HttpError(409, 'Quy trình này chưa ghép với ứng viên nào'); delete p.candidate; return p; });

module.exports = { keyOf, linksOf, suggestionsOf, withCandidate, link, unlink };
