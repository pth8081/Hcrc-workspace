// tests/_mock-backend.js — loaded into the page via page.addScriptTag() (a real <script> tag, so its
// top-level `function` declarations land in the SAME global scope as public/index.html's own inline
// script — required so the client code's bare references like `_pendingConfirmAction` still resolve).
//
// Re-implements just the slice of server-side logic (lib/createValidation.js + lib/recordActions.js)
// that the modules under test in THIS directory actually exercise, closely mirroring the real files
// (line references in comments) so behavior stays faithful without a real MSSQL-backed server.
// Everything here is prefixed __mock to avoid any chance of colliding with the app's own globals.

let __mockIdCounter = Date.now();
function __mockGenId() { return ++__mockIdCounter; }

function __mockHttpError(status, message) {
  const e = new Error(message);
  e.__http = true;
  e.status = status;
  return e;
}

function __mockOkRes(body) {
  return { ok: true, status: 200, json: async () => body, blob: async () => new Blob([JSON.stringify(body)]) };
}

function __mockErrRes(status, message) {
  return { ok: false, status, json: async () => ({ error: message }) };
}

// ===================== internalPosts — mirrors lib/createValidation.js CREATE_MODULE_CONFIGS.internalPosts =====================
// code (phát hiện #14, rà soát chuyên sâu vòng 2, 9/2026): mirrors internalPosts.generateCode() ở
// lib/createValidation.js — SERVER sinh lại theo type, client (module-internalcomms-nhipsong.js) không
// còn tự tính code nữa.
const __MOCK_INTERNAL_TYPE_PREFIX = { NEWS: 'TN', TRAINING: 'DT', REWARD: 'KT', SHARE: 'CS' };
// Nội dung định dạng + ảnh/ảnh đại diện/video (9/2026) — mirrors normalizeInternalPostContent()/
// normalizeInternalPostMedia() ở lib/createValidation.js. Riêng bước SANITIZE HTML (sanitize-html, gói Node)
// KHÔNG chạy được trong trình duyệt nên mock chỉ kiểm tra rỗng/độ dài — luật sanitize thật được test TRỰC
// TIẾP trên code server ở tests/test-internal-media-server.js (require lib/createValidation.js).
function __mockNormalizeInternalPostContentAndMedia(target) {
  if (target.contentFormat === 'html') {
    const text = String(target.content || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
    if (!text) throw __mockHttpError(400, 'Vui lòng nhập nội dung bài viết');
    if (String(target.content).length > 20000) throw __mockHttpError(400, 'Nội dung bài viết quá dài');
  } else {
    delete target.contentFormat;
    target.content = String(target.content || '').trim().slice(0, 20000);
    if (!target.content) throw __mockHttpError(400, 'Vui lòng nhập nội dung bài viết');
  }
  // allowYoutube: mirrors nhánh {type:'youtube', youtubeUrl} của normalizeInternalPostFileList() (chỉ videos[];
  // phần tử thiếu type = 'upload' như bản ghi cũ).
  const norm = (raw, max, label, re, allowYoutube) => {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) throw __mockHttpError(400, `${label} không hợp lệ`);
    if (raw.length > max) throw __mockHttpError(400, `Mỗi bài chỉ được tối đa ${max} ${label.toLowerCase()}`);
    return raw.map((it, i) => {
      if (allowYoutube && it && it.type === 'youtube') {
        let ok = false;
        try { const u = new URL(String(it.youtubeUrl || '').trim()); ok = u.protocol === 'https:' && ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(u.hostname.toLowerCase()); } catch (_) { ok = false; }
        if (!ok) throw __mockHttpError(400, `${label} #${i + 1}: link YouTube không hợp lệ (phải là link https:// thuộc youtube.com hoặc youtu.be)`);
        return { type: 'youtube', youtubeUrl: String(it.youtubeUrl).trim() };
      }
      if (!it || typeof it.fileUrl !== 'string' || typeof it.fileName !== 'string') throw __mockHttpError(400, `${label} #${i + 1} không hợp lệ`);
      if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(it.fileUrl) || !re.test(it.fileUrl)) throw __mockHttpError(400, `${label} #${i + 1} sai định dạng cho phép`);
      return allowYoutube ? { type: 'upload', fileUrl: it.fileUrl, fileName: it.fileName } : { fileUrl: it.fileUrl, fileName: it.fileName };
    });
  };
  target.images = norm(target.images, 8, 'Ảnh', /\.(jpe?g|png|webp)$/i);
  target.videos = norm(target.videos, 2, 'Video', /\.(mp4|webm)$/i, true);
  if (!target.coverImage) { target.coverImage = target.images[0] || null; return; }
  const match = target.images.find((i) => i.fileUrl === target.coverImage.fileUrl);
  if (!match) throw __mockHttpError(400, 'Ảnh đại diện phải là 1 trong các ảnh của bài viết');
  target.coverImage = match;
}

function __mockValidateInternalPostCreate(payload, user) {
  const type = payload.type;
  payload.code = `${__MOCK_INTERNAL_TYPE_PREFIX[type] || 'BD'}-${Date.now()}`;
  // mirrors canCreateInternalPostType() (lib/createValidation.js) — nhánh REWARD đã xoá (dead, xem
  // chú thích tại hàm gốc).
  const allowed = !!(
    user.perms?.admin || type === 'SHARE' ||
    (type === 'NEWS' && user.perms?.internalNewsCreate) ||
    (type === 'TRAINING' && user.perms?.trainingManage)
  );
  if (!allowed) throw __mockHttpError(403, 'Bạn không có quyền đăng bài ở phân hệ này');
  __mockNormalizeInternalPostContentAndMedia(payload);

  // postCategory (Đợt 1 Nhịp Sống HCRC/Góc Chia Sẻ) — mirrors createValidation.js internalPosts.extraValidate.
  if (type === 'NEWS' || type === 'SHARE') {
    const catList = type === 'NEWS' ? (DB.internalNewsCategories || []) : (DB.internalShareCategories || []);
    const catKey = (payload.postCategory || '').trim();
    if (!catKey || !catList.some((c) => c.key === catKey)) throw __mockHttpError(400, 'Vui lòng chọn chuyên đề hợp lệ cho bài viết');
    payload.postCategory = catKey;
  } else {
    delete payload.postCategory;
  }

  const isDraft = payload.draft === true;
  delete payload.draft;

  const publishAtRaw = payload.publishAt;
  if (type === 'NEWS' && publishAtRaw) {
    const ts = new Date(publishAtRaw).getTime();
    if (!Number.isFinite(ts)) throw __mockHttpError(400, 'Thời gian đăng bài không hợp lệ');
    payload.publishAt = new Date(ts).toISOString();
  } else {
    payload.publishAt = null;
  }

  if (isDraft) {
    payload.status = 'DRAFT';
  } else {
    payload.status = (type === 'SHARE' && !user.perms?.admin && !user.perms?.internalPostApprove) ? 'PENDING' : 'APPROVED';
  }

  const PIN_DAYS = [3, 7, 14, 30];
  const pinRaw = payload.pinDurationDays;
  delete payload.pinDurationDays;
  const wantsPin = pinRaw !== undefined && pinRaw !== null && pinRaw !== '';
  if (wantsPin) {
    if (type === 'SHARE') throw __mockHttpError(400, 'Không thể ghim bài Góc Chia Sẻ lên trang chủ');
    if (!user.perms?.admin && !user.perms?.internalPostApprove) throw __mockHttpError(403, 'Bạn không có quyền ghim bài lên trang chủ');
    const days = Number(pinRaw);
    if (!PIN_DAYS.includes(days)) throw __mockHttpError(400, 'Thời hạn ghim không hợp lệ');
    payload.pinned = true;
    payload.pinExpiresAt = new Date(Date.now() + days * 86400000).toISOString();
    payload.pinnedBy = user.username;
  } else {
    payload.pinned = false; payload.pinExpiresAt = null; payload.pinnedBy = null;
  }
}

function __mockCanApproveInternalPost(user) {
  return !!(user.perms?.admin || user.perms?.internalPostApprove);
}

// mirrors canViewInternalPost() ở lib/recordViewScope.js + hàng rào assertCanViewInternalPost() mà
// withInternalPostAction()/route /comment ở routes/records.js áp cho MỌI hành động trên 1 bài: không
// được xem bài thì cũng không được mark-read/like/bình luận/đăng ký đào tạo trên bài đó (nếu không,
// chỉ cần đoán id là đọc trọn nội dung bài chờ duyệt qua response trả về).
function __mockCanViewInternalPost(user, post) {
  if (!user) return false;
  const isAuthorOrApprover = post.author === user.username || __mockCanApproveInternalPost(user);
  if (post.status !== 'APPROVED') return isAuthorOrApprover;
  if (post.publishAt && new Date(post.publishAt).getTime() > Date.now()) return isAuthorOrApprover;
  return true;
}

// Ẩn/Hiện bài đã đăng — mirrors hideInternalPost()/unhideInternalPost() ở lib/recordActions.js.
function __mockHideInternalPost(user, post) {
  if (!__mockCanApproveInternalPost(user)) throw __mockHttpError(403, 'Bạn không có quyền ẩn bài đăng này');
  if (post.status !== 'APPROVED') throw __mockHttpError(409, 'Chỉ ẩn được bài đã đăng');
  post.status = 'HIDDEN'; post.hiddenBy = user.username; post.hiddenAt = new Date().toLocaleString('vi-VN');
  return post;
}
function __mockUnhideInternalPost(user, post) {
  if (!__mockCanApproveInternalPost(user)) throw __mockHttpError(403, 'Bạn không có quyền hiện lại bài đăng này');
  if (post.status !== 'HIDDEN') throw __mockHttpError(409, 'Bài đăng không ở trạng thái đã ẩn');
  post.status = 'APPROVED'; post.hiddenBy = null; post.hiddenAt = null;
  return post;
}

// "Yêu cầu bổ sung" — mirrors requestInternalPostInfo() ở lib/recordActions.js.
function __mockRequestInternalPostInfo(payload, user, post) {
  if (!__mockCanApproveInternalPost(user)) throw __mockHttpError(403, 'Bạn không có quyền yêu cầu bổ sung');
  if (post.type !== 'SHARE') throw __mockHttpError(400, 'Chỉ áp dụng cho bài đăng Góc Chia Sẻ');
  if (post.status !== 'PENDING') throw __mockHttpError(409, 'Bài đăng không ở trạng thái chờ duyệt');
  const comment = (payload?.comment || '').trim();
  if (!comment) throw __mockHttpError(400, 'Vui lòng nhập nội dung cần bổ sung');
  post.status = 'NEED_INFO'; post.infoRequestComment = comment;
  return post;
}

// Sửa bài Nháp/NEED_INFO rồi gửi lại — mirrors editInternalPost() ở lib/recordActions.js.
const __MOCK_INTERNAL_POST_EDITABLE_FIELDS = ['title', 'content', 'contentFormat', 'attachment', 'images', 'coverImage', 'videos', 'postCategory', 'publishAt', 'training'];
function __mockEditInternalPost(payload, user, post) {
  // internalNewsManage (quyền MỚI, 11/2026) — mirror editInternalPost() ở lib/recordActions.js: cho sửa
  // bài type NEWS của người khác, không mở rộng trần trạng thái (vẫn chỉ DRAFT/NEED_INFO sửa được).
  const canManageNews = post.type === 'NEWS' && !!user.perms?.internalNewsManage;
  if (post.author !== user.username && !user.perms?.admin && !canManageNews) throw __mockHttpError(403, 'Bạn không có quyền sửa bài đăng này');
  if (post.status !== 'DRAFT' && post.status !== 'NEED_INFO') throw __mockHttpError(409, 'Bài đăng không còn ở trạng thái được sửa');
  __MOCK_INTERNAL_POST_EDITABLE_FIELDS.forEach((field) => { if (payload[field] !== undefined) post[field] = payload[field]; });
  __mockNormalizeInternalPostContentAndMedia(post);
  if (post.type === 'NEWS' && post.publishAt) {
    const ts = new Date(post.publishAt).getTime();
    if (!Number.isFinite(ts)) throw __mockHttpError(400, 'Thời gian đăng bài không hợp lệ');
    post.publishAt = new Date(ts).toISOString();
  } else if (post.type !== 'NEWS') {
    post.publishAt = null;
  }
  if (payload.draft === true) {
    post.status = 'DRAFT';
  } else {
    post.status = (post.type === 'SHARE' && !user.perms?.admin && !user.perms?.internalPostApprove) ? 'PENDING' : 'APPROVED';
    post.infoRequestComment = null;
  }
  return post;
}

// Reaction cấp bình luận — mirrors toggleInternalPostCommentLike() ở lib/recordActions.js.
function __mockToggleCommentLike(user, post, commentId) {
  const comment = (post.comments || []).find((c) => c.id === commentId);
  if (!comment) throw __mockHttpError(404, 'Không tìm thấy bình luận');
  if (!Array.isArray(comment.likes)) comment.likes = [];
  const idx = comment.likes.indexOf(user.username);
  if (idx === -1) comment.likes.push(user.username); else comment.likes.splice(idx, 1);
  return post;
}

