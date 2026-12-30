import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Worker as NodeWorker } from 'node:worker_threads';
import { build } from 'esbuild';
import { gunzipSync } from 'fflate';
import * as THREE from 'three';
import {
  createBrainMapsStore, decodeBrainMapsGeometry, decodeBrainMapsLookup,
  decodeNetworkMap, decodeParcelBundle, decodeScalarMap, loadSubcortex43Meshes,
} from '../src/brain-maps-data.js';
import { BrainMapsLayer } from '../src/brain-maps-layer.js';
import { extractRegionMesh, weldPositions } from '../src/geometry.js';
import { geneExpression, loadGeneIndex, loadGeneMatrix } from '../src/multimodal-data.js';
import { BrainScene, probeAxisViewDirection } from '../src/scene.js';
import { createSmoothingData, SMOOTHING_LEVELS, smoothPositions } from '../src/smoothing.js';
import { parseNifti } from '../src/volume.js';

function asset(path) {
  return readFileSync(new URL('../public/' + path, import.meta.url));
}

function packed(name) {
  return asset('brain-maps/' + name + '.bin.gz');
}

const fetcher = async url => new Response(asset(url));
const store = createBrainMapsStore({ fetcher });
const catalog = await store.loadCatalog();
const geometry = decodeBrainMapsGeometry(packed('cortex-fslr32k'));
const lookup = decodeBrainMapsLookup(packed('lookup'));
const wall = geometry.validMask.indexOf(0);
const valid = geometry.validMask.indexOf(1);

test('fsLR positions, flatmap topology, relief, mask and lookup follow BMAPG002 offsets', () => {
  const raw = gunzipSync(packed('cortex-fslr32k'));
  const view = new DataView(raw.buffer, raw.byteOffset);
  assert.equal(geometry.nVertsL, 32492);
  assert.equal(geometry.nVertsR, 32492);
  assert.equal(geometry.indicesL.length, 64980 * 3);
  assert.equal(geometry.indicesR.length, 64980 * 3);
  assert.equal(geometry.nFlatFacesL, 59013);
  assert.equal(geometry.nFlatFacesR, 58914);
  assert.equal(geometry.flatIndicesL.length, 59013 * 3);
  assert.equal(geometry.flatIndicesR.length, 58914 * 3);
  assert.equal(geometry.posPial[0], Math.fround(view.getInt16(32, true) * 0.05));
  assert.equal(geometry.posInflated[0], Math.fround(view.getInt16(32 + 64984 * 6, true) * 0.05));
  assert.equal(geometry.posFlat[0], Math.fround(view.getInt16(32 + 64984 * 12, true) * 0.05));
  assert.equal(geometry.relief[valid], raw[32 + 64984 * 18 + valid]);
  assert.equal(geometry.validMask.filter(Boolean).length, 59412);
  assert.equal(lookup.glasser360[wall], 0);
  assert.equal(lookup.desikanKilliany[wall], 0);
  assert.deepEqual([...lookup.structureIds], catalog.structures.map(row => row.id));
  const mid = gunzipSync(packed('lookup'));
  const coords = new DataView(mid.buffer, mid.byteOffset + 24 + 4 * 64984);
  assert.equal(lookup.midthicknessCoords[12], coords.getInt16(24, true) * 0.25);
  assert.throws(() => decodeBrainMapsGeometry(raw.subarray(0, 24)), /size/);
  assert.throws(() => decodeBrainMapsGeometry(raw.subarray(0, -1)), /size/);
  assert.throws(() => decodeBrainMapsLookup(raw), /header/);
});

test('Yeo and Shirer labels preserve zero, coverage padding and anatomical scope', () => {
  for (const name of ['yeo7', 'shirer13']) {
    const bytes = packed('networks/' + name);
    const data = decodeNetworkMap(bytes);
    const raw = gunzipSync(bytes);
    const coverage = new DataView(raw.buffer, raw.byteOffset + 24 + 64984 + 44);
    assert.equal(data.cortexLabels.length, 64984);
    assert.equal(data.cortexLabels[wall], 0);
    assert.equal(data.subcortexLabels.length, 43);
    assert.ok(!data.subcortexLabels.subarray(0, 15).some(Boolean));
    assert.equal(data.subcortexLabels.some(Boolean), name === 'shirer13');
    assert.equal(data.subcortexCoverage[25], coverage.getFloat32(25 * 4, true));
    assert.throws(() => decodeNetworkMap(raw.subarray(0, -4)), /size/);
  }
});

test('PET and MEG reconstruct every code including -32768, limits and coverage', async () => {
  for (const id of ['pet_d2', 'meg_alpha']) {
    const bytes = packed('scalar/' + id);
    const data = decodeScalarMap(bytes);
    const raw = gunzipSync(bytes);
    const codes = new DataView(raw.buffer, raw.byteOffset + 40);
    assert.equal(data.hasSubcortex, id === 'pet_d2');
    assert.equal(data.subcortexValues.some(Number.isFinite), data.hasSubcortex);
    assert.equal(data.scaleKind, 'sequential');
    for (let i = 0; i < 64984 + 43; i++) {
      const code = codes.getInt16(2 * i, true);
      const value = i < 64984 ? data.cortexValues[i] : data.subcortexValues[i - 64984];
      const expected = data.min + (code + 32767) * (data.max - data.min) / 65534;
      if (code === -32768) assert.ok(Number.isNaN(value));
      else assert.ok(Math.abs(value - expected) < 1e-6);
    }
  }
  assert.equal((await store.loadMap('org_gene_pc1')).scaleKind, 'diverging');
});

test('compact bundles expand individual rows without filling the wall or unranked 209', () => {
  const nm = packed('nm22-bundle');
  const bundle = decodeParcelBundle(nm);
  assert.equal(bundle.rows, 105);
  const data = bundle.expand({ lookup, row: 104 });
  const raw = gunzipSync(nm);
  const row = new DataView(raw.buffer, raw.byteOffset + 24 + 104 * 403 * 2);
  const code = row.getInt16(2 * (lookup.glasser360[valid] - 1), true);
  assert.equal(data.cortexValues[valid], Math.fround(code / 1000));
  assert.ok(Number.isNaN(data.cortexValues[wall]));
  assert.throws(() => bundle.expand({ lookup, row: 105 }), /row/);
  const cognitive = decodeParcelBundle(packed('neurostore-41'), { lookup, row: 40 });
  assert.equal(cognitive.missing, catalog.vertexCount - catalog.validCount + 1);
  assert.ok(Number.isNaN(cognitive.subcortexValues[lookup.structureIds.indexOf(209)]));
  assert.ok(Number.isNaN(cognitive.cortexValues[wall]));
});

