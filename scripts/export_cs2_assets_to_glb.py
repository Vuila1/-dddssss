"""
Export ALL 18 real CS2-ZombieCore assets (12 weapons incl. real SMD+PBR Bazooka + 6 3P Zombie classes)
into clean, compact, properly-oriented binary .glb (glTF 2.0) files for Three.js WebGL!

Fixes verified by live visual audit:
- Zombies (chars_3p/*.json): Y is head-to-feet (+Y UP), Z is armspan, X is front (+X).
  Proper right-handed rotation (det=+1): (x, y, z) -> (-z, y, x) => upright, facing +Z camera!
- Weapons (weapons/*.json): Y is barrel length, Z is height, X is thickness.
  Proper right-handed rotation (det=+1): (x, y, z) -> (-y, z, -x) => crisp horizontal side-profile!
  (dual_balrog1 & zm_nukebomb keep (x, z, -y) since dual pistols span X.)
- dragon_cannon: drops stray floating v_cannon_pin submesh (Z=-28.1) so gun fills frame.
- balrog9: drops the two 109-tri bare human forearm cylinder components so only gauntlets render.
- bazooka: exported directly from v_bazooka.smd + v_bazooka_ammo_full.smd with ALL 11 real CS2 PBR
  textures from addon_content/nct/materials/weapons/bazooka/ (dark gunmetal steel + glowing NCT neon!).
"""
import io
import json
import struct
from pathlib import Path
import numpy as np
from PIL import Image

VIEWER_ROOT = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\tools\cs2_1p_viewer")
CACHE_ROOT = VIEWER_ROOT / "cache"
ADDON_CONTENT = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\addon_content\nct")
OUT_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\public\models")
OUT_DIR.mkdir(parents=True, exist_ok=True)

WEAPONS = [
    ("dragon_cannon", 2.6, 512, "side"),
    ("janus5", 2.6, 512, "side"),
    ("janus7", 2.6, 512, "side"),
    ("janus1", 2.1, 512, "side"),
    ("balrog_xi", 2.6, 512, "side"),
    ("dual_balrog1", 2.3, 512, "front"),
    ("ak47_paladin", 2.6, 512, "side"),
    ("m134_minigun", 2.7, 512, "side"),
    ("balrog9", 2.2, 512, "side"),
    ("ruyi_stick", 2.8, 512, "side"),
    ("zm_nukebomb", 1.75, 512, "front"),
]

ZOMBIES = [
    ("zm_boomer", 2.6, 512, "zombie_flip"),
    ("zm_china", 2.6, 512, "zombie_flip"),
    ("zm_banshee", 2.6, 512, "zombie_flip"),
    ("zm_stamper", 2.6, 512, "zombie"),
    ("zm_sting_finger", 2.6, 512, "zombie_flip"),
    ("zm_baltazar", 2.6, 512, "zombie_flip"),
]


def encode_image_path(fp: Path, max_dim: int = 512, is_normal: bool = False):
    if not fp or not fp.exists():
        return None, None
    img = Image.open(fp)
    if max(img.size) > max_dim:
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    has_alpha = img.mode in ("RGBA", "LA") and (img.getextrema()[-1][0] < 250)
    buf = io.BytesIO()
    if has_alpha:
        img = img.convert("RGBA")
        img.save(buf, format="PNG", optimize=True)
        return buf.getvalue(), "image/png"
    img = img.convert("RGB")
    img.save(buf, format="JPEG", quality=86 if is_normal else 84, optimize=True)
    return buf.getvalue(), "image/jpeg"


def pad4(b: bytes, fill: bytes = b"\x00") -> bytes:
    rem = len(b) % 4
    return b if rem == 0 else b + fill * (4 - rem)


