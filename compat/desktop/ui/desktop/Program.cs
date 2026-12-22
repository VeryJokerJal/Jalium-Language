using System.Diagnostics;
using System.Globalization;
using Expression = System.Linq.Expressions.Expression;
using System.Reflection;
using System.Text;
using System.Text.Json;
using Jalium.UI.Controls.Charts;
using System.Threading.Channels;
using System.Xml.Linq;
using Jalium.UI;
using Jalium.UI.Controls;
using Jalium.UI.Controls.Themes;
using Jalium.UI.Controls.Primitives;
using Jalium.UI.Controls.TextEffects;
using Jalium.UI.Markup;

// Local, trusted programs only. No assembly names or paths from a widget command.
sealed partial class Desktop(BinaryReader input, Stream output)
{
    static readonly XNamespace Xaml = "http://schemas.microsoft.com/winfx/2006/xaml";
    const int MaxText = 1 << 20;
    static readonly UTF8Encoding Utf8 = new(false, true);
    static readonly Type[] Families = [typeof(UIElement), typeof(FrameworkContentElement),
        typeof(FlyoutBase), typeof(IconSource), typeof(DataGridColumn), typeof(TextEffectBase)];
    static readonly Dictionary<string, Type> Types = typeof(Button).Assembly.GetExportedTypes()
        .Where(t => Families.Any(f => f.IsAssignableFrom(t)) && !t.IsAbstract &&
            !t.ContainsGenericParameters && t.GetConstructor(Type.EmptyTypes) != null)
        .ToDictionary(t => t.Name, StringComparer.Ordinal);
    readonly Channel<(uint id, string value)> events = Channel.CreateBounded<(uint, string)>(1024);
    readonly List<(object target, EventInfo info, Delegate handler)> handlers = [];
    Window window = null!;

    static XElement Element(string name)
    {
        var parts = name.Split('.');
        if (parts.Length > 2 || !Types.TryGetValue(parts[0], out var type)) throw new InvalidDataException("Unknown control " + name);
        XNamespace ns = $"clr-namespace:{type.Namespace};assembly={type.Assembly.GetName().Name}";
        if (parts.Length == 2 && type.GetProperty(parts[1]) == null)
            throw new InvalidDataException("Unknown property element " + name);
        return new XElement(ns + name);
    }

    static object Build(XElement root)
    {
        root.SetAttributeValue(XNamespace.Xmlns + "x", Xaml.NamespaceName);
        int i = 0;
        foreach (var ns in root.DescendantsAndSelf().Select(n => n.Name.Namespace).Distinct())
            root.SetAttributeValue(XNamespace.Xmlns + ("c" + i++), ns.NamespaceName);
        return XamlReader.Parse(root.ToString(SaveOptions.DisableFormatting));
    }

    static int Catalogue()
    {
        foreach (var entry in Types.OrderBy(pair => pair.Key, StringComparer.Ordinal))
        {
            var control = Build(Element(entry.Key));
            if (control.GetType() != entry.Value) throw new InvalidDataException(entry.Key);
            Console.WriteLine(entry.Value.FullName);
            (control as IDisposable)?.Dispose();
        }
        return 0;
    }

    string Text()
    {
        int n = input.ReadInt32();
        if (n < 0 || n > MaxText) throw new InvalidDataException("Invalid UTF-8 length");
        var bytes = input.ReadBytes(n);
        if (bytes.Length != n) throw new EndOfStreamException();
        return Utf8.GetString(bytes);
    }

