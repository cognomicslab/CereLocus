/** Pure, parcel-level statistics shared by the region card and analysis dialog. */
function target(id, group, shortLabel, kind = 'receptor') {
  return { id, group, shortLabel, kind };
}

export const PET_BARCODE_ORDER = [
  target('pet_5ht1a', '5-HT', '5-HT1A'),
  target('pet_5ht1b', '5-HT', '5-HT1B'),
  target('pet_5ht2a', '5-HT', '5-HT2A'),
  target('pet_5ht4', '5-HT', '5-HT4'),
  target('pet_5ht6', '5-HT', '5-HT6'),
  target('pet_5htt', '5-HT', '5-HTT', 'transporter'),
  target('pet_d1', 'DA', 'D1'),
  target('pet_d2', 'DA', 'D2/D3'),
  target('pet_dat', 'DA', 'DAT', 'transporter'),
  target('pet_mglur5', 'Glu·GABA', 'mGluR5'),
  target('pet_gabaa', 'Glu·GABA', 'GABA-A'),
  target('pet_m1', 'ACh', 'M1'),
  target('pet_a4b2', 'ACh', 'α4β2'),
  target('pet_vacht', 'ACh', 'VAChT', 'transporter'),
  target('pet_nat', 'NAT', 'NAT', 'transporter'),
  target('pet_mor', 'Opioid', 'MOR'),
  target('pet_kor', 'Opioid', 'KOR'),
  target('pet_cb1', 'CB1', 'CB1'),
  target('pet_h3', 'H3', 'H3'),
  target('pet_sv2a', 'SV2A', 'SV2A', 'synaptic'),
];

export const CEREBELLAR_REFERENCE_PET_IDS = new Set([
  'pet_5ht1a', 'pet_5ht1b', 'pet_5ht2a', 'pet_5ht4', 'pet_5ht6', 'pet_5htt',
  'pet_d1', 'pet_d2', 'pet_mglur5', 'pet_m1',
]);
export const MEG_BAND_IDS = [
  'meg_delta', 'meg_theta', 'meg_alpha', 'meg_beta', 'meg_gamma1', 'meg_gamma2',
];
export const MEG_TIMESCALE_ID = 'meg_timescale';
export const METABOLISM_IDS = ['metab_cmrglc', 'metab_cmro2', 'metab_asl_cbf', 'metab_cbv'];
export const HIERARCHY_IDS = [
  'org_sa_axis', 'org_fc_grad1', 'org_fc_grad2', 'org_neurosynth_pc1',
  'org_gene_pc1', 'org_evoexp', 'org_devexp',
];
export const MICROSTRUCTURE_IDS = ['micro_myelin', 'micro_thickness'];
export const ENIGMA_DISORDER_ORDER = [
  'scz', 'mdd', 'bd', 'adhd', 'asd', 'ocd', 'epi', 'tlel', '22q',
];
export const BILATERAL_MIRRORED_ENIGMA_SV_IDS = new Set([
  'enigma_mdd_sv', 'enigma_bd_sv', 'enigma_adhd_sv', 'enigma_asd_sv', 'enigma_ocd_sv',
]);

const corticalMaps = ['micro_thickness', 'org_sa_axis', 'micro_myelin', 'metab_cmrglc'];
const tissueNames = {
  cortex: ['皮层', 'cortical'],
  subcortex: ['皮层下', 'subcortical'],
  cerebellum: ['小脑', 'cerebellar'],
  brainstem: ['脑干', 'brainstem'],
  'non-cortex': ['非皮层', 'non-cortical'],
};

export function classifyAtlasRegions(atlas, atlasRegions = null) {
  const groups = new Map();
  const byGroup = new Map(Object.keys(tissueNames).map(group => [group, new Set()]));
  // Atlas label maps carry the parcel ID on the key, not on the label itself.
  const keyedLabels = atlasRegions instanceof Map;
  for (const [key, region] of atlasRegions?.entries() ?? []) {
    const id = keyedLabels ? key : region.id;
    if (byGroup.has(region.group)) groups.set(String(id), region.group);
  }

  for (const values of Object.values(atlas.maps)) {
    for (const id of Object.keys(values)) {
      if (groups.has(id)) continue;
      const cortical = corticalMaps.some(key => Number.isFinite(atlas.maps[key]?.[id]));
      groups.set(id, cortical ? 'cortex' : 'non-cortex');
    }
  }
  for (const [id, group] of groups) byGroup.get(group).add(id);
  return { groups, byGroup };
}

