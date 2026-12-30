import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const docs = resolve(import.meta.dirname, '../../docs');
const output = resolve(import.meta.dirname, '../../assets/screenshots');
const verification = resolve(import.meta.dirname, '../../test-results/slice-verify');
const reportChecks = resolve(import.meta.dirname, '../../test-results/verify-page');
const offlineReport = pathToFileURL(resolve(docs, 'downloads/3D_brain-verification-report.html'));
const harvardOxford = '/?atlas=anatomical-mni152';
const desktop = { width: 1440, height: 900 };
const chrome = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(path => path && existsSync(path));

const contentTypes = {
  '.html': 'text/html;charset=utf-8',
  '.css': 'text/css;charset=utf-8',
  '.js': 'text/javascript;charset=utf-8',
  '.json': 'application/json',
  '.gz': 'application/gzip',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

// Use the complete published tree. The dev server's dist/ lacks the large data assets.
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    let path = resolve(docs, relative || 'index.html');
    if (!path.startsWith(docs + sep)) {
      response.writeHead(403).end();
      return;
    }
    if ((await stat(path)).isDirectory()) path = resolve(path, 'index.html');
    const file = await stat(path);
    response.writeHead(200, {
      'content-type': contentTypes[extname(path)] || 'application/octet-stream',
      'content-length': file.size,
      'cache-control': 'no-store',
    });
    createReadStream(path).on('error', error => response.destroy(error)).pipe(response);
  } catch {
    response.writeHead(404).end();
  }
});

async function newPage(browser, viewport, reducedMotion = 'no-preference') {
  const page = await browser.newPage({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    serviceWorkers: 'block',
    reducedMotion,
  });
  // The static build has no visit counter backend. Never record automated visits.
  await page.route('**/api/visits', route => route.fulfill({ json: { ok: false } }));
  return page;
}

function trackErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', response => {
    if (!response.ok()) errors.push(response.status() + ' ' + response.url());
  });
  page.on('requestfailed', request => {
    errors.push(request.failure()?.errorText + ' ' + request.url());
  });
  return errors;
}

async function showSlices(page, { expectT1w = true } = {}) {
  await page.locator('#openInspector').evaluate(toggle => {
    if (!toggle.checked) toggle.click();
  });
  await page.locator('#slicesTab').click();
  await page.waitForFunction(() => {
    const slices = [...document.querySelectorAll('#slices canvas')];
    return slices.length === 3 && slices.every(canvas => canvas.width > 1 && canvas.clientWidth);
  });
  if (!expectT1w) return;

  await page.waitForFunction(() => {
    const { loaded, active } = window.brainDebug.state.sliceUnderlay;
    return loaded && active && document.querySelector('#slices').dataset.underlay === 't1w';
  }, null, { timeout: 60000 });

  const planeSamples = await page.locator('#slices canvas').evaluateAll(canvases => {
    // Require both the dark air around the head and gray tissue within it on each plane.
    return canvases.map(canvas => {
      const ctx = canvas.getContext('2d');
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let dark = 0;
      let tissue = 0;
      for (let offset = 0; offset < data.length; offset += 32) {
        const gray = data[offset];
        const opaqueGray = data[offset + 1] === gray && data[offset + 2] === gray
          && data[offset + 3] === 255;
        if (!opaqueGray) continue;
        if (gray <= 16) dark++;
        if (gray >= 48 && gray <= 224) tissue++;
      }
      return { dark, tissue };
    });
  });
  console.log('MNI152 T1w canvas samples (dark/tissue):', planeSamples);
  assert.equal(planeSamples.length, 3);
  assert.ok(
    planeSamples.every(({ dark, tissue }) => dark >= 100 && tissue >= 100),
    'Each MNI152 T1w slice must contain dark background and gray tissue pixels',
  );
}

async function showLandmark(page) {
  // Choosing from the unfiltered list keeps the cortex opaque and uses its voxel anchor.
  const landmark = page.locator('.region-row[data-id="7"]').filter({ hasText: '左侧额中回' });
  await landmark.evaluate(row => row.click());
  await page.waitForFunction(() => {
    const { scene, state } = window.brainDebug;
    return state.selected === 7 && !scene.isDepthRevealed()
      && [...scene.regions.values()].every(mesh => mesh.material.opacity === 1);
  });
  await page.locator('#regionSummary .analysis-network-row').first().waitFor();
  await page.locator('[data-module="cognition"] details').first().waitFor();
  await showSlices(page);
}

