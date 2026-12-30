import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { createReadStream, statSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';

const root = resolve('docs');
const types = {
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.json': 'application/json;charset=utf-8',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain;charset=utf-8',
  '.md': 'text/plain;charset=utf-8',
};

const server = createServer((req, res) => {
  try {
    const rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    const path = resolve(root, rel || 'index.html');
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const st = statSync(path);
    if (!st.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store' });
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});

await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const executablePath = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean).find(p => existsSync(p));

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
});

try {
  // 1. Capture a clean studio render of the real 3D brain (soft-color + gently exploded so every parcel shines!)
  const page = await browser.newPage({ viewport: { width: 960, height: 960 }, deviceScaleFactor: 2 });
  await page.route('**/api/visits', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":false}' }));
  await page.goto(url);
  await page.waitForFunction(() => document.body.dataset.ready === 'true', {}, { timeout: 60000 });
  await page.evaluate(() => {
    const sc = window.brainDebug.scene;
    sc.setOptions({ colorStyle: 'soft' });
    sc.setExplode(0.28, { animate: false });
    sc.resetView();
    // Hide all HUD chrome cleanly for a pure studio brain shot
    for (const sel of ['.topbar', '.spatial-dock-stack', '#orientationGizmo', '#floatingCard', '#visitBadge', '#reopenCardChip']) {
      document.querySelectorAll(sel).forEach(el => { el.style.display = 'none'; });
    }
  });
  await page.waitForTimeout(250);
  const brainDataUrl = await page.evaluate(() => window.brainDebug.scene.screenshot());

  // 2. Compose crisp 1200x630 Open Graph / social card
  const cardPage = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  const icon = readFileSync(resolve('public/icons/icon-192.png')).toString('base64');
  const cardHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      width: 1200px;
      height: 630px;
      overflow: hidden;
      background: radial-gradient(circle at 74% 52%, #fff 0%, #f7f5ee 48%, #f2efe5 100%);
      font-family: -apple-system, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
      color: #1c2430;
      display: grid;
      grid-template-columns: 640px 560px;
      align-items: center;
    }
    .left {
      padding: 56px 24px 56px 68px;
      display: flex;
      flex-direction: column;
      gap: 22px;
    }
    .brand {
      display: inline-flex;
      align-items: center;
      gap: 14px;
      color: #2454b0;
    }
    .brand-icon {
      width: 68px;
      height: 68px;
      filter: drop-shadow(0 4px 8px rgba(36, 84, 176, 0.16));
    }
    .brand-name {
      font: 700 38px "Segoe UI", sans-serif;
      letter-spacing: -0.03em;
    }
    h1 {
      font-size: 46px;
      line-height: 1.25;
      font-weight: 800;
      letter-spacing: -0.025em;
    }
    .sub {
      font-size: 21px;
      line-height: 1.65;
      color: #4b5563;
    }
    .tags {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 4px;
    }
    .tag {
      padding: 7px 14px;
      border-radius: 999px;
      background: #fff;
      border: 1px solid rgba(36, 84, 176, 0.14);
      font-size: 15px;
      font-weight: 600;
    }
    .url {
      font-size: 18px;
      font-weight: 600;
      color: #2454b0;
      letter-spacing: 0.01em;
      margin-top: 6px;
    }
    .right {
      display: grid;
      place-items: center;
      padding-right: 22px;
    }
    .brain-wrap {
      width: 520px;
      height: 520px;
      border-radius: 36px;
      overflow: hidden;
      background: #f0f2f2;
      border: 1px solid #fff;
      box-shadow: 0 24px 60px -20px rgba(18, 46, 49, 0.22);
      display: grid;
      place-items: center;
    }
    .brain-wrap img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  </style></head><body>
    <div class="left">
      <div class="brand">
        <img class="brand-icon" src="data:image/png;base64,${icon}" alt="">
        <span class="brand-name">CereLocus</span>
      </div>
      <h1>在线三维脑图谱<br>与多模态工作台</h1>
      <p class="sub">输入 MNI152 坐标，跨图谱定位脑区。<br>对照脑网络、白质纤维束与文献功能热图。</p>
      <div class="tags">
        <span class="tag">AAL3 · 166区</span>
        <span class="tag">Brainnetome 246</span>
        <span class="tag">Schaefer 100/200</span>
        <span class="tag">Harvard–Oxford</span>
        <span class="tag">Yeo 7 / 17</span>
        <span class="tag">NeuroStore 解码</span>
      </div>
      <div class="url">cerelocus.pages.dev</div>
    </div>
    <div class="right">
      <div class="brain-wrap"><img src="${brainDataUrl}" alt="3D brain exploded atlas render"></div>
    </div>
  </body></html>`;
  await cardPage.setContent(cardHtml, { waitUntil: 'load' });
  await cardPage.waitForTimeout(100);
  const png = await cardPage.screenshot({ type: 'png' });
  writeFileSync(resolve('docs/og-preview.png'), png);
  writeFileSync(resolve('public/og-preview.png'), png);
  console.log(`Generated og-preview.png (${(png.length / 1024).toFixed(1)} KiB)`);
} finally {
  await browser.close();
  server.close();
}