function __mockNormalizeForScan(s) {
  return String(s || '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
function __mockScanComment(content, keywords) {
  const normalized = __mockNormalizeForScan(content);
  if (!normalized) return [];
  const hits = [];
  (keywords || []).forEach((kw) => {
    const term = __mockNormalizeForScan(kw.term);
    if (term && normalized.includes(term)) hits.push({ term: kw.term, category: kw.category });
  });
  return hits;
}
function __mockAddComment(payload, user, post) {
  const content = (payload?.content || '').trim();
  if (!content) throw __mockHttpError(400, 'Vui lòng nhập nội dung bình luận');
  if (!Array.isArray(post.comments)) post.comments = [];
  const comment = { id: __mockGenId(), username: user.username, name: user.name, content, time: new Date().toLocaleString('vi-VN') };
  const hits = __mockScanComment(content, DB.sensitiveKeywords);
  if (hits.length) {
    comment.flagged = true;
    comment.flagCategories = [...new Set(hits.map((h) => h.category))];
    comment.flagTerms = [...new Set(hits.map((h) => h.term))];
    comment.pendingModeration = true;
  }
  post.comments.push(comment);
  return post;
}
function __mockDismissFlag(user, post, commentId) {
  if (!(user.perms?.admin || user.perms?.internalPostApprove)) throw __mockHttpError(403, 'Bạn không có quyền kiểm duyệt bình luận');
  const c = (post.comments || []).find((x) => x.id === commentId);
  if (!c) throw __mockHttpError(404, 'Không tìm thấy bình luận');
  c.flagged = false; c.flagCategories = []; c.flagTerms = []; c.pendingModeration = false;
  c.flagDismissedBy = user.username; c.flagDismissedAt = new Date().toLocaleString('vi-VN');
  return post;
}
function __mockDeleteComment(user, post, commentId) {
  if (!(user.perms?.admin || user.perms?.internalPostApprove)) throw __mockHttpError(403, 'Bạn không có quyền xoá bình luận này');
  const idx = (post.comments || []).findIndex((x) => x.id === commentId);
  if (idx === -1) throw __mockHttpError(404, 'Không tìm thấy bình luận');
  post.comments.splice(idx, 1);
  return post;
}
function __mockToggleLike(user, post) {
  if (!Array.isArray(post.likes)) post.likes = [];
  const idx = post.likes.indexOf(user.username);
  if (idx === -1) post.likes.push(user.username); else post.likes.splice(idx, 1);
  return post;
}
function __mockApprovePost(user, post) {
  if (!(user.perms?.admin || user.perms?.internalPostApprove)) throw __mockHttpError(403, 'Bạn không có quyền phê duyệt bài đăng này');
  if (post.status !== 'PENDING') throw __mockHttpError(409, 'Bài đăng không ở trạng thái chờ duyệt');
  post.status = 'APPROVED'; post.approvedBy = user.username; post.approvedByName = user.name; post.approvedAt = new Date().toLocaleString('vi-VN');
  return post;
}
function __mockRejectPost(payload, user, post) {
  if (!(user.perms?.admin || user.perms?.internalPostApprove)) throw __mockHttpError(403, 'Bạn không có quyền từ chối bài đăng này');
  if (post.status !== 'PENDING') throw __mockHttpError(409, 'Bài đăng không ở trạng thái chờ duyệt');
  const reason = (payload?.reason || '').trim();
  if (!reason) throw __mockHttpError(400, 'Vui lòng nhập lý do từ chối');
  post.status = 'REJECTED'; post.rejectedBy = user.username; post.rejectedByName = user.name; post.rejectedAt = new Date().toLocaleString('vi-VN'); post.rejectReason = reason;
  return post;
}

// ===================== trainingClasses / trainingTests / trainingRegistrations =====================
// Đợt 3: mirrors resolveTrainingInstructorUsername()/normalizeInviteList() ở lib/createValidation.js.
function __mockResolveTrainingInstructor(rawUsername) {
  const username = String(rawUsername || '').trim();
  if (!username) return null;
  const found = DB.users.find((u) => u.username === username && u.active !== false);
  if (!found) throw __mockHttpError(400, 'Không tìm thấy tài khoản giảng viên này (hoặc đã bị khoá)');
  return found;
}
function __mockNormalizeInviteList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of rawList) {
    const username = String(raw || '').trim();
    if (!username || seen.has(username)) continue;
    seen.add(username);
    out.push(username);
  }
  return out;
}
// mirrors canManageTrainingClass() ở lib/recordActions.js.
function __mockCanManageTrainingClass(user, cls) {
  if (user?.perms?.admin || user?.perms?.trainingManage) return true;
  return !!(user?.perms?.trainingInstruct && cls?.instructorUsername && cls.instructorUsername === user.username);
}

// Đợt 4: trainingCourses — mirrors CREATE_MODULE_CONFIGS.trainingCourses ở lib/createValidation.js
// (trainingManage-only, name+category bắt buộc, description tuỳ chọn).
// Tách riêng khỏi __mockValidateTrainingCourseCreate() (10/2026, thêm nút "✏️ Sửa" cho Chương Trình) để
// dùng lại được cho cả TẠO lẫn SỬA (__mockEditTrainingCourse() bên dưới) — mirrors normalizeTrainingCourseFields()
// ở lib/createValidation.js.
function __mockNormalizeTrainingCourseFields(payload) {
  if (!payload.name || !String(payload.name).trim()) throw __mockHttpError(400, 'Thiếu tên chương trình');
  if (!payload.category || !String(payload.category).trim()) throw __mockHttpError(400, 'Thiếu loại đào tạo');
  payload.name = String(payload.name).trim();
  payload.category = String(payload.category).trim();
  payload.description = payload.description ? String(payload.description).trim() : '';
  // Thumbnail (10/2026) — mirrors normalizeTrainingCourseFields() ở lib/createValidation.js.
  payload.thumbnailUrl = payload.thumbnailUrl ? String(payload.thumbnailUrl).trim() : '';
  payload.thumbnailFileName = payload.thumbnailFileName ? String(payload.thumbnailFileName).trim() : '';
}
function __mockValidateTrainingCourseCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền tạo chương trình đào tạo');
  __mockNormalizeTrainingCourseFields(payload);
}
function __mockEditTrainingCourse(payload, user, course) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền sửa chương trình đào tạo');
  ['name', 'category', 'description', 'thumbnailUrl', 'thumbnailFileName'].forEach((f) => { if (payload[f] !== undefined) course[f] = payload[f]; });
  __mockNormalizeTrainingCourseFields(course);
  return course;
}

// Đợt 4: courseId (tuỳ chọn) dùng chung cho trainingClasses/trainingDocuments — mirrors validate block
// lặp lại ở createValidation.js (cả 2 module đều check y hệt cùng logic đối chiếu DB.trainingCourses).
function __mockValidateCourseId(payload) {
  const courseId = (payload.courseId === '' || payload.courseId == null) ? null : Number(payload.courseId);
  if (courseId != null && (!Number.isFinite(courseId) || !DB.trainingCourses.some((c) => c.id === courseId))) {
    throw __mockHttpError(400, 'Chương trình được chọn không hợp lệ');
  }
  payload.courseId = courseId;
}

// Đợt 5: Kế Hoạch Đào Tạo (trainingPlans) — mirrors normalizeTrainingPlanFields() ở lib/createValidation.js
// (dùng CHUNG cho cả tạo lẫn sửa, xem __mockEditTrainingPlan() bên dưới).
function __mockNormalizeTrainingPlanFields(payload) {
  const month = String(payload.month || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw __mockHttpError(400, 'Tháng kế hoạch không hợp lệ (định dạng YYYY-MM, vd 2026-09)');
  payload.month = month;
  __mockValidateCourseId(payload);
  // category (11/2026, mirror normalizeTrainingPlanFields() ở lib/createValidation.js) — tuỳ chọn, nếu có
  // phải khớp 1 phần tử trong DB.trainingCategories. KHÔNG ép phải khớp category của courseId đã chọn.
  const category = payload.category ? String(payload.category).trim() : '';
  if (category && !(DB.trainingCategories || []).includes(category)) {
    throw __mockHttpError(400, `Loại đào tạo không hợp lệ: ${category}`);
  }
  payload.category = category;
  // targetDept: nhập TỰ DO (11/2026, mirror đúng normalizeTrainingPlanFields() ở lib/createValidation.js —
  // xem chú thích đầy đủ tại đó) — KHÔNG còn ép khớp Danh Mục Phòng Ban/Siêu Thị.
  payload.targetDept = payload.targetDept ? String(payload.targetDept).trim().slice(0, 200) : '';
  payload.audience = payload.audience ? String(payload.audience).trim().slice(0, 300) : '';
  const toNonNegInt = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; };
  const toNonNegNum = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  payload.plannedClasses = toNonNegInt(payload.plannedClasses);
  payload.plannedTrainees = toNonNegInt(payload.plannedTrainees);
  payload.plannedHours = toNonNegNum(payload.plannedHours);

  // Ghi Nhận Thực Tế (10/2026, theo yêu cầu BP Đào Tạo) — mirrors the 6-field block added at the end of
  // normalizeTrainingPlanFields() in lib/createValidation.js.
  payload.instructor = payload.instructor ? String(payload.instructor).trim().slice(0, 200) : '';
  payload.jobTitle = payload.jobTitle ? String(payload.jobTitle).trim().slice(0, 150) : '';
  // actualTrainingDateFrom/actualTrainingDateTo (11/2026, mirror normalizeTrainingPlanFields() ở
  // lib/createValidation.js — khoảng Từ-Đến CÓ GIỜ, thay cho actualTrainingDate cũ).
  payload.actualTrainingDateFrom = payload.actualTrainingDateFrom ? String(payload.actualTrainingDateFrom).trim().slice(0, 20) : '';
  payload.actualTrainingDateTo = payload.actualTrainingDateTo ? String(payload.actualTrainingDateTo).trim().slice(0, 20) : '';
  payload.actualDuration = payload.actualDuration ? String(payload.actualDuration).trim().slice(0, 100) : '';
  payload.actualParticipants = toNonNegInt(payload.actualParticipants);
  if (payload.instructorRating === '' || payload.instructorRating == null) {
    payload.instructorRating = null;
  } else {
    const rating = Number(payload.instructorRating);
    payload.instructorRating = Number.isFinite(rating) ? Math.max(0, Math.min(10, Math.round(rating * 10) / 10)) : null;
  }
}
function __mockValidateTrainingPlanCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền lập kế hoạch đào tạo');
  __mockNormalizeTrainingPlanFields(payload);
}
function __mockEditTrainingPlan(payload, user, plan) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền sửa kế hoạch đào tạo');
  const fields = ['month', 'category', 'courseId', 'targetDept', 'audience', 'plannedClasses', 'plannedTrainees', 'plannedHours', 'instructor', 'jobTitle', 'actualTrainingDateFrom', 'actualTrainingDateTo', 'actualDuration', 'actualParticipants', 'instructorRating'];
  fields.forEach((f) => { if (payload[f] !== undefined) plan[f] = payload[f]; });
  __mockNormalizeTrainingPlanFields(plan);
  return plan;
}

function __mockValidateTrainingClassCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền tạo lớp học');
  if (!payload.category || !String(payload.category).trim()) throw __mockHttpError(400, 'Thiếu loại đào tạo');
  if (!payload.title || !String(payload.title).trim()) throw __mockHttpError(400, 'Thiếu tên lớp học');
  if (!payload.startTime) throw __mockHttpError(400, 'Thiếu thời gian bắt đầu lớp học');
  if (payload.endTime && payload.startTime && payload.endTime < payload.startTime) throw __mockHttpError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
  payload.category = String(payload.category).trim();
  payload.title = String(payload.title).trim();
  payload.capacity = Number(payload.capacity) > 0 ? Math.floor(Number(payload.capacity)) : 0;
  payload.documentIds = Array.isArray(payload.documentIds) ? payload.documentIds.map(Number).filter(Number.isFinite) : [];
  payload.mode = payload.mode === 'OFFLINE' ? 'OFFLINE' : 'ONLINE';
  const testId = payload.testId === '' || payload.testId == null ? null : Number(payload.testId);
  if (testId != null) {
    if (!Number.isFinite(testId) || !DB.trainingTests.some((t) => t.id === testId)) throw __mockHttpError(400, 'Bài test được chọn không hợp lệ');
  }
  payload.testId = testId;
  if (payload.testId != null) {
    const passScore = Number(payload.passScore);
    if (!Number.isFinite(passScore) || passScore <= 0 || passScore > 100) throw __mockHttpError(400, 'Lớp có gán Bài Test cần nhập Điểm Đạt Yêu Cầu hợp lệ (1-100)');
    payload.passScore = passScore;
  } else {
    payload.passScore = null;
  }
  const secPerQ = Number(payload.testSecondsPerQuestion);
  payload.testSecondsPerQuestion = Number.isFinite(secPerQ) && secPerQ >= 10 ? Math.floor(secPerQ) : 120;
  payload.status = 'OPEN';
  const instructorUser = __mockResolveTrainingInstructor(payload.instructorUsername);
  payload.instructorUsername = instructorUser ? instructorUser.username : null;
  payload.instructor = instructorUser ? instructorUser.name : (payload.instructor ? String(payload.instructor).trim() : '');
  payload.inviteList = __mockNormalizeInviteList(payload.inviteList);
  payload.sessionState = payload.mode === 'OFFLINE' ? 'SCHEDULED' : null;
  // Đợt 4: Chương Trình (courseId, tuỳ chọn) — mirrors trainingClasses.extraValidate ở createValidation.js.
  __mockValidateCourseId(payload);
}

// Đợt 4: trainingDocuments — mirrors CREATE_MODULE_CONFIGS.trainingDocuments ở lib/createValidation.js
// (trainingManage-only; docType DOCUMENT mặc định/VIDEO/IMAGE; mandatory là cờ hiển thị thuần tuý;
// courseId tuỳ chọn, dùng chung __mockValidateCourseId ở trên).
function __mockValidateTrainingDocumentCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền tải lên tài liệu đào tạo');
  if (!payload.category || !String(payload.category).trim()) throw __mockHttpError(400, 'Thiếu loại đào tạo');
  if (!payload.title || !String(payload.title).trim()) throw __mockHttpError(400, 'Thiếu tên tài liệu');
  payload.category = String(payload.category).trim();
  payload.title = String(payload.title).trim();

  const docType = (payload.docType === 'VIDEO' || payload.docType === 'IMAGE') ? payload.docType : 'DOCUMENT';
  payload.docType = docType;
  if (docType === 'VIDEO') {
    const videoUrl = String(payload.videoUrl || '').trim();
    if (!videoUrl) throw __mockHttpError(400, 'Vui lòng nhập link video Youtube');
    if (!/youtube\.com|youtu\.be/i.test(videoUrl)) throw __mockHttpError(400, 'Link video phải là link Youtube hợp lệ (chứa youtube.com hoặc youtu.be)');
    payload.videoUrl = videoUrl;
    payload.fileUrl = null; payload.fileName = ''; payload.fileType = '';
    // mirrors createValidation.js trainingDocuments.extraValidate (phát hiện #7, rà soát chuyên sâu
    // vòng 2, 9/2026) — thời lượng THẬT nay bắt buộc nhập tay, làm mẫu số cho track-progress.
    const durationSeconds = Number(payload.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw __mockHttpError(400, 'Vui lòng nhập thời lượng video (giây) hợp lệ');
    payload.durationSeconds = Math.floor(durationSeconds);
    payload.pageCount = null;
    // Thumbnail VIDEO (10/2026) — mirrors extractYoutubeVideoIdForThumbnail()/img.youtube.com ở
    // createValidation.js — TỰ TÍNH từ videoId, không tin thumbnailUrl client gửi kèm.
    payload.thumbnailUrl = __mockExtractYoutubeVideoId(videoUrl)
      ? `https://img.youtube.com/vi/${__mockExtractYoutubeVideoId(videoUrl)}/hqdefault.jpg` : '';
    payload.thumbnailFileName = '';
  } else {
    if (!payload.fileUrl) throw __mockHttpError(400, docType === 'IMAGE' ? 'Vui lòng chọn ảnh cần tải lên' : 'Vui lòng chọn tệp tài liệu cần tải lên');
    payload.videoUrl = '';
    payload.durationSeconds = null;
    payload.pageCount = null;
    // Thumbnail DOCUMENT/IMAGE (10/2026) — mirrors createValidation.js: DOCUMENT nhận thumbnailUrl
    // optional do client tự vẽ+tải lên (best-effort, generateDocThumbnail()); IMAGE luôn để trống (client
    // dùng thẳng fileUrl gốc làm thumbnail).
    if (docType === 'IMAGE') {
      payload.thumbnailUrl = ''; payload.thumbnailFileName = '';
    } else {
      payload.thumbnailUrl = payload.thumbnailUrl ? String(payload.thumbnailUrl).trim() : '';
      payload.thumbnailFileName = payload.thumbnailFileName ? String(payload.thumbnailFileName).trim() : '';
    }
  }

  payload.mandatory = payload.mandatory === true || payload.mandatory === 'true';
  __mockValidateCourseId(payload);
}

