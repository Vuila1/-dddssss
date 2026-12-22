"""
Export REAL CS 1.6 GoldSrc (.mdl v10) characters & old zombies + REAL Valve CS2 CT & T
ALL BAKED INTO REAL IN-GAME STANDING COMBAT/IDLE POSES (ZERO T-POSE / ZERO A-POSE!):

Outputs in public/models/:
  - cs16_ct.glb          (CS 1.6 urban.mdl - real GoldSrc idle1 pose!)
  - cs16_t.glb           (CS 1.6 terror.mdl - real GoldSrc idle1 pose!)
  - cs16_zm_boomer.glb   (CS 1.6 originxman2030.mdl - real GoldSrc idle1 pose!)
  - cs16_zm_china.glb    (CS 1.6 china.mdl - real GoldSrc idle1 pose!)
  - cs16_zm_stamper.glb  (CS 1.6 zm_undertaker.mdl - real GoldSrc idle1 pose!)
  - cs2_ct.glb           (CS2 ctm_sas - real Valve idle_knife combat stance!)
  - cs2_t.glb            (CS2 tm_phoenix - real Valve idle_knife combat stance!)
"""
import io
import json
import math
import struct
from pathlib import Path
import numpy as np
from PIL import Image

OUT_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\public\models")
OUT_DIR.mkdir(parents=True, exist_ok=True)

CS16_SOURCES = [
    ("cs16_ct", Path(r"c:\Users\admin\Desktop\game\nct2-landing\scripts\cs16_models\urban.mdl")),
    ("cs16_t", Path(r"c:\Users\admin\Desktop\game\nct2-landing\scripts\cs16_models\terror.mdl")),
    ("cs16_zm_boomer", Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\assets_incoming\class_boomer\class_boomer\Модель рук и зомби\originxman2030\originxman2030.mdl")),
    ("cs16_zm_china", Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\assets_incoming\china\china\models\player\china\china.mdl")),
    ("cs16_zm_stamper", Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\assets_incoming\stamper\models\player\zm_undertaker\zm_undertaker.mdl")),
]

CS2_RAW_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\scripts\cs2_chars_raw")


def pad4(b: bytes, fill: bytes = b"\x00") -> bytes:
    rem = len(b) % 4
    return b if rem == 0 else b + fill * (4 - rem)


def euler_to_mat3(rx: float, ry: float, rz: float) -> np.ndarray:
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    return np.array([
        [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz],
        [cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz],
        [-sy,     sx * cy,                cx * cy],
    ], dtype=np.float64)


def quat_to_mat3(q) -> np.ndarray:
    x, y, z, w = float(q[0]), float(q[1]), float(q[2]), float(q[3])
    n = math.sqrt(x * x + y * y + z * z + w * w)
    if n > 1e-8:
        x /= n; y /= n; z /= n; w /= n
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w),     2 * (x * z + y * w)],
        [2 * (x * y + z * w),     1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w),     2 * (y * z + x * w),     1 - 2 * (x * x + y * y)],
    ], dtype=np.float64)


def decode_rle_frame(data: bytes, offset: int, frame: int = 0) -> int:
    """Decode signed short value at `frame` from GoldSrc mstudioanimvalue_t RLE stream."""
    p = offset
    k = frame
    while True:
        valid, total = struct.unpack_from("<BB", data, p)
        if total == 0:
            return 0
        if k < total:
            idx = min(k, valid - 1) if valid > 0 else 0
            return struct.unpack_from("<h", data, p + 2 + idx * 2)[0]
        k -= total
        p += (valid + 1) * 2


