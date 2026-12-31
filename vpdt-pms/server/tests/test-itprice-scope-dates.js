// server/tests/test-itprice-scope-dates.js
//
// Đợt 9/2026 — thêm 3 trường THÔNG TIN (đã xác nhận với người dùng: không giới hạn ai xem/không có xử
// lý tự động nào theo ngày, chỉ để đội Hỗ Trợ IT tự biết mà xử lý) vào form "Phê Duyệt Giá" (Bán Lẻ +
// Bán Buôn dùng CHUNG form, xem module-itsupport-price.js):
//   - "Siêu thị áp dụng": mặc định "Toàn bộ" (mode=ALL), chọn "Khác" (mode=OTHER) bắt buộc >=1 siêu thị
//     hợp lệ (đối chiếu appData.stores — danh mục siêu thị thật).
//   - "Ngày áp dụng" (effectiveDate): luôn bắt buộc, đúng khuôn YYYY-MM-DD.
//   - "Ngày hết hiệu lực": mặc định "Vĩnh viễn" (expiryMode=PERMANENT), chọn "Khác" bắt buộc nhập ngày
//     thật và phải >= effectiveDate.
// Gọi THẲNG validateAndPrepareCreate('itPriceApprovals', ...) — hàm thuần, không đọc DB (lib/createValidation.js).
//
// Chạy: node server/tests/test-itprice-scope-dates.js
'use strict';
const { createRunner, assertEqual } = require('./testHarness');
const { validateAndPrepareCreate } = require('../lib/createValidation');

const DEPT = 'Kinh Doanh';
const GOOD_URL = '/uploads/1717171717171-0123456789abcdef.pdf';
const PRICE_ITEMS = [{ values: { c0: 'Mặt hàng A', c1: '15000' } }];
const IT_USER = { username: 'it1', name: 'Người Đề Xuất Giá', dept: DEPT, perms: { itPriceProposeCreateWholesale: true, itPriceProposeCreateRetail: true } };
const APP_DATA = {
  formTemplates: {}, stores: ['Siêu thị A', 'Siêu thị B', 'Siêu thị C'], priceZones: ['Miền Bắc', 'Miền Trung', 'Miền Nam'],
  nganhHangCatalog: [{ id: 1, code: 'NH-TEST', name: 'Ngành Hàng Test', dept: '' }]
};

const basePayload = (over) => ({
  dept: DEPT, reason: 'Áp giá đợt 9', priceType: 'RETAIL', effectiveDate: '2026-09-01', priceZone: 'Miền Bắc',
  files: [{ fileUrl: GOOD_URL, fileName: 'bang-gia.xlsx', items: PRICE_ITEMS, columnLabels: [] }],
  nganhHang: ['NH-TEST'],
  ...over
});

function expectHttpError(fn, status, messagePart) {
  let thrown = null;
  try { fn(); } catch (err) { thrown = err; }
  if (!thrown) throw new Error(`Đáng lẽ phải ném lỗi (${status}) nhưng chạy thành công`);
  if (thrown.status !== status) throw new Error(`Sai mã lỗi: mong ${status}, thực tế ${thrown.status} (${thrown.message})`);
  if (messagePart && !String(thrown.message).includes(messagePart)) {
    throw new Error(`Sai nội dung lỗi: mong chứa "${messagePart}", thực tế "${thrown.message}"`);
  }
}

