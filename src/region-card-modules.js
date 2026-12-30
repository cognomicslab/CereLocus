import {
  MEG_SYMBOLS,
  buildRegionMultimodalProfile,
  clinicalReadout,
  computePoolStats,
  disorderCode,
  formatSigFigs,
  percentileText,
  strongestClinicalHit,
} from './region-profile-metrics.js';
import { createProfileView, loadProfileAssets } from './region-profile-view.js';

export const CARD_MODULES = ['cognition', 'network', 'tracts', 'multimodal', 'crossAtlas'];
export const DEFAULT_ENABLED_MODULES = new Set(['cognition', 'network']);
const storageKey = '3d-brain-card-modules-v2';
const supportedAtlases = new Set([
  'anatomical-mni152', 'aal3', 'brainnetome246', 'glasser360', 'schaefer100',
  'schaefer200', 'desikan-killiany', 'destrieux2009', 'brodmann',
]);

export function cardPreferences(saved) {
  const enabled = {};
  const open = {};
  for (const key of CARD_MODULES) {
    enabled[key] = typeof saved?.enabled?.[key] === 'boolean'
      ? saved.enabled[key]
      : DEFAULT_ENABLED_MODULES.has(key);
    // Missing keys must follow the current viewport and lens, even after other toggles.
    if (typeof saved?.open?.[key] === 'boolean') open[key] = saved.open[key];
  }
  return { enabled, open };
}

export function drawerOpen(key, preferences, { probe, compact }) {
  if (Object.hasOwn(preferences.open, key)) return preferences.open[key];
  if (probe) return false;
  return key === 'cognition' || (key === 'network' && !compact);
}

export function supportsRegionMaps({ atlasId, source, anatomyOnly, protocol }) {
  return !anatomyOnly && (source === 'atlas' || source === 'demo') && protocol !== 'file:' &&
    supportedAtlases.has(atlasId);
}

export function regionMetric(values, regionId) {
  return computePoolStats(values, regionId);
}

export function regionMetrics(catalog, atlas, regionId) {
  const metrics = new Map();
  for (const entry of catalog.maps) {
    const stats = regionMetric(atlas.maps[entry.id], regionId);
    if (stats) metrics.set(entry.id, { ...entry, ...stats });
  }
  const available = [...metrics.values()];
  // PET units differ by tracer. Compare relative ranks, never raw binding values.
  const transmitter = available
    .filter(entry => entry.id.startsWith('pet_'))
    .sort((left, right) => right.percentile - left.percentile)[0];
  const hierarchy = metrics.get('org_sa_axis') || metrics.get('micro_myelin');
  const physiology = metrics.get('metab_cmrglc') || metrics.get('meg_alpha');
  const clinical = atlas.atlasId === 'desikan-killiany' && available
    .filter(entry => entry.id.startsWith('enigma_'))
    .sort((left, right) => Math.abs(right.value) - Math.abs(left.value))[0];
  return [transmitter, hierarchy, physiology, clinical].filter(Boolean);
}

function fingerprintBarcode(view, items, english) {
  const { make, label, paint } = view;
  const strip = make('span', 'mm-fp-barcode');
  items.forEach((item, index) => {
    const cell = make('span', 'mm-fp-cell');
    const previous = items[index - 1];
    if (previous && item.group && item.group !== previous.group) {
      cell.className += item.kind === 'synaptic' ? ' mm-fp-synapse' : ' mm-fp-family';
    }
    const name = item.symbol || item.shortLabel || label(item);
    cell.title = name + ' · ' + percentileText(item);
    if (item.pool?.excludeCerebellum) cell.title += ' · ' + item.pool.label;
    if (item.lowSpecificBinding) cell.title += english ? ' · Near ref' : ' · 接近参照水平';
    if (item.cerebellarCaveat) {
      cell.title += english ? ' · Cerebellar reference, use caution' : ' · 小脑参照区，慎作解读';
    }
    paint(cell, item.cerebellarCaveat ? null : item.percentile);
    strip.append(cell);
  });
  return strip;
}