// Tách videoId — mirrors extractYoutubeVideoIdForThumbnail() ở lib/createValidation.js (dùng chung cho
// nhánh tạo VÀ sửa ở __mockEditTrainingDocument() bên dưới).
function __mockExtractYoutubeVideoId(videoUrl) {
  try {
    const u = new URL(videoUrl);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1) || null;
    if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v');
      if (v) return v;
      if (u.pathname.startsWith('/embed/')) return u.pathname.split('/embed/')[1] || null;
    }
    return null;
  } catch (e) { return null; }
}

// __mockEditTrainingDocument() — 10/2026, thêm nút "✏️ Sửa" cho Kho Tài Liệu. CHỈ sửa được METADATA
// (title/category/description/mandatory/courseId + videoUrl/durationSeconds nếu VIDEO) — CỐ Ý KHÔNG cho
// đổi docType/fileUrl, mirrors editTrainingDocument() ở lib/recordActions.js (xem chú thích đầy đủ ở đó).
function __mockEditTrainingDocument(payload, user, doc) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền sửa tài liệu đào tạo');
  ['title', 'category', 'description', 'mandatory', 'courseId', 'videoUrl', 'durationSeconds'].forEach((f) => {
    if (payload[f] !== undefined) doc[f] = payload[f];
  });
  if (!doc.category || !String(doc.category).trim()) throw __mockHttpError(400, 'Thiếu loại đào tạo');
  if (!doc.title || !String(doc.title).trim()) throw __mockHttpError(400, 'Thiếu tên tài liệu');
  doc.category = String(doc.category).trim();
  doc.title = String(doc.title).trim();
  doc.description = doc.description ? String(doc.description).trim() : '';
  doc.mandatory = doc.mandatory === true || doc.mandatory === 'true';
  if (doc.docType === 'VIDEO') {
    const videoUrl = String(doc.videoUrl || '').trim();
    if (!videoUrl) throw __mockHttpError(400, 'Vui lòng nhập link video Youtube');
    if (!/youtube\.com|youtu\.be/i.test(videoUrl)) throw __mockHttpError(400, 'Link video phải là link Youtube hợp lệ (chứa youtube.com hoặc youtu.be)');
    doc.videoUrl = videoUrl;
    const durationSeconds = Number(doc.durationSeconds);
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw __mockHttpError(400, 'Vui lòng nhập thời lượng video (giây) hợp lệ');
    doc.durationSeconds = Math.floor(durationSeconds);
    // mirrors editTrainingDocument() ở lib/recordActions.js — tính lại thumbnail theo videoId MỚI.
    const videoId = __mockExtractYoutubeVideoId(videoUrl);
    doc.thumbnailUrl = videoId ? `https://img.youtube.com/vi/${videoId}/hqdefault.jpg` : '';
    doc.thumbnailFileName = '';
  }
  __mockValidateCourseId(doc);
  // 🔄 "Thay Thế Tệp" (12/2026) — mirrors ĐÚNG khuôn editTrainingDocument() ở lib/recordActions.js (xem
  // chú thích đầy đủ ở đó): KHÔNG tính lại pageCount PDF thật ở mock này (không có pdf-lib/hệ thống tệp
  // thật trong harness), chỉ reset về null giống route thật trước khi tính lại — test liên quan tới
  // pageCount thật (nếu có) phải tự so sánh đúng hành vi route thật, không dựa vào mock này.
  if (payload.replaceFile === true) {
    if (doc.docType === 'VIDEO') throw __mockHttpError(400, 'Tài liệu dạng Video không dùng "Thay Thế Tệp" — sửa trực tiếp link Youtube ở trên.');
    if (!payload.fileUrl || !payload.fileName) throw __mockHttpError(400, 'Thiếu tệp thay thế');
    doc.fileUrl = payload.fileUrl;
    doc.fileName = String(payload.fileName).trim().slice(0, 200);
    doc.fileType = payload.fileType ? String(payload.fileType).slice(0, 100) : '';
    doc.thumbnailUrl = '';
    doc.thumbnailFileName = '';
    if (payload.thumbnailUrl) {
      doc.thumbnailUrl = payload.thumbnailUrl;
      doc.thumbnailFileName = payload.thumbnailFileName ? String(payload.thumbnailFileName).slice(0, 200) : '';
    }
    doc.pageCount = null;
    if (!DB.trainingDocumentProgress) DB.trainingDocumentProgress = [];
    DB.trainingDocumentProgress = DB.trainingDocumentProgress.filter((p) => p.docId !== doc.id);
  }
  return doc;
}

// Đợt 3 — sửa lớp học đã tạo (editTrainingClass() ở lib/recordActions.js). Whitelist field, cùng luật
// chuẩn hoá với lúc tạo lớp ở trên.
const __MOCK_TRAINING_CLASS_EDITABLE_FIELDS = [
  'title', 'category', 'description', 'startTime', 'endTime', 'location',
  'registerDeadline', 'capacity', 'passScore', 'testId', 'testSecondsPerQuestion', 'documentIds', 'courseId',
  'participantGroup'
];
function __mockEditTrainingClass(payload, user, cls) {
  if (!__mockCanManageTrainingClass(user, cls)) throw __mockHttpError(403, 'Bạn không có quyền sửa lớp học này');
  for (const field of __MOCK_TRAINING_CLASS_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) cls[field] = payload[field];
  }
  if (!cls.category || !String(cls.category).trim()) throw __mockHttpError(400, 'Thiếu loại đào tạo');
  if (!cls.title || !String(cls.title).trim()) throw __mockHttpError(400, 'Thiếu tên lớp học');
  if (!cls.startTime) throw __mockHttpError(400, 'Thiếu thời gian bắt đầu lớp học');
  if (cls.endTime && cls.startTime && cls.endTime < cls.startTime) throw __mockHttpError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
  cls.category = String(cls.category).trim();
  cls.title = String(cls.title).trim();
  cls.capacity = Number(cls.capacity) > 0 ? Math.floor(Number(cls.capacity)) : 0;
  cls.documentIds = Array.isArray(cls.documentIds) ? cls.documentIds.map(Number).filter(Number.isFinite) : [];
  const testId = cls.testId === '' || cls.testId == null ? null : Number(cls.testId);
  if (testId != null && (!Number.isFinite(testId) || !DB.trainingTests.some((t) => t.id === testId))) throw __mockHttpError(400, 'Bài test được chọn không hợp lệ');
  cls.testId = testId;
  if (cls.testId != null) {
    const passScore = Number(cls.passScore);
    if (!Number.isFinite(passScore) || passScore <= 0 || passScore > 100) throw __mockHttpError(400, 'Lớp có gán Bài Test cần nhập Điểm Đạt Yêu Cầu hợp lệ (1-100)');
    cls.passScore = passScore;
  } else {
    cls.passScore = null;
  }
  const secPerQ = Number(cls.testSecondsPerQuestion);
  cls.testSecondsPerQuestion = Number.isFinite(secPerQ) && secPerQ >= 10 ? Math.floor(secPerQ) : 120;
  const courseId = cls.courseId === '' || cls.courseId == null ? null : Number(cls.courseId);
  if (courseId != null && (!Number.isFinite(courseId) || !DB.trainingCourses.some((c) => c.id === courseId))) throw __mockHttpError(400, 'Chương trình được chọn không hợp lệ');
  cls.courseId = courseId;
  if (payload.instructorUsername !== undefined || payload.instructor !== undefined) {
    const instructorUser = __mockResolveTrainingInstructor(payload.instructorUsername);
    cls.instructorUsername = instructorUser ? instructorUser.username : null;
    cls.instructor = instructorUser ? instructorUser.name : (payload.instructor ? String(payload.instructor).trim() : '');
  }
  if (payload.inviteList !== undefined) cls.inviteList = __mockNormalizeInviteList(payload.inviteList);
  return cls;
}

function __mockStartOfflineTrainingClass(user, cls) {
  if (!__mockCanManageTrainingClass(user, cls)) throw __mockHttpError(403, 'Bạn không có quyền bắt đầu lớp học này');
  if (cls.mode !== 'OFFLINE') throw __mockHttpError(409, 'Chỉ lớp học Offline mới cần bắt đầu buổi học thủ công');
  if (cls.sessionState !== 'SCHEDULED') throw __mockHttpError(409, 'Lớp học này không ở trạng thái chờ bắt đầu');
  cls.sessionState = 'ONGOING';
  return cls;
}
function __mockEndOfflineTrainingClass(user, cls) {
  if (!__mockCanManageTrainingClass(user, cls)) throw __mockHttpError(403, 'Bạn không có quyền kết thúc lớp học này');
  if (cls.mode !== 'OFFLINE') throw __mockHttpError(409, 'Chỉ lớp học Offline mới cần kết thúc buổi học thủ công');
  if (cls.sessionState !== 'ONGOING') throw __mockHttpError(409, 'Lớp học này chưa ở trạng thái đang diễn ra');
  cls.sessionState = 'ENDED';
  return cls;
}

function __mockValidateTrainingTestCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền tạo bài test');
  __mockNormalizeTrainingTestFields(payload);
}
// Tách riêng khỏi __mockValidateTrainingTestCreate() (10/2026, thêm nút "✏️ Sửa" cho Bài Test) để dùng
// lại được cho cả TẠO lẫn SỬA (__mockEditTrainingTest() bên dưới) — mirrors normalizeTrainingTestFields()
// ở lib/createValidation.js, GIỮ NGUYÊN VẸN toàn bộ logic gốc.
function __mockNormalizeTrainingTestFields(payload) {
  if (!payload.title || !String(payload.title).trim()) throw __mockHttpError(400, 'Thiếu tên bài test');
  const rawQuestions = Array.isArray(payload.questions) ? payload.questions : [];
  if (!rawQuestions.length) throw __mockHttpError(400, 'Bài test cần ít nhất 1 câu hỏi');
  // Đợt 10 — 4 loại câu hỏi (mirrors createValidation.js trainingTests.extraValidate): SINGLE/MULTI GIỮ
  // NGUYÊN VẸN; ESSAY (nghị luận, không có options); IMAGE_DRAG_DROP (mỗi đáp án BẮT BUỘC 1 ảnh riêng,
  // chấm điểm như MULTI).
  const questions = rawQuestions.map((q, i) => {
    const text = String(q?.text || '').trim();
    if (!text) throw __mockHttpError(400, `Câu hỏi số ${i + 1} thiếu nội dung`);
    const type = ['MULTI', 'ESSAY', 'IMAGE_DRAG_DROP'].includes(q?.type) ? q.type : 'SINGLE';
    const points = Number(q?.points) > 0 ? Number(q.points) : 1;
    const imageUrl = q?.imageUrl ? String(q.imageUrl).trim() : '';
    if (imageUrl && !/^\/uploads\/[A-Za-z0-9._-]+$/.test(imageUrl)) throw __mockHttpError(400, `Ảnh câu hỏi số ${i + 1} không hợp lệ`);

    if (type === 'ESSAY') {
      return { id: i + 1, text, type, options: [], correctOptionIds: [], points, imageUrl };
    }
    if (type === 'IMAGE_DRAG_DROP') {
      const optionsRaw = Array.isArray(q?.options) ? q.options : [];
      const dragOptions = optionsRaw
        .map((o) => ({ text: String(o?.text || '').trim(), imageUrl: String(o?.imageUrl || '').trim() }))
        .filter((o) => o.imageUrl);
      if (dragOptions.length < 2) throw __mockHttpError(400, `Câu hỏi số ${i + 1} cần ít nhất 2 đáp án (ảnh)`);
      dragOptions.forEach((o) => { if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(o.imageUrl)) throw __mockHttpError(400, `Ảnh đáp án của câu hỏi số ${i + 1} không hợp lệ`); });
      const options = dragOptions.map((o, oi) => ({ id: oi + 1, text: o.text, imageUrl: o.imageUrl }));
      const correctOptionIds = Array.isArray(q?.correctOptionIds)
        ? [...new Set(q.correctOptionIds.map(Number))].filter((id) => options.some((o) => o.id === id)) : [];
      if (!correctOptionIds.length) throw __mockHttpError(400, `Câu hỏi số ${i + 1} chưa chọn đáp án đúng`);
      return { id: i + 1, text, type, options, correctOptionIds, points, imageUrl };
    }
    // SINGLE/MULTI — GIỮ NGUYÊN VẸN logic gốc.
    const optionTexts = Array.isArray(q?.options) ? q.options.map((o) => String(o?.text ?? o ?? '').trim()).filter(Boolean) : [];
    if (optionTexts.length < 2) throw __mockHttpError(400, `Câu hỏi số ${i + 1} cần ít nhất 2 đáp án`);
    const options = optionTexts.map((t, oi) => ({ id: oi + 1, text: t }));
    const correctOptionIds = Array.isArray(q?.correctOptionIds)
      ? [...new Set(q.correctOptionIds.map(Number))].filter((id) => options.some((o) => o.id === id)) : [];
    if (!correctOptionIds.length) throw __mockHttpError(400, `Câu hỏi số ${i + 1} chưa chọn đáp án đúng`);
    if (type === 'SINGLE' && correctOptionIds.length > 1) throw __mockHttpError(400, `Câu hỏi số ${i + 1} là loại 1 đáp án đúng nhưng lại chọn nhiều hơn 1`);
    return { id: i + 1, text, type, options, correctOptionIds, points, imageUrl };
  });
  payload.title = String(payload.title).trim();
  payload.category = payload.category ? String(payload.category).trim() : '';
  payload.questions = questions;
  // passScore ở đây CHỈ là gợi ý autofill cho ô Điểm Đạt Yêu Cầu lúc tạo/sửa lớp (client) — trainingClasses.passScore
  // vẫn là nguồn quyết định duy nhất khi chấm điểm (mirrors createValidation.js).
  const suggestedPassScore = Number(payload.passScore);
  payload.passScore = Number.isFinite(suggestedPassScore) && suggestedPassScore > 0 && suggestedPassScore <= 100 ? suggestedPassScore : null;
  // timeLimitMinutes (11/2026, mirror normalizeTrainingTestFields() ở lib/createValidation.js) — giới hạn
  // TỔNG thời gian làm bài, 0 = không giới hạn.
  const timeLimitMinutes = Number(payload.timeLimitMinutes);
  payload.timeLimitMinutes = Number.isFinite(timeLimitMinutes) && timeLimitMinutes > 0 ? Math.floor(timeLimitMinutes) : 0;
}
// __mockEditTrainingTest() — 10/2026, thêm nút "✏️ Sửa" cho Ngân Hàng Câu Hỏi. Ghi đè NGUYÊN title/
// category/passScore/timeLimitMinutes/questions vào bản ghi cũ rồi chạy lại ĐÚNG 1 luật chuẩn hoá dùng
// chung với lúc TẠO (mirrors editTrainingTest() ở lib/recordActions.js).
function __mockEditTrainingTest(payload, user, test) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền sửa bài test');
  test.title = payload.title;
  test.category = payload.category;
  test.passScore = payload.passScore;
  test.timeLimitMinutes = payload.timeLimitMinutes;
  test.questions = payload.questions;
  __mockNormalizeTrainingTestFields(test);
  return test;
}

