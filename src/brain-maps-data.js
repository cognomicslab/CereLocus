import { gunzipSync } from 'fflate';
import { Box3 } from 'three';
import { buildSmoothSubcortex43 } from './subcortex-meshes.js';
import {
  decodeGeneMatrix, geneExpression, loadGeneIndex, loadGeneMatrix,
} from './multimodal-data.js';

const VERTICES = 64984;
const HEMISPHERE = 32492;
const STRUCTURES = 43;
const MISSING = -32768;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Accept compressed assets and already-inflated views, including offset Node buffers.
function reader(input) {
  let bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] === 31 && bytes[1] === 139) bytes = gunzipSync(bytes);
  check(bytes.length >= 24, 'Truncated brain map header');
  const magic = new TextDecoder().decode(bytes.subarray(0, 8));
  const header = new DataView(bytes.buffer, bytes.byteOffset, 24);
  const dimensions = [8, 12, 16, 20].map(offset => header.getUint32(offset, true));
  let offset = 24;
  function expect(name, sizes, length) {
    check(magic === name && dimensions.every((size, index) => size === sizes[index]),
      'Invalid brain map header for ' + name);
    check(bytes.length === 24 + length, 'Invalid payload size for ' + name);
  }
  function take(Type, count) {
    const size = Type.BYTES_PER_ELEMENT;
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, count * size);
    offset += count * size;
    if (size === 1) return new Uint8Array(view.buffer, view.byteOffset, count);
    const result = new Type(count);
    const read = view['get' + Type.name.replace('Array', '')].bind(view);
    for (let i = 0; i < count; i++) result[i] = read(i * size, true);
    return result;
  }
  return { magic, dimensions, byteLength: bytes.length, expect, take };
}

function coordinates(take, step) {
  return Float32Array.from(take(Int16Array, 3 * VERTICES), value => value * step);
}

export function decodeBrainMapsGeometry(rawBytes) {
  const { magic, dimensions, byteLength, expect, take } = reader(rawBytes);
  const nFacesL = 64980;
  const nFacesR = 64980;
  if (magic === 'BMAPG001') {
    expect('BMAPG001', [VERTICES, HEMISPHERE, nFacesL, nFacesR],
      14 * VERTICES + 6 * (nFacesL + nFacesR));
    const posPial = coordinates(take, 0.05);
    const posInflated = coordinates(take, 0.05);
    const relief = take(Uint8Array, VERTICES);
    const validMask = take(Uint8Array, VERTICES);
    const indicesL = take(Uint16Array, 3 * nFacesL);
    const indicesR = take(Uint16Array, 3 * nFacesR);
    check(indicesL.every(id => id < HEMISPHERE) && indicesR.every(id => id < HEMISPHERE),
      'Invalid hemisphere index');
    check(validMask.every(value => value <= 1), 'Invalid medial wall mask');
    return {
      nVertsL: HEMISPHERE,
      nVertsR: HEMISPHERE,
      nFacesL,
      nFacesR,
      nFlatFacesL: 0,
      nFlatFacesR: 0,
      posPial,
      posInflated,
      posFlat: null,
      relief,
      validMask,
      indicesL,
      indicesR,
      flatIndicesL: null,
      flatIndicesR: null,
      boundsPial: new Box3().setFromArray(posPial),
      boundsInflated: new Box3().setFromArray(posInflated),
      boundsFlat: null,
    };
  }

  check(
    magic === 'BMAPG002' &&
      dimensions[0] === VERTICES &&
      dimensions[1] === HEMISPHERE &&
      dimensions[2] === nFacesL &&
      dimensions[3] === nFacesR,
    'Invalid brain map header for BMAPG002',
  );
  check(byteLength >= 32, 'Invalid payload size for BMAPG002');
  const flatFaceCounts = take(Uint32Array, 2);
  const nFlatFacesL = flatFaceCounts[0];
  const nFlatFacesR = flatFaceCounts[1];
  check(nFlatFacesL > 0 && nFlatFacesR > 0, 'Invalid flat face count');
  const expectedPayload =
    8 + 20 * VERTICES + 6 * (nFacesL + nFacesR + nFlatFacesL + nFlatFacesR);
  expect('BMAPG002', [VERTICES, HEMISPHERE, nFacesL, nFacesR], expectedPayload);

  const posPial = coordinates(take, 0.05);
  const posInflated = coordinates(take, 0.05);
  const posFlat = coordinates(take, 0.05);
  const relief = take(Uint8Array, VERTICES);
  const validMask = take(Uint8Array, VERTICES);
  const indicesL = take(Uint16Array, 3 * nFacesL);
  const indicesR = take(Uint16Array, 3 * nFacesR);
  const flatIndicesL = take(Uint16Array, 3 * nFlatFacesL);
  const flatIndicesR = take(Uint16Array, 3 * nFlatFacesR);
  check(
    indicesL.every(id => id < HEMISPHERE) &&
      indicesR.every(id => id < HEMISPHERE) &&
      flatIndicesL.every(id => id < HEMISPHERE) &&
      flatIndicesR.every(id => id < HEMISPHERE),
    'Invalid hemisphere index',
  );
  check(validMask.every(value => value <= 1), 'Invalid medial wall mask');
  return {
    nVertsL: HEMISPHERE,
    nVertsR: HEMISPHERE,
    nFacesL,
    nFacesR,
    nFlatFacesL,
    nFlatFacesR,
    posPial,
    posInflated,
    posFlat,
    relief,
    validMask,
    indicesL,
    indicesR,
    flatIndicesL,
    flatIndicesR,
    boundsPial: new Box3().setFromArray(posPial),
    boundsInflated: new Box3().setFromArray(posInflated),
    boundsFlat: new Box3().setFromArray(posFlat),
  };
}