function corticalRows(view, row, profile, english) {
  const { rail, marker, make, bandBar } = view;
  const { hierarchy, meg } = profile;
  const { saAxis, fcGrad1, evoExp, myelin, thickness } = hierarchy;
  const hasAxis = saAxis.percentile !== null;
  const track = rail(hasAxis ? saAxis : fcGrad1);
  if (hasAxis) marker(track, 'mm-fp-tick', fcGrad1);
  marker(track, 'mm-fp-diamond', evoExp);
  const micro = [
    (english ? 'Mye ' : '髓鞘 ') + percentileText(myelin),
    (english ? 'Thk ' : '厚度 ') + percentileText(thickness),
  ];
  row('hierarchy', english ? 'Hierarchy' : '层级微结构', track, micro.join(' · '));
  const bands = make('span', 'mm-fp-bands');
  meg.bands.forEach((item, index) => bands.append(bandBar(item, MEG_SYMBOLS[index])));
  row('meg', english ? 'MEG' : 'MEG 节律', bands, 'τ ' + percentileText(meg.timescale));
}

function geneRow(view, row, genetics, english) {
  const { coverage, genePc1, markerGenes } = genetics;
  let trust = english ? 'No data' : '无数据';
  if (coverage.tier === 'direct') {
    trust = coverage.rawDonors + (english ? ' donors' : '供体');
  }
  if (coverage.tier === 'mirrored') trust = english ? 'Mirror only' : '仅镜像';
  const strip = fingerprintBarcode(view, markerGenes, english);
  const geneLabel = row('genes', english ? 'Genes' : '遗传表达', strip,
    genePc1.percentile === null ? '' : 'PC1 ' + percentileText(genePc1));
  const badge = view.make('span', 'mm-fp-trust', trust);
  badge.title = coverage.fullText;
  geneLabel.append(badge);
}

function clinicalRow(view, row, clinical, english) {
  const { make, paint } = view;
  const strip = make('span', 'mm-fp-barcode');
  for (const item of clinical.items) {
    const cell = make('span', 'mm-fp-cell');
    // A fixed ±0.5 d scale keeps the colors comparable across regions.
    paint(cell, item.d === null ? null : 50 + 100 * item.d);
    cell.title = disorderCode(item.disorder) + ' · ' + clinicalReadout(item, english);
    if (item.fdrUnreported) {
      cell.title += english ? ' · FDR unreported' : ' · FDR 未报告';
      if (item.p !== null) {
        cell.title += ' · p ' + formatSigFigs(item.p) + (english ? ' (uncorr.)' : ' (未校正)');
      }
    }
    if (item.fdrSignificant) {
      cell.title += ' · FDR < 0.05';
      cell.append(make('span', 'mm-fp-fdr'));
    }
    strip.append(cell);
  }
  const hit = strongestClinicalHit(clinical);
  let result = english ? 'No FDR hit' : '无显著差异';
  if (hit) {
    result = disorderCode(hit.disorder) + ' ' + clinicalReadout(hit, english) + '*';
  } else if (clinical.allUnreportedFdr) {
    result = english ? 'FDR unreported' : 'FDR 未报告';
  } else if (clinical.hasUnreportedFdr) {
    result = english ? 'FDR partial' : '部分未报告 FDR';
  }
  row('clinical', english ? 'Clinical' : '临床', strip, result).title = "ENIGMA · Cohen's d";
}