export const MIN_FINE_POOL_SIZE = 5;

export function resolveReferencePool(
  values, regionId, classification, { rightHemiOnly = false, excludeCerebellum = false } = {},
) {
  const { groups, byGroup } = classification;
  let poolKind = groups.get(String(regionId)) ?? 'non-cortex';
  const valid = id => Number.isFinite(values[id]);
  let poolIds = [...byGroup.get(poolKind)].filter(valid);
  if (poolKind === 'non-cortex' || (poolKind !== 'cortex' && poolIds.length < MIN_FINE_POOL_SIZE)) {
    poolKind = 'non-cortex';
    poolIds = Object.keys(values).filter(id => valid(id) && groups.get(id) !== 'cortex');
    if (excludeCerebellum && poolIds.some(id => groups.get(id) === 'cerebellum')) {
      poolIds = poolIds.filter(id => groups.get(id) !== 'cerebellum');
      return { poolIds, poolKind, poolSize: poolIds.length, rightHemiOnly, excludeCerebellum };
    }
  }
  // Expansion maps are restricted to right cortical parcels at build time.
  return { poolIds, poolKind, poolSize: poolIds.length, rightHemiOnly };
}

export function formatPoolScope(pool, english = false) {
  const { poolSize, poolKind, rightHemiOnly } = pool;
  if (pool.excludeCerebellum) {
    return english
      ? `vs ${poolSize} non-cortical (excl. cerebellum) regions`
      : `对比 ${poolSize} 个非皮层（不含小脑）区`;
  }
  const [zh, en] = tissueNames[poolKind];
  if (english) return `vs ${poolSize} ${rightHemiOnly ? 'right-hemi ' : ''}${en} regions`;
  let scope = poolKind === 'cortex' ? '本图谱' : '';
  if (rightHemiOnly) scope = '右半球';
  return `对比${scope} ${poolSize} 个${zh}区`;
}

export function computePoolStats(values, regionId, poolIds = null) {
  const value = values?.[regionId];
  if (!Number.isFinite(value)) return null;

  // Welford's update avoids cancellation and keeps a constant pool's variance exactly zero.
  let mean = 0;
  let sumSquares = 0;
  let count = 0;
  let rank = 0;
  for (const id of poolIds ?? Object.keys(values)) {
    const observation = values[id];
    if (!Number.isFinite(observation)) continue;
    count += 1;
    if (observation <= value) rank += 1;
    const delta = observation - mean;
    mean += delta / count;
    sumSquares += delta * (observation - mean);
  }
  if (!count) return null;
  const variance = sumSquares / count;
  const z = variance > 0 ? (value - mean) / Math.sqrt(variance) : null;
  return { value, percentile: 100 * rank / count, z };
}

// The empirical percentile stays independent of this smoothed, display-only density.
const curvesByDataset = new WeakMap();

