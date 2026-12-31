// core-hrpin.js — v33.78: mã PIN cá nhân 4 số để mở Phiếu lương, Hồ sơ của tôi, Hợp đồng của tôi. Khác mã PIN phê duyệt.
// Máy chủ mới là nơi chặn (lib/hrPin.js trả 423 khi chưa nhập mã); file này lo ô nhập, tự khoá và xoá dữ liệu khỏi màn hình khi khoá.
const hrPin = { roots: new Map(), idle: 10, lastUse: 0, renewed: 0, open: false, busy: false, epoch: 0, opens: 0 }; // epoch tăng mỗi lần khoá hoặc đăng xuất: phản hồi của lượt trước về trễ thì bỏ. roots: id khung → { label, reload, wipe }

async function hrPinCall(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(`/api/hr-pin/${path}`, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) { handleSessionExpired(); throw new Error('Phiên đăng nhập đã hết hạn'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Lỗi máy chủ (HTTP ${res.status})`), { status: res.status });
  return data;
}
// Dùng chung cho các module gọi API: máy chủ báo đã khoá thì khoá màn hình ngay. Trả lỗi có code để nơi gọi khỏi báo thêm lần nữa.
const hrPinStamp = () => `${hrPin.epoch}.${hrPin.opens}`; // ghi lúc gửi: 423 của lượt gửi trước khi nhập mã thì không khoá lại màn vừa mở
function hrPinLockedError(res, data, stamp) {
  if (res.status !== 423 || data?.code !== 'HR_PIN_REQUIRED') return null;
  if (stamp === hrPinStamp()) lockHrPinScreens('Đã khoá. Vui lòng nhập lại mã PIN.');
  return Object.assign(new Error(data.error), { code: 'HR_PIN' });
}

// Gọi trước khi tải dữ liệu của một khung. true: được xem. false: khung đang hiện ô nhập mã, mở được thì tự gọi reload().
async function ensureHrPin(rootId, label, reload, wipe) {
  const who = currentUser?.username, epoch = hrPin.epoch; hrPin.roots.set(rootId, { label, reload, wipe });
  let st;
  try { st = await hrPinCall('status'); } catch (err) { if (currentUser?.username === who && epoch === hrPin.epoch) drawHrPinCard(rootId, 'error', err.message); return false; }
  if (!who || currentUser?.username !== who || epoch !== hrPin.epoch) return false; // vừa khoá hoặc đăng xuất trong lúc hỏi: lượt này bỏ
  hrPin.idle = st.idleMinutes;
  if (!st.exempt && !st.open) { drawHrPinCard(rootId, st.hasPin ? 'open' : 'setup'); return false; }
  showHrPinContent(rootId, st.exempt); return true;
}
function showHrPinContent(rootId, exempt) {
  const root = document.getElementById(rootId); root.classList.remove('hr-pin-locked'); root.querySelector(':scope > .hr-pin-card')?.remove();
  const bar = root.querySelector(':scope > .hr-pin-bar');
  if (exempt) { bar?.remove(); return; }
  if (!hrPin.open) { hrPin.open = true; hrPin.lastUse = hrPin.renewed = Date.now(); shareHrPin('use', hrPin.lastUse); }
  const html = `<span>Đã mở bằng mã PIN. Tự khoá sau ${hrPin.idle} phút không thao tác.</span><button type="button" data-op="lockHrPinNow" class="border border-gray-400 bg-white px-3 py-1.5 rounded font-bold hover:bg-gray-100">Khoá lại ngay</button>`;
  if (bar) bar.innerHTML = html; else root.insertAdjacentHTML('afterbegin', `<div class="hr-pin-bar flex flex-wrap justify-between items-center gap-2 border border-gray-300 bg-gray-50 rounded p-3 text-sm text-gray-800">${html}</div>`);
}

// Ô mật khẩu dùng autocomplete="new-password" để trình duyệt không tự điền mật khẩu đã lưu: có tự điền thì hỏi mật khẩu mất tác dụng.
const hrPinField = (id, label) => `<div><label for="${id}" class="block text-center font-semibold mb-2">${label}</label><div class="hr-pin-field"><div class="hr-pin-boxes" aria-hidden="true"><i class="is-next"></i><i></i><i></i><i></i></div><input id="${id}" type="password" inputmode="numeric" maxlength="4" autocomplete="off" data-op-input="drawHrPinBoxes" data-arg-el="0"></div></div>`;
function drawHrPinCard(rootId, mode, msg = '') {
  const root = document.getElementById(rootId), old = root.querySelector(':scope > .hr-pin-card'), id = (n) => `${rootId}_${n}`;
  if (old?.dataset.mode === mode && !msg) return; // tải lại dữ liệu trong lúc đang gõ thì giữ nguyên ô nhập
  old?.remove(); root.querySelector(':scope > .hr-pin-bar')?.remove(); root.classList.add('hr-pin-locked');
  const head = (t, s) => `<div class="text-center space-y-1"><h3 class="text-lg font-bold text-gray-900">${t}</h3><p>${s}</p></div>`, link = (t, m) => `<p class="text-center"><button type="button" data-op="switchHrPinCard" data-arg0="${rootId}" data-arg1="${m}" class="text-blue-700 underline font-semibold">${t}</button></p>`;
  const button = (t) => `<button type="submit" class="w-full bg-blue-700 text-white py-2.5 rounded font-bold text-base hover:bg-blue-800">${t}</button>`, pass = `<div><label for="${id('pass')}" class="block font-semibold mb-1">Mật khẩu đăng nhập</label><input id="${id('pass')}" type="password" autocomplete="new-password" class="w-full border border-gray-400 p-2 rounded text-base"></div>`, note = '<p class="text-gray-600">Mã này khác mã PIN phê duyệt. Không dùng dãy dễ đoán như 0000 hoặc 1234, và không cho người khác biết.</p>';
  const body = {
    open: () => head('Nhập mã PIN cá nhân', `Để xem ${escapeHtml(hrPin.roots.get(rootId)?.label || 'thông tin của bạn')}.`) + hrPinField(id('pin'), 'Mã PIN 4 số') + '%ERR%' + button('Mở') + link('Quên mã PIN', 'forgot'),
    setup: () => head('Tạo mã PIN cá nhân', 'Mã gồm 4 số, dùng để mở Phiếu lương, Hồ sơ của tôi và Hợp đồng của tôi. Nhập mật khẩu đăng nhập để xác nhận đúng là bạn.') + pass + hrPinField(id('pin'), 'Nhập mã PIN mới') + hrPinField(id('pin2'), 'Nhập lại mã PIN') + '%ERR%' + button('Tạo mã PIN') + note,
    forgot: () => head('Đặt lại mã PIN', 'Nhập mật khẩu đăng nhập và mã PIN mới.') + pass + hrPinField(id('pin'), 'Mã PIN mới') + hrPinField(id('pin2'), 'Nhập lại mã PIN mới') + '%ERR%' + button('Đặt lại mã PIN') + link('Quay lại', 'open'),
    error: () => head('Chưa kiểm tra được mã PIN', 'Vui lòng thử lại.') + '%ERR%' + button('Thử lại')
  }[mode]().replace('%ERR%', () => `<p role="alert" class="hr-pin-err text-center font-semibold text-red-700">${escapeHtml(msg)}</p>`);
  root.insertAdjacentHTML('afterbegin', `<div class="hr-pin-card" data-mode="${mode}"><form data-op-submit="submitHrPinCard" data-op-prevent-default="1" class="w-full max-w-md mx-auto my-6 border border-gray-300 rounded-lg bg-white p-6 space-y-4 text-sm text-gray-800">${body}</form></div>`);
  if (root.offsetParent) root.querySelector('.hr-pin-card input')?.focus({ preventScroll: true });
}
function switchHrPinCard(rootId, mode) { drawHrPinCard(rootId, mode); }
function drawHrPinBoxes(el) {
  const v = el.value.replace(/\D/g, '').slice(0, 4); if (v !== el.value) el.value = v;
  el.previousElementSibling.classList.remove('is-bad');
  [...el.previousElementSibling.children].forEach((b, i) => { b.textContent = i < v.length ? '•' : ''; b.classList.toggle('is-next', i === Math.min(v.length, 3)); });
  if (v.length < 4) return;
  const card = el.closest('.hr-pin-card'), fields = [...(card?.querySelectorAll('.hr-pin-field input') || [])], next = fields[fields.indexOf(el) + 1];
  if (card?.dataset.mode === 'open') card.querySelector('form').requestSubmit(); else if (next && !next.value) next.focus();
}
async function submitHrPinCard(e) {
  const root = e.target.closest('.hr-pin-card').parentElement, rootId = root.id, card = root.querySelector(':scope > .hr-pin-card'), mode = card?.dataset.mode, reload = () => hrPin.roots.get(rootId)?.reload?.(); if (!card || hrPin.busy) return;
  if (mode === 'error') { card.remove(); return reload(); }
  const val = (n) => document.getElementById(`${rootId}_${n}`)?.value || '', err = card.querySelector('.hr-pin-err'), pin = val('pin');
  const fail = (msg, field) => { err.textContent = msg; if (field) { const el = document.getElementById(`${rootId}_${field}`); el.value = ''; if (el.closest('.hr-pin-field')) { drawHrPinBoxes(el); el.previousElementSibling.classList.add('is-bad'); } el.focus(); } };
  if (!/^\d{4}$/.test(pin)) return fail('Mã PIN phải gồm đúng 4 số.', 'pin');
  if (mode !== 'open' && pin !== val('pin2')) return fail('Hai lần nhập mã PIN không giống nhau.', 'pin2');
  if (mode !== 'open' && !val('pass')) return fail('Vui lòng nhập mật khẩu đăng nhập.', 'pass');
  hrPin.busy = true; err.textContent = ''; const who = currentUser?.username, epoch = hrPin.epoch, btn = card.querySelector('[type=submit]'); btn.disabled = true;
  try {
    const r = await hrPinCall(mode === 'forgot' ? 'reset' : mode, mode === 'forgot' ? { password: val('pass'), newPin: pin } : mode === 'setup' ? { password: val('pass'), pin } : { pin });
    if (currentUser?.username !== who || epoch !== hrPin.epoch) return;
    hrPin.idle = r.idleMinutes; hrPin.open = false; hrPin.opens++; card.remove(); showHrPinContent(rootId, false);
    if (mode !== 'open') alert(mode === 'setup' ? '✅ Đã tạo mã PIN cá nhân. Lần sau chỉ cần nhập mã này.' : '✅ Đã đặt lại mã PIN cá nhân.');
    await reload();
  } catch (ex) {
    if (currentUser?.username !== who) return;
    if (ex.status === 409) { card.remove(); return reload(); } // mã vừa được tạo hoặc xoá ở nơi khác: hỏi lại trạng thái
    fail(ex.message, mode === 'open' ? 'pin' : ex.status !== 400 ? null : /[Mm]ật khẩu/.test(ex.message) ? 'pass' : 'pin'); // tài khoản tạm khoá, lỗi máy chủ: chỉ báo, giữ phần đã gõ
  } finally { hrPin.busy = false; btn.disabled = false; }
}

// Khoá: xoá dữ liệu khỏi trang rồi hiện ô nhập. msg: lý do, hiện ngay trên ô nhập.
function lockHrPinScreens(msg = '') {
  hrPin.open = false; hrPin.epoch++;
  for (const [rootId, r] of hrPin.roots) { r.wipe?.(); drawHrPinCard(rootId, 'open', msg); }
}
async function lockHrPinNow() { lockHrPinScreens(); shareHrPin('lock', Date.now()); try { await hrPinCall('lock', { all: true }); } catch (err) { alert(`⛔ Chưa khoá được trên máy chủ: ${err.message}`); } }
// Đăng xuất: xoá hết, người sau trên cùng máy không thấy gì của người trước.
function resetHrPin() {
  for (const [rootId, r] of hrPin.roots) { r.wipe?.(); const root = document.getElementById(rootId); root.classList.add('hr-pin-locked'); root.querySelectorAll(':scope > .hr-pin-card, :scope > .hr-pin-bar').forEach(e => e.remove()); }
  hrPin.roots.clear(); hrPin.open = false; hrPin.epoch++; document.getElementById('pfHrPinSection').innerHTML = '';
}

const hrPinWatching = () => [...hrPin.roots.keys()].some(id => document.getElementById(id)?.offsetParent);
// Nhiều tab cùng trình duyệt dùng chung một lượt mở: tab này để yên nhưng tab kia đang dùng thì chưa khoá; bấm Khoá ở một tab thì tab kia khoá theo.
const hrPinShareKey = (what) => `hws_hrpin_${what}_${currentUser?.username}`;
function shareHrPin(what, value) { try { localStorage.setItem(hrPinShareKey(what), String(value)); } catch (err) { /* không lưu được thì mỗi tab tự tính */ } }
function sharedHrPinUse() { try { const t = Number(localStorage.getItem(hrPinShareKey('use'))); return t <= Date.now() ? t : 0; } catch (err) { return 0; } }
window.addEventListener('storage', (e) => { if (currentUser && hrPin.open && e.key === hrPinShareKey('lock') && e.newValue) lockHrPinScreens(); });
const hrPinExpired = () => Date.now() - Math.max(hrPin.lastUse, sharedHrPinUse()) >= hrPin.idle * 60000;
function lockHrPinIdle() { const m = `Đã tự khoá sau ${hrPin.idle} phút không thao tác.`; lockHrPinScreens(m); hrPinCall('lock', {}).catch(() => {}); }
function noteHrPinUse() { if (!hrPin.open) return; if (hrPinExpired()) lockHrPinIdle(); else if (hrPinWatching()) { const now = Date.now(); if (now - hrPin.lastUse > 2000) shareHrPin('use', now); hrPin.lastUse = now; } }
async function tickHrPin() {
  if (!hrPin.open || !currentUser) return;
  if (hrPinExpired()) return lockHrPinIdle();
  if (hrPin.lastUse <= hrPin.renewed || Date.now() - hrPin.renewed < Math.min(60000, hrPin.idle * 20000)) return; // còn thao tác thì gia hạn trên máy chủ
  hrPin.renewed = Date.now();
  try { await hrPinCall('touch', {}); } catch (err) { if (err.status === 423 && hrPin.open) lockHrPinScreens('Đã khoá. Vui lòng nhập lại mã PIN.'); }
}
['pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(t => document.addEventListener(t, noteHrPinUse, { passive: true, capture: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden) tickHrPin(); });
setInterval(tickHrPin, 10000);

// ----- Cá Nhân Hóa → Mã PIN Cá Nhân: tạo, đổi, quên mã. Người được miễn không thấy tab này. -----
async function prepareHrPinProfileTab() {
  const btn = document.getElementById('btnProfileSubHrPin'), who = currentUser.username; btn.classList.add('hidden');
  try { const st = await hrPinCall('status'); if (currentUser?.username !== who || st.exempt) return; btn.classList.remove('hidden'); renderMyHrPinForm(st.hasPin ? 'change' : 'setup'); } catch (err) { /* không hỏi được trạng thái thì chỉ ẩn tab */ }
}
function renderMyHrPinForm(mode) {
  const f = (id, label, auto = 'off', pin = true) => `<div><label for="${id}" class="block font-semibold text-gray-700 mb-1">${label}</label><input id="${id}" type="password" autocomplete="${auto}" ${pin ? 'inputmode="numeric" maxlength="4"' : ''} class="w-full border p-2 rounded"></div>`;
  const pass = f('pfHrPinPass', 'Mật khẩu đăng nhập', 'new-password', false), first = { change: f('pfHrPinOld', 'Mã PIN hiện tại'), forgot: pass, setup: pass }[mode], title = { change: 'Đổi mã PIN', forgot: 'Đặt lại mã PIN', setup: 'Tạo mã PIN' }[mode], link = { change: ['forgot', 'Quên mã PIN'], forgot: ['change', 'Quay lại đổi mã'] }[mode];
  document.getElementById('pfHrPinSection').innerHTML = `<form data-op-submit="submitMyHrPin" data-op-prevent-default="1" data-mode="${mode}" class="space-y-3 text-sm text-gray-800"><p>Mã 4 số để mở Phiếu lương, Hồ sơ của tôi và Hợp đồng của tôi. Khác mã PIN phê duyệt.</p>${first}${f('pfHrPinNew', 'Mã PIN mới (4 số)')}${f('pfHrPinNew2', 'Nhập lại mã PIN mới')}<p id="pfHrPinMsg" role="alert" class="text-red-700 font-semibold"></p><div class="flex flex-wrap justify-between items-center gap-2">${link ? `<button type="button" data-op="renderMyHrPinForm" data-arg0="${link[0]}" class="text-blue-700 underline font-semibold">${link[1]}</button>` : '<span></span>'}<button type="submit" class="bg-blue-700 text-white px-5 py-2 rounded font-bold hover:bg-blue-800">${title}</button></div></form>`;
}
async function submitMyHrPin(e) {
  const mode = e.target.dataset.mode, val = (id) => document.getElementById(id)?.value || '', msg = document.getElementById('pfHrPinMsg'), pin = val('pfHrPinNew'); if (hrPin.busy) return;
  if (mode === 'change' && !/^\d{4}$/.test(val('pfHrPinOld'))) { msg.textContent = 'Mã PIN hiện tại gồm 4 số.'; return; }
  if (mode !== 'change' && !val('pfHrPinPass')) { msg.textContent = 'Vui lòng nhập mật khẩu đăng nhập.'; return; }
  if (!/^\d{4}$/.test(pin)) { msg.textContent = 'Mã PIN mới phải gồm đúng 4 số.'; return; }
  if (pin !== val('pfHrPinNew2')) { msg.textContent = 'Hai lần nhập mã PIN mới không giống nhau.'; return; }
  hrPin.busy = true; msg.textContent = '';
  try {
    await hrPinCall({ change: 'change', forgot: 'reset', setup: 'setup' }[mode], { change: { currentPin: val('pfHrPinOld'), newPin: pin }, forgot: { password: val('pfHrPinPass'), newPin: pin }, setup: { password: val('pfHrPinPass'), pin } }[mode]);
    renderMyHrPinForm('change'); alert('✅ Đã lưu mã PIN cá nhân.');
    for (const [id, r] of [...hrPin.roots]) if (document.getElementById(id)?.offsetParent && document.getElementById(id).classList.contains('hr-pin-locked')) r.reload?.();
  } catch (err) { msg.textContent = err.message; } finally { hrPin.busy = false; }
}

// ----- Nhân Sự chỉnh số phút tự khoá (cửa sổ Trường Xem Của Tôi) -----
async function loadHrPinIdleConfig() { try { document.getElementById('hrPinIdleInput').value = (await hrPinCall('status')).idleMinutes; } catch (err) { /* ô để trống, lưu sẽ báo */ } }
async function saveHrPinIdleConfig() {
  const n = Number(document.getElementById('hrPinIdleInput').value);
  if (!Number.isInteger(n) || n < 1 || n > 120) return alert('⛔ Số phút tự khoá phải từ 1 đến 120.');
  try { await hrPinCall('config', { idleMinutes: n }, 'PUT'); alert(`✅ Đã lưu. Mã PIN cá nhân tự khoá sau ${n} phút không thao tác.`); } catch (err) { alert(`⛔ ${err.message}`); }
}
