import assert from 'node:assert/strict';
import {
  atlasLabels, createElement, createElementNS, find, findAll, readAsset, serveProfiles, settle,
} from './region-profile-fixtures.mjs';
import test from 'node:test';
import {
  CARD_MODULES,
  DEFAULT_ENABLED_MODULES,
  cardPreferences,
  createRegionCardModules,
  drawerOpen,
  regionMetric,
  regionMetrics,
  signalTone,
  supportsRegionMaps,
} from '../src/region-card-modules.js';

import { peekProfileAssets } from '../src/multimodal-data.js';
import { cachedKdeCount } from '../src/region-profile-metrics.js';
import { loadCoreProfileAssets, loadProfileAssets } from '../src/region-profile-view.js';

const catalog = readAsset('reference-maps-catalog');

test('cognition and network are enabled by default, with optional modules opt-in', () => {
  const preferences = cardPreferences();
  assert.deepEqual(CARD_MODULES, ['cognition', 'network', 'tracts', 'multimodal', 'crossAtlas']);
  assert.deepEqual(
    CARD_MODULES.filter(key => preferences.enabled[key]),
    ['cognition', 'network'],
  );
  assert.ok(CARD_MODULES.every(key => preferences.enabled[key] === DEFAULT_ENABLED_MODULES.has(key)));
  const open = context => CARD_MODULES.filter(key => drawerOpen(key, preferences, context));
  assert.deepEqual(open({}), ['cognition', 'network']);
  assert.deepEqual(open({ compact: true }), ['cognition']);
  assert.deepEqual(open({ probe: true }), []);
  assert.deepEqual(open({ probe: true, compact: true }), []);
});

test('only explicit boolean preferences override responsive defaults', () => {
  const saved = {
    enabled: { network: false, tracts: true, multimodal: 'true', unknown: true, cognition: 'false' },
    open: { cognition: false, tracts: true, network: 'false', unknown: true },
  };
  const preferences = cardPreferences(saved);
  assert.deepEqual(preferences.open, { cognition: false, tracts: true });
  assert.equal(preferences.enabled.network, false);
  assert.equal(preferences.enabled.cognition, true);
  assert.equal(preferences.enabled.tracts, true);
  assert.equal(preferences.enabled.multimodal, false);
  assert.equal(drawerOpen('cognition', preferences, {}), false);
  assert.equal(drawerOpen('tracts', preferences, { probe: true }), true);
  assert.equal(drawerOpen('network', preferences, {}), true);
  assert.equal(drawerOpen('network', preferences, { compact: true }), false);
  assert.deepEqual(cardPreferences(null), cardPreferences());
});

test('multimodal capability matches the packaged catalog and rejects lookalike uploads', () => {
  for (const atlasId of Object.keys(catalog.atlases)) {
    const context = { source: 'atlas', atlasId, protocol: 'https:' };
    assert.equal(supportsRegionMaps(context), true);
    assert.equal(supportsRegionMaps({ ...context, source: 'user' }), false);
    assert.equal(supportsRegionMaps({ ...context, anatomyOnly: true }), false);
    assert.equal(supportsRegionMaps({ ...context, protocol: 'file:' }), false);
  }
  for (const atlasId of ['hcp1065-tracts', 'mouse-ccfv3', '']) {
    assert.equal(supportsRegionMaps({ source: 'atlas', atlasId }), false);
  }
});

test('regional ranks use valid observations, inclusive ties and population z scores', () => {
  const values = { 10: 2, 20: 2, 30: 4, 40: 0, 50: null, 60: NaN, 70: Infinity };
  assert.deepEqual(regionMetric(values, 10), { value: 2, percentile: 75, z: 0 });
  assert.equal(regionMetric(values, '30').percentile, 100);
  assert.ok(Math.abs(regionMetric(values, 30).z - Math.SQRT2) < 1e-12);
  assert.equal(regionMetric(values, 40).percentile, 25);
  assert.equal(regionMetric({ 10: 0 }, 10).z, null);
  for (const id of [50, 60, 70, 80]) assert.equal(regionMetric(values, id), null);
});