function __mockValidateTrainingRegistrationCreate(payload, user) {
  const classId = Number(payload.classId);
  const cls = DB.trainingClasses.find((c) => c.id === classId);
  if (!cls) throw __mockHttpError(404, 'Không tìm thấy lớp học');
  if (cls.status !== 'OPEN') throw __mockHttpError(409, 'Lớp học này đã đóng đăng ký');
  const todayStr = new Date().toISOString().slice(0, 10);
  if (cls.registerDeadline && todayStr > cls.registerDeadline) throw __mockHttpError(409, 'Đã hết hạn đăng ký lớp học này');
  const activeRegs = DB.trainingRegistrations.filter((r) => r.classId === classId && r.result !== 'CANCELLED');
  if (cls.capacity > 0 && activeRegs.length >= cls.capacity) throw __mockHttpError(409, 'Lớp học đã đủ số lượng đăng ký');
  if (activeRegs.some((r) => r.creator === user.username)) throw __mockHttpError(409, 'Bạn đã đăng ký lớp học này rồi');
  // Đợt 3: Danh Sách Được Mời (inviteList) — rỗng = mở cho mọi người (mặc định), có danh sách = chỉ
  // người trong đó tự đăng ký được (mirrors trainingRegistrations.extraValidate ở createValidation.js).
  const inviteList = Array.isArray(cls.inviteList) ? cls.inviteList : [];
  if (inviteList.length && !inviteList.includes(user.username) && !user.perms?.admin) {
    throw __mockHttpError(403, 'Lớp học này giới hạn theo danh sách mời — bạn không có trong danh sách');
  }
  payload.className = cls.title; payload.classCode = cls.code; payload.category = cls.category; payload.classCreator = cls.creator;
  payload.result = 'REGISTERED'; payload.score = null; payload.resultNote = ''; payload.resultBy = null; payload.resultByName = null; payload.resultAt = null;
  payload.pendingCancellation = null; payload.viewedDocumentIds = [];
}

function __mockBulkRegister(payload, user, cls) {
  if (!__mockCanManageTrainingClass(user, cls)) throw __mockHttpError(403, 'Bạn không có quyền thêm học viên vào lớp học này');
  if (cls.status !== 'OPEN') throw __mockHttpError(409, 'Lớp học này đã đóng đăng ký');
  const requested = Array.isArray(payload?.usernames) ? payload.usernames : [];
  const seen = new Set();
  const added = [];
  const skipped = [];
  let activeCount = DB.trainingRegistrations.filter((r) => r.classId === cls.id && r.result !== 'CANCELLED').length;
  for (const raw of requested) {
    const username = String(raw || '').trim();
    if (!username || seen.has(username)) continue;
    seen.add(username);
    const targetUser = DB.users.find((u) => u.username === username);
    if (!targetUser || targetUser.active === false) { skipped.push({ username, reason: 'NOT_FOUND' }); continue; }
    const alreadyRegistered = DB.trainingRegistrations.some((r) => r.classId === cls.id && r.creator === username && r.result !== 'CANCELLED');
    if (alreadyRegistered) { skipped.push({ username, name: targetUser.name, reason: 'ALREADY_REGISTERED' }); continue; }
    if (cls.capacity > 0 && activeCount >= cls.capacity) { skipped.push({ username, name: targetUser.name, reason: 'CAPACITY_FULL' }); continue; }
    activeCount++;
    added.push({
      id: __mockGenId(), classId: cls.id, className: cls.title, classCode: cls.code, category: cls.category, classCreator: cls.creator,
      result: 'REGISTERED', score: null, resultNote: '', resultBy: null, resultByName: null, resultAt: null,
      creator: targetUser.username, creatorName: targetUser.name, dept: targetUser.dept
    });
  }
  return { added, skipped };
}

function __mockResolveTestPassThreshold(classPassScore) {
  return Number.isFinite(Number(classPassScore)) && Number(classPassScore) > 0 ? Number(classPassScore) : 60;
}
// Đợt 10 — mirrors gradeTrainingTestSubmission() ở lib/recordActions.js: câu ESSAY KHÔNG được máy chấm
// (essayText lưu lại, essayPointsAwarded null, KHÔNG cộng điểm), bài có ≥1 câu ESSAY -> gradingStatus
// 'PENDING_ESSAY_GRADING' (percentage/passed CHƯA chốt) — bài KHÔNG có câu ESSAY nào -> gradingStatus
// 'COMPLETE' y hệt hành vi cũ (regression, KHÔNG đổi gì). IMAGE_DRAG_DROP không cần nhánh riêng — chấm
// y hệt MULTI (so id, không quan tâm option là text hay ảnh).
function __mockGradeSubmission(rawAnswers, test, classPassScore) {
  const answersByQ = new Map();
  (Array.isArray(rawAnswers) ? rawAnswers : []).forEach((a) => {
    const qId = Number(a?.questionId);
    if (Number.isFinite(qId)) answersByQ.set(qId, a);
  });
  let score = 0, totalPoints = 0, hasEssay = false;
  const answers = test.questions.map((q) => {
    totalPoints += q.points;
    const raw = answersByQ.get(q.id);
    if (q.type === 'ESSAY') {
      hasEssay = true;
      return { questionId: q.id, essayText: String(raw?.essayText || '').trim(), essayPointsAwarded: null };
    }
    const selected = [...new Set(Array.isArray(raw?.selectedOptionIds) ? raw.selectedOptionIds.map(Number) : [])];
    const correctSet = new Set(q.correctOptionIds);
    const isCorrect = selected.length === correctSet.size && selected.every((id) => correctSet.has(id));
    if (isCorrect) score += q.points;
    return { questionId: q.id, selectedOptionIds: selected, isCorrect };
  });
  if (hasEssay) return { answers, score, totalPoints, percentage: null, passed: null, gradingStatus: 'PENDING_ESSAY_GRADING' };
  const percentage = totalPoints > 0 ? Math.round((score / totalPoints) * 100) : 0;
  const passed = percentage >= __mockResolveTestPassThreshold(classPassScore);
  return { answers, score, totalPoints, percentage, passed, gradingStatus: 'COMPLETE' };
}
// mirrors startTrainingTestAttempt() ở lib/recordActions.js (qua route .../start-test).
function __mockStartTest(user, cls) {
  if (cls.testId == null) throw __mockHttpError(400, 'Lớp học này chưa được gán bài test');
  const reg = DB.trainingRegistrations.find((r) => r.classId === cls.id && r.creator === user.username && r.result !== 'CANCELLED');
  if (!reg) throw __mockHttpError(403, 'Bạn chưa đăng ký lớp học này nên không thể làm bài test');
  if (!reg.testStartedAt) {
    reg.testStartedAt = new Date().toISOString();
    reg.testStartedAtVN = new Date().toLocaleString('vi-VN');
  }
  return reg;
}

function __mockSubmitTest(payload, user, cls) {
  if (cls.testId == null) throw __mockHttpError(400, 'Lớp học chưa được gán bài test');
  const test = DB.trainingTests.find((t) => t.id === cls.testId);
  if (!test) throw __mockHttpError(404, 'Không tìm thấy bài test');
  // mirrors routes/records.js submit-test: chặn nộp lần 2 (mỗi người 1 lần/lớp) — kiểm tra TRƯỚC khi
  // đọc reg, vì Đợt 10 (bài có câu ESSAY) khiến reg.result CÒN 'REGISTERED' NGAY CẢ SAU KHI đã nộp.
  if (DB.trainingTestSubmissions.some((s) => s.classId === cls.id && s.username === user.username)) {
    throw __mockHttpError(409, 'Bạn đã làm bài test của lớp học này rồi — mỗi người chỉ được làm 1 lần duy nhất');
  }
  const reg = DB.trainingRegistrations.find((r) => r.classId === cls.id && r.creator === user.username && r.result === 'REGISTERED');
  if (!reg) throw __mockHttpError(409, 'Bạn chưa đăng ký lớp học này hoặc đã có kết quả');
  // Đợt 9 — mirrors gác "học xong mới thi" ở routes/records.js submit-test: OFFLINE chờ
  // sessionState === 'ENDED', ONLINE chờ xem hết cls.documentIds (nếu có gán).
  if (cls.mode === 'OFFLINE') {
    if (cls.sessionState !== 'ENDED') throw __mockHttpError(409, 'Buổi học chưa kết thúc — giảng viên cần bấm "Kết Thúc Lớp" trước khi học viên làm bài test');
  } else {
    const requiredDocIds = Array.isArray(cls.documentIds) ? cls.documentIds : [];
    const viewedIds = Array.isArray(reg.viewedDocumentIds) ? reg.viewedDocumentIds : [];
    if (requiredDocIds.length && !requiredDocIds.every((id) => viewedIds.includes(id))) {
      throw __mockHttpError(409, 'Bạn cần xem hết tài liệu giáo trình bắt buộc của lớp học trước khi làm bài test');
    }
  }
  const graded = __mockGradeSubmission(payload.answers, test, cls.passScore);
  const submission = {
    id: __mockGenId(), testId: test.id, testTitle: test.title,
    classId: cls.id, className: cls.title, classCode: cls.code,
    username: user.username, name: user.name, dept: user.dept,
    answers: graded.answers, score: graded.score, totalPoints: graded.totalPoints,
    percentage: graded.percentage, passed: graded.passed, gradingStatus: graded.gradingStatus,
    essayGradedBy: null, essayGradedByName: null, essayGradedAt: null,
    submittedAt: new Date().toLocaleString('vi-VN')
  };
  const regClone = JSON.parse(JSON.stringify(reg));
  // Đợt 10 — CHỈ ghi kết quả lớp học NGAY khi gradingStatus 'COMPLETE' (không có câu ESSAY nào, y hệt
  // hành vi cũ). Có câu ESSAY thì reg GIỮ NGUYÊN 'REGISTERED' cho tới khi chấm tay xong (mirrors
  // routes/records.js).
  if (graded.gradingStatus === 'COMPLETE') {
    regClone.result = graded.passed ? 'PASSED' : 'FAILED';
    regClone.score = graded.percentage;
    regClone.resultNote = `Tự động chấm từ bài test (${graded.score}/${graded.totalPoints} điểm)`;
    regClone.resultBy = null; regClone.resultByName = 'Hệ thống (tự động chấm bài test)'; regClone.resultAt = new Date().toLocaleString('vi-VN');
  }
  return { registration: regClone, submission };
}

// Đợt 10 — mirrors gradeTrainingTestEssayAnswers() ở lib/recordActions.js: chấm tay PHẦN NGHỊ LUẬN của
// 1 bài đang PENDING_ESSAY_GRADING, cộng dồn với điểm tự động chấm sẵn (sub.score), chốt lại
// percentage/passed/gradingStatus. Gác quyền bằng __mockCanManageTrainingClass() (mirrors
// canManageTrainingClass() thật) — CÙNG mức quyền với __mockSetResult()/__mockBulkRegister().
function __mockGradeEssayAnswers(user, sub, test, cls, rawEssayGrades) {
  if (!__mockCanManageTrainingClass(user, cls)) throw __mockHttpError(403, 'Bạn không có quyền chấm bài nghị luận của lớp học này');
  if (sub.gradingStatus !== 'PENDING_ESSAY_GRADING') throw __mockHttpError(409, 'Bài làm này không ở trạng thái chờ chấm nghị luận');
  const essayQuestions = (test?.questions || []).filter((q) => q.type === 'ESSAY');
  if (!essayQuestions.length) throw __mockHttpError(409, 'Bài test này không có câu hỏi nghị luận nào cần chấm');
  const gradesByQ = new Map();
  (Array.isArray(rawEssayGrades) ? rawEssayGrades : []).forEach((g) => {
    const qId = Number(g?.questionId);
    if (Number.isFinite(qId)) gradesByQ.set(qId, g?.pointsAwarded);
  });
  const essayScoreByQ = new Map();
  for (const q of essayQuestions) {
    const awarded = Number(gradesByQ.get(q.id));
    if (!Number.isFinite(awarded) || awarded < 0 || awarded > q.points) throw __mockHttpError(400, `Điểm chấm cho câu nghị luận "${q.text}" không hợp lệ (0-${q.points})`);
    essayScoreByQ.set(q.id, awarded);
  }
  const essayScore = [...essayScoreByQ.values()].reduce((s, v) => s + v, 0);
  sub.answers = (sub.answers || []).map((a) => (essayScoreByQ.has(a.questionId) ? { ...a, essayPointsAwarded: essayScoreByQ.get(a.questionId) } : a));
  sub.score = (Number(sub.score) || 0) + essayScore;
  sub.percentage = sub.totalPoints > 0 ? Math.round((sub.score / sub.totalPoints) * 100) : 0;
  sub.passed = sub.percentage >= __mockResolveTestPassThreshold(cls?.passScore);
  sub.gradingStatus = 'COMPLETE';
  sub.essayGradedBy = user.username; sub.essayGradedByName = user.name; sub.essayGradedAt = new Date().toLocaleString('vi-VN');
  return sub;
}

