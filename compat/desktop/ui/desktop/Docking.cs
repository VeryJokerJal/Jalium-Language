using System.Text.Json;
using Jalium.UI;
using Jalium.UI.Controls;
using Jalium.UI.Input;
using Jalium.UI.Media;

sealed partial class Desktop
{
    DesktopDock? docking;
    Action ReadDock()
    {
        uint id=input.ReadUInt32();
        string target=Text(), op=Text(), arg=Text();
        return () => {
            if (op=="init") {
                docking = new DesktopDock(window,(Grid)Resolve(target),id,Reply,InstallShortcuts);
                return;
            }
            if (op=="add" || op=="document") {
                docking!.Register(target,(FrameworkElement)Resolve(target),arg,id,op=="document");
                return;
            }
            if(op=="grip") {
                docking!.Grip(target,(FrameworkElement)Resolve(arg));return;
            }
            docking!.Apply(id,target,op,arg);
        };
    }
}

// Each registered element has exactly one owner. Keep logical slots for hidden
// panes and detached windows so closing a float returns it to its former group.
sealed class DesktopDock : IDisposable
{
    sealed class Node {
        public string Axis {get;set;}="";
        public double Ratio {get;set;}=.5;
        public Node? A {get;set;}
        public Node? B {get;set;}
        public List<string> Tabs {get;set;}=[];
        public string Active {get;set;}="";
        public bool Bottom {get;set;}
    }
    sealed record Placement(double X,double Y,double W,double H);
    sealed class Layout {
        public Node Root {get;set;}=new();
        public HashSet<string> AutoHide {get;set;}=[];
        public HashSet<string> Hidden {get;set;}=[];
        public Dictionary<string,Placement> Floating {get;set;}=[];
    }
    sealed class Part(FrameworkElement body, string title, uint id, bool document) {
        public FrameworkElement Body=body;
        public string Title=title;
        public uint Id=id;
        public bool Document=document, Enabled=!document, Suppressed;
        public bool HasGrip;
        public DockItem? Tab;
        public DockTabPanel? Panel;
        public Window? Float;
    }
    readonly Window owner;
    readonly Grid surface;
    readonly uint changed;
    readonly Action<uint,string> send;
    readonly Action<Window> shortcuts;
    readonly Dictionary<string,Part> parts=new();
    readonly Dictionary<Node,DockTabPanel> groups=new();
    readonly DockLayout host=new(){CanFloat=false};
    readonly Dictionary<Dock,StackPanel> rails=new();
    readonly Border flyout=new(){Background=Brush(0xff21272d),Visibility=Visibility.Collapsed};
    string? revealed;
    readonly Canvas layer=new(){IsHitTestVisible=false,ClipToBounds=true};
    readonly List<(Node node,FrameworkElement first,FrameworkElement second)> splits=[];
    Layout layout=new();
    string defaults="";
    bool building, suspended=true, disposed;
    string? zoom;
    string lastSnapshot="";
    static SolidColorBrush Brush(uint argb) => new(Color.FromArgb((byte)(argb>>24),(byte)(argb>>16),(byte)(argb>>8),(byte)argb));

    public DesktopDock(Window owner,Grid surface,uint changed,Action<uint,string> send,Action<Window> shortcuts)
    {
        this.owner=owner;this.surface=surface;this.changed=changed;this.send=send;this.shortcuts=shortcuts;
        surface.Children.Add(host);
        foreach(var edge in new[]{Dock.Left,Dock.Right,Dock.Top,Dock.Bottom}) {
            var rail=new StackPanel {Background=Brush(0xff1b1f25),Spacing=3,ClipToBounds=true,
                Orientation=edge is Dock.Left or Dock.Right?Orientation.Vertical:Orientation.Horizontal,
                HorizontalAlignment=edge==Dock.Left?HorizontalAlignment.Left:edge==Dock.Right?HorizontalAlignment.Right:HorizontalAlignment.Stretch,
                VerticalAlignment=edge==Dock.Top?VerticalAlignment.Top:edge==Dock.Bottom?VerticalAlignment.Bottom:VerticalAlignment.Stretch};
            rails.Add(edge,rail);surface.Children.Add(rail);
        }
        surface.Children.Add(flyout);
        host.PreviewMouseDown+=(_,_)=>Dismiss();
        surface.Children.Add(layer);
        surface.AddHandler(UIElement.MouseUpEvent,new MouseButtonEventHandler((_,_)=>Later(Save)),true);
    }

