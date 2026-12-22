using System.Globalization;
using Jalium.UI;
using Jalium.UI.Automation;
using Jalium.UI.Controls;
using Jalium.UI.Controls.Primitives;
using Jalium.UI.Input;
using Jalium.UI.Media;
using Jalium.UI.Threading;

sealed partial class Desktop
{
    readonly Dictionary<EditControl,HoverCard> hovers = new();
    Action ReadHover()
    {
        string name=Text();
        uint serial=input.ReadUInt32(), lo=input.ReadUInt32(), hi=input.ReadUInt32(), rgb=input.ReadUInt32();
        string title=Text(), body=Text();
        return ()=>hovers[(EditControl)Resolve(name)].Present(serial,lo,hi,rgb,title,body);
    }

    // A language-neutral, non-focusing pointer or keyboard information popup.
    sealed class HoverCard
    {
        readonly EditControl editor;
        readonly Action<string> request;
        readonly Func<bool> blocked;
        readonly DispatcherTimer delay=new(){Interval=TimeSpan.FromMilliseconds(340)};
        readonly DispatcherTimer leave=new(){Interval=TimeSpan.FromMilliseconds(140)};
        readonly Popup popup;
        readonly Border card;
        readonly TextBlock title=new(){FontSize=13,FontWeight=FontWeights.SemiBold,TextWrapping=TextWrapping.Wrap};
        readonly TextBlock body=new(){FontSize=13,Foreground=Brush(0xe1e9f1),TextWrapping=TextWrapping.Wrap};
        static SolidColorBrush Brush(uint c)=>new(Color.FromRgb((byte)(c>>16),(byte)(c>>8),(byte)c));
        Rect anchor;
        int index=-1, start, end, hitByte;
        uint ticket;
        string? snapshot;
        bool manual;
        double scrollX,scrollY;

