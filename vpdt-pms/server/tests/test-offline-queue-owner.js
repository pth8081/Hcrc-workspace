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
      assertEqual(r.join(), '2,0,0,2,2,0');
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