function __mockSetResult(payload, user, reg, cls) {
  if (!__mockCanManageTrainingClass(user, cls)) throw __mockHttpError(403, 'Bạn không có quyền ghi nhận kết quả cho lớp học này');
  if (reg.result === 'CANCELLED') throw __mockHttpError(409, 'Đăng ký này đã bị huỷ, không thể ghi nhận kết quả');
  // Đợt 8 — mirrors setTrainingRegistrationResult() ở lib/recordActions.js: lớp ĐÃ gán bài test không
  // còn được chấm tay nữa, kết quả chỉ đến từ tự làm bài + tự động chấm.
  if (cls.testId != null) {
    throw __mockHttpError(409, 'Lớp học này đã gán bài test — kết quả chỉ được ghi nhận tự động khi học viên tự làm bài test, không thể chấm tay. Gỡ bài test khỏi lớp nếu thực sự cần chấm tay.');
  }
  const result = payload?.result;
  if (result !== 'PASSED' && result !== 'FAILED') throw __mockHttpError(400, 'Kết quả không hợp lệ (chỉ nhận Đạt/Không đạt)');
  const score = payload?.score;
  reg.score = (score === '' || score == null) ? null : Number(score);
  reg.result = result; reg.resultNote = (payload?.resultNote || '').trim();
  reg.resultBy = user.username; reg.resultByName = user.name; reg.resultAt = new Date().toLocaleString('vi-VN');
  return reg;
}
// Đợt 9 — mirrors cancelTrainingRegistration(): học viên tự gửi chỉ tạo pendingCancellation (chờ
// trainingManage/admin duyệt), admin huỷ ngay như cũ.
function __mockCancelReg(payload, user, reg) {
  if (reg.creator !== user.username && !user.perms?.admin) throw __mockHttpError(403, 'Bạn chỉ có thể huỷ đăng ký của chính mình');
  if (reg.result !== 'REGISTERED') throw __mockHttpError(409, 'Đăng ký này không còn ở trạng thái có thể huỷ');
  if (user.perms?.admin) {
    reg.result = 'CANCELLED'; reg.resultBy = user.username; reg.resultByName = user.name; reg.resultAt = new Date().toLocaleString('vi-VN');
    reg.pendingCancellation = null;
    return reg;
  }
  if (reg.pendingCancellation) throw __mockHttpError(409, 'Bạn đã gửi yêu cầu huỷ đăng ký này từ trước, đang chờ duyệt');
  reg.pendingCancellation = {
    reason: payload?.reason ? String(payload.reason).trim() : '',
    requestedBy: user.username, requestedByName: user.name, requestedAt: new Date().toLocaleString('vi-VN')
  };
  return reg;
}
function __mockApproveCancelReg(user, reg) {
  if (!user.perms?.admin && !user.perms?.trainingManage) throw __mockHttpError(403, 'Bạn không có quyền duyệt yêu cầu huỷ đăng ký lớp học');
  if (!reg.pendingCancellation) throw __mockHttpError(404, 'Không tìm thấy yêu cầu huỷ đang chờ duyệt');
  reg.result = 'CANCELLED'; reg.resultBy = user.username; reg.resultByName = user.name; reg.resultAt = new Date().toLocaleString('vi-VN');
  reg.pendingCancellation = null;
  return reg;
}
function __mockRejectCancelReg(user, reg) {
  if (!user.perms?.admin && !user.perms?.trainingManage) throw __mockHttpError(403, 'Bạn không có quyền từ chối yêu cầu huỷ đăng ký lớp học');
  if (!reg.pendingCancellation) throw __mockHttpError(404, 'Không tìm thấy yêu cầu huỷ đang chờ duyệt');
  reg.pendingCancellation = null;
  return reg;
}
function __mockMarkDocumentViewed(payload, user, reg, cls) {
  if (reg.creator !== user.username) throw __mockHttpError(403, 'Bạn chỉ có thể đánh dấu đã xem cho đăng ký của chính mình');
  if (reg.result === 'CANCELLED') throw __mockHttpError(409, 'Đăng ký này đã bị huỷ');
  const documentId = Number(payload?.documentId);
  if (!Number.isFinite(documentId)) throw __mockHttpError(400, 'Thiếu documentId');
  const requiredIds = Array.isArray(cls?.documentIds) ? cls.documentIds : [];
  if (!requiredIds.includes(documentId)) throw __mockHttpError(400, 'Tài liệu này không thuộc giáo trình bắt buộc của lớp học');
  reg.viewedDocumentIds = Array.isArray(reg.viewedDocumentIds) ? reg.viewedDocumentIds : [];
  if (!reg.viewedDocumentIds.includes(documentId)) reg.viewedDocumentIds.push(documentId);
  return reg;
}

// ===================== trainingDocumentProgress (video 0.5x-1.5x/PDF xem hết mới hoàn thành) =====================
// mirrors lib/recordActions.js computeTrainingDocumentProgressUpdate() — hàm THUẦN, không đọc/ghi DB.
const TRAINING_VIDEO_COMPLETION_RATIO = 0.95;
function __mockIsVideoProgressComplete(furthestSeconds, durationSeconds) {
  const duration = Number(durationSeconds) || 0;
  const furthest = Number(furthestSeconds) || 0;
  return duration > 0 && furthest >= duration * TRAINING_VIDEO_COMPLETION_RATIO;
}
function __mockIsPdfProgressComplete(viewedPages, pageCount) {
  const count = Number(pageCount) || 0;
  if (count <= 0) return false;
  const viewed = new Set((viewedPages || []).map(Number));
  for (let p = 1; p <= count; p++) { if (!viewed.has(p)) return false; }
  return true;
}
function __mockComputeProgressUpdate(existing, payload) {
  const wasCompleted = !!existing?.completedAt;
  const kind = payload?.kind === 'PDF' ? 'PDF' : 'VIDEO';
  const fields = { kind };
  if (kind === 'VIDEO') {
    const prevFurthest = Number(existing?.furthestSeconds) || 0;
    const incomingFurthest = Number(payload?.furthestSeconds);
    fields.furthestSeconds = Math.max(prevFurthest, Number.isFinite(incomingFurthest) && incomingFurthest > 0 ? incomingFurthest : 0);
    const incomingDuration = Number(payload?.durationSeconds);
    fields.durationSeconds = Number.isFinite(incomingDuration) && incomingDuration > 0 ? incomingDuration : (Number(existing?.durationSeconds) || 0);
    fields.viewedPages = Array.isArray(existing?.viewedPages) ? existing.viewedPages : [];
    fields.pageCount = Number(existing?.pageCount) || 0;
  } else {
    const prevPages = Array.isArray(existing?.viewedPages) ? existing.viewedPages : [];
    const incomingPages = Array.isArray(payload?.viewedPages) ? payload.viewedPages.map(Number).filter((n) => Number.isInteger(n) && n >= 1) : [];
    fields.viewedPages = [...new Set([...prevPages, ...incomingPages])].sort((a, b) => a - b);
    const incomingPageCount = Number(payload?.pageCount);
    fields.pageCount = Number.isFinite(incomingPageCount) && incomingPageCount > 0 ? incomingPageCount : (Number(existing?.pageCount) || 0);
    fields.furthestSeconds = Number(existing?.furthestSeconds) || 0;
    fields.durationSeconds = Number(existing?.durationSeconds) || 0;
  }
  const nowCompleted = kind === 'VIDEO'
    ? __mockIsVideoProgressComplete(fields.furthestSeconds, fields.durationSeconds)
    : __mockIsPdfProgressComplete(fields.viewedPages, fields.pageCount);
  fields.completedAt = nowCompleted ? (existing?.completedAt || new Date().toLocaleString('vi-VN')) : null;
  return { fields, completedNow: nowCompleted && !wasCompleted };
}
// mirrors POST /api/records/trainingDocuments/:id/track-progress ở routes/records.js.
function __mockTrackDocumentProgress(payload, user, doc) {
  const isPdfDoc = doc.docType === 'DOCUMENT' && /\.pdf$/i.test(doc.fileName || '');
  if (doc.docType !== 'VIDEO' && !isPdfDoc) throw __mockHttpError(400, 'Tài liệu này không thuộc loại được theo dõi tiến độ (chỉ video/PDF)');
  const kind = doc.docType === 'VIDEO' ? 'VIDEO' : 'PDF';
  if (!DB.trainingDocumentProgress) DB.trainingDocumentProgress = [];
  let existing = DB.trainingDocumentProgress.find((p) => p.docId === doc.id && p.username === user.username);
  const { fields, completedNow } = __mockComputeProgressUpdate(existing, Object.assign({}, payload, { kind }));
  if (existing) { Object.assign(existing, fields); } else {
    existing = Object.assign({ id: __mockGenId(), docId: doc.id, username: user.username, name: user.name, dept: user.dept }, fields);
    DB.trainingDocumentProgress.push(existing);
  }
  const updatedRegistrations = [];
  if (completedNow) {
    const relevantClassIds = new Set(DB.trainingClasses.filter((c) => c.mode === 'ONLINE' && Array.isArray(c.documentIds) && c.documentIds.includes(doc.id)).map((c) => c.id));
    if (relevantClassIds.size) {
      DB.trainingRegistrations.filter((r) => r.creator === user.username && r.result !== 'CANCELLED' && relevantClassIds.has(r.classId)).forEach((reg) => {
        const cls = DB.trainingClasses.find((c) => c.id === reg.classId);
        updatedRegistrations.push(__mockMarkDocumentViewed({ documentId: doc.id }, user, reg, cls));
      });
    }
  }
  return { progress: existing, updatedRegistrations };
}

// ===================== recruitmentJobs / recruitmentReferrals =====================
// Đợt 2: Bản Tin Tuyển Dụng — mirrors lib/createValidation.js CREATE_MODULE_CONFIGS.recruitmentJobs
// (contactInfo bắt buộc, dept đối chiếu DB.depts/DB.stores, month/bannerUrl chỉ trim/pass-through).
function __mockValidateRecruitmentJobCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.internalRecruitmentCreate)) throw __mockHttpError(403, 'Bạn không có quyền đăng tin tuyển dụng');
  if (!payload.title || !String(payload.title).trim()) throw __mockHttpError(400, 'Thiếu tên vị trí tuyển dụng');
  if (!payload.description || !String(payload.description).trim()) throw __mockHttpError(400, 'Thiếu mô tả công việc');
  if (!payload.contactInfo || !String(payload.contactInfo).trim()) throw __mockHttpError(400, 'Thiếu thông tin liên hệ');
  payload.title = String(payload.title).trim();
  payload.description = String(payload.description).trim();
  payload.requirements = payload.requirements ? String(payload.requirements).trim() : '';
  payload.location = payload.location ? String(payload.location).trim() : '';
  payload.contactInfo = String(payload.contactInfo).trim();
  payload.slots = Number(payload.slots) > 0 ? Math.floor(Number(payload.slots)) : 0;
  payload.deadline = payload.deadline || '';
  payload.month = payload.month ? String(payload.month).trim() : '';
  // hiringDept (KHÔNG dùng "dept" — field đó bị __mockHandleCreate ép về user.dept, xem
  // lib/createValidation.js validateAndPrepareCreate()).
  const hiringDept = payload.hiringDept ? String(payload.hiringDept).trim() : '';
  if (hiringDept) {
    const validDepts = new Set([...(DB.depts || []), ...(DB.stores || [])]);
    if (!validDepts.has(hiringDept)) throw __mockHttpError(400, `Đơn vị/Siêu thị không hợp lệ: ${hiringDept}`);
  }
  payload.hiringDept = hiringDept;
  payload.bannerUrl = payload.bannerUrl ? String(payload.bannerUrl).trim() : '';
  payload.bannerFileName = payload.bannerFileName ? String(payload.bannerFileName).trim() : '';
  payload.income = payload.income ? String(payload.income).trim().slice(0, 200) : '';
  payload.workTime = payload.workTime ? String(payload.workTime).trim().slice(0, 200) : '';
  payload.pinned = false; payload.pinnedBy = null; payload.pinnedAt = null;
  payload.status = 'OPEN';
  payload.filledBy = null; payload.filledByName = null; payload.filledAt = null;
}
// mirrors editRecruitmentJob() ở lib/recordActions.js — CÙNG khuôn validate như lúc tạo (title/
// description/contactInfo bắt buộc), CỐ Ý KHÔNG đụng status/filledBy/filledByName/filledAt.
function __mockEditRecruitmentJob(payload, user, job) {
  if (!(user.perms?.admin || user.perms?.internalRecruitmentCreate)) throw __mockHttpError(403, 'Bạn không có quyền sửa tin tuyển dụng');
  const EDITABLE = ['title', 'description', 'requirements', 'location', 'contactInfo', 'slots', 'deadline', 'month', 'hiringDept', 'bannerUrl', 'bannerFileName', 'income', 'workTime'];
  for (const f of EDITABLE) if (payload[f] !== undefined) job[f] = payload[f];
  if (!job.title || !String(job.title).trim()) throw __mockHttpError(400, 'Thiếu tên vị trí tuyển dụng');
  if (!job.description || !String(job.description).trim()) throw __mockHttpError(400, 'Thiếu mô tả công việc');
  if (!job.contactInfo || !String(job.contactInfo).trim()) throw __mockHttpError(400, 'Thiếu thông tin liên hệ');
  job.title = String(job.title).trim();
  job.description = String(job.description).trim();
  job.requirements = job.requirements ? String(job.requirements).trim() : '';
  job.location = job.location ? String(job.location).trim() : '';
  job.contactInfo = String(job.contactInfo).trim();
  job.slots = Number(job.slots) > 0 ? Math.floor(Number(job.slots)) : 0;
  job.deadline = job.deadline || '';
  job.month = job.month ? String(job.month).trim() : '';
  const hiringDept = job.hiringDept ? String(job.hiringDept).trim() : '';
  if (hiringDept) {
    const validDepts = new Set([...(DB.depts || []), ...(DB.stores || [])]);
    if (!validDepts.has(hiringDept)) throw __mockHttpError(400, `Đơn vị/Siêu thị không hợp lệ: ${hiringDept}`);
  }
  job.hiringDept = hiringDept;
  job.bannerUrl = job.bannerUrl ? String(job.bannerUrl).trim() : '';
  job.bannerFileName = job.bannerFileName ? String(job.bannerFileName).trim() : '';
  job.income = job.income ? String(job.income).trim().slice(0, 200) : '';
  job.workTime = job.workTime ? String(job.workTime).trim().slice(0, 200) : '';
  return job;
}
// "🔥 Đẩy ưu tiên" (9/2026) — mirrors pinRecruitmentJob()/unpinRecruitmentJob() ở lib/recordActions.js.
function __mockPinJob(user, job) {
  if (!(user.perms?.admin || user.perms?.internalRecruitmentCreate)) throw __mockHttpError(403, 'Bạn không có quyền đẩy ưu tiên tin tuyển dụng');
  if (job.status !== 'OPEN') throw __mockHttpError(409, 'Chỉ đẩy ưu tiên được tin đang tuyển');
  if (job.pinned) throw __mockHttpError(409, 'Tin tuyển dụng này đã được đẩy ưu tiên');
  job.pinned = true; job.pinnedBy = user.username; job.pinnedAt = new Date().toISOString();
  return job;
}
function __mockUnpinJob(user, job) {
  if (!(user.perms?.admin || user.perms?.internalRecruitmentCreate)) throw __mockHttpError(403, 'Bạn không có quyền bỏ đẩy ưu tiên tin tuyển dụng');
  if (!job.pinned) throw __mockHttpError(409, 'Tin tuyển dụng này hiện không được đẩy ưu tiên');
  job.pinned = false; job.pinnedBy = null; job.pinnedAt = null;
  return job;
}
function __mockValidateRecruitmentReferralCreate(payload, user) {
  const jobId = Number(payload.jobId);
  const job = DB.recruitmentJobs.find((j) => j.id === jobId);
  if (!job) throw __mockHttpError(404, 'Không tìm thấy tin tuyển dụng');
  if (job.status !== 'OPEN') throw __mockHttpError(409, 'Tin tuyển dụng này đã đóng, không nhận thêm giới thiệu');
  const candidateName = String(payload.candidateName || '').trim();
  const candidatePhone = String(payload.candidatePhone || '').trim();
  if (!candidateName) throw __mockHttpError(400, 'Thiếu tên ứng viên');
  if (!candidatePhone) throw __mockHttpError(400, 'Thiếu số điện thoại ứng viên');
  if (!payload.cvFileUrl) throw __mockHttpError(400, 'Vui lòng tải lên CV của ứng viên');
  payload.candidateName = candidateName; payload.candidatePhone = candidatePhone;
  payload.jobTitle = job.title; payload.jobId = jobId;
  payload.status = 'NEW'; payload.statusNote = ''; payload.statusBy = null; payload.statusByName = null; payload.statusAt = null;
}
const __MOCK_RECRUITMENT_STATUSES = new Set(['NEW', 'CONTACTED', 'HIRED', 'REJECTED']);
function __mockSetReferralStatus(payload, user, ref) {
  if (!(user.perms?.admin || user.perms?.internalRecruitmentCreate)) throw __mockHttpError(403, 'Bạn không có quyền cập nhật trạng thái ứng viên');
  const status = payload?.status;
  if (!__MOCK_RECRUITMENT_STATUSES.has(status)) throw __mockHttpError(400, 'Trạng thái không hợp lệ');
  ref.status = status; ref.statusNote = (payload?.statusNote || '').trim();
  ref.statusBy = user.username; ref.statusByName = user.name; ref.statusAt = new Date().toLocaleString('vi-VN');
  return ref;
}
function __mockCloseJob(user, job) {
  if (job.creator !== user.username && !user.perms?.admin) throw __mockHttpError(403, 'Chỉ người đăng tin hoặc Quản Trị Viên mới được đóng tin tuyển dụng này');
  if (job.status === 'CLOSED') throw __mockHttpError(409, 'Tin tuyển dụng này đã đóng từ trước');
  job.status = 'CLOSED';
  return job;
}
function __mockConfirmJobFilled(user, job) {
  if (!(user.perms?.admin || user.perms?.internalRecruitmentCreate)) throw __mockHttpError(403, 'Bạn không có quyền xác nhận tin tuyển dụng đã tuyển đủ');
  if (job.status !== 'OPEN') throw __mockHttpError(409, 'Chỉ có thể xác nhận đã tuyển đủ với tin đang tuyển (OPEN)');
  job.status = 'FILLED';
  job.filledBy = user.username; job.filledByName = user.name; job.filledAt = new Date().toLocaleString('vi-VN');
  return job;
}

