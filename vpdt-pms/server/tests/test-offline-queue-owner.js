// tests/test-offline-queue-owner.js — máy quét dùng chung: lượt chờ gửi chỉ gửi dưới tên người đã quét (v32.85).
'use strict';
const { startStaticServer, createMockState, launchPage, createRunner, assert, assertEqual } = require('./testHarness');
const ST1 = 'Siêu thị Số 1', ST2 = 'Siêu thị Số 2';
const mk = (username, dept) => ({ username, name: username, dept, perms: { shelfRecordCreate: true, shelfLocationManage: true, kiemKeKiemDemDo: true }, active: true, totpEnabled: true });
const A = mk('nva', ST1), B = mk('nvb', ST1), C = mk('nvc', ST2);
(async () => {
  const state = createMockState({ depts: [ST1, ST2], stores: [ST1, ST2], users: [A, B, C] });
  const PORT = 8958;
  const server = await startStaticServer(PORT);
  const { browser, page } = await launchPage(PORT, state);
  page.on('dialog', d => d.accept().catch(() => {}));
  const run = createRunner();
  // Đổi người trên cùng trình duyệt: IndexedDB giữ nguyên, biến trong trang nạp lại từ IndexedDB.
  const as = (u) => page.evaluate(async (x) => {
    currentUser = x;
    shelfOfflinePendingCache = []; kkOfflinePendingScans = []; kkOfflinePendingConfirms = [];
    await ensureShelfOfflineReady(); renderKkOfflineModeBar();
    window.__sent = [];
    await Promise.all([trySyncPendingShelfRecords(), trySyncPendingKkScans(), trySyncPendingKkConfirms()]);
    return { mine: [shelfOfflinePendingCache.length, kkOfflinePendingScans.length, kkOfflinePendingConfirms.length].join(), sent: window.__sent.length, note: offlineOthersNote() };
  }, u);
  try {
    await page.evaluate(async (u) => { await proceedAfterAuth(u); }, A);
    await page.evaluate(() => switchTab('vanHanh')); await page.waitForTimeout(600);
    await page.evaluate(() => {
      const real = window.fetch;
      window.fetch = (u, o) => {
        if (/records\/upsert|counts\/scan|shelf-confirmations/.test(String(u)) && o && o.method === 'POST') {
          window.__sent.push(String(u)); if (/upsert/.test(String(u))) window.__body = JSON.parse(o.body);
          return Promise.resolve(new Response(JSON.stringify({ item: { id: Date.now() + Math.random() } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return real(u, o);
      };
    });
    await as(A);
    await run.run('Lượt ghi nhận xếp hàng mang theo số bán lúc đếm (đúng siêu thị, đúng ngày), không có thì để trống', async () => {
      const r = await page.evaluate(async () => {
        const send = async (cache, over) => {
          shelfSalesQuantityCache = cache;
          await queueShelfRecordOffline({ clientRecordId: 'q' + Math.random(), shelfLocationId: 1, productName: 'x', maHang: 'M1', quantity: 5 }, null, over || null);
          shelfSalesQuantityCache = null; await trySyncPendingShelfRecords();
          return window.__body.offline.soldAtCount;
        };
        const day = toShelfIsoDateOnly(new Date()), dept = currentUser.dept, fetchedAt = new Date().toISOString(), cu = new Date(Date.now() - 3 * 3600000).toISOString();
        return [await send({ day, dept, fetchedAt, byMaHang: { M1: 3 } }), await send({ day, dept, fetchedAt, byMaHang: {} }), await send({ day, dept, fetchedAt: cu, byMaHang: { M1: 3 } }), await send({ day, dept, fetchedAt, byMaHang: { M1: 3 } }, 'Siêu thị khác'), await send({ day: '2026-01-01', dept, fetchedAt, byMaHang: { M1: 3 } }), await send(null), !!window.__body.offline.queuedAt];
      });
      assertEqual(JSON.stringify(r), JSON.stringify([3, 0, null, null, null, null, true]));
    });
    await run.run('Xếp hàng xong báo đã lưu vào máy', async () => {
      const r = await page.evaluate(async () => [
        await queueShelfRecordOffline({ clientRecordId: 'r1', shelfLocationId: 1, productName: 'Kiwi', quantity: 5 }, null, null),
        await queueKkScanOffline({ clientScanId: 's1', mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: 10, maHang: 'SP1', qty: 5 }, 'A1'),
        !!(await queueKkConfirmOffline('KIEMDEM', 10, 1, 'confirm', null, 'A1', false))
      ]);
      assertEqual(r.join(), 'true,true,true');
    });
    await run.run('B cùng siêu thị đăng nhập: không gửi hộ, có báo còn lượt của A', async () => {
      const r = await as(B);
      assertEqual(r.mine, '0,0,0'); assertEqual(r.sent, 0);
      assert(r.note.includes('nva (3)'), r.note);
    });
    await run.run('B xác nhận cùng quầy: không ghi đè lượt xác nhận chờ của A', async () => {
      await page.evaluate(async () => { await queueKkConfirmOffline('KIEMDEM', 10, 1, 'confirm', null, 'A1', false); });
      assertEqual((await as(C)).note.includes('nva (3)'), true);
      const r = await as(B);
      assertEqual(r.sent, 1, 'chỉ gửi lượt của B'); assertEqual(r.mine, '0,0,0');
    });
    await run.run('C ở siêu thị khác đăng nhập: không xoá lượt của A', async () => {
      const r = await as(C);
      assertEqual(r.mine, '0,0,0'); assertEqual(r.sent, 0); assert(r.note.includes('nva (3)'), r.note);
    });
    await run.run('Nạp hàng đợi chạy chồng nhau không đếm gấp đôi', async () => {
      const note = await page.evaluate(async () => { await Promise.all([ensureShelfOfflineReady(), ensureShelfOfflineReady()]); return offlineOthersNote(); });
      assert(note.includes('nva (3)'), note);
    });
    await run.run('Máy chủ đang khởi động lại (503): giữ trong hàng đợi, không báo bị từ chối', async () => {
      await as(B);
      const r = await page.evaluate(async () => {
        const f = window.fetch; window.fetch = (u, o) => (String(u).includes('records/upsert') ? Promise.resolve(new Response('{}', { status: 503 })) : f(u, o));
        await queueShelfRecordOffline({ clientRecordId: 'r3', shelfLocationId: 1, productName: 'Lê', quantity: 1 }, null, null);
        await trySyncPendingShelfRecords(); window.fetch = f;
        const rec = shelfOfflinePendingCache[0]; const out = [shelfOfflinePendingCache.length, !!rec.lastError];
        await trySyncPendingShelfRecords(); return [...out, shelfOfflinePendingCache.length];
      });
      assertEqual(r.join(), '1,false,0');
    });
    await run.run('Kiểm Kê: máy chủ khởi động lại (503) thì chờ, không báo bị từ chối; từ chối thật (409) thì báo và gửi tiếp lượt sau (v32.88)', async () => {
      await as(B);
      const r = await page.evaluate(async () => {
        const f = window.fetch; let status = 503; const sent = [];
        window.fetch = (u, o) => (/counts\/scan|shelf-confirmations/.test(String(u)) && o && o.method === 'POST' ? (sent.push(1), Promise.resolve(new Response(JSON.stringify({ error: 'quầy đã khoá' }), { status }))) : f(u, o));
        for (const id of ['k1', 'k2']) await queueKkScanOffline({ clientScanId: id, mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: 11, maHang: 'SP1', qty: 1 }, 'A2');
        await queueKkConfirmOffline('KIEMDEM', 11, 1, 'confirm', null, 'A2', false);
        await trySyncPendingKkScans(); await trySyncPendingKkConfirms();
        const wait = [sent.length, kkOfflinePendingScans.filter(p => p.lastError).length, kkOfflinePendingConfirms.filter(p => p.lastError).length, kkOfflinePendingScans.length];
        status = 409; await trySyncPendingKkScans();
        const rejected = kkOfflinePendingScans.filter(p => p.lastError).length;
        window.fetch = f; for (const id of ['k1', 'k2']) await removeKkPendingScan(id); await trySyncPendingKkConfirms();
        return [...wait, rejected, kkOfflinePendingConfirms.length];
      });
      assertEqual(r.join(), '1,0,0,2,2,0', 'Xác Nhận cùng quầy đợi lượt quét nên chỉ có 1 lần gửi (v32.89)');
    });
    await run.run('Kiểm Kê: lượt lỗi 5xx mãi không chặn các lượt sau dù trang tải lại; đổi hành động lúc đang gửi thì giữ hành động mới (v32.88)', async () => {
      await as(B);
      const r = await page.evaluate(async () => {
        const f = window.fetch; let sentB = 0;
        window.fetch = (u, o) => { if (!/counts\/scan/.test(String(u))) return f(u, o); const bad = JSON.parse(o.body).clientScanId === 'm1'; if (!bad) sentB++; return Promise.resolve(new Response('{}', { status: bad ? 500 : 200 })); };
        await queueKkScanOffline({ clientScanId: 'm1', mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: 11, maHang: 'SP1', qty: 1 }, 'A2');
        await queueKkScanOffline({ clientScanId: 'm2', mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: 11, maHang: 'SP2', qty: 1 }, 'A2');
        for (let i = 0; i < 16; i++) { if (i % 5 === 4) await ensureShelfOfflineReady(); await trySyncPendingKkScans(); }
        const out = [sentB, kkOfflinePendingScans.length, !!kkOfflinePendingScans[0].lastError];
        window.fetch = f; await removeKkPendingScan('m1');
        let go; window.fetch = (u, o) => (/shelf-confirmations/.test(String(u)) ? new Promise(res => { go = () => res(new Response('{}', { status: 200 })); }) : f(u, o));
        await queueKkConfirmOffline('KIEMDEM', 21, 1, 'confirm', null, 'X', false);
        const p = trySyncPendingKkConfirms(); await new Promise(res => setTimeout(res, 20));
        await queueKkConfirmOffline('KIEMDEM', 21, 1, 'unconfirm', 99, 'X', true); go(); await p; window.fetch = f;
        out.push(kkOfflinePendingConfirms.map(x => x.action).join()); await ensureShelfOfflineReady(); out.push(kkOfflinePendingConfirms.map(x => x.action).join());
        for (const x of [...kkOfflinePendingConfirms]) await removeKkPendingConfirm(x.key);
        return out;
      });
      assertEqual(r.join('|'), '1|1|true|unconfirm|unconfirm');
    });
    await run.run('Kiểm Kê: đổi tab con lúc đang gửi (hàng đợi nạp lại) thì mỗi lượt chỉ gửi một lần và gửi hết trong một lượt (v32.88)', async () => {
      await as(B);
      const r = await page.evaluate(async () => {
        const f = window.fetch; const sent = [];
        window.fetch = (u, o) => (/counts\/scan|shelf-confirmations/.test(String(u)) && o && o.method === 'POST' ? (sent.push(JSON.parse(o.body).clientScanId || 'xn'), new Promise(res => setTimeout(() => res(new Response('{}', { status: 200 })), 60))) : f(u, o));
        for (const id of ['t1', 't2', 't3']) await queueKkScanOffline({ clientScanId: id, mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: 31, maHang: 'SP1', qty: 1 }, 'A3');
        await queueKkConfirmOffline('KIEMDEM', 31, 1, 'confirm', null, 'A3', false);
        const p = Promise.all([trySyncPendingKkScans(), trySyncPendingKkConfirms()]);
        await new Promise(res => setTimeout(res, 25)); await ensureShelfOfflineReady(); await p;
        const left = [kkOfflinePendingScans.length, kkOfflinePendingConfirms.length];
        await Promise.all([trySyncPendingKkScans(), trySyncPendingKkConfirms()]); window.fetch = f;
        return [sent.sort().join(), ...left];
      });
      assertEqual(r.join('|'), 't1,t2,t3,xn|0|0');
    });
    // Máy chủ giả theo đúng luật thật: quầy đã Xác Nhận thì quét bị 409.
    const kkServer = (opt) => page.evaluate((o) => {
      const f = window.__realFetch || (window.__realFetch = window.fetch);
      window.__kk = { log: [], scans: 0, confirmed: false, fail: 0, ...o };
      window.fetch = async (u, req) => {
        const k = window.__kk; const url = String(u);
        if (!/counts\/scan|\/shelf-[a-z-]*confirmations|confirm-all/.test(url) || !req || req.method !== 'POST') return f(u, req);
        if (k.offline) throw new TypeError('mất mạng');
        await new Promise(r => setTimeout(r, 15));
        const res = (status) => new Response(JSON.stringify({ error: 'e' + status }), { status });
        if (/scan/.test(url)) { if (k.fail > 0) { k.fail--; return res(503); } if (k.confirmed || k.reject) return res(409); k.scans++; k.log.push('Q'); return res(200); }
        k.log.push(/confirm-all/.test(url) ? 'CHOT' : 'XN'); k.confirmed = true; return res(200);
      };
    }, opt);
    const addScans = (n) => page.evaluate(async (c) => { for (let i = 0; i < c; i++) await queueKkScanOffline({ clientScanId: 'xn' + i + Math.random(), mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: 41, maHang: 'SP' + i, qty: 1 }, 'A4'); }, n);
    const syncBoth = () => page.evaluate(async () => { trySyncPendingKkScans(); trySyncPendingKkConfirms(); await new Promise(r => setTimeout(r, 350)); });
    const kkState = () => page.evaluate(() => [__kk.log.join(''), kkOfflinePendingScans.length, kkOfflinePendingConfirms.length].join('|'));
    await run.run('v32.89: quét 4 mã rồi Xác Nhận lúc mất mạng, có mạng lại thì đủ 4 lượt quét tới trước, Xác Nhận tới sau', async () => {
      await as(B); await kkServer({}); await addScans(4);
      await page.evaluate(() => queueKkConfirmOffline('KIEMDEM', 41, 1, 'confirm', null, 'A4', false));
      await syncBoth(); assertEqual(await kkState(), 'QQQQXN|0|0');
    });
    await run.run('v32.89: máy chủ bận (503) giữa chừng thì Xác Nhận cũng chờ, không vượt lên trước', async () => {
      await kkServer({ fail: 1 }); await addScans(3);
      await page.evaluate(() => queueKkConfirmOffline('KIEMDEM', 41, 1, 'confirm', null, 'A4', false));
      await syncBoth(); assertEqual(await kkState(), '|3|1');
      await syncBoth(); assertEqual(await kkState(), 'QQQXN|0|0');
    });
    await run.run('v32.89: bấm Xác Nhận lúc có mạng mà còn lượt quét chờ: gửi quét trước; không gửi được thì Xác Nhận đứng đợi và nói rõ lý do', async () => {
      const go = () => page.evaluate(async () => { kkConfirmSessionId = 1; const l = loadKkConfirmTab; loadKkConfirmTab = async () => {}; await confirmKkShelf(41); loadKkConfirmTab = l; });
      await kkServer({}); await addScans(2); await go(); assertEqual(await kkState(), 'QQXN|0|0');
      await page.evaluate(() => { window.confirm = () => false; }); await kkServer({ reject: true }); await addScans(2); await go(); await syncBoth();
      assertEqual(await kkState(), '|2|1', 'lượt quét bị từ chối thì chưa Xác Nhận');
      const text = await page.evaluate(() => kkPendingConfirmText('KIEMDEM', getKkPendingConfirm('KIEMDEM', 41)));
      assert(text.includes('chờ 2 lượt quét') && text.includes('2 lượt bị từ chối'), text);
      await page.evaluate(() => { __kk.reject = false; }); await syncBoth(); assertEqual(await kkState(), 'QQXN|0|0');
    });
    await run.run('v32.89: quầy khác hoặc việc khác còn lượt chờ thì không giữ Xác Nhận của quầy này; Gỡ Xác Nhận không phải đợi', async () => {
      await kkServer({ reject: true });
      const r = await page.evaluate(async () => {
        await queueKkScanOffline({ clientScanId: 'k-khac', mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: 42, maHang: 'S', qty: 1 }, 'A5');
        await queueKkScanOffline({ clientScanId: 'k-soat', mode: 'KIEM_SOAT', sessionId: 1, shelfLocationId: 41, maHang: 'S', qty: 1 }, 'A4');
        const n = [kkUnsentScansOf('KIEMDEM', 41, 1).length, kkUnsentScansOf('KIEMSOAT', 41, 1).length, kkUnsentScansOf('KIEMDEM', 41, 2).length];
        await queueKkConfirmOffline('KIEMDEM', 41, 1, 'confirm', null, 'A4', false); await trySyncPendingKkConfirms();
        return [...n, __kk.log.join(''), kkOfflinePendingConfirms.length].join();
      });
      assertEqual(r, '0,1,0,XN,0');
    });
    await run.run('v32.89: chốt kỳ bị chặn khi còn lượt chưa gửi; lượt bị từ chối thì liệt kê và hỏi; đổi kỳ giữa chừng thì không chốt nhầm kỳ', async () => {
      const r = await page.evaluate(async () => {
        const al = [], cf = []; let answer = false; const a = window.alert, en = enterKkConfirmTab;
        window.alert = m => al.push(m); window.confirm = m => { cf.push(m); return answer; }; enterKkConfirmTab = async () => {}; kkConfirmSessionId = 1;
        const out = [], chot = () => __kk.log.filter(x => x === 'CHOT').length;
        __kk.reject = false; __kk.fail = 99; await submitKkConfirmAll(); out.push(al.length, al[0].includes('2 lượt quét'), chot());
        __kk.fail = 0; __kk.reject = true; await submitKkConfirmAll(); out.push(cf.length, cf[0].includes('mã S, SL 1 (e409)'), chot());
        const p = submitKkConfirmAll(); kkConfirmSessionId = 7; answer = true; await p; out.push(cf.length, chot());
        kkConfirmSessionId = 1; await submitKkConfirmAll(); out.push(chot());
        for (const x of [...kkOfflinePendingScans]) await removeKkPendingScan(x.clientScanId);
        window.alert = a; enterKkConfirmTab = en; kkConfirmSessionId = null;
        return out.join();
      });
      assertEqual(r, '1,true,0,1,true,0,1,0,1');
    });
    await run.run('v32.89: quầy chỉ còn lượt bị từ chối thì hỏi, đồng ý là gửi Xác Nhận ngay', async () => {
      await kkServer({ reject: true }); await addScans(1);
      const r = await page.evaluate(async () => {
        const l = loadKkConfirmTab; loadKkConfirmTab = async () => {}; kkConfirmSessionId = 1; window.confirm = () => true;
        await confirmKkShelf(41); loadKkConfirmTab = l; return [__kk.log.join(''), kkOfflinePendingConfirms.length].join();
      });
      assertEqual(r, 'XN,0');
      await page.evaluate(async () => { for (const x of [...kkOfflinePendingScans]) await removeKkPendingScan(x.clientScanId); });
    });
    await run.run('v32.89: lượt quét trực tuyến còn treo thì Xác Nhận đứng đợi; gửi được hay rớt mạng đều giữ đúng thứ tự', async () => {
      const go = (drop) => page.evaluate(async (d) => {
        const f = window.fetch, l = loadKkConfirmTab, c = loadKkScanCounts; loadKkConfirmTab = loadKkScanCounts = async () => {}; kkConfirmSessionId = 1;
        let release; const gate = new Promise(r => { release = r; }); let first = true;
        window.fetch = async (u, o) => { if (first && /counts\/scan/.test(String(u))) { first = false; await gate; if (d) throw new TypeError('rớt mạng'); } return f(u, o); };
        const st = kkScanState.KIEMDEM; Object.assign(st, { session: { id: 1 }, selectedShelfId: 41, shelves: [{ id: 41, code: 'A4', name: 'A4' }], counts: [] });
        const cfg = KK_SCAN_TAB_CONFIG.KIEMDEM, rs = resolveKkScanItemFromCode; resolveKkScanItemFromCode = () => ({ maHang: 'S', maVach: 'S', tenHang: 'S' });
        document.getElementById(cfg.prefix + 'BarcodeInput').value = 'S'; document.getElementById(cfg.prefix + 'QtyInput').value = '1';
        const p = submitKkScan('KIEMDEM'); await new Promise(r => setTimeout(r, 60));
        await confirmKkShelf(41); const held = [__kk.log.join(''), kkOfflinePendingConfirms.length].join();
        release(); await p; await new Promise(r => setTimeout(r, 100));
        await trySyncPendingKkScans(); await new Promise(r => setTimeout(r, 100));
        window.fetch = f; loadKkConfirmTab = l; loadKkScanCounts = c; resolveKkScanItemFromCode = rs; Object.assign(st, { session: null, selectedShelfId: null });
        return [held, __kk.log.join(''), kkOfflinePendingScans.length, kkOfflinePendingConfirms.length, kkScansSendingNow.length].join('|');
      }, drop);
      await kkServer({}); assertEqual(await go(false), ',1|QXN|0|0|0');
      await kkServer({}); assertEqual(await go(true), ',1|QXN|0|0|0');
    });
    await run.run('v32.89: xác nhận hàng loạt chỉ gửi lại hàng đợi một lần; danh sách ⏳ tự đổi khi lượt bị từ chối và khi gửi xong (cả Gom Mã); lý do lỗi được escape', async () => {
      await kkServer({ reject: true });
      const r = await page.evaluate(async () => {
        const f = window.fetch; let n = 0; window.fetch = (u, o) => { if (/counts\/scan/.test(String(u))) n++; return f(u, o); };
        for (const s of [51, 52, 53]) await queueKkScanOffline({ clientScanId: 'bk' + s, mode: 'KIEM_DEM', sessionId: 1, shelfLocationId: s, maHang: 'S', qty: 1 }, 'B' + s);
        const l = loadKkConfirmTab, g = loadKkConfirmGomMaTab; let gm = 0; loadKkConfirmTab = async () => {}; loadKkConfirmGomMaTab = async () => { gm++; }; window.confirm = () => true;
        kkConfirmSessionId = 1; kkConfirmConfirmations = []; kkConfirmSelected.KIEMDEM = new Set([51, 52, 53]);
        await bulkConfirmKkShelves('KIEMDEM'); const bulk = [n, kkOfflinePendingConfirms.length, __kk.log.length].join();
        kkConfirmCounts = [{ shelfLocationId: 51, slKiemDem: 1 }]; kkOfflinePendingScans.forEach(p => { p.lastError = null; }); renderKkConfirmShelfList();
        const box = document.getElementById('kkConfirmShelfListBody'); const before = box.textContent.includes('bị từ chối');
        await trySyncPendingKkScans(); const after = box.textContent.includes('1 lượt bị từ chối');
        for (const x of [...kkOfflinePendingScans]) await removeKkPendingScan(x.clientScanId);
        for (const x of [...kkOfflinePendingConfirms]) await removeKkPendingConfirm(x.key);
        kkConfirmGomMaSessionId = 2; __kk.reject = false; await queueKkConfirmOffline('GOMMA', 51, 2, 'confirm', null, 'B51', false); await trySyncPendingKkConfirms();
        const esc = kkPendingConfirmText('KIEMDEM', { action: 'confirm', shelfLocationId: 99, sessionId: 1, lastError: '<b>x' }).includes('&lt;b&gt;x');
        window.fetch = window.__realFetch; loadKkConfirmTab = l; loadKkConfirmGomMaTab = g; kkConfirmSessionId = kkConfirmGomMaSessionId = null; kkConfirmCounts = [];
        return [bulk, before, after, gm, esc].join('|');
      });
      assertEqual(r, '3,3,0|false|true|1|true');
    });
    await run.run('v32.89: danh sách Xác Nhận tự vẽ lại thì dấu tick vẫn đúng với quầy đang chọn (cả 3 loại)', async () => {
      await kkServer({ reject: true });
      const r = await page.evaluate(async () => {
        const out = [], ticked = id => [...document.querySelectorAll('#' + id + ' input[data-shelf-id]')].filter(x => x.checked).map(x => x.dataset.shelfId).join('+');
        kkConfirmConfirmations = []; kkConfirmSoatConfirmations = []; kkConfirmGomMaConfirmations = [];
        kkConfirmCounts = [10, 11, 12].map(s => ({ shelfLocationId: s, slKiemDem: 1, slKiemSoat: 1 })); kkConfirmGomMaCounts = [10, 11, 12].map(s => ({ shelfLocationId: s, slGomMa: 1 }));
        for (const k of ['KIEMDEM', 'KIEMSOAT', 'GOMMA']) { kkConfirmSelected[k] = new Set(); toggleKkConfirmSelect(k, '10'); toggleKkConfirmSelect(k, '11'); }
        await queueKkScanOffline({ clientScanId: 'tick', mode: 'KIEM_DEM', sessionId: 9, shelfLocationId: 77, maHang: 'S', qty: 1 }, 'X');
        await trySyncPendingKkScans(); await trySyncPendingKkScans();
        out.push(ticked('kkConfirmShelfListBody'), ticked('kkConfirmSoatShelfListBody'), ticked('kkConfirmGomMaShelfListBody'));
        document.querySelector('#kkConfirmShelfListBody input[data-shelf-id="10"]').click();
        out.push([...kkConfirmSelected.KIEMDEM].join('+'), ticked('kkConfirmShelfListBody'));
        await removeKkPendingScan('tick'); for (const k of Object.keys(kkConfirmSelected)) kkConfirmSelected[k] = new Set();
        kkConfirmCounts = []; kkConfirmGomMaCounts = []; window.fetch = window.__realFetch;
        return out.join();
      });
      assertEqual(r, '10+11,10+11,10+11,11,11');
    });
    await run.run('Ghi Nhận bị máy chủ từ chối: hiện lý do và xoá được khỏi hàng đợi', async () => {
      await as(B);
      const r = await page.evaluate(async () => {
        const f = window.fetch; window.fetch = (u, o) => (String(u).includes('records/upsert') ? Promise.resolve(new Response(JSON.stringify({ error: 'Quầy kệ không thuộc siêu thị' }), { status: 400 })) : f(u, o));
        await queueShelfRecordOffline({ clientRecordId: 'r2', shelfLocationId: 1, productName: 'Táo', quantity: 1 }, null, null);
        await trySyncPendingShelfRecords(); window.fetch = f;
        const html = document.getElementById('vhShelfRecordRecentBody').textContent;
        window.confirm = () => true; await removeShelfPendingRecordFromUI('r2'); await ensureShelfOfflineReady();
        return [html.includes('Bị từ chối: Quầy kệ không thuộc siêu thị'), shelfOfflinePendingCache.length];
      });
      assertEqual(r.join(), 'true,0');
    });
    await run.run('A đăng nhập lại: tự gửi đủ 3 lượt, hàng đợi trống, hết dòng báo', async () => {
      const r = await as(A);
      assertEqual(r.sent, 3); assertEqual(r.mine, '0,0,0'); assertEqual(r.note, '');
      assertEqual((await as(B)).note, '');
    });
    await run.run('Lượt cũ chưa ghi tên: cùng siêu thị thì vẫn gửi; lượt của người khác quá 30 ngày thì dọn', async () => {
      await page.evaluate(async () => {
        const db = await openShelfOfflineDb();
        const put = (r) => shelfOfflineTx(db, 'kkPendingScans', 'readwrite', s => s.put(r));
        await put({ clientScanId: 'cu', mode: 'KIEM_DEM', maHang: 'SP1', qty: 1, queuedAt: new Date().toISOString() });
        await put({ clientScanId: 'qua-han', username: 'nva', mode: 'KIEM_DEM', maHang: 'SP1', qty: 1, queuedAt: new Date(Date.now() - 31 * 86400000).toISOString() });
      });
      const r = await as(B);
      assertEqual(r.sent, 1); assertEqual(r.note, '');
    });
    await run.run('Máy không lưu được (IndexedDB lỗi): báo nhập lại, không báo nhầm là đã giữ', async () => {
      const r = await page.evaluate(async () => {
        const p = shelfOfflineDbPromise; shelfOfflineDbPromise = Promise.reject(new Error('đầy')); shelfOfflineDbPromise.catch(() => {});
        const saved = await queueKkScanOffline({ clientScanId: 's9', maHang: 'SP1', qty: 1 }, '');
        shelfOfflineDbPromise = p; kkOfflinePendingScans = [];
        return [saved, offlineKeptMessage(saved, 'X'), offlineKeptMessage(true, 'X')];
      });
      assertEqual(r[0], false); assert(r[1].includes('KHÔNG giữ được')); assert(r[2].includes('KHÔNG cần nhập lại'));
    });
  } finally { await browser.close(); server.close(); }
  run.summary();
  process.exit(process.exitCode || 0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
