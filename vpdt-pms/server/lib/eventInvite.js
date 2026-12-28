// lib/eventInvite.js — v33.31: người tham gia và email lịch của Đặt Phòng Họp, Đăng Ký Xe.
// Hàm thuần: so hồ sơ hiện tại với lần báo gần nhất (item.invite.last) để biết phải báo ai, báo gì. Nhờ vậy mọi đường
// đổi lịch (sửa, duyệt, huỷ, đổi tài xế, ghép xe, đổi lộ trình) đều được báo mà không phải gắn vào từng route.
// jobs/eventInviteMail.js chạy mỗi phút, ghi việc cần gửi vào item.invite.out rồi mới gửi: máy chủ tắt giữa chừng vẫn gửi tiếp.
'use strict';

const KINDS = {
  meetings: { tab: 'meeting', module: 'MEETING', leadMinutes: 15, what: 'Lịch họp', verb: 'họp' },
  carRegs: { tab: 'car', module: 'CAR', leadMinutes: 30, what: 'Lịch xe', verb: 'xe khởi hành' }
};
const MAX_PEOPLE = 200, MAX_TRIES = 20;

// Giờ trên form là giờ Việt Nam, không kèm múi giờ: ghi rõ +07:00 để không phụ thuộc múi giờ máy chủ.
function vnTime(s) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(s || ''));
  return m ? new Date(`${m[1]}T${m[2]}:00+07:00`).getTime() : NaN;
}
const showTime = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(String(s || '')); return m ? `${m[4]} ngày ${m[3]}/${m[2]}/${m[1]}` : String(s || ''); };

// keep: người đã có tên từ trước thì giữ lại dù tài khoản vừa bị khoá. Người đặt lịch luôn được báo nên không cần ghi lại.
function cleanParticipants(list, users, creator, keep = []) {
  const ok = new Set((users || []).filter(u => u?.username && u.active !== false).map(u => u.username));
  keep.forEach(u => ok.add(u));
  return [...new Set((Array.isArray(list) ? list : []).filter(u => typeof u === 'string' && ok.has(u) && u !== creator))].slice(0, MAX_PEOPLE);
}
const isParticipant = (user, item) => !!user?.username && Array.isArray(item?.participants) && item.participants.includes(user.username);

function stateOf(kind, item) {
  if (kind === 'meetings') return item.status === 'APPROVED' ? 'OK' : item.status === 'PENDING' ? 'WAIT' : item.status === 'CANCELLED' ? 'GONE' : 'HOLD';
  if (['CANCELLED', 'REJECTED'].includes(item.status)) return 'GONE';
  return ['APPROVED', 'IN_PROGRESS'].includes(item.status) && !item.tripEndedAt ? 'OK' : 'HOLD'; // xe chưa duyệt xong thì chưa báo ai
}
function factsOf(kind, item) {
  return {
    start: item.startTime || '', end: item.endTime || '', place: (kind === 'meetings' ? item.room : item.destination) || '',
    extra: kind === 'meetings' ? '' : [item.assignedVehicleType, item.assignedPlate, item.assignedDriverUsername, item.assignedTaxiCompany].map(x => x || '').join('|')
  };
}
const FACTS = ['start', 'end', 'place', 'extra'];