def parse_goldsrc_mdl(mdl_path: Path):
    """Parse GoldSrc MDL v10 (IDST) geometry, embedded palette textures, and REAL idle1 combat pose!"""
    data = mdl_path.read_bytes()
    magic, version = struct.unpack_from("<4si", data, 0)
    assert magic == b"IDST" and version == 10, f"Not GoldSrc MDL v10: {magic} {version}"

    numbones, boneindex = struct.unpack_from("<ii", data, 140)
    numseq, seqindex = struct.unpack_from("<ii", data, 164)
    numtextures, textureindex, texturedataindex = struct.unpack_from("<iii", data, 180)
    numskinref, numskinfamilies, skinindex = struct.unpack_from("<iii", data, 192)
    numbodyparts, bodypartindex = struct.unpack_from("<ii", data, 204)

    tex_data = data
    if numtextures == 0:
        for suf in ("T.mdl", "t.mdl"):
            tp = mdl_path.with_name(mdl_path.stem + suf)
            if tp.exists():
                tex_data = tp.read_bytes()
                numtextures, textureindex, texturedataindex = struct.unpack_from("<iii", tex_data, 180)
                numskinref, numskinfamilies, skinindex = struct.unpack_from("<iii", tex_data, 192)
                break

    bones = []
    for i in range(numbones):
        bo = boneindex + i * 112
        bname = data[bo:bo + 32].split(b"\x00")[0].decode("latin1")
        parent, flags = struct.unpack_from("<ii", data, bo + 32)
        vals = struct.unpack_from("<6f", data, bo + 64)
        scales = struct.unpack_from("<6f", data, bo + 88)
        bones.append({
            "name": bname,
            "parent": parent,
            "pos": np.array(vals[0:3], dtype=np.float64),
            "rot": np.array(vals[3:6], dtype=np.float64),
            "pos_scale": np.array(scales[0:3], dtype=np.float64),
            "rot_scale": np.array(scales[3:6], dtype=np.float64),
        })

    # Exact mstudioseqdesc_t offsets: numframes=+56, animindex=+124, seqgroup=+156!
    preferred = ["idle1", "ref_aim_knife", "ref_aim_rifle", "ref_aim_mp5", "ref_aim_carbine", "idle", "walk"]
    best_seq_idx = 0
    best_prio = 999
    best_label = "bind"
    for si in range(numseq):
        so = seqindex + si * 176
        label = data[so:so + 32].split(b"\x00")[0].decode("latin1").lower()
        seqgroup = struct.unpack_from("<i", data, so + 156)[0]
        animindex = struct.unpack_from("<i", data, so + 124)[0]
        if seqgroup != 0 or animindex <= 0 or animindex >= len(data):
            continue
        if label in preferred:
            pr = preferred.index(label)
            if pr < best_prio:
                best_prio = pr
                best_seq_idx = si
                best_label = label

    local_pos = [b["pos"].copy() for b in bones]
    local_rot = [b["rot"].copy() for b in bones]
    if best_prio < 999:
        so = seqindex + best_seq_idx * 176
        animindex = struct.unpack_from("<i", data, so + 124)[0]
        for bi in range(numbones):
            ao = animindex + bi * 12
            offs = struct.unpack_from("<6H", data, ao)
            for ch in range(3):
                if offs[ch] != 0:
                    local_pos[bi][ch] += decode_rle_frame(data, ao + offs[ch], 0) * bones[bi]["pos_scale"][ch]
            for ch in range(3):
                if offs[3 + ch] != 0:
                    local_rot[bi][ch] += decode_rle_frame(data, ao + offs[3 + ch], 0) * bones[bi]["rot_scale"][ch]

    bone_mats = [np.eye(4, dtype=np.float64) for _ in range(numbones)]
    for bi, b in enumerate(bones):
        m = np.eye(4, dtype=np.float64)
        m[:3, :3] = euler_to_mat3(local_rot[bi][0], local_rot[bi][1], local_rot[bi][2])
        m[:3, 3] = local_pos[bi]
        bone_mats[bi] = bone_mats[b["parent"]] @ m if b["parent"] >= 0 else m

    textures = []
    for ti in range(numtextures):
        to = textureindex + ti * 80
        tname = tex_data[to:to + 64].split(b"\x00")[0].decode("latin1")
        tflags, tw, th, tindex = struct.unpack_from("<4i", tex_data, to + 64)
        img = None
        if tw > 0 and th > 0 and tindex > 0 and tindex + tw * th + 768 <= len(tex_data):
            pix = tex_data[tindex:tindex + tw * th]
            pal = tex_data[tindex + tw * th:tindex + tw * th + 768]
            rgb = bytearray(tw * th * 3)
            for k, idx_p in enumerate(pix):
                rgb[k * 3] = pal[idx_p * 3]
                rgb[k * 3 + 1] = pal[idx_p * 3 + 1]
                rgb[k * 3 + 2] = pal[idx_p * 3 + 2]
            img = Image.frombytes("RGB", (tw, th), bytes(rgb))
        textures.append({"name": tname, "w": max(1, tw), "h": max(1, th), "flags": tflags, "img": img})

    skinref = list(struct.unpack_from(f"<{numskinref}h", tex_data, skinindex)) if (numskinref > 0 and skinindex > 0) else []

    by_tex = {}
    for bpi in range(numbodyparts):
        bpo = bodypartindex + bpi * 76
        nummodels, base, modelindex = struct.unpack_from("<3i", data, bpo + 64)
        if nummodels <= 0:
            continue
        mo = modelindex
        (
            nummesh, meshindex,
            numverts, vertinfoindex, vertindex,
            numnorms, norminfoindex, normindex,
        ) = struct.unpack_from("<8i", data, mo + 72)

        verts_raw = np.frombuffer(data, dtype=np.float32, count=numverts * 3, offset=vertindex).reshape(-1, 3)
        vert_bones = np.frombuffer(data, dtype=np.uint8, count=numverts, offset=vertinfoindex)
        norms_raw = np.frombuffer(data, dtype=np.float32, count=numnorms * 3, offset=normindex).reshape(-1, 3)
        norm_bones = np.frombuffer(data, dtype=np.uint8, count=numnorms, offset=norminfoindex)

        verts_posed = np.empty_like(verts_raw, dtype=np.float32)
        for vi in range(numverts):
            bm = bone_mats[int(vert_bones[vi])]
            verts_posed[vi] = (bm[:3, :3] @ verts_raw[vi] + bm[:3, 3]).astype(np.float32)

        norms_posed = np.empty_like(norms_raw, dtype=np.float32)
        for ni in range(numnorms):
            bm = bone_mats[int(norm_bones[ni])]
            nv = bm[:3, :3] @ norms_raw[ni]
            nl = float(np.linalg.norm(nv))
            norms_posed[ni] = (nv / nl if nl > 1e-6 else np.array([0.0, 0.0, 1.0])).astype(np.float32)

        for msi in range(nummesh):
            mso = meshindex + msi * 20
            numtris, triindex, skinref_idx, m_numnorms, m_normindex = struct.unpack_from("<5i", data, mso)
            tex_i = skinref[skinref_idx] if skinref_idx < len(skinref) else skinref_idx
            if tex_i < 0 or tex_i >= len(textures):
                continue
            tex = textures[tex_i]
            inv_w, inv_h = 1.0 / tex["w"], 1.0 / tex["h"]
            bucket = by_tex.setdefault(tex_i, {"p": [], "n": [], "uv": []})

            pos_byte = triindex
            while True:
                cnt = struct.unpack_from("<h", data, pos_byte)[0]
                pos_byte += 2
                if cnt == 0:
                    break
                is_fan = cnt < 0
                n_v = abs(cnt)
                cmd_verts = []
                for _ in range(n_v):
                    vi, ni, s, t = struct.unpack_from("<4h", data, pos_byte)
                    pos_byte += 8
                    cmd_verts.append((verts_posed[vi], norms_posed[ni], (s * inv_w, t * inv_h)))
                if is_fan:
                    for k in range(1, n_v - 1):
                        for item in (cmd_verts[0], cmd_verts[k + 1], cmd_verts[k]):
                            bucket["p"].append(item[0]); bucket["n"].append(item[1]); bucket["uv"].append(item[2])
                else:
                    for k in range(n_v - 2):
                        tri = (cmd_verts[k], cmd_verts[k + 2], cmd_verts[k + 1]) if k % 2 == 0 else (cmd_verts[k], cmd_verts[k + 1], cmd_verts[k + 2])
                        for item in tri:
                            bucket["p"].append(item[0]); bucket["n"].append(item[1]); bucket["uv"].append(item[2])

    return textures, by_tex, best_label


