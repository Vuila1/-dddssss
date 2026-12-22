"""
Export REAL CS 1.6 GoldSrc (.mdl v10) characters & old zombies + cleaned/compressed CS2 CT & T
into compact binary .glb files for the synchronized 360° zm_flood Dual-Map Comparator!

Outputs in public/models/:
  - cs16_ct.glb          (CS 1.6 urban.mdl - posed at idle sequence frame 0!)
  - cs16_t.glb           (CS 1.6 terror.mdl - posed at idle sequence frame 0!)
  - cs16_zm_boomer.glb   (CS 1.6 originxman2030.mdl - retro Minh Beo / Heavy Zombie!)
  - cs16_zm_china.glb    (CS 1.6 china.mdl - retro China Zombie!)
  - cs16_zm_stamper.glb  (CS 1.6 zm_undertaker.mdl - retro Stamper!)
  - cs2_ct.glb           (CS2 ctm_sas thirdperson body + gloves + defusekit, compressed!)
  - cs2_t.glb            (CS2 tm_phoenix thirdperson body + gloves, compressed!)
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
    """GoldSrc AngleQuaternion / AngleMatrix: pitch(Y?), roll(X), yaw(Z) -> Rz * Ry * Rx."""
    cx, sx = math.cos(rx), math.sin(rx)
    cy, sy = math.cos(ry), math.sin(ry)
    cz, sz = math.cos(rz), math.sin(rz)
    return np.array([
        [cy * cz, sx * sy * cz - cx * sz, cx * sy * cz + sx * sz],
        [cy * sz, sx * sy * sz + cx * cz, cx * sy * sz - sx * cz],
        [-sy,     sx * cy,                cx * cy],
    ], dtype=np.float64)


def decode_rle_frame0(data: bytes, offset: int) -> int:
    """Decode frame 0 signed short value from GoldSrc mstudioanimvalue_t RLE stream."""
    valid, total = struct.unpack_from("<BB", data, offset)
    if valid == 0:
        return 0
    return struct.unpack_from("<h", data, offset + 2)[0]


def parse_goldsrc_mdl(mdl_path: Path):
    """Parse GoldSrc MDL v10 (IDST) geometry, embedded palette textures, and idle sequence pose!"""
    data = mdl_path.read_bytes()
    magic, version = struct.unpack_from("<4si", data, 0)
    assert magic == b"IDST" and version == 10, f"Not GoldSrc MDL v10: {magic} {version}"

    # Exact studiohdr_t offsets (id:0, ver:4, name:8..72, len:72, 5xVec3:76..136, flags:136):
    numbones, boneindex = struct.unpack_from("<ii", data, 140)
    numseq, seqindex = struct.unpack_from("<ii", data, 164)
    numtextures, textureindex, texturedataindex = struct.unpack_from("<iii", data, 180)
    numskinref, numskinfamilies, skinindex = struct.unpack_from("<iii", data, 192)
    numbodyparts, bodypartindex = struct.unpack_from("<ii", data, 204)

    # Check if textures are in a sibling *T.mdl file (common in GoldSrc!)
    tex_data = data
    if numtextures == 0:
        t_path = mdl_path.with_name(mdl_path.stem + "T.mdl")
        if not t_path.exists():
            t_path = mdl_path.with_name(mdl_path.stem + "t.mdl")
        if t_path.exists():
            tex_data = t_path.read_bytes()
            numtextures, textureindex, texturedataindex = struct.unpack_from("<iii", tex_data, 180)
            numskinref, numskinfamilies, skinindex = struct.unpack_from("<iii", tex_data, 192)

    # Read bones (mstudiobone_t = 112 bytes)
    bones = []
    for i in range(numbones):
        bo = boneindex + i * 112
        bname = data[bo:bo + 32].split(b"\x00")[0].decode("latin1")
        parent, flags = struct.unpack_from("<ii", data, bo + 32)
        vals = struct.unpack_from("<6f", data, bo + 64)   # pos(3), rot(3)
        scales = struct.unpack_from("<6f", data, bo + 88)  # pos_scale(3), rot_scale(3)
        bones.append({
            "name": bname,
            "parent": parent,
            "pos": np.array(vals[0:3], dtype=np.float64),
            "rot": np.array(vals[3:6], dtype=np.float64),
            "pos_scale": np.array(scales[0:3], dtype=np.float64),
            "rot_scale": np.array(scales[3:6], dtype=np.float64),
        })

    # Choose best standing idle sequence (prefer 'idle1', 'idle', 'ref_aim_rifle', else seq 0)
    best_seq_idx = 0
    best_priority = 99
    for si in range(numseq):
        so = seqindex + si * 176
        label = data[so:so + 32].split(b"\x00")[0].decode("latin1").lower()
        seqgroup = struct.unpack_from("<i", data, so + 104)[0]
        if seqgroup != 0:
            continue
        if label in ("idle1", "idle", "dummy", "ref_aim_knife", "ref_aim_rifle", "ref_aim_mp5"):
            prio = ["idle1", "idle", "ref_aim_knife", "ref_aim_mp5", "ref_aim_rifle", "dummy"].index(label)
            if prio < best_priority:
                best_priority = prio
                best_seq_idx = si

    # Compute local bone transforms from chosen sequence frame 0!
    local_pos = [b["pos"].copy() for b in bones]
    local_rot = [b["rot"].copy() for b in bones]
    if numseq > 0:
        so = seqindex + best_seq_idx * 176
        seqgroup = struct.unpack_from("<i", data, so + 104)[0]
        animindex = struct.unpack_from("<i", data, so + 60)[0]
        if seqgroup == 0 and animindex > 0 and animindex < len(data):
            for bi in range(numbones):
                ao = animindex + bi * 12
                offs = struct.unpack_from("<6H", data, ao)
                for ch in range(3):
                    if offs[ch] != 0:
                        local_pos[bi][ch] += decode_rle_frame0(data, ao + offs[ch]) * bones[bi]["pos_scale"][ch]
                for ch in range(3):
                    if offs[3 + ch] != 0:
                        local_rot[bi][ch] += decode_rle_frame0(data, ao + offs[3 + ch]) * bones[bi]["rot_scale"][ch]

    # Build world bone matrices (4x4)
    bone_mats = [np.eye(4, dtype=np.float64) for _ in range(numbones)]
    for bi, b in enumerate(bones):
        m = np.eye(4, dtype=np.float64)
        m[:3, :3] = euler_to_mat3(local_rot[bi][0], local_rot[bi][1], local_rot[bi][2])
        m[:3, 3] = local_pos[bi]
        if b["parent"] >= 0:
            bone_mats[bi] = bone_mats[b["parent"]] @ m
        else:
            bone_mats[bi] = m

    # Read textures (mstudiotexture_t = 80 bytes)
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

    # Skin table (skinref -> texture index)
    skinref = []
    if numskinref > 0 and skinindex > 0:
        skinref = list(struct.unpack_from(f"<{numskinref}h", tex_data, skinindex))

    # Read bodyparts (mstudiobodyparts_t = 76 bytes), submodel 0 of each bodypart!
    by_tex = {}
    for bpi in range(numbodyparts):
        bpo = bodypartindex + bpi * 76
        nummodels, base, modelindex = struct.unpack_from("<3i", data, bpo + 64)
        if nummodels <= 0:
            continue
        # Submodel 0 (mstudiomodel_t = 112 bytes)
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

        # Skin all vertices & normals into posed GoldSrc Z-up space!
        verts_posed = np.empty_like(verts_raw, dtype=np.float32)
        for vi in range(numverts):
            bm = bone_mats[int(vert_bones[vi])]
            v = verts_raw[vi]
            verts_posed[vi] = (bm[:3, :3] @ v + bm[:3, 3]).astype(np.float32)

        norms_posed = np.empty_like(norms_raw, dtype=np.float32)
        for ni in range(numnorms):
            bm = bone_mats[int(norm_bones[ni])]
            nv = bm[:3, :3] @ norms_raw[ni]
            nl = float(np.linalg.norm(nv))
            norms_posed[ni] = (nv / nl if nl > 1e-6 else np.array([0.0, 0.0, 1.0])).astype(np.float32)

        # Parse meshes (mstudiomesh_t = 20 bytes)
        for msi in range(nummesh):
            mso = meshindex + msi * 20
            numtris, triindex, skinref_idx, m_numnorms, m_normindex = struct.unpack_from("<5i", data, mso)
            tex_i = skinref[skinref_idx] if skinref_idx < len(skinref) else skinref_idx
            if tex_i < 0 or tex_i >= len(textures):
                continue
            tex = textures[tex_i]
            inv_w = 1.0 / tex["w"]
            inv_h = 1.0 / tex["h"]
            bucket = by_tex.setdefault(tex_i, {"p": [], "n": [], "uv": []})

            # GoldSrc tricmds: short count (>0 triangle strip, <0 triangle fan, 0 end)
            # followed by |count| * 4 shorts: (vertindex, normindex, s, t)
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
                    p3 = verts_posed[vi]
                    n3 = norms_posed[ni]
                    cmd_verts.append((p3, n3, (s * inv_w, t * inv_h)))
                if is_fan:
                    for k in range(1, n_v - 1):
                        for a, b, c in [(cmd_verts[0], cmd_verts[k + 1], cmd_verts[k])]:
                            for item in (a, b, c):
                                bucket["p"].append(item[0])
                                bucket["n"].append(item[1])
                                bucket["uv"].append(item[2])
                else:
                    for k in range(n_v - 2):
                        if k % 2 == 0:
                            tri = (cmd_verts[k], cmd_verts[k + 2], cmd_verts[k + 1])
                        else:
                            tri = (cmd_verts[k], cmd_verts[k + 1], cmd_verts[k + 2])
                        for item in tri:
                            bucket["p"].append(item[0])
                            bucket["n"].append(item[1])
                            bucket["uv"].append(item[2])

    return textures, by_tex


def export_goldsrc_mdl_to_glb(mdl_path: Path, out_glb: Path, target_height: float = 1.0):
    textures, by_tex = parse_goldsrc_mdl(mdl_path)
    if not by_tex:
        print(f"[SKIP] {mdl_path.name}: no geometry")
        return

    # GoldSrc Z-up (+X front, +Z up, +Y left) -> glTF Y-up (+Z front, +Y up, +X right):
    # (x, y, z) -> (-y, z, x) [det = +1]!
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
    scale = target_height / height  # feet at Y=0, head at Y=target_height!

    bin_chunks = bytearray()
    buffer_views = []
    accessors = []
    images = []
    textures_gl = []
    materials = []
    primitives = []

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
        materials.append({
            "name": f"cs16_{textures[ti]['name']}",
            "pbrMetallicRoughness": pbr,
            "doubleSided": True,
        })
        primitives.append({
            "attributes": {"POSITION": acc_p, "NORMAL": acc_n, "TEXCOORD_0": acc_uv},
            "material": mat_idx,
        })

    bin_bytes = pad4(bytes(bin_chunks), b"\x00")
    gltf = {
        "asset": {"version": "2.0", "generator": "NTC-GoldSrc-MDL-Exporter"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": out_glb.stem, "mesh": 0}],
        "meshes": [{"name": out_glb.stem, "primitives": primitives}],
        "materials": materials,
        "samplers": [{"magFilter": 9728, "minFilter": 9984, "wrapS": 10497, "wrapT": 10497}],  # Nearest pixel-art CS 1.6!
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

    print(f"[OK] {out_glb.name:22s} | {out_glb.stat().st_size / 1024:7.1f} KB | mats={len(materials)}")


def clean_and_compress_cs2_agent_glb(raw_glb: Path, out_glb: Path, target_height: float = 1.0):
    """
    Take ValveResourceFormat-exported CS2 agent .glb (which has firstperson_sleeves + thirdperson_body + huge PNGs),
    strip ALL firstperson_* meshes, re-center feet at Y=0 with height=target_height facing +Z,
    and compress embedded PNG textures to crisp 512px JPEG so web load stays tiny & fast!
    """
    raw = raw_glb.read_bytes()
    magic, ver, total = struct.unpack_from("<III", raw, 0)
    jlen, jtype = struct.unpack_from("<II", raw, 12)
    gltf = json.loads(raw[20:20 + jlen].decode("utf-8"))
    blen, btype = struct.unpack_from("<II", raw, 20 + jlen)
    bin_in = raw[28 + jlen:28 + jlen + blen]

    # Identify thirdperson meshes only (exclude firstperson_* arms/sleeves!)
    keep_mesh_indices = set()
    for mi, mesh in enumerate(gltf.get("meshes", [])):
        mname = (mesh.get("name") or "").lower()
        if "firstperson" in mname:
            continue
        keep_mesh_indices.add(mi)

    # Filter nodes so only thirdperson mesh nodes are rendered (remove skins & firstperson nodes)
    nodes = gltf.get("nodes", [])
    keep_nodes = []
    for ni, node in enumerate(nodes):
        if "mesh" in node and node["mesh"] in keep_mesh_indices:
            n_copy = {"name": node.get("name", f"n_{ni}"), "mesh": node["mesh"]}
            keep_nodes.append(n_copy)

    # Read POSITION accessors of kept meshes to compute feet Y and scale
    all_pts = []
    for node in keep_nodes:
        mesh = gltf["meshes"][node["mesh"]]
        for prim in mesh.get("primitives", []):
            # Drop skinning attributes so static standing bind-pose renders cleanly without skeleton overhead
            prim["attributes"].pop("JOINTS_0", None)
            prim["attributes"].pop("WEIGHTS_0", None)
            acc = gltf["accessors"][prim["attributes"]["POSITION"]]
            bv = gltf["bufferViews"][acc["bufferView"]]
            off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
            stride = bv.get("byteStride", 12)
            cnt = acc["count"]
            if stride == 12:
                pts = np.frombuffer(bin_in, dtype=np.float32, count=cnt * 3, offset=off).reshape(-1, 3)
            else:
                pts = np.array([struct.unpack_from("<3f", bin_in, off + k * stride) for k in range(cnt)], dtype=np.float32)
            all_pts.append(pts)

    stacked = np.vstack(all_pts)
    bmin = stacked.min(axis=0)
    bmax = stacked.max(axis=0)
    cx = float((bmin[0] + bmax[0]) * 0.5)
    cz = float((bmin[2] + bmax[2]) * 0.5)
    min_y = float(bmin[1])
    height = max(float(bmax[1] - bmin[1]), 1e-3)
    scale = target_height / height

    # Wrap kept nodes under a root normalization node (feet at Y=0, height=target_height!)
    root_idx = len(keep_nodes)
    keep_nodes.append({
        "name": out_glb.stem,
        "children": list(range(len(keep_nodes))),
        "translation": [-cx * scale, -min_y * scale, -cz * scale],
        "scale": [scale, scale, scale],
    })

    # Re-encode only images referenced by kept meshes' materials to crisp 512px JPEG!
    used_mats = set()
    for node in keep_nodes[:-1]:
        for prim in gltf["meshes"][node["mesh"]].get("primitives", []):
            if "material" in prim:
                used_mats.add(prim["material"])

    used_texs = set()
    for mi in used_mats:
        mat = gltf["materials"][mi]
        pbr = mat.get("pbrMetallicRoughness", {})
        for k in ("baseColorTexture", "metallicRoughnessTexture"):
            if k in pbr:
                used_texs.add(pbr[k]["index"])
        for k in ("normalTexture", "occlusionTexture", "emissiveTexture"):
            if k in mat:
                used_texs.add(mat[k]["index"])

    used_imgs = set()
    for ti in used_texs:
        used_imgs.add(gltf["textures"][ti]["source"])

    # Rebuild binary buffer: copy geometry bufferViews referenced by kept meshes + recompressed used images
    new_bin = bytearray()
    new_bvs = []
    old_to_new_bv = {}

    def copy_old_bv(old_idx: int) -> int:
        if old_idx in old_to_new_bv:
            return old_to_new_bv[old_idx]
        bv = gltf["bufferViews"][old_idx]
        off = bv.get("byteOffset", 0)
        ln = bv["byteLength"]
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        new_off = len(new_bin)
        new_bin.extend(bin_in[off:off + ln])
        nbv = {"buffer": 0, "byteOffset": new_off, "byteLength": ln}
        if "byteStride" in bv:
            nbv["byteStride"] = bv["byteStride"]
        if "target" in bv:
            nbv["target"] = bv["target"]
        nid = len(new_bvs)
        new_bvs.append(nbv)
        old_to_new_bv[old_idx] = nid
        return nid

    # Collect geometry accessors
    used_accs = set()
    for node in keep_nodes[:-1]:
        for prim in gltf["meshes"][node["mesh"]].get("primitives", []):
            if "indices" in prim:
                used_accs.add(prim["indices"])
            for acc_i in prim["attributes"].values():
                used_accs.add(acc_i)

    for acc_i in used_accs:
        acc = gltf["accessors"][acc_i]
        acc["bufferView"] = copy_old_bv(acc["bufferView"])

    # Compress used images (supports both external URI files from VRF and embedded bufferViews)
    new_images = []
    old_to_new_img = {}
    for ii in sorted(used_imgs):
        img_def = gltf["images"][ii]
        if "uri" in img_def and not img_def["uri"].startswith("data:"):
            fp = raw_glb.parent / img_def["uri"]
            im = Image.open(fp)
        else:
            bv = gltf["bufferViews"][img_def["bufferView"]]
            raw_img = bin_in[bv.get("byteOffset", 0):bv.get("byteOffset", 0) + bv["byteLength"]]
            im = Image.open(io.BytesIO(raw_img))
        if max(im.size) > 512:
            im.thumbnail((512, 512), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.convert("RGB").save(buf, format="JPEG", quality=84, optimize=True)
        cbytes = buf.getvalue()
        while len(new_bin) % 4 != 0:
            new_bin.append(0)
        new_off = len(new_bin)
        new_bin.extend(cbytes)
        nbv_idx = len(new_bvs)
        new_bvs.append({"buffer": 0, "byteOffset": new_off, "byteLength": len(cbytes)})
        old_to_new_img[ii] = len(new_images)
        new_images.append({"bufferView": nbv_idx, "mimeType": "image/jpeg"})

    # Remap ONLY kept textures (drop unused textures so glTF stays valid & clean)
    old_to_new_tex = {}
    new_textures = []
    for ti in sorted(used_texs):
        t = dict(gltf["textures"][ti])
        t["source"] = old_to_new_img[t["source"]]
        old_to_new_tex[ti] = len(new_textures)
        new_textures.append(t)

    # Remap materials to new texture indices
    for mi in used_mats:
        mat = gltf["materials"][mi]
        pbr = mat.get("pbrMetallicRoughness", {})
        for k in ("baseColorTexture", "metallicRoughnessTexture"):
            if k in pbr:
                pbr[k]["index"] = old_to_new_tex[pbr[k]["index"]]
        for k in ("normalTexture", "occlusionTexture", "emissiveTexture"):
            if k in mat:
                mat[k]["index"] = old_to_new_tex[mat[k]["index"]]

    # Prune skins/animations and save clean compact GLB
    gltf["nodes"] = keep_nodes
    gltf["scenes"] = [{"nodes": [root_idx]}]
    gltf["scene"] = 0
    gltf.pop("skins", None)
    gltf.pop("animations", None)
    gltf["images"] = new_images
    gltf["textures"] = new_textures
    gltf["bufferViews"] = new_bvs
    bin_bytes = pad4(bytes(new_bin), b"\x00")
    gltf["buffers"] = [{"byteLength": len(bin_bytes)}]

    json_bytes = pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), b" ")
    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    with open(out_glb, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        f.write(bin_bytes)

    span = (bmax - bmin) * scale
    print(f"[OK] {out_glb.name:22s} | {out_glb.stat().st_size / 1024:7.1f} KB | nodes={len(keep_nodes)-1} | imgs={len(new_images)} | span=({span[0]:.2f},{span[1]:.2f},{span[2]:.2f})")


def main():
    for name, src in CS16_SOURCES:
        if src.exists():
            export_goldsrc_mdl_to_glb(src, OUT_DIR / f"{name}.glb", target_height=1.0)
        else:
            print(f"[MISS] {src}")
    for name in ("cs2_ct", "cs2_t"):
        raw = CS2_RAW_DIR / f"{name}.glb"
        if raw.exists():
            clean_and_compress_cs2_agent_glb(raw, OUT_DIR / f"{name}.glb", target_height=1.0)
        else:
            print(f"[MISS] {raw}")


if __name__ == "__main__":
    main()
