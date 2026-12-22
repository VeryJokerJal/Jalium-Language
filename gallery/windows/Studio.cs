using System.IO;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace Gallery;

public partial class App : Application { }

internal static class Studio
{
    public static async Task<(byte[] Bytes,bool Cached)> Draw(Work work,int value,int width,bool banner,CancellationToken token)
    {
        int[] samples;
        bool cached=false;
        try
        {
            samples=await work.Run(Path.Combine(Work.Folder,work.Id+".exe"),value,token);
        }
        catch(Exception ex) when(ex is IOException or System.ComponentModel.Win32Exception or TimeoutException or InvalidDataException or FormatException)
        {
            token.ThrowIfCancellationRequested();
            samples=work.ReadReference(value,Work.Folder);
            cached=true;
        }
        token.ThrowIfCancellationRequested();
        return (Art.Draw(work,samples,width,banner),cached);
    }

    public static async Task<(ImageSource Picture,bool Cached)> Image(Work work,int value,int width,bool banner,CancellationToken ct)
    {
        return await Task.Run(async () => {
            var result=await Draw(work,value,width,banner,ct);
            ct.ThrowIfCancellationRequested();
            using var stream=new MemoryStream(result.Bytes);
            var bitmap=new BitmapImage();
            bitmap.BeginInit();
            bitmap.CacheOption=BitmapCacheOption.OnLoad;
            bitmap.StreamSource=stream;
            bitmap.EndInit();
            bitmap.Freeze();
            return ((ImageSource)bitmap,result.Cached);
        },ct);
    }
}