test('DK metrics use catalog IDs and preserve the sign of the largest effect', () => {
  const atlas = readAsset('maps/desikan-killiany');
  const metrics = regionMetrics(catalog, atlas, 1);
  assert.match(metrics[0].id, /^pet_/);
  assert.deepEqual(metrics.slice(1).map(entry => entry.id),
    ['org_sa_axis', 'metab_cmrglc', 'enigma_scz_ct']);
  assert.equal(metrics[3].value, atlas.details.enigma_scz_ct['1'].d);
  assert.deepEqual(regionMetrics(catalog, atlas, 999999), []);
});

test('PET rank beats raw magnitude, transporters are included and fallback maps work', () => {
  const atlas = {
    atlasId: 'aal3',
    maps: {
      pet_5ht1a: { 1: 50, 2: 100 },
      pet_d2: { 1: 1000, 2: 2000 },
      pet_dat: { 1: 500, 2: 0 },
      micro_myelin: { 1: 2 },
      meg_alpha: { 1: 4 },
      enigma_scz_ct: { 1: -0.5 },
    },
  };
  const metrics = regionMetrics(catalog, atlas, 1);
  assert.deepEqual(metrics.map(entry => entry.id), ['pet_dat', 'micro_myelin', 'meg_alpha']);
});

// Keep the controller test independent of a browser installation. Only the elements owned
// by the host application need IDs before the controller mounts its own two details nodes.
function mountTestCard(saved, atlasId = 'aal3', regionId = 95, options = {}) {
  const context = { atlasId, source: 'atlas', english: false };
  let refresh;
  let opens = 0;
  const elements = {
    profilePanel: createElement('div'),
    floatingCard: createElement('aside'),
    regionSummary: createElement('div'),
    crossAtlasProfile: createElement('details'),
    linkedTractsProfile: createElement('details'),
  };
  const panel = elements.profilePanel;
  elements.regionSummary.dataset.regionId = String(regionId);
  elements.linkedTractsProfile.after = drawer => {
    elements[drawer.id] = drawer;
  };
  elements.crossAtlasProfile.querySelector = () => createElement('span');
  panel.querySelectorAll = () => [elements.multimodalRegionProfile];
  const storage = new Map([['3d-brain-card-modules-v2', JSON.stringify(saved)]]);
  createRegionCardModules({
    document: { createElement, createElementNS, getElementById: id => elements[id] },
    window: {
      localStorage: {
        getItem: key => storage.get(key),
        setItem: (key, value) => storage.set(key, value),
      },
      location: { protocol: 'https:' },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      MutationObserver: class {
        constructor(callback) {
          refresh = callback;
        }
        observe() {}
      },
    },
    getContext: () => context,
    getAtlasRegions: () => atlasLabels(context.atlasId),
    onOpenFullProfile: () => {
      opens += 1;
    },
    ...options,
  });
  const drawer = elements.multimodalRegionProfile;
  function toggle(open) {
    drawer.open = open;
    panel.toggle({ target: drawer });
  }
  function select(nextAtlas, id, english = false) {
    context.atlasId = nextAtlas;
    context.english = english;
    elements.regionSummary.dataset.regionId = String(id);
    refresh();
  }
  return { drawer, toggle, storage, select, body: drawer.children[1], opens: () => opens };
}

test('disabled modules never fetch, even with a saved open flag', async t => {
  const requests = serveProfiles(t);
  const { body } = mountTestCard({ open: { multimodal: true } });
  await settle();
  assert.equal(body.children.length, 0);
  assert.deepEqual(requests, []);
});

const enabled = { enabled: { multimodal: true } };
const savedOpen = { ...enabled, open: { multimodal: true } };
const dk = 'desikan-killiany';
const tabs = body => findAll(body, 'mm-tab');
const tab = (body, id) => tabs(body).find(control => control.dataset.tab === id);
const rows = body => findAll(body, 'mm-kde-row');
const active = body => tabs(body).find(control => control['aria-selected'] === 'true').dataset.tab;
const meta = drawer => find(drawer, 'profile-drawer-meta');
const more = body => find(body, 'mm-btn-more').onclick();
const sort = body => find(body, 'mm-kde-sort').onclick();

