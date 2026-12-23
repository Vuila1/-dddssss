"""
Export ALL 18 real CS2-ZombieCore assets (12 weapons incl. real SMD+PBR Bazooka + 6 3P Zombie classes)
into AAA-quality glTF 2.0 binary .glb files with FULL Source 2 PBR maps:
  - BaseColor (sRGB, 768px weapons/zombies, 1024px Hero Bazooka)
  - Normal Map (tangent-space, scale 1.15)
  - Packed ORM Texture (R = Ambient Occlusion, G = Roughness, B = Metalness) directly from
    real CS2 addon_content/nct/materials/*_{ao,rough,metal}.png!
  - Emissive / Self-Illum Map (sRGB)
  - Accurate Alpha Mode (MASK / BLEND)
"""
import io
import json
import re
import struct
from pathlib import Path
import numpy as np
from PIL import Image

VIEWER_ROOT = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\tools\cs2_1p_viewer")
CACHE_ROOT = VIEWER_ROOT / "cache"
ADDON_CONTENT = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\addon_content\nct")
ADDON_MAT_DIR = ADDON_CONTENT / "materials"
OUT_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\public\models")
OUT_DIR.mkdir(parents=True, exist_ok=True)

# Index all real CS2 PBR source PNGs once (490+ textures) for instant lookup of _ao/_rough/_metal!
ADDON_PNG_INDEX: dict[str, Path] = {}
for _p in ADDON_MAT_DIR.rglob("*.png"):
    ADDON_PNG_INDEX[_p.stem.lower()] = _p

WEAPONS = [
    ("dragon_cannon", 2.6, 768, "side"),
    ("janus5", 2.6, 768, "side"),
    ("janus7", 2.6, 768, "side"),
    ("janus1", 2.1, 768, "side"),
    ("balrog_xi", 2.6, 768, "side"),
    ("dual_balrog1", 2.3, 768, "front"),
    ("ak47_paladin", 2.6, 768, "side"),
    ("m134_minigun", 2.7, 768, "side"),
    ("balrog9", 2.2, 768, "side"),
    ("ruyi_stick", 2.8, 768, "side"),
    ("zm_nukebomb", 1.75, 768, "front"),
]

ZOMBIES = [
    ("zm_boomer", 2.6, 768, "zombie_flip"),
    ("zm_china", 2.6, 768, "zombie_flip"),
    ("zm_banshee", 2.6, 768, "zombie_flip"),
    ("zm_stamper", 2.6, 768, "zombie_flip"),
    ("zm_sting_finger", 2.6, 768, "zombie_flip"),
    ("zm_baltazar", 2.6, 768, "zombie_flip"),
]


def encode_pil_image(img: Image.Image, max_dim: int = 768, quality: int = 90, force_rgb: bool = False):
    if max(img.size) > max_dim:
        img = img.copy()
        img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    has_alpha = (not force_rgb) and img.mode in ("RGBA", "LA") and (img.getextrema()[-1][0] < 250)
    buf = io.BytesIO()
    if has_alpha:
        img = img.convert("RGBA")
        img.save(buf, format="PNG", optimize=True)
        return buf.getvalue(), "image/png"
    img = img.convert("RGB")
    img.save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue(), "image/jpeg"


def encode_image_path(fp: Path, max_dim: int = 768, is_normal: bool = False):
    if not fp or not fp.exists():
        return None, None
    img = Image.open(fp)
    return encode_pil_image(img, max_dim=max_dim, quality=92 if is_normal else 89, force_rgb=is_normal)