test('NeuroStore vertex bundle validates dimensions, radius, size and row bounds', () => {
  const raw = gunzipSync(packed('neurostore-41'));
  const bundle = decodeParcelBundle(raw);
  assert.equal(bundle.rows, 41);
  for (const row of [-1, 0.5, 41]) {
    assert.throws(() => bundle.expand({ row }), /row/);
  }
  assert.throws(() => decodeParcelBundle(raw.subarray(0, -1)), /payload size/);
  const view = new DataView(raw.buffer, raw.byteOffset);
  for (const offset of [8, 12, 16, 20]) {
    const saved = view.getUint32(offset, true);
    view.setUint32(offset, 0, true);
    assert.throws(() => decodeParcelBundle(raw), /header|radius/);
    view.setUint32(offset, saved, true);
  }
  const first = bundle.expand();
  const vertex = first.cortexValues.findIndex(value => value > 0);
  const code = view.getUint16(24 + 41 * 4 + vertex * 2, true);
  assert.equal(first.cortexValues[vertex], Math.fround(code / 65534 * view.getFloat32(24, true)));
});

test('legacy BMAPC001 still expands exact Glasser scores and missing nuclei', () => {
  const raw = Buffer.alloc(24 + 41 * 403 * 4);
  raw.write('BMAPC001');
  raw.writeUInt32LE(41, 8);
  raw.writeUInt32LE(360, 12);
  raw.writeUInt32LE(43, 16);
  raw.writeFloatLE(4.25, 24 + (lookup.glasser360[valid] - 1) * 4);
  raw.writeFloatLE(NaN, 24 + (360 + lookup.structureIds.indexOf(209)) * 4);
  const legacy = decodeParcelBundle(raw, { lookup });
  assert.equal(legacy.isParcellated, true);
  assert.equal(legacy.zeroIsNonsignificant, true);
  assert.equal(legacy.missing, 1);
  assert.equal(legacy.cortexValues[valid], 4.25);
  assert.ok(Number.isNaN(legacy.cortexValues[wall]));
  assert.ok(Number.isNaN(legacy.subcortexValues[lookup.structureIds.indexOf(209)]));
  assert.deepEqual(legacy.parcelValues, Float32Array.of(4.25));
});

test('nine ENIGMA rows preserve right DK offset, CT/SV isolation and 14 true nuclei', async () => {
  const bundle = decodeParcelBundle(packed('enigma-18'));
  assert.equal(bundle.rows, 9);
  const right = lookup.desikanKilliany.indexOf(42);
  const raw = gunzipSync(packed('enigma-18'));
  for (const entry of catalog.maps.filter(item => item.category === 'clinical')) {
    const both = await store.loadMap(entry.id);
    const ct = await store.loadMap(entry.id, { mode: 'ct' });
    const sv = await store.loadMap(entry.id, { mode: 'sv' });
    const source = new DataView(raw.buffer, raw.byteOffset + 24 + 2 * entry.row * 111);
    assert.equal(both.cortexValues[right], Math.fround(source.getInt16(68, true) / 1000));
    assert.deepEqual(both.cortexValues, ct.cortexValues);
    assert.deepEqual(both.subcortexValues, sv.subcortexValues);
    assert.ok(sv.cortexValues.every(Number.isNaN));
    assert.ok(ct.subcortexValues.every(Number.isNaN));
    assert.equal(sv.subcortexValues.filter(Number.isFinite).length, 14);
    assert.ok(Number.isNaN(both.cortexValues[wall]));
    catalog.structures.forEach(({ dkId }, i) => {
      assert.equal(Number.isFinite(sv.subcortexValues[i]), Boolean(dkId));
    });
  }
});

test('AHBA sets and single genes reuse quantized matrix requests and preserve missing parcels',
  async () => {
    const files = [];
    const genes = createBrainMapsStore({
      fetcher: url => {
        files.push(url);
        return fetcher(url);
      },
    });
    assert.equal((await genes.loadGeneIndex()).genes.length, 15633);
    const single = await genes.loadMap('ahba', { gene: 'DRD2' });
    const set = await genes.loadMap('ahba', { geneSetId: 'set_dopamine' });
    assert.equal(files.filter(file => file.includes('/genes/')).length, 2);
    assert.ok(Number.isNaN(single.cortexValues[wall]));
    assert.ok(single.missing > 0);
    assert.ok(set.subcortexValues.some(Number.isFinite));
    assert.notDeepEqual(single.subcortexValues, set.subcortexValues);
    const parcels = new Map();
    lookup.glasser360.forEach((id, i) => parcels.set(id, single.cortexValues[i]));
    const finite = [...parcels.values(), ...single.subcortexValues].filter(Number.isFinite);
    assert.ok(Math.abs(finite.reduce((sum, value) => sum + value, 0)) < 1e-5);
  });

test('default transport shares both existing AHBA matrices and aligns anatomical IDs', async t => {
  const previous = globalThis.fetch;
  const files = [];
  globalThis.fetch = url => {
    files.push(url);
    return fetcher(url);
  };
  t.after(() => {
    globalThis.fetch = previous;
  });
  const shared = createBrainMapsStore();
  const index = await loadGeneIndex();
  const cortical = await loadGeneMatrix(index, 'glasser360');
  const anatomy = await loadGeneMatrix(index, 'anatomical-mni152');
  const data = await shared.loadMap('ahba', { gene: 'DRD2' });
  assert.equal(await shared.loadGeneIndex(), index);
  assert.equal(files.filter(file => file.includes('/genes/')).length, 2);
  const cortex = geneExpression(cortical, index, ['DRD2']);
  const other = geneExpression(anatomy, index, ['DRD2']);
  const raw = [...cortex.values(), ...catalog.structures.map(row => other.get(row.id))];
  const finite = raw.filter(Number.isFinite);
  const mean = finite.reduce((sum, value) => sum + value, 0) / finite.length;
  const variance = finite.reduce((sum, value) => sum + (value - mean) ** 2, 0) / finite.length;
  catalog.structures.forEach(({ id }, i) => {
    const expected = (other.get(id) - mean) / Math.sqrt(variance);
    const value = data.subcortexValues[i];
    if (Number.isFinite(expected)) assert.ok(Math.abs(expected - value) < 1e-5);
    else assert.ok(Number.isNaN(value));
  });
});

