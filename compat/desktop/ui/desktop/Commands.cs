using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Jalium.UI;
using Jalium.UI.Controls;
using Jalium.UI.Controls.Editor;
using Jalium.UI.Controls.Themes;
using Jalium.UI.Input;
using Jalium.UI.Media.Imaging;

// Additional platform services for trusted local Std.UI.Desktop clients.
// No application-specific paths, gestures, grammar or commands.
sealed partial class Desktop
{
    readonly Dictionary<(Key, ModifierKeys), uint> shortcuts = [];
    readonly CancellationTokenSource lifetime = new();
    CancellationTokenSource? running, query;
    string? scratch;
    uint closing;
    bool quit;

    void Reply(uint id, string text = "")
    {
        if (id != 0 && !lifetime.IsCancellationRequested && !events.Writer.TryWrite((id, text)))
            throw new InvalidDataException("Desktop event queue full");
    }

    void InstallCommands()
    {
        InstallShortcuts(window);
        window.Closing += (_, e) => {
            if (!quit && closing != 0) { e.Cancel = true; Reply(closing); }
        };
    }

    void InstallShortcuts(Window target)
    {
        void DropSuggestions(object? sender,EventArgs e) {
            foreach(var provider in providers.Values) if(provider.BelongsTo(target))provider.Dismiss();
            foreach(var tip in hovers.Values) if(tip.BelongsTo(target))tip.Dismiss();
        }
        target.Deactivated+=DropSuggestions;
        target.LocationChanged+=DropSuggestions;
        target.PreviewKeyDown += (_, e) => {
            foreach(var tip in hovers.Values)
                if(tip.BelongsTo(target) && tip.Dismiss() && e.Key==Key.Escape){e.Handled=true;return;}
            foreach(var provider in providers.Values)
                if(provider.BelongsTo(target) && provider.Handle(e)){e.Handled=true;return;}
            if (e.Key == Key.Escape && (docking?.CancelDrag() == true || docking?.Dismiss() == true)) { e.Handled = true; return; }
            var mods = e.KeyboardModifiers;
            if (e.IsCommandDown) mods = (mods & ~ModifierKeys.Windows) | ModifierKeys.Control;
            if (shortcuts.TryGetValue((e.Key, mods), out var id)) {
                e.Handled = true;
                if (!e.IsRepeat) Reply(id);
            }
        };
    }

