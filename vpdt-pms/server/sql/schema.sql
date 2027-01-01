/* ==========================================================
   VPDT - Văn Phòng Điện Tử
   SQL Server Schema
   ==========================================================
   Thiết kế: 1 bảng AppData lưu trữ toàn bộ các "collection"
   của ứng dụng (docs, contracts, meetings, users, workflows...)
   dưới dạng JSON, mỗi collection = 1 dòng.

   Đây là cách chuyển đổi trung thực nhất từ localStorage sang
   MSSQL: KHÔNG thay đổi cấu trúc dữ liệu, chức năng hay các
   module hiện có của ứng dụng - chỉ thay nơi lưu trữ.

   Danh sách DataKey tương ứng chính xác với các field của
   object `DB` trong file index.html:
     depts, cats, users, docs, workflows, deptWorkflows,
     submissions, submissionDeptWorkflows, contracts, meetings,
     carRegs, carDeptWorkflows, officeReqs,
     officeBuyDeptWorkflows, officeFixDeptWorkflows,
     officeInvestDeptWorkflows, formTemplates, emailConfig,
     systemLogs
   ========================================================== */

IF DB_ID('VPDT_DMS') IS NULL
BEGIN
    CREATE DATABASE VPDT_DMS;
END
GO

USE VPDT_DMS;
GO

-- Nhiều index bên dưới (VD UX_Docs_Code, UX_Submissions_Code...) là INDEX LỌC (filtered index, "WHERE
-- Code IS NOT NULL") — bắt buộc phiên làm việc phải bật QUOTED_IDENTIFIER, nếu không CREATE INDEX sẽ báo
-- lỗi Msg 1934. Driver
-- cũ (sqlcmd/ODBC) tự bật sẵn nên trước đây không phát hiện ra, nhưng sqlcmd18 (mssql-tools18, khuyến
-- nghị dùng cho Ubuntu 22.04+ trong HUONG_DAN_DEPLOY_UBUNTU.md) không tự bật — đặt tường minh ở đây để
-- chạy đúng với cả 2 phiên bản công cụ.
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.AppData', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppData (
        DataKey     NVARCHAR(100)   NOT NULL PRIMARY KEY,
        DataValue   NVARCHAR(MAX)   NOT NULL,
        -- Độ chính xác mili-giây (3), KHÔNG để mặc định (7) — cột này giờ còn đóng vai trò "version
        -- token" cho optimistic concurrency (xem lib/appData.js: getAppDataValueWithVersion() /
        -- setAppDataValueIfVersionMatches()). JS Date chỉ có độ chính xác mili-giây, nên nếu cột lưu
        -- chính xác hơn (100ns mặc định), giá trị đọc ra rồi gửi lại để so sánh WHERE UpdatedAt=@x sẽ
        -- KHÔNG BAO GIỜ khớp — mọi lần ghi đều báo xung đột giả (409) dù không ai ghi đè gì cả.
        UpdatedAt   DATETIME2(3)    NOT NULL DEFAULT SYSUTCDATETIME()
    );
END
ELSE
BEGIN
    -- Database đã tồn tại từ trước khi có optimistic concurrency (Bước 1) — hạ đúng độ chính xác cột
    -- UpdatedAt xuống mili-giây để hợp lệ dùng làm version token. Chỉ ALTER khi cột CHƯA đúng kiểu (tra
    -- INFORMATION_SCHEMA trước) — trước đây chạy ALTER COLUMN vô điều kiện ở MỌI lần deploy dù không có
    -- gì thay đổi, tốn 1 khoá schema không cần thiết trên bảng đọc ở gần như mọi request (audit Đợt 5,
    -- Giai đoạn 4). Vẫn an toàn chạy lại nhiều lần, không mất dữ liệu (chỉ cắt bớt phần dưới mili-giây
    -- vốn chưa được dùng) khi thực sự cần ALTER.
    IF EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'AppData' AND COLUMN_NAME = 'UpdatedAt'
          AND (DATA_TYPE <> 'datetime2' OR DATETIME_PRECISION <> 3 OR IS_NULLABLE <> 'NO')
    )
    BEGIN
        ALTER TABLE dbo.AppData ALTER COLUMN UpdatedAt DATETIME2(3) NOT NULL;
    END
END
GO

/* CẬP NHẬT: API /api/data (và các route con) giờ bắt buộc đăng nhập thật (xem routes/auth.js, lib/auth.js) — mật
   khẩu hash bằng bcrypt, phiên đăng nhập là JWT lưu trong cookie httpOnly. Không tạo bảng users
   riêng ở tầng DB: tài khoản nghiệp vụ vẫn là DB.users bên trong AppData (field "users") như thiết
   kế gốc, chỉ khác là server giờ tự xác thực/hash thay vì tin hoàn toàn vào client. */

/* CẬP NHẬT (Bước 6a — bắt đầu tách các collection tăng trưởng nhanh khỏi AppData sang bảng riêng
   theo dòng, xem lib/systemLogStore.js): nhật ký hệ thống (systemLogs) trước đây là 1 dòng JSON duy
   nhất trong AppData, GIỚI HẠN CỨNG 200 dòng gần nhất (cũ hơn bị ghi đè mất) vì mỗi lần ghi thêm 1
   log phải khoá + đọc/sửa/ghi lại NGUYÊN mảng. Chuyển sang bảng riêng, mỗi dòng log = 1 row thật:
   ghi thêm là 1 lệnh INSERT đơn giản (không còn khoá cả collection), cho phép giữ lịch sử dài hơn
   nhiều (xem RETENTION_KEEP trong lib/systemLogStore.js) mà không ảnh hưởng hiệu năng ghi. */
IF OBJECT_ID('dbo.SystemLogs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.SystemLogs (
        Id            BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Username      NVARCHAR(100)  NOT NULL,
        FullName      NVARCHAR(200)  NULL,
        -- 300 (không phải 100): đủ chứa giá trị đã MÃ HOÁ AES-256-GCM khi bật LOG_ENCRYPTION_KEY (xem
        -- lib/logCrypto.js) — chuỗi mã hoá dài hơn IP gốc đáng kể (tiền tố "enc:" + base64(iv+tag+cipher)).
        IpAddress     NVARCHAR(300)  NULL,
        Module        NVARCHAR(50)   NOT NULL,
        ActionType    NVARCHAR(100)  NOT NULL,
        TargetObject  NVARCHAR(200)  NULL,
        Description   NVARCHAR(MAX)  NOT NULL,
        Status        NVARCHAR(20)   NOT NULL DEFAULT 'SUCCESS'
    );
    CREATE INDEX IX_SystemLogs_CreatedAt ON dbo.SystemLogs (CreatedAt DESC, Id DESC);
END
ELSE
BEGIN
    -- Database đã tồn tại từ trước khi có mã hoá IpAddress (xem lib/logCrypto.js) — mở rộng cột nếu vẫn
    -- còn 100 ký tự cũ, đủ chứa giá trị đã mã hoá. Chỉ ALTER khi cột CHƯA đúng độ rộng (tra
    -- INFORMATION_SCHEMA trước, cùng khuôn đã dùng cho AppData.UpdatedAt ở trên) — an toàn chạy lại
    -- nhiều lần, KHÔNG mất dữ liệu (chỉ mở rộng, không thu hẹp).
    IF EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'SystemLogs' AND COLUMN_NAME = 'IpAddress'
          AND CHARACTER_MAXIMUM_LENGTH < 300
    )
    BEGIN
        ALTER TABLE dbo.SystemLogs ALTER COLUMN IpAddress NVARCHAR(300) NULL;
    END
END
GO

/* ErrorLogs (10/2026) — Nhật ký LỖI HỆ THỐNG, cùng khuôn dbo.SystemLogs ở trên nhưng lưu LỖI KỸ THUẬT
   (exception/crash/lỗi kết nối...) thay vì hành vi nghiệp vụ, xem lib/errorLogStore.js. Yêu cầu người
   dùng: trước đây lỗi kỹ thuật CHỈ xem được qua `pm2 logs` trên máy chủ — nguồn ghi là server.js (bọc
   console.error()/console.warn() toàn cục + bắt uncaughtException/unhandledRejection + middleware lỗi
   Express cuối chuỗi), KHÔNG có route client tự ghi như dbo.SystemLogs. */
IF OBJECT_ID('dbo.ErrorLogs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ErrorLogs (
        Id            BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Level         NVARCHAR(20)   NOT NULL DEFAULT 'ERROR',
        Source        NVARCHAR(200)  NULL,
        Message       NVARCHAR(MAX)  NOT NULL,
        Stack         NVARCHAR(MAX)  NULL,
        Username      NVARCHAR(100)  NULL,
        -- 300 (không phải 100): đủ chứa giá trị đã MÃ HOÁ AES-256-GCM khi bật LOG_ENCRYPTION_KEY — cùng
        -- lý do IpAddress ở dbo.SystemLogs, xem lib/logCrypto.js.
        IpAddress     NVARCHAR(300)  NULL
    );
    CREATE INDEX IX_ErrorLogs_CreatedAt ON dbo.ErrorLogs (CreatedAt DESC, Id DESC);
END
GO

/* CẬP NHẬT (Bước 6b — Công việc, xem lib/taskStore.js): giống hệt lý do ở systemLogs (Bước 6a) —
   trước đây MỌI thao tác (giao việc, nhận việc, cập nhật tiến độ, xin gia hạn, huỷ việc...) đều phải
   khoá + đọc/sửa/ghi lại NGUYÊN mảng "tasks" trong AppData, dù chỉ đổi ĐÚNG 1 công việc. Với nhiều
   người dùng thao tác Công việc khác nhau CÙNG LÚC, mỗi thao tác đều tranh chấp khoá ở mức "cả
   collection" dù về bản chất không hề đụng tới cùng 1 bản ghi. Chuyển sang bảng riêng, mỗi Công việc
   = 1 dòng: khoá dòng cụ thể (WITH UPDLOCK, HOLDLOCK WHERE Id=@id) thay vì khoá cả bảng.
   Id giữ NGUYÊN kiểu tạo cũ (Date.now() ở lib/recordActions.js, KHÔNG dùng IDENTITY) — id đã tồn tại
   trong dữ liệu cũ (di trú từ AppData) phải khớp đúng, không đổi cách sinh id.
   Payload giữ NGUYÊN VẸN toàn bộ object Công việc dạng JSON (nguồn dữ liệu chính) — các cột
   Status/AssignedTo/AssignedBy/SourceType/SourceCode chỉ là bản sao trích xuất để tiện lọc/tra cứu
   sau này, LUÔN đồng bộ với Payload ở mọi lần ghi (xem lib/taskStore.js). */
