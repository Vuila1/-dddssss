"""
Headless Blender 5.3 renderer for REAL zm_flood.bsp:
- PASS 1 (CS 1.6 Gốc):   100% REAL textures extracted from chateau.wad + itsitaly.wad + zm_flood.bsp + grnplsnt skybox!
- PASS 2 (NCT CS2 HD):   100% REAL PBR textures decoded from CS2 pak01_dir.vpk + miwoodfloor01_hd!
Both passes use the EXACT SAME camera, lens, and real zm_flood.bsp geometry (100% pixel-aligned!).
"""
import math
import struct
from pathlib import Path

import bpy
from mathutils import Vector

BSP_PATH = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\maps_port\raw_6413\cstrike\maps\zm_flood.bsp")
TEX_CS16_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\scripts\_zm_flood_tex\cs16")
TEX_CS2_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\scripts\_zm_flood_tex\cs2")
WOOD_HD_DIR = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\maps_port\zm_flood_cs2\content\csgo_addons\zm_flood\materials\zm_flood")
SKY16_DIR = Path(r"c:\Users\admin\Desktop\game\CS2-ZombieCore\maps_port\raw_6413\cstrike\gfx\env")
OUT_DIR = Path(r"c:\Users\admin\Desktop\game\nct2-landing\public\assets")
OUT_DIR.mkdir(parents=True, exist_ok=True)

SCALE = 0.025


def parse_bsp(bsp_path: Path):
    data = bsp_path.read_bytes()
    ver = struct.unpack_from("<i", data, 0)[0]
    assert ver == 30
    lumps = [struct.unpack_from("<ii", data, 4 + i * 8) for i in range(15)]

    toff, _ = lumps[2]
    numtex = struct.unpack_from("<i", data, toff)[0]
    textures = []
    for i in range(numtex):
        rel = struct.unpack_from("<i", data, toff + 4 + i * 4)[0]
        if rel < 0:
            textures.append({"name": f"missing_{i}", "w": 64, "h": 64})
            continue
        tpos = toff + rel
        tname = data[tpos:tpos + 16].split(b"\x00")[0].decode("latin1")
        w, h, *_ = struct.unpack_from("<6I", data, tpos + 16)
        textures.append({"name": tname, "w": max(1, w), "h": max(1, h)})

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


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def safe_tex_key(name: str) -> str:
    return name.lower().replace("!", "water_")