    Func<object> Load(bool initial)
    {
        var path = new Stack<XElement>();
        for (int i = 0; i < 65536; i++)
        {
            switch (input.ReadByte())
            {
                case (byte)'T' when initial && path.Count == 0:
                    ApplyTheme(Text());
                    break;
                case (byte)'L' when initial && i == 0:
                    var data = Utf8.GetBytes(string.Join('\n', Types.Keys.Order(StringComparer.Ordinal)) + "\n");
                    using (var writer = new BinaryWriter(output, Utf8, true))
                    {
                        writer.Write(Types.Count);
                        writer.Write(data.Length);
                        writer.Write(data);
                    }
                    break;
                case (byte)'M' when path.Count == 0:
                    var source = Text();
                    return () => XamlReader.Parse(source);
                case (byte)'O' when path.Count < 128:
                    var node = Element(Text());
                    if (path.TryPeek(out var parent)) parent.Add(node);
                    path.Push(node);
                    break;
                case (byte)'P' when path.Count > 0:
                    var name = Text();
                    var value = Text();
                    if (name == "xmlns" || name.Contains('{')) throw new InvalidDataException(name);
                    path.Peek().SetAttributeValue(name == "Name" ? Xaml + "Name" : XName.Get(name), value.StartsWith('{') ? "{}" + value : value);
                    break;
                case (byte)'E' when path.Count > 0:
                    var done = path.Pop();
                    if (path.Count == 0) return () => Build(done);
                    break;
                default: throw new InvalidDataException("Expected a window tree");
            }
        }
        throw new InvalidDataException("Control tree too large");
    }

    object Resolve(string name)
    {
        var parts = name.Split('.');
        object target = parts[0].Length == 0 ? window : window.FindName(parts[0])
            ?? throw new InvalidDataException("No element named " + name);
        foreach (var key in parts.Skip(1))
            target = Property(target, key).GetValue(target) ?? throw new InvalidDataException("Empty " + key);
        return target;
    }

    // Data is decoded against the target property. Never load a type named in JSON.
    static void SetData(object target, string name, string json)
    {
        var property = Property(target, name);
        if (property.SetMethod?.IsPublic != true) throw new InvalidDataException("Read-only " + name);
        var type = property.PropertyType;
        if (type == typeof(double[,]))
        {
            var rows = JsonSerializer.Deserialize<double[][]>(json)!;
            if (rows.Length == 0 || rows.Any(row => row.Length != rows[0].Length))
                throw new InvalidDataException("Expected a rectangular matrix");
            var matrix = new double[rows.Length, rows[0].Length];
            for (int r = 0; r < rows.Length; r++)
                for (int c = 0; c < rows[r].Length; c++) matrix[r,c] = rows[r][c];
            property.SetValue(target, matrix);
            return;
        }
        if (type == typeof(System.Collections.IEnumerable) && target is CandlestickChart)
            type = typeof(OhlcDataPoint[]);
        var result = JsonSerializer.Deserialize(json, type);
        // Object-typed X values must reach the axis as native numbers or categories.
        if (result is System.Collections.IEnumerable series)
            foreach (var item in series)
            {
                IEnumerable<ChartDataPoint>? points = item switch {
                    LineSeries line => line.DataPoints, BarSeries bar => bar.DataPoints,
                    ScatterSeries scatter => scatter.DataPoints, _ => null
                };
                if (points == null) continue;
                foreach (var point in points)
                    if (point.XValue is JsonElement x)
                        point.XValue = x.ValueKind == JsonValueKind.Number ? x.GetDouble() : x.GetString();
            }
        property.SetValue(target, result);
    }

    static PropertyInfo Property(object obj, string name) =>
        obj.GetType().GetProperty(name, BindingFlags.Instance | BindingFlags.Public)
        ?? throw new InvalidDataException($"Unknown property {obj.GetType().Name}.{name}");

    static void Set(object obj, string name, string text)
    {
        var property = Property(obj, name);
        if (property.SetMethod?.IsPublic != true) throw new InvalidDataException("Read-only property " + name);
        var type = Nullable.GetUnderlyingType(property.PropertyType) ?? property.PropertyType;
        if (typeof(Jalium.UI.Media.Brush).IsAssignableFrom(type) && text.StartsWith('#')) {
            uint c = uint.Parse(text.AsSpan(1),NumberStyles.HexNumber,CultureInfo.InvariantCulture);
            property.SetValue(obj,new Jalium.UI.Media.SolidColorBrush(Jalium.UI.Media.Color.FromArgb(
                text.Length==7 ? (byte)255 : (byte)(c>>24), (byte)(c>>16), (byte)(c>>8), (byte)c)));
            return;
        }
        if (type == typeof(Thickness)) {
            var v = text.Split(',').Select(n => double.Parse(n,CultureInfo.InvariantCulture)).ToArray();
            property.SetValue(obj, v.Length switch {
                1 => new Thickness(v[0]), 2 => new Thickness(v[0],v[1],v[0],v[1]),
                4 => new Thickness(v[0],v[1],v[2],v[3]),
                _ => throw new InvalidDataException("Expected 1, 2 or 4 dimensions")
            });
            return;
        }
        var value = type.IsEnum ? Enum.Parse(type, text, true) :
            Convert.ChangeType(text, type, CultureInfo.InvariantCulture);
        property.SetValue(obj, value);
    }