function fingerprintNotes(profile, english) {
  const notes = [profile.referencePool.label];
  if (!profile.isCortical) notes.push(english ? 'Cortical rows hidden' : '已隐藏皮层专属维度');
  if (profile.isCerebellum) {
    notes.push(english ? 'Hatched PET uses a cerebellar reference, use caution'
      : '斜线 PET 以小脑为参照区，慎作解读');
  }
  if (!profile.clinical.available) {
    notes.push(english ? 'ENIGMA covers DK cortex and subcortex only'
      : 'ENIGMA 临床数据仅原生支持 DK 图谱的皮层和皮层下区');
  } else if (profile.clinical.hasUnreportedFdr) {
    notes.push(english
      ? 'ENIGMA * FDR < 0.05 (5 SV omit FDR)'
      : 'ENIGMA * FDR < 0.05（5 项 SV 未报告 FDR）');
  } else {
    notes.push('ENIGMA * FDR < 0.05');
  }
  return notes.join(' · ');
}

function appendProfileAction(body, make, options, profile, english) {
  const { onOpenFullProfile, onOpenBrainMap } = options;
  if (onOpenFullProfile) {
    const text = english ? 'Full Multimodal Profile ↗' : '完整多模态剖面 ↗';
    const action = make('button', 'mm-fp-open-dialog', text);
    action.type = 'button';
    action.onclick = () => onOpenFullProfile();
    body.append(action);
  } else if (onOpenBrainMap) {
    // Standalone cards without a details dialog retain a direct map action.
    const { extremes, metabolism } = profile;
    const target = extremes.high[0] || extremes.low[0] || metabolism.items[2];
    if (target.value === null) return;
    const text = (target.shortLabel || 'CBF') + (english ? ' map ↗' : ' 脑图 ↗');
    const action = make('button', 'mm-fp-open-map', text);
    action.type = 'button';
    action.onclick = () => onOpenBrainMap(target.id);
    body.append(action);
  }
}

function renderFingerprint(body, profile, options, english) {
  const view = createProfileView(options.document, english);
  const { make, rail } = view;
  const { extremes, metabolism, genetics, clinical } = profile;
  const headline = profile.summary.headline;
  const summary = make('div', 'mm-fp-summary');
  summary.title = headline;
  // Keep hyphenated PET names and their ranks together on the two-line card.
  for (const part of headline.split(/([↑↓]\S+ P\d+)/)) {
    if (!part) continue;
    if (part.startsWith('↑') || part.startsWith('↓')) {
      summary.append(make('span', 'mm-fp-target', part));
    } else {
      summary.append(part);
    }
  }
  body.replaceChildren(summary);

  function row(key, name, graphic, reading) {
    const line = make('div', 'mm-fp-row mm-fp-' + key);
    const caption = make('span', 'mm-fp-label', name);
    const readout = make('span', 'mm-fp-readout', reading);
    readout.title = reading;
    line.append(caption, graphic, readout);
    body.append(line);
    return caption;
  }

  function extremeText(items, arrow) {
    return items.length ? arrow + items.map(item => item.shortLabel).join('/') : '';
  }
  const targets = [extremeText(extremes.high, '↑'), extremeText(extremes.low, '↓')];
  const none = english ? 'None standout' : '无突出靶点';
  const targetsStrip = fingerprintBarcode(view, profile.transmitters, english);
  row('pet', english ? 'Transmitters' : '递质/突触', targetsStrip,
    targets.filter(Boolean).join(' ') || none);
  if (profile.isCortical) corticalRows(view, row, profile, english);

  const [glucose, , flow] = metabolism.items;
  const single = metabolism.subcorticalSingleTrack;
  const glucoseRank = (english ? 'Glu ' : '糖 ') + percentileText(glucose);
  const flowRank = (english || single ? 'CBF ' : '血 ') + percentileText(flow);
  row('metabolism', english ? 'Metabolism' : '脑代谢',
    single ? rail(flow) : fingerprintBarcode(view, metabolism.items, english),
    single ? flowRank : glucoseRank + ' · ' + flowRank);
  geneRow(view, row, genetics, english);
  if (clinical.available) clinicalRow(view, row, clinical, english);
  body.append(make('div', 'mm-fp-footnote', fingerprintNotes(profile, english)));
  appendProfileAction(body, make, options, profile, english);
}

