# HƯỚNG DẪN NGHIỆP VỤ — HCRC WORKSPACE (VPDT)

Mô tả nghiệp vụ + hướng dẫn sử dụng/cấu hình các tính năng nghiệp vụ, API, báo
cáo của ứng dụng. Đây là tài liệu **sống** — theo quy ước ở `CLAUDE.md`, bất kỳ
thay đổi nghiệp vụ nào (module mới, luồng phê duyệt mới, cấu hình API/báo cáo
mới...) đều phải cập nhật vào file này.

> Tài liệu triển khai (cài đặt server, SQL Server, PM2, Nginx...) nằm ở
> [`Huong-dan-trien-khai-PM2.md`](./Huong-dan-trien-khai-PM2.md) (chỉ PM2,
> mạng nội bộ) hoặc
> [`Huong-dan-trien-khai-PM2-Nginx.md`](./Huong-dan-trien-khai-PM2-Nginx.md)
> (PM2 + Nginx + HTTPS, khuyến nghị production) — không lặp lại ở đây.

**Cách đọc tài liệu này**: được sắp theo đúng trình tự 1 nhân viên mới sẽ gặp
hệ thống — dùng chung trước (mục 1-3), rồi tới từng nhóm module theo tần suất
dùng (mục 4: hằng ngày → tự phục vụ → tài chính → vận hành → nhân sự → báo cáo
định kỳ), cuối cùng là các màn chỉ admin cần (mục 5-7). Mỗi module/tab/sub-tab
đều có ghi rõ **vai trò** (dùng để làm gì, ai dùng) ngay ở câu mở đầu.

### Mục lục

- [1. Tổng quan](#1-tổng-quan)
- [2. Nền Tảng Dùng Chung (Mọi Người, Mọi Ngày)](#2-nền-tảng-dùng-chung-mọi-người-mọi-ngày)
- [3. Mô hình quy trình phê duyệt chung](#3-mô-hình-quy-trình-phê-duyệt-chung)
- [4. Danh sách module nghiệp vụ theo nhóm](#4-danh-sách-module-nghiệp-vụ-theo-nhóm)
- [5. Báo Cáo (Reports — dashboard tổng hợp)](#5-báo-cáo-reports--dashboard-tổng-hợp)
- [6. Phân quyền (permission model)](#6-phân-quyền-permission-model)
- [7. Hệ Thống / Quản Trị](#7-hệ-thống--quản-trị)

---

## 1. Tổng quan

**HCRC Workspace** (tên nội bộ trước đây: VPDT — Văn Phòng Điện Tử) là hệ
thống quản lý nghiệp vụ/văn bản nội bộ dùng chung cho toàn công ty — mọi nhân
viên dùng để trình/duyệt văn bản, đăng ký xe/phòng họp/văn phòng phẩm, quản lý
hợp đồng/giấy phép, báo cáo công việc, tra cứu chính sách nhân sự...; admin/
quản lý dùng để cấu hình quy trình phê duyệt, phân quyền, báo cáo tổng hợp và
theo dõi toàn bộ hoạt động qua Nhật ký hệ thống.

**Kiến trúc tóm tắt** (chi tiết triển khai xem `Huong-dan-trien-khai-PM2.md`/
`Huong-dan-trien-khai-PM2-Nginx.md`):
backend Node.js/Express phục vụ luôn cả frontend tĩnh (`public/`, cùng
domain — không cần cấu hình CORS trong vận hành thông thường), dữ liệu lưu SQL
Server (SQL Server) — phần lớn dữ liệu cấu hình (người dùng, phân quyền, quy
trình mẫu...) gộp trong bảng `dbo.AppData` theo dạng 1 collection/1 dòng JSON,
còn dữ liệu nghiệp vụ phát sinh nhiều (Tài liệu, Văn bản trình, Công việc, Nhật
ký hệ thống...) đã tách sang bảng riêng khoá theo từng dòng — từ 12/2026 nhóm
này có thêm toàn bộ nghiệp vụ "📋 Kiểm Kê" + "Kiểm Soát Hàng Hóa" (Gom Mã/Kiểm
Đếm/Kiểm Soát, Kỳ Kiểm Kê, Cấu Hình Người Dùng/Quầy Kệ, Ghi Nhận Trên Kệ...),
tách khỏi `dbo.AppData` đúng vì đây là 2 nghiệp vụ nhiều người thao tác ĐỒNG
THỜI nhất trong hệ thống (mỗi siêu thị vài chục người kiểm kê cùng lúc) — khoá
theo từng dòng/khoá tổng hợp hẹp giúp các lượt quét của người khác nhau/quầy
kệ khác nhau không còn phải chờ nhau như khi còn gộp chung 1 dòng AppData.
Xác thực bằng
phiên đăng nhập JWT ký ở server (cookie `httpOnly`), server tự kiểm tra lại
quyền trên **mỗi request** chứ không chỉ tin giao diện ẩn/hiện nút. Production
chạy PM2 **cluster mode** (nhiều tiến trình Node tận dụng hết CPU máy chủ) —
ứng dụng thiết kế stateless giữa các request nên chạy nhiều tiến trình song
song an toàn.

**1 tài khoản = 1 phiên đăng nhập (10/2026, cập nhật 11/2026 thêm bước xác
nhận)**: mỗi lần đăng nhập thành công (đăng nhập thường, hoặc hoàn tất bước
xác thực 2 lớp/vân tay-Face ID) server tăng thêm 1 số đếm phiên
(`sessionVersion`) lưu kèm tài khoản đó và ký số này vào token JWT vừa cấp.
Mọi token cũ (phiên đăng nhập trước đó, trên máy/trình duyệt khác) mang số
đếm cũ hơn sẽ bị server từ chối ở request tiếp theo (đẩy về màn đăng nhập) —
nói cách khác, đăng nhập lần MỚI NHẤT sẽ tự động "đá" các phiên đăng nhập CŨ
HƠN của cùng tài khoản đó, không giới hạn số thiết bị đăng nhập CÙNG LÚC theo
kiểu chặn cứng mà theo kiểu "chỉ phiên gần nhất còn hiệu lực". Riêng bước 1
của xác thực 2 lớp (gõ đúng mật khẩu nhưng CHƯA hoàn tất mã OTP) không tính
là "đăng nhập thành công" nên KHÔNG đá phiên khác — tránh tình huống ai đó gõ
đúng mật khẩu ở máy khác rồi bỏ dở (quên/sai OTP) lại vô tình đăng xuất phiên
đang dùng thật.

**LỖI ĐÃ VÁ (11/2026, nhiều người dùng báo "login xong bị đăng xuất ngay, lặp
vài lần trong 1 phút")**: trước đây việc "đá" phiên cũ xảy ra NGAY, không báo
trước — người dùng mở tài khoản ở ≥2 thiết bị/tab cùng lúc (máy tính + điện
thoại, hoặc quên 1 tab cũ) sẽ bị đá qua lại liên tục mỗi khi đăng nhập lại ở
1 bên. Từ nay, nếu lượt đăng nhập trước đó CÒN ĐỦ GẦN (token cũ CÓ THỂ còn
hiệu lực), hệ thống hiện hộp thoại hỏi xác nhận trước: "⚠️ Tài khoản này có
thể đang đăng nhập ở nơi khác... Tiếp tục đăng nhập ở đây sẽ ĐĂNG XUẤT phiên
đó ngay. Bạn có muốn tiếp tục?" — bấm "Huỷ" thì KHÔNG đăng nhập, phiên cũ vẫn
nguyên; bấm "Tiếp tục" thì phiên cũ vẫn bị đá THẬT như trước (không có cách
nào lách qua bước xác nhận để giữ cả 2 phiên cùng sống). Lượt đăng nhập bình
thường (không có phiên nào khác đủ gần để lo) không bị hỏi gì cả, kể cả sau
khi vừa đăng xuất chủ động.

**Số phiên đăng nhập đồng thời tối đa theo từng tài khoản (11/2026)**: mặc
định vẫn đúng "1 tài khoản = 1 phiên" như trên — nhưng admin có thể TĂNG
riêng cho TỪNG tài khoản (ô "🔐 Số Phiên Đăng Nhập Đồng Thời Tối Đa" trong
form Sửa Người Dùng, Hệ Thống → Quản Trị → Quản Lý Người Dùng, giá trị 1-20)
để tài khoản đó được đăng nhập đồng thời trên nhiều máy/thiết bị (VD máy pha
chế dùng chung ở siêu thị, tài khoản IT cần mở song song điện thoại + máy
tính). Cơ chế: thay vì 1 số đếm phiên (`sessionVersion`) duy nhất cho MỌI
đăng nhập, mỗi tài khoản giờ có 1 DANH SÁCH phiên đang được phép
(`activeSessions`, giới hạn đúng số đã cấp) — đăng nhập khi danh sách còn
chỗ trống thì KHÔNG hỏi gì, cấp phiên mới luôn; đăng nhập khi đã đầy mới hỏi
xác nhận rồi đá ĐÚNG phiên cũ nhất (không đá cả loạt). Đăng xuất 1 máy chỉ
mất hiệu lực đúng máy đó, các máy khác không bị ảnh hưởng — khác "1 tài
khoản = 1 phiên" (đăng xuất khi đó mất hiệu lực toàn bộ, vì chỉ có 1 phiên).
Riêng đổi mật khẩu/PIN/gỡ xác thực 2 lớp (TOTP)/gỡ vân tay-Face ID vẫn LUÔN
đá TOÀN BỘ phiên đang mở của tài khoản đó ngay lập tức (`sessionVersion`
vẫn giữ vai trò này, không phân biệt đang cho phép bao nhiêu phiên đồng
thời) — đúng ý "đổi mật khẩu phải chắc chắn đăng xuất mọi nơi khác".

```
[Nhân viên / Quản lý / Admin — trình duyệt]
        │  HTTPS (JWT cookie httpOnly)
        ▼
[Node.js/Express — PM2 cluster] ──── phục vụ luôn giao diện (public/) + API
        │
        ▼
[SQL Server] — dbo.AppData (cấu hình) + dbo.SystemLogs/Tasks/Docs/Contracts/... (hồ sơ nghiệp vụ, mỗi collection 1 bảng riêng)
```

**Ai dùng gì**:
- **Mọi nhân viên** — Trang chủ, Hộp Thư Phê Duyệt, Hồ Sơ Cá Nhân/Bảo Mật
  Thiết Bị (mục 2) đều mở sẵn cho mọi tài khoản; Tài Liệu, Văn Bản Trình, Công
  Việc, Truyền Thông Nội Bộ, Hỗ Trợ IT (ticket), đăng ký Xe/Phòng Họp/VPP cũng
  mở sẵn (admin có thể tắt riêng từng module qua "0. Quyền Truy Cập Module",
  mục 6).
- **Trưởng phòng/người được gán quyền duyệt** — xử lý hồ sơ chờ duyệt của
  phòng/bước mình phụ trách qua Hộp Thư Phê Duyệt (mục 2), theo cơ chế chung ở
  mục 3.
- **Admin/Quản trị** — toàn bộ mục 6 và 7 dưới đây, cộng phần cấu hình quy
  trình duyệt ở mục 3.

---

## 2. Nền Tảng Dùng Chung (Mọi Người, Mọi Ngày)

4 mục dưới đây không phải "module nghiệp vụ" theo nghĩa tạo/duyệt hồ sơ — đây
là lớp hạ tầng mọi tài khoản đều chạm vào mỗi lần đăng nhập, nên đặt lên đầu
thay vì rải rác theo tên phòng ban như các module nghiệp vụ ở mục 4.

### 2.1. Trang chủ (Dashboard)

Màn hình đầu tiên sau khi đăng nhập — **vai trò**: cho biết ngay "có việc gì
đang chờ mình" mà không cần tự đi tìm ở từng module. Mỗi thẻ số liệu (VD "N hồ
sơ Tài Liệu chờ duyệt") chỉ hiện nếu người dùng có quyền liên quan **và** đang
thực sự có việc chờ (đếm bằng 0 thì thẻ tự ẩn) — dashboard tự cá nhân hoá theo
đúng quyền của từng người, không phải 1 màn tĩnh giống nhau cho mọi người.
Nút **"⚙️ Tuỳ chỉnh"** mở hộp cho tự ẩn/hiện từng thẻ theo ý thích riêng — lựa
chọn này lưu vào hồ sơ người dùng trên server (không phải chỉ lưu tạm trên máy)
nên đăng nhập ở máy khác vẫn giữ đúng tuỳ chỉnh đã chọn. Có thêm 1 khối tin tức
nổi bật (Nhịp Sống HCRC/Đào tạo...) nếu tài khoản có quyền vào Truyền Thông Nội
Bộ (mục 4.1).

### 2.2. Hộp Thư Phê Duyệt (✅ Phê Duyệt)

**Vai trò**: 1 nơi DUY NHẤT gom mọi hồ sơ đang chờ đúng người dùng hiện tại
duyệt, từ toàn bộ module có luồng phê duyệt — không phải chuyển qua từng
module để dò tìm hồ sơ cần xử lý. Đây là màn dùng hằng ngày của bất kỳ ai giữ
quyền "Người duyệt" (`canBeApprover`) ở bất kỳ module nào. Cơ chế hoạt động đầy
đủ (tự làm mới định kỳ, duyệt tại Hub tương đương duyệt tại module gốc...)
trình bày chi tiết ở mục 3.4 — mục này chỉ nêu **vai trò**: đây là nơi làm việc
chính của "người duyệt", còn mục 3 là cách admin *cấu hình* ai được vào vai đó.

**Người gửi/trình** (v29.7): mỗi dòng trong bảng hiện thêm 1 dòng nhỏ "Gửi:
\<tên\>" ngay dưới mã hồ sơ (cột "Mã") — cho biết ai đã tạo/gửi hồ sơ đó, giúp
người duyệt có đủ thông tin mà không cần mở vào từng hồ sơ mới biết.

### 2.3. Hồ Sơ Cá Nhân & Bảo Mật Thiết Bị (2FA)

Bấm avatar/tên ở góc màn hình mở **"⚙️ Cá Nhân Hóa & Cập Nhật Thông Tin"** —
nơi mỗi người tự quản lý thông tin và cách đăng nhập của chính mình:

- **🖐️ Đăng Nhập/Xác Thực Bằng Vân Tay, Face ID (WebAuthn)** — mỗi người tự
  đăng ký thiết bị của mình (phải đăng nhập bằng mật khẩu ít nhất 1 lần trước).
  Sau khi đăng ký, có thể đăng nhập bằng vân tay/Face ID thay vì gõ mật khẩu,
  và admin có thể đặt mức xác thực khi Duyệt của người này thành "Yêu cầu vân
  tay/Face ID" (mục 3.1 nói về các chế độ gán người duyệt; mức xác thực khi
  Duyệt là 1 lớp khác, cấu hình ở khối "9. Người Duyệt" cây phân quyền — mục
  6). **Cần máy chủ chạy HTTPS thật** — không dùng được nếu server chỉ chạy
  `http://` LAN thường (xem `Huong-dan-trien-khai-PM2.md`).
- **TOTP (mã 6 số dùng app xác thực)** — **bắt buộc tự động** với mọi tài
  khoản có quyền `admin` (màn hình thiết lập hiện ra ngay, không thể bỏ qua ở
  lần đăng nhập đầu chưa có TOTP); tài khoản thường không bị bắt buộc.
- **Admin quản lý hộ người khác** (ở form Sửa Người Dùng): xem/thu hồi thiết bị
  vân tay đã đăng ký của bất kỳ ai (VD nhân viên mất điện thoại), và xem/thu
  hồi TOTP của các tài khoản **admin khác** — không có thao tác "bắt buộc bật
  TOTP" cho 1 tài khoản thường bất kỳ, quy tắc bắt buộc chỉ áp dụng tự động cho
  `admin`.
- **"🔓 Khoá Tạm Đăng Nhập Sai" (11/2026) — KHÁC HẲN "Khoá Tài Khoản"**: gõ sai
  mật khẩu 5 lần liên tiếp sẽ tự khoá tài khoản đó **5 phút** (trước đây 15
  phút — hạ xuống theo phản hồi người dùng, tránh gây rắc rối thật cho CBNV gõ
  sai), tự hết khi hết giờ, không cần ai can thiệp. Cơ chế này **hoàn toàn
  độc lập** với nút "Khóa"/"Mở" ở bảng danh sách Người Dùng (vô hiệu hóa hẳn
  tài khoản, `active=false`, admin tự bật/tắt) — 2 loại khoá không liên quan
  gì tới nhau, tắt/bật cái này không ảnh hưởng cái kia. Ở form Sửa Người Dùng
  (chỉ hiện với tài khoản đã có thật), admin thấy ngay trạng thái và bấm
  **"🔓 Mở Khoá Ngay"** để gỡ khoá tạm NGAY LẬP TỨC cho người đang gọi điện
  báo không đăng nhập được, không cần đợi hết 5 phút.

### 2.4. Cài Đặt Ứng Dụng (PWA)

Cùng trong "⚙️ Cá Nhân Hóa", mục **"📲 Cài Đặt Ứng Dụng"** cho phép "cài" HCRC
Workspace như 1 ứng dụng riêng trên điện thoại/máy tính (icon riêng, mở không
qua trình duyệt) — **vai trò**: tiện truy cập nhanh, không phải để dùng
offline. Trên Android/Chrome, cài xong có thể nhấn giữ icon để mở nhanh thẳng
vào 1 trong tối đa **4 module** — admin chọn đúng 4 module nào hiện ở đây tại
"Hệ Thống → Quản Trị → Quản Lý Danh Mục → 📲 Phím Tắt PWA" (mục 7). iPhone/iPad
(Safari) cài thủ công qua Share → "Thêm vào MH chính" và không hỗ trợ phím tắt
(giới hạn của Apple). Cũng cần HTTPS thật để hoạt động đúng chuẩn trên điện
thoại thật.

### 2.5. 📘 Hướng Dẫn (tài liệu quy trình trực quan — từ v23.1, đổi tên + chia 2 tab từ v23.63)

Nút sidebar **"📘 Hướng Dẫn"** (tên cũ **"Nghiệp vụ"**, đặt ngay trước "📊 Báo
Cáo") — **vai trò**: màn tra cứu nhanh "chức năng này hoạt động thế nào" bằng
sơ đồ quy trình + diễn giải ngắn, thay vì phải đọc hết tài liệu này. Mở được
(vào được cả màn) cho **mọi tài khoản đã đăng nhập**. Từ **v23.63**, bên
trong chia **2 tab** (`.nv-section-tabs`, `setNVActiveSection()` ở
`module-nghiepvu.js`):

- **📘 Nghiệp Vụ** — nội dung nghiệp vụ như trước đây, KHÔNG đổi gì. Từ
  **v23.28** mỗi MỤC bên trong chỉ hiện cho người ĐÃ có đúng quyền vào
  module THẬT tương ứng (VD chỉ thấy mục "Lương" nếu có quyền vào module
  Lương thật — xem `canViewNVItem()`/`NV_KEY_ACCESS_FN`, tái dùng thẳng các
  hàm `canAccessXModule()` đã có, không tạo lớp quyền song song). 2 cách mở
  rộng thêm (cây phân quyền, khối "24. Nghiệp Vụ & Báo Cáo"):
  - **"👁️ Xem Toàn Bộ Mục Nghiệp Vụ"** (`perms.nghiepVuViewAll`) — bỏ qua
    giới hạn trên, xem được TẤT CẢ mục dù không có quyền module tương ứng.
  - **"📘 Mở Thêm Mục Nghiệp Vụ"** (`user.nghiepVuExtraKeys`, ở màn Sửa
    Người Dùng, KHÔNG gán qua Nhóm Phân Quyền được vì là field riêng của
    từng người) — mở thêm TỪNG mục cụ thể mà không cần bật cả quyền module thật.
- **⚙️ Hệ Thống** (mới từ v23.63, xem mục 7 bên dưới) — 11 mục cấu hình/quản
  trị (Phân Quyền, Người Dùng, Quy Trình & Phê Duyệt, Quản Lý Danh Mục, Biểu
  Mẫu, Quản Lý Tệp File, Thùng Rác, Nhật Ký Hệ Thống, Cấu Hình Email, API Đối
  Tác Ngoài, Sơ Đồ Kiến Trúc Hệ Thống). **CHỈ hiện tab này khi
  `user.perms.admin === true`** (`nvCanSeeSystemSection()`) — KHÔNG bypass
  được qua `nghiepVuViewAll`/`nghiepVuExtraKeys` như tab Nghiệp Vụ (2 cơ chế
  đó chỉ áp dụng cho tab Nghiệp Vụ), và server không liên quan gì (đây thuần
  là màn tài liệu tham khảo, không có API riêng) — tab bar hoàn toàn không
  render nếu không phải admin, không phải chỉ ẩn bằng CSS.

**Banner "📘 Hướng Dẫn Sử Dụng (PDF)" (từ v28.13)**: đặt ngay đầu trang, CHỈ
hiện ở tab Nghiệp Vụ (không hiện ở tab Hệ Thống, vì file PDF chỉ bao phủ
module người dùng, không có phần Quản Trị Hệ Thống) — nút "⬇️ Mở PDF" mở
file `public/templates/huong-dan-su-dung.pdf` (86 trang, có ảnh chụp màn
hình thật cho từng module, phục vụ tĩnh qua `express.static`, không có route
riêng — giống khuôn file `mau-bao-cao-dinh-ky.pptx` đã có). **Đây là bản PDF
TĨNH** (snapshot tại thời điểm xuất) — khi nghiệp vụ thay đổi sau này, nội
dung PDF KHÔNG tự cập nhật theo (khác nội dung tab Nghiệp Vụ dạng chữ/sơ đồ
luôn live); người dùng xuất lại file PDF thủ công khi cần, không có cơ chế
tự sinh lại.

Nav trái của tab Nghiệp Vụ nhóm theo 11 nhóm đúng cách người dùng vận hành
thực tế (**Bắt Đầu Sử Dụng** — mục "⚙️ Hồ Sơ Cá Nhân & Bảo Mật Tài Khoản" đặt
LÊN ĐẦU từ **v24.12** theo yêu cầu người dùng, gom cả cài PWA/đổi mật khẩu/
đổi mã PIN/đăng ký vân tay-Face ID vào 1 chỗ dễ thấy ngay cho nhân viên mới —
/ Văn Bản & Tác Nghiệp / Truyền Thông Nội Bộ / Điều Hành / Hành Chính / Tổng
Hợp / Vận Hành / Nhân Sự / Hỗ Trợ IT / Mua Hàng / Phê Duyệt & Tra Cứu Chung)
— khác thứ tự phẳng phân quyền nội bộ, chỉ là cách trình bày cho người đọc;
tab Hệ Thống có nav
trái riêng (`SYSTEM_NAV`), 6 nhóm (Phân Quyền & Tài Khoản / Cấu Hình Quy
Trình / Danh Mục & Biểu Mẫu / Vận Hành Hệ Thống / Tích Hợp & Thông Báo /
Kiến Trúc). Mỗi mục hiện: mô tả ngắn, 1 sơ đồ quy trình
(node bo góc + mũi tên có hướng; nhánh quyết định viền xanh rẽ 2 màu xanh
"duyệt"/đỏ "từ chối"; khung tham chiếu danh mục nét đứt nếu có; mũi tên vòng
lặp cong khi bị từ chối/làm lại), và khối **"Điểm Chặn Quan Trọng"/"Cơ Chế
Đáng Chú Ý"** 2 cột tóm tắt các ràng buộc/cơ chế đáng lưu ý nhất. Riêng
**🎓 Đào Tạo** (module lớn nhất) có thêm 1 hàng pill chọn 8 khu vực con — mở
đầu bằng **🧭 Tổng Quan** (sơ đồ QUAN HỆ dạng hub, khác kiểu chuỗi tuần tự:
Lớp Học là trung tâm nhận Chương Trình/Kho Tài Liệu/Ngân Hàng Câu Hỏi/Giảng
Viên và mời Học Viên; Lộ Trình Thăng Tiến xây từ nhiều Chương Trình, còn Lộ
Trình Tân Binh (từ 10/2026) là nội dung nhập tay độc lập, không gắn Chương
Trình nào), rồi tới Lớp Học/Chương Trình/Kế Hoạch Đào Tạo/Kho Tài Liệu/Ngân
Hàng Câu Hỏi/Lộ Trình Tân Binh (nhân viên mới, có đánh giá GĐ3 + cấp chứng
chỉ — khác Onboarding hành chính của Nhân Sự)/Lộ Trình Thăng Tiến.

**Khối "🛠️ Cách Thao Tác" (từ v23.54)**: nằm giữa sơ đồ quy trình và khối
"Lưu Ý/Mẹo" — hướng dẫn CLICK-BY-CLICK (bấm nút gì, tab nào, theo đúng thứ tự
thao tác thật trên giao diện), khác `flow`/footer vốn giải thích NGHIỆP VỤ/
quy tắc chứ không nói thao tác cụ thể. Mỗi bước có thể gắn nhãn vai trò (VD
"Người đăng ký"/"Người duyệt") nếu bước đó do 1 vai trò cụ thể thực hiện.
Trình bày THUẦN TEXT (không kèm ảnh chụp màn hình, để không lạc hậu khi UI
đổi) và là field TUỲ CHỌN theo từng mục — mục nào chưa viết thì khối này tự
ẩn. **Từ v23.55: đã có ở toàn bộ 33 mục nghiệp vụ thao tác thật** (chỉ 2 mục
thuần xem/sơ đồ tham khảo không có, không cần "Cách Thao Tác": "🗺️ Sơ Đồ
Kiến Trúc Hệ Thống" và "🧭 Tổng Quan" của Đào Tạo). Module/tính năng nghiệp
vụ MỚI về sau vẫn nên viết thêm `steps` ngay khi thêm entry `NGHIEP_VU_DOCS`,
theo đúng quy tắc ở mục "Module mới → bắt buộc cập nhật Nghiệp Vụ" (CLAUDE.md).

**Sơ đồ "Khâu/Bước + Ai Duyệt" cho 9 module đi qua engine phê duyệt theo
phòng ban/mức (từ v25.23)**: `renderNVApprovalFlow()` (module-nghiepvu.js) vẽ
RÕ RA từng khâu (Đề Xuất → Phê Duyệt Theo Phòng Ban/Mức, tách hẳn từng Bước
con bên trong → Nhóm Phê Duyệt Cuối/Bổ Sung TUỲ CHỌN nếu module có → Hoàn
Tất), kèm 1 khối chú giải cố định giải thích 2 cơ chế xác định người duyệt
(🧭 Theo vị trí/👤 Theo người cụ thể) và nhắc dùng nút "🔍 Xem Quy Trình" để
biết CHÍNH XÁC ai duyệt hồ sơ của mình — thay cho sơ đồ chuỗi đơn giản cũ gộp
cả cụm nhiều bước phòng ban vào 1 node "Duyệt" DUY NHẤT. Áp dụng cho 9 mục:
**Tài Liệu, Văn Bản Trình, Hợp Đồng, Đăng Ký Xe, Văn Phòng Phẩm, Mua Bán/Sửa
Chữa/Thanh Toán (2 sơ đồ), Ngân Sách, Vận Hành (Đơn Hàng, sơ đồ thứ 2 cạnh
QLDA cũ), Phê Duyệt Giá Bán Lẻ/Bán Buôn**. Module nào không có lớp "Nhóm Phê
Duyệt Cuối"/tương đương (VD Ngân Sách) thì tự không vẽ Khâu 3, không bịa ra
cho đủ khâu. Module mới thêm sau này nếu dùng chung engine phê duyệt theo
phòng ban (`lib/workflowEngine.js` `MODULE_CONFIGS`) nên ưu tiên dùng lại
`renderNVApprovalFlow()` thay vì tự vẽ `flow` chuỗi đơn giản, để giữ cùng 1
kiểu trình bày rõ ràng xuyên suốt.

Đây là bản **tóm tắt trực quan** — mục 3-7 phía dưới của tài liệu này vẫn là
nguồn tham khảo **đầy đủ và chi tiết nhất** (mỗi trang Nghiệp Vụ đều có link
trỏ lại đúng mục tương ứng ở cuối trang). **Quy tắc bắt buộc** (xem
`CLAUDE.md`): module/tính năng nghiệp vụ mới phải thêm 1 entry vào
`NGHIEP_VU_DOCS` (`public/js/module-nghiepvu.js`) NGAY trong cùng đợt merge
tạo module đó — mục nào thiếu entry sẽ tự hiện cảnh báo "⚠️ Chưa có tài liệu
nghiệp vụ" ngay trên màn thật, dùng chính cảnh báo đó làm tín hiệu chưa cập
nhật thay vì phải nhớ tay.

### 2.5. Ô "Phòng Ban" khi tạo hồ sơ mới — tự chọn sẵn + khoá theo đúng người dùng

Áp dụng cho 6 form tạo hồ sơ có ô chọn phòng ban: Tài Liệu, Văn Bản Trình,
Hợp Đồng, Đặt Phòng Họp, Đăng Ký Xe, Tổng Hợp (Mua Bán/Sửa Chữa VP). Mỗi lần
mở form tạo mới (hoặc bấm "↺ Làm Mới"), ô "Phòng Ban" tự chọn sẵn ĐÚNG phòng
ban của người đang đăng nhập:

- **Người chỉ được tạo hồ sơ cho ĐÚNG phòng ban của mình** (đa số nhân viên —
  không có quyền "thay mặt" phòng ban khác) — ô này còn bị **khoá cứng**
  (không bấm chọn được sang phòng ban khác), tránh chọn nhầm phòng ban vì
  đằng nào cũng chỉ có đúng 1 lựa chọn hợp lệ.
- **Người có quyền tạo hồ sơ cho nhiều phòng ban** (VD `uploadAll`/
  `uploadDepts` nhiều phòng, admin...) — ô vẫn tự điền sẵn phòng ban của
  chính họ cho tiện, nhưng KHÔNG bị khoá, vẫn chọn tay sang phòng ban khác
  bình thường như trước.

Không áp dụng cho ô "Đơn Vị Tiếp Nhận Theo Dõi & Thanh Toán" (Hợp Đồng)/
"Phòng Ban" của Đề Nghị Thanh Toán tạo thủ công/"Đơn Vị/Siêu Thị Đăng Tuyển"
(Tuyển Dụng nội bộ) — 3 ô này mang ý nghĩa "giao việc/đăng tin CHO đơn vị
nào" chứ không phải "tạo hồ sơ thay mặt phòng ban nào", nên vẫn liệt kê đầy
đủ mọi phòng ban như cũ, không tự chọn/khoá.

---

## 3. Mô hình quy trình phê duyệt chung

Đây là cơ chế **cross-cutting** quan trọng nhất hệ thống — hơn 15 module dùng
chung 1 khuôn quy trình phê duyệt theo phòng ban/tier (`WF_MODULE_CONFIG` ở
`public/js/module-workflow.js`, engine thật ở `lib/workflowEngine.js`): Tài
Liệu, Văn Bản Trình (theo từng loại tờ trình), Đăng Ký Xe, Mua Sắm/Sửa Chữa Văn
Phòng, Văn Phòng Phẩm, Hợp Đồng (2 quy trình tách riêng: Phê Duyệt gốc và Quản
Lý HĐ/tài liệu ký), Hỗ Trợ IT (Phê Duyệt Giá bán lẻ theo phòng ban + bán buôn
theo 4 mức Margin/Chiết khấu cố định), **Thanh Toán** ("Chuyển Xác Nhận Thanh
Toán"), và Vận Hành > Đặt Hàng (theo mức giá trị đơn hàng, tách riêng Siêu
Thị/HO). Mở Mới/Sửa Chữa Siêu Thị (xem mục 4.4) **không** dùng quy trình này
nữa — không có bước phê duyệt nào cả, kể cả giai đoạn Dự toán. Riêng Thanh
Toán **không** có bước Từ Chối qua engine này (chỉ Duyệt) — cần trả lại thì
dùng "Yêu Cầu Bổ Sung" (kênh riêng, không đổi).

**Ngân Sách — KHÔI PHỤC một phần từ 9/2026, mở rộng tiếp 10/2026** (rà soát
chuyên sâu "tạo≠duyệt" phát hiện #5, rồi "những module nào chưa có route phê
duyệt cuối cùng"): `budgetLines` (collection Ngân Sách 2.0, dùng cho **mọi**
màn nhập liệu hiện tại — Đề Xuất/Phê Duyệt/Sử Dụng) VẪN KHÔNG đi qua
`lib/workflowEngine.js`/`applyWorkflowAction()` đầy đủ (không có nhiều bước
tuần tự `currentStep` như các module khác ở mục này), nhưng CẢ 2 bước quyết
định nay đều đọc lại cấu hình theo phòng ban riêng (chỉ dùng đúng approver
**bước 1** của quy trình cấu hình — cấu hình nhiều bước cho Ngân Sách chỉ
bước 1 có tác dụng thật):
- **📝 Đề Xuất**: `budgetDeptWorkflows` qua `canDecideBudgetLineProposal()` —
  màn cấu hình **"📊 QT Ngân Sách - Đề Xuất"**.
- **✅ Phê Duyệt** (10/2026, MỚI): `budgetApprovedDeptWorkflows` (TÁCH RIÊNG
  khỏi map của bước Đề Xuất — 2 bước có thể cần người duyệt khác nhau, VD Đề
  Xuất do Trưởng phòng, Phê Duyệt cuối do Ban Giám Đốc/Tài Chính) qua
  `canDecideBudgetLineFinal()` — màn cấu hình **"📊 QT Ngân Sách - Phê Duyệt"**.

Cả 2 màn cấu hình nằm trong "🔄 Quy Trình & Phê Duyệt" (mục 7.1, xem chi tiết ở
mục 6). Ở cả 2 bước, `budgetManage`/admin vẫn **LUÔN** quyết định được mọi
dòng bất kể cấu hình phòng ban (ghi đè toàn quyền, không đổi hành vi cũ cho ai
đang giữ quyền này) — cấu hình theo phòng ban chỉ CỘNG THÊM khả năng admin
gán riêng người quyết định (chỉ cần giữ `budgetCreate`, không cần
`budgetManage`) cho 1 phòng ban cụ thể. `budgetDeptWorkflows` là dữ liệu
CHUNG với module Ngân Sách 1.0 cũ (`budgetEntries`) — cấu hình 1 phòng ban ở
đây áp dụng cho CẢ 2 nơi đọc tới nó; `budgetApprovedDeptWorkflows` là map
MỚI, không dùng chung với module nào khác.

**Đặt Phòng Họp — ĐÃ BỎ HẲN cấu hình theo phòng ban (10/2026 thêm, 11/2026
ĐỢT 2 bỏ lại)**: tháng 10/2026 từng bổ sung `meetingDeptWorkflows` (màn cấu
hình "🏢 QT Đặt Phòng Họp") cho phép gán riêng người duyệt theo phòng ban,
cộng thêm vào quyền phẳng `meetingApprove`. Qua thực tế sử dụng, người dùng
phát hiện màn cấu hình này cho phép chọn **mẫu quy trình nhiều bước** (qua
dropdown "Chọn mẫu quy trình") nhưng engine chỉ từng đọc ĐÚNG bước 1 — bước
2 trở đi cấu hình xong không có tác dụng gì, dễ gây hiểu lầm "đã thêm người
duyệt bước 2" mà thực ra không có. Theo yêu cầu người dùng ("không áp dụng
quy trình thì nên bỏ luôn quy trình phòng họp cho đỡ nhầm"), **từ 11/2026 đã
BỎ HẲN** màn cấu hình "🏢 QT Đặt Phòng Họp" cùng toàn bộ nhánh đọc
`meetingDeptWorkflows` ở `canDecideMeeting()`/`hasAnyValidMeetingApprover()`
(`lib/recordActions.js`) và `canViewMeeting()` (`lib/recordViewScope.js`).
**Duyệt Đặt Phòng Họp nay CHỈ còn ĐÚNG 1 cách — quyền phẳng `meetingApprove`,
áp dụng CHUNG TOÀN CÔNG TY, không phân biệt phòng ban nữa** (giống các module
"quyền phẳng" khác như Nghỉ Phép/Đổi Ca/Đồng Phục — xem danh sách ở mục dưới).
Dữ liệu `meetingDeptWorkflows` cũ (nếu còn trong CSDL) không còn tác dụng gì,
không cần admin tự xoá tay. Nút "🔍 Xem Người Duyệt" ở form Đăng Ký chỉ còn
hiện danh sách người giữ `meetingApprove` (không còn gộp theo phòng ban).

**Các module "quyền phẳng" khác — KHÔNG có màn cấu hình quy trình theo
phòng ban nào cả** (duyệt bằng ĐÚNG 1 quyền phẳng toàn công ty, không phân
biệt phòng ban — tương tự Đặt Phòng Họp sau khi bỏ cấu hình trên): Đồng Phục
(`uniformApprove`/`uniformTransferApprove`), Nghỉ Phép (`leaveApprove`), Đổi
Ca (quyền duyệt đổi ca tương ứng), Huỷ Đăng Ký Đào Tạo (`trainingManage`/
admin), Gia Hạn-Huỷ Công Việc (người giao việc/admin), Chia Sẻ Nội Bộ
(`canApproveInternalPost`), Giấy Phép (`licenseApprove`) — các module này
chưa từng có khái niệm "cấu hình theo phòng ban" nên không cần bỏ gì, chỉ
ghi lại đây để admin không nhầm là còn thiếu màn cấu hình. **Lưu ý riêng**:
Ngân Sách (Ngân Sách — bước Duyệt/Phê Duyệt Cuối ở mục ngay trên) có cùng
hạn chế kỹ thuật "chỉ đọc bước 1 của mẫu nhiều bước" như Đặt Phòng Họp từng
có, nhưng đây là thiết kế đã được người dùng xác nhận trước đó — **KHÔNG**
nằm trong đợt bỏ này, vẫn giữ nguyên màn cấu hình theo phòng ban.

**Chặn đăng ký khi CHƯA có người duyệt (11/2026, theo yêu cầu người dùng,
rà soát "quy trình phê duyệt thiếu/khoá người duyệt")**: **Đặt Phòng Họp**
và **Giấy Phép** trước đây KHÔNG có lớp chặn nào ở bước ĐĂNG KÝ/TẢI LÊN —
nếu chưa từng có ai được cấp `meetingApprove`/`licenseApprove` (hoặc gán
riêng phòng ban, riêng Phòng Họp), hồ sơ vẫn tạo "thành công" rồi treo
PENDING vĩnh viễn. Nay **CHẶN CỨNG** ngay lúc đăng ký/tải lên nếu CHƯA có
ít nhất 1 tài khoản ĐANG HOẠT ĐỘNG được cấp đúng quyền đó (loại trừ cả tài
khoản đã khoá/nghỉ việc) — báo lỗi rõ + tự thông báo admin, cùng khuôn đã
áp dụng cho 10 module khác (Tài Liệu/Đăng Ký Xe/Văn Phòng/VPP/Đề Xuất Giá/
Bản Ngân Sách/Văn Bản Trình/Hợp Đồng/Đơn Hàng Vận Hành/Đề Nghị Thanh Toán).
**Lưu ý riêng**: cổng chặn ĐĂNG KÝ MỚI này đòi ÍT NHẤT 1 người được CẤP
RIÊNG đúng quyền `meetingApprove`/`licenseApprove` (hoặc gán riêng phòng
ban với Phòng Họp) — tài khoản `admin` một mình (không giữ quyền đó) KHÔNG
được tính là "đã có người duyệt". **Từ 11/2026, lý do này còn mạnh hơn nữa**:
trước đây admin còn có "đặc quyền luôn duyệt được MỌI hồ sơ cụ thể khi cần
gỡ kẹt" làm lưới đỡ dự phòng dù cổng chặn này không tính nó; nay đặc quyền
đó đã bị BỎ HẲN khỏi mọi quy trình phê duyệt toàn hệ thống (xem đầu mục —
`canApproveStep()`/`canDecideMeeting()`...) — nếu phòng ban/kỳ nào thật sự
chưa có người duyệt thật, sẽ **không còn ai duyệt được nữa, kể cả admin**,
không chỉ là hồ sơ bị chặn tạo mới mà hồ sơ cũ đã tồn tại từ trước cũng
treo PENDING vĩnh viễn luôn. Phải rà kỹ cấu hình "Hệ Thống → Quy Trình &
Phê Duyệt" trước khi dựa vào admin như lưới đỡ dự phòng.

**Hợp Đồng — quy trình "📎 Tài liệu ký" (mục 4.2 bên dưới) cũng được bảo vệ
tương tự**: trước đây tải lên/nhập kèm sẵn tài liệu ký vẫn "thành công" dù
phòng ban chưa cấu hình `contractManageDeptWorkflows`, hoặc người được cấu
hình đã khoá tài khoản/nghỉ việc/bị xoá — nay chặn cứng + báo admin giống
hệt các module trên. Đồng thời: 1 username được cấu hình làm người duyệt
nhưng tài khoản đó đã bị **XOÁ HẲN** (không chỉ khoá) nay cũng bị coi là
"không hợp lệ" giống hệt tài khoản bị khoá, áp dụng NHẤT QUÁN cho MỌI module
dùng chung cơ chế quy trình duyệt theo bước (`findMissingApproverStep()`).

Admin cấu hình tất cả các quy trình này tại **Hệ Thống → 🔄 Quy Trình & Phê
Duyệt** (mục 7) — mỗi module 1 màn riêng, mỗi bước duyệt của mỗi phòng ban/tier
cấu hình độc lập.

### 3.0. Phạm vi XEM theo phòng ban (khác với AI DUYỆT ở trên)

**Lưu ý phân biệt**: các mục trên quy định AI DUYỆT được 1 hồ sơ; mục này quy
định AI XEM ĐƯỢC (đọc được) 1 hồ sơ trong danh sách — 2 khái niệm độc lập.

Từ 10/2026 (nâng cấp "4 trạng thái" ở v24.74), admin cấu hình phạm vi xem cho
**17 module/khoá** tại **Hệ Thống → 🔀 Nghiệp Vụ Nâng Cao → 🔒 Phạm Vi Xem
Theo Phòng Ban** (map `deptViewScopeConfig`, xem `DEPT_VIEW_SCOPE_MODULES`/
`moduleViewConfig()`/`extraViewScopeAllows()` ở `lib/recordViewScope.js`) mà
không cần sửa code. Mỗi module chọn ĐỘC LẬP 4 trạng thái:

1. **Chỉ người tạo xem** — mặc định của 1 nhóm module (xem bảng dưới).
2. **Cùng phòng ban tự động xem** — mặc định của nhóm module còn lại; LOẠI TRỪ
   với #1 (chọn 1 trong 2 qua radio trên màn cấu hình).
3. **Chọn người xem** — danh sách DÙNG CHUNG TOÀN CÔNG TY (KHÔNG gán riêng
   theo từng phòng ban): ai trong danh sách này xem được MỌI hồ sơ của module
   đó, bất kể phòng ban. CỘNG THÊM vào #1/#2, không loại trừ.
4. **Người quản lý toàn quyền xem** — bật thì quản lý (trực tiếp + gián tiếp
   theo Cơ Cấu Tổ Chức) của NGƯỜI TẠO hồ sơ luôn xem được, dù module đang ở
   mode "Chỉ người tạo xem" (hữu ích khi nhân viên tự tạo không thấy lẫn
   nhau nhưng trưởng phòng vẫn cần theo dõi). CỘNG THÊM, không loại trừ.

**Mặc định "Cùng phòng ban tự động xem" (11 module, giữ nguyên từ v24.73)**:
Ngân Sách, Thanh Toán, Mua Sắm/Sửa Chữa Văn Phòng, Đăng Ký Xe, Hợp Đồng, Tờ
Trình, Đặt Phòng Họp, Vận Hành (Đặt Hàng ST/HO, Mở Mới Siêu Thị, Sửa Chữa Siêu
Thị), Báo Cáo Định Kỳ, Checklist Đánh Giá Siêu Thị (đã có sẵn nhánh "cùng siêu
thị tự động xem" từ trước). **Hợp Đồng/Tờ Trình (từ v24.80, "Việc D")/Đăng Ký
Xe/Văn Phòng (từ 10/2026, "Việc D mở rộng")**: ĐÂY giờ là đúng và DUY NHẤT nơi
cấu hình quyền xem xuyên phòng ban của 4 module này — Ma Trận Phân Quyền đã bỏ
hẳn cột "Xem" cũ (`submissionView`/`contractView`/`carView`/`officeView`),
cùng khuôn đã áp cho Tài Liệu ở v24.75; "Xem xuyên mọi phòng ban" (trước đây
quyền phẳng `.all`/`.depts`) nay cấu hình qua mục 3 "Chọn người xem"
(extraViewers) ở màn này.

**Di trú tự động (v24.91, vá 2 gap đợt rà soát v24.74→v24.90; mở rộng 10/2026
sang Đăng Ký Xe/Văn Phòng)**: việc chuyển `submissionView`/`contractView`/
`carView`/`officeView.all` cũ sang `extraViewers` giờ chạy THÊM Ở SERVER lúc
khởi động (`jobs/legacyViewScopeMigration.js`, hàm `migrateLegacyViewScopeViewers()`,
tự lặp lại mỗi lần khởi động, idempotent — chỉ ghi khi thật sự có thay đổi),
không còn phụ thuộc việc có admin đăng nhập hay chưa (trước đây di trú chỉ
chạy ở client và CHỈ lưu lên server khi NGƯỜI VỪA ĐĂNG NHẬP là Admin — user
thường có quyền hợp lệ đăng nhập trước sẽ không được di trú ở phía server, nơi
`canViewSubmission()`/`canViewContract()`/`canViewCarReg()`/`canViewOfficeReq()`
thật sự đọc). Job này cũng tự dọn lại username từng bị thêm NHẦM vào
`extraViewers` bởi bản vá v24.83 (trước đó, `.depts` chỉ trùng đúng phòng ban
chính người đó vẫn bị coi là "cần di trú" — dư thừa quyền xem xuyên công ty)
nếu dữ liệu sai đó đã kịp lưu lên server trước khi có bản vá.

**Mặc định "Chỉ người tạo xem" (6 module mới, admin TỰ CHỌN mở rộng nếu
muốn)**: Công Việc (dept = cùng phòng NGƯỜI GIAO việc, lớp người-được-giao/
cộng-tác-viên/quản-lý-của-người-được-giao LUÔN cố định không đổi dù cấu hình
gì), Hỗ Trợ IT (phiếu — vốn cố ý hẹp để tránh lộ thông tin tài khoản/sự cố cá
nhân), Phê Duyệt Giá (vốn cố ý hẹp để tránh lộ chiến lược giá — đội `itPriceSupport`
luôn xem hết KHÔNG phụ thuộc cấu hình này), Tài Liệu (từ v24.75: ĐÂY là đúng
và DUY NHẤT nơi cấu hình quyền xem của Tài Liệu — Ma Trận Phân Quyền đã bỏ hẳn
4 quyền phẳng cũ "Xem Bản Nháp"/"Xem Đã Duyệt", chỉ còn đúng 1 quyền "Tải Tài
Liệu" tách riêng cho việc TẢI FILE, không liên quan tới xem/liệt kê hồ sơ), Văn
Phòng Phẩm (vốn chỉ người tạo + người duyệt đúng bước).

- **Mặc định (chưa đụng tới màn cấu hình)**: khớp ĐÚNG hành vi gốc từng module
  (nêu trên) — không ai mất/thêm quyền xem gì nếu admin chưa từng mở màn này.
- **KHÔNG bị ảnh hưởng bởi cấu hình này**: admin, quyền quản lý/tổng hợp toàn
  công ty (`budgetManage`, `paymentManage`, `itPriceSupport`...), quản lý trực
  tiếp/gián tiếp của người tạo khi đã là lớp CỐ ĐỊNH sẵn có (Thanh Toán/Hợp
  Đồng — Tài Liệu từ v24.75 không còn lớp cố định này, quản lý chỉ xem được
  qua "Người quản lý toàn quyền xem" #4 nếu admin TỰ BẬT), và người đang được
  cấu hình làm người duyệt bước đó (dù ở phòng ban khác) — các lớp xem này
  LUÔN giữ nguyên.

### 3.1. 3 cách gán người duyệt cho 1 bước

Mỗi bước duyệt (của mỗi phòng ban/tier) chọn đúng 1 trong 3 chế độ:

| Chế độ | Cách hoạt động | Ghi chú |
|---|---|---|
| **Theo người** (PEOPLE — mặc định) | Admin chọn tay 1 hoặc nhiều người cụ thể làm người duyệt bước đó | Không tự tái kiểm tra quyền "Người duyệt" tại thời điểm duyệt — người đã được thêm vẫn duyệt được kể cả nếu sau đó bị rút quyền (hành vi cũ, giữ nguyên) |
| **Theo phòng ban** | Toàn bộ người có quyền "Người duyệt" (xem 3.2) đang thuộc phòng ban cấu hình cho bước đó | Dùng cho các bước kiểu "ai trong phòng X có quyền duyệt cũng duyệt được" |
| **Theo vị trí** (POSITION) | Bật toggle "🧭 Theo vị trí" ở bước đó, chọn 1 hoặc nhiều **vị trí** (cặp chức danh + phòng ban — phòng ban có thể để trống, xem 3.3) thay vì chọn tay người cụ thể | Hệ thống **tự tra động** người thật đang giữ đúng vị trí đó mỗi lần cần duyệt — luôn phản ánh đúng ai đang giữ chức vụ hiện tại, không cần admin sửa lại khi nhân sự đổi vị trí. Vị trí không ghép phòng ban khớp theo CHỈ chức danh, bất kể người đó thuộc phòng ban nào |

**Điểm bảo mật cốt lõi của chế độ Theo vị trí**: khớp đúng vị trí **chỉ là
điều kiện lọc bớt** — người đó vẫn phải có quyền "Người duyệt" (`canBeApprover`,
xem 3.2) mới thực sự duyệt được. Nếu **không** bật "Theo vị trí", bước đó vẫn
dùng chế độ Theo người/Theo phòng ban như trước — không có gì thay đổi, và vẫn
luôn cần quyền "Người duyệt" mới duyệt được (trừ chế độ Theo người, vốn không
tái kiểm tra quyền này như đã nêu ở bảng trên).

### 3.1a. Nhãn hành động theo bước (từ v22.6)

Mặc định, mọi bước duyệt hiển thị nút bấm + chân ký in là "Phê Duyệt"/"ĐÃ PHÊ
DUYỆT". Từ v22.6, **mỗi bước tự đặt được nhãn hành động riêng** — VD một bước
thực chất chỉ là "xác nhận" hay "thẩm định" (không phải phê duyệt theo đúng
nghĩa) thì đặt nhãn "Xác Nhận"/"Đã Thẩm Định" thay vì để mặc định "Phê Duyệt".

Cấu hình ngay tại **Hệ Thống → 🛠️ Định Nghĩa Các Mẫu Bước Phê Duyệt**: mỗi
dòng bước giờ có 2 ô — "Tên bước" (vai trò/chức danh, VD "Điều Hành Xe", VẪN
GIỮ NGUYÊN như cũ, chỉ để admin dễ nhận diện) và **"Nhãn hành động"** (để
trống = mặc định "Phê Duyệt", như hành vi cũ). Sau khi lưu mẫu, nhãn này tự
động ăn theo ở **cả 2 nơi** cho MỌI hồ sơ đi qua bước đó, không cần sửa gì
thêm:
- **Chân ký in** trên phiếu duyệt (Đăng Ký Xe, Văn Bản Trình, VPP/Văn
  Phòng) — đổi "✅ ĐÃ PHÊ DUYỆT" thành "✅ ĐÃ &lt;NHÃN&gt;" (VD "✅ ĐÃ XÁC NHẬN").
- **Nút bấm + hộp thoại xác nhận** khi người duyệt xử lý hồ sơ — áp dụng cho
  toàn bộ module dùng chung engine phê duyệt theo bước ở mục 3 (Đăng Ký Xe,
  Văn Bản Trình, VPP, Văn Phòng, Vận Hành, Hợp Đồng — cả 2 luồng Phê Duyệt/
  Quản Lý HĐ, Hỗ Trợ IT > Phê Duyệt Giá, Tài Liệu, Thanh Toán — **không còn
  Ngân Sách** từ v23.0, xem mục 3).

Đổi nhãn hành động **không** ảnh hưởng tới ai được duyệt hay thứ tự bước —
chỉ đổi CHỮ hiển thị trên nút/chân ký, mọi logic phân quyền/chuyển bước giữ
nguyên 100%.

**Xoá 1 mẫu quy trình — chặn đầy đủ hơn (từ đợt rà soát cụm Hệ Thống/Admin/Cấu
Hình)**: hệ thống vốn đã chặn xoá 1 mẫu đang được gán ở đâu đó, nhưng vòng
kiểm tra cũ chỉ đọc được các cấu hình "phẳng" (theo phòng ban hoặc theo mức giá
trị) và **bỏ sót các cấu hình LỒNG**: Văn Bản Trình (theo *loại tờ trình* ×
phòng ban), Hỗ Trợ IT > Phê Duyệt Giá (theo *phòng ban* × loại giá) và cấu hình
chung cũ của Văn Bản Trình. Xoá mẫu đang được các nơi đó dùng vẫn "thành công"
và quy trình N bước của những phòng ban/loại ấy **âm thầm co về 1 bước mặc
định**. Nay vòng kiểm tra quét đệ quy đủ các dạng cấu hình, liệt kê chính xác
nơi đang dùng và từ chối xoá cho tới khi admin đổi các nơi đó sang mẫu khác.

**Nút "🖨️ In" khớp đúng format "👁️ Xem Phiếu" (từ 9/2026)** — trước đây nút In
ngay trong màn Xem (dùng chung cho mọi module, kể cả Phiếu Phê Duyệt) in ra
HOÀN TOÀN không có định dạng (chữ dồn 1 khối, mất hết bảng/khung/chân ký) do
khung in không nạp được CSS của trang chính. Đã vá 1 chỗ dùng chung, khắc phục
đồng thời cho cả 3 module có Phiếu Phê Duyệt (Đăng Ký Xe, Văn Bản Trình, VPP/
Văn Phòng) — nút "⬇️ Tải Phiếu" (tải file riêng) không bị ảnh hưởng, đã đúng từ
trước.

### 3.1b. Ý kiến từng bước hiện trên phiếu in (từ v22.9)

Mỗi bước duyệt đều có ô ghi chú/ý kiến (nhập lúc bấm nút hành động, VD "Cho Ý
Kiến"/"Xác Nhận"/"Phê Duyệt"). Từ v22.9, **phiếu in "Phiếu Phê Duyệt"** (Đăng
Ký Xe, Văn Bản Trình, VPP/Văn Phòng — cả bản xem trực tiếp trong app lẫn file
`.html` tải về) hiện ĐÚNG ý kiến của **từng bước**, đặt ngay dưới tên/chữ ký
người thực hiện bước đó (khung nhỏ, chữ nghiêng). Trước v22.9, phiếu in chỉ
hiện được ý kiến của bước duyệt CUỐI CÙNG — ý kiến của các bước ở giữa (nếu
có) bị rớt mất khỏi bản in dù vẫn còn lưu trong lịch sử hồ sơ.

**Ứng dụng thực tế**: muốn có "ý kiến đánh giá của bộ phận chuyên môn" trước
khi người có thẩm quyền phê duyệt cuối cùng (VD đề xuất Sửa Chữa tài sản, đối
chiếu Mẫu BM-TS02 trong quy trình quản lý tài sản) — chỉ cần vào **Hệ Thống →
Quy Trình & Phê Duyệt** (VD "🔧 QT Sửa Chữa" cho `Tổng Hợp (Mua Bán - Sửa
Chữa - Thanh Toán)` → hồ sơ Sửa Chữa), thêm 1 bước tên "Bộ Phận Chuyên Môn"
(đặt Nhãn hành động là "Cho Ý Kiến" theo mục 3.1a) đứng TRƯỚC bước phê duyệt
chính thức, gán đúng người/phòng phụ trách kỹ thuật. Không cần sửa code —
ý kiến bước này tự động hiện trên phiếu in ngay khi lưu quy trình.

### 3.2. Quyền "Người duyệt" (`canBeApprover`)

Đây là 1 checkbox trong cây phân quyền của từng người dùng (khối "1. Hệ Thống
& Chung") — **điều kiện cần** để 1 người thực sự duyệt được hồ sơ (ở chế độ
Theo phòng ban/Theo vị trí — chế độ Theo người không tái kiểm tra, xem 3.1).
Một người có tên/vị trí đúng như cấu hình bước duyệt nhưng **chưa được cấp**
quyền này thì vẫn không duyệt được gì — đây là lỗi cấu hình thường gặp nhất:
"đã chọn đúng vị trí ở Quy Trình & Phê Duyệt nhưng người đó vẫn không thấy nút
Duyệt" → kiểm tra lại quyền "Người duyệt" của người đó trước.

**Thành viên "Nhóm Phê Duyệt" cũng bắt buộc có quyền này (từ 11/2026, "Việc
C")**: màn **"🖋️ Nhóm Phê Duyệt Trình/HĐ"** (mục 11/14) và **"🔒 Nhóm Phê Duyệt
Cuối"** (10 quy trình — Tài Liệu/Đăng Ký Xe/Mua Sắm/Sửa VP/Văn Phòng Phẩm/
Thanh Toán/Phê Duyệt Giá BL-BB/Vận Hành ST-HO) chỉ còn cho chọn người **đã có**
quyền "Người duyệt" làm thành viên mới — ô chọn tự ẩn những ai chưa được cấp.
Server cũng từ chối thẳng (400) nếu cố lưu 1 thành viên MỚI chưa có quyền này
qua request tự soạn (bỏ qua giao diện). Thành viên **đã có từ trước** đợt vá
này vẫn được giữ nguyên dù hiện không còn quyền "Người duyệt" (không hồi tố
xoá cấu hình cũ) — chỉ chặn việc gán THÊM người mới chưa từng được cấp quyền.

### 3.3. Danh mục "Nhóm Quyền Đặc Biệt"

Tại **Hệ Thống → 🔀 Quy Trình Nâng Cao → 🧩 Nhóm Quyền Đặc Biệt** (từ v23.65 —
trước đó là khối 17 trong cây phân quyền của form Sửa Người Dùng, đã dời ra
vì đây là cấu hình CHUNG toàn hệ thống, không gắn với riêng tài khoản nào) có
3 danh mục dùng ô "chọn nhiều thật" (gõ tìm, bấm chọn, chip xoá được ngay
trong ô):

1. **Đơn vị tham gia quy trình** (`workflowParticipatingDeptGroups`, đổi từ
   1 danh sách phẳng `workflowParticipatingDepts` sang **NHIỀU NHÓM** từ
   10/2026) — mỗi nhóm gồm 1 danh sách **Phòng Ban Trong Nhóm** + 1 danh sách
   **Quy Trình Áp Dụng** (chọn từ các mục ở màn Quy Trình & Phê Duyệt) riêng
   biệt. Quy trình nào ĐÃ được 1 nhóm chọn thì màn cấu hình quy trình đó CHỈ
   hiện đúng Phòng Ban của nhóm; quy trình nào CHƯA nhóm nào chọn vẫn hiện
   đầy đủ mọi phòng ban như mặc định. Bấm **"➕ Thêm Nhóm Đơn Vị Mới"** để tạo
   nhóm, đặt tên + chọn 2 danh sách trên, xong bấm **"💾 Lưu Cấu Hình"** 1 lần
   cho toàn bộ mọi nhóm — hệ thống chặn lưu nếu phát hiện 1 quy trình bị chọn
   trùng ở 2 nhóm khác nhau (mỗi quy trình chỉ nên thuộc đúng 1 nhóm).
2. **Chức danh bị loại khỏi VPP** (`vppExcludedJobTitles`) — chức danh không
   được cấp Văn Phòng Phẩm (không tính vào đầu người/ngân sách VPP của phòng).
3. **🧭 Vị Trí Tham Gia Quy Trình** (`workflowParticipatingPositions`) — danh
   mục các **cặp (chức danh, phòng ban)** admin tự dựng, vì chức danh trong hệ
   thống vốn generic (VD "Trưởng phòng" không tự phân biệt được "Trưởng phòng
   IT" với "Trưởng phòng Nhân Sự") — mỗi cặp là 1 "vị trí" độc lập, dùng làm
   nguồn chọn cho bước duyệt "Theo vị trí" (3.1). Có thể khai báo trước cả khi
   chưa có ai thực sự giữ đúng vị trí đó.

   **Cách thêm 1 vị trí (từ v22.1)**: gõ/chọn **"Chức danh"** (bắt buộc, ô
   gõ-tìm-chọn gợi ý theo `DB.jobTitles`/chức danh Siêu Thị) rồi tuỳ chọn ghép
   thêm **"Phòng ban"** (gõ-tìm-chọn gợi ý theo `DB.depts`/tên siêu thị) — bấm
   **"➕ Thêm"** để đưa cặp vào danh sách chip bên dưới (xoá bằng nút "×" trên
   từng chip), xong thì bấm "Lưu" 1 lần. **Để trống ô Phòng Ban** nếu chức
   danh này áp dụng cho **MỌI** phòng ban/đơn vị (VD "Tổng Giám Đốc" — không
   cần/không nên ghép riêng 1 phòng ban cụ thể): 1 vị trí như vậy khớp bất kỳ
   ai đang giữ đúng chức danh đó, bất kể họ thuộc phòng ban nào. (Trước v22.1
   chỉ chọn được từ 1 danh sách tích chéo dựng sẵn toàn bộ chức danh × phòng
   ban — vừa sinh ra nhiều tổ hợp không có thật, vừa không cách nào bỏ qua
   phòng ban cho 1 chức danh — đã đổi hẳn sang cách trên.)

   **Tài khoản Siêu Thị (posType=STORE) cũng nằm trong ô chọn này** (từ
   v22.0): ô "🧭 Theo vị trí" ghép sẵn mọi cặp (chức danh Siêu Thị, tên siêu
   thị) — VD "Giám Đốc Siêu Thị — Siêu Thị A" — vì tài khoản Siêu Thị dùng 2
   danh mục chức danh/đơn vị RIÊNG (khác hẳn danh mục chức danh/phòng ban của
   khối văn phòng). Nhờ vậy admin có thể cấu hình bước duyệt **Phê Duyệt Giá
   Siêu Thị** (Hỗ Trợ IT → Duyệt giá) để mỗi siêu thị tự động do ĐÚNG giám đốc
   siêu thị đó duyệt: bật "🧭 Theo vị trí" ở bước tương ứng trong luồng của
   từng siêu thị, chọn đúng cặp "Giám Đốc Siêu Thị — <tên siêu thị đó>" (nhớ
   vẫn phải cấp quyền "Người duyệt"/`canBeApprover` cho tài khoản giám đốc thì
   mới thực sự duyệt được — xem lưu ý bảo mật cốt lõi ở 3.1).
   **Lưu ý: Xác Nhận Đồng Phục KHÔNG dùng cơ chế "Theo vị trí"/chức danh** —
   mô-đun Đồng Phục xác định giám đốc siêu thị được xác nhận nhận hàng qua
   quyền cờ riêng `uniformStoreManage` (cấp thủ công theo từng tài khoản ở
   Phân Quyền) kết hợp `dept` của tài khoản đó trùng tên siêu thị trên phiếu —
   gán chức danh không có tác dụng gì ở mô-đun này.

> Đây là danh mục "Theo vị trí" đơn giản, dùng riêng cho việc **gán bước
> duyệt**. Nhân Sự cũng có 1 khái niệm "vị trí" khác, đầy đủ hơn (cây tổ chức
> có thứ bậc, xem mục 4.5) dùng để tự động tính Quản Lý Trực Tiếp + luồng đánh
> giá KPI — 2 khái niệm **không dùng chung dữ liệu**, chỉ giống nhau về ý
> tưởng "chức danh + phòng ban = 1 vị trí".

#### "Vị Trí Kiêm Nhiệm" (1 người giữ thêm vị trí phụ, chỉ để tính người duyệt)

Cơ Cấu Tổ Chức (mục 4.5) chỉ cho 1 người giữ đúng **1** cặp Chức Danh/Phòng Ban
chính thức tại 1 thời điểm — không hỗ trợ "kiêm nhiệm" nhiều chức danh/phòng
ban cùng lúc, vì Quản Lý Trực Tiếp/luồng KPI/Chấm công (work-model theo
`posType`) đều cần đúng 1 vị trí duy nhất để tính toán, không mơ hồ được.

Để vẫn đáp ứng nhu cầu "1 người kiêm thêm 1-2 vị trí khác chỉ để được tính là
người duyệt/tham gia quy trình 'Theo vị trí' ở module khác" mà **không** đổi
kiến trúc 1-vị-trí-chính thức nói trên, mỗi user có thêm 1 trường tuỳ chọn
**"🏷️ Vị Trí Kiêm Nhiệm"** ở form **Sửa Người Dùng** (dưới ô Chức Danh/Phòng
Ban chính, cùng khối với ô "Là tài xế"):

- Chọn nhiều từ danh mục **🧭 Vị Trí Tham Gia Quy Trình** (`workflowParticipatingPositions`,
  mục 3.3) — ô "chọn nhiều thật" (gõ tìm, bấm chọn, chip xoá được), giống hệt
  thao tác ở "Nhóm Quyền Đặc Biệt".
- Mỗi vị trí kiêm nhiệm chọn thêm sẽ được cộng vào tập (chức danh, phòng ban)
  dùng để khớp bước duyệt **"Theo vị trí"** (3.1) cho người đó — **CHỈ** ảnh
  hưởng bước duyệt "Theo vị trí" ở các module khác (Ngân Sách, Hỗ Trợ IT...).
  **KHÔNG** đổi Chức Danh/Phòng Ban chính thức của người đó, **KHÔNG** ảnh
  hưởng Quản Lý Trực Tiếp/luồng đánh giá KPI (Cơ Cấu Tổ Chức, mục 4.5), và
  **KHÔNG** ảnh hưởng Chấm công/work-model (Công&Phép, mục 4.x).
- Vẫn giữ nguyên **điểm bảo mật cốt lõi** ở 3.1: khớp vị trí kiêm nhiệm chỉ là
  điều kiện lọc bớt — người đó vẫn phải có quyền "Người duyệt" (`canBeApprover`,
  3.2) mới thực sự duyệt được.
- Để trống (mặc định) = hành vi hoàn toàn như cũ, người đó chỉ được tính theo
  đúng 1 cặp Chức Danh/Phòng Ban chính thức.

**Ví dụ**: Chị A chính thức là "Nhân viên — Phòng Kinh Doanh" nhưng thực tế
còn kiêm phụ trách duyệt hồ sơ Ngân Sách với vai trò "Trưởng phòng — Phòng Kế
Toán" (không đổi chức danh/phòng ban chính thức của chị A). Vào Sửa Người
Dùng của chị A, thêm "Trưởng phòng — Phòng Kế Toán" vào ô "Vị Trí Kiêm Nhiệm"
(danh mục này phải có sẵn cặp đó ở "Nhóm Quyền Đặc Biệt" trước) → chị A sẽ được tính là
người duyệt ở bất kỳ bước "Theo vị trí" nào cấu hình đúng cặp đó, miễn là chị
A đã có quyền "Người duyệt".

### 3.4. Hộp Thư Phê Duyệt (Approval Hub) — cơ chế đầy đủ

**Hệ Thống → ✅ Phê Duyệt** (vai trò tóm tắt ở mục 2.2) — hộp thư tổng hợp
**1 nơi duy nhất** cho mọi hồ sơ đang chờ đúng người dùng hiện tại duyệt, gom
từ toàn bộ module có luồng phê duyệt. Tự làm mới định kỳ (polling nhẹ, không
cần bấm F5, không dùng WebSocket) — hồ sơ mới cần duyệt hiện lên gần như ngay
lập tức. Nút Duyệt/Từ chối ở đây gọi thẳng lại đúng hàm xử lý gốc của module
đó — duyệt ở Hub và duyệt tại màn module gốc là **hoàn toàn tương đương**,
không có rủi ro lệch hành vi (email thông báo, chuyển bước, tự tạo Công việc
liên quan... vẫn chạy đầy đủ như duyệt tại module gốc).

Cột "Phân hệ" ở danh sách tự phân biệt rõ luồng con cho các module gộp chung
nhiều luồng phê duyệt khác nhau trong 1 collection, không hiện chung 1 nhãn mơ
hồ: Hỗ Trợ IT - Duyệt Giá hiện đúng "Duyệt giá Bán Buôn"/"Duyệt giá Bán Lẻ"
(theo `priceType`); Vận Hành - Đơn Hàng hiện đúng "Đặt Hàng Tại HO"/"Đặt Hàng
Tại Siêu Thị" (theo `orderLocationType`), kể cả mục "Chờ Nhập Hàng" và "Từ
chối khẩn cấp" của 2 module này.

**10/2026 — sắp xếp mặc định mới nhất lên đầu + nút tự đổi chiều**: danh sách
cả 2 tab ("⏳ Đang chờ duyệt" lẫn "Đã duyệt/Đã từ chối") mặc định sắp **mới
nhất lên đầu** (trước đây tab "Đang chờ duyệt" sắp cũ nhất trước — ưu tiên xử
lý hồ sơ tồn lâu nhất). Nút "⬇️ Mới nhất trước" cạnh ô tìm kiếm cho phép tự đổi
chiều sang "⬆️ Cũ nhất trước" khi cần quay lại cách sắp cũ; lựa chọn được giữ
nguyên khi đổi bộ lọc khác (Trạng Thái/Loại/tìm kiếm), chỉ reset về mặc định
khi tải lại trang.

**10/2026 — mở rộng "tự làm mới" sang badge số Thông Báo (🔔)**: cùng cơ chế
polling nhẹ như Hộp Thư Phê Duyệt ở trên, số badge chưa đọc trên chuông 🔔 góc
màn hình nay cũng tự cập nhật định kỳ (không cần bấm F5/tự mở chuông mới thấy
số mới) — nếu đang mở sẵn khung thông báo, danh sách bên trong cũng tự vẽ lại
theo dữ liệu mới nhất. Đồng thời, cơ chế "409 vừa bị người khác thay đổi → tự
tải lại + áp lại đúng phần mình vừa sửa + lưu lại 1 lần" (tránh mất nội dung
đang sửa dở khi nhiều người cùng thao tác gần như đồng thời, trước đây chỉ có
ở màn Người Dùng) nay áp dụng thêm cho **Nhóm Phân Quyền** (Hệ Thống → Người
Dùng & Phân Quyền → Nhóm Phân Quyền) — nhiều admin cùng sửa các nhóm khác
nhau gần như đồng thời sẽ không còn bị báo lỗi xung đột giả nữa.

**11/2026 — mở rộng "tự làm mới" sang ĐÚNG tab "Phê duyệt" riêng của 9 module**:
trước đây cơ chế polling nhẹ ở trên CHỈ tự vẽ lại màn Hộp Thư Phê Duyệt tổng
hợp (mục này) — người dùng đang đứng sẵn ở tab "Phê duyệt" riêng của 1 module
cụ thể (Tài liệu, Văn Bản Trình, Hợp Đồng, Phòng Họp, Đăng Ký Xe, VPP, Văn
Phòng — cả Mua Bán/Sửa Chữa lẫn Thanh Toán, Vận Hành — Đơn Hàng) phải tự F5
hoặc chuyển qua tab khác rồi quay lại mới thấy hồ sơ mới cần duyệt/kết quả vừa
xử lý xong của người khác. Nay 9 tab này cũng tự vẽ lại theo cùng nhịp, không
cần làm gì thêm — vẫn giữ nguyên bộ lọc/trang đang xem.

**11/2026 — Ngân Sách cũng tự làm mới tab "✅ Duyệt"/"📝 Đề Xuất"**: Ngân Sách
KHÔNG nằm trong Hộp Thư Phê Duyệt chung (đã gỡ từ v23.0, duyệt NGAY tại module
Ngân Sách) nên trước đây KHÔNG tự làm mới theo cơ chế trên — người có quyền
duyệt Ngân Sách đang đứng ở tab "✅ Duyệt" phải tự F5 mới thấy dòng Đề Xuất mới
ai đó vừa gửi. Nay tab "✅ Duyệt"/"📝 Đề Xuất" của Ngân Sách cũng tự vẽ lại
theo cùng nhịp polling, không cần làm gì thêm.

### 3.5. Ví dụ cấu hình cụ thể

**Yêu cầu**: "Trưởng phòng Pháp Chế duyệt bước 2 của quy trình Hợp Đồng."

1. Vào **Hệ Thống → 🔀 Quy Trình Nâng Cao → 🧩 Nhóm Quyền Đặc Biệt → 🧭 Vị Trí
   Tham Gia Quy Trình** — gõ tìm "Trưởng phòng — Pháp Chế" (chức danh × phòng ban), nếu
   chưa có thì thêm chức danh "Trưởng phòng" (nếu phòng "Pháp Chế" và chức danh
   "Trưởng phòng" đã tồn tại trong danh mục chung), bấm chọn, bấm **Lưu**.
2. Vào **Hệ Thống → 🔄 Quy Trình & Phê Duyệt → Hợp đồng - Phê duyệt**, tìm
   đúng bước 2 của quy trình, bật toggle **"🧭 Theo vị trí"**, chọn vị trí vừa
   thêm ở bước 1, bấm **Lưu**.
3. Xác nhận người thật đang giữ chức danh "Trưởng phòng" tại phòng "Pháp Chế"
   đã được cấp quyền **"Người duyệt"** (`canBeApprover`, xem 3.2) ở form Sửa
   Người Dùng của họ — nếu chưa, họ sẽ khớp đúng vị trí nhưng vẫn không duyệt
   được (xem cảnh báo ở 3.2).
4. Kiểm tra lại: màn cấu hình bước duyệt sẽ hiện ngay bản xem trước "đã tra ra
   người thật" nếu đúng người đang giữ vị trí này có sẵn quyền Người duyệt.

**Bảng tra nhanh khi hồ sơ "không ai duyệt được"**: bước đang ở chế độ nào
(Theo người/Theo phòng ban/Theo vị trí) → nếu Theo vị trí: đã có ai thật sự
giữ đúng vị trí đó chưa (form Sửa Người Dùng có ô Chức danh + Phòng ban) → nếu
có người giữ vị trí: người đó đã có quyền "Người duyệt" chưa (3.2) → nếu Theo
phòng ban: có ai trong phòng đó có quyền "Người duyệt" chưa.

### 3.6. "⚡ Áp Dụng Nhanh" (sub-tab của "🔀 Quy Trình Nâng Cao")

**Hệ Thống → 🔀 Quy Trình Nâng Cao → ⚡ Áp Dụng Nhanh** (từ v23.65 — trước đó
là 1 tab CẤP CAO NHẤT riêng ngang hàng "🔄 Quy Trình & Phê Duyệt", nay gộp
vào umbrella "Quy Trình Nâng Cao" cùng 3 mục cấu hình nâng cao khác) — tiện
ích để set NHANH **số bước** (chọn 1 mẫu quy trình đã định nghĩa sẵn ở khối "🛠️ Định
Nghĩa Các Mẫu Bước Phê Duyệt" bên tab "Quy Trình & Phê Duyệt") cho những
phòng ban/mức đang thiếu cấu hình, thay vì phải vào từng thẻ phòng ban của
từng module một để chọn số bước tay.

Khác với thiết kế cũ (chỉ chọn được 1 mẫu rồi áp cho TẤT CẢ module cùng
lúc), từ v22.3 màn này quản lý **danh sách nhiều cấu hình độc lập** — mỗi
cấu hình là 1 cặp **(mẫu quy trình, danh sách module muốn gắn)**, admin tự
chọn module nào áp mẫu nào: VD tạo 1 cấu hình gắn "Quy trình 1 bước" cho
Đăng Ký Xe + Mua Sắm VPP, tạo thêm 1 cấu hình khác gắn "Quy trình 2 bước"
cho Giá IT + Ngân Sách — không còn bắt buộc chọn 1 mẫu duy nhất áp cho toàn
bộ hệ thống. Mỗi cấu hình có 4 nút riêng: **"🔍 Xem Trước"** (xem danh sách
phòng ban/mức sẽ bị điền, chỉ trong phạm vi module của cấu hình đó),
**"⚡ Áp Dụng"**, **"✏️ Sửa"** (đổi lại mẫu/phạm vi module của cấu hình đã
tạo), **"🗑️ Xoá"** (chỉ xoá cấu hình, không ảnh hưởng gì tới các mục ĐÃ
được áp dụng từ trước).

Nguyên tắc quan trọng cần biết trước khi dùng:

- **Mặc định chỉ set số bước, KHÔNG tự gán người duyệt** — sau khi áp dụng,
  mọi bước KHÔNG bật "Gán theo Chức Danh" (mục dưới) đều CHƯA có người duyệt
  nào, admin vẫn phải vào từng module (Đăng Ký Xe/VPP/Hợp Đồng/...) gán người
  duyệt cho từng bước như bình thường. Đây thuần là đường tắt chọn nhanh SỐ
  BƯỚC ban đầu, không thay thế bước cấu hình người duyệt.
- **"3. (Tuỳ chọn) Gán người duyệt theo Chức Danh cho từng bước" (mới)** — mỗi
  cấu hình Áp Dụng Nhanh giờ có thêm khối này ngay dưới ô chọn module: với
  mỗi bước của mẫu quy trình đã chọn, bật "🧭 Gán theo Chức Danh" rồi gõ tìm
  chọn 1 hoặc nhiều cặp "Chức danh — Phòng ban" (bỏ trống Phòng ban trong
  danh mục gợi ý = khớp CHỨC DANH đó bất kể đang ở phòng ban/siêu thị nào,
  VD "Trưởng Phòng IT" duyệt được cho mọi phòng ban). Lúc bấm "⚡ Áp Dụng",
  MỌI phòng ban/mức đang thiếu cấu hình trong phạm vi module đã chọn được
  gán NGAY người duyệt bước đó theo đúng chức danh — tiện cho tình huống
  nhiều quy trình/phòng ban khác nhau cùng dùng chung 1 chức danh phê duyệt,
  khỏi phải vào từng màn "🔄 Quy Trình & Phê Duyệt" bật "Theo vị trí" tay cho
  từng nơi. Bước KHÔNG bật mục này vẫn để trống người duyệt như hành vi cũ.
  Cơ chế "Theo vị trí" bên dưới hoạt động y hệt khi cấu hình tay ở từng module
  (chỉ người ĐANG giữ đúng chức danh/phòng ban VÀ đã được cấp quyền "Người
  duyệt" mới thật sự duyệt được — xem mục 3.2/3.5).
- **"🏢 Tự động khớp đúng phòng ban của từng mục" (checkbox phụ, hiện cạnh
  "🧭 Gán theo Chức Danh" khi bật, áp dụng cho MỌI bước từ 10/2026)** — bật
  thêm checkbox này khi KHÔNG muốn 1 chức danh được chọn (VD "Trưởng Phòng")
  khớp CẢ CÔNG TY (tức mọi Trưởng Phòng của mọi phòng ban đều thành người
  duyệt), mà muốn MỖI phòng ban/mức đang áp dụng tự ra ĐÚNG người giữ chức
  danh đó CỦA RIÊNG phòng ban/mức đó (VD Phòng A gửi đề xuất thì chỉ Trưởng
  Phòng A duyệt, Phòng B gửi thì chỉ Trưởng Phòng B duyệt — không lộ chéo
  sang phòng ban khác). Khi bật, ô chọn đổi từ cặp "Chức danh — Phòng ban"
  sang CHỈ chọn chức danh (không chọn phòng ban ở đây nữa — phòng ban sẽ tự
  khớp đúng từng mục lúc bấm "⚡ Áp Dụng"). Bản đầu (10/2026) từng CHỈ dùng
  được ở Bước 1 — theo phản hồi người dùng (chọn "Trưởng phòng" ở Bước 2 vẫn
  ra tất cả Trưởng Phòng toàn công ty), nay mở rộng ra MỌI bước, không còn
  giới hạn Bước 1 nữa.
- **"⚡ Chỉ cần 1 người duyệt" (mới, 12/2026) — ĐỘC LẬP với 3 lựa chọn ở
  trên** (để trống/"🧭 Gán theo Chức Danh"/"👤 Gán Người Cụ Thể"): bật checkbox
  này cho bước nào thì mọi phòng ban/mức đang thiếu cấu hình trong phạm vi
  module đã chọn sẽ áp dụng NGAY "chỉ cần ĐÚNG 1 trong số những người được
  gán duyệt bước đó là đủ" (không cần tất cả), khớp đúng công tắc cùng tên
  đã có sẵn ở màn "🔄 Quy Trình & Phê Duyệt" khi cấu hình tay từng phòng ban
  (cạnh ô chọn người duyệt của từng bước) — chỉ khác là áp dụng ĐỒNG LOẠT
  cho nhiều phòng ban/mức cùng lúc. Có thể bật CÙNG LÚC với "🧭 Gán theo
  Chức Danh"/"👤 Gán Người Cụ Thể" ở cùng 1 bước (2 việc khác nhau: "cần bao
  nhiêu người" và "gán ai"). **Lưu ý an toàn**: tuỳ chọn này CHỈ có tác dụng
  thật cho các module ĐÃ xác nhận an toàn — hiện gồm Tài Liệu, Đăng Ký Xe,
  Mua Bán VP, Sửa Chữa VP, Văn Phòng Phẩm, Hợp Đồng - Quản Lý HĐ, Thanh
  Toán, Phê Duyệt Giá Bán Lẻ, Ngân Sách - Đề Xuất; CHƯA áp dụng cho Văn Bản
  Trình, Hợp Đồng - Phê Duyệt, Ngân Sách - Phê Duyệt, Phê Duyệt Giá Bán
  Buôn, Vận Hành - Đặt Hàng Tại Siêu Thị/HO (các luồng này snapshot sẵn quy
  trình lúc tạo hoặc có quy tắc duyệt hỗn hợp riêng, chưa kiểm chứng tương
  thích) — nếu 1 cấu hình Áp Dụng Nhanh gắn ĐỒNG THỜI module có hỗ trợ lẫn
  module chưa hỗ trợ, module chưa hỗ trợ sẽ KHÔNG bị áp dụng gì (hộp thoại
  xác nhận trước khi bấm "⚡ Áp Dụng" luôn nêu rõ module nào không áp dụng
  được), tránh bật nhầm 1 hành vi chưa được xác nhận an toàn cho module đó.
- **"2b. Loại áp dụng" (10/2026, ban đầu CHỈ cho "Văn bản trình"; mở rộng
  11/2026 sang "Hợp đồng - Phê duyệt") — CHỈ hiện khi ÍT NHẤT 1 module có
  khái niệm "loại" riêng được tick ở khối 2** — giải quyết bài toán Văn Bản
  Trình có nhiều loại tờ trình ("Tờ trình duyệt kinh phí", "Tờ trình nhân
  sự / bổ nhiệm", "Tờ trình ban hành Quy chế / Quy định", "Tờ trình
  khác"...) hoặc Hợp Đồng có nhiều "Loại Pháp Lý", mỗi loại có thể cần mẫu
  quy trình (số bước) KHÁC nhau. Để trống (mặc định) = mẫu quy trình đang
  chọn áp dụng cho TẤT CẢ loại; tick cụ thể 1/nhiều loại = mẫu đó CHỈ áp
  dụng cho các loại đã chọn, các loại còn lại KHÔNG bị đụng tới dù đang
  thiếu cấu hình — tạo thêm 1 cấu hình Áp Dụng Nhanh khác (chọn mẫu khác)
  riêng cho các loại còn lại nếu cần. Danh mục "Loại Tờ Trình"/"Loại Pháp
  Lý" (Biểu Mẫu) vẫn tự thêm/bớt loại tự do như trước, không ảnh hưởng gì
  tới cách dùng bộ lọc này. Tick CẢ 2 module (Văn Bản Trình + Hợp Đồng)
  cùng lúc trong 1 cấu hình — ô chọn loại hiện HỢP NHẤT loại của cả 2 module
  để chọn chung. Mỗi thẻ cấu hình đã lưu có bộ lọc này hiện thêm badge "📑
  Chỉ loại: ..." để admin dễ nhận biết cấu hình nào đang bị giới hạn phạm
  vi loại.
- **CHỈ áp dụng cho phòng ban/mức nào đang THIẾU cấu hình, trong ĐÚNG phạm
  vi module của cấu hình đó** — bất kỳ phòng ban/mức nào ĐÃ được admin cấu
  hình từ trước (kể cả chỉ mới chọn số bước mà chưa gán người duyệt) đều
  **được giữ nguyên hoàn toàn**, không bị ghi đè; module KHÔNG nằm trong
  danh sách của cấu hình đang bấm "Áp Dụng" cũng **hoàn toàn không bị đụng
  tới**, dù đang thiếu cấu hình (dành cho 1 cấu hình KHÁC xử lý riêng). Bấm
  **"🔍 Xem Trước"** trước để xem chính xác danh sách sẽ bị ảnh hưởng, rồi
  mới bấm **"⚡ Áp Dụng"** nếu đồng ý.
- **Vẫn sửa được từng bước ở từng module bình thường** sau khi áp dụng, tại
  tab "🔄 Quy Trình & Phê Duyệt" — tính năng này không khoá hay thay đổi gì
  cách admin cấu hình chi tiết từng module như trước, chỉ là 1 bước khởi
  tạo nhanh ban đầu.
- **"🗑️ Xoá Cấu Hình" (mới) — đưa 1 phòng ban/mức về lại "chưa cấu hình"**:
  tại tab "🔄 Quy Trình & Phê Duyệt", màn LUÔN hiện tạm "Quy trình chung (1
  bước)" cho phòng ban nào chưa từng cấu hình gì (chỉ để không trống trơn) —
  nếu lỡ bấm "Lưu Cấu Hình" trong lúc màn đang hiện giá trị tạm này, nó ghi
  THẬT xuống server và phòng ban đó từ đó bị "⚡ Áp Dụng Nhanh" coi là "đã có
  cấu hình", không set số bước lại được nữa dù chưa hề chủ ý cấu hình gì.
  Mỗi thẻ phòng ban/mức ĐANG có cấu hình thật giờ có thêm nút **"🗑️ Xoá Cấu
  Hình [tên]"** cạnh nút "Lưu Cấu Hình [tên]" (chỉ hiện khi thật sự có gì để
  xoá) — bấm vào xoá HẲN cấu hình đó (số bước + người duyệt đã gán), đưa
  phòng ban/mức về đúng trạng thái "chưa cấu hình" để "⚡ Áp Dụng Nhanh" nhận
  diện và điền lại được. Có thêm nút **"🗑️ Xoá Cấu Hình Tất Cả"** cạnh "💾
  Lưu Cấu Hình Tất Cả" (đầu màn, module thường theo phòng ban) — xoá 1 lượt
  MỌI phòng ban đang thật sự có cấu hình trong module/loại đang chọn, không
  đụng phòng ban vốn đã "chưa cấu hình". Hành động XOÁ này không hoàn tác
  được — chỉ dùng khi chắc chắn muốn bỏ hẳn cấu hình đã gán cho phòng ban/
  mức đó.
- **2 module Vận Hành > Mở Mới/Sửa Chữa Siêu Thị không nằm trong phạm vi** —
  2 module này không còn bước phê duyệt nào cả (xem mục 4.4), nên không
  xuất hiện trong danh sách module để chọn khi tạo cấu hình.
- **Báo cáo kết quả trung thực (từ đợt rà soát cụm Hệ Thống/Admin/Cấu Hình)** —
  1 lượt "⚡ Áp Dụng" ghi vào nhiều nhóm cấu hình khác nhau (mỗi module 1 nơi
  lưu riêng). Trước đây dù 1 phần lưu thất bại (mất mạng/phiên hết hạn/người
  khác vừa sửa cùng chỗ) màn hình vẫn luôn báo "✅ Đã áp dụng cho N mục". Nay
  hệ thống chờ xác nhận từng nhóm, **hoàn tác đúng nhóm lưu hỏng** và báo rõ
  "⚠️ Áp dụng KHÔNG trọn vẹn: đã lưu X/N mục" kèm tên nhóm cần thử lại (Nhật
  Ký Hệ Thống ghi mức WARNING thay vì SUCCESS cho lượt đó).

**Dùng khi nào**: hữu ích nhất lúc mới triển khai hệ thống (đồng bộ nhanh
số bước chuẩn cho từng nhóm module trước khi đi gán người duyệt từng nơi),
hoặc khi công ty đổi chính sách chung "từ nay các module X/Y/Z mới thêm đều
theo N bước" mà không muốn phá vỡ các quy trình đã cấu hình riêng từ trước,
và không muốn ảnh hưởng tới các module khác chưa sẵn sàng đổi.

### 3.7. "🔍 Xem Quy Trình" — xem trước quy trình duyệt ngay trên form tạo hồ sơ

Mọi module có quy trình phê duyệt (mục 3) đều có nút **"🔍 Xem Quy Trình"**
ngay trên form tạo hồ sơ, cho phép người tạo xem trước — TRƯỚC KHI gửi —
hồ sơ của mình sẽ đi qua đúng bao nhiêu bước và ai sẽ là người duyệt từng
bước, dựa theo phòng ban/mức đã chọn trên form tại thời điểm bấm. Đây chỉ
mang tính tham khảo — quy trình thật sự vẫn do server tự xác minh lại khi
bấm "Gửi phê duyệt" (không tin dữ liệu client hiển thị).

Áp dụng cho: Tài Liệu, Văn Bản Trình, Đăng Ký Xe, Mua Sắm VP, Sửa Chữa VP,
Văn Phòng Phẩm, Hợp Đồng (**2 nút riêng biệt** — 1 cho sub-tab "Phê Duyệt"
xem quy trình duyệt hồ sơ hợp đồng, 1 cho sub-tab "Quản Lý HĐ" xem quy trình
duyệt Tài liệu ký — 2 quy trình hoàn toàn độc lập, nút hiện đúng theo tab
đang mở), Thanh Toán, Phê Duyệt Giá (1 nút dùng chung cho cả Bán
Lẻ lẫn Bán Buôn, tự động xem đúng quy trình theo sub-tab đang mở), Vận Hành
- Đặt Hàng (mức áp dụng suy ra từ tổng giá trị đơn hàng đang nhập dở, cùng
cách tính server dùng — cần nhập ít nhất 1 hạng mục hoặc Tổng Đợt Thanh Toán
trước khi xem được). Vận Hành > Mở Mới/Sửa Chữa Siêu Thị KHÔNG có nút này vì
2 module đó không còn bước phê duyệt nào cả (xem mục 4.4).

---

## 4. Danh sách module nghiệp vụ theo nhóm

Danh sách module thật (nguồn: `BUSINESS_MODULES` ở `public/js/core.js`) —
nhóm lại theo **tần suất/vai trò sử dụng** (ai chạm vào module này thường
xuyên, không theo tên phòng ban) để đọc từ trên xuống đúng theo mức độ quan
trọng với 1 nhân viên bình thường — không nhất thiết trùng thứ tự sidebar.

### 4.1. Văn Bản & Tác Nghiệp Hằng Ngày

Nhóm module **mọi nhân viên** đều đụng tới gần như mỗi ngày.

- **Tài Liệu** — quản lý văn bản nội bộ theo mã tự sinh + quản lý phiên bản
  (Cập nhật giữ mã, Nhập mới tạo mã khác); có luồng phê duyệt theo phòng ban.
  - **Phiên bản khoá Phòng Ban/Phân Loại theo tài liệu gốc (từ 9/2026)** — 1
    phiên bản của tài liệu đã có (`rootDocId` khác null) khi sửa (Cập nhật)
    KHÔNG còn đổi được Phòng Ban/Phân Loại khác với tài liệu GỐC — trước đây
    có thể đổi lệch, phá vỡ tính nhất quán "gia đình" tài liệu (các phiên bản
    lẽ ra phải cùng 1 phòng ban/phân loại) và có thể bị dùng để né quy trình
    duyệt của phòng ban thật. Tài liệu GỐC (chưa từng có phiên bản nào) vẫn
    đổi Phòng Ban/Phân Loại tự do như trước.
  - **Định dạng mã tự sinh** — Tài Liệu/Hợp Đồng và 8 module khác (Văn Bản
    Trình/Đăng Ký Xe/Mua Bán-Sửa Chữa-Đầu Tư/Biên Bản Họp/Đặt Phòng Họp/Phê
    Duyệt Giá IT/Ticket Hỗ Trợ IT/Vận Hành > Đặt Hàng, cộng thêm Giấy Phép)
    dùng chung 1 khuôn `HCRC-<mã phòng>-<viết tắt phân loại>-<số
    thứ tự>`. **Server tự sinh lại mã mới khi phát hiện trùng** (tối đa vài
    lần thử, lấy đúng số thứ tự lớn nhất từng có +1) thay vì báo lỗi "Mã đã
    tồn tại" bắt người dùng tự bấm lại — áp dụng cho MỌI module có mã tự sinh,
    kể cả khi 2 người tạo hồ sơ gần như cùng lúc. Riêng **Ngân Sách (v23.0)**
    KHÔNG có mã tự sinh — mỗi dòng chỉ định danh bằng `id` nội bộ.
    **Mã do SERVER chốt (9/2026)** — với **Tài Liệu / Văn Bản Trình / Hợp Đồng
    (gồm cả phụ lục) / Giấy Phép**, mã hiển thị trên form chỉ là **bản xem
    trước**: server tự dựng lại mã từ đúng (Phòng ban, Phân loại/Loại pháp lý)
    của hồ sơ rồi **bỏ qua giá trị trình duyệt gửi lên** (trước đây chỉ kiểm
    TRÙNG chứ không kiểm ĐÚNG KHUÔN, nên một request tự soạn đặt được mã tuỳ ý
    — kể cả mã của phòng ban khác hoặc mã trông giống hệt 1 hồ sơ quan trọng
    — khiến mọi chỗ tra cứu chéo theo mã đọc nhầm hồ sơ). Thuật toán giữ y hệt
    bản trình duyệt đang dùng nên mã thực tế khớp bản xem trước trong mọi
    trường hợp bình thường.
  - **Quản lý tự thấy tài liệu của nhân viên mình (10/2026)** — ngoài người
    tải lên/người duyệt/admin, bất kỳ ai đứng trên người tải lên theo **Cơ
    Cấu Tổ Chức** (quản lý trực tiếp, hoặc cấp cao hơn — đệ quy mọi cấp,
    KHÔNG liên quan Phân Quyền vì Phân Quyền không định nghĩa "ai quản lý
    ai") cũng tự xem được tài liệu, không cần cấp quyền gì thêm. Áp dụng
    cùng cơ chế cho **Hợp Đồng** (mục 4.3) và **Thanh Toán** (mục 4.3, trong
    "Tổng Hợp") — cả 3 module dùng chung field `user.managerUsername`, field
    này được tính lại NGAY khi admin Áp Dụng 1 phiên bản Cơ Cấu Tổ Chức mới
    (không có độ trễ, xem mục 4.4/`orgChart`).
- **Văn Bản Trình / Tờ Trình** — trình văn bản lên cấp trên duyệt; quy trình
  duyệt cấu hình **riêng theo từng loại tờ trình** (không chỉ theo phòng ban
  chung một khuôn) — admin tự thêm/bớt loại tờ trình VÀ danh sách "Độ Khẩn"
  (Bình thường/Gấp/Thượng khẩn) ở màn Biểu Mẫu (mục 7.3). Có bản xem trước quy
  trình duyệt ngay trước khi gửi.
  - **Đề xuất thay thế file** (nhóm bật cờ "Đề xuất thay thế file?" ở
    "🖋️ Nhóm Phê Duyệt Trình/HĐ" — Hệ Thống → 🔀 Quy Trình Nâng Cao — mặc định
    chỉ "Bộ Phận Trợ Lý/Thư Ký", ngay trước TGĐ khi chọn Cấp Phê
    Duyệt Cuối Cùng = TGĐ, nhưng admin gán được cho nhóm bất kỳ) — thay vì chỉ
    duyệt/từ chối, người duyệt ở bước của nhóm này có thể **đề xuất thay thế
    hẳn file tờ trình** (tải file mới kèm ghi chú) — hồ sơ "treo" lại (khoá
    mọi thao tác khác) cho tới khi người tạo tờ trình **Đồng ý** (file mới
    được áp dụng, gửi duyệt lại từ bước 1) hoặc **Không đồng ý** (huỷ đề
    xuất, hồ sơ về NHÁP như bị "Yêu cầu bổ sung" thường).
    **Huỷ đề xuất đang treo (9/2026)**: trước đây chỉ CHÍNH người trình mới gỡ
    được đề xuất, nên người trình nghỉ việc/khoá tài khoản/đi vắng dài ngày là
    tờ trình kẹt vĩnh viễn (mọi thao tác khác đều bị khoá). Nay **Quản Trị Viên
    hoặc chính người đã đề xuất** bấm được nút **"🚫 Huỷ Đề Xuất Thay Thế"**
    ngay trong modal Bút Phê — đề xuất bị gỡ, hồ sơ quay lại xử lý bình thường
    **ở đúng bước duyệt hiện tại** (không reset bước, không đổi trạng thái).
    Người đề xuất cũng **được báo email khi đề xuất bị TỪ CHỐI** (trước đây chỉ
    có email cho nhánh "Đồng ý"), và email báo đề xuất mới ghi **đúng tên người
    đề xuất thật** thay vì luôn ghi "Bộ phận Trợ Lý/Thư Ký".
  - **Xác minh nội dung ở server (9/2026)**: "Loại Tờ Trình" và "Độ Khẩn" gửi
    lên phải khớp ĐÚNG danh mục admin cấu hình (mục 7.3) — trước đây giá trị
    lệch sẽ âm thầm rơi về loại "Khác" (thường ÍT bước duyệt hơn) dù phiếu vẫn
    hiện đúng tên loại. Tiêu đề/Nội dung cũng bị giới hạn độ dài (300/20.000 ký
    tự). Hồ sơ CŨ mang loại đã bị admin xoá khỏi danh mục vẫn sửa được bình
    thường nếu người dùng không đổi loại. Tương tự, nếu **"Cấp Phê Duyệt Cuối
    Cùng"** của 1 tờ trình NHÁP bị admin xoá khỏi danh mục, hệ thống **tự
    chuyển hồ sơ về cấp mặc định hợp lệ** và báo rõ cho người trình khi bấm
    "Sửa & Gửi Lại" — thay vì báo lỗi cứng khiến hồ sơ kẹt NHÁP vĩnh viễn.
  - **Ở bước phê duyệt CUỐI CÙNG** (bước có `currentStep === steps.length` —
    có thể là TGĐ, hoặc bước cuối của cấp GD_PGD/PTGD/Khác nếu tờ trình không
    đi qua lớp Trợ Lý/Thư Ký), người duyệt cũng có lựa chọn tương tự: **"Đề
    xuất thay thế file"** (y hệt cơ chế Trợ Lý/Thư Ký ở trên) hoặc **"Yêu cầu
    bổ sung"** dạng bình luận thường (không kèm file, chỉ trả hồ sơ về NHÁP
    kèm lý do) — tuỳ người duyệt chọn khi hồ sơ đã tới đúng bước cuối cùng
    của quy trình đã chọn.
  - **Nhóm Phê Duyệt Trình & Cấp Phê Duyệt Cuối Cùng tự cấu hình** (10/2026) —
    ở **Hệ Thống → 🔀 Quy Trình Nâng Cao → 🖋️ Nhóm Phê Duyệt Trình/HĐ** (từ
    v23.65 — trước đó là mục 11 trong cây phân quyền của form Sửa Người Dùng),
    admin tự
    **đổi tên/thêm/xoá** các nhóm phê duyệt bổ sung (trước đây cố định 7 nhóm
    Đồng trình/Đồng cấp/Xin ý kiến/Giám Đốc-Phó Giám Đốc/Phó Tổng Giám Đốc/Bộ
    Phận Trợ Lý-Thư Ký/Tổng Giám Đốc, giờ tuỳ ý) — tên nhóm ở đây chính là
    nguồn dữ liệu cho danh sách "Phê duyệt" ở form tạo Văn Bản Trình. Mỗi nhóm
    có 3 cờ admin bật/tắt tự do: **"Chặn quy trình?"** (bật = cộng thêm 1 bước
    duyệt thật; tắt = chỉ là kênh "xin ý kiến" tham khảo song song, không có
    nút Duyệt/Từ chối), **"Chỉ 1 người?"** (nhóm chỉ được gán tối đa 1 thành
    viên — ô chọn dạng danh sách sổ xuống 1 lựa chọn), **"Đề xuất thay thế
    file?"** (người duyệt ở bước của nhóm này có thêm lựa chọn đề xuất thay
    thế toàn bộ tệp tờ trình, xem bên dưới). Cùng màn còn có bảng **"Cấp Phê
    Duyệt Cuối Cùng"** — admin tự đổi tên/thêm/xoá các cấp (trước đây cố định
    Tổng giám đốc/Phó tổng giám đốc/Giám đốc-phó giám đốc/Khác), mỗi cấp gán
    "Nhóm Được Chọn" (nhóm nào hiện ra để tick khi người trình chọn cấp này —
    để trống = mọi nhóm hiện có) và "Nhóm Bắt Buộc" (nhóm nào tự động khoá
    tick sẵn, không được bỏ). Cấp "Phê duyệt khác" có khoá 🔒 (mặc định hệ
    thống, không xoá được, vẫn đổi tên được) để luôn có ít nhất 1 cấp dự
    phòng. Đổi tên/thêm nhóm-cấp KHÔNG ảnh hưởng hồ sơ đã tạo trước đó (quy
    trình mỗi hồ sơ đã chốt cố định lúc tạo).
    **Xoá 1 nhóm giờ tự dọn cấu hình Cấp (từ đợt rà soát cụm Hệ Thống/Admin/
    Cấu Hình)** — trước đây xoá 1 nhóm đang được đặt "Nhóm Bắt Buộc" ở 1 Cấp
    sẽ KHOÁ CỨNG việc tạo hồ sơ ở cấp đó (server luôn báo "thiếu nhóm phê
    duyệt bắt buộc" trong khi form không còn ô nào để tick lại). Nay id nhóm
    bị xoá được gỡ tự động khỏi cả "Nhóm Được Chọn" lẫn "Nhóm Bắt Buộc" của
    MỌI cấp (cả ở giao diện lẫn ở server, kể cả khi gọi thẳng API), hộp thoại
    xác nhận cũng liệt kê đúng những cấp sẽ bị ảnh hưởng. Ngoài ra ràng buộc
    "Nhóm Bắt Buộc phải nằm trong Nhóm Được Chọn" nay **được kiểm tra lại ở
    server**, không chỉ ở giao diện.
  - **Chọn người phê duyệt cụ thể khi nhóm có nhiều người** — nhóm chỉ **đúng
    1 người** → hệ thống tự dùng người đó, KHÔNG hiện hộp chọn. Nhóm có
    **nhiều hơn 1 người** (VD 2 Phó Giám Đốc, nhóm không bật "Chỉ 1 người") →
    khi tick lớp đó, hiện thêm 1 hộp chọn (dropdown) bắt buộc chọn **đúng 1
    người cụ thể** trong nhóm làm người duyệt bước đó (không phải cả nhóm
    cùng duyệt 1 bước). Nhóm chưa gán ai (0 người) thì không gửi được tờ
    trình cho tới khi admin gán thành viên (gán ở đúng dòng nhóm đó, "🖋️ Nhóm
    Phê Duyệt Trình/HĐ" — Hệ Thống → 🔀 Quy Trình Nâng Cao).
  - **🔀 Chuyển Tiếp Xin Ý Kiến (11/2026, áp dụng chung với Hợp Đồng)** —
    người duyệt ở bước HIỆN TẠI (bất kỳ bước nào, không cần admin cấu hình
    trước) chuyển tiếp hồ sơ cho 1 hoặc **nhiều người cùng lúc** (chọn kiểu
    multi-select, cùng phòng ban hay khác phòng ban đều được) để xin ý kiến/
    thông tin/báo cáo, kèm ghi chú tuỳ chọn. Người được chuyển tiếp **chỉ có
    quyền trả lời** (bình luận và/hoặc đính kèm 1 file) lại đúng người đã
    chuyển tiếp cho mình — **không** có quyền Duyệt/Từ chối thay, và có thể
    tự chuyển tiếp tiếp cho người khác nữa (nhiều tầng lồng nhau). Dữ liệu
    lưu dạng mảng phẳng `forwardThreads[]`, mỗi nhánh CHỈ hiển thị cho đúng
    2 người liên quan (người chuyển tiếp + người nhận) — người ở tầng trên/
    dưới không thấy nhánh của nhau, kể cả chuyển tiếp lồng nhiều tầng. Quyết
    định của người duyệt CHÍNH mới tính vào luồng duyệt chính (hiển thị
    ngang trong quy trình); mọi nhánh chuyển tiếp chỉ là kênh tham khảo phụ,
    không ảnh hưởng tới việc hồ sơ có qua được bước hay không. Người được
    chuyển tiếp nhận thông báo chuông + email ngay, và xem lại TOÀN BỘ các
    lần được nhờ (cả Văn Bản Trình lẫn Hợp Đồng) ở khối **"📨 Được Nhờ Cho Ý
    Kiến"** trên Dashboard — bấm vào 1 dòng để mở thẳng đúng hồ sơ đó.
  - **⏰ Quá Hạn Xử Lý (11/2026, áp dụng chung với Hợp Đồng)** — Hệ Thống →
    Cấu Hình Email có khối **"⏰ Cảnh Báo Quá Hạn Xử Lý Phê Duyệt"**, admin tự
    khai 1 hoặc nhiều ngưỡng NGÀY cho riêng Văn Bản Trình (field
    `submissionOverdueDays`, tách biệt hoàn toàn với ngưỡng của Hợp Đồng) —
    để trống (mặc định) = **tắt hẳn tính năng**, khác hẳn nhắc hạn hiệu lực
    hợp đồng (luôn bật). "Quá hạn" ở đây đếm **số ngày hồ sơ CHỜ XỬ LÝ ở
    cùng 1 bước hiện tại** (tính từ lúc bước TRƯỚC vừa được duyệt, hoặc từ
    lúc tạo hồ sơ nếu đang ở bước 1) — **ngược hẳn** ý nghĩa với
    `contractExpiryReminderDays` (đếm ngày CÒN LẠI tới khi hết hiệu lực).
    Ngưỡng NHỎ NHẤT đã vượt → badge "⚠️ Sắp Quá Hạn" (vàng); ngưỡng LỚN NHẤT
    đã vượt → badge "🔴 Quá Hạn Xử Lý" (đỏ) — hiện ngay trên danh sách lẫn
    chi tiết hồ sơ. Mỗi ngày hệ thống tự quét và gửi email nhắc (mỗi ngưỡng
    chỉ nhắc đúng 1 lần) tới người duyệt bước hiện tại + người trình, cộng
    thêm email CC cố định tuỳ chọn (`submissionOverdueCcEmails`). Hồ sơ sang
    bước MỚI thì "đồng hồ chờ" tự tính lại từ đầu (không cộng dồn thời gian
    chờ của bước trước).
  - **Ngày Mong Muốn Phê Duyệt + Gia Hạn (11/2026, áp dụng chung với Hợp
    Đồng)** — form trình/tạo hồ sơ có thêm 1 ô ngày **TUỲ CHỌN** "Ngày Mong
    Muốn Phê Duyệt" (không bắt buộc, để trống thì mọi thứ hoạt động y hệt
    trước đây). Khi có đặt, badge/email "Quá Hạn Xử Lý" ở trên đổi hẳn mốc
    đếm sang ĐÚNG ngày này cho **SUỐT vòng đời hồ sơ** (không phụ thuộc đang
    ở bước mấy, khác cơ chế step-start-time mặc định vốn reset mỗi lần sang
    bước mới). Người duyệt ở bước HIỆN TẠI thấy nút **"⏱️ Gia Hạn Ngày Mong
    Muốn Phê Duyệt"** ngay trong hồ sơ — bấm vào, nhập ngày mới (bắt buộc
    SAU ngày đã đặt) + lý do, áp dụng NGAY không cần ai xác nhận thêm. Người
    được **Chuyển Tiếp Xin Ý Kiến** (mục ngay phía trên) KHÔNG được gia hạn
    trực tiếp — chỉ thấy nút **"⏱️ Đề Nghị Gia Hạn"**, gửi đề nghị (ngày mới
    + lý do) lên đúng người duyệt bước hiện tại; người duyệt nhận banner đề
    nghị ngay trong hồ sơ, tự quyết "✅ Đồng Ý" (áp dụng luôn, giống hệt gia
    hạn trực tiếp) hoặc "❌ Từ Chối" (giữ nguyên, báo lại người đã đề nghị).
    Chỉ 1 đề nghị được treo cùng lúc trên 1 hồ sơ. Mỗi lần gia hạn thành
    công đều ghi lại lịch sử (ngày cũ/mới, lý do, người áp dụng, người đề
    nghị nếu có) và tự reset "đã nhắc" để job email nhắc quá hạn tính lại
    đúng từ mốc mới.
- **Công Việc** — giao việc, theo dõi tiến độ; có thể tự sinh từ ý kiến chỉ
  đạo trong Văn Bản Trình (xác nhận thủ công, không tự động tạo âm thầm).
  **Đổi người thực hiện khi đang "Đang thực hiện" (từ 9/2026)**: sửa lại
  "Người Thực Hiện" của 1 việc đang ở trạng thái Đang thực hiện sẽ tự động
  đưa việc về lại Cần làm + xoá các việc con đã tạo dở — người MỚI được gán
  phải tự bấm "Nhận việc" lại từ đầu, không thừa hưởng ngầm tiến độ của
  người cũ. **Từ 9/2026 (bổ sung)**: đổi người nhận lúc này còn tự HUỶ LUÔN
  mọi yêu cầu Xin Gia Hạn/Xin Huỷ còn đang treo của người nhận CŨ — trước đó
  các yêu cầu này vẫn tồn tại sau khi đổi người, khiến người nhận MỚI bị
  chặn "Hoàn thành" vô cớ vì 1 yêu cầu không còn liên quan gì tới mình nữa.
  **Từ 10/2026**: việc dọn yêu cầu treo này áp dụng cho **MỌI trạng thái** khi
  đổi người thực hiện, không chỉ lúc đang "Đang thực hiện" — người nhận việc
  gửi được Xin Gia Hạn/Xin Huỷ ngay khi việc còn "Cần làm", nên bản vá cũ (chỉ
  phủ nhánh Đang thực hiện) vẫn để lọt đúng bế tắc đó cho việc chưa nhận.
  **Chặn tự duyệt việc tự giao cho bản thân (9/2026, rà soát chuyên sâu
  "tạo≠duyệt")**: Duyệt/Từ chối yêu cầu Xin Gia Hạn/Xin Huỷ chỉ người GIAO
  việc (`assignedBy`) mới thao tác được — nhưng người có `taskEdit` vẫn có
  thể TỰ GIAO việc cho chính mình (`assignedBy === assignedTo`), khi đó họ
  vừa là người nhận việc gửi yêu cầu vừa là người duyệt. Nay chặn: người giao
  việc KHÔNG tự duyệt/từ chối được yêu cầu do CHÍNH MÌNH gửi (tức việc đó
  đang tự giao cho bản thân) — kể cả admin không có ngoại lệ ở đây. **Từ
  11/2026**: ngoài chặn tự duyệt này, `resolvePendingTaskAction()` còn bỏ hẳn
  nhánh admin-bypass gia hạn/huỷ nói chung — chỉ ĐÚNG `task.assignedBy` mới
  quyết định được, admin không giữ vai `assignedBy` của việc đó sẽ không còn
  tự xử lý thay được nữa (trước đây admin có thể, nay không còn ngoại lệ nào).
- **Biên Bản Họp** — lập biên bản, có thể chọn 1 lịch Đặt Phòng Họp có sẵn để
  tự điền thông tin cơ bản. **Xem/Tải/In khớp nội dung (từ 9/2026)** — trước
  đây màn "Xem" và file Tải/khung In dựng HTML riêng biệt, lệch cả nội dung
  (bản Xem thiếu chân ký Thư Ký/Chủ Trì, bản Tải thiếu cột "Giao việc") lẫn
  định dạng; nay dùng chung đúng 1 bộ nội dung, chỉ khác bản Xem có thêm cột
  trạng thái/nút "📌 Giao việc" (không có ý nghĩa trên bản chính thức nên bản
  Tải/In bỏ cột này), cả 2 đều có khối chân ký "Thư Ký"/"Chủ Trì" xếp ngang
  hàng, căn giữa cân đối (cùng kiểu bố cục với Phiếu Phê Duyệt của Đăng Ký
  Xe/Văn Bản Trình/Văn Phòng). **Giao việc lại cho đầu việc bị lỗi (9/2026)**:
  bấm "Giao việc" trước đây chỉ chạy được ĐÚNG 1 LẦN cho cả biên bản — nếu 1
  vài Ý Kiến Chỉ Đạo không sinh được Công Việc (tài khoản khai ở "Thành phần
  tham dự" không hợp lệ/đã khoá) thì không có cách nào giao lại nữa. Nay sửa
  đúng lại thông tin người thực hiện rồi bấm "Giao việc" lần nữa: hệ thống
  chỉ giao lại đúng (các) đầu việc còn thiếu, không tạo trùng các đầu việc đã
  giao thành công trước đó. **Trạng thái "đã giao việc" do hệ thống tự quản (từ
  10/2026)** — cờ khoá biên bản ("đã giao việc", khoá sửa/xoá với mọi người trừ
  Admin) và cờ "dòng chỉ đạo này đã sinh Công Việc" chỉ được bật bởi CHÍNH thao
  tác "📌 Giao việc"; biên bản vừa lập luôn ở trạng thái chưa giao việc bất kể
  dữ liệu gửi lên — trước đây có thể tạo ra biên bản tự khoá ngay từ đầu, không
  ai (kể cả Admin) sửa/xoá được nữa.
- **Truyền Thông Nội Bộ** — 5 sub-tab dùng chung 1 collection bài đăng, phân
  biệt bằng loại: 📰 Nhịp Sống HCRC (tin tức công ty), 🎓 Đào Tạo (thông báo
  lớp học, liên kết LMS bên dưới), 💼 Tuyển Dụng (đăng tin + nhân viên giới
  thiệu ứng viên), 💬 Góc Chia Sẻ, 🤝 HCRC Đồng Hành (hỏi & đáp riêng tư 1-1
  với Nhân Sự — nhân viên gửi câu hỏi về chế độ/quy định, phía Nhân Sự trả lời
  qua "Quản Lý & Phản Hồi Ý Kiến", xem mục 4.5; 1 hỏi–1 đáp không trao đổi
  nhiều lượt; danh sách "Chủ Đề" admin tự thêm/bớt/đổi nhãn ở màn Biểu Mẫu).
  Bình luận/thả tim/ghi nhận đã xem mở cho mọi người; chỉ việc **đăng bài**
  mới cần quyền riêng theo từng loại.
  - **Góc Chia Sẻ dùng chung khung "kiểu Facebook" với Nhịp Sống HCRC (từ
    9/2026)** — bình luận/thả tim ngay trên thẻ bài (không cần mở "Chi
    tiết"), top 5 bình luận nổi bật (2 mới nhất + 3 nhiều thích nhất), nút
    "🕐 Mới nhất"/"🔥 Tương tác nhiều" (bài nhiều bình luận+thích lên đầu, lựa
    chọn sắp xếp của Góc Chia Sẻ và Nhịp Sống HCRC tách riêng, không ảnh
    hưởng nhau), người có quyền duyệt (internalPostApprove/Admin) thấy khung
    kiểm duyệt bình luận bị gắn cờ nhạy cảm VÀ nút Duyệt/Từ chối/Yêu Cầu Bổ
    Sung ngay trên thẻ (trước đây chỉ có ở khung liệt kê tĩnh của Góc Chia
    Sẻ, nay áp dụng chung cho cả Nhịp Sống HCRC). Dashboard 4 thẻ + ô lọc
    trạng thái của Góc Chia Sẻ không đổi.
  - **Góc Chia Sẻ: CHỈ nhúng link YouTube, KHÔNG tải file video lên (10/2026)**
    — vẫn dùng chung khung soạn bài "Ảnh/Video" với Nhịp Sống HCRC, nhưng nút
    "⬆️ Tải video lên" đã ẩn hẳn ở tab Góc Chia Sẻ, chỉ còn "▶️ Dán link
    YouTube" (Nhịp Sống HCRC/NEWS giữ nguyên cả 2 cách). Server chặn lại y
    hệt (không chỉ ẩn giao diện); bài Góc Chia Sẻ cũ lỡ có video tải lên từ
    trước đợt này vẫn sửa/xoá/giữ nguyên được, chỉ chặn thêm video tải lên
    MỚI.
  - **Nhịp Sống HCRC/Góc Chia Sẻ: CHỈ còn đính kèm ẢNH, đã bỏ ô tải tài liệu
    (11/2026)** — ô "Tệp Đính Kèm" (tài liệu pdf/docx/xlsx, field `attachment`)
    đã bỏ hẳn khỏi form soạn bài của 2 loại này; 2 loại bài này giờ CHỈ còn
    đính kèm minh họa qua gallery ảnh (`images[]`/`coverImage`, tối đa 8 ảnh,
    xem mục ngay trên) — không còn cách đính kèm tài liệu nào khác. Server
    chặn lại y hệt (không chỉ ẩn giao diện): nếu payload `attachment` gửi lên
    không phải ảnh (`fileType` không bắt đầu `image/`) sẽ bị từ chối. Bài cũ
    lỡ có tài liệu đính kèm từ trước đợt này vẫn giữ nguyên/xem/tải được bình
    thường (chỉ chặn gán tài liệu MỚI không phải ảnh khi sửa bài), không mất
    dữ liệu lịch sử. Đào Tạo/Tuyển Dụng (vẫn dùng chung moduleKey upload
    `'internal'` cho tài liệu khoá học/CV ứng viên) không bị ảnh hưởng.
  - **Bắt buộc tiêu đề/nội dung + trần độ dài (rà soát chuyên sâu vòng 2,
    9/2026)** — bài đăng nay bắt buộc có tiêu đề (tối đa 300 ký tự) và nội
    dung (tối đa 20.000 ký tự) ở CẢ lúc tạo lẫn lúc sửa (không còn tạo/sửa
    được bài trống nếu bỏ qua giao diện). Bình luận (thêm/sửa) giới hạn 5.000
    ký tự/bình luận, cùng mức trần đã áp cho câu hỏi/trả lời HCRC Đồng Hành.
  - **📌 Gỡ Ghim (từ 9/2026)** — bài NEWS/TRAINING/REWARD đang ghim lên trang
    chủ nay gỡ ghim được ngay (nút "📌 Gỡ Ghim" cạnh nút Ẩn, cùng quyền người
    tạo ghim từ đầu — internalPostApprove/Admin) mà không cần Ẩn cả bài; trước
    đây chỉ hết hạn ghim tự động hoặc Ẩn hẳn (mất luôn hiển thị bình thường)
    mới gỡ được vị trí ghim.
  - **Xoá bài (Admin, từ 9/2026)** — nút "Xóa" (Admin-only) dọn được bài
    Nháp/Đã từ chối/spam vào Thùng Rác (khôi phục được); trước đây các trạng
    thái này không có cách xoá nào (Ẩn chỉ áp dụng bài đã đăng — APPROVED).
  - **Đào Tạo (LMS)** — Lớp Học (tạo/danh sách/ghi kết quả) + Đăng Ký Của Tôi +
    Kho Tài Liệu + Lộ Trình Thăng Tiến (danh sách lớp bắt buộc, chỉ xác nhận
    hoàn thành khi đã Đạt hết) + Ngân Hàng Câu Hỏi. 2 mức quyền: quản lý toàn
    quyền (tạo lớp/tài liệu/bài test/lộ trình) và giảng viên (chỉ quản lý
    roster/kết quả đúng lớp được gán).
    - **Ngân Hàng Câu Hỏi — 4 loại câu hỏi**: 1 đáp án đúng (SINGLE), nhiều
      đáp án đúng (MULTI — cả 2 loại này hỗ trợ 1 ảnh minh hoạ đề bài tuỳ
      chọn, KHÔNG phải "loại câu hỏi hình ảnh" riêng), **Nghị Luận** (ESSAY —
      người làm bài tự viết câu trả lời, không có đáp án lựa chọn, trainer
      chấm tay), **Kéo Thả Hình** (IMAGE_DRAG_DROP — mỗi đáp án là 1 ẢNH
      riêng thay vì text, kéo-thả hoặc bấm chọn để trả lời, chấm tự động y hệt
      loại nhiều đáp án đúng). Excel Nhập/Xuất hàng loạt CHỈ hỗ trợ 2 loại
      SINGLE/MULTI — 2 loại mới chỉ tạo được qua giao diện Test Builder.
    - **Chấm tay câu Nghị Luận**: bài test có ÍT NHẤT 1 câu Nghị Luận thì
      Đạt/Không Đạt **KHÔNG có ngay khi học viên nộp bài** — hệ thống tự
      chấm trước phần trắc nghiệm/kéo-thả, học viên thấy "⏳ Chờ chấm nghị
      luận" cho tới khi giảng viên/Nhân Sự phụ trách đào tạo vào mục
      **"📝 Cần Chấm Nghị Luận"** (trong sub-tab Ngân Hàng Câu Hỏi) chấm
      điểm từng câu — lúc đó điểm mới cộng dồn và Đạt/Không Đạt mới chốt
      (so với Điểm Đạt của lớp). Bài test không có câu Nghị Luận nào thì
      không đổi gì — vẫn có kết quả ngay như trước.
      **Chốt Điểm Đạt ngay lúc nộp bài (từ 9/2026)**: hệ thống lưu lại
      snapshot Điểm Đạt của lớp TẠI THỜI ĐIỂM học viên nộp bài — nếu giảng
      viên sửa Điểm Đạt của lớp SAU KHI đã có bài nộp nhưng TRƯỚC KHI chấm
      xong câu Nghị Luận, Đạt/Không Đạt vẫn tính đúng theo ngưỡng lúc nộp
      bài (không bị tính nhầm theo ngưỡng mới). Bài nộp từ trước bản vá này
      (chưa có snapshot) tự dùng lại Điểm Đạt hiện tại của lớp, không lỗi.
    - **Gợi ý học viên chưa hoàn thành khi tổ chức lại lớp** (từ v23.53):
      lớp mới gắn cùng Chương Trình (`courseId`) với 1/nhiều lớp cũ đã có
      học viên KHÔNG ĐẠT — mở modal "➕ Thêm Học Viên" của lớp mới sẽ tự
      hiện khối gợi ý màu vàng liệt kê đúng những học viên **chưa từng ĐẠT**
      ở bất kỳ lớp nào cùng Chương Trình đó (đã ĐẠT 1 lần thì coi như xong,
      không gợi ý lại dù có lần KHÔNG ĐẠT khác trước đó), bấm "+" từng người
      hoặc "+ Thêm tất cả" để đưa vào danh sách tạm rồi xác nhận thêm vào lớp
      như bình thường. Tài khoản đã bị khoá vẫn bị loại khỏi gợi ý (khớp đúng
      luật loại tài khoản khoá dùng chung toàn hệ thống). Tính năng thuần
      phía giao diện — chỉ tính từ dữ liệu Lớp Học/Đăng Ký đã tải sẵn, không
      thêm route/quyền mới.
    - **🔒 Đóng / 🔓 Mở Lại Đăng Ký 1 lớp học (từ 9/2026)** — nút ngay trên
      dòng lớp ở danh sách Lớp Học, dành cho người quản lý đào tạo hoặc giảng
      viên được gán đúng lớp đó. Đóng đăng ký = **dừng nhận học viên tự đăng
      ký** (nhân sự/giảng viên vẫn "➕ Thêm Học Viên" tay được), mở lại bất cứ
      lúc nào. Trước đây trạng thái lớp luôn là "đang mở" và không có cách
      dừng sớm — muốn chặn chỉ còn cách sửa hạn đăng ký/sĩ số. **Khác hoàn
      toàn** "▶️ Bắt Đầu Lớp / ⏹️ Kết Thúc Lớp" (vòng đời BUỔI HỌC của lớp
      Offline) — 2 khái niệm độc lập, không ảnh hưởng nhau.
    - **Huỷ Đăng Ký → Duyệt Huỷ** — học viên (không phải Admin) bấm nút "Huỷ
      Đăng Ký" ở tab "📝 Đăng Ký Của Tôi" (chỉ hiện khi đăng ký đang "Đã đăng
      ký", chưa có kết quả) KHÔNG có hiệu lực ngay — chỉ tạo 1 yêu cầu huỷ
      đang chờ duyệt (`pendingCancellation`, chỉ gửi được 1 yêu cầu/lượt).
      Nhân Sự phụ trách đào tạo (quyền quản lý đào tạo) hoặc Admin xử lý ở
      khối "⏳ Yêu Cầu Huỷ Đăng Ký Đang Chờ Duyệt" (đầu tab "🏫 Lớp Học") —
      nút "Duyệt Huỷ" CHỈ dành cho quyền quản lý đào tạo/Admin, giảng viên
      phụ trách lớp KHÔNG bấm được dù đang quản lý đúng lớp đó. Admin tự huỷ
      đăng ký (hộ ai đó hoặc của chính mình) thì có hiệu lực NGAY, không qua
      bước duyệt này.
    - **Duyệt yêu cầu huỷ đăng ký khi học viên ĐÃ có kết quả (v23.68)** —
      học viên xin huỷ đăng ký rồi vẫn kịp thi và có kết quả Đạt/Không Đạt
      trước khi Nhân Sự bấm duyệt: hệ thống nay **chặn lượt duyệt huỷ đó**
      (báo rõ lý do) thay vì âm thầm chuyển đăng ký sang "Đã huỷ" và **xoá
      trắng kết quả đã thi** (không có đường khôi phục, kéo theo mất điều
      kiện Đạt của Lộ Trình Thăng Tiến/Tân Binh). Người duyệt dùng nút "Từ
      chối" để gỡ yêu cầu huỷ đang treo. Ngoài ra mọi lượt ghi kết quả (chấm
      tay lẫn tự động chấm) đều tự dọn yêu cầu huỷ còn treo.
    - **↩️ Thu Hồi Xác Nhận (Lộ Trình Thăng Tiến, từ 9/2026)** — quản lý đào
      tạo xác nhận nhầm người/nhầm cấp nay thu hồi lại được: gõ username vào
      ô tra cứu của lộ trình → nút "↩️ Thu Hồi Xác Nhận Cấp N". Chỉ thu hồi
      được **mốc cao nhất** đã xác nhận (muốn thu hồi cấp dưới thì thu hồi
      cấp trên trước, giữ chuỗi bậc liền mạch); mốc bị thu hồi vào Thùng Rác
      (khôi phục được), sau đó xác nhận lại bình thường.
    - **🔄 Đánh Giá Lại Giai Đoạn 3 (Lộ Trình Tân Binh, từ 9/2026)** — hồ sơ
      đã chấm "Không đạt" trước đây là ngõ cụt vĩnh viễn (không cấp được
      chứng chỉ, cũng không đánh giá lại được). Nay khối "Đánh Giá Giai Đoạn
      3" hiện lại các hồ sơ Không Đạt kèm 2 nút "🔄 Đánh Giá Lại" — **bắt
      buộc nhập lý do**, kết quả cũ lưu vào lịch sử đánh giá của hồ sơ. Không
      áp dụng cho hồ sơ đang Đạt hoặc đã cấp chứng chỉ.
    - **Chặn xoá danh mục còn đang được tham chiếu (từ 9/2026)** — xoá Bài
      Test còn gán cho lớp / Chương Trình còn được lớp học, kế hoạch đào tạo,
      lộ trình thăng tiến hoặc lộ trình tân binh sử dụng / Lộ Trình Thăng
      Tiến đã có mốc xác nhận của nhân viên nay bị **chặn kèm thông báo nêu
      rõ nơi đang dùng**, thay vì xoá được vô điều kiện rồi khoá cứng luồng
      thi/xác nhận đang chạy. Gỡ tham chiếu xong xoá lại bình thường (quyền
      xoá vẫn chỉ Quản Trị Viên như trước). **Mở rộng thêm Lớp Học/Tài Liệu
      Đào Tạo (rà soát chuyên sâu vòng 2, 9/2026)**: xoá 1 **Lớp Học** còn
      **bất kỳ Đăng Ký nào** (mọi trạng thái, kể cả đã huỷ/đã có kết quả) bị
      chặn — trước đây xoá được dù đã có học viên Đạt/Không Đạt, làm mất điều
      kiện Đạt đã thi thật không đường khôi phục ngoài Thùng Rác của chính
      lớp đó. Xoá 1 **Tài Liệu Đào Tạo** đang nằm trong giáo trình bắt buộc
      của bất kỳ **lớp ONLINE nào chưa kết thúc** cũng bị chặn (liệt kê rõ
      tên lớp đang dùng) — tài liệu chỉ xoá được khi không còn lớp ONLINE
      nào (chưa kết thúc) cần tới nó.
    - **"Học xong mới thi" gác đủ CẢ 2 chiều — đăng ký lẫn nộp bài (rà soát
      chuyên sâu vòng 2, 9/2026)** — trước đây chỉ chặn NỘP BÀI của lớp
      OFFLINE (đợi giảng viên "Kết Thúc Lớp") và lớp ONLINE chỉ kiểm tài
      liệu bắt buộc, chưa kiểm **giờ kết thúc lớp**: đăng ký 1 lớp ONLINE
      trong tương lai (không gắn giáo trình bắt buộc) rồi gọi thẳng nộp bài
      là được chấm ngay dù lớp chưa hề diễn ra. Nay nộp bài lớp ONLINE bắt
      buộc **phải qua giờ kết thúc lớp** (giống hệt điều kiện hiện nút "Vào
      Làm Bài Test" ở giao diện) mới được server chấp nhận. Đồng thời **đăng
      ký** cũng không còn vào được 1 lớp **đã kết thúc** nữa (OFFLINE: giảng
      viên đã bấm "Kết Thúc Lớp"; ONLINE: đã qua giờ kết thúc) — nút "Đăng
      Ký" tự ẩn, hiện "Lớp học đã kết thúc" thay vào đó.
    - **Gán bài test SAU KHI đã chấm tay bị chặn (rà soát chuyên sâu vòng 2,
      9/2026)** — 1 lớp CHƯA gán bài test được chấm tay (Đạt/Không Đạt) bình
      thường; nếu sau đó người quản lý đào tạo sửa lớp để **gán bài test
      mới**, hệ thống nay kiểm tra: nếu lớp đã có đăng ký được chấm TAY từ
      trước, thao tác gán test bị **chặn kèm cảnh báo rõ** (thay vì âm thầm
      hợp thức hoá 1 kết quả "Đạt" chưa từng thi thật) — cần xử lý lại các
      đăng ký chấm tay đó trước (huỷ hoặc giữ nguyên không gán test).
    - **"Bắt Buộc Hoàn Thành" video/PDF không còn tin số liệu người xem tự
      khai (rà soát chuyên sâu vòng 2, 9/2026)** — trước đây thời lượng
      video/số trang PDF (mẫu số để tính "đã xem đủ") lấy nguyên từ mỗi lượt
      báo cáo tiến độ của NGƯỜI XEM, có thể giả mạo để hoàn tất ngay không
      cần xem gì. Nay: **Video** — người quản lý đào tạo/giảng viên phải nhập
      tay "Thời Lượng Video (giây)" THẬT khi thêm tài liệu (trường bắt buộc
      mới ở form "➕ Thêm Tài Liệu Vào Kho"), server dùng ĐÚNG giá trị này làm
      mẫu số cho mọi học viên, không còn tin số giây người xem gửi lên. **PDF**
      — số trang THẬT được server tự tính từ chính tệp vừa tải lên (đọc file
      PDF thật), không tin số trang client khai. Người xem chỉ còn ảnh hưởng
      tới TIẾN ĐỘ (đã xem tới giây/trang nào), không còn ảnh hưởng gì tới
      MẪU SỐ hoàn thành.
    - **Danh Sách Được Mời không còn công khai (từ 9/2026)** — danh sách
      username được mời vào 1 lớp giới hạn nay chỉ trả đầy đủ cho quản lý đào
      tạo/Admin/giảng viên phụ trách lớp đó; người khác vẫn biết "lớp này
      giới hạn theo danh sách mời" và biết mình có được mời hay không, nhưng
      không đọc được ai khác trong danh sách.
    - **Gate module ở server (từ 9/2026)** — tắt module "Truyền Thông Nội Bộ"
      cho 1 tài khoản (mục 0 "Khối Truy Cập" của màn Phân Quyền) nay chặn
      **toàn bộ 16 loại dữ liệu** của module (bài đăng, tuyển dụng, lớp học,
      đăng ký, chương trình, tài liệu, bài test, bài làm, kế hoạch, 2 loại lộ
      trình, hội nhập tân binh, HCRC Đồng Hành...) ở tầng API, không chỉ ẩn
      tab ở giao diện — trước đây chỉ bài đăng bị chặn thật.
  - **💼 Tuyển Dụng** — đăng tin (cần quyền `internalRecruitmentCreate`) +
    nhân viên bất kỳ tự giới thiệu ứng viên (kèm CV) cho 1 tin còn mở.
    - **Chống trùng giới thiệu (rà soát chuyên sâu vòng 2, 9/2026)** — giới
      thiệu 1 ứng viên (trùng Số Điện Thoại HOẶC Email, không phân biệt hoa/
      thường/khoảng trắng thừa) cho **CÙNG 1 tin tuyển dụng** nay bị **chặn**
      (báo rõ "ứng viên này đã được giới thiệu cho vị trí này"), kể cả khi 2
      người giới thiệu KHÁC NHAU cùng giới thiệu 1 ứng viên — trước đây không
      chống trùng, hàng chờ xét của bộ phận tuyển dụng dễ bị loãng bởi các
      lượt giới thiệu lặp. Giới thiệu ứng viên đó cho 1 vị trí KHÁC vẫn bình
      thường (chỉ so trong cùng 1 tin).
    - **Cập nhật trạng thái ứng viên** (Mới/Đã liên hệ/Đã tuyển/Từ chối) —
      người giữ `internalRecruitmentCreate` cập nhật được cho MỌI lượt giới
      thiệu (không riêng tin do mình đăng). **Chặn tự cập nhật ứng viên do
      chính mình giới thiệu (9/2026, rà soát chuyên sâu "tạo≠duyệt")**: giới
      thiệu ứng viên mở cho mọi người có `internalRecruitmentCreate`, nên
      người TỰ giới thiệu 1 ứng viên KHÔNG được tự xử lý luôn trạng thái ứng
      viên đó — phải nhờ đồng nghiệp khác cùng giữ quyền xử lý hộ.
    - **Xoá tin tuyển dụng (11/2026)**: `internalRecruitmentCreate` tự xoá
      được tin (không cần thêm quyền Admin nữa) — đúng tinh thần "hộp thư
      chung" như sửa/đóng/ghim đã có từ trước.
  - **📝 Quản Lý Nhịp Sống HCRC** (`internalNewsManage`, 11/2026) — quyền
    RIÊNG cho sửa + xoá (mọi trạng thái) bài đăng Nhịp Sống HCRC của NGƯỜI
    KHÁC, dành cho người quản lý đội Truyền Thông — không đụng tới "Góc chia
    sẻ"/bài Đào Tạo. Cấp ở Phân Quyền → cây phân quyền → mục "8. Truyền Thông
    Nội Bộ". **Nút "✏️ Sửa" (11/2026, theo yêu cầu người dùng)**: trước đây
    CHỈ sửa được khi bài còn Nháp/Yêu cầu bổ sung — nay mở thêm cho bài ĐÃ
    ĐĂNG CÔNG KHAI (tác giả, admin, hoặc `internalNewsManage` với bài NEWS
    đều sửa được), sửa xong **giữ nguyên trạng thái đang đăng**, không quay
    lại hàng chờ duyệt.

### 4.2. Yêu Cầu Hành Chính Tự Phục Vụ

Nhóm module nhân viên **tự tạo yêu cầu cho chính mình** (đăng ký xe, đặt
phòng, xin cấp phát...) — khác nhóm 4.1 ở chỗ đây không phải công việc chuyên
môn hằng ngày mà là các yêu cầu hậu cần phát sinh không đều đặn.

- **Đăng Ký Xe** — đăng ký sử dụng xe công ty, qua quy trình duyệt theo phòng
  ban. Danh sách "Mục Đích Sử Dụng" admin tự thêm/bớt/đổi nhãn ở màn Biểu Mẫu.
  4 sub-tab: **🚗 Đăng Ký Xe** (tạo/xử lý phiếu), **🗓️ Lịch Xe** (lưới CHỈ XEM
  lịch trống/bận từng lái xe, **3 chế độ Ngày/Tuần/Tháng** từ v22.6 — giống
  hệt Lịch Họp: chế độ **Ngày** là lưới giờ chi tiết như trước (cột = lái xe,
  hàng = khung giờ 30 phút 07:00-19:00, ô đỏ = lái xe đó đang có phiếu chưa bị
  từ chối/huỷ trùng khung giờ, ô trắng = trống, bấm ô đỏ xem nhanh thông tin
  phiếu), chế độ **Tuần/Tháng** chỉ xem TỔNG QUAN (mỗi ô ngày hiện số chuyến
  đã có theo từng lái xe, bấm 1 ô ngày nhảy thẳng về chế độ Ngày của đúng ngày
  đó) — **không** đặt/kéo-chọn lịch trực tiếp ở bất kỳ chế độ nào, biển số/lái
  xe cụ thể vẫn do Phòng Hành Chính phân công khi xử lý duyệt), **🧑‍✈️ Lái Xe**
  (lái xe tự xác nhận chuyến được phân công — mỗi thẻ chuyến hiện thẳng **"Người
  đặt xe"** + nút **"👁️ Xem Phiếu"** mở ngay Phiếu Phê Duyệt đầy đủ — người đăng
  ký/người sử dụng trực tiếp + SĐT, lộ trình di chuyển đầy đủ điểm đón-điểm đến,
  mục đích/nội dung — theo phản hồi người dùng "lái xe chưa nhìn thấy thông tin
  người đặt xe và điểm đón điểm đi"; quyền xem/tải Phiếu của đúng tài xế được
  gán đã có sẵn từ trước — v9/2026 task #145 — bản vá này chỉ thêm LỐI VÀO ngay
  tại tab Lái Xe, không đổi phạm vi quyền), **📊 Báo Cáo** (từ v22.6, CHỈ
  người quản lý thấy — admin/quyền xem xe toàn công ty/người duyệt ở bất kỳ
  phòng ban nào — thẻ tổng hợp số phiếu/đã duyệt/đang chờ/bị từ chối/tổng KM,
  thanh tỷ lệ theo Phòng Ban và theo Lái Xe, lọc theo khoảng ngày đi). Từ
  v23.4, tab Báo Cáo có thêm: **bảng số liệu xu hướng theo kỳ** (mỗi dòng =
  1 kỳ, cột Số Chuyến + Số KM, pill filter chọn 1 trong 5 kỳ **Ngày/Tuần/
  Tháng/Quý/Năm** — khác Lịch Xe ở trên là lưới xem lịch trực quan, đây là
  bảng thống kê xu hướng; đợt 9/2026 đổi từ biểu đồ SVG cột+đường sang bảng
  số liệu thuần văn bản theo phản hồi người dùng — biểu đồ cũ bị vỡ hình khi
  số kỳ hiển thị nhiều, bảng số liệu gọn và không phụ thuộc việc render đồ
  hoạ co giãn), **bảng "Lịch Sử Đánh Giá Chuyến"** (mã phiếu, lái xe, người đăng ký
  đã đánh giá, thời điểm đánh giá, số km thực tế, nhận xét) và **bảng "Lịch
  Sử Xác Nhận Của Lái Xe"** (mã phiếu, lái xe, thời điểm xác nhận nhận
  chuyến, thời điểm kết thúc chuyến, số km lái xe tự báo cáo) — trả lời trực
  tiếp câu hỏi "ai đánh giá lái xe nào, ở phiếu nào" và "lái xe xác nhận/kết
  thúc phiếu nào, lúc nào" mà trước đó chỉ xem được từng phiếu riêng lẻ.
  **"Phần Dành Cho Phòng Hành Chính" (phân công xe lúc xử lý duyệt)** — CHỈ
  Người Điều Hành Xe (`perms.carDispatch`)/Admin mới thấy/sửa được mục này khi
  duyệt (người khác trong luồng duyệt vẫn Duyệt/Từ chối bình thường, không
  đụng được tới các ô dưới đây). Ô **"Loại xe cụ thể"** là `<select>` chọn từ
  danh mục `carVehicleTypes` (Admin tự thêm/xoá ở "🗂️ Quản Lý Danh Mục" →
  "🚗 Quản Lý Danh Mục Loại Xe Cụ Thể") — mỗi mục thường gắn sẵn 1 **Biển Kiểm
  Soát (BKS) cố định**, chọn mục đó sẽ **tự động điền BKS tương ứng** (BKS vẫn
  có thể sửa tay lại nếu cần, VD dùng xe dự phòng). Mục đánh dấu **"Là Xe
  Taxi"** không có BKS cố định — chọn mục này sẽ **ẩn ô BKS, hiện thêm ô
  "Hãng Taxi"** (chọn từ danh mục `carTaxiCompanies`, Admin tự thêm/xoá ở panel
  "🚕 Quản Lý Danh Mục Hãng Taxi" ngay cạnh) để ghi nhận hãng taxi thuê ngoài
  thay vì xe công ty. Đổi qua lại giữa Taxi/không-Taxi (kể cả ở "🔁 Đổi Tài
  Xế-Xe" sau khi phiếu đã duyệt xong) tự động dọn sạch BKS/Hãng Taxi cũ không
  còn phù hợp, tránh để sót dữ liệu gây hiểu nhầm.
  **"🏁 Kết Thúc Chuyến" (lái xe) + "⭐ Đánh Giá" (người đăng ký, bắt buộc để
  hoàn thành)**: trước đây phiếu `APPROVED` là trạng thái cuối cùng với xe (chỉ
  còn Hủy Chuyến/Đổi Tài Xế-Xe). Nay sau khi lái xe đã "✅ Xác Nhận Đăng Ký"
  (sub-tab "🧑‍✈️ Lái Xe"), nút đó được thay bằng **"🏁 Kết Thúc Chuyến"** —
  lái xe bấm, nhập **số km thực tế đã đi**, phiếu chuyển **"⏳ Chờ Đánh Giá"**
  (`AWAITING_EVALUATION`). Lúc này **chỉ đúng người đăng ký phiếu** (không cho
  admin/Người Điều Hành Xe làm hộ, kể cả khi có quyền) mới thấy nút **"⭐ Đánh
  Giá (bắt buộc)"** ở dòng danh sách — xem lại số km lái xe báo cáo, **có thể
  chỉnh lại nếu cần** (VD lái xe đi vòng/tính nhầm), thêm nhận xét (không bắt
  buộc), xác nhận xong phiếu mới chuyển **"✅ Hoàn Thành"** (`COMPLETED`) —
  đây là bước bắt buộc, phiếu KHÔNG được tính là hoàn thành nếu chưa qua Đánh
  Giá. Số km lái xe nhập ban đầu luôn được giữ lại (không bị ghi đè) để đối
  chiếu về sau, kể cả khi người đăng ký chỉnh lại số km hiển thị chính thức.
  Bắt buộc phải "Xác Nhận Đăng Ký" trước mới "Kết Thúc Chuyến" được (không thể
  bỏ qua bước xác nhận). Phiếu Phê Duyệt (xem/tải) vẫn dùng được bình thường ở
  cả 2 trạng thái mới này, có thêm mục "Kết Thúc Chuyến / Đánh Giá" hiện số km
  + nhận xét khi đã có.
  **Đánh giá 1-5 sao (từ 9/2026)** — trước đây "⭐ Đánh Giá" chỉ có ô số km +
  nhận xét tự do, không có mức đánh giá rõ ràng nào. Nay modal Đánh Giá thêm
  widget **1-5 sao** (bấm chọn), ứng đúng 5 nhãn cố định: 1 sao = "Không hài
  lòng", 2 = "Chưa hài lòng", 3 = "Đạt yêu cầu", 4 = "Tốt", 5 = "Rất tốt" —
  **bắt buộc chọn 1 mức mới xác nhận đánh giá được**. Chọn **1-4 sao** hiện
  thêm câu hỏi **"Điều gì cần thay đổi?"** (tích chọn NHIỀU lý do từ danh mục
  quản trị — mặc định 5 lý do: Thái độ và tác phong lái xe, Đúng giờ, Kỹ năng
  lái xe và an toàn, Vệ sinh xe, Tình trạng kỹ thuật và tiện nghi xe): **1-2
  sao BẮT BUỘC chọn ít nhất 1 lý do** mới đánh giá được, **3-4 sao KHÔNG bắt
  buộc**, **5 sao ẩn hẳn câu hỏi** này. Server luôn tự kiểm tra lại độc lập
  đúng 3 quy tắc trên (không tin dữ liệu client gửi lên) — kể cả khi 5 sao mà
  client cố tình gửi kèm danh sách lý do, server tự xoá sạch. Danh mục lý do
  quản trị tự sửa (thêm/sửa/xoá) ở **Hệ Thống → ⚙️ Quản Trị → 🗂️ Quản Lý Danh
  Mục → "⭐ Quản Lý Danh Mục Lý Do Đánh Giá Chuyến Xe"**, cùng khuôn các danh
  mục phẳng khác (VD Hãng Taxi) — đổi tên 1 lý do KHÔNG cascade ngược vào các
  phiếu ĐÃ đánh giá trước đó (giữ nguyên chuỗi cũ làm nhãn hiển thị lịch sử,
  cùng đánh đổi đã áp dụng cho Hãng Taxi/Vùng Giá Áp Dụng). Bảng "Lịch Sử Đánh
  Giá Chuyến" ở 📊 Báo Cáo thêm 2 cột **Mức Đánh Giá** (hiện sao ★☆ + nhãn) và
  **Điều Cần Thay Đổi** (danh sách lý do đã chọn, nếu có).
  **Trạng thái "🚗 Đang Thực Hiện" (`IN_PROGRESS`, từ 9/2026)** — trước đây lái
  xe bấm "✅ Xác Nhận Đăng Ký" chỉ ghi nhận cờ ngầm, nhãn trạng thái ở danh sách
  vẫn hiện y hệt "Đã Phê Duyệt" nên không phân biệt được đã có ai nhận chuyến
  hay chưa nếu không mở chi tiết. Nay "Xác Nhận Đăng Ký" chuyển hẳn trạng thái
  sang **"🚗 Đang Thực Hiện"** (nằm giữa "Đã Phê Duyệt" và "Chờ Đánh Giá" trong
  luồng), có thẻ riêng ở "📊 Báo Cáo" và filter riêng ở danh sách. "🔁 Đổi Tài
  Xế-Xe" (CHỈ Người Điều Hành Xe/admin) và "🚫 Hủy Chuyến" (CHỈ chính người
  đăng ký/admin, xem sửa quyền bên dưới) vẫn dùng được bình thường ở cả 2
  trạng thái Đã Phê Duyệt lẫn Đang Thực Hiện. **Từ 9/2026**: đổi tài xế cho 1 chuyến ĐANG THỰC
  HIỆN nay tự đưa trạng thái QUAY LẠI "Đã Phê Duyệt" (để tài xế mới xác nhận
  lại được từ đầu) — trước đây phiếu vẫn giữ nguyên "Đang Thực Hiện" dù chưa
  ai xác nhận, kẹt vĩnh viễn (tài xế mới không xác nhận được, tài xế cũ cũng
  không kết thúc được chuyến).
  **"🚫 Hủy Đăng Ký" khi chưa ai duyệt (từ 9/2026)** — trước đây 1 phiếu đang
  chờ duyệt (`PENDING`) hoàn toàn không có cách rút lại, chỉ "Hủy Chuyến" được
  sau khi đã phê duyệt xong. Nay người đăng ký có thể tự hủy đăng ký của chính
  mình ngay khi **còn ở đúng bước duyệt đầu tiên** (chưa ai xử lý gì cả) —
  KHÔNG áp dụng khi phiếu đã qua ít nhất 1 bước duyệt (đang dở dang giữa
  chừng), lúc đó người duyệt bước hiện tại dùng "❌ Từ Chối" thay. Kết hợp với
  "🚫 Hủy Chuyến" sau duyệt đã có sẵn, người đăng ký nay hủy được đăng ký của
  mình ở bất kỳ giai đoạn nào TRƯỚC KHI chuyến thực sự kết thúc (bước 1 chưa
  duyệt, đã duyệt xong, hoặc lái xe đã xác nhận nhưng chưa kết thúc chuyến) —
  chỉ không hủy được khi đang dở dang giữa các bước duyệt, hoặc chuyến đã thực
  sự kết thúc (đang/đã Đánh Giá).
  **SỬA quyền (theo yêu cầu người dùng, đợt sau 9/2026)** — cả "🚫 Hủy Đăng
  Ký" (PENDING bước 1) lẫn "🚫 Hủy Chuyến" (đã duyệt/đang thực hiện) TRƯỚC ĐÂY
  Người Điều Hành Xe (`carDispatch`) cũng hủy được, gây hiểu nhầm khi nút Hủy
  hiện chung khung với Từ Chối/Bổ Sung/Duyệt lúc người duyệt bước 1 xử lý
  phiếu. Nay **CHỈ chính người đăng ký hoặc admin** mới hủy được (cả 2 chỗ) —
  Người Điều Hành Xe không còn thấy/dùng được nút Hủy nữa (server cũng chặn
  thật, không chỉ ẩn nút), muốn chặn 1 phiếu đang PENDING thì dùng "❌ Từ
  Chối" sẵn có (đạt hiệu quả tương đương). "🔁 Đổi Tài Xế-Xe" KHÔNG đổi —
  Người Điều Hành Xe vẫn đổi tài xế/xe bình thường trên phiếu đã duyệt.
  **"🔄 Đổi Lộ Trình" (từ 10/2026)** — theo yêu cầu người dùng: trước đây lỡ
  đăng ký sai/cần đổi lộ trình (điểm xuất phát/điểm đến/thêm điểm) hay ngày
  giờ sau khi đã gửi thì không có cách sửa, chỉ có thể Hủy rồi đăng ký lại từ
  đầu. Nay **CHÍNH người đăng ký hoặc admin** (không phải người duyệt, khác cơ
  chế "Yêu Cầu Bổ Sung" vốn do người duyệt chủ động) bấm **"🔄 Đổi Lộ Trình"**
  ở danh sách phiếu, áp dụng được ở PENDING (bất kỳ bước nào)/Đã duyệt/LX Đã
  Xác Nhận Chuyến — sửa Lộ Trình Di Chuyển + Ngày Kết Thúc; **Ngày/Giờ Xuất
  Phát cũng sửa được nhưng CHỈ khi chuyến CHƯA bắt đầu** (PENDING/Đã duyệt) —
  khi tài xế đã "Xác Nhận Đăng Ký" (LX Đã Xác Nhận Chuyến, coi như chuyến đã
  bắt đầu) thì Ngày/Giờ Xuất Phát bị khoá lại (server tự chặn nếu client cố
  gửi giá trị khác, không chỉ ẩn ô ở giao diện). Nút **không hiện nữa** khi
  tài xế đã báo kết thúc chuyến (Chờ đánh giá/Hoàn thành) — lộ trình một
  chuyến đã đi xong không còn ý nghĩa để đổi. Sau khi lưu, phiếu **tự quay lại
  bước 1 và phải được duyệt lại từ đầu** (tái dùng đúng cơ chế reset đã có ở
  luồng "Bổ Sung" — mọi lượt Duyệt cũ trong lịch sử bị đánh dấu vô hiệu, không
  tính nhầm cho vòng duyệt mới); nếu phiếu đã có xe/tài xế gán sẵn (Đã duyệt/
  LX Đã Xác Nhận Chuyến) thì phần phân công đó **bị xoá sạch**, Người Điều
  Hành Xe phải gán lại từ đầu sau khi duyệt xong vòng mới.
  **Chuyển sang Taxi tự xoá tài xế đã gán (từ 9/2026)** — ở "Phần Dành Cho
  Phòng Hành Chính", khi đổi "Loại xe cụ thể" sang 1 mục đánh dấu "Là Xe Taxi"
  (dù lúc duyệt hay ở "🔁 Đổi Tài Xế-Xe" sau này), hệ thống nay **tự xoá luôn
  cả tài xế đã gán** (trước đây chỉ dọn BKS, để sót tài xế cũ treo lại dù xe
  giờ là taxi thuê ngoài, không còn tài xế công ty đi kèm) — ô "Lái xe được
  phân công" tự khoá/xoá trắng ngay khi chọn Taxi.
  **Phiếu đi TAXI nay hoàn thành được (từ 10/2026)** — xe Taxi theo thiết kế
  KHÔNG có tài xế hệ thống nào (chọn "Là Xe Taxi" tự xoá tài xế đã gán, xem
  trên), trong khi 3 mốc sau duyệt (Xác Nhận Đăng Ký / Kết Thúc Chuyến / Đánh
  Giá) đều đòi đúng tài xế được phân công — nên phiếu Taxi trước đây dừng hẳn ở
  "Đã Phê Duyệt", không bao giờ tới được "Hoàn Thành" và không bao giờ có số km
  thực tế cho báo cáo. Nay với **phiếu Taxi**: **người đăng ký phiếu** hoặc
  **Người Điều Hành Xe/Admin** tự bấm **"🏁 Kết Thúc Chuyến (Taxi)"** ngay trên
  dòng danh sách (nhập số km thực tế) rồi **"⭐ Đánh Giá"** như thường — bỏ qua
  bước "Xác Nhận Đăng Ký" (không có ai để xác nhận). Phiếu dùng **xe đội nhà
  giữ NGUYÊN luật cũ**: chỉ tài xế được phân công mới kết thúc chuyến, chỉ
  người đăng ký mới đánh giá. Cùng đợt: đổi "Loại xe cụ thể" sang Taxi khi
  chuyến **đang thực hiện** nay cũng tự đưa trạng thái về "Đã Phê Duyệt" (trước
  đây phiếu kẹt vĩnh viễn, giống hệt lỗi đổi tài xế đã vá trước đó).
  **Đối chiếu danh mục khi phân công xe (từ 10/2026)** — "Loại xe cụ thể" và
  "Hãng Taxi" lưu vào phiếu nay bắt buộc phải khớp đúng 1 mục trong danh mục
  tương ứng (`carVehicleTypes`/`carTaxiCompanies`), cả lúc Duyệt lẫn ở "🔁 Đổi
  Tài Xế-Xe"; giá trị lạ/sai chính tả bị từ chối ngay thay vì được lưu (giá trị
  lệch danh mục làm hỏng logic tự dọn BKS/Hãng Taxi khi chuyển Taxi).
  **Tab "📊 Báo Cáo" đọc KM THỰC TẾ + nêu rõ phạm vi (từ 10/2026)** — mọi con số
  KM ở tab này (thẻ "Tổng Số KM", thanh theo Lái Xe, bảng xu hướng theo kỳ) nay
  cộng **số km thực tế** (lái xe báo lúc Kết Thúc Chuyến, người đăng ký có thể
  chỉnh lúc Đánh Giá), chỉ dùng KM dự kiến cho chuyến CHƯA kết thúc — trước đây
  cộng KM dự kiến nên mâu thuẫn với bảng "Lịch Sử Đánh Giá Chuyến" ngay bên
  dưới. Ngoài ra, người xem **không có quyền xem xe toàn công ty** sẽ thấy dòng
  chú thích "số liệu theo PHẠM VI XEM của bạn" kèm tên phòng ban trong phạm vi —
  số liệu vốn đã được lọc theo quyền, trước đây trình bày như số liệu toàn công
  ty nên dễ hiểu nhầm là thiếu dữ liệu.
  **Nút "📤 Xuất Excel" ở tab Báo Cáo (từ 10/2026)** — xuất đúng danh sách phiếu
  đang lọc (theo khoảng ngày đi) ra file `Bao_Cao_Dang_Ky_Su_Dung_Xe_Oto.xlsx`
  (sheet "Theo Doi Su Dung Xe", 16 cột: mã phiếu, phòng ban, người đăng ký,
  hành trình, tài xế/xe được gán, thời gian sử dụng thực tế, đánh giá...) —
  CHỈ đọc dữ liệu đã có, tái dùng route xuất Excel dùng chung
  (`POST /api/admin/export-xlsx`), không thêm luồng nghiệp vụ mới.
  **Nút Xem/Tải Phiếu Phê Duyệt bị ẩn hẹp hơn ở GIAO DIỆN (từ 9/2026, CHƯA
  chặn ở server)** — trước đây nút "Xem"/"Tải" Phiếu Phê Duyệt hiện cho bất kỳ
  ai xem được dòng đăng ký (kể cả chỉ có quyền xem theo phòng ban, không liên
  quan trực tiếp tới chuyến); nay `canAccessCarApprovalSlip()` (`public/js/core.js`)
  chỉ HIỆN nút đó cho **người đăng ký, tài xế được gán, người đã/đang duyệt hồ
  sơ đó, hoặc admin** — bỏ hẳn fallback "cùng phòng ban" mặc định (CHỈ áp dụng
  riêng cho Phiếu Đăng Ký Xe, không đổi hành vi tải file chung của các module
  khác). **Lưu ý quan trọng**: đây MỚI CHỈ là chặn ở lớp giao diện (ẩn nút,
  chưa có route/kiểm tra riêng nào ở server đối chiếu lại quyền này khi phục
  vụ nội dung Phiếu Phê Duyệt) — một request tự soạn (bỏ qua giao diện, gọi
  thẳng API) hiện KHÔNG bị chặn thêm gì so với quyền xem dòng đăng ký thông
  thường. Việc siết chặt tương ứng ở tầng server là quyết định sản phẩm CHƯA
  được triển khai, cần xác nhận thiết kế lại trước khi làm.
  **Lịch Xe hiện lái xe bận của TOÀN CÔNG TY (từ đợt rà soát chuyên sâu 2,
  9/2026)** — cùng lỗi/cùng cách vá đã áp dụng cho Lịch Họp ở trên: quyền
  "Xem xe" (`carView`, **đã bỏ hẳn từ 10/2026** — xem mục "Việc D mở rộng" ở
  phần Phân Quyền, nay chỉ còn `deptViewScopeConfig.car`) mặc định chỉ thấy phiếu của phòng ban mình, nên lưới
  "🗓️ Lịch Xe" (cả 3 chế độ Ngày/Tuần/Tháng) trước đây hiện lái xe "Trống" giả
  ở đúng những khung giờ phòng ban KHÁC đã đăng ký. Nay lưới đọc thêm dữ liệu
  **chiếm chỗ toàn công ty** (chỉ lái xe/khung giờ/trạng thái, KHÔNG kèm điểm
  đến/mã phiếu/phòng ban) — ô bận hiện ĐỎ cho mọi người, chỉ hiện nhãn trung
  tính "Lái xe đang bận (chuyến của đơn vị khác)" nếu bấm vào ô không thuộc
  phạm vi xem của mình, không lộ nội dung chuyến.
  **Đánh giá hộ phiếu ĐỘI NHÀ khi người đăng ký đã nghỉ việc (từ đợt rà soát
  chuyên sâu 2, 9/2026)** — trước đây phiếu xe đội nhà (không phải Taxi) CHỈ
  đúng người đăng ký mới đánh giá được (kể cả admin cũng không), nên nếu người
  đăng ký nghỉ việc/bị khoá tài khoản SAU KHI phiếu đã chuyển "⏳ Chờ Đánh
  Giá" thì phiếu kẹt vĩnh viễn, không ai đóng được. Nay nếu tài khoản người
  đăng ký ĐÃ BỊ KHOÁ (`active:false`), **admin/Người Điều Hành Xe** cũng thấy
  nút "⭐ Đánh Giá (bắt buộc)" và đánh giá hộ được — người đăng ký còn hoạt
  động bình thường thì hành vi giữ NGUYÊN như cũ (chỉ chính họ mới đánh giá).
  **"🔗 Ghép Xe Chung" (từ 11/2026)** — người dùng phát hiện qua lỗi thật
  production ("Biển số đã được gán cho 1 chuyến khác trùng khung giờ"): trước
  đây hệ thống KHÔNG có cách nào gán chủ ý CÙNG 1 xe cho 2+ phiếu khác nhau
  (`findCarPlateConflict`/`findCarDriverConflict` luôn chặn cứng, coi mọi
  trùng biển số/tài xế là trùng NHẦM), trong khi thực tế nhiều phòng ban hay
  đăng ký cùng tuyến/khung giờ nhưng mỗi phiếu chỉ vài người — dồn chung 1 xe
  tiết kiệm hơn. 2 việc đã làm:
  - Form đăng ký thêm **"Số Lượng Người Đi (SL)"** — số đếm thuần, **bắt
    buộc**, số nguyên ≥ 1 (khác hẳn ô "Số Người Sử Dụng" cũ, vốn là text tự do
    không đáng tin để so sánh) — giúp Người Điều Hành Xe quyết định có nên
    ghép hay không.
  - Trong modal **"Xử Lý Đăng Ký Xe"**, **Người Điều Hành Xe (`carDispatch`)/
    admin** điền xe/tài xế vào "Phần Dành Cho Phòng Hành Chính" như bình
    thường, rồi bấm nút **"🔗 Ghép Xe Chung"** (thay vì Duyệt/Đổi Tài Xế-Xe) —
    mở ra danh sách các phiếu KHÁC đang xử lý (PENDING/Đã duyệt/Đang thực
    hiện), hiện rõ SL người đi/lộ trình/khung giờ để so sánh; chọn 1 phiếu rồi
    xác nhận lần cuối → **TẤT CẢ** phiếu liên quan (gồm cả phiếu đã cùng nhóm
    từ trước, nếu có) đều nhận CÙNG xe/tài xế, và được gắn chung 1 **mã nhóm**
    — ghép được **nhiều hơn 2 phòng ban** vào cùng 1 chuyến (không giới hạn
    2 phiếu/lượt), chỉ bỏ qua đúng xung đột GIỮA các phiếu đang ghép, vẫn
    CHẶN trùng nếu 1 trong số đó đụng phải xe/tài xế của phiếu phòng ban THỨ
    3 không liên quan. Áp dụng được cả lúc còn Chờ Duyệt lẫn sau khi đã duyệt
    xong (không đổi bước duyệt, trạng thái mỗi phiếu giữ nguyên trừ phiếu
    đang "Đang Thực Hiện" tự quay về "Đã Phê Duyệt" để xác nhận lại, mirror
    đúng "🔁 Đổi Tài Xế-Xe").
  - **In phiếu vẫn RIÊNG cho từng phòng ban** đã đăng ký (mỗi phiếu giữ
    nguyên mã/người đăng ký/lộ trình của mình) — Phiếu Phê Duyệt in ra có
    thêm mục **"Ghép Xe Chung"** liệt kê các phiếu khác cùng nhóm để biết
    đang đi ghép với ai.
  - **Báo Cáo → tab Đăng Ký Xe** thêm bảng **"🔗 Xe Ghép Chuyến"** — liệt kê
    từng nhóm đã ghép (xe/tài xế dùng chung, khung giờ, số phòng ban đi cùng,
    danh sách mã phiếu trong nhóm), chỉ hiện nhóm có ≥ 2 phiếu nằm trong
    khoảng ngày đang lọc.
  - **Lái xe chỉ cần "✅ Xác Nhận Đăng Ký" 1 LẦN** trên bất kỳ phiếu nào trong
    nhóm (tab "🧑‍✈️ Lái Xe") — hệ thống tự xác nhận HỘ mọi phiếu khác cùng
    nhóm + cùng tài xế (đang ở "Đã Phê Duyệt", chưa xác nhận) trong CÙNG 1
    lượt, không cần mở từng phiếu xác nhận riêng lẻ (về bản chất đây là CÙNG
    1 chuyến đi thật). 1 phiếu đồng hành có vấn đề (VD đã bị hủy riêng) không
    chặn xác nhận của cả nhóm — chỉ bỏ qua êm đúng phiếu đó.
- **Đặt Phòng Họp** — tự chặn trùng lịch ngay từ lúc đăng ký (kiểm tra cả lịch
  đang chờ duyệt lẫn đã duyệt là đang "chiếm chỗ" cùng phòng/khung giờ giao
  nhau) — không để dồn nhiều yêu cầu trùng giờ về người phê duyệt rồi mới phát
  hiện xung đột. Danh mục phòng họp (tên đầy đủ + tên gọn hiện trên lưới Lịch
  Họp) admin tự thêm/sửa/xoá tại **Hệ Thống → Quản Trị → Quản Lý Danh Mục →
  "🗂️ Danh Mục Phòng Họp"** (từ v22.2 — trước đó nằm ngay trong tab "📝 Đăng
  Ký" của module, nay gom về cùng chỗ với mọi danh mục quản trị khác).
  **Đổi tên phòng họp giờ cascade sang lịch cũ (từ đợt rà soát chuyên sâu 2,
  9/2026)** — trước đây "✏️ Sửa" 1 phòng trong Danh Mục chỉ đổi TÊN trong
  chính danh mục, không cập nhật các lịch ĐÃ ĐẶT trước đó vẫn mang tên cũ (dữ
  liệu `meetings.room` lưu nguyên chuỗi tên, so trùng theo đúng chuỗi) — hậu
  quả là lịch cũ "biến mất" khỏi lưới Lịch Họp (không khớp cột dựng theo tên
  MỚI) và 2 cuộc họp có thể vô tình được duyệt trùng phòng cùng giờ vì hệ
  thống không còn coi đó là cùng 1 phòng. Nay đổi tên phòng tự động dời TÊN
  trong TẤT CẢ lịch (cả quá khứ lẫn tương lai) đang mang tên cũ sang tên mới,
  giữ nguyên tính nhất quán lịch sử — cùng cơ chế cascade đã áp dụng cho đổi
  tên Phòng Ban/Siêu Thị. Xoá 1 phòng khỏi Danh Mục vẫn giữ nguyên hành vi cũ
  (KHÔNG huỷ lịch đã đặt), nhưng hộp thoại xác nhận xoá nay nêu rõ số lịch
  SẮP TỚI (chưa huỷ) đang còn dùng phòng đó, nếu có, để tránh xoá nhầm phòng
  đang được đặt cho những ngày sắp tới.
  **Sub-tab "📊 Báo Cáo" (từ v22.2)** — chỉ hiện cho người có quyền duyệt
  lịch họp (`meetingApprove`/admin): lọc theo khoảng ngày SỬ DỤNG (không
  phải ngày tạo phiếu), xem tổng số/đã duyệt/đang chờ/đã hủy + tổng giờ đã
  sử dụng, mức sử dụng theo từng phòng họp (kể cả phòng chưa có lịch nào,
  để thấy phòng đang "ế") và theo phòng ban, xu hướng sử dụng theo tháng.
  **Nút "📤 Xuất Excel" (từ 10/2026)** — xuất đúng danh sách lịch đang lọc (theo
  khoảng ngày sử dụng) ra file `Bao_Cao_Dat_Phong_Hop.xlsx` (sheet "Theo Doi Su
  Dung Phong Hop", 9 cột: mã lịch, phòng ban, phòng họp, nội dung, số người dự,
  thời gian, thiết bị, trạng thái) — CHỈ đọc dữ liệu đã có, tái dùng route xuất
  Excel dùng chung.
  **Duyệt (11/2026, ĐÃ BỎ cấu hình theo phòng ban)** — xem chi tiết cơ chế ở
  mục 3: duyệt lịch họp CHỈ còn ĐÚNG 1 cách — quyền phẳng `meetingApprove`,
  áp dụng chung toàn công ty, không phân biệt phòng ban. Màn cấu hình "🏢 QT
  Đặt Phòng Họp" (từng cho gán riêng người duyệt theo phòng ban, 10/2026) đã
  bị BỎ HẲN do chỉ hỗ trợ đúng 1 bước duyệt dù UI cho chọn mẫu nhiều bước, dễ
  gây hiểu lầm.
  **Xem Lịch Họp — 3 chế độ Ngày/Tuần/Tháng**: chế độ **Ngày** (mặc định) giữ
  nguyên lưới giờ chi tiết 30 phút/phòng, kéo chuột hoặc giữ Shift bấm ô thứ 2
  để chọn nhiều khung giờ liên tiếp rồi đổ sẵn sang tab Đăng Ký. Chế độ **Tuần**/
  **Tháng** chỉ xem TỔNG QUAN — mỗi ô ngày hiện số lịch đã đặt theo từng phòng
  (hoặc tổng số lịch ở Tháng), KHÔNG chọn giờ trực tiếp được (quá dày để hiện
  từng khung 30 phút); bấm vào 1 ô ngày bất kỳ sẽ nhảy về đúng chế độ Ngày của
  ngày đó để xem chi tiết/đặt lịch. Nút ◀ ▶ lùi/tiến đúng 1 đơn vị theo chế độ
  đang xem (1 ngày/1 tuần/1 tháng), nút "Hôm nay" đưa về ngày hệ thống hiện tại
  ngay lập tức — giúp lướt xem trước phòng nào còn trống trong cả tuần/tháng
  tới trước khi quyết định đặt ngày nào, thay vì phải dò từng ngày một.
  **Lịch Họp hiện phòng bận của TOÀN CÔNG TY (từ 10/2026)** — quyền "Xem lịch
  họp" (`meetingView`) mặc định chỉ thấy lịch của phòng ban mình, nên lưới Lịch
  Họp trước đây hiện "Trống" ở đúng những khung giờ phòng ban KHÁC đã đặt:
  người dùng chọn khung giờ đó, bấm Gửi và bị báo trùng lịch mà không hiểu vì
  sao. Nay lưới Lịch Họp (cả 3 chế độ) và bước kiểm tra trùng giờ lúc Gửi đọc
  thêm dữ liệu **chiếm chỗ toàn công ty** — ô bận hiện ĐỎ cho mọi người, nhưng
  **chỉ hiện "Phòng đang bận (lịch của đơn vị khác)"**: tiêu đề/nội dung/người
  đặt của cuộc họp đơn vị khác KHÔNG bị lộ, danh sách "Lịch Họp" ở tab Đăng Ký
  vẫn lọc theo đúng phạm vi xem như cũ.
  **Trạng thái lịch mới luôn là "Chờ duyệt"** — lịch vừa đặt luôn do server gán
  trạng thái chờ duyệt và xoá mọi thông tin "người duyệt" gửi kèm; chỉ nút
  "Duyệt" (quyền `meetingApprove`) mới ghi được người duyệt/thời điểm duyệt.
- **Văn Phòng Phẩm (VPP)** — theo **kỳ đăng ký**: admin tạo kỳ + danh mục mặt
  hàng có đơn giá, mỗi phòng ban có **ngân sách phòng ban** = số nhân sự đang
  hoạt động của phòng (admin có thể sửa tay lại số nhân sự gợi ý này) ×
  **mức/người**. Chức danh nằm trong danh mục "Chức danh bị loại khỏi VPP"
  (3.3) không được tính vào đầu người/không đăng ký được.
  **Mức/người RIÊNG theo từng phòng ban (từ v22.5, đổi cách nhập ở v22.8)**:
  khối "💰 Ngân Sách Văn Phòng Phẩm / Người" ở form "Tạo Kỳ Đăng Ký" có 2 chế
  độ chọn qua 2 nút bấm — **"🏢 Toàn công ty"** (mặc định: 1 ô mức tiền áp cho
  MỌI phòng ban) và **"🎛️ Áp mức khác theo nhóm phòng ban"** (hiện thêm 1 ô
  "Mức mặc định" cho phòng chưa gán nhóm nào, cùng danh sách **"Nhóm mức
  riêng"** — mỗi nhóm gồm 1 ô tiền + 1 ô chọn NHIỀU phòng ban áp dụng (gõ tìm
  + bấm chọn, hiện dạng chip có nút xoá), bấm "+ Thêm Nhóm Mức Riêng" để tạo
  thêm bao nhiêu nhóm tuỳ ý, mỗi nhóm 1 mức tiền độc lập). Mỗi phòng ban chỉ
  thuộc ĐÚNG 1 nhóm — phòng đã chọn ở nhóm này sẽ không tìm-chọn được ở nhóm
  khác nữa. Bảng "Nhân sự theo phòng ban" bên dưới hiện cột "Mức Áp Dụng"
  (chỉ xem trước, tô màu theo đúng nhóm) — đổi mức thì sửa ở ô mặc định/nhóm
  phía trên, không sửa trực tiếp trong bảng; cột "Số Nhân Sự" vẫn sửa tay
  được như trước.
  **Chặn theo TỔNG NGÂN SÁCH CẢ PHÒNG, KHÔNG còn giới hạn riêng từng người (TỪ
  v22.5)**: trước đây hệ thống chặn nếu 1 đăng ký cá nhân vượt quá mức/người —
  nay đổi hẳn sang chặn theo **quỹ chung của cả phòng ban**: khi 1 nhân viên
  bấm "Gửi Phê Duyệt", hệ thống cộng tổng các đăng ký KHÁC cùng phòng đang
  **Chờ Duyệt hoặc Đã Duyệt** trong cùng kỳ, cộng thêm đăng ký đang gửi — nếu
  vượt quá tổng ngân sách phòng ban (Số nhân sự × Mức/người) thì mới chặn. 1
  người có thể đăng ký nhiều hơn mức/người trung bình, miễn quỹ CẢ PHÒNG còn
  đủ — hoàn toàn không giới hạn số tiền của riêng 1 cá nhân nào. Ngay trên
  form chọn mặt hàng, nhân viên thấy realtime dòng "Ngân sách phòng ban còn
  lại" (đã trừ phần các đồng nghiệp khác đang giữ chỗ) để tự cân đối trước khi
  gửi. Đăng ký bị Từ Chối/đưa về Nháp (Yêu Cầu Bổ Sung) sẽ TỰ NHẢ lại phần quỹ
  đã giữ chỗ cho người khác trong phòng dùng tiếp. Màn "Báo Cáo Tổng Hợp" (chỉ
  vppManage/admin) hiện cột "Còn Lại (Sau Chờ Duyệt)" đúng bằng số hệ thống
  dùng để chặn (trừ cả Chờ Duyệt, không chỉ Đã Duyệt).
  **Nút "📤 Xuất Báo Cáo Đăng Ký – Cấp Phát" ở màn "Báo Cáo Tổng Hợp" (từ
  10/2026)** — chọn 1 kỳ đăng ký rồi xuất ra file 2 sheet: sheet "Danh_muc_dinh_muc"
  (Chi phí/Định mức/Tỷ lệ theo phòng ban, khớp đúng số hiện trên màn) và sheet
  "Dang_ky_cap_phat" (1 dòng/mặt hàng đăng ký, đủ mã phiếu/phòng ban/mặt hàng/
  số lượng/đơn giá/trạng thái/ghi chú xử lý gần nhất). **6 cột thuộc quy trình
  Đặt Hàng/Cấp Phát chưa có trong hệ thống** (Định mức được duyệt, Ghi chú
  điều chỉnh, Ngày điều chỉnh, SL điều chỉnh, SL đặt hàng thực tế, Đơn giá áp
  dụng, Thành tiền thực tế, Ngày cấp phát) được để TRỐNG trong file xuất ra để
  bộ phận hành chính điền tay ngoài hệ thống (theo xác nhận người dùng — hệ
  thống hiện chưa có luồng Đặt Hàng/Cấp Phát riêng cho VPP). CHỈ đọc dữ liệu
  đã có, tái dùng route xuất Excel nhiều sheet dùng chung.
  **Kiểm lại điều kiện đăng ký ở CẢ 3 mốc (từ 10/2026)** — 2 điều kiện "được
  đăng ký VPP" (có quyền **Người đăng ký VPP** `vppRegisterCreate` + chức danh
  KHÔNG nằm trong "Nhóm Không Cấp Văn Phòng Phẩm") trước đây chỉ kiểm lúc **tạo
  nháp**; nay kiểm lại cả lúc **Gửi phê duyệt** và **Sửa nháp**. Hệ quả thực tế:
  admin rút quyền đăng ký của ai đó, hoặc đưa chức danh của họ vào "Nhóm Không
  Cấp VPP", thì các bản nháp họ tạo trước đó KHÔNG còn gửi/sửa tiếp được nữa
  (trước đây vẫn lọt qua).
  **"🔀 Đăng Ký Hộ Phòng Ban Khác" (MỚI 12/2026, theo yêu cầu người dùng)** —
  mặc định MỌI người đăng ký chỉ đăng ký được cho ĐÚNG phòng ban của chính
  mình (hành vi gốc, không đổi). Admin cấp thêm quyền **"🔀 Đăng Ký Hộ Phòng
  Ban Khác"** (`vppRegisterOtherDept`, mục "12. Văn Phòng Phẩm" ở Cây Phân
  Quyền) cho 1 người — tích **"Tất Cả Phòng Ban"** (đăng ký hộ được MỌI
  phòng) hoặc dùng ô tìm-kiếm-gõ-chọn-nhiều để chọn đúng DANH SÁCH phòng ban
  cụ thể người đó được đăng ký hộ (ngoài phòng của chính họ, vẫn luôn đăng ký
  được). Người được cấp quyền này, khi vào tab "📝 Đăng Ký", sẽ thấy thêm ô
  **"Đăng ký hộ phòng ban"** (chỉ hiện khi có quyền — người không có quyền
  không thấy ô này, vẫn như cũ) để chọn ĐÚNG phòng muốn đăng ký hộ trước khi
  chọn kỳ + mặt hàng; Ngân sách phòng ban còn lại hiển thị realtime theo
  đúng phòng đang chọn (không phải phòng của người đăng ký). **1 người có
  thể tạo NHIỀU hồ sơ trong CÙNG 1 kỳ nếu được cấp nhiều phòng** (mỗi hồ sơ
  cho đúng 1 phòng khác nhau — quy tắc cũ "1 đăng ký/người/kỳ" nay là "1 đăng
  ký/người/phòng ban/kỳ"), quỹ ngân sách/người duyệt vẫn tự đúng theo phòng
  của TỪNG hồ sơ (không phải phòng của người tạo), không cần cấu hình gì
  thêm. Phòng ban đã chọn lúc tạo **không đổi được sau khi đã lưu nháp**
  (sửa nháp chỉ đổi được mặt hàng/số lượng, không đổi được phòng — muốn đổi
  phòng phải xoá và tạo lại hồ sơ mới).
  **"🚫 Hủy Đăng Ký" khi chưa ai duyệt (từ 9/2026)** — cùng cơ chế "Hủy Đăng
  Ký" đã có ở Đăng Ký Xe (xem mục trên): đăng ký đang Chờ Duyệt mà CHƯA ai xử
  lý gì cả (còn đúng bước duyệt đầu tiên) thì người tạo (hoặc admin) tự hủy
  được ngay ở danh sách — hủy rồi tự "nhả" lại phần quỹ ngân sách phòng ban
  đã giữ chỗ ngay lập tức. Đã qua ít nhất 1 bước duyệt thì không hủy được
  qua nút này nữa (nhờ người duyệt bước hiện tại Từ Chối thay).
  **Danh mục mặt hàng — mẫu/nhập/xuất Excel** (form "Tạo Kỳ Đăng Ký"): nút
  **"⬇️ Tải Mẫu Excel"** ngay cạnh ô chọn file tải về 1 file mẫu rỗng (kèm 1
  dòng ví dụ in nghiêng) đúng 6 cột hệ thống nhận diện được (**Mã Hàng/Tên Mặt
  Hàng/Đơn Vị Tính/Xuất Xứ/Quy Cách Đóng Gói/Đơn Giá**) — gửi file này cho bộ
  phận hành chính điền rồi nộp lại đảm bảo **nhập (import)** đúng cột ngay lần
  đầu (input file Excel/CSV vẫn tự nhận diện cột theo tiêu đề hoặc theo vị trí
  cột 1/2 nếu file không có tiêu đề, không bắt buộc phải dùng đúng file mẫu).
  Mỗi kỳ đăng ký đã tạo trong bảng "Danh Sách Kỳ Đăng Ký" có nút **"📤 Xuất
  Excel"** để xuất lại NGUYÊN danh mục mặt hàng đã chốt của kỳ đó ra file Excel
  cùng đúng 6 cột trên — dùng làm cơ sở cho kỳ sau (import lại được ngay) hoặc
  đối chiếu với file gốc hành chính đã nộp.
  **"🏢 Phòng Ban/Siêu Thị Tham Gia VPP" (`vppParticipatingDepts`, Hệ Thống →
  🧩 Nhóm Quyền Đặc Biệt, 11/2026)** — ô tìm-chọn nhiều, giới hạn lại đúng danh
  sách phòng ban/siêu thị sẽ hiện ở bảng "Nhân sự theo phòng ban" lúc Hành
  Chính **Tạo Kỳ Đăng Ký Mới** (đỡ phải lướt qua những phòng không bao giờ
  đăng ký VPP khi Danh Mục Phòng Ban có nhiều mục). Để trống (mặc định) vẫn
  hiện ĐỦ toàn bộ Danh Mục Phòng Ban như trước, KHÔNG tự thêm siêu thị nào.
  **SỬA 11/2026 ĐỢT 2 (theo yêu cầu người dùng "cho phép lọc thêm cả siêu thị
  để add vào ds được cấp phát vpp")**: ô tìm-chọn giờ liệt kê CẢ Danh Mục Phòng
  Ban LẪN Danh Mục Siêu Thị — nhân sự thuộc Siêu Thị có `dept` = đúng tên siêu
  thị họ thuộc về (quy ước chung toàn hệ thống), nên chỉ cần thêm tên siêu thị
  vào danh sách này là siêu thị đó xuất hiện ngay ở bảng "Nhân sự theo phòng
  ban" để Hành Chính đặt số nhân sự/ngân sách, không cần sửa gì thêm ở luồng
  đăng ký/phê duyệt (vốn đã dùng field `dept` chung cho cả 2 loại từ trước).
  Đổi tên 1 phòng ban/siêu thị đã chọn vẫn tự cascade đúng tên mới (dùng chung
  hạ tầng đổi tên phòng ban/siêu thị sẵn có, `lib/catalogRename.js`).
  **Cột "Ghi Chú" ở danh mục mặt hàng (12/2026, theo yêu cầu người dùng "thêm
  cột ghi chú ở ngoài cùng")** — file Excel/CSV nhập danh mục mặt hàng (lúc
  Tạo Kỳ/Sửa Kỳ) giờ nhận diện thêm cột tiêu đề **"Ghi Chú"** (tuỳ chọn,
  không bắt buộc điền, không ảnh hưởng gì tới đơn giá/ngân sách) — LUÔN là
  cột **ngoài cùng bên phải** trong cả file mẫu (nút "⬇️ Tải Mẫu Excel") lẫn
  file xuất lại danh mục của 1 kỳ (nút "📤 Xuất Excel"), để admin ghi chú
  thêm thông tin tham khảo cho từng mặt hàng (VD "hàng đặt theo yêu cầu,
  giao sau 1 tuần"). Hiện ngay ở bảng "Xem trước danh mục" sau khi tải file
  lên (cột cuối cùng). Sửa Kỳ (xem mục "✏️ Sửa Kỳ" ở trên) vẫn giữ nguyên
  Ghi Chú của từng mặt hàng nếu không tải file mới lên để thay thế.
  **SỬA 12/2026 (lỗi thật người dùng báo cáo trên production, bản 31.72): cột
  Ghi Chú chỉ mới hiện ở bảng "Xem trước danh mục" của Hành Chính lúc upload —
  CHƯA hề lan tới các màn nhân viên/người duyệt thực tế dùng hằng ngày.** Đã
  bổ sung đủ cho toàn bộ chuỗi còn lại:
  - Bảng **"Chọn mặt hàng & số lượng"** lúc nhân viên đăng ký (tab 📝 Đăng Ký)
    giờ hiện thêm cột **Ghi Chú** (trước cột Số Lượng) — đọc trực tiếp từ
    danh mục của kỳ, không cần nhập gì thêm.
  - Khi nhân viên **Gửi phê duyệt**, Ghi Chú của mặt hàng được LƯU LẠI (snapshot)
    vào chính hồ sơ đăng ký đã gửi — không bị mất dù sau đó admin có sửa/thay
    đổi lại danh mục của kỳ.
  - Modal **"🖇️ Xử Lý Đăng Ký Văn Phòng Phẩm"** (người duyệt mở để Duyệt/Từ
    Chối/Yêu Cầu Bổ Sung) hiện thêm cột Ghi Chú trong bảng mặt hàng.
  - **Phiếu Phê Duyệt** (xem/tải sau khi đã duyệt xong) cũng hiện thêm cột
    Ghi Chú trong bảng mặt hàng.
  Lưu ý: báo cáo **"📊 Theo Dõi Đăng Ký – Đặt Hàng – Cấp Phát"** (xuất Excel)
  CHƯA thêm cột này ở đợt sửa này (cột `note` trong file xuất đó đang mang
  nghĩa khác — "ý kiến phê duyệt gần nhất" — nên cần đặt tên cột riêng để
  tránh nhầm lẫn; sẽ bổ sung ở đợt sau nếu người dùng cần).
  **LỖI ĐÃ VÁ (12/2026, người dùng báo cáo trên production kèm ảnh chụp:
  "sửa kỳ rồi thêm mặt hàng mới, giá không hiện") — chọn nhầm cột giá khi file
  có 2 cột liên quan đến giá.** 1 số file báo giá thật có CẢ cột **"ĐƠN GIÁ
  CHƯA VAT"** (giá tham khảo trước thuế) VÀ cột **"Đơn giá"** (giá CHÍNH THỨC
  DUY NHẤT hệ thống dùng — VPP không có khái niệm thuế/VAT riêng). Do cột
  "ĐƠN GIÁ CHƯA VAT" đứng trước cột "Đơn giá" và cũng chứa cụm "đơn giá" trong
  tên, bộ nhận diện cột (`detectColumnMap()`, `lib/vppCatalog.js`) trước đây
  chọn NHẦM cột "chưa VAT" làm cột giá chính thức. Mặt hàng cũ thường được
  điền sẵn cả 2 cột nên không lộ ra sai lệch; mặt hàng MỚI thêm chỉ điền cột
  "Đơn giá" chính thức, để trống cột "chưa VAT" → đọc ra giá TRỐNG trên phần
  mềm. Đã sửa: khớp CHÍNH XÁC tên cột "Đơn giá" LUÔN được ưu tiên hơn khớp
  "chứa cụm từ", bất kể cột nào đứng trước — khớp "chứa cụm từ" giờ chỉ còn là
  phương án dự phòng cho file CHỈ CÓ 1 cột giá kiểu "ĐƠN GIÁ CHƯA VAT" (không
  có cột "Đơn giá" riêng), giữ tương thích các file cũ không gặp lỗi này.
  **Phòng ngừa thêm (cùng đợt, phòng cả những kiểu file lạ chưa từng gặp)**:
  - Nút **"⬇️ Tải Mẫu Excel"** đổi từ link chữ nhỏ sang nút nổi bật (nền màu),
    kèm 1 dòng nhắc màu cam ngay dưới khuyên nên tải và điền đúng theo mẫu.
  - Sau khi tải file lên, nếu còn mặt hàng đọc được từ file nhưng KHÔNG đọc
    được giá (ô giá trống/lỗi công thức Excel như `#REF!`/sai cột...), bảng
    "Xem trước danh mục" hiện NGAY 1 dòng cảnh báo màu đỏ liệt kê đúng tên
    từng mặt hàng thiếu giá (không chỉ lộ thầm lặng ở cột "Đơn giá" trống,
    dễ bị lướt qua nếu file nhiều mặt hàng).
  - Bấm **"Tạo Kỳ Đăng Ký"/"💾 Lưu Thay Đổi"** khi còn mặt hàng thiếu giá PHẢI
    qua 1 hộp thoại xác nhận liệt kê lại đúng những mặt hàng đó — bấm **Hủy**
    thì CHẶN lưu hẳn (không tạo/sửa kỳ), bấm **OK** thì vẫn lưu (admin đã biết
    rõ và chủ động chấp nhận lưu mặt hàng đó với giá trống, không tự chế giá
    giả). Giữ nguyên khả năng tự nhận diện cột linh hoạt theo tiêu đề (không
    bắt buộc cứng phải dùng đúng file mẫu) — tránh làm hỏng việc tải lên của
    phòng ban nào đang dùng file với tiêu đề hơi khác nhưng vẫn đang đọc đúng.
  **"✏️ Sửa Kỳ" + "🔓 Mở Lại Kỳ" (từ 12/2026, theo yêu cầu người dùng kèm ảnh
  chụp màn "Các Kỳ Đăng Ký")** — người có quyền quản lý VPP (`vppManage` hoặc
  admin) giờ sửa/mở lại được 1 kỳ đã tạo, thay vì chỉ tạo mới/kết thúc/xóa như
  trước:
  - **Kỳ ĐANG MỞ**: nút **"✏️ Sửa Kỳ"** (cạnh "📤 Xuất Excel") nạp lại nguyên
    dữ liệu kỳ đó vào ĐÚNG form "Tạo Kỳ Đăng Ký Mới" (đổi tiêu đề/nhãn nút
    thành "Sửa Kỳ Đăng Ký"/"💾 Lưu Thay Đổi") — sửa được tên/ngày bắt đầu-kết
    thúc/mức ngân sách (toàn công ty hay theo nhóm)/số nhân sự từng phòng.
    **File danh mục mặt hàng là TÙY CHỌN lúc sửa** (khác lúc tạo mới, bắt buộc
    phải tải file): không chọn file mới thì GIỮ NGUYÊN danh mục hiện có (hiện
    dòng chữ "📋 Danh mục hiện tại: N mặt hàng..." ngay trên ô chọn file), chỉ
    cần tải file MỚI nếu thật sự muốn THAY THẾ. Không sửa được `customData`
    (các trường tùy biến nếu Hành Chính có cấu hình thêm) — chỉ sửa đúng các
    trường nghiệp vụ gốc. Chặn THẬT ở server: kỳ đã kết thúc (kể cả tự kết
    thúc do đã qua "Ngày kết thúc") thì không sửa được nữa, dù có tự gọi API.
  - **Kỳ ĐÃ KẾT THÚC** (kết thúc tay hoặc tự kết thúc do qua "Ngày kết thúc"):
    KHÔNG cho sửa lại nội dung kỳ nữa — chỉ cho **"🔓 Mở Lại Kỳ"** (mục "Khác
    ▾"), và CHỈ hiện nút này khi hệ thống phát hiện còn ít nhất 1 người đủ
    điều kiện đăng ký (có quyền `vppRegisterCreate`, không thuộc "Nhóm Không
    Cấp VPP", còn hoạt động) nhưng CHƯA có đăng ký ở kỳ này — đúng ý "chỉ mở
    lại nếu có người chưa đăng ký, không thì không cho". Nhãn nút tự hiện số
    người đang thiếu (VD "🔓 Mở Lại Kỳ (còn 3 người chưa ĐK)"). Bấm vào yêu
    cầu chọn lại **Hạn đăng ký mới** (bắt buộc từ hôm nay trở đi, hoặc để
    trống = không giới hạn ngày) — xác nhận xong, kỳ quay lại trạng thái "Đang
    mở" để những người còn thiếu đăng ký bổ sung, không ảnh hưởng tới các đăng
    ký đã có từ trước. Chặn THẬT ở server (không chỉ ẩn nút trên giao diện):
    nếu gọi thẳng API lúc kỳ đang mở, hoặc lúc mọi người đủ điều kiện đã đăng
    ký đủ rồi, đều bị từ chối rõ lý do.
- **Đồng Phục** — 2 vai trò: Hành Chính tạo "kỳ cấp phát" phân bổ đồng phục
  xuống từng siêu thị, Giám Đốc Siêu Thị xác nhận đã nhận rồi cấp phát tiếp cho
  nhân viên. "Kho" không lưu bảng riêng — luôn tính động từ số đã phân bổ đã
  xác nhận trừ đi số đã cấp phát cho nhân viên. **Bắt buộc nhân viên xác nhận
  đã nhận**: mỗi phiếu cấp phát (`uniformIssuances`) khởi tạo ở trạng thái "⏳
  Chờ xác nhận" (`ackStatus = PENDING_ACK`) — CHỈ đúng nhân viên được cấp mới
  bấm "✅ Xác nhận đã nhận" được (server tự xác thực lại quyền, không chặn
  được ai xác nhận thay ai), sau đó chuyển "✅ Đã xác nhận" (`ackAt`/`ackByName`
  ghi lại). Đây thuần là bước xác nhận đã thực nhận — KHÔNG ảnh hưởng gì tới
  tồn kho/số đang giữ (vẫn trừ ngay lúc cấp phát). Badge trạng thái hiện ở cả
  bảng "Lịch Sử Cấp Phát" (từng phiếu) và "Đang Giữ" (gộp theo nhân viên×mặt
  hàng×size). Nhân viên thường xem + xác nhận được CHÍNH phiếu của mình qua
  mục **"👕 Đồng Phục Của Tôi"** trong "⚙️ Cá Nhân Hóa" (mục 2.3).
  **Duyệt kỳ cấp phát — chặn tự duyệt (9/2026, rà soát chuyên sâu
  "tạo≠duyệt")**: mỗi "kỳ cấp phát" (`uniformPeriods`) khởi tạo ở trạng thái
  "⏳ Chờ duyệt" (`PENDING_APPROVAL`), cần người giữ quyền **"Duyệt Đồng
  Phục"** (`uniformApprove`, hoặc `uniformManage`/admin — `uniformManage`
  vẫn GỘP năng lực duyệt, không cần cấp riêng `uniformApprove`) bấm "✅
  Duyệt" mới cho phân bổ xuống siêu thị. Người TẠO kỳ cấp phát KHÔNG tự duyệt
  được đúng kỳ do chính mình tạo, kể cả khi họ giữ `uniformManage` — cần ít
  nhất 2 người giữ `uniformManage`/`uniformApprove` (hoặc nhờ admin) để tránh
  kỳ bị kẹt khi chỉ có đúng 1 người giữ quyền duyệt đồng phục.
  **Điều chuyển giữa 2 siêu thị — mô hình "hàng đang vận chuyển"**: Giám Đốc
  Siêu Thị A tạo yêu cầu điều chuyển → Hành Chính/người có quyền duyệt
  (`uniformManage`) duyệt (`APPROVED`) → **tồn kho siêu thị A trừ ngay lúc
  duyệt**, nhưng tồn kho siêu thị B **CHƯA cộng** — hàng coi như đang trên
  đường đi, không thuộc kho bên nào cho tới khi xác nhận. Bắt buộc **đúng
  Giám Đốc Siêu Thị ĐÍCH (B)** bấm "✅ Xác nhận đã nhận hàng" thì mới chuyển
  sang `RECEIVED` và tồn kho B mới cộng thêm (server tự xác thực lại quyền
  theo `user.dept === transfer.targetDept`, không ai xác nhận thay siêu thị
  khác được).
  **Siêu thị nhận điều chuyển giờ đối chiếu Danh Mục ngay ở SERVER (từ đợt rà
  soát chuyên sâu 2, 9/2026)**: trước đây chỉ giao diện chặn siêu thị nhận
  phải nằm trong Danh Mục Siêu Thị — 1 request tự soạn (bỏ qua giao diện) có
  thể gửi bất kỳ chuỗi nào làm "siêu thị nhận" và vẫn tạo được yêu cầu, khiến
  hàng "kẹt" vĩnh viễn ở trạng thái đã duyệt vì không có Giám Đốc Siêu Thị nào
  ứng với tên bịa để xác nhận nhận. Nay server tự đối chiếu lại với Danh Mục
  Siêu Thị thật, từ chối ngay (400) nếu siêu thị nhận không tồn tại trong
  danh mục — cùng khuôn đã áp dụng cho Phòng Họp/Loại Xe Cụ Thể/Hãng Taxi.
  **"🚫 Hủy Điều Chuyển" khi đang "vận chuyển" (từ 9/2026)**: lỡ duyệt nhầm
  1 yêu cầu điều chuyển mà siêu thị đích CHƯA xác nhận nhận, người có quyền
  duyệt (Hành Chính/`uniformManage`) bấm "🚫 Hủy Điều Chuyển" ở mục "🚚 Đang
  Vận Chuyển — Hủy Nếu Cần" — tồn kho siêu thị NGUỒN tự "nhả lại" ngay lập
  tức. Trước đây không có cách nào hủy 1 điều chuyển đã duyệt, tồn kho
  nguồn bị "giam" vĩnh viễn cho tới khi (lỡ tay) có ai đó xác nhận nhận.
  Chỉ hủy được TRƯỚC KHI siêu thị đích xác nhận nhận — sau đó hàng coi như
  đã thật sự chuyển, không "hủy ngược" được nữa.
  **Xác nhận hộ khi nhân viên đã nghỉ việc (9/2026)**: phiếu cấp phát còn "⏳
  Chờ xác nhận" mà nhân viên đã nghỉ việc/khoá tài khoản (không tự bấm được
  nữa) khiến phiếu kẹt vĩnh viễn — nay Giám Đốc Siêu Thị (`uniformStoreManage`)
  bấm nút "✅ Xác nhận hộ (đã nghỉ việc)" hiện ngay tại bảng "Lịch Sử Cấp
  Phát" cho đúng phiếu đó (nút CHỈ hiện khi tài khoản nhân viên đã inactive —
  còn hoạt động vẫn bắt buộc tự nhân viên xác nhận), ghi rõ "(xác nhận hộ,
  nhân viên đã nghỉ việc)" trong lịch sử. **Từ 10/2026**: Giám Đốc Siêu Thị chỉ
  xác nhận hộ được phiếu của **CHÍNH siêu thị mình** (khớp đúng 2 thao tác chị
  em cùng module: xác nhận phân bổ theo kỳ, cấp phát cho nhân viên) — trước đây
  quản lý kho siêu thị A xác nhận hộ được cả phiếu của siêu thị B. Riêng Admin
  vẫn xác nhận hộ xuyên siêu thị được (lối thoát cuối khi cả nhân viên lẫn quản
  lý kho của siêu thị đó đều không còn tài khoản hoạt động).
  **Báo cáo Đồng Phục theo siêu thị**: bộ lọc siêu thị của riêng báo cáo Đồng
  Phục là **chọn nhiều** (tick chọn một nhóm siêu thị bất kỳ, có nút "Chọn Tất
  Cả"/"Bỏ Chọn Hết") — báo cáo hiện dòng "Tổng Cộng (N siêu thị đã chọn)" cộng
  tồn kho của đúng nhóm đang chọn, và khi đang lọc hiện thêm khối "Tổng Cộng
  TẤT CẢ Siêu Thị" để so sánh ngay với tổng toàn hệ thống.
- **Giấy Phép** — hồ sơ pháp lý (giấy phép kinh doanh, chứng chỉ...), phân
  quyền hoàn toàn riêng ngay trong module (tạo/duyệt/xem tách biệt), không đi
  qua quy trình duyệt theo phòng ban ở mục 3. Có theo dõi hiệu lực + nhắc hết
  hạn qua email — **chỉ nhắc đúng phiên bản MỚI NHẤT trong 1 family gia hạn
  (từ 9/2026)**: gia hạn sớm (thêm phiên bản mới trước khi bản cũ hết hạn)
  không còn khiến bản CŨ tiếp tục kích hoạt nhắc hạn riêng của nó song song.
  Danh sách các phiên bản gia hạn của cùng 1 giấy phép (cả ở bảng con khi mở
  rộng 1 hồ sơ lẫn màn "Chi Tiết Giấy Phép") hiện **mới nhất lên trước**.
  **Hủy khi còn chờ duyệt (9/2026)**: gửi nhầm tệp/thông tin trong khi hồ sơ
  CÒN ĐANG chờ duyệt (chưa ai xử lý) thì người tạo (hoặc admin) tự bấm "🚫
  Hủy" ngay tại bảng danh sách — không cần chờ người duyệt Từ Chối hộ. Đã
  duyệt/từ chối rồi thì không hủy được nữa.
  **Không tự duyệt hồ sơ của chính mình (9/2026)**: người vừa tải giấy phép lên
  không được Duyệt/Từ chối/đánh dấu Gia hạn/Thu hồi chính hồ sơ đó, kể cả khi
  họ có quyền "Duyệt Giấy Phép" — cần 1 người duyệt KHÁC (Quản Trị Viên vẫn giữ
  đặc quyền vượt cấu hình như mọi module khác). Nút tương ứng cũng được ẩn sẵn
  trên màn hình.
  **Xoá hồ sơ gốc xoá luôn cả "họ" (9/2026)**: xoá 1 giấy phép GỐC nay xoá kèm
  toàn bộ phiên bản gia hạn của nó (trước đây để lại các phiên bản con mồ côi,
  hiện lẫn trong danh sách và không cập nhật tiếp được). Xoá 1 phiên bản con
  vẫn chỉ xoá đúng phiên bản đó.
- **Hỗ Trợ IT** — module 3 sub-tab, mỗi tab phục vụ 1 nhóm người khác nhau
  dù cùng nằm 1 chỗ:
  - **🏷️ Phê Duyệt Giá** — dành cho người tạo/duyệt giá bán mặt hàng siêu thị
    (thực chất là 1 luồng tài chính, xem thêm mục 4.3): **Bán Lẻ** theo phòng
    ban (dùng chung engine quy trình phòng ban ở mục 3), **Bán Buôn** theo 4
    mức Margin/Chiết khấu cố định (không theo phòng ban). Mức người đề xuất
    chọn vẫn **TỰ KHAI** (server không ép server-side), nhưng từ 9/2026 admin
    có thể (tuỳ chọn, không bắt buộc) gán cột trong **Mẫu Giá** (Hệ Thống →
    Cấu Hình Nghiệp Vụ → tab "🏪 Mẫu Giá Bán Buôn", nút "🎯 Cột Margin/CK") —
    khi đã gán, hệ thống tự đối chiếu số liệu THẬT trong file bảng giá vừa tải
    lên với mức người đề xuất chọn, **CHỈ hiện cảnh báo màu vàng** cho người
    gửi nếu có vẻ không khớp để họ tự kiểm tra lại (không chặn gửi, không
    ràng buộc gì tới người duyệt — người duyệt vẫn tự do xử lý như cũ). **Từ
    10/2026**: gán được **2 cột RIÊNG** — "Margin (%)" (đối chiếu 2 mức
    MARGIN_LT5/MARGIN_GTE5) và "Chiết Khấu (%)" (đối chiếu 2 mức
    DISCOUNT_LTE5/DISCOUNT_GT5) — trước đó cả 4 mức cùng đọc chung 1 cột, dễ
    sai lệch nếu file thật tách 2 số liệu khác nhau. Bước gán cột này **CHỈ
    áp dụng Bán Buôn** — Mẫu Giá Bán Lẻ không có nút "🎯 Cột Margin/CK" (Bán
    Lẻ không có khái niệm mức Margin/Chiết Khấu tự chọn lúc nộp).
    Form nộp có thêm 3
    trường **CHỈ mang tính thông tin** cho đội Hỗ Trợ IT biết phạm vi/thời hạn
    áp giá khi xử lý (không giới hạn ai xem được đề xuất, không có xử lý tự
    động nào theo ngày hết hiệu lực — IT tự theo dõi thủ công): **"Siêu Thị Áp
    Dụng"** (Bán Lẻ — mặc định "Toàn bộ siêu thị, cửa hàng", chọn "Khác" để
    chỉ định 1-nhiều siêu thị cụ thể) hoặc **"Siêu Thị Đề Xuất"** (Bán Buôn —
    KHÔNG có "Toàn bộ", luôn bắt buộc chọn rõ siêu thị/cửa hàng áp dụng), cùng
    **"Ngày Áp Dụng"** (bắt buộc) và **"Ngày Hết Hiệu Lực"** (mặc định "Vĩnh
    viễn", chọn "Khác" để nhập ngày thật).
  - **🏢 "Đơn Vị Áp Dụng Giá Bán Buôn"** (chỉ hiện ở sub-tab Bán Buôn) — ô
    nhập tay tự do, **bắt buộc**, ghi tên đơn vị/khách hàng mà mức giá bán
    buôn này áp dụng CHO — khác hẳn "Phòng Ban Đề Xuất"/"Siêu Thị Đề Xuất" ở
    trên (đó là đơn vị NỘI BỘ tạo đề xuất). Không có danh mục hệ thống cho
    đối tác/khách hàng ngoài nên đây là ô gõ tự do, không phải chọn từ danh
    sách có sẵn.
  - **🗺️ "Vùng Giá Áp Dụng"** (chỉ hiện ở sub-tab Bán Lẻ, đối xứng "Đơn Vị Áp
    Dụng Giá Bán Buôn" ở trên) — **KHÔNG bắt buộc** (đợt 9/2026, theo yêu cầu
    người dùng — trước đó bắt buộc, nay bỏ trống vẫn gửi đề xuất được bình
    thường), chọn từ danh mục hệ thống (Hệ Thống → 🗂️ Quản Lý Danh Mục →
    "🗺️ Quản Lý Danh Mục Vùng Giá Áp Dụng", admin tự thêm/xoá), KHÔNG nhập
    tay tự do như Đơn Vị Áp Dụng Giá Bán Buôn — vì đây là khái niệm NỘI BỘ
    công ty tự định nghĩa (VD Miền Bắc/Miền Trung/Miền Nam) nên dùng danh mục
    để tránh gõ sai/không nhất quán giữa các đề xuất, NHƯNG nếu có chọn thì
    vẫn phải khớp đúng 1 giá trị trong danh mục (server đối chiếu lại, không
    tin nguyên văn giá trị client gửi).
  - **Biểu Mẫu (Hệ Thống → 📋 Biểu Mẫu)**: "IT - Duyệt Giá" trước đây gộp
    CHUNG 1 danh sách field Bán Lẻ + Bán Buôn dễ nhầm lẫn (đợt 9/2026, theo
    phản hồi người dùng) — nay tách hẳn thành 2 tab con riêng ("IT - Duyệt
    Giá (Bán Lẻ)"/"IT - Duyệt Giá (Bán Buôn)"), mỗi tab chỉ liệt kê đúng field
    của sub-tab đó. 6 field dùng chung thật (Mã Đề Xuất/Phòng Ban Đề Xuất/Mẫu
    Giá Phê Duyệt/Tệp Bảng Giá/Lý Do Điều Chỉnh Giá/Tài Liệu Bổ Sung) chỉ sửa
    được từ tab "Bán Lẻ" (cùng 1 ô nhập trên form thật, không tách 2 bản
    riêng). "Trường Bổ Sung" (field admin tự thêm) từ nay cũng TÁCH RIÊNG
    theo từng tab — field thêm cho Bán Lẻ không hiện ở Bán Buôn và ngược lại;
    cấu hình cũ (từ trước đợt tách) tự động chuyển sang cả 2 tab mới khi tải
    lại trang, không bị mất.
  - **🎫 Hỗ Trợ Yêu Cầu** — ticket helpdesk IT nội bộ, **mở cho toàn bộ nhân
    viên** (đúng vai trò "tự phục vụ" của cả mục này), vòng đời Chưa xử lý →
    Đang xử lý → Hoàn thành/Đã huỷ. Danh sách "Danh Mục" admin tự thêm/bớt/đổi
    nhãn ở màn Biểu Mẫu. **Phê duyệt là TÙY CHỌN theo từng ticket, do IT tự
    quyết định** — mặc định mọi ticket xử lý bình thường không cần qua duyệt.
    Gửi được nút "📨 Gửi/Gửi Lại Yêu Cầu Phê Duyệt" ngay từ khi ticket còn
    "Chưa xử lý" (chưa ai bấm "🎯 Nhận Xử Lý") — đúng nghiệp vụ "xin ý kiến
    quản lý TRƯỚC KHI bắt đầu xử lý". Chọn 1 người bất kỳ trong hệ thống
    (không giới hạn đúng quản lý trực tiếp theo Cơ Cấu Tổ Chức) + nhập lý do —
    ticket chuyển trạng thái phê duyệt "⏳ Đang chờ duyệt" (trạng thái xử lý
    TODO/DOING của ticket KHÔNG đổi khi gửi phê duyệt). **Trong lúc chờ hoặc
    bị từ chối, server CHẶN CỨNG (lỗi 409) cả "🎯 Nhận Xử Lý" lẫn "Cập nhật
    tiến độ"/đóng ticket** — đội IT chỉ nhận việc/tiếp tục xử lý được sau khi
    quản lý đã Duyệt. **Nhắc hạn tự động khi treo lâu (9/2026)**: yêu cầu xin
    ý kiến còn chờ xử lý quá 2 ngày sẽ tự động gửi email nhắc người được xin
    ý kiến (job chạy mỗi 24h) — không còn phải tự nhớ vào xem badge chờ trên
    giao diện.
  - **Danh sách luôn sắp xếp "Mới nhất lên đầu" + nút "🔄 Làm Mới" (11/2026,
    theo yêu cầu người dùng)** — bấm "🔄 Làm Mới" ở đầu danh sách chỉ tải lại
    đúng dữ liệu ticket + vẽ lại đúng màn này, không cần F5 cả trang (mirror
    nút Làm Mới ở các tab khác, VD "🏷️ Phê Duyệt Giá" ngay cạnh). **LỖI ĐÃ VÁ
    cùng đợt**: ticket tự sinh từ 1 việc nhãn IT trong quy trình Onboarding/
    Offboarding (nút "Tạo Ticket IT" trong Chi Tiết Quy Trình) trước đây
    thiếu "Thời Gian Tạo" (đi tắt khi tạo, không qua đường chung gán mốc
    thời gian), khiến các ticket này luôn rơi xuống cuối danh sách dù vừa
    mới tạo — nay đã gán đúng mốc thời gian, sắp xếp đúng vị trí mới nhất.
    **Ticket CŨ đã tạo TRƯỚC bản vá này** (đã có sẵn trên hệ thống thật,
    đang thiếu Thời Gian Tạo) **tự động sắp xếp đúng vị trí ngay khi tải
    lại trang** — không cần thao tác gì thêm, không cần sửa dữ liệu: màn
    hình tự suy luận lại mốc thời gian từ chính mã nội bộ của ticket đó.
    **LỖI ĐÃ VÁ thêm (cùng đợt, theo yêu cầu người dùng kèm ảnh thật)**:
    ticket tự sinh từ Onboarding/Offboarding cũng thiếu luôn "Mã Yêu Cầu"
    (cột trống) — nay tự sinh đúng khuôn `HCRC-<Phòng Ban>-ITHT-<số thứ
    tự>` như ticket tạo bằng tay. Chỉ áp dụng cho ticket tạo MỚI SAU bản
    vá — ticket CŨ đã tạo trước đó (3 ticket "[Onboarding] Tạo email công
    ty..." trong ảnh gốc người dùng gửi) vẫn giữ nguyên "Mã Yêu Cầu" trống
    (không hồi tố được vì không còn đủ dữ liệu để sinh đúng số thứ tự lịch
    sử tại đúng thời điểm đó).
  - **📐 Mẫu Giá tách riêng theo kênh (10/2026)** — mỗi Mẫu Giá (Hệ Thống →
    Hỗ Trợ IT → "📐 Mẫu Giá", khuôn cột đối chiếu tên cột với file bảng giá
    nộp lên) giờ gắn cố định với ĐÚNG 1 kênh (Bán Lẻ hoặc Bán Buôn) — màn
    quản trị Mẫu Giá và ô chọn mẫu lúc nộp đề xuất chỉ liệt kê đúng mẫu của
    kênh đang mở, **xoá 1 mẫu ở kênh này không còn ảnh hưởng gì tới mẫu của
    kênh kia** (trước đây dùng chung 1 danh sách — xoá nhầm mẫu bên này làm
    mất luôn đối chiếu cột của bên kia, đúng lỗi dữ liệu người dùng phản
    ánh). Mẫu tạo TRƯỚC đợt này (chưa gắn kênh) vẫn hiện ở cả 2 kênh như cũ,
    không mất dữ liệu — chỉ mẫu tạo MỚI từ nay mới bắt buộc gắn đúng kênh
    đang thao tác.
  - **🔔 Gia Hạn Dịch Vụ CNTT** — chỉ đội IT thấy được, quản lý nội bộ danh
    mục dịch vụ/hợp đồng CNTT của chính đội IT (tên miền, hosting, license
    phần mềm...), không qua bước duyệt nào, có nhắc hết hạn qua email cùng
    khuôn Giấy Phép. "Loại Dịch Vụ" là danh mục admin-editable, vẫn tự học
    thêm khi ai gõ loại mới lúc thêm dịch vụ.
  - **Cây phân quyền (khối 15, chia nhỏ 10/2026)** — trước đây chỉ 3 quyền gộp
    (`itPriceProposeCreate`/`itManage`/`itPriceEmergencyRejectApprove`), nay
    tách thành **7 quyền riêng** để đúng với thực tế nhiều người chỉ phụ trách
    1 mảng: **Đề xuất duyệt giá Bán Buôn**/**Đề xuất duyệt giá Bán Lẻ** (2 cờ
    riêng — ai chỉ được đề xuất 1 loại thì chỉ tick đúng quyền loại đó, form
    tạo tự ẩn/hiện theo đúng sub-tab đang mở); **🛠️ Đội Hỗ Trợ IT** (`itManage`,
    GIỮ NGUYÊN tên nhưng thu hẹp lại — giờ CHỈ còn điều khiển ai **nhận xử lý
    ticket "🎫 Hỗ Trợ Yêu Cầu"**, không còn tự động áp giá/xem hết Phê Duyệt
    Giá/quản lý Gia Hạn Dịch Vụ như trước); **💲 Hỗ trợ giá Bán Buôn/Bán Lẻ**
    (quyền MỚI `itPriceSupport` — áp giá sau khi duyệt xong + xem toàn bộ hồ
    sơ Phê Duyệt Giá, vẫn GỘP CHUNG cho cả 2 loại giá theo đúng yêu cầu người
    dùng khi chia nhỏ); **🔔 Sử dụng Gia Hạn Dịch Vụ** (quyền MỚI
    `itServiceRenewalManage`, tách hẳn khỏi `itManage`); **Phê duyệt từ chối
    khẩn cấp Bán Buôn**/**Bán Lẻ** (2 cờ riêng theo đúng loại giá của hồ sơ).
    Việc **DUYỆT thật sự** (bước chính trong quy trình Phê Duyệt Giá, KHÔNG
    nằm trong 7 quyền trên) hoàn toàn không đổi — vẫn theo cấu hình phòng ban
    (Bán Lẻ)/mức Margin-Chiết Khấu (Bán Buôn) ở **Hệ Thống → Quy Trình & Phê
    Duyệt**. **Yêu Cầu Bổ Sung giữa chừng tự reset lại từ Bước 1 (từ 9/2026)**:
    nếu người duyệt bấm "Yêu Cầu Bổ Sung" khi hồ sơ ĐÃ có ít nhất 1 bước
    duyệt xong trước đó (Bán Lẻ nhiều bước theo phòng ban), khi người đề xuất
    nộp tệp bảng giá bổ sung, các bước đã duyệt trước đó tự động mất hiệu lực
    và quy trình quay lại Bước 1 để duyệt lại toàn bộ với tệp mới — tránh
    tình huống các bước trước duyệt dựa trên số liệu giá đã lỗi thời. Yêu cầu
    bổ sung từ đội Hỗ Trợ IT (sau khi đã duyệt xong, trước khi áp giá) không
    áp dụng luật này. **Nhắc hạn tự động khi treo lâu (9/2026)**: Yêu Cầu Bổ
    Sung chưa được người đề xuất phản hồi, hoặc Từ Chối Khẩn Cấp chưa được
    người có quyền xử lý — treo quá 2 ngày sẽ tự động gửi email nhắc (job
    chạy mỗi 24h), mỗi yêu cầu chỉ nhắc đúng 1 lần. Có migrate 1 lần khi khởi động server (server-side, không mất
    quyền tài khoản cũ): ai đang có `itPriceProposeCreate` được cấp sẵn CẢ 2
    quyền đề xuất mới; ai đang có `itManage` được cấp sẵn thêm `itPriceSupport`
    + `itServiceRenewalManage`; ai đang có `itPriceEmergencyRejectApprove`
    được cấp sẵn CẢ 2 quyền từ chối khẩn cấp mới — chạy đúng 1 lần, admin có
    thể vào cây phân quyền thu hẹp lại sau nếu muốn tách đúng theo vai trò
    thực tế của từng người.
  - **Tên file tải về cộng thêm mã phiếu đằng trước (MỚI 11/2026)**: theo yêu
    cầu đội Hỗ Trợ IT ("đối chiếu lại sau này biết file này cập nhật từ mã
    phiếu nào") — cả 3 nút tải file của 1 hồ sơ Phê Duyệt Giá ("⬇️ Tải file
    gốc", "⬇️ Tải" ở Tài liệu bổ sung, "⬇️ Tải file đã đánh dấu") nay tải về
    với tên dạng `<mã phiếu> - <tên file gốc>` thay vì chỉ `<tên file gốc>`
    như trước — CHỈ đổi tên lúc TẢI, không đụng tới tên file đã lưu/hiển thị
    trong hệ thống. Áp dụng như nhau cho cả Bán Lẻ lẫn Bán Buôn (cùng 1 modal
    chi tiết, không cần cấu hình gì thêm).
  - **"🖨️ Xem/⬇️ Tải Phiếu Phê Duyệt" (MỚI 11/2026, chỉ Bán Buôn)**: sau khi
    đề xuất Bán Buôn đã **phê duyệt hoàn tất**, mở modal Chi Tiết hồ sơ sẽ
    thấy 2 nút này — in/lưu được 1 "Phiếu Phê Duyệt Giá Bán Buôn" đầy đủ thông
    tin như lúc nhập form (mã đề xuất, phòng ban, mức áp dụng, đơn vị áp dụng
    giá bán buôn, siêu thị đề xuất, ngành hàng, lý do, mẫu giá, ngày áp dụng/
    hết hiệu lực) + bảng toàn bộ mã hàng đã phê duyệt (lấy đúng từ file Excel
    đã duyệt) + chân ký từng bước phê duyệt thực tế (tên, chức danh, thời
    gian, ý kiến nếu có) — cùng khuôn "Phiếu Phê Duyệt" đang dùng cho Đăng Ký
    Xe/Hợp Đồng/Văn Bản Trình/Đặt Hàng NCC/VPP. Ai xem/tải được: người tạo đề
    xuất, bất kỳ ai đã từng duyệt ở bất kỳ bước nào (kể cả bước đã qua lâu),
    hoặc admin. "⬇️ Tải Phiếu" tải thành 1 file `.html` độc lập mở/in được
    ngay cả ngoài hệ thống, để lưu bản cứng.
  - **Bảng mặt hàng hiển thị khớp đúng định dạng Excel (MỚI 11/2026)**: trước
    đây chỉ cột %  (Margin/Chiết Khấu) được định dạng lại khi hiển thị, còn
    cột Đơn Giá/Số Lượng hiện nguyên chuỗi thô đọc từ file (VD `185000` thay
    vì `185.000 đ`). Nay hệ thống tự nhận diện thêm 2 nhóm cột theo TÊN CỘT
    (không phân biệt hoa/thường/dấu, cùng cơ chế đã có cho %): cột có tên chứa
    "Đơn Giá"/"Giá Bán"/"Giá Vốn"/"Thành Tiền"... hiện có dấu chấm phân cách
    nghìn + đơn vị "đ"; cột có tên chứa "Số Lượng"/"SL"... hiện có dấu chấm
    phân cách nghìn. Áp dụng ở CẢ 3 nơi: bảng xem trước lúc tải Excel lên,
    bảng mặt hàng trong modal Chi Tiết đề xuất, và bảng mã hàng trong Phiếu
    Phê Duyệt ở mục ngay trên — **chỉ đổi cách HIỂN THỊ, không đụng tới dữ
    liệu đã lưu trong hệ thống/file gốc**.
  - **4 cải tiến thêm cho Phiếu Phê Duyệt Bán Buôn (MỚI 11/2026)**: (1) mọi
    cột số (kể cả cột chưa thuộc 3 nhóm %/Đơn Giá/Số Lượng ở trên, VD "Tỷ Lệ
    %"/"CP"...) nay làm tròn còn ĐÚNG 2 số thập phân khi hiển thị trên web
    lẫn bản in (file Excel gốc tải về vẫn giữ nguyên hiện trạng, không đổi);
    (2) phiếu khi in tự chuyển khổ NGANG (landscape) để vừa 1 trang chiều
    ngang với bảng nhiều cột, không ảnh hưởng tới khổ in của các Phiếu Phê
    Duyệt khác (Xe/Hợp Đồng/VPP...) vẫn in khổ dọc như cũ; (3) hết lỗi hiện
    trùng 2 cột "STT" (xảy ra khi Mẫu Giá/file bảng giá đã có sẵn 1 cột tên
    "STT" — phiếu tự lọc bỏ cột STT đọc từ file, chỉ giữ cột STT tự đánh số);
    (4) bước "Xem trước nội dung tệp" lúc tải file bảng giá lên nay tự hiện
    cảnh báo (không chặn nộp) nếu phát hiện cột "STT" thừa, gợi ý dọn khỏi
    Mẫu Giá/file gốc cho gọn.
  - **Modal xem file Excel đính kèm (mọi module, không riêng Giá) hiển thị
    đúng định dạng Excel (MỚI 11/2026)**: bấm "👁️ Xem" trên BẤT KỲ file Excel
    đính kèm nào trong hệ thống (Giá, Tài Liệu, Hợp Đồng...) nay hiện đúng
    định dạng gốc trong Excel — cột % hiện đúng dạng phần trăm (thay vì số
    thô dài như `0.252...`), cột có định dạng phân cách nghìn hiện đúng dấu
    chấm ngăn cách, cột ngày tháng hiện đúng `dd/mm/yyyy` — thay vì hiện
    nguyên giá trị thô đọc được từ ô Excel như trước.
  - **IT yêu cầu bổ sung bảng giá SAU KHI hồ sơ đã phê duyệt xong — nay BẮT
    BUỘC duyệt lại từ Bước 1 trước khi áp giá tiếp (vá lỗ hổng 11/2026)**:
    trước đây nếu đội Hỗ Trợ IT bấm "Yêu Cầu Bổ Sung" khi hồ sơ ĐÃ ở trạng
    thái Đã Phê Duyệt (khác với "Yêu Cầu Bổ Sung" của người duyệt GIỮA
    CHỪNG đã có từ trước, mục ngay trên), tệp bảng giá mới người đề xuất nộp
    lên có thể chứa số liệu khác hẳn tệp đã duyệt mà KHÔNG ai phê duyệt lại
    — IT áp giá thẳng theo file mới mà không qua bước xét duyệt nào. Nay cả
    2 tình huống (approver giữa chừng / IT sau khi đã duyệt xong) đều CÙNG
    áp dụng luật: nộp tệp bổ sung tự mất hiệu lực các bước đã duyệt trước
    đó + hồ sơ quay lại "Chờ Phê Duyệt", Bước 1 — áp giá chỉ thực hiện được
    sau khi duyệt lại xong từ đầu với số liệu mới.
  - **Phản hồi Yêu Cầu Bổ Sung giờ sửa lại được TOÀN BỘ thông tin đề xuất,
    không chỉ tệp bảng giá (MỚI 11/2026)**: trước đây khi bị yêu cầu bổ sung
    (từ người duyệt giữa chừng HOẶC từ đội Hỗ Trợ IT sau khi đã duyệt xong),
    người đề xuất chỉ tải thêm được 1 tệp bảng giá mới — mọi thông tin khác
    (mức áp dụng/vùng giá, siêu thị-ngành hàng áp dụng, ngày áp dụng/hết hiệu
    lực, Mẫu Giá, lý do, Trường Bổ Sung, và **"Nhóm Phê Duyệt Cuối" — tức
    người phê duyệt bổ sung**) đều khoá cứng, không sửa lại được dù chính
    những thông tin đó là lý do bị yêu cầu bổ sung. Nay bấm mở lại hồ sơ đang
    chờ bổ sung sẽ thấy 1 form đầy đủ, điền sẵn toàn bộ giá trị hiện có, sửa
    được MỌI field (kể cả đổi người phê duyệt bổ sung) rồi gửi lại 1 lần —
    tệp bảng giá mới vẫn TUỲ CHỌN (không chọn lại thì giữ nguyên tệp cũ). Áp
    dụng CẢ 2 kênh Bán Lẻ (Mua Hàng)/Bán Buôn (Vận Hành); luật "nộp bổ sung tự
    quay lại Chờ Phê Duyệt, Bước 1" ở mục ngay trên vẫn giữ nguyên không đổi.
  - **"🎫 Hỗ Trợ Yêu Cầu" (ticket IT chung) tạo xong tự gửi email báo đội Hỗ
    Trợ IT (MỚI 11/2026)**: trước đây tạo ticket mới hoàn toàn không có
    thông báo gì — đội IT chỉ biết bằng cách tự vào danh sách kiểm tra thủ
    công, dễ bỏ sót ticket khẩn. Nay tạo ticket xong tự gửi email cho mọi
    tài khoản có quyền "🛠️ Đội Hỗ Trợ IT"/admin, nêu rõ người gửi + tiêu đề +
    danh mục sự cố — admin có thể tắt riêng email này ở "🔔 Thông Báo Email
    Phê Duyệt" (Hệ Thống) nếu không muốn nhận.
  - **Gửi "Từ Chối Khẩn Cấp" — trạng thái ngoài danh sách/tiêu đề hồ sơ nay
    hiện đúng "⏳ Chờ Duyệt Hủy" (vá lỗi hiển thị 11/2026)**: trước đây sau
    khi gửi yêu cầu Từ Chối Khẩn Cấp cho 1 hồ sơ đã phê duyệt, danh sách Phê
    Duyệt Giá/tiêu đề modal chi tiết của CHÍNH hồ sơ đó vẫn hiện nguyên "✅
    Đã phê duyệt" — chỉ mở modal chi tiết mới thấy rõ đang có yêu cầu chờ
    xét duyệt, dễ nhầm tưởng hồ sơ đã ổn định trong khi thực ra đang chờ
    quyết định huỷ. Nay badge trạng thái hiện đúng "⏳ Chờ Duyệt Hủy" ngay ở
    danh sách lẫn tiêu đề chi tiết — khớp đúng với "⏳ Đang chờ duyệt" đã
    hiện sẵn ở Approval Hub. Email cho người duyệt (kèm lý do) + email phản
    hồi người gửi khi duyệt/từ chối yêu cầu vẫn giữ nguyên như trước.
  - **"🏪 QT Giá Bán Buôn (Siêu Thị)" — người duyệt Phê Duyệt Giá Bán Buôn
    (10/2026, CÙNG CƠ CHẾ "🏬 Quy Trình Đặt Hàng Siêu Thị" ở mục 4.4 Vận Hành,
    xem đầy đủ cách khớp Chức danh/Người cụ thể/Siêu Thị Phụ Trách ở đó)**:
    trước đây "Theo vị trí" (chọn 1 chức danh KHÔNG kèm phòng ban, VD "Giám
    Đốc Siêu Thị") ở màn "🔄 Quy Trình & Phê Duyệt" (mục "💰 QT Giá Bán Buôn")
    khớp **TẤT CẢ người giữ chức danh đó trên TOÀN CÔNG TY** — vì bước duyệt
    là ĐỒNG DUYỆT (đòi TẤT CẢ người trong danh sách phải bấm Duyệt), đề xuất
    của 1 siêu thị bị **treo chờ GĐST của MỌI siêu thị khác** cùng duyệt dù
    không liên quan gì tới siêu thị đó. Nay màn "🔄 Quy Trình & Phê Duyệt" (mục
    "💰 QT Giá Bán Buôn") **CHỈ còn quyết định SỐ BƯỚC** cho từng 1 trong 4 mức
    Margin/Chiết Khấu cố định — **NGƯỜI DUYỆT từng bước của từng mức** chuyển
    sang cấu hình ở sub-tab riêng **"🏪 QT Giá Bán Buôn (Siêu Thị)"** (Hệ Thống
    → 🔀 Nghiệp Vụ Nâng Cao, cạnh "🏬 Quy Trình Đặt Hàng Siêu Thị"). Màn này có
    THÊM 1 dropdown "Đang xem Mức" ở đầu (chọn 1 trong 4 mức Margin/Chiết
    Khấu) — bảng bên dưới chỉ hiện đúng dòng cấu hình của mức đang chọn, vì
    MỖI MỨC có quy trình/người duyệt HOÀN TOÀN RIÊNG (khác "🏬 Quy Trình Đặt
    Hàng Siêu Thị" chỉ có 1 quy trình duy nhất nên không cần dropdown này).
    Dòng "Chức danh" + để trống "Siêu Thị Phụ Trách" (Mặc định) tự khớp theo
    Phòng Ban/Vị Trí Kiêm Nhiệm của từng người giữ đúng chức danh với ĐÚNG
    siêu thị của đề xuất (VD "Giám Đốc siêu thị" mặc định → đề xuất của Siêu
    Thị A chỉ GĐST **đang thuộc Siêu Thị A** thấy/duyệt được, GĐST Siêu Thị
    B/C không còn bị kéo vào nữa). RETAIL (Phê Duyệt Giá Bán Lẻ, theo phòng
    ban ở `itPriceDeptWorkflows`) KHÔNG đụng tới gì — vẫn hành vi cũ 100%, chỉ
    WHOLESALE đổi cơ chế người duyệt.
    - **[Nghiêm trọng] LỖI ĐÃ VÁ (11/2026, người dùng báo lại)**: "ĐÚNG siêu
      thị của đề xuất" ở trên trước đây lấy NHẦM theo **phòng ban của người
      TẠO đề xuất** — nếu người tạo ở **HO** (không thuộc riêng 1 siêu thị
      nào), hệ thống không khớp được GĐST nào cả, bước 1 "treo" vĩnh viễn
      (chỉ admin can thiệp được). Nay khớp đúng theo **ô "🏬 Siêu Thị Đề
      Xuất"** đã chọn trên form (không phải phòng ban người tạo) — đúng tinh
      thần ban đầu của tính năng này, áp dụng được cả khi người tạo đề xuất
      ở HO. Đề xuất chọn **nhiều siêu thị cùng lúc**: GĐST của **bất kỳ**
      siêu thị nào trong danh sách đã chọn đều được tính vào bước đó (nhưng
      vẫn cần **đủ cả** những GĐST đã khớp bấm Duyệt — đồng duyệt, giống hệt
      cơ chế "Ngành Hàng" ngay dưới).
    - **[Nghiêm trọng] LỖI ĐÃ VÁ (11/2026, người dùng báo "cấu hình Phó Tổng
      Giám Đốc mà Xem Trước báo chưa có người duyệt")**: dòng "Chức danh" chọn
      1 **chức danh CẤP CÔNG TY** (VD "Phó Tổng Giám Đốc", "Tổng Giám Đốc" —
      không ghép phòng ban, khác hẳn "Giám Đốc Siêu Thị" gắn liền 1 siêu thị
      cụ thể) để "Siêu Thị Phụ Trách" = Mặc định trước đây **KHÔNG BAO GIỜ**
      khớp được người duyệt — hệ thống nhầm đòi hỏi phòng ban thật của người
      đó (VD "Ban Giám Đốc") phải trùng tên 1 siêu thị trên đề xuất, điều
      KHÔNG THỂ xảy ra với 1 vị trí cấp công ty. Màn cấu hình vẫn hiện đúng
      "👤 N người" (không lộ ra lỗi này), chỉ thấy khi bấm "Xem Trước Quy
      Trình" hoặc gửi đề xuất thật (hồ sơ treo vĩnh viễn ở bước đó). Nay: chức
      danh CẤP CÔNG TY (không thuộc danh mục "Siêu Thị") khớp **MỌI người
      đang giữ đúng chức danh đó trên toàn công ty**, không đòi hỏi gì về
      siêu thị/phòng ban — đúng tinh thần "Mặc định = không giới hạn". Chức
      danh gắn với Siêu Thị (VD "Giám Đốc Siêu Thị") **giữ nguyên 100%** hành
      vi khớp theo đúng siêu thị như trước, không bị ảnh hưởng.
  - **"Ngành Hàng" cho Phê Duyệt Giá Bán Buôn (đợt sau 10/2026)** — thêm 1
    chiều lọc người duyệt THỨ 2, **HOÀN TOÀN ĐỘC LẬP** với "Siêu Thị Phụ
    Trách" ở trên (cơ chế Siêu Thị/Phòng Ban giữ nguyên 100%, không đụng gì,
    theo đúng yêu cầu người dùng):
    - **Danh Mục Ngành Hàng** (mới, Hệ Thống → Quản Lý Danh Mục): admin tự
      Thêm/Sửa/Xóa + Tải Mẫu/Nhập/Xuất Excel. Mỗi ngành hàng có tên hiển thị
      và phòng ban áp dụng tuỳ chọn (để trống = dùng chung mọi phòng ban —
      ảnh hưởng tới việc ai THẤY ngành hàng nào khi chọn trên form, không
      liên quan tới việc khớp người duyệt bên dưới).
    - **"🏷️ Ngành Hàng Áp Dụng"** — trường multi-select MỚI, BẮT BUỘC (chọn
      ≥1), nằm ngay cạnh "🏬 Siêu Thị Đề Xuất" trên form Phê Duyệt Giá Bán
      Buôn (Vận Hành). Người tạo đề xuất chọn đề xuất này áp dụng cho (1
      hoặc nhiều) ngành hàng nào.
    - **"🏷️ Ngành Hàng Phụ Trách"** — cột MỚI trong "🏪 QT Giá Bán Buôn (Siêu
      Thị)" (cùng màn cấu hình người duyệt theo bước ở trên): để TRỐNG =
      **Mặc định** (khớp MỌI ngành hàng); chọn 1 hoặc nhiều ngành hàng = chỉ
      khớp đúng các ngành hàng đã chọn. Một dòng chỉ được tính là nguồn người
      duyệt nếu khớp **CẢ 2 điều kiện cùng lúc** (Siêu Thị Phụ Trách VÀ Ngành
      Hàng Phụ Trách) — VD dòng khai "Siêu thị A" + "Ngành hàng Thực Phẩm"
      chỉ áp dụng cho đề xuất VỪA chọn Siêu thị A VỪA chọn ngành Thực Phẩm,
      không áp dụng nếu đề xuất chỉ khớp 1 trong 2. Nếu đề xuất chọn NHIỀU
      ngành hàng khớp NHIỀU dòng khác nhau, người duyệt từ TẤT CẢ các dòng đó
      đều phải duyệt (hợp lại rồi mới yêu cầu đủ — giống đúng cơ chế "hợp
      lại" của Siêu Thị Phụ Trách đã nêu ở trên, không loại trừ nhau).
    - **Đổi mã (`code`) 1 ngành hàng ở Danh Mục Ngành Hàng nay TỰ CASCADE**
      (10/2026) sang cả dòng cấu hình "Ngành Hàng Phụ Trách" lẫn đề xuất đã
      tạo (kể cả đang PENDING) — trước đây đổi/gõ sai mã làm 2 bên "mồ côi"
      lẫn nhau, approver bước đó tự mất tác dụng với ngành hàng đó mà không
      có cảnh báo rõ ràng. **Xoá hẳn** 1 ngành hàng vẫn giữ nguyên đánh đổi cũ
      (không cascade, dữ liệu cũ giữ nguyên mã), nhưng hộp xác nhận xoá nay
      nêu rõ **số dòng cấu hình + số đề xuất đang chờ duyệt** đang dùng mã đó,
      để admin biết trước phạm vi ảnh hưởng.
  - **Dọn hẳn UI chọn người duyệt chết ở màn "🔄 Quy Trình & Phê Duyệt"
    (10/2026)** — ngay sau khi đưa cơ chế trên vào, admin hỏi lại "quy trình
    đang nằm trong Phê Duyệt có nên bỏ đi không, nó còn tác dụng gì không?".
    Xác nhận: phần chọn người duyệt/"Theo vị trí" theo từng bước ở màn "🔄 Quy
    Trình & Phê Duyệt" (mục "💰 QT Giá Bán Buôn") KHÔNG còn hiện ra nữa (trước
    đó chỉ cảnh báo "không còn tác dụng" nhưng UI vẫn còn, dễ gây nhầm) — màn
    này giờ CHỈ còn đúng 1 việc: "Chọn mẫu quy trình" (số bước) cho từng mức.
    Dữ liệu người duyệt đã lưu TRƯỚC ĐÓ ở màn cũ vẫn được GIỮ NGUYÊN trong CSDL
    (không xoá/không migrate) — chỉ không còn đường nào sửa/xem lại qua màn
    cũ nữa; người duyệt thật từ nay tra 100% qua sub-tab "🏪 QT Giá Bán Buôn
    (Siêu Thị)" ở trên. Cùng đợt: "🏬 Quy Trình Đặt Hàng Siêu Thị" (operationOrders
    STORE, mục 4.4 Vận Hành) cũng được dọn tương tự — xem ghi chú ở đó.
    "📦 Đặt Hàng Tại HO" KHÔNG bị ảnh hưởng (chưa có sub-tab riêng thay thế,
    màn "🔄 Quy Trình & Phê Duyệt" vẫn là nơi cấu hình người duyệt DUY NHẤT).
  - **📐 Mẫu Giá dời sang Hệ Thống → Cấu Hình Nghiệp Vụ (10/2026)** — panel
    quản trị Mẫu Giá (thêm/thay/đổi tên/gán cột Margin/xoá) không còn nằm ở
    Hỗ Trợ IT nữa, đã dời sang màn MỚI **⚙️ Hệ Thống → Cấu Hình Nghiệp Vụ**
    (2 sub-tab **🏷️ Mẫu Giá Bán Lẻ**/**🏪 Mẫu Giá Bán Buôn**, dropdown "🛠️
    Hệ Thống ▾" ở sidebar) — màn này thiết kế làm nơi tập trung các cấu hình
    nghiệp vụ khác sẽ bổ sung về sau, không chỉ riêng Mẫu Giá. Tab "Hỗ Trợ IT
    → Phê Duyệt Giá" chỉ còn xem danh sách + xử lý (Duyệt/Từ chối/Nhận xử
    lý/Áp giá) — dropdown chọn mẫu ở form tạo đề xuất (Mua Hàng cho Bán Lẻ,
    Vận Hành cho Bán Buôn) không đổi vị trí, chỉ panel quản trị đổi chỗ. **Từ
    10/2026**: nút "🎯 Cột Margin/CK" (gán cột đối chiếu Margin/Chiết Khấu,
    nay cho chọn 2 cột riêng) chỉ còn hiện ở tab **🏪 Mẫu Giá Bán Buôn** — tab
    **🏷️ Mẫu Giá Bán Lẻ** đã ẩn hẳn bước này (Bán Lẻ không có mức Margin/
    Chiết Khấu tự chọn lúc nộp nên không cần đối chiếu).
  - **Cây phân quyền — 4 quyền Phê Duyệt Giá dời sang đúng module nghiệp vụ
    (10/2026)** — **Đề xuất duyệt giá Bán Buôn**/**Phê duyệt từ chối khẩn cấp
    Bán Buôn** dời từ "15. Hỗ Trợ IT" sang "22. Vận Hành"; **Đề xuất duyệt giá
    Bán Lẻ**/**Phê duyệt từ chối khẩn cấp Bán Lẻ** dời sang mục MỚI "26. Mua
    Hàng — Phê Duyệt Giá" (tách riêng khỏi "25. Mua Hàng > BAS" — 2 nghiệp vụ
    độc lập, không liên quan chiết khấu NCC). Đây CHỈ là đổi vị trí hiển thị
    trong cây phân quyền cho đúng module nghiệp vụ phụ trách — khoá quyền
    (id checkbox) và hành vi gán/lưu quyền hoàn toàn không đổi, ai đã có
    quyền từ trước vẫn giữ nguyên, không cần cấp lại.

### 4.3. Tài Chính & Hợp Đồng

Nhóm module người TẠO hồ sơ (thường là phòng chuyên môn) và người DUYỆT
(thường là Kế Toán/Ban Giám Đốc) cùng dùng — trọng tâm là dòng tiền/pháp lý,
khác nhóm 4.2 ở chỗ luôn cần ít nhất 1 bước duyệt tài chính riêng.

- **Hợp Đồng** — 2 sub-tab: **Phê Duyệt** (tạo mới hồ sơ gốc HOẶC phụ lục, cả
  hai đều LUÔN vào hàng chờ duyệt (trạng thái `PENDING`) — server đã bỏ hẳn
  short-circuit tự duyệt, kể cả người tạo có quyền admin/duyệt hợp đồng vẫn
  phải đi qua đúng quy trình Phê Duyệt đã cấu hình cho phòng ban đó) và **Quản
  Lý Hợp Đồng & Giấy Phép** (nhập tay hồ sơ đã có chữ ký thật ký ngoài hệ thống,
  tự động ở trạng thái đã duyệt ngay, không qua hàng chờ). Có thể khai Đợt
  Thanh Toán ngay khi tạo hồ sơ (liên kết sang module Thanh Toán).
  - **⚠️ Quyền RIÊNG cho "Nhập Hợp Đồng/Phụ Lục Đã Ký" (9/2026)**: vì hồ sơ
    nhập theo cách này được đánh dấu **ĐÃ DUYỆT ngay, bỏ qua toàn bộ quy trình
    Phê Duyệt**, nút này không còn dùng chung quyền "Tạo hồ sơ hợp đồng"
    (`contractCreate`) nữa mà cần 1 quyền riêng **"📥 Nhập Hợp Đồng / Phụ Lục
    ĐÃ KÝ"** (`contractImportSigned`, tick trong cây phân quyền của form Sửa
    Người Dùng, khối "4. Hợp Đồng & Giấy Phép"). Người không có quyền này vào
    sub-tab "Quản Lý HĐ" sẽ **không thấy form nhập** (vẫn xem/theo dõi danh
    sách hợp đồng bình thường). **Sau khi cập nhật code, admin phải tự cấp
    quyền này cho đúng người (HR/kế toán) — không ai được cấp mặc định.**
  - **Sửa hồ sơ**: đổi "Phòng ban" khi sửa hợp đồng nay phải nằm trong đúng
    phạm vi quyền tạo hợp đồng của người sửa và khớp danh mục phòng ban/siêu
    thị thật (trước đây không kiểm gì, có thể đẩy hồ sơ sang phòng ban ngoài
    quyền mình rồi kéo theo cả quy trình duyệt sang đó).
  - **Vá dư thừa (11/2026)**: bỏ hẳn checkbox phẳng "✅ Duyệt hợp đồng" (contractApprove) khỏi cây
    phân quyền — rà soát code xác nhận quyền duyệt hợp đồng THẬT 100% do đúng bước/phòng ban/Nhóm Phê
    Duyệt Trình-HĐ quyết định (canApproveStep(), không hề đọc lại cờ phẳng này), checkbox cũ chỉ còn tác
    dụng (dư thừa) trong 1 điều kiện hiện module "✅ Phê Duyệt" vốn đã có 3 check chính xác hơn bên cạnh.
    Không ảnh hưởng ai đang dùng hệ thống (admin không cần làm gì thêm).
  - **Nhóm Phê Duyệt HĐ & Cấp Phê Duyệt Cuối Cùng tự cấu hình** (10/2026, sub-tab
    **Phê Duyệt**) — cùng khuôn với Văn Bản Trình (mục 4.1), ở **Hệ Thống →
    🔀 Quy Trình Nâng Cao → 🖋️ Nhóm Phê Duyệt Trình/HĐ** (từ v23.65 — trước đó
    là mục 14 trong cây phân quyền của form Sửa Người Dùng) admin tự **đổi
    tên/thêm/xoá** các
    nhóm phê duyệt bổ sung (trước đây cố định 4 nhóm Giám Đốc-Phó Giám Đốc/
    Phó Tổng Giám Đốc/Bộ Phận Trợ Lý-Thư Ký/Tổng Giám Đốc, giờ tuỳ ý — Hợp
    Đồng không có khái niệm nhóm "không chặn quy trình" như Văn Bản Trình, mọi
    nhóm đều là 1 bước duyệt thật) — tên nhóm ở đây là nguồn dữ liệu cho danh
    sách "Phê duyệt" ở form tạo Hợp Đồng. Mỗi nhóm có cờ **"Chỉ 1 người?"**
    (nhóm chỉ được gán tối đa 1 thành viên). Cùng màn có bảng **"Cấp Phê
    Duyệt Cuối Cùng"** — admin tự đổi tên/thêm/xoá cấp, mỗi cấp gán "Nhóm
    Được Chọn" (hiện ra để tick) và "Nhóm Bắt Buộc" (tự động khoá tick sẵn);
    cấp "Phê duyệt khác" có khoá 🔒 (mặc định hệ thống, không xoá được). Đổi
    tên/thêm nhóm-cấp KHÔNG ảnh hưởng hồ sơ đã tạo trước đó.
  - **Chọn người phê duyệt cụ thể khi nhóm có nhiều người** — nhóm chỉ **đúng
    1 người** → tự dùng người đó, KHÔNG hiện hộp chọn. Nhóm có **nhiều hơn 1
    người** (không bật "Chỉ 1 người") → hiện thêm 1 hộp chọn bắt buộc chọn
    **đúng 1 người cụ thể** trong nhóm duyệt bước đó. Nhóm chưa gán ai (0
    người) thì không tạo được hồ sơ cho tới khi admin gán thành viên.
  - **Cấu hình quy trình Phê Duyệt RIÊNG theo "Loại Pháp Lý" (11/2026)** — cùng
    khuôn Văn Bản Trình theo Loại Tờ Trình (mục 4.1): tại **Hệ Thống → 🔄 Quy
    Trình & Phê Duyệt → Hợp đồng - Phê duyệt**, màn hiện thêm 1 hàng tab chọn
    đúng "Loại Pháp Lý" (danh mục Biểu Mẫu → "Loại Pháp Lý") NGAY TRÊN khối
    cấu hình theo phòng ban — chọn 1 loại rồi cấu hình số bước/người duyệt
    riêng cho ĐÚNG loại đó, các loại khác không bị đụng tới. Loại CHƯA từng
    được cấu hình riêng tự rơi về cấu hình chung cũ (hành vi 100% như trước
    11/2026, không phá vỡ gì) — chỉ khi admin chủ động chọn 1 loại rồi "Lưu
    Cấu Hình" mới tách riêng loại đó ra. **CHỈ áp dụng cho sub-tab "Phê
    Duyệt"** — sub-tab "Quản Lý HĐ" (Tài liệu ký) KHÔNG có khái niệm theo
    loại, vẫn 1 quy trình chung theo phòng ban như trước. Nút "🔍 Xem Quy
    Trình" trên form tạo hợp đồng/phụ lục mới cũng tự đọc đúng Loại Pháp Lý
    đang chọn trên form để xem trước đúng người duyệt sẽ gặp. Người CHỈ được
    cấu hình làm người duyệt riêng theo 1 loại cụ thể (không có trong cấu
    hình chung, không thuộc Nhóm Phê Duyệt Trình/HĐ) vẫn thấy đúng tab "Hợp
    Đồng" và hộp thư "✅ Phê Duyệt" như người duyệt bình thường. "⚡ Áp Dụng
    Nhanh" (mục 3.6) cũng hỗ trợ lọc theo Loại Pháp Lý cho module này — set
    nhanh số bước mặc định riêng cho 1/nhiều loại cụ thể thay vì phải vào
    từng tab loại gán tay.
  - **🔀 Chuyển Tiếp Xin Ý Kiến / ⏰ Quá Hạn Xử Lý / ⏱️ Gia Hạn (11/2026)** — 3
    tính năng dùng CHUNG cơ chế với Văn Bản Trình (xem mô tả đầy đủ ở mục 4.1
    ngay trên): người duyệt bước hiện tại chuyển tiếp hồ sơ cho nhiều người
    cùng lúc để xin ý kiến (không có quyền duyệt thay); badge/email nhắc quá
    hạn cấu hình RIÊNG cho Hợp Đồng (`contractOverdueDays`/
    `contractOverdueCcEmails`, tách biệt ngưỡng của Văn Bản Trình) ở Cấu Hình
    Email; form tạo hợp đồng có ô TUỲ CHỌN "Ngày Mong Muốn Phê Duyệt" — người
    duyệt bước hiện tại "Gia Hạn" trực tiếp, người được Chuyển Tiếp Xin Ý
    Kiến chỉ "Đề Nghị Gia Hạn" rồi người duyệt xác nhận. Nhắc rõ: Quá Hạn Xử
    Lý **khác** "Cảnh báo hết hạn" ở trên — Quá Hạn Xử Lý đếm ngày chờ DUYỆT
    ở 1 bước (hoặc theo Ngày Mong Muốn Phê Duyệt nếu có đặt), còn Cảnh báo
    hết hạn đếm ngày tới khi hợp đồng ĐÃ duyệt hết HIỆU LỰC — 2 cơ chế độc
    lập.
  - **Loại Thanh Toán** (chọn ngay ở form Phê Duyệt/Quản Lý HĐ, cạnh Đợt Thanh
    Toán): **"Thanh toán 1 lần"** (mặc định) hoặc **"Thanh toán định kỳ"**.
    Khi Tài liệu ký đã duyệt xong, nút **"🧾 Lập Thanh Toán"** mở ra; bấm xong
    sinh ra đề nghị thanh toán **NHÁP** và tự điều hướng sang sub-tab **"🗂️
    Quản Lý Thanh Toán"** (Tổng Hợp > Thanh Toán) — hợp đồng nguồn **VẪN
    "Chưa thanh toán"** ở bước này, **chỉ chuyển "Chờ thanh toán" khi đề nghị
    vừa sinh ra đó được duyệt XONG theo phòng ban** (không còn đổi ngay lúc
    bấm nút như trước — tránh hiển thị "Chờ thanh toán" khi đề nghị còn đang
    NHÁP/chưa ai duyệt gì). Với hợp đồng **"Thanh toán 1 lần"**: sau khi 1 đề
    nghị hoàn tất (PAID), nút "🧾 Lập Thanh Toán" **không** mở lại nữa (khoá
    cứng). Với hợp đồng **"Thanh toán định kỳ"**: sau khi 1 đợt/chu kỳ PAID,
    hệ thống tự trả hợp đồng về "Chưa thanh toán" và nút mở lại ngay để bắt
    đầu chu kỳ mới — nhưng **không** cho mở 2 chu kỳ song song (kiểm tra dựa
    trên việc còn đề nghị thanh toán nào đang mở của đúng hồ sơ nguồn đó,
    không còn dựa vào paymentStatus).
  - **Đổi Hình Thức Thanh Toán sau khi ĐÃ DUYỆT xong** — người tạo hợp đồng
    bấm **"✏️ Đổi Hình Thức Thanh Toán"** (chỉ hiện khi ĐÃ `APPROVED` VÀ hợp
    đồng **chưa từng có đề nghị thanh toán nào**) — chọn lại Loại Thanh Toán +
    khai lại Đợt Thanh Toán, gửi đi **KHÔNG áp dụng ngay**: hiện badge "⏳ Chờ
    duyệt đổi hình thức thanh toán" cho tới khi ĐÚNG nhóm người duyệt "Tài
    liệu ký" của phòng ban đó (Hệ Thống > Quy Trình & Phê Duyệt > "Hợp đồng -
    Quản Lý HĐ") bấm Duyệt/Từ chối. Duyệt xong mới thật sự đổi Loại/Đợt Thanh
    Toán + ghi lại lịch sử ai yêu cầu/ai duyệt/đổi từ gì sang gì; Từ chối thì
    chỉ xoá yêu cầu, giữ nguyên hình thức cũ. **Từ 9/2026**: khi có 1 yêu cầu
    đổi hình thức đang "⏳ Chờ duyệt", nút **"🧾 Lập Thanh Toán"** bị CHẶN
    (409) cho tới khi yêu cầu đó được xử lý xong — trước đây vẫn lập được
    đề nghị thanh toán theo hình thức CŨ trong lúc yêu cầu đổi đang treo,
    có thể tạo đề nghị sai hình thức nếu yêu cầu đổi được duyệt ngay sau đó.
  - **"Bị Từ Chối"/"Cần Bổ Sung" phải nhìn thấy được (10/2026)** — trước đây
    2 trạng thái này gần như biến mất khỏi tầm nhìn (không hiện ở
    Dashboard/Tab Phê Duyệt mặc định, chỉ tra được bằng lọc tay đúng trạng
    thái) — rủi ro thật: người tạo/người duyệt không biết hồ sơ đang bị kẹt.
    Sub-tab "⏳ Phê Duyệt" nay có thêm 2 thẻ Dashboard **"❌ Bị Từ Chối"**/
    **"✏️ Cần Bổ Sung"** (bấm lọc thẳng), bộ lọc "Loại Hợp Đồng" thêm 2 option
    tương ứng. "Cần Bổ Sung" giờ là trạng thái **RIÊNG** (`NEEDS_SUPPLEMENT`,
    tách khỏi "Nháp" cũ) — người tạo sửa lại rồi gửi lại như cũ, không đổi
    thao tác. Mặc định (không bấm lọc gì) Tab Phê Duyệt **vẫn chỉ hiện
    PENDING như trước** — 2 trạng thái mới chỉ lộ diện qua thẻ riêng, không
    làm lệch số đếm hồ sơ hiện có. Hub ✅ Phê Duyệt: nút "Xem" trên thông báo
    hồ sơ bị từ chối nay dẫn đúng vào thẻ "❌ Bị Từ Chối" (trước dẫn
    sai/không lọc gì).
  - **Quản lý tự thấy hồ sơ của nhân viên mình (10/2026)** — ngoài người
    tạo/người duyệt, bất kỳ ai đứng trên người tạo hợp đồng theo **Cơ Cấu Tổ
    Chức** (quản lý trực tiếp, hoặc cấp cao hơn — đệ quy mọi cấp, KHÔNG liên
    quan Phân Quyền) cũng tự xem được hồ sơ, không cần cấp quyền gì thêm —
    cùng cơ chế áp dụng cho **Tài Liệu** (mục 4.1) và **Thanh Toán** ngay
    dưới đây.
- **"🖊️ Nhóm Phê Duyệt Cuối" — Cấp Phê Duyệt Cuối Cùng + Nhóm Phê Duyệt cho 10
  quy trình khác** (10/2026): copy ĐÚNG cơ chế "Cấp Phê Duyệt Cuối Cùng + Nhóm
  Phê Duyệt" của Hợp Đồng/Văn Bản Trình ở trên, nhưng là **tính năng RIÊNG
  BIỆT hoàn toàn** (bảng dữ liệu, màn cấu hình, engine ghép bước — tất cả tách
  biệt) — **LOẠI TRỪ Hợp Đồng và Văn Bản Trình** (2 quy trình đó đã có sẵn cơ
  chế Nhóm Phê Duyệt Trình/HĐ riêng ở trên, không đổi gì) — áp dụng cho **10
  quy trình KHÁC**: 📂 Tài Liệu, 🚗 Đăng Ký Xe, 🛒 Mua Bán VP, 🔧 Sửa Chữa VP,
  🖇️ Văn Phòng Phẩm, 💰 Thanh Toán, 🏷️ Phê Duyệt Giá Bán Lẻ, 🏪 Phê Duyệt Giá
  Bán Buôn, 📦 Vận Hành - Đặt Hàng Tại Siêu Thị, 📦 Vận Hành - Đặt Hàng Tại HO.
  - **Cấu hình** (admin): **Hệ Thống → 🔀 Nghiệp Vụ Nâng Cao → 🖊️ Nhóm Phê
    Duyệt Cuối** (sub-tab thứ 5, cạnh 🖋️ Nhóm Phê Duyệt Trình/HĐ) — chọn 1
    trong 10 quy trình ở dropdown đầu màn, mỗi quy trình có bảng **"Nhóm"**
    (vai trò + thành viên gán sẵn, cờ **"Chỉ 1 người?"**) và bảng **"Cấp Phê
    Duyệt Cuối Cùng"** (mỗi cấp gán "Nhóm Được Chọn"/"Nhóm Bắt Buộc") **HOÀN
    TOÀN riêng cho từng quy trình** — sửa cấu hình của 1 quy trình (VD Tài
    Liệu) không ảnh hưởng 9 quy trình còn lại (VD Đăng Ký Xe), thao tác y hệt
    "🖋️ Nhóm Phê Duyệt Trình/HĐ".
  - **Quy trình nào CHƯA cấu hình đủ cả 2 bảng (Nhóm + Cấp) thì form tạo hồ sơ
    của đúng quy trình đó KHÔNG hiện gì thêm** — an toàn tuyệt đối, giữ nguyên
    hành vi tạo hồ sơ như trước khi có tính năng này cho tới khi admin cấu
    hình đủ.
  - **Ở form tạo hồ sơ** (khi quy trình đã cấu hình đủ): người tạo chọn 1
    **Cấp Phê Duyệt Cuối Cùng**, các Nhóm **Bắt Buộc** của cấp đó tự tick sẵn
    (khoá, không bỏ tick được), tick thêm Nhóm **Được Chọn** nếu cần. Nhóm chỉ
    **đúng 1 người** → tự dùng người đó; nhóm có **nhiều hơn 1 người** (không
    bật "Chỉ 1 người") → hiện thêm hộp chọn bắt buộc **đúng 1 người cụ thể**
    trong nhóm (cùng luật chọn người như Hợp Đồng/Văn Bản Trình ở trên).
  - **Vị trí bước — LUÔN nối SAU CÙNG quy trình phòng ban gốc**: khác Hợp
    Đồng/Văn Bản Trình (đông cứng TOÀN BỘ quy trình ngay lúc tạo), 10 quy trình
    dùng "🖊️ Nhóm Phê Duyệt Cuối" **không snapshot quy trình** — chúng đọc lại
    cấu hình duyệt phòng ban MỚI NHẤT mỗi lần có người bấm Duyệt/Từ chối. Vì
    vậy hệ thống chỉ đông cứng **lựa chọn** (Cấp + người phê duyệt cụ thể của
    từng Nhóm đã chọn) ngay lúc tạo hồ sơ, còn **vị trí bước** thì tính lại
    mỗi lần: nếu sau đó admin sửa quy trình phòng ban gốc (thêm/bớt bước), các
    bước Nhóm Phê Duyệt Cuối tự trượt theo, luôn nối đúng **SAU CÙNG** quy
    trình gốc mới nhất — không kẹt cứng ở 1 vị trí cố định, không đè lên bước
    phòng ban mới.
  - **Riêng 💰 Thanh Toán — áp dụng cho CẢ 3 lối tạo đề nghị (9/2026)**: đề
    nghị thanh toán không chỉ tạo thủ công ("➕ Tạo Mới") mà còn tự sinh khi
    bấm "🧾 Lập Thanh Toán"/"Chuyển Sang Thanh Toán" từ Hợp Đồng/Mua Sắm/Sửa
    Chữa (xem "🗂️ Quản Lý Thanh Toán" ngay dưới) — cả 3 lối đều PHẢI đi qua
    bước chọn Cấp/Nhóm Phê Duyệt Cuối khi tính năng đang bật cho PAYMENT.
    Vì 2 nút "🧾 Lập Thanh Toán" (từ Hợp Đồng)/"Chuyển Sang Thanh Toán" (từ
    Mua Sắm/Sửa Chữa) là thao tác 1-click, không có form để chọn — khi tính
    năng ĐANG bật, bấm 2 nút này sẽ bị chặn kèm thông báo điều hướng sang
    "➕ Tạo Mới" (module Thanh Toán, chọn đúng Loại Đề Nghị tương ứng) để
    chọn Cấp/Nhóm trước khi tạo đề nghị; nếu tính năng ĐANG TẮT cho PAYMENT
    thì 2 nút này hoạt động y hệt như trước (không đổi gì).
- **Tổng Hợp** — module cha gồm 2 luồng Mua Sắm/Sửa Chữa văn phòng (mẫu
  BM-TS01) qua quy trình duyệt theo phòng ban, cộng 2 module con:
  **"🚫 Hủy Đề Xuất" khi chưa ai duyệt (từ 9/2026)** — cùng cơ chế đã có ở
  Đăng Ký Xe/Văn Phòng Phẩm: đề xuất Mua Sắm/Sửa Chữa/Đầu Tư đang Chờ Duyệt
  mà CHƯA ai xử lý gì (còn đúng bước duyệt đầu tiên) thì người tạo (hoặc
  admin) tự hủy được ngay ở danh sách; đã qua ít nhất 1 bước duyệt/đã Phê
  Duyệt xong thì không dùng nút này được nữa.
  - **🔧 Kỹ Thuật Xác Nhận (11/2026, CHỈ áp dụng Sửa Chữa VP, không áp dụng
    Mua Sắm)** — bước duyệt mới tự chèn CỐ ĐỊNH ngay SAU bước 1 (Trưởng
    Phòng duyệt) của quy trình phòng ban hiện có: [Trưởng Phòng duyệt] →
    [**Kỹ Thuật Xác Nhận**] → [...các bước duyệt chi phí còn lại]. Lúc tạo
    đề xuất Sửa Chữa, người đề xuất BẮT BUỘC chọn **Loại Kỹ Thuật Xác Nhận**
    (💻 IT hoặc 🔧 Máy Móc/Thiết Bị) và **Người Xác Nhận Kỹ Thuật** — danh
    sách chọn CHỈ hiện người đã được admin cấp đúng quyền tương ứng (xem
    mục cấp quyền bên dưới); không thể tự chọn chính mình. Hồ sơ Sửa Chữa
    CŨ (tạo trước khi có tính năng này, không có người xác nhận kỹ thuật)
    KHÔNG bị ảnh hưởng — vẫn giữ nguyên quy trình cũ, không cần làm gì
    thêm.
    - **Bước xử lý**: đến đúng lượt, CHỈ người được chọn thấy nút xử lý
      (người khác, kể cả Trưởng Phòng, không thấy) — phải điền đủ **Hiện
      Trạng/Kết Quả Kiểm Tra**, **Mức Độ Hư Hỏng** (🟢 Nhẹ/🟠 Trung bình/
      🔴 Nặng), **Phương Án Đề Xuất**, **Chi Phí Dự Kiến Sau Khảo Sát**
      (có thể đính kèm tối đa vài ảnh/tài liệu hiện trường) rồi mới bấm
      "✅ Xác Nhận" để chuyển tiếp — thiếu field nào bị chặn ngay cả ở giao
      diện lẫn server. Từ chối ở bước này hoạt động y hệt mọi bước khác
      (chỉ cần lý do, không cần form đánh giá).
    - **Cấp quyền**: Hệ Thống → Phân Quyền → Sửa Người Dùng → Cây Phân
      Quyền → mục 7 "🏢 Văn Phòng (Mua/Sửa)" → 2 checkbox mới "💻 Kỹ Thuật
      Xác Nhận — IT" / "🔧 Kỹ Thuật Xác Nhận — Máy Móc/Thiết Bị" (ngay cạnh
      "🛒 Mua Bán"/"🔧 Sửa Chữa" sẵn có) — 2 quyền phẳng độc lập, 1 người có
      thể được tick cả 2 nếu kiêm nhiệm cả IT lẫn kỹ thuật máy móc.
    - **Xem/tải ảnh hiện trường**: người xác nhận kỹ thuật tự xem/tải được
      ảnh mình vừa tải lên qua "📂 Quản Lý Tệp File" (mục "🔧 Kỹ Thuật Xác
      Nhận"); kết quả đánh giá (Hiện Trạng/Mức Độ/Phương Án/Chi Phí) hiển
      thị READ-ONLY cho MỌI người xem được hồ sơ ngay trong màn xử lý, sau
      khi đã xác nhận xong.
  - **📎 Tệp Đính Kèm Đề Xuất (11/2026, tuỳ chọn, cả Mua Sắm lẫn Sửa Chữa)**
    — ở form tạo Phiếu Đề Xuất có thêm ô "Tệp Đính Kèm Đề Xuất", cho chọn
    NHIỀU tệp cùng lúc (ảnh/PDF/Word/Excel) ngay lúc tạo — KHÔNG bắt buộc,
    bỏ trống vẫn gửi phê duyệt bình thường như trước. Ở màn xử lý/xem chi
    tiết hồ sơ, mọi tệp đã đính kèm hiện trong khối "📎 Tệp Đính Kèm Đề
    Xuất" với nút Xem/Tải cho từng tệp. Tính năng này chỉ áp dụng lúc TẠO
    MỚI — luồng "Bổ Sung"/Sửa-và-Gửi-Lại hồ sơ nháp không thêm/sửa được
    tệp đính kèm đề xuất.
  - **Thanh Toán** — tổng hợp đề nghị thanh toán tự sinh từ Hợp Đồng/Mua
    Bán/Sửa Chữa (nút "🧾 Lập Thanh Toán"/"Chuyển Sang Thanh Toán") hoặc tạo
    thủ công. **3 sub-tab**:
    - **"➕ Tạo Mới"** — tạo thủ công/có nguồn.
    - **"🗂️ Quản Lý Thanh Toán"** — nơi lập/sửa các **đợt thanh toán** của đề
      nghị đang **NHÁP** (`DRAFT`) — CẢ 3 đường tạo đề nghị (tạo thủ công,
      tự sinh có nguồn từ Hợp Đồng/Mua Bán/Sửa Chữa, HOẶC kế toán tự khởi
      tạo có nguồn ngay tại tab "➕ Tạo Mới") đều LUÔN tạo NHÁP giống nhau,
      KHÔNG có đường nào đi thẳng "Chờ duyệt" nữa — tự bấm "📨 Chuyển Xác
      Nhận Thanh Toán" ở đây mới chuyển sang Chờ duyệt ("Hồ Sơ Đề Nghị Thanh
      Toán" đính kèm ở bước này CHỈ TUỲ CHỌN, xem lại 10/2026 bên dưới). Khi còn NHÁP, **số tiền từng đợt KHÔNG bắt buộc** — có thể bấm
      **"💾 Lưu"** để giữ nguyên NHÁP, chỉnh sửa dần. Chỉ khi bấm **"📨 Chuyển
      Xác Nhận Thanh Toán"** (NHÁP → Chờ duyệt) thì **MỌI đợt mới bắt buộc
      phải có số tiền > 0** — thiếu đợt nào bị chặn ngay, cả ở giao diện lẫn
      server.
      **v20.7+**: ngoài "Hồ Sơ Đề Nghị Thanh Toán" dùng CHUNG cho cả đề nghị
      (10/2026: CHỈ TUỲ CHỌN lúc gửi duyệt, xem bên dưới), **mỗi đợt thanh
      toán còn có thể đính kèm thêm tệp RIÊNG của đợt đó** (cũng nhiều tệp/
      lần) — hoàn toàn TUỲ CHỌN, không thay thế tệp chung, chỉ để lưu chứng
      từ/căn cứ riêng cho từng đợt khi cần (VD hoá đơn từng lần thanh toán
      khác nhau).
      Sub-tab này cũng là nơi **duyệt theo bước/phòng ban** cho đề nghị đang
      "Chờ duyệt"/"Cần bổ sung" (admin cấu hình người duyệt ở "⚙️ Quản Trị" >
      "Quy Trình & Phê Duyệt" > "💰 QT Thanh Toán") — mỗi đề nghị hiện nút
      **"✅ Xác Nhận Duyệt"**/**"📝 Yêu Cầu Bổ Sung"** (không có nút Từ Chối ở
      bước này, chỉ đưa về "Cần bổ sung" để sửa lại) cộng "✏️ Sửa"/"🗑️ Xoá" —
      **KHÔNG còn ở sub-tab "✅ Xác Nhận" như trước** (đổi chỗ để tách bạch:
      "🗂️ Quản Lý Thanh Toán" phụ trách toàn bộ vòng lập + duyệt nội bộ, "✅
      Xác Nhận" chỉ còn dành riêng cho bước xác nhận ĐÃ CHI TIỀN THẬT bên
      dưới, để có thể phân quyền tab đó CHỈ cho kế toán). Danh sách sắp **đề
      nghị mới tạo lên đầu**. **v20.8+**: mỗi ĐỢT thanh toán luôn hiện đúng 1
      trong 5 badge trạng thái (không còn để trống như trước): **🕐 Đang chờ
      phê duyệt** (đề nghị còn "Chờ duyệt"/"Cần bổ sung"), **⏳ Đang chờ thanh
      toán** (đã duyệt xong, chờ kế toán xác nhận chi), **✅ Đã thanh toán**
      (đã xác nhận chi, đúng/trước hạn), **🔴 Quá hạn — Chưa thanh toán** (quá
      hạn mà chưa xác nhận chi), **⚠️ Đã thanh toán (trễ hạn)** (đã xác nhận
      chi nhưng NGÀY xác nhận trễ hơn hạn đã khai — so `confirmedAt` với
      `dueDate`) — cộng badge **🟡 Sắp đến hạn** (≤ 3 ngày, chưa xác nhận) và
      **📝 Nháp** (đề nghị còn NHÁP). Cảnh báo tổng hợp cũng đếm thêm "N đợt đã
      thanh toán trễ hạn" cạnh "N đợt quá hạn"/"N đợt sắp đến hạn" đã có, VÀ
      badge trạng thái tổng hợp "tổng đợt" (🔴 Quá hạn / 🟡 Đang thanh toán /
      ✅ Đã thanh toán) theo dõi các đề nghị **cho tới khi HOÀN TẤT** (đề nghị
      `PAID` không biến mất khỏi sub-tab này, vẫn hiện đầy đủ kèm link "📎 Xem
      tệp") — đọc CHUNG 1 danh sách với sub-tab "Xác Nhận" bên dưới nên mọi
      thay đổi trạng thái tự hiện ngay ở đây.
      **Tự động nhắc hạn qua email (từ 9/2026)** — job định kỳ (mỗi 24h,
      `jobs/paymentDeadlineReminder.js`) quét mọi đề nghị Đã duyệt ("⏳ Đang
      chờ thanh toán") có đợt còn khoảng 3/1/0 ngày là tới hạn (hoặc đã quá
      hạn), gửi email tới người tạo đề nghị VÀ mọi người đang giữ quyền quản
      lý Thanh Toán (`paymentManage`) — trước đây chỉ có badge cảnh báo trên
      giao diện, không ai chủ động được nhắc. Mỗi đợt chỉ nhắc 1 lần cho mỗi
      ngưỡng đã vượt qua; đợt đã xác nhận thanh toán thì không còn bị nhắc.
      **Quyền "Xác nhận thanh toán" riêng (10/2026)**: cây phân quyền thêm
      checkbox `paymentConfirm` ("✅ Xác nhận thanh toán"), gác RIÊNG đúng 2
      nút xác nhận (từng đợt/toàn bộ 1 lần) ở sub-tab "Xác Nhận" — người
      KHÔNG có `paymentManage` lẫn `paymentConfirm` thì không còn thấy
      nút/khối này nữa. Người giữ `paymentManage` vẫn TỰ ĐỘNG xác nhận được
      như cũ (không cần tick thêm) — chỉ cần tick riêng `paymentConfirm` khi
      muốn cấp quyền CHỈ xác nhận cho ai đó (VD kế toán viên không được sửa/
      duyệt/xoá đề nghị).
      **Chặn gửi vào ngõ cụt (9/2026)**: "💰 QT Thanh Toán" mặc định RỖNG (chưa
      cấu hình phòng ban nào) — trước đây vẫn bấm "📨 Chuyển Xác Nhận Thanh
      Toán" được và đề nghị kẹt "Chờ duyệt" vĩnh viễn (module này không có nút
      Từ Chối, xoá thì chỉ Quản Trị Viên). Nay nếu bước 1 của phòng ban đó
      **không resolve ra người duyệt nào**, hệ thống chặn ngay lúc gửi kèm
      thông điệp chỉ rõ phải nhờ Quản Trị Viên cấu hình quy trình trước.
      **Sửa "Phòng ban" giữa chừng quy trình duyệt (9/2026)**: phòng ban quyết
      định TOÀN BỘ danh sách người duyệt, nên đổi phòng ban của 1 đề nghị đang
      duyệt dở nay **vô hiệu hoá mọi lượt duyệt cũ và đưa hồ sơ về bước 1** (y
      hệt khi sửa lại các đợt thanh toán) — trước đây giữ nguyên bước đang dở,
      tức là hoàn tất chuỗi duyệt của phòng ban MỚI mà người duyệt bước đầu của
      phòng ban đó chưa từng thấy hồ sơ. Phòng ban mới cũng phải khớp danh mục
      phòng ban/siêu thị thật (cả lúc tạo lẫn lúc sửa).
    - **"✅ Xác Nhận Đề Nghị Thanh Toán"** — chỉ còn hiện đề nghị đã duyệt
      XONG bước/phòng ban ở trên (hiển thị **"⏳ Đang chờ thanh toán"** thay vì
      nhãn "APPROVED" cũ), dùng để **phân quyền riêng cho kế toán**: người
      được gán quyền ở tab này CHỈ bấm xác nhận đã chi tiền thật, không đụng
      tới bước duyệt nội bộ (đã chuyển hẳn sang "🗂️ Quản Lý Thanh Toán" ở
      trên). **Tệp chứng từ bắt buộc NGAY TẠI bước Xác Nhận này (10/2026,
      phục hồi thiết kế gốc)**: khoảng v17.6→10/2026 hệ thống từng chuyển
      yêu cầu đính kèm "Hồ Sơ Đề Nghị Thanh Toán" lên bước GỬI ĐỀ NGHỊ và bỏ
      yêu cầu tệp ở bước Xác Nhận — đợt 10/2026 đã **đảo ngược lại đúng thiết
      kế gốc** theo yêu cầu người dùng: "Hồ Sơ Đề Nghị Thanh Toán" lúc gửi
      duyệt (sub-tab "🗂️ Quản Lý Thanh Toán") giờ CHỈ TUỲ CHỌN, còn bước Xác
      Nhận dưới đây **bắt buộc đính kèm 1 tệp chứng từ đã chi** (VD uỷ nhiệm
      chi, phiếu chi) ngay trong modal xác nhận — chỉ còn 2 CHẾ ĐỘ xác nhận
      tuỳ loại hợp đồng nguồn, chốt CỐ ĐỊNH ngay lúc tạo đề nghị:
      - Hợp đồng **"Thanh toán 1 lần"** (và MỌI đề nghị nguồn Hợp đồng loại
        này): nút **"💰 Xác Nhận Toàn Bộ"** — chọn 1 tệp chứng từ DUY NHẤT rồi
        bấm Xác Nhận, chuyển thẳng "Đã thanh toán" cho TẤT CẢ các đợt cùng lúc.
      - Hợp đồng **"Thanh toán định kỳ"**, đề nghị tạo THỦ CÔNG, và đề nghị
        nguồn Mua Bán/Sửa Chữa/Đầu Tư: nút **"Xác nhận"** riêng cho TỪNG ĐỢT
        (mỗi đợt chọn 1 tệp chứng từ riêng), lặp lại cho tới khi xác nhận HẾT
        mọi đợt thì đề nghị **tự động** chuyển "Đã thanh toán".
      - **"📝 Yêu Cầu Bổ Sung" ngay tại tab này** — kế toán (quyền quản lý
        thanh toán) vẫn có thể trả đề nghị đang "APPROVED" (⏳ Đang chờ thanh
        toán) về **"Cần bổ sung"** (`NEED_INFO`, quay lại sửa được ở "➕ Tạo
        Mới"/"🗂️ Quản Lý Thanh Toán") **NẾU CHƯA xác nhận bất kỳ đợt nào**
        (`installments` chưa đợt nào `confirmed:true`, và với Hợp đồng "Thanh
        toán 1 lần" — chưa bấm "💰 Xác Nhận Toàn Bộ") — mục đích: kế toán phát
        hiện thiếu/sai thông tin ngay khi chuẩn bị chi tiền (dù đã qua đủ bước
        duyệt nội bộ) vẫn trả lại được mà không cần nhờ người duyệt phòng ban
        thao tác hộ. Đã xác nhận dù chỉ 1 đợt thì nút này biến mất — không thể
        "rút lại" khoản đã chi.
    Vòng đời đầy đủ: **[NHÁP `DRAFT`]** → Chờ duyệt (sửa được, qua duyệt theo
    bước/phòng ban) → [Cần bổ sung thông tin (sửa được)] → Đã duyệt (xác nhận
    — toàn bộ 1 lần hoặc từng đợt, tuỳ loại ở trên) → Đã thanh toán (khoá
    cứng). officeReqs (Mua Bán/Sửa Chữa) không có khái niệm định kỳ, luôn
    khoá cứng "Đã thanh toán".
  - **Ngân Sách (v23.0 — "Ngân Sách 2.0", thiết kế lại HOÀN TOÀN)** — KHÔNG
    còn khái niệm "Kỳ ngân sách"/"Mẫu ngân sách" như trước: mỗi dòng ngân
    sách **độc lập**, tự mang sẵn Năm/Tháng ngân sách riêng, quản lý theo 1
    collection duy nhất `budgetLines` với **3 giai đoạn (Stage) tách biệt**,
    4 tab:
    - **📝 Đề Xuất** (`PROPOSED`) — người có quyền **"Tạo/Quản Lý Ngân Sách"**
      (`budgetCreate`) tạo/sửa/xoá đề xuất của mình (trạng thái Chờ duyệt).
      **Ai được Duyệt/Từ chối (đổi từ 9/2026, rà soát chuyên sâu "tạo≠duyệt"
      phát hiện #5)**: người có **"Quản Lý Ngân Sách Toàn Quyền"**
      (`budgetManage`, hoặc admin) LUÔN duyệt/từ chối được mọi dòng bất kể
      phòng ban; người CHỈ có `budgetCreate` (không `budgetManage`) giờ PHẢI
      là **approver bước 1** đã được admin cấu hình cho ĐÚNG Khối Phòng Ban
      của dòng đó (Hệ Thống → Quy Trình & Phê Duyệt → "📊 QT Ngân Sách - Đề
      Xuất") — không còn "duyệt chéo" tự do như trước. **Phòng ban CHƯA được
      cấu hình = chỉ `budgetManage`/admin xử lý được Đề Xuất của phòng ban
      đó**, người chỉ có `budgetCreate` phải chờ admin cấu hình trước. Không
      ai tự duyệt/tự từ chối được đề xuất do chính mình tạo, kể cả khi được
      cấu hình làm approver của chính phòng ban mình. Duyệt xong **tự sinh 1
      dòng ✅ Phê Duyệt** tương ứng. Dòng bị **Từ chối** (từ 9/2026) sửa được
      và tự chuyển lại về Chờ duyệt ngay khi lưu (nút "Sửa & gửi lại", xoá lý
      do từ chối cũ) — không còn kẹt vĩnh viễn phải tạo dòng mới.
      **➡️ Chuyển sang Phê Duyệt (11/2026, MỚI)** — người dùng phát hiện
      thiếu liên kết giữa Đề Xuất đã duyệt và Phê Duyệt: trước đây phải gõ
      tay lại TOÀN BỘ field vào "+ Thêm Phê Duyệt". Nay với dòng Đề Xuất
      **ĐÃ DUYỆT** (status Chờ duyệt/Từ chối thì KHÔNG hiện nút này), CHỈ
      người có `budgetManage`/admin thấy nút **"➡️ Chuyển"** (chọn 1 dòng)
      hoặc tick nhiều dòng rồi bấm **"➡️ Chuyển Hàng Loạt"** — tạo ngay 1
      dòng Phê Duyệt MỚI sao chép nguyên vẹn Nội dung/Thành tiền/Năm-Tháng
      NS/Vị Trí/Khối Phòng Ban từ Đề Xuất gốc, chỉ bỏ công đoạn gõ tay —
      **KHÔNG bỏ qua bước duyệt cuối** (dòng mới vẫn ở trạng thái Chờ duyệt
      ở tab Phê Duyệt, vẫn phải qua đúng người có quyền duyệt cuối xác nhận
      mới tự sinh dòng Sử Dụng, y hệt mọi dòng Phê Duyệt khác). Dòng Đề Xuất
      gốc sau khi chuyển hiện **"✅ Đã chuyển sang Phê Duyệt"** để không
      chuyển trùng 2 lần.
    - **✅ Phê Duyệt** (`APPROVED`) — người có `budgetManage` nhập trực tiếp
      (không cần qua Đề Xuất trước) hoặc duyệt/từ chối dòng chuyển từ Đề
      Xuất lên. Khi 1 dòng Phê Duyệt được duyệt, hệ thống **tự sinh 1 dòng
      💳 Sử Dụng "cha"** mang đúng nội dung/số tiền đã duyệt (không ai nhập
      tay dòng cha này).
    - **💳 Sử Dụng** (`USED`) — mỗi dòng cha (tự sinh) có thể có nhiều **dòng
      con ghi nhận từng lần dùng thực tế** (người có `budgetCreate` ghi nhận
      cho dòng thuộc phòng/vị trí mình, `budgetManage` ghi nhận cho mọi
      dòng) — mỗi lần ghi nhận tự cộng dồn vào dòng cha, tự tính lại trạng
      thái "còn dư / đã dùng hết / vượt ngân sách". Sửa/xoá dòng cha (chỉ
      `budgetManage`) khi xoá sẽ **mở lại** dòng Phê Duyệt nguồn tương ứng.
      **Vượt ngân sách (từ 9/2026)**: ghi nhận Sử Dụng KHÔNG bị chặn dù tổng
      đã vượt số tiền dòng cha được duyệt (tiền thực chi không thể "huỷ") —
      badge dòng cha tự đổi thành **"⚠️ Vượt ngân sách"** (đỏ) thay vì
      "✅ Đã dùng hết" (xanh) để không còn bị âm thầm bỏ sót, không cần vào
      tận tab Báo Cáo mới thấy.
      **Khoá Vị Trí/Khối Phòng Ban khi đã có mục con (từ 9/2026)**: dòng cha
      CHỈ sửa được Vị Trí/Khối Phòng Ban khi CHƯA có mục con nào ghi nhận —
      đã có mục con thì chỉ còn sửa được Ghi chú (đổi Vị Trí/Khối Phòng Ban
      lúc này sẽ làm lệch quyền xem/sửa của các mục con đã ghi nhận theo
      phòng ban cũ); cần chuyển hẳn sang phòng ban khác thì tạo 1 dòng Sử
      Dụng mới.
    - **📊 Báo Cáo** — chỉ hiện với quyền **"Xem Báo Cáo Ngân Sách Toàn Công
      Ty"** (`budgetAggregate`, hoặc `budgetManage`/admin) — tổng hợp
      Đề Xuất/Phê Duyệt/Sử Dụng theo Vị Trí/Khối Phòng Ban/Năm-Tháng, tính
      hoàn toàn ở client từ dữ liệu đã tải, không có bước duyệt.

    **"Vị Trí" thay "Công Ty"** (từ v23.3, đổi thành 2 bước — mirror ĐÚNG cơ
    chế `uPosType`/`uDept`/`uStore` đã dùng ở màn "Quản Trị → Người Dùng"):
    chọn **🏢 HO** (Trụ sở chính) → hiện ô **Khối Phòng Ban** (Danh Mục Phòng)
    để chọn; chọn **🏬 Siêu Thị** → ẨN Khối Phòng Ban, hiện ô **Siêu Thị**
    (Danh Mục Siêu Thị) để chọn — server tự gán `dept` = đúng tên Siêu Thị đó
    khi Vị Trí khác HO (không nhập tay/không tin giá trị client gửi). Không
    tạo danh mục "Vị Trí" riêng — dùng lại đúng Danh Mục Phòng/Danh Mục Siêu
    Thị đã có CRUD sẵn, tránh 2 nơi phải đồng bộ. Cả 2 field **không dùng để
    chặn quyền xem/sửa theo phòng** (là dữ liệu nghiệp vụ tự do) — quyền truy
    cập hoàn toàn theo 3 quyền `budgetCreate`/`budgetManage`/`budgetAggregate`
    ở trên (phải bật ÍT NHẤT 1 trong 3 quyền mới thấy module).

    **Tải File Excel Mẫu / Nhập Excel / Xuất Excel** (từ v23.3) — tab Đề
    Xuất/Phê Duyệt có đủ 3 nút: tải mẫu → điền → nhập lại, server đọc/xem
    trước (dòng hợp lệ/lỗi rõ ràng), người dùng xác nhận mới thật sự tạo
    (mỗi dòng vẫn đi qua đúng luật tạo hồ sơ thật, không có đường tắt). Tab
    Sử Dụng/Báo Cáo chỉ có Xuất Excel (không có Tải Mẫu/Nhập — dòng Sử Dụng
    luôn phải gắn với đúng 1 dòng Phê Duyệt cụ thể, không có khuôn "nhập hàng
    loạt không rõ dòng cha" hợp lý).

    **Không ai tự duyệt hồ sơ mình tạo** (kể cả tài khoản admin) — người có
    `budgetManage` chỉ duyệt được hồ sơ do NGƯỜI KHÁC tạo, không có ngoại lệ.

    **Zero-Trust field locking**: nội dung/mô tả/loại hạng mục của dòng Sử
    Dụng (cả dòng cha tự sinh lẫn dòng con ghi nhận) luôn do SERVER tự ghi
    đè từ đúng dòng Phê Duyệt/Sử Dụng-cha nguồn — không bao giờ tin giá trị
    client gửi lên cho các trường này, chặn sửa sai lệch nội dung đã duyệt.

    Dữ liệu Ngân Sách kiểu cũ (Kỳ/Mẫu/`budgetEntries`) vẫn còn nguyên trên
    server (không xoá) nhưng không còn màn hình nào đọc/ghi vào — chỉ mang
    tính lịch sử, tham khảo qua truy vấn SQL trực tiếp nếu cần.

### 4.4. Vận Hành (Siêu Thị)

Module top-level riêng, **3 luồng độc lập hoàn toàn** về dữ liệu (không chung
gì với "Tổng Hợp" ở mục 4.3), phục vụ đội Vận Hành quản lý mạng lưới siêu thị —
đây là module lớn/phức tạp nhất hệ thống nên trình bày riêng thay vì gộp
chung nhóm khác.

**Đặt tên trên sidebar (từ 10/2026)**: dropdown module lớn ở sidebar hiện
**"⚙️ Vận Hành"** (bọc cả 3 luồng: Đơn Hàng, Mở Mới/Sửa Chữa Siêu Thị, Checklist
Đánh Giá — luồng cuối chỉ gộp chung vị trí điều hướng, dữ liệu/quyền hoàn toàn
tách biệt, xem mục 4.7); tab con bên trong (Mở Mới/Sửa Chữa Siêu Thị + vòng
đời "dự án nhỏ" của nó) hiện **"🏬 QLDA"**. Nhãn "QLDA - ..." ở các màn khác
(cấu hình quy trình, Approval Hub, Biểu Mẫu...) CHỈ dùng cho phần Mở Mới/Sửa
Chữa Siêu Thị; phần Đơn Hàng dùng nhãn "Vận Hành - ...".

**"✏️ Sửa Đề Xuất"/"🚫 Hủy Đề Xuất" cho cả Mở Mới LẪN Sửa Chữa (MỞ RỘNG
11/2026)**: mở modal chi tiết 1 đề xuất "Mở Mới" hoặc "Sửa Chữa" (chưa Hủy),
người tạo/người có toàn quyền quản lý hồ sơ Vận Hành thấy thêm 2 nút này ở
cuối khối thao tác (trước đây "Mở Mới" chỉ xem được, không sửa/hủy được gì —
chỉ "Sửa Chữa" có sẵn). **"🚫 Hủy Đề Xuất"**: chuyển hồ sơ sang "Đã hủy",
KHÔNG xoá dữ liệu, vẫn tra cứu lại được (có hộp thoại xác nhận Đồng Ý/Hủy
trước khi hủy thật). **"✏️ Sửa Đề Xuất"**: "Mở Mới" sửa được Tên Siêu Thị Dự
Kiến/Địa Điểm/Diện Tích/Ngân Sách Phê Duyệt/Ngày Dự Kiến Khai Trương/Người
Phụ Trách/Ghi Chú; "Sửa Chữa" sửa được Nội Dung Sửa Chữa/Ngân Sách Phê
Duyệt/Mô Tả/tệp đính kèm — **nếu hồ sơ đã có ít nhất 1 công việc triển khai
("Kỳ Thực Hiện")**, các field "định danh/ngân sách gốc" (Tên Siêu Thị/Địa
Điểm/Diện Tích/Ngân Sách/Ngày Dự Kiến Khai Trương ở Mở Mới; Nội Dung/Ngân
Sách ở Sửa Chữa) tự khoá lại không sửa được nữa (tránh đổi số liệu gốc sau
khi công việc/chi phí đã bắt đầu triển khai thật) — riêng Người Phụ Trách/
Ghi Chú luôn sửa được ở mọi giai đoạn.

- **Đơn Hàng** (Đặt Hàng Tại Siêu Thị / Đặt Hàng Tại HO) — duyệt theo **mức
  giá trị đơn hàng** (tier cố định), không theo phòng ban, 2 quy trình tách
  riêng hoàn toàn: **Đặt Hàng Tại Siêu Thị** 3 mức **≤ 10 triệu / > 10 triệu
  và ≤ 100 triệu / > 100 triệu** (mốc đúng bằng rơi vào mức THẤP hơn, VD đúng
  10.000.000đ tính là "≤ 10 triệu"); **Đặt Hàng Tại HO** 2 mức **≤ 100 triệu /
  > 100 triệu** (cùng quy ước mốc đúng bằng thuộc mức thấp hơn). Mức tính từ
  `MAX(amount, "Tổng Giá Trị Thanh Toán (VNĐ)")` — số lớn hơn giữa tổng hạng
  mục hệ thống tự tính và số người dùng tự gõ/đọc từ PDF phiếu đặt hàng NCC,
  để field tự gõ không thể khai thấp hơn nhằm né bớt lớp duyệt.
  - **"🏬 Quy Trình Đặt Hàng Siêu Thị" — người duyệt Đặt Hàng Tại Siêu Thị
    (10/2026, thay hẳn cơ chế "tự khớp đúng siêu thị" trước đó; đổi tên từ
    "⚙️ Quy Trình Hỗn Hợp" ở v23.66 cho đúng phạm vi thật — id/key nội bộ vẫn
    "mixed"/"MIXED", KHÔNG đổi hành vi/dữ liệu)**: màn "🔄 Quy Trình & Phê
    Duyệt" (mục "📦 QT Vận Hành - Đặt Hàng Tại Siêu Thị") giờ **CHỈ còn quyết
    định SỐ BƯỚC** (theo mức giá trị 3 tier ở trên) — **NGƯỜI DUYỆT từng bước
    chuyển hẳn sang cấu hình ở sub-tab riêng "🏬 Quy Trình Đặt Hàng Siêu Thị"**
    (Hệ Thống → 🔀 Nghiệp Vụ Nâng Cao — từ v23.65 gộp chung với "⚡ Áp Dụng
    Nhanh"/"🖋️ Nhóm Phê Duyệt Trình/HĐ"/"🧩 Nhóm Quyền Đặc Biệt" thành 4
    sub-tab của 1 tab lớn (10/2026 thêm sub-tab thứ 5 "🖊️ Nhóm Phê Duyệt Cuối",
    xem mục 4.2); trước đó "⚙️ Quy Trình Hỗn Hợp" (tên cũ) là tab
    ngang hàng cạnh "🔄 Quy Trình & Phê Duyệt"). Màn này là **1 bảng duy
    nhất**, mỗi dòng gồm:
    - **Bước**: 1/2/3... (khớp đúng số bước của tier đơn hàng rơi vào — 1 bước
      cho ≤ 10 triệu, 2 bước cho mức giữa, 3 bước cho > 100 triệu). Có thể
      thêm nhiều dòng cho CÙNG 1 bước.
    - **Kiểu**: **"Chức danh"** (áp dụng cho TẤT CẢ người đang giữ đúng chức
      danh đó — **gõ tìm HỖN HỢP cả 2 danh mục "Chức Danh" (HO) lẫn "Chức
      Danh Siêu Thị"**, mỗi gợi ý gắn nhãn nguồn để phân biệt khi 2 danh mục
      trùng tên; VD gán "Phó Tổng Giám Đốc" — chức danh HO — làm người duyệt
      Bước 3 cho đơn Siêu Thị > 100 triệu, đúng kịch bản "NV siêu thị → Quản
      lý ST → Quản lý vùng → Phó TGĐ ở HO duyệt") hoặc **"Người cụ thể"**
      (đúng 1 người, gõ tìm theo tên/username).
    - **Siêu Thị Phụ Trách**: để TRỐNG = **Mặc định** (áp dụng MỌI siêu thị);
      chọn 1 hoặc nhiều siêu thị (gõ tìm, chọn nhiều) = **Ngoại lệ** (chỉ áp
      dụng đúng các siêu thị đã chọn).
    Ý nghĩa khớp: 1 dòng "Chức danh" + **Mặc định** (không chọn siêu thị) thì
    **tự khớp theo Phòng Ban/Vị Trí Kiêm Nhiệm** của TỪNG người giữ đúng chức
    danh với ĐÚNG siêu thị của đơn (VD "Giám Đốc siêu thị" mặc định → nhân
    viên Siêu Thị A tạo đơn thì chỉ Giám Đốc **đang thuộc Siêu Thị A** thấy/
    duyệt được, Giám Đốc Siêu Thị B/C dù cùng chức danh vẫn KHÔNG thấy) —
    người có "Vị Trí Kiêm Nhiệm" thêm siêu thị khác (VD quản lý vùng) duyệt
    được TẤT CẢ siêu thị mình phụ trách. 1 dòng có khai **Siêu Thị Phụ Trách**
    (ngoại lệ) thì áp dụng cho MỌI người giữ đúng chức danh/đúng người đó, **
    KHÔNG so Phòng Ban** — dùng để gán 1 "Quản Lý Vùng"/1 người cụ thể phụ
    trách nhiều siêu thị không thuộc đúng 1 phòng ban cố định nào. Nhiều dòng
    cùng khớp 1 (Bước, Siêu Thị) thì **HỢP LẠI** (union) danh sách người duyệt,
    KHÔNG loại trừ nhau (VD 1 dòng Mặc định "Giám Đốc siêu thị" + 1 dòng Ngoại
    lệ "Phó Giám Đốc siêu thị" cho riêng vài siêu thị → những siêu thị đó có
    CẢ 2 chức danh cùng duyệt được Bước 1). Được liệt kê ở màn này (theo tên
    NGƯỜI hoặc CHỨC DANH) là **ĐỦ điều kiện duyệt ngay** — nhưng **tài khoản
    phải còn tồn tại và còn hoạt động**: từ đợt rà soát cụm Hệ Thống/Admin/Cấu
    Hình, 1 dòng "Người cụ thể" trỏ tới tài khoản đã bị khoá (nghỉ việc) hoặc
    đã xoá KHÔNG còn được tính là người duyệt (trước đây vẫn tính, khiến đơn
    kẹt vĩnh viễn ở bước đó) và hiện cảnh báo đỏ ngay trên bảng cấu hình
    ("⛔ Tài khoản đã bị khoá/không còn tồn tại — dòng này KHÔNG có tác dụng")
    để admin gán lại người khác. KHÔNG cần bật thêm
    quyền "Người duyệt" (`canBeApprover`, "🧩 Nhóm Quyền Đặc Biệt" — Hệ Thống
    → 🔀 Quy Trình Nâng Cao) như cơ chế
    "Theo vị trí" của các quy trình theo phòng ban khác (Văn Phòng Phẩm/Thanh
    Toán/Xe/Giá IT/Hợp Đồng...). Quy tắc này CHỈ áp dụng cho **Đặt Hàng Tại
    Siêu Thị** — **Đặt Hàng Tại HO** không có khái niệm "siêu thị" nên giữ
    nguyên cơ chế cũ (cấu hình người duyệt thẳng theo mức giá trị ở màn "🔄
    Quy Trình & Phê Duyệt", không qua Quy Trình Đặt Hàng Siêu Thị). Thiết kế phần lõi
    (server) mang tính tổng quát để về sau có thể mở rộng dùng chung cho Hợp
    Đồng/Văn Bản Trình, nhưng ở màn admin hiện tại ô "Áp dụng cho" CHỈ hiện
    đúng 1 lựa chọn "🏬 Đặt Hàng Tại Siêu Thị" (không còn hiện Hợp Đồng/Văn
    Bản Trình dạng disabled "sắp có" nữa, tránh gây hiểu nhầm 2 module đó
    đang ngang hàng/sắp triển khai). Khi tạo/sửa User chọn Vị Trí = Siêu
    Thị, nếu siêu thị cần gán chưa có trong danh mục, bấm nút **"+"** ngay
    cạnh ô Siêu Thị để thêm nhanh vào danh mục mà không cần rời form (Hệ
    Thống → Quản Lý Người Dùng → Danh Mục cũng thêm được).
  - **[Nghiêm trọng] LỖI ĐÃ VÁ (11/2026, người dùng báo kèm ảnh chụp "Xem Trước
    Quy Trình..." nhiều bước "chưa có người duyệt")**: đúng kịch bản "Phó TGĐ ở
    HO duyệt" nêu ở ví dụ trên — dòng "Chức danh" chọn 1 chức danh **CẤP CÔNG
    TY** (VD "Phó Tổng Giám Đốc", "Tổng Giám Đốc" — không ghép phòng ban) để
    "Siêu Thị Phụ Trách" = Mặc định trước đây **KHÔNG BAO GIỜ** khớp được
    người duyệt — hệ thống nhầm đòi hỏi phòng ban thật của người đó (VD "Ban
    Giám Đốc") phải trùng tên 1 siêu thị trên đơn, điều KHÔNG THỂ xảy ra với 1
    vị trí cấp công ty. Nay: chức danh CẤP CÔNG TY (không thuộc danh mục
    "Chức Danh Siêu Thị") khớp **MỌI người đang giữ đúng chức danh đó trên
    toàn công ty**, không đòi hỏi gì về siêu thị/phòng ban — đúng tinh thần
    "Mặc định = không giới hạn". Chức danh gắn với Siêu Thị (VD "Giám Đốc Siêu
    Thị") **giữ nguyên 100%** hành vi khớp theo đúng siêu thị như trước, không
    bị ảnh hưởng. **Đặt Hàng Tại HO không bị lỗi này** — cơ chế duyệt theo
    chức danh ở đó vốn đã khớp đúng từ đầu, không có khái niệm "siêu thị" để
    so sai.
  - **Chọn kèm Phòng Ban cho chức danh HO — ghép đúng người (10/2026, theo yêu
    cầu người dùng "trưởng phòng HO thì có nhiều Tp lắm, tôi muốn ghép đúng
    người")**: khi chọn **Kiểu = "Chức danh"** và gõ 1 chức danh **HO**, ô gợi
    ý giờ liệt kê THÊM các cặp **(chức danh, phòng ban)** lấy từ danh mục
    **"🧭 Vị Trí Tham Gia Quy Trình"** (Quyền Đặc Biệt — mục 4.9), cạnh các chức
    danh HO phẳng (không phòng ban) và chức danh Siêu Thị như cũ — VD
    "Trưởng phòng — Phòng CNTT — HO" tách biệt với "Trưởng phòng — Phòng Kinh
    Doanh — HO", thay vì chỉ có 1 gợi ý "Trưởng phòng — HO" chung chung khớp
    MỌI trưởng phòng toàn công ty. Chọn đúng 1 cặp này thì dòng cấu hình
    khớp **CHÍNH XÁC đúng người giữ chức danh ở đúng phòng ban đó** (gồm cả
    người có "Vị Trí Kiêm Nhiệm" cùng cặp) — **ĐỘC LẬP HOÀN TOÀN** với cột
    "Siêu Thị Phụ Trách"/Mặc định-Ngoại lệ (áp dụng y hệt dù dòng đang ở chế
    độ Mặc định hay Ngoại lệ). Đây đồng thời là **bản vá 1 lỗi gốc**: trước
    đợt này, chức danh HO ở chế độ Mặc định (không khai siêu thị) KHÔNG BAO
    GIỜ khớp được ai (so sánh nhầm phòng ban HO với tên siêu thị của đơn), còn
    ở chế độ Ngoại lệ thì khớp **MỌI người** giữ chức danh đó trên toàn công
    ty (không phân biệt phòng ban) — chọn cặp (chức danh, phòng ban) ở đây sửa
    cả 2 trường hợp. Dòng cấu hình **ĐÃ LƯU TRƯỚC đợt này** (chỉ chọn chức danh
    trơn, không phòng ban) **GIỮ NGUYÊN 100% hành vi cũ**, không tự đổi ngầm —
    admin cần sửa lại dòng nào muốn ghép đúng phòng ban thì chọn lại đúng cặp
    này. Áp dụng **giống hệt** cho màn **"🏪 QT Giá Bán Buôn (Siêu Thị)"** bên
    dưới (dùng chung 1 cơ chế).
  - **Thêm chiều "Mức" — cấu hình người duyệt RIÊNG theo mức giá trị đơn hàng
    (10/2026, theo yêu cầu người dùng "cần xử lý giống đặt hàng bán buôn")**:
    màn "🏬 Quy Trình Đặt Hàng Siêu Thị" nay có thêm dropdown **"Đang xem Mức"**
    (3 mức ≤10tr/>10tr-≤100tr/>100tr, đúng 3 mức đã dùng để quyết định SỐ BƯỚC
    ở "🔄 Quy Trình & Phê Duyệt") ngay trên bảng, cùng cột **"Mức Áp Dụng"** —
    **CÙNG CƠ CHẾ "🏪 QT Giá Bán Buôn (Siêu Thị)"** đã có từ trước, nhưng khác 1
    điểm cốt lõi: Mức ở đây là **TÙY CHỌN** (Bán Buôn là tính năng xây mới nên
    Mức bắt buộc, còn Đặt Hàng Siêu Thị đã có dữ liệu cấu hình THẬT từ trước)
    — mọi dòng cấu hình **CŨ** (lưu trước đợt này) hiện badge **"✅ Mọi mức (cấu
    hình cũ)"** và tiếp tục áp dụng cho **CẢ 3 mức** y hệt hành vi gốc, không
    cần làm gì thêm, không mất tác dụng. Dòng **MỚI** thêm qua form luôn được
    gán đúng Mức đang xem ở dropdown. 1 dòng cũ (Mọi mức) + 1 dòng mới gán
    riêng 1 Mức có thể cùng khớp 1 (Bước, Siêu Thị) → **HỢP LẠI** (union) người
    duyệt, không loại trừ nhau — dùng để thêm người duyệt RIÊNG cho 1 mức giá
    trị cao (VD thêm Phó Tổng Giám Đốc duyệt CÙNG Giám Đốc Siêu Thị ở mức
    >100tr) mà không cần sửa/xoá dòng cấu hình cũ đang áp dụng chung cho mọi
    mức. Sửa 1 dòng CŨ (Mọi mức) giữ nguyên "Mọi mức" dù đang xem ở Mức nào —
    KHÔNG bị thu hẹp phạm vi ngoài ý muốn chỉ vì sửa nó trong lúc đang xem 1
    Mức cụ thể. Xoá 1 dòng cảnh báo rõ **đúng (các) Mức** sẽ mất người duyệt
    (dòng Mọi mức bị xoá có thể làm mất người duyệt ở cả 3 mức nếu không còn
    dòng nào khác phủ).
  - **Dọn hẳn UI chọn người duyệt chết ở màn "🔄 Quy Trình & Phê Duyệt"
    (10/2026)**: phần chọn người duyệt/"Theo vị trí" theo từng bước ở màn
    "🔄 Quy Trình & Phê Duyệt" (mục "📦 QT Vận Hành - Đặt Hàng Tại Siêu Thị")
    KHÔNG còn hiện ra nữa (trước đó chỉ cảnh báo "không còn tác dụng" nhưng UI
    vẫn còn, dễ gây nhầm) — màn này giờ CHỈ còn đúng 1 việc: "Chọn mẫu quy
    trình" (số bước theo mức giá trị). Dữ liệu người duyệt đã lưu TRƯỚC ĐÓ ở
    màn cũ vẫn được GIỮ NGUYÊN trong CSDL (không xoá/không migrate) — chỉ
    không còn đường nào sửa/xem lại qua màn cũ nữa; người duyệt thật từ nay
    tra 100% qua sub-tab "🏬 Quy Trình Đặt Hàng Siêu Thị" ở trên. "📦 Đặt Hàng
    Tại HO" KHÔNG bị ảnh hưởng — như đã nêu ở trên, HO chưa có sub-tab riêng
    thay thế nên màn "🔄 Quy Trình & Phê Duyệt" vẫn là nơi cấu hình người
    duyệt DUY NHẤT cho HO.
  - **Cảnh báo "⚠️ Chưa cấu hình duyệt"** (9/2026, đợt rà soát chuyên sâu): nếu
    admin CHƯA cấu hình mẫu quy trình (số bước) cho 1 mức giá trị nào đó (màn
    "🔄 Quy Trình & Phê Duyệt"), đơn hàng rơi vào mức đó sẽ hiện rõ cảnh báo
    này ngay ở cột Trạng Thái trong danh sách — trước đây hồ sơ dạng này hiện
    y hệt 1 đơn đang chờ duyệt bình thường (chỉ Quản Trị Viên mới duyệt được,
    không ai khác thấy), dễ bị bỏ sót không ai để ý cấu hình còn thiếu. Thấy
    cảnh báo này thì vào cấu hình bổ sung mẫu quy trình cho đúng mức đang
    thiếu.
  - **Cảnh báo "chưa có người duyệt khớp đúng siêu thị" (10/2026)**: khác cảnh
    báo ở trên (trường hợp đó là CHƯA hề cấu hình mẫu quy trình) — trường hợp
    này mẫu quy trình đã có (biết đúng số bước), nhưng ở màn "⚙️ Quy Trình Hỗn
    Hợp" không có dòng nào khớp đúng siêu thị của đơn ở Bước 1 (VD quên khai
    thêm siêu thị đó vào 1 dòng "Ngoại lệ", hoặc quên gắn "Vị Trí Kiêm Nhiệm"
    cho người phụ trách siêu thị đó ở dòng "Mặc định"). Khi gặp trường hợp
    này lúc tạo đơn, hệ thống báo ngay bằng 1 thông báo (⚠️) cho người tạo,
    đồng thời ghi 1 dòng Nhật Ký Hệ Thống mức Cảnh Báo để Quản Trị Viên tra
    cứu được kể cả khi bỏ lỡ thông báo lúc tạo — đơn vẫn tạo được bình thường,
    chỉ Quản Trị Viên duyệt được cho tới khi bổ sung đúng dòng cấu hình còn
    thiếu ở "🏬 Quy Trình Đặt Hàng Siêu Thị". **Từ đợt rà soát 9/2026 (12 cụm):
    cảnh báo này kiểm TẤT CẢ các bước của quy trình**, không chỉ Bước 1 — quy
    trình 2-3 bước mà quên cấu hình người duyệt cho bước sau trước đây vẫn tạo
    đơn im lặng rồi mới treo giữa chừng; nay thông báo nêu rõ đang thiếu người
    duyệt ở BƯỚC NÀO. **Từ đợt rà soát 2 (10/2026)**: cảnh báo này nay áp dụng
    CẢ cho đơn "Đặt Hàng Tại HO" (trước đây chỉ kiểm đơn Siêu Thị) — quy trình
    HO cũng có thể rơi vào 1 mức giá trị chưa cấu hình đủ người duyệt; và kiểm
    lại LẦN NỮA khi người tạo "Gửi Lại" đơn sau khi bị "Yêu Cầu Bổ Sung" (nếu
    sửa số tiền làm đơn đổi sang mức giá trị khác chưa cấu hình đủ người
    duyệt, sẽ cảnh báo lại ngay lúc gửi lại, không đợi tới lúc treo mới phát
    hiện).
  - **Người duyệt đã nghỉ việc/bị khoá tài khoản KHÔNG còn được tính** (rà soát
    9/2026): dòng cấu hình (cả kiểu "Chức danh" lẫn "Người cụ thể") trỏ tới tài
    khoản đã ngừng hoạt động sẽ được bỏ qua — trước đây người đã nghỉ vẫn nằm
    trong danh sách đồng phê duyệt nên bước **treo vĩnh viễn** (luật đồng phê
    duyệt đòi TẤT CẢ người trong danh sách bấm Duyệt). Nếu sau khi bỏ qua mà
    bước không còn ai, đơn hiện cảnh báo "chưa có người duyệt" như trên.
  - **Cảnh báo khi XOÁ dòng cấu hình** (màn "🏬 Quy Trình Đặt Hàng Siêu Thị",
    rà soát 9/2026): xoá dòng CUỐI CÙNG của 1 bước sẽ hỏi lại kèm cảnh báo rõ
    "Bước X sẽ KHÔNG CÒN AI DUYỆT"; xoá dòng "Mặc định" duy nhất (chỉ còn các
    dòng "Ngoại lệ") cảnh báo các siêu thị không được khai sẽ mất người duyệt.
    Mỗi dòng trên bảng còn hiện **số người đang thực sự khớp** ("👤 N người",
    hoặc "⚠️ 0 người khớp" màu đỏ khi chức danh chưa ai giữ/người đã nghỉ).
  - **Đổi tên Phòng Ban/Chức Danh/Siêu Thị tự cập nhật cả cấu hình duyệt "Theo
    vị trí"** (rà soát 9/2026): ngoài các nơi đã cascade từ trước, nay còn tự
    đổi tên bên trong cấu hình từng bước của MỌI màn quy trình (Tài Liệu, Văn
    Bản Trình, Xe, Mua Bán/Sửa Chữa VP, VPP, Hợp Đồng, Thanh Toán, Ngân Sách,
    Hỗ Trợ IT Bán Lẻ/Bán Buôn, Vận Hành Đặt Hàng Siêu Thị/HO) và trong danh mục
    "Vị Trí Tham Gia Quy Trình" (Quyền Đặc Biệt) — trước đây các bước "Theo vị
    trí" trỏ tên CŨ sẽ tra ra 0 người duyệt sau khi đổi tên.
  - **Đọc PDF phiếu đặt hàng NCC tự động điền form** — chọn file PDF ở "File
    Đơn Hàng" tự đọc và điền Số Đơn/Ngày Đặt/Ngày Giao/Người Đặt/Tại Trạm/Mã
    NCC/MST NCC/Nơi Nhận/Địa Chỉ Giao/các khoản tiền + toàn bộ bảng hạng mục
    (chỉ áp dụng đúng 1 mẫu phiếu NCC hiện dùng). **Chặn trùng Số Đơn NCC**:
    `poNumber` không được trùng với đơn khác **CÙNG LOẠI** (Siêu Thị/HO tách
    riêng), trừ đơn cũ đã **Từ chối**/**Đã hủy nhập**. **Khoá sửa sau khi đọc
    PDF thành công**: các field vừa tự điền được từ PDF chuyển xám/không sửa
    được nữa (tránh gõ đè nhầm) — Tiêu Đề/Nhà Cung Cấp/Ghi Chú vẫn luôn sửa tự
    do. Bấm **"🔄 Nhập Lại Từ Đầu"** để mở khoá + xoá file PDF đã chọn.
    **Ngày Giao không được TRƯỚC Ngày Đặt (từ 9/2026)**: gõ nhầm (hoặc PDF đọc
    nhầm năm) 2 ngày ngược thứ tự sẽ bị chặn ngay lúc tạo, kèm thông báo rõ —
    giao trong CÙNG NGÀY đặt vẫn hợp lệ bình thường (chỉ so theo ngày, không so
    theo giờ). **Giữ nguyên Mã hàng/Mã vạch/Thực nhận của từng hạng mục khi
    "Sửa & Gửi Lại"** sau khi bị Yêu Cầu Bổ Sung — trước đây 3 field này bị mất
    mỗi vòng sửa lại nếu form có gửi kèm danh sách hạng mục.
  - **Tạo hàng loạt từ nhiều file PDF cùng lúc**: ô "File Đơn Hàng" nhận
    **NHIỀU** tệp PDF 1 lượt (không còn giới hạn 1 file/lượt) — mỗi file được
    đọc/điền form/kiểm tra trùng Số Đơn NCC **độc lập**, tạo thành **từng đơn
    hàng riêng** (không gộp chung 1 đơn). Kết quả trả về theo từng file: đơn
    tạo thành công lẫn file lỗi (đọc PDF thất bại/trùng Số Đơn NCC) đều hiện rõ
    trong 1 bảng tổng kết cuối cùng — 1 file lỗi không chặn các file còn lại.
  - **⚠️ TẠM VÔ HIỆU HOÁ (10/2026, theo yêu cầu TRỰC TIẾP của người dùng, không
    phải lỗi)**: toàn bộ mục "Duyệt Nhập Hàng/Hủy Đơn" mô tả ngay dưới đây
    hiện **KHÔNG còn hoạt động trên UI** — sub-tab "📦 Duyệt Nhập/Hủy Đơn
    Hàng" bị ép ẩn, và đơn hàng duyệt xong bước cuối giờ **dừng hẳn ở "✅ Đã
    phê duyệt"**, không còn tự động chuyển "Chờ Nhập Hàng" nữa (xem
    `lib/workflowEngine.js`). Mô tả nghiệp vụ dưới đây GIỮ LẠI làm tư liệu
    (hàm/route xử lý vẫn còn nguyên, có thể bật lại khi người dùng yêu cầu) —
    KHÔNG áp dụng cho dữ liệu/thao tác MỚI tạo từ 10/2026 trở đi, CHỈ còn
    đúng với dữ liệu lịch sử (đơn hàng đã ở Chờ Nhập Hàng/Đã Nhập Hàng/Đã Hủy
    Nhập từ trước đợt tắt). **Cập nhật 11/2026**: do luồng này đã tắt hẳn,
    không còn đường tạo mới, các thẻ dashboard/bộ lọc/biểu đồ "Chờ Nhập
    Hàng"/"Đã Nhập Hàng"/"Đã Hủy Nhập" (cả ở Danh Sách lẫn Báo Cáo của 2 tab
    Đặt Hàng Tại Siêu Thị/HO) đã **bỏ hẳn** khỏi UI (luôn ~0, gây rối mắt).
    Dữ liệu lịch sử dạng này **không mất** — vẫn được đếm đầy đủ, chỉ gộp
    chung vào thẻ **"✅ Đã Phê Duyệt"** (đã qua đủ các bước duyệt nội bộ, bất
    kể đang kẹt ở bước nào của luồng nhập hàng cũ) thay vì có thẻ riêng.
    Báo Cáo cũng bỏ luôn 2 ô tổng giá trị, 2 biểu đồ theo tháng, và bảng
    "Số Đơn Theo Từng Siêu Thị" — chỉ còn đúng 4 thẻ trạng thái (Tổng Số
    Đơn/Đã Phê Duyệt/Chưa Phê Duyệt/Bị Từ Chối) cho cả 3 khối Tổng Chuỗi/
    Siêu Thị/HO. **Cập nhật lần 2 (11/2026)**: đợt trên mới dọn Danh Sách +
    Báo Cáo nội bộ của Đơn Hàng — rà soát lại phát hiện còn SÓT 3 nơi khác
    vẫn hiện riêng "Chờ nhập hàng"/"Đã nhập hàng"/"Đã hủy nhập" cho dữ liệu
    LỊCH SỬ, nay cũng gộp chung vào "✅ Đã phê duyệt": (1) badge trạng thái
    trên TỪNG DÒNG đơn hàng ở Danh Sách; (2) Phiếu Phê Duyệt in/tải (bỏ hẳn
    khối "Nhập Hàng" riêng); (3) 📊 Báo Cáo Quản Trị (module Báo Cáo chung
    toàn hệ thống, khác Báo Cáo nội bộ của Đơn Hàng) → Vận Hành → "📦 Báo
    Cáo Đơn Hàng" — statusBuckets cũng gộp 3 trạng thái cũ vào "Đã phê
    duyệt". Từ nay KHÔNG còn nơi nào trên UI hiện riêng 3 trạng thái này nữa.
  - **Duyệt Nhập Hàng/Hủy Đơn — sub-tab riêng + quyền riêng, tách khỏi luồng
    duyệt nội bộ**: 2 nút "✅ Xác nhận nhập hàng"/"❌ Hủy đơn" (áp dụng khi đơn
    đã ở trạng thái **Chờ Nhập Hàng** — tức đã qua đủ các bước duyệt nội bộ
    theo mức giá trị ở trên) **không còn nằm lẫn trong bảng danh sách Đơn
    Hàng chính nữa** — chuyển hẳn sang 1 sub-tab con riêng **"📦 Duyệt Nhập/Hủy
    Đơn Hàng"**, gác bởi quyền **RIÊNG, độc lập hoàn toàn** với quyền duyệt nội
    bộ theo mức giá trị (khối cây phân quyền 22 "Vận Hành"). **Từ 10/2026,
    quyền này TÁCH thành 2 checkbox độc lập** (trước đó là 1 quyền gộp chung
    `operationOrderReceiptManage {all, depts[]}` với `'HO'` là 1 giá trị đặc
    biệt lẫn trong `depts[]`):
    - **"🏢 Quyền Phê Duyệt Đặt Hàng HO"** (`operationOrderReceiptManageHO`) —
      1 công tắc BẬT/TẮT đơn giản (KHÔNG có phạm vi con — HO là 1 thực thể duy
      nhất, không chia theo phòng ban).
    - **"Quyền Phê Duyệt Đặt Hàng Siêu Thị"** (`operationOrderReceiptManageStore`,
      `{all, depts[]}`) — toàn quyền HOẶC giới hạn đúng 1/nhiều siêu thị cụ
      thể, y hệt mô hình phạm vi của các quyền theo-phạm-vi khác. **⚠️ Quyền
      này CHỈ để xác nhận NHẬN HÀNG/HỦY ĐƠN sau khi đơn đã duyệt xong hết —
      KHÔNG liên quan gì tới việc phê duyệt chi tiêu đơn hàng** (xem "⚙️ Quy
      Trình Hỗn Hợp" ở trên cho việc đó). **Lỗi ĐÃ VÁ (đợt rà soát 10/2026)**:
      danh sách chọn phạm vi siêu thị của quyền này trước đây lấy nhầm nguồn
      từ danh mục **Phòng Ban (HO)** thay vì danh mục **Siêu Thị** — khiến
      chọn giới hạn 1/nhiều siêu thị cụ thể không bao giờ khớp được đơn hàng
      thật (đơn STORE luôn ghi nhận theo tên siêu thị, không phải tên phòng
      ban HO) — đã sửa để hiện đúng danh mục Siêu Thị. User đã lỡ chọn nhầm
      "siêu thị" từ trước bản vá này cần vào lại cấu hình quyền, chọn lại
      đúng tên siêu thị thật.

    User đã được cấp quyền cũ trước 10/2026 vẫn hoạt động đúng như trước (server
    tự đọc field cũ nếu 2 field mới chưa từng tồn tại) — admin chỉ cần vào lại
    Hệ Thống → Phân Quyền của user đó, bấm Lưu 1 lần là chuyển hẳn sang 2 quyền
    mới. Mục đích: cho phép giao việc "nhận hàng thực tế tại kho/siêu thị" cho
    1 nhóm người khác hẳn nhóm phê duyệt ngân sách đơn hàng (VD thủ kho xác
    nhận nhập hàng, không cần và không nên có quyền duyệt chi tiêu).
  - **⚠️ "Cho Phép Tự Duyệt/Tự Xác Nhận ... Do Chính Mình Tạo" (11/2026, quyền
    đặc biệt, THEO YÊU CẦU TRỰC TIẾP của người dùng)**: mặc định HỆ THỐNG chặn
    cứng người TẠO 1 hồ sơ (đơn hàng/đề xuất giá) tự duyệt/tự xử lý CHÍNH hồ
    sơ đó ở TẤT CẢ các bước (duyệt chi tiêu theo mức giá trị, duyệt khẩn cấp,
    xác nhận/hủy nhập hàng) — kể cả tài khoản admin. Quy tắc này ĐÚNG cho đa số
    trường hợp (tách biệt người tạo/người duyệt để kiểm soát chéo), nhưng có
    thể gây "treo" ở đơn vị chỉ có **1 người** vừa tạo vừa là người duyệt hợp
    lệ duy nhất (VD 1 siêu thị nhỏ chỉ có 1 quản lý). Để xử lý đúng trường hợp
    này mà KHÔNG mở toang an toàn cho toàn hệ thống, admin có thể bật **4
    quyền ĐẶC BIỆT, ĐỘC LẬP HOÀN TOÀN với nhau** (tắt mặc định, phải tick tay
    từng tài khoản cần dùng, ở "Hệ Thống → Phân Quyền → Cây Phân Quyền"):
    - **"Cho Phép Tự Duyệt/Tự Xác Nhận Đơn Hàng HO Do Chính Mình Tạo"**
      (`operationOrderAllowSelfApproveHO`, mục "22. Vận Hành") — áp dụng cho
      CẢ bước duyệt chi tiêu lẫn bước xác nhận/hủy nhập hàng của đơn **Đặt
      Hàng Tại HO**.
    - **"Cho Phép Tự Duyệt/Tự Xác Nhận Đơn Hàng Siêu Thị Do Chính Mình Tạo"**
      (`operationOrderAllowSelfApproveStore`, mục "22. Vận Hành") — tương tự
      nhưng cho đơn **Đặt Hàng Tại Siêu Thị**. **KHÔNG liên quan gì tới quyền
      HO ở trên** — bật 1 trong 2 không ảnh hưởng quyền còn lại.
    - **"Cho Phép Tự Duyệt/Tự Xử Lý Đề Xuất Giá Bán Buôn Do Chính Mình Tạo"**
      (`itPriceAllowSelfApproveWholesale`, mục "22. Vận Hành") — áp dụng cho
      bước duyệt chính, bước nhận xử lý áp giá, và bước duyệt từ chối khẩn
      cấp của đề xuất **Phê Duyệt Giá Bán Buôn**.
    - **"Cho Phép Tự Duyệt/Tự Xử Lý Đề Xuất Giá Bán Lẻ Do Chính Mình Tạo"**
      (`itPriceAllowSelfApproveRetail`, mục "26. Mua Hàng — Phê Duyệt Giá") —
      tương tự nhưng cho đề xuất **Phê Duyệt Giá Bán Lẻ**.

    **Lưu ý quan trọng**: quyền này CHỈ gỡ đúng lớp chặn "bạn là người tạo hồ
    sơ này" — KHÔNG tự cấp thêm bất kỳ quyền xử lý/duyệt nào khác (VD vẫn phải
    có `operationOrderReceiptManageHO`/`Store` mới xác nhận nhập hàng được,
    vẫn phải nằm trong danh sách approver hợp lệ của bước mới duyệt được).
    Người dùng đã xác nhận rõ ràng CHỈ mở 4 quyền này (nhóm nghiệp vụ "người
    tạo/duyệt có thể hợp lý là cùng 1 người do đặc thù nhân sự ít") — các
    module rủi ro cao hơn (lương, kỷ luật, hợp đồng lao động, ngân sách, giấy
    phép...) VẪN giữ nguyên chặn cứng tuyệt đối, không có quyền bypass nào.
  - **Mở rộng sang 6 module khác (11/2026, theo yêu cầu TRỰC TIẾP của người
    dùng — ảnh chụp lỗi "Bạn không thể tự xử lý..." khi duyệt Đăng Ký Xe, do
    cơ cấu tổ chức công ty nhỏ, trưởng phòng vừa tạo vừa là người phê duyệt
    duy nhất)**: ĐÚNG khuôn 4 quyền ở trên, mở thêm 6 quyền ĐỘC LẬP (tắt mặc
    định, admin tự tick từng tài khoản cần dùng ở Cây Phân Quyền) cho 6 module
    còn lại dùng chung cơ chế quy trình duyệt (`lib/workflowEngine.js`):
    - **"⚠️ Cho Phép Tự Duyệt/Tự Xử Lý Tài Liệu Do Chính Mình Tạo/Trình"**
      (`docAllowSelfApprove`, mục "2. Tài Liệu").
    - **"⚠️ Cho Phép Tự Duyệt/Tự Xử Lý Văn Bản Trình Do Chính Mình Tạo/Trình"**
      (`submissionAllowSelfApprove`, mục "3. Văn Bản Trình").
    - **"⚠️ Cho Phép Tự Duyệt/Tự Xử Lý Đăng Ký Xe Do Chính Mình Tạo/Trình"**
      (`carAllowSelfApprove`, mục "6. Đăng Ký Xe") — đúng module từ ảnh lỗi
      gốc của người dùng.
    - **"⚠️ Cho Phép Tự Duyệt/Tự Xử Lý Văn Phòng (Mua Bán/Sửa Chữa) Do Chính
      Mình Tạo/Trình"** (`officeAllowSelfApprove`, mục "7. Văn Phòng") — áp
      dụng chung cho cả 2 phân hệ Mua Bán/Sửa Chữa.
    - **"⚠️ Cho Phép Tự Duyệt/Tự Xử Lý Văn Phòng Phẩm Do Chính Mình Tạo/Trình"**
      (`vppAllowSelfApprove`, mục "12. Văn Phòng Phẩm").
    - **"⚠️ Cho Phép Tự Duyệt/Tự Xử Lý Hợp Đồng (kể cả Tài Liệu Ký) Do Chính
      Mình Tạo/Trình"** (`contractAllowSelfApprove`, mục "4. Hợp Đồng & Giấy
      Phép") — DÙNG CHUNG 1 quyền cho cả hồ sơ hợp đồng gốc (tab Phê Duyệt)
      lẫn Tài liệu ký (tab Quản Lý HĐ, người thực sự trình là người vừa tải
      tài liệu ký lên, có thể khác người tạo hợp đồng gốc).

    **KHÔNG áp dụng cho Ngân Sách (`budgetEntries`)**: người dùng xác nhận bỏ
    qua module này — đã bị thay thế hoàn toàn bởi "Ngân Sách 2.0"
    (`budgetLines`, xem mục 📊 Ngân Sách ở trên) từ v23.0, không còn màn nào ở
    UI tạo/duyệt qua collection `budgetEntries` nữa nên thêm quyền này sẽ
    không có tác dụng thấy được. Module Ngân Sách 2.0 thật đang dùng có cơ chế
    chặn tự duyệt RIÊNG (`assertNotSelfDecidingBudgetLine()`), chưa nằm trong
    đợt mở quyền này.
- **Cấu Hình API (đồng bộ đơn hàng ra hệ thống dsmart16)** — Hệ Thống → Quản
  Trị (admin) → **"🔌 Cấu Hình API Đối Tác"** (v28.62, gộp chung 1 màn với
  cấu hình API Tồn Kho BRGMART cho gọn sidebar — xem mục "Cấu hình kết nối
  API BRGMART" bên dưới) → tab con **"📦 Đơn Hàng — dsmart16"**: bật/tắt đồng
  bộ, Base URL hệ thống dsmart16, tên + giá trị header xác thực (giá trị
  nhập 1 lần, sau đó ẩn — giống cơ chế mật khẩu SMTP, không hiện lại giá trị
  đã lưu), trường dùng để đối chiếu đơn hàng phía dsmart16 (mặc định Số Đơn
  NCC), chu kỳ đồng bộ (phút). Có nút **"🔄 Đồng Bộ Ngay"** để kích hoạt thủ
  công ngoài chu kỳ tự động. Job nền chạy mỗi 5 phút (tự bỏ qua nếu chưa tới
  chu kỳ đã cấu hình hoặc tính năng đang tắt), lấy các đơn hàng cần gửi, gửi
  từng đơn qua API dsmart16 (Base URL + header tuỳ chỉnh), đánh dấu đơn đã
  đồng bộ khi thành công — lỗi ở 1 đơn không chặn các đơn còn lại trong cùng
  lượt chạy. Trạng thái/thông báo lần đồng bộ gần nhất hiện ngay trên tab
  con này.
  **Chỉ Quản Trị Viên ĐỌC được cấu hình này (từ 9/2026)**: trước đây giá trị
  header xác thực đã được giấu kỹ, nhưng Base URL/tên header/thông báo lỗi đồng
  bộ vẫn phát cho mọi tài khoản đã đăng nhập (lộ thông tin hạ tầng nội bộ) —
  nay tài khoản không phải admin đọc về rỗng, không đổi gì với admin.
  **Tự đồng bộ lại khi đơn đổi trạng thái (từ 9/2026)** — trước đây 1 đơn
  hàng chỉ đồng bộ ĐÚNG 1 LẦN duy nhất (thường lúc còn Chờ duyệt); đơn đổi
  trạng thái sau đó (Chờ duyệt → Đã duyệt → Đã nhận, ngày duyệt/nhận được
  gán, số tiền sửa lại...) KHÔNG bao giờ được gửi lại, dsmart16 giữ mãi bản
  ghi cũ đã lỗi thời. Nay hệ thống lưu lại nội dung của lần gửi thành công
  gần nhất, tự so sánh mỗi lượt quét và gửi lại khi phát hiện khác — y hệt
  thì bỏ qua, không gửi thừa.
  **Cảnh báo khi XOÁ đơn đã đồng bộ (10/2026)**: hệ thống dsmart16 hiện CHƯA
  có API huỷ/xoá để job tự gọi khi 1 đơn đã đồng bộ (`dsmart16Synced=true`)
  bị Quản Trị Viên xoá bên hệ thống này — xoá vẫn thực hiện bình thường
  (KHÔNG bị chặn), nhưng hệ thống ghi ngay 1 dòng Nhật Ký Hệ Thống mức Cảnh
  Báo kèm Số Đơn NCC để Quản Trị Viên biết cần vào hệ thống dsmart16 xử lý
  thủ công (đơn đó sẽ là bản ghi "mồ côi" phía dsmart16 nếu không xử lý).
  **Sửa cấu hình giữa lúc job đang chạy (từ đợt rà soát cụm Hệ Thống/Admin/Cấu
  Hình)** — trước đây job ghi lại trạng thái đồng bộ bằng bản cấu hình đọc từ
  ĐẦU lượt chạy, nên nếu admin đổi Base URL/chu kỳ/tắt đồng bộ trong lúc job
  đang gửi (có thể mất nhiều phút) thì thay đổi đó bị ghi đè lại về giá trị cũ
  mà không báo gì. Nay job đọc lại cấu hình mới nhất ngay trước khi ghi và chỉ
  cập nhật đúng 3 trường trạng thái của lượt chạy (thời điểm/kết quả/thông báo).
  **Chỉ admin đọc được cấu hình này** — trước đây Base URL + tên header xác
  thực trả về cho MỌI tài khoản đã đăng nhập qua API tải dữ liệu chung (giá trị
  header thì chưa bao giờ trả ra); nay ẩn hoàn toàn với người không phải admin.
- **Mở Mới / Sửa Chữa Siêu Thị** — pipeline 4 giai đoạn **Dự toán → Thực hiện
  → Nghiệm thu → Báo cáo**:
  - **Hồ sơ Mở Mới/Sửa Chữa (bản thân bản ghi)** — đi thẳng trạng thái đã
    duyệt ngay lúc tạo, **không** qua bước phê duyệt riêng cho chính bản ghi.
  - **Giai đoạn "Danh mục đầu tư" (trước đây gọi "Dự toán") — KHÔNG có bước
    phê duyệt nào cả**: người quản lý dự án (người tạo hồ sơ) tự lập danh mục
    đầu tư rồi bấm "💾 Lưu Danh Mục Đầu Tư" là hoàn tất ngay
    (`estimateStatus` đi thẳng Nháp → Đã lưu, không qua ai duyệt, không cấu
    hình được ở Hệ Thống → Quy Trình & Phê Duyệt nữa) — mở khoá giai đoạn
    Thực hiện ngay lúc lưu xong. Đã lưu rồi vẫn sửa lại được (thêm/sửa/xoá
    hạng mục) bất cứ lúc nào, không chỉ lần đầu.
  - Sau khi lưu xong Danh mục đầu tư: lập/theo dõi cây công việc thực hiện thực tế
    → nghiệm thu khi toàn bộ công việc đã xong (ngay hoặc sau N ngày) → báo cáo
    tổng kết.
  - **Tự động tạo Công Việc từ Danh Mục Đầu Tư (11/2026)**: mỗi lần bấm "💾 Lưu
    Danh Mục Đầu Tư", hạng mục (danh mục lớn/con) nào VỪA được thêm mới hoặc
    sửa trong CHÍNH lần lưu đó, nếu danh mục lớn đã có "Người Phụ Trách" và
    CHƯA từng có Công Việc liên kết, hệ thống tự tạo ngay 1 Công Việc Gốc (ở
    Thực hiện) kế thừa đúng Người Phụ Trách đó — danh mục con (nếu có) của nó
    cũng tự tạo Công Việc Con tương ứng. Người Phụ Trách được gán tự động
    thành **Người Nghiệm Thu** luôn (không cần gán lại). Hạng mục KHÁC trong
    CÙNG hồ sơ mà lần lưu này không đụng tới thì KHÔNG bị quét/tạo theo — chỉ
    hồ sơ lưu/sửa thật từ mốc này mới có hành vi này, hồ sơ cũ không ai đụng
    tới không tự nhiên sinh thêm việc. Sau khi tạo, Công Việc đó ĐỘC LẬP hoàn
    toàn với Danh Mục Đầu Tư (sửa/xoá hạng mục sau đó KHÔNG đụng gì đến Công
    Việc đã tạo) — người quản lý vẫn tự thêm/sửa/xoá Công Việc tay như trước
    cho mọi trường hợp không map 1-1 giữa hạng mục ngân sách và đầu việc thật.
  - **"🔁 Giao Lại" (đổi Người Thực Hiện)**: ở Thực hiện, cả người ĐANG được
    gán thực hiện 1 công việc lẫn người toàn quyền quản lý hồ sơ đều giao lại
    được công việc đó cho 1 nhân viên khác thực hiện (không cần họ có quyền gì
    trong hệ thống — chỉ cần có trong danh sách người dùng). Giao lại CHỈ đổi
    "Người Thực Hiện" — **Người Nghiệm Thu giữ nguyên**, không đổi theo. Không
    giao lại được công việc đã "Đã nghiệm thu" xong.
  - **Cây công việc Thực hiện/Nghiệm thu, cập nhật tiến độ**: mỗi công việc
    LÁ (không có việc con) có nút "🔄 Cập Nhật Tiến Độ" mirror ĐÚNG UX modal
    "Cập Nhật Tiến Độ" của module Công Việc công ty — khi đang "Đang thực
    hiện", dropdown có 2 lựa chọn: "Vẫn đang thực hiện" (chỉ ghi thêm 1 dòng
    ghi chú tiến độ, BẮT BUỘC nhập ghi chú, KHÔNG đổi trạng thái — gọi được
    nhiều lần liên tiếp) hoặc "Hoàn thành — Nộp nghiệm thu" (đổi hẳn sang
    "Đang nghiệm thu"). Chỉ khi CHỦ ĐỘNG chọn vế sau trạng thái mới thực sự
    đổi.
  - **Công việc CÓ việc con** (đầu mục lớn) không bao giờ tự tay cập nhật/
    nghiệm thu được (server luôn từ chối) — trạng thái LUÔN tính lại tự động
    theo con: khi tất cả con đã "hoàn thành" cha tự chuyển "Đang nghiệm thu",
    khi tất cả con đã "Đã nghiệm thu" cha tự chuyển "Đã nghiệm thu" — đúng
    nhiều cấp (cháu → con → cha → ông...).
  - **Nghiệm thu — "🔄 Bổ Sung"**: người nghiệm thu (toàn quyền hoặc đúng
    người được CHỈ ĐỊNH nghiệm thu việc đó) có 2 lựa chọn khi công việc lá
    đang "Đang nghiệm thu": "✅ Nghiệm Thu" (chốt xong) hoặc "🔄 Bổ Sung" (chỉ
    ghi lý do cần sửa/bổ sung, giữ nguyên "Đang nghiệm thu" — có thể bấm nhiều
    lần).
  - **"📜 Xem Lịch Sử"**: mỗi dòng công việc (cả Thực Hiện lẫn Nghiệm Thu, mọi
    cấp) có nút mở bảng lịch sử đầy đủ (hành động/người thực hiện/thời gian/
    ghi chú) — mirror bảng lịch sử của module Công Việc.
  - **Quyền quản lý — theo "người quản lý dự án"**: chỉ **người quản lý dự
    án** (= người tạo hồ sơ) mới toàn quyền tạo/sửa/xoá đầu mục công việc lớn/
    con + quản lý Danh Mục Đầu Tư + Bắt Đầu Kỳ Thực Hiện + Xác Nhận Đưa Vào Sử
    Dụng, và **CHỈ trên hồ sơ do CHÍNH mình tạo**. 2 quyền **"🏬 Tạo Đề Xuất Mở
    Mới Siêu Thị"**/**"🔧 Tạo Đề Xuất Sửa Chữa Siêu Thị"** (cây phân quyền,
    khối 22 "Vận Hành") cấp quyền quản lý trên hồ sơ TỰ TẠO. Quyền
    **"🏬 Quản Lý Hồ Sơ Siêu Thị (Toàn Quyền — Không Phân Biệt Người Tạo)"**
    (`operationRecordManageAll`) dành cho vai trò cần quản lý xuyên hồ sơ (VD
    trưởng phòng Vận Hành theo dõi mọi dự án của cả phòng): toàn quyền như
    trên nhưng trên **MỌI** hồ sơ. Người thực hiện (được gán "Người Phụ Trách"
    của TỪNG công việc) vẫn tự cập nhật tiến độ đúng việc của mình; người
    nghiệm thu được CHỈ ĐỊNH riêng cho từng việc vẫn tự nghiệm thu đúng việc
    đó — không cần bất kỳ quyền quản lý nào ở trên. Quyền RIÊNG
    **"👁️ Xem + Tải Tệp Toàn Bộ Hồ Sơ Siêu Thị (Không Phân Biệt Phòng Ban,
    KHÔNG có quyền sửa)"** (`operationRecordViewAll`, cây phân quyền, cùng
    khối 22 "Vận Hành", theo yêu cầu người dùng 9/2026) dành cho vai trò cần
    **XEM/kiểm soát/tổng hợp** nhưng KHÔNG cần thao tác: được xem MỌI hồ sơ Mở
    Mới/Sửa Chữa (không phân biệt phòng ban/người tạo), xem ĐẦY ĐỦ (không bị
    ẩn bớt) Danh Mục Đầu Tư của mọi hồ sơ, tải được tệp đính kèm chính của hồ
    sơ VÀ tệp đính kèm Danh Mục Đầu Tư — nhưng **KHÔNG** sửa/xoá/thêm được bất
    kỳ gì (không thêm đầu mục, không upload/xoá tệp, không đổi Người Phụ
    Trách...). 2 quyền `operationRecordManageAll`/`operationRecordViewAll`
    ĐỘC LẬP, có thể cấp riêng từng cái.
  - **Danh Mục Đầu Tư 2 cấp**: bảng hạng mục Danh Mục Đầu Tư (giai đoạn Dự
    toán) hỗ trợ **đúng 2 cấp** — 1 "danh mục lớn" có thể chứa nhiều "danh mục
    con" bên trong (KHÔNG lồng sâu hơn 2 cấp). Mỗi dòng có cột **"Cha"** riêng
    để đổi/gán cha bất kỳ lúc nào. Danh mục lớn có ≥1 con thì cột "Chi Phí"
    của chính nó tự động = **tổng Chi Phí của toàn bộ con**. **Tổng Danh Mục
    Đầu Tư** (dùng để tính "Ngân sách còn lại") chỉ cộng các danh mục LỚN —
    con đã nằm trong số tự cộng của cha rồi nên KHÔNG bị cộng đúp. Xoá 1 danh
    mục lớn đang có con sẽ **xoá cùng toàn bộ con của nó** (cascade).
  - **"Người Phụ Trách" danh mục lớn**: mỗi danh mục LỚN (không áp dụng danh
    mục con) có thể gán **nhiều** "Người Phụ Trách" (chọn qua ô tìm-kiếm-gõ-
    chọn nhiều người, chỉ người quản lý hồ sơ toàn quyền mới gán/đổi được).
    Người phụ trách (dù không phải người tạo hồ sơ/không có quyền quản lý
    hồ sơ nào khác) tự động: (1) **xem được cả hồ sơ** chứa danh mục lớn mình
    phụ trách dù khác phòng ban/không phải approver; (2) trong bảng Danh Mục
    Đầu Tư, chỉ nhìn thấy đúng danh mục lớn mình phụ trách + toàn bộ con của
    nó (danh mục khác trong cùng hồ sơ bị ẩn khỏi họ); (3) sửa được nội dung/
    mô tả/chi phí/ghi chú của chính danh mục lớn đó + toàn quyền thêm/sửa/xoá
    danh mục con bên trong — **KHÔNG** xoá được chính danh mục lớn, **KHÔNG**
    tự thêm danh mục lớn mới, **KHÔNG** tự đổi lại danh sách người phụ trách
    (server bỏ qua thay đổi field này nếu người gửi không phải người quản lý
    hồ sơ toàn quyền).
  - **Tải Mẫu/Nhập Excel Danh Mục Đầu Tư có cột Người Phụ Trách (10/2026)**:
    "📥 Tải File Mẫu" ở tab Danh Mục Đầu Tư ra tệp Excel có sẵn cột "Người
    Phụ Trách (username, cách nhau dấu phẩy)" — điền 1 hoặc nhiều username
    (ngăn cách dấu phẩy) rồi "📤 Nhập File" để gộp thẳng vào bảng, người phụ
    trách hiện ngay đúng ô như gán tay qua ô tìm-kiếm-gõ-chọn ở trên, không
    cần gán lại thủ công từng dòng sau khi nhập. Username không tồn tại
    hoặc đã nghỉ việc tự bị bỏ qua kèm cảnh báo rõ tên username bị bỏ qua —
    KHÔNG chặn cả dòng khỏi được nhập (các cột khác vẫn nhập bình thường).
  - **"Tệp Đính Kèm" danh mục lớn**: mỗi danh mục LỚN (không áp dụng danh mục
    con — giống hệt "Người Phụ Trách" ở trên) có cột **"Tệp Đính Kèm"** riêng
    trong bảng Danh Mục Đầu Tư, cho phép tải lên **nhiều** tệp dạng **PDF/
    Word (.docx)/Excel (.xlsx)** (admin đổi được ở Hệ Thống → Quản Lý Tệp File
    → mục "Vận Hành — Danh Mục Đầu Tư"). **Multi-file thật (9/2026)**: nút "+
    Thêm tệp" chọn được **NHIỀU file cùng lúc trong 1 hộp thoại** (không cần
    lặp lại từng file) — tải tuần tự, 1 file lỗi không chặn các file còn lại
    (gộp báo lỗi sau khi xong cả đợt); tối đa **10 tệp/danh mục lớn**, chọn dư
    thì phần dư bị bỏ qua kèm cảnh báo rõ ràng. **Xem/tải**: người quản lý hồ sơ
    toàn quyền, người có quyền `operationRecordViewAll` (xem toàn bộ, xem ở
    trên), VÀ ĐÚNG người phụ trách danh mục lớn đó (người khác, kể cả admin
    không có quyền quản lý hồ sơ, bị chặn). **Thêm/sửa/xoá (upload
    lại)**: CHỈ **người quản lý hồ sơ toàn quyền** — người chỉ phụ trách 1
    phần (danh mục lớn) **KHÔNG** tự thêm/xoá được tệp, chỉ xem/tải (đã xác
    nhận lại với người dùng: "người phụ trách công việc không tự upload tài
    liệu, chỉ xem thôi, người phụ trách hồ sơ mới làm được" — khác đợt đầu
    tiên cho phép cả 2 nhóm cùng thêm/xoá). Tệp chỉ thật sự lưu vào hồ sơ sau
    khi bấm "💾 Lưu Danh Mục Đầu Tư" như mọi trường khác của dòng — thêm/xoá/
    thay thế (upload lại) tệp trước đó chỉ thay đổi trên màn hình đang sửa.
  - **"Ngày Bắt Đầu" + "Tần Suất Cập Nhật Tiến Độ" — cảnh báo quá hạn cập
    nhật**: form Thêm/Sửa công việc (cây Thực Hiện) có 2 ô tuỳ chọn — **"Ngày
    Bắt Đầu"** và **"Tần Suất Cập Nhật Tiến Độ (số ngày)"** — CHỈ áp dụng công
    việc LÁ. Cơ chế cảnh báo hoàn toàn THỤ ĐỘNG (tính lại mỗi lần tải trang,
    KHÔNG có job/cron, KHÔNG gửi email chủ động): nếu đã qua "Ngày Bắt Đầu",
    công việc CHƯA "Đã nghiệm thu", và số ngày kể từ lần cập nhật tiến độ gần
    nhất ≥ Tần Suất đã đặt → hiện badge đỏ **"⚠️ Quá hạn cập nhật tiến độ — X
    ngày"**. Không đặt Tần Suất thì KHÔNG BAO GIỜ hiện badge này.
  - **"🔗 Liên Kết" công việc — phụ thuộc kiểu quản lý dự án**: mỗi công việc
    LÁ có nút **"🔗 Liên kết"** để chọn 1 hoặc nhiều công việc LÁ KHÁC trong
    CÙNG hồ sơ mà nó **PHỤ THUỘC** vào. Công việc có liên kết phụ thuộc **CHƯA
    thể bấm "Bắt đầu thực hiện"** cho tới khi **TẤT CẢ** công việc liên kết đã
    "Đã nghiệm thu" — hết chặn ngay khi liên kết cuối cùng xong, không cần
    thao tác gì thêm. Chặn vòng lặp phụ thuộc (trực tiếp hoặc dài hơn), chỉ
    liên kết được công việc LÁ trong CÙNG hồ sơ, chỉ người quản lý hồ sơ đặt/
    sửa được liên kết.
  - **2 loại cảnh báo quá hạn tách riêng**: **🔴 "Quá hạn — Chưa bắt đầu"**
    (đã qua Hạn Hoàn Thành mà vẫn "Chưa bắt đầu") và **🟠 "Quá hạn — Chưa hoàn
    thành"** (đã qua Hạn Hoàn Thành mà chưa "Đã nghiệm thu") — hiện đồng bộ ở
    tab Báo Cáo (khối "📊 Thống Kê Quá Hạn Theo Công Việc"), 2 tab Thực Hiện/
    Nghiệm Thu (cột "Quá Hạn"), và trong cây công việc (badge dưới tên). Công
    việc đã "Đã nghiệm thu" hoặc chưa đặt Hạn Hoàn Thành thì không bao giờ bị
    gắn cờ.
  - **"📋 Tổng Quan Toàn Bộ Công Việc" + Xuất Excel**: tab con "📊 Báo Cáo" có
    1 bảng **liệt kê TỪNG công việc** (không rollup theo hồ sơ) của **TẤT CẢ**
    hồ sơ đang hiển thị, kèm đủ Mã/Tên Hồ Sơ, Tên Công Việc, Người Thực Hiện/
    Nghiệm Thu, Trạng Thái Công Việc, Trạng Thái Hạn, Ngày Bắt Đầu/Hạn Chót/
    Ngày Nghiệm Thu — có 2 filter riêng (Trạng Thái Công Việc/Trạng Thái Hạn)
    và nút **"📥 Xuất Excel"** xuất đúng bảng đang xem (áp dụng mọi filter).
  - **Lọc theo "Hồ Sơ"**: khối "🔍 Lọc Báo Cáo" ở tab Báo Cáo có thêm dropdown
    **"Hồ Sơ"** — chọn ĐÚNG 1 hồ sơ (Mở mới hoặc Sửa chữa) để xem riêng toàn
    bộ báo cáo của hồ sơ đó (cả bảng rollup cấp hồ sơ lẫn khối "Tổng Quan
    Toàn Bộ Công Việc"), khác "Từ Khóa" (chỉ tìm gần đúng theo mã/tên, có thể
    khớp nhiều hồ sơ). Danh sách tự thu hẹp theo "Loại Hồ Sơ" đang chọn.
  - **"👁️ Xem Nhanh" theo số liệu (9/2026)**: bảng rollup cấp hồ sơ ở tab
    "📊 Báo Cáo" (cột Tổng CV/Đã Nghiệm Thu/Đang Thực Hiện/Chưa Bắt Đầu) giờ
    **bấm được trực tiếp vào từng số liệu** — mở modal liệt kê ĐÚNG các công
    việc thuộc nhóm vừa bấm (tên việc, trạng thái, người thực hiện, hạn), không
    cần mở "Xem/Lập Danh Mục Đầu Tư" đầy đủ chỉ để xem nhanh 1 nhóm công việc
    của 1 hồ sơ.
  - **Đợt vá theo QA test (11/2026)** — 10 mục đã xác nhận triển khai trên
    cả 3 phần (hồ sơ Sửa Chữa/Danh Mục Đầu Tư/Quản Lý Công Việc), 2 mục
    (đảo bước phê duyệt Danh Mục Đầu Tư + bổ sung kiểm quyền sửa Danh Mục
    Đầu Tư cho vai trò "ntcv") **tạm hoãn chờ xác nhận PM, CHƯA triển khai**:
    - **Hồ sơ Sửa Chữa**: tạo đề xuất cho tải lên **nhiều** file đính kèm
      cùng lúc (cap 10 file, mirror pattern Tệp Đính Kèm Danh Mục Đầu Tư ở
      trên); thêm nút **"Hủy"** đề xuất (đổi trạng thái CANCELLED, KHÔNG
      xóa vật lý — chặn hủy nếu hồ sơ còn công việc Thực hiện/Nghiệm thu
      dở dang); thêm **"Sửa"** đề xuất đã tạo (Tiêu đề/Ngân sách/Mô tả/
      thêm file — chặn sửa riêng Tiêu đề/Ngân sách nếu hồ sơ đã có công
      việc triển khai, tránh đổi ngân sách giữa chừng); thêm nút **tải**
      file đính kèm đề xuất (quyền tải đã có sẵn ở server từ trước, chỉ
      thiếu nút bấm).
    - **Danh Mục Đầu Tư**: ô gợi ý khi gõ tìm người phụ trách thu hẹp
      chiều cao dropdown (tránh che mất bảng); thêm nút **tải** file đính
      kèm trực tiếp từ bảng (trước đây chỉ xem được).
    - **Quản Lý Công Việc**: modal "Thêm Công Việc" **kéo-thả** di chuyển
      tự do được trên màn hình; thêm nút **"🗑️ Xoá"** cho công việc đang
      "Chưa bắt đầu" — chỉ xóa được khi CHÍNH công việc đó VÀ TOÀN BỘ
      nhánh con đều còn "Chưa bắt đầu" (có bất kỳ việc con đã bắt đầu/
      nghiệm thu nào cũng chặn xóa cả nhánh); thêm nút **"💰"** trên mỗi
      dòng, mở modal hiển thị **"Giá trị đầu tư"** (chỉ xem — tự động =
      tổng Danh Mục Đầu Tư đã duyệt của cả hồ sơ, KHÔNG nhập tay/KHÔNG
      lưu riêng) và cho điền **"Giá trị hợp đồng"** (số tiền) + đính kèm
      tối đa 10 tệp hợp đồng — toàn quyền quản lý hồ sơ HOẶC đúng người
      phụ trách công việc đó đều điền được, KHÔNG bị khóa theo trạng thái
      công việc (giá trị hợp đồng thật thường chỉ biết được sau khi
      nghiệm thu xong, khác hẳn các field khác bị khóa sau "Đã nghiệm
      thu"). Mẫu Excel Nhập/Xuất Quản Lý Công Việc thêm cột "Giá Trị Hợp
      Đồng" (nhập được, mặc định 0 nếu bỏ trống); "Giá Trị Đầu Tư" chỉ có
      ở Xuất (không có ở mẫu/nhập vì là field tự động).
      **(Cập nhật 11/2026, đã thay đổi so với đoạn trên)**: "Giá Trị Đầu Tư"
      giờ là 1 CỘT RIÊNG ngay trong bảng "Thực hiện" (không còn trong modal
      "💰"), tự động lấy ĐÚNG Chi Phí của hạng mục Danh Mục Đầu Tư sinh ra
      ĐÚNG công việc đó (không phải tổng cả hồ sơ như trước) khi công việc
      có liên kết. **Công việc tạo tay/không liên kết** (phản hồi người
      dùng "cần nhập được giá trị đầu tư ở mục thực hiện này" khi không có
      link): cột này tự hiện lại số **"Giá Trị Hợp Đồng"** đã nhập qua nút
      "💰" (kèm nhãn nhỏ "nhập tay qua 💰" để phân biệt với số tự động) thay
      vì để trống — vẫn phải bấm "💰" để nhập/sửa, cột chỉ hiển thị lại,
      không gõ trực tiếp được.
      **(Cập nhật lần 2, 11/2026, phản hồi người dùng kèm ảnh chụp "1 công
      việc có thể do nhiều nhà thầu cùng làm")**: modal "💰" giờ cho thêm/bớt
      NHIỀU "dòng nhà thầu" (nút "+ Thêm Nhà Thầu"), mỗi dòng có tên nhà thầu
      + Giá Trị Hợp Đồng + tối đa 10 tệp đính kèm RIÊNG, chân modal tự cộng
      dồn "Tổng cộng". Cột "Giá Trị Đầu Tư" trong bảng vẫn hiện ĐÚNG 1 số duy
      nhất (= tổng mọi nhà thầu), chỉ thêm nhãn "(X nhà thầu)" khi có từ 2
      nhà thầu trở lên để phân biệt. Hồ sơ cũ (nhập trước khi có tính năng
      này) mở lại modal tự dựng thành đúng 1 dòng nhà thầu, không mất dữ
      liệu đã nhập trước đó.
      **(Cập nhật lần 3, 11/2026, phản hồi người dùng "nếu giá trị đầu tư
      lớn hơn/thấp hơn giá trị hợp đồng có nên có cảnh báo mũi tên")**: công
      việc CÓ liên kết Danh Mục Đầu Tư VÀ đã nhập Giá Trị Hợp Đồng qua "💰" —
      cả cột bảng lẫn chân modal tự hiện thêm 1 cảnh báo mũi tên so Giá Trị
      Đầu Tư (dự toán) với Tổng Giá Trị Hợp Đồng (thực tế, tổng mọi nhà
      thầu): "▲ Vượt dự toán ..." (đỏ, hợp đồng CAO HƠN dự toán), "▼ Thấp
      hơn dự toán ..." (xanh, hợp đồng THẤP HƠN dự toán), hoặc "= Đúng dự
      toán" (bằng nhau) — kèm số tiền chênh lệch cụ thể. Cập nhật ngay khi
      gõ ở modal, không cần Lưu mới thấy. Công việc tạo tay (không liên kết)
      hoặc chưa nhập Giá Trị Hợp Đồng — không hiện cảnh báo (không có dự
      toán để so).
    - **Báo Cáo Tổng Quan**: bảng "📋 Tổng Quan Toàn Bộ Công Việc" (tab Báo
      Cáo) gom nhóm các dòng công việc theo mã hồ sơ, mặc định đóng — bấm
      vào dòng hồ sơ để xổ ra công việc con, có nút "Mở Hết"/"Đóng Hết" xổ/
      gập toàn bộ cùng lúc. Xuất Excel vẫn giữ dạng phẳng (mỗi công việc 1
      dòng, không gộp theo hồ sơ) để không phá cấu trúc báo cáo đang dùng.
    - **Email cảnh báo** (2 sự kiện mới, admin tự tắt/mở ở Quản Trị >
      Thông Báo Email Phê Duyệt > khối "🏬 Vận Hành"): gán phụ trách công
      việc (tạo mới hoặc sửa thêm người) → báo **người được gán mới**
      (không báo lại người đã có từ trước nếu chỉ sửa field khác); đổi
      trạng thái công việc ở 2 mốc "bắt đầu thực hiện" và "hoàn thành
      nghiệm thu" → báo **người khởi tạo hồ sơ**. Cả 2 trường hợp tự loại
      người thao tác khỏi người nhận, kèm link "🔗 Xem Chi Tiết" mở thẳng
      hồ sơ.
    - **Chưa triển khai, tạm hoãn chờ PM xác nhận**: đảo thứ tự 1 bước
      trong quy trình phê duyệt Danh Mục Đầu Tư, và bổ sung kiểm tra quyền
      sửa Danh Mục Đầu Tư riêng cho vai trò "ntcv" — cả 2 chưa chốt được
      phương án cụ thể, chưa có bất kỳ thay đổi code nào.

**"📋 Kiểm Soát Hàng Hóa" (Phase 1 MVP 11/2026, bổ sung Sửa/Nhập Excel/Ngưỡng
Tồn 11/2026, bổ sung Quét Mã Vạch Camera/Offline-First 11/2026, bổ sung Đối
Chiếu Kệ & Tồn Kho Hệ Thống 11/2026, bổ sung mã vạch thật (API v1.3) + thiết
kế lại 2 ô Mã Hàng/Mã Vạch 11/2026, THIẾT KẾ LẠI "Ghi Nhận Theo Lô" +
Sửa/Xóa/Bán Hết/Trừ + cảnh báo lệch Tồn Kho Hệ Thống theo nhóm mã hàng
11/2026 — ĐỦ cả 5 khối nghiệp vụ gốc)** — tab con
thứ 4 trong Vận Hành (cùng cấp Đơn Hàng/QLDA/Phê Duyệt Giá Bán Buôn). Mỗi
siêu thị tự ghi nhận số lượng hàng thực tế trên kệ hàng ngày + theo dõi hạn
sử dụng, dùng chung tài khoản đăng nhập hiện có (KHÔNG có đăng nhập riêng
cho siêu thị). Hoạt động được **cả khi mất mạng** (xem "Offline-first" dưới
đây). Danh mục Quầy Kệ + Ghi Nhận Trên Kệ (12/2026) đã tách sang bảng SQL
riêng, giảm khoá tranh chấp khi nhiều siêu thị ghi nhận đồng thời (CÙNG lý do
đã nêu ở mục "Kiến trúc tóm tắt" đầu tài liệu) — không đổi gì về cách dùng/
giao diện.

- **5 sub-tab**:
  - "📷 Ghi Nhận" — nhân viên quầy kệ gõ/chọn Quầy Kệ từ danh mục đã khai
    báo + nhập Tên Sản Phẩm/Số Lượng/Hạn Sử Dụng, cùng **1 ô "Nhận Diện Sản
    Phẩm" DUY NHẤT** (GỘP LẠI 12/2026, theo phản hồi người dùng kèm ảnh chụp
    thực tế: trước đó tách 2 ô "Mã Vạch"/"Mã Hàng (nội bộ)" độc lập + 1
    picker riêng khiến quét xong không rõ thông tin vào đúng ô nào — nay
    dùng ĐÚNG 1 ô + 1 nút 📷 Quét Mã, giống hệt cơ chế "💲 Kiểm Tra Giá" bên
    dưới):
    - **Gõ tay HOẶC bấm "📷 Quét Mã" quét bằng camera** (ưu tiên quét sẵn
      trên Android/Chrome, các trình duyệt khác tự tải thêm bộ quét khi bấm
      nút, chỉ cần camera + HTTPS) — giá trị vừa quét/gõ tự so khớp lần
      lượt: Mã Vạch (kể cả mã vạch PHỤ, 1 mặt hàng có thể đăng ký nhiều mã
      vạch), Mã Hàng nội bộ, hoặc 6 số cuối của 1 trong 2 mã trên (chỉ nhận
      khi khớp DUY NHẤT 1 mặt hàng) — khớp được thì tự điền Tên Sản Phẩm
      (hiện ghi chú "✅ Đã khớp..."). Cũng gõ được TÊN sản phẩm để tìm theo
      dropdown gợi ý (thay cho picker "🔎 Chọn Từ Tồn Kho Hệ Thống" cũ, nay
      gộp chung vào đúng ô này) — chọn 1 dòng gợi ý tự điền đủ cả Mã Hàng/Mã
      Vạch/Tên.
    - **Mã không khớp tồn kho hệ thống** (mã vạch mờ/sai, hoặc hàng MỚI/mã
      nội bộ tự đặt chưa có trong hệ thống đối tác) vẫn ghi nhận thủ công
      bình thường: hệ thống tự đoán mã vừa gõ nên tính là Mã Vạch hay Mã
      Hàng theo ĐỊNH DẠNG (dãy số dài ≥8 chữ số = Mã Vạch kiểu EAN/UPC, còn
      lại — có chữ cái hoặc ngắn hơn, VD "SP001" — = Mã Hàng nội bộ tự đặt),
      Tên Sản Phẩm vẫn gõ tay được bình thường.
    - Đối Chiếu (xem sub-tab "📊 Đối Chiếu" dưới) chỉ cần Mã Hàng không
      rỗng — không quan tâm điền bằng cách nào (gõ tay/chọn gợi ý/camera tự
      khớp đều tính). `shelfRecords` lưu CẢ 2 field `maHang` và `maVach`
      (phía sau, người dùng không còn thao tác trực tiếp vào 2 field này
      nữa), cả 2 đều optional, không field nào bắt buộc field kia, payload
      gửi server không đổi so với trước.
    - **Mất mạng vẫn bấm "💾 Lưu Ghi Nhận" được bình thường** — máy tự lưu
      tạm (hiện badge "🔌 Chưa đồng bộ" + dòng thông báo số bản ghi đang
      chờ), tự gửi lên lại ngay khi có mạng trở lại, không cần làm gì
      thêm, không mất dữ liệu đã nhập.
    - **"Ghi Nhận Theo Lô" (THIẾT KẾ LẠI 11/2026, theo yêu cầu người dùng —
      trước đó MỖI LẦN SCAN LÀ 1 DÒNG MỚI MÃI MÃI, không có cách sửa/xoá/
      biết hàng đã bán hết hay chưa)**: scan LẠI đúng cùng Quầy Kệ + Mã
      Hàng/Mã Vạch (khớp 1 trong 2) + Hạn Sử Dụng (kể cả cùng KHÔNG có hạn)
      của 1 dòng ĐANG theo dõi (Số Lượng > 0) sẽ **CẬP NHẬT (ghi đè) số
      lượng dòng đó**, KHÔNG cộng dồn — VD sáng scan 9, trưa kiểm lại còn
      2 thì scan lại nhập 2 sẽ tự sửa về 2. Hạn Sử Dụng KHÁC (hoặc 1 bên
      có/1 bên không hạn) luôn tạo **LÔ MỚI** (dòng riêng), không gộp nhầm
      2 lô khác đát. Route riêng `POST /api/shelf-stock/records/upsert`
      (khác hẳn `POST /api/create/shelfRecords` cũ — route cũ vẫn giữ
      nguyên, CHỈ dùng cho hàng đợi đồng bộ offline ở trên, luôn tạo dòng
      mới vì phụ thuộc cơ chế chống trùng theo `clientRecordId`).
    - **Cảnh báo SL tăng khi scan lại ĐÚNG lô (MỚI 11/2026)**: nếu scan lại
      khớp 1 lô ĐANG theo dõi mà Số Lượng vừa nhập **CAO HƠN** Số Lượng lần
      ghi nhận trước của đúng lô đó (bình thường chỉ giảm dần do bán hàng),
      hệ thống hỏi lại trước khi lưu: *"Số lượng vừa nhập cao hơn lần ghi
      nhận trước của lô cùng Hạn Sử Dụng này. Nếu đây là lô hàng MỚI (hạn
      sử dụng khác), vui lòng Hủy rồi kiểm tra lại đúng Hạn Sử Dụng..."* —
      phòng đúng lỗi hay gặp: nhập lô mới thật nhưng gõ/giữ nhầm Hạn Sử
      Dụng của lô CŨ, khiến 2 lô khác nhau bị gộp nhầm vào 1 dòng. Bấm
      "Hủy" thì KHÔNG lưu gì (SL giữ nguyên như trước khi scan, tự sửa lại
      Hạn Sử Dụng rồi scan lại); bấm "OK/Xác Nhận" mới thực sự lưu. SL
      giảm hoặc giữ nguyên (trường hợp thường gặp) thì lưu luôn, không hỏi
      gì. Chỉ áp dụng cho form scan/lưu chính này — nút tắt "💾 Cập Nhật" ở
      cột Thao Tác (mục ngay dưới) KHÔNG hỏi lại (người dùng đã chủ động
      chọn đúng 1 dòng cụ thể để sửa, không phải khớp ẩn).
    - **Sửa/Xóa/Bán Hết/Cập Nhật (MỚI 11/2026)** — mỗi dòng ở bảng "Ghi
      Nhận Gần Đây" (tab này) và bảng "⏰ Hạn Sử Dụng" đều có cột "Thao
      Tác": **"✏️ Sửa"** (đổi Số Lượng/Hạn Sử Dụng/Ghi Chú ngay tại dòng),
      **"🗑️ Xóa"** (xoá **VĨNH VIỄN**, KHÔNG qua Thùng Rác — không khôi
      phục lại được, chỉ ghi 1 dòng Nhật Ký Hệ Thống), ô **"SL hiện tại" +
      nút "💾 Cập Nhật"** (phiên bản tắt nhanh 1 ô của "✏️ Sửa" — gõ đúng
      số lượng vừa đếm lại trên kệ, SET THẲNG về số đó, giống như quét lại
      đúng lô này với số lượng mới, KHÔNG phải trừ số đã bán), và
      **"✅ Bán Hết"** (đưa thẳng Số Lượng về 0). Số Lượng = 0 nghĩa là
      "**dừng theo dõi lô này**" (ẩn khỏi "⏰ Hạn Sử Dụng" mặc định, vẫn
      giữ lại dòng để tra lịch sử — không xoá) — lần nhập lô mới sau (dù
      cùng Quầy Kệ/Mã Hàng) LUÔN tạo dòng MỚI tinh, KHÔNG "hồi sinh" lại
      dòng đã về 0 (tránh gộp nhầm 2 đợt nhập hàng khác thời điểm vào
      chung 1 dòng). Thao tác này dùng quyền **"🗄️ Quản Lý Danh Mục Quầy
      Kệ"** (`shelfLocationManage`, thường chỉ Cửa hàng trưởng/Tổ trưởng)
      — CAO HƠN quyền ghi nhận/scan mới (`shelfRecordCreate`, nhân viên
      quét kệ bình thường ai cũng có), để tránh 1 nhân viên bất kỳ sửa/xoá
      vĩnh viễn ghi nhận do người khác tạo trong cùng siêu thị.
  - "🗄️ Quầy Kệ" — Cửa hàng trưởng/Tổ trưởng khai báo danh mục quầy kệ của
    ĐÚNG siêu thị mình: Thêm tay, **Sửa** (tên/ngành hàng/trạng thái — mã
    quầy kệ và siêu thị không đổi được sau khi tạo), **Ngừng dùng** (ẩn
    khỏi danh sách chọn ở "Ghi Nhận", KHÔNG xoá lịch sử đã ghi nhận), và
    **Nhập/Xuất Excel** (tải mẫu → điền → xem trước → chỉ dòng "Mới" được
    thêm, dòng trùng mã trong siêu thị bị bỏ qua).
    **Nhập NHIỀU siêu thị trong 1 lần (12/2026)** — dành cho người có quyền
    **"🔑 Được Chọn Siêu Thị Bất Kỳ"** (`shelfAnyStoreAccess`, admin luôn
    có): mẫu Excel có thêm cột **"Siêu Thị"** — điền đúng tên siêu thị cho
    từng dòng để 1 file gồm quầy kệ của NHIỀU siêu thị khác nhau, không
    cần đổi picker "📍 Chọn Siêu Thị Để Thao Tác" rồi nhập lại từng siêu
    thị một; để trống ô này ở 1 dòng thì dòng đó vẫn dùng đúng siêu thị
    đang chọn ở picker như trước. Bảng xem trước thêm cột "Siêu Thị" tương
    ứng, dòng tên siêu thị gõ sai/không khớp danh mục bị đánh dấu "⛔ Siêu
    thị không hợp lệ" và KHÔNG được thêm (không tự đoán/tự sửa tên). Người
    KHÔNG có quyền `shelfAnyStoreAccess`/admin thì mẫu Excel KHÔNG có cột
    này, hành vi 1-siêu-thị giữ nguyên như trước.
  - "⏰ Hạn Sử Dụng" — mặc định CHỈ hiện các lô ĐANG theo dõi (Số Lượng > 0,
    có khai Hạn Sử Dụng), tự chia 3 nhóm Đã hết hạn/Cận hạn ≤7 ngày/Còn
    hạn — tick checkbox **"Hiện cả dòng đã bán hết (ngừng theo dõi)"** để
    xem lại cả các lô đã về 0 (phục vụ tra lịch sử, không tính vào 3 nhóm
    hạn trên). Mỗi dòng cũng có cột "Thao Tác" (Sửa/Xóa/Bán Hết/Cập Nhật)
    y hệt tab "📷 Ghi Nhận".
    - **Cột "Tồn Kho Hệ Thống" (MỚI 11/2026, gộp theo NHÓM mã hàng, không
      so riêng từng dòng lô)**: so **TỔNG** Số Lượng đang theo dõi của
      TẤT CẢ lô cùng 1 mã hàng (cộng dồn mọi Hạn Sử Dụng khác nhau — 1 mã
      hàng có thể có nhiều lô do nhập nhiều đợt khác đát) với tồn kho THẬT
      từ API đối tác (cần siêu thị đã cấu hình "Mã Điểm", xem mục dưới) —
      tô 🔴 **đỏ** khi tồn hệ thống thấp hơn tổng theo dõi quá 10% (dấu
      hiệu quên ghi nhận bớt hàng đã bán ở 1 lô khác), 🟡 **vàng** khi lệch
      trong khoảng 10%, không tô khi an toàn, "—" khi mã hàng chưa khớp
      được dữ liệu API (chưa cấu hình/API không có mã này). **KHÔNG liên
      quan/không đổi gì cách tính "Tồn Hôm Nay" của "🔔 Ngưỡng Tồn"** (mục
      dưới) — 2 cơ chế cảnh báo tồn HOÀN TOÀN TÁCH BẠCH theo đúng yêu cầu
      người dùng.
  - "🔔 Ngưỡng Tồn" (MỚI, THIẾT KẾ LẠI 11/2026) — Cửa hàng trưởng/Tổ trưởng
    tự khai báo ngưỡng tồn tối thiểu của ĐÚNG siêu thị mình, qua form nhập
    tay hoặc **Nhập Excel** (⬆️ Nhập Excel / ⬇️ Tải Mẫu Excel, cùng khuôn
    Quầy Kệ — siêu thị tự upload, KHÔNG phải màn quản trị):
    - **3 ô nhận diện tuỳ chọn, điền ÍT NHẤT 1 trong 3**: "Mã Hàng (nội
      bộ)", "Mã Vạch", "Ngành Hàng" — không ép chọn "Phạm Vi" như trước
      nữa. Mã Hàng/Mã Vạch/Ngành Hàng KHÔNG đổi được sau khi tạo (chỉ sửa
      được Ngưỡng Tối Thiểu/Người Nhận Thêm/Trạng Thái).
    - **Màu trạng thái theo từng ô đã điền, độc lập** (THIẾT KẾ LẠI LẦN 2,
      11/2026): điền 1 ô thì chỉ 1 điều kiện, điền nhiều ô (VD cả Mã Hàng
      lẫn Ngành Hàng) thì CẢ 2 điều kiện đều được tính riêng, dòng tương
      ứng trên bảng web và trong file Excel báo cáo tự tô: 🔴 **Đỏ** (tồn
      hôm nay ĐÃ DƯỚI ngưỡng tối thiểu), 🟡 **Vàng** (tồn hôm nay còn CHƯA
      ĐẾN 10% nữa là chạm ngưỡng — tức `ngưỡng ≤ tồn < ngưỡng × 1.1`), 🟢
      **không tô** (an toàn, còn ≥10% đệm). Bảng "🔔 Ngưỡng Tồn" trên web có
      thêm cột "Tồn Hôm Nay" hiện ngay số liệu + màu này mà KHÔNG cần đợi
      báo cáo email, tính TỔNG số lượng các "Ghi Nhận Trên Kệ" tạo trong
      ngày cùng siêu thị khớp điều kiện (Ngành Hàng tra qua quầy kệ; Mã
      Hàng/Mã Vạch so khớp trực tiếp, khớp 1 trong 2 là đủ). **Đây tính
      trên dữ liệu "Ghi Nhận Trên Kệ" đã có, CHƯA phải tồn kho hệ thống
      thật.**
    - **Báo cáo tổng hợp định kỳ, gửi theo lịch TỰ CHỌN** (THIẾT KẾ LẠI LẦN
      2, 11/2026 — thay hẳn mô hình cũ "1 email/điều kiện vi phạm, chạy
      mỗi 24h cố định"): mỗi người nhận chỉ nhận **ĐÚNG 1 email/lượt gửi**,
      đính kèm **file Excel** liệt kê TOÀN BỘ ngưỡng trong phạm vi họ được
      xem (kể cả dòng an toàn, không chỉ dòng vi phạm), tô màu đỏ/vàng
      đúng quy tắc trên. Admin tự cấu hình **chu kỳ gửi** ở 🔑 Hệ Thống →
      ⚙️ Quản Trị → "⏰ Lịch Báo Cáo Ngưỡng Tồn": chọn **Hàng ngày / Hàng
      tuần / Hàng tháng** + giờ gửi cụ thể (0-23h); Hàng tuần thêm chọn
      Thứ, Hàng tháng thêm chọn Ngày trong tháng (1-28, tránh lỗi tháng
      thiếu ngày). Mặc định nếu chưa cấu hình: Hàng tuần, Thứ 2, **20:00**
      (VÁ LẦN 3, 11/2026 — đổi từ 07:00: số liệu "Tồn Hôm Nay" chỉ tính từ
      0h cùng ngày, gửi lúc 07:00 gần như chưa ai ghi nhận gì nên báo cáo
      sẽ sai lệch toàn đỏ; admin vẫn tự chọn giờ khác bất cứ lúc nào). Nội
      dung email + file Excel đều kèm 1 dòng chú thích ngắn nêu rõ phạm vi
      số liệu này. Lịch gửi **tự "bắt kịp"** nếu server restart/ngừng đúng
      lúc gần giờ cấu hình hoặc cả ngày đó (không bỏ lỡ cả kỳ như trước),
      và **tự thử lại** ở lần kiểm kế tiếp nếu lần gửi trước đó thất bại
      thật (SMTP lỗi) — chỉ coi "đã gửi xong kỳ" khi có ít nhất 1 người
      nhận được thật. **Chỉ áp dụng cho báo cáo Ngưỡng Tồn này** — 9 job
      nhắc hạn khác của hệ thống (hạn hợp đồng, hạn giấy phép...) vẫn giữ
      nguyên "mỗi 24h kể từ lúc server khởi động" như trước, không đổi.
    - **Người nhận cảnh báo — 4 tầng, KHÔNG còn gõ email tự do**:
      1. **Cửa hàng trưởng/Tổ trưởng** — tự động, mọi tài khoản đang có
         quyền "🗄️ Quản Lý Danh Mục Quầy Kệ" của ĐÚNG siêu thị đó.
      2. **Quản lý vùng** — tự động, mọi tài khoản được gán xem đúng siêu
         thị đó qua quyền "👁️ Xem Báo Cáo Kiểm Soát Hàng Hóa".
      3. **Toàn hệ thống** — tự động, tài khoản bật "Tất Cả Siêu Thị" ở
         quyền trên.
      4. **Tự thêm thêm** — cửa hàng trưởng tự chọn thêm người qua ô tìm-
         chọn, CHỈ hiện nhân viên đang hoạt động của ĐÚNG siêu thị mình
         (server kiểm độc lập, không tin riêng bộ lọc phía trình duyệt —
         chặn hẳn việc tự thêm email ngoài hệ thống hoặc của siêu thị
         khác). Người CHỈ thuộc tầng này (không thuộc cả 3 tầng trên) chỉ
         thấy ĐÚNG ngưỡng họ được thêm vào trong báo cáo, không thấy toàn
         bộ siêu thị (VÁ LẦN 3, 11/2026 — bản trước mở rộng nhầm thành cả
         siêu thị).
      Mỗi người có thể tự tắt nhận email này riêng cho mình ở **Hồ Sơ Cá
      Nhân → "🔔 Thông Báo Email"** (xem mục ngay dưới) — mặc định hệ
      thống luôn gửi, ai không muốn nhận thì tự vào đó bỏ tick.
  - "📊 Đối Chiếu" (MỚI, 11/2026) — so khớp tồn kho hệ thống (API BRGMART,
    đồng bộ nền theo chu kỳ admin tự cấu hình — mặc định 20 phút, xem mục
    "Cấu hình kết nối API BRGMART" bên dưới) với tổng số lượng ghi nhận HÔM NAY có Mã Hàng
    (xem sub-tab Ghi Nhận — gõ tay/picker/camera tự khớp đều tính, chỉ cần
    ô "Mã Hàng" không rỗng), theo đúng mã hàng — hiện badge Khớp/Lệch (+/-)
    cho từng mã hàng + dòng "cập nhật lúc"
    (theo đúng độ trễ 15 phút của API nguồn). CHỈ XEM, mở cho mọi người có
    quyền vào tab. Nếu siêu thị chưa cấu hình "Mã Điểm" hoặc hệ thống chưa
    cấu hình kết nối API, màn này báo lỗi rõ ràng thay vì hiện trống/lỗi vỡ
    giao diện.
  - **Cột "Trên Kệ Quá Khứ" (MỚI, 11/2026, theo yêu cầu người dùng: "thêm
    cột trên kệ quá khứ để hiện các mã đã đưa lên kệ trước đây để theo dõi/
    báo cáo sau này, nếu chỉ hôm nay sẽ không hiện kệ đã scan trước")**:
    trước đây bảng Đối Chiếu CHỈ hiện mã hàng đã scan lên kệ HÔM NAY — mã
    chỉ scan trong quá khứ (chưa scan lại hôm nay) hoàn toàn không có dòng
    nào, mất dấu theo dõi. Nay bảng hiện CẢ các mã đã TỪNG scan (hôm nay
    hoặc trước đây), với 1 cột mới "Trên Kệ Quá Khứ" = tổng số lượng ghi
    nhận KHÔNG phải hôm nay của cùng mã hàng — CHỈ để xem/theo dõi, KHÔNG
    tính vào cột "Kết Quả" (Khớp/Lệch vẫn CHỈ so "Trên Kệ Hôm Nay" vs "Tồn
    Kho Hệ Thống" như trước, không gộp thêm Quá Khứ).
  - **Vá lỗi "Cập Nhật" số lượng không tính vào "Hôm Nay" (11/2026, theo báo
    cáo người dùng kèm ảnh)**: trước đây bấm "✏️ Sửa"/"💾 Cập Nhật"/"✅ Bán
    Hết" ở sub-tab "⏰ Hạn Sử Dụng" để chỉnh lại số lượng chỉ đổi đúng con số,
    KHÔNG tính là "vừa kiểm lại hôm nay" — dòng đó vẫn bị Đối Chiếu coi là
    "Trên Kệ Quá Khứ" dù vừa cập nhật xong. Nay cả 3 nút trên đều tính là
    "vừa kiểm/đếm lại lô này" — Đối Chiếu đưa đúng vào "Trên Kệ Hôm Nay" ngay
    lập tức. Sub-tab "⏰ Hạn Sử Dụng" cũng hiện thêm badge ngay trên từng dòng:
    🟢 "Đã kiểm hôm nay" hoặc 🕗 "Lần cuối: [ngày]" — biết ngay dòng nào mới,
    dòng nào cũ mà không cần mở sang tab Đối Chiếu.
  - **Vá lỗi lộ dữ liệu chéo siêu thị ở 4 tab thao tác hằng ngày (11/2026,
    theo báo cáo người dùng: "vào siêu thị nào chỉ nên thấy đúng siêu thị đó,
    hiện tại đổi siêu thị vẫn còn thấy thông tin siêu thị cũ")**: 4 sub-tab
    "📷 Ghi Nhận"/"🗄️ Quầy Kệ"/"⏰ Hạn Sử Dụng"/"🔔 Ngưỡng Tồn" trước đây lấy
    thẳng dữ liệu đã tải về mà không lọc lại theo đúng siêu thị đang đứng —
    tài khoản nào có thêm quyền "👁️ Xem Báo Cáo Kiểm Soát Hàng Hóa" (nhiều
    siêu thị) hoặc là Quản Trị Viên sẽ vô tình thấy LẪN dữ liệu (ô chọn Quầy
    Kệ, danh sách ghi nhận gần nhất, danh mục Quầy Kệ, bảng Hạn Sử Dụng, bảng
    Ngưỡng Tồn) của TẤT CẢ siêu thị mình được xem, dù tiêu đề vẫn ghi đúng
    tên 1 siêu thị. Nay cả 4 tab này CHỈ hiện đúng siêu thị đang đăng nhập
    (`currentUser.dept`) — khớp đúng nguyên tắc server đã áp dụng khi GHI
    (chỉnh sửa Quầy Kệ/Ngưỡng Tồn vốn đã chỉ cho đúng siêu thị mình từ
    trước). Tab "📊 Đối Chiếu" và "📑 Báo Cáo" KHÔNG bị ảnh hưởng — 2 tab đó
    vẫn CỐ Ý cho xem nhiều siêu thị theo đúng quyền báo cáo như thiết kế ban
    đầu.
  - **Tự động cập nhật ngay khi mở tab, không chờ đủ chu kỳ (MỚI, 11/2026,
    theo yêu cầu người dùng "phải tự động, không phải bấm mới ra")**: mỗi
    lần mở "📊 Đối Chiếu", hệ thống TỰ kiểm tra "đã tới chu kỳ đồng bộ
    (mặc định 20 phút) kể từ lần gần nhất chưa" — nếu ĐÃ tới, tự đồng bộ
    ngay lúc đó (không cần bấm "🔄 Đồng Bộ Ngay" ở màn admin, và không phải
    đợi tick nền tiếp theo mới "để ý" ra là đã tới chu kỳ); nếu CHƯA tới thì
    vẫn hiện số liệu đã đồng bộ gần nhất như trước, không gọi thêm ra đối
    tác (tổng số lần gọi API đối tác không đổi so với trước, chỉ đổi THỜI
    ĐIỂM kiểm tra — từ "chờ tick nền" sang "ngay khi có người xem"). Nhiều
    người cùng mở Đối Chiếu đúng lúc vừa tới chu kỳ cũng chỉ có ĐÚNG 1 lượt
    gọi thật ra đối tác (có khoá chống trùng), không bị dội thêm.
  - **Header "📍 Đang đối chiếu Siêu Thị: ... — Mã Điểm: ..." (MỚI, 11/2026)**:
    ngay phía trên bảng Đối Chiếu, luôn hiện rõ ĐANG lấy dữ liệu đối tác
    theo đúng Siêu Thị + Mã Điểm nào (server tự tra theo tài khoản đăng
    nhập, không tin client) — nghi ngờ dữ liệu đối chiếu sai thì so lại
    ngay giá trị Mã Điểm ở đây với cột "Mã Điểm" cấu hình ở Danh Mục Siêu
    Thị (mục ngay dưới). Siêu thị chưa cấu hình Mã Điểm thì header chuyển
    đỏ, nêu rõ tên siêu thị đang thiếu cấu hình.
  - **"📑 Báo Cáo" (MỚI, 11/2026, theo yêu cầu người dùng: "thêm 1 mục báo
    cáo để các siêu thị tự báo cáo danh sách những mặt hàng đã được đưa lên
    kệ")**: liệt kê TỪNG ghi nhận trên kệ (không gộp theo mã hàng như "📊
    Đối Chiếu") — Mã Hàng, Tên Hàng, Quầy Kệ, Số Lượng, Trạng Thái (🟢 Đang
    theo dõi / ⚪ Đã bán hết), Hạn Sử Dụng, Tồn Kho Hệ Thống, Người Ghi
    Nhận, Cập Nhật Lúc. Có nút "📥 Xuất Excel".
    - **Phạm vi xem TỰ ĐỘNG theo đúng quyền đang có — 1 bảng DUY NHẤT, tự
      "nở" thay vì 2 màn riêng**: nhân viên siêu thị bình thường chỉ xem
      được đúng siêu thị mình (không có bộ lọc/cột "Siêu Thị"); người có
      quyền "👁️ Xem Báo Cáo Kiểm Soát Hàng Hóa" (Quản lý vùng/Ban điều
      hành, cùng quyền `shelfReportView` đã dùng cho Đối Chiếu/Ngưỡng Tồn)
      thấy NHIỀU/TẤT CẢ siêu thị cùng lúc — bảng tự thêm cột "Siêu Thị" +
      ô chọn lọc riêng từng siêu thị — đây chính là "báo cáo tổng hợp" cho
      người quản lý.
    - **Cột "Tồn Kho Hệ Thống" chỉ có số liệu cho ĐÚNG siêu thị của người
      đang đăng nhập** — dòng của siêu thị KHÁC (khi xem báo cáo tổng hợp)
      hiện "—" (không gọi thêm API cho từng siêu thị, giữ màn tải nhanh;
      cần xem đủ số liệu 1 siêu thị cụ thể thì vào "📊 Đối Chiếu" của đúng
      siêu thị đó).
    - **Cũng xem được từ "📊 Báo Cáo" (module Báo Cáo chung)**: mục "📋
      Kiểm Soát Hàng Hóa" ở đó (gác cùng quyền) hiện đủ các trường trên
      (nhãn tiếng Việt đã thêm riêng cho mã hàng/tên hàng/quầy kệ...),
      dành cho người chỉ cần xem báo cáo mà không cần vào hẳn tab Kiểm
      Soát Hàng Hóa.
  - **"📊 Báo Cáo Đối Chiếu" — đặt lịch gửi email, thêm 1 kênh nhận thông tin
    ngoài xem trên app (MỚI, 11/2026, theo yêu cầu người dùng)**: cùng
    khuôn email tổng hợp của "🔔 Ngưỡng Tồn" ở trên nhưng **lịch gửi TÁCH
    RIÊNG hoàn toàn**, không lẫn vào lịch Ngưỡng Tồn:
    - **Nội dung email CHỈ gồm các mã hàng "Lệch"** (badge Khớp/Lệch khác
      0) — không liệt kê mã hàng đang khớp đúng, tránh email dài không cần
      thiết. Đính kèm file Excel liệt kê chi tiết các dòng Lệch đó, kèm 1
      dòng chú thích phạm vi số liệu (giống Ngưỡng Tồn).
    - **Lịch gửi riêng**: Hệ Thống → ⚙️ Quản Trị → "📊 Báo Cáo Đối Chiếu" —
      admin chọn **Hàng ngày / Hàng tuần / Hàng tháng** + giờ gửi, hoàn
      toàn độc lập với "⏰ Lịch Báo Cáo Ngưỡng Tồn" (2 form riêng, 2 lịch
      riêng). Cùng cơ chế tự "bắt kịp" nếu server restart lỡ đúng giờ gửi
      và tự thử lại khi SMTP lỗi như Ngưỡng Tồn.
    - **Người nhận — cùng khuôn "4 tầng" như Ngưỡng Tồn** (Cửa hàng
      trưởng/Tổ trưởng theo "🗄️ Quản Lý Danh Mục Quầy Kệ" + Quản lý vùng/
      Toàn hệ thống theo "👁️ Xem Báo Cáo Kiểm Soát Hàng Hóa" + tự thêm
      thêm người của ĐÚNG siêu thị mình) — ô "✉️ Người Nhận Email Báo Cáo
      Lệch" tự thêm nằm ngay trong màn "📊 Đối Chiếu", chỉ hiện cho người
      có quyền "🗄️ Quản Lý Danh Mục Quầy Kệ" (Cửa hàng trưởng/Tổ trưởng).
      Dùng CHUNG công tắc tắt nhận email ở Hồ Sơ Cá Nhân → "🔔 Thông Báo
      Email" như Ngưỡng Tồn.
  - **"👥 Người Nhận Tự Thêm" — admin theo dõi + gỡ TOÀN HỆ THỐNG (MỚI,
    11/2026, người dùng phát hiện khi xem demo Đối Chiếu: "mỗi siêu thị tự
    thêm này thì sau này admin control của gì, muốn gỡ họ ra của gì
    nhỉ?")**: Hệ Thống → ⚙️ Quản Trị → "📊 Báo Cáo Đối Chiếu" (cùng màn lịch
    gửi ở trên), cuộn xuống khối "👥 Người Nhận Tự Thêm — Toàn Hệ Thống" —
    gộp CHUNG 1 bảng cả người tự thêm của Đối Chiếu (ô "✉️ Người Nhận Email
    Báo Cáo Lệch") lẫn Ngưỡng Tồn (cột "Người Nhận Thêm" khi tạo/sửa từng
    ngưỡng), admin xem được TẤT CẢ siêu thị, không cần đăng nhập thay cửa
    hàng trưởng. Mỗi dòng tự hiện tình trạng SỐNG theo tài khoản hiện tại:
    "✓ Hợp Lệ" (còn hoạt động, đúng siêu thị), "⚠️ Tài Khoản Đã Khoá/Nghỉ
    Việc" (tài khoản bị khoá — vẫn đang âm thầm nhận email), "🔁 Đã Chuyển
    Siêu Thị Khác" (còn hoạt động nhưng đã đổi sang siêu thị khác), "❌ Tài
    Khoản Không Tồn Tại" (trường hợp hiếm, dữ liệu cũ trước khi có cơ chế
    tự dọn dẹp bên dưới). Lọc theo siêu thị/nguồn báo cáo/tên-tài khoản,
    hoặc tick "Chỉ hiện cần chú ý (⚠️)" để chỉ xem các dòng không hợp lệ.
    Bấm "🗑️ Gỡ" ở từng dòng để gỡ ngay người đó khỏi ĐÚNG danh sách tương
    ứng (không ảnh hưởng người khác cùng siêu thị/cùng dòng ngưỡng).
  - **Tự động dọn dẹp khi đổi tên/xoá tài khoản (lớp bảo vệ nền, MỚI,
    11/2026)**: đi kèm màn trên — khi admin đổi tên đăng nhập hoặc xoá vĩnh
    viễn 1 tài khoản (Nhân Sự → Phân Quyền → Danh Sách Người Dùng), hệ
    thống TỰ ĐỘNG cập nhật/gỡ đúng người đó khỏi cả 2 danh sách "tự thêm"
    trên (đổi tên giữ nguyên trong danh sách với tên mới; xoá vĩnh viễn thì
    gỡ hẳn) — không cần admin tự vào màn "👥 Người Nhận Tự Thêm" dọn tay
    cho 2 trường hợp này. Khoá tài khoản (không xoá) và chuyển siêu thị
    KHÔNG tự động gỡ (2 việc này không chắc là vĩnh viễn/có thể là nghiệp
    vụ bình thường) — admin chủ động xem + gỡ ở màn trên nếu cần.
  - **Ô lọc "tìm-kiếm-gõ-chọn", gợi ý THẬT từ dữ liệu (MỚI, 11/2026, theo
    yêu cầu người dùng kèm ảnh chụp "⏰ Hạn Sử Dụng": "nếu mà nó có thông
    tin trường bên dưới thì nó như là kiểu lọc có thông tin ấy... Tìm kiếm
    là gợi ý")**: các ô lọc trước đây gõ-chữ-tự-do (không biết nên gõ gì)
    nay gõ vài ký tự (có/không dấu đều được) sẽ hiện gợi ý ĐÚNG các giá trị
    THẬT đang có trong dữ liệu, bấm chọn 1 gợi ý là lọc ngay — cùng cơ chế
    đã dùng cho ô "Ngành Hàng" ở "🗄️ Quầy Kệ" từ trước.
    - "📷 Ghi Nhận" + "⏰ Hạn Sử Dụng": 5 ô lọc sẵn có (Quầy Kệ/Mã Hàng/Mã
      Vạch/Tên Sản Phẩm/Người Cập Nhật Gần Nhất) chuyển sang gợi ý thật.
    - "🔔 Ngưỡng Tồn", "📊 Đối Chiếu", "📑 Báo Cáo": 3 màn này TRƯỚC ĐÂY
      CHƯA CÓ panel lọc nào — xây MỚI hoàn toàn (Ngưỡng Tồn: Mã Hàng/Mã
      Vạch/Ngành Hàng/Trạng Thái; Đối Chiếu: Mã Hàng/Tên Hàng/Kết Quả; Báo
      Cáo: Mã Hàng/Tên Hàng/Quầy Kệ/Người Ghi Nhận/Trạng Thái — panel lọc
      theo-từng-trường này ĐỘC LẬP với bộ lọc "Siêu Thị" đã có sẵn ở Báo
      Cáo, dùng được song song).
- **Cấu hình "Mã Điểm" (bắt buộc để dùng Đối Chiếu, MỚI 11/2026)**: Hệ
  Thống → Quản Trị → 🗂️ Quản Lý Danh Mục → 🏬 Quản Lý Danh Mục Siêu Thị —
  admin tự nhập tay ô "Mã Điểm API Tồn Kho" cho từng siêu thị (mã do bên
  BRGMART cấp, KHÔNG tự động đoán/khớp). Siêu thị chưa cấu hình ô này thì
  sub-tab "📊 Đối Chiếu" + picker "🔎 Chọn Từ Tồn Kho Hệ Thống" tự ẩn/báo lỗi
  rõ, các sub-tab khác của Kiểm Soát Hàng Hóa không bị ảnh hưởng.
- **Cấu hình kết nối API BRGMART qua giao diện web (v28.61, gộp vào 1 màn
  cha ở v28.62)**: Hệ Thống → Quản Trị → "🔌 Cấu Hình API Đối Tác" → tab con
  "🧺 Tồn Kho — BRGMART" (tab con "📦 Đơn Hàng — dsmart16" nằm ngay cạnh — 2
  tích hợp hoàn toàn khác nhau, đừng nhầm: Đơn Hàng ĐẨY dữ liệu RA dsmart16,
  Tồn Kho LẤY dữ liệu VÀO từ BRGMART, chỉ gộp chung 1 màn cho gọn sidebar).
  Admin tự nhập Base URL + API Key (API Key write-only, mã hoá khi lưu,
  không xem lại được) + "Chu kỳ tự động (phút)" (MỚI 11/2026 — ĐÃ THAY chu kỳ
  cố định 20 phút hardcode trước đây, admin tự chỉnh ngay tại đây, cùng cách
  với "Chu kỳ tự động" của Đơn Hàng dsmart16 ở tab con cạnh bên — theo yêu
  cầu người dùng khi đối tác BRGMART báo tần suất gọi 2 phút/lần là quá
  nhiều), bấm "Lưu Cấu Hình API Tồn Kho" rồi "🔄 Đồng Bộ Ngay" để chạy thử
  ngay không cần đợi hết chu kỳ. Trước đây tính năng này CHỈ cấu hình được
  qua file `.env` trên server (`BRGMART_INVENTORY_API_BASE_URL`/
  `BRGMART_INVENTORY_API_KEY`) — cách cũ vẫn còn tác dụng làm "đường lùi" cho
  Base URL/API Key: nếu để TẮT ở màn này (hoặc chưa từng cấu hình), hệ thống
  tự rơi về đọc `.env` như trước, không cần đổi gì thêm cho các server đã
  triển khai theo cách cũ. Riêng "Chu kỳ tự động" chỉ cấu hình được qua màn
  này (nguồn `.env` không có khái niệm chu kỳ, luôn chạy theo tick nền cố
  định của server nếu còn dùng nguồn đó).
- **An toàn dữ liệu**: server luôn tự lấy siêu thị (`dept`) từ tài khoản
  đăng nhập, KHÔNG tin bất kỳ mã siêu thị nào client gửi lên — nhân viên 1
  siêu thị không thể ghi nhận/khai báo/sửa quầy kệ hay ngưỡng tồn cho siêu
  thị khác, kể cả khi cố ý sửa dữ liệu gửi lên. Tương tự, khi gọi tồn kho
  hệ thống, server tự tra "Mã Điểm" theo siêu thị của tài khoản đăng nhập —
  KHÔNG nhận mã này từ client, nên luôn thấy đúng tồn kho của chính siêu
  thị mình.
- **4 quyền** (Hệ Thống → Phân Quyền → mục "22. Vận Hành", không thêm quyền
  mới cho Ngưỡng Tồn/Đối Chiếu — Đối Chiếu dùng lại quyền vào tab, Ngưỡng
  Tồn dùng lại "🗄️ Quản Lý Danh Mục Quầy Kệ" vì cùng vai trò Cửa hàng
  trưởng/Tổ trưởng, ĐỒNG THỜI cũng chính là Tầng 1 người nhận cảnh báo
  Ngưỡng Tồn tự động — xem mục ngay trên): "📷 Ghi Nhận Trên Kệ" (ghi nhận),
  "🗄️ Quản Lý Danh Mục Quầy Kệ" (khai báo/sửa/nhập Excel quầy kệ + Ngưỡng
  Tồn, chỉ của siêu thị mình), "👁️ Xem Báo Cáo Kiểm Soát Hàng Hóa" — **nâng cấp
  12/2026** từ công tắc bật/tắt đơn giản (chỉ "tất cả hoặc chỉ 1 siêu thị")
  sang chọn đúng **danh sách siêu thị** (ô tìm-kiếm-gõ-chọn, cùng khuôn
  "🧾 Duyệt Nhập/Hủy Đơn Hàng Siêu Thị"): bật "Tất Cả Siêu Thị" = xem hết;
  tắt rồi chọn tay danh sách = chỉ xem đúng các siêu thị đó — cho phép
  **nhiều Quản lý vùng độc lập cùng lúc**, mỗi người được admin gán 1 danh
  sách siêu thị riêng không chồng lấn (VD vùng Bắc 3 siêu thị, vùng Nam 5
  siêu thị khác); không có quyền này (hoặc để trống danh sách) thì Báo Cáo
  tự lọc đúng 1 siêu thị của chính người đó. Và "🔑 Được Chọn Siêu Thị Bất
  Kỳ Để Thao Tác Kiểm Soát Hàng Hóa" (`shelfAnyStoreAccess`, 11/2026) — xem
  mục riêng ngay dưới.
- **"🔑 Được Chọn Siêu Thị Bất Kỳ" (`shelfAnyStoreAccess`, 11/2026)** — quyền
  ĐẶC BIỆT, theo yêu cầu người dùng "cho một cái phân quyền được phép chọn
  siêu thị... không cần phải phân quyền theo người dùng vào siêu thị nào
  mới vào kiểm tra kệ và lấy giá ở siêu thị đấy". KHÁC HẲN "👁️ Xem Báo Cáo
  Kiểm Soát Hàng Hóa" ở trên (quyền đó CHỈ cho XEM báo cáo nhiều siêu thị,
  không cho thao tác ghi/sửa): người có `shelfAnyStoreAccess` vào tab "📋
  Kiểm Soát Hàng Hóa" sẽ thấy ngay 1 khối cam **"📍 Chọn Siêu Thị Để Thao
  Tác"** NGAY TRÊN CÙNG (thay cho dòng "📍 Siêu Thị: ..." cố định của người
  thường) — chọn 1 siêu thị bất kỳ trong danh mục (`DB.stores`) → hệ thống
  hiện xác nhận xanh "Đang thao tác tại Siêu Thị: ..." → **mọi sub-tab bên
  dưới** (Ghi Nhận/Quầy Kệ/Hạn Sử Dụng/Ngưỡng Tồn/Đối Chiếu/Báo Cáo/Kiểm
  Tra Giá) tự áp dụng NGAY cho siêu thị vừa chọn, không cần đăng xuất/đổi
  tài khoản/đổi phân quyền theo từng siêu thị — đổi lại siêu thị khác bất
  cứ lúc nào ở đúng ô đó. Admin luôn có sẵn năng lực này (bypass mọi quyền
  chi tiết), không cần gán riêng.
  - Quyền này CHỈ đổi "siêu thị đang áp dụng" — vẫn cần có quyền hành động
    tương ứng (VD "📷 Ghi Nhận Trên Kệ"/"🗄️ Quản Lý Danh Mục Quầy Kệ") mới
    thực hiện được hành động cụ thể tại siêu thị đã chọn; tự nó không cấp
    thêm năng lực ghi/sửa nào.
  - An toàn: server xác thực lại NGHIÊM qua header `X-Shelf-Store-Override`
    ở mọi request liên quan — thiếu quyền mà vẫn cố gửi header này (sửa tay
    qua devtools...) bị chặn 403 rõ ràng; chọn siêu thị không có trong danh
    mục bị chặn 400. KHÔNG tin riêng việc ẩn/hiện ô chọn phía giao diện.
  - Chỉ nên gán cho RẤT ÍT người thật sự cần kiểm tra/xử lý hộ nhiều siêu
    thị (VD Ban điều hành đi kiểm tra đột xuất quầy kệ/giá bán của nhiều
    siêu thị) — không phải quyền phổ biến cho nhân viên siêu thị thường.
  - **Offline-first vẫn hoạt động khi đang chọn siêu thị khác (11/2026,
    theo phản hồi TRỰC TIẾP người dùng)**: hàng đợi "Lưu Ghi Nhận" lúc mất
    mạng CHỤP LẠI đúng siêu thị đang chọn tạm ngay lúc bấm Lưu, gắn kèm
    theo bản ghi offline đó — khi có mạng lại, hệ thống tự gửi lên lại
    ĐÚNG siêu thị đã chọn lúc đó (không phải siêu thị thật của tài khoản,
    và cũng không phải siêu thị đang chọn tạm ở thời điểm có mạng lại, nếu
    giữa chừng đã đổi sang siêu thị khác). Quyết định ban đầu (chặn hẳn lưu
    tạm trong tình huống này) bị người dùng phát hiện không đúng kỳ vọng —
    nay cho lưu tạm bình thường, server vẫn xác thực lại quyền/tính hợp lệ
    của siêu thị đó NGAY LÚC đồng bộ (không tin suông giá trị đã lưu) —
    mất quyền/siêu thị không còn hợp lệ giữa chừng thì bản ghi vẫn GIỮ
    NGUYÊN trong hàng đợi (không mất dữ liệu), không tự ý gán sang siêu thị
    khác. Trong màn hình, bản ghi đang chờ đồng bộ kiểu này hiện thêm dòng
    nhỏ "Sẽ đồng bộ về: &lt;tên siêu thị&gt;" để dễ đối chiếu.
- **Báo cáo**: 📊 Báo Cáo → ⚙️ Vận Hành → "📋 Kiểm Soát Hàng Hóa" — xuất Excel
  dùng nút có sẵn trong màn Báo Cáo.
- **Offline-first**: khi máy mất mạng, mỗi lượt "Lưu Ghi Nhận" lưu tạm trên
  chính máy đó (không gửi lên server được), gắn theo đúng siêu thị của tài
  khoản đang đăng nhập — đổi sang tài khoản siêu thị KHÁC trên CÙNG máy sẽ
  tự xoá sạch dữ liệu tạm của siêu thị trước, không hiện nhầm. Có mạng lại
  thì tự gửi lên lần lượt, không cần bấm nút nào; nếu 1 bản ghi vì lý do nào
  đó đã gửi thành công trước đó mà máy không biết (mất kết nối ngay lúc
  server vừa nhận xong), hệ thống tự nhận ra và KHÔNG tạo trùng.
- **Đã hoàn tất ĐỦ cả 5 khối nghiệp vụ gốc** của "Kiểm Soát Hàng Hóa" (Ghi
  Nhận/Quầy Kệ/Hạn Sử Dụng/Ngưỡng Tồn & Email/Đối Chiếu Tồn Kho Hệ Thống).
  Phần còn lại có thể làm thêm nếu cần (không bắt buộc): Nhập/Xuất Excel
  riêng cho cột "Mã Điểm" ở Danh Mục Siêu Thị (hiện chỉ nhập tay từng dòng).
- **Quét mã vạch trên điện thoại** (11/2026, đổi nhãn nút 11/2026 sau khi
  bổ sung mã vạch thật): nút **"📷 Quét Mã"** (icon + chữ, đúng chuẩn chung
  các nút khác trong app — trước đó chỉ có icon) cạnh ô "Mã Vạch" + 2 nút
  "Đóng"/"✏️ Nhập Tay" trong khung quét đều đủ lớn để bấm tay, có khung ngắm
  giữa hình để biết đưa mã vạch vào đâu, camera xin độ phân giải cao hơn và
  quét nhanh hơn trên các máy không hỗ trợ quét sẵn (Safari iOS).
- **Đối Chiếu/Chọn Từ Tồn Kho Hệ Thống cũng dùng được khi mất mạng** (11/2026):
  dữ liệu tồn kho hệ thống lấy lần gần nhất lúc còn mạng được lưu tạm trên
  máy — mất mạng vẫn xem được (có dòng "🔌 Offline — cập nhật lúc..." báo rõ
  không phải số mới nhất), không phải chờ có mạng mới dùng được 2 màn này.
- **"💲 Kiểm Tra Giá" (sub-tab thứ 6, 11/2026, theo yêu cầu người dùng "siêu
  thị có thể kt nhanh giá của mặt hàng")**: gõ tay hoặc bấm "📷 Quét Mã" quét
  Mã Hàng nội bộ HOẶC Mã Vạch (EAN-13) của 1 mặt hàng → bấm "💲 Kiểm Tra Giá"
  → (12/2026) tra TRONG BẢNG GIÁ ĐÃ ĐỒNG BỘ NGẦM TRÊN TRÌNH DUYỆT trước — có
  rồi thì hiện NGAY (nhãn "📦 Ngoại tuyến", hoạt động được cả lúc mất mạng);
  CHƯA có mới gọi TRỰC TIẾP API "Giá bán theo mã hàng" đối tác BRGMART (bản
  1.1, CÙNG đối tác/CÙNG Base URL/X-API-Key với API Tồn Kho đã cấu hình sẵn ở
  "🔌 Cấu Hình API Đối Tác" — **không cần cấu hình thêm gì ở hệ thống mình
  cả**, vì quyền gọi API này được BRGMART bật sẵn phía họ ngay trên CÙNG API
  Key đang dùng — nếu gọi bị lỗi 403 "chưa được cấp quyền gọi báo cáo này"
  thì liên hệ IT BRGMART xác nhận lại, không phải lỗi cấu hình ở hệ thống
  mình) → hiện ngay Tên Hàng + Giá Áp Dụng (tự chọn đúng giá khuyến mại nếu
  `coKhuyenMai=true`, kèm giá thường gạch ngang để đối chiếu) + thời điểm đối
  tác đồng bộ giá gần nhất. Sau khi xem xong, bấm "🔄 Quét Lại" để kiểm tiếp
  mã khác ngay (mở lại camera), hoặc "✖️ Hủy" để quay về form trống.
  - **Đồng bộ ngầm bảng giá offline (12/2026, theo yêu cầu người dùng "tự
    đồng bộ giá xuống trình duyệt khi vào tab Kiểm Soát/Kiểm Tra Giá, offline
    cả bảng giá, không hỏi gì cả")**: ngay khi vào bất kỳ sub-tab nào của
    "📋 Kiểm Soát Hàng Hóa" (không riêng Kiểm Tra Giá), hệ thống TỰ kéo bảng
    giá siêu thị mình về máy (IndexedDB trình duyệt), HOÀN TOÀN ÂM THẦM,
    KHÔNG hộp thoại xác nhận. Vì đối tác KHÔNG có API tải nguyên bảng giá
    (chỉ tra được từng mã/lần, khác hẳn API Tồn Kho có phân trang bulk), máy
    chủ tự "dựng bulk giả" bằng cách lặp qua từng mã hàng ĐÃ BIẾT của siêu
    thị đó (lấy từ dữ liệu Tồn Kho đã đồng bộ sẵn) rồi gọi API giá TỪNG mã —
    **CHỈ chạy khi có người thật vào tab của ĐÚNG siêu thị đó** (siêu thị
    không ai dùng hôm đó không tốn lượt gọi đối tác), làm mới đầy đủ **1
    LẦN/NGÀY** (giá đổi ít hơn tồn kho nhiều, không cần mịn như 20 phút của
    Tồn Kho), và KHÔNG BAO GIỜ bắt người dùng chờ — luôn trả ngay bản đang
    có (dù cũ tới 1 ngày) trong lúc âm thầm làm mới ở nền. Mỗi lần tra giá
    ONLINE thành công (mã vừa thêm, chưa kịp có trong đợt đồng bộ ngầm) cũng
    tự "lấp" luôn vào bảng giá offline để lần tra lại mã đó không cần mạng
    nữa. Lưu ở bảng SQL riêng `dbo.StorePriceSnapshots` (1 dòng/Mã Điểm,
    CÙNG khuôn `dbo.SystemInventorySnapshots` của Tồn Kho — xem
    `sql/schema.sql`), không gộp vào `dbo.AppData` dùng chung.
  - **KHÁC HẲN "⏰ Hạn Sử Dụng"/"📊 Đối Chiếu"**: 2 tab kia đọc snapshot TỒN
    KHO đã đồng bộ sẵn qua job nền (mỗi 20 phút), lưu trên SERVER dùng chung
    cho mọi máy — "Kiểm Tra Giá" lưu bảng GIÁ ngay trên trình duyệt TỪNG MÁY
    (IndexedDB), và trước 12/2026 từng gọi API đối tác trực tiếp mỗi lần bấm
    nút (không cache gì) — nay đã đổi sang ưu tiên đọc cache offline trước.
  - **Vẫn KHÔNG LƯU LỊCH SỬ các lượt tra** trong hệ thống — không AppData,
    không DB, không log ghi lại "ai tra mã gì lúc nào". Bảng giá offline chỉ
    giữ giá trị MỚI NHẤT của từng mã để tra nhanh/offline, không phải nhật
    ký theo dõi — đúng tinh thần yêu cầu gốc của người dùng ("tra xong là
    xong", không cần lưu vết).
  - **Quyền**: dùng chung `shelfRecordCreate` (CÙNG quyền "📷 Ghi Nhận") —
    không có checkbox phân quyền riêng, vì đây cũng là thao tác tra cứu hằng
    ngày của nhân viên quét hàng, không phải hành động quản lý.
  - **Mã Điểm** vẫn do server tự tra theo đúng siêu thị người đăng nhập
    (`storeExternalCodes`, cấu hình ở "🏬 Quản Lý Danh Mục Siêu Thị" — CÙNG
    cấu hình Mã Điểm đã dùng cho API Tồn Kho, không cần khai thêm) — không
    bao giờ nhận mã siêu thị từ client, chặn store-spoofing cùng nguyên tắc
    mọi route khác của Kiểm Soát Hàng Hóa.

**"📋 Kiểm Kê" (11/2026 — đủ 8/8 tab đã hoạt động; 12/2026 — promote thành
module chính riêng ở sidebar)**: module kiểm kê thực tế theo **KỲ**, khác
hẳn "Kiểm Soát Hàng Hóa" ở trên (ghi nhận liên tục theo lô, không có khái
niệm kỳ) — có mục RIÊNG ngay trên sidebar (ngang hàng "⚙️ Vận Hành"/"🔗 Mua
Hàng", theo yêu cầu người dùng "chuyển kiểm kê thành module chính ở slide
bar như vận hành, mua hàng"; trước đó từng sống chung sidebar "⚙️ Vận Hành"
thuần UI). **Phân quyền TÁCH RIÊNG HOÀN TOÀN** thành 1 khối 8 quyền độc lập
(Phân Quyền → khối "27. Kiểm Kê", mỗi quyền ứng với đúng 1 trong 8 tab dự
kiến) — không đổi gì khi promote, vì đã độc lập với Vận Hành từ trước.

**Hiệu năng khi nhiều người kiểm kê cùng lúc (12/2026)**: toàn bộ dữ liệu của
module này (Gom Mã/Kiểm Đếm/Kiểm Soát, Kỳ Kiểm Kê, Cấu Hình Người Dùng/Quầy
Kệ, Xác Nhận) đã tách khỏi `dbo.AppData` sang bảng SQL riêng (xem mục "Kiến
trúc tóm tắt" ở đầu tài liệu) — trước đây mỗi lượt quét/xác nhận phải khoá
NGUYÊN cả collection JSON dùng chung, nên nhiều siêu thị/nhiều người kiểm kê
đồng thời sẽ phải chờ lẫn nhau; nay chỉ khoá đúng dòng/khoá tổng hợp hẹp (VD
đúng (kỳ, quầy kệ, mã hàng) đang quét) nên các lượt quét của người/quầy kệ/
siêu thị khác nhau không còn chặn nhau nữa. Không đổi gì về cách dùng/giao
diện — người dùng không cần biết/làm gì khác.

- **Mọi ô chọn trong toàn module ĐỀU là ô tìm-kiếm-gõ-chọn (12/2026, theo
  yêu cầu người dùng "chuyển hết sang dạng drop down searchable")**: quầy
  kệ ở Gom Mã/Kiểm Đếm/Kiểm Soát, Loại Kỳ + Siêu thị lúc Tạo Kỳ Mới, Kỳ ở
  Xác Nhận/Báo Cáo, Siêu thị ở Cấu Hình Người Dùng — gõ để lọc rồi chọn
  đúng 1 dòng (ô "So Sánh Với Kỳ Khác" ở Báo Cáo riêng là ô CHỌN NHIỀU, xem
  chi tiết ở mục Tab 7 phía dưới), không còn dropdown `<select>` tĩnh nào.
- **2 loại Kỳ ĐỘC LẬP, mỗi siêu thị quản lý riêng**: "Gom Mã" (chuẩn hoá/
  gắn mã hàng cho hàng chưa có mã trước khi kiểm) và "Kiểm Kê" (đếm số
  lượng thực tế trên quầy kệ — tên cũ "Thống Kê", đổi nhãn 12/2026 cho đúng
  tên module, KHÔNG đổi gì về nghiệp vụ) — 1 siêu thị có thể có 1 kỳ Gom Mã
  VÀ 1 kỳ Kiểm Kê cùng "Đang hoạt động" song song, không xung đột nhau.
- **Vòng đời Kỳ**: Nháp (tạo xong, chưa có hiệu lực) → Đang hoạt động (bấm
  "Kích Hoạt" — hệ thống CHẶN nếu siêu thị đó đã có 1 kỳ KHÁC CÙNG LOẠI đang
  hoạt động) → Đã chốt (bấm "Đóng Kỳ") → Mở Lại (quay về Đang hoạt động).
  **Sửa (✏️)**: áp dụng cho kỳ ở MỌI trạng thái (chỉ đổi Tên Kỳ/khoảng thời
  gian dự kiến, không đổi siêu thị/loại kỳ/trạng thái). **Xoá (🗑️)**: áp dụng
  cho kỳ còn Nháp, HOẶC kỳ Đang hoạt động nhưng CHƯA có bất kỳ dữ liệu Gom Mã/
  Kiểm Đếm/Kiểm Soát nào (theo phản hồi người dùng thật: "kỳ chưa thực hiện,
  chưa có dữ liệu gì phải xoá nữa chứ") — Kích Hoạt nhầm nhưng chưa ai quét gì
  vẫn Xoá được bình thường, không cần Đóng Kỳ rồi bỏ không. Kỳ ĐÃ có dữ liệu
  (dù đang hoạt động) hoặc Đã chốt thì KHÔNG Xoá được nữa — dùng "🔒 Đóng Kỳ"
  để kết thúc thay vì Xoá. **CẬP NHẬT 12/2026** (theo yêu cầu người dùng "Sửa,
  xóa, kích hoạt cho kỳ và ảnh hưởng all st thuộc kỳ đó"): Sửa/Xoá ở BẤT KỲ
  siêu thị nào trong 1 kỳ tạo "cùng đợt nhiều siêu thị" (cùng khái niệm batch
  đã dùng cho Kích Hoạt/Đóng Kỳ/Mở Lại ngay dưới) đều tự áp dụng LUÔN cho mọi
  siêu thị "anh em" còn lại — không còn phải sửa/xoá riêng từng siêu thị
  trong CÙNG 1 batch nữa.
- **"Chọn Tất Cả Đang Hiện" + "🗑️ Xoá Các Kỳ Đã Chọn" (MỚI, 12/2026, theo
  phản hồi người dùng kèm ảnh chụp nhiều kỳ Nháp rác tạo RIÊNG LẺ trước đây
  — khác loại kỳ hoặc khác đợt tạo nên cascade theo batch ở trên KHÔNG gộp
  được: "Sao tôi vẫn phải xóa thủ công từng kỳ... làm cách nào tôi xóa
  hết")**: mỗi dòng Nháp (được phép xoá) trong danh sách ĐANG HIỆN có 1
  checkbox riêng (không phụ thuộc có cùng batch hay không) — tick vài dòng
  hoặc bấm "Chọn tất cả đang hiện" rồi bấm "🗑️ Xoá Các Kỳ Đã Chọn" để xoá 1
  lần toàn bộ các dòng đã tick. Nếu 1 dòng được tick thuộc 1 batch nhiều
  siêu thị, xoá nó sẽ kéo theo CẢ các siêu thị "anh em" khác trong batch đó
  dù không hề xuất hiện/được tick ở danh sách đang xem (vì chúng thuộc siêu
  thị khác) — hộp thoại xác nhận và thông báo kết quả đều nêu rõ việc này.
- **"🌐 Xem Tất Cả Siêu Thị" (MỚI, 12/2026, theo yêu cầu TRỰC TIẾP người
  dùng: "Tôi muốn chọn all siêu thị... chọn all siêu thị đang có kỳ kiểm kê
  không phải vào từng siêu thị để chọn" — khắc phục đúng hạn chế nêu ở mục
  trên: trước đây danh sách Tab 1 LUÔN chỉ hiện đúng 1 siêu thị tại 1 thời
  điểm, nên "Chọn tất cả đang hiện" chỉ gộp được các dòng CỦA ĐÚNG siêu thị
  đang xem, muốn dọn nhiều siêu thị vẫn phải đổi ô "📍 Siêu thị:" từng cái
  một)**: **CHỈ Admin** thấy checkbox "🌐 Xem Tất Cả Siêu Thị" cạnh ô "📍
  Siêu thị:" (ẩn khi hệ thống chỉ có 1 siêu thị — không cần thêm lựa chọn).
  Bật lên, danh sách Tab 1 gộp TOÀN BỘ kỳ của MỌI siêu thị vào 1 lượt xem
  duy nhất, mỗi dòng tự nêu rõ "🏬 <tên siêu thị>" để phân biệt (khác chế
  độ thường, ngầm hiểu "đúng siêu thị đang chọn" nên không lặp lại trên
  từng dòng) — từ đây "Chọn tất cả đang hiện"/tick tay rồi "🗑️ Xoá Các Kỳ Đã
  Chọn" xoá được kỳ rác của NHIỀU/MỌI siêu thị trong đúng 1 lượt, không cần
  đổi ô "📍 Siêu thị:" nữa. Tắt lại checkbox để quay về xem đúng 1 siêu thị
  như cũ. Các nút Sửa/Kích Hoạt/Đóng Kỳ/Mở Lại/Xoá từng dòng vẫn hoạt động
  bình thường trong chế độ này, tự gác đúng quyền theo SIÊU THỊ CỦA TỪNG
  DÒNG (không phải siêu thị "đang chọn" — khái niệm đó không còn ý nghĩa
  khi đang xem tất cả).
- **Ô "📍 Siêu thị:" ở Tab 1 CHỈ để LỌC XEM, không phải để "chọn siêu thị sẽ
  Kích Hoạt" (làm rõ theo phản hồi người dùng)**: đổi ô này chỉ đổi danh
  sách kỳ đang xem, KHÔNG ảnh hưởng gì tới việc bấm "▶ Kích Hoạt" — nút Kích
  Hoạt luôn áp dụng cho ĐÚNG kỳ đang bấm (và mọi kỳ cùng lượt tạo nếu dùng
  "Chọn nhiều/tất cả siêu thị" ở trên, xem mục batch ngay dưới), không phụ
  thuộc ô lọc này đang đứng ở siêu thị nào.
- **Kích Hoạt/Đóng Kỳ/Mở Lại đồng thời nhiều siêu thị đã tạo cùng 1 lượt
  (CẬP NHẬT 12/2026, theo phản hồi người dùng: "tôi chốt không đóng kỳ riêng
  lẻ siêu thị mà đóng cả kỳ là đóng hết các st trong kỳ đó, ko có khái niệm
  đóng và mở từng siêu thị trong kỳ đó")**: nếu kỳ được tạo bằng "Chọn nhiều/
  tất cả siêu thị" (xem mục Tạo Kỳ Mới ở trên), chỉ cần bấm "▶ Kích Hoạt" /
  "🔒 Đóng Kỳ" / "↩️ Mở Lại" ở ĐÚNG 1 siêu thị trong lượt đó — hệ thống TỰ áp
  dụng LUÔN cho mọi siêu thị còn lại cùng lượt tạo (còn đang ở đúng trạng
  thái nguồn tương ứng: Nháp để Kích Hoạt, Đang hoạt động để Đóng, Đã chốt để
  Mở Lại), không cần/không còn cách thao tác riêng lẻ từng siêu thị trong 1
  kỳ nữa. Mỗi kỳ trong danh sách Tab 1 có ghi chú "📦 Tạo cùng đợt với N siêu
  thị khác" khi thuộc 1 lượt tạo nhiều siêu thị, giúp phân biệt với kỳ tạo
  riêng lẻ (Kích Hoạt/Đóng/Mở Lại chỉ đúng 1 siêu thị như cũ). Riêng "Xác
  Nhận Toàn Bộ Đợt" (Tab 6, tự đóng kỳ khi xác nhận xong) vẫn CHỈ đóng đúng
  siêu thị đó — không cascade theo nhóm, vì mỗi siêu thị hoàn thành Kiểm Đếm/
  Kiểm Soát/Xác Nhận ở thời điểm khác nhau.
- **Tách "Đóng Kỳ" và "Mở Lại Kỳ" thành 2 quyền ĐỘC LẬP (MỚI, theo yêu cầu
  người dùng — Mở Lại là hành động "nhạy cảm hơn", không nên cấp nhỏ giọt
  theo từng siêu thị như Đóng Kỳ)**:
  - **"🔒 Đóng Kỳ Theo Siêu Thị"** (`kiemKePeriodCloseManage`) — quyền THEO
    PHẠM VI siêu thị (giống khuôn Xác Nhận/Khoá Quầy Kệ dưới đây): gán "Tất
    Cả Siêu Thị" hoặc chọn từng siêu thị cụ thể — người được gán chỉ Đóng Kỳ
    được đúng (những) siêu thị đó, KHÔNG mở lại được kỳ nào (dù của chính
    siêu thị mình quản lý).
  - **"🔓 Mở Lại Kỳ Đã Chốt"** (`kiemKePeriodReopenManage`) — quyền PHẲNG
    (không có ô chọn phạm vi) — có quyền này thì Mở Lại được kỳ Đã chốt của
    **MỌI** siêu thị, không tách nhỏ theo siêu thị như Đóng Kỳ (chủ ý: Mở Lại
    đồng nghĩa mở khoá tuyệt đối, chỉ nên giao cho rất ít người, đã đủ tin
    tưởng ở mức toàn hệ thống).
  - Người có quyền "📅 Quản Lý Kỳ Kiểm Kê" (tab 1 nói chung — tạo kỳ/Kích
    Hoạt) vẫn tự Đóng Kỳ được cho ĐÚNG siêu thị của chính mình (hành vi cũ,
    không đổi) — 2 quyền mới ở trên chỉ dùng khi cần giao thêm cho người
    KHÁC siêu thị hoặc không có quyền Tab 1 đầy đủ (VD IT hỗ trợ đóng/mở kỳ
    hộ nhiều siêu thị mà không cần cấp quyền tạo/Kích Hoạt kỳ).
  - Admin luôn làm được cả 2, không cần gán gì thêm (đúng triết lý chung).
- **Mỗi kỳ ĐỘC LẬP, không tạo được bản nháp chồng chéo (12/2026, theo yêu
  cầu người dùng "trong 1 kỳ kiểm kê chỉ được 1 lần, không tạo bản nháp")**:
  1 siêu thị đã có kỳ CÙNG LOẠI CHƯA ĐÓNG (Nháp hoặc Đang hoạt động) thì
  KHÔNG tạo được kỳ MỚI nữa cho đúng siêu thị/loại đó — chặn NGAY lúc tạo
  (cả trên giao diện lẫn server), không phải đợi tới lúc Kích Hoạt mới phát
  hiện trùng như trước. Đóng kỳ (Đã chốt) xong thì tạo được kỳ MỚI bình
  thường (mở vòng kiểm kê mới); muốn làm tiếp ĐÚNG kỳ cũ vừa đóng thì dùng
  nút "↩️ Mở Lại" ở trên (Admin, hoặc người có quyền "🔓 Mở Lại Kỳ Đã Chốt" —
  xem mục tách quyền Đóng Kỳ/Mở Lại ngay dưới), không tạo kỳ mới cho siêu
  thị đó.
- **Thao tác**: 📋 Kiểm Kê (sidebar) → sub-tab "📅 Kỳ
  Kiểm Kê" → "+ Tạo Kỳ Mới" (chọn Loại Kỳ + đặt Tên Kỳ, tuỳ chọn khoảng thời
  gian dự kiến) → "▶ Kích Hoạt" → "🔒 Đóng Kỳ" → "↩️ Mở Lại" (Admin hoặc
  quyền "🔓 Mở Lại Kỳ Đã Chốt"). Người có BẤT KỲ quyền Kiểm Kê nào (kể cả chỉ
  Gom Mã/Kiểm Đếm, chưa xây) vẫn vào xem được danh sách kỳ (cần biết kỳ nào
  đang hoạt động trước khi thao tác ở các tab sau), chỉ không thấy nút
  Tạo/Kích Hoạt nếu thiếu quyền "📅 Quản Lý Kỳ Kiểm Kê", và không thấy nút
  Đóng Kỳ/Mở Lại ở siêu thị nào nếu thiếu đúng quyền phạm vi tương ứng (xem
  mục tách quyền ngay dưới).
- **Chọn nhiều/tất cả siêu thị cùng lúc lúc Tạo Kỳ Mới (12/2026, CHỈ Admin
  — người không cố định 1 siêu thị)**: ô "📍 Chọn Siêu Thị" là ô tìm-kiếm-
  chọn-nhiều (gõ tên để thêm, bấm "×" trên từng thẻ để bỏ), kèm 2 nút
  "Chọn Tất Cả"/"Bỏ Chọn" — tạo 1 lượt cho nhiều/tất cả siêu thị đã chọn,
  mỗi siêu thị vẫn ra ĐÚNG 1 kỳ RIÊNG (không gộp số liệu giữa các siêu thị
  với nhau). Siêu thị đã có kỳ CÙNG LOẠI CHƯA ĐÓNG (xem mục "Mỗi kỳ ĐỘC
  LẬP" ở trên) tự ĐỘNG bị loại khỏi danh sách chọn được, kèm ghi chú rõ lý
  do ngay dưới ô chọn — đổi Loại Kỳ ở dropdown bên cạnh thì danh sách loại
  bỏ cũng tự cập nhật lại theo đúng loại đang chọn. Người dùng thường (cố
  định 1 siêu thị) không thấy ô này — luôn tạo cho đúng siêu thị của mình,
  giữ nguyên thao tác cũ.
- **Phạm vi xem**: mặc định mỗi kỳ chỉ hiện cho đúng siêu thị tạo ra nó
  (dept) — Admin xem được mọi siêu thị. Chưa có khái niệm "xem chéo nhiều
  siêu thị" (kiểu Quản lý vùng ở Kiểm Soát Hàng Hóa) cho Kiểm Kê ở Phase 1
  này.
- **Báo Cáo**: xem tại 📊 Báo Cáo → mục riêng "📋 Kiểm Kê — Kỳ Kiểm Kê"
  (12/2026, đã tách khỏi nhóm "Vận Hành" thành mục riêng cùng đợt promote
  sidebar — gác quyền riêng "📊 Tab 7: Xem Báo Cáo", không mở theo quyền
  module phẳng) — hiện tổng số kỳ + tình trạng Nháp/Đang hoạt động/Đã chốt.
  Tab 7 "📊 Báo Cáo" (bên trong module Kiểm Kê — khác mục Báo Cáo quản trị
  này) **CẬP NHẬT 12/2026 lần 2** (theo yêu cầu người dùng "cache không sử
  dụng vào mục đích nào thì báo cáo không cần cache... lúc nào lấy báo cáo
  thì mới lấy từ cơ sở dữ liệu xuống để đảm bảo không bị treo tab này" — SAU
  KHI xác nhận: cache cũ chỉ phục vụ "hiện số cũ cho đỡ chờ", KHÔNG hề được
  dùng làm nguồn tính so sánh): **ĐỔI LẠI, bỏ hẳn cache-first** (bản
  12/2026 lần 1 ở trên đã GỠ) — mỗi lần mở tab/đổi Kỳ/đổi "So Sánh" đều LUÔN
  gọi thẳng server tính lại từ CSDL (không còn hiện số cũ đón đầu trước khi
  gọi mạng). Cache cũ (lưu trên máy) **chỉ còn dùng làm dự phòng khi MẤT
  MẠNG THẬT** — hiện số liệu lần xem gần nhất kèm cảnh báo rõ "🔌 Ngoại
  tuyến". Lỗi nghiệp vụ khác (hết quyền, kỳ bị xoá...) **luôn báo đúng lỗi
  thật**, không còn âm thầm giữ nguyên số cache cũ che lỗi.
  - **LỖI THẬT đã vá cùng đợt (phản hồi người dùng kèm ảnh chụp: "tất cả
    những mã hàng này đều đã có giá rồi, tại sao nó lại ghi là không có
    giá... bạn đã lấy giá được ở phần Kiểm Soát rồi mà")**: khung "💰 Giá
    Trị Thừa/Thiếu Theo Siêu Thị" (chỉ Admin, xem nhiều siêu thị cùng lúc)
    TRƯỚC ĐÂY chỉ đọc giá ĐÃ CÓ SẴN trong CSDL cho từng siêu thị, KHÔNG tự
    kích hoạt đồng bộ giá như mọi nơi khác đã làm (Kiểm Soát Hàng Hóa/Kiểm
    Tra Giá chỉ đồng bộ ĐÚNG 1 siêu thị người đang xem, không phải cả
    chuỗi) — siêu thị nào CHƯA từng có ai mở 2 màn đó, admin cũng chưa tự
    xem riêng Báo Cáo của đúng siêu thị đó, thì bảng giá siêu thị đó trong
    CSDL vẫn TRỐNG, khiến TOÀN BỘ mã hàng hiện "chưa có giá" dù giá THẬT có
    sẵn bên API đối tác. Nay khung này tự kích hoạt đồng bộ ngầm (không
    chặn màn hình) cho TỪNG siêu thị đang hiện — lần xem này vẫn có thể
    chưa đủ giá (đồng bộ chạy phía sau), lần xem SAU của đúng siêu thị đó
    mới đủ, không cần đợi ai đó tự mở Kiểm Soát Hàng Hóa ở đúng siêu thị
    đó trước.
- **Tab "📦 Tồn Kho" (MỚI, 11/2026, theo yêu cầu TRỰC TIẾP người dùng, đặt
  ngay sau "📅 Kỳ Kiểm Kê")** — trả lời câu hỏi "tồn kho mã hàng đã đồng bộ
  về thiết bị chưa?" trước khi đi kiểm kê ở nơi hay mất mạng:
  - **Vì sao cần tab này**: Gom Mã/Kiểm Đếm/Kiểm Soát quét OFFLINE cần tra
    tên hàng từ MỘT cache Tồn Kho Hệ Thống đã tải sẵn trong trình duyệt
    (CÙNG cache dùng chung với "Ghi Nhận" của Kiểm Soát Hàng Hóa) — quét 1
    mã mà cache chưa có thì KHÔNG tra ra được tên hàng. Trước đây cache này
    chỉ được tải khi vào ĐÚNG 1 trong 3 tab quét, không có màn nào để tự
    xác nhận "đã tải chưa" — người dùng chỉ biết được khi quét thử và thất
    bại. Từ bản vá này, vào module Kiểm Kê ở BẤT KỲ tab nào cũng tự tải
    trước (pre-warm) cache này ngay, và tab "📦 Tồn Kho" cho xem trực tiếp
    kết quả.
  - **Thao tác**: chọn 1 hoặc nhiều siêu thị ở ô tìm-kiếm-đa-chọn phía trên
    (chỉ hiện siêu thị mình được phép xem — xem phạm vi ngay dưới) → mỗi
    siêu thị chọn hiện 1 khung riêng: "✅ Đã đồng bộ lúc: ..." (kèm giờ
    đồng bộ gần nhất) hoặc "⚠️ Chưa có dữ liệu đồng bộ" (cảnh báo rõ quét
    offline có thể không tra ra tên hàng), cùng bảng Mã Hàng/Tên Hàng/Tồn
    Kho của siêu thị đó. **CẬP NHẬT 12/2026** (theo yêu cầu người dùng "cho
    phép tôi chọn ấn nút đồng bộ... cho chủ động nhé"): tab này KHÔNG còn tự
    gọi lại dữ liệu mỗi lần mở — chỉ hiện NGAY bản đã lưu lần gần nhất trên
    máy (nếu có), bấm nút "🔄 Đồng Bộ" ở góc trên khi muốn chủ động lấy số
    mới nhất. Lưu ý: dữ liệu Tồn Kho hiển thị ở đây LUÔN đọc thẳng từ cơ sở
    dữ liệu HWS (snapshot đã đồng bộ sẵn) — API đối tác CHỈ dùng để đồng bộ/
    import định kỳ vào CSDL (job nền), không bị gọi trực tiếp mỗi lần mở tab
    hay bấm Đồng Bộ (khác hẳn "💲 Kiểm Tra Giá" của Kiểm Soát Hàng Hóa — tra
    1 mã ở đó MỚI gọi API đối tác thật-sự-realtime mỗi lần tra).
  - **Ai thấy được tab này** (SIẾT LẠI theo phản hồi TRỰC TIẾP người dùng
    SAU KHI xem demo bản đầu — bản đầu mở cho mọi người vào được module):
    CHỈ Admin hoặc người được gán RIÊNG quyền "📦 Tab Tồn Kho — Xem Tồn Kho
    Hệ Thống Theo Siêu Thị" (`kiemKeInventoryView`, Phân Quyền → khối "27.
    Kiểm Kê") mới thấy nút tab này và vào được — nhân viên khác KHÔNG thấy
    tab, bấm thẳng URL route cũng bị chặn 403 ở server, không chỉ ẩn nút.
    Quyền này ĐỘC LẬP với "📊 Tab 7: Xem Báo Cáo" (kiemKeReportView) — có
    1 trong 2 không tự có quyền kia.
    **Quan trọng**: nhân viên siêu thị KHÔNG có quyền này vẫn thao tác Gom
    Mã/Kiểm Đếm/Kiểm Soát offline bình thường — hệ thống tự động tải trước
    (pre-warm) Tồn Kho Hệ Thống của ĐÚNG siêu thị họ ngay khi vào module
    Kiểm Kê (không qua tab "📦 Tồn Kho"), họ chỉ không có màn riêng để tự
    kiểm tra tình trạng đồng bộ.
  - **Phạm vi siêu thị xem được** (sau khi đã có quyền ở trên): Admin và
    người có quyền "📊 Tab 7: Xem Báo Cáo" (kiemKeReportView) xem được TẤT
    CẢ siêu thị; người khác chỉ xem đúng siêu thị hồ sơ (dept) của mình +
    bất kỳ siêu thị nào mình có dòng allowlist ở Tab 8 "🔑 Cấu Hình Người
    Dùng" (Gom Mã/Kiểm Đếm/Kiểm Soát bất kỳ hành động nào, kiểu Giám Sát
    Vùng).
  - **Offline**: tab tự lưu lại kết quả lần xem gần nhất vào máy — mất
    mạng vẫn xem được số liệu cũ (có ghi rõ "🔌 Ngoại tuyến — dữ liệu lúc
    ..." để biết là số liệu có thể chưa phải mới nhất).
  - **LỖI ĐÃ VÁ (12/2026, phản hồi người dùng kèm ảnh chụp sidebar)**: đợt
    thêm dropdown sidebar "📋 Kiểm Kê" (xem mục "Sidebar" ở đầu phần Kiểm
    Kê) lỡ THIẾU đúng tab "📦 Tồn Kho" khỏi danh sách 8 mục con ban đầu —
    người có quyền `kiemKeInventoryView` trước đó phải vào module rồi tự
    bấm đúng tab mới xem được, không bấm thẳng từ sidebar được. Đã bổ sung
    đủ 9 mục con (thêm "📦 Tồn Kho" ngay sau "📅 Kỳ Kiểm Kê", đúng thứ tự
    tab thật).
  - **LỖI HIỆU NĂNG ĐÃ VÁ (12/2026, phản hồi người dùng: "sao lâu thế, đồng
    bộ có lịch mà")**: tab này (và "📊 Đối Chiếu" bên Kiểm Soát Hàng Hóa,
    cùng cơ chế) TRƯỚC ĐÂY `await` lời gọi tự-kích-hoạt đồng bộ
    (`syncSystemInventory({force:false})`) TRƯỚC khi đọc dữ liệu — đúng lúc
    vừa tới chu kỳ đồng bộ (`syncIntervalMinutes` ở "🧺 Cấu Hình API Tồn
    Kho"), request của người xem màn hình bị TREO CHỜ nguyên lượt gọi API
    đối tác thật (nhiều trang, có thể vài giây tới cả phút) dù dữ liệu CŨ
    vẫn đang có sẵn trong CSDL. Nay đổi sang chạy NỀN (fire-and-forget,
    không chờ kết quả) — màn hình LUÔN đọc + hiện dữ liệu đang có trong
    CSDL ngay lập tức; nếu đúng lúc vừa tới chu kỳ, đồng bộ vẫn tự chạy
    ngầm như cũ, chỉ là lần xem SAU mới thấy dữ liệu mới hơn thay vì phải
    chờ ngay lần này. Áp dụng cho CẢ 4 điểm gọi: Tab "📦 Tồn Kho" (Kiểm Kê),
    Tab 7 "📊 Báo Cáo" (Kiểm Kê, cột Tồn Kho Hệ Thống), "📊 Đối Chiếu" + "📊
    Báo Cáo — Tất cả siêu thị" (Kiểm Soát Hàng Hóa).
  - **LỖI "Aw, Snap!" (crash trình duyệt mobile) ĐÃ VÁ (12/2026, phản hồi
    người dùng kèm ảnh chụp)**: chọn "Tất cả" nhiều chục siêu thị (mỗi siêu
    thị có thể hàng trăm-nghìn mã hàng) TRƯỚC ĐÂY dựng bảng chi tiết (Mã
    Hàng/Mã Vạch/Tên Hàng/Tồn Kho) cho MỌI siêu thị cùng lúc — tổng số nút
    DOM quá lớn (có thể tới hàng chục-trăm nghìn hàng) khiến tiến trình kết
    xuất của trình duyệt (nhất là điện thoại, ít bộ nhớ hơn desktop) SẬP
    HẲN ("Aw, Snap!"), không chỉ "đứng/không phản hồi" như lỗi hiệu năng ở
    mục trên. Vá triệt để: tab này KHÔNG còn dựng bảng chi tiết nữa — mỗi
    siêu thị chỉ hiện đúng 1 dòng tóm tắt "📦 X mã hàng đã đồng bộ" + thời
    điểm đồng bộ. Dữ liệu chi tiết đầy đủ (Mã Hàng/Mã Vạch/Tên Hàng/Tồn
    Kho) xem qua nút MỚI **"📥 Xuất Excel"** (cạnh "🔄 Đồng Bộ") — xuất file
    .xlsx MỘT LẦN cho TOÀN BỘ siêu thị đang có dữ liệu (không lệ thuộc đang
    lọc/chọn gì ở ô đa-chọn phía trên), MỖI siêu thị 1 sheet riêng.
- **Tab 8 "🔑 Cấu Hình Người Dùng" (12/2026)**: trước khi dùng được Tab 2/3
  dưới đây, Admin/người có quyền "🔑 Tab 8: Cấu Hình Người Dùng" phải vào
  đây GÁN TRƯỚC cho từng người: được thao tác Gom Mã/Kiểm Đếm/Kiểm Soát ở
  ĐÚNG những quầy kệ nào — **allowlist TUYỆT ĐỐI, không có cờ "tất cả"/"bất
  kỳ" nào, kể cả Admin cũng phải có dòng allowlist riêng mới quét được**.
  Thao tác: chọn người dùng (gõ tên/username để tìm) → chọn siêu thị → tick
  1 hoặc nhiều quầy kệ → tick hành động (📷 Gom Mã/🔢 Kiểm Đếm/🛡️ Kiểm Soát)
  → "Lưu Quyền". Xem lại/xoá ở "Danh Sách Đã Gán" bên dưới. 1 người có thể
  được gán nhiều siêu thị khác nhau (VD Giám Sát Vùng).
- **Tab 2 "📷 Gom Mã" + Tab 3 "🔢 Kiểm Đếm" + Tab 4 "🛡️ Kiểm Soát" (12/2026)**:
  vào tab, **bắt buộc chọn Quầy Kệ trước** (chỉ hiện quầy kệ mình đã được
  gán ở Tab 8 cho ĐÚNG hành động này) — chọn xong hệ thống tự kiểm tra kỳ
  đang hoạt động của siêu thị đó (Gom Mã cần kỳ loại "Gom Mã"; Kiểm Đếm +
  Kiểm Soát cần kỳ loại "Kiểm Kê" đang hoạt động, chưa có thì báo rõ,
  không cho quét). Có kỳ rồi mới hiện ô quét — quét/gõ mã (dùng chung cơ
  chế nhận diện như "📷 Ghi Nhận": Mã Vạch/Mã Hàng/6 số cuối) → số lượng TỰ
  CỘNG DỒN nếu quét trùng mã, mã vừa quét luôn nhảy lên đầu danh sách. Có ô
  tìm kiếm riêng để sửa tay/xoá 1 dòng đã quét nhầm (sửa tay KHÔNG đẩy dòng
  đó lên đầu, chỉ quét mới mới tính). Đổi quầy kệ khác thì quay lại bước
  chọn quầy kệ. Gom Mã chỉ để tham khảo (không lên Báo Cáo cuối); Kiểm Đếm
  là số liệu CHÍNH THỨC; Tab 4 Kiểm Soát ghi vào field RIÊNG (không đè trực
  tiếp lên Kiểm Đếm) — danh sách Tab 4 hiện thêm cột "SL Kiểm Đếm" tham
  khảo để so sánh, mã ĐÃ soát (kể cả soát ra đúng 0) sẽ được ưu tiên thay
  số Kiểm Đếm khi lên Báo Cáo, mã chưa soát vẫn giữ nguyên số Kiểm Đếm.
  **Cột "Trùng Mã" (MỚI, 12/2026, theo yêu cầu người dùng)**: 1 mã hàng
  nằm RẢI RÁC ở nhiều quầy kệ khác nhau (VD vừa có ở kệ A1, vừa có ở kệ A2)
  sẽ ra NHIỀU dòng RIÊNG — mỗi quầy kệ 1 dòng, số lượng CHỈ cộng dồn khi
  quét TRÙNG mã trong CÙNG 1 quầy kệ đang xem, KHÔNG tự cộng dồn giữa các
  quầy kệ khác nhau (đây KHÔNG phải lỗi, đúng thực tế hàng hoá để nhiều
  kệ). Cột "Trùng Mã" cho biết ngay mã hàng của dòng đang xem CÒN xuất
  hiện ở bao nhiêu quầy kệ khác trong CÙNG kỳ: VD mã X có ở 3 quầy kệ với
  số lượng 2/3/4 thì ở MỖI dòng của mã X (dù đang xem quầy kệ nào) đều
  hiện "⚠️ 3 dòng • Tổng 9" (3 = tổng số dòng đang có mã này tính chung
  toàn kỳ trên mọi quầy kệ, 9 = tổng số lượng cộng lại); mã CHỈ có ở đúng
  1 quầy kệ thì hiện "—". Đây CHỈ là thông tin tham khảo thêm (giúp người
  quét biết sản phẩm nằm rải rác, không nhầm là nhập trùng) — **Báo Cáo**
  (Tab 7) vẫn tự CỘNG DỒN đúng tổng số lượng của mã đó trên TOÀN BỘ quầy
  kệ của kỳ, không cần thao tác gì thêm.
- **Tab 5 "🗄️ Cấu Hình Quầy Kệ" + Tab 6 "✅ Xác Nhận" (11/2026)**: Tab 5 chỉ
  XEM danh sách quầy kệ đang áp dụng Kiểm Kê của siêu thị (lọc theo mã/tên),
  kèm nút "Mở Quản Lý Quầy Kệ →" dẫn thẳng sang Kiểm Soát Hàng Hóa → Quầy Kệ
  (tái dùng ĐÚNG danh mục Quầy Kệ đã có, không tạo danh mục riêng cho Kiểm
  Kê) — nút này gác theo quyền `shelfLocationManage` RIÊNG của Kiểm Soát
  Hàng Hóa, báo lỗi rõ ràng (không âm thầm chuyển sang tab khác) nếu thiếu.
  Tab 6 dùng để xác nhận số liệu: hệ thống tự chọn kỳ "Kiểm Kê" đang hoạt
  động, có 2 khung ĐỘC LẬP — **"✅ Xác Nhận Kiểm Đếm Từng Quầy Kệ"** (liệt
  kê quầy kệ ĐÃ có số Kiểm Đếm > 0) và **"🛡️ Xác Nhận Kiểm Soát Từng Quầy
  Kệ"** (liệt kê quầy kệ ĐÃ có số Kiểm Soát > 0, thêm 12/2026 theo phản hồi
  người dùng: "không kiểm soát mà không xác nhận... có thể làm sai lệch số
  liệu nếu người ta cứ kiểm soát suốt" — trước đây Kiểm Soát không khoá
  được riêng theo từng quầy kệ, chỉ bị khoá chung khi cả Kỳ đã chốt). Bấm
  "Xác Nhận" đúng khung khi chắc số liệu đúng. **2 tầng quyền tách biệt**:
  Xác Nhận TỪNG quầy (cả Kiểm Đếm lẫn Kiểm Soát) chỉ cần quyền tương ứng
  đúng quầy đó (KHÔNG cần quyền riêng — ai đếm/soát quầy nào thì tự xác
  nhận quầy đó được); còn "Xác Nhận Toàn Bộ Đợt" (đóng cả kỳ Kiểm Kê) bắt
  buộc quyền riêng "✅ Tab 6: Xác Nhận Toàn Bộ Đợt" — KHÁC quyền "📅 Quản Lý
  Kỳ Kiểm Kê" dùng cho "Đóng Kỳ" thủ công ở Tab 1 — và CHỈ mở khoá khi ĐỦ
  CẢ 2 điều kiện: mọi quầy đã Kiểm Đếm đều đã Xác Nhận Kiểm Đếm, VÀ mọi
  quầy đã Kiểm Soát đều đã Xác Nhận Kiểm Soát (quầy chưa từng ai Kiểm Soát
  thì không bắt buộc Xác Nhận Kiểm Soát). Quầy kệ đã Xác Nhận Kiểm Đếm bị
  chặn Kiểm Đếm tiếp (phải "Gỡ Xác Nhận" trước nếu cần sửa); quầy kệ đã Xác
  Nhận Kiểm Soát bị chặn Kiểm Soát tiếp (phải "Gỡ Xác Nhận Kiểm Soát" trước
  nếu cần sửa) — 2 cờ khoá này ĐỘC LẬP, không ảnh hưởng lẫn nhau.
- **Xác Nhận Gom Mã riêng (MỚI, 12/2026)**: Tab 6 có thêm khung thứ 3 —
  **"🔖 Xác Nhận Gom Mã Từng Quầy Kệ"** — dùng 1 bộ chọn "📅 Kỳ Gom Mã"
  RIÊNG (khác hẳn bộ chọn "📅 Kỳ Kiểm Kê" dùng cho Kiểm Đếm/Kiểm Soát ở
  trên, vì Gom Mã thuộc loại kỳ khác), liệt kê quầy kệ ĐÃ có hoạt động Gom
  Mã trong đúng Kỳ Gom Mã đang chọn. Xác Nhận xong khoá Gom Mã tiếp trên
  quầy kệ đó NGAY (cùng cơ chế Kiểm Đếm/Kiểm Soát) — **không** tham gia
  điều kiện mở khoá "Xác Nhận Toàn Bộ Đợt" ở trên (Gom Mã đóng Kỳ riêng,
  thủ công, ở Tab 1 "📅 Kỳ Kiểm Kê").
- **Chọn nhiều quầy kệ để Xác Nhận/Gỡ Xác Nhận hàng loạt (MỚI, 12/2026)**:
  cả 3 khung ở Tab 6 (Kiểm Đếm/Kiểm Soát/Gom Mã) đều có thêm checkbox đầu
  dòng + "☑ Chọn tất cả" + 2 nút "✅ Xác Nhận Đã Chọn"/"↩️ Gỡ Xác Nhận Đã
  Chọn" — tick nhiều quầy kệ rồi bấm 1 lần thay vì phải bấm "Xác Nhận"
  từng dòng một. "Chọn tất cả" chỉ chọn đúng các dòng ĐANG HIỂN THỊ (tôn
  trọng bộ lọc Quầy Kệ/Xác Nhận nếu đang lọc, xem mục ngay dưới) — không
  âm thầm chọn luôn các dòng đang bị ẩn bởi bộ lọc. Các nút Xác Nhận/Gỡ
  Xác Nhận từng dòng riêng lẻ vẫn giữ nguyên, dùng song song được.
- **Bộ lọc tìm kiếm (MỚI, 12/2026)**: Tab 2/3/4 — ô "🔎 Tìm theo mã/tên để
  sửa/xoá..." tự nạp gợi ý (gõ vài ký tự là hiện danh sách mã đã quét ở
  quầy kệ đang chọn để bấm chọn nhanh, không cần gõ chính xác). Tab 5 "🗄️
  Cấu Hình Quầy Kệ" — bấm "🔍 Hiện Bộ Lọc" (mặc định thu gọn) để lọc theo
  Quầy Kệ và/hoặc Trạng Thái (Đang hoạt động/Ngừng hoạt động — danh sách
  giờ hiện CẢ quầy đã ngừng hoạt động để lọc này có ý nghĩa, trước đây ẩn
  hẳn không xem lại được). Tab 6 "✅ Xác Nhận" — mỗi khung trong 3 khung
  Kiểm Đếm/Kiểm Soát/Gom Mã đều có "🔍 Hiện Bộ Lọc" riêng (mặc định thu
  gọn) để lọc theo Quầy Kệ và/hoặc Xác Nhận (Đã xác nhận/Chưa xác nhận) —
  hữu ích khi siêu thị có nhiều quầy kệ, giúp nhanh tìm đúng quầy cần xử lý
  tiếp hoặc rà soát quầy nào còn thiếu Xác Nhận.
- **🔒 Khoá/Mở Khoá Quầy Kệ (MỚI, 12/2026, theo yêu cầu người dùng — HOÀN
  TOÀN TÁCH BIỆT khỏi Xác Nhận)**: quyền RIÊNG (khác mọi quyền khác của
  module, kể cả Xác Nhận) — ở Tab 5 "🗄️ Cấu Hình Quầy Kệ", người có quyền
  này (hoặc Admin) thấy thêm checkbox đầu mỗi dòng quầy kệ + cột "Khoá Kiểm
  Kê" (🔓 Đang mở / 🔒 Đã khoá kèm tên người khoá) + khung "Chọn tất cả" +
  2 nút **"🔒 Khoá Đã Chọn"**/**"🔓 Mở Khoá Đã Chọn"** để khoá/mở khoá
  NHIỀU quầy kệ cùng lúc. Quầy kệ ĐANG KHOÁ bị chặn CẢ 3 hành động Gom Mã/
  Kiểm Đếm/Kiểm Soát ngay lập tức (báo rõ "ĐANG BỊ KHOÁ" lúc vừa chọn quầy
  kệ ở Tab 2/3/4, không đợi quét thử mới biết), **bất kể người đó đã có
  allowlist Tab 8 đầy đủ hay chưa** — khoá IT luôn ưu tiên cao hơn allowlist.
  Khoá này **cũng chặn luôn Xác Nhận/Gỡ Xác Nhận** ở Tab 6 trên quầy kệ đó
  (không riêng gì quét). **Khác Xác Nhận ở chỗ nào**: Xác Nhận (Tab 6) thì
  BẤT KỲ ai có quyền + allowlist quầy kệ đó đều TỰ xác nhận/gỡ được, không
  cần quyền riêng; Khoá/Mở Khoá thì CHỈ người có đúng quyền RIÊNG này (hoặc
  Admin) mới bấm được — đúng vai "IT/quản lý kiểm soát quầy kệ nào đang
  được phép làm việc tại 1 thời điểm", phục vụ quy trình: nhân viên báo
  xong 1 quầy kệ → IT khoá lại (không ai sửa thêm được) → nhân viên muốn
  chuyển sang quầy kệ mới → IT mở khoá đúng quầy đó, đảm bảo nhân viên luôn
  làm đúng quầy kệ đang được chỉ định, tránh làm nhầm/làm trước thứ tự.
  Admin luôn bypass khoá này (đúng triết lý chung của hệ thống), nhưng vẫn
  cần có allowlist Tab 8 riêng mới thao tác được (2 lớp độc lập).
  Người CHỈ có quyền này (không có quyền Cấu Hình Quầy Kệ riêng) vào Tab 5
  sẽ KHÔNG thấy khung "+ Thêm Quầy Kệ"/"Tải Mẫu Excel"/"Nhập Excel" (các
  hành động đó cần quyền khác) — vẫn thấy "📊 Xuất Excel" (chỉ xuất lại
  đúng dữ liệu đã xem được).
- **🔒 Khoá/Mở Khoá Quầy Kệ + ✅ Xác Nhận Toàn Bộ Đợt: gán được THEO SIÊU
  THỊ (MỚI, theo yêu cầu người dùng — "cho IT chỉ khoá mở ở một siêu thị
  của họ thôi")**: 2 quyền này (`kiemKeShelfLockManage`,
  `kiemKeConfirmDo`) nâng cấp cùng khuôn `kiemKePeriodCloseManage` ở trên —
  gán "Tất Cả Siêu Thị" hoặc chọn từng siêu thị cụ thể, không bắt buộc
  đúng siêu thị người đó đang làm việc. Dữ liệu cũ (`true` đơn giản, admin
  chưa re-save qua Cây Phân Quyền mới) vẫn hiểu là "chỉ đúng siêu thị của
  chính người đó", không đổi hành vi.
- **Được gán quyền theo siêu thị KHÁC → tự động XEM ĐƯỢC dữ liệu siêu thị
  đó, không cần thêm allowlist Tab 8 (làm rõ theo câu hỏi người dùng: "khi
  được phân quyền siêu thị nào thì vào sẽ nhìn được siêu thị đấy, đúng
  không?")**: người được gán `kiemKeConfirmDo`/`kiemKeShelfLockManage`/
  `kiemKePeriodCloseManage`/`kiemKePeriodReopenManage` cho 1 siêu thị khác
  siêu thị của mình thì:
  - Ô "📍 Siêu thị:" (dùng CHUNG ở Tab 1/5/6) tự hiện thêm đúng (những)
    siêu thị được gán để chọn qua xem, không cần Admin.
  - Chuyển sang xem đúng siêu thị đó thì THẤY ĐƯỢC THẬT dữ liệu quầy kệ/
    kỳ Kiểm Kê/số liệu Kiểm Đếm-Kiểm Soát của siêu thị đó NGAY (không còn
    bị trống do thiếu allowlist Tab 8) — allowlist Tab 8 vẫn CHỈ dùng riêng
    cho quyền Gom Mã/Kiểm Đếm/Kiểm Soát (tự THAO TÁC quét hộ), không liên
    quan tới 4 quyền theo siêu thị này (chỉ xem/Đóng Kỳ/Mở Lại/Khoá-Mở
    Khoá/Xác Nhận Toàn Bộ Đợt).
  - Mỗi quyền vẫn CHỈ cho làm đúng hành động của nó ở đúng phạm vi được gán
    (VD chỉ có `kiemKeShelfLockManage` cho siêu thị B thì xem/khoá-mở khoá
    được quầy kệ siêu thị B, nhưng KHÔNG tự Xác Nhận/Đóng Kỳ được siêu thị
    B nếu không có thêm quyền tương ứng) — 4 quyền này ĐỘC LẬP, không quyền
    nào tự "bao" quyền khác.
- **📡 Hoạt động Offline (MỚI, 12/2026, theo yêu cầu người dùng — kho/quầy
  kệ hay mất sóng/wifi chập chờn)**: Tab 2 "Gom Mã"/Tab 3 "Kiểm Đếm"/Tab 4
  "Kiểm Soát"/Tab 6 "Xác Nhận" đều hoạt động được KHI MẤT MẠNG. Mất mạng
  giữa chừng → hệ thống tự chuyển banner "📡 Ngoại tuyến" (đỏ), dùng danh
  sách quầy kệ + trạng thái khoá + dữ liệu đã quét gần nhất đã lưu sẵn
  trong máy (từ lần online gần nhất) — vẫn chọn quầy kệ, quét mã, Xác
  Nhận/Gỡ Xác Nhận bình thường, mọi thao tác xếp vào hàng đợi (hiện ngay
  tại chỗ kèm badge "⏳ Đang chờ đồng bộ") thay vì mất. Quầy kệ ĐÃ bị Khoá
  TỪ TRƯỚC lúc còn mạng vẫn bị chặn đúng y hệt lúc online (không lách khoá
  được bằng cách tắt mạng) — chỉ quầy kệ bị khoá SAU khi đã mất mạng mới
  không chặn kịp (sẽ bị server từ chối rõ ràng lúc đồng bộ lại, không bị
  âm thầm chấp nhận).
  - **Tự động đồng bộ lại, 3 lớp dự phòng** (để chịu được mạng CHẬP CHỜN —
    lúc có lúc không — không chỉ mất hẳn rồi có lại 1 lần): (1) trình
    duyệt tự báo "có mạng trở lại", (2) ngay sau 1 lượt thao tác online
    thành công bất kỳ, (3) cứ 20 giây tự thử lại 1 lần nền (không cần
    chuyển tab/mở lại màn). Không cần bấm nút gì để đồng bộ — chỉ cần có
    sóng trở lại dù chỉ một lúc ngắn.
  - **Chống trùng số liệu tuyệt đối khi đồng bộ lại**: tình huống lượt quét
    gửi lên server THÀNH CÔNG nhưng phản hồi bị rớt giữa đường (do mất
    mạng đúng lúc đó) — máy vẫn tưởng thất bại nên tự thử gửi lại — mỗi
    lượt quét mang theo 1 mã định danh riêng (sinh ra ngay từ lượt gửi
    ĐẦU TIÊN, giữ nguyên qua mọi lần thử lại), server ghi nhớ các mã đã áp
    dụng và tự bỏ qua lượt gửi lại trùng mã thay vì cộng dồn số lượng lần
    2 — áp dụng cho cả quét số lượng (Gom Mã/Kiểm Đếm/Kiểm Soát) lẫn
    Gỡ Xác Nhận (gỡ xong gửi lại gặp "không tìm thấy" thì coi là THÀNH
    CÔNG, không báo lỗi — vì mục tiêu đã đạt được từ lần gửi đầu).
  - **"✈️ Bật/Tắt Offline Thủ Công" (nút riêng đầu mỗi tab Gom Mã/Kiểm
    Đếm/Kiểm Soát/Xác Nhận)**: dùng khi mạng VẪN CÒN nhưng yếu/hay rớt,
    muốn chủ động quét offline ngay để khỏi chờ timeout từng lượt. Bật →
    banner cảnh báo rõ + số lượt đang chờ đồng bộ luôn hiển thị, mọi thao
    tác vào thẳng hàng đợi (không gọi mạng) dùng ĐÚNG cơ chế chống trùng ở
    trên nên an toàn như offline tự nhiên (không có rủi ro trùng dữ liệu,
    chỉ có rủi ro thao tác — người khác xem tạm thời chưa thấy số liệu
    mới tới khi đồng bộ). Tắt → đồng bộ hết ngay lập tức. Công tắc KHÔNG
    tự nhớ qua lần đăng nhập/tải lại trang (cố ý, tránh quên đang bật rồi
    tưởng là lỗi hệ thống không đồng bộ).
  - **"Nhắc nhở mềm" khi đổi quầy kệ (MỚI, 12/2026)**: quầy kệ ĐANG MỞ
    (chưa bị Khoá) mà vừa quét có số liệu thật (chưa Xác Nhận) nay đổi
    sang quầy kệ KHÁC → hệ thống hỏi lại 1 lần trước khi đổi ("Quầy kệ
    ... vừa thao tác CHƯA được Xác Nhận. Bạn có chắc muốn chuyển sang quầy
    kệ khác không?") — bấm Huỷ thì giữ nguyên quầy kệ đang làm (không mất
    dữ liệu), bấm Đồng Ý thì đổi bình thường. KHÔNG chặn cứng như 🔒 Khoá
    Quầy Kệ — chỉ là lời nhắc, dành cho IT muốn ĐỂ MỞ hết quầy kệ (không
    dùng Khoá) nhưng vẫn muốn hạn chế nhân viên làm dở nhiều quầy kệ cùng
    lúc; dùng song song được với Khoá Quầy Kệ nếu IT vẫn muốn khoá riêng
    một số quầy.
- **Tab 7 "📊 Báo Cáo" (11/2026, SỬA LẠI theo đúng phản hồi người dùng)**:
  chọn 1 Kỳ ở bộ chọn "📅 Kỳ" đầu màn (liệt kê mọi Kỳ Gom Mã/Kiểm Kê, kể cả
  đã chốt) → 4 thẻ tổng hợp + biểu đồ cột theo mã hàng (Top 12 lệch nhiều
  nhất — bảng Chi Tiết dưới cùng liệt kê ĐẦY ĐỦ mọi mã) + biểu đồ donut
  tiến độ + nút "📊 Xuất Excel". **Mỗi Kỳ có báo cáo RIÊNG, ĐỘC LẬP — không
  còn tự trộn Gom Mã của 1 Kỳ khác vào báo cáo Kỳ Kiểm Kê như bản trước**
  (lỗi nghiệp vụ thật đã sửa): chọn 1 Kỳ Kiểm Kê thì CHỈ so Tồn Kho Hệ
  Thống/Kiểm Đếm (SL gốc)/Kiểm Soát (SL ghi đè nếu có)/SL Cuối Cùng của
  CHÍNH kỳ đó; chọn 1 Kỳ Gom Mã thì chỉ có 2 cột Tồn Kho Hệ Thống/SL Gom Mã.
  Màu biểu đồ CỐ ĐỊNH: Tồn Kho Hệ Thống xanh dương, Kiểm Đếm cam, Kiểm Soát/
  Cuối Cùng xanh ngọc (đã kiểm tra an toàn người mù màu).
  **Muốn so sánh NHIỀU Kỳ bất kỳ với nhau (VD Gom Mã với Kiểm Kê, hay vài Kỳ
  Kiểm Kê khác đợt) — MỞ RỘNG 12/2026 từ so sánh 1-vs-1 sang N-way (tối đa 6
  kỳ cùng lúc), theo yêu cầu người dùng "mở rộng so sánh NHIỀU kỳ cùng
  lúc"**: dùng riêng khung "📊 So Sánh Với Kỳ Khác" (mặc định rỗng — ô
  tìm-kiếm-chọn-nhiều, gõ tên Kỳ để thêm, bấm "×" trên từng thẻ để bỏ, tối
  đa 6 thẻ) → hiện 1 biểu đồ so sánh RIÊNG (mỗi Kỳ 1 màu CỐ ĐỊNH xuyên suốt:
  tím/hổ phách/hồng/xanh ngọc/xanh lá/xám/đỏ — tách biệt khỏi báo cáo
  chính) — bấm Xuất Excel lúc này có thêm sheet "So Sánh Kỳ" với 1 cột SL
  riêng cho MỖI Kỳ đã chọn. **Phạm vi xem**:
  không-Admin chỉ xem đúng siêu thị mình (áp dụng cho CẢ Kỳ chính lẫn Kỳ so
  sánh); Admin xem được mọi siêu thị VÀ thấy thêm khung "So Sánh Giữa Các
  Siêu Thị" (mỗi siêu thị dùng đúng Kỳ Kiểm Kê gần nhất của chính nó, không
  phụ thuộc Kỳ đang chọn) — Xuất Excel lúc này thêm sheet "So Sánh Siêu Thị".
  **"💰 Giá Trị Thừa/Thiếu" (12/2026, MỚI — theo yêu cầu người dùng "lấy
  phần tồn kho với cả phần giá sang để làm báo cáo xuất ra giá trị siêu
  thị thừa thiếu bao nhiêu")**: CHỈ Kỳ Kiểm Kê (có baseline Tồn Kho Hệ
  Thống để so — Kỳ Gom Mã không áp dụng) — tự tính thêm 1 thẻ tổng hợp +
  2 cột "Giá (Thường)"/"Giá Trị" trong bảng Chi Tiết, công thức mỗi mã
  hàng: (SL Cuối Cùng − Tồn Kho Hệ Thống) × Giá Thường, cộng dồn ra tổng
  Giá Trị Thừa (dương, xanh)/Thiếu (âm, đỏ) của cả siêu thị. Dùng ĐÚNG
  bảng giá offline đã có sẵn cho "💲 Kiểm Tra Giá" (Kiểm Soát Hàng Hóa) —
  **luôn dùng Giá Thường, KHÔNG dùng Giá Khuyến Mãi** (tránh giá trị dao
  động theo đợt khuyến mãi ngắn hạn). Mã hàng CHƯA có giá lưu sẵn (siêu
  thị chưa từng mở "Kiểm Tra Giá" cho đúng mã đó) thì **BỎ QUA khỏi tổng**
  (không suy diễn/mặc định giá 0), nêu rõ "chưa có giá" ngay trên dòng đó
  + đếm số mã còn thiếu trên thẻ tổng hợp — hệ thống KHÔNG tự gọi API đối
  tác đồng bộ ngay lúc xem báo cáo (sẽ chậm nếu nhiều mã), chỉ âm thầm
  kích hoạt đồng bộ NỀN để lần xem SAU đầy đủ hơn (y hệt cơ chế "Kiểm Tra
  Giá" đã có). Admin còn thấy thêm bảng xếp hạng "💰 Giá Trị Thừa/Thiếu
  Theo Siêu Thị" (RIÊNG, không gộp vào biểu đồ cột "So Sánh Giữa Các Siêu
  Thị" vì SL và Tiền khác đơn vị) — xếp từ siêu thị THIẾU nhiều nhất lên
  đầu để thấy ngay cần chú ý siêu thị nào; Xuất Excel có thêm đúng 2 cột
  này ở cả sheet Chi Tiết lẫn So Sánh Siêu Thị.

### 4.5. Nhân Sự

Nhóm module đội Nhân Sự quản lý + toàn công ty tương tác gián tiếp (cơ cấu tổ
chức ảnh hưởng tới ai duyệt gì ở các module khác, KPI, onboarding/offboarding
nhân sự mới/nghỉ việc).

#### 4.5.1. Cơ Cấu Tổ Chức (Versioned) & Cấu Hình Luồng Đánh Giá KPI Theo Vị Trí

**Nhân Sự → Cơ Cấu Tổ Chức** — **vai trò**: đây là "bộ não" phía sau xác định
ai là quản lý trực tiếp của ai, và ai đánh giá KPI cho ai — hầu hết nhân viên
không thao tác trực tiếp ở đây, nhưng kết quả của nó ảnh hưởng ngầm tới nhiều
module khác (Quản Lý Trực Tiếp dùng ở nhiều luồng duyệt, người đánh giá KPI).
Là 1 cây tổ chức **CÓ PHIÊN BẢN** (mỗi lần sửa cơ cấu là 1 bản nháp riêng,
không ảnh hưởng ngay tới hệ thống đang chạy) và **luồng đánh giá KPI cấu hình
theo đúng vị trí trong cây**.

- **Vòng đời 1 phiên bản cây**: **Nháp (DRAFT)** — sửa thoải mái, chưa ảnh
  hưởng gì tới hệ thống → **Đang áp dụng (APPLIED)** — luôn đúng 1 bản duy
  nhất tại một thời điểm, bấm "Áp dụng" sẽ tự chuyển bản đang áp dụng trước đó
  (nếu có) sang → **Lưu trữ (ARCHIVED)** — chỉ xem, so sánh, không sửa được
  nữa. Muốn sửa tiếp cây đang chạy → bấm "Tạo bản nháp mới" (nhân bản từ bản
  đang áp dụng), sửa xong thì "Kiểm tra hợp lệ" rồi "Áp dụng". **Xoá bản nháp
  không dùng nữa (9/2026)**: tạo thử/nhân bản nhầm 1 bản Nháp muốn dọn đi thì
  chọn đúng bản đó ở dropdown Phiên bản → bấm "🗑️ Xoá Bản Nháp Này" — CHỈ
  xoá được bản đang ở trạng thái Nháp (khôi phục được qua Thùng Rác nếu cần),
  bản Đã áp dụng không bao giờ xoá được. **Xoá TẤT CẢ bản Nháp cùng lúc
  (11/2026, theo yêu cầu người dùng "xóa tất cả các cái định biên này đi...
  làm lại từ đầu")**: khi có nhiều bản Nháp rác tích lại (VD tạo thử/nhân bản
  nhầm nhiều lần), bấm nút **"🗑️ Xoá Tất Cả Bản Nháp"** cạnh nút "Xoá Bản
  Nháp Này" để xoá hết TOÀN BỘ bản Nháp hiện có trong 1 lượt, không cần chọn
  và xoá từng bản một — dùng chung quyền Quản Lý Cơ Cấu Tổ Chức (không cần
  quyền riêng, vì xoá Nháp vốn không có rủi ro mất lịch sử). Bản Đang Áp Dụng
  và bản Lưu Trữ KHÔNG bị ảnh hưởng gì (vẫn giữ nguyên nguyên tắc bất biến —
  chỉ Nháp mới xoá được). **Xoá vĩnh viễn bản Lưu Trữ
  (10/2026, theo yêu cầu người dùng "lỡ Áp Dụng nhầm, muốn xoá tránh rác dữ
  liệu")**: lỡ bấm "Áp dụng" nhầm bản không mong muốn thì KHÔNG mất dữ liệu —
  bản đúng chỉ bị đẩy xuống Lưu Trữ, khôi phục bằng cách chọn lại bản đúng đó
  ở dropdown → "Tạo Bản Nháp Mới" → "Áp Dụng Phiên Bản Này" lại. Bản bị áp
  dụng nhầm sau đó chỉ còn nằm "rác" trong danh sách — người có quyền RIÊNG
  **"Xoá Vĩnh Viễn Phiên Bản Lưu Trữ"** (`orgChartDeleteArchived`, Hệ Thống →
  Phân Quyền → Nhân Sự, mặc định KHÔNG ai có, admin phải gán tay — TÁCH RIÊNG
  khỏi quyền Quản Lý Cơ Cấu Tổ Chức thường vì không hoàn tác được) mới thấy
  nút **"🗑️ Xoá Vĩnh Viễn Bản Lưu Trữ Này"** khi đang xem 1 bản Lưu Trữ — bấm
  vào phải xác nhận 2 lớp (cảnh báo + gõ lại đúng tên phiên bản). Vẫn KHÔNG
  BAO GIỜ xoá được bản đang Áp Dụng.
- **✨ Tạo Bản Mới (Trống) (11/2026, theo yêu cầu người dùng "thêm một tính
  năng tạo bản mới mà sạch luôn để mình có thể làm lại đầu")**: nút "+ Tạo
  Bản Nháp Mới" LUÔN nhân bản (clone) toàn bộ cây từ bản đang áp dụng — không
  có cách nào bắt đầu lại từ con số 0 khi dữ liệu cây hiện tại đã rối/sai quá
  nhiều, kể cả xoá hết bản Nháp cũ cũng không giúp được vì bản tiếp theo vẫn
  tự kế thừa y nguyên từ bản đang áp dụng. Nút **"✨ Tạo Bản Mới (Trống)"**
  (cạnh nút "+ Tạo Bản Nháp Mới") giải quyết đúng nhu cầu này: tạo 1 bản Nháp
  HOÀN TOÀN TRỐNG, CHỈ có đúng 1 node gốc "Công Ty" — KHÔNG sao chép Phòng
  Ban/Vị Trí nào từ bất kỳ bản nào (khác hẳn "+ Tạo Bản Nháp Mới"), rồi tự
  thêm lại cây từ đầu trên bản Nháp mới này. Các bản/phiên bản khác (đang áp
  dụng, Nháp cũ, Lưu trữ) giữ nguyên, không bị ảnh hưởng gì — dùng được bất
  cứ lúc nào, không chỉ khi chưa có bản nào (khác nút "Khởi Tạo" chỉ dùng
  đúng 1 lần lúc chưa có phiên bản nào). Dùng chung quyền Quản Lý Cơ Cấu Tổ
  Chức (không cần quyền riêng, vì tạo bản Nháp vốn không có rủi ro mất dữ
  liệu — các bản khác không hề bị đụng tới).
- **🔧 Buộc Gỡ & Xoá Vị Trí (11/2026, theo yêu cầu người dùng "đổi tên vị trí
  rồi vẫn gắn vào, muốn xóa đi kể cả gắn vào thì tự động remove người ra khỏi
  vị trí luôn")**: bình thường bấm "🗑️ Xoá" trên 1 node (Phòng Ban/Vị Trí) ở
  bản Nháp mà trong nhánh đó (node + toàn bộ con) còn nhân viên đang giữ sẽ bị
  CHẶN — phải tự chuyển nhân viên sang vị trí khác trước. Lưu ý: ĐỔI TÊN 1 Vị
  Trí (sửa nhãn hiển thị) KHÔNG làm nhân viên tự rời khỏi vị trí đó — mã định
  danh vị trí (`positionKey`) không đổi theo tên, nên vẫn bị chặn xoá dù đã
  đổi tên. Người có quyền RIÊNG **"🔧 Buộc Gỡ & Xoá Vị Trí"**
  (`orgChartForceUnassignDelete`, Hệ Thống → Phân Quyền → Nhân Sự, mặc định
  KHÔNG ai có) khi gặp thông báo chặn này sẽ được hỏi thêm có muốn **Buộc Gỡ &
  Xoá** không — xác nhận thì hệ thống tự gỡ CHỨC VỤ (trong Hồ Sơ Nhân Sự) của
  mọi người đang giữ bất kỳ vị trí nào trong nhánh đó, ghi vào lịch sử chức vụ
  của họ, rồi mới xoá node. **Giới hạn quan trọng**: chỉ tự gỡ được chức vụ
  gán qua Hồ Sơ Nhân Sự — nếu còn TÀI KHOẢN ĐĂNG NHẬP (Phân Quyền) có Chức
  Danh/Phòng Ban đang khớp đúng vị trí đó (không qua Hồ Sơ Nhân Sự), vẫn bị
  chặn cứng và báo rõ đúng tài khoản nào — phải vào Hệ Thống → Quản Trị Người
  Dùng tự đổi Chức Danh/Phòng Ban của tài khoản đó trước, hệ thống KHÔNG tự
  sửa tài khoản đăng nhập để tránh ảnh hưởng phân quyền/luồng duyệt đang cấu
  hình riêng cho tài khoản đó. Hành động KHÔNG hoàn tác được (gỡ chức vụ + xoá
  node cùng lúc).
- **Sửa định biên TRONG kỳ hiện tại, không bắt đầu kỳ mới (11/2026, theo yêu
  cầu người dùng)** — phân biệt rõ 2 tình huống: (1) trong năm/kỳ hiện tại chỉ
  cần CHỈNH LẠI định biên đang áp dụng (VD sửa 1 lỗi nhỏ), muốn giữ nguyên
  ngày "Áp dụng từ" của kỳ, không coi là bắt đầu kỳ mới; (2) sang năm/kỳ khác,
  áp dụng 1 định biên THẬT MỚI để so sánh năm này với năm khác — tình huống
  này vẫn đóng dấu ngày mới như trước giờ. Đang xem bản **Đang áp dụng** →
  bấm nút **"✏️ Sửa Bản Đang Áp Dụng"** (cạnh nút "+ Tạo Bản Nháp Mới") — tự
  tạo 1 bản Nháp nhân bản từ đúng bản đang áp dụng (đặt tên gợi ý "Chỉnh sửa –
  <tên bản gốc>"), sửa cây xong thì bấm **"Kiểm tra hợp lệ"** như thường. Lúc
  "Áp dụng", nếu bản nháp này VẪN đang bắt nguồn trực tiếp từ đúng bản đang
  áp dụng hiện tại (chưa có ai khác áp dụng 1 bản khác chen vào giữa lúc đó),
  sẽ thấy THÊM nút **"✅ Áp Dụng (Giữ Nguyên Ngày — Sửa Trong Kỳ)"** cạnh nút
  "✅ Áp Dụng Phiên Bản Này" thường — bấm nút này thì "Áp dụng từ" giữ ĐÚNG
  ngày cũ của kỳ hiện tại; vẫn bấm nút Áp Dụng thường như mọi khi nếu thật sự
  muốn bắt đầu 1 kỳ mới (đóng dấu ngày hôm nay). Nếu dữ liệu đã đổi khác giữa
  lúc tạo nháp và lúc áp dụng (người khác vừa áp dụng 1 bản khác), hệ thống
  tự ẨN nút Giữ Nguyên Ngày (hoặc báo lỗi rõ nếu cố gọi) để tránh gán nhầm
  ngày — tải lại trang, kiểm tra lại rồi làm lại từ bước Sửa Bản Đang Áp Dụng.
  **Vẫn KHÔNG cho sửa trực tiếp cây đang Áp Dụng** — 2 nút trên chỉ là lối tắt
  tiện lợi trên cơ chế Nháp → Áp Dụng sẵn có, không đổi quy tắc bất biến này.
- **Tải Mẫu/Nhập/Xuất Excel (10/2026, theo yêu cầu người dùng; viết lại HOÀN
  TOÀN 11/2026 — bỏ hẳn "Mã Node", theo yêu cầu người dùng "mã node hơi phức
  tạp cho nhân sự")** — bên cạnh cách dựng cây bằng tay (Thêm/Sửa từng node),
  HR có thể chuẩn bị cả cây trong 1 file Excel rồi nhập 1 lần: bấm **"📤 Nhập
  Excel (Bản Nháp Mới)"** ở thanh Phiên bản → tải file mẫu (nút trong khung
  cảnh báo của màn nhập) → điền, mỗi DÒNG mô tả ĐÚNG **1 Phòng Ban** (để
  trống cột "Chức Danh") HOẶC ĐÚNG **1 Vị Trí** (điền "Chức Danh") → chọn
  file, xem trước kết quả đọc được (từng dòng + lỗi nếu có) → đặt tên phiên
  bản → "Xác Nhận Nhập".
  - **KHÔNG còn "Mã Node"/"Mã Node Cha"** — thay bằng 5 cột **"Cấp 1".."Cấp
    5"** (TÊN THẬT của Phòng Ban/Khối, không phải mã tự đặt), điền LIÊN TỤC
    từ Cấp 1 (không bỏ trống 1 cấp giữa chừng rồi điền cấp sâu hơn). Dòng
    Phòng Ban: cấp SÂU NHẤT có điền = TÊN của chính Phòng Ban đó (VD muốn
    tạo "Ban Lễ Tân" bên trong "Phòng Hành Chính" thì Cấp 1 = "Phòng Hành
    Chính", Cấp 2 = "Ban Lễ Tân"). Dòng Vị Trí: Cấp 1".."Cấp 5" là đường dẫn
    Phòng Ban CHỨA vị trí đó (để TRỐNG HẾT nếu vị trí nằm thẳng dưới Công Ty,
    VD "Tổng Giám Đốc"). Hệ thống tự nhận 2 dòng có CÙNG 1 chuỗi tên ở các
    cột Cấp là CÙNG 1 Phòng Ban (không tạo trùng) — HR chỉ cần gõ LẶP LẠI
    đúng tên Phòng Ban có sẵn trên mọi dòng Vị Trí thuộc Phòng Ban đó, không
    cần nghĩ mã/nối tay quan hệ cha-con nào cả. Tối đa **5 cấp** Phòng Ban
    (đủ dùng cho mọi cấu trúc thực tế).
  - **"Mã Phòng Ban Hệ Thống"/"Thứ Tự Hiển Thị"** của 1 Phòng Ban chỉ cần
    điền 1 LẦN trên dòng Phòng Ban tương ứng — không bắt buộc, không cần lặp
    lại ở các dòng Vị Trí con; không có dòng Phòng Ban riêng thì Phòng Ban đó
    vẫn được TỰ TẠO (ngầm định) khi có Vị Trí nào nhắc tới, chỉ là không gắn
    được Mã Phòng Ban Hệ Thống cho nó.
    **Lưu ý quan trọng (v30.41)**: 1 Phòng Ban/Siêu Thị THIẾU "Mã Phòng Ban Hệ
    Thống" thì MỌI Vị Trí nằm trực tiếp dưới nó sẽ hiện **"chưa có ai giữ"**
    trên "🌳 Sơ Đồ Tổ Chức" dù thực tế đã có người đúng Chức Danh + Phòng Ban
    đó (hệ thống không đoán bừa được đơn vị nào để so khớp — xem lỗi đã vá
    bên dưới). Nếu thấy 1 vị trí lẽ ra phải có người mà lại hiện "chưa có ai
    giữ", việc đầu tiên cần kiểm tra là Phòng Ban/Siêu Thị chứa nó đã gắn
    đúng "Mã Phòng Ban Hệ Thống" (khớp đúng mã Phòng Ban/Siêu Thị thật trong
    hệ thống) chưa — sửa trực tiếp trên cây (nút "✏️ Sửa" node đó) là xong,
    không cần nhập lại cả cây.
  - **Tên "Công Ty" (gốc cây) KHÔNG điền được qua file này** — bản Nháp mới
    luôn có gốc tên mặc định "Công Ty" (giống hệt nút "✨ Tạo Bản Mới
    (Trống)"), sửa lại tên gốc bằng nút "✏️ Sửa" trên cây sau khi nhập xong,
    giống sửa tên bất kỳ Phòng Ban nào khác.
  **Vẫn giữ nguyên 2 điểm KHÁC HẲN mọi Excel nhập khác trong hệ thống (VPP/
  Ngân Sách/Hồ Sơ Nhân Sự...) từ bản gốc 10/2026**:
  1. **LUÔN tạo 1 bản Nháp (DRAFT) HOÀN TOÀN MỚI** dựng lại từ nội dung file
     — không bao giờ gộp/chèn vào bản nháp đang mở sẵn, dù đang xem bản nháp
     nào ở dropdown. Muốn "sửa tiếp" 1 cây đã có, xuất Excel bản đó ra, sửa
     trong file rồi nhập lại thành bản nháp mới, không mất bản cũ (vẫn còn
     nguyên trong lịch sử phiên bản).
  2. **Kiểm tra TẤT CẢ-HOẶC-KHÔNG-GÌ**: vì 1 dòng sai có thể làm hỏng cả cây
     (mã cha trỏ sai, thiếu/thừa gốc, vòng lặp...), hệ thống validate TOÀN BỘ
     file trước — còn bất kỳ lỗi nào (dù chỉ 1 dòng) thì KHÔNG tạo bản nháp
     nào cả, phải sửa lại file và nhập lại từ đầu (khác hẳn Excel Hồ Sơ Nhân
     Sự.../Ngân Sách... vốn "bỏ qua dòng lỗi, vẫn nhập dòng hợp lệ").
  Xuất Excel bấm **"📊 Xuất Excel (Bản Đang Xem)"** — xuất đúng bản đang chọn
  ở dropdown (Nháp/Đang áp dụng/Lưu trữ đều xuất được), theo đúng layout file
  mẫu nên có thể tải về, sửa, nhập lại thành vòng lặp tải-sửa-nhập. Cả 2 nút
  chỉ hiện với quyền `orgChartManage`/admin (xem, xuất mở rộng hơn theo
  `requireView`), giống các quyền thao tác cây khác ở mục này.
  - **Cột "Định Biên Nhân Sự" (11/2026, theo yêu cầu người dùng "nhập luôn
    định biên từng vị trí, khỏi phải sửa từng người một sau khi nhập")** —
    file mẫu/nhập/xuất có thêm cột này, chỉ áp dụng cho dòng Vị Trí (dòng có
    điền "Chức Danh"), để trống = chưa đặt kế hoạch, chỉ nhận số nguyên không
    âm. Điền
    ngay trong lúc dựng cây bằng Excel là xong Định Biên luôn cho mọi Vị
    Trí trong 1 lần nhập — không cần mở lại từng Vị Trí ở modal "Sửa Vị
    Trí" (ô "Định Biên") để gõ tay sau đó. Xuất Excel 1 bản đã có cũng kèm
    theo Định Biên hiện tại của từng Vị Trí (phục vụ vòng lặp tải-sửa-nhập
    ở trên). Đây là CÙNG 1 field `headcountQuota` đã dùng cho Báo Cáo Định
    Biên Nhân Sự (mục bên dưới) — không phải khái niệm mới, chỉ thêm đường
    nhập hàng loạt qua Excel.
- **Cây gồm 3 loại node**: **Công ty** (gốc, duy nhất), **Phòng Ban** (tên tự
  gõ, có thể gắn với 1 phòng ban/siêu thị thật có sẵn trong hệ thống để dùng
  làm căn cứ so khớp — không bắt buộc), **Vị Trí** (chức danh — tên hiển thị
  tự ghép "<Chức danh> <Tên phòng ban chứa nó>", trừ vị trí đánh dấu "không
  thuộc phòng ban nào" như Tổng Giám Đốc thì chỉ hiện đúng chức danh). Mỗi
  **Vị Trí** còn có thể gắn thêm **"Vị Trí Làm Việc"** (🏢 Văn phòng / 🏪 Siêu
  Thị, tuỳ chọn) — dùng để tự đồng bộ mô hình chấm công (module Công & Phép)
  xuống tài khoản khi HR gán chức vụ này cho ai đó ở Hồ Sơ Nhân Sự (mục 4.5.3).
- **Đổi tên sub-tab (11/2026, theo yêu cầu người dùng "tách cơ cấu tổ chức ra
  khỏi định biên")**: tab "🌳 Sơ Đồ Tổ Chức" (cây thụt lề, đủ cả Vị Trí +
  định biên, như mô tả ở trên) nay gọi là **"🧩 Định Biên Nhân Sự"** — chức
  năng giữ nguyên 100%, chỉ đổi tên cho đúng bản chất. Bấm **"✅ Áp Dụng Phiên
  Bản Này"** từ 11/2026 **KHÔNG còn tự chuyển sang tab Sơ Đồ** nữa (đảo lại
  quyết định 10/2026 cũ) — vẫn ở đúng tab đang xem sau khi Áp Dụng.
- **Sub-tab "🖼️ Cây Sơ Đồ Tổ Chức" (viết lại hoàn toàn 11/2026)** — thay cho
  "Sơ Đồ Trực Quan" cũ (trước đây tự suy sơ đồ từ chính cây Định Biên). Giờ là
  **1 cây Phòng Ban/Siêu Thị HOÀN TOÀN RIÊNG**, độc lập 100% với tab "🧩 Định
  Biên Nhân Sự" bên cạnh — không versioning, không DRAFT/APPLIED, thêm/xoá
  Phòng Ban là **lưu ngay**. Cách dùng: ở khung trái, gõ tên Phòng Ban/Siêu
  Thị + chọn "Thuộc vào" (Phòng Ban cha, hoặc để trống = node gốc — có thể có
  NHIỀU node gốc song song, không bắt buộc đúng 1 "Công Ty" như cây Định
  Biên), bấm "➕ Thêm Vào Sơ Đồ" — sơ đồ bên phải **TỰ VẼ LẠI NGAY**. Bấm ✕
  cạnh 1 Phòng Ban để xoá (xoá luôn mọi Phòng Ban con bên trong — cascade).
  Xem trực tiếp ngay trên màn, bấm **"🖼️ Tải Ảnh (PNG)"** hoặc **"⬇️ Tải SVG
  (Vector)"** để tải về máy (vẽ bằng SVG thuần phía trình duyệt, không qua
  server). Vì tách biệt hoàn toàn khỏi cây Định Biên, sơ đồ chắc chắn không
  bao giờ lẫn Vị Trí/định biên vào hình.
- **"↔️ Ngang / ↕️ Dọc" (từ 11/2026, theo yêu cầu người dùng, SỬA LẠI cùng
  tháng theo phản hồi)** — chọn chiều vẽ khối cho **TỪNG Phòng Ban RIÊNG**
  (không phải 1 công tắc chung cho cả sơ đồ như bản đầu tiên). Mặc định
  **"↔️ Ngang"** (hành vi gốc, khung rộng, chữ đọc xuôi). 2 cách đổi chiều:
  (1) lúc **thêm mới** — form "➕ Thêm Phòng Ban / Siêu Thị" có khối "Chiều
  khối (riêng Phòng Ban này)", chọn Ngang/Dọc rồi mới bấm "➕ Thêm Vào Sơ Đồ";
  (2) với Phòng Ban **đã có sẵn** — bấm nút ↔️/↕️ nhỏ cạnh mỗi dòng trong danh
  sách khung trái (nút đang tô đậm = chiều hiện tại), lưu ngay. Chọn "↕️ Dọc"
  khi 1 Phòng Ban cụ thể cần khung hẹp lại để xếp sát nhiều Phòng Ban cùng cấp
  hơn — khung đó thu hẹp, chữ bên trong XOAY 90° đọc từ dưới lên, chiều cao
  khung tự co giãn theo đúng độ dài tên (cắt "…" nếu tên quá dài); CÁC Phòng
  Ban khác trên cùng sơ đồ giữ nguyên chiều của chúng, không bị ảnh hưởng.
  Tải PNG/SVG hoạt động bình thường với sơ đồ có cả 2 chiều trộn lẫn.
- **"Ai đang giữ 1 vị trí" được suy ra ĐỘNG, không lưu riêng** — khớp đúng
  Phòng Ban + Chức Danh hiện tại của từng nhân viên (2 trường đã có sẵn trên
  hồ sơ Người Dùng) với vị trí đó trong cây đang áp dụng. Đổi phòng ban/chức
  danh của 1 nhân viên ở màn Người Dùng là đủ để họ "chuyển vị trí" trong cây.
  Việc so khớp này chỉ dùng dữ liệu hồ sơ/tài khoản (Phòng Ban + Chức Danh,
  hoặc Hồ Sơ Nhân Sự gán chức vụ trực tiếp) — **không liên quan gì tới Phân
  Quyền**, 2 việc hoàn toàn tách biệt.
  **LỖI ĐÃ VÁ (v30.41)**: trước đây, nếu Phòng Ban/Siêu Thị chứa vị trí đó
  CHƯA gắn "Mã Phòng Ban Hệ Thống" (xem lưu ý ở mục nhập Excel phía trên),
  hệ thống lại hiện ra TẤT CẢ người có cùng Chức Danh trên TOÀN CÔNG TY (VD 1
  siêu thị hiện ra hàng chục "Giám Đốc Siêu Thị" của mọi siêu thị khác) thay
  vì hiện đúng "chưa có ai giữ" — đã sửa lại đúng: không xác định được đúng
  Phòng Ban/Siêu Thị thì không khớp ai, không suy diễn bừa.
- **Quản Lý Trực Tiếp tự động cập nhật khi Áp Dụng 1 phiên bản** — ngay khi
  bấm "Áp dụng", hệ thống tự tính lại `managerUsername` cho từng nhân viên
  (= ai đang giữ vị trí CHA của vị trí họ đang giữ), CHỈ khi tra ra được ĐÚNG
  1 người; trường hợp vị trí cha chưa ai giữ hoặc có nhiều hơn 1 người cùng
  giữ thì **giữ nguyên** Quản Lý Trực Tiếp cũ và liệt kê rõ trong màn "Kết Quả
  Áp Dụng" để admin xử lý thủ công (KHÔNG suy đoán bừa).
- **Nút "🔄 Đồng Bộ Quản Lý Trực Tiếp"** (thanh công cụ, chỉ hiện khi có
  quyền `orgChartManage` VÀ bản đang APPLIED) — tính lại `managerUsername` cho
  toàn bộ nhân viên theo ĐÚNG cây đang áp dụng hiện tại, **KHÔNG cần tạo bản
  nháp mới rồi Áp dụng lại**. Dùng khi HR chỉ đổi Phòng Ban/Chức Danh của 1
  nhân viên ở màn "Sửa Người Dùng" (thăng chức/điều chuyển nhẹ) — thao tác đó
  không tự động chạy lại cơ chế tính `managerUsername` (chỉ chạy lúc "Áp
  dụng" 1 phiên bản cây), nên vị trí họ vừa chuyển tới sẽ không có
  `managerUsername` đúng cho tới khi bấm nút này. Cùng logic/cùng màn "Kết
  Quả Áp Dụng" như khi Áp Dụng phiên bản (liệt kê rõ trường hợp không tra ra
  đúng 1 người để admin xử lý thủ công).
- **Xoá 1 node bị chặn nếu còn người đang giữ** — phải chuyển nhân viên đó
  sang vị trí/phòng ban khác trước.
- **"Kiểm tra hợp lệ"** trước khi áp dụng, phát hiện: node cha không tồn tại;
  vị trí bị xoá khỏi bản nháp nhưng bản đang áp dụng vẫn còn người giữ; nhiều
  hơn 1 node "Trưởng phòng" cùng phòng ban đều có người giữ.
- **Cấu Hình Luồng Đánh Giá KPI** (sub-tab riêng, quyền `orgChartManage` HOẶC
  quyền `kpiFlowConfigManage` — tách riêng để giao được cho người chỉ tinh
  chỉnh luồng KPI mà không có quyền sửa cây tổ chức): mỗi khi Áp Dụng 1 phiên
  bản, hệ thống **tự sinh quan hệ "vị trí cha đánh giá vị trí con"** cho mọi
  cặp Vị Trí-Vị Trí kề nhau (chỉ điền chỗ trống). Có thể **thêm quan hệ thủ
  công** ngoài cây báo cáo hành chính và **xoá bất kỳ quan hệ nào**. Tra cứu
  nhanh "ai đang đánh giá KPI cho 1 nhân viên" qua ô tìm kiếm ngay trong màn
  này.
  **Tự dọn quan hệ tự sinh lỗi thời khi đổi cha (từ 9/2026)**: mỗi lần Áp
  Dụng, ngoài việc thêm quan hệ còn thiếu như trên, hệ thống nay còn tự
  **XOÁ** quan hệ tự sinh đã lỗi thời khi 1 vị trí bị chuyển sang cấp trên
  khác giữa 2 lần Áp Dụng — trước đây quan hệ CŨ vẫn tồn tại song song với
  quan hệ MỚI, khiến quản lý CŨ tiếp tục có quyền đánh giá KPI của nhân viên
  đã chuyển sang quản lý khác ("2 người cùng chấm 1 người"). Quan hệ thêm
  THỦ CÔNG (không theo cây báo cáo hành chính) không bao giờ bị đụng vào.
- **📋 Báo Cáo Định Biên Nhân Sự (10/2026, theo yêu cầu người dùng "biết được
  định biên hiện tại, định biên cần tuyển")** — nút riêng ở thanh công cụ,
  hiện cho ai xem được version (cùng quyền `requireView` như xem cây):
  - **Định Biên**: số chỗ được duyệt cho 1 **Vị Trí**, admin/HR tự đặt tay
    ngay trong modal Sửa Vị Trí (ô "Định Biên (tuỳ chọn)", số nguyên ≥ 0) —
    **field hoàn toàn mới**, không suy ra được từ dữ liệu vận hành sẵn có. Để
    trống (không hiện "0") nếu chưa đặt kế hoạch cho vị trí đó.
  - **Thực Tế**: tính **ĐỘNG mỗi lần mở báo cáo**, KHÔNG lưu gì thêm, gồm 3
    cột con: **Đang Làm Việc** (hồ sơ Hồ Sơ Nhân Sự đang gán đúng vị trí đó,
    trạng thái Đang làm việc) + **Đang Bàn Giao Nghỉ Việc** (đang có quy
    trình Offboarding CHƯA hoàn tất — xem "Quy Trình Nhân Sự", KHÔNG liên
    quan tới field nào trên chính hồ sơ) + **Thai Sản/Nghỉ Ốm** (trạng thái
    Đang nghỉ phép dài hạn — hệ thống hiện GỘP CHUNG 1 cột, chưa tách được 2
    lý do riêng). **KHÔNG gồm Kiêm Nhiệm/Full Time/Part Time** (11/2026 ĐỢT
    3 + đợt sau — xem ngay dưới).
  - **"Thai Sản/Nghỉ Ốm" TỰ ĐỘNG đồng bộ với "Tình trạng làm việc hiện tại
    (chi tiết)" (11/2026, vá lỗ hổng thật người dùng phát hiện)** — trước
    đây field "Tình trạng làm việc hiện tại (chi tiết)" ở Hồ Sơ Nhân Sự
    (chọn "Nghỉ thai sản"/"Nghỉ ốm dài ngày"/"Không lương"/"Hưu trí"/"HĐ thứ
    2"/"Khác") và trạng thái hồ sơ (Đang làm việc/Nghỉ dài hạn — field báo
    cáo định biên THẬT SỰ đếm theo) là **2 field HOÀN TOÀN ĐỘC LẬP**: HR chỉ
    điền chi tiết mà quên bấm chuyển trạng thái thì báo cáo vẫn tính người
    đó như đang đi làm bình thường. Từ nay, chọn 1 trong 3 giá trị **"Nghỉ
    thai sản"/"Nghỉ ốm dài ngày"/"Không lương"** ở "Tình trạng làm việc hiện
    tại (chi tiết)" sẽ **TỰ ĐỘNG** chuyển trạng thái hồ sơ sang "Nghỉ dài
    hạn" ngay — không cần bấm thêm bước nào, và báo cáo định biên tự đếm
    đúng ngay lần xem kế tiếp. Đổi chi tiết sang giá trị khác (hoặc xoá) thì
    tự trả về "Đang làm việc"; hết hạn "Đến ngày" (nếu có đặt) mà HR quên
    đổi tay thì có job hằng ngày tự trả lại "Đang làm việc" giúp. **HR tự
    bấm tay đổi trạng thái (nút "Chuyển Nghỉ Dài Hạn"/"Chuyển Đang Làm
    Việc") LUÔN được ưu tiên** — một khi đã tự tay đổi, cơ chế tự động ở
    trên sẽ không còn tự ý đổi lại nữa cho hồ sơ đó.
  - **Kiêm Nhiệm (11/2026, tách hẳn khỏi Thực Tế từ ĐỢT 3)**: tính hệ số
    ×0.5/người, lấy từ "Vị Trí Kiêm Nhiệm" đã gán ở hồ sơ Người Dùng — hiện
    THÀNH CỘT RIÊNG, hoàn toàn độc lập với Thực Tế/Chênh Lệch, chỉ để
    tham khảo/báo cáo (vẫn cộng tổng theo đúng cấp cây như các cột khác).
    Lý do tách hẳn ra (theo đúng phản hồi người dùng khi xem ảnh demo thật
    với số liệu cụ thể, phát hiện bản demo lần đầu vẫn sai): "cột thực tế
    bạn ko nên cộng kiêm nhiệm vào. Báo cáo định biên lấy từ cấu hình định
    biên nhân sự mà trên cấu hình này ko có kiêm nhiệm, kiêm nhiệm chỉ có ở
    hồ sơ nhân sự nên cột thực tế là cột không có kiêm nhiệm" — Định Biên là
    cấu hình trên CHÍNH node Vị Trí của Cơ Cấu Tổ Chức (không có khái niệm
    kiêm nhiệm), còn Kiêm Nhiệm là dữ liệu gán ở Hồ Sơ Nhân Sự/Người Dùng,
    2 nguồn khác hẳn nhau nên không nên gộp chung vào 1 cột Thực Tế.
  - **2 cột tách riêng còn lại (11/2026)**: "Đang Bàn Giao Nghỉ Việc"/
    "Thai Sản-Nghỉ Ốm" cũng hiện THÀNH CỘT RIÊNG ngay sau cột "Thực Tế" (cả
    màn xem lẫn file Excel xuất ra) để xem chi tiết từng thành phần mà không
    cần tính nhẩm.
  - **"Full Time"/"Part Time" (11/2026, theo yêu cầu người dùng "thêm 2 cột
    hợp đồng part time/full time")**: đếm theo danh mục **"Hình thức làm
    việc"** ở Hồ Sơ Nhân Sự (khớp chứa chữ "Full"/"Part", không phân biệt
    hoa/thường — chịu được nếu đổi cách viết hoa/gạch ngang, miễn còn giữ
    đúng chữ gốc) — cùng triết lý Kiêm Nhiệm: 2 cột này **CHỈ để tham khảo/
    báo cáo**, hoàn toàn độc lập với Thực Tế/Chênh Lệch, không cộng/trừ gì
    vào 2 cột đó. Hồ sơ không khớp cả 2 (rỗng, hoặc danh mục đổi hẳn sang
    giá trị khác không còn chữ Full/Part) không rơi vào cột nào.
  - **"Đang Thử Việc" (11/2026, ĐỔI NGUỒN theo phản hồi TRỰC TIẾP của người
    dùng sau khi dùng thật)**: đếm theo **Quy Trình Onboarding** của đúng
    nhân viên đang giữ vị trí đó — `processType = ONBOARDING` VÀ `Trạng
    thái = Đang thực hiện (IN_PROGRESS)`. Quyết định ban đầu (đọc từ Hợp
    Đồng Lao Động, `Loại hợp đồng = Thử việc` + `Trạng thái = Đang hiệu
    lực`) bị người dùng phát hiện **không phản ánh đúng thực tế sử dụng**:
    Hợp Đồng Lao Động loại Thử việc chỉ tự tạo/kích hoạt khi HR hoàn thành
    đúng 2 việc checklist cụ thể trong Onboarding ("Gửi thư mời nhận việc &
    hợp đồng lao động" rồi "Đón tiếp, ký hợp đồng chính thức") — trong thực
    tế hầu như không làm đủ 2 bước này nên cột gần như luôn ra 0 dù nhân
    viên rõ ràng đang thử việc. Nay đếm thẳng theo quy trình Onboarding:
    vào "Đang Thử Việc" ngay khi tạo Onboarding, **tự mất khỏi cột này**
    khi quy trình **Hoàn Tất** (qua thử việc/lên chính thức) hoặc bị **Huỷ/
    Chấm Dứt Thử Việc** (status chuyển COMPLETED/CANCELLED) — không cần
    thêm bước tạo Hợp Đồng Lao Động riêng mới thấy số đúng. Cùng triết lý
    Kiêm Nhiệm/Full Time/Part Time: CHỈ để tham khảo/báo cáo, không ảnh
    hưởng Thực Tế/Chênh Lệch. Muốn 1 người không còn tính vào cột này
    trước khi quy trình tự Hoàn Tất (nghỉ ngang/không đạt thử việc) — bấm
    **"❌ Huỷ Quy Trình"** ngay trong Chi Tiết quy trình Onboarding đó (luôn
    dùng được, không cần đã có Hợp Đồng Lao Động nào), hoặc **"✏️ Chấm Dứt
    Thử Việc"** (mục 4.5.4 Hợp Đồng Lao Động, hoặc ngay trong Chi Tiết quy
    trình Onboarding liên kết — CHỈ dùng được khi đã có Hợp Đồng Lao Động
    Thử việc cho người đó, cascade thêm việc chuyển Hồ Sơ Nhân Sự sang "Đã
    nghỉ" ngay).
  - **Chênh Lệch** = Định Biên − Thực Tế (đơn giản, nhất quán — vì Thực Tế
    đã không còn chứa Kiêm Nhiệm nên không cần công thức riêng nữa). Dương
    (tô cam) = còn thiếu người, cần tuyển thêm đúng số đó; âm (tô đỏ) = đang
    dư người so với kế hoạch.
  - Số liệu **cộng dồn theo đúng cấp cây** (Vị Trí → Phòng Ban chứa nó → Khối
    → Công Ty) — dòng Phòng Ban/Khối/Công Ty hiện tổng Định Biên/Thực Tế của
    toàn bộ nhánh con, không phải số riêng của chính node đó.
  - **Ngoại lệ "Chỉ tính riêng node này" (từ 10/2026, theo yêu cầu người dùng
    về "Ban Tổng Giám Đốc")**: 1 checkbox TUỲ CHỌN trong modal Sửa Phòng
    Ban/Khối ("☑ Chỉ tính Định Biên/Thực Tế riêng của node này (không cộng
    dồn các Phòng/Ban con)") — bật checkbox này thì dòng HIỂN THỊ của CHÍNH
    node đó chỉ cộng các **Vị Trí gắn TRỰC TIẾP** vào nó, KHÔNG cộng thêm số
    của các Phòng/Ban/Khối con nằm bên dưới trong sơ đồ. Dùng cho trường hợp
    1 node vừa có vài Vị Trí lãnh đạo gắn trực tiếp VỪA là nút cha cấu trúc
    của toàn bộ các Ban/Phòng khác (VD "Ban Tổng Giám Đốc" là cha của mọi Ban
    trong sơ đồ nhưng bản thân chỉ có 2 Vị Trí thật: Tổng Giám Đốc + Phó Tổng
    Giám Đốc — nếu không bật checkbox này, dòng "Ban Tổng Giám Đốc" sẽ vô tình
    hiện tổng của CẢ CÔNG TY do mọi nhánh đều là con cháu của nó). Số cộng dồn
    lên node CHA của nó (và cuối cùng lên Công Ty) **không bị ảnh hưởng** —
    luôn cộng đầy đủ toàn bộ nhánh con như cũ, chỉ riêng DÒNG HIỂN THỊ của
    chính node bật checkbox mới bị thu hẹp lại. Mặc định TẮT (không ảnh hưởng
    bất kỳ Phòng/Ban nào khác chưa từng bật) — chỉ áp dụng cho node Phòng
    Ban/Khối, không có ở Vị Trí hay Công Ty (Công Ty luôn là tổng toàn bộ).
  - Bấm **"📊 Xuất Excel"** ngay trong bảng báo cáo để tải về — route riêng
    (không qua `/api/admin/export-xlsx` dùng chung, vì cần tính Thực Tế từ dữ
    liệu Hồ Sơ Nhân Sự vốn đã bị chặn khỏi API Báo Cáo chung — cùng lý do như
    mục 4.5.3 "Báo Cáo Nhân Sự").
  - **Layout BẢNG PHẲNG (11/2026, theo yêu cầu người dùng gửi kèm ảnh file
    Excel định biên thật đang dùng ở công ty)** — cả bảng trên màn hình lẫn
    file Excel xuất ra đổi từ kiểu "cây thụt lề 1 cột" sang đúng khuôn file
    mẫu thật của HR: **STT | BAN/PHÒNG | BAN/PHÒNG/BỘ PHẬN | BỘ PHẬN/NHÓM |
    CHỨC DANH | CẤP BẬC | Mã vị trí | Định Biên | Thực Tế | Kiêm Nhiệm | Đang
    Bàn Giao Nghỉ Việc | Thai Sản/Nghỉ Ốm | Full Time | Part Time | Chênh
    Lệch** (5 cột breakdown thêm 11/2026 qua 2 đợt, xem chi tiết công thức ở
    trên).
    - Phòng Ban/Khối nằm **trực tiếp dưới Công Ty** (cấp 1) được đánh số La
      Mã **I, II, III...**; Phòng Ban con của nó (cấp 2) đánh **I.1, I.2...**.
      Phòng Ban nằm **sâu hơn cấp 2** (VD Ban → Phòng → Tổ) **không** có số
      La Mã riêng — tên các cấp đó được GỘP vào cột "BỘ PHẬN/NHÓM" (nối bằng
      " > "), còn cột STT vẫn đếm liên tục trong ĐÚNG 1 nhóm cấp 2 chứa nó
      (không tách nhóm riêng cho mỗi cấp sâu).
    - **STT đếm lại từ 1** ở mỗi nhóm cấp 1 (nếu Phòng Ban đó không có Phòng
      con nào, chỉ có Vị Trí gắn trực tiếp) hoặc mỗi nhóm cấp 2 — đúng khuôn
      "mỗi Ban/Phòng tự đếm số thứ tự riêng" của file mẫu thật.
    - Dòng Ban/Khối **không có Vị Trí trực tiếp, chỉ có Phòng con** vẫn HIỆN
      tổng Định Biên/Thực Tế/Chênh Lệch cộng dồn từ các Phòng con bên trong
      (quyết định đã xác nhận với người dùng — khác khuôn file mẫu gốc để
      trống ô đó, vì người dùng muốn thấy tổng ngay ở cấp Ban/Khối).
    - **"Mã vị trí"**: mã hiển thị tự sinh (VT1, VT2...) theo đúng thứ tự
      xuất hiện trong bảng, tính lại mỗi lần xem — **không phải** mã nội bộ
      thật (positionKey là UUID dài, không hiển thị được), chỉ để tiện tham
      chiếu qua điện thoại/giấy, không dùng để tra cứu kỹ thuật.
    - Viết tắt hiện cạnh tên Phòng Ban (dòng La Mã) lấy từ **danh mục viết
      tắt Phòng Ban đã có sẵn** (Hệ Thống → Quản Lý Danh Mục → Phòng Ban),
      khớp theo đúng Phòng Ban gắn ở node đó — Phòng Ban nào chưa có viết tắt
      trong danh mục thì để trống, không báo lỗi.
    - Vị Trí nằm **thẳng dưới Công Ty, không qua Phòng Ban nào** (hiếm gặp,
      VD "Tổng Giám Đốc" gắn trực tiếp vào gốc) rơi vào 1 nhóm riêng nhãn
      "(Trực thuộc &lt;Tên Công Ty&gt;)", vẫn có STT/Mã vị trí như bình
      thường, không bị bỏ sót khỏi báo cáo.
  - **📥 Tải Mẫu Định Biên / 📤 Nhập Định Biên (11/2026, theo yêu cầu người
    dùng "cho mẫu định biên đơn giản hơn, không cần mã node gì đâu")** — 2
    nút mới ngay trong modal Báo Cáo, dành cho HR cập nhật Định Biên HÀNG
    LOẠT (nhiều Vị Trí 1 lúc) mà không cần sửa tay từng Vị Trí qua modal Sửa
    Vị Trí, và KHÁC HẲN "📤 Nhập Excel (Bản Nháp Mới)" của cả cây (mục dựng
    LẠI toàn bộ cây, vẫn cần điền đường dẫn Phòng Ban qua cột "Cấp 1".."Cấp
    5" để diễn tả cấu trúc):
    - **"📥 Tải Mẫu Định Biên"**: xuất ra file Excel liệt kê ĐÚNG toàn bộ Vị
      Trí đang có trong bản version đang xem, kèm cột "Phòng Ban"/"Chức
      Danh"/"Cấp Bậc"/"Định Biên Hiện Tại" (chỉ để xem/đối chiếu) và cột
      **"Định Biên Mới (\*)"** (pre-fill = Định Biên hiện tại) — HR CHỈ cần
      sửa đúng cột này, không cần đụng cột nào khác. File có 1 cột "ID" ẨN
      (hệ thống tự gán, không hiện ra để HR không nhỡ tay sửa) dùng để khớp
      lại ĐÚNG Vị Trí khi nhập lên — đơn giản hơn cả mẫu nhập cả cây (không
      cần gõ lại đường dẫn Phòng Ban nào, vì Vị Trí đã có sẵn, chỉ cập nhật
      đúng 1 con số). **Từ 11/2026**: thêm 3 cột THAM KHẢO "Kiêm Nhiệm"/
      "Đang Bàn Giao Nghỉ Việc"/"Thai Sản-Nghỉ Ốm" (số liệu hiện tại của đúng
      Vị Trí đó) nằm giữa "Định Biên Hiện Tại" và "Định Biên Mới (\*)" — giúp
      HR có đủ thông tin để quyết định đặt Định Biên Mới bao nhiêu, sửa các
      cột này KHÔNG có tác dụng gì (hệ thống chỉ đọc lại đúng 2 cột "ID"/
      "Định Biên Mới" lúc nhập lên, bất kể có thêm cột nào ở giữa).
    - **"📤 Nhập Định Biên"**: chọn lại file mẫu đã sửa cột "Định Biên Mới",
      hệ thống chỉ **PATCH** field Định Biên của đúng các Vị Trí khớp ID,
      KHÔNG đổi tên/cấu trúc/thêm-xoá gì khác. Chỉ áp dụng được lên bản đang
      ở trạng thái **Nháp** (báo lỗi rõ nếu đang xem bản Đang áp dụng).
    - **Khoan dung theo dòng** (giống đa số màn Nhập Excel khác trong hệ
      thống, KHÁC "Nhập Excel" cả cây vốn theo luật "tất-cả-hoặc-không-gì"):
      dòng có ID không khớp Vị Trí nào còn tồn tại (VD Vị Trí đó đã bị xoá
      sau khi tải mẫu) hoặc "Định Biên Mới" không hợp lệ (không phải số
      nguyên ≥ 0) thì CHỈ dòng đó bị bỏ qua (kèm thông báo lý do), các dòng
      hợp lệ khác vẫn cập nhật bình thường. Để trống "Định Biên Mới" = BỎ
      Định Biên (coi như chưa đặt kế hoạch cho Vị Trí đó), không phải lỗi.
- **Không làm ở đợt này** (đã cân nhắc, không phải bỏ sót): chưa dựng bảng
  lịch sử "ai giữ vị trí nào từ ngày nào"; danh sách Phòng Ban toàn hệ thống
  (`DB.depts`) chưa gắn động theo cây; chưa có cảnh báo tự động khi Offboarding
  1 người đang là người đánh giá KPI của vị trí khác; Định Biên chưa có khái
  niệm "theo kỳ/năm" (chỉ 1 con số hiện hành cho mỗi vị trí, không giữ lịch
  sử định biên các kỳ trước — nếu cần, đây là hướng mở rộng sau).

#### 4.5.2. Onboarding / Offboarding

Mô hình quy trình có checklist theo giai đoạn (thay hẳn bản cũ "1 yêu cầu = 1
ticket Hỗ Trợ IT cấp/khoá tài khoản"). Tạo quy trình:

- **Onboarding** — khai báo nhân viên MỚI (mã nhân viên tự gõ, họ tên, Vị
  Trí HO/Siêu Thị → Phòng Ban/Siêu Thị + Chức Danh, Email **để trống nếu
  chưa cấp, bắt buộc với nhân viên Siêu Thị**, SĐT, Ngày vào làm, Quản lý
  trực tiếp tuỳ chọn) rồi bấm "Tạo Quy Trình".
  - **Phòng Ban/Chức Danh LẤY TỪ CƠ CẤU TỔ CHỨC, không còn lấy từ danh mục
    Phân Quyền** (11/2026, theo yêu cầu TRỰC TIẾP người dùng: "Chức danh
    phải lấy từ cơ cấu tổ chức và phòng ban cũng lấy từ cơ cấu tổ chức,
    không lấy từ phân quyền — lấy phân quyền hiện tại đang sai") — nạp từ
    đúng bản **APPLIED** của Cơ Cấu Tổ Chức (4.9): chọn Phòng Ban/Siêu Thị
    trước, Chức Danh tự lọc lại theo ĐÚNG Phòng Ban/Siêu Thị đã chọn (chỉ
    liệt kê những Chức Danh có 1 vị trí thật tại đó trong cây). Nếu Cơ Cấu
    Tổ Chức chưa có bản APPLIED, hoặc chưa có vị trí nào, các ô này hiện
    trống kèm nhắc liên hệ bộ phận Cơ Cấu Tổ Chức.
  - **3 ô Phòng Ban/Siêu Thị/Chức Danh đổi sang ô tìm-kiếm-gõ-chọn "sdd*"
    CHẶT (11/2026, theo yêu cầu người dùng: "dropdown + searchable + single
    choice... tìm cho nhanh thay vì một chuỗi dài chọn kiểu select")** — gõ
    để lọc nhanh thay vì cuộn 1 danh sách `<select>` dài, nhưng **vẫn chỉ
    cho chọn đúng 1 node có thật trong Cơ Cấu Tổ Chức** (không cho gõ tự
    do): rời khỏi ô mà nội dung gõ không khớp đúng 1 tên trong gợi ý thì ô
    tự xoá trắng, giữ nguyên bảo đảm trước đó — không phải nới lỏng kiểm
    tra, chỉ đổi cách chọn cho nhanh hơn.
  - **Chặn cứng (400) nếu cặp Phòng Ban/Chức Danh không khớp vị trí thật
    nào** trong Cơ Cấu Tổ Chức — áp dụng đồng thời ở CẢ 3 nơi: tạo tay
    đơn lẻ, **"✏️ Sửa Quy Trình"** (chỉ khi THỰC SỰ đổi Phòng Ban/Chức
    Danh/Vị Trí — xem ngay dưới), VÀ bước xem trước Nhập Excel hàng loạt
    (báo lỗi NGAY trong bảng xem trước, không phải đợi đến lúc Xác Nhận
    hàng loạt mới biết dòng nào sai) — để bộ phận tuyển dụng liên hệ ngay
    bộ phận C&B (Nhân Sự) bổ sung vị trí còn thiếu vào Cơ Cấu Tổ Chức
    trước khi tạo/sửa hồ sơ, tránh tạo ra hồ sơ mang Phòng Ban/Chức Danh
    "ma" không tồn tại vị trí định biên nào.
  - **"Điều khoản ông bà" khi Sửa Quy Trình** — hồ sơ Onboarding CŨ (tạo
    trước khi Cơ Cấu Tổ Chức đổi tên/xoá vị trí đó) vẫn sửa được các field
    KHÁC (SĐT, Ngày Vào Làm...) bình thường dù Phòng Ban/Chức Danh đang
    lưu không còn khớp cây hiện tại — chỉ bị chặn khi người dùng **chủ
    động đổi SANG** 1 Phòng Ban/Chức Danh/Vị Trí khác mà cặp mới đó không
    khớp vị trí thật nào.
  - **Tự động gán "Chức Vụ CHÍNH THỨC" lên Hồ Sơ Nhân Sự ngay lúc tạo
    Onboarding (11/2026, theo yêu cầu TRỰC TIẾP người dùng — "khi nhập
    thông tin onboarding là hiệu quả ngay với hồ sơ", bộ phận tuyển dụng
    phản ánh trước đó HR phải tự điền lại Phòng Ban/Chức Danh vào Hồ Sơ
    Nhân Sự sau khi Onboarding đã tạo xong)**: cặp Phòng Ban/Chức Danh đã
    chọn ở form không còn CHỈ là ghi chú tham khảo trên quy trình — hệ
    thống tự tìm đúng vị trí đó trong Cơ Cấu Tổ Chức và **gán luôn vào Hồ
    Sơ Nhân Sự** (`positionKey`/`jobTitle`/`dept`/`positionLabel`/`posType`
    + 1 dòng Lịch Sử Chức Vụ "Tự động gán khi tạo Onboarding"), không cần
    HR vào Hồ Sơ "Gán Chức Vụ" tay lại từ đầu như trước.
    - **Có nhiều vị trí trùng tên (VD 2 "Nhân Viên Bán Hàng" tách riêng
      cùng 1 Siêu Thị, mỗi vị trí 1 Định Biên riêng)**: hệ thống tự chọn
      vị trí ĐẦU TIÊN (theo đúng thứ tự tạo trong Cơ Cấu Tổ Chức) còn
      **Định Biên trống**; chỉ khi TẤT CẢ vị trí trùng tên đó đã đủ/vượt
      Định Biên mới tạm gán vào vị trí đầu tiên kèm cảnh báo (xem ngay
      dưới) — không chọn ngẫu nhiên, không bỏ sót vị trí còn trống.
    - **Định Biên đã đủ/vượt → KHÔNG chặn tạo Onboarding** (đúng yêu cầu
      người dùng "cảnh báo thay vì chặn cứng, không để ảnh hưởng tuyển
      dụng") — vẫn tạo + gán bình thường, chỉ hiện thêm 1 dòng cảnh báo
      ngay sau khi tạo thành công (VD *"Định Biên vị trí "Nhân Viên Bán
      Hàng — Siêu Thị A" đã đủ/vượt (3/3) — đề nghị Nhân Sự xem lại và
      tăng Định Biên cho đúng thực tế tuyển dụng."*) để Nhân Sự biết cần
      vào Cơ Cấu Tổ Chức (4.9) tăng Định Biên (`headcountQuota`) cho
      đúng.
    - Vị trí chưa cấu hình Định Biên (`headcountQuota` để trống) coi như
      **không giới hạn** — không bao giờ cảnh báo.
    - Hồ sơ đang ở hàng đợi Onboarding nhưng đã bị **"Hủy"** (không tuyển)
      hoặc đã **"Đã nghỉ"** (INACTIVE) KHÔNG tính vào số đang chiếm Định
      Biên của vị trí đó nữa — tự động giải phóng lại suất cho người kế
      tiếp, không cần HR tự tay gỡ gì thêm.
    - **KHÔNG tìm được vị trí nào khớp (12/2026, LỖI ĐÃ VÁ — rất hiếm, chỉ
      xảy ra khi Cơ Cấu Tổ Chức vừa đổi phiên bản đúng lúc giữa khi submit
      form và lúc hệ thống tự gán — bình thường bước kiểm tra lúc submit
      form đã chặn cứng không cho chọn cặp Phòng Ban/Chức Danh không khớp
      vị trí nào)**: hệ thống KHÔNG tự ghi tạm Phòng Ban/Chức Danh đã nhập
      vào Hồ Sơ Nhân Sự (đúng nguyên tắc **Chức Danh hồ sơ CHỈ lấy từ Cơ
      Cấu Tổ Chức**, không có ngoại lệ) — Phòng Ban/Chức Danh của hồ sơ sẽ
      hiện TRỐNG cho tới khi được gán. Thay vào đó hiện ngay 1 dòng cảnh
      báo rõ ràng sau khi tạo Onboarding thành công, đề nghị Nhân Sự vào
      **"🏷️ Gán/Đổi Chức Vụ"** (ở Hồ Sơ Nhân Sự) gán tay ngay — không phải
      chờ tự phát hiện qua 1 ô trống ở màn khác về sau.
- **Offboarding** — tra cứu nhân viên ĐÃ CÓ tài khoản (gõ tên/mã nhân viên,
  tự động lấy phòng ban/chức danh/email từ hệ thống), nhập **Ngày Nghỉ Việc
  (bắt buộc, validate cả server)**, tuỳ chọn tick "đang giữ vị trí quản lý" +
  chọn Quản lý trực tiếp, rồi bấm "Tạo Quy Trình".
- Ngay khi tạo, hệ thống **tự sinh sẵn checklist các việc cần làm** từ danh
  mục chuẩn (Quản Lý > Checklist Mẫu), phân theo **giai đoạn** (Onboarding:
  Chuẩn bị trước ngày đi làm → Ngày đầu tiên → Tuần/Tháng đầu → Kết thúc thử
  việc; Offboarding: Thông báo nghỉ việc → Bàn giao công việc → Thu hồi tài
  sản & quyền truy cập → Quyết toán tài chính → Sau khi nghỉ) và **nhãn trách
  nhiệm** (Nhân Sự/IT/Hành Chính/Tài Chính/Quản lý trực tiếp — chỉ quyết định
  AI được thao tác việc đó, không phải phòng ban thật). Hạn từng việc = ngày
  mốc + số ngày lệch cấu hình sẵn trong danh mục.
- Trong màn **Chi Tiết Quy Trình**: đánh dấu **Hoàn thành**/**Bỏ qua** từng
  việc (bỏ qua việc bắt buộc chỉ người quản lý quy trình mới làm được, phải
  nhập lý do), **Giao lại** việc cho người khác (ô tìm-kiếm-gõ-chọn, từ
  11/2026 — trước đó là `<select>` liệt kê toàn bộ user, khó dùng khi hệ
  thống nhiều tài khoản; nút "✕ Bỏ gán" bên cạnh trả việc về "Không giao
  riêng"), đính kèm tài liệu, xem lịch sử. Quy trình **tự động chuyển "Hoàn
  tất"** ngay khi mọi việc bắt buộc ở mọi giai đoạn đã xong/bỏ qua — không có
  nút "chuyển giai đoạn" thủ công. Có thể **Huỷ quy trình** (bắt buộc lý do)
  khi đang thực hiện.
- **Bắt buộc gán Phụ Trách cho việc bắt buộc ngay lúc Tạo — CHỈ còn áp dụng
  cho Onboarding** (11/2026, theo yêu cầu người dùng — áp dụng cho quy trình
  tạo TỪ NAY, KHÔNG hồi tố quy trình đã tạo trước đó): ngay dưới form "+ Tạo
  Onboarding" có thêm khối "👤 Gán Phụ Trách Cho Từng Việc Bắt Buộc" — liệt
  kê đúng các việc bắt buộc sẽ được sinh ra theo Checklist Mẫu hiện hành,
  mỗi việc có 1 ô tìm-kiếm-gõ-chọn người phụ trách. Thiếu người phụ trách
  cho bất kỳ việc bắt buộc nào → chặn "Tạo Quy Trình", báo rõ tên việc còn
  thiếu. Với quy trình đã bật cơ chế này, nếu sau đó "✕ Bỏ gán" 1 việc bắt
  buộc thì **không bấm "✓ Hoàn thành" được nữa** cho tới khi gán lại đúng 1
  người — việc KHÔNG bắt buộc vẫn gán/bỏ gán/hoàn thành tự do như trước.
  **Riêng Offboarding (11/2026, gỡ bỏ theo yêu cầu người dùng — có nhân sự
  phải nghỉ ngay trong ngày, không kịp tìm đủ người phụ trách cho từng việc
  mới tạo được quy trình)**: khối gán Phụ Trách lúc tạo vẫn hiện (đổi nhãn
  thành "👤 Gán Phụ Trách Cho Từng Việc (tuỳ chọn)", không còn dấu `*`) nhưng
  **không còn chặn "Tạo Quy Trình"** dù còn việc bắt buộc chưa gán — HR có
  thể tạo Offboarding ngay rồi gán Phụ Trách sau trong "Chi tiết" quy trình.
  Việc bắt buộc của Offboarding chưa có người phụ trách thì vẫn **hoàn
  thành ("✓ Hoàn thành") được bình thường** (khác Onboarding — cờ
  `requireTaskAssignment` không còn bật cho quy trình Offboarding), chỉ
  không gửi được email nhắc khi quá hạn (xem mục "Email nhắc quá hạn CHỈ
  gửi cho người được gán riêng" ngay dưới) cho tới khi được gán.
- **Email nhắc quá hạn CHỈ gửi cho người được gán riêng** (11/2026, theo yêu
  cầu người dùng "nếu không gán ai thì không ai được nhận email"): trước đây
  việc quá hạn CHƯA gán riêng sẽ gửi cảnh báo cho CẢ bộ phận phụ trách theo
  nhãn (mọi người có quyền quản lý Onboarding/Offboarding/IT/Tài Chính) — từ
  nay việc CHƯA gán riêng **không gửi email cho bất kỳ ai** (job quét quá hạn
  vẫn chuyển trạng thái "Quá hạn" như cũ, chỉ không gửi email). Riêng nhãn
  "Quản Lý Trực Tiếp" vẫn gửi đúng người đã chọn lúc tạo quy trình (không
  tính là "chưa gán" vì đã có 1 người cụ thể chịu trách nhiệm). Áp dụng
  ngay cho MỌI quy trình (kể cả quy trình cũ) vì đây là hành vi gửi email ở
  các lượt quét chạy từ nay, không phải thay đổi dữ liệu đã lưu.
- **Chặn tự động Hoàn Tất nếu thiếu người kế nhiệm** (chỉ áp dụng Offboarding)
  — ngay cả khi mọi việc bắt buộc đã xong, hệ thống **kiểm tra SỐNG**: nếu
  nhân viên đang nghỉ việc hiện vẫn là "Quản lý trực tiếp" (`managerUsername`)
  của bất kỳ ai đang active, quy trình **giữ nguyên "Đang thực hiện"** kèm
  cảnh báo "Chờ chỉ định người kế nhiệm" — tránh để cả đội "mồ côi" quản lý.
  HR bấm **"Chỉ định người kế nhiệm"** ngay trong Chi Tiết Quy Trình, chọn 1
  tài khoản đang active (không phải chính người sắp nghỉ việc) — hệ thống
  **lập tức chuyển `managerUsername` của toàn bộ người đang báo cáo trực
  tiếp** cho người sắp nghỉ việc sang người kế nhiệm, ghi lịch sử, và nếu đó
  là điều kiện cuối cùng còn thiếu thì quy trình **tự chuyển Hoàn Tất ngay**.
  Việc kiểm tra dựa trên `managerUsername` SỐNG tại thời điểm đó (không dựa
  vào ô "đang giữ vị trí quản lý" HR tự tick lúc tạo — ô đó chỉ mang tính
  tham khảo, phòng trường hợp HR quên tick).
- **"✏️ Sửa Quy Trình"** (MỚI 11/2026, theo yêu cầu người dùng — trước đây 1
  quy trình gõ sai thông tin (VD sai Mã Nhân Viên) chỉ có đúng 1 lối ra là
  "❌ Huỷ Quy Trình", để lại bản ghi "Đã huỷ" MÃI MÃI (gây rối màn theo dõi
  tiến độ) và MẤT HẾT checklist/tiến độ đã làm, phải tạo lại từ đầu) — nút
  **"✏️ Sửa Quy Trình"** ngay trong Chi Tiết Quy Trình (chỉ hiện khi quy trình
  còn **"Đang thực hiện"** VÀ người xem có quyền quản lý) cho sửa lại ĐÚNG các
  field định danh hay gõ sai mà KHÔNG đụng tới checklist/lịch sử tasks[] đã
  có — quy trình tiếp tục chạy đúng chỗ đang dừng:
  - **Onboarding**: Mã Nhân Viên, Họ Và Tên, Vị Trí/Phòng Ban/Siêu Thị, Chức
    Danh, Email, Số Điện Thoại, Ngày Vào Làm Việc. Đổi Mã Nhân Viên bị chặn
    nếu mã mới đang gắn 1 hồ sơ Hồ Sơ Nhân Sự đang hoạt động khác, hoặc đang
    dùng ở 1 quy trình Onboarding khác đang thực hiện; đổi sang mã CHƯA ai
    dùng (hoặc đang gắn hồ sơ Nháp/Đã nghỉ việc) thì hệ thống **tự đồng bộ
    lại hồ sơ Nháp** ở hàng đợi "🕐 Hồ Sơ Onboarding" theo đúng mã mới (gỡ
    liên kết hồ sơ Nháp cũ, tạo/liên kết hồ sơ Nháp ở mã mới) — kể cả quy
    trình "mồ côi" (dữ liệu cũ chưa từng có hồ sơ Nháp liên kết) cũng được tự
    tạo bổ sung hồ sơ Nháp ngay khi sửa.
  - **Offboarding**: Ngày Nghỉ Dự Kiến, Lý Do Nghỉ Việc, Ghi Chú. **CỐ Ý
    KHÔNG cho sửa** Tài Khoản nhân viên nghỉ việc/Người Kế Nhiệm ở đây (đổi
    "ai đang nghỉ việc" không phải sửa lỗi gõ nhầm, phải Huỷ quy trình sai và
    tạo lại đúng người).
  - Quy trình đã **Hoàn Tất**/**Đã Huỷ** không sửa được nữa — chỉ áp dụng cho
    quy trình còn "Đang thực hiện".
- **"🔄 Đồng Bộ Hồ Sơ Nháp"** (MỚI 11/2026, theo yêu cầu người dùng — 1 số quy
  trình Onboarding **cũ** (dữ liệu trước đợt này) bị **"mồ côi"**: quy trình
  vẫn "Đang thực hiện" bình thường ở "📋 Danh Sách Quy Trình", nhưng KHÔNG hiện
  trong hàng đợi **"🕐 Hồ Sơ Onboarding"** để HR Xác Nhận, vì hồ sơ Hồ Sơ Nhân
  Sự Nháp đặt chỗ lúc tạo bị thiếu/mất liên kết) — nút riêng ngay trong Chi
  Tiết Quy Trình (chỉ hiện ở quy trình **Onboarding** còn **"Đang thực
  hiện"**), bấm 1 cái là tự tạo bù/liên kết lại hồ sơ Nháp theo đúng Mã Nhân
  Viên hiện tại, quy trình lập tức vào lại hàng đợi Onboarding. KHÔNG cần bịa
  ra 1 thay đổi giả ở "✏️ Sửa Quy Trình" để kích hoạt — dùng được ngay cả khi
  không có field nào cần sửa. Bấm lại nhiều lần không sao (không tạo hồ sơ
  trùng); nếu hồ sơ đã được Xác Nhận thành "Đang làm việc" rồi thì nút này báo
  "đã đồng bộ sẵn" (không hồi tố hồ sơ đã xác nhận).
- **"✏️ Chấm Dứt Thử Việc"** (MỚI 11/2026) — nút riêng, chỉ hiện ở quy trình
  **Onboarding** còn **"Đang thực hiện"** — dùng khi nhân viên không đạt/tự
  nghỉ ngang giữa thời gian thử việc, BẤT KỲ LÚC NÀO (không cần đợi tới
  bước "Ra quyết định" cuối kỳ). Đóng luôn hợp đồng Thử việc + huỷ quy
  trình này + chuyển Hồ Sơ Nhân Sự sang "Đã nghỉ" trong 1 lần bấm — xem chi
  tiết đầy đủ ở mục 4.5.4 Hợp Đồng Lao Động (nút tương đương cũng có ở màn
  đó).
- **Danh sách quy trình mặc định ẨN "Đã Huỷ"** (MỚI 11/2026, cùng đợt với
  "✏️ Sửa Quy Trình" ở trên — nay đã có lối sửa thay Huỷ, hồ sơ "Đã Huỷ" chỉ
  còn là trường hợp hiếm/lịch sử) — bộ lọc Trạng Thái mặc định mở vào **"Đang
  thực hiện"** thay vì "Tất cả" như trước, đỡ rối màn theo dõi tiến độ hằng
  ngày; chọn lại "Tất cả"/"Đã Huỷ" ở bộ lọc để xem đầy đủ như trước.
- **Cơ chế liên kết Hỗ Trợ IT** — mỗi việc thuộc nhãn **IT** có thể (không bắt
  buộc) **"Tạo Ticket IT"** riêng — sinh 1 ticket "Hỗ Trợ Yêu Cầu" (danh mục
  "🔑 Tài khoản / Đăng nhập", mục 4.2) để đội IT xử lý theo đúng quy trình sẵn
  có. **IT vẫn tự tay tạo email + tài khoản AD hoàn toàn NGOÀI hệ thống
  này** — hệ thống KHÔNG BAO GIỜ tự động TẠO MỚI tài khoản `DB.users` qua bất
  kỳ đường nào. Khi IT đánh dấu ticket "Hoàn thành" kèm ghi chú, hệ thống ghi
  lại đúng việc đã sinh ra ticket đó chuyển "Hoàn thành", và (từ v17.6, khớp
  đúng những gì xảy ra khi HR tự bấm "Hoàn thành" trực tiếp trên việc đó)
  **cũng tự đóng hợp đồng lao động đang hiệu lực + khoá tài khoản đăng nhập
  của nhân viên đó** nếu chính việc nhãn IT này là việc cuối cùng khiến
  Offboarding đủ điều kiện hoàn tất — trước đó 2 hiệu ứng phụ này CHỈ chạy
  đúng khi hoàn thành việc trực tiếp trên giao diện, bỏ sót nếu hoàn thành
  qua xác nhận ticket IT.
- **Việc Của Tôi** — 1 sub-view tổng hợp mọi việc CHƯA XONG/QUÁ HẠN đang được
  giao cho chính mình (giao riêng hoặc theo đúng nhãn trách nhiệm), gộp cả
  Onboarding lẫn Offboarding.
- **"📊 Xuất Excel"** (10/2026, theo yêu cầu người dùng) — xuất ĐÚNG danh sách
  đang hiện trên màn "Danh Sách Quy Trình", tôn trọng 2 bộ lọc Loại/Trạng Thái
  đang chọn. File gồm: Loại (Onboarding/Offboarding), Mã NV/Tài Khoản, Họ Tên,
  Phòng Ban, Chức Danh, Vị Trí, Email, SĐT, Giai Đoạn, Tiến Độ Checklist, Ngày
  Bắt Đầu/Dự Kiến Kết Thúc/Nghỉ Thực Tế, Trạng Thái, Quản Lý Trực Tiếp, Ghi
  Chú.
- **Nhập Excel hàng loạt Onboarding — 2 lựa chọn** (10/2026, theo yêu cầu
  người dùng: "cho nhập hàng loạt, có option theo quy trình hoặc bỏ qua quy
  trình" — phục vụ di trú dữ liệu nhân sự cũ lên hệ thống):
  - **"📥 Tải Mẫu (Theo Quy Trình)"** + **"📤 Nhập Excel (Theo Quy Trình)"** —
    dùng cho nhân viên MỚI chưa từng Onboarding qua hệ thống. Mỗi dòng hợp lệ
    tạo 1 quy trình Onboarding ĐẦY ĐỦ (đủ checklist tasks theo danh mục chuẩn
    đang bật, hồ sơ Hồ Sơ Nhân Sự nháp vào hàng đợi "🕐 Hồ Sơ Onboarding")
    — đi qua ĐÚNG hàm dùng chung với "+ Tạo Onboarding" tạo tay, không có
    đường tắt bỏ qua business rule nào (cùng khuôn xem trước → xác nhận như
    Nhập Excel Hợp Đồng Lao Động). **Mã Nhân Viên LUÔN phải để trống** (MỚI
    11/2026, theo yêu cầu người dùng "mã sinh tự động mà không được điền
    mã") — điền bất kỳ giá trị gì ở ĐÚNG đường nhập Excel hàng loạt này đều
    bị báo lỗi dòng đó, kể cả khi mã điền khớp 1 hồ sơ Tái Tuyển hợp lệ; cần
    Tái Tuyển (mã của 1 hồ sơ ĐÃ NGHỈ VIỆC) thì dùng nút "+ Tạo Onboarding"
    tạo tay (có ô "Kiểm Tra Nhân Sự Cũ" riêng, không đổi gì). Giới hạn 300
    dòng/lần nhập. **Phòng Ban/Chức Danh mỗi dòng cũng phải khớp ĐÚNG 1 vị
    trí có thật trong Cơ Cấu Tổ Chức** (11/2026, cùng quy tắc "+ Tạo
    Onboarding" tạo tay ở trên) — báo lỗi NGAY ở bảng xem trước (trước khi
    bấm "Xác Nhận" tạo hàng loạt), không phải đợi tạo xong mới biết dòng
    nào sai.
  - **"👉 Bỏ Qua Quy Trình"** — dùng cho nhân viên CŨ đã đang làm việc, không
    cần qua checklist Onboarding. Nút này chuyển thẳng sang Nhập Excel ở Hồ Sơ
    Nhân Sự (mục 4.5.3 bên dưới) — tạo hồ sơ "Đang làm việc" (ACTIVE) NGAY,
    KHÔNG tạo quy trình Onboarding/checklist nào.
  - Cả 2 nút Nhập Excel/Tải Mẫu Onboarding đều gác quyền **"🆕 Quản Lý
    Onboarding"** (hrOnboardingManage) y hệt nút "+ Tạo Onboarding" tạo tay —
    không có quyền riêng mới nào cần cấu hình thêm.
- **Checklist Mẫu** (sub-view chỉ hiện với quyền **"📋 Quản Lý Checklist
  Mẫu"**/admin) — thêm/sửa/xoá/bật-tắt từng việc trong danh mục chuẩn. Đổi
  danh mục **không ảnh hưởng ngược** các quy trình đã tạo trước đó (checklist
  đã snapshot vào từng quy trình lúc tạo).
- **Phân quyền** (khối 21 cây phân quyền) — 6 cờ phẳng: **"🆕 Quản Lý
  Onboarding"**/**"🚪 Quản Lý Offboarding"** (tạo + quản lý quy trình đúng
  loại — **từ 11/2026, 2 quyền này còn tự XOÁ được hẳn quy trình đúng loại
  mình quản lý, KHÔNG cần thêm quyền Admin hệ thống nữa**, theo đúng chủ đích
  "tách quyền cho đúng bộ phận Tuyển Dụng/Nhân Sự"), **"📋 Quản Lý Checklist
  Mẫu"** (chỉ sửa danh mục chuẩn, KHÔNG tự động
  có quyền tạo/quản lý quy trình), **"✅ Toàn Quyền Thao Tác Quy Trình
  Onboarding"**/**"✅ Toàn Quyền Thao Tác Quy Trình Offboarding"** (quyền GHI
  mạnh nhất — hoàn thành/bỏ qua BẤT KỲ task nào (kể cả giao người khác/thuộc
  phòng ban IT-Tài Chính-Quản Lý Trực Tiếp, không chỉ Nhân Sự) + huỷ/giao
  lại/chỉ định người kế nhiệm của MỌI quy trình ĐÚNG LOẠI đó, kể cả task
  quyết định thử việc/chấm dứt hợp đồng — cấp thận trọng. **ĐỔI 11/2026
  (lượt phản hồi 2 — theo yêu cầu người dùng "vẫn còn 1 ô gộp chung 2 loại,
  cần tách tiếp cho đúng bộ phận Tuyển Dụng/Nhân Sự")**: quyền gộp cũ "Toàn
  Quyền Thao Tác Mọi Quy Trình Onboarding/Offboarding" (hrProcessManage) đã
  XOÁ HẲN, thay bằng 2 quyền TÁCH RIÊNG này — ai đang có quyền gộp cũ được tự
  động quy đổi sang có CẢ 2 quyền mới, không mất năng lực đang có), **"👁️ Xem
  Toàn Bộ Quy Trình"** (chỉ xem, KHÔNG thao tác được — **LỖI ĐÃ VÁ 10/2026**:
  trước đây quyền này thực chất bypass được CẢ thao tác ghi y hệt admin dù
  nhãn chỉ nói "xem"; nay đã tách đúng quyền ghi ra 2 quyền "Toàn Quyền Thao
  Tác" ở trên, tài khoản chỉ có "Xem Toàn Bộ" không còn tự động ghi được nữa
  — cần admin cấp thêm đúng quyền "Toàn Quyền Thao Tác" theo loại nếu thực sự
  cần ghi thay Nhân Sự). Người tạo/quản lý trực tiếp/được giao riêng 1 việc
  luôn xem được đúng quy trình liên quan dù không có cờ nào ở trên.

#### 4.5.3. Hồ Sơ Nhân Sự

**Nhân Sự → Hồ Sơ Nhân Sự** — **vai trò**: lưu thông tin cá nhân/nhạy cảm của
từng nhân viên (CCCD, tài khoản ngân hàng, số BHXH, mã số thuế, người phụ
thuộc, học vấn), TÁCH RIÊNG khỏi hồ sơ tài khoản đăng nhập (Người Dùng) vì
đây là dữ liệu nặng/nhạy cảm không cần tải mỗi lần đăng nhập.

- Hồ sơ **tự sinh bản Nháp** ngay khi tạo 1 quy trình Onboarding (khoá theo Mã
  Nhân Viên — lúc này nhân viên CHƯA có tài khoản VPDT), rồi **tự chuyển Đang
  làm việc/Đã nghỉ việc** khi Onboarding/Offboarding tương ứng hoàn tất — bản
  Nháp này KHÔNG cần thao tác tay nào để tạo, checklist Onboarding (mục 4.5.2)
  chỉ có 2 nút Hoàn thành/Bỏ qua từng việc, không có bước "nhập mã/hồ sơ"
  riêng. Đợt 9/2026 (theo phản hồi người dùng), màn chi tiết quy trình
  Onboarding có thêm nút **"👤 Xem Hồ Sơ"** (chỉ hiện với người có quyền xem/
  sửa toàn bộ Hồ Sơ Nhân Sự) để nhảy thẳng sang đúng hồ sơ này ở chế độ chỉ
  xem, không cần tự vào Quản Lý Hồ Sơ rồi gõ lại Mã Nhân Viên.
- **Sub-tab "🕐 Hồ Sơ Onboarding" — hàng đợi chờ xác nhận (từ 10/2026, theo
  yêu cầu người dùng)** — hồ sơ Nháp vừa đặt chỗ ở trên KHÔNG hiện ngay ở
  "Quản Lý Hồ Sơ" nữa mà vào 1 **hàng đợi riêng**, gác quyền `hrOnboardingManage`
  **HOẶC** `hrOnboardingProcessManage` (quyền "Toàn Quyền Thao Tác Quy Trình
  Onboarding", mở từ 11/2026 — xem bên dưới; cả 2 TÁCH BIỆT hẳn khỏi
  `hrProfileManage`/`hrProfileEdit`/`hrProfileFullView` — người chỉ phụ trách
  Onboarding không cần xin thêm quyền Hồ Sơ Nhân Sự để xử lý bước này), luôn
  hiện **mới tạo trước** (theo ngày tạo). Mỗi dòng có 2 nút:
  - **"✅ Xác Nhận"** — mở hồ sơ (form y hệt "Quản Lý Hồ Sơ") để điền tiếp
    thông tin ứng viên; lưu thành công thì hồ sơ tự "tốt nghiệp" khỏi hàng
    đợi, biến mất khỏi tab này và chuyển hẳn sang "Quản Lý Hồ Sơ" — người chỉ
    có `hrOnboardingManage`/`hrOnboardingProcessManage` được LƯU đúng hồ sơ
    đang ở hàng đợi này (ngoại lệ duy nhất, không mở rộng ra sửa được hồ sơ
    khác đã active). **Phạm vi field sửa được KHÁC NHAU theo quyền** (11/2026,
    theo yêu cầu người dùng "tuyển dụng cần sửa CCCD/MST/BHXH/tài khoản ngân
    hàng trước khi active"):
    - Chỉ `hrOnboardingManage` (tầng cũ): sửa được field cơ bản (ngày sinh,
      địa chỉ, học vấn, người phụ thuộc...) — KHÔNG sửa được CCCD/CMND, Số
      BHXH, Mã số thuế, tài khoản ngân hàng, kỷ luật, bổ nhiệm/điều động, vị
      trí kiêm nhiệm.
    - Có `hrOnboardingProcessManage` (tầng mới, không cần có thêm
      `hrOnboardingManage`): sửa ĐƯỢC THÊM CCCD/CMND, Số BHXH, Mã số thuế,
      Số tài khoản/Tên ngân hàng/Tên chủ tài khoản — giấy tờ onboarding cơ
      bản. VẪN KHÔNG sửa được kỷ luật/bổ nhiệm-điều động/vị trí kiêm nhiệm
      (field mô tả vòng đời nhân sự đã chính thức, không áp dụng cho người
      chưa active).
    - **Bấm "Lưu" lúc hồ sơ còn đang chờ xác nhận (11/2026, theo yêu cầu
      người dùng)** — hệ thống hỏi rõ: "✅ Lưu & Kích Hoạt Ngay" (giữ
      nguyên hành động "Xác Nhận" cũ, chuyển trạng thái active ngay) hay
      "💾 Chỉ Lưu (Chưa Kích Hoạt)" (field vừa sửa vẫn được lưu, hồ sơ VẪN
      ở hàng đợi, sửa tiếp được bao nhiêu lần tuỳ ý cho tới khi thật sự
      Kích Hoạt) — không còn bắt buộc chỉ sửa được 1 lần như trước. Khi
      sẵn sàng, Nhân Sự thật có thể tự bấm nút **"🚀 Kích Hoạt"** MỚI ngay
      ở "Quản Lý Hồ Sơ" (hồ sơ Lưu-chưa-Kích-Hoạt nay cũng hiện tại đây
      cho Nhân Sự thật, kèm badge "🕓 Chuẩn bị") — không bắt buộc phải mở
      lại đúng tab "🕐 Hồ Sơ Onboarding" này.
  - **"✖ Hủy"** — coi như KHÔNG tuyển ứng viên này (bắt buộc nhập lý do): hồ
    sơ **VẪN Ở LẠI** hàng đợi với trạng thái "🚫 Đã hủy" (phục vụ báo cáo
    "không nhận việc" sau này, KHÔNG xoá), đồng thời tự huỷ luôn quy trình
    Onboarding (checklist) đang gắn nếu còn đang thực hiện. **Khác nút "❌
    Huỷ Quy Trình" có sẵn ở Nghiệp Vụ Nâng Cao** (huỷ CẢ quy trình, XOÁ HẲN
    hồ sơ Nháp mồ côi để giải phóng Mã Nhân Viên dùng lại — dành cho trường
    hợp tạo nhầm/làm lại từ đầu) — 2 nút phục vụ 2 tình huống khác nhau, dùng
    đúng nút theo đúng mục đích.
  - **"📊 Xuất Excel"** (10/2026, theo yêu cầu người dùng — tab này CHỈ cần
    xuất, KHÔNG có Tải Mẫu/Nhập) — xuất ĐÚNG danh sách đang hiện trong hàng
    đợi (cả 3 trạng thái Chờ xác nhận/Đã hủy/Đã nhận việc), gồm Mã Nhân Viên,
    Họ Tên, Phòng Ban, Chức Danh, Ngày Tạo, Trạng Thái, Lý Do Hủy.
- HR/admin (**"🗂️ Quản Lý Hồ Sơ Nhân Sự"**) **liên kết** hồ sơ với 1 tài khoản
  VPDT thật (thường ngay sau khi IT hoàn thành việc "Tạo tài khoản VPDT" ở
  Onboarding) — trước khi liên kết, hồ sơ chỉ HR mới tra cứu được.
- **3 tầng xem**: HR/admin (`hrProfileManage`/`hrProfileFullView`/
  `hrProfileEdit`) xem/sửa đủ mọi trường KHÔNG bị giới hạn; **chính chủ** (đã
  liên kết, mục "Hồ Sơ Của Tôi") và **quản lý trực tiếp** (**"👁️ Xem Hồ Sơ
  Nhân Sự Cấp Dưới"**, đi ngược cây Quản Lý Trực Tiếp — mục 4.5.1) đều CHỈ xem
  được 19 trường nhạy cảm (ngày sinh, giới tính, email cá nhân, liên hệ khẩn
  cấp, CCCD, địa chỉ, tài khoản ngân hàng, BHXH, mã số thuế, người phụ thuộc,
  học vấn, quốc tịch, tình trạng hôn nhân, ngày/nơi cấp CCCD — 4 trường sau
  thêm 10/2026, đối chiếu file Excel quản lý thủ công của bộ phận Nhân Sự) khi
  HR/admin đã **chủ động mở từng trường** ở 2 màn cấu hình riêng
  (xem bên dưới) — **mặc định KHÔNG trường nào hiển thị** cho cả 2 vai trò
  này, kể cả trường vốn "luôn thấy" trước 9/2026 (ngày sinh/giới tính/email cá
  nhân); người không liên quan không tra được (kể cả báo lỗi cũng không phân
  biệt "không tồn tại" hay "không có quyền", tránh dò mã nhân viên). Sửa hồ sơ
  qua "Hồ Sơ Của Tôi" cũng chỉ sửa được đúng trường ĐANG được mở xem (đối
  xứng, chặn cả DevTools gửi tay field đã ẩn khỏi UI).
- Mọi nhân viên đã đăng nhập đều **tự xem/sửa được hồ sơ CHÍNH MÌNH** (mục
  **"Hồ Sơ Của Tôi"**) — không cần quyền gì thêm; **"Quản Lý Hồ Sơ"** (danh
  sách toàn bộ, sửa mọi trường, đổi trạng thái tay Đang làm việc ↔ Nghỉ dài
  hạn) chỉ HR/admin thấy. Mỗi dòng có 2 nút thao tác: **"👁️ Xem"** (mở hồ sơ ở
  chế độ chỉ đọc, không có nút Lưu/liên kết tài khoản) và **"✏️ Sửa"** (mở
  đúng form sửa như trước) — CẢ 2 đều dùng chung quyền `hrProfileManage`,
  KHÔNG phải 2 tầng quyền khác nhau. **Không có nút Xoá** cho Hồ Sơ Nhân Sự —
  khác với hầu hết module khác đều cho admin xoá — vì Mã Nhân Viên được nhiều
  module khác tham chiếu bằng chuỗi tự do (Công & Phép, Đồng Phục, Hợp Đồng
  Lao Động, Cơ Cấu Tổ Chức...) chứ không phải khoá ngoại SQL thật, xoá 1 hồ sơ
  sẽ để lại tham chiếu "mồ côi" ở các module đó mà hệ thống không tự dọn được;
  hồ sơ sai/dư chỉ nên sửa lại hoặc để nguyên (không có tác dụng phụ nếu không
  liên kết tài khoản/không hiển thị trong danh sách nhân viên đang làm việc
  nếu chuyển trạng thái Nghỉ dài hạn).
- **Không đổi trạng thái tay được** DRAFT/Đã nghỉ việc — 2 trạng thái này chỉ
  do hệ thống tự đặt theo Onboarding/Offboarding, tránh HR lỡ tay đóng nhầm hồ
  sơ người đang thực sự làm việc.
- **Nhân viên cũ chưa qua Onboarding**: HR/admin ở "Quản Lý Hồ Sơ" có thêm
  **"➕ Tạo Hồ Sơ Mới"** (nhập tay 1 hồ sơ, tuỳ chọn liên kết ngay tài khoản
  VPDT, tạo thẳng trạng thái Đang làm việc — không qua Nháp) và **"📤 Nhập
  Excel"** (tải mẫu → điền → xem trước → xác nhận nhập hàng loạt, dòng lỗi bị
  bỏ qua không ảnh hưởng dòng hợp lệ khác; chưa hỗ trợ nhập Người phụ thuộc/
  Học vấn qua Excel, bổ sung sau ở Chi tiết từng hồ sơ) cùng **"📊 Xuất Excel"**
  (xuất toàn bộ danh sách). Từ 10/2026, mẫu nhập/xuất có thêm 7 cột: Quốc
  Tịch, Tình Trạng Hôn Nhân, Ngày/Nơi Cấp CCCD, Vị Trí Bàn Làm Việc, Ngày Nghỉ
  Hưu Dự Kiến, BHXH Tại Đơn Vị Này (Cấp Bậc/Kiêm nhiệm chức danh KHÔNG nhập
  qua Excel này, xem 2 mục ngay trên).
  - **Tự động liên kết Tài Khoản VPDT (11/2026, theo yêu cầu người dùng, phục
    vụ di trú dữ liệu cũ)**: khi "📤 Nhập Excel" mà cột "Tài Khoản VPDT" để
    TRỐNG, hệ thống tự tìm 1 tài khoản đang hoạt động có **username TRÙNG
    ĐÚNG Mã Nhân Viên** để liên kết sẵn (bước xem trước hiện rõ nhãn "🔗 tự
    động") — không khớp/khớp sai thì giữ trống như cũ, HR tự "Liên Kết Tài
    Khoản VPDT" tay cho các trường hợp còn lại. Họ Tên/Phòng Ban/Chức Danh
    của hồ sơ sau khi liên kết hiện ĐÚNG theo tài khoản ngay (các trường này
    luôn lấy LIVE từ tài khoản liên kết, không cần đồng bộ gì thêm) — riêng
    **Cấp Bậc** thì KHÔNG tự có theo cách này (xem "🏷️ Gán Chức Vụ Hàng Loạt"
    ngay dưới, mục Vị Trí Kiêm Nhiệm). **Mở rộng (11/2026)**: KHÔNG chỉ Nhập
    Excel — "➕ Tạo Hồ Sơ Mới" (tạo tay) cũng tự liên kết luôn theo đúng cơ chế
    này nếu để trống Tài Khoản VPDT; 1 hồ sơ ĐÃ CÓ sẵn nhưng CHƯA liên kết thì
    mở Chi Tiết hồ sơ sẽ thấy ô "Liên Kết Tài Khoản VPDT" tự pre-fill sẵn gợi
    ý kèm dòng "🔗 Gợi ý tự động khớp Mã NV" nếu có tài khoản khớp — chỉ là GỢI
    Ý, HR vẫn phải tự bấm nút "🔗 Liên Kết Tài Khoản VPDT" mới thực sự lưu.
    **Mở rộng thêm lần 2 (11/2026)**: chiều NGƯỢC LẠI — tạo/nhập tài khoản VPDT
    MỚI (tạo tay, Nhập Excel Quản Lý Người Dùng, hoặc Onboarding) khi Hồ Sơ
    Nhân Sự khớp Mã Nhân Viên đã CÓ SẴN từ trước — nay cũng **tự liên kết NGAY
    lúc lưu tài khoản**, không cần mở lại hồ sơ ra xem + bấm xác nhận nữa. Hệ
    thống giờ tự động liên kết đủ cả 2 chiều (tạo hồ sơ trước/tạo tài khoản
    trước, bên nào xong sau sẽ tự khớp bên kia), cùng 1 luật khớp duy nhất
    (username trùng đúng Mã Nhân Viên + tài khoản đang hoạt động + chưa bị
    hồ sơ khác chiếm). **Lưu ý về Chức Danh sau khi liên kết (11/2026, theo
    yêu cầu người dùng)**: liên kết CHỈ ghi đúng 1 trường `username` vào hồ sơ
    — Họ Tên/Phòng Ban/Email/SĐT hiển thị LIVE theo tài khoản (không lưu
    trùng), riêng **Chức Danh KHÔNG còn mượn tạm Chức Danh của tài khoản**
    (field đó chỉ phục vụ hiển thị chân ký phê duyệt, xem mục "Quản Lý Danh
    Sách Chức Danh" ở Hệ Thống) — Chức Danh hồ sơ CHỈ lấy từ **Cơ Cấu Tổ
    Chức** (mục 4.5, Gán Chức Vụ), chưa gán thì hiện trống cho tới khi HR gán
    vị trí chính thức.
- **Mã Nhân Viên tự sinh** (9/2026): để trống khi tạo (tay/Onboarding) sẽ tự
  cấp mã tiền tố **"BL"** + số tuần tự 4 chữ số (BL0001, BL0002...) — vẫn gõ
  tay được nếu muốn giữ mã theo hệ thống HR cũ. Chống trùng khi 2 người tạo
  gần như cùng lúc (đặt chỗ mã ngay trong cùng 1 giao dịch khoá).
  - **Tự động cắt khoảng trắng ở Mã Nhân Viên/Tài Khoản VPDT lúc "📤 Nhập
    Excel" (11/2026, theo yêu cầu người dùng — "cắt luôn dấu trắng đi để nó
    luôn liền mã và số, đảm bảo không bao giờ sai")**: 2 cột này cắt SẠCH mọi
    khoảng trắng (đầu/cuối VÀ ở giữa, VD dán nhầm "BL 3883" từ Excel/hệ thống
    khác) thành liền 1 chuỗi (VD "BL3883") trước khi so khớp/lưu — tránh dữ
    liệu dính khoảng trắng ẩn làm hồ sơ không khớp được với bất kỳ đối chiếu
    Mã Nhân Viên/Tài Khoản VPDT nào khác trong hệ thống (Liên Kết Tài Khoản,
    "🆔 Mã NV ↔ Tài Khoản", Gán Chức Vụ...). Chỉ áp dụng cho 2 cột ĐỊNH DANH
    này — các cột khác (Họ Tên, Địa Chỉ...) vẫn chỉ cắt khoảng trắng 2 đầu
    như trước, không đụng khoảng trắng ở giữa.
- **"🔍 Kiểm Tra Nhân Sự Cũ" (Tái Tuyển)**: nút ở cả màn "➕ Tạo Hồ Sơ Mới" lẫn
  màn "Tạo Onboarding mới" — tra theo CCCD/CMND + Ngày sinh, tìm đúng hồ sơ
  ĐÃ NGHỈ VIỆC. Chọn đúng người → **giữ NGUYÊN Mã Nhân Viên cũ** (không cấp mã
  mới), nhập "Ngày bắt đầu làm việc lại" (chỉ để ghi vào lịch sử tái tuyển —
  thâm niên/thời hạn đề xuất tăng lương tính theo **Ngày hiệu lực hợp đồng lao
  động MỚI** sẽ tạo, không phải field riêng này), hồ sơ chuyển thẳng lại Đang
  làm việc.
  - **Đổi tài khoản liên kết khi tái tuyển (9/2026)**: hồ sơ ĐÃ có tài khoản
    liên kết (VD tài khoản cũ đã bị khoá/xoá khi nghỉ việc) muốn đổi sang tài
    khoản VPDT MỚI khi tái tuyển — bấm "🔁 Đổi tài khoản liên kết" ngay tại
    màn Quản Lý Hồ Sơ → gõ chọn tài khoản mới → Xác Nhận Đổi. Tài khoản cũ
    mất quyền xem/sửa hồ sơ ngay, lịch sử đổi được lưu lại để tra soát — khác
    "Liên Kết Tài Khoản VPDT" bên dưới (chỉ dùng cho hồ sơ CHƯA từng liên kết
    lần nào).
  - **Chặn CỨNG trùng CCCD/CMND khi tạo hồ sơ mới (10/2026, đợt rà soát chuyên
    sâu)**: trước đây "Kiểm Tra Nhân Sự Cũ" chỉ là GỢI Ý — bỏ qua bước tra cứu
    (vô ý hoặc cố ý) vẫn tạo được hồ sơ mới trùng CCCD/CMND với 1 hồ sơ khác.
    Từ nay hệ thống **tự chặn** (cả tạo tay lẫn Nhập Excel hàng loạt) nếu
    CCCD/CMND đã có ở BẤT KỲ hồ sơ nào khác — kể cả hồ sơ ĐÃ NGHỈ VIỆC (trường
    hợp đó đúng ra phải dùng "Kiểm Tra Nhân Sự Cũ"/Tái Tuyển ở trên để GIỮ
    NGUYÊN lịch sử cũ, không phải tạo hồ sơ mới mất hết lịch sử). Nhập Excel
    hàng loạt: dòng trùng CCCD bị **bỏ qua kèm lý do rõ ràng**, không chặn cả
    đợt nhập.
- **3 quyền chi tiết Tạo/Xem toàn bộ/Sửa** (9/2026, ở Hệ Thống > Phân Quyền,
  cạnh quyền "🗂️ Quản Lý Hồ Sơ Nhân Sự" gộp sẵn có đủ cả 3): **"➕ Tạo Mới"**
  (chỉ tạo hồ sơ + Kiểm Tra Nhân Sự Cũ, KHÔNG tự kéo theo xem được danh sách
  hồ sơ khác), **"👁️ Xem Toàn Bộ"** (xem đủ mọi hồ sơ kể cả field nhạy cảm,
  KHÔNG sửa được), **"✏️ Sửa"** (sửa được, và TỰ ĐỘNG xem được luôn — không
  sửa được cái mình không thấy). Kết hợp tự do (VD chỉ tick "Tạo Mới" cho vị
  trí thuần nhập liệu).
- **Cấu hình trường xem — 2 màn riêng, cùng nguyên tắc OPT-IN** (9/2026, 2 nút
  "⚙️" trong Quản Lý Hồ Sơ — CHỈ `hrProfileManage`/admin xem/sửa được, kể cả
  `hrProfileFullView` cũng không được sửa 2 cấu hình này): mặc định **KHÔNG
  trường nhạy cảm nào hiển thị** cho tới khi admin chủ động tick chọn —
  **"⚙️ Trường Xem Của Quản Lý Trực Tiếp"** áp dụng cho quản lý xem hồ sơ CẤP
  DƯỚI, **"⚙️ Trường Xem Của Tôi"** áp dụng cho chính nhân viên tự xem hồ sơ
  MÌNH ở "Hồ Sơ Của Tôi" — 2 cấu hình HOÀN TOÀN ĐỘC LẬP (mở trường nào ở màn
  này không tự động mở cho màn kia). Cả 2 liệt kê ĐỦ 19 trường nhạy cảm (ngày
  sinh, giới tính, email cá nhân, người liên hệ khẩn cấp + SĐT + quan hệ,
  CCCD, địa chỉ thường trú, địa chỉ hiện tại, số tài khoản ngân hàng, tên ngân
  hàng, số BHXH, mã số thuế, người phụ thuộc, học vấn, quốc tịch, tình trạng
  hôn nhân, ngày cấp CCCD, nơi cấp CCCD) để admin tick chọn mở
  từng trường, áp dụng chung toàn hệ thống. Trước 9/2026 chỉ có cấu hình quản
  lý trực tiếp (9 trường, mặc định vẫn hiện sẵn 1 số trường "cơ bản" như ngày
  sinh/giới tính/email cá nhân) — nay đổi hẳn sang opt-in triệt để cho CẢ 2
  vai trò, theo đúng yêu cầu người dùng ("quyền được xem chỉ được xem khi tôi
  chọn trường ở đây").
- **Chức Vụ (chọn từ Cơ Cấu Tổ Chức)**: HR/admin gán/đổi "Chức Vụ" ngay trên
  Hồ Sơ Nhân Sự (ở màn "➕ Tạo Hồ Sơ Mới" — tuỳ chọn — lẫn ở Chi tiết hồ sơ đã
  có, nút **"🏷️ Gán/Đổi Chức Vụ"**) bằng cách **CHỌN từ bản Cơ Cấu Tổ Chức
  đang áp dụng** (mục 4.x Cơ Cấu Tổ Chức — không gõ tay), tránh sai lệch giữa
  chức danh ghi trên hồ sơ và vị trí thật trong cây tổ chức. Mỗi lần gán ghi
  **1 dòng lịch sử** (chức vụ cũ → mới, ngày hiệu lực, người thao tác, ghi
  chú) — lần gán ĐẦU TIÊN chính là "chức vụ ban đầu", các lần sau tự thành
  **lịch sử thăng chức/điều chuyển**. Không cho gán lại đúng chức vụ hiện tại
  (tránh spam lịch sử); chặn nếu vị trí chọn chưa gắn đúng Phòng Ban chuẩn
  trong Cơ Cấu Tổ Chức (trừ các chức vụ không thuộc phòng ban nào, VD Tổng
  Giám Đốc). Có thể **đính kèm Quyết định** (tệp PDF/Word/ảnh, tuỳ chọn) ngay
  lúc gán/đổi — hiển thị lại kèm liên kết tải ở từng dòng lịch sử chức vụ và ở
  khối "Lịch Sử Nhân Sự" gộp bên dưới, chỉ chính chủ hồ sơ/HR quản lý hồ
  sơ/admin xem/tải được (v17.6).
  - **Nếu hồ sơ đã liên kết tài khoản VPDT, hệ thống TỰ ĐỒNG BỘ ghi đè luôn
    Phòng Ban + Chức Danh của tài khoản đó** theo chức vụ vừa gán (đã xác
    nhận với người dùng, có ảnh hưởng tới phân quyền/hiển thị theo phòng ban
    ở nhiều module khác dùng `dept`/`jobTitle` của tài khoản — đây là hành vi
    **có chủ đích**, không phải tác dụng phụ ngoài ý muốn). **Từ 9/2026**:
    đồng bộ này cũng tự chạy ngay lúc **Liên Kết Tài Khoản** (thao tác riêng,
    khác "Gán/Đổi Chức Vụ") cho 1 hồ sơ ĐÃ có sẵn Chức Vụ nhưng CHƯA từng
    liên kết tài khoản trước đó — trước đây chỉ đồng bộ đúng lúc gán/đổi chức
    vụ, tài khoản mới liên kết không thừa hưởng đúng Chức Vụ/Phòng Ban đã có
    sẵn trên hồ sơ cho tới khi HR gán lại chức vụ 1 lần nữa.
  - **Liên kết tài khoản VPDT giờ chỉ còn vai trò MỐI LIÊN HỆ** (để tra cứu
    chéo/đăng nhập xem "Hồ Sơ Của Tôi"), KHÔNG còn là nguồn xác định chức
    vụ/phòng ban nữa — nguồn xác định chức vụ/phòng ban chính thức từ nay là
    Chức Vụ gán trên Hồ Sơ Nhân Sự (đồng bộ NGƯỢC xuống tài khoản, không phải
    chiều ngược lại).
  - **"Vị Trí Làm Việc" (Văn phòng/Siêu Thị) cũng đồng bộ theo, nếu đã cấu
    hình**: mỗi vị trí (POSITION node) trong Cơ Cấu Tổ Chức có thể gắn thêm
    thuộc tính "Vị Trí Làm Việc" (🏢 Văn phòng / 🏪 Siêu Thị, tuỳ chọn — vào
    Cơ Cấu Tổ Chức, mở Thêm/Sửa 1 vị trí để gắn). Việc này bổ sung sau khi
    phát hiện: module Công & Phép xác định mô hình chấm công (giờ hành chính
    hay theo ca) dựa vào field `posType` của tài khoản, mà trước đó cơ chế
    "Gán/Đổi Chức Vụ" chỉ đồng bộ Phòng Ban/Chức Danh — nếu HR đổi chức vụ 1
    nhân viên giữa vị trí Văn phòng ↔ Siêu Thị mà không cấu hình "Vị Trí Làm
    Việc" cho node đó, mô hình chấm công của họ ở Công & Phép sẽ KHÔNG tự đổi
    theo (vẫn cần vào màn "Người Dùng" sửa tay như trước). Với các vị trí ĐÃ
    gắn "Vị Trí Làm Việc", đồng bộ diễn ra tự động cùng lúc với Phòng Ban/Chức
    Danh khi gán chức vụ.
  - **"Cấp Bậc" (tuỳ chọn, 10/2026)**: mỗi vị trí (POSITION node) trong Cơ Cấu
    Tổ Chức có thể gắn thêm "Cấp Bậc" (VD "L7.2", tối đa 20 ký tự — vào Cơ Cấu
    Tổ Chức, mở Thêm/Sửa vị trí để gắn), tự snapshot xuống Hồ Sơ Nhân Sự (hiển
    thị chỉ đọc, cạnh Chức Vụ) mỗi lần HR gán/đổi chức vụ cho vị trí đó — cùng
    cơ chế snapshot như Phòng Ban/Chức Danh, không gõ tay trực tiếp trên hồ sơ.
  - **"Chức Danh ↔ Cấp Bậc" — gợi ý tự điền (10/2026, theo yêu cầu người dùng)**:
    Hệ Thống → Quản Lý Danh Mục → "🔗 Chức Danh ↔ Cấp Bậc (Gợi Ý Mặc Định)" cho
    gán sẵn 1 Cấp Bậc mặc định cho 1 Chức Danh (admin tự cấu hình, mỗi chức
    danh chỉ 1 cấp bậc mặc định). Khi Thêm/Sửa vị trí ở Cơ Cấu Tổ Chức, gõ/chọn
    đúng Chức Danh đã có cấu hình thì ô "Cấp Bậc" **tự điền sẵn** — thuần là
    GỢI Ý (CHỈ điền khi ô đang trống, KHÔNG đè Cấp Bậc admin đã tự chọn/sửa tay
    trước đó), vẫn gõ/sửa tay lại được bình thường sau khi tự điền.
- **Thâm niên (10/2026, chỉ đọc, tham khảo)**: Chi tiết hồ sơ hiện "Thâm niên"
  (tự tính từ "Ngày Vào Làm Việc" trên tài khoản VPDT đã liên kết tới hiện
  tại, làm tròn 1 chữ số thập phân — không lưu thành field riêng để tránh
  lệch dữ liệu nếu không tự cập nhật).
- **Vị Trí Kiêm Nhiệm (11/2026, theo yêu cầu người dùng — "kiêm nhiệm phải
  xuất phát từ Nhân Sự")**: khối "🏷️ Vị Trí Kiêm Nhiệm" trong Chi tiết hồ sơ
  (chỉ HR thêm/sửa, cùng khuôn khối Kỷ luật/Bổ Nhiệm — không hiện ở "👤 Hồ Sơ
  Của Tôi") — HR chọn **NHIỀU vị trí cùng lúc** (kể cả ở phòng ban khác) từ
  chính node POSITION thật trong Cơ Cấu Tổ Chức đang áp dụng (picker giống hệt
  "🏷️ Gán/Đổi Chức Vụ"), khác hẳn Chức Vụ chính thức (chỉ 1, quyết định
  Phòng Ban/Chức Danh "chính"). **Không tính vào biên chế (headcount)** của
  vị trí được kiêm nhiệm — chỉ phục vụ xem/xuất Excel ở "📊 Báo Cáo → 🏷️ Kiêm
  Nhiệm" (snapshot hiện tại, không có khoảng ngày để lọc, cùng khuôn Người
  Phụ Thuộc) và **tự động đồng bộ 1 CHIỀU** sang khối "🔀 Kiêm Nhiệm Phê
  Duyệt Quy Trình" (phần TRÊN, chỉ xem) ở Hệ Thống → Quản Lý Người Dùng →
  Sửa Người Dùng, ngay khi hồ sơ đã liên kết tài khoản VPDT (kể cả lúc liên
  kết sau nếu kiêm nhiệm đã gán trước). **TRƯỚC ĐÂY (10/2026)** "Vị Trí Kiêm
  Nhiệm" chỉ nhập tay ở màn Người Dùng, không liên quan gì tới Cơ Cấu Tổ
  Chức/Hồ Sơ Nhân Sự — ô đó **từ nay chỉ đọc** cho tài khoản đã liên kết hồ
  sơ (hiện ghi chú trỏ về Chi tiết hồ sơ), vẫn gõ tay được như cũ cho tài
  khoản KHÔNG liên kết hồ sơ nào (VD tài khoản kỹ thuật/admin hệ thống).
  - **KHÔNG tham gia quy trình phê duyệt (11/2026, theo yêu cầu người
    dùng)**: khối "🔀 Kiêm Nhiệm Phê Duyệt Quy Trình" ở Sửa Người Dùng có 2
    phần RIÊNG BIỆT — phần TRÊN (đồng bộ tự động từ Hồ Sơ Nhân Sự như mô tả
    ở trên, chỉ xem) và phần DƯỚI **"Gán Nhanh"** (admin tự gán tay, cần
    quyền quản lý Vị Trí Kiêm Nhiệm riêng). **CHỈ các vị trí gán qua "Gán
    Nhanh" (phần DƯỚI) mới được tính là người duyệt "Theo vị trí"/"Quy
    Trình Hỗn Hợp" ở các module khác** — vị trí đồng bộ từ Hồ Sơ Nhân Sự
    (phần TRÊN) KHÔNG còn được tính nữa, dù vẫn hiển thị đầy đủ ở đây để
    tham khảo. Lý do: tránh HR vô tình biến 1 người thành approver ở module
    khác chỉ vì gán cho họ 1 Vị Trí Kiêm Nhiệm phục vụ mục đích khác (báo
    cáo nhân sự), không ai chủ động gán cho mục đích phê duyệt. Muốn 1 người
    kiêm nhiệm tham gia phê duyệt thì admin phải tự gán lại qua "Gán Nhanh"
    cho đúng cặp Chức Danh/Phòng Ban đó.
- **"🏷️ Gán Chức Vụ Hàng Loạt" (10/2026, theo yêu cầu người dùng — di trú 500
  nhân viên)**: ở "Quản Lý Hồ Sơ", đủ cả 3 nút **Tải Mẫu/Nhập Excel/Xuất
  Excel** (quyền "✏️ Sửa" hồ sơ, cùng quyền nút "🏷️ Gán/Đổi Chức Vụ" tay ở
  Chi tiết hồ sơ) — mỗi dòng Excel khớp Phòng Ban/Siêu Thị + Chức Danh với
  ĐÚNG 1 vị trí có thật trong Cơ Cấu Tổ Chức đang áp dụng rồi gán luôn (tự
  điền Cấp Bậc + Quản Lý Trực Tiếp/Quản Lý Cấp Trên theo đúng cây, đồng bộ cả
  Phòng Ban/Chức Danh xuống tài khoản VPDT liên kết nếu có — y hệt "Gán/Đổi
  Chức Vụ" tay). Khớp sai/không khớp (sai chính tả, vị trí chưa có trong cây)
  bị báo lỗi rõ ở bước xem trước, không chặn các dòng khớp đúng khác. Nút
  "📊 Xuất Excel" (quyền "👁️ Xem Toàn Bộ") xuất Mã NV/Họ Tên/Phòng Ban/Chức
  Danh/Cấp Bậc/Vị Trí/Quản Lý Trực Tiếp/Trạng Thái Gán/Cập Nhật Lần Cuối —
  tiện rà soát hồ sơ nào còn thiếu Cấp Bậc cần gán tiếp.
  - **Tự động Gán Chức Vụ khi liên kết tài khoản đã khớp sẵn (11/2026)**: khi
    "📤 Nhập Excel" Hồ Sơ Nhân Sự **tạo mới** 1 hồ sơ có liên kết tài khoản
    (tự động hoặc HR tự chọn ở bước xem trước), nếu Phòng Ban/Chức Danh của
    CHÍNH tài khoản đó đã khớp ĐÚNG 1 vị trí có thật trong Cơ Cấu Tổ Chức
    đang áp dụng, hệ thống **tự Gán Chức Vụ luôn** (Cấp Bậc tự điền ngay,
    không cần chạy riêng "🏷️ Gán Chức Vụ Hàng Loạt" cho dòng này nữa) — chỉ
    áp dụng khi người nhập CŨNG có quyền "✏️ Sửa" hồ sơ. Không khớp/chưa có
    Cơ Cấu Tổ Chức áp dụng/ghi đè hồ sơ đã có thì bỏ qua lặng lẽ như cũ, vẫn
    cần dùng "🏷️ Gán Chức Vụ Hàng Loạt" cho các trường hợp này.
- **3 trường hành chính mới (10/2026, chỉ HR sửa, KHÔNG qua cơ chế "mở trường
  xem" vì không phải dữ liệu riêng tư — luôn hiển thị như Phòng Ban/Chức
  Danh)**: **Vị trí bàn làm việc**, **Ngày nghỉ hưu dự kiến**, **BHXH tại đơn
  vị này (Có/Không/chưa rõ)** — đối chiếu 3 cột tương ứng trong file Excel
  quản lý thủ công của bộ phận Nhân Sự trước đây.
- **Lịch Sử Nhân Sự** (khối cuối Chi tiết hồ sơ, chỉ hiện ở chế độ "Quản Lý
  Hồ Sơ"): gộp hiển thị theo thời gian **5 nguồn** — lịch sử chức vụ (mục
  trên), **Lịch Sử Thay Đổi & Chỉnh Sửa Hồ Sơ** (9/2026 — mỗi lần tạo mới/sửa
  hồ sơ, liệt kê đúng tên trường đã đổi, chỉ ghi khi THỰC SỰ có giá trị thay
  đổi), **Tái Tuyển** (9/2026 — mục trên), lịch sử hợp đồng lao động (mục
  4.5.4 bên dưới: tạo/kích hoạt/thay hợp đồng mới/chấm dứt/sửa tay), và Phụ
  Lục hợp đồng (tăng lương, đổi vị trí...) — xem đủ "ai tăng lương/thăng
  chức/đổi hồ sơ/tái tuyển khi nào" mà không phải mở nhiều màn khác nhau,
  **luôn sắp mới nhất lên đầu** (tính theo thời gian thực, không phải so sánh
  chuỗi ngày giờ). **Yêu cầu CẢ 2 quyền** "🗂️ Quản Lý Hồ Sơ Nhân Sự" **VÀ**
  "📝 Quản Lý Hợp Đồng Lao Động" (hoặc admin) — chặt hơn từng module riêng
  lẻ, vì dữ liệu gộp có cả lương/hợp đồng (vốn chỉ người có quyền Hợp Đồng
  Lao Động được xem) lẫn chức vụ; người chỉ có 1 trong 2 quyền sẽ không thấy
  khối này.
- **"📊 Báo Cáo"** — số liệu tổng hợp trên dựa vào Hồ Sơ Nhân Sự + Hợp Đồng Lao
  Động, nhưng bản thân màn xem báo cáo **KHÔNG** nằm lồng trong "Hồ Sơ Nhân
  Sự" — từ 9/2026 đã dời thành **module con RIÊNG cấp Nhân Sự** ("Nhân Sự →
  📊 Báo Cáo" trong menu sidebar, ngang hàng Hồ Sơ Nhân Sự/Hợp Đồng Lao Động),
  xem mục 4.5.5 bên dưới — cùng yêu cầu CẢ 2 quyền như Lịch Sử Nhân Sự ở trên,
  vì employeeProfiles/laborContracts là nhóm dữ liệu cực nhạy cảm KHÔNG đi
  qua màn Báo Cáo dùng chung (mục 4.9).

#### 4.5.4. Hợp Đồng Lao Động

**Nhân Sự → Hợp Đồng Lao Động** — **vai trò**: theo dõi vòng đời hợp đồng lao
động (Thử việc → Xác định thời hạn → Vô thời hạn) của từng nhân viên. **KHÁC
HẲN** module "Hợp Đồng" ở mục 4.3 (hợp đồng mua bán/nhà cung cấp) — 2 khái
niệm hoàn toàn tách biệt, không chung dữ liệu/màn hình. **Tạo/sửa/kích hoạt/
chấm dứt hợp đồng vẫn HR-only** (quyền **"📝 Quản Lý Hợp Đồng Lao Động"**/
admin) — không đổi. Riêng **XEM** thì từ 9/2026 có thêm 1 tầng: nhân viên
được tự xem (chỉ xem, không sửa) ĐÚNG hợp đồng của CHÍNH MÌNH (đối chiếu theo
tài khoản đăng nhập gắn với hồ sơ), HR/admin vẫn xem được TOÀN BỘ hợp đồng
của mọi nhân viên như cũ — hợp đồng của nhân sự "ngoài hệ thống" (nhập mã
không gắn tài khoản đăng nhập nào, dùng cho trường hợp phát sinh ngoài luồng
Onboarding chuẩn) không có ai để tự xem, vẫn chỉ HR xem được. **Xoá hợp đồng**
(10/2026, đợt rà soát chuyên sâu — trước đây lỡ gác bằng cờ Quản Trị Viên
chung, KHÔNG nhất quán với sửa/kích hoạt/bổ sung/đổi trạng thái) từ nay cũng
gác đúng **CHỈ bằng quyền "📝 Quản Lý Hợp Đồng Lao Động"** giống mọi thao tác
khác của module này — 1 tài khoản Quản Trị Viên KHÔNG được cấp riêng quyền
này (đúng nguyên tắc 3 ngoại lệ dữ liệu nhân sự nhạy cảm, xem mục 6) sẽ KHÔNG
còn tự động xoá được hợp đồng lao động nữa.

- **"Loại HĐLĐ" là danh mục tự cấu hình** (11/2026) — ô "Loại Hợp Đồng" ở đây
  VÀ ô "Loại HĐLĐ Dự Kiến" ở Onboarding (mục 4.5.2) dùng CHUNG 1 danh mục,
  quản lý tại **Hệ Thống → Quản Trị → 🗂️ Quản Lý Danh Mục → 📄 Danh Mục Loại
  HĐLĐ**. 3 loại mặc định (Thử việc/Xác định thời hạn/Vô thời hạn) có khoá 🔒
  — không xoá được (áp đúng luật "tối đa 2 lần gia hạn Xác Định Thời Hạn" nêu
  trên), chỉ đổi được tên hiển thị. Admin tự thêm loại mới tuỳ nhu cầu (VD
  "Hợp đồng thời vụ") — loại tự thêm **KHÔNG** áp giới hạn gia hạn nào, chỉ
  xoá được khi không còn hồ sơ Onboarding/Hợp Đồng nào đang dùng loại đó.

- **Đa số hợp đồng do hệ thống TỰ TẠO** theo đúng 3 mốc trong checklist
  Onboarding (mục 4.5.2), HR không cần tạo tay:
  - Việc **"Gửi thư mời nhận việc & hợp đồng lao động"** hoàn thành → tự tạo
    hợp đồng **Thử việc**, trạng thái **Nháp**.
  - Việc **"Đón tiếp, ký hợp đồng chính thức"** (ngày đầu tiên đi làm) hoàn
    thành → tự **kích hoạt** hợp đồng thử việc (Nháp → Đang hiệu lực).
  - Việc **"Ra quyết định: ký chính thức/gia hạn/chấm dứt"** (cuối kỳ thử
    việc) hoàn thành → HR bắt buộc chọn kèm quyết định **"Ký hợp đồng chính
    thức"** (đóng hợp đồng thử việc, tự tạo hợp đồng Xác định thời hạn mới ở
    trạng thái Nháp — HR vào hoàn thiện lương/ngày hết hạn rồi kích hoạt) hoặc
    **"Chấm dứt sau thử việc"** (đóng hẳn, không tạo hợp đồng mới).
  - Quy trình **Offboarding hoàn tất** → tự đóng (Đã chấm dứt) hợp đồng đang
    hiệu lực của nhân viên đó.
  - Quy trình **Offboarding hoàn tất** (đợt rà soát bảo mật v17.5) → nếu nhân
    viên đó CÓ tài khoản đăng nhập hệ thống, tự động **khoá tài khoản**
    (chuyển "Đang hoạt động" → "Đã khoá") VÀ vô hiệu hoá NGAY mọi phiên đăng
    nhập đang mở của tài khoản đó — không cần HR/admin tự tay khoá thủ công
    sau khi hoàn tất quy trình nghỉ việc.
- **Gia hạn hợp đồng Xác định thời hạn về sau** (không còn gắn với 1 việc
  Onboarding cụ thể nữa) là thao tác **tay** của HR ở màn Hợp Đồng Lao Động —
  quá **2 lần gia hạn liên tiếp bắt buộc chuyển Vô thời hạn** theo luật.
- **Tạo tay** chỉ dùng cho trường hợp ngoại lệ (nhân viên cũ chưa có dữ liệu
  trong hệ thống, hợp đồng phát sinh ngoài luồng Onboarding chuẩn). **Mã Nhân
  Viên MẶC ĐỊNH bắt buộc chọn từ Hồ Sơ Nhân Sự** (ô tìm-chọn, tránh gõ sai mã —
  chặn cả ở server, không chỉ ở giao diện) — tick **"Không lấy từ hồ sơ (nhập
  mã ngoài hệ thống)"** mới chuyển sang ô nhập tay tự do, dùng cho nhân viên
  cũ/cộng tác viên chưa có hồ sơ trong hệ thống.
- **"✏️ Chấm Dứt Thử Việc"** (MỚI 11/2026, theo yêu cầu TRỰC TIẾP người
  dùng — phủ 2 khoảng trống: nhân viên "nghỉ ngang" giữa thử việc chưa tới
  ngày Đánh Giá Thử Việc, VÀ HR muốn chấm dứt SỚM không cần đợi tới hạn) —
  nút này **KHÁC HẲN** quyết định "Chấm dứt sau thử việc" ở việc "Ra quyết
  định..." nêu trên (đó CHỈ dùng được đúng lúc cuối kỳ thử việc, trong
  checklist Onboarding) — dùng được **BẤT KỲ LÚC NÀO** trong thời gian thử
  việc, đặt ở **CẢ 2 nơi**: màn Hợp Đồng Lao Động (Chi Tiết hợp đồng Thử
  việc đang Nháp/Đang hiệu lực) VÀ màn Quy Trình Onboarding (Chi Tiết quy
  trình, chỉ hiện khi đang "Đang thực hiện"). Bấm 1 lần, nhập lý do, hệ
  thống **ĐỒNG THỜI** thực hiện cả 3 việc:
  1. Đóng hợp đồng Thử việc (chuyển "Đã chấm dứt").
  2. **Huỷ quy trình Onboarding liên kết** nếu còn "Đang thực hiện" (quy
     trình đã Hoàn Tất/Đã Huỷ từ trước thì bỏ qua, không hồi tố).
  3. **Chuyển Hồ Sơ Nhân Sự sang "Đã nghỉ" NGAY** — **KHÔNG cần đợi qua
     Offboarding** như bình thường (Offboarding đòi hỏi 1 tài khoản VPDT đã
     cấp, nhưng người thử việc bị loại sớm có thể CHƯA TỪNG được cấp tài
     khoản).
  Gác bằng đúng quyền **"📝 Quản Lý Hợp Đồng Lao Động"** (dùng được ở CẢ 2
  màn, không cần thêm quyền Onboarding riêng — huỷ quy trình/đổi Hồ Sơ Nhân
  Sự chỉ là hiệu ứng phụ tất yếu của hành động chấm dứt hợp đồng).
- Mỗi hợp đồng có thể **bổ sung thay đổi** (Phụ Lục) — loại thay đổi, **2 mốc
  thời gian riêng** ("Ngày áp dụng" — TUỲ CHỌN, khi quyết định được áp
  dụng/ban hành; và "Ngày hiệu lực" — BẮT BUỘC, khi thay đổi thật sự có hiệu
  lực, có thể trễ hơn ngày áp dụng), giá trị cũ/mới, ghi chú (VD tăng lương,
  đổi vị trí) — không giới hạn số lần, giữ nguyên lịch sử, **luôn hiển thị mới
  nhất lên đầu** (9/2026). Có thể **đính kèm Quyết định** (tệp PDF/Word/ảnh,
  tuỳ chọn) ngay khi thêm thay đổi — hiển thị lại kèm liên kết tải ở từng
  dòng Phụ Lục và ở khối "Lịch Sử Nhân Sự" gộp (mục 4.5.3), giúp tra soát có
  văn bản quyết định gốc đi kèm mỗi lần tăng lương/đổi vị trí giữa kỳ hợp
  đồng (v17.6).
  - **Định dạng tiền cho phụ lục** (9/2026, cập nhật lại theo phản hồi người
    dùng — đợt trước tự đoán theo nội dung ô "Loại thay đổi" có chứa chữ
    "lương" hay không, KHÔNG đáng tin vì người dùng có thể gõ Giá trị cũ/mới
    TRƯỚC khi gõ Loại thay đổi, giá trị gõ trước không được tự định dạng
    lại): thay bằng checkbox tường minh **"💰 Giá trị tiền"** ngay cạnh 2 ô
    Giá trị cũ/mới — **mặc định BẬT** (đa số phụ lục liên quan lương), gõ số
    vào là TỰ ĐỘNG hiện dấu chấm phân cách hàng nghìn ngay lập tức (giống ô
    Lương cơ bản), không phụ thuộc thứ tự gõ/nội dung ô Loại thay đổi nữa —
    tick TẮT khi thật sự cần gõ chữ tự do (VD đổi chức danh, ca làm...).
- **Tăng lương THẬT khác Phụ Lục ghi log** (9/2026, rà soát chuyên sâu — trước
  đây dễ nhầm lẫn: thêm 1 dòng Phụ Lục "tăng lương" chỉ LƯU LẠI văn bản/lịch
  sử để tra cứu, KHÔNG tự cập nhật số tiền hệ thống dùng để tính Lương hàng
  tháng, khiến kỳ Lương sau đó vẫn tính theo lương CŨ vô thời hạn dù HR tưởng
  đã tăng): hợp đồng **Đang hiệu lực** có thêm khối riêng **"💰 Cập Nhật Lương
  Cơ Bản"** — đây mới là cách DUY NHẤT đổi số tiền thật sự dùng để tính Lương
  (module 4.5.8), tách biệt hẳn với "➕ Thêm Thay Đổi" (chỉ ghi log).
- **7 khoản Phụ Cấp/Hỗ Trợ (10/2026, tuỳ chọn, THAM KHẢO — đối chiếu file
  Excel quản lý thủ công của bộ phận Nhân Sự)**: Phụ cấp trách nhiệm, Phụ cấp
  kiêm nhiệm, Phụ cấp độc hại nặng nhọc, Phụ cấp ăn trưa, Hỗ trợ đi lại, Hỗ
  trợ điện thoại, Phụ cấp/Hỗ trợ khác — nhập được ngay lúc tạo hợp đồng (khối
  gấp "➕/✏️ Phụ Cấp / Hỗ Trợ"), xem/sửa lại ở Chi tiết hợp đồng (cả khối
  "Hoàn thiện trước khi kích hoạt" và "💰 Cập Nhật Lương Cơ Bản"). **KHÔNG ảnh
  hưởng tính Lương hàng tháng** — module Lương (4.5.8) CHỈ đọc "Lương cơ bản",
  7 khoản này thuần tham khảo/đối chiếu, giao diện có ghi chú rõ để tránh HR
  nhầm lẫn với "💰 Cập Nhật Lương Cơ Bản".
- **Cảnh báo hết hạn màu sắc trên màn hình** (9/2026, khác hẳn job email
  60/45/30 ngày ở mục dưới — đây là badge hiển thị TRỰC TIẾP ở danh sách LẪN
  chi tiết hợp đồng): hợp đồng đang **Đang hiệu lực** còn **≤30 ngày** hiện
  badge **🟡 vàng**, **≤7 ngày hoặc đã quá hạn** hiện badge **🔴 đỏ**.
- **Sửa tay trực tiếp trên hợp đồng** (loại HĐ, ngày bắt đầu/hết hạn, lương cơ
  bản, phòng ban, tệp đính kèm) giờ cũng **tự ghi 1 dòng lịch sử** (giá trị cũ
  → mới từng trường thực sự đổi, người sửa, thời điểm) — trước đây chỉ các
  hành động hệ thống (tạo/kích hoạt/thay hợp đồng mới/chấm dứt/thêm Phụ Lục)
  mới ghi lịch sử, sửa tay không để lại dấu vết. Không ghi gì nếu submit mà
  không có trường nào thực sự thay đổi giá trị.
- **Cảnh báo hết hạn tự động** (job chạy mỗi 24h, mặc định ngưỡng 60/45/30
  ngày trước hạn — **admin tự sửa được danh sách ngưỡng** ở Hệ Thống > Quản
  Trị > Cấu Hình Email, mục 7.8, ô riêng cho Hợp Đồng Lao Động, tách biệt
  ngưỡng của Giấy Phép/Gia Hạn CNTT): gửi email tới HR (quyền
  "hrContractManage"/admin) — **không** gửi cho quản lý trực tiếp của nhân
  viên đó (đã bỏ theo yêu cầu người dùng, 11/2026) — nhắc gia hạn/đổi loại
  hợp đồng/khởi tạo Offboarding nếu không tiếp tục sử dụng lao động — không
  gửi trùng lặp cho cùng 1 ngưỡng.
- **Excel Tải Mẫu/Nhập/Xuất (10/2026, theo yêu cầu người dùng)** — 3 nút
  **"📥 Tải Mẫu"/"📤 Nhập Excel"/"📊 Xuất Excel"** ở đầu màn danh sách:
  - **Tải Mẫu/Nhập Excel**: CHỈ dùng để **SỬA HÀNG LOẠT** các hợp đồng **ĐANG
    HIỆU LỰC (ACTIVE)** đã có — **KHÔNG tạo hợp đồng mới** qua Excel (tránh
    phá vòng đời thử việc → chính thức → gia hạn vốn đang được hệ thống tự
    quản lý chặt, xem các mục trên). Mỗi dòng khớp theo **Mã Nhân Viên**, áp
    dụng cho đúng hợp đồng ACTIVE của người đó; không có hợp đồng ACTIVE nào
    thì dòng đó báo lỗi, HR tự xử lý tay. Cột sửa được: Loại HĐLĐ, Ngày Hiệu
    Lực/Hết Hạn, Lương Cơ Bản, 7 khoản Phụ Cấp/Hỗ Trợ, Phòng Ban — **để trống
    1 ô (khác dòng ví dụ) = GIỮ NGUYÊN giá trị đang có**, không xoá/không đổi
    field đó. Sau khi đọc file, màn xem trước hiện rõ dòng hợp lệ/lỗi/trùng mã
    ngay trong file (tự bỏ chọn sẵn dòng trùng, HR tự tick lại nếu vẫn muốn
    áp dụng) — bấm "✅ Xác Nhận Nhập" mới thật sự ghi, mỗi dòng xử lý độc lập
    (1 dòng lỗi không chặn các dòng còn lại).
  - **Xuất Excel**: xuất ĐÚNG danh sách đang lọc trên màn (theo Mã Nhân Viên/
    Trạng Thái đang chọn) — gồm cả cột sửa được lẫn vài cột **CHỈ XEM** để
    tra soát (Mã HĐ, Trạng Thái, Lần Gia Hạn, Ngày/Lý Do Chấm Dứt).
  - **"Đồng bộ sang Hồ Sơ Nhân Sự"**: không cần thêm bước nào — khối hiển thị
    hợp đồng ở Hồ Sơ Nhân Sự (mục dưới, "CHỈ XEM") đọc **LIVE** từ Hợp Đồng
    Lao Động mỗi lần hiển thị/xuất, nên sửa hợp đồng ở đây (qua Excel hay
    form) tự hiện lại đúng ngay, không có bản sao dữ liệu nào cần đồng bộ.
- **Excel Nhập TẠO MỚI hợp đồng hàng loạt (10/2026, theo yêu cầu người dùng —
  di trú file quản lý nhân sự cũ, VD 500 nhân viên chưa có hợp đồng nào trong
  hệ thống)** — 2 nút riêng **"📥 Tải Mẫu Tạo Mới"/"📤 Nhập Excel Tạo Mới"**
  (cạnh 2 nút Nhập Excel sửa hàng loạt ở trên, KHÔNG dùng chung mẫu/màn —
  khác hẳn về bản chất: mẫu này TẠO hợp đồng mới, mẫu kia CHỈ SỬA hợp đồng đã
  có):
  - Khoá/match theo **Mã Nhân Viên** — mã đó phải **đã có trong Hồ Sơ Nhân
    Sự** (nhập Hồ Sơ Nhân Sự trước), nếu không màn xem trước báo lỗi ngay
    dòng đó, không tự tạo hồ sơ hộ.
  - Mỗi dòng hợp lệ ở màn xem trước có 1 ô chọn hành động:
    - **employeeCode CHƯA có hợp đồng ACTIVE** → mặc định **"Tạo mới"**, tạo
      hợp đồng DRAFT mới qua **đúng** luồng tạo tay đơn lẻ (sinh mã hợp đồng,
      validate Lương/Phụ Cấp/Tỷ Lệ Lương Thử Việc, tính Lần Gia Hạn + áp luật
      "Xác định thời hạn tối đa 2 lần gia hạn" như tạo tay) — không có đường
      tắt nào bỏ qua các luật này qua Excel.
    - **employeeCode ĐÃ có hợp đồng ACTIVE** → màn xem trước đánh dấu TRÙNG
      (hiện rõ mã hợp đồng ACTIVE hiện có), mặc định **"Huỷ"** (an toàn, giữ
      nguyên hợp đồng cũ) — HR tự đổi sang **"Ghi đè"** nếu muốn áp các cột đã
      điền lên đúng hợp đồng ACTIVE đó (CHỈ ghi đè field có điền, để trống ô
      nào = giữ nguyên, cùng khuôn Nhập Excel sửa hàng loạt ở trên).
    - 2 dòng cùng Mã Nhân Viên trong 1 file cũng được đánh dấu trùng (mặc
      định Huỷ dòng lặp lại) — tự chọn lại nếu thật sự cần tạo/ghi đè.
  - Cột trong mẫu: Loại HĐLĐ, Ngày Hiệu Lực (bắt buộc), Ngày Hết Hạn (bắt
    buộc trừ Vô thời hạn), Lần Gia Hạn (để trống = hệ thống tự tính), Lương Cơ
    Bản, 7 khoản Phụ Cấp/Hỗ Trợ, 3 khoản Thu Nhập, Tỷ Lệ Lương Thử Việc —
    **KHÔNG có cột Phòng Ban** (hợp đồng mới luôn lấy theo phòng ban của
    người thực hiện import, giống tạo tay, điền vào cũng bị bỏ qua).
  - Bấm "✅ Xác Nhận Tạo/Ghi Đè" mới thật sự ghi; mỗi dòng xử lý độc lập (1
    dòng lỗi/bị chặn bởi luật nghiệp vụ không chặn các dòng còn lại), giới
    hạn 1500 dòng/lần như Nhập Excel sửa hàng loạt (nâng từ 300, 11/2026,
    theo yêu cầu người dùng).
- **Không làm ở đợt này** (đã cân nhắc, không phải bỏ sót): chưa có tầng nhân
  viên tự xem hợp đồng lao động của chính mình; thời hạn thử việc theo từng
  loại vị trí (chuyên môn/kỹ thuật/mùa vụ) vẫn dùng chung 1 mốc ước tính 60
  ngày (tài liệu thiết kế gốc ghi rõ cần HR/pháp chế rà soát lại theo luật
  hiện hành trước khi cứng hoá — xem mục 4.5.2, chỉ là mốc HIỂN THỊ tham
  khảo, không phải ràng buộc validate).

#### 4.5.5. Báo Cáo (Nhân Sự)

**Nhân Sự → 📊 Báo Cáo** (9/2026, dời từ tab lồng bên trong "Hồ Sơ Nhân Sự" ra
**module con RIÊNG cấp Nhân Sự** — ngang hàng Hồ Sơ Nhân Sự/Hợp Đồng Lao Động
trong menu sidebar, không lồng bên trong Hồ Sơ Nhân Sự nữa; đợt sau (cùng
9/2026, theo phản hồi người dùng) dời tiếp xuống **VỊ TRÍ CUỐI CÙNG** trong
danh sách dropdown Nhân Sự, sau "💰 Lương") — **vai trò**: số
liệu tổng hợp nhân sự, lọc theo khoảng thời gian (Từ ngày/Đến ngày) + tình
trạng HĐLĐ, ra 8 chỉ số cơ bản — nhân sự vào làm/nghỉ việc, hợp đồng mới/gia
hạn, tăng lương, thay đổi HĐLĐ khác, thăng chức/đổi chức danh, và **"HĐ sắp
hết hạn (≤30 ngày)"** (mục này LUÔN tính từ ngày hiện tại, không phụ thuộc bộ
lọc thời gian). **KHÔNG tạo collection/route mới** — vẫn đọc từ Hồ Sơ Nhân Sự
+ Hợp Đồng Lao Động qua route thống kê riêng `GET /api/hr-profile/reports`,
chỉ đổi nơi hiển thị cho đúng cấp module. **Yêu cầu CẢ 2 quyền** "🗂️ Quản Lý
Hồ Sơ Nhân Sự" **VÀ** "📝 Quản Lý Hợp Đồng Lao Động" (hoặc admin) — cùng mức
chặt như Lịch Sử Nhân Sự (mục 4.5.3), vì employeeProfiles/laborContracts là
nhóm dữ liệu cực nhạy cảm KHÔNG đi qua màn Báo Cáo dùng chung (mục 4.9).

#### 4.5.5b. Audit Nhân Sự (từ v29.61)

**Nhân Sự → 🔍 Audit Nhân Sự** (11/2026, theo yêu cầu người dùng — ngang hàng
"📊 Báo Cáo" trong menu sidebar) — **vai trò**: quét chủ động 4 nhóm điểm cần
rà soát trong Hồ Sơ Nhân Sự + Hợp Đồng Lao Động, **KHÁC HẲN** 3 audit ở
**Hệ Thống → ⚙️ Quản Trị** (Audit Quy Trình/Người Dùng/Hệ Thống — mục 7.1b/
7.1c, tất cả admin-only) ở 2 điểm: (1) sống **trong module Nhân Sự**, không
phải Hệ Thống; (2) **KHÔNG bắt buộc admin** — mở cho bất kỳ ai có quyền
"🗂️ Quản Lý Hồ Sơ Nhân Sự"/"👁️ Xem Toàn Bộ Hồ Sơ"/"✏️ Sửa Hồ Sơ"/"📝 Quản Lý
Hợp Đồng Lao Động"/"📊 Xem Báo Cáo Nhân Sự" (admin vẫn luôn xem được như mọi
màn khác).

- **4 nhóm phát hiện** (bấm "🔄 Quét Ngay" để quét thật, kết quả hiện ngay,
  sắp NGHIÊM TRỌNG lên đầu):
  - Hồ sơ còn ở trạng thái **Nháp** tồn đọng quá ngưỡng cấu hình (mặc định
    30 ngày) — hồ sơ ứng viên đã chủ động "Hủy" ở hàng đợi Onboarding (không
    nhận việc) KHÔNG bị báo (cố ý giữ Nháp để phục vụ báo cáo, không phải bị
    bỏ quên).
  - Hồ sơ đang **ACTIVE** (đang làm việc) nhưng **thiếu hẳn hợp đồng** nào
    trong hệ thống (NGHIÊM TRỌNG), hoặc hợp đồng gần nhất **vẫn ở Nháp** chưa
    kích hoạt (CẢNH BÁO), hoặc hợp đồng gần nhất đã chấm dứt/hết hạn/bị thay
    thế mà **chưa có hợp đồng ACTIVE kế tiếp** (NGHIÊM TRỌNG).
  - Hợp đồng đang **ACTIVE** nhưng **đã hết hạn** (ngày hết hạn đã qua) mà
    **chưa được xử lý** (NGHIÊM TRỌNG — hệ thống không tự chuyển trạng thái
    khi hết hạn, chỉ có job nhắc email trước hạn), hoặc **sắp hết hạn** trong
    ngưỡng cấu hình (mặc định 30 ngày, CẢNH BÁO) — bổ sung cho job nhắc email
    đã có (xem mục 4.5.4), không thay thế.
  - Hồ sơ đang ACTIVE **thiếu thông tin quan trọng**: thiếu CCCD/CMND báo
    riêng NGHIÊM TRỌNG (định danh pháp lý cốt lõi); thiếu 1 hoặc nhiều trong
    SĐT liên hệ/địa chỉ thường trú/số tài khoản ngân hàng/mã số thuế/số BHXH
    gộp chung 1 dòng CẢNH BÁO, nêu rõ đúng những trường còn thiếu.
- **2 ngưỡng chỉnh được ngay trên màn** ("hồ sơ Nháp tồn đọng"/"hợp đồng sắp
  hết hạn", mặc định 30 ngày mỗi ngưỡng) — đổi xong tự lưu.
- **Tự động quét hằng ngày + gửi email khi có thay đổi** (tick ô tương ứng) —
  người XEM màn rộng hơn người NHẬN email: người chỉ có "📊 Xem Báo Cáo Nhân
  Sự" xem được màn nhưng KHÔNG nhận email cảnh báo (chỉ người quản lý thật —
  Quản Lý/Sửa Hồ Sơ hoặc Quản Lý Hợp Đồng — và admin mới nhận).
- **Không có quyền mới nào** — chỉ tái dùng 5 quyền Nhân Sự đã có sẵn, không
  cần sửa Ma Trận Phân Quyền.

#### 4.5.6. Công & Phép

**Nhân Sự → Công & Phép** — **vai trò**: chấm công (qua máy chấm công vật lý)
+ quản lý phép năm + lịch phân ca/đổi ca cho nhân viên Siêu Thị. **Mở cho MỌI
người** đã đăng nhập (khối "Của Tôi" — khác hẳn Hợp Đồng Lao Động ở mục 4.5.4,
HR-only) vì ai cũng cần tự xem chấm công/phép năm/nộp đơn nghỉ phép của chính
mình; các khối quản lý bên trong (Duyệt Nghỉ Phép/Phân Ca Siêu Thị/Quản Lý &
Cấu Hình) tự ẩn/hiện theo đúng quyền.

- **2 mô hình chấm công, xác định tự động theo Vị Trí (HO/Siêu Thị) của nhân
  viên** (trường có sẵn trên hồ sơ Người Dùng, không thêm cấu hình mới):
  **Giờ Hành Chính** (nhân viên Văn Phòng — so với 1 khung giờ chuẩn công ty
  duy nhất, ví dụ 08:00-17:00) và **Theo Ca** (nhân viên Siêu Thị — so với ca
  cụ thể đã được phân trong **Lịch Phân Ca**, xem bên dưới).
- **Chấm công CHỈ đến từ máy chấm công vật lý/hệ thống trung gian** đẩy dữ
  liệu qua API riêng (xem "API Máy Chấm Công" bên dưới) — **không có nút
  Check-in/Check-out thủ công trong app**, giữ đúng 1 nguồn dữ liệu chính.
  Mỗi lượt quẹt tự ghi nhận giờ vào (lượt đầu trong ngày) và giờ ra (lượt
  cuối), tự đánh dấu **đi muộn/về sớm/tăng ca ngày lễ/tăng ca cuối tuần**
  theo cấu hình. HR sửa/bổ sung tay ở **"Quản Lý & Cấu Hình"** khi máy chấm
  công lỗi/nhân viên quên quẹt thẻ.
- **Đơn nghỉ phép** (Phép năm / Nghỉ không lương / Nghỉ ốm / **Nghỉ theo giờ**
  / **Việc riêng**) — nhân viên tự nộp cho CHÍNH MÌNH (chọn loại, từ ngày, đến
  ngày, lý do), nghỉ phép năm bị chặn ngay lúc nộp nếu vượt quá số ngày còn
  lại. **Số ngày trừ CHỈ tính ngày làm việc thật (10/2026, rà soát chuyên
  sâu)**: với **Phép năm** và **Nghỉ không lương**, số ngày trừ vào quỹ
  phép/lương KHÔNG còn đếm cả ngày lịch — tự động **loại Thứ 7/Chủ Nhật và
  ngày lễ đã cấu hình** ở Danh Mục, chỉ đếm đúng số ngày làm việc thật trong
  khoảng nghỉ (VD đơn nộp từ Thứ Sáu đến Thứ Hai tuần sau chỉ trừ 2 ngày, không
  phải 4 ngày lịch) — trước đây trừ cả 2 ngày cuối tuần dù nhân viên vốn không
  phải đi làm những ngày đó, vừa trừ sai quỹ phép năm vừa trừ sai lương (đơn
  Nghỉ không lương). **Nghỉ ốm/Việc riêng** vẫn giữ nguyên đếm theo ngày lịch
  như trước (chưa đổi ở đợt này). **Nghỉ theo giờ** dùng form riêng (chọn đúng
  1 ngày + giờ bắt đầu/kết thúc thay vì khoảng Từ ngày–Đến ngày) — không trừ
  vào phép năm, không sinh bản ghi chấm công nguyên ngày (chỉ ghi nhận khoảng
  giờ nghỉ). **Việc riêng** dùng chung khuôn Từ ngày–Đến ngày như Nghỉ không
  lương/Nghỉ ốm, cũng không trừ phép năm. Quản lý trực tiếp (cần thêm quyền
  **"✅ Duyệt Nghỉ Phép"**, không tự động có chỉ vì là quản lý) hoặc HR duyệt/
  từ chối; đơn được duyệt **tự động trừ phép năm** (chỉ loại Phép năm) và
  **tự sinh bản ghi chấm công loại nghỉ phép** cho từng ngày trong khoảng nghỉ
  (không ghi đè nếu ngày đó đã có loại nghỉ khác). Nhân viên tự huỷ được đơn
  đang chờ duyệt hoặc đã duyệt nhưng chưa tới ngày nghỉ. **Từ 9/2026**: huỷ 1
  đơn phép năm ĐÃ DUYỆT (còn trong tương lai) nay tự **hoàn lại đúng số ngày**
  đã trừ vào quỹ phép năm VÀ tự dọn lại các bản ghi chấm công đã sinh theo
  đơn đó về trạng thái trống — trước đây huỷ chỉ đổi trạng thái đơn, số ngày
  phép đã trừ và bản ghi chấm công vẫn còn nguyên, nhân viên mất oan ngày
  phép dù chưa hề nghỉ. **Duyệt phép tự huỷ ca đã phân trùng ngày (mô hình
  theo ca, 9/2026)**: nhân viên chấm công Theo Ca (SHIFT_BASED) — duyệt đơn
  phép của họ tự động huỷ (chuyển "Đã huỷ") mọi dòng phân ca ở "📅 Phân Ca
  Siêu Thị" trùng đúng khoảng ngày nghỉ, không cần quản lý ca vào huỷ tay
  từng dòng; trước đây ca trực vẫn hiện như chưa nghỉ.
- **Phép năm** — số ngày chuẩn 12 ngày/năm (+ 1 ngày mỗi 5 năm thâm niên),
  tính theo tỷ lệ số tháng còn lại nếu vào làm giữa năm; HR **tạo/điều chỉnh
  tay** ở "Quản Lý & Cấu Hình" (carry-over, quyết định riêng của công ty).
  **Tự động tạo bù sang năm mới** (9/2026, rà soát chuyên sâu — trước đây quỹ
  Phép Năm CHỈ được tạo đúng 1 lần lúc Onboarding hoàn tất, không có gì tự
  tạo lại cho năm sau, nhân viên bị chặn xin nghỉ Phép Năm từ 1/1 hàng năm
  tới khi HR nhớ tạo tay từng người): job nền chạy mỗi 24h tự quét MỌI nhân
  viên đang hoạt động (có hợp đồng lao động) chưa có quỹ phép năm hiện tại,
  tự tạo bù — dùng ngày hợp đồng SỚM NHẤT (kể cả hợp đồng thử việc cũ đã
  chuyển trạng thái) để tính đúng thâm niên, không phải ngày hợp đồng đang
  hiệu lực hiện tại (có thể chỉ là ngày ký lại/chuyển loại hợp đồng).
  Khi Offboarding hoàn tất, hệ thống tự tính **số tiền quy đổi phép chưa nghỉ
  tham khảo** (đơn giá ngày công × số ngày còn lại) gắn vào đúng việc "Tính
  lương, phép năm chưa nghỉ, khấu trừ" trong checklist (mục 4.5.2), hiển thị
  ngay trên dòng công việc đó — **chỉ tham khảo**, kế toán tự quyết định có
  thêm vào phiếu lương kỳ cuối của nhân viên hay không (dòng "Thưởng khác" ở
  module **Lương**, mục 4.5.8) chứ hệ thống không tự động ghi thẳng vào phiếu.
  **LỖI THẬT PRODUCTION đã vá (12/2026)**: do một thiếu sót kỹ thuật từ lúc
  xây tính năng "Tự động tạo bù sang năm mới" (9/2026), cơ chế tự tạo quỹ
  Phép Năm (cả lúc Onboarding hoàn tất LẪN job rollover 24h nói trên) **CHƯA
  TỪNG tạo thành công cho bất kỳ nhân viên nào** — luôn báo lỗi ngầm
  "Cannot insert the value NULL into column 'Id'..." (chỉ phát hiện được sau
  khi vá xong lỗi "Nhật Ký Lỗi Hệ Thống" không ghi log ở v31.97, người dùng
  mới thấy log lỗi này lần đầu). Đã vá tận gốc — quỹ Phép Năm nay tự tạo
  đúng như thiết kế ban đầu. **Nhân viên có quỹ Phép Năm hiện 0/thiếu do lỗi
  này cần được HR rà soát và tạo/điều chỉnh tay bổ sung** ở "Quản Lý & Cấu
  Hình" cho đúng số ngày đáng lẽ đã có (job chỉ tự tạo cho năm HIỆN TẠI từ
  lúc chạy lại, không tự bù ngược cho các năm đã qua).
- **Lịch Phân Ca** (chỉ áp dụng Siêu Thị) — Quản Lý Siêu Thị (quyền **"📅 Quản
  Lý Lịch Phân Ca"**) hoặc HR lập lịch (chọn nhân viên, ngày, ca theo **Mẫu Ca
  Làm Việc** đã cấu hình sẵn, siêu thị), chặn phân trùng ngày cho cùng 1 nhân
  viên; huỷ được 1 dòng đã phân. **Xin Đổi Ca** — nhân viên tự xin đổi 1 ca
  của mình cho người khác (đổi **1 CHIỀU**: ca chuyển hẳn sang người nhận,
  không hoán đổi 2 chiều — 2 người muốn hoán đổi cho nhau thì mỗi người tự
  nộp 1 đơn xin đổi đúng ca của mình), Quản Lý Siêu Thị đúng siêu thị đó (quyền
  **"🔄 Duyệt Đổi Ca"**, tách riêng khỏi quyền lập lịch — 1 người có thể chỉ có
  1 trong 2) hoặc HR duyệt — duyệt đổi ca (9/2026) tự kiểm tra thêm người
  **NHẬN** ca có đang trùng lịch phân ca ngày đó không (trước đây chỉ chặn
  trùng lịch lúc TẠO phân ca, chưa chặn ở bước duyệt đổi ca), tránh 1 nhân
  viên vô tình bị gán 2 ca chồng nhau cùng ngày.
- **API Máy Chấm Công** (`POST /api/attendance/clock-punch`, xác thực bằng
  **API key RIÊNG** cấp ở "Quản Lý & Cấu Hình" — **KHÔNG dùng chung** API Xác
  Thực Ngoài ở Hệ Thống, mục 7.9 — tách riêng để giảm phạm vi ảnh hưởng nếu 1
  trong 2 loại key bị lộ, máy chấm công vật lý thường đặt ở nơi công cộng hơn):
  body `{"employeeCode","timestamp"}`, định danh nhân viên bằng **Mã Nhân
  Viên** (khớp Hồ Sơ Nhân Sự). Quản lý key (tạo/thu hồi/giới hạn IP nguồn)
  cùng khuôn API Xác Thực Ngoài, chỉ admin thấy được key thật (chỉ hiện đúng 1
  lần lúc tạo).
- **Cấu Hình** (HR, quyền **"🕐 Quản Lý Chấm Công"**) — Giờ Hành Chính (giờ
  vào/ra chuẩn công ty, thời gian trễ được phép), **Ngày Lễ/Nghỉ Cố Định**
  (loại trừ khỏi tính đi muộn/tính tăng ca ngày lễ), **Mẫu Ca Làm Việc** (mã
  ca, tên, giờ bắt đầu/kết thúc, số giờ chuẩn — dùng chung cho mọi siêu thị;
  sửa tại chỗ 1 ca đã tạo bằng nút **"✏️ Sửa"** — giữ nguyên id nên lịch phân
  ca đã lập không bị ảnh hưởng, kể cả khi đổi Mã Ca).
- **Phân quyền** (khối cây phân quyền Nhân Sự): **"🕐 Quản Lý Chấm Công"**
  (HR, toàn quyền — chấm công/phép năm/cấu hình toàn công ty), **"✅ Duyệt
  Nghỉ Phép"** (quản lý trực tiếp — CHỈ duyệt được đơn của nhân viên thực sự
  thuộc quyền quản lý, xác định qua đúng cây Quản Lý Trực Tiếp ở mục 4.5.1),
  **"📅 Quản Lý Lịch Phân Ca"** + **"🔄 Duyệt Đổi Ca"** (Quản Lý Siêu Thị —
  giới hạn đúng siêu thị của mình, 2 cờ độc lập).
- **Không làm ở đợt này** (đã cân nhắc, không phải bỏ sót): không có nút chấm
  công thủ công trong app (chỉ máy vật lý + HR sửa tay); đổi ca 1 chiều (không
  hoán đổi chéo 2 dòng); không tự động sinh lịch phân ca tuần đầu từ checklist
  Onboarding — Quản Lý Siêu Thị/HR tự lập lịch thủ công.

#### 4.5.7. Quản Lý & Phản Hồi Ý Kiến

Phía Nhân Sự của **🤝 HCRC Đồng Hành** (mục 4.1) — **vai trò**: nơi Nhân Sự
trả lời câu hỏi nhân viên gửi qua HCRC Đồng Hành, đúng khuôn **1 hỏi–1 đáp**
(không phải khung chat trao đổi nhiều lượt như hỗ trợ khách hàng thông thường
— gửi 1 câu hỏi, nhận đúng 1 câu trả lời, hết). Câu hỏi được phân loại theo
danh mục **"Chủ Đề"** (admin tự thêm/bớt/đổi nhãn ở màn Biểu Mẫu, mục 7.3) để
Nhân Sự lọc/phân công dễ hơn khi có nhiều câu hỏi. Thông báo có câu hỏi mới chỉ
qua **cờ chưa đọc** ngay trong giao diện (không gửi email) — thiết kế có chủ
đích vì đây là kênh nội bộ tần suất thấp, không cần thêm 1 lớp email dễ bị bỏ
quên/spam như các luồng phê duyệt khác.

- **Rút lại khi còn chờ phản hồi (9/2026)**: gửi nhầm/muốn rút lại câu hỏi
  trong khi Nhân Sự CHƯA trả lời thì nhân viên tự bấm "🚫 Rút lại" ngay tại
  mục "📨 Câu Hỏi Của Tôi" — chuyển sang "Đã rút lại", không xoá hẳn (giữ lịch
  sử). Nhân Sự đã trả lời rồi thì không rút lại được nữa, và ngược lại — câu
  hỏi ĐÃ RÚT thì Nhân Sự cũng không còn trả lời được nữa (tránh trả lời nhầm
  vào câu hỏi người gửi đã tự huỷ ý định hỏi).

#### 4.5.8. Lương

**Nhân Sự → Lương** — **vai trò**: lập/tính/duyệt/công bố phiếu lương hàng
tháng, tổng hợp từ Hợp Đồng Lao Động (lương cơ bản) + Công & Phép (làm thêm
giờ, nghỉ không lương) + Hồ Sơ Nhân Sự (người phụ thuộc giảm trừ thuế). Mở cho
**MỌI người** đã đăng nhập ở mức xem — mỗi nhân viên tự xem được phiếu lương
CỦA CHÍNH MÌNH (tab "Phiếu Lương Của Tôi", không tắt được); khối "Quản Lý Kỳ
Lương" (lập/tính/duyệt) tự ẩn/hiện theo đúng quyền.

- **3 tầng quyền TÁCH BIỆT** (nguyên tắc kiểm soát nội bộ kế toán — không ai
  vừa lập vừa tự duyệt lương của chính đợt mình lập): **"💰 Lập/Tính Lương"**
  (kế toán/HR — tạo kỳ, tính lương tự động, điều chỉnh tay từng dòng, gửi
  duyệt), **"✅ Duyệt Lương"** (thường là Giám Đốc/Kế Toán Trưởng cấp cao hơn
  — duyệt/từ chối/chốt kỳ/công bố), và quyền xem-của-mình mặc định BẬT cho
  mọi tài khoản không tắt được. **Chặn tự duyệt kỳ do chính mình tạo**
  (10/2026, rà soát chuyên sâu): trước đây 1 tài khoản có ĐỦ CẢ 2 quyền (VD
  admin được cấp thêm cả Lập/Tính lẫn Duyệt) vẫn tự tạo — tự gửi duyệt — tự
  duyệt được đúng kỳ do chính mình tạo, mất hẳn ý nghĩa "phân tách nhiệm vụ".
  Từ nay bấm "Duyệt" bị chặn (kèm thông báo rõ) nếu người bấm chính là người
  đã tạo kỳ lương đó — **kể cả admin** (module Lương không có ngoại lệ admin,
  xem đầu mục 4.5.8), phải nhờ 1 người khác có quyền Duyệt Lương xác nhận độc
  lập.
- **Vòng đời 1 kỳ lương**: **Nháp** (mới tạo, kế toán bấm "Tính Lương" để hệ
  thống tự tính hàng loạt cho toàn bộ nhân viên đang hoạt động, rà soát/điều
  chỉnh tay từng dòng nếu cần — VD thêm phụ cấp/thưởng/tạm ứng/phạt) →
  **Chờ Duyệt** (gửi duyệt, không sửa tay được nữa) → **Đã Duyệt** hoặc bị
  **Từ Chối** (quay lại Nháp, kèm lý do, sửa lại rồi gửi lại) → **Đã Chốt**
  (khoá hoàn toàn, không sửa được nữa) → **Đã Công Bố** (nhân viên bắt đầu
  xem được phiếu lương của mình + nhận **thông báo trong app**, xem chuông 🔔
  ở góc màn hình — module dùng chung cho mọi thông báo hệ thống từ nay về
  sau, không qua email). Có nút **"Mở Lại"** (bắt buộc nhập lý do) đưa kỳ đã
  Chốt/Công Bố về Nháp để sửa sai sót phát hiện muộn. **Xoá kỳ tạo nhầm
  (9/2026)**: kỳ lương tạo nhầm (sai tháng/năm/tên) hiện nút "🗑️ Xoá" ngay
  tại danh sách — CHỈ khi còn Nháp và CHƯA từng bấm "Tính Lương" lần nào; kỳ
  đã có dữ liệu tính lương hoặc đã qua bất kỳ bước duyệt nào phải giữ lại làm
  lịch sử, không xoá được.
- **Các dòng tự động tính** (có dữ liệu nguồn thật trong hệ thống): Lương cơ
  bản (theo Hợp Đồng Lao Động đang hiệu lực), Làm thêm giờ 150%/200%/300%
  (theo bản ghi chấm công loại Tăng ca ngày thường/cuối tuần/lễ tết), Trừ
  ngày nghỉ không lương, BHXH/BHYT/BHTN, Thuế TNCN (lũy tiến theo giảm trừ
  bản thân + người phụ thuộc khai ở Hồ Sơ Nhân Sự). **Các dòng nhập tay** (kế
  toán tự thêm lúc rà soát, vì công ty chưa xác nhận chính sách/hệ thống chưa
  có dữ liệu nguồn để tự tính đúng): phụ cấp ăn trưa/điện thoại/chức vụ/ca
  đêm/ngày lễ, thưởng KPI, thưởng khác, tạm ứng, phạt.
- **⚠️ Cấu Hình Tỷ Lệ** (nút riêng trong màn Lương, quyền Lập/Tính hoặc Duyệt)
  — %BHXH/BHYT/BHTN, biểu thuế TNCN 7 bậc, mức giảm trừ bản thân/người phụ
  thuộc, số ngày công chuẩn HO/Siêu thị, hệ số tăng ca: **toàn bộ là số THAM
  KHẢO admin phải tự xác nhận/sửa lại đúng số thật của công ty trước khi chạy
  lương thật lần đầu** — đặc biệt **trần lương đóng BHXH** đang để mặc định
  RẤT LỚN (coi như không giới hạn) vì đây là số thay đổi theo lương tối thiểu
  vùng từng thời kỳ, không có cơ sở đoán đúng.
- **Xuất phiếu lương PDF** — nhân viên tự xuất phiếu lương của mình (đã công
  bố) ra file PDF ngay tại trình duyệt (không qua server), giữ lại làm hồ sơ
  cá nhân.
- **Liên kết Offboarding**: khi hoàn tất việc "Tính lương, phép năm chưa nghỉ"
  trong checklist Offboarding (mục 4.5.2/4.5.6), số tiền quy đổi phép chưa
  nghỉ hiện thị tham khảo ngay trên dòng công việc đó — kế toán tự thêm vào
  phiếu lương kỳ cuối của nhân viên (dòng "Thưởng khác") nếu công ty quyết
  định chi trả, hệ thống không tự động ghi thẳng vào phiếu lương.
- **Nhân viên nghỉ việc GIỮA kỳ lương** (v17.6): trước đây "Tính Lương" chỉ
  lấy nhân viên đang "Đang làm việc" — ai hoàn tất Offboarding TRƯỚC khi kế
  toán bấm "Tính Lương" của kỳ đó bị bỏ sót hoàn toàn, không có phiếu lương
  nào dù đã làm việc một phần kỳ. Từ nay hệ thống VẪN đưa những nhân viên này
  vào tính (dò theo ngày nghỉ việc cuối cùng của quy trình Offboarding đã
  hoàn tất, nằm trong khoảng kỳ đang tính) — phiếu lương sinh ra có ghi chú rõ
  ngày nghỉ việc ở dòng Lương cơ bản. **Lưu ý quan trọng**: hệ thống KHÔNG tự
  trừ tương ứng số ngày không làm việc sau khi nghỉ (vẫn tính đủ 1 tháng lương
  cơ bản theo hợp đồng) — kế toán BẮT BUỘC tự rà soát và dùng "Điều chỉnh dòng
  lương" để trừ đúng phần chưa làm việc trước khi duyệt.
- **Nhân viên MỚI VÀO LÀM giữa kỳ lương** (9/2026, chiều NGƯỢC LẠI với mục
  "Nhân viên nghỉ việc GIỮA kỳ" ở trên — trước đây KHÔNG có cảnh báo tương tự,
  người mới vào làm giữa tháng vẫn được cộng đủ 1 tháng Lương cơ bản mà không
  ai biết cần rà soát): nếu ngày hợp đồng SỚM NHẤT của nhân viên (không phải
  hợp đồng ACTIVE hiện tại — tránh nhầm với ngày ký lại/chuyển loại hợp đồng
  giữa kỳ) rơi vào giữa kỳ đang tính, dòng Lương cơ bản tự ghi chú rõ ngày vào
  làm để kế toán tự rà soát + dùng "Điều chỉnh dòng lương" trừ đúng phần chưa
  vào làm nếu cần — hệ thống vẫn KHÔNG tự trừ.
- **Đổi Lương Cơ Bản GIỮA kỳ lương đang tính** (9/2026, cùng tinh thần 2 mục
  ở trên): nếu HR dùng "💰 Cập Nhật Lương Cơ Bản" sửa thẳng lương trên hợp
  đồng đang hiệu lực NGAY TRONG kỳ đang tính (thay vì tạo hợp đồng mới/phụ
  lục), dòng Lương cơ bản cũng tự ghi chú rõ ngày đổi, nhắc rằng mức đang
  hiển thị LÀ MỨC SAU KHI ĐỔI (chưa chia tỷ lệ theo ngày hiệu lực thật) —
  trước đây không có cảnh báo nào, phiếu lương vẫn tính đủ tháng theo mức
  MỚI dù đổi giữa kỳ. Hệ thống vẫn KHÔNG tự chia tỷ lệ — kế toán tự "Điều
  chỉnh dòng lương" nếu cần bù/trừ đúng phần chênh lệch.
- **Hợp đồng ACTIVE đã quá hạn (endDate) nhưng chưa ai chuyển "Hết Hạn"**
  (10/2026, rà soát chuyên sâu): hệ thống **KHÔNG có job tự động chuyển trạng
  thái hợp đồng ACTIVE → EXPIRED** khi qua ngày hết hạn (chỉ có job nhắc email
  60/45/30 ngày, xem mục 4.5.4) — nếu kế toán bấm "Tính Lương" cho 1 kỳ mà
  nhân viên vẫn còn hợp đồng ACTIVE nhưng endDate đã qua so với kỳ đang tính,
  dòng Lương cơ bản vẫn tính **ĐỦ lương như bình thường** (hệ thống không tự
  ý cắt lương/đổi trạng thái hợp đồng) nhưng ghi chú **CẢNH BÁO** rõ ngày hết
  hạn thật — kế toán/HR cần rà soát: gia hạn hợp đồng, ký hợp đồng mới, hoặc
  khởi tạo Offboarding nếu nhân viên đã thực sự nghỉ việc. Hợp đồng **Vô thời
  hạn** không bao giờ bị coi là "hết hạn" (không có endDate).
- **Chặn Gửi Duyệt nếu có phiếu lương "Thực nhận" ÂM** (9/2026): thường do
  khấu trừ tạm ứng/phạt nhập tay ở "Điều chỉnh dòng lương" lớn hơn cả lương
  gộp — trước đây lọt qua được toàn bộ luồng Gửi Duyệt → Duyệt → Chốt → Công
  Bố mà không ai cảnh báo (công ty không thể trả lương âm cho nhân viên). Từ
  nay bấm "Gửi Duyệt" sẽ bị chặn, nêu rõ (các) mã nhân viên đang bị âm lương,
  kế toán phải sửa lại đúng số tiền ở "Điều Chỉnh" trước khi gửi duyệt được.
- **Mở Lại kỳ đã Công Bố tự xoá cờ "đã xem"** (9/2026): trước đây mở lại 1 kỳ
  ĐÃ CÔNG BỐ (VD phát hiện sai sót sau khi nhân viên đã xem phiếu) không xoá
  cờ "đã xem" trên các phiếu lương — sau khi kế toán sửa lại số liệu và Công
  Bố lại, phiếu vẫn hiện "đã xem" dù nhân viên chưa hề xem bản ĐÃ SỬA. Từ nay
  Mở Lại 1 kỳ đã Công Bố tự xoá cờ này trên mọi phiếu lương của kỳ đó, để
  nhân viên thấy lại đúng trạng thái "chưa xem" khi số liệu mới được Công Bố.
- **Tính lại 1 kỳ KHÔNG còn xoá mất phụ cấp/thưởng/tạm ứng/phạt đã nhập tay
  cho người khác** (v17.6): trước đây bấm "Tính Lương" lại (VD chỉ để bổ sung
  1 nhân viên mới sót/sửa lỗi chấm công của 1 người) xoá HẲN mọi phiếu lương
  cũ của kỳ rồi dựng lại từ đầu — mất luôn các dòng "Điều chỉnh dòng lương" đã
  nhập tay cho TẤT CẢ nhân viên khác trong kỳ đó. Từ nay các dòng điều chỉnh
  tay được giữ lại và gộp vào phiếu lương mới tính cho đúng người đó.
- **Không làm ở đợt này** (đã cân nhắc, không phải bỏ sót): chưa có danh mục
  thành phần lương admin tự thêm/bớt được (danh mục 17 mã hiện cố định trong
  code, sửa được nhanh khi có yêu cầu thật); chưa tự tính phụ cấp ca đêm/thưởng
  KPI (chưa có dữ liệu nguồn thật — cờ ca đêm/điểm KPI thật); chưa hỗ trợ tách
  lương Gross/Net theo từng nhân viên (mặc định tính theo mô hình Gross — nhân
  viên tự chịu BHXH/BHYT/BHTN/thuế trừ vào lương).

### 4.6. Báo Cáo Định Kỳ

Nhân viên nộp báo cáo (thường theo tuần) → người có quyền tổng hợp chọn + sắp
thứ tự + merge các báo cáo con → sửa tự do → phát hành (trình chiếu toàn màn
hình hoặc xuất PDF). Có 2 hình thức nhập: nhập trực tiếp trên form, hoặc ghép
file PDF đã có sẵn. **Lưu ý phân biệt**: đây là 1 quy trình nghiệp vụ chủ động
(nhân viên chủ động nộp theo kỳ) — khác hẳn module **Báo Cáo** (mục 5), vốn chỉ
là màn tổng hợp/giám sát số liệu đọc từ các module khác, không có luồng nghiệp
vụ riêng của nó.

**Nhắc hạn nộp báo cáo qua email (từ 9/2026)**: job nền quét mỗi 24h các kỳ
đang MỞ (`OPEN`) còn/đã qua hạn nộp (`endTime`) đúng ngưỡng **còn 3 ngày / còn
1 ngày / đã tới hạn** — với mỗi ngưỡng, gửi email tới đúng người có quyền
"Tạo/Nộp Báo Cáo" (`reportEntryCreate`) của TỪNG phòng ban còn thiếu báo cáo
(chưa có bản nộp `SUBMITTED` cho kỳ đó), không nhắc lại phòng đã nộp đủ. Trước
đây chỉ Giấy Phép/Hợp Đồng/Gia Hạn CNTT có nhắc hạn tự động, Báo Cáo Định Kỳ
hoàn toàn không có gì nhắc — người tổng hợp chỉ biết thiếu báo cáo khi tự vào
kiểm tra thủ công.

Ngoài bản tổng hợp CHÍNH THỨC (chọn+sắp+merge báo cáo con nhân viên tự nộp) còn
có box riêng **"🗂️ Đối Chiếu Theo Công Việc"** (sub-tab Tổng Hợp) — tự sinh 1
bản đối chiếu CHỈ XEM từ công việc thật ghi nhận trong module Công Việc
(`DB.tasks`), TÁCH RIÊNG hoàn toàn, không publish/không ảnh hưởng bản chính
thức. Mặc định gồm mọi việc trong phạm vi phòng ban của kỳ, mốc thời gian tự
suy ra từ chuỗi kỳ báo cáo (kỳ CLOSED liền trước → hạn chót kỳ này). Có thêm bộ
lọc (chỉ áp dụng NGAY LẦN BẤM NÚT, không lọc trực tiếp bảng đang xem):
- **Trạng thái**: Chưa bắt đầu/Đang thực hiện/Đã hoàn thành, hoặc **Quá hạn**
  (nhóm phái sinh — lọc theo cờ quá hạn module tự tính, không phải 1 trạng
  thái lưu trong dữ liệu).
- **Từ ngày/Đến ngày**: GHI ĐÈ mốc bắt đầu/kết thúc tự suy ra ở trên (không
  phải lọc thêm) — để trống cả 2 thì hành vi y hệt trước đây.

### 4.7. Checklist Đánh Giá Siêu Thị

Module ĐỘC LẬP HOÀN TOÀN về dữ liệu/quyền/route (không dùng chung bất kỳ gì
với module Vận Hành), mỗi collection (`checklistTemplates`/
`checklistSubmissions`) có 1 bảng SQL riêng (`dbo.ChecklistTemplates`/
`dbo.ChecklistSubmissions`, mỗi bản ghi 1 dòng), phân quyền HOÀN TOÀN PHẲNG
(không theo phòng ban như đa số module khác). Từ v17.0, nút điều hướng "✅ Checklist Đánh Giá" được GỘP CHUNG
dropdown sidebar `"⚙️ Vận Hành ▾"` cho gọn (thuần UI, không đổi dữ liệu/quyền)
— bấm vào vẫn mở đúng module này.

**Từ 11/2026 (làm gọn phân quyền)**: module chỉ còn **3 tab nội bộ: Thực
Hiện / Kết Quả & Phản Hồi / Báo Cáo** — tab **"🛠️ Cấu Hình"** (tạo/sửa/kích
hoạt/nhân bản/xoá Mẫu Checklist) đã DỜI HẲN sang **Hệ Thống → ⚙️ Cấu Hình
Nghiệp Vụ → "✅ Cấu Hình Checklist"** (`renderChecklistConfigAdmin()`,
`public/js/module-admin-checklistconfig.js`), chỉ **Quản Trị Viên (admin)**
mới thấy/vào được màn này — không còn quyền riêng gác việc tạo/sửa mẫu như
`checklistTemplateManage` cũ. Tab Báo Cáo ở module Checklist vẫn CHỈ báo cáo
cho module này, tách biệt hoàn toàn với module **Báo Cáo** tổng hợp (mục 5).

**"Xem chéo" ở màn Báo Cáo tổng hợp (từ v23.29)**: theo yêu cầu người dùng —
cho phép người KHÔNG thuộc module này (không tự nộp bài, không
`checklistReportView`) vẫn xem được báo cáo TÓM TẮT (tổng số/trạng thái/Đạt-
Chưa đạt) qua đúng màn **📊 Báo Cáo** (nhóm Vận Hành, mục "✅ Checklist Đánh
Giá Siêu Thị"), bằng quyền `perms.reportViewAll` hoặc `reportExtraKeys` chứa
`'checklist'` (xem mục 5 "Mở Thêm Tab Báo Cáo") — **KHÔNG cấp thêm quyền vào
module Checklist thật** (không vào được 4 tab nội bộ ở trên). Đây là NGOẠI LỆ
DUY NHẤT trong cơ chế "xem chéo" chung: thấy TOÀN BỘ bài nộp mọi siêu thị
(không giữ nguyên phạm vi như các module khác) vì bản chất phân quyền
Checklist là PHẲNG theo "có tham gia hay không", không có khái niệm phạm vi
phòng ban để giữ nguyên. Báo cáo VSATTP chi tiết (cây hạng mục/điểm trừ) vẫn
CHỈ có ở tab Báo Cáo nội bộ (`checklistReportView` thật) — bản tóm tắt ở màn
Báo Cáo tổng hợp không lặp lại phần này.

**4 quyền phẳng (từ 11/2026, làm gọn hẳn khỏi mô hình 6 quyền cũ)** — khối
cây phân quyền 23 "Checklist Đánh Giá Siêu Thị". Quy tắc chung mới: tab
"Cấu Hình" (tạo/sửa mẫu) không còn gắn quyền riêng ở đây nữa (xem admin-only
ở trên) — cả 4 quyền dưới đây CHỈ còn liên quan tới **Thực Hiện** và
**Báo Cáo**:
- **`checklistExecute`** — thực hiện checklist "✅ Checklist Thường"
  (`templateType='STORE_SELF'`). Người **có sẵn 1 Vị Trí Siêu Thị**
  (`posType='STORE'` + `dept` hợp lệ — mặc định vẫn như trước, VD GĐST/CHT)
  được cấp quyền này thì làm được NGAY cho đúng siêu thị mình công tác, và
  mặc định cũng xem được báo cáo (tab Báo Cáo) giới hạn đúng siêu thị đó —
  **nhưng vẫn phải được cấp quyền này tường minh**, không tự động theo
  `posType` nữa như hành vi 9/2026 trước đây. Người **KHÔNG thuộc siêu thị
  nào** (HO) được cấp `checklistExecute` thì PHẢI được cấp thêm
  **`checklistExecuteScope`** (`{all, depts}` — `depts` là danh sách TÊN
  SIÊU THỊ) mới thực hiện được: tick "ALL" (chọn bất kỳ siêu thị nào) hoặc
  chọn sẵn vài siêu thị cụ thể — khi vào tab Thực Hiện sẽ thấy khối "✅
  Checklist Thường — Chọn Siêu Thị" để tự chọn đúng 1 siêu thị trong phạm vi
  đó trước khi bắt đầu (xem `resolveStoreCodeForSubmission()`/
  `getChecklistExecuteScope()`, `lib/checklist.js`).
- **`checklistReportView`** — xem tab Báo Cáo (thống kê + xuất Excel) của
  module này, **PHẲNG cho MỌI siêu thị** (không còn widget giới hạn theo
  mẫu/siêu thị như `checklistReportViewScope` cũ) — ai được cấp quyền này
  thấy báo cáo "Checklist Thường" (STORE_SELF) của TẤT CẢ siêu thị.
- **`checklistAtvstpExecute`** — thực hiện checklist "🔎 Kiểm Soát Siêu Thị"
  (`templateType='CONTROL_AUDIT'`, VD mẫu VSATTP), **PHẲNG cho MỌI siêu
  thị** — ai được cấp quyền này tự chọn bất kỳ siêu thị nào ở dropdown khi
  bắt đầu làm bài (tab Thực Hiện), không còn phạm vi riêng theo siêu thị
  như `checklistAuditScope` cũ.
- **`checklistAtvstpReportView`** — xem báo cáo của loại checklist Kiểm Soát
  (CONTROL_AUDIT), **PHẲNG cho MỌI siêu thị**.

**Người làm checklist tự xem lại được bài của mình, kể cả ảnh minh chứng
(12/2026, theo yêu cầu người dùng)** — tab **"📣 Kết Quả & Phản Hồi"** hiện
cho BẤT KỲ ai có quyền THỰC HIỆN checklist (`checklistExecute` hoặc
`checklistAtvstpExecute`), không còn giới hạn chỉ nhân viên có sẵn 1 Vị Trí
Siêu Thị (`posType='STORE'`) như trước — nhân viên Kiểm Soát/HO thực hiện
"🔎 Kiểm Soát Siêu Thị" cũng thấy tab này và tự xem lại được bài mình đã
nộp. Mỗi dòng có nút **"🔍 Xem chi tiết"** mở modal CHỈ ĐỌC hiện đủ: từng
câu hỏi/tiêu chí, đáp án đã chọn/điểm trừ, kiến nghị, thời hạn xử lý, VÀ
ảnh minh chứng đã tải lên (bấm vào ảnh mở xem phóng to có watermark, dùng
chung cơ chế Protected View toàn hệ thống) — trước đây sau khi Nộp Bài thì
KHÔNG còn cách nào xem lại ảnh/chi tiết câu trả lời ở bất kỳ đâu. Quy tắc:
**bài của ai thì người đó xem** (không phải ai thực hiện checklist cũng
thấy bài của đồng nghiệp). Cùng nút "🔍 Xem chi tiết"/"🔍 Chi tiết" này cũng
có ở bảng phẳng panel "📋 Checklist Siêu Thị/Cửa Hàng" (quyền
`checklistReportView`) VÀ ở Dashboard "🥗 Đánh Giá VSATTP" (quyền
`checklistAtvstpReportView` — mục "📋 Danh Sách Bài Đã Nộp" mới thêm) — quản
lý được cấp 1 trong 2 quyền báo cáo này xem được chi tiết/ảnh của TOÀN BỘ
bài nộp đúng loại (Thường/VSATTP) ở mọi siêu thị, không cần quyền riêng nào
khác.

**Legacy-fallback khi nâng cấp (không mất quyền đột ngột)**: với tài khoản/
nhóm ĐÃ LƯU quyền theo mô hình CŨ trước khi nâng cấp lên 11/2026 mà CHƯA
được admin mở lại form lưu qua UI mới, hệ thống tự suy quyền mới từ dữ liệu
cũ (cả server `lib/checklist.js` và client `core.js`, đối xứng 2 phía):
`checklistExecute` suy từ `checklistStoreSelfExecute` cũ,
`checklistAtvstpExecute` suy từ `checklistAuditScope` cũ (có phạm vi bất kỳ
= coi như có quyền), `checklistAtvstpReportView` suy từ `checklistReportView`
cũ (khi `checklistReportViewScope` chưa từng lưu hoặc để `{all:true}`). Suy
luận này CHỈ áp dụng khi field mới `undefined` — admin lưu lại 1 lần qua
màn Phân Quyền (dù không đổi gì) là chuyển hẳn sang field mới, không còn
đọc theo field cũ nữa.

**Vòng đời mẫu — Nháp → Đang dùng → Lưu trữ, đủ nút theo trạng thái + quyền
(từ v23.4-v23.5)**: bảng "🛠️ Cấu Hình" hiện nút khác nhau tuỳ trạng thái:
- **Nháp**: Sửa (trực tiếp) / Kích Hoạt / Xoá (chỉ Admin). **KHÔNG** có "Nhân
  Bản" (từ 10/2026) — mẫu Nháp vốn sửa thẳng được nên server luôn từ chối nhân
  bản bản Nháp; trước đây nút vẫn hiện, bấm vào chỉ nhận thông báo lỗi.
- **Đang dùng**: Xem / ✏️ Sửa / ⏸️ Dừng / 🗑️ Xoá (chỉ Admin, khoá nếu đã có
  bài nộp) / Nhân Bản.
- **Lưu trữ**: Xem / ✏️ Sửa / 🔄 Kích Hoạt Lại / 🗑️ Xoá (chỉ Admin, khoá nếu
  đã có bài nộp) / Nhân Bản.

**Sửa mẫu ĐANG DÙNG/LƯU TRỮ**: KHÔNG sửa trực tiếp được (chặn 409) — các bài
đã làm cũ (`checklistSubmissions`) tham chiếu ngược lại `templateId` để tra
câu hỏi/lựa chọn gốc khi xem lại, sửa thẳng nội dung câu hỏi sẽ làm sai
lệch/mất ý nghĩa các bài đã chấm điểm trước đó. Nút **"✏️ Sửa"** (từ v23.4)
gộp sẵn 2 bước cũ thành 1 lần bấm: tự **Nhân Bản** (tạo 1 bản Nháp
`version+1`, mã `templateCode` giữ nguyên) rồi mở thẳng form sửa trên bản
Nháp đó — sửa xong bấm **"Kích Hoạt"** để đưa bản mới lên Đang dùng (tự
chuyển bản Đang dùng cũ sang Lưu Trữ cùng `templateCode`). Muốn sửa nội dung
mà KHÔNG cần tạo phiên bản mới → chỉ sửa trực tiếp được khi mẫu còn ở trạng
thái Nháp. **Số phiên bản khi Nhân Bản (từ 10/2026)**: luôn lấy **version lớn
nhất đang tồn tại của cùng `templateCode` + 1**, không phải version của bản
nguồn + 1 — trước đây nhân bản từ 1 bản **Lưu Trữ** cũ (VD v1, trong khi đã có
v2 Đang dùng) tạo ra thêm 1 "v2" thứ hai trùng số phiên bản, không phân biệt
được ở danh sách/báo cáo.

**⏸️ Dừng / 🔄 Kích Hoạt Lại (từ v23.4/v23.5)**: "⏸️ Dừng" chuyển 1 mẫu Đang
dùng sang Lưu Trữ thủ công mà KHÔNG cần kích hoạt bản thay thế ngay (VD
ngừng hẳn 1 loại đánh giá không còn áp dụng) — khác "Kích Hoạt" (tự lưu trữ
mọi bản Đang dùng khác cùng mã khi kích hoạt 1 bản MỚI). Muốn dùng LẠI đúng
mẫu vừa Dừng (không cần sửa gì) → bấm **"🔄 Kích Hoạt Lại"** ngay trên mẫu
Lưu Trữ đó — chuyển thẳng về Đang dùng, KHÔNG tạo dòng mới/KHÔNG tăng
`version` (khác Nhân Bản).

**🗑️ Xoá — chỉ Admin (từ v23.4, cả màn "Cấu Hình Checklist" từ 11/2026 vẫn
giữ nguyên quy tắc này)**: nút Xoá chỉ Quản Trị Viên mới thấy được, ở MỌI
trạng thái. Nếu mẫu đã có
người nộp bài (`checklistSubmissions` tham chiếu `templateId`) thì bị chặn
409 (khoá mờ ở UI, kèm gợi ý dùng "⏸️ Dừng" thay thế) — tránh mồ côi dữ liệu
báo cáo cũ.

**Bug thật đã vá (v23.5)**: `UNIQUE INDEX` của `TemplateCode`
(`dbo.ChecklistTemplates`) trước đây khoá KHÔNG điều kiện (mọi dòng, mọi
trạng thái) — trong khi "Nhân Bản" (và "✏️ Sửa" gọi bên trong) CỐ TÌNH tạo
dòng mới CÙNG `TemplateCode` với dòng nguồn để giữ chung "gia đình phiên
bản". Hậu quả thật: MỌI lần Nhân Bản/Sửa trên 1 checklist đã tồn tại đều báo
lỗi `Cannot insert duplicate key row... 'UX_ChecklistTemplates_Code'` trên
SQL Server thật (sandbox không có SQL Server thật nên bộ test trước đó không
bắt được). Đã đổi `UNIQUE INDEX` sang **lọc theo `Status='ACTIVE'`** — đúng
nguyên tắc thật của module ("chỉ 1 bản Đang dùng tại 1 thời điểm cho mỗi
mã"), đồng thời thêm kiểm tra trùng mã riêng ở tầng ứng dụng cho mẫu MỚI
TẠO (không phải Nhân Bản) để vẫn chặn 2 mẫu không liên quan trùng mã nhau.
**Bắt buộc chạy lại `schema.sql`** sau khi cập nhật lên v23.5 (script tự an
toàn, chỉ đổi đúng 1 index của bảng này) — nếu không chạy lại, lỗi trùng khoá
này còn tiếp diễn.

**Xem mẫu ĐANG DÙNG/LƯU TRỮ (v17.3)**: mẫu `ACTIVE`/`ARCHIVED` có nút
**"👁️ Xem"** (thay cho nút "Sửa" chỉ có ở bản Nháp) mở màn hình chỉ đọc, hiển
thị đầy đủ mã/tên/loại/ngưỡng đạt + toàn bộ câu hỏi, lựa chọn, điểm, cờ
Đạt/Lỗi nghiêm trọng, điều kiện hiển thị phân nhánh — không cho sửa gì ở đây,
muốn sửa vẫn phải theo đúng luồng Nhân Bản → sửa bản Nháp → Kích Hoạt ở trên.

**2 loại Mẫu Checklist** (`templateType`), mỗi mẫu có bộ câu hỏi + thang điểm
riêng, chỉ 1 bản `ACTIVE` cho mỗi `templateCode` tại 1 thời điểm (kích hoạt
bản mới tự động lưu trữ bản cũ):
- **STORE_SELF** (Siêu thị tự đánh giá) — bất kỳ nhân viên `posType=STORE`
  nào cũng thực hiện được cho ĐÚNG siêu thị mình đang công tác; `storeCode`
  **server luôn tự suy từ `user.dept`, không bao giờ tin giá trị client gửi
  lên** (chặn giả mạo tự chấm hộ siêu thị khác).
- **CONTROL_AUDIT** (Kiểm soát viên đánh giá) — chỉ người có
  `checklistAtvstpExecute` mới thực hiện được (từ 11/2026, quyền PHẲNG, mọi
  siêu thị — xem mục quyền ở trên), tự chọn 1 siêu thị bất kỳ ở dropdown khi
  bắt đầu làm bài, server validate lại chuỗi siêu thị chọn (không chỉ
  ẩn/hiện ở giao diện). **Từ đợt rà soát chuyên sâu 2 (9/2026)**: siêu thị
  chọn còn phải khớp đúng 1 mục THẬT trong Danh Mục Siêu Thị — trước đây chỉ
  kiểm tra ĐÚNG PHẠM VI quyền, chưa đối chiếu chuỗi đó có tồn tại trong danh
  mục hay không (kể cả phạm vi "Toàn công ty"/admin), nên 1 request tự soạn
  có thể gửi bất kỳ chuỗi nào làm siêu thị đánh giá, tạo ra bài nộp mang tên
  siêu thị không có thật, gây nhiễu báo cáo/thống kê.

**Admin test checklist (từ v17.1, đổi khuôn 11/2026)**: tài khoản `admin`
thường KHÔNG gắn Vị Trí Siêu Thị (`posType` khác `STORE`) và cũng thường
KHÔNG được cấp 2 quyền thực thi TƯỜNG MINH (`checklistExecute`/
`checklistAtvstpExecute`) — ở tab Thực Hiện, admin thấy riêng 1 khối
**"🧪 Test Checklist"** gộp CHUNG cả 2 loại mẫu (Checklist Thường/Kiểm Soát)
đang KHÔNG có khối "thật" nào khác hiện cho mình, cho phép tự chọn TUỲ Ý 1
siêu thị để test mẫu vừa tạo/kích hoạt (server đã bypass mọi kiểm tra quyền
cho admin ở `resolveStoreCodeForSubmission()`, `lib/checklist.js`, nên
không phát sinh rủi ro mới) — ĐỐI XỨNG với hành vi cũ, chỉ khác là KHÔNG còn
tự động coi admin là "Kiểm Soát Viên thật" nữa (nếu admin được cấp thêm
`checklistAtvstpExecute`/`checklistExecute` tường minh thì thấy đúng khối
"thật" như người dùng thường, không còn gộp vào khối Test). Bài làm test
này tạo `checklistSubmissions` THẬT (không phải dữ liệu ảo) gắn `storeCode`
của siêu thị được chọn — nên xoá đi sau khi test xong nếu không muốn lẫn
vào dữ liệu thật của siêu thị đó.

**"📝 Bài Đang Làm Dở" — nút "❌ Huỷ" + chặn tiếp tục khi quyền đã bị thu hồi
(11/2026, báo cáo trực tiếp từ người dùng)**: khối này (đầu tab Thực Hiện)
liệt kê bài NHÁP (`DRAFT`) của CHÍNH tài khoản đang đăng nhập (dù là bài
"Checklist Thường" hay "Kiểm Soát/VSATTP").
- **LỖI BẢO MẬT ĐÃ VÁ**: trước đây nếu admin CẤP quyền `checklistExecute`/
  `checklistAtvstpExecute` cho 1 ai đó, họ bắt đầu 1 bài rồi để dở, SAU ĐÓ
  admin RÚT LẠI quyền — người này vẫn lưu nháp/đính ảnh/nộp bài tiếp được
  bình thường như chưa hề mất quyền (3 route lưu nháp/đính ảnh/nộp bài chỉ
  kiểm tra ĐÚNG người đã tạo bài, không kiểm tra lại quyền hiện tại). Nay
  chặn cứng (403) ngay khi gọi `.../answers`/`.../attachments`/`.../finalize`
  nếu không còn đúng quyền loại checklist đó — nút **"Tiếp Tục"** cũng chỉ
  hiện ở màn hình khi CÒN đúng quyền (ẩn hẳn nếu mất quyền, kèm dòng chữ đỏ
  "(đã mất quyền thực hiện)"), tránh bấm vào chỉ nhận lỗi.
- **Nút "❌ Huỷ" (mới)**: trước đây route huỷ bài Nháp CHỈ admin gọi được,
  không có gì ở màn hình gọi tới — bài Nháp không muốn làm tiếp nữa (VD
  admin test xong bỏ dở, hoặc đúng trường hợp mất quyền ở trên) nằm MÃI
  trong danh sách, không ai dọn được. Nay nút "❌ Huỷ" LUÔN hiện cho MỌI bài
  Nháp của chính mình (kể cả khi đã mất quyền thực hiện — huỷ bỏ là dọn dẹp,
  không đòi lại quyền như "Tiếp Tục"), bấm vào xoá hẳn bài Nháp đó. Admin
  vẫn huỷ được bài Nháp của BẤT KỲ AI như trước (không đổi). Chỉ áp dụng cho
  bài còn NHÁP — bài đã nộp (`SUBMITTED`) không ai huỷ được qua đây.

**Cấu trúc câu hỏi** — mỗi câu có nhiều lựa chọn, mỗi lựa chọn có thể đánh
dấu `isPassing`/`isCriticalFail`, và có thể **chỉ hiện khi** 1 lựa chọn cụ
thể của câu hỏi TRƯỚC ĐÓ được chọn (`showIfOptionId`, đánh số ID lựa chọn
LIÊN TỤC xuyên suốt toàn bộ mẫu chứ không reset theo từng câu, để chọn được
lựa chọn của bất kỳ câu nào trước đó, không chỉ câu liền trước). **Ảnh minh
chứng KHÔNG BẮT BUỘC theo mặc định (từ 9/2026, theo yêu cầu người dùng "bỏ
bắt buộc up ảnh khi không đạt")** — trước đây chọn 1 lựa chọn "Không đạt"
hoặc "Lỗi nghiêm trọng" (Critical Fail) mà chưa đính ảnh thì CHẶN CỨNG không
cho "Kết Thúc & Nộp" (lỗi 400); nay chỉ còn là **gợi ý MỀM**: khi có câu trả
lời "Không đạt"/Critical Fail chưa đính ảnh, màn hiện dòng chữ hổ phách "💡
Nên đính kèm ảnh minh chứng cho câu trả lời bị đánh giá lỗi (không bắt
buộc)" — KHÔNG cản việc bấm "Nộp Bài" nếu vì lý do gì đó không chụp được
ảnh ngay lúc đó. Checklist Kiểm Soát/VSATTP ("Trừ điểm theo hạng mục") thì
ảnh minh chứng luôn không bắt buộc, không có gợi ý nhắc riêng nào dù trừ
điểm nhiều hay ít. **Ảnh minh chứng chỉ nhận TỆP ẢNH (từ 10/2026)** —
kiểm tra lại đúng tại bước gắn ảnh vào bài làm (`.jpg/.jpeg/.png/.webp`, hoặc
đúng danh sách admin cấu hình riêng cho mục "Ảnh minh chứng Checklist" ở **Hệ
Thống → Quản Lý Tệp File**), không còn phụ thuộc vào thông tin "thuộc mục nào"
do trình duyệt khai lúc tải tệp lên — trước đây có thể lách để đính kèm tệp
.pdf/.docx làm "ảnh" minh chứng. **Mở thẳng camera chụp tại chỗ (11/2026)** —
cả ô ảnh minh chứng ở Checklist Thường (câu trả lời bị đánh giá lỗi) và ô ở
Checklist Kiểm Soát/VSATTP ("Trừ điểm theo hạng mục", tiêu chí bị trừ điểm)
đều có `capture="environment"`: trên điện thoại (Android Chrome/iOS Safari),
bấm vào ô này sẽ mở THẲNG camera chụp ảnh, không hiện lựa chọn "Chọn ảnh từ
thư viện" — đảm bảo ảnh đính kèm là ảnh chụp thật tại hiện trường lúc đánh
giá, không phải ảnh cũ chọn lại từ máy. Trên máy tính/thiết bị không có
camera, ô vẫn hoạt động bình thường như chọn file thường (không ảnh hưởng).
**Xoá được ảnh minh chứng đã đính kèm (11/2026)** — trước đây chỉ có đường
THÊM ảnh, chụp nhầm/sai thì không có cách gỡ ra; nay mỗi ảnh có nút ✕ riêng
để xoá đúng 1 ảnh, và khi có từ 2 ảnh trở lên hiện thêm nút "🗑️ Xoá hết ảnh"
(xoá sạch, có hỏi xác nhận) — áp dụng cho cả Checklist Thường lẫn Kiểm Soát/
VSATTP, chỉ xoá được khi bài còn NHÁP và vẫn còn đúng quyền thực hiện (mirror
quy tắc huỷ bài Nháp ở trên).

**Form làm bài Kiểm Soát/VSATTP ("Trừ điểm theo hạng mục", 11/2026)** — theo
yêu cầu người dùng, bỏ hẳn ô chọn "Mức độ rủi ro" (A/B/C) khỏi màn làm bài
(dữ liệu cũ của các bài đã làm trước đó vẫn giữ nguyên, chỉ là từ nay không
nhập mới được nữa); ô "Ghi chú" đổi thành ô nhập nhiều dòng (xuống dòng được)
và đổi nhãn thành "Kiến nghị"; ô "Mô tả nội dung không phù hợp" cũng đổi
thành ô nhập nhiều dòng tương tự (v28.60, theo phản hồi người dùng ngay sau
bản v28.59 — bỏ sót ô này ở đợt đổi trước); dòng mô tả quy tắc trừ điểm dưới mỗi tiêu chí
đổi chữ "tham khảo X điểm/lần" thành "quy định X điểm/lần" (chỉ đổi câu chữ
hiển thị — điểm trừ mỗi lần vẫn là con số THAM KHẢO, người kiểm tra tự nhập
tổng điểm trừ thực tế khi có nhiều vị trí vi phạm, không bị ép tính tự động).
File Excel xuất báo cáo VSATTP (cả xuất theo 1 mẫu lẫn Dashboard VSATTP) đã
đồng bộ theo: bỏ cột "Mức Độ Rủi Ro", đổi tên cột "Ghi Chú" thành "Kiến
Nghị".

**Chấm điểm & kết luận** — khi hoàn tất (Kết Thúc & Nộp), hệ thống tự tính
`scorePercent` (tỉ lệ lựa chọn `isPassing`/tổng số câu bắt buộc) và
`isPassed`: **hễ có ÍT NHẤT 1 lựa chọn Critical Fail được chọn thì
`isPassed` LUÔN là `false` bất kể điểm số bao nhiêu** (lỗi nghiêm trọng phủ
quyết điểm số). **Câu hỏi "Nhiều lựa chọn" tự chặn trần điểm của CHÍNH câu đó
(từ đợt rà soát chuyên sâu 2, 9/2026)** — câu hỏi cho phép tick chọn NHIỀU
lựa chọn cùng lúc cộng dồn `scoreValue` của mọi lựa chọn đã chọn, nhưng LUÔN
bị chặn ở đúng "Điểm Tối Đa" đã cấu hình cho câu đó (không cộng vượt quá dù
chọn hết mọi lựa chọn) — trước đây không hề bị chặn trần riêng, nên 1 câu
"Nhiều lựa chọn" chọn đủ hết các lựa chọn dương điểm có thể khiến tổng điểm/%
của cả bài vượt hẳn 100%, luôn hiện "Đạt" bất kể ngưỡng đặt bao nhiêu. Sau khi nộp, siêu thị liên quan xem được kết quả + phản hồi
lại (tab Kết Quả & Phản Hồi) — chỉ đúng siêu thị bị đánh giá mới phản hồi
được, không ai khác. **Sửa lại phản hồi/giải trình (9/2026)**: siêu thị gõ
nhầm hoặc muốn bổ sung phản hồi đã gửi thì bấm "✏️ Sửa" ngay cạnh phản hồi cũ
trước khi có kết quả duyệt — nội dung mới GHI ĐÈ nội dung cũ ở ô hiển thị
chính. **Từ đợt rà soát chuyên sâu 2 (9/2026)**: mỗi lần ghi đè, bản CŨ được
tự động lưu vào lịch sử nội bộ (`storeResponseHistory`) trước khi bị thay —
KHÔNG mất dữ liệu dù bất kỳ nhân viên nào của siêu thị (không riêng quản lý)
gửi/sửa nhiều lần liên tiếp. Màn hình hiện tại vẫn chỉ hiện bản MỚI NHẤT
(chưa có UI xem lại lịch sử — dữ liệu vẫn được giữ đầy đủ ở tầng lưu trữ nếu
cần tra cứu sau này).

**Tab Báo Cáo** (module-local, quyền `checklistReportView`) — lọc theo mẫu/
khoảng ngày, hiện thẻ thống kê (tổng số bài, điểm trung bình, tỉ lệ đạt, số
lượt Lỗi nghiêm trọng) + bảng chi tiết, xuất Excel. Đây là báo cáo RIÊNG cho
checklist — module **Báo Cáo** tổng hợp (mục 5) không đọc dữ liệu module
này.

**Chế Độ Chấm Điểm + trừ điểm (v20.9)** — mỗi mẫu chọn 1 trong 2 chế độ khi
tạo/sửa (tab Cấu Hình, ô "Chế Độ Chấm Điểm"):
- **Có chấm điểm** (mặc định, khớp mọi mẫu tạo trước v20.9) — như mô tả ở
  trên, có "Điểm Tối Đa"/"Điểm Đáp Án"/"Ngưỡng Điểm Đạt (%)". **Điểm đáp án
  cho phép nhập SỐ ÂM** để TRỪ điểm tổng khi chọn đáp án đó (VD đáp án "Không
  đạt" của 1 câu hỏi "yêu cầu vàng" quan trọng có thể đặt `-20` để trừ 20
  điểm) — không cần cờ/field riêng nào khác, tái dùng đúng field "Điểm Đáp
  Án" đã có. Tổng điểm/% **chặn sàn ở 0** (không hiển thị số âm dù cộng dồn
  nhiều lượt trừ ra kết quả âm) — hiển thị cho người xem luôn là 0% trở lên.
- **Chỉ Đạt / Chưa đạt** (không chấm điểm) — ẨN HẲN mọi ô nhập/hiển thị điểm
  (Điểm Tối Đa/Điểm Đáp Án/số điểm ở kết quả/báo cáo), kể cả ở tầng SERVER
  (không chỉ ẩn giao diện — `maxScore`/`scoreValue` bị ép về 0, `totalScore`/
  `maxPossibleScore` không lưu gì). Cờ "Lỗi nghiêm trọng" vẫn hoạt động y hệt
  ở cả 2 chế độ (vẫn phủ quyết `isPassed=false` bất kể gì khác). Đổi chế độ
  của 1 mẫu ĐANG DÙNG phải qua đúng luồng Nhân Bản → sửa bản Nháp → Kích Hoạt
  như mọi thay đổi câu hỏi khác.
  - **Cách tính "Đạt" (11/2026 ĐỢT 2, theo yêu cầu người dùng kèm ảnh demo
    thật "làm 5 câu đạt 4 câu vẫn bị tính Không đạt cả bài")** — ô "Ngưỡng %
    Số Câu Đạt" (CÙNG Ô với "Ngưỡng Điểm Đạt (%)" của chế độ Có chấm điểm,
    chỉ đổi nhãn/ý nghĩa) giờ **DÙNG ĐƯỢC** cho chế độ này:
    - **Để trống** (mặc định, mọi mẫu tạo trước đợt này) — GIỮ NGUYÊN hành vi
      gốc: chỉ cần 1 câu bất kỳ chọn đáp án "Không đạt" (không phải đáp án
      "Đạt") là CẢ BÀI tính "Không đạt" ngay, không phụ thuộc tỉ lệ.
    - **Đặt 1 số cụ thể (VD 80)** — "Đạt" đổi sang tính theo **TỈ LỆ** = (số
      câu được chọn đáp án Đạt) ÷ (số câu ĐÃ TRẢ LỜI — câu không bắt buộc bỏ
      qua không bị trừ điểm oan) × 100%, so với ngưỡng đã đặt. VD 5 câu bắt
      buộc, trả lời đủ 5, 4 câu chọn Đạt = 4/5 = 80% → nếu ngưỡng đặt ≤80%
      thì "Đạt", ngưỡng >80% thì "Không đạt". "Lỗi nghiêm trọng" vẫn LUÔN
      phủ quyết `isPassed=false` tuyệt đối dù tỉ lệ có đạt ngưỡng hay không.
  - **Cột "Đã Trả Lời/Đạt" (11/2026 ĐỢT 2)** — tab Báo Cáo (cả màn xem lẫn
    "📤 Xuất Excel") hiện thêm cột dạng "X/Y câu, Z đạt" (X=đã trả lời,
    Y=tổng số câu hiển thị, Z=số câu chọn đáp án Đạt) cho MỌI mẫu Câu Hỏi &
    Đáp Án (QA) bất kể chế độ chấm điểm nào — giúp xem nhanh chi tiết mà
    không cần tính nhẩm từ % hay mở từng bài. Hiện "—" cho mẫu Trừ Điểm Theo
    Hạng Mục (không có khái niệm "câu hỏi" riêng lẻ) hoặc bài nộp từ trước
    đợt này (chưa có dữ liệu này).

**Nhập/Tải Mẫu/Xuất Excel câu hỏi (v20.9)** — tab Cấu Hình, khi đang soạn 1
mẫu (tạo mới/sửa bản Nháp): **"⬇️ Tải Mẫu Excel"** tải file `.xlsx` có sẵn ví
dụ (kèm sheet "Ghi Chú" giải thích từng cột) để điền hàng loạt thay vì gõ tay
từng câu; **"📥 Nhập Câu Hỏi Từ Excel"** tải file đã điền lên để XEM TRƯỚC
(hiện bảng câu nào hợp lệ/lỗi kèm lý do) rồi bấm nạp — CHỈ nạp vào danh sách
câu hỏi đang soạn, vẫn phải bấm **"💾 Lưu Mẫu"** như bình thường sau đó (server
xác minh lại toàn bộ, không tin nguyên nội dung file); **"📥 Xuất Excel"**
xuất NGAY danh sách câu hỏi đang soạn (kể cả chưa lưu) ra cùng định dạng file
mẫu, dùng để sửa offline rồi nhập lại. Layout: **1 dòng = 1 đáp án**, các
dòng cùng 1 câu hỏi nhóm theo cột "STT Câu Hỏi" (thông tin câu hỏi chỉ cần
điền ở dòng đầu). Dùng CHUNG 1 file mẫu cho CẢ 2 Chế Độ Chấm Điểm — cột
"Điểm Tối Đa Câu Hỏi"/"Điểm Đáp Án" chỉ cần điền nếu mẫu **Có chấm điểm**, để
trống nếu mẫu **Chỉ Đạt/Chưa đạt** (server tự bỏ qua). File mẫu KHÔNG có cột
điều kiện hiển thị phân nhánh (`showIfOptionId`) — cấu hình tay lại sau khi
nhập nếu cần dùng tính năng đó.

**2 LOẠI MẪU CHECKLIST — chọn NGAY LÚC TẠO, bất biến sau đó (v21.0)** —
theo yêu cầu tách mẫu VSATTP (file Excel người dùng gửi) thành 1 loại mẫu
riêng thay vì gò vào khuôn câu hỏi/đáp án cũ. Bấm **"+ Tạo Mẫu Mới"** giờ
hiện bảng chọn 1 trong 2 loại (`templateKind`) trước khi mở khung soạn —
**loại đã chọn không đổi được nữa sau khi tạo** (kể cả khi sửa bản Nháp,
server chặn 400 nếu cố gửi `templateKind` khác đi):

- **📋 Câu Hỏi & Đáp Án (`QA`)** — chính là mô hình đã có từ trước (mục
  ở trên: câu hỏi/lựa chọn, Chế Độ Chấm Điểm, trừ điểm bằng điểm đáp án âm,
  Nhập/Xuất Excel...). Mọi mẫu tạo trước v21.0 tự hiểu là loại này
  (`templateKind` cũ để trống = `QA`).
- **📉 Trừ Điểm Theo Hạng Mục (`DEDUCTION`)** — mô hình MỚI, dựng đúng cấu
  trúc file Excel VSATTP người dùng gửi: cây 3 cấp **Hạng Mục Lớn** (có điểm
  tối đa, VD "CHẤT LƯỢNG SẢN PHẨM" 40đ) → **Hạng Mục Con** (có thể đặt điểm
  tối đa RIÊNG hoặc để trống để dùng chung trần của Hạng Mục Lớn, VD "Chất
  lượng cảm quan") → **Tiêu Chí Vi Phạm** (mô tả + ghi chú quy tắc tham khảo
  + điểm tham khảo/lần, KHÔNG ép buộc). Không có khái niệm Chế Độ Chấm
  Điểm/Ngưỡng Đạt %/Nhập-Xuất Excel như loại QA — 2 khối này ẨN HẲN khi soạn
  loại `DEDUCTION` (kể cả server: `scoringMode` luôn `null`).

**Làm bài loại `DEDUCTION`** — khác hẳn loại QA, hiện TOÀN BỘ cây hạng mục/
tiêu chí ngay từ đầu (không có nhánh hiển thị theo câu trả lời trước).
Người làm bài nhập, cho MỖI tiêu chí phát hiện vi phạm: **điểm trừ thực tế**
(người kiểm tra tự quyết định, không bị ép theo điểm tham khảo/lần đã cấu
hình ở mẫu), **mức độ rủi ro A/B/C** (**người kiểm tra TỰ CHỌN**, hệ thống
KHÔNG tự tính theo ngưỡng như công thức Excel gốc — quyết định thiết kế:
ngưỡng phân loại A/B/C trong file gốc khác nhau tuỳ dòng, tự động hoá dễ sai
lệch hơn là để người kiểm tra trực tiếp đánh giá), thời hạn hoàn thành, ghi
chú, và **ảnh minh chứng KHÔNG BẮT BUỘC** (khác hẳn loại QA — chọn đáp án
lỗi nghiêm trọng ở QA bắt buộc phải có ảnh mới nộp bài được, loại
`DEDUCTION` cho nộp bài dù không đính kèm ảnh nào, khớp đúng file gốc không
có ràng buộc này).

**Chấm điểm loại `DEDUCTION`** (công thức đã SỬA LẠI ở đợt rà soát chuyên sâu
2, 9/2026 — xem "Lỗi thật đã vá" ngay dưới) — với mỗi Hạng Mục Lớn: cộng dồn
**điểm trừ ĐÃ DÙNG** của TẤT CẢ Hạng Mục Con thuộc nó (Hạng Mục Con có đặt
trần riêng thì điểm trừ của nó bị chặn ở đúng trần riêng đó trước khi cộng
vào tổng; Hạng Mục Con KHÔNG đặt trần riêng thì cộng NGUYÊN VẸN tổng điểm trừ
các tiêu chí của nó, không quy đổi qua trần nào — các hạng mục con không đặt
trần riêng CÙNG CHIA SẺ 1 trần chung của Hạng Mục Lớn, không phải mỗi hạng
mục con được cấp riêng 1 bản sao đầy đủ của trần đó). Điểm Hạng Mục Lớn = tối
đa(0, điểm tối đa Hạng Mục Lớn − tổng điểm trừ đã dùng vừa cộng ở trên). Tổng
điểm bài làm = tổng điểm mọi Hạng Mục Lớn. Không có khái niệm "lỗi nghiêm
trọng"/"câu bắt buộc" như QA — luôn ra 1 điểm số cụ thể (không có chế độ "Chỉ
Đạt/Chưa đạt").

**Lỗi thật đã vá (rà soát chuyên sâu 2, 9/2026, mức Cao — "nuốt trọn điểm
trừ")**: công thức CŨ tính điểm CÒN LẠI riêng cho TỪNG Hạng Mục Con (Hạng Mục
Con không đặt trần riêng được cấp NGUYÊN VẸN 1 bản sao đầy đủ trần của Hạng
Mục Lớn), rồi mới cộng dồn các điểm còn lại đó và chặn trần 1 lần ở Hạng Mục
Lớn. Hậu quả: 1 Hạng Mục Con KHÔNG bị trừ điểm gì vẫn đóng góp nguyên trần
Hạng Mục Lớn vào tổng, "nuốt trọn" mất phần điểm trừ đã nhập ở các Hạng Mục
Con khác — VD trần Hạng Mục Lớn 10đ, 2 Hạng Mục Con không đặt trần riêng, dù
trừ hết sạch 10/10 ở 1 hạng mục con thì điểm cuối vẫn ra 10/10 (100%) vì hạng
mục con còn lại không bị trừ gì vẫn "gánh" đủ điểm. Đã sửa đúng công thức ở
trên (cộng dồn điểm TRỪ trước, trừ 1 lần duy nhất khỏi trần) — nếu đã dùng
loại mẫu `DEDUCTION` với Hạng Mục Con để trống trần riêng TRƯỚC bản vá này,
nên kiểm tra lại các báo cáo cũ vì điểm số có thể đã bị tính cao hơn thực tế.

**2 lần kiểm tra (Lần 1/Lần 2) trong cùng 1 đợt** — file Excel gốc theo dõi
song song 2 lần kiểm tra trên cùng 1 sheet; hệ thống **KHÔNG** gộp 2 lần vào
1 bài làm — mỗi lần kiểm tra là **1 bài nộp riêng** (tạo bài mới ở tab Thực
Hiện), giữ đúng kiến trúc "1 bài nộp = 1 đợt đánh giá" sẵn có, xem lại/so
sánh 2 lần qua tab Báo Cáo hoặc Kết Quả như các checklist khác.

**Mẫu VSATTP dựng sẵn (seed tự động, v21.0)** — ngay lần khởi động server
đầu tiên sau khi cập nhật lên bản này, hệ thống **tự động tạo sẵn 1 mẫu**
đúng nội dung file Excel người dùng gửi (mã `CL_VSATTP`, tên "Checklist
Đánh Giá VSATTP (An Toàn Thực Phẩm)", loại `DEDUCTION`, 5 Hạng Mục Lớn/12
Hạng Mục Con/38 Tiêu Chí, tổng điểm tối đa 100) ở trạng thái **Nháp** —
KHÔNG tự kích hoạt. Vào tab Cấu Hình, xem lại nội dung (nút "Sửa" trên bản
Nháp này), chỉnh sửa nếu cần rồi bấm **"Kích Hoạt"** khi sẵn sàng dùng thật.
Việc dựng sẵn này chạy ĐÚNG 1 LẦN (idempotent theo mã `CL_VSATTP` — không
tạo trùng nếu server khởi động lại nhiều lần).

**Mẫu "Checklist Hàng Ngày GĐST/CHT" dựng sẵn (seed tự động, 9/2026)** — cùng
cơ chế mẫu VSATTP ở trên, ngay lần khởi động server đầu tiên sau khi cập
nhật lên bản này, hệ thống tự động tạo sẵn 1 mẫu loại **Tự Đánh Giá**
(`STORE_SELF`) đúng nội dung sheet "10.6" file Excel người dùng gửi (mã
`CL_STCH_DAILY`, tên "Checklist Hàng Ngày GĐST/CHT (Tự Đánh Giá)", loại
**Câu Hỏi & Đáp Án** (`QA`), chế độ **Chỉ Đạt/Chưa đạt** (`PASS_FAIL_ONLY`
— sheet gốc không có điểm số), 12 Nhóm/Hạng mục ("1. Kiểm soát cảnh quan
chung"..."12. Thực hiện các công việc khác"), 49 câu hỏi (mỗi câu 2 lựa
chọn Đạt/Chưa đạt) — ở trạng thái **Nháp**, KHÔNG tự kích hoạt. Sheet gốc có
thêm 2 cột trống "Vấn đề cần xử lý"/"Thời gian hoàn thành" để điền tay khi
in giấy (không phải dữ liệu) — hệ thống thay bằng cơ chế **bắt buộc ảnh
minh chứng** có sẵn khi chọn "Chưa đạt" (xem "Kết Thúc & Nộp" ở trên) thay
vì 2 cột đó. Vào tab Cấu Hình, xem lại nội dung, chỉnh sửa nếu cần rồi bấm
"Kích Hoạt" khi sẵn sàng dùng thật — idempotent theo mã `CL_STCH_DAILY`.

**Nhóm/Hạng mục cho câu hỏi loại QA (v21.1, tuỳ chọn)** — khi soạn câu hỏi
loại **Câu Hỏi & Đáp Án**, có thêm 1 ô **"Nhóm/Hạng mục"** không bắt buộc
(để trống = câu hỏi đứng độc lập, không thuộc nhóm nào — mọi mẫu tạo trước
v21.1 không có field này vẫn hoạt động y nguyên, xuất phẳng không có dòng
tiêu đề nhóm). Gắn cùng 1 tên nhóm cho nhiều câu hỏi liên tiếp (VD "1. Kiểm
soát cảnh quan chung") để **"Xuất Theo Mẫu Gốc"** (xem ngay dưới đây) in ra
đúng dòng tiêu đề nhóm (in đậm, nền cam nhạt) + tính đúng % Đạt riêng từng
nhóm ở sheet thống kê.

**Xuất Báo Cáo Theo Đúng Mẫu Excel Gốc (v21.1)** — tab **📊 Báo Cáo**, ngoài
nút "📥 Xuất Excel (bảng phẳng)" sẵn có (1 dòng/bài nộp, mọi mẫu/mọi loại
dùng chung 1 layout), có thêm khối **"📥 Xuất Theo Mẫu Gốc"** sinh file
`.xlsx` ĐÚNG layout mẫu Excel người dùng đang dùng thật ngoài đời (khác hẳn
bảng phẳng ở trên):
- **Bắt buộc chọn ĐÚNG 1 mẫu cụ thể** ở bộ lọc "Mẫu Checklist" phía trên
  (không hỗ trợ "Tất cả" — 2 loại mẫu có layout khác hẳn nhau, chọn "Tất cả"
  sẽ báo lỗi rõ ràng yêu cầu chọn lại).
- **Chọn 1, nhiều, hoặc để trống (= tất cả) siêu thị** đang có bài nộp khớp
  bộ lọc mẫu/ngày — **mỗi siêu thị ra 1 (nhóm) sheet riêng** trong CÙNG 1
  file, không cần xuất nhiều lần.
- **Loại Câu Hỏi & Đáp Án**: mỗi siêu thị ra 2 sheet — `<Tên ST> - Chi tiết`
  (1 dòng/câu hỏi: Thời gian báo cáo/Người gửi báo cáo/ST/Nội dung/Vấn đề
  cần xử lý [Đạt/Không đạt]/Mô tả lý do chưa đạt/Thời gian hoàn thành — có
  in dòng tiêu đề nhóm nếu câu hỏi có gắn "Nhóm/Hạng mục") và `<Tên ST> -
  Thống kê` (% Đạt theo từng nhóm, gộp mọi bài nộp khớp bộ lọc của siêu thị
  đó). **Cột "Thời gian hoàn thành" lấy từ field `deadline` mới (10/2026, xem
  ngay dưới) — trước đó luôn để trống vì hệ thống chưa có chỗ lưu, nay đã có.**
- **Loại Trừ Điểm Theo Hạng Mục (VSATTP)**: mỗi siêu thị ra 1 sheet, mirror
  đúng cây Hạng Mục Lớn/Hạng Mục Con/Tiêu Chí gốc + điểm tối đa hiệu lực +
  điểm trừ thực tế đã nhập + mô tả/mức độ rủi ro/thời hạn/ghi chú của từng
  lượt trừ điểm. Nhiều lượt kiểm tra (nhiều bài nộp) của cùng 1 siêu thị
  trong khoảng ngày lọc được xếp thành các khối riêng, mỗi khối có 1 dòng
  tóm tắt (ngày kiểm tra/người kiểm tra/tổng điểm) ngay phía trên.
- Quyền: `checklistReportView` (đúng quyền xem tab Báo Cáo hiện có, không
  cần thêm quyền riêng).

**Thời hạn hoàn thành cho câu trả lời "Không đạt" (10/2026, loại QA)** — khi
làm bài loại **Câu Hỏi & Đáp Án** và chọn 1 đáp án KHÔNG phải "Đạt" (cờ
`isPassing=false`) cho 1 câu hỏi, form hiện thêm 1 ô **ngày** "Thời hạn hoàn
thành" (không bắt buộc) ngay dưới ô ghi chú/ảnh minh chứng đã có — field mới
`deadline` lưu theo TỪNG câu trả lời (khác `note` vốn cũng theo từng câu, và
khác thời hạn ở loại `DEDUCTION` vốn theo từng lượt trừ điểm — 2 field
`deadline` này độc lập, không dùng chung). Để trống vẫn nộp bài được bình
thường (tương thích ngược với mọi bài đã nộp trước đợt này — đọc lại ra
chuỗi rỗng, không lỗi).

**4 sheet MỚI khi "Xuất Theo Mẫu Gốc" loại QA (10/2026)** — theo yêu cầu đối
chiếu với file Excel báo cáo checklist đang dùng thật ("BÁO CÁO CHECKLIST QUA
WEB.xlsx"), lần xuất loại **Câu Hỏi & Đáp Án** giờ có thêm 4 sheet TỔNG HỢP ở
ĐẦU file (đứng trước các cặp sheet `<Tên ST> - Chi tiết/Thống kê` theo từng
siêu thị đã có — **không thay thế, chỉ bổ sung**, đúng theo lựa chọn xác nhận
khi triển khai):
- **"Dữ Liệu Chi Tiết (Gộp)"** — mirror sheet "Data thô" của file mẫu người
  dùng gửi: TOÀN BỘ câu trả lời của MỌI siêu thị khớp bộ lọc, xếp DỌC trong
  CÙNG 1 sheet (khác các sheet `<Tên ST> - Chi tiết` vốn tách riêng từng
  siêu thị) — dùng khi cần lọc/PivotTable trên toàn bộ dữ liệu thay vì lật
  từng sheet.
- **"Recap - Cần Xử Lý"** — mirror sheet "Recap" của file mẫu — CHỈ liệt các
  câu trả lời **Không đạt** (bỏ qua mọi câu Đạt), kèm cột Thời Hạn Hoàn Thành
  (field `deadline` mới ở trên) — dùng để giao việc/theo dõi khắc phục, không
  cần dò tìm giữa hàng trăm dòng Đạt.
- **"Top Xếp Hạng"** — 2 bảng Top 5 SONG SONG (không thay thế nhau): bảng
  cảnh báo "nhiều câu Không đạt nhất" (đếm số câu Không đạt/siêu thị) và bảng
  vinh danh "tỷ lệ Đạt cao nhất" (%) — vì loại QA ở chế độ **Chỉ Đạt/Chưa
  đạt** không có điểm số trung bình để xếp hạng như VSATTP, nên dùng 2 chỉ số
  đếm/tỷ lệ Đạt riêng thay thế, KHÔNG dùng chung công thức điểm TB với
  Dashboard VSATTP bên dưới.
- **"Đã Làm-Chưa Làm"** — xem mục Dashboard đã làm/chưa làm chung bên dưới.

**Dashboard "Đã làm/Chưa làm checklist theo ngày/tháng" (10/2026, áp dụng CẢ
2 báo cáo Checklist ST/CH và VSATTP)** — đối chiếu TOÀN BỘ siêu thị/cửa hàng
**đang hoạt động trong danh mục hệ thống** (Hệ Thống → Quản Lý Danh Mục →
Quản Lý Danh Mục Siêu Thị, KHÔNG giới hạn theo phạm vi xem của người xem báo
cáo — quyết định đã xác nhận: dashboard này phản ánh TOÀN CỤC tình hình thực
hiện, không phải dữ liệu cá nhân hoá) với danh sách siêu thị THỰC SỰ có bài
nộp khớp bộ lọc (mẫu/siêu thị/khoảng ngày) của lượt xem/xuất hiện tại:
- **Trên màn hình** — tab 📊 Báo Cáo, cả 2 tab con **📋 Checklist Siêu
  Thị/Cửa Hàng** lẫn **🥗 Đánh Giá VSATTP** đều hiện thêm khối: 2 thẻ số
  (Đã làm/Chưa làm), danh sách tên các đơn vị CHƯA làm, và 2 bảng cuộn ngang
  "Theo Ngày"/"Theo Tháng" (số đơn vị PHÂN BIỆT đã nộp ít nhất 1 bài trong
  ngày/tháng đó — 1 đơn vị nộp nhiều bài cùng ngày chỉ tính 1 lần).
- **Trong file Excel xuất** — loại QA thêm hẳn 1 sheet riêng **"Đã Làm-Chưa
  Làm"** (không có sẵn sheet Dashboard để chèn vào như VSATTP); loại VSATTP
  chèn thêm bảng này vào CUỐI sheet `Dashboard` sẵn có (sau 2 bảng Top vi
  phạm mới, xem ngay dưới) — không tạo sheet riêng vì đã có sheet Dashboard
  tổng hợp.
- Server LUÔN tự tính lại từ dữ liệu thật khi xuất/hiển thị (không tin số
  liệu client gửi lên), đúng nguyên tắc chung của mọi báo cáo trong hệ thống.

**"📋 Đạt Chung Theo Siêu Thị" (10/2026, yêu cầu người dùng — thay đổi quan
trọng về cách tính Đạt)** — trước đây siêu thị phải hoàn thành TẤT CẢ mẫu
"Checklist Thường" (STORE_SELF) đang ACTIVE, và không có khái niệm "1 trạng
thái Đạt chung" cho cả siêu thị trong 1 kỳ (chỉ có Đạt/Không đạt riêng từng
bài nộp). Người dùng xác nhận chốt lại: **siêu thị làm BAO NHIÊU mẫu tuỳ ý
trong kỳ, KHÔNG bắt buộc hết** — "Đạt" tính TRÊN SỐ MẪU ĐÃ HOÀN THÀNH đó,
KHÔNG chia cho tổng số mẫu đang có/đang ACTIVE. Mẫu nào CHƯA làm trong kỳ
không bị trừ gì cả — đơn giản không nằm trong mẫu số (nguyên văn xác nhận:
"chưa đạt chỉ tính khi CHƯA kết thúc bài của mẫu đó, kết thúc bao nhiêu thì
tính trên 100% của chính số đó").

- Khối mới ở tab 📊 Báo Cáo → 📋 Checklist Siêu Thị/Cửa Hàng (ngay dưới
  Dashboard "Đã làm/Chưa làm" ở trên): bảng liệt từng siêu thị ĐÃ có ít nhất
  1 bài nộp trong khoảng ngày đang lọc — cột Số Mẫu Đã Hoàn Thành/Số Mẫu
  Đạt/Tỉ Lệ/**Đạt Chung** (✓ Đạt khi tỉ lệ = 100%, ✗ Chưa đạt nếu có ít
  nhất 1 mẫu đã hoàn thành bị Không đạt).
- **SỬA 11/2026 (báo cáo thật người dùng)**: TRƯỚC ĐÂY khối này CỐ Ý bỏ qua
  bộ lọc "Mẫu Checklist" ở trên (luôn GỘP mọi mẫu STORE_SELF/QA của siêu thị
  trong kỳ để tính 1 trạng thái chung) — gây hiểu nhầm nghiêm trọng: người
  dùng chọn lọc đúng 1 mẫu để xem bảng chi tiết bên dưới (điểm cao, phần lớn
  Đạt), nhưng khối "Đạt Chung" phía trên vẫn âm thầm gộp CẢ các mẫu KHÁC
  không hiện trên màn hình (có thể Không Đạt), khiến 2 khối trông như lệch
  nhau dù mỗi khối đều tính đúng theo đúng tập dữ liệu của nó. Từ nay:
  - Khi bộ lọc "Mẫu Checklist" đang **chọn đúng 1 mẫu cụ thể** → "Đạt Chung"
    CHỈ tính trên mẫu đó (khớp đúng bảng chi tiết bên dưới cùng màn).
  - Khi bộ lọc đang để **"Tất cả"** → vẫn GỘP mọi mẫu STORE_SELF/QA của siêu
    thị trong kỳ như hành vi gốc (10/2026) — chỉ tôn trọng bộ lọc khoảng
    ngày. Nếu 1 mẫu có nhiều bài nộp trong cùng kỳ (làm lại sau khi sửa
    lỗi), lấy bài nộp SAU CÙNG làm đại diện cho mẫu đó.
  - Dòng chú thích ngay trên bảng "Đạt Chung" tự đổi theo đúng 2 trường hợp
    trên để người dùng luôn biết rõ đang xem phạm vi nào.
- Hàm tính: `computeChecklistStoreOverallPass()` (`lib/checklist.js`, mirror
  client `computeChecklistStoreOverallPassClient()` ở `module-checklist.js`)
  — bản thân hàm này KHÔNG đổi, chỉ đổi tập dữ liệu đầu vào truyền tới nó
  (`getChecklistStoreSelfQaRowsForPeriod()` nhận thêm tham số `templateId`).
  Không áp dụng cho mẫu "Kiểm Soát Siêu Thị" (CONTROL_AUDIT/DEDUCTION) — loại
  đó có Dashboard VSATTP riêng, bản chất đo mức độ tuân thủ khác hẳn.

- **SỬA 11/2026 (ĐỢT 2, báo cáo thật người dùng — "0.0%"/"✗ Chưa đạt" cho
  MỌI siêu thị dù bảng chi tiết cùng màn hiện điểm 91-100%, "siêu thị họ
  hiểu nhầm")**: nguyên nhân thật — mẫu **SCORED CHƯA cấu hình "Ngưỡng Đạt
  (%)"** lúc bài được nộp/chấm thì lưu `isPassed`/`scorePercent` = **null
  VĨNH VIỄN** cho đúng bài đó (xem `computeChecklistScoring()`,
  `lib/checklist.js`) — không tự tính lại khi sau này admin mới vào đặt
  Ngưỡng Đạt cho mẫu. "Đạt Chung" trước đây đọc thẳng `isPassed` nên coi MỌI
  bài `null` này là Chưa đạt (0%), trong khi bảng chi tiết bên dưới chỉ hiện
  % suy từ số-câu-đạt/tổng-số-câu để tham khảo (`formatChecklistReportScoreCell`/
  `formatChecklistReportResultCell`), không hề khẳng định Đạt hay Không đạt.
  Từ nay, `getChecklistStoreSelfQaRowsForPeriod()` tự tính lại 1 "kết quả
  hiệu lực" cho riêng khối "Đạt Chung" (`resolveChecklistEffectiveVerdict()`,
  KHÔNG đổi `isPassed`/`scorePercent` gốc hiển thị ở nơi khác):
  - Bài đã có `isPassed` rõ ràng (true/false) → giữ nguyên.
  - Bài `isPassed=null` nhưng mẫu **ĐANG CÓ** "Ngưỡng Đạt (%)" cấu hình (dù
    được thêm SAU khi bài đã nộp) → so % thật (ưu tiên `scorePercent` đã
    lưu, nếu null thì suy `passedCount/totalVisibleCount`, đúng công thức
    bảng chi tiết) với ngưỡng đó để quyết Đạt/Không đạt.
  - Bài `isPassed=null` và mẫu **CHƯA TỪNG** cấu hình ngưỡng (không có cách
    nào suy ra verdict) → **LOẠI HẲN khỏi "Đạt Chung"** (không tính là "đã
    hoàn thành nhưng Không đạt" — tránh hạ oan tỉ lệ của siêu thị). Nếu TẤT
    CẢ mẫu của 1 siêu thị trong kỳ đều rơi vào trường hợp này, siêu thị đó
    không xuất hiện trong bảng "Đạt Chung" (không có mẫu nào đủ điều kiện
    để chấm, không phải lỗi phần mềm).
  - **Khuyến nghị cho người dùng**: nếu 1 mẫu checklist muốn áp dụng ngưỡng
    % cụ thể (VD 80%) để tính Đạt/Không đạt, phải vào Admin → Checklist →
    Cấu Hình Mẫu đặt "Ngưỡng Đạt (%)" cho đúng mẫu đó — hệ thống không tự
    suy đoán ngưỡng, và sẽ không hiện verdict Đạt/Chưa đạt cho tới khi được
    cấu hình.

**Dashboard "🥗 Đánh Giá VSATTP" (10/2026, yêu cầu người dùng)** — tab **📊
Báo Cáo** giờ chia **2 tab con**, cùng dùng chung đúng 1 quyền
`checklistReportView` (KHÔNG tách quyền riêng, theo xác nhận người dùng):

- **📋 Checklist Siêu Thị/Cửa Hàng** — chính là nội dung tab Báo Cáo cũ (bảng
  phẳng mọi mẫu/mọi loại + "Xuất Theo Mẫu Gốc" mô tả ở trên), chỉ đổi tên.
- **🥗 Đánh Giá VSATTP** — Dashboard MỚI, áp dụng cho **MỌI mẫu kiểu "Trừ
  Điểm Theo Hạng Mục"** (không hardcode riêng 1 mẫu tên "VSATTP" — mẫu Trừ
  Điểm tạo mới sau này tự động có Dashboard), mirror đúng bố cục sheet
  Dashboard trong file Excel VSATTP gốc người dùng gửi:
  - Lọc theo **khoảng ngày** + **chọn nhiều/để trống (=tất cả) Siêu Thị/Cửa
    Hàng**.
  - **4 khối Top 5** (Siêu Thị điểm TB cao nhất/thấp nhất, Cửa Hàng điểm TB
    cao nhất/thấp nhất) — điểm TB/đơn vị = trung bình `scorePercent` của mọi
    bài đã nộp trong kỳ.
  - **2 khối tỷ lệ vi phạm** (theo Siêu Thị/theo Cửa Hàng) — % số đơn vị
    PHÂN BIỆT (không phải tổng danh mục) đã có ít nhất 1 lần mắc đúng tiêu
    chí đó trong kỳ, sắp giảm dần theo tỷ lệ.
  - **2 khối Top 5 nhiều vi phạm nhất (10/2026, MỚI, SONG SONG 4 khối điểm TB
    ở trên — không thay thế)** — theo Siêu Thị/theo Cửa Hàng, xếp theo TỔNG
    SỐ LẦN đơn vị bị trừ điểm (cộng dồn mọi lượt trừ điểm của mọi bài nộp
    trong kỳ), KHÁC hẳn 2 khối tỷ lệ vi phạm ở trên (đếm số ĐƠN VỊ mắc mỗi
    TIÊU CHÍ) và 4 khối Top điểm TB (xếp theo điểm số, không phải tần suất) —
    1 đơn vị điểm TB không thấp nhất vẫn có thể đứng đầu Top này nếu bị trừ
    điểm nhiều LẦN (dù mỗi lần trừ ít). Đơn vị không có lượt trừ nào không
    xuất hiện trong bảng (không hiển thị "0 lần").
  - **Bảng "Đã làm/Chưa làm"** — xem mục Dashboard đã làm/chưa làm chung ở
    trên (áp dụng chung cho cả Checklist ST/CH và VSATTP).
  - **Nút "📥 Xuất Excel"** tải **1 file gộp DUY NHẤT** (yêu cầu người dùng
    "gộp chung file"): sheet `Dashboard` (đúng 4 bảng Top 5 điểm TB + 2 bảng
    Top 5 vi phạm + 2 bảng tỷ lệ vi phạm + bảng đã làm/chưa làm ở trên, dạng
    bảng số liệu — KHÔNG có biểu đồ Excel, chỉ xem biểu đồ trực quan ngay
    trên màn web) + 1 sheet chi tiết/đơn vị (cùng layout với "Xuất Theo Mẫu
    Gốc" loại Trừ Điểm ở trên).
  - **Bắt buộc phân loại Siêu Thị/Cửa Hàng trước khi dùng**: vào **Hệ Thống →
    ⚙️ Quản Trị → 🗂️ Quản Lý Danh Mục → 🏬 Quản Lý Danh Mục Siêu Thị**, mỗi
    tên có 1 dropdown **"Siêu Thị"/"Cửa Hàng"/"— Chưa phân loại —"**
    (`storeTypes`, map RIÊNG với `stores` — không đổi hình dạng danh mục cũ).
    Đơn vị **chưa phân loại** vẫn hoạt động bình thường ở mọi tính năng
    khác, chỉ riêng Dashboard VSATTP loại ra khỏi Top 5/tỷ lệ vi phạm (có
    khung cảnh báo riêng nêu rõ tên từng đơn vị chưa gán).
  - Server luôn **tự tính lại từ đầu** khi xuất Excel (không tin số liệu
    client gửi lên) — khớp nguyên tắc chung của mọi lượt xuất báo cáo trong
    hệ thống.

---

### 4.8. Mua Hàng (BAS — Cơ Sở Tính Chiết Khấu/Thưởng NCC)

Module riêng về dữ liệu/quyền (`purchasing`), Giai Đoạn 1
(10/2026) — quản lý **Nhà Cung Cấp (Vendors)** + **Điều Khoản Chiết Khấu/
Thưởng (RebateTerms)** ký với từng NCC, tính **ƯỚC TÍNH** số tiền chiết khấu
dựa trên dữ liệu mua hàng đồng bộ từ hệ thống ngoài **DSmart**. Đây là bước
**ước tính tham khảo**, KHÔNG PHẢI Sổ Cái đầy đủ theo dõi vòng đời ACCRUED →
CONFIRMED → SETTLED (đối chiếu/phê duyệt/ghi nhận chính thức) — phần đó là
Giai Đoạn 2, chưa triển khai.

**Vị trí trên sidebar (từ 9/2026):** vẫn là 1 dropdown TOP-LEVEL riêng (icon
🔗 — chuỗi, mua hàng tập trung toàn chuỗi siêu thị, thay cho 🛒 cũ vì trùng
"🛒 Mua Bán" của Văn Phòng Tổng Hợp), đặt ngay dưới **"⚙️ Vận Hành"** trong
danh sách sidebar (cùng khuôn dropdown Vận Hành/Hỗ Trợ IT). Bấm vào mở ra 2
mục con dạng "slide bar": **"🧮 BAS"** và **"📊 Báo Cáo"** — mở đúng 2 tab nội
bộ mô tả bên dưới.

- **Nhà Cung Cấp (Vendors)** — `vendorCode` do người dùng tự đặt (KHÔNG tự
  sinh mã như phần lớn module khác vì đổi ngầm mã 1 NCC là sai nghiệp vụ),
  duy nhất toàn hệ thống; có thể Ngừng/Kích Hoạt lại. Quyền: `rebateTermManage`
  (gộp chung quản lý Vendors + Terms, xem bên dưới).
- **Điều Khoản Chiết Khấu (RebateTerms)** — nhiều điều khoản độc lập/1 NCC,
  mỗi điều khoản tự mang:
  - **Loại** (`termType`): Chiết Khấu Theo Doanh Số (VOLUME_REBATE), Chiết
    Khấu Tăng Trưởng (GROWTH_REBATE — **đã hỗ trợ tính tự động từ 10/2026**,
    xem ngay dưới), Trade Spend, Phí Niêm Yết (LISTING_FEE), Thanh Toán Sớm
    (EARLY_PAYMENT), Bồi Thường Hư Hỏng (DAMAGE_ALLOWANCE), Hỗ Trợ Mở Siêu
    Thị Mới (NEW_STORE_SUPPORT).
  - **Cơ sở tính** (`calcBasis`): trên Giá Trị Mua Hàng (PURCHASE_VALUE) hoặc
    Giá Trị Bán Ra (SELL_OUT_VALUE — **CHƯA hỗ trợ tính tự động**, xem ghi
    chú dưới).
  - **Giới hạn CHƯA hỗ trợ (10/2026, đợt audit chuyên sâu)**: `calcBasis`
    Giá Trị Bán Ra (SELL_OUT_VALUE) hiện **ĐÃ BỊ CHẶN** ở cả form Tạo/Sửa
    (dropdown hiện mờ "chưa hỗ trợ tính tự động") lẫn server
    (`validateRebateTermPayload()`, `lib/vendorRebate.js`) — lý do: hệ thống
    hiện **chưa có nguồn dữ liệu "Giá Trị Bán Ra"** (chỉ có dữ liệu MUA HÀNG
    từ DSmart/nhập tay). Điều khoản cũ đã lỡ tạo/kích hoạt với giá trị này
    (trước bản vá) vẫn xem/nhân bản được nhưng **không kích hoạt lại được
    nữa** và **không "Tính Ước Tính" được nữa** (lỗi 409 rõ ràng) — cần đối
    soát thủ công ngoài hệ thống cho tới khi được bổ sung đúng nguồn dữ liệu.
  - **Chiết Khấu Theo Tăng Trưởng (GROWTH_REBATE) — ĐÃ hỗ trợ tính tự động
    (10/2026)**: công thức đã xác nhận với người dùng — so `basisAmount` kỳ
    này với kỳ **LIỀN TRƯỚC cùng độ dài** (VD kỳ 01/03-31/03 so với kỳ liền
    trước 29/01-28/02, cùng 31 ngày), ra % tăng trưởng, tra bậc thang kiểu
    "đạt mốc tính cả" (CLIFF, bất kể `tierMode` khai báo — ý nghĩa 1 mốc %
    tăng trưởng không hợp với kiểu luỹ tiến từng phần) ra rate đã đạt, áp
    rate đó lên TOÀN BỘ `basisAmount` kỳ này (không chỉ phần tăng thêm). Kỳ
    trước không có doanh số (basisAmount=0) coi là tăng trưởng 100% nếu kỳ
    này có doanh số, 0% nếu cả 2 kỳ đều không có. **Lưu ý khi khai Bậc Thang
    cho loại này**: cột "Từ số tiền" mang ý nghĩa **% TĂNG TRƯỞNG**, không
    phải số tiền mua hàng tuyệt đối như VOLUME_REBATE.
  - **Phương Thức Tính (`amountMode`, 10/2026)** — mặc định **% Theo Bậc
    Thang** (`PERCENT_TIERED`, hành vi gốc không đổi). Chọn **Số Tiền Cố
    Định / Kỳ** (`FIXED_LUMP_SUM`) khi điều khoản là 1 khoản tiền cố định
    không phụ thuộc doanh số (VD "Phí tạo mã mới", "Thuê mướn gian hàng...")
    — ẩn khối Bậc Thang, hiện khối "Số Tiền Cố Định" + tuỳ chọn **Cách Phân
    Bổ Theo Pháp Nhân** (`allocationMode`): Không phân bổ (`NONE`, mặc định
    — tính 1 khối cho NCC), **Chia theo tỷ trọng thực nhập** (`PRORATA_BY_ENTITY`
    — cần khai ≥2 mã pháp nhân cách nhau bởi dấu phẩy, VD "BRG,FUJI"; hệ
    thống tự tính tỷ trọng = tổng mua hàng của pháp nhân đó / tổng mua hàng
    cả các pháp nhân khai báo, trong đúng kỳ đang Tính Ước Tính), hoặc **Gán
    nguyên 100% cho 1 pháp nhân** (`FULL_TO_ENTITY`).
  - **Tính vào BAS? (`includedInBas`, 10/2026)** — checkbox mặc định BẬT
    (mọi điều khoản cũ đọc lại coi như đã tính vào BAS, giữ nguyên hành vi
    gốc). Bỏ tick cho điều khoản thanh toán/đối chiếu riêng với NCC (không
    gộp vào tổng BAS kỳ) — ảnh hưởng tới cách tổng hợp ở báo cáo "Tổng Hợp
    BAS Theo NCC Theo Kỳ" (xem mục Báo Cáo dưới).
  - **Pháp Nhân / Kênh Mua (2 `scopeType` mới trong Phạm Vi Áp Dụng, 10/2026)**
    — bên cạnh 3 loại phạm vi cũ (Định Dạng Siêu Thị/Siêu Thị/Ngành Hàng):
    **Pháp Nhân** (`ENTITY`, giá trị khớp field `Entity` của giao dịch mua
    hàng — VD "BRG"/"FUJI") giới hạn căn cứ tính của điều khoản theo đúng 1
    pháp nhân, và **Kênh Mua** (`CHANNEL`, giá trị cố định `DC` hoặc `DIRECT`,
    khớp field `IsViaDC`) giới hạn theo mua qua Kho Trung Tâm hay mua trực
    tiếp — dùng khi 1 NCC có mức hỗ trợ riêng cho hàng qua DC.
  - **Bậc thang (Tiers[], tối đa 20 bậc/điều khoản)** theo 2 chế độ hay bị
    nhầm lẫn trong thực tế hợp đồng NCC — **`tierMode`**:
    - **GRADUATED (lũy tiến từng phần)** — mỗi bậc chỉ tính % trên PHẦN doanh
      số nằm trong đúng bậc đó (giống thuế luỹ tiến).
    - **CLIFF (đạt mốc tính cả)** — đạt tới bậc nào thì % của bậc đó áp dụng
      cho TOÀN BỘ doanh số, không chỉ phần vượt. Quy ước ranh giới: đạt ĐÚNG
      BẰNG mốc dưới của 1 bậc coi là đã vào bậc đó (`>=`, không phải `>`).
  - **Phạm vi (Scopes[])**: giới hạn theo Định Dạng Siêu Thị (STORE_FORMAT —
    MART/MINIMART), 1 Siêu Thị cụ thể (STORE), hoặc Ngành Hàng (CATEGORY) —
    để trống Scopes = áp dụng toàn bộ giao dịch của NCC đó.
  - **Kỳ tính** (`periodType`): Tháng/Quý/Năm/1 Lần. **Đối chiếu độ dài kỳ
    tính (10/2026)**: khi "Tính Ước Tính", khoảng Từ ngày–Đến ngày chọn phải
    khớp ĐÚNG 1 tháng/1 quý/1 năm dương lịch tương ứng với `periodType` đã
    khai (VD điều khoản Kỳ Tính "Hàng Tháng" nhưng chọn khoảng ngày trải dài
    3 tháng sẽ bị chặn, 400) — Kỳ Tính "1 Lần" (ONE_TIME) không ràng buộc độ
    dài (đúng bản chất "1 lần theo thoả thuận"). Trước đây `periodType` chỉ
    là 1 nhãn mô tả, không hề được đối chiếu với khoảng ngày thực tế chọn.
  - **Ngày Hiệu Lực Từ/Đến bắt buộc đúng khuôn `YYYY-MM-DD`** (rà soát 9/2026):
    nhập sai khuôn (VD `1/3/2026`, `2026-3-1`, chữ tự do) hoặc ngày không có
    thật (`2026-02-30`) bị chặn ngay khi Tạo/Sửa — vì mọi phép đối chiếu kỳ
    tính với thời hạn hiệu lực so sánh theo CHUỖI, chỉ cho kết quả đúng khi cả
    2 vế cùng khuôn này (trước đây lưu sai khuôn vẫn được, rồi âm thầm chặn/mở
    nhầm kỳ tính ở bước "Tính Ước Tính").
  - **NCC của điều khoản phải tồn tại và đang Hoạt động** (rà soát 9/2026):
    không tạo được điều khoản mới cho 1 NCC đã bị xoá hoặc đã Ngừng hoạt động —
    trước đây tạo được bình thường rồi mới báo lỗi muộn ở bước "Tính Ước Tính"
    (sau khi đã kích hoạt).
  - **Vòng đời**: Nháp (DRAFT) → Đang Hoạt Động (ACTIVE) → Hết Hạn (EXPIRED)/
    Lưu Trữ (ARCHIVED). **Nhân bản** 1 điều khoản ACTIVE tạo ra 1 bản DRAFT
    mới cùng `termCode` (tăng `version`) để sửa mà không đụng bản đang chạy.
    **Kích Hoạt bản Nhân Bản tự lưu trữ bản cũ (từ 9/2026)**: kích hoạt 1
    bản Nhân Bản (DRAFT) sẽ tự chuyển mọi bản ACTIVE khác cùng NCC+Mã Điều
    Khoản sang Lưu Trữ (ARCHIVED) TRƯỚC — trước đây có thể tồn tại 2 bản
    cùng ACTIVE song song, "Tính Ước Tính" có thể vô tình chọn nhầm bản CŨ
    đã lỗi thời; nay luôn chỉ đúng 1 bản ACTIVE cho mỗi NCC+Mã Điều Khoản
    (bất biến này được khoá GHI THẬT theo đúng cặp NCC+Mã Điều Khoản, 10/2026
    — 2 lượt Kích Hoạt gần như đồng thời cho 2 bản Nhân Bản KHÁC nhau nhưng
    CÙNG NCC+Mã Điều Khoản nay luôn chạy tuần tự, không thể lọt cùng lúc ra
    2 bản ACTIVE song song; tạo mới Điều Khoản cũng được khoá theo cặp NCC+
    Mã Điều Khoản để chặn 2 request tạo trùng mã gần như đồng thời).
  - **Tách biệt nhiệm vụ (mục 8 tài liệu gốc)**: người TẠO/sửa điều khoản
    (`rebateTermManage`) KHÔNG tự động có quyền KÍCH HOẠT (`rebateTermActivate`,
    quyền riêng) — vì liên quan trực tiếp số tiền lớn, tách 2 vai trò cố ý.
- **Đồng Bộ Dữ Liệu Mua Hàng (DSmart)** — nút "🔄 Đồng Bộ Ngay" (quyền
  `rebateTermManage`, có rate-limit riêng): gọi API DSmart thật (baseURL/API
  key CHỈ đọc từ biến môi trường `DSMART_API_BASE_URL`/`DSMART_API_KEY` phía
  server, KHÔNG BAO GIỜ nhận từ input người dùng — chống SSRF, OWASP A10), tự
  phân trang tới khi hết dữ liệu, tự retry lỗi tạm thời, nạp vào bảng trung
  gian `VendorPurchaseTransactions` (đánh dấu `DataConfidence='PROVISIONAL'`
  vì là dữ liệu tạm/chưa đối chiếu chính thức). Chưa cấu hình 2 biến môi
  trường trên thì nút này báo lỗi rõ ràng (503), các phần khác của module vẫn
  dùng bình thường. **Chống chạy chồng (từ 9/2026)**: chỉ 1 lượt đồng bộ chạy
  tại 1 thời điểm trên toàn hệ thống — 2 người (hoặc 2 tab) bấm gần như cùng
  lúc thì lượt thứ 2 nhận thông báo "đang có lượt đồng bộ khác chạy, vui lòng
  đợi" thay vì chạy song song rồi đâm nhau khi ghi dữ liệu. **Dữ liệu trả về
  sai khuôn từ DSmart** (thiếu/không phải danh sách) nay được coi là trang
  rỗng thay vì làm hỏng cả lượt đồng bộ. **UPSERT thật (từ 9/2026)**: đối chiếu theo mã tham
  chiếu gốc — dòng CHƯA có thì thêm mới, dòng ĐÃ có nhưng DSmart sửa lại nội
  dung (VD sửa số tiền/ngày mua của giao dịch đã đồng bộ trước đó) thì CẬP
  NHẬT LẠI tại chỗ, dòng y hệt lần trước thì bỏ qua (không ghi thừa) — trước
  đây dòng đã có luôn bị bỏ qua vô điều kiện, số liệu DSmart sửa lại sau khi
  đã đồng bộ lần đầu sẽ không bao giờ cập nhật, làm sai lệch vĩnh viễn kết
  quả Tính Ước Tính. Mỗi lượt đồng bộ ghi 1 dòng vào **Nhật Ký Đồng Bộ**
  (`PurchaseDataSyncLog` — thời điểm, số dòng lấy/nạp, người bấm, lỗi nếu có).
  **Cô lập lỗi từng dòng (10/2026)**: DSmart có thể trả về 1 vài dòng thiếu
  Mã NCC/Mã Siêu Thị/Ngày Mua/Số Tiền hợp lệ (dữ liệu ngoài không đảm bảo
  sạch tuyệt đối) — nay các dòng lỗi này bị BỎ QUA riêng lẻ (liệt kê rõ trong
  kết quả trả về + Nhật Ký Đồng Bộ ghi trạng thái "Một phần"), các dòng hợp
  lệ khác vẫn nạp bình thường, thay vì làm lỗi cả lô/cả lượt đồng bộ như
  trước. **Xem chi tiết lỗi đồng bộ (10/2026)**: nội dung lỗi chi tiết (có
  thể chứa địa chỉ/thông điệp kỹ thuật của hệ thống dsmart16) trong Nhật Ký
  Đồng Bộ chỉ hiện cho người CÓ quyền đồng bộ thật (`rebateTermManage`/
  admin) — người chỉ có `rebateViewReport`/`rebateReconcile`/`rebateApprove`
  vẫn xem được bảng Nhật Ký (biết lượt nào thất bại) nhưng chỉ thấy thông báo
  chung chung, không thấy chi tiết kỹ thuật.
  **Chống chạy chồng với Nhập File Thủ Công (10/2026)**: "🔄 Đồng Bộ Ngay" và
  "📤 Nhập File" (mục dưới) dùng CHUNG 1 khoá — 1 lượt Đồng Bộ DSmart và 1
  lượt Nhập File thủ công chạy gần như cùng lúc (hoặc 2 lượt Nhập File cùng
  lúc) sẽ tuần tự hoá đúng như 2 lượt Đồng Bộ DSmart, không còn đâm nhau ở
  dữ liệu.
- **Nhập/Xuất Dữ Liệu Thủ Công** (9/2026) — phương án THAY THẾ khi DSmart tạm
  không sẵn sàng hoặc cần bổ sung tay 1 vài giao dịch lẻ, đặt ngay cạnh "Đồng
  Bộ Ngay" (cùng quyền `rebateTermManage`):
  - **📥 Tải File Mẫu** — file Excel mẫu đúng khuôn cột (Mã NCC/Mã Siêu Thị/
    Định Dạng/Mã Ngành Hàng/Ngày Mua/Số Tiền/Hàng Trả Lại).
    - **📤 Nhập File** — đọc file đã điền, ghi thẳng vào cùng bảng
    `VendorPurchaseTransactions` với `SourceSystem='MANUAL'` (khác `'DSMART'`)
    — TỰ SINH 1 khoá dedup ổn định (hash các trường nghiệp vụ then chốt) nên
    lỡ tải trùng nguyên 1 file cũ lên lần nữa KHÔNG tạo double-count giao
    dịch. Dòng lỗi (thiếu Mã NCC/Mã Siêu Thị, Ngày Mua/Số Tiền không hợp lệ)
    bị bỏ qua nhưng KHÔNG chặn cả file — các dòng hợp lệ khác vẫn được nạp,
    danh sách lỗi hiện ngay trong thông báo kết quả. Cũng ghi 1 dòng vào
    **Nhật Ký Đồng Bộ** (cột "Nguồn" phân biệt 🔄 DSmart / 📤 Thủ công).
  - **📊 Xuất File** — xuất lại dữ liệu đang có trong khoảng Từ Ngày/Đến Ngày
    chọn ra đúng khuôn cột file mẫu, để chỉnh sửa/bổ sung rồi tải lên lại qua
    Nhập File. **QUAN TRỌNG (10/2026, đã vá lỗi nhân đôi giao dịch)**: nút
    này CHỈ xuất dữ liệu nguồn **📤 Thủ công** (`SourceSystem='MANUAL'`),
    KHÔNG xuất kèm dữ liệu 🔄 Đồng Bộ DSmart — vì vòng "Xuất File → sửa →
    Nhập File" ghi dữ liệu tải lên LUÔN với `SourceSystem='MANUAL'`, nếu xuất
    kèm cả dòng DSmart rồi tải ngược lại sẽ tạo ra 1 dòng 'MANUAL' MỚI hoàn
    toàn tách biệt (khác khoá dedup) cho CÙNG 1 giao dịch DSmart gốc — nhân
    đôi giao dịch, tính chiết khấu gấp đôi. Muốn xem/báo cáo TOÀN BỘ dữ liệu
    (cả DSmart lẫn Thủ công) thì dùng bảng **Nhật Ký Đồng Bộ** hoặc màn
    **📊 Báo Cáo** — KHÔNG dùng nút "📊 Xuất File" này cho mục đích xem/báo
    cáo, chỉ dùng đúng cho luồng "sửa & nhập lại" dữ liệu Thủ công.
- **Tính Ước Tính Chiết Khấu** — chọn 1 điều khoản ACTIVE + khoảng ngày, hệ
  thống tự lọc đúng giao dịch khớp Scopes của điều khoản đó
  (`purchaseBasisAggregator.js`) rồi áp bậc thang (`tieredCalculator.js`) ra
  số tiền ước tính, lưu snapshot vào `RebateCalculations` (append-only, không
  sửa/xoá — muốn tính lại thì tính ước tính mới, không ghi đè). Quyền:
  `rebateTermManage`. **Kỳ tính phải nằm trong hiệu lực điều khoản (từ
  9/2026)**: kỳ tính (Từ ngày–Đến ngày) chọn lấn ra ngoài Ngày Hiệu Lực Từ/
  Đến của điều khoản bị từ chối (400), tránh gộp nhầm doanh số của các tháng
  KHÔNG thuộc phạm vi thoả thuận vào số ước tính. Lưu ý: điều khoản hết hiệu
  lực (qua Ngày Hiệu Lực Đến) KHÔNG tự chuyển sang "Hết Hạn" — người quản lý
  vẫn phải tự bấm "⏳ Hết Hạn"; guard kỳ tính ở trên hoạt động độc lập, không
  phụ thuộc việc đã đánh dấu hết hạn hay chưa, nên đây vẫn là lớp bảo vệ
  chính chống tính sai dù điều khoản chưa được đánh dấu Hết Hạn.
- **Báo Cáo** (tab riêng trong module + entry tóm tắt ở 📊 Báo Cáo tổng hợp) —
  liệt kê mọi lượt tính ước tính (lọc theo NCC/khoảng ngày), tổng doanh số căn
  cứ + tổng ước tính chiết khấu. Quyền xem: `rebateViewReport` (không cần
  `rebateTermManage` — đúng người chỉ cần xem báo cáo, không sửa điều khoản).
  **4 khối báo cáo chi tiết (10/2026, mỗi khối có nút "📊 Xuất Excel" riêng)**:
  - **📋 Chi Tiết Điều Khoản NCC** — bảng danh sách lượt tính, nay có thêm cột
    Loại Điều Khoản/Phương Thức Tính/Tính BAS? (✅/❌) để đối chiếu đúng với
    phân loại trên từng điều khoản.
  - **🧮 Tổng Hợp BAS Theo NCC Theo Kỳ** — cộng dồn số tiền theo đúng cặp
    (NCC, Kỳ), tách riêng "Tổng Tính BAS" (chỉ cộng các điều khoản có
    `includedInBas=true`) với "Không Tính Vào BAS" (hiển thị để đối chiếu,
    KHÔNG gộp vào Tổng Tính BAS) — mirror cách tổng hợp Total BAS cuối kỳ của
    kế toán.
  - **🪜 Đạt Bậc Thang** — mọi điều khoản ACTIVE dạng bậc thang (VOLUME_REBATE/
    GROWTH_REBATE) đang có số liệu: mốc rate ĐÃ ĐẠT ở lượt tính gần nhất, và
    còn cách bao nhiêu (doanh số hoặc % tăng trưởng, tuỳ loại) để lên mốc rate
    cao hơn — giúp chủ động làm việc với NCC trước khi chốt kỳ.
  - **📈 So Sánh Kỳ** — mỗi điều khoản đã có ≥2 lượt tính: so lượt GẦN NHẤT với
    lượt NGAY TRƯỚC đó (chênh lệch tuyệt đối + %) — lấy từ lịch sử
    `RebateCalculations` thật trong hệ thống, không cần nhập tay số liệu kỳ
    trước.
- **5 quyền phẳng** (khối cây phân quyền 25 "Mua Hàng"): `rebateTermManage`
  (quản lý NCC + Điều Khoản), `rebateTermActivate` (kích hoạt điều khoản),
  `rebateViewReport` (xem báo cáo), `rebateReconcile`/`rebateApprove` (khai
  báo sẵn cho Giai Đoạn 2 — đối chiếu/phê duyệt chính thức, CHƯA có luồng
  nghiệp vụ nào dùng ở Giai Đoạn 1). Có ít nhất 1 trong 5 quyền mới vào được
  module (đọc danh sách NCC/Điều Khoản cần cho mọi vai trò, kể cả người chỉ
  xem báo cáo).

---

## 5. Báo Cáo (Reports — dashboard tổng hợp)

Module **📊 Báo Cáo** (`reports`) là màn **tổng hợp/giám sát số liệu**, đọc dữ
liệu từ khoảng **19 module nghiệp vụ** khác (Tài Liệu/Văn Bản Trình/Công Việc/
Hợp Đồng/Biên Bản Họp/Hỗ Trợ IT/Báo Cáo Định Kỳ/Truyền Thông Nội Bộ/Phòng Họp/
Đăng Ký Xe/Văn Phòng Phẩm/Đồng Phục/Giấy Phép/Mua Bán-Sửa Chữa/Thanh Toán/Ngân
Sách/HCRC Đồng Hành/Onboarding-Offboarding/Vận Hành — 3 luồng Đơn Hàng/Mở Mới/
Sửa Chữa tính riêng), cộng thêm **3 nhóm mới (v24.28)**: **🎓 Đào Tạo**
(trainingClasses/trainingRegistrations/trainingTests/trainingTestSubmissions/
trainingCourses/trainingPlans — 6 collection), **🧭 Thăng Tiến** (careerPaths/
careerPathConfirmations — 2 collection) và **📢 Tuyển Dụng** (recruitmentJobs/
recruitmentReferrals/onboardingPaths/onboardingProgress — 4 collection) — bản
thân module này không tạo/lưu hồ sơ riêng nào (khác hẳn Báo Cáo Định Kỳ ở mục
4.6, vốn là 1 quy trình nghiệp vụ chủ động thật sự).

**Quy ước bắt buộc (v17.9+)**: module nghiệp vụ mới nào có tạo hồ sơ đều phải
thêm vào đây NGAY trong cùng đợt merge (xem `CLAUDE.md`) — **trừ** nhóm dữ
liệu cực nhạy cảm đã bị chặn hẳn khỏi `GET /api/data` chung (Hồ Sơ Nhân Sự,
Hợp Đồng Lao Động, Lương, Công & Phép) — 4 module Nhân Sự này **CHƯA có** ở
Báo Cáo (cần thiết kế route thống kê riêng, gác đúng quyền quản lý hiện có
của từng module, không đọc thẳng qua `DB.<collection>` như các module khác vì
collection tương ứng luôn rỗng phía client). Checklist Đánh Giá Siêu Thị
**cũng có tab Báo Cáo NỘI BỘ riêng, tách biệt hoàn toàn** (xem mục 4.7) —
nhưng từ v23.29 có thêm 1 mục TÓM TẮT ở màn Báo Cáo tổng hợp này (nhóm Vận
Hành) dành riêng cho nhu cầu "xem chéo" (xem chi tiết cơ chế + ngoại lệ bảo mật ở
mục 4.7), không thay thế tab nội bộ.

**Phân quyền hiện tab (từ v23.28)**: mỗi tab trong nav trái (`REPORT_NAV_TREE`,
`module-baocaoquantri.js`) chỉ hiện cho người ĐÃ có đúng quyền vào module thật
tương ứng (`isReportKeyVisible()`, tái dùng `hasModuleAccess()` như trước —
không đổi cơ chế phân quyền, chỉ đổi CÁCH GỌI). 2 cách mở rộng thêm (cây phân
quyền, khối "24. Nghiệp Vụ & Báo Cáo"): **"👁️ Xem Toàn Bộ Tab Báo Cáo"**
(`perms.reportViewAll`, bỏ qua giới hạn trên) và **"📊 Mở Thêm Tab Báo Cáo"**
(`user.reportExtraKeys`, ở màn Sửa Người Dùng — mở thêm TỪNG tab cụ thể).
**Lưu ý quan trọng**: 2 quyền này CHỈ ảnh hưởng tab nào HIỆN trên nav — dữ
liệu THẬT trả về vẫn luôn qua đúng `filter*ForUser()`/`canView*()` thật ở
`routes/reports.js` như trước (không bypass phạm vi phòng ban/quyền sở hữu
bản ghi thật của từng collection); người được mở thêm 1 tab qua
`reportExtraKeys` mà chưa có quyền xem dữ liệu module đó theo đúng nghĩa sẽ
thấy tab nhưng dữ liệu trống/thiếu, không phải lỗi. **Ngoại lệ DUY NHẤT**:
mục "checklist" (xem mục 4.7) — do bản chất phân quyền PHẲNG (không có phạm
vi phòng ban để giữ), `reportExtraKeys`/`reportViewAll` ở mục này thật sự
mở ra TOÀN BỘ dữ liệu (không phải tab rỗng), CỐ Ý khác các mục còn lại.

- **Thống kê chung theo module** — với 4 module có luồng phê duyệt nhiều bước
  (Tài Liệu/Văn Bản Trình/Xe/Văn Phòng): tổng số hồ sơ, phân theo trạng
  thái/phòng ban, và **thời gian xử lý trung bình** mỗi bước + mỗi hồ sơ hoàn
  tất (tính từ lịch sử xử lý của hồ sơ) — dùng để đánh giá quy trình duyệt có
  đang chậm ở bước nào.
- **🔍 2. Tra cứu chi tiết + chọn cột + xuất Excel** — bên dưới khối thống kê,
  mỗi module có 1 bảng lọc đa chiều theo **từng trường thực tế có trong dữ
  liệu** (tự suy ra từ chính bản ghi, không cần khai báo cứng danh sách trường
  cho từng module) — cho phép tự chọn cột muốn hiển thị/xuất, thứ tự cột giữ
  theo lựa chọn của người dùng, rồi xuất ra Excel. Trường lạ (không có nhãn
  tiếng Việt định sẵn) vẫn hiển thị được — tự tách theo chữ hoa thành nhãn đọc
  được thay vì làm hỏng cả bảng.
- **🖨️ 1. Tạo Báo Cáo Theo Yêu Cầu** — dùng ĐÚNG bộ lọc/cột đang chọn ở mục
  "Tra cứu chi tiết" phía trên (không phải khai báo lại từ đầu), bấm
  **"👁️ Xem Trước & Xuất"** để xem 1 bản xem trước dạng văn bản ngay trong
  trang, rồi có thể in trực tiếp (mở hộp thoại in thật của trình duyệt) hoặc
  xuất lại ra Excel — tiện khi cần 1 bản in nhanh để nộp/lưu giấy mà không cần
  mở lại Excel để tự định dạng.
- **Tổng Hợp (dashboard toàn công ty)** — các thẻ tổng số liệu gộp toàn công
  ty, phân quyền xem theo module con (VD Ngân Sách: quyền `budgetAggregate`
  xem mọi phòng ban, `budgetManage` xem thêm khối "Toàn Công Ty").

Không cần cấu hình gì đặc biệt để dùng — mọi nhân viên có quyền vào module nào
thì tự thấy đúng phần báo cáo tương ứng của module đó khi có quyền xem báo cáo
(quyền riêng, không tự động theo quyền tạo hồ sơ).

**Kỹ thuật (Bước 7d/7e/7h, v18.3-v18.6; mở rộng thêm 12 collection Đào Tạo/
Tuyển Dụng/Thăng Tiến ở v24.28)**: TOÀN BỘ 33/33 module Báo Cáo (Tài
Liệu, Văn Bản Trình, Công Việc, 3 luồng Vận Hành — Đơn Hàng/Mở Mới/Sửa Chữa,
Hợp Đồng, Đăng Ký Xe, Văn Phòng Tổng Hợp, Phòng Họp, Biên Bản Họp, Truyền
Thông Nội Bộ, Hỗ Trợ IT, Giấy Phép, HCRC Đồng Hành, Onboarding/Offboarding,
Định Kỳ, Ngân Sách, Văn Phòng Phẩm, Thanh Toán, Đồng Phục, cộng 12 collection
Đào Tạo/Tuyển Dụng/Thăng Tiến kể trên) giờ đọc qua
`GET /api/reports/:collection` — lọc sẵn theo phòng ban/khoảng ngày ngay ở
CSDL thay vì tải nguyên cả danh sách về trình duyệt rồi mới lọc — vẫn áp
dụng ĐÚNG quyền xem như trước (không đổi ai thấy gì; các phần lọc nghiệp vụ
riêng ngoài dept/ngày — VD Giấy Phép chỉ đếm hồ sơ gốc, Truyền Thông Nội Bộ
không lọc theo phòng ban, Đồng Phục lọc theo NHIỀU siêu thị đã chọn thay vì
1 phòng ban — vẫn giữ nguyên, chỉ đổi nguồn tải ban đầu). Công Việc (`tasks`)
đọc từ bảng riêng `dbo.Tasks` (có từ Bước 6b, không thuộc 55 collection Bước
7) qua 1 hàm truy vấn riêng cùng khuôn. Nếu API này lỗi (mất mạng tạm thời,
server đang khởi động lại...), màn hình tự động rơi về cách đọc cũ (dữ liệu
đã tải sẵn qua `GET /api/data`) — không mất tính năng, chỉ mất phần tối ưu
tốc độ trong đúng lúc đó.

---

## 5b. Chống trùng lặp dữ liệu khi Nhập Excel (10/2026)

Theo yêu cầu người dùng: các màn "Nhập Excel"/"Import" (tải file .xlsx/.csv
lên để nhập hàng loạt, KHÁC hẳn upload file đính kèm thông thường của 1 hồ sơ
đơn lẻ) đều phải cảnh báo nếu dòng dữ liệu trong file có vẻ TRÙNG với dữ liệu
đã có sẵn, rồi để người dùng tự quyết định "vẫn nhập"/"ghi đè"/"bỏ qua" —
KHÔNG được âm thầm bỏ qua (dễ để lọt dòng dữ liệu quan trọng) và cũng KHÔNG
tự động chặn cứng (một số trường hợp người dùng cố ý muốn nhập lại). Cơ chế
dùng chung `server/lib/importDedup.js` (`markDuplicateItems()`/
`normalizeDedupKey()`), so trùng LUÔN giới hạn trong ĐÚNG 1 chức năng đang
nhập (không so chéo sang module khác) — mỗi màn xem trước hiện rõ dòng nghi
trùng (tô màu vàng nhạt) kèm 1 trong 2 kiểu điều khiển:

- **Checkbox "Nhập dòng này"** (Ngân Sách Đề Xuất/Phê Duyệt, Checklist Đánh
  Giá Siêu Thị, Ngân Hàng Câu Hỏi Đào Tạo, Vận Hành > Siêu Thị — Danh Mục Đầu
  Tư/Danh Sách Công Việc, Kế Hoạch Đào Tạo theo tháng) — dùng khi mỗi dòng là
  1 mục độc lập (không có "bản ghi đã có" cụ thể để ghi đè), mặc định BỎ CHỌN
  cho dòng nghi trùng, người dùng tự tick lại nếu vẫn muốn thêm.
- **Chọn "Bỏ qua"/"Ghi đè thông tin"** (Hồ Sơ Nhân Sự, Quản Lý Người Dùng) —
  dùng khi trùng đúng 1 bản ghi đã có sẵn (Mã Nhân Viên/Username) — "Ghi đè"
  CHỈ cập nhật đúng các field mà file Excel thu thập được (VD Hồ Sơ Nhân Sự:
  địa chỉ/SĐT khẩn cấp/ngân hàng..., KHÔNG BAO GIỜ đụng Mã Nhân Viên/Tài
  khoản VPDT/trạng thái; Người Dùng: chỉ họ tên/email/SĐT/phòng ban/chức
  danh, KHÔNG BAO GIỜ đụng username/mật khẩu/quyền hạn) — mặc định "Bỏ qua".
  **LỖI ĐÃ VÁ (10/2026, rà soát chuyên sâu)**: chọn "Ghi đè thông tin" ở Hồ Sơ
  Nhân Sự nay đòi đúng quyền **"✏️ Sửa Hồ Sơ Nhân Sự"** (`hrProfileEdit`) —
  trước đây chỉ cần quyền **"➕ Tạo Hồ Sơ Nhân Sự"** (`hrProfileCreate`) là ghi
  đè được CCCD/BHXH/MST/tài khoản ngân hàng của bất kỳ hồ sơ nào qua đường
  Excel, dù đường "Sửa" trực tiếp (Chi tiết → Lưu) đã đòi đúng quyền Sửa từ
  trước. Tài khoản chỉ có quyền Tạo (không có quyền Sửa) giờ vẫn nhập được
  hồ sơ MỚI bình thường qua Excel, nhưng dòng nào chọn "Ghi đè" sẽ bị bỏ qua
  (liệt kê rõ lý do trong kết quả nhập) thay vì âm thầm ghi đè.

Khoá so trùng theo từng module (đều chuẩn hoá bỏ dấu-hoa/thường-khoảng trắng
thừa qua `normalizeDedupKey()`):

| Module | Khoá so trùng | Phạm vi so "đã có" |
|---|---|---|
| Hồ Sơ Nhân Sự | Mã Nhân Viên | Toàn bộ `employeeProfiles` |
| Quản Lý Người Dùng | Username | Toàn bộ `DB.users` (client tự so, không cần round-trip) |
| Ngân Sách (Đề Xuất/Phê Duyệt) | Năm+Tháng+Vị trí+Danh mục+Nội dung | CHỈ đúng stage (tab) đang nhập, dòng gốc |
| Checklist Đánh Giá Siêu Thị | Nội dung câu hỏi | Danh sách câu hỏi đang soạn dở trên màn (client tự so) |
| Ngân Hàng Câu Hỏi Đào Tạo | Nội dung câu hỏi | Danh sách câu hỏi đang soạn dở trên màn (client tự so) |
| Vận Hành — Danh Mục Đầu Tư | Nội dung hạng mục | Bảng hạng mục đang sửa của ĐÚNG hồ sơ (client tự so — route đọc file không biết đang sửa hồ sơ nào) |
| Vận Hành — Danh Sách Công Việc | Tên công việc | Danh sách công việc GỐC đang có của ĐÚNG hồ sơ (client tự so) |
| Kế Hoạch Đào Tạo (theo tháng) | Tháng+Chương Trình+Đơn Vị | Toàn bộ `trainingPlans` đã có (server tự so, route đã sẵn dữ liệu). **Từ 9/2026 đường NHẬP TAY cũng so trùng theo đúng khoá này** — khác đường nhập file ở chỗ nhập tay bị **CHẶN HẲN** (báo lỗi, không cho lưu) thay vì chỉ cảnh báo để người dùng tự quyết, vì mỗi lượt nhập tay là 1 dòng chủ động chứ không phải khối hàng trăm dòng cần xem trước |

Cột "Ghi Chú"/dòng "Mẫu Ngân Sách" (khai cột tuỳ biến) chỉ so trùng NGAY
TRONG file đang đọc (tên cột trùng lặp) — không có khái niệm "đã có sẵn" vì
đây là cấu hình khuôn cột, không phải dữ liệu nghiệp vụ tích luỹ.

---

## 5c. Siết luật nghiệp vụ cụm Nhân Sự (đợt rà soát chuyên sâu 10/2026)

Các quy tắc dưới đây được BỔ SUNG/SIẾT LẠI sau đợt rà soát chuyên sâu cụm
"Nhân Sự" — không thêm màn hình/quyền mới nào, chỉ chặt chẽ hơn ở đúng các
điểm ghi dữ liệu. Nêu ở đây để người dùng biết vì sao 1 thao tác trước đây
làm được nay bị chặn:

**Onboarding & Hồ Sơ Nhân Sự**
- Tạo quy trình **Onboarding** mà tự gõ "Mã Nhân Viên": mã đó BẮT BUỘC phải
  là hồ sơ **đã nghỉ việc** (luồng Tái Tuyển, chọn qua "🔍 Kiểm Tra Nhân Sự
  Cũ") — gõ mã của người đang làm việc bị chặn (409), gõ mã không có trong hệ
  thống bị chặn (400). Nhân viên MỚI: để TRỐNG ô Mã Nhân Viên như hướng dẫn
  (hệ thống tự sinh "BL....").
- **Huỷ/Xoá** 1 quy trình Onboarding: hồ sơ nhân sự còn ở trạng thái **Nháp**
  đã được đặt chỗ lúc tạo sẽ được **xoá theo** (ghi 1 dòng Nhật Ký Hệ Thống),
  giải phóng Mã Nhân Viên để dùng lại — trước đây mã đó bị khoá vĩnh viễn.
  Hồ sơ đã "Đang làm việc"/"Nghỉ dài hạn"/"Đã nghỉ việc" KHÔNG bao giờ bị đụng.
- **CCCD/CMND không được trùng** trên toàn bộ Hồ Sơ Nhân Sự — nay áp dụng cho
  CẢ 3 đường ghi: tạo mới, **sửa hồ sơ** (Chi tiết → Lưu) và **Nhập Excel chọn
  "Ghi đè thông tin"** (trước đây chỉ chặn lúc tạo). Trùng CCCD nghĩa là phải
  dùng Tái Tuyển thay vì lập hồ sơ thứ 2.
- **CCCD phải ĐÚNG 12 số (11/2026)**: số CCCD/CMND nhập ở bất kỳ màn nào
  (Tạo Hồ Sơ Mới, Chi tiết → Lưu, Nhập Excel "Ghi đè thông tin", form
  Onboarding) nay bị **chặn cứng** nếu thừa/thiếu số hoặc có ký tự không phải
  số — hệ thống báo lỗi "Số CCCD/CMND phải gồm đúng 12 số" và yêu cầu nhập
  lại, không còn chấp nhận số CMND cũ 9 số hay chuỗi gõ sai. Để trống vẫn hợp
  lệ (chưa thu thập được, bổ sung sau).
- **Người phụ thuộc / Học vấn**: Ngày sinh phải là ngày thật, không ở tương
  lai; Năm tốt nghiệp là số nguyên trong khoảng 1900 → (năm hiện tại + 10).
- **Xuất Excel Hồ Sơ Nhân Sự** nay ghi Nhật Ký Hệ Thống (ai xuất, lúc nào) và
  giới hạn 20 lần/5 phút cho mỗi tài khoản.
- Tắt module "Hồ Sơ Nhân Sự" (Khối 0 — Quyền Truy Cập Module) nay chặn THẬT
  toàn bộ API hồ sơ, không chỉ ẩn giao diện. Ngoại lệ duy nhất: danh sách
  chọn nhân viên dùng cho module Hợp Đồng Lao Động.
- **LỖI ĐÃ VÁ (11/2026, rà soát theo yêu cầu người dùng)**: nhân viên tự xem
  hồ sơ CHÍNH MÌNH bằng cách gọi thẳng API (DevTools/trình duyệt, KHÔNG qua
  nút bấm nào trên giao diện — màn "Hồ Sơ Của Tôi" luôn đi đường riêng, có
  lọc đúng cấu hình) trước đây nhận lại NGUYÊN hồ sơ không lọc field nhạy
  cảm nào (ngày sinh, CCCD, số BHXH, lương, Bổ Nhiệm/Điều Động, kỷ luật...),
  dù bản thân KHÔNG có bất kỳ quyền Hồ Sơ Nhân Sự nào — bỏ qua hoàn toàn cấu
  hình **"⚙️ Trường Xem Của Tôi"** (mục trên, mặc định ẨN hết field nhạy
  cảm). Nay tự xem qua đường này cũng bị lọc ĐÚNG như màn "Hồ Sơ Của Tôi" —
  chỉ hiện field admin đã chủ động tick mở ở "Trường Xem Của Tôi", không còn
  lộ nguyên hồ sơ. Không ảnh hưởng tới cách quản lý/HR xem hồ sơ (vẫn đúng
  như cấu hình "Trường Xem Của Quản Lý Trực Tiếp"/quyền Xem Toàn Bộ đã có).
- **90 trường Hồ Sơ Nhân Sự (10/2026, đối chiếu Excel "Template_Quan_ly_ho_so_nhan_su")**:
  bổ sung 17 field hành chính/nội bộ mới (địa chỉ liên hệ khẩn cấp, đơn vị
  pháp nhân, email công việc, lao động đặc biệt, tình trạng làm việc hiện tại
  + khoảng ngày, điều chuyển nội bộ gần nhất, ngày vào đơn vị cũ cùng Tập
  Đoàn/vào HCRC, kiêm nhiệm chức danh, ngày nhận đơn/dự kiến nghỉ việc, ngày
  tính thâm niên, quá trình công tác, ghi chú nhân sự) vào Chi tiết hồ sơ —
  Đơn vị (pháp nhân)/Lao động đặc biệt/Tình trạng làm việc hiện tại là
  droplist đối chiếu danh mục (Hệ Thống → Quản Lý Danh Mục).
  - **Thâm niên** hiển thị trên Chi tiết hồ sơ tính theo thứ tự ưu tiên: Ngày
    Tính Thâm Niên (nếu có) → Ngày vào đơn vị cũ cùng Tập Đoàn (nhân viên
    chuyển nội bộ từ 1 đơn vị khác CÙNG Tập Đoàn) → Ngày vào HCRC → Ngày Vào
    Làm Việc (hồ sơ cũ chưa có 2 field trên). Không phải trường hợp chuyển
    nội bộ từ Tập Đoàn thì vẫn tính bình thường từ ngày Onboarding vào HCRC.
  - Chi tiết hồ sơ hiện thêm khối **"Hợp Đồng Lao Động" CHỈ XEM** (mã/loại/
    trạng thái hợp đồng, ngày bắt đầu/kết thúc, lương cơ bản + 7 phụ cấp của
    hợp đồng ĐANG HIỆU LỰC) — đọc LIVE, không lưu trùng dữ liệu; sửa lương/
    phụ cấp phải bấm nút "↗️ Sửa ở Hợp Đồng Lao Động" (chuyển tab, tự lọc
    đúng Mã Nhân Viên), không sửa được qua màn Hồ Sơ.
  - **Tải Mẫu/Nhập/Xuất Excel** (nút sẵn có ở "Quản Lý Hồ Sơ") nay gồm đủ 17
    field mới (đọc/ghi) + thêm ~15 cột đánh dấu "(CHỈ XEM)" ở cuối file Xuất
    Excel (dữ liệu hợp đồng/lương như trên) — các cột CHỈ XEM không có trong
    mẫu Tải Về để nhập, và nhập Excel cũng không sửa được dữ liệu hợp đồng
    (đúng nguyên tắc "sửa lương/phụ cấp chỉ qua Hợp Đồng Lao Động" ở trên).
- **Mẫu Excel mới + field bổ sung (10/2026, đợt rà soát mẫu Excel mới nhất)** —
  tiếp tục mở rộng từ mục 90 trường ở trên, THÊM vào (không thay thế):
  - **Điện Thoại Liên Hệ** (`contactPhone`, KHÁC SĐT người liên hệ khẩn cấp)
    + **Tên Chủ Tài Khoản Ngân Hàng** (`bankAccountHolderName`, KHÁC tên ngân
    hàng) — 2 field tự nhập mới trên Chi tiết hồ sơ, đọc/ghi được qua Excel
    (3 cột ngân hàng số TK/tên NH/tên chủ TK trước đây CÓ trong mẫu Tải Về để
    nhập nhưng KHÔNG xuất hiện lại khi Xuất Excel — đã vá cùng đợt).
  - **Danh Mục Bằng Cấp** (Hệ Thống → Quản Lý Danh Mục) — "Trình độ" ở khối
    Học vấn nay là dropdown chọn từ danh mục này (có nút Sửa) thay vì gõ tay
    tự do.
  - **Mã Bộ Phận** tự sinh theo phòng ban (tiền tố "PH" + số tuần tự, cùng
    khuôn Mã Nhân Viên "BL...") — HR không gõ tay, hệ thống tự cấp lần đầu
    mỗi phòng ban xuất hiện; cột "Mã Bộ Phận (CHỈ XEM)" ở Xuất Excel CHỈ đọc
    mã đã cấp, không tự sinh mã mới trong lúc xuất.
  - **3 khoản thu nhập mới trên Hợp Đồng Lao Động** (Mức Lương Đóng BHXH,
    Thưởng HQCV/Năng Suất, Khoản Khác — xác nhận là 3 khoản THẬT khác nhau,
    không trùng ý nghĩa) + **Tỷ Lệ Lương Thử Việc** (chỉ nhận 85% hoặc 100%)
    — sửa được ở tab Hợp Đồng Lao Động, hiện CHỈ XEM ở Chi tiết hồ sơ/Xuất
    Excel (đọc LIVE từ hợp đồng ĐANG HIỆU LỰC, cùng khuôn 7 phụ cấp đã có).
  - **8 cột CHỈ XEM đọc LIVE từ dữ liệu đã có sẵn** (KHÔNG lưu trùng, chỉ hiện
    trên Chi tiết hồ sơ/Xuất Excel): Khối/Ban, Mã + Họ Tên Quản Lý Trực Tiếp,
    Mã + Họ Tên Quản Lý Cấp Trên (tra theo chuỗi cấp quản lý ở Users), Lý Do
    Nghỉ Việc + Ngày Nghỉ Việc Thực Tế (lấy từ hồ sơ Nghỉ Việc OFFBOARDING
    mới nhất nếu có).
  - **12 cột lịch sử CHỈ dùng khi Xuất Excel** (không có trong mẫu Tải Về,
    không hiển thị dạng bảng ở Chi tiết hồ sơ — đã có khu lịch sử riêng ở tab
    Hợp Đồng Lao Động): "HĐLĐ Lần 1/2/3" (Ngày ký + Ngày hết hạn của tối đa 3
    hợp đồng CŨ NHẤT theo Ngày hiệu lực) và "Điều Chỉnh Thu Nhập Lần 1/2/3"
    (Ngày áp dụng + nội dung của tối đa 3 phụ lục CŨ NHẤT theo Ngày áp dụng,
    lấy từ hợp đồng ĐANG HIỆU LỰC).
  - **Hình Thức Làm Việc + Thời Gian Làm Việc (12/2026, theo yêu cầu người
    dùng: "rất nhiều hồ sơ nhân sự Hình Thức Làm Việc đang chưa được cập
    nhật, muốn cập nhật hàng loạt")** — 2 field này ĐÃ CÓ SẴN trên Chi tiết
    hồ sơ/form Onboarding từ trước (xem mục "Mã Số Thuế TNCN"/"Đối chiếu file
    Excel 'Trường Thông Tin Tạo Mã'" ở trên) nhưng CHƯA có trong mẫu Tải Về/
    Nhập/Xuất Excel Hồ Sơ Nhân Sự — nay bổ sung đủ 2 cột droplist (đối chiếu
    đúng danh mục admin cấu hình ở Quản Lý Danh Mục, cùng khuôn Đơn Vị Pháp
    Nhân/Lao Động Đặc Biệt), ĐỌC/GHI được bình thường qua cả 2 chiều — chọn
    "Ghi đè thông tin" khi Nhập Excel sẽ cập nhật đúng 2 field này cho hồ sơ
    đã có, dùng để cập nhật hàng loạt cho nhiều hồ sơ cùng lúc thay vì sửa
    tay từng hồ sơ một.
- **Đổi các trường nhập tay sang dropdown chọn danh mục (11/2026, theo yêu cầu
  người dùng rà soát "trường có nút select nhưng đang để nhập tay")**:
  - **"Nơi cấp CCCD/CMND" ở modal "➕ Tạo Hồ Sơ Mới"** — LỖI ĐÃ VÁ: trước đây
    là ô gõ tay tự do dù server vẫn ép đúng danh mục Nơi Cấp CCCD/CMND, khiến
    HR gõ sai/dư khoảng trắng là bị báo lỗi khi lưu mà không rõ nguyên nhân —
    nay là dropdown chọn sẵn như màn Chi Tiết.
  - **"Trình Độ" ở Onboarding** (khối Học Vấn) — nay dùng chung dropdown Danh
    Mục Bằng Cấp với màn Hồ Sơ Nhân Sự (trước đây 2 nơi lệch nhau).
  - **"Quan hệ"** (Người liên hệ khẩn cấp + Người phụ thuộc) và **"Quốc
    tịch"** ở Hồ Sơ Nhân Sự — nay là dropdown chọn từ 2 danh mục mới **Danh
    Mục Quan Hệ**/**Danh Mục Quốc Tịch**.
  - **"Loại thay đổi"** (Lịch Sử Thay Đổi/Phụ Lục, Hợp Đồng Lao Động) — nay
    dropdown chọn từ **Danh Mục Loại Thay Đổi Hợp Đồng**, chọn "Khác" vẫn gõ
    tay tự do được như trước (không mất tính linh hoạt mô tả kèm cờ "là giá
    trị tiền").
  - **"Lý do chấm dứt hợp đồng"** — trước đây là 1 popup hỏi gõ tay của trình
    duyệt (không gợi ý gì), nay là 1 hộp thoại có dropdown chọn từ **Danh Mục
    Lý Do Chấm Dứt Hợp Đồng**, chọn "Khác" vẫn gõ tay được.
  - **"Tình trạng hôn nhân" ở Hồ Sơ Nhân Sự** (11/2026) — trước đây là enum cố
    định trong code (Độc thân/Đã kết hôn/Đã ly hôn, admin không sửa được), nay
    là dropdown chọn từ **Danh Mục Tình Trạng Hôn Nhân**, admin tự thêm/bớt.
  - Cả 5 danh mục mới (Quan Hệ/Quốc Tịch/Loại Thay Đổi Hợp Đồng/Lý Do Chấm
    Dứt Hợp Đồng/Tình Trạng Hôn Nhân) đều nằm chung trong đúng khối "Danh
    Mục Nhân Sự" (Hệ Thống → Quản Trị → 🗂️ Quản Lý Danh Mục) cùng các danh
    mục nhân sự có sẵn (Chức Danh/Cấp Bậc/Bằng Cấp/Nơi Cấp CCCD...), không
    phải đi tìm ở chỗ khác. Admin tự thêm/sửa/xoá giá trị tại đây.
  - **Cố ý KHÔNG đổi**: "Lý do nghỉ việc" (Offboarding) vẫn giữ kiểu gõ-tìm-
    chọn (có gợi ý nhưng vẫn gõ tự do được) — khác hẳn các ô trên vì lý do
    nghỉ việc thực tế đa dạng, không phù hợp ép chọn cố định.

**Hợp Đồng Lao Động**
- Chỉ thêm được **Phụ lục** cho hợp đồng **đang hiệu lực**. Hợp đồng còn Nháp
  thì sửa trực tiếp nội dung rồi kích hoạt; hợp đồng đã chấm dứt/hết hạn/bị
  thay thế không sửa đổi được nữa.
- **Ngày chấm dứt** khi đóng hợp đồng tay: phải hợp lệ, không trước Ngày hiệu
  lực hợp đồng và không quá 1 năm kể từ hôm nay.
- **Nhân viên tự xem hợp đồng của mình**: hệ thống nay tự gắn tài khoản VPDT
  vào hợp đồng (lúc tạo, lúc sinh tự động theo Onboarding, và lúc HR liên
  kết/đổi tài khoản cho hồ sơ) — trước đây tính năng này không chạy vì liên
  kết chưa bao giờ được ghi.

**Công & Phép**
- Không nộp được đơn nghỉ phép **trùng khoảng ngày với đơn ĐÃ DUYỆT** (trước
  đây chỉ chặn trùng với đơn đang chờ duyệt — nguồn gốc lỗi trừ quỹ phép 2
  lần). Đơn đã huỷ/từ chối không tính là trùng.
- **Huỷ 1 đơn nghỉ phép đã duyệt** nay khôi phục lại các dòng **Lịch Phân Ca**
  mà lượt duyệt đã tự huỷ (song song với việc hoàn quỹ phép + dọn chấm công
  vốn đã có). Dòng phân ca bị huỷ vì lý do khác (huỷ tay, nghỉ việc) giữ nguyên.
- **API máy chấm công** (`POST /api/attendance/clock-punch`) từ chối mốc giờ ở
  tương lai (dung sai 5 phút) và mốc giờ rơi vào **kỳ lương đã Chốt/Công Bố**.
  **10/2026 (rà soát chuyên sâu)**: khoá này nay áp dụng ĐỒNG BỘ cho CẢ 3 nơi
  khác cũng ghi/sửa dữ liệu chấm công trong chính app (trước đây chỉ API máy
  chấm công vật lý được kiểm) — **duyệt đơn nghỉ phép**, **HR sửa tay 1 bản
  ghi công**, và **HR bổ sung công tay** đều bị chặn (409, nêu rõ tên kỳ
  lương) nếu ngày/khoảng ngày liên quan rơi vào kỳ lương đã Chốt/Công Bố.

**Lương**
- **Thuế TNCN được tính lại** mỗi khi kế toán "Điều Chỉnh dòng lương" làm đổi
  thu nhập chịu thuế (thưởng/phụ cấp nhập tay) và mỗi khi "Tính Lương" lại cả
  kỳ — trước đây phần thu nhập nhập tay thoát thuế hoàn toàn. Dòng khấu trừ
  nhập tay (tạm ứng/phạt) KHÔNG làm giảm thu nhập chịu thuế.
- **Cấu Hình Lương**: Ngày công chuẩn (HO/Siêu Thị) và Số giờ công chuẩn/ngày
  bắt buộc > 0 (là mẫu số khi tính lương ngày/giờ); % BHXH/BHYT/BHTN phải nằm
  trong 0–100%.
- **Tính Lương Tự Động** nay xoá phiếu cũ + ghi phiếu mới trong ĐÚNG 1 giao
  dịch — lỗi giữa chừng không còn làm mất dữ liệu phiếu lương của kỳ.
- **Phiếu lương nhân viên tự xem** hiển thị kèm **ghi chú** của từng dòng điều
  chỉnh tay (giống màn kế toán) — nhân viên biết rõ lý do khoản cộng/trừ.

**Đào Tạo Tân Binh**
- Không xoá được **Lộ Trình** còn hồ sơ tiến độ đang tham chiếu (409, nêu rõ
  số hồ sơ) — xoá đi sẽ khiến các hồ sơ đó không xác nhận tiếp giai đoạn được.

## 5d. Đợt cập nhật 9/2026: Đào Tạo/Onboarding/Tuyển Dụng/Truyền Thông Nội Bộ

**Lớp Học (Đào Tạo)**
- Sau khi học viên xem xong **toàn bộ tài liệu bắt buộc** của lớp (video đạt
  ~95% thời lượng/PDF đạt ~95% số trang, làm tròn lên — xem chi tiết bên
  dưới), nếu lớp đã gán Bài Test, hệ thống **tự động mở popup bài test**
  ngay — không cần tự tìm nút "📝 Vào Làm Bài Test" nữa. Chỉ mở 1 lần/lượt
  xem, không lặp lại nếu học viên tự đóng hoặc đã có kết quả.
- **Bài test mở NGAY sau khi học xong, không chờ giờ kết thúc lớp (từ
  v24.57)** — lớp ONLINE trước đây còn bị chặn thêm 1 lớp điều kiện không
  liên quan tới việc đã học xong hay chưa: nếu lớp có gán **Giờ kết thúc**
  (`endTime`), bài test chỉ mở được sau khi tới đúng giờ đó, dù học viên đã
  xem hết giáo trình bắt buộc từ trước đó rất lâu. Đã bỏ hẳn điều kiện này —
  nút "📝 Vào Làm Bài Test" (thủ công) và popup tự mở đều chỉ còn phụ thuộc
  DUY NHẤT vào việc đã xem hết tài liệu bắt buộc hay chưa, không quan tâm
  `endTime` là quá khứ/tương lai/chưa đặt. Lớp OFFLINE không đổi gì (vẫn cần
  giảng viên bấm "Kết Thúc Lớp" mới mở được bài test, cơ chế khác hẳn, dựa
  trạng thái buổi học chứ không dựa giờ kết thúc lịch).
- **Xem lại tài liệu/buổi học sau khi đã Hoàn thành (từ v24.58)** — trước
  đây ngay khi đăng ký có kết quả (Đạt/Không đạt), nút "Vào Lớp Học" biến
  mất hẳn khỏi tab "Đăng Ký Của Tôi", học viên hết đường quay lại xem video/
  tài liệu đã học. Nay nút này LUÔN còn, chỉ đổi nhãn thành "📚 Xem Lại Tài
  Liệu" (ONLINE) / "📍 Xem Lại Buổi Học" (OFFLINE) sau khi đã Hoàn thành —
  bấm vào chỉ để XEM LẠI, không đổi gì kết quả/tiến độ đã ghi nhận trước đó
  (badge "✅ Đã xem" vẫn nguyên). Riêng nút/thông báo liên quan tới BÀI TEST
  (nhắc xem hết giáo trình, khoá chờ giảng viên kết thúc lớp, nút "Vào Làm
  Bài Test") chỉ còn hiện khi đăng ký CHƯA có kết quả, không hiện lại sau
  khi đã Hoàn thành.
- **Tài liệu PDF bắt buộc (từ v24.56)**: xem theo kiểu **lật từng trang**
  (nút "◀ Trang trước"/"Trang sau ▶" + chỉ báo "Trang X/N") thay vì cuộn
  liên tục như trước — cuộn liên tục trên PDF khổ dọc (A4/Letter) từng có
  lỗi không bao giờ báo "đã xem" dù đã đọc hết, do khung xem cố định thấp
  hơn chiều cao trang. Đánh dấu "đã xem" 1 trang sau khi dừng lại đọc đủ
  ~900ms (chống bấm "Trang sau" liên tục không đọc); tính hoàn thành khi đã
  lật qua **≥ 95% tổng số trang** (làm tròn LÊN — tài liệu càng ngắn càng
  gần đòi đủ mọi trang, tài liệu dài mới cho phép bỏ sót 1-2 trang).
- **Bộ Câu Hỏi**: từ nay được **SỬA** dù bài test đã có người nộp, miễn không
  đổi cấu trúc chấm điểm (số câu/loại câu/điểm/đáp án đúng/số đáp án) — hệ
  thống tự so sánh câu hỏi cũ-mới, chỉ chặn (409) khi thay đổi thật sự ảnh
  hưởng tới điểm đã chấm. Sửa chính tả/nội dung câu hỏi/đáp án/ảnh minh hoạ
  luôn được phép, không cần xoá làm lại như trước.
- **Nhập Kế Hoạch Đào Tạo từ Excel**: dòng có tên Chương Trình chưa khớp
  danh mục hiện chỉ là **gợi ý** (không chặn nhập) — có thêm checkbox "Tự
  động thêm vào danh mục Chương Trình Đào Tạo nếu tên chưa có" (mặc định
  bật) để tự tạo Chương Trình mới thay vì phải tạo tay trước.
- **Lộ Trình Tân Binh: bỏ hẳn tham chiếu Chương Trình (10/2026, theo phản ánh
  người dùng)** — checkbox "Tự động thêm vào danh mục Chương Trình Đào Tạo"
  ở trên vô tình tạo ra tác dụng phụ: mỗi dòng Kế Hoạch Đào Tạo nhập Excel
  không khớp tên lại tự đẻ thêm 1 Chương Trình mới (gắn `category: "Nhập từ
  Excel"`) vào đúng danh mục dùng CHUNG mà Lộ Trình Tân Binh dùng để chọn
  "Chương Trình Học Bắt Buộc Giai Đoạn 1/2" — càng nhập Excel nhiều lần,
  danh sách chọn của Lộ Trình Tân Binh càng ngập tràn lựa chọn không liên
  quan, không có cách nào lọc bớt. Đã bỏ HẲN tham chiếu này: Giai đoạn 1/2
  giờ là **Nội Dung Bắt Buộc** nhập tay (ô văn bản tự do, cùng khuôn Giai
  đoạn 3 vốn đã luôn nhập tay) thay vì chọn Chương Trình — Nhân Sự tự theo
  dõi thực tế rồi bấm "Xác Nhận" từng giai đoạn, không còn gắn với bất kỳ
  Lớp Học/bài test nào để tự động tính "Đạt" nữa. Lộ trình đã tạo trước đó
  cần vào Sửa và điền lại Nội Dung Bắt Buộc Giai Đoạn 1/2 (dữ liệu chọn
  Chương Trình cũ không tự chuyển đổi được sang văn bản).
- **Xem PDF trên điện thoại mượt hơn (10/2026)** — trước đây PDF bài học có
  thể bị tràn ngang trên màn hình điện thoại nhỏ; nay khung xem PDF tự tính
  lại độ phóng theo đúng bề rộng màn hình mỗi khi xoay ngang/dọc hoặc đổi
  kích thước cửa sổ, không còn tràn lề.
- **Danh Sách Chương Trình đổi sang dạng thẻ + ảnh minh hoạ (10/2026)** —
  form "Tạo Chương Trình Mới" có thêm ô **Ảnh Minh Hoạ** (tuỳ chọn); danh
  sách hiển thị dạng thẻ (ảnh vuông + tên/loại đào tạo/mô tả) thay cho bảng
  cũ, chương trình chưa có ảnh hiện icon 🎓 thay thế.
- **Kho Tài Liệu — ảnh đại diện tự sinh từ trang đầu PDF (10/2026)** — khi tải
  lên tài liệu dạng PDF, hệ thống tự chụp trang đầu tiên làm ảnh đại diện
  hiển thị trong danh sách (không cần tự chọn ảnh); nếu tài liệu là ảnh thì
  dùng luôn ảnh đó, các loại tệp khác vẫn hiện icon theo loại tệp như trước.
  Việc tạo ảnh đại diện chạy ngầm, không tạo được (VD PDF lỗi) cũng không
  chặn việc tải tài liệu lên.

**Onboarding**
- Form "Tạo Quy Trình Onboarding" có thêm 2 ô **Địa Chỉ** + **Số CCCD**
  (không bắt buộc) — nhập lúc này sẽ ghi thẳng vào hồ sơ nháp tạo ra, đỡ
  phải bổ sung lại ở Hồ Sơ Nhân Sự sau. Ô **Mã Nhân Viên** để trống nay đúng
  nghĩa "để trống để tự sinh" (trước đây bị bắt buộc nhầm do cấu hình Biểu
  Mẫu).
- **Đối chiếu file Excel "Trường Thông Tin Tạo Mã" (10/2026)** — panel gấp/mở
  **"📋 Thông Tin Bổ Sung"** (tuỳ chọn, không bắt buộc, ghi thẳng vào hồ sơ
  nháp tạo ra giống Địa Chỉ/CCCD ở trên) gồm 3 nhóm:
  - **Cá nhân**: Giới tính, Ngày sinh, Hộ khẩu thường trú, Ngày/Nơi cấp CCCD,
    **Hình Thức Làm Việc** + **Thời Gian Làm Việc** (2 ô droplist).
  - **Học vấn**: Trình độ + Trường + Chuyên ngành — tạo sẵn 1 dòng học vấn
    đầu tiên cho hồ sơ (nhập đủ Trình độ và Trường mới tạo dòng; HR bổ sung
    thêm bằng cấp khác sau ở Hồ Sơ Nhân Sự).
  - **Dự kiến HĐLĐ & Thu nhập**: Loại HĐLĐ/Ngày kết thúc dự kiến/Lương cơ
    bản/7 khoản phụ cấp — **CHỈ để HR tham khảo lúc tạo Hợp Đồng Lao Động
    thật sau này, KHÔNG tự tạo hợp đồng** (dữ liệu lưu trên chính bản ghi
    Onboarding, không đụng tới module Hợp Đồng Lao Động).
  - Modal **"➕ Tạo Hồ Sơ Nhân Sự Mới"** (Hồ Sơ Nhân Sự) cũng bổ sung
    **Ngày/Nơi cấp CCCD** + **Hình Thức Làm Việc** + **Thời Gian Làm Việc**
    ngay lúc tạo (trước đây 2 ô CCCD chỉ sửa được sau ở màn Chi tiết).
  - **Hình Thức Làm Việc**/**Thời Gian Làm Việc** là 2 **danh mục admin tự
    sửa được** (không phải danh sách cố định trong code) — áp dụng ngay cho
    cả 2 màn Onboarding/Hồ Sơ Nhân Sự (dùng chung 1 danh mục).
    - **Thêm/Bớt lựa chọn**: vào **Hệ Thống → Biểu Mẫu**, chọn đúng trường
      (tab Onboarding hoặc Hồ Sơ Nhân Sự), bấm nút Sửa ô "Tùy Chọn".
    - **Đổi tên 1 lựa chọn đã có** (LỖI ĐÃ VÁ 11/2026 — trước đây đổi ở Biểu
      Mẫu làm "mồ côi" mọi hồ sơ đang giữ giá trị cũ, dropdown hiện trống và
      có thể bị xoá hẳn nếu hồ sơ đó được lưu lại): PHẢI vào **Hệ Thống →
      Quản Trị → Quản Lý Danh Mục → "🕐 Danh Mục Hình Thức Làm Việc"/"⏰ Danh
      Mục Thời Gian Làm Việc"**, bấm **"✏️ Sửa"** — nút này tự cập nhật mọi
      hồ sơ Hồ Sơ Nhân Sự/Onboarding đang giữ giá trị cũ sang giá trị mới,
      không mất dữ liệu. KHÔNG gõ lại/đổi tên qua ô "Tùy Chọn" ở Biểu Mẫu.

**Tuyển Dụng**
- Thêm trường **Thu Nhập** (nhập tự do, VD "8-10 triệu"/"Thoả thuận").
- Người quản lý tin (quyền đăng tin) có thêm nút **"🔥 Đẩy ưu tiên"** — tin
  được đẩy nổi lên **đầu danh sách chính**, có badge "🔥 Tin ưu tiên".
- Thêm bộ lọc **"Vị trí đang tuyển"**.
- Giao diện tin đổi sang thẻ 2 cột: ảnh vuông bên trái (hiển thị đủ ảnh,
  không còn bị cắt méo), các thông tin chính (Thu nhập/Địa chỉ/Số lượng/
  Thời hạn/Liên hệ) in đậm bên phải; Mô Tả/Yêu Cầu ẩn mặc định, bấm "Xem chi
  tiết" để mở/thu ngay tại thẻ.
- **Thời Gian Làm Việc + lọc Trạng Thái (10/2026)** — thêm trường **Thời
  Gian Làm Việc** (nhập tự do, VD "Toàn thời gian"/"Bán thời gian, ca sáng
  7h-15h") cùng khuôn Thu Nhập, hiện trên thẻ tin khi có nhập. Bộ lọc danh
  sách có thêm **"Trạng Thái"** (Đang tuyển/Đã tuyển đủ/Đã đóng tuyển dụng —
  đúng 3 trạng thái sẵn có, không thêm trạng thái mới).

**Trang Chủ & Nhịp Sống HCRC / Góc Chia Sẻ**
- Box tin ở Trang Chủ có thêm ảnh thu nhỏ cạnh tiêu đề, nút "Xem thêm" góc
  dưới-phải, hiệu ứng hover rõ hơn.
- Bài Nhịp Sống HCRC/Góc Chia Sẻ giờ đăng được **nhiều ảnh** (tối đa 8, tự
  chọn 1 ảnh làm đại diện) và **video** (tối đa 200MB/video, tối đa 2
  video/bài), có nút **In đậm**/**Danh sách** khi soạn nội dung, hiện badge
  **chuyên đề** + bộ lọc theo chuyên đề trên feed, màn xem chi tiết hiện
  được nhiều ảnh/video dạng thư viện. Bài đăng cũ (chỉ 1 ảnh, không có các
  trường mới) vẫn hiển thị y như trước, không bị ảnh hưởng.
- **Nhúng video YouTube (10/2026)** — vì máy chủ không nhiều dung lượng lưu
  trữ, video của bài Nhịp Sống HCRC giờ có thêm lựa chọn **dán link YouTube**
  song song với tải video lên (2 nút chuyển "⬆️ Tải video lên" / "▶️ Dán
  link YouTube" ngay khi soạn bài). Link YouTube không tốn dung lượng máy
  chủ, hiển thị nhúng trực tiếp trong bài như video thường. Vẫn tối đa 2
  video/bài, tính gộp cả 2 dạng (VD 1 video tải lên + 1 link YouTube = đủ
  2, không thêm được nữa).

**LỖI ĐÃ VÁ (9/2026): các nút hỏi xác nhận 2 lần**
- Trước đây bấm "Đóng Tin"/"Xác Nhận Đã Tuyển Đủ"/"Xoá" (Tuyển Dụng), "Xoá"
  (Đào Tạo — Chương Trình/Lớp Học/Bài Test...), "Xoá" (Thanh Toán) đôi khi
  hiện hộp thoại xác nhận 2 LẦN LIÊN TIẾP và có thể gọi API 2 lần (nguyên
  nhân kỹ thuật: 1 sự kiện click bị bắt trùng bởi 2 lớp xử lý lồng nhau) —
  đã vá tận gốc, giờ chỉ hỏi xác nhận đúng 1 lần.

## 5e. Đợt cập nhật 10/2026: Đào Tạo — 4 cải tiến theo phản ánh Tuyển Dụng & Đào Tạo TTNB

**Lớp Học — nút vào lớp trực tiếp cho học viên đã đăng ký**
- Trước đây học viên đã đăng ký 1 lớp phải tự tìm sang tab **"Đăng Ký Của
  Tôi"** mới vào lại được lớp/bài test. Nay ngay tại danh sách **Lớp Học**,
  học viên đã đăng ký thấy luôn trạng thái đăng ký của mình (📌 Chờ/Đang
  học/Hoàn thành/Đã hủy) kèm 1 nút vào thẳng lớp — **"📍 Vào Lớp Học"**/
  **"📚 Vào Lớp Học"** (OFFLINE/ONLINE) khi chưa có kết quả, đổi thành
  **"📍 Xem Lại Buổi Học"**/**"📚 Xem Lại Tài Liệu"** sau khi đã có kết quả —
  không cần chuyển tab nữa.

**Kết Quả — đổi nhãn hiển thị cho rõ nghĩa**
- Cột/badge **Kết Quả** của 1 lượt học (modal xem kết quả lớp, cả nhánh có
  bài test lẫn nhánh Nhân Sự tự chấm tay) đổi nhãn từ **"✅ Đạt"/"❌ Không
  đạt"** sang **"✅ Hoàn thành"/"❌ Chưa hoàn thành"** — đúng tinh thần
  "hoàn thành khoá học" hơn là "thi đạt/rớt" cho các lớp không chấm điểm
  theo kiểu thi cử. Không đổi logic tính kết quả, chỉ đổi chữ hiển thị.

**Lộ Trình Tân Binh — gán tài liệu đào tạo + tham chiếu kết quả lớp Tân Binh**
- Form tạo/sửa **Lộ Trình Đào Tạo Tân Binh**: mỗi Giai Đoạn 1/2 (ngoài ô
  **Nội Dung Bắt Buộc** nhập tay đã có) nay có thêm ô chọn nhiều
  **"📎 Tài Liệu Đính Kèm"** (tham chiếu **Kho Tài Liệu Đào Tạo**, tuỳ chọn)
  — nhân viên tân binh xem được ngay tài liệu/video liên quan đúng giai
  đoạn đang học, thay vì chỉ đọc mô tả chữ.
- Thêm 1 ô **"🔗 Lớp Học Tham Chiếu"** (tuỳ chọn, chọn 1 **Lớp Học** có
  thật trong **Lớp Học (Đào Tạo)**) — khi đã chọn, màn theo dõi tiến độ
  Giai Đoạn 1 của NHÂN VIÊN TÂN BINH đó hiện thêm 1 dòng **kết quả THẬT**
  của chính nhân viên ở lớp được tham chiếu (VD "🧪 Lớp Tân Binh Kho Q1:
  Hoàn thành") — CHỈ LÀ GỢI Ý THAM KHẢO cho người xác nhận giai đoạn, KHÔNG
  tự động xác nhận hộ Giai Đoạn 1 (Nhân Sự vẫn phải tự bấm "Xác Nhận" sau
  khi đối chiếu). Chọn lớp nào không quyết định gì khác ngoài hiển thị gợi ý
  này — không liên quan tới danh mục Chương Trình (xem lại lý do bỏ hẳn
  tham chiếu Chương Trình ở mục trên, 2 lựa chọn mới này KHÔNG lặp lại lỗi
  đó vì Kho Tài Liệu Đào Tạo/Lớp Học không có luồng Excel tự tạo hàng loạt).

**Kho Tài Liệu Đào Tạo — ảnh đại diện (thumbnail)**
- Cùng tinh thần "Kho Tài Liệu" chung (mục 5d ở trên) nhưng áp dụng riêng
  cho **Kho Tài Liệu Đào Tạo**: tài liệu dạng **Tệp** (PDF) tự chụp trang
  đầu làm ảnh đại diện lúc tải lên (chạy ngầm, PDF lỗi/không vẽ được thì
  rơi về icon loại tệp, không chặn việc tải lên); tài liệu dạng **Video
  YouTube** tự lấy ảnh đại diện THẬT từ YouTube (không cần tải lên gì
  thêm); tài liệu dạng **Ảnh** hiển thị thẳng chính ảnh đó làm đại diện
  (như trước).

---

## 5f. Đợt cập nhật 10/2026: Danh mục Cấp Bậc + Lý Do Nghỉ Việc + Kỷ Luật + 7 trường Người Phụ Thuộc

**3 danh mục MỞ mới (Hệ Thống → Quản Lý Danh Mục)**
- **Cấp Bậc** — gợi ý cho ô "Cấp Bậc" của 1 Vị Trí trong **Cơ Cấu Tổ Chức**
  (trước đây là ô gõ tay hoàn toàn tự do, không có danh mục nào cả).
- **Lý Do Nghỉ Việc** — gợi ý cho ô "Lý Do Nghỉ Việc" khi tạo **Offboarding**.
- **Loại Kỷ Luật** — gợi ý cho ô "Loại kỷ luật" ở khối Kỷ luật (Hồ Sơ Nhân Sự).
- Cả 3 đều là danh mục **MỀM** (gợi ý qua ô gõ-hoặc-chọn, giống hệt "Chức
  Danh"/"Phòng Ban" đã có từ trước) — KHÔNG ép buộc giá trị nhập phải khớp
  đúng 1 mục có sẵn trong danh mục. Quản trị thêm/xoá mục trong danh mục
  giống mọi danh mục khác (Thêm/Sửa/Xoá, chọn nhiều để xoá, Tải Mẫu/Nhập/
  Xuất Excel — dùng chung registry "danh mục mảng chuỗi phẳng" đã có).

**Onboarding/Offboarding — ô "Lý Do Nghỉ Việc" mới (chỉ Offboarding)**
- Form tạo **Offboarding** có thêm ô **"Lý Do Nghỉ Việc"** (gõ-hoặc-chọn từ
  danh mục ở trên), TÁCH RIÊNG khỏi ô **"Ghi Chú Thêm"** tự do có sẵn từ
  trước (đổi nhãn từ "Lý do / Ghi chú" để rõ nghĩa hơn — không đổi hành vi/
  dữ liệu đã lưu trước đó). Mục đích: thống kê báo cáo được theo đúng nhóm
  lý do nghỉ việc thay vì phải đọc tay từng dòng ghi chú tự do.

**Hồ Sơ Nhân Sự — khối "⚠️ Kỷ luật" mới (chỉ HR, tab "📋 Quản Lý Hồ Sơ")**
- Mỗi hồ sơ nhân sự nay có thêm mảng **Kỷ luật**: Ngày, Loại kỷ luật (gợi ý
  từ danh mục "Loại Kỷ Luật"), Ghi chú — chỉ người có quyền quản lý Hồ Sơ
  Nhân Sự mới thêm/sửa được, KHÔNG hiện ở "👤 Hồ Sơ Của Tôi" (nhân viên
  không tự xem/sửa kỷ luật của chính mình qua hệ thống này). Đây là field
  **nhạy cảm** (nằm trong cấu hình "⚙️ Trường Xem Của Quản Lý Trực Tiếp" —
  mặc định ẨN, admin phải chủ động mở mới cho quản lý trực tiếp xem được ở
  bản giới hạn), nâng tổng số trường nhạy cảm có thể cấu hình từ 19 lên 20.

**Người Phụ Thuộc — 7 trường mới phục vụ khai giảm trừ gia cảnh thuế TNCN**
- Đối chiếu mẫu khai "Người Phụ Thuộc" của bộ phận Nhân Sự, mỗi người phụ
  thuộc (Hồ Sơ Nhân Sự → khối "👨‍👩‍👧 Người phụ thuộc") có thêm: **Quốc
  tịch**, **Số CMND/Hộ chiếu**, **Thời gian tính giảm trừ** (Từ tháng/Đến
  tháng — chọn tháng/năm), **Tháng cắt giảm trừ**, **Số tiền giảm trừ**,
  **Tháng kê khai**. Cả 7 trường đều **TUỲ CHỌN** (hồ sơ cũ/để trống vẫn
  lưu và hiển thị bình thường) — áp dụng cho cả form nhập tay và Nhập/Xuất
  Excel hàng loạt.

---

## 5g. Đợt cập nhật 10/2026: Dán nhiều mã vào ô tìm kiếm + dropdown Excel theo danh mục

**Dán nhiều mã vào ô tìm kiếm** — 12 ô tìm kiếm ở 8 module (Vận Hành Đặt
Hàng/Đăng Ký Xe/Hồ Sơ Nhân Sự/Hợp Đồng Lao Động/Công & Phép/Người Dùng/IT
Hỗ Trợ/Mua Hàng): copy nhiều dòng mã/username từ Excel, dán thẳng vào ô
tìm kiếm — hệ thống tự tách từng dòng và lọc danh sách theo TẤT CẢ các mã
đó cùng lúc (khớp 1 trong nhiều mã là đủ), không cần tìm từng mã một. Gõ
tay bình thường (kể cả cụm có khoảng trắng như tên người) vẫn lọc đúng
như trước — chỉ khi THỰC SỰ DÁN (Ctrl+V) nhiều dòng mới chuyển sang chế
độ khớp nhiều mã; gõ thêm 1 ký tự sau khi dán sẽ tự quay lại chế độ tìm
cụm thường.

**Dropdown Excel theo danh mục hệ thống** — file Excel "Tải Mẫu" của 4
màn sau giờ có droplist chọn sẵn thay vì ô trống gõ tay tự do, tránh gõ
sai chính tả khi làm file hàng loạt (ô chưa có giá trị trong droplist vẫn
cho gõ tay bình thường, không bị khoá cứng):
- **Người Dùng** (Hệ Thống → Quản Trị → "Tải File Mẫu"): cột Phòng Ban/
  Chức Danh (gộp cả Văn Phòng lẫn Siêu Thị), Vị Trí Làm Việc (HO/STORE),
  Khối/Ban.
- **Hồ Sơ Nhân Sự** (nút "Tải File Mẫu" khi Nhập Excel hàng loạt): cột
  Giới Tính, Tình Trạng Hôn Nhân, Đơn Vị (Pháp Nhân), Đối Tượng Lao Động
  Đặc Biệt, Tình Trạng Làm Việc Hiện Tại.
- **Hợp Đồng Lao Động** (nút "Tải File Mẫu" khi sửa hàng loạt hợp đồng
  ACTIVE): cột Phòng Ban.
- **Cơ Cấu Tổ Chức** (nút "Tải File Mẫu" khi nhập hàng loạt cây tổ chức):
  cột Loại Node, Yêu Cầu Phòng Ban, Vị Trí Làm Việc, Mã Phòng Ban Hệ
  Thống, Chức Danh, Cấp Bậc.

Dropdown chỉ là GỢI Ý lúc làm file Excel — toàn bộ quy tắc nghiệp vụ khi
nhập thật (VD đúng cặp phòng ban↔vị trí làm việc của User) vẫn kiểm tra
nghiêm ngặt như trước, không bị nới lỏng theo giá trị gõ trong file.

---

## 5h. Đợt cập nhật 11/2026: mở rộng Báo Cáo Nhân Sự thành dashboard + 5 báo
cáo mới + theo dõi Bổ Nhiệm/Miễn Nhiệm/Điều Động

Đối chiếu file mẫu quản lý thủ công của khối Nhân Sự (11/2026, theo yêu cầu
người dùng): rà lại toàn bộ các báo cáo họ đang quản lý tay ngoài hệ thống,
giữ nguyên báo cáo đã có (Báo Cáo Định Biên — mục 4.5.1, Báo Cáo Nhân Sự cơ
bản — mục 4.5.5), bổ sung đúng phần CHƯA có.

**Nhân Sự → 📊 Báo Cáo nay có 6 sub-tab** (trước đây chỉ là 1 màn lọc +
bảng, không có dashboard):

- **📊 Tổng Quan** — dashboard BRIEF (8 chỉ số, KHÔNG thay cho xem chi tiết
  qua Excel): tổng nhân sự đang làm việc (gồm Đang nghỉ phép dài hạn) + số
  đang nghỉ phép dài hạn + tách riêng theo khối **HO (Phòng Ban)**/**STCH
  (Siêu Thị/Cửa Hàng)** (dựa đúng danh mục Loại Siêu Thị/Cửa Hàng đã có, tên
  đơn vị không khớp danh mục mặc định coi là HO) + số Onboarding/Offboarding
  đang thực hiện + số hợp đồng sắp hết hạn (≤30 ngày) + số lượt Bổ Nhiệm/
  Điều Động đang trong thời gian thử thách. Giữ nguyên khối lọc + bảng chi
  tiết cũ (nhân sự vào làm/nghỉ việc, hợp đồng mới/gia hạn, tăng lương...)
  ngay dưới dashboard, không bớt gì.
- **📅 Theo Tuần** — biến động nhân sự theo từng tuần, gộp theo Phòng Ban:
  Đầu tuần/Tăng/Giảm/Cuối tuần + luỹ kế Tăng/Giảm từ đầu năm tới cuối tuần
  đó. Chọn "Đầu tuần"/"Cuối tuần" (Thứ Hai/Chủ Nhật). "Ngày vào" lấy từ hợp
  đồng ĐẦU TIÊN của nhân viên; "Ngày nghỉ" lấy từ thời điểm hồ sơ chuyển
  "Đã nghỉ việc" (xấp xỉ, cùng cách tính Báo Cáo Nhân Sự cơ bản).
- **📆 Theo Tháng** — số tuyển mới + số ký tiếp/gia hạn hợp đồng trong 1
  tháng, gộp theo từng Phòng Ban VÀ tổng theo khối HO/STCH.
- **💰 Điều Chỉnh Lương** — toàn bộ lần tăng/giảm lương đã ghi nhận qua Phụ
  Lục Hợp Đồng (lọc theo Ngày hiệu lực). **Lưu ý**: hệ thống ghi mỗi lần
  điều chỉnh dạng "1 loại thay đổi + giá trị cũ/mới" — KHÔNG tách riêng
  từng khoản lương CB/thưởng/phụ cấp như file Excel quản lý tay cũ (đã xác
  nhận với người dùng lúc phân tích — không bịa thêm cột không có dữ liệu
  thật).
- **🔀 Bổ Nhiệm/Điều Động** — xem mục mới ngay dưới (Hồ Sơ Nhân Sự).
- **👨‍👩‍👧 Người Phụ Thuộc** — làm phẳng toàn bộ người phụ thuộc của mọi
  nhân viên thành 1 dòng/người, kèm Mã NV + Phòng Ban + MST người nộp thuế.

Cả 5 báo cáo mới đều có nút **"📤 Xuất Excel"** riêng (dùng route xuất Excel
DÙNG CHUNG `POST /api/admin/export-xlsx`, không viết route mới) — xem đầy đủ
field ở Excel, màn Tổng Quan chỉ hiện số brief. Gác quyền **GIỐNG Y Báo Cáo
Nhân Sự cơ bản** — cần cả "🗂️ Quản Lý Hồ Sơ Nhân Sự" **VÀ** "📝 Quản Lý Hợp
Đồng Lao Động" (hoặc quyền mới **"📊 Xem Báo Cáo Nhân Sự"** — `hrReportView`,
dành cho người chỉ cần xem/xuất báo cáo, không cần sửa hồ sơ/hợp đồng).

**Hồ Sơ Nhân Sự — khối "🔀 Bổ Nhiệm/Miễn Nhiệm/Điều Động" mới** (chỉ HR, tab
"📋 Quản Lý Hồ Sơ", cùng khuôn khối "⚠️ Kỷ luật" đã có — field nhạy cảm, mặc
định ẨN với quản lý trực tiếp, KHÔNG hiện ở "👤 Hồ Sơ Của Tôi"):

- Mỗi lượt ghi: **Loại thao tác** (Bổ nhiệm / Miễn nhiệm / Điều động / Điều
  động & Miễn nhiệm / Điều động & Bổ nhiệm), Đơn vị cũ/mới, Thời gian điều
  chuyển (Từ ngày — bắt buộc, Đến ngày — tuỳ chọn), **Thời gian thử thách**
  (Từ ngày/Đến ngày — tuỳ chọn), Ghi chú.
- **Trạng thái** tự suy ra: có khai Thời gian thử thách → "Đang thử thách";
  không khai → "Đã xác nhận" ngay; HR có thể tự đổi tay sang "Đã huỷ".
- Không tạo danh mục riêng cho 5 loại thao tác (danh sách cố định nhỏ, đúng
  khuôn mục chú giải sẵn có trong file Excel mẫu — không cần màn quản lý
  danh mục cho việc này).



**Hệ Thống → Quản Trị → Phân Quyền** — cây phân quyền chia thành các **khối**
đánh số, mỗi khối là 1 nhóm quyền gấp gọn được (có badge tóm tắt "đã cấp
X/Y" ngay trên tiêu đề):

```
0. Quyền Truy Cập Module        12. Văn Phòng Phẩm
1. Hệ Thống & Chung              13. Báo Cáo Định Kỳ
2. Tài Liệu                      15. Hỗ Trợ IT
3. Văn Bản Trình                 16. Đồng Phục
4. Hợp Đồng & Giấy Phép          18. Ngân Sách
5. Phòng Họp                     19. Đào Tạo
6. Đăng Ký Xe                    20. Giấy Phép
7. Văn Phòng (Mua/Sửa)           21. Nhân Sự
8. Truyền Thông Nội Bộ           22. Vận Hành
9. Biên Bản Họp & Công Việc      23. Checklist Đánh Giá Siêu Thị
10. Thanh Toán                   24. Nghiệp Vụ & Báo Cáo
                                  25. Mua Hàng
```

**Số thứ tự 11/14/17 KHÔNG còn trong cây phân quyền** (từ v23.65) — đây là 3
cấu hình CHUNG toàn hệ thống (không phải quyền theo từng người) nên đã dời
hẳn sang **Hệ Thống → 🔀 Quy Trình Nâng Cao**, mất số thứ tự cũ, còn giữ đúng
tên/nội dung: **🖋️ Nhóm Phê Duyệt Trình/HĐ** (gộp chung 2 khối cũ 11 "Nhóm Phê
Duyệt Trình" + 14 "Nhóm Phê Duyệt HĐ") và **🧩 Nhóm Quyền Đặc Biệt** (khối cũ
17, xem mục 3.3). Cây phân quyền (còn 23 khối, đánh số giữ nguyên có khoảng
trống ở 11/14/17) từ nay CHỈ còn quyền cấp riêng theo từng người/nhóm phân
quyền, không lẫn cấu hình chung nữa.

Mỗi checkbox 1 quyền cụ thể (đọc/tạo/sửa/duyệt/quản lý theo module) — nhiều
quyền còn có thêm phạm vi **theo phòng ban** (tick "Tất cả" hoặc chỉ chọn vài
phòng cụ thể). Khối "0. Quyền Truy Cập Module" quyết định người dùng có **vào
được module** hay không trước tiên — không có quyền vào module thì các quyền
chi tiết bên trong module đó (khối 2-22 tương ứng) vô nghĩa.

**Khối "0. Quyền Truy Cập Module" mở rộng thành cây 3-4 tầng (10/2026)** —
trước đây khối này chỉ sâu đúng 2 tầng (module → module con, VD "Hành Chính"
→ "Đăng Ký Xe"). Nay thêm được cả **tab con**/**tab cháu** NẰM BÊN TRONG 1
module, hiển thị thụt lề (↳) ngay dưới module/tab cha tương ứng trên cùng
màn hình, KHÔNG phải màn riêng:
- **Truyền Thông Nội Bộ** → 5 tab con (Nhịp Sống HCRC/Đào Tạo/Tuyển Dụng/
  Góc Chia Sẻ/HCRC Đồng Hành); tab con "Đào Tạo" lại có tiếp 9 tab cháu
  (Dashboard/Lớp Học/Chương Trình/Kế Hoạch Đào Tạo/Đăng Ký Của Tôi/Kho Tài
  Liệu/Lộ Trình Thăng Tiến/Lộ Trình Tân Binh/Ngân Hàng Câu Hỏi).
- **Vận Hành** → 4 tab con trong "🏬 Siêu Thị" (Dự Toán/Công Việc/Nghiệm
  Thu/Báo Cáo).
- **Tổng Hợp** → thêm module con "Thanh Toán" (trước đây hoàn toàn vắng
  mặt khỏi khối 0, không có cách nào tắt riêng).

**Nguyên tắc GÁC CỨNG, áp dụng cho MỌI checkbox khối 0 (module lẫn tab con/
tab cháu)**: tắt 1 checkbox là ẨN HẲN đúng module/tab đó với MỌI người
thuộc nhóm/tài khoản bị tắt — **kể cả người đang có quyền hành động chi
tiết khác (khối 2-22) cho đúng khu vực đó cũng không còn thấy để truy cập**.
VD tắt riêng "Vận Hành > 🏬 Siêu Thị > Báo Cáo" thì người có quyền "Quản lý
toàn bộ hồ sơ Vận Hành" (khối 22) cũng không còn thấy tab đó — 2 lớp quyền
hoàn toàn độc lập, phải ĐỦ CẢ HAI mới vào được. Tắt 1 module/tab cha cũng tự
động khoá theo TẤT CẢ tab con/tab cháu bên trong (cascade đa tầng), không
cần tắt tay từng tab con một. Mọi checkbox MỚI ở trên đều **mặc định BẬT**
— không ảnh hưởng tới bất kỳ ai đang dùng hệ thống cho tới khi admin chủ
động vào Phân Quyền tắt riêng.

**Vá lỗi thật (11/2026): nguyên tắc GÁC CỨNG ở trên trước đây KHÔNG được đảm
bảo end-to-end ở 1 số nơi** — rà soát toàn bộ ~28 hàm chuyển tab con phát
hiện 2 lớp lỗi: (1) 1 vài hàm chỉ dùng checkbox khối 0 để ẨN NÚT điều hướng
(CSS), còn nội dung bảng dữ liệu vẫn vẽ ra bất kể nút có ẩn hay không — nếu
có cách khác gọi tới đúng hàm vẽ đó (VD bấm "🔍 Xem" ở hồ sơ liên quan) thì
vẫn xem được dữ liệu dù tab đã bị khoá (phát hiện thật ở "Vận Hành > Siêu
Thị > Dự Toán"); (2) khi admin tắt HẾT mọi tab con cùng cấp (không còn tab
nào được phép), 1 vài hàm vẫn giữ nguyên tab đang bị khoá thay vì dừng hẳn,
khiến nội dung tab đó vẫn hiện. Đã vá cả 2 lớp lỗi này (Vận Hành > Siêu Thị,
Hỗ Trợ IT, Truyền Thông Nội Bộ/Đào Tạo) + thêm lớp chặn `switchTab()` còn
thiếu cho "Hỗ Trợ IT"/"⚙️ Hệ Thống" (gọi tay/qua console vẫn bị chặn ngay,
không chỉ ẩn nút) — hành vi ĐÚNG như tài liệu đã mô tả từ trước, không đổi
ý nghĩa bất kỳ checkbox nào.

**Vá lỗi thật kèm đợt này**: trước đây cấp quyền "Công Việc"/"Nghiệm Thu"
(Vận Hành > Siêu Thị) cho 1 người CHỈ được gán/chỉ định đúng 1 công việc cụ
thể (không có quyền quản lý hồ sơ rộng) lại vô tình kéo theo thấy được cả
tab "📊 Báo Cáo" (màn tổng hợp MỌI công việc) — đã tách riêng điều kiện hiện
tab Báo Cáo (chỉ người có quyền quản lý hồ sơ rộng hoặc quyền xem báo cáo
riêng mới thấy), không còn dựa vào việc chỉ được gán 1 công việc nữa.

**Mở rộng tiếp xuống TẤT CẢ tab/subtab còn thiếu (10/2026, v24.70)** — khối
0 giờ phủ đủ xuống tab/subtab cấp sâu nhất cho toàn bộ module còn lại trên
hệ thống, không riêng 3 khu vực nêu trên: Hợp Đồng (Phê Duyệt/Quản Lý HĐ),
Đặt Phòng Họp (Đăng Ký/Lịch/Báo Cáo), Đăng Ký Xe (Đăng Ký/Lịch Xe/Lái Xe/
Báo Cáo), Đồng Phục (Kỳ Cấp Phát/Xác Nhận-Cấp Phát/Tồn Kho/Dashboard), Tổng
Hợp (Mua Bán/Sửa Chữa, cộng Ngân Sách: Đề Xuất/Phê Duyệt/Sử Dụng/Báo Cáo và
Thanh Toán: Tạo Đề Nghị/Quản Lý/Phê Duyệt), Báo Cáo Định Kỳ (Nhập/Quản Lý
Kỳ/Tổng Hợp/Đã Công Bố), Checklist (Cấu Hình Mẫu/Thực Hiện/Kết Quả/Báo Cáo,
kể cả 2 tab cháu Tổng Hợp/VSATTP trong Báo Cáo), Cơ Cấu Tổ Chức (Cây/Sơ Đồ/
KPI), Văn Phòng Phẩm (Đăng Ký/Kỳ/Báo Cáo), Hỗ Trợ IT (Phê Duyệt Giá/Ticket/
Gia Hạn Dịch Vụ), Mua Hàng (BAS — gồm 3 tab cháu Nhà Cung Cấp/Điều Khoản/
Đồng Bộ DSmart — /Báo Cáo/Phê Duyệt Giá Bán Lẻ), Tuyển Dụng (Tin Tuyển
Dụng/Giới Thiệu Của Tôi/Quản Lý Ứng Viên), Công & Phép (Của Tôi/Duyệt Đơn/
Lịch Trực-Ca/Quản Lý), Onboarding/Offboarding (Danh Sách Quy Trình/Việc Của
Tôi/Checklist Mẫu), Hồ Sơ Nhân Sự (Hồ Sơ Của Tôi/Quản Lý/Hồ Sơ Onboarding),
Lương (Phiếu Lương Của Tôi/Quản Lý Kỳ Lương), và nốt các tab còn lại của
Vận Hành (Đơn Hàng — Siêu Thị/HO/Báo Cáo/Duyệt Nhập-Hủy; "🏬 Siêu Thị" cộng
2 tab Mở Mới/Sửa Chữa còn thiếu; "💰 Phê Duyệt Giá Bán Buôn"). Cùng nguyên
tắc gác cứng + mặc định bật như trên — không admin nào cần làm gì thêm trừ
khi muốn chủ động tắt riêng 1 tab cho ai đó.

Không thêm checkbox cho: màn cài đặt cá nhân tự phục vụ (Thông tin/Đổi mật
khẩu/PIN/WebAuthn/Đồng phục của tôi — không phải module nghiệp vụ), các màn
cấu hình CHỈ admin thấy trong "⚙️ Hệ Thống" (Quản Trị/Nhật Ký/Nghiệp Vụ Nâng
Cao/Cấu Hình Nghiệp Vụ — admin luôn bypass khối 0 nên gác thêm vô nghĩa), và
nút chuyển Bán Lẻ/Bán Buôn ở form tạo Phê Duyệt Giá (đó là chế độ nhập form,
không phải tab điều hướng nội dung).

**Chọn siêu thị đổi sang ô tìm-kiếm-gõ-chọn (10/2026)** — riêng 2 khối "22.
Vận Hành" (mục "🧾 Duyệt Nhập/Hủy Đơn Hàng Siêu Thị") và "23. Checklist Đánh
Giá Siêu Thị" (mục "Phạm Vi Kiểm Soát"), phạm vi trước đây là lưới checkbox
2-3 cột khiến tên siêu thị dài bị cắt ngắn/không nhìn thấy hết (phản hồi
người dùng thật kèm ảnh chụp màn hình) — nay đổi sang ô gõ để tìm rồi bấm
chọn (cùng widget dùng cho "🧩 Nhóm Quyền Đặc Biệt"), mỗi siêu thị đã chọn
hiện thành 1 thẻ (chip) có nút ✕ để bỏ chọn nhanh, thay vì tick/bỏ tick từng
ô nhỏ trong lưới. Vẫn giữ nguyên checkbox "ALL" riêng ngay cạnh — tick ALL
thì ô chọn siêu thị tự mờ đi và khoá tương tác (không cần chọn từng cái).

**Phạm vi theo phòng ban đổi sang bảng "1 dòng = 1 phòng ban" (10/2026)** —
6 khối có phạm vi Xem/Tạo mới/Tải Xuống theo phòng ban (2. Tài Liệu, 3. Văn
Bản Trình, 4. Hợp Đồng & Giấy Phép, 5. Phòng Họp, 6. Đăng Ký Xe, 7. Văn Phòng)
trước đây mỗi loại quyền là 1 cột hẹp riêng, LẶP LẠI toàn bộ danh sách phòng
ban trong cột đó khiến tên phòng ban dài bị cắt ngắn (cùng lỗi hiển thị đã
sửa cho danh sách siêu thị ở trên) — nay đổi thành 1 bảng/khối, mỗi DÒNG là 1
phòng ban (tên chỉ hiện 1 lần, đủ rộng không bị cắt), mỗi CỘT là 1 loại quyền
(Xem/Tạo mới/Tải Xuống...), tick ở đúng ô giao nhau. Checkbox "ALL" của từng
cột nằm ngay trên đầu cột đó (trong tiêu đề bảng) — tick ALL vẫn khoá hết các
ô phòng ban trong cột tương ứng như trước, không đổi ý nghĩa/hành vi của bất
kỳ quyền nào, chỉ đổi cách trình bày.

**"6-module" — gộp phẳng quyền "Tạo mới" của CẢ 6 khối trên (10/2026, đã xác
nhận với người dùng, SUPERSEDES đoạn ngay trên về cột "Tạo mới")**: cột "Tạo
mới" theo phòng ban (ALL/chọn riêng từng phòng, admin cấu hình "tạo hộ phòng
ban khác") đã **bỏ hẳn** khỏi cả 6 bảng "1 dòng = 1 phòng ban" (2. Tài Liệu —
`uploadAll`, 3. Văn Bản Trình — `submissionCreate`, 4. Hợp Đồng & Giấy Phép —
`contractCreate`, 5. Phòng Họp — `meetingBook`, 6. Đăng Ký Xe — `carCreate`,
7. Văn Phòng — `officeCreate`), thay bằng **1 checkbox PHẲNG DUY NHẤT** đặt
RIÊNG ngay phía trên bảng (không còn nằm trong bảng theo phòng ban nữa) —
bật lên là được tạo hồ sơ mới cho module đó, và hồ sơ LUÔN tự khoá đúng
PHÒNG BAN CỦA CHÍNH NGƯỜI TẠO (không còn khái niệm "tạo hộ phòng ban khác",
kể cả khi client/API tự gửi kèm 1 phòng ban khác — server luôn ghi đè lại
đúng phòng ban thật của người gọi). Bảng "1 dòng = 1 phòng ban" của 6 khối
trên từ nay CHỈ còn các cột còn lại (Xem/Tải Xuống/các quyền phụ riêng của
module, VD "Tải Tài Liệu Đã Ký" của Hợp Đồng) — KHÔNG đổi ý nghĩa/hành vi
của bất kỳ cột nào khác ngoài "Tạo mới". Quyền quản lý Thanh Toán gắn với
Hợp Đồng/Văn Phòng (mục "🧾 Lập Thanh Toán", xem 4.2/4.3) vẫn giữ ĐÚNG tinh
thần cũ: phải vừa có quyền Tạo phẳng tương ứng, vừa cùng phòng ban với hồ
sơ (hoặc đơn vị custodian được giao, riêng Hợp Đồng) mới quản lý được — chỉ
đổi hình thức lưu (boolean thay vì `{all, depts}`), không nới/siết quyền.

**Tài Liệu — thêm tính năng "📢 Phát Hành" (10/2026, cùng đợt)**: 3 quyền
MỚI, ĐỘC LẬP hoàn toàn với `uploadAll` ở trên — **"Phát Hành Tài Liệu"**
(`docPublish`): sau khi 1 phiên bản tài liệu đã **duyệt xong** (trạng thái
"Đã duyệt"), người có quyền này thấy nút "📢 Phát Hành" (tuỳ chọn, không bắt
buộc) để đánh dấu ĐÚNG phiên bản đó là "đã phát hành" — và **"Xem Tài Liệu
Đã Phát Hành"**/**"Tải Tài Liệu Đã Phát Hành"** (`docViewPublished`/
`docDownloadPublished`): cho phép xem/tải MỌI tài liệu đã phát hành, BẤT KỂ
phòng ban/quy trình duyệt gốc của tài liệu đó — 2 quyền này CHỈ THÊM 1 lối
truy cập mới cho tài liệu ĐÃ phát hành, không thay thế hay nới rộng bất kỳ
lớp quyền xem/tải nào khác đã có (người tải lên/người duyệt/cùng phòng ban/
"Tải Tài Liệu" theo bảng ở trên vẫn hoạt động y nguyên). "Phát Hành" tính
theo **TỪNG phiên bản cụ thể** — phát hành phiên bản 1 không tự động phát
hành phiên bản 2 mới hơn của cùng 1 tài liệu, và có thể "📕 Hủy Phát Hành"
bất kỳ lúc nào để ẩn lại.

**Tài Liệu — nút "🔗" Copy Link theo TỪNG PHIÊN BẢN (11/2026, sửa lại theo
demo thực tế người dùng)**: TRƯỚC ĐÂY (v25.98) chỉ có 1 nút "🔗 Copy Link"
DUY NHẤT ở header modal "📋 Chi Tiết Tài Liệu", dùng mã GỐC chung cho cả họ
tài liệu — không phân biệt được khi 1 tài liệu có NHIỀU phiên bản cùng "📣 Đã
Phát Hành" đồng thời (VD v1.0 và v3.0). Nay BỎ HẲN nút header, thay bằng 1
nút "🔗" RIÊNG ngay ở dòng "Thao Tác" của **MỖI phiên bản** trong bảng lịch
sử — bấm vào sao chép đúng URL của PHIÊN BẢN đó (dùng mã riêng của phiên bản,
không phải mã gốc dùng chung cho cả họ tài liệu) vào bộ nhớ tạm, dán được
ngay vào email/tin nhắn gửi cho người nhận.

Người nhận bấm vào link **vẫn bắt buộc đăng nhập** (không có đường tắt bỏ
qua đăng nhập) — đăng nhập xong hệ thống tự chuyển thẳng tab Tài Liệu, mở
modal Chi Tiết của ĐÚNG tài liệu đó, tự cuộn tới + chớp sáng vàng ĐÚNG dòng
phiên bản đã được chia sẻ (tránh nhầm với các phiên bản khác cũng đang hiện
trong cùng bảng lịch sử), **RỒI TỰ MỞ LUÔN màn xem nội dung "👁️ Xem"** của
đúng phiên bản đó — không cần bấm thêm lần nào nữa. Lưu ý: link này chỉ giúp
ĐI THẲNG tới đúng phiên bản nhanh hơn — KHÔNG cấp thêm quyền xem/tải gì (vẫn
áp dụng đúng luật phân quyền hiện có, xem mục "Phát Hành"/"Xem-Tải Tài Liệu
Đã Phát Hành" ngay trên: nếu người nhận chưa có quyền xem/tải tài liệu đó,
link vẫn mở ra modal nhưng các nút Xem/Tải vẫn bị ẩn/chặn như bình thường).
Link email phê duyệt DOC thông thường (gửi người duyệt khi có hồ sơ mới,
xem mục "Gửi email phê duyệt kèm link trực tiếp" ở trên) KHÔNG đổi gì — vẫn
chỉ mở modal Chi Tiết như trước, không tự mở màn xem.

**Tài Liệu — hub "📣 Tài Liệu Phát Hành" (11/2026, theo yêu cầu người dùng:
"gửi link xem được nhưng bất tiện vì người dùng có thể mất link")**: trước
đây người có quyền "Xem/Tải Tài Liệu Đã Phát Hành" (`docViewPublished`/
`docDownloadPublished`, xem mục "Phát Hành" ở trên) CHỈ truy cập được ĐÚNG
bản ghi nhận được link "🔗" chia sẻ trực tiếp — không có cách nào DUYỆT cả
danh sách tài liệu đã phát hành của công ty/phòng ban khác. Nay màn Tài
Liệu tự hiện thêm khối "📣 Tài Liệu Phát Hành" ngay đầu trang (chỉ người có
`docViewPublished`/admin mới thấy) — liệt kê đủ mã/tên/phòng ban/phiên
bản/ngày phát hành của MỌI tài liệu đã phát hành toàn công ty, có ô tìm
kiếm theo mã/tên/phòng ban, bấm "👁️ Xem Chi Tiết" mở thẳng đúng modal Chi
Tiết + highlight đúng phiên bản (cùng trải nghiệm với link chia sẻ cũ,
không cần gửi/nhận link nữa). Quyền hạn Xem/Tải vẫn giữ nguyên như mục
"Phát Hành" ở trên — khối này chỉ thêm 1 lối DUYỆT danh sách, không cấp
thêm quyền gì.

**Lọc theo Khối/Ban (10/2026)** — ngay phía trên 6 bảng "1 dòng = 1 phòng
ban" ở trên, có 1 ô "🗂️ Lọc bảng Phòng Ban bên dưới theo Khối/Ban" DÙNG CHUNG
cho cả 6 bảng cùng lúc (Tài Liệu/Văn Bản Trình/Hợp Đồng & Giấy Phép/Phòng
Họp/Đăng Ký Xe/Văn Phòng): chọn 1 Khối/Ban (đã cấu hình ở Quản Lý Danh Mục,
mục 7.2) thì CẢ 6 bảng CHỈ còn hiện đúng các dòng Phòng Ban con đã gán vào
Khối đó, giúp tìm nhanh khi danh sách Phòng Ban dài — **chỉ ẩn/hiện dòng
(CSS), KHÔNG đổi trạng thái tick đã chọn sẵn** của bất kỳ ô nào (ẩn đi rồi
hiện lại vẫn giữ nguyên tick). Để trống bộ lọc = hiện lại toàn bộ như trước,
không đổi hành vi cũ.

Từ 10/2026 (vá lỗi): thêm/đổi tên/xoá 1 Khối/Ban, hoặc sửa danh sách Phòng
Ban con của 1 Khối/Ban, ở khối "🗂️ Khối/Ban" (Quản Lý Danh Mục) sẽ làm mới
NGAY dropdown lọc này + gắn lại đúng Khối/Ban cho từng dòng trong cả 6 bảng
— không cần rời khỏi tab Phân Quyền rồi vào lại mới thấy đúng dữ liệu như
trước.

**Nhóm quyền (`permGroups`)** — thay vì tick tay từng quyền cho từng người,
admin có thể tạo 1 "nhóm phân quyền" mẫu (VD "Nhân viên phòng Kế Toán") gồm 1
bộ quyền cố định, rồi gán nhiều người dùng vào nhóm đó — nhóm đóng vai trò
**overlay cộng thêm**: quyền hiệu lực cuối cùng của 1 người = quyền cá nhân họ
được cấp **HỢP** với quyền của mọi nhóm họ thuộc về (không phải thay thế) —
sửa 1 nhóm là cập nhật quyền cho toàn bộ thành viên nhóm đó cùng lúc, tiện khi
quản lý nhiều người cùng vai trò.

**Gộp nhiều nhóm — khối "0. Quyền Truy Cập Module" (sửa từ đợt rà soát cụm Hệ
Thống/Admin/Cấu Hình)**: 1 người thuộc NHIỀU nhóm thì quyền của các nhóm được
HỢP lại theo từng loại dữ liệu (cờ bật/tắt lấy "có ở bất kỳ nhóm nào là có",
phạm vi phòng ban lấy hợp, mức xác thực người duyệt lấy mức cao nhất) — nhưng
riêng khối 0 trước đây bị lấy **nguyên trạng của nhóm được tick sau cùng**,
nên cùng 1 người có thể mất/được quyền vào module chỉ vì thứ tự tick nhóm khác
đi. Nay khối 0 cũng hợp theo **từng module một**: chỉ cần **một** nhóm mở
module đó là người này vào được; module chỉ bị chặn khi **mọi** nhóm đều chặn.

**Cấp quyền cho 1 nhân viên mới** (quy trình thường dùng):

1. Tạo tài khoản ở **Hệ Thống → Quản Trị → Người Dùng** (điền phòng ban, chức
   danh — 2 trường này còn ảnh hưởng tới chế độ duyệt "Theo vị trí" ở mục
   3.1). Có thể tạo NHIỀU tài khoản cùng lúc rồi lưu 1 lần — xem mục 7.
2. Nếu công ty đã có sẵn 1 nhóm phân quyền phù hợp vai trò của họ → gán vào
   nhóm đó ngay (mục "Nhóm phân quyền" ở form Sửa Người Dùng) — đủ dùng cho đa
   số trường hợp, không cần tick tay.
3. Cần quyền đặc thù riêng ngoài nhóm (VD được thêm quyền "Người duyệt" — mục
   3.2, hoặc quyền quản lý 1 module cụ thể) → mở cây phân quyền cá nhân, tìm
   đúng khối tương ứng (bảng số ở trên), tick thêm.
4. Muốn người này **duyệt được** hồ sơ ở 1 bước cụ thể qua chế độ Theo phòng
   ban/Theo vị trí → nhớ tick quyền **"Người duyệt"** (khối 1) — bước dễ quên
   nhất, xem cảnh báo ở mục 3.2.

### 6.1. Dữ liệu nhạy cảm Nhân Sự — admin KHÔNG tự động có quyền (từ v23.28)

Theo yêu cầu người dùng (10/2026): **Hồ Sơ Nhân Sự**, **Hợp Đồng Lao Động**,
**Lương** là 3 khu vực nhạy cảm nhất hệ thống — từ v23.28, quyền `perms.admin`
(tick "Quản Trị Viên") **không còn tự động mở** 3 khu vực này nữa (trước đây
mọi hàm `canManage*`/`canApprove*` liên quan đều có nhánh `|| perms.admin`).
Phải cấp đúng quyền cụ thể mới quản lý được:

- **Hồ Sơ Nhân Sự**: `hrProfileManage` (toàn quyền), hoặc tách nhỏ
  `hrProfileCreate`/`hrProfileFullView`/`hrProfileEdit` (khối 21, xem mục
  6 ở trên).
- **Hợp Đồng Lao Động**: `hrContractManage` (khối 21).
- **🔓 Toàn Quyền Sửa Hồ Sơ Nhân Sự + Hợp Đồng Lao Động (quyền GỘP, 12/2026,
  theo yêu cầu người dùng)**: `hrProfileContractFullEdit` — bật 1 ô DUY NHẤT
  là tự động có ĐỦ CẢ `hrProfileEdit` LẪN `hrContractManage` cùng lúc, không
  cần tick riêng 2 quyền ở trên — dùng cho tài khoản Nhân Sự cần sửa cả 2
  khu vực mà không muốn cấu hình 2 ô tách rời. Sửa được hầu hết field dữ
  liệu của cả Hồ Sơ (liên hệ, ngân hàng, CCCD, BHXH, mã số thuế, Hình Thức/
  Thời Gian Làm Việc...) lẫn Hợp Đồng (Loại HĐLĐ, ngày hiệu lực/hết hạn,
  lương, phụ cấp...), **TRỪ**: Mã Nhân Viên/Mã Hợp Đồng (khoá cứng, không
  quyền nào sửa được — dùng để đối chiếu xuyên suốt hệ thống) và Trạng Thái
  hồ sơ/hợp đồng + Chức Vụ/Phòng Ban/Cấp Bậc (vẫn phải đi qua đúng nút
  nghiệp vụ riêng — Đổi Trạng Thái/Gán Chức Vụ/Kích Hoạt/Chấm Dứt... — không
  có đường tắt ghi thẳng, giữ nguyên các ràng buộc đã có).
- **Lương**: `hrPayrollManage` (lập/tính) và/hoặc `hrPayrollApprove` (duyệt —
  tách biệt hoàn toàn với lập/tính, đúng nguyên tắc phân quyền kế toán,
  khối 21).

**Lưu ý quan trọng — tài khoản `admin` mặc định**: tài khoản có `username`
đúng là `"admin"` (id=1, xem `defaults.js`) bị **khoá cứng vĩnh viễn** ở CẢ
UI lẫn server (`routes/data.js::prepareUsersForSave()`) — quyền của tài
khoản này LUÔN CHỈ là `{ admin: true }`, không thể gán thêm
`hrProfileManage`/`hrContractManage`/`hrPayrollManage`/`hrPayrollApprove`
(hay bất kỳ quyền nào khác) qua bất kỳ đường nào, kể cả gán Nhóm Phân Quyền —
đây là thiết kế CỐ Ý để luôn còn đúng 1 tài khoản không thể bị khoá nhầm.
**Hệ quả**: tài khoản `admin` sẽ **KHÔNG BAO GIỜ** vào được 3 module trên kể
từ bản này. Nếu cần người thật sự quản lý các module này, hãy tạo/dùng 1 tài
khoản KHÁC (username khác `"admin"`) và cấp đúng quyền cụ thể ở trên —
kể cả tài khoản đó có tick thêm `perms.admin` (VD 1 "admin phụ") vẫn cấp
được bình thường vì không bị khoá cứng như tài khoản `admin` gốc.

**Từ đợt rà soát cụm Hệ Thống/Admin/Cấu Hình**: khoá này nay xét theo **bản
ghi đang lưu trong CSDL** chứ không theo tên đăng nhập client vừa gửi lên —
trước đây chỉ cần đổi `username` của chính tài khoản gốc (VD `admin` →
`quantri`) **trong cùng 1 lượt lưu** kèm quyền rỗng là gỡ được khoá hoàn toàn;
và ngược lại, sau khi tài khoản gốc đổi tên thì bất kỳ ai tự đổi tên mình
thành `admin` cũng được tự động phong toàn quyền. Hệ quả cho người dùng:
**không đổi được tên đăng nhập của tài khoản `admin` gốc nữa** (server tự giữ
lại tên `admin`) — muốn 1 tài khoản quản trị mang tên khác thì tạo tài khoản
riêng và cấp `perms.admin` như trên. Ngoài ra `id` của tài khoản cũng được
kiểm tra **duy nhất** ở server (trước đây chỉ kiểm tra trùng tên đăng nhập),
chặn trường hợp hiếm 2 tài khoản trùng id làm hợp nhất/xoá nhầm lẫn nhau.

**Nhật ký hệ thống (audit log)**: mọi thao tác THAY ĐỔI (không phải xem) ở 3
khu vực trên đều được ghi vào **Hệ Thống → Nhật Ký Hệ Thống** để đối chiếu —
Hồ Sơ Nhân Sự (tạo/sửa/đổi trạng thái/liên kết tài khoản/tái tuyển + log truy
cập lịch sử/báo cáo), Hợp Đồng Lao Động (sửa/kích hoạt/bổ sung/đổi trạng
thái), Lương (cấu hình tỷ lệ/tính lương/điều chỉnh phiếu/nộp-duyệt-từ chối-
chốt-mở lại kỳ/công bố).

### 6.2. Ma Trận Phân Quyền — xuất/nhập Excel hàng loạt (10/2026)

**Hệ Thống → Quản Trị → Phân Quyền**, khối **🧮 Ma Trận Phân Quyền** (ngay
dưới khối Import Excel Người Dùng) — thay vì tick tay từng quyền cho từng
người/nhóm ở cây phân quyền, admin xuất ra 1 file Excel liệt kê **toàn bộ
quyền dạng Có/Không hiện có** thành các cột đặt tên **tiếng Việt đúng như
nhãn checkbox thật** ở cây phân quyền (VD "Hệ Thống & Chung — Quyền Admin
(Trang quản trị)", "Hành Chính > Đăng Ký Xe" cho quyền vào module...), sửa
hàng loạt trên Excel rồi nhập lại để áp dụng cùng lúc cho nhiều người/nhóm —
1 lần thao tác thay vì mở sửa từng người. Quyền nào chưa có nhãn tiếng Việt
tương ứng (quyền hiếm/đã lỗi thời không còn checkbox trong cây quyền) vẫn
xuất được, chỉ hiện dạng kỹ thuật cũ `Q_<tên quyền>` (VD `Q_operationEstimateCreate`)
— import vẫn đọc được cả 2 dạng tên cột (tiếng Việt lẫn `Q_<tên quyền>` kỹ
thuật của các bản cũ hơn), không cần lo file cũ đã tải trước đây không nhập
lại được. **Mỗi khối quyền = 1 sheet riêng trong file** (10/2026) — thay vì
dồn hết ~130 cột vào 1 sheet phẳng cho dễ đọc/dễ sửa (VD sheet "Tài Liệu",
sheet "Hợp Đồng & Giấy Phép", sheet "Nhân Sự"...); quyền chưa có nhãn tiếng
Việt gom chung vào 1 sheet "Khác (chưa có nhãn)".

- **Cột ma trận sinh ĐỘNG theo dữ liệu thật** (không phải danh sách quyền
  hard-code) — quyền mới thêm vào hệ thống sau này tự động xuất hiện thành
  cột mới ở lần xuất kế tiếp, không cần cập nhật gì thêm ở PHẦN CỘT NÀO ĐƯỢC
  XUẤT (chỉ riêng NHÃN TIẾNG VIỆT của quyền mới cần bổ sung thủ công 1 dòng
  vào bảng ánh xạ tĩnh trong code — không có thì tạm hiện dạng `Q_<tên>` như
  trên, không mất chức năng). Chỉ quyền dạng boolean (bật/tắt) mới thành
  cột; quyền theo **phạm vi phòng ban cụ thể** (VD danh sách phòng ban của
  `docDownload`) hoặc **không phải boolean** (VD `approverAuthLevel` là mức
  xác thực NONE/PASSWORD/PIN/WEBAUTHN) **không** vào ma trận — vẫn phải sửa
  tay ở cây phân quyền như trước; riêng phần "Toàn Bộ Phòng Ban" (`all`) của
  quyền phạm vi vẫn xuất được (VD cột "Tài Liệu — Tải Tài Liệu" ứng với
  `docDownload.all`).
- **2 file Excel RIÊNG** — "Xuất Excel Người Dùng" (1 dòng = 1 tài khoản) và
  "Xuất Excel Nhóm Phân Quyền" (1 dòng = 1 nhóm) — 2 khái niệm khác nhau,
  không gộp vào 1 file dù máy chủ đã đọc được nhiều sheet trong CÙNG 1 file
  (từng chỉ đọc sheet đầu tiên, đã nâng cấp đọc hết mọi sheet để hỗ trợ tách
  1 sheet/khối quyền ở trên). Cột Username/TenNhom lặp lại ở MỌI sheet để mở
  riêng sheet nào cũng biết đang sửa quyền của ai — hệ thống tự GỘP lại
  thành đúng 1 người/nhóm khi nhập lại, không cần sửa cùng lúc cả file. Chỉ
  báo lỗi "trùng dòng" khi CÙNG 1 Username/TenNhom xuất hiện từ 2 DÒNG trở
  lên TRONG CHÍNH 1 SHEET (VD dán nhầm trùng dòng) — xuất hiện ở nhiều sheet
  khác nhau là bình thường, không bị coi là lỗi.
- **Cột `NhomPhanQuyen`** (chỉ ở file Người Dùng) — đổi danh sách nhóm phân
  quyền của 1 người (nhiều nhóm cách nhau bằng dấu `;`); đổi nhóm qua cột
  này sẽ **tự động kéo theo đúng quyền nền của nhóm mới** (hợp nhất theo
  đúng công thức `mergeGroupsBasePerms()` đang dùng ở màn Sửa Người Dùng),
  không chỉ áp thẳng các cột `Q_` cũ trong file — tránh trường hợp gán nhóm
  mới qua Excel nhưng quên tick đủ mọi quyền nhóm đó cấp.
- **Cột `BaoCao_MucBoSung`** (cả 2 file) — danh sách các tab Báo Cáo được mở
  THÊM ngoài quyền vận hành thông thường (`reportExtraKeys`), cách nhau bằng
  dấu `;`. Từ đợt này, **Nhóm Phân Quyền cũng mang được `reportExtraKeys`
  riêng** (mở thêm tab Báo Cáo cho MỌI thành viên nhóm cùng lúc, không chỉ
  gán được từng người một như trước) — quyền xem Báo Cáo hiệu lực của 1
  người = hợp của `reportExtraKeys` cá nhân **và** `reportExtraKeys` của mọi
  nhóm họ thuộc (`getEffectiveReportExtraKeys()`), đúng yêu cầu tách quyền
  xem Báo Cáo theo TỪNG module con (mỗi tab trong `REPORT_NAV_TREE` là 1
  khoá riêng biệt, xem mục 5).
- **🏷️ Tự Động Thêm Thành Viên Theo Chức Danh (11/2026, theo yêu cầu TRỰC
  TIẾP của người dùng — "phân quyền theo chức danh, gom tất cả Trưởng Phòng/
  Giám Đốc/Phó Giám Đốc/Tổng Giám Đốc/Giám Đốc Siêu Thị mà không phải gắn tay
  từng người")**: mỗi Nhóm Phân Quyền giờ có thêm 1 khối chọn **"Chức Danh"**
  (field `jobTitles[]`, màn Sửa/Tạo Nhóm — picker tìm-kiếm-gõ-chọn-nhiều,
  nguồn là TOÀN BỘ chức danh của mọi Vị Trí Làm Việc HO/Siêu Thị/tự thêm,
  khử trùng lặp) — **ĐỘC LẬP HOÀN TOÀN** với khối "👥 Thành Viên Nhóm" gán
  tay đã có từ trước (1 người có thể vào nhóm qua CẢ 2 cách cùng lúc, không
  loại trừ nhau). Chọn 1-nhiều chức danh ở đây: **MỌI tài khoản** đang giữ
  ĐÚNG chức danh đó (jobTitle chính HOẶC bất kỳ "Vị Trí Kiêm Nhiệm") sẽ TỰ
  ĐỘNG nhận quyền nền của nhóm — kể cả người **sau này** mới được gán/đổi
  sang đúng chức danh đó (qua "Gán Chức Vụ"/Nhập Excel Gán Chức Vụ hàng loạt,
  hoặc sửa tay ở màn Người Dùng), không cần admin quay lại tick thêm tay —
  và tự động MẤT quyền ngay khi không còn giữ đúng chức danh đó nữa (đổi
  chức vụ khác, hoặc admin gỡ chức danh khỏi tiêu chí nhóm). Server luôn tự
  tính lại quyền hiệu lực tại mọi điểm ghi liên quan (lưu Người Dùng/Nhóm
  Phân Quyền/Gán Chức Vụ) — không có cách nào để quyền "theo chức danh" bị
  lệch khỏi dữ liệu thật. Màn Nhóm Phân Quyền cũng hiện kèm số người khớp
  tự động (🏷️) bên cạnh tổng số thành viên, để admin biết ngay tiêu chí chức
  danh đang áp dụng cho bao nhiêu người mà không cần dò tay. **Không ảnh
  hưởng** tới cách tính quyền của người ĐÃ gán tay (groupIds) — hành vi đó
  giữ nguyên 100% như trước.
- **Nhập lại**: chọn đúng file (Người Dùng/Nhóm Phân Quyền tương ứng nút đã
  bấm), hệ thống hiện bảng xem trước — chỉ liệt kê dòng THỰC SỰ có thay đổi
  so với dữ liệu hiện tại; dòng không tìm thấy username/tên nhóm hoặc trùng
  lặp trong file bị báo rõ và không tick được. Bỏ tick dòng nào không muốn
  áp dụng, bấm **"✅ Xác Nhận Áp Dụng"** — quyền có hiệu lực ngay từ lượt
  tải lại trang/đăng nhập sau của người đó.
- **Cảnh báo ô giá trị lạ (9/2026, rà soát theo yêu cầu người dùng)** — mỗi
  ô quyền chỉ nhận đúng "Y"/"N" (hoặc "TRUE"/"FALSE" từ file cũ), để trống
  hiểu là "N". Nếu gõ nhầm giá trị khác (VD "Có", "x", "yes"...), hệ thống
  vẫn xử lý AN TOÀN như "N" (không tự bật nhầm quyền) nhưng **hiện rõ cảnh
  báo "⚠️ N ô giá trị lạ" ngay ở bảng xem trước** và **KHÔNG tự tick sẵn**
  dòng đó — bắt buộc admin phải đọc kỹ rồi tự quyết định tick áp dụng, tránh
  trường hợp trước đây bị âm thầm quy thành "N" mà không hay biết.
- **Sửa quyền 1 Nhóm Phân Quyền qua ma trận cũng cascade ngay** cho mọi
  thành viên hiện có của nhóm đó (giống hệt khi sửa tay ở khối "🗂️ Nhóm
  Phân Quyền"), giữ nguyên phần quyền tuỳ chỉnh riêng từng người.
- **Tài khoản `admin` gốc luôn bị bỏ qua** khi áp dụng ma trận Người Dùng —
  không ai đổi được quyền tài khoản này qua đường này (khớp quy tắc khoá
  cứng ở mục 6.1).

Không cần chuẩn bị file mẫu riêng — luôn **xuất trước rồi sửa trên chính
file vừa xuất** (đã có sẵn đúng cột/định dạng hệ thống nhận diện được).

**Sửa Nhanh Trên Web — tick trực tiếp, không cần Excel**: nút "🖊️ Sửa Nhanh
Trên Web" (ngay cạnh 4 nút Xuất/Nhập Excel ở trên) mở 1 bảng tick trực tiếp
— chọn "Người Dùng"/"Nhóm Phân Quyền" + 1 "Khối quyền" để bảng đủ gọn hiện
hết trên 1 màn hình, tick/bỏ tick từng ô rồi bấm "💾 Lưu Thay Đổi". **Ô chọn
người/nhóm (từ v24.63, theo phản ánh người dùng "chuyển thành dropdown +
searchable + multi choice ... phân quyền ma trận thay vì từng người một")**:
không chọn ai = bảng hiện TẤT CẢ người dùng/nhóm; gõ tìm rồi chọn vài người/
nhóm cụ thể (hiện dạng chip, bấm "×" để bỏ) = bảng chỉ còn đúng những người
đó, dễ sửa quyền hàng loạt cho 1 nhóm nhỏ thay vì cuộn tìm cả danh sách.
Đổi "Khối quyền" vẫn giữ nguyên lựa chọn đang có; đổi "Người Dùng" ⇄ "Nhóm
Phân Quyền" sẽ xoá lựa chọn (2 danh sách khác nhau). **Nút "✓/✗ tất cả" ở
đầu mỗi cột quyền** — bật/tắt đúng quyền đó cho TOÀN BỘ người đang hiện
trong bảng chỉ bằng 1 click (vẫn phải bấm "💾 Lưu Thay Đổi" sau đó mới ghi
thật xuống hệ thống). Tài khoản `admin` gốc không nằm trong ô chọn và ô
tick của tài khoản này luôn bị khoá (không sửa được qua đây).

**Khối "Nhóm Phân Quyền (Thành Viên)" (từ 11/2026)**: ở chế độ "Người
Dùng", chọn "Khối quyền" = "Nhóm Phân Quyền (Thành Viên)" (luôn đứng ĐẦU
danh sách khi đã có ít nhất 1 Nhóm Phân Quyền) — mỗi cột lúc này là 1 Nhóm
Phân Quyền ĐÃ TẠO (không phải 1 quyền bật/tắt thường), tick/bỏ tick = thêm/
gỡ người đó khỏi đúng nhóm, quyền nền của nhóm được áp dụng NGAY sau khi
bấm "💾 Lưu Thay Đổi" — dùng cho việc gán nhiều người vào nhóm vừa tạo mà
không cần mở form Sửa Người Dùng từng người. Cùng cơ chế này cũng hoạt
động qua Excel: "📤 Xuất Excel Người Dùng" có thêm 1 sheet riêng cùng tên,
mỗi Nhóm Phân Quyền 1 cột Y/N (tiền tố `Nhóm: `) — tick hàng loạt trên
Excel rồi "📥 Import Người Dùng" lại để áp dụng cho nhiều người cùng lúc.

**Gán/Gỡ Nhóm Phân Quyền hàng loạt — ô tìm-kiếm-gõ-chọn-nhiều-người (từ
v24.59)**: ngay dưới khối "Sửa Nhanh Trên Web" ở cùng tab, có 1 ô riêng để
chọn NHIỀU người dùng rồi gán/gỡ 1 Nhóm Phân Quyền cho tất cả cùng lúc —
phù hợp khi chỉ cần đổi nhóm hàng loạt, không cần sửa cả bảng ma trận
Excel. Gõ tên/username/phòng ban vào ô tìm kiếm để tìm và chọn từng người
(hiện dạng chip, bấm "×" trên chip để bỏ chọn), chọn được **bất kỳ ai
trong toàn bộ danh sách người dùng**, không phụ thuộc trang/bộ lọc đang
xem ở bảng Người Dùng bên dưới (đổi trang/gõ lọc lại bảng không còn làm
mất lựa chọn đang có — khác bản cũ dùng tick checkbox từng dòng trong bảng
phân trang). Chọn xong, chọn 1 Nhóm Phân Quyền ở ô bên cạnh rồi bấm "➕ Gán
Vào Nhóm"/"➖ Gỡ Khỏi Nhóm". Tài khoản `admin` gốc không nằm trong danh
sách chọn được (giữ nguyên quy tắc khoá cứng ở mục 6.1).

**Dán nhiều Mã Nhân Viên/Username để thêm hàng loạt (từ 11/2026)**: mọi ô
tìm-kiếm-gõ-chọn-nhiều-người trong hệ thống (khối "👥 Thành Viên Nhóm" của
Nhóm Phân Quyền, ô "Gán/Gỡ Nhóm Phân Quyền hàng loạt" ở trên, các khối chọn
Nhóm Phê Duyệt...) hỗ trợ **dán thẳng 1 danh sách Mã Nhân Viên hoặc Username**
copy từ Excel/chat vào ô tìm kiếm — hệ thống tự tách từng dòng (hoặc cách
nhau bằng dấu phẩy/chấm phẩy/dấu cách) và tự thêm hàng loạt người khớp được
vào danh sách đã chọn, không cần tìm-chọn từng người. Dòng chữ ngay dưới ô
tìm kiếm báo rõ số người đã thêm và liệt kê mã nào không tìm thấy (sai mã,
đã nghỉ việc, hoặc không thuộc nhóm ứng viên hợp lệ của đúng ô đó). Dán 1
tên người bình thường (có khoảng trắng, VD "Nguyễn Văn An") vẫn chỉ lọc gợi
ý như trước, không bị hiểu nhầm thành nhiều mã. **Lưu ý quyền hạn**: tra theo
Username luôn hoạt động; tra theo **Mã Nhân Viên** cần tài khoản đang dùng có
quyền xem Hồ Sơ Nhân Sự (Quản Lý/Toàn Quyền Xem Hồ Sơ hoặc Quản Lý Hợp Đồng)
— tài khoản admin thường không tự động có quyền này, nếu thiếu thì dán Mã
Nhân Viên sẽ báo "Không tìm thấy" (dán Username vẫn bình thường).

### 6.3. 7 quyền "Xem Báo Cáo" riêng theo module (10/2026)

Theo yêu cầu người dùng, tiếp nối đợt Checklist ở mục 6.2: rà soát toàn hệ
thống xem tab **"📊 Báo Cáo"** nào (bên trong TỪNG module, KHÁC hẳn module
**"Báo Cáo"** tổng hợp riêng ở mục 5) chưa có checkbox phân quyền CHỈ-XEM
riêng — phát hiện 2 tab (Vận Hành > Đơn Hàng, Vận Hành > QLDA/Siêu Thị) chưa
có gate hiển thị nào, 5 tab khác (Đăng Ký Xe, Phòng Họp, Ngân Sách, Văn Phòng
Phẩm, Nhân Sự) đang "mượn tạm" quyền quản lý/duyệt hiện có. Thêm **7 quyền
phẳng mới**, mỗi quyền là bypass **CỘNG THÊM** cho ĐÚNG 1 tab Báo Cáo — KHÔNG
thay thế/làm yếu bất kỳ quyền hiện có nào (ai đã xem được vẫn xem được y hệt
trước, quyền mới chỉ mở thêm 1 lối vào cho người CHƯA có quyền quản lý/duyệt
nào mà chỉ cần xem số liệu tổng hợp):

- **`operationOrderReportView`** (khối 22. Vận Hành) — tab Báo Cáo trong
  "📦 Đơn Hàng".
- **`operationStoreReportView`** (khối 22. Vận Hành) — tab Báo Cáo trong
  "🏬 QLDA/Siêu Thị", dùng CHUNG cho cả 2 sub-tab Mở Mới lẫn Sửa Chữa.
- **`carReportView`** (khối 6. Đăng Ký Xe) — tab Báo Cáo toàn công ty, KHÔNG
  kèm quyền xem danh sách phiếu đăng ký (`carView` — đã bỏ hẳn từ 10/2026,
  xem "Việc D mở rộng" ở mục 3.0, nay là `deptViewScopeConfig.car`).
- **`meetingReportView`** (khối 5. Phòng Họp) — tab Báo Cáo toàn công ty,
  KHÔNG kèm quyền Phê duyệt/Hủy lịch họp.
- **`budgetReportView`** (khối 18. Ngân Sách) — quyền THỨ 4 (cùng cấp
  `budgetCreate`/`budgetManage`/`budgetAggregate`), CHỈ mở tab Báo Cáo, KHÔNG
  kèm quyền quản lý/tổng hợp/tạo — cũng tự đủ để **vào được module** (không
  cần thêm quyền nào khác trong 3 quyền cũ).
- **`vppReportView`** (khối 12. Văn Phòng Phẩm) — tab Báo Cáo, TÁCH RIÊNG
  khỏi tab "🗓️ Kỳ" (trước đây 2 tab dùng chung 1 điều kiện "Quản lý").
- **`hrReportView`** (khối 21. Nhân Sự) — mục 4.5.5 Báo Cáo Nhân Sự, trước
  đây PHẢI có ĐỒNG THỜI "Quản Lý Hồ Sơ Nhân Sự" VÀ "Quản Lý Hợp Đồng Lao
  Động" mới xem được (mục 6.1) — quyền mới là lối vào THỨ 2 độc lập, hoàn
  toàn không làm yếu combo cũ (dữ liệu Nhân Sự vẫn cần cấp riêng qua tick
  tường minh, không đổi nguyên tắc ở mục 6.1).

**Deploy-impact**: cả 7 quyền mặc định `false` cho MỌI tài khoản hiện có —
không ai bị mất quyền xem báo cáo đang có (quyền quản lý/duyệt cũ vẫn hoạt
động y hệt trước), chỉ là chưa ai TỰ ĐỘNG có quyền mới này, cần admin tick
thêm nếu muốn giao vai trò "chỉ xem báo cáo" cho ai đó.

---

## 5i. Đợt cập nhật 10/2026: Kế Hoạch Đào Tạo — Giảng Viên/Ghi Nhận Thực Tế + Dashboard chia 2 phần + Chương Trình gán tay

Theo yêu cầu BP Đào Tạo (file requirements gửi test), 4 thay đổi trong module
**🏫 Đào Tạo** (Truyền Thông Nội Bộ):

**Danh Sách Kế Hoạch Đào Tạo — cột "Đơn Vị" đổi thành "Giảng Viên Đào Tạo"**
- Thêm 1 field mới **Giảng Viên Đào Tạo** (nhập tay tự do, không bắt buộc
  gắn tài khoản hệ thống — khác `instructor`/`instructorUsername` của Lớp
  Học) vào form Lập/Sửa Kế Hoạch. Cột đầu của bảng Danh Sách Kế Hoạch Đào
  Tạo nay hiện tên giảng viên này thay vì Đơn Vị — Đơn Vị đã chọn lúc lập kế
  hoạch (`targetDept`) KHÔNG mất, chỉ lùi xuống hiện như 1 dòng ghi chú phụ
  nhỏ bên dưới tên giảng viên (vẫn dùng để lọc Theo Dõi Thực Hiện/Dashboard
  như cũ).

**Theo Dõi Thực Hiện & Dashboard — khối "📝 Ghi Nhận Thực Tế" + đổi "Theo Đơn Vị" thành "Theo Giảng Viên"**
- Mỗi dòng Kế Hoạch Đào Tạo (Sửa) nay có thêm khối **"📝 Ghi Nhận Thực Tế"**
  (6 field, toàn bộ tuỳ chọn, điền SAU khi đã tổ chức xong): **Giảng Viên
  Đào Tạo**, **Chức Danh**, **Ngày Tổ Chức Đào Tạo** (xem 5j — từ 11/2026 đổi
  thành khoảng Từ ngày - Đến ngày kèm giờ, không còn 1 mốc ngày đơn), **Thời
  Gian Đào Tạo** (văn bản tự do, VD "3 giờ"/"1 buổi"), **Số Lượng Tham Gia Thực Tế**,
  **Đánh Giá Giảng Viên** (điểm, thang 0-10, server tự chặn trần nếu lỡ
  nhập quá 10). 6 field này THUẦN ghi chú thủ công — KHÔNG đụng tới
  `actualClasses`/`actualTrainees`/`actualHours` vẫn tính SỐNG từ Lớp Học/
  Đăng Ký như trước.
- Khối breakdown **"Theo Đơn Vị"** cũ ở phần Theo Dõi Thực Hiện đổi thành
  **"Theo Giảng Viên / Chức Danh / Đơn Vị"** — nhóm theo đúng 3 field trên,
  kèm 2 cột cộng dồn riêng: **SL Tham Gia Thực Tế** (tổng) và **Điểm Đánh
  Giá Giảng Viên** (trung bình, bỏ qua các dòng chưa chấm điểm).

**Dashboard — chia 2 phần: Theo Kế Hoạch Tháng + Tổng Hợp Năm**
- Tab **📊 Dashboard** (đầu thanh LMS Đào Tạo) nay tách thành 2 khối: **"📅
  Theo Kế Hoạch Tháng"** (đổi được ô Tháng, tái dùng đúng số liệu Theo Dõi
  Thực Hiện của tab Kế Hoạch Đào Tạo — Số Lớp/CBNV Được Đào Tạo/Tỷ Lệ Hoàn
  Thành Thực Tế/Kế Hoạch) và **"📈 Tổng Hợp Năm"** (đổi được ô Năm — 5 chỉ số
  tổng quan + 🏆 Top Điểm Cao Nhất cũ, nay CHỈ tính các lớp có Thời Gian Bắt
  Đầu rơi vào đúng năm đang chọn, không còn gộp mọi năm như trước).

**Chương Trình Đào Tạo — bỏ tự liên kết từ Excel, gán tay + xem tài liệu nhanh**
- Bỏ HẲN checkbox **"☑ Tự động thêm vào danh mục Chương Trình Đào Tạo nếu
  tên chưa có"** từng có ở màn Nhập Kế Hoạch Từ Excel — dòng nào gõ tên
  Chương Trình không khớp danh mục có sẵn thì liên kết Chương Trình để
  trống, KHÔNG còn tự tạo thêm Chương Trình mới nữa. BP Đào Tạo tự tạo
  Chương Trình THỦ CÔNG ở tab **🎓 Chương Trình** trước, rồi tự chọn gán vào
  ô "Chương Trình (tuỳ chọn)" của từng dòng Kế Hoạch Đào Tạo (cơ chế gán tay
  này đã có sẵn từ trước, không đổi gì).
- Mỗi thẻ Chương Trình nay có thêm nút **"📄 Xem Tài Liệu (n)"** (chỉ hiện
  khi đã có ≥1 tài liệu gắn đúng Chương Trình đó) — bấm vào mở modal liệt kê
  nhanh các tài liệu đã gắn (dùng lại field `trainingDocuments.courseId` đã
  có sẵn), không cần sang hẳn tab Kho Tài Liệu rồi tự lọc theo Chương Trình.

**Deploy-impact**: không có thay đổi `schema.sql`/biến môi trường/dependency
nào — 6 field "Ghi Nhận Thực Tế" lưu trực tiếp trong bản ghi `trainingPlans`
JSON đã có sẵn (cùng cơ chế lưu trữ `plannedClasses`/`targetDept`...), không
cần migrate dữ liệu cũ (các dòng kế hoạch đã lập trước đây tự hiện field
trống, điền thêm lúc nào cũng được).

## 5j. Đợt cập nhật 11/2026: Tháng/Năm dạng chọn, Ngày Tổ Chức có khoảng+giờ, Loại Đào Tạo lọc Chương Trình, giới hạn giờ làm Test

Theo yêu cầu người dùng (3 ảnh màn hình gửi kèm), 3 thay đổi trong module
**🏫 Đào Tạo**:

**Lập/Sửa Kế Hoạch — ô "Tháng" quay lại dạng chọn Tháng/Năm riêng**
- Ô **Tháng** của form Lập/Sửa Kế Hoạch Đào Tạo (và ô lọc **Tháng** ở
  Dashboard "📅 Theo Kế Hoạch Tháng") dùng lại 2 ô `<select>` riêng — **Tháng
  (1-12)** + **Năm** — thay cho input ngày đầy đủ. KHÔNG dùng input
  `type="month"` gốc của trình duyệt (đã xác nhận hiển thị/thao tác không ổn
  định trên nhiều trình duyệt/thiết bị, cùng lý do đã bỏ `<datalist>` — xem
  mục tương ứng ở `CLAUDE.md`) — đây là 1 cặp `<select>` JS tự dựng, hành vi
  giống nhau trên mọi trình duyệt.

**Ghi Nhận Thực Tế — "Ngày Tổ Chức Đào Tạo" đổi thành khoảng Từ ngày - Đến ngày, có giờ**
- Field **Ngày Tổ Chức Đào Tạo** trong khối "📝 Ghi Nhận Thực Tế" (xem 5i)
  tách thành 2 ô **Từ ngày - giờ** / **Đến ngày - giờ** (`datetime-local`)
  thay cho 1 ô ngày đơn — phục vụ các lớp tổ chức nhiều ngày hoặc cần ghi rõ
  giờ bắt đầu/kết thúc thực tế. Dữ liệu cũ đã lưu theo field ngày đơn
  (`actualTrainingDate`) KHÔNG bị mất/migrate — các dòng kế hoạch đã có ngày
  tổ chức từ trước 11/2026 vẫn tự hiện lại đúng giá trị cũ ở phần hiển thị
  (không cho sửa tiếp theo field cũ, phải điền lại theo khoảng mới nếu cần
  cập nhật).

**Lập Kế Hoạch — thêm "Loại Đào Tạo", lọc "Chương Trình" theo đúng loại đã chọn**
- Thêm field mới **Loại Đào Tạo** (dùng chung danh mục `trainingCategories`
  đã có sẵn cho Ngân Hàng Câu Hỏi/Chương Trình — không tạo danh mục riêng)
  vào form Lập/Sửa Kế Hoạch, đặt ngay trước ô **Chương Trình**. Chọn Loại
  Đào Tạo nào thì ô Chương Trình CHỈ hiện các Chương Trình cùng loại đó
  (field `category` sẵn có trên mỗi Chương Trình); chưa chọn Loại Đào Tạo
  thì Chương Trình hiện đầy đủ như trước (không bắt buộc, không phá hành vi
  cũ của các kế hoạch đã lập không có Loại Đào Tạo).

**Ngân Hàng Câu Hỏi — đặt giới hạn TỔNG thời gian làm bài, tự đếm ngược**
- Thêm field tuỳ chọn **"Thời Gian Làm Bài (phút, tuỳ chọn)"** khi Tạo/Sửa
  bài test (Ngân Hàng Câu Hỏi). Để trống = không giới hạn (hành vi giống hệt
  trước đây). Đặt số phút thì khi học viên bấm "Vào Làm Bài Test", màn làm
  bài hiện thêm 1 đồng hồ đếm ngược TỔNG (định dạng mm:ss, tách biệt với
  đồng hồ đếm-ngược-theo-từng-câu `testSecondsPerQuestion` đã có sẵn ở cấp
  Lớp Học — 2 cơ chế CỘNG THÊM nhau, không thay thế) — hết giờ TỔNG thì hệ
  thống tự nộp bài ngay (giống hành vi hết giờ theo câu đã có).

**Deploy-impact**: không có thay đổi `schema.sql`/biến môi trường/dependency
nào — `category` (Kế Hoạch Đào Tạo) và `timeLimitMinutes` (bài Test) lưu
trực tiếp trong bản ghi JSON đã có sẵn, không cần migrate dữ liệu cũ.

---

## 5k. Đợt cập nhật 11/2026: Báo Cáo Đào Tạo Tổng Hợp (5 sheet, theo mẫu Excel BP Đào Tạo)

Theo yêu cầu BP Đào Tạo: cần 1 báo cáo Excel đúng format file mẫu đang dùng
thủ công hàng tháng/năm, thay vì tự tổng hợp tay từ nhiều nguồn. Thêm khối
**"📑 Báo Cáo Đào Tạo Tổng Hợp (Theo Năm)"** ở cuối tab **📋 Kế Hoạch Đào
Tạo** (Đào Tạo > Kế Hoạch Đào Tạo) — chọn Năm → bấm **"📑 Xuất Báo Cáo Đào
Tạo (5 Sheet)"** → tải về 1 file `.xlsx` gồm đúng 5 sheet theo thứ tự:

1. **Data chi tiết** — 1 dòng/Lớp Học năm đã chọn: Tên Lớp, Bắt Đầu/Kết
   Thúc, Ngày/Tháng Tổ Chức, Thời Lượng, Đối Tượng Tham Gia, Giảng Viên, SL
   Dự Kiến/Tham Gia/Đạt, Tỉ Lệ Tham Gia/Đạt, Hình Thức Đánh Giá.
2. **Báo cáo** — gộp Data chi tiết theo (Tên Lớp + Tháng).
3. **Báo cáo Tân binh** — **khác hẳn file mẫu gốc (tính theo tuần/lớp)**:
   đổi sang tính theo **NGƯỜI/giai đoạn**, 1 dòng/nhân viên mới (từ **🆕 Đào
   Tạo Tân Binh**) với trạng thái Giai Đoạn 1/2/3 + ngày xác nhận/đánh giá +
   chứng chỉ, kèm dòng thống kê tổng cuối sheet. Đây là quyết định nghiệp vụ
   đã xác nhận với người dùng — hệ thống chưa mô hình hoá khái niệm "tuần/
   giai đoạn gắn với lớp học" như file mẫu gốc, map sang đơn vị NGƯỜI đã có
   sẵn (Lộ Trình Tân Binh) thay vì xây mới.
4. **Báo cáo tổng hợp** — theo THÁNG (12 dòng + dòng Tổng Năm): Số Lớp Dự
   Kiến Theo Kế Hoạch (lấy tổng `trainingPlans.plannedClasses` tháng đó),
   Tổng Số Lớp/Giờ Thực Hiện, SL Dự Kiến/Tham Gia/Đạt (2 biến thể — có và
   không tính lớp "Tân Binh", nhận diện qua `category` chứa "Tân binh"), Tỉ
   Lệ Tham Gia/Đạt Trung Bình, Tỉ Lệ Hoàn Thành Mục Tiêu.
5. **Báo cáo Giảng viên nội bộ** — nguồn **Kế Hoạch Đào Tạo** (khối "Ghi
   Nhận Thực Tế" đã có từ Đợt 5i), gộp theo (Giảng Viên + Tháng): Thời Lượng
   Đào Tạo, Ngày Tổ Chức, Điểm Đánh Giá, Số Lượng Học Viên.

**Field mới "Đối Tượng Tham Gia"** — thêm vào form Tạo/Sửa **Lớp Học**
(tuỳ chọn, VD "CBNV mới"), chỉ phục vụ hiển thị đúng cột "Đối Tượng" ở báo
cáo trên, không ảnh hưởng quyền đăng ký/Danh Sách Được Mời.

**Khác với báo cáo cũ**: tính năng này **RIÊNG**, không thay thế khối
"🎯 Theo Dõi Thực Hiện & Dashboard" hay nút "📊 Xuất Excel" (1 sheet) đã có ở
ngay phía trên cùng tab — báo cáo cũ đọc nguồn `trainingPlans` (kế hoạch),
báo cáo mới đọc trực tiếp `trainingClasses`/`trainingRegistrations` (LMS
thật) cho 4/5 sheet.

**Deploy-impact**: không có thay đổi `schema.sql`/biến môi trường/dependency
nào — `participantGroup` (Lớp Học) lưu trực tiếp trong bản ghi JSON đã có
sẵn, không cần migrate dữ liệu cũ; 5 sheet tính hoàn toàn từ dữ liệu đang có,
không thêm collection mới.

---

## 7. Hệ Thống / Quản Trị

Nhóm màn cấu hình **chỉ admin dùng** — không phải "module nghiệp vụ" theo
nghĩa có luồng tạo/duyệt hồ sơ riêng, mà là nơi cấu hình mọi module ở mục 4-6.
Từ v23.63, mỗi mục ở đây đều có thêm bản tóm tắt trực quan (sơ đồ quy trình +
hướng dẫn click-by-click) ở tab **⚙️ Hệ Thống** trong **📘 Hướng Dẫn** (xem mục
2.5) — mục dưới đây vẫn là nguồn tham khảo đầy đủ và chi tiết nhất.

### 7.1. Quy Trình & Phê Duyệt

Xem đầy đủ ở mục 3 — đây chỉ là đường dẫn màn hình
(**Hệ Thống → 🔄 Quy Trình & Phê Duyệt**), cấu hình người duyệt cho từng bước
của hơn 15 module dùng chung engine phê duyệt.

### 7.1b. Audit Quy Trình — quét lỗ hổng "chưa gắn người duyệt" (từ v29.57, dời vị trí ở v29.60)

Theo yêu cầu người dùng ("hệ thống đã go live rồi, cần kiểm soát chặt chẽ —
nếu 1 nhân viên nghỉ bị disable thì quy trình mất người duyệt mà không biết
trước"): khối **"🔍 Audit Quy Trình"** nằm ở **Hệ Thống → ⚙️ Quản Trị**
(nút riêng ở thanh tab con, từ v29.60 — cạnh "🔍 Audit Người Dùng"/"🔍 Audit
Hệ Thống" ở mục 7.1c ngay dưới, cả 3 audit gom về 1 chỗ cho đồng bộ; trước
đó nằm ở đầu tab "🔄 Quy Trình & Phê Duyệt").

- **Cách quét**: bấm **"🔄 Quét Ngay"** để quét thật ngay lúc đó. Engine dùng
  lại ĐÚNG hàm `findMissingApproverStep()` — hàm thật hệ thống dùng để chặn
  gửi hồ sơ vào quy trình không có người duyệt — không tự suy luận riêng,
  nên kết quả khớp 100% với hành vi thật (tổ hợp nào audit báo "sạch" thì
  gửi hồ sơ thật chắc chắn không bị chặn).
- **2 mức độ**: **CRITICAL** (đỏ) = bước/Nhóm Phê Duyệt BẮT BUỘC (khoá cứng ở
  Cấp) đang không còn người duyệt active nào — hồ sơ mới KHÔNG gửi được, cần
  xử lý ngay. **WARNING** (vàng) = bước/Nhóm chỉ tuỳ chọn hiển thị (không
  khoá cứng), không chặn gửi hồ sơ nhưng nên rà soát.
- **Phạm vi quét (phase 1, 11/2026)**: 11 module dùng chung approval-engine
  (Tài Liệu, Văn Bản Trình, Đăng Ký Xe, VP Mua Bán/Sửa Chữa, VPP, Hợp Đồng x2,
  Phê Duyệt Giá Bán Lẻ/Bán Buôn, Vận Hành Đặt Hàng Siêu Thị/HO, Thanh Toán,
  Ngân Sách) + Nhóm Phê Duyệt Trình/HĐ + 10 cặp Nhóm Phê Duyệt Cuối.
  **KHÔNG bao gồm**: luồng Nhân Sự/Nghỉ Phép/Đào Tạo/Phòng Họp (chưa dùng
  engine này) và `budgetApprovedDeptWorkflows` (phòng ban chưa cấu hình ở đây
  là THIẾT KẾ có chủ đích — người có quyền `budgetManage` xử lý thay, không
  phải lỗ hổng). Quy Trình Hỗn Hợp Bán Buôn còn có chiều lọc "Ngành Hàng" —
  audit chỉ quét quy tắc KHÔNG giới hạn Ngành Hàng để tránh nổ tổ hợp, nên có
  thể bỏ sót lỗ hổng ở 1 quy tắc giới hạn riêng 1 Ngành Hàng cụ thể.
- **LỖI ĐÃ VÁ (12/2026, theo phản ánh người dùng "không có đưa phòng X vào
  quy trình Đăng Ký Xe nhưng Audit vẫn báo thiếu người duyệt")**: trước đây
  audit quét TOÀN BỘ danh mục phòng ban công ty cho mọi quy trình trong
  phạm vi trên, kể cả khi admin đã dùng **"Đơn Vị Tham Gia Quy Trình"**
  (Hệ Thống → Cấu Hình Nghiệp Vụ) để chủ động thu hẹp phòng ban nào thật sự
  dùng đúng quy trình đó — phòng ban bị loại khỏi quy trình CÓ CHỦ Ý vẫn bị
  báo NGHIÊM TRỌNG y như phòng ban bị quên cấu hình. Nay audit đọc đúng
  phạm vi "Đơn Vị Tham Gia Quy Trình" (module nào đã được 1 nhóm claim thì
  chỉ quét đúng phòng ban của nhóm đó) — module nào CHƯA dùng tính năng thu
  hẹp này vẫn quét toàn bộ phòng ban như trước (không đổi hành vi).
- **3 kênh cảnh báo** (đúng yêu cầu "tự scan hoặc đặt lịch scan + email hoặc
  cảnh báo màn hình"):
  1. Quét tay ngay trên màn này (trên).
  2. **Thẻ Dashboard** — mọi admin tự thấy thẻ "⚠️ Quy trình có lỗ hổng
     duyệt" kèm số lượng nếu lần quét gần nhất (của bất kỳ admin nào) còn lỗ
     hổng; bấm thẳng vào thẻ để nhảy tới đúng màn Audit này.
  3. **Email tự động hằng ngày** — tick **"📧 Tự động quét hằng ngày + gửi
     email khi có thay đổi"** ngay trên khối Audit. Hệ thống tự quét 1
     lần/ngày, CHỈ gửi email cho mọi admin có email (+ địa chỉ CC cấu hình
     thêm nếu có) khi danh sách lỗ hổng THỰC SỰ thay đổi (thêm lỗ hổng mới
     hoặc hết lỗ hổng cũ) — không gửi lặp lại mỗi ngày nếu không có gì đổi.
- Dữ liệu quét (chi tiết lỗ hổng theo phòng ban/quy trình) lưu qua route
  riêng (`/api/admin/workflow-audit*`), gác quyền admin cho CẢ đọc lẫn ghi —
  không lẫn vào luồng tải dữ liệu chung (`GET /api/data`, nơi mọi tài khoản
  đã đăng nhập đều đọc được) vì tiết lộ cấu trúc phòng ban/quy trình nội bộ.

### 7.1c. Audit Người Dùng + Audit Hệ Thống (từ v29.59)

Theo yêu cầu người dùng, mở rộng từ "Audit Quy Trình" ở mục 7.1b sang 2
hướng khác: tài khoản và hạ tầng/dữ liệu. Cả 3 đặt CHUNG ở **Hệ Thống →
⚙️ Quản Trị** (3 nút liền kề: 🔍 Audit Quy Trình/Người Dùng/Hệ Thống, từ
v29.60 — trước đó Audit Quy Trình nằm riêng ở tab "🔄 Quy Trình & Phê
Duyệt", nay gom về 1 chỗ cho đồng bộ) — cùng 3 kênh cảnh báo (quét tay/thẻ
Dashboard/email hằng ngày khi có thay đổi) và CÙNG khuôn hiển thị.

**🔍 Audit Người Dùng** — 4 mục:
- **A1 (NGHIÊM TRỌNG)**: tài khoản vẫn **active** dù hồ sơ Nhân Sự đã ghi
  **NGHỈ VIỆC** (`employeeProfile.status === 'INACTIVE'`). Hoàn tất Offboarding
  chỉ đổi trạng thái hồ sơ, KHÔNG tự khoá tài khoản đăng nhập — rà soát và
  khoá tài khoản ngay nếu đúng là đã nghỉ việc thật.
- **A2 (CẢNH BÁO)**: tài khoản active lâu không đăng nhập. Ngưỡng ngày tự
  cấu hình ngay trên màn (mặc định 90 ngày).
- **A3 (THÔNG TIN)**: liệt kê mọi tài khoản đang có quyền **admin** để rà
  soát định kỳ ai đang giữ "siêu quyền".
- **A4 (THÔNG TIN)**: có quyền "Người Duyệt" (canBeApprover) nhưng không
  khớp bất kỳ bước/nhóm phê duyệt nào đang cấu hình (cả theo người lẫn theo
  vị trí, kể cả kiêm nhiệm) — quyền thừa, có thể thu hồi, KHÔNG phải lỗ hổng.

**🔍 Audit Hệ Thống** — 2 mục:
- **Tỷ lệ lỗi kỹ thuật bất thường**: so số dòng Nhật Ký Lỗi Hệ Thống
  (ErrorLogs) hôm nay với trung bình 7 ngày trước — NGHIÊM TRỌNG nếu tăng
  ≥5 lần (hoặc ≥200 lỗi tuyệt đối), CẢNH BÁO nếu ≥2,5 lần (hoặc ≥50 lỗi).
- **Record tham chiếu file đã mất trên đĩa**: quét mọi module tìm hồ sơ
  đang tham chiếu 1 file đính kèm (`/uploads/...`) nhưng file đó không còn
  tồn tại thật trên đĩa — CHIỀU NGƯỢC của job dọn "file mồ côi" (job đó dọn
  file không ai tham chiếu; mục này tìm tham chiếu trỏ tới chỗ trống). Dừng
  ở 200 dòng/lượt quét để tránh email/màn hình quá tải.
- Không làm ở đợt này (đã nghiên cứu, người dùng chưa chọn): nhắc hạn
  chứng chỉ TLS/CA sắp hết hạn — có thể bổ sung sau nếu cần.

Không làm: "hết hạn mật khẩu" theo thời gian (hệ thống không lưu thời điểm
đổi mật khẩu gần nhất, cần thêm nghiệp vụ mới, ngoài phạm vi audit thuần).

### 7.2. Quản Lý Danh Mục

Nơi admin quản lý các danh mục "lõi" dùng chung toàn hệ thống: Phòng ban,
Chức danh, Siêu thị, Loại Giấy Phép, Loại Dịch Vụ CNTT, **🚗 Loại Xe Cụ Thể**/
**🚕 Hãng Taxi** (mục "Loại xe cụ thể"/"Hãng Taxi" ở "Phần Dành Cho Phòng Hành
Chính" của Đăng Ký Xe, xem mục 4.2), **🗺️ Vùng Giá Áp Dụng** (mục "Vùng Giá
Áp Dụng" ở form Phê Duyệt Giá Bán Lẻ, Hỗ Trợ IT, xem mục 4), **🗂️ Danh Mục
Phòng Họp** (từ v22.2 — trước đó nằm trong module Phòng Họp, xem mục 4),
**📲 Phím Tắt PWA** (chọn tối đa 4 module hiện nhanh khi cài ứng dụng lên màn
hình chính, xem mục 2.4)... Đa số danh mục **theo từng module riêng** (VD "Độ
Khẩn" của Văn Bản
Trình, "Mục Đích Sử Dụng" của Đăng Ký Xe, "Chủ Đề" của HCRC Đồng Hành) lại cấu
hình ở màn Biểu Mẫu (mục 7.3) thay vì ở đây — 2 màn có vai trò khác nhau: mục
này là danh mục LÕI dùng chéo nhiều module, Biểu Mẫu là tuỳ biến RIÊNG của
từng form.

**Sửa (✏️) một mục danh mục (từ v22.2)** — mọi card trong màn này giờ đều có
nút Sửa bên cạnh Xóa (trước đó phần lớn chỉ Xóa, phải xóa-tạo-lại nếu gõ sai
tên):
- **Phòng Ban/Phân Loại Tài Liệu**: sửa qua route riêng có **cascade** —
  đổi tên xong, mọi hồ sơ/tài khoản/cấu hình quy trình đang mang tên cũ
  được server tự cập nhật sang tên mới (cùng cơ chế đã có sẵn cho Siêu
  Thị/Chức Danh). Sau khi đổi, **tải lại trang** để thấy tên mới hiển thị
  đầy đủ ở mọi màn hình khác đang mở sẵn trong phiên.
  **Sửa lỗi 9/2026**: cascade này trước đây **bỏ sót cấu hình duyệt TÀI LIỆU**
  (map `deptWorkflows` — map duy nhất không mang hậu tố `<module>DeptWorkflows`
  nên bị lọt khi rà theo tên), khiến đổi tên 1 phòng ban xong là cấu hình duyệt
  Tài Liệu của phòng đó kẹt lại dưới tên CŨ: tài liệu mới tải lên (mang tên
  MỚI) rơi về quy trình mặc định, không ai duyệt được cho tới khi admin tự cấu
  hình lại từ đầu. Nay đã cascade đủ **11/11** map cấu hình duyệt theo phòng
  ban.
- **Các Loại Giấy Phép/Hãng Taxi/Vùng Giá Áp Dụng/Loại Đào Tạo**: đổi trực
  tiếp, KHÔNG cascade sang hồ sơ đã tạo trước đó (hồ sơ cũ giữ nguyên tên cũ
  làm nhãn hiển thị) — phù hợp vì đây là giá trị hiển thị tự do, không phải
  khoá phân quyền/định tuyến quy trình như Phòng Ban.
- **Loại Xe Cụ Thể/Từ Khoá Nhạy Cảm/Danh Mục Phòng Họp** (nhiều field/mục):
  sửa qua nhiều hộp thoại nhập liên tiếp (tên rồi tới field tiếp theo) thay
  vì 1 hộp duy nhất, vì mỗi mục ở đây có hơn 1 thông tin cần sửa.

**Xoá (🗑) một giá trị danh mục — cảnh báo tham chiếu treo (từ đợt rà soát cụm
Hệ Thống/Admin/Cấu Hình)**: hệ thống KHÔNG kiểm tra được hết nơi đang dùng 1
giá trị danh mục (hồ sơ đã tạo, cấu hình quy trình/phạm vi quyền theo phòng
ban, tài khoản người dùng... đều lưu dưới dạng chuỗi). Xoá xong, các nơi đó
vẫn giữ nguyên tên cũ thành **tham chiếu treo** (không chọn lại được trên
dropdown), và nếu sau này tạo lại **đúng tên cũ** thì các cấu hình đó tự động
có hiệu lực trở lại. Hộp thoại xác nhận khi xoá nay nêu rõ điều này và nhắc
dùng nút **✏️ Sửa** (đổi tên có cascade) nếu chỉ muốn sửa tên gõ sai.

**☑️ Chọn nhiều để xoá cùng lúc (10/2026, theo yêu cầu người dùng)** — 10
danh mục dạng danh sách tên đơn giản (Phòng Ban, Siêu Thị, Các Loại Giấy Phép,
Hãng Taxi, Vùng Giá Áp Dụng, Loại Dịch Vụ CNTT, Phân Loại Tài Liệu, Chức Danh
Khối VP/HO, Loại Đào Tạo, Lý Do Đánh Giá Chuyến Xe) nay có checkbox ở đầu mỗi
dòng + dòng **"Chọn tất cả"** — tick xong, thanh **"Đã chọn N mục"** hiện ra
kèm nút **🗑️ Xoá N Mục Đã Chọn** để xoá cả loạt trong 1 lượt lưu (thay vì phải
bấm Xoá từng dòng). Cùng cảnh báo tham chiếu treo như xoá đơn lẻ ở trên.
Riêng "Phòng Ban" xoá nhiều vẫn dọn đúng cả **Viết tắt** lẫn liên kết
**Khối/Ban** của TỪNG tên bị xoá (như xoá đơn lẻ, chỉ khác là gộp vào đúng 1
lượt lưu cho nhiều tên cùng lúc).

**☑️ Chọn nhiều để xoá — mở rộng sang danh mục nhiều-field (10/2026, đợt 2)** —
phần "để đợt sau" ở trên nay đã làm: **Từ Khoá Nhạy Cảm, Chức Danh Siêu Thị,
Chức Danh ↔ Cấp Bậc, Loại Xe Cụ Thể, Khối/Ban, Danh Mục Phòng Họp** cũng có
đủ checkbox từng dòng + "Chọn tất cả" + "🗑️ Xoá N Mục Đã Chọn" y hệt khuôn
trên (Khối/Ban và Phòng Họp vẽ dạng thẻ thay vì danh sách dòng, nhưng thao
tác chọn/xoá giống hệt). Riêng **Phòng Họp**: xoá nhiều vẫn tự dò lịch họp
SẮP TỚI còn dùng từng phòng trước khi xoá (như xoá đơn lẻ), gộp cảnh báo cho
cả lượt vào 1 hộp thoại xác nhận thay vì hỏi từng phòng. **Vị Trí Làm Việc**
dùng cơ chế chọn-nhiều-xoá RIÊNG (không hoàn toàn giống các danh mục trên) vì
có Địa Điểm/Chức Danh con lồng theo từng Vị Trí + 2 Vị Trí mặc định HO/Siêu
Thị không cho xoá: tick chọn nhiều Vị Trí rồi xoá, hệ thống tự BỎ QUA Vị Trí
nào đang có tài khoản gán (không chặn cả lượt), báo rõ Vị Trí nào không xoá
được. **Viết Tắt Loại Hợp Đồng** không có tính năng này vì panel đó không
Thêm/Xoá được mục nào (chỉ sửa viết tắt của lựa chọn quản lý ở Biểu Mẫu).

**LỖI ĐÃ VÁ (10/2026): đổi tên/xoá 1 giá trị danh mục TOÀN CHỮ SỐ** — cơ chế
điều hướng dùng chung của toàn ứng dụng trước đây tự hiểu nhầm giá trị toàn
chữ số (VD siêu thị đặt tên "168") thành SỐ thay vì CHUỖI, khiến nút "✏️ Sửa"/
"🗑️ Xoá" báo lỗi hoặc âm thầm không làm gì cho đúng những dòng đó. Đã vá tận
gốc cho **mọi danh mục** trong màn này (không riêng Siêu Thị).

**🏬 Danh Mục Siêu Thị — "Loại" thêm "Kho" + Tải Mẫu/Xuất/Nhập Excel
(10/2026)** — dropdown "Loại" mỗi dòng nay có thêm lựa chọn **"Kho"** (bên
cạnh "Siêu Thị"/"Cửa Hàng"/"Chưa phân loại" đã có) — "Kho" hiện KHÔNG có
nghiệp vụ VSATTP nên tự rơi vào nhóm "chưa phân loại" ở Dashboard "🥗 Đánh Giá
VSATTP", không ảnh hưởng gì các tính năng khác. Khối này nay có đủ 3 thao tác
**📄 Tải Mẫu/📤 Xuất Excel/📥 Nhập Excel** (trước đây chỉ có Tải Mẫu 1 cột tên,
chưa xuất được) — file mẫu/xuất có 2 cột **"Tên Siêu Thị"** + **"Loại"** (gõ
"Siêu Thị"/"Cửa Hàng"/"Kho", để trống = chưa phân loại — Excel có sẵn dropdown
gợi ý đúng 3 giá trị). **Nhập Excel** vừa thêm siêu thị MỚI vừa CẬP NHẬT
"Loại" cho CẢ siêu thị ĐÃ CÓ SẴN trong danh mục nếu file có ghi khác giá trị
đang lưu (không chỉ áp dụng cho dòng mới) — vẫn phải bấm "✅ Xác Nhận" sau khi
xem trước mới ghi thật. **Đổi tên (✏️) 1 siêu thị nay cũng cascade đúng "Loại"
đã gán** (trước đây đổi tên làm mất luôn phân loại ST/CH/Kho của siêu thị đó).

**📊 Tải Mẫu/Xuất/Nhập Excel cho danh mục NHIỀU CỘT (10/2026, nhóm "8 danh
mục object")** — khác 10 danh mục 1 cột ở trên, các danh mục có nhiều thông
tin/mục nay dùng 1 bộ Excel CHUNG (3 nút **⬇️ Tải Mẫu / 📤 Xuất Excel / 📥 Nhập
Excel** ngay dưới danh sách). Đợt này đã có:

- **🗂️ Khối/Ban** — 2 cột **"Tên Khối/Ban"** + **"Danh Sách Phòng Ban"** (các
  Phòng Ban cách nhau dấu chấm phẩy `;`). Mỗi Phòng Ban PHẢI có sẵn trong Danh
  Mục Phòng Ban (không phân biệt hoa/thường — tự sửa về đúng chính tả trong
  danh mục); sai 1 tên là cả dòng bị báo lỗi, không nhập âm thầm thiếu. File
  mẫu kèm sheet **"DS Phòng Ban"** liệt kê đúng các tên hợp lệ hiện có.
- **🏪 Chức Danh (Siêu Thị)** — 1 cột **"Tên Chức Danh"**.
- **🧭 Vị Trí Làm Việc** — 3 cột **"Tên Vị Trí"** + **"Địa Điểm"** +
  **"Chức Danh"** (xem riêng ở mục Vị Trí Làm Việc ngay dưới).
- **🚗 Loại Xe Cụ Thể** (Đăng Ký Xe) — 3 cột **"Tên Loại Xe"** + **"Là Xe
  Taxi"** (Có/Không) + **"Biển Số Cố Định"** — đánh dấu "Là Xe Taxi" = Có thì
  Biển Số tự bị bỏ trống (Taxi không có biển cố định, khớp đúng quy tắc khi
  thêm/sửa tay).
- **🏢 Phòng Họp** (Đặt Phòng Họp) — 2 cột **"Tên Phòng Họp Đầy Đủ"** +
  **"Tên Gọn"**.
- **👔 Đồng Phục** — 2 cột **"Tên Mặt Hàng"** + **"Danh Sách Size"** (các
  size cách nhau dấu phẩy `,`). **Mã SKU theo từng size** (sinh lúc Giám Đốc
  Siêu Thị xác nhận nhận đợt đầu, xem mục Đồng Phục) KHÔNG có trong Excel và
  luôn được **GIỮ NGUYÊN** sau khi Nhập — chỉ Tên/Size bị ghi đè theo file.
- **📅 Ngày Nghỉ Lễ** (Công & Phép) — 2 cột **"Ngày (dd/mm/yyyy)"** +
  **"Tên Ngày Lễ"** — khớp theo NGÀY (ngày trùng = cập nhật tên, ngày mới =
  thêm), khác các danh mục khác khớp theo tên.
- **⏰ Ca Làm Việc (Siêu Thị)** (Công & Phép) — 8 cột: Mã Ca/Tên Ca/Giờ Bắt
  Đầu/Giờ Kết Thúc/Phút Nghỉ/Ca Đêm/Giờ Công Chuẩn/Đang Dùng — khớp theo
  **Mã Ca** (giữ nguyên id nên lịch phân ca không bị ảnh hưởng). Bỏ trống ô
  "Đang Dùng"/"Phút Nghỉ" khi tạo mới mặc định là "đang dùng"/0 phút, khớp
  đúng mặc định khi tạo tay qua nút "➕ Thêm Mẫu Ca".

Quy tắc chung khi **Nhập Excel**: chọn file → bảng **xem trước** hiện trạng
thái từng dòng (**✅ Mới / ✏️ Cập nhật / — Không đổi**) cùng danh sách **lỗi
theo số dòng** (dòng lỗi KHÔNG được nhập) → chỉ khi bấm **"✅ Xác Nhận Nhập"**
mới lưu thật (1 lượt lưu duy nhất, cùng quyền như sửa tay — riêng Đồng
Phục/Ngày Nghỉ Lễ/Ca Làm Việc còn mở thêm cho đúng quyền quản lý module đó,
không riêng admin). Dòng trùng khoá gộp (matchKey — mặc định là tên, riêng
Ngày Nghỉ Lễ là ngày và Ca Làm Việc là Mã Ca, không phân biệt hoa/thường) với
mục đã có → **cập nhật** mục đó (giữ nguyên tên gốc); không trùng → **thêm
mới**; 2 dòng trùng khoá gộp trong cùng file → dòng sau báo lỗi. Nhập Excel
**không xoá** mục nào. Tối đa 500 dòng/lần, nhận file `.xlsx` hoặc `.csv`.

**🧭 Vị Trí Làm Việc (10/2026)** — danh mục MỞ thay cho 2 giá trị cứng
"HO"/"Siêu Thị" trước đây quyết định ô "Vị Trí Làm Việc" ở form tạo/sửa
Người Dùng (xem mục 7.7). Bấm **"Thêm"** để tạo 1 Vị Trí Làm Việc mới (VD
"Kho") — mỗi Vị Trí mang theo **1 cặp danh mục con RIÊNG** (📍 Địa Điểm +
🎖️ Chức Danh, chuỗi phẳng), giống hệt khuôn Siêu Thị hiện có. 2 mục HO/Siêu
Thị luôn có sẵn, không xoá/đổi định danh được (chỉ đổi tên hiển thị) — quản
lý địa điểm/chức danh của 2 mục này vẫn ở đúng 2 khối Phòng Ban/Siêu
Thị/Chức Danh phía trên, không phải ở khối này.

- **Đổi tên (✏️) 1 địa điểm/chức danh con** — CÓ cascade: cập nhật ngay mọi
  tài khoản/hồ sơ đang mang tên cũ (địa điểm dùng chung hạ tầng cascade với
  Phòng Ban/Siêu Thị, xem giải thích ở mục 7.2 trên).
- **Xoá hẳn 1 Vị Trí Làm Việc** — khác các danh mục phẳng khác (chỉ cảnh
  báo trước khi xoá), bị **CHẶN CỨNG** nếu đang có ít nhất 1 tài khoản gán
  Vị Trí đó (xoá kéo theo mất luôn nhánh Địa Điểm/Chức Danh con) — phải đổi
  Vị Trí Làm Việc của họ trước.
- **Tải Mẫu/Xuất/Nhập Excel (10/2026)** — CHỈ gồm Vị Trí TỰ THÊM: file Xuất
  không có HO/Siêu Thị; dòng trùng tên hiển thị hoặc định danh với 2 mục mặc
  định khi Nhập sẽ bị báo lỗi và bỏ qua. Nhập Excel: tên chưa có → **tạo Vị
  Trí mới**; tên chỉ khác hoa/thường/dấu với 1 Vị Trí đã có (cùng định danh)
  → **đổi tên hiển thị** Vị Trí đó; cột Địa Điểm/Chức Danh (cách nhau `;`)
  chỉ **THÊM** giá trị mới, không xoá giá trị đang có (xoá vẫn làm tay từng
  dòng để có cảnh báo tham chiếu treo).
- **Phạm vi hiện tại**: Vị Trí Làm Việc TỰ THÊM (khác HO/Siêu Thị) áp dụng
  cho form Người Dùng, Import Excel Người Dùng, cascading Phòng Ban-Chức
  Danh, và Vị Trí Kiêm Nhiệm (mục 7.6). Các tính năng nghiệp vụ khác hiện
  **CHỈ nhận biết HO/Siêu Thị** (Checklist tự đánh giá Siêu Thị, mô hình ca
  kíp Công&Phép/Lương, validate bắt buộc ở HR Onboarding, bộ duyệt hỗn hợp
  Vận Hành-Đặt Hàng, Cơ Cấu Tổ Chức) — nhân sự gán 1 Vị Trí Làm Việc mới sẽ
  **KHÔNG** tự động có các tính năng này.

**🗂️ Khối/Ban (10/2026, yêu cầu người dùng)** — danh mục MỚI, nhóm **CHA** của
Phòng Ban, đặt NGAY TRƯỚC khối Phòng Ban trong màn này. Mỗi Khối/Ban gán 1
hoặc nhiều **Phòng Ban con** (qua ô tìm-kiếm-gõ-chọn nhiều-thật + nút "💾 Lưu
Phòng Ban") — dùng để **LỌC** ô "Phòng Ban" ở form tạo/sửa Người Dùng (mục
7.7) và ở bảng chọn Phòng Ban của Phân Quyền (mục 7.7, khối "Cấu hình Quyền
Hạn"): chọn 1 Khối/Ban thì ô/bảng Phòng Ban tương ứng CHỈ còn hiện đúng Phòng
Ban con đã gán, để trống Khối/Ban thì hiện lại ĐẦY ĐỦ như trước (không đổi
hành vi cũ). Cả "Khối/Ban" lẫn "Phòng Ban" đều **không bắt buộc** — 1 tài
khoản Vị Trí HO vẫn lưu được dù để trống cả 2 ô này.

- **Lưu theo `id` bất biến** (không theo tên) — đổi tên 1 Khối/Ban chỉ sửa
  nhãn hiển thị, KHÔNG cần cascade sang tài khoản đã gán (khác Phòng Ban/Siêu
  Thị vốn lưu theo chuỗi tên).
- **Xoá 1 Phòng Ban** ở khối Phòng Ban bên cạnh cũng tự động gỡ tên đó khỏi
  mọi Khối/Ban đang gán (không để lại "Phòng Ban ma" trong danh sách con).
- **Xoá 1 Khối/Ban**: tài khoản/bộ lọc Phân Quyền đang chọn Khối đó tự coi
  như "để trống" (hiện lại toàn bộ Phòng Ban) — KHÔNG mất Phòng Ban con đã
  gán (chỉ mất liên kết nhóm), KHÔNG cần xác nhận đặc biệt nào khác ngoài hộp
  thoại xác nhận xoá thường.
- 1 Phòng Ban nên chỉ thuộc **1 Khối/Ban** để tránh trùng lặp khi lọc — Phòng
  Ban chưa gán Khối nào vẫn hoạt động bình thường ở mọi nơi khác, chỉ không
  lọc được theo Khối.

### 7.3. Biểu Mẫu

**📋 Biểu Mẫu** — vai trò: cho phép admin tự tuỳ biến field của gần như mọi
form tạo hồ sơ trong hệ thống **mà không cần sửa code** — đổi nhãn hiển thị,
đổi field nào bắt buộc, sửa danh sách lựa chọn (dropdown) của field, và **thêm
hẳn field mới** vào form nếu công ty cần thu thập thêm thông tin riêng. Bao
phủ 23 nhóm module (Văn Bản Trình, Hợp Đồng, Đăng Ký Xe, Văn Phòng, Tài Liệu,
Biên Bản Họp, Đặt Phòng Họp, Truyền Thông Nội Bộ, Công Việc, VPP, Giấy Phép,
Hỗ Trợ IT, Thanh Toán, Ngân Sách, Báo Cáo Định Kỳ, Đồng Phục, Vận Hành, Đào
Tạo, Tuyển Dụng, HCRC Đồng Hành, Onboarding/Offboarding, **Hồ Sơ Nhân Sự**
["➕ Tạo Hồ Sơ Mới"], **Lương** ["✏️ Điều Chỉnh Phiếu Lương"], **Checklist
Đánh Giá Siêu Thị** [4 field cấp mẫu: Mã/Tên/Loại/Ngưỡng Đạt — riêng phần câu
hỏi/lựa chọn tự thêm-bớt bên trong mỗi mẫu KHÔNG tuỳ biến được ở đây, cùng lý
do với Ngân Hàng Câu Hỏi Đào Tạo]). Field tự thêm lưu trong `DB.formTemplates`,
hiện thêm ngay dưới các field mặc định của đúng form đó — không ảnh hưởng hồ
sơ cũ đã tạo trước khi thêm field.

**Vá lỗi "dùng chung" (10/2026, rà soát theo yêu cầu người dùng)**: Truyền
Thông Nội Bộ (📰 Nhịp Sống HCRC / 💬 Góc Chia Sẻ) và Văn Phòng (🛒 Mua Bán /
🔧 Sửa Chữa) trước đây mỗi cặp dùng CHUNG 1 mục cấu hình dù có field riêng
mỗi bên — sửa nhãn/bắt buộc ở tab này vô tình áp cả field không hề hiện ở
tab kia. Nay mỗi tab con trong 2 module này có mục cấu hình RIÊNG hẳn (vẫn
gộp chung trong cùng 1 nhóm module ở màn Biểu Mẫu, chỉ khác nhau ở "Trường
Bổ Sung"/nhãn field mặc định thấy khi bấm vào từng tab con) — cấu hình đã
lưu trước đó tự động copy sang cả 2 tab con khi tải lại, admin xoá bớt ở
tab không cần nếu thấy trùng lặp thừa.

**LỖI ĐÃ VÁ (10/2026, người dùng báo lỗi "Lỗi lưu dữ liệu formTemplates...
phải là 1 mảng" khi sửa nhãn/bắt buộc 1 trường MẶC ĐỊNH, VD "Loại Tờ
Trình")**: bản vá validate cấu trúc `formTemplates` ở server (đợt re-audit
trước đó) coi MỌI khoá trong `formTemplates` đều phải là MẢNG — đúng cho
"Trường Bổ Sung" (field admin tự thêm) nhưng SAI cho 2 thao tác khác ở
đúng màn này: **sửa nhãn/bắt buộc 1 trường mặc định** (bảng "Cấu Trúc Tất
Cả Các Trường Đang Áp Dụng", nút "Sửa") và **kéo sắp xếp lại thứ tự hiển
thị trường** — cả 2 lưu vào 2 dạng khoá nội bộ khác (object cho trường mặc
định, mảng chuỗi id cho thứ tự), không phải mảng field-def. Server trả về
lỗi 400 ngay lúc lưu nên **KHÔNG hề mất dữ liệu cũ** (đã lưu trước đó vẫn
nguyên), nhưng chặn admin lưu MỌI thay đổi mới ở CẢ 2 thao tác này, trên
**TẤT CẢ ~40 module/nhóm field** (không riêng Văn Bản Trình). Đã sửa
validate server phân biệt đúng 3 khuôn dữ liệu — sửa nhãn/bắt buộc trường
mặc định và sắp xếp thứ tự trường nay lưu được bình thường, F5 lại vẫn giữ
đúng thay đổi đã lưu (như "Thêm Trường Bổ Sung" vốn hoạt động đúng từ
trước, không bị ảnh hưởng bởi lỗi này).

### 7.4. Quản Lý Tệp File

**📎 Quản Lý Tệp File** — cấu hình 2 việc riêng theo TỪNG module có upload tệp:
**loại tệp được phép** (mặc định `.pdf/.docx/.xlsx` cho phần lớn module văn
bản/hồ sơ — Tài Liệu, Văn Bản Trình, Hợp Đồng, Đăng Ký Xe, Đặt Phòng Họp,
Biên Bản Họp, Tổng Hợp, Truyền Thông Nội Bộ, Thanh Toán, Danh Mục Đầu Tư,
Hợp Đồng Lao Động, Gia Hạn Dịch Vụ CNTT, Giấy Phép, Mở Mới Siêu Thị, Báo Cáo
Định Kỳ/Đơn Hàng chỉ nhận .pdf; ảnh minh hoạ câu hỏi Đào Tạo/Truyền Thông Nội
Bộ Banner/Checklist Đánh Giá Siêu Thị chỉ nhận định dạng ảnh; Hồ Sơ Nhân Sự/
Sửa Chữa Siêu Thị nhận cả văn bản lẫn ảnh; Onboarding-Offboarding/Phê Duyệt
Giá IT chưa từng giới hạn nên hiện đủ 12 định dạng chung) và **giới hạn dung
lượng tối đa (MB)** riêng cho module đó — chỉ được SIẾT chặt hơn, không vượt
quá giới hạn chung toàn hệ thống `UPLOAD_MAX_MB` (mặc định 20MB, cấu hình ở
`.env`, xem `Huong-dan-trien-khai-PM2.md`/`Huong-dan-trien-khai-PM2-Nginx.md`).
**Rà soát chuyên sâu (9/2026, theo yêu cầu người dùng)**: bổ sung 11 module
trước đây có tải file lên nhưng chưa từng có mặt ở màn này (admin không có
cách nào đổi loại tệp/giới hạn dung lượng) — nay đủ **23 mục**: 12 mục cũ +
Checklist Đánh Giá Siêu Thị (Ảnh Minh Chứng), Hợp Đồng Lao Động, Hồ Sơ Nhân
Sự, Onboarding/Offboarding, Hỗ Trợ IT (Phê Duyệt Giá/Gia Hạn Dịch Vụ CNTT),
Giấy Phép, Vận Hành (Đơn Hàng/Sửa Chữa/Mở Mới), Báo Cáo Định Kỳ.

**Giới hạn tần suất TẢI tệp (9/2026)** — nút "Tải" của mọi module đi qua chung
1 route đóng dấu watermark cho tệp PDF (tốn CPU/RAM hơn hẳn thao tác thường),
nên route này có giới hạn riêng **60 lượt tải/phút cho mỗi tài khoản** (trước
đây chỉ có giới hạn chung 600 request/phút cho toàn bộ API, thực tế không bao
giờ chạm tới). Ngưỡng này dư cho thao tác tải thật kể cả nút "Tải tất cả tệp";
nếu ai đó vượt quá sẽ nhận thông báo "Bạn đang tải tệp quá nhiều, vui lòng thử
lại sau ít phút" — không cần cấu hình gì thêm.

**Mã hồ sơ trong watermark (11/2026)** — dòng chân watermark "Hệ thống văn
phòng số Công ty HCRC" (hiện ở góc dưới-trái mỗi trang khi xem qua Khung Xem
Bảo Vệ, VÀ đóng dấu vào chính file PDF khi bấm "Tải") nay nối thêm mã hồ sơ
ngay sau, VD "Hệ thống văn phòng số Công ty HCRC - HCRC-HD-2026-00042", ở
mọi module có mã hồ sơ rõ ràng: Tài Liệu, Giấy Phép, Hợp Đồng, Hợp Đồng Lao
Động, Văn Bản Trình, Phê Duyệt Giá (Bán Lẻ/Bán Buôn), Văn Phòng, Vận Hành
(Đơn Hàng/Mở Mới/Sửa Chữa, kể cả tệp đính kèm Danh Mục Đầu Tư). Một số module
tệp đính kèm không gắn với 1 mã hồ sơ cụ thể (Đào Tạo, trình chiếu Báo Cáo
Định Kỳ, Checklist, Đề Nghị Thanh Toán khi không mượn mã từ hồ sơ nguồn, Gia
Hạn Dịch Vụ CNTT, Nhịp Sống HCRC...) vẫn giữ nguyên watermark chỉ tên hệ
thống như trước — không cần cấu hình gì thêm, mã hồ sơ được lấy tự động từ
chính hồ sơ đang xem/tải.

### 7.5. Thùng Rác

**🗑️ Thùng Rác** — **chỉ admin** vào được (kiểm tra lại ở server, không chỉ
ẩn nút giao diện). Gom hồ sơ đã xoá từ gần như mọi module nghiệp vụ (khoảng
30 loại hồ sơ khác nhau) về 1 nơi để **khôi phục lại** nếu xoá nhầm, hoặc
**xoá vĩnh viễn** (yêu cầu xác thực lại — mật khẩu/OTP/vân tay tuỳ mức cấu
hình của admin đó) khi chắc chắn không cần nữa. Hồ sơ trong Thùng Rác **không
tự động dọn theo thời gian** — nằm mãi ở đây cho tới khi có người chủ động
khôi phục hoặc xoá vĩnh viễn.

**Từ v23.67 — 4 loại hồ sơ Nhân Sự cực nhạy cảm cần THÊM quyền chuyên biệt
(không chỉ `admin`)**: cờ `admin` một mình vẫn là điều kiện **cần** để mở
được Thùng Rác, nhưng với đúng 4 collection **Hợp Đồng Lao Động**, **Hồ Sơ
Nhân Sự**, **Phiếu Lương**, **Kỳ Lương** — xem/khôi phục/xoá vĩnh viễn còn đòi
thêm **đúng quyền chuyên biệt tương ứng của module đó** (`hrContractManage`
cho Hợp Đồng Lao Động; 1 trong `hrProfileManage`/`hrProfileFullView`/
`hrProfileEdit` cho Hồ Sơ Nhân Sự; `hrPayrollManage`/`hrPayrollApprove` cho
Phiếu Lương và Kỳ Lương) — khớp đúng luật đã áp dụng cho dữ liệu **đang hoạt
động** của 4 module này từ v23.28 (`admin` không còn tự bypass được nữa, xem
mục 6 Nhân Sự). Tài khoản chỉ có `admin` mà không có 1 trong các quyền trên
sẽ **không thấy** 4 loại hồ sơ này trong danh sách Thùng Rác chung, và bị từ
chối (403) nếu cố khôi phục/xoá vĩnh viễn qua đúng ID.

  ⚠️ **Lưu ý nghiệp vụ quan trọng**: nếu tổ chức **không có ít nhất 1 "admin
  phụ"** (tài khoản vừa có `admin` vừa được cấp thêm 1 trong các quyền HR
  chuyên biệt kể trên) thì hồ sơ đã xoá của 4 collection này sẽ **không ai
  khôi phục/xoá vĩnh viễn được** — vì tài khoản `admin` gốc (nếu chỉ có đúng
  cờ `admin`, không có quyền HR nào khác) không bao giờ tự động có các quyền
  đó. Nên chủ động cấp thêm đúng 1 quyền HR chuyên biệt phù hợp cho ít nhất 1
  tài khoản quản trị, hoặc chấp nhận hồ sơ đã xoá của 4 loại này nằm vĩnh viễn
  trong Thùng Rác không xử lý được.

**Khôi phục/Xoá vĩnh viễn đều để lại dấu vết (từ đợt rà soát cụm Hệ Thống/
Admin/Cấu Hình)**: mỗi lượt **Khôi phục** tự sinh 1 dòng trong Nhật Ký Hệ
Thống (mục 7.6) ghi rõ ai khôi phục, hồ sơ nào (loại hồ sơ + mã), có kèm bao
nhiêu bản ghi cùng "họ" (phiên bản/phụ lục) — trước đây hồ sơ đã xoá có thể
xuất hiện trở lại mà không ai truy được người thực hiện. **Xoá vĩnh viễn**
(hành động không có đường lùi) nay cũng tự sinh 1 dòng Nhật Ký Hệ Thống tương
tự, nêu rõ loại hồ sơ + mã hồ sơ vừa bị xoá hẳn + ai thực hiện — trước đây chỉ
có log phía giao diện (dễ bỏ qua, không đáng tin bằng log server).

### 7.6. Nhật Ký Hệ Thống (Log)

**📊 Log** có **2 sub-tab riêng**, dữ liệu/bảng CSDL hoàn toàn tách biệt, hiện
cạnh nhau ngay khi mở màn Log:

**📋 Nhật Ký Hoạt Động** (mặc định mở, nội dung/hành vi giữ nguyên như trước
— chỉ đổi tên hiển thị) — ghi lại mọi thao tác quan trọng (đăng nhập, tạo/
sửa/xoá/duyệt hồ sơ...) kèm người thực hiện, thời gian, module, kết quả. Bộ
lọc: Phân Hệ (module), Sự Kiện (loại thao tác), Trạng thái, và ô tìm nhanh
theo từ khoá (khớp cả tên đăng nhập/địa chỉ IP/loại thao tác/mô tả).

**🖥️ Nhật Ký Lỗi Hệ Thống** (MỚI 10/2026) — ghi lại **lỗi KỸ THUẬT** của
chính máy chủ (exception chưa lường trước, crash, lỗi kết nối CSDL, lỗi bên
trong bất kỳ route API nào...) — khác hẳn Nhật Ký Hoạt Động (ghi hành động
CỦA người dùng). Trước đây loại lỗi này **chỉ xem được qua `pm2 logs` trên
máy chủ thật**, cần SSH vào máy chủ mới điều tra được; nay tra cứu/lọc/xuất
được ngay trên giao diện, không cần quyền truy cập máy chủ. Mỗi dòng có Cấp
Độ (`ERROR`/`WARNING`), Nguồn (route/nơi phát sinh nếu xác định được), Nội
Dung Lỗi, và — nếu bắt được — nút **"Chi tiết stack trace"** xem đầy đủ vị trí
lỗi trong code. Không có nút nào để chủ động "tạo" 1 dòng ở đây — mọi dòng đến
tự động từ chính máy chủ khi gặp lỗi kỹ thuật thật.

Cả 2 sub-tab đều **chỉ admin xem được**, không giới hạn theo phòng ban (admin
xem được nhật ký của TOÀN công ty, không chỉ phòng mình), đều tự động **chỉ
giữ lại 5.000 dòng gần nhất** (2 bảng CSDL riêng, mỗi bảng tự dọn độc lập —
nhật ký cũ hơn tự bị dọn dần, không cần admin tự xoá tay), và mỗi lượt tải
cũng chỉ trả tối đa 1.000 dòng/lần (dùng bộ lọc để thu hẹp thay vì tải hết).
Nút **"📥 Xuất Log Excel"**/**"🗑️ Xóa Log"** ở mỗi sub-tab chỉ tác động ĐÚNG
sub-tab đang mở, không đụng tới sub-tab còn lại.

**Nhật ký do SERVER tự ghi cho thao tác quản trị (từ đợt rà soát cụm Hệ Thống/
Admin/Cấu Hình)**: trước đây toàn bộ dòng nhật ký đều do trình duyệt tự gửi
lên sau khi lưu — nghĩa là thao tác gọi thẳng API (bỏ qua giao diện) không để
lại dấu vết nào, và ngược lại trình duyệt vẫn ghi được dòng "SUCCESS" cho 1
thao tác mà server đã từ chối. Nay **mỗi lượt ghi đè các collection quản trị
nhạy cảm** (người dùng & nhóm quyền, nhóm/cấp phê duyệt, mọi cấu hình quy
trình duyệt, cấu hình Email/API dsmart16/API key, nhóm quyền đặc biệt, cấu
hình tệp tải lên/biểu thuế lương/từ khoá nhạy cảm) đều sinh thêm 1 dòng
`CONFIG / ADMIN_DATA_WRITE` **ngay tại server**, chỉ khi ghi THÀNH CÔNG. Vì
vậy 1 thao tác qua giao diện có thể xuất hiện 2 dòng (1 của giao diện mô tả
nghiệp vụ chi tiết, 1 của server làm bằng chứng) — đây là hành vi có chủ đích.
Thao tác **Xoá toàn bộ nhật ký** cũng tự ghi lại 1 dòng "bia mộ"
(`SYSTEM / CLEAR_SYSTEM_LOGS` cho Nhật Ký Hoạt Động, mức `WARNING` cho Nhật Ký
Lỗi Hệ Thống) làm dòng đầu tiên của nhật ký mới.

### 7.7. Người Dùng — tạo hàng loạt

**Khối/Ban → Phòng Ban (10/2026)** — ô "Khối/Ban" MỚI trên form tạo/sửa Người
Dùng (Vị Trí = HO), đặt NGAY TRƯỚC ô "Phòng Ban". Chọn 1 Khối/Ban (đã cấu
hình ở Quản Lý Danh Mục, mục 7.2) sẽ lọc ô "Phòng Ban" ngay cạnh chỉ còn đúng
các Phòng Ban con đã gán — để trống Khối/Ban thì "Phòng Ban" hiện lại đầy đủ
như trước. **Cả 2 ô đều KHÔNG bắt buộc** (khác trước đây "Phòng Ban" là bắt
buộc) — lưu 1 tài khoản Vị Trí HO mà không chọn Khối/Ban lẫn Phòng Ban nào
vẫn thành công (VD nhân sự chưa xếp vào phòng ban cụ thể nào, hoặc tài khoản
dùng chung cấp công ty). Vị Trí = Siêu Thị/Vị Trí tự thêm vẫn giữ nguyên bắt
buộc như cũ, không bị nới lỏng theo. **Riêng "Tạo hàng loạt bằng Excel" bên
dưới KHÔNG áp dụng thay đổi này** — cột `dept` trong file Excel vẫn bắt buộc
khớp đúng danh mục như trước (phạm vi thay đổi chỉ ở form tạo tay từng người).

**Gợi ý "Ngày Vào Làm Việc" từ Onboarding/Hồ Sơ Nhân Sự (10/2026, tự động hoá
+ mở rộng nguồn 11/2026)** — rời khỏi ô Email/Họ Tên ở trên form là **tự
động** dò khớp NGAY (không cần bấm nút, hoàn toàn im lặng nếu không tìm thấy
hoặc tìm thấy nhiều kết quả cùng khớp); nút **"📋 Tìm Trong Onboarding/Hồ Sơ
NS (nếu chưa tự điền)"** ngay dưới ô Ngày Vào Làm Việc là **phương án dự
phòng** dùng khi bản tự động không tìm được, hoặc khi admin muốn tìm/ghi đè
lại có chủ ý. Cả 2 đường tra theo thứ tự ưu tiên:

1. **Quy trình Onboarding đã có** (Nhân Sự → Onboarding/Offboarding, mục 6)
   khớp đúng Email/Họ Tên đã điền — ưu tiên trước (ghi nhận thật lúc tuyển
   dụng).
2. **CHỈ khi không có Onboarding nào khớp**, rơi về chính **Hồ Sơ Nhân Sự**
   (field "Ngày vào HCRC") — phục vụ đúng các hồ sơ **CŨ tạo tay/import Excel
   trực tiếp, KHÔNG qua quy trình Onboarding** (nên không có bản ghi nào ở
   nguồn 1 để tra). Khớp theo: tài khoản đang Sửa đã liên kết đúng hồ sơ này
   (dùng được ngay cả khi không gõ lại Email/Họ Tên), hoặc Email/Họ Tên của
   tài khoản VPDT đã liên kết với hồ sơ, hoặc Email công việc/cá nhân lưu
   ngay trên hồ sơ (cho hồ sơ chưa liên kết tài khoản nào).

Tránh phải gõ lại tay 2 lần cùng 1 thông tin khi IT tạo/sửa tài khoản đăng
nhập cho 1 nhân viên đã có hồ sơ từ trước (2-3 nơi lưu "Ngày Vào Làm Việc"
này độc lập nhau, dễ lệch nếu không đối chiếu). Chỉ là **GỢI Ý** — điền vào ô
để admin tự xác nhận/sửa lại, không tự khoá hay ép giá trị, không tự ghi đè
nếu ô đã có sẵn giá trị. Nhiều hồ sơ khớp cùng lúc (trùng tên) sẽ hiện danh
sách rút gọn để chọn đúng người; không khớp hồ sơ nào ở CẢ 2 nguồn thì báo
rõ, không điền bừa.

**LỖI ĐÃ VÁ (11/2026, báo cáo người dùng kèm ảnh chụp)**: nguồn 2 (Hồ Sơ
Nhân Sự) ở trên **không hoạt động trong thực tế** dù mô tả nghiệp vụ phía
trên vẫn đúng ý định — bản vá trước đọc nhầm 1 mảng dữ liệu client KHÔNG BAO
GIỜ được nạp (đúng quy tắc "Hồ Sơ Nhân Sự là dữ liệu nhạy cảm, chặn khỏi API
chung" ở mục 4.5.3), nên hồ sơ CŨ tạo tay/import Excel (không qua Onboarding)
luôn báo "Không tìm thấy" dù đã có sẵn "Ngày vào HCRC". Nay gọi đúng API thật
đang dùng cho ô tìm Mã Nhân Viên khác trong hệ thống (chỉ trả thêm field ngày
vào, không phải dữ liệu nhạy cảm) — hành vi/mô tả nghiệp vụ phía trên giữ
nguyên, chỉ sửa đúng phần triển khai bị lỗi.

**Đồng bộ Email/Số điện thoại từ Hồ Sơ Nhân Sự (MỚI 12/2026, theo yêu cầu
người dùng)** — CÙNG khuôn tự động + nút bấm dự phòng với "Ngày Vào Làm
Việc" ở trên: rời khỏi ô **Họ và Tên** (hoặc đang Sửa 1 tài khoản đã có Tên
đăng nhập) là tự động dò khớp **Hồ Sơ Nhân Sự** NGAY, điền **Email công ty**
và **Số điện thoại liên hệ** đã lưu sẵn trên hồ sơ — hoàn toàn im lặng, chỉ
điền khi khớp ĐÚNG 1 hồ sơ, và **2 ô độc lập nhau** (đã có sẵn Email nhưng
chưa có SĐT thì chỉ điền SĐT, không đụng tới Email đã có). Nút **"📋 Tìm
Trong Hồ Sơ NS (nếu chưa tự điền)"** ngay dưới ô Số điện thoại là phương án
dự phòng khi tự động không tìm được (0 hoặc nhiều hồ sơ cùng khớp Họ Tên)
hoặc khi admin muốn ghi đè lại có chủ ý. Khớp theo Tên đăng nhập (ưu tiên,
chắc chắn nhất khi đang Sửa tài khoản đã liên kết) hoặc Họ Tên (khi tạo tài
khoản MỚI cho người đã có sẵn Hồ Sơ Nhân Sự) — KHÔNG khớp theo Email đã gõ
(khác cơ chế Ngày Vào Làm Việc — ở đây Email chính là field đang được điền
nên không dùng để tự tra ngược chính nó). Nguồn dữ liệu là **Email công ty**
(`workEmail`, do Nhân Sự quản lý) và **Điện thoại liên hệ** (`contactPhone`)
trên Hồ Sơ Nhân Sự — KHÔNG phải Email cá nhân (`personalEmail`, tự phục vụ,
không liên quan tài khoản đăng nhập hệ thống). Chỉ là **GỢI Ý**, không tự
khoá/ép giá trị, không tự ghi đè nếu ô đã có sẵn.

Ở màn **Người Dùng**, ngoài tạo từng tài khoản 1, admin có thể điền xong 1
form rồi bấm thêm vào 1 **danh sách tạm** (chưa gửi lên server), lặp lại cho
nhiều người, rồi bấm **"Lưu Tất Cả Danh Sách"** để tạo TẤT CẢ cùng 1 lúc —
tiện khi nhận nhiều nhân viên mới cùng đợt (VD đầu năm học/mùa tuyển dụng) mà
không phải chờ tạo xong người này mới sang người kế tiếp. Trước khi lưu, hệ
thống tự kiểm tra trùng tên đăng nhập (cả trong danh sách tạm lẫn với tài
khoản đã có) và báo rõ nếu có trùng; server sau đó tự băm mật khẩu và xác
thực lại toàn bộ trước khi ghi.

**Tạo hàng loạt bằng Excel** (đợt lớn hơn, VD nhận hàng chục nhân viên mới
cùng lúc): bấm **"📄 Tải File Mẫu (.xlsx)"** — file mẫu có đủ **11 cột khớp
ĐÚNG form tạo tay** (`username`/`pass`/`name`/`email`/`phone`/`dept`/
`jobtitle`/`postype`/`startdate`/`khoiban`/`permgroups`, có 2 dòng mẫu minh
hoạ cả trường hợp HO lẫn Siêu Thị), điền xong bấm **"📥 Import Excel"** để
xem trước trước khi ghi (server chỉ đọc thô nội dung file, không tự ghi gì
vào CSDL ở bước này).

Ở bảng xem trước, dòng nào có **Vị Trí/Phòng Ban (hoặc Siêu Thị)/Chức Danh/
Ngày Vào Làm Việc không khớp đúng danh mục hiện có** sẽ bị **chặn cứng** —
không có ô tick, cột "Ghi chú" nêu rõ đúng lý do (VD "Vị Trí ... không hợp lệ
— phải là HO hoặc STORE", "Phòng Ban ... không có trong danh mục"). Không có
cách nào nhập được dòng lỗi qua — phải sửa lại đúng trong file Excel rồi tải
lên lại. Quy tắc đối chiếu:

- **Vị Trí** (`postype`) — bắt buộc, phải đúng `HO` hoặc `STORE` (không phân
  biệt hoa/thường).
- **Phòng Ban/Siêu Thị** (`dept`) — bắt buộc, phải khớp ĐÚNG TÊN đang có
  trong Quản Lý Danh Mục (Phòng Ban nếu Vị Trí=HO, Siêu Thị nếu Vị Trí=STORE;
  không phân biệt hoa/thường, tự chuẩn hoá về đúng chữ hoa/thường của danh
  mục khi ghi).
- **Chức Danh** (`jobtitle`) — tuỳ chọn (để trống hợp lệ, giống form tay),
  nếu có điền phải khớp đúng danh mục Chức Danh theo ĐÚNG Vị Trí (HO dùng
  danh mục Chức Danh Khối Văn Phòng, Siêu Thị dùng danh mục Chức Danh Siêu
  Thị).
- **Ngày Vào Làm Việc** (`startdate`) — tuỳ chọn, nếu có phải là ngày hợp lệ
  (ô Excel định dạng ngày thật hoặc chuỗi `YYYY-MM-DD`).
- **Khối/Ban** (`khoiban`) — tuỳ chọn, CHỈ áp dụng khi Vị Trí = HO (để trống
  hợp lệ ở Siêu Thị/Vị Trí tự thêm), ghi TÊN Khối/Ban (mục 7.2), tự dò lại
  đúng danh mục khi ghi.
- **Nhóm Phân Quyền** (`permgroups`, 9/2026) — tuỳ chọn, ghi TÊN 1 hoặc nhiều
  **Nhóm Phân Quyền** (Quản Trị → Phân Quyền, đã tạo sẵn), phân tách bằng
  dấu chấm phẩy (`;`) nếu gán nhiều nhóm cùng lúc (VD `Kế Toán;Quản Lý Kho`).
  Tên không khớp danh mục hiện có cũng bị chặn cứng như các cột khác. **Để
  trống = tài khoản mới KHÔNG có quyền gì** (giữ nguyên hành vi an toàn từ
  trước — trước đây import Excel hoàn toàn không có cách nào gán nhóm, admin
  phải tự vào sửa từng người sau khi import); có gán nhóm thì tài khoản
  nhận đúng quyền GỘP của (các) nhóm đó, giống hệt chọn nhóm ở form tạo tay
  (không có ô tuỳ chỉnh thêm/bớt quyền riêng như form tay — chỉ đúng 100%
  quyền của nhóm).

Dòng hợp lệ mới có ô tick "Nhập?" (hoặc chọn Bỏ qua/Ghi đè nếu username đã có
tài khoản, giống hành vi trùng lặp trước đây) — bấm **"✅ Xác Nhận Import"**
để tạo/ghi đè hàng loạt. Ghi đè (username đã có tài khoản) **KHÔNG BAO GIỜ**
đụng tới mật khẩu/Nhóm Phân Quyền/quyền hạn của tài khoản đã có — 2 cột
`pass`/`permgroups` chỉ có tác dụng với dòng tạo MỚI thật. So khớp "username
đã có tài khoản" (để đề xuất Ghi đè thay vì Thêm mới) nay chuẩn hoá Unicode
NFC như các cột khác (dept/jobtitle/khoiban/permgroups) — username có dấu
tiếng Việt gõ ở dạng tổ hợp khác (NFD) vẫn khớp đúng tài khoản đang có.

**Xác nhận khi ĐỔI TÊN ĐĂNG NHẬP lúc Sửa người dùng (10/2026)** — LỖI THẬT đã
vá theo báo cáo người dùng ("sửa 1 người dùng để cập nhật thông tin thì
không đăng nhập được"): trước đây ô "Tên đăng nhập" ở form Sửa hoàn toàn
không được bảo vệ — chỉ cần chạm nhầm/bàn phím điện thoại tự sửa 1 ký tự lúc
đang cập nhật các ô khác (SĐT, phòng ban...) là tên đăng nhập bị đổi ÂM THẦM,
người đó không còn đăng nhập được bằng tên cũ (hệ thống so tên đăng nhập
phân biệt HOA/thường tuyệt đối). Nay bấm "Lưu" khi đang SỬA 1 người dùng đã
có sẵn mà tên đăng nhập THẬT SỰ thay đổi so với bản đang lưu sẽ hiện hộp
thoại xác nhận nêu rõ tên CŨ/tên MỚI — bấm Huỷ để giữ nguyên (không lưu gì
cả) nếu chỉ là chạm/gõ nhầm, hoặc OK nếu THẬT SỰ muốn đổi tên đăng nhập của
người đó. Không hỏi khi tạo mới hoặc khi tên đăng nhập giữ nguyên. Đồng thời
2 ô "Tên đăng nhập"/"Mật khẩu" đã tắt gợi ý tự động của trình duyệt/bàn phím
điện thoại (autocomplete/autocapitalize/spellcheck) để giảm rủi ro bị tự ý
sửa nội dung ngoài ý muốn.

**Tên đăng nhập KHÔNG phân biệt hoa/thường (10/2026)** — sau đợt vá lỗi trên,
rà soát tiếp theo phát hiện gốc rễ sâu hơn: hệ thống trước đây so username
PHÂN BIỆT tuyệt đối hoa/thường ở đăng nhập (mật khẩu/TOTP/vân tay), trong khi
Import Excel Ghi Đè lại đã so KHÔNG phân biệt hoa/thường — 2 nơi lệch nhau
chính là nguyên nhân sâu xa của lỗi "đổi 1 ký tự hoa/thường là mất đăng
nhập". Đã đồng bộ: username giờ **KHÔNG phân biệt hoa/thường ở MỌI nơi** —
gõ "NV001", "nv001" hay "Nv001" đều đăng nhập được vào CÙNG 1 tài khoản (áp
dụng cho đăng nhập mật khẩu/TOTP bước 2/vân tay, lẫn API xác thực cho đối
tác ngoài). Hệ quả đi kèm: khi tạo/sửa tài khoản (tay hoặc Excel), 2 username
chỉ khác hoa/thường (VD "NV001" và "nv001") giờ bị coi là **TRÙNG** — hệ
thống báo lỗi "đã bị trùng... (không phân biệt hoa/thường)" và không cho lưu
cả 2 song song, tránh nhầm lẫn/lỗi đăng nhập tương tự về sau.

### 7.7b. Mã NV ↔ Tài Khoản (mới 11/2026)

**Hệ Thống → Quản Trị → 🆔 Mã NV ↔ Tài Khoản** (tab con, cùng hàng với Phân
Quyền/Người Dùng/Ma Trận Phân Quyền, **chỉ Quản Trị Viên** vào được, gác
cứng cả ở server) — đối chiếu **Mã Nhân Viên** (Hồ Sơ Nhân Sự) với **Tên
Đăng Nhập** (VPDT) cho từng hồ sơ đang **Đang làm/Nghỉ phép** (hồ sơ Nháp
chưa xác nhận Onboarding và Đã nghỉ việc không hiện ở màn này, không có ý
nghĩa đối chiếu tài khoản đăng nhập). Quy tắc hệ thống từ trước tới nay là
2 giá trị này **luôn phải trùng nhau**; màn này giúp Admin tìm nhanh những
chỗ chưa khớp, thay vì phải rà tay từng hồ sơ.

Màn tự quét ngay khi mở (hoặc bấm "🔄 Làm Mới" để quét lại), chia 3 nhóm:

- **✅ Đã khớp** — Tên Đăng Nhập = Mã Nhân Viên, đúng quy tắc, không cần làm
  gì.
- **⚠️ Lệch mã** — đã có tài khoản nhưng Tên Đăng Nhập KHÁC Mã Nhân Viên
  (thường là dữ liệu cũ, tạo trước khi có quy tắc này). Bấm tên nhân viên để
  mở thẳng hồ sơ ở "Hồ Sơ Nhân Sự" (xem/đối chiếu), hoặc bấm **"✏️ Sửa
  Mapping"** (11/2026) ngay tại dòng đó để đổi NGAY Tên Đăng Nhập cho khớp
  Mã Nhân Viên — xem chi tiết ngay dưới. **KHÔNG có thao tác HÀNG LOẠT** cho
  nhóm này (chỉ sửa được từng dòng một mỗi lượt bấm), vì đổi Tên Đăng Nhập
  của 1 tài khoản đang hoạt động là định danh được tham chiếu ở rất nhiều
  nơi khác trong hệ thống (người quản lý, người được giao việc, người tạo,
  người duyệt...).
- **❌ Chưa có tài khoản** — hồ sơ Hồ Sơ Nhân Sự chưa liên kết tài khoản nào.
  Đây là nhóm **DUY NHẤT** cho phép Admin chọn + **"🆕 Tạo Tài Khoản Cho Mục
  Đã Chọn"** hàng loạt ngay tại màn này.

Bộ lọc mặc định "Chỉ hiện vấn đề" (gộp Lệch mã + Chưa có tài khoản) — đổi
sang "Hiện tất cả hồ sơ" nếu cần xem luôn cả nhóm Đã khớp.

**Tạo hàng loạt tài khoản (nhóm "Chưa có tài khoản")**: tick checkbox từng
dòng cần tạo → bấm "🆕 Tạo Tài Khoản Cho Mục Đã Chọn" → màn xác nhận cho
chọn **Nhóm Phân Quyền** áp dụng chung cho mọi tài khoản tạo trong lượt này
qua ô tìm-kiếm-đa-chọn (gõ để lọc, chọn được NHIỀU nhóm cùng lúc — MỚI
11/2026, theo yêu cầu người dùng; trước đây chỉ chọn được 1 nhóm) — perms
tài khoản mới là HỢP (OR) của tất cả nhóm đã chọn, cùng cơ chế mergeGroupsBasePerms()
dùng ở form Người Dùng thường (để trống = không gán quyền nào, an toàn
nhất), và mỗi nhân viên có 1
khối riêng cho sửa **Phòng Ban/Chức Danh/Số Điện Thoại/Email** (gợi ý sẵn
từ Hồ Sơ Nhân Sự, sửa tự do) — **4 trường này CHỈ ghi vào tài khoản mới,
KHÔNG ghi ngược lại Hồ Sơ Nhân Sự**. Bấm "Tạo Tài Khoản":

- Tên đăng nhập = Mã Nhân Viên, mật khẩu mặc định `Brg@123456` (buộc đổi
  ngay lần đăng nhập đầu — dùng ĐÚNG cơ chế "buộc đổi mật khẩu" có sẵn cho
  mọi tài khoản mới, không có luồng riêng), tự liên kết tài khoản mới vào
  đúng hồ sơ Hồ Sơ Nhân Sự tương ứng.
- Quyền hạn tính từ Nhóm Phân Quyền đã chọn qua ĐÚNG hàm xử lý dùng chung
  cho mọi lượt tạo tài khoản khác (form thủ công, Nhập Excel mục 7.7, đặt
  lại mật khẩu) — không có luồng tính quyền riêng biệt ở đây.
- Kết quả hiện rõ bao nhiêu tài khoản tạo thành công, bao nhiêu bị bỏ qua
  kèm lý do (VD hồ sơ vừa được liên kết bởi thao tác khác, hoặc Mã Nhân
  Viên trùng Tên Đăng Nhập 1 tài khoản khác đang hoạt động — các trường hợp
  này cần Admin xử lý tay, không tự động xử lý).

**"✏️ Sửa Mapping" (nhóm "Lệch mã", 11/2026)** — bấm nút này ngay tại dòng
⚠️ Lệch mã cần xử lý, mở hộp thoại:

- **Mã Nhân Viên** (Hồ Sơ Nhân Sự) — hiển thị CHỈ ĐỌC, KHÔNG sửa được ở
  đây (theo đúng yêu cầu: màn này chỉ sửa MAPPING, không đụng tới Mã Nhân
  Viên).
- **Tên Đăng Nhập hiện tại** — hiển thị để đối chiếu.
- **Tên Đăng Nhập mới** — ô nhập, **gợi ý sẵn đúng bằng Mã Nhân Viên**
  (đúng quy tắc hệ thống), sửa lại được nếu thật sự cần một giá trị khác.

Bấm "✅ Xác Nhận Đổi Tên Đăng Nhập": hệ thống dùng **ĐÚNG cơ chế đổi tên
đăng nhập có sẵn** của hệ thống (y hệt khi sửa ở màn "👥 Người Dùng") — tự
chặn nếu tên mới đã có người khác đang dùng (báo lỗi rõ, không đổi gì),
và tự động cập nhật MỌI nơi đang tham chiếu tên đăng nhập cũ (người quản
lý, người duyệt, người được giao việc, hồ sơ nhân sự liên kết...). Dòng
tự chuyển sang "✅ Đã khớp" ngay sau khi xong. **Không áp dụng được cho
tài khoản "admin" gốc** (bị chặn cứng, dù lỡ có hồ sơ nào liên kết nhầm
với tài khoản này). Đây là thao tác sửa **TỪNG DÒNG MỘT** — không có nút
"sửa hàng loạt" cho nhóm Lệch mã, vì đổi tên đăng nhập cần xem kỹ từng
trường hợp.

**"🧹 Khoảng Trắng Dư Thừa (Dữ Liệu Cũ)" (11/2026)** — khối cảnh báo hiện
ngay dưới 4 thẻ thống kê (CHỈ hiện khi có phát hiện), quét **TOÀN BỘ**
Mã Nhân Viên/Tên Đăng Nhập hiện có trong hệ thống (không giới hạn Đang
làm/Nghỉ phép như bảng chính — kể cả hồ sơ Nháp/Đã nghỉ việc, hoặc 1 tài
khoản chưa từng liên kết hồ sơ nào) để tìm dữ liệu **CŨ** đã lỡ dính
khoảng trắng dư thừa (từ trước khi mục 7.7 "Nhập Excel Hồ Sơ Nhân Sự" tự
cắt khoảng trắng, hoặc do upload sai). Khoảng trắng hiển thị bằng dấu `·`
ngay trên mã/tên đăng nhập (cả ở khối cảnh báo lẫn ngay tại dòng tương
ứng trong bảng chính) để Admin thấy rõ vị trí dính lỗi.

- Mục **Tên Đăng Nhập**: CHỈ liệt kê, KHÔNG có nút tự sửa ở đây — vào
  "👥 Người Dùng" tự sửa tay, hoặc dùng "✏️ Sửa Mapping" (mục ngay trên)
  nếu hồ sơ đó đang ở nhóm "⚠️ Lệch mã".
- Mục **Mã Nhân Viên**: có nút **"✏️ Sửa Mã NV"** (11/2026, theo yêu cầu
  người dùng — "upload sai một số hồ sơ có dấu cách... sửa lại mã hồ sơ để
  có báo cáo chính xác") ngay tại dòng — bấm vào mở hộp thoại:
  - **Mã Nhân Viên hiện tại** — hiển thị để đối chiếu (khoảng trắng hiện
    bằng dấu `·`).
  - **Mã Nhân Viên mới** — ô nhập, **gợi ý sẵn đã cắt hết khoảng trắng**,
    sửa lại được nếu cần giá trị khác.

  Bấm "✅ Xác Nhận Đổi Mã Nhân Viên": đổi THẲNG `employeeCode` của Hồ Sơ
  Nhân Sự, đồng thời **tự động cập nhật MỌI nơi đang tham chiếu Mã Nhân
  Viên cũ** — hợp đồng lao động, chấm công, phép, lương, ca làm/đổi ca,
  và quy trình Onboarding/Offboarding liên quan. Chặn nếu Mã Nhân Viên mới
  đã trùng 1 hồ sơ khác (báo lỗi rõ, không đổi gì). **KHÔNG đụng tới các
  chuỗi mã đã sinh sẵn trong lịch sử** (VD mã hợp đồng `HDLD-BL 3900-1`) —
  những chuỗi đó giữ nguyên như đã phát sinh, chỉ field Mã Nhân Viên thật
  (dùng để tra cứu) được đổi. **Không thể hoàn tác tự động** sau khi xác
  nhận — chỉ dùng cho đúng trường hợp sửa lỗi dữ liệu (dính khoảng trắng/
  gõ sai), không dùng để đổi Mã Nhân Viên vì mục đích nghiệp vụ khác.

Cả "✏️ Sửa Mapping" và "✏️ Sửa Mã NV" đều là thao tác sửa **TỪNG DÒNG
MỘT** (không có nút "sửa hàng loạt") — đổi tên đăng nhập/Mã Nhân Viên cần
xem kỹ từng trường hợp, đặc biệt "✏️ Sửa Mã NV" có phạm vi cascade RỘNG
HƠN hẳn (7 collection khác, xem danh sách ở trên) nên càng cần thận trọng.

### 7.8. Cấu Hình Email

**Hệ Thống → Quản Trị → Cấu Hình Email** — cấu hình **toàn bộ** trên web (Host/
Port/Kiểu mã hoá/Email người gửi/Bật-tắt/Tài khoản đăng nhập SMTP), không cần
sửa `.env` hay khởi động lại server cho các thay đổi này. Có 3 nút chọn nhanh
kiểu mã hoá (Không mã hoá/TLS/SSL, tự đổi Port sang giá trị chuẩn tương ứng
25/587/465) và nút "Gửi Thử" để xác minh cấu hình đúng trước khi Lưu. Mặc định
hệ thống chỉ **mô phỏng** gửi email (ghi Nhật ký hệ thống, không gửi thật) cho
tới khi nhập SMTP Server ở màn này.

**Đồng bộ Port ↔ Mã Hoá 2 CHIỀU** (10/2026, vá tương thích Postfix port 465):
bấm 1 trong 3 nút mã hoá tự nhảy Port sang giá trị chuẩn (như trên), VÀ NGƯỢC
LẠI — tự gõ thẳng đúng 1 trong 3 Port chuẩn (25/587/465) vào ô Port cũng tự
chọn giúp đúng kiểu mã hoá khớp Port đó (VD gõ `465` tự bật "SSL"). Trước đây
chỉ đồng bộ 1 chiều (mã hoá → port), nên admin gõ thẳng Port 465 mà không bấm
nút SSL sẽ giữ nguyên mã hoá mặc định STARTTLS — kết hợp "Port 465 + STARTTLS"
SAI với chuẩn SMTPS (465 luôn là "implicit TLS" — mã hoá ngay từ khi kết nối,
khác hẳn STARTTLS/587 là kết nối thường rồi nâng cấp mã hoá sau) khiến gửi
email treo/lỗi bắt tay mà không rõ nguyên nhân — đúng triệu chứng khi tích
hợp với 1 Postfix gateway nội bộ lắng nghe ở port 465. Gõ 1 Port tuỳ chỉnh
khác (không khớp 25/587/465, VD relay nội bộ dùng 2525) thì giữ nguyên mã hoá
đang chọn, không tự đổi.

**Chấp nhận chứng chỉ TLS tự ký** — checkbox ngay dưới khối Mã Hoá Kết Nối.
Bật khi máy chủ SMTP nội bộ (VD Postfix tự dựng) dùng chứng chỉ TLS **tự ký**
(self-signed, chưa có chứng chỉ do CA công cộng cấp) — mặc định nodemailer từ
chối kết nối tới chứng chỉ này (lỗi "self signed certificate"). Mặc định tắt
(an toàn hơn, vẫn kiểm tra chứng chỉ bình thường) — chỉ bật khi admin xác nhận
rõ đây là máy chủ SMTP nội bộ tin cậy.

**Gửi Thử hiện lỗi SMTP thật** — khi "Gửi Thử" thất bại, màn hình hiện thẳng
thông báo lỗi THẬT từ máy chủ SMTP (VD "self signed certificate", "Greeting
never received", sai tài khoản/mật khẩu...) thay vì câu chung "kiểm tra lại
log server" như trước — admin không cần quyền SSH vào máy chủ vẫn tự chẩn
đoán được nguyên nhân.

**Loại Email Gateway (preset Postfix/Exchange/Exchange Online/Exchange EWS/
Gmail/Tuỳ Chỉnh)** (10/2026, yêu cầu người dùng có cả Postfix nội bộ VÀ 1 hệ
thống Exchange yêu cầu xác thực — cập nhật thêm "Exchange Online (Graph API)"
khi người dùng làm rõ muốn cơ chế "access mailbox trực tiếp" cho Exchange
Online, không phải SMTP port 587, rồi cập nhật tiếp "Exchange (EWS)" khi người
dùng làm rõ muốn 1 cách "access mailbox trực tiếp" khác qua HTTPS nhưng xác
thực TRỰC TIẾP bằng mailbox (không cần đăng ký Azure AD App như Graph API) —
và muốn GIỮ LẠI cả 3 lựa chọn Exchange song song — cùng Gmail) — 6 nút chọn
nhanh ngay đầu form, tự điền gợi ý đúng Host/Port/Mã Hoá/Yêu Cầu Xác Thực theo
từng loại. **Lưu ý quan trọng**: hệ thống vẫn chỉ gửi qua **1 cấu hình DUY
NHẤT tại 1 thời điểm** (không phải chọn gateway riêng cho từng email gửi đi)
— các nút này chỉ là "mẫu điền nhanh" giúp admin không phải tự tra cứu đúng
thông số chuẩn của từng loại, tránh lặp lại lỗi Postfix port 465 đã vá ở
trên.

- **Postfix** — relay nội bộ theo IP nguồn, **THƯỜNG KHÔNG cần xác thực**
  (khác hẳn Exchange/Gmail) — preset điền Port 465 + SSL, **không ép** bật ô
  "Yêu cầu xác thực" (admin tự quyết định, vẫn bật được nếu Postfix có cấu
  hình SASL riêng).
- **Exchange (SMTP)** — **LUÔN yêu cầu xác thực** (SMTP AUTH) — xác thực
  **TRỰC TIẾP vào 1 mailbox** dùng để gửi (không gửi ẩn danh được qua
  Exchange). Preset điền Port 587 + TLS (STARTTLS) và **ép bật + khoá cứng**
  ô "Yêu cầu xác thực" (không cho tắt nhầm). Tài Khoản SMTP = địa chỉ email
  **đầy đủ** của mailbox (VD `notify@yourcompany.com`), Mật Khẩu SMTP = mật
  khẩu đăng nhập mailbox đó. **KHÔNG dùng port 25** cho Exchange — port 25
  trên Exchange chỉ dành cho relay giữa server mail/anonymous relay theo IP
  nguồn, không áp dụng xác thực tài khoản ở port này (đây chính là lý do
  "gửi trực tiếp qua port 25" không xác thực/không gửi được). Dùng cho
  Exchange on-premise hoặc tenant Exchange Online còn bật Basic Auth/SMTP
  AUTH.
- **Exchange Online (Graph API)** — **PHƯƠNG THỨC GỬI THỨ 2, hoàn toàn khác
  SMTP** — "access mailbox trực tiếp" bằng OAuth2 app-only (client
  credentials flow), KHÔNG qua port 587/SMTP AUTH, gọi thẳng Microsoft Graph
  REST API (xem `lib/graphMailer.js`) — đúng cách Microsoft khuyến nghị hiện
  nay cho Exchange Online vì nhiều tenant đang hạn chế/ngừng dần Basic Auth
  SMTP AUTH. Khi chọn, form ẩn hẳn toàn bộ khối SMTP (Host/Port/Mã hoá/Xác
  thực) và hiện khối riêng **"Cấu Hình Microsoft Graph API"** với 4 ô:
  - **Tenant ID** + **Client ID** (Application ID) — lấy từ 1 **Azure AD App
    Registration** (Azure Portal → App Registrations → New registration).
  - **Client Secret** — tạo tại "Certificates & secrets" của app đó (write-
    only như mật khẩu SMTP — để trống khi sửa = giữ nguyên secret đã lưu).
  - **Mailbox Người Gửi (UPN)** — địa chỉ email mailbox sẽ gửi thay (VD
    `notify@yourcompany.com`).
  Bắt buộc vào "API permissions" của app, thêm quyền **ỨNG DỤNG** (Application
  permission, **không phải** Delegated) **"Mail.Send"** của Microsoft Graph,
  rồi bấm **"Grant admin consent"** — thiếu bước cấp quyền này, "Gửi Thử" sẽ
  báo lỗi quyền truy cập dù Tenant/Client ID/Secret đều đúng. Lựa chọn
  **"Exchange (SMTP)"** ở trên **vẫn được giữ nguyên** làm phương thức riêng
  — 2 lựa chọn Exchange tồn tại song song, không thay thế nhau, admin tự
  chọn đúng cách tenant của mình đang hỗ trợ.
- **Exchange (EWS)** — **PHƯƠNG THỨC GỬI THỨ 3**, cũng "access mailbox trực
  tiếp" qua HTTPS như Graph API ở trên, nhưng xác thực **TRỰC TIẾP bằng tài
  khoản/mật khẩu của chính mailbox** dùng để gửi (HTTP Basic Auth, SOAP
  `CreateItem` — xem `lib/ewsMailer.js`) — **KHÔNG cần đăng ký Azure AD App**
  như Graph API, đơn giản hơn hẳn, nhưng vẫn **không dùng port 587** như
  SMTP thường. Khi chọn, form ẩn hẳn khối SMTP lẫn khối Graph API, hiện khối
  riêng **"Cấu Hình Exchange Web Services (EWS)"** với 4 ô:
  - **EWS URL** — địa chỉ endpoint EWS (VD
    `https://mail.yourcompany.com/EWS/Exchange.asmx` cho Exchange on-premise,
    hoặc URL EWS riêng của dịch vụ mail tương thích Exchange khác).
  - **Tài Khoản Mailbox (UPN)** — địa chỉ email đầy đủ của mailbox dùng để
    gửi (VD `notify@yourcompany.com`).
  - **Mật Khẩu Mailbox** — mật khẩu đăng nhập CHÍNH mailbox đó (write-only
    như mật khẩu SMTP/Client Secret Graph API — để trống khi sửa = giữ
    nguyên mật khẩu đã lưu).
  - **Chấp nhận chứng chỉ TLS tự ký (self-signed)** — bật nếu máy chủ Exchange
    on-premise/EWS nội bộ chưa có chứng chỉ do CA công cộng cấp (RIÊNG của
    khối EWS, khác hẳn ô cùng tên của SMTP — 2 khối cấu hình độc lập). **BẮT
    BUỘC phải bật đúng** nếu đúng tình huống này — người dùng xác nhận
    (10/2026) máy chủ Exchange on-premise thật của họ dùng chứng chỉ tự ký:
    nếu không bật, MỌI lượt gửi EWS sẽ luôn thất bại ngay ở tầng TLS
    ("self-signed certificate") dù EWS URL/tài khoản/mật khẩu đều đúng, vì
    `lib/ewsMailer.js` mặc định vẫn kiểm tra chứng chỉ bình thường (an toàn
    hơn — chỉ tắt khi admin chủ động xác nhận).
  Dùng cho **Exchange on-premise** hoặc dịch vụ mail **tương thích giao thức
  Exchange** khác tự lưu trữ EWS endpoint riêng (VD **AWS WorkMail** — cùng
  giao thức EWS, chỉ khác URL endpoint theo vùng/tổ chức đã đăng ký). **Lưu ý
  quan trọng**: Microsoft đang dần **NGỪNG hỗ trợ EWS cho Exchange Online**
  (dự kiến hết năm 2026) — EWS vẫn hoạt động tốt và không bị ảnh hưởng cho
  Exchange on-premise/AWS WorkMail, nhưng KHÔNG nên chọn cách này cho
  Exchange Online lâu dài (dùng **"Exchange Online (Graph API)"** ở trên cho
  trường hợp đó).
- **Gmail** — cũng **LUÔN yêu cầu xác thực**. Preset điền sẵn Host
  `smtp.gmail.com` + Port 465 + SSL, ép bật + khoá ô xác thực. Từ 2022 Google
  đã chặn đăng nhập SMTP bằng mật khẩu Gmail thường — phải bật **Xác minh 2
  bước (2FA)** cho tài khoản Google rồi tạo **"Mật khẩu ứng dụng"** (App
  Password, chuỗi 16 ký tự) tại `myaccount.google.com/apppasswords`, dùng mã
  đó làm Mật Khẩu SMTP (không dùng mật khẩu đăng nhập Gmail thường).
- **Khác / Tuỳ Chỉnh** — không áp đặt gì, giữ nguyên giá trị đang có, mở
  khoá lại ô "Yêu cầu xác thực" nếu trước đó đang ở Exchange/Gmail — dùng
  cho nhà cung cấp SMTP khác (SendGrid, SES, Mailgun...) hoặc 1 cấu hình
  Postfix/Exchange đặc biệt không theo mặc định ở trên.

Bấm nút preset chỉ điền gợi ý khi admin **chủ động bấm** — khi tải lại 1 cấu
hình đã lưu trước đó, hệ thống chỉ đồng bộ lại giao diện (nút đang chọn, khoá/
mở ô xác thực) theo đúng loại đã lưu, **không ghi đè** Host/Port/Mã hoá thật
đang chạy.

**🔔 Thông Báo Email Phê Duyệt** — cho phép admin **tắt riêng** từng loại
email liên quan phê duyệt theo từng module, mà không đụng gì tới cấu hình SMTP
ở trên. Lý do: nhiều người đã thấy hồ sơ chờ duyệt qua Hộp Thư Phê Duyệt (mục
2.2) nên email "Cần phê duyệt" thường trùng lặp/gây spam, trong khi email "Kết
quả duyệt" (gửi người trình, vốn không theo dõi Hộp Thư) vẫn cần thiết — 2
nhóm sự kiện (family) tắt/bật **độc lập nhau**:

- **Cần phê duyệt** (`approvalNeeded`) — email gửi người duyệt khi có hồ sơ
  mới chờ xử lý. Mặc định **TẮT** cho module chưa từng cấu hình.
- **Kết quả duyệt** (`result`) — email gửi người trình khi hồ sơ được
  duyệt/từ chối. Mặc định **BẬT** cho module chưa từng cấu hình.

Module nào chưa có điểm gọi email tương ứng trong code thì ô đó hiện disabled
kèm ghi chú. **An toàn khi chưa cấu hình**: nếu admin chưa từng mở màn này để
Lưu, hệ thống **fail-open** — email vẫn gửi như hành vi gốc; chỉ khi admin đã
lưu rõ ràng giá trị tắt thì email mới thực sự bị chặn (vẫn ghi đầy đủ 1 dòng
Nhật ký hệ thống, chỉ khác không tốn lượt gọi SMTP thật).

**"Cần phê duyệt (Đề Nghị Thanh Toán)" — ô riêng (11/2026)**: nằm cùng dòng
🛒 Văn Phòng nhưng là ô **ĐỘC LẬP** với "Cần phê duyệt" của Mua/Sửa Chữa/Đầu Tư
(`officeReqs`) — bật/tắt ô này KHÔNG ảnh hưởng ô kia. Lý do tách riêng: Đề
Nghị Thanh Toán có quy trình duyệt theo bước/phòng ban khác (`paymentDeptWorkflows`)
và trước bản 11/2026 **CHƯA TỪNG gửi email "Cần phê duyệt" ở bất kỳ điểm nào**
dù đã có quy trình duyệt từ lâu — nay đã bổ sung đủ cả lúc "📨 Chuyển Xác Nhận
Thanh Toán" (gửi người duyệt Bước 1) và mỗi lần Duyệt mà quy trình còn chuyển
tiếp bước (gửi đúng người duyệt bước kế tiếp).

**Mẫu nội dung email "Cần phê duyệt" — DÙNG CHUNG cho TOÀN BỘ ~13 module có
phê duyệt (11/2026, theo yêu cầu người dùng)**: mọi email `approvalNeeded`
(Đăng Ký Xe/Tài Liệu/Giấy Phép/Văn Phòng/Văn Phòng Phẩm/Văn Bản Trình/Hợp
Đồng — kể cả Phụ Lục/Phòng Họp/Góc Chia Sẻ/Phê Duyệt Giá IT/Vận Hành) đều
dựng theo 1 khuôn cố định DUY NHẤT, không còn mỗi module tự viết câu văn
riêng:

```
Kính gửi Anh/Chị <tên người duyệt>,

Hệ thống Văn phòng điện tử thông báo Anh/Chị có một phiếu cần xử lý với
thông tin như sau:

- Loại phiếu: <VD: Đăng Ký Xe, Tài Liệu, Hợp Đồng...>
- Số phiếu: <mã hồ sơ>
- Trích yếu: <nội dung tóm tắt hồ sơ>
- Người tạo: <họ tên> – <phòng ban>
- Ngày tạo: <ngày giờ tạo>
- Bước hiện tại: <tên/số bước quy trình>
- Yêu cầu: Phê duyệt
- Hạn xử lý: <nếu module có SLA thật, hiện tại chỉ Văn Bản Trình có — còn
  lại hiện "Không quy định">
- Mức độ: <chỉ Văn Bản Trình có field Độ Khẩn thật — còn lại hiện "Thường">

Anh/Chị vui lòng truy cập đường dẫn dưới đây để xem chi tiết và xử lý phiếu:

🔗 Xem trực tiếp hồ sơ (yêu cầu đăng nhập): <link thật>

Trân trọng,
Hệ thống Văn phòng số – Công ty HCRC
```

Xưng tên người nhận: nếu bước đó CHỈ có 1 người duyệt thì xưng đúng tên
người đó; nếu có NHIỀU người cùng duyệt 1 bước thì xưng chung "Anh/Chị"
(không đoán sai/chỉ nêu 1 trong nhiều tên — hạ tầng gửi email hiện gửi 1
lượt chung cho cả nhóm, chưa tách riêng từng người). Mẫu này CHỈ áp dụng
đúng email "Cần phê duyệt" — các email khác (Kết quả duyệt, Chuyển Tiếp Xin
Ý Kiến, Đề Xuất Thay Thế Tệp, Ticket IT...) vẫn giữ nguyên nội dung như cũ.

**🔗 Link truy cập trực tiếp (từ 10/2026, MỞ RỘNG 11/2026)**: TOÀN BỘ email
phê duyệt — "Kết quả duyệt" (`result`), "Cần phê duyệt" (`approvalNeeded`),
VÀ 15 sự kiện đặc thù khác (Chuyển Tiếp Xin Ý Kiến, Xin Ý Kiến, Đề Xuất Thay
Thế Tệp, Ticket IT, Giá IT khẩn cấp, Áp Giá, Yêu Cầu Bổ Sung...) — đều tự kèm
1 link cuối nội dung, dạng `https://<domain>/?gotoModule=<tab>&code=<mã hồ
sơ>`. Bấm vào link này giờ không chỉ đưa tới đúng tab mà còn **tự mở thẳng
đúng modal xem/xử lý của chính hồ sơ đó** (sau khi đăng nhập xong nếu chưa
đăng nhập; link **luôn đòi đăng nhập**, không có cơ chế xem trước khi đăng
nhập) — không còn phải tự tìm mã hồ sơ trong danh sách như trước. Riêng
Phòng Họp (chưa có màn "xem chi tiết 1 phiếu" nào trong hệ thống) chỉ dừng
ở mức chuyển đúng tab, chưa mở thẳng modal được.

**🔗 Link truy cập trực tiếp cho email NHẮC HẠN tự động (Giai đoạn 4, 11/2026)**:
toàn bộ 9 job định kỳ (cron) nhắc hạn/quá hạn — Hợp Đồng, Giấy Phép, Phê Duyệt
IT, Gia Hạn Dịch Vụ CNTT, Hợp Đồng Lao Động, Thanh Toán, Kỳ Báo Cáo Định Kỳ,
Onboarding/Offboarding quá hạn, Quá Hạn Xử Lý (Văn Bản Trình/Hợp Đồng) — cũng
tự kèm link tương tự ở cuối nội dung email, **NHƯNG CẦN CẤU HÌNH THÊM 1 BIẾN
MÔI TRƯỜNG** `APP_BASE_URL` (xem `.env.example`, VD
`APP_BASE_URL=https://vpdt.congty.com`) vì job chạy nền (cron) không có sẵn
domain thật như email gửi lúc có người bấm nút trên giao diện. **Nếu CHƯA cấu
hình `APP_BASE_URL`**: email vẫn gửi đầy đủ như trước, chỉ là KHÔNG có link
đi kèm (không lỗi, không ảnh hưởng gì khác) — cấu hình xong và khởi động lại
server (`pm2 restart`) thì các lần gửi SAU đó tự có link, không cần làm gì
thêm. Hầu hết các job này mở thẳng đúng modal xử lý (tái dùng các opener đã
có ở Giai đoạn 1-3); 2 trường hợp CHƯA có modal "xem 1 hồ sơ" phù hợp
(Thanh Toán — chỉ có form Sửa dành riêng cho người tạo; Phòng Họp — chưa có
màn xem chi tiết) thì link chỉ dừng ở mức chuyển đúng tab/sub-tab liên quan,
người dùng tự tìm hồ sơ trong danh sách hiện ra.

**🔔 Thông Báo Email (cá nhân, Hồ Sơ Cá Nhân, từ 10/2026)** — KHÁC lớp admin
TOÀN CỤC ở trên (áp dụng cho mọi người cùng lúc): mỗi người tự bật/tắt nhận
email "Cần phê duyệt" theo từng phân hệ CHO RIÊNG MÌNH, qua tab mới **"🔔
Thông Báo Email"** trong modal "⚙️ Cá Nhân Hóa & Cập Nhật Thông Tin" (góc trên
bên phải, click tên tài khoản). Luôn hiện đủ **27 phân hệ** cho MỌI tài khoản
(không lọc theo quyền phê duyệt thật đang có — tránh phải tự dò quy trình
duyệt động theo phòng ban/chức danh của từng phân hệ, vốn phức tạp và không
đồng nhất giữa các module), mặc định **tick sẵn (BẬT)**. Bỏ tick 1 dòng ->
không còn nhận email của phân hệ đó nữa — **không ảnh hưởng tới người khác**
cũng đang nhận email đó.

**Mở rộng 11/2026** (từ 17 lên 27 phân hệ): 17 phân hệ gốc chỉ che được email
"Cần phê duyệt" của luồng phê duyệt (client-side) — **không ảnh hưởng** tới
email "Kết quả duyệt" (vẫn gửi đầy đủ nếu chính người đó là người trình hồ
sơ). 10 phân hệ MỚI là các **job CRON chạy nền phía server** (gửi thẳng
không qua luồng phê duyệt, trước đây không ai tự tắt được): "📋 Kiểm Soát
Hàng Hóa (Cảnh báo Ngưỡng Tồn)", "⏰ Quá Hạn Xử Lý Phê Duyệt", "📑 Nhắc Hạn
Hợp Đồng", "🧑‍💼 Quá Hạn Công Việc Onboarding/Offboarding", "🖥️ Nhắc Hạn Chờ
Xử Lý Hỗ Trợ IT", "🔄 Nhắc Gia Hạn Dịch Vụ CNTT", "👔 Nhắc Hạn Hợp Đồng Lao
Động", "📜 Nhắc Hạn Giấy Phép", "💵 Nhắc Hạn Thanh Toán", "📊 Nhắc Hạn Nộp
Báo Cáo Định Kỳ" — bỏ tick 1 dòng trong số này thì KHÔNG còn nhận riêng loại
nhắc hạn/cảnh báo đó nữa, các job khác và luồng phê duyệt không bị ảnh hưởng.

2 lớp bật/tắt (admin toàn cục + cá nhân) độc lập, cộng dồn — CHỈ áp dụng cho
17 phân hệ gốc (luồng phê duyệt): admin tắt hẳn 1 phân hệ thì không ai nhận
được nữa bất kể cấu hình cá nhân; admin để bật thì mới tới lượt cấu hình cá
nhân của từng người quyết định. 10 phân hệ mới (job cron) CHỈ có đúng 1 lớp
cá nhân, không có lớp admin toàn cục tương ứng.

### 7.9. API Đối Tác Ngoài (ExtAuth)

`lib/externalAuth.js` + `routes/externalAuthAdmin.js` (quản lý key, admin-only,
mount tại `/api/admin/external-api-keys`) + `routes/externalAuthVerify.js`
(API thật cho hệ thống ngoài gọi, mount tại `/api/external/...`) cho phép 1
ứng dụng **ngoài** hệ thống xác thực (hoặc đồng bộ danh bạ) người dùng HCRC
Workspace mà không cần tự lưu mật khẩu người dùng:

- `POST /api/external/verify-credentials` — xác thực 1 cặp tài khoản/mật khẩu
  HCRC Workspace, trả lời đúng/sai. **Không cấp phiên đăng nhập** (không trả
  cookie/JWT) — chỉ trả lời có đúng mật khẩu hay không, dùng cho ứng dụng khác
  muốn "đăng nhập hộ" bằng đúng tài khoản HCRC.
- `GET /api/external/users` — đồng bộ danh bạ nhân sự cơ bản (username/tên/
  điện thoại/email/phòng ban/chức danh/**mã siêu thị**) — chỉ trả field công
  khai nội bộ, **không bao giờ** kèm mật khẩu/PIN dù đã hash. Trường
  `storeCode` (12/2026, theo yêu cầu người dùng) tái dùng NGUYÊN "Mã Điểm" đã
  cấu hình sẵn ở Danh Mục Siêu Thị (dùng chung cho API Tồn Kho đối tác
  BRGMART) theo đúng phòng ban/siêu thị của nhân viên — `null` nếu nhân viên
  Văn phòng hoặc siêu thị đó chưa được cấu hình Mã Điểm.

**Cấp/thu hồi key (admin)**: vào màn quản lý API key (Hệ Thống → Quản Trị) —
tạo key mới sinh 1 chuỗi ngẫu nhiên dạng `hcrc_` + 64 ký tự hex, **chỉ hiển thị
đúng 1 lần lúc tạo** (DB chỉ lưu bcrypt hash, không đọc lại được key thật kể cả
có toàn quyền truy cập DB) — phải copy lại ngay (nút "📋 Sao chép") và giao cho
bên tích hợp. Mỗi key có thể khai báo thêm **danh sách IP/CIDR được phép gọi**
(`allowedIps`, tuỳ chọn) — để trống = không hạn chế IP, key đúng gọi từ đâu
cũng được; khai báo rồi thì request từ IP ngoài danh sách bị chặn (403) dù key
đúng.

4 hành động cho 1 key đang **hoạt động**: **Sửa IP** (đổi `allowedIps`), **🔄
Tạo lại key** (từ v22.1 — xoay vòng bí mật mà KHÔNG mất lịch sử/allowedIps đã
cấu hình: key CŨ ngừng hoạt động NGAY LẬP TỨC, hộp hiện key mới bật lại kèm
nút "📋 Sao chép", phải cập nhật lại cho bên tích hợp ngay), và **Thu hồi**
(dừng vĩnh viễn, không có "kích hoạt lại"). 1 hành động cho key **đã thu hồi**:
**🗑️ Xóa** (từ v22.1 — xoá hẳn khỏi bảng hiển thị để dọn dẹp các key cũ tồn
đọng lâu ngày; Nhật ký hệ thống vẫn còn nguyên, không mất dấu vết) — chỉ xoá
được key ĐÃ thu hồi, buộc đi qua bước Thu hồi (đã có xác nhận riêng) trước khi
xoá, tránh bấm nhầm xoá luôn 1 key ứng dụng ngoài đang dùng.

Giới hạn số lần gọi: `EXTERNAL_AUTH_RATE_LIMIT_MAX` trong `.env` (mặc định
300 lần/15 phút/IP) — xem `Huong-dan-trien-khai-PM2-Nginx.md` để chỉnh khi cần.

> Một tài liệu đặc tả API đầy đủ (định dạng request/response, mã lỗi...) đã
> được soạn riêng cho đối tác trong 1 phiên làm việc trước (dạng Artifact) —
> mục này chỉ tóm tắt góc nhìn cấu hình/quản trị, không lặp lại toàn bộ đặc tả
> API ở đây.

### 7.10. Chứng Chỉ TLS/HTTPS (10/2026)

**Hệ Thống → Quản Trị → 🔒 Chứng Chỉ TLS/HTTPS** (`routes/adminTlsCert.js` +
`lib/tlsCertManager.js`) cho phép server **tự phục vụ HTTPS trực tiếp**
(không cần đặt Nginx trước) — team IT tải Private Key + Certificate (kèm CA
Chain tuỳ chọn) ngay từ giao diện web, không cần SSH/copy file tay. Dành cho
server triển khai theo track PM2-only (`Huong-dan-trien-khai-PM2.md`, mục
11.8) — server triển khai theo track PM2+Nginx (đã có HTTPS qua Nginx) không
cần dùng tới màn này.

- **Validate thật trước khi lưu**: dùng đúng `tls.createSecureContext()` —
  cơ chế Node.js dùng để khởi động HTTPS thật — để kiểm tra Private Key có
  khớp Certificate hay không. Lệch key/cert hoặc PEM sai định dạng bị chặn
  NGAY, không lưu file nào, hiển thị lỗi rõ cho admin tự sửa.
- **Áp dụng bằng RESTART THỦ CÔNG**: tải lên THÀNH CÔNG chỉ ghi file xuống
  `server/certs/` — KHÔNG tự bật/đổi HTTPS đang chạy ngay. Phải chạy
  `pm2 restart` để chứng chỉ mới có hiệu lực. Màn hình hiển thị rõ 2 trạng
  thái khác nhau: "đã có chứng chỉ trên đĩa nhưng CHƯA restart" so với "HTTPS
  ĐANG CHẠY THẬT tại cổng...".
  - Cổng HTTPS **không** gán sẵn như HTTP (`PORT`) mà đặt riêng qua biến môi
    trường `.env` **`HTTPS_PORT`** (nên dùng cổng không đặc quyền, ví dụ
    `3443` — tránh 443 vì cần quyền root/`setcap`).
- **Write-only — không xem lại được Private Key**: cùng nguyên tắc mật khẩu
  SMTP/Microsoft Graph/EWS ở mục 7.8 — sau khi lưu, không có API/màn hình nào
  trả lại nội dung private key đã tải lên (kể cả báo lỗi). Mất file gốc thì
  phải tạo/xin cấp lại chứng chỉ mới, không có cách khôi phục.
- **Xoá chứng chỉ**: nút "🗑️ Xoá Chứng Chỉ Đang Lưu" — cũng cần restart để
  server quay lại chạy thuần HTTP; HTTPS đang chạy (nếu có) vẫn giữ nguyên
  chứng chỉ CŨ cho tới lần restart kế tiếp (không tắt giữa chừng).
- **Không ảnh hưởng HTTP hiện có**: listener HTTPS là THÊM VÀO, cổng HTTP
  (`PORT`) vẫn luôn chạy song song — bật/chưa bật tính năng này không ảnh
  hưởng gì tới các kết nối HTTP đang dùng.
- Admin-only (`perms.admin`), dùng chung bucket rate-limit upload toàn hệ
  thống (`lib/uploadRateLimiter.js`), mọi lượt tải/xoá đều ghi Nhật Ký Hệ
  Thống (module `SYSTEM`) KHÔNG kèm nội dung PEM.

### 7.11. Chứng Chỉ Tin Cậy (CA Ngoài) (10/2026)

**Hệ Thống → Quản Trị → 🔗 Chứng Chỉ Tin Cậy (CA Ngoài)** (`routes/
adminTrustedCa.js` + `lib/trustedCaManager.js`) — **chiều NGƯỢC LẠI** với mục
7.10 ngay trên: đây là khi server tự làm **CLIENT** gọi API sang 1 hệ thống
khác (dsmart16, DSmart API/Mua Hàng BAS, hay tích hợp mới sau này) qua HTTPS,
không phải server tự phục vụ HTTPS. Nếu hệ thống đích dùng chứng chỉ CA công
khai (Let's Encrypt/DigiCert...) thì không cần dùng màn này — Node đã tự tin
sẵn. Chỉ cần dùng khi hệ thống đích dùng chứng chỉ do **CA nội bộ công ty**
cấp.

- **Cơ chế**: dùng biến môi trường `NODE_EXTRA_CA_CERTS` của Node.js (có
  sẵn, không phải tính năng tự viết) — trỏ tới 1 file chứa các chứng chỉ CA
  bổ sung, áp dụng tự động cho **cả `fetch()` lẫn module `https`** mà
  **KHÔNG cần sửa 1 dòng code nào** ở `lib/ewsMailer.js`/`lib/
  dsmartApiClient.js`/`jobs/operationOrderApiSync.js` hay bất kỳ tích hợp
  mới nào sau này — đã kiểm chứng thật (dựng 1 CA nội bộ giả lập + server
  HTTPS ký bằng CA đó, xác nhận request thất bại khi KHÔNG có biến này và
  thành công khi CÓ, cho cả 2 cách gọi).
- **Validate nghiêm**: chỉ chấp nhận chứng chỉ **CA** thật (X509v3 Basic
  Constraints CA:TRUE, kiểm bằng `crypto.X509Certificate`) — tải nhầm 1
  chứng chỉ SERVER/LEAF (VD export nhầm cert của chính website đích) bị từ
  chối ngay, không lưu (tải nhầm sẽ không có tác dụng gì nếu lọt qua). 1 file
  tải lên có thể chứa NHIỀU CA ghép (VD gốc + trung gian) — tự tách thành
  từng entry riêng để quản lý/xoá độc lập.
- **KHÔNG nhạy cảm** — khác hẳn private key TLS (mục 7.10): chứng chỉ CA là
  dữ liệu CÔNG KHAI, admin có thể xin trực tiếp team hạ tầng/CA nội bộ công
  ty mà không lo lộ bí mật gì.
- **Áp dụng bằng restart + cấu hình 1 LẦN qua `ecosystem.config.js`**: biến
  `NODE_EXTRA_CA_CERTS` chỉ được Node đọc lúc khởi động, **không đặt được
  qua `server/.env`** (dotenv set quá trễ, đã kiểm chứng thật) — phải là
  biến môi trường thật của tiến trình PM2 lúc khởi chạy. `ecosystem.config.js`
  (trong repo) đã có sẵn dòng này trong khối `env`, trỏ cố định tới
  `server/certs/trusted-ca-bundle.pem` — chỉ cần dùng
  `pm2 start ecosystem.config.js` (không phải `pm2 start server.js` trực
  tiếp) rồi `pm2 restart` sau mỗi lần thêm/xoá CA qua UI. Màn hình tự chẩn
  đoán và báo rõ tiến trình hiện tại đã cấu hình đúng hay chưa.
- Admin-only (`perms.admin`), dùng chung bucket rate-limit upload toàn hệ
  thống, mọi lượt thêm/xoá đều ghi Nhật Ký Hệ Thống (module `SYSTEM`).

### 7.12. Tải Mẫu/Nhập/Xuất Excel cho "Quy Trình & Phê Duyệt" + "Nghiệp Vụ
Nâng Cao" (10/2026)

6 màn cấu hình quy trình/phê duyệt (vốn chỉ nhập tay từng dòng, nhiều công
ty cấu hình hàng chục-hàng trăm dòng) nay đều có bộ 3 nút **⬇️ Tải Mẫu / 📥
Nhập Excel / 📊 Xuất Excel** giống khuôn danh mục object đã có (xem mục 7.x
Quản Lý Danh Mục) — CHỈ parse/validate ở server, việc gộp vào CSDL + lưu
làm ở client (tái dùng đúng hàm lưu hiện có, không tạo luồng ghi mới):

1. **🛠️ Định Nghĩa Các Mẫu Bước Phê Duyệt** (Hệ Thống → Quy Trình & Phê
   Duyệt) — mỗi MÃ WF 1-nhiều dòng (1 dòng/bước), cột `Mã WF/Tên Quy Trình/
   Thứ Tự Bước/Tên Bước/Nhãn Hành Động`. Nhập lại tự SẮP XẾP theo Thứ Tự
   Bước (không cần đúng thứ tự dòng trong Excel), báo lỗi nếu trùng Thứ Tự
   Bước trong cùng mã hoặc mã không có bước nào. Cảnh báo riêng khi đổi SỐ
   BƯỚC của 1 mẫu đang được phòng ban khác dùng (tái dùng
   `collectWorkflowTemplateUsages()` có sẵn).
2. **🏬 Quy Trình Đặt Hàng Siêu Thị** và **🏪 QT Giá Bán Buôn (Siêu Thị)**
   (Hệ Thống → Nghiệp Vụ Nâng Cao) — Mixed Approval Rules không có khoá tự
   nhiên nên dùng cột **"Mã Rule"**: khớp đúng ID đang có → THAY THẾ dòng
   đó; để trống hoặc gõ mã không khớp ai → TẠO MỚI (tự cấp id kế tiếp,
   nhiều dòng trống trong cùng 1 lượt nhập vẫn ra id khác nhau không
   trùng).
3. **🖋️ Nhóm Phê Duyệt Trình/HĐ** (submission/contract) và **🖊️ Nhóm Phê
   Duyệt Cuối** (10 module: DOC/CAR/OFFICE_BUY/OFFICE_FIX/VPP/PAYMENT/
   ITPRICE_RETAIL/ITPRICE_WHOLESALE/OPERATION_ORDER_STORE/
   OPERATION_ORDER_HO) — 2 sheet Nhóm + Cấp, nhiều dòng thành viên/nhóm
   hiển thị gộp theo **"Mã Nhóm"/"Mã Cấp"**: khớp ID đang có → THAY THẾ,
   không khớp → TẠO MỚI. 10 module Nhóm Phê Duyệt Cuối dùng CHUNG 1 cặp
   sheet có thêm cột "Module" để tách theo từng module khi nhập lại.
4. **🧭 Vị Trí Tham Gia Quy Trình** (`workflowParticipatingPositions`) —
   khuôn phẳng (1 dòng/cặp Chức Danh + Phòng Ban), KHÔNG dùng khoá trùng
   lặp (dedup theo cặp jobTitle+dept không phân biệt hoa/thường) vì mỗi
   chức danh có thể lặp lại ở nhiều phòng ban khác nhau — nhập lại THAY THẾ
   TOÀN BỘ danh sách (không phải thêm/sửa từng dòng).

Hạ tầng dùng chung mới: `lib/groupedExcelImport.js` (engine "nhiều dòng gộp
thành 1 bản ghi theo mã lặp lại", dùng cho mục 1 và 3 ở trên — khác
`lib/objectCatalogImport.js` cũ vốn chỉ xử lý 1-dòng-1-bản-ghi phẳng).
Nhóm C ("Cấu Hình Quy Trình Theo Phòng Ban" — 16 module riêng từng phòng
ban) và Nhóm B (Áp Dụng Nhanh, VPP Ngoại Lệ) **chưa làm đợt này** (độ ưu
tiên thấp hơn/cấu trúc dị hình hơn, để đợt sau nếu cần).

## 5l. LỖI ĐÃ VÁ (12/2026): quyền "🎓 Quản lý Đào Tạo (toàn quyền)" (`trainingManage`) không xoá được tài liệu Kho Tài Liệu

Phản ánh trực tiếp người dùng: *"Hiện tại tôi đã phân quyền full quyền cho
module đào tạo, nhưng các bạn không có quyền sửa, không có quyền xóa tài
liệu đâu"*. Kiểm tra lại thấy: SỬA tài liệu (metadata) đã đúng, dùng
`canManageTraining()` (`trainingManage` hoặc admin) — nhưng nút **"Xóa"**
ở danh sách Kho Tài Liệu (và route server tương ứng
`POST /trainingDocuments/:id/delete`) lại dùng CHUNG `assertAdminForDelete()`
— hàm admin-only, dùng chung cho cụm "quyền xoá tối cao" ở các module khác
hoàn toàn không liên quan tới Đào Tạo (Tài liệu/Văn bản trình/Hợp đồng/Mua
Bán-Sửa Chữa-Đầu Tư/Đăng Ký Xe). Hậu quả: người được giao "🎓 Quản lý Đào
Tạo (toàn quyền)" vẫn bị chặn xoá tài liệu, trái với kỳ vọng "toàn quyền"
mà nhóm quyền này quảng cáo.

**Đã sửa**: thêm hàm riêng `assertCanDeleteTrainingDocument()`
(`routes/records.js`, CHỈ áp dụng cho ĐÚNG route `trainingDocuments/:id/
delete`, không đụng `assertAdminForDelete()` dùng chung cho 4 module khác)
— cho phép xoá khi có `trainingManage` HOẶC `admin`, khớp đúng quyền đã
dùng để Sửa. Nút "Xóa" ở client (`module-internalcomms-daotao.js`) cũng
đổi từ kiểm tra thô `perms.admin` sang `canManageTrainingLocal()` (đúng
hàm nút "Sửa" đang dùng). Các kiểm tra tham chiếu trước khi xoá (chặn 409
khi tài liệu còn nằm trong giáo trình bắt buộc của lớp ONLINE chưa kết
thúc, hoặc còn gắn trong `onboardingPaths.stage1DocIds`/`stage2DocIds`)
giữ nguyên không đổi.

Lưu ý: xoá/sửa **Lớp Học, Chương Trình, Ngân Hàng Câu Hỏi, Lộ Trình Tân
Binh (`onboardingPaths`)** vẫn còn dùng `assertAdminForDelete()` admin-only
cho hành động XOÁ — chưa nằm trong phạm vi phản ánh lần này (người dùng
chỉ nêu đúng "tài liệu"), nhưng có cùng dạng khoảng trống kỹ thuật nếu sau
này cần mở rộng "toàn quyền" `trainingManage` sang xoá các collection đó.

## 5m. Kho Tài Liệu Đào Tạo — thêm nút "🔄 Thay Thế Tệp" (12/2026)

Phản ánh trực tiếp người dùng (truyền đạt lại từ Tuyển Dụng/Đào Tạo TTNB):
*"muốn sửa một tài liệu, up tài liệu khác lên, sao không có nút xóa tài
liệu cũ nhỉ, hay cứ up lên là thay thế tài liệu cũ luôn"*. Trước đây Sửa
tài liệu (DOCUMENT/IMAGE) **chỉ sửa được metadata** (tên/loại đào tạo/Bắt
Buộc/Chương Trình) — muốn đổi tệp phải Xoá rồi Thêm lại (mất `id`, phá
liên kết `trainingDocumentProgress`/`stage1DocIds`/`documentIds` đang trỏ
tới tài liệu đó). Lý do CỐ Ý khi thiết kế ban đầu (10/2026): tránh 1 người
được xem đã "Đã hoàn thành" tệp A nhưng tiến độ đó bị gán nhầm sang tệp B
hoàn toàn khác nội dung nếu cho đổi tệp tự do.

**Giải pháp (12/2026)**: mở 1 đường **CÓ KIỂM SOÁT** thay vì Xoá-Tạo-Lại:

- Form Sửa Tài Liệu (DOCUMENT/IMAGE — VIDEO không cần, đã tự do sửa link)
  có thêm nút **"🔄 Thay Thế Tệp"** ngay cạnh ghi chú "Không đổi được tệp
  khi sửa". Bấm vào hiện cảnh báo rõ ràng, KHÔNG THỂ HOÀN TÁC: *"Thay thế
  tệp sẽ XOÁ SẠCH tiến độ 'Đã hoàn thành'/đang xem dở của TẤT CẢ mọi người
  cho tài liệu này"* — xác nhận mới mở lại ô chọn tệp (tránh đổi nhầm tệp
  lúc chỉ định sửa tên/mô tả).
- Xác nhận xong, chọn tệp mới + Cập Nhật như luồng Tạo Mới bình thường
  (kể cả sinh lại ảnh thumbnail minh hoạ cho DOCUMENT, best-effort).
- Server (`editTrainingDocument()`, `lib/recordActions.js`) nhận cờ tường
  minh `replaceFile: true` từ client — gán `fileUrl`/`fileName`/`fileType`
  mới, XOÁ (qua Thùng Rác, khôi phục được) MỌI bản ghi
  `trainingDocumentProgress` đang trỏ theo tài liệu này, và reset
  `thumbnailUrl`/`pageCount` về trống/null. `routes/records.js` (có quyền
  truy cập hệ thống tệp) tự tính lại **số trang PDF THẬT** cho tệp mới
  (mirror đúng khuôn lúc Tạo Mới ở `routes/create.js`) + kiểm tra quyền sở
  hữu tệp (`assertPayloadFileUrlsOwnedByUser()`, chặn giả mạo fileUrl của
  người khác — cùng lớp bảo vệ 20+ route "Sửa" khác trong hệ thống).
- **Vẫn CỐ Ý KHÔNG cho đổi `docType`** (đổi hẳn loại tài liệu — VD từ
  Tài Liệu sang Hình Ảnh — vẫn phải Xoá-Tạo-Lại) — "Thay Thế Tệp" chỉ đổi
  NỘI DUNG tệp, giữ nguyên LOẠI tài liệu.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` mới.

## 5n. Mở rộng quyền XOÁ cho trainingManage sang TOÀN BỘ danh mục Đào Tạo (12/2026)

Tiếp nối mục 5l (chỉ mới vá quyền xoá cho `trainingDocuments`), người dùng
xác nhận rõ: *"cả quyền xóa cho bên đào tạo đó nhá, chung vào quyền người
quản lý đào tạo ấy"*. Rà soát lại thì **5 route xoá còn lại** của cụm Đào
Tạo gặp đúng lỗ hổng tương tự — SỬA đã dùng `canManageTraining()`/
`canManageTrainingClass()` (`trainingManage`) từ trước, nhưng XOÁ vẫn khoá
về `assertAdminForDelete()` (chỉ admin hệ thống):

- **Lớp Học** (`trainingClasses`)
- **Ngân Hàng Câu Hỏi** (`trainingTests`)
- **Chương Trình Đào Tạo** (`trainingCourses`)
- **Lộ Trình Thăng Tiến** (`careerPaths`)
- **Lộ Trình Đào Tạo Tân Binh** (`onboardingPaths`)

**Đã sửa**: gộp 6 route xoá (gồm cả `trainingDocuments` đã vá ở mục 5l)
dùng CHUNG 1 helper `assertCanDeleteTraining()` (`routes/records.js`) —
cho phép xoá khi có `trainingManage` HOẶC `admin`. Các kiểm tra tham chiếu
trước khi xoá (lớp còn đăng ký, bài test còn lớp gán, chương trình còn lớp/
kế hoạch/lộ trình dùng, lộ trình thăng tiến còn mốc xác nhận, lộ trình tân
binh còn hồ sơ đang theo...) giữ nguyên không đổi. Nút "Xóa" ở client cũng
đổi từ kiểm tra thô `perms.admin` sang `canManageTrainingLocal()` cho cả 5
màn, khớp đúng điều kiện nút "Sửa" đang dùng.

**2 ngoại lệ CỐ Ý KHÔNG mở rộng** (đã nêu rõ lý do kèm theo trong code):
- **Kế Hoạch Đào Tạo** (`trainingPlans`) — vẫn giữ admin-only như cũ, vì
  đây là thiết kế đã xác nhận TRƯỚC ĐÓ (kế hoạch chỉ là số dự kiến, không
  có dữ liệu nghiệp vụ nào phụ thuộc vào việc nó còn tồn tại hay không).
- **`trainingInstruct`** (giảng viên chỉ quản lý lớp MÌNH được gán) —
  KHÔNG được cấp thêm quyền xoá dù họ sửa được lớp của mình qua
  `canManageTrainingClass()`. Yêu cầu gốc chỉ nói "quyền quản lý đào tạo"
  (`trainingManage`); xoá là hành động nặng hơn sửa nên giữ đúng phạm vi
  `trainingManage`/`admin`, không nới thêm cho giảng viên.

Không cần thao tác deploy gì thêm ngoài copy code.

## 5o. Đồng bộ Email/SĐT từ Hồ Sơ Nhân Sự xuống tài khoản VPDT liên kết + thêm ô sửa Loại HĐ/Ngày hiệu lực/hết hạn cho Hợp Đồng ACTIVE (12/2026)

Phản ánh trực tiếp người dùng (kèm ảnh chụp 3 màn: Chi Tiết Hợp Đồng, Hồ Sơ
Nhân Sự đang sửa, Phân Quyền): *"Email, số điện thoại phải sửa được chứ...
Bên hợp đồng vậy, không sửa được phần loại hợp đồng... Phải cập nhật bằng
file à?"*. Rà soát ra 2 việc khác nhau:

**1. Email/Số điện thoại ở đầu Hồ Sơ Nhân Sự (Họ Tên/Email công ty/Số điện
thoại)** — các ô này CỐ Ý luôn chỉ đọc (lấy "ảnh chụp" trực tiếp từ tài
khoản VPDT đã liên kết/hồ sơ Onboarding, xem `hrpfIdentitySnapshot()`,
`module-hrprofile.js`). Người dùng xác nhận **đảo ngược chiều đồng bộ**:
*"Không đồng bộ từ VPDT mà tôi yêu cầu đồng bộ 2 trường email và SĐT từ hồ
sơ NS hoặc Onboarding sang [tài khoản VPDT]"*. Đã sửa:

- `routes/employeeProfile.js`, `PATCH /by-code/:employeeCode` — khi HR lưu
  hồ sơ có đụng tới "Email liên hệ công việc" (`workEmail`)/"Điện thoại
  liên hệ" (`contactPhone`) VÀ hồ sơ đã liên kết tài khoản VPDT, tự động
  đồng bộ giá trị MỚI xuống `email`/`phone` của tài khoản đó ngay trong
  CÙNG request (mirror đúng khuôn đồng bộ `dept`/`jobTitle`/
  `secondaryPositions` đã có từ trước). CHỈ đồng bộ khi field thực sự có
  mặt trong payload và giá trị MỚI khác rỗng — không xoá trắng email/SĐT
  đăng nhập hiện có chỉ vì HR lỡ để trống 1 ô không liên quan trong cùng
  lượt lưu.
- `POST /by-code/:employeeCode/link-account` và `.../relink-account` —
  nếu hồ sơ đã có sẵn `workEmail`/`contactPhone` TRƯỚC KHI liên kết tài
  khoản (VD nhập ngay lúc còn ở hàng đợi Onboarding), đồng bộ luôn ngay
  lúc liên kết, không phải đợi HR sửa lại 2 ô này 1 lần nữa mới kích hoạt
  đồng bộ.
- Đầu form Hồ Sơ Nhân Sự ("Email công ty"/"Số điện thoại") vẫn giữ nguyên
  cơ chế đọc LIVE từ tài khoản VPDT — nay sẽ tự đúng vì tài khoản đã được
  đồng bộ xuống từ hồ sơ, không cần sửa gì thêm ở màn hiển thị.
- **Lưu ý**: tính năng này KHÁC với `syncHrFieldsOnEditOpen()` (đã có từ
  trước, `module-admin-submissiongroups.js`) — tính năng cũ chỉ gợi ý/hỏi
  xác nhận khi ADMIN tự mở màn "Sửa Người Dùng" của ĐÚNG tài khoản đó (pull,
  thủ công); tính năng mới này tự đẩy xuống NGAY khi HR lưu Hồ Sơ Nhân Sự
  (push, tự động), không cần ai phải mở lại màn Sửa Người Dùng.

**2. Chi Tiết Hợp Đồng Lao Động chỉ sửa được Lương Cơ Bản** — server
(`MANUAL_EDITABLE_FIELDS`, `lib/laborContract.js`) từ trước đã hỗ trợ sửa
`contractType`/`startDate`/`endDate` cho hợp đồng ACTIVE y hệt
`baseSalary`, chỉ thiếu đúng khối giao diện để dùng tới (Phụ Cấp/Thu Nhập
Khác thực ra ĐÃ sửa được từ trước, chỉ đang thu gọn trong 1 dòng
`<details>` dễ bị bỏ sót). Đã thêm 3 ô **Loại HĐ/Ngày hiệu lực/Ngày hết
hạn** vào khối sửa (đổi tên "💰 Cập Nhật Lương Cơ Bản" → "✏️ Sửa Thông Tin
Hợp Đồng") cho CẢ hợp đồng DRAFT lẫn ACTIVE — dùng chung 1 nút "💾 Lưu Thay
Đổi" như cũ, không tách nút riêng. An toàn khi `contractType` hiện tại của
hợp đồng không còn nằm trong danh mục "Loại HĐLĐ" hiện có (VD loại tự thêm
đã bị admin xoá sau khi hợp đồng được tạo) — tự chèn thêm 1 lựa chọn giữ
đúng giá trị cũ thay vì âm thầm đổi sang loại khác khi bấm Lưu mà không hề
đụng tới ô này.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` mới.

## 5p. LỖI THẬT PRODUCTION đã vá: Sửa/Xoá Kỳ Kiểm Kê báo lỗi 500 "...Batch is not defined" (12/2026)

Phát hiện qua log PM2 thật (`pm2 logs`) người dùng gửi kèm: mọi lượt bấm
"✏️ Sửa" hoặc "🗑️ Xoá" Kỳ Kiểm Kê (Tab 1 "Kỳ Kiểm Kê") đều báo lỗi, client
hiện *"Đã xoá 0/68 kỳ đã chọn... Đã có lỗi xảy ra, vui lòng thử lại sau"*.

**Nguyên nhân**: đợt merge "Sửa/Xoá Kỳ Kiểm Kê: cascade cho cả batch" (mở
rộng Sửa/Xoá áp dụng cho cả các siêu thị "anh em" cùng 1 kỳ) thêm 2 hàm
`editSessionMetaBatch()`/`deleteDraftSessionBatch()` (`lib/stocktakeEngine.js`)
và GỌI chúng ở `routes/stocktake.js` (`PATCH`/`DELETE /sessions/:id`), nhưng
QUÊN thêm 2 tên hàm này vào danh sách import ở đầu file — mọi lượt gọi đều
văng `ReferenceError` (500), dù 2 hàm đã export đúng và có trong
`lib/stocktakeEngine.js`.

**Vì sao bộ test cũ không bắt được**: test Playwright có sẵn
(`test-stocktake-kiemke-period-edit-delete.js`) chạy qua `_mock-backend.js`
(mô phỏng hành vi route ở JS phía client để test UI nhanh, KHÔNG load
`routes/stocktake.js` thật) — ReferenceError ở code server thật không bao
giờ được chạy tới trong bộ test đó. Bài học: mọi route server MỚI cần ít
nhất 1 test gọi THẲNG qua Express mount thật (xem các file
`test-stocktake-*-security*.js` làm mẫu), không chỉ test qua mock phía
client.

**Đã sửa**: thêm `editSessionMetaBatch`/`deleteDraftSessionBatch` vào đúng
chỗ import ở `routes/stocktake.js`. Thêm "Kịch bản 12" vào
`test-stocktake-security-audit.js` — gọi thẳng `PATCH`/`DELETE
/api/stocktake/sessions/:id` qua route thật, xác nhận đã tự kiểm tra lại
đúng cách (revert tạm fix để xác nhận test FAIL với lỗi y hệt log thật,
rồi khôi phục fix để xác nhận PASS) trước khi merge.

Không cần thao tác deploy gì thêm ngoài copy code.

## 5q. LỖI THẬT PRODUCTION đã vá: Tab "📦 Tồn Kho" (Kiểm Kê) bấm "Xuất Excel"
báo "Không thể tạo file Excel" (12/2026)

Người dùng báo tab "📦 Tồn Kho" (Kiểm Kê → Báo Cáo) bấm nút xuất Excel toàn
hệ thống (mỗi siêu thị 1 sheet) hiện lỗi chung chung *"Không thể tạo file
Excel"*.

**Nguyên nhân**: hàm dùng chung sinh file Excel (`buildGenericWorkbook()`/
`buildMultiSheetWorkbook()`, `lib/adminExport.js`) chỉ lọc 7 ký tự Excel cấm
trong tên sheet (`\ / ? * [ ] :`), nhưng thư viện `exceljs` còn chặn thêm 2
luật khác mà hàm lọc bỏ sót: (1) tên sheet KHÔNG được bắt đầu/kết thúc bằng
dấu nháy đơn (`'`), (2) tên "History" (không phân biệt hoa/thường) bị Excel
giữ riêng, không dùng được. Khác với Ma Trận Phân Quyền (tên sheet lấy từ
nhãn khối quyền cố định, không bao giờ dính 2 luật trên), tab Tồn Kho dùng
THẲNG tên siêu thị thật do admin tự đặt làm tên sheet (VD "Cửa hàng 'Thảo
Điền'" — có dấu nháy đơn) — `addWorksheet()` ném lỗi NGAY (đồng bộ), route
chỉ log console rồi trả về thông báo chung chung, không có cách nào người
dùng tự đoán ra nguyên nhân thật. Cùng họ lỗi: đối chiếu tên sheet trùng
(chống trùng tên trong 1 workbook) trước đây so sánh CÓ phân biệt hoa/
thường, trong khi `exceljs` so trùng KHÔNG phân biệt hoa/thường — 2 siêu thị
chỉ khác nhau hoa/thường cũng có thể dính lỗi tương tự.

**Đã sửa**: gộp cả 2 luật còn thiếu vào 1 hàm `finalizeSheetName()` dùng
chung cho cả `buildGenericWorkbook()` (1 sheet) lẫn `buildMultiSheetWorkbook()`
(nhiều sheet) — tự cắt dấu nháy đơn ở đầu/cuối, tự thêm hậu tố nếu tên trùng
"History", gọi SAU KHI đã cắt 31 ký tự (tránh trường hợp cắt ngắn vô tình để
lại dấu nháy đơn ngay tại ranh giới cắt). Đổi `buildMultiSheetWorkbook()`
sang so trùng tên sheet KHÔNG phân biệt hoa/thường, đúng luật thật của
`exceljs`. Mở rộng `tests/test-adminexport-sheetname-sanitize.js` — tái hiện
đúng tên siêu thị gây lỗi thật, tự kiểm tra lại bằng cách revert tạm fix để
xác nhận test FAIL với đúng lỗi thật của `exceljs`, rồi khôi phục fix để xác
nhận PASS, trước khi merge.

Không cần thao tác deploy gì thêm ngoài copy code.

## 5r. Kỳ Kiểm Kê: Tạo đồng thời cả 2 loại (Kiểm Kê + Gom Mã) (12/2026)

Theo yêu cầu người dùng: *"Tạo kiểm kê tôi muốn chọn được cả kiểm kê và gom
mã để tạo cho nhanh và hai kỳ vẫn kết thúc riêng, kết thúc thì sẽ kết thúc
tổng và áp dụng cho all st/ch thuộc kỳ kiểm kê đó (ko kết thúc riêng lẻ
từng st/ch bạn nhé)"*.

**Khảo sát trước khi làm**: 2 trong 3 ý người dùng nêu đã có sẵn từ đợt merge
trước ("Sửa/Xoá Kỳ Kiểm Kê: cascade cho cả batch", xem mục ở trên) —
`closeSessionBatch()`/`reopenSessionBatch()` (`lib/stocktakeEngine.js`) đã
đóng/mở TOÀN BỘ các siêu thị cùng 1 batchId, không còn khái niệm đóng lẻ
từng siêu thị; quyền Đóng Kỳ đã gác đúng `kiemKePeriodManage`/
`kiemKePeriodCloseManage`/admin (người dùng xác nhận lại khi hỏi rõ: *"chỉ
có admin và người quản lý kiểm kê mới có quyền đóng"*). Việc THẬT SỰ còn
thiếu chỉ là ý (1): tạo kỳ mới hiện chỉ chọn được 1 trong 2 loại (Gom Mã
HOẶC Kiểm Kê), phải bấm "+ Tạo Kỳ Mới" 2 lần để có cả 2.

**Đã làm**: thêm checkbox "Tạo đồng thời cả 2 loại (Kiểm Kê + Gom Mã)" cạnh
ô "Loại:" ở khung "+ Tạo Kỳ Mới" (Tab 1 Kỳ Kiểm Kê). Tick vào thì
`submitCreateKkPeriod()` (`module-vanhanh.js`) tạo CẢ 2 loại kỳ cho (các)
siêu thị đã chọn trong 1 lượt — loại ĐANG CHỌN ở ô "Loại:" giữ nguyên Tên
Kỳ gõ tay, loại còn lại tự thêm hậu tố `" - <Nhãn Loại>"` (VD gõ "Kiểm Kê
Q4/2026" + tick checkbox -> tạo "Kiểm Kê Q4/2026" loại Kiểm Kê và "Kiểm Kê
Q4/2026 - Gom Mã" loại Gom Mã).

**Điểm mấu chốt phải đảm bảo đúng (2 kỳ vẫn kết thúc HOÀN TOÀN riêng)**: 2
loại kỳ sinh ra 2 `batchId` TÁCH BIỆT HOÀN TOÀN (không dùng chung 1 batchId
giữa Kiểm Kê và Gom Mã dù tạo cùng 1 lượt bấm) — nếu dùng chung, đóng kỳ
loại này sẽ vô tình kéo theo đóng luôn loại kia (`closeSessionBatch()` cascade
theo đúng batchId, không lọc theo loại kỳ), trái đúng yêu cầu "hai kỳ vẫn
kết thúc riêng". Ô "Chọn Siêu Thị" cũng tự loại siêu thị đã có kỳ CHƯA ĐÓNG
ở BẤT KỲ loại nào trong 2 loại khi checkbox đang tick (trước đây chỉ kiểm
tra đúng loại đang chọn).

Test mới `tests/test-stocktake-period-create-both-types.js` xác nhận: tạo đủ
4 bản ghi (2 siêu thị × 2 loại), tên kỳ đúng quy ước hậu tố, 2 loại kỳ có
batchId khác nhau, và Đóng Kỳ loại này KHÔNG kéo theo đóng loại kia — tự
kiểm tra lại bằng cách tạm đổi code dùng chung 1 batchId cho cả 2 loại
(đúng hình dạng lỗi thật có thể xảy ra), xác nhận test FAIL đúng chỗ, rồi
khôi phục code gốc để xác nhận PASS, trước khi merge.

Không cần thao tác deploy gì thêm ngoài copy code.

## 5s. 4 bộ lọc tìm kiếm MỚI + thu gọn được: Hồ Sơ Nhân Sự / Hợp Đồng Lao
Động / Onboarding-Offboarding / Báo Cáo Định Biên (12/2026)

Theo yêu cầu người dùng (gửi kèm 2 lượt, xác nhận demo trước khi merge):
*"phần hồ sơ nhân sự... thêm phần tìm kiếm theo hình thức làm việc... căn
cước công dân... khoảng ngày vào làm việc... đối với hợp đồng lao động thì
thêm phần tìm kiếm loại hợp đồng lao động... tình trạng hợp đồng lao động...
cho phép thu gọn lại... onboarding hoặc offboarding thì cũng cho thêm cái
phần tìm kiếm là theo tình trạng hợp đồng, hình thức làm việc"* + *"báo cáo
định biên... lọc thông tin phòng ban... thông tin vị trí... ấn nút thu gọn...
cả cái phần giải trình ở trên chỗ export file cũng thu gọn vào"*.

**📋 Hồ Sơ Nhân Sự → Quản Lý Hồ Sơ**: panel bộ lọc MỚI (nút "🔍 Hiện Bộ Lọc",
mặc định ĐÓNG, tách khỏi ô tìm-từ-khoá có sẵn — ô đó miễn nút thu gọn theo
đúng ngoại lệ CLAUDE.md "1 ô tìm kiếm đơn lẻ") gồm 3 trường: **Hình Thức Làm
Việc** (select từ danh mục `employmentTypes`), **Căn Cước Công Dân** (gõ
khớp 1 phần), **Khoảng Ngày Vào Làm Việc** (từ-đến, resolve ĐÚNG khuôn hiển
thị thâm niên đã có — `tenureBaseDate` → `joinDateAtPredecessorUnit` →
`joinDateAtHcrc` → `DB.users.startDate`, xem `hrpfResolveTenureBaseDate()`/
`module-hrprofile.js`). **Server**: `stripForList()` (`routes/employeeProfile.js`,
hàm dựng danh sách nhẹ cho màn này) bổ sung 5 field mới
(`employmentType`/`nationalId`/`tenureBaseDate`/`joinDateAtPredecessorUnit`/
`joinDateAtHcrc`) — CHỈ bổ sung cho ĐÚNG người đã xem được danh sách này
(`canFullViewProfiles()`), không mở rộng phạm vi người xem (người đó vốn đã
xem được CCCD/Hình Thức Làm Việc của từng hồ sơ qua Chi Tiết, chỉ giờ lọc
hàng loạt được thêm).

**📝 Hợp Đồng Lao Động**: khối lọc có sẵn (Mã NV/Mã HĐ/Họ tên + Trạng Thái)
giờ **thu gọn được** (nút "➖ Ẩn Bộ Lọc"/"🔍 Hiện Bộ Lọc", mặc định MỞ SẴN vì
là bộ lọc đang dùng, chỉ thêm khả năng thu gọn chứ không phải panel hoàn
toàn mới) + thêm trường MỚI **Loại Hợp Đồng** (select từ danh mục
`laborContractTypes`, dùng chung `populateLaborContractTypeSelect()` đã có).
**Tình trạng hợp đồng = "Đã chấm dứt"** (option `TERMINATED`) đã có sẵn TỪ
TRƯỚC ở `#hrcFilterStatus` — không phải field mới, chỉ gộp vào panel thu gọn
được.

**🆕 Onboarding / 🚪 Offboarding → Danh Sách Quy Trình**: panel bộ lọc MỚI
(mặc định ĐÓNG, tách khỏi 2 bộ lọc Loại/Trạng Thái có sẵn — giữ nguyên,
không đụng) gồm **Hình Thức Làm Việc** + **Tình Trạng Hợp Đồng**. Khác 2 màn
trên — `hrProcesses` (bản ghi quy trình) KHÔNG tự lưu đủ 2 field này cho MỌI
bản ghi: ONBOARDING có `employmentType` snapshot NẾU HR điền lúc tạo (tuỳ
chọn), OFFBOARDING hoàn toàn không có field này (snapshot
fullName/dept/jobTitle từ `DB.users` lúc tạo, không đụng gì tới
employeeProfiles/laborContracts). Giải pháp: tra thêm qua danh bạ nhẹ GET
`/api/hr-profile/employee-directory` (route picker có sẵn, dùng chung với
Hợp Đồng Lao Động) — **MỞ RỘNG** route này thêm field `employmentType`/
`latestContractStatus` (hợp đồng MỚI TẠO GẦN NHẤT theo `employeeCode`, id
lớn nhất — không phải "hợp đồng đang hiệu lực") + **mở rộng quyền đọc** cho
đúng 4 quyền Onboarding/Offboarding
(`hrOnboardingProcessManage`/`hrOnboardingManage`/`hrOffboardingProcessManage`/
`hrOffboardingManage`, xem `canReadEmployeeDirectory()`,
`routes/employeeProfile.js`) — trước đây CHỈ `hrProfileFullView`/
`hrProfileEdit`/`hrContractManage` gọi được, người CHỈ quản lý Onboarding/
Offboarding (rất phổ biến — 2 quyền này thường KHÔNG đi kèm quyền Hồ Sơ
Nhân Sự/Hợp Đồng) sẽ bị 403 nếu không mở rộng. Khớp theo `employeeCode`
(ONBOARDING) hoặc `employeeUsername` (OFFBOARDING).

**📋 Báo Cáo Định Biên Nhân Sự** (Cơ Cấu Tổ Chức): 2 việc —
1. Đoạn giải thích các cột ("Định biên = số chỗ được duyệt...", khá dài) —
   thu gọn được, mặc định ĐÓNG, bấm "📖 Xem Giải Thích Các Cột" để mở, nội
   dung giữ NGUYÊN VĂN.
2. Bộ lọc MỚI 4 ô **Phòng Ban** / **Vị Trí / Chức Danh** / **🔍 Tìm Kiếm
   Nhanh** / **Trạng Thái Nhân Sự** (`<select>` 6 giá trị: Full Time/Part
   Time/Đang thử việc/Kiêm Nhiệm/Đang bàn giao nghỉ việc/Thai sản-nghỉ ốm) —
   gộp chung 1 panel thu gọn được, mặc định ĐÓNG. **Tìm Kiếm Nhanh**
   (`#ocHeadcountFilterQuick`) khác 2 ô Phòng Ban/Vị Trí: khớp GỘP tất cả cột
   (phòng ban/bộ phận/nhóm/chức danh/cấp bậc/mã vị trí) trong CÙNG 1 ô duy
   nhất, input thường không dùng sdd (tìm "mọi cột" chứ không chọn đúng 1 giá
   trị). Báo cáo là bảng PHẲNG đã nhóm sẵn theo cây (GROUP1 ⊃ GROUP2 ⊃ vị trí,
   xem `buildFlatGroupedHeadcountReport()`, `lib/headcountReport.js`).

   **Quy tắc ÁP DỤNG ĐỒNG NHẤT cho CẢ 4 ô lọc** (12/2026, sau khi người dùng
   phản hồi lại đợt demo đầu tiên vốn chỉ đổi cột hiển thị cho ô Trạng Thái:
   *"filter theo chức danh và phòng ban đang không hiện sub total mà vẫn
   hiện tất cả... các phòng ban và siêu thị không có nội dung trong filter
   thì ẩn đi... cả định biên và thực tế chỉ hiện thị phần lọc thay vì hiển
   thị all"*) — xem `ocHeadcountFilteredReport()`, `module-orgchart.js`:
   - **Ẩn hẳn** vị trí không khớp BẤT KỲ điều kiện đang bật (kể cả khi lọc
     Trạng Thái mà vị trí đó có số 0 ở đúng trạng thái đang lọc — không còn
     hiện dòng "0" nữa); Phòng Ban/Khối/GROUP2 không còn vị trí con nào khớp
     cũng ẨN HẲN (giữ nguyên quy tắc đã có từ đầu).
   - **Định Biên + Thực Tế + Chênh Lệch + mọi cột breakdown khác** (Kiêm
     Nhiệm/Đang Bàn Giao/Thai Sản-Nghỉ Ốm/Full Time/Part Time/Đang Thử Việc)
     ở MỌI dòng tổng (Công Ty, Phòng Ban/Khối, GROUP2) được **CỘNG DỒN LẠI
     chỉ từ các vị trí còn hiển thị sau lọc** — không còn giữ nguyên tổng ĐẦY
     ĐỦ chưa lọc như trước. Tôn trọng ĐÚNG quy tắc "hasAnyQuota" (Định Biên
     để trống "—" nếu không vị trí nào còn hiển thị có đặt Định Biên) và
     **tôn trọng cờ "☑ Chỉ tính Định Biên/Thực Tế riêng của node này"**
     (`headcountSelfOnly`) — Phòng/Ban bật cờ này khi lọc vẫn CHỈ cộng dồn
     lại từ các Vị Trí TRỰC THUỘC chính nó, không cộng cả Phòng/Ban con dù
     đang hiển thị khớp (server trả thêm field `selfOnly` trên mỗi dòng
     GROUP1/GROUP2 để client biết, xem `pushGroupRow()` trong
     `lib/headcountReport.js`).
   - Có thể **kết hợp nhiều ô lọc cùng lúc** (VD vừa lọc Phòng Ban vừa lọc
     Trạng Thái) — subtotal tính đúng theo giao của TẤT CẢ điều kiện đang bật.
   - Banner cảnh báo màu vàng hiện khi đang lọc theo Trạng Thái, nhắc rõ cả
     việc ẩn vị trí không khớp. Chọn lại "Tất cả" (cả 4 ô) hoặc mở lại modal
     thì trở về đúng số liệu mặc định ban đầu.
   - Thuần client-side (không gọi lại API — báo cáo đã tải sẵn trong bộ nhớ,
     cache lại để lọc nhiều lần không cần tải lại). Test:
     `tests/test-orgchart-headcount-status-filter.js`,
     `tests/test-orgchart-headcount-filter-explain.js`.

Test mới cho cả 4 màn: `tests/test-hrprofile-manage-filter-panel.js`,
`tests/test-hrcontract-filter-panel.js`, `tests/test-hrlifecycle-filter-panel.js`,
`tests/test-orgchart-headcount-filter-explain.js` — đều dùng Playwright thật
(Chromium thật, không chỉ test logic thuần). Mở rộng thêm
`tests/test-audit-nhansu-hoso.js` (test route THẬT, không qua mock client) —
xác nhận quyền mở rộng cho Onboarding/Offboarding thật sự hoạt động + danh
bạ trả đúng hợp đồng MỚI NHẤT (không nhầm "đang hiệu lực"). Toàn bộ test cũ
liên quan (Hồ Sơ Nhân Sự, Hợp Đồng Lao Động, Onboarding/Offboarding, Báo Cáo
Định Biên) đã chạy lại xác nhận không có hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` mới.

## 5t. Tính năng MỚI "💰 Cài Đặt Giá Bán Buôn" (Hỗ Trợ IT) — ghi THẲNG vào CSDL
sản xuất BÊN NGOÀI (DSmart16 Trung Tâm, bảng `CSPRICE`) (12/2026)

Theo yêu cầu người dùng: *"tạo cho mình một cái tab chức năng là cài đặt giá
bán buôn... ghi thẳng vào bảng của DSmart"*. Đây là tính năng **ghi trực
tiếp bằng SQL vào một hệ thống sản xuất BÊN NGOÀI** đầu tiên của toàn ứng
dụng — mọi tích hợp DSmart/BRGMART trước đây (xem các mục khác có nhắc tới
DSmart/BRGMART) đều chỉ gọi HTTP API, chưa từng mở kết nối SQL thẳng tới CSDL
của bên thứ ba. Vì vậy được làm cẩn trọng hơn mức thông thường: lớp kết nối
riêng, lớp cấu hình nhạy cảm tách biệt khỏi cấu hình chung, thông báo lỗi SQL
thật hiện cho đội IT (không ẩn như lỗi production thông thường) để tự chẩn
đoán khi cần.

**Mô hình dữ liệu (quan trọng, khác trực giác)**: `CSPRICE` là bảng **LỊCH SỬ
GIÁ THEO THỜI GIAN**, KHÔNG phải 1-dòng-1-cặp-khách+sản-phẩm. Mỗi lần nộp giá
mới LUÔN là 1 dòng `INSERT` hoàn toàn mới (có `ID` tự tăng) — DSmart tự chọn
dòng đang hiệu lực theo cột `FR_DATE`/`TO_DATE` của từng dòng, ứng dụng này
không can thiệp vào cách DSmart chọn. Ánh xạ cột (người dùng xác nhận đúng
tên cột thật của DSmart): Mã Khách B2B → `CUST_ID`, Mã Sản Phẩm → `SKU_ID`,
Giá Sản Phẩm → `WSPRICE`, Ngày Bắt Đầu → `FR_DATE`, Ngày Kết Thúc → `TO_DATE`.
Phạm vi "quản lý" của màn này **CHỈ tính các dòng đã nộp QUA ĐÚNG màn này**
(lưu mirror cục bộ ở `dbo.DsmartWholesalePriceEntries`, map 1-1 theo `ID`
CSPRICE thật) — không quét/hiển thị dữ liệu CSPRICE có từ trước nộp bằng
cách khác.

**4 chức năng** (tab "💰 Cài Đặt Giá Bán Buôn", sidebar 🖥️ Hỗ Trợ IT, quyền
MỚI `itSupportPriceWriteDsmart`):

1. **➕ Thêm Giá Mới**: tải lên Excel ĐÚNG 5 cột cố định (Mã Khách B2B, Mã Sản
   Phẩm, Giá Sản Phẩm, Ngày Bắt Đầu, Ngày Kết Thúc — có nút tải mẫu) → xem
   bảng xem trước (có ô tìm kiếm Mã Khách B2B/Mã Sản Phẩm, thu gọn được) →
   bấm "Áp Dụng" → `INSERT` từng dòng vào `CSPRICE` thật + lưu mirror cục bộ.
2. **✏️ Sửa**: áp dụng cho dòng CHƯA xoá — mở form sửa ngay tại dòng trong
   "🗂️ Quản Lý Giá Đã Hết Hạn" → `UPDATE` đúng dòng CSPRICE theo `ID` (không
   insert mới) → có cảnh báo riêng nếu giá đang **SỐNG** (đang được áp dụng
   tại thời điểm sửa, không phải đã hết hạn).
3. **🗑️ Xoá** (tay, tick nhiều dòng rồi Áp Dụng) hoặc **🔁 Tự Động Xoá Khi Hết
   Hạn** (công tắc BẬT/TẮT + giờ:phút tuỳ chỉnh, mặc định 23:00 cùng ngày
   `TO_DATE` — job quét ngầm mỗi 10 phút, xem `jobs/dsmartAutoDeleteExpiredPrices.js`):
   `DELETE` THẬT khỏi CSPRICE, không hoàn tác được qua app — mirror cục bộ chỉ
   đổi trạng thái sang `DELETED` để tra lịch sử/Dùng Lại, không xoá bản ghi.
4. **↩️ Dùng Lại**: chỉ hiện cho dòng ĐÃ xoá (từ "Quản Lý Giá Đã Hết Hạn" hoặc
   "📜 Lịch Sử Thao Tác") — mở form điền sẵn khách/sản phẩm/giá cũ, để trống
   Ngày Bắt Đầu/Kết Thúc cho người dùng nhập lại → Áp Dụng ghi dòng **HOÀN
   TOÀN MỚI** (INSERT, `ID` mới) — không đụng/update dòng cũ (dòng cũ đã mất
   khỏi DSmart thật từ lúc xoá, không có gì để update).

Cả 3 danh sách chính (bảng xem trước Thêm Giá Mới, Quản Lý Giá Đã Hết Hạn,
Lịch Sử Thao Tác) đều có panel tìm kiếm Mã Khách B2B + Mã Sản Phẩm, thu gọn
được (mặc định ĐÓNG, theo đúng quy tắc chuẩn CLAUDE.md cho bộ lọc mới).

**⚙️ Cấu Hình Kết Nối** (modal riêng trong cùng tab, admin): khai báo
host/port/tên CSDL/tài khoản/mật khẩu SQL Server của DSmart16 Trung Tâm.
Lưu vào bảng **RIÊNG** `dbo.DsmartPriceDbConfig` — **KHÔNG** đi qua
`dbo.AppData`/API cấu hình chung (`GET /api/data`), vì route đó mặc định trả
về NGUYÊN object cấu hình chung và chỉ ẩn từng khoá nhạy cảm cụ thể đã biết
trước — tách riêng bảng để loại hẳn rủi ro lộ mật khẩu nếu có ai quên thêm
bước ẩn cho 1 khoá mới sau này. Chưa cấu hình thì mọi thao tác Áp
Dụng/Sửa/Xoá/Dùng Lại đều báo lỗi SQL/cấu hình **thật** (không ẩn như lỗi
production thông thường — để đội IT tự chẩn đoán kết nối). Trong cùng modal
có nút **"🔌 Kiểm Tra Kết Nối"** (12/2026, theo yêu cầu người dùng) — kiểm
tra NGAY với đúng giá trị đang gõ dở trên form (không cần bấm "💾 Lưu Cấu
Hình" trước), tránh lưu nhầm cấu hình sai rồi mới phát hiện lúc Thêm Giá
Mới thật; mật khẩu để trống khi bấm nút này thì dùng mật khẩu ĐÃ LƯU trước
đó (cùng ngữ nghĩa "để trống = giữ nguyên" của ô Lưu Cấu Hình). Câu lệnh
kiểm tra chỉ chạy `SELECT 1` (không đụng bảng CSPRICE) nên không cần cấp
thêm quyền `SELECT` cho tài khoản SQL dùng riêng cho tính năng này.

**Quyền mới**: `itSupportPriceWriteDsmart` (checkbox cây phân quyền + nhãn Ma
Trận Phân Quyền đã thêm đủ, theo đúng quy tắc CLAUDE.md).

Test mới: `tests/test-dsmart-wholesale-price.js` (19 test, gọi route thật qua
mock `requireAuth`/DB — kiểm cả 4 chức năng, job tự động xoá, validate ngày/
cột Excel) và `tests/test-dsmart-price-ui.js` (Playwright thật — tab ẩn/hiện
theo quyền, 3 panel lọc mặc định đóng, badge trạng thái đúng theo dữ liệu,
mở form Sửa/Dùng Lại, công tắc Tự Động Xoá). Toàn bộ test hiện có liên quan
đã chạy lại xác nhận không có hồi quy.

**⚠️ Lưu ý khi deploy — BẮT BUỘC chạy lại `schema.sql`**: đợt này thêm 2 bảng
mới (`dbo.DsmartPriceDbConfig`, `dbo.DsmartWholesalePriceEntries`) — chạy lại
`server/sql/schema.sql` trên CSDL thật trước khi khởi động code mới (script
tự bọc `IF OBJECT_ID(...) IS NULL`, an toàn chạy lại nhiều lần). Không thêm
biến môi trường/`dependencies` npm mới. Sau khi deploy, admin cần vào
"⚙️ Cấu Hình Kết Nối" khai báo thông tin kết nối DSmart16 Trung Tâm THẬT
trước khi tính năng ghi được dữ liệu thật — nên thử với vài dòng nhỏ trước
khi áp dụng số lượng lớn, vì các ràng buộc khác của bảng CSPRICE thật ngoài
5 cột đã xác nhận chưa kiểm được trực tiếp trên DSmart từ môi trường phát
triển này.

## 5u. LỖI THẬT PRODUCTION đã vá: Tab "📦 Tồn Kho" (Kiểm Kê) bấm "📥 Xuất Excel"
báo "Failed to fetch" (12/2026)

Người dùng báo cáo trực tiếp kèm ảnh chụp: *"Phải kiểm tra chức năng xuất
Excel ở chỗ tồn kho đang bị vô tác dụng, không xử lý, không xuất được"*, ảnh
lỗi thật hiện trên trình duyệt: **"hws.hcrc.vn says: ⛔ Không thể kết nối tới
máy chủ: Failed to fetch"**.

**Nguyên nhân thật**: `exportKkInventoryExcel()` (`module-vanhanh.js`) TRƯỚC
ĐÂY đóng gói TOÀN BỘ dữ liệu tồn kho của MỌI siêu thị (`kkInventoryByDept`,
có thể hàng trăm nghìn dòng cộng lại — hệ thống có tới 35 siêu thị) thành 1
payload JSON rồi `POST` lên route dùng chung `/api/admin/export-xlsx`
(`downloadMultiSheetXlsxFromServer()`). Server giới hạn thân request JSON ở
đúng **5MB** (`express.json({ limit: '5mb' })`, `server.js`) — payload tồn
kho thật quy mô lớn vượt xa mức này và/hoặc quá chậm/không ổn định khi tải
lên từ mạng di động, khiến `fetch()` tự fail ngay ở tầng mạng (lỗi "Failed to
fetch", KHÔNG phải lỗi HTTP trả về từ server — đúng khớp với ảnh lỗi người
dùng gửi và nhánh `catch` của `downloadMultiSheetXlsxFromServer()`).

**Cách vá (đổi kiến trúc đúng, không phải chỉ nâng giới hạn 5MB)**: dữ liệu
tồn kho vốn ĐÃ có sẵn trên server (từ CSDL, cùng nguồn `GET
/api/stocktake/system-inventory` tab này vẫn dùng để hiện số lượng tóm tắt)
— thay vì bắt trình duyệt gói lại dữ liệu đó rồi gửi ngược lên server, server
tự dựng file `.xlsx` thẳng từ dữ liệu nó đã có, trình duyệt chỉ cần gọi 1
request `GET` không kèm payload nào:

- Tách logic lấy/tổng hợp dữ liệu tồn kho theo phòng ban ra hàm dùng chung
  `buildKkInventoryByDept(user)` (`routes/stocktake.js`) — cả route cũ (`GET
  /system-inventory`, trả JSON tóm tắt cho UI) và route MỚI đều gọi hàm này,
  giữ đúng 1 nguồn logic, không lặp lại.
- Route MỚI **`GET /api/stocktake/system-inventory/export-xlsx`** — gác đúng
  y nguyên quyền/phạm vi của route cũ (`canViewKkInventory()`,
  `resolveKiemKeInventoryDepts()` — admin/`kiemKeReportView` xem mọi siêu
  thị, người dùng thường chỉ xem đúng phòng ban được cấp quyền) — dựng file
  nhiều sheet (1 sheet/siêu thị, cột Mã Hàng/Mã Vạch/Tên Hàng/Tồn Kho) bằng
  đúng hàm dùng chung `buildMultiSheetWorkbook()` (`lib/adminExport.js`) rồi
  trả thẳng file `.xlsx` qua response (`Content-Disposition: attachment`).
- Client (`exportKkInventoryExcel()`, `module-vanhanh.js`) nay chỉ gọi hàm có
  sẵn `downloadFileFromServerGet('/api/stocktake/system-inventory/export-xlsx', ...)`
  — tải file trực tiếp bằng `fetch()` GET + `blob()`, không còn đóng gói/gửi
  payload JSON lớn nào từ trình duyệt nữa, loại hẳn rủi ro vượt giới hạn
  5MB/không ổn định trên mạng di động dù dữ liệu tăng lên bao nhiêu.

Test mới/sửa: `tests/test-stocktake-system-inventory-tab.js` (thêm 11 kiểm
tra cho route export mới — 401/403/503 đúng gác quyền, 200 + đúng
Content-Type/Content-Disposition, PARSE LẠI file `.xlsx` nhị phân thật bằng
ExcelJS để xác nhận đúng số sheet/tên sheet/dữ liệu từng dòng/cột "Mã Vạch",
và xác nhận người dùng bị giới hạn phạm vi KHÔNG thấy sheet của phòng ban
khác — không rò dữ liệu qua đợt sửa này). 3 file test khác
(`test-stocktake-inventory-tab-ui.js`, `test-stocktake-mavach-columns.js`,
`demo-stocktake-inventory-tab-crash-fix.js`) cập nhật lại đúng hàm/route mới
được gọi (trước đó còn stub hàm `downloadMultiSheetXlsxFromServer()` đã
không còn dùng tới). Toàn bộ test liên quan chạy lại xác nhận PASS, không có
hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới (chỉ sửa code route +
client, không thêm bảng/cấu hình nào).

## 5v. Tối ưu tốc độ: Lưu/Xoá "Nhóm Phân Quyền" (12/2026)

Người dùng báo trực tiếp kèm ảnh chụp mobile: *"phần phân quyền cho nhóm bạn
cũng xử lý theo hướng phân quyền với user nhé, nó đang hơi chậm"*.

**Nguyên nhân**: `savePermGroup()`/`deletePermGroup()`
(`module-admin-permgroups.js`) TRƯỚC ĐÂY luôn chụp (`JSON.parse(JSON.stringify(...))`)
VÀ gửi lên server **NGUYÊN CẢ `DB.users`** (toàn bộ nhân viên công ty) mỗi khi
sửa/xoá 1 Nhóm Phân Quyền — dù vòng lặp tính quyền thực tế chỉ sửa đúng các
thành viên LIÊN QUAN tới nhóm đó (thêm/gỡ thủ công + khớp/hết khớp tiêu chí
chức danh). Đây CHÍNH LÀ gốc rễ "chậm" đã từng vá cho màn "Sửa 1 Người Dùng"
(xem mục đã có, `syncUserPatch()`/`__patchUser`, 11/2026) — nhưng lúc đó CHỦ Ý
chưa áp dụng cho Nhóm Phân Quyền vì 1 nhóm có thể ảnh hưởng NHIỀU người cùng
lúc (không chỉ đúng 1 người).

**Cách vá**: mở rộng đúng cơ chế patch đã có (không viết lại logic nghiệp vụ
tính quyền) để nhận MẢNG thay vì 1 bản ghi:

- `routes/data.js` (`isUsersPatchMode`): nhận thêm hình dạng
  `{ __patchUsers: [...] }` (bên cạnh `{ __patchUser: {...} }` đã có) — cùng
  cơ chế khoá-đọc-mới-nhất-rồi-ghi (`withLockedAppDataValue`) + chạy NGUYÊN
  VẸN `prepareUsersForSave()` trên danh sách đã gộp, chỉ khác: gộp NHIỀU bản
  ghi patch cùng lúc thay vì 1. Response trả thêm `items` (mảng bản ghi thật
  đã lưu) bên cạnh `item` (1 bản ghi, giữ nguyên cho `saveUser()`).
- `module-admin-submissiongroups.js`: thêm `syncUsersPatchBatch(changedUsers)`
  — cùng khuôn `syncUserPatch()`, gửi `{ __patchUsers: [...] }`.
- `module-admin-permgroups.js`: `savePermGroup()`/`deletePermGroup()` giữ
  NGUYÊN VẸN logic tính quyền/thành viên (vòng lặp `DB.users.forEach()` vẫn
  early-return cho người KHÔNG liên quan tới nhóm đang sửa như cũ) — chỉ đổi
  phạm vi CHỤP (snapshot rollback) và GỬI từ "toàn bộ `DB.users`" thành "chỉ
  đúng những người thật sự thay đổi" (`changedUsers`). `syncStorage('permGroups', ...)`
  (gửi nguyên mảng `permGroups`, vốn nhỏ, KHÔNG phải gốc rễ chậm) giữ nguyên
  không đổi.

**Phạm vi KHÔNG đổi** (cố ý, rủi ro thấp): 13 nơi khác đang gọi
`syncStorage('users', {usersBaseline})` (Nhập Excel, Đặt Lại Mật Khẩu Hàng
Loạt, Ma Trận Phân Quyền...) — những luồng đó bản chất đã đụng rất nhiều
người cùng lúc (gần hoặc bằng cả công ty), không có gì để thu hẹp thêm.

Test mới: `tests/test-user-save-patch-mode.js` thêm 7 kịch bản cho
`__patchUsers` (sửa nhiều người cùng lúc, tạo mới lẫn trong batch, atomic —
1 bản ghi vi phạm chặn CẢ batch, đọc fresh giữa 2 lượt, gate quyền, payload
rác). `tests/test-admin-users-permgroups.js` thêm 4 kịch bản Playwright thật
((w1)-(w4)) xác nhận ĐÚNG qua UI thật: payload `/api/data/users` CHỈ chứa
đúng số thành viên liên quan (xác nhận bằng cách so với tổng số user đã tích
luỹ trong phiên test, không phải gửi nguyên mảng), rollback đúng khi server
từ chối. Toàn bộ test liên quan tới `users`/`permGroups`/Ma Trận Phân Quyền
đã chạy lại xác nhận không có hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 5w. Hồ Sơ Nhân Sự → Quản Lý Hồ Sơ: thêm bộ lọc "Chưa gán Chức Danh/Phòng Ban" (12/2026)

Người dùng yêu cầu: *"Bộ phân nhân sự có nhiều vị trí chưa gán chức danh nên
tôi muốn ô tìm kiếm sẽ có thêm lọc tìm hồ sơ chưa gán chức danh, phòng ban,
để nhân sự cập nhật"* — kèm ảnh chụp Cơ Cấu Tổ Chức cho thấy nhiều vị trí
"chưa có ai giữ".

**Đã làm**: thêm 2 checkbox MỚI vào panel bộ lọc đã có của "📋 Quản Lý Hồ
Sơ" (`hrpfMgFilterPanel` — cùng panel đã có Hình Thức Làm Việc/Căn Cước Công
Dân/Khoảng Ngày Vào Làm Việc, xem mục trước), gộp kiểu OR (tick nhiều ô = hiện
hồ sơ thiếu BẤT KỲ mục nào đã tick, cùng khuôn "🔍 Lọc hồ sơ thiếu thông
tin" ở màn Quản Lý Người Dùng):

- **💼 Chưa gán Chức Danh**
- **🏢 Chưa gán Phòng Ban**

So sánh dựa trên `idn.dept`/`idn.jobTitle` (`hrpfIdentitySnapshot()` — nguồn
CHÂN LÝ là Cơ Cấu Tổ Chức qua `applyPositionAssignment()`, giống đúng cột
"Phòng Ban / Chức Danh" đang hiển thị trên bảng), KHÔNG dùng field thô
`DB.users.dept/jobTitle` (field đó chỉ phục vụ màn Quản Lý Người Dùng, có
thể lệch với chức vụ thật đã gán qua Cơ Cấu Tổ Chức). Dòng nào khớp bộ lọc
đang tick thì tự hiện thêm badge `⚠️ Thiếu Chức Danh`/`⚠️ Thiếu Phòng Ban`
cạnh họ tên — CHỈ hiện đúng mục đang được tick lọc (không làm ồn bảng khi
không ai lọc gì).

Test mới: `tests/test-hrprofile-manage-filter-panel.js` thêm 4 kịch bản (2
hồ sơ mẫu FE004/FE005 thiếu đúng 1 trong 2 trường) — xác nhận lọc riêng từng
ô, gộp OR khi tick cả 2, badge hiện/ẩn đúng. Toàn bộ test Hồ Sơ Nhân Sự liên
quan đã chạy lại xác nhận không có hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 5x. Giá Bán Buôn: lỗi khi Thêm/Xoá giờ hiện THẲNG lý do thật (không chỉ "xem console") (12/2026)

Người dùng báo trực tiếp kèm 2 ảnh (1 ảnh Log hệ thống, 1 ảnh màn hình
MOBILE thật): *"Team IT của tôi vừa up giá ghi vào dsmart nhưng lỗi"* — ảnh
cho thấy alert chỉ báo *"Đã thêm 0/1 dòng thành công, 1 dòng lỗi (xem
console)"*.

**Nguyên nhân**: `applyDsmartPriceUpload()`/`applyDsmartPriceDeleteSelected()`
(`module-itsupport-dsmartprice.js`) — khi 1 dòng ghi/xoá thất bại, server
(`routes/dsmartWholesalePrice.js`) ĐÃ trả về đúng lý do lỗi thật (SQL Server
DSmart16 hoặc validate) trong `data.results[].error`, nhưng client CHỈ
`console.error()` chi tiết đó rồi báo alert "xem console" — trên ĐIỆN THOẠI
(như ảnh người dùng gửi) KHÔNG có cách nào mở DevTools để xem console, nên lý
do lỗi thật hoàn toàn bị giấu kín, người dùng chỉ biết "có lỗi" mà không biết
VÌ SAO để tự xử lý.

**Đã vá**: alert giờ hiện THẲNG nội dung lỗi thật của từng dòng (tối đa 5
dòng đầu, kèm "Mã Khách B2B/Mã Sản Phẩm" để biết đúng dòng nào) ngay trong
hộp thoại — vẫn giữ `console.error()` đầy đủ cho ai có DevTools, nhưng không
còn là cách DUY NHẤT để biết lý do. Áp dụng cho cả "➕ Thêm Giá Mới" (mục 1)
lẫn "🗑️ Xoá hàng loạt" (mục 2).

**Lưu ý cho đội IT**: lỗi THẬT của dòng cụ thể trong ảnh người dùng gửi
(240000000001 / 296019320000) phải đợi thử lại với bản vá này mới biết chính
xác — các ràng buộc của bảng CSPRICE thật trên DSmart16 ngoài 5 cột đã xác
nhận (VD Mã Khách B2B/Mã Sản Phẩm phải đã tồn tại sẵn trong hệ thống DSmart)
chưa kiểm được trực tiếp từ môi trường phát triển (xem mục "5t" — lưu ý khi
deploy tính năng gốc). Thử lại lượt upload sau khi deploy bản vá, lỗi thật sẽ
hiện ngay trong hộp thoại.

Test mới: `tests/test-dsmart-price-ui.js` thêm 3 kịch bản (bấm nút Apply thật
qua UI, mock server trả về 1 dòng lỗi có thông điệp thật, xác nhận alert hiện
đúng nội dung lỗi + số liệu thành công/lỗi). Toàn bộ test Giá Bán Buôn liên
quan đã chạy lại xác nhận không có hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 5y. LỖI THẬT PRODUCTION đã vá: Giá Bán Buôn — "Invalid column name 'ID'." khi Thêm/Sửa/Xoá CSPRICE (12/2026)

Nhờ bản vá "hiện lỗi thật thay vì xem console" (mục "5x" ngay trên), người
dùng gửi lại được ảnh chụp lỗi THẬT: *"Invalid column name 'ID'."*.

**Nguyên nhân gốc**: giả định "CSPRICE có cột ID tự tăng (identity)" — ghi
ở đầu `lib/dsmartSqlClient.js`, nói là người dùng đã xác nhận qua trao đổi
— **SAI trên CSDL DSmart16 Trung Tâm thật**. `insertWholesalePrice()`/
`updateWholesalePrice()`/`deleteWholesalePrice()` dùng CỨNG tên cột `ID`
(`OUTPUT INSERTED.ID`, `WHERE ID = ...`), khiến **MỌI** lượt Thêm/Sửa/Xoá
giá đều lỗi ngay từ dòng đầu tiên — không phải lỗi dữ liệu dòng cụ thể như
nghi ngờ ban đầu, mà là lỗi tên cột sai cho TOÀN BỘ tính năng.

**Cách vá (tự sửa, không cần ai tra tay tên cột đúng)**: hệ thống giờ
**TỰ TRA CỨU** tên cột identity thật của `dbo.CSPRICE` qua catalog view
chuẩn `sys.identity_columns` của SQL Server (luôn đúng bất kể tên cột thật
là gì — không còn đoán/hard-code), cache lại cho các lượt ghi sau (chỉ tra
1 lần/kết nối, tự xoá cache khi đổi cấu hình kết nối). An toàn SQL injection:
tên cột lấy từ catalog view (không phải input người dùng) + còn validate
thêm bằng regex allow-list trước khi dùng.

**Công cụ chẩn đoán mới** (phòng khi CSPRICE không có cột identity nào, hoặc
cần xem lại toàn bộ cấu trúc cột): nút **"🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE"**
MỚI, cạnh "🔌 Kiểm Tra Kết Nối" (Cấu Hình Kết Nối, admin) — liệt kê đầy đủ
cột thật (tên/kiểu dữ liệu/NULL hay không) + đánh dấu rõ cột nào là ID tự
tăng. Chỉ đọc metadata (`INFORMATION_SCHEMA.COLUMNS`/`sys.identity_columns`),
không đụng dữ liệu thật trong CSPRICE — không bắt buộc bấm trước khi dùng
bình thường, chỉ để đội IT tự chẩn đoán thêm khi cần.

Test mới: `tests/test-dsmart-identity-column-discovery.js` (7 kịch bản, mô
phỏng THẬT gói `mssql` qua require.cache — khác hẳn
`test-dsmart-wholesale-price.js` vốn stub nguyên `lib/dsmartSqlClient` nên
không phủ được logic SQL thật) — xác nhận tự tra cứu đúng cột KHÁC "ID",
dùng cache đúng ở lượt 2, UPDATE/DELETE dùng đúng cột, tái hiện đúng lỗi
thật đã gặp làm đối chứng, báo lỗi rõ ràng khi không có cột identity nào.
Toàn bộ test Giá Bán Buôn khác đã chạy lại xác nhận không có hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 5z. Giá Bán Buôn: thêm phân trang mục "2. Quản Lý Giá Đã Hết Hạn"/"3. Lịch Sử Thao Tác" (12/2026)

Theo yêu cầu người dùng: *"nhớ phân trang ở hai mục Quản lý lịch sử và Lịch
sử thao tác nhé"*. Dùng chung `buildPaginationBoxHTML()`/`paginateList()`
(core.js, cùng bộ phân trang mọi danh sách khác trong hệ thống). Thêm 2 hàm
`onDsmartPriceEntriesFilterChange()`/`onDsmartPriceHistoryFilterChange()` để
đổi bộ lọc tự lùi về trang 1 (tránh đứng trang 3 rồi lọc còn 1 trang thấy
bảng trống khó hiểu). Lưu ý: checkbox chọn dòng để "🗑️ Áp Dụng Xoá Đã Chọn"
chỉ còn tác dụng trên các dòng đang hiện ở TRANG hiện tại — đúng hành vi
chuẩn mọi bảng phân trang khác trong hệ thống.

Test mới: `tests/test-dsmart-price-ui.js` thêm 4 kịch bản (thanh phân trang
hiện đúng tổng số dòng, đổi bộ lọc tự lùi về trang 1). Toàn bộ test Giá Bán
Buôn liên quan đã chạy lại xác nhận không có hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 6a. Hợp Đồng Lao Động: thêm bộ lọc "⏰ Chỉ hiện Quá Hạn" (12/2026)

Theo yêu cầu người dùng kèm ảnh chụp thật (1 hợp đồng vẫn đang trạng thái
"📝 Nháp" dù đã có Ngày Hết Hạn cụ thể): *"Thêm bộ lọc Quá hạn, lọc những
hợp đồng đã quá hạn so với ngày hôm nay nữa nhé"*.

**Thiết kế mấu chốt**: checkbox mới `#hrcFilterOverdue` trong panel bộ lọc
đã có — so **TRỰC TIẾP** Ngày Hết Hạn với hôm nay qua hàm MỚI `hrcIsOverdue()`
(dùng lại `hrcDaysUntilExpiry()` đã có sẵn cho badge cảnh báo sắp/đã hết
hạn), **KHÔNG** dựa vào Trạng Thái hợp đồng (`#hrcFilterStatus="EXPIRED"`)
— vì Trạng Thái do HR tự cập nhật tay/qua luồng riêng, có thể CHƯA kịp
chuyển sang "Hết hạn" dù ngày hết hạn thực tế đã qua (đúng tình huống thật
trong ảnh người dùng gửi). Hợp đồng "Vô thời hạn" (không có Ngày Hết Hạn)
KHÔNG BAO GIỜ tính là quá hạn. Áp dụng cho CẢ bảng lẫn "📊 Xuất Excel" (xuất
đúng phần đang lọc, cùng quy ước các bộ lọc khác của màn này).

Test mới: `tests/test-hrcontract-filter-panel.js` thêm 3 kịch bản (2 hợp
đồng mẫu mới — 1 hợp đồng status ACTIVE nhưng Ngày Hết Hạn đã qua lâu, 1 hợp
đồng status DRAFT nhưng Ngày Hết Hạn ở tương lai xa, đúng mô phỏng tình
huống thật) — xác nhận lọc đúng theo NGÀY bất kể Trạng Thái, bỏ tick hiện
lại đủ danh sách. Toàn bộ test Hợp Đồng Lao Động liên quan đã chạy lại xác
nhận không có hồi quy.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 6b. LỖI THẬT PRODUCTION đã vá LẦN 2: Giá Bán Buôn — CSPRICE KHÔNG CÓ cột ID tự tăng (dùng khoá tự nhiên) (12/2026)

Sau bản vá "5y" (TỰ TRA CỨU tên cột identity qua `sys.identity_columns`
thay vì hard-code "ID"), người dùng thử lại và bấm nút **"🔍 Kiểm Tra Cấu
Trúc Bảng CSPRICE"**, gửi ảnh chụp kết quả THẬT: `⛔ KHÔNG tìm thấy cột
identity nào trên CSPRICE` — kèm đủ 23 cột thật của bảng. Đây **KHÔNG phải**
lỗi tra sai tên cột (như lần 1) — `sys.identity_columns` trả về ĐÚNG, chỉ
là **CSPRICE hoàn toàn không có cột ID tự tăng nào** — bảng này dùng
**khoá tự nhiên (composite key)** nhiều cột, không có surrogate key riêng
(mô hình phổ biến ở ERP cũ, dữ liệu đẩy từ nhiều nguồn khác nhau).

**Cách vá**: `insertWholesalePrice()`/`updateWholesalePrice()`/
`deleteWholesalePrice()` (`lib/dsmartSqlClient.js`) đổi hẳn sang dùng
**khoá tự nhiên 7 cột**: `CUST_ID + TYPE + STK_ID + SKU_ID + WS_ID +
FR_DATE + TO_DATE` (khách hàng + loại giá + kho/quầy + sản phẩm + bảng giá
+ khoảng ngày hiệu lực — suy luận từ đúng cấu trúc bảng thật, loại trừ
`WSPRICE` vì đó là giá trị SẼ bị đổi khi Sửa, và loại trừ các cột sổ sách
`OPEN_DATE`/`MODI_DATE`/`MODIFY`/`USER_ID` vì có thể bị hệ thống khác đụng
tới ngoài tầm kiểm soát). Khi "Thêm Giá Mới", hệ thống ghi đúng 5 cột đã
xác nhận rồi **đọc lại NGAY** dòng vừa ghi để lấy đủ 3 cột còn lại
(`TYPE`/`STK_ID`/`WS_ID`) do SQL Server tự áp DEFAULT — lưu nguyên "khoá tự
nhiên" này (`dsmartKey`) vào mirror nội bộ `dbo.DsmartWholesalePriceEntries`
để Sửa/Xoá sau này khớp lại.

**An toàn chống sửa/xoá nhầm** (vì đây là khoá SUY LUẬN, không phải
PRIMARY KEY khai báo chính thức — môi trường phát triển không truy cập
được CSDL DSmart thật để xác nhận 100%): mọi lượt Sửa/Xoá đều **ĐẾM
`COUNT(*)` theo khoá tự nhiên TRƯỚC** khi ghi thật, cả bước đếm lẫn bước
ghi chạy trong **CÙNG 1 TRANSACTION SQL THẬT** (`sql.Transaction`, đếm có
`WITH (UPDLOCK, HOLDLOCK)` để khoá các dòng khớp lại tới khi commit/rollback
— xem mục "Audit chéo" ngay dưới) — nếu khớp **0 dòng** (đã bị xoá/sửa thủ
công ngoài hệ thống) hoặc khớp **HƠN 1 DÒNG** (khoá suy luận không còn duy
nhất — rủi ro đụng nhầm dòng của khách/sản phẩm khác) thì **ROLLBACK NGAY**,
báo lỗi rõ ràng, không bao giờ âm thầm Sửa/Xoá mù. Sau khi ghi còn
double-check lại `rowsAffected` đúng bằng 1 lần nữa trước khi commit. Lưu ý
kỹ thuật: Ngày Bắt Đầu/Kết Thúc là 1 PHẦN của khoá tự nhiên — sau khi Sửa
đổi ngày, khoá cũ không còn khớp dòng đó nữa, nên `updateWholesalePrice()`
luôn trả về khoá MỚI để hệ thống tự lưu đè lại (không cần thao tác gì
thêm, tự động).

**Công cụ chẩn đoán "🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE" mở rộng thêm**: giờ
hiện cả **PRIMARY KEY/UNIQUE INDEX khai báo thật** trên CSPRICE (nếu có,
tra qua `sys.indexes`/`sys.index_columns`) để đội IT/DBA tự đối chiếu xem
khoá tự nhiên hệ thống đang dùng có khớp đúng ý đồ thiết kế thật của
DSmart hay không — vẫn hoạt động đúng dù không tìm thấy khoá khai báo nào
(các lớp an toàn đếm trước khi ghi không phụ thuộc kết quả tra cứu này,
đây CHỈ là công cụ chẩn đoán/đối chiếu thêm, khuyến nghị dùng trước khi
triển khai diện rộng).

Test: `tests/test-dsmart-identity-column-discovery.js` (lần vá trước) đã
**thay bằng** `tests/test-dsmart-natural-key-matching.js` (11 kịch bản, mô
phỏng THẬT gói `mssql` qua require.cache, CSPRICE giả lập KHÔNG có cột
identity nào — đúng thực tế thật) — xác nhận: ghi được dù không có cột
identity, đọc lại đủ khoá tự nhiên gồm cột DEFAULT, Sửa/Xoá khớp đúng 1
dòng, khoá MỚI sau Sửa vẫn dùng được cho lượt kế tiếp, **DỪNG LẠI (ROLLBACK)**
khi khoá khớp 0 hoặc >1 dòng (2 kịch bản an toàn riêng, xác nhận cả
transaction BEGIN/COMMIT/ROLLBACK đúng tuần tự), chặn giá trị không hợp lệ
(NaN) ngay từ đầu, `inspectCspriceColumns()` trả đúng
`identityColumn=null`/`naturalKeyColumns`/`keyIndexes`. Toàn bộ test Giá
Bán Buôn khác (`test-dsmart-wholesale-price.js` 29 kịch bản,
`test-dsmart-price-ui.js` 41 kịch bản) đã chạy lại xác nhận không có hồi
quy.

**Audit chéo 2 agent độc lập trước khi merge (bắt buộc theo CLAUDE.md, vì
đụng ghi dữ liệu THẬT ngoài CSDL, không hoàn tác được)**: 1 agent rà
soát bảo mật/logic (`lib/dsmartSqlClient.js`/`routes/dsmartWholesalePrice.js`/
`jobs/dsmartAutoDeleteExpiredPrices.js`), 1 agent tự chạy lại toàn bộ test +
dò thêm edge-case bằng script độc lập. SQL injection: xác nhận SẠCH (mọi
giá trị đều tham số hoá qua `.input()`). Phát hiện 2 vấn đề THẬT đã vá
ngay trong cùng đợt:
1. **(Mức CAO)** Bản vá ban đầu đếm `COUNT(*)` và chạy UPDATE/DELETE qua 2
   round-trip TÁCH RỜI (không transaction) — nếu có 1 lượt ghi KHÁC chen
   đúng vào giữa 2 bước đó (VD 2 tab admin cùng sửa gần như đồng thời),
   UPDATE/DELETE vẫn có thể CHẠM nhiều hơn 1 dòng trước khi code kịp phát
   hiện. **Đã vá**: gộp đếm+ghi vào 1 `sql.Transaction` thật, đếm có
   `WITH (UPDLOCK, HOLDLOCK)` để khoá các dòng khớp lại tới khi
   commit/rollback — chặn hẳn lỗ hổng, không còn cửa sổ race.
2. **(Mức TRUNG BÌNH)** Bước đọc lại khoá tự nhiên sau khi ghi có khớp
   thêm theo `WSPRICE` — cột này khai báo kiểu `numeric` nhưng không xác
   nhận được chính xác precision/scale thật, nếu CSDL làm tròn khác với
   `sql.Decimal(18,4)` phía ứng dụng, so sánh `=` có thể trật dù ghi đã
   THÀNH CÔNG, gây báo lỗi oan. **Đã vá**: bỏ `WSPRICE` khỏi điều kiện
   khớp, chỉ dùng 4 cột định danh nghiệp vụ không có rủi ro làm tròn
   (`CUST_ID`/`SKU_ID`/`FR_DATE`/`TO_DATE`).

Tiện thể vá thêm 2 việc nhỏ agent phát hiện: thêm `Number.isFinite()` chặn
giá trị Giá không hợp lệ NGAY trong `lib/dsmartSqlClient.js` (phòng vệ sâu,
dù route đã chặn từ trước); job tự động xoá hết hạn giờ ghi thêm vài dòng
lỗi THẬT (không chỉ số lượng) vào System Log để đội IT tự chẩn đoán ngay
trên UI, không cần quyền xem console server.

**Rủi ro còn tồn đọng (nêu rõ, không giấu, SAU khi đã vá 2 vấn đề audit
chéo phát hiện ở trên)**: khoá tự nhiên vẫn là suy luận từ cấu trúc cột
thật, KHÔNG phải xác nhận chính thức từ đội DSmart — nếu suy luận không
đúng 100% ý đồ thiết kế thật (VD Ngày Kết Thúc không thực sự là 1 phần
khoá phân biệt NGAY TỪ ĐẦU, tức có sẵn >1 dòng trùng khoá trước khi ứng
dụng này động tới), lớp an toàn (đếm trong transaction, chặn khớp >1 dòng)
sẽ TỰ CHẶN và báo lỗi rõ ràng thay vì âm thầm sửa/xoá sai — khuyến nghị
đội IT dùng nút "🔍 Kiểm Tra Cấu Trúc Bảng CSPRICE" xác nhận lại với đội
DSmart/DBA trước khi dùng thật diện rộng, và thử 1-2 dòng nhỏ (thêm/sửa/xoá)
trước khi dùng hàng loạt. Một rủi ro nhỏ khác không thể loại bỏ hoàn toàn
bằng code (giới hạn kiến trúc, không phải lỗi mới): nếu tiến trình server
dừng đột ngột NGAY SAU KHI ghi CSPRICE thành công nhưng TRƯỚC KHI kịp cập
nhật mirror nội bộ `dbo.DsmartWholesalePriceEntries`, mirror có thể tạm
thời không khớp CSPRICE thật — cần đối chiếu thủ công trong trường hợp
hiếm gặp này (không có giao dịch phân tán giữa 2 CSDL khác nhau).

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 6c. LỖI THẬT PRODUCTION đã vá LẦN 3: Giá Bán Buôn — tài khoản SQL DSmart KHÔNG có quyền SELECT trên CSPRICE (12/2026)

Người dùng thử lại ngay sau bản vá "6b" và gặp lỗi THẬT: *"Đã ghi CSPRICE
nhưng lỗi khi đọc lại khoá tự nhiên của dòng vừa ghi: The SELECT permission
was denied on the object 'CSPRICE', database 'DSMART16', schema 'dbo'."*
Thông báo lỗi tự nó đã nói rõ: **dữ liệu dòng đó NHIỀU KHẢ NĂNG đã ghi
thành công** vào CSPRICE thật — lỗi xảy ra ở bước đọc lại để xác nhận SAU
khi ghi, không phải lúc ghi.

**Nguyên nhân gốc**: tài khoản SQL tạo riêng cho tính năng này (đúng
nguyên tắc least-privilege đã thống nhất lúc đầu) **CHỈ được GRANT
INSERT/UPDATE/DELETE trên CSPRICE, KHÔNG có SELECT**. Bản vá "6b" (khoá tự
nhiên) đọc lại khoá bằng 1 câu `SELECT` riêng sau khi ghi — câu này bị
CSDL từ chối thẳng, không phải lỗi logic mà là lỗi QUYỀN tài khoản.

**Cách vá**: bỏ HẲN mọi câu `SELECT` trên dữ liệu CSPRICE. Dùng mệnh đề
`OUTPUT INSERTED.*`/`OUTPUT DELETED.*` **ngay trên chính câu lệnh**
INSERT/UPDATE/DELETE để lấy lại dữ liệu dòng vừa ảnh hưởng — `OUTPUT` đọc
trực tiếp từ thao tác ghi (không phải 1 câu SELECT độc lập trên bảng), chỉ
cần đúng quyền ghi đã có sẵn:
- **Thêm Giá Mới**: `INSERT ... OUTPUT INSERTED.*` — 1 câu lệnh DUY NHẤT,
  tự rollback nếu lỗi (kể cả lỗi ở OUTPUT), không còn tình trạng "ghi xong
  nhưng báo lỗi ở bước sau" như bản vá "6b".
- **Sửa/Xoá**: `UPDATE`/`DELETE ... OUTPUT ...` chạy trong 1 **transaction
  SQL thật** — đọc SỐ DÒNG mà `OUTPUT` trả về (đã là số dòng vừa ảnh hưởng,
  không cần đếm riêng): khớp đúng 1 dòng → COMMIT; khớp 0 dòng → COMMIT
  (không có gì thay đổi, vô hại); khớp **NHIỀU HƠN 1 dòng** (khoá tự nhiên
  suy luận không còn duy nhất) → **ROLLBACK NGAY để HOÀN TÁC** thao tác đã
  lỡ áp dụng cho nhiều dòng, báo lỗi rõ ràng — giữ nguyên đúng mức an toàn
  chống sửa/xoá nhầm như bản vá "6b", chỉ đổi cách phát hiện (không cần
  `SELECT COUNT(*)` nữa).

Test: `tests/test-dsmart-natural-key-matching.js` viết lại hoàn toàn theo
cơ chế mới (12 kịch bản) — mock gói `mssql` giờ còn mô phỏng ĐÚNG 2 điều
quan trọng: (1) **ROLLBACK THẬT SỰ hoàn tác dữ liệu** (snapshot lúc
`begin()`, phục hồi lúc `rollback()` — không chỉ log suông, để kiểm chứng
đúng lớp an toàn chống sửa/xoá nhầm vẫn hoạt động đúng với cơ chế OUTPUT
mới); (2) **mọi câu SELECT dữ liệu thật trên CSPRICE đều bị từ chối** (tái
hiện đúng lỗi quyền thật) — nếu code lỡ thêm lại 1 câu SELECT như vậy,
test này bắt được ngay, không phải đợi production báo lại lần 4. Toàn bộ
test Giá Bán Buôn khác (`test-dsmart-wholesale-price.js` 29 kịch bản,
`test-dsmart-price-ui.js` 41 kịch bản) đã chạy lại xác nhận không có hồi
quy — tổng 82 kịch bản pass.

**Lưu ý cho đội IT/vận hành**: những lượt "Thêm Giá Mới" đã báo lỗi dạng
"Đã ghi CSPRICE nhưng lỗi khi đọc lại khoá tự nhiên..." ở bản vá "6b" (TRƯỚC
bản vá này) **có thể đã ghi dữ liệu thật vào CSPRICE** dù hệ thống báo lỗi
và KHÔNG tạo được hồ sơ quản lý trong mục "2. Quản Lý Giá Đã Hết Hạn" của
tính năng này (vì bước xác nhận thất bại nên hồ sơ mirror nội bộ không
được tạo) — nên kiểm tra thủ công trên DSmart xem các dòng đó đã tồn tại
chưa để tránh nộp trùng, và nếu cần sửa/xoá các dòng đó thì phải thao tác
trực tiếp trên DSmart (hệ thống này không quản lý được các dòng không có
hồ sơ mirror).

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 6d. LỖI THẬT PRODUCTION đã vá LẦN 4: Giá Bán Buôn — ghi thiếu cột khiến DSmart KHÔNG áp dụng được giá (12/2026)

Sau bản vá "6c" (ghi thành công kỹ thuật, không còn lỗi SQL), người dùng tự
đối chiếu dòng vừa ghi với 1 dòng giá THẬT đang hoạt động bình thường (qua
SSMS, `SELECT * FROM CSPRICE`) và phát hiện: dòng hệ thống này ghi thiếu
`TYPE`/`UNIT_SYMB`/`BASE_UNIT`/`UNITCONV`/`VAT_INCL`/`TAX_CODE`/`STATUS` —
ghi "thành công" về mặt kỹ thuật (không lỗi SQL) nhưng **DSmart không áp
dụng được giá** vì thiếu dữ liệu nghiệp vụ.

**Nguồn xác nhận công thức (KHÔNG phải suy đoán)**: người dùng gửi nguyên
văn mã nguồn phần mềm áp giá CŨ (`BRG_APP.sql`, stored procedure
`_job_sp_WEBAPP_Item_Price` — chính CSDL cầu nối DSmart từng dùng để đẩy
giá bán buôn vào CSPRICE trước khi có tính năng này):

```sql
INSERT INTO CSPRICE (CUST_ID, TYPE, SKU_ID, UNIT_SYMB, BASE_UNIT, UNITCONV,
                      WSPRICE, VAT_INCL, TAX_CODE, OPEN_DATE, MODI_DATE,
                      STATUS, FR_DATE, TO_DATE)
SELECT CUST_ID, '04', SKU_ID, PICEUNIT, PICEUNIT, UNITCONV, WSPRICE, 1,
       TAX_CODE, GETDATE(), GETDATE(), 1, startDate, endDate
FROM SKU_DEF ...
```

**Cách vá**: `insertWholesalePrice()` (`lib/dsmartSqlClient.js`) giờ ghi
ĐỦ các cột theo đúng công thức trên:
- `TYPE` = hằng số cố định `'04'`, `VAT_INCL` = hằng số `1`, `STATUS` =
  hằng số `1` (rất có thể **thiếu `STATUS`** là nguyên nhân chính khiến
  DSmart không áp dụng được giá).
- `UNIT_SYMB`/`BASE_UNIT`/`UNITCONV`/`TAX_CODE` — **tra từ bảng
  `dbo.SKU_DEF`** (CÙNG CSDL DSmart16, KHÁC bảng CSPRICE) theo đúng
  `SKU_ID`, qua hàm mới `lookupSkuDefUnitInfo()`. `UNIT_SYMB`/`BASE_UNIT`
  CÙNG lấy giá trị `PICEUNIT` (đúng công thức gốc — không phải 2 cột độc
  lập). Không tìm thấy `SKU_ID` trong `SKU_DEF` → báo lỗi rõ ràng (cần bổ
  sung danh mục sản phẩm trên DSmart), KHÔNG ghi gì vào CSPRICE.
- `WS_ID`/`USER_ID`/`STK_ID` — script gốc KHÔNG set, giữ nguyên như hệ
  thống này đã làm từ đầu (không cần sửa).

**Quyền SQL MỚI cần xin thêm**: bảng `SKU_DEF` CÙNG CSDL DSmart16 nhưng
KHÁC bảng CSPRICE, nên quyền SELECT bị chặn trên CSPRICE (vá "6c") KHÔNG
áp dụng cho bảng này — **cần xin DBA cấp thêm quyền SELECT riêng trên
`dbo.SKU_DEF`** cho đúng tài khoản SQL đang dùng. Nếu bị từ chối quyền, hệ
thống báo lỗi rõ ràng ngay khi thử ghi (không bao giờ ghi dòng thiếu dữ
liệu nữa) — **công cụ chẩn đoán mới**: nút **"🔍 Kiểm Tra Quyền Đọc
SKU_DEF (Đơn Vị Tính)"** (cạnh "🔌 Kiểm Tra Kết Nối"/"🔍 Kiểm Tra Cấu Trúc
Bảng CSPRICE" trong Cấu Hình Kết Nối, admin) để đội IT tự xác nhận quyền
đã đủ TRƯỚC khi thử ghi giá thật, không cần đợi submit 1 dòng thật rồi
mới biết lỗi quyền.

Test: `tests/test-dsmart-natural-key-matching.js` thêm 6 kịch bản mới (16
kịch bản, từ 12) — xác nhận tra đúng `SKU_DEF` + ghi đủ
`TYPE`/`VAT_INCL`/`STATUS`/`UNIT_SYMB`/`BASE_UNIT`/`UNITCONV`/`TAX_CODE`,
báo lỗi rõ ràng khi KHÔNG tìm thấy `SKU_ID` trong `SKU_DEF` (phân biệt với
lỗi bị từ chối quyền SELECT), `testSkuDefAccess()` trả đúng kết quả/lỗi.
`tests/test-dsmart-wholesale-price.js` thêm 3 kịch bản cho route MỚI
`POST /config/test-skudef-access` (32 kịch bản, từ 29). Toàn bộ test Giá
Bán Buôn khác (`test-dsmart-price-ui.js` 41 kịch bản) đã chạy lại xác nhận
không có hồi quy — tổng 89 kịch bản pass.

**Lưu ý cho đội IT/vận hành**: những lượt "Thêm Giá Mới" đã ghi THÀNH CÔNG
(không lỗi SQL) ở bản vá "6c" (TRƯỚC bản vá này) đã ghi THIẾU các cột trên
— DSmart KHÔNG áp dụng được giá dù dữ liệu đã có trong CSPRICE. Cần kiểm
tra thủ công trên DSmart các dòng đã nộp trong khoảng thời gian đó, sửa
bổ sung hoặc xoá/nộp lại qua tính năng này (SAU KHI đã xin quyền SELECT
trên SKU_DEF) để đảm bảo giá thực sự được áp dụng.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới. **Riêng quyền SQL
trên DSmart16 Trung Tâm (GRANT SELECT trên `dbo.SKU_DEF`) là thao tác 1
lần CẦN LÀM trên hệ thống DSmart thật — không phải thay đổi trong code
này, nhưng BẮT BUỘC phải có trước khi tính năng hoạt động đúng.** Script
T-SQL mẫu (CREATE LOGIN + CREATE USER + GRANT INSERT/UPDATE/DELETE trên
CSPRICE + GRANT SELECT trên SKU_DEF, dùng CHUNG được cho cả DSmart16 Trung
Tâm lẫn CSDL DSmart của TỪNG siêu thị khi bật fan-out, mục 6n) — xem
`deploy/Dsmart16-Cap-Quyen-Tai-Khoan-Gia-Ban-Buon.sql` (12/2026, tạo SAU khi
có tính năng fan-out xuống siêu thị — trước đó quyền ở DSmart16 Trung Tâm
do đội DBA khách hàng tự cấp tay theo mô tả yêu cầu, KHÔNG có script lưu
sẵn trong repo).

## 6e. LỖI THẬT PRODUCTION đã vá LẦN 5: Giá Bán Buôn — sửa SAI mô hình dữ liệu, khoá chính thật CHỈ gồm (CUST_ID, SKU_ID) (12/2026)

Sau khi được cấp quyền SELECT trên `SKU_DEF` (vá "6d"), người dùng thử
"Thêm Giá Mới" lại đúng cặp Mã Khách B2B/Mã Sản Phẩm đã bị ghi thiếu cột ở
sự cố "6c" (chưa tự xoá qua SSMS) và gặp lỗi THẬT:

```
Violation of PRIMARY KEY constraint 'PK_CSPRICE'. Cannot insert duplicate
key in object 'dbo.CSPRICE'. The duplicate key value is (240000000001,
296019310000).
```

Người dùng tự đối chiếu qua SSMS (`sys.indexes`/`sys.index_columns`) xác
nhận: **`PK_CSPRICE` CHỈ gồm đúng 2 cột `(CUST_ID, SKU_ID)`** — không phải
tổ hợp 7 cột (`CUST_ID+TYPE+STK_ID+SKU_ID+WS_ID+FR_DATE+TO_DATE`) suy luận
SAI ở bản vá "6b" (Lần 2). Người dùng xác nhận thêm đúng quy tắc nghiệp vụ
thật: **1 Mã Khách B2B có thể set giá cho NHIỀU Mã Sản Phẩm khác nhau, và
1 Mã Sản Phẩm cũng có thể được NHIỀU Mã Khách B2B khác nhau set giá riêng
— chỉ khi TRÙNG CẢ 2 (đúng Mã Khách B2B + đúng Mã Sản Phẩm) mới cần GHI
ĐÈ, còn lại là thêm dòng mới** — khớp đúng 100% với cấu trúc PK thật vừa
xác nhận.

**Ý nghĩa quan trọng (sửa lại hiểu nhầm trước đây)**: CSPRICE **KHÔNG
PHẢI** bảng "lịch sử giá nhiều dòng/1 cặp khách+SP phân biệt bởi
FR_DATE/TO_DATE" như đã hiểu ở các bản vá trước — mỗi cặp (CUST_ID,
SKU_ID) **CHỈ CÓ ĐÚNG 1 DÒNG DUY NHẤT** trên CSPRICE tại một thời điểm.

**Cách vá**:
- `NATURAL_KEY_COLUMNS` (`lib/dsmartSqlClient.js`) rút từ 7 cột SAI xuống
  đúng 2 cột `(CUST_ID, SKU_ID)` theo PK thật — áp dụng cho cả khớp
  Sửa/Xoá lẫn phát hiện trùng khoá lúc Thêm.
- `insertWholesalePrice()` dùng đúng khuôn **upsert chuẩn** (sửa lại sau
  audit chéo 4 agent — bản đầu "INSERT rồi bắt lỗi trùng khoá PK_CSPRICE
  để chuyển sang ghi đè" là cách vá KHÔNG triệt để, dựa exception-driven
  control flow cho 1 tình huống BÌNH THƯỜNG, dễ nhiễu log lỗi production
  và có thể nhầm 1 ràng buộc UNIQUE khác thành trùng khoá chính): giờ
  **THỬ UPDATE TRƯỚC** (ghi đè ĐỦ LẠI toàn bộ cột theo đúng công thức
  "6d" — `TYPE`/`UNIT_SYMB`/`BASE_UNIT`/`UNITCONV`/`WSPRICE`/`VAT_INCL`/
  `TAX_CODE`/`STATUS`/`FR_DATE`/`TO_DATE`/`MODI_DATE`); nếu UPDATE khớp 0
  dòng (CHƯA có dòng nào) mới INSERT dòng MỚI — **KHÔNG còn báo lỗi cho
  người dùng khi trùng khoá, và không còn cần phân biệt "lỗi trùng khoá"
  khỏi lỗi SQL khác**. `OPEN_DATE` CHỈ được backfill (gán `GETDATE()`)
  nếu đang NULL (dòng cũ hỏng từ sự cố "6c"), GIỮ NGUYÊN nếu đã có giá
  trị hợp lệ (không đổi lại ngày mở giá gốc của dòng đang hoạt động bình
  thường). Lợi ích phụ: cơ chế này TỰ khắc phục luôn các dòng cũ bị ghi
  thiếu cột từ sự cố "6c" mà không cần đội IT tự xoá/sửa tay qua SSMS.
- `routes/dsmartWholesalePrice.js` (`POST /apply`): mỗi dòng được xử lý
  trong 1 khoá riêng theo đúng cặp `(CUST_ID, SKU_ID)` (`withAppLock`,
  cùng cơ chế đã dùng cho StocktakeCounts) để 2 request THẬT đồng thời
  cho cùng cặp tự xếp hàng, tránh mirror nội bộ bị lệch. Khi phát hiện
  ghi đè, tự đánh dấu **TẤT CẢ** entry mirror nội bộ
  (`dbo.DsmartWholesalePriceEntries`) đang `ACTIVE` cho đúng cặp này
  (không chỉ entry đầu tiên khớp) sang trạng thái `DELETED` (lịch sử
  thao tác ghi rõ `AUTO_OVERWRITTEN`, kèm snapshot giá/ngày CŨ để phục
  vụ tra soát), tránh nhiều entry `ACTIVE` cùng trỏ vào 1 dòng CSPRICE
  thật; entry MỚI tạo ra với hành động `INSERT_OVERWRITE` trong lịch sử.
  `overlapsExisting()` (cảnh báo lúc xem trước file Excel) đổi từ so
  khoảng ngày chồng nhau sang chỉ cần trùng (CUST_ID, SKU_ID) — đúng với
  PK thật không phân biệt theo ngày hiệu lực nữa.
- Giao diện (`module-itsupport-dsmartprice.js`): cảnh báo xem trước đổi
  từ "⚠️ Đã có dòng cùng khoảng ngày" sang "⚠️ Sẽ GHI ĐÈ giá đang có";
  thông báo kết quả sau khi ghi nêu rõ số dòng đã ghi đè.

**Quy trình**: thay đổi được audit chéo bởi **4 agent độc lập** (dò lỗi
line-by-line/removed-behavior, dò theo caller/callee xuyên file, dò
cleanup/hiệu năng, dò kiến trúc/CLAUDE.md) trước khi merge — đúng yêu
cầu "QUY TẮC SỐNG CÒN" cho thay đổi production-critical. Audit phát hiện
và đã sửa: (1) cách nhận diện lỗi trùng khoá quá rộng → bỏ hẳn, chuyển
sang khuôn upsert chuẩn; (2) chỉ đánh dấu DELETED entry mirror đầu tiên
khớp → sửa thành TẤT CẢ; (3) thiếu khoá chống race giữa các request đồng
thời → thêm `withAppLock`; (4) thiếu kịch bản Playwright thao tác THẬT
cho cảnh báo/kết quả ghi đè mới → đã bổ sung.

Test: `tests/test-dsmart-natural-key-matching.js` 19 kịch bản (từ 16,
Lần 5: ghi đè tự động, backfill `OPEN_DATE` có điều kiện, lỗi SQL khác
không bị nhầm thành ghi đè), đồng thời sửa lại toàn bộ mock/assertion
theo đúng khoá 2 cột + khuôn upsert mới. `tests/test-dsmart-wholesale-price.js`
35 kịch bản (từ 32, gồm: ghi đè đánh dấu TẤT CẢ entry cũ DELETED kèm
snapshot giá cũ; khác Mã Khách B2B hoặc khác Mã Sản Phẩm thì KHÔNG ghi
đè; mirror tồn đọng >1 entry ACTIVE vẫn dọn sạch hết). `test-dsmart-price-ui.js`
(Playwright THẬT) 44 kịch bản (từ 41, thêm thao tác chọn file + bấm nút
THẬT qua cảnh báo/kết quả ghi đè mới). Tổng **98 kịch bản pass** (từ 89).

**Lưu ý cho đội IT/vận hành**: từ bản vá này, thử lại "Thêm Giá Mới" cho
dòng lỗi "6c" để lại (CUST_ID=240000000001/SKU_ID=296019310000) sẽ TỰ
GHI ĐÈ đúng dữ liệu — KHÔNG cần tự xoá/sửa tay qua SSMS như hướng dẫn ở
bản vá "6c" nữa (vẫn làm được qua SSMS nếu muốn, nhưng không còn bắt
buộc).

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới/quyền SQL nào khác
ngoài quyền đã xin ở bản vá "6d".

## 6f. LỖI THẬT PRODUCTION đã vá LẦN 6: Giá Bán Buôn — tự sửa 2 điểm sai lệch so với công thức gốc BRG_APP.sql khi ghi đè (12/2026)

Sau khi vá "6e" (upsert chuẩn, khoá chống race, dọn hết entry cũ), IT báo
giá ghi qua tính năng này **chưa đồng bộ xuống được các siêu thị**. Người
dùng tự đối chiếu 2 dòng CSPRICE thật qua SSMS (1 dòng do tool này ghi, 1
dòng do phần mềm DSmart gốc ghi) và nghi ngờ tool tự thêm sai lệch, yêu
cầu rà lại đúng nguyên văn `_job_sp_WEBAPP_Item_Price` (`BRG_APP.sql`).

**Rà lại kỹ nguyên văn câu UPDATE của bản gốc**:

```sql
update T
set T.LASTWSPR=T.WSPRICE, T.WSPRICE = S.WSPRICE, T.OPEN_DATE = GETDATE(),
    T.MODI_DATE = GETDATE(), STATUS=1, FR_DATE=startDate, TO_DATE=endDate
```

Phát hiện **2 điểm sai lệch THẬT** so với bản vá "6e":

- **`LASTWSPR`**: bản gốc LUÔN lưu giá CŨ vào cột này trước khi ghi đè —
  bản vá "6e" bỏ sót hoàn toàn cột này, giá cũ bị mất không dấu vết. Vá:
  thêm `LASTWSPR = WSPRICE` NGAY TRƯỚC `WSPRICE = @price` trong CÙNG 1
  mệnh đề `SET` của câu UPDATE (T-SQL đảm bảo mọi biểu thức trong `SET`
  đọc giá trị CŨ của dòng trước khi cập nhật, nên viết trên 1 dòng vẫn
  cho đúng kết quả như bản gốc).
- **`OPEN_DATE`**: bản gốc LUÔN set lại `GETDATE()` mỗi lần ghi giá (kể cả
  ghi đè). Bản vá "6e" CHỈ set nếu đang NULL (lựa chọn tự thêm lúc code,
  không có trong bản gốc, với lý do "giữ nguyên ngày mở giá gốc" — SAI vì
  phần mềm gốc không có khái niệm đó, OPEN_DATE là mốc "lần set giá gần
  nhất"). Vá: bỏ hẳn điều kiện `ISNULL(...)`, LUÔN gán `GETDATE()`.

**Về USER_ID/WS_ID (đều = 0 trong dòng tool ghi, khác dòng mẫu có USER_ID/
WS_ID khác 0)**: tra cứu thêm trong `BRG_APP.sql`, xác nhận đây là 2 cột
audit chung "máy trạm/người dùng nào thao tác" dùng y hệt ở nhiều bảng
KHÁC hoàn toàn không liên quan tới giá (`STOCKBLK`, `GOODS`) — và chính
`_job_sp_WEBAPP_Item_Price` (phần mềm áp giá cũ) **cũng KHÔNG hề set 2 cột
này khi ghi CSPRICE**. Vì vậy **KHÔNG sửa** — để nguyên 0 như bản vá "6e"
đã làm, vì đây mới là hành vi khớp đúng bản gốc.

**Giới hạn quan trọng, nêu rõ không giấu**: `BRG_APP.sql` chỉ mô tả bước
"bảng trung gian BRG_APP → CSPRICE trên DSmart16 Trung Tâm". Bước **"CSPRICE
DSmart16 Trung Tâm → xuống từng siêu thị"** (đúng cái IT đang báo lỗi)
**không xuất hiện ở đâu trong file này** — đây là một bước hoàn toàn khác,
nằm ngoài phạm vi mã nguồn đang có. 2 điểm vá trên (LASTWSPR/OPEN_DATE) là
sai lệch THẬT đã xác nhận chắc chắn so với bản gốc nên vá ngay, nhưng
**chưa có cơ sở khẳng định đây là nguyên nhân** khiến giá không đồng bộ
xuống siêu thị — người dùng sẽ hỏi lại đội DSmart/IT về tiêu chí của bước
đồng bộ đó (bảng riêng? cột nào? tần suất quét?) để tra tiếp.

Test: `tests/test-dsmart-natural-key-matching.js` sửa lại kịch bản ghi đè
để xác nhận đúng hành vi MỚI (OPEN_DATE luôn reset, LASTWSPR lưu đúng giá
cũ qua 2 lần ghi đè liên tiếp) — vẫn 19 kịch bản (sửa nội dung, không đổi
số lượng). `test-dsmart-wholesale-price.js` (35) + `test-dsmart-price-ui.js`
(44) chạy lại xác nhận không hồi quy. Tổng **98 kịch bản pass** (không đổi
số lượng so với "6e", chỉ sửa lại 1 kịch bản cho đúng hành vi mới).

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới/quyền SQL nào khác.

## 6g. Giá Bán Buôn — thêm nút "🗑️ Xoá" cho dòng ĐANG ACTIVE ở "2. Quản Lý Giá Đã Hết Hạn" (12/2026)

Người dùng phát hiện: dòng giá còn hiệu lực (chưa qua Ngày Kết Thúc) chỉ
có nút "✏️ Sửa", **không có cách nào xoá sớm được** — mục "2. Quản Lý Giá
Đã Hết Hạn" chỉ cho tick chọn xoá hàng loạt với dòng ĐÃ THẬT SỰ qua Ngày
Kết Thúc (`isExpiredNotDeleted = isActive && toDate < hôm nay`). Đây là
thiết kế an toàn có chủ ý (tránh xoá nhầm giá đang chạy tại quầy), nhưng
thiếu hẳn 1 lối ra khi cần xoá sớm (VD dòng nhập nhầm/dòng test).

**Thêm mới**: nút **"🗑️ Xoá"** cạnh nút "✏️ Sửa" cho MỌI dòng ACTIVE
(`module-itsupport-dsmartprice.js`, `deleteDsmartPriceActiveEntry()`) —
gọi đúng route xoá đã có sẵn (`POST /api/dsmart-price/entries/:id/delete`,
không đổi gì ở server). Xác nhận **2 LỚP** nếu giá đang THẬT SỰ áp dụng
tại quầy ngay lúc bấm (`FR_DATE <= hôm nay <= TO_DATE`) — lớp đầu xác
nhận xoá thật khỏi CSPRICE (không hoàn tác được), lớp 2 nhắc rõ "giá này
đang áp dụng tại quầy, chắc chắn muốn xoá ngay không đợi hết hạn?"; chỉ
1 lớp nếu giá CHƯA tới hiệu lực (🔵 Sắp áp dụng — chưa ai dùng thật).

Không đổi gì ở server/route/quyền — chỉ thêm 1 nút ở client gọi lại route
xoá đã có. Test: `test-dsmart-price-ui.js` thêm 3 kịch bản thao tác bấm
nút THẬT (từ 44 lên 47 kịch bản). Tổng Giá Bán Buôn: 19+35+47 = **101
kịch bản pass** (từ 98).

Không cần thao tác deploy gì thêm ngoài copy code.

## 6h. LỖI THẬT đã vá: cột "Chi Tiết" ở "3. Lịch Sử Thao Tác" hiện nhầm "Tick tay" cho dòng Thêm/Ghi đè (12/2026)

Người dùng báo: dòng "+ Thêm giá" trong Lịch Sử Thao Tác hiện "Chi Tiết" =
"Tick tay" — vô nghĩa với 1 dòng Thêm giá. Rà lại: Lần 5 thêm 2 giá trị
MỚI (`action: 'INSERT_OVERWRITE'` khi Thêm trùng khoá tự ghi đè;
`mode: 'AUTO_OVERWRITTEN'` khi 1 entry mirror cũ bị tự đánh dấu Xoá vì có
entry khác ghi đè cùng cặp) nhưng **quên cập nhật**
`dsmartPriceHistoryActionBadge()`/`dsmartPriceHistoryDetail()`
(`module-itsupport-dsmartprice.js`) — cả 2 giá trị rơi vào nhánh MẶC ĐỊNH
dành riêng cho Xoá tay, hiện nhầm "Tick tay".

**Cách vá**: 2 hàm trên giờ nhận diện đúng 2 giá trị mới —
`INSERT_OVERWRITE` coi cùng nhóm với `INSERT` (Chi Tiết hiện đúng tên
file/nguồn ghi, badge riêng "♻️ Ghi đè giá"); `mode: 'AUTO_OVERWRITTEN'`
có badge riêng "♻️ Bị ghi đè tự động" + Chi Tiết ưu tiên hiện NGUYÊN VĂN
trường `note` đã có sẵn trong dữ liệu (trước đây bị bỏ qua hoàn toàn).

Lưu ý: "Thao Tác" (nút "↩️ Dùng Lại") trống cho dòng Thêm/Ghi đè là ĐÚNG
thiết kế (chỉ hiện cho dòng đã Xoá) — không phải lỗi, không cần sửa.

Test: `test-dsmart-price-ui.js` thêm 2 dòng fixture (INSERT_OVERWRITE +
AUTO_OVERWRITTEN) + 2 kịch bản xác nhận hiện đúng (49 kịch bản, từ 47).
Tổng Giá Bán Buôn: 19+35+49 = **103 kịch bản pass** (từ 101).

Không cần thao tác deploy gì thêm ngoài copy code.

## 6i. LỖI THẬT đã vá: email "Đã Duyệt" (Phê Duyệt Giá Bán Lẻ/Bán Buôn) thiếu "Lý do" (12/2026)

Người dùng gửi ảnh chụp 1 email "Đã Duyệt" thật nhận được, yêu cầu: khi
hồ sơ Phê Duyệt Giá (Bán Lẻ/Bán Buôn, module `itPriceApprovals`) được
duyệt HOÀN TẤT, email gửi người đề xuất phải kèm "Lý do" để họ biết vì
sao được duyệt.

Rà lại `approveItPriceConfirmed()` (`module-itsupport-price.js`): nhánh
`transition.type === 'COMPLETED'` gọi `notifyUsersByEmail(...)` nhưng
**thiếu tham số `reason` thứ 7** — hạ tầng chung (`buildReasonRowHtml()`/
`EMAIL_REASON_ROW_LABEL`, đợt "thêm Lý do vào MỌI email trả về" trước đó)
đã có sẵn, luồng Từ Chối ngay cạnh đã truyền đúng, riêng nhánh Duyệt
HOÀN TẤT này bị sót. Biến `comment` (ô "📝 Ghi chú phê duyệt" người duyệt
gõ tuỳ chọn lúc bấm Phê Duyệt) đã có sẵn trong scope, chỉ thiếu truyền
vào.

**Cách vá**: truyền `comment` làm tham số thứ 7 (`reason`) của lời gọi
`notifyUsersByEmail('IT_SUPPORT', 'NOTIFY_APPROVED', ...)` ở đúng nhánh
`COMPLETED` — khớp đúng khuôn luồng Từ Chối đã dùng, không đổi gì khác.
Nếu người duyệt để trống ô ghi chú thì khối "📝 Lý do phê duyệt" tự ẩn
(hành vi sẵn có của `buildReasonRowHtml()`), không hiện khối rỗng.

Test: thêm 1 kịch bản mới ở `test-it-support.js` — nộp đề xuất Bán Lẻ
thật, duyệt kèm ghi chú, spy `notifyUsersByEmail()` xác nhận tham số thứ
7 đúng nội dung ghi chú đã gõ. 25/25 kịch bản `test-it-support.js` pass.

Không cần thao tác deploy gì thêm ngoài copy code.

## 6j. Giá Bán Buôn: cảnh báo MỀM khi Mã Khách B2B CHƯA TỪNG có trong CSPRICE (12/2026)

Phát hiện qua điều tra trực tiếp với người dùng (Extended Events + plan
cache DSmart16 Trung Tâm — xem trao đổi đầy đủ trong phiên làm việc):
"giá không đồng bộ xuống siêu thị" KHÔNG phải lỗi đồng bộ/code — lookup
giá lúc lập phiếu bán buôn khoá CHẶT theo `CUST_ID` (`SELECT * FROM
CSPRICE WHERE STATUS=1 AND TYPE='04' AND CUST_ID=@P1 AND SKU_ID=@P2`,
câu lệnh chạy hàng nghìn lần/ngày theo plan cache thật). Người dùng đã
set giá cho 1 `CUST_ID` KHÔNG phải mã khách thật của siêu thị cần đổi
giá — 2 mã khách khác nhau hoàn toàn không liên quan, giá set nhầm mã sẽ
KHÔNG BAO GIỜ áp đúng chỗ. Xác nhận qua dòng CSPRICE thật: `CUST_ID =
244000000309` (khách thật) vẫn giữ nguyên giá CŨ dù đã test nhiều cách
(đổi FR_DATE/TO_DATE/USER_ID/WS_ID) trên 1 `CUST_ID` khác hoàn toàn.

**Cách vá (phòng ngừa, không sửa được lỗi dữ liệu đã xảy ra)**: thêm
`custIdExistsInCsprice(custId)` (`lib/dsmartSqlClient.js`) — kiểm tra Mã
Khách B2B đã TỪNG xuất hiện trong CSPRICE (bất kỳ SKU nào) hay chưa,
dùng đúng mẹo `UPDATE TOP(1) ... SET CUST_ID = CUST_ID OUTPUT
INSERTED.CUST_ID` (tài khoản SQL không có quyền SELECT trên CSPRICE —
xem chú thích đầu file). Bước xem trước "Thêm Giá Mới"
(`routes/dsmartWholesalePrice.js::annotateNewCustIds()`) giờ kiểm tra
từng Mã Khách B2B PHÂN BIỆT trong file tải lên (chỉ gọi DSmart 1 lần/mã,
fail-open nếu DSmart lỗi kết nối — không chặn mất bước xem trước chính),
gắn cờ `custIdNeverSeen` cho dòng có mã khách hoàn toàn MỚI.

Giao diện (`module-itsupport-dsmartprice.js`): dòng có `custIdNeverSeen`
hiện badge tím "🆕 Mã Khách B2B CHƯA từng có trong DSmart — kiểm tra
lại!" (ưu tiên cao hơn cảnh báo "Sẽ GHI ĐÈ" hiện có). Bấm "Ghi" thêm 1
lớp xác nhận RIÊNG liệt kê đích danh các mã khách mới trước khi hỏi xác
nhận ghi chung — **CẢNH BÁO MỀM, không chặn cứng** (khách hàng/siêu thị
hoàn toàn MỚI vẫn là tình huống hợp lệ, người dùng tự quyết định).

Test: `test-dsmart-wholesale-price.js` thêm 5 kịch bản (đã có/chưa có
mã khách, dòng lỗi bỏ qua không gọi DSmart, dedupe chỉ gọi 1 lần/mã,
fail-open khi DSmart lỗi kết nối) — 40/40 pass (từ 35). Cũng thêm stub
`lib/uploadRateLimiter` (pass-through) cho file test này — route
`/preview`/`/apply` dùng CHUNG 1 bộ đếm rate-limit thật (30 lần/10
phút), số lượt gọi tích luỹ trong 1 lần chạy file test đã tiệm cận trần
sẵn từ trước, thêm 5 kịch bản preview mới khiến 1 kịch bản `/apply`
không liên quan bị chặn giả — không phải lỗi logic.

Không cần thao tác deploy gì thêm ngoài copy code.

**ĐÃ GỠ HOÀN TOÀN (12/2026, theo yêu cầu người dùng)**: sau 1 lượt sửa
`custIdExistsInCsprice()` từ mẹo UPDATE+OUTPUT sang SELECT thuần (vì
báo sai "chưa từng xuất hiện" cho 1 mã khách đã có giá thật — xem chú
thích tại hàm trước khi gỡ, `lib/dsmartSqlClient.js`), người dùng chỉ ra
cảnh báo mềm này **không hề ảnh hưởng tới việc ghi dữ liệu**:
`insertWholesalePrice()` đã tự UPSERT đúng theo khoá chính thật
(`CUST_ID`, `SKU_ID`) mà không cần tra trước — mã khách mới tự INSERT,
mã khách đã có (dù khác SKU) cũng INSERT dòng mới hoặc tự GHI ĐÈ nếu
trùng cặp, giống hệt nhau có hay không có cảnh báo này. Cảnh báo chỉ
phục vụ MỘT việc: nhắc người thao tác kiểm tra lại nếu nghi gõ nhầm mã
khách — chấp nhận bỏ hẳn lớp cảnh báo này để không còn phụ thuộc quyền
SELECT trên CSPRICE nữa (từng gây lỗi thật 2 lần: Lần 3 bị từ chối
quyền, đợt sau báo sai do nghi vấn Row-Level Security). Đã xoá hẳn
`custIdExistsInCsprice()` (`lib/dsmartSqlClient.js`),
`annotateNewCustIds()`/cờ `custIdNeverSeen` (`routes/dsmartWholesalePrice.js`),
badge tím + lớp xác nhận riêng ở giao diện
(`module-itsupport-dsmartprice.js`) — không cần thao tác deploy gì thêm
ngoài copy code.

### 6j-2. Giá Bán Buôn: CHẶN CỨNG Mã Khách B2B không hợp lệ qua `dbo.DEALER` (12/2026)

Sau khi gỡ hẳn cảnh báo mềm ở trên, người dùng hỏi tiếp: "Tôi vẫn có
quyền select mà. Thế thì bạn phải kiểm tra mã khách và mã hàng chứ. Nếu
không có thì không cho nhập nữa." — yêu cầu CHẶN CỨNG thật sự, không
còn chỉ cảnh báo. Rà lại phát hiện: **Mã Hàng (SKU_ID) đã được chặn
cứng từ trước** (`lookupSkuDefUnitInfo()` tra `dbo.SKU_DEF`, không tìm
thấy thì ném lỗi, không ghi gì — không liên quan gì đến đợt sửa này).
Riêng **Mã Khách B2B (CUST_ID) chưa từng có chặn cứng nào** — đây mới
là việc cần làm thêm.

Người dùng gửi nguyên văn `BRG_APP.sql` (phần mềm áp giá CŨ) để tìm
bảng danh mục khách hàng thật — lộ ra `sp_BRG_WEBAPP_VendorExist`
(SELECT `TYPE`/`CUST_ID`/`CUST_NAME` FROM `dbo.DEALER` WHERE
`BLOCK_CODE=0` AND `CUST_ID=@vendorNo`) — rồi tự hỏi DBA và **xác nhận
`dbo.DEALER` chính là danh mục khách hàng B2B thật** trên DSmart16
(gửi kèm dữ liệu thật đối chiếu).

**Cách làm — `validateDealerExists(pool, custId)`
(`lib/dsmartSqlClient.js`)**: dùng ĐÚNG điều kiện
`sp_BRG_WEBAPP_VendorExist` đã dùng (`SELECT CUST_ID FROM dbo.DEALER
WHERE CUST_ID = @custId AND BLOCK_CODE = 0`) — không tìm thấy, hoặc
tìm thấy nhưng `BLOCK_CODE` khác 0 (khách đang bị khoá), đều ném lỗi
rõ ràng, **KHÔNG ghi gì vào CSPRICE**. Gọi **1 LẦN DUY NHẤT tại DSmart16
Trung Tâm** trong `insertWholesalePrice()` (trước cả bước ghi HO lẫn
fan-out xuống từng siêu thị) — **không lặp lại ở từng siêu thị** (khác
`SKU_DEF`, vốn phải tra lại ở mỗi siêu thị vì cần LẤY GIÁ TRỊ Đơn Vị
Tính/Thuế để ghi; ở đây chỉ cần biết tồn tại/không bị khoá, không cần
giá trị cột nào riêng cho từng siêu thị). Chỉ áp dụng cho **"Thêm Giá
Mới"** (cả luồng upload Excel lẫn "↩️ Dùng Lại") — **KHÔNG** áp dụng
lại cho "Sửa"/"Xoá" (khớp theo khoá đã lưu sẵn từ dòng đã tồn tại,
CUST_ID không đổi, giống hệt cách SKU_ID cũng không re-validate lúc
Sửa/Xoá).

Cần **GRANT SELECT RIÊNG trên `dbo.DEALER`** (độc lập hoàn toàn với
quyền trên CSPRICE/SKU_DEF) — thêm nút "🔍 Kiểm Tra Quyền Đọc DEALER"
(đúng khuôn nút SKU_DEF đã có) để đội IT tự xác nhận quyền đã đủ TRƯỚC
khi dùng thật. Không đọc/trả về `CUST_NAME` (dữ liệu DSmart16 lưu tiếng
Việt theo bảng mã TCVN3 cũ — xem `fTCVNToUnicode()`/`Unicode2TCVN()`
trong `BRG_APP.sql` — giải mã đúng cần bảng chuyển đổi riêng, không cần
thiết chỉ để xác nhận tồn tại).

Test: `test-dsmart-natural-key-matching.js` thêm 5 kịch bản (không có
trong DEALER, đang bị khoá, hợp lệ ghi bình thường, chưa được cấp
quyền SELECT, `testDealerAccess()`) — 24/24 pass. Cập nhật mock DEALER
ở `test-dsmart-store-fanout.js` (seed tại HO, không lặp ở từng siêu
thị) — 23/23 pass.

Không cần thao tác deploy gì thêm ngoài copy code — **nhưng bắt buộc
GRANT SELECT trên `dbo.DEALER` TRƯỚC khi deploy**, nếu không mọi lượt
"Thêm Giá Mới" sẽ báo lỗi "bị từ chối quyền SELECT trên DEALER" và
không ghi được gì.

### 6j-3. Giá Bán Buôn: chặn trùng Mã Khách B2B + Mã sản phẩm TRONG CÙNG 1 file/lượt ghi (12/2026)

Người dùng yêu cầu: "Bạn cung cho kiểm tra khi file upload 1 nhà cung
cấp chỉ cài đặt 1 mã hàng, nếu file có 1 ncc mà có nhiều dòng trùng mã
thì đưa ra thông báo và không cho nhập nhé" — vì CSPRICE chỉ cho phép
ĐÚNG 1 dòng cho mỗi cặp (CUST_ID, SKU_ID) tại 1 thời điểm (xem mục 6c -
khoá tự nhiên), 2 dòng trùng cặp trong CÙNG 1 lượt tải lên luôn là lỗi
nhập liệu (không rõ dòng nào mới là giá đúng), nên CHẶN CỨNG ngay từ
bước xem trước, không đợi tới lúc ghi mới phát hiện.

**Cách làm — 2 lớp (đúng chuẩn "không tin dữ liệu client" đã áp dụng
toàn bộ tính năng này)**:
- **`parseWholesalePriceFile()`** (`lib/dsmartWholesalePriceFileParser.js`):
  sau khi đọc xong mọi dòng, gom theo khoá `CUST_ID|SKU_ID` (đã trim) —
  cặp nào xuất hiện > 1 lần thì gắn lỗi "Trùng Mã Khách B2B + Mã sản
  phẩm với dòng ..." vào **TẤT CẢ** các dòng thuộc cặp đó (không chỉ
  dòng xuất hiện sau), người dùng xem trước thấy rõ toàn bộ dòng liên
  quan cần sửa. Dòng thiếu Mã Khách B2B/Mã sản phẩm (đã lỗi dữ liệu
  riêng) không bị xét trùng thêm.
- **`POST /apply`** (`routes/dsmartWholesalePrice.js`): đếm lại ĐỘC
  LẬP theo đúng dữ liệu `rows` client gửi lên (không tin "đã qua
  preview rồi") — cặp trùng thì mọi dòng thuộc cặp đó trả
  `success: false` kèm lỗi "Trùng Mã Khách B2B + Mã sản phẩm với 1 dòng
  khác trong cùng lượt ghi", các dòng KHÔNG trùng trong cùng lượt vẫn
  ghi bình thường (không chặn cả lượt chỉ vì 1 cặp bị trùng).

Test: `test-dsmart-wholesale-price.js` thêm 5 kịch bản (2 dòng trùng ->
cả 2 báo lỗi; trùng Mã Khách B2B nhưng khác Mã sản phẩm -> KHÔNG báo
lỗi trùng; 3 dòng trùng CÙNG cặp -> cả 3 đều nêu đúng số dòng còn lại;
gửi thẳng `/apply` 2 dòng trùng không qua preview -> chặn cứng cả 2,
không ghi gì; trùng 1 cặp nhưng còn dòng khác không trùng -> dòng
không trùng vẫn ghi được) — 110/110 pass. Không đổi gì ở client (badge
lỗi `r.errors.join('; ')` đã hiển thị chung cho mọi loại lỗi dòng từ
trước).

Không cần thao tác deploy gì thêm ngoài copy code.

### 6j-4. LỖI THẬT PRODUCTION đã vá: chặn DEALER (6j-2) KHÔNG hoạt động ở chế độ "🌐 Theo API" + bổ sung chặn ngay ở bước xem trước (12/2026)

Ngay sau khi deploy bản chặn cứng DEALER (6j-2) lên server thật, người
dùng thử tải file với Mã Khách B2B thực tế CHƯA có (`244000000780`) và
phát hiện 2 vấn đề liên tiếp:

1. **Màn xem trước (preview) vẫn báo "✅ Sẽ thêm mới"** cho dòng có mã
   sai — vì `validateDealerExists()` trước nay CHỈ chạy ở bước ghi thật
   `insertWholesalePrice()` (`POST /apply`), còn `POST /preview` thuần
   đọc file, không đụng gì tới DSmart nên không bắt được lỗi này cho
   tới khi bấm ghi.
2. **Bấm "✅ Thêm Giá Mới Vào DSmart" vẫn báo "Đã thêm 1/1 dòng thành
   công"** dù mã khách sai — nghiêm trọng hơn hẳn vấn đề 1, vì đây là
   đúng bước lẽ ra phải CHẶN CỨNG. Xác nhận với người dùng: đã pull code
   mới + `pm2 restart` đầy đủ, không phải do chưa deploy. Hỏi tiếp thì
   phát hiện ra nguyên nhân thật: hệ thống đang chạy ở chế độ **"🌐 Theo
   API"** (`PriceOperationMode = EXTERNAL_API`, xem mục cấu hình "Chế Độ
   Áp Dụng Giá") — mà bản vá DEALER ban đầu đặt `validateDealerExists()`
   **SAU** nhánh rẽ `if (mode === 'EXTERNAL_API') { ...gọi API đối tác,
   return sớm... }` trong `insertWholesalePrice()`, nên ở chế độ API,
   dòng kiểm tra DEALER không bao giờ được chạy tới — lượt ghi đi thẳng
   qua `applyPriceViaApi()`, đối tác tự báo "thành công" mà không hề
   biết gì về DEALER của DSmart16.

**Cách vá — cả 2 vấn đề**:
- **Vấn đề 2 (nghiêm trọng hơn, vá trước)**: chuyển `validateDealerExists()`
  lên **ĐẦU HÀM** `insertWholesalePrice()`, **TRƯỚC** nhánh rẽ theo chế
  độ — áp dụng cho CẢ 2 chế độ (Theo Phần Mềm lẫn Theo API). Vẫn luôn
  dùng kết nối DSmart16 Trung Tâm qua `getDsmartPool()` (kết nối này
  luôn cấu hình được độc lập với chế độ đang chọn — 2 khối cấu hình
  "⚙️ Cấu Hình Kết Nối"/"🌐 Cấu Hình API Đối Tác" tồn tại song song,
  không loại trừ nhau). `updateWholesalePrice()`/`deleteWholesalePrice()`
  **KHÔNG đổi** — giữ nguyên phạm vi "chỉ áp dụng cho Thêm Giá Mới" đã
  thống nhất từ đầu (6j-2).
- **Vấn đề 1**: thêm `checkDealerCustIds(pool, custIds)` (bản TRA HÀNG
  LOẠT của `validateDealerExists()`, 1 câu SELECT IN-list cho nhiều Mã
  Khách B2B cùng lúc, trả về `Set` các mã HỢP LỆ thay vì ném lỗi ngay)
  — gọi trong `POST /preview` ngay sau khi parse file: chỉ tra các Mã
  Khách B2B PHÂN BIỆT của những dòng CHƯA lỗi gì khác, gắn lỗi "không có
  trong danh mục DEALER" vào đúng dòng nếu không hợp lệ. Người dùng thấy
  lỗi NGAY khi xem trước, không cần bấm ghi mới biết.

**Lưu ý vận hành quan trọng**: vì DEALER nay được tra NGAY TRONG LƯỢT
GHI dù đang ở chế độ nào, **kết nối DSmart16 Trung Tâm (Host/CSDL/Tài
khoản/Mật khẩu ở "⚙️ Cấu Hình Kết Nối") PHẢI luôn cấu hình đúng VÀ còn
GRANT SELECT trên `dbo.DEALER`, kể cả khi đang dùng chế độ "🌐 Theo
API"** — nếu thiếu/sai, MỌI lượt "Thêm Giá Mới" ở CẢ 2 chế độ sẽ báo lỗi
ngay, không ghi được gì (kể cả qua API đối tác).

Test: `tests/test-dsmart-price-mode.js` thêm 1 kịch bản tái hiện CHÍNH
XÁC lỗi thật production (chế độ EXTERNAL_API + Mã Khách B2B sai -> phải
ném lỗi, KHÔNG được gọi `applyPriceViaApi()`) — 46/46 pass (trước đó
phải sửa lại stub `getRawConfig()`/seed `dbo.DEALER` giả lập vì giờ
`insertWholesalePrice()` luôn cần kết nối DSmart16 Trung Tâm dù đang ở
chế độ nào). `tests/test-dsmart-wholesale-price.js` thêm 5 kịch bản cho
`checkDealerCustIds()` ở `POST /preview` — 115/115 pass.
`tests/test-dsmart-natural-key-matching.js` thêm 3 kịch bản đơn vị cho
`checkDealerCustIds()` — 27/27 pass.

**Bổ sung cùng đợt (người dùng nhắc lại ngay sau khi vá xong)**: "Phải
chặn ngay nhé. Bạn xem nên kt mã ncc và mã hàng trong review thay vì
khi ấn ghi nhé" — Mã Sản Phẩm (SKU_ID) trước đó CŨNG chỉ được tra ở
bước ghi thật (`lookupSkuDefUnitInfo()` bên trong `upsertPriceOnPool()`),
preview chưa bắt được mã hàng sai, giống hệt tình huống DEALER ở trên.
Thêm `checkSkuDefExists(pool, skuIds)` (bản TRA HÀNG LOẠT của
`lookupSkuDefUnitInfo()`, trả về `Map<skuId, lỗi|null>` — phân biệt rõ
"không tìm thấy" và "thiếu dữ liệu Đơn Vị Tính/Hệ Số Quy Đổi/Mã Thuế",
giống 2 lý do `lookupSkuDefUnitInfo()` đã phân biệt) — gọi CÙNG lúc với
`checkDealerCustIds()` ở `POST /preview`, 1 dòng có thể bị gắn ĐỦ CẢ 2
lỗi nếu cả Mã Khách B2B lẫn Mã Sản Phẩm đều sai. **Chỉ tra tại DSmart16
Trung Tâm** (cùng phạm vi DEALER) — preview chưa biết sẽ áp cho siêu
thị nào (chọn SAU khi xem trước), nên nếu 1 siêu thị cụ thể thiếu đúng
SKU_ID đó dù HO có, lần fan-out ĐẦU TIÊN xuống siêu thị đó vẫn tự báo
lỗi rõ trong `storeResults` như từ trước tới nay (không đổi) — preview
chỉ giúp bắt sớm trường hợp phổ biến hơn (gõ nhầm/chưa tạo Mã Sản Phẩm
nói chung).

Test: `test-dsmart-natural-key-matching.js` thêm 3 kịch bản đơn vị cho
`checkSkuDefExists()` — 30/30 pass. `test-dsmart-wholesale-price.js`
thêm 5 kịch bản cho `POST /preview` (Mã Sản Phẩm sai -> báo lỗi dòng;
lặp lại nhiều dòng -> tất cả đều báo lỗi; Mã Khách B2B VÀ Mã Sản Phẩm
CÙNG sai trên 1 dòng -> đủ cả 2 lỗi; mã hợp lệ -> chỉ tra 1 lần/mã
phân biệt; lỗi kết nối/quyền -> trả lỗi rõ cho cả preview) — 120/120
pass. Không cần thao tác deploy gì thêm ngoài copy code.

### 6j-5. Chuyển kiểm tra DEALER/SKU_DEF sang đi ĐÚNG đường ghi giá đang dùng — chuẩn bị cho việc chặn kết nối SQL trực tiếp (12/2026)

Người dùng xác nhận tiếp tục dùng chế độ "🌐 Theo API" (đối tác đã cấp
SELECT trên `dbo.DEALER` theo yêu cầu ở mục 6j-2), rồi yêu cầu: "Bạn sử
dụng phương thức nào thì kiểm tra qua phương thức đó giúp mình nhé, có
thể sau này vì an toàn mình sẽ chặn kết nối sql trực tiếp" — tức là bản
vá 6j-4 tuy đã CHẶN ĐÚNG ở cả 2 chế độ, nhưng vẫn LUÔN tự mở kết nối SQL
trực tiếp tới DSmart16 Trung Tâm (`getDsmartPool()`) để tra DEALER/
SKU_DEF, BẤT KỂ đang ghi giá qua SQL trực tiếp hay qua API đối tác. Nếu
sau này người dùng chặn hẳn kết nối SQL trực tiếp (dự định bảo mật dài
hạn) trong khi vẫn dùng chế độ API, toàn bộ việc kiểm tra sẽ gãy ngay.

**Cách vá**: kiểm tra DEALER/SKU_DEF giờ đi ĐÚNG con đường đang dùng để
ghi giá:
- **Chế độ "🖥️ Theo Phần Mềm" (DIRECT_DB)**: không đổi — vẫn tự SELECT
  qua `getDsmartPool()` (`checkDealerCustIds()`/`checkSkuDefExists()`).
- **Chế độ "🌐 Theo API" (EXTERNAL_API)**: tra qua endpoint MỚI
  `POST {baseUrl}/wholesale-price/validate` (đã thống nhất với đối tác,
  cập nhật vào tài liệu "Yêu Cầu API: Giá Bán Buôn DSmart") —
  `validateCustAndSkuViaApi({custIds, skuIds}, cfg)`,
  `lib/dsmartPriceExternalApiClient.js` — **KHÔNG mở kết nối SQL trực
  tiếp tới DSmart16 nữa, dù chỉ để tra cứu**.

Thêm `checkDealerAndSkuDef(custIds, skuIds)` (`lib/dsmartSqlClient.js`)
— hàm DÙNG CHUNG tự rẽ nhánh theo `PriceOperationMode`, để
`POST /preview` KHÔNG tự quyết định gọi SQL hay API (route chỉ gọi ĐÚNG
1 hàm này). `insertWholesalePrice()` ("Thêm Giá Mới") cũng rẽ nhánh
TƯƠNG TỰ ngay đầu hàm, trước khi gọi `applyPriceViaApi()`/ghi SQL.

Test: `tests/test-dsmart-price-mode.js` viết lại hoàn toàn phần C (rẽ
nhánh theo chế độ) — `getRawConfig()` CHỦ Ý trả `null` ở chế độ
EXTERNAL_API để CHỨNG MINH không còn đụng SQL (nếu code lỡ gọi
`getDsmartPool()` sẽ tự ném lỗi ngay, bắt được regression); thêm bộ test
riêng cho `validateCustAndSkuViaApi()` (thành công, thiếu `reason` từ
đối tác, lỗi HTTP/JSON/mạng) — 56/56 pass. `tests/test-dsmart-wholesale-price.js`
gộp `checkDealerCustIds()`/`checkSkuDefExists()` mock thành 1 hàm
`checkDealerAndSkuDef()` (route gọi đúng 1 hàm) — 120/120 pass (không
đổi hành vi preview, chỉ đổi cách route gọi nội bộ).
`tests/test-dsmart-natural-key-matching.js` không đổi (vẫn test đúng
nhánh DIRECT_DB) — 30/30 pass.

Không cần thao tác deploy gì thêm ngoài copy code — đối tác cần triển
khai thêm endpoint `/wholesale-price/validate` theo đúng tài liệu đã
cập nhật (không bắt buộc phải xong ngay, nhưng PHẢI xong TRƯỚC khi
chặn kết nối SQL trực tiếp, nếu không mọi lượt xem trước/"Thêm Giá Mới"
ở chế độ API sẽ báo lỗi kết nối).

**LỖI ĐÃ VÁ thêm (12/2026, báo cáo thật người dùng)**: nhập hàng loạt
nhiều dòng ở chế độ "🌐 Theo API" báo lỗi `"API đối tác trả về không
phải JSON hợp lệ ... status 429"` cho 1 phần dòng. Nguyên nhân: mỗi
dòng gọi 2 lượt API đối tác (validate + apply), chạy tuần tự không
nghỉ — file nhiều dòng dồn dập vượt giới hạn tần suất (rate limit)
phía đối tác. `callExternalApi()` (`lib/dsmartPriceExternalApiClient.js`)
giờ **tự động thử lại khi gặp 429** (tôn trọng header `Retry-After`
nếu đối tác có gửi, mặc định 5 giây nếu không — tối đa 3 lượt thử),
để các lượt dồn dập tạm thời tự phục hồi thay vì dòng đó thất bại hẳn.
Lỗi khác 429 (VD 500 kèm lý do cụ thể từ đối tác) giữ nguyên hành vi
cũ — báo lỗi ngay, không retry, không mất nội dung lỗi cụ thể.

## 6k. LỖI THẬT PRODUCTION đã vá: dữ liệu đã XOÁ "sống lại" sau mỗi lần deploy code mới (12/2026)

Người dùng báo: đã xoá hết "Kỳ Kiểm Kê" (Tab 1, Kiểm Kê) nhưng **mỗi lần
lên code mới** (deploy/pm2 restart) các kỳ đã xoá lại tự xuất hiện lại —
"bị vài lần liên quan đến upcode rồi".

**Nguyên nhân thật**: đợt tách bảng AppData → bảng SQL riêng (11-12/2026,
xem mục 108-119) để lại 1 hàm di trú dữ liệu cũ (`migrateLegacy*`, chạy
1 lần lúc server khởi động qua `seedDefaults.js`) có check **SAI**:
"bảng đích hiện ĐANG RỖNG → coi như CHƯA di trú → đọc lại dữ liệu CŨ từ
AppData (chưa từng bị xoá, giữ phòng hờ) rồi chèn lại". Vấn đề: bảng
đích RỖNG cũng xảy ra khi người dùng đã **chủ động xoá hết** dữ liệu
thật — không phân biệt được 2 trường hợp. Mỗi lần server khởi động lại
(deploy code mới), hàm này chạy lại, thấy bảng rỗng, tưởng chưa di trú,
"hồi sinh" nguyên dữ liệu cũ — kể cả khi bạn vừa xoá xong.

Lỗi này nằm ở **4 file** (ảnh hưởng **9 collection**, không chỉ Kỳ Kiểm
Kê): `lib/recordStore.js` (`migrateLegacyAppDataCollection()` — dùng
chung cho Kỳ Kiểm Kê, Cấu Hình Người Dùng Kiểm Kê, Cấu Hình Quầy Kệ
Kiểm Kê, Danh Mục Quầy Kệ Kiểm Soát Hàng Hoá), `lib/stocktakeConfirmationsStore.js`
(`migrateLegacyConfirmations()` — cả 3 loại Xác Nhận Tab 6), `lib/stocktakeCountsStore.js`
(`migrateLegacyStocktakeCounts()`), `lib/shelfRecordsStore.js`
(`migrateLegacyShelfRecords()`). 3 hàm di trú khác (SystemLogs, Tasks,
Tồn Kho Hệ Thống) **không bị lỗi này** — các hàm đó tự XOÁ dòng AppData
cũ ngay sau khi di trú xong, nên không còn gì để "hồi sinh" lại.

**Cách vá**: thêm bảng đánh dấu RIÊNG `dbo.AppDataMigrations`
(`CollectionName` + `MigratedAt`, xem `sql/schema.sql`) — ghi đúng 1
dòng khi 1 collection đã xử lý xong (dù di trú thật hay không có gì để
di trú), **KHÔNG BAO GIỜ** dựa vào số dòng hiện tại của bảng đích nữa.
2 hàm dùng chung mới `isLegacyMigrationDone()`/`markLegacyMigrationDone()`
(`lib/recordStore.js`) bọc quanh logic di trú hiện có của cả 4 file
trên — không đổi hành vi di trú thật (vẫn giữ nguyên AppData cũ "phòng
hờ" như trước), chỉ sửa đúng điều kiện "có cần di trú lại hay không".

**⚠️ LƯU Ý QUAN TRỌNG lúc deploy lần này**: vì bảng `AppDataMigrations`
là bảng MỚI HOÀN TOÀN (rỗng lúc vừa tạo), lần khởi động server ĐẦU TIÊN
sau khi deploy bản vá này vẫn sẽ chạy di trú **1 LẦN CUỐI** cho mọi
collection đang rỗng (vì chưa có cờ đánh dấu nào từ trước) — nghĩa là
các "Kỳ Kiểm Kê" bạn đã xoá trước đó **có thể xuất hiện lại đúng 1 LẦN
NỮA** ngay sau khi deploy lần này. Đây là lần cuối cùng — xoá lại 1 lần
sau khi deploy xong thì từ đó về sau sẽ **không bao giờ** tự xuất hiện
lại nữa, kể cả qua bao nhiêu lần deploy/restart tiếp theo.

Test: file mới `test-legacy-migration-no-resurrection.js` — mô phỏng
đúng chuỗi sự kiện gây lỗi thật (di trú lần 1 → xoá hết → "restart" lần
2) cho cả 4 hàm bị ảnh hưởng, xác nhận lần 2 KHÔNG chèn lại dữ liệu đã
xoá. 6/6 kịch bản pass.

**Thao tác deploy**: ngoài copy code, **PHẢI chạy lại `sql/schema.sql`**
(tạo bảng `dbo.AppDataMigrations` mới — script tự bọc
`IF OBJECT_ID(...) IS NULL`, an toàn chạy lại nhiều lần) trước khi
`pm2 restart`.

## 6l. LỖI THẬT đã vá LẦN 2: email "Đã Duyệt" vẫn thiếu "Lý do" sau bản vá mục 6i (12/2026)

Người dùng gửi ảnh email thật (mã `HCRC-MHTPTS-ITPG-BL-104`) xác nhận
bản vá mục 6i **CHƯA đủ**: email vẫn không hiện "Lý do" gì cả. Nguyên
nhân: bản vá đó truyền `comment` — ô "📝 Ghi chú phê duyệt" người duyệt
gõ **TUỲ CHỌN** lúc bấm Phê Duyệt — vào làm "Lý do". Trên thực tế ô này
hầu như luôn bị bỏ trống (không bắt buộc), nên email vẫn trống y như cũ.
Người dùng xác nhận trực tiếp: trường đúng ý muốn là **"Lý Do Điều
Chỉnh Giá"** (`item.reason`, field `mhItPriceReason`/`itPriceReason` —
**khai báo lúc TẠO đề xuất**, không phải lúc duyệt) — field này không
bắt buộc ở form nhưng gần như luôn được điền (mô tả lý do đổi giá).

**Cách vá**: `approveItPriceConfirmed()` (`module-itsupport-price.js`)
nhánh `COMPLETED` giờ ưu tiên `updated.reason` (Lý Do Điều Chỉnh Giá,
luôn có từ lúc tạo đề xuất) làm nội dung chính của khối "Lý do" trong
email — nếu người duyệt **CÓ** gõ thêm ghi chú phê duyệt, nối thêm dòng
`📝 Ghi chú phê duyệt: ...` phía dưới (gộp 1 khối, không mất thông tin
so với bản vá lần 1).

Test: `test-it-support.js` cập nhật kịch bản cũ (duyệt CÓ gõ ghi chú —
xác nhận email gộp đúng cả 2 nguồn) + thêm 1 kịch bản mới (duyệt KHÔNG
gõ ghi chú — đúng tình huống lỗi thật đã gặp, xác nhận email vẫn có Lý
Do Điều Chỉnh Giá, không rỗng). 26/26 pass.

Không cần thao tác deploy gì thêm ngoài copy code.

## 6m. Giá Bán Buôn: nút "🗑️ Áp Dụng Xoá Đã Chọn" tự disable khi không có dòng nào để chọn (12/2026)

Người dùng gửi ảnh chụp bảng "2. Quản Lý Giá Đã Hết Hạn" — nút "🗑️ Áp
Dụng Xoá Đã Chọn" vẫn hiện bình thường dù bảng đang không có dòng nào
có checkbox (do bộ lọc/ngày hiện tại khiến chưa có dòng ACTIVE nào thật
sự hết hạn) — dễ hiểu lầm là bấm được trong khi không có gì để xoá.

**Cách vá** (`module-itsupport-dsmartprice.js`,
`renderDsmartPriceEntries()`): thêm `updateDsmartPriceDeleteSelectedButtonState()`
gọi lại mỗi lần bảng render lại (đổi bộ lọc, đổi trang, tick/bỏ tick 1
checkbox qua `data-op-change`) — tự đếm tổng số checkbox hiện có trên
trang (`total`) và số đang tick (`checked`):
- `total === 0` → nút tự **disable** + đổi chữ thành "🗑️ Áp Dụng Xoá Đã
  Chọn (không có dòng nào đã hết hạn ở trang này)".
- `total > 0` → nút luôn bật, chữ hiện `(đã chọn/tổng)` cập nhật sống
  theo từng lượt tick/bỏ tick.

`applyDsmartPriceDeleteSelected()` (hàm xử lý khi bấm) đã tự xử lý tốt
trường hợp 0 dòng được chọn từ trước (hiện `alert`) — bản vá này chỉ bổ
sung lớp rõ ràng ở GIAO DIỆN, không đổi logic xoá.

Test: thêm 5 kịch bản mới vào `test-dsmart-price-ui.js` (nút đúng trạng
thái bật/tắt theo số dòng hết hạn thật từ fixture, lọc ra 0 dòng → tự
disable + đúng chữ báo, bỏ lọc → bật lại đúng số, tick/bỏ tick 1
checkbox → bộ đếm đổi sống). 54/54 pass (`test-dsmart-price-ui.js`) +
40/40 pass (`test-dsmart-wholesale-price.js`, không có regression).

Không cần thao tác deploy gì thêm ngoài copy code (thuần JS phía
client, không đụng route/schema).

## 6n. Giá Bán Buôn: FAN-OUT trực tiếp xuống SIÊU THỊ + "📅 Lên Lịch Áp Giá" (12/2026)

Người dùng nêu rõ hướng xử lý mới cho vấn đề "giá không đồng bộ xuống
siêu thị" (đã điều tra kỹ trước đó, xác nhận cơ chế đồng bộ CHÍNH THỨC
là 1 tool bên ngoài theo sự kiện lưu của phần mềm DSmart desktop, hệ
thống này không kiểm soát/trigger được): **"Tôi có ý tưởng này là tôi
muốn cài đặt giá đến tận máy chủ db của siêu thị và tôi sẽ khai báo kết
nối xuống siêu thị như ở trung tâm và khi tôi thay đổi như xóa, sửa nó
cũng truyền xuống tất cả các siêu thị."** — xác nhận server HWS có
VPN/kết nối sẵn tới SQL Server của TỪNG siêu thị (vài chục siêu thị).

Kèm theo là tính năng lên lịch: **"Và giá sẽ theo ngày bắt đầu trong
file excel và lịch tự động bắt ngày bắt đầu và áp giá từ 0 giờ, nếu
người tạo chọn đặt lịch, còn không đặt lịch thì sẽ là áp giá luôn."**

### A. Fan-out xuống từng siêu thị

**Cơ chế**: thêm bảng mới `dbo.DsmartStorePriceConnections` (quản lý
qua màn **"🏬 Kết Nối Siêu Thị"**, CHỈ admin — nút cạnh "⚙️ Cấu Hình Kết
Nối") lưu danh sách kết nối SQL Server riêng của từng siêu thị (Mã Siêu
Thị, Tên, Host/Port/Tên CSDL/Tài khoản, mật khẩu MÃ HOÁ 2 chiều cùng
khuôn `lib/emailCrypto.js`, cờ Bật/Tắt). Mỗi khi **Thêm/Sửa/Xoá giá**
(mục 1/2) ghi THÀNH CÔNG vào CSPRICE của DSmart16 Trung Tâm (HO) như
trước, hệ thống **TỰ ĐỘNG lặp lại ĐÚNG CÙNG thao tác** đó trên CSPRICE
local của MỌI siêu thị đang **Enabled=1** (song song theo lô 5 kết nối/
lần, không dồn quá nhiều kết nối cùng lúc).

**Xử lý lỗi (v1, theo yêu cầu người dùng — đơn giản, không hàng đợi tự
động thử lại)**: 1 siêu thị lỗi (mất mạng, SQL Server tạm không phản
hồi...) **KHÔNG chặn/rollback** thao tác đã ghi xong ở HO, và **KHÔNG
chặn** các siêu thị khác — mỗi siêu thị chạy độc lập, kết quả
`storeResults` (mảng `{storeCode, storeName, ok, error}`) trả về NGAY
trong response, hiện rõ trong `alert` sau khi Thêm/Sửa/Xoá (gộp theo
siêu thị nếu là thao tác hàng loạt) để IT tự biết siêu thị nào cần áp
lại tay. "Sửa" fan-out xuống 1 siêu thị CHƯA từng có dòng giá đó (VD
lần đầu bật fan-out) sẽ báo lỗi rõ cho đúng siêu thị đó (không tự âm
thầm ghi thiếu cột) — IT cần dùng "Thêm Giá Mới" để tạo dòng ở siêu thị
đó trước.

**Kỹ thuật**: `lib/dsmartSqlClient.js` tách các hàm ghi CSPRICE thành
phần LÕI pool-agnostic (`upsertPriceOnPool()`/`updatePriceOnPool()`/
`deletePriceOnPool()`) dùng CHUNG cho cả HO và từng siêu thị (tránh lệch
công thức ghi CSPRICE như các lỗi Lần 1-6 ở HO đã gặp) — 3 hàm export
`insertWholesalePrice()`/`updateWholesalePrice()`/`deleteWholesalePrice()`
giờ LUÔN ghi HO trước rồi tự fan-out, trả thêm `storeResults`/
`storeFanOutError`. Mỗi siêu thị có pool kết nối riêng (cache theo
chữ ký cấu hình, tự đóng/mở lại khi đổi mật khẩu/host, cùng khuôn
`getDsmartPool()` cho HO).

### B. "📅 Lên Lịch Áp Giá"

Checkbox MỚI "📅 Đặt Lịch Áp Giá" cạnh nút "✅ Thêm Giá Mới Vào DSmart"
— KHÔNG tick (mặc định) = áp NGAY như trước. CÓ tick: dòng nào có Ngày
Bắt Đầu ở **TƯƠNG LAI** (> hôm nay) được lưu nội bộ với trạng thái MỚI
**SCHEDULED** (`dsmartKey=null`, **CHƯA ghi gì vào CSPRICE**), hiện ở
mục mới **"2b. Giá Đã Lên Lịch"** (có nút "❌ Hủy Lịch" — chuyển trạng
thái **CANCELLED**, không cần hoàn tác gì ở DSmart vì chưa từng ghi).
Dòng có Ngày Bắt Đầu hôm nay/quá khứ **vẫn áp NGAY** dù có tick (không
có gì để chờ).

Job nền mới `jobs/dsmartAutoApplyScheduledPrices.js` (10 phút/lần, cùng
cadence job "🔁 Tự Động Xoá Khi Hết Hạn" — KHÔNG có công tắc bật/tắt
riêng vì đây là lựa chọn TỪNG LƯỢT của người tạo, không phải cấu hình
module-wide) quét các dòng SCHEDULED có Ngày Bắt Đầu <= hôm nay, tự gọi
`insertWholesalePrice()` (kèm FAN-OUT xuống mọi siêu thị như mục A) và
chuyển ACTIVE.

### Test

- `tests/test-dsmart-store-fanout.js` (MỚI) — test THẬT (không stub
  `lib/dsmartSqlClient.js`) toàn bộ luồng fan-out + CRUD kết nối siêu
  thị + mã hoá mật khẩu, giả lập "đa máy chủ" SQL Server ảo (mỗi chữ ký
  kết nối = 1 CSDL độc lập, đúng mô hình thật). 23/23 pass.
- `tests/test-dsmart-wholesale-price.js` — thêm kịch bản schedule=true/
  false, cancel-schedule, CRUD route `/store-connections` (tầng route,
  stub logic CRUD/fan-out thật), job `dsmartAutoApplyScheduledPrices`.
  55/55 pass.
- `tests/test-dsmart-price-ui.js` — thêm kịch bản checkbox "Đặt Lịch",
  mục "2b. Giá Đã Lên Lịch" + Hủy Lịch, màn "🏬 Kết Nối Siêu Thị" (thêm/
  sửa/tắt-bật/kiểm tra/xoá kết nối, thao tác Playwright THẬT). 70/70
  pass.
- `tests/test-dsmart-natural-key-matching.js` — sửa 1 assertion quá rộng
  ("không được có SELECT nào trong luồng Sửa") thành đúng phạm vi gốc
  ("không được SELECT trên CSPRICE") — fan-out hợp lệ thêm 1 SELECT
  trên bảng cấu hình CỦA APP (`DsmartStorePriceConnections`), KHÔNG đụng
  CSPRICE nên không vi phạm ràng buộc quyền tài khoản DSmart16 thật.
  19/19 pass.

**Thao tác deploy**: ngoài copy code, **PHẢI chạy lại `sql/schema.sql`**
(tạo bảng `dbo.DsmartStorePriceConnections` mới — script tự bọc
`IF OBJECT_ID(...) IS NULL`, an toàn chạy lại nhiều lần) trước khi
`pm2 restart`. Sau khi deploy, admin cần vào **"🏬 Kết Nối Siêu Thị"**
tự khai báo kết nối cho từng siêu thị (host/port/CSDL/tài khoản/mật
khẩu) — tính năng fan-out không làm gì nếu chưa có kết nối nào được
thêm (an toàn, không tự bật ngầm).

### Audit chéo trước merge (2 agent độc lập) — 4 lỗi thật đã vá

Theo đúng quy tắc "test thật kỹ, nhiều agent test chéo" — 2 agent độc
lập (1 đọc code + chạy test tĩnh, 1 lái Playwright thật thao tác UI)
audit song song trước khi merge, tìm được 4 vấn đề thật:

1. **(Mức trung bình, đã vá)** `jobs/dsmartAutoApplyScheduledPrices.js`
   KHÔNG khoá (`withAppLock`) và KHÔNG dọn entry mirror ACTIVE cũ như
   `POST /apply` đã làm — nếu ai đó "Thêm Giá Mới" tay (áp NGAY) cho
   ĐÚNG cặp Mã Khách B2B/Mã Sản Phẩm đang chờ lên lịch TRƯỚC khi job
   tới hạn, cả 2 entry mirror đều thành ACTIVE dù CSPRICE thật chỉ có 1
   dòng — sai dữ liệu hiển thị (không sai CSPRICE thật). Đã vá: job giờ
   khoá + tái dùng đúng logic dọn stale-entry của `/apply`. Thêm 1
   kịch bản test mới xác nhận đúng hành vi sau vá.
2. **(Mức trung bình, đã vá)** `lib/dsmartStorePriceConnectionsStore.js`
   ném lỗi validate (thiếu trường, trùng Mã Siêu Thị...) bằng `Error`
   thường thay vì `HttpError` — trên production (`NODE_ENV=production`)
   bị `sendCatchError()` thay bằng thông báo chung "Đã có lỗi xảy ra",
   ẩn mất lý do thật (VD "Mã Siêu Thị đã có kết nối khác"). Đã đổi
   toàn bộ sang `HttpError(400/404, ...)`.
3. **(Mức thấp, đã vá)** Xoá hẳn 1 kết nối siêu thị không đóng pool
   đang cache (`storePoolCache`) — treo tài nguyên tới khi restart. Đã
   thêm `closeStorePool(id)`, gọi ngay sau khi xoá.
4. **(Mức thấp, đã vá)** Thêm/Sửa kết nối siêu thị thiếu validate độ
   dài field (khớp đúng cột SQL) — lỗi SQL "truncated" khó hiểu nếu gõ
   quá dài. Đã thêm `checkFieldLengths()`.

Sau khi vá: 170/170 test pass (5 file test, gồm 1 kịch bản MỚI tái
hiện đúng lỗi #1 để xác nhận đã vá đúng).

### C. "🏬 Kết Nối Siêu Thị" — Nhập Hàng Loạt qua Excel (12/2026)

Người dùng hỏi tiếp, sau khi được giải thích sự khác nhau giữa "⚙️ Cấu
Hình Kết Nối" (1 kết nối NGUỒN duy nhất — DSmart16 Trung Tâm) và "🏬 Kết
Nối Siêu Thị" (NHIỀU kết nối ĐÍCH nhận bản sao fan-out, mục A/B ở trên):
**"...vì là nó sẽ có rất nhiều siêu thị thì cho phép tôi có tải file mẫu
và upload file mẫu được không?"** — xác nhận thêm dù biết rõ rủi ro cột
Mật Khẩu trong file Excel là CHỮ THƯỜNG (chưa mã hoá): **"Ok, bạn nốt
vào để làm cái job này nhé."**

**Cơ chế**: thêm 1 nút **"📂 Nhập Hàng Loạt (Excel)"** cạnh nút "➕ Thêm
Siêu Thị" trong màn "🏬 Kết Nối Siêu Thị" (CHỈ admin, giống mục A), mở ra
cùng khuôn "1. Thêm Giá Mới" đã có (tải file mẫu → chọn file → xem
trước → bấm Nhập thật):

1. **"📥 Tải File Mẫu"** — `GET /api/dsmart-price/store-connections/
   template`, trả file `.xlsx` 7 cột cố định: Mã Siêu Thị, Tên Siêu Thị,
   Host, Port, Tên CSDL, Tài Khoản, **Mật Khẩu**.
2. **"📂 Chọn File Excel"** → `POST /store-connections/preview` đọc file
   (qua `lib/dsmartStoreConnectionFileParser.js`, cùng khuôn an toàn
   zip-bomb `lib/xlsxSafeRead.js` như "Thêm Giá Mới"), so khớp Mã Siêu
   Thị với danh sách đã có để đánh dấu từng dòng **CREATE** (mã mới,
   BẮT BUỘC có Mật Khẩu) hay **UPDATE** (mã đã có — Mật Khẩu để trống =
   giữ nguyên mật khẩu cũ), hiện bảng xem trước (không ghi gì).
3. **"✅ Nhập Vào Hệ Thống"** → `POST /store-connections/import` ghi
   THẬT từng dòng hợp lệ (validate lại server-side, không tin dữ liệu
   client gửi dù đã qua `/preview`) — lỗi 1 dòng (thiếu trường, trùng
   Mã Siêu Thị theo cách khác...) **không chặn** các dòng còn lại (cùng
   nguyên tắc cô lập lỗi như "Thêm Giá Mới" hàng loạt). Mật khẩu được
   **MÃ HOÁ ngay khi lưu** (gọi đúng `createStore()`/`updateStore()` có
   sẵn ở mục A, không có đường ghi plaintext xuống DB).

**⚠️ Rủi ro ĐÃ NÊU RÕ với người dùng, người dùng CHẤP NHẬN**: file Excel
tải mẫu/tải lên chứa Mật Khẩu DẠNG CHỮ THƯỜNG (chỉ mã hoá SAU KHI nhập
vào hệ thống) — nếu file này bị lưu/gửi nhầm cho người không liên quan
sẽ lộ mật khẩu SQL Server của siêu thị đó. Để giảm rủi ro trong phạm vi
có thể: server **KHÔNG lưu file lên đĩa** (chỉ đọc buffer trong request,
y hệt "Thêm Giá Mới"); `/preview` trả nguyên mật khẩu lại CHO ĐÚNG trình
duyệt/request vừa tải file lên (để `/import` không bắt tải file lần 2),
không phải lộ cho ai khác. UI có dòng cảnh báo đỏ nhắc admin tự xoá file
khỏi máy sau khi dùng xong — không có cách nào loại bỏ hoàn toàn rủi ro
này nếu vẫn cần nhập hàng loạt qua Excel, chỉ có thể nhắc nhở thao tác.

### C2. "🏬 Kết Nối Siêu Thị" — Xuất Excel (12/2026)

Người dùng yêu cầu thêm: **"xuất file Excel bằng đúng thông tin, đúng
file nhập ấy"** — thêm nút **"📤 Xuất Excel (Danh Sách Hiện Có)"** cạnh
2 nút "➕ Thêm Siêu Thị"/"📂 Nhập Hàng Loạt (Excel)" ở mục C, CHỈ admin.
Bấm vào tải ngay `GET /api/dsmart-price/store-connections/export` — file
`.xlsx` ĐÚNG khuôn 7 cột của file nhập (Mã Siêu Thị, Tên Siêu Thị, Host,
Port, Tên CSDL, Tài Khoản, Mật Khẩu), liệt kê TOÀN BỘ kết nối siêu thị
đang có (cả đang Bật lẫn đang Tắt).

**Mật Khẩu LUÔN BỎ TRỐNG trong file xuất** (khác bản đầu tiên — ban đầu
tôi để giải mã về chữ thường cho tự nhập lại được ngay, nhưng sau khi
tôi nêu rủi ro lộ mật khẩu hạ tầng, người dùng xác nhận lại: **"xuất
file mật khẩu phải mã hoá nhé. Còn nếu không mã hoá thì clear dòng mật
khẩu luôn"** — chọn phương án bỏ trống, đơn giản và an toàn hơn hẳn so
với mã hoá-rồi-phải-giải-mã-lúc-nhập). Nhờ cơ chế ĐÃ CÓ SẴN ở "📂 Nhập
Hàng Loạt" (Mật Khẩu để trống ở dòng UPDATE = giữ nguyên mật khẩu cũ),
nhập lại ĐÚNG file xuất này cho các Mã Siêu Thị ĐÃ CÓ vẫn tự giữ nguyên
mật khẩu hiện tại — KHÔNG mất kết nối; chỉ dòng Mã Siêu Thị MỚI (chưa
từng có trong hệ thống) mới cần tự gõ thêm Mật Khẩu trước khi nhập. File
vẫn không lưu lại trên server (chỉ ghi thẳng vào response).

### Test (phần C)

- `tests/test-dsmart-wholesale-price.js` — thêm 11 kịch bản: quyền admin
  cho cả 3 route, phân loại đúng CREATE/UPDATE/lỗi dòng, file sai khuôn
  mẫu (thiếu cột), mã mới thiếu Mật Khẩu (preview + import), ghi thật
  CREATE+UPDATE cùng lúc kèm cô lập lỗi 1 dòng, rows rỗng → 400. 66/66
  pass (file này, cộng dồn toàn bộ mục 6n).
- CSP sweep (`on[a-z]+="`, ` style="` ngoài `data-style`, `javascript:`,
  `eval(`) trên `itSupportSection.html` + `module-itsupport-dsmartprice.js`
  — không khớp gì.

**Thao tác deploy**: KHÔNG cần thêm gì ngoài copy code + `pm2 restart`
(không đổi `schema.sql`/biến môi trường mới — dùng lại đúng bảng
`dbo.DsmartStorePriceConnections` và route CRUD đã có ở mục A).

### D. "🏬 Áp Dụng Cho Siêu Thị" — chọn "Tất Cả" hoặc chọn riêng từng siêu thị khi Thêm Giá (12/2026)

Người dùng yêu cầu thêm, sau khi xem demo mục C: **"...khi áp giá cho phép tôi chọn ôn là tất cả siêu
thị, hoặc cho tôi chọn từng siêu thị theo dạng dropdown cộng searchable và multi choice nhé. Việc chọn và
áp giá siêu thị này sẽ lấy luôn từ cái phần mà cấu hình admin ấy. Phải hiển thị, phải cấu hình cái siêu
thị nào sẽ sử dụng luôn, mà siêu thị nào chưa được cấu hình thì coi như là không hiện trong danh sách."**
— trước đây mục A (fan-out) LUÔN tự động áp dụng cho TẤT CẢ siêu thị đang Enabled=1, không có cách chọn
riêng cho từng lượt Thêm Giá.

**Cơ chế**: ô chọn mới **"🏬 Áp Dụng Cho Siêu Thị"** (ô chọn nhiều — searchable, có nút "✅ Chọn Tất Cả",
cùng widget `renderMultiSelectDropdown()` đã dùng cho ô chọn siêu thị ở Kiểm Kê) xuất hiện ở **CẢ 2 nơi**
tạo dòng giá mới: **"1. Thêm Giá Mới"** (áp dụng chung cho cả lượt nộp file 1 dòng lẫn hàng loạt) và
**"↩️ Dùng Lại"** (tạo lại dòng từ 1 dòng đã xoá). Nguồn danh sách: `GET /store-connections/options` —
CHỈ liệt kê siêu thị ĐANG BẬT (Enabled=1) trong "🏬 Kết Nối Siêu Thị" (mục A) — siêu thị chưa cấu hình
hoặc đang Tắt sẽ KHÔNG hiện ra để chọn, đúng yêu cầu. Route này KHÔNG gác riêng admin như
`GET /store-connections` đầy đủ (chỉ trả về id/Mã/Tên siêu thị, không có host/user/port — thông tin hạ
tầng chỉ admin mới cần) vì MỌI người được áp giá đều cần chọn được phạm vi, không chỉ admin.

- **Mặc định**: chọn SẴN "✅ Tất cả" — GIỮ NGUYÊN hành vi cũ (fan-out xuống TOÀN BỘ siêu thị đang Enabled=1
  tại thời điểm ghi, kể cả siêu thị MỚI được bật SAU NÀY — không cần sửa lại dòng giá cũ).
- **Bỏ chọn "Tất cả" rồi tự chọn riêng 1 phần (kể cả 0 siêu thị)**: ĐÓNG BĂNG đúng danh sách đã chọn lúc
  Thêm — CHỈ những siêu thị đó nhận được dòng giá này (siêu thị khác, kể cả Enabled=1, sẽ KHÔNG nhận gì).
  Giá trị này lưu trên chính dòng giá (`targetStoreIds`, `null` = đã chọn "Tất Cả" lúc đó) để **"Sửa"/
  "Xoá"/job tự động "📅 Lên Lịch Áp Giá" áp dụng SAU NÀY luôn tái dùng ĐÚNG phạm vi đã chọn lúc Thêm** —
  không có ô chọn lại ở bước Sửa/Xoá (tránh vô tình fan-out sang 1 siêu thị CHƯA từng nhận dòng này, sẽ bị
  `updatePriceOnPool()` báo lỗi rõ "siêu thị CHƯA từng có dòng giá đó").

**Kỹ thuật**: `fanOutToStores(operation, targetStoreIds)` (`lib/dsmartSqlClient.js`) nhận thêm tham số thứ
2 — `null`/thiếu = lấy TOÀN BỘ siêu thị Enabled=1 tại thời điểm gọi (linh động, hành vi cũ); mảng id = giao
với danh sách Enabled=1 (siêu thị bị Tắt sau khi chọn vẫn KHÔNG nhận được, an toàn đúng ý nghĩa "Tắt").
3 hàm `insertWholesalePrice()`/`updateWholesalePrice()`/`deleteWholesalePrice()` nhận thêm tham số này,
truyền thẳng xuống `fanOutToStores()`. `routes/dsmartWholesalePrice.js`: `POST /apply` đọc
`req.body.targetStoreIds`, lưu lại trên MỖI entry (cả ACTIVE lẫn SCHEDULED); `PATCH /entries/:id` và
`POST /entries/:id/delete` tự đọc `item.targetStoreIds` đã lưu (không nhận input mới từ client);
`jobs/dsmartAutoApplyScheduledPrices.js` cũng tự đọc `entry.targetStoreIds` khi tự động áp dụng.

### Test (phần D)

- `tests/test-dsmart-wholesale-price.js` — thêm 8 kịch bản: `GET /store-connections/options` không gác
  admin (khác GET đầy đủ) + chỉ trả id/Mã/Tên + chỉ liệt kê Enabled=1; `POST /apply` không gửi
  `targetStoreIds` → lưu `null` + truyền `null`; có gửi mảng → lưu + truyền ĐÚNG mảng đó (kể cả mảng rỗng
  = không siêu thị nào, phân biệt rõ với `null` = "Tất Cả"); `PATCH /entries/:id` và
  `POST /entries/:id/delete` tái dùng ĐÚNG `targetStoreIds` đã lưu (không có input mới); job tự động áp
  dụng lịch cũng truyền đúng `targetStoreIds` đã đóng băng lúc đặt lịch. 73/73 pass (file này, cộng dồn
  toàn bộ mục 6n).
- CSP sweep (`on[a-z]+="`, ` style="` ngoài `data-style`, `javascript:`, `eval(`) trên
  `itSupportSection.html` + `module-itsupport-dsmartprice.js` — không khớp gì.
- Chạy lại đầy đủ `test-dsmart-store-fanout.js` (23/23), `test-dsmart-natural-key-matching.js` (19/19),
  `test-dsmart-price-ui.js` (70/70, Playwright thật) — không regression.

**Thao tác deploy**: KHÔNG cần thêm gì ngoài copy code + `pm2 restart` (không đổi `schema.sql`/biến môi
trường mới — chỉ thêm 1 trường `targetStoreIds` vào bản ghi JSON hiện có của
`dbo.DsmartWholesalePriceEntries`, entry CŨ trước khi có tính năng này tự hiểu là `undefined` → coi như
`null`/"Tất Cả", KHÔNG cần script di trú dữ liệu).

## 6o. LỖI THẬT đã vá TRƯỚC DEPLOY: race giữa job "Tự Động Xoá Khi Hết Hạn" và "Lên Lịch Áp Giá" có thể xoá mất giá vừa ghi đè (12/2026)

Trước khi đưa toàn bộ đợt mục 6n lên server thật, người dùng yêu cầu rà soát
lại một lượt nữa ("đảm bảo không lỗi với thao tác, nhất là phần khai báo kết
nối siêu thị và đặt lịch") — cho 2 agent audit độc lập chạy song song (1
soát toàn bộ nghiệp vụ/code, 1 lái Playwright thao tác thật). Agent soát
code phát hiện 1 lỗi **NGHIÊM TRỌNG** thật, đã tự kiểm chứng lại bằng cách
đọc code + viết script tái hiện độc lập trước khi vá:

**Nguyên nhân**: `jobs/dsmartAutoDeleteExpiredPrices.js` ("🔁 Tự Động Xoá
Khi Hết Hạn") gọi `deleteWholesalePrice()` THẲNG, KHÔNG khoá theo
`withAppLock(\`dsmartWholesalePrice:${custId}:${skuId}\`)` như `POST /apply`
và job "📅 Lên Lịch Áp Giá" (`dsmartAutoApplyScheduledPrices.js`) đang dùng.
2 job này CÙNG cadence 10 phút, khởi động gần như đồng thời (`server.js`).
Nếu giá CŨ (ACTIVE, đến hạn tự xoá) và giá MỚI (đã lên lịch, đến hạn áp
dụng) là CÙNG 1 cặp Mã Khách B2B/Mã Sản Phẩm — tình huống **điển hình** khi
dùng "Lên Lịch" để nối tiếp giá mới ngay khi giá cũ sắp hết hạn — 2 job có
thể chạy chồng: job Lên Lịch ghi đè CSPRICE bằng giá MỚI trước, job Xoá Hết
Hạn (không khoá, dùng snapshot đọc TRƯỚC khi job kia ghi đè) vẫn XOÁ dòng đó
theo đúng khoá tự nhiên (CUST_ID, SKU_ID — không đổi dù bị ghi đè) NGAY SAU
— **mất trắng giá MỚI trên CSPRICE thật**, dù mirror nội bộ vẫn báo entry đó
"ACTIVE" (giá treo, không có thật trên DSmart). Cùng 2 route `PATCH
/entries/:id` (Sửa) và `POST /entries/:id/delete` (Xoá tay) cũng chỉ khoá
theo record-id nội bộ, KHÔNG khoá theo cặp CUST_ID/SKU_ID — cùng loại lỗ
hổng (rủi ro thấp hơn, cần 2 thao tác TAY trùng đúng lúc, nhưng vẫn vá cho
nhất quán).

**Cách vá**: cả 3 nơi (job Tự Động Xoá, PATCH Sửa, POST Xoá tay) nay khoá
ĐÚNG CÙNG khoá `dsmartWholesalePrice:${custId}:${skuId}` như `/apply`/job
Lên Lịch đang dùng. Riêng job Tự Động Xoá còn **đọc lại (fresh) trạng thái
entry NGAY TRONG khoá** trước khi quyết định xoá (không tin snapshot đọc
TRƯỚC khi giành khoá) — nếu entry đã đổi trạng thái (không còn ACTIVE, hoặc
không còn đến hạn) trong lúc chờ khoá, BỎ QUA dòng đó thay vì xoá nhầm.

**Test**: thêm 2 kịch bản mới vào `tests/test-dsmart-wholesale-price.js` —
(1) mô phỏng ĐÚNG race (tạm thay `getAllForCollection()` để giả lập 1 thao
tác khác ghi đè ĐÚNG lúc job đang cầm snapshot cũ, trước khi giành khoá) —
xác nhận **CSPRICE vẫn còn đúng 1 dòng (giá MỚI), KHÔNG bị xoá mất**; đã tự
kiểm chứng kịch bản này THẬT SỰ FAIL trên code cũ (tái hiện đúng lỗi) trước
khi xác nhận PASS sau khi vá; (2) xác nhận `PATCH /entries/:id`/
`POST /entries/:id/delete` nay giành đúng khoá cặp CUST_ID/SKU_ID. 75/75
pass (file này) — không regression ở `test-dsmart-store-fanout.js` (23/23),
`test-dsmart-natural-key-matching.js` (19/19), `test-dsmart-price-ui.js`
(70/70, Playwright thật), CSP sweep sạch.

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 6p. "📡 Giám Sát Kết Nối" + cờ retry tự động xoá/áp giá + vá race lần 2 (12/2026)

Theo yêu cầu người dùng: "theo dõi việc kết nối đến các máy siêu thị và máy
HO... để tôi vào tôi mở ra tôi xem là cái trạng thái nó đang kết nối hoặc
không kết nối" + "khi đặt lịch, nếu setup giá bị lỗi mạng thì cho phép chạy
lại tự động... có cờ kiểm tra trạng thái, xóa cũng vậy — yes là đã xóa, n là
chưa xóa được cho đến khi xong".

### A. "📡 Giám Sát Kết Nối (Admin)"

Nút MỚI đặt cạnh "⚙️ Cấu Hình Kết Nối"/"🏬 Kết Nối Siêu Thị" (tab "💰 Cài Đặt
Giá Bán Buôn", CHỈ admin xem được), mở khung thu gọn hiện bảng trạng thái
kết nối **song song** tới HO (DSmart16 Trung Tâm) + TỪNG kết nối siêu thị đã
khai báo (`GET /api/dsmart-price/connections/status`): 🟢 Đang kết nối (kèm
ms phản hồi) / 🔴 Không kết nối (kèm lỗi thật) / ⏸️ Đang Tắt (không kiểm tra)
/ ⚠️ Thiếu Mật Khẩu (chưa cấu hình, không kiểm tra). Tự tải lần đầu mở khung,
có nút "🔄 Kiểm Tra Lại Tất Cả" để làm mới thủ công. Response KHÔNG BAO GIỜ
trả `password`/`passwordEnc` (whitelist tường minh field an toàn).

### B. Cờ retry `lastAutoDeleteError/At` + `lastAutoApplyError/At`

2 job nền "🔁 Tự Động Xoá Khi Hết Hạn" và "📅 Lên Lịch Áp Giá" vốn ĐÃ tự thử
lại ở lượt chạy kế tiếp (10 phút/lần) khi 1 dòng lỗi (VD mất mạng) — không
cần thêm cơ chế retry mới, chỉ cần GHI LẠI lần thử gần nhất lỗi gì để người
dùng xem được trên UI thay vì phải tra System Log. Khi 1 lượt chạy lỗi: job
ghi `lastAutoDeleteError`/`lastAutoDeleteAt` (dòng ACTIVE, mục "2. Quản Lý
Giá Đã Hết Hạn") hoặc `lastAutoApplyError`/`lastAutoApplyAt` (dòng SCHEDULED,
mục "2b. Giá Đã Lên Lịch") NGAY trên entry — dòng VẪN giữ nguyên trạng thái
cũ (chưa xoá/chưa áp dụng) để lượt sau tự thử lại đúng dòng đó. Khi thử lại
SAU ĐÓ thành công, cờ TỰ XOÁ (set về `null`) — đúng ý "yes là xong, n là
chưa xong cho đến khi bật cờ yes" người dùng yêu cầu (ở đây thể hiện qua có/
không có cờ lỗi, thay vì 1 field Y/N riêng — ý nghĩa tương đương: không có
cờ lỗi = đã xong, có cờ lỗi = chưa xong, đang tự thử lại). UI hiện badge
⚠️ ngay dưới dòng ghi chú khi có cờ, ghi rõ giờ lỗi gần nhất + nội dung lỗi.

### C. LỖI THẬT đã vá (audit chéo LẦN 2, trước deploy): race giữa job "Lên Lịch Áp Giá" và "❌ Hủy Lịch"

Trước khi merge mục A/B, cho 3 agent audit độc lập chạy song song (code/
nghiệp vụ, Playwright lái qua route THẬT không mock, bảo mật/phá quyền).
Agent soát code phát hiện 1 lỗi race **tiền tồn tại** (không do mục A/B gây
ra, nhưng cùng file vừa sửa): job "📅 Lên Lịch Áp Giá"
(`dsmartAutoApplyScheduledPrices.js`) ghi thẳng giá vào CSPRICE dựa trên
snapshot đọc TRƯỚC khi giành khoá `withAppLock`, KHÔNG đọc lại (fresh) trạng
thái NGAY TRONG khoá như job "🔁 Tự Động Xoá" sibling đã làm (xem mục 6o).
Nếu `POST /entries/:id/cancel-schedule` (route "❌ Hủy Lịch", KHÔNG giành
khoá theo cặp CUST_ID/SKU_ID) chạy ĐÚNG LÚC job đang chờ giành khoá, job vẫn
ghi giá THẬT vào CSPRICE dù lịch đã bị hủy — tạo 1 dòng giá "ma" trên
CSPRICE mà mirror nội bộ KHÔNG theo dõi được (vẫn báo CANCELLED).

**Cách vá**: cả 2 phía — job đọc lại (fresh) trạng thái entry NGAY TRONG
khoá trước khi gọi `insertWholesalePrice()`, bỏ qua nếu KHÔNG còn SCHEDULED/
chưa tới hạn (cùng khuôn job Xoá); route Hủy Lịch nay giành ĐÚNG khoá
`dsmartWholesalePrice:${custId}:${skuId}` trước khi hủy (cùng khuôn PATCH
Sửa/Xoá tay).

**Test**: thêm 2 kịch bản mới — (1) mô phỏng ĐÚNG race (tạm thay
`getAllForCollection()` để giả lập "❌ Hủy Lịch" chạy ĐÚNG lúc job đang cầm
snapshot cũ) — xác nhận job BỎ QUA (không ghi gì vào CSPRICE), entry vẫn
giữ CANCELLED; đã tự kiểm chứng kịch bản này THẬT SỰ FAIL trên code cũ (qua
`git stash`) trước khi xác nhận PASS sau khi vá; (2) xác nhận route Hủy
Lịch nay giành đúng khoá cặp CUST_ID/SKU_ID. 82/82 pass (file
`test-dsmart-wholesale-price.js`), CSP sweep sạch, không lộ mật khẩu qua
response/thông báo lỗi (đã thử XSS thật qua DOM Playwright — escapeHtml
chặn đúng).

Không cần thao tác deploy gì thêm ngoài copy code — không đổi
`schema.sql`/biến môi trường/`dependencies` npm mới.

## 6q. LỖI THẬT đã vá: Nhập Hàng Loạt Kết Nối Siêu Thị có thể làm SẬP CẢ SERVER nếu CSDL hiccup (12/2026)

Người dùng báo lỗi thật khi nhập hàng loạt 34 siêu thị lần đầu (file thật, đầy đủ host/mật khẩu): màn
"🏬 Kết Nối Siêu Thị" lẫn "📡 Giám Sát Kết Nối" đều hiện "⛔ Đã có lỗi xảy ra, vui lòng thử lại sau" (thông
báo CHUNG, ẩn chi tiết thật khi `NODE_ENV=production` — xem `lib/errorResponse.js`).

**Nguyên nhân thật**: route `POST /store-connections/import` (Nhập Hàng Loạt Excel) đọc danh sách kết nối
đã có (`storeConnStore.listRaw()`) để phân loại CREATE/UPDATE — dòng này nằm **NGOÀI** mọi `try/catch`
trong route. Express 4.x (khác Express 5) KHÔNG tự bắt lỗi ném ra từ 1 route handler `async` — nếu
`listRaw()` gặp sự cố đọc CSDL (hiccup/timeout mạng, thường gặp nhất ở LẦN GHI HÀNG LOẠT ĐẦU TIÊN sau khi
mới khởi động server, pool kết nối chưa "ấm"), lỗi này trở thành 1 Promise bị reject mà KHÔNG ai `.catch()`
— rơi thẳng vào `process.on('unhandledRejection')` (`lib/errorLogCapture.js`), vốn CHỦ Ý cho tiến trình
Node **THOÁT HẲN** để PM2 tự khởi động lại (đúng thiết kế cho lỗi thật sự không lường trước, nhưng route
này lẽ ra phải trả lỗi rõ ràng cho client thay vì làm sập cả server giữa 1 lượt nhập nhiều dòng). Vì sự cố
xảy ra NGAY TRƯỚC vòng lặp (chưa ghi dòng nào), KHÔNG có siêu thị nào bị tạo dở dang — nhập lại bình
thường sau khi deploy bản vá, không cần dọn dữ liệu gì.

**Cách vá**: bọc `try/catch` quanh TOÀN BỘ thân route `POST /store-connections/import` (cùng khuôn mọi
route khác trong file) — đã rà soát lại toàn bộ 24 route trong `routes/dsmartWholesalePrice.js`, xác nhận
đây là route DUY NHẤT thiếu `try/catch` bao ngoài (các route khác, kể cả `POST /apply` dùng vòng lặp
tương tự, đều đã bọc đúng từ đầu).

**Test**: thêm 1 kịch bản mới — ép `storeConnStore.listRaw()` ném lỗi (mô phỏng hiccup CSDL thật) ngay
trước vòng lặp, xác nhận route trả JSON lỗi 500 rõ ràng thay vì làm sập tiến trình; đã tự kiểm chứng kịch
bản này THẬT SỰ làm sập tiến trình Node trên code cũ (qua `git stash`, log xác nhận `unhandledRejection`
thật) trước khi xác nhận route trả lỗi gọn gàng sau khi vá. 83/83 pass, CSP sweep sạch.

Không cần thao tác deploy gì thêm ngoài copy code + `pm2 restart` — không đổi `schema.sql`/biến môi
trường/`dependencies` npm mới. **Quan trọng**: nếu "📡 Giám Sát Kết Nối" vẫn báo lỗi SAU KHI đã deploy bản
vá này, đó là dấu hiệu 1 vấn đề THẬT khác (không còn do route Nhập Hàng Loạt crash gây ảnh hưởng dây
chuyền nữa) — xem log server thật (`pm2 logs vpdt --lines 100 --nostream`, tìm dòng bắt đầu bằng "⛔ GET
/api/dsmart-price/connections/status lỗi:") để biết chính xác lỗi gì.

## 6r. LỖI THẬT phát hiện qua log server thật: thiếu bảng `dbo.DsmartStorePriceConnections` trên production + sửa "📡 Giám Sát Kết Nối" không còn kéo HO theo lỗi của siêu thị (12/2026)

Sau khi deploy bản vá mục 6q, người dùng vẫn báo lỗi — lần này gửi kèm log server thật
(`pm2 logs ... --err`), lộ rõ nguyên nhân THẬT SỰ:

```
⛔ GET /api/dsmart-price/connections/status lỗi: Invalid object name 'dbo.DsmartStorePriceConnections'.
⛔ GET /api/dsmart-price/store-connections lỗi: Invalid object name 'dbo.DsmartStorePriceConnections'.
```

**Đây KHÔNG phải lỗi code** — bảng `dbo.DsmartStorePriceConnections` (lưu danh sách kết nối siêu thị,
thêm từ đợt tính năng Fan-Out mục 6n) **chưa từng được tạo** trên CSDL SQL Server production của người
dùng — bước chạy lại `sql/schema.sql` của đợt đó đã bị bỏ sót. Toàn bộ "🏬 Kết Nối Siêu Thị"/"📂 Nhập Hàng
Loạt"/"📡 Giám Sát Kết Nối" đều phụ thuộc bảng này nên đều lỗi giống nhau.

**Cách khắc phục cho người dùng**: chạy script SQL sau trên production (an toàn, chỉ tạo bảng nếu chưa
có, không đụng tới dữ liệu khác) — cùng nguyên văn đoạn `CREATE TABLE dbo.DsmartStorePriceConnections`
trong `sql/schema.sql`:
```sql
IF OBJECT_ID('dbo.DsmartStorePriceConnections', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartStorePriceConnections (
        Id           BIGINT         NOT NULL CONSTRAINT PK_DsmartStorePriceConnections PRIMARY KEY,
        StoreCode    NVARCHAR(50)   NOT NULL,
        StoreName    NVARCHAR(200)  NOT NULL,
        Host         NVARCHAR(255)  NOT NULL,
        Port         INT            NOT NULL DEFAULT 1433,
        DatabaseName NVARCHAR(100)  NOT NULL,
        DbUser       NVARCHAR(100)  NOT NULL,
        PasswordEnc  NVARCHAR(500)  NOT NULL,
        Enabled      BIT            NOT NULL DEFAULT 1,
        CreatedAt    DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedAt    DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedBy    NVARCHAR(100)  NULL
    );
    CREATE UNIQUE INDEX UX_DsmartStorePriceConnections_StoreCode ON dbo.DsmartStorePriceConnections (StoreCode);
END
```
(Hoặc đơn giản nhất: chạy lại nguyên `sql/schema.sql` — script tự bọc `IF OBJECT_ID(...) IS NULL`, an
toàn chạy nhiều lần, không tạo lại/xoá bảng đã có.)

**Phát hiện phụ trong lúc rà log**: route `GET /connections/status` gộp chung HO + danh sách siêu thị
thành 1 khối — lỗi đọc danh sách siêu thị (như trường hợp thiếu bảng này) làm **mất luôn cả dòng HO**
trên UI dù HO vẫn kết nối tốt (xác nhận riêng qua "⚙️ Cấu Hình Kết Nối" > "🔌 Kiểm Tra Kết Nối"), gây hiểu
lầm "bật chân/giám sát hỏng cả HO". Đã vá: tách promise HO ra độc lập hẳn khỏi promise đọc danh sách
siêu thị — lỗi đọc siêu thị giờ chỉ làm mảng `stores` rỗng kèm `storesError` mô tả rõ, HO vẫn luôn hiện
đúng kết quả của nó bất kể phần siêu thị có lỗi hay không.

**Test**: thêm 1 kịch bản mới — ép `storeConnStore.listRaw()` ném đúng lỗi thật đã gặp ("Invalid object
name..."), xác nhận `ho.ok=true` (không bị kéo theo), `stores=[]`, `storesError` có nội dung rõ ràng.
84/84 pass, CSP sweep sạch. Bump version 31.44.

Không cần thao tác deploy gì thêm ngoài copy code + `pm2 restart` — **nhưng bắt buộc phải chạy thêm
script SQL tạo bảng ở trên (1 lần duy nhất) thì tính năng mới thật sự hoạt động được**, khác các lần
trước chỉ cần copy code.

## 6s. Email thông báo Áp Giá/Xoá Giá thành công + hàng đợi tự động thử lại khi mất kết nối siêu thị (12/2026)

Người dùng yêu cầu: **"Tôi muốn làm là hệ thống gửi email tự động. Nếu mà khi nào up giá thành công thì
nó sẽ gửi email... và khi xóa thành công thì nó cũng gửi email xóa tự động"** — xác nhận phạm vi qua
trao đổi: CHỈ Áp Giá Mới (ghi THẬT, không tính nhánh chỉ tạo lịch SCHEDULED) + Xoá, **KHÔNG tính thao
tác "✏️ Sửa"**; áp dụng cho CẢ thao tác tay (routes/dsmartWholesalePrice.js) lẫn 2 job tự động (Lên Lịch
Áp Giá/Tự Xoá Khi Hết Hạn); người nhận = **1 danh sách email CỐ ĐỊNH do admin tự cấu hình** (không phải
email người tạo/người thao tác); gửi **NGAY 1 email/lượt** (không gộp theo ngày) — nhưng "1 lượt" = 1
LẦN GỌI route/job (có thể gồm nhiều dòng/mục cùng lúc, VD nhập file Excel hàng trăm dòng, hoặc job tự
động áp/xoá nhiều dòng đến hạn cùng lúc) **GỘP thành 1 email DUY NHẤT**, không spam theo từng dòng.

Người dùng hỏi thêm 2 việc, xác nhận cả 2 làm luôn trong đợt này:
1. **"...có thông báo là siêu thị nào đã được áp giá, siêu thị nào đã được xóa giá nhé"** — email liệt
   kê RÕ TÊN từng siêu thị (Mã Siêu Thị) đã đồng bộ thành công, không chỉ số lượng.
2. **"...trong quá trình xử lý xóa thì hoặc là áp giá ấy, thì có thể lỗi do mạng ấy, thì có bao giờ là
   bạn sẽ xử lý khi nó có kết nối trở lại"** — xác nhận hệ thống **CHƯA CÓ** cơ chế này trước đó (comment
   trong `lib/dsmartSqlClient.js` ghi rõ "v1... chưa có hàng đợi/tự động thử lại") — xây mới hàng đợi tự
   động thử lại theo TỪNG siêu thị.

**Cơ chế**:

1. **`lib/dsmartPriceNotify.js`** — `notifyDsmartPriceApplyBatch({mode, actor, items})`/
   `notifyDsmartPriceDeleteBatch({mode, actor, items})`/`notifyDsmartPriceRetryBatch({items})`. Đọc
   `emailConfig.dsmartPriceNotifyEmails` (AppData, màn Cấu Hình Email) — **danh sách rỗng = TẮT tính
   năng** (mặc định, không gửi gì, không ghi log). Có cấu hình: gửi qua `lib/mailer.js::sendMail()` +
   `lib/emailTemplate.js::buildNotificationEmailHtml()` (cùng khuôn `jobs/licenseExpiryReminder.js`).
   Lỗi gửi mail CHỈ ghi System Log WARNING, KHÔNG BAO GIỜ chặn/làm hỏng thao tác Áp Giá/Xoá đã ghi
   CSPRICE xong — gọi theo kiểu "fire-and-forget" (không `await`) ngay tại route để không làm chậm phản
   hồi HTTP bằng thời gian gửi SMTP thật.

   **Từ 12/2026 (theo yêu cầu người dùng kèm ảnh email thật: "Gửi ra body mail này nhiều lúc nó đến cả
   vài trăm đến 1000 dòng... người đọc người ta không để ý được. Nên là riêng cái gửi email này... attach
   file nhé")**: danh sách ĐẦY ĐỦ từng mục (kèm `formatStoreBreakdown()` — tên siêu thị đã OK/đang chờ
   thử lại) chuyển sang **1 file Excel đính kèm** (`buildItemsXlsxAttachment()`, tái dùng
   `buildGenericWorkbook()` dùng chung — `lib/adminExport.js`), KHÔNG còn liệt kê trực tiếp trong body —
   file đính kèm KHÔNG giới hạn số dòng (dựng lỗi, hiếm gặp, mới fallback về liệt kê rút gọn trong body
   như hành vi CŨ, chặn trần 50 mục/email). Body chỉ còn 1 câu tóm tắt + cảnh báo BẤT THƯỜNG (nếu có) nêu
   thẳng NGAY trong body, không cần mở file mới thấy: (1) mục KHÔNG đồng bộ xuống bất kỳ siêu thị nào
   (chỉ ghi ở DSmart16 Trung Tâm) — do người thao tác tự bỏ chọn hết ở ô "🏬 Áp Dụng Cho Siêu Thị" lúc
   Thêm Giá Mới/Dùng Lại (không phải lỗi hệ thống, xem `module-itsupport-dsmartprice.js`); (2) mục không
   đọc được danh sách siêu thị; (3) mục có siêu thị lỗi mạng đang tự động thử lại.

2. **`lib/dsmartStoreFanOutRetryStore.js`** (bảng mới `dbo.DsmartStoreFanOutRetryQueue`, xem
   `sql/schema.sql`) — khi 1 siêu thị lỗi lúc fan-out (storeResults có `ok:false`), `enqueueFailedStores()`
   ghi lại ĐÚNG siêu thị + thao tác (APPLY/DELETE) + dữ liệu cần thiết để thử lại, UPSERT theo khoá
   (StoreId, CustId, SkuId, Action) — lỗi lặp lại cùng tổ hợp CHỈ cập nhật đè (tăng Attempts), không tạo
   dòng trùng.

3. **`lib/dsmartSqlClient.js::retryStoreFanOut(storeId, action, payload)`** (hàm mới, không đụng logic
   fan-out cũ) — thử lại ĐÚNG 1 thao tác trên ĐÚNG 1 siêu thị, tái dùng nguyên `upsertPriceOnPool()`/
   `deletePriceOnPool()` đã có. Siêu thị đã bị xoá/tắt -> trả `skipped:true`, không ném lỗi.

4. **`jobs/dsmartRetryStoreFanOutQueue.js`** (job mới, đăng ký trong `server.js`, cùng nhịp 10 phút/lần
   như 2 job tự động Áp Giá/Xoá Giá) — đọc toàn bộ hàng đợi, thử lại từng dòng: thành công -> xoá khỏi
   hàng đợi + gộp vào 1 email "đã đồng bộ bổ sung thành công" DUY NHẤT/lượt chạy; siêu thị đã xoá/tắt ->
   tự dọn hàng đợi; vẫn lỗi -> GIỮ NGUYÊN, ghi lại lỗi gần nhất, tự thử lại lượt sau — KHÔNG giới hạn số
   lần thử (giống 2 job tự động Áp Giá/Xoá Giá hiện có).

5. **Màn "📧 Cấu Hình Email"** (Hệ Thống > Quản Trị) — thêm 1 ô **"Email Nhận Thông Báo Áp Giá/Xoá Giá
   Bán Buôn DSmart"** (cách nhau dấu phẩy, để trống = tắt), đặt cạnh khối "Cảnh Báo Ổ Đĩa Máy Chủ" (cùng
   khuôn 1 ô duy nhất, không có "số ngày" vì đây là sự kiện tức thời, không phải nhắc trước hạn).

**Điểm nối vào hệ thống hiện có (4 chỗ)**: `POST /apply` (chỉ nhánh ghi THẬT ngay, không tính nhánh
`schedule=true` + Ngày Bắt Đầu tương lai — nhánh đó CHƯA ghi gì vào CSPRICE nên không báo "thành công"),
`POST /entries/:id/delete`, `jobs/dsmartAutoApplyScheduledPrices.js` (khi entry SCHEDULED chuyển ACTIVE),
`jobs/dsmartAutoDeleteExpiredPrices.js` (khi tự động xoá hết hạn) — cả 2 job GỘP mọi entry xử lý trong
CÙNG 1 lượt chạy thành 1 email duy nhất, không phải 1 email/entry.

**Kiểm tra lại đủ điều kiện TRƯỚC khi thử lại** (bổ sung sau khi người dùng xem lại thiết kế, nhắc rõ:
"Bạn cần kiểm tra lại trước khi xóa đủ điều kiện... mã hàng, mã nhà cung cấp đúng thì mới xóa, cũng như
là update giá mới mất mạng vậy. Mình phải kiểm tra... nếu mà nó chưa có cái giá mà đã add xuống rồi thì
mới add"): dữ liệu ghi vào hàng đợi chỉ là 1 ẢNH CHỤP tại thời điểm lỗi — nếu người dùng tiếp tục thao
tác (Sửa/Xoá/Thêm lại) cho ĐÚNG cặp đó TRƯỚC KHI job kịp thử lại, ảnh chụp cũ có thể đã LỖI THỜI. Vá:

- **"✏️ Sửa" (`PATCH /entries/:id`) giờ CŨNG enqueue hàng đợi** (dùng chung `action='APPLY'`, KHÔNG gửi
  email — vẫn đúng phạm vi email đã chốt) — nếu không, siêu thị mất mạng đúng lúc Sửa sẽ giữ MÃI giá cũ,
  không bao giờ được đồng bộ lại ("cũng như là update giá mới mất mạng vậy").
- **`jobs/dsmartRetryStoreFanOutQueue.js` đọc lại mirror MỚI NHẤT ngay trước khi thử mỗi dòng**
  (`revalidateQueueItem()`):
  - `APPLY`: entry tham chiếu (lưu `entryId` lúc enqueue) phải còn `ACTIVE` — nếu đã bị xoá/thay thế, BỎ
    lượt thử này (không ghi đè dữ liệu cũ xuống siêu thị); nếu còn ACTIVE, LUÔN dùng giá/ngày MỚI NHẤT
    của entry (không dùng ảnh chụp payload cũ) — tự bắt kịp nếu entry bị Sửa nhiều lần liên tiếp trong
    lúc siêu thị còn mất mạng.
  - `DELETE`: nếu ĐÃ CÓ 1 dòng khác đang `ACTIVE` cho ĐÚNG cặp Mã Khách B2B/Mã Sản Phẩm này (người dùng
    "Thêm Giá Mới"/"Dùng Lại" tạo lại dòng SAU KHI lượt xoá bị lỗi mạng) -> BỎ lượt xoá lỗi thời này,
    tránh xoá NHẦM dòng giá MỚI hợp lệ khỏi siêu thị — đúng yêu cầu "mã hàng, mã nhà cung cấp đúng thì
    mới xóa".
  - Không đọc được mirror để kiểm tra lại (lỗi CSDL app) -> DỪNG CẢ LƯỢT CHẠY (an toàn hơn thử mù theo
    ảnh chụp cũ có thể sai), tự thử lại ở lượt kế tiếp — KHÔNG xử lý dở dang 1 phần.
  - Lượt thử bị BỎ (lỗi thời) được đếm riêng (`staleCount`) và nêu rõ trong System Log, không lẫn với
    "thành công"/"vẫn lỗi".

Ghi chú: ý "kiểm tra SELECT trước khi add" (nếu chưa có giá thì mới add) **đã được đáp ứng sẵn** từ đầu
— `upsertPriceOnPool()` (dùng chung cho mọi đường ghi, kể cả thử lại) luôn thử UPDATE TRƯỚC, chỉ INSERT
nếu UPDATE không khớp dòng nào (xem Lần 5, `lib/dsmartSqlClient.js`) — không cần thêm câu SELECT riêng
(tài khoản SQL của siêu thị nhiều khả năng cũng không được cấp quyền SELECT, cùng mức hạn chế như HO).

**DB_ENCRYPT/kết nối SQL Server tới DSmart16/siêu thị**: người dùng hỏi riêng về việc có nên bật mã hoá
kết nối (`encrypt: true`) hay không — xác nhận hệ thống ĐÃ chạy qua VPN có IPsec + ACL, nên **giữ nguyên
`encrypt: false` như hiện tại**, không đổi gì ở đợt này (quyết định hoãn, không phải quên).

**Test**: `tests/test-dsmart-price-notify-retry.js` (mới, 24 kịch bản — chạy mã nguồn THẬT của cả 4 lib/
job trên qua 1 "đa máy chủ" SQL ảo trong bộ nhớ, không stub) + 10 kịch bản mới thêm vào
`tests/test-dsmart-wholesale-price.js` (test tầng route/job gọi đúng hàm/đúng dữ liệu, 2 lib trên được
stub). Tổng 94/94 + 24/24 pass, CSP sweep sạch.

Không cần thao tác deploy gì thêm ngoài copy code + `pm2 restart` — **nhưng bắt buộc phải chạy thêm
`sql/schema.sql` (1 lần, script tự bọc `IF OBJECT_ID(...) IS NULL`, an toàn chạy nhiều lần) để tạo bảng
`dbo.DsmartStoreFanOutRetryQueue` mới thì hàng đợi tự động thử lại mới hoạt động được** — phần email vẫn
hoạt động bình thường dù chưa chạy script này (chỉ riêng tính năng tự động thử lại sẽ không ghi được gì
cho tới khi bảng được tạo).

## 6t. Đào Tạo Nội Bộ: cảnh báo (không chặn) khi Lớp Học/Ghi Nhận Thực Tế nhập bất thường (12/2026)

Người dùng gửi file Excel xuất từ "📊 Theo Dõi Kế Hoạch Đào Tạo" nhờ rà lại, phát hiện 1 dòng "Giờ TT"
(tính SỐNG từ tổng thời lượng các Lớp Học thật — `getTrainingPlanActualStats()`, `public/js/module-
internalcomms-daotao.js`) ra tới **483 giờ** cho 1 khoá "Đào Tạo Tân Binh" chỉ kéo dài hơn 1 ngày — do 1
Lớp Học nào đó bị chọn nhầm ngày/tháng ở ô "Kết Thúc", không có cảnh báo nào chặn việc này. Thêm 2 xác
nhận TRƯỚC KHI LƯU (chỉ hỏi lại, KHÔNG chặn cứng — người dùng vẫn lưu được nếu đúng là trường hợp bất
thường thật):

- **Tạo/Sửa Lớp Học** (`submitTrainingClass`/`submitEditTrainingClass`): nếu khoảng Bắt Đầu→Kết Thúc tính
  ra quá 24 giờ (`TRAINING_CLASS_DURATION_WARN_HOURS`) — 1 lớp trong hệ thống luôn là 1 buổi/1 đợt liên
  tục (đào tạo nhiều ngày thực tế tách thành nhiều lớp riêng từng ngày), nên vượt hẳn 1 ngày gần như luôn
  là nhập sai, không phải khoá học dài thật.
- **"Ghi Nhận Thực Tế"** (`submitTrainingPlan`): nếu "SL Tham Gia Thực Tế" (1 trong 6 field điền tay sau
  buổi học — KHÔNG đối chiếu/thay thế "Học Viên TT" tính sống qua đăng ký hệ thống) lệch quá 3 lần
  (`TRAINING_PLAN_PARTICIPANTS_WARN_RATIO`, cả 2 chiều) so với "Học Viên KH" đã đặt lúc lập kế hoạch —
  neo theo Học Viên KH (số người lập kế hoạch CHỦ ĐÍCH đặt ra) chứ không neo theo Học Viên TT đăng ký hệ
  thống, vì số đăng ký qua hệ thống rất hay gần 0 với đào tạo có người tham gia không đăng ký qua app
  (lấy làm mốc dưới sẽ gần như không bao giờ cảnh báo được).

Cả 2 cảnh báo dùng `window.confirm()` (bấm OK vẫn lưu, Hủy để sửa lại), không thêm bảng/API/quyền mới.

Không cần thao tác deploy gì thêm ngoài copy code + `pm2 restart` — không đổi `schema.sql`, không thêm
biến `.env`, không thêm package npm.

## 6u. LỖI THẬT đã vá: job "Tự Động Xoá Khi Hết Hạn" (Giá Bán Buôn DSmart) không giữ đúng phạm vi siêu thị (12/2026)

Người dùng tự phát hiện qua câu hỏi "áp giá 1 vài siêu thị thì xoá có đúng xoá đúng 1 vài siêu thị đó
không?" — `jobs/dsmartAutoDeleteExpiredPrices.js` trước đây gọi `deleteWholesalePrice({ dsmartKey })`
KHÔNG truyền `fresh.targetStoreIds` (phạm vi siêu thị đã ĐÓNG BĂNG lúc "Thêm Giá Mới"/"🏬 Áp Dụng Cho Siêu
Thị"), khác hẳn job "Lên Lịch Áp Giá" (`dsmartAutoApplyScheduledPrices.js`) và route xoá thủ công (`POST
/entries/:id/delete`) — cả 2 đã truyền đúng từ trước. Hậu quả: 1 dòng giá chỉ áp cho vài siêu thị cụ thể
(không phải "Tất Cả"), khi tự động xoá vì hết hạn (`TO_DATE` đã qua), bị xoá nhầm ở TẤT CẢ siêu thị đang
bật — kể cả siêu thị chưa từng nhận giá đó.

**Vá**: truyền đúng `fresh.targetStoreIds` cho `deleteWholesalePrice()` (1 dòng), khớp đúng khuôn 2 nơi
gọi kia. Thêm test tái hiện đúng kịch bản (entry chỉ áp cho 2 siêu thị cụ thể, hết hạn, xác nhận job chỉ
truyền đúng 2 siêu thị đó cho fan-out) — đã tự xác nhận test FAIL nếu thiếu fix, PASS sau khi vá.

Không cần thao tác deploy gì thêm ngoài copy code + `pm2 restart` — không đổi `schema.sql`, không thêm
biến `.env`, không thêm package npm.

## 6v. Giá Bán Buôn: thêm ô chỉnh giờ tự động áp dụng cho "📅 Lên Lịch Áp Giá" (12/2026)

Người dùng hỏi lại cơ chế giờ của 2 job nền ("Xóa và cài đặt giá... Hai cái này cài đặt và xóa là mình
xét được giờ. Xóa tôi biết là xét được giờ rồi, nhưng cài đặt thế như nào?") — phát hiện ra **không đối
xứng**: job "🔁 Tự Động Xoá Khi Hết Hạn" (theo `TO_DATE`) đã có ô chỉnh giờ:phút từ trước (mục "2. Quản Lý
Giá Đã Hết Hạn", mặc định 23:00), còn job "📅 Lên Lịch Áp Giá" (theo `FR_DATE`) trước đây CỐ ĐỊNH áp ngay
sau 0 giờ của Ngày Bắt Đầu, không có ô chỉnh. Người dùng xác nhận muốn thêm đối xứng: **"Có bạn cho cái ô
điều chỉnh, tự điều chỉnh bắt đầu từ giờ nào nhé, giống xóa để cho chủ động."**

**Thêm mới**: ô "📅 Giờ tự động áp dụng" (giờ : phút) ngay trong mục **"2b. Giá Đã Lên Lịch"** — admin tự
đổi, lưu vào 2 cột MỚI `AutoApplyHour`/`AutoApplyMinute` (`dbo.DsmartPriceDbConfig`, mặc định `0:0` — GIỮ
NGUYÊN hành vi cũ "áp từ 0 giờ" cho tới khi admin tự chỉnh). Job `jobs/dsmartAutoApplyScheduledPrices.js`
chỉ áp dụng 1 dòng SCHEDULED khi: Ngày Bắt Đầu đã qua hẳn (áp ngay, không chờ gì thêm — đã trễ lịch), HOẶC
Ngày Bắt Đầu = hôm nay VÀ giờ hiện tại đã qua đúng giờ:phút đã cấu hình (`dueForAutoApply()`, mirror đúng
khuôn `dueForAutoDelete()` của job Xoá). **Khác với "Tự Động Xoá"**: KHÔNG có công tắc bật/tắt riêng (job
"Lên Lịch Áp Giá" luôn chạy — việc có đặt lịch hay không là lựa chọn TỪNG LƯỢT của người tạo lúc "Thêm Giá
Mới", không phải cấu hình module-wide), chỉ chỉnh được giờ áp dụng.

Route mới: `GET`/`PATCH /api/dsmart-price/auto-apply-config` (cùng quyền `itSupportPriceWriteDsmart` hoặc
admin như route Xoá, không cần thêm quyền riêng).

### Deploy

- `server/sql/schema.sql` có thêm 2 cột `AutoApplyHour`/`AutoApplyMinute` — chạy lại script (an toàn, tự
  bọc `IF OBJECT_ID(...) IS NULL`, mặc định `0` nên không đổi hành vi đang chạy cho tới khi admin tự vào
  đổi giờ).
- Không thêm biến `.env`, không thêm package npm.

## 6w. Giá Bán Buôn: thêm "🖥️ Theo Phần Mềm" / "🌐 Theo API" — chuyển đổi cách ghi giá + cập nhật tài liệu API cho đối tác (12/2026)

Người dùng yêu cầu 2 việc cùng lúc: (1) cập nhật lại tài liệu "Yêu Cầu API: Giá Bán Buôn DSmart" đã gửi đối
tác trước đó cho khớp đúng tính năng mới; (2) **"Mình sẽ thêm có hai cái nút để mình có thể là kích hoạt sử
dụng cài đặt giá theo phần mềm và kích hoạt sử dụng giá theo API. Chỉ chọn được một trong hai... tự cái kia
sẽ vô hiệu. Để tôi có thể có hai cái lựa chọn, một là tôi có thể là xử lý ra trực tiếp bằng hệ thống đang
kết nối trực tiếp vào cơ sở dữ liệu, hai là có thể qua API."** — xác nhận thêm qua `AskUserQuestion`: khi
bật "🌐 Theo API", hệ thống **TẮT HẲN** fan-out trực tiếp xuống từng siêu thị (tin tưởng đối tác tự lo đồng
bộ qua hạ tầng của họ), và xác thực dùng **API Key đơn giản** (header `Authorization: Bearer <key>`).

### Tính năng mới

- Ô **"Chế Độ Áp Dụng Giá"** (CHỈ admin, 1 khối ĐỘC LẬP ngay trong tab — KHÔNG nằm trong modal "⚙️ Cấu Hình
  Kết Nối" hay "🌐 Cấu Hình API Đối Tác" nào, theo phản hồi người dùng muốn tách riêng dễ thấy hơn) — 2 nút
  loại trừ nhau:
  - **"🖥️ Theo Phần Mềm"** (mặc định, giữ nguyên 100% hành vi hiện tại — hệ thống tự nối thẳng SQL Server
    DSmart16 Trung Tâm + fan-out xuống từng siêu thị như mục 6n).
  - **"🌐 Theo API"** — hệ thống gọi API đối tác (`POST {baseUrl}/wholesale-price/apply` cho cả Thêm/Sửa,
    `POST {baseUrl}/wholesale-price/delete` cho Xoá) thay vì ghi SQL trực tiếp — **KHÔNG tự fan-out xuống
    siêu thị nữa** (đối tác tự đồng bộ qua hạ tầng của họ). Bấm nút là LƯU NGAY (không cần bấm "💾 Lưu Cấu
    Hình" riêng), giống khuôn công tắc Tự Động Xoá/Lên Lịch Áp Giá đã có.
  - Bật "🌐 Theo API" đòi hỏi đã nhập **Base URL** trước (chặn 400 nếu chưa có — không cho bật "mù").
  - Khối "🌐 Theo API" có thêm ô **Base URL** + **API Key** (mã hoá 2 chiều, cùng khuôn mật khẩu DB) + nút
    "🔌 Kiểm Tra Kết Nối API" (gọi `POST {baseUrl}/ping`).
- `storeScope` (`{mode:"ALL", storeCodes:[...]}` hoặc `{mode:"SPECIFIC", storeCodes:[...]}`) LUÔN gửi kèm
  cả 2 lời gọi Apply/Delete ở chế độ API — **kể cả mode "Tất Cả"** vẫn gửi đủ danh sách `storeCodes`, không
  chỉ mỗi `{mode:"ALL"}` (theo yêu cầu người dùng: đối tác phải biết CHẮC CHẮN đẩy giá xuống đúng những siêu
  thị nào, không tự suy luận "ALL" theo danh sách riêng của họ). Mã Siêu Thị lấy **trực tiếp từ cột "Mã Siêu
  Thị"** đang cấu hình ở "⚙️ Kết Nối Siêu Thị" (CHỈ siêu thị đang **Bật**, cùng điều kiện với fan-out DB ở
  mục 6n) — không qua bất kỳ ánh xạ/nguồn dữ liệu nào khác (người dùng xác nhận rõ: siêu thị nào Tắt kết nối
  thì cũng không xử lý/đẩy giá được, nên dùng chung đúng 1 nguồn duy nhất cho cả 2 chế độ).
- Job nền "📅 Lên Lịch Áp Giá"/"🔁 Tự Động Xoá Khi Hết Hạn" (mục 6n/6o) KHÔNG cần sửa gì — cả 2 job vẫn gọi
  `insertWholesalePrice()`/`deleteWholesalePrice()` như cũ, bản thân 2 hàm này tự rẽ nhánh theo chế độ đang
  bật, job không cần biết đang ở chế độ nào.
- Tài liệu "Yêu Cầu API: Giá Bán Buôn DSmart" (Claude Doc đã gửi đối tác) được cập nhật thêm mục mới "Chuyển
  Đổi Theo Phần Mềm/Theo API" — nêu rõ 3 endpoint (`/wholesale-price/apply`, `/wholesale-price/delete`,
  `/ping`), request/response mong đợi, cách xác thực (Bearer token), và nhấn mạnh **tính năng này KHÔNG ảnh
  hưởng gì tới hiện trạng** cho tới khi đội IT chủ động bật — đối tác không cần làm xong API này mới triển
  khai được các mục khác trong tài liệu.

### Test

- `server/tests/test-dsmart-price-mode.js` (MỚI, 43 kịch bản) — test THẬT (không stub `lib/dsmartSqlClient.js`):
  (A) `lib/dsmartPriceConfigStore.js` — round-trip `priceOperationMode`/Cấu Hình API, mã hoá API Key, KHÔNG
  bị `saveConfig()` (host/port/mật khẩu DB) vô tình ghi đè mất, không lộ API Key qua `getSanitizedConfig()`.
  (B) `lib/dsmartPriceExternalApiClient.js` — mock `global.fetch`: thành công, lỗi HTTP, `ok:false`, JSON
  hỏng, lỗi mạng/timeout, thiếu Base URL, có/không header Authorization, `storeScope` truyền đúng (ALL mặc
  định/SPECIFIC nguyên văn). (C) `lib/dsmartSqlClient.js` rẽ nhánh đúng theo chế độ — EXTERNAL_API: gọi API
  đối tác, KHÔNG fan-out, đổi đúng ID nội bộ sang Mã Siêu Thị cho `storeScope`; DIRECT_DB: vẫn ghi SQL +
  fan-out như cũ (smoke check, không lặp lại test sâu đã có ở các file khác).
- Cập nhật mock `lib/dsmartPriceConfigStore` ở `tests/test-dsmart-natural-key-matching.js` (thêm
  `getPriceOperationMode`/`getExternalApiConfig` trả mặc định DIRECT_DB — thiếu 2 hàm này làm toàn bộ 15/19
  test ở file đó FAIL ngay khi vừa thêm tính năng, đã tự phát hiện + vá trước khi báo cáo) và
  `tests/test-dsmart-wholesale-price.js` (thêm route test `PATCH /price-mode`/`PUT /external-api-config`/
  `POST /external-api-config/test-connection`, đều CHỈ admin).
- Toàn bộ 6 file test Giá Bán Buôn DSmart chạy lại xác nhận PASS: 110+70+23+32+19+43 = 297/297.

### Cập nhật theo tài liệu CHÍNH THỨC đối tác gửi lại (22/11/2026)

Đối tác (đội DSmart/Report) gửi lại tài liệu chính thức "Tài Liệu API: Giá Bán Buôn DSmart" xác nhận toàn bộ
hợp đồng dữ liệu (endpoint, request/response, storeScope, idempotency, timeout 15s) khớp đúng 100% với những
gì hệ thống đã code — **CHỈ 1 điểm khác biệt thật sự: cơ chế xác thực**. Đối tác dùng header tĩnh
`X-API-Key: <key>`, **KHÔNG chấp nhận** `Authorization: Bearer <key>` như bản nháp ban đầu. Đã sửa:

- `lib/dsmartPriceExternalApiClient.js`: đổi header gửi kèm mọi request từ `Authorization: Bearer <key>`
  sang `X-API-Key: <key>` (hàm `callExternalApi()`).
- `tests/test-dsmart-price-mode.js`: sửa assertion kiểm tra header + thêm assertion xác nhận KHÔNG còn gửi
  `Authorization` — chạy lại xác nhận 44/44 PASS (toàn bộ 6 file liên quan: 297+1 = 298/298).
- Build demo Playwright xác nhận luồng "🔌 Kiểm Tra Kết Nối API" vẫn hoạt động đúng sau khi đổi header
  (không ảnh hưởng UI/trải nghiệm người dùng, chỉ đổi header nội bộ gửi sang đối tác).

Các điểm khác tài liệu đối tác NÊU RÕ nhưng KHÔNG cần sửa code (đã đúng sẵn từ trước): 3 endpoint path, 2
mode storeScope luôn gửi storeCodes, timeout 15s khớp `REQUEST_TIMEOUT_MS`, response shape `{ok, custId,
skuId, overwritten}`/`{ok, alreadyGone}`/`{ok}`. Thông tin tham khảo thêm (không phải code, chỉ để lưu ý khi
go-live): rate limit gợi ý 120 lượt/phút, chưa có môi trường sandbox riêng (2 bên tự thống nhất quy trình test
tạm trước khi bật thật), và **HO (DSmart16 Trung Tâm) phía đối tác LUÔN được ghi/xoá ở MỌI request, không phụ
thuộc storeScope** — storeScope chỉ chi phối phần fan-out xuống từng siêu thị phía đối tác.

### Deploy

- `server/sql/schema.sql` có thêm 3 cột `PriceOperationMode`/`ExternalApiBaseUrl`/`ExternalApiKeyEnc` —
  chạy lại script (an toàn, tự bọc `IF OBJECT_ID(...) IS NULL`, mặc định `PriceOperationMode='DIRECT_DB'`
  nên KHÔNG đổi hành vi đang chạy cho tới khi admin tự vào bật "🌐 Theo API").
- Không thêm biến `.env`, không thêm package npm (gọi API đối tác dùng `fetch` có sẵn trong Node.js, không
  cần cài thêm thư viện HTTP client nào).

## 6x. Đào Tạo Nội Bộ: khối cảnh báo "Lớp Học Có Thời Lượng Bất Thường" trên Dashboard (12/2026)

Nối tiếp mục 6t (cảnh báo LÚC NHẬP khi 1 Lớp Học tính ra quá 24 giờ) — người dùng hỏi thêm: lớp "Đào tạo
Tân binh" gây ra 483 giờ ở mục 6t đã được tạo/sửa TRƯỚC KHI có cảnh báo đó (hoặc người dùng đã lỡ bấm OK bỏ
qua), nên vẫn nằm im trong CSDL và âm thầm kéo lệch "Giờ TT" trên Dashboard "📊 Theo Dõi Kế Hoạch Đào Tạo" mà
không ai biết, vì không có cách nào tự rà soát lại các lớp CŨ đã lỗi ngoài cảnh báo lúc nhập mới.

**Tính năng mới**: hàm `computeAbnormalTrainingClasses()` (`public/js/module-internalcomms-daotao.js`) quét
TOÀN BỘ `DB.trainingClasses` hiện có trong hệ thống (không lệ thuộc bộ lọc tháng/chương trình/đơn vị đang
xem ở Dashboard — lỗi nhập liệu loại này có thể nằm ở bất kỳ lớp nào), lọc ra các lớp có thời lượng tính ra
vượt ngưỡng 24 giờ (`TRAINING_CLASS_DURATION_WARN_HOURS`, dùng chung với cảnh báo lúc nhập ở mục 6t), sắp
xếp giờ cao nhất lên đầu.

Kết quả hiện ngay trong Dashboard (`renderTrainingPlanDashboard()`, 📅 Đào Tạo → 📊 Theo Dõi Kế Hoạch Đào
Tạo), dưới bảng "Theo Chương Trình" và trên khối "Quá Hạn/Chưa Thực Hiện" — chỉ hiện khi có ít nhất 1 lớp bất
thường. Mỗi dòng hiện Mã & Tên Lớp, Giảng Viên, Bắt Đầu, Kết Thúc, số giờ tính ra, kèm nút "✏️ Sửa" mở thẳng
đúng lớp đó (tái dùng `openEditTrainingClassModal()` có sẵn, qua cơ chế CSP `data-op` chuẩn) để Bộ Phận Đào
Tạo tự sửa lại ô "Kết Thúc" cho đúng — đây là công cụ tự rà soát 1 lần, không tự động sửa gì, không thêm
bảng/API/quyền mới (toàn bộ tính toán + hiển thị đều ở phía client, dựa trên dữ liệu `trainingClasses` đã có
sẵn trên trang).

**Test**: thêm 3 kịch bản vào `tests/test-training-plans.js` — xác nhận không có lớp bất thường nào ở dữ
liệu bình thường, seed 1 lớp lỗi (Bắt Đầu tháng 11, Kết Thúc tháng 12 — tính ra hơn 700 giờ) để xác nhận
`computeAbnormalTrainingClasses()` phát hiện đúng, Dashboard hiện đúng khối cảnh báo + nút Sửa trỏ đúng
`data-arg0`, mở modal Sửa nạp đúng dữ liệu lớp lỗi. Đã chạy lại toàn bộ `test-training-plans.js` (27/29,
2 FAIL còn lại là lỗi CÓ SẴN từ trước — xác nhận bằng `git stash`, không liên quan tới thay đổi này),
`test-internal-training.js` (56/56) và `test-training-report-full.js` (8/8) — không regression. CSP sweep
sạch (không `onclick=`/`style=` nội tuyến, dùng đúng `data-op`/`escapeHtml()`).

Không cần thao tác deploy gì thêm ngoài copy code + `pm2 restart` — không đổi `schema.sql`, không thêm biến
`.env`, không thêm package npm.

## 6y. Giá Bán Buôn: thêm "📊 Báo Cáo Cài Đặt Giá" (dashboard thống kê theo kỳ) + Xuất Excel chọn số dòng/Tất Cả (12/2026)

Theo yêu cầu người dùng: *"tôi muốn có phần báo cáo cài đặt giá bán buôn
thông kê các lần cài giá, bao nhiêu lần cài, số dòng trong mỗi lần cài, ai
là người cài, thời gian cài. Thóng kê dạng dashboard và có báo cáo theo
tuần, tháng, quý, 6 tháng, 1 năm hoặc theo khoảng từ ngày đến ngày... ở
phần lịch sử và ở phần cài đặt giá ở trên có thể xuât ra file excel theo
từng dòng... khi xuất có thể chọn số dòng xuất hoặc chọn all"*.

**Nguồn dữ liệu MỚI, tách riêng khỏi 2 nguồn log đã có** (khảo sát trước khi
làm phát hiện cả 2 nguồn cũ đều không đủ dùng cho báo cáo này): log hệ thống
chung `logDsmartPrice()`/`dbo.SystemLogs` bị giới hạn cứng 1000 dòng gần
nhất CỦA TOÀN BỘ hệ thống (không riêng module này), tự dọn khi vượt 5000
dòng, không lọc theo ngày ở server, số dòng/lượt chỉ nằm trong text mô tả
(không phải cột số); còn `history[]` trong mirror `DsmartWholesalePriceEntries`
ghi theo TỪNG DÒNG GIÁ (1 cặp khách+sản phẩm), không gộp theo đúng 1 lượt
bấm "Ghi" nên không cho ra chính xác số liệu "bao nhiêu dòng/1 lần cài".

Bảng mới **`dbo.DsmartPriceApplyLogs`** ghi ĐÚNG 1 dòng mỗi khi 1 lượt "Ghi"
hoàn tất (gộp đúng theo `applyBatchId` — cùng 1 lượt dù client tự chia
nhiều lượt gọi `/apply` nhỏ, xem mục 6s/các mục trước về cơ chế gộp batch),
có sẵn cột số liệu (actor/actorName/at/totalRows/successCount/failCount/
overwriteCount/scheduledCount/sourceFileName/sourceAction) — KHÔNG giới
hạn số dòng lưu trữ, lọc theo ngày/actor chính xác tuyệt đối. `recordDsmartPriceApplyLog()`
(`routes/dsmartWholesalePrice.js`) ghi fire-and-forget (không chặn response
`/apply`, lỗi ghi log thống kê không làm hỏng việc Ghi giá đã thành công —
cùng tinh thần `logDsmartPrice()`).

**2 route mới** (quyền xem = quyền thao tác giá hiện có `itSupportPriceWriteDsmart`/
`admin`, theo xác nhận người dùng — không tách quyền xem riêng):
- `GET /api/dsmart-price/apply-stats?from=&to=` — tổng hợp: thẻ số (tổng
  lượt/tổng dòng/dòng thành công/số người thực hiện), nhóm theo ngày
  (`byDay`) và theo người thực hiện (`byActor`).
- `GET /api/dsmart-price/apply-logs?from=&to=&actor=` — danh sách thô từng
  lượt Ghi, KHÔNG giới hạn số dòng trả về (phục vụ bảng chi tiết + Xuất Tất
  Cả). `from`/`to` là chuỗi ISO 8601 UTC do CLIENT tự tính từ mốc ngày địa
  phương đã chọn (đảm bảo đúng ranh giới ngày theo giờ trình duyệt người
  dùng, server chỉ so sánh chuỗi, không tự đoán múi giờ).

**UI mới** (`module-itsupport-dsmartprice-report.js`, tách riêng khỏi
`module-itsupport-dsmartprice.js` đã khá dài — cùng cụm lazy-load
`itsupport-price`): khối "📊 Báo Cáo Cài Đặt Giá" ở cuối tab, 6 nút chọn kỳ
(7 Ngày Qua/30 Ngày Qua/Quý = 90 ngày/6 Tháng = 182 ngày/1 Năm = 365 ngày/
Tuỳ Chọn — hiểu theo khuôn phổ biến "N ngày gần nhất tính tới hôm nay", không
phải "tháng dương lịch hiện tại", để luôn có dữ liệu ngay khi mở), khung chọn
Từ Ngày–Đến Ngày khi bấm "Tuỳ Chọn", 4 thẻ thống kê, 2 biểu đồ thanh ngang
CSS thuần (hệ thống CHƯA từng có thư viện vẽ biểu đồ nào — theo lựa chọn
người dùng, KHÔNG thêm dependency mới) theo ngày + theo người thực hiện, và
bảng chi tiết từng lượt Ghi có phân trang.

**Xuất Excel chọn số dòng/Tất Cả** — thêm vào CẢ bảng báo cáo mới LẪN 3 bảng
có sẵn trong cùng tab (đúng yêu cầu người dùng "ở phần lịch sử và ở phần
cài đặt giá ở trên"): "2b. Giá Đã Lên Lịch", "2. Quản Lý Giá Đã Hết Hạn",
"3. Lịch Sử Thao Tác" — mỗi bảng có 1 dropdown chọn 20/50/100 dòng hoặc
"Tất Cả" ngay cạnh nút "📊 Xuất Excel", xuất ĐÚNG dữ liệu đang lọc/xem trên
màn (không phải toàn bộ dữ liệu hệ thống), dùng lại route xuất Excel DÙNG
CHUNG `POST /api/admin/export-xlsx` (không viết route riêng).

**Test**: `tests/test-dsmart-price-apply-report.js` (8 kịch bản mới — ghi
log đúng cấu trúc khi Ghi thành công, gộp đúng 1 dòng log cho batch chia
nhiều lượt, lỗi ghi log KHÔNG làm hỏng response `/apply` chính, quyền xem,
tổng hợp đúng summary/byDay/byActor, lọc đúng from/to, không giới hạn số
dòng trả về) + mở rộng `tests/test-dsmart-price-ui.js` (10 kịch bản Playwright
thật cho dashboard + 3 nút Xuất Excel mới). Đã chạy lại toàn bộ test DSmart
liên quan (`test-dsmart-wholesale-price.js` 125, `test-dsmart-price-ui.js`
87, `test-dsmart-price-mode.js` 65, `test-dsmart-apply-batch-race.js` 10,
`test-upload-rate-limiter-apply-batch.js` 5, `test-dsmart-natural-key-matching.js`
30) — không hồi quy. CSP sweep sạch.

**⚠️ Lưu ý khi deploy — BẮT BUỘC chạy lại `schema.sql`**: đợt này thêm 1
bảng mới (`dbo.DsmartPriceApplyLogs`) — chạy lại `server/sql/schema.sql`
trên CSDL thật trước khi khởi động code mới (script tự bọc
`IF OBJECT_ID(...) IS NULL`, an toàn chạy lại nhiều lần). Không thêm biến
môi trường/`dependencies` npm mới.

## 6z. LỖI THẬT PRODUCTION TÁI DIỄN NHIỀU LẦN đã vá: Giá Bán Buôn `/apply` vẫn timeout dù đã tăng ngưỡng fan-out đồng thời (12/2026)

Sau mục 6n-6y, người dùng vẫn báo lỗi "Unexpected token '<'... is not valid
JSON" TÁI DIỄN nhiều lần trên `/apply` dù đã tăng `STORE_FANOUT_CONCURRENCY`
từ 5 lên 40 (1 lượt gộp đủ toàn bộ siêu thị thay vì 7 lượt tuần tự). Rà
soát sâu bằng log Nginx thật trên server (`/var/log/nginx/*.error.log`) xác
nhận đây là `upstream timed out (110: Connection timed out)` THẬT trên
`/apply` — tái diễn 6 lần trong 2 giờ — và "Nhật Ký Lỗi Hệ Thống" (bảng
`dbo.ErrorLogs`, ghi MỌI exception/crash) HOÀN TOÀN TRỐNG đúng lúc đó, xác
nhận KHÔNG phải lỗi crash/exception mà là xử lý chạy thật nhưng quá lâu.

**Nguyên nhân THẬT**: `getStorePool()` (`lib/dsmartSqlClient.js`) KHÔNG nhớ
gì về lần kết nối thất bại trước đó. Nếu 1 siêu thị chập chờn/chậm mạng,
MỖI DÒNG trong vòng lặp `/apply` (tuần tự, khoá theo cặp Mã Khách B2B/Mã
Sản Phẩm nên không song song được giữa các dòng) đều tự trả giá ĐỦ
`connectionTimeout=15000ms` thử kết nối lại đúng siêu thị đó — lặp lại hàng
trăm lần trong 1 lượt — dù các siêu thị khác vẫn hoàn toàn ổn (Promise.all
đợi ĐỦ cả lô xong mới qua dòng kế tiếp, không có gì "bù" được thời gian
chờ của 1 siêu thị chậm).

**Cách vá**:
- Thêm bộ nhớ đệm `storeFailureCooldown` ngay trong `fanOutToStores()` — 1
  siêu thị vừa lỗi KẾT NỐI (tách riêng khỏi lỗi nghiệp vụ như "chưa từng có
  dòng này" lúc Sửa/Xoá — lỗi nghiệp vụ KHÔNG đưa vào cooldown, vì siêu thị
  đó vẫn hoàn toàn kết nối tốt) thì BỎ QUA NGAY cho các dòng kế tiếp trong
  30 giây, không thử kết nối lại — tự xoá khỏi bộ nhớ đệm ngay khi có 1 lần
  kết nối thành công (phục hồi được là nhận lại ngay, không phải đợi hết
  30 giây). Hàng đợi tự động thử lại (`dsmartRetryStoreFanOutQueue`, mục
  6s) vẫn hoạt động bình thường — job nền gọi thẳng `getStorePool()` không
  qua `fanOutToStores()`, không bị ảnh hưởng bởi bộ nhớ đệm này.
- Giảm `DSMART_PRICE_APPLY_BATCH_SIZE` (số dòng/lượt gọi `/apply`, mục đã
  có từ trước — xem comment tại hằng số này) từ 200 xuống 50 dòng/lượt, có
  thêm biên an toàn thật sự dưới ngưỡng 300s của Nginx.

**Test**: `tests/test-dsmart-store-fanout.js` thêm 3 kịch bản cooldown
(dùng `Date.now()` giả lập trôi qua 31 giây, không `setTimeout` thật —
26/26 pass), `tests/test-dsmart-price-ui.js` cập nhật theo batch size mới
(87/87 pass), `tests/test-dsmart-wholesale-price.js` (125/125),
`tests/test-dsmart-natural-key-matching.js` (30/30) — không hồi quy. Agent
review độc lập xác nhận: cooldown KHÔNG lẫn lộn giữa lỗi kết nối/lỗi
nghiệp vụ (2 try/catch tách riêng), không caller nào phụ thuộc hành vi cũ
theo cách bị phá vỡ, `GET /connections/status`/"🔌 Kiểm Tra Kết Nối" (test
on-demand) hoàn toàn ĐỘC LẬP với bộ nhớ đệm này (không bị ảnh hưởng/không
làm ảnh hưởng).

**Lưu ý**: đây vẫn là bản vá giảm thiểu/tăng hiệu quả (mitigation), không
phải tái kiến trúc hẳn luồng fan-out. Log Nginx cùng thời điểm còn cho
thấy vài lỗi "connection reset"/timeout RẢI RÁC trên NHIỀU tính năng khác
hoàn toàn không liên quan (Thông Báo, Phê Duyệt, file tĩnh) — người dùng
xác nhận KHÔNG có thay đổi hạ tầng/mạng gần đây, nguyên nhân của phần này
CHƯA xác định được chắc chắn, cần theo dõi thêm nếu tái diễn.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`, không biến môi trường mới.

## 6aa. Giá Bán Buôn: thêm màn "📡 Hàng Đợi Tự Động Thử Lại" cho admin tự xem (12/2026)

Sau bản vá cooldown ở mục 6z, người dùng hỏi tiếp: "Đang ko ghi nhận khi up
file apply cho nhiều st mà môt vài st lỗi do mất mạng, job nền tự chạy bao
lâu?". Rà soát lại code xác nhận hệ thống VẪN GHI NHẬN ĐÚNG — bất kỳ siêu
thị nào lỗi lúc Áp Giá/Sửa/Xoá đều được `enqueueFailedStores()` ghi vào
bảng `dbo.DsmartStoreFanOutRetryQueue` (xem mục 6s), và job nền
`jobs/dsmartRetryStoreFanOutQueue.js` tự chạy ngay lúc khởi động server rồi
lặp lại MỖI 10 PHÚT (`server.js`) để tự thử lại — nhưng TRƯỚC ĐÂY không có
màn hình nào cho admin TỰ XEM hàng đợi này đang có gì, nên dù ghi nhận
đúng vẫn không có cách nào tự kiểm tra/tin tưởng được (đây là gap về khả
năng quan sát — observability — không phải lỗi ghi nhận).

**Đã thêm**: nút "📡 Hàng Đợi Tự Động Thử Lại (Admin)" ngay cạnh nút
"📡 Giám Sát Kết Nối (Admin)" ở "💰 Cài Đặt Giá Bán Buôn" (Hỗ Trợ IT) — bấm
mở ra bảng hiện NGUYÊN `dbo.DsmartStoreFanOutRetryQueue`: Siêu Thị, Hành
Động (✅ Áp Dụng/🗑️ Xoá), Mã Khách B2B, Mã Sản Phẩm, Đã Thử (số lần job
nền đã thử), Lỗi Gần Nhất, Lần Cuối Thử. Thu gọn mặc định, tự tải dữ liệu
LẦN ĐẦU mở khung (giống "📡 Giám Sát Kết Nối"), có nút "🔄 Làm Mới" cho các
lần xem lại sau. CHỈ XEM — không có nút Xoá/Thử Ngay ở đợt này, vì job nền
đã tự xử lý mỗi 10 phút, không cần người dùng can thiệp. Dòng tự biến mất
khỏi danh sách khi job nền thử lại thành công (do `removeById()` vốn đã có
từ trước, không đổi gì ở phần xử lý nền).

**Route mới**: `GET /api/dsmart-price/retry-queue` (CHỈ admin, cùng mức
nhạy cảm với `GET /store-connections`/`GET /connections/status` vì hé lộ
Mã Khách B2B/Mã Sản Phẩm đang chờ đồng bộ xuống từng siêu thị) — gọi thẳng
`retryQueueStore.listAll()` đã có sẵn, không đổi logic ghi nhận/thử lại gì
cả, chỉ thêm 1 đường đọc.

**Test**: `tests/test-dsmart-wholesale-price.js` thêm 3 kịch bản (403 cho
user không phải admin, trả đúng danh sách, lỗi CSDL trả 500 kèm thông báo
rõ — 128/128 pass); chạy lại toàn bộ `tests/test-dsmart-store-fanout.js`
(26/26), `tests/test-dsmart-natural-key-matching.js` (30/30),
`tests/test-dsmart-apply-batch-race.js` (10/10),
`tests/test-dsmart-price-apply-report.js` (8/8),
`tests/test-dsmart-price-mode.js` (65/65),
`tests/test-dsmart-price-notify-retry.js` (36/36),
`tests/test-dsmart-price-ui.js` (87/87) — không hồi quy. Đã lái Playwright
thật (mở tab, bấm nút, chờ bảng tải, kiểm tra đúng nội dung từng cột) xác
nhận màn hoạt động đúng với dữ liệu giả lập trước khi merge.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`, không biến môi trường mới.

## 6ab. LỖI THẬT PRODUCTION đã vá: mất quyền admin riêng khi được gán/gỡ 1 Nhóm Phân Quyền KHÔNG liên quan (12/2026)

Người dùng (tài khoản Quản trị, Đào Phan Anh) báo kèm ảnh chụp mobile:
"Mình add mình vào một cái nhóm nào khác lại mất quyền admin luôn... không
hiểu sao tự nhiên add mình vào một cái nhóm nào khác lại mất quyền admin
luôn" — vừa dùng tính năng "➕ Gán Vào Nhóm" (Nhân Sự → Phân Quyền → chọn
nhiều người → gán vào 1 Nhóm Phân Quyền, xem mục 10/2026 ở Hướng Dẫn) để
thêm mình vào nhóm "Văn phòng phẩm", ngay lập tức mất toàn bộ menu
admin-only.

**Nguyên nhân thật**: 3 hàm `savePermGroup()` (màn Sửa 1 Nhóm Phân Quyền —
khối "Thành Viên Nhóm"), `deletePermGroup()` (Xoá hẳn 1 Nhóm), và
`applyUserBulkGroupAction()` (`module-admin-permgroups.js`, nút "➕ Gán Vào
Nhóm"/"➖ Gỡ Khỏi Nhóm") đều tự `u.permOverrides = null` NGAY KHI tư cách
thành viên 1 nhóm bất kỳ của user đổi (được thêm vào HOẶC bị gỡ khỏi, kể cả
khi CẢ NHÓM bị xoá hẳn) — xoá sạch MỌI quyền CẤP RIÊNG (`permOverrides`,
VD `admin: true` cấp trực tiếp qua Cây Phân Quyền, không thông qua bất kỳ
Nhóm Phân Quyền nào) của user đó, dù nhóm đang thêm/bớt/xoá hoàn toàn
KHÔNG liên quan tới quyền bị mất. Riêng `applyUserBulkGroupAction()` còn
có thêm 1 lỗi thứ 2: dù KHÔNG tự reset `permOverrides`, hàm tính quyền
hiệu lực (`u.perms`) CHỈ gọi `mergeGroupsBasePerms()` (gộp quyền nền của
các Nhóm), KHÔNG gọi tiếp `mergePerms()` để áp `permOverrides` lên trên —
nghĩa là quyền riêng dù còn tồn tại trong dữ liệu vẫn KHÔNG được tính vào
quyền hiệu lực thật sự dùng để kiểm tra quyền.

Về bản chất, `permOverrides` là dữ liệu TUYỆT ĐỐI — `diffPerms()` (lúc
Lưu) chỉ ghi vào đó ĐÚNG những quyền admin THỰC SỰ tuỳ chỉnh khác quyền
nền tại thời điểm lưu, còn `mergePerms()` (lúc tính quyền hiệu lực) LUÔN
cho giá trị trong `permOverrides` THẮNG bất kể quyền nền của Nhóm là gì —
nên KHÔNG có lý do kỹ thuật nào cần reset `permOverrides` chỉ vì tập Nhóm
của user vừa đổi.

**Cách vá**: bỏ hẳn cả 3 chỗ tự `u.permOverrides = null`, giữ nguyên dữ
liệu này qua mọi lần đổi tập Nhóm; sửa `applyUserBulkGroupAction()` dùng
đúng công thức `mergePerms(mergeGroupsBasePerms(...), u.permOverrides)`
(khớp đúng công thức `savePermGroup()`/`deletePermGroup()` đã dùng từ
trước).

**Test**: thêm 3 kịch bản Playwright mới vào
`tests/test-admin-users-permgroups.js` (mục (x1)(x2)(x3)) — dựng lại
ĐÚNG 1 user có `permOverrides: {admin: true}` không qua Nhóm nào, rồi lần
lượt: (x1) thêm vào 1 Nhóm khác qua màn Sửa Nhóm, (x2) gán hàng loạt qua
"➕ Gán Vào Nhóm", (x3) xoá hẳn 1 Nhóm user đang là thành viên — cả 3 đều
xác nhận `permOverrides.admin`/`perms.admin` hiệu lực VẪN giữ nguyên
`true` sau khi lưu (trước khi vá, cả 3 kịch bản sẽ fail vì bị null hoá).
180/180 `test-admin-users-permgroups.js` pass (không hồi quy các mục (w)
tối ưu patch hàng loạt đã có từ trước) + chạy lại toàn bộ test phân quyền
liên quan khác (`test-perm-matrix-group-membership.js`,
`test-perm-matrix-client.js`, `test-permgroup-jobtitle-match.js`,
`test-permoverrides-moduleaccess-freeze.js`,
`test-permoverrides-moduleaccess-groupgrant-not-shadowed.js`,
`test-merge-groups-moduleaccess-abstain.js`,
`test-diffperms-legacy-migration-freeze.js`) — không lỗi.

**Lưu ý cho admin hệ thống**: nếu có tài khoản nào khác từng bị mất quyền
riêng (không chỉ admin — BẤT KỲ quyền cấp riêng nào) theo đúng cách này
TRƯỚC KHI bản vá này được deploy, dữ liệu `permOverrides` của người đó đã
bị ghi `null` thật trên CSDL (không tự phục hồi được — bản vá chỉ ngăn lỗi
xảy ra THÊM, không tự suy luận lại quyền cũ đã mất). Cần cấp lại tay qua
Cây Phân Quyền cho đúng người bị ảnh hưởng sau khi deploy.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`, không biến môi trường mới.

## 6ac. LỖI THẬT PRODUCTION TÁI DIỄN LẦN 3 đã vá: Giá Bán Buôn `/apply` vẫn timeout dù file CHỈ 12-88 dòng (12/2026)

Sau mục 6z (v31.93), người dùng báo lại ĐÚNG lỗi "Unexpected token '<'...
is not valid JSON" — lần này kèm ảnh chụp cho thấy file CHỈ 12-88 dòng
cũng lỗi, không cần tới hàng trăm/ngàn dòng như các lần trước. Rà soát
log thật trên server (đúng quy trình: `pm2 list`/`pm2 describe` xác nhận
không phải crash-loop OOM — lần OOM thật gần nhất là 4/11/2026, không
khớp thời điểm báo lỗi; `dmesg` không có gì mới; `grep` log truy cập
Nginx theo đúng khung giờ lỗi tìm ra bằng chứng quyết định) xác nhận: **7
trên 10 lượt gọi `POST /api/dsmart-price/apply` trong 1 buổi sáng trả về
HTTP 504 (Gateway Timeout) THẬT** từ Nginx, xen kẽ với vài lượt 200 thành
công — không phải crash, không phải OOM, không phải lỗi nghiệp vụ (file
mẫu).

**Nguyên nhân thật**: `storeFailureCooldown` ở `fanOutToStores()`
(`lib/dsmartSqlClient.js`) — cơ chế "bỏ qua nhanh 1 siêu thị vừa lỗi" vá ở
mục 6z — CHỈ áp dụng khi `getStorePool()` (bước KẾT NỐI) thất bại. Nếu 1
siêu thị kết nối (TCP) THÀNH CÔNG nhưng câu lệnh GHI CSPRICE thật sự tại
đó bị TREO (lock contention/blocking session phía CSDL siêu thị, hoàn
toàn ngoài tầm kiểm soát ứng dụng này) tới hết `requestTimeout=15000ms`,
driver `mssql`/`tedious` ném lỗi mã `ETIMEOUT` — lỗi này rơi vào đúng
nhánh "lỗi nghiệp vụ" (cố ý KHÔNG cooldown, để không chặn oan siêu thị
vẫn kết nối tốt chỉ vì 1 dòng lỗi dữ liệu). Hậu quả: MỖI DÒNG kế tiếp
trong vòng lặp `/apply` lại tự trả giá ĐỦ 15 giây cho ĐÚNG siêu thị đang
treo — 1 file chỉ 20+ dòng (20×15s = 300s) đã đủ vượt ngưỡng
`proxy_read_timeout` 300s của Nginx, dù không hề có dòng nào "khổng lồ"
và các siêu thị khác vẫn hoàn toàn bình thường.

**Cách vá**: coi lỗi mã `ETIMEOUT` (treo quá `requestTimeout`) là MỘT
DẠNG "siêu thị tạm không khả dụng" GIỐNG HỆT lỗi kết nối — áp cooldown
30 giây NGAY khi gặp, để các dòng kế tiếp cùng lượt bỏ qua nhanh thay vì
trả giá 15 giây lặp lại. Phải vá thêm 1 lớp nữa: `DsmartSqlError` (lớp
bọc lỗi driver gốc thành thông điệp tiếng Việt dễ hiểu cho đội IT, dùng
xuyên suốt các hàm ghi/sửa/xoá CSPRICE per-siêu-thị) TRƯỚC ĐÂY làm MẤT
`err.code` gốc khi bọc — nếu không vá thêm bước này, `fanOutToStores()`
sẽ không bao giờ thấy được mã `ETIMEOUT` thật (luôn nhận lỗi đã bọc,
không còn mã gốc) nên bản vá cooldown phía trên vô tác dụng trong thực
tế. Lỗi nghiệp vụ khác (duplicate key, "chưa từng có dòng này"...) không
mang mã `ETIMEOUT`, không bị ảnh hưởng — giữ nguyên hành vi cũ.

**Test**: thêm 2 kịch bản vào `tests/test-dsmart-store-fanout.js` — mô
phỏng ĐÚNG mã lỗi thật `ETIMEOUT` (không phải lỗi giả) khi siêu thị kết
nối tốt nhưng câu lệnh ghi bị treo, xác nhận dòng kế tiếp cùng lượt được
cooldown ngay thay vì trả giá 15s lần nữa (28/28 pass, tăng từ 27) + hồi
quy toàn bộ test DSmart liên quan khác, không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`, không biến môi trường mới.

## 6ad. LỖI THẬT PRODUCTION đã vá: "Nhật Ký Lỗi Hệ Thống" chưa từng ghi được dòng nào từ lúc ra mắt (12/2026)

Người dùng xác nhận rõ ràng: "Nhật ký hệ thống [...] chưa bao giờ có log
nào ở đây", dù hệ thống chạy production nhiều tuần liên tục và chắc chắn
có lỗi thật xảy ra trong thời gian đó. Diễn dãy chẩn đoán trực tiếp trên
server thật để loại trừ từng khả năng: chạy lại `sqlcmd -i sql/schema.sql`
(bảng `dbo.ErrorLogs` đã tồn tại đúng cấu trúc — không phải nguyên nhân);
so khớp byte-for-byte `db.js`/`lib/errorLogStore.js` thực tế đang chạy
trên server với repo (khớp 100% — không phải do deploy thiếu đồng bộ);
kiểm tra quyền (route dùng đúng `req.user.admin`, không phải lỗi 403).
Cuối cùng lộ ra qua `pm2 logs`, đúng lúc người dùng tự bấm vào màn "Nhật
Ký Lỗi Hệ Thống": **"GET /api/error-log lỗi: getPool is not a function"**.

**Nguyên nhân thật**: lỗi *circular require()* trong Node.js, có từ lúc
tính năng ra đời (10/2026), xảy ra ở MỌI lần khởi động server, không phân
biệt deploy cẩn thận hay không. `db.js` (server root) gọi `console.warn()`
ở TOP-LEVEL module (2 cảnh báo `DB_ENCRYPT` chưa bật/`LOG_ENCRYPTION_KEY`
chưa đặt — cả 2 biến này thường KHÔNG được đặt, nên cảnh báo này chạy
hầu như MỖI LẦN server khởi động) — cảnh báo này chạy ngay lúc `db.js`
được `require()` LẦN ĐẦU, cực sớm trong chuỗi khởi động (hầu như trước cả
`routes/`). `installErrorLogCapture()` (cài RẤT SỚM trong `server.js`,
ngay sau `dotenv.config()`) bọc `console.warn()`/`console.error()` toàn
cục để tự ghi thêm vào `dbo.ErrorLogs` — bên trong, nó LƯỜI
`require('./errorLogStore')` (chỉ lúc thật sự cần ghi, không ở top-level).
Vì `db.js` hầu như luôn là module ĐẦU TIÊN trong toàn ứng dụng gọi tới
`console.warn()` đã bị bọc, chuỗi require tự quay vòng (circular) NGAY
TRONG LÚC `db.js` đang chạy dở:

```
db.js (đang chạy dở, CHƯA xong) --console.warn() đã bị bọc-->
  captureErrorLog() --require('./errorLogStore')-->
    errorLogStore.js --require('../db')--> (quay lại ĐÚNG db.js đang chạy dở này!)
```

Vì dòng gán `module.exports = { sql, getPool }` của `db.js` TRƯỚC ĐÂY
nằm SAU 2 dòng `console.warn()` nói trên, tại đúng thời điểm bị quay
vòng, Node.js trả về `module.exports` CỦA `db.js` ĐÚNG NHƯ NÓ ĐANG LÀ LÚC
ĐÓ — vẫn là object rỗng `{}` mặc định, vì dòng gán thật sự chưa kịp chạy
tới. `lib/errorLogStore.js` TRƯỚC ĐÂY destructure
`const { getPool, sql } = require('../db')` ở TOP-LEVEL module (chỉ chạy
ĐÚNG 1 LẦN, lúc module được nạp lần đầu) — nên nó vĩnh viễn "chụp ảnh"
`getPool = undefined` trong biến hằng (`const`) của chính nó, dù ngay sau
đó `db.js` VẪN tiếp tục chạy và gán lại `module.exports` đúng — đã quá
muộn, `errorLogStore.js` không bao giờ đọc lại giá trị mới. Hậu quả: MỌI
lần gọi các hàm của `errorLogStore.js` (`insertErrorLog`,
`getRecentErrorLogs`, `getDailyErrorCounts`, `clearAllErrorLogs`,
`pruneOldErrorLogs`) sau đó đều ném `TypeError: getPool is not a
function`. Lỗi này bị `captureErrorLog()` tự `.catch(() => {})` nuốt im
lặng ở lớp ghi log tự động (console.error/warn vẫn in ra bình thường,
không ai để ý thấy thiếu), chỉ lộ ra thành lỗi 500 thật cho người dùng
khi họ tự mở màn "Nhật Ký Lỗi Hệ Thống" (route `GET /api/error-log` gọi
trực tiếp `getRecentErrorLogs()`, không có `.catch()` nuốt lỗi như lớp
ghi log tự động).

**Cách vá (2 lớp, cả 2 đều áp dụng — phòng thủ kép)**:
1. `db.js`: dời dòng `module.exports = { sql, getPool }` lên nằm TRƯỚC
   cả 2 `console.warn()` (DB_ENCRYPT/LOG_ENCRYPTION_KEY) — đảm bảo bất kỳ
   `require('../db')` nào lồng vào giữa lúc `db.js` đang chạy dở (dù do
   module nào gây ra, không chỉ `errorLogStore.js`) đều luôn thấy đủ
   `{sql, getPool}` thật, không còn phụ thuộc thứ tự console.warn() nào
   chạy trước/sau.
2. `lib/errorLogStore.js`: đổi `require('../db')` từ destructure
   TOP-LEVEL (chạy 1 lần, có thể bị "chụp ảnh" giá trị cũ) sang LƯỜI —
   gọi lại `const { getPool, sql } = require('../db')` NGAY BÊN TRONG
   từng hàm (`insertErrorLog`/`getRecentErrorLogs`/`getDailyErrorCounts`/
   `clearAllErrorLogs`/`pruneOldErrorLogs`) mỗi lần hàm đó được gọi —
   phòng thủ thêm (defense-in-depth): dù thứ tự trong `db.js` có vô tình
   bị đảo lại trong tương lai, `require('../db')` gọi LẠI mỗi lần vẫn
   luôn lấy đúng `module.exports` MỚI NHẤT (lúc đó `db.js` chắc chắn đã
   chạy xong từ lâu, Node cache module sau khi require() lần đầu hoàn
   tất).

**Lưu ý quan trọng khi báo cho người dùng sau khi deploy**: dữ liệu LỊCH
SỬ (các lỗi thật đã xảy ra TRƯỚC khi vá bản này, suốt từ 10/2026 tới
nay) KHÔNG thể khôi phục lại được — chưa từng ghi được vào
`dbo.ErrorLogs` nên không có gì để lấy lại hồi tố. Từ SAU khi deploy bản
vá này, "Nhật Ký Lỗi Hệ Thống" mới bắt đầu ghi nhận đúng các lỗi thật
xảy ra kể từ thời điểm đó trở đi — khuyên người dùng kiểm tra lại bằng
`GET /api/error-log?limit=5` (phải trả `{"items":[...]}`, không còn lỗi
500) sau khi deploy.

**Test**: file mới `tests/test-db-circular-require.js` (3/3 kịch bản) —
1 kịch bản ĐỘNG tái tạo đúng chuỗi `require()` THẬT (không stub
`errorLogStore.js` như `tests/test-error-log-capture.js` cũ đã làm — đây
chính xác là lý do bug này lọt lưới test cũ suốt từ 10/2026, vì stub đó
bỏ qua hoàn toàn chuỗi `require('../db')` thật), mock riêng
`sql.ConnectionPool.prototype.connect` để không cần SQL Server thật
trong sandbox + 2 kịch bản TĨNH đọc trực tiếp mã nguồn, chặn ai đó vô
tình đảo lại 1 trong 2 lớp vá trên trong tương lai. Đã xác nhận: tạm
`git stash` lùi cả 2 file vá (`db.js`+`lib/errorLogStore.js`) về bản gốc
→ test FAIL ĐÚNG với thông báo "getPool is not a function" (y hệt triệu
chứng thật trên production) → khôi phục lại bản vá → test PASS — chứng
minh test này thật sự có khả năng bắt được đúng lớp bug đã xảy ra, không
phải test "giả vờ pass". Hồi quy toàn bộ test liên quan khác đã chạm
`db.js`/`errorLogStore.js` (`test-error-log-capture.js` 7/7,
`test-system-health-audit.js` 9/9,
`test-operation-workitem-sourceid-schema.js` 5/5,
`test-audit-round2-vbt-hd-gp-tt-tl.js` 44/44) + chạy lại TOÀN BỘ bộ test
server (948 file) để xác nhận không phát sinh regression nào ngoài
phạm vi sửa (thay đổi chỉ sắp xếp lại thứ tự 1 dòng trong `db.js` +
đổi cách `require()` 1 module dùng chung — có khả năng ảnh hưởng rộng
nếu sai, nên cần hồi quy diện rộng thay vì chỉ test hẹp).

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`, không thêm biến môi trường/`dependencies` mới.

## 6ae. LỖI THẬT PRODUCTION đã vá: Giá Bán Buôn `/apply` lỗi khi chọn "Tất Cả" siêu thị + bổ sung báo cáo lượt-siêu-thị (12/2026)

Người dùng báo kèm ảnh chụp: "Giá bán buôn chạy cho 1 st và 2 st thì đều
ok, nhưng khi chọn all st thì mớ xảy ra lỗi" — ảnh cho thấy đúng lỗi
"Unexpected token '<', '<html'... is not valid JSON (đã ghi xong 0/906
dòng trước đó, dừng ở lượt 1/19)" — y hệt triệu chứng Nginx timeout đã
gặp nhiều lần trước (mục 6ac), nhưng lần này KHÔNG CẦN tới nhiều lượt —
thất bại NGAY Ở LƯỢT ĐẦU TIÊN dù mỗi lượt chỉ 50 dòng (đã an toàn khi
chọn vài siêu thị cụ thể trước đó). Người dùng cũng chỉ thẳng ra 1 gap
khác: "trong bc, ghi nhận bạn ko đưa ra thông tin thành công bao nhiêu
st trên sl bao nhiêu st cài" — báo cáo "📊 Báo Cáo Cài Đặt Giá" chỉ có số
DÒNG thành công, không cho biết mỗi lượt Ghi đã ghi nhận được xuống bao
nhiêu/bao nhiêu SIÊU THỊ.

**Nguyên nhân thật (lỗi "Tất Cả")**: `fanOutToStores()`
(`lib/dsmartSqlClient.js`) — cơ chế cooldown "bỏ qua nhanh 1 siêu thị vừa
lỗi" (vá ở mục 6z/6ac) — CHỈ áp dụng khi `operation()` (câu lệnh ghi
CSPRICE tại siêu thị đó) THẤT BẠI (lỗi kết nối hoặc mã `ETIMEOUT`). Nếu 1
siêu thị LUÔN THÀNH CÔNG nhưng câu lệnh ghi cứ mất GẦN HẾT
`requestTimeout=15000ms` MỖI LẦN (mạng/VPN tới siêu thị đó chậm thật sự,
KHÔNG đủ chậm để driver `mssql`/`tedious` ném lỗi `ETIMEOUT`), siêu thị
này KHÔNG BAO GIỜ bị cooldown — chọn riêng 1-2 siêu thị cụ thể (không
trúng đúng siêu thị chậm này) thì nhanh/ổn như bình thường, nhưng chọn
"Tất Cả" THÌ CHẮC CHẮN LUÔN bao gồm siêu thị chậm đó (vì nó vẫn đang
Enabled=1), khiến MỖI DÒNG trong lượt lại phải trả giá gần 15s cho đúng
siêu thị này — 50 dòng/lượt × ~14s đã đủ vượt xa ngưỡng 300s của Nginx
ngay ở lượt ĐẦU TIÊN, khớp đúng báo cáo (0/906 dòng, dừng ở lượt 1/19).

**Cách vá**: đo luôn THỜI GIAN `operation()` THÀNH CÔNG mất bao lâu — nếu
vượt `STORE_SLOW_THRESHOLD_MS` (8000ms, hơn nửa `requestTimeout`, đủ bất
thường để coi là "chậm nguy hiểm" nhưng vẫn còn room tránh bắt nhầm 1 lần
chậm bình thường do tải cao nhất thời) thì áp CÙNG cơ chế cooldown như lỗi
thật — dòng ĐANG XỬ LÝ vẫn ghi THẬT thành công (không mất dữ liệu dù
chậm), chỉ các dòng KẾ TIẾP trong cùng lượt/cùng cửa sổ cooldown (30s) bị
bỏ qua nhanh thay vì trả giá ~14s lặp lại — các dòng bị bỏ qua này tự ghi
bù sau qua hàng đợi tự động thử lại đã có sẵn (`retryQueueStore.
enqueueFailedStores()`, xem mục 6aa "📡 Hàng Đợi Tự Động Thử Lại").

**Báo cáo lượt-siêu-thị (gap thứ 2 người dùng chỉ ra)**: thêm
`storeAttemptCount`/`storeSuccessCount` — cộng dồn theo LƯỢT-SIÊU-THỊ
(KHÁC hẳn `totalRows`/`successCount` đếm theo DÒNG giá: VD 10 dòng × 34
siêu thị = 340 lượt-siêu-thị thử, có thể chỉ 320 thành công dù cả 10
dòng vẫn tính "thành công" ở DSmart16 Trung Tâm) — vào Payload JSON của
`dbo.DsmartPriceApplyLogs` (schema-less, không cần đổi `schema.sql`).
"📊 Báo Cáo Cài Đặt Giá" (Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn") giờ hiện
thêm:
- 1 thẻ số **"Lượt Ghi Xuống Siêu Thị"** (chỉ hiện khi kỳ đang xem có dữ
  liệu loại này — tránh "0/0" gây hiểu nhầm) — màu cam nếu có lượt chưa
  thành công, xanh lá nếu đủ 100%.
- 1 cột **"Siêu Thị"** mới trong bảng "Chi Tiết Từng Lượt Ghi" (và trong
  Xuất Excel) — hiện `X/Y` cho ĐÚNG lượt Ghi đó; items cũ (ghi TRƯỚC đợt
  vá này, không có field) hiện "—" thay vì "0/0" (tránh hiểu nhầm "0
  siêu thị nào nhận được" trong khi thực ra chỉ là KHÔNG CÓ DỮ LIỆU).
- Dòng giá LÊN LỊCH (chưa áp dụng ngay, "2b. Giá Đã Lên Lịch") KHÔNG tính
  vào `storeAttemptCount` — đúng ngữ nghĩa (chưa thật sự fan-out xuống
  siêu thị nào).

**Lưu ý trả lời thêm cho người dùng (không phải lỗi, chỉ giải thích rõ cơ
chế đang có sẵn)**: 1 dòng giá fan-out xuống 1 siêu thị bị lỗi/bị bỏ qua
do cooldown KHÔNG bị mất — nó đã TỰ VÀO hàng đợi tự động thử lại
(`retryQueueStore.enqueueFailedStores()`, job nền tự chạy lại mỗi 10
phút, xem màn "📡 Hàng Đợi Tự Động Thử Lại" đã có từ mục 6aa) cho tới khi
ghi thành công. Cũng nhân dịp này trả lời câu hỏi liên quan của người
dùng: khi Áp Giá CHỈ cho 1 vài siêu thị cụ thể (không phải "Tất Cả"),
phạm vi siêu thị đó được ĐÓNG BĂNG lại trên dòng giá (`targetStoreIds`)
— Sửa/Xoá SAU NÀY (kể cả Tự Động Xoá Khi Hết Hạn) đều tái dùng ĐÚNG danh
sách đã chọn lúc Thêm, KHÔNG bao giờ tự ý mở rộng ra "Tất Cả" siêu thị
đang bật — xem lỗi thật đã vá TRƯỚC ĐÂY riêng cho job Tự Động Xoá (tìm
"targetStoreIds" trong `jobs/dsmartAutoDeleteExpiredPrices.js`).

**Test**: `tests/test-dsmart-store-fanout.js` (32/32, +4 kịch bản mới —
dùng ĐỘ TRỄ THẬT qua `setTimeout` thay vì mock `Date.now()`, đáng tin cậy
hơn khi Promise.all chạy đồng thời nhiều siêu thị khác trong cùng lượt)
+ `tests/test-dsmart-price-apply-report.js` (19/19, +5 kịch bản cộng dồn
storeAttemptCount/storeSuccessCount qua nhiều batch + items cũ thiếu
field không gây NaN). Hồi quy toàn bộ test DSmart liên quan khác
(`test-dsmart-wholesale-price.js` 128/128, `test-dsmart-price-ui.js`
87/87, `test-dsmart-natural-key-matching.js` 30/30 + 6 file DSmart khác),
không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql` (Payload JSON schema-less, đủ thêm field mới ngay), không
thêm biến môi trường/`dependencies` mới.

## 6af. SỬA lại đúng cột "Siêu Thị" ở Báo Cáo Cài Đặt Giá — đếm theo SỐ SIÊU THỊ, không phải số dòng (12/2026)

Ngay sau khi mục 6ae (v31.98) merge, người dùng xem demo cột "Siêu Thị"
mới và chỉ ra NGAY: "Này sai nhé này phải là số lượng st/trên tổng số st
cài đặt ko phải số dòng. Ví dụ tôi cài cho 35 siêu thị mà done hết sẽ là
35/35 nếu chỉ được 30 thì sẽ là 30/35" — kèm ảnh cho thấy cột hiện
"29104/29104", "170/170", "24786/29308" — số QUÁ LỚN so với số siêu thị
thật đang cấu hình.

**Lỗi thật**: bản 6ae đếm theo "LƯỢT-SIÊU-THỊ" = SỐ DÒNG × SỐ SIÊU THỊ
(VD lượt Ghi 856 dòng, mỗi dòng fan-out xuống 34 siêu thị -> cộng dồn
856×34=29104), hoàn toàn SAI đơn vị đếm so với ý người dùng muốn thấy
(đếm theo SỐ SIÊU THỊ RIÊNG BIỆT), dù tên cột/thẻ vẫn ghi đúng là
"Siêu Thị".

**Cách vá**: đổi hẳn cách tính trong `routes/dsmartWholesalePrice.js`:
- `tallyStoreSets(results, seenIds, failedIds)` thay cho hàm cũ
  `tallyStoreResults()` — gom `storeResults[]` của mọi dòng vào 2 `Set`
  theo `storeId` (KHÔNG đếm theo số lần xuất hiện) — `seenIds` = mọi
  siêu thị đã nhắm tới, `failedIds` = siêu thị có ÍT NHẤT 1 lần lỗi
  trong cả lượt.
- `storeTotalCount = seenIds.size` (số siêu thị RIÊNG BIỆT), `storeDoneCount
  = seenIds.size - failedIds.size` (số siêu thị KHÔNG có lần lỗi nào —
  đã nhận ĐỦ mọi dòng của lượt này). 1 siêu thị lỗi dù chỉ 1/1000 dòng
  trong cả lượt lớn vẫn tính "chưa xong" cho TOÀN lượt — đúng ý nghĩa
  "còn việc dở dang, chưa xong hẳn", không phải "đã xong 999/1000 dòng
  nên tạm coi là xong".
- `touchApplyBatchAccumulator()` đổi 2 field đếm cũ (`storeAttemptCount`/
  `storeSuccessCount`, kiểu số) thành 2 `Set` (`storeSeenIds`/
  `storeFailedIds`) — khi client tự chia nhiều lượt gọi `/apply` con
  (cùng `applyBatchId`), MỖI lượt con hợp (union) tiếp vào 2 Set này, 1
  siêu thị xuất hiện ở NHIỀU lượt con khác nhau vẫn chỉ tính ĐÚNG 1 lần.
- Siêu thị "chưa xong" KHÔNG bị mất dữ liệu — đã tự vào hàng đợi tự động
  thử lại (`retryQueueStore.enqueueFailedStores()`, xem mục 6aa "📡 Hàng
  Đợi Tự Động Thử Lại"), job nền tự chạy lại cho tới khi xong, không cần
  thao tác gì thêm. Số liệu trong Báo Cáo là ẢNH CHỤP tại THỜI ĐIỂM Ghi
  (không tự cập nhật lại sau khi job nền thử lại thành công) — muốn xem
  trạng thái MỚI NHẤT của các siêu thị còn dở dang, xem màn "📡 Hàng Đợi
  Tự Động Thử Lại" (cập nhật liên tục theo thời gian thực).
- Đổi tên thẻ "Lượt Ghi Xuống Siêu Thị" (ý nghĩa sai) thành "Siêu Thị Đã
  Ghi Nhận Đủ" (đúng ý nghĩa mới) + đổi nhãn cột Excel "Siêu Thị (Thành
  Công/Tổng)" thành "Siêu Thị (Đã Xong/Tổng)".

**Test**: viết lại hoàn toàn các kịch bản liên quan trong
`tests/test-dsmart-price-apply-report.js` (15/15) — quan trọng nhất là
kịch bản mô phỏng ĐÚNG tình huống người dùng nêu (3 dòng CÙNG fan-out
xuống 35 siêu thị cố định, 1 siêu thị luôn lỗi ở mọi dòng -> phải ra
đúng "34/35", TUYỆT ĐỐI KHÔNG được nhân lên thành "102/105" hay tương
tự) + kịch bản 1 siêu thị xuất hiện ở nhiều lượt gọi `/apply` con không
bị đếm trùng + kịch bản 1 siêu thị lỗi ở lượt con đầu nhưng thành công
ở lượt con sau vẫn tính "chưa xong" cho cả lượt lớn (có ít nhất 1 lần
lỗi là đủ). Hồi quy `test-dsmart-wholesale-price.js` (128/128) +
`test-dsmart-price-ui.js` (87/87), không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql` (Payload JSON schema-less), không thêm biến môi trường/
`dependencies` mới. Lưu ý: dữ liệu `storeAttemptCount`/`storeSuccessCount`
(đúng tên field cũ, sai ý nghĩa) nếu đã lỡ ghi trong khoảng thời gian rất
ngắn chạy bản 6ae trước khi kịp vá tiếp bản này sẽ hiện "—" (không có
`storeTotalCount`) ở các lượt Ghi đó thay vì số sai — không tự động quy
đổi lại, chấp nhận được vì khoảng thời gian đó rất ngắn.

## 6ag. Chế độ "🌐 Theo API": đọc `results[]` mới của đối tác để hiện đúng cột "Siêu Thị" + an toàn hơn cho hàng đợi tự động thử lại (12/2026)

Từ lúc ra mắt chế độ "🌐 Theo API" (mục 6w), cột "Siêu Thị" ở "📊 Báo Cáo
Cài Đặt Giá" LUÔN hiện "—" khi dùng chế độ này — vì API đối tác lúc đó
CHƯA trả breakdown theo từng siêu thị, hệ thống chỉ biết "cả dòng giá
thành công hay không", không biết ĐÚNG siêu thị nào đã nhận được giá.
Đây là hạn chế đã CHẤP NHẬN TẠM THỜI lúc đó (ghi rõ ở mục 6w).

Nay đối tác (đội DSmart) đã cập nhật API, bổ sung field `results` (mảng
chi tiết từng nơi — LUÔN có "HO" + đúng các siêu thị đã gửi trong phạm
vi) ở cả 2 endpoint `/wholesale-price/apply` và `/wholesale-price/delete`
— người dùng yêu cầu khớp field `storeCode`/`storeName` đối tác trả về
vào ĐÚNG mã siêu thị đã khai báo trong hệ thống ("để mình có thể match
vào cái mã mình đã khai báo rồi để biết siêu thị nào").

**Thay đổi**:
- `lib/dsmartPriceExternalApiClient.js` — đọc đúng `results[]` mới: HO
  (DSmart16 Trung Tâm) THÀNH CÔNG thì coi cả dòng giá là thành công (dù
  response tổng `ok:false` — tài liệu đối tác nêu rõ "ghi KHÔNG phải
  tất cả-hoặc-không-gì", mỗi vị trí ghi/xoá ĐỘC LẬP), chỉ báo lỗi thật
  khi HO chính nó lỗi (hoặc đối tác chưa trả `results` — hành vi cũ,
  coi cả dòng lỗi).
- `lib/dsmartSqlClient.js` — hàm mới `mapApiStoreResults()` đổi
  `results[]` thô của đối tác sang ĐÚNG khuôn `storeResults` dùng chung
  toàn hệ thống (khớp `storeCode` với danh mục "🏬 Kết Nối Siêu Thị" đã
  khai báo) — cột "Siêu Thị" ở Báo Cáo từ nay hiện ĐÚNG số liệu ở cả 2
  chế độ, không còn "—" ở chế độ API (MIỄN đối tác đã deploy bản API có
  `results`, nếu chưa thì vẫn tự rơi về "—" an toàn như cũ, không lỗi).
  Siêu thị đối tác trả về mà KHÔNG khớp được mã nào đã khai báo (lệch
  danh mục, 2 bên chưa đối chiếu đủ) vẫn giữ nguyên trong báo cáo (không
  mất dữ liệu), chỉ không đếm được vào đúng 1 siêu thị cụ thể.
- `retryStoreFanOut()` (hàng đợi tự động thử lại, "📡 Hàng Đợi Tự Động
  Thử Lại", mục 6aa) — ở chế độ "🌐 Theo API", từ nay KHÔNG còn mở kết
  nối SQL trực tiếp xuống siêu thị để thử lại nữa (trước đây vẫn mở, dù
  đang dùng chế độ API) — gọi lại ĐÚNG API đối tác, giới hạn đúng 1 siêu
  thị đang thử lại, đọc đúng kết quả của riêng siêu thị đó. Đây là bước
  an toàn người dùng đã nói trước ("sau này vì an toàn mình sẽ chặn kết
  nối sql trực tiếp") — hàng đợi tự động không được âm thầm lách qua
  kết nối SQL trực tiếp khi hệ thống đã chuyển hẳn sang dùng API.

**Lỗi phát hiện qua agent review độc lập, đã vá trước khi merge**: siêu
thị đối tác trả về mà KHÔNG khớp được mã nào đã khai báo nhận
`storeId="UNMAPPED:<storeCode>"` (CHUỖI, xem ngay trên) — nếu đúng siêu
thị đó cũng bị lỗi ghi/xoá (`ok:false`), trước đây `enqueueFailedStores()`
(`lib/dsmartStoreFanOutRetryStore.js`) vẫn cố đưa vào hàng đợi tự động
thử lại, khiến `enqueue()` ném lỗi (cột `StoreId` của
`dbo.DsmartStoreFanOutRetryQueue` là `BigInt`, không nhận chuỗi) — lỗi đó
bị try/catch nuốt im lặng (chỉ ghi `console.error`), nên siêu thị lệch
danh mục đó VĨNH VIỄN không được thử lại mà không ai biết. Đã vá: lọc bỏ
ĐÚNG entry có `storeId` không phải số TRƯỚC khi gọi `enqueue()`, kèm
cảnh báo console rõ nguyên nhân (lệch danh mục — cần đối chiếu lại với
đối tác) — entry hợp lệ khác CÙNG lượt vẫn enqueue bình thường, không bị
ảnh hưởng.

**Test**: viết thêm trong `tests/test-dsmart-price-mode.js` (80/80) —
`callExternalApi()`/`applyPriceViaApi()`/`deletePriceViaApi()` với HO
thành công nhưng 1 siêu thị lỗi (không ném lỗi, vẫn trả `results[]` đầy
đủ) và HO chính nó lỗi (vẫn ném lỗi dù có `results[]`); `mapApiStoreResults()`
bỏ đúng "HO", khớp đúng `storeCode`→`storeId` theo danh mục, giữ nguyên
siêu thị lạ chưa khai báo; `retryStoreFanOut()` ở chế độ API gọi đúng
API đối tác (không mở SQL), đọc đúng kết quả của ĐÚNG siêu thị đang thử
lại (không suy luận từ `ok` tổng), xử lý đúng cả 2 dạng payload APPLY
(phẳng)/DELETE (`dsmartKey` lồng nhau). Hồi quy toàn bộ 11 file test
DSmart liên quan khác, không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`, không thêm biến môi trường/`dependencies` mới. Tính năng
này CHỈ có tác dụng SAU KHI đối tác đã deploy bản API thật có field
`results` (theo tài liệu "Tài Liệu API: Giá Bán Buôn DSmart" đối tác
gửi lại, bản 23/11/2026, có `storeName` từ bản 12.1) — nếu đối tác CHƯA
deploy, cột "Siêu Thị" ở chế độ API vẫn tự hiện "—" như cũ (không lỗi,
không cần làm gì thêm), người dùng nên xác nhận lại với đối tác là
production đã lên đúng bản có `results` trước khi mong đợi thấy số liệu
mới.

## 6ah. LỖI THẬT PRODUCTION đã vá: file lớn ở chế độ "🌐 Theo API" không hiện trong "📊 Báo Cáo Cài Đặt Giá" (12/2026)

Người dùng báo thật: file 1812 dòng "Thêm Giá Mới" (chế độ "🌐 Theo API",
`https://api.hcrc.vn`) chạy xong, alert hiện đúng "Đã thêm 1806/1812 dòng
thành công, 6 dòng lỗi: ... hết thời gian chờ (timeout)" — NHƯNG lượt
"Ghi" này KHÔNG hề xuất hiện trong "📊 Báo Cáo Cài Đặt Giá" > "Chi Tiết
Từng Lượt Ghi". Rà lại phát hiện 2 lỗi THẬT, CÙNG một nguyên nhân gốc:
client tự chia 1 lần "Ghi" lớn thành nhiều lượt gọi `/apply` nhỏ (50
dòng/lượt, xem mục 6ac) — batch size này đã giảm từ 200 xuống 50 dòng ở
đợt vá trước đó, nhưng 2 hằng số PHỤ THUỘC vào batch size lại QUÊN cập
nhật theo:

1. **`lib/uploadRateLimiter.js::MAX_SKIPS_PER_BATCH_ID`** — số lượt được
   "bỏ qua" (không tính vào giới hạn tải lên dùng chung 30 lần/10 phút)
   cho 1 `applyBatchId` — vẫn giữ `20` (tính từ lúc batch size còn 200
   dòng/lượt, 2000÷200=10 lượt thật cần, x2 dự phòng). Batch size 50 khiến
   file 2000 dòng cần tới 40 lượt gọi — VƯỢT XA 20, nên từ lượt thứ ~22
   trở đi, CHÍNH các lượt con của 1 lần "Ghi" lớn DUY NHẤT bắt đầu bị tính
   vào giới hạn tải lên DÙNG CHUNG toàn hệ thống — dễ gây lỗi 429 giữa
   chừng cho file lớn dù không ai lạm dụng. Đã nâng lên `80` (tính lại
   đúng theo batch size HIỆN TẠI, giữ nguyên tỷ lệ "x2 dự phòng").
2. **`routes/dsmartWholesalePrice.js::applyBatchAccumulators`** (bộ đếm
   tạm trong bộ nhớ, tích luỹ kết quả nhiều lượt gọi con để chỉ ghi ĐÚNG 1
   dòng "Chi Tiết Từng Lượt Ghi" + 1 email khi lượt CUỐI hoàn tất) — TTL
   tự dọn 30 phút trước đây tính theo `firstSeenAt` (thời điểm lượt ĐẦU
   TIÊN), nghĩa là "30 phút TỔNG THỜI GIAN cả chuỗi", không phải "30 phút
   KHÔNG HOẠT ĐỘNG". Ở chế độ "🌐 Theo API" (gọi tuần tự từng dòng ra API
   đối tác qua mạng — chậm hơn hẳn ghi SQL trực tiếp, có dòng còn timeout
   hẳn 15 giây), 1 file ~1800+ dòng HOÀN TOÀN có thể chạy quá 30 phút dù
   vẫn đang xử lý ĐỀU ĐẶN (không hề bị bỏ dở) — bộ đếm bị xoá SẠCH GIỮA
   CHỪNG trước khi lượt cuối (isFinalBatch) tới, lượt cuối đó tạo bộ đếm
   MỚI (rỗng) rồi chỉ ghi đúng phần CÒN LẠI sau khi bị xoá — không phản
   ánh đúng/đủ tổng số dòng của CẢ file, đúng y hệt triệu chứng "không ghi
   vào báo cáo" người dùng báo. Đã vá: dọn theo `lastTouchedAt` (lượt GẦN
   NHẤT, refresh ở MỌI lần gọi) thay vì `firstSeenAt` — 1 chuỗi lượt gọi
   vẫn ĐỀU ĐẶN tới (dù tổng thời gian bao lâu) sẽ KHÔNG BAO GIỜ bị xoá
   giữa chừng nữa; chỉ chuỗi THẬT SỰ bị bỏ dở (client crash/đóng tab,
   không bao giờ gửi tiếp hay gửi flush) mới bị dọn sau đúng 30 phút
   KHÔNG có lượt nào tới — đúng mục đích chống rò rỉ bộ nhớ ban đầu.

**6 dòng timeout không vào "Quản Lý Giá"/hàng đợi tự động thử lại**: đây
là ĐÚNG thiết kế hiện tại (không phải lỗi) — khi gọi API đối tác bị
timeout HẲN (chưa hề nhận được `results[]`, khác với lỗi RIÊNG 1 vài siêu
thị của 1 dòng ĐÃ ghi — xem mục 6ag), hệ thống chưa xác nhận ghi được nên
không tạo hồ sơ "Quản Lý Giá", và hàng đợi tự động thử lại hiện CHƯA cover
trường hợp "cả dòng chưa từng ghi được" (chỉ cover lỗi riêng từng siêu thị
của dòng ĐÃ ghi). Nếu phía đối tác thực ra đã ghi xong (chỉ phản hồi chậm
hơn 15 giây), gửi lại ĐÚNG các mã Khách B2B/Sản Phẩm đã báo lỗi qua "Thêm
Giá Mới" là AN TOÀN (ghi đè/upsert, không nhân đôi/không làm hỏng dữ liệu
đối tác) và sẽ tạo lại đúng hồ sơ quản lý để tự xoá theo lịch sau này.

**Test**: thêm kịch bản MỚI vào `tests/test-dsmart-wholesale-price.js`
(129/129) mô phỏng ĐÚNG tình huống thật — 3 lượt gọi con, mỗi khoảng cách
giữa 2 lượt LIÊN TIẾP chỉ 20 phút (dưới TTL) nhưng TỔNG thời gian cả
chuỗi 40 phút (vượt TTL) — xác nhận log/email vẫn gộp đủ cả 3 lượt (với
bản CŨ, assertion này THẤT BẠI — đã tự xác nhận bằng cách tạm phục hồi
code cũ qua `git stash` rồi chạy lại, thấy đúng lỗi lộ ra). Cập nhật
`MAX_SKIPS` ở `tests/test-upload-rate-limiter-apply-batch.js` khớp đúng
hằng số mới (80). Hồi quy toàn bộ 9 file test DSmart liên quan khác,
không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6ai. LỖI THẬT PRODUCTION đã vá: hàng đợi tự động thử lại ghi lỗi "Violation of PRIMARY KEY constraint" khi file lớn (12/2026)

Ngay sau bản vá mục 6ah, "Nhật Ký Lỗi Hệ Thống" báo tiếp 1 lỗi KHÁC (cùng
đợt file lớn ở chế độ "🌐 Theo API"): *"dsmartStoreFanOutRetryStore: lỗi
khi ghi hàng đợi thử lại (store=275, action=APPLY, ...): Violation of
PRIMARY KEY constraint 'PK_DsmartStoreFanOutRetryQueue'. Cannot insert
duplicate key..."*

**Nguyên nhân**: cột `Id` của `dbo.DsmartStoreFanOutRetryQueue` là
`BIGINT` THỦ CÔNG (`Date.now() + random 0-999`, KHÔNG phải `IDENTITY` —
đúng khuôn `insertDedicatedRecord()`/`lib/recordStore.js` dùng cho hầu
hết bảng khác trong hệ thống). Nhưng `lib/dsmartStoreFanOutRetryStore.js`
là 1 store SQL trực tiếp RIÊNG (không đi qua `recordStore.js`) nên THIẾU
hẳn cơ chế "đụng PK thì tự sinh Id khác rồi thử lại" mà
`insertDedicatedRecord()` đã có sẵn. Route `POST /apply` gọi
`enqueueFailedStores()` CHO MỖI DÒNG trong 1 lượt mà KHÔNG `await` (fire-
and-forget) — file lớn có NHIỀU dòng cùng lỗi fan-out ở CÙNG 1 siêu thị
(khác Mã Khách B2B/Mã Sản Phẩm) khiến nhiều lệnh INSERT chạy gần như
đồng thời, thỉnh thoảng tính ra TRÙNG `Id` dưới tải cao.

**Cách vá**: dùng lại ĐÚNG `isUniqueConstraintViolation()`
(`lib/recordStore.js`, đã export sẵn) trong `enqueue()` — đụng ĐÚNG
`PK_DsmartStoreFanOutRetryQueue` (trùng `Id`) thì tự sinh `Id` khác rồi
thử lại (tối đa 5 lần, cùng khuôn `insertDedicatedRecord()`); đụng ĐÚNG
`UX_DsmartStoreFanOutRetryQueue_Key` (trùng khoá nghiệp vụ — race HIẾM
giữa 2 lệnh `enqueue()` CÙNG tổ hợp Siêu Thị/Mã Khách B2B/Mã Sản Phẩm/
Thao Tác chạy đồng thời) thì coi là THÀNH CÔNG im lặng (1 trong 2 lệnh
đã ghi được dòng đó rồi); lỗi SQL khác thì vẫn ném ra như cũ (không thử
lại vô ích).

**Test**: file mới `tests/test-dsmart-retry-queue-id-collision.js` (8/8)
— tái hiện ĐÚNG lỗi thật (đụng PK 2 lần liên tiếp rồi thành công ở lần
3, mỗi lần thử dùng Id khác nhau), đụng khoá nghiệp vụ (thành công im
lặng, không thử lại thêm), đụng PK liên tục hết hạn mức (vẫn ném lỗi
thật, không lặp vô hạn), lỗi SQL khác (ném ngay, không thử lại), và đối
chứng hành vi bình thường không đổi. Tự xác nhận test THẤT BẠI đúng với
code cũ qua `git stash` trước khi áp bản vá. Hồi quy toàn bộ các file
test DSmart liên quan khác + `test-code-autogen-retry.js` (nơi
`isUniqueConstraintViolation()` gốc được test), không lỗi.

**Lưu ý 2 mục khác trong cùng ảnh chụp "Nhật Ký Lỗi Hệ Thống" người dùng
gửi, KHÔNG phải lỗi code**:
- *"⚠️ DB_ENCRYPT chưa bật"* — cảnh báo cấu hình in ra mỗi lần khởi động
  server khi SQL Server chưa bật mã hoá kết nối (xem `.env.example`) —
  quyết định vận hành của người dùng, không phải bug.
- *"jobs/dsmartAutoDeleteExpiredPrices: không đọc được danh sách giá —
  Timeout... 15000ms"* — job này ĐÃ xử lý đúng (bắt lỗi, ghi log, bỏ qua
  lượt chạy, KHÔNG crash — xem `jobs/dsmartAutoDeleteExpiredPrices.js`),
  tự động thử lại ở lượt chạy kế tiếp (10 phút/lần). Timeout này trùng
  thời điểm hệ thống đang xử lý file 1812 dòng (tải DB cao tạm thời) —
  không phải lỗi code cần sửa, job đã resilient sẵn.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6aj. LỖI THẬT PRODUCTION TÁI DIỄN đã vá: Nginx timeout "Unexpected token '<'" khi "Thêm Giá Mới" hàng loạt ở chế độ "🌐 Theo API" (12/2026)

Người dùng gửi ảnh báo lỗi "Unexpected token '<', '<h'... is not valid
JSON (đã ghi xong 0/906 dòng trước đó, dừng ở lượt 1/19)" — ĐÚNG khuôn
lỗi đã từng xảy ra 5-6 bản trước (mục "6ae": timeout khi gọi SQL trực
tiếp hàng loạt), nhưng bản gặp lỗi lần này đang chạy chế độ "🌐 Theo
API" (`EXTERNAL_API`), KHÔNG phải `DIRECT_DB` — cơ chế hãm tốc độ theo
"siêu thị chậm" đã vá ở 6ae CHỈ áp dụng cho `fanOutToStores()`
(`lib/dsmartSqlClient.js`, riêng chế độ `DIRECT_DB`), không có tác dụng
ở `EXTERNAL_API` vì chế độ này không tự fan-out từng siêu thị (đối tác
tự lo việc đó, hệ thống chỉ nhận 1 kết quả gộp mỗi dòng).

**Nguyên nhân thật**: `insertWholesalePrice()` ở chế độ `EXTERNAL_API`
gọi **2 lượt API đối tác/dòng** — `validateCustAndSkuViaApi()` (kiểm
tra Mã Khách B2B hợp lệ) RỒI MỚI `applyPriceViaApi()` (ghi giá), mỗi
lượt có thể mất tới `REQUEST_TIMEOUT_MS=15000` (15s, chưa kể delay thử
lại nếu đối tác trả 429). Với `DSMART_PRICE_APPLY_BATCH_SIZE=50` dòng/
lượt gọi `/apply` (xử lý TUẦN TỰ từng dòng qua `withAppLock`), 1 lượt
`/apply` có thể chạm tới 2×50×15s trong trường hợp xấu nhất — vượt xa
`proxy_read_timeout` 300s của Nginx, khiến Nginx tự trả về trang lỗi
HTML (`<html>...`) thay vì JSON, và client báo "Unexpected token '<'".

**Cách vá (2 phần, không đổi ngữ nghĩa nghiệp vụ)**:
1. **Giảm `DSMART_PRICE_APPLY_BATCH_SIZE` 50 → 15**
   (`public/js/module-itsupport-dsmartprice.js`) — hạ trần tổng thời
   gian tệ nhất của 1 lượt `/apply` xuống còn khoảng 15×2×15s ≈ 7.5
   phút lý thuyết, còn thực tế đối tác trả lời nhanh hơn rất nhiều lần
   15s — giữ biên an toàn rộng dưới 300s của Nginx. File lớn chia nhiều
   lượt hơn (906 dòng → 61 lượt thay vì 19), không đổi tổng số dòng ghi
   được, chỉ chia nhỏ hơn để mỗi lượt về kịp trước khi Nginx cắt.
2. **Gộp validate Mã Khách B2B 1 lần/lượt thay vì 1 lần/dòng** — hàm
   MỚI `preValidateCustIdsForExternalApi(custIds)`
   (`lib/dsmartSqlClient.js`) gọi `validateCustAndSkuViaApi()` ĐÚNG 1
   LẦN cho TOÀN BỘ Mã Khách B2B phân biệt trong 1 lượt `/apply`, trả về
   1 `Set` hợp lệ; `insertWholesalePrice(params, targetStoreIds,
   preValidatedCustIds)` nhận thêm tham số thứ 3 (tuỳ chọn, tương thích
   ngược hoàn toàn — không truyền thì tự validate lại riêng từng dòng
   như cũ) — dùng lại kết quả đã gộp thay vì gọi lại đối tác, giảm GẦN
   MỘT NỬA tổng số lượt gọi API đối tác cho `/apply` hàng loạt. Đã nối
   vào cả route `POST /apply` (`routes/dsmartWholesalePrice.js`) và job
   nền `jobs/dsmartAutoApplyScheduledPrices.js`.
3. **Cập nhật `MAX_SKIPS_PER_BATCH_ID`** (`lib/uploadRateLimiter.js`,
   80 → 268 = 2×⌈2000/15⌉) — hằng số này PHẢI tính lại mỗi khi đổi
   `DSMART_PRICE_APPLY_BATCH_SIZE` (file tối đa 2000 dòng, chia theo cỡ
   lượt mới ra nhiều lượt hơn, hạn mức "tái dùng `applyBatchId`" cũng
   phải nới theo đúng tỷ lệ, không thì bị chặn nhầm ở giữa 1 lượt tải
   hợp lệ).

**Test**: cập nhật `tests/test-dsmart-price-mode.js` (thêm 6 kịch bản
mới cho `preValidateCustIdsForExternalApi()` + cách `insertWholesalePrice()`
dùng/không dùng tham số mới), `tests/test-dsmart-price-ui.js` (sửa lại
đúng số lượt/cỡ lượt cho cỡ lượt mới 15), `tests/test-upload-rate-limiter-apply-batch.js`
(hạn mức mới 268), cùng 3 file test khác chỉ cần thêm mock cho hàm mới
xuất ra (`test-dsmart-wholesale-price.js`,
`test-dsmart-price-apply-report.js`, `test-dsmart-apply-batch-race.js`
— không đổi logic test, chỉ bổ sung stub tương thích). Hồi quy toàn bộ
file test liên quan DSmart Giá Bán Buôn, không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6ak. Giá Bán Buôn ở chế độ "🌐 Theo API": xử lý ĐỒNG THỜI nhiều dòng/lượt — vá tiếp phần CHẬM sau khi đã vá hết timeout (12/2026)

Sau khi vá timeout ở mục "6aj" (không còn báo lỗi), người dùng báo tiếp:
chạy ỔN nhưng CHẬM — 200+ dòng mất 25 phút. Nguyên nhân: ở chế độ "🌐
Theo API", đối tác tự fan-out nội bộ tới ĐỦ 34 siêu thị TRƯỚC KHI trả
lời 1 lượt ghi giá, nên MỖI DÒNG vốn đã chậm sẵn (vài giây tới hơn chục
giây/dòng); route `POST /apply` (`routes/dsmartWholesalePrice.js`) xử
lý các dòng trong 1 lượt (15 dòng/lượt, mục "6aj") TUẦN TỰ — chờ xong
dòng này mới gọi dòng kế — dù các dòng hoàn toàn ĐỘC LẬP nhau (khoá
theo `dsmartWholesalePrice:${custId}:${skuId}`, khác cặp không hề
tranh chấp khoá, và đã CHẶN CỨNG 2 dòng cùng cặp trong 1 lượt từ trước)
— tổng thời gian cộng dồn y hệt làm tuần tự dù có hạ tầng cho phép chạy
song song.

**Cách vá**: thêm hằng `APPLY_ROW_CONCURRENCY = 5` — vòng lặp xử lý
từng dòng trong 1 lượt `/apply` đổi từ `for` tuần tự sang chạy theo
từng "lượt đồng thời" (`Promise.all()` trên tối đa 5 dòng cùng lúc,
`results[]` ghi theo index để giữ đúng thứ tự dù các dòng hoàn tất
không theo thứ tự bắt đầu). Giảm thời gian theo đúng hệ số 5 mà KHÔNG
tăng tổng số lượt gọi đối tác (vẫn đúng số lượt, chỉ đổi cách sắp xếp
thời gian gọi) — ví dụ thực tế 25 phút/200+ dòng kỳ vọng còn khoảng
~5 phút. Mức 5 là vừa phải — không quá cao để tránh đối tác tự giới
hạn tốc độ (429, đã có cơ chế tự thử lại ở `callExternalApi()`,
`lib/dsmartPriceExternalApiClient.js`) hay cạn pool kết nối SQL của
chính hệ thống (`db.js`, `DB_POOL_MAX` mặc định 20, dư chỗ cho 5 lệnh
`withAppLock()` đồng thời). `createForCollection()` cho bảng riêng
(`DEDICATED_TABLES`) đã có cơ chế tự thử lại khi đụng `Id` sinh thủ
công (`insertDedicatedRecord()`, `lib/recordStore.js`) nên 5 dòng sinh
`Id` gần nhau cùng lúc không gây lỗi.

Lỗi kết nối/cấu hình (`DsmartConfigError`, sẽ lặp lại y hệt cho mọi
dòng còn lại) vẫn dừng sớm đúng tinh thần cũ, chỉ khác: các dòng CÙNG 1
lượt đồng thời với dòng lỗi đầu tiên vẫn hoàn tất bình thường (tối đa
lãng phí thêm `APPLY_ROW_CONCURRENCY - 1` lượt gọi), chỉ các lượt đồng
thời KẾ TIẾP (chưa bắt đầu) mới bị bỏ qua hẳn không gọi gì thêm.

**Test**: `tests/test-dsmart-wholesale-price.js` — cập nhật lại kịch
bản `DsmartConfigError` cho đúng ngữ nghĩa mới (5 dòng đầu đều có lỗi
THẬT, chỉ 2 dòng của lượt sau mới bị "Bỏ qua"), thêm 1 kịch bản MỚI
dùng cơ chế "probe" (mock `insertWholesalePrice()` tự treo lại, chỉ
resolve khi test chủ động release) để CHỨNG MINH THẬT có đúng 5 lệnh
gọi cùng "đang treo" một lúc — không chỉ tin cấu trúc code `Promise.all()`
mà không kiểm tra thật. Tự xác nhận kịch bản mới THẬT SỰ phát hiện
được regression: chạy lại với code tuần tự cũ (qua `git stash` tạm bản
vá route, giữ bản test mới) — kịch bản treo timeout, không bao giờ
thấy 5 lệnh cùng chờ, đúng như kỳ vọng. Hồi quy toàn bộ file test DSmart
Giá Bán Buôn liên quan, không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6al. "📊 Báo Cáo Cài Đặt Giá": thêm "📥 Xuất File Lỗi" — xuất đúng dòng/mã hàng lỗi để up lại (12/2026)

Người dùng xem lại 1 lượt "Ghi" cũ bị lỗi (480 dòng, 16 lỗi, 31/34 siêu
thị) và hỏi: *"lỗi siêu thị này bạn có thể chỉ ra là lỗi siêu thị nào
không... lỗi dòng nào không, lỗi mã hàng nào không. Đẩy ra một cái file
để cho người dùng có thể lấy cái file đấy up lại giá đúng siêu thị ấy
thôi"*. Rà lại thì phát hiện đây là **2 loại lỗi khác nhau**, mỗi loại
cần cách xử lý riêng:

1. **Lỗi "siêu thị"** (cột "Siêu Thị" chưa đủ, VD 31/34) — hệ thống
   **đã có sẵn** màn "📡 Hàng Đợi Tự Động Thử Lại" (mục "6aa"), hiện
   đúng siêu thị/CustId/SkuId đang kẹt + **tự động thử lại mỗi ~10
   phút** (xem `jobs/dsmartRetryStoreFanOutQueue.js`) — KHÔNG cần
   người dùng up lại tay, không cần sửa gì thêm ở mục này.
2. **Lỗi "dòng"** (cột "Lỗi", dòng chưa từng ghi được vào đâu — validate
   sai, trùng cặp trong file, lỗi kết nối...) — hệ thống **trước đây
   CHỈ lưu SỐ LƯỢNG** (`failCount`) cho mỗi lượt Ghi, KHÔNG lưu chi
   tiết chính xác dòng/mã hàng nào — nên các lượt Ghi **TRƯỚC** đợt vá
   này (như ảnh người dùng gửi) **không thể khôi phục** lại đúng danh
   sách dòng lỗi, dữ liệu đã không được giữ từ đầu.

**Cách vá (chỉ áp dụng cho lượt Ghi MỚI từ nay)**:
- `routes/dsmartWholesalePrice.js`, `POST /apply`: mọi nhánh lỗi của
  `processOneRow()` (validate sai, trùng cặp trong lượt, lỗi khi ghi,
  "Bỏ qua" do `DsmartConfigError` ở dòng trước — xem mục "6ak") giờ
  giữ đủ `price`/`frDate`/`toDate` THÔ đã nhận (trước đây chỉ vài
  nhánh có) — `failedRowDetails` gom TOÀN BỘ `results.filter(r =>
  !r.success)` thành `{custId, skuId, price, frDate, toDate, error}`,
  đúng khuôn `EXPECTED_HEADERS` của file nhập gốc
  (`lib/dsmartWholesalePriceFileParser.js`).
- Tích luỹ `failedRowDetails` qua `applyBatchAccumulators.failedRows`
  (CÙNG cơ chế gộp `appliedItems`/`successCount`... qua nhiều lượt gọi
  `/apply` con khi client tự chia batch, mục "6aj") — 1 lần "Ghi" lớn
  chia nhiều lượt nhỏ vẫn gộp ĐỦ danh sách lỗi của CẢ chuỗi vào ĐÚNG 1
  dòng `dsmartPriceApplyLogs`.
- `recordDsmartPriceApplyLog()` lưu thêm field `failedRows` (mảng JSON,
  `Payload NVARCHAR(MAX)` tự do — KHÔNG cần đổi `schema.sql`). Lượt Ghi
  cũ (trước đợt vá) không có field này, coi như rỗng — không lỗi, không
  xuất được file cho các lượt đó (đúng giới hạn đã nêu ở trên).
- `GET /apply-logs` (đã có sẵn) TỰ ĐỘNG trả kèm `failedRows` của mỗi
  lượt — KHÔNG cần route export riêng. UI
  (`module-itsupport-dsmartprice-report.js`) thêm cột "Dòng Lỗi" vào
  bảng "Chi Tiết Từng Lượt Ghi": nút "📥 Xuất File Lỗi" chỉ hiện khi
  lượt đó CÓ `failedRows` (lượt mới, có lỗi thật) — lượt không lỗi hoặc
  lượt cũ thiếu dữ liệu đều hiện "—" (phân biệt rõ bằng tooltip, không
  gây hiểu nhầm "bấm được nhưng rỗng"). Bấm nút tải Excel ĐÚNG 5 cột
  khuôn file nhập gốc (Mã Khách B2B/Mã sản phẩm/Giá sản phẩm/Ngày bắt
  đầu/Ngày kết thúc) + 1 cột "Lý Do Lỗi" tham khảo — parser chỉ dò cột
  theo TÊN (`EXPECTED_HEADERS`), cột thừa KHÔNG ảnh hưởng gì khi tải
  file này thẳng lên lại "📤 Nộp File" — người dùng chỉ cần sửa đúng
  dòng/mã hàng bị lỗi rồi tải lại NGUYÊN file, không cần dò lại cả file
  gốc.

**Test**: `tests/test-dsmart-price-apply-report.js` thêm 5 kịch bản —
dòng lỗi validate giữ đủ dữ liệu để export, lượt không lỗi trả mảng
rỗng (không phải `undefined`), gộp đúng `failedRows` qua nhiều batch
CÙNG `applyBatchId`, và `GET /apply-logs` trả đúng nguyên trạng. Hồi
quy toàn bộ file test DSmart Giá Bán Buôn liên quan + CSP sweep
(`module-itsupport-dsmartprice-report.js`/`itSupportSection.html`),
không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6am. Giá Bán Buôn: thử tăng `APPLY_ROW_CONCURRENCY` 5→20 rồi REVERT LẠI 5 ngay trong ngày — gây lỗi thật trên production (12/2026)

Người dùng báo cáo thật (chế độ DIRECT_DB — "tôi đã cho chạy trực tiếp
qua DB"): upload 800+ dòng, mất ~40 phút, 18 dòng lỗi, cập nhật xuống
đủ 34 siêu thị. Mức `APPLY_ROW_CONCURRENCY=5` đặt ở mục "6ak" (ban đầu
chỉ nhắm riêng chế độ "🌐 Theo API") hoá ra cũng chính là điểm nghẽn ở
DIRECT_DB: 800 dòng / 5 = 160 "lượt đồng thời" tuần tự, mỗi lượt phải
đợi ĐỦ 5 dòng xong (mỗi dòng lại đợi xong cả 34 siêu thị) mới qua lượt
kế — cộng dồn ra đúng quy mô 40 phút.

**Đã THỬ tăng lên 20** (áp dụng cho CẢ 2 chế độ theo yêu cầu người
dùng), kèm tăng `pool.max` siêu thị (3→8, `getStorePool()`) và pool
DSmart16 HO (5→20, `getDsmartPool()` — điểm nghẽn thứ 2 phát hiện qua
agent review độc lập). Đã merge + deploy production.

**SỰ CỐ THẬT xảy ra NGAY SAU KHI deploy, cùng ngày** — người dùng báo
cáo 2 lượt lỗi hàng loạt khi IT áp dụng giá cho **1 siêu thị riêng lẻ**
(không phải "Tất Cả"):
1. 1 lượt 141 dòng → 129 dòng lỗi (91%), xác nhận qua file "Xuất File
   Lỗi" thật: toàn bộ đều là `Timeout: Request failed to complete in
   15000ms` / `operation timed out for an unknown reason`.
2. 1 file lớn hơn (906 dòng) tái diễn ĐÚNG lỗi Nginx timeout
   `<html>... is not valid JSON` đã vá ở mục "6aj" (dừng ở lượt
   10/61, chỉ ghi được 14/906 dòng).

**Nguyên nhân thật**: khi áp dụng cho **Tất Cả 34 siêu thị**, 20 dòng
đồng thời tự "rải" ra 34 pool khác nhau (mỗi siêu thị 1 pool riêng) nên
không dồn tải — nhưng khi áp dụng cho **ÍT/1 siêu thị** (dùng tính năng
chọn riêng siêu thị), CẢ 20 dòng dồn kết nối vào ĐÚNG 1 pool đó;
`pool.max` dù đã tăng 3→8 vẫn không đủ — phần xếp hàng chờ pool cộng
dồn thời gian SQL Server đó phản hồi vượt quá 15s (`requestTimeout`)
cho nhiều dòng, và với file lớn còn vượt luôn `proxy_read_timeout`
Nginx cho cả 1 lượt `/apply`.

**Đã REVERT HẲN ngay trong ngày, ưu tiên độ tin cậy**: cả 3 giá trị về
đúng mức cũ đã chứng minh an toàn qua thời gian dài chạy thật —
`APPLY_ROW_CONCURRENCY` 20→5, `pool.max` siêu thị 8→3, `pool.max`
DSmart16 HO 20→5. Khôi phục lại 2 test đã sửa theo mức 20 về đúng mức
5 cũ. Vấn đề tốc độ gốc (800 dòng/40 phút) **CHƯA được giải quyết** —
cần phương án tăng tốc khác, an toàn hơn, mới thử lại (VD: chỉ tăng
concurrency khi lượt áp dụng nhắm TỚI NHIỀU siêu thị cùng lúc, giữ
nguyên mức thấp khi nhắm ít/1 siêu thị — CHƯA thiết kế/làm, cần test
kỹ với đúng kịch bản "áp dụng cho 1 siêu thị" trước khi thử lại, không
chỉ test với "Tất Cả").

**Bài học quy trình**: thay đổi hiệu năng (tăng concurrency/pool) cần
test VỚI ĐÚNG MỌI kịch bản sử dụng thật (bao gồm "áp dụng cho 1 siêu
thị riêng lẻ", không chỉ kịch bản "Tất Cả" đã nêu trong báo cáo gốc) —
bộ test tự động (mock, không có SQL Server thật) không phát hiện được
loại lỗi "quá tải pool thật" này, chỉ lộ ra khi chạy thật trên
production.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart` (cả lần tăng lẫn
lần revert), không đổi `schema.sql`/`.env`/`dependencies`.

## 6an. Giá Bán Buôn: alert kết quả "Thêm Giá Mới" phải nêu rõ phạm vi siêu thị đang áp dụng (12/2026)

Người dùng báo cáo thật (đợt theo dõi sự cố mục "6am"): alert kết quả
sau khi bấm "✅ Thêm Giá Mới Vào DSmart" chỉ liệt kê Mã Khách B2B/Mã Sản
Phẩm của từng dòng lỗi, KHÔNG hề nêu đang áp dụng cho siêu thị nào —
"Có cả siêu thị nhưng bạn không ghi được siêu thị nào thành công và
siêu thị nào thất bại, chỉ ghi mã". Rà lại phát hiện: lỗi THẬT ở đúng
sự cố đang theo dõi xảy ra ở TẦNG HO (DSmart16 Trung Tâm) — TRƯỚC KHI
kịp chạm tới bước ghi từng siêu thị (xem `insertWholesalePrice()`,
`lib/dsmartSqlClient.js`) — nên những dòng đó CHƯA TỪNG CÓ `storeResults`
để báo "siêu thị nào thành công/thất bại" (phần tóm tắt đó,
`dsmartPriceAggregateStoreSummary()`, đã có sẵn từ trước và vẫn hoạt
động đúng cho các dòng ĐÃ tới được bước fan-out xuống siêu thị — chỉ là
không hiện ra gì cho những dòng chưa từng chạm tới bước đó).

**Cách vá**: thêm `dsmartPriceTargetStoreLabel(targetStoreIds)`
(`public/js/module-itsupport-dsmartprice.js`) — đổi `targetStoreIds`
(null = "Tất Cả", mảng = đã chọn riêng, rỗng = không siêu thị nào) sang
nhãn đọc được (mã + tên siêu thị) từ danh sách đã nạp sẵn cho ô chọn
siêu thị. Gắn dòng **"🏬 Áp dụng cho: ..."** vào NGAY ĐẦU alert kết quả
của "1. Thêm Giá Mới" (cả nhánh thành công lẫn lỗi) — luôn rõ phạm vi
đang áp dụng bất kể lỗi xảy ra ở tầng HO (không có storeResults) hay ở
tầng từng siêu thị (có storeResults, hiện chi tiết thêm ở dòng dưới).

**Test**: thêm 1 kịch bản vào `tests/test-dsmart-price-ui.js` xác nhận
alert nêu đúng "🏬 Áp dụng cho: Tất Cả siêu thị đang bật" (kịch bản
không chọn riêng siêu thị nào). Hồi quy toàn bộ 88 kịch bản trong file,
không lỗi. CSP sweep sạch (không thêm inline onclick/style nào).

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6ao. Giá Bán Buôn: nghiên cứu hiệu năng sau sự cố mục "6am" — gộp kiểm tra Mã Khách B2B dư thừa + thêm cooldown cho pool HO (12/2026)

Theo yêu cầu người dùng ("nghiên cứu cách xử lý đảm bảo performance" sau
sự cố mục "6am"/"6an"), đồng thời người dùng tiếp tục báo cáo THẬT sự cố
MỚI xảy ra NGAY CẢ SAU KHI đã revert `APPLY_ROW_CONCURRENCY` về mức an
toàn 5 (mục "6am"): chạy "🔄 Cập Nhật Giá" cho **chỉ 6 dòng** mà **4 dòng
lỗi** timeout — chứng tỏ vấn đề KHÔNG (chỉ) nằm ở `APPLY_ROW_CONCURRENCY`
hay số siêu thị áp dụng như đã phân tích ở mục "6am", mà còn ở 1 tầng
HOÀN TOÀN KHÁC: **pool kết nối tới DSmart16 Trung Tâm (HO)** — pool DÙNG
CHUNG cho MỌI dòng, MỌI chế độ (`getDsmartPool()`,
`lib/dsmartSqlClient.js`), KHÁC pool riêng của từng siêu thị
(`getStorePool()`, đã có cơ chế cooldown bảo vệ từ mục "6ak"/"6al"/"6am").

**2 cải tiến đã triển khai cùng đợt** (đã cân nhắc 4 phương án theo mức
độ an toàn tăng dần — chỉ làm 2 phương án AN TOÀN NHẤT, chưa làm phương
án đo thực nghiệm concurrency an toàn thật qua IT và phương án gộp nhiều
dòng/1 lượt SQL bằng `MERGE` do rủi ro/công sức cao hơn, sẽ đề xuất riêng
sau khi theo dõi hiệu quả 2 cải tiến này):

1. **Gộp kiểm tra Mã Khách B2B dư thừa cho chế độ DIRECT_DB** — trước
   đây mỗi DÒNG trong 1 lượt "/apply" tự gọi `validateDealerExists()`
   riêng (1 round-trip SQL tới pool HO) dù nhiều dòng CÙNG 1 Mã Khách
   B2B (kịch bản thật hay gặp — toàn bộ các lần sự cố timeout đã ghi
   nhận đều CÙNG 1 Mã Khách B2B cho mọi dòng lỗi). Chế độ "🌐 Theo API"
   đã gộp 1 lượt DUY NHẤT cho cả batch từ mục "6aj" — nay DIRECT_DB cũng
   làm tương tự: `preValidateCustIdsForExternalApi()` (tên hàm giữ
   nguyên, nay dùng cho CẢ 2 chế độ) gọi 1 lượt `checkDealerCustIds()`
   (hàm BULK có sẵn, trước chỉ dùng cho `/preview`) duy nhất cho TOÀN BỘ
   custId phân biệt trong file, trả về 1 `Set` — `insertWholesalePrice()`
   dùng lại Set này thay vì tự tra riêng từng dòng khi gọi qua `/apply`.
   Giảm số round-trip tới pool HO từ N (N dòng) xuống 1 cho bước này.

2. **`callHoOperation()` — cooldown cho pool HO, mirror ĐÚNG cơ chế đã
   chứng minh hiệu quả ở `fanOutToStores()`** (mục "6ak" — cooldown theo
   TỪNG siêu thị khi mất kết nối/ETIMEOUT/chậm bất thường). Khác biệt
   mấu chốt: pool HO là DUY NHẤT dùng chung cho MỌI dòng (không tách
   theo từng tài nguyên như pool từng siêu thị) — nên khi HO tạm chậm/
   treo (lock contention tại CHÍNH DSmart16 Trung Tâm, hoặc phần mềm bán
   hàng gốc đang dùng cùng lúc, ngoài tầm kiểm soát của app này), TRƯỚC
   ĐÂY không có cơ chế nào "biết HO vừa chậm, bỏ qua nhanh cho dòng sau"
   — mỗi dòng kế tiếp trong CÙNG 1 lượt lại tự trả giá ĐỦ
   `requestTimeout=15000ms` một cách vô ích, đúng khớp sự cố "4/6 dòng
   lỗi" đã báo cáo. `callHoOperation()` bọc quanh pool HO ở CẢ 3 hàm
   `insert/update/deleteWholesalePrice()` (chế độ DIRECT_DB): timeout
   thật (`ETIMEOUT`) hay lỗi kết nối (`DsmartConfigError`) đều cooldown
   NGAY (30s, đúng `HO_FAILURE_COOLDOWN_MS` = `STORE_FAILURE_COOLDOWN_MS`
   đã dùng cho từng siêu thị); chậm bất thường (≥ 8s,
   `HO_SLOW_THRESHOLD_MS`) dù vẫn thành công cũng cooldown (dòng đó
   không mất dữ liệu, chỉ các dòng SAU trong cooldown bị chặn sớm, tự
   phục hồi ngay khi có 1 lần thành công nhanh); lỗi nghiệp vụ thường
   (Mã Khách B2B không tồn tại, không tìm thấy dòng để sửa...) KHÔNG
   cooldown — HO vẫn sẵn sàng cho dòng kế tiếp.
   - **Lỗi phụ phát hiện + vá trong lúc làm**: `validateDealerExists()`
     trước đó bọc lỗi SQL gốc thành `DsmartSqlError` mới nhưng KHÔNG giữ
     lại `cause` (khác mọi hàm SQL khác trong file, đã giữ đúng từ mục
     "6ac") — khiến `err.code` ('ETIMEOUT') bị mất nếu timeout xảy ra
     NGAY Ở BƯỚC kiểm tra Mã Khách B2B (trước cả bước ghi CSPRICE), làm
     `callHoOperation()` không nhận diện đúng đây là "HO tạm không khả
     dụng". Đã vá bằng cách truyền thêm `err` làm `cause` (đúng khuôn
     các hàm khác), không đổi message hiển thị.
   - Phạm vi CHƯA bọc (cân nhắc, không phải thiếu sót): bước kiểm tra
     hàng loạt `preValidateCustIdsForExternalApi()` ở DIRECT_DB — đây là
     1 lượt BULK DUY NHẤT cho CẢ batch (xem cải tiến 1 ở trên), không
     lặp lại theo từng dòng nên không thuộc nhóm rủi ro "trả giá timeout
     lặp lại" mà cơ chế này nhằm giải quyết.
   - **RACE CONDITION phát hiện + vá qua review độc lập (BẮT BUỘC sau
     mỗi lần triển khai, xem CLAUDE.md)**: bản ĐẦU của `callHoOperation()`
     xoá cooldown VÔ ĐIỀU KIỆN mỗi khi 1 lượt gọi thành công (`hoFailureCooldownAt
     = ... : null`) — vì `APPLY_ROW_CONCURRENCY` chạy nhiều dòng ĐỒNG THỜI
     dùng CHUNG đúng 1 biến cooldown này, nếu 1 dòng (khởi động TRƯỚC) chỉ
     hoàn tất thành công SAU KHI 1 dòng KHÁC (chạy song song) đã ghi nhận
     HO lỗi/chậm, thành công MUỘN đó sẽ XOÁ MẤT cooldown mới hơn — đúng
     kịch bản thật đang cố vá ("N dòng chạy cùng lúc, 1 vài dòng lỗi") có
     thể KHÔNG được bảo vệ triệt để dưới tải đồng thời thật. Đã vá: chỉ
     cho phép cập nhật cooldown khi lượt gọi đó khởi động TẠI HOẶC SAU
     thời điểm cooldown hiện tại được ghi (bằng chứng phục hồi THẬT) — nếu
     KHÔNG, bỏ qua, giữ nguyên cooldown mới hơn của 1 lượt gọi khác. Thêm 1
     kịch bản test THẬT mô phỏng đúng 2 dòng chạy đồng thời qua
     `Promise.all` (đã xác nhận: revert bản vá thì test FAIL đúng kịch bản
     mô tả, phục hồi bản vá thì PASS) — không chỉ tin suy luận lý thuyết.
     Tiện thể vá kèm 2 chỗ khác cùng file cũng thiếu giữ `cause`
     (`checkSkuDefExists()`/`checkDealerCustIds()`) để nhất quán, phòng
     trường hợp sau này mở rộng phạm vi `callHoOperation()` bọc luôn các
     hàm đó.

**Test**: thêm 5 kịch bản vào `tests/test-dsmart-price-mode.js` (gộp
kiểm tra DIRECT_DB — 92/92, trước 87) + 14 kịch bản vào
`tests/test-dsmart-store-fanout.js` (cooldown pool HO — 3 nhóm mirror
đúng khuôn 3 nhóm đã có cho từng siêu thị: mất kết nối, ETIMEOUT, chậm
bất thường nhưng vẫn thành công — cộng 1 kịch bản race condition ở trên,
44/44). Hồi quy toàn bộ 9 file test Giá Bán Buôn (463 kịch bản), không
lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

**Việc còn lại, CHƯA làm trong đợt này** (sẽ đề xuất riêng sau khi theo
dõi hiệu quả 2 cải tiến trên trong thực tế):
- Đo thực nghiệm mức concurrency AN TOÀN THẬT cho pool HO/từng siêu thị
  (cần IT phối hợp thử ở giờ ít tải, không phải việc code thuần).
- Gộp nhiều dòng vào ÍT round-trip SQL hơn mỗi siêu thị (VD `MERGE` +
  table-valued parameter) — tiềm năng tăng tốc nhiều nhất nhưng rủi
  ro/công sức cao nhất, cần thiết kế lại kỹ phần ghi CSPRICE.

## 6ap. KHẨN: thử gộp mỗi dòng ghi CSPRICE thành 1 câu `MERGE` (v32.14) RỒI REVERT NGAY (v32.15) — gây lỗi timeout thật trên production (12/2026)

Sau mục "6ao", người dùng xác nhận "Bạn làm đi, đảm bảo performance được
cải thiện" cho phương án còn lại (gộp số lượt SQL CHO MỖI DÒNG bằng
`MERGE`, đã loại phương án gộp NHIỀU DÒNG vì rủi ro cao hơn — xem phân
tích ở trên). Đã triển khai `mergeUpsertRowWithSkuDefJoin()` thay cho
`lookupSkuDefUnitInfo()`+`tryOverwriteExistingRow()`+`insertNewRow()`,
qua 2 vòng review độc lập song song (vá 2 phát hiện: code chết
`err.code===229`, khác biệt hành vi UNITCONV=NULL), hồi quy 465 kịch bản
test đều pass, merge thành v32.14.

**NGAY SAU KHI deploy production, người dùng báo cáo THẬT**: upload 30
dòng, 21 dòng lỗi "Timeout: Request failed to complete in 15000ms", chỉ
9 dòng (toàn bộ là GHI ĐÈ giá đã có) thành công — tỷ lệ lỗi NẶNG HƠN HẲN
so với trước khi có MERGE (dù áp dụng cho CẢ 34 siêu thị, đúng kịch bản
từng chạy ổn ở các đợt trước). Người dùng yêu cầu rõ: "quay về cái phiên
bản mà up 900 dòng ấy... có vẻ là có vấn đề ở phần logic xử lý rồi."

**Blast radius RỘNG HƠN ban đầu ghi nhận**: người dùng xác nhận thêm qua
log PM2 thật cùng thời điểm — ngoài lỗi timeout ở "Thêm Giá Mới", CẢ
HỆ THỐNG (không riêng module Giá Bán Buôn) cũng gặp hàng loạt lỗi cùng lúc
(`requireAuth` timeout, `/api/approvals`/`/api/notifications` timeout,
mất kết nối SQL Server CSDL CHÍNH của app, 1 deadlock ở `jobs/inventorySync`)
— khớp với giả thuyết "MERGE gây tranh chấp khoá/tài nguyên nặng" bên
dưới: nếu CSDL DSmart16 cùng chia sẻ hạ tầng SQL Server vật lý (CPU/IO/
tempdb) với CSDL chính của app, tải khoá nặng từ MERGE có thể làm chậm/
nghẽn LUÔN cả các kết nối khác tới cùng SQL Server, không chỉ riêng
module Giá Bán Buôn — xác nhận mức độ nghiêm trọng của sự cố này cao hơn
đánh giá ban đầu (chỉ tưởng ảnh hưởng độc lập trong phạm vi Giá Bán Buôn).

**Xử lý KHẨN (revert trước, điều tra nguyên nhân gốc sau — đúng tinh thần
đã áp dụng cho các sự cố production trước)**: `git revert -m 1` đúng 1
merge commit của đợt MERGE (giữ nguyên các merge TRƯỚC đó, bao gồm cơ chế
cooldown pool HO ở mục "6ao" — KHÔNG liên quan, không bị ảnh hưởng) — khôi
phục nguyên vẹn `upsertPriceOnPool()` về cách ghi 2-3 lượt SQL riêng (đã
chạy ổn định trước đó). Hồi quy lại 463 kịch bản test (đúng số lượng
TRƯỚC khi có MERGE), pass hết. Version 32.14 -> 32.15 (revert).

**Giả thuyết nguyên nhân gốc (CHƯA xác nhận chắc chắn — môi trường phát
triển không có SQL Server thật để tái hiện, chỉ suy luận từ kiến thức
chung về SQL Server, cần theo dõi thêm nếu muốn thử lại)**: câu lệnh
`MERGE` trong SQL Server có đặc tính KHOÁ (locking)/tranh chấp tài nguyên
khác hẳn 2 câu `UPDATE`/`INSERT` riêng biệt — đây là hạn chế ĐÃ ĐƯỢC BIẾT
ĐẾN RỘNG RÃI của `MERGE` dưới tải đồng thời cao (nhiều nguồn tài liệu
Microsoft/cộng đồng khuyến cáo cẩn trọng, thường cần thêm lock hint như
`WITH (HOLDLOCK)` để đúng semantics nhưng CÓ THỂ làm tăng tranh chấp khoá
nếu không tinh chỉnh kỹ). Thêm vào đó, bản MERGE mới GỘP LUÔN việc tra
`SKU_DEF` vào CHUNG 1 câu lệnh với việc ghi `CSPRICE` (qua mệnh đề
`USING`) — nghĩa là 1 câu lệnh DUY NHẤT nay giữ khoá trên CẢ 2 bảng cùng
lúc, suốt thời gian chạy, KHÁC hẳn bản cũ (2 câu lệnh tách biệt, mỗi câu
giữ khoá rất ngắn, không chồng lấn) — có thể đây là nguyên nhân chính gây
tranh chấp/treo nhiều hơn, ĐẶC BIỆT nếu phần mềm bán hàng gốc (POS) cũng
đang truy cập CSPRICE/SKU_DEF cùng lúc (ngoài tầm kiểm soát của app này,
đã ghi nhận nhiều lần ở các sự cố trước). **Bài học quy trình quan trọng**:
đây là đúng loại rủi ro đã được CẢNH BÁO TRƯỚC khi thiết kế (phần "RỦI RO
CHƯA TEST ĐƯỢC THẬT" trong code/tài liệu mục "6ap" cũ) — nhưng lúc đó chỉ
tập trung cảnh báo rủi ro QUYỀN HẠN (permission), KHÔNG lường trước được
rủi ro về HIỆU NĂNG/KHOÁ dưới tải thật — môi trường test (mock JS thuần,
không có SQL Server thật) về bản chất KHÔNG THỂ bắt được lớp rủi ro này,
dù đã test "đủ kỹ" theo đúng quy trình (2 vòng review độc lập, 465 kịch
bản). Xác nhận lại: **thay đổi hiệu năng chạm tới cách SQL Server THẬT xử
lý khoá/tranh chấp tài nguyên không thể đảm bảo an toàn chỉ bằng test
mock nội bộ — PHẢI đo thực nghiệm trên server thật (mục còn thiếu đã nêu
ở "6ao") trước khi coi là đã đủ an toàn để triển khai các thay đổi tương
tự trong tương lai.**

**Việc còn lại sau đợt revert này**: KHÔNG thử lại phương án `MERGE` cho
tới khi có cách đo thực nghiệm an toàn thật (qua IT, giờ ít tải, trên 1-2
siêu thị trước khi áp dụng rộng) — xem đây là phương án TẠM GÁC, không
phải đã loại bỏ hẳn, chỉ là chưa đủ cơ sở để triển khai lại an toàn.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6aq. Giá Bán Buôn: "Thêm Giá Mới" hàng loạt chuyển sang HÀNG ĐỢI NỀN — không còn phụ thuộc 1 request HTTP sống sót tới khi xong (12/2026)

Sau 2 sự cố timeout liên tiếp (mục "6am" tăng `APPLY_ROW_CONCURRENCY` rồi
revert, mục "6ap" thử `MERGE` rồi revert) — cả 2 lần đều là NỖ LỰC tối ưu
TỐC ĐỘ của CHÍNH route `POST /apply` đồng bộ, vẫn bị giới hạn cứng bởi thời
gian chờ Nginx/HTTP dù tối ưu thế nào — người dùng yêu cầu đổi hẳn HƯỚNG
giải quyết: "Bạn có thể xử lý theo hướng đưa vào hàng đợi chạy liên tục cho
đến khi kết thúc thay vì timeout ngắt luôn ko? ... Bạn nên làm cơ chế là khi
ghi trực tiếp hoặc đặt lịch nó sẽ vào hàng đợi ở bảng này để chạy dần đến
khi hết thì thôi, đảm bảo không sợ bị timoute hoặc lỗi" — lấy chính nguyên
lý "📡 Hàng Đợi Tự Động Thử Lại" (mục "6aa", `dbo.DsmartStoreFanOutRetryQueue`)
đã chứng minh hiệu quả, áp dụng cho BƯỚC GHI ĐẦU TIÊN (không chỉ fan-out
xuống siêu thị như trước).

**Cơ chế mới**: bấm "Ghi" (file upload) giờ gọi `POST /apply-jobs` — route
này CHỈ kiểm tra sơ bộ (trùng cặp trong lượt), tạo 1 "job" +
nạp TOÀN BỘ dòng hợp lệ vào 1 hàng đợi SQL (`dbo.DsmartPriceApplyJobs` +
`dbo.DsmartPriceApplyQueue`, bảng MỚI — xem chi tiết tại `sql/schema.sql`
ngay trên `CREATE TABLE dbo.DsmartPriceApplyJobs`), rồi trả về `jobId` NGAY
LẬP TỨC (không đợi ghi xong dòng nào) — hoàn toàn không còn rủi ro timeout
HTTP/Nginx dù file bao nhiêu dòng. Giao diện (`applyDsmartPriceUpload()`,
`public/js/module-itsupport-dsmartprice.js`) sau đó tự `GET
/apply-jobs/:id` lặp lại mỗi 2 giây để cập nhật tiến độ trực tiếp trên
chính nút "Ghi" (dạng "⏳ Đang xử lý: X/Y dòng (Z%) — đã chạy ...") cho tới
khi job `DONE`, rồi hiện đúng khuôn tổng kết cũ (thành công/lỗi/ghi đè/đã
lên lịch + tóm tắt theo siêu thị) **cộng thêm dòng "⏱️ Tổng thời gian:
..."** (theo đúng yêu cầu người dùng "đưa thêm thời gian hoàn thành để
mình biết tổng thời gian ntn"). Việc xử lý THẬT SỰ (ghi CSPRICE + fan-out
siêu thị) chạy ở 1 VÒNG LẶP NỀN DUY NHẤT trên server (`runApplyQueueDrainLoop()`),
rút dần hàng đợi tới khi hết — hàng đợi bền trong SQL nên **không mất việc
nếu server restart/deploy giữa chừng** (tự tiếp tục đúng phần dở dang lúc
khởi động lại, xem `resumeApplyQueueOnStartup()`).

**"↩️ Dùng Lại" (1 dòng) và "✏️ Sửa"/"🗑️ Xoá" GIỮ NGUYÊN 100%** — vẫn đi
qua route đồng bộ `POST /apply`/các route sửa/xoá cũ, vì đó là thao tác 1
dòng, tức thì, không có rủi ro timeout. "Đặt Lịch Áp Giá" cho ngày TƯƠNG
LAI thật cũng giữ nguyên cơ chế job nền đã có từ trước
(`jobs/dsmartAutoApplyScheduledPrices.js`, chạy 10 phút/lần, chỉ tạo 1
dòng mirror `SCHEDULED` — vốn đã không có rủi ro timeout vì không đụng
DSmart). Điểm người dùng từng thắc mắc ("Đặt lịch cũng đang bị lỗi") thực
ra là vì phần lớn các dòng "Đặt Lịch" bị lỗi đều có Ngày Bắt Đầu = HÔM NAY/
QUÁ KHỨ (xác nhận qua file "Xuất File Lỗi" thật người dùng gửi) — những
dòng này đi ĐÚNG cùng đường xử lý NGAY LẬP TỨC như "Thêm Giá Mới" thường
(không có gì để hoãn), nên tự động được vá theo đúng cơ chế hàng đợi mới
này, không cần sửa riêng gì thêm cho "Đặt Lịch".

**An toàn tải hệ thống (bài học trực tiếp từ 2 sự cố "6am"/"6ap")**: vòng
lặp rút hàng đợi là DUY NHẤT trên toàn hệ thống (không phải 1 vòng lặp
riêng/job) — dù có bao nhiêu lượt "Ghi" chạy chồng lên nhau, tổng số dòng
xử lý ĐỒNG THỜI trên toàn hệ thống vẫn giữ đúng mức `APPLY_ROW_CONCURRENCY=5`
đã chứng minh an toàn, không cộng dồn theo số lượt "Ghi"/job đang chạy.

**4 lỗi THẬT phát hiện lúc review độc lập trước khi merge (đã vá, có test
hồi quy riêng ở `tests/test-dsmart-apply-queue.js`) — 2 lỗi đầu do Claude
chính tự phát hiện lúc tự review code của fork; 2 lỗi sau do 1 agent review
độc lập thứ hai phát hiện khi rà soát lại toàn bộ, kể cả 2 bản vá đầu**:
1. **Job lỗi kết nối DSmart kéo dài bị thử lại lãng phí**: cờ đánh dấu "job
   này đang lỗi kết nối, bỏ qua các dòng còn lại" ban đầu bị đặt SAI vị trí
   (reset mỗi lượt rút hàng đợi) — khiến job gặp lỗi kết nối kéo dài bị thử
   lại TOÀN BỘ dòng còn lại ở MỖI lượt rút (mỗi dòng trả giá đủ 15 giây
   timeout kết nối trước khi bị phát hiện lại là lỗi), vừa lãng phí thời
   gian vừa CHẶN LUÔN các job khác (không liên quan, kết nối vẫn tốt) phải
   xếp hàng chờ. Đã vá: cờ này sống suốt 1 lượt chạy vòng lặp, chỉ reset khi
   vòng lặp nghỉ rồi được gọi lại (đủ để tự phục hồi sau khi admin sửa xong
   cấu hình kết nối).
2. **PM2 chạy nhiều tiến trình (cluster mode, xác nhận qua log PM2 thật —
   4 tiến trình) có thể làm vòng lặp rút hàng đợi chạy TRÙNG LẶP**: route
   `POST /apply-jobs` có thể được BẤT KỲ tiến trình nào trong cluster xử
   lý, nên nếu không gác đúng, NHIỀU tiến trình có thể mỗi tiến trình tự
   chạy 1 bản vòng lặp riêng — tổng tải xử lý đồng thời trên toàn hệ thống
   sẽ vượt xa mức an toàn đã nêu trên (VD 4 tiến trình × 5 = 20, ĐÚNG mức
   đã từng gây sự cố production thật ở mục "6am"). Đã vá
   (`lib/clusterInstance.js`, `isSchedulerInstance`): vòng lặp rút hàng đợi
   CHỈ THỰC SỰ chạy trên ĐÚNG 1 tiến trình (worker #0) — các tiến trình
   khác gọi vẫn an toàn (chỉ bỏ qua ngay); server tự "đánh thức" đúng tiến
   trình đó mỗi 5 giây (`setInterval` ở `server.js`) để đảm bảo hàng đợi
   luôn được rút sớm dù request `/apply-jobs` ban đầu rơi vào tiến trình
   khác.
3. **Cộng dồn tiến độ job + xoá dòng hàng đợi không atomic**: 2 lệnh SQL
   tách biệt (`updateJobProgress()` rồi `removeQueueItem()`) — nếu lệnh ĐẦU
   thành công nhưng lệnh SAU lỗi mạng/SQL thoáng qua, dòng đó còn nguyên
   trong hàng đợi nhưng tiến độ đã cộng dồn 1 lần, lượt rút sau xử lý lại sẽ
   cộng dồn THÊM 1 lần nữa (số liệu báo cáo sai, CSPRICE không mất dữ liệu
   vì `insertWholesalePrice()` tự upsert idempotent). Đã vá: gộp 2 lệnh vào
   1 giao dịch SQL duy nhất (`advanceQueueItem()`) — hoặc cả 2 cùng thành
   công, hoặc cả 2 cùng rollback.
4. **Job có thể treo mãi RUNNING nếu bước chốt cuối lỗi thoáng qua**: trước
   đây chỉ có 1 cơ chế tự phục hồi job "mồ côi" (hàng đợi đã rút hết nhưng
   chưa chốt xong) chạy DUY NHẤT lúc server khởi động — nếu bước chốt lỗi
   do SQL thoáng qua (không crash tiến trình), job kẹt ở "RUNNING"/"100%"
   trên giao diện tới tận lần restart/deploy kế tiếp. Đã vá: cơ chế này giờ
   cũng tự chạy lại ở CUỐI MỖI lượt rút hàng đợi (được "đánh thức" mỗi 5
   giây như mục 2) — tự thử chốt lại ngay, không cần đợi restart.

**1 điểm THẤP đã ghi nhận, CHƯA xử lý (không chặn merge)**: chưa có cơ chế
dọn/xoá các job đã `DONE` lâu ngày khỏi `dbo.DsmartPriceApplyJobs` — bảng
này sẽ phình dần theo thời gian (khác `dbo.DsmartPriceApplyQueue`, luôn
rỗng sau khi job xong). Tốc độ phình chậm (1 dòng/lượt "Ghi", không phải
1 dòng/dòng dữ liệu) nên chưa cấp bách — nếu cần, bổ sung sau bằng 1 job
dọn định kỳ tương tự các job dọn dữ liệu cũ khác đã có trong hệ thống.

**Thao tác deploy**: chạy lại `server/sql/schema.sql` (tạo mới 2 bảng
`dbo.DsmartPriceApplyJobs` + `dbo.DsmartPriceApplyQueue`, script tự bọc
`IF OBJECT_ID(...) IS NULL` nên an toàn chạy lại nhiều lần) + copy code +
`pm2 restart`. Không có biến `.env` mới, không có `dependencies` mới.

**Vá thêm ngay sau khi merge (v32.17) — LỖI THẬT phát hiện qua chụp ảnh
demo Playwright THẬT (không phải test logic thuần)**: khung "1. Thêm Giá
Mới" (chứa đúng cái nút hiện chữ tiến độ "⏳ Đang xử lý...") bị ẩn NGAY khi
job vừa tạo xong (dòng code giữ y hệt bản ĐỒNG BỘ cũ, nơi việc ẩn diễn ra
SAU KHI ghi xong hoàn toàn — nhưng với job NỀN mới, lúc đó job còn CHƯA
chạy xong) — khiến người dùng THẬT không bao giờ thấy được dòng tiến độ
vừa thêm theo đúng yêu cầu, dù code vẫn cập nhật đúng ở tầng DOM (chỉ là bị
ẩn, không hiện ra). Bộ test Playwright trước đó không bắt được vì chỉ đọc
`textContent` qua DOM (không kiểm tra phần tử có THỰC SỰ hiển thị hay
không) — đã bổ sung thêm kiểm tra `isVisible()` vào
`tests/test-dsmart-price-ui.js` để tránh tái diễn. Đã vá: dời việc ẩn khung
xem trước xuống đúng lúc job THẬT SỰ kết thúc (DONE hoặc bỏ cuộc do mất
kết nối liên tục), không ẩn ngay lúc vừa tạo job nữa. Thao tác deploy: chỉ
copy code + `pm2 restart`, không đổi gì khác.

**Vá KHẨN tiếp theo (v32.18) — LỖI THẬT PRODUCTION xảy ra NGAY SAU KHI
deploy v32.16, người dùng báo cáo kèm log PM2 thật + ảnh chụp lỗi**: "Ghi"
file lớn (906 dòng) báo "Đã có lỗi xảy ra, vui lòng thử lại sau", log PM2
ghi rõ `⛔ POST /api/dsmart-price/apply-jobs lỗi: Violation of PRIMARY KEY
constraint 'PK_DsmartPriceApplyQueue'. Cannot insert duplicate key...`
(xuất hiện gần như cùng lúc ở 2 tiến trình PM2 khác nhau, mỗi lần 1 giá trị
Id trùng khác nhau). **Nguyên nhân gốc**: `genId()`
(`lib/dsmartPriceApplyQueueStore.js`, `Date.now() + random(0-999)`) chỉ có
ĐÚNG 1000 "khe" mỗi mili-giây — `createJob()` trước đó gọi `genId()` RIÊNG,
NGẪU NHIÊN cho MỖI DÒNG trong vòng lặp nạp hàng đợi (hàng trăm/nghìn dòng,
mỗi dòng chỉ 1 round-trip SQL rất nhanh, dễ rơi vào CÙNG 1 mili-giây dưới
tải thật) — xác suất 2 dòng TRÙNG id tăng vọt theo bài toán sinh nhật, retry
(5 lần/dòng, vẫn CÙNG nguồn entropy hẹp) không đủ cứu khi cả cụm dòng cùng
mili-giây tiếp tục đụng nhau ở MỌI lần thử lại. **Đã vá**: sinh 1
`queueIdBase` DUY NHẤT cho CẢ job (1 lần, trước vòng lặp) rồi mỗi dòng dùng
`queueIdBase + chỉ số dòng` — đảm bảo TUYỆT ĐỐI (không phụ thuộc ngẫu
nhiên) không trùng GIỮA CÁC DÒNG CỦA CÙNG 1 job (nguồn va chạm chính với
job lớn). Khi đụng hàng với job KHÁC (hiếm hơn nhiều — 2 job tạo gần như
đồng thời), retry cộng thêm bước nhảy ngẫu nhiên LỚN (tới 1 triệu) để thoát
hẳn khỏi vùng đang dày đặc. Có test riêng `tests/test-dsmart-apply-queue-id-collision.js`
test TRỰC TIẾP `createJob()` thật (không mock lại toàn bộ) qua 1 "CSDL
trong bộ nhớ" tự ép buộc ràng buộc PK giống SQL Server thật, ở kịch bản ĐỐI
KHÁNG NHẤT (đóng băng `Date.now()`/`Math.random()` buộc mọi genId() ngây
thơ sẽ trùng 100%) — xác nhận tái hiện ĐÚNG lỗi thật trên bản cũ và hoàn
toàn hết lỗi trên bản đã vá, chạy lặp lại nhiều lần không flaky. Thao tác
deploy: chỉ copy code + `pm2 restart`, không đổi `schema.sql`/`.env`/
`dependencies`.

## 6ar. LỖI THẬT đã vá: Hub "✅ Phê Duyệt" mất dấu hồ sơ Đăng Ký Xe đã duyệt ngay khi lái xe xác nhận chuyến (12/2026)

Người dùng báo cáo (kèm ảnh chụp): đã duyệt vài phiếu "🚗 Đăng Ký Xe" nhưng
lọc "Đã duyệt" ở Hub "✅ Phê Duyệt" (tổng hợp mọi module) chỉ thấy hồ sơ
"📂 Tài liệu", không thấy phiếu xe nào, dù module Đăng Ký Xe gốc xác nhận rõ
đã qua bước duyệt (trạng thái "LX Đã Xác Nhận Chuyến"/"Hoàn Thành").

**Nguyên nhân**: `getMyProcessedApprovals()` (`public/js/core-approvalhub.js`)
— mục "Hồ Sơ Đã Xử Lý" chỉ nhận hồ sơ đang Ở ĐÚNG `status==='APPROVED'`
theo nghĩa đen. Nhưng Đăng Ký Xe sau khi duyệt KHÔNG dừng ở đó — tự động
chuyển tiếp qua `IN_PROGRESS` (lái xe xác nhận chuyến, xảy ra RẤT NHANH sau
khi duyệt) → `AWAITING_EVALUATION` (chờ đánh giá) → `COMPLETED` (hoàn
thành), và có thể `CANCELLED` (hủy chuyến SAU KHI đã duyệt). Ngay khi status
đổi khỏi `APPROVED`, hồ sơ "biến mất" khỏi mục "Đã duyệt" dù người dùng ĐÃ
THẬT SỰ duyệt nó — CÙNG DẠNG lỗi đã vá trước đó cho "📦 Vận Hành - Đặt
Hàng" (`operationOrders`, xem chú thích `matchStatuses` ngay tại định nghĩa
`addProcessedItems()` trong cùng file) nhưng chưa từng áp dụng cho Đăng Ký
Xe.

**Đã vá**: thêm `matchStatuses: ['APPROVED', 'IN_PROGRESS',
'AWAITING_EVALUATION', 'COMPLETED', 'CANCELLED']` cho lượt gọi
`addProcessedItems(DB.carRegs, ...)` khi đang lọc "Đã duyệt" — mục "Đã Từ
Chối" không đổi gì (hồ sơ bị từ chối luôn dừng hẳn, không có bước tiếp
theo). Rà soát độc lập xác nhận: không module nào khác trong cùng hàm có
lỗi tương tự (mọi module khác dừng hẳn ở APPROVED, không tự chuyển tiếp
status); phát hiện phụ (không liên quan lỗi này, không xử lý đợt này) —
2 lượt gọi `addProcessedItems()` cho "QLDA - Mở Mới/Sửa Chữa Siêu Thị" đã
thành code chết từ khi 2 luồng đó bị gỡ phê duyệt hoàn toàn (status đi
thẳng APPROVED lúc tạo, không qua `history` do người dùng duyệt) — vô hại,
chỉ là tính năng "Đã Xử Lý" không còn tác dụng cho 2 module đó.

Test riêng `tests/test-carreg-approval-hub-processed-status.js` gọi TRỰC
TIẾP `getMyProcessedApprovals()` thật qua Playwright, xác nhận tái hiện
đúng lỗi thật trên bản cũ (chỉ còn thấy hồ sơ vẫn giữ nguyên APPROVED, mất
hết IN_PROGRESS/AWAITING_EVALUATION/COMPLETED/CANCELLED) và hết lỗi trên
bản đã vá, kèm đối chứng: hồ sơ bị từ chối không lẫn vào, hồ sơ do người
KHÁC duyệt không bị lộ. Thao tác deploy: chỉ copy code + `pm2 restart`,
không đổi `schema.sql`/`.env`/`dependencies`.

## 6as. Tiếp tục rà soát Hub "✅ Phê Duyệt" (sau mục 6ar) — thêm 2 module cùng lỗi: "📅 Phòng Họp" + "💬 Góc Chia Sẻ" (12/2026)

Sau khi vá mục "6ar" (Đăng Ký Xe), người dùng hỏi tiếp: "còn module nào
khác bị mất không vì có nhiều module có phê duyệt". Rà soát lại TOÀN BỘ
~13 nhánh của `getMyProcessedApprovals()` (2 lượt độc lập — lượt 2 do 1
agent review khác làm LẠI TỪ ĐẦU, không tin suông kết luận lượt 1), phát
hiện thêm đúng 2 lỗi CÙNG DẠNG (status tự chuyển tiếp/bị người khác đổi
SAU KHI đã duyệt, trong khi Hub chỉ lọc nghĩa đen `status==='APPROVED'`):

1. **"📅 Phòng Họp"**: `routes/meetingActions.js` cho phép huỷ 1 lịch
   HỌP TỪ CẢ `PENDING` LẪN `APPROVED` (khác hẳn Mua Bán/Sửa Chữa/VPP/
   Giấy Phép — các module đó CHỈ cho huỷ từ `PENDING`) — lịch đã duyệt rồi
   bị huỷ sau đó (do người tạo, hoặc người có quyền `meetingCancel`) sẽ
   "biến mất" khỏi "Đã duyệt" dù người dùng ĐÃ THẬT SỰ duyệt nó.
   `approvedBy`/`approvedAt` KHÔNG bị xoá khi huỷ. Đã vá: nới điều kiện
   lọc thành `status==='APPROVED' || status==='CANCELLED'`.
2. **"💬 Góc Chia Sẻ"** (internalPosts, type SHARE): `hideInternalPost()`
   (`lib/recordActions.js`) cho phép ẨN 1 bài ĐÃ DUYỆT
   (`status: 'APPROVED' -> 'HIDDEN'`), KHÔNG xoá `approvedBy`/`approvedAt`
   — bài bị ẩn sau khi duyệt cũng "biến mất" khỏi "Đã duyệt" của người đã
   duyệt nó. Đã vá: coi `HIDDEN` là 1 biến thể của `APPROVED` khi đang lọc
   "Đã duyệt" (chỉ áp dụng cho type SHARE, đúng phạm vi nhánh đó — REJECTED
   không có trạng thái HIDDEN tương ứng).

**2 phát hiện CỐ Ý CHƯA vá ở đợt này** (đưa vào backlog, không phải lỗi kỹ
thuật đơn thuần):
- **"🏷️ Hỗ Trợ IT - Duyệt giá"** (itPriceApprovals): khi 1 đề xuất ĐÃ
  duyệt xong bị "Từ chối khẩn cấp" sau đó (`approveItPriceEmergencyReject()`),
  hồ sơ chuyển hẳn sang `REJECTED` — người đã duyệt gốc không còn thấy hồ
  sơ này ở CẢ "Đã duyệt" lẫn "Đã từ chối" (dòng lịch sử REJECTED mang tên
  người ra quyết định khẩn cấp, không phải người duyệt gốc). Khác hẳn 3
  lỗi trên (nơi "đã duyệt" vẫn là sự thật lịch sử không đổi) — ở đây tình
  huống là "duyệt rồi bị LẬT NGƯỢC bởi 1 quyết định độc lập khác", cần
  người dùng xác nhận hướng xử lý nghiệp vụ (giữ ẩn như hiện tại, hay hiện
  kèm nhãn phụ "đã bị từ chối khẩn cấp sau đó" để không gây hiểu lầm
  ngược) trước khi sửa.
- **"💰 Thanh toán"** (paymentRequests): "Yêu cầu bổ sung"
  (`requestPaymentInfo()`) sau khi đã duyệt chuyển status về `NEED_INFO`
  tạm thời (không xoá `approvedBy`) — hồ sơ tạm biến mất khỏi "Đã duyệt"
  nhưng TỰ PHỤC HỒI khi được duyệt lại xong (ghi đè đúng `approvedBy` mới
  nhất). Mức độ thấp (tạm thời, tự lành), không cấp bách.

Test riêng (mở rộng `tests/test-carreg-approval-hub-processed-status.js`,
cùng file với mục "6ar") — tổng 16 kịch bản, có đối chứng cho CẢ 2 module
mới + xác nhận tái hiện đúng lỗi thật trên bản cũ. Thao tác deploy: chỉ
copy code + `pm2 restart`, không đổi `schema.sql`/`.env`/`dependencies`.

## 6at. Giá Bán Buôn: thêm quyền riêng "📡 Xem Hàng Đợi Tự Động Thử Lại" cho Hỗ Trợ IT, không cần cấp admin đầy đủ (12/2026)

Theo yêu cầu người dùng ("Tôi muốn thêm phân quyền xem hàng đợi để IT có
thể biết được ko?"): màn "📡 Hàng Đợi Tự Động Thử Lại" (xem mục "6ai" —
`dbo.DsmartStoreFanOutRetryQueue`, ghi nhận các lượt gửi giá xuống siêu
thị bị lỗi/đang chờ hệ thống tự thử lại) trước đây CHỈ admin xem được.
Từ nay, admin có thể cấp riêng quyền `itSupportPriceViewRetryQueue`
(Nhân Sự → Phân Quyền → cây quyền, khối "💰 Cài Đặt Giá Bán Buôn") cho 1
nhân viên IT để họ tự theo dõi tiến độ đồng bộ xuống siêu thị, KHÔNG cần
cấp quyền Quản Trị Viên đầy đủ.

**Thiết kế đã xác nhận với người dùng: quyền này CHỈ BỔ SUNG, không đứng
độc lập** — nghĩa là quyền `itSupportPriceViewRetryQueue` CHỈ có tác dụng
với người ĐÃ có quyền `itSupportPriceWriteDsmart` (hoặc admin) từ trước
(tức ĐÃ vào được module "💰 Cài Đặt Giá Bán Buôn"). Nếu admin lỡ cấp CHỈ
riêng quyền này cho 1 người KHÔNG có `itSupportPriceWriteDsmart`/admin,
người đó vẫn KHÔNG vào được module (không đổi gì ở tầng vào module/sub-tab
"💰 Cài Đặt Giá Bán Buôn") — lý do: tránh 1 giao diện "nửa vời" (vào được
module nhưng phải ẩn riêng từng mục Thêm Giá Mới/Quản Lý/Lịch Sử/Báo Cáo
không thuộc phạm vi "xem hàng đợi"), giữ đúng tinh thần "cẩn thận, đơn
giản, không ảnh hưởng phần khác" của hệ thống.

Phạm vi thay đổi:
- `routes/dsmartWholesalePrice.js` — `GET /retry-queue` giờ chấp nhận
  `admin` HOẶC `itSupportPriceViewRetryQueue` (trước đây CHỈ admin). Gate
  module-level (`router.use()`, chặn toàn bộ route khác của module) GIỮ
  NGUYÊN không đổi — vẫn yêu cầu `admin`/`itSupportPriceWriteDsmart`.
- `public/js/module-itsupport-dsmartprice.js` — nút "📡 Hàng Đợi Tự Động
  Thử Lại" (đổi tên, bỏ hậu tố "(Admin)") hiện cho `admin` HOẶC
  `itSupportPriceViewRetryQueue`; 4 nút admin còn lại cùng hàng (Cấu Hình
  Kết Nối/API Đối Tác/Kết Nối Siêu Thị/Giám Sát Kết Nối — chứa thông tin
  hạ tầng/mật khẩu nhạy cảm hơn) GIỮ NGUYÊN CHỈ admin.
- Cây phân quyền (`public/fragments/systemSection.html` +
  `collectPermsFromForm()`/`populatePermsForm()` ở
  `module-admin-permtree.js`) + nhãn tiếng Việt duy nhất trong
  `PERM_KEY_VN_LABELS` (`module-admin-permgroups.js`) — theo đúng quy ước
  bắt buộc mỗi khi thêm quyền mới.

Test: mở rộng `tests/test-dsmart-wholesale-price.js` (4 kịch bản mới xác
nhận đúng thiết kế "chỉ bổ sung" — bao gồm trường hợp CHỈ có
`itSupportPriceViewRetryQueue` mà KHÔNG có `itSupportPriceWriteDsmart`/
admin vẫn bị chặn ở module gate) + `tests/test-dsmart-price-ui.js` (3
kịch bản Playwright THẬT xác nhận nút ẩn/hiện đúng theo quyền, cấp rồi gỡ
lại không bị kẹt). Thao tác deploy: chỉ copy code + `pm2 restart`, không
đổi `schema.sql`/`.env`/`dependencies`.

## 6au. LỖI THẬT PRODUCTION đã vá: "Thêm Giá Mới" nhiều dòng CÙNG 1 Mã Khách B2B tự tranh chấp khoá, gây timeout dây chuyền (12/2026)

Người dùng báo cáo thật (ảnh chụp màn hình): upload 1 file 34 dòng (xác
nhận CẢ 34 dòng CÙNG 1 Mã Khách B2B, chỉ khác Mã Sản Phẩm), 11/34 dòng
thành công nhưng **23/34 dòng lỗi** `Timeout: Request failed to complete
in 15000ms` — ngay cả SAU KHI đã có cơ chế cooldown HO (mục "6ao") đang
chạy.

**Nguyên nhân THẬT, KHÁC HẲN 2 sự cố trước ở cùng khu vực ("6am"/"6ap")**:
`PK_CSPRICE = (CUST_ID, SKU_ID)` khiến nhiều dòng CÙNG 1 Mã Khách B2B nằm
liền trang dữ liệu trên DSmart16. `runApplyQueueDrainLoop()` xử lý tối đa
`APPLY_ROW_CONCURRENCY=5` dòng **đồng thời trên toàn hệ thống, không phân
biệt khách hàng** — khi 1 file CHỈ có 1 khách hàng (rất phổ biến — 1 lượt
"Thêm Giá Mới" thường là giá của ĐÚNG 1 khách), 5 dòng cùng ghi đồng thời
cho CÙNG 1 khách tự TRANH CHẤP KHOÁ/TRANG với CHÍNH NHAU trên SQL Server
DSmart16 → timeout dây chuyền. Khác "6am" (đè pool/siêu thị, chỉ xảy ra
khi áp dụng ÍT siêu thị) — sự cố này xảy ra BẤT KỂ áp dụng cho bao nhiêu
siêu thị, chỉ phụ thuộc số khách hàng phân biệt trong batch đang chạy
đồng thời. Cooldown HO (mục "6ao") chỉ giúp các dòng SAU trong cooldown
bỏ qua NHANH hơn (đỡ tốn 15s vô ích), **KHÔNG giúp dòng nào ghi THÀNH
CÔNG** — gốc vấn đề (tự tranh chấp) vẫn còn nguyên.

**Cách vá** (phạm vi hẹp, rút kinh nghiệm 2 sự cố thật "6am"/"6ap" ở cùng
khu vực — KHÔNG đổi `APPLY_ROW_CONCURRENCY`/`pool.max` nào, chỉ đổi CÁCH
CHỌN dòng để chạy đồng thời): `runApplyQueueDrainLoop()`
(`routes/dsmartWholesalePrice.js`) rút 1 "cửa sổ" ứng viên LỚN HƠN
(`APPLY_ROW_CONCURRENCY × SAME_CUST_ID_CONCURRENCY_WINDOW = 5×8 = 40`),
rồi chỉ chọn tối đa 5 dòng **KHÔNG TRÙNG Mã Khách B2B nào trong CÙNG 1
lượt đồng thời** — dòng cùng khách hàng với 1 dòng đã chọn bị để dành cho
lượt rút KẾ TIẾP (không xử lý, không xoá khỏi hàng đợi ở lượt này). Khác
khách hàng vẫn chạy ĐỒNG THỜI như cũ — giữ nguyên lợi ích tốc độ cho
trường hợp phổ biến (file/nhiều job cùng lúc có nhiều khách hàng khác
nhau). File CHỈ 1 khách hàng (như sự cố vừa báo) tự động chuyển sang xử
lý TUẦN TỰ hoàn toàn — chậm hơn chạy song song nhưng loại bỏ hẳn nguồn
gốc tranh chấp khoá, không còn 15s timeout vô ích cho từng dòng.

**Test**: thêm 2 kịch bản "probe" vào `tests/test-dsmart-apply-queue.js`
(mirror cơ chế probe đã dùng ở mục "6ak" — mock `insertWholesalePrice()`
tự treo lại, chỉ resolve khi test chủ động release, CHỨNG MINH THẬT số
lệnh cùng "đang treo" thay vì chỉ tin cấu trúc code):
1. 10 dòng CÙNG 1 Mã Khách B2B → xác nhận KHÔNG BAO GIỜ có >1 lệnh cùng
   đang treo (tuần tự hoàn toàn), vẫn ghi ĐỦ cả 10 dòng.
2. 10 dòng, 5 Mã Khách B2B khác nhau (2 dòng/khách) → xác nhận VẪN chạy
   đồng thời đúng 5 dòng/lượt như cũ (không giảm tốc oan cho trường hợp
   phổ biến).

Tự xác nhận cả 2 kịch bản THẬT SỰ phát hiện được regression: tạm `git
stash` riêng bản vá route (giữ nguyên bản test mới) → kịch bản 1 FAIL
đúng như kỳ vọng (5 lệnh cùng đang treo thay vì 1); khôi phục bản vá →
PASS. Hồi quy toàn bộ 7 file test Giá Bán Buôn liên quan + Playwright
`test-dsmart-price-ui.js` (93 kịch bản), không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6av. Giá Bán Buôn: thêm "📡 Tiến Độ Từng Siêu Thị" — theo dõi SỐNG trong lúc job "Thêm Giá Mới" đang chạy (12/2026)

Theo yêu cầu người dùng (sau khi thảo luận về sự cố mục "6au"): ban đầu
đề xuất đẩy tuần tự từng siêu thị (xong hết 1 siêu thị mới sang siêu thị
kế) để dễ kiểm soát hơn — nhưng xác nhận lại lý do THẬT là "muốn kiểm
soát/theo dõi dễ hơn", KHÔNG phải do nghẽn mạng/VPN. Vì tuần tự từng
siêu thị sẽ làm CHẬM HẲN tổng thời gian (hiện tại 34 siêu thị chạy SONG
SONG, mỗi siêu thị có CSDL/pool riêng độc lập — tổng thời gian ≈ siêu thị
chậm nhất; tuần tự sẽ thành ≈ TỔNG CỘNG cả 34 siêu thị), đã thống nhất
phương án nhẹ hơn: **giữ nguyên cơ chế chạy song song, chỉ thêm 1 lớp
HIỂN THỊ tiến độ từng siêu thị SỐNG** trong lúc job đang chạy.

**Thiết kế**:
- Bảng mới `dbo.DsmartPriceApplyJobStoreProgress` (1 dòng/(JobId, StoreId))
  — `DoneCount`/`FailCount`/`LastError` cộng dồn Ở TẦNG SQL (`SET x = x +
  @delta`, không đọc-rồi-ghi ở tầng Node) để an toàn dưới tải đồng thời
  (nhiều dòng CÙNG job, KHÁC khách hàng, vẫn có thể chạm CÙNG 1 siêu thị
  gần như đồng thời — xem mục "6au").
- `recordStoreProgress(jobId, storeResults)` (`lib/dsmartPriceApplyQueueStore.js`)
  — gọi **fire-and-forget** (bọc CẢ try/catch lẫn `.catch()`) ngay cạnh
  `retryQueueStore.enqueueFailedStores()` đã có trong
  `runApplyQueueDrainLoop()` — lỗi ở đây KHÔNG được làm hỏng/chậm việc áp
  giá thật, chỉ ảnh hưởng bảng tiến độ hiển thị. BATCH theo CẢ
  `storeResults` của 1 dòng (1 UPDATE qua `INNER JOIN (VALUES...)` + tối đa
  1 SELECT + INSERT CHỈ cho siêu thị thật sự MỚI xuất hiện) — KHÔNG làm 1
  round-trip SQL/siêu thị (file áp "Tất Cả" 30-40 siêu thị sẽ tự tạo tải dư
  thừa không cần thiết lên CHÍNH CSDL nội bộ của app nếu làm vậy).
- `GET /apply-jobs/:id` trả thêm `storeProgress: [...]` (LUÔN có, cả lúc
  RUNNING lẫn DONE — khác `storeTotalCount`/`storeDoneCount`/`storeFailures`
  vốn CHỈ có nghĩa lúc job đã chốt xong).
- Client (`module-itsupport-dsmartprice.js`) — khung mới
  `#dsmartPriceStoreProgressWrap` (ẩn mặc định, hiện khi có dữ liệu, tự
  ẩn lại khi job DONE) hiện bảng từng siêu thị (mã/tên, số dòng thành
  công/lỗi, lỗi gần nhất) cập nhật mỗi lượt poll 2 giây như các phần khác
  của màn tiến độ.

**Test**: file mới `tests/test-dsmart-apply-store-progress.js` (9 kịch
bản, test TRỰC TIẾP `recordStoreProgress()`/`listStoreProgress()` qua giả
lập `../db` thực sự ép buộc PK — bao gồm 1 kịch bản RACE CONDITION THẬT:
2 lượt gọi đồng thời cùng chạm 1 siêu thị MỚI của CÙNG job, xác nhận
KHÔNG mất cập nhật của bên nào nhờ bắt lỗi PK rồi tự UPDATE lại; tự xác
nhận kịch bản này THẬT SỰ phát hiện regression bằng cách tạm vô hiệu hoá
nhánh bắt lỗi rồi khôi phục lại ngay). Mở rộng `tests/test-dsmart-apply-
queue.js` (2 kịch bản — route gọi đúng hàm, GET trả đúng storeProgress) +
`tests/test-dsmart-price-ui.js` (4 kịch bản Playwright thật — khung
ẩn/hiện đúng lúc, số liệu đúng, không lộ ra ngoài lúc chưa có job/sau khi
job đã xong). Hồi quy toàn bộ 7 file test liên quan (303 kịch bản) +
Playwright 98 kịch bản, không lỗi. CSP sweep sạch.

**Thao tác deploy**: cần chạy lại `sql/schema.sql` (bảng mới
`dbo.DsmartPriceApplyJobStoreProgress`, script tự bọc
`IF OBJECT_ID(...) IS NULL`, an toàn chạy lại nhiều lần) + copy code +
`pm2 restart`. Không đổi `.env`/`dependencies`.

## 6aw. Giá Bán Buôn: gọn lại hàng nút Admin (⚙️🌐🏬📡) sau khi thêm khối "Tiến Độ Từng Siêu Thị" (12/2026)

Theo yêu cầu người dùng (ảnh chụp mobile, 5 nút full chữ + hậu tố
"(Admin)" lặp lại 4 lần tràn lộn xộn 3 dòng): bỏ hậu tố "(Admin)" lặp lại
trên CHỮ của 4 nút `⚙️ Cấu Hình Kết Nối`/`🌐 API Đối Tác` (rút ngắn luôn
từ "Cấu Hình API Đối Tác", cùng tinh thần gọn chữ)/`🏬 Kết Nối Siêu Thị`/
`📡 Giám Sát Kết Nối` (vẫn CHỈ admin thấy được — phần quyền hạn/ẩn-hiện
không đổi gì, chỉ gọn phần CHỮ hiển thị), thay bằng `title="Chỉ Admin"`
(tooltip hover) + rút gọn padding/cỡ chữ
(`text-[11px] px-2 py-1` thay vì `text-xs px-2.5 py-1.5`) cho cả 5 nút
(kể cả "📡 Hàng Đợi Tự Động Thử Lại" không còn chỉ-admin từ mục "6at") —
còn gọn còn 2 dòng trên màn hình điện thoại thay vì tràn 3 dòng.

Cũng xác nhận lại với người dùng: khối "📡 Tiến Độ Từng Siêu Thị" (mục
"6av") KHÔNG cần thêm quyền riêng — đã tự động chỉ hiện cho người có
`itSupportPriceWriteDsmart` (người up giá) vì nằm ngay trong màn họ đang
dùng để up, không cần thêm lớp quyền nào khác.

**Test**: không cần kịch bản mới (chỉ đổi CHỮ/class CSS hiển thị, không
đổi hành vi/id/data-op/quyền hạn nào) — hồi quy lại
`tests/test-dsmart-price-ui.js` (98 kịch bản, các kịch bản cũ chỉ kiểm
`isVisible`/id phần tử, không kiểm nguyên văn chữ "(Admin)" nên không bị
ảnh hưởng), CSP sweep sạch. Tự chụp ảnh demo qua Playwright (mobile
390×844) gửi người dùng xác nhận trước khi merge.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6ax. Đào Tạo: thêm cột "Mã Nhân Viên" vào Excel "Kết Quả Đào Tạo" (12/2026)

Theo yêu cầu người dùng (ảnh chụp modal "👥 Kết quả" của 1 lớp đào tạo
thật): "thêm phần mã nhân viên nhé, thì để cho bên đào tạo họ biết nhân
viên nào đạt điểm bao nhiêu". `exportTrainingResultsExcel()`
(`public/js/module-internalcomms-daotao.js`) trước đây xuất 6 cột (Tên
Học Viên/Phòng Ban/Trạng Thái/Điểm/Thời Gian Đăng Ký/Thời Gian Có Kết
Quả) — `dbo.TrainingRegistrations` KHÔNG tự lưu Mã Nhân Viên (chỉ có
`creator` = username snapshot lúc đăng ký), nên phải tra NGOÀI qua
`GET /api/hr-profile/employee-directory` (route nhẹ DÙNG CHUNG đã có sẵn
cho các màn khác — Hợp Đồng Lao Động/Công Hợp/Onboarding-Offboarding,
xem `routes/employeeProfile.js`), khớp theo username.

**Phạm vi thay đổi**:
- `canReadEmployeeDirectory()` (`routes/employeeProfile.js`) — thêm
  `trainingManage`/`trainingInstruct` vào danh sách quyền được đọc danh
  bạ nhẹ này, đúng tinh thần đã ghi tại route: "mỗi lần có module KHÁC
  cần tra cứu nhẹ, chỉ thêm ĐÚNG quyền của module đó, không mở rộng tràn
  lan" — KHÔNG bypass cho `admin` thường (route này xác nhận từ trước
  KHÔNG tự động cho admin, xem test `tests/test-hr-profile.js`).
- `exportTrainingResultsExcel()` — thêm cột ĐẦU TIÊN "Mã Nhân Viên" (tra
  qua `r.creator` username), còn 6 cột cũ GIỮ NGUYÊN thứ tự. Lỗi/không có
  quyền đọc danh bạ (VD mạng chập chờn, hoặc quyền vừa bị thu hồi giữa
  chừng) → CHỈ để trống cột Mã Nhân Viên, KHÔNG chặn xuất 6 cột còn lại
  (fail-soft, đúng tinh thần route nhẹ không được làm hỏng chức năng
  chính). Học viên chưa liên kết tài khoản với Hồ Sơ Nhân Sự nào (username
  không có trong danh bạ) → Mã Nhân Viên để trống, không lỗi/crash.

**Test**: file mới `tests/test-training-results-employee-code.js` (11
kịch bản, harness độc lập — static server + stub `window.fetch` tối
giản, gọi thẳng `exportTrainingResultsExcel()` thật) — xác nhận đúng cột/
thứ tự, khớp đúng Mã Nhân Viên theo username, để trống khi chưa liên kết
hồ sơ, vẫn xuất đủ khi route danh bạ bị 403, và KHÔNG ảnh hưởng hành vi
lọc dòng CANCELLED đã có từ trước. Tự xác nhận test bắt được regression
(tạm xoá logic tra cứu, 2 kịch bản khớp Mã Nhân Viên FAIL đúng như kỳ
vọng; khôi phục lại PASS). Mở rộng `tests/test-hr-profile.js` (2 fixture
mới `TRAINING_MGR`/`TRAINING_INSTRUCTOR`, xác nhận cả 2 tra được danh bạ
qua quyền mới, admin thường vẫn bị chặn như cũ) — 33/33. Hồi quy
`test-internal-training.js` (56/56), `test-training-report-full.js`
(8/8), `test-admin-users-permgroups.js` (180/180),
`test-people-multiselect-bulk-paste.js` (11/11) — không lỗi. CSP sweep
sạch.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6ay. DSmart Giá Bán Buôn: "📡 Hàng Đợi Tự Động Thử Lại" đồng bộ bổ sung thành
công → cập nhật lại "📊 Báo Cáo" + "2. Quản Lý Giá Đã Hết Hạn" (12/2026)

Theo yêu cầu người dùng (ảnh chụp "3. Lịch Sử Thao Tác" một lượt Ghi 50
dòng, "31/34 siêu thị" — 3 siêu thị còn lại lỗi mạng lúc ghi, đã tự rơi
vào hàng đợi tự động thử lại): khi hàng đợi này SAU ĐÓ tự thử lại và
THÀNH CÔNG cho 1 vài siêu thị, hệ thống TRƯỚC ĐÂY chỉ gửi email thông báo
("📡 Hàng Đợi Tự Động Thử Lại" → `notifyDsmartPriceRetryBatch()`) mà
KHÔNG cập nhật lại bất kỳ dữ liệu hiển thị nào khác — "📊 Báo Cáo" vẫn
đứng mãi ở "31/34", và "2. Quản Lý Giá Đã Hết Hạn" (tra theo
`dsmartWholesalePriceEntries.history[].storeResults`) vẫn hiện siêu thị
đó là lỗi, dù CSPRICE của siêu thị đó thực tế ĐÃ CÓ giá đúng từ lâu.

**Quyết định thiết kế (người dùng xác nhận qua AskUserQuestion)**: THÊM
1 dòng MỚI vào "📊 Báo Cáo" ghi nhận đợt đồng bộ bổ sung, **KHÔNG sửa lại
số liệu lượt Ghi cũ** (lịch sử là nhật ký, không sửa lại — đúng quy ước
đã áp dụng xuyên suốt hệ thống). Lý do kỹ thuật thêm: hàng đợi tự động
thử lại (`dbo.DsmartStoreFanOutRetryQueue`) KHÔNG lưu liên kết ngược tới
đúng dòng `dsmartPriceApplyLogs` gốc (chỉ có `entryId`/`storeId`), nên
sửa lại số liệu cũ sẽ cần thiết kế lại lớn hơn nhiều — không cần thiết so
với lợi ích, vì "thêm dòng mới" vẫn cho thấy đầy đủ toàn bộ quá trình.

**Phạm vi thay đổi** (`jobs/dsmartRetryStoreFanOutQueue.js`):
- `markEntryStoreFixedByRetry(entryId, storeId, storeCode, storeName)` —
  dùng `withLockedRecordForCollection('dsmartWholesalePriceEntries', ...)`
  để cập nhật ĐÚNG `storeResults` của siêu thị vừa retry thành công trong
  `history[]` (lượt GẦN NHẤT) của entry đó sang `ok:true` kèm dấu thời
  gian `fixedByAutoRetryAt` — CHỈ đúng siêu thị đó, các siêu thị khác
  trong cùng `storeResults` giữ nguyên. Entry đã bị xoá/dọn trong lúc chờ
  (hiếm, do `revalidateQueueItem()` đã chặn từ trước khi tới bước này) →
  bắt lỗi, ghi log cảnh báo, KHÔNG chặn các dòng khác trong lượt retry.
- `recordDsmartPriceRetrySuccessLog(succeededItems)` — ghi 1 dòng MỚI
  vào `dsmartPriceApplyLogs` với `sourceAction:'AUTO_RETRY'`, `actor:
  'SYSTEM'`, `totalRows`/`successCount` = số dòng đã tự đồng bộ bổ sung
  thành công trong lượt chạy này, `storeTotalCount`/`storeDoneCount` =
  số SIÊU THỊ KHÁC NHAU đã fix được (1 siêu thị có thể fix nhiều Mã Khách
  B2B/Mã Sản Phẩm), kèm `retryItems[]` (action/custId/skuId/storeCode chi
  tiết từng dòng) để hiển thị. **CHỈ gọi khi có ít nhất 1 dòng thành công**
  (`succeededItems.length` — giữ đúng hành vi cũ: hàng đợi chỉ còn lỗi/bỏ
  qua thì KHÔNG gửi email, giờ cũng KHÔNG ghi gì vào Báo Cáo).
- `public/js/module-itsupport-dsmartprice-report.js`:
  `dsmartPriceReportSourceLabel()` thêm nhãn "🔄 Tự Đồng Bộ Bổ Sung" cho
  `sourceAction='AUTO_RETRY'` (trước đây sẽ rơi nhầm vào nhãn mặc định
  "📤 Nộp File"). Cột "Ghi Chú" (cả bảng hiển thị `renderDsmartPriceReportLogs()`
  lẫn file xuất Excel `exportDsmartPriceReportLogsExcel()`) hiện thêm chi
  tiết `Mã Khách B2B/Mã Sản Phẩm → Mã Siêu Thị` của đúng dòng AUTO_RETRY
  đó, qua hàm mới `dsmartPriceReportRetryNoteText()`.

**Tác động "2. Quản Lý Giá Đã Hết Hạn"**: đã xác nhận trước khi sửa —
`jobs/dsmartAutoDeleteExpiredPrices.js` dùng `targetStoreIds` (KHÔNG
dùng `storeResults` cũ) để quyết định xoá ở siêu thị nào, nên trước bản
vá này đây CHỈ là vấn đề hiển thị sai (không phải rủi ro xoá nhầm/xoá
sót dữ liệu) — bản vá sửa đúng phần hiển thị, không đổi logic xoá.

**Test**: mở rộng `tests/test-dsmart-price-notify-retry.js` (39→44 kịch
bản) — thêm fixture entry CJOB1 có `history[].storeResults` với ST01
lỗi/ST99 đã ok sẵn, xác nhận sau khi job retry thành công: ST01 chuyển
`ok:true` kèm `fixedByAutoRetryAt`, ST99 (không liên quan) giữ nguyên
không đổi; xác nhận đúng 1 dòng MỚI ghi vào `dsmartPriceApplyLogs` với
đủ `sourceAction`/`totalRows`/`storeTotalCount`/`retryItems`; thêm 1
kịch bản riêng xác nhận lượt retry KHÔNG có dòng nào thành công (chỉ
lỗi/bỏ qua) → KHÔNG gửi email, KHÔNG ghi gì vào Báo Cáo (giữ đúng hành
vi cũ). Tự xác nhận test bắt được regression (tạm tắt 2 lệnh gọi
`markEntryStoreFixedByRetry()`/`recordDsmartPriceRetrySuccessLog()`, 3
kịch bản liên quan FAIL đúng như kỳ vọng; khôi phục lại 44/44 PASS). Hồi
quy đầy đủ các file dùng chung: `test-dsmart-wholesale-price.js`
(133/133), `test-dsmart-store-fanout.js` (44/44), `test-dsmart-apply-
queue.js` (14/14), `test-dsmart-apply-store-progress.js` (9/9),
`test-dsmart-price-ui.js` (98/98 Playwright thao tác thật) — không lỗi.
CSP sweep sạch.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6az. Chuẩn hoá hiển thị ngày dd/mm/yyyy toàn hệ thống (12/2026)

Theo yêu cầu người dùng (ảnh chụp "📋 Danh Sách Quy Trình" Onboarding/
Offboarding hiện ngày dạng ISO thô "2026-12-01" thay vì dd/mm/yyyy quen
thuộc như các module khác đã làm): "bạn xem xử lý phần onboarding và
offboarding thời gian theo định dạng giống các module khác là dd-mm-yyyy
nhé, còn module nào chưa đúng thì chỉnh lại giúp mình".

**Nguyên nhân**: nhiều màn hiển thị thẳng giá trị ngày lưu nội bộ (chuẩn
ISO `yyyy-mm-dd`, từ `<input type="date">`) ra bảng/chi tiết mà không quy
đổi — hệ thống ĐÃ CÓ sẵn khuôn quy đổi dd/mm/yyyy dùng ở vài nơi
(`formatDateVN()` cục bộ tại `module-baocaodinhky-nhap.js`,
`toDisplayDateVN()` ở `lib/employeeProfileImport.js` cho Excel xuất phía
server) nhưng CHƯA được dùng CHUNG, nhiều module khác bỏ sót.

**Giải pháp**: thêm `formatDateVN(value)` dùng CHUNG vào `core.js` (LUÔN
được tải, không như các file `module-*.js` khác chỉ tải lười theo tab) —
y hệt logic đã có (`toDisplayDateVN()`/`formatDateVN()` cũ): chỉ quy đổi
khi chuỗi khớp ĐÚNG mẫu ISO `yyyy-mm-dd`, chuỗi khác (dữ liệu cũ gõ tay,
rỗng, định dạng khác, chuỗi datetime `nowVN()`) trả nguyên văn, không
đoán/parse mù. Rà soát toàn bộ `public/js/*.js`, bọc `formatDateVN()`
quanh MỌI chỗ hiển thị (không phải ô nhập) các field ngày đã xác định là
ISO — **tuyệt đối KHÔNG đụng tới `value="..."` của bất kỳ
`<input type="date">` nào** (phải giữ nguyên ISO, đổi sẽ làm ô chọn ngày
hiện trống do trình duyệt từ chối giá trị sai chuẩn).

**Phạm vi sửa** (18 file, cùng 1 khuôn): `module-hrlifecycle.js` (bảng
"Danh Sách Quy Trình"/Xem chi tiết/"Việc Của Tôi"/Nhập Excel xem trước/
Xuất Excel — ĐÚNG màn người dùng báo lỗi), `module-hopdonglaodong.js`,
`module-hopdong.js`, `module-hrprofile.js`, `module-thanhtoan.js`,
`module-congviec.js`, `module-conghop.js`, `module-checklist.js`,
`module-bienbanhop.js`, `module-tailieu.js`, `module-itsupport-price.js`
(+ `itPriceExpiryLabel()`), `module-itsupport-renewal.js`,
`module-orgchart.js`, `module-vpp.js`, `module-vanhanh.js`,
`module-baocaodinhky-trinhchieu.js`, `module-baocaoquantri-preview.js`.

**Review độc lập phát hiện thêm 2 chỗ sót** (cùng loại lỗi gốc, bị bỏ sót
ở lần rà soát đầu vì không khớp từ khoá grep theo tên field *Date/
deadline): `module-hopdonglaodong.js` — `c.terminationDate` (ngày chấm
dứt hợp đồng, set bằng `todayISO()` ở `lib/laborContract.js`) hiện ISO
thô ở dòng "Lý do chấm dứt" trong modal chi tiết hợp đồng TERMINATED;
`module-congviec.js` — `p.newDeadline`/`t.pendingExtension.newDeadline`
(hạn mới đề nghị khi xin gia hạn công việc, từ `<input type="date">`
`#extReqNewDeadline`) hiện ISO thô ở cả modal "Duyệt yêu cầu gia hạn" lẫn
badge "⏳ Đang chờ duyệt gia hạn" trong modal chi tiết công việc. Cả 2 đã
được vá cùng khuôn `formatDateVN()`.

**Test**: file mới `tests/test-date-format-dmy.js` (Playwright thật, hạ
tầng `_harness-contract.js`) — 9 kịch bản unit `formatDateVN()` (ISO hợp
lệ, rỗng/null/undefined, đã đúng dd/mm/yyyy thì giữ nguyên, chuỗi tự do/
datetime thì giữ nguyên không parse mù) + đúng kịch bản người dùng báo
lỗi (bảng Danh Sách Quy Trình/modal Xem chi tiết/"Việc Của Tôi"/Xuất
Excel đều đúng dd/mm/yyyy) — 14/14 pass. File mới
`tests/test-date-format-dmy-spotcheck.js` (hạ tầng `testHarness.js`,
PROVEN cho đúng module này — `_harness-contract.js` không tải được tab
"hrContract" trong môi trường sandbox hiện tại, lỗi hạ tầng CÓ TRƯỚC,
không liên quan bản vá) — spot-check bảng + modal chi tiết "Hợp Đồng Lao
Động" (cả ACTIVE lẫn TERMINATED, bao gồm 2 chỗ sót vừa vá) + modal "Duyệt
yêu cầu gia hạn"/modal chi tiết công việc ở "Công Việc" — 6/6 pass. Tự
xác nhận CẢ 2 file bắt được regression thật (tạm revert từng dòng sửa ở
`module-hrlifecycle.js`/`module-hopdonglaodong.js`/`module-congviec.js`
về `escapeHtml()` thô — từng kịch bản tương ứng FAIL đúng như kỳ vọng;
khôi phục lại pass 100%). Hồi quy 16 bộ test hiện có liên quan trực tiếp
tới các module đã sửa (`test-checklist.js` 58/58, `test-checklist-
builder-ui.js` 6/6, `test-checklist-deduction-builder-ui.js` 7/7,
`test-conghop-holiday-edit-ui.js` 7/7, `test-orgchart-v2.js` 18/18,
`test-orgchart-diagram-tab.js` 23/23, `test-vpp.js` 33/33, `test-vpp-
registrations-scope.js` 7/7, `test-hrprofile-manage-filter-panel.js`
10/10, `test-labor-contract.js` 27/27, `test-labor-contract-excel.js`
14/14, `test-hrcontract-filter-panel.js` 9/9, `test-task.js` 15/15,
`test-minutes.js` 25/25, `test-payment.js` 110/110, `test-license.js`
15/15, `test-it-service-renewal.js` 15/15, `test-itprice-scope-dates.js`
25/25, `test-itprice-download.js` 28/28, `test-itprice-wholesale-
approval-slip.js` 27/27, `test-vanhanh-itprice-chitiet-csp.js` 1/1) —
500+ kịch bản, không lỗi. CSP sweep sạch trên toàn bộ 18 file đã sửa. 1
agent review độc lập xác nhận an toàn để merge sau khi 2 chỗ sót trên
được vá bổ sung.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6b0. "💰 Cài Đặt Giá Bán Buôn": thêm nút "🔄 Làm Mới" cho 4 khối còn
thiếu (12/2026)

Theo yêu cầu người dùng (ảnh chụp màn hình — "trang này cho thêm nút làm
mới như các trang khác"): 4 khối "2b. Giá Đã Lên Lịch"/"2. Quản Lý Giá
Đã Hết Hạn"/"3. Lịch Sử Thao Tác"/"📊 Báo Cáo Cài Đặt Giá" là những khối
HIẾM HOI trong hệ thống chưa có nút "🔄 Làm Mới" + nhãn "Cập nhật lúc..."
(mọi tab khác đã có — "Phê Duyệt Giá"/"Hỗ Trợ Yêu Cầu"/"📡 Hàng Đợi Tự
Động Thử Lại" ở ngay cùng module này đã có sẵn).

Người dùng cũng hỏi thêm: "hệ thống sao không tự động refresh trên các
trang để nhận ra sự thay đổi" — trả lời rõ: đây là **chủ đích thiết kế
xuyên suốt toàn hệ thống**, không riêng màn này — KHÔNG module nào tự
động polling định kỳ (xem chú thích `refreshModuleScreen()`/
`moduleRefreshLastUpdatedLabel()`, core.js) — mọi nơi đều dùng nút "Làm
Mới" tay + nhãn "Cập nhật lúc..." để minh bạch thời điểm dữ liệu đang
xem, KHÔNG tự âm thầm gọi lại API định kỳ. Đặc biệt với module DSmart
Giá, việc KHÔNG tự polling càng quan trọng hơn — khu vực này từng gây 2
sự cố production thật do tải quá mức lên pool SQL Server (xem mục "6am"/
"6ap") — dù route `/entries`/`/history` chỉ đọc mirror nội bộ (không
đụng DSmart16/siêu thị), giữ đúng quy ước "không tự poll" để nhất quán,
không tạo tiền lệ khác biệt.

**Giải pháp**: thêm 4 nút "🔄 Làm Mới" (2 nút cho "2b"/"2" DÙNG CHUNG 1
hàm `refreshDsmartPriceEntries()` vì cùng đọc 1 lượt `GET /entries`; 1
nút riêng cho "3" gọi `refreshDsmartPriceHistory()`; 1 nút riêng cho Báo
Cáo gọi `refreshDsmartPriceReport()`, giữ nguyên kỳ đang xem thay vì reset
về "7 Ngày Qua") — mỗi nút tự khoá + đổi chữ "⏳ Đang tải..." lúc đang gọi,
kèm nhãn "Cập nhật lúc HH:MM:SS" cập nhật ngay sau mỗi lượt render thành
công (hàm dùng chung mới `dsmartPriceSetLastUpdated()`,
`module-itsupport-dsmartprice.js`).

**Test**: mở rộng `tests/test-dsmart-price-ui.js` (98→102 kịch bản) — 4
kịch bản mới xác nhận bấm từng nút hiện đúng nhãn "Cập nhật lúc HH:MM:SS"
+ tự mở khoá nút lại sau khi xong. Tự xác nhận bắt được regression thật
(tạm tắt 1 dòng gọi `dsmartPriceSetLastUpdated()`, đúng 1 kịch bản FAIL
như kỳ vọng; khôi phục lại 102/102 pass). Hồi quy đầy đủ
`test-dsmart-wholesale-price.js` (133/133), `test-dsmart-store-fanout.js`
(44/44), `test-dsmart-apply-queue.js` (14/14), `test-dsmart-price-notify-
retry.js` (44/44) — không lỗi. CSP sweep sạch.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6b1. Onboarding: lớp chắn an toàn cuối cùng chống trùng Mã Nhân Viên
giữa 2 quy trình KHÁC NGƯỜI + log điều tra (12/2026)

Theo báo cáo thật người dùng (ảnh chụp "📋 Danh Sách Quy Trình" — 2 quy
trình Onboarding KHÁC NGƯỜI "Hoàng Văn Hiếu (BL3904)"/"Chu Thị Phương
(BL3904)" cùng "🔵 ĐANG THỰC HIỆN", CÙNG Mã Nhân Viên; hệ quả: màn "🕐 Hồ
Sơ Onboarding" tra chéo theo `processId` hiện SAI Phòng Ban/Chức Danh
cho Phương — tra ra "Siêu thị Minh Khai" thay vì đúng "Siêu thị Phố Nối
2" của chính cô — vì cả 2 quy trình đang tranh nhau CÙNG 1 hồ sơ nháp
`employeeProfiles`): "Sao tuyển dụng vẫn tạo trùng mã được nhỉ?... bạn
điều tra nhanh nhé".

**Điều tra**: rà soát lại TOÀN BỘ các kịch bản race đã biết (tạo tay đơn
lẻ đồng thời, Nhập Excel hàng loạt trong 1 lô, mã dùng lại sau Huỷ) —
viết test thật cho từng kịch bản, TẤT CẢ ĐỀU PASS (không tái hiện được
lỗi). HR xác nhận: cả 2 quy trình được tạo TAY RIÊNG BIỆT, CÁCH NHAU VÀI
PHÚT (không phải bấm trùng/mạng lỗi tức thời) — nên nhiều khả năng còn 1
cơ chế khác gây trùng mã CHƯA xác định được chính xác (không loại trừ
được hoàn toàn do thiếu log chi tiết ở thời điểm xảy ra).

**Giải pháp (2 phần, không phụ thuộc giả định về nguyên nhân)**:
1. **Lớp chắn an toàn cuối cùng** — `createOnboardingProcessRecord()`
   (`lib/hrProcessOnboardingCreate.js`): ngay sau khi `generateEmployeeCode()`
   sinh mã mới, đọc LẠI TRỰC TIẾP `hrProcesses` NGAY TRONG CÙNG KHOÁ
   `employeeProfiles` (không có race giữa đọc-kiểm tra này và bước ghi
   thật), xác nhận KHÔNG CÓ quy trình ONBOARDING nào khác đang
   `IN_PROGRESS` lỡ dùng đúng mã vừa sinh. Nếu phát hiện (bất kể vì lý
   do gì) — **CHẶN CỨNG** (lỗi 500 rõ ràng, yêu cầu thử lại), không còn
   âm thầm tạo thêm 1 hồ sơ trùng mã như đã xảy ra.
2. **Log điều tra** (đúng yêu cầu người dùng "cho tôi thêm log thao
   tác"): mỗi lần lớp chắn trên kích hoạt, ghi 1 dòng System Log
   (`module=HR`, `actionType=CODE_COLLISION_BLOCKED`, `status=FAILURE`)
   nêu ĐẦY ĐỦ thông tin CẢ 2 bên (tên/Phòng Ban/Chức Danh/người tạo/thời
   điểm) — xem được ngay ở Hệ Thống → Nhật Ký Hệ Thống, không cần truy
   vấn CSDL trực tiếp.

**Test**: mở rộng `tests/test-onboarding-duplicate-candidate.js` (14→16
kịch bản) — mô phỏng ĐÚNG trạng thái bất thường đã xảy ra (1 hrProcesses
IN_PROGRESS có sẵn 1 mã nhưng `employeeProfiles` KHÔNG có hồ sơ nào mã
đó), xác nhận lớp chắn mới CHẶN đúng + ghi System Log đầy đủ 2 bên. Tự
xác nhận bắt được regression thật (tạm tắt điều kiện chặn, assertion
tương ứng FAIL đúng như kỳ vọng; khôi phục lại 16/16 pass). Hồi quy đầy
đủ các test liên quan (`test-onboarding-nationalid-race.js` 13/13,
`test-hr-process-onboarding-create-import.js` 14/14, `test-onboarding-
employeecode-released-badge.js` 2/2, `test-hr-onboarding-queue.js` 9/9,
`test-hr-onboarding-auto-assign-position.js` 18/18) — không lỗi.

**Lưu ý quan trọng**: đây là lớp CHẮN AN TOÀN + LOG để phát hiện/chặn
sớm nếu lặp lại, KHÔNG phải xác nhận đã tìm ra đúng nguyên nhân gốc —
nếu lớp chắn này kích hoạt trong thực tế, dòng System Log
`CODE_COLLISION_BLOCKED` sẽ là manh mối trực tiếp đầu tiên để điều tra
tiếp.

**Phần 2 (cùng đợt) — vá nốt "🔄 Đồng Bộ Hồ Sơ Nháp" để HR TỰ SỬA được
dữ liệu đã trùng**: xác định đúng lý do "Ko đổi được" của Phương — nút
"🔄 Đồng Bộ Hồ Sơ Nháp" (`hrpSyncDraftProfile()`, Danh Sách Quy Trình)
TRƯỚC ĐÂY chỉ đổi `processId` của hồ sơ Nháp, KHÔNG BAO GIỜ đổi
`dept`/`jobTitle` — mà `hrpfIdentitySnapshot()` lại ưu tiên
`profile.dept`/`jobTitle` TRƯỚC `proc.employeeDept`/`employeeJobTitle`
(xem `module-hrprofile.js`). Vì 1 Mã Nhân Viên chỉ có ĐÚNG 1 hồ sơ Nháp,
và hồ sơ đó đã có Chức Vụ CHÍNH THỨC gán cho Hiếu từ trước (qua
`autoAssignOnboardingPosition()` lúc tạo Onboarding), bấm "Đồng Bộ" ở
quy trình Phương bao nhiêu lần cũng KHÔNG đổi được gì hiển thị — chỉ
đổi `processId` trong khi `dept`/`jobTitle` vẫn của Hiếu.

**Sửa**: `syncDraftProfileOnOnboardingEdited()` (`routes/records.js`,
dùng CHUNG cho cả "✏️ Sửa Quy Trình" và nút "🔄 Đồng Bộ Hồ Sơ Nháp") nay
PHÁT HIỆN đúng tình huống này — hồ sơ Nháp đã có Chức Vụ/Phòng Ban chính
thức (`positionKey`/`dept`) nhưng đang trỏ `processId` tới 1 quy trình
Onboarding KHÁC — và **CHẶN LẠI** (409, không đổi gì) thay vì âm thầm
đổi `processId` rồi báo "✅ Đã đồng bộ" sai sự thật. Thông báo nêu rõ
HƯỚNG XỬ LÝ ĐÚNG: vào "✏️ Sửa Quy Trình" đổi Mã Nhân Viên của 1 trong 2
quy trình đang trùng sang mã KHÁC, CHƯA ai dùng — khi đó quy trình vừa
đổi mã sẽ TỰ tạo 1 hồ sơ Nháp MỚI, SẠCH (không dính dept/jobTitle của
người kia), hiện đúng ngay ở "🕐 Hồ Sơ Onboarding"; quy trình còn lại
giữ nguyên hồ sơ cũ, không bị ảnh hưởng. Mọi lần chặn đều ghi 1 dòng
System Log (`actionType=DRAFT_PROFILE_SYNC_BLOCKED`).

**Test**: mở rộng `tests/test-hrprocess-edit.js` (28→30 kịch bản) — mô
phỏng đúng tình huống Hiếu/Phương (2 quy trình, cùng Mã Nhân Viên, 1 hồ
sơ Nháp đã có Chức Vụ chính thức của Hiếu), xác nhận: (1) đồng bộ ở quy
trình "lạ" (Phương) bị chặn 409 đúng thông báo, hồ sơ không đổi gì; (2)
đồng bộ ở quy trình ĐANG giữ đúng hồ sơ (Hiếu) vẫn chạy bình thường,
không tự chặn oan; (3) sau khi đổi Mã Nhân Viên của Phương sang mã mới
— đúng theo hướng dẫn trong thông báo — hồ sơ Nháp mới tự tạo SẠCH, hồ
sơ cũ của Hiếu không bị ảnh hưởng. Tự xác nhận bắt được regression thật
(tạm tắt điều kiện chặn, assertion tương ứng FAIL đúng kỳ vọng — 200
thay vì 409; khôi phục lại 30/30 pass). Hồi quy đầy đủ
(`test-hr-lifecycle.js` 53/53, `test-hr-onboarding-queue.js` 9/9,
`test-onboarding-nationalid-race.js` 13/13,
`test-hr-process-onboarding-create-import.js` 14/14,
`test-onboarding-employeecode-released-badge.js` 2/2,
`test-hr-onboarding-auto-assign-position.js` 18/18) — không lỗi.
`test-onboarding.js` (22/23, lỗi KHÔNG liên quan — hiện diện giống nhau
cả trước/sau thay đổi, xác nhận qua `git stash`).

**Phần 3 (theo phát hiện của agent review độc lập)** — mock
`mockSyncDraftProfileOnOnboardingEdited()` (`tests/testHarness.js`,
dùng bởi hàng trăm file test "real click"/Playwright-style KHÔNG gọi
HTTP thật) CHƯA được cập nhật khớp lớp chắn mới ở Phần 2, nên 1 test
real-click mô phỏng đúng tình huống Hiếu/Phương qua harness này (khác
HTTP thật ở `test-hrprocess-edit.js`) sẽ KHÔNG bắt được regression nếu
lớp chắn bị hỏng sau này. Đã cập nhật mock khớp đúng hành vi thật +
thêm 1 kịch bản "real click" mới vào `tests/test-hr-lifecycle.js`
(53→54, bấm "🔄 Đồng Bộ Hồ Sơ Nháp" thật qua trình duyệt khi hồ sơ Nháp
đã có Chức Vụ của người khác, xác nhận alert báo lỗi ⛔ rõ ràng, không
còn "✅ Đã đồng bộ" sai sự thật). Tự xác nhận bắt được regression (tạm
tắt điều kiện chặn trong mock, đúng 1 test FAIL — 53/54; khôi phục lại
54/54 pass).

**Phần 4 (v32.30, phát hiện NGAY SAU khi deploy v32.29 — người dùng tự
tay thử đổi qua đổi lại Mã Nhân Viên giữa Hiếu/Phương để khắc phục dữ
liệu thật)**: điều kiện chặn ở Phần 2 chỉ xét hồ sơ đang SỐNG (`profile.
processId` đang trỏ 1 quy trình khác) — bỏ sót đúng tình huống hồ sơ đã
"mồ côi" (`processId=null`, do chính 1 lượt đổi mã TRƯỚC ĐÓ) nhưng VẪN
CÒN giữ Chức Vụ/Phòng Ban CŨ của người khác: người dùng báo "đổi về
3904 thì lại hiện Minh Khai" — đổi mã của Phương quay lại `BL3904` (mã
cũ, đã mồ côi, còn dữ liệu Chức Vụ của Hiếu) vẫn bị "thừa kế" nhầm dữ
liệu, dù không còn ai SỐNG tranh chấp trực tiếp.

Vá: bỏ điều kiện bắt buộc `profile.processId` phải đang truthy — nhưng
KHÔNG chặn đơn giản mọi trường hợp hồ sơ có Chức Vụ cũ, vì sẽ chặn OAN
đúng tình huống hợp lệ ngược lại (chính chủ quay lại dùng đúng mã GỐC
của mình, VD Hiếu rời `BL3905` quay về `BL3904` — dữ liệu "Siêu thị
Minh Khai" trên hồ sơ mồ côi đó CHÍNH LÀ của Hiếu, không phải của ai
khác). Cách phân biệt: so sánh Phòng Ban/Chức Danh ĐÃ CAM KẾT trên hồ
sơ Nháp (`profile.dept`/`jobTitle`) với CHÍNH Phòng Ban/Chức Danh quy
trình đang đồng bộ tự khai (`hrProcessItem.employeeDept`/
`employeeJobTitle`) — khớp thì chắc chắn là dữ liệu của CHÍNH quy trình
này (cho relink bình thường, kể cả hồ sơ đang mồ côi); không khớp (dù
đang sống hay đã mồ côi) thì chắc chắn là dữ liệu của người khác, chặn
lại. Đồng thời đổi thứ tự xử lý: chỉ gỡ liên kết hồ sơ Nháp CŨ của quy
trình (khi đổi sang mã khác) SAU KHI đã xác nhận mã MỚI an toàn để
relink — tránh trường hợp bị chặn mà vẫn mất luôn hồ sơ ĐÚNG đang có.

**Test**: mở rộng `test-hrprocess-edit.js` (30→33 kịch bản) + `test-hr-
lifecycle.js` (54→55, thêm 1 real-click xác nhận chính chủ quay lại mã
gốc KHÔNG bị chặn oan) — mô phỏng đúng chuỗi sự kiện Hiếu rời mã cũ (mồ
côi) rồi quay lại (phải relink bình thường) + Phương thử dùng lại đúng
mã đó (vẫn phải chặn). Tự xác nhận bắt được CẢ 2 chiều regression (tạm
bỏ so sánh dept/jobTitle: 2 test liên quan FAIL đúng kỳ vọng ở cả 2
file; khôi phục lại pass đủ). Hồi quy đầy đủ các test liên quan — không
lỗi (`test-onboarding.js` 22/23 vẫn là lỗi không liên quan, có từ
trước).

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6b2. Checklist Đánh Giá Siêu Thị: thêm nút "🔄 Làm Mới" cho cả 3 tab con (v32.31)

Báo cáo thật người dùng: 1 số siêu thị (VD Giám Đốc Siêu Thị dùng app
trên điện thoại, để chạy nền nhiều ngày — không bao giờ tắt hẳn/mở lại
từ đầu) không thấy bài checklist GẦN ĐÂY ở "📣 Kết Quả & Phản Hồi" (của
chính mình hay đồng nghiệp cùng siêu thị), dù "📊 Báo Cáo" (xem từ phiên
khác) vẫn đủ dữ liệu. Điều tra loại trừ lần lượt: cấu hình tài khoản
(Vị Trí/Siêu Thị) đúng, "🔒 Phạm Vi Xem Theo Phòng Ban" (module
checklist) đã bật "Cùng phòng tự động xem", không trùng/nhầm tài khoản,
không phải lỗi lệch tên siêu thị (bài tự nộp của chính người xem LUÔN
hiện, không phụ thuộc gì khác).

**Nguyên nhân thật**: `checklistSubmissions` thuộc nhóm dữ liệu "lười"
(`LAZY_DATA_GROUPS.checklist`, `routes/data.js`) — `loadDataGroup()`
(`core.js`) chỉ tải đúng 1 LẦN mỗi phiên làm việc (cache theo Promise ở
`_loadedDataGroups`), không tự tải lại. Nếu người dùng mở app rồi để
chạy nền lâu dài (phổ biến trên mobile — không phải tải lại trang như
đóng/mở tab trình duyệt thường), dữ liệu checklist "đứng yên" tại đúng
thời điểm mở phiên đó — bài nộp mới (của chính mình hay đồng nghiệp)
phát sinh SAU đó không tự hiện, dù server vẫn đủ dữ liệu. Module
Checklist TRƯỚC ĐÂY không có nút "🔄 Làm Mới" nào — không có cách nào tự
khắc phục ngoài tắt hẳn app/tải lại trang.

**Vá**: thêm nút "🔄 Làm Mới" cho CẢ 3 tab con (✅ Thực Hiện/📣 Kết Quả &
Phản Hồi/📊 Báo Cáo) — dùng chung `refreshModuleScreen()`/
`moduleRefreshLastUpdatedLabel()` (`core.js`, ĐÃ TEST) với
`lazyGroup: 'checklist'`, đúng khuôn các màn Nghỉ Phép/Đồng Phục/Tuyển
Dụng... đã làm trước đây. Riêng tab Báo Cáo: nút đặt NGOÀI 2 panel con
"📋 Checklist Siêu Thị/Cửa Hàng"/"🥗 Đánh Giá VSATTP" (toggle `.hidden`
riêng từng panel) để luôn hiện bất kể đang xem sub-tab nào, bấm vào vẽ
lại toàn bộ `renderChecklistReportTab()` áp dụng cho cả 2 panel.

**Test**: `tests/test-checklist-lazy-refresh-ui.js` (file mới, 7 kịch
bản, Playwright thật) — mô phỏng ĐÚNG tình huống báo cáo: mutate thẳng
dữ liệu "server" (mock) để thêm 1 bài nộp mới SAU KHI trang đã tải lần
đầu, xác nhận KHÔNG tự hiện cho tới khi bấm "🔄 Làm Mới" thật (real
click), bài mới hiện ra ngay + nhãn "Cập nhật lúc" đổi mốc mới. Tự xác
nhận bắt được regression (tạm tắt 1 dòng gọi `refreshModuleScreen()`,
đúng 1 test FAIL; khôi phục lại pass đủ). Hồi quy đầy đủ 12 bộ test
Checklist liên quan — không lỗi. CSP sweep sạch.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## 6b3. Onboarding: cấp lại Mã Nhân Viên đã giải phóng cho ứng viên MỚI
+ Xoá Hồ Sơ Nháp Mồ Côi (v32.32)

Theo yêu cầu người dùng: "Trường hợp onboarding không xác nhận làm việc
mà tôi muốn lấy lại mã đó để cấp cho nhân viên khác thì tôi xử lý ntn?
trong ứng dụng đã có chức năng đó chưa?" — kèm ví dụ thật: quy trình
Onboarding "Mai Thị Trúc Quỳnh (BL3900)" bị Huỷ (ứng viên từ chối đi
làm), hệ thống đã có cơ chế "⚠️ Mã đã dùng lại" đánh dấu mã này ĐÃ
GIẢI PHÓNG, nhưng **chưa có cách nào thật sự dùng lại** — gõ đúng mã đó
cho 1 ứng viên MỚI vẫn bị chặn 400 "không có trong Hồ Sơ Nhân Sự".

**Nguyên nhân**: ô "Mã Nhân Viên" ở form Tạo Onboarding vốn thiết kế
CHỈ cho 2 việc — để trống (tự sinh mã mới) hoặc gõ đúng mã 1 hồ sơ CŨ
để Tái Tuyển (cần đối chiếu CCCD/Ngày sinh, giữ đúng quy trình checklist
cho CHÍNH người cũ quay lại). Trường hợp người dùng cần — cấp LẠI 1 mã
đã giải phóng cho 1 NGƯỜI KHÁC HOÀN TOÀN (không phải Tái Tuyển) — chưa
từng được tính tới: hồ sơ Nháp ở mã đó đã bị XOÁ hẳn khi Huỷ quy trình
(`cleanupDraftProfileOnOnboardingClosed()`), nên không còn gì để "Tái
Tuyển" cả.

**Đã thêm**: khi gõ 1 Mã Nhân Viên KHÔNG còn tồn tại trong Hồ Sơ Nhân Sự,
hệ thống tự kiểm tra có đúng 1 quy trình Onboarding đã CANCELLED mang mã
đó VÀ đã đánh dấu `employeeCodeReleased=true` hay không (bằng chứng mã
này THẬT SỰ đã được giải phóng hợp lệ, không phải gõ nhầm) — nếu có, cho
phép tạo Onboarding MỚI với đúng mã đó cho ứng viên khác, KHÔNG cần đối
chiếu CCCD/Ngày sinh gì (không phải Tái Tuyển chính người cũ). Gõ 1 mã
CHƯA TỪNG tồn tại/chưa từng giải phóng (gõ nhầm) vẫn bị chặn 400 y hệt
cũ — không nới lỏng quá tay.

**Dọn kèm — "🗑️ Xoá Hồ Sơ Nháp Mồ Côi"**: phát hiện thêm khi điều tra —
mỗi lần "✏️ Sửa Quy Trình" đổi Mã Nhân Viên (xử lý sự cố trùng mã trước
đó), hồ sơ Nháp ở mã CŨ cố ý KHÔNG bị xoá (chỉ gỡ liên kết, giữ lại để
tra soát) — qua nhiều lần đổi mã thử-sai, các hồ sơ "mồ côi" này tích tụ
trong "Quản Lý Hồ Sơ" (tên "(chưa rõ)", Phòng Ban trống), và hệ thống
TRƯỚC ĐÂY không có route xoá employeeProfiles nào cả. Thêm route
`POST /api/hr-profile/by-code/:employeeCode/delete-orphan` (quyền
`hrProfileManage`) + nút "🗑️ Xoá" ở "Quản Lý Hồ Sơ" — CHỈ hiện/chỉ cho
xoá khi CẢ 3 điều kiện an toàn: còn DRAFT, KHÔNG gắn `processId` nào,
CHƯA liên kết tài khoản VPDT nào (hồ sơ thật sự không ai cần tới nữa).

**Test**: mở rộng `test-onboarding-duplicate-candidate.js` (17→19 kịch
bản) — mô phỏng đúng ca Mai Thị Trúc Quỳnh (CANCELLED + released) rồi
cấp lại mã cho ứng viên mới, cộng 1 kịch bản đối chứng gõ mã chưa từng
tồn tại vẫn bị chặn. Thêm `test-employeeprofile-delete-orphan.js` (file
mới, 7 kịch bản) — xác nhận cả 3 điều kiện chặn + xoá thành công đúng
ca mồ côi + ghi System Log. Tự xác nhận bắt được cả 2 regression (tạm
tắt từng điều kiện, đúng test liên quan FAIL; khôi phục lại pass đủ).
Hồi quy đầy đủ 12 bộ test HR/Onboarding liên quan — không lỗi. CSP sweep
sạch.

**Bổ sung cùng đợt — gợi ý sẵn Mã Đã Giải Phóng ngay trong form Tạo
Onboarding** (theo yêu cầu người dùng: "khi nhập OB bạn cho gợi ý các mã
đã không nhận việc và có thể tái sử dụng nhé, như vậy sẽ tốt hơn cho
người dùng" — tránh bắt HR tự nhớ/gõ tay chính xác mã cũ): thêm route
`GET /api/hr-profile/released-codes` (quyền `hrProfileCreate`/
`hrProfileEdit`, cùng quyền "🔍 Kiểm Tra Nhân Sự Cũ") trả danh sách Mã
Nhân Viên đã giải phóng hợp lệ VÀ hiện còn THẬT SỰ trống (loại trừ mã
đã có người khác dùng lại). Thêm khối "♻️ Mã Đã Giải Phóng (dùng lại
cho ứng viên mới?)" ngay trong form "+ Tạo Onboarding" — mở là tự tải
danh sách (không cần nhập gì), chọn 1 kết quả chỉ điền lại Mã Nhân Viên
(KHÔNG điền Họ Tên — khác "Kiểm Tra Nhân Sự Cũ", đây là ứng viên MỚI
HOÀN TOÀN, không phải người cũ quay lại).

**Vá thêm cùng đợt (phát hiện bởi agent review độc lập)**: 1 Mã Nhân
Viên có thể được giải phóng NHIỀU LẦN (quy trình #1 Huỷ → giải phóng →
cấp lại cho ứng viên khác ở quy trình #2 → ứng viên đó CŨNG không nhận
việc → quy trình #2 lại bị Huỷ → giải phóng LẦN NỮA) — trước đây route
liệt kê THẲNG mọi quy trình khớp điều kiện mà KHÔNG dedupe theo
`employeeCode`, khiến danh sách gợi ý hiện TRÙNG cùng 1 mã 2 lần (kèm
thông tin ứng viên cũ khác nhau), gây nhiễu cho HR dù chọn dòng nào
cũng điền đúng mã. Đã vá: dedupe theo `employeeCode`, mỗi mã chỉ giữ
đúng 1 dòng, ưu tiên quy trình gần đây nhất (id lớn nhất).

**Test**: `test-employeeprofile-released-codes.js` (5 kịch bản) — xác
nhận quyền, lọc đúng chỉ mã thật sự trống (loại trừ: chưa giải phóng,
đã có người dùng lại, đang IN_PROGRESS, OFFBOARDING), trả đủ thông tin
tham khảo, VÀ dedupe đúng khi 1 mã được giải phóng 2 lần (giữ bản gần
đây nhất). Tự xác nhận bắt được regression (tạm bỏ dedupe, 3/5 test
FAIL đúng kỳ vọng; khôi phục lại 5/5 pass). Hồi quy đầy đủ (138 kịch
bản liên quan HR/Onboarding) không lỗi. CSP sweep sạch.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

**Vá tiếp — gốc rễ thật, bỏ hẳn phụ thuộc cờ `employeeCodeReleased`
(v32.33, cùng ngày, theo yêu cầu TRỰC TIẾP người dùng kèm ảnh chụp
thật production — "đây là command đã hủy nhưng mà lại không cho phép
dùng lại khi mà gửi thông tin đều báo ra trắng... phải xử lý là khi mà
ấn đấy nó phải tìm lại tất cả những cái mã đã trong quy trình hủy và
chưa tái sử dụng thì cho phép sử dụng... so sánh với cả cái hiện tại
mà chưa sử dụng")**: bản vá trên (v32.32) vẫn đòi hỏi cờ
`employeeCodeReleased=true` mới công nhận 1 mã đã giải phóng — cờ này
CHỈ được ghi bởi `cleanupDraftProfileOnOnboardingClosed()` kể từ lúc
code đó deploy, nên MỌI quy trình Huỷ TRƯỚC thời điểm đó (dữ liệu lịch
sử — ví dụ BL3900/BL3898 Huỷ từ tháng 10-12/2026) vĩnh viễn thiếu cờ
dù mã THẬT SỰ đã trống từ lâu — panel "♻️ Mã Đã Giải Phóng" hiện
TRỐNG, gõ tay cũng bị chặn 400.

**Sửa gốc rễ**: bỏ hẳn điều kiện cờ, tính SỐNG thay vì dựa side-effect
ghi 1 lần: 1 mã được coi là "đã giải phóng, có thể cấp lại" khi và chỉ
khi (a) có ÍT NHẤT 1 quy trình ONBOARDING mang đúng mã đã CANCELLED
(bằng chứng mã từng tồn tại hợp lệ, không phải gõ nhầm) VÀ (b) hiện
KHÔNG còn `employeeProfiles` nào giữ mã đó (đối chiếu SỐNG, không phụ
thuộc cờ tĩnh). Áp dụng nhất quán ở cả 2 nơi: điều kiện cho phép gõ
tay tạo Onboarding (`lib/hrProcessOnboardingCreate.js`) VÀ danh sách
gợi ý (`GET /api/hr-profile/released-codes`) — không còn lệch pha.

Hệ quả: script 1 lần `scripts/fix-bl3900-bl3906-hr-onboarding.js` (vá
cờ cho riêng BL3900) giờ **không còn cần thiết nữa** — sau khi deploy
bản này, BL3900 và mọi mã lịch sử tương tự tự động hiện đúng, không
cần chạy script. Phần xoá hồ sơ Nháp mồ côi BL3906 trong script đó vẫn
còn giá trị, không liên quan tới sửa đổi này.

**Test**: cập nhật `test-employeeprofile-released-codes.js` (6 kịch
bản, thêm 1 kịch bản "dữ liệu lịch sử không có cờ" — tái hiện đúng
BL3777/BL3900 thật) + `test-onboarding-duplicate-candidate.js` (20
kịch bản, thêm 1 kịch bản tương tự cho đường tạo Onboarding gõ tay).
Tự xác nhận bắt được regression (tạm khôi phục điều kiện cờ cũ, 4/6 +
1/20 test FAIL đúng kỳ vọng ở đúng các kịch bản dữ liệu lịch sử; khôi
phục lại 6/6 + 20/20 pass). Hồi quy đầy đủ 153 kịch bản liên quan HR/
Onboarding không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

**Vá tiếp — nguyên nhân thật khiến vẫn "0 mã đủ điều kiện" sau bản
trên (v32.34, cùng ngày, phát hiện qua script chẩn đoán THẬT chạy
production — `scripts/diagnose-released-codes.js` — cho kết quả 11/11
mã bị chặn)**: TẤT CẢ các mã bị chặn đều do còn 1 hồ sơ
`employeeProfiles` ở trạng thái DRAFT, chưa liên kết tài khoản, nhưng
`onboardingQueueStatus==='CANCELLED'` — đây là hồ sơ "mẩu ghi chú báo
cáo" do Huỷ qua nút "✖ Hủy" ở tab "🕐 Hồ Sơ Onboarding"
(`POST .../onboarding-queue/cancel`) — route đó CỐ Ý giữ nguyên hồ sơ
Nháp "để phục vụ báo cáo sau này" (xem
`cancelOnboardingQueueProfile()`), KHÁC hẳn "Huỷ Quy Trình" (xoá hẳn
hồ sơ Nháp). Bản v32.33/v32.34(bản đầu) chỉ xử lý đúng trường hợp "Huỷ
Quy Trình" (xoá hẳn) — chưa xử lý trường hợp "✖ Hủy" (giữ lại) này.

**Sửa**: nhận diện 1 hồ sơ employeeProfiles là "mẩu ghi chú báo cáo"
(không còn tính là đang giữ mã) qua ĐÚNG 3 điều kiện: `status===
'DRAFT'` + chưa liên kết tài khoản (`!username`) + `onboardingQueueStatus
==='CANCELLED'`. Áp dụng ở cả `GET /api/hr-profile/released-codes`
(loại khỏi `stillTaken`) VÀ `createOnboardingProcessRecord()` (loại
khỏi điều kiện `existing`). Khi THẬT SỰ cấp lại mã, hồ sơ "mẩu ghi
chú" cũ được GỠ BỎ (xoá hẳn khỏi mảng) ngay trước khi tạo hồ sơ Nháp
mới — bắt buộc, để không có 2 dòng employeeProfiles cùng chung 1
employeeCode (phá bất biến "employeeCode duy nhất" nhiều nơi khác dựa
vào). Không mất dữ liệu báo cáo có ý nghĩa — lý do/thời điểm Huỷ đã
được cascade ghi vào chính bản ghi hrProcesses (`cancelReason`/
`history`), không chỉ tồn tại riêng ở hồ sơ Nháp bị gỡ.

Cũng cập nhật `scripts/diagnose-released-codes.js` để không còn báo
nhầm các mã này là "BỊ CHẶN".

**Test**: thêm 2 kịch bản vào `test-employeeprofile-released-codes.js`
(8 kịch bản) tái hiện đúng tình huống thật (mã có hồ sơ "mẩu ghi chú"
vẫn phải hiện trong gợi ý) + 1 đối chứng (hồ sơ `onboardingQueueStatus`
còn PENDING, chưa thật sự Huỷ ở hàng đợi, vẫn phải bị chặn như cũ).
Thêm 1 kịch bản vào `test-onboarding-duplicate-candidate.js` (22 kịch
bản) tái hiện đúng đường tạo Onboarding gõ tay, xác nhận hồ sơ cũ được
gỡ bỏ đúng, không còn 2 dòng cùng mã. Tự xác nhận bắt được regression
(tạm tắt điều kiện nhận diện, đúng 3/8 + 2/22 test FAIL ở các kịch bản
mới; khôi phục lại pass hết). Hồi quy đầy đủ 157 kịch bản liên quan
HR/Onboarding không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

**Vá tiếp — lỗ hổng thật trong lớp chắn chống trùng ứng viên (v32.35,
cùng ngày, báo cáo thật kèm ảnh chụp — "Nguyễn Viết Trưởng" bị
CODE_COLLISION_BLOCKED ở CẢ 2 mã KHÁC NHAU cho CÙNG 1 người)**:
lớp chắn "trùng tên + Phòng Ban + Chức Danh" (thêm lúc vá lỗi "Đoàn
Ngọc Minh" trước đây) chỉ áp dụng khi để TRỐNG Mã Nhân Viên
(`!clientProvidedEmployeeCode`) — vô tình BỎ QUA luôn cả nhánh MỚI
"cấp lại Mã Đã Giải Phóng cho ứng viên MỚI" (`releasedCodeReuse`),
vì nhánh đó CŨNG dùng `clientProvidedEmployeeCode` (gõ sẵn mã chọn từ
panel "♻️ Mã Đã Giải Phóng"), giống hệt điều kiện Tái Tuyển (vốn ĐÚNG
khi bỏ qua, vì Tái Tuyển là cùng 1 người quay lại, có đối chiếu CCCD/
Ngày sinh riêng). Kịch bản xảy ra thật: 1 lượt gửi để TRỐNG Mã Nhân
Viên tạo thành công 1 người (tự sinh mã X) — HR không thấy phản hồi rõ
(mạng chập chờn/nghi ngờ lỗi), gửi lại CHO CÙNG NGƯỜI nhưng lần này
chọn mã qua "♻️ Mã Đã Giải Phóng" (mã Y) — lọt qua lớp chắn trùng tên,
tạo thêm 1 quy trình Onboarding ĐỘC LẬP thứ 2 cho cùng 1 người ở mã
khác, dẫn tới mọi lần tạo Onboarding SAU ĐÓ (dù dùng mã nào) đều có
thể bị chặn nhầm nếu trùng 1 trong 2 mã của người này.

**Sửa**: điều kiện kiểm tra trùng tên giờ là "không phải Tái Tuyển
thật" — áp dụng khi `!clientProvidedEmployeeCode || releasedCodeReuse`
(tức luôn kiểm tra trừ khi đang đi qua nhánh `existing` rehire có đối
chiếu CCCD/Ngày sinh riêng).

**Xử lý dữ liệu đã lỡ tạo trùng**: cần vào "Danh Sách Quy Trình" tìm
tên ứng viên bị trùng (`Nguyễn Viết Trưởng` trong báo cáo này), xác
định quy trình nào là THẬT (đang có checklist/tiến độ thật), Huỷ Quy
Trình bản ghi THỪA còn lại (không xoá hẳn, giữ lịch sử tra soát).

**Test**: thêm 1 kịch bản vào `test-onboarding-duplicate-candidate.js`
(27 kịch bản) tái hiện CHÍNH XÁC sự cố thật (tạo trống mã thành công,
tạo lại cùng người qua Mã Đã Giải Phóng -> phải chặn 409). Tự xác nhận
bắt được regression — tắt thử điều kiện mới, test KHÔNG chỉ fail đúng
chỗ mà còn tái hiện ĐÚNG hiện tượng thật (2 hrProcesses `IN_PROGRESS`
riêng biệt cho cùng 1 tên — khớp hệt ảnh chụp người dùng gửi); khôi
phục lại 27/27 pass. Hồi quy đầy đủ (158+ kịch bản liên quan HR/
Onboarding, cả đường tạo tay lẫn Nhập Excel hàng loạt) không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

**Vá tiếp — khái niệm "mẩu ghi chú báo cáo" (v32.34) bị bỏ sót ở 1 nơi
THỨ 3 (v32.36, cùng ngày, báo cáo thật kèm ảnh chụp — "mã này cũng
chưa thực sự có ai dùng mà", BL3900 hiện ✅ trống đúng trong panel "♻️
Mã Đã Giải Phóng" nhưng "🔄 Đồng Bộ Hồ Sơ Nháp" vẫn báo "đang gắn Chức
Vụ CHÍNH THỨC KHÔNG KHỚP" và chặn 409)**: bản v32.34 chỉ áp dụng khái
niệm "mẩu ghi chú báo cáo" (hồ sơ Huỷ qua "✖ Hủy" ở tab Hồ Sơ
Onboarding, route `.../onboarding-queue/cancel` CỐ Ý giữ nguyên hồ sơ
Nháp, KHÔNG xoá) ở ĐÚNG 2 nơi: `GET /released-codes` và
`createOnboardingProcessRecord()` — BỎ SÓT nơi THỨ 3 cũng cần:
`syncDraftProfileOnOnboardingEdited()` (routes/records.js, đứng sau
nút "🔄 Đồng Bộ Hồ Sơ Nháp" VÀ "✏️ Sửa Quy Trình" khi đổi Mã Nhân
Viên) — hàm này vẫn coi dept/jobTitle CŨ của mẩu ghi chú (VD "Siêu thị
C12 Thanh Xuân" của Mai Thị Trúc Quỳnh) là "dữ liệu thật của người
khác", chặn nhầm 1 quy trình HOÀN TOÀN KHÁC muốn dùng mã đã trống
thật.

**Sửa**: tách `isCancelledQueuePlaceholder()` thành 1 hàm DÙNG CHUNG
DUY NHẤT trong `lib/employeeProfile.js` (trước đây khai báo trùng lặp
inline ở 2 nơi) — áp dụng THÊM ở `syncDraftProfileOnOnboardingEdited()`.
Khi hồ sơ tại mã đang đồng bộ là "mẩu ghi chú báo cáo": KHÔNG mutate
hồ sơ cũ tại chỗ (tránh thừa kế nhầm dept/jobTitle/positionKey CŨ của
người khác) — XOÁ HẲN (splice) rồi tạo hồ sơ Nháp MỚI SẠCH, gắn đúng
quy trình đang đồng bộ (mirror đúng cách `createOnboardingProcessRecord()`
đã xử lý tình huống tương tự).

**Test**: thêm 2 kịch bản vào `test-hrprocess-edit.js` (35 kịch bản)
tái hiện CHÍNH XÁC sự cố thật (mã có mẩu ghi chú báo cáo cũ, quy trình
khác dùng lại -> phải relink thành công 200, hồ sơ mới phải sạch
không dính dept/positionKey cũ). Tự xác nhận bắt được regression (tắt
thử điều kiện mới, đúng 2/35 test FAIL ở các kịch bản mới; khôi phục
lại 35/35 pass). Hồi quy đầy đủ 229 kịch bản liên quan HR/Onboarding
không lỗi.

**Phòng vệ thêm** (theo khuyến nghị agent review độc lập): bước xoá
(splice) mẩu ghi chú báo cáo cũ chỉ an toàn nhờ 1 bất biến NGẦM ĐỊNH
xuyên suốt codebase ("mẩu ghi chú báo cáo không bao giờ còn processId
trỏ tới 1 quy trình KHÁC đang IN_PROGRESS") — không phụ thuộc hoàn
toàn vào bất biến ngầm đó, thêm 1 bước tự kiểm tra TRỰC TIẾP ngay
trước khi xoá: nếu `processId` cũ của mẩu ghi chú vẫn trỏ tới 1
hrProcess đang IN_PROGRESS thật, CHẶN lại (409) thay vì xoá — phòng
trường hợp về sau có 1 đường đi MỚI vô tình phá vỡ bất biến này. Thêm
1 kịch bản "bẫy" vào `test-hrprocess-edit.js` (36 kịch bản tổng).

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## Đào Tạo: fallback tiếng Việt khi trình phát video Youtube không khởi tạo được (v32.37)

Người dùng báo cáo thật kèm ảnh chụp: 1 số tài khoản khi xem video
đào tạo (nhúng Youtube) gặp màn hình "Lỗi 153 — Lỗi cấu hình trình
phát video" hiện ngay bên trong khung video, trong khi tài khoản khác
xem bình thường. "Lỗi 153" KHÔNG nằm trong danh sách mã lỗi chuẩn của
Youtube IFrame API (chỉ có 2/5/100/101/150) — đây là màn hình lỗi NỘI
BỘ của chính Youtube, thường do trình duyệt/thiết bị chặn Youtube truy
cập cookie/bộ nhớ cần thiết để khởi tạo (VD Safari "Prevent Cross-Site
Tracking", trình duyệt nội bộ 1 số app) — phụ thuộc cài đặt riêng tư
của TỪNG trình duyệt/thiết bị, không phải lỗi dữ liệu/cấu hình phía hệ
thống. Trước bản vá này, hệ thống hoàn toàn không bắt được lỗi này —
người dùng chỉ thấy đúng khung lỗi tiếng Anh của Youtube, không có lối
thoát nào từ giao diện của hệ thống.

**Đã thêm 2 cải tiến** (`public/js/module-internalcomms-daotao.js`):
1. **`playerVars.origin`**: đặt khớp đúng `window.location.origin` khi
   khởi tạo `YT.Player` — khuyến nghị kỹ thuật chính thức của Youtube,
   có thể giảm bớt 1 số trường hợp lỗi do sai lệch cấu hình origin
   (không khắc phục được mọi nguyên nhân, VD chặn cookie bên thứ 3).
2. **Fallback tiếng Việt + nút "▶️ Mở video trên Youtube"**:
   - Sự kiện `onError` (mã lỗi CHUẨN 2/5/100/101/150) — hiện thông
     báo tiếng Việt tương ứng.
   - **Watchdog 8 giây chờ `onReady`**: "Lỗi 153" thật KHÔNG đi qua
     `onError` (script bên trong iframe không chạy được để gọi ngược
     lại) — phát hiện bằng cách chờ sự kiện `onReady` trong 8 giây,
     hết giờ mà chưa "sẵn sàng" thì coi như trình phát không khởi tạo
     được, tự hiện fallback thay vì để màn hình mãi mãi là khung lỗi/
     trống không giải thích gì.
   - Cả 2 nhánh đều dẫn tới `showTrainingVideoEmbedFallback()`: hiện
     thông báo tiếng Việt + link mở trực tiếp video gốc trên Youtube
     (tab mới) — người dùng vẫn xem được video dù trình phát nhúng bị
     chặn.

**Giới hạn đã trao đổi với người dùng**: đây là cải thiện TRẢI NGHIỆM
(luôn có lối thoát rõ ràng), KHÔNG PHẢI khắc phục triệt để nguyên nhân
gốc (cài đặt riêng tư trình duyệt của người dùng, ngoài tầm kiểm soát
của hệ thống).

**Test**: thêm 1 kịch bản vào `test-training-video-pdf-progress.js`
(14 kịch bản tổng, Playwright) cho hàm thuần `buildTrainingVideoErrorMessage()`
— xác nhận đúng message cho cả 5 mã lỗi chuẩn + message mặc định cho
mã lạ/null (đúng ca "Lỗi 153" thật, không nằm trong danh sách chuẩn).
Tự xác nhận bắt được regression (tắt thử fallback mặc định, test FAIL
đúng kỳ vọng; khôi phục lại pass). CSP sweep sạch. Hồi quy các bộ test
Đào Tạo liên quan (`test-training-video-layout.js`,
`test-collapse-internalcomms-training-forms.js`,
`test-audit-round2-internalcomms-training-pure.js`,
`test-internal-training.js`) không lỗi.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies`.

## Đào Tạo Tân Binh: checkbox chọn Tài Liệu Đính Kèm + tự động chuyển học viên Lớp Tân Binh + đánh giá Hoàn Thành/Không Hoàn Thành GĐ1 (v32.38)

Theo yêu cầu người dùng (12/2026), 2 cải tiến cho Đào Tạo Tân Binh
("🆕 Quản Lý Lộ Trình Đào Tạo Tân Binh" > "📋 Phân Công Lộ Trình"):

**1. "Tài Liệu Đào Tạo Đính Kèm" (GĐ1/GĐ2) đổi sang checkbox**

Trước đây là `<select multiple>` — phải giữ phím Ctrl mới chọn được
nhiều tài liệu, rất khó dùng. Giờ mỗi tài liệu là 1 dòng riêng kèm 1 ô
tích chọn — click lần lượt từng dòng là chọn được, không cần giữ phím
gì cả. Không đổi gì ở dữ liệu gửi lên server (vẫn mảng `docId`), chỉ
đổi cách người dùng thao tác trên giao diện.

**2. Tự động chuyển học viên "Lớp Tân Binh Tổ Chức" sang "Lộ Trình Tân Binh"**

Trước đây: tạo 1 "Lớp Tân Binh" (trainingClasses, Loại Đào Tạo có chữ
"tân binh") và thêm học viên vào lớp đó HOÀN TOÀN TÁCH RỜI với việc
"Phân Công" lộ trình tân binh (onboardingProgress) — Nhân Sự phải tự
tay làm cả 2 bước, dễ quên/sai sót bước phân công.

Giờ: khi 1 Lộ Trình Tân Binh được gán **"Lớp Học Tham Chiếu Cho Giai
Đoạn 1"** (ô chọn đã có sẵn từ 10/2026, trỏ vào 1 lớp học có thật) —
bất kỳ học viên nào được ghi danh vào ĐÚNG lớp đó (tự đăng ký, hoặc HR
"Thêm Học Viên" hàng loạt) sẽ **TỰ ĐỘNG** được "Phân Công" lộ trình đó
luôn, không cần Nhân Sự vào Khối 2 làm tay nữa. Nếu nhiều Lộ Trình
cùng trỏ 1 lớp, học viên được phân công đủ TẤT CẢ các lộ trình đó.

- Chỉ áp dụng cho lớp ĐÃ được 1+ Lộ Trình gán làm Lớp Học Tham Chiếu —
  lớp không được gán thì không có gì tự động, Nhân Sự vẫn "Phân Công"
  tay như trước (không ảnh hưởng tới các lớp/lộ trình khác).
- Nếu nhân viên chưa có "Ngày Vào Làm Việc" trên hồ sơ (điều kiện bắt
  buộc để phân công lộ trình), hoặc đã được phân công lộ trình đó từ
  trước — tự động bỏ qua ÂM THẦM, **không** làm hỏng việc ghi danh lớp
  học (việc chính). Nhân Sự vẫn phân công tay được bình thường ở Khối 2
  nếu cần bù lại.

**3. GĐ1 của Lộ Trình có gán Lớp Học Tham Chiếu: đổi sang đánh giá "✅ Hoàn Thành / ❌ Không Hoàn Thành"**

Trước đây GĐ1/GĐ2 chỉ có 1 nút "Xác Nhận" (Nhân Sự chỉ bấm khi chắc
chắn, không có cách ghi nhận "Không đạt"). Giờ, CHỈ với Lộ Trình có gán
Lớp Học Tham Chiếu GĐ1 — GĐ1 đổi thành 2 nút **"✅ Hoàn Thành"** / **"❌
Không Hoàn Thành"**, vẫn do Nhân Sự (trainingManage/admin) bấm — KHÔNG
đổi sang quyền giám đốc siêu thị (onboardingEvaluate), theo đúng xác
nhận của người dùng. Lộ Trình KHÔNG gán lớp giữ nguyên 1 nút "Xác Nhận"
như cũ, không đổi gì.

- Bấm "❌ Không Hoàn Thành" → GĐ1 chuyển trạng thái FAILED (mới, trước
  đây GĐ1/GĐ2 chỉ có null/CONFIRMED) — vẫn chặn GĐ2 y hệt chưa xác
  nhận, nhưng nhân viên/Nhân Sự nhìn thấy rõ ràng kết quả thật, không
  lẫn với "chưa đánh giá gì".
- Có thể đánh giá LẠI khi đang FAILED (không phải ngõ cụt vĩnh viễn —
  1 lượt chấm sai/nhân viên cải thiện sau có thể sửa lại), nhưng KHÔNG
  cho đánh giá lại khi đã Hoàn Thành (cùng nguyên tắc "không hạ kết quả
  đã đạt" như Giai đoạn 3).
- **Lỗi đã tự phát hiện và vá cùng đợt**: trạng thái FAILED mới làm lộ
  1 lỗ hổng hiển thị có sẵn (`stage1Result != null` được code cũ coi là
  "đã xong" cho mục đích tính hạn) — đã vá ở 3 nơi để không hiện NHẦM
  nhãn trung tính "Hoàn thành" cho 1 kết quả thực ra là Không Hoàn
  Thành: badge bảng "Phân Công", thẻ "Lộ Trình Tân Binh Của Tôi" (nhân
  viên tự xem), và sheet "Báo cáo Tân Binh" trong Báo Cáo Đào Tạo Tổng
  Hợp.
- **Hiện kèm điểm số bài thi thật** cạnh gợi ý Đạt/Không đạt (ngay
  cạnh 2 nút Hoàn Thành/Không Hoàn Thành) — theo yêu cầu người dùng,
  để Nhân Sự tham khảo CON SỐ CỤ THỂ, không chỉ nhãn chữ Đạt/Không đạt.
  Điểm này LÀ điểm bài thi của Lớp Tân Binh (đã có sẵn ngay khi chấm
  bài/tự động chấm — hoàn toàn ĐỘC LẬP với việc Nhân Sự đánh giá GĐ1 —
  bản thân việc Nhân Sự bấm Hoàn Thành/Không Hoàn Thành không tạo ra
  điểm số nào), KHÔNG liên quan tới Giám Đốc Siêu Thị (chỉ đánh giá
  GĐ3, không có điểm số).

**Test**: `test-onboarding-path-doc-checkbox-ui.js` (17 kịch bản,
Playwright thao tác click thật — không giữ Ctrl), `test-onboarding-class-link-evaluation.js`
(16 kịch bản — tự động Phân Công qua cả 2 đường tự đăng ký/HR thêm
hàng loạt, + đánh giá Hoàn Thành/Không Hoàn Thành GĐ1 dùng hàm thật),
`test-onboarding-stage1-failed-badge.js` (11 kịch bản — xác nhận badge/
thẻ/báo cáo không còn hiện nhầm + hiện đúng điểm số). Tự xác nhận bắt được regression (tắt
thử từng bản vá, test FAIL đúng kỳ vọng; khôi phục lại pass). CSP sweep
sạch. Hồi quy toàn bộ bộ test Đào Tạo/Onboarding liên quan
(`test-onboarding.js`, `test-onboarding-path-edit.js`,
`test-training-bulk-register-lock-namespace.js`,
`test-onboarding-duplicate-candidate.js`, `test-hrprocess-edit.js`,
`test-internal-training.js`, `test-training-report-full.js`, và các
bộ audit liên quan) không phát sinh lỗi mới.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies` (dùng lại nguyên vẹn field
`linkedClassId` đã có sẵn từ 10/2026, không thêm field/bảng mới).

## Ký điện tử cơ bản cho MỌI Phiếu Phê Duyệt (12/2026, v32.39)

Theo yêu cầu người dùng ("làm cho tất cả các module có phê duyệt...
không cần phải mã pin, không cần phải vân tay nếu mà người ta không
chọn"): mỗi lượt **Duyệt** (không áp dụng cho Từ chối) ở BẤT KỲ module
nào đi qua cơ chế phê duyệt theo bước dùng chung của hệ thống
(`applyWorkflowAction()`, `lib/workflowEngine.js`) giờ tự động gắn
thêm **1 mã xác thực nội dung** (SHA-256) vào đúng lượt ký đó — tính
trên toàn bộ nội dung hồ sơ (trừ phần lịch sử duyệt) + bước + người
duyệt + thời gian, ngay tại thời điểm bấm Duyệt.

**Áp dụng ĐỒNG LOẠT cho 11 module** (vì dùng chung 1 engine duyệt,
không phải sửa riêng từng module): Tài Liệu, Văn Bản Trình, Đăng Ký
Xe, Mua Sắm/Sửa Chữa Văn Phòng, VPP — Văn Phòng Phẩm, Hợp Đồng & Giấy
Phép (cả quy trình Phê Duyệt gốc lẫn Tài liệu ký), Giá IT (Bán Lẻ/Bán
Buôn), Ngân Sách (dữ liệu lịch sử), Vận Hành — Đơn Đặt Hàng, Đề Nghị
Thanh Toán. Trong đó **7 module đã có sẵn màn "🖨️ Xem/Tải Phiếu Phê
Duyệt"** sẽ thấy ngay huy hiệu mới: Hợp Đồng & Giấy Phép, Đăng Ký Xe,
Văn Bản Trình, VPP, Mua Sắm/Sửa Chữa Văn Phòng, Vận Hành (Đơn Đặt
Hàng), Giá IT — 4 module còn lại (Tài Liệu, Ngân Sách, Đề Nghị Thanh
Toán, Tài liệu ký Hợp Đồng) được ghi mã xác thực đầy đủ nhưng CHƯA có
màn in phiếu riêng để hiển thị (vẫn tra cứu được qua dữ liệu lịch sử
nếu cần), do các module này chưa từng có tính năng in "Phiếu Phê
Duyệt" từ trước.

**Hiển thị**: mỗi chữ ký có mã xác thực hiện 1 huy hiệu ngắn gọn "🔒
Nội dung đã khoá" — KHÔNG hiện thẳng chuỗi mã (tránh gây rối cho người
dùng thường). Bấm "▸ Xem mã xác thực" (dùng `<details>/<summary>`
HTML gốc, không cần JavaScript) mới mở ra xem mã rút gọn — hoạt động
đồng nhất ở CẢ màn xem trực tiếp trong app LẪN file `.html` tải về độc
lập (vốn không nạp `app.js`).

**KHÔNG có bước xác thực lại nào mới** (không mã PIN, không vân tay,
không OTP) — người duyệt chỉ cần bấm "Duyệt" đúng 1 cú click như trước
giờ, danh tính lấy từ phiên đăng nhập hiện tại, đúng yêu cầu của người
dùng. Đây là **bằng chứng lưu trữ một lần** (ghi lúc duyệt, không đổi
sau đó) — KHÔNG phải cơ chế tự động so sánh/cảnh báo "nội dung đã bị
sửa", vì một số module cho phép sửa hợp lệ một số trường SAU khi đã
duyệt (VD đổi tài xế/xe ở Đăng Ký Xe) — việc tra soát khi có tranh
chấp vẫn làm thủ công (so khớp lại nội dung đã lưu tại thời điểm đó),
không có cảnh báo tự động để tránh báo sai cho các trường hợp sửa hợp
lệ.

**Test**: `test-approval-esignature-hash.js` (83 kịch bản — gọi thẳng
`applyWorkflowAction()` cho CẢ 11 module trong `MODULE_CONFIGS`, xác
nhận mỗi lượt Duyệt đều có mã xác thực đúng khuôn SHA-256, Từ chối
KHÔNG gắn mã, nội dung/người duyệt khác nhau → mã khác nhau, và xác
nhận KHÔNG có field nào bị bắt buộc thêm mới). Hồi quy toàn bộ 114 bộ
test liên quan tới các module trên + `workflowEngine`/duyệt — chỉ 2
lỗi, cả 2 đều xác nhận có từ TRƯỚC (không liên quan thay đổi này, 1
lỗi xác nhận lại qua `git stash`, 1 lỗi do thiếu file mẫu tải lên từ
phiên làm việc trước). Chụp ảnh thật qua Playwright (dựng từ chính
`lib/workflowEngine.js`/`public/js/core.js` thật, không phải mock) xác
nhận huy hiệu hiện đúng trên Phiếu Phê Duyệt Hợp Đồng và Đăng Ký Xe sau
khi duyệt.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`, không đổi
`schema.sql`/`.env`/`dependencies` — mã xác thực lưu thêm vào field
mới (`hash`) ngay trong từng bản ghi lịch sử duyệt JSON đã có sẵn,
không cần bảng/cột SQL mới. Hồ sơ duyệt TRƯỚC khi deploy bản này không
có mã xác thực (hiển thị như cũ, không có gì thay đổi) — chỉ áp dụng
cho lượt Duyệt TỪ LÚC deploy trở đi.

## Kiểm Soát Hàng Hóa: thêm "Số Lượng Bán" (API BRGMART, "Ghi Nhận"/"Hạn Sử Dụng"/"Ngưỡng Tồn"/"Báo Cáo") (12/2026, v32.40)

Theo yêu cầu người dùng: đối tác BRGMART đã cấp thêm API "Số lượng bán
theo mã hàng" (`san-luong-ban-sku`, tài liệu v1.0, 18/12/2026) — CÙNG
cổng/API Key với API "Tồn Kho Hệ Thống" đã cấu hình sẵn (🧺 Cấu Hình
API Tồn Kho), không cần màn cấu hình riêng. Thêm cột "Số Lượng Bán"
vào 4 nơi trong "📊 Kiểm Soát Hàng Hóa" (Vận Hành):

- **"📷 Ghi Nhận"** và **"⏰ Hạn Sử Dụng"**: thêm 2 cột "Số Lượng Bán
  (hôm nay)" + "Số Lượng Còn Lại (ước tính)" ngay cạnh cột "Số
  Lượng". Vì đối tác chỉ trả Số Lượng Bán theo MÃ HÀNG (không theo
  từng lô/hạn sử dụng), khi 1 mã hàng có NHIỀU lô cùng theo dõi, hệ
  thống tự **phân bổ theo FEFO** (First-Expired-First-Out — lô hết
  hạn SỚM NHẤT bị trừ trước, hết lô đó mới "tràn" sang lô kế tiếp).
  **Giả định nghiệp vụ cần lưu ý**: nếu kho thực tế KHÔNG bán theo
  FEFO (VD bán theo lô nhập trước), số "Còn Lại" sẽ không khớp thực tế
  — cần báo lại để đổi cách phân bổ nếu vậy.
- **"🔔 Ngưỡng Tồn"**: thêm 2 cột "Đã Bán (hôm nay)"/"Còn Lại (ước
  tính)" — THAM KHẢO, chỉ tính được khi ngưỡng có khai báo Mã Hàng
  (điều kiện theo Mã Vạch/Ngành Hàng không tra được, hiện "—"). **CỐ
  Ý KHÔNG đổi** màu Trạng Thái (🔴/🟡/🟢)/email cảnh báo tự động — vẫn
  tính như cũ theo đúng "Tồn Hôm Nay" (tổng số lượng ghi nhận trên kệ
  hôm nay), để tránh đổi hành vi cảnh báo đang chạy ổn định mà chưa có
  xác nhận rõ ràng từ người dùng.
- **"📑 Báo Cáo"**: thêm cột "Số Lượng Bán" + "TB Bán/Ngày", mặc định
  hiện số liệu HÔM NAY. Thêm panel **"🔍 Xem Số Lượng Bán Theo Khoảng
  Ngày"** (có nút thu gọn/mở lại theo đúng quy tắc chuẩn) — chọn Từ
  Ngày/Đến Ngày tuỳ ý (có nút nhanh 7 ngày qua/30 ngày qua/Tháng này),
  gọi THẲNG/LIVE sang đối tác mỗi lần xem (không lưu lịch sử vào CSDL
  — đối tác tự giữ lịch sử thật, API hỗ trợ truy vấn khoảng ngày trực
  tiếp), server tự cộng dồn theo (Siêu Thị, Mã Hàng) trước khi trả về
  (tránh trả hàng chục nghìn dòng thô/ngày như tài liệu đối tác cảnh
  báo). Phạm vi siêu thị xem được vẫn tự suy ra từ quyền server-side
  (`resolveShelfReportableDepts()`), không tin danh sách client gửi
  lên.

**Hạ tầng mới** (tái dùng tối đa, không xây lại từ đầu): `lib/
salesQuantityApiClient.js` (client gọi API đối tác, mirror `lib/
inventoryApiClient.js`) + `lib/salesQuantitySnapshotStore.js` (bảng
mới `dbo.SalesQuantityTodaySnapshots`, CHỈ lưu dữ liệu HÔM NAY — không
lưu lịch sử, vì "📑 Báo Cáo" khoảng ngày gọi live sang đối tác thay
vì lưu riêng) + `jobs/salesQuantitySync.js` (đồng bộ nền "hôm nay" mỗi
20 phút cố định, tái dùng `resolveInventoryApiCreds()` của job Tồn
Kho — không có màn cấu hình riêng) + 3 route mới trong `routes/
shelfStock.js` (`GET /sales-quantity`, `/sales-quantity/report-all`,
`/sales-quantity/report-range`).

**Lưu ý vận hành**: BRGMART phải tự bật quyền gọi báo cáo
`san-luong-ban-sku` cho đúng API Key của HCRC Workspace (mục 9 tài
liệu đối tác, thao tác RIÊNG phía BRGMART — không phải việc hệ thống
này tự làm được) — nếu chưa bật, các cột mới hiện "—"/503 cho tới khi
BRGMART xác nhận đã bật.

**Test**: `test-sales-quantity-api-client.js` (12 kịch bản — phân
trang, 429/401/403/500, tham số `eventDate[from]/[to]`, dựng server
HTTP thật cục bộ), `test-sales-quantity-sync-job.js` (6 kịch bản —
thiếu cấu hình, đồng bộ + cộng dồn đúng, chu kỳ 20 phút, lỗi xác
thực giữ nguyên cache cũ), `test-sales-quantity-routes.js` (14 kịch
bản — chạy THẬT router express, xác nhận phạm vi siêu thị không bị lộ
chéo, gọi LIVE sang 1 server HTTP mô phỏng đối tác cho route khoảng
ngày), `test-shelf-sales-quantity-ui.js` (6 kịch bản Playwright THẬT —
xác nhận đúng phân bổ FEFO qua 2 lô, Ngưỡng Tồn không đổi màu Trạng
Thái, Báo Cáo đổi đúng khoảng ngày rồi trả về đúng "hôm nay"). Hồi quy
toàn bộ 17 file test cũ có đụng tới 4 bảng này (đã dịch lại index cột
do chèn thêm 2 cột mới ở giữa) + rà soát riêng CSP (`data-op`, không
inline `onclick`/`style`).

**Thao tác deploy**: cần chạy lại `server/sql/schema.sql` (thêm bảng
mới `dbo.SalesQuantityTodaySnapshots`, script tự bọc `IF OBJECT_ID(...)
IS NULL` — an toàn) + copy code + `pm2 restart`. KHÔNG cần biến môi
trường mới (tái dùng `BRGMART_INVENTORY_API_KEY`/`BRGMART_INVENTORY_
API_BASE_URL` đã có), KHÔNG cần `npm install` lại.

## Kiểm Soát Hàng Hóa: thêm "Tổng Bán" (luỹ kế theo khoảng ngày) cạnh "Bán Hôm Nay" + thêm vào "📊 Đối Chiếu" (12/2026, v32.41)

Mở rộng tính năng "Số Lượng Bán" ở trên — theo yêu cầu người dùng:
*"Số lượng bán phải giữ tính lũy và lịch sử... bên cạnh cột bán hôm
nay cho thêm cột tổng bán"*. Quyết định thiết kế quan trọng (xác nhận
với người dùng trước khi làm): **"Tổng Bán" KHÔNG phải tổng cộng dồn
từ TRƯỚC ĐẾN GIỜ** (sẽ cần dựng thêm bảng SQL tích luỹ + xử lý chốt sổ
cuối ngày rất phức tạp) — mà là **số liệu theo khoảng ngày do người
dùng TỰ CHỌN**, mặc định trùng với "Bán Hôm Nay" khi chưa chọn gì.
Nhờ vậy tái dùng được 100% hạ tầng đã có ở Phase 1 (route `/sales-
quantity/report-range`), không cần thêm bảng SQL/route mới nào.

- **"📷 Ghi Nhận"/"⏰ Hạn Sử Dụng"**: mỗi tab có thêm panel riêng **"🔍
  Xem Tổng Bán Theo Khoảng Ngày"** (nút thu gọn/mở lại theo đúng quy
  tắc chuẩn, cùng khuôn panel "Báo Cáo" đã có ở Phase 1) + 1 cột
  **"Tổng Bán"** MỚI chèn ngay cạnh "Số Lượng Bán" cũ (nay đổi nhãn
  hiển thị thành "Bán Hôm Nay" cho rõ ràng, KHÔNG đổi ý nghĩa/cách
  tính). Khi chưa chọn khoảng ngày, "Tổng Bán" tự TRÙNG với "Bán Hôm
  Nay"; chọn khoảng ngày thì "Tổng Bán" đổi theo (vẫn phân bổ FEFO
  riêng cho khoảng ngày đó), còn "Bán Hôm Nay" LUÔN GIỮ NGUYÊN không
  đổi theo lựa chọn khoảng ngày (2 con số độc lập, không ghi đè nhau).
- **"📊 Đối Chiếu"**: trước đây tab này CHƯA từng có số liệu bán hàng
  — nay thêm MỚI HOÀN TOÀN 2 cột "Bán Hôm Nay"/"Tổng Bán" (đọc thẳng
  theo Mã Hàng, không cần FEFO vì bảng này đã gộp theo mã hàng sẵn)
  + panel "🔍 Xem Tổng Bán Theo Khoảng Ngày" riêng, cùng khuôn 2 tab
  trên. Xuất Excel Đối Chiếu cũng đã thêm đủ 2 cột này.
- **"📑 Báo Cáo"**: trước đây chỉ có 1 cột "Số Lượng Bán" đổi nhãn
  theo lựa chọn (hôm nay HOẶC khoảng ngày, không hiện được cả 2 cùng
  lúc) — nay tách thành **2 cột cố định** "Bán Hôm Nay" (luôn là hôm
  nay) + "Tổng Bán" (mặc định trùng hôm nay, đổi theo khoảng ngày đã
  chọn), đúng yêu cầu người dùng *"báo cáo thì cũng ghi bán hôm nay
  và tổng bán"*. Cột "TB Bán/Ngày" nay tính theo "Tổng Bán"/số ngày
  của khoảng đã chọn (mặc định 1 ngày = hôm nay). Xuất Excel cũng đã
  cập nhật đủ 2 cột.

**Hạ tầng**: KHÔNG thêm bảng SQL/route server mới nào — chỉ thêm hàm
JS phía client dùng chung (`fetchShelfSalesQuantityForOwnDeptRange()`,
`shelfTotalSalesLoadRange()`/`shelfTotalSalesClearRange()`/...) gọi
lại ĐÚNG route `/sales-quantity/report-range` đã có từ Phase 1, chỉ
đọc đúng dept của người dùng (khác "Báo Cáo" có thể xem nhiều siêu thị
cùng lúc, nên "Báo Cáo" vẫn dùng hàm riêng của chính nó).

**Test**: cập nhật `test-shelf-sales-quantity-ui.js` lên 9 kịch bản
Playwright THẬT (thêm kiểm "Tổng Bán" mặc định trùng "Bán Hôm Nay" ở
Ghi Nhận/Hạn Sử Dụng, cột mới ở Đối Chiếu, thao tác bấm nút THẬT qua
cả 3 panel mới toggle/preset/load/clear) + hồi quy lại toàn bộ 31 file
test liên quan 4 bảng Ghi Nhận/Hạn Sử Dụng/Đối Chiếu/Báo Cáo (dịch lại
index cột do chèn thêm cột mới) — không phát hiện regression (1 lỗi
test harness cũ không liên quan, đã xác nhận có từ trước qua `git log
-S`, không phải do đợt này).

**Vá thêm 1 lỗi thật do agent review độc lập phát hiện** (trước khi
merge): "Tổng Bán" (3 biến cache `shelfRecordTotalSalesRange`/
`shelfExpiryTotalSalesRange`/`shelfReconTotalSalesRange`) bị KẸT dữ
liệu CŨ của siêu thị trước đó sau khi người có quyền
`shelfAnyStoreAccess`/admin đổi "📍 Chọn Siêu Thị Để Thao Tác" sang
siêu thị khác (đổi siêu thị không tự reset 3 biến này, khác "📑 Báo
Cáo" đã có sẵn cơ chế reset đúng khi vào lại tab). Đã vá bằng cách gắn
thêm field `dept` vào kết quả mỗi lần tải (`fetchShelfSalesQuantityForOwnDeptRange()`)
và thêm hàm `shelfTotalSalesRangeForCurrentDept()` — MỌI nơi đọc lại 1
trong 3 cache trên (kể cả 2 hàm Xuất Excel) đều phải qua hàm này, tự
so khớp dept hiện tại, không khớp thì tự rơi về mặc định "(hôm nay)"
(mirror đúng khuôn `_shelfReconLastArgsDept` đã có sẵn cho cache
khác). Thêm `test-shelf-total-sales-store-switch-stale.js` (3 kịch
bản, tự xác nhận bắt được lỗi thật qua tắt/bật lại bản vá) để canh
gác cho tương lai.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. KHÔNG đổi
`schema.sql`, KHÔNG thêm biến môi trường mới, KHÔNG cần `npm install`
lại.

## Đồng Phục: Hành Chính xem được "📋 Lịch Sử Cấp Phát" của TẤT CẢ siêu thị + bộ lọc chọn riêng 1 siêu thị (12/2026, v32.41)

Theo yêu cầu người dùng: Hành Chính (quyền `uniformManage`) đã có 2
quyền duyệt/quản lý cấp phát nhưng KHÔNG xem được lịch sử cấp phát của
siêu thị khác ở tab "📦 Kho" → "📋 Lịch Sử Cấp Phát Cho Nhân Viên".
**Nguyên nhân**: server (`canViewUniformIssuance()`,
`lib/recordViewScope.js`) đã cho phép `uniformManage`/admin xem TOÀN
BỘ siêu thị từ trước — lỗi hoàn toàn nằm ở PHÍA CLIENT, hàm
`renderUniformIssuancesTable()` cứng `filter(x => x.dept ===
currentUser.dept)`, tự loại bỏ dữ liệu siêu thị khác mà server đã gửi
đủ.

**Đã sửa**: thêm ô lọc "Siêu Thị" (ô tìm-kiếm-gõ-chọn chuẩn `sdd*`,
đúng khuôn "📊 Kiểm Soát Hàng Hóa"/"📦 Kiểm Kê") ngay trên bảng Lịch
Sử Cấp Phát — CHỈ hiện cho người có `uniformManage`/admin. Mặc định
mở tab là GỘP CHUNG tất cả siêu thị (theo xác nhận của người dùng),
gõ vào ô lọc để xem riêng 1 siêu thị. Người chỉ có
`uniformStoreManage` (Giám Đốc Siêu Thị, không có `uniformManage`)
giữ nguyên hành vi cũ — không thấy ô lọc, chỉ thấy đúng phiếu siêu thị
của mình. Thêm cột "Siêu Thị" vào đầu bảng để phân biệt khi xem gộp.

**Test**: `test-uniform-issuance-history-store-filter.js` (5 kịch bản
Playwright THẬT) + hồi quy toàn bộ 11 file test Đồng Phục hiện có,
không có regression.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
schema/biến môi trường/dependencies.

## HOTFIX: "Số Lượng Bán" không bao giờ ghi được dữ liệu dù API đối tác đã cấp quyền — lỗi `NVARCHAR(10)` bị tràn (12/2026, v32.42)

Sự cố thật phát hiện ngay sau khi BRGMART cấp quyền gọi báo cáo
`san-luong-ban-sku` (đã nhắc ở mục trên) — Nhật Ký Lỗi Hệ Thống cho
thấy: hết lỗi 403 (đúng như đã cấp quyền), nhưng NGAY SAU ĐÓ luôn báo
lỗi SQL Server lạ *"The incoming tabular data stream (TDS)... Parameter
5 ("@ngay"): Data type 0xE7 has an invalid data length or metadata
length"* — khiến job đồng bộ **ÂM THẦM THẤT BẠI mỗi 20 phút, không
bao giờ ghi được 1 dòng nào**, cột "Bán Hôm Nay"/"Tổng Bán" mãi hiện
"—" dù BRGMART đã cấp quyền đúng.

**Nguyên nhân**: cột `Ngay NVARCHAR(10)` (`sql/schema.sql`) chỉ chứa
đúng "YYYY-MM-DD" (10 ký tự), nhưng field `ngay` đối tác trả về THỰC
TẾ dài hơn 10 ký tự (kèm giờ/timezone, VD `"2026-12-18T00:00:00.000Z"`
— 24 ký tự). Khi `lib/salesQuantitySnapshotStore.js` truyền chuỗi DÀI
HƠN khai báo `sql.NVarChar(10)` cho driver `mssql`, SQL Server KHÔNG
báo lỗi "truncate" thân thiện như bình thường — driver tính sẵn độ
dài byte theo ĐÚNG 10 ký tự khai báo, dữ liệu dài hơn làm hỏng luôn
gói tin TDS, lỗi ở tầng giao thức thay vì tầng dữ liệu.

**Đã vá 2 lớp** (chuẩn hoá `ngay` về đúng tối đa 10 ký tự trước khi
đưa vào SQL): lớp 1 ở `jobs/salesQuantitySync.js` (hàm
`normalizeNgay()`, áp dụng ngay khi gộp dữ liệu từ đối tác); lớp 2
(phòng thủ) ngay tại `lib/salesQuantitySnapshotStore.js` trước khi
gọi `.input('ngay', ...)` — an toàn với MỌI caller trong tương lai,
không riêng job hiện tại.

**Test**: thêm 1 kịch bản mới vào `test-sales-quantity-sync-job.js`
mô phỏng ĐÚNG giá trị dài 24 ký tự đã gây lỗi thật, tự xác nhận bắt
được lỗi (tắt bản vá thì test fail đúng kiểu lỗi quan sát được, bật
lại thì pass) + hồi quy `test-sales-quantity-api-client.js`/`test-
sales-quantity-routes.js`, không regression.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart` — KHÔNG đổi
schema/biến môi trường/dependencies. **Sau khi deploy, job tự đồng bộ
lại trong vòng tối đa 20 phút** (không cần thao tác gì thêm), cột "Bán
Hôm Nay"/"Tổng Bán" sẽ tự hiện số liệu thật.

## "Số Lượng Còn Lại": đổi quy tắc phân bổ — ưu tiên trừ vào lô GHI NHẬN/CẬP NHẬT HÔM NAY trước, dư mới tràn sang lô quá khứ (12/2026, v32.43)

Theo yêu cầu người dùng, sau khi phát hiện 1 hạn chế thật của cách
tính cũ: nếu 1 lô đã bán hết từ NHIỀU NGÀY TRƯỚC nhưng nhân viên CHƯA
bấm "✅ Bán Hết"/cập nhật lại Số Lượng, cách tính cũ (chỉ trừ "Bán Hôm
Nay" vào lô hết hạn SỚM NHẤT theo FEFO thuần) có thể vô tình hiện
"Còn Lại" SAI (cao hơn thực tế) nếu đúng lúc đó có 1 lô KHÁC mới ghi
nhận hôm nay cùng mã hàng.

**Quy tắc MỚI** (áp dụng cho CẢ "📷 Ghi Nhận", "⏰ Hạn Sử Dụng", và cả
2 cột "Bán Hôm Nay" lẫn "Tổng Bán" — dùng chung đúng 1 hàm phân bổ
`computeShelfSalesAllocationByRecordId()`):
1. **Ưu tiên trừ vào lô GHI NHẬN/CẬP NHẬT HÔM NAY trước** (lô vừa
   đếm lại hôm nay phản ánh đúng số thật gần nhất, đáng tin hơn lô
   "quá khứ" có thể đã âm thầm bán hết từ nhiều ngày trước mà chưa ai
   cập nhật lại Số Lượng).
2. Nếu Số Lượng của lô hôm nay **nhỏ hơn** tổng bán, phần **DƯ** mới
   "tràn" sang lô quá khứ.
3. Nếu hôm nay **KHÔNG có lô nào** mới ghi nhận/cập nhật, trừ thẳng
   vào lô quá khứ như bình thường (không đổi so với trước).
4. **Trong CÙNG 1 nhóm** (hôm nay hoặc quá khứ), vẫn giữ nguyên FEFO
   cũ — lô hết hạn SỚM NHẤT trong nhóm bị trừ trước.

"Ghi nhận/cập nhật hôm nay" xác định qua `lastScannedAt || createdAt`
(ĐÚNG cách đã dùng cho "Trên Kệ Hôm Nay"/"Trên Kệ Quá Khứ" ở "📊 Đối
Chiếu" — không tự nghĩ ra cách khác).

**Test**: `test-shelf-sales-fefo-today-priority.js` (5 kịch bản mới,
cố ý dựng tình huống NGƯỢC HẲN kết quả FEFO-thuần-theo-hạn cũ để
chứng minh thay đổi có tác dụng thật — tự xác nhận bắt được qua tắt/
bật bản vá) + hồi quy toàn bộ test Ghi Nhận/Hạn Sử Dụng/Báo Cáo/Đối
Chiếu liên quan, không regression.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
schema/biến môi trường/dependencies.

## HOTFIX #2: job "Số Lượng Bán" gọi đối tác mỗi 5 phút thay vì đúng 20 phút + spam log lỗi vô thời hạn (12/2026, v32.44)

Phát hiện thêm qua Nhật Ký Lỗi Hệ Thống production (export lần 2, SAU
khi hotfix NVARCHAR(10) ở trên đã deploy và xác nhận hoạt động đúng):
lỗi KHÁC, riêng biệt, vẫn lặp lại liên tục mỗi 5 phút, vô thời hạn —
*"jobs/salesQuantitySync: không khoá được trạng thái chu kỳ... Key
không tồn tại trong AppData: salesQuantitySyncState"*.

**Nguyên nhân**: key nội bộ `salesQuantitySyncState` (chỉ dùng để nhớ
"lần đồng bộ gần nhất lúc nào", phục vụ chu kỳ cố định 20 phút) đã bị
**bỏ sót** khỏi `defaults.js` lúc mới xây tính năng — khác hẳn
`priceSyncLocks`/`stocktakeSessions` (cùng tính chất "key nội bộ cho 1
job nền") đã được thêm đúng từ đầu. `withLockedAppDataValue()` (dùng
để chống nhiều tiến trình PM2 cluster cùng lúc gọi đối tác) **đòi hỏi
dòng đã có sẵn trong `dbo.AppData`**, không tự tạo mới — thiếu bước
seed này khiến nó **thất bại vĩnh viễn mỗi lần gọi**. Hệ quả kép:
1. Log lỗi rác lặp lại mỗi 5 phút, không bao giờ tự hết.
2. **Chu kỳ 20 phút chưa bao giờ thực sự có hiệu lực** — job rơi vào
   nhánh "lỗi vẫn tiếp tục đồng bộ" (thiết kế an toàn, không chặn hẳn
   job), gọi sang BRGMART mỗi 5 phút/lần (đúng tick nền `server.js`)
   thay vì đúng 20 phút như tài liệu mô tả — tốn tài nguyên/tần suất
   gọi đối tác gấp 4 lần dự kiến, dù không ảnh hưởng tới TÍNH ĐÚNG của
   dữ liệu hiển thị.

**Đã vá 2 lớp** (đúng bài học `priceSyncLocks`/`stocktakeSessions` đã
có sẵn, chỉ là bị bỏ sót ở tính năng này):
1. Thêm `salesQuantitySyncState: {}` vào `defaults.js` — `seedDefaults()`
   chạy MỖI LẦN khởi động server, tự INSERT key còn thiếu (không ghi
   đè nếu đã có) — **tự backfill cho CSDL production đang chạy** ngay
   ở lần `pm2 restart` deploy bản vá này, không cần thao tác SQL tay.
2. Phòng thủ thêm ở `jobs/salesQuantitySync.js::shouldSyncNow()`: tự
   kiểm tra + "mồi" key qua `setAppDataValue()` nếu vẫn thiếu (phòng
   trường hợp hiếm chưa kịp restart sau deploy).

**Test**: thêm 1 kịch bản mới vào `test-sales-quantity-sync-job.js`,
mock "strict" đúng hành vi `withLockedAppDataValue()` THẬT (đòi dòng
có sẵn, khác mock cũ "dễ dãi" coi key-thiếu như rỗng — đây chính là lý
do bộ test cũ không bắt được lỗi này từ đầu) — tự xác nhận bắt được
lỗi thật (tắt bản vá thì fail đúng kiểu lỗi quan sát được trên log,
bật lại thì pass) + xác nhận chu kỳ 20 phút giờ THỰC SỰ chặn đúng lần
gọi thứ 2. Hồi quy `test-sales-quantity-api-client.js`/`test-sales-
quantity-routes.js`/`test-inventory-recon.js`, không regression.

**Vá thêm 1 race condition hẹp do agent review độc lập phát hiện**:
bước "mồi" key lúc đầu dùng `setAppDataValue()` (upsert đầy đủ) — nếu
2 tiến trình PM2 cluster cùng thấy key chưa tồn tại gần như đồng thời
(route fire-and-forget ở `routes/shelfStock.js` khi mở tab Ghi Nhận/
Hạn Sử Dụng không bị giới hạn vào đúng 1 tiến trình như tick nền), tiến
trình "mồi" chậm hơn có thể vô tình GHI ĐÈ mất `lastSyncAt` tiến trình
kia vừa ghi xong — hậu quả chỉ 1 lượt gọi dư sang đối tác đúng 1 lần
duy nhất (không mất dữ liệu, không lặp lại). Đã thêm hàm mới
`setAppDataValueIfMissing()` (INSERT-ONLY, không có nhánh ghi đè) vào
`lib/appData.js`, dùng thay cho `setAppDataValue()` ở đúng bước mồi
này — loại bỏ hẳn rủi ro ghi đè dù có đua thật.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart` — bản thân việc
restart chính là bước "sửa" dữ liệu CSDL còn thiếu (qua `seedDefaults()`
tự backfill), không cần chạy SQL tay. Không đổi schema/biến môi
trường/dependencies.

## Kiểm Soát Hàng Hóa: tự động đánh dấu "Đã bán hết" khi "Số Lượng Còn Lại" ước tính chạm 0 (12/2026, v32.45)

Theo yêu cầu TRỰC TIẾP của người dùng (sau khi xác nhận cột "Số Lượng
Còn Lại" trước đây CHỈ đổi màu chữ đỏ khi chạm 0, không buộc được nhân
viên ghi nhận lại — *"nếu để cột ghi nhận mãi mãi không thay đổi... thì
nó bị sai số"*): từ nay, mỗi khi job nền "Số Lượng Bán" (20 phút/lần,
xem mục ở trên) đồng bộ THẬT SỰ thành công, hệ thống **TỰ ĐỘNG** chạy
tiếp `jobs/shelfAutoSoldOut.js` — với MỌI dòng Ghi Nhận đang active
(Số Lượng > 0) mà "Số Lượng Còn Lại" ước tính (theo đúng quy tắc phân
bổ "ưu tiên lô hôm nay, FEFO trong nhóm" ở mục trên) **chạm 0**, hệ
thống tự đặt "Số Lượng" về 0 — **Y HỆT** như có người bấm nút
**"✅ Bán Hết"** thủ công.

**⚠️ ĐÁNH ĐỔI ĐÃ CẢNH BÁO VÀ NGƯỜI DÙNG CHẤP NHẬN**: đây là thay đổi RỦI
RO CAO NHẤT trong cả loạt tính năng "Số Lượng Bán" — hệ thống TỰ GHI dữ
liệu tồn kho thật dựa trên ƯỚC TÍNH (đối tác BRGMART có thể trễ dữ
liệu; quy tắc phân bổ "ưu tiên hôm nay/FEFO" là GIẢ ĐỊNH nghiệp vụ,
không phải số liệu lô chính xác tuyệt đối theo từng giao dịch bán).
Nếu ước tính sai (ví dụ dữ liệu đối tác trễ 1 nhịp), có thể dòng bị đặt
"Đã bán hết" dù thực tế trên kệ vẫn còn hàng — nhân viên chỉ cần ghi
nhận lại lô mới (quét lại) là tự động tạo dòng mới bình thường, không
mất mát gì, chỉ cần thao tác lại 1 lần.

**AN TOÀN DỮ LIỆU LỊCH SỬ** (yêu cầu rõ ràng của người dùng: *"tất cả
các báo cáo đối chiếu... phải giữ lại nguyên để biết... thời hạn của
hàng hóa"*) — tự động hoá này dùng lại **Y HỆT** cơ chế "✅ Bán Hết" đã
có sẵn (`applyShelfRecordEdit({quantity:0})`), tuyệt đối KHÔNG xoá
dòng:
- Hạn Sử Dụng/Mã Hàng/Mã Vạch/Quầy Kệ/Người Tạo (creator) GIỮ NGUYÊN
  100%.
- Dòng vẫn hiện đầy đủ ở **"📊 Báo Cáo"** (badge "⚪ Đã bán hết")/
  **"📊 Đối Chiếu"**/Xuất Excel — chỉ ẩn khỏi **"⏰ Hạn Sử Dụng"** MẶC
  ĐỊNH (vẫn có ô tick "Hiện cả dòng đã bán hết" để xem lại).
- Ghi lại rõ **"Người Cập Nhật Gần Nhất" = "Hệ thống (tự động — Số
  Lượng Bán)"** (khác hẳn tên người thật) — để phân biệt NGAY đây là
  tự động, không phải ai đó tự tay bấm Bán Hết.

**Chỉ dùng "Bán Hôm Nay"** (snapshot cố định trong ngày) — **KHÔNG BAO
GIỜ** dùng "Tổng Bán" (khoảng ngày người dùng tự chọn ở Báo Cáo/Đối
Chiếu) để tự động ghi dữ liệu — "Tổng Bán" chỉ là số XEM THAM KHẢO,
không gắn với bất kỳ hành động tự động nào.

**Kiến trúc**: `lib/shelfSalesAllocation.js` (bản sao SERVER-SIDE,
thuần logic, KHÔNG phụ thuộc DOM/`DB.*`, của
`computeShelfSalesAllocationByRecordId()` ở `module-vanhanh.js` —
**2 BẢN PHẢI SỬA ĐỒNG THỜI** nếu sau này đổi quy tắc phân bổ) +
`jobs/shelfAutoSoldOut.js` (chạy CHỈ trên `isSchedulerInstance`, ngay
sau mỗi lượt `syncTodaySalesQuantity()` THẬT SỰ thành công — không
chạy theo route fire-and-forget khi người dùng mở tab, tránh nhiều
tiến trình PM2 cluster cùng tự ghi). Có lớp chắn kiểm tra lại "Số
Lượng" NGAY TRONG giao dịch khoá trước khi ghi — nếu 1 nhân viên vừa
tự tay Bán Hết/sửa lại dòng đó đúng lúc job chạy tới, job sẽ KHÔNG ghi
đè thao tác tay mới hơn.

**Vá 1 race condition CONFIRMED do agent review độc lập phát hiện**
(trước khi merge): lớp chắn ban đầu CHỈ kiểm tra "quantity ≤ 0" — nếu
nhân viên bấm "💾 Cập Nhật" sang 1 SỐ DƯƠNG KHÁC (đếm lại còn, ví dụ,
8 — KHÔNG phải Bán Hết) đúng vào khoảng giữa lúc job đọc snapshot để
tính toán và lúc job khoá được đúng dòng đó, job vẫn ghi đè thẳng về 0
(mất số liệu tay vừa đếm + xoá dấu vết ai cập nhật). Đã vá đúng gốc:
so sánh quantity TƯƠI đọc ngay trong giao dịch khoá với CHÍNH quantity
đã dùng để TÍNH allocation lúc đầu — khác nhau DÙ THEO HƯỚNG NÀO (không
chỉ riêng "đã về 0") đều bỏ qua, để lượt job kế tiếp (5-20 phút sau) tự
tính lại với dữ liệu mới nhất.

**Test**: `test-shelf-sales-allocation-lib.js` (11 kịch bản thuần
logic, đối chiếu CHÍNH XÁC từng con số với
`test-shelf-sales-fefo-today-priority.js` để 2 bản không trôi dạt khác
nhau) + `test-shelf-auto-sold-out-job.js` (9 kịch bản tích hợp đầy đủ
qua job thật — kể cả 2 race condition riêng biệt, cách ly nhiều siêu
thị, nhiều lô hôm nay/quá khứ) — tự xác nhận bắt được lỗi thật qua
self-verify (tắt bản vá thì fail đúng dự đoán, bật lại thì pass). Hồi
quy toàn bộ test "Số Lượng Bán"/Đối Chiếu liên quan, không regression.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
schema/biến môi trường/dependencies.

## "📊 Báo Cáo": mở rộng "Xem Toàn Bộ Tab Báo Cáo" (reportViewAll) ra 24 báo cáo, loại trừ TOÀN BỘ Nhân Sự (12/2026, v32.46)

Theo yêu cầu TRỰC TIẾP của người dùng: *"người được cấp quyền xem toàn
bộ module báo cáo thì có thể xem được tất cả các báo cáo hiện tại ở
các module mà không cần phải truy cập vào từng module"*.

**Hiện trạng trước đợt này** (phát hiện lúc nghiên cứu): quyền
**"👁️ Xem Toàn Bộ Tab Báo Cáo"** (`reportViewAll`, Phân Quyền → mục
24) đã tồn tại từ 10/2026, nhưng **CHỈ ảnh hưởng nút nào HIỆN trên
nav** — dữ liệu thật trả về vẫn luôn đòi đúng quyền module gốc, trừ
đúng 2 ngoại lệ đã làm trước đó: **Checklist** và **Mua Hàng (BAS/
Chiết Khấu)**. Nghĩa là cấp `reportViewAll` cho 1 người, họ thấy nút
"Báo Cáo Hợp Đồng" nhưng bấm vào vẫn bị chặn/rỗng nếu không có quyền
vào module Hợp Đồng thật — đúng vấn đề người dùng mô tả.

**Đã mở rộng cơ chế "xem chéo" đã chứng minh hoạt động tốt của
Checklist/Mua Hàng ra thêm 24 báo cáo khác** (`routes/reports.js`,
`REPORT_CROSS_VIEW_OPEN_COLLECTIONS`): docs, submissions,
paymentRequests, operationOrders, operationStoreOpenings,
operationRepairs, shelfRecords, contracts, carRegs, officeReqs,
meetings, meetingMinutes, internalPosts, itSupportTickets,
itPriceApprovals, itServiceRenewals, licenses, reportPeriods,
budgetPeriods, budgetLines, vppRegistrations, tasks,
uniformIssuances, **stocktakeSessions** (MỚI THÊM vào Báo Cáo lần
đầu — trước đây collection này hoàn toàn chưa có route lọc SQL riêng,
client tự rơi về dữ liệu đã tải sẵn qua GET /api/data, không có cách
nào "xem chéo"). `reportViewAll` (blanket) hoặc `reportExtraKeys`
(chọn RIÊNG từng báo cáo, chưa có màn admin chỉnh — hiện chỉ gán qua
script/DB trực tiếp) đều bỏ qua CẢ "Khối 0" (quyền vào module) lẫn
phạm vi phòng ban/quyền sở hữu bản ghi của 24 báo cáo này — người có
quyền thấy **TOÀN BỘ**, mọi phòng ban, giống hệt admin xem báo cáo đó.
Các bước lọc KHÔNG PHẢI an toàn-quyền (VD "licenses" ẩn bản gia hạn
con, "internalPosts" ẩn bài đang chờ duyệt) vẫn áp dụng bình thường —
chỉ bỏ qua bước thu hẹp theo QUYỀN, không bỏ qua quy tắc NGHIỆP VỤ.

**LỖI CÓ SẴN TỪ TRƯỚC đã phát hiện + vá cùng đợt này**: báo cáo
`rebateCalculations` (Mua Hàng/BAS) — filterFn phía dưới
(`filterRebateCalculationsForReportView`) ĐÃ hỗ trợ `reportViewAll`
từ lâu, nhưng gate "Khối 0" phía TRƯỚC lại KHÔNG có nhánh bỏ qua
riêng cho nó (khác `checklistSubmissions` đã làm đúng từ đầu) — người
chỉ có `reportViewAll` (không có quyền module Mua Hàng thật) vẫn bị
chặn 403 trước khi tới được filterFn. Đã vá bằng cách thêm
`rebateCalculations` vào đúng nhánh bỏ qua "Khối 0" cùng
`checklistSubmissions`.

**CỐ Ý LOẠI TRỪ TOÀN BỘ nhóm Nhân Sự** (xác nhận rõ ràng qua
AskUserQuestion với người dùng — chọn "Loại trừ TOÀN BỘ nhóm Nhân Sự
kể cả Đào Tạo/Tuyển Dụng/Thăng Tiến/Onboarding"): Phản Hồi Nhân Sự,
Hồ Sơ Onboarding/Offboarding (quy trình), Nghỉ Phép, Đổi Ca, Đào Tạo
(6 báo cáo), Tuyển Dụng (2), Thăng Tiến (2), Onboarding Tân Binh (2) —
**16 báo cáo này GIỮ NGUYÊN chỉ xem theo đúng quyền module gốc**, dù
về mặt kỹ thuật mở được y hệt 24 báo cáo kia. Áp dụng cả 2 tầng, nhất
quán với nhau để tránh "nút hiện nhưng bấm không được" (CLAUDE.md):
- **Dữ liệu thật** (`routes/reports.js`): 16 collection tương ứng
  KHÔNG có mặt trong `REPORT_CROSS_VIEW_OPEN_COLLECTIONS` — vẫn đòi
  đúng quyền module gốc như trước.
- **Nút nav** (`module-baocaoquantri.js`, `REPORT_VIEWALL_EXCLUDED_KEYS`):
  `isReportKeyVisible()` bỏ qua hẳn nhánh `reportViewAll`/
  `reportExtraKeys` cho 16 key này, rơi thẳng về điều kiện module gốc
  — nút chỉ hiện cho đúng người có quyền module Nhân Sự thật.

**Test**: `test-reports-crossview-expansion.js` (10 kịch bản HTTP thật
qua `routes/reports.js` — bao gồm xác nhận lỗi `rebateCalculations` đã
vá, xác nhận postFilter licenses vẫn áp dụng khi cross-view, xác nhận
nhóm Nhân Sự vẫn chặn) + `test-reports-nav-hr-exclusion.js` (27 kịch
bản Playwright thật — toàn bộ 16 key Nhân Sự + 7 key mẫu không-Nhân-Sự).
Tự xác nhận bắt được lỗi thật qua self-verify (tắt từng phần bản vá,
xác nhận đúng số kịch bản dự đoán fail, bật lại thì pass hết) — tự
phát hiện VÀ sửa ngay 1 lỗi trong chính bản vá đầu tiên của mình lúc
tự kiểm tra (thiếu nhánh bỏ qua "Khối 0" cho `rebateCalculations`).
Hồi quy `test-checklist-report-crossview.js`/`test-khoi0-*-gate.js`/
`test-report-permission-rollout.js`/`test-shelf-report-*`/
`test-stocktake-tab7-report.js`/`test-purchasing-rebate-calculate-
period.js`/`test-perm-matrix-client.js`, không regression.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
schema/biến môi trường/dependencies — `reportViewAll`/`reportExtraKeys`
đã tồn tại sẵn, không cần thêm quyền mới nào.

## Đồng Phục: Quy Trình MỚI "📝 Đăng Ký & Phân Bổ" — kho trung tâm + siêu thị tự đăng ký + đối soát tự động điều chỉnh + phiếu in (12/2026, v32.47)

Theo yêu cầu người dùng: thêm 1 quy trình **HOÀN TOÀN MỚI, TÁCH BIỆT**
song song với mô hình "đẩy xuống" cũ (Hành Chính tự phân bổ xuống
siêu thị, xem mục "Đồng Phục" phía trên) — mô hình MỚI đi theo chiều
NGƯỢC LẠI: siêu thị tự đăng ký nhu cầu, Hành Chính đối chiếu với kho
trung tâm thật rồi mới cấp phát. **Không đổi bất kỳ gì** ở mô hình cũ
(✅ xác nhận người dùng: "quản lý đồng phục vẫn nhìn thấy kho của toàn
hệ thống như hiện tại là không thay đổi và các luân chuyển kho có xác
nhận là không thay đổi").

**Tab mới "📝 Đăng Ký & Phân Bổ"** (module access riêng
`uniformRegistration`, độc lập với 4 tab cũ) — gồm 5 khối:

1. **🏬 Kho Trung Tâm** (Hành Chính — `uniformManage`): sổ nhập kho
   RIÊNG (`uniformStockIns`, cộng dồn mỗi lần nhập, KHÔNG liên quan
   tới tồn kho siêu thị/mô hình cũ). Tồn trung tâm = tổng đã nhập −
   tổng đã CAM KẾT cấp phát (trừ ngay lúc Hành Chính "✅ Xác Nhận Cấp
   Phát", trước cả khi siêu thị xác nhận nhận — giống hệt cách Điều
   Chuyển Kho trừ kho nguồn ngay lúc duyệt).
2. **🗓️ Kỳ Đăng Ký Đồng Phục** (Hành Chính): tạo kỳ, chọn tên/hạn
   đăng ký (để trống hạn = chỉ đóng bằng tay), TÍCH CHỌN mặt hàng —
   size cho phép đăng ký từ Danh Mục Đồng Phục (`uniformCatalog`, có
   sẵn — KHÔNG số lượng ở bước này, giống hệt yêu cầu "lấy sản phẩm
   từ kho trung tâm không có số lượng"). Đóng sớm bằng tay hoặc tự
   đóng khi qua hạn.
3. **📝 Đăng Ký Đồng Phục** (quyền MỚI `uniformRegister`, hoặc
   `uniformStoreManage` đã có sẵn tự động có năng lực này): chọn 1 kỳ
   đang mở, nhập số lượng cho từng mặt hàng — size (bảng giống hệt
   kiểu đăng ký Văn Phòng Phẩm) → gửi. Còn trong hạn thì sửa lại được
   bất cứ lúc nào (không tạo thêm bản ghi mới).
4. **⚖️ Đối Soát & Điều Chỉnh** (Hành Chính, chỉ dùng được sau khi kỳ
   đã đóng): "🔍 Kiểm Tra Kho" so tổng đăng ký với tồn kho trung tâm
   còn lại; "⚖️ Tự Động Điều Chỉnh" tự đề xuất cách chia khi thiếu
   hàng — **chia đều tối thiểu cho MỌI siêu thị đang đăng ký dòng đó
   trước (đảm bảo không ai bị 0, trừ khi kho ít hơn cả số siêu thị
   đang chờ)**, phần dư chia tiếp theo ưu tiên siêu thị đăng ký NHIỀU
   HƠN; vẫn sửa tay lại được từng ô (chỉ được GIẢM, không cho tăng
   vượt số đã đăng ký — cả client lẫn server đều chặn); "↺ Khôi Phục
   Số Đăng Ký Gốc" làm lại từ đầu. Đủ hàng mới "✅ Xác Nhận Cấp Phát"
   được (server tính lại toàn bộ, 409 kèm chi tiết nếu vẫn còn thiếu
   — không cho ghi nửa vời).
5. **📦 Phân Bổ — Xác Nhận Nhận** (siêu thị, `uniformStoreManage`):
   thấy phần đã được cấp phát cho mình → "✅ Xác Nhận Đã Nhận" — **CHỈ
   đúng lúc này** số lượng mới thật sự cộng vào "📊 Kho Đồng Phục"
   (công thức `computeUniformStock()`/`computeUniformStockClient()`
   **KHÔNG đổi 1 dòng nào** — hệ thống tự tạo/cập nhật 1 bản ghi "kỳ
   cấp phát" ẩn danh, `source:'REGISTRATION'`, không hiện ở danh sách
   "📦 Kỳ Cấp Phát" thường, chỉ để công thức cũ tự nhận ra và cộng
   đúng, xem `lib/uniformCentralRegistration.js`).

**🖨️ Phiếu in**: mỗi (kỳ, siêu thị) có 1 phiếu gộp đủ 3 mốc — Siêu Thị
Đăng Ký → Hành Chính Xác Nhận Cấp Phát → Siêu Thị Xác Nhận Nhận — xem
ở bảng "Đăng ký của siêu thị tôi"/"Phân Bổ — Xác Nhận Nhận". **Tiện
thể bổ sung luôn** phiếu cho mô hình CŨ (yêu cầu nghiệp vụ #6 — cấp
phát cho nhân viên "cũng tự động tạo ra phiếu để sau này có thể in ra
lưu") — nút "🖨️ Phiếu" mới ở bảng "Lịch Sử Cấp Phát"/"Đồng Phục Của
Tôi" (Hồ Sơ Cá Nhân), không đổi gì logic cấp phát/xác nhận đã có. Cả 2
loại phiếu dùng chung khung `.approval-slip` sẵn có (Xe/Hợp Đồng/
VPP...), không phát minh khuôn mới.

**Quyền mới `uniformRegister`** ("📝 Đăng Ký Đồng Phục", Cây Phân
Quyền khối 16): hẹp hơn `uniformStoreManage` — CHỈ cho nộp/sửa đăng
ký của siêu thị mình, KHÔNG kèm xác nhận nhận hàng/cấp phát nhân
viên/báo Hỏng-Hủy/điều chuyển kho (vẫn cần `uniformStoreManage` cho
các việc đó). Người có `uniformStoreManage` tự động có luôn năng lực
đăng ký, không cần cấp thêm.

**Phạm vi đã CỐ Ý CẮT BỚT** (ghi rõ để không hiểu nhầm là thiếu sót):
không làm "Tải File Danh Sách Sản Phẩm Để Đăng Ký" (Excel) cho kỳ —
chỉ làm đường "chọn từ Danh Mục Đồng Phục" (đã đủ đúng yêu cầu gốc
"...HOẶC lấy sản phẩm từ kho trung tâm"); không sinh Mã SKU cho mặt
hàng đi qua đường đăng ký mới (mô hình cũ vẫn sinh/dùng SKU bình
thường, không ảnh hưởng).

**Dữ liệu mới**: 3 bảng SQL mới hoàn toàn tách biệt —
`UniformStockIns`/`UniformRegPeriods`/`UniformRegistrations` (xem
`sql/schema.sql`, tự bọc `IF OBJECT_ID(...) IS NULL`) — KHÔNG đụng 4
bảng Đồng Phục cũ (`UniformPeriods`/`UniformTransfers`/
`UniformIssuances`/`UniformStockAdjustments`).

**Test**: `tests/test-uniform-central-registration-core.js` (31 kịch
bản thuần, cover đủ thuật toán chia công bằng + chặn tăng vượt gốc +
chặn vượt tồn kho trung tâm TOÀN CỤC qua nhiều kỳ + mọi ranh giới
quyền) + `tests/test-uniform-registration-flow.js` (Playwright THẬT,
bấm nút/gõ liệu/mở modal đúng luồng đầy đủ: nhập kho → tạo kỳ → đăng
ký (kể cả sửa lại) → đóng kỳ → đối soát/tự động điều chỉnh/chặn sửa
tay vượt gốc → xác nhận cấp phát → xác nhận nhận → xác nhận tồn kho
siêu thị tự cộng đúng qua công thức cũ → ranh giới quyền
`uniformRegister` → Khối 0 `moduleAccess.uniform`/`uniformRegistration`)
+ hồi quy toàn bộ bộ test Đồng Phục hiện có (`test-uniform.js`/
`test-uniform-phase2.js`/`test-uniform-ack.js`/
`test-khoi0-license-uniform-gate.js`...), không regression.

**Lỗi bảo mật đã phát hiện + vá TRƯỚC khi merge** (qua agent review
độc lập bắt buộc, xem quy tắc dự án): route `POST
/uniformRegistrations/:id/receive` trước đây ghi allocation vào
"shadow" `uniformPeriods` (vật chất hoá vào tồn kho siêu thị) TRƯỚC
khi kiểm tra quyền/trạng thái của chính đăng ký — 1 request bị từ
chối (sai dept, hoặc đăng ký còn SUBMITTED chưa được Hành Chính duyệt)
vẫn để lại "tồn kho ảo" đã ghi, và do có chốt chống ghi trùng khi
retry hợp lệ, tồn kho sau đó bị kẹt vĩnh viễn ở số liệu giả. Đã sửa:
chuyển đăng ký sang `RECEIVED` (qua đủ mọi kiểm tra) TRƯỚC, chỉ ghi
shadow period SAU KHI bước đó thành công thật sự. Đã thêm 2 kịch bản
Playwright xác nhận lỗi này không còn tái diễn (tự verify bắt đúng lỗi
cũ qua revert tạm thời trước khi vá, đúng quy trình dự án). Đồng thời
vá thêm 1 race condition liên quan: `POST /uniformStockIns/:id/delete`
giờ giữ CHUNG khoá `uniform_central_stock` với `confirm-allocation`
(trước đây không khoá gì, 2 thao tác chạy gần như đồng thời có thể
làm tồn kho trung tâm tính ra âm).

**Thao tác deploy**: **PHẢI chạy lại `server/sql/schema.sql`** (thêm
3 bảng mới, script tự bọc an toàn, không ảnh hưởng dữ liệu cũ) rồi
copy code + `pm2 restart`. Không có biến môi trường mới, không cần
`npm install` lại. Cần admin vào Cây Phân Quyền cấp quyền
`uniformRegister` (hoặc `uniformStoreManage` đã có sẵn) + bật checkbox
module "Đồng Phục — Đăng Ký & Phân Bổ" (Mục 0) cho đúng tài khoản cần
dùng tab mới.

## Đồng Phục: "📋 Danh Mục Đồng Phục" dùng chung giữa 2 luồng + cho phép Ghi Chú + Nhập/Xuất Excel (12/2026)

Người dùng dùng thử xong phản hồi 2 việc:

1. **"Tạo kỳ đăng ký rồi đâu cần kỳ cấp phát nữa"** — đã tạo được
   "🗓️ Kỳ Đăng Ký" (luồng MỚI, mục trên) nhưng màn vẫn còn "📦 Kỳ Cấp
   Phát" (luồng CŨ, thủ công, có từ trước dự án này) khiến rối, tưởng
   phải làm cả 2 bước. **Hướng xử lý**: 2 luồng vẫn giữ nguyên SONG
   SONG (không xoá luồng cũ — có thể vẫn cần cho trường hợp cấp phát
   ngoài chu kỳ đăng ký, VD đồng phục cho nhân viên mới tuyển giữa
   kỳ), nhưng giờ **bạn có thể ẩn hẳn luồng cũ đi** nếu không còn
   dùng: vào **Nhân Sự → Phân Quyền → Ma Trận/Mục 0**, tắt checkbox
   **"Đồng Phục — Kỳ Cấp Phát"** (`moduleAccess.uniformPeriods`) —
   nút subtab "📦 Kỳ Cấp Phát" sẽ biến mất khỏi mọi tài khoản, KHÔNG
   mất dữ liệu các kỳ cũ đã tạo (chỉ ẩn lối vào tạo kỳ MỚI).
2. Trước khi làm được bước (1) một cách an toàn, cần giải quyết 1
   vướng mắc: **"📋 Danh Mục Đồng Phục"** (nơi thêm/sửa mặt hàng+size)
   trước đây CHỈ nằm trong subtab "Kỳ Cấp Phát" — tắt subtab đó đi sẽ
   kẹt luôn việc quản lý danh mục, trong khi "🗓️ Kỳ Đăng Ký" (luồng
   mới) vẫn cần chọn mặt hàng từ ĐÚNG danh mục này. Đã sửa: khối Danh
   Mục giờ **DÙNG CHUNG**, hiện đầy đủ chức năng (xem/thêm/sửa/xoá) ở
   CẢ 2 subtab "Kỳ Cấp Phát" VÀ "🗓️ Kỳ Đăng Ký" — tắt
   `moduleAccess.uniformPeriods` xong, vẫn quản lý danh mục bình
   thường ngay trong màn "Đăng Ký & Phân Bổ", không cần bật lại gì cả.

Cùng đợt, bổ sung theo yêu cầu "cho phép thêm mặt hàng mới hoặc có
file upload, tải file mẫu và xuất file như Văn Phòng Phẩm (VPP), cho
phép ghi chú như vpp":

- **Thêm mặt hàng mới ngay trong lúc tạo Kỳ Đăng Ký** — bấm "+ Thêm
  Mặt Hàng" ở khối Danh Mục (nay hiện sẵn ngay phía trên form "🗓️ Kỳ
  Đăng Ký"), điền xong là khung "Chọn Mặt Hàng" bên dưới tự cập nhật
  NGAY, chọn được luôn cho kỳ đang tạo — không cần đóng/mở lại form.
- **Ghi Chú (tuỳ chọn)** cho mỗi mặt hàng (VD "hàng mới về, ưu tiên
  size L trở lên") — hiện ở cả Danh Mục lẫn khung "Chọn Mặt Hàng"
  (icon 📝, di chuột vào xem đầy đủ).
- **"⬇️ Tải Mẫu Excel" / "⬆️ Nhập Excel" / "⬇️ Xuất Excel"** cho Danh
  Mục Đồng Phục (3 cột: Tên Mặt Hàng, Danh Sách Size — cách nhau dấu
  phẩy, Ghi Chú) — tái dùng NGUYÊN engine "Tải Mẫu/Nhập/Xuất Excel
  danh mục" đã có sẵn dùng chung cho 7 danh mục khác (Khối/Ban, Chức
  Danh, Loại Xe, Phòng Họp, Ngành Hàng, Ngày Lễ, Mẫu Ca) — chỉ thêm 1
  cột cấu hình, không viết route/thư viện đọc file mới. Nhập Excel
  gộp theo Tên Mặt Hàng (trùng tên thì cập nhật size/ghi chú, giữ
  nguyên Mã SKU đã sinh; tên mới thì thêm mới) — **lưu ý**: để trống
  ô Ghi Chú khi Nhập Excel sẽ GIỮ NGUYÊN ghi chú cũ (không tự xoá),
  muốn xoá hẳn ghi chú của 1 mặt hàng thì sửa tay (bấm "✏️ Sửa", xoá
  trắng ô Ghi Chú, Lưu).

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không thêm phụ thuộc.

## Đồng Phục: thêm nút "▾ Thu Gọn" cho các khối danh sách DÀI (12/2026, v32.54)

Theo yêu cầu người dùng ("các mục mà dài trong module đồng phục đề có
nút thu gọn lại giúp tôi nhé") — các khối hiển thị danh sách/lịch sử
có thể phình to theo thời gian giờ có nút "▾ Thu Gọn" / "▸ Mở Rộng"
ngay cạnh tiêu đề, bấm là ẩn/hiện đúng phần nội dung đó (tiêu đề và
nút hành động phía trên luôn hiển thị, không bị ẩn theo):

- **📋 Danh Mục Đồng Phục** (dùng chung ở cả "Kỳ Cấp Phát" lẫn "Đăng
  Ký & Phân Bổ") — 2 nơi dùng CHUNG 1 trạng thái ẩn/hiện (cùng 1 khối
  DOM, chỉ hiện ở 1 subtab tại 1 thời điểm).
- **🗓️ Kỳ Đăng Ký Đồng Phục** (danh sách các kỳ đã tạo).
- **Đăng ký của siêu thị tôi (mọi kỳ)** (trong "📝 Đăng Ký Đồng Phục").
- **📋 Lịch Sử Cấp Phát Cho Nhân Viên**, **🧍 Đồng Phục Nhân Viên Đang
  Giữ**, **📋 Lịch Sử Hỏng / Hủy / Thu Hồi**, **📋 Lịch Sử Điều
  Chuyển** (trong "✅ Xác Nhận / Cấp Phát").

Các khối còn lại trong module (form nhập liệu, khối cần thao tác
ngay như "⏳ Chờ Duyệt"/"🚚 Đang Vận Chuyển"/"📦 Chờ Xác Nhận Nhận
Hàng" của Điều Chuyển Kho, "📊 Tồn Kho Đồng Phục", "🏬 Kho Trung Tâm")
KHÔNG thêm nút này — đây là nội dung chính cần thấy ngay khi vào
đúng tab đó hoặc cần hành động ngay, không phải danh sách/lịch sử
phình to theo thời gian.

Cơ chế dùng chung mới `toggleCollapsibleCard(bodyId, btnId)`
(`public/js/core.js`) — bất kỳ khối DÀI mới nào sau này cũng tái
dùng được ngay, không cần viết hàm riêng từng khối.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không thêm phụ thuộc.

## Đồng Phục: "👤 Đồng Phục Của Tôi" (tab mới) + Phiếu Thu Hồi Đồng Phục Từ Nhân Viên (12/2026, v32.55)

Người dùng phản hồi sau khi xem demo Phiếu Cấp Phát/Phiếu Đăng Ký:
muốn thêm **Phiếu Thu Hồi Đồng Phục Từ Nhân Viên**, rồi phát hiện
thêm 1 vấn đề lớn hơn khi thử trên tài khoản nhân viên thường: màn
"👕 Đồng Phục Của Tôi" sẵn có (trong **Hồ Sơ Cá Nhân** — bấm vào
tên/avatar góc trên bên phải → tab "👕 Đồng Phục Của Tôi") **khó tìm
thấy**, nên yêu cầu đưa hẳn vào **trong module Đồng Phục luôn** cho
dễ. Cả 2 việc đã làm xong:

1. **Phiếu Thu Hồi Đồng Phục Từ Nhân Viên** (mới) — cùng khuôn Phiếu
   Cấp Phát/Phiếu Đăng Ký đã có, bấm "🖨️ Phiếu" cạnh mỗi dòng "Thu
   hồi từ NV" ở bảng "📋 Lịch Sử Hỏng/Hủy/Thu Hồi" (hoặc ở tab mới
   bên dưới) để xem/in — có 2 chữ ký: "Người Thực Hiện Thu Hồi" (Giám
   Đốc Siêu Thị) và "Nhân Viên Trả Lại" (đóng dấu "ĐÃ XÁC NHẬN" sau
   khi nhân viên tự bấm xác nhận). **Chỉ áp dụng** cho thu hồi TỪ 1
   nhân viên cụ thể — báo Hỏng/Hủy thẳng từ kho (không gắn nhân viên
   nào) không có phiếu này.
2. **Nhân viên bị thu hồi giờ phải tự bấm "✅ Xác nhận đã trả"** (mirror
   đúng "✅ Xác nhận đã nhận" đã có cho Phiếu Cấp Phát) — Giám Đốc
   Siêu Thị chỉ xác nhận HỘ được khi nhân viên đó đã **nghỉ việc**
   (active=false), còn đang làm việc thì bắt buộc tự bấm.
3. **Tab MỚI "👤 Đồng Phục Của Tôi"** ngay trong module Đồng Phục
   (cạnh "📊 Kho Đồng Phục"/"📈 Tổng Quan") — **LUÔN hiện cho MỌI
   tài khoản**, không cần bất kỳ quyền uniform* nào (uniformManage/
   uniformStoreManage/uniformApprove/uniformRegister), gộp 2 danh
   sách CỦA CHÍNH người đang đăng nhập: "👕 Đồng Phục Tôi Đã Nhận" và
   "↩️ Đồng Phục Tôi Bị Thu Hồi" — mỗi dòng có nút tự xác nhận (nếu
   đang chờ) + "🖨️ Phiếu" xem/in ngay. Đây là màn THỨ 2 cho cùng mục
   đích — màn cũ trong Hồ Sơ Cá Nhân vẫn còn nguyên (chưa xoá, chỉ
   thêm Phiếu Cấp Phát, chưa có Phiếu Thu Hồi), nhưng từ nay nên
   hướng dẫn nhân viên dùng tab MỚI trong module Đồng Phục vì dễ tìm
   hơn hẳn.
   - **Thay đổi quyền truy cập quan trọng cần biết**: để nhân viên
     thường vào được module Đồng Phục và thấy tab này, đã **nới cổng
     vào MODULE** (`canAccessUniformModule()`) — trước đây CHỈ 4
     quyền uniformManage/uniformStoreManage/uniformApprove/
     uniformRegister mới vào được, nay CHỈ còn gác theo đúng checkbox
     Mục 0 "Đồng Phục" (mặc định bật cho mọi người, admin vẫn tắt
     được qua Phân Quyền → Ma Trận/Mục 0 nếu muốn chặn hẳn 1 người/
     nhóm). **Tác dụng phụ cần biết**: "📊 Kho Đồng Phục" và
     "📈 Tổng Quan" (2 tab vốn dĩ KHÔNG đòi quyền uniform* nào từ
     trước, chỉ gác theo checkbox riêng của chính nó) giờ cũng hiện
     được cho MỌI nhân viên (trước đây họ không vào được module nên
     chưa bao giờ thấy 2 tab này) — không phải lỗ hổng mới (2 tab này
     chỉ xem số liệu tồn kho/thống kê, không có thao tác ghi gì), chỉ
     là thay đổi hiển thị cần lưu ý nếu có số liệu muốn giữ kín riêng
     cho quản lý. 4 tab quản trị thật sự (Kỳ Cấp Phát/Xác Nhận-Cấp
     Phát/Đăng Ký & Phân Bổ) VẪN gác đúng 4 quyền như cũ, không đổi
     gì cả — nhân viên thường mặc định rơi thẳng vào tab "Của Tôi"
     (không phải Kho Đồng Phục) khi lần đầu mở module.
   - **Lỗi đã vá cùng đợt (phát hiện khi viết tính năng này)**: server
     (`canViewUniformStockAdjustment()`, `lib/recordViewScope.js`)
     trước đây THIẾU hẳn điều kiện cho nhân viên tự xem bản ghi thu
     hồi CỦA CHÍNH MÌNH (khác `canViewUniformIssuance()` đã có từ
     trước) — dù có build xong tab "Của Tôi" cũng không hiển thị được
     gì cho phần Thu Hồi nếu không vá lỗi này trước.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không thêm phụ thuộc.

## Đồng Phục: thêm khối "↩️ Đồng Phục Tôi Bị Thu Hồi" vào Hồ Sơ Cá Nhân (12/2026, v32.56)

Theo yêu cầu người dùng ("triển khai thêm vào Hồ Sơ Cá Nhân luôn
phần Thu Hồi") — màn **"👕 Đồng Phục Của Tôi"** sẵn có trong **Hồ Sơ
Cá Nhân** (bấm tên/avatar góc trên bên phải → tab "👕 Đồng Phục Của
Tôi") trước đây **chỉ có khối cấp phát**, nay có thêm khối
**"↩️ Đồng Phục Tôi Bị Thu Hồi"** ngay bên dưới — cùng khuôn (nút
"✅ Xác nhận đã trả" + "🖨️ Phiếu") như tab "👤 Đồng Phục Của Tôi"
trong module Đồng Phục (v32.55). Giờ có **2 nơi tương đương** cho
cùng 1 việc — nhân viên dùng nơi nào quen/tiện hơn cũng được, dữ
liệu và trạng thái xác nhận luôn đồng bộ (cùng 1 nguồn
`DB.uniformStockAdjustments`).

**Lỗi thật đã vá cùng đợt** (phát hiện khi thêm khối mới, áp dụng
luôn cho cả khối cấp phát cũ): mở Hồ Sơ Cá Nhân → tab "Đồng Phục Của
Tôi" trước đây CHỈ nạp file mã nguồn (`module-dongphuc.js`) mà
**thiếu** bước tải dữ liệu thật (`uniformIssuances`/
`uniformStockAdjustments` qua `GET /api/data/lazy/uniform`) — 1 nhân
viên mở thẳng Hồ Sơ Cá Nhân **mà chưa từng vào module Đồng Phục đầy
đủ trong phiên đăng nhập đó** có thể thấy sai "chưa được cấp phát
đồng phục nào" dù thực tế đã có, chỉ vì dữ liệu chưa kịp tải. Nay
tab này tự tải đủ dữ liệu mỗi lần mở, không phụ thuộc đã từng mở
module Đồng Phục hay chưa.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không thêm phụ thuộc.

## Hợp Đồng Lao Động: chấm dứt tay (TERMINATED/EXPIRED) nay tự cascade Hồ Sơ Nhân Sự sang "Đã nghỉ" (12/2026, v32.48)

LỖI THẬT đã vá (báo cáo người dùng, kèm ảnh chụp thật — hợp đồng
BL252 đã "⛔ Đã chấm dứt" nhưng Hồ Sơ Nhân Sự vẫn "✅ Đang làm việc",
khiến "🔍 Kiểm Tra Nhân Sự Cũ"/Tái Tuyển tra đúng CCCD + Ngày sinh
KHÔNG TÌM THẤY GÌ): nút "🚪 Chấm Dứt Hợp Đồng" (Hợp Đồng Lao Động,
`POST /laborContracts/:id/status`) trước đây CHỈ đổi trạng thái hợp
đồng, không hề cascade sang Hồ Sơ Nhân Sự — khác hẳn 2 đường đã có sẵn
từ trước CÓ cascade đúng (Offboarding hoàn tất; "✏️ Chấm Dứt Thử
Việc"). Giờ: chuyển tay hợp đồng sang "Đã chấm dứt"/"Hết hạn" sẽ TỰ
chuyển luôn Hồ Sơ Nhân Sự tương ứng sang "Đã nghỉ" (ghi lại lịch sử
sửa hồ sơ, hiện alert xác nhận cho người dùng biết), để sau đó dùng
được ngay "🔍 Kiểm Tra Nhân Sự Cũ" tra CCCD/Ngày sinh để Tái Tuyển.

Không cascade nếu hồ sơ đã "Đã nghỉ" từ trước hoặc chưa hoàn tất
Onboarding (DRAFT) — không đụng nhầm hồ sơ không liên quan.

**Dữ liệu cũ đã kẹt TRƯỚC bản vá này** (như BL252): bản vá code chỉ
sửa các lượt chuyển trạng thái MỚI từ nay — chạy thêm 1 lần
`scripts/fix-profile-status-on-contract-terminated.js` (dry-run mặc
định, `--confirm` để ghi thật) để quét vá nốt các hồ sơ đã kẹt sẵn từ
trước (chỉ sửa hồ sơ KHÔNG còn hợp đồng nào khác đang hiệu lực, không
đụng nhầm người thật sự vẫn đang làm việc).

**Thao tác deploy**: copy code + `pm2 restart`, sau đó chạy script vá
dữ liệu cũ nêu trên (xem hướng dẫn chạy ngay trong file script). Không
có biến môi trường mới, không đổi `schema.sql`, không cần `npm install`
lại.

## Nút "Duyệt" đổi rõ thành "Duyệt & Ký Điện Tử" ở mọi màn phê duyệt dùng chung engine (12/2026, v32.49)

**Bối cảnh**: từ v32.39, MỌI lượt phê duyệt qua engine phê duyệt dùng
chung (`lib/workflowEngine.js`) đã tự sinh 1 mã xác thực (hash SHA-256,
"Ký Điện Tử Cơ Bản") ghi kèm lịch sử duyệt — nhưng nút bấm vẫn chỉ ghi
"✅ Duyệt"/"✅ Phê Duyệt" như trước, không hề nói rõ cho người dùng biết
việc ký điện tử đang diễn ra. Theo yêu cầu người dùng ("Đổi nút 'Duyệt'
thành rõ ràng là ký điện tử"), đổi nhãn nút XÁC NHẬN CUỐI (nút thật sự
thực hiện hành động, trong hộp thoại xác nhận) thành rõ ràng có "& Ký
Điện Tử", và các thông báo thành công sau khi duyệt cũng ghi rõ "(đã ký
điện tử)" — áp dụng ĐỒNG LOẠT cho **10 module** dùng chung engine này:

- 🚗 Đăng Ký Xe (carRegs)
- 📄 Tài Liệu (docs)
- 📑 Hợp Đồng (contracts) + Tài Liệu Ký của Hợp Đồng (contractsSignedFile)
- 🏷️ Phê Duyệt Giá IT (itPriceApprovals)
- 🏢 Phê Duyệt Văn Phòng/Mua Bán & Sửa Chữa (officeReqs)
- 💰 Đề Nghị Thanh Toán (paymentRequests)
- 📝 Văn Bản Trình/Tờ Trình (submissions)
- 📦 Đơn Đặt Hàng Vận Hành (operationOrders)
- 🖊️ Đăng Ký Văn Phòng Phẩm (vppRegistrations)

**Không đổi gì ở backend** — mã xác thực đã sinh sẵn từ v32.39, đợt này
chỉ sửa phần hiển thị (nhãn nút + câu thông báo), tập trung ở 2 điểm
dùng chung trong `core.js` (hằng số `APPROVAL_SIGN_SUFFIX` + hàm
`getStepAdvanceMessage()`) để tránh lặp lại logic ở từng module. **Vẫn
giữ đúng quyết định trước đây**: không bắt buộc nhập mã PIN/vân
tay/OTP gì thêm (chỉ 1 cú bấm là ký xong) — admin vẫn có thể tự bật
thêm xác thực lại (mật khẩu/OTP/PIN/vân tay-Face ID) riêng cho từng
người qua quyền `approverAuthLevel` nếu muốn, không bị đợt này đụng
tới. 8 module khác có nút phê duyệt riêng (Biên Bản Họp, Góc Chia Sẻ,
Giấy Phép, Nghỉ Phép/Đổi Ca, Đồng Phục, Huỷ Đăng Ký Đào Tạo, Ngân Sách
2.0, Từ Chối Khẩn Giá IT) dùng cơ chế duyệt RIÊNG (không qua engine
chung này, KHÔNG tự sinh mã xác thực) nên KHÔNG đổi nhãn — tránh gợi ý
sai rằng những nơi đó cũng có ký điện tử.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không cần `npm install`
lại.

## Checklist Kiểm Soát/VSATTP: hiện điểm chốt sống + làm nổi bật mục bị trừ điểm + cho chọn ảnh từ thư viện (12/2026, v32.50)

Theo phản hồi trực tiếp của bộ phận VSATTP, 2 thay đổi cho riêng
Checklist Kiểm Soát/VSATTP (mẫu "Trừ điểm theo hạng mục", `templateKind
=== 'DEDUCTION'`) — **không đụng gì tới Checklist Thường**:

1. **Khung "📊 Điểm hiện tại"** hiện ngay trên đầu form, cả lúc đang
   làm bài lẫn lúc xem lại trước khi Nộp — tự cập nhật mỗi khi nhập
   điểm trừ, hiện tổng điểm/điểm tối đa/% và "✅ Đạt"/"❌ Không đạt" nếu
   mẫu có cấu hình ngưỡng đạt. Chỉ mang tính tham khảo — server vẫn tự
   tính lại điểm chính thức khi Nộp Bài như trước, không đổi gì ở khâu
   chấm điểm thật.
2. **Tiêu chí đang có điểm trừ > 0** được tô viền/nền đỏ nhạt + huy
   hiệu "🔻 Đang trừ X điểm" ngay đầu dòng, giúp dò lại nhanh các lỗi
   khi xem lại cả bài dài, không phải đọc từng ô một.
3. **Cho chọn ảnh có sẵn trong thư viện điện thoại** (bỏ hẳn ép buộc
   mở thẳng camera, `capture="environment"`) — theo đúng nghiệp vụ
   thật: kiểm tra hết 1 lượt rồi mới ngồi làm báo cáo/gắn ảnh cuối giờ,
   không chụp ảnh tại chỗ từng mục. **Đánh đổi đã xác nhận với người
   dùng**: VSATTP mất đảm bảo "ảnh chắc chắn chụp live tại hiện
   trường, không phải ảnh cũ" (lý do ban đầu ép camera, 11/2026) — vẫn
   giữ nguyên lớp khoá khác: 1 khi đã "✅ Xác Nhận Nộp Bài" (chuyển
   trạng thái Đã Nộp), server khoá cứng không cho sửa/thêm/xoá ảnh nữa
   (áp dụng cho CẢ 2 nguồn ảnh, chụp mới hay chọn từ thư viện).
   **Checklist Thường** (câu trả lời bị đánh giá lỗi) giữ nguyên hành
   vi cũ — vẫn ép mở camera lúc đang làm bài, chỉ bỏ ép khi vào "📋 Xem
   Lại Toàn Bộ Trước Khi Nộp" như trước, không đổi gì.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không cần `npm install`
lại.

## Xuất Excel VSATTP: thêm 2 sheet tổng hợp "Siêu thị"/"Cửa hàng" + Dashboard có "biểu đồ" (Thanh Dữ Liệu) (12/2026, v32.51)

Phát hiện: tính năng "Xuất Excel" THẬT của Dashboard VSATTP
(`POST /api/checklist/vsattp-dashboard/export`) trước giờ chỉ có
sheet Dashboard dạng BẢNG SỐ (không có gì giống biểu đồ) và KHÔNG có
2 sheet tổng hợp theo đơn vị — dù việc này từng được minh hoạ 1 lần
bằng 1 **file mẫu dựng tay** (không phải code ứng dụng) ở đợt trước,
nên lần bấm "Xuất Excel" thật trên app vẫn ra kết quả cũ. Đã viết vào
đúng code (`lib/checklistReportExport.js`) để chạy thật mỗi lần xuất:

1. **2 sheet mới "Siêu thị"/"Cửa hàng"**, nằm NGAY CẠNH sheet
   Dashboard (trước các sheet chi tiết từng đơn vị) — mỗi đơn vị 1
   dòng: Nhân Viên KSCL, Điểm Kiểm Tra Lần 1/Lần 2/Điểm TB (tô màu
   đỏ-vàng-xanh theo Điểm TB), điểm ĐẠT ĐƯỢC của từng hạng mục lớn
   (Lần 1/Lần 2) — lấy ĐÚNG công thức `computeDeductionScoring()`
   (`lib/checklist.js`, giờ trả về thêm `byCategory`), không tính lại
   riêng. Sắp xếp giảm dần theo Điểm TB; tên đơn vị bấm vào nhảy
   thẳng sang sheet chi tiết của đúng đơn vị đó (hyperlink nội bộ).
   Đơn vị chỉ kiểm tra 1 lần trong kỳ vẫn hiện đúng (cột Lần 2 để
   trống). Lấy ĐÚNG 2 lần GẦN NHẤT nếu 1 đơn vị có hơn 2 bài trong kỳ
   lọc.
2. **Dashboard**: 6 bảng Top 5/tỷ lệ vi phạm giờ có thêm "Thanh Dữ
   Liệu" (data bar, tính năng NGUYÊN BẢN của Excel) ở cột giá trị —
   mô phỏng trực quan giống biểu đồ cột ngang. **Lưu ý kỹ thuật đã
   xác nhận với người dùng**: thư viện Excel server đang dùng
   (ExcelJS) KHÔNG hỗ trợ tạo biểu đồ Excel thật (`addChart`) như
   công cụ dùng để dựng file mẫu minh hoạ trước đây — Thanh Dữ Liệu
   là cách gần nhất làm được mà không cần cài thêm phụ thuộc mới
   (không có rủi ro cài đặt trên server thật, hoạt động ổn định mọi
   phiên bản Excel/LibreOffice/Google Sheets).

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không cần `npm install`
lại (không thêm phụ thuộc mới).

## Xuất Excel VSATTP: Dashboard đổi sang biểu đồ ẢNH THẬT (thay cho Thanh Dữ Liệu) (12/2026, v32.52)

Người dùng xem bản Thanh Dữ Liệu (mục ngay trên, v32.51) xong phản
hồi: **"Chắc dashboard tôi vẫn cần biểu đồ giống ảnh gửi cho rõ
ràng"** — Thanh Dữ Liệu (ô tô màu trong Excel) không đủ rõ ràng như
ảnh biểu đồ cột thật người dùng gửi ban đầu. Vì ExcelJS không hỗ trợ
tạo biểu đồ Excel thật (`addChart`, đã xác nhận ở mục trên), đã đổi
sang: tự vẽ biểu đồ cột ngang bằng SVG (`lib/excelBarChartImage.js`,
tự ngắt dòng nhãn tiếng Việt dài), dùng thư viện **`sharp`** (phụ
thuộc npm MỚI) để chuyển SVG thành ảnh PNG thật, rồi nhúng ảnh đó
thẳng vào sheet Dashboard (`worksheet.addImage`) — nhìn giống hệt
biểu đồ cột ngang trong ảnh mẫu người dùng gửi, không còn là ô tô màu
nữa.

**Vẫn giữ được khả năng tìm-kiếm/đọc bằng Excel**: dù giá trị số giờ
nằm trong ảnh (không đọc được bằng Ctrl+F/Excel), tiêu đề mỗi bảng
("Top 5 Siêu Thị điểm TB cao nhất"...) và đơn vị tính ("Đơn vị: Số
Lần Vi Phạm"/"Đơn vị: Điểm TB"/"Đơn vị: Tỷ Lệ (%)") vẫn được ghi vào
1 ô Excel THẬT ngay phía trên ảnh — không chỉ vẽ trong ảnh — để vẫn
tìm-kiếm/đọc được, không mất khả năng tiếp cận (accessibility) so với
bản bảng số cũ.

8 bảng áp dụng: Top 5 Siêu Thị/Cửa Hàng điểm TB cao/thấp nhất (4
bảng), Top 5 Siêu Thị/Cửa Hàng nhiều vi phạm nhất (2 bảng), Tỷ lệ
Siêu Thị/Cửa Hàng vi phạm theo từng tiêu chí (2 bảng, không giới hạn
5 dòng — liệt kê mọi tiêu chí có vi phạm). 2 sheet tổng hợp "Siêu
thị"/"Cửa hàng" và bảng "Đã Làm/Chưa Làm Checklist" ở cuối Dashboard
không đổi gì (vẫn là bảng số thật như trước).

**Thao tác deploy — KHÁC với các lần merge VSATTP trước, cần làm
THÊM 1 bước**: ngoài copy code + `pm2 restart`, lần này **bắt buộc
chạy `npm install` lại** trong thư mục `server/` trước khi restart
(thêm phụ thuộc mới `sharp` — thư viện xử lý ảnh, cài có sẵn bản dựng
sẵn cho Linux, không cần công cụ build thêm). Không đổi `schema.sql`,
không có biến môi trường mới.

**⚠️ Lưu ý quan trọng (review độc lập phát hiện)**: `sharp` là phụ
thuộc NATIVE đầu tiên của server này (các gói khác như exceljs/mssql
đều thuần JS) — nếu binary của nó không nạp được trên đúng máy chủ
thật (hiếm khi xảy ra với Linux x64 phổ biến, nhưng có thể xảy ra nếu
copy `node_modules` từ máy khác thay vì tự `npm install` ngay trên
máy đó, hoặc máy chủ dùng kiến trúc/hệ thống khác thường như Alpine
musl), **CẢ SERVER sẽ không khởi động được** (không chỉ riêng tính
năng Xuất Excel VSATTP bị lỗi) — vì module này được nạp ngay lúc khởi
động, không phải lúc bấm nút. **Sau khi `npm install` xong trên máy
chủ thật, nên chạy thử `node -e "require('sharp')"` xác nhận không
lỗi TRƯỚC KHI `pm2 restart`**, để chắc chắn không làm sập toàn bộ hệ
thống.

## Đồng Phục: "⚖️ Đối Soát Kho & Điều Chỉnh" — cho chọn xác nhận cấp phát TỪNG siêu thị hoặc TẤT CẢ cùng lúc (12/2026, v32.57)

Theo yêu cầu người dùng: khi phân bổ đồng phục (kể cả sau khi đã bấm
"⚖️ Tự Động Điều Chỉnh"), Hành Chính **vẫn phải tự sửa lại được số
lượng từng siêu thị** (đã đúng từ trước — ô số lượng luôn cho sửa tay
tự do, kể cả sau khi tự động điều chỉnh), và **được chọn xác nhận cấp
phát riêng từng siêu thị hoặc tất cả cùng lúc**, vì có trường hợp
thiếu hàng chỉ muốn cấp cho một số siêu thị trước, số còn lại để đợt
sau — ý thứ 2 này trước đây **chưa làm được** (nút "✅ Xác Nhận Cấp
Phát" luôn xác nhận TẤT CẢ siêu thị đang chờ của kỳ cùng lúc, không
chọn được).

Nay ở bảng Đối Soát, mỗi cột siêu thị có thêm 1 checkbox ngay cạnh
tên (mặc định **tick sẵn hết**, giữ nguyên trải nghiệm cũ nếu không
đụng gì tới) — kèm 2 nút "☑️ Chọn Tất Cả"/"⬜ Bỏ Chọn Tất Cả". Nút
xác nhận tự đổi nhãn theo đúng số đã chọn (VD "✅ Xác Nhận Cấp Phát
(2/3 siêu thị đã chọn)"), và bị khoá (disabled) nếu chưa chọn siêu
thị nào. Bỏ tick 1 siêu thị thì:
- Siêu thị đó **giữ nguyên** trạng thái "Chờ đối soát" (SUBMITTED),
  không bị trừ tồn kho trung tâm, không chuyển sang Hành Chính/siêu
  thị xác nhận nhận hàng ở lượt này.
- Số thiếu hàng (nếu có) chỉ tính trên các siêu thị **đang được
  chọn** — siêu thị bị bỏ tick không làm "vướng" lượt xác nhận của
  các siêu thị khác dù nó đang thiếu hàng.
- Kỳ đăng ký đó **tự động hiện lại** ở ô chọn kỳ của màn Đối Soát cho
  đợt sau (cơ chế sẵn có từ trước không cần sửa gì — chỉ cần còn ít
  nhất 1 siêu thị SUBMITTED), lúc đó bảng chỉ còn hiện đúng (các)
  siêu thị chưa được xác nhận, nhập thêm hàng vào kho rồi xác nhận
  nốt bình thường.

Hoàn toàn tương thích ngược — không chọn gì khác (giữ nguyên tick sẵn
hết) thì hành vi y hệt trước đây.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không thêm phụ thuộc.

## Đào Tạo: đổi 3 ô chọn nhiều (giáo trình/chương trình) từ "giữ Ctrl/Cmd" sang tick checkbox (12/2026, v32.58)

Theo yêu cầu người dùng — các ô chọn NHIỀU mục cùng lúc trong module Đào Tạo
trước đây dùng `<select multiple>` native (phải giữ phím Ctrl/Cmd rồi bấm
từng dòng để chọn nhiều — khó dùng, đặc biệt **không dùng được trên điện
thoại/máy tính bảng**). Nay cả 3 chỗ sau đổi sang danh sách tick checkbox
từng dòng (đúng khuôn đã có sẵn ở "Tài Liệu Đào Tạo Đính Kèm" — Lộ Trình
Đào Tạo Tân Binh):

1. **"Giáo Trình Đọc Bắt Buộc"** — form "+ Tạo Lớp Mới" (Lớp Học).
2. **"Giáo Trình"** — modal "✏️ Sửa Lớp Học" (cùng danh sách tài liệu, nay
   tự tick sẵn đúng các tài liệu lớp đã chọn trước đó).
3. **"Các Cấp Bậc" → danh sách chương trình bắt buộc của từng cấp** — "Lộ
   Trình Thăng Tiến".

Không đổi dữ liệu lưu xuống (`documentIds`/`requiredCourseIds` vẫn là mảng
id y hệt trước), không đổi quy tắc bắt buộc chọn ít nhất 1 mục (Cấp Bậc vẫn
báo lỗi nếu chưa tick gì). Tick/bỏ tick giữ nguyên trạng thái qua các lần
chuyển tab trong Đào Tạo (không bị mất tích chọn đang xây dở), giống hệt
hành vi `<select multiple>` cũ.

**Thao tác deploy**: chỉ cần copy code + `pm2 restart`. Không đổi
`schema.sql`, không có biến môi trường mới, không thêm phụ thuộc.

## Đồng Phục: gỡ hẳn tab "📦 Kỳ Cấp Phát" cũ (12/2026, v32.59)

Theo yêu cầu người dùng, tab "📦 Kỳ Cấp Phát" (Hành Chính tự nhập số lượng rồi
phân bổ xuống siêu thị) đã được gỡ khỏi ứng dụng, cùng khối "✅ Xác Nhận Nhận
Đồng Phục Từ Hành Chính" ở tab "✅ Xác Nhận / Cấp Phát". Các hướng dẫn cũ hơn
trong file này còn nhắc tới 2 màn đó không còn áp dụng.

- **Luồng duy nhất còn lại**: "📝 Đăng Ký & Phân Bổ" (kho trung tâm → kỳ đăng
  ký → siêu thị đăng ký → đối soát/cấp phát → siêu thị xác nhận nhận).
- **Giữ nguyên**: cấp phát cho nhân viên, đang giữ, hỏng/hủy, thu hồi, điều
  chuyển kho, Kho Đồng Phục, Tổng Quan, Đồng Phục Của Tôi.
- **Dữ liệu cũ KHÔNG bị xoá.** Phần siêu thị đã xác nhận nhận vẫn tính vào tồn
  kho. Phần CHƯA xác nhận (hoặc kỳ chưa duyệt) không còn màn nào để xác nhận —
  cần thì làm lại qua "Đăng Ký & Phân Bổ".
- **Mã SKU** nay được sinh khi siêu thị xác nhận đã nhận ở luồng mới.
- **Sửa lỗi "✅ Xác Nhận Đã Nhận"**: trước đây nếu CSDL lỗi đúng lúc ghi kho,
  đăng ký đã chuyển "Đã nhận" nhưng hàng không vào kho và bấm lại bị từ chối.
  Nay nút vẫn hiện để siêu thị bấm lại, hàng chỉ vào kho đúng 1 lần.
- **Phân quyền**: bỏ checkbox "Đồng Phục — Kỳ Cấp Phát" ở Mục 0; quyền
  `uniformApprove` nay chỉ còn dùng để duyệt Điều Chuyển Kho.

**Triển khai**: chỉ copy code + `pm2 restart`.

## Ma Trận Phân Quyền: sửa lỗi tự khoá module khi nhập Excel / Sửa Nhanh Trên Web (12/2026, v32.60)

Ô "Quyền Vào Module" (Mục 0) chưa từng đặt nghĩa là được vào, nhưng Ma Trận hiện
thành "N"/không tích. Lưu lại, kể cả chỉ để cấp một quyền khác, sẽ khoá luôn
module đó mà bảng xem trước không báo. Người dùng thấy "được cấp quyền nhưng
không thấy". Nay hiện đúng "Y", và mọi thay đổi khoá/mở module đều hiện ở bảng
xem trước.

- **Tài khoản đã bị khoá nhầm trước đó không tự mở lại**: vào Phân Quyền, sửa
  tài khoản, tích lại module ở Mục 0.
- **File Excel đã xuất trước bản này** còn chữ "N" cũ: nên xuất lại trước khi sửa.
  Dòng nào khoá module sẽ không được tick sẵn và có cảnh báo đỏ.
- **Sửa kèm (Excel và Sửa Nhanh)**: người thuộc nhóm theo chức danh được cấp quyền
  riêng không còn bị mất khi lưu; gán nhóm thì quyền nhóm có tác dụng ngay; chuyển
  sang nhóm khác không còn giữ lại quyền của nhóm cũ.
- **Người chưa có nhóm lần đầu vào nhóm** (gán hàng loạt, thêm ở màn Nhóm, hoặc
  tự khớp theo chức danh): quyền riêng đang có, kể cả quyền Quản trị, được giữ
  nguyên. Trước đây bị thay sạch bằng quyền của nhóm.
- **Gỡ hết nhóm** của một người: hệ thống giữ nguyên quyền đang có (như trước nay),
  muốn thu hồi phải bỏ tick từng quyền. Khi người đó vào nhóm khác, quyền của
  nhóm cũ tự hết, chỉ còn quyền nhóm mới và quyền được cấp riêng.
- **Đổi chức danh và tích quyền riêng trong cùng một lần lưu**: quyền vừa tích
  không còn bị mất.
- **Tra một tài khoản** (chỉ đọc): `node scripts/diagnose-user-perms.js <tên đăng nhập>`.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Đồng Phục: Tổng Quan kỳ đăng ký, nhập kho bằng file, giao diện gọn hơn (12/2026, v32.61)

- **Tab "📝 Đăng Ký & Phân Bổ" đứng đầu** và mở sẵn khi vào module (với người có quyền ở tab này).
- **"📈 Tổng Quan" chuyển vào đầu tab này.** Người không vào được tab Đăng Ký & Phân Bổ vẫn
  có nút tab Tổng Quan riêng như cũ.
- **Tiến độ kỳ** (chỉ Hành Chính): chọn kỳ để xem số siêu thị, bấm vào ô để xem tên.

  | Ô | Nghĩa |
  |---|---|
  | Đã đăng ký | Mọi siêu thị đã gửi đăng ký trong kỳ |
  | Chưa đăng ký | Siêu thị trong danh mục chưa gửi |
  | Chờ phân bổ | Đã gửi, Hành Chính chưa "Xác Nhận Cấp Phát" |
  | Đã phân bổ | Hành Chính đã xác nhận cấp phát |
  | Chờ siêu thị xác nhận | Đã phân bổ, siêu thị chưa "Xác Nhận Đã Nhận" |
  | Siêu thị đã xác nhận | Siêu thị đã xác nhận nhận hàng |

- **Nhập kho trung tâm bằng file**: "⬇️ Tải Mẫu" (có sẵn mọi mặt hàng và size), điền cột
  Số Lượng Nhập, "📥 Nhập Kho Bằng File", xem trước rồi bấm Nhập. Dòng trống hoặc 0 được bỏ
  qua; dòng lỗi hiện rõ và không được nhập. Số lượng gõ liền (1000, không gõ 1.000). Số
  lượng **cộng thêm** vào kho, nhập lại cùng một file sẽ cộng thêm lần nữa.
  "📤 Xuất Excel" ra tồn kho và lịch sử nhập.
- **Gọn giao diện**: Danh Mục Đồng Phục và bảng chi tiết tồn kho thu gọn sẵn; ba thao tác Cấp /
  Thu Hồi / Báo Hỏng gom vào một thanh ở tab Xác Nhận / Cấp Phát.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Kiểm Soát Hàng Hóa: phân biệt "chưa bán" với "chưa có số bán" (12/2026, v32.62)

- Cột bán hàng hiện **0** khi mặt hàng chưa bán, **"—"** khi chưa có dữ liệu bán của siêu thị đó.
- Dòng trạng thái dưới thanh tab cho biết số bán cập nhật lúc nào, hoặc vì sao chưa có:

  | Nội dung | Cách xử lý |
  |---|---|
  | BRGMART chưa có số bán hôm nay | Chờ lượt đồng bộ sau (30 phút/lần) |
  | BRGMART từ chối quyền | Báo IT BRGMART bật quyền báo cáo "Số lượng bán theo mã hàng" |
  | Lần lấy số bán bị lỗi | Xem Nhật Ký Lỗi Hệ Thống |
  | Chưa đủ số bán hôm nay: (tên siêu thị) | Kiểm tra Mã Điểm của siêu thị đó |
  | Chưa khai Mã Điểm: (tên siêu thị) | Khai ở Danh Mục Siêu Thị |

- Số của hôm qua còn sót lại không còn hiện thành "Bán Hôm Nay". BRGMART trả về rỗng thì hệ
  thống giữ số đã lấy trong ngày, không xoá.
- File xuất Nhật Ký Lỗi Hệ Thống đổi tên thành `hws_error_logs_export.xlsx`.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Đồng Phục: 6 ô tiến độ kỳ luôn hiện (12/2026, v32.63)

Tổng Quan luôn hiện đủ 6 ô tiến độ (Đã đăng ký, Chưa đăng ký, Chờ phân bổ, Đã phân bổ, Chờ siêu
thị xác nhận, Siêu thị đã xác nhận). Chưa tạo kỳ nào thì các ô bằng 0.

Phần tồn kho có ô **chọn siêu thị**: để trống là cộng tất cả, chọn một siêu thị thì các ô Tồn
kho / Đã cấp / Hỏng / Mất, bảng chi tiết và Xuất Excel chỉ tính siêu thị đó. Siêu thị chỉ xem
được kho của mình nên không có ô này.

Ở tab Xác Nhận / Cấp Phát, chọn một siêu thị ở ô lọc **Lịch Sử Cấp Phát Cho Nhân Viên** thì hiện
luôn tồn kho của siêu thị đó theo từng mặt hàng và size (chỉ Hành Chính).

**Triển khai**: chỉ copy code + `pm2 restart`.


## Kiểm Soát Hàng Hóa: theo API số lượng bán BRGMART bản 1.1 (12/2026, v32.64)

- Số bán hôm nay tự cập nhật **30 phút/lần** (trước là 20 phút), đúng khuyến nghị của BRGMART.
- Xem Tổng Bán theo khoảng ngày: tối đa **31 ngày** mỗi lần. Hệ thống lấy lần lượt từng ngày nên
  khoảng càng dài càng phải chờ lâu.
- BRGMART trả về thiếu nhiều dòng so với tổng số họ báo thì hệ thống báo lỗi (ghi rõ ngày nào khi xem
  theo khoảng ngày) và giữ số cũ.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Đồng Phục: mã phiếu tự động, thu hồi và báo hỏng theo phiếu đã cấp (12/2026, v32.65)

**Mã phiếu** do hệ thống tự sinh, không còn ô nhập tay. Mã siêu thị là **Mã Điểm** ở Danh Mục Siêu Thị
(khai nhiều mã thì lấy mã đầu). Siêu thị chưa khai Mã Điểm thì chưa cấp / thu hồi / báo hỏng được.
Mã nhân viên lấy từ Hồ Sơ Nhân Sự, chưa có hồ sơ thì dùng tên đăng nhập.

| Phiếu | Ví dụ |
|---|---|
| Cấp phát (lần thứ hai trong ngày là `_CP2`) | `HCRC_004_BL2625_22122026_CP1` |
| Thu hồi theo phiếu đó | `HCRC_004_BL2625_22122026_CP1_TH1` |
| Báo hỏng / hủy / mất theo phiếu đó | `HCRC_004_BL2625_22122026_CP1_HH1` |
| Báo hỏng / hủy hàng còn trong kho | `HCRC_004_KHO_22122026_HH1` |

- **Thu hồi / báo hỏng**: gõ tên đăng nhập hoặc tên nhân viên, chọn phiếu đã cấp còn đồ, nhập số lượng
  từng món. Một phiếu gồm được nhiều món. Lưu xong phiếu mở ra ngay để xem và in.
- "+ Thu Hồi" chỉ cho đồ còn tốt, nhập lại kho. Hỏng, hủy, mất dùng "+ Báo Hỏng / Hủy".
- Nhân viên đã nghỉ hoặc đã chuyển siêu thị: siêu thị **đã cấp** vẫn thu hồi được theo phiếu.
- Ba khung Cấp / Thu Hồi / Báo Hỏng chỉ mở một khung một lúc.
- Tab "Đồng Phục Của Tôi" có thêm mục **Hỏng / Hủy / Mất**, tách khỏi mục Bị Thu Hồi.
- **Phiếu cũ**: phiếu chưa có mã được điền mã lúc khởi động lại, tính theo ngày lập; mã đã gõ tay giữ
  nguyên. Các lần thu hồi cũ không ghi thuộc phiếu nào nên trừ vào phiếu cấp sớm nhất. Tồn kho không đổi.

**Triển khai**: chỉ copy code + `pm2 restart`. Cần khai đủ Mã Điểm cho mọi siêu thị.


## Tab con trong Đồng Phục và Đào Tạo (12/2026, v32.66)

Các tab xếp nhiều khối dọc có thêm **hàng tab con** ngay dưới tab lớn, mỗi lần chỉ hiện một khối. Chỉ
sắp xếp lại chỗ hiển thị: không thêm quyền bật/tắt, không đổi nút, số liệu hay quy trình.

| Tab | Tab con |
|---|---|
| Đồng Phục → Đăng Ký & Phân Bổ | Tổng Quan, Kho Trung Tâm, Kỳ Đăng Ký, Đăng Ký, Đối Soát & Phân Bổ, Xác Nhận Nhận Hàng, Danh Mục |
| Đồng Phục → Xác Nhận / Cấp Phát | Lịch Sử Cấp Phát, Đang Giữ, Hỏng / Thu Hồi, Điều Chuyển (ba nút Cấp / Thu Hồi / Báo Hỏng luôn ở trên) |
| Đào Tạo → Kế Hoạch Đào Tạo | Danh Sách, Lập Kế Hoạch / Nhập Excel, Theo Dõi Thực Hiện, Báo Cáo Năm |
| Đào Tạo → Ngân Hàng Câu Hỏi | Danh Sách, Tạo / Sửa Bài Test, Chấm Nghị Luận |
| Đào Tạo → Đào Tạo Tân Binh | Lộ Trình Của Tôi, Lộ Trình Mẫu, Phân Công, Đánh Giá Giai Đoạn 3 |
| Đào Tạo → Chương Trình, Kho Tài Liệu, Lộ Trình Thăng Tiến | Danh Sách, Tạo / Sửa |

- Tab con chỉ hiện khi người dùng có quyền xem khối đó. Chỉ có một khối thì không hiện hàng tab con.
- **Số đỏ** cạnh tên tab con là số việc đang chờ chính người đó xử lý.
- Mở lại thì vào đúng tab con xem lần cuối trên trình duyệt đó, trừ các tab nhập liệu.
- Ở Đào Tạo, bấm Sửa trong danh sách thì tự sang form; lưu xong tự về danh sách.
- Sửa lỗi: rời HCRC Đồng Hành hoặc Tuyển Dụng sang Đào Tạo thì khối cũ không còn hiện sót cuối trang.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Tab con ở Giá Bán Buôn, Công & Phép, Báo Cáo Xe, Báo Cáo Checklist (12/2026, v32.67)

Mở rộng hàng tab con của v32.66. Chỉ sắp xếp lại chỗ hiển thị: không thêm quyền, không đổi số liệu hay quy trình.

| Màn hình | Tab con |
|---|---|
| Hỗ Trợ IT → Cài Đặt Giá Bán Buôn | Thêm Giá Mới, Giá Đã Lên Lịch, Quản Lý Giá, Lịch Sử, Báo Cáo |
| Công & Phép → Quản Lý & Cấu Hình | Chấm Công, Phép Năm, Giờ Hành Chính & Ngày Lễ, Mẫu Ca, Máy Chấm Công |
| Đăng Ký Xe → Báo Cáo | Phòng Ban & Lái Xe, Xu Hướng, Xe Ghép Chuyến, Đánh Giá & Xác Nhận |
| Checklist → Báo Cáo → Checklist Siêu Thị/Cửa Hàng | Tổng Quan, Chưa Làm, Xếp Hạng, Bài Đã Nộp, Xuất Theo Mẫu Gốc |
| Checklist → Báo Cáo → Đánh Giá VSATTP | Tổng Quan, Chưa Làm, Xếp Hạng, Tỷ Lệ Vi Phạm, Bài Đã Nộp |

- Bộ lọc, thẻ số tổng và nút xuất Excel của báo cáo luôn nằm ngoài tab con, áp dụng cho mọi tab con.
- Ở Giá Bán Buôn, các nút quản trị (Kết Nối Siêu Thị, Giám Sát Kết Nối, Hàng Đợi...) vẫn ở trên cùng như cũ.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Kiểm Tra Giá hỏi trực tiếp, đồng bộ bảng giá chạy tiếp được (12/2026, v32.68)

- **Kiểm Tra Giá**: có mạng thì luôn hỏi giá trực tiếp BRGMART. Mất mạng, máy chủ lỗi hoặc quá 8 giây thì dùng
  giá lưu trên máy, có nhãn "📦 Giá lưu trên máy, lấy ngày …". BRGMART báo không có giá thì hiện đúng như vậy.
- Siêu thị gộp nhiều Mã Điểm (VD "217,305") được tra lần lượt từng Mã Điểm tới khi có giá.
- **Đồng bộ bảng giá** (1 lần/ngày/siêu thị, khi có người mở Kiểm Soát Hàng Hóa):
  - Lưu dần mỗi 2 phút. Máy chủ khởi động lại thì tự chạy tiếp từ chỗ dừng sau khoảng 10–15 phút, lần
    lượt từng siêu thị (có người mở tab của siêu thị nào thì siêu thị đó chạy luôn).
  - Mỗi Mã Điểm chỉ một lượt chạy, dù lượt đó kéo dài hơn 1 giờ.
  - Mã nào lấy lỗi thì giữ giá cũ. Lỗi 20 mã liên tiếp hoặc không lấy được giá nào thì dừng, các mã chưa lấy được
    giữ giá cũ, ghi Nhật Ký Lỗi (`jobs/priceSync`) và 1 giờ sau thử lại (24 giờ nếu BRGMART báo không có giá cho mọi mã).
  - Giá lưu ghi riêng ngày lấy của từng mã và chỉ dùng cho đúng siêu thị đã lấy.
- Cột `CapNhatLuc` ở `dbo.StorePriceSnapshots` là mốc cập nhật giá **do BRGMART trả về**, `FetchedAt` (giờ UTC) là
  lúc hệ thống mình bắt đầu lấy.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Tab con ở các màn Báo Cáo (12/2026, v32.69)

Mở rộng hàng tab con của v32.66–v32.67. Chỉ sắp xếp lại chỗ hiển thị: không thêm quyền, không đổi số liệu.

| Màn hình | Tab con |
|---|---|
| Báo Cáo → Tổng Hợp | Tổng Quan, Phê Duyệt & Hiệu Suất, Theo Phòng Ban, Tài Chính & Hành Chính |
| Báo Cáo → từng module | Số Liệu, Phân Tích Riêng (nếu module có), Tra Cứu & Xuất |
| Mua Hàng → Báo Cáo | Chi Tiết Điều Khoản, BAS Theo NCC, Đạt Bậc Thang, So Sánh Kỳ |
| Vận Hành → QLDA → Báo Cáo | Quá Hạn, Theo Hồ Sơ, Toàn Bộ Công Việc |
| Nhân Sự → Báo Cáo → Tổng Quan | Số Liệu Chung, Biến Động Nhân Sự, Hợp Đồng |
| Cơ Cấu Tổ Chức → Cấu Hình Đánh Giá KPI | Luồng Đánh Giá, Tra Cứu Theo Nhân Viên |

- Bộ lọc của báo cáo luôn nằm ngoài tab con; phạm vi lọc như trước. Không theo bộ lọc: Đạt Bậc Thang và So Sánh Kỳ
  (Mua Hàng), các chỉ số nhanh (Nhân Sự). Hai ô lọc "(Tổng Quan)" của QLDA chỉ tác động tab Toàn Bộ Công Việc.
- Ngày trong các màn này và trong file Excel của Mua Hàng → Báo Cáo hiện dạng dd/mm/yyyy.
- Khối "🔍 2. Tra Cứu Chi Tiết" nay mở sẵn trong tab con Tra Cứu & Xuất.
- Onboarding/Offboarding và Hợp Đồng Lao Động giữ nguyên vì chỉ có một danh sách.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Theo tài liệu API mới của BRGMART (22/12/2026, v32.70)

Số Lượng Bán 1.2, Giá Bán 1.0, Tồn Kho 1.4. Cấu hình (địa chỉ, API Key) và chu kỳ đồng bộ giữ nguyên.

- **Số bán theo khoảng ngày**: gửi kèm Mã Điểm để BRGMART lọc sẵn, không phải tải số bán của mọi siêu thị. Tab của
  một siêu thị chỉ lấy đúng siêu thị đó.
  - Có Mã Điểm khai sai thì BRGMART từ chối cả lượt: hệ thống ghi Nhật Ký Lỗi rồi lấy lại không lọc như trước. Xem một
    siêu thị chỉ có một Mã Điểm thì báo thẳng Mã Điểm đó sai.
- **Giá**: `capNhatLuc` là lần gần nhất giá của đúng mã đó thay đổi, màn Kiểm Tra Giá ghi "Giá đổi lần cuối".
  Mốc mới nhất của cả siêu thị cũ hơn 2 ngày thì hệ thống ghi Nhật Ký Lỗi (mỗi ngày một lần cho mỗi tiến trình máy chủ) để báo
  IT BRGMART.
- Bảng giá lưu trên máy có thêm mã vạch phụ, quét mã vạch phụ lúc mất mạng vẫn ra giá. Có tác dụng sau lượt
  đồng bộ giá kế tiếp của từng siêu thị.
- **Tồn Kho**: không phải sửa. Hệ thống vẫn lấy mọi siêu thị trong một lượt vì cần đủ số cho các báo cáo.

**Triển khai**: chỉ copy code + `pm2 restart`.


## Kiểm Soát Hàng Hóa: số bán theo từng dòng ở Báo Cáo (22/12/2026, v32.71)

- **Bán Hôm Nay, Tổng Bán, TB Bán/Ngày ở "📑 Báo Cáo"** (màn hình và Excel) chia về từng dòng, không lặp tổng của mã
  ở mọi dòng. Trừ hết dòng này mới sang dòng kế tiếp: dòng ghi nhận/cập nhật hôm nay trước, rồi dòng hết hạn sớm nhất,
  cùng quy tắc với "Số Lượng Còn Lại" ở Ghi Nhận và Hạn Sử Dụng. Cộng các dòng ra đúng tổng BRGMART trả về:
  - Bán nhiều hơn số đã ghi nhận: phần vượt nằm ở dòng cuối cùng còn hàng.
  - Mã không còn dòng nào có hàng: số bán nằm ở dòng cập nhật gần nhất.
  - Số âm (khách trả hàng): nằm ở dòng đầu tiên.
- **"Chỉ hiện mã có bán"**: ẩn mã chưa bán hôm nay và trong khoảng ngày đang xem. Mã có bán vẫn hiện đủ các dòng.
- **"🔄 Làm Mới"**, và số bán tự cập nhật 5 phút một lần khi đang mở Báo Cáo hoặc Đối Chiếu. Các tab có ô nhập liệu
  chỉ cập nhật khi mở lại tab, để không mất nội dung đang gõ.
- **Sửa lỗi trừ lặp**: khi một dòng được đánh dấu "Đã bán hết", hệ thống nhớ dòng đó đã trừ bao nhiêu. Trước đây lượt
  chạy sau trừ lại toàn bộ số bán trong ngày vào dòng kế tiếp, làm Còn Lại thấp hơn thật và có thể tự đánh dấu bán hết
  nhầm. Phần giảm trong ngày được nhớ ở mọi cách đổi số lượng (sửa, bán hết, ghi nhận lại). Dòng đã bị đánh dấu nhầm từ trước không tự khôi phục, cần nhập lại số lượng.
- **Hai mã hàng dùng chung một mã vạch**: mỗi mã chỉ trừ vào các dòng ghi đúng mã đó. Trước đây lấy số bán của một mã
  cho cả nhóm, có thể đánh dấu bán hết nhầm mã chưa bán.
- **Giá bán buôn**: CSDL phản hồi chậm lúc ghi dấu "đã đồng bộ" thì cuối lượt chạy ghi lại, tối đa 3 lần nữa.

**Triển khai**: chỉ copy code + `pm2 restart`.
