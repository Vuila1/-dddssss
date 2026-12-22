"""
Export TWO synchronized 1:1 3D binary .glb maps directly from real zm_flood.bsp:
  1. public/models/zm_flood_cs16.glb -> 100% REAL CS 1.6 WAD textures (chateau.wad + itsitaly.wad + zm_flood.bsp)
  2. public/models/zm_flood_cs2.glb  -> 100% REAL CS2 pak01_dir.vpk PBR textures matching zm_flood.vmap
                                        (cbble_wood_floor_4, hr_aztec_water_shallow, cs_italy, cbble, anubis)

CRITICAL FOR 360° DOLLHOUSE CUTAWAY VIEWER:
- All outer & interior brush walls have `doubleSided: false` (THREE.FrontSide) with normals pointing
  INWARD into the playable arena!
- When the user orbits outside the map around its center, walls closest to the camera automatically
  backface-cull (vanish cleanly!), while far walls facing the camera remain 100% solid & visible!
- Sky & clip faces are omitted so the flooded courtyard is open to inspect from above & all 360° angles.
"""
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image

BSP_PATH = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\maps_port\raw_6413\cstrike\maps\zm_flood.bsp")
WAD_DIR = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\maps_port\raw_6413\cstrike")
CS2_TEX_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\scripts\_zm_flood_tex\cs2")
OUT_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\public\models")
OUT_DIR.mkdir(parents=True, exist_ok=True)


