import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { decodeGeneMatrix, geneExpression } from '../src/multimodal-data.js';
import {
  BILATERAL_MIRRORED_ENIGMA_SV_IDS,
  CEREBELLAR_REFERENCE_PET_IDS,
  ENIGMA_DISORDER_ORDER,
  PET_BARCODE_ORDER,
  buildRegionMultimodalProfile,
  classifyAtlasRegions,
  cachedKdeCount,
  computeKdeCurve,
  computePoolStats,
  evaluateKdePoint,
  formatPoolScope,
  formatSigFigs,
  resolveReferencePool,
  summarizeDonorCoverage,
} from '../src/region-profile-metrics.js';

const root = 'public/multimodal/';
const readAsset = file => JSON.parse(readFileSync(root + file, 'utf8'));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const catalog = readAsset('reference-maps-catalog.json');
const geneIndex = readAsset('genes-index.json');
const dk = readAsset('maps/desikan-killiany.json');
const aal = readAsset('maps/aal3.json');

function atlasLabels(atlasId) {
  if (atlasId !== 'schaefer100') {
    return JSON.parse(readFileSync(`public/atlases/${atlasId}/atlas.json`, 'utf8')).labels;
  }
  const source = readFileSync('public/demo/Schaefer100_labels.txt', 'utf8');
  return source.trim().split(/\r?\n/).map(line => {
    const [id, name] = line.split(/\s+/);
    assert.match(name, /_(LH|RH)_/);
    const hemisphere = name.includes('_LH_') ? 'left' : 'right';
    return { id: Number(id), hemisphere, group: 'cortex' };
  });
}

const dkLabels = atlasLabels(dk.atlasId);
const aalLabels = atlasLabels(aal.atlasId);
const dkProfile = regionId => buildRegionMultimodalProfile({
  catalog, atlas: dk, atlasRegions: dkLabels, regionId,
});

test('both expansion maps cover only right cortical labels and catalog digests match', () => {
  assert.equal(Object.keys(catalog.atlases).length, 9);
  for (const [atlasId, entry] of Object.entries(catalog.atlases)) {
    const bytes = readFileSync(root + entry.file);
    assert.equal(bytes.length, entry.bytes);
    assert.equal(sha256(bytes), entry.sha256);
    const atlas = JSON.parse(bytes);
    const expected = atlasLabels(atlasId)
      .filter(label => label.hemisphere === 'right' && label.group === 'cortex')
      .map(label => String(label.id));
    for (const id of ['org_devexp', 'org_evoexp']) {
      const ids = Object.keys(atlas.maps[id]);
      assert.deepEqual(new Set(ids), new Set(expected), atlasId + ' ' + id);
      if (atlasId === dk.atlasId) assert.ok(ids.length <= 34);
    }
  }
  const { evoExp, devExp } = dkProfile(42).hierarchy;
  assert.equal(evoExp.pool.label, '对比右半球 34 个皮层区');
  assert.equal(formatPoolScope(devExp.pool, true), 'vs 34 right-hemi cortical regions');
  assert.equal(dkProfile(1).hierarchy.evoExp.value, null);
});

test('fine tissue pools depend on valid observations and small groups fall back', () => {
  for (const [atlas, labels, sizes] of [
    [dk, dkLabels, { cortex: 68, subcortex: 14, brainstem: 1 }],
    [aal, aalLabels, { cortex: 86, subcortex: 42, cerebellum: 26, brainstem: 12 }],
  ]) {
    const classification = classifyAtlasRegions(atlas, labels);
    for (const [group, size] of Object.entries(sizes)) {
      const ids = classification.byGroup.get(group);
      assert.equal(ids.size, size);
      const [regionId] = ids;
      const pool = resolveReferencePool(atlas.maps.pet_d2, regionId, classification);
      assert.equal(pool.poolKind, size === 1 ? 'non-cortex' : group);
      assert.equal(pool.poolSize, size === 1 ? 15 : size);
    }
  }
  const inferred = classifyAtlasRegions(dk);
  assert.equal(inferred.byGroup.get('cortex').size, 68);
  assert.equal(inferred.byGroup.get('non-cortex').size, 15);
  assert.equal(dkProfile(83).referencePool.label, '对比 15 个非皮层区');
  const pool = resolveReferencePool(aal.maps.pet_5ht2a, 164, classifyAtlasRegions(aal, aalLabels));
  assert.equal(pool.poolSize, 11);
});