def filter_balrog9_right_gauntlet(bones: list, sm: dict, p: np.ndarray, idx: np.ndarray) -> np.ndarray:
    """
    In bind pose, Balrog-9's Left & Right gauntlets overlap at (0,0,0) AND carry bare human forearms!
    Keep ONLY the complete Right Gauntlet (weapon_hand_r subtree excluding upper arm bone 20 & forearm tube)
    so the gauntlet renders 100% cleanly with zero self-clipping and zero bare human skin!
    """
    r_bones = {1}
    changed = True
    while changed:
        changed = False
        for i, b in enumerate(bones):
            if b.get("parent") in r_bones and i not in r_bones:
                r_bones.add(i)
                changed = True
    r_bones.discard(20)  # drop cs16_rbone_r_upperr (bare upper arm)

    sk_raw = sm.get("skinIndices", [])
    tris = idx.reshape(-1, 3)
    if len(sk_raw) == len(p) * 4:
        sk0 = np.asarray(sk_raw, dtype=np.int32).reshape(-1, 4)[:, 0]
        keep_mask = np.array([int(sk0[a]) in r_bones for a, b, c in tris], dtype=bool)
        tris = tris[keep_mask]

    # Also remove any disconnected bare forearm tube component (>10u long & <=130 tris)
    if len(tris) > 0:
        q = np.round(p * 20.0).astype(np.int64)
        _, inv = np.unique(q, axis=0, return_inverse=True)
        n = int(inv.max()) + 1
        parent = list(range(n))

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for a, b, c in tris:
            ra, rb, rc = find(int(inv[a])), find(int(inv[b])), find(int(inv[c]))
            parent[rb] = ra
            parent[rc] = ra

        comps = {}
        for ti, (a, b, c) in enumerate(tris):
            comps.setdefault(find(int(inv[a])), []).append(ti)

        keep_tris = []
        for t_list in comps.values():
            vs = p[tris[t_list].reshape(-1)]
            span = vs.max(0) - vs.min(0)
            if len(t_list) <= 130 and float(span[1]) > 10.0:
                continue
            keep_tris.extend(t_list)
        tris = tris[keep_tris]

    return tris.reshape(-1).astype(np.uint32)


def transform_coords(arr: np.ndarray, mode: str) -> np.ndarray:
    """Proper right-handed (det=+1) coordinate basis transforms."""
    out = np.empty_like(arr)
    if mode == "zombie":
        # chars_3p: +Y=UP (head), +Z=left/right armspan, +X=front -> (-z, y, x) [det = +1]
        out[:, 0] = -arr[:, 2]
        out[:, 1] = arr[:, 1]
        out[:, 2] = arr[:, 0]
    elif mode == "zombie_flip":
        # 180° around Y from zombie -> (+z, y, -x) [det = +1], upright facing +Z camera!
        out[:, 0] = arr[:, 2]
        out[:, 1] = arr[:, 1]
        out[:, 2] = -arr[:, 0]
    elif mode == "side":
        # weapons: +Y=barrel length, +Z=up, +X=width -> (-y, z, -x) [det = +1]
        out[:, 0] = -arr[:, 1]
        out[:, 1] = arr[:, 2]
        out[:, 2] = -arr[:, 0]
    elif mode == "bazooka_smd":
        # v_bazooka.smd rotated 180° around Y so the glowing green NCT logo faces +Z camera directly!
        # (x, z, -y) -> (-x, z, +y) [det = +1]
        out[:, 0] = -arr[:, 0]
        out[:, 1] = arr[:, 2]
        out[:, 2] = arr[:, 1]
    else:  # "front" (dual_balrog1, zm_nukebomb)
        out[:, 0] = arr[:, 0]
        out[:, 1] = arr[:, 2]
        out[:, 2] = -arr[:, 1]
    return out