    void ReleaseCommands()
    {
        lifetime.Cancel();
        foreach(var tip in hovers.Values)tip.Dismiss();
        foreach(var provider in providers.Values)provider.Dismiss();
        docking?.Dispose();
        if (scratch != null && running == null && query == null) CleanScratch();
    }
    void CleanScratch()
    {
        try { if (scratch != null) Directory.Delete(scratch,true); } catch (IOException) {}
    }
    static string Leaf(string file) =>
        Regex.IsMatch(file, @"\A[A-Za-z0-9_-][A-Za-z0-9_.-]*\z") ? file :
            throw new InvalidDataException("Expected a filename");
    async Task Delay(uint id,int milliseconds)
    {
        try { await Task.Delay(Math.Clamp(milliseconds,16,60000),lifetime.Token); Reply(id); }
        catch (OperationCanceledException) {}
    }
    static void ApplyTheme(string value)
    {
#pragma warning disable WPF0001
        Application.Current!.ThemeMode = value switch { "Dark" => ThemeMode.Dark, "Light" => ThemeMode.Light,
            "System" => ThemeMode.System, _ => throw new InvalidDataException("Unknown theme") };
#pragma warning restore WPF0001
    }
    void Command(uint id, string name, string op, string arg)
    {
        switch (op) {
            case "resourceBrush":
                uint rgb = Convert.ToUInt32(arg,16);
                var color = Jalium.UI.Media.Color.FromArgb(arg.Length==8 ? (byte)(rgb>>24) : (byte)255,
                    (byte)(rgb>>16),(byte)(rgb>>8),(byte)rgb);
                Application.Current!.Resources[name] = new Jalium.UI.Media.SolidColorBrush(color);
                return;
            case "palette": Palette(arg); return;
            case "theme": ApplyTheme(arg); return;
            case "shortcut":
                var keys = arg.Split('+');
                var modifiers = ModifierKeys.None;
                foreach (var m in keys[..^1]) modifiers |= Enum.Parse<ModifierKeys>(m);
                shortcuts[(Enum.Parse<Key>(keys[^1]),modifiers)] = id;
                return;
            case "delay": _ = Delay(id,int.Parse(arg,CultureInfo.InvariantCulture)); return;
            case "cancelProcess": running?.Cancel(); return;
            case "closing": closing = id; return;
            case "close": quit = true; window.Close(); return;
            case "base": Reply(id,AppContext.BaseDirectory); return;
            case "documents": Reply(id,Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)); return;
            case "storage":
                try { Reply(id,Directory.CreateDirectory(Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),Leaf(arg))).FullName); }
                catch (Exception) { Reply(id); }
                return;
            case "newFolder":
                if (Path.Exists(arg)) { Reply(id); return; }
                goto case "folder";
            case "folder":
                try { Reply(id,Directory.CreateDirectory(arg).FullName); }
                catch (Exception) { Reply(id); }
                return;
        }
        var target = Resolve(name);
        if (op == "automationName") {
            Jalium.UI.Automation.AutomationProperties.SetName((DependencyObject)target,arg);
            return;
        }
        if (op == "key") {
            var key = Enum.Parse<Key>(arg);
            ((UIElement)target).PreviewKeyDown += (_, e) => {
                if (e.Key != key || e.KeyboardModifiers != ModifierKeys.None) return;
                e.Handled = true;
                Reply(id);
            };
            return;
        }
        if (op == "focus") { ((UIElement)target).Focus(); return; }
        if (op == "image") {
            var uri = new Uri(Path.Combine(AppContext.BaseDirectory,"Assets",Leaf(arg)));
            if (target is Image img) img.Source = new BitmapImage(uri);
            else if (target is Window w) w.Icon = new BitmapImage(uri);
            return;
        }
        var editor = (EditControl)target;
        if(op=="hoverProvider") {
            hovers.Add(editor,new HoverCard(editor,s=>Reply(id,s),
                ()=>providers.TryGetValue(editor,out var list) && list.Visible));
            return;
        }
        if(op=="hoverAtCaret") {hovers[editor].AskAtCaret();return;}
        if(op=="suggestProvider") {
            providers.Add(editor,new SuggestionList(editor,arg,s=>Reply(id,s)));return;
        }
        if(op=="complete" && providers.TryGetValue(editor,out var provider)) {provider.Ask(true);return;}
        switch (op) {
            case "syntax":
                var highlighter = new RegexSyntaxHighlighter();
                foreach (var line in arg.Split('\n',StringSplitOptions.RemoveEmptyEntries)) {
                    var fields = line.Split('\t',2);
                    highlighter.Rules.Add(new HighlightingRule(new Regex(fields[1],
                        RegexOptions.CultureInvariant,TimeSpan.FromMilliseconds(100)),Enum.Parse<TokenClassification>(fields[0])));
                }
                editor.SyntaxHighlighter = highlighter; break;
            case "scroll": editor.ScrollToLine(Math.Clamp(int.Parse(arg),1,editor.Document.LineCount)); break;
            case "clearFind": editor.FindAll(""); break;
            case "select": var parts = arg.Split(',');
                editor.Select(int.Parse(parts[0]), int.Parse(parts[1])); break;
            case "find": Reply(id,editor.FindAll(arg).Count.ToString()); break;
            case "next": editor.FindNext(); break;
            case "previous": editor.FindPrevious(); break;
            case "comment": editor.ToggleLineComment(); break;
            case "undo": editor.Undo(); break;
            case "redo": editor.Redo(); break;
            case "complete": editor.TriggerCompletion(); break;
            case "revealBytes":
                var range = arg.Split(',');
                var bytes = Utf8.GetBytes(editor.Text);
                if (range.Length != 2 || !int.TryParse(range[0], out int from) ||
                    !int.TryParse(range[1], out int to) || from < 0 || to <= from || to > bytes.Length ||
                    (bytes[from] & 192) == 128 || to < bytes.Length && (bytes[to] & 192) == 128) break;
                int offset = Utf8.GetCharCount(bytes,0,from);
                editor.Select(offset,Utf8.GetCharCount(bytes,from,to-from));
                editor.ScrollToOffset(offset);
                editor.Focus();
                break;
            case "line":
                int lineNumber = Math.Clamp(int.Parse(arg),1,editor.Document.LineCount);
                editor.CaretOffset = editor.Document.GetLineByNumber(lineNumber).Offset;
                editor.ScrollToLine(lineNumber); editor.SelectCurrentLine(); editor.Focus(); break;
            default: throw new InvalidDataException("Unknown control operation");
        }
    }

    Action ReadProcess(bool background)
    {
        var done = input.ReadUInt32(); var failed = input.ReadUInt32();
        string program = Text(), dest = Text();
        int n = input.ReadInt32();
        if (n < 0 || n > 9*MaxText || done == 0 || failed == 0) throw new InvalidDataException();
        if (background && (dest.Length!=0 || program.StartsWith('@'))) throw new InvalidDataException();
        byte[] data = input.ReadBytes(n);
        if (data.Length != n) throw new EndOfStreamException();
        return () => {
            if (!background && running != null) { Reply(failed,"A process is already running"); return; }
            scratch ??= Directory.CreateTempSubdirectory("jal-desktop-").FullName;
            var cts = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            if (background) {
                var previous = query;
                query = cts;
                previous?.Cancel();
            } else running = cts;
            _ = RunProcess(done, failed, program, dest, data, cts,background);
        };
    }

    static async Task<byte[]> ReadBounded(Stream stream,int max,CancellationTokenSource stop)
    {
        using var output = new MemoryStream();
        var buffer = new byte[16384];
        int n;
        while ((n = await stream.ReadAsync(buffer,stop.Token)) != 0) {
            if (output.Length + n > max) { stop.Cancel(); throw new IOException("Output limit exceeded"); }
            output.Write(buffer,0,n);
        }
        return output.ToArray();
    }
    async Task RunProcess(uint done,uint failed,string program,string dest,byte[] data,CancellationTokenSource cts,bool background)
    {
        uint id = failed;
        string result;
        try {
            bool generated = program.StartsWith('@');
            var path = generated ? Path.Combine(scratch!,Leaf(program[1..])) :
                Path.Combine(AppContext.BaseDirectory,"Tools",Leaf(program));
            var start = new ProcessStartInfo(path) { WorkingDirectory=scratch!,UseShellExecute=false,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true };
            if (generated && OperatingSystem.IsMacOS()) {
                start.FileName = "/usr/bin/sandbox-exec";
                start.ArgumentList.Add("-p");
                // Darwin resolves /var to /private/var before checking the literal.
                // dyld also opens the root directory. No recursive read grant.
                if (path.StartsWith("/var/", StringComparison.Ordinal)) path = "/private" + path;
                string literal = System.Text.Json.JsonSerializer.Serialize(path);
                start.ArgumentList.Add($"(version 1)(deny default)(allow process-exec (literal {literal}))(allow file-read* (literal {literal}) (literal \"/\"))");
                start.ArgumentList.Add(path);
                start.Environment.Clear();
            }
            using var proc = Process.Start(start)!;
            cts.CancelAfter(TimeSpan.FromSeconds(15));
            using var registration = cts.Token.Register(() => {
                try { proc.Kill(true); } catch (InvalidOperationException) {} });
            var stdout = ReadBounded(proc.StandardOutput.BaseStream,dest=="" ? MaxText/2 : MaxText*16,cts);
            var stderr = ReadBounded(proc.StandardError.BaseStream,MaxText/4,cts);
            try { await proc.StandardInput.BaseStream.WriteAsync(data,cts.Token); }
            catch (IOException) { /* A program may finish without reading stdin. */ }
            finally { proc.StandardInput.Close(); }
            await Task.WhenAll(stdout,stderr,proc.WaitForExitAsync(cts.Token));
            var bytes = await stdout;
            if (proc.ExitCode == 0 && dest.Length > 0) {
                var file = Path.Combine(scratch!,Leaf(dest));
                var tmp = Path.Combine(scratch!,Guid.NewGuid().ToString("N"));
                await File.WriteAllBytesAsync(tmp,bytes,cts.Token);
                if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(tmp,UnixFileMode.UserRead|UnixFileMode.UserExecute);
                File.Move(tmp,file,true);
                result = "";
            } else {
                result = Encoding.UTF8.GetString(bytes) + Encoding.UTF8.GetString(await stderr);
                if (proc.ExitCode != 0 && result.Length == 0) result = "Exit " + proc.ExitCode;
                if (Utf8.GetByteCount(result)>MaxText) result = "Output limit exceeded";
            }
            if (proc.ExitCode == 0) id = done;
        } catch (OperationCanceledException) {result = "已停止或超过 15 秒";}
        catch (Exception ex) { result = ex.Message; }
        finally {
            if (background) {
                if (query==cts) query=null;
                else id=0;
            } else running=null;
            cts.Dispose();
            if (lifetime.IsCancellationRequested && running==null && query==null) CleanScratch();
        }
        Reply(id,result);
    }
}