    public void Register(string name,FrameworkElement body,string title,uint id,bool document)
    {
        surface.Children.Remove(body);
        parts.Add(name,new(body,title,id,document));
        if (document) body.PreviewMouseDown+=(_,_)=> {
            if (!building && parts[name].Enabled) send(id,name);
        };
    }
    public void Grip(string name,FrameworkElement handle) {
        parts[name].HasGrip=true;
        BindHeader(handle,name);
    }
    static IEnumerable<Node> Leaves(Node n) {
        if(n.Axis=="") {yield return n;yield break;}
        foreach(var leaf in Leaves(n.A!)) yield return leaf;
        foreach(var leaf in Leaves(n.B!)) yield return leaf;
    }
    Node Group(string name)=>Leaves(layout.Root).First(x=>x.Tabs.Contains(name));
    bool Check(Node? n,HashSet<string> seen,int depth=0) {
        if(n==null || depth>parts.Count || n.Tabs==null) return false;
        if(n.Axis=="") return n.Tabs.Count>0 && n.A==null && n.B==null && n.Tabs.All(x=>x!=null&&parts.ContainsKey(x)&&seen.Add(x));
        return (n.Axis=="H" || n.Axis=="V") && n.Tabs.Count==0 && n.Ratio is >=.04 and <=.96
            && Check(n.A,seen,depth+1) && Check(n.B,seen,depth+1);
    }
    bool Restore(string json) {
        try {
            var value=JsonSerializer.Deserialize<Layout>(json);
            var ids=new HashSet<string>();
            if (value==null || value.Hidden==null || value.Floating==null ||
                !Check(value.Root,ids) || ids.Count!=parts.Count || !value.Hidden.IsSubsetOf(ids) ||
                value.AutoHide==null || !value.AutoHide.IsSubsetOf(ids) ||
                value.AutoHide.Any(n=>parts[n].Document || value.Floating.ContainsKey(n)) ||
                value.Floating.Any(p=>!ids.Contains(p.Key) || p.Value is not {W:>=180 and <=8000,H:>=100 and <=8000,X:>=-100000 and <=100000,Y:>=-100000 and <=100000})) return false;
            layout=value; zoom=null;
            foreach(var p in parts.Values) CloseFloat(p);
            return true;
        } catch (JsonException) {return false;}
    }
    void Later(Action task) => Application.Current!.Dispatcher.BeginInvoke(()=>{if(!disposed)task();});
    void Save() {
        if (building || disposed || defaults.Length==0 || zoom!=null || dragging) return;
        foreach(var (node,a,b) in splits) {
            var x=DockSplitPanel.GetSize(a).Value;
            var y=DockSplitPanel.GetSize(b).Value;
            if (x+y>0) node.Ratio=Math.Clamp(x/(x+y),.04,.96);
        }
        string json=JsonSerializer.Serialize(layout);
        if (lastSnapshot!=json) {lastSnapshot=json;send(changed,json);}
    }
    public void Apply(uint id,string name,string op,string arg)
    {
        switch(op) {
            case "default":
                if (!Restore(arg)) throw new InvalidDataException("Invalid dock tree");
                defaults=arg; Render(); return;
            case "restore": if (Restore(arg)) {Render();lastSnapshot=JsonSerializer.Serialize(layout);} return;
            case "reset": Restore(defaults);Render();Save();return;
            case "snapshot": Save();send(id,JsonSerializer.Serialize(layout));return;
            case "suspend":
                suspended=arg=="1";if(suspended)Dismiss();
                foreach(var p in parts.Values) if(p.Float is {} w) {if(suspended) w.Hide();else w.Show();}
                return;
            case "zoom":
                if (!parts[name].Enabled)return;
                parts[name].Suppressed=false;
                layout.Hidden.Remove(name);layout.AutoHide.Remove(name);layout.Floating.Remove(name);
                Group(name).Active=name;zoom=zoom==name?null:name;
                Render();Save();send(parts[name].Id,name);return;
        }
        var part=parts[name];
        switch(op) {
            case "title":
                if(part.Title==arg)return;
                part.Title=arg;
                if(part.Tab!=null)part.Tab.Header=arg;
                if(part.Float!=null)part.Float.Title=arg;
                if(layout.AutoHide.Contains(name)) BuildRails();
                return;
            case "autohide":
                if(part.Document)return;
                layout.Floating.Remove(name);layout.Hidden.Remove(name);part.Suppressed=false;
                if (!layout.AutoHide.Remove(name)) layout.AutoHide.Add(name);
                else Group(name).Active=name;
                break;
            case "select":
                if (zoom!=null && zoom!=name) {zoom=null;Render();}
                if (!part.Enabled || part.Suppressed || layout.Hidden.Contains(name)) {
                    part.Enabled=true;part.Suppressed=false;layout.Hidden.Remove(name);
                    Group(name).Active=name; Render();
                }
                if(layout.AutoHide.Contains(name)) {Reveal(name);Save();return;}
                Select(name);return;
            case "remove": part.Enabled=false;break;
            case "compact": part.Suppressed=arg=="1";break;
            case "toggle":
                if (!layout.Hidden.Remove(name) && !part.Suppressed) layout.Hidden.Add(name);
                else {part.Suppressed=false; Group(name).Active=name;}
                break;
            case "hide": layout.Hidden.Add(name);break;
            case "float":
                if (!part.Enabled) return;
                part.Suppressed=false;layout.Hidden.Remove(name);Group(name).Active=name;
                if (!layout.Floating.Remove(name)) {
                    var pt=surface.PointToScreen(new Point(48,40));
                    FloatAt(name,pt);
                }
                break;
            case "move":
                var fields=arg.Split(',');
                Move(name,fields[0],fields.Length>1?Group(fields[1]):layout.Root,null);
                return;
            default: throw new InvalidDataException("Unknown dock operation "+op);
        }
        zoom=null; Render(); Save();
        if(op=="float" && part.Document)send(part.Id,name);
    }

