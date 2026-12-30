import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { decodeGeneMatrix } from '../../src/multimodal-data.js';

const root = new URL('../../public/multimodal/', import.meta.url);
const index = JSON.parse(await readFile(new URL('genes-index.json', root), 'utf8'));
const genePositions = new Map(index.genes.map((symbol, position) => [symbol, position]));

function summarizeSet(set, matrix) {
  const { id, group, nameZh, nameEn, noteZh, noteEn, genes, totalDeclared } = set;
  const offsets = new Set();
  for (const symbol of genes) {
    const position = genePositions.get(symbol);
    if (position !== undefined) offsets.add(position * matrix.nRegions);
  }

  // Keep integer totals so the browser performs the same single division as geneExpression.
  const codeSums = Array(matrix.nRegions).fill(0);
  const validCounts = Array(matrix.nRegions).fill(0);
  for (const offset of offsets) {
    for (let region = 0; region < matrix.nRegions; region += 1) {
      const code = matrix.payload[offset + region];
      if (code === matrix.missingByte) continue;
      codeSums[region] += code;
      validCounts[region] += 1;
    }
  }
  return {
    id,
    group,
    nameZh,
    nameEn,
    noteZh,
    noteEn,
    matchedCount: offsets.size,
    declaredCount: totalDeclared ?? genes.length,
    codeSums,
    validCounts,
  };
}

function extractMarker(marker, matrix) {
  const position = genePositions.get(marker.symbol);
  if (position === undefined) throw new Error('Unknown featured gene ' + marker.symbol);
  const offset = position * matrix.nRegions;
  const codes = [...matrix.payload.subarray(offset, offset + matrix.nRegions)];
  return { ...marker, codes };
}

async function buildProfile(atlasId, entry) {
  const bytes = await readFile(new URL(entry.file, root));
  const sourceSha256 = createHash('sha256').update(bytes).digest('hex');
  if (sourceSha256 !== entry.sha256) throw new Error('SHA-256 mismatch for ' + entry.file);

  const matrix = decodeGeneMatrix(bytes);
  if (matrix.atlasId !== atlasId || matrix.nRegions !== entry.nRegions ||
      matrix.nGenes !== index.genes.length) {
    throw new Error('AHBA index mismatch for ' + entry.file);
  }
  return {
    schema_version: 1,
    atlasId,
    sourceFile: entry.file,
    sourceSha256,
    scaleMax: matrix.scaleMax,
    missingByte: matrix.missingByte,
    regionIds: [...matrix.regionIds],
    rawSampleCounts: [...matrix.rawSampleCounts],
    rawDonorCounts: [...matrix.rawDonorCounts],
    mirroredDonorCounts: [...matrix.mirroredDonorCounts],
    geneSets: index.geneSets.map(set => summarizeSet(set, matrix)),
    markerGenes: index.featuredGenes.map(marker => extractMarker(marker, matrix)),
  };
}

await mkdir(new URL('genes-profile/', root), { recursive: true });
for (const [atlasId, entry] of Object.entries(index.atlases)) {
  const profile = await buildProfile(atlasId, entry);
  const file = `genes-profile/${atlasId}.json`;
  const json = JSON.stringify(profile) + '\n';
  await writeFile(new URL(file, root), json);
  console.log(file, Buffer.byteLength(json), 'bytes');
}
