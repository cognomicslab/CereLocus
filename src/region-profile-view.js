import { loadAtlasMaps, loadGeneProfile, loadMapCatalog } from './multimodal-data.js';
import { percentileText } from './region-profile-metrics.js';

// Both surfaces share the asset cache. Recheck intent before starting either parcel request.
export async function loadProfileAssets(atlasId, isCurrent) {
  if (!isCurrent()) return null;
  const catalog = await loadMapCatalog();
  if (!isCurrent()) return null;
  const [atlas, geneProfile] = await Promise.all([
    loadAtlasMaps(catalog, atlasId),
    loadGeneProfile(atlasId).catch(() => null),
  ]);
  return isCurrent() ? { catalog, atlas, geneProfile } : null;
}

export function createProfileView(document, english) {
  function make(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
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

  function marker(track, className, item) {
    if (!Number.isFinite(item.percentile)) return;
    const mark = make('span', className);
    mark.style.left = item.percentile + '%';
    mark.title = label(item) + ' · ' + percentileText(item);
    paint(mark, item.percentile);
    track.append(mark);
  }

  function rail(item, lollipop = false) {
    const track = make('span', 'mm-rail');
    track.title = [label(item), percentileText(item), item.pool?.label].filter(Boolean).join(' · ');
    if (item.percentile === null || item.cerebellarCaveat) track.className += ' is-hatched';
    if (lollipop && item.percentile !== null) {
      const stem = make('span', 'mm-stem');
      stem.style.width = item.percentile + '%';
      track.append(stem);
    }
    marker(track, 'mm-dot', item);
    return track;
  }

  function bandBar(item, symbol) {
    const column = make('span', 'mm-band');
    column.title = label(item) + ' · ' + percentileText(item);
    const bar = make('span', 'mm-bar');
    paint(bar, item.percentile);
    if (item.percentile !== null) bar.style.height = item.percentile + '%';
    column.append(bar, make('span', 'mm-symbol', symbol));
    return column;
  }

  return { make, label, paint, marker, rail, bandBar };
}
