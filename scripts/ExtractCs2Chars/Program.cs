using SteamDatabase.ValvePak;
using ValveResourceFormat;
using ValveResourceFormat.IO;

var csgoVpk = @"C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\pak01_dir.vpk";
var outDir = @"c:\Users\admin\Desktop\game\nct2-landing\scripts\cs2_chars_raw";
Directory.CreateDirectory(outDir);

var pak = new Package();
pak.Read(csgoVpk);
var loader = new GameFileLoader(pak, csgoVpk);

var targets = new (string name, string vmdl)[]
{
    ("cs2_ct", "agents/models/ctm_sas/ctm_sas.vmdl_c"),
    ("cs2_t", "agents/models/tm_phoenix/tm_phoenix.vmdl_c"),
};

foreach (var (name, vmdl) in targets)
{
    Console.WriteLine($"Exporting {name} <- {vmdl}");
    using var res = loader.LoadFile(vmdl);
    if (res == null) { Console.WriteLine($"  [MISS] {vmdl}"); continue; }
    var exporter = new GltfModelExporter(loader)
    {
        ProgressReporter = new Progress<string>(_ => { }),
        ExportMaterials = true,
        AdaptTextures = true,
        ExportAnimations = false,
        ExportExtras = false,
    };
    var outPath = Path.Combine(outDir, $"{name}.glb");
    exporter.Export(res, outPath);
    Console.WriteLine($"  [OK] {outPath} ({new FileInfo(outPath).Length / 1024} KB)");
}