test('store retries failed requests, deduplicates concurrent loads and evicts least recent map',
  async () => {
    const files = [];
    const local = createBrainMapsStore({
      fetcher: async url => {
        files.push(url);
        if (files.length === 1) return new Response(null, { status: 503 });
        return fetcher(url);
      },
    });
    assert.equal(files.length, 0);
    await assert.rejects(local.loadCatalog(), /503/);
    const [first, second] = await Promise.all([local.loadMap('yeo7'), local.loadMap('yeo7')]);
    assert.equal(first, second);
    assert.equal(files.length, 3);
    const ids = catalog.maps.filter(row => row.resolutionKind === 'vertex').map(row => row.id);
    for (const id of ids.slice(0, 11)) await local.loadMap(id);
    assert.equal(await local.loadMap('yeo7'), first);
    await local.loadMap(ids[11]);
    await local.loadMap(ids[0]);
    assert.equal(files.filter(file => file.endsWith(ids[0] + '.bin.gz')).length, 2);
    assert.equal(await local.loadMap('yeo7'), first);
  });

test('lazy NIfTI extraction welds all 43 anatomical meshes and caches by source', async () => {
  const meshes = await loadSubcortex43Meshes({ fetcher });
  assert.equal(meshes, await store.loadSubcortex43Meshes());
  assert.equal(meshes.size, 43);
  assert.deepEqual([...meshes.keys()], [...lookup.structureIds]);
  for (const { positions, indices } of meshes.values()) {
    assert.ok(positions.every(Number.isFinite));
    assert.ok(positions.length && positions.length / 3 < indices.length);
    assert.equal(positions.length % 3, 0);
    assert.equal(indices.length % 3, 0);
    assert.ok(indices.every(index => (
      Number.isInteger(index) && index >= 0 && index < positions.length / 3
    )));
  }
});

function anatomicalLayers() {
  return ['subcortex.nii.gz', 'cerebellum.nii.gz'].map(file => ({
    file,
    bytes: Uint8Array.from(asset('atlases/anatomical-mni152/' + file)).buffer,
  }));
}

test('all anatomical meshes match 3-voxel extraction and 90 Taubin cycles exactly', async () => {
  assert.equal(SMOOTHING_LEVELS[2].cycles, 90);
  const meshes = await store.loadSubcortex43Meshes();
  for (const layer of anatomicalLayers()) {
    const volume = await parseNifti(layer.bytes, layer.file);
    const spacing = Math.min(...volume.spacing);
    for (const region of volume.regions) {
      const raw = extractRegionMesh(volume, region, { smoothVox: 3 });
      const welded = weldPositions(raw.positions, 0.0001);
      const smoothing = createSmoothingData(welded.positions, welded.indices, spacing);
      const expected = smoothPositions(smoothing, 2);
      const { positions, indices } = meshes.get(region.id);
      assert.ok(positions.some((value, index) => Math.abs(value - welded.positions[index]) > 0.01));
      assert.deepEqual(positions, expected);
      assert.deepEqual(indices, welded.indices);
    }
  }
});

test('the worker transfers the exact fallback meshes without Three.js', async context => {
  const bundle = await build({
    entryPoints: ['../src/mesh-worker.js'],
    absWorkingDir: import.meta.dirname,
    bundle: true,
    write: false,
    format: 'iife',
    target: 'es2020',
    minify: true,
    metafile: true,
  });
  assert.ok(!Object.keys(bundle.metafile.inputs).some(path => path.includes('/three/')));

  // Adapt the browser worker's two message methods to a real Node worker thread.
  const bridge = `
    const { parentPort } = require('node:worker_threads');
    const self = {
      postMessage(message, transfer) {
        parentPort.postMessage({ message, transferred: transfer?.length }, transfer);
      },
    };
    parentPort.on('message', data => self.onmessage({ data }));
  `;
  const worker = new NodeWorker(bridge + bundle.outputFiles[0].text, { eval: true });
  context.after(() => worker.terminate());
  const layers = anatomicalLayers();
  const response = once(worker, 'message');
  worker.postMessage({ type: 'buildSubcortex43', layers }, layers.map(layer => layer.bytes));
  const [{ message, transferred }] = await response;
  assert.equal(message.type, 'subcortex43', message.message);
  assert.equal(transferred, 2 * 43);
  assert.deepEqual(message.meshes, await store.loadSubcortex43Meshes());
});

test('a failed structure worker releases its URL and allows a fresh attempt', async context => {
  const originalWorker = globalThis.Worker;
  const terminated = [];
  const revoke = context.mock.method(URL, 'revokeObjectURL');
  globalThis.Worker = class {
    constructor(url) {
      this.url = url;
    }
    postMessage({ type }) {
      assert.equal(type, 'buildSubcortex43');
      this.onmessage({ data: { type: 'error', message: 'Mesh build failed' } });
    }
    terminate() {
      terminated.push(this.url);
    }
  };
  context.after(() => {
    if (originalWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = originalWorker;
  });
  const local = createBrainMapsStore({ fetcher: url => fetcher(url), workerSource: 'worker' });
  await assert.rejects(local.loadSubcortex43Meshes(), /Mesh build failed/);
  await assert.rejects(local.loadSubcortex43Meshes(), /Mesh build failed/);
  assert.equal(new Set(terminated).size, 2);
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), terminated);
});

test('all 43 matte structures retain normals and report their group on raycast', async context => {
  const subcortexMeshes = await store.loadSubcortex43Meshes();
  const layer = new BrainMapsLayer({ geometry, lookup, catalog, subcortexMeshes });
  context.after(() => layer.dispose());
  layer.applyMapData(await store.loadMap('enigma_scz', { mode: 'sv' }));
  layer.setDisplayMode('subcortex-only');
  assert.equal(layer.subcortexGroup.children.length, 43);
  for (const structure of catalog.structures) {
    const mesh = layer.structures.get(structure.id);
    const { material } = mesh;
    assert.ok(material instanceof THREE.MeshStandardMaterial);
    assert.ok(material.roughness >= 0.72 && material.roughness <= 0.78);
    assert.equal(material.metalness, 0.02);
    assert.equal(material.opacity, 1);
    const { normal, position } = mesh.geometry.attributes;
    assert.equal(normal.count, position.count);
    assert.ok(normal.array.every(Number.isFinite));
    assert.ok(normal.array.some(value => Math.abs(value) > 0.5));

    // Start just outside one face so neighbouring structures cannot hide the target.
    const triangle = new THREE.Triangle();
    triangle.setFromAttributeAndIndices(position, ...mesh.geometry.index.array.subarray(0, 3));
    const direction = triangle.getNormal(new THREE.Vector3());
    const origin = triangle.getMidpoint(new THREE.Vector3()).addScaledVector(direction, 0.001);
    const hit = layer.pick(new THREE.Raycaster(origin, direction.negate()));
    assert.equal(hit?.structureId, structure.id);
    assert.equal(hit.structureGroup, structure.group);
  }
});