def write_glb(out_glb: Path, model_name: str, submeshes: list, target_size: float = 2.6, max_tex: int = 512):
    """
    submeshes: list of dicts with keys:
      p (N,3), n (N,3), uv (N,2), idx (M,), mat_spec (dict)
    """
    all_pos = [s["p"] for s in submeshes]
    stacked = np.vstack(all_pos)
    bmin = stacked.min(axis=0)
    bmax = stacked.max(axis=0)
    center = (bmin + bmax) * 0.5
    size = bmax - bmin
    max_dim = float(max(size[0], size[1], size[2], 1e-4))
    scale = target_size / max_dim

    bin_chunks = bytearray()
    buffer_views = []
    accessors = []
    images = []
    textures = []
    materials = []
    primitives = []
    tex_cache = {}

    def add_bv(raw_bytes: bytes, target=None) -> int:
        while len(bin_chunks) % 4 != 0:
            bin_chunks.append(0)
        offset = len(bin_chunks)
        bin_chunks.extend(raw_bytes)
        bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(raw_bytes)}
        if target is not None:
            bv["target"] = target
        idx_bv = len(buffer_views)
        buffer_views.append(bv)
        return idx_bv

    def get_tex(fp: Path | None, is_normal: bool = False):
        if fp is None:
            return None
        key = (str(fp), is_normal)
        if key in tex_cache:
            return tex_cache[key]
        img_bytes, mime = encode_image_path(fp, max_dim=max_tex, is_normal=is_normal)
        if not img_bytes:
            tex_cache[key] = None
            return None
        bv_idx = add_bv(img_bytes)
        img_idx = len(images)
        images.append({"bufferView": bv_idx, "mimeType": mime})
        tex_idx = len(textures)
        textures.append({"source": img_idx, "sampler": 0})
        tex_cache[key] = tex_idx
        return tex_idx

    for s in submeshes:
        p_norm = ((s["p"] - center) * scale).astype(np.float32)
        n_norm = s["n"].astype(np.float32)
        uv = s["uv"].astype(np.float32)
        idx = s["idx"]

        bv_p = add_bv(p_norm.tobytes(), target=34962)
        acc_p = len(accessors)
        accessors.append({
            "bufferView": bv_p,
            "componentType": 5126,
            "count": len(p_norm),
            "type": "VEC3",
            "min": p_norm.min(axis=0).tolist(),
            "max": p_norm.max(axis=0).tolist(),
        })

        bv_n = add_bv(n_norm.tobytes(), target=34962)
        acc_n = len(accessors)
        accessors.append({"bufferView": bv_n, "componentType": 5126, "count": len(n_norm), "type": "VEC3"})

        bv_uv = add_bv(uv.tobytes(), target=34962)
        acc_uv = len(accessors)
        accessors.append({"bufferView": bv_uv, "componentType": 5126, "count": len(uv), "type": "VEC2"})

        if len(p_norm) < 65535:
            idx_arr = idx.astype(np.uint16)
            comp_type = 5123
        else:
            idx_arr = idx.astype(np.uint32)
            comp_type = 5125
        bv_i = add_bv(idx_arr.tobytes(), target=34963)
        acc_i = len(accessors)
        accessors.append({"bufferView": bv_i, "componentType": comp_type, "count": len(idx_arr), "type": "SCALAR"})

        ms = s["mat_spec"]
        col_tex = get_tex(ms.get("color_fp"), is_normal=False)
        nrm_tex = get_tex(ms.get("normal_fp"), is_normal=True)
        emi_tex = get_tex(ms.get("emissive_fp"), is_normal=False)

        pbr = {
            "metallicFactor": float(ms.get("metalness", 0.35)),
            "roughnessFactor": float(ms.get("roughness", 0.45)),
        }
        if col_tex is not None:
            pbr["baseColorTexture"] = {"index": col_tex}
            if "baseColorFactor" in ms:
                pbr["baseColorFactor"] = ms["baseColorFactor"]
        else:
            pbr["baseColorFactor"] = ms.get("baseColorFactor", [0.75, 0.78, 0.82, 1.0])

        mat_def = {
            "name": ms.get("name", f"mat_{len(materials)}"),
            "pbrMetallicRoughness": pbr,
            "doubleSided": bool(ms.get("doubleSided", True)),
        }
        if ms.get("alphaMode"):
            mat_def["alphaMode"] = ms["alphaMode"]
            if ms["alphaMode"] == "MASK":
                mat_def["alphaCutoff"] = 0.4
        if nrm_tex is not None:
            mat_def["normalTexture"] = {"index": nrm_tex, "scale": 0.85}
        if emi_tex is not None:
            mat_def["emissiveTexture"] = {"index": emi_tex}
            mat_def["emissiveFactor"] = ms.get("emissiveFactor", [1.0, 1.0, 1.0])
        elif "emissiveFactor" in ms:
            mat_def["emissiveFactor"] = ms["emissiveFactor"]

        mat_idx = len(materials)
        materials.append(mat_def)
        primitives.append({
            "attributes": {"POSITION": acc_p, "NORMAL": acc_n, "TEXCOORD_0": acc_uv},
            "indices": acc_i,
            "material": mat_idx,
        })

    bin_bytes = pad4(bytes(bin_chunks), b"\x00")
    gltf = {
        "asset": {"version": "2.0", "generator": "NTC-CS2-WebGLB-Exporter-v2"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": model_name, "mesh": 0}],
        "meshes": [{"name": model_name, "primitives": primitives}],
        "materials": materials,
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_bytes)}],
    }
    if images:
        gltf["images"] = images
    if textures:
        gltf["textures"] = textures

    json_bytes = pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)

    with open(out_glb, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)

    print(f"[OK] {out_glb.name:22s} | {out_glb.stat().st_size / 1024:7.1f} KB | subs={len(primitives)}")


