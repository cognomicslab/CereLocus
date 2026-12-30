import * as THREE from 'three';

const PALETTES = {
  sequential: ['#fff2cf', '#f8bf54', '#ec7632', '#c63537', '#781636'],
  diverging: ['#2159a5', '#75afda', '#f6f5ef', '#ef9272', '#bf3927'],
};

function paletteFor(payload, highlightNetworkId, missing, nonsignificant) {
  if (payload.cortexLabels) {
    const networks = payload.networks ?? payload.entry.networks;
    const colors = new Map();
    for (const network of networks) {
      const color = new THREE.Color(network.color);
      if (highlightNetworkId != null && network.id !== highlightNetworkId) {
        color.lerp(missing, 0.82);
      }
      colors.set(network.id, color);
    }
    return {
      legend: { kind: 'categorical', networks, highlightNetworkId },
      colorAt: label => colors.get(label) ?? missing,
    };
  }

  if (payload.zeroIsNonsignificant) {
    const stops = PALETTES.sequential;
    const colors = stops.map(hex => new THREE.Color(hex));
    const scratch = new THREE.Color();
    const maxFromP98 = Number.isFinite(payload.p98) && payload.p98 > 0 ? payload.p98 : 0;
    const maxFromRaw = Number.isFinite(payload.max) && payload.max > 0 ? payload.max : 0;
    const max = maxFromP98 || maxFromRaw;
    const hasSignificantValues = max > 0;
    const legend = {
      kind: hasSignificantValues ? 'sequential' : 'empty',
      min: 0,
      max,
      stops,
      zeroIsNonsignificant: true,
      hasSignificantValues,
    };
    function colorAt(value) {
      if (!Number.isFinite(value)) return missing;
      if (!hasSignificantValues || value <= 0) return nonsignificant;
      // Lift small significant positive z-scores above the pale base stop so they remain
      // clearly distinguishable from neutral non-significant parcels.
      const ratio = THREE.MathUtils.clamp(value / max, 0, 1);
      const mapped = 0.16 + 0.84 * ratio;
      const index = mapped * (colors.length - 1);
      return scratch.copy(colors[Math.floor(index)]).lerp(colors[Math.ceil(index)], index % 1);
    }
    return { legend, colorAt };
  }

  const kind = payload.scaleKind ?? 'sequential';
  let min = payload.p02;
  let max = payload.p98;
  if (kind === 'diverging') {
    max = Math.max(Math.abs(min), Math.abs(max));
    min = -max;
  }
  const stops = PALETTES[kind];
  const colors = stops.map(hex => new THREE.Color(hex));
  const scratch = new THREE.Color();
  function colorAt(value) {
    if (!Number.isFinite(value)) return missing;
    const fraction = max > min ? (value - min) / (max - min) : 0.5;
    const index = THREE.MathUtils.clamp(fraction, 0, 1) * (colors.length - 1);
    return scratch.copy(colors[Math.floor(index)]).lerp(colors[Math.ceil(index)], index % 1);
  }
  return { legend: { kind, min, max, stops }, colorAt };
}

function indexedGeometry(positions, indices) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function pickResult(part, mni, vertexIndex, structure, value, label, extra = null) {
  return {
    kind: 'brain-map',
    part,
    structureId: structure?.id ?? null,
    structureGroup: structure?.group ?? null,
    structureNameZh: structure?.nameZh ?? null,
    structureNameEn: structure?.nameEn ?? null,
    vertexIndex,
    value: value ?? null,
    networkId: label || null,
    mni,
    missing: !label && !Number.isFinite(value),
    nonsignificant: Boolean(extra?.nonsignificant),
    parcelId: extra?.parcelId ?? null,
    parcelScheme: extra?.parcelScheme ?? null,
  };
}