function vertexHex(layer, index) {
  return new THREE.Color().fromArray(layer.colors, 3 * index).getHexString();
}

test('real layers share buffers, preserve neutral masks, switch shape and order depth passes',
  async context => {
    const subcortexMeshes = await store.loadSubcortex43Meshes();
    const layer = new BrainMapsLayer({ geometry, lookup, catalog, subcortexMeshes });
    context.after(() => layer.dispose());
    const colors = layer.colors;
    const payload = await store.loadMap('yeo7');
    layer.applyMapData(payload);
    const target = vertexHex(layer, valid);
    const other = payload.cortexLabels.findIndex(id => id && id !== payload.cortexLabels[valid]);
    const before = vertexHex(layer, other);
    layer.applyMapData(payload, { highlightNetworkId: payload.cortexLabels[valid] });
    assert.equal(vertexHex(layer, valid), target);
    assert.notEqual(vertexHex(layer, other), before);
    assert.equal(vertexHex(layer, wall), 'c9cfd6');
    const sv = await store.loadMap('enigma_scz', { mode: 'sv' });
    const legend = layer.applyMapData(sv);
    assert.equal(legend.min, -legend.max);
    assert.equal(vertexHex(layer, valid), 'dde2e7');
    assert.equal(vertexHex(layer, wall), 'c9cfd6');
    assert.equal(layer.structures.get(108).material.color.getHexString(), 'dde2e7');
    assert.notEqual(layer.structures.get(104).material.color.getHexString(), 'dde2e7');
    layer.setTheme(true);
    assert.equal(layer.structures.get(108).material.color.getHexString(), '3d4754');
    assert.notEqual(layer.structures.get(104).material.color.getHexString(), '3d4754');
    assert.equal(vertexHex(layer, valid), '3d4754');
    assert.equal(vertexHex(layer, wall), '353e49');
    assert.equal(colors, layer.colors);
    layer.setDisplayMode('translucent');
    // ENIGMA SV-only has no cortical data: block solid, inflated and flat transitions.
    layer.setDisplayMode('solid');
    assert.equal(layer.displayMode, 'translucent');
    layer.setShape('inflated');
    assert.equal(layer.shape, 'pial');
    layer.setShape('flat');
    assert.equal(layer.shape, 'pial');
    for (const mesh of layer.structures.values()) {
      assert.equal(mesh.renderOrder, 1);
      assert.equal(mesh.material.transparent, false);
      assert.equal(mesh.material.depthWrite, true);
    }
    layer.cortex.forEach((mesh, index) => {
      const depth = layer.depthPasses[index];
      assert.equal(mesh.geometry.attributes.color.array.buffer, colors.buffer);
      assert.equal(mesh.geometry, depth.geometry);
      assert.equal(depth.visible, true);
      assert.equal(depth.material.colorWrite, false);
      assert.equal(depth.material.depthWrite, true);
      assert.equal(depth.renderOrder, 2);
      assert.equal(mesh.renderOrder, 3);
      assert.equal(mesh.material.depthFunc, THREE.EqualDepth);
      assert.equal(mesh.material.depthTest, true);
      assert.equal(mesh.material.depthWrite, false);
      assert.equal(mesh.material.transparent, true);
      assert.equal(mesh.material.opacity, 0.24);
    });
    const combined = await store.loadMap('enigma_scz', { mode: 'combined' });
    layer.applyMapData(combined);
    layer.setShape('inflated');
    assert.equal(layer.subcortexGroup.visible, false);
    assert.equal(layer.displayMode, 'solid');
    assert.ok(layer.displayBounds.equals(geometry.boundsInflated));
    assert.equal(layer.cortex[1].geometry.attributes.position.array.buffer,
      geometry.posInflated.buffer);
    assert.equal(layer.cortex[0].geometry.getIndex().count, 64980 * 3);

    layer.setShape('flat');
    assert.equal(layer.subcortexGroup.visible, false);
    assert.equal(layer.displayMode, 'solid');
    assert.ok(layer.displayBounds.equals(geometry.boundsFlat));
    assert.equal(layer.cortex[0].geometry.attributes.position.array.buffer,
      geometry.posFlat.buffer);
    assert.equal(layer.cortex[0].geometry.getIndex().count, 59013 * 3);
    assert.equal(layer.cortex[1].geometry.getIndex().count, 58914 * 3);
    assert.equal(layer.cortex[0].material.side, THREE.DoubleSide);

    layer.setDisplayMode('subcortex-only');
    assert.equal(layer.shape, 'pial');
    assert.equal(layer.cortex[0].geometry.getIndex().count, 64980 * 3);
    assert.equal(layer.cortexGroup.visible, false);
    assert.equal(layer.subcortexGroup.visible, true);
    layer.setDisplayMode('solid');
    assert.equal(layer.cortex[0].material.depthWrite, true);
    assert.equal(layer.cortex[0].material.transparent, false);
    assert.equal(layer.depthPasses[0].visible, false);
  });

function triangleLayer() {
  const positions = Float32Array.of(-6, 0, 1, -4, 0, 1, -6, 2, 1, 0, 0, 1, 2, 0, 1, 0, 2, 1);
  const indices = Uint16Array.of(0, 1, 2);
  const inflated = positions.map((value, index) => index % 3 === 2 ? 9 : value);
  const flat = Float32Array.of(-6, 0, 0, -4, 0, 0, -6, 0, 2, 0, 0, 0, 2, 0, 0, 0, 0, 2);
  return new BrainMapsLayer({
    geometry: {
      posPial: positions,
      posInflated: inflated,
      posFlat: flat,
      boundsPial: new THREE.Box3().setFromArray(positions),
      boundsInflated: new THREE.Box3().setFromArray(inflated),
      boundsFlat: new THREE.Box3().setFromArray(flat),
      indicesL: indices,
      indicesR: indices,
      flatIndicesL: indices,
      flatIndicesR: indices,
      nVertsL: 3,
      nVertsR: 3,
      validMask: Uint8Array.of(1, 1, 1, 1, 1, 1),
      relief: new Uint8Array(6),
    },
    lookup: { midthicknessCoords: positions.map(value => value * 10) },
    catalog: { structures: [catalog.structures[0]] },
    subcortexMeshes: new Map([[104, {
      positions: Float32Array.of(0, 0, 0, 2, 0, 0, 0, 2, 0), indices,
    }]]),
  });
}

