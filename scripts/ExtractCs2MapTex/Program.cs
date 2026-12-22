using SkiaSharp;
using SteamDatabase.ValvePak;
using ValveResourceFormat;
using ValveResourceFormat.IO;
using ValveResourceFormat.ResourceTypes;

var csgoVpk = @"C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk";
var outDir = @"c:\Users\admin\Desktop\game\nct2-landing\scripts\_zm_flood_tex\cs2";
Directory.CreateDirectory(outDir);

var pak = new Package();
pak.Read(csgoVpk);
var loader = new GameFileLoader(pak, csgoVpk);

var mapMats = new Dictionary<string, string>
{
    ["cxbricki"] = "materials/cs_italy/brickwall01.vmat_c",
    ["cxbricketrima"] = "materials/cs_italy/trim/brick_edge_trim_01.vmat_c",
    ["cxbrickjflr"] = "materials/cbble/cobblestone_001.vmat_c",
    ["cxgroundh"] = "materials/cbble/cobblestone_wet_blend_2.vmat_c",
    ["cxgroundi"] = "materials/anubis/hr_stone_floor02_plaster02.vmat_c",
    ["cxwllc"] = "materials/cs_italy/hpe_italy_stone_wall_02.vmat_c",
    ["cxwalltrima"] = "materials/cs_italy/trim/brick_edge_plaster_trim_01.vmat_c",
    ["cstrike_wr7pln"] = "materials/cs_italy/cs_plaster_brown_brick_08.vmat_c",
    ["miwoodfloor01"] = "materials/cbble/wood/cbble_wood_floor_4.vmat_c",
    ["water_cxwaterc"] = "materials/de_aztec/hr_aztec/hr_aztec_water_shallow.vmat_c",
    ["sidelight"] = "materials/models/props/de_nuke/hr_nuke/nuke_light_fixture/nuke_bell_light_on_color.vmat_c",
};

void SaveVtex(string vtexPath, string outPng)
{
    if (!vtexPath.EndsWith("_c", StringComparison.OrdinalIgnoreCase)) vtexPath += "_c";
    using var res = loader.LoadFile(vtexPath);
    if (res?.DataBlock is not Texture tex) { Console.WriteLine($"  [MISS] {vtexPath}"); return; }
    using var bmp = tex.GenerateBitmap();
    using var img = SKImage.FromBitmap(bmp);
    using var data = img.Encode(SKEncodedImageFormat.Png, 92);
    File.WriteAllBytes(outPng, data.ToArray());
    Console.WriteLine($"  [OK] {Path.GetFileName(outPng)} ({bmp.Width}x{bmp.Height}) <- {vtexPath}");
}

foreach (var (key, vmatPath) in mapMats)
{
    Console.WriteLine($"=== {key} -> {vmatPath} ===");
    using var res = loader.LoadFile(vmatPath);
    if (res?.DataBlock is not Material mat)
    {
        Console.WriteLine($"  [MISS VMAT] {vmatPath}");
        continue;
    }
    foreach (var vp in mat.VectorParams)
        Console.WriteLine($"  vec {vp.Key} = {vp.Value}");
    foreach (var fp in mat.FloatParams)
        if (fp.Key.Contains("Scale", StringComparison.OrdinalIgnoreCase) || fp.Key.Contains("Rough", StringComparison.OrdinalIgnoreCase))
            Console.WriteLine($"  flt {fp.Key} = {fp.Value}");
    foreach (var kv in mat.TextureParams)
    {
        var kLow = kv.Key.ToLowerInvariant();
        if (kLow.Contains("color") && !File.Exists(Path.Combine(outDir, $"{key}_color.png")))
            SaveVtex(kv.Value, Path.Combine(outDir, $"{key}_color.png"));
        else if (kLow.Contains("normal") && !File.Exists(Path.Combine(outDir, $"{key}_normal.png")))
            SaveVtex(kv.Value, Path.Combine(outDir, $"{key}_normal.png"));
    }
}