test('cold folded counts follow tissue, hemisphere, DK and language without requests', async t => {
  const requests = serveProfiles(t);
  const { drawer, select, body } = mountTestCard(enabled, dk, 1);
  assert.equal(meta(drawer).textContent, '6 维 · 73 项');
  select(dk, 42);
  assert.equal(meta(drawer).textContent, '6 维 · 75 项');
  select(dk, 35, true);
  assert.equal(meta(drawer).textContent, '4 facets · 56 metrics');
  assert.match(drawer.textContent, /Multimodal Region Profile/);
  select(dk, 83);
  assert.equal(meta(drawer).textContent, '3 维 · 47 项');
  select('anatomical-mni152', 1);
  assert.equal(meta(drawer).textContent, '5 维 · 64 项');
  assert.doesNotMatch(drawer.textContent, /S–A|↓DAT|受体|梯度|γ/);
  assert.equal(body.children.length, 0);
  await settle();
  assert.deepEqual(requests, []);
});

test('saved open waits for intent and closing during catalog load defers both assets', async t => {
  const gate = Promise.withResolvers();
  const requests = serveProfiles(t, url => url.endsWith('catalog.json') ? gate.promise : null);
  const { drawer, toggle, storage, body } = mountTestCard(savedOpen);
  toggle(true);
  assert.deepEqual(requests, []);
  assert.equal(body.children[0].textContent, '加载剖面');
  assert.equal(meta(drawer).textContent, '');
  body.children[0].onclick();
  toggle(false);
  gate.resolve();
  await settle();
  assert.deepEqual(requests, ['./multimodal/reference-maps-catalog.json']);
  assert.equal(JSON.parse(storage.get('3d-brain-card-modules-v2')).open.multimodal, false);
  toggle(true);
  await settle();
  assert.deepEqual(requests, [
    './multimodal/reference-maps-catalog.json',
    './multimodal/maps/aal3.json',
  ]);
  assert.equal(meta(drawer).textContent, '');
  assert.equal(meta(drawer).title, '');
  assert.equal(active(body), 'transmitters');
  assert.deepEqual(tabs(body).map(item => item.textContent.trim()), ['递质', '代谢', '遗传']);
  assert.match(body.textContent, /部分 PET 示踪剂以小脑为参照区/);
  assert.equal(find(tab(body, 'genetics'), 'mm-tab-dot'), undefined);
  const { atlas } = peekProfileAssets('aal3');
  assert.equal(cachedKdeCount(atlas), 4);
  assert.equal(rows(body).length, 4);
  assert.equal(find(body, 'mm-btn-more').textContent, '再看 5 项（4 / 20）▾');
  const first = rows(body)[0];
  more(body);
  assert.equal(rows(body)[0], first);
  assert.equal(cachedKdeCount(atlas), 9);
  assert.equal(rows(body).length, 9);
  assert.equal(find(body, 'mm-kde-pool').textContent, '26 个小脑区 · 9 / 20');
  assert.equal(find(body, 'mm-btn-full').textContent, '完整 ↗');
  assert.equal(find(body, 'mm-btn-fold').textContent, '收起 ▴');
  more(body);
  more(body);
  assert.equal(find(body, 'mm-btn-more').textContent, '查看其余 1 项 ▾');
  more(body);
  assert.equal(rows(body).length, 20);
  assert.equal(find(body, 'mm-btn-more'), undefined);
  assert.equal(findAll(body, 'is-caveat').filter(row => row.title.includes('小脑参照区')).length, 10);
  sort(body);
  assert.equal(find(body, 'mm-kde-sort').textContent, '按最突出 ▾');
  const caveats = rows(body).map(row => Number(row.className.includes('is-caveat')));
  assert.deepEqual(caveats, [...caveats].sort());
  assert.ok(caveats.slice(0, 4).every(value => !value));
  find(body, 'mm-btn-fold').onclick();
  assert.equal(rows(body).length, 4);
  toggle(false);
  assert.equal(meta(drawer).textContent, '3 维 · 47 项');
  toggle(true);
  assert.equal(requests.length, 2);
});

