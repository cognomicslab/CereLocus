import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { decodeScalarMap } from '../src/brain-maps-data.js';
import { UI_STRINGS } from '../src/i18n.js';
import { buildShareUrl, parseDeepLink } from '../src/deep-link.js';
import {
  computeValuePercentile,
  createBrainMapsUI,
  parseBrainMapSpec,
  recommendedDisplayMode,
  resolveLegacyBrainMapLink,
  searchBrainMapCatalog,
  serializeBrainMapSelection,
} from '../src/brain-maps-ui.js';
import {
  createCoordSphereController,
  formatMniTriplet,
  SPHERE_RADII_MM,
} from '../src/coord-probe-ui.js';

const catalog = JSON.parse(
  readFileSync(resolve('public/brain-maps/catalog.json'), 'utf8'),
);

test('templates/app.html and docs/index.html expose strictly 3 dock entries under 100 KiB', async () => {
  const templateHtml = await readFile(resolve('templates/app.html'), 'utf8');
  const docsHtml = await readFile(resolve('docs/index.html'), 'utf8');

  assert.ok(
    Buffer.byteLength(docsHtml, 'utf8') < 100 * 1024,
    `docs/index.html must stay < 100 KiB, got ${Buffer.byteLength(docsHtml, 'utf8')}`,
  );

  for (const html of [templateHtml, docsHtml]) {
    const dockMatch = html.match(/<nav id="lensDock"[\s\S]*?<\/nav>/);
    assert.ok(dockMatch, 'Missing #lensDock navigation element');
    const dockIds = [...dockMatch[0].matchAll(/<button[^>]+id="(lens[A-Za-z]+)"/g)]
      .map(match => match[1]);
    assert.deepEqual(dockIds, ['lensRegion', 'lensProbe', 'lensMaps']);
  }
});

test('deep-link parses and serializes map parameter alongside legacy lenses', () => {
  const mapLink = parseDeepLink('?lens=maps&map=pet_d2');
  assert.equal(mapLink.hasDeepLink, true);
  assert.equal(mapLink.lens, 'maps');
  assert.equal(mapLink.mapId, 'pet_d2');

  const nmLink = parseDeepLink('?lens=maps&map=nm22:42');
  assert.equal(nmLink.mapId, 'nm22:42');

  const badMap = parseDeepLink('?lens=maps&map=<script>');
  assert.equal(badMap.mapId, null);

  const shareUrl = buildShareUrl({
    locationHref: 'https://cerelocus.pages.dev/',
    lens: 'maps',
    mapId: 'enigma_scz:ct',
    lang: 'en',
  });
  assert.equal(shareUrl, 'https://cerelocus.pages.dev/?lens=maps&map=enigma_scz%3Act&lang=en');
});

