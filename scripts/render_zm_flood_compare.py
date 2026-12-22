"""
Headless Blender 5.3 renderer for REAL zm_flood.bsp:
Generates pixel-aligned matching-camera Before (CS 1.6 GoldSrc) vs After (NCT CS2 HD PBR) renders
directly from CS2-ZombieCore/maps_port/raw_6413/cstrike/maps/zm_flood.bsp!
"""
import math
import os
import re
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Vector

BSP_PATH = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\maps_port\raw_6413\cstrike\maps\zm_flood.bsp")
WOOD_HD_DIR = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\maps_port\zm_flood_cs2\content\csgo_addons\zm_flood\materials\zm_flood")
OUT_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\public\assets")
OUT_DIR.mkdir(parents=True, exist_ok=True)
TMP_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\scripts\_zm_flood_tmp")
TMP_DIR.mkdir(parents=True, exist_ok=True)

SCALE = 0.025  # 1 GoldSrc unit = 0.025 m (40u = 1m)


def parse_bsp(bsp_path: Path):
    data = bsp_path.read_bytes()
    ver = struct.unpack_from("<i", data, 0)[0]
    assert ver == 30, f"Expected BSP v30, got {ver}"
    lumps = [struct.unpack_from("<ii", data, 4 + i * 8) for i in range(15)]

    toff, _ = lumps[2]
    numtex = struct.unpack_from("<i", data, toff)[0]
    textures = []
    for i in range(numtex):
        rel = struct.unpack_from("<i", data, toff + 4 + i * 4)[0]
        if rel < 0:
            textures.append({"name": f"missing_{i}", "w": 64, "h": 64, "rgb": None})
            continue
        tpos = toff + rel
        tname = data[tpos:tpos + 16].split(b"\x00")[0].decode("latin1")
        w, h, m0, m1, m2, m3 = struct.unpack_from("<6I", data, tpos + 16)
        rgb = None
        if m0 != 0 and w > 0 and h > 0:
            pix_off = tpos + m0
            mip0 = data[pix_off:pix_off + w * h]
            mip3_end = tpos + m3 + (w // 8) * (h // 8)
            pal_off = mip3_end + 2
            pal = data[pal_off:pal_off + 768]
            if len(mip0) == w * h and len(pal) == 768:
                buf = bytearray(w * h * 4)
                for idx, px in enumerate(mip0):
                    buf[idx * 4] = pal[px * 3]
                    buf[idx * 4 + 1] = pal[px * 3 + 1]
                    buf[idx * 4 + 2] = pal[px * 3 + 2]
                    buf[idx * 4 + 3] = 255
                rgb = (w, h, bytes(buf))
        textures.append({"name": tname, "w": max(1, w), "h": max(1, h), "rgb": rgb})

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
        planenum, side, firstedge, numedges, ti, s0, s1, s2, s3, lofs = struct.unpack_from("<HHiHH4Bi", data, foff + i * 20)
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


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_cs16_material(name: str, embedded_rgb=None):
    """Authentic CS 1.6 GoldSrc flat/pixelated look: low-res quantized bricks/stone/water, zero PBR gloss."""
    mat = bpy.data.materials.new(name=f"cs16_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.98
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.02
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")

    # Pixelate UV coordinates like classic 64x64 / 128x128 GoldSrc nearest-neighbor textures
    uv_scale = nt.nodes.new("ShaderNodeVectorMath")
    uv_scale.operation = "SCALE"
    uv_scale.inputs["Scale"].default_value = 28.0 if name != "!cxwaterc" else 16.0
    nt.links.new(tex_coord.outputs["UV"], uv_scale.inputs[0])

    uv_floor = nt.nodes.new("ShaderNodeVectorMath")
    uv_floor.operation = "FLOOR"
    nt.links.new(uv_scale.outputs["Vector"], uv_floor.inputs[0])

    uv_pix = nt.nodes.new("ShaderNodeVectorMath")
    uv_pix.operation = "SCALE"
    uv_pix.inputs["Scale"].default_value = 1.0 / (28.0 if name != "!cxwaterc" else 16.0)
    nt.links.new(uv_floor.outputs["Vector"], uv_pix.inputs[0])

    if embedded_rgb is not None and name == "miwoodfloor01":
        w, h, rgba_bytes = embedded_rgb
        img = bpy.data.images.new(f"raw_{name}", width=w, height=h, alpha=True)
        # Normalize 0..255 -> 0..1 floats
        img.pixels.foreach_set([b / 255.0 for b in rgba_bytes])
        img.pack()
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = img
        tex.interpolation = "Closest"
        nt.links.new(tex_coord.outputs["UV"], tex.inputs["Vector"])
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        return mat

    if name == "!cxwaterc":
        # Classic opaque pixelated turquoise-blue GoldSrc water (slightly self-lit like classic 1.6 water)
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.inputs["Scale"].default_value = 3.2
        wave.inputs["Distortion"].default_value = 3.2
        nt.links.new(uv_pix.outputs["Vector"], wave.inputs["Vector"])
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.25
        ramp.color_ramp.elements[0].color = (0.08, 0.30, 0.42, 1.0)
        ramp.color_ramp.elements[1].position = 0.78
        ramp.color_ramp.elements[1].color = (0.20, 0.56, 0.66, 1.0)
        nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 0.22
        return mat

    if name == "sidelight":
        bsdf.inputs["Base Color"].default_value = (0.95, 0.90, 0.55, 1.0)
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.92, 0.55, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 1.6
        return mat

    # Classic GoldSrc brick / stone / cobble / plaster patterns (pixelated, slightly washed-out & flat)
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.offset = 0.5
    brick.inputs["Mortar Size"].default_value = 0.03
    brick.inputs["Mortar Smooth"].default_value = 0.0

    if name in ("cxbricki", "cxbricketrima", "cstrike_wr7pln", "cxbrickjflr"):
        brick.inputs["Scale"].default_value = 3.2
        brick.inputs["Brick Width"].default_value = 0.52
        brick.inputs["Row Height"].default_value = 0.24
        brick.inputs["Color1"].default_value = (0.42, 0.24, 0.16, 1.0)
        brick.inputs["Color2"].default_value = (0.32, 0.19, 0.13, 1.0)
        brick.inputs["Mortar"].default_value = (0.25, 0.22, 0.19, 1.0)
    elif name in ("cxgroundh", "cxgroundi"):
        brick.inputs["Scale"].default_value = 4.0
        brick.inputs["Brick Width"].default_value = 0.36
        brick.inputs["Row Height"].default_value = 0.26
        brick.inputs["Color1"].default_value = (0.28, 0.27, 0.24, 1.0)
        brick.inputs["Color2"].default_value = (0.21, 0.21, 0.19, 1.0)
        brick.inputs["Mortar"].default_value = (0.14, 0.14, 0.13, 1.0)
    else:  # cxwllc, cxwalltrima
        brick.inputs["Scale"].default_value = 2.4
        brick.inputs["Brick Width"].default_value = 0.65
        brick.inputs["Row Height"].default_value = 0.34
        brick.inputs["Color1"].default_value = (0.44, 0.39, 0.31, 1.0)
        brick.inputs["Color2"].default_value = (0.35, 0.31, 0.24, 1.0)
        brick.inputs["Mortar"].default_value = (0.22, 0.20, 0.17, 1.0)

    nt.links.new(uv_pix.outputs["Vector"], brick.inputs["Vector"])

    # Add coarse pixelated grime noise
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 6.0
    noise.inputs["Detail"].default_value = 2.0
    nt.links.new(uv_pix.outputs["Vector"], noise.inputs["Vector"])

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.32
    nt.links.new(brick.outputs["Color"], mix.inputs[6])
    nt.links.new(noise.outputs["Color"], mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    return mat


def make_cs2_hd_material(name: str):
    """Upgraded CS2 Source 2 PBR material: rich multi-scale normal bump, roughness variation, reflective water."""
    mat = bpy.data.materials.new(name=f"cs2_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")

    # Real 4x HD PBR wood textures from zm_flood_cs2!
    if name == "miwoodfloor01":
        c_path = WOOD_HD_DIR / "miwoodfloor01_hd_color.png"
        n_path = WOOD_HD_DIR / "miwoodfloor01_hd_normal.png"
        r_path = WOOD_HD_DIR / "miwoodfloor01_hd_rough.png"
        if c_path.exists():
            tc = nt.nodes.new("ShaderNodeTexImage")
            tc.image = bpy.data.images.load(str(c_path))
            nt.links.new(tex_coord.outputs["UV"], tc.inputs["Vector"])
            # Richer warm oiled timber tint
            bc = nt.nodes.new("ShaderNodeHueSaturation")
            bc.inputs["Saturation"].default_value = 1.18
            bc.inputs["Value"].default_value = 0.85
            nt.links.new(tc.outputs["Color"], bc.inputs["Color"])
            nt.links.new(bc.outputs["Color"], bsdf.inputs["Base Color"])
        if r_path.exists():
            tr = nt.nodes.new("ShaderNodeTexImage")
            tr.image = bpy.data.images.load(str(r_path))
            tr.image.colorspace_settings.name = "Non-Color"
            nt.links.new(tex_coord.outputs["UV"], tr.inputs["Vector"])
            nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])
        if n_path.exists():
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = bpy.data.images.load(str(n_path))
            tn.image.colorspace_settings.name = "Non-Color"
            nt.links.new(tex_coord.outputs["UV"], tn.inputs["Vector"])
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 1.35
            nt.links.new(tn.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    if name == "!cxwaterc":
        # Source 2 Anubis-style clear reflective rippling canal water!
        bsdf.inputs["Base Color"].default_value = (0.04, 0.24, 0.26, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.055
        bsdf.inputs["IOR"].default_value = 1.333
        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = 0.55
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = 0.85
            bsdf.inputs["Coat Roughness"].default_value = 0.03
        bsdf.inputs["Alpha"].default_value = 0.82

        n1 = nt.nodes.new("ShaderNodeTexNoise")
        n1.inputs["Scale"].default_value = 3.6
        n1.inputs["Detail"].default_value = 8.0
        n1.inputs["Roughness"].default_value = 0.52
        nt.links.new(tex_coord.outputs["Object"], n1.inputs["Vector"])

        n2 = nt.nodes.new("ShaderNodeTexWave")
        n2.wave_type = "RINGS"
        n2.inputs["Scale"].default_value = 1.8
        n2.inputs["Distortion"].default_value = 6.5
        nt.links.new(tex_coord.outputs["Object"], n2.inputs["Vector"])

        mix_h = nt.nodes.new("ShaderNodeMath")
        mix_h.operation = "ADD"
        nt.links.new(n1.outputs["Fac"], mix_h.inputs[0])
        nt.links.new(n2.outputs["Fac"], mix_h.inputs[1])

        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.22
        bump.inputs["Distance"].default_value = 0.04
        nt.links.new(mix_h.outputs["Value"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    if name == "sidelight":
        bsdf.inputs["Base Color"].default_value = (1.0, 0.90, 0.68, 1.0)
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.78, 0.38, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 9.0
        return mat

    # High-detail CS2 Italy / Cobblestone / Anubis PBR procedural bricks & wet stone
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.offset = 0.5
    brick.inputs["Mortar Size"].default_value = 0.022
    brick.inputs["Mortar Smooth"].default_value = 0.18

    noise_fine = nt.nodes.new("ShaderNodeTexNoise")
    noise_fine.inputs["Scale"].default_value = 16.0
    noise_fine.inputs["Detail"].default_value = 10.0
    noise_fine.inputs["Roughness"].default_value = 0.65
    nt.links.new(tex_coord.outputs["UV"], noise_fine.inputs["Vector"])

    noise_macro = nt.nodes.new("ShaderNodeTexNoise")
    noise_macro.inputs["Scale"].default_value = 0.45
    noise_macro.inputs["Detail"].default_value = 5.0
    nt.links.new(tex_coord.outputs["Object"], noise_macro.inputs["Vector"])

    if name in ("cxbricki", "cxbricketrima", "cstrike_wr7pln", "cxbrickjflr"):
        # Italy warm terracotta / aged sandstone brick
        brick.inputs["Scale"].default_value = 3.2
        brick.inputs["Brick Width"].default_value = 0.52
        brick.inputs["Row Height"].default_value = 0.24
        brick.inputs["Color1"].default_value = (0.46, 0.20, 0.12, 1.0)
        brick.inputs["Color2"].default_value = (0.29, 0.13, 0.08, 1.0)
        brick.inputs["Mortar"].default_value = (0.21, 0.18, 0.15, 1.0)
        rough_base = 0.64
        bump_str = 0.72
    elif name in ("cxgroundh", "cxgroundi"):
        # Wet Cobblestone / Anubis stone courtyard (glossy puddles & damp sheen!)
        brick.inputs["Scale"].default_value = 4.2
        brick.inputs["Brick Width"].default_value = 0.34
        brick.inputs["Row Height"].default_value = 0.25
        brick.inputs["Color1"].default_value = (0.24, 0.25, 0.26, 1.0)
        brick.inputs["Color2"].default_value = (0.15, 0.16, 0.17, 1.0)
        brick.inputs["Mortar"].default_value = (0.08, 0.09, 0.09, 1.0)
        rough_base = 0.30  # wet sheen near flooded canal!
        bump_str = 0.75
    else:  # cxwllc, cxwalltrima -> Italy warm limestone / plaster wall
        brick.inputs["Scale"].default_value = 2.4
        brick.inputs["Brick Width"].default_value = 0.64
        brick.inputs["Row Height"].default_value = 0.34
        brick.inputs["Color1"].default_value = (0.48, 0.41, 0.31, 1.0)
        brick.inputs["Color2"].default_value = (0.34, 0.28, 0.21, 1.0)
        brick.inputs["Mortar"].default_value = (0.21, 0.18, 0.15, 1.0)
        rough_base = 0.62
        bump_str = 0.52

    # Slightly warp UV for natural weathered masonry edges
    uv_warp = nt.nodes.new("ShaderNodeMix")
    uv_warp.data_type = "VECTOR"
    uv_warp.inputs["Factor"].default_value = 0.015
    nt.links.new(tex_coord.outputs["UV"], uv_warp.inputs[4])
    nt.links.new(noise_fine.outputs["Color"], uv_warp.inputs[5])
    nt.links.new(uv_warp.outputs[1], brick.inputs["Vector"])

    # Blend macro weathering + AO darkening near waterline (Z close to 0)
    sep_xyz = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tex_coord.outputs["Object"], sep_xyz.inputs["Vector"])
    wet_mask = nt.nodes.new("ShaderNodeMapRange")
    wet_mask.inputs["From Min"].default_value = 0.05
    wet_mask.inputs["From Max"].default_value = 1.6
    wet_mask.inputs["To Min"].default_value = 0.52  # dark wet moss near water!
    wet_mask.inputs["To Max"].default_value = 1.0
    nt.links.new(sep_xyz.outputs["Z"], wet_mask.inputs["Value"])

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = "RGBA"
    mix_col.blend_type = "MULTIPLY"
    mix_col.inputs["Factor"].default_value = 0.85
    nt.links.new(brick.outputs["Color"], mix_col.inputs[6])
    nt.links.new(wet_mask.outputs["Result"], mix_col.inputs[7])

    mix_grime = nt.nodes.new("ShaderNodeMix")
    mix_grime.data_type = "RGBA"
    mix_grime.blend_type = "OVERLAY"
    mix_grime.inputs["Factor"].default_value = 0.28
    nt.links.new(mix_col.outputs[2], mix_grime.inputs[6])
    nt.links.new(noise_macro.outputs["Color"], mix_grime.inputs[7])
    nt.links.new(mix_grime.outputs[2], bsdf.inputs["Base Color"])

    # Roughness variation (wet near waterline, matte mortar, glossy weathered stone)
    rough_map = nt.nodes.new("ShaderNodeMapRange")
    rough_map.inputs["From Min"].default_value = 0.0
    rough_map.inputs["From Max"].default_value = 1.0
    rough_map.inputs["To Min"].default_value = max(0.14, rough_base - 0.22)
    rough_map.inputs["To Max"].default_value = min(0.92, rough_base + 0.22)
    nt.links.new(noise_fine.outputs["Fac"], rough_map.inputs["Value"])
    nt.links.new(rough_map.outputs["Result"], bsdf.inputs["Roughness"])

    # Combined brick mortar + micro surface grain bump
    bump_h = nt.nodes.new("ShaderNodeMath")
    bump_h.operation = "MULTIPLY_ADD"
    bump_h.inputs[1].default_value = 0.72
    nt.links.new(brick.outputs["Fac"], bump_h.inputs[0])
    nt.links.new(noise_fine.outputs["Fac"], bump_h.inputs[2])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = bump_str
    bump.inputs["Distance"].default_value = 0.06
    nt.links.new(bump_h.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def build_map_mesh(textures, verts, texinfos, faces, edges, surfedges, models):
    mesh_verts = []
    mesh_faces = []
    face_uvs = []
    face_mats = []
    mat_names = []
    mat_idx_map = {}

    for m in models:
        for fi in range(m["firstface"], m["firstface"] + m["numfaces"]):
            face = faces[fi]
            ti = texinfos[face["texinfo"]]
            tex = textures[ti["miptex"]]
            tname = tex["name"].lower()
            if tname in ("sky", "clip"):
                continue

            if tname not in mat_idx_map:
                mat_idx_map[tname] = len(mat_names)
                mat_names.append(tname)
            mid = mat_idx_map[tname]

            loop_v = []
            loop_uv = []
            for ei in range(face["firstedge"], face["firstedge"] + face["numedges"]):
                se = surfedges[ei]
                vi = edges[se][0] if se >= 0 else edges[-se][1]
                vx, vy, vz = verts[vi]
                u = (vx * ti["s_vec"][0] + vy * ti["s_vec"][1] + vz * ti["s_vec"][2] + ti["s_off"]) / tex["w"]
                v = -(vx * ti["t_vec"][0] + vy * ti["t_vec"][1] + vz * ti["t_vec"][2] + ti["t_off"]) / tex["h"]
                loop_v.append((vx * SCALE, vy * SCALE, vz * SCALE))
                loop_uv.append((u, v))

            # Skip bottom/side faces of water brush; lift top surface cleanly to Z=6u so zero z-fight with Z=0 ground!
            if tname == "!cxwaterc":
                zs = [p[2] for p in loop_v]
                if max(zs) < 3.0 * SCALE or min(zs) < 3.0 * SCALE:
                    continue
                loop_v = [(x, y, 6.0 * SCALE) for (x, y, z) in loop_v]

            if len(loop_v) < 3:
                continue
            # GoldSrc CW -> Blender CCW
            loop_v.reverse()
            loop_uv.reverse()

            # Ensure water top face normal points strictly UP (+Z)
            if tname == "!cxwaterc":
                p0, p1, p2 = Vector(loop_v[0]), Vector(loop_v[1]), Vector(loop_v[2])
                if (p1 - p0).cross(p2 - p0).z < 0:
                    loop_v.reverse()
                    loop_uv.reverse()

            base_i = len(mesh_verts)
            mesh_verts.extend(loop_v)
            mesh_faces.append(tuple(range(base_i, base_i + len(loop_v))))
            face_uvs.append(loop_uv)
            face_mats.append(mid)

    me = bpy.data.meshes.new("zm_flood_mesh")
    me.from_pydata(mesh_verts, [], mesh_faces)
    # Pre-allocate material slots BEFORE setting poly.material_index (never call materials.clear() later!)
    for mn in mat_names:
        me.materials.append(bpy.data.materials.new(name=f"slot_{mn}"))
    uv_layer = me.uv_layers.new(name="UVMap")
    for poly, uvs, mid in zip(me.polygons, face_uvs, face_mats):
        poly.material_index = mid
        for li, uv in zip(poly.loop_indices, uvs):
            uv_layer.data[li].uv = uv
    me.update()

    obj = bpy.data.objects.new("zm_flood", me)
    bpy.context.collection.objects.link(obj)
    return obj, mat_names


def point_camera(cam_obj, pos_gs, target_gs, lens=24.0):
    p = Vector(pos_gs) * SCALE
    t = Vector(target_gs) * SCALE
    cam_obj.location = p
    direction = t - p
    rot_quat = direction.to_track_quat("-Z", "Y")
    cam_obj.rotation_euler = rot_quat.to_euler()
    cam_obj.data.lens = lens
    cam_obj.data.clip_start = 0.05
    cam_obj.data.clip_end = 500.0


def setup_world_cs16(scene):
    world = bpy.data.worlds.new("World_CS16")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    # Classic GoldSrc flat overcast blue-grey sky
    bg.inputs["Color"].default_value = (0.48, 0.56, 0.64, 1.0)
    bg.inputs["Strength"].default_value = 1.45
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def setup_world_cs2_hd(scene):
    world = bpy.data.worlds.new("World_CS2_HD")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "MULTIPLE_SCATTERING"
    sky.sun_elevation = math.radians(32.0)
    sky.sun_rotation = math.radians(142.0)
    if hasattr(sky, "air_density"):
        sky.air_density = 1.25
    if hasattr(sky, "sun_intensity"):
        sky.sun_intensity = 1.25
    bg.inputs["Strength"].default_value = 0.85
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def main():
    clear_scene()
    scene = bpy.context.scene

    # Use Cycles CPU with denoising (fast at 1280x720 48 samples -> ~8s, super crisp reflections & shadows!)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 88

    textures, verts, texinfos, faces, edges, surfedges, models = parse_bsp(BSP_PATH)
    tex_by_name = {t["name"].lower(): t["rgb"] for t in textures}
    obj, mat_names = build_map_mesh(textures, verts, texinfos, faces, edges, surfedges, models)

    # Camera looking across the iconic flooded courtyard, brick archway & wooden hold tunnel!
    cam_data = bpy.data.cameras.new("CompareCam")
    cam_obj = bpy.data.objects.new("CompareCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    # Raycast-verified open-sky flooded courtyard vantage: sees water canal, brick arches, AND iconic wooden hold tunnel!
    point_camera(cam_obj, (590, -1380, 135), (1380, -1220, 98), lens=22.0)

    # =========================
    # PASS 1: CS 1.6 GOLDSRC
    # =========================
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.35
    setup_world_cs16(scene)

    # Flat uniform light (classic GoldSrc radiosity feel, soft flat shadows)
    sun16 = bpy.data.lights.new("Sun16", type="SUN")
    sun16.energy = 1.65
    sun16.angle = math.radians(42.0)
    sun16.color = (1.0, 0.98, 0.92)
    sun16_obj = bpy.data.objects.new("Sun16", sun16)
    sun16_obj.rotation_euler = (math.radians(38), math.radians(12), math.radians(-35))
    bpy.context.collection.objects.link(sun16_obj)

    for idx_m, mn in enumerate(mat_names):
        obj.data.materials[idx_m] = make_cs16_material(mn, tex_by_name.get(mn))

    scene.cycles.samples = 18
    scene.render.filepath = str(OUT_DIR / "zm_flood_cs16.webp")
    bpy.ops.render.render(write_still=True)
    print("[OK] Rendered zm_flood_cs16.webp")

    # =========================
    # PASS 2: NCT CS2 HD PBR
    # =========================
    bpy.data.objects.remove(sun16_obj, do_unlink=True)
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        scene.view_settings.look = "None"
    scene.view_settings.exposure = -0.35
    setup_world_cs2_hd(scene)

    # Crisp golden-hour Source 2 directional sun angled into the flooded courtyard!
    sun2 = bpy.data.lights.new("SunCS2", type="SUN")
    sun2.energy = 4.6
    sun2.angle = math.radians(1.5)
    sun2.color = (1.0, 0.89, 0.72)
    sun2_obj = bpy.data.objects.new("SunCS2", sun2)
    sun2_obj.rotation_euler = (math.radians(44), math.radians(15), math.radians(-52))
    bpy.context.collection.objects.link(sun2_obj)

    # Warm accent lights at the real BSP sidelight locations!
    for idx, pos in enumerate([(1040, -148, 388), (1040, -532, 448), (1860, -1280, 97), (1460, -1320, 110)]):
        pt = bpy.data.lights.new(f"Lantern_{idx}", type="POINT")
        pt.energy = 1100.0
        pt.color = (1.0, 0.72, 0.36)
        pt.shadow_soft_size = 0.35
        pto = bpy.data.objects.new(f"Lantern_{idx}", pt)
        pto.location = Vector(pos) * SCALE
        bpy.context.collection.objects.link(pto)

    for idx_m, mn in enumerate(mat_names):
        obj.data.materials[idx_m] = make_cs2_hd_material(mn)

    scene.cycles.samples = 42
    scene.render.filepath = str(OUT_DIR / "zm_flood_cs2_hd.webp")
    bpy.ops.render.render(write_still=True)
    print("[OK] Rendered zm_flood_cs2_hd.webp")


if __name__ == "__main__":
    main()