// ===================== onboardingPaths / onboardingProgress (Đào Tạo Tân Binh) =====================
// mirrors normalizeOnboardingPathFields() ở lib/createValidation.js — dùng CHUNG cho tạo lẫn sửa, cùng
// lý do __mockNormalizeTrainingPlanFields() ở trên.
// LỖI ĐÃ VÁ (10/2026): Giai đoạn 1/2 trước đây chọn CHƯƠNG TRÌNH HỌC bắt buộc (tham chiếu
// trainingCourses, giống hệt careerPaths.stages[].requiredCourseIds) — đã đổi hẳn sang NỘI DUNG NHẬP
// TAY (stage1Criteria/stage2Criteria, cùng khuôn stage3Criteria) để tránh danh mục Chương Trình bị
// "Nhập Kế Hoạch Đào Tạo từ Excel" tự đẩy thêm quá nhiều lựa chọn không liên quan vào ô chọn.
// stage1DocIds/stage2DocIds (tham chiếu DB.trainingDocuments) + linkedClassId (tham chiếu
// DB.trainingClasses) — thêm 10/2026, cùng đợt gán tài liệu đào tạo + link kết quả lớp Tân binh.
// CỐ TÌNH dùng tên field MỚI, KHÁC HẲN stage1DocumentIds/test1Id/... đã bị xoá ở trên, và CỐ TÌNH
// không đụng tới trainingCourses (tránh lặp lại lỗi danh mục Chương Trình bị Excel làm bẩn).
function __mockNormalizeOnboardingPathFields(payload) {
  if (!payload.name || !String(payload.name).trim()) throw __mockHttpError(400, 'Thiếu tên lộ trình đào tạo tân binh');
  payload.name = String(payload.name).trim();
  const toCriteria = (raw, label) => {
    const text = raw ? String(raw).trim().slice(0, 3000) : '';
    if (!text) throw __mockHttpError(400, `Vui lòng nhập nội dung bắt buộc cho ${label}`);
    return text;
  };
  payload.stage1Criteria = toCriteria(payload.stage1Criteria, 'Giai đoạn 1');
  payload.stage2Criteria = toCriteria(payload.stage2Criteria, 'Giai đoạn 2');
  payload.stage3Criteria = payload.stage3Criteria ? String(payload.stage3Criteria).trim().slice(0, 3000) : '';

  const toDocIds = (raw) => {
    const ids = Array.isArray(raw) ? [...new Set(raw.map(Number))].filter(Number.isFinite) : [];
    return ids.filter((id) => DB.trainingDocuments.some((d) => d.id === id));
  };
  payload.stage1DocIds = toDocIds(payload.stage1DocIds);
  payload.stage2DocIds = toDocIds(payload.stage2DocIds);

  const linkedClassId = (payload.linkedClassId === '' || payload.linkedClassId == null) ? null : Number(payload.linkedClassId);
  payload.linkedClassId = (linkedClassId != null && DB.trainingClasses.some((c) => c.id === linkedClassId)) ? linkedClassId : null;

  delete payload.stage1RequiredCourseIds; delete payload.stage2RequiredCourseIds;
  delete payload.stage1DocumentIds; delete payload.test1Id;
  delete payload.stage2DocumentIds; delete payload.test2Id;
}
function __mockValidateOnboardingPathCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền tạo lộ trình đào tạo tân binh');
  __mockNormalizeOnboardingPathFields(payload);
}
function __mockEditOnboardingPath(payload, user, path) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền sửa lộ trình đào tạo tân binh');
  const fields = ['name', 'stage1Criteria', 'stage2Criteria', 'stage3Criteria', 'stage1DocIds', 'stage2DocIds', 'linkedClassId'];
  fields.forEach((f) => { if (payload[f] !== undefined) path[f] = payload[f]; });
  __mockNormalizeOnboardingPathFields(path);
  return path;
}

// mirrors CREATE_MODULE_CONFIGS.onboardingProgress.extraValidate ở lib/createValidation.js — startDate
// bắt buộc phải có trên hồ sơ user, SNAPSHOT vào payload lúc phân công (không đọc sống lại).
function __mockValidateOnboardingProgressCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền phân công lộ trình đào tạo tân binh');
  const employeeUsername = String(payload.employeeUsername || '').trim();
  if (!employeeUsername) throw __mockHttpError(400, 'Thiếu nhân viên cần phân công');
  const employee = DB.users.find((u) => u.username === employeeUsername);
  if (!employee) throw __mockHttpError(404, 'Không tìm thấy tài khoản nhân viên này');
  if (!employee.startDate) {
    throw __mockHttpError(400, `Nhân viên "${employee.name}" chưa có Ngày Vào Làm Việc — vui lòng cập nhật hồ sơ nhân viên này ở Quản Lý Người Dùng trước khi phân công lộ trình đào tạo tân binh`);
  }
  const pathId = Number(payload.pathId);
  const path = Number.isFinite(pathId) ? DB.onboardingPaths.find((p) => p.id === pathId) : null;
  if (!path) throw __mockHttpError(400, 'Lộ trình đào tạo tân binh được chọn không hợp lệ');
  const dup = DB.onboardingProgress.some((p) => p.employeeUsername === employeeUsername && p.pathId === pathId);
  if (dup) throw __mockHttpError(409, `Nhân viên "${employee.name}" đã được phân công lộ trình "${path.name}" từ trước rồi`);
  payload.employeeUsername = employeeUsername;
  payload.employeeName = employee.name;
  payload.pathId = pathId;
  payload.pathName = path.name;
  payload.startDate = employee.startDate;
  payload.stage1Result = null; payload.stage1ConfirmedBy = null; payload.stage1ConfirmedByName = null; payload.stage1ConfirmedAt = null;
  payload.stage2Result = null; payload.stage2ConfirmedBy = null; payload.stage2ConfirmedByName = null; payload.stage2ConfirmedAt = null;
  payload.stage3Evaluation = null; payload.stage3EvaluatedBy = null; payload.stage3EvaluatedByName = null; payload.stage3EvaluatedAt = null; payload.stage3Note = '';
  payload.certificateIssued = false; payload.certificateIssuedAt = null; payload.certificateIssuedBy = null;
}

// mirrors confirmOnboardingStage() ở lib/recordActions.js (Đợt 8) — Nhân Sự xác nhận Giai đoạn 1/2.
// LỖI ĐÃ VÁ (10/2026): trước đây còn bắt buộc nhân viên đã đạt đủ chương trình bắt buộc qua lớp học CÓ
// gán bài test (tham chiếu stage{1,2}RequiredCourseIds) — đã bỏ hẳn, Giai đoạn 1/2 giờ là nội dung
// nhập tay, Nhân Sự tự theo dõi thực tế rồi xác nhận, không còn đối chiếu gì với trainingClasses/
// trainingRegistrations nữa.
function __mockConfirmOnboardingStage(payload, user, progress) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền xác nhận giai đoạn đào tạo tân binh');
  const stage = Number(payload?.stage);
  if (stage !== 1 && stage !== 2) throw __mockHttpError(400, 'Giai đoạn không hợp lệ (chỉ nhận 1 hoặc 2)');
  const resultField = `stage${stage}Result`;
  if (progress[resultField] === 'CONFIRMED') throw __mockHttpError(409, `Giai đoạn ${stage} đã được xác nhận hoàn thành từ trước rồi`);
  if (stage === 2 && progress.stage1Result !== 'CONFIRMED') throw __mockHttpError(409, 'Cần xác nhận hoàn thành Giai đoạn 1 trước khi xác nhận Giai đoạn 2');
  const path = DB.onboardingPaths.find((p) => p.id === progress.pathId);
  if (!path) throw __mockHttpError(404, 'Không tìm thấy lộ trình đào tạo tân binh của hồ sơ này (có thể đã bị xoá)');
  progress[resultField] = 'CONFIRMED';
  progress[`stage${stage}ConfirmedBy`] = user.username;
  progress[`stage${stage}ConfirmedByName`] = user.name;
  progress[`stage${stage}ConfirmedAt`] = new Date().toLocaleString('vi-VN');
  return progress;
}

// mirrors canEvaluateOnboardingStage3()/evaluateOnboardingStage3() ở lib/recordActions.js — mirror ĐÚNG
// idiom uniformStoreManage/item.dept, cùng tinh thần __mockCanManageTrainingClass() ở trên.
function __mockCanEvaluateOnboardingStage3(user, traineeUser) {
  if (user?.perms?.admin) return true;
  return !!(user?.perms?.onboardingEvaluate && traineeUser && traineeUser.dept === user.dept);
}
function __mockEvaluateOnboardingStage3(payload, user, progress) {
  const traineeUser = DB.users.find((u) => u.username === progress.employeeUsername);
  if (!__mockCanEvaluateOnboardingStage3(user, traineeUser)) {
    throw __mockHttpError(403, 'Bạn không có quyền đánh giá Giai đoạn 3 cho nhân viên này (khác phòng ban/siêu thị hoặc không có quyền)');
  }
  if (progress.stage1Result !== 'CONFIRMED' || progress.stage2Result !== 'CONFIRMED') {
    throw __mockHttpError(409, 'Nhân viên cần được xác nhận hoàn thành cả Giai đoạn 1 và Giai đoạn 2 trước khi đánh giá Giai đoạn 3');
  }
  if (progress.stage3Evaluation != null) throw __mockHttpError(409, 'Giai đoạn 3 của nhân viên này đã được đánh giá rồi');
  const evaluation = payload?.evaluation === 'PASSED' || payload?.evaluation === 'FAILED' ? payload.evaluation : null;
  if (!evaluation) throw __mockHttpError(400, 'Kết quả đánh giá không hợp lệ (chỉ nhận Đạt/Không đạt)');
  progress.stage3Evaluation = evaluation;
  progress.stage3EvaluatedBy = user.username;
  progress.stage3EvaluatedByName = user.name;
  progress.stage3EvaluatedAt = new Date().toLocaleString('vi-VN');
  progress.stage3Note = (payload?.note || '').trim().slice(0, 3000);
  return progress;
}

// mirrors issueOnboardingCertificate() ở lib/recordActions.js.
function __mockIssueOnboardingCertificate(user, progress) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền cấp chứng chỉ hoàn thành đào tạo tân binh');
  if (progress.stage1Result !== 'CONFIRMED' || progress.stage2Result !== 'CONFIRMED' || progress.stage3Evaluation !== 'PASSED') {
    throw __mockHttpError(409, 'Nhân viên chưa hoàn thành cả 3 giai đoạn — chưa thể cấp chứng chỉ hoàn thành');
  }
  if (progress.certificateIssued) throw __mockHttpError(409, 'Chứng chỉ hoàn thành đã được cấp trước đó rồi');
  progress.certificateIssued = true;
  progress.certificateIssuedAt = new Date().toLocaleString('vi-VN');
  progress.certificateIssuedBy = user.username;
  return progress;
}

