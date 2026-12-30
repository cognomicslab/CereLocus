import { peekProfileAssets } from './multimodal-data.js';
import {
  buildRegionMultimodalProfile,
  computePoolStats,
  formatSigFigs,
  signedEffect,
  strongestClinicalHit,
} from './region-profile-metrics.js';
import {
  createProfileView,
  loadCoreProfileAssets,
  loadGeneProfileAsset,
  metricTone,
} from './region-profile-view.js';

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

const GENE_PROFILE_METRIC_COUNT = 26;
const initialCount = 4;
const batchSize = 5;
const facetNames = {
  hierarchy: ['层级', 'Axis'],
  transmitters: ['递质', 'PET'],
  meg: ['节律', 'MEG'],
  metabolism: ['代谢', 'Metab'],
  genetics: ['遗传', 'Gene'],
  clinical: ['临床', 'Clin'],
};

function profileFacets(profile) {
  const { hierarchy, meg, transmitters, metabolism, genetics, clinical } = profile;
  const facets = new Map();
  const valid = items => items.filter(item => Number.isFinite(item.value));
  if (profile.isCortical) facets.set('hierarchy', valid(hierarchy.items));
  facets.set('transmitters', valid(transmitters));
  if (profile.isCortical && meg.hasData) facets.set('meg', valid([...meg.bands, meg.timescale]));
  facets.set('metabolism', valid(metabolism.items));
  facets.set('genetics', valid([...genetics.geneSets, ...genetics.markerGenes]));
  const effects = clinical.items.filter(item => Number.isFinite(item.d));
  if (effects.length) facets.set('clinical', effects);
  return facets;
}

function estimateCounts(atlasId, regionId, atlasRegions) {
  const region = atlasRegions instanceof Map
    ? atlasRegions.get(Number(regionId)) ?? atlasRegions.get(String(regionId))
    : atlasRegions?.find(item => String(item.id) === String(regionId));
  const cortical = region?.group === 'cortex' || atlasId === 'schaefer100';
  const counts = [20, cortical ? 4 : 1, GENE_PROFILE_METRIC_COUNT];
  if (cortical) counts.push(region?.hemisphere === 'right' ? 9 : 7, 7);
  if (atlasId === 'desikan-killiany' && (cortical || region?.group === 'subcortex')) {
    counts.push(9);
  }
  return counts;
}

function countText(counts, english) {
  const facets = counts.filter(count => count > 0).length;
  const metrics = counts.reduce((sum, count) => sum + count, 0);
  return english ? `${facets} facets · ${metrics} metrics` : `${facets} 维 · ${metrics} 项`;
}

const hasCaveat = item => Boolean(item.cerebellarCaveat || item.lowSpecificBinding);
const distance = item => Math.abs(item.percentile - 50);

export function signalTone(tab, items) {
  if (tab === 'clinical') {
    const hit = strongestClinicalHit({ items });
    return hit?.d ? metricTone(hit) : null;
  }
  let extreme;
  for (const item of items) {
    if (hasCaveat(item) || !Number.isFinite(item.percentile) || distance(item) < 40) continue;
    if (!extreme || distance(item) > distance(extreme)) extreme = item;
  }
  return extreme ? metricTone(extreme) : null;
}

const sortModes = ['high', 'extreme', 'low'];
const clinicalModes = ['effect', 'decrease', 'increase'];

function sortTitle(mode, cortical, english) {
  const labels = {
    high: ['按最高排', 'Highest'],
    extreme: ['按最突出', 'Most Extreme'],
    low: ['按最低排', 'Lowest'],
    effect: ['按效应量', 'Effect Size'],
    decrease: [cortical ? '变薄优先' : '缩小优先', 'Reduction'],
    increase: [cortical ? '增厚优先' : '增大优先', 'Increase'],
  };
  return labels[mode][english ? 1 : 0] + ' ▾';
}

const compareItems = {
  high: (left, right) => right.percentile - left.percentile,
  extreme: (left, right) => Number(hasCaveat(left)) - Number(hasCaveat(right))
    || distance(right) - distance(left),
  low: (left, right) => left.percentile - right.percentile,
  effect: (left, right) => Math.abs(right.d) - Math.abs(left.d),
  decrease: (left, right) => left.d - right.d,
  increase: (left, right) => right.d - left.d,
};

