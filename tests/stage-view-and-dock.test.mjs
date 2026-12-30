import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { BrainScene } from '../src/scene.js';
import { createStageViewBar, stageGroups } from '../src/stage-view-bar.js';

test('keep fixed stage button slots and disable unsupported options instead of hiding them', () => {
  const volumeCortexOnly = stageGroups({ kind: 'volume', hasSubcortex: false });
  assert.deepEqual(
    volumeCortexOnly.map(group => group.map(item => [item.value, item.disabled])),
    [[['solid', false], ['translucent', false], ['subcortex-only', true]]],
  );
  assert.ok(volumeCortexOnly[0][2].reason);

  const volumeWithSubcortex = stageGroups({ kind: 'volume', hasSubcortex: true });
  assert.deepEqual(
    volumeWithSubcortex.map(group => group.map(item => [item.value, item.disabled])),
    [[['solid', false], ['translucent', false], ['subcortex-only', false]]],
  );

  const mapsWithSubcortex = stageGroups({ kind: 'maps', hasSubcortex: true });
  assert.deepEqual(
    mapsWithSubcortex.map(group => group.map(item => [item.value, item.disabled])),
    [
      [['solid', false], ['translucent', false], ['subcortex-only', false]],
      [['pial', false], ['inflated', false], ['flat', false]],
    ],
  );

  const mapsCortexOnly = stageGroups({ kind: 'maps', hasSubcortex: false });
  assert.deepEqual(
    mapsCortexOnly.map(group => group.map(item => [item.value, item.disabled])),
    [
      [['solid', false], ['translucent', true], ['subcortex-only', true]],
      [['pial', false], ['inflated', false], ['flat', false]],
    ],
  );
  assert.ok(mapsCortexOnly[0][1].reason && mapsCortexOnly[0][2].reason);

  const mapsSvOnly = stageGroups({ kind: 'maps', hasSubcortex: true, hasCortex: false });
  assert.deepEqual(
    mapsSvOnly.map(group => group.map(item => [item.value, item.disabled])),
    [
      [['solid', true], ['translucent', false], ['subcortex-only', false]],
      [['pial', false], ['inflated', true], ['flat', true]],
    ],
  );
  assert.ok(mapsSvOnly[0][0].reason && mapsSvOnly[1][1].reason && mapsSvOnly[1][2].reason);

  const mapsFlat = stageGroups({ kind: 'maps', hasSubcortex: true, hasCortex: true, shape: 'flat' });
  assert.deepEqual(
    mapsFlat.map(group => group.map(item => [item.value, item.disabled])),
    [
      [['solid', false], ['translucent', true], ['subcortex-only', true]],
      [['pial', false], ['inflated', false], ['flat', false]],
    ],
  );
  assert.ok(mapsFlat[0][1].reason && mapsFlat[0][2].reason);

  const mapsNoFlat = stageGroups({ kind: 'maps', hasSubcortex: true, hasFlat: false });
  assert.deepEqual(
    mapsNoFlat.map(group => group.map(item => [item.value, item.disabled])),
    [
      [['solid', false], ['translucent', false], ['subcortex-only', false]],
      [['pial', false], ['inflated', false], ['flat', true]],
    ],
  );
  assert.ok(mapsNoFlat[1][2].reason);

  assert.deepEqual(
    stageGroups({ kind: 'tracts' }).map(group => group.map(item => item.value)),
    [['glass', 'fibers']],
  );
  assert.deepEqual(
    stageGroups({ kind: 'probe' }).map(group => group.map(item => item.value)),
    [['solid', 'translucent']],
  );
  const probe = stageGroups({ kind: 'probe', hasAxisLock: true });
  assert.deepEqual(
    probe.map(group => group.map(item => item.value)),
    [['solid', 'translucent'], ['axis-x', 'axis-y', 'axis-z']],
  );
  assert.ok(probe[1].every(item => item.toggle));
  assert.deepEqual(stageGroups({ kind: 'surface' }), []);
  assert.deepEqual(stageGroups(null), []);
});