    void Select(string name)
    {
        var p=parts[name];
        if (p.Panel==null || p.Tab==null) return;
        if (p.Float!=null) {if(!suspended)p.Float.Activate();return;}
        building=true;
        try { p.Panel.SelectedIndex=p.Panel.Items.IndexOf(p.Tab); }
        finally {building=false;}
        Group(name).Active=name;
        Save();
    }
    static Node? Without(Node node,string name)
    {
        if (node.Axis=="") {
            node.Tabs.Remove(name);
            if(node.Active==name) node.Active=node.Tabs.FirstOrDefault()??"";
            return node.Tabs.Count==0?null:node;
        }
        node.A=Without(node.A!,name);node.B=Without(node.B!,name);
        return node.A==null ? node.B : node.B==null ? node.A : node;
    }
    static Node Insert(Node root,Node target,Node insert,string side,double fraction) {
        if (ReferenceEquals(root,target)) {
            bool before=side is "Left" or "Top";
            return new Node {Axis=side is "Top" or "Bottom"?"V":"H",Ratio=before?fraction:1-fraction,
                A=before?insert:target,B=before?target:insert};
        }
        if(root.Axis!=""){root.A=Insert(root.A!,target,insert,side,fraction);root.B=Insert(root.B!,target,insert,side,fraction);}
        return root;
    }
    void Move(string name,string side,Node target,string? before)
    {
        if (!parts[name].Enabled) return;
        Save();
        var source=Group(name);
        bool rootEdge=side.StartsWith("Edge",StringComparison.Ordinal);
        if(rootEdge)side=side[4..];
        if(side=="Center" && source==target) {
            if(before!=name) {
                source.Tabs.Remove(name);
                int index=before==null?-1:source.Tabs.IndexOf(before);
                source.Tabs.Insert(index<0?source.Tabs.Count:index,name);
            }
            target.Active=name;
        } else {
            if (source==target && source.Tabs.Count==1 && !rootEdge) return;
            if (side=="Center" && target.Axis!="") return;
            layout.Root=Without(layout.Root,name)!;
            if(rootEdge) target=layout.Root;
            if(side=="Center") {
                int index=before==null?-1:target.Tabs.IndexOf(before);
                target.Tabs.Insert(index<0?target.Tabs.Count:index,name);
                target.Active=name;
            } else {
                var leaf=new Node {Tabs=[name],Active=name,Bottom=source.Bottom};
                layout.Root=layout.Root==null ? leaf : Insert(layout.Root,target,leaf,side,parts[name].Document ? .5 : .33);
            }
        }
        layout.Floating.Remove(name);layout.Hidden.Remove(name);layout.AutoHide.Remove(name);parts[name].Suppressed=false;
        zoom=null;Render();Save();send(parts[name].Id,name);
    }
    void CloseFloat(Part part) {
        if(part.Float is not {} w) return;
        part.Float=null;w.Content=null;w.Close();
    }
    bool Visible(string name) => parts[name].Enabled && !parts[name].Suppressed &&
        !layout.Hidden.Contains(name) && !layout.AutoHide.Contains(name) && !layout.Floating.ContainsKey(name) &&
        (zoom==null || Group(zoom)==Group(name));