// ===================== careerPaths / careerPathConfirmations (Đợt 7: Lộ Trình Thăng Tiến) =====================
// mirrors CREATE_MODULE_CONFIGS.careerPaths.extraValidate ở lib/createValidation.js — stages[] bắt buộc,
// mỗi cấp bậc có name + requiredCourseIds (Number, đối chiếu DB.trainingCourses có thật).
function __mockValidateCareerPathCreate(payload, user) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền tạo lộ trình thăng tiến');
  if (!payload.name || !String(payload.name).trim()) throw __mockHttpError(400, 'Thiếu tên lộ trình thăng tiến');
  payload.name = String(payload.name).trim();
  const rawStages = Array.isArray(payload.stages) ? payload.stages : [];
  if (!rawStages.length) throw __mockHttpError(400, 'Vui lòng thêm ít nhất 1 cấp bậc cho lộ trình thăng tiến');
  payload.stages = rawStages.map((s, i) => {
    const name = String(s?.name || '').trim();
    if (!name) throw __mockHttpError(400, `Cấp bậc thứ ${i + 1} thiếu tên`);
    const requiredCourseIds = Array.isArray(s?.requiredCourseIds)
      ? [...new Set(s.requiredCourseIds.map(Number))].filter(Number.isFinite) : [];
    if (!requiredCourseIds.length) throw __mockHttpError(400, `Cấp bậc "${name}" cần chọn ít nhất 1 chương trình bắt buộc`);
    const invalid = requiredCourseIds.filter((id) => !DB.trainingCourses.some((c) => c.id === id));
    if (invalid.length) throw __mockHttpError(400, `Cấp bậc "${name}" có chương trình được chọn không hợp lệ`);
    return { name, requiredCourseIds };
  });
  delete payload.requiredClassIds;
}

// mirrors editCareerPath() ở lib/recordActions.js — CÙNG validate/normalize như lúc tạo (stages[] mỗi
// cấp cần name + ít nhất 1 requiredCourseIds hợp lệ), chỉ khác creator/dept không bị đụng tới.
//
// LỖI ĐÃ VÁ (re-audit lần 6, mức Trung bình — mirror đúng bản vá editCareerPath() thật): chặn sửa
// requiredCourseIds/xoá-dời-chỗ các cấp bậc đã có DB.careerPathConfirmations (xem giải thích đầy đủ ở
// editCareerPath(), lib/recordActions.js) — chỉ cho sửa TÊN các cấp đã xác nhận hoặc thêm cấp mới ở sau.
function __mockEditCareerPath(payload, user, path) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền sửa lộ trình thăng tiến');
  if (payload.stages !== undefined) {
    const confirmationsForPath = (DB.careerPathConfirmations || []).filter((c) => c.pathId === path.id);
    if (confirmationsForPath.length) {
      const maxConfirmedIndex = Math.max(...confirmationsForPath.map((c) => Number(c.stageIndex) || 0));
      const oldStages = Array.isArray(path.stages) ? path.stages : [];
      const newStages = Array.isArray(payload.stages) ? payload.stages : [];
      if (newStages.length < maxConfirmedIndex + 1) {
        throw __mockHttpError(409, `Không thể xoá/dời chỗ Cấp ${maxConfirmedIndex + 1} vì đã có nhân viên được xác nhận hoàn thành cấp này. Chỉ có thể thêm cấp mới ở phía sau.`);
      }
      const courseIdsOf = (s) => Array.isArray(s?.requiredCourseIds)
        ? [...new Set(s.requiredCourseIds.map(Number))].filter(Number.isFinite).sort((a, b) => a - b) : [];
      for (let i = 0; i <= maxConfirmedIndex; i++) {
        if (JSON.stringify(courseIdsOf(oldStages[i])) !== JSON.stringify(courseIdsOf(newStages[i]))) {
          throw __mockHttpError(409, `Cấp ${i + 1} đã có nhân viên được xác nhận hoàn thành — không thể đổi chương trình bắt buộc của cấp này (chỉ có thể thêm cấp mới ở phía sau).`);
        }
      }
    }
  }
  if (payload.name !== undefined) path.name = payload.name;
  if (payload.stages !== undefined) path.stages = payload.stages;
  if (!path.name || !String(path.name).trim()) throw __mockHttpError(400, 'Thiếu tên lộ trình thăng tiến');
  path.name = String(path.name).trim();
  const rawStages = Array.isArray(path.stages) ? path.stages : [];
  if (!rawStages.length) throw __mockHttpError(400, 'Vui lòng thêm ít nhất 1 cấp bậc cho lộ trình thăng tiến');
  path.stages = rawStages.map((s, i) => {
    const name = String(s?.name || '').trim();
    if (!name) throw __mockHttpError(400, `Cấp bậc thứ ${i + 1} thiếu tên`);
    const requiredCourseIds = Array.isArray(s?.requiredCourseIds)
      ? [...new Set(s.requiredCourseIds.map(Number))].filter(Number.isFinite) : [];
    if (!requiredCourseIds.length) throw __mockHttpError(400, `Cấp bậc "${name}" cần chọn ít nhất 1 chương trình bắt buộc`);
    const invalid = requiredCourseIds.filter((id) => !DB.trainingCourses.some((c) => c.id === id));
    if (invalid.length) throw __mockHttpError(400, `Cấp bậc "${name}" có chương trình được chọn không hợp lệ`);
    return { name, requiredCourseIds };
  });
  return path;
}

// mirrors confirmCareerPathForEmployee() ở lib/recordActions.js — gác tuần tự (cấp N chỉ xác nhận được
// khi cấp N-1 đã xác nhận) + chặn xác nhận trùng (pathId+username+stageIndex) + đối chiếu PASSED theo
// courseId (không phải classId phẳng như trước Đợt 7).
function __mockConfirmCareerPath(payload, user, path) {
  if (!(user.perms?.admin || user.perms?.trainingManage)) throw __mockHttpError(403, 'Bạn không có quyền xác nhận lộ trình thăng tiến');
  const targetUsername = (payload?.username || '').trim();
  if (!targetUsername) throw __mockHttpError(400, 'Thiếu người cần xác nhận');
  const targetUser = DB.users.find((u) => u.username === targetUsername);
  if (!targetUser) throw __mockHttpError(404, 'Không tìm thấy nhân viên này');

  const stages = Array.isArray(path.stages) ? path.stages : [];
  const stageIndex = Number(payload?.stageIndex);
  if (!Number.isInteger(stageIndex) || stageIndex < 0 || stageIndex >= stages.length) {
    throw __mockHttpError(400, 'Cấp bậc cần xác nhận không hợp lệ');
  }
  const stage = stages[stageIndex];

  const myConfirmations = DB.careerPathConfirmations.filter((c) => c.pathId === path.id && c.username === targetUsername);
  if (myConfirmations.some((c) => c.stageIndex === stageIndex)) {
    throw __mockHttpError(409, `Nhân viên này đã được xác nhận hoàn thành Cấp ${stageIndex + 1} của lộ trình này rồi`);
  }
  if (stageIndex > 0 && !myConfirmations.some((c) => c.stageIndex === stageIndex - 1)) {
    throw __mockHttpError(409, `Nhân viên chưa được xác nhận hoàn thành Cấp ${stageIndex} trước đó`);
  }

  // Đợt 8 — chỉ tính Đạt khi lớp CÓ gán bài test (c.testId != null, mirror confirmCareerPathForEmployee()).
  const requiredCourseIds = Array.isArray(stage.requiredCourseIds) ? stage.requiredCourseIds : [];
  const missing = requiredCourseIds.filter((courseId) => !DB.trainingRegistrations.some((r) =>
    r.creator === targetUsername && r.result === 'PASSED' &&
    DB.trainingClasses.some((c) => c.id === r.classId && c.courseId === courseId && c.testId != null)));
  if (missing.length) {
    throw __mockHttpError(409, `Nhân viên chưa đạt yêu cầu ở ${missing.length} chương trình bắt buộc của Cấp ${stageIndex + 1} — chưa thể xác nhận`);
  }

  return {
    pathId: path.id, pathName: path.name, stageIndex, stageName: stage.name,
    username: targetUsername, name: targetUser.name, dept: targetUser.dept,
    confirmedBy: user.username, confirmedByName: user.name, confirmedAt: new Date().toLocaleString('vi-VN')
  };
}

// ===================== POST /api/create/:module dispatcher =====================
async function __mockHandleCreate(moduleKey, payload, user) {
  const dept = user.dept;
  if (!dept) throw __mockHttpError(400, 'Thiếu phòng ban');
  let creatorField, creatorNameField;
  if (moduleKey === 'internalPosts') { __mockValidateInternalPostCreate(payload, user); creatorField = 'author'; creatorNameField = 'authorName'; }
  else if (moduleKey === 'trainingClasses') { __mockValidateTrainingClassCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'trainingCourses') { __mockValidateTrainingCourseCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'trainingPlans') { __mockValidateTrainingPlanCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'careerPaths') { __mockValidateCareerPathCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'onboardingPaths') { __mockValidateOnboardingPathCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'onboardingProgress') { __mockValidateOnboardingProgressCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'trainingDocuments') { __mockValidateTrainingDocumentCreate(payload, user); creatorField = 'uploaderUsername'; creatorNameField = 'uploaderName'; }
  else if (moduleKey === 'trainingTests') { __mockValidateTrainingTestCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'trainingRegistrations') { __mockValidateTrainingRegistrationCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'recruitmentJobs') { __mockValidateRecruitmentJobCreate(payload, user); creatorField = 'creator'; creatorNameField = 'creatorName'; }
  else if (moduleKey === 'recruitmentReferrals') { __mockValidateRecruitmentReferralCreate(payload, user); creatorField = 'referrerUsername'; creatorNameField = 'referrerName'; }
  else throw __mockHttpError(400, `Module không hợp lệ: ${moduleKey}`);
  const record = Object.assign({}, payload, { id: __mockGenId(), dept });
  record[creatorField] = user.username;
  if (creatorNameField) record[creatorNameField] = user.name;
  return record;
}