test('raycasting renormalizes finite weights, keeps nearest discrete labels and anatomical MNI',
  context => {
    const layer = triangleLayer();
    context.after(() => layer.dispose());
    const ray = new THREE.Raycaster(new THREE.Vector3(0.5, 0.5, 12), new THREE.Vector3(0, 0, -1));
    layer.applyMapData({
      cortexValues: [0, 0, 0, 2, 8, NaN], subcortexValues: [5], p02: 2, p98: 8,
    });
    const hit = layer.pick(ray);
    assert.equal(hit.vertexIndex, 3);
    assert.equal(hit.value, 4);
    assert.deepEqual(hit.mni, [0, 0, 10]);
    layer.setDisplayMode('translucent');
    const deep = layer.pick(ray);
    assert.equal(deep.structureId, 104);
    assert.equal(deep.value, 5);
    assert.equal(deep.structureNameZh, catalog.structures[0].nameZh);
    layer.setShape('inflated');
    assert.deepEqual(layer.pick(ray), hit);
    layer.setShape('flat');
    const flatRay = new THREE.Raycaster(new THREE.Vector3(0.5, -10, 0.5), new THREE.Vector3(0, 1, 0));
    assert.deepEqual(layer.pick(flatRay), hit);
    layer.applyMapData({
      cortexLabels: [1, 2, 3, 3, 1, 2], subcortexLabels: [0], networks: catalog.maps[0].networks,
    });
    assert.equal(layer.pick(flatRay).networkId, 3);
    layer.geometry.validMask[3] = 0;
    assert.equal(layer.pick(flatRay), null);
    layer.setDisplayMode('subcortex-only');
    assert.equal(layer.pick(ray).missing, true);
  });

test('continuous picking keeps zero and missing boundaries and interpolates positives', context => {
  const layer = triangleLayer();
  context.after(() => layer.dispose());
  const ray = new THREE.Raycaster(new THREE.Vector3(0.5, 0.5, 12), new THREE.Vector3(0, 0, -1));
  const payload = {
    isParcellated: false,
    zeroIsNonsignificant: true,
    cortexValues: Float32Array.of(0, 0, 0, 2, 8, 0),
    subcortexValues: Float32Array.of(0),
    p98: 8,
  };
  layer.applyMapData(payload);
  // Triangle weights 1/2, 1/4, 1/4 become 2/3, 1/3, 0 over the two positive corners.
  assert.equal(layer.pick(ray).value, 4);
  ray.ray.origin.set(0.25, 1.5, 12);
  const zero = layer.pick(ray);
  assert.equal(zero.vertexIndex, 5);
  assert.equal(zero.value, 0);
  assert.equal(zero.nonsignificant, true);
  assert.equal(zero.missing, false);
  payload.cortexValues[5] = NaN;
  assert.equal(layer.pick(ray).missing, true);
  ray.ray.origin.set(0.5, 0.5, 12);
  assert.equal(layer.pick(ray).value, 4);
  payload.cortexValues[4] = 0;
  assert.equal(layer.pick(ray).value, 2);
  layer.setShape('inflated');
  assert.equal(layer.pick(ray).value, 2);
  layer.setShape('flat');
  const flatRay = new THREE.Raycaster(new THREE.Vector3(0.5, -10, 0.5), new THREE.Vector3(0, 1, 0));
  assert.equal(layer.pick(flatRay).value, 2);
});

test('all 41 NeuroStore concepts produce positive non-degenerate scales and distinguish 0 vs NaN',
  async context => {
    const subcortexMeshes = await store.loadSubcortex43Meshes();
    const layer = new BrainMapsLayer({ geometry, lookup, catalog, subcortexMeshes });
    context.after(() => layer.dispose());
    const nsEntry = catalog.maps.find(item => item.id === 'neurostore');
    assert.equal(nsEntry.concepts.length, 41);
    for (let row = 0; row < nsEntry.concepts.length; row += 1) {
      const payload = await store.loadMap('neurostore', { row });
      assert.equal(payload.zeroIsNonsignificant, true);
      assert.equal(payload.isParcellated, false);
      assert.equal(payload.parcelScheme, null);
      assert.equal(payload.kernelRadiusMm, 6);
      assert.equal(payload.hasSignificantValues, true);
      assert.equal(payload.hasCortex, true);
      assert.equal(payload.hasSubcortex, true);
      const positives = payload.cortexValues.filter(value => value > 0);
      assert.ok(positives.length > 0);
      const nuclei = payload.subcortexValues.filter(value => value > 0);
      const sorted = Float32Array.from([...positives, ...nuclei]).sort();
      assert.deepEqual(payload.positiveValues, sorted);
      assert.equal(payload.max, sorted.at(-1));
      const rank = 0.98 * (sorted.length - 1);
      const lower = sorted[Math.floor(rank)];
      assert.equal(payload.p98, lower + (sorted[Math.ceil(rank)] - lower) * (rank % 1));
      assert.equal(payload.scaleKind, 'sequential');
      const legend = layer.applyMapData(payload);
      assert.equal(legend.kind, 'sequential', nsEntry.concepts[row].nameEn);
      assert.ok(legend.max > 0, nsEntry.concepts[row].nameEn);
      // Structure 209 (Brain-Stem) is NaN (missing), never merged with non-significant 0.
      const brainstemIndex = lookup.structureIds.indexOf(209);
      assert.ok(Number.isNaN(payload.subcortexValues[brainstemIndex]));
    }
    // Even the sparsest concepts must render positive vertices in color.
    for (const target of [
      'impulsivity',
      'selective attention',
      'inhibition',
      'anticipation',
      'sustained attention',
    ]) {
      const targetRow = nsEntry.concepts.findIndex(c => c.nameEn.toLowerCase() === target);
      assert.ok(targetRow >= 0, `Missing NeuroStore concept ${target}`);
      const conceptData = await store.loadMap('neurostore', { row: targetRow });
      const conceptLegend = layer.applyMapData(conceptData);
      assert.equal(conceptLegend.kind, 'sequential', target);
      assert.ok(conceptLegend.max > 2, `Expected positive max > 2 for ${target}`);
      const posVertex = conceptData.cortexValues.findIndex(v => Number.isFinite(v) && v > 0);
      const zeroVertex = conceptData.cortexValues.findIndex(v => v === 0);
      assert.ok(posVertex >= 0 && zeroVertex >= 0, target);
      assert.notEqual(vertexHex(layer, posVertex), vertexHex(layer, zeroVertex), target);
    }
  });