IF OBJECT_ID('dbo.Tasks', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Tasks (
        Id           BIGINT         NOT NULL PRIMARY KEY,
        CreatedAt    DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Status       NVARCHAR(20)   NOT NULL,
        AssignedTo   NVARCHAR(100)  NULL,
        AssignedBy   NVARCHAR(100)  NULL,
        SourceType   NVARCHAR(30)   NULL,
        SourceCode   NVARCHAR(100)  NULL,
        Payload      NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Tasks_CreatedAt ON dbo.Tasks (CreatedAt DESC, Id DESC);
END
GO

/* Vận Hành — cây công việc "Thực hiện" cho Mở Mới/Sửa Chữa Siêu Thị (lib/operationWorkItemStore.js).
   Bảng RIÊNG, KHÔNG dùng chung dbo.Tasks: subtasks của Công việc công ty chỉ 1 cấp phẳng và gắn chặt
   semantics "Nhận Việc/gia hạn/huỷ việc" của 1 người — ở đây cần cây ĐA CẤP thật (ParentWorkItemId) +
   bộ trạng thái riêng có bước "Nghiệm thu" (CHUA_BAT_DAU/DANG_THUC_HIEN/DANG_NGHIEM_THU/DA_NGHIEM_THU),
   tách hẳn để không đụng state machine Task dùng chung toàn công ty. Payload giữ NGUYÊN VẸN object công
   việc (cùng khuôn dbo.Tasks) — SourceType/SourceId/ParentWorkItemId chỉ là cột trích xuất để lọc/tra
   cứu nhanh theo hồ sơ nguồn hoặc theo cây, xem lib/operationWorkItemStore.js. */
IF OBJECT_ID('dbo.OperationWorkItems', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OperationWorkItems (
        Id               BIGINT         NOT NULL PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Status           NVARCHAR(20)   NOT NULL,
        ParentWorkItemId BIGINT         NULL,
        SourceType       NVARCHAR(30)   NOT NULL,
        SourceId         BIGINT         NOT NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OperationWorkItems_Source ON dbo.OperationWorkItems (SourceType, SourceId);
    CREATE INDEX IX_OperationWorkItems_Parent ON dbo.OperationWorkItems (ParentWorkItemId);
END
GO

/* SỬA LỖI (phát hiện khi triển khai đợt "Chi Phí Phê Duyệt/Danh Mục Đầu Tư/Thực Hiện linh hoạt"): cột
   SourceId ban đầu tạo kiểu INT (32-bit, tối đa ~2.1 tỷ) trong khi giá trị thật luôn là id kiểu
   Date.now() (mili-giây từ epoch, ~1.7 nghìn tỷ ở thời điểm hiện tại — VƯỢT TRẦN INT ngay lập tức) —
   khiến MỌI lần tạo công việc Thực hiện thật sự (POST /api/records/operationWorkItems) chắc chắn lỗi
   500 "Validation failed for parameter 'sourceId'" trên SQL Server thật, chỉ không bị phát hiện trước
   đây vì bộ test hiện có chạy qua mock backend (tests/testHarness.js) không đi qua kiểu dữ liệu SQL
   thật. An toàn chạy lại nhiều lần (chỉ ALTER khi cột CHƯA đúng kiểu, cùng khuôn cột AppData.UpdatedAt
   ở trên) — mở rộng INT -> BIGINT không mất dữ liệu đã có. */
IF OBJECT_ID('dbo.OperationWorkItems', 'U') IS NOT NULL AND EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'OperationWorkItems' AND COLUMN_NAME = 'SourceId' AND DATA_TYPE = 'int'
)
BEGIN
    DROP INDEX IX_OperationWorkItems_Source ON dbo.OperationWorkItems;
    ALTER TABLE dbo.OperationWorkItems ALTER COLUMN SourceId BIGINT NOT NULL;
    CREATE INDEX IX_OperationWorkItems_Source ON dbo.OperationWorkItems (SourceType, SourceId);
END
GO

/* LỊCH SỬ (Bước 6c-7g, không còn áp dụng): từ Bước 6c, hồ sơ nghiệp vụ dùng chung 2 engine generic
   lib/createValidation.js + lib/workflowEngine.js (submissions/docs/carRegs/officeReqs, cùng
   lib/recordActions.js cho contracts/meetingMinutes...) từng dùng CHUNG 1 bảng `dbo.Records` (cột
   Collection phân biệt từng loại) thay vì viết 1 bảng riêng cho mỗi collection. Từ Bước 7, mỗi
   collection dần "tốt nghiệp" sang bảng riêng có cột lọc thật (xem khối "BƯỚC 7" ngay dưới đây). Tới
   Bước 7g, TOÀN BỘ collection từng ở `dbo.Records` đã tốt nghiệp hết — bảng `dbo.Records` (cùng 2 index
   PK_Records/UX_Records_Collection_Code của nó) đã bị GỠ BỎ KHỎI SCRIPT NÀY (không còn được tạo mới):
   không còn tầng "bảng dùng chung" nào nữa, chỉ còn 2 tầng — bảng riêng (xem lib/recordStore.js
   DEDICATED_TABLES) hoặc AppData JSON (danh mục/cấu hình nhỏ) — collection MỚI từ nay bắt buộc có bảng
   riêng ngay từ đầu. Nếu DB của bạn còn bảng `dbo.Records` từ trước Bước 7g (không áp dụng cho DB mới
   hoàn toàn tạo sau thời điểm này), bảng đó đã rỗng/không còn code nào đọc/ghi — có thể tự DROP TABLE
   thủ công nếu muốn dọn hẳn, script này không tự làm (chỉ additive, không xoá gì). */

/* ==========================================================
   BƯỚC 7 — Tách các collection tăng trưởng nhanh (không giới hạn theo thời gian, KHÔNG bị chặn trần
   bởi số nhân sự/danh mục cấu hình) sang bảng riêng — cùng lý do và cùng khuôn đã áp dụng cho SystemLogs
   (Bước 6a)/Tasks (Bước 6b): bảng dùng chung trước đây chỉ có Collection/Id/Code/CreatedAt là cột SQL
   thật, MỌI field nghiệp vụ khác (status, dept, người tạo...) chỉ nằm trong Payload JSON — không lọc/
   sắp xếp được ở tầng CSDL, mọi request đều phải tải NGUYÊN cả collection vào Node rồi lọc bằng
   JavaScript. Ở quy mô nhỏ (hàng nghìn dòng) không sao, nhưng các collection tăng trưởng theo THỜI GIAN
   không giới hạn (chấm công mỗi ngày/mỗi nhân viên, thông báo hệ thống tự sinh liên tục, đơn hàng/hồ sơ
   mỗi sự kiện nghiệp vụ...) sẽ chạm ngưỡng hàng triệu dòng sau vài năm vận hành — đây là bước bắt đầu
   xử lý đúng nhóm collection đó (không áp dụng cho TOÀN BỘ collection còn lại — phần lớn bị chặn trần tự
   nhiên bởi số nhân sự/danh mục, không cần bảng riêng, xem thảo luận đã thống nhất với người dùng).

   Nguyên tắc thiết kế mỗi bảng ở Bước 7 (giữ NHẤT QUÁN với Tasks/OperationWorkItems đã có):
   - Payload NVARCHAR(MAX) vẫn là NGUỒN DỮ LIỆU CHÍNH (đầy đủ, không mất field nào) — an toàn ngay cả
     khi có field nào đó chưa được liệt kê thành cột trích xuất.
   - Chỉ trích xuất thành cột SQL thật ĐÚNG các field đã xác nhận dùng để lọc quyền xem
     (lib/recordViewScope.js) hoặc dùng ở Báo Cáo (module-baocaoquantri.js) — đây là field THỰC SỰ cần
     WHERE/index, không suy đoán thêm field khác chưa có bằng chứng dùng tới.
   - Id dùng Date.now() (khớp đúng mọi tham chiếu chéo hiện có: taskId, rootDocId...), không dùng IDENTITY.
   ========================================================== */

/* Thông báo trong app (lib/notifications.js) — sinh liên tục, không giới hạn theo thời gian (mỗi hành
   động nghiệp vụ ở BẤT KỲ module nào có thể tạo thông báo mới cho nhiều người nhận cùng lúc). Trước đây
   ở dbo.Records, mọi lượt "đánh dấu đã đọc" hay đếm số chưa đọc đều phải tải NGUYÊN mảng thông báo của
   TẤT CẢ mọi người rồi lọc theo username trong Node — trong khi bản chất truy vấn chỉ cần "thông báo của
   1 người". Username tách cột thật + index vì đây là DUY NHẤT điều kiện lọc (xem canViewNotification()/
   filterNotificationsForUser() ở lib/notifications.js — chỉ so username, không có field nào khác dùng
   để lọc quyền xem). IsRead tách cột thật vì đây là field bị SỬA thường xuyên nhất (mỗi lần người dùng
   mở thông báo) — tách riêng để UPDATE 1 cột thay vì ghi lại cả Payload mỗi lần đánh dấu đã đọc.
   CreatedAt: cột SQL dùng SYSUTCDATETIME() (giờ ghi thật, sắp xếp được) — KHÁC với field "createdAt"
   bên trong Payload (chuỗi hiển thị theo giờ Việt Nam dạng toLocaleString('vi-VN'), không sort được bằng
   SQL) — Payload["createdAt"] giữ nguyên để hiển thị, không dùng làm cột sắp xếp. */
/* UploadedFiles (lib/uploadedFiles.js) — ghi nhận CHÍNH CHỦ đã tải lên mỗi file qua POST /api/upload
   (rà soát bảo mật trước golive, 9/2026, phát hiện Cao): trước đây bất kỳ field fileUrl nào trong 1
   payload TẠO MỚI chỉ được kiểm ĐÚNG KHUÔN "/uploads/<tên-file>" (chống scheme javascript:/path
   traversal — xem UPLOADED_FILE_URL_RE ở lib/createValidation.js) mà KHÔNG kiểm CHÍNH NGƯỜI GỌI có
   thật sự là người vừa tải file đó lên hay không — 1 tài khoản có quyền TẠO ở module bất kỳ (VD Tài
   Liệu/Văn Bản Trình) có thể tự đặt fileUrl = đường dẫn THẬT của nạn nhân ở module khác (nếu biết/lộ
   URL) để giả làm chủ sở hữu, vượt qua toàn bộ phân quyền Xem/Tải theo hồ sơ mà lib/fileAuthz.js dựng
   (do findOwningRecord() ở đó lấy bản ghi ĐẦU TIÊN khớp fileUrl theo thứ tự cố định, không phân biệt
   bản ghi thật hay giả). Bảng này là NGUỒN SỰ THẬT duy nhất "ai đã tải file nào lên" — mỗi lần
   POST /api/upload thành công ghi đúng 1 dòng; assertPayloadFileUrlsOwnedByUser() (lib/uploadedFiles.js)
   quét lại MỌI field fileUrl trong payload TẠO MỚI (routes/create.js) và từ chối nếu file đó được ghi
   nhận thuộc về NGƯỜI KHÁC (không phải người đang gọi) — file KHÔNG có trong bảng (VD dữ liệu cũ trước
   khi có bảng này) vẫn được cho qua để không phá hồ sơ đang có, chỉ chặn đúng kịch bản giả mạo có bằng
   chứng rõ ràng. FileUrl vốn đã duy nhất toàn hệ thống (tên file random 16 hex + timestamp, xem
   routes/upload.js) nên dùng thẳng làm khoá chính, không cần cột Id riêng. */
IF OBJECT_ID('dbo.UploadedFiles', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UploadedFiles (
        FileUrl     NVARCHAR(300)  NOT NULL CONSTRAINT PK_UploadedFiles PRIMARY KEY,
        UploadedBy  NVARCHAR(100)  NOT NULL,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_UploadedFiles_UploadedBy ON dbo.UploadedFiles (UploadedBy);
END
GO

IF OBJECT_ID('dbo.Notifications', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Notifications (
        Id         BIGINT         NOT NULL CONSTRAINT PK_Notifications PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Username   NVARCHAR(100)  NOT NULL,
        IsRead     BIT            NOT NULL DEFAULT 0,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Notifications_Username_CreatedAt ON dbo.Notifications (Username, CreatedAt DESC, Id DESC);
END
GO

/* docs (lib/createValidation.js validateAndPrepareCreate 'docs' + lib/workflowEngine.js) — Dept/Status/
   Uploader tách cột thật vì đây đúng 3 field lib/recordViewScope.js canViewDoc()/filterDocsForUser()
   dùng để lọc quyền xem + Báo Cáo module-baocaoquantri.js dùng để nhóm/đếm. RootDocId (tự tham chiếu
   tới chính bảng này) tách cột vì đây là khoá nhóm "họ" phiên bản tài liệu (xem familyRootId() ở
   lib/recordStore.js) — cần lọc nhanh "mọi phiên bản của 1 tài liệu gốc" khi hiển thị lịch sử phiên bản.
   history[] (lịch sử duyệt, tăng theo mỗi hành động) CHƯA tách bảng con ở đợt này — không phải field bị
   lọc/WHERE trực tiếp (chỉ đọc kèm khi xem 1 hồ sơ cụ thể), giữ trong Payload đúng nguyên tắc chỉ tách
   cột có bằng chứng cần lọc SQL thật. */
IF OBJECT_ID('dbo.Docs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Docs (
        Id         BIGINT         NOT NULL CONSTRAINT PK_Docs PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code       NVARCHAR(100)  NULL,
        Dept       NVARCHAR(100)  NOT NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Uploader   NVARCHAR(100)  NULL,
        RootDocId  BIGINT         NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Docs_Dept_Status_CreatedAt ON dbo.Docs (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_Docs_RootDocId ON dbo.Docs (RootDocId);
    CREATE UNIQUE INDEX UX_Docs_Code ON dbo.Docs (Code) WHERE Code IS NOT NULL;
END
GO

/* submissions (Văn Bản Trình — lib/createValidation.js + lib/workflowEngine.js) — Dept/Creator/Status
   cùng lý do docs ở trên (lib/recordViewScope.js canViewSubmission()/filterSubmissionsForUser() + Báo
   Cáo). effectiveSteps/effectiveApprovers/selectedLayerMembers (snapshot cấu hình quy trình tại thời
   điểm tạo) CỐ Ý giữ trong Payload — hình dạng phụ thuộc cấu hình quy trình theo phòng ban admin tự
   thiết lập, không cố định để làm cột. */
IF OBJECT_ID('dbo.Submissions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Submissions (
        Id         BIGINT         NOT NULL CONSTRAINT PK_Submissions PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code       NVARCHAR(100)  NULL,
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Submissions_Dept_Status_CreatedAt ON dbo.Submissions (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_Submissions_Creator ON dbo.Submissions (Creator, CreatedAt DESC);
    CREATE UNIQUE INDEX UX_Submissions_Code ON dbo.Submissions (Code) WHERE Code IS NOT NULL;
END
GO

/* attendanceRecords (Chấm Công — lib/attendance.js) — ứng viên tăng trưởng NHANH NHẤT trong toàn bộ hệ
   thống (1 dòng/nhân viên/ngày, không có trần tự nhiên, cộng dồn qua nhiều năm chắc chắn tới quy mô
   triệu dòng). EmployeeCode+WorkDate tách cột thật (khoá tự nhiên UNIQUE đã áp dụng ở tầng ứng dụng,
   nay ràng buộc thêm ở CSDL) — đây cũng đúng 2 field lib/recordViewScope.js
   filterAttendanceRecordsForUser() dùng để lọc. RecordType tách cột vì Báo Cáo Chấm Công cần nhóm theo
   loại (WORK/LEAVE.../OVERTIME...) nhanh khi lọc theo khoảng ngày dài (cả năm). KHÔNG đưa vào Báo Cáo
   Quản Trị chung (module-baocaoquantri.js) — thuộc nhóm dữ liệu cực nhạy cảm đã chặn khỏi GET /api/data
   chung, giữ nguyên ngoại lệ đã thống nhất trước đây. */
IF OBJECT_ID('dbo.AttendanceRecords', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendanceRecords (
        Id            BIGINT         NOT NULL CONSTRAINT PK_AttendanceRecords PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        WorkDate      DATE           NOT NULL,
        RecordType    NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_AttendanceRecords_Employee_Date ON dbo.AttendanceRecords (EmployeeCode, WorkDate);
    CREATE INDEX IX_AttendanceRecords_Date_Type ON dbo.AttendanceRecords (WorkDate, RecordType);
END
GO

/* operationOrders (Vận Hành > Đơn Hàng — lib/createValidation.js + lib/recordActions.js) — Dept/Creator/
   Status cùng lý do docs/submissions (lib/recordViewScope.js canViewOperationOrder() + Báo Cáo).
   items[] (dòng hàng hoá) và history[] CHƯA tách bảng con ở đợt này — cùng lý do đã nêu ở docs.history
   (không phải điều kiện lọc SQL, chỉ đọc kèm theo đúng 1 hồ sơ). */
IF OBJECT_ID('dbo.OperationOrders', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OperationOrders (
        Id         BIGINT         NOT NULL CONSTRAINT PK_OperationOrders PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code       NVARCHAR(100)  NULL,
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OperationOrders_Dept_Status_CreatedAt ON dbo.OperationOrders (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE UNIQUE INDEX UX_OperationOrders_Code ON dbo.OperationOrders (Code) WHERE Code IS NOT NULL;
END
GO

/* operationStoreOpenings / operationRepairs (Vận Hành > Mở Mới & Sửa Chữa Siêu Thị — cùng khuôn field,
   xử lý chung 1 cặp hàm ở lib/recordActions.js theo sourceType) — Dept/Creator/EstimateStatus tách cột
   (EstimateStatus, không phải Status cũ đã bỏ theo Mục H, là trạng thái THẬT hiện dùng ở Báo Cáo +
   lib/recordViewScope.js). estimateItems[] (cây hạng mục đầu tư, có ParentId) và estimateHistory[]/
   history[] CHƯA tách bảng ở đợt này, cùng lý do docs.history. */
IF OBJECT_ID('dbo.OperationStoreOpenings', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OperationStoreOpenings (
        Id              BIGINT         NOT NULL CONSTRAINT PK_OperationStoreOpenings PRIMARY KEY,
        CreatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code            NVARCHAR(100)  NULL,
        Dept            NVARCHAR(100)  NOT NULL,
        Creator         NVARCHAR(100)  NULL,
        EstimateStatus  NVARCHAR(20)   NOT NULL,
        Payload         NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OperationStoreOpenings_Dept_Status_CreatedAt ON dbo.OperationStoreOpenings (Dept, EstimateStatus, CreatedAt DESC, Id DESC);
    CREATE UNIQUE INDEX UX_OperationStoreOpenings_Code ON dbo.OperationStoreOpenings (Code) WHERE Code IS NOT NULL;
END
GO

IF OBJECT_ID('dbo.OperationRepairs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OperationRepairs (
        Id              BIGINT         NOT NULL CONSTRAINT PK_OperationRepairs PRIMARY KEY,
        CreatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code            NVARCHAR(100)  NULL,
        Dept            NVARCHAR(100)  NOT NULL,
        Creator         NVARCHAR(100)  NULL,
        EstimateStatus  NVARCHAR(20)   NOT NULL,
        Payload         NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OperationRepairs_Dept_Status_CreatedAt ON dbo.OperationRepairs (Dept, EstimateStatus, CreatedAt DESC, Id DESC);
    CREATE UNIQUE INDEX UX_OperationRepairs_Code ON dbo.OperationRepairs (Code) WHERE Code IS NOT NULL;
END
GO

/* paymentRequests (Đề Nghị Thanh Toán — lib/createValidation.js + lib/recordActions.js) — Dept/
   CreatedBy/Status cùng lý do docs (lib/recordViewScope.js canViewPaymentRequest() + Báo Cáo).
   SourceModule+SourceId là FK ĐA HÌNH (polymorphic) tới contracts.id HOẶC officeReqs.id tuỳ
   SourceModule — không ràng buộc FK CỨNG được (2 bảng đích khác nhau), chỉ index để tra cứu nhanh
   "các đề nghị thanh toán của 1 hợp đồng/đề nghị mua sắm cụ thể". installments[]/requestFiles[]/
   history[] CHƯA tách bảng ở đợt này, cùng lý do docs.history. */
IF OBJECT_ID('dbo.PaymentRequests', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.PaymentRequests (
        Id            BIGINT         NOT NULL CONSTRAINT PK_PaymentRequests PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept          NVARCHAR(100)  NOT NULL,
        CreatedBy     NVARCHAR(100)  NULL,
        SourceModule  NVARCHAR(20)   NULL,
        SourceId      BIGINT         NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_PaymentRequests_Dept_Status_CreatedAt ON dbo.PaymentRequests (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_PaymentRequests_Source ON dbo.PaymentRequests (SourceModule, SourceId);
END
GO

/* checklistSubmissions (Checklist Đánh Giá Siêu Thị — lib/checklist.js + routes/checklist.js) —
   TemplateId/StoreCode/SubmittedByUsername tách cột (lib/recordViewScope.js
   canViewChecklistSubmission()/filterChecklistSubmissionsForUser() dùng đúng 2 field StoreCode +
   SubmittedByUsername để lọc quyền xem, TemplateId cần tra cứu nhanh "mọi bài nộp theo 1 mẫu"). */
IF OBJECT_ID('dbo.ChecklistSubmissions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChecklistSubmissions (
        Id                    BIGINT         NOT NULL CONSTRAINT PK_ChecklistSubmissions PRIMARY KEY,
        CreatedAt             DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        TemplateId            BIGINT         NOT NULL,
        StoreCode             NVARCHAR(50)   NOT NULL,
        SubmittedByUsername   NVARCHAR(100)  NULL,
        Status                NVARCHAR(20)   NOT NULL,
        Payload               NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ChecklistSubmissions_Store_CreatedAt ON dbo.ChecklistSubmissions (StoreCode, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_ChecklistSubmissions_Template ON dbo.ChecklistSubmissions (TemplateId);
    CREATE INDEX IX_ChecklistSubmissions_SubmittedBy ON dbo.ChecklistSubmissions (SubmittedByUsername, CreatedAt DESC);
END
GO

/* trainingTestSubmissions (Đào Tạo > Bài Test — routes/records.js + lib/recordActions.js chấm điểm) —
   khoá tự nhiên (ClassId, Username) — mỗi học viên chỉ nộp 1 lần/lớp (upsert theo khoá này, xem
   routes/records.js). TestId/ClassId/Username tách cột (lib/recordViewScope.js
   filterTrainingTestSubmissionsForUser() dùng ClassId để xác định quyền giảng viên + Username để xác
   định quyền tự xem bài của mình). answers[] CHƯA tách bảng — cùng lý do docs.history. */
IF OBJECT_ID('dbo.TrainingTestSubmissions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingTestSubmissions (
        Id         BIGINT         NOT NULL CONSTRAINT PK_TrainingTestSubmissions PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        TestId     BIGINT         NOT NULL,
        ClassId    BIGINT         NOT NULL,
        Username   NVARCHAR(100)  NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_TrainingTestSubmissions_Class_Username ON dbo.TrainingTestSubmissions (ClassId, Username);
    CREATE INDEX IX_TrainingTestSubmissions_Test ON dbo.TrainingTestSubmissions (TestId);
END
GO

/* trainingDocumentProgress (Đào Tạo > Tiến Độ Xem Tài Liệu — routes/records.js, khoá tự nhiên
   (DocId, Username), tự cập nhật liên tục khi xem video/PDF) — không có mảng lồng tăng trưởng không
   giới hạn nào (viewedPages[] nhỏ, bị chặn bởi số trang tài liệu) — bảng "sạch" nhất trong đợt này,
   phù hợp chuẩn hoá đầy đủ ngay từ đầu nếu cần ở bước sau. */
IF OBJECT_ID('dbo.TrainingDocumentProgress', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingDocumentProgress (
        Id         BIGINT         NOT NULL CONSTRAINT PK_TrainingDocumentProgress PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        DocId      BIGINT         NOT NULL,
        Username   NVARCHAR(100)  NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_TrainingDocumentProgress_Doc_Username ON dbo.TrainingDocumentProgress (DocId, Username);
END
GO

/* ==========================================================
   BƯỚC 7f — Nhóm B (tăng trưởng vừa) + Nhóm C (danh mục/cấu hình, bị chặn trần nhưng vẫn chuyển sang
   bảng riêng cho đồng bộ kiến trúc — người dùng xác nhận CHƯA có dữ liệu thật, coi như dựng hệ thống
   mới, làm theo đúng mô hình quan hệ ngay từ đầu thay vì chỉ ưu tiên nhóm rủi ro cao nhất).
   Cùng nguyên tắc Bước 7b: chỉ tách cột SQL thật cho field có bằng chứng dùng lọc quyền xem
   (lib/recordViewScope.js) hoặc Báo Cáo; mảng lồng (items[]/history[]/allocations[]...) giữ nguyên
   trong Payload. Field-shape khảo sát trực tiếp từ lib/createValidation.js/recordActions.js/
   recordViewScope.js (không đoán mò).
   ========================================================== */

-- Nhóm B (phần 2/2) --

/* uniformTransfers (lib/recordActions.js buildUniformTransfer(), KHÔNG qua createValidation.js) —
   SourceDept/TargetDept là 2 field DUY NHẤT dùng lọc quyền xem (canViewUniformTransfer) — collection
   này KHÔNG có field "dept" phẳng như đa số collection khác. */
IF OBJECT_ID('dbo.UniformTransfers', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UniformTransfers (
        Id          BIGINT         NOT NULL CONSTRAINT PK_UniformTransfers PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        SourceDept  NVARCHAR(100)  NOT NULL,
        TargetDept  NVARCHAR(100)  NOT NULL,
        Status      NVARCHAR(20)   NOT NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_UniformTransfers_SourceDept ON dbo.UniformTransfers (SourceDept, CreatedAt DESC);
    CREATE INDEX IX_UniformTransfers_TargetDept ON dbo.UniformTransfers (TargetDept, CreatedAt DESC);
END
GO

/* ===== Đồng Phục — Quy Trình "Đăng Ký & Phân Bổ" (12/2026, lib/uniformCentralRegistration.js) =====
   3 bảng MỚI, HOÀN TOÀN TÁCH BIỆT với uniformPeriods/uniformTransfers/uniformIssuances/
   uniformStockAdjustments ở trên (không đổi gì các bảng đó) — xem chú thích đầu lib/uniformCentralRegistration.js
   cho điểm nối DUY NHẤT với hệ thống cũ (receive -> tự push 1 allocation CONFIRMED vào 1 bản ghi
   UniformPeriods "ẩn danh", KHÔNG cần đổi schema UniformPeriods). */

/* uniformStockIns — sổ nhập kho trung tâm, cộng dồn, không có field dùng lọc quyền xem (chỉ Hành Chính
   đọc được toàn bộ, xem canViewUniformStockIn() — lib/recordViewScope.js) nên không cần cột ngoài
   Id/CreatedAt/Payload. */
IF OBJECT_ID('dbo.UniformStockIns', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UniformStockIns (
        Id          BIGINT         NOT NULL CONSTRAINT PK_UniformStockIns PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload     NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* uniformRegPeriods — kỳ đăng ký (Hành Chính tạo, chọn danh mục+hạn). RegStatus dùng lọc/đếm nhanh
   (OPEN/CLOSED) — không có field quyền xem riêng (mọi tài khoản còn quyền module đều xem được toàn bộ,
   xem filterUniformRegPeriodsForUser()). */
IF OBJECT_ID('dbo.UniformRegPeriods', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UniformRegPeriods (
        Id          BIGINT         NOT NULL CONSTRAINT PK_UniformRegPeriods PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Creator     NVARCHAR(100)  NULL,
        RegStatus   NVARCHAR(20)   NOT NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* uniformRegistrations — đăng ký của TỪNG siêu thị cho 1 kỳ. PeriodId/Dept/Status là 3 field dùng lọc
   quyền xem + đối soát (canViewUniformRegistration(), prepareConfirmAllocation() — lib/recordViewScope.js/
   lib/uniformCentralRegistration.js). */
IF OBJECT_ID('dbo.UniformRegistrations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UniformRegistrations (
        Id          BIGINT         NOT NULL CONSTRAINT PK_UniformRegistrations PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        PeriodId    BIGINT         NOT NULL,
        Dept        NVARCHAR(100)  NOT NULL,
        Status      NVARCHAR(20)   NOT NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_UniformRegistrations_Period ON dbo.UniformRegistrations (PeriodId);
    CREATE INDEX IX_UniformRegistrations_Dept ON dbo.UniformRegistrations (Dept, CreatedAt DESC);
END
GO

IF OBJECT_ID('dbo.BudgetEntries', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.BudgetEntries (
        Id         BIGINT         NOT NULL CONSTRAINT PK_BudgetEntries PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NOT NULL,
        EntryKind  NVARCHAR(10)   NOT NULL,
        PeriodId   BIGINT         NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_BudgetEntries_Dept_Status_CreatedAt ON dbo.BudgetEntries (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_BudgetEntries_Period ON dbo.BudgetEntries (PeriodId);
END
GO

IF OBJECT_ID('dbo.RecruitmentReferrals', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.RecruitmentReferrals (
        Id                 BIGINT         NOT NULL CONSTRAINT PK_RecruitmentReferrals PRIMARY KEY,
        CreatedAt          DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept               NVARCHAR(100)  NOT NULL,
        ReferrerUsername   NVARCHAR(100)  NOT NULL,
        JobId              BIGINT         NULL,
        Status             NVARCHAR(20)   NOT NULL,
        Payload            NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_RecruitmentReferrals_Referrer ON dbo.RecruitmentReferrals (ReferrerUsername, CreatedAt DESC);
    CREATE INDEX IX_RecruitmentReferrals_Job ON dbo.RecruitmentReferrals (JobId);
END
GO

/* licenses — DUY NHẤT trong nhóm B/C có Code (client tự sinh, có versioning qua RootLicenseId — cùng
   khuôn docs.rootDocId). LifecycleStatus TÁCH RIÊNG Status (2 trục độc lập: PENDING/APPROVED/REJECTED
   vs null/RENEWING/REVOKED). ExpiryDate tách cột phục vụ job nhắc hết hạn (jobs/licenseExpiryReminder.js)
   quét theo khoảng ngày thay vì tải hết rồi lọc. */
IF OBJECT_ID('dbo.Licenses', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Licenses (
        Id               BIGINT         NOT NULL CONSTRAINT PK_Licenses PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code             NVARCHAR(100)  NULL,
        Dept             NVARCHAR(100)  NOT NULL,
        Creator          NVARCHAR(100)  NULL,
        RootLicenseId    BIGINT         NULL,
        Status           NVARCHAR(20)   NOT NULL,
        LifecycleStatus  NVARCHAR(20)   NULL,
        ExpiryDate       DATE           NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Licenses_Dept_Status_CreatedAt ON dbo.Licenses (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_Licenses_RootLicenseId ON dbo.Licenses (RootLicenseId);
    CREATE INDEX IX_Licenses_ExpiryDate ON dbo.Licenses (ExpiryDate);
    CREATE UNIQUE INDEX UX_Licenses_Code ON dbo.Licenses (Code) WHERE Code IS NOT NULL;
END
GO

/* itServiceRenewals — quyền xem là perm phẳng (admin/itManage), KHÔNG lọc theo dept/creator từng bản
   ghi — Dept/Creator vẫn giữ làm cột hiển thị/tra cứu nhanh (không phải điều kiện phân quyền).
   ExpiryDate cùng lý do licenses — job nhắc hết hạn quét theo khoảng ngày. */
IF OBJECT_ID('dbo.ItServiceRenewals', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ItServiceRenewals (
        Id          BIGINT         NOT NULL CONSTRAINT PK_ItServiceRenewals PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept        NVARCHAR(100)  NOT NULL,
        Creator     NVARCHAR(100)  NULL,
        ExpiryDate  DATE           NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ItServiceRenewals_ExpiryDate ON dbo.ItServiceRenewals (ExpiryDate);
END
GO

/* leaveRequests — EmployeeCode là khoá xem chính (canViewLeaveRequest), FromDate/ToDate phục vụ kiểm
   tra chồng lấn khi tạo mới + lọc theo khoảng ngày ở Nhân Sự/quản lý. */
IF OBJECT_ID('dbo.LeaveRequests', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.LeaveRequests (
        Id            BIGINT         NOT NULL CONSTRAINT PK_LeaveRequests PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        FromDate      DATE           NOT NULL,
        ToDate        DATE           NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_LeaveRequests_Employee_Range ON dbo.LeaveRequests (EmployeeCode, FromDate, ToDate);
END
GO

/* shiftSwapRequests — RequesterRosterId là FK quan trọng nhất (recordViewScope.js tra ngược qua
   shiftRoster để xác định phòng ban/siêu thị), Requester/TargetEmployeeCode là 2 phía cần xem được. */
IF OBJECT_ID('dbo.ShiftSwapRequests', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ShiftSwapRequests (
        Id                     BIGINT         NOT NULL CONSTRAINT PK_ShiftSwapRequests PRIMARY KEY,
        CreatedAt              DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        RequesterEmployeeCode  NVARCHAR(50)   NOT NULL,
        TargetEmployeeCode     NVARCHAR(50)   NOT NULL,
        RequesterRosterId      BIGINT         NULL,
        Status                 NVARCHAR(20)   NOT NULL,
        Payload                NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ShiftSwapRequests_Requester ON dbo.ShiftSwapRequests (RequesterEmployeeCode, CreatedAt DESC);
    CREATE INDEX IX_ShiftSwapRequests_Target ON dbo.ShiftSwapRequests (TargetEmployeeCode, CreatedAt DESC);
    CREATE INDEX IX_ShiftSwapRequests_Roster ON dbo.ShiftSwapRequests (RequesterRosterId);
END
GO

/* operationExecutionPeriods — SourceType+SourceId là FK ĐA HÌNH (polymorphic) tới
   operationStoreOpenings/operationRepairs, cùng khuôn dbo.OperationWorkItems đã có. */
IF OBJECT_ID('dbo.OperationExecutionPeriods', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OperationExecutionPeriods (
        Id          BIGINT         NOT NULL CONSTRAINT PK_OperationExecutionPeriods PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        SourceType  NVARCHAR(30)   NOT NULL,
        SourceId    BIGINT         NOT NULL,
        Status      NVARCHAR(20)   NOT NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OperationExecutionPeriods_Source ON dbo.OperationExecutionPeriods (SourceType, SourceId);
END
GO

IF OBJECT_ID('dbo.VppRegistrations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.VppRegistrations (
        Id         BIGINT         NOT NULL CONSTRAINT PK_VppRegistrations PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        PeriodId   BIGINT         NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_VppRegistrations_Dept_Status_CreatedAt ON dbo.VppRegistrations (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_VppRegistrations_Period ON dbo.VppRegistrations (PeriodId);
END
GO

IF OBJECT_ID('dbo.TrainingRegistrations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingRegistrations (
        Id         BIGINT         NOT NULL CONSTRAINT PK_TrainingRegistrations PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Creator    NVARCHAR(100)  NULL,
        ClassId    BIGINT         NOT NULL,
        Result     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_TrainingRegistrations_Class ON dbo.TrainingRegistrations (ClassId);
    CREATE INDEX IX_TrainingRegistrations_Creator ON dbo.TrainingRegistrations (Creator, CreatedAt DESC);
END
GO

-- Nhóm C (phần 1/2) --

IF OBJECT_ID('dbo.ReportPeriods', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ReportPeriods (
        Id         BIGINT         NOT NULL CONSTRAINT PK_ReportPeriods PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ReportPeriods_Dept_CreatedAt ON dbo.ReportPeriods (Dept, CreatedAt DESC, Id DESC);
END
GO

IF OBJECT_ID('dbo.ReportEntries', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ReportEntries (
        Id         BIGINT         NOT NULL CONSTRAINT PK_ReportEntries PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        PeriodId   BIGINT         NULL,
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ReportEntries_Period ON dbo.ReportEntries (PeriodId);
    CREATE INDEX IX_ReportEntries_Dept_Status ON dbo.ReportEntries (Dept, Status, CreatedAt DESC);
END
GO

/* trainingDocuments/trainingCourses/careerPaths/onboardingPaths — danh mục công khai toàn công ty,
   không có hàm lọc quyền xem riêng (khác nhóm hồ sơ cá nhân) — chỉ cần cột FK phục vụ liên kết, không
   cần cột lọc quyền. */
IF OBJECT_ID('dbo.TrainingDocuments', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingDocuments (
        Id         BIGINT         NOT NULL CONSTRAINT PK_TrainingDocuments PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        CourseId   BIGINT         NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_TrainingDocuments_Course ON dbo.TrainingDocuments (CourseId);
END
GO

/* trainingClasses — Id (khoá chính) được trainingTestSubmissions/trainingRegistrations tham chiếu để
   xác định quyền xem (giảng viên/học viên) — CourseId/TestId/InstructorUsername là FK, Status/
   SessionState là 2 trạng thái độc lập (mở đăng ký vs. đang diễn ra). */
IF OBJECT_ID('dbo.TrainingClasses', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingClasses (
        Id                  BIGINT         NOT NULL CONSTRAINT PK_TrainingClasses PRIMARY KEY,
        CreatedAt           DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        CourseId            BIGINT         NULL,
        TestId              BIGINT         NULL,
        InstructorUsername  NVARCHAR(100)  NULL,
        Status              NVARCHAR(10)   NOT NULL,
        SessionState        NVARCHAR(10)   NULL,
        Payload             NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_TrainingClasses_Course ON dbo.TrainingClasses (CourseId);
    CREATE INDEX IX_TrainingClasses_Instructor ON dbo.TrainingClasses (InstructorUsername);
END
GO

IF OBJECT_ID('dbo.TrainingCourses', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingCourses (
        Id         BIGINT         NOT NULL CONSTRAINT PK_TrainingCourses PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload    NVARCHAR(MAX)  NOT NULL
    );
END
GO

IF OBJECT_ID('dbo.TrainingPlans', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingPlans (
        Id          BIGINT         NOT NULL CONSTRAINT PK_TrainingPlans PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        CourseId    BIGINT         NULL,
        Month       NVARCHAR(7)    NULL,
        TargetDept  NVARCHAR(100)  NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_TrainingPlans_Month ON dbo.TrainingPlans (Month);
END
GO

IF OBJECT_ID('dbo.CareerPaths', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CareerPaths (
        Id         BIGINT         NOT NULL CONSTRAINT PK_CareerPaths PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload    NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* careerPathConfirmations — bản phẳng nhất trong Nhóm C (không qua createValidation.js, mọi field cố
   định — xem lib/recordActions.js confirmCareerPathForEmployee()). Username là điều kiện lọc quyền xem
   DUY NHẤT (canViewCareerPathConfirmation). */
IF OBJECT_ID('dbo.CareerPathConfirmations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CareerPathConfirmations (
        Id         BIGINT         NOT NULL CONSTRAINT PK_CareerPathConfirmations PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        PathId     BIGINT         NULL,
        Username   NVARCHAR(100)  NOT NULL,
        Dept       NVARCHAR(100)  NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_CareerPathConfirmations_Username ON dbo.CareerPathConfirmations (Username, CreatedAt DESC);
    CREATE INDEX IX_CareerPathConfirmations_Path ON dbo.CareerPathConfirmations (PathId);
END
GO

IF OBJECT_ID('dbo.OnboardingPaths', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OnboardingPaths (
        Id         BIGINT         NOT NULL CONSTRAINT PK_OnboardingPaths PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload    NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* onboardingProgress — EmployeeUsername là điều kiện lọc quyền xem chính (tự xem bài của mình), StartDate
   là mốc SNAPSHOT cố định lúc phân công (KHÔNG đọc sống lại từ hồ sơ nhân sự — xem comment gốc), dùng để
   tính hạn giai đoạn 1/2/3 phía client. */
IF OBJECT_ID('dbo.OnboardingProgress', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OnboardingProgress (
        Id                 BIGINT         NOT NULL CONSTRAINT PK_OnboardingProgress PRIMARY KEY,
        CreatedAt          DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeUsername   NVARCHAR(100)  NOT NULL,
        PathId             BIGINT         NULL,
        StartDate          DATE           NULL,
        Payload            NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OnboardingProgress_Employee ON dbo.OnboardingProgress (EmployeeUsername);
    CREATE INDEX IX_OnboardingProgress_Path ON dbo.OnboardingProgress (PathId);
END
GO

/* recruitmentJobs — HiringDept CỐ Ý TÁCH RIÊNG khỏi Dept (phòng ban tuyển dụng thực tế, không phải
   phòng ban người đăng tin) — xem lib/createValidation.js. */
IF OBJECT_ID('dbo.RecruitmentJobs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.RecruitmentJobs (
        Id           BIGINT         NOT NULL CONSTRAINT PK_RecruitmentJobs PRIMARY KEY,
        CreatedAt    DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        HiringDept   NVARCHAR(100)  NULL,
        Status       NVARCHAR(10)   NOT NULL,
        Payload      NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_RecruitmentJobs_HiringDept_Status ON dbo.RecruitmentJobs (HiringDept, Status);
END
GO

/* uniformPeriods — quyền xem thực tế dựa trên perm phẳng (uniformManage/uniformApprove) + lọc nested
   allocations[] ở tầng JS (không phải SQL) — Dept/Creator/ApprovalStatus giữ làm cột hiển thị/tra cứu,
   KHÔNG phải điều kiện phân quyền chính. allocations[] (mảng lồng 2 cấp) giữ nguyên trong Payload. */
IF OBJECT_ID('dbo.UniformPeriods', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UniformPeriods (
        Id              BIGINT         NOT NULL CONSTRAINT PK_UniformPeriods PRIMARY KEY,
        CreatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept            NVARCHAR(100)  NULL,
        Creator         NVARCHAR(100)  NULL,
        ApprovalStatus  NVARCHAR(20)   NOT NULL,
        Payload         NVARCHAR(MAX)  NOT NULL
    );
END
GO

-- Nhóm B (phần 1/2) --

/* contracts — Dept/CustodianDept (2 phòng ban độc lập: nơi tạo vs nơi quản lý hợp đồng)/Status/
   PaymentStatus dùng lọc quyền xem + định tuyến thanh toán (lib/recordActions.js). RootContractId tự
   tham chiếu (cùng khuôn docs.rootDocId) cho họ hợp đồng gốc/phụ lục. */
IF OBJECT_ID('dbo.Contracts', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Contracts (
        Id              BIGINT         NOT NULL CONSTRAINT PK_Contracts PRIMARY KEY,
        CreatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code            NVARCHAR(100)  NULL,
        Dept            NVARCHAR(100)  NOT NULL,
        CustodianDept   NVARCHAR(100)  NULL,
        Creator         NVARCHAR(100)  NULL,
        Status          NVARCHAR(20)   NOT NULL,
        PaymentStatus   NVARCHAR(20)   NULL,
        RootContractId  BIGINT         NULL,
        Payload         NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Contracts_Dept_Status_CreatedAt ON dbo.Contracts (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_Contracts_CustodianDept ON dbo.Contracts (CustodianDept);
    CREATE INDEX IX_Contracts_RootContractId ON dbo.Contracts (RootContractId);
    CREATE UNIQUE INDEX UX_Contracts_Code ON dbo.Contracts (Code) WHERE Code IS NOT NULL;
END
GO

IF OBJECT_ID('dbo.CarRegs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.CarRegs (
        Id                     BIGINT         NOT NULL CONSTRAINT PK_CarRegs PRIMARY KEY,
        CreatedAt              DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code                   NVARCHAR(100)  NULL,
        Dept                   NVARCHAR(100)  NOT NULL,
        Creator                NVARCHAR(100)  NULL,
        Status                 NVARCHAR(20)   NOT NULL,
        AssignedDriverUsername NVARCHAR(100)  NULL,
        Payload                NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_CarRegs_Dept_Status_CreatedAt ON dbo.CarRegs (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_CarRegs_Driver ON dbo.CarRegs (AssignedDriverUsername);
    CREATE UNIQUE INDEX UX_CarRegs_Code ON dbo.CarRegs (Code) WHERE Code IS NOT NULL;
END
GO

/* officeReqs — SubType (MUA_BAN/SUA_CHUA/DAU_TU) tách cột vì chi phối quy trình duyệt khác nhau HOÀN
   TOÀN theo loại (workflowEngine.js) + phân tách Báo Cáo. */
IF OBJECT_ID('dbo.OfficeReqs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OfficeReqs (
        Id         BIGINT         NOT NULL CONSTRAINT PK_OfficeReqs PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code       NVARCHAR(100)  NULL,
        Dept       NVARCHAR(100)  NOT NULL,
        SubType    NVARCHAR(20)   NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OfficeReqs_Dept_Status_CreatedAt ON dbo.OfficeReqs (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_OfficeReqs_SubType ON dbo.OfficeReqs (SubType);
    CREATE UNIQUE INDEX UX_OfficeReqs_Code ON dbo.OfficeReqs (Code) WHERE Code IS NOT NULL;
END
GO

/* meetings — Room dùng làm khoá kiểm tra trùng lịch (createForCollectionSerialized đã có từ trước khi
   migrate — vẫn giữ nguyên cơ chế này, chỉ đổi bảng lưu). Không có history[]/currentStep (trạng thái
   phẳng, không qua workflowEngine.js). */
IF OBJECT_ID('dbo.Meetings', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Meetings (
        Id         BIGINT         NOT NULL CONSTRAINT PK_Meetings PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code       NVARCHAR(100)  NULL,
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        Room       NVARCHAR(100)  NOT NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Meetings_Room ON dbo.Meetings (Room, CreatedAt DESC);
    CREATE UNIQUE INDEX UX_Meetings_Code ON dbo.Meetings (Code) WHERE Code IS NOT NULL;
END
GO

/* meetingMinutes — creator field tên "author" (không phải "creator" như đa số collection khác);
   KHÔNG có Dept đáng tin cậy để lọc quyền xem (canViewMeetingMinutes không hề dùng dept — chỉ dùng
   author/attendees[]/admin), CỐ Ý KHÔNG thêm cột Dept để tránh ngộ nhận đây là điều kiện lọc. */
IF OBJECT_ID('dbo.MeetingMinutes', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.MeetingMinutes (
        Id               BIGINT         NOT NULL CONSTRAINT PK_MeetingMinutes PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code             NVARCHAR(100)  NULL,
        Author           NVARCHAR(100)  NULL,
        LinkedMeetingId  BIGINT         NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_MeetingMinutes_Author ON dbo.MeetingMinutes (Author, CreatedAt DESC);
    CREATE INDEX IX_MeetingMinutes_LinkedMeeting ON dbo.MeetingMinutes (LinkedMeetingId);
    CREATE UNIQUE INDEX UX_MeetingMinutes_Code ON dbo.MeetingMinutes (Code) WHERE Code IS NOT NULL;
END
GO

/* internalPosts — Author (không phải "creator"). Dept CỐ Ý KHÔNG thêm cột — chỉ hiển thị (forceOwnDept)
   không hề dùng để lọc quyền xem (canView chỉ xét author/status/admin/internalPostApprove) — thêm cột
   dễ bị hiểu nhầm là điều kiện lọc thật, trong khi hiện tại KHÔNG PHẢI. Không có Code. */
IF OBJECT_ID('dbo.InternalPosts', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.InternalPosts (
        Id         BIGINT         NOT NULL CONSTRAINT PK_InternalPosts PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Author     NVARCHAR(100)  NULL,
        Type       NVARCHAR(20)   NOT NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_InternalPosts_Author ON dbo.InternalPosts (Author, CreatedAt DESC);
    CREATE INDEX IX_InternalPosts_Type_Status ON dbo.InternalPosts (Type, Status);
END
GO

/* itSupportTickets — trạng thái PHẲNG (TODO/DOING/DONE/CANCELLED), KHÔNG có history[]/currentStep
   (khác đa số collection khác) — có thêm nhánh "leo thang" (ApprovalApprover) độc lập với Status chính.
   Code (đợt 9/2026): trước đây KHÔNG có cột riêng dù client vẫn tự sinh + hiển thị "Mã tự sinh" (ô
   itTicketCode) — 2 request tạo ticket gần như đồng thời có thể ra CÙNG 1 mã hiển thị mà không hề bị
   CSDL chặn (chỉ có lớp mềm validateAndPrepareCreate() đọc dữ liệu lúc đó, không phải trọng tài thật khi
   có race thật). Thêm cột + UNIQUE INDEX lọc để insertDedicatedRecord()/withLockedDedicatedRecordById()
   (lib/recordStore.js, đã tự branch theo cfg.hasCode) tự động bật cơ chế phát hiện trùng + tự sinh mã
   mới y hệt 14 module khác đang có Code, không cần sửa gì thêm ở lib/recordStore.js. */
IF OBJECT_ID('dbo.ItSupportTickets', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ItSupportTickets (
        Id                BIGINT         NOT NULL CONSTRAINT PK_ItSupportTickets PRIMARY KEY,
        CreatedAt         DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code              NVARCHAR(100)  NULL,
        Dept              NVARCHAR(100)  NOT NULL,
        Creator           NVARCHAR(100)  NULL,
        Status            NVARCHAR(20)   NOT NULL,
        ApprovalApprover  NVARCHAR(100)  NULL,
        Payload           NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ItSupportTickets_Dept_Status_CreatedAt ON dbo.ItSupportTickets (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_ItSupportTickets_ApprovalApprover ON dbo.ItSupportTickets (ApprovalApprover);
    CREATE UNIQUE INDEX UX_ItSupportTickets_Code ON dbo.ItSupportTickets (Code) WHERE Code IS NOT NULL;
END
GO
-- Nâng cấp CSDL đã tồn tại từ trước đợt 9/2026 (bảng đã có sẵn, thiếu cột Code) — script CREATE TABLE ở
-- trên chỉ chạy khi bảng CHƯA tồn tại nên không tự thêm cột cho bảng cũ, phải bổ sung riêng ở đây.
IF OBJECT_ID('dbo.ItSupportTickets', 'U') IS NOT NULL AND COL_LENGTH('dbo.ItSupportTickets', 'Code') IS NULL
BEGIN
    ALTER TABLE dbo.ItSupportTickets ADD Code NVARCHAR(100) NULL;
END
GO
IF OBJECT_ID('dbo.ItSupportTickets', 'U') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_ItSupportTickets_Code' AND object_id = OBJECT_ID('dbo.ItSupportTickets'))
BEGIN
    CREATE UNIQUE INDEX UX_ItSupportTickets_Code ON dbo.ItSupportTickets (Code) WHERE Code IS NOT NULL;
END
GO

/* itPriceApprovals — PriceType (RETAIL/WHOLESALE) chi phối quy trình duyệt khác nhau hoàn toàn. Code
   (đợt 9/2026): cùng lý do itSupportTickets ở trên — thêm cột + UNIQUE INDEX lọc để chặn race thật khi
   2 người gửi đề xuất gần như đồng thời. */
IF OBJECT_ID('dbo.ItPriceApprovals', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ItPriceApprovals (
        Id         BIGINT         NOT NULL CONSTRAINT PK_ItPriceApprovals PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code       NVARCHAR(100)  NULL,
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        PriceType  NVARCHAR(20)   NOT NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ItPriceApprovals_Dept_Status_CreatedAt ON dbo.ItPriceApprovals (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE UNIQUE INDEX UX_ItPriceApprovals_Code ON dbo.ItPriceApprovals (Code) WHERE Code IS NOT NULL;
END
GO
-- Nâng cấp CSDL đã tồn tại từ trước đợt 9/2026 — cùng lý do ItSupportTickets ở trên.
IF OBJECT_ID('dbo.ItPriceApprovals', 'U') IS NOT NULL AND COL_LENGTH('dbo.ItPriceApprovals', 'Code') IS NULL
BEGIN
    ALTER TABLE dbo.ItPriceApprovals ADD Code NVARCHAR(100) NULL;
END
GO
IF OBJECT_ID('dbo.ItPriceApprovals', 'U') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_ItPriceApprovals_Code' AND object_id = OBJECT_ID('dbo.ItPriceApprovals'))
BEGIN
    CREATE UNIQUE INDEX UX_ItPriceApprovals_Code ON dbo.ItPriceApprovals (Code) WHERE Code IS NOT NULL;
END
GO

IF OBJECT_ID('dbo.UniformIssuances', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UniformIssuances (
        Id                BIGINT         NOT NULL CONSTRAINT PK_UniformIssuances PRIMARY KEY,
        CreatedAt         DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code              NVARCHAR(100)  NULL,
        Dept              NVARCHAR(100)  NOT NULL,
        EmployeeUsername  NVARCHAR(100)  NULL,
        Payload           NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_UniformIssuances_Dept_CreatedAt ON dbo.UniformIssuances (Dept, CreatedAt DESC);
    CREATE INDEX IX_UniformIssuances_Employee ON dbo.UniformIssuances (EmployeeUsername);
    CREATE UNIQUE INDEX UX_UniformIssuances_Code ON dbo.UniformIssuances (Code) WHERE Code IS NOT NULL;
END
GO

IF OBJECT_ID('dbo.UniformStockAdjustments', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.UniformStockAdjustments (
        Id                BIGINT         NOT NULL CONSTRAINT PK_UniformStockAdjustments PRIMARY KEY,
        CreatedAt         DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept              NVARCHAR(100)  NOT NULL,
        EmployeeUsername  NVARCHAR(100)  NULL,
        Payload           NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_UniformStockAdjustments_Dept_CreatedAt ON dbo.UniformStockAdjustments (Dept, CreatedAt DESC);
END
GO

-- Nhóm C (phần 2/2) --

IF OBJECT_ID('dbo.BudgetTemplates', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.BudgetTemplates (
        Id         BIGINT         NOT NULL CONSTRAINT PK_BudgetTemplates PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload    NVARCHAR(MAX)  NOT NULL
    );
END
GO

IF OBJECT_ID('dbo.BudgetPeriods', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.BudgetPeriods (
        Id          BIGINT         NOT NULL CONSTRAINT PK_BudgetPeriods PRIMARY KEY,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept        NVARCHAR(100)  NOT NULL,
        TemplateId  BIGINT         NULL,
        Status      NVARCHAR(20)   NOT NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_BudgetPeriods_Dept_CreatedAt ON dbo.BudgetPeriods (Dept, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_BudgetPeriods_Template ON dbo.BudgetPeriods (TemplateId);
END
GO

/* BudgetLines (module "Ngân Sách" thiết kế lại — v23.0, theo tài liệu "Ngân sách 2.0" người dùng cung
   cấp, điều chỉnh: "Công ty" -> "Vị trí" (HO hoặc tên 1 Siêu Thị, lấy từ Danh Mục Siêu Thị), "Đơn vị"/
   "Khối-Ban-Phòng" -> "Khối Phòng Ban" (lấy từ Danh Mục Phòng), KHÔNG còn "Kỳ ngân sách" — mỗi dòng tự
   mang BudgetYear/BudgetMonth. 3 giai đoạn ĐỘC LẬP phân biệt bằng Stage: PROPOSED (Đề Xuất, duyệt/từ
   chối tại chỗ, không sinh dòng nào) / APPROVED (Phê Duyệt, duyệt xong tự sinh 1 dòng USED cha qua
   SourceLineId) / USED (Sử Dụng — dòng cha ParentId NULL do hệ thống tự sinh, dòng con ParentId trỏ về
   dòng cha, ghi nhận từng lần sử dụng thực tế). Nội dung/Mô tả/Danh Mục (trong Payload) khoá cứng khi
   kế thừa xuống USED (server tự ghi đè, xem lib/recordActions.js) — không cần cột SQL riêng vì chỉ đọc/
   ghi qua Payload JSON như budgetEntries. BudgetEntries/BudgetPeriods/BudgetTemplates ở trên GIỮ NGUYÊN
   (không xoá) để không mất dữ liệu ngân sách lịch sử theo kiến trúc cũ — chỉ không còn màn nhập liệu
   mới nào ghi vào 3 bảng đó nữa. */
IF OBJECT_ID('dbo.BudgetLines', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.BudgetLines (
        Id            BIGINT         NOT NULL CONSTRAINT PK_BudgetLines PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Stage         NVARCHAR(10)   NOT NULL,
        Dept          NVARCHAR(100)  NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,
        ParentId      BIGINT         NULL,
        SourceLineId  BIGINT         NULL,
        BudgetYear    SMALLINT       NULL,
        BudgetMonth   TINYINT        NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_BudgetLines_Stage_Dept_Status ON dbo.BudgetLines (Stage, Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_BudgetLines_Parent ON dbo.BudgetLines (ParentId);
    CREATE INDEX IX_BudgetLines_Source ON dbo.BudgetLines (SourceLineId);
    CREATE INDEX IX_BudgetLines_Year_Month ON dbo.BudgetLines (BudgetYear, BudgetMonth);
END
GO

/* checklistTemplates — TemplateCode do NGƯỜI DÙNG tự gõ (không phải tự sinh như docs/submissions).
   BUG THẬT phát hiện qua log lỗi thật trên server production (v23.5): UNIQUE INDEX trước đây khoá
   TemplateCode KHÔNG ĐIỀU KIỆN (mọi dòng, mọi trạng thái) — nhưng "Nhân Bản" (routes/checklist.js
   /clone, có từ v23.1) và luồng versioning cả module (Nháp -> Đang dùng -> Lưu trữ, xem NGHIEP_VU_DOCS)
   CỐ TÌNH tạo dòng MỚI mang CÙNG TemplateCode với dòng nguồn để giữ chung "gia đình phiên bản" — mọi lần
   Nhân Bản/Sửa (tự nhân bản) trên 1 checklist ĐÃ tồn tại ĐỀU chắc chắn phạm lỗi trùng khoá ngay khi chạy
   trên SQL Server thật (sandbox test không có SQL Server thật nên không bao giờ bắt được lỗi này). Sửa:
   đổi UNIQUE INDEX sang LỌC theo Status='ACTIVE' — đúng nguyên tắc thật của ứng dụng ("chỉ 1 bản Đang
   Dùng tại 1 thời điểm cho mỗi mã", xem routes/checklist.js /activate) thay vì "mỗi mã chỉ 1 dòng duy
   nhất mãi mãi" — nhiều dòng Nháp/Lưu trữ vẫn được phép dùng chung mã, chỉ chặn 2 dòng CÙNG Đang Dùng. */
IF OBJECT_ID('dbo.ChecklistTemplates', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChecklistTemplates (
        Id            BIGINT         NOT NULL CONSTRAINT PK_ChecklistTemplates PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        TemplateCode  NVARCHAR(50)   NULL,
        TemplateType  NVARCHAR(20)   NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ChecklistTemplates_Type_Status ON dbo.ChecklistTemplates (TemplateType, Status);
    CREATE UNIQUE INDEX UX_ChecklistTemplates_ActiveCode ON dbo.ChecklistTemplates (TemplateCode) WHERE Status = 'ACTIVE';
END
GO
-- Nâng cấp CSDL đã tồn tại từ trước v23.5 — bảng đã có sẵn với UNIQUE INDEX cũ (khoá KHÔNG điều kiện,
-- gây lỗi "Cannot insert duplicate key" mỗi lần Nhân Bản/Sửa 1 checklist đã tồn tại) — xoá index cũ,
-- tạo lại đúng bản lọc theo Status='ACTIVE'.
IF OBJECT_ID('dbo.ChecklistTemplates', 'U') IS NOT NULL
    AND EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_ChecklistTemplates_Code' AND object_id = OBJECT_ID('dbo.ChecklistTemplates'))
BEGIN
    DROP INDEX UX_ChecklistTemplates_Code ON dbo.ChecklistTemplates;
END
GO
IF OBJECT_ID('dbo.ChecklistTemplates', 'U') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UX_ChecklistTemplates_ActiveCode' AND object_id = OBJECT_ID('dbo.ChecklistTemplates'))
BEGIN
    CREATE UNIQUE INDEX UX_ChecklistTemplates_ActiveCode ON dbo.ChecklistTemplates (TemplateCode) WHERE Status = 'ACTIVE';
END
GO

/* trainingTests — công khai toàn công ty (chỉ redact correctOptionIds ở tầng ứng dụng khi trả về, KHÔNG
   phải điều kiện lọc SQL) — không cần cột lọc quyền riêng. */
IF OBJECT_ID('dbo.TrainingTests', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrainingTests (
        Id         BIGINT         NOT NULL CONSTRAINT PK_TrainingTests PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload    NVARCHAR(MAX)  NOT NULL
    );
END
GO

IF OBJECT_ID('dbo.HrFeedback', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.HrFeedback (
        Id         BIGINT         NOT NULL CONSTRAINT PK_HrFeedback PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NOT NULL,
        Creator    NVARCHAR(100)  NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_HrFeedback_Dept_CreatedAt ON dbo.HrFeedback (Dept, CreatedAt DESC);
    CREATE INDEX IX_HrFeedback_Creator ON dbo.HrFeedback (Creator);
END
GO

/* hrProcesses (Onboarding/Offboarding) — EmployeeCode/EmployeeUsername/DirectManagerUsername đều có thể
   NULL (Offboarding không luôn có employeeCode như comment gốc đã nêu). */
IF OBJECT_ID('dbo.HrProcesses', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.HrProcesses (
        Id                       BIGINT         NOT NULL CONSTRAINT PK_HrProcesses PRIMARY KEY,
        CreatedAt                DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept                     NVARCHAR(100)  NULL,
        ProcessType              NVARCHAR(20)   NOT NULL,
        EmployeeCode             NVARCHAR(50)   NULL,
        EmployeeUsername         NVARCHAR(100)  NULL,
        DirectManagerUsername    NVARCHAR(100)  NULL,
        Status                   NVARCHAR(20)   NOT NULL,
        Payload                  NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_HrProcesses_Dept_Status_CreatedAt ON dbo.HrProcesses (Dept, Status, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_HrProcesses_Employee ON dbo.HrProcesses (EmployeeUsername);
    CREATE INDEX IX_HrProcesses_Manager ON dbo.HrProcesses (DirectManagerUsername);
END
GO

/* laborContracts — Status là điều kiện lọc QUAN TRỌNG NHẤT (findActiveContractByEmployeeCode() ở
   lib/laborContract.js dùng cho tính lương — phải cùng index với EmployeeCode). */
IF OBJECT_ID('dbo.LaborContracts', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.LaborContracts (
        Id             BIGINT         NOT NULL CONSTRAINT PK_LaborContracts PRIMARY KEY,
        CreatedAt      DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code           NVARCHAR(100)  NULL,
        EmployeeCode   NVARCHAR(50)   NOT NULL,
        EmployeeUsername NVARCHAR(100) NULL,
        HrProcessId    BIGINT         NULL,
        Status         NVARCHAR(20)   NOT NULL,
        Payload        NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_LaborContracts_Employee_Status ON dbo.LaborContracts (EmployeeCode, Status);
    CREATE INDEX IX_LaborContracts_HrProcess ON dbo.LaborContracts (HrProcessId);
    CREATE UNIQUE INDEX UX_LaborContracts_Code ON dbo.LaborContracts (Code) WHERE Code IS NOT NULL;
END
GO

/* shiftRoster — KHÔNG đặt UNIQUE (EmployeeCode, WorkDate): 1 dòng CANCELLED vẫn có thể tồn tại song
   song 1 dòng SCHEDULED mới cho đúng ngày đó (đổi ca) — kiểm tra trùng ở tầng ứng dụng đã tự loại
   CANCELLED khỏi điều kiện trùng (lib/attendance.js), không diễn đạt được bằng UNIQUE INDEX đơn giản. */
IF OBJECT_ID('dbo.ShiftRoster', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ShiftRoster (
        Id            BIGINT         NOT NULL CONSTRAINT PK_ShiftRoster PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        WorkDate      DATE           NOT NULL,
        StoreCode     NVARCHAR(100)  NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ShiftRoster_Employee_Date ON dbo.ShiftRoster (EmployeeCode, WorkDate);
    CREATE INDEX IX_ShiftRoster_Store_Date ON dbo.ShiftRoster (StoreCode, WorkDate);
END
GO

IF OBJECT_ID('dbo.LeaveBalances', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.LeaveBalances (
        Id            BIGINT         NOT NULL CONSTRAINT PK_LeaveBalances PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        Year          INT            NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_LeaveBalances_Employee_Year ON dbo.LeaveBalances (EmployeeCode, Year);
END
GO

IF OBJECT_ID('dbo.PayrollPeriods', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.PayrollPeriods (
        Id           BIGINT         NOT NULL CONSTRAINT PK_PayrollPeriods PRIMARY KEY,
        CreatedAt    DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        PeriodMonth  INT            NOT NULL,
        PeriodYear   INT            NOT NULL,
        Status       NVARCHAR(20)   NOT NULL,
        Payload      NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_PayrollPeriods_Month_Year ON dbo.PayrollPeriods (PeriodMonth, PeriodYear);
END
GO

IF OBJECT_ID('dbo.Payslips', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Payslips (
        Id            BIGINT         NOT NULL CONSTRAINT PK_Payslips PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Code          NVARCHAR(100)  NULL,
        PeriodId      BIGINT         NULL,
        EmployeeCode  NVARCHAR(50)   NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_Payslips_Period ON dbo.Payslips (PeriodId);
    CREATE INDEX IX_Payslips_Employee ON dbo.Payslips (EmployeeCode);
    CREATE UNIQUE INDEX UX_Payslips_Code ON dbo.Payslips (Code) WHERE Code IS NOT NULL;
END
GO

IF OBJECT_ID('dbo.VppPeriods', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.VppPeriods (
        Id         BIGINT         NOT NULL CONSTRAINT PK_VppPeriods PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NULL,
        Creator    NVARCHAR(100)  NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* Thùng Rác (Trash Bin) — khi admin xoá 1 hồ sơ ở bất kỳ collection nào có bảng riêng (xem
   lib/recordStore.js deleteRecordForCollection()/DEDICATED_TABLES), bản ghi được CHUYỂN vào đây thay vì
   xoá thẳng — giữ nguyên Payload gốc để khôi phục lại đúng vị trí (cùng Id) nếu cần, hoặc xoá vĩnh viễn
   (chỉ xoá dòng ở bảng này, dữ liệu đã không còn ở bảng gốc từ lúc chuyển vào đây nên "xoá vĩnh viễn"
   không cần đụng gì thêm). Mỗi Id bị xoá ở bảng gốc tương ứng ĐÚNG 1 dòng ở đây — không dùng lại Id cũ
   cho Id mới (IDENTITY riêng của bảng này). Xem routes/trash.js. */
IF OBJECT_ID('dbo.TrashBin', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.TrashBin (
        Id             BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        Collection     NVARCHAR(50)   NOT NULL,
        OriginalId     BIGINT         NOT NULL,
        Code           NVARCHAR(100)  NULL,
        Payload        NVARCHAR(MAX)  NOT NULL,
        DeletedBy      NVARCHAR(100)  NOT NULL,
        DeletedByName  NVARCHAR(200)  NULL,
        DeletedAt      DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_TrashBin_Collection_DeletedAt ON dbo.TrashBin (Collection, DeletedAt DESC);
END
GO

/* Kho lưu tạm dùng chung cho MỌI trạng thái xác thực nhiều bước ngắn hạn (TOTP đăng nhập/thiết lập,
   challenge WebAuthn đăng ký/đăng nhập, mã CAPTCHA, phiếu/OTP xác thực lại trước khi Duyệt — xem
   lib/ephemeralStore.js). TRƯỚC ĐÂY 4 module này lưu bằng Map trong bộ nhớ RIÊNG của từng tiến trình
   Node — hoạt động sai khi chạy PM2 cluster nhiều tiến trình mà Nginx không bật sticky session (bước
   "cấp" rơi vào tiến trình A, bước "xác minh" rơi vào tiến trình B không thấy gì, báo lỗi nhầm dù người
   dùng nhập đúng). Chuyển sang 1 bảng dùng chung ở đây để đúng bất kỳ tiến trình nào xử lý request cũng
   đọc/ghi cùng 1 nguồn — TokenKey tự đặt tiền tố theo từng module (vd "totp:login:<username>",
   "captcha:<id>") để không đụng nhau giữa các module dù chung 1 bảng. Dữ liệu ở đây CHỦ ĐÍCH không cần
   bền — hết hạn rất nhanh (vài phút), mất khi restart chỉ khiến người dùng phải thử lại, không phải
   mất dữ liệu nghiệp vụ thật. */
IF OBJECT_ID('dbo.EphemeralAuthTokens', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EphemeralAuthTokens (
        TokenKey   NVARCHAR(200)  NOT NULL PRIMARY KEY,
        Payload    NVARCHAR(MAX)  NOT NULL,
        ExpiresAt  DATETIME2(3)   NOT NULL
    );
    CREATE INDEX IX_EphemeralAuthTokens_ExpiresAt ON dbo.EphemeralAuthTokens (ExpiresAt);
END
GO

/* ==========================================================================
   Module "🛒 Mua Hàng" > BAS (Basis — Cơ Sở Tính Chiết Khấu/Thưởng NCC), v23.30
   Giai đoạn 1 theo tài liệu người dùng cung cấp (vendor_rebate_full.md) — Schema Vendor/RebateTerms
   (Tiers/Scopes NHÚNG thẳng trong Payload, không tách bảng riêng — mảng nhỏ có giới hạn, cùng khuôn
   dependents[]/answers[] đã dùng ở các module khác, xem lib/vendorRebate.js) + VendorPurchaseTransactions
   (staging từ DSmart) + PurchaseDataSyncLog + RebateCalculations (snapshot TÍNH ƯỚC TÍNH, KHÔNG PHẢI Sổ
   Cái đầy đủ ACCRUED/CONFIRMED/SETTLED — đó là Giai đoạn 2, chưa làm ở đợt này, xem VERSION.md v23.30).
   ========================================================================== */

/* Vendors — NCC, VendorCode là mã DOANH NGHIỆP TỰ CHỌN (không phải mã tự sinh tuần tự như phần lớn
   collection khác) — validate trùng mã rõ ràng ở lib/createValidation.js (KHÔNG dùng cơ chế hasCode tự
   sinh mã mới khi trùng, vì đổi ngầm mã 1 NCC là sai nghiệp vụ) — UNIQUE INDEX bên dưới chỉ là lớp chắn
   thứ 2 phòng race condition, không phải đường xử lý chính. */
IF OBJECT_ID('dbo.Vendors', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.Vendors (
        Id            BIGINT         NOT NULL CONSTRAINT PK_Vendors PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        VendorCode    NVARCHAR(30)   NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_Vendors_VendorCode ON dbo.Vendors (VendorCode);
    CREATE INDEX IX_Vendors_Status ON dbo.Vendors (Status, CreatedAt DESC, Id DESC);
END
GO

/* RebateTerms — nhiều điều khoản độc lập/1 NCC (mục 0.2 tài liệu), mỗi điều khoản tự có Tiers[]/
   Scopes[]/kỳ tính/công thức riêng trong Payload. TermCode duy nhất TRONG PHẠM VI 1 VendorId (không phải
   toàn hệ thống — 2 NCC khác nhau có thể trùng TermCode, VD cả 2 đều đặt "VOL-2026"). */
IF OBJECT_ID('dbo.RebateTerms', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.RebateTerms (
        Id            BIGINT         NOT NULL CONSTRAINT PK_RebateTerms PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        VendorId      BIGINT         NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,   -- DRAFT / ACTIVE / EXPIRED / ARCHIVED
        TermType      NVARCHAR(30)   NOT NULL,   -- VOLUME_REBATE / GROWTH_REBATE / TRADE_SPEND / LISTING_FEE / EARLY_PAYMENT / DAMAGE_ALLOWANCE / NEW_STORE_SUPPORT
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_RebateTerms_Vendor_Status ON dbo.RebateTerms (VendorId, Status, CreatedAt DESC, Id DESC);
END
GO

/* VendorPurchaseTransactions — bảng trung gian DUY NHẤT engine tính rebate đọc vào (mục 1 tài liệu:
   "engine tính toán không được biết/quan tâm dữ liệu tới từ đâu"), staging từ DSmart (Giai đoạn 1: nạp
   qua route đồng bộ thủ công/định kỳ, xem lib/dsmartApiClient.js). Bảng QUAN HỆ THUẦN (không Payload
   JSON) vì dữ liệu có cấu trúc cố định từ API ngoài + cần lọc/gộp hiệu năng cao trên khối lượng lớn —
   khác khuôn Payload-JSON của phần lớn collection khác trong hệ thống (đúng như SystemLogs/Tasks đã làm
   trước đó cho lý do tương tự). IDENTITY PK (không phải app tự sinh id) vì import HÀNG LOẠT, không cần
   client biết trước id. UNIQUE lọc SourceRefId chống nạp trùng khi đồng bộ lặp lại (cửa sổ ngày chồng
   lấn ở biên "sinceDate") — NULL được phép trùng thoải mái (giao dịch không có mã tham chiếu gốc). */
IF OBJECT_ID('dbo.VendorPurchaseTransactions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.VendorPurchaseTransactions (
        TransId         BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        VendorCode      NVARCHAR(30)   NOT NULL,
        StoreCode       NVARCHAR(50)   NOT NULL,
        StoreFormat     NVARCHAR(20)   NULL,     -- 'MART' / 'MINIMART' — suy ra lúc đồng bộ, dùng lọc Scope
        CategoryCode    NVARCHAR(50)   NULL,
        PurchaseDate    DATE           NOT NULL,
        Amount          DECIMAL(18,2)  NOT NULL,
        IsReturn        BIT            NOT NULL DEFAULT 0,
        SourceSystem    NVARCHAR(30)   NOT NULL DEFAULT 'DSMART',
        SourceRefId     NVARCHAR(100)  NULL,
        DataConfidence  NVARCHAR(20)   NOT NULL DEFAULT 'PROVISIONAL',  -- 'PROVISIONAL' (DSmart) / 'OFFICIAL' (module chính thức sau này)
        SyncedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_VendorPurchase_Basis ON dbo.VendorPurchaseTransactions (VendorCode, PurchaseDate, StoreFormat);
    CREATE UNIQUE INDEX UX_VendorPurchase_SourceRef ON dbo.VendorPurchaseTransactions (SourceSystem, SourceRefId) WHERE SourceRefId IS NOT NULL;
END
GO

/* Entity/IsViaDC thêm 10/2026 (mở rộng BAS theo file Điều Khoản Thương Mại/Tính BAS người dùng cung cấp)
   — Entity: mã pháp nhân mua hàng (VD 'BRG'/'FUJI'), dùng làm căn cứ phân bổ fix amount theo tỷ trọng
   thực nhập (xem allocateFixedAmountByEntity() ở lib/vendorRebate.js) + lọc basisAmount riêng 1 pháp nhân
   qua scopeType='ENTITY' mới (lib/purchaseBasisAggregator.js). IsViaDC: cờ giao dịch có qua Kho Trung Tâm
   hay không, dùng cho scopeType='CHANNEL' (điều khoản "BAS qua DC" tính riêng). CẢ 2 cột NULL/DEFAULT 0
   để KHÔNG phá dữ liệu cũ (dòng DSmart/nhập tay trước bản mở rộng không có 2 field này vẫn hợp lệ, đọc
   lại coi như "không rõ pháp nhân"/"mua trực tiếp"). */
IF OBJECT_ID('dbo.VendorPurchaseTransactions', 'U') IS NOT NULL AND COL_LENGTH('dbo.VendorPurchaseTransactions', 'Entity') IS NULL
BEGIN
    ALTER TABLE dbo.VendorPurchaseTransactions ADD Entity NVARCHAR(20) NULL;
END
GO
IF OBJECT_ID('dbo.VendorPurchaseTransactions', 'U') IS NOT NULL AND COL_LENGTH('dbo.VendorPurchaseTransactions', 'IsViaDC') IS NULL
BEGIN
    ALTER TABLE dbo.VendorPurchaseTransactions ADD IsViaDC BIT NOT NULL DEFAULT 0;
END
GO

/* PurchaseDataSyncLog — nhật ký mỗi lượt đồng bộ DSmart (cùng khuôn dbo.SystemLogs: IDENTITY PK, cột
   quan hệ thuần, không phải collection Payload-JSON — log KHÔNG BAO GIỜ sửa/xoá từng dòng qua UI thường,
   chỉ đọc danh sách + tự dọn cũ nếu cần sau này). */
IF OBJECT_ID('dbo.PurchaseDataSyncLog', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.PurchaseDataSyncLog (
        LogId           BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
        StartedAt       DATETIME2(3)   NOT NULL,
        FinishedAt      DATETIME2(3)   NULL,
        SourceSystem    NVARCHAR(30)   NOT NULL,
        Status          NVARCHAR(20)   NOT NULL,   -- SUCCESS / FAILED / PARTIAL
        RowsFetched     INT            NULL,
        RowsInserted    INT            NULL,
        PagesFetched    INT            NULL,
        TriggeredBy     NVARCHAR(100)  NULL,        -- username bấm "Đồng Bộ Ngay", NULL nếu chạy tự động theo lịch
        ErrorMessage    NVARCHAR(MAX)  NULL
    );
    CREATE INDEX IX_PurchaseDataSyncLog_StartedAt ON dbo.PurchaseDataSyncLog (StartedAt DESC, LogId DESC);
END
GO

/* RebateCalculations — snapshot 1 lượt TÍNH ƯỚC TÍNH (aggregator + tieredCalculator) cho 1 điều khoản +
   1 kỳ cụ thể, phục vụ Báo Cáo có số liệu lịch sử ngay từ Giai đoạn 1. CỐ Ý ĐƠN GIẢN HƠN dbo.RebateLedger
   thiết kế đầy đủ trong tài liệu (mục 2.2) — CHƯA có trạng thái CONFIRMED/SETTLED, chưa gắn đối chiếu NCC/
   phê duyệt (Giai đoạn 2-3, xem VERSION.md v23.30) — mỗi lần bấm "Tính Lại" chỉ THÊM 1 dòng mới (không
   sửa dòng cũ), giữ đúng nguyên tắc append-only làm nền tảng khi nâng cấp lên Sổ Cái đầy đủ sau này. */
IF OBJECT_ID('dbo.RebateCalculations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.RebateCalculations (
        Id            BIGINT         NOT NULL CONSTRAINT PK_RebateCalculations PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        TermId        BIGINT         NOT NULL,
        VendorId      BIGINT         NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_RebateCalculations_Term ON dbo.RebateCalculations (TermId, CreatedAt DESC, Id DESC);
    CREATE INDEX IX_RebateCalculations_Vendor ON dbo.RebateCalculations (VendorId, CreatedAt DESC, Id DESC);
END
GO

/* SystemInventorySnapshots (11/2026, sự cố production — xem VERSION.md v29.17/v29.19 + CLAUDE.md) —
   tách khỏi dbo.AppData (khoá "systemInventorySnapshot" cũ), mỗi dòng = 1 MÃ ĐIỂM (không phải 1 dòng
   JSON KHỔNG LỒ gộp hết ~650 nghìn dòng tồn kho của TẤT CẢ siêu thị như thiết kế cũ). Lý do: (1) MỌI
   request GET /api/data (routes/data.js) trước đây phải tải NGUYÊN blob khổng lồ đó cùng bảng AppData
   dùng chung — gây nghẽn ASYNC_NETWORK_IO hàng loạt phiên SQL Server, kéo theo requireAuth() (đọc "users"
   CÙNG bảng) timeout dây chuyền dù không liên quan gì tồn kho; (2) MỖI lần Đồng Bộ phải ghi đè NGUYÊN 1
   dòng khổng lồ đó, khoá đúng dòng trong lúc ghi — ai đang mở Đối Chiếu đúng siêu thị khác vẫn bị ảnh
   hưởng vì chung 1 dòng AppData. Payload giữ NGUYÊN VẸN cấu trúc JSON đối tác trả về cho ĐÚNG 1 Mã Điểm
   (không chuẩn hoá thành cột riêng — đối tác có thể thêm/đổi field bất kỳ lúc nào, giữ nguyên tránh rớt
   dữ liệu client đang dùng). jobs/inventorySync.js::syncSystemInventory() ghi qua
   lib/inventorySnapshotStore.js::replaceSnapshot() — MỖI Mã Điểm là 1 UPDATE/INSERT ĐỘC LẬP (khác hẳn
   trước đây ghi đè 1 dòng), nên đồng bộ xong 1 điểm không còn khoá/ảnh hưởng các điểm khác đang được
   đọc. Đối Chiếu đọc qua getSnapshotMapForMaDiems() — SQL lọc đúng WHERE MaDiem IN (...) thay vì tải hết
   rồi lọc bằng JS như thiết kế cũ. Dữ liệu CŨ (nếu còn trong AppData lúc nâng cấp) tự di trú 1 lần qua
   migrateLegacyInventorySnapshot() (seedDefaults.js, idempotent, mirror ĐÚNG khuôn
   migrateLegacySystemLogs()/migrateLegacyTasks()) — KHÔNG cần đồng bộ lại, không mất dữ liệu. */
IF OBJECT_ID('dbo.SystemInventorySnapshots', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.SystemInventorySnapshots (
        MaDiem      NVARCHAR(50)   NOT NULL CONSTRAINT PK_SystemInventorySnapshots PRIMARY KEY,
        FetchedAt   DATETIME2(3)   NOT NULL,
        CapNhatLuc  NVARCHAR(100)  NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* StorePriceSnapshots (12/2026, "💲 Kiểm Tra Giá" — đồng bộ ngầm bảng giá offline) — CÙNG KHUÔN
   SystemInventorySnapshots ngay trên (1 dòng/Mã Điểm, Payload giữ NGUYÊN VẸN mảng kết quả giá, không
   chuẩn hoá cột riêng), nhưng dữ liệu nguồn KHÁC HẲN: đối tác BRGMART KHÔNG có API bulk giá (chỉ có API
   tra ĐÚNG 1 mã/lần, lib/priceCheckApiClient.js) — jobs/priceSync.js tự "dựng bulk giả" bằng cách LẶP
   qua từng mã hàng đã biết của ĐÚNG Mã Điểm đó (lấy từ SystemInventorySnapshots sẵn có, không gọi thêm
   API tồn kho) rồi gọi API giá TỪNG mã, gộp kết quả lại thành 1 Payload duy nhất. Vì vòng lặp này tốn
   nhiều lượt gọi đối tác (có thể hàng nghìn mã/siêu thị), CHỈ chạy ngầm khi có người thật vào tab
   "📋 Kiểm Soát Hàng Hóa"/"💲 Kiểm Tra Giá" của ĐÚNG siêu thị đó (không chạy mù cho mọi siêu thị theo
   lịch cố định) — xem lib/priceSnapshotStore.js + jobs/priceSync.js. */
IF OBJECT_ID('dbo.StorePriceSnapshots', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StorePriceSnapshots (
        MaDiem      NVARCHAR(50)   NOT NULL CONSTRAINT PK_StorePriceSnapshots PRIMARY KEY,
        FetchedAt   DATETIME2(3)   NOT NULL,
        CapNhatLuc  NVARCHAR(100)  NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* SalesQuantityTodaySnapshots (12/2026, "Số Lượng Bán" — API /api/v1/reports/san-luong-ban-sku/run,
   CÙNG cổng BRGMART + CÙNG Base URL/API Key đã cấu hình cho Tồn Kho — xem jobs/salesQuantitySync.js) —
   CÙNG KHUÔN SystemInventorySnapshots/StorePriceSnapshots ở trên (1 dòng/Mã Điểm, Payload giữ NGUYÊN VẸN
   mảng {maHang, soLuongBan,...} đối tác trả về CHO ĐÚNG NGÀY HÔM NAY, ghi đè hoàn toàn mỗi lần đồng bộ —
   KHÔNG giữ lịch sử ngày cũ nào ở bảng này). Phục vụ 3 tab cần số liệu "hôm nay" tức thời (Ghi Nhận/Hạn
   Sử Dụng/Ngưỡng Tồn) — KHÁC với "📑 Báo Cáo" chọn khoảng ngày tuỳ ý: báo cáo đó gọi THẲNG (live, không
   lưu CSDL) sang API đối tác mỗi lần xem, vì đối tác tự giữ lịch sử đầy đủ theo ngày (không cần ta tự
   tích luỹ) — xem routes/shelfStock.js GET /sales-quantity/report-range. */
IF OBJECT_ID('dbo.SalesQuantityTodaySnapshots', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.SalesQuantityTodaySnapshots (
        MaDiem      NVARCHAR(50)   NOT NULL CONSTRAINT PK_SalesQuantityTodaySnapshots PRIMARY KEY,
        FetchedAt   DATETIME2(3)   NOT NULL,
        Ngay        NVARCHAR(10)   NULL,
        Payload     NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* ===== BƯỚC 8 (12/2026, theo yêu cầu TRỰC TIẾP người dùng: "phần kiểm soát và phần kiểm kê bạn phải
   tạo các bảng riêng rẽ... đừng cho chung vào bảng AppData. Cái bảng AppData chỉ cho phân quyền thôi")
   — tách TOÀN BỘ dữ liệu nghiệp vụ của 2 module Kiểm Kê (routes/stocktake.js) + Kiểm Soát Hàng Hóa
   (routes/shelfStock.js) khỏi dbo.AppData, CÙNG LÝ DO đã làm cho SystemInventorySnapshots ở trên
   (v28.84->v29.19): các route này gọi THẲNG getAppDataValue/withLockedAppDataValue (KHÔNG qua
   lib/recordStore.js) — withLockedAppDataValue khoá UPDLOCK/HOLDLOCK nguyên 1 DÒNG cho CẢ collection,
   nên MỌI lượt ghi (mỗi lượt quét Kiểm Kê, mỗi lần Ghi Nhận Kiểm Soát Hàng Hóa...) của MỌI siêu thị/MỌI
   kỳ/MỌI thời điểm đều xếp hàng qua ĐÚNG 1 khoá, càng về sau blob càng phình to càng chậm — đã xác nhận
   đây là điểm nghẽn thật khi phân tích khả năng chịu tải 600 người dùng đồng thời kiểm kê cùng lúc.
   StocktakeCounts (ưu tiên 1, ghi nhiều nhất) dùng lib/stocktakeCountsStore.js — upsert theo khoá tổng
   hợp (SessionId, ShelfLocationId, MaHang) qua sp_getapplock (lib/recordStore.js::withAppLock()) SCOPE
   ĐÚNG 1 khoá đó, không còn khoá cả bảng. Dữ liệu CŨ (nếu còn trong AppData lúc nâng cấp) tự di trú 1 lần
   lúc khởi động server, idempotent, KHÔNG xoá nguồn AppData cũ (giữ lại làm bản sao lưu, khác
   SystemInventorySnapshots — cố ý giữ lại vì đây là dữ liệu nghiệp vụ người dùng nhập tay, không phải
   cache có thể đồng bộ lại) — xem migrateLegacyStocktakeCounts() (lib/stocktakeCountsStore.js), gọi từ
   seedDefaults.js. */
IF OBJECT_ID('dbo.StocktakeCounts', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StocktakeCounts (
        Id               BIGINT         NOT NULL CONSTRAINT PK_StocktakeCounts PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        SessionId        BIGINT         NOT NULL,
        ShelfLocationId  BIGINT         NOT NULL,
        Dept             NVARCHAR(100)  NOT NULL,
        MaHang           NVARCHAR(100)  NOT NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_StocktakeCounts_Session_Shelf_MaHang ON dbo.StocktakeCounts (SessionId, ShelfLocationId, MaHang);
    CREATE INDEX IX_StocktakeCounts_Session ON dbo.StocktakeCounts (SessionId);
    CREATE INDEX IX_StocktakeCounts_Dept ON dbo.StocktakeCounts (Dept);
END
GO

/* StocktakeShelfConfirmations / StocktakeGomMaConfirmations / StocktakeKiemSoatConfirmations (Tab 6 "Xác
   Nhận" Kiểm Kê, 3 collection AppData cũ: stocktakeShelfConfirmations/stocktakeShelfGomMaConfirmations/
   stocktakeShelfKiemSoatConfirmations) — CÙNG khuôn StocktakeCounts ở trên nhưng khoá tổng hợp chỉ
   (SessionId, ShelfLocationId) (không có MaHang, không cộng dồn số lượng — "xác nhận" là 1 cờ có/không
   theo quầy kệ). Tách riêng 3 bảng (không gộp 1 bảng + cột loại) để giữ ĐÚNG 1:1 cấu trúc nghiệp vụ cũ,
   giảm rủi ro khi chuyển đổi. */
IF OBJECT_ID('dbo.StocktakeShelfConfirmations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StocktakeShelfConfirmations (
        Id               BIGINT         NOT NULL CONSTRAINT PK_StocktakeShelfConfirmations PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        SessionId        BIGINT         NOT NULL,
        ShelfLocationId  BIGINT         NOT NULL,
        Dept             NVARCHAR(100)  NOT NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_StocktakeShelfConfirmations_Session_Shelf ON dbo.StocktakeShelfConfirmations (SessionId, ShelfLocationId);
    CREATE INDEX IX_StocktakeShelfConfirmations_Session ON dbo.StocktakeShelfConfirmations (SessionId);
END
GO

IF OBJECT_ID('dbo.StocktakeGomMaConfirmations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StocktakeGomMaConfirmations (
        Id               BIGINT         NOT NULL CONSTRAINT PK_StocktakeGomMaConfirmations PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        SessionId        BIGINT         NOT NULL,
        ShelfLocationId  BIGINT         NOT NULL,
        Dept             NVARCHAR(100)  NOT NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_StocktakeGomMaConfirmations_Session_Shelf ON dbo.StocktakeGomMaConfirmations (SessionId, ShelfLocationId);
    CREATE INDEX IX_StocktakeGomMaConfirmations_Session ON dbo.StocktakeGomMaConfirmations (SessionId);
END
GO

IF OBJECT_ID('dbo.StocktakeKiemSoatConfirmations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StocktakeKiemSoatConfirmations (
        Id               BIGINT         NOT NULL CONSTRAINT PK_StocktakeKiemSoatConfirmations PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        SessionId        BIGINT         NOT NULL,
        ShelfLocationId  BIGINT         NOT NULL,
        Dept             NVARCHAR(100)  NOT NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE UNIQUE INDEX UX_StocktakeKiemSoatConfirmations_Session_Shelf ON dbo.StocktakeKiemSoatConfirmations (SessionId, ShelfLocationId);
    CREATE INDEX IX_StocktakeKiemSoatConfirmations_Session ON dbo.StocktakeKiemSoatConfirmations (SessionId);
END
GO

/* ShelfRecords (Kiểm Soát Hàng Hóa > "Ghi Nhận Trên Kệ", collection AppData cũ "shelfRecords") — CÙNG
   LÝ DO BƯỚC 8 ở trên, module Kiểm Soát Hàng Hóa (routes/shelfStock.js) CŨNG phải tách bảng riêng. KHÔNG
   có UNIQUE INDEX "khoá tổng hợp" như StocktakeCounts: điều kiện "cùng lô" ở đây khớp maHang HOẶC maVach
   (OR) + CÒN quantity>0 — không diễn đạt được bằng 1 unique index đơn giản (xem
   lib/recordStore.js::DEDICATED_TABLES.shelfRecords + lib/shelfRecordsStore.js::upsertShelfRecordRow()).
   Index theo (Dept, ShelfLocationId) đủ cho truy vấn thu hẹp trước khi lọc tiếp trong JS. */
IF OBJECT_ID('dbo.ShelfRecords', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ShelfRecords (
        Id               BIGINT         NOT NULL CONSTRAINT PK_ShelfRecords PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept             NVARCHAR(100)  NOT NULL,
        ShelfLocationId  BIGINT         NOT NULL,
        MaHang           NVARCHAR(20)   NULL,
        MaVach           NVARCHAR(20)   NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ShelfRecords_Dept_Shelf ON dbo.ShelfRecords (Dept, ShelfLocationId);
END
GO

/* StocktakeSessions (Tab 1 "Kỳ Kiểm Kê", collection AppData cũ "stocktakeSessions") — CÙNG LÝ DO BƯỚC 8
   ở trên, nhưng ghi RẤT hiếm (tạo/kích hoạt/đóng/mở lại/sửa/xoá kỳ — vài lần/kỳ, không phải đường quét
   nóng) nên lib/stocktakeSessionsStore.js dùng 1 khoá CHUNG (sp_getapplock) cho mọi thao tác ghi là đủ,
   không cần khoá tổng hợp tinh như StocktakeCounts — mục tiêu chính là tách khỏi khoá AppData blob
   dùng CHUNG với stocktakeCounts (collection NÓNG), không phải tối ưu song song riêng của sessions. */
IF OBJECT_ID('dbo.StocktakeSessions', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StocktakeSessions (
        Id         BIGINT         NOT NULL CONSTRAINT PK_StocktakeSessions PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NOT NULL,
        LoaiKy     NVARCHAR(20)   NOT NULL,
        TrangThai  NVARCHAR(20)   NOT NULL,
        BatchId    NVARCHAR(80)   NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_StocktakeSessions_Dept_LoaiKy ON dbo.StocktakeSessions (Dept, LoaiKy);
    CREATE INDEX IX_StocktakeSessions_BatchId ON dbo.StocktakeSessions (BatchId);
END
GO

/* StocktakeClosingStocks (v33.42) — tồn kho hệ thống và giá bán lúc CHỐT kỳ kiểm kê, để báo cáo của kỳ đã chốt không đổi theo
   tồn kho các ngày sau. Mỗi kỳ một dòng; mở lại kỳ thì xoá, chốt lại thì lưu mới. */
IF OBJECT_ID('dbo.StocktakeClosingStocks', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StocktakeClosingStocks (
        SessionId  BIGINT         NOT NULL CONSTRAINT PK_StocktakeClosingStocks PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload    NVARCHAR(MAX)  NOT NULL
    );
END
GO

/* StocktakeUserAccess (Tab 8 "Cấu Hình Người Dùng", collection AppData cũ "stocktakeUserAccess") —
   allowlist (user × siêu thị × quầy kệ), CẤU HÌNH, ghi hiếm — CÙNG lý do StocktakeSessions ở trên. */
IF OBJECT_ID('dbo.StocktakeUserAccess', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.StocktakeUserAccess (
        Id               BIGINT         NOT NULL CONSTRAINT PK_StocktakeUserAccess PRIMARY KEY,
        CreatedAt        DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Username         NVARCHAR(100)  NOT NULL,
        Dept             NVARCHAR(100)  NOT NULL,
        ShelfLocationId  BIGINT         NOT NULL,
        Payload          NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_StocktakeUserAccess_Username ON dbo.StocktakeUserAccess (Username);
    CREATE INDEX IX_StocktakeUserAccess_Dept ON dbo.StocktakeUserAccess (Dept);
END
GO

/* KiemKeShelfLocations (Tab 5 "Cấu Hình Quầy Kệ" — danh mục quầy kệ RIÊNG của Kiểm Kê, collection
   AppData cũ "kiemKeShelfLocations") — Code KHÔNG unique toàn cục (2 siêu thị khác nhau được phép có
   CÙNG mã quầy kệ — dup-check chỉ áp dụng trong CÙNG 1 siêu thị, làm ở tầng ứng dụng qua
   lib/kiemKeShelfLocationsStore.js, KHÔNG dùng UNIQUE INDEX (Dept, Code) ở đây). */
IF OBJECT_ID('dbo.KiemKeShelfLocations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.KiemKeShelfLocations (
        Id         BIGINT         NOT NULL CONSTRAINT PK_KiemKeShelfLocations PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NOT NULL,
        Code       NVARCHAR(100)  NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_KiemKeShelfLocations_Dept ON dbo.KiemKeShelfLocations (Dept);
END
GO

/* ShelfLocations (Kiểm Soát Hàng Hóa > danh mục Quầy Kệ, collection AppData cũ "shelfLocations") — CÙNG
   lý do KiemKeShelfLocations ở trên (Code không unique toàn cục, dup-check theo dept ở tầng ứng dụng). */
IF OBJECT_ID('dbo.ShelfLocations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.ShelfLocations (
        Id         BIGINT         NOT NULL CONSTRAINT PK_ShelfLocations PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Dept       NVARCHAR(100)  NOT NULL,
        Code       NVARCHAR(100)  NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_ShelfLocations_Dept ON dbo.ShelfLocations (Dept);
END
GO

/* DsmartPriceDbConfig (Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn", 12/2026) — thông tin kết nối CSDL BÊN NGOÀI
   (DSmart16 Trung Tâm: host/port/database/user + mật khẩu MÃ HOÁ) do admin tự nhập qua màn Cấu Hình
   riêng (lib/dsmartPriceConfigStore.js + routes/dsmartWholesalePrice.js). CỐ Ý đặt bảng RIÊNG, TÁCH HẲN
   khỏi dbo.AppData (không đi qua getAppDataValue/setAppDataValue) — GET /api/data (routes/data.js) trả
   NGUYÊN VẸN spread toàn bộ dbo.AppData cho MỌI tài khoản đã đăng nhập (chỉ sanitize từng key CỤ THỂ đã
   biết trước, xem sanitizeInventoryApiConfig() làm mẫu) — nếu lỡ lưu config CÓ MẬT KHẨU này vào AppData
   mà QUÊN thêm dòng sanitize tương ứng, mật khẩu mã hoá (dù đã mã hoá) + địa chỉ hạ tầng nội bộ sẽ lộ ra
   MỌI người dùng qua GET /api/data. Bảng riêng này KHÔNG được bất kỳ route/hàm nào khác đọc tới — chỉ
   lib/dsmartPriceConfigStore.js, loại bỏ hẳn rủi ro quên sanitize ở trên. Luôn đúng 1 dòng (Id=1). */
IF OBJECT_ID('dbo.DsmartPriceDbConfig', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartPriceDbConfig (
        Id                BIGINT         NOT NULL CONSTRAINT PK_DsmartPriceDbConfig PRIMARY KEY,
        UpdatedAt         DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        UpdatedBy         NVARCHAR(100)  NULL,
        Host              NVARCHAR(255)  NULL,
        Port              INT            NULL,
        DatabaseName      NVARCHAR(100)  NULL,
        DbUser            NVARCHAR(100)  NULL,
        PasswordEnc       NVARCHAR(500)  NULL,
        AutoDeleteEnabled BIT            NOT NULL DEFAULT 0,
        AutoDeleteHour    INT            NOT NULL DEFAULT 23,
        AutoDeleteMinute  INT            NOT NULL DEFAULT 0
    );
END
GO

/* AutoApplyHour/AutoApplyMinute (12/2026, theo yêu cầu người dùng "cho cái ô điều chỉnh, tự điều chỉnh
   bắt đầu từ giờ nào, giống xóa để cho chủ động") — "📅 Lên Lịch Áp Giá" (jobs/dsmartAutoApplyScheduledPrices.js)
   trước đây CỐ ĐỊNH áp giá ngay sau 0 giờ ngày Ngày Bắt Đầu (không có ô chỉnh), KHÔNG đối xứng với
   "🔁 Tự Động Xoá Khi Hết Hạn" đã có AutoDeleteHour/AutoDeleteMinute từ trước — thêm 2 cột mới, mặc định
   0:0 để GIỮ NGUYÊN hành vi cũ (áp từ 0 giờ) cho tới khi admin tự đổi. KHÔNG có cột "AutoApplyEnabled"
   tương ứng — "Lên Lịch" là lựa chọn TỪNG LƯỢT của người tạo (tick "Đặt Lịch" lúc Thêm Giá Mới), không
   phải công tắc bật/tắt cả module như Tự Động Xoá. */
IF OBJECT_ID('dbo.DsmartPriceDbConfig', 'U') IS NOT NULL AND COL_LENGTH('dbo.DsmartPriceDbConfig', 'AutoApplyHour') IS NULL
BEGIN
    ALTER TABLE dbo.DsmartPriceDbConfig ADD AutoApplyHour INT NOT NULL DEFAULT 0;
END
GO
IF OBJECT_ID('dbo.DsmartPriceDbConfig', 'U') IS NOT NULL AND COL_LENGTH('dbo.DsmartPriceDbConfig', 'AutoApplyMinute') IS NULL
BEGIN
    ALTER TABLE dbo.DsmartPriceDbConfig ADD AutoApplyMinute INT NOT NULL DEFAULT 0;
END
GO

/* PriceOperationMode/ExternalApiBaseUrl/ExternalApiKeyEnc (12/2026, theo yêu cầu người dùng: "Mình sẽ
   thêm có hai cái nút để mình có thể là kích hoạt sử dụng cài đặt giá theo phần mềm và kích hoạt sử dụng
   giá theo API. Chỉ chọn được một trong hai... tự cái kia sẽ vô hiệu") — admin chọn 1 trong 2 CÁCH ghi
   giá: 'DIRECT_DB' (mặc định, GIỮ NGUYÊN hành vi hiện tại — hệ thống tự nối thẳng SQL Server DSmart16
   Trung Tâm + fan-out xuống từng siêu thị, xem lib/dsmartSqlClient.js) hoặc 'EXTERNAL_API' (MỚI — gọi
   API do đối tác DSmart tự xây theo đúng tài liệu "Yêu Cầu API: Giá Bán Buôn DSmart" đã gửi, đối tác tự
   lo việc đồng bộ xuống mọi siêu thị, hệ thống này KHÔNG tự fan-out nữa khi ở chế độ này — xem
   lib/dsmartPriceExternalApiClient.js). ExternalApiKeyEnc mã hoá 2 chiều CÙNG khuôn PasswordEnc ở trên. */
IF OBJECT_ID('dbo.DsmartPriceDbConfig', 'U') IS NOT NULL AND COL_LENGTH('dbo.DsmartPriceDbConfig', 'PriceOperationMode') IS NULL
BEGIN
    ALTER TABLE dbo.DsmartPriceDbConfig ADD PriceOperationMode NVARCHAR(20) NOT NULL DEFAULT 'DIRECT_DB';
END
GO
IF OBJECT_ID('dbo.DsmartPriceDbConfig', 'U') IS NOT NULL AND COL_LENGTH('dbo.DsmartPriceDbConfig', 'ExternalApiBaseUrl') IS NULL
BEGIN
    ALTER TABLE dbo.DsmartPriceDbConfig ADD ExternalApiBaseUrl NVARCHAR(500) NULL;
END
GO
IF OBJECT_ID('dbo.DsmartPriceDbConfig', 'U') IS NOT NULL AND COL_LENGTH('dbo.DsmartPriceDbConfig', 'ExternalApiKeyEnc') IS NULL
BEGIN
    ALTER TABLE dbo.DsmartPriceDbConfig ADD ExternalApiKeyEnc NVARCHAR(500) NULL;
END
GO

/* DsmartStorePriceConnections (12/2026, theo yêu cầu người dùng "tôi muốn cài đặt giá đến tận máy chủ
   db của siêu thị... khi tôi thay đổi như xóa, sửa nó cũng truyền xuống tất cả các siêu thị") — danh
   sách kết nối SQL Server RIÊNG của TỪNG siêu thị (đã xác nhận: server HWS có VPN/kết nối sẵn tới SQL
   Server từng siêu thị), dùng để FAN-OUT TRỰC TIẾP cùng thao tác Thêm/Sửa/Xoá giá vừa ghi ở DSmart16
   Trung Tâm (dbo.CSPRICE) xuống CSPRICE local của MỌI siêu thị ĐANG BẬT (Enabled=1) — thay thế hẳn việc
   phải chờ cơ chế đồng bộ ngoài (tool bên ngoài, theo sự kiện lưu của phần mềm DSmart desktop) mà hệ
   thống này KHÔNG kiểm soát được. Mật khẩu MÃ HOÁ 2 chiều (lib/emailCrypto.js, cùng khuôn
   DsmartPriceDbConfig.PasswordEnc) — bảng RIÊNG, TÁCH HẲN khỏi dbo.AppData (cùng lý do PasswordEnc ở
   DsmartPriceDbConfig phía trên — tránh lộ qua GET /api/data chung nếu lỡ quên sanitize). CHỈ
   lib/dsmartStorePriceConnectionsStore.js + lib/dsmartSqlClient.js (fan-out) được đọc bảng này. */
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
GO

/* DsmartWholesalePriceEntries (Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn", 12/2026) — bảng MIRROR nội bộ,
   theo dõi các dòng giá bán buôn ĐÃ GHI qua tính năng này vào bảng CSPRICE của hệ thống DSmart16 Trung
   Tâm (CSDL BÊN NGOÀI, kết nối riêng qua lib/dsmartSqlClient.js, KHÔNG phải CSDL app này — xem chú thích
   đầy đủ ở routes/dsmartWholesalePrice.js). CSPRICE là bảng LỊCH SỬ GIÁ THEO THỜI GIAN (nhiều dòng/1 cặp
   khách-hàng+sản phẩm, phân biệt bởi FR_DATE/TO_DATE) — mỗi dòng ở đây ứng với ĐÚNG 1 dòng thật trong
   CSPRICE (DsmartId = cột ID tự tăng của CSPRICE, người dùng xác nhận CSPRICE CÓ cột này). Phạm vi quản
   lý CHỈ gồm dữ liệu TỰ NỘP qua chính tính năng này (người dùng xác nhận rõ) — KHÔNG quét/đồng bộ dữ
   liệu có sẵn trong CSPRICE từ trước.
   Status: 'ACTIVE' (còn tồn tại thật trong CSPRICE) | 'DELETED' (đã xoá thật khỏi CSPRICE qua tính năng
   này — xoá tay hoặc tự động). Payload lưu đầy đủ lịch sử thao tác (mảng history) ngay trong bản ghi —
   không cần bảng audit log riêng, màn "Lịch Sử Thao Tác" đọc GỘP (flatten) history của toàn bộ bản ghi. */
IF OBJECT_ID('dbo.DsmartWholesalePriceEntries', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartWholesalePriceEntries (
        Id         BIGINT         NOT NULL CONSTRAINT PK_DsmartWholesalePriceEntries PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        CustId     NVARCHAR(50)   NOT NULL,
        SkuId      NVARCHAR(50)   NOT NULL,
        Status     NVARCHAR(20)   NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_DsmartWholesalePriceEntries_Cust_Sku ON dbo.DsmartWholesalePriceEntries (CustId, SkuId);
    CREATE INDEX IX_DsmartWholesalePriceEntries_Status ON dbo.DsmartWholesalePriceEntries (Status);
END
GO

/* DsmartPriceApplyLogs (Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn" > "📊 Báo Cáo Cài Đặt Giá", 12/2026, theo
   yêu cầu người dùng: "báo cáo cài đặt giá bán buôn thống kê các lần cài giá, bao nhiêu lần cài, số dòng
   trong mỗi lần cài, ai là người cài, thời gian cài") — ghi ĐÚNG 1 dòng cho MỖI LƯỢT bấm "Ghi" đã hoàn tất
   (gộp batch đúng theo applyBatchId — xem recordDsmartPriceApplyLog()/routes/dsmartWholesalePrice.js),
   KHÁC HẲN 2 nguồn log đã có trước đây (không dùng được cho báo cáo này):
   - dbo.SystemLogs (logDsmartPrice()) — log DÙNG CHUNG toàn hệ thống, tối đa 5000 dòng (tự dọn khi đầy,
     log module khác có thể "lấn" mất log của tính năng này), API đọc giới hạn cứng 1000 dòng gần nhất,
     KHÔNG lọc theo ngày ở server, số dòng/lượt chỉ nằm trong text mô tả (không phải cột số).
   - history[] trong Payload của DsmartWholesalePriceEntries — chi tiết theo TỪNG DÒNG GIÁ (custId/skuId),
     KHÔNG gộp theo lượt Ghi, không biết chính xác 1 lần bấm "Ghi" gồm bao nhiêu dòng.
   Bảng này RIÊNG, KHÔNG giới hạn số dòng lưu trữ, có cột số liệu (SuccessCount/TotalRows) sẵn trong
   Payload để báo cáo cộng dồn theo kỳ (tuần/tháng/quý/6 tháng/năm/tuỳ chọn) mà không cần parse text. */
IF OBJECT_ID('dbo.DsmartPriceApplyLogs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartPriceApplyLogs (
        Id         BIGINT         NOT NULL CONSTRAINT PK_DsmartPriceApplyLogs PRIMARY KEY,
        CreatedAt  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Actor      NVARCHAR(100)  NOT NULL,
        Payload    NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_DsmartPriceApplyLogs_CreatedAt ON dbo.DsmartPriceApplyLogs (CreatedAt);
    CREATE INDEX IX_DsmartPriceApplyLogs_Actor ON dbo.DsmartPriceApplyLogs (Actor);
END
GO

/* DsmartStoreFanOutRetryQueue (Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn", 12/2026, theo yêu cầu người dùng:
   "trong quá trình xử lý xóa... hoặc là áp giá, thì có thể lỗi do mạng... có bao giờ là bạn sẽ xử lý khi
   nó có kết nối trở lại") — hàng đợi TỰ ĐỘNG THỬ LẠI khi fan-out xuống 1 SIÊU THỊ CỤ THỂ bị lỗi (mất
   mạng tạm thời) lúc Áp Giá Mới/Xoá (tay hoặc tự động) — xem jobs/dsmartRetryStoreFanOutQueue.js (chạy
   nền 10 phút/lần) + lib/dsmartStoreFanOutRetryStore.js. KHÔNG liên quan DSmart16 Trung Tâm (đã ghi xong
   từ trước) — chỉ ghi lại ĐÚNG phần đồng bộ xuống siêu thị bị lỡ, để thử lại ĐÚNG siêu thị đó khi kết nối
   phục hồi, không giới hạn số lần thử (giống cách 2 job tự động Áp Giá/Xoá Giá đang tự thử lại). Mỗi
   dòng khớp ĐÚNG 1 siêu thị + 1 cặp (CustId, SkuId) + 1 loại thao tác (UNIQUE INDEX bên dưới) — nếu cùng
   1 tổ hợp lỗi lại trước khi job thử lại kịp xử lý, CẬP NHẬT ĐÈ dòng cũ thay vì tạo thêm dòng trùng. */
IF OBJECT_ID('dbo.DsmartStoreFanOutRetryQueue', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartStoreFanOutRetryQueue (
        Id          BIGINT         NOT NULL CONSTRAINT PK_DsmartStoreFanOutRetryQueue PRIMARY KEY,
        StoreId     BIGINT         NOT NULL,
        StoreCode   NVARCHAR(50)   NOT NULL,
        StoreName   NVARCHAR(200)  NOT NULL,
        Action      NVARCHAR(10)   NOT NULL, -- 'APPLY' | 'DELETE'
        CustId      NVARCHAR(50)   NOT NULL,
        SkuId       NVARCHAR(50)   NOT NULL,
        EntryId     BIGINT         NULL,
        PayloadJson NVARCHAR(MAX)  NOT NULL,
        Attempts    INT            NOT NULL DEFAULT 0,
        LastError   NVARCHAR(MAX)  NULL,
        CreatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        LastTriedAt DATETIME2(3)   NULL,
        UpdatedAt   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
    );
    CREATE UNIQUE INDEX UX_DsmartStoreFanOutRetryQueue_Key ON dbo.DsmartStoreFanOutRetryQueue (StoreId, CustId, SkuId, Action);
END
GO

/* DsmartPriceApplyJobs + DsmartPriceApplyQueue (Hỗ Trợ IT > "💰 Cài Đặt Giá Bán Buôn", 12/2026 — LỖI THẬT
   PRODUCTION: v32.14 (gộp mỗi dòng ghi CSPRICE thành 1 câu MERGE, mục "6ap" Huong-dan-nghiep-vu.md) gây
   HÀNG LOẠT lỗi timeout thật ngay sau khi deploy (21/30 dòng lỗi "Timeout: Request failed to complete in
   15000ms"), đã revert khẩn về v32.15 — nhưng NGAY CẢ SAU KHI revert, người dùng báo cáo VẪN còn lỗi
   timeout (17/30 dòng) khi "Thêm Giá Mới" hàng loạt, chứng tỏ gốc rễ sâu hơn 1 câu SQL cụ thể: route
   `POST /apply` xử lý TOÀN BỘ các dòng NGAY TRONG 1 request/response HTTP, bị giới hạn bởi thời gian chờ
   Nginx (proxy_read_timeout) — file càng nhiều dòng càng dễ chạm trần đó bất kể tối ưu SQL thế nào. Người
   dùng yêu cầu rõ: "Bạn có thể xử lý theo hướng đưa vào hàng đợi chạy liên tục cho đến khi kết thúc thay
   vì timeout ngắt luôn ko?... khi ấn chạy sẽ đưa vào job chạy đến khi kết thúc hết ko lỗi?" — tham chiếu
   đúng màn "📡 Hàng Đợi Tự Động Thử Lại" (dbo.DsmartStoreFanOutRetryQueue) đã có, muốn "Thêm Giá Mới" cũng
   hoạt động theo nguyên lý tương tự: ghi vào hàng đợi trước, 1 job NỀN tự xử lý dần tới khi hết, KHÔNG còn
   bị giới hạn thời gian của 1 request HTTP.

   2 BẢNG RIÊNG BIỆT, có chủ đích, KHÔNG gộp chung:
   - KHÁC dbo.DsmartStoreFanOutRetryQueue: bảng đó chỉ theo dõi lỗi fan-out xuống TỪNG SIÊU THỊ CỤ THỂ SAU
     KHI dòng đã ghi THÀNH CÔNG ở HO (Trung Tâm) — mỗi dòng hàng đợi đó gắn với ĐÚNG 1 siêu thị. Dòng
     "chờ áp dụng" ở ĐÂY lại CHƯA từng chạm HO (chưa có khái niệm siêu thị nào thành công/thất bại) — khác
     hẳn về bản chất, nhập chung sẽ phải thêm cột/trạng thái phân biệt 2 loại khác nhau trong CÙNG 1 bảng,
     rối hơn hẳn 2 bảng riêng rõ ràng.
   - KHÁC dbo.DsmartPriceApplyLogs: bảng đó là NHẬT KÝ LỊCH SỬ (ghi ĐÚNG 1 dòng khi 1 lượt "Ghi" đã HOÀN
     TẤT, phục vụ "📊 Báo Cáo Cài Đặt Giá" — xem recordDsmartPriceApplyLog()) — KHÔNG đổi gì, vẫn được gọi
     đúng 1 lần khi job ở đây hoàn tất, giữ nguyên 100% không ảnh hưởng gì tới báo cáo lịch sử đã có. 2 bảng
     MỚI dưới đây CHỈ phục vụ theo dõi TIẾN ĐỘ TRỰC TIẾP trong lúc job đang chạy (RUNNING -> DONE).

   DsmartPriceApplyJobs: 1 dòng/1 lượt bấm "Ghi" (hoặc "Đặt Lịch" — ScheduleFlag) — TotalRows chốt NGAY lúc
   tạo (đã gồm cả những dòng lỗi validate/trùng dữ liệu ngay từ đầu, không bao giờ vào hàng đợi); DoneRows/
   SuccessCount/FailCount/OverwriteCount/ScheduledCount CỘNG DỒN liên tục khi job nền xử lý xong từng dòng
   (xem runApplyQueueDrainLoop()/routes/dsmartWholesalePrice.js) — client GET /apply-jobs/:id poll liên tục
   để hiện tiến độ + thời gian đã chạy, KHÔNG còn phụ thuộc 1 request HTTP sống sót tới khi xong.

   DsmartPriceApplyQueue: 1 dòng/1 dòng giá CÒN CHỜ xử lý — job nền rút dần (DELETE khi xong, bất kể thành
   công hay lỗi hẳn — hàng đợi này CHỈ đại diện "việc còn phải làm", không phải nhật ký) tới khi rỗng thì
   job chuyển DONE. RowJson tự do (JSON) để không cần đổi schema nếu sau này cần thêm trường. */
IF OBJECT_ID('dbo.DsmartPriceApplyJobs', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartPriceApplyJobs (
        Id                 BIGINT         NOT NULL CONSTRAINT PK_DsmartPriceApplyJobs PRIMARY KEY,
        Status             NVARCHAR(20)   NOT NULL, -- 'RUNNING' | 'DONE'
        Actor              NVARCHAR(100)  NOT NULL,
        ActorName          NVARCHAR(200)  NOT NULL,
        SourceFileName     NVARCHAR(255)  NULL,
        SourceAction       NVARCHAR(20)   NOT NULL,
        TargetStoreIdsJson NVARCHAR(MAX)  NULL, -- NULL = Tất Cả siêu thị đang Enabled (xem fanOutToStores())
        ScheduleFlag       BIT            NOT NULL DEFAULT 0,
        TotalRows          INT            NOT NULL,
        DoneRows           INT            NOT NULL DEFAULT 0,
        SuccessCount       INT            NOT NULL DEFAULT 0,
        FailCount          INT            NOT NULL DEFAULT 0,
        OverwriteCount     INT            NOT NULL DEFAULT 0,
        ScheduledCount     INT            NOT NULL DEFAULT 0,
        FailedRowsJson     NVARCHAR(MAX)  NULL,
        -- StoreTotalCount/StoreDoneCount/StoreFailuresJson (ghi lúc job DONE) — bản TÓM TẮT gọn của
        -- storeResults[] (không lưu đủ chi tiết TỪNG dòng × TỪNG siêu thị — sẽ phình to không cần thiết
        -- với file lớn) — đủ để UI hiện lại ĐÚNG dạng tóm tắt "Đồng bộ siêu thị: X/Y lượt ghi thành công"
        -- như alert cũ (xem dsmartPriceAggregateStoreSummary()/public/js/module-itsupport-dsmartprice.js),
        -- StoreFailuresJson là mảng {storeCode, storeName, count, error} gộp theo từng siêu thị lỗi.
        StoreTotalCount    INT            NOT NULL DEFAULT 0,
        StoreDoneCount     INT            NOT NULL DEFAULT 0,
        StoreFailuresJson  NVARCHAR(MAX)  NULL,
        CreatedAt          DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        StartedAt          DATETIME2(3)   NULL,
        FinishedAt         DATETIME2(3)   NULL
    );
    CREATE INDEX IX_DsmartPriceApplyJobs_Status ON dbo.DsmartPriceApplyJobs (Status);
    CREATE INDEX IX_DsmartPriceApplyJobs_Actor ON dbo.DsmartPriceApplyJobs (Actor);
END
GO

IF OBJECT_ID('dbo.DsmartPriceApplyQueue', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartPriceApplyQueue (
        Id        BIGINT         NOT NULL CONSTRAINT PK_DsmartPriceApplyQueue PRIMARY KEY,
        JobId     BIGINT         NOT NULL,
        RowJson   NVARCHAR(MAX)  NOT NULL, -- {custId, skuId, price, frDate, toDate}
        CreatedAt DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
    );
    CREATE INDEX IX_DsmartPriceApplyQueue_JobId ON dbo.DsmartPriceApplyQueue (JobId);
    CREATE INDEX IX_DsmartPriceApplyQueue_CreatedAt ON dbo.DsmartPriceApplyQueue (CreatedAt);
END
GO

/* DsmartPriceApplyJobStoreProgress (12/2026, theo yêu cầu người dùng: muốn theo dõi tiến độ TỪNG siêu thị
   SỐNG trong lúc job đang chạy, thay vì chỉ thấy tổng hợp lúc job đã DONE — xem StoreTotalCount/StoreDoneCount/
   StoreFailuresJson ở DsmartPriceApplyJobs phía trên, vốn CHỈ ghi lúc finishJob()). Bảng MỚI này cộng dồn
   NGAY khi từng dòng hoàn tất fan-out xuống từng siêu thị (recordStoreProgress(), gọi fire-and-forget,
   KHÔNG chặn luồng xử lý chính — lỗi ghi tiến độ KHÔNG được làm hỏng việc áp giá thật), GET /apply-jobs/:id
   đọc lại ngay trong lúc RUNNING để client hiện bảng tiến độ từng siêu thị sống động.
   1 dòng/1 (JobId, StoreId) — KHÔNG biết trước TRỌN danh sách siêu thị lúc tạo job (có thể thay đổi giữa
   chừng nếu admin bật/tắt siêu thị), nên dòng được tạo LẦN ĐẦU khi 1 dòng giá THỰC SỰ chạm tới đúng siêu thị
   đó (mirror đúng danh sách fanOutToStores() dùng khi xử lý THẬT, không suy đoán trước). DoneCount/FailCount
   cộng dồn ở TẦNG SQL (UPDATE SET x = x + @delta, không đọc-rồi-ghi ở tầng Node) để an toàn dưới tải đồng
   thời (nhiều dòng CÙNG job, KHÁC khách hàng, vẫn có thể chạm CÙNG 1 siêu thị gần như đồng thời). */
IF OBJECT_ID('dbo.DsmartPriceApplyJobStoreProgress', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.DsmartPriceApplyJobStoreProgress (
        JobId     BIGINT        NOT NULL,
        StoreId   INT           NOT NULL,
        StoreCode NVARCHAR(50)  NULL,
        StoreName NVARCHAR(200) NULL,
        DoneCount INT           NOT NULL DEFAULT 0,
        FailCount INT           NOT NULL DEFAULT 0,
        LastError NVARCHAR(500) NULL,
        UpdatedAt DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_DsmartPriceApplyJobStoreProgress PRIMARY KEY (JobId, StoreId)
    );
END
GO

/* SalesQuantityDaily (v32.93) — số bán BRGMART của từng ngày ĐÃ QUA, 1 dòng = 1 ngày + 1 Mã Điểm, Payload = {maHang: số bán};
   dòng MaDiem = '*' đánh dấu ngày đó đã lấy đủ. Tự lấy bù 30 ngày, tự xoá sau 62 ngày — xem jobs/salesQuantityDailySync.js. */
IF OBJECT_ID('dbo.SalesQuantityDaily', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.SalesQuantityDaily (
        Ngay        NVARCHAR(10)   NOT NULL,
        MaDiem      NVARCHAR(50)   NOT NULL,
        FetchedAt   DATETIME2(3)   NOT NULL,
        Payload     NVARCHAR(MAX)  NOT NULL,
        CONSTRAINT PK_SalesQuantityDaily PRIMARY KEY (Ngay, MaDiem)
    );
END
GO

/* AttendancePunches (v32.98) — từng lượt chấm công gốc lấy từ CSDL máy chấm công của đối tác, giữ lâu dài để tra cứu (lib/attendancePunchStore.js).
   EmployeeCode = '' là lượt máy chưa gắn mã nhân viên. IGNORE_DUP_KEY: lấy lại nhiều lần không ghi trùng và không báo lỗi. */
IF OBJECT_ID('dbo.AttendancePunches', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendancePunches (
        PunchAt       DATETIME2(0)   NOT NULL,
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        StoreCode     NVARCHAR(50)   NOT NULL,
        SourceStatus  NVARCHAR(200)  NULL,
        SavedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT PK_AttendancePunches PRIMARY KEY (PunchAt, EmployeeCode, StoreCode) WITH (IGNORE_DUP_KEY = ON)
    );
    CREATE INDEX IX_AttendancePunches_Employee ON dbo.AttendancePunches (EmployeeCode, PunchAt);
END
GO

/* OvertimeRequests (v32.99) — đơn đăng ký làm thêm (routes/overtime.js). Settlement: PAY (tính lương, PayMonth = kỳ lương nhận tiền) hoặc
   COMP (cộng quỹ nghỉ bù). Quỹ nghỉ bù không lưu số dư, luôn tính từ bảng này và đơn nghỉ loại Nghỉ bù. */
IF OBJECT_ID('dbo.OvertimeRequests', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.OvertimeRequests (
        Id            BIGINT         NOT NULL CONSTRAINT PK_OvertimeRequests PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        WorkDate      DATE           NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Settlement    NVARCHAR(10)   NULL,
        PayMonth      NVARCHAR(7)    NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_OvertimeRequests_Employee ON dbo.OvertimeRequests (EmployeeCode, WorkDate);
    CREATE INDEX IX_OvertimeRequests_Date ON dbo.OvertimeRequests (WorkDate, Status);
    CREATE INDEX IX_OvertimeRequests_PayMonth ON dbo.OvertimeRequests (PayMonth);
END
GO

/* AttendanceExplainDrafts (v33.29) — giải trình công nhân viên đã điền, chưa bấm Gửi Duyệt Cả Tháng (lib/explainDraftStore.js). Gửi xong thì xoá dòng. */
IF OBJECT_ID('dbo.AttendanceExplainDrafts', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.AttendanceExplainDrafts (
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        WorkDate      DATE           NOT NULL,
        UpdatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Payload       NVARCHAR(MAX)  NOT NULL,
        CONSTRAINT PK_AttendanceExplainDrafts PRIMARY KEY (EmployeeCode, WorkDate)
    );
END
GO

/* KpiReviews (v33.05) — phiếu đánh giá KPI tháng (routes/kpiReview.js), mỗi người mỗi tháng một phiếu. */
IF OBJECT_ID('dbo.KpiReviews', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.KpiReviews (
        Id            BIGINT         NOT NULL CONSTRAINT PK_KpiReviews PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        ReviewMonth   NVARCHAR(7)    NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL,
        CONSTRAINT UQ_KpiReviews_EmployeeMonth UNIQUE (EmployeeCode, ReviewMonth)
    );
    CREATE INDEX IX_KpiReviews_Month ON dbo.KpiReviews (ReviewMonth, Status);
END
GO

/* KpiEvents (v33.05) — nhật ký sự kiện phát sinh: mã trừ/cộng KPI của một người trong một ngày (lib/kpiEvents.js). */
IF OBJECT_ID('dbo.KpiEvents', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.KpiEvents (
        Id            BIGINT         NOT NULL CONSTRAINT PK_KpiEvents PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        EmployeeCode  NVARCHAR(50)   NOT NULL,
        EventDate     DATE           NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL
    );
    CREATE INDEX IX_KpiEvents_Employee ON dbo.KpiEvents (EmployeeCode, EventDate);
    CREATE INDEX IX_KpiEvents_Date ON dbo.KpiEvents (EventDate);
END
GO

/* KpiSummaries (v33.97) — bảng tổng hợp KPI tháng của một phòng hoặc siêu thị (lib/kpiSummaryStore.js), mỗi đơn vị mỗi tháng một bảng. */
IF OBJECT_ID('dbo.KpiSummaries', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.KpiSummaries (
        Id            BIGINT         NOT NULL CONSTRAINT PK_KpiSummaries PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        ReviewMonth   NVARCHAR(7)    NOT NULL,
        Block         NVARCHAR(10)   NOT NULL,
        Dept          NVARCHAR(300)  NOT NULL,
        Status        NVARCHAR(20)   NOT NULL,
        Payload       NVARCHAR(MAX)  NOT NULL,
        CONSTRAINT UQ_KpiSummaries_MonthUnit UNIQUE (ReviewMonth, Block, Dept)
    );
END
GO

/* RecruitItems (v33.52) — Form Tuyển Dụng công khai (lib/recruitStore.js): form, hồ sơ ứng viên, nhật ký xác nhận dữ liệu cá nhân, yêu cầu xoá, văn bản theo số.
   Phone chỉ để tìm hồ sơ cùng số điện thoại; hồ sơ đã xoá theo yêu cầu thì cột này là NULL. */
IF OBJECT_ID('dbo.RecruitItems', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.RecruitItems (
        Id            BIGINT         NOT NULL CONSTRAINT PK_RecruitItems PRIMARY KEY,
        CreatedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
        Kind          NVARCHAR(20)   NOT NULL,
        Code          NVARCHAR(80)   NOT NULL,
        Ref           NVARCHAR(40)   NULL,
        Phone         NVARCHAR(20)   NULL,
        Status        NVARCHAR(20)   NOT NULL DEFAULT N'',
        Payload       NVARCHAR(MAX)  NOT NULL,
        CONSTRAINT UQ_RecruitItems_KindCode UNIQUE (Kind, Code)
    );
    CREATE INDEX IX_RecruitItems_Kind ON dbo.RecruitItems (Kind, CreatedAt);
    CREATE INDEX IX_RecruitItems_Ref ON dbo.RecruitItems (Kind, Ref);
    CREATE INDEX IX_RecruitItems_Phone ON dbo.RecruitItems (Kind, Phone) WHERE Phone IS NOT NULL;
END
GO

/* AppDataMigrations — LỖI THẬT PRODUCTION đã vá (12/2026, người dùng báo "đã xoá hết Kỳ Kiểm Kê mà mỗi
   lần lên code mới lại xuất hiện lại"): migrateLegacyAppDataCollection() (lib/recordStore.js) trước đây
   coi "bảng đích hiện ĐANG RỖNG" là dấu hiệu CHƯA di trú — nhưng bảng rỗng cũng xảy ra khi người dùng đã
   chủ động XOÁ HẾT dữ liệu thật, trong khi dữ liệu gốc trong AppData CHƯA TỪNG bị xoá (giữ "phòng hờ") —
   mỗi lần server khởi động lại (deploy code mới = pm2 restart) hàm di trú chạy lại, thấy bảng rỗng, tưởng
   chưa di trú, đọc lại y nguyên dữ liệu CŨ từ AppData rồi chèn lại — làm "sống lại" đúng những dòng người
   dùng vừa xoá. Bảng này đánh dấu DỨT ĐIỂM "collection X đã di trú xong" (ghi 1 lần duy nhất, không phụ
   thuộc số dòng hiện tại của bảng đích), không bao giờ bị xoá nên di trú không bao giờ chạy lại. */
IF OBJECT_ID('dbo.AppDataMigrations', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.AppDataMigrations (
        CollectionName NVARCHAR(200)  NOT NULL CONSTRAINT PK_AppDataMigrations PRIMARY KEY,
        MigratedAt     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
    );
END
GO

PRINT 'Schema VPDT_DMS đã sẵn sàng.';
GO
