// lib/recruitPage.js — Trả trang ứng tuyển công khai (v33.52). Ghi sẵn tên form và ảnh vào thẻ og: để gửi link qua Zalo, Facebook hiện đúng chiến dịch.
'use strict';
const fs = require('fs'), path = require('path'), { rateLimit } = require('express-rate-limit');
const { version } = require('../package.json'), store = require('./recruitStore'), R = require('./recruit'), { publicBase } = require('./recruitMail');
const file = path.join(__dirname, '..', 'public', 'ung-tuyen.html'); let cache = '';
const esc = (s) => String(s || '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const limiter = rateLimit({ windowMs: 60e3, limit: 240, standardHeaders: true, legacyHeaders: false, message: 'Vui lòng thử lại sau ít phút.' });
module.exports = [limiter, async (req, res) => {
  const slug = req.params.slug; let f = null; if (!cache || process.env.NODE_ENV !== 'production') cache = fs.readFileSync(file, 'utf8');
  if (!R.RESERVED_SLUG.has(slug)) { try { f = await store.getByCode('form', slug.slice(0, 80)); if (f?.status === 'DRAFT') f = null; } catch { /* trang tự báo lỗi khi tải form */ } }
  const title = f?.title ? `${f.title} | Tuyển dụng BRGMart` : 'Tuyển dụng BRGMart', base = publicBase(req);
  const image = f?.heroUrl ? `${base}/api/public/recruit/form/${encodeURIComponent(slug)}/hero` : `${base}/brgmart-logo.png`;
  res.setHeader('Cache-Control', 'no-cache'); res.type('html').send(cache.replace(/\{\{V\}\}/g, version).replace('{{TITLE}}', () => esc(title)).replace('{{OG}}', () => `<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(f?.intro || 'Ứng tuyển vào BRGMart')}"><meta property="og:image" content="${esc(image)}">`));
}];