// Trả về { mails: [{ type, to }], invite } hoặc null nếu không có gì để báo.
function plan(kind, item, now) {
  const start = vnTime(item?.startTime);
  if (!item || !Number.isFinite(start) || start <= now) return null; // đã bắt đầu thì không báo nữa
  const invite = item.invite || {}, last = invite.last?.state === 'GONE' ? null : invite.last || null;
  const state = stateOf(kind, item), facts = factsOf(kind, item), people = [...new Set([item.creator, ...(item.participants || [])].filter(Boolean))];
  const others = (l) => l.filter(u => u !== item.creator), mails = [], add = (type, to) => { if (to.length) mails.push({ type, to }); };
  let next = invite.last || null;
  if (state === 'GONE') {
    // Huỷ phòng họp, từ chối xe: người đặt đã nhận email từ luồng duyệt sẵn có. Huỷ chuyến xe thì chưa ai báo, trừ khi chính họ huỷ.
    const tellCreator = kind === 'carRegs' && item.status === 'CANCELLED' && item.cancelledBy !== item.creator;
    if (last) { add('CANCELLED', tellCreator ? last.people : others(last.people)); next = { ...last, state }; }
  } else if (state === 'HOLD') {
    if (last && !last.held) next = { ...last, held: true }; // phiếu xe đang duyệt lại: lúc duyệt xong người đặt có email duyệt rồi
  } else {
    if (!last) {
      // Hồ sơ đặt trước bản 33.31 (không có mục người tham gia) thì chỉ được nhắc trước giờ, không báo lại từ đầu.
      if (Array.isArray(item.participants)) { add('INVITED', state === 'OK' ? others(people) : people); next = { state, ...facts, people }; }
    } else {
      const changed = FACTS.some(k => last[k] !== facts[k]), stay = people.filter(u => last.people.includes(u));
      add('INVITED', people.filter(u => !last.people.includes(u)));
      add('REMOVED', others(last.people.filter(u => !people.includes(u))));
      if (changed) add('CHANGED', last.held ? others(stay) : stay); else if (state === 'OK' && last.state !== 'OK') add('CONFIRMED', others(stay));
      // Sửa nội dung nhỏ khiến lịch chờ duyệt lại nhưng giờ và phòng như cũ: giữ dấu đã xác nhận để không báo hai lần.
      const keep = !changed && last.state === 'OK';
      if (changed || last.held || people.join() !== last.people.join() || (!keep && last.state !== state)) next = { state: keep ? 'OK' : state, ...facts, people };
    }
  }
  let reminded = invite.reminded;
  // Vừa báo xong trong lượt này (đặt hoặc duyệt sát giờ) thì không nhắc thêm một email nữa.
  if (state === 'OK' && now >= start - KINDS[kind].leadMinutes * 60000 && reminded !== item.startTime) { const told = new Set(mails.flatMap(m => m.to)); add('REMIND', people.filter(u => !told.has(u))); reminded = item.startTime; }
  if (!mails.length && next === (invite.last || null)) return null;
  return { mails, invite: { ...invite, last: next, ...(reminded ? { reminded } : {}), out: [...(invite.out || []), ...mails.map(m => ({ ...m, tries: 0, start: item.startTime }))] } };
}

// Việc gửi lại (lần trước lỗi) còn đúng với lịch lúc này không, và còn những ai cần nhận.
function stillFor(kind, item, job) {
  const state = stateOf(kind, item), people = new Set([item.creator, ...(item.participants || [])]);
  if (job.type === 'CANCELLED') return state === 'GONE' ? job.to : [];
  if (job.type === 'REMOVED') return state === 'GONE' ? [] : job.to.filter(u => !people.has(u));
  if (state === 'GONE' || state === 'HOLD' || (state === 'WAIT' && ['CONFIRMED', 'REMIND'].includes(job.type)) || (job.type === 'REMIND' && job.start !== item.startTime)) return [];
  return job.to.filter(u => people.has(u));
}
// Đổi hoặc xoá tên đăng nhập (newName null): sửa cả danh sách người tham gia lẫn dấu đã báo, để không gửi nhầm người hay báo "thay đổi".
function renameUser(item, oldName, newName) {
  if (!item.participants?.includes(oldName) && !item.invite) return item;
  const swap = (l) => [...new Set((l || []).map(u => (u === oldName ? newName : u)).filter(Boolean))], next = { ...item };
  if (item.participants) next.participants = swap(item.participants);
  if (item.invite) {
    const last = item.invite.last;
    next.invite = { ...item.invite, out: (item.invite.out || []).map(j => ({ ...j, to: swap(j.to) })) };
    if (last) next.invite.last = { ...last, people: swap(last.people), extra: String(last.extra || '').split('|').map(x => (x === oldName ? newName || '' : x)).join('|') };
  }
  return JSON.stringify(next) === JSON.stringify(item) ? item : next;
}
const renameRoom = (item, oldName, newName) => (item.room !== oldName ? item : { ...item, room: newName, ...(item.invite?.last?.place === oldName ? { invite: { ...item.invite, last: { ...item.invite.last, place: newName } } } : {}) });