const shortLabels = {
  meg_delta: ['德尔塔频段', 'Delta', 'δ'],
  meg_theta: ['西塔频段', 'Theta', 'θ'],
  meg_alpha: ['阿尔法频段', 'Alpha', 'α'],
  meg_beta: ['贝塔频段', 'Beta', 'β'],
  meg_gamma1: ['低频伽马', 'Low gamma', 'γ1'],
  meg_gamma2: ['高频伽马', 'High gamma', 'γ2'],
  meg_timescale: ['神经时间尺度', 'Timescale', 'τ'],
  org_sa_axis: ['感觉运动–联合轴', 'S–A axis', 'S–A'],
  org_fc_grad1: ['功能连接第一梯度', 'FC gradient 1', 'G1'],
  org_fc_grad2: ['功能连接第二梯度', 'FC gradient 2', 'G2'],
  org_neurosynth_pc1: ['认知第一主成分', 'Cognitive PC1', 'Neurosynth'],
  org_gene_pc1: ['基因表达主成分', 'Gene PC1', 'AHBA'],
  org_evoexp: ['进化扩张', 'Evolutionary expansion', '右半球', 'Right'],
  org_devexp: ['发育扩张', 'Postnatal expansion', '右半球', 'Right'],
  micro_myelin: ['皮层髓鞘', 'Cortical myelin', 'T1w/T2w'],
  micro_thickness: ['皮层厚度', 'Thickness', 'HCP'],
  metab_asl_cbf: ['脑血流量', 'Blood flow', 'ASL-CBF'],
  metab_cmrglc: ['葡萄糖代谢', 'Glucose', 'CMRGlu'],
  metab_cmro2: ['氧代谢率', 'Oxygen', 'CMRO2'],
  metab_cbv: ['脑血容量', 'Blood volume', 'CBV'],
};

function splitLabel(item, tab, english) {
  const name = english ? item.nameEn : item.nameZh;
  const short = shortLabels[item.id];
  if (short) {
    const secondary = english ? short[3] ?? short[2] : short[2];
    return [short[english ? 1 : 0], secondary];
  }
  if (tab === 'transmitters') {
    const [target, ...description] = name.split(' ');
    const primary = item.id === 'pet_gabaa' ? 'GABA-A (BZ)' : target;
    return [primary, description.join(' ').replace('烟碱型乙酰胆碱', '烟碱胆碱')];
  }
  if (tab === 'clinical') {
    if (english) return item.labelEn.replace(/\)$/, '').split(' (');
    if (item.disorder === '22q') return ['22q11.2 缺失'];
    const [primary, code] = item.labelZh.split(' ');
    return [primary, item.disorder === 'tlel' ? 'TLE' : code];
  }
  if (item.symbol) return [item.symbol, english ? item.tagEn : item.tagZh];
  if (english) return [name.replace(/ Genes$/, '')];
  return [name.replace(/(相关)?基因集?$/, '').replace(/ (ADHD|ASD) 风险$/, ' GWAS 风险')];
}

function clinicalDirection(item, english) {
  if (item.d === 0) return english ? 'equal' : '相同';
  const cortical = item.mapId.endsWith('_ct');
  const decrease = cortical ? ['变薄', 'thinner'] : ['缩小', 'smaller'];
  const increase = cortical ? ['增厚', 'thicker'] : ['增大', 'larger'];
  return (item.d < 0 ? decrease : increase)[english ? 1 : 0];
}