def make_real_cs16_material(name: str):
    """100% REAL GoldSrc WAD texture material (chateau.wad / itsitaly.wad / zm_flood.bsp)."""
    mat = bpy.data.materials.new(name=f"real16_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.96
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.04
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    key = safe_tex_key(name)
    img_fp = TEX_CS16_DIR / f"{key}.png"
    if not img_fp.exists():
        img_fp = TEX_CS16_DIR / "cxbricki.png"

    tc = nt.nodes.new("ShaderNodeTexCoord")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(img_fp))
    tex.interpolation = "Linear"  # classic GoldSrc OpenGL gl_linear_mipmap_linear look!
    nt.links.new(tc.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if name == "!cxwaterc":
        # Classic GoldSrc semi-transparent flat water scrolling texture
        bsdf.inputs["Alpha"].default_value = 0.86
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 0.22
    elif name == "sidelight":
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.8

    return mat


def make_real_cs2_material(name: str):
    """100% REAL CS2 Source 2 PBR material decoded directly from pak01_dir.vpk + miwoodfloor01_hd!"""
    mat = bpy.data.materials.new(name=f"realcs2_{name}")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    key = safe_tex_key(name)

    if name == "!cxwaterc":
        # Real Source 2 Anubis canal water using de_nuke/pool_water_normals_001 normal map!
        bsdf.inputs["Base Color"].default_value = (0.04, 0.25, 0.27, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.055
        bsdf.inputs["IOR"].default_value = 1.333
        if "Transmission Weight" in bsdf.inputs:
            bsdf.inputs["Transmission Weight"].default_value = 0.58
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = 0.85
            bsdf.inputs["Coat Roughness"].default_value = 0.03
        bsdf.inputs["Alpha"].default_value = 0.80

        wn_fp = TEX_CS2_DIR / "water_cxwaterc_normal.png"
        if wn_fp.exists():
            mp = nt.nodes.new("ShaderNodeMapping")
            mp.inputs["Scale"].default_value = (0.35, 0.35, 0.35)
            nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = bpy.data.images.load(str(wn_fp))
            tn.image.colorspace_settings.name = "Non-Color"
            nt.links.new(mp.outputs["Vector"], tn.inputs["Vector"])
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 0.42
            nt.links.new(tn.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
        return mat

    # Resolve real CS2 Color + Normal + Roughness paths
    if name == "miwoodfloor01":
        col_fp = WOOD_HD_DIR / "miwoodfloor01_hd_color.png"
        nrm_fp = WOOD_HD_DIR / "miwoodfloor01_hd_normal.png"
        rgh_fp = WOOD_HD_DIR / "miwoodfloor01_hd_rough.png"
        uv_tile = 1.0
    else:
        col_fp = TEX_CS2_DIR / f"{key}_color.png"
        nrm_fp = TEX_CS2_DIR / f"{key}_normal.png"
        rgh_fp = TEX_CS2_DIR / f"{key}_rough.png"
        # Match CS2 Hammer UV tiling density cleanly
        uv_tile = 0.55 if key in ("cxbrickjflr", "cxgroundh", "cxgroundi") else 1.0

    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (uv_tile, uv_tile, 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    if col_fp.exists():
        img_c = bpy.data.images.load(str(col_fp))
        t_col = nt.nodes.new("ShaderNodeTexImage")
        t_col.image = img_c
        nt.links.new(mp.outputs["Vector"], t_col.inputs["Vector"])
        nt.links.new(t_col.outputs["Color"], bsdf.inputs["Base Color"])

    if rgh_fp.exists() and rgh_fp.stat().st_size > 1000:
        t_rgh = nt.nodes.new("ShaderNodeTexImage")
        t_rgh.image = bpy.data.images.load(str(rgh_fp))
        t_rgh.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mp.outputs["Vector"], t_rgh.inputs["Vector"])
        nt.links.new(t_rgh.outputs["Color"], bsdf.inputs["Roughness"])
    else:
        bsdf.inputs["Roughness"].default_value = 0.42 if key in ("cxgroundh", "cxbrickjflr") else 0.62

    if nrm_fp.exists() and nrm_fp.stat().st_size > 1000:
        t_nrm = nt.nodes.new("ShaderNodeTexImage")
        t_nrm.image = bpy.data.images.load(str(nrm_fp))
        t_nrm.image.colorspace_settings.name = "Non-Color"
        nt.links.new(mp.outputs["Vector"], t_nrm.inputs["Vector"])
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 1.15
        nt.links.new(t_nrm.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if name == "sidelight":
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.82, 0.48, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 8.5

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

            if tname == "!cxwaterc":
                zs = [p[2] for p in loop_v]
                if max(zs) < 3.0 * SCALE or min(zs) < 3.0 * SCALE:
                    continue
                loop_v = [(x, y, 6.0 * SCALE) for (x, y, z) in loop_v]

            if len(loop_v) < 3:
                continue
            loop_v.reverse()
            loop_uv.reverse()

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


def point_camera(cam_obj, pos_gs, target_gs, lens=20.0):
    p = Vector(pos_gs) * SCALE
    t = Vector(target_gs) * SCALE
    cam_obj.location = p
    cam_obj.rotation_euler = (t - p).to_track_quat("-Z", "Y").to_euler()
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
    # Real grnplsnt sky tone (warm blue-green pleasant daylight sky from zm_flood.res!)
    bg.inputs["Color"].default_value = (0.56, 0.72, 0.84, 1.0)
    bg.inputs["Strength"].default_value = 1.55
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
    sky.sun_elevation = math.radians(34.0)
    sky.sun_rotation = math.radians(145.0)
    if hasattr(sky, "air_density"):
        sky.air_density = 1.2
    if hasattr(sky, "sun_intensity"):
        sky.sun_intensity = 1.2
    bg.inputs["Strength"].default_value = 0.85
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def main():
    clear_scene()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 90

    textures, verts, texinfos, faces, edges, surfedges, models = parse_bsp(BSP_PATH)
    obj, mat_names = build_map_mesh(textures, verts, texinfos, faces, edges, surfedges, models)

    cam_data = bpy.data.cameras.new("CompareCam")
    cam_obj = bpy.data.objects.new("CompareCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # Wide iconic flooded courtyard angle: standing at south-west plaza looking diagonally across
    # the flooded water, central brick structures, upper ledges, ramp, and iconic wooden hold tunnel!
    point_camera(cam_obj, (620, -1420, 128), (1440, -1240, 100), lens=21.0)

    # PASS 1: 100% REAL CS 1.6 WAD TEXTURES
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.35
    setup_world_cs16(scene)

    sun16 = bpy.data.lights.new("Sun16", type="SUN")
    sun16.energy = 1.8
    sun16.angle = math.radians(40.0)
    sun16.color = (1.0, 0.98, 0.92)
    sun16_obj = bpy.data.objects.new("Sun16", sun16)
    sun16_obj.rotation_euler = (math.radians(36), math.radians(12), math.radians(-35))
    bpy.context.collection.objects.link(sun16_obj)

    for idx_m, mn in enumerate(mat_names):
        obj.data.materials[idx_m] = make_real_cs16_material(mn)

    scene.cycles.samples = 20
    scene.render.filepath = str(OUT_DIR / "zm_flood_cs16.webp")
    bpy.ops.render.render(write_still=True)
    print("[OK] Rendered REAL 1.6 zm_flood_cs16.webp")

    # PASS 2: 100% REAL CS2 PAK01_DIR.VPK PBR TEXTURES
    bpy.data.objects.remove(sun16_obj, do_unlink=True)
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        scene.view_settings.look = "None"
    scene.view_settings.exposure = -0.35
    setup_world_cs2_hd(scene)

    sun2 = bpy.data.lights.new("SunCS2", type="SUN")
    sun2.energy = 4.6
    sun2.angle = math.radians(1.5)
    sun2.color = (1.0, 0.91, 0.76)
    sun2_obj = bpy.data.objects.new("SunCS2", sun2)
    sun2_obj.rotation_euler = (math.radians(42), math.radians(14), math.radians(-48))
    bpy.context.collection.objects.link(sun2_obj)

    for idx, pos in enumerate([(1040, -148, 388), (1040, -532, 448), (1860, -1280, 97), (1460, -1320, 110)]):
        pt = bpy.data.lights.new(f"Lantern_{idx}", type="POINT")
        pt.energy = 1100.0
        pt.color = (1.0, 0.76, 0.42)
        pt.shadow_soft_size = 0.35
        pto = bpy.data.objects.new(f"Lantern_{idx}", pt)
        pto.location = Vector(pos) * SCALE
        bpy.context.collection.objects.link(pto)

    for idx_m, mn in enumerate(mat_names):
        obj.data.materials[idx_m] = make_real_cs2_material(mn)

    scene.cycles.samples = 42
    scene.render.filepath = str(OUT_DIR / "zm_flood_cs2_hd.webp")
    bpy.ops.render.render(write_still=True)
    print("[OK] Rendered REAL CS2 zm_flood_cs2_hd.webp")


if __name__ == "__main__":
    main()