    // The tab keeps its original slot in the tree. The rail follows the
    // nearest horizontal split or the outer vertical split for full-width tools.
    Dock Edge(string name) {
        var side=Dock.Right;
        for(var node=layout.Root;node.Axis!="";) {
            bool first=Leaves(node.A!).Any(n=>n.Tabs.Contains(name));
            if(node.Axis=="H")side=first?Dock.Left:Dock.Right;
            else if(node==layout.Root)side=first?Dock.Top:Dock.Bottom;
            node=first?node.A!:node.B!;
        }
        return side;
    }
    void BuildRails() {
        foreach(var rail in rails.Values)rail.Children.Clear();
        foreach(var name in layout.AutoHide) {
            var part=parts[name];
            if(!part.Enabled || layout.Hidden.Contains(name) || zoom!=null)continue;
            var edge=Edge(name);
            bool vertical=edge is Dock.Left or Dock.Right;
            var button=new Button {Content=vertical?string.Join("\n",part.Title.EnumerateRunes()):part.Title,
                ToolTip=part.Title,FontSize=12,MinWidth=0,MinHeight=0,Padding=new Thickness(5),Foreground=Brush(0xffc7d7e5),
                Background=Brush(0xff2a3541),BorderThickness=new Thickness(0)};
            if(vertical) {button.Width=30;button.MaxWidth=30;}
            else {button.Height=30;button.MaxHeight=30;}
            Jalium.UI.Automation.AutomationProperties.SetName(button,part.Title);
            button.Click+=(_,_)=>{if(revealed==name)Dismiss();else Reveal(name);};
            button.PreviewMouseDown+=(_,e)=>{
                if(e.ChangedButton==MouseButton.Right){send(part.Id+200,name);e.Handled=true;}
            };
            rails[edge].Children.Add(button);
        }
        double Inset(Dock side) {
            var rail=rails[side];
            if(side is Dock.Left or Dock.Right)rail.Width=30;else rail.Height=30;
            rail.Visibility=rail.Children.Count==0?Visibility.Collapsed:Visibility.Visible;
            return rail.Children.Count==0?0:33;
        }
        host.Margin=flyout.Margin=new Thickness(Inset(Dock.Left),Inset(Dock.Top),Inset(Dock.Right),Inset(Dock.Bottom));
        rails[Dock.Left].Margin=rails[Dock.Right].Margin=new Thickness(0,host.Margin.Top,0,host.Margin.Bottom);
    }
    public bool Dismiss() {
        if(revealed==null)return false;
        var part=parts[revealed];revealed=null;
        if(part.Tab!=null)part.Tab.Content=null;
        part.Panel?.Items.Clear();part.Tab=null;part.Panel=null;
        flyout.Child=null;flyout.Visibility=Visibility.Collapsed;
        return true;
    }
    void Reveal(string name) {
        if(revealed==name)return;
        Dismiss();revealed=name;
        var side=Edge(name);
        bool vertical=side is Dock.Left or Dock.Right;
        flyout.HorizontalAlignment=vertical?(side==Dock.Left?HorizontalAlignment.Left:HorizontalAlignment.Right):HorizontalAlignment.Stretch;
        flyout.VerticalAlignment=vertical?VerticalAlignment.Stretch:(side==Dock.Top?VerticalAlignment.Top:VerticalAlignment.Bottom);
        flyout.Width=vertical?Math.Clamp(surface.ActualWidth*.32,260,480):double.NaN;
        flyout.Height=vertical?double.NaN:Math.Clamp(surface.ActualHeight*.42,150,360);
        flyout.Child=Tabs(new Node{Tabs=[name],Active=name},[name]);
        flyout.Visibility=Visibility.Visible;
    }