test('parcellated brain maps never interpolate across parcel boundaries on pial, inflated or flat',
  context => {
    const layer = triangleLayer();
    layer.lookup.desikanKilliany = Uint16Array.of(1, 2, 3, 47, 48, 49);
    context.after(() => layer.dispose());
    const ray = new THREE.Raycaster(new THREE.Vector3(0.5, 0.5, 12), new THREE.Vector3(0, 0, -1));
    layer.applyMapData({
      isParcellated: true,
      parcelScheme: 'desikanKilliany',
      cortexValues: Float32Array.of(0, 0, 0, -0.536, 0.25, NaN),
      subcortexValues: Float32Array.of(-0.1),
      parcelValues: Float32Array.of(-0.536, -0.1, 0.25),
      p02: -0.536,
      p98: 0.25,
      scaleKind: 'diverging',
      hasCortex: true,
    });
    const pialHit = layer.pick(ray);
    assert.equal(pialHit.vertexIndex, 3);
    assert.equal(pialHit.parcelId, 47);
    assert.equal(pialHit.parcelScheme, 'desikanKilliany');
    assert.ok(Math.abs(pialHit.value - (-0.536)) < 1e-6);

    layer.setShape('inflated');
    assert.ok(Math.abs(layer.pick(ray).value - (-0.536)) < 1e-6);

    layer.setShape('flat');
    const flatRay = new THREE.Raycaster(new THREE.Vector3(0.5, -10, 0.5), new THREE.Vector3(0, 1, 0));
    const flatHit = layer.pick(flatRay);
    assert.equal(flatHit.parcelId, 47);
    assert.ok(Math.abs(flatHit.value - (-0.536)) < 1e-6);
  });

test('probe views are perpendicular unit vectors and preserve side or azimuth across zoom', () => {
  const cases = [
    [0, [3, -4, 5], 0, [0, -1, 0.18]],
    [0, [0, -1, 10], 0, [0, 1, 0.18]],
    [1, [3, 4, 0], -20, [1, 0, 0.16]],
    [1, [-3, 4, 0], 20, [-1, 0, 0.16]],
    [1, [-1, 10, 0], 3, [1, 0, 0.16]],
    [1, [1, -10, 0], 2, [-1, 0, 0.16]],
    [2, [-3, -4, 6], 20, [-3, -4, 0]],
    [2, [1, 0, 10], 2, [-0.85, 0.52, 0]],
    [2, [0, 0, -1], 3, [0.85, 0.52, 0]],
  ];
  for (const [axis, input, probeX, expected] of cases) {
    const direction = new THREE.Vector3(...input).multiplyScalar(100);
    const original = direction.clone();
    const result = probeAxisViewDirection(axis, direction, [probeX, 0, 0]);
    assert.deepEqual(direction, original);
    assert.equal(result[axis], 0);
    assert.ok(Math.abs(Math.hypot(...result) - 1) < 1e-12);
    const target = new THREE.Vector3(...expected).normalize();
    assert.ok(target.distanceTo(new THREE.Vector3(...result)) < 1e-12);
  }
  for (const axis of [null, -1, 3, '0']) {
    assert.equal(probeAxisViewDirection(axis, [1, 0, 0]), null);
  }
});

test('headless selection fits immediately while opt-out and deselection keep the camera', context => {
  const { scene } = sceneFixture(context);
  scene.setCoordinateProbeMode(true);
  const initial = scene.camera.position.clone();
  scene.setCoordinateProbeAxis(1, { alignCamera: false });
  assert.deepEqual(scene.camera.position, initial);
  scene.toggleCoordinateProbeAxis(2);
  assert.equal(scene.camera.position.z, 0);
  assert.equal(scene._viewMotion, null);
  const aligned = scene.camera.position.clone();
  scene.toggleCoordinateProbeAxis(2);
  assert.deepEqual(scene.camera.position, aligned);
  assert.equal(scene._viewMotion, null);
  scene._flyTo(scene._viewFrame('top', false));
  assert.ok(scene._viewMotion);
});

test('stage selection animates over 340 ms and respects reduced motion', context => {
  const { scene } = sceneFixture(context);
  scene.setCoordinateProbeMode(true);
  scene.container = {};
  const initial = scene.camera.position.clone();
  scene.toggleCoordinateProbeAxis(0);
  const { start } = scene._viewMotion;
  assert.deepEqual(scene.camera.position, initial);
  scene._advanceView(start + 170);
  assert.ok(scene.camera.position.x > 0 && scene.camera.position.x < initial.x);
  scene._advanceView(start + 340);
  assert.ok(Math.abs(scene.camera.position.x) < 1e-10);
  assert.equal(scene._viewMotion, null);
  scene.clearCoordinateProbeAxis();
  assert.equal(scene._viewMotion, null);
  scene.container.ownerDocument = { defaultView: { matchMedia: () => ({ matches: true }) } };
  scene.toggleCoordinateProbeAxis(1);
  assert.equal(scene.camera.position.y, 0);
  assert.equal(scene._viewMotion, null);
});

function sceneFixture(context) {
  const previous = globalThis.window;
  globalThis.window = new EventTarget();
  context.after(() => {
    if (previous) globalThis.window = previous;
    else delete globalThis.window;
  });
  const canvas = new EventTarget();
  canvas.style = {};
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 400 });
  canvas.setPointerCapture = id => {
    canvas.captured = id;
  };
  canvas.hasPointerCapture = id => canvas.captured === id;
  canvas.releasePointerCapture = pointerId => {
    canvas.captured = null;
    canvas.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId }));
  };
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.position.set(80, 90, 200);
  const target = new THREE.Vector3();
  const calls = [];
  const scene = Object.create(BrainScene.prototype);
  Object.assign(scene, {
    renderer: { domElement: canvas }, camera,
    controls: {
      target, enabled: true,
      update() {
        camera.lookAt(target);
        camera.updateMatrixWorld();
      },
    },
    brainMapsStore: store, scene: new THREE.Scene(), roiGroup: new THREE.Group(),
    regions: new Map(), networkRegions: new Set(), selected: null, hovered: null,
    raycaster: new THREE.Raycaster(), pointer: new THREE.Vector2(),
    bounds: new THREE.Box3(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50)),
    referenceShell: new THREE.Mesh(), _referenceShellDepth: new THREE.Mesh(),
    referenceShellOptions: { visible: false, opacity: 0.34, style: 'frosted' },
    options: { clip: 1 }, clipPlane: new THREE.Plane(),
    isOverlayOpen: () => false,
    onProbePreview: point => calls.push(['preview', point]),
    onProbeCommit: point => calls.push(['commit', point]),
    onProbeCancel: () => calls.push(['cancel']),
    onBrainMapPick: hit => calls.push(['pick', hit]),
    onBrainMapHover: hit => calls.push(['hover', hit]),
  });
  scene.controls.update();
  scene._updateReferenceShell();
  scene._installPointerEvents();
  context.after(() => {
    scene.probeLayer?.dispose();
    scene.brainMapsLayer?.dispose();
  });
  function pointer(type, clientX = 200, clientY = 200, pointerId = 5) {
    canvas.dispatchEvent(Object.assign(new Event(type), {
      clientX, clientY, pointerId, isPrimary: true, button: 0,
    }));
  }
  return { scene, calls, pointer, canvas };
}