def convert_json_to_glb(src_json: Path, out_glb: Path, target_size: float, max_tex: int, mode: str):
    data = json.loads(src_json.read_text(encoding="utf-8"))
    meshes_in = data.get("meshes", [])
    name_stem = src_json.stem
    is_zombie = mode.startswith("zombie")
    bones = data.get("bones", [])
    submeshes = []

    for sm in meshes_in:
        sm_name = sm.get("name", "")
        mat_in = sm.get("material", {}) or {}
        col_rel = mat_in.get("color", "")

        # Drop stray floating pin/shell under dragon_cannon!
        if name_stem == "dragon_cannon" and ("pin" in col_rel.lower() or sm_name.endswith("_dc1")):
            print("  [dragon_cannon] skipped stray floating pin submesh")
            continue

        raw_p = np.asarray(sm.get("positions", []), dtype=np.float32)
        if raw_p.size < 9:
            continue
        p = raw_p.reshape(-1, 3)

        raw_n = np.asarray(sm.get("normals", []), dtype=np.float32)
        if raw_n.size == raw_p.size:
            n = raw_n.reshape(-1, 3)
        else:
            n = np.tile(np.array([[0.0, 0.0, 1.0]], dtype=np.float32), (len(p), 1))

        raw_uv = np.asarray(sm.get("uvs", []), dtype=np.float32)
        uv = raw_uv.reshape(-1, 2).copy() if raw_uv.size == len(p) * 2 else np.zeros((len(p), 2), dtype=np.float32)

        idx = np.asarray(sm.get("indices", []), dtype=np.uint32)
        if idx.size < 3:
            continue

        # Strip out-of-range triangles
        if not np.all(idx < len(p)):
            tri = idx.reshape(-1, 3)
            tri = tri[np.all(tri < len(p), axis=1)]
            idx = tri.reshape(-1)
            if idx.size < 3:
                continue

        # Keep ONLY clean Right Gauntlet (zero overlapping L/R clipping, zero human forearms!)
        if name_stem == "balrog9":
            idx = filter_balrog9_right_gauntlet(bones, sm, p, idx)
            if idx.size < 3:
                continue

        # Compact vertex buffer to only referenced vertices
        uniq, inv = np.unique(idx, return_inverse=True)
        p_c = transform_coords(p[uniq], mode)
        n_c = transform_coords(n[uniq], mode)
        nl = np.linalg.norm(n_c, axis=1, keepdims=True)
        n_c /= np.where(nl < 1e-6, 1.0, nl)
        uv_c = uv[uniq]
        idx_c = inv.astype(np.uint32)

        col_fp = (VIEWER_ROOT / col_rel) if col_rel else None
        nrm_fp = (VIEWER_ROOT / mat_in["normal"]) if mat_in.get("normal") else None
        emi_fp = (VIEWER_ROOT / mat_in["selfillum"]) if mat_in.get("selfillum") else None

        submeshes.append({
            "p": p_c,
            "n": n_c,
            "uv": uv_c,
            "idx": idx_c,
            "mat_spec": {
                "name": sm_name or f"mat_{len(submeshes)}",
                "color_fp": col_fp,
                "normal_fp": nrm_fp,
                "emissive_fp": emi_fp,
                "metalness": float(mat_in.get("metalness", 0.35 if not is_zombie else 0.06)),
                "roughness": float(mat_in.get("roughness", 0.42 if not is_zombie else 0.72)),
                "doubleSided": True,
            },
        })

    if submeshes:
        write_glb(out_glb, name_stem, submeshes, target_size=target_size, max_tex=max_tex)


