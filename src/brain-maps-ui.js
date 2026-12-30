/**
 * Non-parcellated Brain Maps UI controller ("从脑图开始" / "Brain Maps").
 *
 * Dynamically mounts a restrained floating map bar, hierarchical 8-domain picker
 * (including NeuroMark 2.2's 105 ICA components across 14 subdomains, NeuroStore 41
 * concepts, 20 PET receptors, MEG, metabolism, gradients, AHBA 15,633 genes, and
 * 9 ENIGMA clinical maps), a scientific legend, hover readout, and pinned info card
 * without adding bytes to `docs/index.html`.
 */

import { CEREBELLAR_REFERENCE_PET_IDS, MIN_FINE_POOL_SIZE } from './region-profile-metrics.js';

const CATEGORY_COLORS = Object.freeze({
  networks: '#3b6cf6',
  cognition: '#d97706',
  receptors: '#c2410c',
  metabolism: '#dc2626',
  electrophysiology: '#0f766e',
  organization: '#7c3aed',
  genes: '#0284c7',
  clinical: '#be123c',
});

const SUBGROUP_LABELS = Object.freeze({
  '5-HT': { zh: '5-HT 血清素系统', en: 'Serotonin (5-HT)' },
  DA: { zh: '多巴胺系统 (DA)', en: 'Dopamine (DA)' },
  'GABA·Glu': { zh: 'GABA 与谷氨酸', en: 'GABA & Glutamate' },
  ACh: { zh: '乙酰胆碱系统 (ACh)', en: 'Acetylcholine (ACh)' },
  'Opioid & Other': { zh: '阿片 · 大麻素 · 组胺 · NE', en: 'Opioid · CB1 · H3 · NET' },
  'Synaptic density': { zh: '突触密度标记 (SV2A)', en: 'Synaptic Density (SV2A)' },
});

const NM22_SUBDOMAIN_LABELS = Object.freeze({
  CB: { zh: '小脑', en: 'Cerebellar' },
  'VI-OT': { zh: '视觉 · 枕颞', en: 'Visual · Occipitotemporal' },
  'VI-OC': { zh: '视觉 · 枕叶', en: 'Visual · Occipital' },
  PL: { zh: '旁边缘', en: 'Paralimbic' },
  'SC-EH': { zh: '皮层下 · 扩展海马', en: 'Subcortical · Ext. Hippocampal' },
  'SC-ET': { zh: '皮层下 · 扩展丘脑', en: 'Subcortical · Ext. Thalamic' },
  'SC-BG': { zh: '皮层下 · 基底节', en: 'Subcortical · Basal Ganglia' },
  SM: { zh: '感觉运动', en: 'Sensorimotor' },
  'HC-IT': { zh: '高级认知 · 岛颞', en: 'Higher Cognition · Insular-Temporal' },
  'HC-TP': { zh: '高级认知 · 颞顶', en: 'Higher Cognition · Temporoparietal' },
  'HC-FR': { zh: '高级认知 · 额叶', en: 'Higher Cognition · Frontal' },
  'TN-CE': { zh: '三重网络 · 中央执行', en: 'Triple Network · Central Executive' },
  'TN-DM': { zh: '三重网络 · 默认模式', en: 'Triple Network · Default Mode' },
  'TN-SA': { zh: '三重网络 · 突显', en: 'Triple Network · Salience' },
});

const FEATURED_GENES = Object.freeze([
  { symbol: 'DRD2', zh: '多巴胺 D2', en: 'Dopamine D2' },
  { symbol: 'HTR2A', zh: '5-HT2A 受体', en: 'Serotonin 5-HT2A' },
  { symbol: 'GABRA1', zh: 'GABA-A α1', en: 'GABA-A α1' },
  { symbol: 'GRIN2B', zh: 'NMDA 受体', en: 'NMDA GluN2B' },
  { symbol: 'PVALB', zh: '小清蛋白中间神经元', en: 'Parvalbumin' },
  { symbol: 'SST', zh: '生长抑素', en: 'Somatostatin' },
  { symbol: 'APOE', zh: '载脂蛋白 E', en: 'Apolipoprotein E' },
  { symbol: 'FOXP2', zh: '语言相关', en: 'Language-linked' },
]);

const GENE_SET_GROUP_LABELS = Object.freeze({
  neurotransmitter: { zh: '神经递质通路', en: 'Neurotransmitter Pathways' },
  celltype: { zh: '细胞类型标志', en: 'Cell-Type Markers' },
  clinical: { zh: '神经退行与临床', en: 'Clinical & Neurodegeneration' },
  cognition: { zh: '认知与演化', en: 'Cognition & Evolution' },
  enigma_gwas: { zh: 'ENIGMA GWAS 风险基因集', en: 'ENIGMA GWAS Risk Gene Sets' },
});

const YEO_CLARIFIED_SHORT_ZH = Object.freeze({
  控制: '额顶控制',
  '显著/腹侧': '腹侧注意/突显',
});

function networkChipLabel(net, english) {
  if (english) return net.short_en || net.name_en;
  const raw = net.short_zh || net.name_zh;
  return YEO_CLARIFIED_SHORT_ZH[raw] || raw;
}

const DEFAULT_SELECTION = Object.freeze({
  id: 'yeo7',
  row: 0,
  mode: 'combined',
  highlightNetworkId: null,
  gene: null,
  geneSetId: null,
});

const sortedValuesCache = new WeakMap();

function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function formatNumber(value, scaleKind) {
  if (!Number.isFinite(value)) return '—';
  const magnitude = Math.abs(value);
  let decimals = 2;
  if (magnitude >= 100) decimals = 1;
  else if (magnitude < 1 && magnitude > 0) decimals = 3;
  const sign = scaleKind === 'diverging' && value > 0 ? '+' : '';
  return sign + value.toFixed(decimals);
}

function formatMni(point) {
  if (!Array.isArray(point) || point.length !== 3) return '—';
  return point.map(axis => Number(axis).toFixed(1)).join(', ') + ' mm';
}

function sortedObservations(sources, positiveOnly = false) {
  const finite = [];
  for (const values of sources) {
    if (!values) continue;
    for (const value of values) {
      if (!Number.isFinite(value) || (positiveOnly && value <= 0)) continue;
      finite.push(value);
    }
  }
  return finite.sort((left, right) => left - right);
}

function sortedStructureGroups(structures, subcortexValues) {
  // Only the unsorted array is aligned to catalog.structures, including missing slots.
  const groups = new Map();
  structures.forEach((structure, index) => {
    const value = subcortexValues[index];
    if (!Number.isFinite(value)) return;
    if (!groups.has(structure.group)) groups.set(structure.group, []);
    groups.get(structure.group).push(value);
  });
  for (const values of groups.values()) values.sort((left, right) => left - right);
  return groups;
}

function getSortedFiniteValues(payload, part, options = {}) {
  if (!payload || payload.cortexLabels) return null;
  if (payload.zeroIsNonsignificant && payload.positiveValues) {
    return { sorted: payload.positiveValues, kind: 'all' };
  }
  const { isParcellated, zeroIsNonsignificant } = payload;
  let cache = sortedValuesCache.get(payload);
  if (!cache) {
    cache = new Map();
    sortedValuesCache.set(payload, cache);
  }
  // NeuroStore uses the original combined distribution of significant locations.
  if (zeroIsNonsignificant || !part) {
    if (!cache.has('all')) {
      let sorted = isParcellated ? payload.parcelValues : null;
      if (!sorted) {
        const sources = [payload.cortexValues, payload.subcortexValues];
        sorted = new Float32Array(sortedObservations(sources, zeroIsNonsignificant));
      }
      cache.set('all', { sorted, kind: 'all' });
    }
    return cache.get('all');
  }
  if (part === 'cortex') {
    if (!cache.has(part)) {
      const parcels = isParcellated ? payload.cortexParcelValues : null;
      const sorted = parcels ?? sortedObservations([payload.cortexValues]);
      cache.set(part, { sorted, kind: part });
    }
    return cache.get(part);
  }

  const structures = options.structures ?? options.catalog?.structures;
  const group = options.structureGroup;
  const mapId = options.mapId ?? payload.id;
  const { subcortexValues } = payload;
  if (group && structures && structures.length === subcortexValues?.length) {
    if (cache.get('structures') !== structures) {
      cache.set('structures', structures);
      cache.set('groups', sortedStructureGroups(structures, subcortexValues));
      cache.delete('non-cortex-no-cb');
    }
    const sorted = cache.get('groups').get(group);
    if (sorted?.length >= MIN_FINE_POOL_SIZE) return { sorted, kind: group };
    if (group !== 'cerebellum' && CEREBELLAR_REFERENCE_PET_IDS.has(mapId)
      && cache.get('groups').has('cerebellum')) {
      const kind = 'non-cortex-no-cb';
      if (!cache.has(kind)) {
        const values = subcortexValues.filter((_, index) =>
          structures[index].group !== 'cerebellum'
        );
        cache.set(kind, { sorted: sortedObservations([values]), kind });
      }
      return cache.get(kind);
    }
  }
  if (!cache.has('non-cortex')) {
    const parcels = isParcellated ? payload.subcortexParcelValues : null;
    const sorted = parcels ?? sortedObservations([subcortexValues]);
    cache.set('non-cortex', { sorted, kind: 'non-cortex' });
  }
  return cache.get('non-cortex');
}

function percentileInPool(sorted, value) {
  if (!sorted?.length || !Number.isFinite(value)) return null;
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sorted[mid] <= value) low = mid + 1;
    else high = mid;
  }
  return clampNumber(Math.round((low / sorted.length) * 100), 0, 100);
}