test('brain map spec parser, serializer and legacy lens routing cover all 8 domains', () => {
  const yeoSel = parseBrainMapSpec('yeo7:7', catalog);
  assert.equal(yeoSel.id, 'yeo7');
  assert.equal(yeoSel.highlightNetworkId, 7);
  assert.equal(serializeBrainMapSelection(yeoSel, catalog), 'yeo7:7');

  const nmSel = parseBrainMapSpec('nm22_ic042', catalog);
  assert.equal(nmSel.id, 'nm22');
  assert.equal(nmSel.row, 41);
  assert.equal(serializeBrainMapSelection(nmSel, catalog), 'nm22:42');

  const nsSel = parseBrainMapSpec('neurostore:trm_4aae62e4ad209', catalog);
  assert.equal(nsSel.id, 'neurostore');
  assert.equal(nsSel.row, 0);
  assert.equal(serializeBrainMapSelection(nsSel, catalog), 'neurostore:trm_4aae62e4ad209');

  const geneSel = parseBrainMapSpec('ahba:drd2', catalog);
  assert.equal(geneSel.id, 'ahba');
  assert.equal(geneSel.gene, 'DRD2');
  assert.equal(serializeBrainMapSelection(geneSel, catalog), 'ahba:DRD2');

  const geneSetSel = parseBrainMapSpec('ahba:set_dopamine', catalog);
  assert.equal(geneSetSel.geneSetId, 'set_dopamine');
  assert.equal(serializeBrainMapSelection(geneSetSel, catalog), 'ahba:set_dopamine');

  const enigmaLegacy = parseBrainMapSpec('enigma_scz_sv', catalog);
  assert.equal(enigmaLegacy.id, 'enigma_scz');
  assert.equal(enigmaLegacy.mode, 'sv');
  assert.equal(serializeBrainMapSelection(enigmaLegacy, catalog), 'enigma_scz:sv');

  // Legacy links route seamlessly into unified brain maps.
  const legacyNet = resolveLegacyBrainMapLink(
    { lens: 'network', state: { networkId: 'yeo17:3' } },
    catalog,
  );
  assert.equal(legacyNet.id, 'yeo17');
  assert.equal(legacyNet.highlightNetworkId, 3);

  const legacyFunc = resolveLegacyBrainMapLink(
    { lens: 'function', state: { functionId: 'trm_4aae62e4ad209' } },
    catalog,
  );
  assert.equal(legacyFunc.id, 'neurostore');
  assert.equal(legacyFunc.row, 0);

  const legacyGene = resolveLegacyBrainMapLink({ lens: 'gene' }, catalog);
  assert.equal(legacyGene.id, 'ahba');
  assert.equal(legacyGene.gene, 'DRD2');
});

test('recommendedDisplayMode defaults all maps to solid except explicit ENIGMA SV-only mode', () => {
  const byId = id => catalog.maps.find(item => item.id === id);
  assert.equal(recommendedDisplayMode(byId('yeo7')), 'solid');
  assert.equal(recommendedDisplayMode(byId('meg_alpha')), 'solid');
  assert.equal(recommendedDisplayMode(byId('micro_myelin')), 'solid');
  assert.equal(recommendedDisplayMode(byId('pet_d2')), 'solid');
  assert.equal(recommendedDisplayMode(byId('metab_asl_cbf')), 'solid');
  assert.equal(recommendedDisplayMode(byId('ahba')), 'solid');
  assert.equal(recommendedDisplayMode(byId('enigma_scz'), { mode: 'combined' }), 'solid');
  assert.equal(recommendedDisplayMode(byId('enigma_scz'), { mode: 'ct' }), 'solid');
  assert.equal(recommendedDisplayMode(byId('enigma_scz'), { mode: 'sv' }), 'translucent');
  assert.equal(recommendedDisplayMode(byId('nm22'), { row: 0 }), 'solid');
  assert.equal(recommendedDisplayMode(byId('nm22'), { row: 93 }), 'solid');
});

test('unified brain maps search finds PET, NeuroMark ICs/subdomains, NeuroStore & AHBA genes', () => {
  const geneIndex = { genes: ['DRD1', 'DRD2', 'HTR2A', 'PVALB'] };

  const nmByCode = searchBrainMapCatalog(catalog, 'TN-DM', geneIndex, 'zh');
  assert.ok(nmByCode.some(hit => hit.selection.id === 'nm22' && hit.subtitle === 'TN-DM'));

  const nmByIc = searchBrainMapCatalog(catalog, 'IC 42', geneIndex, 'en');
  assert.ok(nmByIc.some(hit => hit.selection.id === 'nm22' && hit.selection.row === 41));

  const petHits = searchBrainMapCatalog(catalog, '多巴胺', geneIndex, 'zh');
  assert.ok(petHits.some(hit => hit.selection.id === 'pet_d2'));

  const cogHits = searchBrainMapCatalog(catalog, '认知控制', geneIndex, 'zh');
  assert.ok(cogHits.some(hit => hit.selection.id === 'neurostore' && hit.selection.row === 0));

  const geneHits = searchBrainMapCatalog(catalog, 'DRD2', geneIndex, 'zh');
  assert.ok(geneHits.some(hit => hit.selection.id === 'ahba' && hit.selection.gene === 'DRD2'));
});