function metricRow(view, tab, item, onOpenBrainMap) {
  const { make, english, local, tooltip, spark } = view;
  const clinical = tab === 'clinical';
  const genetic = tab === 'genetics';
  const spec = genetic ? 'ahba:' + (item.symbol ?? item.id) : item.brainMapSpec ?? item.id;
  const row = make(onOpenBrainMap ? 'button' : 'div', 'mm-kde-row');
  row.dataset.mapId = spec;
  if (onOpenBrainMap) {
    row.type = 'button';
    row.className += ' is-clickable';
    row.onclick = () => onOpenBrainMap(spec);
  }
  if (hasCaveat(item)) row.className += ' is-caveat';
  row.title = tooltip(item, clinical ? local(item.labelZh, item.labelEn) : undefined);
  if (item.fdrSignificant) row.title += ' · FDR < 0.05';
  if (item.symbol) row.title += ' · ' + local(item.tagZh, item.tagEn);
  if (item.fdrUnreported) {
    row.title += local(' · FDR 未报告', ' · FDR unreported');
    if (item.p !== null) {
      row.title += ' · p ' + formatSigFigs(item.p) + local(' (未校正)', ' (uncorr.)');
    }
  }

  const info = make('span', 'mm-kde-info');
  const title = make('span', 'mm-kde-title');
  if (genetic) {
    const tag = item.symbol ? local('标', 'Gene') : local('集', 'Set');
    title.append(make('span', 'mm-kde-tag', tag));
  }
  const [primary, secondary] = splitLabel(item, tab, english);
  title.append(make('span', 'mm-kde-pri', primary));
  if (secondary) title.append(make('span', 'mm-kde-sec', secondary));

  const graphic = spark(item);
  const rank = graphic.dataset.rankHigh;
  const metric = make('span', 'mm-kde-metric');
  const value = clinical ? 'd ' + signedEffect(item.d) : Math.round(item.percentile) + '%';
  let reading = rank ? local(`· 第 ${rank} 名`, `· #${rank}`) : '—';
  if (clinical) reading = clinicalDirection(item, english) + (item.fdrSignificant ? ' ★' : '');
  metric.append(
    make('span', 'mm-kde-val ' + metricTone(item), value),
    make('span', 'mm-kde-sub', reading),
  );
  if (onOpenBrainMap) metric.append(make('span', 'mm-kde-go', '↗'));
  info.append(title, metric);
  row.append(info, graphic);
  return row;
}

function poolLabel(view, profile, tab) {
  const { make, local } = view;
  const label = make('span', 'mm-kde-pool');
  if (tab !== 'genetics') {
    label.textContent = profile.referencePool.label.replace(/^(对比(本图谱)?|vs)\s*/, '');
    return label;
  }
  const { coverage } = profile.genetics;
  const { tier, rawDonors, mirroredDonors } = coverage;
  let trust = local('无数据', 'No data');
  if (tier === 'direct') {
    const reliable = rawDonors >= 3;
    label.className += reliable ? ' mm-trust-ok' : ' mm-trust-warn';
    trust = local(
      `${reliable ? '' : '仅 '}${rawDonors} 位供体`,
      `${rawDonors} donor${rawDonors === 1 ? '' : 's'}`,
    );
  }
  if (tier === 'mirrored') {
    label.className += ' mm-trust-warn';
    trust = local(`仅镜像（${mirroredDonors} 供体）`, `Mirror (${mirroredDonors})`);
  }
  label.title = coverage.fullText;
  label.textContent = 'AHBA · ' + trust;
  return label;
}

function edgeNote(profile, tab, local) {
  const { hierarchy } = profile;
  if (tab === 'hierarchy' && hierarchy.evoExp.value === null && hierarchy.devExp.value === null) {
    return local('进化/发育扩张图仅覆盖右半球',
      'Evolution/development expansion maps cover right hemisphere only');
  }
  if (tab === 'transmitters' && profile.isCerebellum) {
    return local('部分 PET 示踪剂以小脑为参照区，偏低值仅供参考',
      'Some PET tracers use a cerebellar reference; low values are indicative only');
  }
  if (tab === 'clinical' && profile.clinical.hasUnreportedFdr) {
    return local('SCZ/MDD/BD/ADHD/OCD 皮层下源表未报告 FDR',
      '5 subcortical disorders omit FDR in source tables');
  }
  return '';
}

