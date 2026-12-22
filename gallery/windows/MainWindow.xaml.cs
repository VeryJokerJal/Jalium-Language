using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace Gallery;

public partial class MainWindow : Window
{
    static readonly Work[] Featured = [Work.All[^1],..Work.All[..^1]];
    static readonly string FileName=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Jalium","Gallery","favorites.txt");
    readonly HashSet<string> liked=[];
    readonly Dictionary<Work,(Grid Card,Border Picture,Button Heart)> tiles=[];
    readonly Dictionary<Work,ImageSource> banners=[];
    readonly CancellationTokenSource lifetime=new();
    int position;
    string group="全部";
    bool onlySaved;
    Brush Accent => (Brush)FindResource("Lilac");

    public MainWindow()
    {
        InitializeComponent();
        Width=Math.Min(Width,SystemParameters.WorkArea.Width*.94);
        Height=Math.Min(Height,SystemParameters.WorkArea.Height*.93);
        Closed+=(_,_)=>lifetime.Cancel();
        try { if(File.Exists(FileName)) liked.UnionWith(File.ReadAllLines(FileName)); }
        catch(Exception ex) { Report("读取收藏失败，"+ex.Message); }
        foreach(string name in new[]{"全部","几何","自然","波场"})
        {
            var filter=new Button { Content=name, Margin=new Thickness(4,0,0,0) };
            filter.Click+=(_,_)=>{group=name; Filter();};
            Filters.Children.Add(filter);
        }
        foreach(var work in Work.All) AddTile(work);
        Filter();
    }

    void Report(string message)
    {
        Status.Visibility=Visibility.Visible;
        Status.Text=message;
    }

