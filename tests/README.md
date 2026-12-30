# Automated Test Suite (`tests/`)

Node.js native test runner suites (`node --test tests/*.test.mjs`) covering **700 automated assertions** across 3D geometry, neuroimaging data integrity, UI modules, Zotero embedding, and serverless functions.

> **中文导览**：本目录包含基于 Node.js 原生测试框架的全量自动化测试套件，在仓库根目录运行 `npm test` 即可执行全部测试。

## Major coverage areas

- **Atlases, volumes & geometry**: NIfTI/GIfTI/CIFTI parsing, SHA-256 provenance verification, mesh welding/smoothing/QEM simplification, white-matter streamlines (`HCP-1065`), and animal stereotaxic coordinates.
- **Coordinate probe & literature decoding**: MNI152 affine lookup, 3D axis-lock drag state machine, sphere-kernel NeuroStore decoding, and 8 functional network schemes.
- **Brain Maps & multimodal region profile**: 60-map bundle reconstruction, tissue-matched percentile pools, cerebellar-reference PET handling, ENIGMA anomaly cleaning, 39,520 AHBA gene-profile parity checks, 6D fingerprint card, and `#mmProfile` dialog.
- **Packaging, embed & APIs**: Offline bundle budget (`docs/index.html < 100 KiB`), deep-link serialization, Zotero plugin bridge, and Cloudflare Pages Functions (`/api/visits`, `/api/downloads`, `/api/subscribe`).

## Running tests

```bash
npm test
# Run a single suite:
node --test tests/region-profile-metrics.test.mjs
```