export function computeKdeCurve(values, poolIds = Object.keys(values)) {
  const clean = Array.from(poolIds, id => values[id]).filter(Number.isFinite).sort((a, b) => a - b);
  const n = clean.length;
  if (!n) return null;

  function quantile(probability) {
    const index = (n - 1) * probability;
    const lower = Math.floor(index);
    return clean[lower] + (clean[Math.ceil(index)] - clean[lower]) * (index - lower);
  }

  const mean = clean.reduce((sum, value) => sum + value, 0) / n;
  const squares = clean.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const sd = Math.sqrt(squares / Math.max(1, n - 1)) || 1e-6;
  const iqr = quantile(0.75) - quantile(0.25);
  const robustSd = iqr > 0 ? Math.min(sd, iqr / 1.34) : sd;
  const span = Math.max(clean[n - 1] - clean[0], 1e-6);
  const h = Math.max(0.95 * robustSd * Math.pow(n, -0.2), span * 0.08);
  const xMin = clean[0] - h * 1.25;
  const xMax = clean[n - 1] + h * 1.25;
  const constant = clean[0] === clean[n - 1];
  const toT = value => constant ? 0.5 : Math.max(0.035, Math.min(0.965,
    (value - xMin) / (xMax - xMin),
  ));

  function density(x) {
    let sum = 0;
    for (const value of clean) {
      const z = (x - value) / h;
      sum += Math.exp(-0.5 * z * z);
    }
    return sum / (n * h);
  }

  // A centered kernel also works when adding h to a large constant rounds back to itself.
  const grid = Array.from({ length: 45 }, (_, index) => {
    const t = index / 44;
    const z = (t - 0.5) * 2.5;
    const y = constant ? Math.exp(-0.5 * z * z) / h : density(xMin + t * (xMax - xMin));
    return { t, y };
  });
  const peak = Math.max(...grid.map(point => point.y)) || 1;
  const normalizedDensity = value => constant ? 1 : density(value) / peak;
  const median = quantile(0.5);
  return {
    n, h, xMin, xMax, clean, toT, normalizedDensity,
    medT: toT(median),
    medY: normalizedDensity(median),
    norm: grid.map(({ t, y }) => ({ t, y: y / peak })),
    rug: n <= 20 ? clean.map(toT) : [],
  };
}

export function evaluateKdePoint(curve, value) {
  if (!curve || !Number.isFinite(value)) return null;
  let rankHigh = 1;
  for (const observation of curve.clean) {
    if (observation > value) rankHigh += 1;
  }
  return { curT: curve.toT(value), curY: curve.normalizedDensity(value), rankHigh };
}

export function getOrComputeKdeCurve(dataset, mapId, values, pool) {
  let cache = curvesByDataset.get(dataset);
  if (!cache) {
    cache = new Map();
    curvesByDataset.set(dataset, cache);
  }
  const { poolKind, rightHemiOnly, excludeCerebellum, poolSize, poolIds } = pool;
  const signature = [poolKind, !!rightHemiOnly, !!excludeCerebellum, poolSize].join(':');
  const key = `${dataset.atlasId}|${mapId}|${signature}`;
  if (!cache.has(key)) cache.set(key, computeKdeCurve(values, poolIds));
  return cache.get(key);
}

export function cachedKdeCount(dataset) {
  return curvesByDataset.get(dataset)?.size ?? 0;
}

export function formatSigFigs(value, sigFigs = 3) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const rounded = Number(value.toPrecision(sigFigs));
  if (Math.abs(rounded) < 0.001) return rounded.toExponential();
  return String(rounded);
}

export function summarizeDonorCoverage(rawSamples, rawDonors, mirroredDonors, english = false) {
  const counts = { rawSamples, rawDonors, mirroredDonors };
  if (rawDonors > 0) {
    const shortText = english
      ? `Raw ${rawSamples} samples · ${rawDonors} donors`
      : `原始 ${rawSamples} 样本·${rawDonors} 供体`;
    // The mirrored count already includes donors with direct samples.
    const fullText = english
      ? `${shortText} | ${mirroredDonors} w/ mirror`
      : `${shortText}｜含镜像 ${mirroredDonors} 供体`;
    return { ...counts, tier: 'direct', shortText, fullText };
  }
  if (mirroredDonors > 0) {
    const fullText = english
      ? `Mirrored estimate only (${mirroredDonors} donors)`
      : `仅镜像估计（${mirroredDonors} 供体）`;
    return { ...counts, tier: 'mirrored', shortText: fullText, fullText };
  }
  const fullText = english ? 'No valid expression data' : '无有效表达数据';
  return { ...counts, tier: 'none', shortText: fullText, fullText };
}

function describeValues(context, values, dataset, mapId, options) {
  const { regionId, classification, english } = context;
  const pool = resolveReferencePool(values, regionId, classification, options);
  const stats = computePoolStats(values, regionId, pool.poolIds);
  return {
    value: stats?.value ?? null,
    percentile: stats?.percentile ?? null,
    z: stats?.z ?? null,
    // Only visible rows request a fit. Genes share a dataset across decoded value arrays.
    getCurve: () => getOrComputeKdeCurve(dataset, mapId, values, pool),
    pool: { ...pool, label: formatPoolScope(pool, english) },
  };
}

