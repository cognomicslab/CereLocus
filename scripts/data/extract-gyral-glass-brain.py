#!/usr/bin/env python3
"""
Build the watertight 3-piece MNI152NLin6Asym glass-brain surface mesh strictly
aligned to `MNI152NLin6Asym` world mm:
  1. Left Cerebral Hemisphere  (FreeSurfer `fsaverage5` `lh.pial`, CBIG MIT)
  2. Right Cerebral Hemisphere (FreeSurfer `fsaverage5` `rh.pial`, CBIG MIT)
  3. Cerebellum + Brainstem    (CC0 TemplateFlow native MNI152NLin6Asym 1 mm T1w)

Provenance:
  - Cerebral pial surfaces: `public/surface/fsaverage5-{left,right}.bin.gz`
    mapped from MNI305 (`fsaverage`) to FSL `MNI152NLin6Asym` via the canonical
    FreeSurfer `MNI305 -> MNI152` affine matrix.
  - Infratentorial shell (cerebellum + brainstem): extracted directly from CC0
    native `tpl-MNI152NLin6Asym_res-01_T1w.nii.gz` + `desc-brain_mask.nii.gz`
    using T1w parenchyma intensity thresholding (excluding CSF cisterns) and
    anatomical tentorial/brainstem geometry.

Every one of the 3 closed components is strictly a topological sphere
(`Euler = 2, Genus = 0`), eliminating midline zipper holes while delivering
crisp FreeSurfer gyri/sulci, an authentic interhemispheric separation, and
anatomically faithful cerebellar + pons + medulla geometry.

Outputs a raw little-endian binary mesh (`RAWBSM01`) for verification and
deterministic `BRAINSM1` gzip encoding in `scripts/data/build-glass-brain.mjs`.
"""

import argparse
import gzip
import struct
from pathlib import Path

import numpy as np
from scipy import ndimage
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from skimage.measure import marching_cubes

from atlas_data_io import (
    MASK_NLIN6,
    ROOT,
    SPACE_NLIN6,
    WARP_INPUTS,
    templateflow_input,
)

T1W_NLIN6 = f"{SPACE_NLIN6}_res-01_T1w.nii.gz"
T1W_NLIN6_SHA256 = "f675946c0a077e0682885c3d6085f10acb0dd22b2274a6cbbf04969c08a77258"

FSAVERAGE5_LEFT = ROOT / "public" / "surface" / "fsaverage5-left.bin.gz"
FSAVERAGE5_RIGHT = ROOT / "public" / "surface" / "fsaverage5-right.bin.gz"

# Canonical FreeSurfer MNI305 (fsaverage) -> FSL MNI152NLin6Asym affine matrix.
# Reference: https://surfer.nmr.mgh.harvard.edu/fswiki/CoordinateSystems
MNI305_TO_MNI152 = np.array(
    [
        [0.9975, -0.0073, 0.0176, -0.0429],
        [0.0146, 1.0009, -0.0024, 1.5496],
        [-0.0130, -0.0093, 0.9971, 1.1840],
        [0.0, 0.0, 0.0, 1.0],
    ],
    dtype=np.float64,
)

INFRA_T1_PARENCHYMA_MIN = 3550.0
INFRA_CLOSE_ITERS = 4
INFRA_GAUSS_SIGMA = 2.05
INFRA_GRID_STEP_MM = 2.45
INFRA_ISO_LEVEL = 0.28
INFRA_TAUBIN_ITERS = 6

NIFTI_DTYPES = {
    2: np.dtype("<u1"),
    4: np.dtype("<i2"),
    8: np.dtype("<i4"),
    16: np.dtype("<f4"),
    64: np.dtype("<f8"),
    256: np.dtype("<i1"),
    512: np.dtype("<u2"),
    768: np.dtype("<u4"),
}