def export_goldsrc_mdl_to_glb(mdl_path: Path, out_glb: Path, target_height: float = 1.0):
    textures, by_tex, seq_label = parse_goldsrc_mdl(mdl_path)
    if not by_tex:
        print(f"[SKIP] {mdl_path.name}: no geometry")
        return

    # GoldSrc Z-up (+X front, +Z up, +Y left) -> glTF Y-up (+Z front, +Y up, +X right): (-y, z, x)
    all_p = []
    conv = {}
    for ti, b in by_tex.items():
        if not b["p"]:
            continue
        p = np.asarray(b["p"], dtype=np.float32)
        n = np.asarray(b["n"], dtype=np.float32)
        uv = np.asarray(b["uv"], dtype=np.float32)
        p_gl = np.stack([-p[:, 1], p[:, 2], p[:, 0]], axis=1)
        n_gl = np.stack([-n[:, 1], n[:, 2], n[:, 0]], axis=1)
        nl = np.linalg.norm(n_gl, axis=1, keepdims=True)
        n_gl /= np.where(nl < 1e-6, 1.0, nl)
        all_p.append(p_gl)
        conv[ti] = (p_gl, n_gl, uv)

    stacked = np.vstack(all_p)
    bmin = stacked.min(axis=0)
    bmax = stacked.max(axis=0)
    cx = float((bmin[0] + bmax[0]) * 0.5)
    cz = float((bmin[2] + bmax[2]) * 0.5)
    min_y = float(bmin[1])
    height = max(float(bmax[1] - bmin[1]), 1e-3)
    scale = target_height / height

    bin_chunks = bytearray()
    buffer_views, accessors, images, textures_gl, materials, primitives = [], [], [], [], [], []

    def add_bv(raw: bytes, target=None) -> int:
        while len(bin_chunks) % 4 != 0:
            bin_chunks.append(0)
        off = len(bin_chunks)
        bin_chunks.extend(raw)
        bv = {"buffer": 0, "byteOffset": off, "byteLength": len(raw)}
        if target is not None:
            bv["target"] = target
        idx = len(buffer_views)
        buffer_views.append(bv)
        return idx

    for ti, (p_gl, n_gl, uv) in conv.items():
        p_out = np.empty_like(p_gl, dtype=np.float32)
        p_out[:, 0] = (p_gl[:, 0] - cx) * scale
        p_out[:, 1] = (p_gl[:, 1] - min_y) * scale
        p_out[:, 2] = (p_gl[:, 2] - cz) * scale

        bv_p = add_bv(p_out.tobytes(), 34962)
        acc_p = len(accessors)
        accessors.append({
            "bufferView": bv_p, "componentType": 5126, "count": len(p_out), "type": "VEC3",
            "min": p_out.min(axis=0).tolist(), "max": p_out.max(axis=0).tolist(),
        })
        bv_n = add_bv(n_gl.astype(np.float32).tobytes(), 34962)
        acc_n = len(accessors)
        accessors.append({"bufferView": bv_n, "componentType": 5126, "count": len(n_gl), "type": "VEC3"})

        bv_uv = add_bv(uv.astype(np.float32).tobytes(), 34962)
        acc_uv = len(accessors)
        accessors.append({"bufferView": bv_uv, "componentType": 5126, "count": len(uv), "type": "VEC2"})

        pbr = {"metallicFactor": 0.04, "roughnessFactor": 0.88}
        tex_img = textures[ti]["img"]
        if tex_img is not None:
            im = tex_img.copy()
            if max(im.size) > 256:
                im.thumbnail((256, 256), Image.Resampling.NEAREST)
            buf = io.BytesIO()
            im.convert("RGB").save(buf, format="JPEG", quality=88, optimize=True)
            bv_i = add_bv(buf.getvalue())
            img_idx = len(images)
            images.append({"bufferView": bv_i, "mimeType": "image/jpeg"})
            tex_idx = len(textures_gl)
            textures_gl.append({"source": img_idx, "sampler": 0})
            pbr["baseColorTexture"] = {"index": tex_idx}
        else:
            pbr["baseColorFactor"] = [0.6, 0.6, 0.6, 1.0]

        mat_idx = len(materials)
        materials.append({"name": f"cs16_{textures[ti]['name']}", "pbrMetallicRoughness": pbr, "doubleSided": True})
        primitives.append({"attributes": {"POSITION": acc_p, "NORMAL": acc_n, "TEXCOORD_0": acc_uv}, "material": mat_idx})

    bin_bytes = pad4(bytes(bin_chunks), b"\x00")
    gltf = {
        "asset": {"version": "2.0", "generator": "NTC-GoldSrc-MDL-Posed"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": out_glb.stem, "mesh": 0}],
        "meshes": [{"name": out_glb.stem, "primitives": primitives}],
        "materials": materials,
        "samplers": [{"magFilter": 9728, "minFilter": 9984, "wrapS": 10497, "wrapT": 10497}],
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_bytes)}],
    }
    if images:
        gltf["images"] = images
    if textures_gl:
        gltf["textures"] = textures_gl

    json_bytes = pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    with open(out_glb, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)

    span = (bmax - bmin) * scale
    print(f"[OK] {out_glb.name:22s} | {out_glb.stat().st_size / 1024:7.1f} KB | seq={seq_label:10s} | span=({span[0]:.2f},{span[1]:.2f},{span[2]:.2f})")