async function showDarkLandmark(page) {
  await page.locator('#backgroundPreset').evaluate(select => {
    select.value = 'dark';
    select.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(() => window.brainDebug.state.background.color === '#151a1f');
  await showLandmark(page);
}

async function showAnimal(page) {
  await page.waitForFunction(() => window.brainDebug.state.coordinate?.id != null);
  await showSlices(page, { expectT1w: false });
}

async function explode(page) {
  await page.locator('#explodeFactor').evaluate(slider => {
    slider.value = '68';
    slider.dispatchEvent(new Event('input'));
  });
  await page.waitForFunction(() => window.brainDebug.state.explode.factor === 0.68);
}

async function showFibers(page) {
  await page.waitForFunction(() => {
    const { glassBrain, regions, meshes } = window.brainDebug.state;
    return glassBrain.loaded && glassBrain.visible && regions === 46 && meshes === 46;
  });
  await page.locator('#stageViewPill [data-view="glass"][aria-pressed="true"]').waitFor();
}

async function selectView(page, view) {
  const selector = `#stageViewPill [data-view="${view}"]`;
  await page.locator(selector).click();
  await page.locator(selector + '[aria-pressed="true"]').waitFor();
}

async function showMap(page, mapId, shape) {
  await page.locator('#lensMaps[aria-pressed="true"]').waitFor();
  await page.locator('#brainMapLegend').waitFor();
  await page.waitForFunction(id => {
    const { scene, state } = window.brainDebug;
    return scene.brainMapsVisible && state.brainMaps.mapId === id && !state.brainMaps.pickerOpen;
  }, mapId);
  assert.equal(await page.locator('#stageViewPill button:visible').count(), 6);
  await selectView(page, shape);
  await page.locator('#brainMapLegend .legend-ticks').waitFor();
}

async function showHeatmap(page) {
  await showMap(page, 'neurostore', 'inflated');
  const legend = await page.locator('#brainMapLegend').innerText();
  assert.match(legend, /工作记忆/);
  assert.match(legend, /逐顶点连续/);
}

async function showFlatmap(page) {
  await showMap(page, 'pet_5ht2a', 'flat');
  const legend = await page.locator('#brainMapLegend').innerText();
  assert.ok(legend.includes('[11C]Cimbi-36 · PET'));
  assert.ok(legend.includes('Bmax (pmol/mL)'));
}

// Maps own the stage and suppress the slice inspector. Check the return to atlas slices.
async function checkNetworkSlices(page) {
  await page.locator('#lensMaps[aria-pressed="true"]').waitFor();
  await page.locator('#brainMapLegend').waitFor();
  await page.waitForFunction(() => {
    const { mapId, highlightNetworkId } = window.brainDebug.state.brainMaps;
    return mapId === 'yeo7' && highlightNetworkId === 6;
  });
  await page.locator('#lensRegion').click();
  await showSlices(page);
}

async function checkHeatmapSlices(page) {
  await showHeatmap(page);
  await page.locator('#lensRegion').click();
  await showLandmark(page);
}

async function showProbe(page) {
  await page.locator('#lensProbe[aria-pressed="true"]').waitFor();
  await page.locator('.coord-sphere-decode').getByText(/项研究/).first().waitFor();
  await selectView(page, 'translucent');
  await selectView(page, 'axis-x');
  await page.waitForFunction(() => {
    const { scene, state } = window.brainDebug;
    return state.stageView.selectedAxis === 0 && !scene._viewMotion;
  });

  // Keep the probe decode and the completed cross-atlas count on the same screen.
  const manager = page.locator('#cardModuleManager');
  await manager.locator('summary').click();
  await manager.locator('[value="network"]').uncheck();
  await manager.locator('[value="cognition"]').uncheck();
  await manager.locator('[value="crossAtlas"]').check();
  await manager.locator('summary').click();
  await page.locator('#crossAtlasRows dd').first().waitFor();
  await page.locator('#crossAtlasProfile summary').click();
  await page.locator('#profilePanel').evaluate(panel => {
    panel.style.zoom = '0.92';
    panel.scrollTop = 0;
  });
}

async function checkViewport(page) {
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(dimensions.scrollWidth <= dimensions.innerWidth, JSON.stringify(dimensions));
  return dimensions;
}

async function reportShot(page, name) {
  await page.mouse.move(1, 1);
  await page.evaluate(async () => {
    await document.fonts.ready;
    const visible = [...document.images].filter(image => image.getClientRects().length);
    await Promise.all(visible.map(image => image.decode()));
  });
  console.log(name, await checkViewport(page));
  return page.screenshot({ path: resolve(reportChecks, name + '.png'), animations: 'disabled' });
}

async function checkLightbox(page) {
  const dialog = page.getByRole('dialog');
  const viewer = dialog.locator('#viewer');
  await page.locator('.zoom:visible').first().click();
  assert.equal(await viewer.innerText(), 'CereLocus · 四视角立体');
  assert.equal(await dialog.locator('li').count(), 3);
  await page.keyboard.press('Space');
  assert.equal(await viewer.innerText(), 'MRIcroGL · 3D 多视角');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await viewer.innerText(), 'CereLocus · 四视角立体');
  await page.keyboard.press('ArrowRight');
  assert.equal(await viewer.innerText(), 'MRIcroGL · 3D 多视角');
  await dialog.locator('.blink').click();
  assert.equal(await viewer.innerText(), 'CereLocus · 四视角立体');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

async function captureReport(browser, origin) {
  const page = await newPage(browser, desktop, 'reduce');
  const errors = trackErrors(page);
  try {
    await mkdir(reportChecks, { recursive: true });
    await page.goto(origin + '/verify.html');
    await reportShot(page, 'verify-desktop-part1');
    await page.locator('[data-source="anatomical-mni152"] th a').click();
    await page.waitForFunction(() =>
      document.querySelector('#compare').getBoundingClientRect().top < 90
    );
    const logoBox = await page.locator('header .brand img').boundingBox();
    assert.ok(logoBox && Math.round(logoBox.width) === 28 && Math.round(logoBox.height) === 28);
    const comparison = await reportShot(page, 'verify-desktop-part2-3d');
    await checkLightbox(page);
    await page.getByRole('button', { name: '切面对照', exact: true }).click();
    await reportShot(page, 'verify-desktop-part2-slices');
    await page.locator('.zoom:visible').last().click();
    assert.equal(await page.locator('#viewer').innerText(), 'MRIcroGL · 切面对照');
    await page.getByRole('button', { name: '关闭' }).click();
    await page.keyboard.press('ArrowRight');
    assert.ok(page.url().endsWith('#compare=aal3'));
    await page.keyboard.press('ArrowLeft');
    assert.ok(page.url().endsWith('#compare=anatomical-mni152'));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/verify.html#compare');
    await page.reload();
    await reportShot(page, 'verify-mobile');
    await page.locator('select').selectOption('mouse-ccfv3');
    assert.ok(page.url().endsWith('#compare=mouse-ccfv3'));
    await checkLightbox(page);
    await page.locator('details summary').click();
    for (const width of [320, 390, 719, 720, 760, 768, 919, 920, 1024, 1180]) {
      await page.setViewportSize({ width, height: 844 });
      await checkViewport(page);
    }
    await page.context().setOffline(true);
    await page.goto(offlineReport.href + '#compare=macaque-nmt2');
    await page.locator('[data-panel="macaque-nmt2"]').waitFor();
    await checkLightbox(page);
    await page.evaluate(async () => {
      const images = [...document.querySelectorAll('article img')];
      for (const image of images) {
        image.loading = 'eager';
        await image.decode();
      }
    });
    assert.deepEqual(errors, []);
    await writeFile(resolve(output, '06-verify-comparison.png'), comparison);
    console.log('06-verify-comparison: all offline images decoded, no browser errors');
  } finally {
    await page.close();
  }
}

const workingMemory = harvardOxford + '&map=neurostore:trm_4a3fd79d0b5a7';
const mouse = '/animal/?atlas=mouse-ccfv3&coord=-2.7,-2.6,-2.8';
const scenes = [
  ['01-main-atlas-slices', harvardOxford, showLandmark],
  ['02-exploded-view', '/?atlas=aal3', explode],
  ['03-hcp1065-white-matter', '/?atlas=hcp1065-tracts', showFibers],
  ['04-functional-heatmap', workingMemory, showHeatmap],
  ['05-animal-brain', mouse, showAnimal, { width: 1600, height: 960 }],
  ['07-brain-maps-flatmap', harvardOxford + '&map=pet_5ht2a', showFlatmap],
  ['08-coordinate-probe-3d', harvardOxford + '&coord=-42,18,28', showProbe],
];

const checks = [
  ['slice-dark-ivory', harvardOxford, showDarkLandmark],
  ['slice-glasser360-ivory', '/?atlas=glasser360', showSlices],
  ['slice-yeo-network', harvardOxford + '&map=yeo7:6', checkNetworkSlices],
  ['slice-function-heatmap', workingMemory, checkHeatmapSlices],
];

async function frameScene(page) {
  await page.waitForFunction(() => {
    const { scene } = window.brainDebug;
    return !scene._viewMotion && !scene._explodeMotion;
  });
  await page.evaluate(() => {
    const { scene, state } = window.brainDebug;
    const { camera, controls } = scene;
    // Keep the native bilateral flatmap fit and the axis lock's camera direction.
    if (state.stageView?.shape === 'flat') return;
    const locked = state.stageView?.hasAxisLock;
    const heatmap = state.lens === 'maps';
    if (!locked) scene.resetView();
    const direction = camera.position.clone().sub(controls.target);
    const distance = direction.length();
    let scale = 0.82;
    let shift = 0;
    if (locked) {
      scale = 0.765;
      shift = 130;
    } else if (heatmap) {
      direction.set(-1.3, 0.85, 1.15);
    } else {
      direction.set(-1.8, 0.85, 0.85);
      if (state.edition === 'animal') scale = 0.94;
      if (state.explode.factor > 0) scale = 0.9;
      if (document.querySelector('#slices canvas')?.clientWidth) shift = 12;
    }
    camera.position.copy(controls.target).addScaledVector(direction.normalize(), distance * scale);
    if (shift) {
      // A negative offset moves the model right, away from the left card.
      camera.setViewOffset(innerWidth, innerHeight, -shift, 0, innerWidth, innerHeight);
    }
    controls.update();
    scene.needsRender = true;
  });
}

async function checkPanels(page) {
  const clipped = await page.evaluate(() => {
    const panels = document.querySelectorAll([
      '#profilePanel', '#floatingCard', '#regionInspector', '#slicesPanel', '#slices canvas',
      '#stageViewPill', '#brainMapLegend', '.spatial-dock-stack', '#paperSheet', '#svgHost',
    ].join(', '));
    return [...panels].filter(panel => {
      const rect = panel.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      return rect.left < 0 || rect.right > innerWidth || rect.top < 0 || rect.bottom > innerHeight
        || panel.scrollHeight > panel.clientHeight + 1 || panel.scrollWidth > panel.clientWidth + 1;
    }).map(panel => panel.id || panel.className || panel.tagName);
  });
  assert.deepEqual(clipped, [], 'Clipped panels: ' + clipped.join(', '));
  const overlays = [
    '#brainMapHoverPill:visible',
    '#subscribePromptBar:visible', '[role="tooltip"]:visible', ':popover-open', '#toast:visible',
  ];
  assert.equal(await page.locator(overlays.join(', ')).count(), 0);
}

async function capture(browser, origin, [name, path, prepare, viewport = desktop], directory) {
  console.log(name);
  const page = await newPage(browser, viewport);
  const errors = trackErrors(page);
  try {
    await page.addInitScript(() => {
      localStorage.setItem('3d-brain-mail-dismissed-v1', '1');
      localStorage.setItem('3d-brain-slice-underlay-v1', 't1w');
    });
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const state = window.brainDebug?.state;
      return document.body.dataset.ready === 'true' && state?.meshes && !state.smoothingBusy;
    }, null, { timeout: 90000 });
    await page.locator('.brand-logo').evaluate(image => image.decode());
    await prepare(page);
    await page.mouse.move(1, 1);
    await frameScene(page);
    await page.locator('#toast').waitFor({ state: 'hidden' });
    await page.evaluate(async () => {
      await document.fonts.ready;
      const animations = document.getAnimations().filter(animation =>
        animation.effect.getTiming().iterations !== Infinity
      );
      await Promise.allSettled(animations.map(animation => animation.finished));
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    await checkViewport(page);
    await checkPanels(page);
    const screenshot = await page.screenshot({ animations: 'disabled' });
    assert.deepEqual(errors, []);
    await writeFile(resolve(directory, name + '.png'), screenshot);
    console.log(`${name}: ${screenshot.length} bytes, no errors or clipped panels`);
  } catch (error) {
    if (errors.length) console.error(errors);
    throw error;
  } finally {
    await page.close();
  }
}

await mkdir(output, { recursive: true });
await mkdir(verification, { recursive: true });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser;
try {
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({
    executablePath: chrome,
    headless: true,
    args: ['--enable-webgl', '--enable-unsafe-swiftshader'],
  });
  if (!process.argv.includes('--verify-only')) {
    for (const scene of scenes) await capture(browser, origin, scene, output);
    for (const check of checks) await capture(browser, origin, check, verification);
  }
  await captureReport(browser, origin);
} finally {
  await browser?.close();
  server.close();
}
