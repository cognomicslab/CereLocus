# Build, Data & Verification Scripts (`scripts/`)

Automation pipelines organized by lifecycle stage. Most everyday tasks are exposed through `package.json` npm scripts at the repository root.

> **中文导览**：本目录按职责划分为「构建打包 / 科学数据预处理 / 自动化核验 / 截图与媒体生成」四个子目录。

## Subdirectories

| Directory | Purpose | Representative entry points |
| --- | --- | --- |
| `build/` | Production builds, local dev server, Zotero `.xpi` packaging, submission archives, and delivery checks | `build.mjs` (`npm run build`), `start.mjs` (`npm start`), `serve.mjs` (`npm run dev`), `build-zotero-plugin.mjs` (`npm run build:zotero`), `package-submission-source.mjs` |
| `data/` | Offline Python & Node pipelines that prepare NIfTI/surface atlases, 60 Brain Maps bundles, multimodal reference maps, AHBA gene summaries, and bilingual nomenclature | `build-brain-maps.py`, `build-reference-maps.py`, `build-gene-profiles.mjs`, `build-gene-expression.py`, `prepare-extra-atlases.py`, `atlas_data_io.py` |
| `verify/` | Automated geometry, coordinate, smoothing-benchmark, MRIcroGL boundary, and headless browser regression scripts | `verify-all-atlases.py`, `verify_volume.py`, `verify-js-coords.mjs`, `benchmark-smoothing.mjs`, `browser-check.mjs` |
| `capture/` | Playwright / MRIcroGL / FSLeyes screenshot capture, PWA icon generation, and Open Graph visual generators (with source logo artwork in `capture/assets/`) | `capture-readme-screenshots.mjs`, `capture-guide-comparisons.mjs`, `generate-pwa-icons.mjs`, `generate-og-preview.mjs` |