test('MNI brainstem ranks omit cerebellar references only for the ten affected tracers', () => {
  const atlas = readAsset('maps/anatomical-mni152.json');
  const atlasRegions = atlasLabels(atlas.atlasId);
  const { transmitters } = buildRegionMultimodalProfile({
    atlas, catalog, atlasRegions, regionId: 108,
  });
  const filtered = transmitters.filter(item => item.pool.excludeCerebellum);
  assert.deepEqual(new Set(filtered.map(item => item.id)), CEREBELLAR_REFERENCE_PET_IDS);
  for (const [id, rank] of [
    ['pet_5ht1b', 1], ['pet_5ht2a', 1], ['pet_d2', 1], ['pet_5ht1a', 5],
  ]) {
    const item = transmitters.find(target => target.id === id);
    assert.equal(item.percentile, 100 * rank / 15);
    assert.equal(item.pool.label, '对比 15 个非皮层（不含小脑）区');
    assert.equal(formatPoolScope(item.pool, true), 'vs 15 non-cortical (excl. cerebellum) regions');
  }
  assert.equal(transmitters.find(item => item.id === 'pet_dat').pool.poolSize, 43);
  assert.equal(dkProfile(83).transmitters[0].pool.excludeCerebellum, undefined);
});

test('NAT at or below reference cannot become a high or low highlight', () => {
  for (const value of [-0.1, 0, 0.1]) {
    for (const other of [-1, 1]) {
      const values = Object.fromEntries(dkLabels.map(label => [label.id, other]));
      values[1] = value;
      const atlas = { ...dk, maps: { pet_nat: values } };
      const profile = buildRegionMultimodalProfile({
        catalog, atlas, atlasRegions: dkLabels, regionId: 1,
      });
      const nat = profile.transmitters.find(item => item.id === 'pet_nat');
      assert.equal(nat.lowSpecificBinding, value <= 0);
      const { high, low } = profile.extremes;
      assert.equal([...high, ...low].includes(nat), value > 0);
    }
  }
});

test('DAT and VAChT scaled units match the source specification', () => {
  const source = readFileSync('scripts/data/build-reference-maps.py', 'utf8');
  for (const id of ['pet_dat', 'pet_vacht']) {
    const item = catalog.maps.find(entry => entry.id === id);
    assert.equal(item.unit, 'SUVr (scaled a.u.)');
    const spec = source.split(`"id": "${id}"`)[1].split('}')[0];
    assert.ok(spec.includes(`"unit": "${item.unit}"`));
  }
});

test('DK cortical PET ranks exclude nuclei even at the opposite distribution tails', () => {
  for (const [mapId, regionId, mixedRank, corticalRank] of [
    ['pet_5ht2a', 46, 16, 1],
    ['pet_d2', 34, 70, 67],
  ]) {
    const mixed = computePoolStats(dk.maps[mapId], regionId);
    const item = dkProfile(regionId).transmitters.find(item => item.id === mapId);
    assert.equal(mixed.percentile, 100 * mixedRank / 83);
    assert.equal(item.pool.poolSize, 68);
    assert.equal(item.percentile, 100 * corticalRank / 68);
  }
});