export class BrainMapsLayer {
  constructor({ geometry, lookup, catalog, subcortexMeshes, onChange = () => {} }) {
    this.group = new THREE.Group();
    this.cortexGroup = new THREE.Group();
    this.subcortexGroup = new THREE.Group();
    this.group.add(this.cortexGroup, this.subcortexGroup);
    this.geometry = geometry;
    this.lookup = lookup;
    this.onChange = onChange;
    this.shape = 'pial';
    this.displayMode = 'solid';
    this.dark = false;
    this.colors = new Float32Array(geometry.validMask.length * 3);
    this.cortex = [];
    this.depthPasses = [];
    this.structures = new Map();
    this.subcortexBounds = new THREE.Box3();
    this._addHemisphere(0, geometry.nVertsL, geometry.indicesL, geometry.flatIndicesL);
    this._addHemisphere(
      geometry.nVertsL,
      geometry.nVertsR,
      geometry.indicesR,
      geometry.flatIndicesR,
    );
    catalog.structures.forEach((structure, index) => {
      const source = subcortexMeshes.get(structure.id);
      if (!source) throw new Error('Missing anatomical mesh ' + structure.id);
      const surface = indexedGeometry(source.positions, source.indices);
      const mesh = new THREE.Mesh(surface, new THREE.MeshStandardMaterial({
        roughness: 0.75,
        metalness: 0.02,
        side: THREE.FrontSide,
      }));
      mesh.renderOrder = 1;
      mesh.userData = { structure, index };
      this.subcortexBounds.union(surface.boundingBox);
      this.structures.set(structure.id, mesh);
      this.subcortexGroup.add(mesh);
    });
    this._syncDisplay();
    this._paint();
  }