def build_orm_bytes(
    ao_fp: Path | None,
    rough_fp: Path | None,
    metal_fp: Path | None,
    default_rough: float = 0.45,
    default_metal: float = 0.35,
    max_dim: int = 768,
):
    """
    Pack real CS2 AO, Roughness, and Metalness maps into a single glTF 2.0 ORM image:
      R = Ambient Occlusion (occlusionTexture)
      G = Roughness (metallicRoughnessTexture)
      B = Metalness (metallicRoughnessTexture)
    Returns (bytes, mime, has_ao) or (None, None, False) if no map exists.
    """
    existing = [p for p in (rough_fp, metal_fp, ao_fp) if p and p.exists()]
    if not existing:
        return None, None, False

    # Choose highest resolution among present maps (clamped to max_dim)
    ref_w, ref_h = 256, 256
    for p in existing:
        with Image.open(p) as im:
            w, h = im.size
            if w * h > ref_w * ref_h:
                ref_w, ref_h = w, h
    scale = min(1.0, max_dim / max(ref_w, ref_h, 1))
    tw = max(4, int(round(ref_w * scale)))
    th = max(4, int(round(ref_h * scale)))

    def load_chan(fp: Path | None, default_val: float) -> Image.Image:
        if fp and fp.exists():
            im = Image.open(fp).convert("L")
            if im.size != (tw, th):
                im = im.resize((tw, th), Image.Resampling.LANCZOS)
            return im
        return Image.new("L", (tw, th), int(round(max(0.0, min(1.0, default_val)) * 255)))

    ch_r = load_chan(ao_fp, 1.0)
    ch_g = load_chan(rough_fp, default_rough)
    ch_b = load_chan(metal_fp, default_metal)

    # Slight roughness calibration so CS2 metallic surfaces gleam crisply under WebGL IBL
    g_arr = np.asarray(ch_g, dtype=np.float32)
    b_arr = np.asarray(ch_b, dtype=np.float32)
    # Keep specular detail rich while preventing flat muddy >0.92 matte washout on guns
    g_arr = np.clip(g_arr * 0.90, 28.0, 238.0).astype(np.uint8)
    ch_g = Image.fromarray(g_arr, mode="L")
    ch_b = Image.fromarray(b_arr.astype(np.uint8), mode="L")

    orm_img = Image.merge("RGB", (ch_r, ch_g, ch_b))
    raw_bytes, mime = encode_pil_image(orm_img, max_dim=max_dim, quality=92, force_rgb=True)
    has_ao = bool(ao_fp and ao_fp.exists())
    return raw_bytes, mime, has_ao


def find_pbr_companion_maps(color_rel: str):
    """Match a viewer cache color texture back to its real CS2 addon_content _ao/_rough/_metal PNGs."""
    if not color_rel:
        return None, None, None
    fn = Path(color_rel).stem.lower()
    base = re.sub(r"_color_.*$", "", fn)

    def pick(suffixes):
        for suf in suffixes:
            p = ADDON_PNG_INDEX.get(base + suf)
            if p and p.exists():
                return p
        return None

    ao_fp = pick(("_ao", "_occlusion"))
    rough_fp = pick(("_rough", "_roughness"))
    metal_fp = pick(("_metal", "_metalness"))
    return ao_fp, rough_fp, metal_fp


def pad4(b: bytes, fill: bytes = b"\x00") -> bytes:
    rem = len(b) % 4
    return b if rem == 0 else b + fill * (4 - rem)


def filter_balrog9_right_gauntlet(bones: list, sm: dict, p: np.ndarray, idx: np.ndarray) -> np.ndarray:
    """Keep ONLY clean Right Gauntlet (weapon_hand_r subtree minus bare human upper arm & forearm tubes)."""
    r_bones = {1}
    changed = True
    while changed:
        changed = False
        for i, b in enumerate(bones):
            if b.get("parent") in r_bones and i not in r_bones:
                r_bones.add(i)
                changed = True
    r_bones.discard(20)

    sk_raw = sm.get("skinIndices", [])
    tris = idx.reshape(-1, 3)
    if len(sk_raw) == len(p) * 4:
        sk0 = np.asarray(sk_raw, dtype=np.int32).reshape(-1, 4)[:, 0]
        keep_mask = np.array([int(sk0[a]) in r_bones for a, b, c in tris], dtype=bool)
        tris = tris[keep_mask]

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