    void Render() {
        building=true;
        try {
            CancelDrag();Dismiss();BuildRails();
            foreach(var part in parts.Values) {
                if(part.Tab!=null)part.Tab.Content=null;
                part.Tab=null;part.Panel=null;
            }
            foreach(var g in groups.Values)g.Items.Clear();
            groups.Clear();splits.Clear();host.Content=null;
            host.Content=Build(layout.Root);
            foreach(var (name,p) in parts) {
                if(!layout.Floating.TryGetValue(name,out var loc) || !p.Enabled || p.Suppressed || layout.Hidden.Contains(name)) {
                    CloseFloat(p); continue;
                }
                var w=p.Float;
                if (w==null) {
                    w=new Window {Title=p.Title,Owner=owner,TitleBarStyle=WindowTitleBarStyle.Native,
                        Width=loc.W,Height=loc.H,MinWidth=210,MinHeight=140,Background=Brush(0xff20252b),
                        Left=loc.X,Top=loc.Y,WindowStartupLocation=WindowStartupLocation.Manual};
                    p.Float=w;shortcuts(w);
                    w.Closing+=(_,e)=>{
                        if(disposed || p.Float!=w)return;
                        e.Cancel=true;
                        Later(()=>{layout.Floating.Remove(name);Group(name).Active=name;Render();Save();});
                    };
                    void Record() {
                        if(building || suspended || drag?.Source==w || p.Float!=w || !double.IsFinite(w.Left+w.Top+w.Width+w.Height))return;
                        layout.Floating[name]=new(w.Left,w.Top,w.Width,w.Height); Save();
                    }
                    w.LocationChanged+=(_,_)=>Record();
                    w.SizeChanged+=(_,_)=>Record();
                }
                if(w.Content is DockTabPanel old)old.Items.Clear();
                w.Content=Tabs(new Node {Tabs=[name],Active=name},[name]);
                if(!suspended && !w.IsVisible)w.Show();
            }
        } finally {building=false;}
    }
    FrameworkElement? Build(Node node) {
        if(node.Axis=="") {
            var live=node.Tabs.Where(Visible).ToArray();
            if(live.Length==0)return null;
            var group=Tabs(node,live);
            groups.Add(node,group);
            return group;
        }
        var a=Build(node.A!);var b=Build(node.B!);
        if(a==null || b==null)return a??b;
        var split=new DockSplitPanel{Orientation=node.Axis=="H"?Orientation.Horizontal:Orientation.Vertical,SplitterSize=7};
        DockSplitPanel.SetSize(a,new GridLength(node.Ratio,GridUnitType.Star));
        DockSplitPanel.SetSize(b,new GridLength(1-node.Ratio,GridUnitType.Star));
        DockSplitPanel.SetMinSize(a,node.Axis=="H"?160:96);
        DockSplitPanel.SetMinSize(b,node.Axis=="H"?160:96);
        split.Children.Add(a);split.Children.Add(b);
        splits.Add((node,a,b));
        return split;
    }
    DockTabPanel Tabs(Node node,string[] names) {
        bool toolGroup=names.All(n=>parts[n].HasGrip);
        var tabs=new DockTabPanel {TabStripPlacement=toolGroup || node.Bottom?Dock.Bottom:Dock.Top,
            TabStripHeight=toolGroup && names.Length==1?0:32,Background=Brush(0xff21272d),TabStripBackground=Brush(0xff1b1f25),
            TabStripBorderBrush=Brush(0xff394753),BorderBrush=Brush(0xff394753),BorderThickness=new Thickness(1)};
        foreach(var name in names) {
            var p=parts[name];
            var item=new DockItem { Header=p.Title,Content=p.Body,CanFloat=false,CanClose=true,
                FontSize=12,Foreground=Brush(0xffdce6ee),HoverBackground=Brush(0xff2b343f),
                SelectedBackground=Brush(0xff2a3541),IndicatorBrush=Brush(0xff89bfe9),ToolTip=p.Title };
            p.Tab=item;p.Panel=tabs;
            BindHeader(item,name);
            tabs.Items.Add(item);
        }
        tabs.SelectedIndex=Math.Max(0,Array.IndexOf(names,node.Active));
        tabs.ItemClosed+=(_,e)=>{
            if(building)return;
            var name=names.FirstOrDefault(n=>parts[n].Tab==e.Item);
            if(name==null)return;
            var part=parts[name];
            // Close is a request: let the client veto it for a dirty document.
            Later(()=>{
                if(part.Document) { Render();send(part.Id+100,name); }
                else {Apply(0,name,"hide","");send(part.Id+100,name);}
            });
        };
        tabs.SelectionChanged+=(_,_)=>{
            if(building || tabs.SelectedIndex<0 || tabs.SelectedIndex>=tabs.Items.Count)return;
            var name=names.FirstOrDefault(n=>parts[n].Tab==tabs.Items[tabs.SelectedIndex]);
            if(name==null)return;
            if(node.Active==name)return;
            node.Active=name;
            send(parts[name].Id,name);Save();
        };
        return tabs;
    }