export function computeValuePercentile(payload, value, part = null, options = {}) {
  if (!Number.isFinite(value) || (payload?.zeroIsNonsignificant && value <= 0)) return null;
  const pool = getSortedFiniteValues(payload, part, options);
  return percentileInPool(pool?.sorted, value);
}

function englishOrdinal(value) {
  if (value >= 11 && value <= 13) return value + 'th';
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] ?? 'th';
  return value + suffix;
}

function formatPercentileLabel(payload, pool, percentile, label) {
  if (percentile === null) return null;
  if (payload.zeroIsNonsignificant) {
    return payload.isParcellated
      ? label(
        `显著脑区第 ${percentile} 百分位`,
        `${percentile}th percentile among significant parcels`,
      )
      : label(
        `显著区域第 ${percentile} 百分位`,
        `${percentile}th percentile among significant locations`,
      );
  }

  const size = pool.sorted.length;
  const scopes = {
    cortex: payload.isParcellated
      ? [`皮层 ${size} 分区`, `${size} cortical parcels`]
      : ['皮层有效观测', 'valid cortical observations'],
    subcortex: [`皮层下 ${size} 核团`, `${size} subcortical nuclei`],
    cerebellum: [`小脑 ${size} 小叶`, `${size} cerebellar lobules`],
    brainstem: [`脑干 ${size} 结构`, `${size} brainstem structures`],
    'non-cortex': [`非皮层 ${size} 结构`, `${size} non-cortical structures`],
    'non-cortex-no-cb': [
      `非皮层（不含小脑）${size} 结构`, `${size} non-cortical (excl. cerebellum) structures`,
    ],
    all: ['全脑有效观测', 'valid brain observations'],
  };
  const [zh, en] = scopes[pool.kind];
  return label(`${zh}第 ${percentile} 百分位`, `${englishOrdinal(percentile)} percentile across ${en}`);
}

export function recommendedDisplayMode(entry, selection = {}) {
  if (!entry) return 'solid';
  // Default every brain map to solid cortex + subcortex; only switch to translucent when
  // the user explicitly selects ENIGMA subcortical-volume-only (SV) mode.
  if (entry.modes && selection.mode === 'sv') {
    return 'translucent';
  }
  return 'solid';
}

export function parseBrainMapSpec(spec, catalog) {
  if (!spec || typeof spec !== 'string') return null;
  const trimmed = spec.trim();
  if (!trimmed) return null;
  const colonIndex = trimmed.indexOf(':');
  const rawId = colonIndex >= 0 ? trimmed.slice(0, colonIndex) : trimmed;
  const rawArg = colonIndex >= 0 ? trimmed.slice(colonIndex + 1).trim() : '';

  const nmComponentMatch = rawId.match(/^nm22_ic(\d{1,3})$/i);
  if (nmComponentMatch) {
    const componentNum = Number(nmComponentMatch[1]);
    if (componentNum >= 1 && componentNum <= 105) {
      return { ...DEFAULT_SELECTION, id: 'nm22', row: componentNum - 1 };
    }
  }

  const maps = catalog?.maps || [];
  const entry = maps.find(item => item.id.toLowerCase() === rawId.toLowerCase());
  if (!entry) {
    // Allow shorthand ENIGMA legacy IDs like enigma_scz_ct or enigma_scz_sv.
    const enigmaMatch = rawId.match(/^(enigma_[a-z0-9]+)_(ct|sv)$/i);
    if (enigmaMatch) {
      const baseEntry = maps.find(item => item.id === enigmaMatch[1].toLowerCase());
      if (baseEntry) {
        return {
          ...DEFAULT_SELECTION,
          id: baseEntry.id,
          mode: enigmaMatch[2].toLowerCase(),
        };
      }
    }
    return null;
  }

  if (entry.networks) {
    const parsedNet = rawArg ? Number(rawArg) : null;
    const validNet = Number.isInteger(parsedNet) &&
      entry.networks.some(net => net.id === parsedNet);
    return {
      ...DEFAULT_SELECTION,
      id: entry.id,
      highlightNetworkId: validNet ? parsedNet : null,
    };
  }

  if (entry.id === 'nm22') {
    const numericArg = Number(rawArg.replace(/^ic/i, ''));
    const row = Number.isInteger(numericArg) && numericArg >= 1 && numericArg <= 105
      ? numericArg - 1
      : 0;
    return { ...DEFAULT_SELECTION, id: 'nm22', row };
  }

  if (entry.id === 'neurostore') {
    let row = 0;
    if (rawArg) {
      const byConcept = entry.concepts?.findIndex(
        concept => concept.id === rawArg ||
          concept.nameEn.toLowerCase() === rawArg.toLowerCase() ||
          concept.nameZh === rawArg,
      );
      if (byConcept >= 0) row = byConcept;
    }
    return { ...DEFAULT_SELECTION, id: 'neurostore', row };
  }

  if (entry.category === 'genes') {
    if (!rawArg) {
      return { ...DEFAULT_SELECTION, id: 'ahba', gene: 'DRD2', geneSetId: null };
    }
    const matchedSet = entry.geneSets?.find(set => set.id === rawArg);
    if (matchedSet) {
      return { ...DEFAULT_SELECTION, id: 'ahba', gene: null, geneSetId: matchedSet.id };
    }
    return { ...DEFAULT_SELECTION, id: 'ahba', gene: rawArg.toUpperCase(), geneSetId: null };
  }

  if (entry.modes) {
    const validMode = ['combined', 'ct', 'sv'].includes(rawArg) ? rawArg : 'combined';
    return { ...DEFAULT_SELECTION, id: entry.id, mode: validMode };
  }

  return { ...DEFAULT_SELECTION, id: entry.id };
}

export function serializeBrainMapSelection(selection, catalog) {
  if (!selection?.id) return null;
  const entry = catalog?.maps?.find(item => item.id === selection.id);
  if (!entry) return selection.id;
  if (entry.networks) {
    return selection.highlightNetworkId != null
      ? `${entry.id}:${selection.highlightNetworkId}`
      : entry.id;
  }
  if (entry.id === 'nm22') {
    const componentNum = (selection.row ?? 0) + 1;
    return `nm22:${componentNum}`;
  }
  if (entry.id === 'neurostore') {
    const concept = entry.concepts?.[selection.row ?? 0];
    return concept ? `neurostore:${concept.id}` : 'neurostore';
  }
  if (entry.category === 'genes') {
    if (selection.geneSetId) return `ahba:${selection.geneSetId}`;
    return `ahba:${selection.gene || 'DRD2'}`;
  }
  if (entry.modes) {
    const mode = selection.mode || 'combined';
    return mode === 'combined' ? entry.id : `${entry.id}:${mode}`;
  }
  return entry.id;
}

export function resolveLegacyBrainMapLink(link, catalog) {
  if (!link) return null;
  if (link.mapId) {
    const parsed = parseBrainMapSpec(link.mapId, catalog);
    if (parsed) return parsed;
  }
  if (link.lens === 'network' || link.state?.networkId) {
    const rawNetwork = link.state?.networkId || '';
    const sep = rawNetwork.indexOf(':');
    if (sep > 0) {
      const schemeId = rawNetwork.slice(0, sep);
      const netArg = rawNetwork.slice(sep + 1);
      const parsed = parseBrainMapSpec(`${schemeId}:${netArg}`, catalog);
      if (parsed) return parsed;
    }
    return { ...DEFAULT_SELECTION, id: 'yeo7' };
  }
  if (link.lens === 'function' || link.state?.functionId) {
    const conceptId = link.state?.functionId || '';
    const parsed = parseBrainMapSpec(conceptId ? `neurostore:${conceptId}` : 'neurostore', catalog);
    return parsed || { ...DEFAULT_SELECTION, id: 'neurostore', row: 0 };
  }
  if (link.lens === 'gene') {
    return { ...DEFAULT_SELECTION, id: 'ahba', gene: 'DRD2', geneSetId: null };
  }
  if (link.lens === 'maps') {
    return { ...DEFAULT_SELECTION, id: 'yeo7' };
  }
  return null;
}

