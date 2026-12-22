using System.IO.Compression;
using System.Reflection.PortableExecutable;
using Gallery;
using SkiaSharp;

if (args[0]=="verify")
{
    var folder = args[1];
    var expected = args[2]=="win-x64" ? Machine.Amd64 : Machine.Arm64;
    foreach(var name in Work.All.Select(w=>"works/"+w.Id+".exe").Append("JaliumGallery.exe").Append("libSkiaSharp.dll"))
    {
        using var stream=File.OpenRead(Path.Combine(folder,name));
        using var pe=new PEReader(stream);
        if(pe.PEHeaders.CoffHeader.Machine!=expected || (name=="JaliumGallery.exe" && pe.PEHeaders.PEHeader.Subsystem!=Subsystem.WindowsGui))
            throw new InvalidDataException(name);
    }
    foreach(var name in new[]{"coreclr.dll","PresentationFramework.dll","JaliumGallery.dll","Art.dll","SkiaSharp.dll","hostfxr.dll"})
        if(!File.Exists(Path.Combine(folder,name))) throw new FileNotFoundException(name);
    Console.WriteLine($"Verified {expected} executable headers and runtime files");
    return;
}

string root=args[0];
Directory.CreateDirectory(root);
int count=0;
foreach(var work in Work.All)
{
    using(var zip=ZipFile.Open(Path.Combine(root,work.Id+".zip"),ZipArchiveMode.Create))
    {
        for(int n=work.Min;n<=work.Max;n++)
        {
            var data=await work.Run(Path.Combine(root,work.Id),n,CancellationToken.None);
            using var writer=new StreamWriter(zip.CreateEntry(n.ToString()).Open());
            foreach(int v in data) writer.WriteLine(v);
        }
    }
    for(int n=work.Min;n<=work.Max;n++)
    {
        var data=work.ReadReference(n,root);
        count++;
        if(n!=work.Min && n!=work.Initial && n!=work.Max) continue;
        var png=Art.Draw(work,data,n==work.Initial ? 2400 : 680);
        using var decoded=SKBitmap.Decode(png);
        if(decoded.Width!=(n==work.Initial ? 2400 : 680)) throw new InvalidDataException();
        if(n==work.Initial) File.WriteAllBytes(Path.Combine(root,work.Id+".png"),png);
    }
    Console.WriteLine($"{work.Id} {work.Min}…{work.Max} OK");
}
Console.WriteLine($"{count} parameter values");
var tide=Work.All.Single(w=>w.Id=="tide");
var samples=tide.ReadReference(tide.Initial,root);
File.WriteAllBytes(Path.Combine(root,"banner.png"),Art.Draw(tide,samples,1600,true));
var images=new[]{16,24,32,48,64,128,256}.Select(w=>(size:w,png:Art.Draw(tide,samples,w,icon:true))).ToList();
using var ico=new BinaryWriter(File.Create(args[1]));
ico.Write((short)0);
ico.Write((short)1);
ico.Write((short)images.Count);
int offset=6+16*images.Count;
foreach(var (width,bytes) in images)
{
    ico.Write((byte)width); ico.Write((byte)width); ico.Write((short)0);
    ico.Write((short)1); ico.Write((short)32);
    ico.Write(bytes.Length); ico.Write(offset);
    offset+=bytes.Length;
}
foreach(var pair in images) ico.Write(pair.png);
