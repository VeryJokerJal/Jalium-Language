using System.Text;
using Jalium.UI.Controls;
using Jalium.UI.Controls.Editor.LanguageServer.Protocol;

sealed partial class Desktop
{
    Action ReadDiagnostics()
    {
        string name = Text(), source = Text(), rows = Text();
        var ends = new SortedDictionary<int,LspPosition>();
        var ranges = new List<(int Start,int End,DiagnosticSeverity Severity,string Message)>();
        foreach (var row in rows.Split('\n',StringSplitOptions.RemoveEmptyEntries)) {
            var parts = row.Split('\t',4);
            if (parts.Length != 4 || !int.TryParse(parts[0],out int start) ||
                !int.TryParse(parts[1],out int end) || start < 0 || end <= start ||
                ranges.Count >= 4096) throw new InvalidDataException("Invalid diagnostic range");
            ends[start] = new();
            ends[end] = new();
            ranges.Add((start,end,parts[2]=="W" ? DiagnosticSeverity.Warning : DiagnosticSeverity.Error,parts[3]));
        }
        // One pass over the snapshot even for overlapping, out-of-order ranges.
        int offset=0, index=0, line=0, column=0;
        foreach (var (target,position) in ends) {
            while (offset<target && index<source.Length) {
                var rune=Rune.GetRuneAt(source,index);
                if (rune.Value=='\r' || rune.Value=='\n') {
                    if (rune.Value!='\n' || index==0 || source[index-1]!='\r') line++;
                    column=0;
                } else column+=rune.Utf16SequenceLength;
                index+=rune.Utf16SequenceLength;
                offset+=rune.Utf8SequenceLength;
            }
            if (offset!=target) throw new InvalidDataException("Invalid diagnostic offset");
            position.Line=line;
            position.Character=column;
        }
        var items=ranges.Select(r=>new Diagnostic {
            Range=new LspRange(ends[r.Start],ends[r.End]),Severity=r.Severity,Message=r.Message
        }).ToArray();
        return () => {
            var editor=(EditControl)Resolve(name);
            if (editor.Text!=source)return;
            editor.SetDocumentDiagnostics(items);
            if(hovers.TryGetValue(editor,out var tip))tip.Refresh();
        };
    }
}
