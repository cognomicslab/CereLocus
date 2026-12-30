import { loadAtlasMaps, loadGeneProfile, loadMapCatalog } from './multimodal-data.js';
import { evaluateKdePoint } from './region-profile-metrics.js';

export async function loadCoreProfileAssets(atlasId, isCurrent) {
  if (!isCurrent()) return null;
  const catalog = await loadMapCatalog();
  if (!isCurrent()) return null;
  const atlas = await loadAtlasMaps(catalog, atlasId);
  return isCurrent() ? { catalog, atlas } : null;
}

export async function loadGeneProfileAsset(atlasId, isCurrent) {
  if (!isCurrent()) return null;
  const geneProfile = await loadGeneProfile(atlasId);
  return isCurrent() ? geneProfile : null;
}

export async function loadProfileAssets(atlasId, isCurrent) {
  const core = await loadCoreProfileAssets(atlasId, isCurrent);
  if (!core) return null;
  const geneProfile = await loadGeneProfileAsset(atlasId, isCurrent).catch(() => null);
  return isCurrent() ? { ...core, geneProfile } : null;
}

export function metricTone(item) {
  if (item.cerebellarCaveat || item.lowSpecificBinding) return 'is-md';
  if ('d' in item) {
    if (item.d < 0) return 'is-lo';
    if (item.d > 0) return 'is-hi';
    return 'is-md';
  }
  if (!Number.isFinite(item.percentile)) return 'is-md';
  if (item.percentile >= 68) return 'is-hi';
  if (item.percentile <= 32) return 'is-lo';
  return 'is-md';
}

let gradientSequence = 0;

export function renderKdeSparkSvg(document, item, detail = false) {
  const width = detail ? 156 : 128;
  const height = detail ? 34 : 32;
  const baseY = detail ? 28 : 26;
  const maxH = detail ? 22 : 20.5;
  const mx = t => Number((t * width).toFixed(2));
  const my = y => Number((baseY - y * maxH).toFixed(2));

  function shape(tag, className, attributes = {}) {
    const node = document.createElementNS
      ? document.createElementNS('http://www.w3.org/2000/svg', tag)
      : document.createElement(tag);
    if (className) node.setAttribute('class', className);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  }

  const svg = shape('svg', 'mm-kde-spark ' + metricTone(item), {
    width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true',
  });
  const base = shape('line', 'mm-kde-base', { x1: 0, x2: width, y1: baseY, y2: baseY });
  const value = 'd' in item ? item.d : item.value;
  const curve = Number.isFinite(value) ? item.getCurve?.() : null;
  const point = evaluateKdePoint(curve, value);
  if (!point) {
    base.setAttribute('stroke-dasharray', '3 3');
    svg.append(base);
    return svg;
  }
  svg.dataset.rankHigh = String(point.rankHigh);
  const id = 'mm-density-' + ++gradientSequence;
  const defs = shape('defs');
  const gradient = shape('linearGradient', '', { id, x1: 0, y1: 0, x2: 0, y2: 1 });
  gradient.append(
    shape('stop', '', { offset: '0%', 'stop-color': 'var(--mm-kde-fill-top)' }),
    shape('stop', '', { offset: '100%', 'stop-color': 'var(--mm-kde-fill-bot)' }),
  );
  defs.append(gradient);
  svg.append(defs, base);
  for (const t of curve.rug) {
    svg.append(shape('line', 'mm-kde-rug', {
      x1: mx(t), x2: mx(t), y1: baseY + 0.5, y2: baseY + 3.1,
    }));
  }

  const coords = curve.norm.map(({ t, y }) => `${mx(t)},${my(y)}`).join(' L ');
  const median = mx(curve.medT);
  const cx = mx(point.curT);
  const cy = Math.min(baseY - 4.2, my(point.curY));
  svg.append(
    shape('path', 'mm-kde-area', {
      d: `M 0,${baseY} L ${coords} L ${width},${baseY} Z`, fill: `url(#${id})`,
    }),
    shape('path', 'mm-kde-line', {
      d: 'M ' + coords, fill: 'none', 'stroke-width': 1.15, 'stroke-linejoin': 'round',
    }),
    shape('line', 'mm-kde-median', {
      x1: median, x2: median, y1: baseY, y2: Math.max(4, my(curve.medY)), 'stroke-dasharray': '2 2',
    }),
    shape('line', 'mm-kde-guide', {
      x1: cx, x2: cx, y1: 3.5, y2: baseY, 'stroke-width': 1.15, 'stroke-opacity': 0.3,
    }),
    shape('line', 'mm-kde-stem', { x1: cx, x2: cx, y1: cy, y2: baseY, 'stroke-width': 1.65 }),
    shape('circle', 'mm-kde-halo', { cx, cy, r: 5.6, 'fill-opacity': 0.16 }),
    shape('circle', 'mm-kde-point', { cx, cy, r: 3.1, 'stroke-width': 1.5 }),
  );
  return svg;
}

export function createProfileView(document, english) {
  function make(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(className, text, action) {
    const control = make('button', className, text);
    control.type = 'button';
    control.onclick = action;
    return control;
  }

  function label(item) {
    return (english ? item.nameEn : item.nameZh) ?? item.symbol ?? item.id;
  }

  function paint(node, percentile) {
    if (!Number.isFinite(percentile)) {
      node.className += ' is-hatched';
      return;
    }
    const intensity = Math.min(100, Math.abs(percentile - 50) * 2);
    node.style.setProperty('--mm-strength', intensity + '%');
    node.style.setProperty('--mm-pole', percentile < 50 ? 'var(--mm-low)' : 'var(--mm-high)');
  }

  function tooltip(item, name = label(item)) {
    const notes = [name, item.pool?.label];
    if (item.cerebellarCaveat) {
      notes.push(english ? 'Cerebellar reference; interpret with caution' : '小脑参照区，偏低值仅供参考');
    }
    if (item.lowSpecificBinding) notes.push(english ? 'Near reference level' : '接近参照水平');
    return notes.filter(Boolean).join(' · ');
  }

  const spark = (item, detail) => renderKdeSparkSvg(document, item, detail);
  const local = (zh, en) => english ? en : zh;
  return { make, button, label, paint, spark, tooltip, local, english };
}