test('computeValuePercentile ignores NaNs and ranks valid observations accurately', () => {
  const payload = {
    cortexValues: Float32Array.of(NaN, 1, 2, 3, 4, NaN),
    subcortexValues: Float32Array.of(5, 6, 7, 8, 9, 10),
  };
  assert.equal(computeValuePercentile(payload, 1), 10);
  assert.equal(computeValuePercentile(payload, 5), 50);
  assert.equal(computeValuePercentile(payload, 10), 100);
  assert.equal(computeValuePercentile(payload, NaN), null);

  // NeuroStore zero-censored non-significant parcels must return null percentile (never P87).
  const neurostorePayload = {
    isParcellated: true,
    zeroIsNonsignificant: true,
    parcelValues: Float32Array.of(2.5, 4.0, 6.0, 8.0),
    cortexValues: Float32Array.of(0, 0, 0, 2.5, 4.0, 6.0, 8.0),
  };
  assert.equal(computeValuePercentile(neurostorePayload, 0, 'cortex'), null);
  assert.equal(computeValuePercentile(neurostorePayload, 2.5, 'cortex'), 25);
  assert.equal(computeValuePercentile(neurostorePayload, 8.0, 'cortex'), 100);

  // ENIGMA combined mode ranks cortex vs cortical parcels and subcortex vs subcortical nuclei.
  const enigmaCombined = {
    isParcellated: true,
    mode: 'combined',
    entry: { modes: { ct: {}, sv: {} } },
    parcelValues: Float32Array.of(-0.5, -0.3, -0.1, 0.2),
    cortexParcelValues: Float32Array.of(-0.5, -0.3),
    subcortexParcelValues: Float32Array.of(-0.1, 0.2),
    cortexValues: Float32Array.of(-0.5, -0.3, -0.3, -0.3, -0.3, -0.3),
  };
  assert.equal(computeValuePercentile(enigmaCombined, -0.5, 'cortex'), 50);
  assert.equal(computeValuePercentile(enigmaCombined, -0.1, 'subcortex'), 50);
});

test('continuous NeuroStore percentiles pool only significant vertices and nuclei', () => {
  const payload = {
    isParcellated: false,
    zeroIsNonsignificant: true,
    cortexValues: Float32Array.of(0, 0, NaN, 8, 2, 0, -1, Infinity),
    subcortexValues: Float32Array.of(0, 4, NaN, 6),
  };
  assert.equal(computeValuePercentile(payload, 0), null);
  assert.equal(computeValuePercentile(payload, -1), null);
  assert.equal(computeValuePercentile(payload, 2, 'cortex'), 25);
  assert.equal(computeValuePercentile(payload, 4, 'subcortex'), 50);
  assert.equal(computeValuePercentile(payload, 8), 100);
  const precomputed = {
    zeroIsNonsignificant: true,
    positiveValues: Float32Array.of(2, 4, 6, 8),
    get cortexValues() {
      throw new Error('A precomputed distribution should not rescan vertices');
    },
  };
  assert.equal(computeValuePercentile(precomputed, 6), 75);
});