function element(document, tag, content, className) {
  const node = document.createElement(tag);
  if (content) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function mountRegionMaps(anchor, options) {
  const { document, getAtlasRegions, getContext, getRegionId, isVisible } = options;
  const drawer = element(document, 'details', '', 'profile-drawer multimodal-region-profile');
  drawer.id = 'multimodalRegionProfile';
  drawer.dataset.module = 'multimodal';
  const summary = element(document, 'summary');
  const title = element(document, 'span');
  const meta = element(document, 'span', '', 'profile-drawer-meta');
  summary.append(title, meta);
  const body = element(document, 'div', '', 'profile-drawer-body');
  body.setAttribute('aria-live', 'polite');
  drawer.append(summary, body);
  anchor.after(drawer);

  const cache = new Map();
  let revision = 0;
  let requestedHere = false;
  function allowLoading() {
    requestedHere = true;
  }

  async function refresh({ atlasId, regionId, english, visible }) {
    const request = ++revision;
    title.textContent = english ? 'Multimodal Profile' : '多模态脑区剖面';
    meta.textContent = english ? 'Receptors · Gradients' : '受体 · 梯度 · 代谢';
    meta.title = '';
    body.replaceChildren();
    if (drawer.hidden) return;
    const current = () => request === revision && visible && isVisible() && !drawer.hidden &&
      getContext().atlasId === atlasId && getRegionId() === regionId;
    const canLoad = () => current() && drawer.open;
    if (!cache.has(atlasId)) {
      if (!canLoad()) return;
      // A saved open drawer on an incoming deep link must not cause a first-load fetch.
      if (!requestedHere) {
        const load = element(document, 'button', english ? 'Load profile' : '加载剖面', 'quiet');
        load.type = 'button';
        load.onclick = () => {
          if (!canLoad()) return;
          allowLoading();
          refresh({ atlasId, regionId, english, visible });
        };
        body.append(load);
        return;
      }
      body.textContent = english ? 'Loading…' : '正在加载…';
      try {
        const assets = await loadProfileAssets(atlasId, canLoad);
        if (!assets || !canLoad()) return;
        cache.set(atlasId, assets);
      } catch {
        if (canLoad()) body.textContent = english
          ? 'Load failed. Reopen to retry.'
          : '加载失败，请重新展开重试。';
        return;
      }
    }
    if (!current()) return;
    const profile = buildRegionMultimodalProfile({
      ...cache.get(atlasId), regionId, english, atlasRegions: getAtlasRegions(),
    });
    meta.textContent = profile.summary.metaShort;
    meta.title = profile.summary.headline;
    if (drawer.open) renderFingerprint(body, profile, options, english);
  }
  return { drawer, refresh, allowLoading };
}

function mountManager(document, panel, onChange, onReset) {
  const manager = element(document, 'details');
  manager.id = 'cardModuleManager';
  const summary = element(document, 'summary');
  const title = element(document, 'span');
  const meta = element(document, 'span', '', 'profile-drawer-meta');
  summary.append(title, meta);
  manager.append(summary);
  const options = new Map();
  for (const key of CARD_MODULES) {
    const label = element(document, 'label');
    const text = element(document, 'span');
    const input = element(document, 'input');
    input.type = 'checkbox';
    input.value = key;
    input.onchange = () => onChange(key, input.checked);
    label.append(input, text);
    manager.append(label);
    options.set(key, { label, text, input });
  }
  const reset = element(document, 'button', '', 'quiet');
  reset.type = 'button';
  reset.onclick = onReset;
  manager.append(reset);
  panel.append(manager);

  return (drawers, enabled, english, hidden) => {
    let total = 0;
    let count = 0;
    for (const [key, { label, text, input }] of options) {
      const drawer = drawers.get(key);
      label.hidden = !drawer || drawer.hidden;
      if (label.hidden) continue;
      text.textContent = drawer.querySelector('summary > span').textContent;
      input.checked = enabled[key];
      total += 1;
      if (input.checked) count += 1;
    }
    manager.hidden = hidden || total <= 1;
    title.textContent = english ? 'Manage modules' : '管理板块';
    meta.textContent = english ? `${count}/${total} enabled` : `已启 ${count}/${total}`;
    reset.textContent = english ? 'Restore defaults' : '恢复默认';
  };
}

export function createRegionCardModules({
  document,
  window,
  getContext,
  getAtlasRegions = () => null,
  onOpenFullProfile = null,
  onOpenBrainMap = null,
}) {
  const byId = id => document.getElementById(id);
  const card = byId('floatingCard');
  const panel = byId('profilePanel');
  const summary = byId('regionSummary');
  const tracts = byId('linkedTractsProfile');
  const crossAtlas = byId('crossAtlasProfile');
  const maps = mountRegionMaps(tracts || crossAtlas, {
    document,
    getContext,
    getAtlasRegions,
    getRegionId: () => summary.dataset.regionId,
    isVisible: () => !card.hidden && preferences.enabled.multimodal,
    onOpenBrainMap,
    onOpenFullProfile,
  });
  const mobile = window.matchMedia('(max-width: 760px)');
  let preferences = cardPreferences();
  try {
    preferences = cardPreferences(JSON.parse(window.localStorage.getItem(storageKey)));
  } catch {
    // Restricted embeds can deny access to localStorage itself.
  }

  function save() {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(preferences));
    } catch {
      // Keep the in-memory choices for this session.
    }
    refresh();
  }
  const updateManager = mountManager(document, panel, (key, enabled) => {
    preferences.enabled[key] = enabled;
    if (enabled && !DEFAULT_ENABLED_MODULES.has(key)) {
      preferences.open[key] = true;
      if (key === 'multimodal') maps.allowLoading();
    }
    save();
  }, () => {
    preferences = cardPreferences();
    save();
  });

  // Native toggle events are asynchronous and coalesced. Ignore the events caused by
  // restoring defaults when region-analysis replaces the first two drawers.
  const restored = new WeakMap();
  panel.addEventListener('toggle', event => {
    const drawer = event.target;
    const key = drawer.dataset.module;
    if (!CARD_MODULES.includes(key) || restored.get(drawer) === drawer.open) return;
    if (key === 'multimodal' && drawer.open) maps.allowLoading();
    preferences.open[key] = drawer.open;
    save();
  }, true);

  function refresh() {
    const context = getContext();
    const { atlasId, anatomyOnly, english, probe } = context;
    const regionId = summary.dataset.regionId;
    const preview = card.dataset.preview === 'true';
    const compact = mobile.matches && card.dataset.expanded === 'false';
    crossAtlas.querySelector('summary > span').textContent =
      english ? 'Cross-Atlas Match' : '同点图谱对照';
    maps.drawer.hidden = !regionId || preview || !supportsRegionMaps({
      ...context, protocol: window.location.protocol,
    });
    const drawers = new Map();
    for (const drawer of panel.querySelectorAll('details.profile-drawer')) {
      const key = drawer.dataset.module;
      drawers.set(key, drawer);
      drawer.dataset.moduleHidden = String(!preferences.enabled[key]);
      const open = drawerOpen(key, preferences, { probe, compact });
      restored.set(drawer, open);
      if (drawer.open !== open) drawer.open = open;
    }
    updateManager(drawers, preferences.enabled, english, preview || anatomyOnly);
    maps.refresh({
      atlasId, regionId, english,
      visible: !card.hidden && preferences.enabled.multimodal,
    });
  }

  // Observe only the elements owned by other renderers. Never observe our own metric
  // tiles or checkboxes, which would cause a render loop.
  const observer = new window.MutationObserver(refresh);
  observer.observe(summary, { childList: true });
  observer.observe(card, { attributeFilter: ['data-expanded', 'data-preview', 'hidden'] });
  observer.observe(crossAtlas, { attributeFilter: ['hidden'] });
  if (tracts) observer.observe(tracts, { attributeFilter: ['hidden'] });
  mobile.addEventListener('change', refresh);
  refresh();
}