export function decodeBrainMapsLookup(rawBytes) {
  const { expect, take } = reader(rawBytes);
  expect('BMAPL001', [VERTICES, STRUCTURES, 360, 68], 10 * VERTICES + 4 * STRUCTURES);
  const glasser360 = take(Uint16Array, VERTICES);
  const desikanKilliany = take(Uint16Array, VERTICES);
  const midthicknessCoords = coordinates(take, 0.25);
  const structureIds = take(Uint16Array, STRUCTURES);
  const dkIds = take(Uint16Array, STRUCTURES);
  check(glasser360.every(id => id <= 360), 'Invalid Glasser ID');
  return { glasser360, desikanKilliany, midthicknessCoords, structureIds, dkIds };
}

export function decodeNetworkMap(rawBytes) {
  const { dimensions, expect, take } = reader(rawBytes);
  const count = dimensions[2];
  check(count > 0 && count <= 255, 'Invalid network count');
  expect('BMAPN001', [VERTICES, STRUCTURES, count, 0],
    VERTICES + STRUCTURES + 1 + 4 * STRUCTURES * (count + 2));
  const cortexLabels = take(Uint8Array, VERTICES);
  const subcortexLabels = take(Uint8Array, STRUCTURES);
  check(take(Uint8Array, 1)[0] === 0, 'Invalid network padding');
  const subcortexCoverage = take(Float32Array, STRUCTURES);
  check(cortexLabels.every(id => id <= count) && subcortexLabels.every(id => id <= count),
    'Invalid network label');
  check(subcortexCoverage.every(value => value >= 0 && value <= 1), 'Invalid coverage');
  return {
    cortexLabels,
    subcortexLabels,
    subcortexCoverage,
    isParcellated: false,
    hasCortex: true,
  };
}

