import assert from 'node:assert/strict';
import {
  atlasLabels, createElement, find, findAll, readAsset, serveProfiles, settle,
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
  supportsRegionMaps,
} from '../src/region-card-modules.js';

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
    document: { createElement, getElementById: id => elements[id] },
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

test('restore waits for intent and closing during catalog load defers both assets', async t => {
  let deliverCatalog;
  const pendingCatalog = new Promise(resolve => {
    deliverCatalog = resolve;
  });
  const requests = serveProfiles(t, url => url.endsWith('catalog.json') ? pendingCatalog : null);
  const { drawer, toggle, storage } = mountTestCard({
    enabled: { multimodal: true },
    open: { multimodal: true },
  });
  toggle(true); // Native toggle dispatched by restoring the saved state.
  assert.deepEqual(requests, []);
  const body = drawer.children[1];
  assert.equal(body.children[0].textContent, '加载剖面');
  body.children[0].onclick();
  toggle(false);
  deliverCatalog();
  await settle();
  assert.deepEqual(requests, ['./multimodal/reference-maps-catalog.json']);
  assert.equal(JSON.parse(storage.get('3d-brain-card-modules-v2')).open.multimodal, false);
  toggle(true);
  await settle();
  assert.deepEqual(requests.slice(1), [
    './multimodal/maps/aal3.json',
    './multimodal/genes-profile/aal3.json',
  ]);
  const pet = find(body, 'mm-fp-pet');
  assert.equal(findAll(pet, 'mm-fp-cell').length, 20);
  assert.equal(findAll(pet, 'is-hatched').length, 10);
  for (const cell of findAll(pet, 'is-hatched')) {
    assert.match(cell.title, /小脑参照区/);
    const name = cell.title.split(' · ')[0];
    assert.ok(!find(pet, 'mm-fp-readout').textContent.includes(name));
  }
  assert.equal(find(body, 'mm-fp-clinical'), undefined);
  assert.match(find(body, 'mm-fp-footnote').textContent, /斜线 PET.*仅原生支持 DK/);
  assert.deepEqual(body.children.filter(child => child.tagName === 'button'),
    [find(body, 'mm-fp-open-dialog')]);
  toggle(false);
  toggle(true);
  assert.equal(requests.length, 3);
});

const savedOpen = { enabled: { multimodal: true }, open: { multimodal: true } };
const dk = 'desikan-killiany';

test('a late DK load cannot overwrite AAL, another region, or a language revision', async t => {
  const gate = Promise.withResolvers();
  const requests = serveProfiles(t, url => url.includes(dk) ? gate.promise : null);
  const { body, select, drawer, opens } = mountTestCard(savedOpen, dk, 35);
  body.children[0].onclick();
  await settle();
  assert.ok(requests.some(url => url.endsWith('genes-profile/' + dk + '.json')));
  select('aal3', 95);
  await settle();
  const summary = find(body, 'mm-fp-summary');
  gate.resolve();
  await settle();
  assert.equal(find(body, 'mm-fp-summary'), summary);
  assert.match(body.textContent, /小脑/);

  select(dk, 35);
  select(dk, 1, true);
  select(dk, 1);
  await settle();
  assert.equal(findAll(body, 'mm-fp-row').length, 6);
  const count = (name, key) => findAll(find(body, 'mm-fp-' + name), key).length;
  assert.equal(count('pet', 'mm-fp-cell'), 20);
  assert.equal(count('meg', 'mm-bar'), 6);
  assert.equal(count('metabolism', 'mm-fp-cell'), 4);
  assert.equal(count('genes', 'mm-fp-cell'), 12);
  assert.match(find(body, 'mm-fp-trust').title, /原始.*含镜像/);
  assert.equal(count('clinical', 'mm-fp-cell'), 9);
  assert.ok(count('clinical', 'mm-fp-fdr') > 0);
  assert.match(find(drawer, 'profile-drawer-meta').textContent, /^S–A P\d+/);
  assert.doesNotMatch(body.textContent, /\d+\.\d{4}/);
  const action = find(body, 'mm-fp-open-dialog');
  assert.equal(action.textContent, '完整多模态剖面 ↗');
  action.onclick();
  assert.equal(opens(), 1);

  select(dk, 42, true);
  assert.equal(find(body, 'mm-fp-target').textContent, '↑5-HT2A P99');
  assert.equal(find(body, 'mm-fp-open-dialog').textContent, 'Full Multimodal Profile ↗');

  select(dk, 35);
  assert.equal(findAll(body, 'mm-fp-row').length, 4);
  assert.equal(find(body, 'mm-fp-hierarchy'), undefined);
  assert.equal(find(body, 'mm-fp-meg'), undefined);
  assert.equal(count('metabolism', 'mm-rail'), 1);
  assert.equal(count('metabolism', 'mm-fp-cell'), 0);
  const clinical = find(body, 'mm-fp-clinical');
  assert.match(clinical.textContent, /体积缩小 −0\.84\*/);
  assert.doesNotMatch(clinical.textContent, /P\d|\bz\b/);
  assert.match(find(body, 'mm-fp-footnote').textContent, /14 个皮层下区.*已隐藏/);
});

test('SV cards distinguish partial FDR coverage and label uncorrected p values', async t => {
  serveProfiles(t);
  const { body, select } = mountTestCard(savedOpen, dk, 38);
  body.children[0].onclick();
  await settle();
  const clinical = () => find(body, 'mm-fp-clinical');
  assert.match(clinical().textContent, /部分未报告 FDR/);
  assert.doesNotMatch(clinical().textContent, /无显著差异/);
  assert.match(find(body, 'mm-fp-footnote').textContent, /5 项 SV 未报告 FDR/);
  select(dk, 38, true);
  assert.match(clinical().textContent, /FDR partial/);
  assert.match(find(body, 'mm-fp-footnote').textContent, /5 SV omit FDR/);
  select(dk, 40, true);
  const cells = findAll(clinical(), 'mm-fp-cell');
  assert.match(cells[0].title, /FDR unreported · p 1\.83e-13 \(uncorr\.\)/);
  assert.equal(cells.filter(cell => cell.title.includes('FDR unreported')).length, 5);
  assert.ok(find(clinical(), 'mm-fp-fdr'));
});

test('missing gene asset preserves the other rows and standalone map navigation', async t => {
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
  assert.ok(requests.some(url => url.endsWith('genes-profile/schaefer200.json')));
  assert.equal(find(body, 'mm-fp-trust').textContent, '无数据');
  assert.equal(findAll(find(body, 'mm-fp-pet'), 'mm-fp-cell').length, 20);
  assert.equal(find(body, 'mm-fp-open-dialog'), undefined);
  find(body, 'mm-fp-open-map').onclick();
  assert.match(maps[0], /^(pet_|metab_)/);
});