test('stage axis toggles accept repeat clicks while the active display mode ignores them', () => {
  function createElement() {
    const attributes = new Map();
    return {
      dataset: {},
      children: [],
      setAttribute: (key, value) => attributes.set(key, value),
      getAttribute: key => attributes.get(key),
      removeAttribute: key => attributes.delete(key),
      append(child) {
        this.children.push(child);
      },
      replaceChildren(...children) {
        this.children = children;
      },
      querySelectorAll(selector) {
        assert.equal(selector, 'button');
        return this.children.flatMap(group => group.children);
      },
    };
  }
  const root = createElement();
  const selections = [];
  const bar = createStageViewBar({
    document: { createElement, querySelector: () => root },
    onSelect: value => selections.push(value),
  });
  const state = { kind: 'probe', hasAxisLock: true, displayMode: 'solid', selectedAxis: 0 };
  bar.sync(state, 'zh');
  const [pill] = root.children;
  const [solid, translucent, axisX, axisY, axisZ] = pill.querySelectorAll('button');
  assert.equal(solid.getAttribute('aria-pressed'), 'true');
  assert.equal(axisX.getAttribute('aria-pressed'), 'true');
  assert.equal(axisX.textContent, 'X 轴');
  assert.match(axisX.title, /左右/);
  solid.onclick();
  axisX.onclick();
  bar.sync({ ...state, selectedAxis: null }, 'zh');
  assert.equal(axisX.getAttribute('aria-pressed'), 'false');
  axisY.onclick();
  bar.sync({ ...state, selectedAxis: 1, displayMode: 'translucent' }, 'zh');
  assert.equal(axisY.getAttribute('aria-pressed'), 'true');
  assert.equal(axisZ.getAttribute('aria-pressed'), 'false');
  assert.equal(translucent.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(selections, ['axis-x', 'axis-y']);
  bar.sync({ ...state, selectedAxis: 2 }, 'en');
  const englishZ = pill.querySelectorAll('button').at(-1);
  assert.equal(englishZ.textContent, 'Z axis');
  assert.equal(englishZ.getAttribute('aria-pressed'), 'true');
  assert.match(englishZ.title, /I–S/);
});

test('each dock button has one inline status chip and no extra inputs or buttons', async () => {
  const template = await readFile(new URL('../src/templates/app.html', import.meta.url), 'utf8');
  const dock = template.match(/<nav id="lensDock"[\s\S]*?<\/nav>/)[0];
  assert.equal(dock.match(/<button\b/g).length, 3);
  assert.doesNotMatch(dock, /<input|<select/);
  for (const button of dock.match(/<button[\s\S]*?<\/button>/g)) {
    assert.equal(button.match(/<span class="dock-inline-chip" hidden>/g).length, 1);
  }
  assert.doesNotMatch(template, /id="stageViewPill"/);
  assert.doesNotMatch(template, /id="mobileList"/);
});

function volumeScene() {
  const scene = Object.create(BrainScene.prototype);
  scene.volume = { deepRegionIds: new Set([2]) };
  scene.options = { opacity: 1, depthOpacity: 0.16, clip: 1 };
  scene.regions = new Map();
  scene.selectedIds = new Set();
  scene.networkRegions = new Set();
  scene._setRegionColorStyle = () => {};
  for (const id of [1, 2, 3]) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.userData.regionId = id;
    scene.regions.set(id, mesh);
  }
  return scene;
}

test('transparency works before selection and preserves deep and selected ROIs', () => {
  const scene = volumeScene();
  scene.setVolumeStageView('translucent');
  const cortex = scene.regions.get(1);
  const deep = scene.regions.get(2);
  assert.equal(cortex.material.opacity, 0.16);
  assert.equal(cortex.material.depthWrite, false);
  assert.equal(deep.material.opacity, 1);
  scene.selectedIds.add(1);
  scene._updateAppearance();
  assert.equal(cortex.material.opacity, 1);
  assert.equal(scene.regions.get(3).material.opacity, 0.16);
  scene.setVolumeStageView('solid');
  assert.equal(scene.regions.get(3).material.depthWrite, true);
  scene.options.depthReveal = true;
  scene._updateAppearance();
  assert.equal(scene.regions.get(3).material.opacity, 0.16);
});

test('deep-only view excludes cortex from rendering and picking and restores it on exit', () => {
  const scene = volumeScene();
  scene.setVolumeStageView('subcortex-only');
  const visible = () => [...scene.regions.keys()].filter(id => scene.regions.get(id).visible);
  assert.deepEqual(visible(), [2]);
  scene._setRay = () => true;
  scene.raycaster = {
    intersectObjects(meshes) {
      assert.deepEqual(meshes.map(mesh => mesh.userData.regionId), [2]);
      return [];
    },
  };
  scene._pick({});
  scene.setVolumeStageView('translucent');
  assert.deepEqual(visible(), [1, 2, 3]);
  scene.volume.deepRegionIds.clear();
  scene.setVolumeStageView('subcortex-only');
  assert.equal(scene.volumeStageView, 'translucent');
  scene.setVolumeStageView('solid');
  assert.deepEqual(visible(), [1, 2, 3]);
});

test('probe uses an opaque shell without changing probe visibility or the region stage', () => {
  const scene = volumeScene();
  scene.setVolumeStageView('subcortex-only');
  scene.probeLayer = { group: new THREE.Group(), setTheme() {} };
  scene.referenceShell = new THREE.Mesh();
  scene.referenceShellOptions = { style: 'frosted' };
  scene._referenceShellFrostedMaterial = scene.referenceShell.material;
  scene._referenceShellSolidMaterial = new THREE.MeshStandardMaterial();
  scene.setCoordinateProbeTransparency(false);
  assert.equal(scene.referenceShell.material, scene._referenceShellSolidMaterial);
  assert.equal(scene.referenceShell.material.transparent, false);
  assert.equal(scene.referenceShell.material.opacity, 1);
  scene.setCoordinateProbeTransparency(true);
  assert.equal(scene.referenceShell.material, scene._referenceShellFrostedMaterial);
  assert.equal(scene.referenceShell.material.opacity, 0.18);
  assert.equal(scene.probeLayer.group.visible, true);
  assert.equal(scene.volumeStageView, 'subcortex-only');
});