    void AddTile(Work work)
    {
        var card=new Grid { Margin=new Thickness(10,0,10,24) };
        var picture=new Border { Background=new SolidColorBrush(Color.FromRgb(26,25,42)), CornerRadius=new CornerRadius(15) };
        var label=new DockPanel { Margin=new Thickness(3,10,3,0) };
        var tag=new TextBlock { Text=work.Group, Foreground=(Brush)FindResource("Muted"),VerticalAlignment=VerticalAlignment.Center };
        DockPanel.SetDock(tag,Dock.Right);
        label.Children.Add(tag);
        label.Children.Add(new TextBlock { Text=work.Title,FontSize=18,FontWeight=FontWeights.SemiBold });
        var content=new StackPanel();
        content.Children.Add(picture);
        content.Children.Add(label);
        var open=new Button { Content=content,Padding=new Thickness(0),Background=Brushes.Transparent };
        open.SizeChanged+=(_,_)=>{
            content.Width=Math.Max(1,open.ActualWidth-4);
            picture.Height=content.Width/1.7;
        };
        AutomationProperties.SetName(open,work.Title+"，"+work.Group);
        open.Click+=(_,_)=>ShowDetails(work);
        var heart=new Button { Style=(Style)FindResource("Square"),Margin=new Thickness(12),
            VerticalAlignment=VerticalAlignment.Top,HorizontalAlignment=HorizontalAlignment.Right };
        heart.Click+=(_,_)=>{
            if(!liked.Add(work.Id)) liked.Remove(work.Id);
            Filter();
            if(!card.IsVisible) Saved.Focus();
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(FileName)!);
                File.WriteAllLines(FileName,liked);
            }
            catch(Exception ex) { Report("收藏仅在本次运行有效，"+ex.Message); }
        };
        card.Children.Add(open);
        card.Children.Add(heart);
        Cards.Children.Add(card);
        tiles.Add(work,(card,picture,heart));
    }

    void Filter()
    {
        string q=Search.Text.Trim();
        Hint.Visibility=Search.Text.Length==0 ? Visibility.Visible : Visibility.Collapsed;
        Clear.Visibility=Search.Text.Length==0 ? Visibility.Collapsed : Visibility.Visible;
        Saved.Content=onlySaved ? "♥　我的收藏" : "♡　我的收藏";
        Saved.Foreground=onlySaved ? Accent : Brushes.White;
        Hero.Visibility=onlySaved || q.Length!=0 ? Visibility.Collapsed : Visibility.Visible;
        Heading.Text=onlySaved ? "我的收藏" : q.Length==0 ? "作品集" : "搜索结果";
        foreach(Button b in Filters.Children)
        {
            bool active=(string)b.Content==group;
            b.Background=active ? Accent : Brushes.Transparent;
            b.Foreground=active ? Brushes.Black : Brushes.White;
            AutomationProperties.SetItemStatus(b,active ? "已选中" : "");
        }
        int count=0;
        foreach(var (work,tile) in tiles)
        {
            bool favorite=liked.Contains(work.Id);
            tile.Heart.Content=favorite ? "\uEB52" : "\uEB51";
            tile.Heart.Foreground=favorite ? Accent : Brushes.White;
            tile.Heart.ToolTip=(favorite ? "取消收藏" : "收藏")+work.Title;
            AutomationProperties.SetName(tile.Heart,(string)tile.Heart.ToolTip);
            bool match=(!onlySaved || favorite) && (group=="全部" || group==work.Group) &&
                (work.Title.Contains(q) || work.Group.Contains(q) || work.Id.Contains(q,StringComparison.OrdinalIgnoreCase));
            tile.Card.Visibility=match ? Visibility.Visible : Visibility.Collapsed;
            if(match) count++;
        }
        Empty.Visibility=count==0 ? Visibility.Visible : Visibility.Collapsed;
    }

    void ResizeGallery(object sender,SizeChangedEventArgs e)
    {
        if(!e.WidthChanged) return;
        Hero.Height=Math.Clamp(e.NewSize.Width/3.25,252,445);
        Cards.Columns=e.NewSize.Width<840 ? 2 : 3;
    }

    async void LoadGallery(object sender,RoutedEventArgs e)
    {
        Feature(0);
        await Task.WhenAll(Work.All.Select(async work=>{
            try
            {
                var result=await Studio.Image(work,work.Initial,960,false,lifetime.Token);
                tiles[work].Picture.Background=new ImageBrush(result.Picture);
                if(result.Cached) Report("部分 Jalium 子程序无法运行，已使用构建时生成的作品数据。");
            }
            catch(OperationCanceledException) { }
            catch(Exception ex) { Report(work.Title+" 绘制失败，"+ex.Message); }
        }));
    }

    async void Feature(int delta)
    {
        position=(position+delta+Featured.Length)%Featured.Length;
        var work=Featured[position];
        Headline.Text=work.Title;
        Caption.Text=work.Caption;
        Counter.Text=$"{position+1:00} / {Featured.Length:00}";
        try
        {
            if(!banners.TryGetValue(work,out var picture))
            {
                Sky.Background=Brushes.Black;
                var result=await Studio.Image(work,work.Initial,2080,true,lifetime.Token);
                picture=banners[work]=result.Picture;
                if(result.Cached) Report("精选作品正在使用构建时生成的数据。");
            }
            if(Featured[position]==work) Sky.Background=new ImageBrush(picture) { Stretch=Stretch.UniformToFill };
        }
        catch(OperationCanceledException) { }
        catch(Exception ex) { Report("精选作品绘制失败，"+ex.Message); }
    }

    void ShowDetails(Work work) => new Detail(work) { Owner=this }.ShowDialog();
    void Previous(object sender,RoutedEventArgs e) => Feature(-1);
    void Next(object sender,RoutedEventArgs e) => Feature(1);
    void Explore(object sender,RoutedEventArgs e) => ShowDetails(Featured[position]);
    void SearchChanged(object sender,TextChangedEventArgs e) { if(IsInitialized) Filter(); }
    void ClearSearch(object sender,RoutedEventArgs e) { Search.Clear(); Search.Focus(); }
    void ToggleSaved(object sender,RoutedEventArgs e) { onlySaved=!onlySaved; Filter(); Page.ScrollToTop(); }
    void Reset(object sender,RoutedEventArgs e) { group="全部"; onlySaved=false; Search.Clear(); Filter(); Saved.Focus(); }
    void Shortcut(object sender,KeyEventArgs e)
    {
        if(Keyboard.Modifiers!=ModifierKeys.Control) return;
        if(e.Key==Key.F) { Search.Focus(); Search.SelectAll(); }
        else if(e.Key==Key.L) ToggleSaved(sender,e);
        else return;
        e.Handled=true;
    }
}
