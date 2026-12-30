import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { parseBrainMapSpec, serializeBrainMapSelection } from '../src/brain-maps-ui.js';
import { buildShareUrl, parseDeepLink } from '../src/deep-link.js';
import { createRegionAnalysisUI } from '../src/region-analysis.js';
import { buildRegionMultimodalProfile, formatSigFigs } from '../src/region-profile-metrics.js';
import {
  atlasLabels, createElement, createElementNS, find, findAll, readAsset, serveProfiles, settle,
} from './region-profile-fixtures.mjs';

const dk = 'desikan-killiany';

function mountAnalysis() {
  const elements = {
    regionSummary: createElement('div'),
    regionAnalysis: createElement('div'),
    regionDialog: createElement('dialog'),
    networkScheme: createElement('select'),
    networkFilters: createElement('div'),
    highlightNetwork: createElement('select'),
  };
  elements.networkScheme.value = 'yeo7';
  const dialog = elements.regionDialog;
  const detail = elements.regionAnalysis;
  dialog.append(detail);
  const maps = [];
  const state = { atlasId: dk, id: 5, language: 'zh' };
  const ui = createRegionAnalysisUI({
    document: {
      createElement,
      createElementNS,
      createTextNode: text => text,
      getElementById: id => elements[id],
    },
    getContext: id => ({
      atlasId: state.atlasId, labelId: id, mode: 'volume', source: 'atlas',
    }),
    getRegions: () => [],
    getAtlasRegions: () => atlasLabels(state.atlasId),
    getSelected: () => state.id,
    getLanguage: () => state.language,
    onHighlight() {},
    onOpenBrainMap: spec => maps.push(spec),
    supportsMultimodal: () => true,
  });
  const profile = () => find(dialog, 'mm-dialog-section');
  async function select(id, atlasId = dk) {
    state.atlasId = atlasId;
    state.id = id;
    ui.renderDetails();
    await settle();
    return profile();
  }
  return { ui, state, dialog, detail, profile, maps, select };
}

test('dialog defers requests while closed and drops stale catalog and parcel results', async t => {
  const gate = Promise.withResolvers();
  const requests = serveProfiles(t, url => url.endsWith('catalog.json') ? gate.promise : null);
  const { ui, dialog, profile, select } = mountAnalysis();
  ui.renderDetails();
  assert.deepEqual(requests, []);
  assert.equal(profile(), undefined);
  dialog.open = true;
  ui.renderDetails();
  const stale = profile();
  dialog.open = false;
  gate.resolve();
  await settle();
  assert.deepEqual(requests, ['./multimodal/reference-maps-catalog.json']);
  assert.equal(find(stale, 'mm-dialog-header'), undefined);
  dialog.open = true;
  ui.renderDetails();
  const old = profile();
  await select(95, 'aal3');
  assert.equal(find(old, 'mm-dialog-header'), undefined);
  assert.match(profile().textContent, /小脑/);
  assert.equal(findAll(profile(), 'mm-dialog-reference').length, 10);
  const caveats = findAll(profile(), 'is-caveat');
  assert.equal(caveats.length, 10);
  assert.ok(caveats.every(row => find(row, 'mm-kde-spark').className.includes('is-md')));
  assert.ok(requests.includes('./multimodal/genes-profile/aal3.json'));
  assert.equal(findAll(profile(), 'mm-dialog-disorder').length, 0);
  assert.match(profile().textContent, /Desikan–Killiany 68/);
  assert.ok(requests.every(url => url.endsWith('.json') && !url.includes('genes-index')));
});

