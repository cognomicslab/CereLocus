# Application Source (`src/`)

Core ES modules, Web Workers, stylesheets, and HTML templates for the **CereLocus** web workbench.

> **中文导览**：本目录存放 CereLocus 前端应用全部源代码与页面模板，经 `npm run build` 打包输出至 [docs/](../docs/README.md)。

## Key module groups

| Area | Primary files |
| --- | --- |
| **Entry & 3D scene** | `main.js`, `scene.js`, `geometry.js`, `smoothing.js`, `mesh-worker.js`, `mesh-simplify.js`, `mesh-cache.js`, `mesh-style.js`, `slices.js` |
| **Atlases, surfaces & tracts** | `atlas-library.js`, `volume.js`, `native-surface.js`, `surface-data.js`, `surface-formats.js`, `tract-layer.js`, `gm-wm-linkage.js` |
| **Coordinate probe & decoding** | `coord-probe-ui.js`, `coordinate-probe-layer.js`, `coordinate-search.js`, `coordinate-table.js`, `browser-analysis-core.js`, `analysis-worker.js` |
| **Brain Maps (60 datasets)** | `brain-maps-ui.js`, `brain-maps-data.js`, `brain-maps-layer.js`, `subcortex-meshes.js` |
| **Multimodal region profile** | `region-card-modules.js`, `region-profile-metrics.js`, `region-profile-view.js`, `region-profile-dialog.js`, `region-analysis.js`, `multimodal-data.js` |
| **Templates, UI & integrations** | `templates/` (`app.html`, `verify.html`, `manual.html`, `brain-primer.html`), `styles.css`, `taste-workbench.css`, `i18n.js`, `deep-link.js`, `embed-bridge.js`, `guide/` |