// Wave 1 stores the palette in the catalog, not in the scalar flags.
export function decodeScalarMap(rawBytes, scaleKind = 'sequential') {
  const { dimensions, expect, take } = reader(rawBytes);
  const flags = dimensions[2];
  check(flags <= 3, 'Invalid scalar flags');
  expect('BMAPS001', [VERTICES, STRUCTURES, flags, 0], 16 + 2 * (VERTICES + STRUCTURES));
  const [min, max, p02, p98] = take(Float32Array, 4);
  check(Number.isFinite(min) && min <= p02 && p02 <= p98 && p98 <= max && Number.isFinite(max),
    'Invalid scalar range');
  const step = (max - min) / 65534;
  const values = Float32Array.from(take(Int16Array, VERTICES + STRUCTURES),
    code => code === MISSING ? NaN : min + (code + 32767) * step);
  const cortexValues = values.subarray(0, VERTICES);
  const subcortexValues = values.subarray(VERTICES);
  return {
    min,
    max,
    p02,
    p98,
    scaleKind,
    isParcellated: false,
    hasCortex: cortexValues.some(Number.isFinite),
    hasSubcortex: Boolean(flags & 1),
    cortexValues,
    subcortexValues,
  };
}

function percentile(sorted, fraction) {
  if (!sorted.length) return NaN;
  const index = (sorted.length - 1) * fraction;
  const low = sorted[Math.floor(index)];
  return low + (sorted[Math.ceil(index)] - low) * (index % 1);
}

// Count each source parcel once for statistics, irrespective of its surface area.
function expandParcels(
  values,
  lookup,
  dkCorticalIds = null,
  { zeroIsNonsignificant = false } = {},
) {
  const count = values.length - STRUCTURES;
  const table = new Float32Array(361).fill(NaN);
  for (let i = 0; i < count; i++) table[dkCorticalIds?.[i] ?? i + 1] = values[i];
  const ids = dkCorticalIds ? lookup.desikanKilliany : lookup.glasser360;
  const cortexValues = Float32Array.from(ids, (id, i) => lookup.glasser360[i] ? table[id] : NaN);
  const subcortexValues = values.slice(count);
  const cortexSource = values.subarray(0, count);
  const finite = values.filter(Number.isFinite).sort();
  const hasCortex = cortexSource.some(Number.isFinite);
  const hasSubcortex = subcortexValues.some(Number.isFinite);
  const parcelScheme = dkCorticalIds ? 'desikanKilliany' : 'glasser360';

  if (zeroIsNonsignificant) {
    const positive = finite.filter(value => value > 0);
    const positiveCortex = cortexSource.filter(value => Number.isFinite(value) && value > 0).sort();
    const positiveSubcortex = subcortexValues
      .filter(value => Number.isFinite(value) && value > 0)
      .sort();
    const hasSignificantValues = positive.length > 0;
    const maxPositive = hasSignificantValues ? positive.at(-1) : 0;
    const rawP98 = hasSignificantValues ? percentile(positive, 0.98) : 0;
    const scaleMax = rawP98 > 0 ? rawP98 : maxPositive;
    return {
      cortexValues,
      subcortexValues,
      min: 0,
      max: maxPositive,
      p02: 0,
      p98: scaleMax,
      hasCortex,
      hasSubcortex,
      isParcellated: true,
      parcelScheme,
      zeroIsNonsignificant: true,
      hasSignificantValues,
      parcelValues: positive,
      cortexParcelValues: positiveCortex,
      subcortexParcelValues: positiveSubcortex,
      missing: values.length - finite.length,
    };
  }

  const cortexParcelValues = cortexSource.filter(Number.isFinite).sort();
  const subcortexParcelValues = subcortexValues.filter(Number.isFinite).sort();
  return {
    cortexValues,
    subcortexValues,
    min: finite[0] ?? NaN,
    max: finite.at(-1) ?? NaN,
    p02: percentile(finite, 0.02),
    p98: percentile(finite, 0.98),
    hasCortex,
    hasSubcortex,
    isParcellated: true,
    parcelScheme,
    zeroIsNonsignificant: false,
    hasSignificantValues: finite.length > 0,
    parcelValues: finite,
    cortexParcelValues,
    subcortexParcelValues,
    missing: values.length - finite.length,
  };
}

