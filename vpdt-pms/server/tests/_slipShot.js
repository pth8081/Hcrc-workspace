// Chụp phiếu đúng như bản in: dựng lại cửa sổ in của printViewModalContent() (chỉ có app.css, không có Tailwind) rồi lưu PNG + PDF vào SHOT_DIR.
'use strict';
module.exports = async (page, port, name) => {
  const html = await page.evaluate(() => standaloneHtmlRestoreStyles(document.getElementById('viewModalContent').innerHTML)), ctx = await page.context().browser().newContext({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 }), p = await ctx.newPage();
  await p.route('**/slip-print', r => r.fulfill({ contentType: 'text/html', body: `<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><body style="background:#fff;margin:0">${html}</body>` }));
  await p.goto(`http://127.0.0.1:${port}/slip-print`); await p.emulateMedia({ media: 'print' }); const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (process.env.SHOT_DIR) { await p.addStyleTag({ content: 'body{padding:24px!important}' }); await (await p.$('body')).screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }); await p.addStyleTag({ content: 'body{padding:0!important}' }); await p.pdf({ path: `${process.env.SHOT_DIR}/${name}.pdf`, format: 'A4', printBackground: true }); }
  const pdf = (await p.pdf({ format: 'A4' })).toString('latin1'), pages = (pdf.match(/\/Type\s*\/Page\b(?!s)/g) || []).length;
  const text = await p.evaluate(() => document.body.innerText); await ctx.close(); return { over, text, pages };
};