// ===================== POST /api/records/:module/:id/:action dispatcher =====================
async function __mockHandleRecordAction(moduleKey, idStr, action, payload, user) {
  if (moduleKey === 'internalPosts') {
    const id = Number(idStr);
    const post = DB.internalPosts.find((p) => p.id === id);
    if (!post) throw __mockHttpError(404, 'Không tìm thấy bài đăng');
    if (!__mockCanViewInternalPost(user, post)) throw __mockHttpError(403, 'Bạn không có quyền xem bài viết này');
    const clone = JSON.parse(JSON.stringify(post));
    if (action === 'like') return __mockToggleLike(user, clone);
    if (action === 'comment') return __mockAddComment(payload, user, clone);
    let m = action.match(/^comment\/(\d+)\/dismiss-flag$/);
    if (m) return __mockDismissFlag(user, clone, Number(m[1]));
    m = action.match(/^comment\/(\d+)\/delete-comment$/);
    if (m) return __mockDeleteComment(user, clone, Number(m[1]));
    if (action === 'approve') return __mockApprovePost(user, clone);
    if (action === 'reject') return __mockRejectPost(payload, user, clone);
    if (action === 'hide') return __mockHideInternalPost(user, clone);
    if (action === 'unhide') return __mockUnhideInternalPost(user, clone);
    if (action === 'request-info') return __mockRequestInternalPostInfo(payload, user, clone);
    if (action === 'edit') return __mockEditInternalPost(payload, user, clone);
    m = action.match(/^comment\/(\d+)\/like$/);
    if (m) return __mockToggleCommentLike(user, clone, Number(m[1]));
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'trainingClasses') {
    const id = Number(idStr);
    const cls = DB.trainingClasses.find((c) => c.id === id);
    if (!cls) throw __mockHttpError(404, 'Không tìm thấy lớp học');
    if (action === 'delete') return { __deleted: true };
    if (action === 'bulk-register') return __mockBulkRegister(payload, user, cls);
    if (action === 'submit-test') return __mockSubmitTest(payload, user, cls);
    // mirrors route .../start-test ở routes/records.js: ghi mốc bắt đầu làm bài lên đúng dòng đăng ký
    // của người đang làm, CHỈ ghi lần đầu (mở lại đề không làm mới mốc).
    if (action === 'start-test') return __mockStartTest(user, cls);
    // Đợt 10 — mirrors POST .../submissions/:submissionId/grade-essay ở routes/records.js: tìm đúng bản
    // ghi nộp bài + đăng ký tương ứng, mutate trực tiếp (giữ nguyên reference trong DB.*, khác kiểu
    // clone-rồi-Object.assign của edit/start-session/end-session ở trên vì recordActions thật cũng mutate
    // trực tiếp record được truyền vào, không tạo bản mới).
    const essayMatch = action.match(/^submissions\/(\d+)\/grade-essay$/);
    if (essayMatch) {
      const sub = DB.trainingTestSubmissions.find((s) => s.id === Number(essayMatch[1]));
      if (!sub) throw __mockHttpError(404, 'Không tìm thấy bài làm này');
      if (sub.classId !== cls.id) throw __mockHttpError(404, 'Bài làm này không thuộc lớp học đang thao tác');
      const test = DB.trainingTests.find((t) => t.id === cls.testId);
      if (!test) throw __mockHttpError(404, 'Không tìm thấy bài test được gán cho lớp học này');
      __mockGradeEssayAnswers(user, sub, test, cls, payload?.essayGrades);
      const reg = DB.trainingRegistrations.find((r) => r.classId === cls.id && r.creator === sub.username && r.result !== 'CANCELLED');
      if (!reg) throw __mockHttpError(404, 'Không tìm thấy đăng ký tương ứng để ghi kết quả cuối cùng');
      reg.result = sub.passed ? 'PASSED' : 'FAILED';
      reg.score = sub.percentage;
      reg.resultNote = `Tự động chấm phần trắc nghiệm + chấm tay phần nghị luận (${sub.score}/${sub.totalPoints} điểm)`;
      reg.resultBy = user.username; reg.resultByName = `${user.name} (đã chấm phần nghị luận)`; reg.resultAt = new Date().toLocaleString('vi-VN');
      return { submission: sub, registration: reg };
    }
    // edit/start-session/end-session (Đợt 3) MUTATE cls — clone trước để khớp đúng ngữ nghĩa
    // withLockedRecordForCollection() thật (chỉ ghi lại khi mutator KHÔNG throw, xem lib/recordStore.js).
    if (action === 'edit') { const clone = JSON.parse(JSON.stringify(cls)); const r = __mockEditTrainingClass(payload, user, clone); Object.assign(cls, r); return cls; }
    if (action === 'start-session') { const clone = JSON.parse(JSON.stringify(cls)); const r = __mockStartOfflineTrainingClass(user, clone); Object.assign(cls, r); return cls; }
    if (action === 'end-session') { const clone = JSON.parse(JSON.stringify(cls)); const r = __mockEndOfflineTrainingClass(user, clone); Object.assign(cls, r); return cls; }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'trainingDocuments') {
    const id = Number(idStr);
    const doc = DB.trainingDocuments.find((d) => d.id === id);
    if (!doc) throw __mockHttpError(404, 'Không tìm thấy tài liệu');
    if (action === 'track-progress') return __mockTrackDocumentProgress(payload, user, doc);
    // 'delete' — GỘP vào đây từ 1 khối `if (moduleKey === 'trainingDocuments')` TRÙNG TÊN nằm phía dưới
    // xa (phát hiện khi thêm 'edit' — tự chết vì khối NÀY (chạy trước) luôn throw cho mọi action khác
    // 'track-progress', không bao giờ chạm tới khối kia — deleteTrainingDocument() qua mock này trước đó
    // luôn 400, không liên quan gì tới đợt "thêm nút Sửa" này nhưng sửa liền vì đụng đúng chỗ).
    if (action === 'delete') return { __deleted: true };
    // 'edit' — 10/2026, thêm nút "✏️ Sửa" cho Kho Tài Liệu (CHỈ metadata, xem __mockEditTrainingDocument()).
    if (action === 'edit') {
      const clone = JSON.parse(JSON.stringify(doc));
      const r = __mockEditTrainingDocument(payload, user, clone);
      Object.assign(doc, r);
      return doc;
    }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'trainingRegistrations') {
    const id = Number(idStr);
    const reg = DB.trainingRegistrations.find((r) => r.id === id);
    if (!reg) throw __mockHttpError(404, 'Không tìm thấy đăng ký');
    const clone = JSON.parse(JSON.stringify(reg));
    if (action === 'set-result') {
      const cls = DB.trainingClasses.find((c) => c.id === reg.classId);
      if (!cls) throw __mockHttpError(404, 'Không tìm thấy lớp học của đăng ký này');
      return __mockSetResult(payload, user, clone, cls);
    }
    if (action === 'cancel') return __mockCancelReg(payload, user, clone);
    if (action === 'approve-cancel') return __mockApproveCancelReg(user, clone);
    if (action === 'reject-cancel') return __mockRejectCancelReg(user, clone);
    if (action === 'mark-document-viewed') {
      const cls = DB.trainingClasses.find((c) => c.id === reg.classId);
      return __mockMarkDocumentViewed(payload, user, clone, cls);
    }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'trainingTests') {
    if (action === 'delete') return { __deleted: true };
    if (action === 'edit') {
      const id = Number(idStr);
      const test = DB.trainingTests.find((t) => t.id === id);
      if (!test) throw __mockHttpError(404, 'Không tìm thấy bài test');
      const clone = JSON.parse(JSON.stringify(test));
      const r = __mockEditTrainingTest(payload, user, clone);
      Object.assign(test, r);
      return test;
    }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'trainingCourses') {
    if (action === 'delete') return { __deleted: true };
    if (action === 'edit') {
      const id = Number(idStr);
      const course = DB.trainingCourses.find((c) => c.id === id);
      if (!course) throw __mockHttpError(404, 'Không tìm thấy chương trình đào tạo');
      const clone = JSON.parse(JSON.stringify(course));
      const r = __mockEditTrainingCourse(payload, user, clone);
      Object.assign(course, r);
      return course;
    }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'trainingPlans') {
    if (action === 'delete') return { __deleted: true };
    if (action === 'edit') {
      const id = Number(idStr);
      const plan = DB.trainingPlans.find((p) => p.id === id);
      if (!plan) throw __mockHttpError(404, 'Không tìm thấy kế hoạch đào tạo');
      const clone = JSON.parse(JSON.stringify(plan));
      const r = __mockEditTrainingPlan(payload, user, clone);
      Object.assign(plan, r);
      return plan;
    }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'careerPaths') {
    if (action === 'delete') return { __deleted: true };
    if (action === 'edit') {
      const id = Number(idStr);
      const path = DB.careerPaths.find((p) => p.id === id);
      if (!path) throw __mockHttpError(404, 'Không tìm thấy lộ trình thăng tiến');
      const clone = JSON.parse(JSON.stringify(path));
      const r = __mockEditCareerPath(payload, user, clone);
      Object.assign(path, r);
      return path;
    }
    if (action === 'confirm') {
      const id = Number(idStr);
      const path = DB.careerPaths.find((p) => p.id === id);
      if (!path) throw __mockHttpError(404, 'Không tìm thấy lộ trình thăng tiến');
      // KHÔNG tự push vào DB.careerPathConfirmations ở đây — mirrors mọi __mock* action khác (never
      // mutates DB.* thay cho phía client): thực tế route POST /careerPaths/:id/confirm THẬT chỉ trả về
      // bản ghi xác nhận vừa insert, CLIENT (confirmCareerPathAction() ở index.html) mới là nơi
      // unshift vào DB.careerPathConfirmations. Vẫn cần đọc DB.careerPathConfirmations HIỆN CÓ ở
      // __mockConfirmCareerPath() để check trùng/gác tuần tự — coi mảng này như "trạng thái server" dùng
      // chung, do caller (client thật hoặc test) tự cập nhật sau mỗi lần confirm thành công.
      const draft = __mockConfirmCareerPath(payload, user, path);
      const confirmation = Object.assign({}, draft, { id: __mockGenId() });
      return { item: path, confirmation };
    }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'onboardingPaths') {
    if (action === 'delete') return { __deleted: true };
    if (action === 'edit') {
      const id = Number(idStr);
      const path = DB.onboardingPaths.find((p) => p.id === id);
      if (!path) throw __mockHttpError(404, 'Không tìm thấy lộ trình đào tạo tân binh');
      const clone = JSON.parse(JSON.stringify(path));
      const r = __mockEditOnboardingPath(payload, user, clone);
      Object.assign(path, r);
      return path;
    }
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'onboardingProgress') {
    const id = Number(idStr);
    const progress = DB.onboardingProgress.find((p) => p.id === id);
    if (!progress) throw __mockHttpError(404, 'Không tìm thấy hồ sơ đào tạo tân binh');
    if (action === 'delete') return { __deleted: true };
    const clone = JSON.parse(JSON.stringify(progress));
    let r;
    if (action === 'confirm-stage') r = __mockConfirmOnboardingStage(payload, user, clone);
    else if (action === 'evaluate-stage3') r = __mockEvaluateOnboardingStage3(payload, user, clone);
    else if (action === 'issue-certificate') r = __mockIssueOnboardingCertificate(user, clone);
    else throw __mockHttpError(400, 'Hành động không hợp lệ');
    Object.assign(progress, r);
    return progress;
  }
  if (moduleKey === 'recruitmentJobs') {
    const id = Number(idStr);
    const job = DB.recruitmentJobs.find((j) => j.id === id);
    if (!job) throw __mockHttpError(404, 'Không tìm thấy tin tuyển dụng');
    const clone = JSON.parse(JSON.stringify(job));
    if (action === 'close') return __mockCloseJob(user, clone);
    if (action === 'confirm-filled') return __mockConfirmJobFilled(user, clone);
    if (action === 'pin') return __mockPinJob(user, clone);
    if (action === 'unpin') return __mockUnpinJob(user, clone);
    if (action === 'edit') { const r = __mockEditRecruitmentJob(payload, user, clone); Object.assign(job, r); return job; }
    if (action === 'delete') return { __deleted: true };
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  if (moduleKey === 'recruitmentReferrals') {
    const id = Number(idStr);
    const ref = DB.recruitmentReferrals.find((r) => r.id === id);
    if (!ref) throw __mockHttpError(404, 'Không tìm thấy hồ sơ');
    const clone = JSON.parse(JSON.stringify(ref));
    if (action === 'set-status') return __mockSetReferralStatus(payload, user, clone);
    throw __mockHttpError(400, 'Hành động không hợp lệ');
  }
  throw __mockHttpError(400, `Module không hợp lệ: ${moduleKey}`);
}

// ===================== window.fetch stub =====================
window.__xlsxExports = [];
window.__rosterParsePreset = [];
window.__planImportParsePreset = [];
window.__testQuestionsParsePreset = [];

// Fetch THẬT (trước khi bị ghi đè bên dưới) — dùng cho các tải tài nguyên TĨNH (VD PDF.js
// pdfjsLib.getDocument() fetch thẳng /uploads/<tên-file>.pdf để vẽ trang) mà bản mock KHÔNG thay thế nổi:
// mock chỉ trả object giả {ok,status,json,blob} (không có .arrayBuffer()/.body/.headers thật) — PDF.js
// cần response Fetch THẬT (đọc stream nhị phân), không phải "server logic re-implementation" như các
// route /api/* — xem __mockRealFetch() bên dưới.
const __mockRealFetch = window.fetch.bind(window);

window.fetch = async function (url, opts) {
  opts = opts || {};
  try {
    const method = (opts.method || 'GET').toUpperCase();
    // Bất kỳ URL nào KHÔNG bắt đầu bằng "/api/" là tải tài nguyên tĩnh (file /uploads/, /vendor/...) —
    // đi thẳng fetch THẬT tới static server của harness, không qua bất kỳ mock nào bên dưới.
    if (typeof url === 'string' && !url.startsWith('/api/')) return __mockRealFetch(url, opts);
    const u = typeof url === 'string' ? url : String(url && url.url || url);

    if (u.startsWith('/api/create/') && method === 'POST') {
      const moduleKey = u.slice('/api/create/'.length).split('?')[0];
      const payload = JSON.parse(opts.body || '{}');
      const record = await __mockHandleCreate(moduleKey, payload, currentUser);
      return __mockOkRes({ ok: true, item: record });
    }

    const recMatch = u.match(/^\/api\/records\/([^/]+)\/([^/]+)\/(.+)$/);
    if (recMatch && method === 'POST') {
      const [, moduleKey, idStr, action] = recMatch;
      const payload = opts.body ? JSON.parse(opts.body) : {};
      const result = await __mockHandleRecordAction(moduleKey, idStr, action, payload, currentUser);
      if (result && (result.added || result.skipped)) return __mockOkRes(result);
      if (result && result.registration) return __mockOkRes(result);
      if (result && result.confirmation) return __mockOkRes(Object.assign({ ok: true }, result));
      if (result && result.progress) return __mockOkRes(Object.assign({ ok: true }, result));
      if (result && result.__deleted) return __mockOkRes({ ok: true });
      return __mockOkRes({ ok: true, item: result });
    }

    // '/api/upload?module=internalVideo' — "làn video" riêng (routes/upload.js, 9/2026), cùng xử lý mock.
    if ((u === '/api/upload' || u.startsWith('/api/upload?')) && method === 'POST') {
      const file = opts.body && typeof opts.body.get === 'function' ? opts.body.get('file') : null;
      const name = file ? file.name : 'file.bin';
      const type = file ? file.type : 'application/octet-stream';
      // Khuôn URL phải khớp routes/upload.js ("/uploads/<tên-phẳng>", chỉ [A-Za-z0-9._-]) — server nay
      // từ chối fileUrl lệch khuôn ở mọi đường ghi (xem assertUploadedFileUrl() ở lib/createValidation.js).
      const safeName = String(name).replace(/[^A-Za-z0-9._-]/g, '_');
      // Ghi lại moduleKey ("module" field của FormData) — test nào cần xác nhận uploadFileToServer() gửi
      // đúng moduleKey (VD BUG THẬT đã vá 10/2026: #internalFile Nhịp Sống HCRC/Góc Chia Sẻ tự chọn
      // 'internalImage' cho ảnh, 'internal' cho văn bản) đọc lại qua window.__uploadModuleKeys.
      const moduleKey = opts.body && typeof opts.body.get === 'function' ? opts.body.get('module') : null;
      window.__uploadModuleKeys = window.__uploadModuleKeys || [];
      window.__uploadModuleKeys.push(moduleKey);
      window.__uploadUrls = window.__uploadUrls || [];
      window.__uploadUrls.push(u);
      return __mockOkRes({ fileUrl: `/uploads/${Date.now()}-${__mockGenId()}-mock-${safeName}`, fileName: name, fileType: type });
    }

    if (u === '/api/training/parse-roster' && method === 'POST') {
      return __mockOkRes({ fileName: 'roster.xlsx', items: window.__rosterParsePreset || [] });
    }

    if (u === '/api/training/parse-plan-import' && method === 'POST') {
      return __mockOkRes({ fileName: 'ke-hoach.xlsx', items: window.__planImportParsePreset || [] });
    }

    if (u === '/api/training/parse-test-questions' && method === 'POST') {
      return __mockOkRes({ fileName: 'cau-hoi.xlsx', items: window.__testQuestionsParsePreset || [] });
    }

    if (u === '/api/admin/export-xlsx' && method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      window.__xlsxExports.push(body);
      return { ok: true, status: 200, blob: async () => new Blob(['mock-xlsx'], { type: 'application/octet-stream' }) };
    }

    if (u.startsWith('/api/hr-pin/')) return __mockOkRes({ ok: true, exempt: true, hasPin: false, open: true, idleMinutes: 10 }); // mã PIN cá nhân (v33.78): như người được miễn
    // Anything else (session keep-alive /api/auth/me, /api/log, email notify...) — harmless no-op.
    return __mockOkRes({});
  } catch (e) {
    if (e && e.__http) return __mockErrRes(e.status, e.message);
    console.error('mock fetch error for', url, e);
    return __mockErrRes(500, String((e && e.message) || e));
  }
};

// ===================== window.confirm / alert / prompt stubs =====================
window.__alerts = [];
window.alert = function (msg) { window.__alerts.push(msg); };
window.confirm = function () { return true; };
window.__promptQueue = [];
window.prompt = function (msg, def) {
  return window.__promptQueue.length ? window.__promptQueue.shift() : (def !== undefined ? def : '');
};

// Drive the custom showConfirmModal()/_pendingConfirmAction flow (used by approve/reject Internal
// Post etc.) the same way a real click on the modal's "Đồng Ý" button would (runConfirmedAction()),
// but awaitable so tests can be deterministic instead of racing a real click + async handler.
window.__runPendingConfirm = async function () {
  if (typeof _pendingConfirmAction === 'function') {
    const fn = _pendingConfirmAction;
    _pendingConfirmAction = null;
    const modal = document.getElementById('genericConfirmModal');
    if (modal) modal.classList.add('hidden');
    await fn();
  }
};