  _addHemisphere(offset, count, indices, flatIndices) {
    const start = offset * 3;
    const end = start + count * 3;
    const meshIndex = new THREE.BufferAttribute(indices, 1);
    const flatIndex = flatIndices ? new THREE.BufferAttribute(flatIndices, 1) : null;
    const pialSlice = this.geometry.posPial.subarray(start, end);
    const surface = new THREE.BufferGeometry();
    surface.setAttribute('position', new THREE.BufferAttribute(pialSlice, 3));
    surface.setIndex(meshIndex);
    surface.computeVertexNormals();
    surface.computeBoundingBox();
    surface.computeBoundingSphere();
    const color = new THREE.BufferAttribute(this.colors.subarray(start, end), 3);
    surface.setAttribute('color', color.setUsage(THREE.DynamicDrawUsage));
    // Use physically lit shading on 3D pial/very-inflated surfaces so sulci and gyri read clearly,
    // and swap to an unlit double-sided material on the 2D flatmap for exact legend color fidelity.
    const surfaceMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.02,
      side: THREE.FrontSide,
    });
    const flatMaterial = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(surface, surfaceMaterial);
    mesh.userData = {
      offset,
      meshIndex,
      flatIndex,
      surfaceMaterial,
      flatMaterial,
    };
    mesh.renderOrder = 3;
    // Same geometry and vertex shader class for exact depth equality in translucent mode.
    const depth = new THREE.Mesh(
      surface,
      new THREE.MeshStandardMaterial({ colorWrite: false, side: THREE.FrontSide }),
    );
    depth.renderOrder = 2;
    this.depthPasses.push(depth);
    this.cortex.push(mesh);
    this.cortexGroup.add(depth, mesh);
  }

  get hasFlatGeometry() {
    return Boolean(
      this.geometry.posFlat && this.geometry.flatIndicesL && this.geometry.flatIndicesR,
    );
  }

  get displayBounds() {
    if (this.shape === 'flat' && this.geometry.boundsFlat) {
      return this.geometry.boundsFlat.clone();
    }
    if (this.shape === 'inflated') {
      return this.geometry.boundsInflated.clone();
    }
    const bounds = this.subcortexBounds.clone();
    if (this.cortexGroup.visible) bounds.union(this.geometry.boundsPial);
    return bounds;
  }

  setShape(shape) {
    if (!['pial', 'inflated', 'flat'].includes(shape)) {
      throw new Error('Unknown cortex shape');
    }
    if (shape === 'flat' && !this.hasFlatGeometry) {
      throw new Error('Flatmap geometry unavailable');
    }
    if (shape !== 'pial' && this.payload?.hasCortex === false) {
      return;
    }
    if (shape === this.shape) return;
    const previousShape = this.shape;
    this.shape = shape;
    if (shape !== 'pial' && this.displayMode !== 'solid') {
      this.displayMode = 'solid';
    }
    let source = this.geometry.posPial;
    if (shape === 'inflated') source = this.geometry.posInflated;
    else if (shape === 'flat') source = this.geometry.posFlat;

    for (const mesh of this.cortex) {
      const { geometry, userData } = mesh;
      const position = geometry.attributes.position;
      const start = userData.offset * 3;
      position.array = source.subarray(start, start + position.count * 3);
      position.needsUpdate = true;
      const nextIndex = shape === 'flat' ? userData.flatIndex : userData.meshIndex;
      if (geometry.getIndex() !== nextIndex) {
        geometry.setIndex(nextIndex);
      }
      mesh.material = shape === 'flat' ? userData.flatMaterial : userData.surfaceMaterial;
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
    }
    this._syncDisplay();
    this.onChange(true, { previousShape, shape });
  }

  setDisplayMode(mode) {
    if (!['solid', 'translucent', 'subcortex-only'].includes(mode)) {
      throw new Error('Unknown brain map display mode');
    }
    if (mode === 'solid' && this.payload?.hasCortex === false) {
      return;
    }
    if (mode === this.displayMode) return;
    this.displayMode = mode;
    if (mode !== 'solid' && this.shape !== 'pial') {
      this.setShape('pial');
      return;
    }
    this._syncDisplay();
    this.onChange(true, { previousShape: this.shape, shape: this.shape });
  }

  _syncDisplay() {
    this.cortexGroup.visible = this.displayMode !== 'subcortex-only';
    this.subcortexGroup.visible = this.shape === 'pial';
    const translucent = this.shape === 'pial' && this.displayMode === 'translucent';
    // Both groups have the same groupOrder. Opaque nuclei precede the depth-only
    // cortex. The transparent queue then blends just the closest front surface.
    for (const depth of this.depthPasses) depth.visible = translucent;
    for (const mesh of this.cortex) {
      const surfaceMaterial = mesh.userData.surfaceMaterial;
      surfaceMaterial.transparent = translucent;
      surfaceMaterial.opacity = translucent ? 0.24 : 1;
      surfaceMaterial.depthWrite = !translucent;
      surfaceMaterial.depthFunc = translucent ? THREE.EqualDepth : THREE.LessEqualDepth;
      surfaceMaterial.needsUpdate = true;
    }
  }

  applyMapData(payload, { highlightNetworkId = null, dark = this.dark } = {}) {
    this.payload = payload;
    this.highlightNetworkId = highlightNetworkId;
    this.dark = dark;
    this._paint();
    this.onChange(false);
    return this.legend;
  }

  setTheme(dark) {
    if (this.dark === dark) return;
    this.dark = dark;
    this._paint();
    this.onChange(false);
  }

  _paint() {
    const wall = new THREE.Color(this.dark ? '#353e49' : '#c9cfd6');
    const missing = new THREE.Color(this.dark ? '#3d4754' : '#dde2e7');
    const nonsignificant = new THREE.Color(this.dark ? '#475261' : '#e6eaef');
    const { validMask, relief } = this.geometry;
    const payload = this.payload;
    const palette = payload && paletteFor(payload, this.highlightNetworkId, missing, nonsignificant);
    this.legend = palette?.legend ?? null;
    const cortex = payload?.cortexLabels ?? payload?.cortexValues;
    const other = payload?.subcortexLabels ?? payload?.subcortexValues;
    const scratch = new THREE.Color();
    for (let i = 0; i < validMask.length; i++) {
      if (!validMask[i]) {
        wall.toArray(this.colors, 3 * i);
        continue;
      }
      const color = palette?.colorAt(cortex[i]) ?? missing;
      let shading = 0.88 + 0.17 * relief[i] / 255;
      if (color === missing) shading = 1;
      else if (color === nonsignificant) shading = 0.94 + 0.08 * relief[i] / 255;
      scratch.copy(color).multiplyScalar(shading).toArray(this.colors, 3 * i);
    }
    for (const mesh of this.cortex) mesh.geometry.attributes.color.needsUpdate = true;
    for (const mesh of this.structures.values()) {
      const value = other?.[mesh.userData.index];
      mesh.material.color.copy(palette?.colorAt(value) ?? missing);
    }
  }

  pick(raycaster) {
    if (!this.group.visible || !this.payload) return null;
    this.group.updateWorldMatrix(true, true);
    const deepFirst = this.displayMode !== 'solid';
    if (deepFirst && this.subcortexGroup.visible) {
      const [hit] = raycaster.intersectObjects(this.subcortexGroup.children, false);
      if (hit) return this._pickStructure(hit);
    }
    if (!this.cortexGroup.visible) return null;
    const [surface] = raycaster.intersectObjects(this.cortex, false);
    if (!deepFirst && this.subcortexGroup.visible) {
      const [hit] = raycaster.intersectObjects(this.subcortexGroup.children, false);
      if (hit && (!surface || hit.distance < surface.distance)) return this._pickStructure(hit);
    }
    return surface ? this._pickCortex(surface) : null;
  }

  _pickStructure({ object, point }) {
    const { structure, index } = object.userData;
    const value = this.payload.subcortexValues?.[index];
    const nonsignificant = Boolean(
      this.payload.zeroIsNonsignificant && Number.isFinite(value) && value <= 0,
    );
    return pickResult(
      'subcortex',
      point.toArray(),
      null,
      structure,
      value,
      this.payload.subcortexLabels?.[index],
      {
        nonsignificant,
        parcelId: structure?.id ?? null,
        parcelScheme: 'anatomical-mni152',
      },
    );
  }

  _pickCortex({ object, face, point, barycoord }) {
    const local = object.worldToLocal(point.clone());
    const position = object.geometry.attributes.position;
    const corners = [face.a, face.b, face.c];
    const triangle = corners.map(index => new THREE.Vector3().fromBufferAttribute(position, index));
    const distances = triangle.map(vertex => vertex.distanceToSquared(local));
    const nearest = distances.indexOf(Math.min(...distances));
    const indices = corners.map(index => index + object.userData.offset);
    const vertexIndex = indices[nearest];
    if (!this.geometry.validMask[vertexIndex]) return null;
    const start = 3 * vertexIndex;
    const mni = Array.from(this.lookup.midthicknessCoords.subarray(start, start + 3));
    if (this.payload.cortexLabels) {
      const label = this.payload.cortexLabels[vertexIndex];
      return pickResult('cortex', mni, vertexIndex, null, null, label);
    }
    // Parcellated maps (ENIGMA, legacy NeuroStore, NeuroMark, AHBA) return the exact parcel
    // statistic at the nearest vertex rather than interpolating across parcel boundaries.
    if (this.payload.isParcellated) {
      const value = this.payload.cortexValues[vertexIndex];
      const scheme = this.payload.parcelScheme || 'glasser360';
      const parcelIds = this.lookup?.[scheme];
      const parcelId = parcelIds ? parcelIds[vertexIndex] || null : null;
      const nonsignificant = Boolean(
        this.payload.zeroIsNonsignificant && Number.isFinite(value) && value <= 0,
      );
      return pickResult('cortex', mni, vertexIndex, null, value, null, {
        nonsignificant,
        parcelId,
        parcelScheme: scheme,
      });
    }
    // The nearest vertex determines significance. A zero neighbor must neither
    // acquire a positive readout nor dilute a significant vertex's z-score.
    const positiveOnly = this.payload.zeroIsNonsignificant;
    const nearestValue = this.payload.cortexValues[vertexIndex];
    if (positiveOnly && !Number.isFinite(nearestValue)) {
      return pickResult('cortex', mni, vertexIndex, null, NaN, null);
    }
    if (positiveOnly && nearestValue <= 0) {
      return pickResult('cortex', mni, vertexIndex, null, 0, null, { nonsignificant: true });
    }
    const weights = barycoord ??
      THREE.Triangle.getBarycoord(local, ...triangle, new THREE.Vector3());
    if (!weights && !positiveOnly) return null;
    if (!weights) return pickResult('cortex', mni, vertexIndex, null, nearestValue, null);
    let sum = 0;
    let total = 0;
    indices.forEach((index, corner) => {
      const value = this.payload.cortexValues[index];
      if (!this.geometry.validMask[index] || !Number.isFinite(value)) return;
      if (positiveOnly && value <= 0) return;
      const weight = Math.max(0, weights.getComponent(corner));
      sum += value * weight;
      total += weight;
    });
    const fallback = positiveOnly ? nearestValue : NaN;
    const value = total > 1e-10 ? sum / total : fallback;
    return pickResult('cortex', mni, vertexIndex, null, value, null);
  }

  dispose() {
    this.group.removeFromParent();
    for (const mesh of this.cortex) {
      mesh.geometry.dispose();
      mesh.userData.surfaceMaterial.dispose();
      mesh.userData.flatMaterial.dispose();
    }
    for (const mesh of this.structures.values()) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    for (const depth of this.depthPasses) depth.material.dispose();
    this.group.clear();
    this.structures.clear();
  }
}
