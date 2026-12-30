# Static Scientific Assets (`public/`)

Source neuroimaging data, surface templates, multimodal maps, icons, and web manifests bundled or published by `npm run build`.

> **中文导览**：本目录保存受版本校验的科学脑图谱原始资产、多模态参考图、解剖名称库与前端静态资源；上线构建时会从此处同步至 [docs/](../docs/README.md)。

## Directory overview

| Subdirectory | Contents |
| --- | --- |
| `atlases/` | 9 human MNI152 gray-matter atlases, HCP-1065 white-matter streamlines, and Mouse Allen CCFv3 / Macaque NMT v2.1 stereotaxic atlases (each with `atlas.json` SHA-256 manifest, `SOURCES.md`, and `LICENSE.txt`) |
| `brain-maps/` | Compact binary bundles and catalog covering 8 neuroscience domains and 60 reference maps (NeuroMark 2.2, NeuroStore, PET/SPECT, MEG, gradients, AHBA, ENIGMA) |
| `multimodal/` | Parcel-level reference maps, quantized AHBA gene matrices (`genes/`), and lightweight precomputed AHBA region summaries (`genes-profile/`) |
| `analysis/` | Frozen functional-association, network-overlap (8 schemes), and gray/white-matter connectivity tables |
| `surface/` & `underlay/` | `fs_LR 32k` / `fsaverage5` cortical templates, gyral MNI152 glass-brain shell, and 1.5 mm MNI152 T1w slice underlay |
| `nomenclature/`, `demo/`, `icons/`, `fonts/` | Bilingual anatomical search dictionaries, offline demo atlas, PWA icons, and bundled typography |

Upstream provenance and licenses are consolidated in [docs/THIRD_PARTY_LICENSES.txt](../docs/THIRD_PARTY_LICENSES.txt) and `public/brain-maps/LICENSES.txt`.