def _quat_to_mat3(q) -> np.ndarray:
    x, y, z, w = float(q[0]), float(q[1]), float(q[2]), float(q[3])
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w),     2 * (x * z + y * w)],
        [2 * (x * y + z * w),     1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w),     2 * (y * z + x * w),     1 - 2 * (x * x + y * y)],
    ], dtype=np.float64)


def _rot_xyz_world(rx_deg: float = 0.0, ry_deg: float = 0.0, rz_deg: float = 0.0) -> np.ndarray:
    rx, ry, rz = np.deg2rad([rx_deg, ry_deg, rz_deg])
    cx, sx = float(np.cos(rx)), float(np.sin(rx))
    cy, sy = float(np.cos(ry)), float(np.sin(ry))
    cz, sz = float(np.cos(rz)), float(np.sin(rz))
    Rx = np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]], dtype=np.float64)
    Ry = np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], dtype=np.float64)
    Rz = np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]], dtype=np.float64)
    return Ry @ Rx @ Rz


# Collision-free in-game combat stances calibrated against exact Valve CS2 bind pose (arm_upper at 39.9° from -Y!):
# Tuple per bone: (drop_X_deg, yaw_Y_deg, fwd_Z_deg)
#   drop_X_deg: rotates arm DOWN around X (small 8-15° for A-pose meshes so arms stay cleanly OUTSIDE ribs/belly/dress!)
#   yaw_Y_deg : swings horizontal arm around Y toward front (used for T-pose China Zombie Jiangshi pose!)
#   fwd_Z_deg : swings hanging arm / elbow / leg STRAIGHT FORWARD along facing axis (at shoulder width — ZERO chest clipping!)
ZOMBIE_POSES = {
    "zm_boomer": {
        # Wide heavy butcher stance: arms stay clearly OUTSIDE wide belly, forearms angled forward holding cleaver!
        "spine_1": (0, 0, 5), "spine_2": (0, 0, 6), "head_0": (0, 0, -6),
        "arm_upper_l": (8, 0, 18), "arm_lower_l": (0, 0, 32),
        "arm_upper_r": (10, 0, 26), "arm_lower_r": (0, 0, 38),
        "leg_upper_l": (0, 0, 6), "leg_lower_l": (0, 0, -8),
        "leg_upper_r": (0, 0, -5), "leg_lower_r": (0, 0, -6),
    },
    "zm_china": {
        # Classic iconic Jiangshi pose: horizontal T-pose arms swung cleanly forward at shoulder width (ZERO chest crossing!)
        "spine_1": (0, 0, 5), "spine_2": (0, 0, 6), "head_0": (0, 0, -6),
        "arm_upper_l": (14, 68, 0), "arm_lower_l": (10, 4, 0),
        "arm_upper_r": (14, 68, 0), "arm_lower_r": (10, 4, 0),
        "leg_upper_l": (0, 0, 8), "leg_lower_l": (0, 0, -10),
        "leg_upper_r": (0, 0, -5), "leg_lower_r": (0, 0, -8),
    },
    "zm_banshee": {
        # Eerie witch pose: arms stay outside dark gown, forearms lifted slightly forward like summoning bats!
        "spine_1": (0, 0, 4), "spine_2": (0, 0, 5), "head_0": (0, 0, -5),
        "arm_upper_l": (6, 0, 20), "arm_lower_l": (0, 0, 42),
        "arm_upper_r": (6, 0, 28), "arm_lower_r": (0, 0, 48),
    },
    "zm_stamper": {
        # Front is -X (toes at X=-6.8, coffin strapped on BACK at X=+11 weighted to spine_3!).
        # Keep spine strictly upright (0 deg) so coffin stays cleanly BEHIND legs with zero clipping,
        # lower arms comfortably outside torso (32 deg) and bend forearms forward (48 deg) into combat stance!
        "arm_upper_l": (32, 0, 22), "arm_lower_l": (0, 0, 48),
        "arm_upper_r": (32, 0, 22), "arm_lower_r": (0, 0, 48),
        "leg_upper_l": (0, 0, 5), "leg_lower_l": (0, 0, -6),
    },
    "zm_sting_finger": {
        # Agile predator stance: left arm poised outside hip, right arm raised forward ready to whip-claw!
        "spine_1": (0, 0, 6), "spine_2": (0, 0, 7), "head_0": (0, 0, -7),
        "arm_upper_l": (12, 0, 18), "arm_lower_l": (0, 0, 34),
        "arm_upper_r": (4, 0, 46), "arm_lower_r": (0, 0, 32),
        "leg_upper_l": (0, 0, 10), "leg_lower_l": (0, 0, -12),
        "leg_upper_r": (0, 0, -6), "leg_lower_r": (0, 0, -8),
    },
    "zm_baltazar": {
        # Broad armored cyber-brawler stance: arms kept OUTSIDE chest armor, forearms raised forward in boxer guard!
        "spine_1": (0, 0, 5), "spine_2": (0, 0, 6), "head_0": (0, 0, -6),
        "arm_upper_l": (8, 0, 24), "arm_lower_l": (0, 0, 46),
        "arm_upper_r": (8, 0, 24), "arm_lower_r": (0, 0, 46),
        "leg_upper_l": (0, 0, 8), "leg_lower_l": (0, 0, -10),
        "leg_upper_r": (0, 0, -6), "leg_lower_r": (0, 0, -8),
    },
}