test('inclusive empirical ranks, population variance, missing data and precision', () => {
  const values = { a: 0, b: 0, c: 3, d: null, e: NaN, f: Infinity, g: 99 };
  const stats = computePoolStats(values, 'a', ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(stats.percentile, 200 / 3);
  assert.equal(stats.z, -1 / Math.sqrt(2));
  assert.equal(computePoolStats(values, 'd'), null);
  assert.equal(computePoolStats(values, 'a', []), null);
  assert.equal(computePoolStats(values, 'a', ['a', 'b']).z, null);
  assert.equal(formatSigFigs(-0), '0');
  assert.equal(formatSigFigs(-1.23456), '-1.23');
  assert.equal(formatSigFigs(0.00000012345), '1.23e-7');
  assert.equal(formatSigFigs(null), '—');
});

test('ENIGMA distinguishes partial, absent and fully reported FDR coverage', () => {
  const { clinical } = dkProfile(40);
  assert.equal(clinical.hasUnreportedFdr, true);
  assert.equal(clinical.allUnreportedFdr, false);
  const missing = clinical.items.filter(item => item.fdrUnreported);
  assert.deepEqual(missing.map(item => item.disorder), ['scz', 'mdd', 'bd', 'adhd', 'ocd']);
  assert.equal(missing[0].p, 1.83e-13);
  assert.ok(missing.every(item => !item.fdrSignificant));
  assert.equal(dkProfile(5).clinical.hasUnreportedFdr, false);
  const atlas = { ...dk, details: {}, maps: { enigma_scz_sv: { 40: -0.43 } } };
  const profile = () => buildRegionMultimodalProfile({
    catalog, atlas, atlasRegions: dkLabels, regionId: 40,
  });
  assert.equal(profile().clinical.allUnreportedFdr, true);
  atlas.maps = {};
  assert.equal(profile().clinical.allUnreportedFdr, false);
});

test('clinical CT preserves raw zeros and distinguishes suppressed and unavailable errors', () => {
  const profiles = dkLabels.filter(label => label.group === 'cortex')
    .map(label => dkProfile(label.id).clinical);
  assert.equal(profiles.length, 68);
  let fdrZeros = 0;
  let pZeros = 0;
  for (const { metric, items } of profiles) {
    assert.equal(metric, 'ct');
    assert.deepEqual(items.map(item => item.disorder), ENIGMA_DISORDER_ORDER);
    const [, , , adhd, asd, , , tlel] = items;
    assert.equal(adhd.se, null);
    assert.equal(adhd.seSuppressed, true);
    assert.equal(asd.seSuppressed, false);
    assert.equal(adhd.brainMapSpec, 'enigma_adhd:ct');
    assert.ok(Number.isFinite(adhd.percentile) && Number.isFinite(adhd.z));
    if (asd.fdrZeroRaw) {
      assert.equal(asd.fdr, 0);
      assert.equal(asd.fdrSignificant, true);
      fdrZeros += 1;
    }
    if (tlel.pZeroRaw) {
      assert.equal(tlel.p, 0);
      pZeros += 1;
    }
  }
  assert.ok(Object.values(dk.details.enigma_adhd_ct).every(row => !('se' in row)));
  assert.equal(fdrZeros, 8);
  assert.equal(pZeros, 1);
});

test('clinical SV flags mirrored pairs, retains missing counts and hides ranks', () => {
  const expected = ['mdd', 'bd', 'adhd', 'asd', 'ocd'].map(id => `enigma_${id}_sv`);
  assert.deepEqual([...BILATERAL_MIRRORED_ENIGMA_SV_IDS], expected);
  const mirrored = catalog.maps.filter(item => item.bilateralMirroredSv);
  assert.deepEqual(mirrored.map(row => row.id), expected);
  for (const label of dkLabels.filter(label => label.group === 'subcortex')) {
    const { available, metric, items } = dkProfile(label.id).clinical;
    assert.ok(available);
    assert.equal(metric, 'sv');
    assert.equal(items.length, 9);
    assert.deepEqual(items.filter(item => item.bilateralMirrored).map(row => row.mapId), expected);
    assert.ok(items.every(item => item.percentile === null && item.z === null));
    const [scz] = items;
    assert.equal(scz.fdr, null);
    assert.equal(scz.fdrSignificant, false);
    assert.equal(scz.nControls, null);
    assert.equal(scz.nPatients, null);
  }
  assert.equal(dkProfile(83).clinical.available, false);
  const otherAtlas = buildRegionMultimodalProfile({ catalog, atlas: aal, regionId: 1 });
  assert.equal(otherAtlas.clinical.available, false);
});

test('PET includes transporters and excludes reference tracers from cerebellar extremes', () => {
  const expected = [
    'pet_5ht1a', 'pet_5ht1b', 'pet_5ht2a', 'pet_5ht4', 'pet_5ht6', 'pet_5htt',
    'pet_d1', 'pet_d2', 'pet_mglur5', 'pet_m1',
  ];
  assert.deepEqual([...CEREBELLAR_REFERENCE_PET_IDS], expected);
  assert.deepEqual(catalog.maps.filter(item => item.cerebellarRef).map(row => row.id), expected);
  const profile = buildRegionMultimodalProfile({
    catalog, atlas: aal, atlasRegions: aalLabels, regionId: 95,
  });
  const { transmitters, extremes } = profile;
  assert.ok(profile.isCerebellum);
  assert.equal(transmitters.length, 20);
  assert.deepEqual(transmitters.map(item => item.id), PET_BARCODE_ORDER.map(item => item.id));
  assert.deepEqual(transmitters.filter(item => item.cerebellarCaveat).map(row => row.id), expected);
  assert.deepEqual(transmitters.filter(item => item.kind === 'transporter').map(row => row.id),
    ['pet_5htt', 'pet_dat', 'pet_vacht', 'pet_nat']);
  assert.equal(transmitters.at(-1).kind, 'synaptic');
  assert.ok([...extremes.high, ...extremes.low].every(item => !item.cerebellarCaveat));
});

test('PET extremes are bidirectional, capped and never backfilled from ordinary slots', () => {
  const labels = Array.from({ length: 10 }, (_, id) => ({ id, group: 'cerebellum' }));
  const ascending = Object.fromEntries(labels.map(({ id }) => [id, id]));
  const descending = Object.fromEntries(labels.map(({ id }) => [id, -id]));
  const maps = {
    pet_5ht1a: ascending,
    pet_d2: descending,
    pet_dat: ascending,
    pet_nat: ascending,
    pet_vacht: ascending,
    pet_cb1: descending,
    pet_mor: descending,
    pet_kor: descending,
  };
  const profile = regionId => buildRegionMultimodalProfile({
    catalog, atlas: { maps }, atlasRegions: labels, regionId,
  });
  const { extremes, transmitters } = profile(0);
  assert.equal(extremes.high.length, 2);
  assert.equal(extremes.low.length, 2);
  assert.ok(extremes.high.every(item => item.percentile >= 90 && !item.cerebellarRef));
  assert.ok(extremes.low.every(item => item.percentile <= 10 && !item.cerebellarRef));
  assert.equal(transmitters[1].value, null);
  assert.deepEqual(profile(5).extremes, { high: [], low: [] });
});

test('keyed labels without IDs match arrays and summaries name one hierarchy axis', () => {
  const labels = new Map(dkLabels.map(({ id, group }) => [id, { group }]));
  assert.deepEqual(classifyAtlasRegions(dk, labels), classifyAtlasRegions(dk, dkLabels));
  const seen = new Set();
  for (const { id } of dkLabels.filter(label => label.group === 'cortex')) {
    const profile = dkProfile(id);
    const { headline, metaShort } = profile.summary;
    assert.match(headline, /^(高阶联合端|过渡皮层|初级感觉端)（S–A P\d+）/);
    seen.add(headline.split('（')[0]);
    assert.match(metaShort, /^S–A P\d+/);
    assert.doesNotMatch(headline, /T1w|G1 |Gene PC1|MEG τ|\d\.\d{4}/);
  }
  assert.equal(seen.size, 3);
  assert.match(dkProfile(1).summary.headline, /SCZ 变薄 −0\.35/);
  assert.match(dkProfile(35).summary.headline, /体积缩小 −/);
});

test('hierarchy, MEG and metabolism remain independently available', () => {
  const maps = { ...dk.maps };
  delete maps.org_sa_axis;
  delete maps.metab_cmrglc;
  const profile = buildRegionMultimodalProfile({
    catalog, atlas: { ...dk, maps }, atlasRegions: dkLabels, regionId: 1,
  });
  const { hierarchy, meg, metabolism } = profile;
  assert.equal(hierarchy.saAxis.value, null);
  assert.equal(hierarchy.myelin.value, maps.micro_myelin[1]);
  assert.equal(hierarchy.thickness.value, maps.micro_thickness[1]);
  assert.equal(meg.bands.length, 6);
  assert.ok(meg.hasData && meg.bands.every(item => item.pool.poolSize === 68));
  assert.equal(meg.timescale.value, maps.meg_timescale[1]);
  assert.deepEqual(metabolism.items.map(item => item.value), [
    null, maps.metab_cmro2[1], maps.metab_asl_cbf[1], maps.metab_cbv[1],
  ]);
  assert.equal(metabolism.glycolysisContrast, null);
  assert.equal(dkProfile(35).metabolism.subcorticalSingleTrack, true);
  assert.match(profile.summary.headline, /G1 P\d+/);
  assert.doesNotMatch(profile.summary.headline, /T1w|Gene PC1|MEG τ/);
});

test('donor coverage never adds direct donors to the inclusive mirrored count', () => {
  const direct = summarizeDonorCoverage(12, 4, 6);
  assert.equal(direct.tier, 'direct');
  assert.equal(direct.fullText, '原始 12 样本·4 供体｜含镜像 6 供体');
  assert.equal(summarizeDonorCoverage(0, 0, 3, true).fullText, 'Mirrored estimate only (3 donors)');
  assert.equal(summarizeDonorCoverage(0, 0, 0).tier, 'none');
});

test('all 39,520 AHBA values and raw/mirrored coverage match the original matrices', () => {
  let comparisons = 0;
  let regions = 0;
  for (const [atlasId, entry] of Object.entries(geneIndex.atlases)) {
    const bytes = readFileSync(root + entry.file);
    const matrix = decodeGeneMatrix(bytes);
    const geneProfile = readAsset(`genes-profile/${atlasId}.json`);
    assert.equal(geneProfile.schema_version, 1);
    assert.equal(geneProfile.atlasId, atlasId);
    assert.equal(geneProfile.sourceFile, entry.file);
    assert.equal(geneProfile.sourceSha256, entry.sha256);
    assert.equal(sha256(bytes), entry.sha256);
    for (const key of [
      'regionIds', 'scaleMax', 'missingByte', 'rawSampleCounts', 'rawDonorCounts',
      'mirroredDonorCounts',
    ]) {
      assert.deepEqual(geneProfile[key], matrix[key]);
    }
    const atlas = readAsset(`maps/${atlasId}.json`);
    const atlasRegions = atlasLabels(atlasId);
    const sets = geneIndex.geneSets.map(set => geneExpression(matrix, geneIndex, set.genes));
    const markers = geneIndex.featuredGenes.map(marker =>
      geneExpression(matrix, geneIndex, [marker.symbol]),
    );
    assert.equal(geneProfile.geneSets.length, 14);
    assert.equal(geneProfile.markerGenes.length, 12);
    geneProfile.geneSets.forEach((set, index) => {
      const source = geneIndex.geneSets[index];
      assert.equal(set.id, source.id);
      assert.equal(set.declaredCount, source.totalDeclared ?? source.genes.length);
      const matched = source.genes.filter(symbol => geneIndex.genes.includes(symbol));
      assert.equal(set.matchedCount, new Set(matched).size);
    });
    matrix.regionIds.forEach((regionId, position) => {
      regions += 1;
      const { genetics } = buildRegionMultimodalProfile({
        catalog, atlas, atlasRegions, regionId, geneProfile,
      });
      assert.equal(genetics.coverage.rawSamples, matrix.rawSampleCounts[position]);
      assert.equal(genetics.coverage.rawDonors, matrix.rawDonorCounts[position]);
      assert.equal(genetics.coverage.mirroredDonors, matrix.mirroredDonorCounts[position]);
      function compare(actual, rendered, expected) {
        assert.equal(actual, expected, `${atlasId} region ${regionId}`);
        assert.equal(rendered, Number.isNaN(expected) ? null : expected);
        comparisons += 1;
      }
      geneProfile.geneSets.forEach((set, index) => {
        const count = set.validCounts[position];
        const mean = count ? set.codeSums[position] / (matrix.scaleMax * count) : NaN;
        compare(mean, genetics.geneSets[index].mean, sets[index].get(regionId));
      });
      geneProfile.markerGenes.forEach((marker, index) => {
        assert.equal(marker.symbol, geneIndex.featuredGenes[index].symbol);
        const code = marker.codes[position];
        const value = code === matrix.missingByte ? NaN : code / matrix.scaleMax;
        compare(value, genetics.markerGenes[index].value, markers[index].get(regionId));
      });
    });
  }
  assert.equal(regions, 1520);
  assert.equal(comparisons, 39520);
});

test('KDE interpolates quartiles, uses sample SD and limits bandwidth for long tails', () => {
  const values = [1, 2, 3, 4, 5, 6, null, NaN, Infinity, -Infinity, 100];
  const curve = computeKdeCurve(values, values.slice(0, 10).keys());
  assert.equal(curve.n, 6);
  assert.equal(curve.h, 0.95 * (2.5 / 1.34) * Math.pow(6, -0.2));
  const balanced = computeKdeCurve([0, 0, 2, 2]);
  assert.equal(balanced.h, 0.95 * Math.sqrt(4 / 3) * Math.pow(4, -0.2));
  assert.equal(curve.xMin, 1 - 1.25 * curve.h);
  assert.equal(curve.xMax, 6 + 1.25 * curve.h);
  assert.ok(Math.abs(curve.medT - 0.5) < 1e-12);
  assert.equal(curve.norm.length, 45);
  assert.equal(Math.max(...curve.norm.map(point => point.y)), 1);
  assert.ok(curve.norm.every(point => Number.isFinite(point.y) && point.y >= 0));
  const skew = computeKdeCurve([0, 1, 2, 3, 4, 10]);
  assert.equal(skew.h, 0.95 * (2.5 / 1.34) * Math.pow(6, -0.2));
  assert.equal(computeKdeCurve(values).h, 99 * 0.08);
  assert.equal(evaluateKdePoint(curve, -1000).curT, 0.035);
  assert.equal(evaluateKdePoint(curve, 1000).curT, 0.965);
  assert.equal(evaluateKdePoint(computeKdeCurve([1, 2, 2, 3]), 2).rankHigh, 2);
});

test('KDE tolerates missing data, singletons and constants, with rugs up to 20 values', () => {
  assert.equal(computeKdeCurve([null, NaN, Infinity]), null);
  assert.equal(evaluateKdePoint(null, 1), null);
  for (const n of [1, 2, 20, 21]) {
    const curve = computeKdeCurve(Array(n).fill(3));
    assert.equal(curve.rug.length, n <= 20 ? n : 0);
    assert.equal(curve.medT, 0.5);
    assert.equal(curve.norm[22].y, 1);
    assert.ok(curve.norm.every(({ y }, index) => Number.isFinite(y) && (index === 22 || y < 1)));
    assert.equal(evaluateKdePoint(curve, null), null);
    assert.deepEqual(evaluateKdePoint(curve, 3), { curT: 0.5, curY: 1, rankHigh: 1 });
  }
});

test('KDE reuses only the same dataset, metric and pool across regions', () => {
  const atlas = { ...dk };
  const geneProfile = readAsset('genes-profile/desikan-killiany.json');
  const profile = regionId => buildRegionMultimodalProfile({
    atlas, catalog, geneProfile, regionId, atlasRegions: dkLabels,
  });
  const first = profile(1);
  const second = profile(2);
  const nucleus = profile(35);
  assert.equal(cachedKdeCount(atlas), 0);
  assert.equal(cachedKdeCount(geneProfile), 0);
  const curve = first.transmitters[0].getCurve();
  assert.equal(curve, second.transmitters[0].getCurve());
  assert.notEqual(curve, nucleus.transmitters[0].getCurve());
  assert.notEqual(curve, second.transmitters[1].getCurve());
  assert.notEqual(curve, dkProfile(1).transmitters[0].getCurve());
  assert.equal(cachedKdeCount(atlas), 3);
  const point = item => evaluateKdePoint(item.getCurve(), item.value);
  assert.notEqual(point(first.transmitters[0]).curT, point(second.transmitters[0]).curT);
  for (const key of ['geneSets', 'markerGenes']) {
    assert.equal(first.genetics[key][0].getCurve(), second.genetics[key][0].getCurve());
  }
  assert.equal(cachedKdeCount(geneProfile), 2);
  assert.equal(nucleus.clinical.items[0].getCurve().rug.length, 14);
});
