using System.Diagnostics;
using System.IO.Compression;

namespace Gallery;

public record Work(string Id, string Title, string Group, string Caption, string Parameter,
                   int Min, int Max, int Initial, int Count, uint Tint, uint Base)
{
    public static readonly Work[] All = [
        new("knot","绯色纽结","几何","交错的环面曲线，织成一束流动的丝线。","绕行圈数",1,9,3,2402,0x732539,0x1c0e20),
        new("bloom","星籽花序","自然","微调种子的发散角，观察螺旋如何生长。","角度偏移",0,80,38,3200,0x125553,0x031b24),
        new("orbit","弦月轨道","几何","沿圆周连接倍数点，让直线包络出曲面。","倍数",2,31,5,1440,0x26399c,0x060d28),
        new("dusk","落日切片","波场","层层圆弧沿波面展开，折出暮色的余温。","层间距",3,20,13,56,0xac4934,0x331730),
        new("coral","珊瑚之森","自然","从一根枝条开始，递归生长十二层。","分叉角度",12,48,26,8190,0x683773,0x180e2a),
        new("tide","引力潮汐","波场","三组波形相互叠加，勾勒出起伏的光之山脉。","空间频率",2,12,5,43290,0x553699,0x0c102a)
    ];

    public static string Folder => Path.Combine(AppContext.BaseDirectory,"works");
    public string Source => File.ReadAllText(Path.Combine(Folder,Id+".jal"));

    public int[] Parse(string text)
    {
        var rows = text.Split('\n',StringSplitOptions.RemoveEmptyEntries);
        if (rows.Length != Count) throw new InvalidDataException($"{Title} 输出了 {rows.Length} 个数值，预期 {Count} 个。");
        return Array.ConvertAll(rows, int.Parse);
    }

    public async Task<int[]> Run(string executable, int value, CancellationToken ct)
    {
        if (value < Min || value > Max) throw new ArgumentOutOfRangeException(nameof(value));
        using var p = Process.Start(new ProcessStartInfo(executable) {
            UseShellExecute=false, CreateNoWindow=true, RedirectStandardInput=true, RedirectStandardOutput=true
        }) ?? throw new IOException("无法启动 "+Id);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(10));
        try
        {
            await using (var stdin = p.StandardInput.BaseStream)
                stdin.WriteByte((byte)value);
            var output = await p.StandardOutput.ReadToEndAsync(deadline.Token);
            await p.WaitForExitAsync(deadline.Token);
            if (p.ExitCode != 0) throw new IOException($"{Title} 退出码 {p.ExitCode}");
            return Parse(output);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new TimeoutException("计算超时");
        }
        finally { if (!p.HasExited) p.Kill(); }
    }

    public int[] ReadReference(int value, string folder)
    {
        using var file = File.OpenRead(Path.Combine(folder,Id+".zip"));
        using var archive = new ZipArchive(file);
        using var stream = (archive.GetEntry(value.ToString()) ?? throw new InvalidDataException()).Open();
        using var reader = new StreamReader(stream);
        return Parse(reader.ReadToEnd());
    }
}