    void Send(uint id, object obj, PropertyInfo? property)
    {
        var text = Convert.ToString(property?.GetValue(obj), CultureInfo.InvariantCulture) ?? "";
        // Tell the client that the property is temporarily unavailable.
        // Do not truncate UTF-8 or drop the window on a large paste.
        if (Utf8.GetByteCount(text) > MaxText) { Reply(id | 0x80000000u); return; }
        Reply(id,text);
    }

    void Watch()
    {
        uint id = input.ReadUInt32();
        var target = Resolve(Text());
        var name = Text();
        var key = Text();
        var property = key == "" ? null : Property(target, key);
        var info = target.GetType().GetEvent(name) ?? throw new InvalidDataException("No event " + name);
        var type = info.EventHandlerType!;
        var invoke = type.GetMethod("Invoke")!;
        if (id == 0 || invoke.ReturnType != typeof(void) || handlers.Count >= 4096)
            throw new InvalidDataException("Invalid subscription");
        Action send = () => Send(id, target, property);
        var args = invoke.GetParameters().Select(p => Expression.Parameter(p.ParameterType));
        var handler = Expression.Lambda(type, Expression.Invoke(Expression.Constant(send)), args).Compile();
        info.AddEventHandler(target, handler);
        handlers.Add((target, info, handler));
    }

    string Dialog(string kind, string title, string message)
    {
        switch (kind)
        {
            case "Confirm": return MessageBox.Show(window, message, title, MessageBoxButton.YesNoCancel).ToString();
            case "MessageBox": return MessageBox.Show(window, message, title).ToString();
            case "FontDialog":
                var font = new FontDialog();
                return font.ShowDialog(window) ? font.FontFamily?.ToString() ?? "" : "";
            case "OpenFileDialog":
            case "SaveFileDialog":
                Microsoft.Win32.FileDialog file = kind == "OpenFileDialog"
                    ? new Microsoft.Win32.OpenFileDialog() : new Microsoft.Win32.SaveFileDialog();
                file.Title = title;
                if (message.Length > 0) file.Filter = message;
                return file.ShowDialog(window) == true ? file.FileName : "";
            case "OpenFolderDialog":
                var folder = new Microsoft.Win32.OpenFolderDialog { Title = title };
                return folder.ShowDialog(window) == true ? folder.FolderName : "";
            default: throw new InvalidDataException("Unknown dialog " + kind);
        }
    }