function legendRow(view, tab, regionName, items) {
  const { make, local } = view;
  const legend = make('div', 'mm-kde-legend');
  let hint = local('点击单行看全脑', 'Click row for map');
  if (tab === 'genetics') hint = local('集=基因集 · 标=标志基因', 'Set · Gene');
  if (tab === 'clinical') hint = '★ FDR < 0.05';
  const counts = new Map();
  for (const item of items) {
    const tone = metricTone(item);
    counts.set(tone, (counts.get(tone) ?? 0) + 1);
  }
  const [dominant] = [...counts.keys()].sort((left, right) => counts.get(right) - counts.get(left));
  const region = make('span', 'mm-kde-region ' + dominant, regionName);
  region.title = regionName;
  legend.append(region, make('span', 'mm-kde-key', local('中位数', 'Median')), make('span', '', hint));
  return legend;
}

function facetTabs(body, view, facets, state, reload) {
  const { make, local, english, button } = view;
  const tabs = make('div', 'mm-seg');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', local('剖面维度', 'Profile facets'));
  for (const [id, metrics] of facets) {
    const active = id === state.activeTab;
    const control = button('mm-tab', facetNames[id][english ? 1 : 0], () => {
      if (active) return;
      state.activeTab = id;
      state.count = initialCount;
      reload();
      body.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    });
    control.dataset.tab = id;
    control.setAttribute('role', 'tab');
    control.setAttribute('aria-selected', String(active));
    control.tabIndex = active ? 0 : -1;
    control.onkeydown = event => {
      const keys = [...facets.keys()];
      const index = keys.indexOf(id);
      const destination = {
        ArrowRight: (index + 1) % keys.length,
        ArrowLeft: (index + keys.length - 1) % keys.length,
        Home: 0,
        End: keys.length - 1,
      }[event.key];
      if (destination === undefined) return;
      event.preventDefault();
      tabs.children[destination].onclick();
    };
    const signal = active ? null : signalTone(id, metrics);
    if (signal) control.append(make('span', 'mm-tab-dot ' + signal));
    tabs.append(control);
  }
  return tabs;
}