function decodeVertexBundle({ dimensions, expect, take }, options) {
  const rows = 41;
  const width = VERTICES + STRUCTURES;
  const kernelRadiusMm = dimensions[3];
  check(kernelRadiusMm > 0, 'Invalid NeuroStore kernel radius');
  expect('BMAPC002', [rows, VERTICES, STRUCTURES, kernelRadiusMm], rows * (4 + width * 2));
  const rowMax = take(Float32Array, rows);
  const matrix = take(Uint16Array, rows * width);

  function expand({ row = 0 } = {}) {
    check(Number.isInteger(row) && row >= 0 && row < rows, 'Invalid bundle row');
    const maxScale = rowMax[row];
    check(Number.isFinite(maxScale) && maxScale >= 0, 'Invalid NeuroStore scale');
    const values = new Float32Array(width);
    const positive = [];
    let missing = 0;
    for (let index = 0; index < width; index += 1) {
      const code = matrix[row * width + index];
      if (code === 65535) {
        values[index] = NaN;
        missing += 1;
      } else if (code > 0) {
        check(maxScale > 0, 'Positive NeuroStore code without scale');
        values[index] = (code / 65534) * maxScale;
        positive.push(values[index]);
      }
    }
    const positiveValues = Float32Array.from(positive).sort();
    const max = positiveValues.at(-1) ?? 0;
    return {
      cortexValues: values.subarray(0, VERTICES),
      subcortexValues: values.subarray(VERTICES),
      min: 0,
      max,
      p02: 0,
      p98: percentile(positiveValues, 0.98) || max,
      hasCortex: true,
      hasSubcortex: true,
      isParcellated: false,
      parcelScheme: null,
      zeroIsNonsignificant: true,
      hasSignificantValues: positiveValues.length > 0,
      positiveValues,
      kernelRadiusMm,
      missing,
    };
  }
  return options ? expand(options) : { rows, expand };
}

const bundles = {
  BMAPM001: [105, 360, STRUCTURES, 14],
  BMAPC001: [41, 360, STRUCTURES, 0],
  BMAPE001: [9, 68, STRUCTURES, 14],
};

// Keep the compact matrix cached. Expand only the selected zero-based row.
export function decodeParcelBundle(rawBytes, options) {
  const source = reader(rawBytes);
  if (source.magic === 'BMAPC002') return decodeVertexBundle(source, options);
  const { magic, expect, take } = source;
  check(Object.hasOwn(bundles, magic), 'Unknown parcel bundle');
  const [rows, count] = bundles[magic];
  const width = count + STRUCTURES;
  const Type = magic === 'BMAPC001' ? Float32Array : Int16Array;
  const peakBytes = magic === 'BMAPM001' ? rows * 8 : 0;
  expect(magic, bundles[magic], rows * width * Type.BYTES_PER_ELEMENT + peakBytes);
  const matrix = take(Type, rows * width);
  function expand({ lookup, row = 0, mode = 'combined', dkCorticalIds }) {
    check(Number.isInteger(row) && row >= 0 && row < rows, 'Invalid bundle row');
    const source = matrix.subarray(row * width, (row + 1) * width);
    const values = Float32Array.from(source, code => {
      if (Type === Float32Array) return code;
      return code === MISSING ? NaN : code / 1000;
    });
    if (magic === 'BMAPC001') {
      return expandParcels(values, lookup, null, { zeroIsNonsignificant: true });
    }
    if (magic !== 'BMAPE001') return expandParcels(values, lookup);
    check(['combined', 'sv', 'ct'].includes(mode), 'Unknown ENIGMA mode');
    if (mode === 'sv') values.fill(NaN, 0, count);
    if (mode === 'ct') values.fill(NaN, count);
    const ids = dkCorticalIds ?? [...new Set(lookup.desikanKilliany)].filter(Boolean)
      .sort((left, right) => left - right);
    check(ids.length === count, 'Invalid DK cortical IDs');
    return expandParcels(values, lookup, ids);
  }
  return options ? expand(options) : { rows, expand };
}