function describeMap(context, id) {
  const rightHemiOnly = id === 'org_evoexp' || id === 'org_devexp';
  const excludeCerebellum = CEREBELLAR_REFERENCE_PET_IDS.has(id)
    && context.tissueGroup !== 'cerebellum';
  const values = context.atlas.maps[id] ?? {};
  const stats = describeValues(context, values, context.atlas, id, {
    rightHemiOnly, excludeCerebellum,
  });
  return { ...context.metadata.get(id), id, ...stats };
}

function buildTransmitters(context) {
  const transmitters = PET_BARCODE_ORDER.map(target => {
    const item = describeMap(context, target.id);
    const cerebellarRef = CEREBELLAR_REFERENCE_PET_IDS.has(target.id);
    const cerebellarCaveat = cerebellarRef && context.tissueGroup === 'cerebellum';
    const lowSpecificBinding = target.id === 'pet_nat'
      && Number.isFinite(item.value) && item.value <= 0;
    return { ...item, ...target, cerebellarRef, cerebellarCaveat, lowSpecificBinding };
  });
  const ranked = transmitters
    .filter(item => !item.cerebellarCaveat && !item.lowSpecificBinding
      && Number.isFinite(item.percentile))
    .sort((left, right) => right.percentile - left.percentile);
  const high = ranked.filter(item => item.percentile >= 90).slice(0, 2);
  const low = ranked.filter(item => item.percentile <= 10).reverse().slice(0, 2);
  return { transmitters, extremes: { high, low } };
}

function buildHierarchy(context) {
  const ids = [...HIERARCHY_IDS, ...MICROSTRUCTURE_IDS];
  const items = ids.map(id => describeMap(context, id));
  const [
    saAxis, fcGrad1, fcGrad2, neurosynthPc1, genePc1, evoExp, devExp, myelin, thickness,
  ] = items;
  return {
    items, saAxis, fcGrad1, fcGrad2, neurosynthPc1, genePc1, evoExp, devExp, myelin, thickness,
  };
}

function buildMeg(context) {
  const bands = MEG_BAND_IDS.map(id => describeMap(context, id));
  const timescale = describeMap(context, MEG_TIMESCALE_ID);
  const hasData = [...bands, timescale].some(item => item.value !== null);
  return { bands, timescale, hasData };
}

function buildMetabolism(context) {
  const items = METABOLISM_IDS.map(id => describeMap(context, id));
  const [glucose, oxygen, flow] = items;
  const subcorticalSingleTrack = context.tissueGroup !== 'cortex' && flow.value !== null &&
    items.filter(item => item.value !== null).length === 1;
  // A descriptive difference in standardized maps, not a measured glycolysis rate.
  const glycolysisContrast = glucose.z !== null && oxygen.z !== null
    ? glucose.z - oxygen.z
    : null;
  return { items, subcorticalSingleTrack, glycolysisContrast };
}

function buildGenetics(context, profile, genePc1) {
  const position = profile && profile.atlasId === context.atlas.atlasId
    ? profile.regionIds.indexOf(Number(context.regionId))
    : -1;
  if (position < 0) {
    const coverage = summarizeDonorCoverage(0, 0, 0, context.english);
    return { available: false, coverage, markerGenes: [], geneSets: [], genePc1 };
  }

  const coverage = summarizeDonorCoverage(
    profile.rawSampleCounts[position],
    profile.rawDonorCounts[position],
    profile.mirroredDonorCounts[position],
    context.english,
  );
  function describeExpression(mapId, readValue) {
    const values = {};
    profile.regionIds.forEach((id, index) => {
      values[id] = readValue(index);
    });
    return describeValues(context, values, profile, mapId);
  }

  const markerGenes = profile.markerGenes.map(({ codes, ...marker }) => {
    const stats = describeExpression(marker.symbol, index =>
      codes[index] === profile.missingByte ? NaN : codes[index] / profile.scaleMax,
    );
    return { ...marker, code: codes[position], ...stats };
  });
  const geneSets = profile.geneSets.map(({ codeSums, validCounts, ...set }) => {
    const stats = describeExpression(set.id, index => validCounts[index]
      ? codeSums[index] / (profile.scaleMax * validCounts[index])
      : NaN,
    );
    return { ...set, ...stats, mean: stats.value, validCount: validCounts[position] };
  });
  return { available: coverage.tier !== 'none', coverage, markerGenes, geneSets, genePc1 };
}