export function searchBrainMapCatalog(catalog, query, geneIndex = null, lang = 'zh') {
  const term = String(query || '').trim().toLowerCase();
  if (!term || !catalog) return [];
  const hits = [];
  const english = lang === 'en';
  const categoryNameById = new Map(
    catalog.categories.map(cat => [cat.id, english ? cat.nameEn : cat.nameZh]),
  );

  for (const entry of catalog.maps) {
    const catLabel = categoryNameById.get(entry.category) || entry.category;
    if (entry.id === 'nm22') {
      for (let index = 0; index < (entry.components || []).length; index += 1) {
        const comp = entry.components[index];
        const sdLabel = NM22_SUBDOMAIN_LABELS[comp.subdomain];
        const haystack = [
          comp.id,
          `ic ${comp.component}`,
          `ic${comp.component}`,
          comp.subdomain,
          comp.nameZh,
          comp.nameEn,
          sdLabel?.zh,
          sdLabel?.en,
          'neuromark',
        ].join(' ').toLowerCase();
        if (haystack.includes(term)) {
          hits.push({
            category: 'networks',
            categoryLabel: `${catLabel} · NeuroMark 2.2`,
            title: english ? comp.nameEn : comp.nameZh,
            subtitle: comp.subdomain,
            selection: { ...DEFAULT_SELECTION, id: 'nm22', row: index },
          });
        }
      }
      continue;
    }

    if (entry.id === 'neurostore') {
      for (let index = 0; index < (entry.concepts || []).length; index += 1) {
        const concept = entry.concepts[index];
        const haystack = [concept.id, concept.nameZh, concept.nameEn, 'neurostore']
          .join(' ')
          .toLowerCase();
        if (haystack.includes(term)) {
          hits.push({
            category: 'cognition',
            categoryLabel: catLabel,
            title: english ? concept.nameEn : concept.nameZh,
            subtitle: english
              ? `${concept.studyCount} studies`
              : `${concept.studyCount} 篇文献`,
            selection: { ...DEFAULT_SELECTION, id: 'neurostore', row: index },
          });
        }
      }
      continue;
    }

    if (entry.category === 'genes') {
      for (const geneSet of entry.geneSets || []) {
        const haystack = [geneSet.id, geneSet.nameZh, geneSet.nameEn, geneSet.group]
          .join(' ')
          .toLowerCase();
        if (haystack.includes(term)) {
          hits.push({
            category: 'genes',
            categoryLabel: catLabel,
            title: english ? geneSet.nameEn : geneSet.nameZh,
            subtitle: english
              ? `${geneSet.genes.length} genes`
              : `${geneSet.genes.length} 个基因`,
            selection: { ...DEFAULT_SELECTION, id: 'ahba', gene: null, geneSetId: geneSet.id },
          });
        }
      }
      continue;
    }

    const haystack = [
      entry.id,
      entry.nameZh,
      entry.nameEn,
      entry.tracer,
      entry.subgroup,
      entry.citation,
      entry.unit,
    ].filter(Boolean).join(' ').toLowerCase();
    if (haystack.includes(term)) {
      hits.push({
        category: entry.category,
        categoryLabel: catLabel,
        title: english ? entry.nameEn : entry.nameZh,
        subtitle: entry.tracer || entry.unit || '',
        selection: {
          ...DEFAULT_SELECTION,
          id: entry.id,
          mode: entry.defaultMode || 'combined',
        },
      });
    }
  }

  if (geneIndex?.genes?.length) {
    const prefixGenes = [];
    const partialGenes = [];
    for (const symbol of geneIndex.genes) {
      const lower = symbol.toLowerCase();
      if (lower.startsWith(term)) {
        prefixGenes.push(symbol);
        if (prefixGenes.length >= 24) break;
      } else if (partialGenes.length < 16 && lower.includes(term)) {
        partialGenes.push(symbol);
      }
    }
    const geneCatLabel = categoryNameById.get('genes') || 'AHBA';
    for (const symbol of prefixGenes.concat(partialGenes).slice(0, 24)) {
      hits.push({
        category: 'genes',
        categoryLabel: geneCatLabel,
        title: symbol,
        subtitle: english ? 'AHBA single gene (z)' : 'AHBA 单基因相对表达 (z)',
        selection: { ...DEFAULT_SELECTION, id: 'ahba', gene: symbol, geneSetId: null },
      });
    }
  }

  return hits.slice(0, 60);
}

