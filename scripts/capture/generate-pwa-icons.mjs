import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const iconDir = resolve(root, 'public/icons');
// Pillow handles Lanczos resampling and indexed transparency for both F1 masters.
const renderer = resolve(import.meta.dirname, 'render-pwa-icons.py');
const inlineIcon = execFileSync(process.env.PYTHON || 'python', [renderer], {
  encoding: 'utf8',
}).trim();
const inlineSize = Buffer.byteLength(inlineIcon, 'base64');
if (!inlineSize || inlineSize > 3072) {
  throw new Error(`Unexpected inline icon size: ${inlineSize} bytes`);
}

const icon = await readFile(resolve(iconDir, 'icon-192.png'));
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">',
  `  <image width="512" height="512" href="data:image/png;base64,${icon.toString('base64')}"/>`,
  '</svg>',
  '',
].join('\n');
await writeFile(resolve(iconDir, 'icon.svg'), svg);

// Both the tab and the top bar must work in the standalone, file:// build.
const templatePath = resolve(root, 'src/templates/app.html');
let template = await readFile(templatePath, 'utf8');
for (const selector of ['<link rel="icon"', '<img class="brand-logo"']) {
  const start = template.indexOf(selector);
  const end = template.indexOf('>', start);
  const tag = template.slice(start, end);
  const png = /data:image\/png;base64,[A-Za-z0-9+/=]+/;
  if (start < 0 || end < 0 || !png.test(tag)) {
    throw new Error(`Missing inline icon for ${selector}`);
  }
  template = template.replace(tag, tag.replace(png, `data:image/png;base64,${inlineIcon}`));
}
await writeFile(templatePath, template);
console.log(`Generated CereLocus icons and two inline PNGs of ${inlineSize} bytes each.`);