    // Pointer capture stays on the source until mouse-up. No reparenting,
    // window creation or document mutation occurs while previewing a drop.
    sealed record Drag(string Name,FrameworkElement Item,Window Source,Point Start,Point Origin);
    sealed record Hit(Node Target,string Side,Rect Bounds,string? Before=null);
    Drag? drag;
    bool dragging;
    public bool CancelDrag(bool rollback=true) {
        var d=drag;
        if(d==null)return false;
        if(rollback && dragging && d.Source!=owner) {
            d.Source.Left=d.Origin.X;d.Source.Top=d.Origin.Y;
        }
        drag=null;dragging=false;
        layer.Children.Clear();d.Item.ReleaseMouseCapture();
        return true;
    }
    void BindHeader(FrameworkElement item,string name) {
        item.PreviewMouseDown+=(_,e)=>{
            if(e.ChangedButton==MouseButton.Right) {send(parts[name].Id+200,name);e.Handled=true;return;}
            if(e.ChangedButton!=MouseButton.Left)return;
            var local=e.GetPosition(item);
            if(item is DockItem && local.X>item.ActualWidth-22)return;
            var source=parts[name].Float??owner;
            e.Handled=true;
            if(e.ClickCount==2) {Later(()=>Apply(0,name,"float",""));return;}
            Select(name);
            send(parts[name].Id,name);
            var point=source.PointToScreen(e.GetPosition(source));
            drag=new(name,item,source,point,new Point(source.Left,source.Top)); item.CaptureMouse();
        };
        item.PreviewMouseMove+=(_,e)=>{
            if(drag is not {} d || d.Item!=item)return;
            if(e.LeftButton!=MouseButtonState.Pressed){CancelDrag();return;}
            var source=d.Source;
            var screen=source.PointToScreen(e.GetPosition(source));
            if(!dragging && Math.Abs(screen.X-d.Start.X)+Math.Abs(screen.Y-d.Start.Y)<6*source.DpiScale)return;
            dragging=true;e.Handled=true;
            if(source!=owner) {
                source.Left=d.Origin.X+(screen.X-d.Start.X)/source.DpiScale;
                source.Top=d.Origin.Y+(screen.Y-d.Start.Y)/source.DpiScale;
            }
            Target(surface.PointFromScreen(screen),true);
        };
        item.PreviewMouseUp+=(_,e)=>{
            if(drag is not {} d || d.Item!=item)return;
            e.Handled=true;
            var source=d.Source;
            var screen=source.PointToScreen(e.GetPosition(source));
            var hit=dragging?Target(surface.PointFromScreen(screen),false):null;
            bool moved=dragging;
            CancelDrag(false);
            if (!moved)return;
            Later(()=>{
                if(hit!=null) Move(name,hit.Side,hit.Target,hit.Before);
                else if(source!=owner) {
                    layout.Floating[name]=new(source.Left,source.Top,source.Width,source.Height);
                    Save();
                } else { FloatAt(name,screen);Render();Save(); }
            });
        };
        item.LostMouseCapture+=(_,_)=>{if(drag?.Item==item)CancelDrag();};
    }
    void FloatAt(string name,Point screen) {
        var p=parts[name];
        layout.Hidden.Remove(name);layout.AutoHide.Remove(name);
        p.Suppressed=false;
        double width=Math.Clamp(p.Panel?.ActualWidth??400,280,800);
        double height=Math.Clamp(p.Panel?.ActualHeight??320,220,620);
        layout.Floating[name]=new(screen.X/owner.DpiScale-65,screen.Y/owner.DpiScale-42,width,height);
    }

