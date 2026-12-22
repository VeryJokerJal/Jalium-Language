using Jalium.UI;
using Jalium.UI.Controls;
using Jalium.UI.Controls.Primitives;
using Jalium.UI.Input;
using Jalium.UI.Media;
using Jalium.UI.Automation;

// The client chooses triggers, candidates, replacement ranges and caret
// placement. The host owns popup lifetime and validates the editing snapshot.
sealed partial class Desktop
{
    readonly Dictionary<EditControl,SuggestionList> providers = new();
    Action ReadSuggestions()
    {
        string name=Text();
        uint serial=input.ReadUInt32(), left=input.ReadUInt32(), right=input.ReadUInt32();
        string rows=Text();
        return ()=> {
            var editor=(EditControl)Resolve(name);
            var list=providers[editor];
            list.Present(serial,left,right,rows);
            if(list.Visible && hovers.TryGetValue(editor,out var tip))tip.Dismiss();
        };
    }

    sealed class SuggestionList
    {
        readonly EditControl editor;
        readonly Action<string> request;
        readonly string triggers, followUp;
        readonly Popup popup;
        readonly StackPanel rows=new();
        readonly TextBlock detail = Label(12,0xc3d5e6);
        readonly TextBlock position = Label(11,0xabc1d6);
        readonly Border outer;
        readonly List<string[]> items=[];
        readonly List<Border> visible=[];
        uint ticket;
        int caret, first, last, selected, start, count;
        bool replacing, scheduled, restoring;
        string? snapshot;
        static SolidColorBrush Brush(uint c) => new(Color.FromRgb((byte)(c>>16),(byte)(c>>8),(byte)c));
        static TextBlock Label(double size,uint color) => new(){ FontSize=size, Foreground=Brush(color),
            VerticalAlignment=VerticalAlignment.Center,TextTrimming=TextTrimming.CharacterEllipsis };
        public SuggestionList(EditControl target,string options,Action<string> callback)
        {
            editor=target;request=callback;
            var args=options.Split('\n');
            triggers=args[0];
            followUp=args.Length>2 ? args[2] : "";
            var stack=new StackPanel();
            stack.Children.Add(rows);
            var bottom=new DockPanel{Margin=new Thickness(8,6,8,4)};
            DockPanel.SetDock(position,Dock.Right);
            position.Margin=new Thickness(8,0,0,0);
            bottom.Children.Add(position);bottom.Children.Add(detail);
            stack.Children.Add(bottom);
            outer=new Border {Background=Brush(0x242c36), BorderBrush=Brush(0x526779),
                BorderThickness=new Thickness(1), CornerRadius=new CornerRadius(6), Padding=new Thickness(4),Child=stack};
            AutomationProperties.SetName(outer,args.Length>1?args[1]:"Completion");
            popup=new Popup { PlacementTarget=editor,Placement=PlacementMode.Relative,Child=outer,
                StaysOpen=true,IsLightDismissEnabled=false,ShouldConstrainToRootBounds=true };
            editor.TextChanged+=(_,change)=>{
                if(replacing || restoring)return;
                bool backspace=popup.IsOpen && change.RemovedText.Length>0;
                var input=change.InsertedText;
                Dismiss();
                if (!editor.IsKeyboardFocusWithin || editor.IsReadOnly ||
                    !(backspace || input.Length>0 && triggers.Contains(input[^1])))return;
                Schedule();
            };
            editor.CaretPositionChanged+=(_,_)=>{if(snapshot!=null && caret!=editor.CaretOffset)Dismiss();};
            editor.SelectionChanged+=(_,_)=>{if(editor.SelectionLength!=0)Dismiss();};
            editor.PreviewMouseDown+=(_,_)=>Dismiss();
            editor.PreviewMouseWheel+=(_,_)=>Dismiss();
            editor.LostKeyboardFocus+=(_,_)=>Dismiss();
            editor.Unloaded+=(_,_)=>Dismiss();
            editor.SizeChanged+=(_,_)=>Dismiss();
            outer.MouseWheel+=(_,e)=>{Move(e.Delta>0?-1:1);e.Handled=true;};
        }
        public bool Visible=>popup.IsOpen;
        public bool BelongsTo(Window target)=>Window.GetWindow(editor)==target;
        void Schedule()
        {
            if(scheduled)return;
            scheduled=true;
            Application.Current!.Dispatcher.BeginInvoke(()=>{if(scheduled)Ask(false);});
        }
        public void Dismiss()
        {
            scheduled=false;
            snapshot=null;
            if(popup.IsOpen)popup.IsOpen=false;
        }
        public void Ask(bool manual)
        {
            Dismiss();
            if(editor.IsReadOnly || !editor.IsKeyboardFocusWithin || editor.IsImeComposing || editor.SelectionLength!=0)return;
            var source=editor.Text;
            if(Utf8.GetByteCount(source)>MaxText)return;
            caret=editor.CaretOffset;
            if(caret>source.Length || caret<source.Length && char.IsLowSurrogate(source[caret]))return;
            snapshot=source;
            int bytes=Utf8.GetByteCount(source.AsSpan(0,caret));
            request(FormattableString.Invariant($"{++ticket} {bytes} {(manual?1:0)}"));
        }
        bool Current()=>snapshot!=null && editor.IsKeyboardFocusWithin && !editor.IsReadOnly &&
            !editor.IsImeComposing && editor.SelectionLength==0 && editor.CaretOffset==caret && snapshot==editor.Text;
        public void Present(uint serial,uint left,uint right,string data)
        {
            if(serial!=ticket || !Current())return;
            if(data.Length==0){Dismiss();return;}
            var bytes=Utf8.GetBytes(snapshot!);
            int mid=Utf8.GetByteCount(snapshot!.AsSpan(0,caret));
            if(left>mid || right>bytes.Length-mid)return;
            int a=mid-(int)left,b=mid+(int)right;
            if(a<bytes.Length && (bytes[a]&192)==128 || b<bytes.Length && (bytes[b]&192)==128)return;
            first=caret-Utf8.GetCharCount(bytes,a,(int)left);
            last=caret+Utf8.GetCharCount(bytes,mid,(int)right);
            items.Clear();
            foreach(var row in data.Split('\n',StringSplitOptions.RemoveEmptyEntries)){
                var fields=row.Split('\t');
                if(fields.Length==5 && fields[0].Length!=0 && int.TryParse(fields[4],out int back) &&
                    back>=0 && back<=fields[3].Length)items.Add(fields);
            }
            if(items.Count==0){Dismiss();return;}
            start=selected=0;
            var anchor=editor.GetImeCaretRectangle();
            double available=Math.Max(editor.ActualHeight-anchor.Bottom,anchor.Y);
            int room=Math.Clamp((int)((available-44)/28),3,8);
            count=Math.Min(items.Count,room);
            double width=Math.Clamp(editor.ActualWidth-20,258,462);
            outer.Width=width;
            double height=10+count*28+30;
            double x=Math.Clamp(anchor.X,0,Math.Max(0,editor.ActualWidth-width-4));
            double y=anchor.Bottom+3;
            if(y+height>editor.ActualHeight && anchor.Y>=height)y=anchor.Y-height-3;
            popup.HorizontalOffset=x;
            popup.VerticalOffset=y;
            Draw();
            popup.IsOpen=true;
        }
        void Draw()
        {
            rows.Children.Clear();visible.Clear();
            for(int r=0;r<count;r++) {
                int i=start+r;
                var item=items[i];
                var line=new DockPanel{Margin=new Thickness(8,0,8,0)};
                var category=Label(12,0x93d5cc);category.Width=62;category.Text=item[1];
                DockPanel.SetDock(category,Dock.Left);line.Children.Add(category);
                var name=Label(13,0xe3ebf4);
                name.FontFamily=editor.FontFamily;name.Text=item[0];line.Children.Add(name);
                var row=new Border {Height=28,CornerRadius=new CornerRadius(4),Child=line};
                AutomationProperties.SetName(row,string.Join(" ",item[0],item[1],item[2]));
                row.MouseEnter+=(_,_)=>{if(selected!=i)row.Background=Brush(0x303f50);};
                row.MouseLeave+=(_,_)=>{if(selected!=i)row.Background=Brush(0x242c36);};
                row.PreviewMouseDown+=(_,e)=>{if(e.ChangedButton==MouseButton.Left){e.Handled=true;selected=i;Commit();}};
                rows.Children.Add(row);visible.Add(row);
            }
            Mark();
        }
        void Mark()
        {
            for(int r=0;r<visible.Count;r++)
                visible[r].Background=Brush(start+r==selected ? 0x345574u : 0x242c36u);
            detail.Text=items[selected][2];detail.ToolTip=detail.Text;
            position.Text=$"{selected+1} / {items.Count}";
        }
        void Move(int delta)
        {
            selected=Math.Clamp(selected+delta,0,items.Count-1);
            int scroll=Math.Clamp(start,selected-count+1,selected);
            if(scroll!=start){start=scroll;Draw();}else Mark();
        }
        void Commit()
        {
            if(!Current()){Dismiss();return;}
            var item=items[selected];
            string insertion=item[3];
            int offset=insertion.Length-int.Parse(item[4]);
            if(offset<insertion.Length && char.IsLowSurrogate(insertion[offset]))return;
            Dismiss();
            replacing=true;
            try {
                editor.Document.BeginUpdate();
                try {editor.Document.Replace(first,last-first,insertion);}
                finally {editor.Document.EndUpdate();}
                editor.CaretOffset=first+offset;
                editor.ScrollToCaret();
            } finally {replacing=false;}
            // The client chooses which inserted characters can continue a
            // session. Ask only after the document change and caret move.
            if(offset>0 && followUp.Contains(insertion[offset-1]))Schedule();
        }
        public bool Handle(KeyEventArgs e)
        {
            if(!editor.IsKeyboardFocusWithin || editor.IsImeComposing)return false;
            if((e.Key==Key.Z || e.Key==Key.Y) &&
                (e.IsCommandDown || (e.KeyboardModifiers & ModifierKeys.Control)!=0)) {
                Dismiss();
                restoring=true;
                Application.Current!.Dispatcher.BeginInvoke(()=>restoring=false);
                return false;
            }
            if(e.Key==Key.Space && (e.IsCommandDown || e.KeyboardModifiers==ModifierKeys.Control)){
                Ask(true);return true;
            }
            if(!popup.IsOpen) {
                if(e.Key==Key.Escape)Dismiss();
                return false;
            }
            if(e.KeyboardModifiers!=ModifierKeys.None || e.IsCommandDown){Dismiss();return false;}
            switch(e.Key) {
                case Key.Down:Move(1);break;
                case Key.Up:Move(-1);break;
                case Key.PageDown:Move(count);break;
                case Key.PageUp:Move(-count);break;
                case Key.Escape:Dismiss();break;
                case Key.Enter:case Key.Tab:Commit();break;
                case Key.Left:case Key.Right:case Key.Home:case Key.End:Dismiss();return false;
                default:return false;
            }
            return true;
        }
    }
}