def _read_accessor(gltf: dict, bin_f, bin_start: int, acc_idx: int) -> np.ndarray:
    acc = gltf["accessors"][acc_idx]
    bv = gltf["bufferViews"][acc["bufferView"]]
    off = bin_start + bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
    cnt = acc["count"]
    ctype = acc["componentType"]
    dtype_map = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    ncomp_map = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
    dt = np.dtype(dtype_map[ctype])
    nc = ncomp_map[acc["type"]]
    elem_bytes = dt.itemsize * nc
    stride = bv.get("byteStride", elem_bytes)
    bin_f.seek(off)
    if stride == elem_bytes:
        raw = bin_f.read(cnt * elem_bytes)
        arr = np.frombuffer(raw, dtype=dt).reshape(cnt, nc) if nc > 1 else np.frombuffer(raw, dtype=dt)
        return arr.copy()
    raw = bin_f.read((cnt - 1) * stride + elem_bytes)
    out = np.empty((cnt, nc), dtype=dt)
    for k in range(cnt):
        out[k] = np.frombuffer(raw, dtype=dt, count=nc, offset=k * stride)
    return out


def bake_posed_cs2_agent_glb(raw_glb: Path, out_glb: Path, target_height: float = 1.0):
    """
    Read ValveResourceFormat-exported CS2 agent .glb (with real Valve `idle_knife` combat animation!),
    evaluate frame 0 of `idle_knife`, perform exact glTF Linear Blend Skinning on thirdperson_body +
    thirdperson_default_gloves + defusekit, normalize feet to Y=0 / height=target_height,
    and write a compact ~1.4 MB static posed GLB with 512px JPEG PBR maps!
    """
    with open(raw_glb, "rb") as f:
        hdr = f.read(20)
        magic, ver, total = struct.unpack_from("<III", hdr, 0)
        jlen, jtype = struct.unpack_from("<II", hdr, 12)
        gltf = json.loads(f.read(jlen).decode("utf-8"))
        b_hdr = f.read(8)
        bin_start = f.tell()

        nodes = gltf.get("nodes", [])
        n_nodes = len(nodes)

        # Find official Valve CS2 standing combat idle animation (`idle_knife`)!
        target_anim = None
        for anim in gltf.get("animations", []):
            an = (anim.get("name") or "").lower()
            if an.endswith("/idle_knife") or an == "idle_knife":
                target_anim = anim
                break
        if target_anim is None:
            for anim in gltf.get("animations", []):
                an = (anim.get("name") or "").lower()
                if "idle" in an and "crouch" not in an and "death" not in an:
                    target_anim = anim
                    break

        # Build local TRS per node and apply animation frame 0 overrides!
        trs_t = [np.array(n.get("translation", [0.0, 0.0, 0.0]), dtype=np.float64) for n in nodes]
        trs_r = [np.array(n.get("rotation", [0.0, 0.0, 0.0, 1.0]), dtype=np.float64) for n in nodes]
        trs_s = [np.array(n.get("scale", [1.0, 1.0, 1.0]), dtype=np.float64) for n in nodes]

        anim_name = "bind"
        if target_anim is not None:
            anim_name = target_anim.get("name", "idle")
            samplers = target_anim.get("samplers", [])
            for ch in target_anim.get("channels", []):
                tgt = ch.get("target", {})
                ni = tgt.get("node")
                path = tgt.get("path")
                if ni is None or path not in ("translation", "rotation", "scale"):
                    continue
                samp = samplers[ch["sampler"]]
                vals = _read_accessor(gltf, f, bin_start, samp["output"])
                v0 = vals[0] if vals.ndim > 1 else vals
                if path == "translation":
                    trs_t[ni] = v0.astype(np.float64)
                elif path == "rotation":
                    trs_r[ni] = v0.astype(np.float64)
                elif path == "scale":
                    trs_s[ni] = v0.astype(np.float64)

        # Compute parent pointers & world matrices for all skeleton nodes
        parents = [-1] * n_nodes
        for pi, n in enumerate(nodes):
            for ci in n.get("children", []):
                parents[ci] = pi

        local_mats = []
        for i in range(n_nodes):
            m = np.eye(4, dtype=np.float64)
            m[:3, :3] = quat_to_mat3(trs_r[i]) * trs_s[i][None, :]
            m[:3, 3] = trs_t[i]
            local_mats.append(m)

        world_mats = [None] * n_nodes
        def get_world(i: int) -> np.ndarray:
            if world_mats[i] is not None:
                return world_mats[i]
            p = parents[i]
            world_mats[i] = (get_world(p) @ local_mats[i]) if p >= 0 else local_mats[i]
            return world_mats[i]
        for i in range(n_nodes):
            get_world(i)

        # Collect thirdperson mesh nodes & bake posed positions + normals via LBS!
        baked_prims = []
        all_pts = []
        used_mats = set()

        for node in nodes:
            if "mesh" not in node:
                continue
            mname = (gltf["meshes"][node["mesh"]].get("name") or node.get("name") or "").lower()
            if "firstperson" in mname:
                continue

            # Precompute skin joint matrices M_joint = world_mats[joint_node] @ IBM[j]
            skin_mats = None
            if "skin" in node:
                skin = gltf["skins"][node["skin"]]
                joints = skin["joints"]
                ibms_raw = _read_accessor(gltf, f, bin_start, skin["inverseBindMatrices"])
                # glTF matrices are column-major -> transpose each 4x4 to row-major!
                ibms = ibms_raw.reshape(-1, 4, 4).transpose(0, 2, 1).astype(np.float64)
                skin_mats = np.empty((len(joints), 4, 4), dtype=np.float64)
                for ji, jn in enumerate(joints):
                    skin_mats[ji] = world_mats[jn] @ ibms[ji]

            mesh = gltf["meshes"][node["mesh"]]
            for prim in mesh.get("primitives", []):
                attrs = prim["attributes"]
                p = _read_accessor(gltf, f, bin_start, attrs["POSITION"]).astype(np.float64)
                nrm = _read_accessor(gltf, f, bin_start, attrs["NORMAL"]).astype(np.float64) if "NORMAL" in attrs else np.tile([0.0, 1.0, 0.0], (len(p), 1))
                uv = _read_accessor(gltf, f, bin_start, attrs["TEXCOORD_0"]).astype(np.float32) if "TEXCOORD_0" in attrs else np.zeros((len(p), 2), dtype=np.float32)
                idx = _read_accessor(gltf, f, bin_start, prim["indices"]).astype(np.uint32)

                if skin_mats is not None and "JOINTS_0" in attrs and "WEIGHTS_0" in attrs:
                    j_idx = _read_accessor(gltf, f, bin_start, attrs["JOINTS_0"]).astype(np.int32)
                    j_wt = _read_accessor(gltf, f, bin_start, attrs["WEIGHTS_0"]).astype(np.float64)
                    # Handle normalized uint8/uint16 weights if present
                    wt_acc = gltf["accessors"][attrs["WEIGHTS_0"]]
                    if wt_acc["componentType"] == 5121:
                        j_wt /= 255.0
                    elif wt_acc["componentType"] == 5123:
                        j_wt /= 65535.0
                    ws = j_wt.sum(axis=1, keepdims=True)
                    j_wt = np.where(ws > 1e-6, j_wt / np.where(ws > 1e-6, ws, 1.0), np.array([[1, 0, 0, 0]]))

                    p_out = np.zeros_like(p)
                    n_out = np.zeros_like(nrm)
                    nj = len(skin_mats)
                    for k in range(4):
                        ik = np.clip(j_idx[:, k], 0, nj - 1)
                        wk = j_wt[:, k:k + 1]
                        Mk = skin_mats[ik]
                        p_out += wk * (np.einsum("nij,nj->ni", Mk[:, :3, :3], p) + Mk[:, :3, 3])
                        n_out += wk * np.einsum("nij,nj->ni", Mk[:, :3, :3], nrm)
                    p = p_out
                    nl = np.linalg.norm(n_out, axis=1, keepdims=True)
                    nrm = n_out / np.where(nl < 1e-6, 1.0, nl)

                mat_i = prim.get("material", 0)
                used_mats.add(mat_i)
                all_pts.append(p)
                baked_prims.append({"p": p, "n": nrm, "uv": uv, "idx": idx, "old_mat": mat_i})

        stacked = np.vstack(all_pts)
        bmin = stacked.min(axis=0)
        bmax = stacked.max(axis=0)
        cx = float((bmin[0] + bmax[0]) * 0.5)
        cz = float((bmin[2] + bmax[2]) * 0.5)
        min_y = float(bmin[1])
        height = max(float(bmax[1] - bmin[1]), 1e-3)
        scale = target_height / height

        # Write clean static posed GLB with compressed 512px JPEG textures
        bin_chunks = bytearray()
        buffer_views, accessors, images, textures_out, materials_out, primitives_out = [], [], [], [], [], []
        img_cache = {}
        mat_remap = {}

        def add_bv(raw: bytes, target=None) -> int:
            while len(bin_chunks) % 4 != 0:
                bin_chunks.append(0)
            off = len(bin_chunks)
            bin_chunks.extend(raw)
            bv = {"buffer": 0, "byteOffset": off, "byteLength": len(raw)}
            if target is not None:
                bv["target"] = target
            id_bv = len(buffer_views)
            buffer_views.append(bv)
            return id_bv

        def copy_tex(old_tex_idx: int) -> int:
            old_img_idx = gltf["textures"][old_tex_idx]["source"]
            if old_img_idx in img_cache:
                return img_cache[old_img_idx]
            img_def = gltf["images"][old_img_idx]
            fp = raw_glb.parent / img_def["uri"]
            im = Image.open(fp)
            if max(im.size) > 512:
                im.thumbnail((512, 512), Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            im.convert("RGB").save(buf, format="JPEG", quality=84, optimize=True)
            bv_i = add_bv(buf.getvalue())
            img_idx = len(images)
            images.append({"bufferView": bv_i, "mimeType": "image/jpeg"})
            tex_idx = len(textures_out)
            textures_out.append({"source": img_idx, "sampler": 0})
            img_cache[old_img_idx] = tex_idx
            return tex_idx

        for old_mi in sorted(used_mats):
            om = gltf["materials"][old_mi]
            opbr = om.get("pbrMetallicRoughness", {})
            npbr = {
                "metallicFactor": opbr.get("metallicFactor", 1.0),
                "roughnessFactor": opbr.get("roughnessFactor", 1.0),
            }
            if "baseColorFactor" in opbr:
                npbr["baseColorFactor"] = opbr["baseColorFactor"]
            for k in ("baseColorTexture", "metallicRoughnessTexture"):
                if k in opbr:
                    npbr[k] = {"index": copy_tex(opbr[k]["index"])}
            nm = {"name": om.get("name", f"m_{old_mi}"), "pbrMetallicRoughness": npbr, "doubleSided": True}
            for k in ("normalTexture", "occlusionTexture", "emissiveTexture"):
                if k in om:
                    nm[k] = {"index": copy_tex(om[k]["index"])}
            if "emissiveFactor" in om:
                nm["emissiveFactor"] = om["emissiveFactor"]
            mat_remap[old_mi] = len(materials_out)
            materials_out.append(nm)

        for bp in baked_prims:
            p_out = np.empty_like(bp["p"], dtype=np.float32)
            p_out[:, 0] = (bp["p"][:, 0] - cx) * scale
            p_out[:, 1] = (bp["p"][:, 1] - min_y) * scale
            p_out[:, 2] = (bp["p"][:, 2] - cz) * scale
            n_out = bp["n"].astype(np.float32)
            uv_out = bp["uv"].astype(np.float32)
            idx_out = bp["idx"]

            acc_p = len(accessors)
            accessors.append({
                "bufferView": add_bv(p_out.tobytes(), 34962), "componentType": 5126, "count": len(p_out), "type": "VEC3",
                "min": p_out.min(axis=0).tolist(), "max": p_out.max(axis=0).tolist(),
            })
            acc_n = len(accessors)
            accessors.append({"bufferView": add_bv(n_out.tobytes(), 34962), "componentType": 5126, "count": len(n_out), "type": "VEC3"})
            acc_uv = len(accessors)
            accessors.append({"bufferView": add_bv(uv_out.tobytes(), 34962), "componentType": 5126, "count": len(uv_out), "type": "VEC2"})

            if len(p_out) < 65535:
                i_bytes = idx_out.astype(np.uint16).tobytes(); ct = 5123
            else:
                i_bytes = idx_out.astype(np.uint32).tobytes(); ct = 5125
            acc_i = len(accessors)
            accessors.append({"bufferView": add_bv(i_bytes, 34963), "componentType": ct, "count": len(idx_out), "type": "SCALAR"})

            primitives_out.append({
                "attributes": {"POSITION": acc_p, "NORMAL": acc_n, "TEXCOORD_0": acc_uv},
                "indices": acc_i,
                "material": mat_remap[bp["old_mat"]],
            })

    bin_bytes = pad4(bytes(bin_chunks), b"\x00")
    out_gltf = {
        "asset": {"version": "2.0", "generator": "NTC-CS2-Agent-Posed"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": out_glb.stem, "mesh": 0}],
        "meshes": [{"name": out_glb.stem, "primitives": primitives_out}],
        "materials": materials_out,
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(bin_bytes)}],
    }
    if images:
        out_gltf["images"] = images
    if textures_out:
        out_gltf["textures"] = textures_out

    json_bytes = pad4(json.dumps(out_gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    with open(out_glb, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)

    span = (bmax - bmin) * scale
    print(f"[OK] {out_glb.name:22s} | {out_glb.stat().st_size / 1024:7.1f} KB | anim={anim_name.split('/')[-1]} | span=({span[0]:.2f},{span[1]:.2f},{span[2]:.2f})")


def main():
    for name, src in CS16_SOURCES:
        if src.exists():
            export_goldsrc_mdl_to_glb(src, OUT_DIR / f"{name}.glb", target_height=1.0)
        else:
            print(f"[MISS] {src}")
    for name in ("cs2_ct", "cs2_t"):
        raw = CS2_RAW_DIR / f"{name}.glb"
        if raw.exists():
            bake_posed_cs2_agent_glb(raw, OUT_DIR / f"{name}.glb", target_height=1.0)
        else:
            print(f"[MISS] {raw}")


if __name__ == "__main__":
    main()
