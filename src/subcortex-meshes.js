import { extractRegionMesh, weldPositions } from './geometry.js';
import { createSmoothingData, smoothPositions } from './smoothing.js';
import { parseNifti } from './volume.js';

// Keep the worker and synchronous fallback on the default voxel atlas pipeline.
export async function buildSmoothSubcortex43(layers) {
  const meshes = new Map();
  for (const layer of layers) {
    const volume = await parseNifti(layer.bytes, layer.file);
    const spacing = Math.min(...(volume.spacing || [1]));
    for (const region of volume.regions) {
      const raw = extractRegionMesh(volume, region, { smoothVox: 3 });
      if (!raw.positions.length) throw new Error('Empty structure ' + region.id);

      const welded = weldPositions(raw.positions, 0.0001);
      const smoothing = createSmoothingData(welded.positions, welded.indices, spacing);
      const positions = smoothPositions(smoothing, 2);
      meshes.set(region.id, { positions, indices: welded.indices });
    }
  }
  if (meshes.size !== 43) throw new Error('Incomplete anatomical atlas');
  return meshes;
}