test('DK dialog shows ranked PET, cortical tracks, MEG, metabolism, AHBA and clinical data',
  async t => {
    serveProfiles(t);
    const { dialog, detail, select, maps, state, ui, profile } = mountAnalysis();
    dialog.open = true;
    const section = await select(5);
    assert.equal(section.id, 'mmProfile');
    assert.equal(detail.children.at(-2), section);
    assert.match(detail.children.at(-3).textContent, /网络覆盖/);
    assert.match(detail.children.at(-1).textContent, /分析来源/);
    const rows = kind => findAll(section, 'mm-dialog-' + kind);
    const targets = rows('pet');
    assert.match(section.textContent, /任一「脑图 ↗」.*全脑参考图.*当前图谱分区不同/);
    for (const button of rows('map')) {
      assert.match(button.title, /全脑参考分布/);
      if (button.dataset.mapId.startsWith('ahba:')) {
        assert.equal(button['aria-describedby'], 'mmGeneScope');
      }
    }
    const targetText = id => targets.find(row => row.dataset.mapId === id).textContent;
    assert.match(targetText('pet_nat'), /接近参照水平/);
    assert.match(targetText('pet_gabaa'), /受体 \(BZ\)/);
    assert.match(section.textContent, /枕叶为参照.*纹状体外的特异性结合较低/);
    for (const id of ['pet_dat', 'pet_vacht']) {
      assert.match(targetText(id), /SUVr \(scaled a\.u\.\)/);
    }
    assert.equal(targets.length, 20);
    const ranks = targets.map(row => Number(find(row, 'mm-dialog-rank').textContent.slice(1)));
    assert.deepEqual(ranks, [...ranks].sort((left, right) => right - left));
    assert.equal(rows('doi').length, 20);
    assert.ok(rows('doi').every(link => link.href.startsWith('https://doi.org/10.')));
    assert.equal(targets.filter(row => find(row, 'mm-kde-stem')).length, 20);
    for (const kind of ['pet', 'hierarchy', 'meg', 'metabolism', 'set', 'marker']) {
      assert.ok(rows(kind).length);
      for (const row of rows(kind)) {
        const svg = find(row, 'mm-kde-spark');
        assert.equal(svg.namespaceURI, 'http://www.w3.org/2000/svg');
        assert.equal(svg.viewBox, '0 0 156 34');
        const paths = svg.children.filter(child => child.tagName === 'path');
        assert.deepEqual(paths.map(path => path.className), ['mm-kde-area', 'mm-kde-line']);
        assert.equal(paths[1].fill, 'none');
        assert.equal(findAll(svg, 'mm-kde-point').length, 1);
        assert.equal(findAll(svg, 'mm-kde-rug').length, 0);
      }
    }
    const source = buildRegionMultimodalProfile({
      atlas: readAsset('maps/' + dk),
      catalog: readAsset('reference-maps-catalog'),
      atlasRegions: atlasLabels(dk),
      geneProfile: readAsset('genes-profile/' + dk),
      regionId: 5,
    });
    assert.equal(rows('meg').length, 7);
    const delta = source.meg.bands[0];
    assert.ok(rows('meg')[0].textContent.includes(formatSigFigs(delta.value)));
    const rank = find(rows('meg')[0], 'mm-dialog-rank');
    assert.equal(rank.textContent, 'P' + Math.round(delta.percentile));
    assert.equal(find(section, 'mm-bar'), undefined);
    source.genetics.markerGenes.forEach((item, index) => {
      assert.ok(rows('marker')[index].textContent.includes(item.value.toFixed(3)));
      assert.ok(rows('marker')[index].textContent.includes(item.tagZh));
    });
    assert.equal(rows('metabolism').length, 4);
    assert.match(section.textContent, /Δz = .*非实测糖酵解率/);
    assert.equal(rows('marker').length, 12);
    assert.equal(rows('set').length, 14);
    assert.ok(section.textContent.includes(source.genetics.coverage.fullText));
    assert.match(section.textContent, /全脑参考分布·分区体系可能不同/);
    assert.match(section.textContent, /空间基因表达共分布 ≠ 疾病原发定位/);
    source.genetics.geneSets.forEach((item, index) => {
      const row = rows('set')[index];
      assert.ok(row.textContent.includes(item.matchedCount + '/' + item.declaredCount));
      assert.ok(row.textContent.includes(item.mean.toFixed(3)));
    });
    assert.equal(rows('disorder').length, 9);
    source.clinical.items.forEach((item, index) => {
      const row = rows('disorder')[index];
      const interval = find(row, 'mm-dialog-ci');
      assert.equal(Boolean(interval), item.se > 0, item.mapId);
      if (interval) {
        const limit = Number(find(row, 'mm-dot').style.left.slice(0, -1)) - 50;
        const width = 2 * 1.96 * item.se * limit / item.d;
        assert.ok(Math.abs(parseFloat(interval.style.width) - width) < 1e-8);
      }
    });
    assert.match(section.textContent, /ADHD CT.*ASD CT/);
    assert.match(section.textContent, /FDR 0 \(源表记录，精度未知\)/);
    for (const kind of ['pet', 'marker', 'set', 'disorder']) {
      find(rows(kind)[0], 'mm-dialog-map').onclick();
    }
    assert.deepEqual(maps, [
      targets[0].dataset.mapId, 'ahba:DRD2', 'ahba:set_dopamine', 'enigma_scz:ct',
    ]);
    const ignored = { closest: selector => selector.includes('button') };
    targets[0].onclick({ target: ignored });
    targets[0].onclick({ target: { closest: selector => selector.includes('a') } });
    assert.equal(maps.length, 4);
    for (const kind of ['pet', 'hierarchy', 'meg', 'metabolism', 'set', 'marker', 'disorder']) {
      const row = rows(kind)[0];
      row.onclick({ target: row });
      assert.equal(maps.at(-1), row.dataset.mapId);
    }
    const right = await select(42);
    const physical = ['pet', 'hierarchy', 'meg', 'metabolism']
      .flatMap(kind => findAll(right, 'mm-dialog-' + kind));
    assert.equal(physical.length, 40);
    assert.ok(physical.every(row => find(row, 'mm-dialog-value').textContent !== '—'));
    assert.equal(findAll(right, 'mm-dialog-hierarchy').length, 9);
    assert.match(right.textContent, /右半球 34 个皮层区/);
    state.language = 'en';
    ui.languageChanged();
    await settle();
    assert.match(profile().textContent, /Multimodal Region Profile/);
    assert.match(profile().textContent, /Each Map ↗ opens a whole-brain reference map/);
    const zero = await select(29);
    assert.match(zero.textContent, /p 0 \(source zero; precision unspecified\)/);
  });

