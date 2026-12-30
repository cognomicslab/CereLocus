<div align="center">

**English** · [简体中文](./README.zh-CN.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/readme-hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/brand/readme-hero-light.svg">
  <img alt="CereLocus (formerly 3D_brain) — Interactive 3D Brain Atlas, MNI152 Coordinate Probe, and Multimodal Brain Maps" src="./assets/brand/readme-hero-light.svg" width="540">
</picture>

<p>
  <strong>Interactive 3D Brain Atlas · MNI152 Coordinate Probe · Multimodal Brain Maps</strong><br>
  <sub><em>formerly 3D_brain</em> · maintained by <a href="https://github.com/cognomicslab">Cognomics Lab</a></sub>
</p>

<p>
  <a href="https://cerelocus.pages.dev/"><strong>Live Web App ↗</strong></a> ·
  <a href="https://cerelocus.pages.dev/animal/">Animal Edition</a> ·
  <a href="https://cerelocus.pages.dev/verify.html">Atlas Verification</a> ·
  <a href="https://cerelocus.pages.dev/pipeline.html">Technical Pipeline</a> ·
  <a href="./zotero-plugin/README.md">Zotero Plugin v1.1.7</a> ·
  <a href="./guides/USER_GUIDE.md">User Guide</a> ·
  <a href="./LICENSE">MIT&nbsp;License</a>
</p>

</div>

An interactive 3D brain atlas, MNI152 coordinate probe, and multimodal cortical brain-maps
workbench running directly in your browser. Inspect anatomical boundaries, link 3D selections to
MNI152 T1w axial, coronal, and sagittal slices, and decode coordinates against neuroimaging
literature locally without uploading your data.

![CereLocus main workbench showing Left Middle Frontal Gyrus, modular region card, and MNI152 T1w slices](./assets/screenshots/01-main-atlas-slices.png)

## Three entry points

- **Regions** — Browse 9 human MNI152 gray-matter atlases (Harvard–Oxford, AAL3, Brainnetome 246,
  Glasser 360, Brodmann, Schaefer 100 & 200, Desikan–Killiany, and Destrieux 2009), **HCP-1065**
  white-matter streamlines (46 bundles inside a smooth gyral glass brain), and **fs_LR 32k /
  fsaverage5** surface templates. Each selection opens a modular 5-drawer card (cognitive functions,
  8 functional network schemes, connected white-matter tracts, cross-atlas lookup, and multimodal
  cortical profile) synchronized with MNI152 T1w three-plane slices.
- **Coordinates** — Enter an MNI152 coordinate or upload a batch coordinate table. Select any
  **X / Y / Z axis** to lock single-axis dragging and automatically align the camera to the optimal
  orthogonal view, then inspect sphere-based functional network overlap, **NeuroStore 2026-11**
  cognitive decoding (17,977 studies, 41 concepts), and simultaneous 10-atlas lookup.
- **Brain Maps** — Explore **8 neuroscience domains and 60 datasets** on fsLR 32k pial, inflated,
  and butterfly flatmap surfaces (plus 43 subcortical and cerebellar structures where available):
  - **Functional networks (9)**: Yeo 7/17, DU15NET, CAB-NP 12, Kong 17, Gordon 17, Shen 8,
    Shirer 13, and **NeuroMark 2.2** (105 overlapping ICA components across 14 subdomains).
  - **Cognition (2)**: **NeuroStore 2026-11** (41 vertex-wise continuous 6 mm sphere-kernel maps)
    and Neurosynth PC1.
  - **Receptors & synaptic density (20)**: 19 PET/SPECT receptor and transporter maps (5-HT2a, D2,
    DAT, GABAA, MOR, CB1, VAChT, and more) plus SV2A.
  - **Metabolism (4), electrophysiology (7), & organization (8)**: ASL CBF, CMRGlu, CMRO2, CBV;
    MEG delta–gamma2 power and intrinsic timescale; T1w/T2w myelin, cortical thickness, S–A axis,
    and functional/evolutionary/developmental gradients.
  - **Gene expression (1) & clinical disorders (9)**: **Allen Human Brain Atlas** (15,633
    searchable genes) and **ENIGMA** region-level cortical disorder maps.

## Scientific workflow extensions

- **[Animal Edition](https://cerelocus.pages.dev/animal/)** — Mouse **Allen CCFv3** (Bregma) and
  macaque **NMT v2.1** (EBZ) stereotaxic 3D atlases with synchronized three-plane slices.
- **[CereLocus for Zotero v1.1.7](./zotero-plugin/README.md)** — Companion plugin for Zotero 7–11
  that locates selected region names or coordinates in a PDF and saves notes linked back to the
  source page.
- **Local analysis & offline PWA** — Import custom NIfTI, GIfTI, or CIFTI datasets entirely inside
  your browser without uploading files, or install CereLocus as an offline-capable desktop app.

## Feature gallery

| Continuous working-memory brain map (fsLR 32k inflated) | 5-HT2a PET receptor butterfly flatmap |
| --- | --- |
| ![Vertex-wise continuous working-memory map on inflated cortex][heatmap] | ![5-HT2a serotonin receptor density on cortical butterfly flatmap][flatmap] |

| 3D MNI152 coordinate probe with X-axis lock | HCP-1065 white-matter streamlines (46 bundles) |
| --- | --- |
| ![3D coordinate probe with cobalt X-axis lock and sphere decoding][probe] | ![46 HCP-1065 white-matter tracts in smooth gyral glass brain][tracts] |

| Exploded AAL3 anatomical view | Animal edition (Mouse Allen CCFv3) |
| --- | --- |
| ![Exploded AAL3 brain regions][exploded] | ![Mouse Allen CCFv3 hippocampus lookup and slices][animal] |

[heatmap]: ./assets/screenshots/04-functional-heatmap.png
[flatmap]: ./assets/screenshots/07-brain-maps-flatmap.png
[probe]: ./assets/screenshots/08-coordinate-probe-3d.png
[tracts]: ./assets/screenshots/03-hcp1065-white-matter.png
[exploded]: ./assets/screenshots/02-exploded-view.png
[animal]: ./assets/screenshots/05-animal-brain.png

## Repository structure

> **Tip for visitors:** [`docs/`](./docs/README.md) is the **auto-generated website deployment bundle** (published to Cloudflare Pages and GitHub Pages), not the documentation source. Read manuals in [`guides/`](./guides/README.md) and explore application code in [`src/`](./src/README.md).

| Group | Path | Purpose |
| --- | --- | --- |
| **Docs & plugin** | [`guides/`](./guides/README.md) | English and Simplified Chinese user guides |
| | [`zotero-plugin/`](./zotero-plugin/README.md) | CereLocus for Zotero v1.1.7 companion plugin |
| | `assets/` | README screenshots and dual-theme vector brand artwork |
| **Source & data** | [`src/`](./src/README.md) | Web application modules, Workers, styles, and `src/templates/` HTML templates |
| | [`public/`](./public/README.md) | Verified 3D brain atlases, 60 Brain Maps bundles, multimodal reference maps, and surfaces |
| | [`tests/`](./tests/README.md) | Automated Node test suite (`npm test`, 700 assertions) |
| **Build & deploy** | [`scripts/`](./scripts/README.md) | Organized into `build/`, `data/`, `verify/`, and `capture/` pipelines |
| | [`functions/`](./functions/README.md) & `lib/` | Cloudflare Pages serverless API routes and shared helpers |
| | [`docs/`](./docs/README.md) | Generated static production site bundle (rebuilt via `npm run build`) |

## Quick start

With Node.js 22 or later installed, run `npm ci` once, then use the command you need.

| Command | Result |
| --- | --- |
| `npm start` | Start the local server at `http://127.0.0.1:4173`. |
| `npm run build` | Build the website and offline edition. |
| `npm test` | Run the automated test suite. |
| `npm run build:zotero` | Package the Zotero plugin (`.xpi`) and refresh its update feed. |

## Data provenance and license

The CereLocus source code uses the [MIT License](./LICENSE). Bundled atlases, NeuroStore 2026-11
decoding data, neuromaps references, NeuroMark 2.2, AHBA, and ENIGMA summaries retain their
upstream licenses — see [THIRD_PARTY_LICENSES.txt](./docs/THIRD_PARTY_LICENSES.txt) and
[brain-maps/LICENSES.txt](./docs/brain-maps/LICENSES.txt). The
[atlas verification page](https://cerelocus.pages.dev/verify.html) lists upstream sources with
SHA-256 digests and compares rendered regions against MRIcroGL; the
[technical pipeline](https://cerelocus.pages.dev/pipeline.html) documents coordinate transforms
and statistical methodology.