test('stale atlas results never overwrite new regions, language or active tabs', async t => {
  const gate = Promise.withResolvers();
  const requests = serveProfiles(t, url => url.includes(dk) ? gate.promise : null);
  const { body, select, drawer, opens } = mountTestCard(savedOpen, dk, 35);
  body.children[0].onclick();
  await settle();
  assert.ok(requests.some(url => url.endsWith('maps/' + dk + '.json')));
  select('aal3', 95);
  await settle();
  const first = rows(body)[0];
  gate.resolve();
  await settle();
  assert.equal(rows(body)[0], first);
  assert.match(body.textContent, /小脑/);
  select(dk, 35);
  select(dk, 1, true);
  select(dk, 1);
  await settle();
  assert.equal(active(body), 'transmitters');
  assert.equal(tabs(body).length, 6);
  assert.equal(find(body, 'mm-seg').role, 'tablist');
  assert.ok(tabs(body).every(control => control.role === 'tab' && control.type === 'button'));
  assert.equal(find(tab(body, 'transmitters'), 'mm-tab-dot'), undefined);
  assert.ok(find(tab(body, 'clinical'), 'mm-tab-dot'));
  assert.equal(find(tab(body, 'genetics'), 'mm-tab-dot'), undefined);
  assert.equal(meta(drawer).textContent, '');
  assert.doesNotMatch(body.textContent, /\d+\.\d{4}/);
  const action = find(body, 'mm-btn-full');
  assert.equal(action.textContent, '完整剖面 ↗');
  action.onclick();
  assert.equal(opens(), 1);
  more(body);
  sort(body);
  select(dk, 42, true);
  assert.equal(find(body, 'mm-kde-sort').textContent, 'Most Extreme ▾');
  assert.equal(rows(body).length, 4);
  assert.equal(find(body, 'mm-btn-full').textContent, 'Full Profile ↗');
  sort(body);
  assert.equal(find(body, 'mm-kde-sort').textContent, 'Lowest ▾');
  sort(body);
  assert.equal(find(body, 'mm-kde-sort').textContent, 'Highest ▾');
  assert.equal(find(body, 'mm-kde-pri').textContent, '5-HT2a');
  assert.equal(find(body, 'mm-kde-val').textContent, '99%');
  tab(body, 'hierarchy').onclick();
  assert.equal(find(body, 'mm-kde-edge-note'), undefined);
  select(dk, 1);
  assert.match(body.textContent, /仅覆盖右半球/);
  select(dk, 35);
  assert.equal(active(body), 'transmitters');
  assert.equal(tabs(body).length, 4);
  assert.equal(tab(body, 'hierarchy'), undefined);
  assert.equal(tab(body, 'meg'), undefined);
  tab(body, 'metabolism').onclick();
  assert.equal(rows(body).length, 1);
  assert.equal(find(body, 'mm-btn-more'), undefined);
  tab(body, 'clinical').onclick();
  assert.match(body.textContent, /d −0\.84 缩小 ★/);
  assert.doesNotMatch(body.textContent, /P\d|\bz\b|\d%/);
  assert.match(body.textContent, /14 个皮层下区/);
  assert.ok(!requests.some(url => url.includes('genes-profile')));
});

test('signals use the farther clean extreme and only FDR-significant effect sizes', () => {
  const signal = (...values) => signalTone('meg', values.map(percentile => ({ percentile })));
  assert.equal(signal(90, 9), 'is-lo');
  assert.equal(signal(10, 91), 'is-hi');
  assert.equal(signal(10.01, 89.99, null), null);
  assert.equal(signalTone('transmitters', [
    { percentile: 100, lowSpecificBinding: true },
    { percentile: 1, cerebellarCaveat: true },
  ]), null);
  const missing = [{ d: null, fdrSignificant: true }, { d: -2, fdrSignificant: false }];
  assert.equal(signalTone('clinical', missing), null);
  assert.equal(signalTone('clinical', [
    ...missing, { d: 0.2, fdrSignificant: true }, { d: -0.4, fdrSignificant: true },
  ]), 'is-lo');
});

