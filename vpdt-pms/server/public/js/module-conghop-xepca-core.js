// public/js/module-conghop-xepca-core.js — v33.32: xếp ca tự động và kiểm tra lịch ca. Hàm thuần, KHÔNG đụng DOM: trình duyệt dùng để xếp
// (nặng tính toán, không để máy chủ làm), máy chủ require() cùng file này để kiểm lại trước khi ghi (routes/shiftRosterAuto.js) và lọc ca theo siêu thị.
const RosterCore = (() => {
  const DAY = 1440, OFF = 0;
  // Ký hiệu ngày nghỉ, dùng chung cho bảng nháp, bảng lịch và chú thích. Khoá là nhóm loại nghỉ (lib/leaveTypes.js).
  const SYMBOLS = {
    OFF: ['OFF', 'Nghỉ tuần theo lịch', 'Không có ca. Không tính công, không trừ phép.'],
    ANNUAL: ['P', 'Nghỉ phép năm', 'Đơn đã duyệt. Tính công, trừ quỹ phép.'],
    COMP: ['B', 'Nghỉ bù', 'Đơn đã duyệt. Tính công, trừ quỹ nghỉ bù.'],
    PERSONAL: ['R', 'Nghỉ việc riêng', 'Cưới, tang... Có lương hay không tuỳ loại đơn.'],
    UNPAID: ['KL', 'Nghỉ không lương', 'Đơn đã duyệt. Không tính công.'],
    SICK: ['Ô', 'Nghỉ ốm, chăm con ốm', 'Bảo hiểm xã hội trả, không tính công.'],
    MATERNITY: ['TS', 'Thai sản', 'Bảo hiểm xã hội trả, không tính công.']
  };
  const symbolOf = (leaveType) => SYMBOLS[leaveType] || SYMBOLS[{ HOURLY: 'ANNUAL', COMP_HOURLY: 'COMP' }[leaveType]] || ['NK', 'Nghỉ khác', ''];

  // ---- Ca áp dụng cho siêu thị nào ----
  // t.stores trống = toàn bộ siêu thị. Siêu thị có ca riêng đang dùng thì chỉ dùng ca riêng, ca chung tự loại trừ.
  const isActive = (t) => !!t && t.isActive !== false;
  const ownStores = (t) => (Array.isArray(t?.stores) ? t.stores : []);
  function templatesForStore(templates, store) {
    const live = (templates || []).filter(isActive), own = live.filter(t => ownStores(t).includes(store));
    return own.length ? own : live.filter(t => !ownStores(t).length);
  }
  const storesWithOwn = (templates) => [...new Set((templates || []).filter(isActive).flatMap(ownStores))];

  // ---- Giờ ca ----
  const mins = (s) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  function spanOf(t) {
    const a = mins(t?.startTime), e = mins(t?.startTime2 ? t.endTime2 : t?.endTime);
    return a == null || e == null ? null : [a, e <= a ? e + DAY : e];
  }

  const DEFAULT_RULES = { target: 26, spread: 1, maxRun: 6, minRest: 12, fair: true, stable: true, on: { target: true, spread: true, maxRun: true, minRest: true } };
  const clampNum = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v !== null ? Math.min(hi, Math.max(lo, n)) : d; };
  function cleanRules(r = {}) {
    const on = r?.on || {};
    return {
      target: clampNum(r?.target, 0, 62, 26), spread: Math.round(clampNum(r?.spread, 0, 10, 1)), maxRun: Math.round(clampNum(r?.maxRun, 1, 31, 6)), minRest: clampNum(r?.minRest, 0, 24, 12),
      fair: r?.fair !== false, stable: r?.stable !== false, on: { target: on.target !== false, spread: on.spread !== false, maxRun: on.maxRun !== false, minRest: on.minRest !== false }
    };
  }
  // Công mục tiêu của khoảng ngày: theo công chuẩn tháng, nhưng luôn chừa được mỗi tuần một ngày nghỉ.
  function defaultTarget(days, standard) {
    const [y, m] = days[0].split('-').map(Number), inMonth = new Date(y, m, 0).getDate();
    return Math.min(Math.round((standard || 26) * days.length / inMonth), days.length - Math.floor(days.length / 7));
  }

  // data: kết quả GET /api/shift-roster/auto. Dựng bảng số nguyên: hàng là người, cột là ngày (thêm vài ngày trước và sau để xét ngày làm liền và giờ nghỉ).
  // Ô: >0 = chỉ số ca + 1, 0 = nghỉ. lock[p][d]: '' tự do, LEAVE | OTHER | SWAP | PAST | PAYROLL | OUT = không sửa được, EDGE = ngày ngoài khoảng.
  function buildWorld(data) {
    const all = [...data.pre, ...data.days, ...data.post], from = data.pre.length, to = from + data.days.length, holiday = new Set(data.holidays || []);
    const shifts = data.templates, index = new Map(shifts.map((t, i) => [t.id, i + 1])), usable = shifts.map((t, i) => (data.usable.includes(t.id) ? i + 1 : 0)).filter(Boolean), spans = [null, ...shifts.map(spanOf)];
    const people = data.employees, grid = [], lock = [], here = [];
    people.forEach((e, p) => {
      grid[p] = all.map((d) => { const c = data.cells[e.code]?.[d]; return c ? index.get(c.id) || 0 : 0; });
      here[p] = all.map((d) => !data.cells[e.code]?.[d]?.other);
      lock[p] = all.map((d, i) => {
        const c = data.cells[e.code]?.[d];
        if (i < from || i >= to) return 'EDGE';
        if (data.leaves[e.code]?.[d]) return 'LEAVE';
        if (c?.other) return 'OTHER';
        if (c?.swapped) return 'SWAP';
        if ((data.lockedMonths || []).includes(d.slice(0, 7))) return 'PAYROLL';
        if (d < data.today) return 'PAST';
        return (e.from && d < e.from) || (e.to && d > e.to) ? 'OUT' : '';
      });
      all.forEach((d, i) => { if (lock[p][i] === 'LEAVE') grid[p][i] = 0; });
    });
    return { data, all, from, to, people, shifts, index, usable, spans, grid, lock, here, orig: grid.map(r => r.slice()), big: all.map(d => [0, 6].includes(new Date(`${d}T00:00:00`).getDay()) || holiday.has(d)), byCode: new Map(people.map((e, i) => [e.code, i])) };
  }
  // Bản nháp lưu theo Id ca: rows[mã] = [id hoặc 0, ...] theo data.days; base là lịch thật lúc mở nháp, cùng dạng. Ô khoá luôn theo dữ liệu mới nhất.
  // Lịch thật đã đổi sau lúc đó: ô nháp không đụng tới thì theo lịch mới (kept); ô cả hai bên cùng đổi là clash (draftWins: màn hình giữ theo nháp để người dùng thấy, máy chủ giữ lịch mới).
  // lost: ô dùng ca không còn áp dụng cho siêu thị.
  function mergeDraft(w, rows, base, draftWins) {
    const out = { kept: [], clash: [], lost: [] }, idOf = (v) => (v ? w.shifts[v - 1].id : 0);
    w.people.forEach((e, p) => {
      const r = rows?.[e.code], b = base?.[e.code]; if (!r) return;
      for (let d = w.from; d < w.to; d++) {
        if (w.lock[p][d]) continue;
        const want = r[d - w.from] || 0, now = idOf(w.orig[p][d]), was = b ? b[d - w.from] || 0 : now, key = [e.code, w.all[d]];
        if (want === now) { w.grid[p][d] = w.orig[p][d]; continue; }
        if (now !== was) {
          if (want === was) { w.grid[p][d] = w.orig[p][d]; out.kept.push(key); continue; }
          out.clash.push(key); if (!draftWins) { w.grid[p][d] = w.orig[p][d]; continue; }
        }
        const v = w.index.get(want) || 0;
        if (want && !w.usable.includes(v)) { out.lost.push(key); w.grid[p][d] = 0; } else w.grid[p][d] = v;
      }
    });
    return out;
  }
  const rowsOf = (w, grid) => Object.fromEntries(w.people.map((e, p) => [e.code, grid[p].slice(w.from, w.to).map(v => (v ? w.shifts[v - 1].id : 0))])), toRows = (w) => rowsOf(w, w.grid), toBase = (w) => rowsOf(w, w.orig);

  // Ngày nghỉ theo đơn: đơn dài từ 7 ngày đã gồm ngày nghỉ tuần.
  const leaveCredit = (n) => n - Math.floor(n / 7);
  // Số ca phải làm của một người trong phần còn xếp được (từ hôm nay, trong thời gian làm việc), đã trừ ngày nghỉ theo đơn.
  function dutyOf(w, p, rules) {
    let active = 0, leave = 0, free = 0, fixed = 0;
    for (let d = w.from; d < w.to; d++) {
      const l = w.lock[p][d];
      if (['PAST', 'OUT', 'PAYROLL'].includes(l)) continue;
      active++;
      if (l === 'LEAVE') leave++; else if (l) { if (w.grid[p][d]) fixed++; } else free++;
    }
    const rest = rules.on.maxRun ? Math.floor(free / (rules.maxRun + 1)) : 0;
    return { need: Math.max(0, Math.min(fixed + free - rest, Math.round(rules.target * active / (w.to - w.from)) - leaveCredit(leave))), active, fixed, free };
  }
  function workedIn(w, p) { let n = 0; for (let d = w.from; d < w.to; d++) if (w.grid[p][d] && !['PAST', 'PAYROLL', 'OUT'].includes(w.lock[p][d])) n++; return n; }

  const restBad = (w, a, b, rules) => rules.on.minRest && a && b && w.spans[a] && w.spans[b] && DAY + w.spans[b][0] - w.spans[a][1] < rules.minRest * 60;

  // Gợi ý số người cần mỗi ca cho vị trí có n người: chia đều các ca, dư thì cộng vào ca sau.
  function suggestNeed(n, usableTemplates, days, target) {
    const ordered = [...usableTemplates].sort((a, b) => (mins(a.startTime) || 0) - (mins(b.startTime) || 0)), k = ordered.length, total = Math.floor(n * target / Math.max(1, days) + 0.02), out = {};
    ordered.forEach((t, i) => { const v = Math.floor(total / k) + (i >= k - (total % k) ? 1 : 0); out[t.id] = [v, v]; });
    return out;
  }
  const groupOf = (w, title) => w.people.map((e, p) => (e.title === title ? p : -1)).filter(p => p >= 0);
  const needOf = (w, pos, v, d) => Number(pos?.need?.[w.shifts[v - 1].id]?.[w.big[d] ? 1 : 0]) || 0;
  const countOn = (w, group, d, v) => group.reduce((n, p) => n + (w.grid[p][d] === v && w.here[p][d] ? 1 : 0), 0);

  // ---- Xếp ca ----
  function fillFixed(w, pos, group, keep) {
    const v = w.index.get(pos.shift) || 0, off = new Set(pos.off || []);
    for (const p of group) for (let d = w.from; d < w.to; d++) {
      if (w.lock[p][d] || keep(p, d)) continue;
      w.grid[p][d] = v && w.usable.includes(v) && !off.has(new Date(`${w.all[d]}T00:00:00`).getDay()) ? v : 0;
    }
  }
  const HARD = 3000; // vi phạm làm chặn lưu (làm quá số ngày liền, nghỉ chưa đủ giờ), luôn nặng hơn thiếu người một ca
  // Tôi luyện mô phỏng: giữ nguyên số ca của từng người, đổi ngày làm với ngày nghỉ, đổi ca cả đoạn, đổi chéo ca giữa hai người cùng ngày.
  function* solvePosition(w, pos, group, rules, keep, seed) {
    const S = w.usable, K = S.length, slot = new Map(S.map((v, i) => [v, i])), D = [];
    for (let d = w.from; d < w.to; d++) D.push(d);
    let s = seed % 2147483647 || 1;
    const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647, int = (n) => Math.floor(rnd() * n);
    const free = group.map(p => D.map(d => !w.lock[p][d] && !keep(p, d))), G = group.map(p => w.grid[p]);
    if (!K || !free.some(r => r.some(Boolean))) return;
    // Khởi đầu: rải ngày nghỉ so le giữa mọi người.
    group.forEach((p, i) => {
      const duty = dutyOf(w, p, rules), idx = D.map((_, k) => k).filter(k => free[i][k]);
      idx.forEach(k => { G[i][D[k]] = 0; });
      const want = Math.max(0, Math.min(idx.length, (rules.on.target ? duty.need : averageDuty(w, pos, group, rules, duty)) - workedIn(w, p))), rest = idx.length - want, skip = new Set();
      for (let k = 0; k < rest; k++) skip.add(Math.floor(((k + 0.5) * idx.length / rest + i * idx.length / Math.max(1, rest) / group.length) % idx.length));
      for (let k = 0; skip.size < rest; k++) skip.add(k);
      idx.forEach((k, j) => { if (!skip.has(j)) G[i][D[k]] = S[(Math.floor(k / 7) + i) % K]; });
    });
    const need = D.map(d => S.map(v => needOf(w, pos, v, d))), have = D.map(d => S.map(v => countOn(w, group, d, v)));
    const cPerson = (i) => {
      const r = G[i]; let c = 0, run = 0;
      for (let d = 0; d < r.length; d++) {
        const x = r[d]; if (!x) { run = 0; continue; }
        run++; if (rules.on.maxRun && run > rules.maxRun) c += HARD;
        const y = d ? r[d - 1] : 0;
        if (y) { if (restBad(w, y, x, rules)) c += HARD; if (rules.stable && y !== x) c += 1; } else if (!r[d + 1]) c += 2;
      }
      return c;
    };
    const cDay = (k) => { let c = 0; for (let j = 0; j < K; j++) { const n = have[k][j], q = need[k][j]; c += n < q ? 100 * (q - n) : 3 * (n - q) * (n - q); } return c; };
    // Chia đều từng ca và ngày cuối tuần: phương sai, cập nhật dần theo tổng và tổng bình phương.
    const tally = group.map((_, i) => { const t = Array(K + 1).fill(0); D.forEach(d => { const x = G[i][d]; if (x) { if (slot.has(x)) t[slot.get(x)]++; if (w.big[d]) t[K]++; } }); return t; });
    const sum = Array(K + 1).fill(0), sq = Array(K + 1).fill(0); tally.forEach(t => t.forEach((x, j) => { sum[j] += x; sq[j] += x * x; }));
    const fair = () => { if (!rules.fair) return 0; let c = 0; for (let j = 0; j <= K; j++) c += sq[j] - sum[j] * sum[j] / group.length; return c * 1.2; };
    const put = (i, k, x) => {
      const d = D[k], o = G[i][d]; if (o === x) return;
      const bump = (j, by) => { sq[j] += 2 * by * tally[i][j] + 1; tally[i][j] += by; sum[j] += by; };
      if (o) { have[k][slot.get(o)]--; bump(slot.get(o), -1); if (w.big[d]) bump(K, -1); }
      if (x) { have[k][slot.get(x)]++; bump(slot.get(x), 1); if (w.big[d]) bump(K, 1); }
      G[i][d] = x;
    };
    // Ô giữ nguyên có thể mang ca không còn áp dụng: không nằm trong bảng đếm nên không được đụng tới (free = false nên không bao giờ gọi put).
    const P = group.map((_, i) => cPerson(i)), Q = D.map((_, k) => cDay(k)); let F = fair();
    const iters = Math.min(600000, 80000 + 14000 * group.length);
    for (let it = 0; it < iters; it++) {
      if (it % 20000 === 0) yield it / iters;
      const t = 12 * (1 - it / iters) ** 2 + 0.05, i = int(group.length), a = int(D.length); let ch = null;
      const kind = rnd();
      if (kind < 0.45) {
        const b = int(D.length), x = G[i][D[a]], y = G[i][D[b]];
        if (!free[i][a] || !free[i][b] || !!x === !!y) continue;
        ch = [[i, a, y], [i, b, x]];
      } else if (kind < 0.8) {
        if (K < 2 || !free[i][a] || !G[i][D[a]]) continue;
        const x = S[int(K)], len = 1 + int(6); ch = [];
        for (let k = a; k < Math.min(D.length, a + len) && G[i][D[k]] && free[i][k]; k++) if (G[i][D[k]] !== x) ch.push([i, k, x]);
        if (!ch.length) continue;
      } else {
        const j = int(group.length), x = G[i][D[a]], y = G[j][D[a]];
        if (i === j || x === y || !x || !y || !free[i][a] || !free[j][a]) continue;
        ch = [[i, a, y], [j, a, x]];
      }
      const old = ch.map(([q, k]) => G[q][D[k]]), who = [...new Set(ch.map(c => c[0]))], ds = [...new Set(ch.map(c => c[1]))];
      ch.forEach(([q, k, x]) => put(q, k, x));
      const np = who.map(cPerson), nq = ds.map(cDay), nf = fair();
      let dl = nf - F; who.forEach((q, n) => { dl += np[n] - P[q]; }); ds.forEach((k, n) => { dl += nq[n] - Q[k]; });
      if (dl <= 0 || rnd() < Math.exp(-dl / t)) { who.forEach((q, n) => { P[q] = np[n]; }); ds.forEach((k, n) => { Q[k] = nq[n]; }); F = nf; }
      else for (let n = ch.length - 1; n >= 0; n--) put(ch[n][0], ch[n][1], old[n]);
    }
    // Chốt lại từng người (v34.03): đổi chỗ từng ngày không dời được cả chuỗi ngày nghỉ, nhất là khi chỉ có 4 ngày nghỉ trong 31 ngày. Quy hoạch động tìm lịch tốt nhất của một người
    // khi lịch người khác giữ nguyên, đúng số ca đang có. Chỉ nhận khi tổng điểm giảm.
    for (let pass = 0; pass < 6; pass++) {
      let moved = false;
      for (let i = 0; i < group.length; i++) {
        yield 1;
        const row = bestRow(i); if (!row) continue;
        const ch = []; D.forEach((d, k) => { if (free[i][k] && row[d] !== G[i][d]) ch.push([k, row[d], G[i][d]]); });
        if (!ch.length) continue;
        ch.forEach(([k, x]) => put(i, k, x));
        const np = cPerson(i), nq = ch.map(([k]) => cDay(k)), nf = fair(); let dl = np - P[i] + nf - F; ch.forEach(([k], n) => { dl += nq[n] - Q[k]; });
        if (dl < -1e-6) { P[i] = np; ch.forEach(([k], n) => { Q[k] = nq[n]; }); F = nf; moved = true; } else ch.forEach(([k, , o]) => put(i, k, o));
      }
      if (!moved) break;
    }
    return P.reduce((a, b) => a + b, 0) + Q.reduce((a, b) => a + b, 0) + F;
    function bestRow(i) {
      const r = G[i], N = r.length, max = rules.on.maxRun ? rules.maxRun : 0, R = max + 2, at = new Map(D.map((d, k) => [d, k])), cells = [], vals = [0, ...new Set([...S, ...r.filter(Boolean)])], V = vals.length, pos = new Map(vals.map((v, n) => [v, n]));
      let rest = 0; D.forEach((d, k) => { if (free[i][k] && !r[d]) rest++; });
      const mean = sum.map(x => x / group.length), lean = (j) => (rules.fair ? 2.4 * (tally[i][j] - mean[j]) : 0);
      for (let d = 0; d < N; d++) {
        const k = at.get(d); if (k === undefined || !free[i][k]) { cells.push([[pos.get(r[d]), 0, 0]]); continue; }
        // Điểm của ngày k nếu người này nghỉ hoặc làm ca j, so với lúc không tính họ.
        const own = r[d] ? slot.get(r[d]) : -1, opts = [[0, 0, 1]];
        for (let j = 0; j < K; j++) { const n = have[k][j] - (own === j ? 1 : 0), q = need[k][j], f = (x) => (x < q ? 100 * (q - x) : 3 * (x - q) * (x - q)); opts.push([pos.get(S[j]), f(n + 1) - f(n) + lean(j) + (w.big[d] ? lean(K) : 0), 0]); }
        cells.push(opts);
      }
      // Trạng thái: ca hôm nay, số ngày làm liền (quá mức thì gộp), số ngày nghỉ đã xếp vào ô tự do (ít hơn số ca nên bảng nhỏ).
      const size = V * R * (rest + 1), key = (v, run, n) => (v * R + run) * (rest + 1) + n, back = []; let cur = new Float64Array(size).fill(Infinity); cur[key(0, 0, 0)] = 0;
      for (let d = 0; d < N; d++) {
        const next = new Float64Array(size).fill(Infinity), from = new Int32Array(size).fill(-1);
        for (let v = 0; v < V; v++) for (let run = 0; run < R; run++) for (let n = 0; n <= rest; n++) {
          const a = key(v, run, n), c = cur[a]; if (c === Infinity) continue;
          for (const [x, cost, one] of cells[d]) {
            if (n + one > rest) continue;
            let t = c + cost, nr = 0;
            if (x) { nr = Math.min(run + 1, R - 1); if (max && nr > max) t += HARD; if (v) { if (restBad(w, vals[v], vals[x], rules)) t += HARD; if (rules.stable && v !== x) t += 1; } }
            const b = key(x, nr, n + one); if (t < next[b]) { next[b] = t; from[b] = a; }
          }
        }
        back.push(from); cur = next;
      }
      let end = -1; for (let v = 0; v < V; v++) for (let run = 0; run < R; run++) { const a = key(v, run, rest); if (cur[a] < Infinity && (end < 0 || cur[a] < cur[end])) end = a; }
      if (end < 0) return null;
      const out = Array(N); for (let d = N - 1; d >= 0; d--) { out[d] = vals[Math.floor(end / (rest + 1) / R)]; end = back[d][end]; }
      return out;
    }
  }
  function averageDuty(w, pos, group, rules, duty) {
    let total = 0; for (let d = w.from; d < w.to; d++) for (const v of w.usable) total += needOf(w, pos, v, d);
    return Math.min(duty.fixed + duty.free - (rules.on.maxRun ? Math.floor(duty.free / (rules.maxRun + 1)) : 0), Math.round(total / group.length * duty.active / (w.to - w.from)));
  }
  // positions: [{ title, mode: AUTO | FIXED | MANUAL, need, shift, off }]. keepExisting: ô đã có ca thì giữ. Trả về generator báo tiến độ 0..1, xong thì w.grid là lịch mới.
  function* solve(w, positions, rules, keepExisting) {
    const base = w.grid.map(r => r.slice()), keep = keepExisting ? (p, d) => !!base[p][d] : () => false, auto = positions.filter(x => x.mode === 'AUTO');
    for (const pos of positions) if (pos.mode === 'FIXED') fillFixed(w, pos, groupOf(w, pos.title), keep);
    for (let n = 0; n < auto.length; n++) {
      const group = groupOf(w, auto[n].title), TRIES = 2; let best = null;
      for (let k = 0; k < TRIES && group.length; k++) {
        const run = solvePosition(w, auto[n], group, rules, keep, 1009 + 7919 * k + 31 * n); let r;
        while (!(r = run.next()).done) yield (n + (k + r.value) / TRIES) / auto.length;
        if (!best || r.value < best.score) best = { score: r.value, rows: group.map(p => w.grid[p].slice()) };
      }
      if (best) group.forEach((p, i) => { w.grid[p] = best.rows[i]; });
    }
    yield 1;
  }

  // ---- Kiểm tra ----
  const vn = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
  function hardOf(w, p, rules) {
    const r = w.grid[p], out = []; let start = -1;
    const close = (end) => { const n = end - start; if (start >= 0 && rules.on.maxRun && n > rules.maxRun) out.push({ kind: 'RUN', a: start, b: end - 1, n }); start = -1; };
    for (let d = 0; d < r.length; d++) {
      if (!r[d]) { close(d); continue; }
      if (start < 0) start = d;
      if (d && restBad(w, r[d - 1], r[d], rules)) out.push({ kind: 'REST', a: d - 1, b: d });
      if (!w.lock[p][d] && !w.usable.includes(r[d]) && r[d] !== w.orig[p][d]) out.push({ kind: 'SHIFT', a: d, b: d });
    }
    close(r.length);
    return out;
  }
  // withFix = false: chỉ đếm, không tìm cách sửa; là số: chỉ tìm chừng đó gợi ý đầu tiên (tìm gợi ý là phần tốn thời gian nhất).
  function check(w, positions, rules, withFix = true) {
    let budget = withFix === true ? Infinity : Number(withFix) || 0;
    const issues = [], nameV = (v) => w.shifts[v - 1].shiftName || w.shifts[v - 1].shiftCode, canEdit = (p, a, b) => { for (let d = a; d <= b; d++) if (!w.lock[p][d]) return true; return false; };
    const posOf = new Map(positions.map(x => [x.title, x])), groups = new Map(positions.map(x => [x.title, groupOf(w, x.title)]));
    const surplus = (pos, d, v) => (v ? countOn(w, groups.get(pos.title), d, v) - needOf(w, pos, v, d) : 0);
    const isAuto = (pos) => pos?.mode === 'AUTO', gapOf = (p) => (rules.on.target && isAuto(posOf.get(w.people[p].title)) ? workedIn(w, p) - dutyOf(w, p, rules).need : 0);
    // Chấm một cách sửa: đổi thử, đo lại những người và ngày bị đụng, rồi trả lại như cũ.
    const measure = (ps, ds) => {
      let hard = 0, soft = 0;
      ps.forEach(p => { hard += hardOf(w, p, rules).reduce((n, h) => n + (h.kind === 'RUN' ? h.n - rules.maxRun : 1), 0); soft += Math.abs(gapOf(p)) * 6; w.grid[p].forEach((x, d) => { if (d && x && w.grid[p][d - 1] && x !== w.grid[p][d - 1]) soft += 1; }); });
      new Set(ps.map(p => w.people[p].title)).forEach(title => { const pos = posOf.get(title); if (isAuto(pos)) ds.forEach(d => w.usable.forEach(v => { const n = surplus(pos, d, v); soft += n < 0 ? -n * 40 : n; })); });
      return { hard, soft };
    };
    const tryFix = (list, better) => {
      if (budget <= 0) return null;
      let best = null;
      for (const ch of list) {
        if (ch.some(([p, d]) => w.lock[p][d])) continue;
        const ps = [...new Set(ch.map(c => c[0]))], ds = [...new Set(ch.map(c => c[1]))], before = measure(ps, ds), old = ch.map(([p, d]) => w.grid[p][d]);
        ch.forEach(([p, d, v]) => { w.grid[p][d] = v; }); const after = measure(ps, ds); ch.forEach(([p, d], i) => { w.grid[p][d] = old[i]; });
        const gain = (before.hard - after.hard) * 1000 + before.soft - after.soft;
        if (after.hard <= before.hard && better(before, after) && gain > 0 && (!best || gain > best.gain)) best = { gain, ch };
      }
      if (!best) return null;
      budget--;
      const say = best.ch.map(([p, d, v]) => (v ? (w.grid[p][d] ? `chuyển ${w.people[p].name} sang ${nameV(v)} ngày ${vn(w.all[d])}` : `phân ${w.people[p].name} vào ${nameV(v)} ngày ${vn(w.all[d])}`) : `cho ${w.people[p].name} nghỉ ngày ${vn(w.all[d])}`));
      return { text: say.join(', '), set: best.ch.map(([p, d, v]) => [w.people[p].code, w.all[d], v ? w.shifts[v - 1].id : 0]) };
    };
    // Người khác cùng vị trí nhận thay ca v ngày d.
    const takers = (p, d, v) => groups.get(w.people[p].title)?.filter(q => q !== p && !w.lock[q][d] && !w.grid[q][d]).map(q => [q, d, v]) || [];

    w.people.forEach((e, p) => {
      for (const h of hardOf(w, p, rules)) {
        const edit = canEdit(p, h.a, h.b), cells = []; for (let d = h.a; d <= h.b; d++) cells.push([e.code, w.all[d]]);
        let text, list = [];
        if (h.kind === 'RUN') {
          text = `${e.name}: làm liền ${h.n} ngày, từ ${vn(w.all[h.a])} đến ${vn(w.all[h.b])}, tối đa ${rules.maxRun}`;
          for (let d = h.a; d <= h.b; d++) { list.push([[p, d, 0]]); takers(p, d, w.grid[p][d]).forEach(t => list.push([[p, d, 0], t])); }
        } else if (h.kind === 'REST') {
          const x = w.grid[p][h.a], y = w.grid[p][h.b], gap = (DAY + w.spans[y][0] - w.spans[x][1]) / 60;
          text = `${e.name}: ${nameV(x)} ngày ${vn(w.all[h.a])} rồi ${nameV(y)} ngày ${vn(w.all[h.b])}, chỉ nghỉ ${String(Math.round(gap * 10) / 10).replace('.', ',')} giờ, tối thiểu ${String(rules.minRest).replace('.', ',')}`;
          for (const d of [h.a, h.b]) {
            for (const v of [0, ...w.usable]) if (v !== w.grid[p][d]) list.push([[p, d, v]]);
            takers(p, d, w.grid[p][d]).forEach(t => list.push([[p, d, 0], t]));
            (groups.get(e.title) || []).forEach(q => { const o = w.grid[q][d]; if (q !== p && o && o !== w.grid[p][d] && w.usable.includes(o)) list.push([[p, d, o], [q, d, w.grid[p][d]]]); });
          }
        } else {
          text = `${e.name}, ngày ${vn(w.all[h.a])}: ca ${w.shifts[w.grid[p][h.a] - 1].shiftCode} không áp dụng cho siêu thị này`;
          list = [0, ...w.usable].map(v => [[p, h.a, v]]);
        }
        issues.push({ level: edit ? 'E' : 'W', text, cells, fix: edit ? tryFix(list, (b, a) => a.hard < b.hard) : null });
      }
    });
    const stats = { people: 0, ok: 0, spread: 0, short: 0, run: 0 };
    w.people.forEach((e, p) => { let run = 0; w.grid[p].forEach((x, d) => { run = x ? run + 1 : 0; if (d >= w.from && d < w.to) stats.run = Math.max(stats.run, run); }); });
    // Ca cố định: nghỉ một thứ trong tuần có thể không đủ công chuẩn (tháng có 5 Chủ Nhật), lương sẽ trừ phần thiếu.
    for (const pos of positions) if (pos.mode === 'FIXED' && rules.on.target) for (const p of groups.get(pos.title)) {
      const lack = dutyOf(w, p, rules).need - workedIn(w, p);
      if (lack > 0) issues.push({ level: 'W', text: `${w.people[p].name}: ca cố định thiếu ${lack} công so với mục tiêu`, cells: [], code: w.people[p].code, fix: null, hint: 'Xếp thêm ca vào một ngày nghỉ. Không xếp thì cuối tháng thiếu công.' });
    }
    for (const pos of positions) {
      if (!isAuto(pos)) continue;
      const group = groups.get(pos.title);
      for (let d = w.from; d < w.to; d++) for (const v of w.usable) {
        const lack = -surplus(pos, d, v); if (lack <= 0 || w.all[d] < w.data.today) continue;
        stats.short += lack;
        const list = [];
        for (const q of group) {
          if (w.lock[q][d] || w.grid[q][d] === v) continue;
          list.push([[q, d, v]]);
          // Người đang nghỉ nhận thêm ca thì bớt cho họ một ca ở ngày đang dư người.
          if (!w.grid[q][d]) for (let k = w.from; k < w.to; k++) if (k !== d && w.grid[q][k] && !w.lock[q][k] && surplus(pos, k, w.grid[q][k]) > 0) list.push([[q, d, v], [q, k, 0]]);
        }
        issues.push({ level: 'W', text: `${pos.title || 'Chưa có chức danh'}: ngày ${vn(w.all[d])} ${nameV(v)} thiếu ${lack} người (cần ${needOf(w, pos, v, d)})`, cells: [], day: w.all[d], fix: tryFix(list, (b, a) => a.soft < b.soft) });
      }
      const gaps = group.map(p => gapOf(p));
      group.forEach((p, i) => {
        if (!dutyOf(w, p, rules).active) return;
        stats.people++; if (gaps[i] >= 0) stats.ok++;
        if (!gaps[i]) return;
        const list = [], less = gaps[i] > 0;
        for (let d = w.from; d < w.to; d++) { if (w.lock[p][d]) continue; if (less && w.grid[p][d]) list.push([[p, d, 0]]); if (!less && !w.grid[p][d]) w.usable.forEach(v => list.push([[p, d, v]])); }
        issues.push({ level: 'W', text: `${w.people[p].name}: ${less ? 'thừa' : 'thiếu'} ${Math.abs(gaps[i])} công so với mục tiêu`, cells: [], code: w.people[p].code, fix: tryFix(list, (b, a) => a.soft < b.soft) });
      });
      if (group.length > 1) {
        const full = group.filter(p => { const u = dutyOf(w, p, rules); return u.active === dutyOf(w, group[0], rules).active; }), v = full.map(p => workedIn(w, p) + leaveCredit(w.lock[p].filter(x => x === 'LEAVE').length)), hi = Math.max(...v), lo = Math.min(...v);
        stats.spread = Math.max(stats.spread, hi - lo);
        if (rules.on.spread && hi - lo > rules.spread) issues.push({ level: 'W', text: `${pos.title || 'Chưa có chức danh'}: công lệch ${hi - lo}, nhiều nhất ${w.people[full[v.indexOf(hi)]].name} (${hi}), ít nhất ${w.people[full[v.indexOf(lo)]].name} (${lo}), cho phép lệch ${rules.spread}`, cells: [], fix: null, hint: 'Sửa các dòng thiếu, thừa công của vị trí này thì hết.' });
      }
    }
    issues.sort((a, b) => (a.level === b.level ? 0 : a.level === 'E' ? -1 : 1));
    return { issues, stats };
  }
  return { OFF, SYMBOLS, symbolOf, isActive, templatesForStore, storesWithOwn, spanOf, DEFAULT_RULES, cleanRules, defaultTarget, buildWorld, mergeDraft, toRows, toBase, dutyOf, workedIn, leaveCredit, suggestNeed, groupOf, needOf, countOn, solve, check };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = RosterCore;