def apply_zombie_combat_pose(name_stem: str, mode: str, bones: list, sm: dict, p: np.ndarray, n: np.ndarray):
    """Apply smooth Linear Blend Skinning (LBS) to pose CS2 zombies cleanly with ZERO torso/arm clipping!"""
    pose = ZOMBIE_POSES.get(name_stem)
    if not pose or not bones:
        return p, n
    sk_idx_raw = sm.get("skinIndices", [])
    sk_wt_raw = sm.get("skinWeights", [])
    if len(sk_idx_raw) != len(p) * 4 or len(sk_wt_raw) != len(p) * 4:
        return p, n

    front_sign = -1.0 if mode == "zombie_flip" else 1.0  # -X is front for zombie_flip, +X for zombie

    nb = len(bones)
    bind_local = [np.eye(4, dtype=np.float64) for _ in range(nb)]
    bind_world = [np.eye(4, dtype=np.float64) for _ in range(nb)]
    for i, b in enumerate(bones):
        m = np.eye(4, dtype=np.float64)
        m[:3, :3] = _quat_to_mat3(b["quat"])
        m[:3, 3] = b["pos"]
        bind_local[i] = m
        par = b.get("parent", -1)
        bind_world[i] = bind_world[par] @ m if par >= 0 else m

    posed_world = [np.eye(4, dtype=np.float64) for _ in range(nb)]
    for i, b in enumerate(bones):
        par = b.get("parent", -1)
        base_m = posed_world[par] @ bind_local[i] if par >= 0 else bind_local[i].copy()
        bname = b.get("name", "")
        if bname in pose:
            drop_x, yaw_y, fwd_z = pose[bname]
            is_right = bname.endswith("_r")
            rx = -drop_x if is_right else drop_x
            ry = (-yaw_y if is_right else yaw_y) * front_sign
            # For limbs pointing DOWN (-Y: arms & legs), Rz(+front_sign * deg) swings them FORWARD!
            # For spine/head pointing UP (+Y), Rz(-front_sign * deg) leans them FORWARD!
            is_down_limb = bname.startswith("arm_") or bname.startswith("leg_")
            rz = (fwd_z if is_down_limb else -fwd_z) * front_sign
            R_world = _rot_xyz_world(rx, ry, rz)
            piv = base_m[:3, 3].copy()
            base_m[:3, :3] = R_world @ base_m[:3, :3]
            base_m[:3, 3] = piv
        posed_world[i] = base_m

    # 3. Skinning matrices: S[i] = posed_world[i] @ inv(bind_world[i])
    skin_mats = np.empty((nb, 4, 4), dtype=np.float64)
    for i in range(nb):
        skin_mats[i] = posed_world[i] @ np.linalg.inv(bind_world[i])

    # 4. Vectorized 4-bone Linear Blend Skinning on positions & normals
    si = np.asarray(sk_idx_raw, dtype=np.int32).reshape(-1, 4)
    sw = np.asarray(sk_wt_raw, dtype=np.float64).reshape(-1, 4)
    sw_sum = sw.sum(axis=1, keepdims=True)
    sw = np.where(sw_sum > 1e-6, sw / np.where(sw_sum > 1e-6, sw_sum, 1.0), np.array([[1, 0, 0, 0]]))

    p_out = np.zeros_like(p, dtype=np.float64)
    n_out = np.zeros_like(n, dtype=np.float64)
    p64 = p.astype(np.float64)
    n64 = n.astype(np.float64)
    for k in range(4):
        idx_k = np.clip(si[:, k], 0, nb - 1)
        w_k = sw[:, k:k + 1]
        M_k = skin_mats[idx_k]  # (N, 4, 4)
        p_out += w_k * (np.einsum("nij,nj->ni", M_k[:, :3, :3], p64) + M_k[:, :3, 3])
        n_out += w_k * np.einsum("nij,nj->ni", M_k[:, :3, :3], n64)

    nl = np.linalg.norm(n_out, axis=1, keepdims=True)
    n_out /= np.where(nl < 1e-6, 1.0, nl)
    return p_out.astype(np.float32), n_out.astype(np.float32)