test('coordinate sphere controller commits once per release and drops stale worker responses', async () => {
  assert.deepEqual(SPHERE_RADII_MM, [4, 6, 8, 10]);
  assert.equal(formatMniTriplet([-42.04, -0.01, 24.16]), '-42.0, 0.0, 24.2');

  const resolvers = [];
  const decodeCalls = [];
  const analysisClient = {
    async preloadSphere() {},
    decodeSphere(params) {
      decodeCalls.push(params);
      return new Promise(resolvePromise => {
        resolvers.push(resolvePromise);
      });
    },
  };

  const states = [];
  const controller = createCoordSphereController({
    analysisClient,
    onStateChange: next => states.push(next),
  });

  // Start first commit, wait until it enters decodeSphere, then supersede with second commit.
  const firstPromise = controller.commit([-42, 18, 24]);
  await new Promise(resolveTick => setTimeout(resolveTick, 0));
  const secondPromise = controller.commit([10, -52, 26]);
  await new Promise(resolveTick => setTimeout(resolveTick, 0));
  assert.equal(decodeCalls.length, 2);

  // Resolve stale first response -> must be dropped.
  resolvers[0]({ xyz: [-42, 18, 24], radiusMm: 6, elapsedMs: 3.1, functional: {}, networks: {} });
  assert.equal(await firstPromise, null);
  assert.equal(controller.state.result, null);
  assert.equal(controller.state.status, 'loading');

  // Resolve current second response -> accepted.
  const freshResult = {
    xyz: [10, -52, 26],
    radiusMm: 6,
    elapsedMs: 2.4,
    functional: {},
    networks: {},
  };
  resolvers[1](freshResult);
  assert.deepEqual(await secondPromise, freshResult);
  assert.deepEqual(controller.state.result, freshResult);
  assert.equal(controller.state.status, 'ready');

  // Changing radius triggers exactly one new decode.
  assert.equal(controller.setRadius(8), true);
  await new Promise(resolveTick => setTimeout(resolveTick, 0));
  assert.equal(decodeCalls.length, 3);
  assert.equal(decodeCalls[2].radiusMm, 8);

  // Clearing cancels the in-flight decode so late responses cannot repopulate state.
  controller.clear();
  resolvers[2]({ xyz: [10, -52, 26], radiusMm: 8, elapsedMs: 2.0, functional: {}, networks: {} });
  await new Promise(resolveTick => setTimeout(resolveTick, 0));
  assert.equal(controller.state.status, 'idle');
  assert.equal(controller.state.result, null);
});

test('build publishes brain-maps assets, headers, and NeuroMark / third-party licenses to docs/', async () => {
  const docsCatalog = JSON.parse(await readFile(resolve('docs/brain-maps/catalog.json'), 'utf8'));
  assert.equal(docsCatalog.schemaVersion, 1);
  assert.equal(docsCatalog.categories.length, 8);
  assert.equal(docsCatalog.maps.length, 60);
  assert.equal(
    docsCatalog.maps.find(entry => entry.id === 'neurostore').resolutionKind,
    'vertex-bundle',
  );
  assert.deepEqual(
    await readFile(resolve('docs/brain-maps/neurostore-41.bin.gz')),
    await readFile(resolve('public/brain-maps/neurostore-41.bin.gz')),
  );

  const licenses = await readFile(resolve('docs/THIRD_PARTY_LICENSES.txt'), 'utf8');
  assert.match(licenses, /NeuroMark 2\.2/i);
  assert.match(licenses, /Iraji/i);

  const headers = await readFile(resolve('docs/_headers'), 'utf8');
  assert.match(headers, /\/brain-maps\/\*\.bin\.gz/);
  assert.match(headers, /\/brain-maps\/\*\.json/);
});