function renderFacet(body, view, profile, facets, state, options, reload) {
  const { make, local, english, button } = view;
  const { onOpenBrainMap, onOpenFullProfile, document, getContext } = options;
  const tab = state.activeTab;
  const clinical = tab === 'clinical';
  const sortKey = clinical ? 'clinicalSort' : 'sort';
  const modes = clinical ? clinicalModes : sortModes;
  const mode = state[sortKey];
  const items = [...facets.get(tab)].sort(compareItems[mode]);
  const total = items.length;
  const regionName = getContext().regionName || document.getElementById('selectedName')?.textContent
    || local('当前脑区', 'Region');

  body.replaceChildren(facetTabs(body, view, facets, state, reload));
  const footer = make('div', 'mm-kde-actions');
  const appendFull = compact => {
    if (!onOpenFullProfile) return;
    const text = compact ? local('完整 ↗', 'Full ↗') : local('完整剖面 ↗', 'Full Profile ↗');
    footer.append(button('mm-btn-full', text, () => onOpenFullProfile()));
  };
  if (tab === 'genetics' && !state.genesLoaded) {
    const status = make('span', 'mm-kde-status', local('正在加载…', 'Loading…'));
    body.append(status, footer);
    appendFull(false);
    return status;
  }

  const subbar = make('div', 'mm-kde-subbar');
  const pool = poolLabel(view, profile, tab);
  const scope = pool.textContent;
  const sort = button('mm-kde-sort', sortTitle(mode, profile.isCortical, english), () => {
    state[sortKey] = modes[(modes.indexOf(mode) + 1) % modes.length];
    renderFacet(body, view, profile, facets, state, options, reload);
    body.querySelector('.mm-kde-sort')?.focus({ preventScroll: true });
  });
  subbar.append(sort, pool);
  const list = make('div', 'mm-kde-list');
  const legend = make('div', 'mm-kde-guide-key');
  body.append(subbar, list, legend);
  const note = edgeNote(profile, tab, local);
  if (note) body.append(make('div', 'mm-kde-edge-note', note));
  body.append(footer);

  function renderBatch() {
    const shown = Math.min(state.count, total);
    const remaining = total - shown;
    const expanded = shown > initialCount;
    pool.textContent = scope;
    if (expanded && tab !== 'genetics') pool.textContent += ` · ${shown} / ${total}`;
    if (!total) {
      list.textContent = local('无数据', 'No data');
    } else {
      // Keep existing rows mounted when appending the next batch, including their SVGs.
      for (const item of items.slice(list.children.length, shown)) {
        list.append(metricRow(view, tab, item, onOpenBrainMap));
      }
      legend.replaceChildren(legendRow(view, tab, regionName, items.slice(0, shown)));
    }
    footer.replaceChildren();
    if (remaining > 0) {
      const more = remaining > batchSize
        ? local(`再看 5 项（${shown} / ${total}）▾`, `Show 5 more (${shown} / ${total}) ▾`)
        : local(`查看其余 ${remaining} 项 ▾`, `Show remaining ${remaining} ▾`);
      footer.append(button('mm-btn-more', more, () => {
        state.count += batchSize;
        renderBatch();
      }));
    }
    if (expanded) {
      footer.append(button('mm-btn-fold', local('收起 ▴', 'Less ▴'), () => {
        state.count = initialCount;
        list.replaceChildren();
        renderBatch();
      }));
    }
    appendFull(expanded && remaining > 0);
  }
  renderBatch();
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

  let revision = 0;
  let requestedHere = false;
  const state = {
    activeTab: null,
    sort: 'high',
    clinicalSort: 'effect',
    count: initialCount,
  };

  function allowLoading() {
    requestedHere = true;
  }

  async function refresh(context) {
    const { atlasId, regionId, english, visible } = context;
    const request = ++revision;
    const local = (zh, en) => english ? en : zh;
    drawer.lang = local('zh-CN', 'en');
    title.textContent = local('多模态脑区剖面', 'Multimodal Region Profile');
    meta.textContent = '';
    meta.title = '';
    body.replaceChildren();
    if (drawer.hidden || !visible) return;
    const key = atlasId + '/' + regionId;
    if (state.region !== key) state.count = initialCount;
    state.region = key;
    const current = () => request === revision && isVisible() && !drawer.hidden && drawer.open
      && getContext().atlasId === atlasId && getRegionId() === regionId;
    const reload = () => {
      if (current()) return refresh(context);
    };
    const atlasRegions = getAtlasRegions();
    const build = assets => buildRegionMultimodalProfile({
      ...assets, regionId, english, atlasRegions,
    });
    let assets = peekProfileAssets(atlasId);
    if (!drawer.open) {
      let counts;
      if (assets) {
        const facets = profileFacets(build(assets));
        counts = Array.from(facets, ([id, items]) =>
          id === 'genetics' && !assets.geneProfile ? GENE_PROFILE_METRIC_COUNT : items.length,
        );
      } else {
        counts = estimateCounts(atlasId, regionId, atlasRegions);
      }
      meta.textContent = countText(counts, english);
      return;
    }
    if (!current()) return;
    if (!requestedHere) {
      const load = element(document, 'button', local('加载剖面', 'Load profile'), 'quiet');
      load.type = 'button';
      load.onclick = () => {
        if (!current()) return;
        allowLoading();
        reload();
      };
      body.append(load);
      return;
    }
    if (!assets) {
      body.textContent = local('正在加载…', 'Loading…');
      try {
        const core = await loadCoreProfileAssets(atlasId, current);
        if (!core || !current()) return;
        assets = peekProfileAssets(atlasId) ?? core;
      } catch {
        if (current()) body.textContent = local('加载失败，请重新展开重试。', 'Load failed. Reopen to retry.');
        return;
      }
    }
    const profile = build(assets);
    const facets = profileFacets(profile);
    if (!facets.has(state.activeTab)) {
      state.activeTab = facets.keys().next().value;
      state.count = initialCount;
    }
    state.genesLoaded = Boolean(assets.geneProfile);
    const view = createProfileView(document, english);
    const pending = renderFacet(body, view, profile, facets, state, options, reload);
    if (!pending) return;
    try {
      const genes = await loadGeneProfileAsset(atlasId, current);
      if (!genes || !current()) return;
      const focused = body.querySelector('[aria-selected="true"]') === document.activeElement;
      reload();
      if (focused) body.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true });
    } catch {
      if (!current()) return;
      const retry = element(document, 'button', local('加载失败，重试', 'Load failed. Retry'), 'quiet');
      retry.type = 'button';
      retry.onclick = reload;
      pending.replaceWith(retry);
    }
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
