using Microsoft.Win32;
using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Input;

namespace Gallery;

public partial class Detail : Window
{
    readonly Work work;
    CancellationTokenSource? pending;
    bool exporting;

    public Detail(Work work)
    {
        this.work=work;
        InitializeComponent();
        Height=Math.Min(Height,SystemParameters.WorkArea.Height*.9);
        Width=Math.Min(Width,SystemParameters.WorkArea.Width*.94);
        Title=work.Title+" · Jalium Gallery";
        Heading.Text=work.Title;
        Parameter.Text=work.Parameter;
        AutomationProperties.SetName(Value,work.Parameter);
        AutomationProperties.SetName(Preview,work.Caption);
        Value.Minimum=work.Min;
        Value.Maximum=work.Max;
        Value.Value=work.Initial;
        Value.ValueChanged+=(_,_)=>Refresh();
        Loaded+=(_,_)=>{ Value.Focus(); Refresh(); };
        Closing+=(_,e)=>e.Cancel=exporting;
        Closed+=(_,_)=>pending?.Cancel();
    }

    async void Refresh()
    {
        pending?.Cancel();
        using var request=new CancellationTokenSource();
        pending=request;
        int n=(int)Value.Value;
        Number.Text=n.ToString();
        try
        {
            await Task.Delay(65,request.Token);
            var result=await Studio.Image(work,n,1530,false,request.Token);
            if(request.IsCancellationRequested) return;
            Preview.Source=result.Picture;
            Status.Text=result.Cached ? "Jalium 子程序无法运行，当前使用构建时生成的作品数据。" : "";
        }
        catch(OperationCanceledException) { }
        catch(Exception ex) { if(!request.IsCancellationRequested) Status.Text="绘制失败，"+ex.Message; }
        finally { if(pending==request) pending=null; }
    }

    void ToggleCode(object sender,RoutedEventArgs e)
    {
        bool show=Source.Visibility!=Visibility.Visible;
        try { if(show) Source.Text=work.Source; }
        catch(Exception ex) { Status.Text="源码读取失败，"+ex.Message; return; }
        Source.Visibility=show ? Visibility.Visible : Visibility.Collapsed;
        Preview.Visibility=show ? Visibility.Collapsed : Visibility.Visible;
        Code.Content=show ? "返回画面" : "Jalium 源码";
        if(show) Source.Focus(); else Value.Focus();
    }
    void Restore(object sender,RoutedEventArgs e) => Value.Value=work.Initial;
    void Shortcut(object sender,KeyEventArgs e)
    {
        if(Keyboard.Modifiers==ModifierKeys.Control && e.Key==Key.S) { e.Handled=true; Export(sender,e); }
    }
    async void Export(object sender,RoutedEventArgs e)
    {
        if(exporting) return;
        int n=(int)Value.Value;
        var dialog=new SaveFileDialog { FileName=$"{work.Id}-{n}.png",Filter="PNG 图片|*.png" };
        if(dialog.ShowDialog(this)!=true) return;
        exporting=true;
        Save.IsEnabled=false;
        Save.Content="导出中…";
        try
        {
            var result=await Task.Run(()=>Studio.Draw(work,n,2400,false,CancellationToken.None));
            await File.WriteAllBytesAsync(dialog.FileName,result.Bytes);
            Status.Text=(result.Cached ? "使用预计算数据导出　" : "已导出　")+Path.GetFileName(dialog.FileName);
        }
        catch(Exception ex) { Status.Text="导出失败，"+ex.Message; }
        finally { exporting=false; Save.IsEnabled=true; Save.Content="导出 PNG"; }
    }
}