export function createBrainMapsUI({
  document,
  window,
  scene,
  store,
  getLanguage = () => 'zh',
  onNotice = () => {},
  onTick = () => {},
  onMapChange = () => {},
  onStateChange = () => {},
}) {
  const isEnglish = () => getLanguage() === 'en';
  const label = (zh, en) => (isEnglish() ? en : zh);
  const make = (tag, className = '', text = '') => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const makeButton = (text, onClick, className = '') => {
    const button = make('button', className, text);
    button.type = 'button';
    button.onclick = onClick;
    return button;
  };

  let active = false;
  let netBarExpanded = false;
  let netBarScrollLeft = 0;
  let lastNetMapId = null;
  let netPills = null;
  let netObserver = null;
  let pickerOpen = false;
  let catalog = null;
  let geneIndex = null;
  let geneIndexLoading = false;
  let selection = { ...DEFAULT_SELECTION };
  let activePayload = null;
  let activeLegend = null;
  let displayMode = 'solid';
  let shape = 'pial';
  let pinnedHit = null;
  let loadError = null;
  let lastFailedSelection = null;
  let loadRevision = 0;
  let searchQuery = '';
  let expandedCategory = 'networks';
  let nm22Expanded = false;
  let expandedSubdomain = '';
  const parcelLabelMaps = new Map();

  function syncFlatmapFlag() {
    if (document.body?.dataset) {
      document.body.dataset.flatmap = String(Boolean(active && shape === 'flat'));
    }
  }

  function ensureParcelLabels(scheme) {
    if (!scheme || parcelLabelMaps.has(scheme) || !store?.loadParcelLabels) return;
    parcelLabelMaps.set(scheme, null);
    store.loadParcelLabels(scheme)
      .then(labelMap => {
        parcelLabelMaps.set(scheme, labelMap);
        if (active && pinnedHit?.parcelScheme === scheme) renderInfoCard();
      })
      .catch(() => {
        parcelLabelMaps.delete(scheme);
      });
  }

  function formatParcelLocation(hit) {
    if (!hit?.parcelId) return label('皮层分区', 'Cortical parcel');
    const schemeTag = hit.parcelScheme === 'desikanKilliany' ? 'DK' : 'Glasser';
    const labelMap = parcelLabelMaps.get(hit.parcelScheme);
    const meta = labelMap?.get(hit.parcelId);
    if (meta) {
      const name = isEnglish() ? meta.nameEn : (meta.nameZh || meta.nameEn);
      if (name) return `${name} (${schemeTag} #${hit.parcelId})`;
    }
    return `${schemeTag} #${hit.parcelId}`;
  }

  const appRoot = document.querySelector('.spatial-app') || document.body;
  const dockStack = document.querySelector('.spatial-dock-stack') || appRoot;
  const lensDock = document.getElementById('lensDock');

  // Floating picker panel (expands upward above #brainMapBar).
  const picker = make('section', 'brain-map-picker');
  picker.id = 'brainMapPicker';
  picker.setAttribute('role', 'dialog');
  picker.setAttribute('aria-label', '选择脑图');
  picker.hidden = true;

  const pickerHead = make('div', 'brain-map-picker-head');
  const searchInput = make('input', 'brain-map-search');
  searchInput.id = 'brainMapSearch';
  searchInput.type = 'search';
  searchInput.autocomplete = 'off';
  const pickerCloseBtn = makeButton('×', () => closePicker({ restoreFocus: true }), 'quiet brain-map-picker-close');
  pickerHead.append(searchInput, pickerCloseBtn);

  const pickerBody = make('div', 'brain-map-picker-body');
  picker.append(pickerHead, pickerBody);

  // Compact single-row map bar floating directly above the 3-entry dock.
  const bar = make('div', 'dock-substrip brain-map-bar');
  bar.id = 'brainMapBar';
  bar.hidden = true;

  const selectBtn = document.getElementById('lensMaps');
  const barControls = make('div', 'brain-map-bar-controls');
  bar.append(barControls);

  // Hover readout pill floating above the map bar.
  const hoverPill = make('div', 'dock-substrip brain-map-hover-pill');
  hoverPill.id = 'brainMapHoverPill';
  hoverPill.setAttribute('aria-live', 'polite');
  hoverPill.hidden = true;

  if (lensDock && lensDock.parentElement === dockStack) {
    dockStack.insertBefore(picker, lensDock);
    dockStack.insertBefore(hoverPill, lensDock);
    dockStack.insertBefore(bar, lensDock);
  } else {
    dockStack.append(picker, hoverPill, bar);
  }

  // Bottom-left scientific legend card.
  const legendCard = make('section', 'heat-legend brain-map-legend');
  legendCard.id = 'brainMapLegend';
  legendCard.hidden = true;
  appRoot.append(legendCard);

  // Left lightweight pinned readout card.
  const infoCard = make('aside', 'floating-card brain-map-info-card');
  infoCard.id = 'brainMapInfoCard';
  infoCard.hidden = true;
  appRoot.append(infoCard);

  function currentEntry() {
    return catalog?.maps?.find(item => item.id === selection.id) || null;
  }

  function getActiveSummary() {
    const entry = currentEntry();
    let title = activeMapDisplayTitle();
    if (entry?.id === 'nm22') title = title.replace(/ · [^·]+ · /, ' · ');
    return { title, color: CATEGORY_COLORS[entry?.category] || 'var(--accent)' };
  }

  function getStageState() {
    const entry = currentEntry();
    if (!active || !entry || !activePayload) return null;
    const isSvOnly = Boolean(entry.modes && selection.mode === 'sv');
    const isCtOnly = Boolean(entry.modes && selection.mode === 'ct');
    return {
      displayMode,
      shape,
      hasSubcortex: Boolean(entry.hasSubcortex && !isCtOnly),
      hasCortex: !isSvOnly,
      hasFlat: Boolean(scene?.brainMapsLayer?.hasFlatGeometry),
    };
  }

  function activeMapDisplayTitle(entry = currentEntry(), sel = selection) {
    if (!entry) return label('正在载入脑图…', 'Loading brain maps…');
    if (entry.id === 'nm22') {
      const comp = entry.components?.[sel.row ?? 0];
      return comp
        ? (isEnglish() ? comp.nameEn : comp.nameZh)
        : (isEnglish() ? entry.nameEn : entry.nameZh);
    }
    if (entry.id === 'neurostore') {
      const concept = entry.concepts?.[sel.row ?? 0];
      return concept
        ? (isEnglish() ? concept.nameEn : concept.nameZh)
        : (isEnglish() ? entry.nameEn : entry.nameZh);
    }
    if (entry.category === 'genes') {
      if (sel.geneSetId) {
        const geneSet = entry.geneSets?.find(item => item.id === sel.geneSetId);
        if (geneSet) return isEnglish() ? geneSet.nameEn : geneSet.nameZh;
      }
      return `${sel.gene || 'DRD2'} · ${label('基因表达', 'Gene Expression')}`;
    }
    if (entry.modes && sel.mode && sel.mode !== 'combined' && entry.modes[sel.mode]) {
      const sub = entry.modes[sel.mode];
      return isEnglish() ? sub.nameEn : sub.nameZh;
    }
    return isEnglish() ? entry.nameEn : entry.nameZh;
  }

  function resolutionBadgeText(entry) {
    if (!entry) return '';
    if (entry.resolutionKind === 'vertex-label') {
      return label('逐顶点网络标签', 'Vertex-wise network labels');
    }
    if (entry.resolutionKind === 'vertex') {
      if (entry.nativeSpace === 'fsLR 4k') {
        return label('逐顶点连续 · 原始 fsLR 4k', 'Continuous · native fsLR 4k');
      }
      return label('逐顶点连续表面', 'Vertex-wise continuous');
    }
    if (entry.id === 'nm22') {
      return label('分区均值 · Glasser 360 + 43 核团', 'Parcel mean · Glasser 360 + 43 nuclei');
    }
    if (entry.id === 'neurostore') {
      if (entry.resolutionKind === 'vertex-bundle') {
        return label('逐顶点连续（6 mm 球核）+ 43 核团', 'Continuous vertex-wise (6 mm) + 43 nuclei');
      }
      return label('分区统计 · Glasser 360 + 43 核团', 'Parcel stats · Glasser 360 + 43 nuclei');
    }
    if (entry.resolutionKind === 'parcel-dk') {
      return label('分区统计 · DK 68 + 14 皮层下核团', 'Parcel stats · DK 68 + 14 subcortical');
    }
    if (entry.resolutionKind === 'ahba-sparse') {
      return label('AHBA 供体采样 · Glasser + 43 核团', 'AHBA donor parcels · Glasser + 43 nuclei');
    }
    return '';
  }

  function ensureGeneIndexLoaded() {
    if (geneIndex || geneIndexLoading || !store?.loadGeneIndex) return;
    geneIndexLoading = true;
    store.loadGeneIndex()
      .then(loaded => {
        geneIndex = loaded;
        geneIndexLoading = false;
        if (pickerOpen && (searchQuery || expandedCategory === 'genes')) {
          renderPickerBody();
        }
      })
      .catch(() => {
        geneIndexLoading = false;
      });
  }

  function setDisplayMode(nextMode) {
    if (!scene?.brainMapsLayer) return;
    const entry = currentEntry();
    const isSvOnly = Boolean(entry?.modes && selection.mode === 'sv');
    const hasSubcortex = Boolean(entry?.hasSubcortex && !(entry.modes && selection.mode === 'ct'));
    if (nextMode === 'solid' && isSvOnly) return;
    if (nextMode !== 'solid' && (!hasSubcortex || shape === 'flat')) return;
    displayMode = nextMode;
    if (nextMode !== 'solid' && shape !== 'pial') {
      shape = 'pial';
    }
    scene.brainMapsLayer.setDisplayMode(displayMode);
    shape = scene.brainMapsLayer.shape;
    displayMode = scene.brainMapsLayer.displayMode;
    syncFlatmapFlag();
    onTick();
    renderBar();
    renderLegend();
    onMapChange();
  }

  function setShape(nextShape) {
    const layer = scene?.brainMapsLayer;
    if (!layer) return;
    const entry = currentEntry();
    const isSvOnly = Boolean(entry?.modes && selection.mode === 'sv');
    if (isSvOnly && nextShape !== 'pial') return;
    if (nextShape === 'flat' && !layer.hasFlatGeometry) return;
    layer.setShape(nextShape);
    shape = layer.shape;
    displayMode = layer.displayMode;
    syncFlatmapFlag();
    onTick();
    renderBar();
    renderLegend();
    onMapChange();
  }

  function makeSegmentedGroup(items, activeValue, onSelect, ariaLabel) {
    const group = make('div', 'brain-map-seg');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', ariaLabel);
    for (const item of items) {
      const pressed = item.value === activeValue;
      const btn = makeButton(item.label, () => {
        if (item.value !== activeValue) onSelect(item.value);
      }, pressed ? 'brain-map-seg-btn active' : 'brain-map-seg-btn');
      btn.setAttribute('aria-pressed', String(pressed));
      if (item.title) btn.title = item.title;
      group.append(btn);
    }
    return group;
  }

  function mountNetworkBar(pills, count, activePill) {
    netPills = pills;
    const wrap = make('div', 'brain-map-net-wrap');
    const scroll = left => pills.scrollBy({ left, behavior: 'smooth' });
    const prev = makeButton('‹', () => scroll(-220), 'brain-map-net-nav prev');
    const next = makeButton('›', () => scroll(220), 'brain-map-net-nav next');
    prev.setAttribute('aria-label', label('向左滚动网络', 'Scroll networks left'));
    next.setAttribute('aria-label', label('向右滚动网络', 'Scroll networks right'));
    prev.hidden = true;
    next.hidden = true;
    wrap.append(prev, pills, next);

    if (count > 8) {
      const title = netBarExpanded
        ? label('收起', 'Collapse')
        : label(`展开 (${count})`, `All (${count})`);
      const toggle = makeButton(title, () => {
        if (!netBarExpanded) netBarScrollLeft = pills.scrollLeft;
        netBarExpanded = !netBarExpanded;
        renderBar();
        onTick();
      }, 'brain-map-net-expand');
      toggle.setAttribute('aria-expanded', String(netBarExpanded));
      wrap.append(toggle);
    }
    barControls.append(wrap);

    function syncEdges() {
      if (netPills !== pills) return;
      const remaining = pills.scrollWidth - pills.clientWidth - pills.scrollLeft;
      const hasLeft = !netBarExpanded && pills.scrollLeft > 1;
      const hasRight = !netBarExpanded && remaining > 1;
      wrap.classList.toggle('has-left', hasLeft);
      wrap.classList.toggle('has-right', hasRight);
      prev.hidden = !hasLeft;
      next.hidden = !hasRight;
    }

    pills.addEventListener('wheel', event => {
      if (netBarExpanded || pills.scrollWidth <= pills.clientWidth + 1) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      event.preventDefault();
      pills.scrollLeft += event.deltaY;
    }, { passive: false });
    pills.addEventListener('scroll', () => {
      if (netPills !== pills || netBarExpanded) return;
      netBarScrollLeft = pills.scrollLeft;
      syncEdges();
    });

    function restorePosition() {
      if (netPills !== pills) return;
      if (!netBarExpanded) pills.scrollLeft = netBarScrollLeft;
      syncEdges();
      const bounds = pills.getBoundingClientRect?.();
      const target = activePill?.getBoundingClientRect?.();
      if (!bounds || !target) return;
      const outsideX = target.left < bounds.left || target.right > bounds.right;
      const outsideY = target.top < bounds.top || target.bottom > bounds.bottom;
      if (outsideX || outsideY) {
        activePill.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      }
    }

    if (window?.requestAnimationFrame) window.requestAnimationFrame(restorePosition);
    else restorePosition();
    if (window?.ResizeObserver) {
      netObserver = new window.ResizeObserver(syncEdges);
      netObserver.observe(pills);
    }
  }

  function renderBar() {
    const entry = currentEntry();
    netObserver?.disconnect();
    netObserver = null;
    netPills = null;
    if (!active || entry?.id !== lastNetMapId) {
      netBarExpanded = false;
      netBarScrollLeft = 0;
      lastNetMapId = active ? entry?.id : null;
    }
    bar.classList.toggle('is-expanded', Boolean(entry?.networks?.length > 8 && netBarExpanded));
    bar.hidden = !active || !(entry?.networks || entry?.modes);
    onStateChange();
    barControls.replaceChildren();
    if (bar.hidden) return;

    // Network maps: compact scrollable pills for single-network spotlight.
    if (entry.networks) {
      const pills = make('div', 'brain-map-net-pills');
      pills.setAttribute('role', 'group');
      pills.setAttribute('aria-label', label('高亮网络', 'Highlight network'));

      const allActive = selection.highlightNetworkId == null;
      const allBtn = makeButton(
        label('全部', 'All'),
        () => applyHighlightNetwork(null),
        allActive ? 'brain-map-net-pill active' : 'brain-map-net-pill',
      );
      allBtn.setAttribute('aria-pressed', String(allActive));
      pills.append(allBtn);
      let activePill = null;

      for (const net of entry.networks) {
        const netActive = selection.highlightNetworkId === net.id;
        const shortLabel = networkChipLabel(net, isEnglish());
        const btn = makeButton('', () => {
          applyHighlightNetwork(netActive ? null : net.id);
        }, netActive ? 'brain-map-net-pill active' : 'brain-map-net-pill');
        btn.setAttribute('aria-pressed', String(netActive));
        btn.title = isEnglish() ? net.name_en : net.name_zh;
        const dot = make('span', 'brain-map-net-dot');
        dot.style.background = net.color;
        dot.setAttribute('aria-hidden', 'true');
        btn.append(dot, document.createTextNode(shortLabel));
        if (netActive) activePill = btn;
        pills.append(btn);
      }
      mountNetworkBar(pills, entry.networks.length, activePill);
    }

    // ENIGMA clinical maps: Combined / Cortical Thickness / Subcortical Volume.
    if (entry.modes) {
      barControls.append(
        makeSegmentedGroup(
          [
            { value: 'combined', label: label('全部', 'All') },
            { value: 'ct', label: label('皮层厚度', 'Thickness') },
            { value: 'sv', label: label('皮层下体积', 'Subcortex') },
          ],
          selection.mode || 'combined',
          nextMode => {
            onTick();
            selectMap({ ...selection, mode: nextMode });
          },
          label('临床指标视图', 'Clinical view'),
        ),
      );
    }
  }

  function applyHighlightNetwork(networkId) {
    if (netPills && !netBarExpanded) netBarScrollLeft = netPills.scrollLeft;
    selection = { ...selection, highlightNetworkId: networkId };
    if (scene?.brainMapsLayer && activePayload) {
      activeLegend = scene.brainMapsLayer.applyMapData(activePayload, {
        highlightNetworkId: networkId,
      });
    }
    onTick();
    renderBar();
    renderLegend();
    onMapChange();
  }

  function renderLegend() {
    if (!active || !activePayload || !activeLegend) {
      legendCard.hidden = true;
      return;
    }
    const entry = currentEntry();
    if (!entry) {
      legendCard.hidden = true;
      return;
    }

    legendCard.replaceChildren();
    const title = make('strong', '', activeMapDisplayTitle(entry, selection));
    const unitParts = [];
    if (entry.unit) unitParts.push(entry.unit);
    else if (entry.category === 'genes') unitParts.push(label('标准化表达 z', 'Standardized z'));
    const badge = resolutionBadgeText(entry);
    if (badge) unitParts.push(badge);
    const subtitle = make('span', 'brain-map-legend-sub', unitParts.join(' · '));
    legendCard.append(title, subtitle);

    if (activeLegend.kind === 'categorical') {
      const swatchRow = make('div', 'brain-map-legend-swatches');
      const visibleNetworks = activeLegend.networks.slice(0, 8);
      for (const net of visibleNetworks) {
        const chip = make('span', 'brain-map-legend-net');
        const dot = make('i');
        dot.style.background = net.color;
        const name = networkChipLabel(net, isEnglish());
        chip.append(dot, document.createTextNode(name));
        swatchRow.append(chip);
      }
      if (activeLegend.networks.length > visibleNetworks.length) {
        swatchRow.append(
          make('span', 'brain-map-legend-more', `+${activeLegend.networks.length - visibleNetworks.length}`),
        );
      }
      legendCard.append(swatchRow);
    } else if (activeLegend.kind === 'empty') {
      const emptyMessage = activePayload.isParcellated
        ? label(
          '该概念暂无通过双重 BH-FDR (q < 0.05) 的正向脑区。',
          'No regions passed dual BH-FDR (q < 0.05) for this concept.',
        )
        : label(
          '该概念暂无通过全皮层 BH-FDR (q < 0.05) 的正向显著区域。',
          'No locations passed whole-cortex BH-FDR (q < 0.05) for this concept.',
        );
      legendCard.append(make('p', 'brain-map-legend-note', emptyMessage));
    } else {
      const gradientBar = make('div', 'mm-gradient brain-map-gradient');
      gradientBar.style.background = `linear-gradient(90deg, ${activeLegend.stops.join(', ')})`;
      const ticks = make('div', 'legend-ticks');
      const minTick = activeLegend.zeroIsNonsignificant
        ? label('>0（显著）', '>0 (sig.)')
        : formatNumber(activeLegend.min, activeLegend.kind);
      ticks.append(make('span', '', minTick));
      if (activeLegend.kind === 'diverging') {
        ticks.append(make('span', '', '0'));
      }
      ticks.append(make('span', '', formatNumber(activeLegend.max, activeLegend.kind)));
      legendCard.append(gradientBar, ticks);
    }

    const notes = [];
    if (activeLegend.zeroIsNonsignificant && activeLegend.kind !== 'empty') {
      const note = activePayload.isParcellated
        ? label(
          '灰 = 未通过双重 BH-FDR (q < 0.05) · 暖色 = 正向显著关联 z',
          'Gray = not dual BH-FDR significant · Warm = positive z',
        )
        : label(
          '灰 = 未通过全皮层 BH-FDR (q < 0.05) · 暖色 = 6 mm 球核正向关联 z（皮层下为 43 核团关联）',
          'Gray = below BH-FDR (q < 0.05) · Warm = 6 mm sphere positive z (subcortex: 43 nuclei)',
        );
      notes.push(note);
    }
    if (shape === 'flat') {
      notes.push(label(
        entry.hasSubcortex ? '平摊视图已隐藏皮层下核团 · 灰 = 内侧壁/无数据' : '灰 = 内侧壁或无数据',
        entry.hasSubcortex ? 'Subcortex hidden on flatmap · Gray = medial wall / no data' : 'Gray = medial wall / no data',
      ));
    } else if (shape === 'inflated') {
      notes.push(label(
        entry.hasSubcortex ? '膨胀视图已隐藏皮层下核团 · 灰 = 内侧壁/无数据' : '灰 = 内侧壁或无数据',
        entry.hasSubcortex ? 'Subcortex hidden while inflated · Gray = medial wall / no data' : 'Gray = medial wall / no data',
      ));
    } else if (!entry.hasSubcortex || (entry.modes && selection.mode === 'ct')) {
      notes.push(label('仅皮层数据 · 皮层下保持中性灰', 'Cortex only · Subcortex neutral gray'));
    } else if (entry.category === 'clinical') {
      notes.push(label('负值表示较薄/较小 · 脑干与小脑留灰', 'Negative = thinner/smaller · Brainstem/CB gray'));
    } else if (entry.id === 'shirer13') {
      notes.push(label('皮层下核团覆盖 <50% 保持中性灰', 'Subcortical nuclei <50% coverage stay gray'));
    } else if (entry.id === 'nm22') {
      notes.push(label('ICA 成分可重叠 · 含脑干与小脑', 'Overlapping ICA z · includes brainstem & cerebellum'));
    }
    if (entry.hemisphere === 'R') {
      notes.push(label('仅右半球数据 · 左半球为缺失灰', 'Right hemisphere only · Left unmapped'));
    }
    if (entry.subgroup === 'Synaptic density') {
      notes.push(label(
        entry.tracer
          ? `示踪剂：${entry.tracer} · SV2A 为突触囊泡密度标记`
          : 'SV2A 为突触囊泡密度标记',
        entry.tracer
          ? `Tracer: ${entry.tracer} · SV2A measures synaptic vesicle density`
          : 'SV2A measures synaptic vesicle density',
      ));
    } else if (entry.id === 'pet_d2' && entry.tracer) {
      notes.push(label(
        `示踪剂：${entry.tracer} · 纹状体高密度富集（小脑参考区）`,
        `Tracer: ${entry.tracer} · high striatal binding (cerebellar ref.)`,
      ));
    } else if (entry.category === 'receptors' && entry.tracer) {
      notes.push(label(
        `示踪剂：${entry.tracer}`,
        `Tracer: ${entry.tracer}`,
      ));
    }
    const citation = entry.modes && selection.mode && entry.modes[selection.mode]?.citation
      ? entry.modes[selection.mode].citation
      : entry.citation || entry.source || '';
    if (notes.length) {
      legendCard.append(make('p', 'brain-map-legend-note', notes.join(' · ')));
    }
    if (citation) {
      legendCard.append(make('p', 'brain-map-legend-cite', citation));
    }

    legendCard.hidden = false;
  }

  function formatHitSummary(hit) {
    if (!hit || !activePayload) return null;
    const entry = currentEntry();
    if (!entry) return null;

    let locationLabel = '';
    if (hit.part === 'subcortex') {
      locationLabel = isEnglish()
        ? (hit.structureNameEn || `Structure ${hit.structureId}`)
        : (hit.structureNameZh || `核团 ${hit.structureId}`);
    } else if (activePayload.isParcellated) {
      locationLabel = formatParcelLocation(hit);
    } else {
      locationLabel = label('皮层表面', 'Cortex');
    }

    if (activePayload.cortexLabels) {
      if (!hit.networkId) {
        return {
          title: locationLabel,
          valueText: label('未分配网络', 'Unassigned'),
          color: null,
          missing: true,
        };
      }
      const net = (activePayload.networks || entry.networks || [])
        .find(item => item.id === hit.networkId);
      const netName = net
        ? (isEnglish() ? net.name_en : net.name_zh)
        : label(`网络 ${hit.networkId}`, `Network ${hit.networkId}`);
      return {
        title: netName,
        location: locationLabel,
        valueText: locationLabel,
        color: net?.color || null,
        missing: false,
      };
    }

    if (hit.missing || !Number.isFinite(hit.value)) {
      return {
        title: locationLabel,
        valueText: label('该位置无数据（缺失灰）', 'No data at this location'),
        color: null,
        missing: true,
      };
    }

    if (hit.nonsignificant || (activePayload.zeroIsNonsignificant && hit.value <= 0)) {
      let valueText = label('未通过双重 FDR 筛选 (q < 0.05)', 'Did not pass dual FDR (q < 0.05)');
      if (!activePayload.isParcellated) {
        valueText = hit.part === 'subcortex'
          ? label('未通过核团双重 FDR (q < 0.05)', 'Below nucleus dual FDR (q < 0.05)')
          : label('未通过全皮层 BH-FDR (q < 0.05)', 'Below whole-cortex BH-FDR (q < 0.05)');
      }
      return {
        title: locationLabel,
        valueText,
        percentile: null,
        percentileLabel: null,
        color: null,
        missing: false,
        nonsignificant: true,
      };
    }

    let formatted = '';
    if (entry.id === 'neurostore') {
      formatted = label(
        `关联 z = +${formatNumber(hit.value, 'sequential')}`,
        `Assoc. z = +${formatNumber(hit.value, 'sequential')}`,
      );
    } else if (entry.category === 'genes') {
      formatted = label(
        `表达标准分 z = ${formatNumber(hit.value, 'diverging')}`,
        `Expr. z = ${formatNumber(hit.value, 'diverging')}`,
      );
    } else if (entry.category === 'clinical') {
      formatted = `Cohen's d = ${formatNumber(hit.value, 'diverging')}`;
    } else {
      const unit = entry.unit || '';
      formatted = formatNumber(hit.value, activePayload.scaleKind) + (unit ? ` ${unit}` : '');
    }

    const pool = getSortedFiniteValues(activePayload, hit.part, {
      mapId: activePayload?.id || selection.id,
      structureGroup: hit.structureGroup,
      structures: catalog.structures,
    });
    const percentile = percentileInPool(pool?.sorted, hit.value);
    const percentileLabel = formatPercentileLabel(activePayload, pool, percentile, label);

    return {
      title: locationLabel,
      valueText: formatted,
      percentile,
      percentileLabel,
      color: null,
      missing: false,
    };
  }

  function handleHover(hit) {
    if (!active || pickerOpen || !hit) {
      hoverPill.hidden = true;
      return;
    }
    const info = formatHitSummary(hit);
    if (!info) {
      hoverPill.hidden = true;
      return;
    }
    hoverPill.replaceChildren();
    if (info.color) {
      const dot = make('span', 'hover-region-dot');
      dot.style.background = info.color;
      dot.setAttribute('aria-hidden', 'true');
      hoverPill.append(dot);
    }
    const parts = [info.title, info.valueText];
    if (!activePayload.zeroIsNonsignificant && info.percentileLabel) {
      parts.push(info.percentileLabel);
    }
    const text = parts.join(' · ');
    hoverPill.append(make('span', '', text));
    hoverPill.hidden = false;
  }

  function renderInfoCard() {
    if (!active) {
      infoCard.hidden = true;
      return;
    }
    if (loadError && !activePayload) {
      infoCard.replaceChildren();
      const headBar = make('div', 'floating-card-bar');
      headBar.append(make('span', 'floating-card-kicker', label('脑图载入失败', 'Map Load Failed')));
      const body = make('div', 'floating-card-body brain-map-info-body');
      body.append(
        make('h2', '', label('未能载入请求的脑图', 'Could not load requested brain map')),
        make('p', 'brain-map-info-meta', loadError),
      );
      const actions = make('div', 'brain-map-error-actions');
      if (lastFailedSelection) {
        actions.append(makeButton(label('重试', 'Retry'), () => {
          selectMap(lastFailedSelection);
        }, 'primary'));
      }
      actions.append(makeButton(label('选择其他脑图', 'Choose Map'), () => {
        openPicker();
      }, 'quiet'));
      body.append(actions);
      infoCard.append(headBar, body);
      infoCard.hidden = false;
      return;
    }
    if (!pinnedHit || !activePayload) {
      infoCard.hidden = true;
      return;
    }
    const entry = currentEntry();
    const info = formatHitSummary(pinnedHit);
    if (!entry || !info) {
      infoCard.hidden = true;
      return;
    }

    infoCard.replaceChildren();
    const headBar = make('div', 'floating-card-bar');
    const kicker = make(
      'span',
      'floating-card-kicker',
      `${label('脑图读数', 'Map Readout')} · ${resolutionBadgeText(entry)}`,
    );
    const closeBtn = makeButton('×', () => {
      pinnedHit = null;
      renderInfoCard();
    }, 'floating-close');
    closeBtn.setAttribute('aria-label', label('关闭脑图读数卡', 'Close map readout'));
    headBar.append(kicker, closeBtn);

    const body = make('div', 'floating-card-body brain-map-info-body');
    const headingRow = make('div', 'brain-map-info-heading');
    if (info.color) {
      const swatch = make('span', 'selected-color');
      swatch.style.background = info.color;
      headingRow.append(swatch);
    }
    headingRow.append(make('h2', '', info.title));
    body.append(headingRow);

    const valueClass = info.missing || info.nonsignificant
      ? 'brain-map-info-value is-muted'
      : 'brain-map-info-value';
    const valueLine = make('p', valueClass, info.valueText);
    body.append(valueLine);

    if (info.percentileLabel) {
      body.append(make('p', 'brain-map-info-meta', info.percentileLabel));
    }

    const coordCaption = pinnedHit.part === 'subcortex'
      ? label('MNI152 核团位置', 'MNI152 Subcortical Position')
      : label('皮层中间层参考坐标 (MNI152)', 'Midthickness Reference (MNI152)');
    const coordBlock = make('div', 'brain-map-info-coord');
    coordBlock.append(
      make('span', '', coordCaption),
      make('strong', '', formatMni(pinnedHit.mni)),
    );
    body.append(coordBlock);

    if (entry.id === 'nm22') {
      const comp = entry.components?.[selection.row ?? 0];
      if (comp) {
        body.append(
          make(
            'p',
            'brain-map-info-meta',
            `${comp.subdomain} · ${label('峰值 MNI', 'Peak MNI')}: ${formatMni(comp.peakMni)}`,
          ),
        );
      }
    }

    const modeMeta = entry.modes && selection.mode ? entry.modes[selection.mode] : null;
    const citation = modeMeta?.citation || entry.citation || entry.source || '';
    const doi = modeMeta?.doi || entry.doi || '';
    if (citation) {
      const citeP = make('p', 'brain-map-info-cite', citation);
      if (doi) {
        const doiLink = make('a', '', ` · DOI`);
        doiLink.href = `https://doi.org/${doi}`;
        doiLink.target = '_blank';
        doiLink.rel = 'noopener noreferrer';
        citeP.append(doiLink);
      }
      body.append(citeP);
    }

    infoCard.append(headBar, body);
    infoCard.hidden = false;
  }

  function handlePick(hit) {
    if (!active) return;
    if (pickerOpen) {
      closePicker();
      return;
    }
    pinnedHit = hit || null;
    if (pinnedHit) onTick();
    renderInfoCard();
  }

  function isSelectedItem(candidate) {
    if (candidate.id !== selection.id) return false;
    if (candidate.id === 'nm22' || candidate.id === 'neurostore') {
      return (candidate.row ?? 0) === (selection.row ?? 0);
    }
    if (candidate.id === 'ahba') {
      if (candidate.geneSetId) return candidate.geneSetId === selection.geneSetId;
      return !selection.geneSetId && candidate.gene === selection.gene;
    }
    return true;
  }

  function pickAndClose(nextSelection) {
    closePicker();
    onTick();
    selectMap(nextSelection);
  }

  function renderCategoryContent(categoryId) {
    const listWrap = make('div', 'brain-map-cat-content');
    const items = catalog.maps.filter(item => item.category === categoryId);

    if (categoryId === 'networks') {
      const schemeGrid = make('div', 'brain-map-item-grid');
      for (const entry of items) {
        if (entry.id === 'nm22') continue;
        const nextSel = { ...DEFAULT_SELECTION, id: entry.id };
        const selected = isSelectedItem(nextSel);
        const btn = makeButton('', () => pickAndClose(nextSel), selected ? 'brain-map-option active' : 'brain-map-option');
        btn.setAttribute('aria-pressed', String(selected));
        btn.append(
          make('span', 'brain-map-option-title', isEnglish() ? entry.nameEn : entry.nameZh),
          make('span', 'brain-map-option-badge', String(entry.networks?.length || '')),
        );
        schemeGrid.append(btn);
      }
      listWrap.append(schemeGrid);

      const nmEntry = items.find(item => item.id === 'nm22');
      if (nmEntry) {
        const nmSection = make('div', 'brain-map-nm-section');
        const nmToggle = makeButton(
          '',
          () => {
            nm22Expanded = !nm22Expanded;
            renderPickerBody();
          },
          nm22Expanded ? 'brain-map-nm-toggle open' : 'brain-map-nm-toggle',
        );
        nmToggle.setAttribute('aria-expanded', String(nm22Expanded));
        nmToggle.append(
          make(
            'span',
            'brain-map-nm-toggle-title',
            label('NeuroMark 2.2 多尺度 ICA 网络（14 子域）', 'NeuroMark 2.2 Multi-Scale ICA (14 Subdomains)'),
          ),
          make('span', 'brain-map-option-badge', '105'),
          make('span', 'brain-map-cat-caret', nm22Expanded ? '▾' : '▸'),
        );
        nmSection.append(nmToggle);

        if (nm22Expanded) {
          const subdomainList = make('div', 'brain-map-subdomain-list');
          for (const sdCode of nmEntry.subdomains || []) {
            const sdInfo = NM22_SUBDOMAIN_LABELS[sdCode] || { zh: sdCode, en: sdCode };
            const comps = nmEntry.components
              .map((comp, row) => ({ comp, row }))
              .filter(item => item.comp.subdomain === sdCode);
            const sdExpanded = expandedSubdomain === sdCode ||
              (selection.id === 'nm22' && comps.some(item => item.row === selection.row));

            const sdWrap = make('div', 'brain-map-subdomain');
            const sdToggle = makeButton(
              '',
              () => {
                expandedSubdomain = expandedSubdomain === sdCode ? '' : sdCode;
                renderPickerBody();
              },
              sdExpanded ? 'brain-map-subdomain-btn open' : 'brain-map-subdomain-btn',
            );
            sdToggle.setAttribute('aria-expanded', String(sdExpanded));
            sdToggle.append(
              make('span', 'brain-map-sd-code', sdCode),
              make('span', 'brain-map-sd-name', isEnglish() ? sdInfo.en : sdInfo.zh),
              make('span', 'brain-map-option-badge', String(comps.length)),
            );
            sdWrap.append(sdToggle);

            if (sdExpanded) {
              const compGrid = make('div', 'brain-map-ic-grid');
              for (const { comp, row } of comps) {
                const nextSel = { ...DEFAULT_SELECTION, id: 'nm22', row };
                const selected = isSelectedItem(nextSel);
                const icBtn = makeButton(
                  `IC ${comp.component}`,
                  () => pickAndClose(nextSel),
                  selected ? 'brain-map-ic-chip active' : 'brain-map-ic-chip',
                );
                icBtn.title = isEnglish() ? comp.nameEn : comp.nameZh;
                icBtn.setAttribute('aria-pressed', String(selected));
                compGrid.append(icBtn);
              }
              sdWrap.append(compGrid);
            }
            subdomainList.append(sdWrap);
          }
          nmSection.append(subdomainList);
        }
        listWrap.append(nmSection);
      }
      return listWrap;
    }

    if (categoryId === 'cognition') {
      const pc1 = items.find(item => item.id !== 'neurostore');
      if (pc1) {
        const nextSel = { ...DEFAULT_SELECTION, id: pc1.id };
        const selected = isSelectedItem(nextSel);
        const btn = makeButton('', () => pickAndClose(nextSel), selected ? 'brain-map-option active' : 'brain-map-option');
        btn.append(
          make('span', 'brain-map-option-title', isEnglish() ? pc1.nameEn : pc1.nameZh),
          make('span', 'brain-map-option-badge', label('连续', 'Continuous')),
        );
        listWrap.append(btn);
      }
      const nsEntry = items.find(item => item.id === 'neurostore');
      if (nsEntry) {
        const subhead = nsEntry.resolutionKind === 'vertex-bundle'
          ? label(
            'NeuroStore 2026-11 认知概念（41 项 · 连续表面）',
            'NeuroStore 2026-11 Concepts (41 · Continuous)',
          )
          : label(
            'NeuroStore 2026-11 认知概念（41 项 · 双重 FDR 门禁）',
            'NeuroStore 2026-11 Concepts (41 · Dual-FDR)',
          );
        listWrap.append(make('div', 'brain-map-subhead', subhead));
        const conceptGrid = make('div', 'brain-map-item-grid');
        for (let row = 0; row < (nsEntry.concepts || []).length; row += 1) {
          const concept = nsEntry.concepts[row];
          const nextSel = { ...DEFAULT_SELECTION, id: 'neurostore', row };
          const selected = isSelectedItem(nextSel);
          const btn = makeButton('', () => pickAndClose(nextSel), selected ? 'brain-map-option active' : 'brain-map-option');
          btn.append(
            make('span', 'brain-map-option-title', isEnglish() ? concept.nameEn : concept.nameZh),
            make('span', 'brain-map-option-badge', String(concept.studyCount)),
          );
          conceptGrid.append(btn);
        }
        listWrap.append(conceptGrid);
      }
      return listWrap;
    }

    if (categoryId === 'receptors') {
      const grouped = new Map();
      for (const entry of items) {
        const key = entry.subgroup || 'Other';
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(entry);
      }
      for (const [subgroup, groupItems] of grouped.entries()) {
        const sgMeta = SUBGROUP_LABELS[subgroup] || { zh: subgroup, en: subgroup };
        listWrap.append(make('div', 'brain-map-subhead', isEnglish() ? sgMeta.en : sgMeta.zh));
        const grid = make('div', 'brain-map-item-grid');
        for (const entry of groupItems) {
          const nextSel = { ...DEFAULT_SELECTION, id: entry.id };
          const selected = isSelectedItem(nextSel);
          const btn = makeButton('', () => pickAndClose(nextSel), selected ? 'brain-map-option active' : 'brain-map-option');
          btn.title = `${entry.tracer || ''} · ${entry.unit || ''}`;
          btn.append(
            make('span', 'brain-map-option-title', isEnglish() ? entry.nameEn : entry.nameZh),
            make('span', 'brain-map-option-badge', entry.unit || ''),
          );
          grid.append(btn);
        }
        listWrap.append(grid);
      }
      return listWrap;
    }

    if (categoryId === 'genes') {
      ensureGeneIndexLoaded();
      const ahba = items[0];
      listWrap.append(
        make(
          'div',
          'brain-map-subhead',
          label('热门单基因（顶部搜索框可查全部 15,633 个 AHBA 基因）', 'Featured Genes (search all 15,633 AHBA genes above)'),
        ),
      );
      const featuredRow = make('div', 'brain-map-chip-row');
      for (const item of FEATURED_GENES) {
        const nextSel = { ...DEFAULT_SELECTION, id: 'ahba', gene: item.symbol, geneSetId: null };
        const selected = isSelectedItem(nextSel);
        const btn = makeButton(
          item.symbol,
          () => pickAndClose(nextSel),
          selected ? 'brain-map-ic-chip active' : 'brain-map-ic-chip',
        );
        btn.title = isEnglish() ? item.en : item.zh;
        btn.setAttribute('aria-pressed', String(selected));
        featuredRow.append(btn);
      }
      listWrap.append(featuredRow);

      const setsByGroup = new Map();
      for (const geneSet of ahba?.geneSets || []) {
        const groupKey = geneSet.group || 'other';
        if (!setsByGroup.has(groupKey)) setsByGroup.set(groupKey, []);
        setsByGroup.get(groupKey).push(geneSet);
      }
      for (const [groupKey, groupSets] of setsByGroup.entries()) {
        const groupMeta = GENE_SET_GROUP_LABELS[groupKey] || { zh: groupKey, en: groupKey };
        listWrap.append(make('div', 'brain-map-subhead', isEnglish() ? groupMeta.en : groupMeta.zh));
        const grid = make('div', 'brain-map-item-grid');
        for (const geneSet of groupSets) {
          const nextSel = { ...DEFAULT_SELECTION, id: 'ahba', gene: null, geneSetId: geneSet.id };
          const selected = isSelectedItem(nextSel);
          const btn = makeButton('', () => pickAndClose(nextSel), selected ? 'brain-map-option active' : 'brain-map-option');
          btn.append(
            make('span', 'brain-map-option-title', isEnglish() ? geneSet.nameEn : geneSet.nameZh),
            make('span', 'brain-map-option-badge', String(geneSet.genes.length)),
          );
          grid.append(btn);
        }
        listWrap.append(grid);
      }
      return listWrap;
    }

    // Metabolism, electrophysiology, organization, clinical: clean responsive grid.
    const grid = make('div', 'brain-map-item-grid');
    for (const entry of items) {
      const nextSel = {
        ...DEFAULT_SELECTION,
        id: entry.id,
        mode: entry.defaultMode || 'combined',
      };
      const selected = isSelectedItem(nextSel);
      const btn = makeButton('', () => pickAndClose(nextSel), selected ? 'brain-map-option active' : 'brain-map-option');
      let tag = '';
      if (entry.hemisphere === 'R') tag = label('右半球', 'R only');
      else if (entry.category === 'clinical') tag = label('CT+SV', 'CT+SV');
      else if (!entry.hasSubcortex) tag = label('仅皮层', 'Cortex');
      else tag = label('全脑', 'Whole');
      btn.append(
        make('span', 'brain-map-option-title', isEnglish() ? entry.nameEn : entry.nameZh),
        make('span', 'brain-map-option-badge', tag),
      );
      grid.append(btn);
    }
    listWrap.append(grid);
    return listWrap;
  }

  function renderPickerBody() {
    pickerBody.replaceChildren();
    if (!catalog) {
      pickerBody.append(make('p', 'brain-map-empty', label('正在载入脑图目录…', 'Loading catalog…')));
      return;
    }

    const query = searchQuery.trim();
    if (query) {
      ensureGeneIndexLoaded();
      const hits = searchBrainMapCatalog(catalog, query, geneIndex, getLanguage());
      if (!hits.length) {
        pickerBody.append(
          make('p', 'brain-map-empty', label('未找到匹配的脑图、成分或基因。', 'No matching maps, components, or genes.')),
        );
        return;
      }
      const list = make('div', 'brain-map-search-results');
      for (const hit of hits) {
        const selected = isSelectedItem(hit.selection);
        const row = makeButton('', () => pickAndClose(hit.selection), selected ? 'brain-map-search-row active' : 'brain-map-search-row');
        const dot = make('span', 'brain-map-cat-dot');
        dot.style.background = CATEGORY_COLORS[hit.category] || 'var(--accent)';
        const textWrap = make('span', 'brain-map-search-text');
        textWrap.append(
          make('strong', '', hit.title),
          make('small', '', [hit.categoryLabel, hit.subtitle].filter(Boolean).join(' · ')),
        );
        row.append(dot, textWrap);
        list.append(row);
      }
      pickerBody.append(list);
      return;
    }

    for (const category of catalog.categories) {
      const catId = category.id;
      const isOpen = expandedCategory === catId;
      const group = make('section', isOpen ? 'brain-map-cat open' : 'brain-map-cat');
      const count = catId === 'networks'
        ? catalog.maps.filter(item => item.category === 'networks').length - 1 + 105
        : catId === 'cognition'
          ? 42
          : catId === 'genes'
            ? 14
            : catalog.maps.filter(item => item.category === catId).length;

      const headerBtn = makeButton('', () => {
        expandedCategory = expandedCategory === catId ? '' : catId;
        renderPickerBody();
      }, 'brain-map-cat-head');
      headerBtn.setAttribute('aria-expanded', String(isOpen));
      const dot = make('span', 'brain-map-cat-dot');
      dot.style.background = CATEGORY_COLORS[catId] || 'var(--accent)';
      const titleSpan = make('span', 'brain-map-cat-name', isEnglish() ? category.nameEn : category.nameZh);
      const countText = catId === 'genes'
        ? label('14 基因集 · 15,633 基因', '14 sets · 15,633 genes')
        : String(count);
      const countSpan = make('span', 'brain-map-cat-count', countText);
      const caretSpan = make('span', 'brain-map-cat-caret', isOpen ? '▾' : '▸');
      headerBtn.append(dot, titleSpan, countSpan, caretSpan);
      group.append(headerBtn);

      if (isOpen) {
        group.append(renderCategoryContent(catId));
      }
      pickerBody.append(group);
    }
  }

  function updateSearchPlaceholder() {
    searchInput.placeholder = label(
      '搜索脑图、受体、基因 (DRD2)、NeuroMark (IC 42 / TN-DM) 或认知功能…',
      'Search maps, receptors, genes (DRD2), NeuroMark (IC 42 / TN-DM), cognition…',
    );
    searchInput.setAttribute('aria-label', label('搜索全脑脑图', 'Search brain maps'));
    pickerCloseBtn.setAttribute('aria-label', label('关闭脑图选择器', 'Close map picker'));
    picker.setAttribute('aria-label', label('选择全脑脑图', 'Select Brain Map'));
  }

  function openPicker() {
    if (!active) return;
    pickerOpen = true;
    nm22Expanded = selection.id === 'nm22';
    picker.hidden = false;
    picker.dataset.open = 'true';
    hoverPill.hidden = true;
    updateSearchPlaceholder();
    onStateChange();
    const entry = currentEntry();
    if (entry && !searchQuery) expandedCategory = entry.category;
    renderPickerBody();
    searchInput.focus();
  }

  function closePicker({ restoreFocus = false } = {}) {
    if (!pickerOpen) return;
    pickerOpen = false;
    picker.hidden = true;
    delete picker.dataset.open;
    onStateChange();
    if (restoreFocus && active) selectBtn.focus();
  }

  function togglePicker() {
    onTick();
    if (pickerOpen) closePicker({ restoreFocus: true });
    else openPicker();
  }

  searchInput.oninput = () => {
    searchQuery = searchInput.value;
    renderPickerBody();
  };
  searchInput.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      if (searchQuery) {
        searchQuery = '';
        searchInput.value = '';
        renderPickerBody();
      } else {
        closePicker({ restoreFocus: true });
      }
    } else if (event.key === 'Enter' && searchQuery.trim()) {
      const firstRow = pickerBody.querySelector('.brain-map-search-row');
      if (firstRow) firstRow.click();
    }
  };

  document.addEventListener('pointerdown', event => {
    if (!pickerOpen) return;
    if (picker.contains(event.target) || selectBtn.contains(event.target)) return;
    closePicker();
  }, true);

  window?.addEventListener?.('keydown', event => {
    if (event.key === 'Escape' && pickerOpen) {
      event.preventDefault();
      event.stopPropagation();
      closePicker({ restoreFocus: true });
    }
  });

  async function selectMap(nextSelection, viewOverrides = {}) {
    const token = ++loadRevision;
    const candidateSelection = { ...DEFAULT_SELECTION, ...nextSelection };
    const previousSelection = { ...selection };
    const previousPayload = activePayload;
    const previousLegend = activeLegend;
    const previousDisplayMode = displayMode;
    const previousShape = shape;

    if (!active || !scene) return false;
    try {
      const [loadedCatalog, layer] = await Promise.all([
        store.loadCatalog(),
        scene.setBrainMapsMode(true),
      ]);
      if (!active || token !== loadRevision || !layer) return false;
      catalog = loadedCatalog;
      const entry = catalog.maps.find(item => item.id === candidateSelection.id) || catalog.maps[0];
      if (!entry) return false;
      candidateSelection.id = entry.id;

      const payload = await store.loadMap(entry.id, {
        row: candidateSelection.row,
        mode: candidateSelection.mode,
        gene: candidateSelection.gene,
        geneSetId: candidateSelection.geneSetId,
      });
      if (!active || token !== loadRevision) return false;

      if (payload.isParcellated && payload.parcelScheme) {
        ensureParcelLabels(payload.parcelScheme);
      }

      // Commit the validated map state only after payload decoding succeeds.
      loadError = null;
      lastFailedSelection = null;
      selection = candidateSelection;
      expandedCategory = entry.category;
      activePayload = payload;
      pinnedHit = null;
      hoverPill.hidden = true;

      const isSvOnly = Boolean(entry.modes && selection.mode === 'sv');
      const hasSubcortex = Boolean(entry.hasSubcortex && !(entry.modes && selection.mode === 'ct'));
      let nextDisplay = recommendedDisplayMode(entry, selection);
      if (
        viewOverrides.displayMode &&
        ['solid', 'translucent', 'subcortex-only'].includes(viewOverrides.displayMode)
      ) {
        const allowSolid = !(isSvOnly && viewOverrides.displayMode === 'solid');
        const allowSub = viewOverrides.displayMode === 'solid' || hasSubcortex;
        if (allowSolid && allowSub) nextDisplay = viewOverrides.displayMode;
      }

      let nextShape = viewOverrides.shape && ['pial', 'inflated', 'flat'].includes(viewOverrides.shape)
        ? viewOverrides.shape
        : shape;
      if (isSvOnly || nextDisplay !== 'solid') {
        nextShape = 'pial';
      }
      if (nextShape === 'flat' && !layer.hasFlatGeometry) {
        nextShape = 'pial';
      }
      if (nextShape === 'flat') {
        nextDisplay = 'solid';
      }

      displayMode = nextDisplay;
      shape = nextShape;
      activeLegend = layer.applyMapData(payload, {
        highlightNetworkId: entry.networks ? selection.highlightNetworkId : null,
      });
      layer.setShape(shape);
      layer.setDisplayMode(displayMode);
      shape = layer.shape;
      displayMode = layer.displayMode;
      syncFlatmapFlag();
      renderInfoCard();
      renderBar();
      renderLegend();
      if (pickerOpen) renderPickerBody();
      onMapChange();
      return true;
    } catch (error) {
      if (token === loadRevision && active) {
        if (previousPayload) {
          selection = previousSelection;
          activePayload = previousPayload;
          activeLegend = previousLegend;
          displayMode = previousDisplayMode;
          shape = previousShape;
          loadError = null;
          lastFailedSelection = null;
          syncFlatmapFlag();
          renderBar();
          renderLegend();
          renderInfoCard();
        } else {
          loadError = error?.message || label('未知错误', 'Unknown error');
          lastFailedSelection = candidateSelection;
          renderBar();
          renderLegend();
          renderInfoCard();
        }
        onNotice(label(
          `脑图载入失败：${error.message}`,
          `Failed to load brain map: ${error.message}`,
        ));
      }
      return false;
    }
  }

  async function activate(initialSelection = null, viewOverrides = {}) {
    active = true;
    pinnedHit = null;
    loadError = null;
    hoverPill.hidden = true;
    updateSearchPlaceholder();
    const target = initialSelection ? { ...DEFAULT_SELECTION, ...initialSelection } : selection;
    return selectMap(target, viewOverrides);
  }

  function deactivate() {
    if (!active) return;
    loadRevision += 1;
    active = false;
    pinnedHit = null;
    loadError = null;
    lastFailedSelection = null;
    syncFlatmapFlag();
    closePicker();
    renderBar();
    hoverPill.hidden = true;
    legendCard.hidden = true;
    infoCard.hidden = true;
    scene?.setBrainMapsMode?.(false);
  }

  function setLanguage() {
    updateSearchPlaceholder();
    if (!active) return;
    renderBar();
    renderLegend();
    renderInfoCard();
    if (pickerOpen) renderPickerBody();
  }

  return {
    activate,
    deactivate,
    selectMap,
    openPicker,
    togglePicker,
    getStageState,
    getActiveSummary,
    closePicker,
    isPickerOpen: () => pickerOpen,
    handleHover,
    handlePick,
    setLanguage,
    setDisplayMode,
    setShape,
    getShareMapSpec: () => (active ? serializeBrainMapSelection(selection, catalog) : null),
    async resolveLinkSelection(link) {
      const loadedCatalog = catalog || await store.loadCatalog();
      catalog = loadedCatalog;
      return resolveLegacyBrainMapLink(link, loadedCatalog);
    },
    get state() {
      return {
        active,
        pickerOpen,
        mapId: selection.id,
        row: selection.row,
        mode: selection.mode,
        gene: selection.gene,
        geneSetId: selection.geneSetId,
        highlightNetworkId: selection.highlightNetworkId,
        displayMode,
        shape,
        hasPinnedHit: Boolean(pinnedHit),
      };
    },
  };
}
