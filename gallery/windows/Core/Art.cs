using SkiaSharp;
using static System.MathF;

namespace Gallery;

public static class Art
{
    static SKColor ColorOf(uint color, byte alpha=255) => new SKColor(color | 0xff000000).WithAlpha(alpha);

    public static byte[] Draw(Work work, int[] data, int width, bool banner=false, bool icon=false)
    {
        int height = icon ? width : (int)Round(width / (banner ? 3.25f : 1.7f));
        using var surface = SKSurface.Create(new SKImageInfo(width,height));
        var c = surface.Canvas;
        using var pen = new SKPaint { IsAntialias=true };
        float w=width, h=height, x0=w*(banner ? .69f : .5f), y0=h/2;
        if (icon)
        {
            using var clip = new SKRoundRect(new SKRect(0,0,w,h),w*.21f,h*.21f);
            c.ClipRoundRect(clip, SKClipOperation.Intersect,true);
        }

        void Glow(float x,float y,float r,params SKColor[] colors)
        {
            using var shader = SKShader.CreateRadialGradient(new(x,y),r,colors,SKShaderTileMode.Clamp);
            pen.Shader = shader;
            c.DrawPaint(pen);
            pen.Shader = null;
        }
        Glow(x0,y0,h*.82f,ColorOf(work.Tint),ColorOf(work.Base));
        var rng = new Random(7357);
        pen.Color=ColorOf(0xf0ddff,118);
        for(int i=0;i<900*w/h;i++)
            c.DrawCircle(rng.NextSingle()*w,rng.NextSingle()*h,(.25f+Pow(rng.NextSingle(),5)*1.6f)*h/600,pen);

        if (work.Id!="tide")
        {
            c.Translate(x0,y0);
            c.Scale(h/600);
            pen.BlendMode=SKBlendMode.Plus;
        }
        pen.Style=SKPaintStyle.Stroke;
        using var path=new SKPath();
        switch(work.Id)
        {
            case "tide":
                float sky=h*(icon ? .36f : .3f),radius=h*(icon ? .17f : .13f);
                pen.Color=SKColors.White;
                Glow(x0,sky,h*.46f,ColorOf(0xf7dbff,201),ColorOf(0xaa77ff,100),ColorOf(0x826eff,0));
                c.Save();
                path.AddCircle(x0,sky,radius);
                c.ClipPath(path,SKClipOperation.Intersect,true);
                Glow(x0,sky-radius,radius*2,SKColors.White,ColorOf(0xbd94ff));
                c.Restore();
                using(var line=SKShader.CreateLinearGradient(new(0,0),new(w,0),
                    [ColorOf(0x8173fe),ColorOf(0x7863f8),ColorOf(0xe79cff),ColorOf(0x918aff),ColorOf(0x5bdeff)],SKShaderTileMode.Clamp))
                using(var shade=new SKPaint { Color=ColorOf(0x0c0c26,31) })
                {
                    pen.Shader=line;
                    for(int row=0;row<90;row++)
                    {
                        path.Reset();
                        for(int i=0;i<=480;i++)
                        {
                            float u=i/480f, y=(data[row*481+i]-1280)/1280f;
                            float py=h*(.53f+row*.0059f+y*.24f+.058f*Sin(12*u+row*.034f));
                            if(i==0) path.MoveTo(0,py); else path.LineTo(w*u,py);
                        }
                        pen.StrokeWidth=h/600*(row%5==0 ? 2.2f : 1.25f);
                        c.DrawPath(path,pen);
                        path.LineTo(w,h);
                        path.LineTo(0,h);
                        c.DrawPath(path,shade);
                    }
                }
                break;
            case "knot":
                c.RotateRadians(-.35f);
                c.Scale(.87f);
                pen.StrokeWidth=1.3f;
                for(int j=0;j<100;j++)
                {
                    path.Reset();
                    float phase=j*Tau/100;
                    for(int i=0;i<data.Length;i+=2)
                    {
                        float a=data[i]*Tau/1200,b=data[i+1]*Tau/1200;
                        float r=197+90*Cos(b)+52*Cos(phase+b);
                        float x=r*Cos(a)*1.2f,y=r*Sin(a)*.84f+60*Sin(b+phase);
                        if (i==0) path.MoveTo(x,y); else path.LineTo(x,y);
                    }
                    pen.Color=j%5==0 ? ColorOf(0xffbc73,107) : ColorOf(0xff6639,43);
                    c.DrawPath(path,pen);
                }
                break;
            case "bloom":
                pen.Style=SKPaintStyle.Fill;
                for(int i=0;i<data.Length;i++)
                {
                    float a=data[i]*PI/180000,r=Sqrt(i)*7.6f;
                    c.Save();
                    c.Translate(r*Cos(a),r*Sin(a));
                    c.RotateRadians(a+.7f);
                    c.Scale(1.7f,.78f);
                    pen.Color=SKColor.FromHsv(44+r*.42f,72,96,(byte)(255*(1-i/3400f)));
                    c.DrawCircle(0,0,2+r*.01f,pen);
                    c.Restore();
                }
                break;
            case "orbit":
                pen.StrokeWidth=1.2f;
                for(int i=0;i<data.Length;i++)
                {
                    float a=i*Tau/1440,b=data[i]*Tau/1440;
                    pen.Color=SKColor.FromHsv(205+50*Sin(a),82,98,60);
                    c.DrawLine(282*Cos(a),282*Sin(a),282*Cos(b),282*Sin(b),pen);
                }
                break;
            case "dusk":
                c.Scale(.86f);
                pen.StrokeWidth=2.5f;
                for(int i=0;i<data.Length;i++)
                {
                    float r=Sqrt(data[i])/3.5f;
                    c.Save();
                    c.Translate(0,190-i*7);
                    c.RotateRadians(.36f*Sin(i*.09f));
                    pen.Color=SKColor.FromHsv(8+i*.62f,83,99);
                    c.DrawOval(0,0,r,r*.39f,pen);
                    c.Restore();
                }
                break;
            case "coral":
                int index=0;
                void Branch(float x,float y)
                {
                    int depth=data[index++];
                    float a=data[index++]*PI/180,length=110*Pow(.81f,12-depth);
                    float nx=x+length*Cos(a),ny=y+length*Sin(a);
                    pen.StrokeWidth=depth*.55f;
                    pen.Color=ColorOf(0xeda7fc,143);
                    c.DrawLine(x,y,nx,ny,pen);
                    if(depth==1)
                    {
                        pen.StrokeWidth=2;
                        pen.Color=ColorOf(0xffab6c,178);
                        c.DrawCircle(nx,ny,1,pen);
                    }
                    else { Branch(nx,ny); Branch(nx,ny); }
                }
                Branch(0,280);
                break;
            default: throw new ArgumentException(work.Id);
        }
        using var image=surface.Snapshot();
        using var png=image.Encode(SKEncodedImageFormat.Png,100);
        return png.ToArray();
    }
}