test('clinical sorting preserves unreported FDR, directions, rug ticks and map links', async t => {
  serveProfiles(t);
  const maps = [];
  const { body, select } = mountTestCard(savedOpen, dk, 38, {
    onOpenBrainMap: spec => maps.push(spec),
  });
  body.children[0].onclick();
  await settle();
  assert.equal(find(tab(body, 'clinical'), 'mm-tab-dot'), undefined);
  tab(body, 'clinical').onclick();
  assert.doesNotMatch(body.textContent, /无显著差异/);
  assert.match(body.textContent, /皮层下源表未报告 FDR/);
  select(dk, 40, true);
  assert.match(body.textContent, /5 subcortical disorders omit FDR/);
  assert.equal(find(body, 'mm-kde-sort').textContent, 'Effect Size ▾');
  assert.match(rows(body)[0].textContent, /d −1\.73 smaller ★/);
  assert.equal(findAll(rows(body)[0], 'mm-kde-rug').length, 14);
  rows(body)[0].onclick();
  assert.deepEqual(maps, ['enigma_tlel:sv']);
  more(body);
  const unreported = rows(body).filter(row => row.title.includes('FDR unreported'));
  assert.equal(unreported.length, 5);
  assert.ok(unreported.some(row => row.title.includes('p 1.83e-13 (uncorr.)')));
  assert.ok(unreported.every(row => !row.textContent.includes('★')));
  const effects = () => rows(body).map(row => {
    const id = row.dataset.mapId.replace(':', '_');
    return peekProfileAssets(dk).atlas.maps[id][40];
  });
  sort(body);
  assert.equal(find(body, 'mm-kde-sort').textContent, 'Reduction ▾');
  assert.deepEqual(effects(), effects().sort((a, b) => a - b));
  sort(body);
  assert.equal(find(body, 'mm-kde-sort').textContent, 'Increase ▾');
  assert.deepEqual(effects(), effects().sort((a, b) => b - a));
  select(dk, 1);
  assert.equal(find(body, 'mm-kde-sort').textContent, '增厚优先 ▾');
  sort(body);
  assert.equal(find(body, 'mm-kde-sort').textContent, '按效应量 ▾');
  sort(body);
  assert.equal(find(body, 'mm-kde-sort').textContent, '变薄优先 ▾');
});