test('scene activation, selection, theme, bounds and exact prior visibility survive mode changes',
  async context => {
    const { scene, calls, pointer } = sceneFixture(context);
    scene.surface = new THREE.Mesh();
    scene.surface.visible = false;
    scene.tractLayer = { group: new THREE.Group(), setVisible() {} };
    scene.setReferenceShellOptions({ visible: true });
    const pending = scene.setBrainMapsMode(true);
    await scene.setBrainMapsMode(false);
    assert.equal(await pending, null);
    assert.equal(scene.brainMapsLayer, null);
    const layer = await scene.setBrainMapsMode(true);
    layer.applyMapData(await store.loadMap('pet_d2'));
    assert.equal(scene.brainMapsVisible, true);
    assert.equal(scene.roiGroup.visible, false);
    assert.equal(scene.tractLayer.group.visible, false);
    assert.equal(scene.referenceShell.visible, false);
    assert.equal(scene._referenceShellDepth.visible, false);
    pointer('pointerdown');
    pointer('pointerup');
    assert.equal(calls[0][0], 'pick');
    assert.equal(calls[0][1].kind, 'brain-map');
    layer.setShape('inflated');
    assert.ok(scene.displayBounds.equals(geometry.boundsInflated));
    scene.background = new THREE.Color('#101010');
    scene._updateAppearance();
    assert.equal(vertexHex(layer, wall), '353e49');
    assert.equal(scene.referenceShell.visible, false);
    await scene.setBrainMapsMode(false);
    assert.equal(scene.roiGroup.visible, true);
    assert.equal(scene.surface.visible, false);
    assert.equal(scene.tractLayer.group.visible, true);
    assert.equal(scene.referenceShell.visible, true);
    assert.equal(scene._referenceShellDepth.visible, true);
  });

function probePixel(scene, point) {
  const projected = point.clone().project(scene.camera);
  return [(1 + projected.x) * 200, (1 - projected.y) * 200];
}

function clickProbe(pointer, x, y) {
  pointer('pointerdown', x, y);
  pointer('pointerup', x, y);
}

test('unlocked center, shaft and blank drags leave the camera enabled and never move the probe',
  context => {
    const { scene, calls, pointer, canvas } = sceneFixture(context);
    assert.equal(scene.setCoordinateProbeAxis(1), false);
    scene.setCoordinateProbeMode(true);
    pointer('pointermove');
    assert.equal(canvas.style.cursor, '');
    assert.equal(scene.probeLayer.hoverTarget, null);
    const shaft = probePixel(scene, new THREE.Vector3(25, 0, 0));
    for (const [x, y] of [[200, 200], [12, 16], shaft]) {
      pointer('pointerdown', x, y);
      assert.equal(scene.controls.enabled, true);
      assert.equal(scene._probeDrag, null);
      assert.equal(canvas.hasPointerCapture(5), false);
      pointer('pointermove', x + 15, y + 20);
      pointer('pointerup', x, y);
      assert.equal(scene.coordinateProbeAxis, null);
    }
    assert.deepEqual(calls, []);
  });

test('endpoint and shaft clicks select, switch and unlock without committing', context => {
  const { scene, pointer, calls, canvas } = sceneFixture(context);
  const changes = [];
  scene.onProbeAxisChange = axis => changes.push(axis);
  scene.setCoordinateProbeMode(true);
  const endpoint = probePixel(scene, scene.probeLayer.handles[1].position);
  const shaft = () => probePixel(scene, new THREE.Vector3(0, 25, 0));
  pointer('pointermove', ...endpoint);
  assert.equal(canvas.style.cursor, 'pointer');
  clickProbe(pointer, ...endpoint);
  assert.equal(scene.coordinateProbeAxis, 0);
  assert.equal(canvas.style.cursor, 'grab');
  assert.equal(scene.camera.position.x, 0);
  // Orbit away from the coronal view where Y and Z project onto the same line.
  scene.camera.position.x = 120;
  scene.controls.update();
  clickProbe(pointer, ...shaft());
  assert.equal(scene.coordinateProbeAxis, 1);
  assert.equal(scene.camera.position.y, 0);
  clickProbe(pointer, 200, 200);
  assert.equal(scene.coordinateProbeAxis, 1);
  clickProbe(pointer, ...shaft());
  assert.equal(scene.coordinateProbeAxis, null);
  clickProbe(pointer, ...shaft());
  clickProbe(pointer, 10, 10);
  assert.equal(scene.coordinateProbeAxis, null);
  scene.toggleCoordinateProbeAxis(2);
  const consumed = new Event('keydown', { cancelable: true });
  consumed.preventDefault();
  window.dispatchEvent(Object.assign(consumed, { key: 'Escape' }));
  assert.equal(scene.coordinateProbeAxis, 2);
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.equal(scene.coordinateProbeAxis, null);
  assert.deepEqual(changes, [0, 1, null, 1, null, 2, null]);
  assert.deepEqual(calls, []);
});

test('stationary previews cancel on release and window fallback resolves a click only once',
  context => {
    const { scene, pointer, calls } = sceneFixture(context);
    scene.setCoordinateProbeMode(true);
    const shaft = new THREE.Vector3(0, 0, 30);
    let [clientX, clientY] = probePixel(scene, shaft);
    const release = () => window.dispatchEvent(Object.assign(new Event('pointerup'), {
      pointerId: 5, clientX, clientY,
    }));
    pointer('pointerdown', clientX, clientY);
    release();
    release();
    assert.equal(scene.coordinateProbeAxis, 2);
    [clientX, clientY] = probePixel(scene, shaft);
    pointer('pointerdown', clientX, clientY);
    pointer('pointermove', clientX, clientY);
    release();
    assert.equal(scene.coordinateProbeAxis, null);
    assert.deepEqual(calls, [['preview', [0, 0, 0]], ['cancel']]);
  });

