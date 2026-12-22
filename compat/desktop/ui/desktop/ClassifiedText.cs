using System.Text;
using Jalium.UI;
using Jalium.UI.Controls;
using Jalium.UI.Controls.Editor;
using Jalium.UI.Media;

// Clients classify the UTF-8 source. The renderer uses UTF-16 columns.
// Keep immutable line snapshots so an edit in flight cannot paint stale ranges.
sealed partial class Desktop
{
    TokenClassification[] classes = [TokenClassification.PlainText];

    void Palette(string spec)
    {
        var kinds = new List<TokenClassification> { TokenClassification.PlainText };
        foreach (var row in spec.Split('\n',StringSplitOptions.RemoveEmptyEntries)) {
            var pair = row.Split('=');
            var kind = Enum.Parse<TokenClassification>(pair[0]);
            uint rgb = Convert.ToUInt32(pair[1],16);
            Application.Current!.Resources["EditorSyntax"+kind] = new SolidColorBrush(
                Color.FromRgb((byte)(rgb>>16),(byte)(rgb>>8),(byte)rgb));
            kinds.Add(kind);
        }
        classes = kinds.ToArray();
    }

    Action ReadClassification()
    {
        var name = Text();
        var source = Text();
        int length = Utf8.GetByteCount(source);
        var map = input.ReadBytes(length);
        if (map.Length != length) throw new EndOfStreamException();
        var highlighter = new ClassifiedText(source,map,classes);
        return () => {
            var editor = (EditControl)Resolve(name);
            if (editor.Text == source) editor.SyntaxHighlighter = highlighter;
        };
    }
}

sealed class ClassifiedText : ISyntaxHighlighter
{
    readonly List<(string Text,SyntaxToken[] Tokens)> lines = [];
    public ClassifiedText(string source, byte[] map, TokenClassification[] palette)
    {
        int start = 0, offset = 0, column = 0, runStart = 0;
        var tokens = new List<SyntaxToken>();
        TokenClassification current = TokenClassification.PlainText;
        void Flush() {
            if (column > runStart) tokens.Add(new SyntaxToken(runStart,column-runStart,current));
            runStart = column;
        }
        void EndLine() {
            Flush();
            lines.Add((source.Substring(start,column),tokens.ToArray()));
            tokens.Clear(); column = runStart = 0;
        }
        for (int i=0; i<source.Length;) {
            if (source[i] is '\n' or '\r') {
                EndLine();
                if (source[i++]=='\r' && i<source.Length && source[i]=='\n') { i++; offset++; }
                offset++; start=i;
                continue;
            }
            var rune=Rune.GetRuneAt(source,i);
            int index=map[offset];
            var kind=index<palette.Length ? palette[index] : TokenClassification.PlainText;
            if (kind!=current) { Flush(); current=kind; }
            column+=rune.Utf16SequenceLength;
            i+=rune.Utf16SequenceLength;
            offset+=rune.Utf8SequenceLength;
        }
        EndLine();
    }
    public object? GetInitialState()=>null;
    public (SyntaxToken[],object?) HighlightLine(int lineNumber,string lineText,object? stateAtLineStart)
        => lineNumber>0 && lineNumber<=lines.Count && lines[lineNumber-1].Text==lineText
            ? (lines[lineNumber-1].Tokens,null)
            : ([new SyntaxToken(0,lineText.Length,TokenClassification.PlainText)],null);
}