test('genetics is deferred, revision guarded and shared with the full profile', async t => {
  const gate = Promise.withResolvers();
  const requests = serveProfiles(t, url => url.includes('genes-profile') ? gate.promise : null);
  const maps = [];
  await loadCoreProfileAssets('aal3', () => true);
  const priorRequests = requests.length;
  const { body, select, toggle, drawer } = mountTestCard(enabled, 'aal3', 1, {
    onOpenBrainMap: spec => maps.push(spec),
  });
  toggle(true);
  await settle();
  assert.equal(active(body), 'hierarchy');
  assert.equal(tabs(body).length, 5);
  assert.equal(find(body, 'mm-btn-more').textContent, '查看其余 3 项 ▾');
  more(body);
  tab(body, 'meg').onclick();
  assert.equal(rows(body).length, 4);
  const svg = find(body, 'mm-kde-spark');
  assert.equal(svg.viewBox, '0 0 128 32');
  assert.deepEqual(svg.children.map(node => node.tagName), [
    'defs', 'line', 'path', 'path', 'line', 'line', 'line', 'circle', 'circle',
  ]);
  assert.equal(find(svg, 'mm-kde-line').fill, 'none');
  assert.equal(find(svg, 'mm-kde-point').r, '3.1');
  assert.equal(find(svg, 'mm-kde-halo').r, '5.6');
  assert.equal(find(svg, 'mm-kde-median')['stroke-dasharray'], '2 2');
  assert.equal(requests.length, priorRequests);
  tab(body, 'genetics').onclick();
  assert.match(body.textContent, /正在加载/);
  assert.deepEqual(requests.slice(priorRequests), ['./multimodal/genes-profile/aal3.json']);
  tab(body, 'transmitters').onclick();
  gate.resolve();
  await settle();
  assert.equal(active(body), 'transmitters');
  const { geneProfile } = peekProfileAssets('aal3');
  assert.equal(cachedKdeCount(geneProfile), 0);
  tab(body, 'genetics').onclick();
  assert.equal(cachedKdeCount(geneProfile), 4);
  assert.equal(find(body, 'mm-trust-ok').textContent, 'AHBA · 6 位供体');
  assert.match(find(body, 'mm-trust-ok').title, /原始.*含镜像/);
  assert.equal(findAll(body, 'mm-kde-tag').length, 4);
  rows(body)[0].onclick();
  assert.match(maps[0], /^ahba:/);
  select('aal3', 40);
  assert.equal(find(body, 'mm-trust-warn').textContent, 'AHBA · 仅 1 位供体');
  select('aal3', 92);
  assert.match(find(body, 'mm-trust-warn').textContent, /仅镜像/);
  select('aal3', 113);
  assert.equal(find(body, 'mm-kde-pool').textContent, 'AHBA · 无数据');
  toggle(false);
  // Vermis I–II has neither gene data nor ASL-CBF, despite the cold estimate.
  assert.equal(peekProfileAssets('aal3').atlas.maps.metab_asl_cbf[113], undefined);
  assert.equal(meta(drawer).textContent, '1 维 · 20 项');
  assert.equal((await loadProfileAssets('aal3', () => true)).geneProfile, geneProfile);
  assert.equal(requests.length, priorRequests + 1);
});

test('missing gene asset can retry without losing other tabs or map navigation', async t => {
  const requests = serveProfiles(t, url => {
    if (url.includes('genes-profile')) throw new Error('Unavailable');
  });
  const maps = [];
  const { body } = mountTestCard(savedOpen, 'schaefer200', 1, {
    onOpenFullProfile: null,
    onOpenBrainMap: spec => maps.push(spec),
  });
  body.children[0].onclick();
  await settle();
  assert.equal(requests.at(-1), './multimodal/maps/schaefer200.json');
  assert.ok(requests.every(url => !url.includes('genes-profile')));
  tab(body, 'genetics').onclick();
  await settle();
  assert.equal(find(body, 'quiet').textContent, '加载失败，重试');
  find(body, 'quiet').onclick();
  await settle();
  assert.equal(requests.filter(url => url.includes('genes-profile')).length, 2);
  tab(body, 'transmitters').onclick();
  assert.equal(rows(body).length, 4);
  assert.equal(find(body, 'mm-btn-full'), undefined);
  rows(body)[0].onclick();
  assert.match(maps[0], /^pet_/);
});

test('keyboard selection and dialog loading share the cached core without prefetching genes',
  async t => {
    const requests = serveProfiles(t);
    const atlasId = 'anatomical-mni152';
    const { body, toggle, drawer } = mountTestCard(enabled, atlasId, 1);
    toggle(true);
    await settle();
    const { atlas } = peekProfileAssets(atlasId);
    assert.equal(cachedKdeCount(atlas), 4);
    assert.equal(tab(body, 'hierarchy').tabIndex, 0);
    tab(body, 'hierarchy').onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(active(body), 'transmitters');
    assert.equal(tab(body, 'hierarchy').tabIndex, -1);
    assert.equal(tab(body, 'transmitters').tabIndex, 0);
    assert.ok(!requests.some(url => url.includes('genes-profile')));
    const count = requests.length;
    const result = await loadProfileAssets(atlasId, () => true);
    assert.equal(result.atlas, atlas);
    assert.deepEqual(requests.slice(count), ['./multimodal/genes-profile/anatomical-mni152.json']);
    toggle(false);
    assert.equal(meta(drawer).textContent, '5 维 · 64 项');
    assert.equal(cachedKdeCount(result.geneProfile), 0);
    assert.equal(cachedKdeCount(atlas), 8);
  });
