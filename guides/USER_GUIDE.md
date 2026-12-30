**English** · [简体中文](./USER_GUIDE.zh-CN.md)

# CereLocus User Guide (formerly 3D_brain)

[Open CereLocus](https://cerelocus.pages.dev/) ·
[Atlas Verification](https://cerelocus.pages.dev/verify.html) ·
[Technical Pipeline](https://cerelocus.pages.dev/pipeline.html)

## Find your way around

On the 3D canvas, drag with the left mouse button to rotate, scroll to zoom, and drag with the
right mouse button to pan. Hover over a region to preview it, or click to pin its card on the left.

| Area | Controls |
| --- | --- |
| Top bar | Left: **CereLocus** brand badge. Center: **Global Brain Search** (`/`, `Ctrl+K`, or `Cmd+K`) for region names, abbreviations, or MNI152 coordinates. Right: **Reset View**, **Download** (desktop PWA, Zotero plugin v1.1.7, email updates), **Language (`EN / 中文`)**, **Display Settings**, **Export**, and **More (`⋯`)** (Import, Animal Edition, Sound, Help, Feedback). |
| Top-center stage pill | Context-aware 3D view controls: **Solid / Translucent / Subcortex** in Regions mode; **Glass brain / Fibers only** for HCP-1065 tracts; **Solid / Translucent \| X / Y / Z axis** in Coordinates mode; and **Solid / Translucent / Subcortex \| Pial / Inflated / Flat** in Brain Maps mode. |
| Bottom 3-lens dock | Switch between the three primary workflows: **Regions** (with an integrated upward atlas switcher), **Coordinates**, and **Brain Maps**. |
| Right slice drawer | Synchronized axial, coronal, and sagittal voxel slices with an **MNI152 T1w underlay** toggle. Open or close via **Display Settings → Common Views → 3-Plane Voxel Slices** or the **×** button. |

## Explore with the three bottom entry points

### 1. Regions

- Click the atlas chip inside the **Regions** dock pill to switch among 9 human MNI152 gray-matter
  atlases, **HCP-1065** white-matter streamlines (46 tracts), and **fs_LR 32k / fsaverage5**
  surface templates, or open the **Atlas Directory** to browse by hemisphere and lobe.
- Click a region in 3D or via search to pin its **modular region card** on the left. Toggle any of
  the 5 thematic drawers via **Manage Sections**:
  - **Cognitive Functions** (NeuroStore 2026-11 double-FDR associations with example studies),
  - **Functional Network Coverage** (switchable across 8 schemes: Yeo 7/17, DU15NET, CAB-NP 12,
    Kong 17, Gordon 17, Shen 8, Shirer 13),
  - **Connected White-Matter Tracts** (HCP-1065 streamlines intersecting the region),
  - **Cross-Atlas Lookup** (labels at the same MNI152 point across 10 human atlases), and
  - **Multimodal Cortical Profile** (top receptor, cortical axis, and metabolism percentiles with
    one-click jump to the corresponding full-brain map).
- Card actions support **Multi-select**, **Dim Others** (focus reveal), **Bilateral** (add the
  contralateral homolog), **Copy Link**, and **Full Data**. Press `Esc` or click **×** to clear.

### 2. Coordinates

- Switch to **Coordinates**, click anywhere on the 3D brain or slices, enter an MNI152 coordinate
  in millimeters (e.g., `-42, 18, 28`), or open **Batch Coordinate Table** to inspect multiple
  foci together.
- **Explicit 3D axis locking**: Click the **X / Y / Z** beam in 3D or the corresponding button in
  the top-center stage pill. Selecting an axis smoothly aligns the camera to the optimal orthogonal
  view (coronal for X, sagittal for Y, anterior/posterior horizontal for Z) so dragging adjusts
  only that axis. Click the selected axis or empty canvas to unlock; press `Esc` to cancel an
  active drag or release the lock.
- Adjust the probe sphere radius (**4 / 6 / 8 / 10 mm**) to inspect sphere-level functional network
  composition, **NeuroStore 2026-11** cognitive decoding (17,977 studies, 41 concepts), nearby
  candidates, and 10-atlas cross-lookup.

### 3. Brain Maps

- Switch to **Brain Maps** to browse **8 neuroscience domains and 60 datasets** on fsLR 32k
  surfaces (with 43 subcortical/cerebellar structures where supported):
  1. **Functional Networks (9)** — 8 network parcellations plus **NeuroMark 2.2** (105 ICA
     components across 14 subdomains).
  2. **Cognition (2)** — **NeuroStore 2026-11** (41 vertex-wise continuous 6 mm sphere-kernel maps)
     and Neurosynth PC1.
  3. **Receptors & Synaptic Density (20)** — 19 PET/SPECT neurotransmitter receptor/transporter
     maps plus SV2A.
  4. **Energy Metabolism (4)** — ASL CBF, CMRGlu, CMRO2, CBV.
  5. **Electrophysiology (7)** — MEG power bands (delta–gamma2) and intrinsic timescale.
  6. **Microstructure & Organization (8)** — Myelin, thickness, S–A axis, functional gradients 1–2,
     gene PC1, and evolutionary/developmental expansion.
  7. **Gene Expression (1)** — **Allen Human Brain Atlas** (15,633 searchable genes).
  8. **Clinical Disorders (9)** — **ENIGMA** region-level cortical disorder maps.
- Use the top-center stage pill to switch cortical geometry (**Pial / Inflated / Flat**) and depth
  visibility (**Solid / Translucent / Subcortex**). For network parcellations, use the bottom
  network strip to isolate individual networks.

## Adjust the 3D view

- **Display Settings → Common Views** — Toggle **3-Plane Voxel Slices**, slide **Exploded View**
  (0–100%), adjust **Translucent Shell** style/opacity, or split/isolate **Hemispheres**.
- **Display Settings → Canvas & Color** — Switch light, dark, or custom backgrounds, accent colors,
  and region color palettes.
- **Display Settings → Opacity, Clip & Isolation** — Adjust overall opacity, left–right clipping,
  or isolate selected regions.
- **Display Settings → Mesh & Smoothing** — Tune voxel/surface smoothing or mesh simplification
  for rendering only (slice labels and volume measurements always use the original atlas).

## Import, export, and verify files

- **Import** — Load local NIfTI label atlases (`.nii` / `.nii.gz`) with optional name tables,
  GIfTI/CIFTI surface labels, or saved `.brainatlas.zip` bundles. All supported processing runs
  locally in your browser without uploading files.
- **Export** — Save selected meshes (`.obj`), high-resolution screenshots (`.png`), or region
  tables (`.csv`).
- **Verify** — Open **More (`⋯`) → Help → Atlas Info & Sources** or the
  [verification page](https://cerelocus.pages.dev/verify.html) for upstream links, SHA-256
  checksums, and side-by-side MRIcroGL comparisons.

## Desktop app, Zotero, white matter, and animal atlases

- **Download → Desktop Client (PWA)** — Install CereLocus from a supported browser and open needed
  atlases once while online to cache them for offline use.
- **Download → Zotero Plugin** — Install [CereLocus for Zotero v1.1.7](../zotero-plugin/README.md)
  (Zotero 7–11) to look up selected region names or coordinates directly from PDFs and save linked
  notes.
- **White matter & animal atlases** — Choose **HCP-1065** in the Regions atlas picker for 46
  white-matter streamline bundles inside a smooth gyral glass brain, or open the
  [Animal Edition](https://cerelocus.pages.dev/animal/) for mouse **Allen CCFv3** (Bregma) and
  macaque **NMT v2.1** (EBZ).