function message(kind, type, item, users, now = Date.now()) {
  const cfg = KINDS[kind], nameOf = (u) => (users || []).find(x => x.username === u)?.name || u, waiting = stateOf(kind, item) === 'WAIT';
  const title = kind === 'meetings' ? item.title : `Đi ${item.destination || ''}`;
  const head = {
    INVITED: ['info', `📅 ${cfg.what}${waiting ? ' (chờ duyệt)' : ''}`, waiting ? 'Phòng đã được đặt và đang chờ duyệt.' : 'Lịch đã được duyệt.'],
    CONFIRMED: ['success', `✅ ${cfg.what} đã được duyệt`, 'Lịch đã được duyệt, mời anh/chị tham gia đúng giờ.'],
    CHANGED: ['warning', `✏️ ${cfg.what} thay đổi${waiting ? ' (chờ duyệt lại)' : ''}`, 'Lịch vừa thay đổi, vui lòng xem thông tin mới bên dưới.'],
    CANCELLED: ['danger', `❌ ${cfg.what} đã huỷ`, 'Lịch này không còn hiệu lực.'],
    REMOVED: ['warning', `${cfg.what}: không cần tham gia`, 'Anh/chị không còn trong danh sách người tham gia lịch này.'],
    REMIND: ['info', `⏰ Sắp đến giờ ${cfg.verb}`, `Còn khoảng ${Math.max(1, Math.round((vnTime(item.startTime) - now) / 60000))} phút nữa.`]
  }[type];
  const lines = kind === 'meetings'
    ? [`Chủ đề: ${item.title || ''}`, `Phòng: ${item.room || ''}`, `Thời gian: ${showTime(item.startTime)} đến ${showTime(item.endTime)}`]
    : [`Lộ trình: ${item.destination || ''}`, `Khởi hành: ${showTime(item.startTime)}`, `Dự kiến về: ${showTime(item.endTime)}`,
      [item.assignedVehicleType, item.assignedPlate].some(Boolean) ? `Xe: ${[item.assignedVehicleType, item.assignedPlate].filter(Boolean).join(', biển số ')}` : '',
      item.assignedDriverUsername ? `Lái xe: ${nameOf(item.assignedDriverUsername)}` : '', item.assignedTaxiCompany ? `Hãng taxi: ${item.assignedTaxiCompany}` : ''];
  lines.push(`Người đặt: ${item.creatorName || nameOf(item.creator)}${item.dept ? ` (${item.dept})` : ''}`);
  if (type !== 'REMOVED' && item.participants?.length) { const n = item.participants.map(nameOf); lines.push(`Người tham gia: ${n.slice(0, 20).join(', ')}${n.length > 20 ? ` và ${n.length - 20} người khác` : ''}`); }
  if (kind === 'meetings' && ['INVITED', 'CHANGED'].includes(type) && item.agenda) lines.push(`Nội dung: ${String(item.agenda).slice(0, 1500)}`);
  return {
    status: head[0], badge: head[1], subject: `[VPDT] ${head[1].replace(/^[^\p{L}]+/u, '')}: ${title} (${item.code})`.replace(/\s+/g, ' ').slice(0, 250),
    text: [head[2], '', ...lines.filter(Boolean), `Mã phiếu: ${item.code}`].join('\n'),
    bell: { title: `${head[1]}: ${title}`.slice(0, 200), text: `${showTime(item.startTime)}, ${kind === 'meetings' ? item.room : item.destination}`.slice(0, 480) }
  };
}

module.exports = { KINDS, MAX_TRIES, vnTime, cleanParticipants, isParticipant, plan, stillFor, renameUser, renameRoom, message };
