"""Build the Brain Maps packs offline, or reproduce and verify them with --verify.

Requires the local HCP S1200 release, annotation/atlas cache, PR 7 JSON exports,
ENIGMA Toolbox and wb_command. No remote fetches or gene matrix copies.
"""
import argparse
import ast
import gzip
import hashlib
import json
import os
import re
import runpy
import struct
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

import nibabel as nib
import numpy as np
from nibabel.affines import apply_affine
from scipy.ndimage import map_coordinates
from scipy.sparse import csr_matrix
from scipy.spatial import cKDTree
from scipy.stats import chi2

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "public"
OUT = PUBLIC / "brain-maps"
ATLASES = PUBLIC / "atlases"
MULTI = PUBLIC / "multimodal"
DECODER = PUBLIC / "analysis/decoder"
CACHE = ROOT / ".cache/neuromaps-data"
PR7 = ROOT / ".cache/pr7-neuromark"
HCP = Path("D:/HCP_data/HCP_S1200_GroupAvg_v1")
APARC = (
    Path(sys.prefix)
    / "Lib/site-packages/enigmatoolbox-2.0.3-py3.11.egg"
    / "enigmatoolbox/datasets/parcellations/aparc_conte69.csv"
)
GLASSER = "glasser360"
ANATOMY = "anatomical-mni152"
DK = "desikan-killiany"
HEMI = 32492
VERTICES = 2 * HEMI
STRUCTURES = 43
KERNEL_RADIUS_MM = 6
MISSING = -32768
BUDGET = 8 * 1024**2
HEADER = struct.Struct("<8s4I")
RIGHT_ONLY = {"org_evoexp", "org_devexp"}
DOMAINS = "CB VI-OT VI-OC PL SC-EH SC-ET SC-BG SM HC-IT HC-TP HC-FR TN-CE TN-DM TN-SA".split()
CATEGORIES = [
    ("networks", "功能网络", "Functional Networks"),
    ("cognition", "认知功能", "Cognitive Function"),
    ("receptors", "神经递质与受体", "Neurotransmitters & Receptors"),
    ("metabolism", "脑能量代谢", "Brain Metabolism"),
    ("electrophysiology", "电生理节律", "Electrophysiology (MEG)"),
    ("organization", "微结构与皮层梯度", "Microstructure & Gradients"),
    ("genes", "基因表达", "Gene Expression (AHBA)"),
    ("clinical", "临床疾病影像", "Clinical Disorder Maps (ENIGMA)"),
]
PET_GROUPS = {
    "5-HT": "5ht1a 5ht1b 5ht2a 5ht4 5ht6 5htt",
    "DA": "d1 d2 dat",
    "ACh": "m1 vacht a4b2",
    "GABA·Glu": "gabaa mglur5",
    "Opioid & Other": "nat mor kor cb1 h3",
    "Synaptic density": "sv2a",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    # The PR exports include a UTF-16 BOM; the public JSON files use UTF-8.
    return json.loads(path.read_bytes())


def serialize(data):
    return (json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def pack(magic, dimensions, *arrays):
    header = HEADER.pack(magic.encode(), *dimensions)
    payload = header + b"".join(array.tobytes() for array in arrays)
    return gzip.compress(payload, compresslevel=9, mtime=0)


def atlas(name):
    return read(ATLASES / name / "atlas.json")


def dense(filename):
    image = nib.load(HCP / filename)
    data = image.get_fdata()[0]
    values = np.zeros(VERTICES)
    for name, section, model in image.header.get_axis(1).iter_structures():
        offset = {"CIFTI_STRUCTURE_CORTEX_LEFT": 0, "CIFTI_STRUCTURE_CORTEX_RIGHT": HEMI}
        values[model.vertex + offset[name]] = data[section]
    return values, image.header.get_axis(0)


def surface(kind):
    suffix = "" if kind == "flat" else "_MSMAll"
    return [
        nib.load(HCP / f"S1200.{side}.{kind}{suffix}.32k_fs_LR.surf.gii").agg_data()
        for side in "LR"
    ]


def build_flat_geometry():
    flat_scale = 0.25
    half_gap = 6.0
    flat_mesh = surface("flat")
    positions = np.zeros((VERTICES, 3), dtype=float)
    flat_faces = []
    for index, (coords, triangles) in enumerate(flat_mesh):
        require(triangles.min() == 0 and triangles.max() < HEMI, "Flat face index")
        used = np.unique(triangles)
        used_xy = coords[used, :2] * flat_scale
        min_x, min_y = used_xy.min(axis=0)
        max_x, max_y = used_xy.max(axis=0)
        mid_y = 0.5 * (min_y + max_y)
        shift_x = (-half_gap - max_x) if index == 0 else (half_gap - min_x)
        section = slice(index * HEMI, (index + 1) * HEMI)
        transformed = np.zeros((HEMI, 3), dtype=float)
        # Place the upright butterfly in X-Z (Y=0) so Z-up OrbitControls views it straight-on.
        transformed[:, 0] = coords[:, 0] * flat_scale + shift_x
        transformed[:, 1] = 0.0
        transformed[:, 2] = coords[:, 1] * flat_scale - mid_y
        unused = np.ones(HEMI, dtype=bool)
        unused[used] = False
        hemi_center_x = 0.5 * (min_x + max_x) + shift_x
        transformed[unused, 0] = hemi_center_x
        transformed[unused, 1] = 0.0
        transformed[unused, 2] = 0.0
        positions[section] = transformed
        flat_faces.append(triangles.astype("<u2"))
    require(
        positions[:HEMI, 0].max() <= -half_gap + 1e-4
        and positions[HEMI:, 0].min() >= half_gap - 1e-4,
        "Flat hemisphere overlap",
    )
    return positions, flat_faces


def quantize_xyz(coords, step):
    require(coords.shape == (VERTICES, 3), "Surface size")
    require(np.max(np.abs(coords)) < step * 32767, "Coordinate overflow")
    return np.rint(coords / step).astype("<i2")


def geometry(files):
    wall, axis = dense("Human.MedialWall_Conte69.32k_fs_LR.dlabel.nii")
    require(axis.label[0][1][0] == "MEDIAL.WALL", "Wall encoding")
    valid = wall == 0
    require(valid.sum() == 59412, "Unexpected cortex count")
    pial_mesh = surface("pial")
    pial = np.vstack([coords for coords, _ in pial_mesh])
    white = np.vstack([coords for coords, _ in surface("white")])
    mid = np.vstack([coords for coords, _ in surface("midthickness")])
    inflated = np.vstack([coords for coords, _ in surface("very_inflated")])
    flat_positions, flat_faces = build_flat_geometry()
    require(np.all(pial.min(0) >= [-75, -108, -50]), "Pial lower bounds")
    require(np.all(pial.max(0) <= [75, 75, 82]), "Pial upper bounds")
    print("MNI pial bounds (mm)", pial.min(0), pial.max(0))
    print("Flat bounds (mm)", flat_positions.min(0), flat_positions.max(0))
    shift = 12 + max(inflated[:HEMI, 0].max(), -inflated[HEMI:, 0].min())
    inflated[:HEMI, 0] -= shift
    inflated[HEMI:, 0] += shift
    require(inflated[:HEMI, 0].max() <= -12 and inflated[HEMI:, 0].min() >= 12, "Overlap")
    faces = []
    for _, triangles in pial_mesh:
        require(triangles.min() == 0 and triangles.max() == HEMI - 1, "Face index")
        faces.append(triangles.astype("<u2"))

    def relief_channel(kind):
        values, _ = dense(f"S1200.{kind}_MSMAll.32k_fs_LR.dscalar.nii")
        low, high = np.percentile(values[valid], [2, 98])
        return np.clip((values - low) / (high - low), 0, 1)

    relief = np.rint(255 * (0.7 * relief_channel("sulc") + 0.3 * relief_channel("curvature")))
    relief[~valid] = 0
    flat_counts = np.array([len(flat_faces[0]), len(flat_faces[1])], dtype="<u4")
    files["cortex-fslr32k.bin.gz"] = pack(
        "BMAPG002",
        (VERTICES, HEMI, len(faces[0]), len(faces[1])),
        flat_counts,
        quantize_xyz(pial, 0.05),
        quantize_xyz(inflated, 0.05),
        quantize_xyz(flat_positions, 0.05),
        relief.astype("u1"),
        valid.astype("u1"),
        *faces,
        *flat_faces,
    )
    return valid, white, mid, pial


def cortical_ids(valid):
    labels, axis = dense(
        "Q1-Q6_RelatedValidation210.CorticalAreas_dil_Final_Final_Areas_Group_Colors."
        "32k_fs_LR.dlabel.nii"
    )
    names = {row["source_name"]: row["id"] for row in atlas(GLASSER)["labels"]}
    mapping = np.zeros(361, dtype="<u2")
    for key, (name, _) in axis.label[0].items():
        if key:
            mapping[key] = names[name.removesuffix("_ROI")]
    require(sorted(mapping) == list(range(361)), "Glasser ID bijection")
    glasser = mapping[labels.astype(int)]
    require(np.array_equal(glasser > 0, valid), "Glasser versus medial wall")

    source = np.loadtxt(APARC, delimiter=",").reshape(2, HEMI)
    desikan = np.zeros(VERTICES, dtype="<u2")
    dk_rows = atlas(DK)["labels"]
    for index, side in enumerate(("left", "right")):
        section = slice(index * HEMI, (index + 1) * HEMI)
        for rows, projected in ((atlas(GLASSER)["labels"], glasser), (dk_rows, desikan)):
            ids = sorted(
                row["id"] for row in rows if row["group"] == "cortex" and row["hemisphere"] == side
            )
            if projected is desikan:
                # Conte69 numbers corpus callosum fourth on each side; DK omits it.
                keys = np.arange(1, 36) + 35 * index
                require(set(np.unique(source[index])) == {0, *keys}, "Conte69 keys")
                require(ids == list(range(1 + 41 * index, 35 + 41 * index)), "DK IDs")
                table = np.zeros(71, dtype="<u2")
                table[np.delete(keys, 3)] = ids
                desikan[section] = table[source[index].astype(int)]
                desikan[~valid] = 0
            require(set(np.unique(projected[section])) == {0, *ids}, f"{side} cortical IDs")
    return glasser, desikan


def structure_table():
    nuclei = {
        row["source_name"]
        .lower()
        .replace("-", " ")
        .removesuffix("proper")
        .removesuffix("area"): row["id"]
        for row in atlas(DK)["labels"]
        if row["group"] == "subcortex"
    }
    rows = []
    voxels = []
    anatomy = atlas(ANATOMY)
    layers = {
        layer["id"]: nib.load(ATLASES / ANATOMY / layer["file"])
        for layer in anatomy["layers"]
        if layer["id"] != "cortex"
    }
    for row in anatomy["labels"]:
        if row["group"] == "cortex":
            continue
        image = layers[row["layer"]]
        indices = np.argwhere(image.get_fdata() == row["id"])
        require(len(indices) > 0, f"Empty structure {row['id']}")
        voxels.append(apply_affine(image.affine, indices))
        rows.append(
            {
                "id": row["id"],
                "nameZh": row["name_zh"],
                "nameEn": row["name_en"],
                "group": row["group"],
                "dkId": nuclei.get(row["source_name"].lower()),
                "voxelCount": len(indices),
            }
        )
    require(len(rows) == STRUCTURES and len(nuclei) == 14, "Structure counts")
    require({r["dkId"] for r in rows} == {None, *nuclei.values()}, "Nucleus bijection")
    return rows, voxels


def sample(image, xyz, order):
    indices = apply_affine(np.linalg.inv(image.affine), xyz)
    return map_coordinates(
        image.get_fdata().squeeze(),
        indices.T,
        order=order,
        cval=0 if order == 0 else np.nan,
    )


def sample_ribbon_labels(image, valid, white, mid, pial, count, snap_radius_mm):
    depths = (0.0, 0.25, 0.5, 0.75, 1.0)
    weights = (0.9, 1.0, 1.15, 1.0, 0.9)
    votes = np.zeros((VERTICES, count + 1), dtype=float)
    vertex_ids = np.arange(VERTICES)
    for depth, weight in zip(depths, weights, strict=True):
        coords = white + depth * (pial - white)
        sampled = np.rint(sample(image, coords, 0)).astype(int)
        sampled = np.clip(sampled, 0, count)
        np.add.at(votes, (vertex_ids, sampled), weight)
    nonzero_votes = votes[:, 1:]
    labels = np.where(nonzero_votes.max(axis=1) > 0, nonzero_votes.argmax(axis=1) + 1, 0)
    labels[~valid] = 0
    if snap_radius_mm <= 0:
        return labels
    volume = image.get_fdata().squeeze()
    nz_ijk = np.argwhere(volume > 0)
    nz_xyz = apply_affine(image.affine, nz_ijk)
    nz_vals = np.rint(volume[nz_ijk[:, 0], nz_ijk[:, 1], nz_ijk[:, 2]]).astype(int)
    for side in (0, 1):
        hemi_mask = (vertex_ids // HEMI) == side
        missing_idx = np.flatnonzero(valid & hemi_mask & (labels == 0))
        if len(missing_idx) == 0:
            continue
        vox_mask = (nz_xyz[:, 0] <= 0.0) if side == 0 else (nz_xyz[:, 0] >= 0.0)
        tree = cKDTree(nz_xyz[vox_mask])
        dists, nearest = tree.query(mid[missing_idx], distance_upper_bound=snap_radius_mm)
        matched = np.isfinite(dists)
        labels[missing_idx[matched]] = nz_vals[vox_mask][nearest[matched]]
    return labels


def network_maps(files, decoder, valid, white, mid, pial, voxels):
    entries = []
    for key, scheme in decoder["network_references"].items():
        source = decoder["files"][key]
        path = DECODER / source["file"]
        require(digest(path.read_bytes()) == source["sha256"], key)
        image = nib.load(path)
        count = len(scheme["networks"])
        # Preserve Shirer 13's genuine sparse ROI coverage; snap local ribbon dropouts on
        # full-cortex network atlases within 6.5 mm on the same hemisphere.
        snap_radius = 0.0 if key == "shirer13" else 6.5
        labels = sample_ribbon_labels(image, valid, white, mid, pial, count, snap_radius)
        missing_valid = int(((labels == 0) & valid).sum())
        print(f"network {key:10s} missing_valid={missing_valid:5d} ({100 * missing_valid / valid.sum():5.2f}%)")
        require(set(labels) == {0, *(row["id"] for row in scheme["networks"])}, key)
        # Keep background votes in column 0 so every overlap fraction is recoverable.
        votes = np.array(
            [
                np.bincount(sample(image, points, 0).astype(int), minlength=count + 1)
                for points in voxels
            ],
            dtype="<u4",
        )
        total = votes.sum(axis=1)
        covered = total - votes[:, 0]
        coverage = (covered / total).astype("<f4")
        dominant = (votes[:, 1:].argmax(axis=1) + 1).astype("u1")
        dominant[2 * covered < total] = 0
        if key == "shirer13":
            require(not dominant[:15].any() and dominant[15:].any(), "Shirer scope")
        elif key != "shen8":
            require(not dominant.any(), f"Unexpected non-cortical assignment {key}")
        filename = f"networks/{key}.bin.gz"
        files[filename] = pack(
            "BMAPN001",
            (VERTICES, STRUCTURES, count, 0),
            labels.astype("u1"),
            dominant,
            np.zeros(1, "u1"),
            coverage,
            votes,
        )
        entries.append(
            {
                "id": key,
                "category": "networks",
                "resolutionKind": "vertex-label",
                "nameZh": scheme["name"],
                "nameEn": scheme["name"],
                "file": filename,
                "networks": scheme["networks"],
                "citation": scheme["citation"],
                "sourceUrl": scheme["source_url"],
                "hasSubcortex": bool(dominant.any()),
                "source": source["file"],
                "coverageThreshold": 0.5,
            }
        )
    return entries


def thousandths(values):
    data = np.array(values, dtype=float)
    finite = np.isfinite(data)
    scaled = np.rint(data[finite] * 1000)
    require(np.max(np.abs(scaled)) <= 32767, "Int16 overflow")
    require(np.array_equal(scaled / 1000, data[finite]), "Unexpected source precision")
    result = np.full(data.shape, MISSING, dtype="<i2")
    result[finite] = scaled
    return result


def fine_values(cortex, other, rows):
    return [cortex.get(str(i)) for i in range(1, 361)] + [other.get(str(row["id"])) for row in rows]


def neuromark(files, rows):
    catalog = read(PR7 / "reference-maps-catalog.json")
    cortex = read(PR7 / f"{GLASSER}.json")["maps"]
    other = read(PR7 / f"{ANATOMY}.json")["maps"]
    entries = []
    values = []
    peaks = []
    for component in catalog["maps"]:
        if component["category"] != "neuromark":
            continue
        key = component["id"]
        require(component["component"] == len(entries) + 1, key)
        xyz = [int(number) for number in re.findall(r"-?\d+", component["tracer"].split("MNI")[1])]
        require(len(xyz) == 3, key)
        peaks.append([*xyz, DOMAINS.index(component["subdomain"])])
        values.append(fine_values(cortex[key], other[key], rows))
        entries.append(
            {
                **{
                    field: component[field]
                    for field in ("id", "component", "subdomain", "nameZh", "nameEn")
                },
                "peakMni": xyz,
            }
        )
    require(len(entries) == 105 and {r["subdomain"] for r in entries} == set(DOMAINS), "ICA")
    filename = "nm22-bundle.bin.gz"
    files[filename] = pack(
        "BMAPM001",
        (105, 360, STRUCTURES, len(DOMAINS)),
        thousandths(values),
        np.array(peaks, dtype="<i2"),
    )
    return {
        "id": "nm22",
        "category": "networks",
        "resolutionKind": "parcel-fine",
        "nameZh": "NeuroMark 2.2",
        "nameEn": "NeuroMark 2.2",
        "file": filename,
        "noteZh": "Glasser 360 皮层 + 43 皮下/小脑核团均值 z，ICA 成分可重叠，含脑干。",
        "noteEn": "Overlapping ICA components, parcel-mean z, including brainstem.",
        "components": entries,
        "subdomains": DOMAINS,
        "hasSubcortex": True,
        "unit": "z",
        "scale": "diverging",
        "overlapping": True,
    }


def neurostore_index(decoder):
    compressed = (DECODER / "neurostore-index-2026-11.bin.gz").read_bytes()
    require(digest(compressed) == decoder["files"]["index"]["sha256"], "NeuroStore index hash")
    data = gzip.decompress(compressed)
    header = struct.Struct("<4s5I")
    magic, studies, concepts, n_i8, n_f64, words = header.unpack_from(data)
    require((magic, studies, concepts) == (b"NSI1", 17977, 41), "NeuroStore index header")
    require(words == (studies + 31) // 32, "NeuroStore bitset width")
    offset = header.size

    def take(dtype, count):
        nonlocal offset
        values = np.frombuffer(data, dtype=dtype, count=count, offset=offset)
        offset += values.nbytes
        return values

    xyz_f64 = take("<f8", n_f64 * 3).reshape(n_f64, 3)
    bitsets = take("<u4", concepts * words).reshape(concepts, words)
    counts_i8 = take("<u2", studies)
    study_f64 = take("<u2", n_f64)
    xyz_i8 = take("i1", n_i8 * 3).reshape(3, n_i8).T
    require(offset == len(data) and counts_i8.sum() == n_i8, "NeuroStore index length")
    require(np.all(study_f64 < studies), "NeuroStore study index")

    study_ids = np.arange(studies, dtype=np.int32)
    labels = ((bitsets[:, study_ids // 32] >> (study_ids % 32)) & 1).T.astype(np.float32)
    expected = [item["total_studies"] for item in decoder["concepts"]]
    require(np.array_equal(labels.sum(axis=0), expected), "NeuroStore concept bitsets")
    xyz = np.vstack((xyz_i8, xyz_f64)).astype(np.float32)
    study_index = np.concatenate((np.repeat(study_ids, counts_i8), study_f64))
    return xyz, study_index, labels


def sphere_overlaps(centers, xyz, study_index, labels):
    tree = cKDTree(xyz)
    overlaps = np.empty((len(centers), labels.shape[1]), dtype=np.float64)
    totals = np.empty(len(centers), dtype=np.float64)
    chunk_size = 4096
    for start in range(0, len(centers), chunk_size):
        chunk = slice(start, start + chunk_size)
        neighbors = tree.query_ball_point(centers[chunk], KERNEL_RADIUS_MM)
        # Multiple foci from a study contribute only one vote per sphere.
        studies = [np.unique(study_index[points]) for points in neighbors]
        counts = np.array([len(ids) for ids in studies], dtype=np.int32)
        indices = np.concatenate(studies)
        pointers = np.concatenate(([0], counts.cumsum()))
        membership = csr_matrix(
            (np.ones(len(indices), dtype=np.float32), indices, pointers),
            shape=(len(studies), len(labels)),
        )
        overlaps[chunk] = membership @ labels
        totals[chunk] = counts
    return overlaps, totals


def cortical_associations(decoder, centers):
    xyz, study_index, labels = neurostore_index(decoder)
    overlaps, totals = sphere_overlaps(centers, xyz, study_index, labels)
    # Use the atlas builder's stable BH ordering and exact Fisher near-tie fallback.
    methods = runpy.run_path(str(Path(__file__).with_name("compute-functional-associations.py")))
    adjust_bh = methods["benjamini_hochberg"]
    fisher_batch = methods["fast_fisher_two_sided_batch"]
    n = len(labels)
    scores = np.zeros_like(overlaps.T)
    for index, concept_count in enumerate(labels.sum(axis=0)):
        n1 = int(concept_count)
        a = overlaps[:, index]
        numerator = a * (n - n1 - totals + a) - (totals - a) * (n1 - a)
        denominator = n1 * (n - n1) * totals * (n - totals)
        statistic = np.divide(
            n * numerator**2, denominator, out=np.zeros_like(a), where=denominator > 0
        )
        z = np.sign(numerator) * np.sqrt(np.maximum(statistic, 0))
        # BH includes all valid vertices, even negative and empty spheres.
        q = adjust_bh(chi2.sf(statistic, 1))
        candidates = np.flatnonzero((z > 0) & (q < 0.05))
        require(candidates.size, f"No FDR candidates for concept {index}")
        # Within a concept, overlap and sphere size completely determine the table.
        keys = [(int(a[i]), int(totals[i])) for i in candidates]
        unique_keys = sorted(set(keys))
        tables = [(x, n1 - x, k - x, n - n1 - k + x) for x, k in unique_keys]
        p_fisher = dict(zip(unique_keys, fisher_batch(tables, n), strict=True))
        keep = candidates[[p_fisher[key] < 0.01 for key in keys]]
        require(keep.size, f"No significant cortical vertices for concept {index}")
        scores[index, keep] = z[keep]
    return scores


def neurostore(files, rows, decoder, valid, mid):
    concepts = [
        {
            "id": item["id"],
            "nameZh": item["name_zh"],
            "nameEn": item["name"],
            "studyCount": item["total_studies"],
        }
        for item in decoder["concepts"]
    ]
    indices = {item["id"]: index for index, item in enumerate(concepts)}
    require(len(indices) == 41, "Concept count")
    matrix = np.full((41, VERTICES + STRUCTURES), np.nan)
    valid_idx = np.flatnonzero(valid)
    matrix[:, valid_idx] = cortical_associations(decoder, mid[valid_idx])
    regions = read(ATLASES / ANATOMY / "functional-associations.json")["regions"]
    for column, row in enumerate(rows, start=VERTICES):
        for result in regions[f"label:{row['id']}"]["rankings"]:
            index = indices[result["concept_id"]]
            z = result["z_association_raw"]
            significant = (
                z > 0 and result["q_association_bh"] < 0.05 and result["q_fisher_bh"] < 0.05
            )
            matrix[index, column] = z if significant else 0
        require(np.all(np.isnan(matrix[:, column]) == (row["id"] == 209)), "Rankings")

    row_max = np.nanmax(matrix, axis=1).astype("<f4")
    codes = np.zeros(matrix.shape, dtype="<u2")
    codes[np.isnan(matrix)] = 65535
    for index, values in enumerate(matrix):
        positive = values > 0
        scaled = np.rint((values[positive] / row_max[index]) * 65534)
        codes[index, positive] = np.clip(scaled, 1, 65534)
    filename = "neurostore-41.bin.gz"
    dimensions = (41, VERTICES, STRUCTURES, KERNEL_RADIUS_MM)
    files[filename] = pack("BMAPC002", dimensions, row_max, codes)
    return {
        "id": "neurostore",
        "category": "cognition",
        "resolutionKind": "vertex-bundle",
        "kernelRadiusMm": KERNEL_RADIUS_MM,
        "nameZh": "NeuroStore 认知概念",
        "nameEn": "NeuroStore Cognitive Concepts",
        "file": filename,
        "concepts": concepts,
        "hasSubcortex": True,
        "unit": "z",
        "gate": "cortex: 6 mm MNI sphere at fsLR32k midthickness "
        "(z > 0 && q_chi2_bh < 0.05 && p_fisher < 0.01); "
        "subcortex: 43-structure ROI dual BH-FDR (q < 0.05)",
        "databaseVersion": decoder["profile"]["database_version"],
    }


def clinical_maps(files, rows, metadata, dk_ids):
    source = read(MULTI / f"maps/{DK}.json")["maps"]
    entries = []
    values = []
    filename = "enigma-18.bin.gz"
    for index, disorder in enumerate("scz mdd bd adhd asd ocd epi tlel 22q".split()):
        key = f"enigma_{disorder}"
        ct = source[f"{key}_ct"]
        sv = source[f"{key}_sv"]
        require(set(map(int, ct)) == set(dk_ids), f"CT {key}")
        require(set(map(int, sv)) == {r["dkId"] for r in rows if r["dkId"]}, f"SV {key}")
        cortex = [ct[str(i)] for i in dk_ids]
        nuclei = [sv.get(str(row["dkId"])) for row in rows]
        values.append(cortex + nuclei)
        modes = {}
        for mode in ("ct", "sv"):
            reference = metadata[f"{key}_{mode}"]
            modes[mode] = {
                field: reference[field] for field in ("id", "nameZh", "nameEn", "citation", "doi")
            }
        entries.append(
            {
                "id": key,
                "category": "clinical",
                "resolutionKind": "parcel-dk",
                "nameZh": modes["ct"]["nameZh"].split(" · ")[0],
                "nameEn": modes["ct"]["nameEn"].split(" · ")[0],
                "file": filename,
                "row": index,
                "modes": modes,
                "defaultMode": "combined",
                "unit": "Cohen's d",
                "scale": "diverging",
                "hasSubcortex": True,
            }
        )
    data = thousandths(values)
    require(np.all((data[:, 68:] != MISSING).sum(1) == 14), "ENIGMA SV count")
    files[filename] = pack("BMAPE001", (9, 68, STRUCTURES, 14), data)
    return entries


def gene_reference():
    index = read(MULTI / "genes-index.json")
    require(index["nGenes"] == 15633 and len(index["geneSets"]) == 14, "Gene counts")
    matrices = {}
    for name in (GLASSER, ANATOMY):
        source = index["atlases"][name]
        require(digest((MULTI / source["file"]).read_bytes()) == source["sha256"], name)
        matrices[name] = "../multimodal/" + source["file"]
    return {
        "id": "ahba",
        "category": "genes",
        "resolutionKind": "ahba-sparse",
        "nameZh": "人脑基因表达",
        "nameEn": "Allen Human Brain Atlas",
        "file": "../multimodal/genes-index.json",
        "matrices": matrices,
        "nGenes": index["nGenes"],
        "searchEnabled": True,
        "geneSets": index["geneSets"],
        "hasSubcortex": True,
        "source": index["source"],
    }


def annotation_specs():
    # Reuse the curated source/descriptor pairs without running the download script.
    path = ROOT / "scripts/data/build-reference-maps.py"
    for node in ast.parse(path.read_text("utf8")).body:
        if isinstance(node, ast.AnnAssign) and node.target.id == "NEUROMAPS_SPECS":
            return ast.literal_eval(node.value)
    raise ValueError("Missing annotation specifications")


def cached_files(data_dir, files, **kwargs):
    """Replace nilearn's fetcher so even a partial atlas cache cannot start downloads."""
    paths = [Path(data_dir) / filename for filename, _, _ in files]
    for path in paths:
        if not path.is_file():
            raise FileNotFoundError(path)
    return paths


def surface_values(paths, spec, transforms):
    right = spec["id"] in RIGHT_ONLY
    hemispheres = "R" if right else "LR"
    require(len(paths) == len(hemispheres), spec["id"])
    for path, side in zip(paths, hemispheres, strict=True):
        require(f"hemi-{side}" in path.name, path)
    if spec["space"] == "fsaverage":
        images = transforms.fsaverage_to_fslr(paths, target_density="32k")
    elif spec["den"] == "32k":
        images = [nib.load(path) for path in paths]
    else:
        images = transforms.fslr_to_fslr(
            paths[0] if right else paths,
            target_density="32k",
            hemi="R" if right else None,
        )
    parts = [np.full(HEMI, np.nan)] if right else []
    parts.extend(image.darrays[0].data for image in images)
    return np.concatenate(parts).astype(float)


def ribbon_operator(valid, mid, pial):
    # Use only the binary 2 mm cortical support, never parcel IDs or reference values.
    # Scatter each voxel to nearby vertices so densely sampled gyri cannot crowd out
    # voxels deeper in the group ribbon. Keep hemisphere boundaries at the midline.
    image = nib.load(ATLASES / GLASSER / "glasser360.nii.gz")
    xyz = apply_affine(image.affine, np.argwhere(image.get_fdata() > 0))
    points = (mid + pial) / 2
    vertices = []
    columns = []
    for side in (0, 1):
        eligible = np.flatnonzero(valid & (np.arange(VERTICES) // HEMI == side))
        indices = np.flatnonzero((xyz[:, 0] >= 0) == side)
        distance, neighbors = cKDTree(points[eligible]).query(xyz[indices], k=16)
        keep = distance <= 10
        vertices.extend(eligible[neighbors[keep]])
        columns.extend(np.broadcast_to(indices[:, None], keep.shape)[keep])
    weights = csr_matrix(
        (np.ones(len(vertices)), (vertices, columns)),
        shape=(VERTICES, len(xyz)),
    )
    return xyz, weights


def mean_valid(values):
    # Exact zeros in these volume annotations are background, unlike ENIGMA d = 0.
    covered = np.isfinite(values) & (values != 0)
    return np.mean(values[covered]) if covered.any() else np.nan


def volume_values(path, ribbon, voxels, transforms):
    image = nib.load(path)
    if ribbon is None:
        images = transforms.mni152_to_fslr(path, method="linear")
        cortex = np.concatenate([img.darrays[0].data for img in images]).astype(float)
        cortex[cortex == 0] = np.nan
    else:
        xyz, weights = ribbon
        values = sample(image, xyz, 1)
        covered = np.isfinite(values) & (values != 0)
        counts = weights @ covered
        sums = weights @ np.where(covered, values, 0)
        cortex = np.divide(sums, counts, out=np.full(VERTICES, np.nan), where=counts > 0)
    other = [mean_valid(sample(image, points, 1)) for points in voxels]
    return cortex, np.array(other)


def spatial_correlation(key, values, glasser, reference):
    keep = (glasser > 0) & np.isfinite(values)
    sums = np.bincount(glasser[keep], values[keep], minlength=361)[1:]
    counts = np.bincount(glasser[keep], minlength=361)[1:]
    expected = np.array([reference.get(str(i), np.nan) for i in range(1, 361)])
    paired = (counts > 0) & np.isfinite(expected)
    require(paired.sum() >= (170 if key in RIGHT_ONLY else 340), f"Few regions: {key}")
    means = sums[paired] / counts[paired]
    correlation = float(np.corrcoef(means, expected[paired])[0, 1])
    print(f"{key:24s}  r={correlation:.8f}  n={paired.sum()}")
    require(correlation >= 0.85, f"Spatial mismatch {key}")
    if key.startswith("pet_"):
        require(correlation > 0.90, f"PET spatial mismatch {key}")
    return round(correlation, 8), int(paired.sum())


def scalar_pack(key, cortex, other, valid, glasser, reference):
    cortex[~valid] = np.nan
    right = key in RIGHT_ONLY
    require(np.isfinite(cortex[:HEMI]).any() != right, f"Hemisphere {key}")
    require(np.isfinite(cortex[HEMI:]).any(), key)
    has_other = bool(np.isfinite(other).any())
    flags = int(has_other) | (int(right) << 1)
    data = np.concatenate((cortex, other))
    finite = np.isfinite(data)
    stats = np.percentile(data[finite], [0, 100, 2, 98]).astype("<f4")
    low, high = map(float, stats[:2])
    packed = np.full(len(data), MISSING, dtype="<i2")
    scaled = (data[finite] - low) * (65534 / (high - low)) - 32767
    packed[finite] = np.rint(np.clip(scaled, -32767, 32767))
    blob = pack("BMAPS001", (VERTICES, STRUCTURES, flags, 0), stats, packed)
    decoded = np.frombuffer(gzip.decompress(blob), "<i2", offset=40).astype(float)
    decoded[decoded == MISSING] = np.nan
    decoded = low + (decoded + 32767) * ((high - low) / 65534)
    require(np.array_equal(np.isfinite(decoded), finite), key)
    require(np.max(np.abs(decoded[finite] - data[finite])) <= (high - low) / 65534, key)
    correlation, count = spatial_correlation(key, decoded[:VERTICES], glasser, reference)
    return blob, {
        "hasSubcortex": has_other,
        "hemisphere": "R" if right else "both",
        "glasserPearson": correlation,
        "glasserPairs": count,
    }


def scalar_maps(files, metadata, valid, mid, pial, voxels, glasser):
    from neuromaps import transforms

    regfusion = CACHE / "atlases/regfusion"
    available = all(
        (regfusion / f"tpl-MNI152_space-fsLR_den-32k_hemi-{side}_regfusion.txt").exists()
        for side in "LR"
    )
    ribbon = None if available else ribbon_operator(valid, mid, pial)
    reference = read(MULTI / f"maps/{GLASSER}.json")["maps"]
    entries = []
    for spec in annotation_specs():
        key = spec["id"]
        directory = CACHE / "annotations" / spec["source"] / spec["desc"] / spec["space"]
        volume = spec["space"] == "MNI152"
        if volume:
            (path,) = directory.glob(f"*_res-{spec['res']}_feature.nii.gz")
            cortex, other = volume_values(path, ribbon, voxels, transforms)
            method = "RegFusion-linear" if available else "ribbon-linear-16"
        else:
            paths = sorted(directory.glob(f"*_den-{spec['den']}_hemi-*_feature.func.gii"))
            cortex = surface_values(paths, spec, transforms)
            other = np.full(STRUCTURES, np.nan)
            method = "native" if spec["den"] == "32k" else "ADAP_BARY_AREA"
        filename = f"scalar/{key}.bin.gz"
        files[filename], checks = scalar_pack(key, cortex, other, valid, glasser, reference[key])
        require(checks["hasSubcortex"] == volume, key)
        entry = {
            **{
                field: metadata[key][field]
                for field in (
                    "id",
                    "category",
                    "nameZh",
                    "nameEn",
                    "tracer",
                    "unit",
                    "scale",
                    "nativeSpace",
                    "citation",
                    "doi",
                )
            },
            "file": filename,
            "resolutionKind": "vertex",
            "projection": method,
            **checks,
        }
        if key.startswith("pet_"):
            entry["subgroup"] = next(
                group for group, members in PET_GROUPS.items() if key[4:] in members.split()
            )
            if key == "pet_sv2a":
                entry["subgroupZh"] = "突触囊泡密度"
        if key.startswith("micro_"):
            entry["category"] = "organization"
        if key == "org_neurosynth_pc1":
            entry["category"] = "cognition"
        if key.startswith("meg_"):
            entry["noteZh"] = "原始分辨率 fsLR 4k"
            entry["noteEn"] = "Native density fsLR 4k"
        entries.append(entry)
    require(len(entries) == 40, "Continuous map count")
    return entries


LICENSES = """Brain Maps / source and processing notes

HCP S1200 group average surfaces and Conte69 medial wall, Human Connectome Project,
WU-Minn Consortium (PIs David Van Essen and Kamil Ugurbil, 1U54MH091657),
funded by the 16 NIH Institutes and Centers supporting the NIH Blueprint for
Neuroscience Research and the McDonnell Center for Systems Neuroscience at
Washington University. Van Essen et al. (2013), doi:10.1016/j.neuroimage.2013.05.041.
Glasser et al. (2016), doi:10.1038/nature18933. Desikan et al. (2006),
doi:10.1016/j.neuroimage.2006.01.021. Conte69 aparc labels from ENIGMA Toolbox.
See ../atlases/glasser360/ and ../atlases/desikan-killiany/ for atlas sources.

Harvard-Oxford and FSL cerebellum adaptations: CC BY-SA 4.0.
See ../atlases/anatomical-mni152/LICENSE.txt for full attribution and terms.
Network sources: ../analysis/YEO-SOURCES.txt and ../analysis/NCT-SOURCES.txt,
with ../analysis/YEO-CBIG-LICENSE.txt and ../analysis/NCT-LICENSE.txt.
Network labels use 5-depth cortical ribbon sampling along HCP S1200 white-to-pial
normals (midthickness weighted for ties). Full-cortex network templates additionally
snap remaining zero-labeled ribbon boundary vertices to the nearest ipsilateral
labeled voxel within 6.5 mm; sparse ROI templates (Shirer 13) are never gap-filled.
Cortical display shapes use HCP S1200 pial_MSMAll, very_inflated_MSMAll and flat
32k_fs_LR surfaces. For each non-cortical structure, count every voxel in its own
atlas layer, including background. Assign the most frequent positive ID (lowest ID
on ties) at >= 50% total coverage.

NeuroMark 2.2, contributed by @angushushu in PR #7.
Iraji et al. (2023), Human Brain Mapping, doi:10.1002/hbm.26472.
Subdomain labels: Jensen et al. (2026), doi:10.1002/hbm.70695.
Only parcel-mean ICA z scores and metadata are included. Components overlap.
No voxelwise NeuroMark template is redistributed.

NeuroStore 2026-11: 17,977 studies from the frozen decoder index. Each study
counts once per 6 mm MNI sphere centered on an fsLR 32k midthickness vertex.
Positive signed Pearson z (no Yates correction) requires BH q < 0.05 across
59,412 cortical vertices per concept and two-sided Fisher p < 0.01.
The 43 subcortical and cerebellar structures retain anatomical-mni152 ROI
rankings with positive z and both within-ROI BH q values < 0.05.
The medial wall and unranked structure 209 are missing. Other excluded values
are zero. Positive z values are quantized relative to each concept's maximum.

Individual annotation and ENIGMA citations are in catalog.json. See
../multimodal/LICENSES.txt for neuromaps, PET, ENIGMA, AHBA and abagen terms.
The gene index and matrices remain in their original location.
ENIGMA combines cortical thickness and subcortical volume for display only.
These are distinct effects and may represent different study samples.

Volume projection: trilinear sampling at MNI152 voxel centers of each individual
non-cortical mask. Exact zero padding and nonfinite samples are excluded.
For ribbon-linear-16, use the binary support of the 2 mm cortical Glasser volume.
Scatter each sampled voxel to up to 16 ipsilateral valid vertices within 10 mm
using the midpoint between HCP midthickness and pial as the search coordinate.
Average available samples per vertex. Parcel IDs are not used to project values.
Spatial correlations compare decoded vertex means per native Glasser parcel to
the existing reference maps; the two estimates share input data and support.
They measure consistency, not independent registration accuracy.
"""


def build():
    files = {}
    valid, white, mid, pial = geometry(files)
    glasser, desikan = cortical_ids(valid)
    rows, voxels = structure_table()
    dk_ids = sorted(int(value) for value in np.unique(desikan) if value)
    files["lookup.bin.gz"] = pack(
        "BMAPL001",
        (VERTICES, STRUCTURES, 360, 68),
        glasser,
        desikan,
        quantize_xyz(mid, 0.25),
        np.array([row["id"] for row in rows], dtype="<u2"),
        np.array([row["dkId"] or 0 for row in rows], dtype="<u2"),
    )
    decoder = read(DECODER / "manifest.json")
    metadata = {row["id"]: row for row in read(MULTI / "reference-maps-catalog.json")["maps"]}
    entries = network_maps(files, decoder, valid, white, mid, pial, voxels)
    entries.extend([neuromark(files, rows), neurostore(files, rows, decoder, valid, mid)])
    with patch("neuromaps.datasets.atlases._fetch_files", cached_files):
        entries.extend(scalar_maps(files, metadata, valid, mid, pial, voxels, glasser))
    entries.append(gene_reference())
    entries.extend(clinical_maps(files, rows, metadata, dk_ids))
    require(len({entry["id"] for entry in entries}) == len(entries) == 60, "Entry count")
    catalog = {
        "schemaVersion": 1,
        "space": "fsLR 32k",
        "coordinateSpace": "MNI152",
        "shapes": ["pial", "inflated", "flat"],
        "vertexCount": VERTICES,
        "hemisphereVertexCount": HEMI,
        "validCount": int(valid.sum()),
        "geometry": "cortex-fslr32k.bin.gz",
        "lookup": "lookup.bin.gz",
        "structureCount": STRUCTURES,
        "structures": rows,
        "dkCorticalIds": dk_ids,
        "categories": [{"id": key, "nameZh": zh, "nameEn": en} for key, zh, en in CATEGORIES],
        "maps": entries,
        "binary": {
            "header": "8 ASCII bytes + 4 little-endian uint32 fields; left before right",
            "missingInt16": MISSING,
            "BMAPG002": "V,H,FL,FR + u32 FFL,FFR; i16 pial, very_inflated, flat [V,3] "
            "x0.05mm; u8 relief, validMask [V]; u16 local faces [FL+FR,3], flat faces [FFL+FFR,3]",
            "BMAPL001": "V,S,360,68; u16 Glasser, DK [V]; i16 mid [V,3] x0.25mm; "
            "u16 anatomical IDs, DK IDs [S]; 0=unmapped",
            "BMAPN001": "V,S,K,0; u8 labels [V+S], one pad byte; f32 coverage [S]; "
            "u32 votes [S,K+1] including background at 0",
            "BMAPS001": "V,S,flags,0; f32 min,max,p02,p98; i16 q [V+S]; "
            "min+(q+32767)*(max-min)/65534; flags 1=noncortical,2=right only",
            "BMAPM001": "105,360,S,14; i16 z [105,360+S] /1000; "
            "i16 [105,4] peak x,y,z and zero-based subdomain",
            "BMAPC002": "41,V,S,radius_mm; f32 row_max [41]; u16 code [41,V+S]; "
            "0=nonsignificant, 65535=missing, otherwise z=code*row_max/65534",
            "BMAPE001": "9,68,S,14; i16 d [9,68+S] /1000; CT then SV; order dkCorticalIds",
        },
    }
    files["catalog.json"] = serialize(catalog)
    files["LICENSES.txt"] = LICENSES.encode()
    files["manifest.json"] = serialize(
        {
            "budgetBytes": BUDGET,
            "files": {
                name: {"bytes": len(data), "sha256": digest(data)}
                for name, data in sorted(files.items())
            },
        }
    )
    return files


def verify(files):
    actual = {path.relative_to(OUT).as_posix() for path in OUT.rglob("*") if path.is_file()}
    require(actual == files.keys(), f"Unexpected or missing assets: {actual ^ files.keys()}")
    total = 0
    for name, expected in sorted(files.items()):
        data = (OUT / name).read_bytes()
        if name.endswith(".bin.gz"):
            header = HEADER.unpack_from(gzip.decompress(data))
            require(header == HEADER.unpack_from(gzip.decompress(expected)), f"Header: {name}")
        # Recomputing every file also protects the manifest itself and all mask values.
        require(digest(data) == digest(expected), f"SHA-256 mismatch: {name}")
        total += len(data)
        print(f"{name:42s} {len(data):9d}")
    require(total <= BUDGET, "Total byte budget exceeded")
    print(f"Verified {len(files)} files, {total} bytes, manifest {digest(files['manifest.json'])}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Rebuild in memory and compare")
    args = parser.parse_args()
    os.environ["NEUROMAPS_DATA"] = str(CACHE)
    os.environ["OMP_NUM_THREADS"] = "6"
    if not args.verify:
        OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as workspace:
        tempfile.tempdir = workspace
        files = build()
    if not args.verify:
        require(sum(map(len, files.values())) <= BUDGET, "Total byte budget exceeded")
        for name, data in files.items():
            path = OUT / name
            path.parent.mkdir(exist_ok=True)
            path.write_bytes(data)
    verify(files)


if __name__ == "__main__":
    main()