function createNetworkFixture({ payload = {}, legend = null, getLanguage } = {}) {
  function element() {
    const classes = new Set();
    return {
      children: [],
      style: {},
      attributes: {},
      dataset: {},
      focus() {},
      listeners: {},
      clientWidth: 300,
      scrollWidth: 900,
      scrollLeft: 0,
      classList: {
        toggle(name, enabled) {
          if (enabled) classes.add(name);
          else classes.delete(name);
        },
        contains: name => classes.has(name),
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
      addEventListener(name, listener) {
        this.listeners[name] = listener;
      },
      scrollBy({ left, behavior }) {
        assert.equal(behavior, 'smooth');
        this.scrollLeft += left;
        this.listeners.scroll();
      },
    };
  }

  const body = element();
  const layer = {
    applyMapData: () => legend,
    setShape() {},
    setDisplayMode() {},
  };
  const ui = createBrainMapsUI({
    document: {
      body,
      createElement: element,
      createTextNode: text => text,
      querySelector: () => null,
      getElementById: () => null,
      addEventListener() {},
    },
    scene: { setBrainMapsMode: () => layer, brainMapsLayer: layer },
    store: { loadCatalog: () => catalog, loadMap: () => payload },
    getLanguage,
  });
  const bar = body.children.find(node => node.id === 'brainMapBar');
  const controls = () => {
    const wrap = bar.children[0].children[0];
    const [prev, pills, next, toggle] = wrap.children;
    return { wrap, prev, pills, next, toggle };
  };
  function textOf(node) {
    return [node.textContent, ...node.children.map(textOf)].join(' ');
  }
  const readText = id => textOf(body.children.find(node => node.id === id));
  return { ui, bar, controls, readText };
}

test('parcel ranks use each cortical parcel once and preserve the unsplit API', async () => {
  const payload = {
    isParcellated: true,
    parcelValues: Float32Array.of(1, 2, 3, 4, 5),
    cortexParcelValues: Float32Array.of(1, 2),
    subcortexParcelValues: Float32Array.of(3, 4, 5),
    cortexValues: Float32Array.of(1, 1, 1, 2),
    subcortexValues: Float32Array.of(5, NaN, 3, 4),
  };
  assert.equal(computeValuePercentile(payload, 1), 20);
  assert.equal(computeValuePercentile(payload, 1, 'cortex'), 50);
  assert.equal(computeValuePercentile(payload, 3, 'subcortex'), 33);
  const { ui, readText } = createNetworkFixture({ payload, getLanguage: () => 'zh' });
  assert.ok(await ui.activate({ id: 'ahba', gene: 'DRD2' }));
  ui.handleHover({ part: 'cortex', value: 1 });
  assert.match(readText('brainMapHoverPill'), /皮层 2 分区第 50 百分位/);
});

test('continuous and parcel maps match nuclei and lobules by structure index', async () => {
  const { structures } = catalog;
  const subcortexValues = Float32Array.from(structures, (_, index) => index + 1);
  for (const isParcellated of [true, false]) {
    const payload = {
      isParcellated,
      cortexValues: Float32Array.of(101, 102, NaN, 102, 103),
      subcortexValues,
      subcortexParcelValues: subcortexValues.slice().sort(),
    };
    const rank = (value, structureGroup) => computeValuePercentile(
      payload, value, 'subcortex', { structureGroup, catalog },
    );
    assert.equal(rank(8, 'subcortex'), 50);
    assert.equal(rank(29, 'cerebellum'), 50);
    assert.equal(rank(5, 'brainstem'), 12);
    assert.equal(rank(8, undefined), 19);
    if (isParcellated) continue;
    assert.equal(computeValuePercentile(payload, 102, 'cortex'), 75);
    assert.equal(computeValuePercentile(payload, 102), 98);
    let language = 'zh';
    const { ui, readText } = createNetworkFixture({ payload, getLanguage: () => language });
    assert.ok(await ui.activate({ id: 'pet_d2' }));
    ui.handleHover({ part: 'cortex', value: 102 });
    assert.match(readText('brainMapHoverPill'), /皮层有效观测第 75 百分位/);
    ui.handleHover({ part: 'subcortex', structureGroup: 'subcortex', value: 8 });
    assert.match(readText('brainMapHoverPill'), /皮层下 14 核团第 50 百分位/);
    ui.handleHover({ part: 'subcortex', structureGroup: 'brainstem', value: 5 });
    assert.match(readText('brainMapHoverPill'), /非皮层（不含小脑）15 结构第 33 百分位/);
    ui.handlePick({ part: 'subcortex', structureGroup: 'cerebellum', value: 29 });
    assert.match(readText('brainMapInfoCard'), /小脑 28 小叶第 50 百分位/);
    language = 'en';
    ui.setLanguage();
    assert.match(readText('brainMapInfoCard'), /50th percentile across 28 cerebellar lobules/);
  }
});

test('brainstem hover uses the same 15 non-cerebellar structures as the MNI profile', async () => {
  const index = catalog.structures.findIndex(item => item.group === 'brainstem');
  const options = { catalog, structureGroup: 'brainstem' };
  for (const [id, expected] of [
    ['pet_5ht1b', 7], ['pet_5ht2a', 7], ['pet_d2', 7], ['pet_5ht1a', 33],
  ]) {
    const entry = catalog.maps.find(item => item.id === id);
    const bytes = readFileSync(resolve('public/brain-maps', entry.file));
    const payload = decodeScalarMap(gunzipSync(bytes));
    const value = payload.subcortexValues[index];
    const rank = settings => computeValuePercentile(payload, value, 'subcortex', settings);
    const unfiltered = rank(options);
    assert.equal(rank({ ...options, mapId: id }), expected);
    assert.equal(rank(options), unfiltered);
    assert.ok(unfiltered > expected);
    payload.id = id;
    assert.equal(rank(options), expected);
    assert.equal(rank({ ...options, mapId: 'pet_nat' }), unfiltered);
    const { ui, readText } = createNetworkFixture({ payload, getLanguage: () => 'en' });
    assert.ok(await ui.activate({ id }));
    ui.handleHover({ part: 'subcortex', structureGroup: 'brainstem', value });
    const ordinal = expected === 7 ? '7th' : '33rd';
    assert.ok(readText('brainMapHoverPill').includes(
      ordinal + ' percentile across 15 non-cortical (excl. cerebellum) structures',
    ));
  }
});

test('a fine group needs five finite observations, including tied values', () => {
  const structures = Array.from({ length: 6 }, () => ({ group: 'subcortex' }));
  structures.push({ group: 'brainstem' });
  const rank = values => computeValuePercentile(
    { subcortexValues: values }, 2, 'subcortex', { structureGroup: 'subcortex', structures },
  );
  assert.equal(rank([1, 2, 2, 3, NaN, NaN, 10]), 60);
  assert.equal(rank([1, 2, 2, 3, 4, NaN, 10]), 60);
  assert.equal(rank([1, 2, 2, 3, NaN, NaN, 0]), 80);
});

test('continuous NeuroStore picker, legend and readouts distinguish cortex and nuclei', async () => {
  let language = 'zh';
  const legend = {
    kind: 'sequential',
    zeroIsNonsignificant: true,
    stops: ['#fff', '#f00'],
    max: 8,
  };
  const { ui, readText } = createNetworkFixture({
    getLanguage: () => language,
    legend,
    payload: {
      isParcellated: false,
      zeroIsNonsignificant: true,
      positiveValues: Float32Array.of(2, 4, 6, 8),
    },
  });
  assert.ok(await ui.activate({ id: 'neurostore', row: 2 }));
  assert.match(readText('brainMapLegend'), /逐顶点连续（6 mm 球核）\+ 43 核团/);
  assert.match(readText('brainMapLegend'), /6 mm 球核正向关联 z/);
  ui.openPicker();
  assert.match(readText('brainMapPicker'), /41 项 · 连续表面/);
  ui.closePicker();
  ui.handleHover({ part: 'cortex', value: 0 });
  assert.match(readText('brainMapHoverPill'), /未通过全皮层 BH-FDR/);
  ui.handleHover({ part: 'subcortex', value: 0 });
  assert.match(readText('brainMapHoverPill'), /未通过核团双重 FDR/);
  ui.handlePick({ part: 'cortex', value: 4 });
  assert.match(readText('brainMapInfoCard'), /显著区域第 50 百分位/);
  language = 'en';
  ui.setLanguage();
  assert.match(readText('brainMapInfoCard'), /50th percentile among significant locations/);
  assert.match(readText('brainMapLegend'), /Continuous vertex-wise \(6 mm\) \+ 43 nuclei/);
  ui.handleHover({ part: 'subcortex', value: 0 });
  assert.match(readText('brainMapHoverPill'), /Below nucleus dual FDR/);
  ui.handleHover({ part: 'cortex', value: 0 });
  assert.match(readText('brainMapHoverPill'), /Below whole-cortex BH-FDR/);
  legend.kind = 'empty';
  ui.setLanguage();
  assert.match(readText('brainMapLegend'), /No locations passed whole-cortex BH-FDR/);
});

test('Yeo 17 keeps scroll and expansion across highlights and resets on map change', async () => {
  const { ui, bar, controls } = createNetworkFixture();
  assert.ok(await ui.activate({ id: 'yeo17' }));
  const { wrap, prev, pills, next, toggle } = controls();
  assert.equal(pills.children.length, 18);
  assert.equal(prev.textContent, '‹');
  assert.equal(next.textContent, '›');
  assert.equal(prev.hidden, true);
  assert.equal(next.hidden, false);
  assert.equal(toggle.attributes['aria-expanded'], 'false');
  next.onclick();
  assert.equal(pills.scrollLeft, 220);
  assert.ok(wrap.classList.contains('has-left'));
  prev.onclick();
  assert.equal(pills.scrollLeft, 0);
  let prevented = false;
  const wheel = { deltaY: 130, deltaX: 0, preventDefault: () => { prevented = true; } };
  pills.listeners.wheel(wheel);
  assert.ok(prevented);
  pills.children[4].onclick();
  assert.equal(controls().pills.scrollLeft, 130);
  controls().toggle.onclick();
  assert.ok(bar.classList.contains('is-expanded'));
  assert.ok(controls().prev.hidden && controls().next.hidden);
  prevented = false;
  controls().pills.listeners.wheel(wheel);
  assert.equal(prevented, false);
  controls().pills.children[5].onclick();
  assert.equal(controls().toggle.attributes['aria-expanded'], 'true');
  controls().toggle.onclick();
  assert.equal(bar.classList.contains('is-expanded'), false);
  assert.equal(controls().pills.scrollLeft, 130);
  controls().toggle.onclick();
  assert.ok(await ui.selectMap({ id: 'yeo7' }));
  assert.equal(bar.classList.contains('is-expanded'), false);
  assert.equal(controls().pills.scrollLeft, 0);
  assert.ok(await ui.selectMap({ id: 'yeo17' }));
  controls().toggle.onclick();
  ui.deactivate();
  assert.ok(await ui.activate());
  assert.equal(controls().toggle.attributes['aria-expanded'], 'false');
});

test('Yeo 7 omits the network expansion button', async () => {
  const { ui, controls } = createNetworkFixture();
  assert.ok(await ui.activate({ id: 'yeo7' }));
  assert.equal(controls().pills.children.length, 8);
  assert.equal(controls().toggle, undefined);
});

test('contralateral action uses bilateral labels and stays outside primary styles', () => {
  for (const key of ['addLeftHemisphere', 'addRightHemisphere']) {
    assert.equal(UI_STRINGS.zh[key], '双侧同源');
    assert.equal(UI_STRINGS.en[key], 'Bilateral');
  }
  assert.equal(UI_STRINGS.zh.addContralateralTitle('右岛叶'), '同时高亮对侧同源脑区：右岛叶');
  assert.equal(
    UI_STRINGS.en.addContralateralTitle('Right insula'),
    'Also highlight contralateral homolog: Right insula',
  );
  const css = readFileSync(resolve('src/taste-workbench.css'), 'utf8');
  const primary = css.match(/Primary Solid Cobalt Ceramic Buttons[\s\S]*?(?=\/\* 3\. Floating)/);
  assert.ok(primary);
  assert.doesNotMatch(primary[0], /#addContralateralBtn/);
});