async function request(fetcher, url, json = false) {
  const response = await fetcher(url);
  if (!response.ok) throw new Error(url + ' HTTP ' + response.status);
  return json ? response.json() : response.arrayBuffer();
}

function cached(cache, key, load, limit = Infinity) {
  const hit = cache.get(key);
  if (hit) cache.delete(key);
  const pending = hit ?? load().catch(error => {
    if (cache.get(key) === pending) cache.delete(key);
    throw error;
  });
  cache.set(key, pending);
  if (cache.size > limit) cache.delete(cache.keys().next().value);
  return pending;
}

const meshCaches = new WeakMap();

async function runStructureWorker(workerSource, layers) {
  const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
  let worker;
  try {
    worker = new Worker(url);
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data?.type === 'subcortex43' && data.meshes instanceof Map) {
          resolve(data.meshes);
          return;
        }
        reject(new Error(data?.message || 'Unexpected anatomical mesh response'));
      };
      worker.onerror = event => reject(new Error(event.message || 'Anatomical mesh worker failed'));
      worker.onmessageerror = () => reject(new Error('Invalid anatomical mesh response'));
      worker.postMessage(
        { type: 'buildSubcortex43', layers },
        layers.map(layer => layer.bytes),
      );
    });
  } finally {
    worker?.terminate();
    URL.revokeObjectURL(url);
  }
}

export function loadSubcortex43Meshes({
  atlasBaseUrl = './atlases/anatomical-mni152/',
  fetcher = globalThis.fetch,
  workerSource,
} = {}) {
  if (!meshCaches.has(fetcher)) meshCaches.set(fetcher, new Map());
  return cached(meshCaches.get(fetcher), atlasBaseUrl, async () => {
    const layers = await Promise.all(['subcortex', 'cerebellum'].map(async name => {
      const file = name + '.nii.gz';
      return { file, bytes: await request(fetcher, atlasBaseUrl + file) };
    }));
    const meshes = typeof Worker !== 'undefined' && workerSource
      ? await runStructureWorker(workerSource, layers)
      : await buildSmoothSubcortex43(layers);
    check(meshes.size === STRUCTURES, 'Incomplete anatomical atlas');
    return meshes;
  });
}

function geneValues(index, cortex, anatomy, symbols, structures) {
  check(symbols.length && symbols.every(symbol => index.genes.includes(symbol)),
    'Unknown or empty gene selection');
  const cortical = geneExpression(cortex, index, symbols);
  const other = geneExpression(anatomy, index, symbols);
  const values = new Float32Array(360 + STRUCTURES);
  for (let i = 0; i < 360; i++) values[i] = cortical.get(i + 1) ?? NaN;
  structures.forEach(({ id }, i) => {
    values[360 + i] = other.get(id) ?? NaN;
  });
  // BGEX01 returns normalized expression. Standardize across observed parcels only.
  const finite = values.filter(Number.isFinite);
  if (!finite.length) return values;
  const mean = finite.reduce((sum, value) => sum + value, 0) / finite.length;
  const variance = finite.reduce((sum, value) => sum + (value - mean) ** 2, 0) / finite.length;
  const deviation = Math.sqrt(variance) || 1;
  return values.map(value => (value - mean) / deviation);
}