test('locked shaft drag keeps the grab offset and commits only the selected coordinate', context => {
  const { scene, pointer, calls } = sceneFixture(context);
  scene.setCoordinateProbeMode(true);
  const shaft = new THREE.Vector3(0, 25, 0);
  clickProbe(pointer, ...probePixel(scene, shaft));
  const position = scene.camera.position.clone();
  const [x, y] = probePixel(scene, shaft);
  pointer('pointerdown', x, y);
  assert.equal(scene._probeDrag.hit.kind, 'axis-line');
  pointer('pointermove', x, y);
  pointer('pointermove', x + 8, y - 10);
  pointer('pointerup', x + 12, y - 15);
  assert.deepEqual(scene.camera.position, position);
  assert.deepEqual(calls[0], ['preview', [0, 0, 0]]);
  assert.deepEqual(calls.map(([type]) => type), ['preview', 'preview', 'commit']);
  for (const [, point] of calls.slice(1)) {
    assert.equal(point[0], 0);
    assert.notEqual(point[1], 0);
    assert.equal(point[2], 0);
  }
  assert.equal(scene.coordinateProbeAxis, 1);
});

test('a slice pick outside the shell keeps both fixed coordinates during a 3D drag', context => {
  const { scene, pointer, calls } = sceneFixture(context);
  scene.setCoordinateProbeMode(true, { point: [0, 56, -58] });
  scene.setCoordinateProbeAxis(0);
  const [x, y] = probePixel(scene, new THREE.Vector3(21, 56, -58));
  pointer('pointerdown', x, y);
  pointer('pointermove', ...probePixel(scene, new THREE.Vector3(30, 56, -58)));
  pointer('pointerup', ...probePixel(scene, new THREE.Vector3(100, 56, -58)));
  assert.deepEqual(calls[0][1].slice(1), [56, -58]);
  assert.deepEqual(calls[1], ['commit', [50, 56, -58]]);
});

test('switching the lock during a drag cancels once and keeps the new axis', context => {
  const { scene, pointer, calls } = sceneFixture(context);
  scene.setCoordinateProbeMode(true);
  scene.setCoordinateProbeAxis(0);
  pointer('pointerdown');
  pointer('pointermove', 210);
  assert.equal(scene.setCoordinateProbeAxis(0), false);
  assert.equal(scene.controls.enabled, false);
  assert.equal(scene.toggleCoordinateProbeAxis(1), true);
  pointer('pointerup', 215);
  assert.equal(scene.coordinateProbeAxis, 1);
  assert.equal(scene.controls.enabled, true);
  assert.deepEqual(calls.map(([type]) => type), ['preview', 'cancel']);
  assert.equal(scene.toggleCoordinateProbeAxis(1), true);
  assert.equal(scene.coordinateProbeAxis, null);
});

test('locked center hover, drag and pause keep the committed point fixed until a single release',
  async context => {
    const { scene, calls, pointer, canvas } = sceneFixture(context);
    const center = [0, 0, 0];
    scene.setCoordinateProbeMode(true, { point: center, radiusMm: 8 });
    assert.equal(scene.referenceShell.visible, true);
    assert.equal(scene.referenceShell.material.opacity, 0.18);
    scene.setCoordinateProbeAxis(0);
    pointer('pointermove');
    assert.equal(canvas.style.cursor, 'grab');
    pointer('pointerdown');
    assert.equal(canvas.style.cursor, 'grabbing');
    assert.equal(scene.controls.enabled, false);
    assert.equal(canvas.captured, 5);
    pointer('pointermove', 212);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(scene.probeLayer.point, center);
    assert.deepEqual(calls, [['preview', scene.probeLayer.previewPoint]]);
    pointer('pointerup', 225, 200, 9);
    assert.equal(calls.length, 1);
    pointer('pointerup', 225);
    pointer('pointerup', 225);
    assert.deepEqual(calls.map(([type]) => type), ['preview', 'commit']);
    assert.notDeepEqual(calls[0][1], calls[1][1]);
    assert.deepEqual(calls[0][1].slice(1), [0, 0]);
    assert.deepEqual(calls[1][1].slice(1), [0, 0]);
    assert.equal(scene.probeLayer.previewPoint, null);
    assert.equal(scene.controls.enabled, true);
    assert.equal(canvas.style.cursor, '');
    assert.equal(canvas.captured, null);
    scene.setCoordinateProbePreview(center);
    scene.setCoordinateProbe(calls[1][1], { radiusMm: 7 });
    assert.equal(scene.coordinateProbeAxis, 0);
    assert.deepEqual(scene.probeLayer.point, calls[1][1]);
    assert.equal(scene.probeLayer.radiusMm, 7);
    assert.equal(scene.probeLayer.previewPoint, null);
    scene.setCoordinateProbeMode(false);
    assert.equal(scene.coordinateProbeAxis, null);
    assert.equal(scene.referenceShell.visible, false);
    assert.equal(scene.referenceShellOptions.opacity, 0.34);
    assert.equal(scene.roiGroup.visible, true);
  });

test('axis offset prevents an initial jump, then constrains movement to the grabbed axis',
  context => {
    const { scene, pointer, calls } = sceneFixture(context);
    scene.setCoordinateProbeMode(true, { point: [3, 1, -4] });
    const handle = scene.probeLayer.handles[1];
    clickProbe(pointer, ...probePixel(scene, handle.position));
    assert.equal(scene.coordinateProbeAxis, 0);
    const [x, y] = probePixel(scene, handle.position);
    pointer('pointerdown', x, y);
    pointer('pointermove', x, y);
    assert.deepEqual(calls[0][1], [3, 1, -4]);
    pointer('pointerup', x + 12, y);
    assert.deepEqual(calls[1][1].slice(1), [1, -4]);
    assert.notEqual(calls[1][1][0], 3);
    assert.equal(scene.coordinateProbeAxis, 0);
  });

for (const reason of ['Escape', 'pointercancel', 'lostpointercapture', 'blur', 'exit']) {
  test(reason + ' clears preview, releases controls and cannot commit', context => {
    const { scene, calls, pointer, canvas } = sceneFixture(context);
    scene.setCoordinateProbeMode(true);
    scene.setCoordinateProbeAxis(2);
    pointer('pointerdown');
    pointer('pointermove', 210);
    if (reason === 'Escape') {
      window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    } else if (reason === 'blur') {
      window.dispatchEvent(new Event('blur'));
    } else if (reason === 'exit') {
      scene.setCoordinateProbeMode(false);
    } else {
      pointer(reason);
    }
    pointer('pointerup');
    assert.deepEqual(calls.map(([type]) => type), ['preview', 'cancel']);
    assert.equal(scene.cancelCoordinateProbeDrag(), false);
    assert.equal(scene.coordinateProbeAxis, reason === 'exit' ? null : 2);
    assert.equal(scene.probeLayer.previewPoint, null);
    assert.deepEqual(scene.probeLayer.point, [0, 0, 0]);
    assert.equal(scene.controls.enabled, true);
    assert.equal(canvas.style.cursor, '');
  });
}