function clinicalDirection(d, metric) {
  if (d === null) return [null, null];
  if (d === 0) return ['组间差值为零', 'Zero group difference'];
  if (metric === 'ct') {
    return d < 0 ? ['患者组皮层较薄', 'Thinner in cases'] : ['患者组皮层较厚', 'Thicker in cases'];
  }
  return d < 0 ? ['患者组体积较小', 'Smaller in cases'] : ['患者组体积较大', 'Larger in cases'];
}

function describeDisorder(context, disorder, metric) {
  const id = 'enigma_' + disorder;
  const mapId = `${id}_${metric}`;
  const item = describeMap(context, mapId);
  const details = context.atlas.details?.[mapId]?.[context.regionId] ?? {};
  const d = item.value;
  const [directionZh, directionEn] = clinicalDirection(d, metric);
  const se = Number.isFinite(details.se) && details.se > 0 ? details.se : null;
  // The build omits all negative ADHD CT errors. Other absent errors may be unreported.
  const seSuppressed = se === null && d !== null && mapId === 'enigma_adhd_ct';
  const p = details.p ?? null;
  const fdr = details.fdr ?? null;
  return {
    id,
    mapId,
    pool: item.pool,
    getCurve: item.getCurve,
    brainMapSpec: `${id}:${metric}`,
    disorder,
    labelZh: item.nameZh?.split(' · ')[0] ?? disorder,
    labelEn: item.nameEn?.split(' · ')[0] ?? disorder.toUpperCase(),
    d,
    se,
    seSuppressed,
    p,
    pZeroRaw: p === 0,
    fdr,
    fdrUnreported: d !== null && fdr === null,
    fdrZeroRaw: fdr === 0,
    fdrSignificant: fdr !== null && fdr < 0.05,
    nControls: details.nControls ?? null,
    nPatients: details.nPatients ?? null,
    bilateralMirrored: BILATERAL_MIRRORED_ENIGMA_SV_IDS.has(mapId),
    directionZh,
    directionEn,
    percentile: metric === 'ct' ? item.percentile : null,
    z: metric === 'ct' ? item.z : null,
    citation: item.citation,
    doi: item.doi,
  };
}

function buildClinical(context) {
  const { atlas, tissueGroup } = context;
  if (atlas.atlasId !== 'desikan-killiany' || !['cortex', 'subcortex'].includes(tissueGroup)) {
    return { available: false, metric: null, items: [] };
  }
  const metric = tissueGroup === 'cortex' ? 'ct' : 'sv';
  const items = ENIGMA_DISORDER_ORDER.map(disorder => describeDisorder(context, disorder, metric));
  const hasUnreportedFdr = items.some(item => item.fdrUnreported);
  const allUnreportedFdr = items.some(item => item.d !== null)
    && items.every(item => item.d === null || item.fdrUnreported);
  return { available: true, metric, items, hasUnreportedFdr, allUnreportedFdr };
}

export const MEG_SYMBOLS = ['δ', 'θ', 'α', 'β', 'γ1', 'γ2'];

export function percentileText(item) {
  return Number.isFinite(item?.percentile) ? 'P' + Math.round(item.percentile) : '—';
}

export function strongestClinicalHit(clinical) {
  return clinical.items.filter(item => item.fdrSignificant && item.d !== null)
    .sort((left, right) => Math.abs(right.d) - Math.abs(left.d))[0];
}

export function signedEffect(value) {
  if (value === 0) return '0';
  // Do not turn a small nonzero group difference into a signed zero.
  const decimals = Math.abs(value) < 0.01 ? 3 : 2;
  return (value < 0 ? '−' : '+') + Math.abs(value).toFixed(decimals);
}

export function clinicalReadout(item, english = false) {
  if (!Number.isFinite(item.d)) return '—';
  if (item.d === 0) return english ? 'Equal 0' : '相同 0';
  const negative = item.d < 0;
  const cortical = item.mapId.endsWith('_ct');
  const decrease = cortical ? ['变薄', 'thinner'] : ['体积缩小', 'smaller'];
  const increase = cortical ? ['增厚', 'thicker'] : ['体积增大', 'larger'];
  const direction = negative ? decrease : increase;
  return direction[english ? 1 : 0] + ' ' + signedEffect(item.d);
}

