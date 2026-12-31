// public/js/ung-tuyen.js — Trang ứng tuyển công khai (v33.52). Chạy độc lập, không dùng mã của ứng dụng nội bộ.
// /ung-tuyen/<form>: ứng tuyển. /ung-tuyen/ho-so: hồ sơ đã gửi. /ung-tuyen/xem-thu: khung xem trước khi tuyển dụng thiết kế form.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s), app = $('#app'), dialog = $('#dialog'), API = '/api/public/recruit', slug = decodeURIComponent(location.pathname.split('/')[2] || '');
  const h = (s) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const day = (d) => String(d || '').slice(0, 10).split('-').reverse().join('/'), at = (x) => { const s = new Date(new Date(x).getTime() + 7 * 3600e3).toISOString(); return `${s.slice(11, 16)}, ${day(s)}`; };
  const isoOf = (v) => { const m = /^\s*(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})\s*$/.exec(v); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : v; }; // sai dạng thì gửi nguyên văn để máy chủ báo lỗi
  const st = { form: null, policy: null, mode: 'form', answers: {}, file: null, errors: {}, preview: slug === 'xem-thu', hero: '' };
  // Máy chủ hỏi mã kiểm tra (428): hiện ảnh số, nhập xong gửi lại đúng yêu cầu cũ.
  const solve = (c, note) => new Promise((ok, no) => {
    const box = $('#captcha'), back = document.activeElement; box.innerHTML = `<div class="ov"><form class="dl" role="dialog" aria-modal="true" aria-label="Mã kiểm tra"><h2>Mã kiểm tra</h2><p>${h(note)}. Nhập 4 số trong ảnh để tiếp tục.</p><div class="cap">${c.svg}</div><label class="lb" for="capText">4 số trong ảnh</label><input id="capText" type="text" inputmode="numeric" maxlength="4" autocomplete="off"><div class="bt"><button type="button" class="plain">Quay lại</button><button class="go">Tiếp tục</button></div></form></div>`; $('#capText').focus();
    const end = (f, v) => { box.innerHTML = ''; back?.focus?.(); f(v); }; $('form', box).addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); const a = $('#capText').value.trim(); if (a) end(ok, `?c=${encodeURIComponent(c.id)}&a=${encodeURIComponent(a)}`); }); $('.plain', box).addEventListener('click', () => end(no, new Error('Bạn chưa nhập mã kiểm tra.')));
  });
  async function call(path, body, extra = '') {
    let res; try { res = await fetch(API + path + extra, body === undefined ? {} : body instanceof FormData ? { method: 'POST', body } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error('Mất kết nối mạng. Thông tin bạn điền vẫn còn, vui lòng thử lại.'); }
    const d = await res.json().catch(() => ({})); if (res.status === 428 && d.captcha) return call(path, body, await solve(d.captcha, d.error)); if (!res.ok) throw Object.assign(new Error(d.error || 'Trang đang bận, vui lòng thử lại sau ít phút.'), { fields: d.fields, status: res.status }); return d;
  }

  // ===== Màu theo form: nút đậm dần tới khi chữ trắng đủ rõ =====
  const rgb = (c) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)), hex = (a) => `#${a.map(x => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`, mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
  const lum = (a) => { const [r, g, b] = a.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  function paint(color) {
    const a = rgb(/^#[0-9a-f]{6}$/i.test(color) ? color : '#f58020'), w = [255, 255, 255], k = [24, 18, 14]; let btn = a; while (1.05 / (lum(btn) + .05) < 5.2) btn = mix(btn, [0, 0, 0], .06);
    const set = { '--a': a, '--btn': btn, '--tint': mix(a, w, .9), '--line': mix(a, w, .7), '--bg': mix(a, w, .965), '--ink': mix(a, k, .88) }; for (const [n, v] of Object.entries(set)) document.documentElement.style.setProperty(n, hex(v));
    return { a: hex(a), light: hex(mix(a, w, .68)), dark: hex(btn) };
  }
  // Tranh kệ hàng khi chiến dịch chưa có ảnh.
  function scene(c) {
    const pal = [c.a, '#ffffff', c.a === '#71ac43' ? '#f58020' : '#71ac43', c.a]; let r = 7, s = ''; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
    for (let row = 0; row < 4; row++) { const y = 120 + row * 120; for (let x = 20; x < 760;) { const w = 26 + rnd() * 42, t = 44 + rnd() * 46, f = pal[Math.floor(rnd() * 4)], k = rnd(); s += k < .25 ? `<circle cx="${x + w / 2}" cy="${y - w / 2}" r="${w / 2}" fill="${f}"/>` : k < .5 ? `<path d="M${x} ${y}v-${t * .7}q0-10 ${w * .3}-14v-${t * .2}h${w * .4}v${t * .2}q${w * .3} 4 ${w * .3} 14v${t * .7}z" fill="${f}"/>` : `<rect x="${x}" y="${y - t}" width="${w}" height="${t}" rx="4" fill="${f}"/><rect x="${x + 5}" y="${y - t * .62}" width="${w - 10}" height="${t * .26}" fill="${c.dark}" opacity=".35"/>`; x += w + 8; } s += `<rect x="0" y="${y}" width="800" height="10" fill="${c.dark}"/>`; }
    return `<svg viewBox="0 0 800 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="800" height="520" fill="${c.light}"/>${s}</svg>`;
  }

  // ===== Ô nhập =====
  const COMPLETE = { name: 'name', phone: 'tel', email: 'email', birthday: 'bday', address: 'street-address' };
  function control(f, v, bad) {
    const id = `f-${f.id}`, q = `id="${id}" name="${f.id}" ${f.required ? 'aria-required="true"' : ''} ${bad ? 'aria-invalid="true"' : ''} aria-describedby="${id}-n" autocomplete="${COMPLETE[f.id] || 'off'}"`;
    if (f.type === 'choice') return `<div class="chips">${(f.options || []).map(o => `<label><input type="radio" name="${f.id}" value="${h(o)}" ${o === v ? 'checked' : ''}><span>${h(o)}</span></label>`).join('')}</div>`;
    if (f.type === 'list') return `<select ${q}><option value="">Chọn trong danh sách</option>${(f.options || []).map(o => `<option ${o === v ? 'selected' : ''}>${h(o)}</option>`).join('')}</select>`;
    if (f.type === 'textarea') return `<textarea ${q} rows="3" maxlength="2000">${h(v)}</textarea>`;
    if (f.type === 'date') return `<input type="text" inputmode="numeric" data-day ${q} placeholder="ngày/tháng/năm" maxlength="10" value="${h(/^\d{4}-/.test(v || '') ? day(v) : v)}">`;
    return `<input type="${{ phone: 'tel', email: 'email' }[f.type] || 'text'}" ${q} maxlength="200" value="${h(v)}">`;
  }
  function field(f, v, bad) {
    const label = `${h(f.label)}${f.required ? ' <span class="req">*</span>' : ''}`, tail = `<span id="f-${f.id}-n">${bad ? `<span class="err">${h(bad)}</span>` : ''}${f.hint ? `<small>${h(f.hint)}</small>` : ''}</span>`, cls = `f ${f.wide ? 'w' : ''} ${bad ? 'no' : ''}`;
    return f.type === 'choice' ? `<fieldset class="${cls}" data-f="${f.id}"><legend class="lb">${label}</legend>${control(f, v, bad)}${tail}</fieldset>` : `<div class="${cls}" data-f="${f.id}"><label class="lb" for="f-${f.id}">${label}</label>${control(f, v, bad)}${tail}</div>`;
  }
  const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const cvField = (name, n, bad, req = true) => `<div class="f w ${bad ? 'no' : ''}" data-f="cv"><span class="lb">CV của bạn${req ? ' <span class="req">*</span>' : ''}</span><div class="up"><b>${name ? h(name) : 'Chưa chọn file'}</b>${n ? `<span>${size(n)}</span>` : ''}<u>${name ? 'Đổi file' : 'Chọn file'}</u><input type="file" id="cv" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" aria-label="Chọn file CV"></div>${bad ? `<span class="err">${h(bad)}</span>` : ''}<small>Nhận PDF, Word hoặc ảnh chụp, tối đa 10 MB.</small></div>`;
  function read(root, fields) { const out = {}; for (const f of fields) { const el = f.type === 'choice' ? $(`[name="${f.id}"]:checked`, root) : $(`[name="${f.id}"]`, root); out[f.id] = f.type === 'date' ? isoOf(el?.value || '') : (el?.value || ''); } return out; }
  function markErrors(e) { const first = $('.f.no', app); if (first) { first.scrollIntoView({ block: 'center' }); $('input,select,textarea', first)?.focus({ preventScroll: true }); } else if (e) $('.alert', app)?.scrollIntoView({ block: 'center' }); }
  const footer = () => `<footer>BRGMart chỉ dùng thông tin này cho việc tuyển dụng.${slug === 'ho-so' ? '' : '<br>'}${slug === 'ho-so' ? '' : st.preview ? '<b>Xem, sửa hoặc xoá hồ sơ đã gửi</b>' : '<a href="/ung-tuyen/ho-so">Xem, sửa hoặc xoá hồ sơ đã gửi</a>'}</footer>`;

  // ===== Trang ứng tuyển =====
  const shown = () => st.form.fields.filter(f => st.mode !== 'cv' || f.cv);
  function drawForm(message = '') {
    const f = st.form, c = paint(f.color), both = f.modes.form && f.modes.cv, facts = [['Hạn nộp', f.deadline && day(f.deadline)], ['Nhận việc', f.startText]].filter(x => x[1]), hero = st.hero || (f.hero ? `${API}/form/${encodeURIComponent(slug)}/hero?v=${f.heroKey}` : '');
    app.innerHTML = `<main><section class="hero"><div class="pic">${hero ? `<img src="${h(hero)}" alt="">` : scene(c)}</div><div class="say"><h1>${h(f.title || 'Tiêu đề form')}</h1>${f.intro ? `<p>${h(f.intro)}</p>` : ''}${facts.length ? `<dl class="facts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${h(b)}</dd></div>`).join('')}</dl>` : ''}</div></section>
    <form id="apply" novalidate><h2>Thông tin ứng tuyển</h2><p class="lead">${st.mode === 'cv' ? 'Có CV thì chỉ cần điền các mục dưới đây.' : 'Mục có dấu <span class="req">*</span> là bắt buộc. Điền khoảng 2 phút.'}</p>
    ${both ? `<div class="mode" role="group" aria-label="Cách ứng tuyển"><button type="button" data-mode="form" aria-pressed="${st.mode === 'form'}">Điền thông tin</button><button type="button" data-mode="cv" aria-pressed="${st.mode === 'cv'}">Gửi CV</button></div>` : ''}
    <div class="g">${shown().map(x => field(x, st.answers[x.id], st.errors[x.id])).join('')}${st.mode === 'cv' ? cvField(st.file?.name, st.file?.size, st.errors.cv) : ''}</div>
    <div class="trap" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
    ${message ? `<p class="alert" role="alert">${h(message)}</p>` : ''}<button class="go big" ${st.preview ? 'type="button"' : ''}>Gửi hồ sơ</button></form></main>${footer()}`;
  }
  const keepAnswers = () => { const el = $('#apply'); if (el) Object.assign(st.answers, read(el, shown())); };
  // Kiểm trước những mục bỏ trống để ứng viên không phải đọc văn bản rồi mới biết thiếu; máy chủ kiểm lại đủ.
  function precheck() {
    st.errors = {}; for (const f of shown()) { const v = String(st.answers[f.id] || '').trim(); if (!v && f.required) st.errors[f.id] = ['choice', 'list'].includes(f.type) ? 'Vui lòng chọn' : 'Vui lòng điền'; else if (v && f.type === 'phone' && !/^(0|\+?84)\d{9}$/.test(v.replace(/[\s.()-]/g, ''))) st.errors[f.id] = 'Số điện thoại gồm 10 số, bắt đầu bằng 0'; else if (v && f.type === 'date' && !/^\d{4}-\d\d-\d\d$/.test(v)) st.errors[f.id] = 'Ngày không đúng, nhập dạng ngày/tháng/năm'; }
    if (st.mode === 'cv' && !st.file) st.errors.cv = 'Vui lòng chọn file CV'; return !Object.keys(st.errors).length;
  }
  let lastFocus = null;
  function openDialog(html, label) { lastFocus = document.activeElement; dialog.innerHTML = `<div class="ov"><div class="dl" role="dialog" aria-modal="true" aria-label="${label}">${html}</div></div>`; document.body.style.overflow = 'hidden'; $('h2', dialog).tabIndex = -1; $('h2', dialog).focus(); }
  function closeDialog() { dialog.innerHTML = ''; document.body.style.overflow = ''; lastFocus?.focus?.(); }
  function askConsent() {
    const p = st.policy;
    openDialog(`<h2>${p.no ? 'Bảo vệ dữ liệu cá nhân' : 'Xác nhận trước khi gửi'}</h2>${p.no ? `<div class="law" tabindex="0">${h(p.body)}</div><p class="ver">Văn bản số ${p.no}, áp dụng từ ${day(new Date(new Date(p.from).getTime() + 7 * 3600e3).toISOString())}</p>` : ''}
    <label class="ck"><input type="checkbox" id="agree"><span>${h(p.agree)}</span></label><label class="ck"><input type="checkbox" id="keep"><span>${h(p.keep)}</span></label><p class="alert" id="sendErr" role="alert" hidden></p>
    <div class="bt"><button type="button" class="plain" data-do="back">Quay lại</button><button type="button" class="go" id="send" data-do="send" disabled>Đồng ý và gửi</button></div>`, 'Bảo vệ dữ liệu cá nhân');
  }
  async function send() {
    const btn = $('#send'); if (btn.disabled || !$('#agree').checked) return; btn.disabled = true; btn.textContent = 'Đang gửi…'; $('[data-do=back]', dialog).disabled = true;
    // Mất mạng rồi gửi lại y nguyên thì máy chủ trả mã đã cấp; đổi bất cứ gì thì là lần gửi mới.
    const now = JSON.stringify([st.mode, st.answers, $('#keep').checked, st.mode === 'cv' && [st.file.name, st.file.size, st.file.lastModified]]); if (st.trySig !== now) { st.trySig = now; st.tryId = [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join(''); }
    const body = new FormData(); body.append('data', JSON.stringify({ tryId: st.tryId, mode: st.mode, answers: st.answers, agree: true, keep: $('#keep').checked, policyNo: st.policy.no, website: $('[name=website]')?.value || '' })); if (st.mode === 'cv') body.append('cv', st.file);
    try { const r = await call(`/form/${encodeURIComponent(slug)}/apply`, body); closeDialog(); drawDone(r); } catch (err) {
      if (err.fields) { st.errors = err.fields; closeDialog(); drawForm(err.message); markErrors(true); return; }
      const box = $('#sendErr'); box.hidden = false; box.textContent = err.message; btn.disabled = false; btn.textContent = 'Đồng ý và gửi'; $('[data-do=back]', dialog).disabled = false;
    }
  }
  const tick = '<svg class="tick" viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="29" fill="var(--tint)"/><path d="M17 31l9 9 18-20" fill="none" stroke="var(--btn)" stroke-width="5"/></svg>';
  function drawDone(r) {
    st.done = r.code; st.trySig = ''; st.answers = {}; st.file = null;
    app.innerHTML = `<div class="sheet">${tick}<h1 tabindex="-1">Đã nhận hồ sơ của bạn</h1><p>Bộ phận Tuyển dụng sẽ gọi theo số điện thoại bạn đã khai nếu hồ sơ phù hợp.</p><p class="code">Mã hồ sơ của bạn<b>${h(r.code)}</b></p><div class="bt"><button type="button" class="plain" data-do="copy">Chép mã</button><button type="button" class="go" data-do="image">Lưu ảnh mã</button></div><p>Giữ mã này. Bạn cần mã và số điện thoại để xem, sửa hoặc xoá hồ sơ.${r.email ? ` Mã cũng được gửi tới ${h(r.email)}.` : ''}</p><p><a href="/ung-tuyen/ho-so">Xem, sửa hoặc xoá hồ sơ đã gửi</a></p></div>`;
    scrollTo(0, 0); $('h1', app).focus();
  }
  async function copyCode(btn) { try { await navigator.clipboard.writeText(st.done); btn.textContent = 'Đã chép mã'; } catch { const r = document.createRange(); r.selectNodeContents($('.code b', app)); const s = getSelection(); s.removeAllRanges(); s.addRange(r); btn.textContent = 'Đã chọn mã, bấm giữ để chép'; } }
  function saveImage() {
    const c = document.createElement('canvas'), x = c.getContext('2d'), css = getComputedStyle(document.documentElement); c.width = 1000; c.height = 520; x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 520); x.fillStyle = css.getPropertyValue('--a'); x.fillRect(0, 0, 1000, 14);
    try { x.drawImage($('.top img'), 60, 56, 221, 60); } catch { /* thiếu logo vẫn lưu được mã */ } x.fillStyle = '#2b1d12'; x.font = '600 32px sans-serif'; x.fillText('Mã hồ sơ ứng tuyển của bạn', 60, 200); x.font = '800 66px sans-serif'; x.fillText(st.done, 60, 290); x.font = '400 28px sans-serif'; x.fillText('Dùng mã này và số điện thoại để xem, sửa hoặc xoá hồ sơ tại:', 60, 370); x.fillText(`${location.host}/ung-tuyen/ho-so`, 60, 415); x.fillText('Không chia sẻ mã cho người khác.', 60, 470);
    const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = `BRGMart-${st.done}.png`; a.click();
  }

  // ===== Hồ sơ đã gửi =====
  const me = { login: { code: '', phone: '' }, data: null, pick: '', view: 'find' };
  const sheet = (html, focus = true) => { app.innerHTML = `<div class="sheet">${html}</div>${me.view === 'find' ? footer() : ''}`; if (focus) { scrollTo(0, 0); const t = $('h1', app); t.tabIndex = -1; t.focus(); } };
  const alertBox = (m) => (m ? `<p class="alert" role="alert">${h(m)}</p>` : '');
  function drawFind(err = '') { me.view = 'find'; sheet(`<h1>Hồ sơ đã gửi</h1><p>Nhập mã hồ sơ và số điện thoại bạn đã dùng khi ứng tuyển.</p><form id="find" novalidate><div class="g">${field({ id: 'code', label: 'Mã hồ sơ', type: 'text', hint: 'Ví dụ: UV-2701-0042-K7QM' }, me.login.code)}${field({ id: 'phone', label: 'Số điện thoại', type: 'phone' }, me.login.phone)}</div>${alertBox(err)}<button class="go big">Xem hồ sơ của tôi</button></form><p><button type="button" class="link" data-do="lost">Tôi không còn mã hồ sơ</button></p>`, !err); }
  function drawLost(err = '', v = {}) { me.view = 'lost'; sheet(`<h1>Tôi không còn mã</h1><p>Để lại thông tin. Tuyển dụng sẽ gọi vào đúng số đã dùng khi ứng tuyển để xác minh.</p><form id="lost" novalidate><div class="g">${field({ id: 'name', label: 'Họ và tên', type: 'text', required: true }, v.name)}${field({ id: 'phone', label: 'Số điện thoại đã ứng tuyển', type: 'phone', required: true }, v.phone)}${field({ id: 'want', label: 'Bạn cần', type: 'choice', required: true, wide: true, options: ['Xoá hồ sơ', 'Rút lại đồng ý'] }, v.want || 'Xoá hồ sơ')}</div>${alertBox(err)}<button class="go big">Gửi yêu cầu</button></form><p><button type="button" class="link" data-do="find">Quay lại</button></p>`, !err); }
  const mail = (e) => (e ? ` Khi xong, BRGMart gửi email tới ${h(e)}.` : '');
  function drawMe(err = '', note = '') {
    const d = me.data, wait = d.requests.find(r => r.kind === 'ERASE' && r.status === 'WAIT'), no = d.requests.find(r => r.status === 'REJECTED'); me.view = 'me'; if (d.color) paint(d.color);
    if (d.stop === 'ERASED') { const r = d.requests.find(x => x.kind === 'ERASE' && x.status === 'DONE'); return sheet(`${tick}<h1>Hồ sơ đã được xoá</h1><p class="code">${r ? `Yêu cầu ${h(r.code)}<br>` : ''}Xoá lúc ${at(d.erasedAt)}</p><p>BRGMart đã xoá thông tin ứng tuyển và file CV của bạn. Chúng tôi chỉ giữ mã hồ sơ, thời điểm xác nhận và số điện thoại che bớt (${h(d.phone)}) để chứng minh đã thực hiện yêu cầu.</p>`); }
    if (wait) return sheet(`${tick}<h1>Đã nhận yêu cầu xoá</h1><p>BRGMart đã ngừng sử dụng hồ sơ này và sẽ xoá trước ngày hẹn dưới đây.</p><p class="code">Mã yêu cầu: ${h(wait.code)}<br>Xử lý trước: ${day(wait.due)}</p><p>Bạn có thể dùng mã hồ sơ để xem tình trạng bất cứ lúc nào.${mail(d.email)}</p>`);
    const out = d.stop === 'WITHDRAWN', opt = (v, t, s) => `<label><input type="radio" name="pick" value="${v}" ${me.pick === v ? 'checked' : ''}><span><b>${t}</b><span>${s}</span></span></label>`;
    sheet(`<h1>Hồ sơ ${h(d.code)}</h1><p><b>${h(d.name)}</b>, ${h(d.phone)}</p><p>Ứng tuyển ${h(d.position)}, ${h(d.area)}. Gửi lúc ${at(d.createdAt)}.</p>${note ? `<p class="note" role="status">${h(note)}</p>` : ''}${out ? '<p class="note">Bạn đã rút lại đồng ý. BRGMart không sử dụng hồ sơ này nữa.</p>' : ''}${no ? `<p class="note">Yêu cầu ${h(no.code)} chưa được thực hiện. Lý do: ${h(no.reason)}</p>` : ''}
    <form id="act" novalidate><fieldset class="acts"><legend class="lb">Bạn muốn làm gì?</legend>${out ? '' : opt('EDIT', 'Sửa thông tin', 'Đổi số điện thoại, địa chỉ hoặc CV.') + opt('WITHDRAW', 'Rút lại đồng ý', 'BRGMart ngừng sử dụng hồ sơ và không liên hệ nữa.')}${opt('ERASE', 'Yêu cầu xoá hồ sơ', 'Xoá toàn bộ thông tin và CV đã gửi. Không khôi phục được.')}</fieldset>
    ${me.pick === 'ERASE' || me.pick === 'WITHDRAW' ? `<label class="ck"><input type="checkbox" id="sure"><span>${me.pick === 'ERASE' ? 'Tôi hiểu hồ sơ ứng tuyển sẽ kết thúc sau khi xoá.' : 'Tôi hiểu BRGMart sẽ dừng xét tuyển hồ sơ này.'}</span></label>` : ''}${alertBox(err)}
    ${me.pick ? `<button class="go big ${me.pick === 'ERASE' ? 'red' : ''}">${{ EDIT: 'Sửa thông tin', WITHDRAW: 'Rút lại đồng ý', ERASE: 'Gửi yêu cầu xoá' }[me.pick]}</button>` : ''}</form>`, !err && !me.pick);
  }
  function drawEdit(err = '', bad = {}) { const d = me.data; me.view = 'edit'; sheet(`<h1>Sửa hồ sơ ${h(d.code)}</h1><form id="edit" novalidate><div class="g">${d.fields.map(f => field(f, me.answers[f.id], bad[f.id])).join('')}${d.mode === 'cv' ? cvField(me.file?.name || d.cv?.name, me.file?.size || d.cv?.size, bad.cv, false) : ''}</div>${alertBox(err)}<button class="go big">Lưu thay đổi</button></form><p><button type="button" class="link" data-do="me">Quay lại, không sửa</button></p>`, !err); if (err) markErrors(true); }

  // ===== Sự kiện =====
  const busy = async (form, work) => { const b = $('button.go', form); if (b.disabled) return; const t = b.textContent; b.disabled = true; b.textContent = 'Đang gửi…'; try { await work(); } finally { b.disabled = false; b.textContent = t; } };
  document.addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target;
    if (f.id === 'apply') { if (st.preview) return; keepAnswers(); if (precheck()) { drawForm(); askConsent(); } else { drawForm('Vui lòng kiểm tra lại các mục được đánh dấu.'); markErrors(true); } }
    if (f.id === 'find') busy(f, async () => { me.login = { code: f.code.value.trim(), phone: f.phone.value.trim() }; try { me.data = await call('/me', me.login); me.pick = ''; drawMe(); } catch (err) { drawFind(err.message); } });
    if (f.id === 'lost') busy(f, async () => { const v = read(f, [{ id: 'name' }, { id: 'phone' }, { id: 'want', type: 'choice' }]); try { const r = await call('/lost', { ...v, want: v.want === 'Xoá hồ sơ' ? 'ERASE' : 'WITHDRAW' }); me.view = 'lostDone'; sheet(`${tick}<h1>Đã nhận yêu cầu</h1><p>Nếu số điện thoại này có hồ sơ ứng tuyển, Tuyển dụng sẽ gọi vào chính số đó trong ${r.days} ngày để xác minh, sau đó mới xử lý hồ sơ.</p>`); } catch (err) { drawLost(err.message, v); } });
    if (f.id === 'act') { if (me.pick === 'EDIT') { me.answers = { ...me.data.answers }; me.file = null; return drawEdit(); } if (!$('#sure').checked) return drawMe('Vui lòng tích ô xác nhận trước khi gửi.'); busy(f, async () => { try { me.data = await call('/me/request', { ...me.login, kind: me.pick, confirm: true }); me.pick = ''; drawMe(); } catch (err) { drawMe(err.message); } }); }
    if (f.id === 'edit') busy(f, async () => {
      Object.assign(me.answers, read(f, me.data.fields)); const body = new FormData(); body.append('data', JSON.stringify({ ...me.login, answers: me.answers })); if (me.file) body.append('cv', me.file);
      try { me.data = await call('/me/edit', body); me.login.phone = me.data.phone; me.pick = ''; drawMe('', 'Đã lưu thay đổi.'); } catch (err) { drawEdit(err.message, err.fields); }
    });
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; if (b.dataset.mode) { keepAnswers(); st.mode = b.dataset.mode; st.errors = {}; drawForm(); $(`[data-mode="${st.mode}"]`).focus(); }
    ({ back: closeDialog, send, copy: () => copyCode(b), image: saveImage, lost: () => drawLost(), find: () => drawFind(), me: () => { me.pick = ''; drawMe(); } })[b.dataset.do]?.();
  });
  document.addEventListener('change', (e) => {
    const t = e.target; if (t.id === 'sure') $('.alert', app)?.remove(); if (t.id === 'agree') $('#send').disabled = !t.checked; if (t.name === 'pick') { me.pick = t.value; drawMe(); $(`[name=pick][value=${me.pick}]`).focus(); }
    if (t.id === 'cv' && t.files[0]) { const f = t.files[0], err = f.size > 10 * 1048576 ? 'File CV vượt quá 10 MB' : /\.(pdf|docx?|jpe?g|png)$/i.test(f.name) ? '' : 'CV chỉ nhận file PDF, Word hoặc ảnh JPG, PNG'; if (me.view === 'edit') { Object.assign(me.answers, read($('#edit'), me.data.fields)); me.file = err ? null : f; drawEdit('', err ? { cv: err } : {}); } else { keepAnswers(); st.file = err ? null : f; st.errors = err ? { cv: err } : {}; drawForm(); } $('#cv').focus(); }
  });
  document.addEventListener('input', (e) => { const t = e.target; if (!('day' in t.dataset) || e.inputType?.startsWith('delete') || t.selectionStart !== t.value.length) return; const m = /^(\d{2})(\/?)(\d{0,2})(\/?)(\d{0,4})$/.exec(t.value); if (m) t.value = m[1] + '/' + (m[3].length === 2 ? `${m[3]}/${m[5]}` : m[3]); });
  document.addEventListener('keydown', (e) => {
    if (!dialog.firstChild || $('#captcha').firstChild) return; if (e.key === 'Escape' && !$('[data-do=back]', dialog).disabled) return closeDialog(); if (e.key !== 'Tab') return;
    const all = [...dialog.querySelectorAll('.law,input,button:not(:disabled)')], i = all.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === all.length - 1) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); }
  });

  // ===== Mở trang =====
  if (st.preview) {
    addEventListener('message', (e) => { if (e.origin !== location.origin || e.source !== parent || e.data?.type !== 'recruit-preview') return; const y = scrollY; st.form = e.data.form; st.hero = /^\/uploads\/[\w-]+\.(jpe?g|png|webp)$/i.test(e.data.hero || '') ? e.data.hero : ''; if (!st.form.modes[st.mode]) st.mode = st.form.modes.form ? 'form' : 'cv'; drawForm(); scrollTo(0, y); });
    parent.postMessage({ type: 'recruit-preview-ready' }, location.origin); return;
  }
  if (slug === 'ho-so') { document.title = 'Hồ sơ đã gửi | Tuyển dụng BRGMart'; drawFind(); return; }
  call(`/form/${encodeURIComponent(slug)}`).then((d) => {
    paint(d.form.color); if (d.closed) { app.innerHTML = `<div class="sheet"><h1>Đợt tuyển này đã hết hạn nhận hồ sơ</h1><p>${h(d.form.title || d.form.name)}</p><p>Cảm ơn bạn đã quan tâm. Vui lòng theo dõi các đợt tuyển tiếp theo của BRGMart.</p><p><a href="/ung-tuyen/ho-so">Xem, sửa hoặc xoá hồ sơ đã gửi</a></p></div>`; return; }
    st.form = d.form; st.policy = d.policy; st.mode = d.form.modes.form ? 'form' : 'cv'; drawForm();
  }).catch((err) => { app.innerHTML = `<div class="sheet"><h1>Chưa mở được trang</h1><p>${h(err.message)}</p></div>`; });
})();