def transform_coords(arr: np.ndarray, mode: str) -> np.ndarray:
    """Proper right-handed (det=+1) coordinate basis transforms."""
    out = np.empty_like(arr)
    if mode == "zombie":
        out[:, 0] = -arr[:, 2]
        out[:, 1] = arr[:, 1]
        out[:, 2] = arr[:, 0]
    elif mode == "zombie_flip":
        out[:, 0] = arr[:, 2]
        out[:, 1] = arr[:, 1]
        out[:, 2] = -arr[:, 0]
    elif mode == "side":
        out[:, 0] = -arr[:, 1]
        out[:, 1] = arr[:, 2]
        out[:, 2] = -arr[:, 0]
    elif mode == "bazooka_smd":
        out[:, 0] = -arr[:, 0]
        out[:, 1] = arr[:, 2]
        out[:, 2] = arr[:, 1]
    else:  # "front"
        out[:, 0] = arr[:, 0]
        out[:, 1] = arr[:, 2]
        out[:, 2] = -arr[:, 1]
    return out


def write_glb(out_glb: Path, model_name: str, submeshes: list, target_size: float = 2.6, max_tex: int = 768):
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
    orm_cache = {}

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

    def add_image_bytes(img_bytes: bytes, mime: str) -> int:
        bv_idx = add_bv(img_bytes)
        img_idx = len(images)
        images.append({"bufferView": bv_idx, "mimeType": mime})
        tex_idx = len(textures)
        textures.append({"source": img_idx, "sampler": 0})
        return tex_idx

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
        tex_idx = add_image_bytes(img_bytes, mime)
        tex_cache[key] = tex_idx
        return tex_idx

    def get_orm_tex(ao_fp, rough_fp, metal_fp, def_r, def_m):
        key = (str(ao_fp), str(rough_fp), str(metal_fp))
        if key in orm_cache:
            return orm_cache[key]
        raw_bytes, mime, has_ao = build_orm_bytes(
            ao_fp, rough_fp, metal_fp, default_rough=def_r, default_metal=def_m, max_dim=max_tex
        )
        if not raw_bytes:
            orm_cache[key] = (None, False)
            return None, False
        tex_idx = add_image_bytes(raw_bytes, mime)
        orm_cache[key] = (tex_idx, has_ao)
        return tex_idx, has_ao

    orm_count = 0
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
        orm_tex, has_ao = get_orm_tex(
            ms.get("ao_fp"),
            ms.get("rough_fp"),
            ms.get("metal_fp"),
            float(ms.get("roughness", 0.45)),
            float(ms.get("metalness", 0.35)),
        )

        if orm_tex is not None:
            orm_count += 1
            pbr = {
                "metallicFactor": 1.0,
                "roughnessFactor": 1.0,
                "metallicRoughnessTexture": {"index": orm_tex},
            }
        else:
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
                mat_def["alphaCutoff"] = 0.42
        if nrm_tex is not None:
            mat_def["normalTexture"] = {"index": nrm_tex, "scale": 1.15}
        if orm_tex is not None and has_ao:
            mat_def["occlusionTexture"] = {"index": orm_tex, "strength": 0.85}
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
        "asset": {"version": "2.0", "generator": "NTC-CS2-WebGLB-Exporter-v3-FullPBR"},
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

    print(f"[OK] {out_glb.name:22s} | {out_glb.stat().st_size / 1024:7.1f} KB | subs={len(primitives):2d} | orm={orm_count:2d}")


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

        if name_stem == "dragon_cannon" and ("pin" in col_rel.lower() or sm_name.endswith("_dc1")):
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

        if not np.all(idx < len(p)):
            tri = idx.reshape(-1, 3)
            tri = tri[np.all(tri < len(p), axis=1)]
            idx = tri.reshape(-1)
            if idx.size < 3:
                continue

        if name_stem == "balrog9":
            idx = filter_balrog9_right_gauntlet(bones, sm, p, idx)
            if idx.size < 3:
                continue

        if is_zombie:
            p, n = apply_zombie_combat_pose(name_stem, mode, bones, sm, p, n)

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
        ao_fp, rough_fp, metal_fp = find_pbr_companion_maps(col_rel)

        alpha_mode = None
        if mat_in.get("alphaTest"):
            alpha_mode = "MASK"
        elif mat_in.get("transparent"):
            alpha_mode = "BLEND"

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
                "ao_fp": ao_fp,
                "rough_fp": rough_fp,
                "metal_fp": metal_fp,
                "metalness": float(mat_in.get("metalness", 0.58 if not is_zombie else 0.08)),
                "roughness": float(mat_in.get("roughness", 0.36 if not is_zombie else 0.68)),
                "alphaMode": alpha_mode,
                "doubleSided": True,
            },
        })

    if submeshes:
        write_glb(out_glb, name_stem, submeshes, target_size=target_size, max_tex=max_tex)