function hierarchyFeature({ hierarchy, meg }, english) {
  const axes = [
    [hierarchy.saAxis, 'S–A'],
    [hierarchy.fcGrad1, 'G1'],
    [hierarchy.myelin, 'T1w/T2w'],
    [hierarchy.genePc1, 'Gene PC1'],
    [meg.timescale, 'MEG τ'],
  ];
  const axis = axes.find(([item]) => item.percentile !== null);
  if (!axis) return null;
  const [item, name] = axis;
  const short = name + ' ' + percentileText(item);
  // Other maps need not have the polarity of S–A. Report their rank directly.
  if (item !== hierarchy.saAxis) return { short, text: short };
  let pole = english ? 'Mid-hierarchy' : '过渡皮层';
  if (item.percentile >= 75) pole = english ? 'Association pole' : '高阶联合端';
  if (item.percentile <= 25) pole = english ? 'Sensorimotor pole' : '初级感觉端';
  return { short, text: english ? `${pole} (${short})` : `${pole}（${short}）` };
}

export function disorderCode(disorder) {
  if (disorder === 'tlel') return 'TLE-L';
  if (disorder === '22q') return '22q';
  return String(disorder || '').toUpperCase();
}

function buildSummary(profile, english) {
  const { extremes, meg, clinical } = profile;
  const features = [];
  const axis = hierarchyFeature(profile, english);
  if (axis) features.push(axis);

  const pet = [extremes.high[0], extremes.low[0]]
    .filter(Boolean)
    .sort((left, right) => Math.abs(right.percentile - 50) - Math.abs(left.percentile - 50))[0];
  if (pet) {
    const short = (pet.percentile > 50 ? '↑' : '↓') + pet.shortLabel;
    features.push({ short, text: short + ' ' + percentileText(pet) });
  }

  const hit = strongestClinicalHit(clinical);
  const band = meg.bands.filter(item => item.percentile >= 90)
    .sort((left, right) => right.percentile - left.percentile)[0];
  if (hit) {
    const name = disorderCode(hit.disorder);
    const effect = clinicalReadout(hit, english);
    features.push({ short: name + ' ' + signedEffect(hit.d), text: name + ' ' + effect });
  } else if (band) {
    const symbol = MEG_SYMBOLS[meg.bands.indexOf(band)];
    const short = symbol + ' ' + percentileText(band);
    const text = symbol + (english ? ' high ' : ' 占优 ') + percentileText(band);
    features.push({ short, text });
  }
  const fallback = english ? 'No standout features' : '暂无突出特征';
  const text = features.map(feature => feature.text).join(english ? ', ' : '，') || fallback;
  const metaShort = features.slice(0, 2).map(feature => feature.short).join(' · ') || fallback;
  return { headline: text + (english ? '.' : '。'), metaShort };
}

export function buildRegionMultimodalProfile({
  catalog, atlas, geneProfile = null, regionId, atlasRegions = null, english = false,
}) {
  const classification = classifyAtlasRegions(atlas, atlasRegions);
  const tissueGroup = classification.groups.get(String(regionId)) ?? 'non-cortex';
  const metadata = new Map(catalog.maps.map(entry => [entry.id, entry]));
  const context = { atlas, regionId, classification, tissueGroup, metadata, english };
  // The profile scope covers atlas membership. Each map reports its own finite subset.
  const membership = Object.fromEntries([...classification.groups.keys()].map(id => [id, 1]));
  const pool = resolveReferencePool(membership, regionId, classification);
  const referencePool = { ...pool, label: formatPoolScope(pool, english) };
  const hierarchy = buildHierarchy(context);
  const profile = {
    tissueGroup,
    isCortical: tissueGroup === 'cortex',
    isCerebellum: tissueGroup === 'cerebellum',
    referencePool,
    ...buildTransmitters(context),
    hierarchy,
    meg: buildMeg(context),
    metabolism: buildMetabolism(context),
    genetics: buildGenetics(context, geneProfile, hierarchy.genePc1),
    clinical: buildClinical(context),
  };
  return { ...profile, summary: buildSummary(profile, english) };
}
