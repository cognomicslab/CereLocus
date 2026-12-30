import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';

test('SEO assets (robots.txt, sitemap.xml, og-preview.png, and index.html metadata) are complete and privacy-safe', async () => {
  const robots = await readFile(resolve('docs/robots.txt'), 'utf8');
  assert.match(robots, /Sitemap:\s*https:\/\/cerelocus\.pages\.dev\/sitemap\.xml/);
  assert.match(robots, /Disallow:\s*\/api\//);

  const sitemap = await readFile(resolve('docs/sitemap.xml'), 'utf8');
  for (const path of ['/', '/verify.html', '/pipeline.html', '/animal/']) {
    const url = `https://cerelocus.pages.dev${path}`;
    assert.ok(sitemap.includes(`<loc>${url}</loc>`), `Missing sitemap entry: ${url}`);
  }

  const animal = await readFile(resolve('docs/animal/index.html'), 'utf8');
  assert.ok(animal.includes('rel="canonical" href="https://cerelocus.pages.dev/animal/"'));
  const search = await readFile(resolve('docs/opensearch.xml'), 'utf8');
  assert.ok(search.includes('https://cerelocus.pages.dev/icons/icon-192.png'));
  assert.ok(search.includes('template="https://cerelocus.pages.dev/?q={searchTerms}"'));
  const ogPng = await readFile(resolve('docs/og-preview.png'));
  // Valid PNG signature: 89 50 4E 47 0D 0A 1A 0A
  assert.deepEqual([...ogPng.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(ogPng.byteLength > 20 * 1024 && ogPng.byteLength < 1024 * 1024, `Unexpected OG image size: ${ogPng.byteLength}`);

  const html = await readFile(resolve('src/templates/app.html'), 'utf8');
  const docsHtml = await readFile(resolve('docs/index.html'), 'utf8');
  const pipelineHtml = await readFile(resolve('docs/pipeline.html'), 'utf8');
  assert.ok(pipelineHtml.includes('rel="canonical" href="https://cerelocus.pages.dev/pipeline"'));

  // Keep deployed HTML lightweight (< 100 KiB, well under Bing's 125 KB threshold)
  assert.ok(Buffer.byteLength(docsHtml, 'utf8') < 100 * 1024, `docs/index.html too large: ${Buffer.byteLength(docsHtml, 'utf8')} bytes`);
  assert.ok(Buffer.byteLength(pipelineHtml, 'utf8') < 125 * 1024, `docs/pipeline.html too large: ${Buffer.byteLength(pipelineHtml, 'utf8')} bytes`);

  // Verify externalized CSS, JS, font, and cache headers for docs/
  const cssLink = docsHtml.match(/<link rel="stylesheet" href="\.\/(assets\/app\.[0-9a-f]{8}\.css)">/);
  const jsLink = docsHtml.match(/<script src="\.\/(assets\/app\.[0-9a-f]{8}\.js)"><\/script>/);
  assert.ok(cssLink, 'docs/index.html must reference hashed external CSS');
  assert.ok(jsLink, 'docs/index.html must reference hashed external JS');
  const externalCss = await readFile(resolve('docs', cssLink[1]), 'utf8');
  const externalJs = await readFile(resolve('docs', jsLink[1]), 'utf8');
  assert.match(externalCss, /\.\.\/fonts\/plex-sans\.ttf/);
  assert.doesNotMatch(externalCss, /data:font\/ttf;base64,/);
  assert.ok(externalJs.length > 100 * 1024, 'External JS bundle unexpectedly small');
  const fontBytes = await readFile(resolve('docs/fonts/plex-sans.ttf'));
  assert.ok(fontBytes.byteLength > 100 * 1024, 'External font file missing or empty');
  const headers = await readFile(resolve('docs/_headers'), 'utf8');
  assert.match(headers, /\/assets\/\*/);

  assert.deepEqual(ogPng, await readFile(resolve('public/og-preview.png')));
  assert.equal(ogPng.readUInt32BE(16), 1200);
  assert.equal(ogPng.readUInt32BE(20), 630);
  for (const doc of [html, docsHtml]) {
    assert.match(doc, /<title>CereLocus — 在线三维脑图谱与多模态工作台 · Interactive 3D Brain Atlas/);
    assert.match(doc, /property="og:site_name" content="CereLocus"/);
    assert.match(doc, /name="twitter:title" content="CereLocus — /);
    const icons = [...doc.matchAll(/data:image\/png;base64,([^"]+)"/g)];
    assert.equal(icons.length, 2);
    for (const [, encoded] of icons) {
      const png = Buffer.from(encoded, 'base64');
      assert.ok(png.length <= 3072);
      assert.equal(png.readUInt32BE(16), 64);
      assert.equal(png.readUInt32BE(20), 64);
      assert.ok(png.includes(Buffer.from('tRNS')), 'Inline icon must preserve transparency');
    }
    assert.doesNotMatch(doc, /\b(?:ICBM-DTI-81|JHU)\b/i);
    assert.match(doc, /<link rel="canonical" href="https:\/\/cerelocus\.pages\.dev\/">/);
    assert.ok(doc.includes('property="og:url" content="https://cerelocus.pages.dev/"'));
    const preview = 'https://cerelocus.pages.dev/og-preview.png';
    assert.ok(doc.includes(`name="twitter:image" content="${preview}"`));
    assert.match(doc, /<meta name="google-site-verification" content="1YjjieTt8eOph8xiUC7KrpNqJJqn6VFtnHO7tO_uuPU">/);
    assert.match(doc, /<meta name="msvalidate\.01" content="A5D58734EB758AD2E6EB680F2F91F51D">/);
    assert.ok(doc.includes(`property="og:image" content="${preview}"`));
    const descMatch = doc.match(/<meta name="description" content="([^"]+)">/);
    assert.ok(descMatch, 'Missing meta description');
    assert.ok(descMatch[1].length >= 25 && descMatch[1].length <= 160, `Meta description length ${descMatch[1].length} outside 25..160`);
  }
  const pages = ['brain-primer.html', 'manual.html', 'studio/index.html', 'verify.html'];
  for (const path of pages) {
    const page = await readFile(resolve('docs', path), 'utf8');
    const base = path.startsWith('studio/') ? '..' : '.';
    assert.ok(page.includes(`href="${base}/icons/favicon-64.png?v=3"`), path);
    assert.match(page, /<title>[^<]*CereLocus[^<]*<\/title>/);
  }
  const pipeDesc = pipelineHtml.match(/<meta name="description" content="([^"]+)">/);
  assert.ok(pipeDesc && pipeDesc[1].length >= 25 && pipeDesc[1].length <= 160, 'pipeline.html meta description outside 25..160');
  assert.match(html, /name="twitter:card" content="summary_large_image"/);

  const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(ldMatch, 'Missing JSON-LD structured data');
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld['@type'], 'WebApplication');
  assert.equal(ld.name, 'CereLocus');
  assert.ok(ld.alternateName.includes('3D_brain'));
  assert.equal(ld.url, 'https://cerelocus.pages.dev/');
  assert.equal(ld.screenshot, 'https://cerelocus.pages.dev/og-preview.png');
  assert.equal(ld.isAccessibleForFree, true);
  assert.ok(Array.isArray(ld.featureList) && ld.featureList.length >= 6);

  // Zero private info leaks
  for (const text of [robots, sitemap, html, docsHtml]) {
    assert.doesNotMatch(text, /sonia1maslova|dyhbianjie/i);
  }
});

test('each download has one cache policy and Zotero updates require revalidation', async () => {
  const headers = await readFile(resolve('docs/_headers'), 'utf8');
  const rules = [...headers.matchAll(/^(\/\S+)\r?\n +Cache-Control: (.+)$/gm)];
  const downloads = await readdir(resolve('docs/downloads'));
  for (const file of downloads) {
    const path = '/downloads/' + file;
    const policies = rules.filter(([, pattern]) => {
      const source = pattern.replaceAll('.', '\\.').replaceAll('*', '.*');
      return new RegExp('^' + source + '$').test(path);
    }).map(([, , policy]) => policy);
    const isPlugin = file.endsWith('.xpi') || file === 'zotero-updates.json';
    const expected = isPlugin ? 'public, max-age=0, must-revalidate' : 'public, max-age=300';
    assert.deepEqual(policies, [expected], file);
  }
});