async function main() {
  const run = createRunner();

  await run.run('Siêu thị áp dụng: không gửi storeScope -> mặc định ALL, stores=[]', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals', basePayload({}), IT_USER, [], APP_DATA);
    assertEqual(rec.storeScope.mode, 'ALL', 'mặc định phải là ALL');
    assertEqual(rec.storeScope.stores.length, 0, 'ALL thì không cần danh sách siêu thị');
  });

  await run.run('Siêu thị áp dụng: mode=OTHER nhưng không chọn siêu thị nào -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ storeScope: { mode: 'OTHER', stores: [] } }), IT_USER, [], APP_DATA),
      400, 'Vui lòng chọn ít nhất 1 siêu thị');
  });

  await run.run('Siêu thị áp dụng: mode=OTHER với siêu thị KHÔNG có thật trong danh mục -> bị lọc bỏ, còn lại rỗng -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ storeScope: { mode: 'OTHER', stores: ['Siêu thị Giả Mạo'] } }), IT_USER, [], APP_DATA),
      400, 'Vui lòng chọn ít nhất 1 siêu thị');
  });

  await run.run('Siêu thị áp dụng: mode=OTHER với 2 siêu thị hợp lệ (+ 1 trùng lặp) -> giữ đúng 2, khử trùng lặp', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ storeScope: { mode: 'OTHER', stores: ['Siêu thị A', 'Siêu thị B', 'Siêu thị A'] } }),
      IT_USER, [], APP_DATA);
    assertEqual(rec.storeScope.mode, 'OTHER', 'phải giữ đúng mode OTHER');
    assertEqual(JSON.stringify([...rec.storeScope.stores].sort()), JSON.stringify(['Siêu thị A', 'Siêu thị B']), 'phải khử trùng lặp, chỉ giữ 2 siêu thị hợp lệ');
  });

  await run.run('Ngày áp dụng: thiếu effectiveDate -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ effectiveDate: '' }), IT_USER, [], APP_DATA), 400, 'Ngày Áp Dụng');
  });

  await run.run('Ngày áp dụng: sai định dạng -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ effectiveDate: '01/09/2026' }), IT_USER, [], APP_DATA), 400, 'Ngày Áp Dụng');
  });

  await run.run('Ngày hết hiệu lực: không gửi gì -> mặc định PERMANENT (Vĩnh viễn), expiryDate=null', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals', basePayload({}), IT_USER, [], APP_DATA);
    assertEqual(rec.expiryMode, 'PERMANENT', 'mặc định phải là Vĩnh viễn');
    assertEqual(rec.expiryDate, null, 'Vĩnh viễn thì không có ngày hết hiệu lực');
  });

  await run.run('Ngày hết hiệu lực: expiryMode=OTHER nhưng thiếu expiryDate -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ expiryMode: 'OTHER' }), IT_USER, [], APP_DATA), 400, 'Ngày Hết Hiệu Lực');
  });

  await run.run('Ngày hết hiệu lực: expiryDate SỚM HƠN effectiveDate -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ effectiveDate: '2026-09-10', expiryMode: 'OTHER', expiryDate: '2026-09-01' }), IT_USER, [], APP_DATA),
      400, 'Ngày Hết Hiệu Lực phải từ Ngày Áp Dụng trở đi');
  });

  await run.run('Ngày hết hiệu lực: expiryDate ĐÚNG bằng effectiveDate -> hợp lệ (biên đúng, không bị chặn oan)', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ effectiveDate: '2026-09-10', expiryMode: 'OTHER', expiryDate: '2026-09-10' }), IT_USER, [], APP_DATA);
    assertEqual(rec.expiryDate, '2026-09-10', 'phải chấp nhận đúng bằng effectiveDate');
  });

  await run.run('Ngày hết hiệu lực: expiryDate SAU effectiveDate -> hợp lệ bình thường', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ expiryMode: 'OTHER', expiryDate: '2026-12-31' }), IT_USER, [], APP_DATA);
    assertEqual(rec.expiryMode, 'OTHER', 'phải giữ đúng mode OTHER');
    assertEqual(rec.expiryDate, '2026-12-31', 'phải giữ đúng ngày hết hiệu lực đã nhập');
  });

  await run.run('WHOLESALE + Siêu thị áp dụng + ngày hết hiệu lực đều hợp lệ cùng lúc (không cross-contaminate)', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({
        priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', wholesaleApplyUnit: 'Đại lý ABC',
        storeScope: { mode: 'OTHER', stores: ['Siêu thị C'] },
        expiryMode: 'OTHER', expiryDate: '2027-01-01'
      }), IT_USER, [], APP_DATA);
    assertEqual(rec.priceTier, 'MARGIN_LT5', 'không bị field mới làm hỏng luồng Bán Buôn cũ');
    assertEqual(rec.storeScope.stores[0], 'Siêu thị C', 'store scope vẫn đúng');
    assertEqual(rec.expiryDate, '2027-01-01', 'expiry vẫn đúng');
  });

  // ===== Đợt sau (mục 2): Bán Buôn đổi tên "Siêu Thị Đề Xuất", KHÔNG có khái niệm "Toàn bộ" =====

  await run.run('WHOLESALE: không gửi storeScope gì cả -> server vẫn TỰ ÉP mode=OTHER (không phải ALL), thiếu siêu thị -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', wholesaleApplyUnit: 'Đại lý ABC' }), IT_USER, [], APP_DATA),
      400, 'Vui lòng chọn ít nhất 1 siêu thị/cửa hàng hợp lệ đề xuất');
  });

  await run.run('WHOLESALE: request tự soạn CỐ TÌNH gửi storeScope.mode="ALL" -> server KHÔNG tin, vẫn ép OTHER + bắt buộc chọn siêu thị -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', wholesaleApplyUnit: 'Đại lý ABC', storeScope: { mode: 'ALL', stores: [] } }), IT_USER, [], APP_DATA),
      400, 'Vui lòng chọn ít nhất 1 siêu thị/cửa hàng hợp lệ đề xuất');
  });

  await run.run('WHOLESALE: chọn đúng 1 siêu thị hợp lệ -> thành công, storeScope.mode LUÔN là OTHER (không phải ALL dù client có gửi ALL kèm theo)', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', wholesaleApplyUnit: 'Đại lý ABC', storeScope: { mode: 'ALL', stores: ['Siêu thị A'] } }),
      IT_USER, [], APP_DATA);
    assertEqual(rec.storeScope.mode, 'OTHER', 'Bán Buôn không có khái niệm ALL, server luôn ép về OTHER');
    assertEqual(rec.storeScope.stores[0], 'Siêu thị A', 'vẫn giữ đúng siêu thị đã chọn');
  });

  await run.run('RETAIL vẫn giữ nguyên khái niệm "Toàn bộ" như cũ (không bị ảnh hưởng bởi thay đổi riêng cho WHOLESALE)', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals', basePayload({}), IT_USER, [], APP_DATA);
    assertEqual(rec.storeScope.mode, 'ALL', 'RETAIL mặc định vẫn là ALL, không bị ép OTHER như WHOLESALE');
  });

  // ===== Đợt sau (mục "Đơn Vị Áp Dụng Giá Bán Buôn"): trường mới, nhập tay tự do, bắt buộc riêng cho
  // WHOLESALE, KHÔNG áp dụng cho RETAIL (khác payload.dept — đơn vị NỘI BỘ tạo đề xuất) =====

  await run.run('WHOLESALE: thiếu wholesaleApplyUnit -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', storeScope: { mode: 'OTHER', stores: ['Siêu thị A'] } }), IT_USER, [], APP_DATA),
      400, 'Vui lòng nhập Đơn Vị Áp Dụng Giá Bán Buôn');
  });

  await run.run('WHOLESALE: wholesaleApplyUnit chỉ toàn khoảng trắng -> 400 (coi như rỗng)', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', wholesaleApplyUnit: '   ', storeScope: { mode: 'OTHER', stores: ['Siêu thị A'] } }), IT_USER, [], APP_DATA),
      400, 'Vui lòng nhập Đơn Vị Áp Dụng Giá Bán Buôn');
  });

  await run.run('WHOLESALE: có wholesaleApplyUnit hợp lệ -> thành công, giữ đúng giá trị đã trim', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', wholesaleApplyUnit: '  Công ty TNHH ABC  ', storeScope: { mode: 'OTHER', stores: ['Siêu thị A'] } }),
      IT_USER, [], APP_DATA);
    assertEqual(rec.wholesaleApplyUnit, 'Công ty TNHH ABC', 'phải trim khoảng trắng thừa');
  });

  await run.run('RETAIL: wholesaleApplyUnit LUÔN bị ép về null (không tin giá trị lạ client tự gửi kèm)', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ wholesaleApplyUnit: 'Không nên áp dụng ở đây' }), IT_USER, [], APP_DATA);
    assertEqual(rec.wholesaleApplyUnit, null, 'RETAIL không dùng field này, phải null hoá');
  });

  // ===================== "Vùng Giá Áp Dụng" (priceZone, đợt sau) — CHỈ áp dụng cho RETAIL, đối xứng
  // wholesaleApplyUnit (CHỈ áp dụng cho WHOLESALE) nhưng khác ở chỗ phải khớp đúng 1 giá trị trong danh
  // mục hệ thống appData.priceZones (KHÔNG phải nhập tay tự do như wholesaleApplyUnit). KHÔNG BẮT BUỘC
  // (đợt 9/2026, theo yêu cầu người dùng) — bỏ trống vẫn tạo được, chỉ validate khi CÓ chọn. =====================
  await run.run('RETAIL: thiếu priceZone -> vẫn thành công (không bắt buộc), giữ null', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceZone: undefined }), IT_USER, [], APP_DATA);
    assertEqual(rec.priceZone, null, 'không chọn vùng giá vẫn phải tạo được, priceZone = null');
  });

  await run.run('RETAIL: priceZone chỉ toàn khoảng trắng -> coi như rỗng, vẫn thành công (giữ null)', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceZone: '   ' }), IT_USER, [], APP_DATA);
    assertEqual(rec.priceZone, null, 'khoảng trắng coi như chưa chọn, priceZone = null');
  });

  await run.run('RETAIL: priceZone KHÔNG có thật trong danh mục (tự soạn request/DevTools sửa tay) -> 400', async () => {
    expectHttpError(() => validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceZone: 'Vùng Giả Mạo' }), IT_USER, [], APP_DATA),
      400, 'Vui lòng chọn đúng Vùng Giá Áp Dụng');
  });

  await run.run('RETAIL: priceZone hợp lệ (đúng danh mục) -> thành công, giữ đúng giá trị', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceZone: 'Miền Trung' }), IT_USER, [], APP_DATA);
    assertEqual(rec.priceZone, 'Miền Trung', 'phải giữ đúng vùng giá đã chọn');
  });

  await run.run('WHOLESALE: priceZone LUÔN bị ép về null (không tin giá trị lạ client tự gửi kèm, RETAIL mới dùng field này)', async () => {
    const rec = validateAndPrepareCreate('itPriceApprovals',
      basePayload({ priceType: 'WHOLESALE', priceTier: 'MARGIN_LT5', wholesaleApplyUnit: 'Đại lý ABC', storeScope: { mode: 'OTHER', stores: ['Siêu thị A'] }, priceZone: 'Miền Bắc' }),
      IT_USER, [], APP_DATA);
    assertEqual(rec.priceZone, null, 'WHOLESALE không dùng field này, phải null hoá');
  });

  run.summary();
}

main().then(() => process.exit(process.exitCode || 0)).catch(err => { console.error(err); process.exit(1); });