    Action? Update()
    {
        int command = input.BaseStream.ReadByte();
        if (command == -1) return null;
        if (command == 'X') {
            uint id = input.ReadUInt32();
            string target = Text(), op = Text(), value = Text();
            return () => Command(id, target, op, value);
        }
        if (command == 'h') return ReadHover();
        if (command == 'Q') return ReadSuggestions();
        if (command == 'K') return ReadDock();
        if (command == '!') return ReadDiagnostics();
        if (command == 'H') return ReadClassification();
        if (command == 'R' || command == 'q') return ReadProcess(command == 'q');
        if (command == 'A')
        {
            uint id = input.ReadUInt32();
            string kind = Text(), title = Text(), message = Text();
            if (id == 0) throw new InvalidDataException("Invalid callback");
            return () => {
                if (!events.Writer.TryWrite((id, Dialog(kind, title, message))))
                    throw new InvalidDataException("Event queue full");
            };
        }
        if (command == 'D')
        {
            uint id = input.ReadUInt32();
            var type = Types[Text()];
            if (Environment.GetEnvironmentVariable("JALIUM_UI_TRACE_TYPES") == "1") Console.Error.WriteLine(type.Name);
            if (id == 0) throw new InvalidDataException("Invalid callback");
            const BindingFlags local = BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly;
            var props = type.GetProperties(local).Where(p => p.SetMethod?.IsPublic == true)
                .Select(p => p.Name).Order(StringComparer.Ordinal);
            var signals = type.GetEvents(local).Select(e => e.Name).Order(StringComparer.Ordinal);
            var description = $"{type.FullName}  ·  {type.BaseType?.Name}\n\n" +
                $"自有属性    {string.Join("   ", props.DefaultIfEmpty("—"))}\n\n" +
                $"自有事件    {string.Join("   ", signals.DefaultIfEmpty("—"))}";
            return () => {
                if (!events.Writer.TryWrite((id, description))) throw new InvalidDataException("Too many events");
            };
        }
        if (command == 'C')
        {
            var name = Text();
            var build = Load(false);
            return () => ((ContentControl)Resolve(name)).Content = build();
        }
        if (command == 'U' || command == 'J')
        {
            string name = Text(), key = Text(), value = Text();
            if (command == 'J') return () => SetData(Resolve(name), key, value);
            return () => Set(Resolve(name), key, value);
        }
        if (command == 'G')
        {
            uint id = input.ReadUInt32();
            string name = Text(), key = Text();
            if (id == 0) throw new InvalidDataException("Invalid callback");
            return () => { var obj = Resolve(name); Send(id, obj, Property(obj, key)); };
        }
        throw new InvalidDataException("Unknown desktop command");
    }

    async Task Deliver(Stream stream)
    {
        using var writer = new BinaryWriter(stream, Utf8, true);
        await foreach (var (id, value) in events.Reader.ReadAllAsync())
        {
            var bytes = Utf8.GetBytes(value);
            writer.Write(id);
            writer.Write(bytes.Length);
            writer.Write(bytes);
            writer.Flush();
        }
    }

    int Run(Application app, Process scene)
    {
        window = (Window)Load(true)();
        InstallCommands();
        while (true)
        {
            int command = input.ReadByte();
            if (command == 'S') break;
            if (command != 'W') throw new InvalidDataException("Expected watch or show");
            Watch();
        }
        bool closed = false;
        Exception? failure = null;
        var writer = Task.Run(() => Deliver(scene.StandardInput.BaseStream));
        _ = Task.Run(async () => {
            try
            {
                while (Update() is { } update)
                    await app.Dispatcher.InvokeAsync(() => { if (!closed) update(); });
            }
            catch (Exception ex) { failure = ex; }
            _ = app.Dispatcher.BeginInvoke(() => { if (!closed) { quit = true; window.Close(); } });
        });
        window.Closed += (_, _) => {
            closed = true;
            ReleaseCommands();
            foreach (var (target, info, handler) in handlers) info.RemoveEventHandler(target, handler);
            events.Writer.TryWrite((0, ""));
            events.Writer.Complete();
        };
        int result = app.Run(window);
        events.Writer.TryComplete();
        if (!scene.WaitForExit(3000)) throw new TimeoutException("Scene did not exit");
        if (failure != null) throw failure;
        if (writer.IsFaulted && writer.Exception!.GetBaseException() is not IOException) throw writer.Exception;
        return result == 0 ? scene.ExitCode : result;
    }

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 0) args = [Path.Combine(AppContext.BaseDirectory, "scene")];
            if (args.Length != 1) return 64;
            var app = new Application();
            ThemeManager.ApplyTheme(ThemeManager.CurrentTheme);
            if (args[0] == "--catalogue") return Catalogue();
            using var scene = Process.Start(new ProcessStartInfo(Path.GetFullPath(args[0])) {
                UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true
            })!;
            try
            {
                using var input = new BinaryReader(scene.StandardOutput.BaseStream, Utf8);
                return new Desktop(input, scene.StandardInput.BaseStream).Run(app, scene);
            }
            finally { if (!scene.HasExited) scene.Kill(entireProcessTree: true); }
        }
        catch (Exception ex) { Console.Error.WriteLine(ex); return 65; }
    }
}