export function createBrainMapsStore({
  workerSource,
  baseUrl = './brain-maps/',
  multimodalBaseUrl = './multimodal/',
  atlasRootUrl = './atlases/',
  atlasBaseUrl,
  fetcher = globalThis.fetch,
} = {}) {
  const assets = new Map();
  const maps = new Map();
  const sharedGenes = multimodalBaseUrl === './multimodal/' && fetcher === globalThis.fetch;
  const binary = (file, decode) => cached(assets, file,
    async () => decode(await request(fetcher, baseUrl + file)));

  function loadParcelLabels(scheme) {
    const dir = scheme === 'desikanKilliany' ? 'desikan-killiany' : 'glasser360';
    return cached(assets, 'parcel-labels:' + dir, async () => {
      const json = await request(fetcher, `${atlasRootUrl}${dir}/atlas.json`, true);
      const map = new Map();
      for (const row of json?.labels || []) {
        map.set(Number(row.id), {
          nameZh: row.name_zh || row.name_en || row.name || '',
          nameEn: row.name_en || row.name || '',
        });
      }
      return map;
    });
  }

  function loadCatalog() {
    return cached(assets, 'catalog', async () => {
      const catalog = await request(fetcher, baseUrl + 'catalog.json', true);
      check(catalog.schemaVersion === 1 && catalog.vertexCount === VERTICES &&
        catalog.structures.length === STRUCTURES, 'Unsupported brain map catalog');
      return catalog;
    });
  }

  async function loadGeometry() {
    return binary((await loadCatalog()).geometry, decodeBrainMapsGeometry);
  }

  async function loadLookup() {
    const catalog = await loadCatalog();
    const lookup = await binary(catalog.lookup, decodeBrainMapsLookup);
    const aligned = catalog.structures.every(({ id, dkId }, i) =>
      id === lookup.structureIds[i] && (dkId ?? 0) === lookup.dkIds[i]);
    check(aligned, 'Structure order differs from catalog');
    return lookup;
  }

  // The application path shares multimodal-data's quantized cache. Only isolated
  // transports (e.g. offline fixtures) need a separate source for these assets.
  function geneIndex() {
    if (sharedGenes) return loadGeneIndex();
    return cached(assets, 'genes',
      () => request(fetcher, multimodalBaseUrl + 'genes-index.json', true));
  }

  function geneMatrix(index, atlasId) {
    if (sharedGenes) return loadGeneMatrix(index, atlasId);
    return cached(assets, atlasId, async () => {
      const entry = index.atlases[atlasId];
      const matrix = decodeGeneMatrix(await request(fetcher, multimodalBaseUrl + entry.file));
      check(matrix.atlasId === atlasId && matrix.nGenes === index.nGenes &&
        matrix.nRegions === entry.nRegions, 'Inconsistent AHBA matrix');
      return matrix;
    });
  }

  async function loadMap(id, { row, mode, gene, geneSetId, genes } = {}) {
    const catalog = await loadCatalog();
    const entry = catalog.maps.find(item => item.id === id);
    check(entry, 'Unknown brain map ' + id);
    if (entry.resolutionKind === 'vertex' || entry.networks) {
      return cached(maps, id, async () => {
        const bytes = await request(fetcher, baseUrl + entry.file);
        if (entry.networks) return { entry, networks: entry.networks, ...decodeNetworkMap(bytes) };
        return { entry, ...decodeScalarMap(bytes, entry.scale) };
      }, 12);
    }
    const lookup = await loadLookup();
    if (entry.category === 'genes') {
      const set = entry.geneSets.find(item => item.id === geneSetId);
      const symbols = genes ?? set?.genes ?? (gene ? [gene] : []);
      const index = await geneIndex();
      const [cortex, anatomy] = await Promise.all([
        geneMatrix(index, 'glasser360'), geneMatrix(index, 'anatomical-mni152'),
      ]);
      const values = geneValues(index, cortex, anatomy, symbols, catalog.structures);
      return { entry, symbols, scaleKind: 'diverging', ...expandParcels(values, lookup) };
    }
    const bundle = await binary(entry.file, decodeParcelBundle);
    const selected = entry.row ?? row ?? 0;
    const data = bundle.expand({
      lookup, row: selected, mode, dkCorticalIds: catalog.dkCorticalIds,
    });
    const scaleKind = entry.id === 'neurostore' ? 'sequential' : 'diverging';
    return {
      entry, row: selected, mode: mode ?? entry.defaultMode, scaleKind, ...data,
    };
  }

  return {
    loadCatalog,
    loadGeometry,
    loadLookup,
    loadMap,
    loadGeneIndex: geneIndex,
    loadParcelLabels,
    loadSubcortex43Meshes: () => loadSubcortex43Meshes({
      atlasBaseUrl, fetcher, workerSource,
    }),
  };
}