test('SV forest avoids ranks, reports missing sample sizes and mirrored pairs', async t => {
  serveProfiles(t);
  const { dialog, select } = mountAnalysis();
  dialog.open = true;
  const section = await select(35);
  const disorders = findAll(section, 'mm-dialog-disorder');
  assert.equal(disorders.length, 9);
  assert.equal(findAll(section, 'mm-dialog-forest').length, 9);
  assert.equal(findAll(find(section, 'mm-dialog-pet'), 'mm-kde-rug').length, 14);
  assert.equal(findAll(find(section, 'mm-dialog-metabolism'), 'mm-kde-point').length, 0);
  assert.equal(find(section, 'mm-dialog-metabolism').children[1].children[0]['stroke-dasharray'],
    '3 3');
  assert.match(disorders[0].textContent, /体积缩小 −0\.30.*N 对照 \/ 患者 — \/ —/);
  assert.ok(disorders.every(row => !find(row, 'mm-dialog-rank')));
  assert.match(section.textContent, /左右同值，不作侧化解释/);
  assert.match(section.textContent, /SCZ \/ MDD \/ BD \/ ADHD \/ OCD.*未报告 FDR/);
  assert.match(disorders[0].textContent, /p 0\.514 \(未校正\) · FDR 未报告/);
  assert.equal(disorders.filter(row => row.textContent.includes('FDR 未报告')).length, 5);
  assert.match(section.textContent, /Neurosynth/);
  assert.equal(findAll(section, 'mm-dialog-meg').length, 0);
  const brainstem = await select(83);
  assert.match(brainstem.textContent, /仅原生覆盖/);
  assert.equal(findAll(brainstem, 'mm-dialog-disorder').length, 0);
});

test('profile map resolution precedes dialog close and lens change', async () => {
  // Isolate the actual main.js callback without booting WebGL or the application shell.
  const source = readFileSync('src/main.js', 'utf8');
  const callback = source.match(/async function openBrainMapFromProfile\(mapId\) \{[\s\S]*?\n\}/);
  const calls = [];
  const dialog = {
    open: true,
    close() {
      calls.push('close');
      this.open = false;
    },
  };
  const context = {
    $: id => id === 'regionDialog' ? dialog : null,
    brainMapsUI: {
      async resolveLinkSelection({ mapId }) {
        calls.push(mapId);
        if (mapId === 'invalid') throw new Error('invalid');
        return { id: mapId };
      },
    },
    uiLanguage: 'zh',
    supportsBrainMaps: () => true,
    toast: () => calls.push('toast'),
    setLens: (lens, { mapSelection }) => calls.push(lens + '/' + mapSelection.id),
  };
  const open = runInNewContext('(' + callback[0] + ')', context);
  assert.equal(await open('invalid'), false);
  assert.ok(dialog.open);
  const pending = open('pet_d2');
  assert.ok(dialog.open);
  assert.equal(await pending, true);
  assert.equal(dialog.open, false);
  assert.deepEqual(calls, ['invalid', 'toast', 'pet_d2', 'close', 'maps/pet_d2']);
  calls.length = 0;
  context.supportsBrainMaps = () => false;
  assert.equal(await open('pet_dat'), false);
  assert.deepEqual(calls, ['toast']);
  context.supportsBrainMaps = () => true;
  context.setLens = async () => {
    throw new Error('activation failed');
  };
  assert.equal(await open('pet_dat'), false);
  assert.deepEqual(calls, ['toast', 'pet_dat', 'toast']);
});

test('all 84 distinct profile destinations survive serialization and sharing', () => {
  const catalog = JSON.parse(readFileSync('public/brain-maps/catalog.json', 'utf8'));
  const genes = readAsset('genes-profile/' + dk);
  const specs = [
    ...readAsset('reference-maps-catalog').maps.map(item =>
      item.id.replace(/_(ct|sv)$/, ':$1')),
    ...genes.markerGenes.map(item => 'ahba:' + item.symbol),
    ...genes.geneSets.map(item => 'ahba:' + item.id),
  ];
  assert.equal(new Set(specs).size, 84);
  for (const spec of specs) {
    const selection = parseBrainMapSpec(spec, catalog);
    const mapId = serializeBrainMapSelection(selection, catalog);
    assert.equal(mapId, spec);
    const url = buildShareUrl({ locationHref: 'https://example.org/', lens: 'maps', mapId });
    const link = parseDeepLink(new URL(url).search);
    assert.equal(link.mapId, spec);
    assert.deepEqual(parseBrainMapSpec(link.mapId, catalog), selection);
  }
});