        public HoverCard(EditControl target,Action<string> send,Func<bool> isBlocked)
        {
            editor=target;request=send;blocked=isBlocked;
            var stack=new StackPanel{Spacing=5};
            stack.Children.Add(title);stack.Children.Add(body);
            card=new Border{Background=Brush(0x242d37),BorderBrush=Brush(0x526779),BorderThickness=new Thickness(1),
                CornerRadius=new CornerRadius(6),Padding=new Thickness(12,9,12,10),Child=stack};
            popup=new Popup{PlacementTarget=editor,Placement=PlacementMode.Relative,Child=card,
                StaysOpen=true,IsLightDismissEnabled=false,ShouldConstrainToRootBounds=true};
            delay.Tick+=(_,_)=>{delay.Stop();Ask();};
            leave.Tick+=(_,_)=>Dismiss();
            editor.PreviewMouseMove+=(_,e)=>{
                if(e.LeftButton==MouseButtonState.Pressed || editor.IsImeComposing || blocked()){Dismiss();return;}
                leave.Stop();
                if(!Hit(e.GetPosition(editor),out int at,out var bounds)){
                    if(popup.IsOpen)leave.Start();else Dismiss();
                    return;
                }
                if(!manual && anchor.Y==bounds.Y && (at==index || popup.IsOpen && at>=start && at<end))return;
                Dismiss();Begin(at,bounds,false);
            };
            editor.MouseLeave+=(_,_)=>{if(popup.IsOpen)leave.Start();else Dismiss();};
            card.MouseEnter+=(_,_)=>leave.Stop();
            card.MouseLeave+=(_,_)=>leave.Start();
            editor.PreviewMouseDown+=(_,_)=>Dismiss();
            editor.PreviewMouseWheel+=(_,_)=>Dismiss();
            editor.TextChanged+=(_,_)=>Dismiss();
            editor.CaretPositionChanged+=(_,_)=>Dismiss();
            editor.LostKeyboardFocus+=(_,_)=>Dismiss();
            editor.Unloaded+=(_,_)=>Dismiss();
            editor.SizeChanged+=(_,_)=>Dismiss();
            editor.IsVisibleChanged+=(_,_)=>Dismiss();
        }
        public bool BelongsTo(Window window)=>Window.GetWindow(editor)==window;
        public bool Dismiss()
        {
            bool visible=popup.IsOpen;
            delay.Stop();leave.Stop();index=-1;start=end=0;snapshot=null;
            if(visible)popup.IsOpen=false;
            return visible;
        }
        // The text geometry API returns the nearest insertion point. Test
        // both adjacent glyphs so right halves, folds and trailing space work.
        bool Hit(Point p,out int offset,out Rect bounds)
        {
            offset=-1;bounds=default;
            var view=(IImeSupport)editor;
            if(!view.TryGetImeCharacterIndex(p,false,out int pos))return false;
            var source=editor.Text;
            for(int i=pos;i>=0 && i>=pos-1;i--) {
                if(i>=source.Length || char.IsWhiteSpace(source[i]))continue;
                int k=StringInfo.GetNextTextElementLength(source.AsSpan(i));
                if(i>0 && char.IsLowSurrogate(source[i])){i--;k=2;}
                if(!view.TryGetImeTextRangeGeometry(i,k,false,out var g) || !g.Rectangle.Contains(p))continue;
                offset=i;bounds=g.Rectangle;return true;
            }
            return false;
        }
        void Begin(int at,Rect rect,bool keyboard)
        {
            index=at;anchor=rect;manual=keyboard;
            scrollX=editor.HorizontalScrollOffset;scrollY=editor.VerticalScrollOffset;
            if(keyboard)Ask();else delay.Start();
        }
        public void AskAtCaret()
        {
            Dismiss();
            if(!editor.IsKeyboardFocusWithin || editor.IsImeComposing || blocked())return;
            string s=editor.Text;
            int at=editor.SelectionLength>0?editor.SelectionStart:editor.CaretOffset;
            // Between a word and its punctuation, inspect the preceding word.
            if(at>s.Length)return;
            if(at>0 && editor.SelectionLength==0 && (at==s.Length || char.IsWhiteSpace(s[at]) ||
                char.IsPunctuation(s[at]) && s[at]!='_' && (char.IsLetterOrDigit(s[at-1]) || s[at-1]=='_')))at--;
            if(at>=s.Length)return;
            if(at>0 && char.IsLowSurrogate(s[at]))at--;
            if(((IImeSupport)editor).TryGetImeTextRangeGeometry(at,1,false,out var g))Begin(at,g.Rectangle,true);
        }
        bool Current()=>index>=0 && !blocked() && !editor.IsImeComposing && editor.IsVisible &&
            scrollX==editor.HorizontalScrollOffset && scrollY==editor.VerticalScrollOffset;
        public void Refresh()
        {
            if(snapshot==null)return;
            if(popup.IsOpen)popup.IsOpen=false;
            Ask();
        }
        void Ask()
        {
            if(!Current()){Dismiss();return;}
            snapshot=editor.Text;
            if(index>=snapshot.Length || Utf8.GetByteCount(snapshot)>MaxText){Dismiss();return;}
            hitByte=Utf8.GetByteCount(snapshot.AsSpan(0,index));
            request(FormattableString.Invariant($"{++ticket} {hitByte} {(manual?1:0)}"));
        }
        public void Present(uint serial,uint lo,uint hi,uint color,string heading,string text)
        {
            if(serial!=ticket || snapshot==null || snapshot!=editor.Text || !Current())return;
            if(heading.Length==0 || lo>hitByte || hi<=hitByte){if(popup.IsOpen)popup.IsOpen=false;return;}
            var bytes=Utf8.GetBytes(snapshot);
            if(hi>bytes.Length || (bytes[lo]&192)==128 || hi<bytes.Length && (bytes[hi]&192)==128)return;
            start=Utf8.GetCharCount(bytes,0,(int)lo);
            end=start+Utf8.GetCharCount(bytes,(int)lo,(int)(hi-lo));
            title.Text=heading;title.Foreground=Brush(color);body.Text=text;
            body.Visibility=text.Length==0?Visibility.Collapsed:Visibility.Visible;
            AutomationProperties.SetName(card,heading+" "+text);
            var width=Math.Max(1,Math.Min(430,editor.ActualWidth-12));
            card.MaxWidth=width;
            card.Measure(new Size(width,double.PositiveInfinity));
            var size=card.DesiredSize;
            popup.HorizontalOffset=Math.Clamp(anchor.X-8,4,Math.Max(4,editor.ActualWidth-size.Width-6));
            popup.VerticalOffset=anchor.Y>=size.Height+8?anchor.Y-size.Height-5:anchor.Bottom+5;
            popup.IsOpen=true;
        }
    }
}