def export_real_bazooka_glb(out_glb: Path):
    """Build bazooka.glb directly from real CS2 v_bazooka.smd + v_bazooka_ammo_full.smd + ALL 11 real PBR textures!"""
    smd_dir = ADDON_CONTENT / "models" / "weapons" / "bazooka"
    mat_dir = ADDON_CONTENT / "materials" / "weapons" / "bazooka"

    # Build a crisp RGBA PNG for nct_logo by combining color + alpha!
    logo_rgba = mat_dir / "_nct_logo_rgba_web.png"
    if (mat_dir / "nct_logo_color.png").exists() and (mat_dir / "nct_logo_alpha.png").exists():
        c = Image.open(mat_dir / "nct_logo_color.png").convert("RGB")
        a = Image.open(mat_dir / "nct_logo_alpha.png").convert("L").resize(c.size)
        c.putalpha(a)
        c.save(logo_rgba)

    mat_presets = {
        "bazooka_gunmetal": {
            "color_fp": mat_dir / "bazooka_gunmetal_color.png",
            "normal_fp": mat_dir / "bazooka_gunmetal_normal.png",
            "metalness": 0.78, "roughness": 0.36,
        },
        "bazooka_steel": {
            "color_fp": mat_dir / "bazooka_steel_color.png",
            "normal_fp": mat_dir / "bazooka_steel_normal.png",
            "metalness": 0.85, "roughness": 0.30,
        },
        "bazooka_boxmag": {
            "color_fp": mat_dir / "bazooka_boxmag_color.png",
            "normal_fp": mat_dir / "bazooka_boxmag_normal.png",
            "metalness": 0.65, "roughness": 0.42,
        },
        "bazooka_rubber": {
            "color_fp": mat_dir / "bazooka_rubber_color.png",
            "normal_fp": mat_dir / "bazooka_rubber_normal.png",
            "metalness": 0.08, "roughness": 0.78,
        },
        "bazooka_trim": {
            "color_fp": mat_dir / "bazooka_trim_color.png",
            "normal_fp": mat_dir / "bazooka_trim_normal.png",
            "metalness": 0.82, "roughness": 0.32,
        },
        "bazooka_nct_logo": {
            "color_fp": logo_rgba if logo_rgba.exists() else mat_dir / "nct_logo_color.png",
            "emissive_fp": mat_dir / "nct_logo_selfillum.png",
            "emissiveFactor": [0.45, 1.0, 0.52],
            "alphaMode": "MASK",
            "metalness": 0.1, "roughness": 0.35,
        },
        "bazooka_ammo_brass": {
            "baseColorFactor": [0.82, 0.64, 0.24, 1.0],
            "metalness": 0.90, "roughness": 0.24,
        },
        "bazooka_ammo_tip": {
            "baseColorFactor": [0.76, 0.14, 0.12, 1.0],
            "metalness": 0.45, "roughness": 0.32,
        },
        "bazooka_lens": {
            "baseColorFactor": [0.06, 0.26, 0.62, 1.0],
            "emissiveFactor": [0.04, 0.18, 0.45],
            "metalness": 0.92, "roughness": 0.08,
        },
        "bazooka_bore": {
            "baseColorFactor": [0.04, 0.045, 0.05, 1.0],
            "metalness": 0.6, "roughness": 0.65,
        },
        "bazooka_redbtn": {
            "baseColorFactor": [0.85, 0.12, 0.10, 1.0],
            "emissiveFactor": [0.35, 0.04, 0.03],
            "metalness": 0.25, "roughness": 0.35,
        },
    }

    by_mat = {}
    for smd_name in ("v_bazooka.smd", "v_bazooka_ammo_full.smd"):
        fp = smd_dir / smd_name
        if not fp.exists():
            continue
        lines = fp.read_text(encoding="utf-8", errors="ignore").splitlines()
        in_tris = False
        i = 0
        while i < len(lines):
            ln = lines[i].strip()
            if ln == "triangles":
                in_tris = True
                i += 1
                continue
            if ln == "end":
                in_tris = False
                i += 1
                continue
            if in_tris and ln:
                mat_key = Path(ln).stem.lower()
                if i + 3 < len(lines):
                    verts_tri = []
                    for k in range(1, 4):
                        parts = lines[i + k].split()
                        if len(parts) >= 9:
                            px, py, pz = float(parts[1]), float(parts[2]), float(parts[3])
                            nx, ny, nz = float(parts[4]), float(parts[5]), float(parts[6])
                            u, v = float(parts[7]), 1.0 - float(parts[8])  # SMD V-up -> glTF V-down!
                            verts_tri.append(((px, py, pz), (nx, ny, nz), (u, v)))
                    if len(verts_tri) == 3:
                        by_mat.setdefault(mat_key, []).extend(verts_tri)
                i += 4
            else:
                i += 1

    submeshes = []
    for mat_key, vlist in by_mat.items():
        p = transform_coords(np.asarray([v[0] for v in vlist], dtype=np.float32), "bazooka_smd")
        n = transform_coords(np.asarray([v[1] for v in vlist], dtype=np.float32), "bazooka_smd")
        nl = np.linalg.norm(n, axis=1, keepdims=True)
        n /= np.where(nl < 1e-6, 1.0, nl)
        uv = np.asarray([v[2] for v in vlist], dtype=np.float32)
        idx = np.arange(len(vlist), dtype=np.uint32)

        spec = dict(mat_presets.get(mat_key, {"baseColorFactor": [0.16, 0.18, 0.20, 1.0], "metalness": 0.72, "roughness": 0.38}))
        spec["name"] = mat_key
        spec["doubleSided"] = True
        submeshes.append({"p": p, "n": n, "uv": uv, "idx": idx, "mat_spec": spec})

    if submeshes:
        write_glb(out_glb, "bazooka", submeshes, target_size=2.7, max_tex=512)
    if logo_rgba.exists():
        logo_rgba.unlink(missing_ok=True)


def main():
    export_real_bazooka_glb(OUT_DIR / "bazooka.glb")
    for name, sz, mt, mode in WEAPONS:
        src = CACHE_ROOT / "weapons" / f"{name}.json"
        if src.exists():
            convert_json_to_glb(src, OUT_DIR / f"{name}.glb", target_size=sz, max_tex=mt, mode=mode)
    for name, sz, mt, zmode in ZOMBIES:
        src = CACHE_ROOT / "chars_3p" / f"{name}.json"
        if src.exists():
            convert_json_to_glb(src, OUT_DIR / f"{name}.glb", target_size=sz, max_tex=mt, mode=zmode)


if __name__ == "__main__":
    main()