def export_real_bazooka_glb(out_glb: Path):
    """Build Hero bazooka.glb from real CS2 SMD + ALL real PBR maps (color, normal, rough, metal, selfillum)!"""
    smd_dir = ADDON_CONTENT / "models" / "weapons" / "bazooka"
    mat_dir = ADDON_CONTENT / "materials" / "weapons" / "bazooka"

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
            "rough_fp": mat_dir / "bazooka_gunmetal_rough.png",
            "metal_fp": mat_dir / "bazooka_gunmetal_metal.png",
            "baseColorFactor": [0.46, 0.50, 0.54, 1.0],
            "metalness": 0.78, "roughness": 0.34,
        },
        "bazooka_steel": {
            "color_fp": mat_dir / "bazooka_steel_color.png",
            "normal_fp": mat_dir / "bazooka_steel_normal.png",
            "rough_fp": mat_dir / "bazooka_steel_rough.png",
            "metal_fp": mat_dir / "bazooka_steel_metal.png",
            "baseColorFactor": [0.52, 0.56, 0.60, 1.0],
            "metalness": 0.84, "roughness": 0.28,
        },
        "bazooka_boxmag": {
            "color_fp": mat_dir / "bazooka_boxmag_color.png",
            "normal_fp": mat_dir / "bazooka_boxmag_normal.png",
            "rough_fp": mat_dir / "bazooka_boxmag_rough.png",
            "metal_fp": mat_dir / "bazooka_boxmag_metal.png",
            "baseColorFactor": [0.56, 0.60, 0.64, 1.0],
            "metalness": 0.68, "roughness": 0.40,
        },
        "bazooka_rubber": {
            "color_fp": mat_dir / "bazooka_rubber_color.png",
            "normal_fp": mat_dir / "bazooka_rubber_normal.png",
            "rough_fp": mat_dir / "bazooka_rubber_rough.png",
            "metal_fp": mat_dir / "bazooka_rubber_metal.png",
            "metalness": 0.08, "roughness": 0.76,
        },
        "bazooka_trim": {
            "color_fp": mat_dir / "bazooka_trim_color.png",
            "normal_fp": mat_dir / "bazooka_trim_normal.png",
            "rough_fp": mat_dir / "bazooka_trim_rough.png",
            "metal_fp": mat_dir / "bazooka_trim_metal.png",
            "metalness": 0.86, "roughness": 0.28,
        },
        "bazooka_nct_logo": {
            "color_fp": logo_rgba if logo_rgba.exists() else mat_dir / "nct_logo_color.png",
            "normal_fp": mat_dir / "nct_logo_normal.png",
            "emissive_fp": mat_dir / "nct_logo_selfillum.png",
            "emissiveFactor": [0.55, 1.0, 0.62],
            "alphaMode": "MASK",
            "metalness": 0.15, "roughness": 0.30,
        },
        "bazooka_ammo_brass": {
            "baseColorFactor": [0.86, 0.68, 0.26, 1.0],
            "metalness": 0.94, "roughness": 0.20,
        },
        "bazooka_ammo_tip": {
            "baseColorFactor": [0.80, 0.14, 0.12, 1.0],
            "metalness": 0.48, "roughness": 0.28,
        },
        "bazooka_lens": {
            "baseColorFactor": [0.06, 0.28, 0.68, 1.0],
            "emissiveFactor": [0.05, 0.22, 0.55],
            "metalness": 0.95, "roughness": 0.06,
        },
        "bazooka_bore": {
            "baseColorFactor": [0.04, 0.045, 0.05, 1.0],
            "metalness": 0.65, "roughness": 0.60,
        },
        "bazooka_redbtn": {
            "baseColorFactor": [0.88, 0.12, 0.10, 1.0],
            "emissiveFactor": [0.42, 0.05, 0.04],
            "metalness": 0.25, "roughness": 0.30,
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
                            u, v = float(parts[7]), 1.0 - float(parts[8])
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

        spec = dict(mat_presets.get(mat_key, {"baseColorFactor": [0.16, 0.18, 0.20, 1.0], "metalness": 0.78, "roughness": 0.34}))
        spec["name"] = mat_key
        spec["doubleSided"] = True
        submeshes.append({"p": p, "n": n, "uv": uv, "idx": idx, "mat_spec": spec})

    if submeshes:
        write_glb(out_glb, "bazooka", submeshes, target_size=2.7, max_tex=1024)
    if logo_rgba.exists():
        logo_rgba.unlink(missing_ok=True)


def export_real_bazooka_rocket_glb(out_glb: Path):
    """Export 1:1 CS2 p_bazooka_rocket.smd + exact CS2 .vmat PBR maps -> bazooka_rocket.glb (nose at -X, tail fins at +X)."""
    smd_fp = ADDON_CONTENT / "models" / "weapons" / "bazooka" / "p_bazooka_rocket.smd"
    mat_dir = ADDON_CONTENT / "materials" / "weapons" / "bazooka"
    if not smd_fp.exists():
        print(f"[WARN] missing {smd_fp}")
        return

    # 1:1 CS2 .vmat material specs (zero fake gold/dark tints; exact match to v_bazooka & p_bazooka_rocket.vmdl)
    mat_presets = {
        "bazooka_gunmetal": {
            "color_fp": mat_dir / "bazooka_gunmetal_color.png",
            "normal_fp": mat_dir / "bazooka_gunmetal_normal.png",
            "rough_fp": mat_dir / "bazooka_gunmetal_rough.png",
            "metal_fp": mat_dir / "bazooka_gunmetal_metal.png",
            "baseColorFactor": [0.92, 0.95, 0.98, 1.0],
            "metalness": 0.78, "roughness": 0.30,
        },
        "bazooka_steel": {
            "color_fp": mat_dir / "bazooka_steel_color.png",
            "normal_fp": mat_dir / "bazooka_steel_normal.png",
            "rough_fp": mat_dir / "bazooka_steel_rough.png",
            "metal_fp": mat_dir / "bazooka_steel_metal.png",
            "baseColorFactor": [0.94, 0.96, 1.0, 1.0],
            "metalness": 0.84, "roughness": 0.26,
        },
        "bazooka_trim": {
            "color_fp": mat_dir / "bazooka_trim_color.png",
            "normal_fp": mat_dir / "bazooka_trim_normal.png",
            "rough_fp": mat_dir / "bazooka_trim_rough.png",
            "metal_fp": mat_dir / "bazooka_trim_metal.png",
            "baseColorFactor": [1.0, 1.0, 1.0, 1.0],
            "metalness": 0.88, "roughness": 0.22,
        },
        "bazooka_redbtn": {
            "baseColorFactor": [0.85, 0.08, 0.06, 1.0],
            "emissiveFactor": [1.0, 0.14, 0.08],
            "metalness": 0.10, "roughness": 0.25,
        },
    }

    by_mat = {}
    lines = smd_fp.read_text(encoding="utf-8", errors="ignore").splitlines()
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
                        u, v = float(parts[7]), 1.0 - float(parts[8])
                        verts_tri.append(((px, py, pz), (nx, ny, nz), (u, v)))
                if len(verts_tri) == 3:
                    by_mat.setdefault(mat_key, []).extend(verts_tri)
            i += 4
        else:
            i += 1

    # Auto-smooth (48 deg crease threshold) across exact 1:1 SMD vertices so cylindrical warhead/body shade silky-smooth while 90 deg fin & shoulder creases stay razor-sharp
    cos_thresh = float(np.cos(np.deg2rad(48.0)))
    submeshes = []
    for mat_key, vlist in by_mat.items():
        # "side" transform: (-y, z, -x) det=+1 -> SMD +Y warhead nose maps to -X (out of bazooka muzzle!), -Y tail fins to +X
        p = transform_coords(np.asarray([v[0] for v in vlist], dtype=np.float32), "side")
        n_raw = transform_coords(np.asarray([v[1] for v in vlist], dtype=np.float32), "side")
        nl = np.linalg.norm(n_raw, axis=1, keepdims=True)
        n_raw /= np.where(nl < 1e-6, 1.0, nl)

        # Group vertices by quantized 3D position and average normals within crease angle
        pos_buckets = {}
        for vi in range(len(p)):
            key = (round(float(p[vi, 0]), 4), round(float(p[vi, 1]), 4), round(float(p[vi, 2]), 4))
            pos_buckets.setdefault(key, []).append(vi)
        n = n_raw.copy()
        for idxs in pos_buckets.values():
            if len(idxs) <= 1:
                continue
            for vi in idxs:
                ni = n_raw[vi]
                acc = np.zeros(3, dtype=np.float32)
                for vj in idxs:
                    if float(np.dot(ni, n_raw[vj])) >= cos_thresh:
                        acc += n_raw[vj]
                al = float(np.linalg.norm(acc))
                if al > 1e-6:
                    n[vi] = acc / al

        uv = np.asarray([v[2] for v in vlist], dtype=np.float32)
        idx = np.arange(len(vlist), dtype=np.uint32)

        spec = dict(mat_presets.get(mat_key, {"baseColorFactor": [0.92, 0.95, 0.98, 1.0], "metalness": 0.80, "roughness": 0.30}))
        spec["name"] = mat_key
        spec["doubleSided"] = True
        submeshes.append({"p": p, "n": n, "uv": uv, "idx": idx, "mat_spec": spec})

    if submeshes:
        write_glb(out_glb, "bazooka_rocket", submeshes, target_size=0.92, max_tex=1024)


def main():
    print(f"Indexed {len(ADDON_PNG_INDEX)} CS2 PBR material PNGs from {ADDON_MAT_DIR}")
    export_real_bazooka_glb(OUT_DIR / "bazooka.glb")
    export_real_bazooka_rocket_glb(OUT_DIR / "bazooka_rocket.glb")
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