    void Box(Rect rect,uint fill,uint stroke,string text="") {
        var b=new Border {Width=rect.Width,Height=rect.Height,Background=Brush(fill),
            BorderThickness=new Thickness(1),BorderBrush=Brush(stroke),CornerRadius=new CornerRadius(5)};
        if(text!="")b.Child=new TextBlock {Text=text,FontSize=15,HorizontalAlignment=HorizontalAlignment.Center,
            VerticalAlignment=VerticalAlignment.Center,Foreground=Brush(0xfff2f8ff)};
        Canvas.SetLeft(b,rect.X);Canvas.SetTop(b,rect.Y);layer.Children.Add(b);
    }
    Rect Bounds(FrameworkElement item) {
        var pt=surface.PointFromScreen(item.PointToScreen(new Point(0,0)));
        return new Rect(pt.X,pt.Y,item.ActualWidth,item.ActualHeight);
    }
    Hit? Target(Point p,bool draw) {
        if(draw)layer.Children.Clear();
        double w=surface.ActualWidth,h=surface.ActualHeight;
        if (p.X<0 || p.Y<0 || p.X>w || p.Y>h)return null;
        var all=new Rect(0,0,w,h);
        var zone=new List<(Rect rect,Node node,string side,Rect bounds,string glyph)>();
        void Cross(Node node,Rect r,bool edge) {
            double x=r.X+r.Width/2,y=r.Y+r.Height/2;
            double dx=edge?r.Width/2-26:34,dy=edge?r.Height/2-26:34;
            void Mark(double a,double b,string side,string icon)=>zone.Add((new Rect(a-15,b-15,30,30),node,(edge?"Edge":"")+side,r,icon));
            if(!edge)Mark(x,y,"Center","▣");
            Mark(x-dx,y,"Left","◧");Mark(x+dx,y,"Right","◨");Mark(x,y-dy,"Top","⬒");Mark(x,y+dy,"Bottom","⬓");
        }
        Cross(layout.Root,all,true);
        Hit? hit=null;
        foreach(var (node,tabs) in groups) {
            var r=Bounds(tabs);if(!r.Contains(p))continue;
            Cross(node,r,false);
            foreach(var n in node.Tabs) {
                if(parts[n].Panel!=tabs || parts[n].Tab is not {} tab)continue;
                var bounds=Bounds(tab);
                if(!bounds.Contains(p))continue;
                string? before=n;
                if(p.X>bounds.X+bounds.Width/2) before=node.Tabs.SkipWhile(x=>x!=n).Skip(1).FirstOrDefault();
                hit=new(node,"Center",new Rect(before==n?bounds.X:bounds.Right-2,bounds.Y,3,bounds.Height),before);
                break;
            }
            if(hit==null) {
                string side=p.X<r.X+r.Width*.22?"Left":p.X>r.Right-r.Width*.22?"Right":
                    p.Y<r.Y+r.Height*.22?"Top":p.Y>r.Bottom-r.Height*.22?"Bottom":"Center";
                hit=new(node,side,r);
            }
            break;
        }
        foreach(var z in zone)if(z.rect.Contains(p)){hit=new(z.node,z.side,z.bounds);break;}
        if(draw) {
            if(hit!=null) {
                var r=hit.Bounds;
                double fraction=drag!=null && parts[drag.Name].Document ? .5 : .33;
                var preview=hit.Side.Replace("Edge","") switch {
                    "Left"=>new Rect(r.X,r.Y,r.Width*fraction,r.Height),
                    "Right"=>new Rect(r.X+r.Width*(1-fraction),r.Y,r.Width*fraction,r.Height),
                    "Top"=>new Rect(r.X,r.Y,r.Width,r.Height*fraction),
                    "Bottom"=>new Rect(r.X,r.Y+r.Height*(1-fraction),r.Width,r.Height*fraction),
                    _=>r};
                Box(preview,0x464681c8,0xff83bafd);
            }
            foreach(var z in zone)Box(z.rect,z.rect.Contains(p)?0xff3278b4:0xf72a3543,0xff7191af,z.glyph);
        }
        return hit;
    }
    public void Dispose() {
        disposed=true;CancelDrag();
        foreach(var p in parts.Values)CloseFloat(p);
    }
}