def load_nifti1_gzip(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Read a little-endian 3D NIfTI-1 .nii.gz volume and its 4x4 RAS affine."""
    raw = gzip.decompress(path.read_bytes())
    if len(raw) < 352 or struct.unpack_from("<I", raw, 0)[0] != 348:
        raise RuntimeError(f"Unsupported NIfTI-1 header in {path}")
    dims = struct.unpack_from("<8h", raw, 40)
    shape = (int(dims[1]), int(dims[2]), int(dims[3]))
    datatype = struct.unpack_from("<h", raw, 70)[0]
    if datatype not in NIFTI_DTYPES:
        raise RuntimeError(f"Unsupported NIfTI datatype {datatype} in {path}")
    vox_offset, scl_slope, scl_inter = struct.unpack_from("<3f", raw, 108)
    sform_code = struct.unpack_from("<h", raw, 254)[0]
    if sform_code <= 0:
        raise RuntimeError(f"Expected positive sform_code in {path}, got {sform_code}")
    srow = struct.unpack_from("<12f", raw, 280)
    affine = np.eye(4, dtype=np.float64)
    affine[0, :] = srow[0:4]
    affine[1, :] = srow[4:8]
    affine[2, :] = srow[8:12]

    offset = int(vox_offset)
    voxel_count = shape[0] * shape[1] * shape[2]
    data = np.frombuffer(
        raw,
        dtype=NIFTI_DTYPES[datatype],
        count=voxel_count,
        offset=offset,
    ).reshape(shape, order="F")
    if scl_slope not in (0.0, 1.0) or scl_inter != 0.0:
        data = data.astype(np.float32) * float(scl_slope or 1.0) + float(scl_inter)
    return data, affine


def load_brainsm1_gzip(path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Decode a repository `BRAINSM1` gzipped binary surface mesh."""
    raw = gzip.decompress(path.read_bytes())
    if len(raw) < 16 or raw[:8] != b"BRAINSM1":
        raise RuntimeError(f"Invalid BRAINSM1 surface asset: {path}")
    vertex_count, face_count = struct.unpack_from("<II", raw, 8)
    pos_bytes = vertex_count * 12
    positions = (
        np.frombuffer(raw, dtype="<f4", count=vertex_count * 3, offset=16)
        .reshape(vertex_count, 3)
        .copy()
    )
    faces = (
        np.frombuffer(raw, dtype="<u4", count=face_count * 3, offset=16 + pos_bytes)
        .reshape(face_count, 3)
        .copy()
    )
    return positions, faces


def apply_affine(positions: np.ndarray, matrix: np.ndarray) -> np.ndarray:
    """Apply a 4x4 affine transform to an (N, 3) point array."""
    homogeneous = np.concatenate(
        [positions.astype(np.float64), np.ones((len(positions), 1), dtype=np.float64)],
        axis=1,
    )
    return (homogeneous @ matrix.T)[:, :3].astype(np.float32)


def compute_signed_volume(verts: np.ndarray, faces: np.ndarray) -> float:
    """Return signed enclosed volume (positive indicates outward right-handed winding)."""
    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    return float(np.sum(np.einsum("ij,ij->i", v0, np.cross(v1, v2))) / 6.0)


def compute_component_eulers(verts: np.ndarray, faces: np.ndarray) -> list[tuple[int, int, int]]:
    """Return [(vertex_count, face_count, euler)] for every connected component."""
    num_verts = len(verts)
    rows = np.concatenate([faces[:, 0], faces[:, 1], faces[:, 2]])
    cols = np.concatenate([faces[:, 1], faces[:, 2], faces[:, 0]])
    adjacency = csr_matrix(
        (np.ones(len(rows), dtype=np.int8), (rows, cols)),
        shape=(num_verts, num_verts),
    )
    num_components, labels = connected_components(adjacency, directed=False)
    results: list[tuple[int, int, int]] = []
    for cid in range(num_components):
        comp_faces = faces[labels[faces[:, 0]] == cid]
        if len(comp_faces) == 0:
            continue
        used_verts, inverse = np.unique(comp_faces.ravel(), return_inverse=True)
        remapped = inverse.reshape(-1, 3)
        edges = np.concatenate(
            [remapped[:, [0, 1]], remapped[:, [1, 2]], remapped[:, [2, 0]]],
            axis=0,
        )
        lo = np.minimum(edges[:, 0], edges[:, 1]).astype(np.int64)
        hi = np.maximum(edges[:, 0], edges[:, 1]).astype(np.int64)
        unique_edges = len(np.unique(lo * 10_000_000 + hi))
        euler = len(used_verts) - unique_edges + len(remapped)
        results.append((len(used_verts), len(remapped), euler))
    return results


def keep_largest_mesh_component(
    verts: np.ndarray,
    faces: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Keep only the largest connected surface component."""
    num_verts = len(verts)
    rows = np.concatenate([faces[:, 0], faces[:, 1], faces[:, 2]])
    cols = np.concatenate([faces[:, 1], faces[:, 2], faces[:, 0]])
    adjacency = csr_matrix(
        (np.ones(len(rows), dtype=np.int8), (rows, cols)),
        shape=(num_verts, num_verts),
    )
    _, labels = connected_components(adjacency, directed=False)
    best_label = int(np.argmax(np.bincount(labels)))
    kept_faces = faces[labels[faces[:, 0]] == best_label]
    used_verts, inverse = np.unique(kept_faces.ravel(), return_inverse=True)
    return verts[used_verts].astype(np.float32), inverse.reshape(-1, 3).astype(np.uint32)


def smooth_vertex_positions(
    verts: np.ndarray,
    faces: np.ndarray,
    lam: float,
) -> np.ndarray:
    """Apply one umbrella Laplacian smoothing step to mesh vertex coordinates."""
    num_verts = len(verts)
    src = np.concatenate(
        [faces[:, 0], faces[:, 1], faces[:, 2], faces[:, 1], faces[:, 2], faces[:, 0]]
    )
    dst = np.concatenate(
        [faces[:, 1], faces[:, 2], faces[:, 0], faces[:, 0], faces[:, 1], faces[:, 2]]
    )
    degrees = np.maximum(np.bincount(src, minlength=num_verts).astype(np.float32), 1.0)
    accum = np.zeros_like(verts)
    np.add.at(accum, src, verts[dst])
    return (1.0 - lam) * verts + lam * (accum / degrees[:, None])


def taubin_smooth_mesh(
    verts: np.ndarray,
    faces: np.ndarray,
    iters: int = 4,
    lam: float = 0.45,
    mu: float = -0.47,
) -> np.ndarray:
    """Apply non-shrinking Taubin smoothing to keep infratentorial contours silky."""
    current = verts.copy()
    for _ in range(iters):
        current = smooth_vertex_positions(current, faces, lam)
        current = smooth_vertex_positions(current, faces, mu)
    return current


def extract_infratentorial_shell(
    t1_path: Path,
    mask_path: Path,
) -> tuple[np.ndarray, np.ndarray]:
    """Extract a watertight Genus-0 MNI152NLin6Asym cerebellum + brainstem shell."""
    t1_full, affine = load_nifti1_gzip(t1_path)
    mask_full, mask_affine = load_nifti1_gzip(mask_path)
    if t1_full.shape != mask_full.shape or not np.allclose(affine, mask_affine):
        raise RuntimeError("MNI152NLin6Asym T1w and brain mask grids do not match.")
    if not np.allclose(np.diag(affine[:3, :3]), [1.0, 1.0, 1.0]):
        raise RuntimeError(f"Expected 1 mm RAS affine for MNI152NLin6Asym, got {affine}")

    origin = affine[:3, 3].astype(np.float32)

    # Crop tightly to the posterior fossa + brainstem ROI before filtering to keep RAM tiny.
    x_lo = max(0, int(round(-66.0 - origin[0])))
    x_hi = min(t1_full.shape[0], int(round(68.0 - origin[0])))
    y_lo = max(0, int(round(-106.0 - origin[1])))
    y_hi = min(t1_full.shape[1], int(round(-2.0 - origin[1])))
    z_lo = max(0, int(round(-75.0 - origin[2])))
    z_hi = min(t1_full.shape[2], int(round(12.0 - origin[2])))

    t1 = t1_full[x_lo:x_hi, y_lo:y_hi, z_lo:z_hi].astype(np.float32)
    mask = mask_full[x_lo:x_hi, y_lo:y_hi, z_lo:z_hi] > 0

    x = (np.arange(x_lo, x_hi, dtype=np.float32) + origin[0])[:, None, None]
    y = (np.arange(y_lo, y_hi, dtype=np.float32) + origin[1])[None, :, None]
    z = (np.arange(z_lo, z_hi, dtype=np.float32) + origin[2])[None, None, :]

    # 1. C2-smooth tentorium cerebelli dome (no sharp midline cusp) + full posterior fossa.
    z_tentorium = (
        2.0
        - 0.50 * (np.sqrt(x * x + 64.0) - 8.0)
        - 0.009 * np.maximum(0.0, (-y) - 54.0) ** 2
        - 0.012 * np.maximum(0.0, y + 46.0) ** 2
    )
    y_cb_anterior = -23.0 - 0.010 * (x * x)
    cerebellum_zone = (
        (z <= z_tentorium)
        & (y <= y_cb_anterior)
        & (y >= -101.0)
        & (np.abs(x) <= 60.0)
        & (z >= -71.0)
    )

    # 2. Smooth elliptical brainstem cylinder (midbrain -> bulging pons -> tapering medulla).
    y_bs_center = np.where(
        z >= -28.0,
        -27.5 - 0.14 * (z + 28.0),
        -27.5 - 0.38 * (-28.0 - z),
    )
    z_pons_offset = z + 29.0
    rx_bs = np.maximum(
        np.where(
            z_pons_offset >= 0.0,
            22.0 - 0.17 * z_pons_offset,
            22.0 - 0.25 * (-z_pons_offset),
        ),
        10.5,
    )
    ry_bs = np.maximum(
        np.where(
            z_pons_offset >= 0.0,
            19.0 - 0.24 * z_pons_offset,
            19.0 - 0.20 * (-z_pons_offset),
        ),
        10.0,
    )
    brainstem_zone = (
        ((x / rx_bs) ** 2 + ((y - y_bs_center) / ry_bs) ** 2 <= 1.0)
        & (z <= 1.0)
        & (z >= -73.0)
    )

    # Real T1w parenchyma threshold excludes dark CSF cisterns cleanly.
    raw_infra = (t1 >= INFRA_T1_PARENCHYMA_MIN) & mask & (cerebellum_zone | brainstem_zone)
    labeled, num_components = ndimage.label(raw_infra)
    if num_components < 1:
        raise RuntimeError("Empty infratentorial mask when extracting cerebellum/brainstem.")
    counts = np.bincount(labeled.ravel())
    counts[0] = 0
    infra = labeled == int(np.argmax(counts))

    # Close the fourth-ventricle tunnel cleanly so the surface is strictly Genus-0 (Euler = 2).
    struct_ball = ndimage.generate_binary_structure(3, 1)
    infra = ndimage.binary_closing(infra, structure=struct_ball, iterations=INFRA_CLOSE_ITERS)
    infra = ndimage.binary_fill_holes(infra)

    pad = 5
    field = ndimage.gaussian_filter(
        np.pad(infra.astype(np.float32), pad, mode="constant", constant_values=0.0),
        sigma=INFRA_GAUSS_SIGMA,
    )
    sampled = ndimage.zoom(field, zoom=1.0 / INFRA_GRID_STEP_MM, order=1)
    zoom_factors = np.array(
        [(sampled.shape[axis] - 1) / float(field.shape[axis] - 1) for axis in range(3)],
        dtype=np.float32,
    )
    verts_xyz, faces, _, _ = marching_cubes(sampled, level=INFRA_ISO_LEVEL)
    verts_xyz, faces = keep_largest_mesh_component(verts_xyz, faces)

    crop_origin = np.array(
        [x_lo + origin[0], y_lo + origin[1], z_lo + origin[2]],
        dtype=np.float32,
    )
    positions_ras = (verts_xyz / zoom_factors[None, :] - pad) + crop_origin[None, :]
    positions_ras = taubin_smooth_mesh(positions_ras, faces, iters=INFRA_TAUBIN_ITERS)

    if compute_signed_volume(positions_ras, faces) < 0:
        faces = faces[:, [0, 2, 1]].copy()
    return positions_ras.astype(np.float32), faces.astype(np.uint32)


def write_raw_mesh(output_path: Path, positions: np.ndarray, faces: np.ndarray) -> None:
    """Write uncompressed little-endian RAWBSM01 mesh for build-glass-brain.mjs."""
    pos_f32 = np.ascontiguousarray(positions, dtype="<f4")
    idx_u32 = np.ascontiguousarray(faces, dtype="<u4")
    header = struct.pack("<8sII", b"RAWBSM01", len(pos_f32), len(idx_u32))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("wb") as handle:
        handle.write(header)
        handle.write(pos_f32.tobytes())
        handle.write(idx_u32.tobytes())


def main() -> None:
    parser = argparse.ArgumentParser(
        description=(
            "Build 3-piece MNI152NLin6Asym glass-brain mesh "
            "(L/R Pial + Cerebellum/Brainstem)."
        )
    )
    parser.add_argument("--output", required=True, help="Output path for RAWBSM01 binary mesh.")
    args = parser.parse_args()

    # 1. Load FreeSurfer fsaverage5 pial hemispheres and align MNI305 -> MNI152NLin6Asym.
    lh_raw, lh_faces = load_brainsm1_gzip(FSAVERAGE5_LEFT)
    rh_raw, rh_faces = load_brainsm1_gzip(FSAVERAGE5_RIGHT)
    lh_ras = apply_affine(lh_raw, MNI305_TO_MNI152)
    rh_ras = apply_affine(rh_raw, MNI305_TO_MNI152)
    if compute_signed_volume(lh_ras, lh_faces) < 0:
        lh_faces = lh_faces[:, [0, 2, 1]].copy()
    if compute_signed_volume(rh_ras, rh_faces) < 0:
        rh_faces = rh_faces[:, [0, 2, 1]].copy()

    # 2. Extract CC0 native TemplateFlow MNI152NLin6Asym cerebellum + brainstem piece.
    t1_path = templateflow_input(T1W_NLIN6, T1W_NLIN6_SHA256)
    mask_path = templateflow_input(MASK_NLIN6, WARP_INPUTS[MASK_NLIN6])
    cb_ras, cb_faces = extract_infratentorial_shell(t1_path, mask_path)

    # 3. Combine the 3 independent Genus-0 shells into one BRAINSM1-ready mesh.
    rh_offset = len(lh_ras)
    cb_offset = rh_offset + len(rh_ras)
    positions_ras = np.vstack([lh_ras, rh_ras, cb_ras]).astype(np.float32)
    faces = np.vstack([lh_faces, rh_faces + rh_offset, cb_faces + cb_offset]).astype(np.uint32)

    components = compute_component_eulers(positions_ras, faces)
    if len(components) != 3 or any(euler != 2 for _, _, euler in components):
        raise RuntimeError(
            f"Expected 3 Genus-0 components (Euler=2 each), got: {components}"
        )

    output_path = Path(args.output)
    write_raw_mesh(output_path, positions_ras, faces)

    mins = positions_ras.min(axis=0)
    maxs = positions_ras.max(axis=0)
    print(
        f"[extract-gyral] 3-piece Pial+Cerebellum: {len(positions_ras)} verts, "
        f"{len(faces)} tris, components={components} -> {output_path.name} "
        f"(X[{mins[0]:.1f},{maxs[0]:.1f}] "
        f"Y[{mins[1]:.1f},{maxs[1]:.1f}] Z[{mins[2]:.1f},{maxs[2]:.1f}])"
    )


if __name__ == "__main__":
    main()