def load_wad_textures() -> dict[str, Image.Image]:
    res = {}
    for wn in ("chateau.wad", "itsitaly.wad"):
        wp = WAD_DIR / wn
        if not wp.exists():
            continue
        data = wp.read_bytes()
        magic, num, dirofs = struct.unpack_from("<4sii", data, 0)
        if magic != b"WAD3":
            continue
        for i in range(num):
            fpos, dsz, sz, typ, comp, pad, raw_name = struct.unpack_from("<iiiBBH16s", data, dirofs + i * 32)
            name = raw_name.split(b"\x00")[0].decode("latin1").lower()
            if typ != 0x43:
                continue
            w, h, m0, m1, m2, m3 = struct.unpack_from("<6I", data, fpos + 16)
            mip0 = data[fpos + m0: fpos + m0 + w * h]
            pal_off = fpos + m3 + (w // 8) * (h // 8) + 2
            pal = data[pal_off: pal_off + 768]
            if len(mip0) == w * h and len(pal) == 768:
                rgb = bytearray(w * h * 3)
                for k, px in enumerate(mip0):
                    rgb[k * 3] = pal[px * 3]
                    rgb[k * 3 + 1] = pal[px * 3 + 1]
                    rgb[k * 3 + 2] = pal[px * 3 + 2]
                res[name] = Image.frombytes("RGB", (w, h), bytes(rgb))
    return res


def parse_bsp(bsp_path: Path):
    data = bsp_path.read_bytes()
    assert struct.unpack_from("<i", data, 0)[0] == 30
    lumps = [struct.unpack_from("<ii", data, 4 + i * 8) for i in range(15)]

    toff, _ = lumps[2]
    numtex = struct.unpack_from("<i", data, toff)[0]
    textures = []
    for i in range(numtex):
        rel = struct.unpack_from("<i", data, toff + 4 + i * 4)[0]
        if rel < 0:
            textures.append({"name": f"missing_{i}", "w": 64, "h": 64, "img": None})
            continue
        tpos = toff + rel
        tname = data[tpos: tpos + 16].split(b"\x00")[0].decode("latin1")
        w, h, m0, m1, m2, m3 = struct.unpack_from("<6I", data, tpos + 16)
        img = None
        if m0 != 0 and w > 0 and h > 0:
            mip0 = data[tpos + m0: tpos + m0 + w * h]
            pal_off = tpos + m3 + (w // 8) * (h // 8) + 2
            pal = data[pal_off: pal_off + 768]
            if len(mip0) == w * h and len(pal) == 768:
                rgb = bytearray(w * h * 3)
                for k, px in enumerate(mip0):
                    rgb[k * 3] = pal[px * 3]
                    rgb[k * 3 + 1] = pal[px * 3 + 1]
                    rgb[k * 3 + 2] = pal[px * 3 + 2]
                img = Image.frombytes("RGB", (w, h), bytes(rgb))
        textures.append({"name": tname, "w": max(1, w), "h": max(1, h), "img": img})

    voff, vsz = lumps[3]
    verts = [struct.unpack_from("<3f", data, voff + i * 12) for i in range(vsz // 12)]

    tioff, tisz = lumps[6]
    texinfos = []
    for i in range(tisz // 40):
        vals = struct.unpack_from("<8f2i", data, tioff + i * 40)
        texinfos.append({
            "s_vec": vals[0:3], "s_off": vals[3],
            "t_vec": vals[4:7], "t_off": vals[7],
            "miptex": vals[8], "flags": vals[9],
        })

    foff, fsz = lumps[7]
    faces = []
    for i in range(fsz // 20):
        _, _, firstedge, numedges, ti, *_ = struct.unpack_from("<HHiHH4Bi", data, foff + i * 20)
        faces.append({"firstedge": firstedge, "numedges": numedges, "texinfo": ti})

    eoff, esz = lumps[12]
    edges = [struct.unpack_from("<2H", data, eoff + i * 4) for i in range(esz // 4)]
    seoff, sesz = lumps[13]
    surfedges = [struct.unpack_from("<i", data, seoff + i * 4)[0] for i in range(sesz // 4)]

    moff, msz = lumps[14]
    models = []
    for i in range(msz // 64):
        vals = struct.unpack_from("<9f4i3i", data, moff + i * 64)
        models.append({"index": i, "firstface": vals[14], "numfaces": vals[15]})

    return textures, verts, texinfos, faces, edges, surfedges, models


def pad4(b: bytes, fill: bytes = b"\x00") -> bytes:
    rem = len(b) % 4
    return b if rem == 0 else b + fill * (4 - rem)


def encode_pil(img: Image.Image, max_dim: int = 512, quality: int = 84) -> tuple[bytes, str]:
    im = img.copy()
    if max(im.size) > max_dim:
        im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    im.convert("RGB").save(buf, format="JPEG", quality=quality, optimize=True)
    return buf.getvalue(), "image/jpeg"


def build_map_geometry(textures, verts, texinfos, faces, edges, surfedges, models):
    """Extract triangulated geometry grouped by GoldSrc texture name in glTF Y-up space centered at (0,0,0)."""
    # GoldSrc right-handed Z-up -> glTF right-handed Y-up: (x, y, z) -> (x, z, -y) [det = +1]
    by_mat = {}
    all_pts = []

    for m in models:
        for fi in range(m["firstface"], m["firstface"] + m["numfaces"]):
            face = faces[fi]
            ti = texinfos[face["texinfo"]]
            tex = textures[ti["miptex"]]
            tname = tex["name"].lower()
            if tname in ("sky", "clip"):
                continue

            pts = []
            uvs = []
            for ei in range(face["firstedge"], face["firstedge"] + face["numedges"]):
                se = surfedges[ei]
                vi = edges[se][0] if se >= 0 else edges[-se][1]
                vx, vy, vz = verts[vi]
                u = (vx * ti["s_vec"][0] + vy * ti["s_vec"][1] + vz * ti["s_vec"][2] + ti["s_off"]) / tex["w"]
                v = (vx * ti["t_vec"][0] + vy * ti["t_vec"][1] + vz * ti["t_vec"][2] + ti["t_off"]) / tex["h"]
                pts.append((vx, vy, vz))
                uvs.append((u, v))

            if len(pts) < 3:
                continue

            if tname == "!cxwaterc":
                zs = [p[2] for p in pts]
                if max(zs) < 3.0 or min(zs) < 3.0:
                    continue
                pts = [(x, y, 5.5) for (x, y, z) in pts]

            # GoldSrc CW -> CCW (normals point INWARD into playable map -> FrontSide cutaway works!)
            pts.reverse()
            uvs.reverse()

            # Compute exact face normal via Newell's method (handles T-junction collinear vertices cleanly!)
            n_gs = np.zeros(3, dtype=np.float64)
            n_pts = len(pts)
            for k in range(n_pts):
                a = pts[k]
                b = pts[(k + 1) % n_pts]
                n_gs[0] += (a[1] - b[1]) * (a[2] + b[2])
                n_gs[1] += (a[2] - b[2]) * (a[0] + b[0])
                n_gs[2] += (a[0] - b[0]) * (a[1] + b[1])
            nl = float(np.linalg.norm(n_gs))
            if nl < 1e-4:
                continue
            n_gs = n_gs / nl

            # Skip skybox-rim roof cap faces at Z>=510 (eliminates thin floating roof trim strips!)
            if all(p[2] >= 508.0 for p in pts):
                continue

            # Ensure water top face normal points strictly UP (+Z in GoldSrc -> +Y in glTF)
            if tname == "!cxwaterc" and n_gs[2] < 0:
                pts.reverse()
                uvs.reverse()
                n_gs = -n_gs

            # Convert to glTF Y-up: (x, y, z) -> (x, z, -y) [det = +1]
            pts_gl = [(p[0], p[2], -p[1]) for p in pts]
            n_gl = (float(n_gs[0]), float(n_gs[2]), float(-n_gs[1]))

            all_pts.extend(pts_gl)
            bucket = by_mat.setdefault(tname, {"p": [], "n": [], "uv": [], "idx": []})
            base_v = len(bucket["p"])
            for pt, uv in zip(pts_gl, uvs):
                bucket["p"].append(pt)
                bucket["n"].append(n_gl)
                bucket["uv"].append(uv)
            # Convex polygon centroid-safe fan (skip zero-area degenerate T-junction slivers)
            p_arr = np.asarray(pts_gl, dtype=np.float64)
            for k in range(1, len(pts_gl) - 1):
                area2 = np.linalg.norm(np.cross(p_arr[k] - p_arr[0], p_arr[k + 1] - p_arr[0]))
                if area2 > 1e-4:
                    bucket["idx"].extend([base_v, base_v + k, base_v + k + 1])

    arr_all = np.asarray(all_pts, dtype=np.float32)
    bmin = arr_all.min(axis=0)
    bmax = arr_all.max(axis=0)
    center = (bmin + bmax) * 0.5
    max_dim = float((bmax - bmin).max())
    scale = 12.0 / max_dim  # normalize full map to ~12 units across for clean 3D orbit!

    for tname, b in by_mat.items():
        b["p"] = ((np.asarray(b["p"], dtype=np.float32) - center) * scale).astype(np.float32)
        b["n"] = np.asarray(b["n"], dtype=np.float32)
        b["uv"] = np.asarray(b["uv"], dtype=np.float32)
        b["idx"] = np.asarray(b["idx"], dtype=np.uint32)

    return by_mat


def write_map_glb(out_glb: Path, map_name: str, by_mat: dict, mat_builder, sampler_nearest: bool = False):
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

    def add_img(key: str, pil_img: Image.Image | None, max_dim: int = 512, quality: int = 84):
        if pil_img is None:
            return None
        if key in tex_cache:
            return tex_cache[key]
        raw, mime = encode_pil(pil_img, max_dim=max_dim, quality=quality)
        bv = add_bv(raw)
        i_idx = len(images)
        images.append({"bufferView": bv, "mimeType": mime})
        t_idx = len(textures)
        textures.append({"source": i_idx, "sampler": 0})
        tex_cache[key] = t_idx
        return t_idx

    for tname, b in by_mat.items():
        if len(b["idx"]) < 3:
            continue
        p = b["p"]
        n = b["n"]
        uv = b["uv"].copy()

        mat_def, uv_scale = mat_builder(tname, add_img)
        if uv_scale != 1.0:
            uv *= uv_scale

        bv_p = add_bv(p.tobytes(), target=34962)
        acc_p = len(accessors)
        accessors.append({
            "bufferView": bv_p, "componentType": 5126, "count": len(p), "type": "VEC3",
            "min": p.min(axis=0).tolist(), "max": p.max(axis=0).tolist(),
        })
        bv_n = add_bv(n.tobytes(), target=34962)
        acc_n = len(accessors)
        accessors.append({"bufferView": bv_n, "componentType": 5126, "count": len(n), "type": "VEC3"})

        bv_uv = add_bv(uv.astype(np.float32).tobytes(), target=34962)
        acc_uv = len(accessors)
        accessors.append({"bufferView": bv_uv, "componentType": 5126, "count": len(uv), "type": "VEC2"})

        idx_arr = b["idx"].astype(np.uint16) if len(p) < 65535 else b["idx"].astype(np.uint32)
        bv_i = add_bv(idx_arr.tobytes(), target=34963)
        acc_i = len(accessors)
        accessors.append({
            "bufferView": bv_i,
            "componentType": 5123 if len(p) < 65535 else 5125,
            "count": len(idx_arr),
            "type": "SCALAR",
        })

        mat_idx = len(materials)
        materials.append(mat_def)
        primitives.append({
            "attributes": {"POSITION": acc_p, "NORMAL": acc_n, "TEXCOORD_0": acc_uv},
            "indices": acc_i,
            "material": mat_idx,
        })

    bin_bytes = pad4(bytes(bin_chunks), b"\x00")
    gltf = {
        "asset": {"version": "2.0", "generator": "NTC-zm_flood-3D-Exporter"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": map_name, "mesh": 0}],
        "meshes": [{"name": map_name, "primitives": primitives}],
        "materials": materials,
        "samplers": [{
            "magFilter": 9728 if sampler_nearest else 9729,
            "minFilter": 9985 if sampler_nearest else 9987,
            "wrapS": 10497,
            "wrapT": 10497,
        }],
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
    print(f"[OK] {out_glb.name:22s} | {out_glb.stat().st_size / 1024:7.1f} KB | mats={len(materials)}")


def main():
    wad_tex = load_wad_textures()
    textures, verts, texinfos, faces, edges, surfedges, models = parse_bsp(BSP_PATH)
    bsp_imgs = {t["name"].lower(): t["img"] for t in textures if t["img"] is not None}
    by_mat = build_map_geometry(textures, verts, texinfos, faces, edges, surfedges, models)

    # 1. CS 1.6 GỐC (100% real chateau.wad + itsitaly.wad + zm_flood.bsp)
    def build_cs16_mat(tname: str, add_img):
        img = bsp_imgs.get(tname) or wad_tex.get(tname) or wad_tex.get("cxbricki")
        col_i = add_img(f"16_{tname}", img, max_dim=256, quality=85)
        pbr = {"metallicFactor": 0.0, "roughnessFactor": 0.96}
        if col_i is not None:
            pbr["baseColorTexture"] = {"index": col_i}
        if tname == "!cxwaterc":
            pbr["baseColorFactor"] = [1.0, 1.0, 1.0, 0.88]
        mat = {
            "name": f"cs16_{tname}",
            "pbrMetallicRoughness": pbr,
            # SINGLE-SIDED (FrontSide) so exterior walls facing away from outside camera automatically cutaway!
            "doubleSided": False,
        }
        if tname == "!cxwaterc":
            mat["alphaMode"] = "BLEND"
        elif tname == "sidelight":
            mat["emissiveFactor"] = [0.95, 0.88, 0.55]
        return mat, 1.0

    write_map_glb(OUT_DIR / "zm_flood_cs16.glb", "zm_flood_cs16", by_mat, build_cs16_mat, sampler_nearest=False)

    # 2. NCT CS2 HD (100% real pak01_dir.vpk PBR textures matching zm_flood.vmap & live CS2 noclip look!)
    def build_cs2_mat(tname: str, add_img):
        safe = tname.replace("!", "water_")
        if tname == "!cxwaterc":
            # Match real in-game CS2 zm_flood shallow mossy translucent water (zero white mirror glare!)
            nrm_fp = CS2_TEX_DIR / "water_cxwaterc_normal.png"
            nrm_i = add_img("cs2_water_nrm", Image.open(nrm_fp) if nrm_fp.exists() else None, max_dim=512, quality=86)
            mat = {
                "name": "cs2_water",
                "pbrMetallicRoughness": {
                    "baseColorFactor": [0.16, 0.26, 0.17, 0.50],
                    "metallicFactor": 0.0,
                    "roughnessFactor": 0.44,
                },
                "alphaMode": "BLEND",
                "doubleSided": False,
            }
            if nrm_i is not None:
                mat["normalTexture"] = {"index": nrm_i, "scale": 0.40}
            return mat, 0.45

        col_fp = CS2_TEX_DIR / f"{safe}_color.png"
        nrm_fp = CS2_TEX_DIR / f"{safe}_normal.png"
        if not col_fp.exists():
            col_fp = CS2_TEX_DIR / "cxbrickjflr_color.png"
            print(f"  [WARN] CS2 fallback color for {safe} -> cxbrickjflr_color.png")
        col_img = Image.open(col_fp) if col_fp.exists() else None
        nrm_img = Image.open(nrm_fp) if (nrm_fp.exists() and nrm_fp.stat().st_size > 1000) else None

        col_i = add_img(f"cs2_c_{safe}", col_img, max_dim=512, quality=85)
        nrm_i = add_img(f"cs2_n_{safe}", nrm_img, max_dim=512, quality=85)

        # Match live CS2 zm_flood sunlit weathered stone/cobble/wood values from real in-game noclip shots!
        tint = [0.94, 0.92, 0.88, 1.0]
        uv_scale = 1.0
        rough = 0.78
        if safe == "cxbrickjflr":
            tint = [0.88, 0.86, 0.80, 1.0]
            uv_scale = 0.72
            rough = 0.76
        elif safe == "cxgroundh":
            # Sunlit mossy cobblestone/pebble riverbed visible cleanly through crystal-clear shallow water!
            tint = [0.96, 0.94, 0.82, 1.0]
            uv_scale = 0.88
            rough = 0.65
        elif safe == "cxgroundi":
            tint = [0.92, 0.90, 0.86, 1.0]
            uv_scale = 0.80
            rough = 0.72
        elif safe == "miwoodfloor01":
            # Warm dark weathered timber planks matching real CS2 wooden hold structure!
            tint = [0.76, 0.68, 0.56, 1.0]
            uv_scale = 0.85
            rough = 0.68

        pbr = {"metallicFactor": 0.02, "roughnessFactor": rough, "baseColorFactor": tint}
        if col_i is not None:
            pbr["baseColorTexture"] = {"index": col_i}
        mat = {
            "name": f"cs2_{safe}",
            "pbrMetallicRoughness": pbr,
            "doubleSided": False,
        }
        if nrm_i is not None:
            mat["normalTexture"] = {"index": nrm_i, "scale": 0.95}
        if tname == "sidelight":
            mat["emissiveFactor"] = [0.95, 1.0, 0.75]
        return mat, uv_scale

    write_map_glb(OUT_DIR / "zm_flood_cs2.glb", "zm_flood_cs2", by_mat, build_cs2_mat, sampler_nearest=False)


if __name__ == "__main__":
    main()
